# Triage: áreas de acierto (28-nov-2026)

Encargo (Adrián, jugando en iPhone en vertical): «Las áreas son tan grandes que pinches donde pinches aciertas. Que no
se pase, pero que aumente un poco la dificultad». Captura: estación SAMPLE en `outside` con un recorte de la esquina del
porche; antes, en SAMPLE valía tocar en CUALQUIER punto del hotspot del que salía el recorte, no donde está el trozo.

## Cómo se mide

`node scripts/funtico/triage-area-report.mjs` (Node puro, determinista con `src/funtico/triage/rng.js`). Para el
«antes»: `--catalog <catalog.json de main> --triage <triage.js de main>`.

- Ventana = alto completo del mundo × ancho visible del layout de `TriageScene` (copia de `layout`/`fitScene`, sin
  insets). Ventana: vertical 390×844 → 28.7 % del ancho del mundo (0.366 px CSS/px mundo); horizontal 844×390 → 48.5 % (0.328).
- Acierto al azar: 1.000 toques uniformes en la ventana, con la ventana colocada al azar entre las posiciones que
  contienen el centro de la caja. En SAMPLE, media sobre 40 recortes por objetivo; además la **cota** del peor recorte
  (parte de la caja que cabe en la ventana / área de la ventana, sin ruido): es lo que comprueban los tests.
- Conversión pantalla → % del mundo revisada en `TriageScene.screenToWorld`: sin desfase; un arrastre (≥ 10 px CSS)
  no cuenta como toque y el toque se toma en el punto donde se apoyó el dedo (`onUp` usa `x0,y0`).
- Cliente (`TriageModel.tapWorld`), puntuación (`scoreRun`) y validador del servidor (`validateTaps`) usan la MISMA
  caja: `st.bounds` de la estación, con `inBounds` sin margen.

## Decisiones

1. **SAMPLE alrededor del recorte** (`sampleHitBox` en `src/funtico/triage/triage.js`, compartido con el save-server):
   la caja de acierto es el cuadrado del recorte ampliado ×1,5 alrededor de su centro (lado como mucho 400 px del
   mundo salvo que el recorte ya sea mayor; el recorte va de 128 a 384), limitada al rectángulo que envuelve objetivo
   y recorte. Contiene siempre el recorte entero (y su centro). Se calcula de forma determinista desde el recorte,
   viaja en `st.bounds` de la estación y `inBounds`, `scoreRun`, `validateTaps` y el destello de acierto/revelado
   (`flashBounds`, `revealPan`) la usan sin cambios. Consumo del rng idéntico: las carreras eligen los mismos
   objetivos y recortes que antes para el mismo catálogo.
2. **SYMPTOM = bounds del objetivo, con tope**: el generador (`scripts/funtico/build-triage-catalog.mjs`) escribe en
   `bounds` la caja ya ajustada y guarda la del hotspot en `hotspotBounds` (informativo). Tabla `TRIM` explícita:

   | objetivo | hotspot | caja | parte reconocible |
   |---|---|---|---|
   | lobby:hs_monitor_desk | 33×42 | 18×30 | el grupo de monitores del centro |
   | lobby:hs_stairs_up | 19,7×33,5 | 14×30 | el tramo de arriba con la barandilla |
   | rooftop:hs_antenna_array | 9,7×59,5 | 9,7×35 | la cabeza de la antena y el arranque del mástil |
   | rooftop:hs_satellite_dish | 16×62 | 14×40 | el plato |
   | rooftop:hs_weather_vane | 13×55,5 | 12×36 | la ₿, la flecha y la rosa de los vientos |

   El cubo de dificultad (`bucket`) se sigue calculando con el hotspot original: la mezcla de cubos de cada carrera no
   cambia.
3. **Excluidos** (tabla `EXCLUDE`): `outside:hs_sunset_sky`, `rooftop:hs_night_sky` (degradado de cielo: el recorte es
   igual en cualquier punto) y `lobby:hs_floor_tiles` (baldosas iguales a lo ancho de toda la escena). Quedan 32
   objetivos y cada escena sigue con ≥ 2 por cubo.
4. **Mínimo táctil**: ninguna caja (SYMPTOM ni SAMPLE) mide menos de `HIT.minPx` = 144 px del mundo por lado; se
   amplía centrada sin salir del mundo (`ensureMinBox`). 44 px CSS = 120 px del mundo en 390×844 y 134 en 844×390
   (142 con la franja del indicador de inicio del iPhone en horizontal): 144 cubre los dos. Esto hace algo MÁS fáciles
   los objetivos diminutos (farol, teclado, felpudo, camino…): antes 13 cajas quedaban por debajo de 44 px CSS.
