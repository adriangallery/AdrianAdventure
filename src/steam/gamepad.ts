/**
 * S9 (Steam): mando (Steam Deck) como cursor virtual. No hay lógica de juego: mueve un cursor y convierte los
 * botones en eventos de ratón y teclas sintéticos sobre lo que haya debajo (el lienzo de Phaser o un panel HTML), con
 * las teclas de src/systems/DesktopControls.ts. Mapa de botones: gamepadCore.ts y docs/steam/ELECTRON.md.
 * Solo lo carga main.ts en el build de Steam. Hasta `gamepadconnected` no sondea nada; sin mandos, el bucle se para.
 */
import type Phaser from 'phaser';
import { VERB_KEYS } from '@/systems/DesktopControls';
import {
  BUTTON_MAP, cursorVelocity, deadzone, dpadVector, edges, isActive, moveCursor, nextVerbKey, rangeValue, readPressed,
  scrollVelocity, releaseEvents, tabEdge, highlightHeld, usablePads, type PadAction, type Vec,
} from './gamepadCore';

const CURSOR_ID = 'gamepad-cursor';
const ACTIVE_CLASS = 'gamepad-active';
const STYLE = `#${CURSOR_ID}{position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;display:none;will-change:transform}
html.${ACTIVE_CLASS} #${CURSOR_ID}{display:block}
html.${ACTIVE_CLASS},html.${ACTIVE_CLASS} *{cursor:none!important}`;
/** Flecha de ratón con la punta en (0,0). */
const CURSOR_SVG = '<svg width="28" height="28" viewBox="0 0 14 14" shape-rendering="crispEdges"><path d="M0 0V11L3 8L5 13L7 12L5 8H9Z" fill="#f8e848" stroke="#1a1a2e" stroke-width="1"/></svg>';

/** Lo que se lee de la interfaz del juego (campos privados de UIScene: solo posiciones y verbo elegido). */
interface UiBits {
  scummUI?: { getSelectedVerb?(): string; getPanelHeight?(): number; invContainer?: Phaser.GameObjects.Container };
  saveButton?: { iconBounds(): { x: number; y: number; w: number; h: number } | null };
}

/** Fuera de la ventana: al anular una pulsación, ahí no hay nada del juego que la pueda recibir. */
const NOWHERE: Vec = { x: -10000, y: -10000 };

const KEYCODES: Readonly<Record<string, number>> = { Tab: 9, Escape: 27 };

