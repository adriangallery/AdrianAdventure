/**
 * F3.2a (plan FUNTICO_ADVENTURE): estrellas SIMULADAS de Campaign. F3.4: las reglas ya no son locales: son las
 * `StarRules` de `docs/funtico/campaign_levels.json` (copia simulada en levels.generated.js), las mismas que importa el
 * portal de Funtico, evaluadas como el servidor (levels.ts `evaluateRules`). Así mock y live dan las mismas estrellas.
 * En live NADA de aquí calcula estrellas: las da `CompleteCampaignLevel`.
 *
 *   ★     terminar el capítulo (Win: `completed == 1`)
 *   ★★    `hint_max_level` ≤ 1 (como mucho la pista de «dirección» de Anon)
 *   ★★★   `hints` == 0 y `time_s` ≤ par
 *
 * F3.4: se quitó la vía «o todos los opcionales» del ★★★ (solo la tenía el capítulo 2, con 1 opcional): el formato de
 * Funtico no tiene OR dentro de un tier. Se queda el par, que vale para los cinco.
 */
import { MOCK_CAMPAIGN_FILE } from './levels.generated.js';
import { evaluateRules, parFromRules, ruleLines, type Tr } from './rules.js';
import type { CampaignStarRules } from '../sdk/FunticoPhaserSDK';

export interface StarMetrics {
  completed: number;
  time_s: number;
  hints: number;
  hint_max_level: number;
  optional: number;
}

/** Reglas del expediente N en la copia simulada (null fuera de 1–5). */
export function mockRules(chapter: number): CampaignStarRules | null {
  return MOCK_CAMPAIGN_FILE.Levels.find((l) => l.LevelData.chapter === chapter)?.StarRules ?? null;
}

/** Par en segundos de juego por capítulo (el `time_s <=` del tier 3 de campaign_levels.json). */
export const PAR_SECONDS: Readonly<Record<number, number>> = Object.fromEntries(
  MOCK_CAMPAIGN_FILE.Levels.map((l) => [l.LevelData.chapter, parFromRules(l.StarRules) ?? l.LevelData.par_s]),
);

/**
 * Logros opcionales (categorías `explorer`/`secret`, ver F3.1) por capítulo. Informativo desde F3.4 (ya no dan estrella):
 * se siguen midiendo y mandando como `optional`.
 */
export const OPTIONAL_TOTAL: Readonly<Record<number, number>> = { 1: 0, 2: 1, 3: 0, 4: 0, 5: 0 };

export const MAX_STARS = 3;

export function parFor(chapter: number): number | null {
  return PAR_SECONDS[chapter] ?? null;
}

export function formatTime(s: number | null | undefined): string {
  if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return '--:--';
  const t = Math.floor(s);
  const m = Math.floor(t / 60);
  return `${String(m).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Qué tiers se cumplen (1, 2, 3), para pintar las reglas con su marca. */
export function tierChecks(rules: CampaignStarRules | null, m: Partial<StarMetrics>): boolean[] {
  if (!rules) return [false, false, false];
  return evaluateRules(rules, m as Record<string, number>).tiers;
}

/** Estrellas (0–3) con las reglas simuladas. Sin terminar, 0. */
export function computeStars(chapter: number, m: StarMetrics): number {
  const rules = mockRules(chapter);
  return rules ? evaluateRules(rules, m as unknown as Record<string, number>).stars : 0;
}

/** Traductor opcional (F5.1a: `t` de i18n con las claves `stars.*`); sin él, inglés. */
export type StarTr = Tr;

/** Las reglas en texto para pintarlas en el resultado y en el mapa (inglés si no se pasa `tr`). */
export function starRuleLines(chapter: number, tr?: StarTr): string[] {
  const rules = mockRules(chapter);
  return rules ? ruleLines(rules, tr) : [];
}

/** «★★☆» con caracteres de la fuente del juego (Press Start 2P no tiene ★): `*` llena y `-` vacía. */
export function starString(n: number): string {
  const k = Math.max(0, Math.min(MAX_STARS, Math.floor(n) || 0));
  return '*'.repeat(k) + '-'.repeat(MAX_STARS - k);
}
