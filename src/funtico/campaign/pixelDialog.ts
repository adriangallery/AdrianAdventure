/**
 * F12.7: la ventana con nuestro estilo de píxel (HTML por encima del juego y del diario, como `notice.ts`), común a las
 * pistas de pago (hintDialog.ts) y a los expedientes con candado (F12.9, gateDialog.ts).
 * Texto ≥ 14 px, botones ≥ 44 px; en horizontal bajo (568×320) los botones van en fila y la caja se desplaza si no cabe.
 */
import { C, MIN_TEXT, MIN_TOUCH } from '../ui';
import { fontStack, t } from '../i18n';

/** `A` = respuestas posibles; `cancel` es la de Escape. Los `data-id` empiezan por `prefix`. */
export abstract class PixelDialog<A extends string> {
  private wrap: HTMLElement | null = null;
  private box: HTMLElement | null = null;
  private answer: ((a: A | 'cancel') => void) | null = null;

  protected constructor(private readonly id: string, private readonly prefix: string) {}

  protected abstract title(): string;

  /** En captura: ni el juego ni el diario ven el teclado mientras la ventana está abierta; Escape cancela. */
  private readonly onKey = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.type === 'keydown' && e.key === 'Escape') this.reply('cancel');
  };

  /** Pinta la pregunta y espera su respuesta. Los toques de los primeros `graceMs` no cuentan (Escape sí). */
  protected question(state: string, lines: [string, string][], buttons: [string, string, A | 'cancel'][], graceMs = 0): Promise<A | 'cancel'> {
    this.paint(state, lines, buttons, graceMs);
    return new Promise((resolve) => { this.answer = resolve; });
  }

  /** Espera. Con `exit` se puede cerrar (su botón no atiende al segundo toque de un doble toque; Escape sí vale). */
  protected wait(message = t('hint.busy'), exit?: { label: string; cancel: () => void }): void {
    this.answer = exit ? () => exit.cancel() : null;
    this.paint('busy', [[`${this.prefix}-message`, message]], exit ? [[`${this.prefix}-cancel`, exit.label, 'cancel']] : [], exit ? 400 : 0);
  }

  close(): void {
    this.answer = null;
    this.wrap?.remove();
    this.wrap = null;
    this.box = null;
    for (const k of ['keydown', 'keyup'] as const) window.removeEventListener(k, this.onKey, true);
  }

  /** Solo vale la primera respuesta de cada pregunta (un doble toque no contesta dos veces). */
  private reply(a: A | 'cancel'): void {
    const f = this.answer;
    this.answer = null;
    f?.(a);
  }

  private paint(state: string, lines: [string, string][], buttons: [string, string, A | 'cancel'][], graceMs = 0): void {
    const since = performance.now() + graceMs;
    const { wrap, box } = this.mount();
    wrap.dataset.state = state;
    const title = document.createElement('h2');
    title.id = `${this.id}-title`;
    title.dataset.id = `${this.prefix}-title`;
    title.textContent = this.title();
    title.style.cssText = `margin:0;color:${C.yellow};font:inherit;font-size:16px;line-height:1.4;text-align:center;`;
    const body = lines.map(([id, s]) => {
      const p = document.createElement('p');
      p.dataset.id = id;
      p.textContent = s;
      p.style.cssText = `margin:0;color:${id === `${this.prefix}-message` ? C.white : C.lilac};font-size:${MIN_TEXT}px;line-height:1.5;text-align:center;`;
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
      b.addEventListener('click', (e) => { if (!graceMs || e.timeStamp >= since) this.reply(a); });
      row.appendChild(b);
    }
    box.replaceChildren(title, ...body, ...(buttons.length ? [row] : []));
    box.focus({ preventScroll: true });
  }

  private mount(): { wrap: HTMLElement; box: HTMLElement } {
    if (this.wrap && this.box) return { wrap: this.wrap, box: this.box };
    const wrap = document.createElement('div');
    wrap.id = this.id;
    // El diario está en z-index 9000
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;background:rgba(4,4,10,.82);box-sizing:border-box;'
      + ['top', 'right', 'bottom', 'left'].map((s) => `padding-${s}:max(12px,env(safe-area-inset-${s}));`).join('');
    const box = document.createElement('div');
    box.tabIndex = -1;
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', `${this.id}-title`);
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
