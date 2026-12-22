/**
 * F3.2a (plan FUNTICO_ADVENTURE): resultado de un expediente. Se abre encima del juego (GameScene y UIScene en pausa)
 * cuando llega `onChapterComplete(N)` del capítulo que se juega. Pinta las métricas (time_s, hints, fails, actions,
 * optional), las estrellas SIMULADAS con las reglas locales (stars.ts) y las reglas con su marca; apunta el progreso
 * (progress.ts), avisa al puente (`completeCampaignLevel`, en mock) y ofrece NEXT CASE / MAP / RETRY.
 *
 * F3.4, en LIVE: NO calcula estrellas. Manda `CompleteCampaignLevel` UNA vez (métricas sin redondear, con el intento del
 * Start) y pinta lo que contesta el servidor (`Stars`, `IsNewBest`, `UnlockedLevelId`) y sus `StarRules`. Los errores de
 * §9 salen como mensaje: `Unknown`/red ofrecen «SEND AGAIN» (el MISMO envío); `CompletionTooFast`/`AttemptNotFound`,
 * jugar otra vez; el resto, al mapa. El progreso local solo guarda el mejor tiempo y, para los cosméticos, las
 * estrellas que dio el servidor.
 * F12.3: debajo de las reglas, las recompensas de Funtico por estrellas del nivel (las de su `Rewards`, nunca
 * inventadas) con su marca: ganada con las mejores estrellas y «NEW» si la alcanza esta partida (§9: se comparan
 * estrellas). Sin `Rewards` en el nivel no sale nada. En simulado se leen del puente (GetCampaignLevels); en live, del
 * nivel que preparó la página.
 * Vertical y horizontal, recolocación en caliente.
 */
import { t } from '../i18n';
import Phaser from 'phaser';
import { CHAPTERS } from '@/systems/ChapterManager';
import type { FunticoBridge } from '../FunticoBridge';
import type { CampaignAttemptData, CampaignCompletionResult, CampaignMetrics as SdkMetrics, CampaignStarRules } from '../sdk/FunticoPhaserSDK';
import { completeIsFinal, completeLevel } from './live';
import { parFromRules, ruleLines } from './rules.js';
import type { ChapterMetrics } from '../CampaignMetrics';
import { Button, C, MIN_TEXT, REG, safeInsets, textBound, txt, type UiBound } from '../ui';
import { computeStars, formatTime, mockRules, parFor, starRuleLines, tierChecks } from './stars';
import {
  UNLOCKS, caseState, loadProgress, recordResult, saveProgressTo, PLAYABLE_CASES, type RecordOutcome,
} from './progress';
import { GUEST_ID, guestCaseState } from './progress';
import { StarRow } from './widgets';
import { levelForChapter } from './levels';
import { parseRewards, rewardStatus, type RewardTier } from './rewards';
import { campaignHook, chapterUrl, go, mapUrl } from './context';
import { gateAsk } from './gateDialog';
import type { CaseGates } from './gates';

export interface ResultData {
  chapter: number;
  metrics: ChapterMetrics;
  userId: number | string | null;
  /** F3.4: solo en live: el intento del Start, las reglas del nivel del servidor y las métricas a mandar. */
  live?: {
    attempt: CampaignAttemptData;
    rules: CampaignStarRules | null;
    payload: SdkMetrics;
    /** F12.3: `Rewards` y `BestStars` del nivel ANTES de la partida (de GetCampaignLevels). */
    rewards?: unknown;
    bestBefore?: number;
  };
  /** F12.9: el candado de los expedientes 3-5 (ausente o null = apagado). */
  gates?: CaseGates | null;
  /** F12.11: objetivo de comunidad encendido: pistas apuntadas en el caso. Ausente = apagado. */
  community?: { clues: number };
  /** Se llama al guardar el resultado (borra la partida en curso del capítulo). */
  onRecorded?: () => void;
}

