/* The batch `wild` (wild.json): turns far too long to try every line, so a beam search over whole plays looks for a solution, and for a
   shorter one than the stored line. A line is stored as `sol` in wild.json; make.js plays it back.
     node tools/puzzles/wild.js <id> [width] [randomness] [cap per play]     prints a line and its keys when it finds one */
'use strict';
const { SV, E, posOf, EVERY } = require('./lib.js'), { initState, successors, hash, NEI, SQS } = SV._;
// The solver's hash caps some counters that matter here (legends summoned, flares played).
const key = s => { const h = hash(s); return (h[0] ^ Math.imul(s.sm[4] * 31 + s.sm[0] * 7 + s.fp + 1 + s.wp * 211 + s.wm * 8191 + s.th * 307 + (s.kn ? 401 : 0) + (s.d[0] + s.d[1] + s.d[2]) * 1009, 0x9e3779b1)) * 2097152 + (h[1] >>> 11); };
// Every position after one more play (a summon, a placement, a flare... with its whole effect). node = {s, up: node before, via: states in between}.
function plays(node, cap = 3000) {
  const out = [], seen = new Set(); let n = 0;
  const go = (s, via) => { if (++n > cap) return; const k = key(s); if (seen.has(k)) return; seen.add(k); if (!s.q.length) { out.push({ s, up: node, via: [...via, s], n: node.n + 1 }); return; } for (const t of successors(s, {})) go(t, [...via, s]); };
  for (const t of successors(node.s, {})) { n = 0; go(t, []); } // the cap is per play
  return out;
}
const trailOf = node => { const l = []; for (let x = node; x.up; x = x.up) l.unshift(...x.via); let r = node; while (r.up) r = r.up; return [r.s, ...l]; };
// ok(s) = goal met; score(s) = lower is better, null = give up on it; group(s) = at most `per` positions of a kind stay in the beam. Returns the first (shortest) line, or null.
function beam(pos, ok, score, { width = 300, depth = 20, cap, group, per = 20, log, rnd = 0 } = {}) {
  let front = [{ s: { ...initState(pos), pu: 1 }, up: null, via: [], n: 0 }]; const seen = new Set(); let best = null;
  for (let d = 0; d < depth && front.length; d++) {
    let next = []; const keep = group ? Infinity : 20 * width;
    for (const x of front) for (const y of plays(x, cap)) { if (ok(y.s)) return y; const k = key(y.s); if (seen.has(k)) continue; seen.add(k); const v = score(y.s); if (v == null) continue; y.v = v + (rnd ? Math.random() * rnd : 0); next.push(y); if (next.length > keep) next = next.sort((a, b) => a.v - b.v).slice(0, width); }
    next.sort((a, b) => a.v - b.v); if (group) { const m = new Map(); front = []; for (const y of next) { const g = group(y.s), c = m.get(g) || 0; if (c < per) { m.set(g, c + 1); front.push(y); if (front.length >= width) break; } } } else front = next.slice(0, width);
    if (log && front[0]) log(d + 1, front[0], next.length); if (front[0] && (!best || front[0].v < best.v)) best = front[0];
  }
  return { best };
}
const text = node => { const l = []; for (let x = node; x.up; x = x.up) { const a = x.via[0].lab; l.unshift(a.map((v, i) => i && typeof v === 'number' && a[0] !== 'flare' ? 'ABCDEFGHI'[v % 9] + (9 - Math.floor(v / 9)) : v).join(' ')); } return l.join(' > '); };
// How far a position is from each kind of goal: lower is better.
const { RED, GREEN, placements } = SV._, sum = (s, f) => { let n = 0; for (const i of SQS) n += f(s.b[i], i); return n; };
const lead = s => [sum(s, v => -Math.sign(v)), sum(s, v => Math.abs(v) > 1 ? -Math.sign(v) : 0)];
const FAR = {
  // Enemy pieces left, less what your own pieces and prepared effects are worth.
  clear: s => sum(s, v => v === -1 ? 1 : v === -2 ? 1.6 : v === -3 ? 3 : 0) - Math.min(16, sum(s, v => v > 0 ? [0, 1.2, 2.2, 2.5][v] : 0)) - (s.poss ? 4 : 0) - (s.en ? 1.5 : 0),
  flares: s => { const [d, u] = lead(s); return -3 * s.fp - 2 * sum(s, (v, i) => v > 0 && (RED[i] || GREEN[i]) ? 1 : 0) - Math.min(d, 6) - 1.2 * Math.min(u, 4); },
  legsummons: s => -6 * (s.sm[4] + s.act) - s.hand.filter(n => placements(s, n).length).length - sum(s, v => v > 1 ? .5 : v > 0 ? .2 : 0),
  // Pieces left over if the Blood Shaman ended the turn on a red square, destroying himself and every common piece around him.
  empty: s => {
    const gone = new Set(s.bomb >= 0 ? [s.bomb, ...NEI()[s.bomb].filter(j => Math.abs(s.b[j]) === 1)] : []), c = i => !s.b[i] || gone.has(i) ? 0 : Math.abs(s.b[i]) > 1 ? 2 : 1; let best = SQS.reduce((n, i) => n + c(i), 0);
    if (s.hand.includes('Blood Shaman')) { const at = new Set(placements(s, 'Blood Shaman').map(x => x[0])); for (const r of SQS) if (RED[r]) best = Math.min(best, 1 + (at.has(r) ? 0 : 2.5) + SQS.reduce((n, i) => n + (i === r || (NEI()[r].includes(i) && c(i) === 1) ? 0 : 2 * c(i)), 0)); }
    return best;
  },
};
FAR.bombs = s => { const near = s.bomb >= 0 ? NEI()[s.bomb] : [], hit = v => near.filter(j => s.b[j] === v).length; return sum(s, v => v < 0 ? 1 : 0) - hit(-1) - .6 * Math.min(6, sum(s, v => v > 0 ? 1 : 0) - (s.bomb >= 0 ? 1 + hit(1) : 0)) - 1.5 * s.act; };
const sqOf = k => { const [c, r] = k.split(',').map(Number); return (r - 1) * 9 + c - 1; }; // 'column,row' as in `board`
const posWild = k => ({ ...posOf(k.board, k.hand === 'all' ? EVERY : k.hand, k.acts, (k.flares || [-1])[0], null), ...(k.flares && k.flares.length > 1 ? { flares: k.flares.slice(1) } : {}), ...(k.runner ? { runner: sqOf(k.runner), exit: sqOf(k.exit) } : {}) });
// The measures of the later puzzles: what counts for the goal, actions left, cards that could be summoned now and your own pieces.
const ready = s => new Set([...s.hand, s.pend].filter(c => c && placements(s, c).length)).size, foes = s => sum(s, v => v === -1 ? 1 : v === -2 ? 1.7 : v === -3 ? 3 : 0), own = s => Math.min(14, sum(s, v => v > 0 ? [0, .5, .9, .9][v] : 0)), kills = s => s.d[0] + s.d[1] + s.d[2], red = s => s.gw >= 0 && RED[s.gw];
Object.assign(FAR, {
  guns: s => foes(s) - own(s) - 1.2 * s.act - .3 * ready(s),
  beings: s => -2 * s.sm[0] - 3 * s.act - .7 * ready(s) - .5 * own(s),
  convert: s => 1.5 * foes(s) - sum(s, v => v > 0 ? 1 : 0) - 1.6 * s.act - .3 * ready(s),
  thaws: s => -4 * s.th - (s.frozen ? 3 : 0) - 3 * s.act - .7 * ready(s) - .4 * own(s),
  demons: s => -3 * s.sm[0] - 3 * s.act - .8 * ready(s) - .4 * own(s) - (red(s) ? 1.2 : 0) + (s.gw < 0 && s.sm[0] ? 1 : 0),
  warps: s => -3 * s.wp - 3 * s.act - .7 * ready(s) - .4 * own(s),
  bulls: s => foes(s) - 1.3 * own(s) - 1.2 * s.act - 2 * ready(s),
  stampede: s => foes(s) - Math.min(9, sum(s, v => v > 0 ? [0, .5, 1.3, 1.1][v] : 0)) - 1.6 * s.act - .35 * ready(s) - (s.hand.includes('Hell Bull') && placements(s, 'Hell Bull').length ? 2 : 0),
  peace: s => s.kn ? null : -sum(s, (v, i) => RED[i] || GREEN[i] ? v > 0 ? 2 : v < 0 ? -1 : 0 : 0) - 1.2 * s.act - .3 * own(s) - .2 * ready(s),
  upgraded: s => -sum(s, v => v > 1 ? 2 : v > 0 ? .6 : 0) - 2.5 * s.act - .3 * ready(s),
  gold: s => sum(s, v => v === 1 ? 1 : v > 1 ? -1.3 : 0) - 2 * s.act - .4 * ready(s),
  borrow: s => -5 * s.sm[4] - 2.5 * s.act - (s.poss ? 2 : 0) - .5 * ready(s) - .4 * own(s),
  kills: s => -.8 * kills(s) - 4 * s.mult - 3 * s.act - .7 * own(s) - .4 * ready(s),
});
// All 11 warps: every pending being but the last has to be summoned (Paradox Worm can discard itself), so count the actions to spare and give up below 0.
FAR.allwarps = s => {
  const has = c => s.hand.includes(c) || s.pend === c, n = E.reached({ want: 'allwarps' }, s), left = 11 - n; if (!left) return -99; if (s.hand.length < left) return null;
  const spare = s.act + (s.hand.includes('Translocationist') ? 1 : 0) + (has('Ziggurat Sentinel') ? 1 : 0) - (left - 1 + (s.pend ? 1 : 0) - (s.hand.includes('Paradox Worm') && left > 1 ? 1 : 0)); if (spare < 0) return null;
  return -3 * n - 3 * ['Ziggurat Sentinel', 'Gate of Oblivion'].filter(c => !has(c)).length - 1.5 * spare - .5 * own(s) - .55 * ready(s) - (s.pend && placements(s, s.pend).length ? 1.5 : 0) - (s.pend ? 0 : .5);
};
// Maze: steps from the marked piece to the exit round the enemy pieces; give up when it is destroyed or a maze piece is.
FAR.maze = s => {
  if (s.mz < 0 || kills(s)) return null; const d = new Map([[s.mx, 0]]); let q = [s.mx];
  while (q.length && !d.has(s.mz)) { const n = []; for (const i of q) for (const j of NEI()[i]) if (!d.has(j) && s.b[j] >= 0) { d.set(j, d.get(i) + 1); n.push(j); } q = n; }
  return 2 * (d.get(s.mz) ?? 99) - 1.1 * s.act - .4 * own(s) - .6 * ready(s) - (s.flare >= 0 && s.b[s.mz] === 1 ? 2 : 0);
};
// A line as one key per choice (steps without a choice are played by themselves).
function keysOf(trail) { const out = []; let i = 0; while (i < trail.length - 1) { const k = E.key(trail[i + 1]), t = E.options(trail[i]).find(x => E.key(x) === k); if (!t) throw new Error('step not found'); out.push(k); i += E.settle(t).length; } return out; }
function find(k, width = 100, rnd = 0.3, cap = 150) {
  const ok = s => k.goals.every(g => E.reached(g, s) >= g.n), far = FAR[k.score || k.goals[0].want], skip = new Set(k.skip || []), pos = posWild(k);
  const r = beam({ ...pos, hand: pos.hand.filter(c => !skip.has(c)) }, ok, far, { width, depth: k.sol ? 30 : 25, cap, rnd }); if (!r.up) return null;
  // The same line with the whole hand.
  if (!skip.size) return { n: r.n, line: text(r), sol: keysOf(trailOf(r)) };
  const full = pos.hand, trail = trailOf(r).map(s => ({ ...s, hand: full.filter(c => skip.has(c) || s.hand.includes(c)) })); return { n: r.n, line: text(r), sol: keysOf(trail) };
}
module.exports = { plays, beam, trailOf, text, key, initState, SV, NEI, SQS, posWild, keysOf, find, FAR };
if (require.main === module) {
  const [id, ...a] = process.argv.slice(2), k = JSON.parse(require('fs').readFileSync(__dirname + '/wild.json')).find(x => x.id === id), r = find(k, ...a.map(Number));
  console.log(r ? `${r.n} plays: ${r.line}\n${JSON.stringify(r.sol)}` : 'nothing found');
}
