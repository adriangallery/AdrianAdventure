/**
 * F12.7 (plan FUNTICO_ADVENTURE): pistas de Campaign con tokens. La primera pista de cada partida de un expediente es
 * gratis; las siguientes se confirman y se pagan. APAGADO por defecto: sin configuración completa no se instala nada.
 *
 * Lógica pura (sin DOM ni red: la ventana y el cobro se inyectan), probada en Node (tests/funtico-hints.test.mjs).
 *
 * Libro de la partida (`…_ch<N>_hints`, junto a la partida guardada): pista gratis usada, pistas ya dadas
 * (`puzle:nivel`, no se vuelven a cobrar), cuántas se han pagado y la compra sin confirmar. Se escribe ANTES de dar la
 * pista, así que recargar no regala otra gratis ni pierde una pagada.
 *
 * Cobro: el id de la compra se guarda antes de enviarla y se reutiliza hasta tener una respuesta definitiva (cobrada o
 * rechazada). Una respuesta perdida deja la compra «pendiente» y el siguiente intento repite el MISMO id, precio y
 * producto: quien cobra tiene que tratar un id repetido como la misma compra. La pendiente vale para la próxima pista
 * que se pida (el producto es «una pista», no una concreta) y sobrevive a empezar la partida de cero.
 *
 * Varias pestañas del mismo expediente comparten libro: tras «comprar» se relee, se cobra y se apunta dentro de un
 * cerrojo entre pestañas (`webLock`), así que no se cobra dos veces la misma pista ni se pasa del tope.
 */
import type { HintDecision, HintRequest } from '../../platform/PlatformHooks';

// ─── Configuración ───

export interface HintsConfig {
  /** Tokens por pista. */
  price: number;
  /** Máximo de pistas PAGADAS por partida de expediente. */
  maxPaid: number;
  /** Id del producto en Funtico. */
  productId: string;
  /** Hueco para «ver un anuncio». El botón solo sale si además hay quien lo ponga (`HintGateDeps.watchAd`). */
  ads: boolean;
}

type Env = Record<string, unknown>;
export const ON = /^(1|true|on|yes)$/i;
export const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
export const positiveInt = (v: unknown): number | null => {
  const s = text(v);
  const n = /^\d{1,9}$/.test(s) ? Number(s) : 0;
  return n > 0 ? n : null;
};

/**
 * Configuración de compilación (`VITE_FUNTICO_HINTS*`) → null = apagado. Hace falta el interruptor Y precio, tope y
 * producto válidos: con algo a medias queda apagado (y `warn` dice qué falta).
 */
export function hintsConfig(env: Env, warn: (m: string) => void = () => {}): HintsConfig | null {
  if (!ON.test(text(env.VITE_FUNTICO_HINTS))) return null;
  const price = positiveInt(env.VITE_FUNTICO_HINTS_PRICE);
  const maxPaid = positiveInt(env.VITE_FUNTICO_HINTS_MAX);
  const productId = text(env.VITE_FUNTICO_HINTS_PRODUCT);
  if (price === null || maxPaid === null || !productId) {
    warn('[funtico] VITE_FUNTICO_HINTS encendido sin PRICE, MAX o PRODUCT válidos: pistas de pago apagadas');
    return null;
  }
  return { price, maxPaid, productId, ads: ON.test(text(env.VITE_FUNTICO_HINTS_ADS)) };
}

/** Solo pruebas, en simulado (`?mock=1&qa=1&hints=1`): precio, tope y saldo de mentira. Quien llama comprueba el modo. */
export function qaHintsConfig(search: string): (HintsConfig & { balance: number }) | null {
  const p = new URLSearchParams(search);
  if (p.get('mock') !== '1' || p.get('qa') !== '1' || p.get('hints') !== '1') return null;
  const balance = p.get('hintBalance');
  return {
    price: positiveInt(p.get('hintPrice')) ?? 7,
    maxPaid: positiveInt(p.get('hintMax')) ?? 2,
    productId: 'qa-hint',
    ads: false,
    balance: balance !== null && /^\d{1,9}$/.test(balance) ? Number(balance) : 20,
  };
}

