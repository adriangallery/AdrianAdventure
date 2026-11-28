/**
 * F1.5 (plan FUNTICO_ADVENTURE): ajustes (pantalla «settings» del kit). Volumen de sonido y de música por separado
 * (settings.ts; se guardan al momento), silencio (el mismo que SND/OFF de Triage) e idioma. F5.1a: EN / ES / 日本語
 * activos (i18n/core.ts); al cambiar se guarda, se carga la fuente si es japonés y la pantalla se repinta. Los volúmenes y el silencio mandan sobre el audio de Triage (TriageAudio) si ya
 * existe; si no, lo coge al crearse.
 */
import { LANGS, ensureLangFont, fontStack, getLang, langChosen, setLang, t, tIn, type Lang } from '../i18n';
import Phaser from 'phaser';
import { Button, C, MIN_TEXT, textBound, txt, type UiBound } from '../ui';
import { getSettings, setMusicVolume, setSfxVolume } from '../settings';
import { Screen } from './Screen';
import { Slider } from './widgets';
import { TriageAudio, readMuted, writeMuted } from '../triage/TriageAudio';

export class SettingsScene extends Screen {
  private sfxLbl!: Phaser.GameObjects.Text;
  private musLbl!: Phaser.GameObjects.Text;
  private langLbl!: Phaser.GameObjects.Text;
  private saved!: Phaser.GameObjects.Text;
  private sfx!: Slider;
  private mus!: Slider;
  private mute!: Button;
  private langs!: Button[];
  private close!: Button;

  constructor() { super('SettingsScene'); }

  create(): void {
    const s = getSettings();
    this.sfxLbl = txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0);
    this.musLbl = txt(this, '', MIN_TEXT, C.white, 'center').setOrigin(0.5, 0);
    this.sfx = new Slider(this, 'sound', s.sfx, (v) => { setSfxVolume(v); this.labels(); });
    this.mus = new Slider(this, 'music', s.music, (v) => { setMusicVolume(v); this.labels(); });
    this.mute = new Button(this, 'mute', '', () => this.toggleMute(), { fill: 0x2a2450 });
    this.langLbl = txt(this, t('settings.language'), MIN_TEXT, C.white, 'center').setOrigin(0.5, 0);
    const cur = getLang();
    this.langs = LANGS.map((l) => {
      const on = l === cur;
      const b = new Button(this, `lang-${l}`, tIn(l, `lang.name.${l}`), () => this.pickLang(l), { fill: on ? 0x2a2450 : C.panel2N, color: on ? C.yellow : C.white });
      if (on) b.bg.setStrokeStyle(3, C.yellowN);
      // F5.1: «日本語» siempre con su fuente (en en/es se baja al abrir Ajustes y se repinta la etiqueta al llegar)
      if (l === 'ja') b.label.setFontFamily(fontStack('ja'));
      return b;
    });
    void ensureLangFont('ja').then(() => { if (this.scene.isActive()) this.langs.forEach((b) => b.label.updateText()); });
    this.saved = txt(this, t('settings.saved'), MIN_TEXT, C.lilacDim, 'center').setOrigin(0.5, 0);
    this.close = new Button(this, 'close', t('settings.close'), () => this.goBack(), { fill: 0x2a2450 });
    this.labels();
    this.setupScreen('settings', t('settings.title'));
    const hook = (window as unknown as { __funtico: Record<string, unknown> }).__funtico.screen as Record<string, unknown>;
    Object.assign(hook, {
      values: () => ({ ...getSettings(), lang: getLang(), muted: readMuted() }),
      /** Estado de QA del audio de Triage (null si aún no se ha creado) */
      audio: () => TriageAudio.peek(this.game)?.state() ?? null,
    });
  }

  /** F5.1a: guarda el idioma y repinta la pantalla en él (con la fuente japonesa ya cargada si toca). */
  private pickLang(l: Lang): void {
    if (l === getLang() && langChosen()) return;
    setLang(l);
    void ensureLangFont(l).then(() => { if (this.scene.isActive()) this.scene.restart({ from: this.from }); });
  }

  private toggleMute(): void {
    const m = !readMuted();
    const a = TriageAudio.peek(this.game);
    if (a) a.setMuted(m);
    else writeMuted(m);
    this.labels();
  }

  private labels(): void {
    this.sfxLbl.setText(t('settings.sound', { pct: Math.round(this.sfx.value * 100) }));
    this.musLbl.setText(t('settings.music', { pct: Math.round(this.mus.value * 100) }));
    this.mute?.setText(readMuted() ? t('settings.audioOff') : t('settings.audioOn'));
  }

  protected layoutBody(a: { x: number; y: number; w: number; h: number }, portrait: boolean): void {
    const lw = Math.min(a.w, 520);
    const lx = a.x + (a.w - lw) / 2;
    const cx = lx + lw / 2;
    let y = a.y + (portrait ? 16 : 0);
    if (!portrait && a.h < 300) {
      // Horizontal bajo: volúmenes a la izquierda, idioma a la derecha y CLOSE abajo
      const half = (a.w - 24) / 2;
      const l = a.x;
      const r = a.x + half + 24;
      this.sfxLbl.setPosition(l + half / 2, y); this.sfx.place(l + 16, y + 20, half - 32);
      this.musLbl.setPosition(l + half / 2, y + 76); this.mus.place(l + 16, y + 96, half - 32);
      this.mute.place(l + 16, y + 150, half - 32, 44, 16);
      this.langLbl.setPosition(r + half / 2, y);
      const bw = (half - 16) / 3;
      this.langs.forEach((b, i) => b.place(r + i * (bw + 8), y + 24, bw, 52));
      this.saved.setPosition(r + half / 2, y + 96);
      this.close.place(a.x + a.w / 2 - 130, a.y + a.h - 48, 260, 48, 16);
      return;
    }
    this.sfxLbl.setPosition(cx, y); y += 22;
    y += this.sfx.place(lx + 16, y, lw - 32) + 18;
    this.musLbl.setPosition(cx, y); y += 22;
    y += this.mus.place(lx + 16, y, lw - 32) + 16;
    y += this.mute.place(lx + 16, y, lw - 32, 48, 16) + 24;
    this.langLbl.setPosition(cx, y); y += 26;
    const bw = (lw - 16) / 3;
    let bh = 0;
    this.langs.forEach((b, i) => { bh = Math.max(bh, b.place(lx + i * (bw + 8), y, bw, 52)); });
    y += bh + 20;
    this.saved.setPosition(cx, y);
    this.close.place(lx, a.y + a.h - 56, lw, 56, 16);
  }

  protected bodyBounds(): UiBound[] {
    return [textBound('sound-label', this.sfxLbl), this.sfx.bound(), textBound('music-label', this.musLbl), this.mus.bound(), this.mute.bound(),
      textBound('lang-label', this.langLbl), ...this.langs.map((b) => b.bound()), textBound('saved', this.saved), this.close.bound()];
  }
}
