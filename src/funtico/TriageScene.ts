/**
 * F1.2 (plan FUNTICO_ADVENTURE): Triage jugable en vertical Y horizontal. Toque directo, sin personaje.
 *
 * Modelo y vista separados: el estado de la carrera vive en `TriageModel` (carrera, toques, estación abierta, reloj y
 * desplazamiento) y `layout(w, h)` solo recoloca y reescala, así que girar o redimensionar en caliente no pierde nada.
 *
 * Dos cámaras: `sceneCam` pinta la escena (fondo + primer plano en coordenadas de textura, origen 0,0) dentro de su
 * panel; `uiCam` pinta la UI encima en px de pantalla (= px CSS). En vertical la escena llena el ancho con alto
 * generoso y se desplaza arrastrando (con inercia); en horizontal cabe entera a lo ancho en su panel.
 */
import { fontStack, getLang, t } from './i18n';
import { cleanText } from './cleanContent';
import { triageText } from './i18n/triage';
import { jaWrapCallback } from '@/i18n/phaserText';
import Phaser from 'phaser';
import { TriageModel, type TapOutcome } from './triage/TriageModel';
import type { RelapseStation, SpotStation, Station, TriageRun } from './triage/triage';
import { Button, C, MIN_TEXT, MIN_TOUCH, REG, safeInsets, textBound, txt, type Rect, type UiBound } from './ui';
import type { FunticoBridge } from './FunticoBridge';
import { catalogId } from './triage/triage.js';
import type { TriageCatalog } from './triage/triage';
import catalog from './triage/catalog.json';
import { EventQueue, endEvent, startEvent, tapEvent } from './triage/verifierEvents';
import { TRIAGE_SESSION_EVENT, elapsedSince, newSessionId, serializeTriage, sessionSaver, type SessionSaver, type TriageSave } from './triage/resume';
import { STINGER_CLIPS, TriageAudio, VOICE_RELAPSE, VOICE_START, readMuted, voiceUrl } from './triage/TriageAudio';
import { musicFor } from './triage/triageMusic.js';

/** Escenas con primer plano (foreground@*.webp) en assets/scenes/<id>/. */
const FOREGROUND = new Set(['outside', 'lobby', 'clinic_exterior', 'mountain', 'upstairs']);
const RELAPSE_SCENE = 'recovery_pool';
/** Variante de la que salen los recortes de SAMPLE (la ligera @1280 deja el recorte en bloques borrosos). */
const CROP_VARIANT = '@2048';
/** Frame de la imagen entera. Hay que pedirlo SIEMPRE al cambiar de textura: `Texture.add()` convierte el primer frame
 *  añadido (un recorte) en el frame por defecto, y `setTexture(clave)` a secas pintaría solo ese recorte. */
const BASE = '__BASE';
const SFX_HIT = 'assets/audio/sfx/keypad_success.mp3';
const SFX_MISS = 'assets/audio/sfx/keypad_fail.mp3';
/** Movimiento máximo (px CSS) para que un toque cuente como toque y no como arrastre. */
const TAP_SLOP = 10;
/** Pausa de la vista entre estaciones (ms): el modelo ya abrió la siguiente; es < minReactionMs (300). */
const SWAP_MS = 280;
/** Horizontal: la escena va entera si así ocupa al menos esta fracción del alto del panel (si no, llena el alto). */
const FIT_WHOLE = 0.85;

/** `runId`: el de `run/start` en live (F2.2); null en simulado. */
export interface TriageSceneData {
  run: TriageRun;
  runId?: string | null;
  /** F9.2: carrera del día (semilla diaria común del servidor). */
  daily?: boolean;
  /** F9.4: carrera de un duelo (id del duelo). */
  duel?: string | null;
  /** F12.6b: carrera de una sala (id de la sala). */
  room?: string | null;
  /** F12.6b: hora de pared del inicio del intento si ya había empezado (sala reanudada sin sesión guardada). */
  startedWallMs?: number | null;
  /** F3.3: carrera en curso recuperada de la sesión guardada (recarga a mitad de carrera). */
  resume?: TriageSave | null;
}

type Orientation = 'portrait' | 'landscape';

/** Por debajo de esto un RESIZE es un tamaño de paso (no hay pantalla tan pequeña): no se recoloca. */
const MIN_LAYOUT = 120;
/** Ancho mínimo de ajuste de línea (Phaser lanza si no cabe ni un carácter). */
const MIN_WRAP = 48;
/** F1.6: interlineado mínimo de la frase de la tarjeta (px) y reparto escena/tarjeta que se prueba, en orden, hasta que
 *  la frase más larga del catálogo (en/es/ja) cabe a 14 px. scripts/funtico/card-fit.mjs lo mide. */
const MIN_LINE_GAP = 3;
const SCENE_SHARE_LANDSCAPE = [0.7, 0.64, 0.58, 0.52, 0.46] as const;
const CARD_SHARE_PORTRAIT = [0.5, 0.44, 0.38, 0.32] as const;

/** Frase entre las comillas del idioma (`triage.quote`), sin doblarlas si la frase ya viene con ellas (「「…」」 en ja). */
function quoted(en: string): string {
  const inner = triageText(en);
  const out = t('triage.quote', { text: inner });
  const open = out.charAt(0);
  const close = out.charAt(out.length - 1);
  return inner.length >= 2 && inner.startsWith(open) && inner.endsWith(close) ? inner : out;
}

export class TriageScene extends Phaser.Scene {
  model!: TriageModel;
  private variant: '@1280' | '@2048' = '@2048';
  private texW = 2048;
  private texH = 636;
  private sceneCam!: Phaser.Cameras.Scene2D.Camera;
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  private worldObjs = new Set<Phaser.GameObjects.GameObject>();

  // Vista
  private bg!: Phaser.GameObjects.Image;
  private fg!: Phaser.GameObjects.Image;
  private shade!: Phaser.GameObjects.Rectangle;
  private hudBg!: Phaser.GameObjects.Rectangle;
  private tTimer!: Phaser.GameObjects.Text;
  private tScore!: Phaser.GameObjects.Text;
  private tStreak!: Phaser.GameObjects.Text;
  private tProgress!: Phaser.GameObjects.Text;
  private speedBack!: Phaser.GameObjects.Rectangle;
  private speedBar!: Phaser.GameObjects.Rectangle;
  private muteBtn!: Button;
  private cardBg!: Phaser.GameObjects.Rectangle;
  private cardTitle!: Phaser.GameObjects.Text;
  private cardText!: Phaser.GameObjects.Text;
  /** Reparto escena/tarjeta fijado para la carrera y el tamaño de pantalla (placeShared). */
  private shareFix: { run: unknown; key: string; idx: number } | null = null;
  private cropImg!: Phaser.GameObjects.Image;
  private cropFg!: Phaser.GameObjects.Image;
  private cropFrame!: Phaser.GameObjects.Rectangle;
  private stripBack!: Phaser.GameObjects.Rectangle;
  private stripThumb!: Phaser.GameObjects.Rectangle;
  private panelFrame!: Phaser.GameObjects.Rectangle;
  private options: Button[] = [];

