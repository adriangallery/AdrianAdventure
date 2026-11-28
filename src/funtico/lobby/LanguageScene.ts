/**
 * F5.1a (plan FUNTICO_ADVENTURE): pregunta de idioma al empezar la historia (la primera vez que se entra a CAMPAIGN).
 * Tres opciones (EN / ES / 日本語) con la del navegador preseleccionada; al tocar una, la pantalla se pinta en ese
 * idioma para que se lea; CONTINUE la guarda (i18n/core.ts, `adrian_adventure_funtico_lang`) y sigue a `next`. No
 * vuelve a salir una vez elegida (también se cambia en Ajustes). QA: `?lang=` o `?howto=0` la saltan.
 * Gancho: `window.__funtico.screen` = { name: 'language', uiBounds, selected(), pick(l), go() }.
 */
import Phaser from 'phaser';
import { Button, C, MIN_TEXT, textBound, txt, type UiBound } from '../ui';
import { LANGS, ensureLangFont, fontStack, getLang, langChosen, setLang, tIn, type Lang } from '../i18n';
import { funticoHook } from '../TriageScene';
import { Screen } from './Screen';

/** Hay que preguntar: no se ha elegido nunca y no es una prueba que salta las pantallas de primera vez. */
export function shouldAskLang(search: string = typeof location !== 'undefined' ? location.search : ''): boolean {
  if (langChosen()) return false;
  return new URLSearchParams(search).get('howto') !== '0';
}

export class LanguageScene extends Screen {
  private next = 'CampaignMapScene';
  private sel: Lang = 'en';
  private sub!: Phaser.GameObjects.Text;
  private note!: Phaser.GameObjects.Text;
  private opts!: Button[];
  private go!: Button;

  constructor() { super('LanguageScene'); }

  init(data?: { from?: string; next?: string }): void {
    super.init(data);
    this.next = data?.next ?? 'CampaignMapScene';
    this.sel = getLang();
  }

  create(): void {
    this.sub = txt(this, '', MIN_TEXT, C.lilac, 'center').setOrigin(0.5, 0);
    this.opts = LANGS.map((l) => new Button(this, `lang-${l}`, tIn(l, `lang.name.${l}`), () => this.pick(l)));
    this.note = txt(this, '', MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 0);
    this.go = new Button(this, 'continue', '', () => this.confirm(), { fill: 0x2a2450 });
    this.go.bg.setStrokeStyle(3, C.yellowN);
    this.setupScreen('language', tIn(this.sel, 'lang.ask.title'));
    this.paint();
    // F5.1: «日本語» tiene que verse aunque se pregunte en en/es: la fuente japonesa se baja al abrir esta pantalla
    void ensureLangFont('ja').then(() => { if (this.scene.isActive()) { this.paint(); this.opts.forEach((b) => b.label.updateText()); } });
    Object.assign(funticoHook().screen as Record<string, unknown>, {
      selected: () => this.sel,
      pick: (l: Lang) => this.pick(l),
      go: () => this.confirm(),
    });
  }

  pick(l: Lang): void {
    this.sel = l;
    // La japonesa se baja al elegirla (solo entonces); mientras, se pinta con la de reserva
    void ensureLangFont(l).then(() => { if (this.scene.isActive()) this.paint(); });
    this.paint();
  }

  private confirm(): void {
    const l = setLang(this.sel);
    void ensureLangFont(l).then(() => this.scene.start(this.next));
  }

  private paint(): void {
    const l = this.sel;
    const fam = fontStack(l);
    this.heading.setFontFamily(fam).setText(tIn(l, 'lang.ask.title'));
    this.sub.setFontFamily(fam).setText(tIn(l, 'lang.ask.sub'));
    this.note.setFontFamily(fam).setText(tIn(l, 'lang.ask.voices'));
    this.go.label.setFontFamily(fam);
    this.go.setText(tIn(l, 'lang.ask.go'));
    this.opts.forEach((b, i) => {
      const on = LANGS[i] === l;
      b.bg.setFillStyle(on ? 0x2a2450 : C.panel2N).setStrokeStyle(on ? 3 : 2, on ? C.yellowN : C.borderN);
      b.label.setColor(on ? C.yellow : C.white).setFontFamily(fontStack(LANGS[i]));
      (b as unknown as { fill: number }).fill = on ? 0x2a2450 : C.panel2N;
    });
    this.doLayout();
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    const lw = Math.min(a.w, 520);
    const lx = a.x + (a.w - lw) / 2;
    const cx = lx + lw / 2;
    let y = a.y + (portrait ? 12 : 0);
    this.sub.setWordWrapWidth(lw, true).setPosition(cx, y);
    y += this.sub.height + (portrait ? 20 : 10);
    if (portrait) {
      for (const b of this.opts) y += b.place(lx, y, lw, 56, 18) + 12;
    } else {
      const bw = (lw - 16) / 3;
      let bh = 0;
      this.opts.forEach((b, i) => { bh = Math.max(bh, b.place(lx + i * (bw + 8), y, bw, 52, 16)); });
      y += bh + 10;
    }
    this.note.setWordWrapWidth(lw, true).setPosition(cx, y + (portrait ? 8 : 0));
    const goH = portrait ? 56 : 48;
    this.go.place(portrait ? lx : cx - 130, a.y + a.h - goH, portrait ? lw : 260, goH, 16);
  }

  protected bodyBounds(): UiBound[] {
    return [textBound('sub', this.sub), ...this.opts.map((b) => b.bound()), textBound('note', this.note), this.go.bound()];
  }
}