// ─── Libro de la partida ───

export interface PendingPurchase { id: string; productId: string; price: number }
export interface HintLedger {
  v: 1;
  freeUsed: boolean;
  paid: number;
  given: string[];
  pending: PendingPurchase | null;
}

export interface HintStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const emptyLedger = (): HintLedger => ({ v: 1, freeUsed: false, paid: 0, given: [], pending: null });

/** La compra sin confirmar de un libro guardado; null si no la hay o no se entiende. */
export function parsePending(v: unknown): PendingPurchase | null {
  const p = v as Partial<PendingPurchase> | null | undefined;
  return p && typeof p.id === 'string' && p.id && typeof p.productId === 'string' && typeof p.price === 'number' && p.price > 0
    ? { id: p.id, productId: p.productId, price: p.price } : null;
}

export function parseLedger(raw: string | null): HintLedger {
  if (!raw) return emptyLedger();
  try {
    const r = JSON.parse(raw) as Partial<HintLedger> | null;
    if (!r || typeof r !== 'object' || r.v !== 1) return emptyLedger();
    return {
      v: 1,
      freeUsed: r.freeUsed === true,
      paid: typeof r.paid === 'number' && Number.isInteger(r.paid) && r.paid > 0 ? r.paid : 0,
      given: Array.isArray(r.given) ? r.given.filter((x): x is string => typeof x === 'string') : [],
      pending: parsePending(r.pending),
    };
  } catch {
    return emptyLedger();
  }
}

export function readLedger(store: HintStore, key: string): HintLedger {
  try { return parseLedger(store.getItem(key)); } catch { return emptyLedger(); }
}

/** Guarda y relee: true solo si de verdad quedó escrito. */
export function writeLedger(store: HintStore, key: string, led: object): boolean {
  try {
    const s = JSON.stringify(led);
    store.setItem(key, s);
    return store.getItem(key) === s;
  } catch {
    return false;
  }
}

/** Partida nueva del expediente (de cero, o la anterior terminada): se olvida todo menos una compra sin confirmar. */
const newRun = (led: HintLedger): HintLedger => ({ ...emptyLedger(), pending: led.pending });

export function resetLedger(store: HintStore, key: string): void {
  writeLedger(store, key, newRun(readLedger(store, key)));
}

// ─── Cerrojo entre pestañas ───

/** Ejecuta `fn` sin que otra pestaña ejecute la suya con el mismo nombre. Rechaza si no consigue el turno. */
export type HintLock = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

/**
 * `navigator.locks`, esperando el turno como mucho `waitMs`. Sin él (navegador viejo o página sin https) se ejecuta sin
 * cerrojo: releer el libro justo antes de cobrar cubre casi todo, y si dos pestañas compran en el mismo instante la
 * segunda encuentra la compra pendiente de la primera y repite su id, que se cobra una sola vez.
 */
export function webLock(waitMs: number): HintLock {
  return async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const locks = typeof navigator === 'undefined' ? undefined : (navigator.locks as LockManager | undefined);
    if (!locks) return fn();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), waitMs);
    let entered = false;
    try {
      return (await locks.request(name, { signal: ctl.signal }, () => { entered = true; clearTimeout(timer); return fn(); })) as T;
    } catch (e) {
      if (entered || ctl.signal.aborted) throw e;
      return fn(); // los cerrojos existen pero aquí no se dejan usar
    } finally {
      clearTimeout(timer);
    }
  };
}

// ─── Cobro ───

/**
 * `confirmed`: cobrada (o ya lo estaba con ese id) · `insufficient` / `rejected`: seguro que NO se cobró · `unknown`: no
 * se sabe (red, tiempo agotado).
 */
