/* Looks for puzzle material: searches real turns completely and lists the goals that few of the possible turns meet.
     node tools/puzzles/mine.js [part] [parts] [seconds] [positions per turn] [out.json] [game:turn,... only these]
   The turns that took the most undos come first: there a player tried many ideas before finding the one that was played.
   Rows: ends = positions the turn can end in, wins = different boards that meet the goal, min = fewest actions in a solution,
   needs = what every solution found does: more (gain an action), flare (use a flare not usable at the start), own (lose a piece of your own), over (summon
   onto your own piece). Tasks that were not on offer are marked with *; all = false: the search was cut short. */
'use strict';
const fs = require('fs'), { games, SV, E, positions, everyEnd, planOf, Seen } = require('./lib.js');
const [part, parts, secs, cap, out] = [+(process.argv[2] || 0), +(process.argv[3] || 1), +(process.argv[4] || 60), +(process.argv[5] || 1500000), process.argv[6] || 'puzzle-candidates.json'];
const MAX = 300, NEEDS = ['more', 'flare', 'own', 'over'], total = p => p.pos.actions, mine = s => s.b.reduce((a, v) => a + (v > 0), 0);
(async () => {
  const undo = new Map(); for (const g of games) (g.undo_seq || []).forEach((u, i) => undo.set(g.n + ' ' + (i + 1), u));
  const only = process.argv[7] && process.argv[7].split(',').map(x => x.replace(':', ' '));
  const best = [...undo].filter(x => only ? only.includes(x[0]) : x[1] >= 5).sort((a, b) => b[1] - a[1]).filter((_, i) => i % parts === part), rows = [], seen = new Seen(only ? 24 : 23), stop = Date.now() + secs * 1000; let done = 0, cut = 0;
  for (const [key, undos] of best) {
    if (Date.now() > stop) break; const [n, turn] = key.split(' ').map(Number), [p] = await positions([n], [turn]); if (!p || total(p) < 1) continue; done++;
    p.pos.hand = p.pos.hand.filter(c => c !== 'Time Elemental'); // its extra turn is not supported
    const s0 = SV._.initState(p.pos), J = SV.judge(p.pos, {}), gain = E.gained(p.pos), ready = SV.flareReady(p.pos) || {};
    const open = Object.keys(SV.TASKS).filter(t => !SV.TASKS[t](s0)), found = new Map(); let ends = 0;
    const hit = (k, s, trail, labs) => {
      let g = found.get(k); if (!g) found.set(k, g = { b: new Set(), plans: new Set(), min: null, need: 15 }); if (g.b.size > MAX) return;
      let m = 0; for (let i = 1; i < trail.length; i++) { const a = trail[i - 1], t = trail[i], l = t.lab; if (t.act > a.act) m |= 1; if (l && l[0] === 'flare' && !ready.upper && !ready.lower) m |= 2; if (l && l[0] === 'summon' && a.b[l[2]] > 0) m |= 8; if (mine(t) < mine(a)) m |= 4; }
      g.b.add(Array.from(s.b).join('')); g.plans.add(planOf(labs)); g.need &= m; if (!g.min || labs.length < g.min.length) g.min = labs.slice();
    };
    const all = everyEnd(p.pos, cap, (s, trail, labs) => {
      ends++; const x = ['']; if (s.sm[4] > 0) x.push('+legend'); if (s.d[2] > 0) x.push(...x.map(y => y + '+kill'));
      for (const t of open) if (SV.TASKS[t](s)) for (const y of x) hit((p.pos.offer.includes(t) ? '' : '*') + t + y, s, trail, labs);
      if (x.length === 4) hit('+legend+kill', s, trail, labs); if (p.pos.lastTurn && J.ahead(s)) hit('win', s, trail, labs);
      for (let k = gain(s); k >= 3; k--) hit('points ' + k, s, trail, labs);
    }, seen);
    if (!all) cut++;
    for (const [goal, g] of found) if (g.b.size <= MAX) rows.push({ n, turn, undos, all, goal, ends, wins: g.b.size, plans: g.plans.size, min: g.min.length, needs: NEEDS.filter((_, i) => g.need >> i & 1), shortest: planOf(g.min) });
  }
  rows.sort((a, b) => a.wins / a.ends - b.wins / b.ends); fs.writeFileSync(out, JSON.stringify(rows)); console.log(`${done} of ${best.length} turns searched (${cut} only in part), ${rows.length} rows -> ${out}`);
})();
