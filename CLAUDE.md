# Tash-Kalar stats site — notes for Claude

Static GitHub Pages site tracking Tash-Kalar games (High Form only) between **Alex** (BGA "apeters", blue `--alex:#2f6fb3`) and **Furf** (BGA "furf", orange `--furf:#c0532a`).
Live: https://muisyle-svg.github.io/tash-kalar/ · Repo: muisyle-svg/tash-kalar (push to `main`).
Google Sheet log: `1e0MXLjcWXx7ArNL_Vg4X1_vLFbzIDVcovoxzUxP_g68`, tab "Furf" (sheetId 0).

## Ground rules
- **Never try to work around BGA's replay limit** (~170 log downloads per rolling 24 h, apparently per account/connection). Don't probe other BGA endpoints. Imports run in the user's own logged-in browser via the bookmarklet.
- Only **High Form** games are recorded (Deathmatch excluded). DraftKalar games count in overall/live W–L.
- Card patterns/effects in `data/cards.json` come from the real cards, not the sheet.
- Ranks are shown as **Common / Heroic / Legendary** (data uses 0/1/2), never "level 1/2/3".
- Ignore player rating everywhere.
- After changing any script, bump the cache-buster: `v=$(date +%Y%m%d%H%M%S); sed -i "s|?v=[0-9]*\"|?v=$v\"|g" index.html` (a version-check banner then offers users a reload).
- Test locally: `python3 -m http.server 8765` + Playwright; check for page errors and screenshot before pushing.

