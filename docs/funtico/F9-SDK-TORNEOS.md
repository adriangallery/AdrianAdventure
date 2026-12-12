# F9.1 — Qué soporta el SDK de Funtico para torneos, salas y bote

SDK vendorizado: `src/funtico/sdk/FunticoPhaserSDK.ts` (commit fijado 99b1e83, 19-nov-2026). Las rutas de abajo son del SDK; las líneas, de ese archivo.
Nota: `notas/funtico-portal/agents.md` no existe en el repo ni en `main`; no se ha podido leer. `docs/funtico/GUIDE.md` y `VERIFIER.md` no tratan torneos ni salas.

## Formato decidido (no negociable)
1. Semilla diaria común 00:00 UTC, derivada en servidor (HMAC del día con secreto); un intento por jugador y día; ranking diario.
2. Liga semanal lunes-domingo UTC = suma de las 5 mejores de 7 diarias, mínimo 5 jugadas.
3. Duelos 1v1 asíncronos con semilla propia, un intento cada uno; desempate: menos fallos, luego menos tiempo.
Bote, entradas y pagos: de Funtico.

## Necesidad → SDK → falta / pedir

| Necesidad | Qué hay en el SDK (ruta/método, línea) | Falta / pedir |
|---|---|---|
| Torneo con id propio y ranking | `GET /SpecialTournaments/all-tournaments` `GetTournaments` (3259); `GetTournamentDetailsLight` (3271); `GetTournamentLeaderboard` (3279); `JoinTournament` (3305); `EnterTournament` (3320); `GetPrizes` (3336); `GetTournamentsHistory` (3344) | Son torneos que crea Funtico en su portal; el SDK no tiene método para crear uno ni para que el juego fije su ventana. Pedir: crear un torneo/sala por día y por semana para nuestro juego (o API para hacerlo) |
| Salas con entrada y bote | `GetRooms(roomType)` (2782), `GetRoom` (2812), `GetTiers` (2762), `GetPrizePoolDistribution` (2841), `JoinRoom` (3046) → `StartRoomSP` (3100) → `end-room-sp` (3213, firmado con la clave privada). Tipos de sala `singleplayer`/`multiplayer`/`external` (1873) | Existe todo el circuito de una partida con bote. Falta confirmar que una sala singleplayer sirve como «un intento por jugador y día» (límite de intentos por sala) |
| Entrada / pago | `EntryFeeType` (37), `CanAfford` (2535), `GetBalance` (2481), vouchers (`GetVouchers` 2514, `useVoucher` en `JoinRoom`), `GetPrePaid` (2910) | Nada que hacer de nuestro lado; el cobro y el reparto son de Funtico |
| Ranking con id propio | `GetLeaderboard(eventId, sessionId)` (2968, `/Rooms/leaders`); `GetTournamentLeaderboard` (3279); `GetHallOfFame` global/mensual con filtro de modo (3550) | Ranking diario/semanal propio: solo vía una sala o torneo por periodo. No hay ranking «por semana = suma de 5 mejores»: lo calcula nuestro servidor, o Funtico si lo soporta |
| Semilla diaria / determinismo | Ninguna en salas ni torneos. Solo hay `Seed` en Community Goal (`StartGoalAttempt` 4551, campo 1411), elegida por Funtico por intento. `GetRoomSettings(eventId)` (2898) devuelve un bloque de ajustes definido por el juego | Nuestra semilla la pone nuestro servidor (HMAC del día), como ya hacemos con `POST /run/start` (`save-server/funtico-triage-runs.js`). Pedir: poder leer el día/semilla de la sala o, al menos, que la sala diaria cierre a las 00:00 UTC |
| Un intento por jugador y día | `StartGoalAttempt` limita intentos diarios (4551) pero es de Community Goal. En salas: no hay parámetro visible | Lo hace nuestro servidor (un registro por jugador y día) y se pide a Funtico que la sala lo respalde |
| Duelo 1v1 | Salas `external`: `JoinExternalMatch(eventId, matchId)` (3134) y `FinishRoomSession_Server(eventId, matchId, participants[])` (4901) — el servidor del juego informa de la puntuación de todos con el mismo `matchId`; se paga por puesto. Ghost matchmaking (4313-4465: `FindGhostOpponent`, `UploadGhostSnapshot`, `GetGhostLeaderboard`) | `external` sirve para duelos: un `matchId` por duelo, y cada uno juega su intento por separado. Falta: puntuación = un único entero (4901, `Score`); el desempate «menos fallos y luego menos tiempo» hay que codificarlo en ese entero. Ghost es otra cosa (rival grabado con atributos), no encaja con semilla propia |
| Reportar puntuación fiable | Cliente: `end-room-sp` cifrado y firmado con la clave privada (3190-3215). Servidor: `FinishRoomSession_Server` (4901, `is_suspected_cheater` fijo a false) | El servidor con la clave privada es quien debe enviar la puntuación; comprobamos la partida en servidor antes (como en `VERIFIER.md`) |
| Entrada vía relay | `save-server/funtico.js` (lista blanca, líneas ~84-100): solo Auth, User, HallOfFame, Campaign, Session, `complete-practice`. No hay ninguna ruta `/Rooms/*` ni `/SpecialTournaments/*` | Añadir rutas a la lista blanca, detrás del interruptor |

## Qué hay que pedir a Funtico (resumen)
Ver `notas/f9-que-pedir-a-funtico.md`: salas/torneos diario y semanal para nuestro juego; confirmar intento único por jugador y sala; ventana UTC; leer puntuación entera con desempate codificado; sala `external` para duelos.

## Cómo encaja nuestra parte (propuesta)
Todo detrás de un interruptor nuevo `FUNTICO_TORNEOS_ENABLED`, apagado por defecto (apagado: rutas 404, como `FUNTICO_ENABLED`). Encendido solo en staging hasta que Funtico confirme.
- **Semilla diaria**: `HMAC(secreto, "AAAA-MM-DD" UTC)`, nueva ruta local `GET /daily/seed` (mismo patrón que `/run/start`); el cliente nunca elige la semilla.
- **Intento único**: registro `(jugador, día)` en disco del save-server; el segundo intento responde 409.
- **Resultado diario**: se reutiliza el validador de partidas de F2.2; si la partida vale, el servidor envía la puntuación (`end-room-sp` de la sala del día o `complete-practice` mientras no haya sala).
- **Liga semanal**: tabla local de resultados por día; la suma de las 5 mejores de 7 se calcula en servidor (lunes-domingo UTC, mínimo 5 jugadas) y se publica como ranking propio.
- **Duelos**: `POST /duel/new` crea `matchId` + semilla propia (HMAC con el `matchId`); cada jugador un intento; al tener los dos, el servidor calcula el ganador (menos fallos, luego menos tiempo) y llama a `FinishRoomSession_Server` si Funtico habilita salas `external`.
- **Lista blanca**: añadir solo las rutas `GET /Rooms/get-rooms`, `/Rooms/leaders`, `/SpecialTournaments/all-tournaments` y las de unirse/terminar, cada una con validador, también detrás del interruptor.
- **Bote, entradas y pagos**: no se toca nada; son de Funtico.
