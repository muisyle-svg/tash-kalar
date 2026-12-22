/* The example boards of "Try a card" also need the card's formation. This finds where to put it: the fewest extra pieces with which
   the card can be summoned on the example's square and still ends as its "after" picture. Writes ex.f (squares relative to the picture).
   node tools/mekari/example.js [--write]   Run it after changing a pattern or an example. */
const fs = require('fs'), path = require('path'), R = path.resolve(__dirname, '../..'), SV = require(R + '/assets/solver.js'), file = R + '/data/mekari.json';
const cards = require(R + '/data/cards.json'), mk = require(file), X = SV._; SV.setCards({ ...cards, decks: [...cards.decks, { name: 'Mekari', cards: mk.cards }] });
const val = ch => ({ c: 1, s: 1, h: 2, S: 2, T: 2, l: 3, C: -1, H: -2, L: -3 })[ch] || 0;
const TURN = [(x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y], (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x]];
function ends(b, name, sq, want, cap = 60000) {   // can the example be played, and on how many squares does the card fit?
  const board = {}; b.forEach((v, i) => { if (v) board[`${i % 9 + 1},${Math.floor(i / 9) + 1}`] = v; });
  const all = X.successors(X.initState({ board, hand: [name], actions: 1 }), {}).filter(t => t.lab && t.lab[0] === 'summon'), st = all.filter(t => t.lab[2] === sq), seen = new Set(); let ok = !want && st.length > 0;
  while (!ok && st.length && seen.size < cap) { const t = st.pop(), k = X.hash(t).join(); if (seen.has(k)) continue; seen.add(k); if (!want || want.every((v, i) => v === t.b[i])) ok = true; if (t.q.length) st.push(...X.successors(t, {})); }
  return ok ? new Set(all.map(t => t.lab[2])).size : 0;
}
let text = fs.readFileSync(file, 'utf8');
for (const c of mk.cards) {
  const e = c.ex, w = e.b[0].length, ox = e.edge === 1 ? 9 - w : e.edge === 2 ? 1 : Math.floor((9 - w) / 2), oy = e.edge === 2 ? 1 : 3, at = (x, y) => (oy + y) * 9 + ox + x;
  const read = (rows, s) => { const b = Array(81).fill(0); let sq = -1; rows.forEach((r, y) => [...r].forEach((ch, x) => { if (s && 'sST'.includes(ch)) sq = at(x, y); else b[at(x, y)] = val(ch); })); return { b, sq }; };
  const { b, sq } = read(e.b, true), after = read(e.a).b, cells = []; let s; c.pattern.forEach((r, y) => [...r].forEach((ch, x) => { if ('SX'.includes(ch)) s = [x, y]; if ('1X'.includes(ch)) cells.push([x, y]); }));
  const found = [];
  for (const T of TURN) {
    const sqs = cells.map(([x, y]) => { const [p, q] = T(x - s[0], y - s[1]), cx = sq % 9 + p, cy = Math.floor(sq / 9) + q; return cx < 0 || cx > 8 || cy < 0 || cy > 8 || !X.SQS.includes(cy * 9 + cx) ? -1 : cy * 9 + cx; });
    if (sqs.some(i => i < 0 || b[i] < 0)) continue;
    const add = sqs.filter(i => !b[i]), start = b.slice(), want = after.slice(); if (add.some(i => i !== sq && after[i])) continue; for (const i of add) { start[i] = 1; if (i !== sq) want[i] = 1; }
    const n = ends(start, c.name, sq, c.name === 'Replicator' ? null : want); if (n) found.push({ add, n });
  }
  found.sort((p, q) => p.add.length - q.add.length || p.n - q.n);
  const f = found[0] && found[0].add.map(i => [i % 9 - ox, Math.floor(i / 9) - oy]);
  console.log(c.name.padEnd(18), f ? `${JSON.stringify(f)} (fits on ${found[0].n} square${found[0].n > 1 ? 's' : ''})` : 'NOT POSSIBLE');
  if (f) { c.ex.f = f; const q = text.split('\n'), i = q.findIndex(l => l.startsWith(`{"name": "${c.name}"`) && l.includes('"pattern"')), l = q[i].replace(/, "f": \[(\[-?\d+, -?\d+\](, )?)*\]/, ''); q[i] = l.replace(/("ex": \{"b": \[[^\]]*\])/, `$1, "f": ${JSON.stringify(f).replace(/,/g, ', ')}`); text = q.join('\n'); }
}
JSON.parse(text); if (process.argv.includes('--write')) fs.writeFileSync(file, text);
