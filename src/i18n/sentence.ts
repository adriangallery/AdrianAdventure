/**
 * F5.1d: orden de la línea de frase por idioma (gancho neutro `setSentenceFormat` de src/platform/Localize.ts). El
 * motor da las piezas ya traducidas (etiqueta del verbo, objeto, destino) y aquí se arma la frase:
 *   en      → null: vale el orden del motor («Look at lamp» / «Mirar lámpara», «Usar X con Y», «Dar X a Y»), porque
 *             el castellano sigue el mismo orden verbo + objeto (+ preposición + destino); es solo añade la preposición
 *             de «Hablar con» / «Tirar de», que el botón no lleva (esSentence);
 *   ja      → objeto + partícula + verbo: «ランプを見る», «XをYに使う», «XをYに渡す» (a medias: «Xを…に使う»).
 * Lógica pura, sin imports de Phaser (se prueba en Node).
 */
import type { SentenceFormatter, SentenceParts } from '@/platform/Localize';

/** Verbo japonés en forma de diccionario y su partícula (lo que va tras el objeto). */
const JA_VERBS: Readonly<Record<string, { p: string; v: string }>> = {
  LOOK: { p: 'を', v: '見る' },
  OPEN: { p: 'を', v: '開ける' },
  CLOSE: { p: 'を', v: '閉める' },
  PICK: { p: 'を', v: '拾う' },
  PUSH: { p: 'を', v: '押す' },
  PULL: { p: 'を', v: '引く' },
  TALK: { p: 'と', v: '話す' },
  WALK: { p: 'へ', v: '行く' },
  USE: { p: 'を', v: '使う' },
  GIVE: { p: 'を', v: '渡す' },
};

export function jaSentence(p: SentenceParts): string | null {
  const j = JA_VERBS[p.verb];
  if (!j || !p.object) return null; // sin objeto: la etiqueta sola (o nada en WALK), como el motor
  if (p.twoObject) return `${p.object}を${p.target ?? '…'}に${j.v}`;
  return `${p.object}${j.p}${j.v}`;
}

/**
 * 7-dic (Adrián): en castellano los botones dicen «Hablar» y «Tirar» (no caben «Hablar con» / «Tirar de»); la preposición
 * vuelve en la línea de frase cuando hay objeto: «Hablar con Penny», «Tirar de la palanca» → «Tirar de palanca».
 */
const ES_PREP: Readonly<Record<string, string>> = { TALK: 'con', PULL: 'de' };

export function esSentence(p: SentenceParts): string | null {
  const prep = ES_PREP[p.verb];
  if (!prep || !p.object || p.twoObject) return null;
  return `${p.label} ${prep} ${p.object}`;
}

/** Plantilla del idioma; null = la del motor. */
export function sentenceFormatFor(lang: string): SentenceFormatter | null {
  if (lang === 'ja') return jaSentence;
  if (lang === 'es') return esSentence;
  return null;
}
