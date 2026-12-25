/**
 * F0.2 (plan FUNTICO_ADVENTURE): ÚNICA puerta del juego hacia Funtico.
 *
 * - `resolveMode(search)`: sin `?token=` o con `?mock=1` → 'mock'; con token y sin mock → 'live'.
 * - `createBridge({ search, storage, now, sdkLoader, … })`: elige la plataforma y devuelve un `FunticoBridge`
 *   que NUNCA lanza hacia la escena: cada llamada asíncrona resuelve a `{ ok: true, value }` o
 *   `{ ok: false, error }` (error tipado).
 * - `MockPlatform`: simulada, sin red y sin ejecutar una línea del SDK. Usuario de prueba estable, Practice,
 *   Hall of Fame, sesiones y campaña en memoria + `storage` (todas las claves con el prefijo
 *   `adrian_adventure_funtico_`). Si el `storage` lanza (lleno, iframe sin permiso), sigue en memoria.
 * - `LivePlatform`: adaptador fino sobre `FunticoSDK` (src/funtico/sdk/FunticoPhaserSDK.ts), cargado SOLO en
 *   modo live con `import()` dinámico. `apiBaseUrl` = `<origin>/save-api/funtico` (relay del save-server, F2.1).
 *   El cliente lleva una clave privada DE RELLENO (pública, no es un secreto); la real solo existe en el
 *   servidor. El token de `?token=` no se guarda ni se escribe en logs (se tacha de los mensajes de error).
 *
 * Los métodos calcan los del SDK en camelCase y los datos usan los MISMOS tipos y nombres de campo del SDK
 * (`import type`: se borra al compilar). Este archivo no puede usar `enum`, `namespace` ni parameter
 * properties: lo importan los tests de Node con `--experimental-strip-types`.
 */
import type {
  CampaignAttemptData,
  CampaignAvailabilityViewModel,
  CampaignCompletionResult,
  CampaignLevelStatus,
  CampaignLevelViewModel,
  CampaignLevelsViewModel,
  CampaignMetrics,
  CampaignRewardViewModel,
  CampaignStarRules,
  CompletePracticeOptions,
  HallOfFamePlayerEntry,
  HallOfFameResponse,
  Prize,
  RoomLeaderboardViewModel,
  RoomTier,
  SavedSessionResponse,
  UnfinishedSessionsResponse,
  UserData,
} from './sdk/FunticoPhaserSDK';
// F3.4: la copia SIMULADA de los niveles (generada desde docs/funtico/campaign_levels.json) y sus reglas, evaluadas como
// el servidor. Solo las usa MockPlatform: en live los niveles vienen de `GetCampaignLevels`.
import { MOCK_CAMPAIGN_FILE } from './campaign/levels.generated.js';
import { evaluateRules } from './campaign/rules.js';
import { FLOPPY_GAME_ITEM_ID, qaFloppies } from './campaign/floppyItem.js';
import type { OwnedItem } from './campaign/floppies';
import { parseCommunity, qaCommunity, type CommunityView } from './campaign/community.js';
import { parseCases, parseTurn, type CasesView, type CaseTurn, type CaseVia } from './campaign/cases.js';

// ───────────────────────────── Tipos públicos ─────────────────────────────

export type FunticoMode = 'mock' | 'live';
export type FunticoEnv = 'staging' | 'prod';

/** Lo mínimo de `localStorage` que usa el puente. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export type FunticoErrorCode =
  | 'network' // fetch falló (sin red, CORS, relay caído)
  | 'rejected' // el servidor (o el SDK) rechazó la llamada
  | 'campaign' // CampaignError del SDK; el código del SDK va en `campaignCode`
  | 'invalid' // argumentos que el SDK rechazaría sin llegar a enviar
  | 'not_initialized' // falta `init()` o falló
  | 'sdk_load'; // no se pudo cargar el SDK (chunk perdido)

export interface FunticoError {
  code: FunticoErrorCode;
  message: string;
  /** `CampaignError.Code` del SDK (p. ej. 'LevelLocked', 'CompletionTooFast'). */
  campaignCode?: string;
  /** Estado HTTP de nuestro relay cuando lo hay (run/start, o el rechazo de CompletePractice). */
  status?: number;
  /** Código estable del cuerpo `{"error":"<código>"}` del save-server (F2.2: `run_closed`, `taps_too_fast`…). */
  serverCode?: string;
}

export type FunticoResult<T> = { ok: true; value: T } | { ok: false; error: FunticoError };

/** Usuario de Funtico. Campos de `UserData` del SDK + avatar. */
export interface FunticoUser {
  UserId: UserData['UserId'];
  PlatformId: UserData['PlatformId'];
  Name: UserData['Name'];
  /** El SDK no expone el avatar del propio jugador (`getUsersInfo` es privado): en live va a null. */
  AvatarUrl: string | null;
}

/**
 * `CompletePracticeOptions` del SDK + `sessionId`. `sessionId` NO existe en el SDK (el SDK crea su propio
 * `RunId` por carrera y lo reutiliza en los reintentos): en live se ignora; en simulado se guarda con la marca.
 */
export interface PracticeOptions extends CompletePracticeOptions {
  sessionId?: string;
  /**
   * F2.2: `runId` que dio `POST /run/start`. En live se usa como `RunId` del envío (el SDK no lo deja elegir: se
   * fija su id interno de carrera antes de llamar a `CompletePractice`); en simulado se guarda con la marca.
   */
  runId?: string;
}

/** Respuesta 200 de `POST <apiBaseUrl>/run/start` (F2.2, save-server). */
export interface TriageRunTicket {
  runId: string;
  seed: string;
  serverTime: number;
  v: number;
  catalog: string;
  catalogHash: string;
  durationS: number;
  expiresAt: number;
  /** F9.2: solo en la carrera del día. F9.4: 'duel' en la de un duelo. */
  mode?: 'daily' | 'duel' | 'room';
  day?: string;
  /** F9.4: solo en la carrera de un duelo. */
  duelId?: string;
  role?: 'creator' | 'rival';
  /** F12.6a: solo en la carrera de una sala. `startedAt` es el del intento: al reanudar, el reloj no se reinicia. */
  roomId?: string;
  sessionId?: string;
  startedAt?: number;
  resumed?: boolean;
}

/** F12.6a: solo se juegan salas de 5 plazas, cada uno por su cuenta (roomType 0). */
export const ROOM_SIZE = 5;
export const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** F12.6a: niveles de sala de Funtico (valores de `RoomTier`): 0 Contender, 1 Challenger, 2 Champion, 3 Explorer (gratis). */
export type RoomTierId = 0 | 1 | 2 | 3;
/** F12.6a: tipo de entrada de Funtico (`ticket.type`): 0 gratis, 1 moneda. Las que cobran un objeto no se listan. */
export type RoomCurrency = 0 | 1;
/** F12.6a: premio de un puesto. `amount` = parte del bote en la moneda de la entrada (null si es gratis o no reparte). */
export interface RoomPrizePlace { place: number; amount: number | null; prizes: Prize[] }
/** F12.6a: sala de la lista. Las cantidades son SIEMPRE las que responde Funtico; aquí no se calcula ninguna tarifa. */
export interface RoomInfo {
  id: string;
  name: string;
  tier: RoomTierId;
  size: number;
  entryFee: number;
  /** En qué se paga `entryFee`. Hay que devolverla tal cual en `RoomEntryConfirmation`. */
  currency: RoomCurrency;
  isFree: boolean;
  /** Bote que se reparte (ya sin la comisión de la plataforma). */
  prizePool: number;
  /** Reparto por puestos; null si no se pudo leer (la sala se puede enseñar igual). */
  prizes: RoomPrizePlace[] | null;
  /** La entrada ya está pagada (`/Rooms/pre-paid`). */
  prePaid: boolean;
  /** El jugador tiene un vale de este nivel: solo se gasta si `joinRoom` lleva `useVoucher: true`. */
  canUseVoucher: boolean;
}
/**
 * F12.6a: confirmación EXPLÍCITA del jugador para entrar. `entryFee` y `currency` son las que se le enseñaron (las de
 * `RoomInfo`): el servidor las compara con las de Funtico justo antes de cobrar y, si son otras, `joinRoom` falla sin
 * cobrar (`fee_changed`). También en las gratis (entryFee 0, currency 0). `useVoucher` sin un vale que valga →
 * `voucher_unavailable`, sin cobrar. Si la entrada ya estaba pagada, se recupera sin mirar el precio.
 */
export interface RoomEntryConfirmation { confirmed: true; entryFee: number; currency: RoomCurrency; useVoucher?: boolean }
export interface RoomSession { roomId: string; sessionId: string }
/** F12.6a: `GET <apiBaseUrl>/room/<id>`: en qué punto está ESTE jugador en la sala. */
export interface RoomState {
  roomId: string;
  joined: boolean;
  sessionId: string | null;
  started: boolean;
  startedAt: number | null;
  expiresAt: number | null;
  serverTime: number;
  /** El servidor ya validó la carrera. Con `submitted: false`, falta entregarla a Funtico: repetir `submitRoom`. */
  validated: boolean;
  submitted: boolean;
  score: number | null;
  /** Código del rechazo del replay (carrera no válida), o null. */
  rejected: string | null;
  /** Entrada enviada y sin confirmar: el precio con el que se reservó, el único con el que se puede seguir. */
  reserved?: { entryFee: number; currency: RoomCurrency } | null;
  /** Hubo una entrada de ese precio que pudo cobrarse y Funtico aún no lo aclara (con `reserved` o ya retirada). */
  doubt?: { entryFee: number; currency: RoomCurrency } | null;
  /** Con `doubt`: ms que faltan para que el servidor deje pagar (0 = ya), contados desde el último envío de la entrada. */
  waitMs?: number;
}
/** F12.6a: `score` = la que calculó el servidor; null = ya entregada y el servidor ya no sabe cuál fue. */
export interface RoomSubmitResult { score: number | null; alreadySent: boolean }

/** F9.4: `POST <apiBaseUrl>/duel/create` (solo con FUNTICO_DUELS_ENABLED). `link` = '?duel=<id>'. */
export interface DuelCreated { duelId: string; code: string; link: string; expiresAt: number }
/** F9.4: un lado del duelo; la puntuación solo viene cuando está resuelto (o es la tuya). */
export interface DuelSide { userId: number | null; played: boolean; submitted: boolean; ok?: boolean; score?: number; hits?: number; misses?: number; endMs?: number }
/** F9.4: `GET <apiBaseUrl>/duel/<id>`. */
export interface DuelState {
  duelId: string;
  status: 'open' | 'finished' | 'expired';
  createdAt: number;
  expiresAt: number;
  creator: DuelSide;
  rival: DuelSide;
  winner: 'creator' | 'rival' | 'draw' | null;
  winnerUserId?: number | null;
  you: 'creator' | 'rival' | null;
}
/** F9.4: id de duelo válido (20 hex), p. ej. de `?duel=<id>`. */
export const DUEL_ID_RE = /^[0-9a-f]{20}$/;
/** F9.4: `?duel=<id>` de la URL (o null si no hay o no tiene forma de id). */
export function duelFromQuery(search: string): string | null {
  const id = new URLSearchParams(search).get('duel');
  return id && DUEL_ID_RE.test(id) ? id : null;
}

/** F9.2: `GET <apiBaseUrl>/daily/status` (solo existe con FUNTICO_DAILY_ENABLED; si no, 404 → null). */
export interface DailyStatus {
  enabled: true;
  day: string;
  played: boolean;
  submitted: boolean;
  resetsAt: number;
}
/** F9.2: fila del ranking diario (el servidor no sabe nombres: solo `userId`). */
export interface DailyRow { rank: number; userId: number; score: number; hits: number; misses: number; endMs: number }
/** F9.2: `GET <apiBaseUrl>/daily/ranking`. */
export interface DailyRanking { day: string; players: number; top: DailyRow[]; me: DailyRow | null }
/** F9.2: respuesta 200 de `POST <apiBaseUrl>/daily/submit` (puntuación recalculada por el servidor). */
/** F9.3: fila de la liga semanal (suma de las `bestOf` mejores diarias; `rank` null = aún sin las `minDays`). */
export interface WeeklyRow { rank: number | null; userId: number; score: number; days: number; counted: number; misses: number; endMs: number; qualified: boolean }
/** F9.3: `GET <apiBaseUrl>/daily/weekly` (semana lunes→domingo UTC; solo con FUNTICO_DAILY_ENABLED). */
export interface WeeklyRanking { weekStart: string; weekEnd: string; bestOf: number; minDays: number; resetsAt: number; players: number; top: WeeklyRow[]; me: WeeklyRow | null }
export interface DailyResult { day: string; score: number; hits: number; misses: number; rank: number; players: number; ranked?: boolean }

