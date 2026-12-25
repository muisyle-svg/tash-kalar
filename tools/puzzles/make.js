/* Builds data/puzzles.json from tools/puzzles/intro.json (themed batches of small made-up positions) and picks.json (real turns): takes the position of every pick and looks for the solution with the fewest plays
   (all turns of 1 play, then of 2, ...). That number is the level: up to 3 plays, 4-5, 6 or more. Stops if a puzzle has no solution or it does not play back.
     node tools/puzzles/make.js            build the new and changed picks (four at a time), keep the others
     node tools/puzzles/make.js --all      build all of them again
     node tools/puzzles/make.js --check    only play back the stored solutions (run after changing solver.js or puzzle.js) */
'use strict';
const fs = require('fs'), { fork } = require('child_process'), { R, games, SV, E, positions, everyEnd, planOf, posOf, cards, Seen } = require('./lib.js'), OUT = R + 'data/puzzles.json', PARTS = 4, CAP = 15e6;
const solves = p => { const w = E.walk(p.pos, p.sol); if (!w) return false; const l = w[w.length - 1], s = l[l.length - 1]; return !s.q.length && E.check(p.pos, p.goals, s).met.every(Boolean); };
// The solution as one key per choice (steps without a choice are played by themselves).
function keysOf(trail) {
  const out = []; let i = 0; while (i < trail.length - 1) { const k = E.key(trail[i + 1]); out.push(k); const t = E.options(trail[i]).find(x => E.key(x) === k); if (!t) throw new Error('step not found'); i += E.settle(t).length; } return out;
}
// The real turn: who played it and how many undos it took.
const source = k => { const g = games.find(x => x.n === k.n), i = k.turn - 1; return { n: k.n, turn: k.turn, by: g.turn_seq[i].toUpperCase() === 'A' ? 'Alex' : 'Furf', undos: (g.undo_seq || [])[i] || 0, ...(k.change ? { changed: 1 } : {}) }; };
// Name of the deck and the colours of a made-up position: the deck of its first being.
const small = k => { const ds = cards.decks.filter(x => k.hand.some(c => x.cards.some(y => y.name === c))).map(x => x.name), d = ds[0] || 'Imperial', mixed = ds.length > 1; return { pos: posOf(k.board, k.hand, k.acts, k.flare ?? -1, k.task), school: mixed ? 'Mixed' : d, skins: d === 'Imperial' ? ['Northern', 'Highland'] : [d, 'Southern'] }; };
// The batch `wild` (wild.json): turns too long to try every line. Their solution is the shortest that wild.js has found; it is only played back here.
function stored(k) {
  const pos = require('./wild.js').posWild(k), w = E.walk(pos, k.sol), n = w ? w.slice(1).filter(x => x[0].lab).length : 0, deck = cards.decks.find(d => k.hand !== 'all' && k.hand.length && k.hand.every(c => d.cards.some(x => x.name === c)));
  const p = { id: k.id, batch: k.batch, level: 3, title: k.title, rules: k.rules, ...(k.theme ? { theme: k.theme } : {}), ...(k.day ? { day: k.day } : {}), ...(k.hand === 'all' ? { library: 1 } : {}), ...(k.golf ? { golf: n } : {}), goals: k.goals, school: deck ? deck.name : 'Mixed', skins: ['Northern', 'Southern'], pos, sol: k.sol };
  if (E.check(pos, p.goals, E.start(pos)).met.every(Boolean)) throw new Error(k.id + ': already met at the start');
  if (!w || !solves(p)) throw new Error(k.id + ': the solution does not play back');
  console.log(`${k.id} ${k.goals.map(E.goalText).join(' + ')}: ${n} plays (stored)`); return p;
}
async function build(pick, seen) {
  if (pick.sol) return stored(pick);
  const [src] = pick.board ? [small(pick)] : await positions([pick.n], [pick.turn]), pos = { ...src.pos, ...(pick.change || {}) };
  pos.hand = pos.hand.filter(c => c !== 'Time Elemental'); // its extra turn is not supported
  if (E.check(pos, pick.goals, E.start(pos)).met.every(Boolean)) throw new Error(pick.id + ': already met at the start');
  const NEED = pick.goals.find(g => g.task), judge = SV.judge(pos, NEED ? { task: NEED.task } : {}), gain = E.gained(pos);
  const ok = s => pick.goals.every(g => g.want ? E.reached(g, s) >= g.n : g.points ? gain(s) >= g.points : g === 'win' ? judge.ahead(s) : g === 'legend' ? s.sm[4] > 0 : g === 'kill' ? s.d[2] > 0 : SV.TASKS[g.task](s));
  let best = null, sure = true;
  for (let n = 1; !best && n <= 12; n++) if (!everyEnd(pos, CAP, (s, trail, labs) => { if (ok(s)) { best = { trail: trail.slice(), labs: labs.slice() }; return true; } }, seen, n) && !best) sure = false;
  if (!best) throw new Error(pick.id + ': no solution');
  const n = best.labs.length, p = { id: pick.id, ...(pick.batch ? { batch: pick.batch } : {}), level: n > 5 ? 3 : n > 3 ? 2 : 1, goals: pick.goals, school: src.school, skins: src.skins, pos, sol: keysOf(best.trail) };
  if (!solves(p)) throw new Error(pick.id + ': the solution does not play back');
  console.log(`${pick.id} ${pick.board ? pick.hand.join(' + ') : `(game ${pick.n} turn ${pick.turn})`} ${pick.goals.map(E.goalText).join(' + ')}: ${n} plays${sure ? '' : ' (a shorter one is possible, search cut short)'}: ${planOf(best.labs)}`); return p;
}
(async () => {
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT)).puzzles : [], arg = process.argv[2];
  if (arg === '--check') { const bad = old.filter(p => !solves(p)); console.log(bad.length ? 'BROKEN: ' + bad.map(p => p.id).join(', ') : 'all solutions play back'); process.exit(bad.length ? 1 : 0); }
  if (arg === '--part') { const seen = new Seen(24); for (const pick of JSON.parse(process.argv[3])) process.send(await build(pick, seen)); process.exit(0); }
  const intro = JSON.parse(fs.readFileSync(__dirname + '/intro.json')), picks = [...intro.puzzles.map(p => ({ ...p, batch: p.batch || p.id.split('-')[0], goals: p.want ? [{ want: p.want, n: p.n }] : [{ task: p.task }] })), ...JSON.parse(fs.readFileSync(__dirname + '/wild.json')).map(p => ({ ...p, batch: p.batch || 'wild' })), ...JSON.parse(fs.readFileSync(__dirname + '/picks.json'))];
  const stamp = p => JSON.stringify(p.sol ? p : p.board ? [p.board, p.hand, p.acts, p.flare, p.goals] : [p.n, p.turn, p.goals, p.change || 0]), done = new Map();
  if (arg !== '--all') for (const p of old) { const k = picks.find(x => x.id === p.id); if (k && p.stamp === stamp(k) && solves(p)) done.set(p.id, p); }
  const todo = picks.filter(p => !done.has(p.id)), save = () => fs.writeFileSync(OUT, `{"note":"Generated by tools/puzzles/make.js from intro.json and picks.json","batches":${JSON.stringify(intro.batches)},"puzzles":[\n${picks.filter(p => done.has(p.id)).map(p => JSON.stringify({ ...done.get(p.id), ...(p.batch ? { batch: p.batch } : {}), ...(p.tip ? { tip: p.tip } : {}), ...(p.board ? {} : { source: source(p) }), stamp: stamp(p) })).join(',\n')}\n]}\n`);
  const codes = await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise(end => { const c = fork(__filename, ['--part', JSON.stringify(todo.filter((_, j) => j % PARTS === i))]); c.on('message', p => { done.set(p.id, p); save(); }); c.on('exit', end); })));
  save(); if (codes.some(Boolean)) throw new Error('some puzzles were not built');
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
