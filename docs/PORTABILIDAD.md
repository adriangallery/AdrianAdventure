# Portabilidad Funtico → juego normal (F10.1)

Inventario de las mejoras hechas para el build Funtico (`vite build --mode funtico`, `src/funtico/`) que puede llevar
el juego normal (`src/main.ts`, adventure.adrianzero.com). Regla: lo que no depende del SDK de Funtico va a código común
y se enciende en los dos builds. Lo que sí depende (torneos, Hall of Fame, relay `/funtico`, token, Practice, Triage,
Campaign, métricas) se queda en `src/funtico/`.

Dos condiciones que mandan en todo lo de abajo:

- **El bundle normal no puede llevar la cadena «funtico»** (`scripts/check-no-funtico.mjs`, job del CI). Al mover código
  a común hay que sacar las claves y los ids que la llevan (`adrian_adventure_funtico_lang`, `adrian_adventure_funtico_muted`,
  `funtico-ja-font`, `assets/audio/funtico/…`) y pasarlos inyectados desde `src/funtico/`.
- **Los ganchos comunes ya existen y por defecto no hacen nada**: `src/platform/Localize.ts` (`setLocalize`,
  `setSentenceFormat`), `src/platform/LayoutProfile.ts` (`setLayoutProfile`), `src/platform/PlatformHooks.ts`. Portar
  muchas cosas es instalarlas también en `src/main.ts`.

Las voces de la aventura **no** se generan en ES/JA: siguen en inglés con el texto traducido (el motor pide la voz con
el texto original; solo lo pintado pasa por `localize`).

## Tabla

