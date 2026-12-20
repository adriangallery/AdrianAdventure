/** Cuándo sale la intro del estudio (StudioIntroScene). */
import { IS_FUNTICO } from '@/config/platform';

const SKIP_ONCE = 'adrian_adventure_skip_intro';

/** Cambiar de idioma recarga la página: esa recarga no repite la intro. */
export function skipIntroOnce(): void {
  try { sessionStorage.setItem(SKIP_ONCE, '1'); } catch { /* sin almacenamiento: se repite */ }
}

/** `?intro=1` la fuerza y `?intro=0` la quita. Con navegador automatizado no sale sola (los e2e esperan la portada). */
export function introAllowed(): boolean {
  try {
    if (sessionStorage.getItem(SKIP_ONCE)) {
      sessionStorage.removeItem(SKIP_ONCE);
      return false;
    }
  } catch { /* sin almacenamiento */ }
  const forced = new URLSearchParams(window.location.search).get('intro');
  if (forced !== null) return forced !== '0';
  return !IS_FUNTICO && navigator.webdriver !== true;
}