export class CampaignResultScene extends Phaser.Scene {
  private data0!: ResultData;
  private dim!: Phaser.GameObjects.Rectangle;
  private panel!: Phaser.GameObjects.Rectangle;
  private heading!: Phaser.GameObjects.Text;
  private sub!: Phaser.GameObjects.Text;
  private stars!: StarRow;
  private stats!: Phaser.GameObjects.Text;
  private rulesTitle!: Phaser.GameObjects.Text;
  private rules!: Phaser.GameObjects.Text;
  private news!: Phaser.GameObjects.Text;
  /** F12.3: «FUNTICO REWARDS» y un escalón por línea ('' si el nivel no trae recompensas). */
  private rewards!: Phaser.GameObjects.Text;
  /** F12.11: progreso común y «tu aportación»; solo existe si hay algo que enseñar. */
  private community: Phaser.GameObjects.Text | null = null;
  private communityAsked = false;
  private next!: Button;
  private map!: Button;
  private retry!: Button;
  private starCount = 0;
  private statsText = '';
  private outcome: RecordOutcome | null = null;

  constructor() {
    super('CampaignResultScene');
  }

  init(data: ResultData): void {
    this.data0 = data;
  }

  create(): void {
    this.community = null;
    this.communityAsked = false;
    if (this.data0.live) {
      this.createLive();
      return;
    }
    const { chapter, metrics, userId } = this.data0;
    this.starCount = computeStars(chapter, metrics);
    const before = loadProgress(localStorage, userId);
    this.outcome = recordResult(before, chapter, this.starCount, metrics.time_s);
    // F12.2: el invitado solo juega GUEST_CASES; nada de «expediente abierto» fuera de ellos
    if (userId === GUEST_ID && this.outcome.unlockedCase !== null && guestCaseState('open', this.outcome.unlockedCase) !== 'open') {
      this.outcome = { ...this.outcome, unlockedCase: null };
    }
    saveProgressTo(localStorage, userId, this.outcome.progress);
    this.data0.onRecorded?.();
    const hook = campaignHook();
    hook.result = { chapter, stars: this.starCount, metrics, outcome: this.outcome, uiBounds: () => this.uiBounds(), bridge: null };
    // F12.11: después del resultado (en simulado el nivel queda completado al apuntarlo)
    void this.report(hook.result as Record<string, unknown>).then(() => this.reportCommunity());

    this.dim = this.add.rectangle(0, 0, 10, 10, C.bgN, 0.88).setOrigin(0, 0).setInteractive();
    this.panel = this.add.rectangle(0, 0, 10, 10, C.panelN, 0.96).setOrigin(0, 0).setStrokeStyle(2, C.borderN);
    const title = CHAPTERS.find((c) => c.id === chapter)?.title.toUpperCase() ?? t('map.chapter', { n: chapter });
    this.heading = txt(this, this.starCount > 0 ? t('cres.closed', { n: chapter }) : t('cres.case', { n: chapter }), 24, C.yellow, 'center').setOrigin(0.5, 0);
    this.sub = txt(this, title, MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.stars = new StarRow(this);
    const par = parFor(chapter);
    this.stats = txt(this, this.statsText = [
      t('cres.time', { time: formatTime(metrics.time_s) }) + (par !== null ? t('cres.par', { par: formatTime(par) }) : ''),
      t('cres.hints', { n: metrics.hints, max: metrics.hint_max_level }),
      t('cres.fails', { n: metrics.fails }),
      t('cres.actions', { n: metrics.actions }),
      t('cres.extras', { n: metrics.optional }),
    ].join('\n'), MIN_TEXT, C.white, 'left');
    const tiers = tierChecks(mockRules(chapter), metrics);
    const marks = [tiers[0], tiers[1], this.starCount >= 3];
    this.rulesTitle = txt(this, t('cres.rules'), MIN_TEXT, C.yellow, 'left');
    this.rules = txt(this, starRuleLines(chapter, t).map((l, i) => `${marks[i] ? '[x]' : '[ ]'} ${'*'.repeat(i + 1)} ${l}`).join('\n'), MIN_TEXT, C.white, 'left');
    const news: string[] = [];
    if (this.outcome.newBestStars && before.cases[String(chapter)]) news.push(t('cres.newBest'));
    if (this.outcome.unlockedCase) news.push(this.unlockedText(this.outcome.unlockedCase));
    for (const id of this.outcome.newUnlocks) news.push(t('cres.unlocked', { label: UNLOCKS.some((u) => u.id === id) ? t(`unlock.${id}`) : id }));
    this.news = txt(this, news.join('\n'), MIN_TEXT, C.green, 'center').setOrigin(0.5, 0);
    this.rewards = txt(this, '', MIN_TEXT, C.lilac, 'left');
    const nextCase = chapter + 1;
    const nextState = caseState(this.outcome.progress, nextCase);
    const nextOpen = PLAYABLE_CASES.includes(nextCase) && (userId === GUEST_ID ? guestCaseState(nextState, nextCase) : nextState) === 'open';
    this.next = new Button(this, 'next', t('cres.next'), () => this.openNext(nextCase), { fill: 0x2a2450 }).setEnabled(nextOpen);
    this.map = new Button(this, 'map', t('cres.map'), () => go(mapUrl()));
    this.retry = new Button(this, 'retry', t('cres.retry'), () => go(chapterUrl(chapter)));
    this.layout(this.scale.width, this.scale.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this));
  }

