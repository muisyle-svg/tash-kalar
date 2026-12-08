# Self-play for the best move weights

Whole games between two copies of the best move engine (`SV.bestMove` in `assets/solver.js`), each with its own
weights (`BMW`). Plain Node.js: no network, no AI calls, only this computer's CPU. Needs Node 18+ (`node -v`).
Run from the repo folder.

- `node tools/selfplay/sim.js [seed]` — one game, default weights on both sides, printed turn by turn (about 1 minute).
- `node tools/selfplay/match.js --a fitted --b old --games 100` — head to head: each seed is played twice with the sides
  swapped. `--a`/`--b` = `fitted` (current defaults), `old` (hand-set weights before 2026-12-08) or a JSON file of weights.
  Results go to `tools/selfplay/results.jsonl` as games finish; `--skip` continues an interrupted run.
  100 seeds = 200 games ≈ 1 hour on 4 cores (`--workers` defaults to all cores).
- `node tools/selfplay/tune.js --generations 20` — evolution: mutants of the champion weights play it; a clear winner
  becomes the champion (`tools/selfplay/best-W.json`, log in `tune-log.jsonl`). About 1 hour per generation on 4 cores.
  Restart from the best so far with `--from tools/selfplay/best-W.json`.

Engine strength per turn: `--limit 300000 --ms 4000` (positions / milliseconds); bigger is stronger and slower.
Not modelled in the simulator: the opening mulligan, Time Elemental's extra turn, a Bomb left at the end of a turn,
Merchant of Time's stasis piece across turns. Each engine sees only what a player could know at the table.
To use tuned weights on the site, copy them into `BMW` in `assets/solver.js` (and bump the cache-buster).
