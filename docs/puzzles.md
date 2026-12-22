# Puzzle Mode (`#/puzzles`, `#/puzzles/<id>`)

A set-up from `data/puzzles.json`, one turn to play on the board, one or more goals (`win`, `legend`, `kill`, `{task}`, `{points}` = net n points, `{want, n}` = a made-up task), all to be met at the end of the turn.

## What Alex decided (2026-12-21)

- One turn per puzzle; any sequence that meets the goals counts. Unlimited undo and reset. "Show solution" is allowed (unlike edited positions in the turn checks).
- Hard = many possible turns, very few that work, found by chaining extra actions, extra movement or destroying your own pieces to use a flare.
- Two-play puzzles were too straightforward (Alex, 2026-12-22): look at the real turns that took the most undos, especially ones that ended in several summons and a task or a win.
- Points goals say "Net n points", never "gain" (Alex, 2026-12-22): in High Form destroying an opposing legendary piece scores nothing, it only takes 1 point from the opponent. The result shows what each score did.
- Tasks that do not exist in the real game are welcome (Alex, 2026-12-22): destroy 10 pieces, kill 3 legends... They are listed in `WANTS` in puzzle.js: text, one-line note, and the number reached, which the goals panel shows live. "Upgraded" = heroic or legendary. Nothing may count at the start (Alex, 2026-12-22): "5 upgraded pieces on colored squares" is meant to begin with none, not with 4. Each batch that uses them says so.
- The hand is always shown as beings, then legends, then the flare (`pzHand`; Alex, 2026-12-22). A pending or frozen card stands with its kind.
- You are always the teal pieces and the opponent the red ones (`PZ_SKINS`), whatever the cards or the colors of the real game, with a key above the board: school colors made it unclear who was who (Alex, 2026-12-22). `skins` in puzzles.json is not used by the page.
- Undo takes back one click (`pzMark` / `pzUndo`): a chosen piece, a mode, one step of an effect; never a whole summon with the steps played after it.
- Never show that a being can be summoned, or where: no notes, dimmed cards or highlighted squares; a wrong square only says it cannot be summoned there. The flare status and both sides' piece counts are the first panel beside the board (`pzFlare`; below it on a phone) and update with every change, also while hovering an option: nobody should have to count pieces. It stays a slim strip: the cards get the space, large enough to read. Squares for an effect that is already resolving are highlighted.
- Look and features in the style of the NYT Games pages (Alex, 2026-12-22), with everything needed to play kept as it was. See "The page".

## Playing a turn (`assets/puzzle.js`)

