# BGA data: files, import, notifications

## Import and data files

- `bga-import.js` — source of the bookmarklet. BGA's CSP blocks external scripts, so the Import page inlines this whole file into a `javascript:` URL.
  Archived tables ("Cannot find gamenotifs log file") are deferred, restored via `requestTableArchive`, retried after 60 s.
- `data/games.json` — `{players, games:[...]}`. `flare_parts` {p: [u/l/b]} lines up with `flare_ids` (from flarePlayed `parts`; backfilled 2026-12-02).
  `opening` {p: {sq (BGA x,y of the first placement action), d (Chebyshev distance to the nearest opposing piece then), disc (own turns of discard actions), lead3 ([pieces, upgraded] lead after 6 turns)}} from derive.js; backfilled 2026-12-03 for all 214 BGA games; used by the Analysis "Openings" chapter (`openingSection`).
- `data/logs/<table>.json` — `{table, undo_checked, lines:[[move, time, player, action, detail, undone, text]]}`.
- `data/raw/<table>.json` — full BGA notifications: `{table, players:{pid:name}, moves:[[mid, time, undone, [[type, 'p'|'t', args]]]]}`. Present for all BGA games (older ones were re-imported 2026-12-03).
- `data/held_killers.json` — from `tools/held-killers.js` (Node; `node tools/held-killers.js` adds new games, `node tools/held-killers.js 10000000 --retry` re-solves unsettled records with a higher limit).
  One record per (game, turn, player, legend-killer card in hand/pending) while the opponent had a legend on the board:
  `res` = played | discarded | kill (solver: could summon it and its effect destroys an enemy legend) | summon (summonable, no kill) | summon? (summonable, kill unsettled) | no (not summonable) | ?. Shown by `heldKillerSection` (Analysis → Key cards).
  Not updated by the browser import: rerun the tool after importing games.
  Solver goal `{summon, killLeg:true}` (checker checkbox "and destroy an enemy legend with it"; route `#/checker/<game>/<turn>/<card>` presets it) is met when the being's effect ends with `d[2]` (enemy legends destroyed) higher than just before its summon, so summoning a legend on top of an enemy legend counts (since 2026-12-04; held_killers.json was computed before that, but its killer cards can't be summoned onto legends).
  `killLeg` without `summon` tries each being in hand/pending in turn (only legends with `legend:true`); the checker sends it when the box is ticked with no being picked. killLeg goals give pass 1 60% of the budget; validated on 104 real killer summons that killed a legend (103 found, 1 Time Elemental extra-turn hand artifact).
- `data/cards.json` — decks (Fire Elemental's and Sylvan Queen's patterns corrected 2026-12-03 from every real summon in the raw data: FE bottom row `2r1r1`, Sylvan Queen `p1p1`;
  War Drummer `X1`/`11` (summoned on one of your pieces: all 38 real summons) fixed 2026-12-09 after Alex spotted it;
  Angel of Death `1.Y.1`: new pattern letter `Y` = summoned on one of YOUR UPGRADED pieces (card art; all 64 real summons were on own heroic/legendary), solver `xNeed`. Checked every X card's real summons by rank under it: only the Angel needs upgraded.
  Full audit 2026-12-09 (`tools/card-audit.js` + every card's art compared by eye): all 120 patterns match the art and every real summon fits, except summons made possible by War/Frostweave/Possessed/Void Summoner)
  (cards: name, level, pattern, effect, places), legends, flares (array index = BGA flare number), tasks.

## Saving to GitHub (from the browser)

Git Data API with a fine-grained PAT in localStorage. Large saves: one blob per file (POST /git/blobs, 300 ms gap, retries), trees in chunks of 400, then commit + ref PATCH. Under 2 MB: inline tree contents.
Import preview has a "Download a backup" button and the Import page can load a backup — saves of ~150 games once hit GitHub 422 before this.

The Import page's bookmarklet sends games to whichever address built it. `repoInfo()` reads the repo name from the path on github.io only; elsewhere it uses muisyle-svg/tash-kalar.

## Notification cheat-sheet (raw data)

- `piecePlayed` x,y,player,rank · `cardPlayed` being,x,y,rank,color_destroyed,rank_destroyed,additional_destroyed
- `pieceMoved` from_x,from_y,x,y,swap,color/rank_destroyed · `pieceDestroyed` x,y,color/rank_destroyed,titan
- `pieceUpgraded`/`pieceDowngraded` x,y,rank,id · `pieceConverted` x,y,newrank,player_id · `pieceRemoved` never takes a piece off the board: with n,player_id it is Gate of Oblivion's warp (destroyed pieces count double this turn); empty `{}` follows a destroy whose piece "counts twice and is removed permanently from the game" (out of the supply)
- `pieceCaptured` x,y (into stasis, off the board) · `pieceFreed` x,y,player_freed,rank_freed (back onto the board) · `piecePicked` x,y (lifted off the board)
- `gatewayChanged` · `taskClaimed` task_name,points,new_task · `retrieveTasks` current,next · `updateScore` player_id,diff · `legendSummoned`
- `retrieveCards` retrieve[] (name,type,type_arg,location_arg=player id) · `discardCard` to,card_id (`deckIdx_typearg` or `flare_N`),card · `cardDiscarded` (exchange) · `flarePlayed` flarenum
- `takeBack` / `takeBackCards` (undo/redo snapshots) · `piecesDiff` cards_<pid> = cards left in deck (its legendary/nonlegendary fields are NOT board counts)
- Deck index for card_id: Northern 0, Southern 1, Highland 2, Sylvan 3, Everfrost 4, Nethervoid 5, Etherweave 6, Legends 7.
- Board reconstruction from raw is fully consistent (checked 2026-12-02: every event's square, owner and rank match, and BGA's tally matches the board after every move in all 168 games).
  The importer stores a move's private notifications ahead of its public ones, so a `piecesDiff` describes the board *after* the move it's filed in, never mid-move.
- `piecesDiff` (private, one per player): `piecesdiff_vs_<color>` / `upgradeddiff_vs_<color>` = opponent's lead in pieces / upgraded pieces on the board (color = opponent's `chooseDeck` color); `flarenum` = the flare in that player's hand (−1 none);
  `activable` = flare usable, exactly when upgraded lead ≥ flare `heroic` (upper) or piece lead ≥ `total` (lower). `nonlegendary_`/`legendary_` are pieces left in supply.
- Board art: `https://x.boardgamearena.net/data/themereleases/current/games/tashkalar/231219-1430/img/board_HF.jpg`.