| Mejora | Dónde vive hoy | Clase | Coste | Qué tocar en el juego normal | Riesgo |
|---|---|---|---|---|---|
| Gancho de traducción del texto pintado (verbos, frase, bocadillos, opciones, diario, pantallas, cinemáticas) | `src/platform/Localize.ts`; llamadas en `ScummUI`, `DialogueBox`, `ChoicePanel`, `JournalPanel`, `CinematicOverlay`, `GameScene`, `MusicManager`, `Sentence` (#161, #162) | común (ya está) | — | Nada: solo instalar el traductor | Ninguno |
| Catálogo ES/JA de la aventura y traductor | `src/funtico/i18n/adventure.ts`, `adventureCore.ts`, `adventure/{en,es,ja,context}.json`, `GLOSARIO.*.md`, `sentence.ts` (frase japonesa), `jaWrap.ts`, `phaserText.ts`; extractor `scripts/funtico/i18n-extract.mjs` (#161, #162) | común | M | Mover a `src/i18n/`; llamar `installAdventureLocalize()` en `src/main.ts` antes de crear el juego | Textos que solo ve el build normal (Web3: `WalletConnectModal`, `BadgePanel`, `DashboardPanel`, `TransactionToast`, logros/MINT; `MenuScene`) no están extraídos ni pasan por `localize` → salen en inglés hasta extraerlos; id de estilo `funtico-ja-font` rompe `check-no-funtico` |
| Núcleo de idioma (`?lang=`, guardado, `navigator.language`, cambio en caliente, `pixelCaps`) | `src/funtico/i18n/core.ts` (#157) | común | S | Mover a `src/i18n/core.ts` con la clave de guardado inyectada (`configureI18n({ storageKey })`): Funtico sigue con la suya, normal `adrian_adventure_lang` | La clave actual lleva «funtico»; Funtico debe conservar la suya o pierde la elección guardada |
| Pregunta de idioma al empezar + selector (hecho en F10.3: `src/ui/LanguagePrompt.ts`, `scripts/lang-prompt-e2e.mjs`) | `src/funtico/lobby/LanguageScene.ts` (widgets de `src/funtico/ui.ts`, `funticoHook`), selector en `lobby/SettingsScene.ts` (#157) | adaptar | M | Primer arranque sin `langChosen()`: aviso EN / ES / 日本語 en `MenuScene` (preseleccionado el detectado); selector en el menú de ajustes del disquete (`src/ui/SaveButton.ts`, `data-setting="lang"`); botones y aviso de sonido de `MenuScene` con `t()` | `MenuScene` se mide a mano (anchos de botón) y el aviso de sonido es DOM: revisar en 390×844 y en ja |
| Fuente japonesa (DotGothic16 subconjunto woff2, ~130 KB, solo se baja en ja) + mayúsculas con tilde (`PressStart2P-caps.woff2`, PR #169) | `src/funtico/i18n/index.ts` (`fontStack`, `ensureLangFont`), `i18n/fonts/`, `scripts/funtico/font-subset.mjs` (#163); caps en `origin/funtico/f8-2` | común | S | Mover `fonts/` y `ensureLangFont` a `src/i18n/`; el subconjunto debe incluir los caracteres de los textos solo-normales (regenerar con `--check` en CI) | Glifo que falta = cuadrado vacío; el subconjunto crece un poco |
| Música iMUSE en menús | `src/funtico/lobby/LobbyMusic.ts`, `lobbyMusicMap.ts` sobre `triage/TriageAudio.ts` y `triageMusic.js` (PR #170, `origin/funtico/f8-3`) | adaptar | M | El juego normal tiene una sola portada (`MenuScene`) y hoy no suena nada hasta «Enable Sound». Tema de portada con el `musicManager` del registro tras el primer gesto, respetando `adrian_adventure_muted`, y paso sin corte a la música de la escena | Sonar antes del aviso de sonido (iOS); doble arranque de música al entrar en la partida; `TriageAudio` es solo Funtico y no se porta |
| Hover de escritorio (resalte, mano, clic suave) | `src/funtico/hover.ts` (PR #170) | común | S | Mover a `src/ui/hover.ts` con la clave de silencio inyectada; instalar en `MenuScene` y paneles (no en hotspots ni verbos, que ya tienen `verb_select`) | Ruido si se engancha a todo; en táctil no hace nada (`hover: hover`) |
| Guía con Dex + voces del How to play | `src/funtico/guide/{Guide,demos,dex,voice}.ts`, `lobby/HowToPlayScene.ts`, `assets/audio/funtico/howto/en/*.mp3`, `scripts/funtico/howto-voices.mjs` (PR #169, `origin/funtico/f8-2`) | adaptar | L | `Guide`/`Highlight`/`GuideVoice` sirven, pero importan `src/funtico/ui.ts`, `i18n` y las claves de silencio de `audioUnlock.ts`: sacarlos a `src/ui/guide/` con estilo y silencio inyectados. El contenido (Triage, Campaign) no vale: guion nuevo de «cómo se juega» (verbos, inventario, diario) y voces nuevas en inglés; audio en `assets/audio/guide/` | Ruta de audio con «funtico»; carga diferida de mp3 en móvil; que no tape la escena (regla mobile-first) |
| Tutorial del HUD y las notas (F8.4, no hecho) | — (usará `Guide` de F8.2) | común | M | Hacerlo directamente en `src/ui/guide/` y encenderlo en los dos builds | Ninguno si se hace común desde el principio; si se hace en `src/funtico/` habrá que moverlo después |
| Juego en vertical y horizontal con giro en caliente | `STACKED_PORTRAIT_LAYOUT` en `src/platform/LayoutProfile.ts`; ramas en `ScummUI`, `DialogueBox`, `speechLayout`, `choiceLayout`, `MenuScene`, `GameScene` (#144) | común (ya está) | S | Una línea en `src/main.ts`: `setLayoutProfile(STACKED_PORTRAIT_LAYOUT)` antes de `new Phaser.Game` (solo web, no Steam) | Cambia el juego en móvil vertical para todos: desaparece «gira el móvil» de `MenuScene`; Android (Capacitor) puede tener la orientación fijada en el manifiesto; Web3 (modales, toasts) no se probó en vertical apilado |
| Verbos grandes en vertical + inventario en tira (#149) | `portraitBigVerbs` en `LayoutProfile.ts`, `buildBigVerbsContent` en `ScummUI.ts` | común (ya está) | S | Va con el perfil de arriba | El mismo; con ES/JA las etiquetas cortas (`Take/Look/Talk`) pasan por `localize` y pueden no caber a 20 px |
| Desbloqueo del sonido en móvil (#149) | `src/funtico/audioUnlock.ts` | solo Funtico | — | Nada: el normal desbloquea en «Enable Sound» de `MenuScene` (A4.9). Si se pone música en la portada, copiar el patrón (escuchadores en captura) | — |
| Bocadillo ancho en vertical (#152) | `portraitSpeechMarginPx` en `LayoutProfile.ts`, `DialogueBox.ts`, `speechLayout.ts` | común (ya está) | S | Va con el perfil de arriba | Bocadillos largos en ja tapan más escena |
| Reanudación tras recargar (F3.3, #153) | `src/funtico/campaign/resume.ts`, `triage/resume.ts` | solo Funtico | — | Nada: el normal ya tiene autoguardado (slot 0) y «Continue» | — |
| Tema del móvil a 5★, torneos, Hall of Fame, relay, token, Practice, Triage, Campaign | `src/funtico/**`, save-server `/funtico` | solo Funtico | — | Nada | — |

## Orden propuesto

Prioridad por lo que más se nota en AdrianZERO:

1. **Español y japonés con selector y pregunta al empezar** (dos PR: F10.2 mover y encender detrás de `?lang=`; F10.3
   pregunta, selector, `MenuScene` y textos Web3 traducidos, y detección del navegador encendida).
2. **Música en la portada y hover** (F10.4): hover común tal cual; música de `MenuScene` tras el primer gesto.
3. **Guía con Dex y voces** (F10.5): sacar `Guide` a `src/ui/guide/` y hacer ahí F8.4 (HUD y notas) para los dos builds;
   el How to play del normal es el propio tutorial del HUD.
4. **Verbos grandes, bocadillo ancho y vertical** (F10.6): `setLayoutProfile(STACKED_PORTRAIT_LAYOUT)` en `src/main.ts`
   (solo web), probado con `demo-a5-2-mobile-portrait.mjs` y la parte Web3. El sonido en móvil ya está resuelto en el normal.

### Primer PR: F10.2 «i18n común, apagada en producción»

Objetivo: el código de idiomas de la aventura pasa a común sin cambiar nada para el jugador de ninguno de los dos builds.

- `git mv` a `src/i18n/`: `core.ts`, `adventure.ts`, `adventureCore.ts`, `sentence.ts`, `jaWrap.ts`, `phaserText.ts`,
  `adventure/` (catálogos, `context.json`, glosarios, `ja-chars.txt`) y `fonts/` (DotGothic16 TTF, subconjunto woff2, OFL).
  `fontStack` y `ensureLangFont` van a `src/i18n/font.ts`.
- Se queda en `src/funtico/i18n/`: `index.ts` (diccionarios del lobby `locales/`, `triage.ts`), que reexporta de `@/i18n/…`
  y llama `configureI18n({ storageKey: 'adrian_adventure_funtico_lang', query })` para conservar la elección guardada.
- Sin «funtico» en común: clave de guardado inyectada (por defecto `adrian_adventure_lang`), id de estilo DOM
  `adventure-ja-font`, comentarios fuera del código emitido.
- Scripts: `scripts/funtico/i18n-extract.mjs` y `font-subset.mjs` → `scripts/i18n/` (rutas nuevas; el CI llama a las
  nuevas). Tests `funtico-i18n`/`funtico-adventure-i18n` siguen, con imports nuevos.
- `src/main.ts`: arranque en `async start()` que, **solo si hay `?lang=es|ja`**, hace `ensureLangFont()` +
  `installAdventureLocalize()` (≤ 3 s) antes de `new Phaser.Game`. Sin `?lang` no se importa nada nuevo en el arranque
  (los catálogos y la fuente ya van por `import()`/`?url` y solo se bajan en es/ja).

Cómo comprobar que el bundle de Funtico no cambia:

1. En `origin/main` y en la rama, `turno-pesado -e 4 -n f10-2 -- npm run build:funtico` y huella de todo lo servido:
   `find dist-funtico -type f ! -name '*.map' ! -name version.txt | sort | xargs sha256sum` → `antes.sha` / `despues.sha`;
   `diff` vacío es lo esperado (Rollup no emite rutas de módulo; los nombres de chunk salen del nombre de archivo, que no
   cambia). Si solo difieren los hashes de nombre, comparar los contenidos con los hashes normalizados y el tamaño total.
2. `npm run test:funtico`, `node scripts/funtico/i18n-e2e.mjs` (o su nueva ruta) y `npm run test:funtico:lobby-e2e` en verde.
3. Juego normal: `npm run build && npm run check:no-funtico` rc 0; tamaño del chunk de entrada de `dist/` ±1 KB;
   `npm run test:smoke` sin `?lang` igual que en main; con `?lang=es` y `?lang=ja` una captura de `outside` con verbos,
   frase y bocadillo traducidos (y voz en inglés).
