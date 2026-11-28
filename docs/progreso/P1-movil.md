# P1 — sonido de Campaign en móvil y panel de verbos en vertical (28-nov-2026)

Plan: FUNTICO_ADVENTURE. Dos cosas que Adrián vio en su iPhone jugando la Campaign del build funtico.

## 1. La Campaign no sonaba en móvil
**Causa.** En el juego normal el AudioContext se desbloquea en el aviso de sonido de `MenuScene` («Enable Sound» →
`musicManager.unlockFromGesture()` en el touchend/click). La página de un expediente (`campaign.html?chapter=N`,
`src/funtico/campaignMain.ts`) entra por `CampaignEntryScene` → `PreloadScene` sin `MenuScene`, y el mapa navega con
`go(url)` (página nueva: el gesto del mapa no viaja). Nadie llamaba a `unlockFromGesture()`; como
`installResumeOnGesture()` y el aviso «Tap to enable sound» exigen `unlockedThisSession`, tampoco salía el aviso. Además,
sin nada guardado `MusicManager` arranca en silencio (primera visita: lo resuelve el aviso del menú, que aquí no hay).

**Arreglo** (solo `src/funtico/`): `src/funtico/audioUnlock.ts` → `installAudioUnlock(game)`. Escuchadores en captura
sobre `document` (`touchend`, `pointerup`, `click`, `keydown`; pasivos). En cada gesto, dentro de su pila:
- si ya hay `musicManager` en el registro: `unlockFromGesture()` y, si el jugador no eligió silencio, se quita el
  silencio por defecto (`toggleMute`). «Eligió silencio» = `adrian_adventure_muted` guardado a `'true'`; sin esa clave,
  el silencio de Triage (`adrian_adventure_funtico_muted` = `'1'`); sin nada, suena (`playerChoseSilence`, con test);
- si todavía no existe (se crea en BootScene) o es la página del menú/Triage: `resume()` del contexto de Phaser y se
  sigue escuchando.
Se quita en cuanto el gestor queda desbloqueado con el contexto `running` (desde ahí manda `installResumeOnGesture` del
propio gestor: bloqueo de pantalla, cambio de app, aviso «Tap to enable sound»).
Instalado en `campaignMain.ts` (gancho `window.__funtico.campaign.audio()` → `{ gestures, unlocked, muted, context,
done }`) y en `src/funtico/main.ts` (menú/Triage; gancho `window.__funtico.audio()`; allí no hay `MusicManager` y solo
reanuda el contexto de Phaser en el gesto). `MusicManager`, `MenuScene`, `FunticoMenuScene` y `TriageScene`: sin tocar.

No se ha añadido «TAP TO START» en `CampaignEntryScene`: el primer toque del jugador (andar, un verbo) ya es el gesto, y
no se quería un toque de más cuando ya suena. Si en iPhone se viera que la apertura del capítulo debería sonar antes de
tocar nada, es el siguiente paso (mostrarlo solo si el contexto no está `running`).

**e2e** `scripts/funtico/campaign-audio-e2e.mjs` (`npm run test:funtico:audio-e2e`, job `funtico-campaign`, artefacto
`funtico-campaign-audio`): `campaign.html?chapter=1` en 390x844 con emulación táctil y SIN `--autoplay-policy`:
1. sin nada guardado: antes del toque `unlockedThisSession` falso (y el contexto no `running`, si el navegador aplica la
   política; si no, aviso); UN toque real → `AudioContext.state === 'running'`, gestor desbloqueado, sin silencio y sin
   aviso «Tap to enable sound»;
2. con `adrian_adventure_muted = 'true'`: tras el toque, gestor y Phaser siguen en silencio.
Admite `--browser webkit` (Playwright, `scripts/lib/browser.mjs`). **No** está en el job `webkit (390x844)`: ese job sirve
el build normal y meterlo exigiría otro build (`--mode funtico`) y otro preview en él; queda anotado.

## 2. Panel de verbos en vertical: palabras cortas y letra grande
Solo con el perfil apilado (`STACKED_PORTRAIT_LAYOUT`, que instala `campaignMain.ts`) y en vertical. Campo nuevo de
`LayoutProfile`: `portraitBigVerbs` (`CLASSIC_LAYOUT`: `null` = panel de siempre; apilado: `{ minFontPx: 20, maxFontPx:
24 }`). En `ScummUI.buildStackedContent`, con ese campo se va a `buildBigVerbsContent`:
- etiquetas cortas: Open, Close, Give, **Take**, **Look**, **Talk**, Push, Pull, Use (la frase de acción sigue con
  `VERB_LABELS`: «Look at lamp», «Pick up key»);
- rejilla 3×3 a todo el ancho, filas de 44–72 px (72 en 390x844), letra 20–24 px (la mayor que deja «Close» dentro de
  su celda: 21 px en 390x844);
