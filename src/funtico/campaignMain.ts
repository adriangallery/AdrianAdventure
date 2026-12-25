/**
 * F3.2a (plan FUNTICO_ADVENTURE): entrada de la página de un expediente (`funtico/campaign.html?chapter=N`, en la raíz de
 * dist-funtico; F3.1 era un banco de pruebas, ahora es parte del build desplegado). El juego entero con:
 *   - el usuario del puente (mock: el usuario de prueba) y su progreso; un expediente cerrado vuelve al mapa;
 *   - las partidas guardadas en claves propias (`adrian_adventure_funtico_campaign_<userId>_ch<N>_…`, gancho neutro
 *     `setSaveStorage`); nunca `adrian_adventure_save`;
 *   - el recolector de métricas (F3.1) y su copia periódica en `…_ch<N>_metrics` (para F3.3);
 *   - CampaignEntryScene en lugar de MenuScene (se entra directo al capítulo) y, al cerrar el capítulo, el juego en
 *     pausa y CampaignResultScene encima;
 *   - F3.2b: el perfil de layout apilado (`STACKED_PORTRAIT_LAYOUT`): en vertical escena arriba y panel apilado debajo,
 *     en horizontal el layout SCUMM de siempre, con giro en caliente. El juego normal (src/main.ts) sigue con
 *     `CLASSIC_LAYOUT` porque nunca llama a `setLayoutProfile`.
 * Con `?qa=1` monta la API de QA del walkthrough (como src/main.ts).
 */
import Phaser from 'phaser';
import { GAME_CONFIG } from '@/config/game.config';
import { BootScene } from '@/scenes/BootScene';
import { PreloadScene } from '@/scenes/PreloadScene';
import { GameScene } from '@/scenes/GameScene';
import { UIScene } from '@/scenes/UIScene';
import { setSaveStorage } from '@/platform/SaveStorage';
import { setPlatformHooks, type PlatformGates, type PlatformHooks } from '@/platform/PlatformHooks';
import { setLayoutProfile, STACKED_PORTRAIT_LAYOUT } from '@/platform/LayoutProfile';
import { createBridge } from './FunticoBridge';
import { installCampaignMetrics } from './installCampaignMetrics';
import type { CampaignMetrics, CampaignMetricsJSON } from './CampaignMetrics';
import { campaignResume } from './campaign/resume';
import { REG } from './ui';
import { ensureLangFont } from './i18n';
import './guide/Guide'; // F10.5b: la guía común (tutorial del HUD) con la paleta, fuente y silencio de Funtico
import { CampaignEntryScene, CAMPAIGN_CTX, type CampaignCtx } from './campaign/CampaignEntryScene';
import { CampaignResultScene, type ResultData } from './campaign/CampaignResultScene';
import { campaignKey, caseState, chapterSaveStore, isActive, loadProgress } from './campaign/progress';
import { campaignUserId, guestCaseState, isGuestSearch, migrateGuest, storageKeys } from './campaign/progress';
import { campaignHook, chapterParam, go, mapUrl, menuUrl } from './campaign/context';
import { LIVE_MESSAGE_KEY, liveMetrics, prepareLevel, type LiveFail, type PrepareResult } from './campaign/live';
import { STATE_CHAPTERS } from './campaign/states';
import { installHints } from './campaign/installHints';
import { installGates } from './campaign/installGates';
import { campaignErrorKind, serverMap, type ServerMap } from './campaign/levels';
import { cluesFound, communityOn } from './campaign/community.js';
import { JOURNAL_CHAPTERS, journalChapter, journalProgress, journalWorld } from '@/systems/JournalData';
import { syncNotes } from '@/systems/Journal';
import type { GameState } from '@/types/game.types';
import { hideNotice, showNotice } from './campaign/notice';
import { waitIdle } from './campaign/waitIdle';
import { installSecrets } from './secret/installSecrets';
import { secretParam } from './secret/secrets';
import { openSecret } from './secret/openSecret';
import { t } from './i18n';
import { installAudioUnlock } from './audioUnlock';
import { applyPhoneTheme } from './campaign/phoneTheme';
import { installCleanContent } from './cleanContent';
import { installFloppies } from './campaign/installFloppies';
// F5.1b: textos de la aventura en el idioma activo (gancho neutro src/platform/Localize.ts)
import { installAdventureLocalize } from '@/i18n/adventure';

