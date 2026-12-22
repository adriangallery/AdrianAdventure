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
const ON = /^(1|true|on|yes)$/i;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const positiveInt = (v: unknown): number | null => {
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
  if (p.get('qa') !== '1' || p.get('hints') !== '1') return null;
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

export function parseLedger(raw: string | null): HintLedger {
  if (!raw) return emptyLedger();
  try {
    const r = JSON.parse(raw) as Partial<HintLedger> | null;
    if (!r || typeof r !== 'object' || r.v !== 1) return emptyLedger();
    const p = r.pending;
    return {
      v: 1,
      freeUsed: r.freeUsed === true,
      paid: typeof r.paid === 'number' && Number.isInteger(r.paid) && r.paid > 0 ? r.paid : 0,
      given: Array.isArray(r.given) ? r.given.filter((x): x is string => typeof x === 'string') : [],
      pending: p && typeof p.id === 'string' && p.id && typeof p.productId === 'string' && typeof p.price === 'number' && p.price > 0
        ? { id: p.id, productId: p.productId, price: p.price } : null,
    };
  } catch {
    return emptyLedger();
  }
}

export function readLedger(store: HintStore, key: string): HintLedger {
  try { return parseLedger(store.getItem(key)); } catch { return emptyLedger(); }
}

/** Guarda y relee: true solo si de verdad quedó escrito. */
function writeLedger(store: HintStore, key: string, led: HintLedger): boolean {
  try {
    const s = JSON.stringify(led);
    store.setItem(key, s);
    return store.getItem(key) === s;
  } catch {
    return false;
  }
}

/** Partida nueva del expediente (de cero, o la anterior terminada): se olvida todo menos una compra sin confirmar. */
export function resetLedger(store: HintStore, key: string): void {
  const { pending } = readLedger(store, key);
  writeLedger(store, key, { ...emptyLedger(), pending });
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

// ─── Ventana ───

export type HintViewKind =
  | 'offer' // comprar o cancelar
  | 'retry' // una compra sin confirmar: repetirla (mismo id) o cancelar
  | 'failed' // rechazada, sin cobro: otra vez o cancelar
  | 'error' // no se pudo leer el saldo o guardar: otra vez o cancelar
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
  log?: (m: string, e?: unknown) => void;
}

const LATE = Symbol('late');

export class HintGate {
  private asking = false;
  private readonly d: HintGateDeps;

  constructor(deps: HintGateDeps) {
    this.d = deps;
  }

  ledger(): HintLedger {
    return readLedger(this.d.store, this.d.key);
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

  private save(led: HintLedger): boolean {
    return writeLedger(this.d.store, this.d.key, led);
  }

  private give(key: string, paid: boolean): HintDecision {
    const led = this.ledger();
    this.save({ ...led, given: [...led.given, key], paid: led.paid + (paid ? 1 : 0), pending: paid ? null : led.pending });
    return 'allow';
  }

  private async sell(key: string): Promise<HintDecision> {
    const { config, shop, ui } = this.d;
    let after: HintViewKind | null = null;
    for (;;) {
      const { paid, pending } = this.ledger();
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
      if (kind === 'error') continue;
      ui.busy();
      const status = await this.charge();
      if (status === 'confirmed') return this.give(key, true);
      if (status === 'insufficient') after = 'poor';
      else if (status === 'rejected') after = 'failed';
      else if (status === 'not-sent') after = 'error';
    }
  }

  private async balance(): Promise<number | null> {
    try {
      const b = await this.limit(this.d.shop.balance());
      return typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : null;
    } catch (e) {
      this.d.log?.('[funtico] no se pudo leer el saldo', e);
      return null;
    }
  }

  /** Envía la compra pendiente (la misma) o una nueva, guardada antes de salir. */
  private async charge(): Promise<PurchaseStatus | 'not-sent'> {
    const led = this.ledger();
    const p = led.pending ?? { id: this.d.newId(), productId: this.d.config.productId, price: this.d.config.price };
    if (!led.pending && !this.save({ ...led, pending: p })) {
      this.d.log?.('[funtico] no se pudo guardar el id de la compra: no se envía');
      return 'not-sent';
    }
    let status: PurchaseStatus = 'unknown';
    try {
      const r = await this.limit(this.d.shop.purchase(p));
      if (r !== LATE) status = r;
    } catch (e) {
      this.d.log?.('[funtico] compra sin respuesta', e);
    }
    if (status === 'insufficient' || status === 'rejected') this.save({ ...this.ledger(), pending: null });
    return status;
  }

  private limit<T>(p: Promise<T>): Promise<T | typeof LATE> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(LATE), this.d.timeoutMs ?? 15_000);
      p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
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
    if (!Object.hasOwn(s.done, p.id)) {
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
