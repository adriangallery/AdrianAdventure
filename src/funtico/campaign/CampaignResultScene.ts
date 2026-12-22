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
 * Vertical y horizontal, recolocación en caliente. F12.3: si no cabe (textos largos, pantalla baja), los botones se
 * anclan abajo, el texto se aprieta (en horizontal, las métricas pasan a la izquierda) y, si ni así, se desplaza.
 */
import { getLang, t } from '../i18n';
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
  /** F12.9: el servidor ya da por completado el expediente siguiente (en live). */
  nextCompleted?: boolean;
  /** Se llama al guardar el resultado (borra la partida en curso del capítulo). */
  onRecorded?: () => void;
}

/** Alto de la franja de la flecha de arriba y de la franja «MÁS ▼» de abajo. */
const STRIP = 12;
const MORE = 20;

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
  private outcome: RecordOutcome | null = null;
  /** F12.3: banda opaca de los botones cuando el texto se desplaza por debajo. */
  private footer!: Phaser.GameObjects.Rectangle;
  /** Tapas de las líneas que quedarían a medias (arriba y abajo, por columna) y las flechas ▲ ▼. */
  private covers: Phaser.GameObjects.Rectangle[] = [];
  private arrows!: Phaser.GameObjects.Graphics;
  private more!: Phaser.GameObjects.Text;
  /** Zona de texto con desplazamiento; `split` es la x donde empieza la columna derecha (0: una sola). */
  private view = { top: 0, bottom: 0, split: 0 };
  private cuts: Array<{ top: number; bottom: number }> = [];
  private scrollY = 0;
  private scrollMax = 0;
  private drag: { y: number; from: number } | null = null;
  private dragged = false;

  constructor() {
    super('CampaignResultScene');
  }

  init(data: ResultData): void {
    this.data0 = data;
  }

  create(): void {
    this.community = null;
    this.communityAsked = false;
    this.scrollY = 0;
    this.scrollMax = 0;
    this.drag = null;
    this.dragged = false;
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
    this.stats = txt(this, [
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
    this.next = new Button(this, 'next', t('cres.next'), () => this.tapped(() => this.openNext(nextCase)), { fill: 0x2a2450 }).setEnabled(nextOpen);
    this.map = new Button(this, 'map', t('cres.map'), () => this.tapped(() => go(mapUrl())));
    this.retry = new Button(this, 'retry', t('cres.retry'), () => this.tapped(() => go(chapterUrl(chapter))));
    this.installScroll();
    this.layout(this.scale.width, this.scale.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this));
  }

  // ─── F12.9: candado del expediente siguiente ───

  private gated(n: number): boolean {
    return !!this.outcome && !!this.data0.gates?.closed(n, this.outcome.progress, this.data0.nextCompleted);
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
    this.stats = txt(this, [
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
    this.next = new Button(this, 'next', t('cres.next'), () => this.tapped(() => this.nextAction()), { fill: 0x2a2450 }).setEnabled(false);
    this.map = new Button(this, 'map', t('cres.map'), () => this.tapped(() => go(mapUrl())));
    this.retry = new Button(this, 'retry', t('cres.retry'), () => this.tapped(() => this.retryAction()));
    this.retryAction = () => go(chapterUrl(chapter));
    this.retry.setEnabled(false);
    this.installScroll();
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
    for (const t of [this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.rewards]) t.setFontSize(base).setLineSpacing(Math.round(base * 0.45));
    this.community?.setFontSize(base).setLineSpacing(Math.round(base * 0.45)).setVisible(true);
    this.noteCommunity(false);
    const starSize = Math.round(base * 2.6);
    this.footer.setVisible(false);
    this.arrows.clear();
    this.more.setVisible(false);
    for (const c of this.covers) c.setVisible(false);
    // se recoloca desde cero; `fitLayout` recupera el desplazamiento
    const keep = this.scrollY;
    this.scrollY = 0;
    this.scrollMax = 0;
    if (portrait) {
      const w = Math.min(aw, 560);
      const x = ax + (aw - w) / 2;
      const cx = x + w / 2;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor((w - 2 * gap) / 16), 18, 32));
      for (const t of [this.heading, this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.rewards]) t.setWordWrapWidth(w - 2 * gap, true);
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
        y += this.placeButtons(x, y, w, gap, base) + gap;
        return y - top;
      };
      const total = place(ay);
      if (ay + total - gap > height - ins.bottom - 4) return this.fitLayout(width, height, x, w, false, keep);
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
      for (const t of [this.heading, this.sub, this.news]) t.setWordWrapWidth(lw - 2 * gap, true);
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
        by += this.placeButtons(x + gap, by, w - 2 * gap, gap, base) + gap;
        return by - top;
      };
      const total = place(ay);
      if (ay + total - gap > height - ins.bottom - 4) return this.fitLayout(width, height, x, w, true, keep);
      const top = ay + Math.max(0, Math.round((ah - total) / 2));
      place(top);
      this.panel.setPosition(x - 4, top - 4).setSize(w + 8, Math.min(total + 8, height - top + 4));
    }
  }

  /**
   * F12.3: NEXT / MAP / RETRY en una fila; si una palabra no cabe a 14 px («SIGUIENTE» en 390 de ancho), NEXT arriba a
   * todo el ancho y los otros dos debajo (o los tres apilados). Devuelve el alto ocupado.
   */
  private placeButtons(x: number, y: number, w: number, gap: number, fs: number): number {
    const all = [this.next, this.map, this.retry];
    // misma cuenta que Button.place: fuente monoespaciada de 1 em, 10 px de aire a cada lado
    const fits = (b: Button, bw: number): boolean => getLang() === 'ja' || Math.max(...b.label.text.split(/\s+/).map((wd) => wd.length)) * MIN_TEXT <= bw - 20;
    const third = (w - 2 * gap) / 3;
    const half = (w - gap) / 2;
    const rows: Button[][] = all.every((b) => fits(b, third)) ? [all]
      : fits(this.map, half) && fits(this.retry, half) ? [[this.next], [this.map, this.retry]]
        : all.map((b) => [b]);
    let yy = y;
    for (const row of rows) {
      const bw = (w - (row.length - 1) * gap) / row.length;
      const place = (h: number): number[] => row.map((b, i) => b.place(x + i * (bw + gap), yy, bw, h, fs));
      // apilados van a 44 px; en una fila sola, a 52 como siempre
      const h = Math.max(...place(rows.length > 1 ? 44 : 52));
      place(h);
      yy += h + gap;
    }
    return yy - gap - y;
  }

  /**
   * F12.3: no cabe como siempre. Botones anclados abajo; encima, el texto apretado (en horizontal, las métricas a la
   * columna izquierda). Si ni así cabe, se desplaza por debajo de la banda de los botones.
   */
  private fitLayout(width: number, height: number, x: number, w: number, columns: boolean, keep: number): void {
    const ins = safeInsets();
    const fs = MIN_TEXT;
    const gap = 6;
    const top = ins.top + 8;
    for (const o of [this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.rewards]) o.setFontSize(fs).setLineSpacing(3);
    this.community?.setFontSize(fs).setLineSpacing(3);
    const inner = w - 2 * gap;
    const bh = this.placeButtons(x + gap, 0, inner, gap, fs);
    const lw = columns ? Math.round(w * 0.45) : w;
    const rw = columns ? w - lw - gap : w;
    const rx = columns ? x + lw + gap : x;
    const lcx = x + lw / 2;
    this.heading.setFontSize(Phaser.Math.Clamp(Math.floor((lw - 2 * gap) / 16), 18, 28));
    this.heading.setWordWrapWidth(lw - 2 * gap, true);
    this.sub.setWordWrapWidth(lw - 2 * gap, true);
    this.news.setWordWrapWidth(lw - 2 * gap, true);
    this.community?.setWordWrapWidth(lw - 2 * gap, true);
    this.stats.setWordWrapWidth(lw - 2 * gap, true);
    for (const o of [this.rulesTitle, this.rules, this.rewards]) o.setWordWrapWidth(rw - 2 * gap, true);
    const starSize = Math.round(fs * 1.8);
    let y = top;
    this.heading.setPosition(lcx, y);
    y += this.heading.height + gap;
    this.sub.setPosition(lcx, y);
    y += this.sub.height + gap;
    const sw = this.stars.place(0, 0, starSize, this.starCount);
    this.stars.place(lcx - sw / 2, y, starSize, this.starCount);
    y += starSize + gap;
    this.stats.setPosition(x + gap, y);
    y += this.stats.height + gap;
    // lo que acaba de pasar, antes que las reglas
    if (this.news.text) {
      this.news.setPosition(lcx, y);
      y += this.news.height + gap;
    }
    if (this.community?.visible) {
      this.community.setPosition(lcx, y);
      y += this.community.height + gap;
    }
    const stack = (order: Phaser.GameObjects.Text[]): number => {
      let ry = columns ? top : y;
      for (const o of order) {
        if (!o.text) continue;
        o.setPosition(rx + gap, ry);
        ry += o.height + gap;
      }
      return Math.max(y, ry) - gap;
    };
    let bottom = stack([this.rulesTitle, this.rules, this.rewards]);
    // si hay que desplazar, los premios van antes que las reglas: los tres se ven sin tocar nada
    if (bottom > height - ins.bottom - 8 - bh - gap) bottom = stack([this.rewards, this.rulesTitle, this.rules]);
    // 12 px bajo los botones si sobra sitio; si no, 8
    const pad = bottom <= height - ins.bottom - 12 - bh - gap ? 12 : 8;
    const by = Math.round(height - ins.bottom - pad - bh);
    this.placeButtons(x + gap, by, inner, gap, fs);
    this.panel.setPosition(x - 4, top - 4).setSize(w + 8, height - top + 4);
    const fy = by - gap;
    const scrolls = bottom > fy;
    // con desplazamiento, una franja lisa arriba y otra abajo para las flechas
    const strip = scrolls ? STRIP : 0;
    this.view = { top: top + strip, bottom: fy - (scrolls ? MORE : 0), split: columns ? Math.round(rx) : 0 };
    for (const o of this.scrolled()) o.y += strip;
    // F12.11: en pantalla baja, si la comunidad no se ve entera sin desplazar, aquí no se pinta (el mapa la enseña)
    const c = this.community;
    if (c?.visible && c.y + c.height > this.view.bottom + 0.5) {
      c.setVisible(false);
      this.noteCommunity(true);
      return this.fitLayout(width, height, x, w, columns, keep);
    }
    this.scrollMax = scrolls ? Math.ceil(bottom + strip - this.view.bottom) : 0;
    this.footer.setPosition(x - 4, this.view.bottom).setSize(w + 8, height - this.view.bottom).setVisible(scrolls);
    this.scrollTo(keep);
  }

  /** Para las pruebas: si la línea de comunidad se ha quedado sin hueco. */
  private noteCommunity(hidden: boolean): void {
    const hook = campaignHook().result as Record<string, unknown> | undefined;
    if (hook) hook.communityHidden = hidden;
  }

  /** Cajas de cada línea de texto (y de las estrellas) con su columna. */
  private lineBoxes(): Array<{ col: number; y0: number; y1: number }> {
    const out: Array<{ col: number; y0: number; y1: number }> = [];
    const col = (bx: number): number => (this.view.split && bx >= this.view.split ? 1 : 0);
    for (const o of [this.heading, this.sub, this.stats, this.rulesTitle, this.rules, this.news, this.community, this.rewards]) {
      if (!o?.text || !o.visible) continue;
      const b = o.getBounds();
      const n = Math.max(1, o.getWrappedText(o.text).length);
      const pitch = (b.height + o.lineSpacing) / n;
      for (let i = 0; i < n; i++) out.push({ col: col(b.x), y0: b.y + i * pitch, y1: b.y + (i + 1) * pitch - o.lineSpacing });
    }
    for (const s of this.stars.stars) {
      const b = s.getBounds();
      out.push({ col: col(b.x), y0: b.y, y1: b.y + b.height });
    }
    return out;
  }

  /** Tapa las líneas que cruzan el borde de la zona de texto y pinta las flechas. No crea objetos. */
  private clip(): void {
    this.arrows.clear();
    this.more.setVisible(false);
    for (const c of this.covers) c.setVisible(false);
    this.cuts = [];
    if (this.scrollMax <= 0) return;
    const { top, bottom, split } = this.view;
    const left = this.panel.x + 2;
    const right = this.panel.x + this.panel.width - 2;
    const lines = this.lineBoxes();
    for (let col = 0; col < (split ? 2 : 1); col++) {
      const mine = lines.filter((l) => l.col === col);
      let c0 = top;
      let b = bottom;
      for (let hit = mine.find((l) => l.y0 < c0 - 0.5 && l.y1 > c0); hit; hit = mine.find((l) => l.y0 < c0 - 0.5 && l.y1 > c0)) c0 = hit.y1;
      for (let hit = mine.find((l) => l.y0 < b && l.y1 > b + 0.5); hit; hit = mine.find((l) => l.y0 < b && l.y1 > b + 0.5)) b = hit.y0;
      this.cuts.push({ top: c0, bottom: b });
      const x0 = col === 0 ? left : split;
      const x1 = col === 0 && split ? split : right;
      this.covers[col * 2].setPosition(x0, 0).setSize(x1 - x0, c0).setVisible(true);
      this.covers[col * 2 + 1].setPosition(x0, b).setSize(x1 - x0, Math.max(0, bottom - b)).setVisible(true);
    }
    const cx = Math.round(this.panel.x + this.panel.width / 2);
    this.arrows.fillStyle(C.yellowN, 1);
    // flechas de píxel: cuatro filas de 2 px
    for (let i = 0; i < 4; i++) {
      const half = 7 - i * 2;
      if (this.scrollY > 0) this.arrows.fillRect(cx - half, top - 4 - i * 2, half * 2, 2);
    }
    if (this.scrollY >= this.scrollMax) return;
    // franja amarilla «MÁS ▼» a todo el ancho: se quita al llegar al final
    this.arrows.fillRect(left, bottom + 1, right - left, MORE - 2);
    this.more.setText(t('cres.more')).setPosition(cx - 8, bottom + MORE / 2).setVisible(true);
    this.arrows.fillStyle(C.bgN, 1);
    const ax = Math.round(this.more.x + this.more.width / 2) + 14;
    for (let i = 0; i < 4; i++) this.arrows.fillRect(ax - 7 + i * 2, bottom + 7 + i * 2, 14 - i * 4, 2);
  }

  private scrolled(): Array<{ y: number }> {
    return [this.heading, this.sub, ...this.stars.stars, this.stats, this.rulesTitle, this.rules, this.news, ...(this.community ? [this.community] : []), this.rewards];
  }

  /** F12.3: arrastrar o rueda desplazan el texto cuando no cabe; los botones no se mueven. */
  private installScroll(): void {
    // banda opaca entre el texto (profundidad 0) y los botones
    this.footer = this.add.rectangle(0, 0, 10, 10, C.panelN, 1).setOrigin(0, 0).setDepth(1).setVisible(false);
    for (const b of [this.next, this.map, this.retry]) for (const o of [b.bg, b.label]) o.setDepth(2);
    this.covers = [0, 1, 2, 3].map(() => this.add.rectangle(0, 0, 10, 10, C.panelN, 1).setOrigin(0, 0).setDepth(1).setVisible(false));
    this.arrows = this.add.graphics().setDepth(3);
    this.more = txt(this, '', MIN_TEXT, '#06060c', 'center').setOrigin(0.5, 0.5).setDepth(4).setVisible(false);
    const down = (p: Phaser.Input.Pointer): void => { this.dragged = false; this.drag = this.scrollMax > 0 ? { y: p.y, from: this.scrollY } : null; };
    const move = (p: Phaser.Input.Pointer): void => {
      if (!this.drag || !p.isDown) return;
      if (Math.abs(p.y - this.drag.y) > 8) this.dragged = true;
      if (this.dragged) this.scrollTo(this.drag.from + this.drag.y - p.y);
    };
    const wheel = (_p: unknown, _o: unknown, _dx: number, dy: number): void => this.scrollTo(this.scrollY + dy);
    this.input.on('pointerdown', down).on('pointermove', move).on('wheel', wheel);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.input.off('pointerdown', down).off('pointermove', move).off('wheel', wheel));
  }

  private tapped(action: () => void): void {
    if (!this.dragged) action();
  }

  private scrollTo(to: number): void {
    const next = Math.round(Phaser.Math.Clamp(to, 0, this.scrollMax));
    const d = this.scrollY - next;
    this.scrollY = next;
    for (const o of this.scrolled()) o.y += d;
    this.clip();
  }

  uiBounds(): UiBound[] {
    const out: UiBound[] = [this.next.bound(), this.map.bound(), this.retry.bound()];
    for (const [id, t] of [['heading', this.heading], ['subtitle', this.sub], ['stats', this.stats], ['rules-title', this.rulesTitle], ['rules', this.rules], ['news', this.news], ['rewards', this.rewards]] as const) {
      if (!t.text) continue;
      const b = textBound(id, t);
      // F12.3: con desplazamiento, solo la parte que se ve (encima de los botones)
      if (this.scrollMax > 0) {
        const cut = this.cuts[this.view.split && b.x >= this.view.split ? 1 : 0];
        const y0 = Math.max(cut.top, b.y);
        b.h = Math.min(cut.bottom, b.y + b.h) - y0;
        b.y = y0;
        if (b.h <= 0) continue;
      }
      out.push(b);
    }
    if (this.scrollMax > 0) {
      const x = Math.round(this.panel.x + this.panel.width / 2) - 7;
      if (this.scrollY < this.scrollMax) out.push({ ...textBound('more-down', this.more), kind: 'area' });
      if (this.scrollY > 0) out.push({ id: 'more-up', kind: 'area', x, y: this.view.top - 10, w: 14, h: 8 });
    }
    if (this.community?.visible) out.push(textBound('community', this.community));
    return out;
  }
}
