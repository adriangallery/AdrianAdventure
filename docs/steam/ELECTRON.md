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
