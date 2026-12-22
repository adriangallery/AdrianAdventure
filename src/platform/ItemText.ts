/**
 * F12.8: lo propio de un objeto del inventario: textos (LOOK y verbos de un objeto) y cuándo vale con un hotspot. Gancho neutro, sin imports: por defecto
 * no hay ninguno y `itemText()` devuelve null, así que el juego usa sus textos de siempre. Un build de plataforma puede
 * poner los suyos ANTES de arrancar. Se piden en el momento de pintarlos (el idioma puede cambiar en caliente).
 */
export type GateSay = { op: 'say'; text: string; screen?: string };

export interface ItemText {
  look?: () => string;
  /** Por verbo ('OPEN', 'TALK'…). Los que falten, los de siempre. */
  verbs?: Readonly<Record<string, () => string>>;
  /** USE objeto con hotspot: guion que corre EN VEZ del combo de la escena, o null para dejar pasar el combo. */
  gate?: (hotspotId: string, getFlag: (f: string) => boolean) => GateSay[] | null;
}

let overrides: Readonly<Record<string, ItemText>> = {};

export function setItemTexts(o: Readonly<Record<string, ItemText>> | null): void {
  overrides = o ?? {};
}

const own = (id: string): ItemText | undefined => (Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : undefined);

/** Texto propio de `id` para `verb`, o null si no hay (o falla): entonces manda el texto del juego. */
export function itemText(id: string, verb: string): string | null {
  const it = own(id);
  const fn = verb === 'LOOK' ? it?.look : it?.verbs?.[verb];
  if (!fn) return null;
  try {
    const s = fn();
    return typeof s === 'string' && s ? s : null;
  } catch {
    return null;
  }
}

/** ¿El objeto no vale aún con ese hotspot? El guion que corre en lugar del combo; null (por defecto) = el combo. */
export function itemGate(id: string, hotspotId: string, getFlag: (f: string) => boolean): GateSay[] | null {
  const gate = own(id)?.gate;
  if (!gate) return null;
  try { return gate(hotspotId, getFlag); } catch { return null; }
}
