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
 * El candado solo AÑADE: un expediente bloqueado (por el progreso o por el servidor) sigue bloqueado, y quien llama solo
 * pregunta aquí por los que ya están abiertos.
 */
import { ON, chargeOnce, parsePending, positiveInt, readBalance, text, webLock, writeLedger } from './hints';
import type { HintLock, HintShop, HintStore, PendingPurchase, PurchaseStatus } from './hints';
import { FLOPPY_TIMEOUT_MS, readItemCount, type ReadInventory } from './floppies';
import { FLOPPY_GAME_ITEM_ID } from './floppyItem.js';
import { campaignKey, caseRecord, chapterSaveStore, type CampaignProgress, type CaseState } from './progress';
import { savedState } from './resume';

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

export interface GateLedger { v: 1; needs: boolean; open: boolean; pending: PendingPurchase | null }

export const gateKey = (userId: string | number | null, chapter: number): string => campaignKey(userId, `gate_ch${chapter}`);

export function readGate(store: Pick<HintStore, 'getItem'>, key: string): GateLedger {
  try {
    const r = JSON.parse(store.getItem(key) ?? 'null') as Partial<GateLedger> | null;
    if (r && r.v === 1) return { v: 1, needs: r.needs === true, open: r.open === true, pending: parsePending(r.pending) };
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
}
export type GateAnswer = 'items' | 'buy' | 'again' | 'cancel';

export interface GateUi {
  ask(view: GateView): Promise<GateAnswer>;
  busy(chapter: number): void;
  close(): void;
}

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
  log?: (m: string, e?: unknown) => void;
}

export class CaseGates {
  readonly config: GatesConfig;
  readonly canPay: boolean;
  private asking = false;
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
  }

  /**
   * Entrar en un expediente ya abierto (también por URL): true si no tiene candado o se abre ahora. Si tenía la marca pero
   * se entra por otra cosa (partida guardada, completado), queda abierto: esa partida se puede borrar después.
   */
  async enter(chapter: number, progress: CampaignProgress, completed = false): Promise<boolean> {
    if (this.closed(chapter, progress, completed)) return this.request(chapter);
    const led = this.ledger(chapter);
    if (led.needs && !led.open) this.write(chapter, { ...led, open: true });
    return true;
  }

  /** Pregunta y abre. true = abierto (y guardado). Nunca lanza. */
  async request(chapter: number): Promise<boolean> {
    if (this.asking) return false;
    this.asking = true;
    try {
      return await this.ask(chapter);
    } catch (e) {
      this.d.log?.('[funtico] no se pudo abrir el expediente', e);
      return false;
    } finally {
      this.asking = false;
      this.d.ui.close();
    }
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
    for (;;) {
      ui.busy(chapter);
      const have = await this.count();
      const { open, pending } = this.ledger(chapter);
      if (open) return true; // lo abrió otra pestaña mientras tanto
      const price = pending?.price ?? this.config.price;
      const view = (kind: GateViewKind): GateView => ({ kind, chapter, have, need, itemId: this.config.itemId, price, canPay: this.canPay, balance });
      let kind: GateViewKind;
      if (have !== null && have >= need) kind = after === 'nosave' ? 'nosave' : 'ready';
      else if (pending && this.canPay) kind = 'retry'; // también sin mochila: puede que ya se cobrara
      else if (have === null) kind = 'bag';
      else kind = after ?? 'offer';
      after = null;
      const answer = await ui.ask(view(kind));
      if (answer === 'cancel') return false;
      if (answer === 'again' || (have === null && (answer !== 'buy' || !pending))) continue; // sin mochila, solo repetir
      if (answer === 'items') {
        if (have === null || have < need) continue;
        if (this.write(chapter, { ...this.ledger(chapter), open: true })) return true;
        after = 'nosave';
        continue;
      }
      if (!this.canPay || (have !== null && have >= need)) continue; // con los ítems no se cobra
      if (!pending) {
        ui.busy(chapter);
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
      if (status === 'insufficient') { after = 'poor'; balance = null; }
      else if (status === 'rejected') after = 'failed';
      else if (status === 'not-sent') after = 'notsent';
      // 'changed' y 'unknown': se vuelve a preguntar con el libro al día
    }
  }

  /** Dentro del cerrojo, con el libro releído. `changed` = lo que se aceptó ya no vale. */
  private async buy(chapter: number, price: number, shown: PendingPurchase | null): Promise<PurchaseStatus | 'not-sent' | 'given' | 'changed'> {
    const { open, pending } = this.ledger(chapter);
    if (open) return 'given';
    if ((pending?.price ?? this.config.price) !== price || (shown && pending?.id !== shown.id)) return 'changed';
    const save = (p: PendingPurchase | null): boolean => this.write(chapter, { ...this.ledger(chapter), pending: p });
    const status = await chargeOnce({
      shop: this.d.shop, pending, timeoutMs: this.timeoutMs, log: this.d.log,
      fresh: () => ({ id: this.d.newId(), productId: this.config.productId, price: this.config.price }),
      persist: save,
      clear: () => { save(null); },
    });
    if (status !== 'confirmed') return status;
    // Cobrado y sin poder apuntarlo: la compra sigue pendiente y el reintento repite su id, sin cobrar otra vez
    return this.write(chapter, { ...this.ledger(chapter), open: true, pending: null }) ? 'given' : 'unknown';
  }
}
