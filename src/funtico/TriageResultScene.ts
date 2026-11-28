/**
 * F1.2 (plan FUNTICO_ADVENTURE): resultado de Triage. `scoreRun` con el registro de toques, envío por el puente
 * (`CompletePractice`, simulado en modo mock) y Hall of Fame con la posición del jugador. PLAY AGAIN y MENU.
 * F2.2 (cliente): en live el envío lleva `RunId` = el de `run/start` y `GameEvents` = cabecera + toques
 * (`gameEventsFor`). La puntuación que se enseña es la de `scoreRun` local, la misma función que recalcula el servidor
 * (el SDK no devuelve el cuerpo de la respuesta). Si el envío falla: mensaje claro; RETRY SEND solo si no llegó (red).
 */
import { t } from './i18n';
import Phaser from 'phaser';
import type { FunticoBridge, FunticoError } from './FunticoBridge';
import type { TriageModel } from './triage/TriageModel';
import type { ScoreResult } from './triage/triage';
import { Button, C, MIN_TEXT, REG, safeInsets, textBound, txt, type UiBound } from './ui';
import { funticoHook } from './TriageScene';
import { startTriage } from './FunticoMenuScene';
import { addTriageRun } from './history';
import { catalogId } from './triage/triage.js';
import type { TriageCatalog } from './triage/triage';
import catalog from './triage/catalog.json';
import { gameEventsFor } from './triage/verifierEvents';
import { TriageAudio, VOICE_BAD, VOICE_GOOD, voiceUrl } from './triage/TriageAudio';
import { isGoodResult, musicFor } from './triage/triageMusic.js';


/** Mensaje para el jugador si CompletePractice falla en live. `retry` = el envío no llegó (se puede reintentar). */
export function submitErrorText(e: FunticoError): { text: string; retry: boolean } {
  if (e.code === 'network' && !e.serverCode) return { text: t('result.err.network'), retry: true };
  switch (e.serverCode) {
    case 'run_expired': return { text: t('result.err.expired'), retry: false };
    case 'run_closed': return { text: t('result.err.closed'), retry: false };
    case 'catalog_mismatch': return { text: t('result.err.catalog'), retry: false };
    case 'triage_unconfigured': return { text: t('result.err.unconfigured'), retry: false };
    default: break;
  }
  if (e.serverCode) return { text: t('result.err.rejected', { code: e.serverCode }), retry: false };
  return { text: t('result.err.other'), retry: false };
}

/** F5.1a: claves de i18n (`result.kind.sample`…). */
const kindText = (k: string): string => t(`result.kind.${k}`);

export class TriageResultScene extends Phaser.Scene {
  private model!: TriageModel;
  private result!: ScoreResult;
  private head!: Phaser.GameObjects.Text;
  private big!: Phaser.GameObjects.Text;
  private stats!: Phaser.GameObjects.Text;
  private breakdown!: Phaser.GameObjects.Text;
  private hofTitle!: Phaser.GameObjects.Text;
  private hof!: Phaser.GameObjects.Text;
  private again!: Button;
  private menu!: Button;
  /** F1.5: botón al Hall of Fame a pantalla completa (sustituye al top 5 incrustado). */
  private hofBtn!: Button;
  private recorded = false;
  private retrySend = false;
  private sendError: FunticoError | null = null;
  /** F1.4: buen resultado (triunfo) y desde cuándo se enseña (para volver a la calma tras el triunfo) */
  private good = false;
  private shownAt = 0;
  private voice: Phaser.Sound.BaseSound | null = null;
  private submitted: { ok: boolean; rank: number | null; inHof: boolean; hof: Array<{ name: string; points: number; rank: number; me: boolean }> } | null = null;

  constructor() {
    super('TriageResultScene');
  }

  init(data: { model: TriageModel }): void {
    this.model = data.model;
    this.result = data.model.result();
    this.submitted = null;
    this.retrySend = false;
    this.sendError = null;
    this.recorded = false;
  }

