# Electron (S2, plan STEAM)

## Builds

| Orden | Sale en |
|---|---|
| `npm run build:steam:linux` | `steam-build/linux-unpacked/zeroadventure2` |
| `npm run build:steam:win` | `steam-build/win-unpacked/ZEROadventure II.exe` |

Las dos hacen antes `npm run build:steam` (`vite build --mode steam` → `dist-steam/`) y luego `electron-builder --dir`.
`steam-build/` no se versiona. El `.exe` de Windows sale sin icono ni datos de versión incrustados
(`win.signAndEditExecutable: false`): editarlo desde Linux pide `wine`, que el iMac no tiene. Para incrustarlos, generar
el build de Windows en Windows (o con wine) quitando esa opción; Steam usa sus propios iconos de biblioteca. Icono: `electron/icon.png` (512×512, Dex en píxel; provisional hasta tener arte de cápsula).

Prueba en Linux sin pantalla (el iMac no tiene `xvfb`):
`ZA_WINDOWED=1 ZA_SHOT=/var/tmp/x.png steam-build/linux-unpacked/zeroadventure2 --no-sandbox --ozone-platform=headless`.
Captura: `docs/steam/capturas/portada-linux.png`.

## Qué hace `electron/main.cjs`

- Carga `dist-steam/index.html` con `loadFile`.
- **Sin red**: `session.defaultSession.webRequest.onBeforeRequest` deja pasar solo `file:` (y `blob:`/`devtools:` internos);
  todo lo demás se cancela. También se niegan `window.open` y la navegación fuera de `file:`. Cada bloqueo se escribe
  en la consola y en `<userData>/logs/net-blocked.log`; al salir queda la línea
  `RESUMEN peticiones file permitidas=N bloqueadas=M`.
- **Corrector apagado**: Chromium bajaba `Dictionaries/es-ES-3-0.bdic` desde el proceso principal, sin pasar por
  `webRequest` (visto en la primera prueba). Ahora `spellcheck: false`, `setSpellCheckerEnabled(false)` y URL de
  diccionarios `file:///dev/null/`. Comprobado con `--log-net-log`: 0 URLs http/https/ws
  (`docs/steam/capturas/portada-linux.log`).
- **Sin DevTools ni menú** cuando la app va empaquetada (`app.isPackaged`). `ZA_DEV=1` los vuelve a permitir.
- **Pantalla completa** por defecto; **Alt+Enter** y **F11** alternan ventana/pantalla completa.
- **Salir**: `electron/preload.cjs` expone `window.zaDesktop.quit()` con `contextBridge`; el menú de partida
  (icono de guardar) muestra «Quit game» / «Salir del juego» / «ゲームを終了» solo en el build de Steam y si existe
  ese puente.
- Una sola instancia (`requestSingleInstanceLock`).
- Variables para pruebas: `ZA_WINDOWED=1` (en ventana), `ZA_SHOT=<archivo.png>` y `ZA_SHOT_DELAY=<ms>` (captura la
  ventana y sale), `ZA_PROBE_NET=1` (antes de capturar lanza un `fetch` a `https://example.com` para probar el bloqueo).
- `userData` se fija a mano (`app.setPath`) a `<appData>/ZEROadventure II`; sin eso Electron usaría el `name` del
  `package.json` (`adrian-adventure`).

## Dónde se guarda (para Steam Auto-Cloud)

Las partidas son `localStorage` de Chromium, dentro de `app.getPath('userData')`, que es
`<appData>/ZEROadventure II` (nombre = `productName` de `package.json`):

| SO | Carpeta de `userData` | Partidas |
|---|---|---|
| Windows | `%APPDATA%\ZEROadventure II` | `Local Storage\leveldb\*` |
| Linux / Steam Deck | `~/.config/ZEROadventure II` (`$XDG_CONFIG_HOME`) | `Local Storage/leveldb/*` |

Auto-Cloud (Steamworks → Cloud → Root Overrides / Auto-Cloud):

| Raíz | Subdirectorio | Patrón | SO |
|---|---|---|---|
| `WinAppDataRoaming` | `ZEROadventure II/Local Storage/leveldb` | `*` | Windows |
| `LinuxXdgConfigHome` | `ZEROadventure II/Local Storage/leveldb` | `*` | Linux |

