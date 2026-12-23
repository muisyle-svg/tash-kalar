/* Shared by the puzzle tools: positions from real games, and a full search of one turn. */
'use strict';
const fs = require('fs'), vm = require('vm'), R = __dirname + '/../../';
const cards = JSON.parse(fs.readFileSync(R + 'data/cards.json')), gj = JSON.parse(fs.readFileSync(R + 'data/games.json'));
const SV = require(R + 'assets/solver.js'), E = require(R + 'assets/puzzle.js'); SV.setCards(cards);

// The site's own replay and "load this turn" code, run without a page.
const ctx = vm.createContext({ console, JSON }), code = n => fs.readFileSync(R + 'assets/' + n, 'utf8');
vm.runInContext(`var PEOPLE = ['Alex', 'Furf'], store = { get: (k, d) => d, set() {} }, document = { getElementById: () => null, querySelector: () => null }, toast = console.log, esc = x => x;
  const fam = d => d === 'Northern' || d === 'Southern' ? 'Imperial' : d;
  function allCards() { const o = []; for (const d of S.cards.decks) for (const c of d.cards) o.push({ ...c, deck: d.name }); for (const c of S.cards.legends) o.push({ ...c, deck: 'Legends' }); return o; }`, ctx);
ctx.S = { games: gj.games, players: gj.players || {}, cards };
for (const f of ['derive.js', 'replay.js', 'checker.js']) vm.runInContext(code(f), ctx);
vm.runInContext(`CK_EMBED = () => {}; async function posOf(n, t) { CK = ckDefault(); return await ckLoadGame(n, t) ? JSON.stringify({ pos: ckPos(), school: CK.school, skins: [ckMySkin(), ckOppSkin()] }) : null; }`, ctx);

function steps(n) {
  const g = gj.games.find(x => x.n === n), f = `${R}data/raw/${g.table}.json`, l = `${R}data/logs/${g.table}.json`; if (!fs.existsSync(f) || !fs.existsSync(l)) return null;
  ctx.g = g; ctx.raw = JSON.parse(fs.readFileSync(f)); ctx.log = JSON.parse(fs.readFileSync(l)); return vm.runInContext('buildReplay(g, raw, log)', ctx);
}
// Every turn of the games given (or only the turns in `turns`): [{n, turn, pos, school, skins}].
async function positions(ns, turns) {
  const out = [];
  for (const n of ns) {
    let st = null; try { st = steps(n); } catch (e) { console.error('game', n, e.message); } if (!st) continue;
    ctx.st = st; vm.runInContext(`CK_STEPS.clear(); CK_STEPS.set(${n}, st)`, ctx);
    for (const turn of turns || new Set(st.filter(x => x.p).map(x => x.turn))) { const r = await vm.runInContext(`posOf(${n}, ${turn})`, ctx); if (r) out.push({ n, turn, ...JSON.parse(r) }); }
  }
  return out;
}

class Seen { constructor(bits = 22) { this.a = new Uint32Array(2 << bits); this.m = (1 << bits) - 1; } clear() { this.a.fill(0); }
  add([x, y]) { let i = x & this.m; for (;;) { const a = this.a[2 * i]; if (!a) { this.a[2 * i] = x; this.a[2 * i + 1] = y; return true; } if (a === x && this.a[2 * i + 1] === y) return false; i = (i + 1) & this.m; } } }
// Visit every position in which the turn could end. visit(state, trail of states, labels); returning true stops the search. False when `cap`
// positions were not enough. max = only turns of at most so many plays (a position is then searched again when reached with fewer or more plays).
function everyEnd(pos, cap, visit, seen = new Seen(), max = 0) {
  const { initState, successors, hash } = SV._, s0 = initState(pos), trail = [s0], labs = []; let n = 0, over = false; seen.clear(); seen.add(hash(s0));
  const go = s => {
    if (++n > cap) { over = true; return; } if (!s.q.length && visit(s, trail, labs) === true) { over = true; return; }
    for (const t of successors(s, {})) { if (over) return; if (max && t.lab && labs.length >= max) continue; const h = hash(t); if (max) { h[0] = (h[0] ^ Math.imul(labs.length + (t.lab ? 1 : 0) + 1, 0x9e3779b1)) >>> 0 || 1; } if (!seen.add(h)) continue; trail.push(t); if (t.lab) labs.push(t.lab); go(t); if (t.lab) labs.pop(); trail.pop(); }
  };
  go(s0); return !over;
}
// A made-up position: board = {'c,r': rank, negative for the opponent}.
function posOf(board, hand, acts, flare, task) {
  const n = f => Object.values(board).filter(f).length;
  return { board, gateway: null, hand: hand.slice().sort(), supply: { myNL: 17 - n(v => v === 1 || v === 2), myL: 3 - n(v => v === 3), opNL: Math.max(0, 17 - n(v => v === -1 || v === -2)), opL: 3 - n(v => v === -3) }, pending: null, frozen: null, discard: [], flare, actions: acts, first: false, offer: task ? [task] : [], myPoints: 0, oppPoints: 0, oppPending: false, lastTurn: false, deck: 9 };
}
// "Every card": one of each, without the Time Elemental (its extra turn is not supported).
const EVERY = [...cards.decks.flatMap(d => d.cards), ...cards.legends].map(c => c.name).filter(c => c !== 'Time Elemental');
const planOf = labs => labs.map(l => l[0] === 'place' ? 'place' : l[0] === 'flare' ? 'flare' : `${l[0]} ${l[1]}`).join(' > ');
module.exports = { R, cards, games: gj.games, SV, E, positions, everyEnd, planOf, posOf, Seen, EVERY };
