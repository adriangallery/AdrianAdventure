/**
 * F12.9 (plan FUNTICO_ADVENTURE): candado de los expedientes 3, 4 y 5. ADEMÁS de acabar el anterior piden una de dos
 * cosas: tener N ítems en la mochila de Funtico (solo se LEEN: no se gastan) o pagar tokens. APAGADO por defecto: sin
 * configuración completa no se instala nada y la Campaign es la de siempre.
 *
 * Lógica pura (sin DOM ni red: mochila, cobro y ventana se inyectan), probada en Node (tests/funtico-gates.test.mjs).
 *
 * Libro por expediente (`…_gate_ch<N>`, fuera de `…_ch<N>_*`: empezar el caso de cero no lo toca):
 *   needs    el anterior se terminó CON el candado encendido (`noteFinished`, justo al terminarlo). Sin esta marca, un
 *            expediente que ya está abierto lo estaba de antes y no se le quita a nadie.
 *   open     abierto con ítems o tokens: para siempre, aunque luego falten los ítems.
 *   pending  compra sin confirmar (protocolo de hints.ts: id guardado antes de enviar y el mismo hasta una respuesta
 *            definitiva, dentro de un cerrojo entre pestañas).
 *
 *   by       cómo se abrió (solo con `remote`): con qué se le pide al servidor.
 *
 * F12.9b: con `remote` (apagado por defecto; null = nada cambia) el libro se fusiona con el del save-server: abierto en
 * cualquiera de los dos = abierto. El servidor nunca cierra nada aquí: si falla, tarda o rechaza, manda el libro local y
 * lo que no se haya subido se reintenta en la carga siguiente (`sync`). Solo COBRAR lo necesita: antes de mirar el saldo
 * (pudo gastarse en otro dispositivo, comprando esto mismo) y otra vez justo antes de cobrar se le pide abrirlo como ya
 * comprado. Si lo abre, no se cobra; solo se cobra si contesta que esa compra no existe
 * (`purchase_not_found`). Con cualquier otra cosa (apagado, caído, sin verificador, respuesta rara) no se cobra: podría
 * estar ya pagado en otro dispositivo.
 *
 * F12.6b13: esa segunda pregunta es ahora pedir TURNO (`reserve`): el servidor se lo da a un solo dispositivo a la vez y,
 * sin él, no se cobra. `hold` (solo con `remote`) es el id con el que se pide: se guarda antes y es el mismo hasta abrir
 * el caso o soltar el turno, así que recargar no se bloquea a sí mismo. Se suelta solo si es seguro que no se cobró; con una
 * duda, no. Soltado, el intento siguiente lleva otro id: un perfil del navegador clonado no comparte turno con el original.
 *
 * El candado solo AÑADE: un expediente bloqueado (por el progreso o por el servidor) sigue bloqueado, y quien llama solo
 * pregunta aquí por los que ya están abiertos.
 */
import { ON, chargeOnce, parsePending, positiveInt, readBalance, text, webLock, writeLedger } from './hints';
import type { HintLock, HintShop, HintStore, PendingPurchase, PurchaseStatus } from './hints';
import { FLOPPY_TIMEOUT_MS, readItemCount, type ReadInventory } from './floppies';
import { FLOPPY_GAME_ITEM_ID } from './floppyItem.js';
import { campaignKey, caseRecord, chapterSaveStore, type CampaignProgress, type CaseState } from './progress';
import { savedState } from './resume';
import type { CasesView, CaseTurn, CaseVia } from './cases.js';

export const GATED_CASES: readonly number[] = [3, 4, 5];

// ─── Configuración ───

export interface GatesConfig {
  /** Tokens por abrir un expediente. */
  price: number;
  /** Id del producto en Funtico. */
  productId: string;
  /** `GameItemId` del ítem en el portal de Funtico. */
  itemId: string;
  /** Cuántos hay que tener. */
  itemCount: number;
}

