# Stats methods and site wording

User-facing wording is in `assets/help.js`: `HELP` has a hover explanation (with examples) for every stats column header. Add an entry for every new column.

Expected win % shrunk toward player's overall rate (SHRINK=4);
Lift ±; ridge logistic regression (Adj. value = coef × 25); win-probability model σ(a·lead + b·lead·t/10) → WPA, 2-turn WPA, Opp./Own next; length-stratified "Without it" (negative = worse without the card); effect placements credited via the action budget;
Wilson intervals; charts are hand-built SVG.

Charts: game-progress axes are in rounds (both players have had N turns), not "% through the game"; win-chance changes are explained as "wins per 100 games"; every chart axis has a caption.

Site text is written for any visitor: no references to conversations with Claude ("as you said", "your pick", "the question from earlier", "new view"), no chatty filler.
User preferences learned: no "per game" column; "Split A–F" (not "Alex share"); every stats table sortable and filterable by player where sensible; creature table filterable by deck and rank.

`assets/derive.js`: `deriveExtras(lines, opts)` turns a log (+ raw data) into per-game derived fields.

## Pages in `assets/app.js`

- `route()` is the hash router: `#/stats/<section>` (overview, games, creatures, legends, flares, tasks, undos), `#/analysis/<chapter>` (summary, cards, key, players, hands, openings, flow, undos, luck; one at a time), `#/replay/...` (docs/replay.md), `#/cards`, `#/tracker`, `#/add`, `#/import`, `#/settings`.
- `gamesSection`: rows open the replay; live/Draft games have none. `openingSection` uses `opening` from games.json.
- `pageLocked()` guards the editor-only pages and accepts a token only when GitHub's repo answer says `permissions.push`.
- Hover card tooltips (`#cardtip`): a MutationObserver wraps card names in `.cn` spans about 30 ms after a render, so tests that compare HTML must wait for it.
- Tables with class `sortable` sort on header click (`bindSortable`, `data-v` = sort value).
