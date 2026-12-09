/* Head-to-head match between two weight sets for the best move engine, played by self-play (sim.js).
   Every seed is played twice with the sides swapped, so both sets get the same decks, legends, flares and tasks.

   node tools/selfplay/match.js --a old --b fitted --games 100 [--limit 300000] [--ms 4000] [--workers 4] [--out results.jsonl]

   --a / --b: a JSON file of weights ({"oTask": 0.5, ...}, missing keys = the engine's defaults), or one of the named sets
   below. --games = number of seeds (each played twice). Plain Node; no network; uses only this computer's CPU.
   Results are appended to --out as they finish (one line per game), so a stopped run keeps what it played; run again
   with --skip to continue after the seeds already in --out. */
const path = require('path'), fs = require('fs'), os = require('os'), { fork } = require('child_process');

const NAMED = {
  fitted: {}, // the engine's current defaults (BMW in assets/solver.js)
  noplans: { MU: .828, SIG: 1.331, tb: .078, up: .039, pc: .038, flow: .148, meS: .948, meTask: 1.084, meFl: .359, meHold: .188, oTask: .89, oLeg: 2.05, oBeing: .485, oFlare: .675, oKeep: .286, oPend: 2.537, hT: 0, hL: 0, hz: 0 }, // the same model fitted without the two-turn plan terms (2026-12-09)
  old: { MU: 1.2, SIG: 1.3, tb: .5, up: .08, pc: .03, flow: .12, meS: .75, meTask: 1, meFl: .3, meHold: .15, oTask: 1, oLeg: 1.6, oBeing: .4, oFlare: .5, oKeep: 0, oPend: 2.5 }, // hand-set weights from before 2026-12-08 (their flare terms now act on flare value, not just usability)
};
const loadW = x => NAMED[x] ? NAMED[x] : JSON.parse(fs.readFileSync(path.resolve(x), 'utf8'));

function args(argv) { const a = {}; for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2), v = argv[i + 1]; if (v == null || v.startsWith('--')) a[k] = true; else { a[k] = v; i++; } } return a; }

// Wilson interval for a win share (draws count as half).
function wilson(w, n) { if (!n) return [0, 1]; const z = 1.96, p = w / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [(c - h) / d, (c + h) / d]; }

// Plays jobs [{ seed, aSide }] with engines A and B; calls onGame for each finished game.
function runJobs(jobs, A, B, opts, onGame) {
  const workers = Math.max(1, Math.min(+opts.workers || os.cpus().length, jobs.length));
  return new Promise(resolve => {
    let next = 0, running = 0;
    const startOne = () => {
      if (next >= jobs.length) { if (!running) resolve(); return; }
      const job = jobs[next++]; running++;
      const w = fork(__filename, ['--child'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      w.on('message', m => { onGame({ ...m, aSide: job.aSide }); });
      w.on('exit', () => { running--; startOne(); });
      w.send({ job, A, B, limit: +opts.limit || 300000, ms: +opts.ms || 4000 });
    };
    for (let k = 0; k < workers; k++) startOne();
  });
}

function summarize(games) {
  let a = 0, b = 0, d = 0;
  for (const g of games) { if (g.winner < 0) d++; else if ((g.winner === g.aSide)) a++; else b++; }
  const n = a + b + d, [lo, hi] = wilson(a + d / 2, n);
  return { n, a, b, d, share: n ? (a + d / 2) / n : 0, lo, hi };
}

async function main() {
  const o = args(process.argv.slice(2));
  const A = loadW(o.a || 'fitted'), B = loadW(o.b || 'old'), seeds = +o.games || 20, first = +o.seed || 1;
  const out = o.out || path.join(__dirname, 'results.jsonl');
  const done = o.skip && fs.existsSync(out) ? new Set(fs.readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map(l => { const g = JSON.parse(l); return g.seed + ':' + g.aSide; })) : new Set();
  const jobs = []; for (let s = first; s < first + seeds; s++) for (const aSide of [0, 1]) if (!done.has(s + ':' + aSide)) jobs.push({ seed: s, aSide });
  console.log(`A = ${o.a || 'fitted'}, B = ${o.b || 'old'}: ${jobs.length} games (${seeds} seeds × 2 sides), engine limit ${o.limit || 300000} positions / ${o.ms || 4000} ms per turn`);
  const games = [], t0 = Date.now();
  await runJobs(jobs, A, B, o, g => {
    games.push(g); fs.appendFileSync(out, JSON.stringify(g) + '\n');
    const s = summarize(games), el = (Date.now() - t0) / 1000;
    console.log(`game ${games.length}/${jobs.length}: seed ${g.seed}, A as P${g.aSide}, ${g.schools.join(' vs ')} ${g.scores.join('–')} → ${g.winner < 0 ? 'tie' : g.winner === g.aSide ? 'A' : 'B'} | A ${(s.share * 100).toFixed(1)}% (95%: ${(s.lo * 100).toFixed(0)}–${(s.hi * 100).toFixed(0)}%) | ${Math.round(el / games.length * (jobs.length - games.length) / 60)} min left`);
  });
  const s = summarize(games);
  console.log(`\nA won ${s.a}, B won ${s.b}, ties ${s.d}: A's share ${(s.share * 100).toFixed(1)}% (95% interval ${(s.lo * 100).toFixed(1)}–${(s.hi * 100).toFixed(1)}%)`);
  return s;
}

if (process.argv.includes('--child')) {
  const sim = require('./sim.js');
  process.on('message', ({ job, A, B, limit, ms }) => {
    const engines = job.aSide === 0 ? [{ W: A, limit, ms }, { W: B, limit, ms }] : [{ W: B, limit, ms }, { W: A, limit, ms }];
    const r = sim.playGame(job.seed, engines);
    process.send(r, () => process.exit(0));
  });
} else if (require.main === module) main();

module.exports = { runJobs, summarize, loadW, NAMED };
