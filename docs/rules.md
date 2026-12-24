# Game rules that matter for stats and the solver

- Board 9×9 with cut corners. Display row 1/9: cols 3–7; rows 2/8: cols 2–8; rows 3–7: cols 1–9.
- **BGA coords → display: col = x, row (from the top) = y** (BGA's y counts DOWN from the top).
  Verified 2026-12-02 against all 298 colour-task claims (Red/Green Conquest, Color Conquest, Red/Green Legends): the board at each claim meets the task with this mapping and fails it with any flip. An earlier `row = 10 − y` was wrong (board shown upside down).
- Red squares (col,row): (4,2) (5,5) (8,6) (3,8). Green: (3,3) (7,3) (9,4) (1,5) (6,8).
- Scoring (rulebook): task points (never lost) + 1 per **legendary piece** on the board (summoned legend or upgraded piece; stops counting when destroyed, downgraded or put in stasis) **− 2 while the player has an Etherweave pending being**.
  Computed in derive.js (`rawBoardApply`, `rawPendingApply`, `rawLegends`) and replay.js (`rpScore`); matches all 102 BGA final scores of full-data games that ended on points.
  BGA's running score (`takeBack` snapshots) leaves the pending penalty out but otherwise matches the board formula in all 2,189 checks. The old event-based sum (legends summoned + updateScore) missed downgrades;
  `score_seq`/`leg_seq` were recomputed on 2026-12-02.
- Endgame trigger (rulebook): checked only at the END of a turn — either player at 9+ points, or either player drew the last card of their deck.
  The player whose turn it was becomes the "last player": the opponent gets one final turn, then the last player gets one more. Losing points never un-triggers.
  Ties: more upgraded pieces on the board wins; if still tied, more pieces on the board in total (Alex; all 16 tied games in the data agree, 6 of them tied on upgraded pieces too).
  The checker's "take the lead" on the last turn (`pos.lastTurn`) uses these tiebreakers.
- Rulebook facts used by the log/flare code: invoking a flare is not an action, max 1 per turn, not while an action is resolving; meeting both criteria gives both effects, upper first, criteria checked when invoked.
  Summoning onto a piece (same or lower rank) destroys it as part of the summoning, not the effect. The discard action (discard 1 being, optionally return cards to deck bottoms) costs an action, max 1 per turn. Tasks: claim max 1, only at the end of your turn.
  Supply: 17 common/heroic + 3 legendary pieces each; effects that need a piece fail when the supply is out.
  Placing works too: with no common/heroic piece left, the action begins by picking up one of your own from the board (full rules). Only Puzzle Mode offers it (`s.pu`, set in `PZE.start`); the checker, best move and Playtesting page do not.
  A summon still works with no piece of its type in the supply: you pick up one of your own pieces of that type from the board, never one of the pattern's pieces (BGA `piecePicked` right before `cardPlayed`; 18 real legend summons with all 3 legendary pieces on the board, none for common/heroic).
  Solver: `spares`/`spareSqs`, one state per piece that could be picked, `lab[3]` = the square (step text "Pick up …"); before 2026-12-16 it summoned anyway and showed a 4th legendary piece (Alex spotted it).
  Re-check: all 702 real legend summons unchanged (15 with 3 legends already on the board still possible).
  Pieces removed from the game (`pieceRemoved {}` after a destroy) and pieces in stasis (Merchant of Time) are neither on the board nor in the supply (Alex, 2026-12-16): replay steps carry `supply` (BGA's piecesDiff `nonlegendary_`/`legendary_`, per player [NL, L]) and `removed` (per player [NL, L]); supply + on board + in stasis + removed = 17 / 3 in every step of every game (checked).
  The checker keeps `CK.cap` = `ckCapOf(step, p)` (17/3 minus removed minus in stasis, per side) and `ckPos()` sends `supply: ckSupplyFrom(board, cap)` (so edited boards still get the right supply); `bmActual` does the same for the end of the turn;
  `preview()` gets the end position's supply (before, previews started with a full supply). Before, loaded turns assumed 3 minus those on the board.
- Action budget: 2 actions per turn (1 on the game's first turn), + actionGained. BGA's `actionLost` (always logged on the mover's turn) means two things: Demon of Sloth (the mover spends an action;
  BGA's own log line "lazed away an action") or a downgraded **Everfrost Sentinel** (the OTHER player has 1 less action on their next turn).
  The replay writes the Sentinel one as "X took an action from Y: 1 less action on their next turn" (only inside the Sentinel's effect);
  `ckLostActions(steps, i, p, o)` counts them over the opponent's steps since p's last turn and the checker loads base − that (before 2026-12-16 every loaded turn had 2 actions: Alex, game 112 turn 22).
  All 40 real Sentinel action losses check out (the victim never used more than 1 action). The solver marks the Sentinel's downgrade branch `s.al` (cloned, hashed; `pos.al` / `pos.done.al` for actual moves and mid-turn loads;
  `bmActual`, extract.js set it); bestMove's `full()` multiplies the opponent's next turn by `AL_F` (tasks 0.5, legends/TE/pending 0.4, beings and threats 0.8; measured on those 40 turns: task points 0.23 vs 0.58 predicted, a summon 58% vs 78%, a legend 5% vs 20%, shrunk toward 1), the quick ratings by `AL_F.b`; panel line under the threats.
  Before, the search saw the downgrade only as losing an upgraded piece. `tools/held-killers.js` uses the same count (1 held-killer record falls on such a turn, res "discarded").
- Time Elemental grants an immediate extra turn; "Time Elemental+" stats fold the extra turn's effects into it. In `turn_seq` a lowercase letter = extra turn.
- Tasks: 3 on offer + a "next"; claiming one moves "next" into the offer and reveals a new next. Task stats must account for which tasks were actually on offer.
- **Etherweave** (rulebook): a warp effect can be played on any turn but your first, before/after any action (not during another effect), costs no action and needs no pattern.
  The card becomes your **pending being** (kept on top of your deck, not in it; counts as one of your 3 cards; can't be removed with the discard action). Only one pending being at a time; while you have one you can't play another warp from hand.
  Summoning it is a normal action; it stops being pending when summoned, returned to hand (`pendingMoved`) or discarded (Paradox Worm). **−2 score while pending**, including for the end-of-turn trigger check.
  A copied warp (`warpPlayed` copy:true) is not a warp from hand and makes nothing pending. Swaps don't destroy. Merchant of Time's stasis piece is off the board: not counted for flares or legendary points.
  Gate of Oblivion's warp: each destroyed piece counts double (triple if used twice) for tasks.
- **Everfrost** (rulebook): a being's frozen effect is stored face up after its summon (even if the being was destroyed by its own effect); thawing it costs no action, same timing as a flare, then the card is discarded.
  Only 1 frozen effect in play: summoning another forces discarding one of the two (`discardFrozen`/`frozenInPlay`). "Remove a piece from the game" = the piece leaves the supply for good (`pieceRemoved {}`).
  Converting your piece to an enemy colour counts as destroying your own piece (BGA logs it as destroy + place).
- **Nethervoid** (rulebook): one Gateway per player, a marked common/heroic piece (`gatewayChanged`; x=-1 = no Gateway).
  The next Nethervoid being summoned becomes the Gateway if there is none, if it's summoned onto the Gateway, or if it outranks a common Gateway.
  Destroying, converting or upgrading it to legendary removes the mark; legends never become the Gateway. "Toward the Gateway" = distance must decrease.
- Key cards (user's list): Summoner, Ritual Master, Forest Ancient, Everfrost Sentinel, Demon of Greed / Possessed Summoner, Translocationist, Time Elemental.
