/**
 * F1.2 (plan FUNTICO_ADVENTURE): resultado de Triage. `scoreRun` con el registro de toques, envío por el puente
 * (`CompletePractice`, simulado en modo mock) y Hall of Fame con la posición del jugador. PLAY AGAIN y MENU.
 * F2.2 (cliente): en live el envío lleva `RunId` = el de `run/start` y `GameEvents` = cabecera + toques
 * (`gameEventsFor`). La puntuación que se enseña es la de `scoreRun` local, la misma función que recalcula el servidor
 * (el SDK no devuelve el cuerpo de la respuesta). Si el envío falla: mensaje claro; RETRY SEND solo si no llegó (red).
 */
import { ensureNameFont, t } from './i18n';
import { gameFontCovers } from '@/i18n/nameFont';
import Phaser from 'phaser';
import type { FunticoBridge, FunticoError } from './FunticoBridge';
import type { TriageModel } from './triage/TriageModel';
import type { ScoreResult } from './triage/triage';
import { fitNameFont, Button, C, MIN_TEXT, REG, safeInsets, textBound, txt, type UiBound } from './ui';
import { funticoHook } from './TriageScene';
import { startTriage } from './FunticoMenuScene';
import { addTriageRun } from './history';
import { catalogId } from './triage/triage.js';
import type { TriageCatalog } from './triage/triage';
import catalog from './triage/catalog.json';
import { gameEventsFor } from './triage/verifierEvents';
import { dailyNameRows } from './dailyNames';
import { firstChar, fitName } from './fitName';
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
  /** F1.3: desglose en 4 columnas (nº, tipo, resultado, puntos): con espacios de relleno se torcía en japonés (fuente
   *  proporcional). `breakdown` es la de tipo (la que da el alto). */
  private breakdown!: Phaser.GameObjects.Text;
  private bNum!: Phaser.GameObjects.Text;
  private bRes!: Phaser.GameObjects.Text;
  private bPts!: Phaser.GameObjects.Text;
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
    const col = (f: (s: (typeof r.stations)[number]) => string, align: 'left' | 'right') =>
      txt(this, r.stations.map(f).join('\n'), MIN_TEXT, C.lilac, align).setOrigin(0, 0);
    this.bNum = col((s) => String(s.i + 1), 'right');
    this.breakdown = col((s) => kindText(s.kind), 'left');
    this.bRes = col((s) => (s.closedAt === null ? '----' : s.hit ? t('result.cured') : t('result.lost')), 'left');
    this.bPts = col((s) => String(s.points), 'right');
    this.hofTitle = txt(this, t('hof.title'), MIN_TEXT, C.yellow, 'center').setOrigin(0.5, 0);
    this.hof = txt(this, t('result.sending'), MIN_TEXT, C.white, 'left').setOrigin(0.5, 0);
    this.again = new Button(this, 'play-again', t('result.playAgain'), () => {
      if (this.retrySend) void this.submit();
      // F9.2: la diaria es un intento por día: aquí no hay «otra»; vuelve al lobby
      else if (this.model.daily || this.model.duel) this.scene.start('FunticoMenuScene');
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
    fitNameFont(this.hof, '');
    this.hof.setText(t('result.sending'));
    await bridge.init();
    const live = bridge.mode === 'live';
    const runId = this.model.runId;
    const events = gameEventsFor(catalogId(catalog as unknown as TriageCatalog), this.model.taps);
    if (this.model.duel && runId) return this.submitDuel(bridge, this.model.duel, runId, events);
    if (this.model.daily && runId) return this.submitDaily(bridge, runId, events);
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

  /** F9.4: carrera de duelo → `duel/<id>/submit` (nunca CompletePractice): ganado/perdido/empate o esperando rival. */
  private async submitDuel(bridge: FunticoBridge, duelId: string, runId: string, events: string[]): Promise<void> {
    const sent = await bridge.submitDuel(duelId, runId, events);
    if (!this.sys.isActive()) return;
    this.again.setText(t('result.menu'));
    this.hof.setText('');
    if (!sent.ok) {
      const why = submitErrorText(sent.error);
      this.sendError = sent.error;
      this.retrySend = why.retry && sent.error.serverCode !== 'duel_already_submitted';
      if (this.retrySend) this.again.setText(t('result.retrySend'));
      this.hofTitle.setText(why.text);
      this.submitted = { ok: false, rank: null, inHof: false, hof: [] };
      this.layout(this.scale.width, this.scale.height);
      return;
    }
    this.sendError = null;
    const d = sent.value;
    const mine = d.you ?? 'creator';
    this.hofTitle.setText(d.status !== 'finished' ? `${t('duel.waiting')}\n${t('duel.challenge', { code: duelId })}`
      : d.winner === 'draw' ? t('duel.draw') : d.winner === mine ? t('duel.win') : t('duel.lose'));
    this.submitted = { ok: true, rank: null, inHof: false, hof: [] };
    this.layout(this.scale.width, this.scale.height);
  }

  /** F9.2: carrera del día → `daily/submit` (nunca CompletePractice) y ranking del día (top + mi fila). */
  private async submitDaily(bridge: FunticoBridge, runId: string, events: string[]): Promise<void> {
    const sent = await bridge.submitDaily(runId, events);
    if (!this.sys.isActive()) return;
    if (!sent.ok) {
      const why = submitErrorText(sent.error);
      this.sendError = sent.error;
      // ya enviada: no hay reintento posible
      this.retrySend = why.retry && sent.error.serverCode !== 'daily_already_submitted';
      this.again.setText(this.retrySend ? t('result.retrySend') : t('result.menu'));
      this.hofTitle.setText(why.text);
      this.hof.setText('');
      this.submitted = { ok: false, rank: null, inHof: false, hof: [] };
      this.layout(this.scale.width, this.scale.height);
      return;
    }
    this.sendError = null;
    this.again.setText(t('result.menu'));
    // F9.3: una perfecta repetida se guarda pero no puntúa: sin «#0»
    const unranked = sent.value.ranked === false || !(sent.value.rank > 0);
    this.hofTitle.setText(unranked ? t('daily.unranked') : t('daily.rank', { rank: sent.value.rank, players: sent.value.players }));
    // El servidor solo da `userId`: el nombre sale de getUser (yo) y del Hall of Fame de Funtico (los demás)
    const [rk, u, h] = await Promise.all([
      bridge.getDailyRanking(),
      bridge.getUser(),
      bridge.getHallOfFame({ period: 'global', limit: 100, gameMode: 'practice' }),
    ]);
    if (!this.sys.isActive()) return;
    const me = u.ok ? { id: u.value.UserId, name: u.value.Name ?? '' } : { id: null, name: '' };
    const known = h.ok ? [...h.value.leaderboard, ...(h.value.currentPlayer ? [h.value.currentPlayer] : [])] : [];
    const rows = rk.ok ? [...rk.value.top, ...(rk.value.me && !rk.value.top.some((e) => e.userId === rk.value.me?.userId) ? [rk.value.me] : [])] : [];
    const named = dailyNameRows(rows, me, known, { you: t('daily.you'), fallback: (id) => t('daily.player', { id }) });
    const names = named.slice(0, 6).map((e) => e.name);
    await ensureNameFont(names);
    if (!this.sys.isActive()) return;
    this.submitted = { ok: true, rank: sent.value.rank, inHof: true, hof: named };
    fitNameFont(this.hof, names.join(''));
    // Con DotGothic16 el latín mide media celda y kana/kanji una: se rellena por celdas para que los puntos sigan en columna
    const wide = !gameFontCovers(names.join(''));
    const cells = (s: string) => Array.from(s).reduce((n, c) => n + (wide && (c.codePointAt(0) as number) >= 0x2e80 ? 2 : 1), 0);
    const cut = names.map((n) => fitName(n, 11));
    const col = Math.max(11, ...cut.map(cells));
    // Como el Hall of Fame: avatar (inicial) + nombre cortado con fitName
    this.hof.setText(named.slice(0, 6).map((e, i) => `${e.me ? '>' : ' '}${String(e.rank).padStart(3)} [${firstChar(e.name).toUpperCase() || '?'}] ${cut[i]}${' '.repeat(col - cells(cut[i]))} ${e.points}`).join('\n'));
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
    // F1.3: en vertical la fuente crece (hasta 18) mientras el bloque quepa a lo ancho (antes 14 y media pantalla vacía)
    let base = Phaser.Math.Clamp(Math.round(Math.min(width, height) / 50), MIN_TEXT, 20);
    const setBase = (b: number) => {
      for (const t of [this.head, this.stats, this.breakdown, this.bNum, this.bRes, this.bPts, this.hof]) t.setFontSize(b).setLineSpacing(Math.round(b * 0.45));
      this.hofTitle.setFontSize(b + 4).setLineSpacing(Math.round(b * 0.45));
    };
    if (portrait) {
      for (base = 18; base > MIN_TEXT; base--) {
        setBase(base);
        if (Math.max(this.stats.width, this.breakdownW(base)) <= aw - 24) break;
      }
    }
    setBase(base);
    // Hall of Fame: el nombre cabe en el ancho disponible (fuente monoespaciada: 1 carácter ≈ 1 px de fuente)
    const hofW = portrait ? aw - 16 : aw * 0.56 - 16;
    this.renderHof(Phaser.Math.Clamp(Math.floor(hofW / base) - 11, 6, 18));
    this.hofTitle.setWordWrapWidth(hofW);
    this.big.setFontSize(Phaser.Math.Clamp(Math.round(Math.min(width, height) / 12), 28, 72));
    const btnW = Math.min(portrait ? (aw - 40) / 2 : 220, 260);
    // F1.3: el botón del Hall of Fame, ancho para su texto en una línea («SALON DE LA FAMA» iba en dos)
    const hofBtnW = (cap: number) => Math.min(cap, Math.max(240, t('hof.title').length * base + 40));
    if (portrait) {
      const cx = ax + aw / 2;
      const by = ay + ah - 12 - 52;
      // F1.3: el bloque va centrado en el hueco sobre los botones (antes, pegado arriba con media pantalla vacía)
      const blockH = this.head.height + 8 + this.big.height + 10 + this.stats.height + 14 + this.breakdown.height + 14
        + this.hofTitle.height + 8 + (this.hofBtn.bg.visible ? 52 : 0);
      let y = ay + 14 + Math.max(0, Math.round((by - 16 - (ay + 14) - blockH) / 2));
      this.head.setPosition(cx, y); y += this.head.height + 8;
      this.big.setPosition(cx, y); y += this.big.height + 10;
      this.stats.setPosition(cx, y); y += this.stats.height + 14;
      this.placeBreakdown(cx, y, base); y += this.breakdown.height + 14;
      this.hofTitle.setPosition(cx, y); y += this.hofTitle.height + 8;
      this.hof.setPosition(cx, y);
      const hw = hofBtnW(aw - 32);
      this.hofBtn.place(cx - hw / 2, y, hw, 44, base);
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
      this.placeBreakdown(rx, ry, base); ry += this.breakdown.height + 10;
      this.hofTitle.setPosition(rx, ry); ry += this.hofTitle.height + 6;
      this.hof.setPosition(rx, ry);
      const hw = hofBtnW(aw * 0.5 - 16);
      this.hofBtn.place(rx - hw / 2, ry, hw, 44, base);
    }
  }

  private breakdownW(gap: number): number {
    return this.bNum.width + this.breakdown.width + this.bRes.width + this.bPts.width + gap * 3;
  }

  /** Las 4 columnas del desglose, centradas en `cx`, separadas `gap` px. */
  private placeBreakdown(cx: number, y: number, gap: number): void {
    let x = Math.round(cx - this.breakdownW(gap) / 2);
    for (const c of [this.bNum, this.breakdown, this.bRes, this.bPts]) { c.setPosition(x, y); x += c.width + gap; }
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
    // El desglose ocupa sus 4 columnas
    const bd = out.find((b) => b.id === 'breakdown');
    if (bd) {
      const x0 = this.bNum.getBounds().x;
      const x1 = this.bPts.getBounds().right;
      bd.x = x0; bd.w = x1 - x0;
    }
    return out;
  }
}