- inventario en su propia fila debajo: casillas cuadradas de 48–72 px (64 px y 4 a la vista en 390x844) entre ◀ ▶ de
  44 px; cada toque corre una casilla; las flechas se atenúan cuando no hay más;
- mismas fuentes, colores y marcos que el panel F3.2b; la escena sigue con el 56 % del alto.
Horizontal y juego normal: no pasan por aquí (`stacked` falso, o `portraitBigVerbs` null → el código de F3.2b tal cual).

**Puertas** añadidas a `scripts/funtico/campaign-layout-e2e.mjs` (en cada auditoría en 390x844): 9 verbos con letra ≥ 20
px y etiquetas cortas, cada verbo ≥ 44 px de alto, texto dentro de su botón y de la pantalla, rejilla a todo el ancho,
inventario en una fila debajo de los verbos con casillas y flechas ≥ 44 px dentro de la pantalla, escena ≥ 55,9 %. En
844x390: etiquetas largas y sin tira (layout SCUMM de siempre). Nuevo paso: panel vacío → 7 objetos → toque real en ▶
(la tira corre una casilla). Capturas nuevas `390x844-panel-vacio.png`, `390x844-panel-lleno.png`,
`390x844-panel-lleno-desplazado.png`.

## Archivos compartidos tocados (fuera de `src/funtico/`)
| Archivo | Cambio | Con `CLASSIC_LAYOUT` / juego normal |
|---|---|---|
| `src/platform/LayoutProfile.ts` | campo `portraitBigVerbs` | `null` en el clásico; `setLayoutProfile` rellena lo que falte con el clásico |
| `src/ui/ScummUI.ts` | `buildBigVerbsContent`, rama `strip` en `renderInventory`, `stripArrows` | solo se entra con `stacked` y `portraitBigVerbs`; `strip` falso → filas, desplazamiento y casillas como antes |

## Cómo se prueba
```
npm run test:funtico          # incluye tests/funtico-audio-unlock.test.mjs y layout-profile (portraitBigVerbs)
npx vite build --mode funtico && cp -r assets dist-funtico/
npx vite preview --mode funtico --host 127.0.0.1 --port 4175 --strictPort &
BASE_URL=http://127.0.0.1:4175 npm run test:funtico:audio-e2e
BASE_URL=http://127.0.0.1:4175 npm run test:funtico:layout-e2e
```
En el iPhone: abrir un expediente desde el mapa, tocar la escena una vez → suena; con el sonido apagado en los ajustes
del disquete y recargar → sigue en silencio tras tocar.

## Resultado (28-nov)
- Local (iMac, `turno-pesado`): `tsc --noEmit` rc 0; `test:engine`, `test:lint`, `test:funtico` (con los tests nuevos)
  0 fallos; build funtico ok; `campaign-audio-e2e` OK (sonido y silencio); `campaign-layout-e2e` en vertical: todas las
  puertas nuevas ok (letra 21 px, verbos de 72 px, tira de 64 px con 4 a la vista, ▶ corre una casilla, escena 55,9 %)
  y un FALLO de fps (30 con CPU x4) por la carga del iMac en ese momento (en CI, 59,9).
- CI de la PR #149 (primer commit): `build` (tsc + `check:no-funtico`), `lint`, smoke, webkit 390x844/844x390, proporción,
  funtico-triage y **funtico-campaign** en verde: capítulo 1 en 390x844 con 4 giros + 844x390 completos, todas las
  puertas nuevas; en 844x390 los avisos de siempre (verbos de 28 px, flechas 28×42, los mismos tamaños que en F3.2b).
- Audio en Chrome headless: sin flag, Chrome deja el contexto en `running` ANTES del toque (no aplica la política de
  autoplay), así que en el primer run la puerta «antes» solo pudo comprobar `unlockedThisSession` falso. Desde el
  segundo commit el e2e lanza Chrome con `--autoplay-policy=user-gesture-required` (la política que exige gesto,
  explícita); el «contexto no running antes del toque» sigue como aviso si el navegador no la aplica.

Capturas en `/var/tmp/funtico/p1/shots/`: `390x844-panel-vacio.png`, `390x844-panel-lleno.png`,
`390x844-panel-lleno-desplazado.png`, `390x844-escena.png`, `844x390-escena.png`, `844x390-inventario.png`.

## Tras el rebase sobre F1.4 (#147, 28-nov 08:30)
F1.4 crea un `MusicManager` en Triage (TriageAudio, con su silencio en `adrian_adventure_funtico_muted`). En
`src/funtico/main.ts` el desbloqueo va ahora con `adjustMute = false`: solo desbloquea en el gesto y no toca el silencio
(ni escribe el ajuste del juego). Test añadido. Sin tsc local tras este cambio (sin tiempo de carril): lo hace el job
`build` del CI.