/** Lo mínimo de `fetch` que usa el puente (los tests lo falsean). */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Parámetros de `GetHallOfFame(mode, page, limit, gameMode)` como literales (el puente no carga los enums). */
export interface HallOfFameQuery {
  /** HallOfFamePeriodMode. Por defecto 'monthly' (los premios de Funtico son mensuales). */
  period?: 'global' | 'monthly';
  page?: number;
  limit?: number;
  /** HallOfFameGameModeFilter. Por defecto 'practice' (Triage). */
  gameMode?: 'all' | 'practice' | 'rooms' | 'special';
}

/** Nombres de `GameTypeEnum` que usa el juego en `CreateSession_Client`. */
export type FunticoGameType = 'Practice' | 'Rooms' | 'Tournament';

/** Sesión que se puede reanudar + su estado ya descifrado. */
export interface ResumableSession {
  session: SavedSessionResponse;
  json: string;
}

/**
 * Contrato común de Mock y Live. Las implementaciones PUEDEN lanzar; el puente (`createBridge`) lo captura.
 * Cada método indica el del SDK al que corresponde.
 */
export interface FunticoPlatform {
  readonly mode: FunticoMode;
  /** `Initialize(config)` (que ya hace `Authentication(token)` y `GetUserData`). */
  init(): Promise<void>;
  /** `GetUserData(useCache)`. */
  getUser(useCache?: boolean): Promise<FunticoUser>;
  /** `CompletePractice(score, options)`. */
  completePractice(score: number, options?: PracticeOptions): Promise<boolean>;
  /** F2.2: carrera de Triage del servidor (live: `POST /run/start`); simulado: null (semilla local, sin red). */
  startTriageRun(): Promise<TriageRunTicket | null>;
  /** F9.2: ¿hay semilla diaria? live: `GET /daily/status` (404 → null = apagada); simulado: null (sin red). */
  getDailyStatus(): Promise<DailyStatus | null>;
  /** F9.2: carrera del día (`POST /run/start` con `{"mode":"daily"}`). */
  startDailyRun(): Promise<TriageRunTicket>;
  /** F9.2: envío de la carrera del día (`POST /daily/submit`; NO es CompletePractice). */
  submitDaily(runId: string, gameEvents: string[]): Promise<DailyResult>;
  /** F9.2: `GET /daily/ranking`. */
  getDailyRanking(): Promise<DailyRanking>;
  /** F9.3: `GET /daily/weekly` (liga semanal). */
  getWeeklyRanking(): Promise<WeeklyRanking>;
  /** F9.4: duelos 1v1 asíncronos (live; simulado → BridgeFailure 'invalid'). */
  createDuel(): Promise<DuelCreated>;
  getDuel(duelId: string): Promise<DuelState>;
  startDuelRun(duelId: string): Promise<TriageRunTicket>;
  submitDuel(duelId: string, runId: string, gameEvents: string[]): Promise<DuelState>;
  /** F12.6a: ¿hay salas? live: `GET /rooms/status` (404 = apagadas → false); simulado: true. */
  getRoomsEnabled(): Promise<boolean>;
  /** F12.6a: salas de 5 plazas sin contraseña (`GetRooms(0, limit)` + `GetPrizePoolDistribution`). */
  listRooms(limit?: number): Promise<RoomInfo[]>;
  /** F12.12a: ¿llega el saldo para esta entrada? null = no hay dato. Solo sirve para avisar: quien cobra decide. */
  canAffordRoom(entryFee: number): Promise<boolean | null>;
  /**
   * F12.6a: COBRA la entrada y abre la sesión en Funtico. Exige la confirmación del jugador. Con code 'network' (o
   * `room_join_in_progress`: otro dispositivo está entrando) se repite la misma llamada: no cobra dos veces.
   */
  joinRoom(roomId: string, confirmation: RoomEntryConfirmation): Promise<RoomSession>;
  /** F12.6a: estado del jugador en la sala (`GET /room/<id>`). */
  getRoomState(roomId: string): Promise<RoomState>;
  /** F12.6a: semilla y reloj (`POST /room/<id>/start`), tras entrar. Repetirla reanuda el MISMO intento. */
  startRoom(roomId: string): Promise<TriageRunTicket>;
  /** F12.6a: `EndRoomSP`. Si falla con code 'network', se puede repetir (tras recargar, con `gameEvents` vacío). */
  submitRoom(roomId: string, score: number, gameEvents: string[]): Promise<RoomSubmitResult>;
  /** F12.6a: `GetLeaderboard`; hay que haber entrado. `IsPending` mientras falten jugadores o el reparto. */
  getRoomLeaderboard(roomId: string): Promise<RoomLeaderboardViewModel>;
  /** `GetHallOfFame(mode, page, limit, gameMode)`. */
  getHallOfFame(query?: HallOfFameQuery): Promise<HallOfFameResponse>;
  /** F12.6b: foto de la sesión activa. La función devuelta la vuelve a dejar activa, con sus eventos; sin red. */
  holdSession(): () => void;
  /** F12.6b: ninguna sesión activa, sin cerrar la guardada. */
  dropSession(): void;
  /** `CreateSession_Client(json, gameType, eventId, saveSessionId)`. */
  createSession(json: string, gameType: FunticoGameType, eventId: string, saveSessionId: string): Promise<SavedSessionResponse>;
  /** `UpdateSession_Client(json)`. */
  updateSession(json: string): Promise<boolean>;
  /** `UserHasUnfinishedSession_Client()`. */
  getUnfinishedSessions(): Promise<UnfinishedSessionsResponse>;
  /** `ReconnectToUnfinishedSession_Client(id)` → estado descifrado. */
  reconnectSession(id: string): Promise<string>;
  /** `CloseCurrentSession_Client()`. */
  closeSession(): void;
  /** `RecordEvent_Client(eventInfo)`. */
  recordEvent(eventInfo: string): void;
  /** `GetCurrentSessionEvents_Client()`. */
  getRecordedEvents(): string[];
  /** `GetCampaignAvailability(useCache)`. */
  getCampaignAvailability(useCache?: boolean): Promise<CampaignAvailabilityViewModel>;
  /** `GetCampaignLevels(useCache)`. */
  getCampaignLevels(useCache?: boolean): Promise<CampaignLevelsViewModel>;
  /** F12.8: ítems de ESTE juego en la mochila (`GetInventory`). Solo lectura: el SDK no deja gastar ni entregar. */
  getInventory(): Promise<OwnedItem[]>;
  /** F12.11: progreso del objetivo de comunidad (live: `GET /community/goal`); null = cerrado o sin objetivo. */
  getCommunityGoal(): Promise<CommunityView | null>;
  /** F12.11: cuenta este capítulo completado (live: `POST /community/contribute`; la cifra la pone el servidor). */
  contributeCommunity(chapter: number, clues: number): Promise<CommunityView | null>;
  /** F12.9b: expedientes abiertos y con candado de este jugador en el save-server (live: `GET /cases`). */
  getCases(): Promise<CasesView>;
  /** F12.9b: apunta que un expediente tiene candado (live: `POST /cases/needs`). */
  markCaseGated(chapter: number): Promise<CasesView>;
  /** F12.9b: abre un expediente (live: `POST /cases/open`; lo comprueba el servidor). */
  openCase(chapter: number, by: CaseVia): Promise<CasesView>;
  /** F12.6b13: turno para cobrar un expediente (live: `POST /cases/reserve`) y soltarlo si no se cobró (`/cases/release`). */
  reserveCase(chapter: number, id: string): Promise<CaseTurn>;
  releaseCase(chapter: number, turn: string): Promise<CasesView>;
  /** `StartCampaignLevel(levelId)`. */
  startCampaignLevel(levelId: string): Promise<CampaignAttemptData>;
  /** `GetActiveCampaignAttempt()`. */
  getActiveCampaignAttempt(): CampaignAttemptData | null;
  /** `CompleteCampaignLevel(metrics, attempt)`. */
  completeCampaignLevel(metrics: CampaignMetrics, attempt?: CampaignAttemptData): Promise<CampaignCompletionResult>;
  /** F3.4: `GetCampaignLevelConfig(level)` (su `LevelConfigJson`, parseado; lanza si el nivel está bloqueado). */
  getCampaignLevelConfig(level: CampaignLevelViewModel): unknown;
  /** F3.4: `AbandonCampaignAttempt()` (local: el siguiente Start lo sustituye). */
  abandonCampaignAttempt(): void;
}

/** Lo que ve el juego: lo mismo que la plataforma, pero sin lanzar nunca. */
export interface FunticoBridge {
  readonly mode: FunticoMode;
  init(): Promise<FunticoResult<FunticoMode>>;
  getUser(useCache?: boolean): Promise<FunticoResult<FunticoUser>>;
  completePractice(score: number, options?: PracticeOptions): Promise<FunticoResult<boolean>>;
  /** F2.2: live → `POST <apiBaseUrl>/run/start` (semilla del servidor); simulado → `null` sin tocar la red. */
  startTriageRun(): Promise<FunticoResult<TriageRunTicket | null>>;
  /** F9.2 (ver FunticoPlatform). */
  getDailyStatus(): Promise<FunticoResult<DailyStatus | null>>;
  startDailyRun(): Promise<FunticoResult<TriageRunTicket>>;
  submitDaily(runId: string, gameEvents: string[]): Promise<FunticoResult<DailyResult>>;
  getDailyRanking(): Promise<FunticoResult<DailyRanking>>;
  getWeeklyRanking(): Promise<FunticoResult<WeeklyRanking>>;
  /** F9.4 (ver FunticoPlatform). */
  createDuel(): Promise<FunticoResult<DuelCreated>>;
  getDuel(duelId: string): Promise<FunticoResult<DuelState>>;
  startDuelRun(duelId: string): Promise<FunticoResult<TriageRunTicket>>;
  submitDuel(duelId: string, runId: string, gameEvents: string[]): Promise<FunticoResult<DuelState>>;
  /** F12.6a: salas de Funtico (ver FunticoPlatform). */
  getRoomsEnabled(): Promise<FunticoResult<boolean>>;
  listRooms(limit?: number): Promise<FunticoResult<RoomInfo[]>>;
  canAffordRoom(entryFee: number): Promise<FunticoResult<boolean | null>>;
  joinRoom(roomId: string, confirmation: RoomEntryConfirmation): Promise<FunticoResult<RoomSession>>;
  getRoomState(roomId: string): Promise<FunticoResult<RoomState>>;
  startRoom(roomId: string): Promise<FunticoResult<TriageRunTicket>>;
  submitRoom(roomId: string, score: number, gameEvents: string[]): Promise<FunticoResult<RoomSubmitResult>>;
  getRoomLeaderboard(roomId: string): Promise<FunticoResult<RoomLeaderboardViewModel>>;
  getHallOfFame(query?: HallOfFameQuery): Promise<FunticoResult<HallOfFameResponse>>;
  createSession(json: string, gameType: FunticoGameType, eventId: string, saveSessionId: string): Promise<FunticoResult<SavedSessionResponse>>;
  updateSession(json: string): Promise<FunticoResult<boolean>>;
  getUnfinishedSessions(): Promise<FunticoResult<UnfinishedSessionsResponse>>;
  reconnectSession(id: string): Promise<FunticoResult<string>>;
  /** Atajo (no existe en el SDK): primera sesión sin terminar + `reconnectSession`; null si no hay ninguna. */
  getSession(): Promise<FunticoResult<ResumableSession | null>>;
  closeSession(): void;
  recordEvent(eventInfo: string): void;
  getRecordedEvents(): string[];
  getCampaignAvailability(useCache?: boolean): Promise<FunticoResult<CampaignAvailabilityViewModel>>;
  getCampaignLevels(useCache?: boolean): Promise<FunticoResult<CampaignLevelsViewModel>>;
  /** F12.8 (ver FunticoPlatform). */
  getInventory(): Promise<FunticoResult<OwnedItem[]>>;
  getCommunityGoal(): Promise<FunticoResult<CommunityView | null>>;
  contributeCommunity(chapter: number, clues: number): Promise<FunticoResult<CommunityView | null>>;
  getCases(): Promise<FunticoResult<CasesView>>;
  markCaseGated(chapter: number): Promise<FunticoResult<CasesView>>;
  openCase(chapter: number, by: CaseVia): Promise<FunticoResult<CasesView>>;
  reserveCase(chapter: number, id: string): Promise<FunticoResult<CaseTurn>>;
  releaseCase(chapter: number, turn: string): Promise<FunticoResult<CasesView>>;
  startCampaignLevel(levelId: string): Promise<FunticoResult<CampaignAttemptData>>;
  getActiveCampaignAttempt(): CampaignAttemptData | null;
  completeCampaignLevel(metrics: CampaignMetrics, attempt?: CampaignAttemptData): Promise<FunticoResult<CampaignCompletionResult>>;
  /** F3.4: datos del nivel (`GetCampaignLevelConfig`); error si está bloqueado o no se puede leer. */
  getCampaignLevelConfig(level: CampaignLevelViewModel): FunticoResult<unknown>;
  /** F3.4: el jugador sale sin terminar. Nunca lanza. */
  abandonCampaignAttempt(): void;
}

