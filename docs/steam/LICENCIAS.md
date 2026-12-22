# Licencias de los activos (S7)

Inventario hecho solo con lo que consta dentro del repo y con las licencias ya citadas en `INFORME_STEAM.md` §5.2.
Donde no consta, pone «sin confirmar». Estado a fecha 15-dic-2026 (base: `main` en `cfae7ea6`).

## Tabla

| Activo | Ubicación en el repo | Origen / herramienta | Licencia | ¿Uso comercial OK? | Obligación | Duda pendiente |
|---|---|---|---|---|---|---|
| Voces del juego (en/es/ja; ~4.800 mp3, la mayoría `player_*`, además `anon_*`, `recep_*`, `nar_*`, `bot_*`…) | `assets/audio/voice/`, `assets/audio/hud/{en,es,ja}/`, `assets/audio/funtico/howto/{en,es,ja}/` | ElevenLabs TTS (`scripts/voices/eleven-tts.mjs`, `eleven-tts-lang.mjs`; modelo `eleven_v4_turbo`). Los clips anteriores eran Kokoro y los sustituye A6.3 | Términos de ElevenLabs según plan; Starter/Creator incluyen licencia comercial (según el informe) | Probable sí; **sin confirmar** | Ninguna atribución consta | Plan vigente al generar; si alguna voz es de la Voice Library; qué clips Kokoro siguen en el repo |
| Voces Kokoro antiguas (restos posibles) | Mismas rutas de `assets/audio/voice/`; mapa en `scripts/voices/voices.json` | Kokoro-82M (`hexgrad`) | Pesos Apache-2.0 (según `voices.json` y el informe) | Sí para los pesos; licencia de las voces **sin confirmar** | Si se mantiene alguno: aviso Apache-2.0 | Cuántos clips Kokoro quedan |
| Música de nivel (6 temas × 4 niveles: adrianlab, aventura, clinica, dex, final, sotano) y stingers grabados | `assets/audio/music/*-n0..n3.mp3`; planes en `art/music/`; `assets/audio/sfx/stinger_*.mp3` | ElevenLabs Music (`scripts/audio/eleven-music.mjs`, `cut-levels.mjs`) | Términos específicos de ElevenLabs Music; Creator con uso comercial salvo cine, TV, radio y «Studio Games» (informe §5.2) | Sí como juego indie, **sin confirmar** el caso de empresa | Sin atribución obligatoria | Plan al generar; plan «individual» frente a explotación por una SL |
| Música antigua: `retro-adventure`, `retroadrian`, `tension`, `vista`, `clinical`, `epilogue` | `assets/audio/music/*.mp3`; se cargan en `src/scenes/PreloadScene.ts` y `retroadrian` en el tráiler | Origen no documentado en el repo | Sin confirmar | **Sin confirmar** | Documentar origen o sustituir | Quién/qué las creó y bajo qué términos |
| Efectos sintetizados por código | `assets/audio/sfx/`, `assets/audio/ambience/`; `scripts/audio/synth.mjs`, `sfx-recipes.mjs`, `stinger-recipes.mjs`, `ambience-recipes.mjs`, `make-sfx.mjs`, `make-ambience.mjs` | Código propio | Propia | Sí | Ninguna | — |
| Efectos de ElevenLabs (A8.4; manifiesto `art/sfx/generados.json`) | Parte de `assets/audio/sfx/` (103 ficheros; pasos, puertas, etc.) | ElevenLabs Sound Effects (`scripts/audio/eleven-sfx.mjs`) | Términos de ElevenLabs; el informe no los consultó | **Sin confirmar** | Sin confirmar | Términos de Sound Effects y plan vigente |
| Efectos `*_old_*` y otros mp3 anteriores a A4.4 | `assets/audio/sfx/step_*_old_*.mp3` y similares | Origen no documentado | Sin confirmar | **Sin confirmar** | Documentar o quitar | De dónde salen |
| Fuente Press Start 2P | `assets/fonts/PressStart2P-Regular.ttf` (cargada en `index.html` y `src/stats/main.ts`); subconjunto derivado `src/i18n/fonts/PressStart2P-caps.woff2` (`src/i18n/font.ts`); licencia `assets/fonts/PressStart2P-OFL.txt` | Google Fonts (CodeMan38) | SIL OFL 1.1 | Sí | El texto de la OFL y el copyright (el del propio TTF) van en `THIRD_PARTY_LICENSES.txt` (raíz del paquete win y linux; `scripts/steam/licencias.mjs`) | El copyright declara «Press Start 2P» como nombre reservado: revisar el derivado `caps` |
| Fuente DotGothic16 (japonés) | `src/i18n/fonts/DotGothic16-Regular.ttf`, subconjunto `DotGothic16-subset.woff2`, `DotGothic16-subset.chars.txt`, licencia `DotGothic16-OFL.txt` (cargada en `src/i18n/font.ts`) | Fontworks | SIL OFL 1.1 | Sí | El texto de `DotGothic16-OFL.txt` va en `THIRD_PARTY_LICENSES.txt` (raíz del paquete win y linux; `scripts/steam/licencias.mjs`); el subconjunto es modificación | Créditos dentro del juego, si se quieren |
| Sprites de NPC (Penny, Chad) | `assets/sprites/npcs/`; prompts y referencias en `art/npc/` (`gemini_gen.py`, `prompts.md`) | Gemini API (`gemini-2.5-flash-image`) | Términos de Gemini API (informe §5.2): Google no reclama propiedad | Sí según el informe; **sin confirmar** versión vigente | Declarar IA en la encuesta de Steam | Sin exclusividad del arte |
| Fondo de la azotea y posiblemente otros fondos | `assets/scenes/rooftop/`; `art/rooftop/rooftop-gem-v1.jpeg` | «Gem» de la app de Gemini (según el informe) | Términos de consumo de Google: no consultados | **Sin confirmar** | Declarar IA | Términos de la app de consumo |
| Resto de fondos de escena y sprites del jugador | `assets/scenes/*/background*`, `assets/sprites/player/` | No documentado en el repo salvo `ASSET_GENERATION_PLAN.md` (abril de 2026: PixelLab y SpriteCook) | PixelLab y SpriteCook: no consultadas | **Sin confirmar** | Si procede de planes gratuitos, comprobar límites comerciales | Qué assets salen de PixelLab/SpriteCook y con qué plan |
| Rig de Dex, iconos, overlays, items, insignias | `art/dex2d/` (`build.py`, `rig.json`), `assets/sprites/items/`, `assets/sprites/badges/`, `assets/ui/` | Código del repo (`art/dex2d/build.py`, scripts de iconos). Origen de algunas imágenes base: sin confirmar | Propia (si es generado por código) | Sí para lo generado por código | Ninguna | Revisar imágenes base de items e insignias |
| Guion y textos | `src/`, `assets/config/`, `STORY_PLAN.md` | Redactado con un LLM (Claude) y dirigido por el autor | Propia | Sí | Declarar texto generado con IA en la encuesta | — |
| Phaser 3 | dependencia `phaser` (`package.json`) | Photon Storm | MIT | Sí | Aviso de copyright y licencia incluidos en `THIRD_PARTY_LICENSES.txt` (raíz del paquete win y linux; `scripts/steam/licencias.mjs`), con la de `eventemitter3` | Código de terceros integrado dentro de Phaser (p. ej. Matter.js): sus avisos no se han revisado |
| viem | dependencia `viem` | wevm | MIT (sin confirmar en el repo) | Sí | Incluir aviso | Verificar con `npm ls`/`LICENSE` de `node_modules` |
| WalletConnect ethereum-provider y `@reown/appkit*` (overrides) | `package.json` | Reown | Sin confirmar en el repo (según paquete) | Sin confirmar | Incluir aviso | Leer licencias de todo el árbol transitivo |
| qrcode | dependencia `qrcode` | — | MIT (sin confirmar en el repo) | Sí | Incluir aviso | Verificar |
| Capacitor (`@capacitor/*`) | dependencias; envoltorio Android, con restos en el bundle | Ionic | MIT | Sí | Aviso MIT en `THIRD_PARTY_LICENSES.txt` | El bundle de Steam lleva sus chunks; quitarlos es opcional |
| Electron | devDependency `electron` (empaquetado por `electron-builder`) | OpenJS / GitHub | MIT; el ejecutable incluye Chromium y sus licencias (`LICENSES.chromium.html`) | Sí | Conservar `LICENSE.electron.txt` y `LICENSES.chromium.html` en la carpeta final, junto a `THIRD_PARTY_LICENSES.txt` | El zip de Electron 41.2.0 trae los dos (`LICENSE`, que electron-builder renombra); un `linux-unpacked` anterior a este cambio los tiene; sin confirmar en `win-unpacked` |
| Herramientas de desarrollo (typescript, vite, sharp, puppeteer, electron-builder) | devDependencies | — | No van en el ejecutable | No aplica | Ninguna | — |