/** Cada cuánto se copia el recolector a su clave (F3.3 lo leerá al reanudar). */
const METRICS_SAVE_MS = 5000;

/** F12.13a: el archivo secreto no se abre: aviso con otra oportunidad y salida al mapa. */
function secretFail(messageKey: string, e: unknown): void {
  console.warn('[funtico] archivo secreto no abierto', e);
  showNotice(t(messageKey), [
    { id: 'notice-retry', label: t('camp.tryAgain'), onClick: () => location.reload() },
    { id: 'notice-map', label: t('camp.backMap'), onClick: () => go(mapUrl()) },
  ]);
}

async function start(): Promise<void> {
  installCleanContent(); // F12.8b: $ZERO y NFT solo en los créditos
  const chapter = chapterParam();
  const bridge = createBridge();
  // F5.1a: la fuente japonesa (solo si el idioma es ja) a la vez que el puente; nunca falla
  await Promise.all([bridge.init(), Promise.race([ensureLangFont(), new Promise((r) => setTimeout(r, 3000))])]);
  // F5.1b: traductor de la aventura (catálogo es/ja por import() solo si ese idioma está activo; espera ≤ 3 s)
  await installAdventureLocalize();
  const u = await bridge.getUser();
  // F12.2: sin token = invitado (claves propias, solo GUEST_CASES); con jugador, lo del invitado pasa a él sin pisar nada
  const guest = isGuestSearch(location.search);
  const userId = campaignUserId(guest, u.ok ? u.value.UserId : null);
  const guestMigration = guest ? null : migrateGuest(localStorage, userId, storageKeys(localStorage));
  Object.assign(campaignHook(), { guest, guestMigration });
  // F12.10: un archivo secreto va por su lado: nada de lo de abajo (nivel del servidor, métricas, estrellas) le toca
  const secret = secretParam(location.search);
  if (secret !== null) {
    const files = secret ? installSecrets(bridge, { guest, userId, search: location.search }) : null;
    if (!files) { go(mapUrl()); return; }
    showNotice(t('camp.loading'), []);
    await openSecret({
      load: () => import('./secret/secretMain'),
      start: (m) => m.startSecret(files, secret, secretFail),
      fail: (e) => secretFail('secret.error', e),
    });
    return;
  }
  const progress = loadProgress(localStorage, userId);
  // F3.4: en live manda el servidor (bloqueos, datos del nivel); el progreso local solo decide en simulado
  const live = bridge.mode === 'live';
  const state = caseState(progress, chapter);
  if (!live && (guest ? guestCaseState(state, chapter) : state) !== 'open') {
    go(mapUrl());
    return;
  }
  // F12.9: el candado de los expedientes 3-5 (null = apagado) vale también al entrar por URL. En live, ANTES de abrir el
  // intento y con el mapa del servidor: si no se puede leer no se entra (y lo bloqueado lo sigue diciendo prepareLevel)
  const player = u.ok ? u.value.UserId : null;
  const gates = installGates(bridge, { guest, userId, player, search: location.search });
  if (gates === 'no-user') {
    showLiveFail({ ok: false, kind: 'retry', messageKey: LIVE_MESSAGE_KEY.retry, detail: 'GetUserData' });
    return;
  }
  let nextWas = caseState(progress, chapter + 1);
  let nextCompleted = false;
  if (gates) {
    let sm: ServerMap | null = null;
    if (live) {
      showNotice(t('camp.loading'), []);
      const r = await bridge.getCampaignLevels(false);
      sm = r.ok ? serverMap(r.value) : null;
      if (!sm?.available) {
        const kind = r.ok ? 'unavailable' : campaignErrorKind(r.error);
        showLiveFail({ ok: false, kind, messageKey: LIVE_MESSAGE_KEY[kind], detail: 'GetCampaignLevels' });
        return;
      }
      const next = sm.cases[chapter];
      nextWas = next?.state ?? 'soon';
      nextCompleted = !!next && (next.completed || next.bestStars > 0);
    }
    const here = sm?.cases[chapter - 1];
    const open = !here || here.state === 'open';
    // En live, con el progreso local del dueño del libro (con `guest=1`, `progress` es el del invitado)
    const own = live ? loadProgress(localStorage, player) : progress;
    // El aviso de carga sigue puesto mientras `enter` espera al servidor; la ventana del candado sale por encima
    const entered = !open || await gates.enter(chapter, own, !!here && (here.completed || here.bestStars > 0));
    hideNotice();
    if (!entered) {
      go(mapUrl());
      return;
    }
  }
  // F3.3: abrir un expediente con un intento en curso (autoguardado + métricas) lo REANUDA; `?fresh=1` (a propósito,
  // desde el mapa) lo descarta y empieza en el canónico. Al cerrar el capítulo el intento se borra (onRecorded).
  // F12.8: disquetes de la mochila de Funtico (null = apagado). Se leen en paralelo: la carga no los espera
  const floppies = installFloppies(bridge, { guest, search: location.search });
  const chapterStore = chapterSaveStore(localStorage, userId, chapter);
  const saveStore = floppies?.wrapStore(chapterStore) ?? chapterStore;
  const metricsKey = campaignKey(userId, `ch${chapter}_metrics`);
  const fresh = new URLSearchParams(location.search).get('fresh') === '1';
  const resumed = campaignResume(saveStore.getItem('adrian_adventure_save'), localStorage.getItem(metricsKey), fresh);
  if (!resumed.resume) {
    saveStore.removeItem('adrian_adventure_save');
    localStorage.removeItem(metricsKey);
  }
  // F12.7: pistas de pago (null = apagadas, lo normal). Antes de quitar `fresh`: una partida de cero estrena pista gratis
  const hints = installHints({ live, guest, fresh, key: campaignKey(userId, `ch${chapter}_hints`), search: location.search });
  if (hints) campaignHook().hints = hints;
  if (fresh) dropFreshParam();
  setSaveStorage(saveStore);
  setLayoutProfile(STACKED_PORTRAIT_LAYOUT); // F3.2b: vertical apilado y giro en caliente (antes de crear el juego)
  // F3.4: en live, el nivel del servidor ANTES de crear el juego: GetCampaignLevels(false) → GetCampaignLevelConfig →
  // LevelData (chapter + state_id contra states.json de este build) → StartCampaignLevel(level.Id) con el ConfigVersion
  // del nivel construido. Reanudar tras recargar (F3.3) pasa también por aquí: la recarga pierde el intento del
  // servidor, así que se abre otro (su reloj de pared empieza ahora; nuestro `time_s` de juego sigue acumulado).
  let prepared: PrepareResult | null = null;
  if (live) {
    showNotice(t('camp.loading'), []);
    prepared = await prepareLevel(bridge, chapter, STATE_CHAPTERS);
    campaignHook().live = prepared.ok
      ? { ok: true, levelId: prepared.level.Id, attemptId: prepared.attempt.AttemptId, configVersion: prepared.attempt.ConfigVersion, data: prepared.data }
      : { ok: false, kind: prepared.kind, detail: prepared.detail };
    if (!prepared.ok) {
      showLiveFail(prepared);
      return;
    }
    hideNotice();
  }
  const metrics = installCampaignMetrics({ chapter, restore: (resumed.metrics as CampaignMetricsJSON | null) ?? null });
  // Intento en el puente simulado (sin red). Si falla, se juega igual.
  if (!live) void bridge.startCampaignLevel(`chapter_${chapter}`);

  // F3.5 (solo con ?qa=1&chain=1, lo usa scripts/funtico/build-campaign-states.mjs): la ruta crítica entera de un
  // tirón desde el 1, sin pantalla de resultado al cerrar cada capítulo, para generar los estados canónicos 2–5.
  const params = new URLSearchParams(location.search);
  const chain = params.get('qa') === '1' && params.get('chain') === '1';
  const ctx: CampaignCtx = {
    chapter, userId, costume: isActive(progress, 'ape_costume'), phoneTheme: isActive(progress, 'phone_theme'), resumeState: resumed.state,
    onLeave: () => bridge.abandonCampaignAttempt(),
  };
  // F3.2c: el desbloqueo de 5 estrellas pinta el móvil de Dex con los colores funtico (hoja de estilo propia)
  const phoneTheme = applyPhoneTheme(document, ctx.phoneTheme);
  const game = new Phaser.Game({
    ...GAME_CONFIG,
    scene: [BootScene, CampaignEntryScene, PreloadScene, GameScene, UIScene, CampaignResultScene],
  });
  game.registry.set(REG.bridge, bridge);
  game.registry.set(CAMPAIGN_CTX, ctx);
  (window as unknown as { __game?: Phaser.Game }).__game = game;
  floppies?.attach(game);
  // P1: sin MenuScene nadie desbloqueaba el audio en móvil; el primer gesto lo hace (respetando el silencio guardado)
  const audioState = installAudioUnlock(game);
  game.events.once('ready', () => game.scale.refresh());
  if (params.get('qa') === '1') {
    void import('@/qa/QaApi').then(({ installQa }) => installQa(game));
  }

  let done = false;
  const saveMetrics = () => {
    if (done) return;
    try { localStorage.setItem(metricsKey, JSON.stringify(metrics)); } catch { /* sin almacenamiento */ }
  };
  const timer = window.setInterval(saveMetrics, METRICS_SAVE_MS);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveMetrics(); });
  window.addEventListener('pagehide', saveMetrics); // F3.3: recargar guarda lo último medido

  const hook = campaignHook();
  if (floppies) hook.floppies = floppies.status;
  Object.assign(hook, { chapter, userId, ctx, saveKey: campaignKey(userId, `ch${chapter}_save`), metricsKey, resumed: resumed.resume, saveMetrics, state: 'playing', audio: audioState, phoneTheme, chain, chapterEnds: [] as number[], waitIdle: () => waitIdle(game) });

  // Los ganchos: el recolector y, además, el cierre del capítulo que se juega
  const showResult = (idle = true) => (idle ? waitIdle(game) : Promise.resolve()).then(() => {
    if (done) return;
    done = true;
    window.clearInterval(timer);
    metrics.pause();
    gates?.noteFinished(chapter, nextWas);
    hook.state = 'result';
    for (const k of ['GameScene', 'UIScene']) if (game.scene.isActive(k)) game.scene.pause(k);
    // F12.11: null/ausente = apagado (lo normal)
    const community = communityOn({ flag: import.meta.env.VITE_FUNTICO_COMMUNITY, mode: bridge.mode, guest, search: location.search })
      ? { clues: caseClues(game.registry.get('gameState') as GameState | undefined, chapter) }
      : undefined;
    const data: ResultData = {
      community,
      chapter,
      metrics: metrics.metrics(chapter),
      userId,
      live: prepared?.ok
        ? {
          attempt: prepared.attempt,
          rules: prepared.level.StarRules,
          payload: liveMetrics(metrics.metrics(chapter), metrics.timeSeconds(chapter)),
          // F12.3: las recompensas del nivel y su mejor marca antes de esta partida
          rewards: prepared.level.Rewards,
          bestBefore: prepared.level.BestStars,
        }
        : undefined,
      gates,
      nextCompleted,
      onRecorded: () => {
        saveStore.removeItem('adrian_adventure_save');
        localStorage.removeItem(metricsKey);
        hints?.reset();
      },
    };
    game.scene.start('CampaignResultScene', data);
    game.scene.bringToTop('CampaignResultScene');
  });
  if (chain) {
    setPlatformHooks({ ...withChapterEnd(metrics, 0, () => {}), onChapterComplete: (n: number) => { metrics.onChapterComplete(n); (hook.chapterEnds as number[]).push(n); } });
    return;
  }
  const hintHooks: PlatformGates = hints ? { beforeHint: (h) => hints.gate.beforeHint(h) } : {};
  if (chapter === FINAL_CASE) {
    // F3.5: el expediente 5 incluye el epílogo. `chapter_5_complete` llega al salir de la sala (paso al epílogo) y no
    // cierra nada; el expediente se da por terminado con `game_complete` (firmar el NOW HIRING): ahí se cierran sus
    // métricas. Los créditos y «THE END» se ven enteros y, cuando el juego vuelve a la portada, sale el resultado.
    let closed = false;
    const gameComplete = () => !!(game.registry.get('gameState') as { flags?: Record<string, boolean> } | undefined)?.flags?.game_complete;
    const closeCase = () => {
      if (closed) return;
      closed = true;
      metrics.onChapterComplete(FINAL_CASE);
      hook.gameComplete = true;
    };
    ctx.onReturnToTitle = () => {
      if (!closed && !gameComplete()) return false; // salió sin terminar: al mapa, como en el resto
      closeCase();
      void showResult(false);
      return true;
    };
    setPlatformHooks({
      ...withChapterEnd(metrics, chapter, () => { /* el 5 no se cierra en chapter_5_complete */ }, true),
      ...hintHooks,
      onPlayTime: (ms) => {
        metrics.onPlayTime(ms);
        if (!closed && gameComplete()) closeCase();
      },
    });
    return;
  }
  setPlatformHooks({ ...withChapterEnd(metrics, chapter, showResult), ...hintHooks });
}