  // ─── F12.9: candado del expediente siguiente ───

  private gated(n: number): boolean {
    return !!this.outcome && !!this.data0.gates?.closed(n, this.outcome.progress);
  }

  /** «CASE n UNLOCKED», o lo que aún pide. */
  private unlockedText(n: number): string {
    const { gates } = this.data0;
    return gates && this.gated(n) ? t('gate.news', { n, ask: gateAsk(gates) }) : t('cres.caseUnlocked', { n });
  }

  /** Al siguiente expediente; con candado, antes la ventana (cancelar se queda en el resultado). */
  private openNext(n: number): void {
    if (!this.gated(n)) go(chapterUrl(n));
    else void this.data0.gates?.request(n).then((ok) => { if (ok) go(chapterUrl(n)); });
  }

  // ─── F3.4: live ───

  private liveBusy = false;
  private nextAction: () => void = () => {};
  private retryAction: () => void = () => {};

  /** Las mismas piezas que en simulado, con el resultado pendiente del servidor. */
  private createLive(): void {
    const { chapter, metrics } = this.data0;
    const live = this.data0.live!;
    this.starCount = 0;
    const hook = campaignHook();
    hook.result = { chapter, stars: 0, metrics, outcome: null, uiBounds: () => this.uiBounds(), bridge: null, live: { state: 'sending', sent: 0 } };
    this.dim = this.add.rectangle(0, 0, 10, 10, C.bgN, 0.88).setOrigin(0, 0).setInteractive();
    this.panel = this.add.rectangle(0, 0, 10, 10, C.panelN, 0.96).setOrigin(0, 0).setStrokeStyle(2, C.borderN);
    const title = CHAPTERS.find((c) => c.id === chapter)?.title.toUpperCase() ?? t('map.chapter', { n: chapter });
    this.heading = txt(this, t('cres.case', { n: chapter }), 24, C.yellow, 'center').setOrigin(0.5, 0);
    this.sub = txt(this, title, MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.stars = new StarRow(this);
    const par = parFromRules(live.rules);
    this.stats = txt(this, this.statsText = [
      t('cres.time', { time: formatTime(metrics.time_s) }) + (par !== null ? t('cres.par', { par: formatTime(par) }) : ''),
      t('cres.hints', { n: metrics.hints, max: metrics.hint_max_level }),
      t('cres.fails', { n: metrics.fails }),
      t('cres.actions', { n: metrics.actions }),
      t('cres.extras', { n: metrics.optional }),
    ].join('\n'), MIN_TEXT, C.white, 'left');
    this.rulesTitle = txt(this, t('camp.rulesServer'), MIN_TEXT, C.yellow, 'left');
    this.rules = txt(this, '', MIN_TEXT, C.white, 'left');
    this.news = txt(this, t('camp.sending'), MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.rewards = txt(this, '', MIN_TEXT, C.lilac, 'left');
    this.next = new Button(this, 'next', t('cres.next'), () => this.nextAction(), { fill: 0x2a2450 }).setEnabled(false);
    this.map = new Button(this, 'map', t('cres.map'), () => go(mapUrl()));
    this.retry = new Button(this, 'retry', t('cres.retry'), () => this.retryAction());
    this.retryAction = () => go(chapterUrl(chapter));
    this.retry.setEnabled(false);
    this.paintRules(0);
    this.layout(this.scale.width, this.scale.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this));
    void this.sendLive();
  }

  /** Reglas del servidor con su marca: [x] hasta las estrellas que dio el servidor (nada se calcula aquí). */
  private paintRules(stars: number): void {
    const rules = this.data0.live?.rules;
    const lines = rules ? ruleLines(rules, t) : [];
    this.rules.setText(lines.map((l, i) => `${stars >= i + 1 ? '[x]' : '[ ]'} ${'*'.repeat(i + 1)} ${l}`).join('\n'));
  }

  /** CompleteCampaignLevel (una vez; «SEND AGAIN» repite el MISMO envío). */
  private async sendLive(): Promise<void> {
    if (this.liveBusy) return;
    this.liveBusy = true;
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    const live = this.data0.live!;
    const hook = campaignHook();
    const res = hook.result as Record<string, unknown> & { live: { state: string; sent: number } };
    this.news.setText(t('camp.sending')).setColor(C.lilac);
    this.next.setEnabled(false);
    this.layout(this.scale.width, this.scale.height);
    res.live.sent++;
    const r = bridge ? await completeLevel(bridge, live.payload, live.attempt) : null;
    this.liveBusy = false;
    if (!this.sys.isActive()) return;
    const { chapter } = this.data0;
    if (!r || !r.ok) {
      const kind = r && !r.ok ? r.kind : 'bug';
      res.live.state = 'error';
      res.bridge = { ok: false, error: r && !r.ok ? (r.error?.campaignCode ?? r.error?.code ?? kind) : 'no_bridge', kind };
      this.news.setText(t(r && !r.ok ? r.messageKey : 'camp.errBug')).setColor(C.red);
      if (r && !r.ok && !completeIsFinal(r)) {
        this.next.setText(t('camp.sendAgain')).setEnabled(true);
        this.nextAction = () => void this.sendLive();
      } else {
        this.data0.onRecorded?.();
        this.next.setEnabled(false);
        // Demasiado rápido o intento perdido: el resultado no cuenta; se juega de nuevo desde el principio
        if (kind === 'too_fast' || kind === 'restart') {
          this.retry.setEnabled(true);
          this.retryAction = () => go(chapterUrl(chapter).replace('?', '?fresh=1&'));
        }
      }
      this.layout(this.scale.width, this.scale.height);
      return;
    }
    this.showLiveResult(r.result);
  }

  private showLiveResult(result: CampaignCompletionResult): void {
    const { chapter, metrics, userId } = this.data0;
    this.starCount = result.IsWin ? Math.max(0, Math.min(3, Math.floor(result.Stars || 0))) : 0;
    // Progreso local: mejor tiempo y, para los cosméticos internos, las estrellas del SERVIDOR (BestStars)
    const before = loadProgress(localStorage, userId);
    this.outcome = recordResult(before, chapter, this.starCount, metrics.time_s);
    const rec = this.outcome.progress.cases[String(chapter)];
    if (rec && Number.isFinite(result.BestStars)) rec.stars = Math.max(0, Math.min(3, Math.floor(result.BestStars)));
    saveProgressTo(localStorage, userId, this.outcome.progress);
    this.data0.onRecorded?.();
    const hook = campaignHook();
    const res = hook.result as Record<string, unknown> & { live: { state: string } };
    res.stars = this.starCount;
    res.outcome = this.outcome;
    res.live.state = 'done';
    res.bridge = { ok: true, stars: result.Stars, isWin: result.IsWin, isNewBest: result.IsNewBest, unlockedLevelId: result.UnlockedLevelId };
    this.heading.setText(this.starCount > 0 ? t('cres.closed', { n: chapter }) : t('cres.case', { n: chapter }));
    this.paintRules(this.starCount);
    const news: string[] = [];
    if (result.IsNewBest && !result.LevelCompletedFirstTime) news.push(t('cres.newBest'));
    if (result.UnlockedLevelId && PLAYABLE_CASES.includes(chapter + 1)) news.push(this.unlockedText(chapter + 1));
    for (const id of this.outcome.newUnlocks) news.push(t('cres.unlocked', { label: UNLOCKS.some((u) => u.id === id) ? t(`unlock.${id}`) : id }));
    this.news.setText(news.join('\n')).setColor(C.green);
    const nextCase = chapter + 1;
    this.next.setText(t('cres.next')).setEnabled(result.IsWin && PLAYABLE_CASES.includes(nextCase));
    this.nextAction = () => this.openNext(nextCase);
    this.retry.setEnabled(true);
    this.retryAction = () => go(chapterUrl(chapter));
    const tiers = parseRewards(this.data0.live?.rewards);
    if (tiers.length) this.paintRewards(tiers, this.data0.live?.bestBefore ?? 0, result.BestStars);
    this.layout(this.scale.width, this.scale.height);
    if (result.IsWin) void this.reportCommunity();
  }

  /** F12.11: cuenta el caso en el objetivo común. Nada bloquea ni avisa: sin respuesta, no se enseña nada. */
  private async reportCommunity(): Promise<void> {
    const c = this.data0.community;
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!c || !bridge || this.communityAsked || !this.sys.isActive()) return;
    this.communityAsked = true;
    const r = await bridge.contributeCommunity(this.data0.chapter, c.clues);
    const v = r.ok ? r.value : null;
    const hook = campaignHook().result as Record<string, unknown> | undefined;
    if (hook) hook.community = v;
    if (!v || !this.sys.isActive()) return;
    const mine = v.added ? t('community.mineAdded', { mine: v.mine, n: v.added }) : t('community.mine', { mine: v.mine });
    this.community = txt(this, `${t('community.goal', { current: v.current, target: v.target })}\n${mine}`, MIN_TEXT, C.green, 'center').setOrigin(0.5, 0);
    this.layout(this.scale.width, this.scale.height);
  }

