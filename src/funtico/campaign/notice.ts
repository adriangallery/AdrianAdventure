/**
 * F3.4 (plan FUNTICO_ADVENTURE): aviso a pantalla completa en HTML (antes de que exista el juego de Phaser: preparar
 * el nivel en live puede fallar sin escena). Estilo de src/funtico/ui.ts: paleta SCUMM, Press Start 2P (o la fuente
 * del idioma), texto ≥ 14 px, botones ≥ 44 px. Vale en vertical y en horizontal (caja centrada con ancho máximo).
 */
import { C, MIN_TEXT, MIN_TOUCH } from '../ui';
import { fontStack } from '../i18n';

export interface NoticeButton { id: string; label: string; onClick: () => void }

const ID = 'funtico-notice';

export function hideNotice(doc: Document = document): void {
  doc.getElementById(ID)?.remove();
}

export function showNotice(text: string, buttons: NoticeButton[], doc: Document = document): HTMLElement {
  hideNotice(doc);
  const wrap = doc.createElement('div');
  wrap.id = ID;
  wrap.setAttribute('role', 'alertdialog');
  wrap.style.cssText = `position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:${C.bg};padding:max(12px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));box-sizing:border-box;`;
  const box = doc.createElement('div');
  box.style.cssText = `max-width:520px;width:100%;background:#12111f;border:2px solid #4a4280;padding:20px;box-sizing:border-box;display:flex;flex-direction:column;gap:16px;font-family:${fontStack()};`;
  const p = doc.createElement('p');
  p.dataset.id = 'notice-text';
  p.textContent = text;
  p.style.cssText = `margin:0;color:${C.white};font-size:${Math.max(MIN_TEXT, 15)}px;line-height:1.6;text-align:center;white-space:pre-line;`;
  box.appendChild(p);
  const row = doc.createElement('div');
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;justify-content:center;';
  for (const b of buttons) {
    const el = doc.createElement('button');
    el.type = 'button';
    el.dataset.id = b.id;
    el.textContent = b.label;
    el.style.cssText = `min-height:${MIN_TOUCH + 4}px;min-width:${MIN_TOUCH * 3}px;padding:10px 16px;background:#1c1a30;color:${C.yellow};border:2px solid #4a4280;font-family:inherit;font-size:${MIN_TEXT}px;cursor:pointer;flex:1 1 180px;`;
    el.addEventListener('click', b.onClick);
    row.appendChild(el);
  }
  box.appendChild(row);
  wrap.appendChild(box);
  doc.body.appendChild(wrap);
  return wrap;
}
