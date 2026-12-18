# Replay page before the 2026-12-18 layout change

On 2026-12-18 the layout tested at `#/replay2` (hands side by side, tasks under the board, flare/score options folded,
best move and turn check as tabs, suggestion and actual move compared side by side, "Why" as stat cards) became the
Replay page, and `#/replay2` now redirects to `#/replay`.

These are the four files as they were just before (commit e186858): in them `pageAnalyze(n, t, card)` without `v2`
still draws the old layout and `#/replay2` draws the new one. To roll back, copy them over `assets/` and bump the
cache-buster in index.html. Not loaded by the site.
