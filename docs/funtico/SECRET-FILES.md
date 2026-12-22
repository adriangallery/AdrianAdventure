# Secret Files (F12.10)

Casos extra para quien tenga ítems en la mochila de Funtico. Fuera de la historia: ni la cambian, ni la cuentan, ni dan
estrellas. Solo en el build Funtico y APAGADOS por defecto.

## Archivo 001 — «The 3 A.M. Beep» (3–5 min)

**Dónde:** la sala de arriba (`upstairs`), con su arte y sus sonidos de siempre. Sin voces: subtítulos.
**Idea:** algo pita cada treinta segundos y Dex quiere echarse una siesta. El pitido es el único de la casa que hace bien
su trabajo.

| Paso | Qué hace el jugador | Qué pasa |
|---|---|---|
| Inicio | — | *«I had one plan tonight: a nap. Then something beeped.»* |
| 1. Oír | USE los ventiladores del equipo de minería | Se callan. El pitido sale de las cajas |
| 2. Ver | USE la lámpara y OPEN las cajas (a oscuras no se ve) | Un detector de humo envuelto en plástico de burbujas: «BATTERY LOW» |
| 3. Callarlo | PICK el ratón «inalámbrico» del suelo (con cable) y usarlo en las cajas | Con pila nueva, el detector habla: *«THANK YOU. SMOKE DETECTED.»* |
| Cierre | USE el equipo otra vez | Sin ventiladores se estaba tostando. Vuelven, el humo se va y caso cerrado: *«The beep was right. I was the noise.»* |

**Giro:** al apagar el ruido para oír la alarma, Dex provoca el humo del que avisa. Es justo: el detector lo dice y el equipo
echa humo en cuanto se mira.

**Pistas:** el diario trae los objetivos del caso y Anon, sus tres niveles por paso (sin pistas de pago).

### Lo que no toca (para no destripar)

Nada de Adrian, la clínica ni quién es Dex. Fuera quedan el cajón, la bandeja, la lata y la caja de Alpha Packs (piezas de los puzles del
caso 2); de la butaca, la pizza y la escotilla solo hay chistes, sin decir para qué sirven en la historia.

### Textos

Los guiones están en `src/funtico/secret/beep.json` (en inglés, con los opcodes del juego) y las tres lenguas en
`src/funtico/i18n/locales/*.json`, claves `sf.*`. Las unitarias exigen que cada frase del guion tenga las tres.

## Reglas

- Se abre con N ítems en la mochila **ahora**: se consulta y no se gasta. Sin ellos la tarjeta sale cerrada y dice qué falta.
- Si la mochila no contesta, no se abre; tocar la tarjeta reintenta.
- Partida y terminado en claves propias (`…_secret_beep_save`, `…_secret_beep`). No hay intento en el servidor, ni métricas de
  Campaign, ni estrellas, ni se tocan las claves `…_ch<N>_*` y `…_progress`.

## Encenderlo

`VITE_FUNTICO_SECRETS=1`, `VITE_FUNTICO_SECRETS_ITEM` (GameItemId) y `VITE_FUNTICO_SECRETS_ITEM_COUNT` al compilar, y
`FUNTICO_ITEMS_ENABLED` en el relay, que es quien lee la mochila. Si falta algo, sigue apagado y avisa en la consola.
Pruebas en simulado: `?mock=1&qa=1&secrets=1&secretItems=1&floppies=N`.
