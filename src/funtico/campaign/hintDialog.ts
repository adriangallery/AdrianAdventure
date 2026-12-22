/** F12.7: ventana de las pistas de pago: precio, saldo y comprar/cancelar (estilo y medidas en pixelDialog.ts). */
import { t } from '../i18n';
import { PixelDialog } from './pixelDialog';
import type { HintAnswer, HintUi, HintView } from './hints';

export class HintDialog extends PixelDialog<HintAnswer> implements HintUi {
  constructor() {
    super('funtico-hint', 'hint');
  }

  protected title(): string {
    return t('hint.title');
  }

  busy(stage: 'balance' | 'buying', cancel: () => void): void {
    if (stage === 'buying') this.wait(t('hint.buying'), { label: t('hint.close'), cancel });
    else this.wait(t('hint.busy'), { label: t('hint.cancel'), cancel });
  }

  ask(v: HintView): Promise<HintAnswer> {
    const sells = v.kind === 'offer' || v.kind === 'retry' || v.kind === 'failed';
    const lines: [string, string][] = [];
    if (v.kind !== 'offer') lines.push(['hint-message', t(`hint.${v.kind}`, { max: v.max })]);
    if (sells || v.kind === 'poor') {
      lines.push(['hint-price', v.price === 1 ? t('hint.price1') : t('hint.price', { price: v.price })]);
      if (v.balance !== null) lines.push(['hint-balance', v.balance === 1 ? t('hint.balance1') : t('hint.balance', { balance: v.balance })]);
    }
    if (sells) lines.push(['hint-left', t('hint.left', { left: v.left })]);
    const buttons: [string, string, HintAnswer][] = [];
    if (v.kind === 'offer') buttons.push(['hint-buy', t('hint.buy', { price: v.price }), 'buy']);
    else if (sells || v.kind === 'error' || v.kind === 'notsent') buttons.push(['hint-buy', t('camp.tryAgain'), 'buy']);
    if (v.ad && (sells || v.kind === 'poor')) buttons.push(['hint-ad', t('hint.ad'), 'ad']);
    buttons.push(['hint-cancel', t(buttons.length ? 'hint.cancel' : 'hint.close'), 'cancel']);
    return this.question(v.kind, lines, buttons);
  }
}
