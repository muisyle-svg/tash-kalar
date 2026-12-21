# Solver (`assets/solver.js`)

How the search works. Game rules it follows: docs/rules.md. Rating and the best move search: docs/bestmove.md.

`assets/solver.js` — the search (Worker + Node module). Board index = (x−1)+9(y−1), values ±rank (you +, opponent −).
DFS over every action (place, summon, discard), flare (any time, criteria checked when invoked), warp, thaw, and every choice inside each card effect (effects are step objects on a stack `q`, handlers in `E` (normal), `W` (warp), `F` (frozen), `H` (shared)). 64-bit hashed transposition table.
Pass 1 limits placements/last moves to squares that complete hand patterns or matter for the task (30% of the budget), pass 2 searches everything; "not possible" only when pass 2 finished.
Checked against every real turn of all full-data games (each task claimed and being summoned must come out possible). Etherweave review 2026-12-09 (Alex asked): every card's warp/effect checked against its text;
Reality Patch's "discard one card of any type from your hand" added; Time Traveler's "top card of the discard pile on top of your deck" not modelled (only matters for draws).
Re-check of all 507 real Etherweave turns with real discard piles (755 summons + claims): every one possible except a few very deep turns that fill the search table (no "not possible").
Seed searches in bestMove may use up to 70% of the position limit (`seedLimit`). Royal Reindeer: summoning it onto your own piece also counts as destroying a piece, so no upgrade (real turns: 24 of 24 upgraded with nothing destroyed, 0 of 2 with an own piece destroyed). Interpretations: distance = Chebyshev; Bomb explodes at your next action; Centaur Spearman hits the first piece beyond him;
Time Elemental's extra turn ignored by `solve` (the checker's goals); `bestMove` handles it (see bestmove.js).
`choices(s)` = successors with every board change noted in `s.ops` (`REC`), for playing a turn by hand (docs/puzzles.md); `judge(pos, goal)` = scores, end trigger and who is ahead for an end position. Both checked 2026-12-21: `solve` gives the same answers and node counts as before.

## Self-play

`tools/selfplay/` — self-play (sim.js whole games between two bestMove engines with their own weights; match.js head-to-head with swapped sides, parallel via fork; tune.js evolutionary tuning → best-W.json).
Built 2026-12-08, NOT run yet (Alex: build, don't run; runs belong on Alex's PC). bestMove `opts.state` returns the end state `best.s`.