- `PZE` (top half, also runs in Node) is the engine. Every choice comes from `SV.choices(state)` = the solver's own `successors`, so play and search follow the same rules. In that mode the solver notes each board change in `state.ops`; searches leave it off.
- Effects are played on the board (Alex: not in a submenu). `clickable` turns each option into the squares to click, `narrow` reads the clicks, `soFar` shows the board with the clicks carried out so far. Direction cards (Cannon, Gun Tower, Fire Dragon) show arrows: click one, or any square that way, and everything in that direction resolves (the solver notes `['dir', d]`).
- The window asks only what the board cannot show: `modes` = the same square could mean two things (move or upgrade, rank of Storm Elemental's piece), either/or cards (`MENU`), stopping early, and options off the board (gain an action, discard).
- A summon that fits in several ways goes straight to its effect over all ways (`fold`); only a missing piece in the supply asks first which piece to pick up. Steps with one option play themselves (`settle`).
- The card stays in the hand, marked "resolving", until its effect has finished. Reset also works while the solution is showing.
- `check` judges the end of the turn with the solver's `judge` (tiebreakers included). solver.js is loaded only on this page.
- Not supported: Time Elemental's extra turn, so its positions are left out. Cards drawn or returned do not matter within one turn.

## The page

- `body.pzmode` (set in `route()`) carries the look: white page, Zilla Slab headings (`assets/fonts/`, open licence), black pill buttons, one colour per group (`--c`). The styles are the last block of style.css.
- Menu (`pzMenu`): puzzle of the day, solved count, day streak, All / Unsolved / Solved, then `pzGroups()` = the `batches` of puzzles.json (`[{key, title, about}]`; a puzzle belongs through `batch`, ids like `expert-3`), then real games by level. That order also drives the arrows and "Next puzzle" (`pzAfter`: the next unsolved one).
- Puzzle of the day (`pzDaily`): the real-game puzzles in a fixed shuffled order, one per date. Adding puzzles changes which one falls on a day. The streak counts days on which it was solved without the solution.
- Play page: goals across the top, clock (click hides it), Hints (number of plays of the stored solution, Show solution), how to play (opens by itself once), previous / next, and a row of numbers for the puzzles of the same group. Hints never name a card or a square.
- A wrong submit shakes the board and says how many goals are met. A right one opens the result window (`pzWon`): time, plays, wrong tries, "Perfect!" when no shorter solution is stored, Next puzzle, Share (text without spoilers).
- Browser storage: `tk-puzzles` solved ids, `tk-puzzle-log` how each was first solved, `tk-puzzle-save` turns in progress (choice keys, replayed on opening; dropped where they no longer fit), `tk-puzzle-days`, `tk-puzzle-clock`, `tk-puzzle-help`. Reset clears the turn, not the clock or the tries.

## Making puzzles (`tools/puzzles/`)

- `mine.js` searches the real turns with the most undos (`undo_seq` in games.json) and lists the goals that very few endings meet, with what every solution needs (extra action, a flare made usable, losing a piece of your own). Tasks not on offer (`*`) can be used with `change: {offer}`.
- `intro.json` holds the made-up puzzles: `easy`, `medium`, `challenging`, `expert`. Alex (2026-12-22): sets by theme gave the answer away, so the sets are by difficulty with everything mixed, and no title or text names the trick. An id is never given to another puzzle (solved marks use it): new batch, new key; used before: tutorial, summoning, movement, destruction, actions, flares, legends, steps, precision, chain, sacrifice, calling, mixed, grand, demolition, impossible.
- Making a flare usable (upgrading an enemy piece, losing your own) is an advanced move (Alex, 2026-12-22): not in `easy`. A puzzle moved to another set keeps its id and gets `batch` in intro.json; its name follows its place in the set.
- No tutorial puzzles (Alex, 2026-12-22, had them removed). Every hand is full: 3 beings or more (at least one not needed), 2 legends and a flare. The extra cards may be playable but must not help. And no free openings (Alex, 2026-12-22): summoning a being that gives actions where its formation already stands is the same as starting after it, so the extra action has to be earned. `full.js` does both to a bare position: it plays a free opening beforehand and fills the hand, checking after each card that every way to the goal still needs all the needed cards.
- `small.js` finds them. The first recipes (one or two cards, formation already there; no longer used) start from the board of a real turn. Puzzle recipes (`pool`) grow a board by small changes until every card of the hand can be summoned in one turn, then walk on over such boards until some task is left with one line of play. Both then remove and downgrade pieces for as long as that stays true. Recipes with `want: [task, numbers...]` are for made-up tasks: the board starts near the number and is changed until it can just be reached with every card of the hand; `wins` = how many different final boards are still fine (more when the last effect leaves free choices). In intro.json these puzzles have `want` and `n` instead of `task`. Recipes with `zero` (x1-x3) start with nothing that counts: `layOut` puts each heroic being on a colored square of its own, and the board is then changed until few ways are left. With 5-6 cards a turn has over a million endings, so set `CAND=<file>` to collect the positions and count all endings of the best ones (a larger `Seen`: a full table never returns). Read a found solution before picking it.
- data/puzzles.json: `batches` [{key, title, about}] in playing order; intro puzzles have `batch` and ids like `expert-3`; puzzles from real games have number ids and `source`.
- `picks.json` is the hand-made choice; ids are kept for good (solved marks use them). `make.js` finds the solution with the fewest plays, all turns of 1 play first, then 2...; several goals that looked long had a 3-play solution. The number of plays is the level: up to 3, 4-5, 6 or more.
- After changing solver.js or puzzle.js run `node tools/puzzles/make.js --check` (a few seconds): stored solutions are keys of positions and must still play back.
- `change` in a pick replaces parts of the position (hand, board, offer...) to make a new puzzle from a real one.
