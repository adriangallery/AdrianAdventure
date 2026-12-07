/**
 * F8.2: el sprite de Dex que usa la guía (los dos builds). PUNTO ÚNICO para cambiarlo.
 * 7-dic: Dex v2 por defecto (cuerpo PixelLab + cabeza original; src/systems/DexV2.ts); `?dex=v1` (o pl, papel) = el
 * rig dex2d de siempre. Los lienzos v2 son de 96 px; la guía usa solo los gestos con los brazos pegados al cuerpo
 * (sin el 4 ni el 5, que abren los brazos ±38 px), así el cuerpo cabe en ±19 px y `width` es como el de antes: el
 * bocadillo no se aleja ni pisa los botones en pantallas apaisadas pequeñas.
 */
import Phaser from 'phaser';
import { parseV2Mode } from '@/systems/DexV2';

const V1 = 'assets/sprites/player/dex2d/';
const V2 = 'assets/sprites/player/dexv2/';
const v2 = typeof window === 'undefined' || parseV2Mode(window.location.search);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export const DEX_SPRITE = v2
  ? {
    talk: { files: ['0_open', '1_wide', '2_closed', '3_oo', '6_open', '7_wide', '0_closed', '2_oo'].map((f) => `${V2}talk_front_${f}.png`), fps: 6 },
    idle: { files: range(4).map((i) => `${V2}idle_front_${i}.png`), fps: 1.4 },
    /** Tamaño en px: alto de pie y ancho del cuerpo (no el del lienzo); la guía escala por medios pasos. */
    width: 38,
    height: 103,
  }
  : {
    talk: { files: range(4).map((i) => `${V1}talk_front_${i}.png`), fps: 8 },
    idle: { files: range(4).map((i) => `${V1}idle_${i}.png`), fps: 3 },
    width: 37,
    height: 103,
  };

const KEY = (kind: 'talk' | 'idle', i: number) => `guide-dex-${kind}-${i}`;
export const DEX_ANIM = { talk: 'guide-dex-talk', idle: 'guide-dex-idle' } as const;

export function preloadDex(scene: Phaser.Scene): void {
  for (const kind of ['talk', 'idle'] as const) {
    DEX_SPRITE[kind].files.forEach((url, i) => {
      if (!scene.textures.exists(KEY(kind, i))) scene.load.image(KEY(kind, i), url);
    });
  }
}

/** Crea las animaciones (una vez por juego) y devuelve la textura del primer fotograma en reposo. */
export function ensureDexAnims(scene: Phaser.Scene): string {
  for (const kind of ['talk', 'idle'] as const) {
    if (scene.anims.exists(DEX_ANIM[kind])) continue;
    const s = DEX_SPRITE[kind];
    const frames = s.files.map((_, i) => ({ key: KEY(kind, i) })).filter((f) => scene.textures.exists(f.key));
    if (frames.length) scene.anims.create({ key: DEX_ANIM[kind], frames, frameRate: s.fps, repeat: -1 });
  }
  return KEY('idle', 0);
}