/** Configuración de compilación (`VITE_FUNTICO_GATES*`) → null = apagado. A medias también es apagado, con aviso. */
export function gatesConfig(env: Record<string, unknown>, warn: (m: string) => void = () => {}): GatesConfig | null {
  if (!ON.test(text(env.VITE_FUNTICO_GATES))) return null;
  const price = positiveInt(env.VITE_FUNTICO_GATES_PRICE);
  const itemCount = positiveInt(env.VITE_FUNTICO_GATES_ITEM_COUNT);
  const productId = text(env.VITE_FUNTICO_GATES_PRODUCT);
  const itemId = text(env.VITE_FUNTICO_GATES_ITEM);
  if (price === null || itemCount === null || !productId || !itemId) {
    warn('[funtico] VITE_FUNTICO_GATES encendido sin PRICE, PRODUCT, ITEM o ITEM_COUNT válidos: expedientes sin candado');
    return null;
  }
  return { price, productId, itemId, itemCount };
}

/** Solo pruebas, en simulado (`?mock=1&qa=1&gates=1`, mochila con `floppies=N`). Quien llama comprueba el modo. */
export function qaGatesConfig(search: string): (GatesConfig & { balance: number }) | null {
  const p = new URLSearchParams(search);
  if (p.get('mock') !== '1' || p.get('qa') !== '1' || p.get('gates') !== '1') return null;
  const balance = p.get('gateBalance');
  return {
    price: positiveInt(p.get('gatePrice')) ?? 7,
    productId: 'qa-case',
    itemId: FLOPPY_GAME_ITEM_ID,
    itemCount: positiveInt(p.get('gateItems')) ?? 3,
    balance: balance !== null && /^\d{1,9}$/.test(balance) ? Number(balance) : 20,
  };
}

// ─── Libro ───

export interface GateLedger { v: 1; needs: boolean; open: boolean; pending: PendingPurchase | null; by?: CaseVia; hold?: string }

export const gateKey = (userId: string | number | null, chapter: number): string => campaignKey(userId, `gate_ch${chapter}`);

export function readGate(store: Pick<HintStore, 'getItem'>, key: string): GateLedger {
  try {
    const r = JSON.parse(store.getItem(key) ?? 'null') as Partial<GateLedger> | null;
    if (r && r.v === 1) {
      const led: GateLedger = { v: 1, needs: r.needs === true, open: r.open === true, pending: parsePending(r.pending) };
      if (r.by === 'items' || r.by === 'purchase') led.by = r.by;
      // Con la compra pendiente dañada ya no se sabe qué se cobró: se pide turno como un dispositivo nuevo, que espera
      if (typeof r.hold === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.hold) && (led.pending || (r.pending ?? null) === null)) led.hold = r.hold;
      return led;
    }
  } catch { /* de cero */ }
  return { v: 1, needs: false, open: false, pending: null };
}

// ─── Ventana ───

export type GateViewKind =
  | 'offer' // qué pide, cuántos ítems tiene y, si se puede pagar, el botón de tokens
  | 'ready' // tiene los ítems: abrir
  | 'confirm' // confirmar el pago
  | 'retry' // una compra sin confirmar: repetirla (mismo id)
  | 'bag' // la mochila no contesta: reintentar
  | 'poor' | 'failed' | 'balance' | 'notsent' // como `offer`, con lo que ha pasado
  | 'unsure' // no se sabe si ya está comprado (en otro dispositivo): no se cobra, y no se dice que no se haya cobrado nunca
  | 'busy' // otro dispositivo del jugador lo está comprando
  | 'nosave'; // no se pudo guardar que está abierto

export interface GateView {
  kind: GateViewKind;
  chapter: number;
  /** null = no se sabe. */
  have: number | null;
  need: number;
  itemId: string;
  price: number;
  /** Aquí se puede pagar. Si no, ni botón ni precio. */
  canPay: boolean;
  balance: number | null;
  /** Solo en `busy`: segundos que le quedan al turno del otro dispositivo. */
  wait?: number;
}
export type GateAnswer = 'items' | 'buy' | 'again' | 'cancel';

export interface GateUi {
  ask(view: GateView): Promise<GateAnswer>;
  busy(chapter: number): void;
  close(): void;
}