export type PurchaseStatus = 'confirmed' | 'insufficient' | 'rejected' | 'unknown';

export interface HintShop {
  /** Motivo por el que aquí no se puede comprar, o null. */
  blocked: 'guest' | 'unavailable' | null;
  balance(): Promise<number>;
  /** Idempotente por `id`. */
  purchase(p: PendingPurchase): Promise<PurchaseStatus>;
}

const LATE = Symbol('late');

/** La respuesta de `p`, o LATE si pasan `ms`. */
function limit<T>(p: Promise<T>, ms: number): Promise<T | typeof LATE> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(LATE), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

type Log = (m: string, e?: unknown) => void;

/** Saldo, o null si no se pudo leer a tiempo. */
export async function readBalance(shop: HintShop, timeoutMs: number, log?: Log): Promise<number | null> {
  try {
    const b = await limit(shop.balance(), timeoutMs);
    return typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : null;
  } catch (e) {
    log?.('[funtico] no se pudo leer el saldo', e);
    return null;
  }
}

/**
 * Un envío del protocolo de cobro (cabecera), para cualquier producto: repite la compra pendiente o manda una nueva, con
 * su id guardado ANTES. Se llama dentro del cerrojo y con el libro recién leído. `clear` olvida la pendiente: solo con
 * una respuesta que asegura que no se cobró. Apuntar lo comprado (y olvidar la pendiente cobrada) es de quien llama.
 */
export async function chargeOnce(o: {
  shop: HintShop;
  pending: PendingPurchase | null;
  fresh: () => PendingPurchase;
  /** true solo si quedó guardada en firme. */
  persist: (p: PendingPurchase) => boolean;
  clear: () => void;
  timeoutMs: number;
  log?: Log;
}): Promise<PurchaseStatus | 'not-sent'> {
  const p = o.pending ?? o.fresh();
  if (!o.pending && !o.persist(p)) {
    o.log?.('[funtico] no se pudo guardar el id de la compra: no se envía');
    return 'not-sent';
  }
  let status: PurchaseStatus = 'unknown';
  try {
    const r = await limit(o.shop.purchase(p), o.timeoutMs);
    if (r !== LATE) status = r;
  } catch (e) {
    o.log?.('[funtico] compra sin respuesta', e);
  }
  if (status === 'insufficient' || status === 'rejected') o.clear();
  return status;
}

// ─── Ventana ───

export type HintViewKind =
  | 'offer' // comprar o cancelar
  | 'retry' // una compra sin confirmar: repetirla (mismo id) o cancelar
  | 'failed' // rechazada, sin cobro: otra vez o cancelar
  | 'error' // no se pudo leer el saldo: otra vez o cancelar
  | 'notsent' // la compra no llegó a salir (no se pudo guardar su id, o sin turno): otra vez o cancelar
  | 'poor' | 'cap' | 'guest' | 'unavailable'; // solo cerrar

export interface HintView {
  kind: HintViewKind;
  price: number;
  balance: number | null;
  /** Pistas de pago que quedan en la partida. */
  left: number;
  max: number;
  ad: boolean;
}
export type HintAnswer = 'buy' | 'cancel' | 'ad';

export interface HintUi {
  ask(view: HintView): Promise<HintAnswer>;
  busy(): void;
  close(): void;
}

export interface HintGateDeps {
  config: HintsConfig;
  store: HintStore;
  key: string;
  shop: HintShop;
  ui: HintUi;
  newId: () => string;
  /** Anuncio: sin implementar. true = visto entero. */
  watchAd?: () => Promise<boolean>;
  timeoutMs?: number;
  /** Cerrojo entre pestañas; por defecto `webLock`. */
  lock?: HintLock;
  log?: (m: string, e?: unknown) => void;
}

export class HintGate {
  private asking = false;
  private readonly d: HintGateDeps;
  private readonly timeoutMs: number;
  private readonly lock: HintLock;
  /** El libro cuando el almacén no se deja escribir: vale durante la sesión. null = manda el almacén. */
  private memory: HintLedger | null = null;