## Dudas para Adrián

> Respuesta de Adrián (15-dic-2026): todo se generó con plan comercial; se sigue adelante. La lista queda como
> referencia. Pendiente técnico: que los avisos OFL y MIT viajen en el ejecutable.

1. Plan de ElevenLabs vigente cuando se generaron voces, música y efectos (Creator u otro) y si alguna voz es de la Voice Library con condiciones propias: sin confirmar.
2. Si la licencia comercial de ElevenLabs sigue válida tras dar de baja el plan: sin confirmar.
3. Si el plan «individual» de ElevenLabs Music cubre la explotación desde una SL, o si hay que publicar como persona.
4. Términos de ElevenLabs Sound Effects para los efectos generados (A8.4): sin consultar.
5. Origen y licencia de las pistas antiguas (`retro-adventure`, `retroadrian`, `tension`, `vista`, `clinical`, `epilogue`) y de los sfx anteriores a A4.4 (`*_old_*`): no constan.
6. Si quedan clips Kokoro en `assets/audio/voice/` y qué licencia tienen las voces de Kokoro.
7. Qué imágenes salen de PixelLab o SpriteCook (abril de 2026), con qué plan y qué dicen sus términos sobre uso comercial.
8. Términos de la app de Gemini («Gem») usada para fondos como la azotea; y qué otros fondos se hicieron así.
9. Si Press Start 2P y DotGothic16 se recortaron (subconjuntos `caps` y `subset`) y si basta incluir las OFL con el aviso de copyright (el nombre reservado puede obligar a renombrar el derivado).
10. Licencias de todo el árbol transitivo de npm (WalletConnect/Reown, viem, qrcode): solo se sabe lo declarado en `package.json`.