  /** Estación que pinta la vista (puede ir SWAP_MS por detrás del modelo). */
  private shown = -1;
  private events4v: EventQueue | null = null;
  /** F3.3: estado guardado con el que se reanuda (null = carrera nueva). */
  private resumeData: TriageSave | null = null;
  /** F3.3: líneas del Verifier ya entregadas (viajan dentro del estado persistido). */
  private eventLog: string[] = [];
  /** F3.3: hora de pared del t = 0 de la carrera e id propio de la sesión guardada. */
  private startedWallMs = 0;
  private sessionId = '';
  /** F3.3: la sesión guardada existe (CreateSession o Reconnect hechos); null mientras se crea. */
  private sessionReady: Promise<boolean> | null = null;
  /** Envía los UpdateSession de uno en uno y calla tras el primer fallo (sessionSaver). */
  private saver: SessionSaver | null = null;
  private locked = false;
  private ending = false;
  private orientation: Orientation = 'portrait';
  private W = 0;
  /** Último tamaño colocado con éxito (−1 = hay que recolocar). */
  private laidW = -1;
  private laidH = -1;
  private H = 0;
  private panel: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private view: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private zoom = 1;
  private scrollable = false;
  private drag: { id: number; x0: number; y0: number; lastX: number; lastT: number; moved: number } | null = null;
  private velocity = 0;
  private frameMs: number[] = [];
  private currentVoice: Phaser.Sound.BaseSound | null = null;
  /** F1.4: música (iMUSE del juego), ducking, stingers y voces */
  private audio!: TriageAudio;
  /** F1.4 (QA, solo simulado): adelanto del reloj de la carrera para llegar a los últimos segundos en el e2e */
  private clockSkew = 0;

  constructor() {
    super('TriageScene');
  }

  init(data: TriageSceneData): void {
    this.model = new TriageModel(data.run);
    this.model.runId = data.runId ?? null;
    this.model.daily = !!data.daily || data.resume?.daily === true;
    this.model.duel = data.duel ?? null;
    this.model.room = data.room ?? null;
    this.startedAt0 = data.startedWallMs ?? null;
    this.resumeData = data.resume ?? null;
    this.sessionReady = null;
    this.saver = null;
    this.eventLog = [];
    this.closed = false;
    this.shown = -1;
    this.locked = false;
    this.ending = false;
    this.options = [];
    this.worldObjs = new Set();
    this.frameMs = [];
    this.velocity = 0;
    this.drag = null;
    this.clockSkew = 0;
    // Variante ligera según la pantalla (px físicos del lado mayor)
    const dpr = window.devicePixelRatio || 1;
    const big = Math.max(window.innerWidth, window.innerHeight) * dpr;
    this.variant = big >= 1600 ? '@2048' : '@1280';
    this.texW = this.variant === '@2048' ? 2048 : 1280;
    this.texH = this.variant === '@2048' ? 636 : 397;
  }

  preload(): void {
    const run = this.model.run;
    const ids = new Set<string>(Object.keys(run.scenes));
    ids.add(RELAPSE_SCENE);
    const variants = new Map<string, Set<string>>();
    for (const id of ids) variants.set(id, new Set([this.variant]));
    // Recortes de SAMPLE: siempre de @2048 (si la pantalla usa @1280, se carga además la @2048 de esa escena)
    for (const st of run.stations) if (st.kind === 'sample') variants.get(st.scene)?.add(CROP_VARIANT);
    for (const [id, vs] of variants) {
      for (const v of vs) {
        this.load.image(`tri-bg-${id}${v}`, `assets/scenes/${id}/background${v}.webp`);
        if (FOREGROUND.has(id)) this.load.image(`tri-fg-${id}${v}`, `assets/scenes/${id}/foreground${v}.webp`);
      }
    }
    for (const st of run.stations) {
      for (const v of voicesOf(st)) if (!this.cache.audio.exists(v)) this.load.audio(v, v);
    }
    if (!this.cache.audio.exists(SFX_HIT)) this.load.audio(SFX_HIT, SFX_HIT);
    if (!this.cache.audio.exists(SFX_MISS)) this.load.audio(SFX_MISS, SFX_MISS);
    // F1.4: stingers del juego (pequeños) y la voz del arranque; nada de esto en silencio
    if (!readMuted()) {
      for (const k of STINGER_CLIPS) if (!this.cache.audio.exists(k)) this.load.audio(k, `assets/audio/sfx/${k}.mp3`);
      if (!this.cache.audio.exists(VOICE_START)) this.load.audio(VOICE_START, voiceUrl(VOICE_START));
      if (run.stations.some((s) => s.kind === 'relapse') && !this.cache.audio.exists(VOICE_RELAPSE)) this.load.audio(VOICE_RELAPSE, voiceUrl(VOICE_RELAPSE));
    }
    const w = this.scale.gameSize.width;
    const h = this.scale.gameSize.height;
    const label = this.add.text(w / 2, h / 2, t('triage.prepping'), { fontFamily: fontStack(), fontSize: '14px', color: C.yellow }).setOrigin(0.5);
    // Se quita al acabar: la música reutiliza el loader después y el texto ya no existe
    const onProgress = (p: number) => label.setText(t('triage.preppingPct', { pct: Math.round(p * 100) }));
    this.load.on('progress', onProgress);
    this.load.once('complete', () => { this.load.off('progress', onProgress); label.destroy(); });
  }

