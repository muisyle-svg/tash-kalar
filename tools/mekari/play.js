/* Whole games with the Mekari page's own rules (assets/mekari.js), computer against computer.
   node tools/mekari/play.js [school] [first seed] [last seed] [ms per turn] — one line per game, then a line per card.
   Checks after every turn that pieces on the board + supply stay 17 / 3 and that no card is lost or doubled. */
const path = require('path'), R = path.resolve(__dirname, '../..'), SV = require(R + '/assets/solver.js'), MKG = require(R + '/assets/mekari.js');
const cards = require(R + '/data/cards.json'), mk = require(R + '/data/mekari.json');
MKG.setCards({ ...cards, decks: [...cards.decks, { name: 'Mekari', cards: mk.cards }] });
const [, , school = 'Imperial', a = 1, b = 1, ms = 1500] = process.argv, total = {};
let wins = 0, n = 0;
for (let seed = +a; seed <= +b; seed++) {
  let g = MKG.newGame({ seed, opp: school, first: seed % 2 }); const t0 = Date.now(); let untold = 0;
  while (!g.over && g.turn < 90) {
    const pos = MKG.posFor(g), r = SV.bestMove(pos, MKG.infoFor(g), { ms: +ms, limit: 400000, state: true }), x = MKG.fromBest(g, pos, r);
    if (r.best && !MKG.follow(pos, r.best.trace)) untold++;
    MKG.endTurn(g, x); g = MKG.copy(g);
    const c = MKG.counts(g.board), [p, q] = g.pl, gone = [17 - p.sup[0] - (c.mn - c.mL), 3 - p.sup[1] - c.mL, 17 - q.sup[0] - (c.on - c.oL), 3 - q.sup[1] - c.oL];
    if (gone.some(v => v < 0) || (!['Everfrost', 'Etherweave'].includes(school) && gone.some(v => v))) console.log('  supply off', seed, g.turn, gone);
    for (const z of g.pl) { const all = [...z.deck, ...z.hand, ...z.pile, ...(z.pend ? [z.pend] : []), ...(z.frozen ? [z.frozen] : []), ...(z.fab ? ['Fabricator'] : [])]; if (all.length !== 18 || new Set(all).size !== 18) console.log('  cards off', seed, g.turn, z.school, all.length, new Set(all).size, g.log[g.log.length - 1].steps.map(s => s.lines[0])); }
    for (const [k, u] of Object.entries(g.use)) if (u.summoned + u.thrown + u.returned > u.drawn) { console.log('  count off', seed, g.turn, k, JSON.stringify(u), JSON.stringify(g.log[g.log.length - 1].steps.map(s => [s.lab, s.lines]))); u.drawn = 99; }
    if (p.fab !== +(!p.deck.includes('Fabricator') && !p.hand.includes('Fabricator') && !p.pile.includes('Fabricator'))) console.log('  Fabricator off', seed, g.turn);
    if (q.gw >= 0 && !(g.board[q.gw] < 0 && g.board[q.gw] > -3)) console.log('  gateway off', seed, g.turn);
  }
  const w = MKG.winner(g); n++; if (w === 0) wins++;
  console.log(`${seed} vs ${school}: ${MKG.scores(g).join('-')} ${w < 0 ? 'tie' : g.pl[w].school}, ${g.turn} turns, ${Math.round((Date.now() - t0) / 1000)} s${untold ? `, ${untold} turns without full steps` : ''}`);
  for (const [k, u] of Object.entries(g.use)) { const t = total[k] = total[k] || {}; for (const f in u) t[f] = (t[f] || 0) + u[f]; }
}
console.log(`Mekari won ${wins} of ${n}`);
for (const [k, u] of Object.entries(total).sort((x, y) => y[1].summoned - x[1].summoned)) console.log(k.padEnd(18), Object.entries(u).map(([f, v]) => `${f} ${v}`).join('  '));