5. Sin cambios en puntuación, tiempos, penalizaciones ni en el tamaño del recorte. El catálogo tiene hash nuevo: el
   save-server (copia sincronizada con `sync-triage-server.mjs`) rechaza con 409 `catalog_mismatch` las carreras del
   catálogo viejo (test existente en `tests/funtico-triage-server.test.mjs`).

## Tests

`tests/funtico-triage-catalog.test.mjs` (en `npm run test:funtico`): SYMPTOM ≤ 1/5 al azar en vertical; en 200
semillas cada SAMPLE ≤ 1/7, recorte entero dentro del mundo, caja que contiene el recorte (y su centro); ninguna caja
< 44 px CSS en 390×844 ni en 844×390; excluidos fuera; ≥ 30 objetivos. `tests/funtico-triage.test.mjs`: golden
actualizado (catálogo nuevo) con las cajas de acierto de la semilla `golden-f1.1`.

## Tablas

### Antes (main 2ae8cf9)

| objetivo | cubo | caja SYMPTOM w×h (%) | % mundo | SYMPTOM azar V / H (%) | caja SAMPLE % mundo (media) | SAMPLE azar V media / cota peor recorte / H media (%) | lado mín. px CSS |
|---|---|---|---|---|---|---|---|
| outside:hs_front_door | hard | 5×26.2 | 1.3 | 4.3 / 3.7 | 1.3 | 3.8 / 4.6 / 2.5 | 61 |
| outside:hs_porch_light | hard | 3×8 | 0.2 | 1.1 / 0.9 | 0.2 | 0.7 / 0.8 / 0.3 | 30 |
| outside:hs_main_window | hard | 2.9×21 | 0.6 | 2.5 / 1.3 | 0.6 | 1.8 / 2.1 / 1.3 | 35 |
| outside:hs_left_window | hard | 2.6×18.3 | 0.5 | 1.7 / 0.5 | 0.5 | 1.6 / 1.7 / 0.4 | 32 |
| outside:hs_chimney | hard | 5.3×33.9 | 1.8 | 5.7 / 2.8 | 1.8 | 5.4 / 6.3 / 4.0 | 65 |
| outside:hs_mailbox | hard | 3.7×11.3 | 0.4 | 1.5 / 1.5 | 0.4 | 1.5 / 1.5 / 1.2 | 43 |
| outside:hs_bushes | medium | 11.1×23.5 | 2.6 | 7.4 / 5.3 | 2.6 | 7.6 / 9.1 / 5.2 | 89 |
| outside:hs_doormat | hard | 7.7×5.3 | 0.4 | 1.6 / 1.3 | 0.4 | 0.7 / 1.4 / 1.0 | 20 |
| outside:hs_path | hard | 9.5×5 | 0.5 | 1.6 / 0.6 | 0.5 | 2.3 / 1.7 / 0.8 | 19 |
| outside:hs_power_pole | medium | 3×60 | 1.8 | 5.4 / 4.4 | 1.8 | 5.5 / 6.3 / 3.9 | 37 |
| outside:hs_trees | easy | 8.2×55 | 4.5 | 11.4 / 7.5 | 4.5 | 12.4 / 15.7 / 8.3 | 100 |
| outside:hs_roof | hard | 10×7.6 | 0.8 | 2.7 / 1.3 | 0.8 | 2.9 / 2.6 / 1.2 | 29 |
| outside:hs_carport | easy | 15×30 | 4.5 | 11.8 / 7.2 | 4.5 | 13.2 / 15.7 / 8.4 | 113 |
| outside:hs_keypad | hard | 1.9×9 | 0.2 | 0.4 / 0.4 | 0.2 | 0.6 / 0.6 / 0.2 | 23 |
| outside:hs_sunset_sky | easy | 30×10 | 3.0 | 7.6 / 5.4 | 3.0 | 8.9 / 10.0 / 3.4 | 38 |
| outside:hs_fence | medium | 5×30 | 1.5 | 3.4 / 1.9 | 1.5 | 3.3 / 5.2 / 2.3 | 61 |
| outside:hs_upper_windows | medium | 18×20 | 3.6 | 11.8 / 6.2 | 3.6 | 9.2 / 12.6 / 6.0 | 76 |
| lobby:hs_stairs_up | easy | 19.7×33.5 | 6.6 | 22.4 / 12.7 | 6.6 | 19.7 / 23.0 / 11.8 | 127 |
| lobby:hs_plant | hard | 5×20 | 1.0 | 3.3 / 2.1 | 1.0 | 3.6 / 3.5 / 2.2 | 61 |
| lobby:hs_frontdoor | easy | 6.2×68.2 | 4.2 | 12.7 / 8.2 | 4.2 | 14.2 / 14.7 / 8.1 | 76 |
| lobby:hs_coat | medium | 4.8×36.1 | 1.7 | 4.9 / 3.6 | 1.7 | 4.6 / 6.0 / 3.8 | 58 |
| lobby:hs_monitor_desk | easy | 33×42 | 13.9 | 35.6 / 21.9 | 13.9 | 37.4 / 42.0 / 22.4 | 159 |
| lobby:hs_ceiling_light | medium | 6×15 | 0.9 | 3.0 / 2.2 | 0.9 | 2.9 / 3.1 / 1.6 | 57 |
| lobby:hs_floor_tiles | easy | 75×10 | 7.5 | 10.7 / 8.9 | 7.5 | 9.1 / 10.0 / 7.9 | 38 |
| lobby:hs_poster | hard | 4.3×20.5 | 0.9 | 3.0 / 2.3 | 0.9 | 2.7 / 3.1 / 1.6 | 52 |
| rooftop:hs_satellite_dish | easy | 16×62 | 9.9 | 29.2 / 18.4 | 9.9 | 29.4 / 34.6 / 17.8 | 195 |
| rooftop:hs_antenna_array | easy | 9.7×59.5 | 5.8 | 17.4 / 10.9 | 5.8 | 18.8 / 20.1 / 9.9 | 118 |
| rooftop:hs_night_sky | medium | 21×22 | 4.6 | 13.0 / 9.8 | 4.6 | 14.0 / 16.1 / 8.8 | 83 |
| rooftop:hs_weather_vane | medium | 13×55.5 | 7.2 | 21.7 / 14.0 | 7.2 | 20.5 / 25.2 / 13.8 | 158 |
| rooftop:hs_basement_light | hard | 3.8×7.5 | 0.3 | 0.7 / 0.6 | 0.3 | 1.2 / 1.0 / 1.1 | 28 |
| rooftop:hs_city_skyline | hard | 17.5×14 | 2.5 | 6.0 / 4.2 | 2.5 | 5.9 / 8.5 / 4.3 | 53 |
| rooftop:hs_roof_access_panel | medium | 19×17 | 3.2 | 8.5 / 5.9 | 3.2 | 11.2 / 11.3 / 6.0 | 64 |
| rooftop:hs_parapet | medium | 21.5×8.5 | 1.8 | 5.5 / 4.2 | 1.8 | 5.0 / 6.4 / 3.3 | 32 |
| rooftop:hs_roof_door | easy | 6.5×58 | 3.8 | 11.9 / 7.9 | 3.8 | 10.5 / 13.1 / 7.0 | 79 |
| rooftop:hs_lobbyhatch | medium | 19.5×15 | 2.9 | 9.4 / 5.6 | 2.9 | 8.8 / 10.2 / 6.4 | 57 |