/** F12.9b: el libro del save-server. Puede lanzar o no contestar nunca: CaseGates pone el tope. */
export interface CaseRemote {
  /** null = el save-server contesta que no lleva expedientes (apagado allí). */
  read(): Promise<CasesView | null>;
  needs(chapter: number): Promise<CasesView>;
  /** Rechazo del servidor: el error lleva su código en `serverCode`. */
  open(chapter: number, by: CaseVia): Promise<CasesView>;
  /** Turno para cobrar. Solo con `turn` se cobra, y durante `seconds`. */
  reserve(chapter: number, id: string): Promise<CaseTurn>;
  release(chapter: number, turn: string): Promise<CasesView>;
}
/** El único rechazo con el que se sigue hacia el cobro: el servidor lo ha comprobado y ese expediente no está comprado. */
const NOT_BOUGHT = 'purchase_not_found';
/** El servidor contesta, pero no ha podido saber si está comprado: puede ser porque otro dispositivo lo está pagando. */
const IN_DOUBT: readonly unknown[] = ['funtico_unavailable', 'purchase_timeout'];
/** Tope de cada llamada al save-server: pasado esto manda el libro local. */
export const REMOTE_TIMEOUT_MS = 3000;

export interface CaseGatesDeps {
  config: GatesConfig;
  store: HintStore & { removeItem(key: string): void };
  userId: string | number | null;
  read: ReadInventory;
  shop: HintShop;
  ui: GateUi;
  newId: () => string;
  timeoutMs?: number;
  /** Tope de la lectura de la mochila. */
  bagMs?: number;
  lock?: HintLock;
  /** F12.9b: null o ausente = solo el libro local. */
  remote?: CaseRemote | null;
  remoteMs?: number;
  /** Reloj, en ms. */
  now?: () => number;
  log?: (m: string, e?: unknown) => void;
}

export class CaseGates {
  readonly config: GatesConfig;
  readonly canPay: boolean;
  private asking = false;
  /** La lectura del servidor en marcha o ya buena (con tope): `request` la espera para no pedir lo que ya se abrió en otro sitio. */
  private syncing: Promise<boolean> | null = null;
  private readonly d: CaseGatesDeps;
  private readonly timeoutMs: number;
  private readonly lock: HintLock;

  constructor(deps: CaseGatesDeps) {
    this.d = deps;
    this.config = deps.config;
    this.canPay = deps.shop.blocked === null;
    this.timeoutMs = deps.timeoutMs ?? 15_000;
    this.lock = deps.lock ?? webLock(this.timeoutMs * 1.5); // más que un cobro ajeno sin respuesta
  }

  ledger(chapter: number): GateLedger {
    return readGate(this.d.store, gateKey(this.d.userId, chapter));
  }

  /** ¿A este expediente, que por lo demás ya está abierto, le falta el candado? `completed` = lo dice el servidor. */
  closed(chapter: number, progress: CampaignProgress, completed = false): boolean {
    if (!GATED_CASES.includes(chapter)) return false;
    const led = this.ledger(chapter);
    if (led.open || !led.needs) return false;
    const rec = caseRecord(progress, chapter);
    return !(completed || rec.stars > 0 || rec.completions > 0 || this.hasSave(chapter));
  }

  /** El estado del mapa con el candado puesto. */
  state(base: CaseState, chapter: number, progress: CampaignProgress, completed = false): CaseState {
    return base === 'open' && this.closed(chapter, progress, completed) ? 'gated' : base;
  }

  /** Al terminar un expediente: si el siguiente aún no estaba abierto (bloqueado o sin nivel), se abrirá con el candado puesto. */
  noteFinished(chapter: number, nextWas: CaseState): void {
    const next = chapter + 1;
    if (nextWas === 'open' || !GATED_CASES.includes(next)) return;
    this.write(next, { ...this.ledger(next), needs: true });
    const { remote } = this.d;
    if (remote) this.track(this.call(() => remote.needs(next)));
  }

  /**
   * Entrar en un expediente ya abierto (también por URL): true si no tiene candado o se abre ahora. Si tenía la marca pero
   * se entra por otra cosa (partida guardada, completado), queda abierto: esa partida se puede borrar después.
   */
  async enter(chapter: number, progress: CampaignProgress, completed = false): Promise<boolean> {
    // F12.9b: por URL o en un dispositivo nuevo el libro local puede no saber nada todavía
    if (this.d.remote && !completed && GATED_CASES.includes(chapter) && !this.ledger(chapter).open) await this.sync();
    if (this.closed(chapter, progress, completed)) return this.prompt(chapter, false); // ya leído: no se espera otro tope
    const led = this.ledger(chapter);
    if (led.needs && !led.open) this.write(chapter, { ...led, open: true });
    return true;
  }

