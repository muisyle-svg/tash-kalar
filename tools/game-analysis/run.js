/* Full game analysis without a browser window: node tools/game-analysis/run.js <game number> [...]
   Runs the site's own code (assets/gameanalysis.js) in headless Chromium and writes data/analysis/<table>.json. */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../..'), TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(path.join(ROOT, p), (e, d) => { r.writeHead(e ? 404 : 200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); r.end(e ? '' : d); }); }).listen(0);
(async () => {
  const b = await chromium.launch(), pg = await b.newPage(); pg.on('pageerror', e => console.error('page error:', e.message));
  await pg.goto(`http://localhost:${srv.address().port}/#/stats`); await pg.waitForFunction(() => S.cards && S.games.length);
  for (const n of process.argv.slice(2).map(Number)) {
    const t0 = Date.now(), A = await pg.evaluate(async n => { const g = S.games.find(x => x.n === n); return g && g.table ? gaRun(g, { workers: navigator.hardwareConcurrency }) : null; }, n);
    if (!A || !A.done) { console.error(`game ${n}: no analysis`); continue; }
    fs.mkdirSync(path.join(ROOT, 'data/analysis'), { recursive: true }); fs.writeFileSync(path.join(ROOT, `data/analysis/${A.table}.json`), JSON.stringify(A));
    console.log(`game ${n}: ${Object.keys(A.turns).length} turns in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  await b.close(); srv.close();
})();
