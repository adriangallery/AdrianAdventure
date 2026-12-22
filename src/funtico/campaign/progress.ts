/**
 * F3.2a (plan FUNTICO_ADVENTURE): progreso de Campaign y guardado aparte por usuario Funtico. Lógica pura (sin imports
 * de valores; el almacenamiento se inyecta), probada en Node (tests/funtico-campaign-progress.test.mjs).
 *
 * Claves (todas con `adrian_adventure_funtico_campaign_<userId>_`; nunca `adrian_adventure_save` ni las del juego):
 *   …_progress          progreso: estrellas y mejor tiempo por expediente, cosméticos activos (JSON, `v: 1`)
 *   …_ch<N>_save        la partida en curso del capítulo N (las claves de SaveLoadSystem, redirigidas por
 *                       `chapterSaveStore`: `adrian_adventure_save` → `…_ch<N>_save`)
 *   …_ch<N>_metrics     `JSON.stringify(window.__funtico.metrics)` del intento en curso (para F3.3)
 */

export const CAMPAIGN_PREFIX = 'adrian_adventure_funtico_campaign_';
export const CASE_COUNT = 5;
/** Expedientes jugables (F3.5: la aventura completa; el 5 incluye el epílogo). Fuera de esta lista, «COMING SOON». */
export const PLAYABLE_CASES: readonly number[] = [1, 2, 3, 4, 5];

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CaseRecord {
  /** Mejores estrellas (0–3). */
  stars: number;
  /** Mejor tiempo (s) de un intento terminado; null si nunca se terminó. */
  bestTimeS: number | null;
  /** Veces terminado. */
  completions: number;
}

export type CosmeticId = 'ape_costume' | 'phone_theme';

export interface CampaignProgress {
  v: 1;
  cases: Record<string, CaseRecord>;
  /** Cosméticos ACTIVADOS por el jugador (solo cuentan si están desbloqueados). */
  active: Partial<Record<CosmeticId, boolean>>;
}

export interface UnlockDef { id: CosmeticId; stars: number; label: string }

/** Desbloqueos internos por estrellas totales (nada de Funtico: cosméticos del propio juego). */
export const UNLOCKS: readonly UnlockDef[] = [
  { id: 'ape_costume', stars: 3, label: 'APE COSTUME' },
  { id: 'phone_theme', stars: 5, label: 'DEX PHONE THEME' },
];

/** Id de usuario apto para una clave (solo [A-Za-z0-9-]; lo demás, `_`). */
export function safeUserId(userId: string | number | null | undefined): string {
  const s = String(userId ?? 'anon').replace(/[^A-Za-z0-9-]/g, '_');
  return s || 'anon';
}

export function campaignKey(userId: string | number | null | undefined, name: string): string {
  return `${CAMPAIGN_PREFIX}${safeUserId(userId)}_${name}`;
}

export function emptyProgress(): CampaignProgress {
  return { v: 1, cases: {}, active: {} };
}

const int = (v: unknown, min: number, max: number): number | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.max(min, Math.min(max, Math.floor(v)));
};

/** Lee el progreso (corrupto o ilegible = vacío; nunca lanza). */
export function loadProgress(store: KV, userId: string | number | null | undefined): CampaignProgress {
  let raw: string | null = null;
  try { raw = store.getItem(campaignKey(userId, 'progress')); } catch { return emptyProgress(); }
  if (!raw) return emptyProgress();
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return emptyProgress(); }
  const out = emptyProgress();
  if (!data || typeof data !== 'object') return out;
  const d = data as { cases?: unknown; active?: unknown };
  if (d.cases && typeof d.cases === 'object') {
    for (const [k, v] of Object.entries(d.cases as Record<string, unknown>)) {
      const n = Number(k);
      if (!Number.isInteger(n) || n < 1 || n > CASE_COUNT || !v || typeof v !== 'object') continue;
      const r = v as Record<string, unknown>;
      out.cases[String(n)] = {
        stars: int(r.stars, 0, 3) ?? 0,
        bestTimeS: int(r.bestTimeS, 0, 1e9),
        completions: int(r.completions, 0, 1e9) ?? 0,
      };
    }
  }
  if (d.active && typeof d.active === 'object') {
    for (const u of UNLOCKS) if ((d.active as Record<string, unknown>)[u.id] === true) out.active[u.id] = true;
  }
  return out;
}

