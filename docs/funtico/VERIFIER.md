# ZEROadventure — Triage: events and server checks (for the Funtico Verifier)

This note describes what the ZEROadventure client sends about a **Triage** practice run and what our own server checks
before a result reaches Funtico. It covers formats and behaviour only.

## 1. Flow of a run (live mode)

1. The client asks our server to open a run: `POST /save-api/funtico/run/start` (same origin as the game), with the
   same `Authorization: Bearer <game token>` the SDK uses. The server answers with a `runId` and a `seed`.
2. The client builds the run from that seed (9 stations: find a detail in a scene, identify a symptom, answer a
   "relapse" question). Nothing of the run is shown before the run clock starts (`t = 0`).
3. During the run, every accepted tap is recorded locally and, in parallel, reported with `RecordEvent_Client`
   (section 2). Reporting never blocks the game: events are queued and handed to the SDK outside the tap handler.
4. At the end the client calls `CompletePractice` with `RunId = runId` and `GameEvents` (section 3). Our relay
   validates the run, recomputes the score and forwards `{ Score, RunId, GameEvents }` to Funtico, signed with the
   game key. The score sent by the client is ignored.

## 2. `RecordEvent_Client` events (format version 1)

One compact JSON object per string, in order:

| Event | Shape | Notes |
|---|---|---|
| run start | `{"ev":"start","v":1,"run":"<runId>","cat":"<catalog id>","n":9,"dur":180000}` | `dur` = run length in ms |
| tap | `{"t":<ms>,"est":<station>,"obj":"<target id>","x":<num>,"y":<num>,"ok":1\|0}` | see below |
| run end | `{"ev":"end","t":<ms>,"score":<int>,"hits":<int>,"misses":<int>,"done":1\|0}` | `done` = all stations closed |

Tap fields:
- `t`: integer milliseconds since the run clock started (`t = 0`), strictly increasing.
- `est`: station index (0-based). `obj`: id of the station's target.
- `x`, `y`: tap position as a percentage (0–100, two decimals) of the scene image. For "relapse" stations
  (multiple choice) `x` is the chosen option index and `y` is `0`.
- `ok`: `1` if the client counted it as correct, `0` if not. Informative only: the server recomputes it.

Taps the server would reject anyway (too soon after the previous tap or after the station opened) are not recorded
by the client.

## 3. `GameEvents` of `CompletePractice`

An array of strings. The first one is a header; then one string per tap, in order:

```json
["{\"triage\":2,\"catalog\":\"2:3bddda139d78\"}",
 "{\"t\":1840,\"est\":0,\"obj\":\"<target id>\",\"x\":41.27,\"y\":63.5}",
 "..."]
```

- Header: exactly the keys `triage` (format version, `2` since 30-Nov; runs of version `1` are rejected) and `catalog` (content version the run was built with).
- Taps: exactly the keys `t`, `est`, `obj`, `x`, `y` (same meaning as in section 2; no `ok`). Any other key, a
  missing header or too many taps makes the server reject the submission.
- `RunId` must be the `runId` returned by `run/start`.

## 4. What our server checks (high level)

Before forwarding a result, the relay:

- **Session ownership and single use:** the run must have been opened by the same player (identified through
  Funtico from the request token) and is closed on its first verdict, accepted or not. Resubmissions, other players'
  runs and unknown runs are rejected.
- **Run window:** the result must arrive within the run's time window; late submissions are rejected.
- **Content version:** the header must match the content version the run was opened with.
- **Timing:** tap times must be increasing, within the run length, not ahead of the real time elapsed on the server
  since the run was opened, and compatible with human reaction times.
- **Order and targets:** taps must follow the station order and name the right target; a station only counts as
  solved if the tap falls inside the target area of that run (recomputed on the server from its own copy of the run).
- **Score:** recomputed on the server from the taps with the same rules as the client. That score is the one sent to
  Funtico.
- **Review flags:** runs with suspicious patterns are flagged in our logs for manual review; flags do not reject a run.

Rejections answer with a stable error code (for example `run_closed`, `run_expired`, `bad_events`,
`hit_out_of_bounds`, `taps_too_fast`, `bot_fast_reaction`, `bot_center_taps`) and never reach Funtico.