/** Lo que el adaptador live usa del módulo del SDK (el `sdkLoader` de los tests lo falsea). */
export type FunticoSdkModule = Pick<
  typeof import('./sdk/FunticoPhaserSDK'),
  'FunticoSDK' | 'FunticoEnvironment' | 'HallOfFamePeriodMode' | 'HallOfFameGameModeFilter' | 'GameTypeEnum' | 'EntryFeeType'
>;
export type SdkLoader = () => Promise<FunticoSdkModule>;

export interface CreateBridgeOptions {
  /** `location.search` (por defecto, el de la página). */
  search?: string;
  /** Por defecto `localStorage` (si el navegador deja tocarlo). */
  storage?: StorageLike | null;
  /** Reloj en ms (por defecto `Date.now`). */
  now?: () => number;
  /** Carga del SDK real, solo en live. Por defecto `import('./sdk/FunticoPhaserSDK')`. */
  sdkLoader?: SdkLoader;
  /** Azar para el id del usuario de prueba (por defecto `Math.random`). */
  random?: () => number;
  /** Entorno de Funtico en live. Por defecto 'staging'. */
  env?: FunticoEnv;
  /** Origen para el `apiBaseUrl` por defecto (por defecto `location.origin`). */
  origin?: string;
  /** Por defecto `<origin>/save-api/funtico` (relay del save-server). */
  apiBaseUrl?: string;
  /** Clave pública del juego (X-User-Key). No es secreta; hasta tener la de staging, un relleno. */
  publicGameKey?: string;
  /** `fetch` para `run/start` (solo live). Por defecto el global. */
  fetch?: FetchLike;
}

// ───────────────────────────── Constantes ─────────────────────────────

export const STORAGE_PREFIX = 'adrian_adventure_funtico_';

/**
 * Relleno PÚBLICO que el cliente pasa como `privateGameKey` (el SDK exige una para arrancar y cifra con ella).
 * NO es un secreto ni la clave real: el relay del save-server (F2.1) descifra con este relleno y vuelve a
 * cifrar y firmar con la clave real, que solo vive en la config de Dokku. ≥ 17 caracteres y sin solaparse con
 * la pública (lo comprueba `validateConfig` del SDK).
 */
export const FUNTICO_PLACEHOLDER = 'public-placeholder-not-a-secret-zeroadventure';

/** Relleno de la clave pública del juego hasta que Funtico dé las de staging (F2.3). Tampoco es secreto. */
export const FUNTICO_PUBLIC_PLACEHOLDER = 'zeroadventure-public-id-pending';

/** Ventana de reconexión de Funtico: 15 min desde que se crea la sesión (USAGE del SDK). */
export const SESSION_WINDOW_MS = 15 * 60 * 1000;
/** F12.6b: lo que una petición de crear o abrir sesión retiene la fila antes de dejar pasar a la siguiente. */
export const SESSION_TURN_MS = 10_000;

/** Valores de `GameTypeEnum` del SDK, para el simulado (que no carga el SDK). */
const GAME_TYPE_VALUE: Record<FunticoGameType, number> = { Tournament: 3, Rooms: 4, Practice: 5 };

// ───────────────────────────── Modo ─────────────────────────────

/** Sin `?token=` (o vacío) o con `?mock=1` → 'mock'; con token y sin mock → 'live'. Pura. */
export function resolveMode(search: string): FunticoMode {
  const params = new URLSearchParams(search ?? '');
  const mock = params.get('mock');
  if (mock !== null && mock !== '0' && mock.toLowerCase() !== 'false') return 'mock';
  const token = (params.get('token') ?? '').trim();
  return token ? 'live' : 'mock';
}

// ───────────────────────────── Almacenamiento seguro ─────────────────────────────

/** Memoria primero y `storage` de respaldo; si el `storage` lanza, se sigue solo en memoria. */
class SafeStore {
  private readonly mem = new Map<string, string>();
  private readonly storage: StorageLike | null;

  constructor(storage: StorageLike | null) {
    this.storage = storage;
  }

  get(name: string): string | null {
    const key = STORAGE_PREFIX + name;
    const cached = this.mem.get(key);
    if (cached !== undefined) return cached;
    try {
      const value = this.storage?.getItem(key) ?? null;
      if (value !== null) this.mem.set(key, value);
      return value;
    } catch {
      return null;
    }
  }

  set(name: string, value: string): void {
    const key = STORAGE_PREFIX + name;
    this.mem.set(key, value);
    try {
      this.storage?.setItem(key, value);
    } catch {
      /* lleno o sin permiso: queda en memoria */
    }
  }

  getJSON<T>(name: string, fallback: T): T {
    const raw = this.get(name);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /** Como `getJSON`, pero releyendo el `storage` (otra pestaña u otro jugador simulado pudo escribirlo). */
  freshJSON<T>(name: string, fallback: T): T {
    this.mem.delete(STORAGE_PREFIX + name);
    return this.getJSON(name, fallback);
  }

  setJSON(name: string, value: unknown): void {
    this.set(name, JSON.stringify(value));
  }
}

// ───────────────────────────── Simulado ─────────────────────────────

interface MockRun {
  score: number;
  at: number;
  sessionId?: string;
  runId?: string;
  events: number;
}

interface MockSession extends SavedSessionResponse {
  createdAt: number;
  closed: boolean;
}

interface MockLevelProgress {
  BestStars: number;
  BestMetrics: Record<string, number> | null;
  CompletedAt: string | null;
}

/** Rivales ficticios deterministas del Hall of Fame simulado (nombre, mejor marca). */
export const MOCK_RIVALS: ReadonlyArray<readonly [string, number]> = [
  ['Nurse Byte', 14250],
  ['Dr. Pixel', 12800],
  ['Ape Pilot', 11000],
  ['FUD Hunter', 9600],
  ['Sample Sam', 8200],
  ['Night Shift', 6900],
  ['Intern #42', 5400],
  ['Lost Patient', 3100],
];
const MOCK_RIVAL_ID_BASE = 900001;

/**
 * Niveles de la campaña simulada: F3.4, los de `docs/funtico/campaign_levels.json` (copia generada), con id
 * `chapter_<N>`. `MinDurationSeconds` va a 0 en simulado (los e2e de Playwright juegan rápido); en live lo aplica el
 * servidor con el valor del JSON.
 */
const MOCK_LEVELS = MOCK_CAMPAIGN_FILE.Levels;
const MAX_STARS_PER_LEVEL = 3;
const MAX_RUNS = 1000;

/** Error con la misma forma que `CampaignError` del SDK (`name` + `Code`). */
class MockCampaignError extends Error {
  readonly Code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CampaignError';
    this.Code = code;
  }
}

/**
 * F12.6a: salas DE EJEMPLO del simulado, una por nivel. Las cantidades son inventadas y solo existen con `?mock=1`; en
 * live salen siempre de Funtico.
 */
export const MOCK_ROOMS: readonly RoomInfo[] = ([
  ['00000000-0000-4000-8000-0000000000a0', 'Contender Room', 0, 250],
  ['00000000-0000-4000-8000-0000000000a1', 'Challenger Room', 1, 1000],
  ['00000000-0000-4000-8000-0000000000a2', 'Champion Room', 2, 2500],
  ['00000000-0000-4000-8000-0000000000a3', 'Explorer Room', 3, 0],
] as const).map(([id, name, tier, entryFee]) => {
  const prizePool = entryFee * ROOM_SIZE * 0.8;
  return {
    id, name, tier, size: ROOM_SIZE, entryFee, currency: entryFee ? 1 : 0, isFree: entryFee === 0, prizePool,
    prizes: [0.5, 0.3, 0.2].map((share, i) => ({ place: i + 1, amount: entryFee ? prizePool * share : null, prizes: [] })),
    prePaid: false, canUseVoucher: false,
  };
});

/** F12.6a: dos jugadores simulados fijos (`?mock=1&mockUser=a|b`) que, con el mismo storage, comparten salas. */
export const MOCK_ROOM_USERS: Readonly<Record<string, { UserId: number; Name: string }>> = {
  a: { UserId: 7001, Name: 'Room Pilot A' },
  b: { UserId: 7002, Name: 'Room Pilot B' },
};
export function mockUserFrom(search: string): 'a' | 'b' | undefined {
  const u = new URLSearchParams(search).get('mockUser');
  return u === 'a' || u === 'b' ? u : undefined;
}

interface MockSeat { name: string; sessionId: string; runId?: string; startedAt?: number; score?: number; sentAt?: number }
type MockSeats = Record<string, Record<string, MockSeat>>;
const MOCK_ROOM_DURATION_S = 180;
const MOCK_ROOM_WINDOW_MS = (MOCK_ROOM_DURATION_S + 180) * 1000;

