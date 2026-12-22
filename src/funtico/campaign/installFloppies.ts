/**
 * F12.8: monta los disquetes de la mochila en la página de un expediente (reglas en floppies.ts). Con el interruptor
 * apagado devuelve null y no cambia nada: ni lectura, ni almacén, ni textos.
 */
import type Phaser from 'phaser';
import type { InventorySystem } from '@/systems/InventorySystem';
import { setItemTexts } from '@/platform/ItemText';
import { onLangChange, t } from '../i18n';
import type { FunticoBridge } from '../FunticoBridge';
import type { KV } from './progress';
import { FLOPPY_ITEM, FLOPPY_TIMEOUT_MS, floppyGate, floppySaveStore, itemsEnabled, qaFloppies, readFloppies } from './floppies';

export interface CampaignFloppies {
  /** Envuelve el almacén de partidas (el disquete no se escribe en ellas). */
  wrapStore(store: KV): KV;
  /** Pone el disquete en el inventario en cuanto se sepa que se tiene y la escena esté en marcha. No bloquea. */
  attach(game: Phaser.Game): void;
  /** Para QA: 'loading' hasta que se sabe; luego cuántos hay. */
  status(): number | 'loading';
}

const floppyName = (n: number): string => (n > 1 ? t('items.floppyMany', { n }) : t('items.floppyOne'));

export function installFloppies(bridge: FunticoBridge, o: { guest: boolean; search: string }): CampaignFloppies | null {
  const qa = bridge.mode === 'mock' && qaFloppies(o.search) !== null;
  if (!qa && !itemsEnabled(import.meta.env.VITE_FUNTICO_ITEMS)) return null;

  let count: number | null = null;
  /** ¿Está ya en juego? Hasta entonces las partidas se leen sin él (si no, la relectura al guardar no cuadraría). */
  let inPlay = false;
  // Un invitado no tiene mochila: ni se pregunta
  const reading = o.guest
    ? Promise.resolve(0)
    : readFloppies(() => bridge.getInventory(), (m) => console.warn(m), qa ? 1500 : FLOPPY_TIMEOUT_MS);
  void reading.then((n) => { count = n; });

  return {
    wrapStore: (store) => floppySaveStore(store, () => (inPlay && count ? floppyName(count) : null)),
    status: () => count ?? 'loading',
    attach(game) {
      void reading.then((n) => {
        if (n < 1) return;
        const text = () => (n > 1 ? t('items.floppyLookMany', { n }) : t('items.floppyLookOne'));
        setItemTexts({ [FLOPPY_ITEM]: { look: text, verbs: { OPEN: text }, gate: floppyGate } });
        const put = (): boolean => {
          const inv = game.registry.get('inventorySystem') as InventorySystem | undefined;
          if (!inv || !game.scene.isActive('GameScene')) return false;
          inPlay = true;
          const cur = inv.getItems().find((i) => i.id === FLOPPY_ITEM);
          if (cur?.name === floppyName(n)) return true;
          if (cur) inv.removeItem(FLOPPY_ITEM); // otro idioma: mismo objeto, nombre al día
          inv.addItem(FLOPPY_ITEM, floppyName(n));
          return true;
        };
        // Al principio de cada fotograma (nunca a mitad de un guardado) hasta que la primera escena esté en marcha
        const step = () => { if (put()) game.events.off('prestep', step); };
        game.events.on('prestep', step);
        onLangChange(() => { if (inPlay) put(); });
      });
    },
  };
}
