/**
 * S9 (Steam): lógica pura del mando, sin DOM ni Phaser (se prueba en Node: tests/steam-gamepad.test.mjs). La parte
 * que toca la página (cursor, eventos sintéticos) está en gamepad.ts. Solo entra en el build de Steam.
 */

export interface Vec { x: number; y: number }

/** Lo que hace falta de un `Gamepad` del navegador. */
export interface PadLike {
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export type PadAction = 'click' | 'back' | 'rightClick' | 'inventory' | 'verbPrev' | 'verbNext' | 'highlight' | 'journal' | 'menu';

/** Botones del mapa «standard» del W3C (Xbox / Steam Deck): A B X Y LB RB LT RT View Menu. La cruceta es 12-15. */
export const BUTTON_MAP: Readonly<Record<number, PadAction>> = {
  0: 'click', 1: 'back', 2: 'rightClick', 3: 'inventory', 4: 'verbPrev', 5: 'verbNext', 6: 'highlight', 7: 'highlight',
  8: 'journal', 9: 'menu',
};
const DPAD = { up: 12, down: 13, left: 14, right: 15 } as const;
const TRIGGERS: ReadonlySet<number> = new Set([6, 7]);
const HIGHLIGHT = Object.keys(BUTTON_MAP).map(Number).filter((i) => BUTTON_MAP[i] === 'highlight');

export const DEADZONE = 0.18;
/** px/s con la ventana a 800 px de alto (Steam Deck); se escala con el alto. */
export const STICK_SPEED = 950;
export const DPAD_SPEED = 260;
/** Tiempo hasta la velocidad máxima al empezar a mover. */
export const RAMP_MS = 350;
const RAMP_START = 0.45;
const REF_HEIGHT = 800;
const SCROLL_SPEED = 900;
const MAX_FRAME_MS = 50;

const num = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Zona muerta radial: por debajo, 0; por encima, reescalada de 0 a 1 (sin salto) y con módulo máximo 1. */
export function deadzone(x: number | undefined, y: number | undefined): Vec {
  const vx = num(x);
  const vy = num(y);
  const m = Math.hypot(vx, vy);
  if (m <= DEADZONE) return { x: 0, y: 0 };
  const k = Math.min(1, (m - DEADZONE) / (1 - DEADZONE)) / m;
  return { x: vx * k, y: vy * k };
}

/** Velocidad del cursor (px/s). `stick` ya sin zona muerta; `heldMs` = cuánto lleva moviéndose. El stick manda. */
export function cursorVelocity(stick: Vec, dpad: Vec, heldMs: number, viewportH: number): Vec {
  const scale = viewportH / REF_HEIGHT;
  const m = Math.hypot(stick.x, stick.y);
  if (m > 0) {
    const ramp = RAMP_START + (1 - RAMP_START) * clamp(heldMs / RAMP_MS, 0, 1);
    const speed = STICK_SPEED * m * m * ramp * scale;
    return { x: (stick.x / m) * speed, y: (stick.y / m) * speed };
  }
  const d = Math.hypot(dpad.x, dpad.y);
  if (d === 0) return { x: 0, y: 0 };
  return { x: (dpad.x / d) * DPAD_SPEED * scale, y: (dpad.y / d) * DPAD_SPEED * scale };
}

/** Avanza el cursor sin salir de la ventana; un fotograma largo (carga de escena) cuenta como mucho MAX_FRAME_MS. */
export function moveCursor(p: Vec, v: Vec, dtMs: number, w: number, h: number): Vec {
  const dt = clamp(dtMs, 0, MAX_FRAME_MS) / 1000;
  return { x: clamp(p.x + v.x * dt, 0, w - 1), y: clamp(p.y + v.y * dt, 0, h - 1) };
}

/** Scroll (px/s) del stick derecho en vertical. */
export function scrollVelocity(axisY: number | undefined): number {
  return deadzone(0, axisY).y * SCROLL_SPEED;
}

/** Índices de los botones pulsados. Los gatillos son analógicos: cuentan a partir de medio recorrido. */
export function readPressed(pad: PadLike): Set<number> {
  const out = new Set<number>();
  pad.buttons.forEach((b, i) => {
    if (TRIGGERS.has(i) ? b.value >= 0.5 : b.pressed) out.add(i);
  });
  return out;
}

export function dpadVector(pressed: ReadonlySet<number>): Vec {
  const on = (i: number): number => (pressed.has(i) ? 1 : 0);
  return { x: on(DPAD.right) - on(DPAD.left), y: on(DPAD.down) - on(DPAD.up) };
}

/** Botones que acaban de pulsarse y de soltarse entre dos lecturas. */
export function edges(prev: ReadonlySet<number>, now: ReadonlySet<number>): { down: number[]; up: number[] } {
  return { down: [...now].filter((i) => !prev.has(i)), up: [...prev].filter((i) => !now.has(i)) };
}

/** Solo mandos conectados con el mapa «standard»: en los demás los índices no son los de BUTTON_MAP. */
export function usablePads<T extends { connected: boolean; mapping: string }>(list: readonly (T | null)[]): T[] {
  return list.filter((p): p is T => !!p && p.connected && p.mapping === 'standard');
}

export function highlightHeld(pressed: ReadonlySet<number>): boolean {
  return HIGHLIGHT.some((i) => pressed.has(i));
}

/** Tab del resaltado, que comparten LT y RT: se pulsa con el primero y se suelta con el último. */
export function tabEdge(prev: ReadonlySet<number>, now: ReadonlySet<number>): 'keydown' | 'keyup' | null {
  const is = highlightHeld(now);
  if (is === highlightHeld(prev)) return null;
  return is ? 'keydown' : 'keyup';
}

/**
 * Eventos al soltar un botón del ratón, en orden. `quiet`: su `pointerdown` se canceló (preventDefault) y, como en el
 * navegador, esa pulsación no lleva eventos mouse de compatibilidad. `cancel`: no la suelta quien juega (sin foco,
 * mando desconectado, ratón de verdad), así que se anula sin `click` ni `contextmenu`.
 */
export function releaseEvents(button: 0 | 2, quiet: boolean, cancel: boolean): string[] {
  const mouseup = quiet ? [] : ['mouseup'];
  if (cancel) return ['pointercancel', ...mouseup];
  return ['pointerup', ...mouseup, button === 0 ? 'click' : 'contextmenu'];
}

/** ¿Se está usando el mando? (algún botón o un stick fuera de la zona muerta; la deriva no cuenta) */
export function isActive(pad: PadLike): boolean {
  const moved = (x: number | undefined, y: number | undefined): boolean => {
    const v = deadzone(x, y);
    return v.x !== 0 || v.y !== 0;
  };
  return readPressed(pad).size > 0 || moved(pad.axes[0], pad.axes[1]) || moved(pad.axes[2], pad.axes[3]);
}

/** Tecla del verbo siguiente (+1) o anterior (-1) al elegido, en el orden de `keys` (VERB_KEYS). Sin verbo (WALK), un extremo. */
export function nextVerbKey(keys: Readonly<Record<string, string>>, current: string | undefined, dir: 1 | -1): string {
  const verbs = Object.keys(keys);
  const i = current === undefined ? -1 : verbs.indexOf(current);
  const n = i < 0 ? (dir === 1 ? 0 : verbs.length - 1) : (i + dir + verbs.length) % verbs.length;
  return keys[verbs[n]];
}

/** Valor de un deslizador con el cursor en `x` (los eventos sintéticos no mueven un `input range` nativo). */
export function rangeValue(x: number, left: number, width: number, min: number, max: number, step: number): number {
  const raw = min + clamp((x - left) / Math.max(1, width), 0, 1) * (max - min);
  return step > 0 ? clamp(min + Math.round((raw - min) / step) * step, min, max) : raw;
}
