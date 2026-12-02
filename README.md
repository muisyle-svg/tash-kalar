# Tash-Kalar

Game history, stats, card reference and an in-game card tracker for Tash-Kalar games between Alex (BGA: apeters) and Furf.

Live site: https://muisyle-svg.github.io/tash-kalar/

## What's here

| Path | Contents |
|---|---|
| `index.html`, `assets/` | The site (plain HTML/JS, no build step) |
| `data/games.json` | Every game: BGA, live and DraftKalar. `players` maps BGA usernames to names. |
| `data/logs/<table>.json` | Full BGA move log per game. Each line is `[move, time, player, action, detail, undone, text]`; `undone = 1` marks tries that were taken back with BGA's undo button. |
| `data/cards.json` | Decks, Legends, Flares and Tasks. Card effects missing here are filled in automatically from BGA's card text when a game using that card is imported. Add `"image": "<url>"` to a card to show your own picture. |
| `data/raw/<table>.json` | Everything else BGA logged for that game (exact scores, piece counts and deck sizes, positions, whose piece was destroyed, tasks on offer), from imports since 1 Dec 2026 |
| `bga-import.js` | The import tool that runs on boardgamearena.com |

## Adding games

- **BGA game:** open the finished game on boardgamearena.com and click the *TK import* bookmark (set it up from the site's Import page), then press *Save to GitHub* on the site.
- **Live game:** use *Add game* on the site.

Saving needs a fine-grained GitHub token with *Contents: Read and write* on this repo, entered once on the site's Settings page. It is stored only in that browser.

## History

Games 1–220 were imported on 2026-12-01 from BGA logs and the original Google Sheet. 48 of the older BGA games (marked `undo_checked: false`) still include undone tries in their logs until they are re-imported.
