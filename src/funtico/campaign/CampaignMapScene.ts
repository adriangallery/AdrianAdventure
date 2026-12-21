/**
 * F3.2a (plan FUNTICO_ADVENTURE): mapa de Campaign. Cinco expedientes («case files», los títulos de
 * ChapterManager.CHAPTERS), los cinco jugables (F3.5): el N se abre con ≥ 1 estrella en el N-1; el 5 incluye el
 * epílogo. Cada expediente
 * pinta sus estrellas (0–3) y su mejor tiempo. Debajo, los desbloqueos cosméticos por estrellas totales (se encienden y
 * apagan aquí). En vertical, una columna; en horizontal, panel a la izquierda y expedientes en dos columnas. Se
 * recoloca en caliente (Scale.RESIZE). Abrir un expediente navega a campaign.html?chapter=N.
 *
 * F3.4, en LIVE: el mapa sale de `GetCampaignLevels(false)` (abierto/bloqueado, `BestStars`, `TotalStarsEarned/MaxStars`
 * y la pista del ★★★ desde sus `StarRules`); los cosméticos cuentan las estrellas del servidor. Si la Campaign no está
 * disponible (hoy en staging, sin niveles) o no se puede leer: aviso y vuelta al menú. En simulado, como antes.
 *
 * F12.3: cada expediente enseña las recompensas de Funtico por estrellas (1★/2★/3★) de su nivel, leídas de
 * `GetCampaignLevels` (en live y en simulado); si el nivel no trae `Rewards`, la tarjeta no cambia (ni hueco).
 */
import { t } from '../i18n';
import Phaser from 'phaser';
import { CHAPTERS } from '@/systems/ChapterManager';
import type { FunticoBridge } from '../FunticoBridge';
import type { CampaignLevelsViewModel } from '../sdk/FunticoPhaserSDK';
import { Button, C, MIN_TEXT, MIN_TOUCH, REG, safeInsets, textBound, txt, type UiBound } from '../ui';
import { formatTime } from './stars';
import {
  CASE_COUNT, PLAYABLE_CASES, UNLOCKS, caseRecord, chapterSaveStore, caseState, isActive, isUnlocked, loadProgress, saveProgressTo, toggleCosmetic,
  totalStars, type CampaignProgress, type CaseState, type CosmeticId,
} from './progress';
import { campaignUserId, guestCaseState, isGuestSearch, migrateGuest, storageKeys } from './progress';
import { StarRow } from './widgets';
import { campaignHook, chapterUrl, go } from './context';
import { savedState } from './resume';
import { campaignErrorKind, serverMap, type ServerMap } from './levels';
import { ruleLines } from './rules.js';
import { levelForChapter } from './levels';
import { parseRewards, rewardsLine, type RewardTier } from './rewards';

interface Card {
  chapter: number;
  state: CaseState;
  bg: Phaser.GameObjects.Rectangle;
  head: Phaser.GameObjects.Text;
  title: Phaser.GameObjects.Text;
  status: Phaser.GameObjects.Text;
  /** F12.3: «REWARDS: 1★ … · 2★ … · 3★ …» (vacío y oculto si el nivel no trae recompensas). */
  rewards: Phaser.GameObjects.Text;
  stars: StarRow;
  /** F3.3: «START OVER» (solo con intento en curso); pide confirmación antes de descartar. */
  restart: Button;
}

/** F3.3: confirmación de «START OVER» (capa encima del mapa que se traga los toques de debajo). */
interface Confirm {
  shade: Phaser.GameObjects.Rectangle;
  panel: Phaser.GameObjects.Rectangle;
  text: Phaser.GameObjects.Text;
  yes: Button;
  no: Button;
}