## 5. Practice (simulated) mode

With `?mock=1`, or without a Funtico token, the game runs fully offline: local seed, results and events kept in
memory and local storage, and no request to Funtico or to our relay.

## 6. Anti-memorisation and anti-bot checks (format version 2, 30-Nov)

**Selection by seed.** The run seed is HMAC(server secret, runId), so neither the client nor the player can pick it.
From that seed, client and server build the same run (same code, same content, same content hash):

- 3 scenes out of a pool of 11, then 2 targets per scene (one easy/medium/hard mix: each difficulty appears exactly
  twice per run, one "find the crop" and one "find the description" per difficulty).
- Each "find the description" station shows one of 2–3 phrasings of that target (chosen by the seed).
- 3 RELAPSE rounds out of 96, with the four answers shuffled.

Content size: 228 targets (49 easy, 63 medium, 116 hard) over 11 scenes, 96 RELAPSE rounds, 524 phrasings.

**Measured overlap** (`scripts/funtico/triage-overlap.mjs`, 50 seeds, mean over all 1,225 pairs of runs; a test
fails above 25 %):

| | before (v1) | now (v2) |
|---|---|---|
| targets shared between two runs | 25.8 % | 3.4 % (9.8 % before the 228-target pool) |
| RELAPSE rounds shared between two runs | 100 % | 3.0 % (13.5 % before the 96-round pool) |

**Frequent players in 5-player rooms** (`scripts/funtico/triage-room-variety.mjs`: 1,000 players, 20 rooms in a row, one
seed per room; share of room 21 the player has already seen, where another phrasing or crop of a target counts as seen).
The limit is 50 % for each family:

| | before | now |
|---|---|---|
| RELAPSE rounds already seen | 93.0 % | 46.1 % |
| scene targets already seen | 74.6 % | 47.6 % |

**Server-side replay checks.** On top of section 4, the server replays the taps against its own copy of the run and
rejects (HTTP 422, logged with the code and the tap index):

- `bot_fast_reaction`: the first tap of a station arrives less than 250 ms after the station opened in 3 or more
  stations. The screen needs ~280 ms to show a new station, so such a tap lands before the card can even be read: no
  human reads and searches like that three times. One or two such taps can be a finger that was already on its way and
  are accepted. (Section 4 already rejects any single tap faster than its minimum reaction time; this check stays as a
  second line in case that rule is ever relaxed.)
