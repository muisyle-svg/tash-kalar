/* Looks for puzzle material: searches real turns completely and lists the goals that few of the possible turns meet.
     node tools/puzzles/mine.js [part] [parts] [seconds] [positions per turn] [out.json]
   Turns with a usable flare and last turns come first. Rows: ends = positions the turn can end in, wins = different boards that meet the goal. */
'use strict';
const fs = require('fs'), { games, SV, positions, everyEnd, planOf, Seen } = require('./lib.js');
const [part, parts, secs, cap, out] = [+(process.argv[2] || 0), +(process.argv[3] || 1), +(process.argv[4] || 60), +(process.argv[5] || 600000), process.argv[6] || 'puzzle-candidates.json'];
const MAX = 400, stop = Date.now() + secs * 1000;
(async () => {
  let ps = (await positions(games.filter(g => g.type === 'bga').map(g => g.n))).filter(p => p.pos.actions > 0 && !p.pos.hand.includes('Time Elemental') && Object.keys(p.pos.board).length >= 10);
  const rank = p => { const f = p.pos.flare < 0 ? null : SV.flareReady(p.pos); return (p.pos.lastTurn ? 3 : 0) + (f ? 1.5 * (f.upper + f.lower) : 0) + (p.n * 7919 + p.turn * 104729) % 1000 / 400; };
  ps = ps.map(p => [rank(p), p]).sort((a, b) => b[0] - a[0]).map(x => x[1]).filter((_, i) => i % parts === part);
  const rows = [], seen = new Seen(); let done = 0;
  for (const p of ps) {
    if (Date.now() > stop) break; done++;
    const off = p.pos.offer.filter(t => SV.TASKS[t]), s0 = SV._.initState(p.pos), open = off.filter(t => !SV.TASKS[t](s0)), J = SV.judge(p.pos, {}), found = new Map(); let ends = 0;
    const hit = (k, s, labs) => { let g = found.get(k); if (!g) found.set(k, g = { b: new Set(), plans: new Set(), min: null }); if (g.b.size > MAX) return; g.b.add(Array.from(s.b).join('')); g.plans.add(planOf(labs)); if (!g.min || labs.length < g.min.length) g.min = labs.slice(); };
    const all = everyEnd(p.pos, cap, (s, trail, labs) => {
      ends++; const extra = ['']; if (s.sm[4] > 0) extra.push('+legend'); if (s.d[2] > 0) extra.push(...extra.map(x => x + '+kill'));
      for (const t of open) if (SV.TASKS[t](s)) for (const x of extra) hit(t + x, s, labs);
      if (extra.length === 4) hit('+legend+kill', s, labs); if (p.pos.lastTurn && J.ahead(s)) hit('win', s, labs);
    }, seen);
    if (all) for (const [goal, g] of found) if (g.b.size <= MAX) rows.push({ n: p.n, turn: p.turn, goal, ends, wins: g.b.size, plans: g.plans.size, shortest: planOf(g.min) });
  }
  rows.sort((a, b) => a.wins / a.ends - b.wins / b.ends); fs.writeFileSync(out, JSON.stringify(rows)); console.log(`${done} of ${ps.length} turns searched, ${rows.length} rows -> ${out}`);
})();