export class CampaignMapScene extends Phaser.Scene {
  private heading!: Phaser.GameObjects.Text;
  private total!: Phaser.GameObjects.Text;
  private extrasTitle!: Phaser.GameObjects.Text;
  private cards: Card[] = [];
  private cosmetics: Array<{ id: CosmeticId; btn: Button }> = [];
  private back!: Button;
  private progress: CampaignProgress = loadProgress({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, null);
  private userId: number | string | null = null;
  /** F12.2: página de invitado (sin token): progreso propio y solo GUEST_CASES. */
  private readonly guest = isGuestSearch(location.search);
  private guestMigration: ReturnType<typeof migrateGuest> | null = null;
  private ready = false;
  private confirm!: Confirm;
  private confirmFor: number | null = null;
  /** F3.4: el mapa del servidor (solo live; null en simulado). */
  private server: ServerMap | null = null;
  /** F3.4: la capa de confirmación hace de aviso (un solo botón, vuelve al menú). */
  private notice = false;
  /** F12.3: recompensas por expediente, tal como las trae el nivel de Funtico. */
  private rewardTiers = new Map<number, RewardTier[]>();

  constructor() {
    super('CampaignMapScene');
  }

  create(): void {
    this.cards = [];
    this.cosmetics = [];
    this.ready = false;
    this.server = null;
    this.notice = false;
    this.rewardTiers = new Map();
    this.heading = txt(this, t('map.title'), 24, C.yellow, 'left');
    this.total = txt(this, '', MIN_TEXT, C.lilac, 'left');
    this.extrasTitle = txt(this, t('map.unlocks'), MIN_TEXT, C.yellow, 'left');
    for (let n = 1; n <= CASE_COUNT; n++) {
      const bg = this.add.rectangle(0, 0, 10, 10, C.panel2N).setOrigin(0, 0).setStrokeStyle(2, C.borderN);
      const card: Card = {
        chapter: n,
        state: 'soon',
        bg,
        head: txt(this, t('map.case', { n }), MIN_TEXT, C.yellow, 'left'),
        title: txt(this, CHAPTERS.find((c) => c.id === n)?.title.toUpperCase() ?? t('map.chapter', { n }), MIN_TEXT, C.white, 'left'),
        status: txt(this, '', MIN_TEXT, C.lilacDim, 'left'),
        rewards: txt(this, '', MIN_TEXT, C.lilac, 'left').setVisible(false),
        stars: new StarRow(this),
        restart: new Button(this, `restart-${n}`, t('map.startOver'), () => this.askRestart(n), { color: C.red }),
      };
      bg.setInteractive({ useHandCursor: true });
      bg.on('pointerdown', () => { if (card.state === 'open') bg.setFillStyle(C.borderN); });
      bg.on('pointerout', () => bg.setFillStyle(card.state === 'open' ? C.panel2N : C.panelN));
      bg.on('pointerup', () => {
        bg.setFillStyle(card.state === 'open' ? C.panel2N : C.panelN);
        if (card.state === 'open') this.openCase(n);
      });
      this.cards.push(card);
    }
    for (const u of UNLOCKS) {
      this.cosmetics.push({ id: u.id, btn: new Button(this, `unlock-${u.id}`, t(`unlock.${u.id}`), () => this.toggle(u.id)) });
    }
    this.back = new Button(this, 'back', t('map.back'), () => this.scene.start('FunticoMenuScene'));
    this.confirm = {
      shade: this.add.rectangle(0, 0, 10, 10, C.bgN, 0.82).setOrigin(0, 0).setInteractive(),
      panel: this.add.rectangle(0, 0, 10, 10, C.panelN).setOrigin(0, 0).setStrokeStyle(2, C.borderN),
      text: txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0),
      yes: new Button(this, 'confirm-restart', t('map.startOver'), () => this.doRestart(), { color: C.red }),
      no: new Button(this, 'confirm-cancel', t('map.keepPlaying'), () => this.closeConfirm()),
    };
    this.closeConfirm();
    this.refresh();
    this.layout(this.scale.width, this.scale.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      delete campaignHook().map;
    });
    campaignHook().map = {
      uiBounds: () => this.uiBounds(),
      ready: () => this.ready,
      progress: () => this.progress,
      userId: () => this.userId,
      cases: () => this.cards.map((c) => ({ chapter: c.chapter, state: c.state, resume: this.ready && this.inProgress(c.chapter), ...caseRecord(this.progress, c.chapter) })),
      open: (n: number) => this.openCase(n),
      /** F3.3: abrir descartando el intento en curso (empezar de cero a propósito). */
      openFresh: (n: number) => this.openCase(n, true),
      /** F3.3: capítulo cuya confirmación de «START OVER» está abierta (null si ninguna). */
      confirming: () => this.confirmFor,
      /** F3.4: live: el mapa del servidor; aviso abierto (texto) o null. */
      server: () => this.server,
      /** F12.2: invitado y el paso de su progreso al jugador (null si no hubo). */
      guest: () => this.guest,
      guestMigration: () => this.guestMigration,
      notice: () => (this.notice ? this.confirm.text.text : null),
      toggle: (id: CosmeticId) => this.toggle(id),
      /** F12.3: el texto de recompensas de cada expediente ('' si su nivel no trae). */
      rewards: () => this.cards.map((c) => ({ chapter: c.chapter, tiers: this.rewardTiers.get(c.chapter) ?? [], text: c.rewards.visible ? c.rewards.text : '' })),
    };
    void this.loadUser();
  }

  private async loadUser(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (bridge) {
      await bridge.init();
      const u = await bridge.getUser();
      if (!this.sys.isActive()) return;
      // F12.2: invitado (sin token) con sus claves; con jugador, lo del invitado pasa a él sin pisar nada mejor
      this.userId = campaignUserId(this.guest, u.ok ? u.value.UserId : null);
      if (!this.guest) this.guestMigration = migrateGuest(localStorage, this.userId, storageKeys(localStorage));
      if (bridge.mode === 'live') {
        const r = await bridge.getCampaignLevels(false);
        if (!this.sys.isActive()) return;
        const sm = r.ok ? serverMap(r.value, CASE_COUNT) : null;
        if (!sm || !sm.available) {
          const kind = r.ok ? 'unavailable' : campaignErrorKind(r.error);
          this.showNotice(t(kind === 'unavailable' ? 'camp.notAvailable' : kind === 'retry' ? 'camp.errRetry' : 'camp.errBug'));
          return;
        }
        this.server = sm;
        this.readRewards(r.ok ? r.value : null);
      } else {
        // F12.3: en simulado el mapa no depende del servidor, pero las recompensas salen igual del nivel
        const r = await bridge.getCampaignLevels(false);
        if (!this.sys.isActive()) return;
        if (r.ok) this.readRewards(r.value);
      }
    }
    this.progress = loadProgress(localStorage, this.userId);
    if (this.server) {
      // Estrellas del servidor (también para los cosméticos); el mejor tiempo sigue siendo local
      const cases = { ...this.progress.cases };
      for (const c of this.server.cases) {
        const rec = caseRecord(this.progress, c.chapter);
        cases[String(c.chapter)] = { ...rec, stars: c.bestStars };
      }
      this.progress = { ...this.progress, cases };
    }
    this.ready = true;
    this.refresh();
    this.layout(this.scale.width, this.scale.height);
  }

  /** F12.3: recompensas de cada expediente desde su nivel (nada si no trae `Rewards`). */
  private readRewards(vm: CampaignLevelsViewModel | null): void {
    this.rewardTiers = new Map();
    if (!vm) return;
    for (let n = 1; n <= CASE_COUNT; n++) {
      const tiers = parseRewards(levelForChapter(vm, n)?.Rewards);
      if (tiers.length) this.rewardTiers.set(n, tiers);
    }
  }

  /** F3.4: estado de un expediente: el del servidor en live, el del progreso local en simulado. */
  private stateOf(n: number): CaseState {
    if (this.server) return this.server.cases[n - 1]?.state ?? 'soon';
    return this.guest ? guestCaseState(caseState(this.progress, n), n) : caseState(this.progress, n);
  }

  /** F3.4: aviso con un solo botón (BACK → menú), sobre la capa de confirmación. */
  private showNotice(text: string): void {
    this.notice = true;
    this.confirmFor = 0;
    this.confirm.text.setText(text);
    this.confirm.no.setText(t('camp.back'));
    this.setConfirmVisible(true);
    this.confirm.yes.setVisible(false);
    this.layout(this.scale.width, this.scale.height);
  }

  /** F3.3: abrir reanuda el intento en curso (si lo hay); `fresh` lo descarta. */
  private openCase(n: number, fresh = false): void {
    if (!this.ready || this.stateOf(n) !== 'open') return;
    go(fresh ? chapterUrl(n).replace('?', '?fresh=1&') : chapterUrl(n));
  }

  /** F3.3: «START OVER» abre la confirmación; solo «START OVER» de la confirmación descarta el intento. */
  private askRestart(n: number): void {
    if (!this.ready || this.stateOf(n) !== 'open' || !this.inProgress(n)) return;
    this.confirmFor = n;
    this.confirm.text.setText(t('map.confirm', { n }));
    this.setConfirmVisible(true);
    this.layout(this.scale.width, this.scale.height);
  }

  private doRestart(): void {
    const n = this.confirmFor;
    this.closeConfirm();
    if (n !== null) this.openCase(n, true);
  }

  private closeConfirm(): void {
    if (this.notice) {
      this.scene.start('FunticoMenuScene');
      return;
    }
    this.confirmFor = null;
    this.setConfirmVisible(false);
  }

  private setConfirmVisible(v: boolean): void {
    const k = this.confirm;
    k.shade.setVisible(v);
    if (k.shade.input) k.shade.input.enabled = v;
    k.panel.setVisible(v);
    k.text.setVisible(v);
    k.yes.setVisible(v);
    k.no.setVisible(v);
  }

  /** F3.3: hay intento en curso (autoguardado del capítulo con partida). */
  private inProgress(chapter: number): boolean {
    try {
      return savedState(chapterSaveStore(localStorage, this.userId, chapter).getItem('adrian_adventure_save')) !== null;
    } catch {
      return false;
    }
  }

  private toggle(id: CosmeticId): void {
    if (!this.ready || !isUnlocked(this.progress, id)) return;
    this.progress = toggleCosmetic(this.progress, id);
    saveProgressTo(localStorage, this.userId, this.progress);
    this.refresh();
    this.layout(this.scale.width, this.scale.height);
  }

  private refresh(): void {
    const total = this.server ? this.server.totalStars : totalStars(this.progress);
    this.total.setText(t('map.stars', { n: total, max: this.server ? this.server.maxStars : CASE_COUNT * 3 }));
    for (const c of this.cards) {
      c.state = this.ready ? this.stateOf(c.chapter) : (PLAYABLE_CASES.includes(c.chapter) ? 'locked' : 'soon');
      const rec = caseRecord(this.progress, c.chapter);
      if (c.state === 'soon') c.status.setText(t('map.soon')).setColor(C.grey);
      else if (c.state === 'locked') c.status.setText(t('map.locked', { n: c.chapter - 1 })).setColor(C.grey);
      else if (this.inProgress(c.chapter)) c.status.setText(rec.bestTimeS !== null ? t('map.bestResume', { time: formatTime(rec.bestTimeS) }) : t('map.resume')).setColor(C.yellow);
      else if (rec.bestTimeS !== null) c.status.setText(t('map.bestPlay', { time: formatTime(rec.bestTimeS) })).setColor(C.green);
      else c.status.setText(t('map.play')).setColor(C.green);
      // F3.4 (live): la pista del ★★★ desde las StarRules del nivel
      const rules = this.server?.cases[c.chapter - 1]?.rules;
      if (c.state === 'open' && rules) c.status.setText(`${c.status.text}\n${t('camp.hint3', { rule: ruleLines(rules, t)[2] })}`);
      const tiers = c.state === 'soon' ? [] : this.rewardTiers.get(c.chapter) ?? [];
      c.rewards.setText(tiers.length ? t('map.rewards', { list: rewardsLine(tiers) }) : '').setVisible(tiers.length > 0);
      c.rewards.setAlpha(c.state === 'open' ? 1 : 0.75);
      c.bg.setFillStyle(c.state === 'open' ? C.panel2N : C.panelN);
      c.head.setAlpha(c.state === 'open' ? 1 : 0.6);
      c.title.setColor(c.state === 'soon' ? C.grey : C.white);
      c.stars.setVisible(c.state !== 'soon');
      c.restart.setVisible(this.showRestart(c));
    }
    for (const { id, btn } of this.cosmetics) {
      const def = UNLOCKS.find((u) => u.id === id)!;
      if (!isUnlocked(this.progress, id)) btn.setText(t('map.unlockLocked', { label: t(`unlock.${id}`), n: def.stars })).setEnabled(false);
      else btn.setText(t(isActive(this.progress, id) ? 'map.unlockOn' : 'map.unlockOff', { label: t(`unlock.${id}`) })).setEnabled(true);
    }
  }

  private showRestart(c: Card): boolean {
    return this.ready && c.state === 'open' && this.inProgress(c.chapter);
  }

  private onResize(size: Phaser.Structs.Size): void {
    this.layout(size.width, size.height);
  }

  /** Coloca un expediente en (x, y) con ancho w; devuelve su alto. */
  private placeCard(c: Card, x: number, y: number, w: number, fs: number, minH = 0): number {
    const pad = Math.max(8, Math.round(fs * 0.6));
    const starSize = Math.round(fs * 1.3);
    const starsW = 3 * starSize + 2 * Math.round(starSize * 0.25);
    for (const t of [c.head, c.title, c.status, c.rewards]) t.setFontSize(fs).setLineSpacing(Math.round(fs * 0.4));
    c.title.setWordWrapWidth(Math.max(40, w - 2 * pad), true);
    c.status.setWordWrapWidth(Math.max(40, w - 2 * pad), true);
    c.rewards.setWordWrapWidth(Math.max(40, w - 2 * pad), true);
    let yy = y + pad;
    c.head.setPosition(Math.round(x + pad), Math.round(yy));
    c.stars.place(x + w - pad - starsW, yy + (c.head.height - starSize) / 2, starSize, caseRecord(this.progress, c.chapter).stars);
    yy += Math.max(c.head.height, starSize) + Math.round(fs * 0.4);
    c.title.setPosition(Math.round(x + pad), Math.round(yy));
    yy += c.title.height + Math.round(fs * 0.4);
    c.status.setPosition(Math.round(x + pad), Math.round(yy));
    yy += c.status.height + pad;
    if (c.rewards.visible) {
      c.rewards.setPosition(Math.round(x + pad), Math.round(yy - Math.round(pad / 2)));
      yy += c.rewards.height + Math.round(pad / 2);
    }
    if (this.showRestart(c)) {
      const bw = Math.min(w - 2 * pad, Math.max(MIN_TOUCH * 3, Math.round(fs * 14)));
      yy += c.restart.place(x + pad, yy - Math.round(pad / 2), bw, MIN_TOUCH, fs) + Math.round(pad / 2);
    }
    const h = Math.max(MIN_TOUCH, minH, Math.ceil(yy - y));
    c.bg.setPosition(Math.round(x), Math.round(y)).setSize(Math.round(w), h);
    c.bg.input?.hitArea.setTo(0, 0, Math.round(w), h);
    return h;
  }

  layout(width: number, height: number): void {
    this.cameras.main.setSize(width, height);
    const ins = safeInsets();
    const m = 12;
    const ax = ins.left + m;
    const ay = ins.top + m;
    const aw = width - ins.left - ins.right - 2 * m;
    const ah = height - ins.top - ins.bottom - 2 * m;
    const portrait = height >= width;
    const base = Phaser.Math.Clamp(Math.round(Math.min(width, height) / 46), MIN_TEXT, 20);
    this.total.setFontSize(base);
    this.extrasTitle.setFontSize(base);
    const gap = Math.max(6, Math.round(base * 0.5));
    if (portrait) {
      const w = Math.min(aw, 560);
      const x = ax + (aw - w) / 2;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor(w / 12), 18, 36));
      // F3.2c: el sobrante de alto va primero a las tarjetas (hasta +45 % cada una) y el resto se reparte arriba y abajo
      // (antes todo el sobrante quedaba como aire arriba y abajo de la columna)
      const natural: number[] = [];
      const place = (top: number, grow = 0): number => {
        let y = top;
        this.heading.setPosition(x, y);
        y += this.heading.height + gap;
        this.total.setPosition(x, y);
        y += this.total.height + gap * 2;
        this.cards.forEach((c, i) => {
          const h = this.placeCard(c, x, y, w, base, grow > 0 ? Math.round((natural[i] ?? 0) * (1 + grow)) : 0);
          if (!grow) natural[i] = h;
          y += h + gap;
        });
        y += gap;
        this.extrasTitle.setPosition(x, y);
        y += this.extrasTitle.height + gap;
        const bw = (w - gap) / 2;
        const hs = this.cosmetics.map(({ btn }, i) => btn.place(x + i * (bw + gap), y, bw, 48, base));
        // los dos del mismo alto
        const hh = Math.max(...hs);
        this.cosmetics.forEach(({ btn }, i) => btn.place(x + i * (bw + gap), y, bw, hh, base));
        y += hh + gap * 2;
        y += this.back.place(x, y, w, MIN_TOUCH + 4, base);
        return y - top;
      };
      let total = place(ay);
      const cardsH = natural.reduce((a, b) => a + b, 0);
      const grow = total < ah && cardsH > 0 ? Math.min(0.45, ((ah - total) * 0.75) / cardsH) : 0;
      if (grow > 0) total = place(ay, grow);
      if (total < ah) place(ay + Math.round((ah - total) / 2), grow);
    } else {
      const lw = Math.min(Math.round(aw * 0.34), 420);
      const lx = ax;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor(lw / 11), 18, 40));
      let y = ay;
      this.heading.setPosition(lx, y);
      y += this.heading.height + gap;
      this.total.setPosition(lx, y);
      y += this.total.height + gap * 3;
      this.extrasTitle.setPosition(lx, y);
      y += this.extrasTitle.height + gap;
      for (const { btn } of this.cosmetics) y += btn.place(lx, y, lw, 48, base) + gap;
      this.back.place(lx, Math.max(y + gap, ay + ah - Math.max(MIN_TOUCH, 48)), lw, MIN_TOUCH + 4, base);
      const rx = lx + lw + 2 * gap + 8;
      const rw = ax + aw - rx;
      const cw = (rw - gap) / 2;
      const rows = Math.ceil(this.cards.length / 2);
      // primero se mide (alto natural) y cada fila va al alto de su tarjeta más alta; luego todas crecen en la misma
      // proporción (hasta +40 %) si sobra alto. F3.3: por filas, para que el «START OVER» de una tarjeta no estire las
      // filas de las demás (en 844x390 no cabría).
      const need: number[] = new Array(rows).fill(0);
      this.cards.forEach((c, i) => { const r = Math.floor(i / 2); need[r] = Math.max(need[r], this.placeCard(c, rx + (i % 2) * (cw + gap), ay, cw, base)); });
      const sum = need.reduce((x, y) => x + y, 0);
      const g = sum > 0 ? Math.max(1, Math.min(1.4, (ah - (rows - 1) * gap) / sum)) : 1;
      const hs = need.map((n) => Math.floor(n * g));
      const blockH = hs.reduce((x, y) => x + y, 0) + (rows - 1) * gap;
      let top = ay + Math.max(0, Math.round((ah - blockH) / 2));
      hs.forEach((h, r) => {
        for (const i of [2 * r, 2 * r + 1]) if (this.cards[i]) this.placeCard(this.cards[i], rx + (i % 2) * (cw + gap), top, cw, base, h);
        top += h + gap;
      });
    }
    this.layoutConfirm(width, height, base);
  }

  /** F3.3: la confirmación, centrada, en vertical y en horizontal (botones uno junto a otro si caben). */
  private layoutConfirm(width: number, height: number, fs: number): void {
    const k = this.confirm;
    k.shade.setPosition(0, 0).setSize(width, height);
    k.shade.input?.hitArea.setTo(0, 0, width, height);
    if (this.confirmFor === null) return;
    const pad = Math.max(12, fs);
    const pw = Math.min(width - 24, 520);
    const px = Math.round((width - pw) / 2);
    k.text.setFontSize(fs).setLineSpacing(Math.round(fs * 0.45)).setWordWrapWidth(pw - 2 * pad, true);
    const side = !this.notice && pw - 2 * pad >= 2 * 200 + pad;
    const bw = side ? (pw - 3 * pad) / 2 : pw - 2 * pad;
    const measure = (y: number): number => {
      let yy = y + pad;
      k.text.setPosition(Math.round(px + pw / 2), Math.round(yy));
      yy += k.text.height + pad * 1.5;
      if (side) {
        const hh = Math.max(k.no.place(px + pad, yy, bw, MIN_TOUCH + 4, fs), k.yes.place(px + 2 * pad + bw, yy, bw, MIN_TOUCH + 4, fs));
        k.no.place(px + pad, yy, bw, hh, fs);
        k.yes.place(px + 2 * pad + bw, yy, bw, hh, fs);
        yy += hh;
      } else {
        yy += k.no.place(px + pad, yy, bw, MIN_TOUCH + 4, fs);
        if (!this.notice) yy += pad + k.yes.place(px + pad, yy + pad, bw, MIN_TOUCH + 4, fs);
      }
      return Math.ceil(yy + pad - y);
    };
    const ph = measure(0);
    const py = Math.max(8, Math.round((height - ph) / 2));
    measure(py);
    k.panel.setPosition(px, py).setSize(pw, ph);
  }

  uiBounds(): UiBound[] {
    const out: UiBound[] = [];
    for (const c of this.cards) {
      out.push({ id: `case-${c.chapter}`, kind: 'button', x: c.bg.x, y: c.bg.y, w: c.bg.width, h: c.bg.height, fontPx: parseFloat(String(c.head.style.fontSize)) || 0, text: `${c.head.text} ${c.status.text}` });
      out.push(textBound(`case-${c.chapter}-head`, c.head), textBound(`case-${c.chapter}-title`, c.title), textBound(`case-${c.chapter}-status`, c.status));
      if (c.rewards.visible) out.push(textBound(`case-${c.chapter}-rewards`, c.rewards));
      if (c.restart.bg.visible) out.push(c.restart.bound());
    }
    if (this.confirmFor !== null) {
      out.push({ id: 'confirm', kind: 'area', x: this.confirm.panel.x, y: this.confirm.panel.y, w: this.confirm.panel.width, h: this.confirm.panel.height });
      out.push(textBound('confirm-text', this.confirm.text), this.confirm.no.bound());
      if (!this.notice) out.push(this.confirm.yes.bound());
    }
    for (const { btn } of this.cosmetics) out.push(btn.bound());
    out.push(this.back.bound());
    for (const [id, t] of [['heading', this.heading], ['total', this.total], ['unlocks', this.extrasTitle]] as const) out.push(textBound(id, t));
    return out;
  }
}
