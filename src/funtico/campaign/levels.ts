/**
 * F3.4 (plan FUNTICO_ADVENTURE): los niveles de Campaign en el formato del portal de Funtico (`campaign_levels.json`,
 * agents.md §9) y lo que el build hace con ellos. Lógica pura (solo imports de tipos y JS puro), probada en Node
 * (tests/funtico-campaign-levels.test.mjs, tests/funtico-campaign-live.test.mjs).
 *
 *   - (rules.js) `evaluateRules`: Win y estrellas con las reglas del nivel, tal como las aplica el servidor (todas las condiciones
 *     de un tier a la vez; el tier más alto que se cumple). Lo usa SOLO el modo simulado; en live las estrellas vienen
 *     en `CompleteCampaignLevel`.
 *   - `parseLevelData`: el `LevelConfigJson` de un nivel → `LevelData` comprobado (claves y tipos).
 *   - `checkLevelState`: el `state_id` del nivel contra el estado que lleva el build (states.json).
 *   - `serverMap`: `GetCampaignLevels` → lo que pinta el mapa por expediente.
 *   - (rules.js) `ruleLines`: las reglas en texto, para las pistas del mapa y del resultado.
 *   - `campaignErrorKind`: qué hace el juego con cada error de §9.
 */
import type {
  CampaignLevelViewModel,
  CampaignLevelsViewModel,
  CampaignStarRuleCondition,
  CampaignStarRules,
} from '../sdk/FunticoPhaserSDK';
import { stateId } from './canonical.js';
import { allHold, evaluateRules, formatClock, holds, parFromRules, ruleLines, type MetricValues, type Tr } from './rules.js';

export { allHold, evaluateRules, formatClock, holds, parFromRules, ruleLines };
export type { MetricValues, Tr };

/** Datos de un nivel (las claves de `LevelData`, iguales en los cinco: el «Level format» del portal). */
export interface LevelData {
  /** Expediente 1–5 (capítulo del juego; el 5 incluye el epílogo). */
  chapter: number;
  /** `ch<N>-<hash>` del estado inicial canónico de states.json (el estado se queda en el build). */
  state_id: string;
  /** Escena donde empieza (informativo; manda el estado). */
  start_scene: string;
  /** Par en segundos de juego (la pista «UNDER mm:ss»; la regla de verdad es la de StarRules). */
  par_s: number;
  /** true solo en el 5: termina con el epílogo y los créditos. */
  includes_epilogue: boolean;
}

export const LEVEL_DATA_KEYS: readonly (keyof LevelData)[] = ['chapter', 'state_id', 'start_scene', 'par_s', 'includes_epilogue'];

export interface CampaignLevelEntry {
  Name: string;
  Description?: string;
  IsEnabled?: boolean;
  MinDurationSeconds: number;
  LevelData: LevelData;
  StarRules: CampaignStarRules;
  Rewards: unknown[];
  Id?: string;
}

export interface CampaignLevelsFile {
  FileVersion: number;
  Levels: CampaignLevelEntry[];
}

/** Métricas que manda el build (F3.1, `CampaignMetrics.metrics()`): las únicas que pueden nombrar las reglas. */
export const METRIC_NAMES = ['completed', 'time_s', 'hints', 'hint_max_level', 'fails', 'duel_losses', 'optional', 'actions'] as const;
export const OPS = ['>=', '<=', '>', '<', '==', '!='] as const;

export type LevelDataResult = { ok: true; data: LevelData } | { ok: false; reason: string };

/** `LevelConfigJson` (texto o ya parseado) → `LevelData` comprobado. Nunca lanza. */
export function parseLevelData(raw: unknown): LevelDataResult {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return { ok: false, reason: 'level data is not JSON' }; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'level data missing' };
  const o = v as Record<string, unknown>;
  if (!Number.isInteger(o.chapter) || (o.chapter as number) < 1 || (o.chapter as number) > 5) return { ok: false, reason: `bad chapter ${String(o.chapter)}` };
  if (typeof o.state_id !== 'string' || !o.state_id) return { ok: false, reason: 'state_id missing' };
  if (typeof o.start_scene !== 'string') return { ok: false, reason: 'start_scene missing' };
  if (typeof o.par_s !== 'number' || !Number.isFinite(o.par_s)) return { ok: false, reason: 'par_s missing' };
  if (typeof o.includes_epilogue !== 'boolean') return { ok: false, reason: 'includes_epilogue missing' };
  return {
    ok: true,
    data: { chapter: o.chapter as number, state_id: o.state_id, start_scene: o.start_scene, par_s: o.par_s, includes_epilogue: o.includes_epilogue },
  };
}

