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
 * `GetCampaignLevels` (en live y en simulado); si el nivel no trae `Rewards`, la tarjeta no cambia (ni hueco). Con
 * recompensas (o con textos largos), si el mapa no cabe se aprieta por pasos (`Density`) y, si ni así, se desplaza con BACK siempre a la vista.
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
import { gateAsk } from './gateDialog';
import type { CaseGates } from './gates';
import { installGates } from './installGates';
import { SecretCard } from '../secret/SecretCard';
import { installSecrets } from '../secret/installSecrets';
import { campaignHook, chapterUrl, go, secretUrl } from './context';
import { savedState } from './resume';
import { campaignErrorKind, serverMap, type ServerMap } from './levels';
import { ruleLines } from './rules.js';
import { levelForChapter } from './levels';
import { packRewards, parseRewards, type RewardTier } from './rewards';
import { communityOn } from './community.js';

/**
 * F12.3: cómo se pinta una tarjeta. `full` = la de siempre (más las recompensas si las hay). `compact` = estado en la fila
 * del título del caso y menos aire. `tight` = además sin la pista del ★★★, con los nombres largos acortados y menos hueco entre
 * piezas.
 */
type Density = 'full' | 'compact' | 'tight';

interface Card {
  chapter: number;
  state: CaseState;
  bg: Phaser.GameObjects.Rectangle;
  head: Phaser.GameObjects.Text;
  title: Phaser.GameObjects.Text;
  status: Phaser.GameObjects.Text;
  /** F12.3: «REWARDS: 1★ … · 2★ … · 3★ …» (vacío y oculto si el nivel no trae recompensas). */
  rewards: Phaser.GameObjects.Text;
  /** F12.3: el estado sin la pista del ★★★, el estado corto (tarjeta compacta) y la pista ('' si no hay). */
  statusLine: string;
  statusShort: string;
  hint: string;
  /** La pista en su propio texto (solo en la tarjeta compacta; en la de siempre va bajo el estado). */
  hintText: Phaser.GameObjects.Text;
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
  /** F12.11: progreso del objetivo de comunidad; solo existe si hay algo que enseñar. */
  private community: Phaser.GameObjects.Text | null = null;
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
  /** F12.9: el candado de los expedientes 3-5 (null = apagado). */
  private gates: CaseGates | null = null;
  /** F12.10: la tarjeta de los archivos secretos (null = apagados). */
  private secret: SecretCard | null = null;

  /** F12.3: desplazamiento (solo con recompensas y si no cabe de ninguna forma legible): px subidos y tope. */
  private scrollY = 0;
  private scrollMax = 0;
  /** Banda opaca detrás de BACK en vertical, mientras hay desplazamiento. */
  private footer!: Phaser.GameObjects.Rectangle;
  /** F12.3: apaisado estrecho con premios: los desbloqueos van tras los expedientes y se desplazan con ellos. */
  private narrow = false;
  private drag: { y: number; from: number } | null = null;
  /** El gesto en curso ha desplazado: al soltar no se abre ni se pulsa nada. */
  private dragged = false;

  constructor() {
    super('CampaignMapScene');
  }

