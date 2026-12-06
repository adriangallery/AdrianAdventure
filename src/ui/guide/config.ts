/**
 * F10.5a: lo que la guía (Guide/Highlight/GuideVoice) toma de cada build, inyectado con `configureGuide({...})`.
 * Este código es común a los dos builds y no importa nada de una carpeta de build: paleta, fábrica de textos (fuente e
 * idioma), tamaño mínimo de texto y la regla de silencio guardado. Los valores por defecto son neutros; el build que
 * use la guía la configura al cargar su módulo (Funtico: src/funtico/guide/Guide.ts).
 */
import type Phaser from 'phaser';
import { getLang } from '@/i18n/core';

export interface Rect { x: number; y: number; w: number; h: number }
/** Un elemento para el gancho de pruebas `uiBounds()` (misma forma que el del build). */
export interface UiBound extends Rect { id: string; kind: 'text' | 'button' | 'area'; fontPx?: number; text?: string }

export interface GuideColors {
  bgN: number;
  panelN: number;
  borderN: number;
  yellow: string;
  yellowN: number;
  white: string;
}

export interface GuideConfig {
  colors: GuideColors;
  /** Tamaño mínimo de texto (px CSS). */
  minText: number;
  /** Crea un texto con la fuente del build (la guía cambia luego tamaño, interlineado y ancho). */
  text: (scene: Phaser.Scene, s: string, px: number, color: string) => Phaser.GameObjects.Text;
  /** ¿Corta líneas a la japonesa (sin espacios)? */
  isJa: () => boolean;
  /** Silencio elegido y guardado por el jugador (se mira si no hay MusicManager en el registry). */
  storedSilence: () => boolean;
}

const FONT = '"Press Start 2P", monospace';

export const DEFAULT_GUIDE_CONFIG: GuideConfig = {
  colors: { bgN: 0x06060c, panelN: 0x12111f, borderN: 0x4a4280, yellow: '#f8e848', yellowN: 0xf8e848, white: '#e8e4f8' },
  minText: 14,
  text: (scene, s, px, color) => scene.add.text(0, 0, s, { fontFamily: FONT, fontSize: `${px}px`, color, lineSpacing: Math.round(px * 0.45) }),
  isJa: () => getLang() === 'ja',
  storedSilence: () => false,
};

let current: GuideConfig = { ...DEFAULT_GUIDE_CONFIG, colors: { ...DEFAULT_GUIDE_CONFIG.colors } };

export function configureGuide(o: Partial<Omit<GuideConfig, 'colors'>> & { colors?: Partial<GuideColors> }): void {
  current = { ...current, ...o, colors: { ...current.colors, ...(o.colors ?? {}) } };
}

export function guideConfig(): GuideConfig { return current; }

export function fontPx(t: Phaser.GameObjects.Text): number {
  return parseFloat(String(t.style.fontSize)) || 0;
}

/** Rectángulo de un texto visible para `uiBounds()`. */
export function textBound(id: string, t: Phaser.GameObjects.Text): UiBound {
  const b = t.getBounds();
  return { id, kind: 'text', x: b.x, y: b.y, w: b.width, h: b.height, fontPx: fontPx(t), text: t.text };
}