/** ¿El nivel corresponde al estado que lleva este build? (`states.json` del build, entrada del capítulo). */
export function checkLevelState(data: LevelData, statesChapters: Record<string, unknown>): { ok: true } | { ok: false; want: string; got: string } {
  const want = stateId(data.chapter, statesChapters[String(data.chapter)]);
  return data.state_id === want ? { ok: true } : { ok: false, want, got: data.state_id };
}

/** Estado de un expediente en el mapa (mismos valores que `CaseState` de progress.ts). */
export type ServerCaseState = 'open' | 'locked' | 'soon';

export interface ServerCase {
  chapter: number;
  state: ServerCaseState;
  /** Id del nivel en el servidor (null si el expediente no tiene nivel). */
  levelId: string | null;
  bestStars: number;
  completed: boolean;
  rules: CampaignStarRules | null;
}

export interface ServerMap {
  available: boolean;
  cases: ServerCase[];
  totalStars: number;
  maxStars: number;
}

/**
 * `GetCampaignLevels` → el mapa. Un nivel abierto dice su expediente en `LevelData.chapter`; uno bloqueado no trae datos
 * (§9), así que se le da el expediente por su orden en la lista (el orden de la campaña). Un expediente sin nivel en el
 * servidor sale «soon».
 */
export function serverMap(vm: CampaignLevelsViewModel | null | undefined, caseCount = 5): ServerMap {
  const cases: ServerCase[] = [];
  for (let n = 1; n <= caseCount; n++) cases.push({ chapter: n, state: 'soon', levelId: null, bestStars: 0, completed: false, rules: null });
  if (!vm || !vm.IsAvailable) return { available: false, cases, totalStars: 0, maxStars: 0 };
  const levels = [...(vm.Levels ?? [])].sort((a, b) => (a.Order ?? 0) - (b.Order ?? 0));
  levels.forEach((lvl, i) => {
    const parsed = lvl.LevelConfigJson !== null ? parseLevelData(lvl.LevelConfigJson) : null;
    const chapter = parsed?.ok ? parsed.data.chapter : i + 1;
    const c = cases[chapter - 1];
    if (!c || c.levelId) return;
    c.levelId = lvl.Id;
    c.state = lvl.Status === 0 ? 'locked' : 'open';
    c.bestStars = Math.max(0, Math.min(3, Math.floor(lvl.BestStars || 0)));
    c.completed = lvl.Status === 2;
    c.rules = lvl.StarRules ?? null;
  });
  return { available: true, cases, totalStars: vm.TotalStarsEarned ?? 0, maxStars: vm.MaxStars ?? 0 };
}

/** El nivel del expediente `chapter` en la respuesta del servidor (por `LevelData.chapter`, o por orden si bloqueado). */
export function levelForChapter(vm: CampaignLevelsViewModel, chapter: number): CampaignLevelViewModel | null {
  const levels = [...(vm.Levels ?? [])].sort((a, b) => (a.Order ?? 0) - (b.Order ?? 0));
  const byData = levels.find((l) => {
    if (l.LevelConfigJson === null) return false;
    const p = parseLevelData(l.LevelConfigJson);
    return p.ok && p.data.chapter === chapter;
  });
  return byData ?? (levels[chapter - 1] && levels[chapter - 1].LevelConfigJson === null ? levels[chapter - 1] : null);
}

/** Qué hace el juego con un error de Campaign (§9, tabla de errores). */
export type CampaignErrorKind = 'refresh' | 'unavailable' | 'too_fast' | 'restart' | 'retry' | 'bug';

export function campaignErrorKind(err: { code: string; campaignCode?: string } | null | undefined): CampaignErrorKind {
  if (!err) return 'retry';
  if (err.code === 'network') return 'retry';
  if (err.code !== 'campaign') return err.code === 'not_initialized' ? 'bug' : 'retry';
  switch (err.campaignCode) {
    case 'LevelLocked':
    case 'LevelNotFound': return 'refresh';
    case 'CampaignNotAvailable': return 'unavailable';
    case 'CompletionTooFast': return 'too_fast';
    case 'AttemptNotFound': return 'restart';
    case 'InvalidMetrics':
    case 'InvalidSignature':
    case 'NoActiveAttempt': return 'bug';
    default: return 'retry'; // Unknown: el intento sigue; mandar lo mismo otra vez
  }
}

/** Clave i18n del mensaje de cada caso (las de `camp.*`). */
export const ERROR_MESSAGE_KEY: Readonly<Record<CampaignErrorKind, string>> = {
  refresh: 'camp.errRefresh',
  unavailable: 'camp.notAvailable',
  too_fast: 'camp.errTooFast',
  restart: 'camp.errRestart',
  retry: 'camp.errRetry',
  bug: 'camp.errBug',
};
