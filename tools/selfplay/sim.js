/* Self-play: whole games of Tash-Kalar (High Form) between two copies of the best move engine (SV.bestMove), each with
   its own weights. Plain Node, no network. Used by match.js and tune.js.

   Rules modelled (see docs/rules.md): 9×9 board with cut corners; each player gets 3 beings of their school,
   2 legends (shared legend deck) and 1 flare (shared flare deck); 1 action on the game's first turn, 2 after; end of turn:
   claim at most one task (3 on offer + a revealed next), then draw back to 3 beings (a pending being counts), legends back
   to 2, a new flare if it was used; extra draws from effects. End of the game: checked at the end of a turn, 9+ points for
   either player or the player drew the last card of their deck; then the opponent plays one turn and the last player one
   more. Score = task points + legendary pieces on the board − 2 for a pending being; ties go to more upgraded pieces, then
   more pieces. Not modelled: the opening mulligan, Time Elemental's extra turn (as in the solver), a Bomb left at the end
   of the turn, Merchant of Time's stasis piece across turns.
   Each engine knows only what a player could know at the table (as bmInfo in assets/bestmove.js). */
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '../..');
const SV = require(path.join(ROOT, 'assets/solver.js'));
const CARDS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cards.json'), 'utf8'));
SV.setCards(CARDS);

const SCHOOLS = CARDS.decks.map(d => d.name);
const LEG = new Set(CARDS.legends.map(c => c.name));
const VAL = Object.fromEntries(CARDS.tasks.map(t => [t.name, t.value]));
const deckOf = school => CARDS.decks.find(d => d.name === school).cards.map(c => c.name);
const keyOf = i => `${i % 9 + 1},${Math.floor(i / 9) + 1}`;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function newGame(seed, schools) {
  const r = rng(seed);
  if (!schools) { const s = shuffle(SCHOOLS, r); schools = [s[0], s[1]]; }
  const g = { seed, r, board: new Int8Array(81), turn: 0, toMove: 0, legDeck: shuffle([...LEG], r), flareDeck: shuffle([...Array(12).keys()], r), flareUsed: [],
    tasks: shuffle(CARDS.tasks.map(t => t.name), r), offer: [], next: null, trig: null, endAfter: null, log: [], legSeen: new Set() };
  g.offer = g.tasks.splice(0, 3); g.next = g.tasks.shift() || null;
  g.pl = schools.map(school => ({ school, deck: shuffle(deckOf(school), r), hand: [], legends: [], flare: -1, pend: null, frozen: null, disc: [], gw: -1, pts: 0, sup: [17, 3], seen: new Set(), turns: 0 }));
  for (const p of g.pl) { p.hand = p.deck.splice(0, 3); p.legends = g.legDeck.splice(0, 2); p.flare = g.flareDeck.shift(); }
  return g;
}

// Board from player p's side (+ = p's pieces).
const view = (g, p) => { const b = {}; for (let i = 0; i < 81; i++) if (g.board[i]) b[keyOf(i)] = p === 0 ? g.board[i] : -g.board[i]; return b; };
const counts = b => { let mn = 0, mu = 0, mL = 0, on = 0, ou = 0, oL = 0; for (const v of b) { if (v > 0) { mn++; if (v > 1) mu++; if (v === 3) mL++; } else if (v < 0) { on++; if (v < -1) ou++; if (v === -3) oL++; } } return { mn, mu, mL, on, ou, oL }; };
function scores(g) {
  const c = counts(g.board), [a, b] = g.pl;
  return [a.pts + c.mL - (a.pend ? 2 : 0), b.pts + c.oL - (b.pend ? 2 : 0)];
}
function winner(g) {
  const [s0, s1] = scores(g), c = counts(g.board);
  if (s0 !== s1) return s0 > s1 ? 0 : 1;
  if (c.mu !== c.ou) return c.mu > c.ou ? 0 : 1;
  if (c.mn !== c.on) return c.mn > c.on ? 0 : 1;
  return -1;
}

function posFor(g, p, lastTurn) {
  const me = g.pl[p], op = g.pl[1 - p];
  return { board: view(g, p), gateway: me.gw >= 0 ? keyOf(me.gw) : null, hand: [...me.hand, ...me.legends], pending: me.pend, frozen: me.frozen, discard: me.disc.slice(),
    flare: me.flare, actions: g.turn === 0 ? 1 : 2, first: me.turns === 0, offer: g.offer.slice(), myPoints: me.pts, oppPoints: op.pts, oppPending: !!op.pend,
    lastTurn: !!lastTurn, deck: me.deck.length, supply: { myNL: me.sup[0], myL: me.sup[1], opNL: op.sup[0], opL: op.sup[1] } };
}
// What player p could know: the opponent's possible beings (school cards not seen yet), legends not seen, any other flare.
function infoFor(g, p) {
  const me = g.pl[p], op = g.pl[1 - p];
  const pool = deckOf(op.school).filter(c => !op.seen.has(c) && c !== op.pend && c !== op.frozen);
  const lp = [...LEG].filter(c => !g.legSeen.has(c) && !me.legends.includes(c));
  return { next: g.next, oppBeings: pool.map(c => [c, Math.min(1, 3 / Math.max(1, pool.length))]), oppLegs: lp.map(c => [c, Math.min(1, 2 / Math.max(1, lp.length))]), oppPend: op.pend,
    flares: [...Array(12).keys()].filter(k => k !== me.flare), myPool: me.deck.slice(), oppDeck: op.deck.length, endTrig: g.trig != null };
}