  /** Pregunta y abre. true = abierto (y guardado). Nunca lanza. */
  request(chapter: number): Promise<boolean> {
    return this.prompt(chapter, true);
  }

  private async prompt(chapter: number, sync: boolean): Promise<boolean> {
    if (this.asking) return false;
    this.asking = true;
    try {
      if (sync && this.d.remote) {
        this.d.ui.busy(chapter);
        await this.sync();
        if (this.ledger(chapter).open) return true;
      }
      return await this.ask(chapter);
    } catch (e) {
      this.d.log?.('[funtico] no se pudo abrir el expediente', e);
      return false;
    } finally {
      this.asking = false;
      this.d.ui.close();
    }
  }

  /**
   * F12.9b: trae lo del servidor al libro local y, sin esperarlo, sube lo que allí falte. true = el libro ha cambiado.
   * Una vez por página (si falla, el siguiente intento la repite); nunca lanza y nunca tarda más que `remoteMs`. Sin `remote`, no hace nada.
   */
  sync(): Promise<boolean> {
    const { remote } = this.d;
    if (!remote) return Promise.resolve(false);
    return this.syncing ?? this.track(this.call(() => remote.read()), (v) => { void this.upload(remote, v); }); // caído: no se sube nada
  }

  /** Fusiona lo que conteste y lo deja como la lectura de esta página; fallida, no se queda puesta. */
  private track(answer: Promise<CasesView | null>, then?: (v: CasesView) => void): Promise<boolean> {
    const run: Promise<boolean> = answer.then((v) => {
      if (!v && this.syncing === run) this.syncing = null;
      const changed = this.merge(v);
      if (v) then?.(v);
      return changed;
    });
    this.syncing = run;
    return run;
  }

  /** Lo abierto y lo marcado aquí que el servidor no tiene. Un rechazo no toca el libro local. */
  private async upload(remote: CaseRemote, there: CasesView): Promise<void> {
    for (const n of GATED_CASES) {
      const led = this.ledger(n);
      if (there.open.includes(n)) continue;
      // Sin `by` (abierto antes de F12.9b, o por tener la partida guardada): por si tiene los ítems
      if (led.open) await this.call(() => remote.open(n, led.by ?? 'items'));
      else if (led.needs && !there.needs.includes(n)) await this.call(() => remote.needs(n));
    }
  }

  /** Solo suma: abierto o con candado en el servidor → también aquí. */
  private merge(view: CasesView | null): boolean {
    let changed = false;
    for (const n of view ? GATED_CASES : []) {
      const led = this.ledger(n);
      const next = { ...led, open: led.open || view!.open.includes(n), needs: led.needs || view!.needs.includes(n) };
      if (next.open === led.open && next.needs === led.needs) continue;
      if (this.write(n, next)) changed = true;
    }
    return changed;
  }