/** Hex determinista (FNV-1a) para ids y semillas simuladas. No es seguridad: en live la semilla la da el servidor. */
function mockHex(text: string, chars: number): string {
  let out = '';
  for (let i = 0; out.length < chars; i++) {
    let h = 0x811c9dc5;
    for (const c of `${i}:${text}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out.slice(0, chars);
}

function monthStartUtc(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function compareHallOfFame(a: HallOfFamePlayerEntry, b: HallOfFamePlayerEntry): number {
  // Funtico: más puntos primero; en empate gana quien llegó antes.
  if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
  const ta = a.playedAt ? Date.parse(a.playedAt) : Number.POSITIVE_INFINITY;
  const tb = b.playedAt ? Date.parse(b.playedAt) : Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta - tb;
  return a.userId - b.userId;
}

export interface MockPlatformOptions {
  storage?: StorageLike | null;
  now?: () => number;
  random?: () => number;
  /**
   * F12.3: recompensas por estrellas de cada nivel simulado (índice = orden del nivel). Por defecto ninguna, como hoy en
   * staging. Solo las pone el e2e (`?mock=1&qa=1&rewards=1`, ver `QA_MOCK_REWARDS`); en live no existe.
   */
  rewards?: ReadonlyArray<readonly CampaignRewardViewModel[]>;
  /** F12.8: disquetes de la mochila simulada (solo pruebas); por defecto, vacía. */
  floppies?: number | 'fail' | 'slow' | null;
  /** F12.11: objetivo de comunidad simulado (solo pruebas); por defecto, ninguno. */
  community?: 'open' | 'closed' | 'fail' | null;
  /** F12.6a: jugador fijo de `MOCK_ROOM_USERS` en vez del usuario de prueba guardado. */
  user?: 'a' | 'b';
}

/**
 * F12.3: recompensas DE PRUEBA para el e2e (solo simulado con `?qa=1&rewards=1`). No son las del juego: las de verdad
 * las pone Funtico en cada nivel y llegan por `GetCampaignLevels`.
 */
export const QA_MOCK_REWARDS: ReadonlyArray<readonly CampaignRewardViewModel[]> = [1, 2, 3, 4, 5].map((n) => [
  { Type: 'PLAYR', Amount: 10 * n, RequiredStars: 1 },
  { Type: 'Item', Amount: 1, ItemId: 9000 + n, Name: 'QA Gift Box', RequiredStars: 2 },
  { Type: 'PLAYR', Amount: 25 * n, RequiredStars: 3 },
]);

/** F12.3: ¿la URL (simulada) pide las recompensas de prueba? `?qa=1&rewards=1`. */
export function wantsQaRewards(search: string): boolean {
  const p = new URLSearchParams(search);
  return p.get('qa') === '1' && p.get('rewards') === '1';
}

export class MockPlatform implements FunticoPlatform {
  readonly mode = 'mock' as const;
  private readonly store: SafeStore;
  private readonly now: () => number;
  private readonly random: () => number;
  private user: FunticoUser | null = null;
  private events: string[] = [];
  private activeSessionId: string | null = null;
  private sessionCounter = 0;
  private readonly rewards: ReadonlyArray<readonly CampaignRewardViewModel[]>;
  private readonly fixedUser: FunticoUser | null;
  private readonly floppies: number | 'fail' | 'slow' | null;
  private readonly community: 'open' | 'closed' | 'fail' | null;

  constructor(options: MockPlatformOptions = {}) {
    this.community = options.community ?? null;
    this.floppies = options.floppies ?? null;
    this.rewards = options.rewards ?? [];
    const fixed = options.user ? MOCK_ROOM_USERS[options.user] : null;
    this.fixedUser = fixed ? { ...fixed, PlatformId: fixed.UserId, AvatarUrl: null } : null;
    this.store = new SafeStore(options.storage ?? null);
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  async init(): Promise<void> {
    this.user = this.loadOrCreateUser();
  }

  private loadOrCreateUser(): FunticoUser {
    if (this.fixedUser) return { ...this.fixedUser };
    const saved = this.store.getJSON<{ UserId?: unknown; Name?: unknown } | null>('user', null);
    if (saved && typeof saved.UserId === 'number' && typeof saved.Name === 'string') {
      return { UserId: saved.UserId, PlatformId: saved.UserId, Name: saved.Name, AvatarUrl: null };
    }
    const n = 1000 + Math.floor(this.random() * 9000);
    const user: FunticoUser = { UserId: n, PlatformId: n, Name: `Test Pilot #${n}`, AvatarUrl: null };
    this.store.setJSON('user', { UserId: user.UserId, Name: user.Name });
    return user;
  }

  private requireUser(): FunticoUser {
    if (!this.user) this.user = this.loadOrCreateUser();
    return this.user;
  }

  async getUser(): Promise<FunticoUser> {
    return { ...this.requireUser() };
  }

  // ── Practice + Hall of Fame ──

  private runs(): MockRun[] {
    const runs = this.store.getJSON<MockRun[]>('practice_runs', []);
    return Array.isArray(runs) ? runs : [];
  }

  async completePractice(score: number, options: PracticeOptions = {}): Promise<boolean> {
    const runs = this.runs();
    const events = options.gameEvents ?? this.events;
    const run: MockRun = { score: Math.trunc(score), at: this.now(), events: events.length };
    if (options.sessionId) run.sessionId = options.sessionId;
    if (options.runId) run.runId = options.runId;
    runs.push(run);
    this.store.setJSON('practice_runs', runs.slice(-MAX_RUNS));
    this.events = []; // como el SDK: un resultado entregado limpia el registro
    return true;
  }

  /** Simulado: no hay carrera del servidor; la escena usa su semilla local. Cero peticiones. */
  async startTriageRun(): Promise<TriageRunTicket | null> {
    return null;
  }

  /** F9.2: en simulado no hay servidor: la semilla diaria no existe (el lobby no la enseña). */
  async getDailyStatus(): Promise<DailyStatus | null> {
    return null;
  }

  async startDailyRun(): Promise<TriageRunTicket> {
    throw new BridgeFailure('invalid', 'daily runs need the live server');
  }

  async submitDaily(): Promise<DailyResult> {
    throw new BridgeFailure('invalid', 'daily runs need the live server');
  }

  async getDailyRanking(): Promise<DailyRanking> {
    throw new BridgeFailure('invalid', 'daily runs need the live server');
  }

  async getWeeklyRanking(): Promise<WeeklyRanking> {
    throw new BridgeFailure('invalid', 'daily runs need the live server');
  }

  async createDuel(): Promise<DuelCreated> {
    throw new BridgeFailure('invalid', 'duels need the live server');
  }

  async getDuel(): Promise<DuelState> {
    throw new BridgeFailure('invalid', 'duels need the live server');
  }

  async startDuelRun(): Promise<TriageRunTicket> {
    throw new BridgeFailure('invalid', 'duels need the live server');
  }

  async submitDuel(): Promise<DuelState> {
    throw new BridgeFailure('invalid', 'duels need the live server');
  }

  // ── F12.6a: salas de ejemplo (mismo recorrido y códigos de error que el servidor, sin red) ──

  private room(roomId: string): RoomInfo {
    const room = MOCK_ROOMS.find((x) => x.id === roomId.toLowerCase());
    if (!room) throw new BridgeFailure('rejected', 'room_unknown', 404, 'room_unknown');
    return room;
  }

  private seat(roomId: string): MockSeat | undefined {
    return this.store.freshJSON<MockSeats>('rooms', {})[this.room(roomId).id]?.[this.requireUser().UserId];
  }

  private saveSeat(roomId: string, seat: MockSeat): void {
    const all = this.store.freshJSON<MockSeats>('rooms', {});
    (all[roomId.toLowerCase()] ??= {})[this.requireUser().UserId] = seat;
    this.store.setJSON('rooms', all);
  }

  async getRoomsEnabled(): Promise<boolean> {
    return true;
  }

  /** El simulado no tiene saldo. */
  async canAffordRoom(): Promise<boolean | null> { return null; }

  async listRooms(limit = 20): Promise<RoomInfo[]> {
    return MOCK_ROOMS.slice(0, limit).map((room) => {
      const seat = this.seat(room.id);
      return { ...structuredClone(room), prePaid: !!seat && seat.score === undefined };
    });
  }

  async joinRoom(roomId: string, confirmation: RoomEntryConfirmation): Promise<RoomSession> {
    const room = this.room(roomId);
    const seat = this.seat(roomId);
    if (seat && (seat.score !== undefined || (seat.startedAt !== undefined && this.now() > seat.startedAt + MOCK_ROOM_WINDOW_MS))) {
      throw new BridgeFailure('rejected', 'room_already_played', 409, 'room_already_played');
    }
    if (seat) return { roomId: room.id, sessionId: seat.sessionId }; // como el servidor: pagada, ya no mira el precio
    if (room.entryFee !== confirmation.entryFee || room.currency !== confirmation.currency) {
      throw new BridgeFailure('rejected', `fee_changed: the entry is now ${room.entryFee}`, 409, 'fee_changed');
    }
    if (confirmation.useVoucher) throw new BridgeFailure('rejected', 'voucher_unavailable', 409, 'voucher_unavailable');
    const user = this.requireUser();
    const sessionId = `mock-room-${mockHex(`${room.id}:${user.UserId}:${this.now()}`, 16)}`;
    this.saveSeat(room.id, { name: user.Name, sessionId });
    return { roomId: room.id, sessionId };
  }

  async getRoomState(roomId: string): Promise<RoomState> {
    const room = this.room(roomId);
    const seat = this.seat(roomId);
    return {
      roomId: room.id, joined: !!seat, sessionId: seat?.sessionId ?? null, started: seat?.startedAt !== undefined,
      startedAt: seat?.startedAt ?? null, expiresAt: seat?.startedAt === undefined ? null : seat.startedAt + MOCK_ROOM_WINDOW_MS,
      serverTime: this.now(), validated: seat?.score !== undefined, submitted: seat?.sentAt !== undefined, score: seat?.score ?? null, rejected: null,
    };
  }

  /** `catalog`/`catalogHash` van vacíos: en simulado no hay servidor con otra versión contra la que comparar. */
  async startRoom(roomId: string): Promise<TriageRunTicket> {
    const room = this.room(roomId);
    const seat = this.seat(roomId);
    if (!seat) throw new BridgeFailure('rejected', 'room_not_joined', 403, 'room_not_joined');
    if (seat.score !== undefined) throw new BridgeFailure('rejected', 'room_already_played', 409, 'room_already_played');
    const now = this.now();
    const resumed = seat.startedAt !== undefined;
    const startedAt = seat.startedAt ?? now;
    if (now > startedAt + MOCK_ROOM_WINDOW_MS) throw new BridgeFailure('rejected', 'run_expired', 410, 'run_expired');
    const runId = seat.runId ?? mockHex(`run:${seat.sessionId}`, 32);
    if (!resumed) this.saveSeat(room.id, { ...seat, runId, startedAt });
    return {
      runId, seed: mockHex(`mock-room:${room.id}`, 64), serverTime: now, v: 1, catalog: '', catalogHash: '', durationS: MOCK_ROOM_DURATION_S,
      expiresAt: startedAt + MOCK_ROOM_WINDOW_MS, mode: 'room', roomId: room.id, sessionId: seat.sessionId, startedAt, resumed,
    };
  }

  /** Sin servidor no hay replay: vale la puntuación del cliente (la primera). */
  async submitRoom(roomId: string, score: number): Promise<RoomSubmitResult> {
    const seat = this.seat(roomId);
    if (!seat) throw new BridgeFailure('rejected', 'room_not_joined', 403, 'room_not_joined');
    if (seat.score !== undefined) return { score: seat.score, alreadySent: true };
    if (seat.startedAt === undefined) throw new BridgeFailure('rejected', 'room_not_started', 409, 'room_not_started');
    const now = this.now();
    if (now > seat.startedAt + MOCK_ROOM_WINDOW_MS) throw new BridgeFailure('rejected', 'run_expired', 410, 'run_expired');
    this.saveSeat(roomId, { ...seat, score: Math.trunc(score), sentAt: now });
    this.events = [];
    return { score: Math.trunc(score), alreadySent: false };
  }

  async getRoomLeaderboard(roomId: string): Promise<RoomLeaderboardViewModel> {
    const room = this.room(roomId);
    if (!this.seat(roomId)) throw new BridgeFailure('rejected', 'room_not_joined', 403, 'room_not_joined');
    const rows = Object.entries(this.store.getJSON<MockSeats>('rooms', {})[room.id] ?? {})
      .filter(([, x]) => x.score !== undefined)
      .sort(([, x], [, y]) => (y.score ?? 0) - (x.score ?? 0) || (x.sentAt ?? 0) - (y.sentAt ?? 0));
    const items = rows.map(([id, x], i) => ({ Place: i + 1, PlayerName: x.name, Score: x.score ?? 0, UserId: Number(id) }));
    const pending = items.length < ROOM_SIZE;
    const mine = items.find((x) => x.UserId === this.requireUser().UserId);
    const won = room.prizes?.find((x) => x.place === mine?.Place)?.amount ?? 0;
    return {
      State: pending ? 0 : 1, IsPending: pending, ClosedUnsuccessfully: false, RoomName: room.name, RoomTier: room.tier as RoomTier,
      IsFree: room.isFree, YourTicoEarnings: won, Multiplier: room.entryFee ? won / room.entryFee : 0,
      UserPlace: String(mine?.Place ?? 0), LeaderboardItems: items,
    };
  }

  async getHallOfFame(query: HallOfFameQuery = {}): Promise<HallOfFameResponse> {
    const period = query.period ?? 'monthly';
    const page = Math.max(1, Math.trunc(query.page ?? 1));
    const limit = Math.max(1, Math.trunc(query.limit ?? 10));
    const gameMode = query.gameMode ?? 'practice';
    const now = this.now();
    const monthStart = monthStartUtc(now);

    const entries: HallOfFamePlayerEntry[] = [];
    // El simulado solo tiene Practice: salas y torneos salen vacíos.
    if (gameMode === 'practice' || gameMode === 'all') {
      MOCK_RIVALS.forEach(([name, points], i) => {
        entries.push({
          userId: MOCK_RIVAL_ID_BASE + i,
          funticoId: MOCK_RIVAL_ID_BASE + i,
          displayName: name,
          avatarUrl: null,
          country: null,
          rank: 0,
          totalPoints: points,
          gamesPlayed: 3 + i,
          playedAt: new Date(monthStart + (i + 1) * 3600_000).toISOString(),
        });
      });
      const user = this.requireUser();
      const mine = this.runs().filter((r) => period === 'global' || r.at >= monthStart);
      if (mine.length > 0) {
        // Mejor marca individual (no suma); entre marcas iguales, la primera.
        let best = mine[0];
        for (const r of mine) if (r.score > best.score || (r.score === best.score && r.at < best.at)) best = r;
        entries.push({
          userId: user.UserId,
          funticoId: user.PlatformId,
          displayName: user.Name,
          avatarUrl: null,
          country: null,
          rank: 0,
          totalPoints: best.score,
          gamesPlayed: mine.length,
          playedAt: new Date(best.at).toISOString(),
        });
      }
    }
    entries.sort(compareHallOfFame);
    entries.forEach((e, i) => { e.rank = i + 1; });
    const me = entries.find((e) => e.userId === this.requireUser().UserId) ?? null;
    return {
      leaderboard: entries.slice((page - 1) * limit, page * limit),
      currentPlayer: me,
      totalPlayers: entries.length,
      page,
      limit,
    };
  }

  // ── Sesiones (reanudar) ──

  private sessions(): MockSession[] {
    const list = this.store.getJSON<MockSession[]>('sessions', []);
    return Array.isArray(list) ? list : [];
  }

  private saveSessions(list: MockSession[]): void {
    const now = this.now();
    // Las caducadas y cerradas ya no sirven: no se acumulan.
    this.store.setJSON('sessions', list.filter((s) => !s.closed && now - s.createdAt < SESSION_WINDOW_MS));
  }

  async createSession(json: string, gameType: FunticoGameType, eventId: string, saveSessionId: string): Promise<SavedSessionResponse> {
    const now = this.now();
    this.sessionCounter++;
    const session: MockSession = {
      Id: `mock-session-${now}-${this.sessionCounter}`,
      SessionId: eventId,
      SaveSessionId: saveSessionId,
      GameType: GAME_TYPE_VALUE[gameType],
      ReconnectTime: SESSION_WINDOW_MS / 1000,
      Data: json, // el SDK lo cifra; el simulado lo guarda en claro
      Hash: '',
      createdAt: now,
      closed: false,
    };
    const list = this.sessions();
    list.push(session);
    this.saveSessions(list);
    this.activeSessionId = session.Id;
    this.events = [];
    return this.publicSession(session, now);
  }

  holdSession(): () => void {
    const { activeSessionId: id, events } = this;
    return () => { this.activeSessionId = id; this.events = events; };
  }

  dropSession(): void {
    this.activeSessionId = null;
    this.events = [];
  }

  async updateSession(json: string): Promise<boolean> {
    const list = this.sessions();
    const s = list.find((x) => x.Id === this.activeSessionId);
    if (!s) throw new Error('No active client session found to update. Create or Reconnect first.');
    s.Data = json;
    this.saveSessions(list);
    return true;
  }

  async getUnfinishedSessions(): Promise<UnfinishedSessionsResponse> {
    const now = this.now();
    const live = this.sessions().filter((s) => !s.closed && now - s.createdAt < SESSION_WINDOW_MS);
    return { SavedSessions: live.map((s) => this.publicSession(s, now)) };
  }

  async reconnectSession(id: string): Promise<string> {
    const now = this.now();
    const s = this.sessions().find((x) => x.Id === id && !x.closed && now - x.createdAt < SESSION_WINDOW_MS);
    if (!s) throw new Error('Failed to reconnect to session');
    this.activeSessionId = s.Id;
    this.events = [];
    return s.Data;
  }

  closeSession(): void {
    const id = this.activeSessionId;
    this.activeSessionId = null;
    this.events = [];
    if (!id) return;
    const list = this.sessions();
    const s = list.find((x) => x.Id === id);
    if (s) s.closed = true;
    this.saveSessions(list);
  }

  private publicSession(s: MockSession, now: number): SavedSessionResponse {
    return {
      Id: s.Id,
      SessionId: s.SessionId,
      SaveSessionId: s.SaveSessionId,
      GameType: s.GameType,
      ReconnectTime: Math.max(0, Math.floor((s.createdAt + SESSION_WINDOW_MS - now) / 1000)),
      Data: s.Data,
      Hash: s.Hash,
    };
  }

  recordEvent(eventInfo: string): void {
    this.events.push(eventInfo);
  }

  getRecordedEvents(): string[] {
    return [...this.events];
  }

  // ── Campaña ──

  private progress(): Record<string, MockLevelProgress> {
    const p = this.store.getJSON<Record<string, MockLevelProgress>>('campaign', {});
    return p && typeof p === 'object' ? p : {};
  }

  private levelId(index: number): string {
    return `chapter_${index + 1}`;
  }

  private starRules(index: number): CampaignStarRules {
    return structuredClone(MOCK_LEVELS[index].StarRules);
  }

  async getCampaignAvailability(): Promise<CampaignAvailabilityViewModel> {
    return { IsAvailable: true, LevelCount: MOCK_LEVELS.length, MaxStars: MOCK_LEVELS.length * MAX_STARS_PER_LEVEL };
  }

  async getInventory(): Promise<OwnedItem[]> {
    if (this.floppies === 'fail') throw new BridgeFailure('network', 'mock inventory failure');
    if (this.floppies === 'slow') return new Promise(() => { /* no contesta nunca */ });
    return this.floppies ? [{ gameItemId: FLOPPY_GAME_ITEM_ID, count: this.floppies }] : [];
  }

  async getCommunityGoal(): Promise<CommunityView | null> {
    if (this.community === 'fail') throw new BridgeFailure('network', 'mock community failure');
    if (this.community !== 'open') return null;
    const given = this.store.getJSON<Record<string, number>>('community', {});
    const mine = Object.values(given).reduce((a, b) => a + b, 0);
    return { current: 1234 + mine, target: 5000, mine };
  }

  async contributeCommunity(chapter: number, clues: number): Promise<CommunityView | null> {
    if (!(await this.getCommunityGoal())) return null;
    const given = this.store.getJSON<Record<string, number>>('community', {});
    const first = given[String(chapter)] === undefined;
    if (first) this.store.setJSON('community', { ...given, [String(chapter)]: 1 + clues });
    const view = (await this.getCommunityGoal())!;
    return first ? { ...view, added: 1 + clues } : view;
  }

  // F12.9b: en simulado no hay servidor de expedientes y nadie lo llama (casesOn): el libro es solo local
  async getCases(): Promise<CasesView> { throw new BridgeFailure('rejected', 'cases: live only'); }
  async markCaseGated(_chapter: number): Promise<CasesView> { return this.getCases(); }
  async openCase(_chapter: number, _by: CaseVia): Promise<CasesView> { return this.getCases(); }
  async reserveCase(_chapter: number, _id: string): Promise<CaseTurn> { return this.getCases(); }
  async releaseCase(_chapter: number, _turn: string): Promise<CasesView> { return this.getCases(); }

  async getCampaignLevels(): Promise<CampaignLevelsViewModel> {
    const progress = this.progress();
    const levels: CampaignLevelViewModel[] = MOCK_LEVELS.map((lvl, i) => {
      const id = this.levelId(i);
      const done = progress[id];
      const unlocked = i === 0 || Boolean(progress[this.levelId(i - 1)]?.CompletedAt);
      const status = (done?.CompletedAt ? 2 : unlocked ? 1 : 0) as CampaignLevelStatus; // Completed/Unlocked/Locked
      return {
        Id: id,
        Order: i + 1,
        Name: lvl.Name,
        Description: lvl.Description ?? null,
        Status: status,
        BestStars: done?.BestStars ?? 0,
        BestMetrics: done?.BestMetrics ?? null,
        LevelConfigJson: unlocked ? JSON.stringify(lvl.LevelData) : null,
        StarRules: unlocked ? this.starRules(i) : null,
        MinDurationSeconds: 0, // el simulado no frena: los tests de Playwright juegan rápido
        ConfigVersion: 1,
        Rewards: structuredClone([...(this.rewards[i] ?? [])]),
        CompletedAt: done?.CompletedAt ?? null,
      };
    });
    return { IsAvailable: true, Levels: levels, ...this.summary(progress) };
  }

  private summary(progress: Record<string, MockLevelProgress>) {
    const values = Object.values(progress);
    return {
      TotalLevels: MOCK_LEVELS.length,
      CompletedLevels: values.filter((p) => p.CompletedAt).length,
      TotalStarsEarned: values.reduce((n, p) => n + (p.BestStars || 0), 0),
      MaxStars: MOCK_LEVELS.length * MAX_STARS_PER_LEVEL,
    };
  }

  async startCampaignLevel(levelId: string): Promise<CampaignAttemptData> {
    const levels = await this.getCampaignLevels();
    const level = levels.Levels.find((l) => l.Id === levelId);
    if (!level) throw new MockCampaignError('LevelNotFound', `Campaign level ${levelId} not found`);
    if (level.Status === (0 as CampaignLevelStatus)) throw new MockCampaignError('LevelLocked', `Campaign level ${levelId} is locked`);
    this.sessionCounter++;
    const attempt: CampaignAttemptData = {
      AttemptId: `mock-attempt-${this.now()}-${this.sessionCounter}`,
      LevelId: levelId,
      ConfigVersion: level.ConfigVersion,
      StartedAt: new Date(this.now()).toISOString(),
    };
    this.store.setJSON('campaign_attempt', attempt);
    return attempt;
  }

  getActiveCampaignAttempt(): CampaignAttemptData | null {
    return this.store.getJSON<CampaignAttemptData | null>('campaign_attempt', null);
  }

  async completeCampaignLevel(metrics: CampaignMetrics, attempt?: CampaignAttemptData): Promise<CampaignCompletionResult> {
    const tracked = this.getActiveCampaignAttempt();
    const active = attempt ?? tracked;
    if (!active) throw new MockCampaignError('NoActiveAttempt', 'No active campaign attempt to complete.');
    const entries = Object.entries(metrics ?? {});
    if (entries.length < 1 || entries.length > 32) {
      throw new MockCampaignError('InvalidMetrics', `Campaign metrics must carry 1-32 entries; got ${entries.length}`);
    }
    const m: Record<string, number> = {};
    for (const [name, value] of entries) {
      if (name.length < 1 || name.length > 64) throw new MockCampaignError('InvalidMetrics', `Campaign metric name "${name}" must be 1-64 characters`);
      if (typeof value === 'boolean') m[name] = value ? 1 : 0;
      else if (typeof value === 'number' && Number.isFinite(value)) m[name] = value;
      else throw new MockCampaignError('InvalidMetrics', `Campaign metric "${name}" must be a finite number or a boolean`);
    }
    const index = MOCK_LEVELS.findIndex((_, i) => this.levelId(i) === active.LevelId);
    if (index < 0) throw new MockCampaignError('AttemptNotFound', 'Campaign attempt not found');

    // F3.4: Win y estrellas con las StarRules del nivel, evaluadas como el servidor (en live las da Funtico).
    const { isWin, stars } = evaluateRules(MOCK_LEVELS[index].StarRules, m);

    const progress = this.progress();
    const prev = progress[active.LevelId];
    const firstTime = isWin && !prev?.CompletedAt;
    const isNewBest = isWin && stars > (prev?.BestStars ?? 0);
    if (isWin) {
      progress[active.LevelId] = {
        BestStars: Math.max(stars, prev?.BestStars ?? 0),
        BestMetrics: isNewBest || !prev ? m : prev.BestMetrics,
        CompletedAt: prev?.CompletedAt ?? new Date(this.now()).toISOString(),
      };
      this.store.setJSON('campaign', progress);
    }
    if (tracked?.AttemptId === active.AttemptId) this.store.setJSON('campaign_attempt', null);
    this.events = [];
    const next = index + 1 < MOCK_LEVELS.length ? this.levelId(index + 1) : null;
    return {
      IsWin: isWin,
      Stars: stars,
      BestStars: progress[active.LevelId]?.BestStars ?? 0,
      IsNewBest: isNewBest,
      LevelCompletedFirstTime: firstTime,
      UnlockedLevelId: firstTime ? next : null,
      // §9: la lista entera del nivel, solo en la primera victoria; pagado = hay algo ganado con las mejores estrellas
      Rewards: firstTime ? structuredClone([...(this.rewards[index] ?? [])]) : [],
      RewardsGranted: isWin && (this.rewards[index] ?? []).some((r) => r.RequiredStars <= (progress[active.LevelId]?.BestStars ?? 0)),
      ...this.summary(progress),
    };
  }

  getCampaignLevelConfig(level: CampaignLevelViewModel): unknown {
    if (level.LevelConfigJson === null) throw new Error(`Campaign level "${level.Name}" has no config to parse - it is still locked.`);
    return JSON.parse(level.LevelConfigJson);
  }

  abandonCampaignAttempt(): void {
    this.store.setJSON('campaign_attempt', null);
  }
}

// ───────────────────────────── Live ─────────────────────────────

export interface LivePlatformOptions {
  sdkLoader: SdkLoader;
  token: string;
  env: FunticoEnv;
  apiBaseUrl: string;
  publicGameKey: string;
  fetch?: FetchLike;
}

type SdkInstance = FunticoSdkModule['FunticoSDK']['Instance'];
/** Campos privados del SDK que dicen cuál es la sesión activa (F12.6b; un test los compara con el SDK vendorizado). */
interface SdkSession {
  activeClientSessionDbId: string | null;
  activeClientSessionId: string | null;
  currentClientSessionId: string | null;
  currentClientSessionEvents: string[];
}

/** Adaptador fino sobre `FunticoSDK.Instance`: casi un pase directo. */
export class LivePlatform implements FunticoPlatform {
  readonly mode = 'live' as const;
  private readonly options: LivePlatformOptions;
  private mod: FunticoSdkModule | null = null;
  private sdk: SdkInstance | null = null;
  /** Salas cuya reserva rechazó Funtico y aún no se ha podido preguntar si aquella cobró. */
  private readonly rejectedQuotes = new Map<string, BridgeFailure>();

  constructor(options: LivePlatformOptions) {
    this.options = options;
  }

  async init(): Promise<void> {
    let mod: FunticoSdkModule;
    try {
      mod = await this.options.sdkLoader();
    } catch (e) {
      throw new BridgeFailure('sdk_load', `Funtico SDK could not be loaded: ${messageOf(e)}`);
    }
    const sdk = mod.FunticoSDK.Instance;
    await sdk.Initialize({
      env: this.options.env === 'prod' ? mod.FunticoEnvironment.PROD : mod.FunticoEnvironment.STAGING,
      publicGameKey: this.options.publicGameKey,
      privateGameKey: FUNTICO_PLACEHOLDER,
      userToken: this.options.token,
      apiBaseUrl: this.options.apiBaseUrl,
    });
    this.mod = mod;
    this.sdk = sdk;
  }

  private s(): SdkInstance {
    if (!this.sdk) throw new BridgeFailure('not_initialized', 'Funtico bridge is not initialized. Call init() first.');
    return this.sdk;
  }

  private m(): FunticoSdkModule {
    if (!this.mod) throw new BridgeFailure('not_initialized', 'Funtico bridge is not initialized. Call init() first.');
    return this.mod;
  }

  async getUser(useCache = true): Promise<FunticoUser> {
    const u = await this.s().GetUserData(useCache);
    return { UserId: u.UserId, PlatformId: u.PlatformId, Name: u.Name, AvatarUrl: null };
  }

  async completePractice(score: number, options: PracticeOptions = {}): Promise<boolean> {
    const sdk = this.s();
    const sdkOptions: CompletePracticeOptions = {};
    if (options.collected) sdkOptions.collected = options.collected;
    if (options.gameEvents) sdkOptions.gameEvents = options.gameEvents;
    // El SDK no deja elegir el RunId: reutiliza su id interno (`practiceRunId`) si ya hay uno. Se fija al del servidor.
    if (options.runId) (sdk as unknown as { practiceRunId: string | null }).practiceRunId = options.runId;
    return sdk.CompletePractice(score, sdkOptions);
  }

  /**
   * F2.2: `POST <apiBaseUrl>/run/start` con el token de juego del SDK (el mismo `Authorization` que usa el SDK con el
   * relay). Cuerpo `{}`. Respuesta 200 = `TriageRunTicket`; si no, `rejected` con `status`/`serverCode`.
   */
  async startTriageRun(): Promise<TriageRunTicket> {
    const body = await this.relay('POST', '/run/start', '{}');
    if (!isTicket(body)) throw new BridgeFailure('rejected', 'run/start: malformed response', 200);
    return body;
  }

  /** F12.11: apagado en el servidor (404) o caído → lanza, y la escena no enseña nada. */
  async getCommunityGoal(): Promise<CommunityView | null> {
    return parseCommunity(await this.relay('GET', '/community/goal'));
  }

  async contributeCommunity(chapter: number, clues: number): Promise<CommunityView | null> {
    return parseCommunity(await this.relay('POST', '/community/contribute', JSON.stringify({ chapter, clues })));
  }

  /** F12.9b: apagado en el servidor (404), rechazado o caído → lanza, y manda el libro local. */
  async getCases(): Promise<CasesView> {
    return casesOrFail(await this.relay('GET', '/cases'));
  }

  async markCaseGated(chapter: number): Promise<CasesView> {
    return casesOrFail(await this.relay('POST', '/cases/needs', JSON.stringify({ chapter })));
  }

  async openCase(chapter: number, by: CaseVia): Promise<CasesView> {
    return casesOrFail(await this.relay('POST', '/cases/open', JSON.stringify({ chapter, by })));
  }

  async reserveCase(chapter: number, id: string): Promise<CaseTurn> {
    const turn = parseTurn(await this.relay('POST', '/cases/reserve', JSON.stringify({ chapter, id })), chapter);
    if (!turn) throw new BridgeFailure('rejected', 'cases/reserve: malformed response', 200);
    return turn;
  }

  async releaseCase(chapter: number, turn: string): Promise<CasesView> {
    return casesOrFail(await this.relay('POST', '/cases/release', JSON.stringify({ chapter, turn })));
  }

  /** F9.2: 404 = el save-server no tiene la semilla diaria encendida → null (sin error). */
  async getDailyStatus(): Promise<DailyStatus | null> {
    try {
      const b = await this.relay('GET', '/daily/status') as Partial<DailyStatus> | null;
      return b && b.enabled === true && typeof b.day === 'string' ? b as DailyStatus : null;
    } catch (e) {
      if (e instanceof BridgeFailure && e.status === 404) return null;
      throw e;
    }
  }

  async startDailyRun(): Promise<TriageRunTicket> {
    const body = await this.relay('POST', '/run/start', '{"mode":"daily"}');
    if (!isTicket(body) || body.mode !== 'daily') throw new BridgeFailure('rejected', 'run/start daily: malformed response', 200);
    return body;
  }

  async submitDaily(runId: string, gameEvents: string[]): Promise<DailyResult> {
    const body = await this.relay('POST', '/daily/submit', JSON.stringify({ runId, events: gameEvents })) as DailyResult | null;
    if (!body || !Number.isFinite(body.score) || !Number.isFinite(body.rank)) throw new BridgeFailure('rejected', 'daily/submit: malformed response', 200);
    return body;
  }

  async getDailyRanking(): Promise<DailyRanking> {
    const body = await this.relay('GET', '/daily/ranking') as DailyRanking | null;
    if (!body || !Array.isArray(body.top)) throw new BridgeFailure('rejected', 'daily/ranking: malformed response', 200);
    return body;
  }

  async getWeeklyRanking(): Promise<WeeklyRanking> {
    const body = await this.relay('GET', '/daily/weekly') as WeeklyRanking | null;
    if (!body || !Array.isArray(body.top) || typeof body.weekStart !== 'string') throw new BridgeFailure('rejected', 'daily/weekly: malformed response', 200);
    return body;
  }

  /** F9.4: 404 en create = duelos apagados en el save-server (BridgeFailure con status 404). */
  async createDuel(): Promise<DuelCreated> {
    const body = await this.relay('POST', '/duel/create') as DuelCreated | null;
    if (!body || typeof body.duelId !== 'string' || !DUEL_ID_RE.test(body.duelId)) throw new BridgeFailure('rejected', 'duel/create: malformed response', 200);
    return body;
  }

  async getDuel(duelId: string): Promise<DuelState> {
    if (!DUEL_ID_RE.test(duelId)) throw new BridgeFailure('invalid', 'bad duel id');
    const body = await this.relay('GET', `/duel/${duelId}`) as DuelState | null;
    if (!body || body.duelId !== duelId || typeof body.status !== 'string') throw new BridgeFailure('rejected', 'duel: malformed response', 200);
    return body;
  }

  async startDuelRun(duelId: string): Promise<TriageRunTicket> {
    if (!DUEL_ID_RE.test(duelId)) throw new BridgeFailure('invalid', 'bad duel id');
    const body = await this.relay('POST', `/duel/${duelId}/start`);
    if (!isTicket(body) || body.mode !== 'duel') throw new BridgeFailure('rejected', 'duel/start: malformed response', 200);
    return body;
  }

  async submitDuel(duelId: string, runId: string, gameEvents: string[]): Promise<DuelState> {
    if (!DUEL_ID_RE.test(duelId)) throw new BridgeFailure('invalid', 'bad duel id');
    const body = await this.relay('POST', `/duel/${duelId}/submit`, JSON.stringify({ runId, events: gameEvents })) as (DuelState & { score?: number }) | null;
    if (!body || typeof body.status !== 'string') throw new BridgeFailure('rejected', 'duel/submit: malformed response', 200);
    return { ...body, duelId };
  }

  // ── F12.6a: salas. Las rutas /Rooms/* las llama el SDK y pasan por el relay, que es quien apunta la entrada. ──

  async getRoomsEnabled(): Promise<boolean> {
    try {
      const b = await this.relay('GET', '/rooms/status') as { enabled?: unknown; size?: unknown } | null;
      return b?.enabled === true && b.size === ROOM_SIZE;
    } catch (e) {
      if (e instanceof BridgeFailure && e.status === 404) return false;
      throw e;
    }
  }

  /** `CanAffordFromCache` del SDK (portal § Rooms), sobre el saldo que pidió al arrancar; sin él, null (diría que no). */
  async canAffordRoom(entryFee: number): Promise<boolean | null> {
    const sdk = this.s();
    const balance = sdk.GetCachedBalance();
    if (!balance || !Number.isFinite(balance.Diamonds)) return null;
    return sdk.CanAffordFromCache(this.m().EntryFeeType.Tico, entryFee);
  }

  async listRooms(limit = 20): Promise<RoomInfo[]> {
    const sdk = this.s();
    const all = await sdk.GetRooms(0, limit);
    // el SDK pinta como gratis las salas que cobran un objeto: el tipo de entrada solo está en la respuesta cruda que guarda
    const raw = (sdk as unknown as { lastRoomsResponse: { id: string; ticket?: { type?: number | null; currency_amount?: number | null } }[] | null }).lastRoomsResponse;
    const currencyOf = (id: string): RoomCurrency | null => {
      const ticket = raw?.find((r) => r.id === id)?.ticket;
      if (!ticket) return null;
      const type = ticket.type ?? 0;
      return type === 0 || (type === 1 && typeof ticket.currency_amount === 'number') ? type as RoomCurrency : null;
    };
    const rooms = all.filter((x) => x.RoomSize === ROOM_SIZE && x.HasPassword !== true && ROOM_ID_RE.test(x.Guid) && currencyOf(x.Guid) !== null);
    return Promise.all(rooms.map(async (x): Promise<RoomInfo> => {
      let prizes: RoomPrizePlace[] | null = null;
      try {
        const pool = await sdk.GetPrizePoolDistribution(x.Guid);
        // el SDK da el premio como múltiplo de la entrada (RewardFeeRatio = premio / entrada)
        prizes = pool.PrizePlaces.map((p) => ({ place: p.Place, amount: p.RewardFeeRatio > 0 ? Math.round(p.RewardFeeRatio * x.EntryFee) : null, prizes: p.Prizes ?? [] }));
      } catch { /* sin reparto: la sala se enseña igual */ }
      return {
        id: x.Guid, name: x.Name, tier: x.Tier as RoomTierId, size: ROOM_SIZE, entryFee: x.EntryFee, currency: currencyOf(x.Guid) as RoomCurrency, isFree: x.IsFree, prizePool: x.TotalPrize,
        prizes, prePaid: x.IsPrePaid, canUseVoucher: x.UserCanJoinWithVoucher,
      };
    }));
  }

  async joinRoom(roomId: string, confirmation: RoomEntryConfirmation): Promise<RoomSession> {
    // Los dos pasos de `JoinRoom` del SDK, hechos aquí: el SDK no deja mandar lo que confirmó el jugador y se come el motivo
    // del fallo del segundo. Las comprobaciones (precio, vale, sala, entrada repetida) son del relay, justo antes de cobrar.
    // `rejected` sobrevive a que falle la segunda pregunta: al reintentar, otra reserva sigue necesitando otro sí.
    for (;;) {
      const rejected = this.rejectedQuotes.get(roomId);
      const joined = await this.relay('POST', `/Rooms/join-room?idempotencyKey=${uuid()}&getLobbyQuote=true`, JSON.stringify({
        tournamentId: roomId, communityId: null, password: '', UseVoucher: confirmation.useVoucher === true,
        EntryFee: confirmation.entryFee, Currency: confirmation.currency,
      })).catch((e: unknown) => {
        // no se cobró y el jugador va a confirmar otra vez: ese es el sí que faltaba
        if (e instanceof BridgeFailure && e.serverCode === 'fee_changed') this.rejectedQuotes.delete(roomId);
        throw e;
      }) as { game_session_id_or_match_id?: string | null; lobby_quote?: { id?: string } | null } | null;
      const existing = joined?.game_session_id_or_match_id?.trim();
      const quote = joined?.lobby_quote?.id;
      if (!existing && !quote) throw new BridgeFailure('rejected', 'join-room: malformed response', 200);
      this.rejectedQuotes.delete(roomId);
      if (existing) return { roomId, sessionId: existing };
      if (rejected) throw rejected; // no consta el cobro: pagar con otra reserva necesita otro sí del jugador
      try {
        const started = await this.relay('POST', `/Rooms/start-room-sp?eventId=${roomId}&sessionOrMatchId=${encodeURIComponent(quote as string)}&isLobby=true`, '') as { id?: string } | null;
        if (!started?.id) throw new BridgeFailure('network', 'start-room-sp: malformed response', 200);
        return { roomId, sessionId: started.id };
      } catch (e) {
        // la reserva de un intento anterior ya no vale: se pregunta otra vez, sin cobrar (si aquel cobró, da su sesión)
        if (!(e instanceof BridgeFailure) || e.serverCode !== 'room_quote_rejected') throw e;
        this.rejectedQuotes.set(roomId, e);
      }
    }
  }

  async getRoomState(roomId: string): Promise<RoomState> {
    const body = await this.relay('GET', `/room/${roomId}`) as RoomState | null;
    if (!body || typeof body.joined !== 'boolean' || typeof body.submitted !== 'boolean') throw new BridgeFailure('rejected', 'room: malformed response', 200);
    return body;
  }

  async startRoom(roomId: string): Promise<TriageRunTicket> {
    const body = await this.relay('POST', `/room/${roomId}/start`);
    if (!isTicket(body) || body.mode !== 'room' || !Number.isFinite(body.startedAt)) throw new BridgeFailure('rejected', 'room/start: malformed response', 200);
    return body;
  }

  private async roomSession(roomId: string): Promise<string> {
    const { sessionId } = await this.getRoomState(roomId);
    if (!sessionId) throw new BridgeFailure('rejected', 'room_not_joined', 403, 'room_not_joined');
    return sessionId;
  }

  async submitRoom(roomId: string, score: number, gameEvents: string[]): Promise<RoomSubmitResult> {
    const sdk = this.s();
    const sessionId = await this.roomSession(roomId);
    // sin red: la caché del SDK caduca a los 30 s y el relay no usa este UserId (pone el del token)
    const UserId = sdk.GetCachedUserData()?.UserId ?? 0;
    let body: Partial<RoomSubmitResult> | null;
    try {
      body = await sdk.EndRoomSP(roomId, sessionId, score, UserId, undefined, gameEvents) as Partial<RoomSubmitResult> | null;
    } catch (e) {
      // el SDK aplana el estado HTTP: se separa lo que se puede repetir (la partida está guardada) de lo que no
      const text = messageOf(e);
      const code = serverCodeOf(text);
      if (code && ROOM_RETRYABLE.has(code)) throw new BridgeFailure('network', `room submit: ${code}`, undefined, code);
      // el save-server siempre da un motivo en sus 4xx: sin él contestó otro (nginx con el servidor caído) o fue un 5xx suyo
      const reason = /"error"\s*:\s*"([^"]*)"/.exec(text)?.[1];
      if (!reason || RELAY_5XX.has(reason)) throw new BridgeFailure('network', `room submit: ${reason ?? 'no answer from the server'}`);
      throw e;
    }
    const unknown = body?.score === null && body.alreadySent === true;
    if (!body || (!unknown && !Number.isFinite(body.score))) throw new BridgeFailure('rejected', 'end-room-sp: malformed response', 200);
    return { score: body.score as number | null, alreadySent: body.alreadySent === true };
  }

  async getRoomLeaderboard(roomId: string): Promise<RoomLeaderboardViewModel> {
    return this.s().GetLeaderboard(roomId, await this.roomSession(roomId));
  }

  /**
   * Rutas propias del save-server (`<apiBaseUrl><path>`) con el token de juego del SDK (el mismo `Authorization` que
   * usa el SDK con el relay). 2xx → cuerpo JSON; si no, `rejected` (o `network` si ≥ 500) con `status`/`serverCode`.
   */
  private async relay(method: 'GET' | 'POST', path: string, bodyText?: string): Promise<unknown> {
    const sdk = this.s();
    const jwt = sdk.getUserToken();
    if (!jwt) throw new BridgeFailure('not_initialized', 'Funtico session token missing. Call init() first.');
    const doFetch = this.options.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!doFetch) throw new BridgeFailure('network', 'fetch is not available');
    const name = path.slice(1).split('?')[0];
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await doFetch(`${this.options.apiBaseUrl}${path}`, method === 'POST'
        ? { method, headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: bodyText ?? '{}' }
        : { method, headers: { Authorization: `Bearer ${jwt}` } });
    } catch (e) {
      throw new BridgeFailure('network', `${name} failed: ${messageOf(e)}`);
    }
    let text = '';
    try { text = await res.text(); } catch { /* cuerpo ilegible: abajo */ }
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* abajo */ }
    if (!res.ok) {
      const code = serverCodeOf(text) ?? undefined;
      throw new BridgeFailure(res.status >= 500 ? 'network' : 'rejected', `${name} ${res.status}${code ? `: ${code}` : ''}`, res.status, code);
    }
    return body;
  }

  async getHallOfFame(query: HallOfFameQuery = {}): Promise<HallOfFameResponse> {
    const mod = this.m();
    const period = query.period === 'global' ? mod.HallOfFamePeriodMode.Global : mod.HallOfFamePeriodMode.Monthly;
    const F = mod.HallOfFameGameModeFilter;
    const gm = query.gameMode ?? 'practice';
    const filter = gm === 'all' ? F.All : gm === 'rooms' ? F.Rooms : gm === 'special' ? F.SpecialTournament : F.Practice;
    return this.s().GetHallOfFame(period, query.page ?? 1, query.limit ?? 10, filter);
  }

  async createSession(json: string, gameType: FunticoGameType, eventId: string, saveSessionId: string): Promise<SavedSessionResponse> {
    return this.s().CreateSession_Client(json, this.m().GameTypeEnum[gameType], eventId, saveSessionId);
  }

  holdSession(): () => void {
    const sdk = this.s() as unknown as SdkSession;
    const held: SdkSession = {
      activeClientSessionDbId: sdk.activeClientSessionDbId,
      activeClientSessionId: sdk.activeClientSessionId,
      currentClientSessionId: sdk.currentClientSessionId,
      currentClientSessionEvents: sdk.currentClientSessionEvents,
    };
    return () => { Object.assign(sdk, held); };
  }

  dropSession(): void {
    this.s().CloseCurrentSession_Client();
  }

  async updateSession(json: string): Promise<boolean> {
    return this.s().UpdateSession_Client(json);
  }

  async getUnfinishedSessions(): Promise<UnfinishedSessionsResponse> {
    return this.s().UserHasUnfinishedSession_Client();
  }

  async reconnectSession(id: string): Promise<string> {
    return this.s().ReconnectToUnfinishedSession_Client(id);
  }

  closeSession(): void {
    this.s().CloseCurrentSession_Client();
  }

  recordEvent(eventInfo: string): void {
    this.s().RecordEvent_Client(eventInfo);
  }

  getRecordedEvents(): string[] {
    return this.s().GetCurrentSessionEvents_Client();
  }

  async getCampaignAvailability(useCache = true): Promise<CampaignAvailabilityViewModel> {
    return this.s().GetCampaignAvailability(useCache);
  }

  async getInventory(): Promise<OwnedItem[]> {
    const inv = await this.s().GetInventory(false);
    return inv.Items.filter((i) => i.IsGameItem).map((i) => ({ gameItemId: i.GameItemId, count: i.Count }));
  }

  async getCampaignLevels(useCache = true): Promise<CampaignLevelsViewModel> {
    return this.s().GetCampaignLevels(useCache);
  }

  async startCampaignLevel(levelId: string): Promise<CampaignAttemptData> {
    return this.s().StartCampaignLevel(levelId);
  }

  getActiveCampaignAttempt(): CampaignAttemptData | null {
    return this.s().GetActiveCampaignAttempt();
  }

  async completeCampaignLevel(metrics: CampaignMetrics, attempt?: CampaignAttemptData): Promise<CampaignCompletionResult> {
    return this.s().CompleteCampaignLevel(metrics, attempt);
  }

  getCampaignLevelConfig(level: CampaignLevelViewModel): unknown {
    return this.s().GetCampaignLevelConfig(level);
  }

  abandonCampaignAttempt(): void {
    this.s().AbandonCampaignAttempt();
  }
}