  create(): void {
    // El reloj empieza cuando todo está cargado: se rehace el modelo con la misma carrera
    const runId = this.model.runId;
    const daily = this.model.daily;
    const duel = this.model.duel;
    const room = this.model.room;
    const clock = () => performance.now() + this.clockSkew;
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    const resume = this.resumeData;
    const resumed = resume ? TriageModel.resume(this.model.run, resume.taps, elapsedSince(resume.startedWallMs, Date.now()), clock) : null;
    if (resume && resumed) {
      // F3.3: misma carrera, toques y reloj según el tiempo REAL desde su inicio (recargar no da tiempo extra)
      this.model = resumed;
      this.startedWallMs = resume.startedWallMs;
      this.sessionId = resume.sessionId;
      this.eventLog = [...resume.events];
      this.sessionReady = Promise.resolve(true); // main.ts ya reconectó la sesión (getSession)
    } else {
      this.startedWallMs = this.startedAt0 ?? Date.now();
      // F12.6b: el intento de una sala no reinicia su reloj aunque se haya perdido la sesión guardada
      const late = this.startedAt0 === null ? null : TriageModel.resume(this.model.run, [], elapsedSince(this.startedAt0, Date.now()), clock);
      this.model = late ?? new TriageModel(this.model.run, clock);
      this.model.runId = runId;
      this.model.room = room;
      this.sessionId = newSessionId(this.startedWallMs);
      this.eventLog = [];
      this.sessionReady = bridge
        ? bridge.createSession(this.stateJson(), room ? 'Rooms' : 'Practice', room ?? TRIAGE_SESSION_EVENT, this.sessionId).then((r) => r.ok)
        : Promise.resolve(false);
    }
    this.model.runId = runId;
    this.model.daily = daily;
    this.model.duel = duel;
    this.model.room = room;
    // F2.4: eventos para el Verifier por RecordEvent_Client (simulado: a memoria), en cola fuera del toque. F3.3: cada
    // entrega se apunta en el registro y se guarda el estado (UpdateSession_Client)
    this.events4v = new EventQueue((line) => {
      this.eventLog.push(line);
      bridge?.recordEvent(line);
      this.persist();
    });
    if (!resumed) this.events4v.push(startEvent({ runId, catalog: catalogId(catalog as unknown as TriageCatalog), stations: this.model.run.stations.length, durationMs: this.model.run.durationMs }));
    this.audio = TriageAudio.for(this.game);
    this.audio.setMuted(readMuted());
    this.sceneCam = this.cameras.main;
    this.sceneCam.setOrigin(0, 0).setBackgroundColor(C.bg);
    this.uiCam = this.cameras.add(0, 0, this.scale.width, this.scale.height, false, 'ui');

    // Mundo (cámara de escena)
    const first = this.model.run.stations[0];
    this.bg = this.worldAdd(this.add.image(0, 0, this.bgKey(first.scene), BASE).setOrigin(0, 0));
    this.fg = this.worldAdd(this.add.image(0, 0, this.bgKey(first.scene), BASE).setOrigin(0, 0).setVisible(false));

    // UI
    this.shade = this.add.rectangle(0, 0, 10, 10, C.bgN, 0.72).setOrigin(0, 0);
    this.panelFrame = this.add.rectangle(0, 0, 10, 10).setOrigin(0, 0).setStrokeStyle(2, C.borderN).setFillStyle(0, 0);
    this.hudBg = this.add.rectangle(0, 0, 10, 10, C.panelN, 0.92).setOrigin(0, 0);
    this.tTimer = txt(this, '3:00', MIN_TEXT, C.yellow);
    this.tProgress = txt(this, '1/9', MIN_TEXT, C.lilac);
    this.tStreak = txt(this, 'x1.0', MIN_TEXT, C.lilac);
    this.tScore = txt(this, '0', MIN_TEXT, C.white, 'right');
    this.speedBack = this.add.rectangle(0, 0, 10, 6, C.panel2N).setOrigin(0, 0);
    this.speedBar = this.add.rectangle(0, 0, 10, 6, C.greenN).setOrigin(0, 0);
    this.muteBtn = new Button(this, 'mute', this.audio.isMuted() ? t('triage.off') : t('triage.snd'), () => this.toggleMute());
    this.cardBg = this.add.rectangle(0, 0, 10, 10, C.panelN, 0.94).setOrigin(0, 0).setStrokeStyle(2, C.borderN);
    this.cardTitle = txt(this, '', MIN_TEXT, C.yellow);
    this.cardText = txt(this, '', MIN_TEXT, C.white);
    this.cropImg = this.add.image(0, 0, this.bgKey(first.scene), BASE).setOrigin(0.5, 0.5).setVisible(false);
    this.cropFg = this.add.image(0, 0, this.bgKey(first.scene), BASE).setOrigin(0.5, 0.5).setVisible(false);
    this.cropFrame = this.add.rectangle(0, 0, 10, 10).setOrigin(0.5, 0.5).setStrokeStyle(3, C.yellowN).setFillStyle(0, 0);
    this.stripBack = this.add.rectangle(0, 0, 10, 8, C.panel2N).setOrigin(0, 0);
    this.stripThumb = this.add.rectangle(0, 0, 10, 8, C.yellowN).setOrigin(0, 0);
    for (let i = 0; i < 4; i++) this.options.push(new Button(this, `option-${i}`, '', () => this.onPick(i), { color: C.white }));
    // F5.1f: frase, FUD y réplicas van traducidas (triageText); en japonés se parten por caracteres con kinsoku
    if (getLang() === 'ja') for (const o of [this.cardText, ...this.options.map((b) => b.label)]) o.setWordWrapCallback(jaWrapCallback);

    // Cada cámara ignora lo de la otra
    this.uiCam.ignore([...this.worldObjs]);
    this.sceneCam.ignore(this.children.list.filter((o) => !this.worldObjs.has(o)));

    this.buildCrops();
    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.input.on('pointerup', this.onUp, this);
    this.input.on('pointerupoutside', this.onUp, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      this.currentVoice?.stop();
      this.audio.voiceEnded();
      const hook = funticoHook();
      if (hook.triage?.scene === this) delete hook.triage;
    });