## Files
- `index.html` — nav (Stats, Analysis, Games, Cards, Tracker) + far-right hamburger `<details class="more">` with Add game / Import / Settings. Script order: help.js, derive.js, replay.js, app.js.
- `assets/app.js` — everything else: data loading, GitHub commits, all pages, hash router (`#/stats`, `#/analysis`, `#/games`, `#/game/<n>` (replay on top, log in a closed accordion below), `#/replay/<n>` (redirects to the game page), `#/cards`, `#/tracker`, `#/add`, `#/import`, `#/settings`), hover card tooltips (`.cn` spans auto-decorated by a MutationObserver, `#cardtip`), sortable tables.
- `assets/derive.js` — `deriveExtras(lines, opts)` turns a log (+ raw data) into per-game derived fields.
- `assets/replay.js` — replay viewer (`buildReplay`, `replayBoardSVG`, `mountReplay(el, g, steps)` used by the game page). Each step has `ev` (summon / legend / task / flare events) for the optional marker lanes under the slider (choices saved in localStorage `tk-rpev`); markers are `.cn` with `data-card` + `data-ctx`, so hovering shows the card tooltip with a context line. Hands render as small cards (pattern + effect; flares show both halves and which is usable). Hover tooltips also know flares ("Flare #N"). `buildReplay` also writes the plain-English log (`steps.descByMove`, used by the game page and the replay's "This turn" list): each action says whose piece was placed/moved/destroyed and what it was part of (placement action, `<card>'s effect`, `Flare #N`, `<card>'s warp`, frozen effect). Effect context starts at cardPlayed/flarePlayed/warpPlayed/frozenPlayed and ends when that card is discarded or the player changes; only piecePlayed is ambiguous (placement action vs effect). Squares are named A–I (column) + 1–9 (row from the bottom = BGA y); the replay board shows these labels. Layout: ≥1100px Alex's panel (score, pieces, deck, pending, hand) left / board + turn log + tasks middle / Furf's panel right (`main:has(.rpgrid)` widens to 1700px); below that the board comes first with the players side by side, stacked on phones. Hands: cards returned to the deck (`discardCard` to:deck, no card object, private notice may precede the move's public ones) are removed from whichever hand holds them; hands are shown beings, then legends, then the flare. A warped card leaves the hand for the pending being slot (`pendingMoved` puts it back); BGA's `takeBackCards` hand lists the pending being too. Checked against BGA's final `takeBackCards` hand of each undo chain (pending excluded): 2,140 of 2,189 match, the rest are cards mid-summon (summoned, not yet discarded). Each player panel also shows the pending being and the stored frozen effect (`frozenInPlay` = the one kept, owner = who summoned it; removed by `discardFrozen`; all 222 thaws match).
- `assets/help.js` — `HELP` dictionary: hover explanations (with examples) for every stats column header. Add an entry for every new column.
- `assets/style.css`.
- `bga-import.js` — source of the bookmarklet. BGA's CSP blocks external scripts, so the Import page inlines this whole file into a `javascript:` URL. Archived tables ("Cannot find gamenotifs log file") are deferred, restored via `requestTableArchive`, retried after 60 s.
- `data/games.json` — `{players, games:[...]}`.
- `data/logs/<table>.json` — `{table, undo_checked, lines:[[move, time, player, action, detail, undone, text]]}`.
- `data/raw/<table>.json` — full BGA notifications: `{table, players:{pid:name}, moves:[[mid, time, undone, [[type, 'p'|'t', args]]]]}`. Present for games imported since 1 Dec 2026; ~46 older games still need re-import.
- `data/cards.json` — decks (cards: name, level, pattern, effect, places), legends, flares (array index = BGA flare number), tasks.

## Saving to GitHub (from the browser)
Git Data API with a fine-grained PAT in localStorage. Large saves: one blob per file (POST /git/blobs, 300 ms gap, retries), trees in chunks of 400, then commit + ref PATCH. Under 2 MB: inline tree contents. Import preview has a "Download a backup" button and the Import page can load a backup — saves of ~150 games once hit GitHub 422 before this.

## Game rules that matter for stats
- Board 9×9 with cut corners. Display row 1/9: cols 3–7; rows 2/8: cols 2–8; rows 3–7: cols 1–9.
- **BGA coords → display: col = x, row = 10 − y** (y counts upward). Verified with Ritual Master green-square summons.
- Red squares (col,row): (4,2) (5,5) (8,6) (3,8). Green: (3,3) (7,3) (9,4) (1,5) (6,8).
- Scoring (rulebook): task points (never lost) + 1 per **legendary piece** on the board (summoned legend or upgraded piece; stops counting when destroyed, downgraded or put in stasis) **− 2 while the player has an Etherweave pending being**. Computed in derive.js (`rawBoardApply`, `rawPendingApply`, `rawLegends`) and replay.js (`rpScore`); matches all 102 BGA final scores of full-data games that ended on points. BGA's running score (`takeBack` snapshots) leaves the pending penalty out but otherwise matches the board formula in all 2,189 checks. The old event-based sum (legends summoned + updateScore) missed downgrades; `score_seq`/`leg_seq` were recomputed on 2026-12-02.
- Endgame trigger (rulebook): checked only at the END of a turn — either player at 9+ points, or either player drew the last card of their deck. The player whose turn it was becomes the "last player": the opponent gets one final turn, then the last player gets one more. Losing points never un-triggers. Ties: more upgraded pieces on the board wins.
- Rulebook facts used by the log/flare code: invoking a flare is not an action, max 1 per turn, not while an action is resolving; meeting both criteria gives both effects, upper first, criteria checked when invoked. Summoning onto a piece (same or lower rank) destroys it as part of the summoning, not the effect. The discard action (discard 1 being, optionally return cards to deck bottoms) costs an action, max 1 per turn. Tasks: claim max 1, only at the end of your turn. Supply: 17 common/heroic + 3 legendary pieces each; effects that need a piece fail when the supply is out.
- Action budget: 2 actions per turn (1 on the game's first turn), + actionGained, − actionLost (Sentinel).
- Time Elemental grants an immediate extra turn; "Time Elemental+" stats fold the extra turn's effects into it. In `turn_seq` a lowercase letter = extra turn.
- Tasks: 3 on offer + a "next"; claiming one moves "next" into the offer and reveals a new next. Task stats must account for which tasks were actually on offer.
- **Etherweave** (rulebook): a warp effect can be played on any turn but your first, before/after any action (not during another effect), costs no action and needs no pattern. The card becomes your **pending being** (kept on top of your deck, not in it; counts as one of your 3 cards; can't be removed with the discard action). Only one pending being at a time; while you have one you can't play another warp from hand. Summoning it is a normal action; it stops being pending when summoned, returned to hand (`pendingMoved`) or discarded (Paradox Worm). **−2 score while pending**, including for the end-of-turn trigger check. A copied warp (`warpPlayed` copy:true) is not a warp from hand and makes nothing pending. Swaps don't destroy. Merchant of Time's stasis piece is off the board: not counted for flares or legendary points. Gate of Oblivion's warp: each destroyed piece counts double (triple if used twice) for tasks.
- **Everfrost** (rulebook): a being's frozen effect is stored face up after its summon (even if the being was destroyed by its own effect); thawing it costs no action, same timing as a flare, then the card is discarded. Only 1 frozen effect in play: summoning another forces discarding one of the two (`discardFrozen`/`frozenInPlay`). "Remove a piece from the game" = the piece leaves the supply for good (`pieceRemoved {}`). Converting your piece to an enemy colour counts as destroying your own piece (BGA logs it as destroy + place).
- **Nethervoid** (rulebook): one Gateway per player, a marked common/heroic piece (`gatewayChanged`; x=-1 = no Gateway). The next Nethervoid being summoned becomes the Gateway if there is none, if it's summoned onto the Gateway, or if it outranks a common Gateway. Destroying, converting or upgrading it to legendary removes the mark; legends never become the Gateway. "Toward the Gateway" = distance must decrease.
- Key cards (user's list): Summoner, Ritual Master, Forest Ancient, Everfrost Sentinel, Demon of Greed / Possessed Summoner, Translocationist, Time Elemental.

## BGA notification cheat-sheet (raw data)
- `piecePlayed` x,y,player,rank · `cardPlayed` being,x,y,rank,color_destroyed,rank_destroyed,additional_destroyed
- `pieceMoved` from_x,from_y,x,y,swap,color/rank_destroyed · `pieceDestroyed` x,y,color/rank_destroyed,titan
- `pieceUpgraded`/`pieceDowngraded` x,y,rank,id · `pieceConverted` x,y,newrank,player_id · `pieceRemoved` never takes a piece off the board: with n,player_id it is Gate of Oblivion's warp (destroyed pieces count double this turn); empty `{}` follows a destroy whose piece "counts twice and is removed permanently from the game" (out of the supply)
- `pieceCaptured` x,y (into stasis, off the board) · `pieceFreed` x,y,player_freed,rank_freed (back onto the board) · `piecePicked` x,y (lifted off the board)
- `gatewayChanged` · `taskClaimed` task_name,points,new_task · `retrieveTasks` current,next · `updateScore` player_id,diff · `legendSummoned`
- `retrieveCards` retrieve[] (name,type,type_arg,location_arg=player id) · `discardCard` to,card_id (`deckIdx_typearg` or `flare_N`),card · `cardDiscarded` (exchange) · `flarePlayed` flarenum
- `takeBack` / `takeBackCards` (undo/redo snapshots) · `piecesDiff` cards_<pid> = cards left in deck (its legendary/nonlegendary fields are NOT board counts)
- Deck index for card_id: Northern 0, Southern 1, Highland 2, Sylvan 3, Everfrost 4, Nethervoid 5, Etherweave 6, Legends 7.
- Board reconstruction from raw is fully consistent (checked 2026-12-02: every event's square, owner and rank match, and BGA's tally matches the board after every move in all 168 games). The importer stores a move's private notifications ahead of its public ones, so a `piecesDiff` describes the board *after* the move it's filed in, never mid-move.
- `piecesDiff` (private, one per player): `piecesdiff_vs_<color>` / `upgradeddiff_vs_<color>` = opponent's lead in pieces / upgraded pieces on the board (color = opponent's `chooseDeck` color); `flarenum` = the flare in that player's hand (−1 none); `activable` = flare usable, exactly when upgraded lead ≥ flare `heroic` (upper) or piece lead ≥ `total` (lower). `nonlegendary_`/`legendary_` are pieces left in supply.
- Board art: `https://x.boardgamearena.net/data/themereleases/current/games/tashkalar/231219-1430/img/board_HF.jpg`.

## Stats methods (see help.js for user-facing wording)
Expected win % shrunk toward player's overall rate (SHRINK=4); Lift ±; ridge logistic regression (Adj. value = coef × 25); win-probability model σ(a·lead + b·lead·t/10) → WPA, 2-turn WPA, Opp./Own next; length-stratified "Without it" (negative = worse without the card); effect placements credited via the action budget; Wilson intervals; charts are hand-built SVG.
User preferences learned: no "per game" column; "Split A–F" (not "Alex share"); every stats table sortable and filterable by player where sensible; creature table filterable by deck and rank.

## Commits
End commit messages with the attribution lines the session asks for.
