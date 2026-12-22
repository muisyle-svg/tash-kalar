# Mekari playtest page (`#/mekari`, not in the menu)

Mekari is Alex's own school (18 cards, still a draft). The page is for playtesting it: whole games, single cards on a free board, formation changes, notes. Nothing of it touches the stats, and Mekari cards never appear on the other pages.

- `data/mekari.json`: cards (pattern, text, `ex` = before/after example, `lt`/`pts` = card worth for the computer, taken from official cards of the same rank and size) plus `terms` (Push, Shove, Pull, Drag) and `rules`, shown on the Rules tab (`mkRulesPage`) and, for the terms a card uses, under its text while playing. Shove (a Push on a piece up to one rank higher) is on some of the pushing cards only: others can push but not shove (Alex). **A changed card text needs its effect changed in solver.js too.**
- `assets/mekari-art.js`: drawings. `assets/mekari.css`: styles. All three scripts/styles are loaded by `openMekari` (app.js) only when the page opens.
- Effects: solver.js, section "Mekari". `HAND` (only through `choices(s)`) cuts long effects into steps and adds `t.clk` = the squares to click; end positions are the same as in the search. Marks that travel with pieces: `tok` / `otok` (Replicator token) and `ogw` (the opponent's Gateway, which pushes can move); -1 on every other page.
- `assets/mekari.js`, `MKG` (top half, also in Node): the game. High Form setup, tasks (no advanced one at the start, never three of a type), draws, discard action with returns, end of the game, Time Elemental's extra turn, Everfrost's lost action. The page half uses `PZE` (puzzle.js) for reading clicks: check this page after changing `PZE`.
- The computer is `bestMove` in a worker (`play` message), knowing only what a player could know. A discard action must be 1 point of win chance better than playing on.
- "Summon anywhere" (Try a card) skips the formation, so an effect can be tested on any board. No best move is offered there.
- Saved in the browser: `tk-mekari` (notes, verdicts, results, changed formations, options), `tk-mekari-game` (the game under way with a snapshot per turn, for taking back). "Copy report" gives all of it as text for the next design round.
- Formation editor: warns when two cards need the same arrangement of pieces (Alex's rule for a school).
- Check: `node tools/mekari/play.js Imperial 1 1 700` plays a game, checks supply, cards and marks after every turn, and prints what each card did. Not modelled: Time Traveler's card back on the deck.
