# Puzzle Mode (`#/puzzles`, `#/puzzles/<id>`)

A set-up from `data/puzzles.json`, one turn to play on the board, one or more goals (`win`, `legend`, `kill`, `{task}`, `{points}` = gain n points on the opponent), all to be met at the end of the turn. A test version: not in the navigation yet.

## What Alex decided (2026-12-21)

- One turn per puzzle; any sequence that meets the goals counts. Unlimited undo and reset. "Show solution" is allowed (unlike edited positions in the turn checks).
- Hard = many possible turns, very few that work, found by chaining extra actions, extra movement or destroying your own pieces to use a flare.
- Two-play puzzles were too straightforward (Alex, 2026-12-22): look at the real turns that took the most undos, especially ones that ended in several summons and a task or a win.
- Undo takes back one click (`pzMark` / `pzUndo`): a chosen piece, a mode, one step of an effect; never a whole summon with the steps played after it.
- Never show that a being can be summoned, or where: no notes, dimmed cards or highlighted squares; a wrong square only says it cannot be summoned there. The flare status and both sides' piece counts are the first panel beside the board (`pzFlare`; below it on a phone) and update with every change, also while hovering an option: nobody should have to count pieces. It stays a slim strip: the cards get the space, large enough to read. Squares for an effect that is already resolving are highlighted.
- No scores. Only a "solved" mark is kept in the browser (`tk-puzzles`).

## Playing a turn (`assets/puzzle.js`)

- `PZE` (top half, also runs in Node) is the engine. Every choice comes from `SV.choices(state)` = the solver's own `successors`, so play and search follow the same rules. In that mode the solver notes each board change in `state.ops`; searches leave it off.
- Effects are played on the board (Alex: not in a submenu). `clickable` turns each option into the squares to click, `narrow` reads the clicks, `soFar` shows the board with the clicks carried out so far. Direction cards (Cannon, Gun Tower, Fire Dragon) show arrows: click one, or any square that way, and everything in that direction resolves (the solver notes `['dir', d]`).
- The window asks only what the board cannot show: `modes` = the same square could mean two things (move or upgrade, rank of Storm Elemental's piece), either/or cards (`MENU`), stopping early, and options off the board (gain an action, discard).
- A summon that fits in several ways goes straight to its effect over all ways (`fold`); only a missing piece in the supply asks first which piece to pick up. Steps with one option play themselves (`settle`).
- The card stays in the hand, marked "resolving", until its effect has finished. Reset also works while the solution is showing.
- `check` judges the end of the turn with the solver's `judge` (tiebreakers included). solver.js is loaded only on this page.
- Not supported: Time Elemental's extra turn, so its positions are left out. Cards drawn or returned do not matter within one turn.

## Making puzzles (`tools/puzzles/`)

- `mine.js` searches the real turns with the most undos (`undo_seq` in games.json) and lists the goals that very few endings meet, with what every solution needs (extra action, a flare made usable, losing a piece of your own). Tasks not on offer (`*`) can be used with `change: {offer}`.
- `intro.json` holds the introduction (Alex, 2026-12-22): themed batches of small positions with the bare necessities, one idea each, harder as they go. `small.js` finds them: it takes the board of a real turn, swaps in one to three cards, looks for a task that only one line of play reaches although several summons are possible, then removes and downgrades pieces for as long as that stays true. Ideas it covers: the one right square, exact moves, the direction of a blast, extra actions, a flare that has to be made usable by losing pieces, preparing a legend's pattern.
- data/puzzles.json: `batches` [{key, title, about}] in playing order; intro puzzles have `batch` and ids like `movement-3`; puzzles from real games have number ids and `source`. After a puzzle is solved a button leads to the next one.
- `picks.json` is the hand-made choice; ids are kept for good (solved marks use them). `make.js` finds the solution with the fewest plays, all turns of 1 play first, then 2...; several goals that looked long had a 3-play solution. The number of plays is the level: up to 3, 4-5, 6 or more.
- After changing solver.js or puzzle.js run `node tools/puzzles/make.js --check` (a few seconds): stored solutions are keys of positions and must still play back.
- `change` in a pick replaces parts of the position (hand, board, offer...) to make a new puzzle from a real one.
