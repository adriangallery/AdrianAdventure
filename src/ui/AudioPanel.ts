/**
 * 20-dic: el sonido a un toque. Botón del altavoz en la barra de arriba (y en la portada) que abre un panel pequeño con
 * tres mandos (música, efectos y voces), «Solo voces» y silenciar. Se oye al momento y queda guardado (Settings.setMixPct).
 * No para el juego: se puede ajustar mientras alguien habla, que es cuando molesta la música.
 */
import Phaser from 'phaser';
import { TWP } from '@/config/theme';
import { localize } from '@/platform/Localize';
import { FULL_MIX, MIX_CHANNELS, ONLY_VOICES, getMix, getMixPct, setMixPct, type Mix, type MixChannel } from '@/systems/Settings';
import type { MusicManager } from '@/systems/MusicManager';
import { sfxOf } from '@/systems/Sfx';
import { fontStack } from '@/i18n/font';
import { hudPress } from './HudTutorial';
import { iconSvg, iconTexture, type IconName } from './icons';
import { setTouchInteractive, touchContains } from './touchTarget';

const PANEL_ID = 'audio-panel';
const W = 30;
const H = 24;

const CSS = `
#audio-panel{position:fixed;inset:0;z-index:9000}
#audio-panel .ap-box{position:absolute;box-sizing:border-box;width:min(300px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;background:#12121e;border:2px solid #f8e848;border-radius:6px;padding:12px;color:#e8d5f5;font-size:10px;line-height:1.5}
#audio-panel .ap-row{display:grid;grid-template-columns:18px 1fr 44px;align-items:center;column-gap:8px;margin-bottom:4px}
#audio-panel .ap-row label{grid-column:2}
#audio-panel .ap-row output{text-align:right;color:#f8e848}
#audio-panel input{grid-column:1 / -1;width:100%;height:32px;margin:0;accent-color:#f8e848;cursor:pointer;touch-action:none}
#audio-panel .ap-btns{display:flex;gap:8px;margin-top:6px}
#audio-panel button{flex:1;min-height:44px;font:inherit;color:#e8d5f5;background:#2a2a4e;border:1px solid #5b3a8c;border-radius:4px;cursor:pointer;padding:6px}
#audio-panel button[aria-pressed=true]{color:#08080f;background:#f8e848;border-color:#f8e848}
#audio-panel .ap-box:focus{outline:none}
#audio-panel .ap-box :focus-visible{outline:2px solid #48d8e8;outline-offset:1px}
`;

const ICON: Record<MixChannel, IconName> = { music: 'note', effects: 'gear', voice: 'speaker' };

export function closeAudioPanel(): void {
  document.getElementById(PANEL_ID)?.remove();
}