  constructor(deps: HintGateDeps) {
    this.d = deps;
    this.timeoutMs = deps.timeoutMs ?? 15_000;
    this.lock = deps.lock ?? webLock(this.timeoutMs * 1.5); // más que un cobro ajeno sin respuesta
  }

  ledger(): HintLedger {
    return this.memory ?? readLedger(this.d.store, this.d.key);
  }

  /** Partida terminada: la siguiente vuelve a tener su pista gratis. */
  reset(): void {
    this.save(newRun(this.ledger()));
  }

  /** El gancho `beforeHint`. Responde al momento si la pista no se cobra. */
  beforeHint(h: HintRequest): HintDecision | Promise<HintDecision> {
    if (h.level < 1 || !h.puzzle) return 'allow'; // frase de relleno: no es una pista
    if (this.asking) return 'deny';
    const key = `${h.puzzle}:${h.level}`;
    const led = this.ledger();
    if (h.repeat || led.given.includes(key)) return 'allow';
    if (!led.freeUsed) {
      this.save({ ...led, freeUsed: true, given: [...led.given, key] });
      return 'allow';
    }
    this.asking = true;
    return this.sell(key)
      .catch((e): HintDecision => { this.d.log?.('[funtico] la compra de la pista ha fallado', e); return 'deny'; })
      .finally(() => { this.asking = false; this.d.ui.close(); });
  }

  private save(led: HintLedger): void {
    this.memory = writeLedger(this.d.store, this.d.key, led) ? null : led;
  }

  private give(key: string, paid: boolean): HintDecision {
    const led = this.ledger();
    const again = led.given.includes(key); // sin cerrojo, otra pestaña pudo apuntar esta misma compra
    this.save({
      ...led,
      given: again ? led.given : [...led.given, key],
      paid: led.paid + (paid && !again ? 1 : 0),
      pending: paid ? null : led.pending,
    });
    return 'allow';
  }

  private async sell(key: string): Promise<HintDecision> {
    const { config, shop, ui } = this.d;
    let after: HintViewKind | null = null;
    for (;;) {
      const { paid, pending, given } = this.ledger();
      if (given.includes(key)) return 'allow'; // la dio otra pestaña mientras tanto
      const price = pending?.price ?? config.price;
      const view = (kind: HintViewKind, balance: number | null = null): HintView => ({
        kind, price, balance, left: Math.max(0, config.maxPaid - paid), max: config.maxPaid, ad: config.ads && !!this.d.watchAd,
      });
      const stop = shop.blocked ?? (paid >= config.maxPaid ? 'cap' : null);
      if (stop) {
        if (stop === 'unavailable') this.d.log?.('[funtico] pista de pago pedida sin vía de cobro: el SDK de Funtico no tiene compras in-app');
        await ui.ask(view(stop));
        return 'deny';
      }
      ui.busy();
      const balance = await this.balance();
      let kind: HintViewKind;
      if (pending) kind = 'retry'; // aunque el saldo ya no llegue: puede que se cobrara
      else if (balance === null) kind = 'error';
      else if (after === 'poor' || balance < price) kind = 'poor';
      else kind = after ?? 'offer';
      after = null;
      const answer = await ui.ask(view(kind, balance));
      if (answer === 'ad' && this.d.watchAd && config.ads) {
        ui.busy();
        if (await this.d.watchAd()) return this.give(key, false);
        continue;
      }
      if (answer !== 'buy' || kind === 'poor') return 'deny';
      if (kind === 'error' || kind === 'notsent') continue;
      ui.busy();
      const status = await this.lock(this.d.key, () => this.buy(key, price, pending)).catch((e): 'not-sent' => {
        this.d.log?.('[funtico] sin turno para comprar: otra pestaña lo tiene', e);
        return 'not-sent';
      });
      if (status === 'given') return 'allow';
      if (status === 'insufficient') after = 'poor';
      else if (status === 'rejected') after = 'failed';
      else if (status === 'not-sent') after = 'notsent';
      // 'changed' y 'unknown': se vuelve a preguntar con el libro al día
    }
  }

