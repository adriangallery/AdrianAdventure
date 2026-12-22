/**
 * F8.3a (plan FUNTICO_ADVENTURE): qué tema y qué nivel del iMUSE suenan en cada pantalla del menú. Pura (sin Phaser),
 * para el test (tests/funtico-lobby-music.test.mjs); la aplica LobbyMusic.ts al arrancar cada escena.
 *
 * Todo el menú va con el tema de la carrera de Triage (`adrianlab`), así el paso a la carrera no corta: la carrera
 * empieza en CALMA del mismo tema, que es lo que ya suena en el lobby. Cambia el nivel (en compás, MusicManager):
 *   - lobby, How to play, Ajustes, idioma, antesala de Triage → CALMA;
 *   - Mis resultados → ACTIVO;
 *   - Hall of Fame → TRIUNFO.
 * Triage y su resultado llevan su propia música (triageMusic.js): aquí `undefined` = no tocar. Las escenas que no
 * están en la tabla (mapa de Campaign) tampoco tocan nada: sigue lo que sonaba.
 */
import { ACTIVO, CALMA, RACE_THEME, TRIUNFO, type ThemeLevel } from '../triage/triageMusic.js';

export const LOBBY_THEME = RACE_THEME;

export const LOBBY_MUSIC: Readonly<Record<string, ThemeLevel>> = {
  FunticoMenuScene: { theme: LOBBY_THEME, level: CALMA },
  HowToPlayScene: { theme: LOBBY_THEME, level: CALMA },
  SettingsScene: { theme: LOBBY_THEME, level: CALMA },
  LanguageScene: { theme: LOBBY_THEME, level: CALMA },
  TriageStartScene: { theme: LOBBY_THEME, level: CALMA },
  RoomsScene: { theme: LOBBY_THEME, level: CALMA },
  RoomScene: { theme: LOBBY_THEME, level: ACTIVO },
  MyResultsScene: { theme: LOBBY_THEME, level: ACTIVO },
  HallOfFameScene: { theme: LOBBY_THEME, level: TRIUNFO },
};

/** Tema y nivel de la pantalla `sceneKey`, o `undefined` si esa pantalla no manda en la música. */
export function lobbyMusicFor(sceneKey: string): ThemeLevel | undefined {
  const m = LOBBY_MUSIC[sceneKey];
  return m ? { ...m } : undefined;
}