// ───────────────────────────── Puente ─────────────────────────────

/** Error con código ya decidido (lo lanzan las plataformas; el puente lo traduce tal cual). */
class BridgeFailure extends Error {
  readonly code: FunticoErrorCode;
  readonly status?: number;
  readonly serverCode?: string;
  constructor(code: FunticoErrorCode, message: string, status?: number, serverCode?: string) {
    super(message);
    this.name = 'BridgeFailure';
    this.code = code;
    if (status !== undefined) this.status = status;
    if (serverCode !== undefined) this.serverCode = serverCode;
  }
}

function casesOrFail(body: unknown): CasesView {
  const view = parseCases(body);
  if (!view) throw new BridgeFailure('rejected', 'cases: malformed response', 200);
  return view;
}

/** F12.6a: fallos de `submitRoom` que se arreglan repitiendo la llamada. */
const ROOM_RETRYABLE: ReadonlySet<string> = new Set(['funtico_unavailable', 'storage_unavailable', 'room_submit_in_progress', 'triage_unconfigured']);
/** F12.6a: textos de los 5xx del relay que no son un código. */
const RELAY_5XX: ReadonlySet<string> = new Set(['Upstream unavailable', 'Internal error', 'Validation failed', 'Funtico relay not configured']);

/** UUID v4; `crypto.randomUUID` no existe fuera de https. */
function uuid(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return Array.from(b, (x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
}

/** Código `{"error":"<código>"}` del save-server dentro de un texto (cuerpo o mensaje de error del SDK). */
export function serverCodeOf(text: string): string | null {
  const m = /"error"\s*:\s*"([A-Za-z0-9_]{1,64})"/.exec(text);
  return m ? m[1] : null;
}

function isTicket(b: unknown): b is TriageRunTicket {
  const o = b as Record<string, unknown> | null;
  return !!o && typeof o === 'object' &&
    typeof o.runId === 'string' && /^[0-9a-f]{32}$/.test(o.runId) &&
    typeof o.seed === 'string' && /^[0-9a-f]{64}$/.test(o.seed) &&
    typeof o.catalog === 'string' && typeof o.catalogHash === 'string' &&
    Number.isFinite(o.serverTime) && Number.isFinite(o.v) && Number.isFinite(o.durationS) && Number.isFinite(o.expiresAt);
}

function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : 'unknown error';
}

function toError(e: unknown, token: string): FunticoError {
  let message = messageOf(e);
  if (token) message = message.split(token).join('[token]'); // el token nunca sale en un mensaje
  if (e instanceof BridgeFailure) {
    const out: FunticoError = { code: e.code, message };
    if (e.status !== undefined) out.status = e.status;
    if (e.serverCode !== undefined) out.serverCode = e.serverCode;
    return out;
  }
  const err = e as { name?: unknown; Code?: unknown } | null;
  if (err && err.name === 'CampaignError') {
    return { code: 'campaign', message, campaignCode: typeof err.Code === 'string' ? err.Code : 'Unknown' };
  }
  if (e instanceof TypeError) return { code: 'network', message }; // fetch: «Failed to fetch» y similares
  const serverCode = serverCodeOf(message); // «Failed to complete practice: {"error":"run_closed"}»
  return serverCode ? { code: 'rejected', message, serverCode } : { code: 'rejected', message };
}

function validScore(score: number): boolean {
  return typeof score === 'number' && Number.isFinite(score) &&
    Math.trunc(score) >= -2147483648 && Math.trunc(score) <= 2147483647;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // iframe sin permiso: tocar localStorage lanza
  }
}