  /**
   * Dentro del cerrojo: relee el libro (otra pestaña pudo escribirlo con la ventana abierta), cobra y apunta la pista.
   * `changed` = lo que se aceptó ya no vale (tope alcanzado, otro precio, o la compra pendiente ya se resolvió).
   */
  private async buy(key: string, price: number, shown: PendingPurchase | null): Promise<PurchaseStatus | 'not-sent' | 'given' | 'changed'> {
    const { given, paid, pending } = this.ledger();
    if (given.includes(key)) return 'given';
    if (paid >= this.d.config.maxPaid) return 'changed';
    if ((pending?.price ?? this.d.config.price) !== price || (shown && pending?.id !== shown.id)) return 'changed';
    const status = await this.charge();
    if (status !== 'confirmed') return status;
    this.give(key, true);
    return 'given';
  }

  private balance(): Promise<number | null> {
    return readBalance(this.d.shop, this.timeoutMs, this.d.log);
  }

  /** Envía la compra pendiente (la misma) o una nueva, guardada antes de salir. */
  private charge(): Promise<PurchaseStatus | 'not-sent'> {
    const { config, shop, newId, store, key, log } = this.d;
    return chargeOnce({
      shop, timeoutMs: this.timeoutMs, log,
      pending: this.ledger().pending,
      fresh: () => ({ id: newId(), productId: config.productId, price: config.price }),
      persist: (p) => {
        // El libro en memoria no basta: se perdería al recargar
        if (!writeLedger(store, key, { ...this.ledger(), pending: p })) return false;
        this.memory = null; // el almacén vuelve a escribir y ya lo tiene todo
        return true;
      },
      clear: () => this.save({ ...this.ledger(), pending: null }),
    });
  }
}

// ─── Tiendas ───

const MOCK_KEY = 'adrian_adventure_funtico_mock_tokens';

/** Saldo y cobro simulados (sin red), idempotentes por id. `lose` = la próxima compra se cobra y su respuesta se pierde. */
export class MockHintShop implements HintShop {
  readonly blocked = null;
  lose = false;
  private readonly store: HintStore;
  private readonly start: number;

  constructor(store: HintStore, start: number) {
    this.store = store;
    this.start = start;
  }

  read(): { balance: number; done: Record<string, number> } {
    try {
      const r = JSON.parse(this.store.getItem(MOCK_KEY) ?? 'null') as { balance: number; done: Record<string, number> } | null;
      if (r && typeof r.balance === 'number' && r.done) return r;
    } catch { /* de cero */ }
    return { balance: this.start, done: {} };
  }

  async balance(): Promise<number> {
    return this.read().balance;
  }

  async purchase(p: PendingPurchase): Promise<PurchaseStatus> {
    const s = this.read();
    if (s.done[p.id] === undefined) {
      if (s.balance < p.price) return 'insufficient';
      this.store.setItem(MOCK_KEY, JSON.stringify({ balance: s.balance - p.price, done: { ...s.done, [p.id]: p.price } }));
    }
    if (this.lose) { this.lose = false; throw new Error('respuesta perdida (simulada)'); }
    return 'confirmed';
  }
}

/**
 * Sin compra posible: el invitado (no tiene saldo) y el modo en vivo. El SDK de Funtico (dic-2026) solo tiene
 * `GetBalance` (Coins, Diamonds, tickets): nada para cobrar un producto. Cuando lo haya, su tienda va aquí.
 */
export function closedShop(blocked: 'guest' | 'unavailable'): HintShop {
  return {
    blocked,
    balance: () => Promise.reject(new Error('sin saldo')),
    purchase: () => Promise.resolve('rejected'),
  };
}
