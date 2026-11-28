/**
 * F3.4 (plan FUNTICO_ADVENTURE): la Campaign en LIVE, sobre el puente (`FunticoBridge`, resultados `{ ok, value|error }`).
 * Sin Phaser ni DOM: se prueba en Node con el puente simulado y con un SDK falso (tests/funtico-campaign-live.test.mjs).
 *
 *   prepareLevel  GetCampaignLevels(false) → nivel del expediente → GetCampaignLevelConfig → LevelData comprobado
 *                 (chapter + state_id contra el estado del build) → StartCampaignLevel(level.Id) → ConfigVersion igual
 *                 (si no, se vuelve a pedir y a construir, una vez).
 *   liveMetrics   las métricas F3.1 para CompleteCampaignLevel: sin redondear (`time_s` con decimales) y booleanos tal cual.
 *   completeLevel CompleteCampaignLevel con el intento; el error se traduce a lo que hace el juego (§9).
 *
 * En live el build NO lleva niveles ni calcula estrellas: lo que se juega y lo que se gana lo dice el servidor.
 */
import type {
  CampaignAttemptData,
  CampaignCompletionResult,
  CampaignLevelViewModel,
  CampaignMetrics as SdkMetrics,
} from '../sdk/FunticoPhaserSDK';
import type { FunticoBridge, FunticoError } from '../FunticoBridge';
import type { ChapterMetrics } from '../CampaignMetrics';
import { campaignErrorKind, checkLevelState, levelForChapter, parseLevelData, type CampaignErrorKind, type LevelData } from './levels';

export type LiveFailKind = CampaignErrorKind | 'mismatch';

export interface LiveFail {
  ok: false;
  kind: LiveFailKind;
  /** Clave i18n del mensaje al jugador. */
  messageKey: string;
  detail: string;
  error?: FunticoError;
}

export type PrepareResult =
  | { ok: true; level: CampaignLevelViewModel; data: LevelData; attempt: CampaignAttemptData }
  | LiveFail;

export const LIVE_MESSAGE_KEY: Readonly<Record<LiveFailKind, string>> = {
  refresh: 'camp.errRefresh',
  unavailable: 'camp.notAvailable',
  too_fast: 'camp.errTooFast',
  restart: 'camp.errRestart',
  retry: 'camp.errRetry',
  bug: 'camp.errBug',
  mismatch: 'camp.errMismatch',
};

const fail = (kind: LiveFailKind, detail: string, error?: FunticoError): LiveFail => {
  const out: LiveFail = { ok: false, kind, messageKey: LIVE_MESSAGE_KEY[kind], detail };
  if (error) out.error = error;
  return out;
};

const fromError = (e: FunticoError, what: string): LiveFail => fail(campaignErrorKind(e), `${what}: ${e.campaignCode ?? e.code}`, e);

type CampaignBridge = Pick<FunticoBridge, 'getCampaignLevels' | 'getCampaignLevelConfig' | 'startCampaignLevel'>;

/** Del servidor al expediente listo para jugar (con el intento abierto). Nunca lanza. */
export async function prepareLevel(bridge: CampaignBridge, chapter: number, statesChapters: Record<string, unknown>, tries = 2): Promise<PrepareResult> {
  for (let i = 0; i < tries; i++) {
    const lv = await bridge.getCampaignLevels(false);
    if (!lv.ok) return fromError(lv.error, 'GetCampaignLevels');
    if (!lv.value.IsAvailable) return fail('unavailable', 'IsAvailable false');
    const level = levelForChapter(lv.value, chapter);
    if (!level) return fail('refresh', `no level for case ${chapter}`);
    if (level.Status === 0 || level.LevelConfigJson === null) return fail('refresh', `case ${chapter} is locked`);
    const cfg = bridge.getCampaignLevelConfig(level);
    if (!cfg.ok) return fail('mismatch', `GetCampaignLevelConfig: ${cfg.error.message}`);
    const parsed = parseLevelData(cfg.value);
    if (!parsed.ok) return fail('mismatch', parsed.reason);
    if (parsed.data.chapter !== chapter) return fail('mismatch', `level says case ${parsed.data.chapter}, page is case ${chapter}`);
    const st = checkLevelState(parsed.data, statesChapters);
    if (!st.ok) return fail('mismatch', `state_id ${st.got} != ${st.want} (this build)`);
    const at = await bridge.startCampaignLevel(level.Id);
    if (!at.ok) return fromError(at.error, 'StartCampaignLevel');
    if (at.value.ConfigVersion === level.ConfigVersion) return { ok: true, level, data: parsed.data, attempt: at.value };
    // El nivel se editó entre la lista y el Start: pedirlo y construirlo otra vez (el Start nuevo sustituye a este)
  }
  return fail('retry', 'ConfigVersion kept changing');
}

/** Métricas para el servidor: las de F3.1, `time_s` sin redondear y `completed` como booleano. */
export function liveMetrics(m: ChapterMetrics, exactTimeS?: number): SdkMetrics {
  const time = typeof exactTimeS === 'number' && Number.isFinite(exactTimeS) && exactTimeS >= 0 ? exactTimeS : m.time_s;
  return {
    completed: m.completed === 1,
    time_s: time,
    hints: m.hints,
    hint_max_level: m.hint_max_level,
    fails: m.fails,
    duel_losses: m.duel_losses,
    optional: m.optional,
    actions: m.actions,
  };
}

export type CompleteResult = { ok: true; result: CampaignCompletionResult } | LiveFail;

/** CompleteCampaignLevel con el intento; el MISMO `metrics` y `attempt` se pueden mandar otra vez (kind 'retry'). */
export async function completeLevel(bridge: Pick<FunticoBridge, 'completeCampaignLevel'>, metrics: SdkMetrics, attempt: CampaignAttemptData | undefined): Promise<CompleteResult> {
  const r = await bridge.completeCampaignLevel(metrics, attempt);
  if (r.ok) return { ok: true, result: r.value };
  return fromError(r.error, 'CompleteCampaignLevel');
}

/** ¿El error de un Complete deja borrar la partida del expediente? (todo menos 'retry': ahí el intento sigue). */
export function completeIsFinal(f: LiveFail): boolean {
  return f.kind !== 'retry';
}