// One turn for the player to move, with engine options eng = { W, limit, ms }.
function playTurn(g, eng) {
  const p = g.toMove, me = g.pl[p], op = g.pl[1 - p];
  const lastTurn = g.trig != null && g.trig === p && g.endAfter === 'last';
  const pos = posFor(g, p, lastTurn), info = infoFor(g, p);
  let r = null;
  try { r = SV.bestMove(pos, info, { limit: eng.limit || 300000, ms: eng.ms || 4000, W: eng.W || {}, state: true }); } catch (e) { r = null; }
  const best = r && r.best;
  let claim = null, drewExtra = 0;
  if (best && best.s) {
    const s = best.s;
    for (let i = 0; i < 81; i++) g.board[i] = p === 0 ? s.b[i] : -s.b[i];
    const before = [...me.hand, ...me.legends, ...(me.pend ? [me.pend] : [])], after = [...s.hand, ...(s.pend ? [s.pend] : [])];
    for (const c of before) if (!after.includes(c)) { me.seen.add(c); if (LEG.has(c)) g.legSeen.add(c); }
    if (s.hh && me.deck.length) { me.deck.push('Hell Hound'); me.seen.delete('Hell Hound'); }
    me.hand = s.hand.filter(c => !LEG.has(c)); me.legends = s.hand.filter(c => LEG.has(c));
    me.pend = s.pend; me.frozen = s.frozen; me.disc = s.disc.slice(); me.gw = s.gw;
    if (me.flare >= 0 && s.flare < 0) g.flareUsed.push(me.flare);
    me.flare = s.flare; me.sup = [s.sup[0], s.sup[1]]; op.sup = [s.sup[2], s.sup[3]];
    claim = best.f && best.f.claim || null; drewExtra = s.xd || 0;
    g.log.push({ turn: g.turn, p, labs: best.labs, claim, P: best.P });
  } else g.log.push({ turn: g.turn, p, labs: [], claim: null, pass: true });
  if (claim && g.offer.includes(claim)) { me.pts += VAL[claim] || 0; g.offer = g.offer.filter(t => t !== claim); if (g.next) g.offer.push(g.next); g.next = g.tasks.shift() || null; }
  // Draws.
  const want = Math.max(0, 3 - me.hand.length - (me.pend ? 1 : 0)) + drewExtra; let drew = 0;
  for (let k = 0; k < want && me.deck.length; k++) { me.hand.push(me.deck.shift()); drew++; }
  while (me.legends.length < 2 && g.legDeck.length) me.legends.push(g.legDeck.shift());
  if (me.flare < 0) { if (!g.flareDeck.length) g.flareDeck = shuffle(g.flareUsed.splice(0), g.r); if (g.flareDeck.length) me.flare = g.flareDeck.shift(); }
  me.turns++;
  // End of the game.
  let over = false;
  if (g.trig == null) {
    const [s0, s1] = scores(g);
    if (s0 >= 9 || s1 >= 9 || (drew > 0 && me.deck.length === 0)) { g.trig = p; g.endAfter = 'opp'; }
  } else if (g.endAfter === 'opp') g.endAfter = 'last';
  else if (g.endAfter === 'last') over = true;
  g.turn++; g.toMove = 1 - p;
  return over;
}

// engines: [eng for player 0, eng for player 1]. Returns { winner: 0 | 1 | -1, scores, turns, schools }.
function playGame(seed, engines, opts = {}) {
  const g = newGame(seed, opts.schools);
  for (let k = 0; k < (opts.maxTurns || 90); k++) if (playTurn(g, engines[g.toMove])) break;
  return { seed, winner: winner(g), scores: scores(g), turns: g.turn, schools: g.pl.map(p => p.school), ...(opts.log ? { log: g.log } : {}) };
}

module.exports = { newGame, playTurn, playGame, winner, scores, SCHOOLS };

if (require.main === module) {
  // node tools/selfplay/sim.js [seed] [limit] [ms] — plays one game with the default weights on both sides and prints it.
  const seed = +process.argv[2] || 1, eng = { limit: +process.argv[3] || 300000, ms: +process.argv[4] || 4000 };
  const t0 = Date.now(), r = playGame(seed, [eng, eng], { log: true });
  for (const l of r.log) console.log(`turn ${l.turn + 1} P${l.p}: ${(l.labs || []).map(x => x.join(' ')).join(' · ') || 'nothing'}${l.claim ? ` · claim ${l.claim}` : ''}`);
  console.log(`${r.schools.join(' vs ')}: ${r.scores.join('–')}, winner ${r.winner < 0 ? 'none (full tie)' : 'P' + r.winner}, ${r.turns} turns, ${Math.round((Date.now() - t0) / 1000)} s`);
}