  create(): void {
    const r = this.result;
    this.good = isGoodResult({ hits: r.hits, stations: this.model.run.stations.length });
    this.shownAt = performance.now();
    this.startAudio();
    const n = this.model.run.stations.length;
    this.head = txt(this, r.completed ? t('result.complete') : t('result.timeUp'), MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.big = txt(this, String(r.score), 40, C.yellow, 'center').setOrigin(0.5, 0);
    this.stats = txt(this, [
      t('result.hits', { hits: r.hits, n, misses: r.misses }),
      t('result.bonus', { n: r.leftoverBonus }),
      t('result.streak', { n: this.model.bestStreak }),
    ].join('\n'), MIN_TEXT, C.white, 'center').setOrigin(0.5, 0);
    // F5.1a: el relleno de columnas crece si la traducción es más larga (en inglés queda en 7 y 5, como antes)
    const kindW = Math.max(7, ...['sample', 'symptom', 'relapse'].map((k) => kindText(k).length));
    const resW = Math.max(5, t('result.cured').length, t('result.lost').length);
    this.breakdown = txt(this, r.stations.map((s) => {
      const res = s.closedAt === null ? '----' : s.hit ? t('result.cured') : t('result.lost');
      return `${s.i + 1} ${kindText(s.kind).padEnd(kindW)} ${res.padEnd(resW)} ${String(s.points).padStart(5)}`;
    }).join('\n'), MIN_TEXT, C.lilac, 'left').setOrigin(0.5, 0);
    this.hofTitle = txt(this, t('hof.title'), MIN_TEXT, C.yellow, 'center').setOrigin(0.5, 0);
    this.hof = txt(this, t('result.sending'), MIN_TEXT, C.white, 'left').setOrigin(0.5, 0);
    this.again = new Button(this, 'play-again', t('result.playAgain'), () => {
      if (this.retrySend) void this.submit();
      else startTriage(this);
    }, { fill: 0x2a2450 });
    this.menu = new Button(this, 'menu', t('result.menu'), () => this.scene.start('FunticoMenuScene'));
    this.hofBtn = new Button(this, 'hall-of-fame', t('hof.title'), () => this.scene.start('HallOfFameScene', { from: 'FunticoMenuScene' }));
    this.hofBtn.setVisible(false);
    this.layout(this.scale.width, this.scale.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      this.voice?.stop();
      TriageAudio.peek(this.game)?.voiceEnded();
      delete funticoHook().result;
    });
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- getters del gancho de pruebas
    const scene = this;
    funticoHook().result = {
      score: r.score,
      result: r,
      taps: [...this.model.taps],
      run: this.model.run,
      get shownScore() { return Number(scene.big.text); },
      get submitted() { return scene.submitted; },
      get sendError() { return scene.sendError; },
      runId: this.model.runId,
      good: this.good,
      get audio() { return TriageAudio.peek(scene.game)?.state() ?? null; },
      uiBounds: () => this.uiBounds(),
    };
    void this.submit();
  }

  update(): void {
    // performance.now(): el reloj de la escena (this.time.now) empieza en 0 la primera vez y saltaba el triunfo
    TriageAudio.peek(this.game)?.setMusic(musicFor({ phase: 'result', good: this.good, resultMs: performance.now() - this.shownAt }));
  }

  /** F1.4: triunfo (o calma) en compás y una voz corta ya doblada según el resultado, con ducking. */
  private startAudio(): void {
    const audio = TriageAudio.peek(this.game);
    if (!audio) return;
    audio.setMusic(musicFor({ phase: 'result', good: this.good, resultMs: 0 }));
    if (audio.isMuted()) return;
    const key = this.good ? VOICE_GOOD : VOICE_BAD;
    const play = () => {
      if (!this.sys.isActive() || !this.cache.audio.exists(key) || audio.isMuted()) return;
      try {
        const v = this.sound.add(key, { volume: 0.9 });
        this.voice = v;
        const done = () => { if (this.voice === v) { this.voice = null; audio.voiceEnded(); v.destroy(); } };
        v.once('complete', done);
        v.once('stop', done);
        audio.voiceStarted(key);
        v.play();
      } catch { /* sin audio */ }
    };
    if (this.cache.audio.exists(key)) { this.time.delayedCall(600, play); return; }
    this.load.audio(key, voiceUrl(key));
    this.load.once(`filecomplete-audio-${key}`, () => this.time.delayedCall(300, play));
    this.load.start();
  }

