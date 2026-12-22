# Replay page and turn checks

`#/replay/<game>[/<turn>[/<card>]]` = `pageAnalyze` in app.js. It joins the timeline (`mountReplay`, replay.js), the position editor and turn checks (checker.js) and the best move panel (bestmove.js, docs/bestmove.md).
Old addresses (`#/games`, `#/game/<n>`, `#/checker/...`, `#/analyze/...`, `#/replay2/...`) redirect. A `<card>` presets the "summon it + destroy an enemy legend" goal (links from Analysis → Key cards). Live/Draft games get an info panel instead.
The pages it replaced on 2026-12-10 (Games list, Game page, Task checker) are in `archive/pre-replay-merge-2026-12-10/`. The layout before 2026-12-18 is only in git history (commit e186858).

## Layout (Alex's design)

- Top: game picker, unchanged/edited tag (`#ckState`, with reset), game info line (`.azinfo`).
- Left: board window (`.azwin`): turn line (`ckTurnLineHTML`), timeline (`#azCtl` in `#azIn`; "Expand timeline" moves it to `#azTop`, `tk-az-wide`), note (`#azNote`), board editor; then Tasks panel (`#azTasks`, display only: 3 on offer + the next); "This turn" log; folded "Whole game log" (`gameLogHTML`).
- Right: both hands side by side in the same frame (`.az2hand`, built in `place()`): name, you/opponent, score + deck (`ckScoreSideHTML`), pieces, then `.az2cards`, 4 per row: your `slotsHTML` from ckRender, or the opponent's step hand via `R.cardBox` (beings → legends → flare, then pending / frozen with a caption).
- Below: folded "Flare details, score and options" (`#azOptsWin`, `cardsExtra`, `tk-az2-opts-open`), then one tool at a time in tabs (`tk-az2-tool`): Best move (default), Check this turn + What the checker assumes, or Full game analysis (docs/analysis.md; its own box `#azGa`, not redrawn when stepping).
- Best move result: `bmCompareHTML` (suggested and actual end boards side by side, changed squares marked by `bmEndBoard`, verdict from `bmActualHTML`, steps of both), then "Why" cards (`bmWhyCards`: what decided it + stat cards); details, other plans and caveats are folded. Alex wanted the reasons that decided it, not a list of obvious facts.

## Timeline and loading positions

- `vsteps` = every real step plus a virtual "Start of turn N" step (`vstart:true`: same board, next mover, empty log) after each turn's last step, so that last step keeps its own turn's log and cards. `vmap[v]` = {j: real index, start: turn or null}.
- `mountReplay(el, g, steps, {starts, storeKey, onStep(s, i, {logHTML, cardBox, decks, playing})})` returns `{go}`. Page load, ⏮ ⏭ and the slider land on `starts` (turn starts), so the position is editable by default; ◀ ▶ step through actions.
- Every step, also while playing, is loaded into the editor at once: `load(v)` → `ckLoadGame(n, turn, at)` → `ckRender()` → `CK_EMBED(parts)` → `place()`. A token drops stale loads; old panels stay until the new render (Alex: never hide or flash the editors). While playing they are locked (`.azlocked`).
- Checks start from a turn start or any step between actions (`ckCleanAt`), not mid-effect: there the tools are dimmed (`.azstale`) and `#azNote` links back.
- Mid-turn: `ckDoneSoFar` counts actions used, discard action, enemy pieces destroyed and summons so far → `CK.done` → `pos.done` → solver `initState`. Not carried: Gate of Oblivion's multiplier, War/Void Summoner pending effects, Eternal Emperor used.
- Set on load: `CK.me`, `CK.opp`, `CK.midStep`, `CK.endTrigTurn`, `CK.endTrigBy`. A mid-turn suggestion covers only the rest of the turn (`bmDoneSoFar`, `bmActual(..., at)`).
- `CK.at` = the step loaded from (null = turn start). "Reset" reloads it (`ckGoto`).

