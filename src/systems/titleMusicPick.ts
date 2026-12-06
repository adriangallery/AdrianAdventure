/**
 * F10.4 (plan FUNTICO_ADVENTURE): qué suena en la portada del juego normal. Pura (sin Phaser ni imports), para el test
 * (tests/title-music.test.mjs); la aplica TitleMusic.ts.
 *
 * El tema de la escena con la que arranca la partida (`outside` si no se sabe), en su nivel de CALMA (0): al entrar en la
 * partida la escena pide ese mismo tema y, en calma, la misma pista, así que no hay corte ni doble pista.
 */
export const TITLE_DEFAULT_SCENE = 'outside';
export const TITLE_LEVEL = 0;

export interface TitlePick {
  theme: string;
  level: number;
  track: string;
}

export function titleMusicFor(themes: Record<string, { levels: string[]; scenes: string[] }> | undefined, sceneId: string | null): TitlePick | null {
  if (!themes) return null;
  const find = (id: string) => Object.keys(themes).find((t) => themes[t].scenes.includes(id)) ?? null;
  const theme = (sceneId ? find(sceneId) : null) ?? find(TITLE_DEFAULT_SCENE);
  const track = theme ? themes[theme].levels[TITLE_LEVEL] : undefined;
  return theme && track ? { theme, level: TITLE_LEVEL, track } : null;
}

/**
 * ¿Puede sonar la portada con este `adrian_adventure_muted` guardado? Solo si el jugador ya eligió sonido ('false').
 * Sin elección (primera visita) no: el aviso «Enable Sound» de New Game/Continue sigue siendo lo primero que da música
 * (en iOS, antes de ninguna pista) y quien pulsa «No thanks» no descarga ni un mp3 (A1.5). 'true' = silencio elegido.
 */
export function titleMusicAllowed(stored: string | null): boolean {
  return stored === 'false';
}