  private async submit(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge) return;
    this.retrySend = false;
    this.again.setText(t('result.playAgain'));
    this.hofTitle.setText(t('hof.title'));
    this.hof.setText(t('result.sending'));
    await bridge.init();
    const live = bridge.mode === 'live';
    const runId = this.model.runId;
    const events = gameEventsFor(catalogId(catalog as unknown as TriageCatalog), this.model.taps);
    const sent = live && !runId
      ? { ok: false as const, error: { code: 'invalid' as const, message: 'live run without server runId' } }
      : await bridge.completePractice(this.result.score, runId ? { gameEvents: events, runId } : { gameEvents: events });
    if (!sent.ok && live) {
      if (!this.sys.isActive()) return;
      const why = submitErrorText(sent.error);
      this.sendError = sent.error;
      this.retrySend = why.retry;
      this.again.setText(why.retry ? t('result.retrySend') : t('result.playAgain'));
      this.hofTitle.setText(why.text);
      this.hof.setText('');
      this.submitted = { ok: false, rank: null, inHof: false, hof: [] };
      this.layout(this.scale.width, this.scale.height);
      return;
    }
    this.sendError = null;
    const u = await bridge.getUser();
    const h = await bridge.getHallOfFame({ period: 'monthly', limit: 5, gameMode: 'practice' });
    if (!this.sys.isActive()) return;
    const me = u.ok ? u.value.UserId : -1;
    // F1.5: historial local para «MY RESULTS» (una vez por carrera, aunque se reintente el envío)
    if (!this.recorded) {
      this.recorded = true;
      try {
        addTriageRun(localStorage, u.ok ? u.value.UserId : null, { score: this.result.score, at: Date.now(), completed: this.result.completed, hits: this.result.hits, misses: this.result.misses });
      } catch { /* sin almacén */ }
    }
    if (h.ok) {
      const top = h.value.leaderboard.slice(0, 5);
      const cur = h.value.currentPlayer ?? null;
      this.submitted = {
        ok: sent.ok,
        rank: cur?.rank ?? null,
        inHof: !!cur && cur.totalPoints >= this.result.score,
        hof: [...top, ...(cur && !top.some((e) => e.userId === me) ? [cur] : [])].map((e) => ({ name: e.displayName, points: e.totalPoints, rank: e.rank, me: e.userId === me })),
      };
      this.hofTitle.setText(cur ? t('result.you', { rank: cur.rank }) : t('hof.title'));
      this.hof.setText('');
      this.hofBtn.setVisible(true);
    } else {
      this.hof.setText(t('hof.unavailable'));
      this.submitted = { ok: sent.ok, rank: null, inHof: false, hof: [] };
    }
    this.layout(this.scale.width, this.scale.height);
  }

  private onResize(size: Phaser.Structs.Size): void {
    this.layout(size.width, size.height);
  }

  layout(width: number, height: number): void {
    this.cameras.main.setSize(width, height);
    const ins = safeInsets();
    const ax = ins.left;
    const aw = width - ins.left - ins.right;
    const ay = ins.top;
    const ah = height - ins.top - ins.bottom;
    const portrait = height > width;
    const base = Phaser.Math.Clamp(Math.round(Math.min(width, height) / 50), MIN_TEXT, 20);
    for (const t of [this.head, this.stats, this.breakdown, this.hofTitle, this.hof]) t.setFontSize(base).setLineSpacing(Math.round(base * 0.45));
    // Hall of Fame: el nombre cabe en el ancho disponible (fuente monoespaciada: 1 carácter ≈ 1 px de fuente)
    const hofW = portrait ? aw - 16 : aw * 0.56 - 16;
    this.renderHof(Phaser.Math.Clamp(Math.floor(hofW / base) - 11, 6, 18));
    this.hofTitle.setWordWrapWidth(hofW);
    this.big.setFontSize(Phaser.Math.Clamp(Math.round(Math.min(width, height) / 12), 28, 72));
    const btnW = Math.min(portrait ? (aw - 40) / 2 : 220, 260);
    if (portrait) {
      const cx = ax + aw / 2;
      let y = ay + 14;
      this.head.setPosition(cx, y); y += this.head.height + 8;
      this.big.setPosition(cx, y); y += this.big.height + 10;
      this.stats.setPosition(cx, y); y += this.stats.height + 14;
      this.breakdown.setPosition(cx, y); y += this.breakdown.height + 14;
      this.hofTitle.setPosition(cx, y); y += this.hofTitle.height + 8;
      this.hof.setPosition(cx, y);
      this.hofBtn.place(cx - 120, y, 240, 44, base);
      const by = ay + ah - 12 - 52;
      this.again.place(cx - btnW - 6, by, btnW, 52, base);
      this.menu.place(cx + 6, by, btnW, 52, base);
    } else {
      const lx = ax + aw * 0.27;
      const rx = ax + aw * 0.72;
      let y = ay + 10;
      this.head.setPosition(lx, y); y += this.head.height + 6;
      this.big.setPosition(lx, y); y += this.big.height + 8;
      this.stats.setPosition(lx, y); y += this.stats.height + 12;
      const by = Math.min(y, ay + ah - 8 - 2 * 48 - 8);
      this.again.place(lx - btnW / 2, by, btnW, 44, base);
      this.menu.place(lx - btnW / 2, by + 52, btnW, 44, base);
      let ry = ay + 10;
      this.breakdown.setPosition(rx, ry); ry += this.breakdown.height + 10;
      this.hofTitle.setPosition(rx, ry); ry += this.hofTitle.height + 6;
      this.hof.setPosition(rx, ry);
      this.hofBtn.place(rx - 120, ry, 240, 44, base);
    }
  }

  /** F1.5: el listado va en HallOfFameScene; aquí solo «YOU: #n» y el botón. */
  private renderHof(_nameChars: number): void {
    // sin listado incrustado
  }

  uiBounds(): UiBound[] {
    const out: UiBound[] = [this.again.bound(), this.menu.bound()];
    if (this.hofBtn.bg.visible) out.push(this.hofBtn.bound());
    for (const [id, t] of [['head', this.head], ['score', this.big], ['stats', this.stats], ['breakdown', this.breakdown], ['hof-title', this.hofTitle], ['hof', this.hof]] as const) {
      if (t.text) out.push(textBound(id, t));
    }
    return out;
  }
}
