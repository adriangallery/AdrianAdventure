/**
 * F12.7: ventana de las pistas de pago (HTML por encima del diario, como `notice.ts`): precio, saldo y comprar/cancelar.
 * Texto ≥ 14 px, botones ≥ 44 px; en horizontal bajo (568×320) los botones van en fila y la caja se desplaza si no cabe.
 */
import { C, MIN_TEXT, MIN_TOUCH } from '../ui';
import { fontStack, t } from '../i18n';
import type { HintAnswer, HintUi, HintView } from './hints';

const ID = 'funtico-hint';

export class HintDialog implements HintUi {
  private wrap: HTMLElement | null = null;
  private box: HTMLElement | null = null;
  private answer: ((a: HintAnswer) => void) | null = null;

  /** En captura: ni el juego ni el diario ven el teclado mientras la ventana está abierta; Escape cancela. */
  private readonly onKey = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.type === 'keydown' && e.key === 'Escape') this.reply('cancel');
  };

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
    this.paint(v.kind, lines, buttons);
    return new Promise((resolve) => { this.answer = resolve; });
  }

  busy(): void {
    this.answer = null;
    this.paint('busy', [['hint-message', t('hint.busy')]], []);
  }

  close(): void {
    this.answer = null;
    this.wrap?.remove();
    this.wrap = null;
    this.box = null;
    for (const k of ['keydown', 'keyup'] as const) window.removeEventListener(k, this.onKey, true);
  }

  /** Solo vale la primera respuesta de cada pregunta (un doble toque no contesta dos veces). */
  private reply(a: HintAnswer): void {
    const f = this.answer;
    this.answer = null;
    f?.(a);
  }

  private paint(state: string, lines: [string, string][], buttons: [string, string, HintAnswer][]): void {
    const { wrap, box } = this.mount();
    wrap.dataset.state = state;
    const title = document.createElement('h2');
    title.id = 'funtico-hint-title';
    title.dataset.id = 'hint-title';
    title.textContent = t('hint.title');
    title.style.cssText = `margin:0;color:${C.yellow};font:inherit;font-size:16px;line-height:1.4;text-align:center;`;
    const body = lines.map(([id, s]) => {
      const p = document.createElement('p');
      p.dataset.id = id;
      p.textContent = s;
      p.style.cssText = `margin:0;color:${id === 'hint-message' ? C.white : C.lilac};font-size:${MIN_TEXT}px;line-height:1.5;text-align:center;`;
      return p;
    });
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;justify-content:center;';
    for (const [id, label, a] of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = id;
      b.textContent = label;
      b.style.cssText = `min-height:${MIN_TOUCH + 4}px;padding:10px 12px;background:#1c1a30;color:${a === 'cancel' ? C.white : C.yellow};border:2px solid ${a === 'cancel' ? '#4a4280' : C.yellow};font-family:inherit;font-size:${MIN_TEXT}px;line-height:1.3;cursor:pointer;flex:1 1 180px;`;
      b.addEventListener('click', () => this.reply(a));
      row.appendChild(b);
    }
    box.replaceChildren(title, ...body, ...(buttons.length ? [row] : []));
    box.focus({ preventScroll: true });
  }

  private mount(): { wrap: HTMLElement; box: HTMLElement } {
    if (this.wrap && this.box) return { wrap: this.wrap, box: this.box };
    const wrap = document.createElement('div');
    wrap.id = ID;
    // El diario está en z-index 9000
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;background:rgba(4,4,10,.82);box-sizing:border-box;'
      + ['top', 'right', 'bottom', 'left'].map((s) => `padding-${s}:max(12px,env(safe-area-inset-${s}));`).join('');
    const box = document.createElement('div');
    box.tabIndex = -1;
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'funtico-hint-title');
    box.setAttribute('aria-live', 'polite');
    box.style.cssText = `max-width:520px;width:100%;max-height:100%;overflow:auto;outline:none;background:#12111f;border:2px solid #4a4280;padding:16px;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;font-family:${fontStack()};`;
    wrap.appendChild(box);
    for (const k of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click']) wrap.addEventListener(k, (e) => e.stopPropagation());
    for (const k of ['keydown', 'keyup'] as const) window.addEventListener(k, this.onKey, true);
    document.body.appendChild(wrap);
    this.wrap = wrap;
    this.box = box;
    return { wrap, box };
  }
}
