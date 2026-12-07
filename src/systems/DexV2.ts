/**
 * «Dex v2»: el Dex POR DEFECTO desde el 7-dic (antes, prueba detrás de `?dex=v2`). `?dex=v1` vuelve al de siempre
 * (rig dex2d), igual que `?dex=pl` o `?dex=papel` llevan a sus pruebas.
 *
 * Cuerpo nuevo animado con PixelLab (esqueleto a mano, 8 fotogramas) y la CABEZA ORIGINAL de Dex pegada píxel a píxel
 * en cada fotograma (art/dexv2/build.py). Cambia el ANDAR (perfil, hacia la cámara y de espaldas) y el HABLAR (de
 * frente y de perfil: el cuerpo gesticula y la boca se abre con la voz), COGER de perfil (se inclina, alcanza con la
 * mano y la lleva al pecho), el REPOSO (respira 0/1/2/1 px; de frente, de perfil y de espaldas; de espaldas también al
 * hablar) y las MANÍAS de reposo de frente (mirar a un lado con la cabeza original de perfil, golpecito con el pie, mirar
 * el móvil y estirarse). Lo que v2 no tiene (coger de frente o de espaldas, manías de perfil o de espaldas) se queda en
 * el reposo v2: nunca vuelve al Dex antiguo a mitad.
 *
 * Lógica pura, sin Phaser ni imports (tests/dex-v2.test.mjs, en `npm run test:engine`).
 */
export type V2Dir = 'left' | 'right' | 'up' | 'down';
export type V2Facing = 'left' | 'right' | 'front' | 'back';
export type V2Mouth = 'closed' | 'open' | 'wide' | 'oo';
export const V2_PREFIX = 'dexv2';
export const V2_MOUTHS: readonly V2Mouth[] = ['closed', 'open', 'wide', 'oo'];
/** Alto de Dex de pie en arte (como el Dex de siempre): los lienzos v2 llevan filas de más (respirar, brazos) */
export const V2_STAND_HEIGHT = 103;
export const V2_WALK_FRAMES = 8;
/** Fotogramas de cuerpo al hablar: de frente 8; de perfil 8 (rehecho el 6-dic) */
export const V2_TALK_FRAMES = { front: 8, side: 8 } as const;
/** Coger de perfil: 8 fotogramas que se reproducen una vez en V2_PICK_MS (va a la vez que el script: no lo retrasa) */
export const V2_PICK_FRAMES = 8;
export const V2_PICK_MS = 640;
/** Reposo: 4 fotogramas (tronco 0, +1, +2, +1 px), cada uno V2_IDLE_FRAME_MS → una respiración cada 2,8 s */
export const V2_IDLE_FRAMES = 4;
export const V2_IDLE_FRAME_MS = 700;
/** Manías de reposo v2 (solo de frente): fotogramas en orden y lo que dura cada uno */
export type V2TicKind = 'lookSide' | 'tapFoot' | 'phone' | 'stretch';
export const V2_TICS: Record<Exclude<V2TicKind, 'lookSide'>, { seq: readonly number[]; ms: number }> = {
  tapFoot: { seq: [0, 1, 2, 3, 0, 1, 2, 3], ms: 112 },
  phone: { seq: [0, 1, 2, 3, 4, 5, 5, 4, 5, 6, 7], ms: 220 },
  stretch: { seq: [0, 1, 1, 1, 2], ms: 280 },
};
/**
 * De perfil el pie apoyado retrocede ~7,5 px de arte por fotograma (zancada de ~30 px cada 4) y Dex avanza
 * ~78 px de arte/s (A2.21) → 100 ms por fotograma para que el pie no patine. Arriba/abajo, el mismo ritmo.
 */
export const V2_WALK_FRAME_MS = 100;
/** El cuerpo cambia de gesto cada 160 ms; la boca, cada 90 ms sin voz (con voz, al ritmo del volumen) */
export const V2_TALK_BODY_MS = 160;
export const V2_MOUTH_MS = 90;
/** Sin nivel de voz (texto sin audio): bocas en una secuencia fija que parece habla */
const MOUTH_SEQ: readonly V2Mouth[] = ['open', 'wide', 'open', 'closed', 'oo', 'open', 'wide', 'closed'];

/** Sin `?dex` o con `?dex=v2` → true (por defecto); `?dex=v1` (u otra prueba: pl, papel) → false */
export function parseV2Mode(search: string): boolean {
  const d = new URLSearchParams(search).get('dex')?.trim().toLowerCase();
  return !d || d === 'v2';
}

const walkAnim = (dir: V2Dir): string => ({ left: 'walk_left', right: 'walk_right', up: 'walk_up', down: 'walk_down' })[dir];
export const v2WalkKey = (dir: V2Dir, i: number): string => `${V2_PREFIX}_${walkAnim(dir)}_${i}`;

/** Fotograma de andar para el reloj de andar (ms, ya multiplicado por la velocidad como en el rig) */
export function v2WalkFrame(dir: V2Dir, tMs: number): string {
  return v2WalkKey(dir, Math.floor(Math.max(0, tMs) / V2_WALK_FRAME_MS) % V2_WALK_FRAMES);
}

