import Phaser from 'phaser';
import { FONT } from '@/config/theme';
import { setTouchInteractive } from './touchTarget';
import { iconTexture } from './icons';
import { hudPress } from './HudTutorial';
import { ACHIEVEMENTS, type AchievementDef } from '@/config/achievements.config';
import type { GameState } from '@/types/game.types';
import { getWalletState } from '@/web3/wallet';
import {
  mintAchievement, hasLabToken, type MintResult, ACHIEVEMENT_MINT_ENABLED, ACHIEVEMENT_MINT_SOON_TEXT,
} from '@/web3/contracts';
import type { Address } from 'viem';
import { localize, overrideText } from '@/platform/Localize';
import { IS_FUNTICO, IS_STEAM_BUILD } from '@/config/platform';

// S1a (plan STEAM): en el build de Steam no hay enlace al mercado (scripts/check-steam-bundle.mjs)
const OPENSEA_BASE = IS_STEAM_BUILD || IS_FUNTICO ? '' : 'https://opensea.io/assets/base/0x90546848474fb3c9fda3fdad887969bb244e7e58';

/**
 * Full-screen badge panel — brighter design, badge images, OpenSea links.
 */
export class BadgePanel {
  private scene: Phaser.Scene;
  private container: Phaser.GameObjects.Container;
  private trophyBtn: Phaser.GameObjects.Container;
  private visible = false;
  private trophyBg: Phaser.GameObjects.Rectangle | null = null;
  private soonNote?: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.container = scene.add.container(0, 0).setDepth(900).setVisible(false).setScrollFactor(0);
    this.trophyBtn = this.buildTrophyButton();
  }

  private buildTrophyButton(): Phaser.GameObjects.Container {
    const btn = this.scene.add.container(0, 0).setDepth(800).setScrollFactor(0);
    // A5.2: separado del de guardar (antes lo pisaba 5 px) para que las zonas táctiles de 44×44 no se solapen
    const x = 70;
    const y = 20;
    const bg = setTouchInteractive(this.scene.add.rectangle(x, y, 30, 24, 0x1a1a2e, 0.85)
      .setStrokeStyle(1, 0x504878, 0.6), 30, 24);
    // A7.3: copa dibujada (el emoji 🏆 salía como cuadradito sin fuente de emoji)
    const icon = this.scene.add.image(x, y, iconTexture(this.scene, 'trophy', 2)).setOrigin(0.5);
    bg.on('pointerover', () => bg.setStrokeStyle(1, 0xf8e848, 0.9));
    bg.on('pointerout', () => bg.setStrokeStyle(1, 0x504878, 0.6));
    hudPress(bg, 'badges', () => this.toggle()); // F10.5b: tooltip (ratón y pulsación larga)
    this.trophyBg = bg;
    btn.add([bg, icon]);
    return btn;
  }

  toggle(): void {
    if (this.visible) this.hide();
    else this.show();
  }

  show(): void {
    this.visible = true;
    this.container.removeAll(true);

    const { width, height } = this.scene.scale;
    const state = this.scene.registry.get('gameState') as GameState;
    const earned = state?.achievements ?? [];

    // Overlay
    const overlay = this.scene.add.rectangle(width / 2, height / 2, width, height, 0x0a0a14, 0.96)
      .setInteractive();
    overlay.on('pointerdown', () => this.hide());
    this.container.add(overlay);

    // Sizing
    const isSmall = width < 800;
    const badgeSize = isSmall ? 60 : 84;
    const gap = isSmall ? 14 : 20;
    const cols = isSmall ? 3 : 5;
    const titleSize = isSmall ? 14 : 20;
    const nameSize = isSmall ? 7 : 9;
    const catSize = isSmall ? 9 : 13;
    const pad = isSmall ? 16 : 40;

    // Title
    this.container.add(this.scene.add.text(width / 2, 28, 'ACHIEVEMENT BADGES', {
      fontFamily: FONT.FAMILY, fontSize: `${titleSize}px`, color: '#f8e848',
    }).setOrigin(0.5));

    // Player stats summary
    const flags = state?.flags ?? {};
    const chCount = ['chapter_1_complete','chapter_2_complete','chapter_3_complete','chapter_4_complete','chapter_5_complete']
      .filter(f => flags[f]).length;
    const sceneCount = state?.visited?.length ?? 0;
    const discoveryFlags = [
      'found_code_note','found_envelope','found_keycard','found_terminal_key',
      'found_floppy','found_rubber_duck','found_sign_in_sheet','found_clinic_note',
      'found_clinic_photo','found_server_log','found_burned_chip','found_dr_badge',
      'found_adrian_note','found_receipt','found_broken_mouse','found_pz_note',
      'monkey_sticker_found','has_antenna','has_water','has_printout',
    ];
    const itemCount = discoveryFlags.filter(f => flags[f]).length;
    const puzzleFlags = ['plant_watered','computer_unlocked','floppy_inserted','emergency_switch_flipped','duck_reunion'];
    const puzzleCount = puzzleFlags.filter(f => flags[f]).length;

    const statsY = 28 + titleSize + 6;
    const statSize = Math.floor(titleSize * 0.5);
    const statsText = [
      localize('{n}/5 ch', 'ui').replace('{n}', String(chCount)),
      localize('{n}/12 scenes', 'ui').replace('{n}', String(sceneCount)),
      localize('{n}/20 found', 'ui').replace('{n}', String(itemCount)),
      localize('{n}/5 puzzles', 'ui').replace('{n}', String(puzzleCount)),
      localize('{n}/{t} badges', 'ui').replace('{n}', String(earned.length)).replace('{t}', String(ACHIEVEMENTS.length)),
    ].join('   ');
    this.container.add(this.scene.add.text(width / 2, statsY, statsText, {
      fontFamily: FONT.FAMILY, fontSize: `${statSize}px`, color: '#b0a0c8',
    }).setOrigin(0.5));

    // Close
    const closeBtn = this.scene.add.text(width - pad, 22, 'X', {
      fontFamily: FONT.FAMILY, fontSize: `${titleSize}px`, color: '#b0a0c8',
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true }).setData('hover', true); // F10.4: hover de escritorio
    closeBtn.on('pointerover', () => closeBtn.setColor('#f8e848'));
    closeBtn.on('pointerout', () => closeBtn.setColor('#b0a0c8'));
    closeBtn.on('pointerdown', () => this.hide());
    this.container.add(closeBtn);

    const categories: Array<{ label: string; key: string }> = [
      { label: '\u2605 STORY', key: 'chapter' },
      { label: '\u2605 HOLDER EXCLUSIVE', key: 'holder' },
      { label: '\u2605 EXPLORER', key: 'explorer' },
    ];

    const cellH = badgeSize + 28 + nameSize;
    let curY = statsY + statSize + 20;

    for (const cat of categories) {
      const badges = ACHIEVEMENTS.filter(a => a.category === cat.key);
      if (badges.length === 0) continue;

      // Category header — bright, with separator line
      const catLabel = this.scene.add.text(pad, curY, overrideText(cat.label) ?? cat.label, {
        fontFamily: FONT.FAMILY, fontSize: `${catSize}px`, color: '#c8b8e0',
      });
      this.container.add(catLabel);

      const lineX = pad + catLabel.width + 12;
      if (lineX < width - pad) {
        this.container.add(this.scene.add.rectangle(
          (lineX + width - pad) / 2, curY + catSize / 2,
          width - pad - lineX, 1, 0x504878, 0.6
        ));
      }
      curY += catSize + 14;

      const gridW = cols * (badgeSize + gap) - gap;
      const startX = (width - gridW) / 2;

      badges.forEach((badge, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = startX + col * (badgeSize + gap) + badgeSize / 2;
        const y = curY + row * cellH + badgeSize / 2;
        const isEarned = earned.includes(badge.id);

        // Background
        const bgColor = isEarned ? 0x1e2e40 : 0x181820;
        const borderColor = isEarned ? 0xf8e848 : 0x484860;

        const bg = this.scene.add.rectangle(x, y, badgeSize, badgeSize, bgColor, 1)
          .setStrokeStyle(2, borderColor, isEarned ? 1 : 0.7);
        this.container.add(bg);

        // Badge image for earned (load from sprite if available, otherwise letter)
        const spriteKey = `badge_${badge.id}`;
        if (isEarned && this.scene.textures.exists(spriteKey)) {
          const img = this.scene.add.image(x, y, spriteKey).setOrigin(0.5);
          const maxDim = badgeSize - 6;
          img.setScale(Math.min(maxDim / img.width, maxDim / img.height));
          this.container.add(img);
        } else {
          const iconText = isEarned ? badge.name.charAt(0) : '?';
          const iconColor = isEarned ? '#f8e848' : '#666678';
          this.container.add(this.scene.add.text(x, y - 2, iconText, {
            fontFamily: FONT.FAMILY, fontSize: `${Math.floor(badgeSize * 0.38)}px`, color: iconColor,
          }).setOrigin(0.5));
        }

        // Name
        const nameColor = isEarned ? '#e8ddf0' : '#666678';
        this.container.add(this.scene.add.text(x, y + badgeSize / 2 + 5, localize(badge.name, 'achievement'), {
          fontFamily: FONT.FAMILY, fontSize: `${nameSize}px`, color: nameColor,
          wordWrap: { width: badgeSize + gap }, align: 'center',
        }).setOrigin(0.5, 0));

        // Click → OpenSea (earned) or do nothing (locked)
        bg.setInteractive({ useHandCursor: isEarned });
        bg.on('pointerover', () => {
          bg.setStrokeStyle(isEarned ? 3 : 2, isEarned ? 0xf8e848 : 0x6868780, 1);
        });
        bg.on('pointerout', () => {
          bg.setStrokeStyle(2, borderColor, isEarned ? 1 : 0.7);
        });
        bg.on('pointerdown', (p: Phaser.Input.Pointer) => {
          p.event.stopPropagation();
          if (isEarned && OPENSEA_BASE) {
            window.open(`${OPENSEA_BASE}/${badge.tokenId}`, '_blank');
          }
        });

        // Mint button for earned. A9.24: con ACHIEVEMENT_MINT_ENABLED apagado sale «SOON» atenuado y tocarlo
        // solo enseña una línea; no consulta la cartera ni llama a mintAchievement.
        if (isEarned && !ACHIEVEMENT_MINT_ENABLED) {
          if (IS_STEAM_BUILD || IS_FUNTICO) return; // S1b: en Steam (F12.8b: y Funtico) no hay mint ni «SOON»
          const soonBtn = this.scene.add.text(x, y + 16, 'SOON', {
            fontFamily: FONT.FAMILY, fontSize: `${Math.max(7, nameSize - 1)}px`, color: '#9890a8',
            backgroundColor: '#1c1a28', padding: { x: 6, y: 2 },
          }).setOrigin(0.5).setInteractive({ useHandCursor: false });
          soonBtn.on('pointerdown', (p: Phaser.Input.Pointer) => {
            p.event.stopPropagation();
            this.showMintSoonNote();
          });
          this.container.add(soonBtn);
        } else if (isEarned) {
          if (IS_STEAM_BUILD || IS_FUNTICO) return; // S1b (plan STEAM): en Steam no hay mint (los logros serán de Steam)
          const mintBtn = this.scene.add.text(x, y + 16, 'MINT', {
            fontFamily: FONT.FAMILY, fontSize: `${Math.max(7, nameSize - 1)}px`, color: '#48d8e8',
            backgroundColor: '#0c1820', padding: { x: 6, y: 2 },
          }).setOrigin(0.5).setInteractive({ useHandCursor: true }).setData('hover', true); // F10.4: hover de escritorio
          mintBtn.on('pointerover', () => mintBtn.setColor('#80f0ff'));
          mintBtn.on('pointerout', () => mintBtn.setColor('#48d8e8'));
          mintBtn.on('pointerdown', (p: Phaser.Input.Pointer) => {
            p.event.stopPropagation();
            this.mintBadge(badge, mintBtn);
          });
          this.container.add(mintBtn);
        }
      });

      const rowCount = Math.ceil(badges.length / cols);
      curY += rowCount * cellH + 6;
    }

    this.container.setVisible(true);
    this.container.setAlpha(0);
    this.scene.tweens.add({ targets: this.container, alpha: 1, duration: 200 });
  }

  hide(): void {
    this.visible = false;
    this.scene.tweens.add({
      targets: this.container, alpha: 0, duration: 150,
      onComplete: () => { this.container.setVisible(false); this.container.removeAll(true); },
    });
  }

  isVisible(): boolean { return this.visible; }

  /** F10.5b: rectángulo del icono del trofeo (px de pantalla) para el tutorial del HUD. */
  iconBounds(): { x: number; y: number; w: number; h: number } | null {
    const bg = this.trophyBg;
    if (!bg?.active || !bg.parentContainer?.visible) return null;
    const b = bg.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }

  /** A9.24: aviso corto al pie del panel al tocar «SOON» (se reemplaza si se toca otra vez). */
  private showMintSoonNote(): void {
    const { width, height } = this.scene.scale;
    this.soonNote?.destroy();
    const note = this.scene.add.text(width / 2, height - 24, ACHIEVEMENT_MINT_SOON_TEXT, {
      fontFamily: FONT.FAMILY, fontSize: `${width < 800 ? 9 : 12}px`, color: '#e8ddf0',
      backgroundColor: '#1c1a28', padding: { x: 8, y: 4 }, align: 'center',
      wordWrap: { width: width - 32 },
    }).setOrigin(0.5, 1);
    this.soonNote = note;
    this.container.add(note);
    this.scene.time.delayedCall(2500, () => {
      if (this.soonNote !== note) return;
      this.soonNote = undefined;
      note.destroy();
    });
  }

  private async mintBadge(badge: AchievementDef, btn: Phaser.GameObjects.Text): Promise<void> {
    if (!ACHIEVEMENT_MINT_ENABLED) { this.showMintSoonNote(); return; }
    const { address, connected } = getWalletState();
    if (!connected || !address) {
      btn.setText('CONNECT WALLET');
      this.scene.time.delayedCall(2000, () => btn.setText('MINT'));
      return;
    }
    try {
      const already = await hasLabToken(address as Address, badge.tokenId);
      if (already) { btn.setText('OWNED!').setColor('#48d848'); return; }
    } catch { /* continue */ }

    btn.setText('MINTING...').setColor('#f8e848');
    const result: MintResult = await mintAchievement(badge.tokenId);
    if (result.status === 'success') {
      btn.setText('MINTED!').setColor('#48d848');
    } else if (result.status === 'not-configured') {
      btn.setText('SOON').setColor('#b0a0c8');
      this.scene.time.delayedCall(2000, () => btn.setText('MINT').setColor('#48d8e8'));
    } else {
      btn.setText('FAILED').setColor('#e84848');
      this.scene.time.delayedCall(2000, () => btn.setText('MINT').setColor('#48d8e8'));
    }
  }

  destroy(): void {
    this.container.destroy();
    this.trophyBtn.destroy();
  }
}