function defaultSearch(): string {
  try {
    return typeof location !== 'undefined' ? location.search : '';
  } catch {
    return '';
  }
}

function defaultOrigin(): string {
  try {
    return typeof location !== 'undefined' ? location.origin : '';
  } catch {
    return '';
  }
}

/** Envuelve una plataforma: nada lanza hacia la escena. */
export function wrapPlatform(platform: FunticoPlatform, token = ''): FunticoBridge {
  let initPromise: Promise<FunticoResult<FunticoMode>> | null = null;
  let ready = false;
  /** F12.6a: entradas a medias por sala: un doble toque no puede pagar dos veces. */
  const joins = new Map<string, Promise<FunticoResult<RoomSession>>>();

  const notReady = (): FunticoResult<never> => ({
    ok: false,
    error: { code: 'not_initialized', message: 'Funtico bridge is not initialized. Call init() first.' },
  });

  async function call<T>(fn: () => Promise<T>): Promise<FunticoResult<T>> {
    if (!ready) return notReady();
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return { ok: false, error: toError(e, token) };
    }
  }

  /**
   * F12.6b: abrir o crear una sesión la deja como la activa cuando RESPONDE, no cuando se pide. En fila, y cada turno con
   * tope: una petición colgada no bloquea la siguiente (ni se cancela ni se repite). Si responde cuando ya se ha pedido
   * otra, se repone la activa que hubiera (la de la otra, o ninguna) y a quien la pidió le llega un fallo.
   */
  let turn: Promise<void> = Promise.resolve();
  let asked = 0;
  let restore: (() => void) | null = null;
  function inOrder<T>(fn: () => Promise<T>): Promise<T> {
    const before = turn;
    let release!: () => void;
    turn = new Promise<void>((r) => { release = r; });
    return before.then(async () => {
      const mine = ++asked;
      restore = null;
      const cap = setTimeout(release, SESSION_TURN_MS);
      try {
        const value = await fn();
        if (mine !== asked) {
          if (restore) (restore as () => void)();
          else platform.dropSession();
          throw new BridgeFailure('rejected', 'session request superseded');
        }
        restore = platform.holdSession();
        return value;
      } finally {
        clearTimeout(cap);
        release();
      }
    });
  }

  function roomCall<T>(roomId: string, fn: () => Promise<T>): Promise<FunticoResult<T>> {
    return call(() => {
      if (typeof roomId !== 'string' || !ROOM_ID_RE.test(roomId)) throw new BridgeFailure('invalid', 'bad room id');
      return fn();
    });
  }

  function quiet<T>(fn: () => T, fallback: T): T {
    if (!ready) return fallback;
    try {
      return fn();
    } catch {
      return fallback;
    }
  }

  return {
    mode: platform.mode,
    init() {
      if (!initPromise) {
        initPromise = platform.init().then(
          (): FunticoResult<FunticoMode> => { ready = true; return { ok: true, value: platform.mode }; },
          (e): FunticoResult<FunticoMode> => { initPromise = null; return { ok: false, error: toError(e, token) }; },
        );
      }
      return initPromise;
    },
    getUser: (useCache) => call(() => platform.getUser(useCache)),
    completePractice: (score, options) => {
      if (!validScore(score)) {
        const invalid: FunticoResult<boolean> = {
          ok: false,
          error: { code: 'invalid', message: `score must be a finite number that fits a 32-bit integer, got ${score}` },
        };
        return Promise.resolve(invalid);
      }
      return call(() => platform.completePractice(score, options));
    },
    startTriageRun: () => call(() => platform.startTriageRun()),
    getDailyStatus: () => call(() => platform.getDailyStatus()),
    startDailyRun: () => call(() => platform.startDailyRun()),
    submitDaily: (runId, gameEvents) => call(() => platform.submitDaily(runId, gameEvents)),
    getDailyRanking: () => call(() => platform.getDailyRanking()),
    getWeeklyRanking: () => call(() => platform.getWeeklyRanking()),
    createDuel: () => call(() => platform.createDuel()),
    getDuel: (duelId) => call(() => platform.getDuel(duelId)),
    startDuelRun: (duelId) => call(() => platform.startDuelRun(duelId)),
    submitDuel: (duelId, runId, gameEvents) => call(() => platform.submitDuel(duelId, runId, gameEvents)),
    getRoomsEnabled: () => call(() => platform.getRoomsEnabled()),
    listRooms: (limit) => call(() => platform.listRooms(limit)),
    canAffordRoom: (entryFee) => call(() => platform.canAffordRoom(entryFee)),
    joinRoom: (roomId, confirmation) => {
      const key = String(roomId).toLowerCase();
      const pending = joins.get(key);
      if (pending) return pending;
      const p = roomCall(roomId, async () => {
        // los tipos no bastan: nadie paga por una llamada sin confirmar
        const c = confirmation as Partial<RoomEntryConfirmation> | undefined;
        if (c?.confirmed !== true || typeof c.entryFee !== 'number' || !Number.isFinite(c.entryFee) || (c.currency !== 0 && c.currency !== 1)) {
          throw new BridgeFailure('invalid', 'joinRoom needs the player\'s explicit confirmation of the entry fee', undefined, 'not_confirmed');
        }
        return platform.joinRoom(roomId, confirmation);
      }).finally(() => joins.delete(key));
      joins.set(key, p);
      return p;
    },
    getRoomState: (roomId) => roomCall(roomId, () => platform.getRoomState(roomId)),
    startRoom: (roomId) => roomCall(roomId, () => platform.startRoom(roomId)),
    submitRoom: (roomId, score, gameEvents) => roomCall(roomId, async () => {
      if (!validScore(score)) throw new BridgeFailure('invalid', `score must be a finite number that fits a 32-bit integer, got ${score}`);
      return platform.submitRoom(roomId, score, gameEvents);
    }),
    getRoomLeaderboard: (roomId) => roomCall(roomId, () => platform.getRoomLeaderboard(roomId)),
    getHallOfFame: (query) => call(() => platform.getHallOfFame(query)),
    createSession: (json, gameType, eventId, saveSessionId) => call(() => inOrder(() => platform.createSession(json, gameType, eventId, saveSessionId))),
    updateSession: (json) => call(() => platform.updateSession(json)),
    getUnfinishedSessions: () => call(() => platform.getUnfinishedSessions()),
    reconnectSession: (id) => call(() => inOrder(() => platform.reconnectSession(id))),
    getSession: () => call(async () => {
      const { SavedSessions } = await platform.getUnfinishedSessions();
      const session = SavedSessions?.[0];
      if (!session) return null;
      return { session, json: await inOrder(() => platform.reconnectSession(session.Id)) };
    }),
    closeSession: () => quiet(() => { restore = null; platform.closeSession(); }, undefined),
    recordEvent: (eventInfo) => quiet(() => platform.recordEvent(eventInfo), undefined),
    getRecordedEvents: () => quiet(() => platform.getRecordedEvents(), []),
    getCampaignAvailability: (useCache) => call(() => platform.getCampaignAvailability(useCache)),
    getCampaignLevels: (useCache) => call(() => platform.getCampaignLevels(useCache)),
    getInventory: () => call(() => platform.getInventory()),
    getCommunityGoal: () => call(() => platform.getCommunityGoal()),
    contributeCommunity: (chapter, clues) => call(() => platform.contributeCommunity(chapter, clues)),
    getCases: () => call(() => platform.getCases()),
    markCaseGated: (chapter) => call(() => platform.markCaseGated(chapter)),
    openCase: (chapter, by) => call(() => platform.openCase(chapter, by)),
    reserveCase: (chapter, id) => call(() => platform.reserveCase(chapter, id)),
    releaseCase: (chapter, turn) => call(() => platform.releaseCase(chapter, turn)),
    startCampaignLevel: (levelId) => call(() => platform.startCampaignLevel(levelId)),
    getActiveCampaignAttempt: () => quiet(() => platform.getActiveCampaignAttempt(), null),
    completeCampaignLevel: (metrics, attempt) => call(() => platform.completeCampaignLevel(metrics, attempt)),
    getCampaignLevelConfig: (level) => {
      if (!ready) return notReady();
      try {
        return { ok: true, value: platform.getCampaignLevelConfig(level) };
      } catch (e) {
        return { ok: false, error: toError(e, token) };
      }
    },
    abandonCampaignAttempt: () => quiet(() => platform.abandonCampaignAttempt(), undefined),
  };
}

