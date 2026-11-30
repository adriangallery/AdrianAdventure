# Draft reply to l3ice (30-Nov) — Adrián sends it

Hi l3ice,

Good question, and fair worry. Short answer: before today, yes, a bit. A regular player saw roughly a quarter of the
same targets again in their next run, and the three Chad rounds were always the same three. We've changed that:

- **Much bigger pool.** Triage now draws from 11 scenes of the game instead of 3: 101 targets (was 32), and 24 Chad
  rounds (was 3).
- **Everything picked by the run seed.** Each run takes 3 scenes, 6 targets, one of 2–3 different descriptions for
  each "find it" clue, and 3 of the 24 Chad rounds. The seed comes from our server (a secret-keyed hash of the run id),
  so nobody can choose or predict it.
- **Measured.** Over 50 seeds, two runs share on average 9.8 % of their targets (was 25.8 %) and 13.5 % of their Chad
  rounds (was 100 %). We have a test that fails if either goes above 25 %.
- **Score is checked by our server.** The client score is never trusted: the server rebuilds the run from the seed,
  replays every tap and recomputes the score. It now also rejects bot-like runs (inhuman reaction times repeated over
  several stations, or taps landing on the exact centre of targets again and again), and flags players who post
  repeated perfect runs so we can look at them before any prize.

So knowing the game helps the way it should (you get better at spotting things), but there is no fixed answer sheet
to memorise. Happy to walk you through the details or the logs if useful.

Adrián