export function openAudioPanel(game: Phaser.Game, anchor: { x: number; y: number } = { x: 8, y: 40 }): void {
  if (document.getElementById(PANEL_ID)) { closeAudioPanel(); return; }
  const mm = game.registry.get('musicManager') as MusicManager | null | undefined;
  const voices = () => game.registry.get('voiceSystem') as { applyVoiceLevel?: () => void } | undefined;
  const label: Record<MixChannel, string> = {
    music: localize('Music', 'ui'), effects: localize('Effects', 'ui'), voice: localize('Voices', 'ui'),
  };

  const root = document.createElement('div');
  root.id = PANEL_ID;
  root.style.fontFamily = fontStack();
  const style = document.createElement('style');
  style.textContent = CSS;
  const box = document.createElement('div');
  box.className = 'ap-box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', localize('Sound', 'ui'));
  root.append(style, box);

  const rows = {} as Record<MixChannel, { input: HTMLInputElement; out: HTMLOutputElement }>;
  for (const c of MIX_CHANNELS) {
    const row = document.createElement('div');
    row.className = 'ap-row';
    row.innerHTML = iconSvg(ICON[c], 16);
    const name = document.createElement('label');
    name.textContent = label[c];
    name.htmlFor = `ap-${c}`;
    const out = document.createElement('output');
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', id: `ap-${c}`, min: '0', max: '100', step: '5' });
    input.dataset.mix = c;
    input.addEventListener('input', () => apply({ [c]: Number(input.value) }));
    // Al soltar, una muestra de lo que se acaba de ajustar (la música ya se oye sola)
    input.addEventListener('change', () => { if (c === 'effects') playSample(); });
    row.append(name, out, input);
    box.append(row);
    rows[c] = { input, out };
  }

  const btns = document.createElement('div');
  btns.className = 'ap-btns';
  const button = (id: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.action = id;
    b.addEventListener('click', fn);
    btns.append(b);
    return b;
  };
  const only = button('only-voices', () => apply(isOnlyVoices() ? FULL_MIX : ONLY_VOICES));
  only.textContent = localize('Voices only', 'ui');
  const mute = button('mute', () => {
    if (mm?.isMuted()) mm.unlockFromGesture();
    mm?.toggleMute();
    sync();
  });
  box.append(btns);

  function isOnlyVoices(): boolean {
    const m = getMixPct();
    return !mm?.isMuted() && m.music === 0 && m.effects === 0 && m.voice > 0;
  }
  function playSample(): void {
    const s = game.scene.getScenes(true)[0];
    if (s) sfxOf(s)?.play('item_pickup');
  }
  function apply(patch: Partial<Mix>): void {
    setMixPct(patch);
    // Tocar un mando con el juego en silencio es querer oírlo
    if (mm?.isMuted()) { mm.unlockFromGesture(); mm.toggleMute(); }
    mm?.setMusicVolume(getMix().music);
    voices()?.applyVoiceLevel?.();
    sync();
  }
  function sync(): void {
    const m = getMixPct();
    const off = !!mm?.isMuted();
    for (const c of MIX_CHANNELS) {
      rows[c].input.value = String(m[c]);
      rows[c].input.style.opacity = off ? '0.4' : '1';
      rows[c].out.textContent = off ? '-' : `${m[c]}%`;
    }
    only.setAttribute('aria-pressed', String(isOnlyVoices()));
    mute.textContent = off ? localize('Sound on', 'ui') : localize('Mute', 'ui');
    mute.setAttribute('aria-pressed', String(off));
  }

  // Fuera del panel (o Esc) se cierra; lo que se toca dentro no llega al juego
  root.addEventListener('pointerdown', (e) => { if (e.target === root) { e.preventDefault(); } e.stopPropagation(); });
  root.addEventListener('click', (e) => { if (e.target === root) closeAudioPanel(); });
  root.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeAudioPanel(); });
  sync();
  document.body.append(root);
  const r = box.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(anchor.x, window.innerWidth - r.width - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(anchor.y, window.innerHeight - r.height - 8))}px`;
  box.tabIndex = -1; // el foco entra en el panel (Esc lo cierra) sin marcar ningún mando
  box.focus({ preventScroll: true });
}

/** Botón del altavoz (30×24, como los demás de la barra). */
export class AudioButton {
  private readonly root: Phaser.GameObjects.Container;
  private readonly bg: Phaser.GameObjects.Rectangle;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    this.root = scene.add.container(x, y).setDepth(600).setScrollFactor(0);
    this.bg = setTouchInteractive(scene.add.rectangle(0, 0, W, H, TWP.WALLET_BG, 0.85)
      .setStrokeStyle(1, TWP.WALLET_BORDER, 0.6).setOrigin(0, 0), W, H);
    this.bg.setData('keepsSpeech', true).setName('audio-button');
    this.root.add([this.bg, scene.add.image(W / 2, H / 2, iconTexture(scene, 'speaker', 2))]);
    this.bg.on('pointerover', () => this.bg.setStrokeStyle(1, TWP.WALLET_BORDER_ON, 0.9));
    this.bg.on('pointerout', () => this.bg.setStrokeStyle(1, TWP.WALLET_BORDER, 0.6));
    hudPress(this.bg, 'audio', () => openAudioPanel(scene.game, { x: x - 8, y: y + H + 8 }));
  }

  contains(x: number, y: number): boolean {
    return this.root.active && this.root.visible && touchContains(this.bg, x, y);
  }

  iconBounds(): { x: number; y: number; w: number; h: number } | null {
    if (!this.root.active || !this.root.visible) return null;
    const b = this.bg.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }

  destroy(): void {
    closeAudioPanel();
  }
}
