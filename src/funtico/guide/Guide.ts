/**
 * F10.5a: la guía (Dex + bocadillo + voz + resalte) vive en src/ui/guide/ (común a los dos builds). Aquí se configura
 * con lo del build Funtico (paleta y fuente de ../ui, idioma de ../i18n, silencio de ../audioUnlock) y se reexporta,
 * para que HowToPlayScene y las demos la usen igual que antes. Basta con importar este módulo para dejarla configurada.
 */
import { configureGuide } from '@/ui/guide/Guide';
import { getLang } from '../i18n';
import { C, MIN_TEXT, txt } from '../ui';
import { GAME_MUTED_KEY, TRIAGE_MUTED_KEY, playerChoseSilence } from '../audioUnlock';

configureGuide({
  colors: { bgN: C.bgN, panelN: C.panelN, borderN: C.borderN, yellow: C.yellow, yellowN: C.yellowN, white: C.white },
  minText: MIN_TEXT,
  text: (scene, s, px, color) => txt(scene, s, px, color),
  isJa: () => getLang() === 'ja',
  storedSilence: () => playerChoseSilence(localStorage.getItem(GAME_MUTED_KEY), localStorage.getItem(TRIAGE_MUTED_KEY)),
});

export * from '@/ui/guide/Guide';
