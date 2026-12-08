/* Evolutionary tuning of the best move weights by self-play: a champion weight set (start: the engine's current
   defaults, or --from <file>) meets mutants; a mutant that beats it clearly becomes the new champion.

   node tools/selfplay/tune.js [--generations 20] [--mutants 4] [--seeds 30] [--accept 0.56] [--limit 300000] [--ms 4000] [--workers 4] [--from W.json]

   Each mutant changes 2–4 weights by ±10–40% and plays --seeds seeds × 2 sides against the champion (fresh seeds every
   generation). It replaces the champion if it scores at least --accept and the lower end of its 95% interval is above 45%.
   Progress: tools/selfplay/tune-log.jsonl (one line per mutant); champion: tools/selfplay/best-W.json (written whenever
   it changes, so a stopped run keeps its best; start again with --from tools/selfplay/best-W.json).
   Time: one game takes about 1 minute per engine at the default limit; 4 mutants × 30 seeds × 2 = 240 games per
   generation ≈ 1 hour on 4 cores. Plain Node; no network; uses only this computer's CPU. */
const path = require('path'), fs = require('fs');
const { runJobs, summarize } = require('./match.js');

function args(argv) { const a = {}; for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2), v = argv[i + 1]; if (v == null || v.startsWith('--')) a[k] = true; else { a[k] = v; i++; } } return a; }
// The weights that may change, with their allowed range (see BMW in assets/solver.js for what each one does).
const RANGE = { MU: [.3, 2], SIG: [.6, 2.5], tb: [0, 1], up: [-.1, .4], pc: [-.1, .2], flow: [0, .5], meS: [.2, 1.5], meTask: [.2, 2], meFl: [0, 1], meHold: [0, .6], oTask: [0, 2], oLeg: [.3, 3.5], oBeing: [0, 1.5], oFlare: [0, 2], oKeep: [0, 1.5], oPend: [.5, 4] };
const DEFAULTS = { ...require(path.join(__dirname, '../../assets/solver.js')).BMW };

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function mutate(W, r) {
  const keys = Object.keys(RANGE), n = 2 + Math.floor(r() * 3), out = { ...W }, changed = [];
  for (let k = 0; k < n; k++) {
    const key = keys[Math.floor(r() * keys.length)], [lo, hi] = RANGE[key], f = (r() < .5 ? -1 : 1) * (.1 + .3 * r());
    const base = Math.abs(out[key]) > .02 ? out[key] : (hi - lo) * .1;
    out[key] = +Math.min(hi, Math.max(lo, out[key] + base * f)).toFixed(3); changed.push(key);
  }
  return { W: out, changed: [...new Set(changed)] };
}

async function main() {
  const o = args(process.argv.slice(2));
  const gens = +o.generations || 20, nMut = +o.mutants || 4, seeds = +o.seeds || 30, accept = +o.accept || .56;
  const logF = path.join(__dirname, 'tune-log.jsonl'), bestF = path.join(__dirname, 'best-W.json');
  let champ = o.from ? { ...DEFAULTS, ...JSON.parse(fs.readFileSync(path.resolve(o.from), 'utf8')) } : { ...DEFAULTS };
  const r = rng(+o.seed || Date.now() % 1e9);
  let seed0 = 1000 + Math.floor(r() * 1e6);
  for (let gen = 1; gen <= gens; gen++) {
    for (let m = 1; m <= nMut; m++) {
      const mu = mutate(champ, r), jobs = [];
      for (let s = seed0; s < seed0 + seeds; s++) for (const aSide of [0, 1]) jobs.push({ seed: s, aSide });
      seed0 += seeds;
      const games = [];
      console.log(`generation ${gen}, mutant ${m}: changes ${mu.changed.map(k => `${k} ${champ[k]} → ${mu.W[k]}`).join(', ')}`);
      await runJobs(jobs, mu.W, champ, o, g => games.push(g));
      const s = summarize(games), won = s.share >= accept && s.lo > .45;
      fs.appendFileSync(logF, JSON.stringify({ gen, m, changed: mu.changed, W: mu.W, vs: champ, ...s, accepted: won, at: new Date().toISOString() }) + '\n');
      console.log(`  mutant scored ${(s.share * 100).toFixed(1)}% (95%: ${(s.lo * 100).toFixed(0)}–${(s.hi * 100).toFixed(0)}%) over ${s.n} games${won ? ' → new champion' : ''}`);
      if (won) { champ = mu.W; fs.writeFileSync(bestF, JSON.stringify(champ, null, 1)); }
    }
  }
  console.log('champion:', JSON.stringify(champ));
}
if (require.main === module) main();