/** F12.11: notas del diario de este capítulo ya apuntadas (o que se apuntarían al abrirlo ahora). */
function caseClues(state: GameState | undefined, chapter: number): number {
  const noted = syncNotes(JOURNAL_CHAPTERS, journalChapter(state), journalWorld(state), journalProgress(state)).notes;
  const ids = JOURNAL_CHAPTERS.find((c) => c.chapter === chapter)?.notes.map((n) => n.id) ?? [];
  return cluesFound(ids, noted);
}

/** F3.4: el nivel del servidor no se puede jugar: aviso y salida (el juego no arranca). */
function showLiveFail(f: LiveFail): void {
  const buttons = [];
  if (f.kind === 'retry') buttons.push({ id: 'notice-retry', label: t('camp.tryAgain'), onClick: () => location.reload() });
  if (f.kind === 'unavailable') buttons.push({ id: 'notice-back', label: t('camp.back'), onClick: () => go(menuUrl()) });
  else buttons.push({ id: 'notice-map', label: t('camp.backMap'), onClick: () => go(mapUrl()) });
  showNotice(t(f.messageKey), buttons);
}

/** F3.5: el último expediente (con el epílogo dentro). */
const FINAL_CASE = 5;

/**
 * Los ganchos del recolector, con un aviso extra al cerrarse `chapter`. `holdChapter` (F3.5, expediente 5): el cierre
 * de ese capítulo NO se pasa al recolector (lo hace la página al terminar el juego) para que el epílogo cuente en él.
 */
function withChapterEnd(metrics: CampaignMetrics, chapter: number, onEnd: () => void, holdChapter = false): Partial<PlatformHooks> {
  return {
    onAction: (a) => metrics.onAction(a),
    onHint: (level, info) => metrics.onHint(level, info),
    onFail: (f) => metrics.onFail(f),
    onOptional: (id) => metrics.onOptional(id),
    onPlayTime: (ms) => metrics.onPlayTime(ms),
    onChapterComplete: (n) => {
      if (holdChapter && n === chapter) return;
      metrics.onChapterComplete(n);
      if (n === chapter) onEnd();
    },
  };
}

/** Quita `fresh=1` de la URL (si no, recargar después volvería a descartar el intento). */
function dropFreshParam(): void {
  const u = new URL(location.href);
  u.searchParams.delete('fresh');
  history.replaceState(history.state, '', u.toString());
}

void start();
