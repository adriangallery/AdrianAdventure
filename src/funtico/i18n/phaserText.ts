/**
 * F5.1d: fuente japonesa DENTRO del juego Phaser (DialogueBox, ChoicePanel, ScummUI, rótulos, pantallas) en el build
 * Funtico, sin tocar el motor: se envuelve `Phaser.GameObjects.TextStyle` (setStyle/update) solo en este build. Con el
 * idioma `ja`, un texto con «Press Start 2P» pasa a `"DotGothic16", "Press Start 2P", monospace`, su tamaño sube un
 * poco (`jaPx`) y, si tiene ancho de ajuste, se parte por caracteres con kinsoku (`wrapJa`). En en/es no hace nada.
 * Los textos que ya llevan DotGothic16 (las pantallas de src/funtico, que escalan con `txt()`) no se tocan.
 */
import Phaser from 'phaser';
import { wrapJa } from './jaWrap';

const PIXEL = 'Press Start 2P';
const JA = 'DotGothic16';

/** Tamaño en japonés: como F5.1a (`px×1,15`), con tope 16 para no desbordar las cajas medidas del motor. */
export function jaPx(px: number): number {
  return Math.max(px, Math.min(16, Math.round(px * 1.15)));
}

type StyleLike = {
  fontFamily?: string; fontSize?: string | number; wordWrapWidth?: number | null;
  wordWrapCallback?: unknown; wordWrapCallbackScope?: unknown;
  wordWrap?: { width?: number; callback?: unknown; useAdvancedWrap?: boolean };
};

const engineStyles = new WeakMap<object, { applied: string }>();

/** Ajuste de línea japonés (`wrapJa`) como `wordWrapCallback` de un texto de Phaser (usa su `wordWrapWidth`). */
export function jaWrapCallback(this: unknown, text: string, obj: Phaser.GameObjects.Text): string[] {
  const w = obj.style.wordWrapWidth ?? 0;
  const ctx = obj.context;
  const ls = obj.letterSpacing || 0;
  return wrapJa(text, w, (s) => ctx.measureText(s).width + [...s].length * ls);
}

let installed = false;

/** Instala la envoltura (una vez). `isJa` se consulta en cada texto: cambiar de idioma afecta a los textos nuevos. */
export function installJaTextStyle(isJa: () => boolean, family: string): void {
  if (installed) return;
  installed = true;
  const proto = Phaser.GameObjects.TextStyle.prototype as unknown as {
    setStyle: (style: StyleLike | undefined, updateText?: boolean, setDefaults?: boolean) => unknown;
    update: (recalc: boolean) => unknown;
  };
  const origSetStyle = proto.setStyle;
  const origUpdate = proto.update;
  proto.setStyle = function (this: object, style, updateText, setDefaults) {
    const fam = style?.fontFamily;
    if (style && isJa() && typeof fam === 'string' && fam.includes(PIXEL) && !fam.includes(JA)) {
      const px = typeof style.fontSize === 'number' ? style.fontSize : parseFloat(String(style.fontSize ?? ''));
      const copy: StyleLike = { ...style, fontFamily: family };
      if (px > 0) copy.fontSize = `${jaPx(px)}px`;
      if (style.wordWrap && style.wordWrap.width && !style.wordWrap.callback) copy.wordWrap = { ...style.wordWrap, callback: jaWrapCallback };
      engineStyles.set(this, { applied: String(copy.fontSize ?? '') });
      return origSetStyle.call(this, copy, updateText, setDefaults);
    }
    return origSetStyle.call(this, style, updateText, setDefaults);
  };
  // setFontSize / setFontFamily / setWordWrapWidth posteriores del motor: misma regla sobre los textos marcados
  proto.update = function (this: StyleLike & object, recalc: boolean) {
    const info = engineStyles.get(this);
    if (info && isJa()) {
      if (typeof this.fontFamily === 'string' && !this.fontFamily.includes(JA)) this.fontFamily = family;
      const cur = String(this.fontSize ?? '');
      if (cur !== info.applied) {
        const px = parseFloat(cur);
        if (px > 0) this.fontSize = `${jaPx(px)}px`;
        info.applied = String(this.fontSize);
      }
      if (this.wordWrapWidth && !this.wordWrapCallback) { this.wordWrapCallback = jaWrapCallback; this.wordWrapCallbackScope = null; }
    }
    return origUpdate.call(this, recalc);
  };
}
