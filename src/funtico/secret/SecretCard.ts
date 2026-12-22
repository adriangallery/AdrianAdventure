/**
 * F12.10: la tarjeta «SECRET FILES» del mapa de Campaign, aparte de los expedientes (ni estrellas ni tiempos). Solo se crea
 * con el interruptor encendido. Abierta entra en el archivo; cerrada dice qué falta y al tocarla vuelve a mirar la mochila.
 */
import Phaser from 'phaser';
import { t } from '../i18n';
import { FLOPPY_GAME_ITEM_ID } from '../campaign/floppyItem.js';
import { C, MIN_TEXT, MIN_TOUCH, textBound, txt, type UiBound } from '../ui';
import type { SecretFiles } from './secrets';

/** De momento hay uno; su título se pinta desde locales (el guion solo lo carga su página). */
const FILE = 'beep';

export class SecretCard {
  private readonly bg: Phaser.GameObjects.Rectangle;
  private readonly head: Phaser.GameObjects.Text;
  private readonly title: Phaser.GameObjects.Text;
  private readonly status: Phaser.GameObjects.Text;

  /** `onOpen`: entrar en el archivo. `changed`: el texto ha cambiado y hay que recolocar. `tapped`: el toque vale (no era un arrastre). */
  constructor(scene: Phaser.Scene, private readonly files: SecretFiles, private readonly on: { open: (id: string) => void; changed: () => void; tapped: () => boolean }) {
    this.bg = scene.add.rectangle(0, 0, 10, 10, C.panelN).setOrigin(0, 0).setStrokeStyle(2, C.borderN).setInteractive({ useHandCursor: true });
    this.head = txt(scene, t('secret.head'), MIN_TEXT, C.yellow, 'left');
    this.title = txt(scene, t('sf.title').toUpperCase(), MIN_TEXT, C.white, 'left');
    this.status = txt(scene, '', MIN_TEXT, C.lilac, 'left');
    this.bg.on('pointerup', () => { if (this.on.tapped()) this.tap(); });
    this.refresh();
    this.check();
  }

  get objects(): Array<Phaser.GameObjects.Rectangle | Phaser.GameObjects.Text> {
    return [this.bg, this.head, this.title, this.status];
  }

  private check(): void {
    void this.files.check().then(() => {
      if (!this.bg.active) return; // el mapa ya no está
      this.refresh();
      this.on.changed();
    });
  }

  private tap(): void {
    if (this.files.access === 'open') this.on.open(FILE);
    else if (this.files.access !== 'checking' && !this.files.guest) {
      this.check();
      this.refresh();
      this.on.changed();
    }
  }

  private statusText(): string {
    const { access, config, guest, have } = this.files;
    if (guest) return t('secret.guest');
    if (access === 'checking') return t('secret.checking');
    if (access === 'unknown') return t('secret.bag');
    if (access === 'open') return t(this.files.saved(FILE) ? 'secret.resume' : this.files.done(FILE) ? 'secret.done' : 'secret.play');
    const items = config.itemCount === 1 ? t('secret.items1') : t('secret.items', { n: config.itemCount });
    const named = config.itemId === FLOPPY_GAME_ITEM_ID ? t('secret.named', { items, name: t('items.floppyOne').toUpperCase() }) : items;
    return t('secret.need', { items: named, have: have ?? 0 });
  }

  private refresh(): void {
    const open = this.files.access === 'open';
    this.status.setText(this.statusText()).setColor(open ? C.green : C.yellow);
    this.bg.setFillStyle(open ? C.panel2N : C.panelN);
    this.head.setAlpha(open ? 1 : 0.6);
  }

  /** Coloca la tarjeta en (x, y) con ancho w; devuelve su alto. */
  place(x: number, y: number, w: number, fs: number, minH = 0): number {
    const pad = 8;
    const line = 5;
    const left = Math.round(x + pad);
    let yy = Math.round(y + pad);
    for (const o of [this.head, this.title, this.status]) {
      o.setFontSize(fs).setLineSpacing(line).setWordWrapWidth(Math.max(40, w - 2 * pad), true).setPosition(left, yy);
      yy += Math.ceil(o.height) + line;
    }
    const h = Math.max(MIN_TOUCH, minH, Math.ceil(yy - line + pad - y));
    this.bg.setPosition(Math.round(x), Math.round(y)).setSize(Math.round(w), h);
    this.bg.input?.hitArea.setTo(0, 0, Math.round(w), h);
    return h;
  }

  bounds(): UiBound[] {
    return [
      { id: 'secret', kind: 'button', x: this.bg.x, y: this.bg.y, w: this.bg.width, h: this.bg.height, fontPx: parseFloat(String(this.head.style.fontSize)) || 0, text: `${this.head.text} ${this.status.text}` },
      textBound('secret-head', this.head), textBound('secret-title', this.title), textBound('secret-status', this.status),
    ];
  }
}