  /** Avisa al puente (en mock calcula y guarda sus propias estrellas; F3.4 usará las del servidor). */
  private async report(hook: Record<string, unknown>): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge) return;
    const m = this.data0.metrics;
    // F12.3: las recompensas y el mejor de antes, del nivel (antes de mandar el resultado)
    let tiers: RewardTier[] = [];
    let bestBefore = 0;
    const lv = await bridge.getCampaignLevels(false);
    if (lv.ok) {
      const level = levelForChapter(lv.value, this.data0.chapter);
      tiers = parseRewards(level?.Rewards);
      bestBefore = level?.BestStars ?? 0;
    }
    const r = await bridge.completeCampaignLevel({
      completed: m.completed, time_s: m.time_s, hints: m.hints, hint_max_level: m.hint_max_level, fails: m.fails,
      duel_losses: m.duel_losses, optional: m.optional, actions: m.actions,
    });
    hook.bridge = r.ok ? { ok: true, stars: r.value.Stars, isWin: r.value.IsWin } : { ok: false, error: r.error.code };
    if (r.ok && tiers.length && this.sys.isActive()) this.paintRewards(tiers, bestBefore, r.value.BestStars);
  }

  /** F12.3: pinta los escalones con su marca (ganado / nuevo) y lo deja en el gancho de pruebas. */
  private paintRewards(tiers: RewardTier[], bestBefore: number, bestAfter: number): void {
    const st = rewardStatus(tiers, bestBefore, bestAfter);
    const lines = st.map((s) => `${s.earned ? '[x]' : '[ ]'} ${s.stars}★ ${s.entries.map((e) => e.label).join(' + ')}${s.isNew ? `  ${t('cres.rewardNew')}` : ''}`);
    this.rewards.setText(st.length ? [t('cres.rewards'), ...lines].join('\n') : '');
    const hook = campaignHook().result as Record<string, unknown> | undefined;
    if (hook) hook.rewards = st.map((s) => ({ stars: s.stars, earned: s.earned, isNew: s.isNew, labels: s.entries.map((e) => e.label) }));
    this.layout(this.scale.width, this.scale.height);
  }

  private onResize(size: Phaser.Structs.Size): void {
    this.layout(size.width, size.height);
  }

  layout(width: number, height: number): void {
    this.cameras.main.setSize(width, height);
    this.dim.setSize(width, height);
    this.dim.input?.hitArea.setTo(0, 0, width, height);
    const ins = safeInsets();
    const m = 12;
    const ax = ins.left + m;
    const ay = ins.top + m;
    const aw = width - ins.left - ins.right - 2 * m;
    const ah = height - ins.top - ins.bottom - 2 * m;
    const portrait = height >= width;
    const base = Phaser.Math.Clamp(Math.round(Math.min(width, height) / 46), MIN_TEXT, 20);
    const gap = Math.max(6, Math.round(base * 0.6));
    this.stats.setText(this.statsText);
    for (const t of [this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.rewards]) t.setFontSize(base).setLineSpacing(Math.round(base * 0.45));
    this.community?.setFontSize(base).setLineSpacing(Math.round(base * 0.45));
    const starSize = Math.round(base * 2.6);
    const placeButtons = (x: number, y: number, w: number): number => {
      const bw = (w - 2 * gap) / 3;
      const hs = [this.next, this.map, this.retry].map((b, i) => b.place(x + i * (bw + gap), y, bw, 52, base));
      const h = Math.max(...hs);
      [this.next, this.map, this.retry].forEach((b, i) => b.place(x + i * (bw + gap), y, bw, h, base));
      return h;
    };
    if (portrait) {
      const w = Math.min(aw, 560);
      const x = ax + (aw - w) / 2;
      const cx = x + w / 2;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor((w - 2 * gap) / 16), 18, 32));
      for (const t of [this.sub, this.rules, this.news, this.rewards]) t.setWordWrapWidth(w - 2 * gap, true);
      const place = (top: number): number => {
        let y = top + gap;
        this.heading.setPosition(cx, y);
        y += this.heading.height + gap;
        this.sub.setPosition(cx, y);
        y += this.sub.height + gap * 2;
        const sw = this.stars.place(0, 0, starSize, this.starCount);
        this.stars.place(cx - sw / 2, y, starSize, this.starCount);
        y += starSize + gap * 2;
        this.stats.setPosition(x + gap, y);
        y += this.stats.height + gap * 2;
        this.rulesTitle.setPosition(x + gap, y);
        y += this.rulesTitle.height + gap;
        this.rules.setPosition(x + gap, y);
        y += this.rules.height + gap * 2;
        if (this.rewards.text) {
          this.rewards.setPosition(x + gap, y);
          y += this.rewards.height + gap * 2;
        }
        if (this.news.text) {
          this.news.setPosition(cx, y);
          y += this.news.height + gap * 2;
        }
        if (this.community) {
          this.community.setWordWrapWidth(w - 2 * gap, true).setPosition(cx, y);
          y += this.community.height + gap * 2;
        }
        y += placeButtons(x, y, w) + gap;
        return y - top;
      };
      const total = place(ay);
      const top = ay + Math.max(0, Math.round((ah - total) / 2));
      place(top);
      this.panel.setPosition(x - 4, top - 4).setSize(w + 8, Math.min(total + 8, height - top + 4));
    } else {
      const w = Math.min(aw, 1100);
      const x = ax + (aw - w) / 2;
      const lw = Math.round(w * 0.42);
      const lcx = x + lw / 2;
      const rx = x + lw + gap * 2;
      const rw = x + w - rx;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor((lw - 2 * gap) / 16), 18, 36));
      this.sub.setWordWrapWidth(lw - 2 * gap, true);
      this.news.setWordWrapWidth(lw - 2 * gap, true);
      for (const t of [this.stats, this.rulesTitle, this.rules, this.rewards]) t.setWordWrapWidth(rw - gap, true);
      const place = (top: number): number => {
        let y = top + gap;
        this.heading.setPosition(lcx, y);
        y += this.heading.height + gap;
        this.sub.setPosition(lcx, y);
        y += this.sub.height + gap * 2;
        const sw = this.stars.place(0, 0, starSize, this.starCount);
        this.stars.place(lcx - sw / 2, y, starSize, this.starCount);
        y += starSize + gap * 2;
        if (this.news.text) {
          this.news.setPosition(lcx, y);
          y += this.news.height + gap;
        }
        if (this.community) {
          this.community.setWordWrapWidth(lw - 2 * gap, true).setPosition(lcx, y);
          y += this.community.height + gap;
        }
        let ry = top + gap;
        this.stats.setPosition(rx, ry);
        ry += this.stats.height + gap * 2;
        this.rulesTitle.setPosition(rx, ry);
        ry += this.rulesTitle.height + gap;
        this.rules.setPosition(rx, ry);
        ry += this.rules.height + gap * 2;
        if (this.rewards.text) {
          this.rewards.setPosition(rx, ry);
          ry += this.rewards.height + gap * 2;
        }
        let by = Math.max(y, ry);
        by += placeButtons(x + gap, by, w - 2 * gap) + gap;
        return by - top;
      };
      const total = place(ay);
      if (ay + total - gap > height - ins.bottom - 4) return this.fitLayout(height, x, w);
      const top = ay + Math.max(0, Math.round((ah - total) / 2));
      place(top);
      this.panel.setPosition(x - 4, top - 4).setSize(w + 8, Math.min(total + 8, height - top + 4));
    }
  }

  /**
   * F12.11: apaisado bajo (568x320) y no cabe como siempre: botones anclados abajo a 44 px y, encima, las dos columnas
   * apretadas a 14 px; en las métricas se quitan los espacios de alineado para que PAR y el nivel no partan línea.
   */
  private fitLayout(height: number, x: number, w: number): void {
    const ins = safeInsets();
    const fs = MIN_TEXT;
    const gap = 6;
    const top = ins.top + 8;
    for (const o of [this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.rewards]) o.setFontSize(fs).setLineSpacing(3);
    this.community?.setFontSize(fs).setLineSpacing(3);
    const lw = Math.round(w * 0.42);
    const lcx = x + lw / 2;
    const rx = x + lw + gap;
    this.heading.setFontSize(Phaser.Math.Clamp(Math.floor((lw - 2 * gap) / 16), 18, 28));
    for (const o of [this.sub, this.news, this.community]) o?.setWordWrapWidth(lw - 2 * gap, true);
    for (const o of [this.stats, this.rulesTitle, this.rules, this.rewards]) o.setWordWrapWidth(w - lw - 2 * gap, true);
    this.stats.setText(this.statsText.replace(/ {2,}/g, ' '));
    const starSize = Math.round(fs * 1.8);
    let y = top;
    this.heading.setPosition(lcx, y);
    y += this.heading.height + gap;
    this.sub.setPosition(lcx, y);
    y += this.sub.height + gap;
    const sw = this.stars.place(0, 0, starSize, this.starCount);
    this.stars.place(lcx - sw / 2, y, starSize, this.starCount);
    y += starSize + gap;
    for (const o of [this.news, this.community]) {
      if (!o?.text) continue;
      o.setPosition(lcx, y);
      y += o.height + gap;
    }
    let ry = top;
    for (const o of [this.stats, this.rulesTitle, this.rules, this.rewards]) {
      if (!o.text) continue;
      o.setPosition(rx + gap, ry);
      ry += o.height + gap;
    }
    const by = height - ins.bottom - 8 - 44;
    const bw = (w - 4 * gap) / 3;
    [this.next, this.map, this.retry].forEach((b, i) => b.place(x + gap + i * (bw + gap), by, bw, 44, fs));
    this.panel.setPosition(x - 4, top - 4).setSize(w + 8, height - top + 4);
  }

  uiBounds(): UiBound[] {
    const out: UiBound[] = [this.next.bound(), this.map.bound(), this.retry.bound()];
    for (const [id, t] of [['heading', this.heading], ['subtitle', this.sub], ['stats', this.stats], ['rules-title', this.rulesTitle], ['rules', this.rules], ['news', this.news], ['rewards', this.rewards]] as const) {
      if (t.text) out.push(textBound(id, t));
    }
    if (this.community) out.push(textBound('community', this.community));
    return out;
  }
}