/** Elige el modo por la URL y monta el puente. Síncrono; la carga del SDK (solo live) ocurre en `init()`. */
export function createBridge(options: CreateBridgeOptions = {}): FunticoBridge {
  const search = options.search ?? defaultSearch();
  const mode = resolveMode(search);
  if (mode === 'mock') {
    const storage = options.storage === undefined ? defaultStorage() : options.storage;
    const rewards = wantsQaRewards(search) ? QA_MOCK_REWARDS : undefined;
    return wrapPlatform(new MockPlatform({ storage, now: options.now, random: options.random, rewards, floppies: qaFloppies(search), community: qaCommunity(search), user: mockUserFrom(search) }));
  }
  const token = (new URLSearchParams(search).get('token') ?? '').trim();
  const origin = options.origin ?? defaultOrigin();
  const live = new LivePlatform({
    sdkLoader: options.sdkLoader ?? (() => import('./sdk/FunticoPhaserSDK')),
    token,
    env: options.env ?? 'staging',
    apiBaseUrl: options.apiBaseUrl ?? `${origin}/save-api/funtico`,
    publicGameKey: options.publicGameKey ?? FUNTICO_PUBLIC_PLACEHOLDER,
    fetch: options.fetch,
  });
  return wrapPlatform(live, token);
}