  create(): void {
    this.cards = [];
    this.cosmetics = [];
    this.ready = false;
    this.community = null;
    this.server = null;
    this.secret = null;
    this.notice = false;
    this.rewardTiers = new Map();
    this.scrollY = 0;
    this.scrollMax = 0;
    this.drag = null;
    this.dragged = false;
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
        statusLine: '',
        statusShort: '',
        hint: '',
        hintText: txt(this, '', MIN_TEXT, C.green, 'left').setVisible(false),
        stars: new StarRow(this),
        restart: new Button(this, `restart-${n}`, t('map.startOver'), () => { if (!this.dragged) this.askRestart(n); }, { color: C.red }),
      };
      bg.setInteractive({ useHandCursor: true });
      bg.on('pointerdown', () => { if (card.state === 'open') bg.setFillStyle(C.borderN); });
      bg.on('pointerout', () => bg.setFillStyle(card.state === 'open' ? C.panel2N : C.panelN));
      bg.on('pointerup', () => {
        bg.setFillStyle(card.state === 'open' ? C.panel2N : C.panelN);
        if (!this.dragged) this.openCase(n);
      });
      this.cards.push(card);
    }
    for (const u of UNLOCKS) {
      this.cosmetics.push({ id: u.id, btn: new Button(this, `unlock-${u.id}`, t(`unlock.${u.id}`), () => { if (!this.dragged) this.toggle(u.id); }) });
    }
    this.footer = this.add.rectangle(0, 0, 10, 10, C.bgN).setOrigin(0, 0).setInteractive().setVisible(false);
    this.back = new Button(this, 'back', t('map.back'), () => this.scene.start('FunticoMenuScene'));
    this.confirm = {
      shade: this.add.rectangle(0, 0, 10, 10, C.bgN, 0.82).setOrigin(0, 0).setInteractive(),
      panel: this.add.rectangle(0, 0, 10, 10, C.panelN).setOrigin(0, 0).setStrokeStyle(2, C.borderN),
      text: txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0),
      yes: new Button(this, 'confirm-restart', t('map.startOver'), () => this.doRestart(), { color: C.red }),
      no: new Button(this, 'confirm-cancel', t('map.keepPlaying'), () => this.closeConfirm()),
    };
    this.closeConfirm();
    this.installScroll();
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
      community: () => this.community?.text ?? null,
      rewards: () => this.cards.map((c) => ({ chapter: c.chapter, tiers: this.rewardTiers.get(c.chapter) ?? [], text: c.rewards.visible ? c.rewards.text : '' })),
    };
    void this.loadUser().then(() => {
      void this.syncGates();
      return this.loadCommunity();
    });
  }

  /** F12.9b: con el mapa ya puesto, lo abierto en otro dispositivo. Apagado o con el servidor caído, el mapa no cambia. */
  private async syncGates(): Promise<void> {
    const gates = this.gates;
    if (!gates || !this.ready || !(await gates.sync()) || this.gates !== gates || !this.sys.isActive()) return;
    this.refresh();
    this.layout(this.scale.width, this.scale.height);
  }

  /** F12.11: después de todo lo demás y sin bloquear; apagado, cerrado o con fallo, el mapa no cambia. */
  private async loadCommunity(): Promise<void> {
    const bridge = this.registry.get(REG.bridge) as FunticoBridge | undefined;
    if (!bridge || !this.ready || !this.sys.isActive()
      || !communityOn({ flag: import.meta.env.VITE_FUNTICO_COMMUNITY, mode: bridge.mode, guest: this.guest, search: location.search })) return;
    const r = await bridge.getCommunityGoal();
    if (!r.ok || !r.value || !this.sys.isActive()) return;
    this.community = txt(this, t('community.goal', { current: r.value.current, target: r.value.target }), MIN_TEXT, C.green, 'left');
    this.layout(this.scale.width, this.scale.height);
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
      const gates = installGates(bridge, { guest: this.guest, userId: this.userId, player: u.ok ? u.value.UserId : null, search: location.search });
      if (gates === 'no-user') { // F12.9: con candado y sin saber de quién es el libro no se abre nada
        this.showNotice(t('camp.errRetry'));
        return;
      }
      this.gates = gates;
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
    const files = bridge && installSecrets(bridge, { guest: this.guest, userId: this.userId, search: location.search });
    if (files) {
      this.secret = new SecretCard(this, files, {
        open: (id) => go(secretUrl(id)),
        changed: () => this.layout(this.scale.width, this.scale.height),
        tapped: () => !this.dragged,
      });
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
    const c = this.server?.cases[n - 1];
    const local = this.guest ? guestCaseState(caseState(this.progress, n), n) : caseState(this.progress, n);
    const base = this.server ? c?.state ?? 'soon' : local;
    return this.gates?.state(base, n, this.progress, c?.completed) ?? base; // F12.9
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
    if (!this.ready) return;
    const state = this.stateOf(n);
    if (state === 'gated') {
      // F12.9: la ventana del candado; si se abre, se entra
      void this.gates?.request(n).then((ok) => { if (ok) go(chapterUrl(n)); });
      return;
    }
    if (state !== 'open') return;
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
      const best = rec.bestTimeS !== null ? formatTime(rec.bestTimeS) : null;
      const set = (line: string, short: string, color: string): void => { c.statusLine = line; c.statusShort = short; c.status.setColor(color); };
      if (c.state === 'soon') set(t('map.soon'), t('map.soon'), C.grey);
      else if (c.state === 'locked') set(t('map.locked', { n: c.chapter - 1 }), t('map.lockedShort', { n: c.chapter - 1 }), C.lilacDim);
      else if (c.state === 'gated' && this.gates) set(t('gate.opens', { ask: gateAsk(this.gates) }), gateAsk(this.gates), C.yellow);
      else if (this.inProgress(c.chapter)) set(best !== null ? t('map.bestResume', { time: best }) : t('map.resume'), t('map.resume'), C.yellow);
      else if (best !== null) set(t('map.bestPlay', { time: best }), best, C.green);
      else set(t('map.play'), t('map.play'), C.green);
      // F3.4 (live): la pista del ★★★ desde las StarRules del nivel
      const rules = this.server?.cases[c.chapter - 1]?.rules;
      c.hint = c.state === 'open' && rules ? t('camp.hint3', { rule: ruleLines(rules, t)[2] }) : '';
      c.rewards.setVisible(this.tiersOf(c).length > 0);
      c.rewards.setAlpha(1);
      c.bg.setFillStyle(c.state === 'open' ? C.panel2N : C.panelN);
      c.head.setAlpha(c.state === 'open' ? 1 : 0.6);
      c.title.setColor(c.state === 'soon' ? C.grey : C.white);
      c.restart.setVisible(this.showRestart(c));
    }
    for (const { id, btn } of this.cosmetics) {
      const def = UNLOCKS.find((u) => u.id === id)!;
      if (!isUnlocked(this.progress, id)) btn.setText(t('map.unlockLocked', { label: t(`unlock.${id}`), n: def.stars })).setEnabled(false);
      else btn.setText(t(isActive(this.progress, id) ? 'map.unlockOn' : 'map.unlockOff', { label: t(`unlock.${id}`) })).setEnabled(true);
    }
  }

  /** F12.3: recompensas que enseña una tarjeta (ninguna si el expediente no está disponible). */
  private tiersOf(c: Card): RewardTier[] {
    return c.state === 'soon' ? [] : this.rewardTiers.get(c.chapter) ?? [];
  }

  private showRestart(c: Card): boolean {
    return this.ready && c.state === 'open' && this.inProgress(c.chapter);
  }

  private onResize(size: Phaser.Structs.Size): void {
    this.layout(size.width, size.height);
  }

  /** Mide una línea con la fuente y el tamaño que ya tiene `o` (deja el texto cambiado: hay que ponerlo después). */
  private lineWidth(o: Phaser.GameObjects.Text, s: string): number {
    o.setWordWrapWidth(null).setText(s);
    return o.width;
  }

  /** F12.3: las recompensas de la tarjeta en las menos líneas posibles de ancho `w`, sin partir un escalón. */
  private fitRewards(c: Card, w: number, cut: boolean): void {
    if (!c.rewards.visible) return;
    const text = packRewards(this.tiersOf(c), (s) => this.lineWidth(c.rewards, s) <= w, { prefix: t('map.rewards', { list: '' }), cut });
    c.rewards.setWordWrapWidth(w, true).setText(text);
  }

  /** Coloca un expediente en (x, y) con ancho w; devuelve su alto. */
  private placeCard(c: Card, x: number, y: number, w: number, fs: number, minH = 0, density: Density = 'full'): number {
    if (density !== 'full') return this.placeCompact(c, x, y, w, fs, minH, density);
    c.stars.setVisible(c.state !== 'soon');
    c.hintText.setVisible(false);
    c.status.setText(c.hint ? `${c.statusLine}\n${c.hint}` : c.statusLine);
    const pad = Math.max(8, Math.round(fs * 0.6));
    const starSize = Math.round(fs * 1.3);
    const starsW = 3 * starSize + 2 * Math.round(starSize * 0.25);
    for (const t of [c.head, c.title, c.status, c.rewards]) t.setFontSize(fs).setLineSpacing(Math.round(fs * 0.4));
    c.title.setWordWrapWidth(Math.max(40, w - 2 * pad), true);
    c.status.setWordWrapWidth(Math.max(40, w - 2 * pad), true);
    this.fitRewards(c, Math.max(40, w - 2 * pad), false);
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
    return this.placeCardBg(c, x, y, w, Math.max(MIN_TOUCH, minH, Math.ceil(yy - y)));
  }

  private placeCardBg(c: Card, x: number, y: number, w: number, h: number): number {
    c.bg.setPosition(Math.round(x), Math.round(y)).setSize(Math.round(w), h);
    c.bg.input?.hitArea.setTo(0, 0, Math.round(w), h);
    return h;
  }

  /**
   * F12.3: tarjeta compacta (mapa con recompensas): «CASE n», estado y estrellas en una fila (el título también, si
   * cabe) y debajo las recompensas. Bloqueado: sin las tres estrellas vacías, para que quepa qué caso hay que cerrar.
   */
  private placeCompact(c: Card, x: number, y: number, w: number, fs: number, minH: number, density: Density): number {
    const pad = 6;
    const line = 4;
    const inner = Math.max(40, w - 2 * pad);
    const left = Math.round(x + pad);
    for (const o of [c.head, c.title, c.status, c.rewards]) o.setFontSize(fs).setLineSpacing(line);
    const showStars = c.state === 'open';
    const starSize = fs + 1;
    const starsW = showStars ? 3 * starSize + 2 * Math.round(starSize * 0.25) : 0;
    c.stars.setVisible(showStars);
    // fila 1: caso (y título) a la izquierda; estado y estrellas a la derecha
    const right = x + w - pad - (showStars ? starsW + 10 : 0);
    const room = right - left - c.head.width - 10;
    if (this.lineWidth(c.status, c.statusLine) > room) c.status.setText(c.statusShort);
    // F12.9/F12.10: el estado que no cabe junto al caso (lo que pide el candado, «TRAS CASO n» o «PLAY» con las
    // tarjetas estrechadas por la del archivo secreto) va en su propia línea (abajo)
    const below = (this.gates !== null || this.secret !== null) && c.status.width > room;
    const statusW = below ? 0 : c.status.width;
    c.title.setWordWrapWidth(null);
    const inline = c.title.width + fs <= room - statusW;
    if (!inline) c.title.setWordWrapWidth(inner, true);
    const rowH = Math.max(c.head.height, below ? 0 : c.status.height, starSize);
    let yy = Math.round(y + pad);
    c.head.setPosition(left, yy);
    c.status.setPosition(Math.round(right - statusW), yy);
    c.stars.place(x + w - pad - starsW, yy + (rowH - starSize) / 2, starSize, caseRecord(this.progress, c.chapter).stars);
    if (inline) c.title.setPosition(Math.round(left + c.head.width + fs), yy);
    yy += rowH + line;
    if (!inline) {
      c.title.setPosition(left, yy);
      yy += c.title.height + line;
    }
    if (below) {
      c.status.setWordWrapWidth(inner, true).setText(c.statusLine).setPosition(left, yy);
      yy += c.status.height + line;
    }
    this.fitRewards(c, inner, density === 'tight');
    c.hintText.setVisible(c.hint !== '' && density === 'compact');
    if (c.hintText.visible) {
      c.hintText.setFontSize(fs).setLineSpacing(line).setWordWrapWidth(inner, true).setText(c.hint).setPosition(left, yy);
      yy += c.hintText.height + line;
    }
    if (c.rewards.visible) {
      c.rewards.setPosition(left, yy);
      yy += c.rewards.height + line;
    }
    if (this.showRestart(c)) yy += c.restart.place(left, yy, Math.min(inner, fs * 18), MIN_TOUCH, fs) + line; // «EMPEZAR DE CERO» en una línea
    return this.placeCardBg(c, x, y, w, Math.max(MIN_TOUCH, minH, Math.ceil(yy - line + pad - y)));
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
    this.community?.setFontSize(base);
    this.extrasTitle.setFontSize(base);
    let gap = Math.max(6, Math.round(base * 0.5));
    // F12.3: la primera densidad que cabe (si cabe la de siempre, el mapa de siempre)
    const withRewards = this.cards.some((c) => c.rewards.visible);
    // (sin recompensas solo se aprieta si no cabe: en es los textos son largos)
    const densities: Density[] = ['full', 'compact', 'tight'];
    let density: Density = 'full';
    this.scrollMax = 0;
    this.footer.setVisible(false);
    this.narrow = !portrait && withRewards && aw < 760;
    // Si en apaisado BACK no cabe bajo los desbloqueos (es a 568x320, con o sin candado u objetivo de comunidad), una
    // columna como en vertical (en `narrow` los desbloqueos ya van en la columna que se desplaza)
    const stacked = portrait || (!this.narrow && !this.sideFits(aw, ah, base, gap, withRewards));
    if (stacked) {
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
        if (this.community) {
          this.community.setWordWrapWidth(w, true).setPosition(x, y - gap);
          y += this.community.height + gap;
        }
        this.cards.forEach((c, i) => {
          const h = this.placeCard(c, x, y, w, base, grow > 0 ? Math.round((natural[i] ?? 0) * (1 + grow)) : 0, density);
          if (!grow) natural[i] = h;
          y += h + gap;
        });
        if (this.secret) y += this.secret.place(x, y, w, base) + gap;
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
      let total = 0;
      for (density of densities) {
        if (density === 'tight') gap = 4;
        total = place(ay);
        if (total <= ah) break;
      }
      const cardsH = natural.reduce((a, b) => a + b, 0);
      const grow = total < ah && cardsH > 0 ? Math.min(0.45, ((ah - total) * 0.75) / cardsH) : 0;
      if (grow > 0) total = place(ay, grow);
      if (total < ah) place(ay + Math.round((ah - total) / 2), grow);
      else if (total > ah) {
        // ni apretado cabe: lo de arriba se desplaza y BACK se queda abajo, sobre una banda opaca
        const by = ay + ah - this.back.bg.height;
        this.back.place(x, by, w, MIN_TOUCH + 4, base);
        this.footer.setPosition(0, by - gap).setSize(width, height - by + gap).setVisible(true);
        this.footer.input?.hitArea.setTo(0, 0, width, height - by + gap);
        this.scrollMax = Math.ceil(total - ah);
      }
    } else if (this.narrow) {
      this.layoutNarrow(ax, ay, aw, ah, base, gap);
    } else {
      // F12.3: con recompensas, el panel cede ancho a los expedientes
      const lw = this.sideWidth(aw, withRewards);
      const lx = ax;
      this.heading.setFontSize(Phaser.Math.Clamp(Math.floor(lw / 11), 18, 40));
      let y = ay;
      this.heading.setPosition(lx, y);
      y += this.heading.height + gap;
      this.total.setPosition(lx, y);
      y += this.total.height + gap * 3;
      if (this.community) {
        this.community.setWordWrapWidth(lw, true).setPosition(lx, y - gap * 2);
        y += this.community.height + gap;
      }
      this.extrasTitle.setPosition(lx, y);
      y += this.extrasTitle.height + gap;
      for (const { btn } of this.cosmetics) y += btn.place(lx, y, lw, 48, base) + gap;
      this.back.place(lx, Math.max(y + gap, ay + ah - Math.max(MIN_TOUCH, 48)), lw, MIN_TOUCH + 4, base);
      const rx = lx + lw + 2 * gap + 8;
      const rw = ax + aw - rx;
      const colGap = gap;
      const cw = (rw - colGap) / 2;
      const rows = Math.ceil(this.cards.length / 2);
      // primero se mide (alto natural) y cada fila va al alto de su tarjeta más alta; luego todas crecen en la misma
      // proporción (hasta +40 %) si sobra alto. F3.3: por filas, para que el «START OVER» de una tarjeta no estire las
      // filas de las demás (en 844x390 no cabría).
      // F12.3: en compacto, el último expediente (impar) ocupa la fila entera: menos líneas.
      const widthOf = (i: number): number => (density !== 'full' && !this.secret && i === this.cards.length - 1 && i % 2 === 0 ? rw : cw);
      let need: number[] = [];
      for (density of densities) {
        if (density === 'tight') gap = 4;
        need = new Array<number>(rows).fill(0);
        this.cards.forEach((c, i) => { const r = Math.floor(i / 2); need[r] = Math.max(need[r], this.placeCard(c, rx + (i % 2) * (cw + colGap), ay, widthOf(i), base, 0, density)); });
        // F12.10: los archivos secretos, en el hueco que deja el quinto expediente
        if (this.secret) need[rows - 1] = Math.max(need[rows - 1], this.secret.place(rx + cw + colGap, ay, cw, base));
        if (need.reduce((x, y) => x + y, 0) + (rows - 1) * gap <= ah) break;
      }
      const sum = need.reduce((x, y) => x + y, 0);
      const g = sum > 0 ? Math.max(1, Math.min(1.4, (ah - (rows - 1) * gap) / sum)) : 1;
      const hs = need.map((n) => Math.floor(n * g));
      const blockH = hs.reduce((x, y) => x + y, 0) + (rows - 1) * gap;
      let top = ay + Math.max(0, Math.round((ah - blockH) / 2));
      hs.forEach((h, r) => {
        for (const i of [2 * r, 2 * r + 1]) if (this.cards[i]) this.placeCard(this.cards[i], rx + (i % 2) * (cw + colGap), top, widthOf(i), base, h, density);
        if (this.secret && r === rows - 1) this.secret.place(rx + cw + colGap, top, cw, base, h);
        top += h + gap;
      });
      // ni apretado cabe: se desplazan los expedientes; el panel de la izquierda (con BACK) se queda quieto
      if (blockH > ah) this.scrollMax = Math.ceil(blockH - ah);
    }
    const keep = Math.min(this.scrollY, this.scrollMax);
    this.scrollY = 0;
    this.scrollTo(keep);
    this.layoutConfirm(width, height, base);
  }

  /** Ancho del panel izquierdo en apaisado. */
  private sideWidth(aw: number, withRewards: boolean): number {
    return Math.min(Math.round(aw * (withRewards ? 0.3 : 0.34)), 420);
  }

  /** ¿Cabe el panel izquierdo entero, con BACK, en el alto `ah`? (coloca para medir; `layout` recoloca). */
  private sideFits(aw: number, ah: number, fs: number, gap: number, withRewards: boolean): boolean {
    const lw = this.sideWidth(aw, withRewards);
    this.heading.setFontSize(Phaser.Math.Clamp(Math.floor(lw / 11), 18, 40));
    let h = this.heading.height + this.total.height + this.extrasTitle.height + gap * 5;
    if (this.community) h += this.community.setWordWrapWidth(lw, true).height + gap;
    for (const { btn } of this.cosmetics) h += btn.place(0, 0, lw, 48, fs) + gap;
    return h + gap + MIN_TOUCH + 4 <= ah;
  }

  /** F12.3: arrastrar o rueda desplazan el mapa cuando no cabe (`scrollMax` > 0); si cabe, no hacen nada. */
  private installScroll(): void {
    const k = this.confirm;
    this.footer.setDepth(1);
    for (const o of [this.back.bg, this.back.label]) o.setDepth(1);
    for (const o of [k.shade, k.panel, k.text, k.yes.bg, k.yes.label, k.no.bg, k.no.label]) o.setDepth(2);
    // el botón oye `pointerup` antes que la escena, pero `dragged` se decidió ya en `pointermove`
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => { this.dragged = false; this.drag = this.scrollMax > 0 && this.confirmFor === null ? { y: p.y, from: this.scrollY } : null; });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drag || !p.isDown) return;
      if (Math.abs(p.y - this.drag.y) > 8) this.dragged = true;
      if (this.dragged) this.scrollTo(this.drag.from + this.drag.y - p.y);
    });
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => { if (this.confirmFor === null) this.scrollTo(this.scrollY + dy); });
  }

  /**
   * F12.3: apaisado estrecho con premios (568x320, 667x375): a la izquierda solo cabecera, estrellas y BACK fijo; a la
   * derecha, una columna con los expedientes (sin recortar premios) y los desbloqueos, que se desplaza.
   */
  private layoutNarrow(ax: number, ay: number, aw: number, ah: number, fs: number, gap: number): void {
    const lw = Math.max(210, Math.round(aw * 0.34)); // «EXPEDIENTES» a 18 px y «ESTRELLAS 0/15» caben
    this.heading.setFontSize(Phaser.Math.Clamp(Math.floor(lw / 11), 18, 40)).setPosition(ax, ay);
    this.total.setPosition(ax, ay + this.heading.height + gap);
    this.community?.setWordWrapWidth(lw, true).setPosition(ax, this.total.y + this.total.height + gap);
    this.back.place(ax, ay + ah - (MIN_TOUCH + 4), lw, MIN_TOUCH + 4, fs);
    const x = ax + lw + 2 * gap + 8;
    const w = ax + aw - x;
    let y = ay;
    for (const c of this.cards) y += this.placeCard(c, x, y, w, fs, 0, 'compact') + gap;
    if (this.secret) y += this.secret.place(x, y, w, fs) + gap;
    y += gap;
    this.extrasTitle.setPosition(x, y);
    y += this.extrasTitle.height + gap;
    for (const { btn } of this.cosmetics) y += btn.place(x, y, w, 48, fs) + gap;
    this.scrollMax = Math.max(0, Math.ceil(y - gap - ay - ah));
  }

  /** Lleva el desplazamiento a `to` (entre 0 y el tope) moviendo lo ya colocado. */
  private scrollTo(to: number): void {
    const next = Math.round(Phaser.Math.Clamp(to, 0, this.scrollMax));
    const d = this.scrollY - next;
    this.scrollY = next;
    if (!d) return;
    const moved: Array<{ y: number }> = this.cards.flatMap((c) => [c.bg, c.head, c.title, c.status, c.rewards, c.hintText, ...c.stars.stars, c.restart.bg, c.restart.label]);
    if (this.secret) moved.push(...this.secret.objects);
    // en vertical se mueve todo menos BACK
    if (this.footer.visible) moved.push(this.heading, this.total, ...(this.community ? [this.community] : []));
    if (this.footer.visible || this.narrow) moved.push(this.extrasTitle, ...this.cosmetics.flatMap(({ btn }) => [btn.bg, btn.label]));
    for (const o of moved) o.y += d;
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
      if (c.hintText.visible) out.push(textBound(`case-${c.chapter}-hint`, c.hintText));
      if (c.restart.bg.visible) out.push(c.restart.bound());
    }
    if (this.secret) out.push(...this.secret.bounds());
    if (this.confirmFor !== null) {
      out.push({ id: 'confirm', kind: 'area', x: this.confirm.panel.x, y: this.confirm.panel.y, w: this.confirm.panel.width, h: this.confirm.panel.height });
      out.push(textBound('confirm-text', this.confirm.text), this.confirm.no.bound());
      if (!this.notice) out.push(this.confirm.yes.bound());
    }
    if (this.community) out.push(textBound('community', this.community));
    for (const { btn } of this.cosmetics) out.push(btn.bound());
    out.push(this.back.bound());
    for (const [id, t] of [['heading', this.heading], ['total', this.total], ['unlocks', this.extrasTitle]] as const) out.push(textBound(id, t));
    return out;
  }
}