- `bot_center_taps`: 3 or more hits (or most hits, with at least 2) land on the exact centre of the hit box or of the
  shown crop (within 0.01 % of the scene, the client's rounding). A human lands there about once in 10,000 taps, so a
  single one is accepted.

**Fast but human runs** are not rejected either: when the first tap of 3 or more stations arrives between 250 and
450 ms after the station opened (a quick player who already knows the scene can get there), the run is accepted and
its verdict carries the flag `fast_reaction`.

**Repeated perfect runs** are not rejected: the verdict of a perfect run carries `perfectRuns` (the player's count)
and, from the second one on, the flag `repeat_perfect`, for manual review together with the other review flags.


## 7. Rooms (5 players, single player; switched off by default)

Behind `FUNTICO_ROOMS_ENABLED` on our server. Off: every `/Rooms/*` call through the relay answers 404, as before.

- **What we accept:** single-player rooms (`roomType` 0) of exactly 5 seats, no password, free or with a currency
  entry. The relay reads the room before forwarding `join-room`, so any other room is refused before it can charge.
- **Same run for everyone:** the seed is HMAC(server secret, room label + `EventId`). All players of a room get the same
  stations in the same order, each in their own language; practice, daily and duel runs use other seed spaces.
- **The seed is only given after entry:** the relay must have seen Funtico accept the entry of that player (identified
  from the token): `join-room` returning a session, or `start-room-sp` for the quote it saw. Otherwise: 403
  `room_not_joined`.
- **One attempt per player and room.** Reloading resumes the same attempt on the same clock. A player who already played
  a room cannot join it again (refused before `join-room`).
- **Result:** `end-room-sp` goes through the same replay and anti-bot checks as Practice (sections 4 and 6). The relay
  sends the server's score and the token's `UserId`; `GameEvents` carries only the content-version header, because the
  taps name the targets and other players of the room may not have played yet. The taps stay in our log.
- **Retries:** the validated score is stored before sending. If Funtico does not answer, the player can retry later with
  that same score. A retry first checks `get-history`, and nothing is sent again once Funtico has the score.
- **Damaged files:** an entry, attempt or quote we cannot read is never taken as "not there": the call answers 503 and
  nothing is charged. A damaged result is rebuilt from the verdict in our log; without a clear verdict the room answers
  503 `room_result_corrupt` and the run is neither replayed nor played again.
- **Refused entries:** if Funtico refuses `join-room` for a paid room (full, no balance), the relay checks `pre-paid`
  before passing that answer on. If the entry is already paid, it answers `room_paid_no_session` instead.
- **Content updates:** do not deploy a new content version while rooms are open. If it happens, new entries to rooms
  already being played are refused (`room_catalog_changed`); a paid player with an unfinished attempt gets a new one.

## 8. Community goal (stories unlocked and clues found; switched off by default)

Behind `FUNTICO_COMMUNITY_ENABLED` + `FUNTICO_COMMUNITY_CHAIN` on our server (and `VITE_FUNTICO_COMMUNITY` in the build).
Off: `/community/*` answers 404 and the client makes no call.

- **The browser never submits a contribution to Funtico.** `/CommunityGoal/*` is not on the relay's allow list. The
  client only calls our `POST /community/contribute` with `{ "chapter": 1..5, "clues": <int> }`; our server starts the
  attempt, computes the figure, signs it with the game key and completes it, with the player's token.
- **Figure:** `1 + min(clues, notes in that chapter's journal)`. Caps: chapter 1: 9, 2: 12, 3: 10, 4: 16, 5: 6 (so a case
  adds 7 to 17, and one player at most 58 to a chain).

**What our server checks**

- The player is the owner of the token (asked to Funtico).
- Funtico's own `GET /Campaign/levels` says the level of that chapter is **Completed** for that player.
- One contribution per player and chapter for the whole chain, kept on our server; a repeat answers the first result. An
  interrupted send is repeated with the same attempt and the same figure, so it cannot count twice.
- An attempt Funtico rejects for a reason we do not know (4xx with an `Error`) is dropped after 3 rejections, so it cannot
  block the player for good. Network failures, 5xx, 401, 403, 408, 425, 429 and answers without an `Error` are not
  rejections: the attempt is kept, whatever its age, because it may already have counted.
- Dropping an attempt does not free the player while it is still live at Funtico: `attempt/start` hands back the same
  attempt until its `ExpiresAt`. Until then the player keeps getting 502 (for every chapter) and nothing is counted; after
  that, the next send starts a new attempt and counts once.
- A goal is open (otherwise nothing is started), and the chain is `Sum` with `MinAttemptSeconds` 0.

**What it cannot check**

- **The number of clues.** Journal notes are written by the game in the browser and there is no server-side record of
  them; we only cap the declared number per chapter. A modified client can claim every note of a case it completed.
- "Completed" is as strong as the Campaign result itself: Funtico decides it from the metrics the client sends
  (section 4 of the Campaign calls; our relay checks their shape, not the play) and from the level's minimum duration.
- One person with several Funtico accounts counts once per account.
- The record of who already contributed lives in our server's data volume: losing it would allow one repeat per case.

## 9. Gated cases (cases 3-5, kept on our server; switched off by default)

Behind `FUNTICO_CASES_ENABLED` + `FUNTICO_CASES_ITEM` (GameItemId) + `FUNTICO_CASES_ITEM_COUNT` on our server, and
`VITE_FUNTICO_CASES` (with `VITE_FUNTICO_GATES*`) in the build. The item and the count must match
`VITE_FUNTICO_GATES_ITEM` and `VITE_FUNTICO_GATES_ITEM_COUNT`. Off, or half configured: `/cases*` answers 404. With the
client switch off the client makes no call.

- `GET /cases` answers `{ "open": [3], "needs": [4] }` for the owner of the token (asked to Funtico, never read from the
  body). `POST /cases/needs` records that a case is gated; it never closes an open one.
- `POST /cases/open` with `"by": "items"`: our server reads `GET /Inventory` with the player's token and checks the item
  and the count itself. Nothing is spent. Once open, a case stays open and repeating the call gives the same answer.
- A case that was opened with no recorded origin (before this ledger existed, or because it had a saved game) is uploaded
  with `"by": "items"`; if our server rejects it, the case stays open on that device only.
- `"by": "purchase"` answers 409 `purchase_unavailable` and opens nothing: there is no purchase check yet (we need to know
  how Funtico charges and how a purchase can be looked up). It plugs in as `verifyPurchase` in `createFunticoRelay`.
  Its contract: `true` = that player bought that case; `false` = it is certain that there is no purchase (409
  `purchase_not_found`; the client may then ask for a turn to charge, see below). In any doubt, including a lookup that may lag
  behind a recent purchase, it must throw. A throw or any other value answers 502 and opens nothing; no answer within
  2.5 s, 504 `purchase_timeout`. Those 2.5 s start when the request arrives: they include finding out who the player is and
  waiting for that player's previous request.
- **One charge at a time.** Two devices of one player could both be told "not bought" and both charge, so the client only
  charges while it holds a turn given by our server, one per player and case:
  - `POST /cases/reserve` `{ chapter, id }` (`id` is made by the client and saved before asking) runs `verifyPurchase` and
    answers 200 with `{ open, needs }` plus: nothing else if the case is (or turns out to be) open; `turn` and
    `seconds` (120) if granted; `busy` (seconds left) if another `id` holds it. Only `turn` allows a charge. The same
    `id` can ask again at any time: it renews its own turn. Any error, or an unreadable record: no turn, no charge.
  - `POST /cases/release` `{ chapter, turn }` frees it. The client sends it only when it is certain that nothing was
    charged. Every grant has a new `turn`, so a late release cannot free a later grant. Opening the case also frees it.
  - A charge with no clear answer is not released. When its 120 s are over the turn is **not** simply given away:
    `verifyPurchase` runs again, with `doubt: { since }` (when that turn was granted, in ms), and only a certain `false`
    grants it to another device. With `doubt`, `false` also states that the earlier charge will not show up later; if
    Funtico cannot tell yet, throw.
  - `doubt.since` is a hint, not a boundary: it comes from our server's clock (which may have been moved), renewing a turn
    replaces it, and the charge itself may carry Funtico's own time. Do not answer `false` just because a purchase is dated
    before `since`: look for any purchase of that case by that player.
  - The client does not send the charge if its turn could run out before the charge times out (15 s), e.g. after sleep.
  - Several save-server processes on the same machine may share the data volume (two containers overlap during a deploy).
    Every read-decide-write of a player's record happens under an exclusive lock file, never held while waiting for
    Funtico; after `verifyPurchase` answers, the record is read again, and if the turn changed meanwhile the answer is
    `busy`. If the lock cannot be taken within 0.4 s: 500, no turn, no charge. A lock left by a dead process is
    removed after 10 s; a process that lost its lock does not write. A turn is never granted later than 2.9 s after the
    request arrived (504): the client is no longer waiting for it.
  - If the recorded turn is damaged, `verifyPurchase` runs with `doubt: { since: 0 }` (time unknown): `true` opens the case,
    `false` does not grant a turn yet: the damaged turn is replaced by one that belongs to nobody and lasts 120 s (`busy`).
    When it is over, `verifyPurchase` runs again, still with `since: 0`, and a certain `false` grants a turn. The entry as it
    was is kept in `was`, only for a person to look at.
  - Today's Funtico SDK has no in-app purchase and so no idempotent purchase id (`idempotencyKey` exists only for joining
    rooms). If one is added, the shop must send the purchase id we already keep and repeat, as a second barrier.
- **What it cannot check:** the `needs` mark comes from the browser. A modified client can leave it out, as it can already
  edit its local copy; the gate itself is still drawn and enforced by the client.