/** Boca según el volumen de la voz (0-1) o, sin voz, según el reloj */
export function v2Mouth(level: number | null | undefined, tMs: number): V2Mouth {
  const t = Math.max(0, tMs);
  if (level === null || level === undefined || Number.isNaN(level)) return MOUTH_SEQ[Math.floor(t / V2_MOUTH_MS) % MOUTH_SEQ.length];
  if (level < 0.08) return 'closed';
  if (level < 0.3) return 'open';
  // vocal larga: de vez en cuando «oo» para que no sea siempre la misma boca abierta
  return Math.floor(t / 130) % 4 === 3 ? 'oo' : 'wide';
}

/** Textura al hablar. De espaldas no se ve la boca: respira un poco más deprisa */
export function v2TalkKey(facing: V2Facing, tMs: number, level: number | null | undefined): string | null {
  if (facing === 'back') return `${V2_PREFIX}_idle_back_${Math.floor(Math.max(0, tMs) / (V2_TALK_BODY_MS * 2)) % V2_IDLE_FRAMES}`;
  const anim = facing === 'front' ? 'talk_front' : facing === 'right' ? 'talk_right' : 'talk_left';
  const n = facing === 'front' ? V2_TALK_FRAMES.front : V2_TALK_FRAMES.side;
  const b = Math.floor(Math.max(0, tMs) / V2_TALK_BODY_MS) % n;
  return `${V2_PREFIX}_${anim}_${b}_${v2Mouth(level, tMs)}`;
}

/** Coger de perfil: textura del gesto, o null si ya acabó o mirando así no hay arte v2 (de frente o de espaldas) */
export function v2PickKey(facing: V2Facing, tMs: number): string | null {
  if (facing !== 'left' && facing !== 'right') return null;
  if (tMs < 0 || tMs >= V2_PICK_MS) return null;
  const i = Math.min(V2_PICK_FRAMES - 1, Math.floor((tMs / V2_PICK_MS) * V2_PICK_FRAMES));
  return `${V2_PREFIX}_pick_${facing}_${i}`;
}

/** Reposo: textura de respirar (las cuatro orientaciones) */
export function v2IdleKey(facing: V2Facing, tMs: number): string {
  const i = Math.floor(Math.max(0, tMs) / V2_IDLE_FRAME_MS) % V2_IDLE_FRAMES;
  return `${V2_PREFIX}_idle_${facing}_${i}`;
}

/** Duración de una manía v2 (ms) */
export function v2TicMs(kind: V2TicKind): number {
  return kind === 'lookSide' ? 1200 : V2_TICS[kind].seq.length * V2_TICS[kind].ms;
}

/** Textura de una manía v2 en el instante tMs; `side` = hacia dónde mira (lookSide). null si no es una manía v2 */
export function v2TicKey(kind: string, side: 'left' | 'right', tMs: number): string | null {
  if (kind === 'lookSide') return `${V2_PREFIX}_tic_look_${side}_0`;
  const t = V2_TICS[kind as keyof typeof V2_TICS];
  if (!t) return null;
  const i = Math.min(t.seq.length - 1, Math.floor(Math.max(0, tMs) / t.ms));
  return `${V2_PREFIX}_tic_${kind === 'tapFoot' ? 'tap' : kind}_${t.seq[i]}`;
}

/** Ficheros a cargar (salvo con `?dex=v1`/pl/papel) */
export function v2Files(): Array<{ key: string; url: string }> {
  const out: Array<{ key: string; url: string }> = [];
  const base = 'assets/sprites/player/dexv2';
  for (const anim of ['walk_right', 'walk_left', 'walk_up', 'walk_down']) {
    for (let i = 0; i < V2_WALK_FRAMES; i++) out.push({ key: `${V2_PREFIX}_${anim}_${i}`, url: `${base}/${anim}_${i}.png` });
  }
  const talks: Array<[string, number]> = [['talk_front', V2_TALK_FRAMES.front], ['talk_right', V2_TALK_FRAMES.side], ['talk_left', V2_TALK_FRAMES.side]];
  for (const [anim, n] of talks) {
    for (let b = 0; b < n; b++) for (const m of V2_MOUTHS) out.push({ key: `${V2_PREFIX}_${anim}_${b}_${m}`, url: `${base}/${anim}_${b}_${m}.png` });
  }
  for (const anim of ['pick_right', 'pick_left']) {
    for (let i = 0; i < V2_PICK_FRAMES; i++) out.push({ key: `${V2_PREFIX}_${anim}_${i}`, url: `${base}/${anim}_${i}.png` });
  }
  for (const anim of ['idle_front', 'idle_right', 'idle_left', 'idle_back']) {
    for (let i = 0; i < V2_IDLE_FRAMES; i++) out.push({ key: `${V2_PREFIX}_${anim}_${i}`, url: `${base}/${anim}_${i}.png` });
  }
  const tics: Array<[string, number]> = [['tic_tap', 4], ['tic_phone', 8], ['tic_stretch', 3], ['tic_look_left', 1], ['tic_look_right', 1]];
  for (const [anim, n] of tics) {
    for (let i = 0; i < n; i++) out.push({ key: `${V2_PREFIX}_${anim}_${i}`, url: `${base}/${anim}_${i}.png` });
  }
  return out;
}
