# Tuning the best move weights

Fits the weights of the best move win model (`BMW` in `assets/solver.js`) to real game outcomes.
Run from the repo root (Node + Playwright; output goes to `$TUNE_OUT`, default `/tmp/tune`):

1. `node tools/tune-bestmove/extract.js` — for every real turn of every full-data game: the position right after it,
   from the side of the player who just moved, what they knew (`bmInfo`), who won, and what each player did on the next turn.
2. `node tools/tune-bestmove/rate.js` — rates each position with the current model (`SV.bestMove(..., {rate})`) and stores
   the raw features (`f.raw`).
3. `node tools/tune-bestmove/fit.js [lambda]` — Nelder–Mead fit of the weights to the outcomes (log loss + L2 pull toward the
   current weights), 5-fold cross-validated by game; writes `W.json`.
3b. `node tools/tune-bestmove/calibrate.js` — next-turn calibration: for each real turn, the chance the model gave vs what the
   opponent really did (each card they held by pattern cost, each task on offer, and the totals: legend, being, task points).
   The tables `QB`, `QL`, `pTask`, `BM_COND` and `CAL` in solver.js come from this (rerun `rate.js` first for the totals).
4. `node tools/tune-bestmove/extract_turns.js 60` then `node tools/tune-bestmove/agree.js old` / `agree.js new <W.json>` —
   sanity check: how often the suggestion matches the claim / plan actually played on 60 sampled turns.

2026-12-08 result (lambda 0.002): CV log loss 0.6125 → 0.593 (score lead alone: 0.610), Brier 0.214 → 0.207;
agreement on 60 turns: claim 49 → 48, plan 27 → 29, player's plan in the top 3: 43 → 45 (noise level).

2026-12-08 (2): next-turn chances calibrated to real play (the old guesses gave e.g. a 4% legend chance on the opponent's
first turn, and overrated tasks 3 placements away 5×); refit: CV log loss 0.5898; agreement claim 47/60, plan 26/60, top 7 51/60.

2026-12-09: two-turn plan terms (`hT`, `hL`, `hz`; tables from `calibrate2.js`, run after `extract.js`). `FIX0=1 node fit.js` fits
the model without them for comparison. CV log loss 0.5877 with them, 0.5872 without (noise); the terms change which move is
suggested (10 of 40 sampled turns), so whether they help is for self-play to decide (match plans on vs `{hT:0,hL:0,hz:0}`).

2026-12-15: colour tasks by distance (`calibrate3.js`, run after `extract.js`; prints `COLOR_P` / `SUMMON_P` for solver.js).
Red/Green/Color Conquest by steps (missing pieces + 2 × missing upgraded pieces), Red/Green Legends by upgraded pieces
missing + legendary there or not, Rainbow Dominance by upgraded pieces short, colour summoning tasks by beings ready on
such squares (the opponent's hand by the chance they hold each card). Before, all of these short of an upgrade were one flat
"needs beings" chance. `CAL.oTask` / `CAL.meTask` and `H2BAR` refit to match (`eTaskOppRaw` / `eTaskMeRaw` in `f.raw`;
`fit.js` now reads `H2BAR` from solver.js, `OLDBAR=1` for older features). Next-turn task points: correlation with what
really happened 0.419 → 0.486 (opponent), 0.264 → 0.310 (you). Outcome CV log loss 0.5866 → 0.5890 with the current
weights (0.5887 refit; noise level, weights kept). Agreement on 40 sampled turns: claim 36 → 36, plan 20 → 18, top 3 29 → 31.
2026-12-15: legend chances from what each legend's pattern lacks on the board (`calibrate4.js` → `LG0`/`LGF`/`LG2O`/`LG2M`; replaced a short-lived first-three-turns rule). `CAL.leg` refit from `f.raw.pLegRaw` vs `nextB.leg`; `H2BAR.lo/lm` = mean `l2o`/`l2m`. Outcome fit unchanged (CV 0.5896 default weights; noise); weights kept.
2026-12-16: summon previews (solver `preview`): `rate.js` then `fitpv.js` prints `PV` (next-turn task points from the old estimate + preview features). Re-rating all turns with previews takes ~15 min.

2026-12-16: long-term card worth (`calibrate6.js`, run after `extract.js`; prints `CARD_LT` and `CARD_PTS` for solver.js): the chance a
kept card is summoned within the mover's next 3 own turns, by deck stage, and the task points on the turns it was summoned. Term
`lt` × (`ltM` − `LTBAR`); `fit.js` computes `LTBAR` from feat.json. Fitted with every other weight fixed (`FIX=<all other keys>
node fit.js 0.0001`): lt = 0.188, CV 0.5851 → 0.5851 (orders discards/returns, doesn't predict the winner better). A full refit
with lt free came out worse in CV (0.5869), so the other weights were kept. Turns left in `pred` (as in solver.js `win()`) are now
mixed between the two nearest whole numbers; `SMOOTH=0` gives the old rounding up (default-weight log loss 0.5850 vs 0.5855),
`SPR=<x>` spreads them further (0.1–0.5 all worse); `ONLYLL=1` prints the default-weight log loss and stops.

2026-12-16 (2): `DISC=<rows json from returns.js>` marks real turns with a discard action and fits its draw separately (`flowD`
0.12 vs `flow` 0.21, other weights fixed; CV unchanged). Deck run-out in `pred` now uses `DR` (1.15 beings drawn per turn,
measured) and `DS` (0.7 × √turns spread); two-turn set-ups fade geometrically by hz (`LIN=1` = the old linear share).
Default-weight log loss 0.5857 (linear 0.5859). Refitting hT/hL/hz with everything else fixed made CV worse (0.5872–0.5874), so
they were kept.

2026-12-16 (3): threats to your pieces (`kL`, `kX`): `fit.js` reads `kx`/`kl` from `f.raw` (or computes them from `pvOLst`, the
opponent previews' [hold chance, weighted kill, legends killed] per card) and `mL` (from samples.json if missing); `RISK=1` adds
`kL`/`kM`/`kX` at 0 so they can be fitted (`RISK=1 FIX=<all other keys> node fit.js 0.0001`). CV 0.5858 → 0.5860 (noise; fitted
kL 0.037, kX 0.045). Shipped kL = 1 (a legendary piece is a point; default-weight log loss 0.5858), kX = 0.045.