- 35 objetivos; caja > 10 % del mundo: 1
- SAMPLE > 1/7 de acierto al azar en vertical: media por objetivo 5, cota del peor recorte 9; media global 8.6 %, peor objetivo (media) 37.4 %, cota del peor recorte 42.0 %
- SYMPTOM > 1/7 al azar (vertical): 5; > 1/5: 4; media 8.6 %, máximo 35.6 % (cota 42.0 %)
- cajas con algún lado < 44 px CSS (en el layout más pequeño de los dos): 13

### Después

| objetivo | cubo | caja SYMPTOM w×h (%) | % mundo | SYMPTOM azar V / H (%) | caja SAMPLE % mundo (media) | SAMPLE azar V media / cota peor recorte / H media (%) | lado mín. px CSS |
|---|---|---|---|---|---|---|---|
| outside:hs_front_door | hard | 5×26.2 | 1.3 | 4.3 / 3.7 | 1.1 | 3.6 / 4.2 / 2.3 | 61 |
| outside:hs_porch_light | hard | 3.9×12.5 | 0.5 | 1.9 / 1.8 | 0.5 | 1.7 / 1.7 / 1.0 | 47 |
| outside:hs_main_window | hard | 3.9×21 | 0.8 | 2.9 / 1.9 | 0.7 | 2.2 / 2.5 / 1.3 | 47 |
| outside:hs_left_window | hard | 3.9×18.3 | 0.7 | 2.5 / 1.6 | 0.7 | 2.4 / 2.5 / 1.5 | 47 |
| outside:hs_chimney | hard | 5.3×33.9 | 1.8 | 5.7 / 2.8 | 1.3 | 4.3 / 4.7 / 2.7 | 65 |
| outside:hs_mailbox | hard | 3.9×12.5 | 0.5 | 1.5 / 1.7 | 0.5 | 1.7 / 1.7 / 1.0 | 47 |
| outside:hs_bushes | medium | 11.1×23.5 | 2.6 | 7.4 / 5.3 | 2.3 | 7.7 / 8.8 / 4.5 | 89 |
| outside:hs_doormat | hard | 7.7×12.5 | 1.0 | 3.3 / 2.3 | 0.7 | 2.3 / 2.5 / 1.4 | 47 |
| outside:hs_path | hard | 9.5×12.5 | 1.2 | 3.8 / 2.3 | 0.7 | 2.2 / 2.5 / 1.3 | 47 |
| outside:hs_power_pole | medium | 3.9×60 | 2.3 | 7.2 / 5.3 | 0.7 | 2.4 / 2.5 / 1.5 | 47 |
| outside:hs_trees | easy | 8.2×55 | 4.5 | 11.4 / 7.5 | 2.8 | 7.6 / 9.9 / 4.4 | 100 |
| outside:hs_roof | hard | 10×12.5 | 1.3 | 4.6 / 1.9 | 0.7 | 2.4 / 2.5 / 1.4 | 47 |
| outside:hs_carport | easy | 15×30 | 4.5 | 11.8 / 7.2 | 3.2 | 10.5 / 11.3 / 6.4 | 113 |
| outside:hs_keypad | hard | 3.9×12.5 | 0.5 | 1.7 / 0.6 | 0.5 | 1.6 / 1.7 / 1.0 | 47 |
| outside:hs_fence | medium | 5×30 | 1.5 | 3.4 / 1.9 | 1.2 | 3.0 / 4.2 / 1.8 | 61 |
| outside:hs_upper_windows | medium | 18×20 | 3.6 | 11.8 / 6.2 | 1.8 | 6.0 / 6.5 / 3.6 | 76 |
| lobby:hs_stairs_up | easy | 14×30 | 4.2 | 15.5 / 8.3 | 3.2 | 10.2 / 11.3 / 6.5 | 113 |
| lobby:hs_plant | hard | 5×20 | 1.0 | 3.3 / 2.1 | 1.0 | 3.4 / 3.5 / 2.1 | 61 |
| lobby:hs_frontdoor | easy | 6.2×68.2 | 4.2 | 12.7 / 8.2 | 1.8 | 5.8 / 6.5 / 3.2 | 76 |
| lobby:hs_coat | medium | 4.8×36.1 | 1.7 | 4.9 / 3.6 | 1.1 | 3.6 / 3.9 / 2.2 | 58 |
| lobby:hs_monitor_desk | easy | 18×30 | 5.4 | 18.6 / 8.9 | 3.2 | 10.5 / 11.3 / 6.1 | 113 |
| lobby:hs_ceiling_light | medium | 6×15 | 0.9 | 3.0 / 2.2 | 0.9 | 3.0 / 3.1 / 1.8 | 57 |
| lobby:hs_poster | hard | 4.3×20.5 | 0.9 | 3.0 / 2.3 | 0.8 | 2.6 / 3.1 / 1.6 | 52 |
| rooftop:hs_satellite_dish | easy | 14×40 | 5.6 | 18.2 / 11.2 | 3.7 | 11.7 / 13.1 / 7.5 | 129 |
| rooftop:hs_antenna_array | easy | 9.7×35 | 3.4 | 10.4 / 5.7 | 3.3 | 10.7 / 11.7 / 6.4 | 118 |
| rooftop:hs_weather_vane | medium | 12×36 | 4.3 | 13.0 / 8.7 | 3.7 | 11.9 / 13.1 / 7.3 | 129 |
| rooftop:hs_basement_light | hard | 3.9×12.5 | 0.5 | 1.3 / 1.3 | 0.5 | 1.6 / 1.7 / 0.9 | 47 |
| rooftop:hs_city_skyline | hard | 17.5×14 | 2.5 | 6.0 / 4.2 | 0.9 | 2.7 / 3.2 / 1.7 | 53 |
| rooftop:hs_roof_access_panel | medium | 19×17 | 3.2 | 8.5 / 5.9 | 1.3 | 4.2 / 4.7 / 2.6 | 64 |
| rooftop:hs_parapet | medium | 21.5×12.5 | 2.7 | 7.4 / 5.3 | 0.7 | 2.4 / 2.5 / 1.5 | 47 |
| rooftop:hs_roof_door | easy | 6.5×58 | 3.8 | 11.9 / 7.9 | 2.0 | 6.1 / 7.1 / 3.5 | 79 |
| rooftop:hs_lobbyhatch | medium | 19.5×15 | 2.9 | 9.4 / 5.6 | 1.0 | 3.5 / 3.7 / 2.1 | 57 |

- 32 objetivos; caja > 10 % del mundo: 0
- SAMPLE > 1/7 de acierto al azar en vertical: media por objetivo 0, cota del peor recorte 0; media global 4.9 %, peor objetivo (media) 11.9 %, cota del peor recorte 13.1 %
- SYMPTOM > 1/7 al azar (vertical): 3; > 1/5: 0; media 7.3 %, máximo 18.6 % (cota 19.5 %)
- cajas con algún lado < 44 px CSS (en el layout más pequeño de los dos): 0