/** Guarda el progreso; false si el almacenamiento falla. */
export function saveProgressTo(store: KV, userId: string | number | null | undefined, p: CampaignProgress): boolean {
  try {
    store.setItem(campaignKey(userId, 'progress'), JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}

export function caseRecord(p: CampaignProgress, chapter: number): CaseRecord {
  return p.cases[String(chapter)] ?? { stars: 0, bestTimeS: null, completions: 0 };
}

export function totalStars(p: CampaignProgress): number {
  return Object.values(p.cases).reduce((n, c) => n + (c.stars || 0), 0);
}

/** 'gated' (F12.9): abierto por progreso, a falta del candado (gates.ts); `caseState` nunca lo da. */
export type CaseState = 'open' | 'locked' | 'soon' | 'gated';

/** 1 siempre abierto; N abierto si N-1 tiene ≥ 1 estrella; fuera de PLAYABLE_CASES, «soon». */
export function caseState(p: CampaignProgress, chapter: number): CaseState {
  if (!PLAYABLE_CASES.includes(chapter)) return 'soon';
  if (chapter === 1) return 'open';
  return caseRecord(p, chapter - 1).stars >= 1 ? 'open' : 'locked';
}

export interface RecordOutcome {
  progress: CampaignProgress;
  newBestStars: boolean;
  newBestTime: boolean;
  /** Expediente que se abre por primera vez con este resultado (o null). */
  unlockedCase: number | null;
  /** Cosméticos que se desbloquean por primera vez con este resultado. */
  newUnlocks: CosmeticId[];
}

/** Apunta un intento (no muta `p`). Sin terminar (`stars` 0) no cambia nada. */
export function recordResult(p: CampaignProgress, chapter: number, stars: number, timeS: number): RecordOutcome {
  const next: CampaignProgress = { v: 1, cases: { ...p.cases }, active: { ...p.active } };
  const prev = caseRecord(p, chapter);
  const s = int(stars, 0, 3) ?? 0;
  const t = int(timeS, 0, 1e9);
  if (s < 1) return { progress: next, newBestStars: false, newBestTime: false, unlockedCase: null, newUnlocks: [] };
  const newBestStars = s > prev.stars;
  const newBestTime = t !== null && (prev.bestTimeS === null || t < prev.bestTimeS);
  next.cases[String(chapter)] = {
    stars: Math.max(prev.stars, s),
    bestTimeS: newBestTime ? t : prev.bestTimeS,
    completions: prev.completions + 1,
  };
  const nextCase = chapter + 1;
  const unlockedCase = caseState(p, nextCase) === 'locked' && caseState(next, nextCase) === 'open' ? nextCase : null;
  const before = new Set(unlockedCosmetics(p));
  const newUnlocks = unlockedCosmetics(next).filter((id) => !before.has(id));
  return { progress: next, newBestStars, newBestTime, unlockedCase, newUnlocks };
}

export function unlockedCosmetics(p: CampaignProgress): CosmeticId[] {
  const total = totalStars(p);
  return UNLOCKS.filter((u) => total >= u.stars).map((u) => u.id);
}

export function isUnlocked(p: CampaignProgress, id: CosmeticId): boolean {
  return unlockedCosmetics(p).includes(id);
}

/** Activo = desbloqueado y encendido por el jugador. */
export function isActive(p: CampaignProgress, id: CosmeticId): boolean {
  return isUnlocked(p, id) && p.active[id] === true;
}

/** Enciende o apaga un cosmético (no muta `p`; si está bloqueado no cambia nada). */
export function toggleCosmetic(p: CampaignProgress, id: CosmeticId): CampaignProgress {
  if (!isUnlocked(p, id)) return p;
  const active = { ...p.active };
  if (active[id]) delete active[id];
  else active[id] = true;
  return { ...p, active };
}

const GAME_PREFIX = 'adrian_adventure_';

/**
 * Almacén de partidas del capítulo N: redirige cada clave del juego (`adrian_adventure_<x>`) a
 * `adrian_adventure_funtico_campaign_<userId>_ch<N>_<x>`. Lo que no empieza por `adrian_adventure_` también va con
 * prefijo. Se instala con `setSaveStorage` (src/platform/SaveStorage.ts) antes de arrancar el juego.
 */
export function chapterSaveStore(store: KV, userId: string | number | null | undefined, chapter: number): KV {
  const map = (k: string) => campaignKey(userId, `ch${chapter}_${k.startsWith(GAME_PREFIX) ? k.slice(GAME_PREFIX.length) : k}`);
  return {
    getItem: (k) => store.getItem(map(k)),
    setItem: (k, v) => store.setItem(map(k), v),
    removeItem: (k) => store.removeItem(map(k)),
  };
}

/**
 * F12.2 (plan FUNTICO_ADVENTURE): Campaign como INVITADO (sin token) y paso de su progreso al jugador al entrar con token.
 * Probada en Node (tests/funtico-campaign-guest.test.mjs).
 *
 * - Invitado = la página sin `?token=` y sin `?mock=` (lo que abre el portal de Funtico en un nivel «guest»), o
 *   `?guest=1` a propósito (e2e y pruebas). `?guest=0` lo apaga. Con `?mock=1` y sin `guest`, como antes: el usuario
 *   de prueba del puente simulado (los e2e de siempre no cambian).
 * - El invitado juega solo los expedientes de `GUEST_CASES` con progreso local en sus propias claves
 *   (`adrian_adventure_funtico_campaign_guest_…`); nunca toca las de un jugador.
 * - Al abrir Campaign con un jugador (token, o el usuario simulado), `migrateGuest` pasa el progreso del invitado al
 *   jugador SIN pisar nada mejor: por expediente gana la mayor cantidad de estrellas, el mejor tiempo y más
 *   terminaciones (así el capítulo más avanzado se conserva); la partida en curso del invitado de un capítulo solo
 *   pasa si el jugador no tiene una propia de ese capítulo ni lo ha terminado más veces que el invitado. Se mueve, no se
 *   copia (almacén casi lleno); si ni así cabe, el invitado queda intacto y se reintenta en la carga siguiente.
 *   No sabemos todavía si Funtico avisa del registro (evento o token nuevo, pregunta en para-funtico.md): por eso el
 *   paso se hace al cargar con un jugador, sin depender de ningún evento.
 */

/** Id de las claves del invitado (los ids de Funtico son números: no choca). */
export const GUEST_ID = 'guest';
/** Expedientes que puede jugar el invitado. */
export const GUEST_CASES: readonly number[] = [1];

/** ¿La página es de un invitado? (ver cabecera). Pura. */
export function isGuestSearch(search: string): boolean {
  const p = new URLSearchParams(search);
  const g = p.get('guest');
  if (g !== null) return g !== '0' && g.toLowerCase() !== 'false';
  return !(p.get('token') ?? '').trim() && p.get('mock') === null;
}

/** El id con el que se guarda el progreso de Campaign: el del invitado o el del jugador del puente. */
export function campaignUserId(guest: boolean, userId: number | string | null): number | string | null {
  return guest ? GUEST_ID : userId;
}

/** Estado de un expediente para el invitado: fuera de GUEST_CASES, cerrado. */
export function guestCaseState(state: CaseState, chapter: number): CaseState {
  if (state === 'open' && !GUEST_CASES.includes(chapter)) return 'locked';
  return state;
}

/** Une dos progresos sin perder lo mejor de ninguno (`base` manda en los cosméticos activos si tiene algo). */
export function mergeProgress(base: CampaignProgress, extra: CampaignProgress): CampaignProgress {
  const out: CampaignProgress = { v: 1, cases: {}, active: { ...base.active } };
  for (let ch = 1; ch <= CASE_COUNT; ch++) {
    const k = String(ch);
    if (!base.cases[k] && !extra.cases[k]) continue;
    const a = caseRecord(base, ch);
    const b = caseRecord(extra, ch);
    const times = [a.bestTimeS, b.bestTimeS].filter((t): t is number => t !== null);
    out.cases[k] = {
      stars: Math.max(a.stars, b.stars),
      bestTimeS: times.length ? Math.min(...times) : null,
      completions: Math.max(a.completions, b.completions),
    };
  }
  if (!Object.keys(base.active).length && !Object.keys(base.cases).length) out.active = { ...extra.active };
  return out;
}

export interface GuestMigration {
  /** Había algo del invitado y se ha pasado (menos `failedSaves`). */
  migrated: boolean;
  /** El progreso del jugador después del paso. */
  progress: CampaignProgress;
  /** Capítulos cuya partida en curso del invitado ha pasado al jugador. */
  copiedSaves: number[];
  /** Capítulos que no se pudieron pasar: sus claves del invitado siguen ahí para la carga siguiente. */
  failedSaves: number[];
  /** Claves del invitado borradas. */
  removed: string[];
}

/**
 * F12.7: el libro de pistas del invitado va con su partida, pero la compra sin confirmar del jugador (`pending`, ver
 * hints.ts) se conserva: perder su id haría cobrarla otra vez.
 */
function keepPendingHint(guestRaw: string, ownRaw: string | null): string {
  const read = (raw: string | null): Record<string, unknown> => {
    try {
      const r: unknown = JSON.parse(raw ?? 'null');
      return r && typeof r === 'object' ? r as Record<string, unknown> : {};
    } catch { return {}; }
  };
  const { pending } = read(ownRaw);
  return pending ? JSON.stringify({ ...read(guestRaw), v: 1, pending }) : guestRaw;
}

/**
 * Quita `from` y escribe `to`, todo o nada: con el almacén casi lleno no caben las dos copias a la vez. Devuelve cómo
 * deshacerlo, o null si no se pudo (y entonces ya está todo como antes). `from` son claves con valor.
 */
function moveKeys(store: KV, from: readonly string[], to: readonly (readonly [string, string])[]): (() => void) | null {
  const before: [string, string | null][] = [];
  const undo = () => {
    // Primero se libera todo: lo de antes vuelve a caber porque ya cabía
    for (const [k] of before) { try { store.removeItem(k); } catch { /* sigue */ } }
    for (const [k, v] of before) { try { if (v !== null) store.setItem(k, v); } catch { /* sigue */ } }
  };
  try {
    const old = [...to.map(([k]) => k), ...from].map((k): [string, string | null] => [k, store.getItem(k)]);
    // Un almacén que no deja escribir nada no dejaría reponer: se prueba reescribiendo lo mismo, que no ocupa más
    for (const [k, v] of old) if (v !== null) store.setItem(k, v);
    before.push(...old);
    for (const k of from) store.removeItem(k);
    for (const [k, v] of to) store.setItem(k, v);
    return undo;
  } catch {
    undo();
    return null;
  }
}

/**
 * Pasa el progreso del invitado al jugador `userId` MOVIENDO sus claves (nunca hay dos copias). `keys` = las claves que
 * hay en el almacén (`Object.keys(localStorage)`). Un capítulo que ni así cabe (la clave del jugador puede ser más
 * larga) se queda entero en el invitado, con su progreso, para la carga siguiente. Sin jugador, o sin nada del
 * invitado, no hace nada. Nunca lanza.
 */
export function migrateGuest(store: KV, userId: number | string | null, keys: readonly string[]): GuestMigration {
  const none = (p: CampaignProgress): GuestMigration => ({ migrated: false, progress: p, copiedSaves: [], failedSaves: [], removed: [] });
  if (userId === null || userId === GUEST_ID) return none(emptyProgress());
  const prefix = campaignKey(GUEST_ID, '');
  const guestKeys = keys.filter((k) => k.startsWith(prefix));
  const mine = loadProgress(store, userId);
  if (!guestKeys.length) return none(mine);
  const guest = loadProgress(store, GUEST_ID);
  let progress = mergeProgress(mine, guest);
  const guestProgressKey = campaignKey(GUEST_ID, 'progress');
  let guestProgress: string | null = null;
  try { guestProgress = store.getItem(guestProgressKey); } catch { return none(mine); }
  const undoProgress = moveKeys(store, guestProgress === null ? [] : [guestProgressKey], [[campaignKey(userId, 'progress'), JSON.stringify(progress)]]);
  if (!undoProgress) return none(mine); // sin poder guardar no se borra nada del invitado
  // Partidas en curso por capítulo (`ch<N>_<x>`): pasan en bloque, o nada
  const moves: { ch: number; group: string[] }[] = [];
  const keep = new Set<string>();
  const copiedSaves: number[] = [];
  const failedSaves: number[] = [];
  for (let ch = 1; ch <= CASE_COUNT; ch++) {
    const group = guestKeys.filter((k) => k.startsWith(`${prefix}ch${ch}_`));
    if (!group.includes(`${prefix}ch${ch}_save`)) continue;
    // El jugador lo ha terminado por su cuenta (quizá tras un paso fallido): la del invitado ya no es para reanudar
    if (caseRecord(mine, ch).completions > caseRecord(guest, ch).completions) continue;
    try {
      if (store.getItem(campaignKey(userId, `ch${ch}_save`)) !== null) continue;
      moves.push({ ch, group });
    } catch { failedSaves.push(ch); }
    for (const k of group) keep.add(k);
  }
  const removed: string[] = [];
  if (guestProgress !== null) removed.push(guestProgressKey);
  // Lo que no pasa se borra antes de mover, y deja sitio
  for (const k of guestKeys) {
    if (keep.has(k) || k === guestProgressKey) continue;
    try { store.removeItem(k); removed.push(k); } catch { /* sigue */ }
  }
  for (const { ch, group } of moves) {
    let moved = false;
    try {
      const from: string[] = [];
      const to: [string, string][] = [];
      for (const k of group) {
        const v = store.getItem(k);
        if (v === null) continue;
        const own = campaignKey(userId, k.slice(prefix.length));
        from.push(k);
        to.push([own, k === `${prefix}ch${ch}_hints` ? keepPendingHint(v, store.getItem(own)) : v]);
      }
      moved = moveKeys(store, from, to) !== null;
      if (moved) removed.push(...from);
    } catch { /* ilegible: se queda en el invitado */ }
    (moved ? copiedSaves : failedSaves).push(ch);
  }
  // Con un capítulo pendiente el invitado conserva también su progreso (dice si el jugador lo termina entretanto)
  if (failedSaves.length && guestProgress !== null) {
    try {
      store.setItem(guestProgressKey, guestProgress);
    } catch { // no caben los dos: el progreso también espera
      undoProgress();
      progress = mine;
    }
    removed.splice(removed.indexOf(guestProgressKey), 1);
  }
  return { migrated: true, progress, copiedSaves, failedSaves, removed };
}

/** Claves de `localStorage` (vacío si no hay o falla). */
export function storageKeys(store: Storage | null | undefined): string[] {
  try { return store ? Object.keys(store) : []; } catch { return []; }
}
