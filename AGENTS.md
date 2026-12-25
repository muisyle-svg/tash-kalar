# Tash-Kalar stats site: guide for agents

Static GitHub Pages site (no build step) tracking Tash-Kalar games between **Alex** (BGA "apeters", blue `--alex:#2f6fb3`) and **Furf** (BGA "furf", orange `--furf:#c0532a`).
Live: https://muisyle-svg.github.io/tash-kalar/ and a copy at https://garagegames.org/tash/. Repo: muisyle-svg/tash-kalar, push to `main`.

This file is loaded in full by every session: keep it under ~6 KB. Details live in `docs/`; read only the one the task needs.

## Rules that always apply

- **Never try to work around BGA's replay limit** (~170 log downloads per rolling 24 h). Don't probe other BGA endpoints. Imports run in the user's own logged-in browser.
- Only **High Form** games are recorded (no Deathmatch). DraftKalar games count in overall/live W–L.
- Suggestions and "Show how" only for a position loaded from a game and unchanged (`ckPristine()`); never for edited ones.
- By default the best move uses only what the player could know at the table, never the opponent's real hand.
- Card patterns/effects in `data/cards.json` come from the real cards. When Alex questions a move, first check the loaded position and the rule against the raw BGA data.
- Ranks are shown as **Common / Heroic / Legendary** (data: 0/1/2), never "level". Ignore player rating.
- Site text is written for any visitor: no references to conversations, no filler. New stats columns need a `HELP` entry.
- Keep paths relative (two addresses, each with its own localStorage).

## Where things are

| Task | Code | Read first |
|---|---|---|
| Stats, Analysis, Cards, Tracker, routes, saving | `assets/app.js` (one function per page/section) | docs/stats.md |
| Replay page, board editor, turn checks, artwork | `pageAnalyze` in app.js, `replay.js`, `checker.js`, `art.js` | docs/replay.md |
| Best move: search, rating, panel | `bestmove.js`, `bestMove()` in `solver.js` | docs/bestmove.md (one section) |
| Full game analysis (Replay tab) | `gameanalysis.js`, `data/analysis/`, `tools/game-analysis/` | docs/analysis.md |
| Card effects, legal moves, "possible?" answers | `solver.js` | docs/solver.md, docs/rules.md |
| Import, data files, BGA notifications | `bga-import.js`, `derive.js`, `data/` | docs/bga-data.md |
| Puzzle Mode (`#/puzzles`) | `puzzle.js`, `tutorial.js`, `puzzlemap.js` + `puzzlemap-art.js` (walkable map), `data/puzzles.json`, `tools/puzzles/` | docs/puzzles.md |
| Mekari playtest page (`#/mekari`, "Playtesting" in the menu) | `mekari.js`, `playlog.js` (recorded games), `data/mekari.json`, `tools/mekari/` | docs/mekari.md |
| Scoring, end of game, supply, schools | | docs/rules.md |
| Tuning, calibration | `tools/tune-bestmove/` | its README.md |

Script order in index.html: help, art, derive, replay, checker, bestmove, gameanalysis, xmas, puzzle, tutorial, app. Add game / Import / Settings are editor-only (`adminUnlocked()`: a GitHub token that can push).
`.github/workflows/garagegames.yml` tells the garage-games-guide repo to refresh its copy on every push to main (secret `GARAGEGAMES_DEPLOY_TOKEN`).
Google Sheet log: `1e0MXLjcWXx7ArNL_Vg4X1_vLFbzIDVcovoxzUxP_g68`, tab "Furf" (sheetId 0).

## Staying on task and saving tokens

- Do what was asked. Mention other problems in one line at the end instead of fixing them. Small fix = small diff.
- Never print whole files from `assets/` or `data/`: lines run to thousands of characters. Find the function (`grep -n "function name" assets/*.js | cut -c1-160`), then read that range, piped through `cut -c1-400` unless the full line is needed.
- Never read `data/raw`, `data/logs` or `data/games.json` directly (120 MB); query them with a short Node script that prints only the answer. Ignore `archive/` (old code kept for rollback).
- Docs: `grep -n "^##" docs/<file>.md`, then read one section.
- Batch related commands in one call. Send long output to a file and print a summary (pass/fail, counts, first difference).
- Match the test to the change. Text or layout: open the affected page. Solver or rating: a few affected turns, old against new. Re-rating every real turn (~15 min) or `tools/selfplay` only when Alex asks or the weights change.
- Don't repeat a check when nothing changed since it passed.

## Shipping a change

1. Test: serve the folder, open the changed pages with Playwright, no page errors, look at one screenshot if the layout changed.
2. After changing any script or style, bump the cache-buster: `v=$(date +%Y%m%d%H%M%S); sed -i "s|?v=[0-9]*\"|?v=$v\"|g" index.html` (open pages then offer a reload).
3. Commit with the attribution lines the session asks for and push to `main`. Alex's own clone needs a `git pull`.
4. Update the matching section in `docs/` when behaviour changed: what it does now and why, in a line or two. Replace what is outdated instead of adding to it. Nothing goes in this file unless every task needs it.
