# Full game analysis (`assets/gameanalysis.js`)

Third tab of the Replay tools (Alex, 2026-12-21): every real turn against the best move found, accuracy and mistakes per player, win chance graph, turning points, story. The tab reads Generate / Resume / Analyzing… / View.

## Search

- `gaTurns` lists the turns: Time Elemental's extra turn is part of the turn that summoned it; a last turn left unfinished by conceding has no move to rate, but is searched to say whether it could still be won (`conc`). `gaSetup` gives the worker exactly what the Best move panel gives it (never the opponent's hand). `ckFromGame` / `ckPos(ck)` build a position without touching the one on screen.
- Two passes (`GA_PASS`), several workers: Quick for every turn, then Normal for turns Quick could not search completely. A deeper search can only find a better best move (the played move's rating doesn't depend on it), so the second pass is there to not miss mistakes.
- 24 turns take about 2–4 minutes on 4 cores. The time limits are generous because the searches share the processor.
- One analysis at a time (`gaJob`); it carries on while other pages are open. Each finished turn is kept in localStorage (`tk-ga:<table>`), so it can be paused and resumed.
- `GA_ENGINE`: bump it when ratings or the search change. Saved analyses with another value still show, marked "Older engine" with a button to redo them; unfinished ones are dropped. `GA_SAME` says which turns an older engine rated the same, so redoing keeps those.

## Saved files

`data/analysis/<table>.json`: `{n, table, engine, done, turns: {t: entry}}`, ~20 KB. Entries hold ratings, plan texts, end boards (81 characters from the mover's side) and the rating parts that differ most (`why`); numbers and story are worked out when shown, so their wording can change without a new search.
Saved automatically at the end in a browser with a GitHub token that can write; others keep it locally. `node tools/game-analysis/run.js <n> ...` makes the files from the command line.

## Numbers (`gaReport`) and story (`gaStory`)

- Given up = best found − played, in win chance. Small mistake 4+, mistake 8+, big mistake 15+ points; under 4 is noise. Accuracy = average of 103.17·e^(−4.354·loss) − 3.17 (the curve chess sites use).
- `before` = 1 − the opponent's last rating. best − before = "cards and openings", best − played = "choices"; with the end (conceding) they add up from 50% to the result.
- Verdict: a loser's mistake of 8+ points while the best move was still worth 40%+ → could have won; no such mistakes at all → played well; otherwise already behind. It never claims a game was unwinnable, nor how the rest would have gone.
