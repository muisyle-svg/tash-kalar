# Archive: Games list, Game page and Task checker (before the Replay page)

On 2026-12-10 the separate **Games** list (`#/games`), **Game page** (`#/game/<n>`: replay + log) and **Task checker** (`#/checker`) were replaced by one **Replay** page (`#/replay/<n>[/<turn>[/<card>]]`), and the games list moved to Stats → Games.

These files are the site's code exactly as it was just before that change (commit `1699b38` on `main`). They are kept for reference only: they are not loaded by the site, and opening this folder's `index.html` won't work (its data paths point at `data/` next to it).

Where the old pages live in these files:
- `app.js`: `pageGames()` (Games list), `pageGame(n)` (Game page), `pageAnalyze` (the test version of the Replay page), `route()`.
- `checker.js`: `pageChecker()`, `ckGameBar` / `ckWireGameBar` (game and turn bar), `ckScoreboard`, the stand-alone layout at the end of `ckRender`, the ← → key handler.
- `replay.js`, `bestmove.js`, `style.css`, `index.html` (nav with Games and Checker).

To roll back completely: `git checkout 1699b38 -- index.html assets/` then commit (and bump the cache-buster), or `git revert` the commit that introduced the Replay page.
