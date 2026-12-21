# Puzzle Mode (`#/puzzles`, `#/puzzles/<id>`)

A set-up from `data/puzzles.json`, one turn to play on the board, one or more goals (`win`, `legend`, `kill`, `{task}`), all to be met at the end of the turn. A test version: not in the navigation yet.

## What Alex decided (2026-12-21)

- One turn per puzzle; any sequence that meets the goals counts. Unlimited undo and reset. "Show solution" is allowed (unlike edited positions in the turn checks).
- Hard = many possible turns, very few that work, found by chaining extra actions, extra movement or destroying your own pieces to use a flare.
- Never show that a being can be summoned, or where: no notes, dimmed cards or highlighted squares; a wrong square only says it cannot be summoned there. The flare status and both sides' piece counts are the first panel beside the board (`pzFlare`; below it on a phone) and update with every change, also while hovering an option: nobody should have to count pieces. It stays a slim strip: the cards get the space, large enough to read. Squares for an effect that is already resolving are highlighted.
- No scores. Only a "solved" mark is kept in the browser (`tk-puzzles`).

## Playing a turn (`assets/puzzle.js`)

- `PZE` (top half, also runs in Node) is the engine. Every choice comes from `SV.choices(state)` = the solver's own `successors`, so play and search follow the same rules. In that mode the solver notes each board change in `state.ops`; searches leave it off.
- `clickable` / `narrow` turn the options of an effect into squares to click: in order when a piece moves, in any order otherwise. What clicks cannot settle is offered as buttons. Steps with one option play themselves (`settle`).
- A summon with several fitting patterns asks only when the difference matters (marked squares, arrows, pattern pieces the effect uses, piece picked up).
- `check` judges the end of the turn with the solver's `judge` (tiebreakers included). solver.js is loaded only on this page.
- Not supported: Time Elemental's extra turn, so its positions are left out. Cards drawn or returned do not matter within one turn.

## Making puzzles (`tools/puzzles/`)

- `mine.js` searches real turns completely and lists goals with few solutions; `picks.json` is the hand-made choice; `make.js` proves each pick, counts its solutions and writes `data/puzzles.json` with the shortest solution.
- After changing solver.js or puzzle.js run `node tools/puzzles/make.js --check` (a few seconds): stored solutions are keys of positions and must still play back.
- `change` in a pick replaces parts of the position (hand, board, offer...) to make a new puzzle from a real one.
