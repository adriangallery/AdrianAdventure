/** F12.9: textos y ventana del candado de un expediente (reglas en gates.ts; estilo y medidas en pixelDialog.ts). */
import { t } from '../i18n';
import { FLOPPY_GAME_ITEM_ID } from './floppyItem.js';
import type { CaseGates, GateAnswer, GateUi, GateView } from './gates';
import { PixelDialog } from './pixelDialog';

const items = (n: number): string => (n === 1 ? t('gate.items1') : t('gate.items', { n }));
const tokens = (n: number): string => (n === 1 ? t('gate.tokens1') : t('gate.tokens', { n }));

/** «N ítems o T tokens»; solo los ítems donde no se puede pagar. */
function askText(need: number, price: number, canPay: boolean): string {
  return canPay ? t('gate.either', { items: items(need), tokens: tokens(price) }) : items(need);
}
export const gateAsk = (g: CaseGates): string => askText(g.config.itemCount, g.config.price, g.canPay);

/** Lo que ha pasado, con los mismos textos de cobro que las pistas. */
const HAPPENED: Partial<Record<GateView['kind'], string>> = {
  retry: 'hint.retry', poor: 'hint.poor', failed: 'hint.failed', balance: 'hint.error', notsent: 'hint.notsent',
  bag: 'gate.bag', ready: 'gate.ready', nosave: 'gate.nosave',
};

export class GateDialog extends PixelDialog<GateAnswer> implements GateUi {
  private chapter = 0;

  constructor() {
    super('funtico-gate', 'gate');
  }

  protected title(): string {
    return t('gate.title', { n: this.chapter });
  }

  busy(chapter: number): void {
    this.chapter = chapter;
    this.wait();
  }

  ask(v: GateView): Promise<GateAnswer> {
    this.chapter = v.chapter;
    const lines: [string, string][] = [];
    const buttons: [string, string, GateAnswer][] = [];
    const happened = HAPPENED[v.kind];
    if (happened) lines.push(['gate-message', t(happened)]);
    if (v.kind === 'confirm') {
      lines.push(['gate-message', t('gate.confirm', { n: v.chapter, tokens: tokens(v.price) })]);
      if (v.balance !== null) lines.push(['gate-balance', v.balance === 1 ? t('hint.balance1') : t('hint.balance', { balance: v.balance })]);
      buttons.push(['gate-buy', t('gate.pay', { tokens: tokens(v.price) }), 'buy']);
    } else if (v.kind === 'bag') {
      buttons.push(['gate-again', t('camp.tryAgain'), 'again']);
    } else {
      const ready = v.kind === 'ready' || v.kind === 'nosave';
      if (!ready) lines.push(['gate-ask', t('gate.opens', { ask: askText(v.need, v.price, v.canPay) })]);
      if (v.itemId === FLOPPY_GAME_ITEM_ID) lines.push(['gate-item', t('gate.item', { name: t('items.floppyOne') })]);
      lines.push(['gate-have', t('gate.have', { have: v.have ?? 0, need: v.need })], ['gate-keep', t('gate.keep')]);
      if (ready) buttons.push(['gate-open', t('gate.open'), 'items']);
      else if (v.canPay) buttons.push(['gate-buy', v.kind === 'retry' ? t('camp.tryAgain') : t('gate.pay', { tokens: tokens(v.price) }), 'buy']);
    }
    buttons.push(['gate-cancel', t(buttons.length ? 'hint.cancel' : 'hint.close'), 'cancel']);
    return this.question(v.kind, lines, buttons);
  }
}