Ojo: `leveldb` es una base de datos de varios archivos (incluye `LOCK` y `LOG`); se sincroniza bien solo con el juego
cerrado, que es como lo hace Steam. Si diera conflictos, el paso siguiente (fila 13 de `ESTADO_STEAM.md`) es un almacén
de archivos JSON en `userData/saves` vía preload (`setSaveStorage`), y Auto-Cloud apuntaría a `saves/*.json`.
No cambies `productName` sin migrar: cambia la carpeta y se “pierden” las partidas.

## Steam (S3): steamworks.js

`electron/steam.cjs` (lo llama `main.cjs` antes de `whenReady`). Todo va en `try/catch`: sin cliente de Steam, sin
`steamworks.js` o con un appid que no es tuyo, el juego arranca igual y solo deja una línea `steam: aviso, …` en el log
(`<userData>/logs/net-blocked.log` y consola), nunca un error. `ZA_NO_STEAM=1` lo apaga del todo.

**APP ID** (sin tocar código), por orden:

1. variable de entorno `STEAM_APP_ID`;
2. `steam_appid.txt` (solo el número) junto al ejecutable (`steam-build/linux-unpacked/`, `steam-build/win-unpacked/`),
   o en `resources/`, o en la raíz de la app;
3. por defecto **480** (Spacewar, la app de pruebas de Valve).

Para el depósito real, Adrián pone su appid en `steam_appid.txt` junto al `.exe`/binario (o lo deja fuera: lanzado desde
Steam, el cliente ya sabe el appid; el fichero solo hace falta fuera de Steam). Con 480 o sin empaquetar nunca se llama a
`restartAppIfNecessary`; con el appid real y empaquetado, si se abre fuera de Steam, Steam lo relanza y este proceso sale.

| Función | Cómo |
|---|---|
| Logros | El juego (`src/platform/steamDesktop.ts`, solo `IS_STEAM_BUILD`) manda `zaDesktop.achievement('CH1_COMPLETE')` al conseguir uno (gancho en `GameScene.showAchievement`) y reenvía los de la partida cargada. El main valida el formato y llama a `achievement.activate`. |
| Mapeo | `src/platform/steamAchievements.ts` (informe § 3.2): 19 ids, MAYÚSCULAS, los de holder como `COLLECTOR_*`. **No cambiar nunca un id publicado**; `tests/steam-achievements.test.mjs` los congela. Hay que darlos de alta en Steamworks → Achievements con esos API names exactos. |
| Rich Presence | `zaDesktop.presence(sceneId)` al entrar en cada escena → claves `status` y `scene` (nombre legible) y `steam_display` = `#Status_Scene`. Para que se vea en la lista de amigos, subir en Steamworks el fichero de localización de Rich Presence con `"#Status_Scene" "Exploring %scene%"`. |
| Overlay | `electronEnableSteamOverlay()` justo tras `init`, solo si Steam respondió. |

Binarios nativos: `node_modules/steamworks.js/dist/{linux64,win64,osx}` van en `files` y en `asarUnpack`
(`resources/app.asar.unpacked/node_modules/steamworks.js/dist/…`) en los dos builds. `steamworks.js` es dependencia de
producción. Prueba sin Steam: `docs/steam/capturas/arranque-sin-steam.log`.

## Mando (S9): Steam Deck

`src/steam/gamepad.ts` (lógica pura en `gamepadCore.ts`) mueve un cursor virtual y convierte los botones en ratón y teclas
sintéticos. Solo lo carga el build de Steam y no sondea nada hasta `gamepadconnected`. El cursor sale al usar el mando y se
oculta al mover el ratón o tocar la pantalla.

| Mando | Qué hace |
|---|---|
| Stick izquierdo / cruceta | mueve el cursor / lo mueve despacio |
| A (mantener) | clic izquierdo (mantener pulsado); arrastra los deslizadores de sonido |
| B | Escape: salta texto y cinemáticas, suelta el verbo y el objeto, cierra paneles |
| X | clic derecho: verbo por defecto del hotspot |
| Y | inventario: tecla I; con el panel fijo (1280x800) lleva el cursor al inventario y lo devuelve |
| LB / RB | verbo anterior / siguiente (las teclas de `VERB_KEYS`) |
| LT o RT (mantener) | resalta los hotspots (Tab) |
| View / Menu (Start) | diario (J) / panel de guardar y ajustes |
| Stick derecho | scroll donde lo haya |

El mapa es el «standard» del navegador: en Steamworks, la plantilla de Steam Input tiene que ser la de **mando (Gamepad)**,
no la de ratón y teclado. Prueba en navegador: `VITE_STEAM_QA=1 npm run build:steam && npm run test:steam:gamepad`.
