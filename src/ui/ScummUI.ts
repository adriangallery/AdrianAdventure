import Phaser from 'phaser';
import { scriptedVerbs, realActionVerbs } from '@/systems/HotspotVerbs';
import type { HotspotData } from '@/types/scene.types';
import { Verb, PANEL_VERBS, VERB_LABELS } from '@/types/game.types';
import type { InventorySystem } from '@/systems/InventorySystem';
import type { InventoryItem, GameState } from '@/types/game.types';
import { TWP, FONT, LAYOUT } from '@/config/theme';
import { hasFinePointer } from '@/config/platform';
import { VERB_KEYS } from '@/systems/DesktopControls';
import { failResponses } from '@/systems/FailResponsesData';
import { MIN_TOUCH_PX } from './touchTarget';
import { sfxOf } from '@/systems/Sfx';
import { getLayoutProfile, isStackedPortrait, stackedPanelHeight } from '@/platform/LayoutProfile';
import { tapItem, isPending, sentenceText, sentenceParts, selectVerb as sentenceSelectVerb } from '@/systems/Sentence';
import { localize, formatSentence } from '@/platform/Localize';
import { itemText } from '@/platform/ItemText'; // F12.8: vacío por defecto

export const SCUMM_PANEL_MIN_HEIGHT: number = LAYOUT.PANEL_MIN_HEIGHT;
// A5.2: 44 px (zona táctil del asa en un iPhone; antes 36)
const COLLAPSED_HEIGHT = 44;
/** A5.2: alto mínimo del panel en móvil vertical: línea de acción + 3 filas de verbos de 44 px (zona táctil). */
const PORTRAIT_PANEL_MIN = 164;
/** P1: etiquetas cortas del panel vertical con verbos grandes (la frase de acción sigue con VERB_LABELS). */
const SHORT_VERB_LABELS: Partial<Record<Verb, string>> = { [Verb.PICK]: 'Take', [Verb.LOOK]: 'Look', [Verb.TALK]: 'Talk' };

/**
 * Thimbleweed Park-style SCUMM bottom panel.
 * - No borders, no separators — seamless black panel
 * - Left ~50%: 3×3 verb grid with LARGE text
 * - Between: scroll arrows column (↑↓)
 * - Right ~45%: 2-row inventory grid of dark square tiles
 * - Top: action/sentence line
 */
export class ScummUI {
  private static readonly KEY_HINT_ALPHA = 0.6;
  private scene: Phaser.Scene;
  private container: Phaser.GameObjects.Container;
  private actionLine!: Phaser.GameObjects.Text;
  /** F5.1b: la frase de acción en el texto original (QA); `actionLine` pinta la versión de `localize`. */
  private actionSource = '';
  private verbTexts: Map<Verb, Phaser.GameObjects.Text> = new Map();
  /** A2.4: letra del atajo de teclado junto a cada verbo (solo escritorio: panel ancho y puntero fino) */
  private keyHints: Map<Verb, Phaser.GameObjects.Text> = new Map();
  private invContainer!: Phaser.GameObjects.Container;
  private invScrollOffset = 0;
  private panelHeight = SCUMM_PANEL_MIN_HEIGHT;
  private fullPanelHeight = SCUMM_PANEL_MIN_HEIGHT;

  private selectedVerb: Verb = Verb.WALK;
  private hoveredObject: string | null = null;
  private selectedItem: InventoryItem | null = null;
  private inventory: InventorySystem | null = null;
  private onVerbSelect: ((verb: Verb) => void) | null = null;
  private onInventorySelect: ((item: InventoryItem) => void) | null = null;
  private onItemCombo: ((item1: InventoryItem, item2: InventoryItem) => void) | null = null;
  private renderInvTimer: ReturnType<typeof setTimeout> | null = null;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  /** A1.10: tras destroy() (UIScene parada) no se repinta nada aunque el inventario cambie durante la transición */
  private destroyed = false;

