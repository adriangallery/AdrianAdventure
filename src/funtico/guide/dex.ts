/**
 * F8.2: el sprite de Dex que usa la guía. PUNTO ÚNICO para cambiarlo: cuando entre Dex v2 (PR #167, rama `dex-v2`)
 * basta con apuntar `DEX_SPRITE` a sus fotogramas (misma forma: carpeta, prefijos, nº de fotogramas y tamaño).
 */
import Phaser from 'phaser';

export const DEX_SPRITE = {
  dir: 'assets/sprites/player/dex2d/',
  talk: { prefix: 'talk_front_', frames: 4, fps: 8 },
  idle: { prefix: 'idle_', frames: 4, fps: 3 },
  /** Tamaño natural del fotograma (px); la guía escala por medios pasos para que el píxel no se emborrone. */
  width: 37,
  height: 103,
} as const;

const KEY = (kind: 'talk' | 'idle', i: number) => `guide-dex-${kind}-${i}`;
export const DEX_ANIM = { talk: 'guide-dex-talk', idle: 'guide-dex-idle' } as const;

export function preloadDex(scene: Phaser.Scene): void {
  for (const kind of ['talk', 'idle'] as const) {
    const s = DEX_SPRITE[kind];
    for (let i = 0; i < s.frames; i++) if (!scene.textures.exists(KEY(kind, i))) scene.load.image(KEY(kind, i), `${DEX_SPRITE.dir}${s.prefix}${i}.png`);
  }
}

/** Crea las animaciones (una vez por juego) y devuelve la textura del primer fotograma en reposo. */
export function ensureDexAnims(scene: Phaser.Scene): string {
  for (const kind of ['talk', 'idle'] as const) {
    if (scene.anims.exists(DEX_ANIM[kind])) continue;
    const s = DEX_SPRITE[kind];
    const frames = Array.from({ length: s.frames }, (_, i) => ({ key: KEY(kind, i) })).filter((f) => scene.textures.exists(f.key));
    if (frames.length) scene.anims.create({ key: DEX_ANIM[kind], frames, frameRate: s.fps, repeat: -1 });
  }
  return KEY('idle', 0);
}