export function installGamepad(game: Phaser.Game): void {
  let cursor: HTMLElement | null = null;
  let pos: Vec = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  let shown = false;
  let raf = 0;
  let last = 0;
  let movingSince = 0;
  let pressed: Set<number> = new Set();
  let hover: Element | null = null;
  let downOn: Element | null = null;
  let slider: HTMLInputElement | null = null;
  let mouseButtons = 0;
  /** El `pointerdown` de la pulsación en curso se canceló: sin eventos mouse hasta soltar. */
  let quiet = false;
  let backFrom: Vec | null = null;
  let realMouse: Vec | null = null;

  const pads = (): Gamepad[] => usablePads([...navigator.getGamepads()]);
  const under = (): Element => document.elementFromPoint(pos.x, pos.y) ?? document.body;

  // ─── Eventos sintéticos ───

  /** Devuelve false si alguien canceló el evento (preventDefault). */
  const mouse = (el: Element, type: string, button = 0, bubbles = true, at: Vec = pos): boolean => {
    const init: PointerEventInit = {
      bubbles, cancelable: true, composed: true, view: window, clientX: at.x, clientY: at.y,
      screenX: window.screenX + at.x, screenY: window.screenY + at.y, button, buttons: mouseButtons,
      detail: type === 'click' ? 1 : 0,
    };
    return el.dispatchEvent(type.startsWith('pointer')
      ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, init));
  };

  const key = (k: string, type: 'keydown' | 'keyup'): void => {
    const keyCode = KEYCODES[k] ?? k.toUpperCase().charCodeAt(0);
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, {
      key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true,
    }));
  };
  const tap = (k: string): void => { key(k, 'keydown'); key(k, 'keyup'); };

  const syncHover = (): Element => {
    const el = under();
    if (el === hover) return el;
    if (hover?.isConnected) {
      for (const t of ['pointerout', 'mouseout']) mouse(hover, t);
      for (let e: Element | null = hover; e && !e.contains(el); e = e.parentElement) mouse(e, 'mouseleave', 0, false);
    }
    const from = hover;
    hover = el;
    for (const t of ['pointerover', 'mouseover']) mouse(el, t);
    for (let e: Element | null = el; e && !(from && e.contains(from)); e = e.parentElement) mouse(e, 'mouseenter', 0, false);
    return el;
  };

  const moved = (): void => {
    if (cursor) cursor.style.transform = `translate(${Math.round(pos.x)}px,${Math.round(pos.y)}px)`;
    const el = syncHover();
    mouse(el, 'pointermove');
    if (!quiet) mouse(el, 'mousemove');
    if (slider) slide();
  };

  const slide = (): void => {
    if (!slider) return;
    const r = slider.getBoundingClientRect();
    const v = String(rangeValue(pos.x, r.left, r.width, Number(slider.min || 0), Number(slider.max || 100), Number(slider.step || 1)));
    if (v === slider.value) return;
    slider.value = v;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const press = (button: 0 | 2): void => {
    // El navegador manda un mousemove cuando un panel se abre o se cierra bajo un ratón quieto; aquí hay que darlo a
    // mano. Sin él, Phaser aún cree que el cursor está donde lo vio por última vez (p. ej. en el altavoz) y UIScene
    // se queda el clic al procesar esa salida: GameScene no lo recibe y A no hace nada.
    moved();
    const el = syncHover();
    mouseButtons |= button === 0 ? 1 : 2;
    if (button === 0) {
      downOn = el;
      slider = el instanceof HTMLInputElement && el.type === 'range' && !el.disabled ? el : null;
    }
    if (!mouse(el, 'pointerdown', button)) quiet = true;
    if (!quiet) mouse(el, 'mousedown', button);
    slide();
  };

  const endSlide = (): void => {
    slider?.dispatchEvent(new Event('change', { bubbles: true }));
    slider = null;
  };

  const release = (button: 0 | 2): void => {
    const bit = button === 0 ? 1 : 2;
    if (!(mouseButtons & bit)) return;
    mouseButtons &= ~bit;
    const el = syncHover();
    const events = releaseEvents(button, quiet, false);
    if (!mouseButtons) quiet = false;
    for (const type of events) {
      if (type !== 'click') { mouse(el, type, button); continue; }
      endSlide();
      // Como el navegador: el click sale en el elemento común a pulsar y soltar (si el panel se cerró entremedias, no)
      let target = downOn;
      downOn = null;
      while (target && !target.contains(el)) target = target.parentElement;
      if (target?.isConnected && target !== document.body && target !== document.documentElement) mouse(target, 'click');
    }
  };

  /**
   * Anula una pulsación sin que cuente como clic. El `mouseup` (Phaser necesita verlo para dar el botón por suelto)
   * va con coordenadas fuera de la ventana: ningún hotspot, verbo ni opción lo recibe.
   */
  const cancel = (button: 0 | 2): void => {
    const bit = button === 0 ? 1 : 2;
    if (!(mouseButtons & bit)) return;
    mouseButtons &= ~bit;
    const el = button === 0 && downOn?.isConnected ? downOn : game.canvas;
    for (const type of releaseEvents(button, quiet, true)) mouse(el, type, button, true, NOWHERE);
    if (!mouseButtons) quiet = false;
    if (button === 0) { endSlide(); downOn = null; }
  };

  // ─── Botones ───

  const ui = (): UiBits | null => (game.scene.isActive('UIScene') ? game.scene.getScene('UIScene') as unknown as UiBits : null);

  const toPage = (x: number, y: number): Vec => {
    const r = game.canvas.getBoundingClientRect();
    return { x: r.left + (x * r.width) / game.scale.width, y: r.top + (y * r.height) / game.scale.height };
  };

  const jump = (to: Vec): void => { pos = moveCursor(to, { x: 0, y: 0 }, 0, window.innerWidth, window.innerHeight); moved(); };

  /** El panel de guardar/ajustes no escucha Escape: se cierra con su propio botón (que respeta «ocupado»). */
  const closeMenu = (): boolean => {
    const overlay = document.getElementById('save-load-overlay');
    if (!overlay) return false;
    overlay.querySelector<HTMLElement>('[data-action="close"]')?.click();
    return true;
  };

  const back = (): void => {
    if (document.getElementById('audio-panel') || !closeMenu()) tap('Escape');
  };

  const menu = (): void => {
    if (closeMenu()) return;
    const icon = ui()?.saveButton?.iconBounds();
    if (!icon) return;
    const keep = pos;
    pos = toPage(icon.x + icon.w / 2, icon.y + icon.h / 2);
    // Con otro panel HTML encima el clic no llegaría al icono
    if (under() === game.canvas) { moved(); press(0); release(0); }
    pos = keep;
    moved();
  };

  /** Tecla I (pliega/despliega el panel en ventanas pequeñas). Si es fijo (Deck, 1280x800), lleva el cursor a él y vuelve. */
  const inventory = (): void => {
    const scumm = ui()?.scummUI;
    const before = scumm?.getPanelHeight?.();
    tap('i');
    if (!scumm || before === undefined || scumm.getPanelHeight?.() !== before || under() !== game.canvas) return;
    const { width, height } = game.scale;
    const top = toPage(0, height - before).y;
    if (pos.y >= top) { jump(backFrom ?? { x: pos.x, y: top / 2 }); backFrom = null; return; }
    backFrom = pos;
    const first = scumm.invContainer?.list[0] as Phaser.GameObjects.Rectangle | undefined;
    const b = first?.getBounds?.();
    jump(b && b.width > 0 ? toPage(b.centerX, b.centerY) : toPage(width * 0.75, height - before / 2));
  };

  const onAction = (a: PadAction, down: boolean): void => {
    if (a === 'click') { if (down) press(0); else release(0); return; }
    if (a === 'rightClick') { if (down) press(2); else release(2); return; }
    if (!down) return;
    switch (a) {
      case 'back': back(); break;
      case 'inventory': inventory(); break;
      case 'journal': tap('j'); break;
      case 'menu': menu(); break;
      case 'verbPrev': case 'verbNext': tap(nextVerbKey(VERB_KEYS, ui()?.scummUI?.getSelectedVerb?.(), a === 'verbNext' ? 1 : -1)); break;
    }
  };

  const scroll = (dy: number): void => {
    const el = under();
    if (el === game.canvas) {
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: pos.x, clientY: pos.y, deltaY: dy }));
      return;
    }
    for (let e: Element | null = el; e; e = e.parentElement) {
      if (e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)) { e.scrollTop += dy; return; }
    }
  };

  // ─── Cursor visible y bucle ───

  const show = (): void => {
    if (shown) return;
    if (!cursor) {
      const style = document.createElement('style');
      style.textContent = STYLE;
      document.head.append(style);
      cursor = document.createElement('div');
      cursor.id = CURSOR_ID;
      cursor.setAttribute('aria-hidden', 'true');
      cursor.innerHTML = CURSOR_SVG;
      document.body.append(cursor);
    }
    shown = true;
    document.documentElement.classList.add(ACTIVE_CLASS);
    jump(pos);
  };

  const hide = (): void => {
    if (!shown) return;
    shown = false;
    document.documentElement.classList.remove(ACTIVE_CLASS);
  };

  /**
   * Anula lo que esté pulsado (ventana sin foco, mando desconectado o ratón de verdad): nada se queda enganchado.
   * `keepPressed`: los botones siguen apretados en el mando; se recuerdan para no contarlos como pulsación nueva.
   */
  const releaseAll = (keepPressed = false): void => {
    cancel(0);
    cancel(2);
    if (highlightHeld(pressed)) key('Tab', 'keyup');
    if (!keepPressed) pressed = new Set();
    movingSince = 0;
  };

  const frame = (now: number): void => {
    raf = 0;
    const list = pads();
    if (!list.length) { releaseAll(); hide(); return; }
    raf = requestAnimationFrame(frame);
    const dt = last ? now - last : 16;
    last = now;
    if (!document.hasFocus()) { releaseAll(); return; }
    // Con varios conectados (la Deck más otro) manda el que se esté usando
    const pad = list.find(isActive) ?? list[0];
    if (isActive(pad)) show();
    const nowPressed = readPressed(pad);
    const e = edges(pressed, nowPressed);
    const tab = tabEdge(pressed, nowPressed);
    pressed = nowPressed;

    const v0 = deadzone(pad.axes[0], pad.axes[1]);
    const d = dpadVector(nowPressed);
    if (v0.x || v0.y || d.x || d.y) {
      movingSince ||= now;
      pos = moveCursor(pos, cursorVelocity(v0, d, now - movingSince, window.innerHeight), dt, window.innerWidth, window.innerHeight);
      moved();
    } else movingSince = 0;

    const s = scrollVelocity(pad.axes[3]);
    if (s) scroll((s * Math.min(dt, 50)) / 1000);
    for (const i of e.up) { const a = BUTTON_MAP[i]; if (a) onAction(a, false); }
    for (const i of e.down) { const a = BUTTON_MAP[i]; if (a) onAction(a, true); }
    if (tab) key('Tab', tab);
  };

  const start = (): void => {
    if (raf) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  };

  // Ratón o dedo de verdad: fuera el cursor del mando, y al volver a él sale donde estaba el ratón. Chromium manda un
  // mousemove sin movimiento cuando cambia lo que hay debajo: ese no cuenta.
  const onReal = (e: MouseEvent): void => {
    if (!e.isTrusted) return;
    const still = e.type === 'mousemove' && (!realMouse || (realMouse.x === e.screenX && realMouse.y === e.screenY));
    realMouse = { x: e.screenX, y: e.screenY };
    if (still) return;
    if (shown) releaseAll(true);
    hide();
    pos = { x: e.clientX, y: e.clientY };
  };
  window.addEventListener('gamepadconnected', () => {
    if (!raf) {
      window.addEventListener('mousemove', onReal, true);
      window.addEventListener('pointerdown', onReal, true);
    }
    start();
  });
}
