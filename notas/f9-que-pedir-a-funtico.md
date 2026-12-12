# AdrianAdventure x Funtico — tournaments: format and what we need

Hi team. We want to run competitive play in our Funtico build (Triage runs). The format is fixed on our side:

1. Daily run: one common seed per day (00:00 UTC), one attempt per player per day, daily ranking.
2. Weekly league (Monday-Sunday, UTC): sum of each player's best 5 of 7 daily scores, minimum 5 plays.
3. Async 1v1 duels: each player plays their own attempt on a seed made for the duel; tie-break: fewer mistakes, then less time.

Prize pool, entry fees and payouts stay entirely on your side. We only produce scores.

From the SDK (commit 99b1e83) we plan to use Rooms (get-rooms, join-room, start-room-sp, end-room-sp, leaders), SpecialTournaments, and external matches (JoinExternalMatch + FinishRoomSession_Server). What we need to confirm or have created:

- A daily room/tournament for our game ID, opening and closing at 00:00 UTC, and a weekly one (Mon 00:00 - Sun 24:00 UTC). Can you create them, or is there an API for it?
- A hard limit of one scored attempt per player per room, enforced by you.
- Scores are a single integer. We will encode our tie-break inside it; is that acceptable, or can the leaderboard take a secondary key?
- Is a weekly leaderboard that is the sum of a player's best 5 daily results possible on your side? If not, we compute it and send one final score per player to a weekly room.
- Duels: is an "external" room usable for async matches (each player finishes at a different time under the same matchId)? Is there an expiry for a match left open?
- Staging: can you enable these room types for our staging game ID so we can test end to end?

Thanks! Adrian