    this.showStation(Math.min(this.model.current, this.model.run.stations.length - 1));
    this.safeLayout(this.scale.width, this.scale.height);
    this.startMusic();
    this.registerHook();
    // F3.3: reanudada con el reloj vencido o todas cerradas → directa al resultado
    if (this.model.finished || this.model.tick()) this.finish();
  }

  /** F3.3: estado persistido de la carrera (seed, runId, inicio de pared, toques y registro del Verifier). */
  private stateJson(): string {
    return serializeTriage({
      sessionId: this.sessionId,
      seed: this.model.run.seed,
      runId: this.model.runId,
      startedWallMs: this.startedWallMs,
      taps: this.model.taps,
      events: this.eventLog,
      daily: this.model.daily,
      room: this.model.room,
    });
  }

  /** F3.3: guarda el estado en la sesión del puente (en simulado, localStorage). Nunca bloquea ni rompe el juego. */
  private persist(): void {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    const ready = this.sessionReady;
    if (!bridge || !ready || this.closed) return;
    const json = this.stateJson();
    // ya cerrada, no se manda (el SDK lanzaría «No active client session»): cuenta como hecho, no como fallo
    this.saver ??= sessionSaver((j) => (this.closed ? Promise.resolve({ ok: true }) : bridge.updateSession(j)));
    const saver = this.saver;
    void ready.then((ok) => { if (ok && !this.closed) saver.save(json); });
  }

  /** F3.3: carrera cerrada → la sesión guardada se cierra (recargar ya no la reanuda: no se repite). */
  private closed = false;
  private startedAt0: number | null = null;
  private closeSaved(): void {
    if (this.closed) return;
    this.closed = true;
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    // sin sesión propia no se cierra nada: la activa podría ser ya la de la carrera siguiente
    void (this.sessionReady ?? Promise.resolve(false)).then((ok) => { if (ok) bridge?.closeSession(); });
  }

  // ───────────────────────────── Bucle ─────────────────────────────

  update(_time: number, delta: number): void {
    this.frameMs.push(delta);
    if (this.frameMs.length > 240) this.frameMs.shift();
    if (this.laidW !== this.scale.width || this.laidH !== this.scale.height) this.safeLayout(this.scale.width, this.scale.height);
    if (this.ending) return;
    const t = this.model.now();
    if (this.model.tick(t)) {
      this.finish();
      return;
    }
    this.updateMusic(t);
    // Inercia del desplazamiento
    if (!this.drag && Math.abs(this.velocity) > 0.01 && this.scrollable) {
      this.scrollBy(-this.velocity * delta);
      this.velocity *= Math.pow(0.9, delta / 16.7);
    }
    this.updateHud(t);
  }

  private updateHud(t: number): void {
    const m = this.model;
    const rem = m.remainingMs(t);
    const s = Math.ceil(rem / 1000);
    this.tTimer.setText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    this.tTimer.setColor(rem < 20000 ? C.red : C.yellow);
    this.tTimer.setAlpha(rem < 20000 && Math.floor(t / 300) % 2 === 1 ? 0.35 : 1);
    this.tScore.setText(String(m.score.score));
    this.tStreak.setText(`x${m.multiplier.toFixed(m.multiplier * 10 % 1 === 0 ? 1 : 2)}`);
    this.tProgress.setText(`${Math.min(m.current + 1, m.run.stations.length)}/${m.run.stations.length}`);
    const f = m.speedFraction(t);
    this.speedBar.setSize(Math.max(0, Math.round(this.speedBack.width * f)), this.speedBack.height);
    this.speedBar.setFillStyle(f > 0.5 ? C.greenN : f > 0.2 ? C.yellowN : C.redN);
  }

  // ───────────────────────────── Estaciones ─────────────────────────────

  private bgKey(scene: string): string {
    return `tri-bg-${scene}${this.variant}`;
  }

  private fgKey(scene: string): string {
    return `tri-fg-${scene}${this.variant}`;
  }

  private worldAdd<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.worldObjs.add(o);
    this.uiCam?.ignore(o);
    return o;
  }

  private uiAdd<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.sceneCam.ignore(o);
    return o;
  }

  /**
   * Recortes de SAMPLE: un frame (`cropFrameName`) en la textura @2048 del fondo (y otro en la del primer plano, que
   * se pinta encima). Sin RenderTexture: la imagen del recorte es la misma textura, escalada nearest (pixelArt).
   * `st.crop` va en % del mundo (como `bounds`), no en px del maestro: se pasa a px de la textura con su tamaño real.
   * Ojo: añadir un frame cambia el frame por defecto de la textura (ver BASE).
   */
  private buildCrops(): void {
    for (const st of this.model.run.stations) {
      if (st.kind !== 'sample' || !st.crop) continue;
      const keys = [`tri-bg-${st.scene}${CROP_VARIANT}`, ...(FOREGROUND.has(st.scene) ? [`tri-fg-${st.scene}${CROP_VARIANT}`] : [])];
      for (const key of keys) {
        if (!this.textures.exists(key)) continue;
        const tex = this.textures.get(key);
        if (tex.has(cropFrameName(st))) continue;
        const src = tex.source[0];
        const cx = Phaser.Math.Clamp(Math.round((st.crop.x / 100) * src.width), 0, src.width - 8);
        const cy = Phaser.Math.Clamp(Math.round((st.crop.y / 100) * src.height), 0, src.height - 8);
        const cw = Phaser.Math.Clamp(Math.round((st.crop.w / 100) * src.width), 8, src.width - cx);
        const ch = Phaser.Math.Clamp(Math.round((st.crop.h / 100) * src.height), 8, src.height - cy);
        tex.add(cropFrameName(st), 0, cx, cy, cw, ch);
      }
    }
  }

  private showStation(i: number): void {
    this.shown = i;
    this.locked = false;
    const st = this.model.run.stations[i];
    if (!st) return;
    const sceneId = st.kind === 'relapse' ? RELAPSE_SCENE : st.scene;
    this.bg.setTexture(this.bgKey(sceneId), BASE);
    const fgKey = this.fgKey(sceneId);
    this.fg.setVisible(FOREGROUND.has(sceneId) && this.textures.exists(fgKey));
    if (this.fg.visible) this.fg.setTexture(fgKey, BASE);
    this.velocity = 0;
    if (st.kind === 'sample') {
      this.cardTitle.setText(t('triage.findSample'));
      this.cardText.setText('');
      this.cropImg.setTexture(`tri-bg-${st.scene}${CROP_VARIANT}`, cropFrameName(st));
      const fgKey2 = `tri-fg-${st.scene}${CROP_VARIANT}`;
      const hasFg = FOREGROUND.has(st.scene) && this.textures.exists(fgKey2) && this.textures.get(fgKey2).has(cropFrameName(st));
      if (hasFg) this.cropFg.setTexture(fgKey2, cropFrameName(st));
      this.cropFg.setData('on', hasFg);
    } else if (st.kind === 'symptom') {
      this.cardTitle.setText(t('triage.patientSays'));
      this.cardText.setText(quoted(st.phrase ?? ''));
      this.playVoice(cleanText(st.phrase ?? '') === null ? st.voice ?? null : null); // F12.8b: frase sustituida, sin voz
    } else {
      const rel = st as RelapseStation;
      this.cardTitle.setText(t('triage.chadSays'));
      this.cardText.setText(quoted(rel.fud));
      rel.options.forEach((o, k) => this.options[k].setText(triageText(o.text)).setEnabled(true));
      // F8.1: la entrada en RELAPSE habla siempre: la voz de la ronda si la tiene; si no, la entrada fija de Chad
      const entry = this.model.run.stations.findIndex((s) => s.kind === 'relapse') === i;
      this.playVoice(rel.fudVoice ?? (entry ? VOICE_RELAPSE : null));
    }
    if (this.W) this.layout(this.W, this.H);
  }

  private toggleMute(): void {
    const m = !this.audio.isMuted();
    this.audio.setMuted(m);
    this.muteBtn.setText(m ? t('triage.off') : t('triage.snd'));
    // Al activar el sonido a mitad de carrera: lo que no se descargó en silencio
    if (!m) this.audio.prefetch(this, this.model.run.stations.some((s) => s.kind === 'relapse'));
  }

  /** Voz con ducking: la música baja mientras suena (y vuelve al acabar o al cortarla). */
  private playVoice(key: string | null): void {
    this.currentVoice?.stop();
    this.currentVoice = null;
    this.audio.voiceEnded();
    if (!key || !this.cache.audio.exists(key) || this.audio.isMuted()) return;
    try {
      const v = this.sound.add(key, { volume: 0.9 });
      this.currentVoice = v;
      const done = () => {
        if (this.currentVoice !== v) return;
        this.currentVoice = null;
        this.audio.voiceEnded();
        v.destroy();
      };
      v.once('complete', done);
      v.once('stop', done);
      this.audio.voiceStarted(key);
      v.play();
    } catch { /* sin audio */ }
  }

  /** F1.4: tema y nivel según la estación que se ve, el reloj y la racha (triageMusic.js). */
  private updateMusic(t: number): void {
    const m = this.model;
    const st = m.run.stations[this.shown];
    this.audio.setMusic(musicFor({ phase: st?.kind === 'relapse' ? 'relapse' : 'race', remainingMs: m.remainingMs(t), streak: m.streak, hits: m.score.hits }));
  }

  private sfx(key: string): void {
    if (this.cache.audio.exists(key)) this.sound.play(key, { volume: 0.5 });
  }

  /**
   * F1.4: música del juego (iMUSE: MusicManager) en vez del bucle suelto; el primer nivel se descarga sin bloquear el
   * inicio y el resto en segundo plano. Voz del arranque si la primera estación no habla.
   */
  private startMusic(): void {
    this.updateMusic(this.model.now());
    this.time.delayedCall(1500, () => { if (this.sys.isActive()) this.audio.prefetch(this, this.model.run.stations.some((s) => s.kind === 'relapse')); });
    const first = this.model.run.stations[0];
    // F8.1: un SYMPTOM con redacción nueva (sin voz) tampoco habla → también suena la del arranque
    const speaks = first?.kind === 'symptom' && !!first.voice;
    if (first && !speaks) this.time.delayedCall(500, () => { if (this.sys.isActive() && this.shown === 0) this.playVoice(VOICE_START); });
  }

  // ───────────────────────────── Entrada ─────────────────────────────

  private inView(x: number, y: number): boolean {
    const v = this.view;
    return x >= v.x && x < v.x + v.w && y >= v.y && y < v.y + v.h;
  }

  private onDown(p: Phaser.Input.Pointer): void {
    const st = this.model.run.stations[this.shown];
    if (!st || st.kind === 'relapse' || this.ending) return;
    if (!this.inView(p.x, p.y)) return;
    this.drag = { id: p.id, x0: p.x, y0: p.y, lastX: p.x, lastT: performance.now(), moved: 0 };
    this.velocity = 0;
  }

  private onMove(p: Phaser.Input.Pointer): void {
    const d = this.drag;
    if (!d || d.id !== p.id || !p.isDown) return;
    d.moved = Math.max(d.moved, Math.hypot(p.x - d.x0, p.y - d.y0));
    const now = performance.now();
    const dx = p.x - d.lastX;
    if (this.scrollable && d.moved >= TAP_SLOP) {
      this.scrollBy(-dx);
      const dt = Math.max(1, now - d.lastT);
      this.velocity = 0.7 * this.velocity + 0.3 * (dx / dt);
    }
    d.lastX = p.x;
    d.lastT = now;
  }

  private onUp(p: Phaser.Input.Pointer): void {
    const d = this.drag;
    if (!d || d.id !== p.id) return;
    this.drag = null;
    if (d.moved >= TAP_SLOP) {
      if (performance.now() - d.lastT > 80) this.velocity = 0;
      return;
    }
    this.velocity = 0;
    const w = this.screenToWorld(d.x0, d.y0);
    this.sceneTap(w.x, w.y, d.x0, d.y0);
  }

  /** Desplaza la escena `dxScreen` px de pantalla (positivo = ver más a la derecha). */
  private scrollBy(dxScreen: number): void {
    const max = this.maxScroll();
    if (max <= 0) return;
    const sx = Phaser.Math.Clamp(this.sceneCam.scrollX + dxScreen / this.zoom, 0, max);
    if (sx === 0 || sx === max) this.velocity = 0;
    this.model.pan = sx / max;
    this.applyScroll();
  }

  private maxScroll(): number {
    return Math.max(0, this.texW - this.view.w / this.zoom);
  }

  private applyScroll(): void {
    const max = this.maxScroll();
    this.sceneCam.setScroll(Math.round(max * this.model.pan * 100) / 100, 0);
    if (this.scrollable) {
      const tw = Math.max(16, Math.round(this.stripBack.width * (this.view.w / this.zoom) / this.texW));
      this.stripThumb.setSize(tw, this.stripBack.height);
      this.stripThumb.x = Math.round(this.stripBack.x + (this.stripBack.width - tw) * this.model.pan);
    }
  }

  /** Pantalla → % del mundo. */
  private screenToWorld(x: number, y: number): { x: number; y: number } {
    const tx = this.sceneCam.scrollX + (x - this.view.x) / this.zoom;
    const ty = this.sceneCam.scrollY + (y - this.view.y) / this.zoom;
    return { x: (tx / this.texW) * 100, y: (ty / this.texH) * 100 };
  }

  /** % del mundo → pantalla (para el feedback y el gancho de pruebas). */
  worldToScreen(xPct: number, yPct: number): { x: number; y: number; visible: boolean } {
    const x = this.view.x + ((xPct / 100) * this.texW - this.sceneCam.scrollX) * this.zoom;
    const y = this.view.y + ((yPct / 100) * this.texH - this.sceneCam.scrollY) * this.zoom;
    return { x, y, visible: this.inView(x, y) };
  }

  /** Toque en la escena (real o del gancho de pruebas): mismo camino. */
  private sceneTap(xPct: number, yPct: number, sx: number, sy: number): TapOutcome | null {
    const st = this.model.run.stations[this.shown];
    if (this.locked || this.ending || !st || st.kind === 'relapse' || this.model.current !== this.shown) return null;
    const out = this.model.tapWorld(xPct, yPct);
    if (out.kind === 'ignored') return out;
    this.events4v?.push(tapEvent(out.event, out.kind === 'hit'));
    const spot = st as SpotStation;
    if (out.kind === 'hit') {
      this.sfx(SFX_HIT);
      this.audio.stinger(this, 'item');
      this.flashBounds(spot, C.greenN);
      this.floatText(sx, sy, `+${out.points}`, C.green);
      this.advance();
    } else {
      this.sfx(SFX_MISS);
      this.missMark(xPct, yPct);
      this.floatText(sx, sy, `-${out.penalty}`, C.red);
      this.sceneCam.shake(140, 0.006);
      if (out.closed) {
        this.audio.stinger(this, 'fail');
        this.flashBounds(spot, C.yellowN);
        this.revealPan(spot);
        this.advance(SWAP_MS + 300);
      }
    }
    return out;
  }

  private onPick(i: number): TapOutcome | null {
    const st = this.model.run.stations[this.shown];
    if (this.locked || this.ending || !st || st.kind !== 'relapse' || this.model.current !== this.shown) return null;
    const out = this.model.pickOption(i);
    if (out.kind === 'ignored') return out;
    this.events4v?.push(tapEvent(out.event, out.kind === 'hit'));
    const rel = st as RelapseStation;
    this.options.forEach((b) => b.setEnabled(false));
    this.options[rel.correct].bg.setFillStyle(0x1f5a30);
    const b = this.options[i].bg;
    if (out.kind === 'hit') {
      this.audio.stinger(this, 'puzzle');
      this.floatText(b.x + b.width / 2, b.y, `+${out.points}`, C.green);
    } else {
      this.audio.stinger(this, 'fail');
      b.setFillStyle(0x6a1f28);
      this.floatText(b.x + b.width / 2, b.y, `-${out.penalty}`, C.red);
    }
    this.playVoice(rel.options[i].voice);
    this.advance(SWAP_MS + 200);
    return out;
  }

  /** Tras cerrar una estación: breve pausa de la vista y la siguiente (o el resultado). */
  private advance(ms = SWAP_MS): void {
    this.locked = true;
    this.time.delayedCall(ms, () => {
      if (this.ending) return;
      if (this.model.finished) { this.finish(); return; }
      this.options.forEach((b) => b.bg.setFillStyle(C.panel2N));
      this.showStation(this.model.current);
    });
  }

  private finish(): void {
    if (this.ending) return;
    this.ending = true;
    this.currentVoice?.stop();
    const r = this.model.result();
    this.events4v?.push(endEvent({ t: this.model.finishedAt ?? this.model.now(), score: r.score, hits: r.hits, misses: r.misses, completed: r.completed }));
    this.events4v?.flush();
    // F12.6b: en una sala la sesión guardada no se cierra hasta que el resultado está entregado (RoomScene): si se
    // recarga antes, la partida vuelve con sus toques y se entrega otra vez
    const room = this.model.room;
    if (!room) this.closeSaved();
    this.time.delayedCall(250, () => (room
      ? this.scene.start('RoomScene', { roomId: room, model: this.model })
      : this.scene.start('TriageResultScene', { model: this.model })));
  }

  // ───────────────────────────── Feedback ─────────────────────────────

  private flashBounds(st: SpotStation, color: number): void {
    const b = st.bounds;
    const r = this.worldAdd(this.add.rectangle((b.x / 100) * this.texW, (b.y / 100) * this.texH, (b.w / 100) * this.texW, (b.h / 100) * this.texH, color, 0.35)
      .setOrigin(0, 0).setStrokeStyle(Math.max(2, 3 / this.zoom), color));
    this.tweens.add({ targets: r, alpha: 0, delay: 150, duration: 350, onComplete: () => r.destroy() });
  }

  private missMark(xPct: number, yPct: number): void {
    const c = this.worldAdd(this.add.circle((xPct / 100) * this.texW, (yPct / 100) * this.texH, 14 / this.zoom, C.redN, 0.45)
      .setStrokeStyle(Math.max(2, 3 / this.zoom), C.redN));
    this.tweens.add({ targets: c, alpha: 0, duration: 450, onComplete: () => c.destroy() });
  }

  /** Al 3.er fallo, si la escena se desplaza (vertical u horizontal), centra el objetivo revelado. */
  private revealPan(st: SpotStation): void {
    if (!this.scrollable) return;
    const max = this.maxScroll();
    const cx = ((st.bounds.x + st.bounds.w / 2) / 100) * this.texW;
    this.model.pan = Phaser.Math.Clamp((cx - this.view.w / this.zoom / 2) / max, 0, 1);
    this.applyScroll();
  }

  private floatText(x: number, y: number, s: string, color: string): void {
    const t = this.uiAdd(txt(this, s, Math.max(16, this.basePx() + 2), color).setOrigin(0.5, 1).setStroke('#000000', 4));
    // F5.1: el margen es medio ancho del propio texto (un «+2420» ancho se salía 2 px con el margen fijo de 40)
    const half = Math.max(40, Math.ceil(t.width / 2) + 4);
    t.setPosition(Phaser.Math.Clamp(x, half, this.W - half), Phaser.Math.Clamp(y, 40, this.H - 10));
    this.tweens.add({ targets: t, y: t.y - 36, alpha: 0, duration: 650, onComplete: () => t.destroy() });
  }

  // ───────────────────────────── Layout ─────────────────────────────

  private onResize(size: Phaser.Structs.Size): void {
    this.safeLayout(size.width, size.height);
  }

  /**
   * Recoloca sin dejar que un tamaño de paso (un RESIZE con la ventana a medio girar, de pocos px) rompa la escena:
   * los tamaños diminutos se saltan y, si `layout` falla, `update()` lo reintenta cuando el tamaño real no coincide
   * con el último colocado (visto en el CI: «wordWrapWidth < a single character» dejaba el panel en negro).
   */
  private safeLayout(width: number, height: number): void {
    if (!(width >= MIN_LAYOUT && height >= MIN_LAYOUT)) return;
    try {
      this.layout(width, height);
      this.laidW = width;
      this.laidH = height;
    } catch (err) {
      this.laidW = -1;
      console.warn('[triage] layout', err);
    }
  }

  private basePx(): number {
    return Phaser.Math.Clamp(Math.round(Math.min(this.W, this.H) / 46), MIN_TEXT, 22);
  }

  /** Recoloca y reescala TODO para el tamaño de ventana; no toca el estado de la carrera. */
  layout(width: number, height: number): void {
    this.W = width;
    this.H = height;
    this.uiCam.setSize(width, height);
    this.orientation = height > width ? 'portrait' : 'landscape';
    const ins = safeInsets();
    const area: Rect = { x: ins.left, y: ins.top, w: width - ins.left - ins.right, h: height - ins.top - ins.bottom };
    const st = this.model.run.stations[this.shown];
    const px = this.basePx();
    const pad = 8;
    for (const t of [this.tTimer, this.tProgress, this.tStreak, this.tScore]) t.setFontSize(px);
    this.cardTitle.setFontSize(px);
    this.muteBtn.label.setFontSize(MIN_TEXT);

    const relapse = st?.kind === 'relapse';
    this.options.forEach((b) => b.setVisible(relapse));
    this.cropImg.setVisible(st?.kind === 'sample');
    this.cropFg.setVisible(st?.kind === 'sample' && this.cropFg.getData('on') === true);
    this.cropFrame.setVisible(st?.kind === 'sample');
    this.shade.setVisible(relapse);
    this.panelFrame.setVisible(!relapse);

    if (relapse) {
      this.layoutRelapse(area, px, pad);
    } else if (this.orientation === 'portrait') {
      // HUD fino arriba, escena a todo el ancho, franja de posición y tarjeta debajo
      const hud: Rect = { x: area.x, y: area.y, w: area.w, h: MIN_TOUCH + 14 };
      this.layoutHud(hud, px, pad, 'row');
      // F1.6: si la frase no cabe ni a 14 px, la escena cede alto a la tarjeta (nunca se recorta el texto)
      const place = (i: number, s: Station | undefined): boolean => {
        const sceneH = Math.round(Phaser.Math.Clamp(area.h * CARD_SHARE_PORTRAIT[i], 160, area.h - hud.h - 150));
        this.panel = { x: area.x, y: hud.y + hud.h, w: area.w, h: sceneH };
        this.fitScene(true);
        const stripY = this.panel.y + this.panel.h + 4;
        this.stripBack.setPosition(area.x + pad, stripY).setSize(area.w - pad * 2, 8).setVisible(true);
        this.stripThumb.setPosition(area.x + pad, stripY).setSize(16, 8).setVisible(true);
        const cardY = stripY + 8 + pad;
        return this.layoutCard({ x: area.x + pad, y: cardY, w: area.w - pad * 2, h: area.y + area.h - pad - cardY }, px, s);
      };
      this.placeShared(CARD_SHARE_PORTRAIT.length, place, st);
    } else {
      // Escena a la izquierda (≈70 %), columna de estación a la derecha (HUD + tarjeta). La escena llena el alto
      // (menos la franja de posición) y se desplaza como en vertical, salvo que entera a lo ancho ya casi lo llene.
      // F1.6: si la frase no cabe ni a 14 px (la columna de 844x390 es estrecha), la escena cede ancho a la columna
      const place = (i: number, s: Station | undefined): boolean => {
        const sw = Math.round(area.w * SCENE_SHARE_LANDSCAPE[i]);
        const stripH = 8;
        this.panel = { x: area.x, y: area.y, w: sw, h: area.h - stripH - 4 };
        this.fitScene(false);
        const stripY = this.view.y + this.view.h + 4;
        this.stripBack.setPosition(this.view.x + pad, stripY).setSize(this.view.w - pad * 2, stripH).setVisible(this.scrollable);
        this.stripThumb.setPosition(this.view.x + pad, stripY).setSize(16, stripH).setVisible(this.scrollable);
        const col: Rect = { x: area.x + sw + pad, y: area.y + pad, w: area.w - sw - pad * 2, h: area.h - pad * 2 };
        const hud: Rect = { x: col.x, y: col.y, w: col.w, h: MIN_TOUCH * 2 + 16 };
        this.layoutHud(hud, px, 0, 'grid');
        return this.layoutCard({ x: col.x, y: hud.y + hud.h + pad, w: col.w, h: col.y + col.h - (hud.y + hud.h + pad) }, px, s);
      };
      this.placeShared(SCENE_SHARE_LANDSCAPE.length, place, st);
    }
    this.applyScroll();
  }

  /**
   * Reparto escena/tarjeta FIJO en toda la carrera (para este tamaño): el primero en que caben TODAS las frases de
   * SYMPTOM de la carrera, para que la escena no salte (70 → 64 %) de una estación a otra. Si la frase pintada no
   * cabe aun así (p. ej. previewPhrase de QA con una frase de fuera de la carrera), cede más sitio solo para ella.
   */
  private placeShared(n: number, place: (i: number, s: Station | undefined) => boolean, st: Station | undefined): void {
    const run = this.model.run;
    const key = `${this.W}x${this.H}`;
    if (this.shareFix?.run !== run || this.shareFix.key !== key) {
      const symptoms = run.stations.filter((s) => s.kind === 'symptom');
      const keep = this.cardText.text;
      let idx = 0;
      if (symptoms.length) {
        for (; idx < n - 1; idx++) {
          if (symptoms.every((s) => { this.cardText.setText(quoted((s as { phrase?: string }).phrase ?? '')); return place(idx, s); })) break;
        }
      }
      this.cardText.setText(keep);
      this.shareFix = { run, key, idx };
    }
    for (let i = this.shareFix.idx; i < n; i++) if (place(i, st) || i === n - 1) break;
  }

  /**
   * Coloca la cámara de escena: llena el alto del panel (zoom = alto del panel / alto de la textura) y se desplaza en
   * horizontal. En horizontal, si la escena entera a lo ancho ya ocupa ≥ FIT_WHOLE del alto del panel, va entera.
   */
  private fitScene(portrait: boolean): void {
    const p = this.panel;
    const whole = Math.min(p.w / this.texW, p.h / this.texH);
    if (portrait || this.texH * whole < p.h * FIT_WHOLE) {
      this.zoom = p.h / this.texH;
      const visW = Math.min(p.w, this.texW * this.zoom);
      this.view = { x: p.x + Math.round((p.w - visW) / 2), y: p.y, w: Math.round(visW), h: p.h };
    } else {
      this.zoom = Math.min(p.w / this.texW, p.h / this.texH);
      const w = Math.floor(this.texW * this.zoom);
      const h = Math.floor(this.texH * this.zoom);
      this.view = { x: p.x + Math.round((p.w - w) / 2), y: p.y + Math.round((p.h - h) / 2), w, h };
    }
    this.scrollable = this.maxScrollFor(this.view.w) > 1;
    this.sceneCam.setViewport(this.view.x, this.view.y, this.view.w, this.view.h).setZoom(this.zoom);
    this.panelFrame.setPosition(this.view.x, this.view.y).setSize(this.view.w, this.view.h);
  }

  private maxScrollFor(viewW: number): number {
    return Math.max(0, this.texW - viewW / this.zoom);
  }

  private layoutHud(r: Rect, px: number, pad: number, mode: 'row' | 'grid'): void {
    this.hudBg.setPosition(r.x, r.y).setSize(r.w, r.h).setVisible(true);
    const bar = 6;
    if (mode === 'row') {
      const rowH = r.h - bar - 8;
      const cy = r.y + Math.round(rowH / 2) + 2;
      this.muteBtn.place(r.x + r.w - pad - MIN_TOUCH - 20, r.y + 2, MIN_TOUCH + 20, MIN_TOUCH);
      const left = r.x + pad;
      const right = r.x + r.w - pad - MIN_TOUCH - 20 - pad;
      this.tTimer.setOrigin(0, 0.5).setPosition(left, cy);
      this.tProgress.setOrigin(0, 0.5).setPosition(left + this.tTimer.width + px * 1.2, cy);
      this.tStreak.setOrigin(0, 0.5).setPosition(this.tProgress.x + Math.max(this.tProgress.width, px * 3) + px * 1.2, cy);
      this.tScore.setOrigin(1, 0.5).setPosition(right, cy);
      this.speedBack.setPosition(r.x + pad, r.y + r.h - bar - 4).setSize(r.w - pad * 2, bar);
    } else {
      const row = MIN_TOUCH;
      this.muteBtn.place(r.x + r.w - MIN_TOUCH - 20, r.y + 2, MIN_TOUCH + 20, MIN_TOUCH);
      this.tTimer.setOrigin(0, 0.5).setPosition(r.x + 6, r.y + row / 2 + 2);
      this.tScore.setOrigin(1, 0.5).setPosition(r.x + r.w - MIN_TOUCH - 30, r.y + row / 2 + 2);
      this.tProgress.setOrigin(0, 0.5).setPosition(r.x + 6, r.y + row * 1.5 + 2);
      this.tStreak.setOrigin(1, 0.5).setPosition(r.x + r.w - 6, r.y + row * 1.5 + 2);
      this.speedBack.setPosition(r.x + 6, r.y + r.h - bar - 4).setSize(r.w - 12, bar);
    }
    this.speedBar.setPosition(this.speedBack.x, this.speedBack.y).setSize(this.speedBack.width, bar);
  }

  /** Coloca la tarjeta; false si la frase no cabe ni a 14 px con el interlineado mínimo (el llamador le da más sitio). */
  private layoutCard(r: Rect, px: number, st: Station | undefined): boolean {
    this.cardBg.setVisible(true).setPosition(r.x, r.y).setSize(r.w, Math.max(10, r.h));
    const inner = 10;
    this.cardTitle.setOrigin(0, 0).setWordWrapWidth(Math.max(MIN_WRAP, r.w - inner * 2), true).setPosition(r.x + inner, r.y + inner).setVisible(true);
    const top = this.cardTitle.y + this.cardTitle.height + inner;
    const avail = r.y + r.h - inner - top;
    this.cardText.setVisible(false);
    if (st?.kind === 'sample') {
      const side = Math.max(48, Math.min(r.w - inner * 2, avail));
      this.cropImg.setDisplaySize(side, side).setPosition(Math.round(r.x + r.w / 2), Math.round(top + side / 2));
      this.cropFg.setDisplaySize(side, side).setPosition(this.cropImg.x, this.cropImg.y);
      this.cropFrame.setPosition(this.cropImg.x, this.cropImg.y).setSize(side + 6, side + 6);
    } else if (st) {
      // La frase: la mayor fuente (≥ 14) que quepa en la tarjeta. F1.3: en vertical la tarjeta es ancha y alta (la
      // frase a 16 px dejaba media tarjeta vacía): se parte de ~ancho/16 (hasta 24 px)
      const wrapW = Math.max(MIN_WRAP, r.w - inner * 2);
      const fits = (f: number, ls: number): boolean => {
        this.cardText.setFontSize(f).setLineSpacing(ls).setWordWrapWidth(wrapW, true);
        return this.cardText.height <= avail;
      };
      let f = Math.max(MIN_TEXT, px + 2, Math.min(24, Math.round(r.w / 16)));
      for (; f > MIN_TEXT; f--) if (fits(f, Math.round(f * 0.5))) break;
      let ls = Math.round(f * 0.5);
      let ok = fits(f, ls);
      // F1.6: a 14 px y aún no cabe: se aprieta el interlineado (hasta MIN_LINE_GAP) antes de pedir más sitio
      while (!ok && ls > MIN_LINE_GAP) ok = fits(f, --ls);
      this.cardText.setOrigin(0, 0).setPosition(r.x + inner, top).setVisible(true).setColor(C.white);
      return ok;
    }
    return true;
  }

  private layoutRelapse(area: Rect, px: number, pad: number): void {
    // Fondo: la piscina de Chad oscurecida, cubriendo la ventana
    this.zoom = Math.max(area.w / this.texW, area.h / this.texH, this.W / this.texW, this.H / this.texH);
    this.view = { x: 0, y: 0, w: this.W, h: this.H };
    this.scrollable = false;
    this.sceneCam.setViewport(0, 0, this.W, this.H).setZoom(this.zoom);
    this.model.pan = 0.5;
    this.shade.setPosition(0, 0).setSize(this.W, this.H);
    this.stripBack.setVisible(false);
    this.stripThumb.setVisible(false);
    const hud: Rect = { x: area.x, y: area.y, w: area.w, h: MIN_TOUCH + 14 };
    this.layoutHud(hud, px, pad, 'row');
    const colW = Math.min(area.w - pad * 2, 900);
    const x = Math.round(area.x + (area.w - colW) / 2);
    let y = hud.y + hud.h + pad;
    const bottom = area.y + area.h - pad;
    // Se busca la mayor fuente que deja caber FUD + 4 réplicas
    let f = Math.max(MIN_TEXT, px);
    const gap = 8;
    const measure = (font: number): number => {
      this.cardTitle.setFontSize(font);
      this.cardText.setFontSize(font).setLineSpacing(Math.round(font * 0.45)).setWordWrapWidth(Math.max(MIN_WRAP, colW - 20), true);
      let h = this.cardTitle.height + 6 + this.cardText.height + 12 + 20;
      for (const b of this.options) h += b.place(x, 0, colW, MIN_TOUCH, font) + gap;
      return h;
    };
    for (; f > MIN_TEXT; f--) if (measure(f) <= bottom - y) break;
    const total = measure(f);
    const cardH = this.cardTitle.height + 6 + this.cardText.height + 20;
    this.cardBg.setVisible(true).setPosition(x, y).setSize(colW, cardH);
    this.cardTitle.setOrigin(0, 0).setPosition(x + 10, y + 10).setVisible(true);
    this.cardText.setOrigin(0, 0).setPosition(x + 10, this.cardTitle.y + this.cardTitle.height + 6).setVisible(true).setColor(C.yellow);
    y += cardH + 12;
    // Si sobra alto, las réplicas bajan un poco (zona del pulgar)
    const spare = Math.max(0, bottom - (hud.y + hud.h + pad) - total);
    y += Math.round(spare * 0.4);
    for (const b of this.options) y += b.place(x, y, colW, MIN_TOUCH, f) + gap;
  }

  // ───────────────────────────── Gancho de pruebas ─────────────────────────────

  private fpsMedian(): number {
    if (!this.frameMs.length) return 0;
    const s = [...this.frameMs].sort((a, b) => a - b);
    return Math.round((1000 / s[Math.floor(s.length / 2)]) * 10) / 10;
  }

  uiBounds(): UiBound[] {
    const out: UiBound[] = [];
    const st = this.model.run.stations[this.shown];
    for (const [id, t] of [['timer', this.tTimer], ['progress', this.tProgress], ['streak', this.tStreak], ['score', this.tScore], ['card-title', this.cardTitle], ['card-text', this.cardText]] as const) {
      if (t.visible && t.text) out.push(textBound(id, t));
    }
    out.push(this.muteBtn.bound());
    if (this.cardBg.visible) out.push({ id: 'card', kind: 'area', x: this.cardBg.x, y: this.cardBg.y, w: this.cardBg.width, h: this.cardBg.height });
    if (st?.kind === 'relapse') this.options.forEach((b) => out.push(b.bound()));
    else {
      out.push({ id: 'scene', kind: 'area', ...this.view });
      if (st?.kind === 'sample') {
        const b = this.cropImg.getBounds();
        out.push({ id: 'crop', kind: 'area', x: b.x, y: b.y, w: b.width, h: b.height });
      }
    }
    return out;
  }

  private registerHook(): void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- getters del gancho de pruebas
    const scene = this;
    funticoHook().triage = {
      scene,
      get run() { return scene.model.run; },
      get taps() { return [...scene.model.taps]; },
      /** F3.3: carrera reanudada, id de sesión guardada y registro del Verifier persistido. */
      get resumed() { return !!scene.resumeData; },
      get sessionId() { return scene.sessionId; },
      get eventLog() { return [...scene.eventLog]; },
      state() {
        const m = scene.model;
        const st = m.station;
        return {
          index: m.current,
          shown: scene.shown,
          ready: !scene.locked && !scene.ending && scene.shown === m.current,
          kind: st?.kind ?? null,
          obj: st?.obj ?? null,
          scene: st ? (st.kind === 'relapse' ? RELAPSE_SCENE : st.scene) : null,
          remainingMs: m.remainingMs(),
          elapsedMs: m.now(),
          score: m.score.score,
          raw: m.score.raw,
          streak: m.streak,
          misses: m.misses,
          orientation: scene.orientation,
          taps: m.taps.length,
          finished: m.finished,
          pan: m.pan,
          scrollable: scene.scrollable,
          view: { ...scene.view },
          zoom: scene.zoom,
          variant: scene.variant,
        };
      },
      /** Toque en % del mundo por el MISMO camino que un toque real (sin arrastre). */
      tapWorld(xPct: number, yPct: number) {
        const s = scene.worldToScreen(xPct, yPct);
        return scene.sceneTap(xPct, yPct, s.x, s.y);
      },
      pickOption(i: number) { return scene.onPick(i); },
      worldToScreen(xPct: number, yPct: number) { return scene.worldToScreen(xPct, yPct); },
      uiBounds() { return scene.uiBounds(); },
      fps() { return scene.fpsMedian(); },
      /** F1.4: estado del audio (tema/nivel pedidos, pista que suena, ducking, silencio, historial) */
      get audio() { return scene.audio.state(); },
      audioRms() { return scene.audio.rms(); },
      audioStream() { return scene.audio.audioStream(); },
      /**
       * F1.6 (QA): pinta en la tarjeta de la estación SYMPTOM mostrada la frase `en` (clave inglesa del catálogo,
       * traducida como en el juego) y recoloca. Solo en simulado y solo pintado: el modelo y la carrera no cambian.
       */
      previewPhrase(en: string) {
        const bridge = scene.registry.get(REG.bridge) as FunticoBridge | undefined;
        if (bridge?.mode !== 'mock' || scene.model.run.stations[scene.shown]?.kind !== 'symptom') return false;
        scene.cardText.setText(quoted(en));
        scene.layout(scene.W, scene.H);
        return true;
      },
      /** F1.4 (QA): adelanta el reloj de la carrera `ms` (solo en simulado: en live no hace nada). */
      warp(ms: number) {
        const bridge = scene.registry.get(REG.bridge) as FunticoBridge | undefined;
        if (bridge?.mode !== 'mock') return false;
        scene.clockSkew += Math.max(0, ms);
        scene.startedWallMs -= Math.max(0, ms); // F3.3: el estado guardado ve el mismo reloj
        scene.persist();
        return true;
      },
    };
  }
}

/** Nombre del frame del recorte: por sus coordenadas (las texturas sobreviven a la escena y otra semilla, en la misma
 *  estación, trae otro recorte). */
function cropFrameName(st: SpotStation): string {
  const c = st.crop;
  return c ? `crop-${c.x}_${c.y}_${c.w}_${c.h}` : 'crop-none';
}

function voicesOf(st: Station): string[] {
  if (st.kind === 'relapse') return [st.fudVoice, ...st.options.map((o) => o.voice)].filter((v): v is string => !!v);
  return st.voice ? [st.voice] : [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function funticoHook(): Record<string, any> {
  const w = window as unknown as { __funtico?: Record<string, unknown> };
  w.__funtico ??= {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return w.__funtico as Record<string, any>;
}
