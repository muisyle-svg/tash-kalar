/* Turns a bare position (only the cards the solution needs) into a full puzzle:
   1. a free opening is played beforehand: a being that gives actions and whose formation already stands is no challenge, so the puzzle starts after it, with the actions it gave;
   2. the hand is filled up to 3 beings (always at least one that is not needed), 2 legends and a flare. An extra card stays only when every way to reach the goal still needs all the needed cards;
      of several such hands the one with the most cards that can really be played, then the most possible turns, is kept.
     node tools/puzzles/full.js <in.json> <out.json> [seconds per puzzle] [seed] [part] [parts]      in: [{hand, acts, flare, task | want + n, board, ...}] */
'use strict';
const fs = require('fs'), { cards, SV, E, everyEnd, planOf, posOf, Seen } = require('./lib.js');
const [IN, OUT, SECS = 40, SEED = 1, PART = 0, PARTS = 1] = process.argv.slice(2).map((v, i) => i > 1 ? +v : v), seen = new Seen(22);
let z = SEED * 7919 + PART * 104729; const rnd = () => { z = (z + 0x6D2B79F5) | 0; let t = Math.imul(z ^ z >>> 15, 1 | z); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
const MORE = ['Unicorn', 'War Summoner', 'Time Mage', 'Ritual Master', 'Mountain Troll', 'Champion', 'Demon of Greed', 'Translocationist'], NOT = ['Time Elemental', 'Sapling', 'Everfrost Sentinel', 'Forest Mystic', 'Kiskin Spirit', 'Demon of Sloth', 'Merchant of Time', 'Frozen Chest', 'Doppelganger'];
const LEGEND = cards.legends.map(c => c.name).filter(c => !NOT.includes(c)), DECK = {}; for (const d of cards.decks) for (const c of d.cards) if (!NOT.includes(c.name)) DECK[c.name] = d.name; const BEING = Object.keys(DECK);
const goalOf = p => p.want ? { want: p.want, n: p.n } : { task: p.task }, met = (g, s) => g.want ? E.reached(g, s) >= g.n : SV.TASKS[g.task](s);
const board = b => Object.fromEntries(SV._.SQS.filter(i => b[i]).map(i => [SV._.xy(i).join(','), b[i]]));
// Every way to reach the goal. null: one of them leaves out a needed card (or a play), or there are too many, or the turn is too large to search.
function ways(p, hand, flare, used, max = p.max || 40, cap = 700000) {
  const pos = posOf(p.board, hand, p.acts, flare, p.task), s0 = E.start(pos), g = goalOf(p), extra = new Set(hand.filter(c => !used.includes(c))), r = { ends: 0, plans: new Set(), boards: new Set(), min: 99, tried: new Set() };
  if (met(g, s0)) return null; let bad = false;
  const ok = everyEnd(pos, cap, (s, trail, labs) => {
    r.ends++; for (const l of labs) if (l[0] === 'flare' || extra.has(l[1])) r.tried.add(l[0] === 'flare' ? 'flare' : l[1]);
    if (!met(g, s)) return; const names = labs.filter(l => l[0] === 'summon' || (l[0] === 'warp' && p.warped.includes(l[1]))).map(l => l[1]); if (used.some(c => !names.includes(c)) || (p.fl && !labs.some(l => l[0] === 'flare')) || (p.len && labs.length <= p.len && labs.some(l => extra.has(l[1]) || (l[0] === 'flare' && !p.fl)))) return bad = true; // an extra card in a shortest solution would be a help
    if (labs.length < r.min) { r.min = labs.length; r.labs = labs.slice(); r.trail = trail.slice(); } r.plans.add(planOf(labs)); if (!labs.some(l => extra.has(l[1]))) r.boards.add(Array.from(s.b).join('')); if (r.boards.size > max) return bad = true;
  }, seen);
  return ok && !bad && r.plans.size ? r : null;
}
function skipOpening(p) {
  for (let k = 0; k < 3; k++) {
    const w = ways(p, p.hand, p.flare, p.used, 80); if (!w) return null; const l = w.labs[0], s0 = w.trail[0]; if (!(l[0] === 'summon' && MORE.includes(l[1]) && SV._.successors(s0, {}).some(t => t.lab && t.lab[0] === 'summon' && t.lab[1] === l[1]))) return { p, w };
    const i = w.trail.findIndex((s, j) => j && !s.q.length && (j + 1 === w.trail.length || w.trail[j + 1].lab)), s = w.trail[i]; if (i < 0 || s.gw >= 0 || s.pend || s.frozen) return null;
    p = { ...p, board: board(s.b), acts: s.act, hand: p.hand.filter(c => c !== l[1]), used: p.used.filter(c => c !== l[1]), skipped: [...(p.skipped || []), l[1]] };
  }
  return null;
}
const rows = JSON.parse(fs.readFileSync(IN)).filter((_, i) => i % PARTS === PART), out = [];
for (const p0 of rows) {
  const a = ways({ ...p0, fl: false, warped: [] }, p0.hand, p0.flare ?? -1, []), from = p0.from || p0.id; if (!a) { console.log(from, 'too large'); continue; }
  const sm = a.labs.filter(l => l[0] === 'summon').map(l => l[1]), warped = a.labs.filter(l => l[0] === 'warp' && !sm.includes(l[1])).map(l => l[1]), used = [...sm, ...warped]; // warped = needed for the warp effect only
  const b = skipOpening({ ...p0, warped, from, flare: p0.flare ?? -1, used, hand: used.slice(), fl: a.labs.some(l => l[0] === 'flare') });
  if (!b || b.w.min < 2) { console.log(from, b ? 'nothing left after the opening' : 'not without the opening'); continue; }
  const p = { ...b.p, len: b.w.min }, schools = new Set(p.used.map(c => DECK[c]).filter(Boolean)), pool = schools.size === 1 ? BEING.filter(c => DECK[c] === [...schools][0]) : BEING, isL = c => LEGEND.includes(c), nB = p.used.filter(c => !isL(c)).length, nL = p.used.length - nB, stop = Date.now() + SECS * 1000; let best = null, tries = 0, full = 0;
  while (Date.now() < stop && full < 8) {
    tries++; let hand = p.used.slice(), flare = p.flare, w = b.w; const slots = [...Array(Math.max(3 - nB, 1)).fill(pool), ...Array(Math.max(2 - nL, 0)).fill(LEGEND), ...(flare < 0 ? ['flare'] : [])]; let done = true;
    for (const sl of slots) { // of a few cards that change nothing about the solution, take the most tempting one
      let top = null, found = 0; for (let k = 0; k < 24 && found < 6 && Date.now() < stop; k++) {
        const c = sl === 'flare' ? Math.floor(rnd() * cards.flares.length) : pick(sl); if (sl !== 'flare' && hand.includes(c)) continue;
        const h = sl === 'flare' ? hand : [...hand, c], f = sl === 'flare' ? c : flare, x = ways(p, h, f, p.used); if (!x || x.min !== b.w.min) continue; found++; const v = x.tried.size * 1e7 + x.ends; if (!top || v > top.v) top = { v, h, f, x };
      }
      if (!top) { done = false; break; } hand = top.h; flare = top.f; w = top.x;
    }
    if (!done) continue; full++; const v = w.tried.size * 1e7 + w.ends; if (!best || v > best.v) best = { v, hand, flare, w };
  }
  if (!best) { console.log(from, 'no full hand', tries); continue; }
  const w = best.w, row = { from, hand: best.hand, acts: p.acts, flare: best.flare, ...(p.want ? { want: p.want, n: p.n } : { task: p.task }), board: p.board, used: p.used, plays: w.min, ends: w.ends, wins: w.boards.size, tempting: [...w.tried], plan: planOf(w.labs), skipped: p.skipped }; out.push(row);
  console.log(from, `a${p.acts} ${p.want ? p.want + ':' + p.n : p.task} | ${row.plan.replace(/summon /g, '')} | extra: ${best.hand.filter(c => !p.used.includes(c)).join(', ')} fl${best.flare + 1} | playable extras ${w.tried.size} ends ${w.ends} wins ${w.boards.size}${p.skipped ? ' | skipped ' + p.skipped : ''}`); fs.writeFileSync(OUT, JSON.stringify(out));
}
