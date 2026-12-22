# Best move suggestion (`assets/bestmove.js`, `SV.bestMove` in `assets/solver.js`)

Find a topic with `grep -n "^##" docs/bestmove.md` and read only that section. Dated notes say why something is the way it is; check them before undoing it.

## Overview and search

`assets/bestmove.js` — "Best move suggestion" panel on the checker (`bmPanelHTML`, `bmRun`, `bmResultHTML`, `bmSync`).
**Only for a loaded, unchanged position (`ckPristine()`), same rule as Show how.** `bmInfo(g, steps, i, peek)` builds what the player could know at the table: opponent's possible beings = their school's cards not yet seen summoned/pending/frozen (each 3/pool), legends = not yet summoned and not in your hand (each 2/pool), flare = any of the 11 others;
`peek` (checkbox, off by default) uses the opponent's real hand/flare instead. Also the next task (public), opponent deck count, your undrawn pool. The panel is a tab on the Replay page (`#az2bm`) with its own search size select (`BM_SIZES`:
Quick 0.5M/12 s, Normal 2M/45 s, Thorough 6M/2 min, Very thorough 15M/5 min; the result says what stopped it (`r.stop`: done / positions / time / table / fit, `bmStopText`) and how long it took; `CK.bmLimit`).
The search/scoring is `SV.bestMove(pos, info, {limit, ms})` in solver.js (`r.phases` = [phase, ms, nodes, ends] marks for debugging):
(a) every line depth-first if it fits 35% of the budget / 10% of the time; else (b) goal searches as seeds, together at most 60% of the search time left (unused time passes on; `solve(..., {deadline})` checks the clock every 1,024 positions):
Time Elemental if held, then destroy an enemy legend (`killLeg`) and summon a legend, then each task on offer and each being held;
(c) every way to finish the turn from each seed line's turn-level positions (refinement, so other squares around a seed get rated);
(d) a widening beam over turn-level positions starting from the start and the seed positions: a run keeps B positions per action and P per plan; the next run widens whichever cut something (by up to 2.5×, as far as the time/positions left allow;
`fit` when even 1.3× wouldn't fit); a run that cut nothing = every position expanded = complete.
Fixed 2026-12-15 (Alex: searches ended well before the time setting): only B used to grow, so once the per-plan cap was the only cut the same run was repeated dozens of times; seed windows could add up to more than the time setting; seed solves only checked the clock every 65k positions; the 30% kept for Time Elemental's extra turn is now given back when no line so far summons it.
The quick rating used to rank all end positions includes the opponent's task chances from the board (`oppTaskQuick`).
Game 222 turn 24: the Fire Dragon line that kills Furf's legend (6–4, 92%) needs the killLeg seed + refinement to be found on Normal; each end position × each claim (or none) is rated as a win chance: lead after the turn + expected gains of the remaining turns, normal with sd 1.3 per turn (fitted from score_seq: late-game gain ≈ 1.2/turn), turns left from who triggers (`win`); opponent's next turn = tasks left on offer (`placementsFor`: fewest common placements, computed directly per task type) + legends/beings near their pattern (`readyCost`) + average flare usability; your next turn = beings in hand/likely draws near their pattern + tasks within reach; small terms for upgraded pieces and cards cycled.

## Remembered suggestions and the search under way

Since 2026-12-21 (Alex: coming back to a position meant waiting again). A finished suggestion is saved in localStorage (`tk-bm-index` + one `tk-bm:<id>` each, newest 40, at most ~1.5M characters; one is ~50k) and shown by `bmRestore` whenever the panel is drawn for that position.
id = game/turn/step/"real hand" box; `sig` = hash of the site version, cards.json, the position, `bmInfo` and the played move, so a deploy, new cards or a re-import drops it. The latest search of a position replaces the saved one, whatever its size.
One search at a time (`bmJob`); stepping to another position lets it finish and be saved, starting another one stops it. `bmSetup` builds everything a search needs.

## Speed

Short turns spend 70–88% of the time in the summon previews, not the search (2026-12-21). Boards come from `newBoard()`: a plain array in Chrome, an Int8Array elsewhere (Safari/iPhone), because each engine copies its own kind faster; never `new Array(81)` (slow to copy in Chrome).
With that, the remembered `persist()` and the rewritten Isolation check, nine short turns in Chromium took 22–56% less time with identical suggestions. Removing repeated states inside previews by hashing was tried: slower.
To compare two versions fairly give both a node limit and a huge `ms` (results then don't depend on the clock), and time them in Chromium: Node's timings differ.

## Next-turn chances are measured, not guessed

(2026-12-08, from 4,897 real turns with each player's real hand, `tools/tune-bestmove/calibrate.js`): per-card summon chance: beings by pattern cost (`QB`, without/with a usable flare; far-off patterns are 0);
**legends by what the board lacks** (2026-12-15, Alex: a legend's chance must come from the board, not the turn number; a legend needs several pieces incl. upgraded ones, which a placement action can't make):
`patternGap(b, sg, name)` = for the closest placement, h = squares needing an upgraded piece (hu = of those, own commons that only need upgrading), e = empty squares needing a common, x = enemy pieces there; tables `LG0` (no usable flare, key h·hu·ex), `LGF` (usable flare, key h·ex), `LG2O`/`LG2M` (turn after next) measured by `tools/tune-bestmove/calibrate4.js` (e.g. 2 upgraded pieces short + 1 more piece: 0 of 895 summoned without a flare; 3+ upgraded short: 1 of ~1,700);
`CAL.leg` refit; the panel says what each legend needs ("needs 1 piece upgraded and 2 more pieces").
Per-card prediction is as good as the old cost bins (CV 0.1734 vs 0.1732); turns 1–2 now come out 0 from the empty board, board tasks by placements needed (`pTask`; by exact distance since 2026-12-18 (Alex:
Corner Chain showed ~1% on turn 1 although impossible): before, `placementsFor` was capped at 4 so every far task got the 4-placement rate; now k up to `KCAP` 20 (= blocked by enemy pieces): 4 → 1.8% (+13.5% with a usable flare), 5–6 under 1% and never for chains, 7+ 0, blocked 4% (chains 0); two-turn tables `t2k`: 8+ placements 0, blocked = old index 8; colour summoning tasks with ≤ 1 own piece and no being near its pattern 0.4% (1 of 233 real).
Re-rated all turns: log loss 0.5839, opponent task-point calibration unchanged), tasks needing beings or upgrades = chance of that claim when the player summons (`BM_COND`) × chance they summon at all, then the totals mapped onto real rates (`CAL`).

## Colour tasks by distance

(2026-12-15, Alex: colour play was valued too coarsely):
Red/Green/Color Conquest, Red/Green Legends and Rainbow Dominance get a distance (`colorKey`: conquest steps = missing pieces + 2 × missing upgraded pieces; legends = upgraded missing + legendary there; rainbow = upgraded pieces short) and the colour summoning tasks a readiness key (`summonKey`: beings ready, ≤ 1 action, on such a square via `readyCost(..., mask)`; the opponent's hand weighted by the chance they hold each card), with claim chances per key measured on real turns (`COLOR_P` t1/o2/m2, `SUMMON_P`, `tools/tune-bestmove/calibrate3.js`); used for both sides next turn, two turns ahead and in the quick pass; the panel says how far each is (`colorWhy`/`summonWhy` → `why`).
Before, any of these short of an upgrade was one flat "needs beings" chance. Next-turn task-point prediction improved (correlation 0.42 → 0.49 opponent, 0.26 → 0.31 you); outcome fit unchanged (noise).

## Two-turn plans

(2026-12-09, Alex's idea: what each side is "trying to do" without searching more turns): from the end position, each side's set-up for its turn AFTER next: board tasks by placements needed (`placementsFor(..., cap 8)`, tables `T2O`/`T2M`), tasks needing beings (`T2C`), legends by pattern cost (`L2O` pool-weighted for the opponent, `L2M` your hand); all measured on 4,920 real turns (`tools/tune-bestmove/calibrate2.js`).
The difference from average (`H2BAR`) × `hT`/`hL` is added on that turn and a share `hz` on each later turn, and also changes each side's points per turn in the turns-left estimate (both far from everything on offer → fewer points per turn → a lead lasts, stalling pays).
The quick pass includes the opponent's two-turn task set-ups so positions that break them get a full rating. Outcome fit:
CV log loss 0.5877 with or without them (they don't predict who wins better); on 40 sampled turns the suggestion changed in 10, player's plan matched 21 vs 18, top 3 28 vs 23. Panel: "Two turns ahead" line + `plans` factor.

## Time Elemental

(2026-12-09, Alex: one of the most important cards): real extra turns gained 1.82 points on average vs 0.63 for an ordinary turn (77 TE turns; TE player won 55).
`W.TE` = 1.2 extra points on top of a legend: opponent's TE chance next turn (`pTEo`) and in two turns (`te2o`, weighted by the chance they hold it: break up its pattern "just in case"), your own TE in hand valued 1.6 + TE in the next-turn list and `te2m`.
These terms alone improved the outcome log loss 0.5844 → 0.5831. When you hold TE: a `{summon: TE}` seed first (40% of the time), quick rating +MU+TE for lines that summon it, then for the best end position of up to 4 TE plans the extra turn is searched by a nested `bestMove` (`extraTurn`, `opts.noTE`, ≥25% of the time setting; board, hand, offer after the claim, points, supply known; the drawn cards unknown unless the draws empty the deck (`known`), their chance to be summoned at once added as `opts.mBonus`;
`info.endTrigMine` when this turn triggered the end: the extra turn can't re-trigger, then Rm=Ro=1). The TE position's rating = the extra turn's best (so two claims on consecutive turns count); unsearched TE positions are dropped.
Result `f.te` {labs, f, trace, known, drawBonus}; panel shows "Extra turn (Time Elemental)" in the plan text and its steps. Game 28 turn 19 (Normal): finds Alex's real flare + Tree Shepherd + TE line (97% vs 88% without TE); deep TE lines can need Thorough.

## Weights and flare values

Weights live in `BMW` (solver.js; `opts.W` overrides; result carries `W`, used by `bmFactors`): fitted 2026-12-08 to real outcomes by `tools/tune-bestmove/`; flares are valued by their usable halves (`FLARE_POW`, in common placements: opponent `oFlare` × expected value + `oKeep` × the part still usable if you gain 2 pieces back; own `meFl` × your usable value); discard actions are searched (`DISC_ANY`) and valued through the redraw chances, card flow and the deck-out trigger. How to rerun the tuning: `tools/tune-bestmove/README.md`.

## Returning cards

(2026-12-16, Alex: the discard action also lets you put any other cards back at the bottoms of their decks to dig; real games: 314 of 318 discard actions returned cards, ~3 each, mostly legends): in `full()`, after a discard action, each card left in hand (being, legend, the flare) goes back when the average replacement from its pool is worth more on that board (p × value by `cardP`/`cardVal`; flare by usable power) → `f.ret` {b, l, f}, plan text "discard X and return Y to the bottom of their decks" (`bmRetText`), end-of-turn line; not applied to `opts.rate` (the actual move already shows its returns).
Every position now also refills the hand to 3 beings, 2 legends and 1 flare (rulebook): missing legends are drawn from the legend pool (`legPool`), a played/returned flare is replaced by a random one (avg power, `meHold`).
Outcome fit unchanged (rate.js log loss 0.5835 vs 0.5834; weights kept); 40-turn agreement 36/20/31/35.

## Hell Hound goes back to the deck

(2026-12-21, Alex, game 228 turn 8): unless he destroys a legendary piece (or the deck is empty) his card goes to the bottom of your deck before the end-of-turn draw (`s.hh`, solver.js), so using him doesn't bring the deck running out closer.
`deckNow` = cards in the deck at the draw: used by the end trigger (best move and the "end of the game" check), turns left and the end-of-turn text. The card is also worth `RET_BACK.b` × `ltOf` (it may be drawn again); the deck stage ignores the extra card.
On later turns he is again one of the cards that can be drawn (replay event `back`, read by `bmInfo`, for both players). Checked on all 42 real plays: the rated deck count matches BGA's on all 23 turns he went back.

## Long-term card worth

(2026-12-16, Alex: there should be a hierarchy of what to discard/return; the discarded card is gone for good, returned ones can come back; cheap beings matter early, strong heroic ones later; e.g. Forest Ancient may be returned early but never discarded):
`CARD_LT[name]` = chance a kept card is summoned within the mover's next 3 own turns by deck stage (`ltStage`: 13+ / 8–12 / 0–7 cards left), `CARD_PTS` = task points on the turns it was summoned (+1 for a legend), both shrunk toward cards of the same kind, from `tools/tune-bestmove/calibrate6.js`;
`ltOf` = their product. `f.ltM` = kept cards + replacements drawn + `RET_BACK` (31% of returned beings, 27% of legends were drawn again later in real games) × (returned card − average draw); term `W.lt` × (ltM − `LTBAR`), factor `lt`.
Its weight fitted alone (0.188) leaves the outcome fit unchanged (0.5851): it orders discards/returns rather than moving win chances.
Returned cards go to the BOTTOM of their decks, so the replacements drawn now come from the rest (before, discarding a hard-to-summon card looked like it improved the next draws).
Real data (826 hand cards at discard actions): early (13+ cards left) 2-piece commons were kept 83% of the time, heroic 4–5-piece beings returned ~48%.

## The final turns

(2026-12-22, Alex: the last turns were rated like any other.)
- **Last turn of the game** (`pos.lastTurn`): only the final score, then upgraded pieces, then total pieces. Before, the material and cycled-cards terms were added to the score difference and could decide a tie. Matches the real winner on all 128 last turns in the data (16 ties on points). A win is searched for first (`solve` with goal `lead`); `r.final.noWin` = every way was looked at and none wins, and the panel says so (`bmFinalHTML`). Not claimed when Time Elemental is held, since `solve` ignores its extra turn.
- **Your last turn, opponent still to come** (`info.endTrig`): nothing for later turns counts (cards cycled, long-term worth, summon spots). The best positions are rated by `reply()`: 24 hands the opponent could hold, the same for every position, each searched for a win. P = 20% plain rating + 80% share of hands that don't win. Only positions tried with all 24 can be suggested. Limits are in positions, not time, so the same move always rates the same. On 144 real turns: log loss 0.227 → 0.200; with the real hand, a win found always happened (98 of 98).
- This makes a Quick search on such a turn take 15–30 s, longer with Etherweave.
- The turn that triggers the end keeps the cycled-cards term: without it the fit got worse (0.282 → 0.314), since the draws are for your one turn left.
- Only cards the deck still holds count as drawn (`endOf().drawn`; 2026-12-22, Alex): with 1 card left, playing 2 leaves one card fewer for your last turn. Before, the second card got the cycled-cards bonus and raised the chance of drawing each card. Rare in real games (10 of 194 triggering turns), fit 0.282 → 0.284 (noise), kept because it is how the draw works.
- The discard action's card isn't named in BGA's log, so a card the opponent threw away still counts as possible.

## Turns left

(`win()`): points still needed / points per turn and deck/1.3 are mixed between the two nearest whole numbers instead of rounded up (before, one card fewer in the deck after a turn-1 discard action could take a whole turn off the opponent's estimate;
Alex, game 226 turn 1). Outcome fit 0.5855 vs 0.5850 (noise); 40-turn agreement 36/19/31/35.

## Legends and flares sent back

(2026-12-16, Alex: when discarding, players almost always return their legends except Time Elemental or one they are very close to summoning, and their flare to dig for lower thresholds): measured by `tools/tune-bestmove/returns.js` on real discard actions: 77% of legends returned (Time Elemental 2%; patterns missing only commons 36–50%), 76% of flares (thresholds summing to 10: 91%, 7: 43%; usable now: 20%).
Rule in `full()`: legend worth `legW` = value × (2 × next-turn chance from the board + 2 × `CARD_LT` at this stage), returned unless above the legend pool's average + `RET_LM` (0.15); flare worth `flW` = each half's power × 0.5 per piece still short, returned unless above the other flares' average + `RET_FM` (0.05).
Matches the real choices for 81% of legends (returning all but Time Elemental: 84%) and 77% of flares (all: 76%), while keeping Time Elemental and near-complete legends as Alex describes. Beings still use the value rule above.
Only the search's own lines use it (outcome fit unchanged); 40-turn agreement 36/18/32/36.

## Early discard action vs board initiative

(2026-12-16, Alex: an early discard action gives up getting on the board; on game 226 turn 2 placing two pieces makes Charging Buck summonable next turn): real early turns: after a discard action the mover summoned on their next turn far less often (second player's first turn: 29% vs 68%), with equal win rates (selection: bad hands get discarded).
Four changes:
(1) the discard action's own draw has its own flow weight `W.flowD` 0.12 (fitted with `DISC=<returns rows> node fit.js`, vs `flow` 0.21: most draws follow a summon, so one weight credited a discard with a summon's momentum; rate entries take `disc`, `bmActual` sends it);
(2) turns until a deck runs out use 1.15 beings drawn per turn (measured) spread by sd 0.7 × √turns (`DECK_RATE`, `DECK_SD`), so far from the end one card barely moves who triggers;
(3) two-turn set-ups count in full on the turn after next and fade by `hz` per later turn (`persist`; before they added hz on every later turn, ~5× over early in the game);
(4) each plan keeps its best `KEEP_Q` 120 end positions by the quick rating, and for the 120 best plans (≤ 15,000 positions) they are re-ranked with your beings' readiness (`quickBeings`: best kept being's next-turn chance × value + half the second) before the cut to 40 for the full rating (the quick rating ignored your own hand, so the Charging Buck placements were never fully rated).
Outcome fit 0.5857 (was 0.5855; noise). Game 226: turn 1 now places D8 (50%) over the discard action (49%); turn 2 places D9 + D8 with Charging Buck ready (49.5%) over one placement + discard (48.8%).
Search speed unchanged (Quick on 222/24 and 123/23). 40-turn agreement 36/18/30/32.

## Flexible placements

(2026-12-16, Alex on game 226 turn 2:
C9 + D8 against the edge leaves fewer summoning spots and is easy to block; two pieces in a line in the middle keep more summons open, may set up a kill by summoning onto the enemy piece, a coloured square and Line Dominance): a being one placement short (cost 1) now gets its next-turn chance by how many placements would complete it (`spotCount(...)[1]`: 1 / 2–3 / 4–7 / 8+ → `OWN_B1` 28 / 32 / 36 / 38%, measured on real next turns by calibrate5.js; before one flat 35%).
`spotCount` also returns k0/k1 = spots whose summoning square holds an enemy piece: it made no difference to the chance (kills are valued by the summon previews).
The first, depth-first pass keeps up to 1,000 positions per plan (cut to `KEEP_Q` 120 if it doesn't finish), so a small complete search re-ranks every position with your beings' readiness (226 turn 2: the best two-placement position used to be cut before the full rating).
Outcome fit unchanged (rate.js log loss 0.5848, fit.js 0.5858). Game 226 turn 2 now places D8 + C7 (50.3%); rated directly, D6 + E6 50.2%, E5 + E4 49.9%, C9 + D8 49.3%, D8 + I6 49.2%. 40-turn agreement 36/17/30/32.
`bmActual` adds beings put back to the deck count (`retB`) for the deck-out check; `opts.rate` rates given end states without searching and returns `f.raw` features).

## What was actually played

(2026-12-10, Alex):
`bmActual` rebuilds the real end of the turn from the replay (board, cards kept from the start of the turn, pending/frozen/discard, flare if kept, the claim; a Time Elemental extra turn = the next turn number by the same player is included, an earlier claim counted as points); the worker rates it with `opts.rate` (same info, same model) → `r.actual`;
`bmActualHTML` shows what was played (with "Steps and end of the turn": one group per BGA move from the replay's plain-English log with the board after it, then `ckEndHTML` from the rating's `end` = `endInfo`, `opts.endInfo`), same plan or not (since 2026-12-16 by the search's plan signature `act.sig`, built from the replay's turn log: summons, discard action, warps, thaws, flare, number of placement actions, claim; before only summons + claim were compared, so a placement read as the same plan as a suggested discard action, Alex on game 226 turn 1), its win chance vs the suggestion, its rank among the rated plans (`planList`; since 2026-12-18 the played move is rated with the same accounting as the search's lines: cards returned by its discard action go in as hand + `ret` (rate entries take `ret`, full() uses it instead of the return rule), `disc` is sent, Forest Mystic/Kiskin extra draws = `pos.xd` (solver initState reads `pos.xd`/`done.xd`); a failed rebuild or rating is always shown, never dropped.
Game 227: turn 6 identical move = identical rating, turn 10 returns no longer counted as fresh draws), and `bmWhy` reasons either way (a higher-rated played move = the search missed it).

## Summon previews

(2026-12-16, Alex: two positions can both leave a being summonable, but only one leaves it a useful kill angle, a coloured square or a task):
`preview(b, sg, name, offer)` in solver.js = every way to summon that card next turn on the board the move leaves (unchanged in between), with at most one placement action first and every choice inside its effect (≤ 12k nodes per card); returns the best task value met on the offer, the best weighted kill (1/2/3 by rank) and whether it's a legend.
`previewSides` runs it for your kept cards and for every card the opponent might hold (hold-weighted; only cards ≤ 1.5 actions from their pattern; cached per board).
`PV` coefficients (`tools/tune-bestmove/fitpv.js` after rate.js) turn them into next-turn task points for each side, replacing eTask/eTaskMe:
R² opponent 0.236 → 0.271, you 0.096 → 0.121; outcome log loss unchanged. ~0.1–0.2 s per position, so only the best positions get it (`full(x, true)`): up to 3 per plan / 40, at least 10, in a reserved 10% of the time (`pvRes`), and until the best 5 are all previewed;
`opts.noPv` turns it off (the nested Time Elemental turn uses it); `opts.rate` (actual move, rate.js) previews too. Panel: "From this board…" in Your next turn + "Opponent's summons from this board" (`bmPvMine`, `bmPvOpp`).

## Threats to your pieces

(2026-12-16, Alex: count a few worst cases with a small weight, e.g. early on a lone piece that one of the cheap Imperial killers could hit from a single piece; late, an opponent position that, with one of the few cards they may still hold, destroys your legend and several pieces and takes a task): the opponent previews keep a list [hold chance, weighted kill, your legends destroyed, card] (`op.L`);
`threatOf(L)` = the expected damage of the WORST card they actually hold (independent holdings, sorted by damage):
`kx` weighted kill, `kl` your legendary pieces destroyed, plus the most dangerous card (`worst`, by chance × damage) and the cards that could destroy a legend (`legBy`).
Checked on 4,772 real turns (what the opponent really destroyed next turn): kx 2.8 → 2.5 real, 4.5 → 3.9; your legend destroyed 48% of the time when kl ≥ 0.5, 15% at 0 (lines previews don't see: flares, two summons).
Term `risk` = `W.kL` × kl + `W.kX` × kx added to the opponent's next turn (`oppNext`); positions without previews count as average (`KBAR`).
Outcome fit: neither predicts the winner better (fit.js CV 0.5858 → 0.5860 with both fitted: kX 0.045, kL 0.037); default-weight log loss 0.5854–0.5858 for kL 0.5–1, so kL = 1 (a destroyed legendary piece is a point) by structure and kX = 0.045 (fitted, small: e.g. a 1-in-6 Messenger kill of a lone piece costs 0.01 pt, so a foothold is still worth it).
Raw features `kx`, `kl`, `mL`, `pvOLst`. Panel line "Threats to your pieces" (`bmThreat`) and factor `threat`. Game 112 turn 22: Alex's real move left Deathbringer (60% that Furf held it) able to destroy 2 of his legends and pieces worth 8 (risk 1.45 pt);
Furf summoned it, claimed Heroic Devastation and won; the suggested Fire Dragon line (trigger at 9–5) avoids it.

## Board features

(2026-12-16, the second half of Alex's pick): tried on all 4,992 turns in the outcome fit, with the opponent's hand unknown: summon spots per card, pieces on coloured squares (plain/upgraded), contact with enemy pieces, 2×2 boxes, lines of 3, central squares, isolated pieces.
Only summon spots helped:
`spotCount(b, sg, name)` = [ready now, within one common placement]; term `W.spots` × (Σ your cards log(1 + ready spots), drawn cards by draw chance − Σ opponent's possible cards hold-weighted) = `f.spT`, factor `spots`, panel line "Summon spots".
CV log loss 0.5893 → 0.5875 with all weights refit (`BMW` 2026-12-16). Using the opponent's REAL hand for their spots looked better (0.5867) but is hidden information.

## Your own next turn

(2026-12-16, Alex: the board changes a lot between turns; a set-up is only worth what survives): before, your cards used the opponent's next-turn tables (no turn in between).
Now `OWN_B` (beings by cost; ready ones by number of ready spots 1 / 2–3 / 4+: 46 / 50 / 52%) and `OWN_L` (legends by gap; complete pattern 38% vs 57% for the opponent's immediate turn) are measured on the mover's real next turns (`tools/tune-bestmove/calibrate5.js`, which also prints survival: a ready being with 1 spot is still ready after the opponent's turn 48% of the time, 4+ spots 80%, a ready legend 42%).
Which end positions get the full rating (fixed 2026-12-15 after Alex's game 226 turn 16, where his Forest Wardens kill of the Cannon was never rated although the search was complete): each plan keeps its best 40 end positions by the quick rating (`KEEP`; duplicates = same quick value AND same board, before only the value was compared so different boards with tied ratings were dropped); 6 per plan (≤ 50 plans, `PER`) always get the full rating, then up to 40 per plan / 120 plans / 1,500 in all by quick rating while time is left (until the time setting; +30% of it when the search was complete).
A full rating is fast (~1,500 in 0.5 s). Confidence = from the win-chance gap to the next plan (plans = same cards/flare/claim/trigger, squares ignored), ×0.85 if the search was incomplete, capped 30–92%.
Checked on 55 sampled real turns: same claim as the player 87%, same beings + claim 53% (63% when confidence ≥ 80%), the player's plan among the top 7 in 89%.