  /** Una llamada al servidor con tope. null = caído, tarde o rechazada (queda en el registro). */
  private async call<T extends CasesView>(fn: () => Promise<T | null>): Promise<T | null> {
    const ms = this.d.remoteMs ?? REMOTE_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout (${ms} ms)`)), ms); });
      return await Promise.race([fn(), late]);
    } catch (e) {
      this.d.log?.('[funtico] expedientes: el servidor no lo ha apuntado; manda el libro local', e);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Abre en el libro local y, si hay servidor, lo sube ya (con tope): los ítems podrían no estar en la carga siguiente. */
  private async open(chapter: number, by: CaseVia, change: Partial<GateLedger> = {}): Promise<boolean> {
    const { remote } = this.d;
    if (!this.write(chapter, { ...this.ledger(chapter), ...change, open: true, ...(remote ? { by } : {}) })) return false;
    if (remote) await this.call(() => remote.open(chapter, by));
    return true;
  }

  private hasSave(chapter: number): boolean {
    try {
      return savedState(chapterSaveStore(this.d.store, this.d.userId, chapter).getItem('adrian_adventure_save')) !== null;
    } catch {
      return false;
    }
  }

  private write(chapter: number, led: GateLedger): boolean {
    return writeLedger(this.d.store, gateKey(this.d.userId, chapter), led);
  }

  private async count(): Promise<number | null> {
    try {
      return await readItemCount(this.d.read, this.config.itemId, this.d.bagMs ?? FLOPPY_TIMEOUT_MS);
    } catch (e) {
      this.d.log?.('[funtico] mochila no leída: el expediente sigue cerrado', e);
      return null;
    }
  }

  private async ask(chapter: number): Promise<boolean> {
    const { shop, ui } = this.d;
    const need = this.config.itemCount;
    let after: GateViewKind | null = null;
    let balance: number | null = null;
    let wait: number | null = null;
    for (;;) {
      ui.busy(chapter);
      const have = await this.count();
      const { open, pending } = this.ledger(chapter);
      if (open) return true; // lo abrió otra pestaña mientras tanto
      const price = pending?.price ?? this.config.price;
      const view = (kind: GateViewKind): GateView => ({ kind, chapter, have, need, itemId: this.config.itemId, price, canPay: this.canPay, balance });
      let kind: GateViewKind;
      if (have !== null && have >= need) kind = after === 'nosave' ? 'nosave' : 'ready';
      else if (wait !== null) kind = 'busy';
      else if (pending && this.canPay) kind = 'retry'; // también sin mochila: puede que ya se cobrara
      else if (have === null) kind = 'bag';
      else kind = after ?? 'offer';
      after = null;
      const answer = await ui.ask(kind === 'busy' && wait !== null ? { ...view(kind), wait } : view(kind));
      wait = null;
      if (answer === 'cancel') return false;
      if (answer === 'again' || (have === null && (answer !== 'buy' || !pending))) continue; // sin mochila, solo repetir
      if (answer === 'items') {
        if (have === null || have < need) continue;
        if (await this.open(chapter, 'items')) return true;
        after = 'nosave';
        continue;
      }
      if (!this.canPay || (have !== null && have >= need)) continue; // con los ítems no se cobra
      if (!pending) {
        ui.busy(chapter);
        const bought = await this.alreadyBought(chapter);
        if (bought === 'given') return true;
        if (typeof bought === 'object') { wait = bought.busy; continue; }
        if (bought === 'unknown') { after = 'unsure'; continue; }
        balance = await readBalance(shop, this.timeoutMs, this.d.log);
        if (balance === null) { after = 'balance'; continue; }
        if (balance < price) { after = 'poor'; continue; }
        if (await ui.ask(view('confirm')) !== 'buy') continue;
      }
      ui.busy(chapter);
      const status = await this.lock(gateKey(this.d.userId, chapter), () => this.buy(chapter, price, pending)).catch((e): 'not-sent' => {
        this.d.log?.('[funtico] sin turno para comprar: otra pestaña lo tiene', e);
        return 'not-sent';
      });
      if (status === 'given') return true;
      if (typeof status === 'object') { wait = status.busy; continue; }
      if (status === 'insufficient') { after = 'poor'; balance = null; }
      else if (status === 'rejected') after = 'failed';
      else if (status === 'not-sent') after = 'notsent';
      // 'changed' y 'unknown': se vuelve a preguntar con el libro al día
    }
  }

  /**
   * F12.9b: otro dispositivo pudo abrirlo, o pagarlo sin que el servidor llegara a apuntarlo. `no` = se puede cobrar (el
   * servidor dice que no está comprado, o no hay servidor); `unknown` = no se sabe: no se cobra;
   * `busy` = no se sabe porque otro dispositivo tiene el turno.
   */
  private async alreadyBought(chapter: number): Promise<'given' | 'no' | 'unknown' | { busy: number }> {
    const { remote } = this.d;
    if (!remote) return 'no';
    let notBought = false;
    let inDoubt = false;
    const view = await this.call(async () => {
      try {
        return await remote.open(chapter, 'purchase');
      } catch (e) {
        const code = (e as { serverCode?: unknown } | null)?.serverCode;
        inDoubt = IN_DOUBT.includes(code);
        if (code !== NOT_BOUGHT) throw e;
        notBought = true;
        return null;
      }
    });
    this.merge(view);
    if (view?.open.includes(chapter)) return 'given'; // aunque no se haya podido apuntar aquí
    if (notBought) return 'no';
    if (!inDoubt) return 'unknown';
    return this.lock(gateKey(this.d.userId, chapter), (alone) => this.whoHolds(chapter, alone === true)).catch((): 'unknown' => 'unknown');
  }

  /** Dentro del cerrojo. Solo pedir turno dice si lo tiene otro; si resulta que nos lo dan, se suelta: aquí no se cobra. */
  private async whoHolds(chapter: number, alone: boolean): Promise<'given' | 'unknown' | { busy: number }> {
    const { open, pending, hold } = this.ledger(chapter);
    if (open) return 'given';
    if (pending) return 'unknown'; // otra pestaña la ha dejado dudosa: ese turno, que es el nuestro, no se suelta
    const turn = await this.takeTurn(chapter);
    if (turn === 'given') return turn;
    if (turn === null || turn === 'not-sent') return 'unknown';
    if ('busy' in turn) return turn;
    // Sin navigator.locks (`alone` false) otra pestaña puede haber leído el id recién escrito y estar a punto de pagar con
    // este mismo turno, sin que el libro lo diga aún: no se suelta nunca. Con él, tampoco si quedaba algo de antes (el id ya
    // estaba, o hay una compra apuntada). Caduca solo
    if (alone && hold === undefined && !this.ledger(chapter).pending) await turn.release();
    return 'unknown';
  }

  /** F12.6b13: turno del servidor para cobrar (ya comprueba que no esté comprado). null = sin servidor: no hace falta. */
  private async takeTurn(chapter: number): Promise<null | 'given' | 'not-sent' | { busy: number } | { release: () => Promise<void>; valid: () => boolean }> {
    const { remote } = this.d;
    if (!remote) return null;
    const hold = this.ledger(chapter).hold ?? this.d.newId();
    if (!this.write(chapter, { ...this.ledger(chapter), hold })) return 'not-sent';
    const now = this.d.now ?? Date.now;
    const asked = now();
    const r = await this.call(() => remote.reserve(chapter, hold));
    this.merge(r);
    if (r?.open.includes(chapter)) return 'given';
    if (r?.busy !== undefined) return { busy: r.busy };
    const turn = r?.turn;
    const seconds = r?.seconds;
    if (!turn || !seconds) return 'not-sent';
    return {
      // Con la respuesta del servidor (suelto seguro) se olvida el id. Sin ella se conserva: puede seguir siendo nuestro
      release: async () => {
        if (!await this.call(() => remote.release(chapter, turn))) return;
        const led = this.ledger(chapter);
        if (led.hold === hold && !led.pending) this.write(chapter, { ...led, hold: undefined });
      },
      valid: () => { const gone = now() - asked; return gone >= 0 && gone + this.timeoutMs < seconds * 1000; },
    };
  }

  /** Dentro del cerrojo, con el libro releído. `changed` = lo que se aceptó ya no vale. */
  private async buy(chapter: number, price: number, shown: PendingPurchase | null): Promise<PurchaseStatus | 'not-sent' | 'given' | 'changed' | { busy: number }> {
    if (this.ledger(chapter).open) return 'given';
    const turn = await this.takeTurn(chapter);
    if (turn === 'given' || turn === 'not-sent' || (turn && 'busy' in turn)) return turn;
    const { open, pending } = this.ledger(chapter);
    if (open) return 'given';
    /** Seguro que no se cobró. Con tope y dentro del cerrojo: si llega tarde o se pierde, solo suelta (o deja caducar) ESTE turno. */
    const release = async (): Promise<void> => { await turn?.release(); };
    if ((pending?.price ?? this.config.price) !== price || (shown && pending?.id !== shown.id)) {
      if (!pending) await release();
      return 'changed';
    }
    // Aparato dormido con el turno en la mano: si puede caducar con el cobro en marcha, no se envía
    if (turn && !turn.valid()) {
      if (!pending) await release();
      return 'not-sent';
    }
    const save = (p: PendingPurchase | null): boolean => this.write(chapter, { ...this.ledger(chapter), pending: p });
    const status = await chargeOnce({
      shop: this.d.shop, pending, timeoutMs: this.timeoutMs, log: this.d.log,
      fresh: () => ({ id: this.d.newId(), productId: this.config.productId, price: this.config.price }),
      persist: save,
      clear: () => { save(null); },
    });
    if (status === 'insufficient' || status === 'rejected' || (status === 'not-sent' && !pending)) await release();
    if (status !== 'confirmed') return status;
    // Cobrado y sin poder apuntarlo: la compra sigue pendiente y el reintento repite su id, sin cobrar otra vez
    return await this.open(chapter, 'purchase', { pending: null, hold: undefined }) ? 'given' : 'unknown';
  }
}