## Building the replay (`buildReplay`, replay.js)

- Squares are named A–I (column) + 1–9 (row from the bottom = 10 − BGA y).
- Steps have `ev` (summon / legend / task / flare) for the optional marker lanes (`tk-rpev`); markers are `.cn` with `data-card` + `data-ctx` for the tooltip.
- `steps.descByMove` is the plain-English log: whose piece, what happened, and what it was part of (`how`: placement action, `<card>'s effect`, `Flare #N`, warp, frozen effect). Effect context starts at cardPlayed / flarePlayed / warpPlayed / frozenPlayed and ends when that card is discarded or the player changes; only piecePlayed is ambiguous.
- `rpEndTurn` puts end-of-turn draws after the claim, behind "X ended their turn", and folds BGA's "drew 1 extra card" lines into the named draw. bestmove.js filters those lines out.
- Hands: cards returned to the deck (`discardCard` to:deck, no card object; the private notice may come before the move's public ones) leave whichever hand holds them. A warped card moves to the pending slot (`pendingMoved` puts it back). 2,140 of 2,189 of BGA's `takeBackCards` hands match; the rest are cards mid-summon.
- Steps carry `discPile`, `stasis` (piece on each Merchant of Time), `frozen`, `pending`, `supply`, `removed`. The checker loads them as `CK.discard` (`ckDiscOf`: only cards that matter) and `CK.mot`.
- Moves with no log text are folded into the previous step with ALL state (hand, deck, tasks, Gateway), or draws show one step late.

- Playtest games (Mekari page) come from `PLG.steps` instead: docs/mekari.md, "Recorded games". Look games up with `gameOf(n)`, never `S.games` alone.

## Turn checks (checker.js)

- **Only possible / not possible / couldn't tell. "Show how" (`trace`) appears ONLY for a position loaded from a game and unchanged (`ckPristine()`: `CK.loadedSig` equals `ckPos()` now); for any edited position it must stay hidden (Alex: that would be cheating).**
- `ckPos()` is what the solver gets. Built replays are cached in `CK_STEPS`. Hand slots: 3 beings + 2 legends, more when the player really held more (`ckIdx`).
- The player to move is "you"; names and colours come from the game (`ckMeHTML`, `ckOppHTML`, `ckMeCls`). `CK.lastTurn` = the mover triggered the end; once triggered (`CK.endTrig`) nothing re-triggers it.
- Goals: tasks, summon X [on a square], any legend, destroy an enemy legend, trigger the end, take the lead, reach X points. Score = task points + best claimable task + legendary pieces − 2 pending. "All in the same turn" runs one check per ticked task + every other goal, since one task can be claimed per turn. `CK.next` is display only.
- Flare status: `ckFlareState`, `ckFlareLine`, `ckFlareSlot`.
- Two views (`CK.art`, follows the Artwork box): Simple (selects, dot pieces) and Artwork (card slots opening `ckPick`; skins `mySkin`, `oppSkin`).
- Searches run in a Web Worker (solver.js). Settings kept in `tk-az-opts` (limit, bmLimit).

## Artwork (`assets/art.js` + `img/`)

- `tk-art`: 'art' (default) or 'icons'; toggles in Settings, on Cards and in the replay.
- Sprite sheets are single rows: `<school>_big.jpg` 18 tiles of 250×420 in BGA type_arg order (`ART_DECKS`; Imperial uses northern/southern by the player's school), `legends_big.jpg` / `flares_big.jpg` 12 tiles (cards.json order / BGA flare number), `tasks_big.jpg` 24 tiles of 406×240.
- Tiles: `artHTML`. Pieces: `artPieceSVG` (common/legendary.png 7×45 px, heroic.png row 0; columns Northern, Southern, Highland, Sylvan, Everfrost, Nethervoid (orange), Etherweave (purple)). `board_hf.jpg`: grid starts at 18 px, 47.6 px squares.