  /** Mobile collapsible state */
  /** V6: el panel plegado en móvil se recuerda entre partidas */
  private collapsed = ScummUI.readCollapsed();
  private contextId: string | null = null;
  private contextTimer: Phaser.Time.TimerEvent | null = null;
  private isMobile = false;
  /** A5.2: x donde empieza la rejilla del inventario (para que no se salga de la pantalla) */
  private invStartX = 0;
  private handleBar: Phaser.GameObjects.Container | null = null;
  /**
   * F3.2b: vertical apilado (solo con un LayoutProfile que lo pida; con el clásico siempre es false): escena arriba,
   * panel grande debajo con verbos a todo el ancho e inventario de dos filas, sin plegar.
   */
  private stacked = false;
  /** `strip` (P1, perfil con `portraitBigVerbs`): una sola fila que se desplaza de casilla en casilla con ◀ ▶. */
  private stackedInv: { slot: number; cols: number; gap: number; strip?: boolean } | null = null;
  private stripArrows: { left: Phaser.GameObjects.Text; right: Phaser.GameObjects.Text } | null = null;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.container = scene.add.container(0, 0).setDepth(500).setScrollFactor(0);
    this.detectMobile();
    this.build();
    // A1.10: con referencia, para quitarlo en destroy() (el ScaleManager es del juego y sobrevive a UIScene)
    scene.scale.on('resize', this.handleResize, this);
  }

  private handleResize(): void {
    this.detectMobile();
    // Debounce rebuilds — DOM overlays (wallet modals) trigger spurious
    // resize events on mobile Safari, causing rapid text destroy/create
    // cycles that corrupt Phaser's canvas text cache.
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      this.rebuild();
    }, 300);
  }

  private detectMobile(): void {
    const { width, height } = this.scene.scale;
    this.isMobile = height > width || Math.min(width, height) < 600;
  }

  private build(): void {
    this.container.removeAll(true);
    this.verbTexts.clear();
    this.keyHints.clear();
    this.handleBar = null;
    this.stripArrows = null;

    const { width, height } = this.scene.scale;
    const prevPanelHeight = this.panelHeight;
    const profile = getLayoutProfile();
    this.stacked = isStackedPortrait(width, height, profile);
    this.stackedInv = null;
    // F3.2b: en vertical apilado el panel no se pliega (el estado guardado no se toca: vale para horizontal)
    const collapsedNow = this.collapsed && !this.stacked;

    // Panel height — compact on mobile, standard on desktop
    const isLandscape = width > height;
    const panelRatio = this.isMobile
      ? (isLandscape ? 0.28 : 0.18)
      : 0.25;
    const minH = this.isMobile ? (isLandscape ? 120 : PORTRAIT_PANEL_MIN) : LAYOUT.PANEL_MIN_HEIGHT;
    this.fullPanelHeight = this.stacked
      ? (stackedPanelHeight(width, height, profile) as number)
      : Math.max(minH, Math.floor(height * panelRatio));

    // Effective height depends on collapsed state
    this.panelHeight = (this.isMobile && collapsedNow) ? COLLAPSED_HEIGHT : this.fullPanelHeight;

    const panelY = height - this.panelHeight;
    this.container.setPosition(0, panelY);
    this.scene.registry.set('scummPanelHeight', this.panelHeight);

    // ─── Panel background (pure black, seamless — NO border) ───
    this.container.add(
      this.scene.add.rectangle(width / 2, this.panelHeight / 2, width, this.panelHeight, TWP.PANEL_BG, TWP.PANEL_BG_ALPHA)
    );

    // ─── Font sizing — TWP verbs are BIG, use larger ref on portrait phones ───
    const refDim = this.isMobile && !isLandscape ? Math.max(width, height * 0.5) : width;
    const verbFontSize = Math.max(14, Math.min(26, Math.floor(refDim * 0.022)));
    const actionFontSize = this.stacked
      ? Math.max(profile.portraitMinFontPx, Math.min(18, Math.floor(width * 0.038)))
      : Math.max(12, Math.min(20, Math.floor(refDim * 0.018)));

    // ─── Action / sentence line — top of panel ───
    const actionY = (this.isMobile && collapsedNow) ? (COLLAPSED_HEIGHT / 2 - actionFontSize / 2) : 6;
    this.actionSource = '';
    this.actionLine = this.scene.add.text(width / 2, actionY, '', {
      fontFamily: FONT.FAMILY,
      fontSize: `${actionFontSize}px`,
      color: TWP.ACTION_LINE,
    }).setOrigin(0.5, 0);
    // F3.2b: en vertical apilado la frase larga («Use Fence Plank with Chimney») baja a una segunda línea
    if (this.stacked) this.actionLine.setWordWrapWidth(width - 16).setAlign('center').setLineSpacing(4);
    this.container.add(this.actionLine);
    this.updateActionLine();

    if (this.stacked) {
      this.buildStackedContent(width, actionFontSize);
    } else {
      // Mobile: collapsed toggle handle
      if (this.isMobile) {
        this.buildHandle(width);
      }

      // Content area (verbs + inventory) — hidden when collapsed
      if (!this.collapsed || !this.isMobile) {
        this.buildContent(width, verbFontSize, actionFontSize);
      }
    }

    // F3.2b: con un perfil de maquetación, si el panel cambia de alto al girar se avisa a GameScene para que recoloque
    // la escena con el alto bueno (con el clásico no se emite nada nuevo: el comportamiento de siempre)
    if (profile.portraitSceneRatio !== null && prevPanelHeight !== this.panelHeight) {
      this.scene.events.emit('panel:toggled');
    }
  }

  /**
   * F3.2b: panel del vertical apilado. Línea de acción arriba; verbos 3×3 a todo el ancho (celdas enteras tocables,
   * filas ≥ zona táctil mínima); debajo, inventario de dos filas con flechas a la derecha.
   */
  private buildStackedContent(width: number, actionFontSize: number): void {
    const profile = getLayoutProfile();
    if (profile.portraitBigVerbs) {
      this.buildBigVerbsContent(width, actionFontSize, profile.portraitBigVerbs);
      return;
    }
    const minTouch = Math.max(MIN_TOUCH_PX, profile.portraitMinTouchPx);
    const fontPx = Math.max(profile.portraitMinFontPx, Math.min(18, Math.floor(width * 0.038)));
    const padX = 8;
    const gap = 6;
    const verbStartY = 6 + actionFontSize * 2 + 4 + 10; // dos líneas de frase
    const arrowColW = minTouch + 4;
    // Reparto del alto: verbos (filas de ~52 px) y el resto para el inventario (dos filas de casillas tan grandes como
    // quepan con 5 columnas, 48–72 px); lo que sobre vuelve a las filas de verbos (≤ 64 px). Así no queda hueco negro.
    const avail = this.fullPanelHeight - verbStartY - 8 - 10;
    const slotW = Math.floor((width - padX * 2 - arrowColW + gap) / 5) - gap;
    const slotH = Math.floor((avail - 52 * 3 - gap) / 2);
    const slot = Math.max(minTouch + 4, Math.min(72, slotW, slotH));
    const invCols = Math.max(1, Math.floor((width - padX * 2 - arrowColW + gap) / (slot + gap)));
    const invH = slot * 2 + gap;
    const rowH = Math.max(minTouch, Math.min(64, Math.floor((avail - invH) / 3)));
    const colW = Math.floor((width - padX * 2) / LAYOUT.VERB_COLS);
    const cellPad = 3;

    PANEL_VERBS.forEach((verb, i) => {
      const col = i % LAYOUT.VERB_COLS;
      const row = Math.floor(i / LAYOUT.VERB_COLS);
      const cellX = padX + col * colW;
      const cellY = verbStartY + row * rowH;
      const isActive = verb === this.selectedVerb;
      // Celda con fondo y marco tenues (los de las casillas del inventario) para que se lea como botón
      this.container.add(
        this.scene.add.rectangle(cellX + colW / 2, cellY + rowH / 2, colW - cellPad * 2, rowH - cellPad * 2, TWP.INV_SLOT_BG, 0.9)
          .setStrokeStyle(1, TWP.INV_SLOT_BORDER, 0.8),
      );
      const text = this.scene.add.text(cellX + colW / 2, cellY + rowH / 2, localize(VERB_LABELS[verb], 'verb'), {
        fontFamily: FONT.FAMILY,
        fontSize: `${fontPx}px`,
        color: isActive ? TWP.VERB_ACTIVE : TWP.VERB_NORMAL,
      }).setPadding(2, 3).setOrigin(0.5);
      // Zona táctil = la celda entera (relativa a la esquina del texto)
      const left = text.width / 2 - colW / 2;
      const top = text.height / 2 - rowH / 2;
      text.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(left, top, colW, rowH),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
      });
      text.on('pointerover', () => { if (verb !== this.selectedVerb) text.setColor(TWP.VERB_HOVER); });
      text.on('pointerout', () => { if (verb !== this.selectedVerb) text.setColor(TWP.VERB_NORMAL); });
      text.on('pointerdown', () => this.selectVerb(verb));
      this.verbTexts.set(verb, text);
      this.container.add(text);
    });

    const invY = verbStartY + rowH * 3 + 8;
    const arrowX = width - padX - arrowColW;
    const arrowFont = Math.max(profile.portraitMinFontPx, 16);
    const mkArrow = (label: string, y: number, onTap: () => void): void => {
      const t = this.scene.add.text(arrowX + arrowColW / 2, y + slot / 2, label, {
        fontFamily: FONT.FAMILY, fontSize: `${arrowFont}px`, color: TWP.INV_ARROW,
      }).setOrigin(0.5);
      t.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(t.width / 2 - arrowColW / 2, t.height / 2 - slot / 2, arrowColW, slot),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
      });
      t.on('pointerover', () => t.setColor(TWP.INV_ARROW_HOVER));
      t.on('pointerout', () => t.setColor(TWP.INV_ARROW));
      t.on('pointerdown', onTap);
      this.container.add(t);
    };
    mkArrow('\u25B2', invY, () => { if (this.invScrollOffset > 0) { this.invScrollOffset--; this.renderInventory(); } });
    mkArrow('\u25BC', invY + slot + gap, () => { this.invScrollOffset++; this.renderInventory(); });

    this.stackedInv = { slot, cols: invCols, gap };
    this.invStartX = padX;
    this.invContainer = this.scene.add.container(padX, invY);
    this.container.add(this.invContainer);
    this.renderInventory();
  }

  /**
   * P1: vertical apilado con verbos grandes. Verbos 3×3 a todo el ancho con etiqueta corta y letra de 20–24 px (lo más
   * grande que quepa con la palabra más larga dentro de su celda); debajo, el inventario en UNA fila de casillas
   * cuadradas con ◀ ▶ a los lados (cada toque corre una casilla). Mismas fuentes, colores y marcos que el panel F3.2b.
   */
  private buildBigVerbsContent(width: number, actionFontSize: number, big: { minFontPx: number; maxFontPx: number }): void {
    const profile = getLayoutProfile();
    const minTouch = Math.max(MIN_TOUCH_PX, profile.portraitMinTouchPx);
    const padX = 8;
    const gap = 6;
    const cellPad = 3;
    const verbStartY = 6 + actionFontSize * 2 + 4 + 10; // dos líneas de frase
    const bottomPad = 10;
    const avail = this.fullPanelHeight - verbStartY - bottomPad;
    // Inventario: casillas de 48–64 px; los verbos se llevan el resto (filas de 44–72 px)
    const arrowW = minTouch;
    const stripW = width - padX * 2 - (arrowW + gap) * 2;
    const slotTarget = Math.max(minTouch + 4, Math.min(64, Math.floor((avail - gap * 2) * 0.24)));
    const invCols = Math.max(1, Math.floor((stripW + gap) / (slotTarget + gap)));
    const slot = Math.max(minTouch, Math.min(72, Math.floor((stripW + gap) / invCols) - gap, slotTarget + 8));
    const rowH = Math.max(minTouch, Math.min(72, Math.floor((avail - slot - gap * 2) / 3)));
    const colW = Math.floor((width - padX * 2) / LAYOUT.VERB_COLS);
    const labelOf = (v: Verb) => localize(SHORT_VERB_LABELS[v] ?? VERB_LABELS[v], 'verb');
    const longest = Math.max(...PANEL_VERBS.map((v) => labelOf(v).length));
    // Press Start 2P: cada letra mide lo mismo que el cuerpo
    const fit = Math.floor((colW - cellPad * 2 - 10) / longest);
    let fontPx = Math.max(profile.portraitMinFontPx, Math.min(big.maxFontPx, Math.max(big.minFontPx, fit), Math.floor((rowH - 12) * 0.6)));
    // F5.1d: si una etiqueta (traducida por `localize`) no cabe en su celda a ese tamaño, baja la letra de todas hasta
    // que quepa la más ancha (si ya caben, como en inglés, no cambia nada)
    // F10.6: una etiqueta de dos palabras que no cabe en una línea («Tirar de») pasa a dos líneas si caben en la
    // celda, en vez de bajar la letra de los nueve verbos por ella.
    // Interlineado de las etiquetas a dos líneas: más junto que el de la fuente (Press Start 2P deja mucho aire)
    const tightGap = (px: number): number => -Math.max(1, Math.round(px * 0.2));
    const probe = this.scene.add.text(0, 0, '', { fontFamily: FONT.FAMILY, fontSize: `${fontPx}px`, align: 'center' })
      .setPadding(2, 3).setLineSpacing(tightGap(fontPx)).setVisible(false);
    const room = colW - cellPad * 2;
    const shown = (v: Verb): string => {
      const one = labelOf(v);
      if (!one.includes(' ') || probe.setText(one).width <= room) return one;
      const two = one.replace(/ (?=[^ ]*$)/, '\n');
      return probe.setText(two).height <= rowH - cellPad * 2 ? two : one;
    };
    const widest = (): number => Math.max(...PANEL_VERBS.map((v) => probe.setText(shown(v)).width));
    while (fontPx > 8 && widest() > room) probe.setFontSize(--fontPx).setLineSpacing(tightGap(fontPx));
    const labels = new Map(PANEL_VERBS.map((v) => [v, shown(v)] as const));
    probe.destroy();

    PANEL_VERBS.forEach((verb, i) => {
      const col = i % LAYOUT.VERB_COLS;
      const row = Math.floor(i / LAYOUT.VERB_COLS);
      const cellX = padX + col * colW;
      const cellY = verbStartY + row * rowH;
      const isActive = verb === this.selectedVerb;
      this.container.add(
        this.scene.add.rectangle(cellX + colW / 2, cellY + rowH / 2, colW - cellPad * 2, rowH - cellPad * 2, TWP.INV_SLOT_BG, 0.9)
          .setStrokeStyle(1, TWP.INV_SLOT_BORDER, 0.8),
      );
      const text = this.scene.add.text(cellX + colW / 2, cellY + rowH / 2, labels.get(verb) ?? labelOf(verb), {
        fontFamily: FONT.FAMILY,
        fontSize: `${fontPx}px`,
        color: isActive ? TWP.VERB_ACTIVE : TWP.VERB_NORMAL,
        align: 'center',
        lineSpacing: (labels.get(verb) ?? '').includes('\n') ? tightGap(fontPx) : 0,
      }).setPadding(2, 3).setOrigin(0.5);
      const left = text.width / 2 - colW / 2;
      const top = text.height / 2 - rowH / 2;
      text.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(left, top, colW, rowH),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
      });
      text.on('pointerover', () => { if (verb !== this.selectedVerb) text.setColor(TWP.VERB_HOVER); });
      text.on('pointerout', () => { if (verb !== this.selectedVerb) text.setColor(TWP.VERB_NORMAL); });
      text.on('pointerdown', () => this.selectVerb(verb));
      this.verbTexts.set(verb, text);
      this.container.add(text);
    });

    // La tira: centrada entre las dos flechas
    const invY = verbStartY + rowH * 3 + gap * 2;
    const usedW = invCols * slot + (invCols - 1) * gap;
    const invX = padX + arrowW + gap + Math.floor((stripW - usedW) / 2);
    const arrowFont = Math.max(profile.portraitMinFontPx, 18);
    const mkArrow = (label: string, x: number, onTap: () => void): Phaser.GameObjects.Text => {
      const t = this.scene.add.text(x + arrowW / 2, invY + slot / 2, label, {
        fontFamily: FONT.FAMILY, fontSize: `${arrowFont}px`, color: TWP.INV_ARROW,
      }).setOrigin(0.5);
      t.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(t.width / 2 - arrowW / 2, t.height / 2 - slot / 2, arrowW, slot),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
      });
      t.on('pointerover', () => t.setColor(TWP.INV_ARROW_HOVER));
      t.on('pointerout', () => t.setColor(TWP.INV_ARROW));
      t.on('pointerdown', onTap);
      this.container.add(t);
      return t;
    };
    const arrowL = mkArrow('\u25C0', padX, () => { if (this.invScrollOffset > 0) { this.invScrollOffset--; this.renderInventory(); } });
    const arrowR = mkArrow('\u25B6', width - padX - arrowW, () => { this.invScrollOffset++; this.renderInventory(); });
    this.stripArrows = { left: arrowL, right: arrowR };

    this.stackedInv = { slot, cols: invCols, gap, strip: true };
    this.invStartX = invX;
    this.invContainer = this.scene.add.container(invX, invY);
    this.container.add(this.invContainer);
    this.renderInventory();
  }

  private buildHandle(width: number): void {
    const hb = this.scene.add.container(0, 0);

    const chevronText = this.collapsed ? '\u25B2' : '\u25BC';
    const chevron = this.scene.add.text(width - 30, COLLAPSED_HEIGHT / 2, chevronText, {
      fontFamily: FONT.FAMILY, fontSize: '12px', color: TWP.VERB_NORMAL,
    }).setOrigin(0.5);
    hb.add(chevron);

    const hitArea = this.scene.add.rectangle(width / 2, COLLAPSED_HEIGHT / 2, width, COLLAPSED_HEIGHT, 0x000000, 0.001)
      .setInteractive({ useHandCursor: true })
      .setData('hover', true); // F10.4: asa del panel, hover de escritorio (ui/hover.ts); los verbos no
    hb.add(hitArea);

    // A7.2 (J-7): solo pliega/despliega un toque que EMPIEZA y acaba en el asa, sobre el lienzo. Phaser también entrega
    // el «soltar» que ocurre fuera del lienzo (p. ej. el botón «Load» del panel DOM de guardado, que queda encima del
    // asa en móvil apaisado): ese toque plegaba el panel, se recordaba en localStorage y la partida cargada salía sin verbos.
    let downHere = false;
    const onCanvas = (p: Phaser.Input.Pointer) => !p.event || p.event.target === this.scene.game.canvas;
    hitArea.on('pointerdown', (p: Phaser.Input.Pointer) => { downHere = onCanvas(p); });
    hitArea.on('pointerout', () => { downHere = false; });
    hitArea.on('pointerup', (p: Phaser.Input.Pointer) => {
      const ok = downHere && onCanvas(p);
      downHere = false;
      if (ok) this.toggle();
    });

    this.container.add(hb);
    this.handleBar = hb;
  }

  private buildContent(width: number, verbFontSize: number, actionFontSize: number): void {
    // ─── Verb grid (3×3) — proportional columns based on text width ───
    const verbStartY = 6 + actionFontSize + 10; // below action line
    const verbPadLeft = Math.max(6, width * 0.015);
    // A5.2: verbos de al menos 11 px en móvil (antes 10 en un iPhone vertical)
    const mobileVerbSize = width < 500 ? Math.max(11, Math.min(14, Math.floor(width * 0.028))) : verbFontSize;
    // A5.2: en móvil las filas ocupan el alto del panel (hasta 44 px), y cada verbo se toca en toda su celda
    const fitRowH = Math.floor((this.fullPanelHeight - verbStartY - 4) / 3);
    const verbRowH = this.isMobile
      ? Math.max(22, mobileVerbSize + 8, Math.min(MIN_TOUCH_PX, fitRowH))
      : Math.max(22, mobileVerbSize + 8);
    const verbGap = Math.max(8, Math.floor(width * 0.012)); // consistent gap between columns

    // Measure max width per column — single reusable text to avoid texture churn
    const cols = LAYOUT.VERB_COLS;
    const colMaxW: number[] = new Array(cols).fill(0);
    const measure = this.scene.add.text(0, -999, '', {
      fontFamily: FONT.FAMILY, fontSize: `${mobileVerbSize}px`,
    }).setPadding(2, 3);
    // A2.4: en escritorio, la tecla de cada verbo en pequeño a su derecha (cuenta en el ancho de la columna)
    const showKeys = !this.isMobile && hasFinePointer();
    const keyFontSize = Math.max(9, Math.round(mobileVerbSize * 0.55));
    let keyW = 0;
    if (showKeys) {
      const keyMeasure = this.scene.add.text(0, -999, 'W', { fontFamily: FONT.FAMILY, fontSize: `${keyFontSize}px` });
      keyW = keyMeasure.width + 1;
      keyMeasure.destroy();
    }
    PANEL_VERBS.forEach((verb, i) => {
      measure.setText(localize(VERB_LABELS[verb], 'verb'));
      const col = i % cols;
      colMaxW[col] = Math.max(colMaxW[col], measure.width + keyW);
    });
    measure.destroy();

    // Calculate column X positions from measured widths
    const colX: number[] = [];
    let cx = verbPadLeft;
    for (let c = 0; c < cols; c++) {
      colX.push(cx);
      cx += colMaxW[c] + verbGap;
    }

    PANEL_VERBS.forEach((verb, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = colX[col];
      const textH = mobileVerbSize + 6;
      const offY = this.isMobile ? Math.max(0, Math.floor((verbRowH - textH) / 2)) : 0;
      const y = verbStartY + row * verbRowH + offY;
      const isActive = verb === this.selectedVerb;

      const text = this.scene.add.text(x, y, localize(VERB_LABELS[verb], 'verb'), {
        fontFamily: FONT.FAMILY,
        fontSize: `${mobileVerbSize}px`,
        color: isActive ? TWP.VERB_ACTIVE : TWP.VERB_NORMAL,
      })
        .setPadding(2, 3);
      if (this.isMobile) {
        // A5.2: zona táctil = la celda entera (ancho de columna + hueco, alto de fila), sin huecos muertos
        const half = Math.floor(verbGap / 2);
        text.setInteractive({
          hitArea: new Phaser.Geom.Rectangle(col > 0 ? -half : -2, -offY, colMaxW[col] + half + (col > 0 ? half : 2), verbRowH),
          hitAreaCallback: Phaser.Geom.Rectangle.Contains,
          useHandCursor: true,
        });
      } else {
        text.setInteractive({ useHandCursor: true });
      }

      text.on('pointerover', () => {
        if (verb !== this.selectedVerb) text.setColor(TWP.VERB_HOVER);
      });
      text.on('pointerout', () => {
        if (verb !== this.selectedVerb) text.setColor(TWP.VERB_NORMAL);
      });
      text.on('pointerdown', () => {
        this.selectVerb(verb);
      });

      this.verbTexts.set(verb, text);
      this.container.add(text);

      const key = VERB_KEYS[verb];
      if (showKeys && key) {
        const hint = this.scene.add.text(x + text.width, y + 2, key.toUpperCase(), {
          fontFamily: FONT.FAMILY, fontSize: `${keyFontSize}px`, color: TWP.VERB_NORMAL,
        }).setAlpha(ScummUI.KEY_HINT_ALPHA);
        this.keyHints.set(verb, hint);
        this.container.add(hint);
      }
    });

    // Total verb area width (for positioning arrows/inventory after)
    const verbAreaW = colX[cols - 1] + colMaxW[cols - 1];

    // ─── Scroll arrows column (between verbs and inventory) ───
    const arrowX = verbAreaW + verbGap;
    const arrowSize = Math.max(12, Math.min(20, Math.floor(width * 0.016)));
    const arrowTopY = verbStartY + 4;
    const arrowBotY = verbStartY + verbRowH * 3 - arrowSize - 4;
    // A5.2: cada flecha se toca en media columna (alto) y en todo el hueco entre verbos e inventario (ancho)
    const arrowHalf = Math.floor(verbGap / 2);
    const arrowHitW = arrowSize + 12 + arrowHalf - 2;
    const arrowHitH = Math.floor(verbRowH * 1.5);
    const arrowHit = (y0: number) => ({
      hitArea: new Phaser.Geom.Rectangle(-arrowHalf, y0, arrowHitW, arrowHitH),
      hitAreaCallback: Phaser.Geom.Rectangle.Contains,
      useHandCursor: true,
    });

    // Up arrow
    const upArrow = this.scene.add.text(arrowX, arrowTopY, '\u25B2', {
      fontFamily: FONT.FAMILY, fontSize: `${arrowSize}px`, color: TWP.INV_ARROW,
    }).setInteractive(arrowHit(-4));
    upArrow.on('pointerover', () => upArrow.setColor(TWP.INV_ARROW_HOVER));
    upArrow.on('pointerout', () => upArrow.setColor(TWP.INV_ARROW));
    upArrow.on('pointerdown', () => {
      if (this.invScrollOffset > 0) { this.invScrollOffset--; this.renderInventory(); }
    });
    this.container.add(upArrow);

    // Down arrow
    const downArrow = this.scene.add.text(arrowX, arrowBotY, '\u25BC', {
      fontFamily: FONT.FAMILY, fontSize: `${arrowSize}px`, color: TWP.INV_ARROW,
    }).setInteractive(arrowHit(arrowSize + 4 - arrowHitH));
    downArrow.on('pointerover', () => downArrow.setColor(TWP.INV_ARROW_HOVER));
    downArrow.on('pointerout', () => downArrow.setColor(TWP.INV_ARROW));
    downArrow.on('pointerdown', () => {
      this.invScrollOffset++;
      this.renderInventory();
    });
    this.container.add(downArrow);

    // ─── Inventory grid (right side — 2 rows of dark square tiles) ───
    const invStartX = arrowX + arrowSize + 12;
    this.invStartX = invStartX;
    this.invContainer = this.scene.add.container(invStartX, verbStartY);
    this.container.add(this.invContainer);
    this.renderInventory();

  }

  private rebuild(): void {
    this.build();
  }

  // ─── Collapse / Expand ───

  toggle(): void {
    if (this.collapsed) this.expand(); else this.collapse();
  }

  /**
   * F3.2b: alto que tendrá el panel con esta ventana (el mismo cálculo que build(), con el plegado guardado). GameScene
   * lo usa con un LayoutProfile activo para recolocar la escena al girar sin esperar a que el panel se rehaga.
   */
  static expectedPanelHeight(width: number, height: number): number {
    const stacked = stackedPanelHeight(width, height);
    if (stacked !== null) return stacked;
    const isMobile = height > width || Math.min(width, height) < 600;
    if (isMobile && ScummUI.readCollapsed()) return COLLAPSED_HEIGHT;
    const isLandscape = width > height;
    const panelRatio = isMobile ? (isLandscape ? 0.28 : 0.18) : 0.25;
    const minH = isMobile ? (isLandscape ? 120 : PORTRAIT_PANEL_MIN) : LAYOUT.PANEL_MIN_HEIGHT;
    return Math.max(minH, Math.floor(height * panelRatio));
  }

  private static readCollapsed(): boolean {
    try { return localStorage.getItem('adrian_adventure_panel_collapsed') === '1'; } catch { return false; }
  }

  /** A7.2 (J-7): al cargar una partida el panel de verbos sale desplegado (lo llama SaveButton antes de reiniciar la UI). */
  static resetCollapsed(): void { ScummUI.writeCollapsed(false); }

  private static writeCollapsed(v: boolean): void {
    try { localStorage.setItem('adrian_adventure_panel_collapsed', v ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }

  /**
   * V6: panel contextual. Con un objeto enfocado, los verbos que hacen algo de verdad se resaltan, los que no
   * tienen respuesta escrita se atenúan y el resto queda normal. Se limpia a los 5 s sin foco nuevo.
   */
  setContextHotspot(hotspot: HotspotData | null): void {
    const id = hotspot?.id ?? null;
    this.contextTimer?.remove();
    this.contextTimer = hotspot ? this.scene.time.delayedCall(5000, () => this.setContextHotspot(null)) : null;
    if (id === this.contextId) return;
    this.contextId = id;
    const scripted = hotspot ? scriptedVerbs(hotspot) : null;
    const real = hotspot ? realActionVerbs(hotspot) : null;
    for (const [verb, text] of this.verbTexts) {
      // A2.4: la letra del atajo se atenúa con su verbo
      this.keyHints.get(verb)?.setAlpha(!scripted || scripted.has(verb) ? ScummUI.KEY_HINT_ALPHA : ScummUI.KEY_HINT_ALPHA * 0.45);
      if (!scripted || !real) { text.setAlpha(1); if (verb !== this.selectedVerb) text.setColor(TWP.VERB_NORMAL); continue; }
      text.setAlpha(scripted.has(verb) ? 1 : 0.4);
      if (verb !== this.selectedVerb) text.setColor(real.has(verb) ? TWP.VERB_HOVER : TWP.VERB_NORMAL);
    }
    this.scene.registry.set('verbContext', hotspot ? { id, real: [...real!], scripted: [...scripted!] } : null);
  }

  /** Estado del contexto para pruebas: verbos atenuados y resaltados en pantalla. */
  getContextState(): { id: string | null; dimmed: string[]; highlighted: string[] } {
    const dimmed: string[] = []; const highlighted: string[] = [];
    for (const [verb, text] of this.verbTexts) {
      if (text.alpha < 0.9) dimmed.push(verb);
      else if (text.style.color === TWP.VERB_HOVER) highlighted.push(verb);
    }
    return { id: this.contextId, dimmed, highlighted };
  }

  collapse(): void {
    if (!this.isMobile || this.collapsed || this.stacked) return;
    this.collapsed = true;
    ScummUI.writeCollapsed(true);
    sfxOf(this.scene)?.play('inv_close', { volume: 0.4 });
    this.animatePanel();
  }

  expand(): void {
    if (!this.isMobile || !this.collapsed || this.stacked) return;
    this.collapsed = false;
    ScummUI.writeCollapsed(false);
    sfxOf(this.scene)?.play('inv_open', { volume: 0.4 });
    this.animatePanel();
  }

  private animatePanel(): void {
    const targetH = this.collapsed ? COLLAPSED_HEIGHT : this.fullPanelHeight;
    const targetY = this.scene.scale.height - targetH;

    this.panelHeight = targetH;
    this.scene.registry.set('scummPanelHeight', targetH);
    this.scene.events.emit('panel:toggled');

    this.build();

    this.container.setY(this.scene.scale.height);
    this.scene.tweens.add({
      targets: this.container,
      y: targetY,
      duration: 200,
      ease: 'Power2',
    });
  }

  selectVerb(verb: Verb): void {
    // A4.4: un tic suave al cambiar de verbo (no al volver a Walk desde el código: resetSelection, QA)
    if (verb !== this.selectedVerb && verb !== Verb.WALK) sfxOf(this.scene)?.play('verb_select', { volume: 0.35 });
    // Toggle: clicking the already-active verb deselects it (resets to WALK).
    // A2.18: pulsar cualquier verbo (otro o el mismo) cancela la frase a medias («Give X to …»): src/systems/Sentence.ts
    this.selectedVerb = sentenceSelectVerb({ verb: this.selectedVerb, item: this.selectedItem?.id ?? null }, verb).verb as Verb;
    this.selectedItem = null;
    for (const [v, text] of this.verbTexts) {
      const active = v === this.selectedVerb;
      text.setColor(active ? TWP.VERB_ACTIVE : TWP.VERB_NORMAL);
    }
    this.updateActionLine();
    this.onVerbSelect?.(this.selectedVerb);
  }

  getSelectedVerb(): Verb { return this.selectedVerb; }

  /**
   * A2.4 (Esc sin cinemática): suelta el objeto elegido y vuelve a Walk. Devuelve si había algo que soltar.
   */
  resetSelection(): boolean {
    const had = !!this.selectedItem || this.selectedVerb !== Verb.WALK;
    this.selectedItem = null;
    this.selectVerb(Verb.WALK);
    return had;
  }

  /** A2.4 (QA): verbos con su tecla pintada en el panel (vacío en móvil o sin ratón). */
  getKeyHints(): string[] { return [...this.keyHints.keys()]; }
  getSelectedItem(): InventoryItem | null { return this.selectedItem; }
  clearSelectedItem(): void { this.selectedItem = null; this.updateActionLine(); }
  onVerb(cb: (verb: Verb) => void): void { this.onVerbSelect = cb; }

  setHoveredObject(name: string | null): void {
    this.hoveredObject = name;
    this.updateActionLine();
  }

  /** A2.18 (QA): la frase de la línea de acción: verbo, objeto elegido, si espera destino y el texto que se ve. */
  getSentence(): { verb: string; item: string | null; pending: boolean; text: string } {
    const s = { verb: this.selectedVerb as string, item: this.selectedItem?.id ?? null };
    return { ...s, pending: isPending(s), text: this.actionLine ? this.actionSource : '' };
  }

  private updateActionLine(): void {
    // A2.18: «Use X with …» / «Give X to …» mientras espera destino (src/systems/Sentence.ts)
    const s = { verb: this.selectedVerb as string, item: this.selectedItem?.id ?? null };
    const item = this.selectedItem?.name ?? null;
    this.actionSource = sentenceText(s, VERB_LABELS[this.selectedVerb], item, this.hoveredObject);
    // F5.1b: lo pintado pasa por `localize` (identidad por defecto: el mismo texto); la QA lee `actionSource`
    const loc = (t: string | null) => (t === null ? null : localize(t, 'name'));
    const label = localize(VERB_LABELS[this.selectedVerb], 'verb');
    const shown = sentenceText(s, label, loc(item), loc(this.hoveredObject), (w) => localize(w, 'sentence'));
    // F5.1d: orden de la frase por idioma (sin plantilla instalada, `shown` tal cual)
    this.actionLine.setText(formatSentence(sentenceParts(s, label, loc(item), loc(this.hoveredObject)), shown));
    // A2.18: en un móvil vertical una frase larga («Give Hardware Wallet to Receptionist») no se sale de la pantalla
    const maxW = this.scene.scale.width - 64;
    this.actionLine.setScale(1);
    if (this.actionLine.width > maxW) this.actionLine.setScale(Math.max(0.6, maxW / this.actionLine.width));
  }

  setInventory(inv: InventorySystem): void {
    this.inventory = inv;
    inv.onChanged(() => this.scheduleRenderInventory());
    this.renderInventory();
  }

  onItemSelect(cb: (item: InventoryItem) => void): void {
    this.onInventorySelect = cb;
  }

  onCombo(cb: (item1: InventoryItem, item2: InventoryItem) => void): void {
    this.onItemCombo = cb;
  }

  /** A0.1 (QA): pulsar un objeto del inventario por id, igual que tocar su casilla. false si no lo tengo. */
  clickInventoryItem(id: string): boolean {
    const item = this.inventory?.getItems().find((i) => i.id === id);
    if (!item) return false;
    this.selectInventoryItem(item);
    return true;
  }

  /** A2.18: frase de DAR propia del objeto (antes, la respuesta al pulsarlo con GIVE); null si no tiene. */
  static giveLine(itemId: string): string | null {
    return ScummUI.ITEM_VERB_RESPONSES[itemId]?.[Verb.GIVE] ?? null;
  }

  /** Paint the active verb in the panel (sin efectos: no toca el objeto elegido). */
  private paintVerbs(): void {
    for (const [v, text] of this.verbTexts) text.setColor(v === this.selectedVerb ? TWP.VERB_ACTIVE : TWP.VERB_NORMAL);
  }

  /**
   * Inventory item clicked — behavior depends on current verb. A2.18: USE y GIVE dejan la frase a medias («Use X with …»,
   * «Give X to …») y esperan destino (NPC, hotspot u otro objeto); el resto de verbos se resuelve al momento.
   */
  private selectInventoryItem(item: InventoryItem): void {
    const { next, action } = tapItem(
      { verb: this.selectedVerb, item: this.selectedItem?.id ?? null },
      item.id,
      { immediateUse: (id) => id === 'ape_costume' },
    );

    if (action.kind === 'resolve') {
      // Objeto + objeto: «Use X with Y» (combos de global.json) o «Give X to Y» (no es una persona)
      const item1 = this.selectedItem as InventoryItem;
      this.selectedItem = null;
      this.selectedVerb = next.verb as Verb;
      this.paintVerbs();
      this.updateActionLine();
      if (action.verb === Verb.GIVE) {
        // (la respuesta va aparte: el extractor de voces lee los literales de cada emit('say', …))
        const given = failResponses.itemGive(item1.id, item.id, 'item-item');
        this.scene.events.emit('say', given.text);
      } else if (this.onItemCombo) {
        this.onItemCombo(item1, item);
      } else {
        this.scene.events.emit('say', failResponses.itemOnItem(item1.id, item.id).text);
      }
      return;
    }

    if (action.kind === 'drop' || action.kind === 'pending') {
      this.selectedItem = action.kind === 'pending' ? item : null;
      this.selectedVerb = next.verb as Verb;
      this.paintVerbs();
      this.updateActionLine();
      if (this.selectedItem) this.onInventorySelect?.(this.selectedItem);
      return;
    }

    // Al momento: verbos de un objeto sobre el objeto
    const verb = action.verb as Verb;
    // LOOK: describe the item
    if (verb === Verb.LOOK) {
      // A2.5: sin descripción propia, la bolsa itemVerbDefaults.LOOK (sin plantillas: todo con voz)
      const desc = itemText(item.id, 'LOOK') ?? ScummUI.ITEM_DESCS[item.id] ?? failResponses.itemVerb(Verb.LOOK, item.id).text;
      this.scene.events.emit('say', desc);
      return;
    }

    // USE + ape_costume: immediate equip/unequip (no combine mode)
    if (verb === Verb.USE && item.id === 'ape_costume') {
      const state = this.scene.registry.get('gameState') as GameState | undefined;
      if (state) {
        const wearing = state.flags['ape_costume_worn'] ?? false;
        state.flags['ape_costume_worn'] = !wearing;
        this.scene.registry.set('gameState', state);
        // Player.update() reads the flag each frame and swaps sprites automatically
        sfxOf(this.scene)?.play('item_use', { volume: 0.6 });
        this.scene.events.emit('say', !wearing
          ? "I put on the ape costume. The fur is warm. The mask smells like diamond hands and bad decisions. I look ridiculous. I look perfect."
          : "I take off the ape costume and stuff it back in my pocket. How does it even fit in there? Best not to question adventure game logic."
        );
      }
      this.selectedItem = null;
      this.updateActionLine();
      return;
    }

    // Special item transformations on OPEN
    if (verb === Verb.OPEN && item.id === 'mystery_envelope' && this.inventory) {
      this.inventory.removeItem('mystery_envelope');
      this.inventory.addItem('mystery_envelope_opened', 'Opened Envelope');
      const state = this.scene.registry.get('gameState');
      if (state) { state.flags['envelope_opened'] = true; this.scene.registry.set('gameState', state); }
      this.scene.events.emit('say', "I tear open the seal... Inside: a single sheet with coordinates and a cryptic note: 'Find Patient Zero before they find you.'");
      return;
    }

    // Other one-object verbs (OPEN, CLOSE, PUSH, PULL, TALK, PICK): show per-item response
    // A2.5: lo propio del objeto o la bolsa del verbo (assets/config/fail-responses.json itemVerbDefaults)
    const response = itemText(item.id, verb)
      ?? ScummUI.ITEM_VERB_RESPONSES[item.id]?.[verb]
      ?? failResponses.itemVerb(verb, item.id).text;
    this.scene.events.emit('say', response);
  }

  private static readonly ITEM_DESCS: Record<string, string> = {
    clinic_note: "A crumpled note from the clinic trash: 'Day 47: Still believe in the tech. Patient Zero was right about everything. — Dr. S'. Dr. Satoshi wrote this. And threw it away. Why?",
    mystery_envelope_opened: "The torn envelope. Inside was a note with coordinates and a warning: 'Find Patient Zero before they find you.' The handwriting is familiar... is that Adrian's?",
    floppy_box: "A box of AdrianLAB Floppy Discs. Each disc shimmers with holographic labels — token IDs 10000 through 10010. They feel warm, like freshly minted blocks. The box says 'PROPERTY OF ADRIANLAB — HOLDER EXCLUSIVE'. Not everyone can see these. I should try using them with any computer I find.",
    // A3.3c: el PIN partido (las mitades) y la nota entera
    code_note: "Two torn halves, lined up: '7314. If you found both halves, you're patient enough. \u2014 A.' Patient. Me. Ha.",
    note_half_a: "Half a note, warm from the lamp: '73..' Then: 'The other half is with the birds. They never sell.'",
    note_half_b: "Half a note, wrapped in foil: '..14'. The magpies had it. They have good taste and no morals.",
    fence_plank: "A plank from Adrian's fence. Long, sturdy, one rusty nail. Technically, I'm holding part of his perimeter.",
    // A3.3d: la factura del veterinario (pregunta de seguridad de DOORIS) y el Ledger de debajo del felpudo
    vet_bill: "PAWS & CLAWS VET. Patient: GERALD. Species: rubber duck (?). Born: 3 Jan 2009. Owner: Adrian. Relationship: best friend. Diagnosis: perfect. Note: please stop bringing him in.",
    // A3.4a: el boli del abrigo de Adrian (gag recurrente: cap. 3 alfa falsa y mapa, epílogo NOW HIRING)
    leaky_pen: "A pen from Adrian's coat pocket. Mt. Gox branding. Still leaking after all these years. My fingers are blue now.",
    pizza_slice: "Pizza, technically. Forty percent cheese, sixty percent industrial lubricant. It's shinier than my shoes.",
    ledger: "Adrian's hardware wallet, fresh from under a doormat. The screen shows a balance that would make a whale blush. Or maybe it's just dust on the display.",
    keycard: "An admin keycard with Adrian's photo. He looks younger. And less concerned about gas fees.",
    floppy_disk: "A 3.5\" floppy labeled 'BACKUP'. 1.44 MB of pure nostalgia. That's like... half an NFT image.",
    printout: "A thermal printout with transaction hashes and a small map. The ink is already fading. Like most altcoin roadmaps.",
    water_bottle: "Crystal clear spring water. In the crypto world, this is the only thing that's actually transparent.",
    golden_token: "A golden ZERO token. Heavy. Shiny. Makes me feel important. This must be what institutional adoption feels like.",
    terminal_key: "An electronic key fob for the trading terminal. The LED blinks green. It knows things. Important things.",
    antenna: "A loose antenna salvaged from the rooftop array. Still picks up two bars. And occasionally, Rick Astley.",
    sign_in_sheet: "Patient records from the clinic. Names, diagnoses... 'Chronic Airdrop Dependency', 'Acute Rug Pull Trauma'. These people need help.",
    monkey_sticker: "A sticker of a three-headed monkey. A classic. I heard you can't see it behind you, though.",
    patient_file: "A classified patient file. The encryption seal is intact. 'PATIENT ZERO' is stamped in red.",
    dr_satoshi_badge: "A clinic badge for 'Dr. Satoshi'. Chief of Decentralized Medicine. The photo is conveniently blurry.",
    clinic_photo: "A faded photo of the clinic's grand opening. Hopeful faces and a banner: 'Healing the Blockchain'.",
    adrian_note: "A handwritten note from Adrian himself. The ink is fresh. He was here recently.",
    rubber_duck: "A yellow rubber duck. Squeaky. Utterly useless. I love it. Every adventure needs one.",
    receipt: "A crumpled receipt: '1 BTC @ $3.50'. Someone didn't HODL. This is the saddest artifact I've ever seen.",
    broken_mouse: "A computer mouse with a severed cable. Clicked its last click. Rest in pixels, little friend.",
    server_log: "Printed server logs. Error codes, timestamps, and someone's 3 AM debugging desperation.",
    burned_chip: "A scorched chip from the AdrianAuctions server. Whatever happened, it happened fast and hot.",
    glasses_3d: "Retro 3D glasses with red and cyan lenses. Found under the server room floor. Someone hid these for a reason.",
    pepememe: "A rare Pepe printout from the MemeLAB. It wears tiny 3D glasses. The back reads: 'SPECIMEN #001 \u2014 THE ORIGINAL'. Feels warm to the touch.",
    // A2.5: objetos que no tenían descripción (antes, plantilla sin voz)
    energy_drink: "A can of BULL RUN. Five hundred milligrams of caffeine. The small print says 'Not for humans'. Or plants.",
    luxury_watch: "A heavy gold watch fished out of an armchair. Still ticking. Adrian never had time for it.",
    vip_floppy: "A VIP floppy disc with a gold label. Holders only. I'm not sure I'm a holder. The floppy seems sure.",
    clinic_sign_in_sheet: "The clinic's own sign-in sheet. Names, dates, diagnoses. The handwriting gets worse with every patient.",
    mystery_envelope: "A sealed envelope: 'CONFIDENTIAL — PATIENT ZERO'. Somebody around here would love to read it. Not me. Mostly.",
    // A3.4d: la cadena opcional de Fernando
    empty_can: "An empty can of BULL RUN. The mining rig drank it in one go. It holds nothing now. Except potential.",
    rainwater_can: "A BULL RUN can full of rooftop rain. Filtered through a satellite dish. Fernando's drink of choice.",
    // A3.5: capítulo 3 (biblia §4, puzles 3.1, 3.3, 3.4 y 3.6)
    extension_cord: "An orange extension cord. One metre of pure infrastructure. The true backbone of every startup.",
    scrap_paper: "A blank scrap of paper from the basement desk. No words yet. Endless potential. Like a whitepaper.",
    fake_alpha: "'BUY $GERALD. TRUST ME.' In leaky blue ink. The most convincing alpha I've ever written. Also the only one.",
    marked_map: "The printout map, now with a big blue X on the clinic. X marks the spot. I've never had a spot before.",
    // A3.6: capítulo 4 (biblia §4, puzles 4.3 y 4.8)
    patient_wristband: "A patient wristband. 'DEX — DIAGNOSIS: TEXTBOOK.' First time I've been admitted anywhere.",
    sobriety_chip: "A sobriety token from Chad. Worth nothing. That's the point. The doctor collects these.",
    ape_costume: "A full ape costume from the Alpha Pack. Realistic fur, expressive face, diamond-shaped buttons. When worn, I blend in with the Liquidity Pool apes. USE to put it on or take it off.",
  };

  private static readonly ITEM_VERB_RESPONSES: Record<string, Partial<Record<Verb, string>>> = {
    floppy_box: {
      [Verb.OPEN]: "I open the box. Inside: 11 floppy discs, each with a holographic AdrianLAB seal. #10000 through #10010. They're beautiful.",
      [Verb.TALK]: "'Tell me your secrets.' The floppies remain magnetically silent. But I swear one of them vibrated.",
      [Verb.PUSH]: "I push the box lid down. The discs rattle. Each one sounds slightly different. Like they're encoded with different data.",
      [Verb.PULL]: "I pull out disc #10000. The first in the series. The label reads: 'GENESIS — Do not format.'",
      [Verb.CLOSE]: "I close the box carefully. These floppies are worth more than most NFTs I've owned. And they actually store data.",
      [Verb.GIVE]: "I start to offer the floppies. My hand changes its mind. My hand has better instincts.",
    },
    code_note: {
      [Verb.OPEN]: "I unfold it completely. Still just 7314. No hidden message on the back either.",
      [Verb.TALK]: "*clears throat* 'Seven-three-one-four!' ...nothing happened. Was worth a try.",
      [Verb.PUSH]: "I flatten the creases. The handwriting doesn't get any less panicked.",
      [Verb.PULL]: "I try to tear it. No. I just put it back together. What am I doing?",
      [Verb.CLOSE]: "I fold it back up. The 7 peeks out accusingly.",
      [Verb.GIVE]: "I almost hand over the code. Then I remember who I'm talking to: anyone. Back in the pocket.",
    },
    pizza_slice: {
      [Verb.OPEN]: "It's a slice. There's no inside. There's barely an outside.",
      [Verb.TALK]: "'Who hurt you?' A drop of grease runs down the crust. Fair enough.",
      [Verb.PUSH]: "I press it. Grease wells up like a spring. Like an oil spring.",
      [Verb.PULL]: "I try to tear it in half. It bends. Pizza shouldn't bend like that.",
      [Verb.CLOSE]: "I fold it over. Now it's a calzone of regret.",
      [Verb.GIVE]: "I hold out the pizza. They look at it like it owes them money. It stays with me.",
    },
    leaky_pen: {
      [Verb.OPEN]: "I unscrew it. More ink comes out than any pen should hold. I screw it back. Quickly.",
      [Verb.TALK]: "'Where did all the money go?' The pen leaks a little more. That's a no comment.",
      [Verb.PUSH]: "I click it. Click. Click. Drip. The click works. The pen doesn't stop.",
      [Verb.PULL]: "I pull the cap off. Blue ink everywhere. I put it back on. Blue ink still everywhere.",
      [Verb.CLOSE]: "I cap it. It keeps leaking through the cap. It's a gift.",
      [Verb.GIVE]: "I offer the pen. It drips on my shoe first. Nobody wants it. That's how it lasted ten years.",
    },
    vet_bill: {
      [Verb.OPEN]: "I unfold it. There's a second page. 'Treatment: reassurance. Dosage: as needed.' Gerald is in good hands.",
      [Verb.TALK]: "'Gerald?' The bill doesn't answer. Somewhere, a duck squeaks. Probably.",
      [Verb.PUSH]: "I flatten the bill. The paw-print stamp stays smudged. They stamped a duck's file with a paw.",
      [Verb.PULL]: "I'm not tearing up Gerald's records. He's been through enough. Allegedly.",
      [Verb.CLOSE]: "I fold it along the old creases. Adrian folded this a lot. He read it a lot.",
      [Verb.GIVE]: "Show them Gerald's medical history? He's a private duck. I put it away.",
    },
    mystery_envelope: {
      [Verb.OPEN]: "I tear open the seal... Inside: a single sheet with coordinates and a cryptic note: 'Find Patient Zero before they find you.'",
      [Verb.TALK]: "'CONFIDENTIAL — PATIENT ZERO'. Yeah, I can read. The envelope doesn't respond.",
      [Verb.PUSH]: "I press on the envelope. Something stiff is inside. A card? A photo?",
      [Verb.PULL]: "I pull at the corners. The wax seal holds firm. Whoever sealed this meant business.",
      [Verb.CLOSE]: "It's an envelope. It was already closed. That's its whole thing.",
      [Verb.GIVE]: "I hold the envelope out, then back. Confidential means confidential. Even from me, apparently.",
    },
    ledger: {
      [Verb.OPEN]: "The Ledger screen flickers. Balance: [REDACTED]. Transaction history: longer than a CVS receipt.",
      [Verb.TALK]: "I whisper my seed phrase to it. Just kidding. I'm not THAT careless.",
      [Verb.PUSH]: "I press the button. It shows a firmware update notification. Not now.",
      [Verb.PULL]: "I yank the USB cable. It protests with an angry LED.",
      [Verb.CLOSE]: "I power it down. The screen fades with a sad little Ledger logo.",
      [Verb.GIVE]: "I hand them my hardware wallet... no. Not your keys, not your wallet. Mine, actually.",
    },
    keycard: {
      [Verb.OPEN]: "It's a flat card. There's nothing to open. Unless you count the doors it unlocks.",
      [Verb.TALK]: "I hold it up. 'Open sesame!' The keycard is unimpressed.",
      [Verb.PUSH]: "I bend it slightly. The magnetic strip catches the light. Still works, probably.",
      [Verb.PULL]: "The lanyard stretches. ADMIN ACCESS - ADRIAN. The photo really doesn't do him justice.",
      [Verb.CLOSE]: "I put it back in my pocket. Card stored securely. Unlike most private keys.",
      [Verb.GIVE]: "I flash the keycard and keep a firm grip. Look, don't touch.",
    },
    water_bottle: {
      [Verb.OPEN]: "I unscrew the cap. Crystal clear water. The only transparent thing in crypto.",
      [Verb.TALK]: "I speak into the bottle. My voice echoes. 'HODL... hodl... hodl...'",
      [Verb.PUSH]: "Water sloshes. Simple physics. No smart contract needed.",
      [Verb.PULL]: "I pull off the label. 'Spring Water - Not Financial Advice'. Heh.",
      [Verb.CLOSE]: "I screw the cap back on. Hydration secured.",
      [Verb.GIVE]: "I offer them the water. Then I think of Fernando. Fernando's thirstier.",
    },
    golden_token: {
      [Verb.OPEN]: "It's a solid token. No hidden compartments. Unlike most crypto projects.",
      [Verb.TALK]: "'To the moon?' I ask. The token stays firmly in my hand. Gravity: 1, ZERO: 0.",
      [Verb.PUSH]: "Heavy. Solid. Real. Everything most tokens aren't.",
      [Verb.PULL]: "I polish it with my sleeve. It gleams. I feel wealthier already.",
      [Verb.CLOSE]: "You can't close a token. You can only HODL.",
      [Verb.GIVE]: "I hold out the golden token. My fingers don't let go. MINE. ...Sorry. Working on it.",
    },
    terminal_key: {
      [Verb.OPEN]: "The key fob has a tiny seam. I pry it open — a microchip inside. Interesting.",
      [Verb.TALK]: "The LED blinks twice. Was that... morse code? ...No. It was just blinking.",
      [Verb.PUSH]: "I press the button. The LED turns red briefly. Did I just lock something?",
      [Verb.PULL]: "The keyring loop is sturdy. Whoever owned this was serious about terminal access.",
      [Verb.CLOSE]: "I snap the fob shut. The LED blinks green again. Crisis averted.",
      [Verb.GIVE]: "I offer the terminal key. Then I picture explaining that to Adrian. I keep it.",
    },
    antenna: {
      [Verb.OPEN]: "It's a metal rod. Not much to open here. Unless I'm missing something fundamental.",
      [Verb.TALK]: "I speak into it like a microphone. *feedback screech* Nope.",
      [Verb.PUSH]: "I extend it fully. Two bars of signal. And faintly... Rick Astley?",
      [Verb.PULL]: "I collapse the antenna. It clicks satisfyingly into its shortest form.",
      [Verb.CLOSE]: "I retract it. *click click click* Oddly therapeutic.",
      [Verb.GIVE]: "I hold out the antenna. They step back. Fair. I'd step back too.",
    },
    floppy_disk: {
      [Verb.OPEN]: "I slide the metal cover. The magnetic disk inside looks fragile. 1.44 MB of destiny.",
      [Verb.TALK]: "'What secrets do you hold?' The floppy spins silently. It knows.",
      [Verb.PUSH]: "I push the metal slider back and forth. *click click* Pure nostalgia.",
      [Verb.PULL]: "I almost pull the magnetic disk out. BAD IDEA. That would destroy the data.",
      [Verb.CLOSE]: "I slide the metal cover back. Data protected. Old school style.",
      [Verb.GIVE]: "I hold up the floppy. 'DO NOT LOSE.' Handing it over counts as losing. I keep it.",
    },
    printout: {
      [Verb.OPEN]: "I unfold the thermal paper. Transaction hashes, timestamps, and... a small map section.",
      [Verb.TALK]: "I read the hashes aloud. '0x7f3a...' This is not light reading material.",
      [Verb.PUSH]: "The thermal paper curls back up. It wants to be a scroll. Who am I to argue?",
      [Verb.PULL]: "I stretch it out. The ink is already fading. Like most altcoin roadmaps.",
      [Verb.CLOSE]: "I roll it up carefully. Evidence preservation 101.",
      [Verb.GIVE]: "I show them the printout and fold it away quickly. My only map. It's fading as it is.",
    },
    monkey_sticker: {
      [Verb.OPEN]: "It's a sticker. Flat by definition. But the three-headed monkey winks at me.",
      [Verb.TALK]: "'How appropriate, you fight like a cow.' The monkey doesn't get the reference.",
      [Verb.PUSH]: "I press it against my arm. It sticks! Then falls off. Quality adhesive.",
      [Verb.PULL]: "I peel the backing. Shiny. Where should I stick it? Decisions, decisions...",
      [Verb.CLOSE]: "You can't close a sticker. You can only appreciate its beauty.",
      [Verb.GIVE]: "I offer the monkey sticker. All three heads look hurt. I put it back.",
    },
    server_log: {
      [Verb.OPEN]: "I scan the log entries. Timestamps, error codes, and someone's desperate 3 AM debugging session.",
      [Verb.TALK]: "'Access denied at 03:47, 03:48, 03:49...' Someone was persistent. Or desperate.",
      [Verb.PUSH]: "I scroll through the data. Page after page of server screams.",
      [Verb.PULL]: "I pull up the last entries. 'CRITICAL: FloorEngine heartbeat lost'. Ominous.",
      [Verb.CLOSE]: "I close the log. Some things are better left unread at night.",
      [Verb.GIVE]: "I wave the server logs at them. They're not readers. Neither am I, honestly.",
    },
    burned_chip: {
      [Verb.OPEN]: "The chip's casing is cracked. Inside: scorched silicon and broken dreams.",
      [Verb.TALK]: "'What happened to you?' The burnt chip remains silent. It's seen things.",
      [Verb.PUSH]: "I press it. A tiny piece crumbles off. This server died hard.",
      [Verb.PULL]: "I try to straighten the bent pins. Some damage is irreversible. Like rug pulls.",
      [Verb.CLOSE]: "I wrap it carefully. Evidence of AdrianAuctions' final moments.",
      [Verb.GIVE]: "I hold out a burnt chip. They hold their nose. Gift declined.",
    },
    sign_in_sheet: {
      [Verb.OPEN]: "Names and diagnoses: 'Chronic Airdrop Dependency', 'Acute Rug Pull Trauma'. These people need help.",
      [Verb.TALK]: "I read the names aloud. Some of these wallet addresses... I recognize them from the chain.",
      [Verb.PUSH]: "I flatten the crinkled paper. Coffee stains obscure some entries. Classic clinic aesthetic.",
      [Verb.PULL]: "I pull out the second page. More patients. The clinic was busy.",
      [Verb.CLOSE]: "I fold the sheet. Patient privacy matters. Even in DeFi.",
      [Verb.GIVE]: "I offer the sign-in sheet. Patient names are private. Even the famous ones.",
    },
    patient_file: {
      [Verb.OPEN]: "The file is encrypted. The cover reads: 'PATIENT ZERO — CLASSIFIED'. I need a way to decrypt it.",
      [Verb.TALK]: "'Tell me your secrets.' The classified file maintains its silence. Professional.",
      [Verb.PUSH]: "I press the folder. Thick. Multiple pages inside. Whatever Patient Zero is, it's well-documented.",
      [Verb.PULL]: "I try to pry it open. The encryption seal holds. Old school security.",
      [Verb.CLOSE]: "I put it away. When the time comes, this file will reveal everything.",
      [Verb.GIVE]: "I nearly hand over the patient file. Doctor-patient confidentiality. I'm neither, but still.",
    },
    dr_satoshi_badge: {
      [Verb.OPEN]: "I flip the badge over. 'If found, please return to the blockchain.' Cute.",
      [Verb.TALK]: "'Dr. Satoshi, I presume?' The badge says nothing. The name says everything.",
      [Verb.PUSH]: "I press the clip. It springs open. Sturdy. Like the pseudonym itself.",
      [Verb.PULL]: "The lanyard stretches. 'Chief of Decentralized Medicine'. Is that even a real title?",
      [Verb.CLOSE]: "I clip it shut. Dr. Satoshi's identity remains a mystery. As tradition demands.",
      [Verb.GIVE]: "I hold out Dr. Satoshi's badge. Impersonating a doctor is fine. Lending a doctor isn't.",
    },
    clinic_photo: {
      [Verb.OPEN]: "I turn the photo over. Written on the back: 'Grand Opening — Day 1. We will help them all.'",
      [Verb.TALK]: "I study the faces. Hopeful smiles. They really believed they could cure crypto addiction.",
      [Verb.PUSH]: "I press the glossy surface. Old photograph. Before the clinic got... complicated.",
      [Verb.PULL]: "I hold it up to the light. Wait — is that Adrian in the background? Hard to tell.",
      [Verb.CLOSE]: "I put the photo away. History captured in a single frame.",
      [Verb.GIVE]: "I show them the old photo. Nobody smiles like that anymore. I put it away.",
    },
    adrian_note: {
      [Verb.OPEN]: "I unfold the note carefully. Adrian's handwriting: 'If you're reading this, you already know the truth.'",
      [Verb.TALK]: "I read aloud: 'Patient Zero was never who you thought.' Chills. Literal chills.",
      [Verb.PUSH]: "I press the wrinkled paper flat. The ink smudges slightly. Be more careful.",
      [Verb.PULL]: "I hold it up. The light reveals faint writing on the back. More clues?",
      [Verb.CLOSE]: "I fold it. Adrian's final message. The weight of it is metaphorical but heavy.",
      [Verb.GIVE]: "I almost show them Adrian's note. It's addressed to me. Somehow. I keep it.",
    },
    rubber_duck: {
      [Verb.OPEN]: "Solid rubber. No hidden compartment. No secret USB drive. Just duck.",
      [Verb.TALK]: "*squeak* That's its entire vocabulary. And honestly? More articulate than most whitepapers.",
      [Verb.PUSH]: "*squeak squeak* Stop it. *squeak* I said stop. *squeeeak*",
      [Verb.PULL]: "I stretch the duck. It bounces back. Resilient. Unlike my portfolio.",
      [Verb.CLOSE]: "It's a duck. It's always closed. And always judging.",
      [Verb.GIVE]: "I offer them the duck. They don't take him. Gerald's relieved. So am I.",
    },
    receipt: {
      [Verb.OPEN]: "I unfold it. '1 BTC @ $3.50 — Thank you for your purchase!' Someone. Should. Have. Held.",
      [Verb.TALK]: "'Three dollars and fifty cents.' I need a moment. *deep breath*",
      [Verb.PUSH]: "I crumple it in rage. Then carefully unflatten it. This is a historical artifact.",
      [Verb.PULL]: "I stretch it out. The thermal ink is fading. Like the memory of cheap Bitcoin.",
      [Verb.CLOSE]: "I fold it gently. A monument to missed opportunities everywhere.",
      [Verb.GIVE]: "I hold out the receipt. They read the total and wince. I take it back. Mercy.",
    },
    broken_mouse: {
      [Verb.OPEN]: "I pop the shell open. Inside: a dusty scroll wheel and the ghost of a million right-clicks.",
      [Verb.TALK]: "'Click?' Nothing. 'Double-click?' Silence. It has clicked its last click.",
      [Verb.PUSH]: "The left button still depresses. *faint click* A ghost click. Spooky.",
      [Verb.PULL]: "The severed cable dangles. What violence happened here? Who severs a mouse cable?",
      [Verb.CLOSE]: "I snap the shell back together. Rest in pixels, little mouse.",
      [Verb.GIVE]: "I offer the broken mouse by its tail. That's not a gift. That's a threat.",
    },
    glasses_3d: {
      [Verb.OPEN]: "I unfold the arms. The lenses catch the light \u2014 red on one side, cyan on the other. Old school 3D tech.",
      [Verb.TALK]: "'Show me the truth,' I whisper to the glasses. They reflect my face back in red and blue. Philosophical.",
      [Verb.PUSH]: "I press on the lenses. They flex but don't break. Cheap plastic, but surprisingly resilient. Like memecoins.",
      [Verb.PULL]: "I stretch the arms apart. They spring back. These glasses have been through some things.",
      [Verb.CLOSE]: "I fold the glasses carefully. The lenses click together with a satisfying snap.",
      [Verb.GIVE]: "I offer the 3D glasses. They're prescription. I take them back.",
      [Verb.PICK]: "Already got them. One pair of reality-bending eyewear is enough.",
    },
    pepememe: {
      [Verb.OPEN]: "I unfold the Pepe printout. On the back: chemical formulas, meme propagation charts, and a tiny 'feels good man' watermark.",
      [Verb.TALK]: "'What secrets do you hold, Pepe?' The frog stares back with knowing eyes. He holds all secrets. And shares none.",
      [Verb.PUSH]: "I flatten the Pepe against a surface. His expression doesn't change. Pepe is unflappable.",
      [Verb.PULL]: "I pull at the corner. The paper is reinforced \u2014 lab-grade meme material. They built this to last.",
      [Verb.CLOSE]: "I fold Pepe in half. It feels wrong. Like folding a Mona Lisa. I unfold immediately.",
      [Verb.GIVE]: "I hold out the rarest Pepe. Pepe stares at them. They look away. I keep him.",
      [Verb.PICK]: "Already in my inventory. One Pepe to rule them all.",
    },
    ape_costume: {
      [Verb.OPEN]: "I unzip the costume head. Inside: surprisingly breathable mesh lining and a label: 'One size fits all degens.'",
      [Verb.TALK]: "I hold the ape mask up to my face. 'OOH OOH AHH AHH.' The mask doesn't judge. The mask understands.",
      [Verb.PUSH]: "I squeeze the ape head. The foam compresses with a wheeze. It sounds like a leveraged position being liquidated.",
      [Verb.PULL]: "I stretch the costume arms. The fur is surprisingly elastic. Designed for aggressive hand gestures, no doubt.",
      [Verb.CLOSE]: "I zip up the costume bag. The ape face pokes out the top, watching me. Waiting.",
      [Verb.GIVE]: "I offer the ape costume. They'd never fit in the Pool. I keep it.",
      [Verb.PICK]: "It's already mine. Finders keepers, especially in crypto.",
    },
  };

  /** Debounce inventory re-renders to avoid canvas text corruption on mobile */
  private scheduleRenderInventory(): void {
    if (this.destroyed) return;
    if (this.renderInvTimer) clearTimeout(this.renderInvTimer);
    this.renderInvTimer = setTimeout(() => {
      this.renderInvTimer = null;
      this.renderInventory();
    }, 100);
  }

  private renderInventory(): void {
    if (!this.invContainer) return;
    this.invContainer.removeAll(true);
    if (!this.inventory) return;

    const items = this.inventory.getItems();
    const { width } = this.scene.scale;

    // TWP-style: exactly 2 rows of square icon tiles, no text labels
    let slotSize = this.stackedInv ? this.stackedInv.slot : Math.max(44, Math.min(64, Math.floor(width * 0.05)));
    const gap = this.stackedInv ? this.stackedInv.gap : 4;
    const availableW = width * 0.40;
    // A5.2: en un iPhone vertical las dos columnas se salían 3-6 px por la derecha: se ajustan al hueco que queda
    // (casillas de 40 px como mínimo, la zona táctil que exige el CI)
    const room = width - this.invStartX - 2;
    if (!this.stackedInv && room < slotSize * 2 + gap) slotSize = Math.max(40, Math.floor((room - gap) / 2));
    const cols = this.stackedInv ? this.stackedInv.cols
      : Math.max(1, Math.min(Math.max(2, Math.floor(availableW / (slotSize + gap))), Math.floor((room + gap) / (slotSize + gap))));
    // P1: la tira del vertical con verbos grandes es de una fila y corre de casilla en casilla
    const strip = !!this.stackedInv?.strip;
    const rows = strip ? 1 : 2; // TWP always uses 2 rows
    const maxVisible = cols * rows;
    if (strip) this.invScrollOffset = Math.max(0, Math.min(this.invScrollOffset, items.length - maxVisible));
    const first = strip ? this.invScrollOffset : this.invScrollOffset * cols;
    const visible = items.slice(first, first + maxVisible);
    if (strip && this.stripArrows) {
      this.stripArrows.left.setAlpha(first > 0 ? 1 : 0.35);
      this.stripArrows.right.setAlpha(first + maxVisible < items.length ? 1 : 0.35);
    }

    // F3.2b: en vertical apilado se ven las casillas vacías (marco tenue), para que el inventario no sea un hueco negro
    if (this.stackedInv) {
      for (let i = visible.length; i < maxVisible; i++) {
        const x = (i % cols) * (slotSize + gap);
        const y = Math.floor(i / cols) * (slotSize + gap);
        this.invContainer.add(
          this.scene.add.rectangle(x + slotSize / 2, y + slotSize / 2, slotSize, slotSize, TWP.INV_SLOT_BG, 0.5)
            .setStrokeStyle(1, TWP.INV_SLOT_BORDER, 0.6),
        );
      }
    }

    // Only render slots that have items (no empty placeholders — TWP style)
    visible.forEach((item, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col * (slotSize + gap);
      const y = row * (slotSize + gap);

      // Dark tile background
      const slot = this.scene.add.rectangle(
        x + slotSize / 2, y + slotSize / 2,
        slotSize, slotSize,
        TWP.INV_SLOT_BG, 0.9
      ).setStrokeStyle(1, TWP.INV_SLOT_BORDER, 0.4)
        .setInteractive({ useHandCursor: true });

      // Item icon: sprite if available, then emoji, then first-letter
      const spriteKey = `item_${item.id}`;
      let icon: Phaser.GameObjects.Image | Phaser.GameObjects.Text;
      if (this.scene.textures.exists(spriteKey)) {
        const img = this.scene.add.image(x + slotSize / 2, y + slotSize / 2, spriteKey).setOrigin(0.5);
        const maxDim = slotSize - 6;
        img.setScale(Math.min(maxDim / img.width, maxDim / img.height));
        icon = img;
      } else {
        // icon may be a URL (from NFT image) — only use short strings as display text
        const iconText = (item.icon && item.icon.length <= 2) ? item.icon : item.name.charAt(0).toUpperCase();
        icon = this.scene.add.text(x + slotSize / 2, y + slotSize / 2, iconText, {
          fontFamily: FONT.FAMILY,
          fontSize: `${Math.floor(slotSize * 0.4)}px`,
          color: TWP.INV_ITEM_TEXT,
        }).setOrigin(0.5);
      }

      // Hover: show name in action line, highlight border
      slot.on('pointerover', () => {
        slot.setStrokeStyle(1, TWP.INV_SLOT_SELECT, 0.9);
        if (icon instanceof Phaser.GameObjects.Text) icon.setColor(TWP.INV_ITEM_HOVER);
        this.setHoveredObject(item.name);
      });
      slot.on('pointerout', () => {
        slot.setStrokeStyle(1, TWP.INV_SLOT_BORDER, 0.4);
        if (icon instanceof Phaser.GameObjects.Text) icon.setColor(TWP.INV_ITEM_TEXT);
        this.setHoveredObject(null);
      });
      slot.on('pointerdown', () => this.selectInventoryItem(item));

      this.invContainer.add([slot, icon]);
    });
  }

  getPanelHeight(): number { return this.panelHeight; }
  isExpanded(): boolean { return !this.collapsed; }

  /** A1.10: idempotente (lo llama UIScene.shutdown en cada cambio de escena). */
  destroy(): void {
    this.destroyed = true;
    this.scene.scale.off('resize', this.handleResize, this);
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    if (this.renderInvTimer) clearTimeout(this.renderInvTimer);
    this.rebuildTimer = null;
    this.renderInvTimer = null;
    this.container.destroy();
  }
}
