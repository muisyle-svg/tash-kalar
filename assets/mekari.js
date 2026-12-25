/* Mekari playtest page (#/mekari): play whole games with Alex's own school, try single cards on a free board, change
   formations, keep notes. Loaded only when the page is opened (app.js). Card data: data/mekari.json, drawings: mekari-art.js,
   effects: solver.js ("Mekari"). First half: the game itself (no page, also used by tools/mekari in Node). Second half: the page. */
'use strict';
const MKG = (() => {
  const sv = () => typeof SV !== 'undefined' ? SV : require('./solver.js');
  const pze = () => typeof PZE !== 'undefined' ? PZE : require('./puzzle.js');
  const plg = () => typeof PLG !== 'undefined' ? PLG : require('./playlog.js');
  let CARDS = null, LEG = null, VAL = null;
  // cards = data/cards.json plus the Mekari deck.
  function setCards(cards) { CARDS = cards; LEG = new Set(cards.legends.map(c => c.name)); VAL = Object.fromEntries(cards.tasks.map(t => [t.name, t.value])); sv().setCards(cards); }
  const deckOf = school => CARDS.decks.find(d => d.name === school).cards.map(c => c.name);
  const keyOf = i => `${i % 9 + 1},${Math.floor(i / 9) + 1}`;
  const copy = x => JSON.parse(JSON.stringify(x));

  // Random numbers from g.rs, so a saved game goes on the same way.
  function rnd(g) { g.rs = (g.rs + 0x6D2B79F5) >>> 0; let t = g.rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function shuffle(g, arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd(g) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  const task = n => CARDS.tasks.find(t => t.name === n);
  // The next task may not have the same type as two of the tasks on offer; such a card goes to the bottom of the pile.
  function nextTask(g) {
    for (let k = g.tasks.length; k > 0; k--) { const t = g.tasks.shift(); if (g.offer.filter(o => task(o).type === task(t).type).length < 2) return t; g.tasks.push(t); }
    return null;
  }
  // Player 0 is Mekari, player 1 the other school. o: { seed, opp, first (0 | 1), hand: [Mekari cards to start with] }
  function newGame(o) {
    const g = { seed: o.seed, rs: o.seed >>> 0, board: Array(81).fill(0), turn: 0, toMove: o.first ? 1 : 0, first: o.first ? 1 : 0, extra: false, trig: null, phase: null, over: false, legSeen: [], flareUsed: [], offer: [], next: null, log: [], use: {} };
    g.legDeck = shuffle(g, [...LEG]); g.flareDeck = shuffle(g, [...CARDS.flares.keys()]);
    // Setup: no advanced task among the first three, and not three of one type.
    const pile = shuffle(g, CARDS.tasks.map(t => t.name)), back = [];
    while (g.offer.length < 3) { const t = pile.shift(); if (task(t).advanced || (g.offer.length === 2 && g.offer.every(x => task(x).type === task(t).type))) back.push(t); else g.offer.push(t); }
    g.tasks = shuffle(g, [...pile, ...back]); g.next = nextTask(g);
    g.pl = ['Mekari', o.opp].map(school => ({ school, deck: shuffle(g, deckOf(school)), hand: [], legends: [], flare: -1, pend: null, mot: 0, frozen: null, disc: [], pile: [], gw: -1, fab: 0, less: 0, pts: 0, sup: [17, 3], seen: [], turns: 0 }));
    const want = (o.hand || []).filter(c => g.pl[0].deck.includes(c)).slice(0, 3); g.pl[0].deck = [...want, ...g.pl[0].deck.filter(c => !want.includes(c))];
    for (const p of g.pl) { p.hand = p.deck.splice(0, 3); p.legends = g.legDeck.splice(0, 2); p.flare = g.flareDeck.shift(); }
    for (const c of g.pl[0].hand) use(g, c).drawn++;
    return g;
  }
  // What happened to each Mekari card this game.
  const use = (g, c) => g.use[c] = g.use[c] || { drawn: 0, summoned: 0, held: 0, thrown: 0, returned: 0, killed: 0, moved: 0, lost: 0 };

  const counts = b => { let mn = 0, mu = 0, mL = 0, on = 0, ou = 0, oL = 0; for (const v of b) { if (v > 0) { mn++; if (v > 1) mu++; if (v === 3) mL++; } else if (v < 0) { on++; if (v < -1) ou++; if (v === -3) oL++; } } return { mn, mu, mL, on, ou, oL }; };
  function scores(g) { const c = counts(g.board), [a, b] = g.pl; return [a.pts + c.mL - (a.pend ? 2 : 0), b.pts + c.oL - (b.pend ? 2 : 0)]; }
  function winner(g) { const [s0, s1] = scores(g), c = counts(g.board); return s0 !== s1 ? +(s1 > s0) : c.mu !== c.ou ? +(c.ou > c.mu) : c.mn !== c.on ? +(c.on > c.mn) : -1; }
  const isLast = g => g.phase === 'last' && g.trig === g.toMove;
  // The position for the solver, seen by the player to move (+ = their pieces).
  function posFor(g) {
    const p = g.toMove, me = g.pl[p], op = g.pl[1 - p], board = {}; g.board.forEach((v, i) => { if (v) board[keyOf(i)] = p ? -v : v; });
    return { board, mek: me.school === 'Mekari', gateway: me.gw >= 0 ? keyOf(me.gw) : null, ogw: op.gw, fab: me.fab, ofab: op.fab, start: true, hand: [...me.hand, ...me.legends], pending: me.pend, mot: me.mot || 0, frozen: me.frozen, discard: me.disc.slice(),
      flare: me.flare, actions: Math.max(0, (g.turn === 0 ? 1 : 2) - me.less), first: me.turns === 0, offer: g.offer.slice(), myPoints: me.pts, oppPoints: op.pts, oppPending: !!op.pend,
      lastTurn: isLast(g), deck: me.deck.length, supply: { myNL: me.sup[0], myL: me.sup[1], opNL: op.sup[0], opL: op.sup[1] } };
  }
  // What the player to move could know at the table, for the computer: never the other hand.
  function infoFor(g) {
    const p = g.toMove, me = g.pl[p], op = g.pl[1 - p], pool = deckOf(op.school).filter(c => !op.seen.includes(c) && c !== op.pend && c !== op.frozen), lp = [...LEG].filter(c => !g.legSeen.includes(c) && !me.legends.includes(c));
    return { next: g.next, oppBeings: pool.map(c => [c, Math.min(1, 3 / Math.max(1, pool.length))]), oppLegs: lp.map(c => [c, Math.min(1, 2 / Math.max(1, lp.length))]), oppPend: op.pend,
      flares: [...CARDS.flares.keys()].filter(k => k !== me.flare), myPool: me.deck.slice(), oppDeck: op.deck.length, endTrig: g.trig != null };
  }
  const met = (g, s) => g.offer.filter(t => sv().TASKS[t](s)).sort((a, b) => VAL[b] - VAL[a]);

  /* End the turn of the player to move. r: { s (the solver's end state), claim, steps: [{ lines, b, lab }], discarded: [cards], ret: { b, l, f } (returned to the
     deck bottoms), kiskin (card put back on top of the deck), path (every solver state of the turn, recorded for the replay), P }. Steps and boards are kept in the log with + = Mekari. */
  function endTurn(g, r) {
    const p = g.toMove, me = g.pl[p], op = g.pl[1 - p], s = r.s, sg = p ? -1 : 1, ret = r.ret || { b: [], l: [], f: false }, before = [...me.hand, ...me.legends, ...(me.pend ? [me.pend] : [])];
    const summons = r.steps.filter(x => x.lab && x.lab[0] === 'summon').map(x => x.lab[1]);
    g.board = Array.from(s.b, v => v ? v * sg : 0);
    const left = [...s.hand, ...(s.pend ? [s.pend] : [])].filter(c => !ret.b.includes(c) && !ret.l.includes(c)), gone = before.filter(c => !left.includes(c) && !ret.b.includes(c) && !ret.l.includes(c));
    for (const c of gone) { if (LEG.has(c)) g.legSeen.push(c); else { me.seen.push(c); if (c !== 'Fabricator' || !summons.includes(c)) me.pile.push(c); } } // a Fabricator stays in front of its player
    if (s.frozen) me.pile = me.pile.filter(c => c !== s.frozen); if (me.frozen && me.frozen !== s.frozen && !me.pile.includes(me.frozen)) me.pile.push(me.frozen);
    if (s.hh && me.deck.length) { me.deck.push('Hell Hound'); me.seen = me.seen.filter(c => c !== 'Hell Hound'); me.pile = me.pile.filter(c => c !== 'Hell Hound'); }
    me.hand = left.filter(c => !LEG.has(c) && c !== s.pend); me.legends = left.filter(c => LEG.has(c)); me.pend = s.pend; me.mot = s.mot || 0; me.frozen = s.frozen; me.disc = s.disc.slice();
    me.gw = s.gw; op.gw = s.ogw; me.fab = s.fab; me.sup = [s.sup[0], s.sup[1]]; op.sup = [s.sup[2], s.sup[3]]; me.less = 0; op.less = s.al || 0;
    if (me.flare >= 0 && (s.flare < 0 || ret.f)) { if (ret.f) g.flareDeck.push(me.flare); else g.flareUsed.push(me.flare); me.flare = -1; }
    me.deck.push(...ret.b); g.legDeck.push(...ret.l);
    // Card records (Mekari only): enemy pieces gone or on another square once the effect has finished.
    if (!p) {
      let b = r.start, cur = null; const close = nb => { if (cur) { const u = use(g, cur), e = x => { const o = []; x.forEach((v, i) => { if (v < 0) o.push(i); }); return o; }, was = e(b), now = e(nb), m = x => x.filter(v => v > 0).length; u.killed += Math.max(0, was.length - now.length); u.moved += now.filter(i => !was.includes(i)).length; u.lost += Math.max(0, m(b) + 1 - m(nb)); } };
      let prev = r.start; for (const x of r.steps) { if (x.lab) { close(prev); b = prev; cur = x.lab[0] === 'summon' && !LEG.has(x.lab[1]) ? x.lab[1] : null; } prev = x.b; } close(prev);
      for (const c of new Set(summons)) if (!LEG.has(c)) use(g, c).summoned++;
      for (const c of r.discarded || []) if (!LEG.has(c)) use(g, c).thrown++; for (const c of ret.b) use(g, c).returned++; for (const c of me.hand) use(g, c).held++;
    }
    const claim = r.claim && g.offer.includes(r.claim) ? r.claim : null;
    if (claim) { me.pts += VAL[claim]; g.offer = g.offer.filter(t => t !== claim); if (g.next) g.offer.push(g.next); g.next = nextTask(g); }
    if (r.kiskin && me.pile.includes(r.kiskin)) { me.pile.splice(me.pile.indexOf(r.kiskin), 1); me.deck.unshift(r.kiskin); me.seen = me.seen.filter(c => c !== r.kiskin); }
    // Draw back to 3 beings (a pending being counts), 2 legends and a flare.
    let drew = 0; const want = Math.max(0, 3 - me.hand.length - (me.pend ? 1 : 0)) + (s.xd || 0), got = [];
    for (; drew < want && me.deck.length; drew++) got.push(me.deck.shift());
    me.hand.push(...got); if (!p) for (const c of got) use(g, c).drawn++;
    const legs = 2 + (summons.includes('Forest Mystic') ? 1 : 0); while (me.legends.length < legs && g.legDeck.length) me.legends.push(g.legDeck.shift());
    if (me.flare < 0) { if (!g.flareDeck.length) g.flareDeck = shuffle(g, g.flareUsed.splice(0)); if (g.flareDeck.length) me.flare = g.flareDeck.shift(); }
    me.turns++;
    // The end of the game is checked at the end of a turn; then the opponent plays once more and the last player once more. Time Elemental's extra turn always comes.
    const more = summons.includes('Time Elemental'), [s0, s1] = scores(g);
    if (g.trig == null) { if (s0 >= 9 || s1 >= 9 || (drew > 0 && !me.deck.length)) { g.trig = p; g.phase = 'opp'; } }
    else if (!more) { if (g.trig !== p) g.phase = 'last'; else if (g.phase === 'last') g.over = true; }
    g.log.push({ turn: g.turn, p, extra: g.extra, xt: more ? 1 : 0, at: Date.now(), kis: r.kiskin || null, rec: r.path ? plg().record(r.path, pze().sideText) : null, claim, steps: r.steps.map(x => ({ lines: x.lines, lab: x.lab || null, b: x.b.map(v => v ? v * sg : 0) })), board: g.board.slice(), scores: [s0, s1], P: r.P ?? null, ret: [...ret.b, ...ret.l, ...(ret.f ? ['their flare'] : [])], trig: g.trig === p && g.phase === 'opp' && !g.log.some(l => l.trig) });
    g.extra = more; g.turn++; if (!more) g.toMove = 1 - p;
    return g;
  }

  // The steps of a searched line, with what each changes: the same line played through the solver's own choices.
  function follow(pos, trace, full) {
    const same = (t, x) => t.act === x.act && t.flare === x.flare && t.pend === x.pend && t.frozen === x.frozen && t.hand.length === x.hand.length && x.b.every((v, i) => t.b[i] === v);
    const first = sv()._.initState(pos), steps = trace.steps; let n = 0;
    const go = (s, k) => { if (k >= steps.length) return []; if (++n > 3000) return null; for (const t of sv().choices(s, true)) if (same(t, steps[k])) { const r = go(t, k + 1); if (r) return [t, ...r]; } return null; };
    const path = go(first, 1) || go(first, 0); if (!path) return null;
    if (full) full.push(first, ...path); const out = []; let a = first;
    for (const t of path) { const lines = pze().describe(a, t); if (t.lab || !out.length) out.push({ lab: t.lab, lines, b: Array.from(t.b) }); else { const o = out[out.length - 1]; o.lines.push(...lines); o.b = Array.from(t.b); } a = t; }
    return out.filter(x => x.lines.length);
  }
  // The computer's answer -> what endTurn needs. A discard action has to be at least a point of win chance better than playing on.
  function fromBest(g, pos, res) {
    let b = res && res.best; let s0 = sv()._.initState(pos); while (s0.q.length) s0 = sv().choices(s0)[0];
    if (!b) return { s: s0, claim: null, steps: [], start: Array.from(s0.b), path: [s0] };
    const dis = x => x.labs.some(l => l[0] === 'discard'); if (dis(b)) { const o = res.alts.find(x => !dis(x)); if (o && b.P - o.P < .01) b = o; }
    const path = [], steps = follow(pos, b.trace, path) || b.labs.map(lab => ({ lab, lines: [pze().labelText({ lab })], b: Array.from(b.s.b) }));
    const me = g.pl[g.toMove], pile = [...me.pile, ...b.labs.filter(l => l[0] === 'summon' && l[1] !== 'Kiskin Spirit' && !LEG.has(l[1])).map(l => l[1])];
    return { s: b.s, claim: b.f && b.f.claim || null, ret: b.f && b.f.ret || null, steps, path: path.length ? path : null, start: Array.from(s0.b), P: b.P, discarded: b.labs.filter(l => l[0] === 'discard').map(l => l[1]), kiskin: b.labs.some(l => l[1] === 'Kiskin Spirit') ? pile[pile.length - 1] : null };
  }
  const lists = { deck: deckOf, get leg() { return [...LEG]; }, get fl() { return [...CARDS.flares.keys()]; }, get task() { return CARDS.tasks.map(t => t.name); } };
  /* The game as it stood before turn i (from 0) of a recorded game R (playlog.js), without its log. Records from before the piles were kept get what is left
     of them in a new random order. */
  function restore(R, i, seed) {
    const x = R.st[i], P = plg(), D = x.dk, first = R.first, toMove = x.tm ?? (R.tn[i] ? R.tn[i].p : 1 - R.tn[i - 1].p), leg = lists.leg, fl = lists.fl, past = R.tn.slice(0, i);
    const g = { seed: R.id, rs: x.rs ?? (seed >>> 0), board: P.dec(x.b), turn: i, toMove, first, extra: !!x.ex, trig: x.tr ?? null, phase: x.ph || null, over: false, offer: x.o.slice(), next: x.n, use: {} };
    const legs = past.flatMap(t => t.x).filter(s => s.l && s.l[0] === 'summon' && LEG.has(s.l[1])).map(s => s.l[1]), un = (k, all, rest) => D ? P.uncode(D[k], all) : shuffle(g, rest());
    g.legSeen = D ? P.uncode(D[6], leg) : legs; g.flareUsed = D ? P.uncode(D[4], fl) : [];
    g.legDeck = un(2, leg, () => leg.filter(c => !legs.includes(c) && !x.pl.some(q => q.l.includes(c)))); g.flareDeck = un(3, fl, () => fl.filter(f => !x.pl.some(q => q.f === f)));
    g.tasks = un(5, lists.task, () => lists.task.filter(t => !x.o.includes(t) && t !== x.n && !past.some(l => l.claim === t)));
    g.pl = x.pl.map((q, k) => { const school = k ? R.opp : 'Mekari', all = deckOf(school); const deck = un(k, all, () => all.filter(c => !q.h.includes(c) && !q.pi.includes(c) && c !== q.pe && c !== q.fr && !(c === 'Fabricator' && q.fab)));
      return { school, deck, hand: q.h.slice(), legends: q.l.slice(), flare: q.f, pend: q.pe, mot: q.mo || 0, frozen: q.fr, disc: x.di ? x.di[k].slice() : [], pile: q.pi.slice(), gw: q.gw, fab: q.fab, less: q.le || 0, pts: q.pt, sup: q.su.slice(), seen: D ? P.uncode(D[7 + k], all) : q.pi.slice(), turns: past.filter(t => t.p === k).length }; });
    return g;
  }
  // Swap a card in hand for one from the deck (testing).
  function swapCard(g, p, out, into) { const me = g.pl[p], i = me.hand.indexOf(out), j = me.deck.indexOf(into); if (i < 0 || j < 0) return; me.hand[i] = into; me.deck[j] = out; if (!p) { use(g, into).drawn++; const u = use(g, out); u.drawn = Math.max(0, u.drawn - 1); } }

  /* ---------- choices as clicks (the Mekari cards say themselves which squares to click: t.clk) ---------- */
  function clickable(base, opts) {
    if (!opts.some(t => t.clk)) return pze().clickable(base, opts);
    const w = base.q[base.q.length - 1] || {};
    return pze().again(base, byAim(opts.map(t => { const c = t.clk || { sq: [], ks: [] }, full = (t.ops || []).length; return { t, ops: t.ops || [], pre: 0, ord: true, need: Math.max(1, c.sq.length), sq: c.sq, ks: c.ks, at: c.sq.map((x, i) => i === c.sq.length - 1 ? full : c.ks[i] === 'move' || c.ks[i] === 'swap' ? 0 : 1), label: c.label || undefined, ...(c.dir != null ? { dir: c.dir, ray: c.ray, ord: false } : {}) }; }), w));
  }
  // Where one click could mean two moves, the next click tells: after "move there" the piece on that square is clicked again to destroy it, or the square
  // behind it to push it on. The Reactor Knight stays when it is clicked twice, and sets off its whole shockwave when its square is clicked.
  function byAim(cands, w) {
    const { xy, at } = sv()._, to = new Map(), MV = /^(Combat m|M)ove$/, PU = /^(Push|Shove)$/;
    for (const c of cands) if (c.sq.length === 2 && c.ks[0] === 'move' && c.label) { const k = c.sq.join(); if (!to.has(k)) to.set(k, []); to.get(k).push(c); }
    const more = (c, i, k, sign) => { const full = c.at[c.at.length - 1]; Object.assign(c, { sq: [...c.sq, i], ks: [...c.ks, k], at: [...c.at.slice(0, -1), 0, full], need: 3, badge: { 2: sign } }); };
    for (const l of to.values()) if (l.some(c => MV.test(c.label)) && l.some(c => PU.test(c.label))) for (const c of l) {
      const [a, b] = c.sq, [x, y] = xy(a), [p, q] = xy(b), d = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]].findIndex(([e, f]) => e === p - x && f === q - y);
      if (PU.test(c.label)) more(c, at(2 * p - x, 2 * q - y), 'push', ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][d]); else more(c, b, 'onto', '✕');
    }
    for (const c of cands) if (c.label === 'Stay here' && w.sq != null) Object.assign(c, { sq: [w.sq, w.sq], ks: ['move', 'stay'], at: [0, 0], badge: { 1: '✓' } });
      else if (/^Move (them all|the rest)$/.test(c.label) && w.c != null) Object.assign(c, { sq: [w.c], ks: ['all'], at: [(c.ops || []).length] });
    return cands;
  }
  function fold(ways) {
    const from = new Map(), seen = new Set(), opts = [];
    for (const w of ways) for (const o of pze().options(w.t, true)) { const k = pze().sig(o) + pze().clicks(o) + pze().wayOf(o) + ((o.ops || [])[0] || [])[0] + (o.clk && o.clk.label || ''); if (!seen.has(k)) { seen.add(k); opts.push(o); from.set(o, w.t); } }
    const st = pze().stepOf(ways[0].t, opts, clickable); return { ...st, path: c => { const p = st.path(c); return [from.get(p[0]), ...p]; } };
  }
  return { lists, restore, setCards, newGame, posFor, infoFor, endTurn, scores, winner, counts, met, isLast, follow, fromBest, swapCard, clickable, fold, copy, keyOf, use, isLeg: n => LEG.has(n), val: n => VAL[n], task };
})();

/* ---------- the page ---------- */
const MK_KEY = 'tk-mekari', MK_GAME = 'tk-mekari-game', MK_SPEED = { 1: ['Fast', 1500, 3e5], 2: ['Normal', 5000, 1e6], 3: ['Strong', 15000, 3e6] };
const MK_VERDICT = { weak: 'Too weak', ok: 'Fine', strong: 'Too strong', unclear: 'Unclear', dull: 'Not fun' };
const MK = { data: null, g: null, snaps: [], T: null, box: null, show: null, wait: null, tab: '' };
// Saved data from before two cards were renamed.
const mkRead = (k, d) => JSON.parse(JSON.stringify(store.get(k, d)).replace(/Replicator/g, 'Fabricator').replace(/Overclock Priest/g, 'Dynamo'));
const mkSaved = () => ({ notes: [], games: [], patterns: {}, hints: true, both: false, speed: 1, ...mkRead(MK_KEY, {}) });
const mkSave = o => store.set(MK_KEY, { ...mkSaved(), ...o });
const mkVersion = () => (([...document.scripts].map(s => s.src).find(s => /app\.js\?v=/.test(s)) || '').match(/v=(\d+)/) || [])[1] || '';
const mkBase = n => MK.data.cards.find(c => c.name === n);
const mkMarks = p => p.join('').split('r').length + (/\//.test(p.join('')) ? '/' : '');
const mkCardOf = n => { const c = mkBase(n), p = (MK.pat || mkSaved().patterns)[n]; return c && p && mkMarks(p) === mkMarks(c.pattern) && p.join() !== c.pattern.join() ? { ...c, pattern: p, changed: true } : c; };
const mkCards = () => MK.data.cards.map(c => mkCardOf(c.name));
const mkFull = () => ({ ...(MK.base || S.cards), decks: [...(MK.base || S.cards).decks, { name: 'Mekari', cards: mkCards() }] });
const mkSkin = d => d === 'Imperial' ? 'Northern' : d;
async function mkLoadData() {
  if (!MK.data) MK.data = await fetch('data/mekari.json?t=' + Date.now()).then(r => r.json());
  if (typeof SV === 'undefined') await (PZ_SV = PZ_SV || new Promise((ok, no) => { const el = document.createElement('script'); el.src = 'assets/solver.js?v=' + mkVersion(); el.onload = ok; el.onerror = () => { PZ_SV = null; no(new Error('solver.js')); }; document.head.append(el); })); // one load, shared with the puzzles
  MKG.setCards(mkFull());
  if (!cardIndex) buildCardIndex(); for (const c of mkCards()) cardIndex[c.name] = { kind: 'card', ...c, deck: 'Mekari' };
}
async function pageMekari(tab, arg) {
  try { await mkLoadData(); } catch (e) { $('#app').innerHTML = `<p class="bad">Could not load the page: ${esc(e.message)}</p>`; return; }
  tab = ['try', 'cards', 'rules', 'notes'].includes(tab) ? tab : 'play'; MK.tab = tab;
  if (MK.show) MK.show = null;
  $('#app').innerHTML = `${MK_DEFS}<div class="mkhead"><h1>Mekari playtest</h1><nav class="tabs">${[['play', 'Play a game'], ['try', 'Try a card'], ['cards', 'Cards'], ['rules', 'Rules'], ['notes', 'Notes and results']].map(([k, l]) => `<a href="#/mekari${k === 'play' ? '' : '/' + k}" class="${k === tab ? 'on' : ''}" ${k === tab ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>${mkFaceSwitch()}</div><div id="mk"></div>`;
  ({ play: mkPlay, try: () => mkTry(decodeURIComponent(arg || '')), cards: mkCardsPage, rules: mkRulesPage, notes: mkNotesPage })[tab]();
  if (tab === 'notes' || !MK.synced) mkSync();
}
const mkHere = tab => MK.tab === tab && /^#\/mekari/.test(location.hash) && !!$('#mk');
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => { if (!/^#\/mekari/.test(location.hash)) { MK.show = null; mkStop(); } });

/* ----- cards and pieces ----- */
const MK_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<linearGradient id="mk-br" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0cf83"/><stop offset=".5" stop-color="#c08d3a"/><stop offset="1" stop-color="#7a5320"/></linearGradient>
<linearGradient id="mk-st" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c3cdc9"/><stop offset=".5" stop-color="#84918d"/><stop offset="1" stop-color="#4b5754"/></linearGradient>
<radialGradient id="mk-bg1" cx=".64" cy=".55" r=".75"><stop offset="0" stop-color="#8fae9d"/><stop offset=".45" stop-color="#47685f"/><stop offset="1" stop-color="#162421"/></radialGradient>
<radialGradient id="mk-bg2" cx=".64" cy=".55" r=".75"><stop offset="0" stop-color="#e0a35a"/><stop offset=".45" stop-color="#7c4a2b"/><stop offset="1" stop-color="#1f1512"/></radialGradient></defs></svg>`;
function mkPattern(c, u = 27) {
  const p = c.twin ? c.pattern.map(r => r.replace('r', 'S')) : c.pattern, w = Math.max(...p.map(r => r.length)); let o = '';
  p.forEach((r, y) => [...r.padEnd(w, '.')].forEach((ch, x) => { o += `<rect x="${x * u + 2}" y="${y * u + 2}" width="${u}" height="${u}" fill="${ch === 'r' ? '#e8702a' : '#0e1715'}" fill-opacity="${ch === 'r' ? .85 : .6}" stroke="#e9dfc6" stroke-opacity=".55"/>`; }));
  p.forEach((r, y) => [...r].forEach((ch, x) => { const X = x * u + 2, Y = y * u + 2; if ('SX'.includes(ch)) o += `<rect x="${X + 1}" y="${Y + 1}" width="${u - 2}" height="${u - 2}" fill="#fff" fill-opacity=".3" stroke="#fff" stroke-width="3.5"/>`; if ('1X'.includes(ch)) o += `<circle cx="${X + u / 2}" cy="${Y + u / 2}" r="8.5" fill="#f0cf83" stroke="#2b1c08" stroke-width="2"/>`; }));
  if (c.name === 'Conveyor Belt') { const y = p.findIndex(r => /r/.test(r)) * u + 2; o += `<path d="M${u * .72 + 2} ${y + 7}L8 ${y + u / 2}L${u * .72 + 2} ${y + u - 7}M${(w - .72) * u + 2} ${y + 7}L${w * u - 4} ${y + u / 2}L${(w - .72) * u + 2} ${y + u - 7}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`; }
  // The directions of the effect: arrows from the summoning square, outward.
  const S = p.flatMap((r, y) => [...r].map((ch, x) => ({ ch, x, y }))).find(q => q.ch === 'S' || q.ch === 'X');
  p.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === '/' && S) o += `<path transform="translate(${(x + .5) * u + 2} ${(y + .5) * u + 2}) rotate(${Math.atan2(y - S.y, x - S.x) * 180 / Math.PI})" d="M-9 0H5M0-7L8 0L0 7" fill="none" stroke="#7fe3cf" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`; }));
  return { svg: o, w: w * u + 4, h: p.length * u + 4 };
}
const mkRankIcon = r => r === 1 ? '<path d="M-6 5L0-6L6 5Z" fill="#f0cf83"/>' : '<path d="M-6 0L0-9L6 0ZM-6 9L0 0L6 9Z" fill="#f0cf83"/>';
// Two sets of card faces: 'painted' (img/mekari/, laid out like the printed cards) and 'drawn' (mekari-art.js). A choice per browser.
const mkFace = () => mkRead('tk-mekari-art', 'painted') === 'drawn' ? 'drawn' : 'painted';
const mkFaceSwitch = () => `<span class="mkface" role="group" aria-label="Card art"><span class="small muted">Card art</span>${[['painted', 'Painted'], ['drawn', 'Drawn']].map(([k, l]) => `<button type="button" data-face="${k}" aria-pressed="${k === mkFace()}">${l}</button>`).join('')}</span>`;
if (typeof document !== 'undefined') document.addEventListener('click', e => { // swaps the cards where they are, so nothing under way is lost
  const b = e.target.closest && e.target.closest('[data-face]'); if (!b) return;
  store.set('tk-mekari-art', b.dataset.face); document.querySelectorAll('[data-face]').forEach(x => x.setAttribute('aria-pressed', x.dataset.face === b.dataset.face));
  document.querySelectorAll('.mkc[data-mk]').forEach(x => { x.outerHTML = mkCard(x.dataset.mk, x.hasAttribute('data-mini')); });
});
// Where the formation goes over the painting: l(eft), r(ight) or c(entre); its last row always ends just above the text.
const MK_GRID = { Shifter: 'l', Redirector: 'c', Actuator: 'r', Transposer: 'c', Adjuster: 'r', Leverguard: 'r', 'Flipper Robot': 'l', Duplicator: 'c', Magnetar: 'r', 'Mass Driver': 'r', 'Chain Warden': 'l', 'Conveyor Belt': 'c', 'Iron Marshal': 'r', Fabricator: 'r', 'Reactor Knight': 'l', Dynamo: 'r', 'Assembly Master': 'r', 'Ram Unit': 'c' };
const MK_WRENCH = 'M-1.5-5V6.2A2.4 2.4 0 1 0 1.5 6.2V-5A3.9 3.9 0 0 0 2.7-11.4V-8L0-6.6L-2.7-8V-11.4A3.9 3.9 0 0 0-1.5-5Z'; // common = one wrench, heroic = two crossed, like the swords of the Imperial cards
const mkWrench = (a, s) => `<path d="${MK_WRENCH}" transform="rotate(${a}) scale(${s})" fill="#33261b"/>`;
function mkPaintedGrid(c, mini) {
  const p = c.twin ? c.pattern.map(r => r.replace('r', 'S')) : c.pattern, h = p.length, w = Math.max(...p.map(r => r.length)), u = Math.min(28.5, 118 / h) * (mini ? Math.min(1.75, 226 / (w * 28.5), 4.4 / h) : 1), side = MK_GRID[c.name];
  const x0 = side === 'c' || mini ? 125 - w * u / 2 : side === 'l' ? 17 : 233 - w * u, y0 = 281 - h * u, over = 4; let o = '', top = '';
  const S = p.flatMap((r, y) => [...r].map((ch, x) => ({ ch, x, y }))).find(q => q.ch === 'S' || q.ch === 'X'), line = d => `<path d="${d}" stroke="#2a1a10" stroke-opacity=".75" stroke-width="3.4"/><path d="${d}" stroke="#ecd9b4" stroke-width="1.7"/>`;
  p.forEach((r, y) => [...r.padEnd(w, '.')].forEach((ch, x) => {
    const X = x0 + x * u, Y = y0 + y * u, m = `translate(${(X + u / 2).toFixed(1)} ${(Y + u / 2).toFixed(1)})`;
    o += `<rect x="${X.toFixed(1)}" y="${Y.toFixed(1)}" width="${u}" height="${u}" fill="${ch === 'r' ? '#d8401c' : '#3a2416'}" fill-opacity="${ch === 'r' ? .72 : .5}"/>`;
    if ('SX'.includes(ch)) top += `<rect x="${(X + .6).toFixed(1)}" y="${(Y + .6).toFixed(1)}" width="${u - 1.2}" height="${u - 1.2}" rx="1.5" fill="#fff" fill-opacity=".34" stroke="#fff" stroke-width="3"/>`;
    if ('1X'.includes(ch)) top += `<g transform="${m} scale(${(u / 28.5).toFixed(3)})"><circle r="10.6" fill="#f4ecdc" stroke="#2e2015" stroke-width="1.6"/><circle r="8.6" fill="none" stroke="#b9a888" stroke-width=".8"/>${mkWrench(45, .72)}</g>`;
    if (ch === '/' && S) { const a = Math.atan2(y - S.y, x - S.x) * 180 / Math.PI; top += `<path transform="${m} rotate(${a.toFixed(1)})" d="M0-7.5L11.5 0L0 7.5Z" fill="#ffc62e" stroke="#4a2c08" stroke-width="1.2" stroke-linejoin="round"/>`; }
  }));
  for (let i = 0; i <= w; i++) o += line(`M${(x0 + i * u).toFixed(1)} ${(y0 - over).toFixed(1)}V${(y0 + h * u + over).toFixed(1)}`);
  for (let i = 0; i <= h; i++) o += line(`M${(x0 - over).toFixed(1)} ${(y0 + i * u).toFixed(1)}H${(x0 + w * u + over).toFixed(1)}`);
  if (c.name === 'Conveyor Belt') { const y = p.findIndex(r => /r/.test(r)); if (y >= 0) for (const [x, a] of [[0, 180], [w - 1, 0]]) top += `<path transform="translate(${(x0 + (x + .5) * u).toFixed(1)} ${(y0 + (y + .5) * u).toFixed(1)}) rotate(${a})" d="M-4-7L7 0L-4 7Z" fill="#ffc62e" stroke="#4a2c08" stroke-width="1.2" stroke-linejoin="round"/>`; }
  return `<g fill="none">${o}</g>${top}`;
}
function mkPaintedCard(c, mini) {
  const n = c.effect.length, slug = c.name.toLowerCase().replace(/ /g, '-');
  return `<div class="mkc mkpt" data-nocard data-mk="${esc(c.name)}" ${mini ? 'data-mini' : ''} role="img" aria-label="${esc(`${c.name}, ${LEVEL[c.level]}. ${c.effect}`)}"><div class="mkpa" style="background-image:url(img/mekari/frame.webp),url(img/mekari/${slug}.webp?2)"></div><svg viewBox="0 0 250 420" aria-hidden="true"><g transform="translate(27 31.5)">${c.level === 1 ? mkWrench(45, 1.15) : mkWrench(45, 1.15) + mkWrench(-45, 1.15)}</g>${mkPaintedGrid(c, mini)}<text x="54.5" y="39.1">${esc(c.name)}</text></svg><div class="mkpx" style="font-size:${n > 175 ? 6 : n > 135 ? 6.5 : n > 95 ? 6.95 : 8}cqw"><p>${esc(c.effect).replace(/(\d) /g, '$1\u00a0')}</p></div>${c.changed ? '<i class="mkch">changed formation</i>' : ''}</div>`;
}
// A Mekari card in the proportions of the printed cards (250 × 420), sized by its container.
function mkCard(name, mini) {
  const c = mkCardOf(name); if (!c) return artOn() || !allCards().some(x => x.name === name) ? artHTML(name, mkSkin(MK.g ? MK.g.pl[1].school : 'Imperial')) : mkTextCard(allCards().find(x => x.name === name));
  if (mkFace() === 'painted') return mkPaintedCard(c, mini);
  const p = mkPattern(c), k = mini ? Math.min(3, 330 / p.w, 300 / p.h) : Math.min(1.7, 235 / p.w, 165 / p.h); // mini: the formation is what counts
  return `<div class="mkc r${c.level}" data-nocard data-mk="${esc(c.name)}" ${mini ? 'data-mini' : ''} role="img" aria-label="${esc(`${c.name}, ${LEVEL[c.level]}. ${c.effect}`)}"><div class="mkci"><div class="mkct"><svg viewBox="-16 -16 32 32" aria-hidden="true"><circle r="15" fill="#1c2523" stroke="#f0cf83" stroke-width="2"/>${mkRankIcon(c.level)}</svg><b>${esc(c.name)}</b></div>
    <svg class="mkca" viewBox="0 0 440 330" aria-hidden="true"><rect width="440" height="330" fill="url(#mk-bg${c.level})"/><ellipse cx="285" cy="302" rx="175" ry="17" fill="#000" opacity=".4"/>${MK_ART[c.name]()}<g transform="translate(8 8) scale(${k.toFixed(3)})">${p.svg}</g></svg>
    <div class="mkcx ${c.effect.length > 170 ? '' : c.effect.length > 105 ? 'md' : 'lg'}"><p>${esc(c.effect)}</p></div></div>${c.changed ? '<i class="mkch">changed formation</i>' : ''}</div>`;
}
const mkTextCard = c => `<div class="mktc" data-nocard><b>${esc(c.name)}</b>${patternHTML(c.pattern, 12)}<p>${esc(c.effect || '')}</p></div>`;
const mkGear = (r, n) => { let p = ''; for (let i = 0; i < n * 4; i++) { const a = (i + .5) / (n * 4) * 2 * Math.PI, q = i % 4 < 2 ? r : r * .84; p += (i ? 'L' : 'M') + (Math.cos(a) * q).toFixed(1) + ' ' + (Math.sin(a) * q).toFixed(1); } return p + 'Z'; };
// Mekari pieces: the same steel gear for every rank, so they read as one side, with a brass sign: dot (common), chevrons (heroic), star (legendary).
const MK_SIGN = ['', '<circle r="4.8" fill="#f0cf83"/>', '<path d="M-7.5 .5L0-8L7.5 .5ZM-7.5 8L0-.5L7.5 8Z" fill="#f0cf83"/>', '<path d="M0-11.5L3-3.8L11.2-3.3L4.8 1.9L6.9 9.8L0 5.3L-6.9 9.8L-4.8 1.9L-11.2-3.3L-3-3.8Z" fill="#f0cf83"/>'];
const mkPieceSVG = (cx, cy, size, rank) => `<g transform="translate(${cx} ${cy}) scale(${size / 45})"><ellipse cx="1" cy="3" rx="19" ry="18" fill="#000" opacity=".28"/><path d="${mkGear(20, 10)}" fill="#5c6b67" stroke="#1b2321" stroke-width="2.4"/><circle r="13.8" fill="#46534f" stroke="#1b2321" stroke-width="1.8"/>${MK_SIGN[rank]}</g>`;
function mkPiece(v, cx, cy, size, opp) {
  if (v > 0) return mkPieceSVG(cx, cy, size, v);
  if (artOn()) return artPieceSVG(cx, cy, size, mkSkin(opp), -v - 1);
  return `<circle cx="${cx}" cy="${cy}" r="${size * .4}" fill="var(--${opp},var(--furf))" stroke="#fff" stroke-width="2"/>${v < -1 ? `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="700" style="fill:#fff">${v < -2 ? 'L' : 'H'}</text>` : ''}`;
}
/* The board, always + = Mekari. o: opp (school), next / sel / fits / last / arrows (squares), fab (where a Fabricator creates pieces), gw (marked squares), act (squares are buttons), mini. */
const MK_ARROW = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
function mkBoard(b, o = {}) {
  const art = artOn(), size = 432, cell = 48, k0 = cell / 47.6, R = new Set(RP_RED), G = new Set(RP_GREEN), has = (l, i) => !!l && l.includes(i);
  let out = `<svg viewBox="${art ? `-42 -24 ${size + 66} ${size + 66}` : `-16 0 ${size + 16} ${size + 18}`}" class="mkboard ${art ? 'art' : ''}" ${o.mini ? 'aria-hidden="true"' : 'role="group" aria-label="Board"'}>`;
  if (art) out += `<image href="img/board_hf.jpg" x="${-18 * k0}" y="${-18 * k0}" width="${466 * k0}" height="${466 * k0}"/>`;
  if (!o.mini) for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${size + (art ? 36 : 13)}" text-anchor="middle" font-size="11">${'ABCDEFGHI'[i - 1]}</text><text x="${art ? -30 : -8}" y="${(9 - i + .5) * cell + 4}" text-anchor="middle" font-size="11">${i}</text>`;
  for (let i = 0; i < 81; i++) {
    const c = i % 9 + 1, r = Math.floor(i / 9) + 1; if (!RP_ON(c, r)) continue;
    const x = (c - 1) * cell, y = (r - 1) * cell, v = b[i], k = `${c},${r}`, box = (cls, d = 2) => `<rect class="${cls}" x="${x + d}" y="${y + d}" width="${cell - 2 * d}" height="${cell - 2 * d}" rx="4"/>`;
    const mark = `${has(o.fab, i) ? ', the Fabricator creates a heroic piece here at the start of the next turn' : ''}${has(o.gw, i) ? ', Gateway' : ''}`, what = (v ? `${v > 0 ? 'Mekari' : o.opp || 'enemy'} ${['', 'common', 'heroic', 'legendary'][Math.abs(v)]} piece` : 'empty') + mark, act = has(o.next, i) || (o.act && (o.act === true || o.act.includes(i)));
    out += `<g ${o.mini ? '' : `data-sq="${i}" ${act ? 'tabindex="0" role="button"' : ''} aria-label="${PZE.nm(i)}, ${what}"`} class="${act ? 'can' : ''}">${art ? box('hot', 1) : `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${R.has(k) ? '#e3a596' : G.has(k) ? '#b9d6a3' : (c + r) % 2 ? '#efe3cf' : '#e8dac2'}"/>`}${o.mini ? '' : `<title>${PZE.nm(i)}: ${what}</title>`}`;
    if (has(o.last, i)) out += box('last', 1);
    if (v) out += mkPiece(v, x + cell / 2, y + cell / 2, cell * .86, o.opp);
    if (has(o.gw, i)) out += box('gw', 3);
    if (has(o.fab, i)) out += `<g transform="translate(${x + cell - 10} ${y + 10})"><circle r="8" fill="#7fe3cf" stroke="#14110d" stroke-width="1.5"/><path d="M-4 0h8M0-4v8" stroke="#14110d" stroke-width="2"/></g>`;
    if (has(o.fits, i)) out += box('fits', 4);
    if (o.arrows && o.arrows[i] != null) out += `<text class="mkarr" x="${x + cell / 2}" y="${y + cell / 2 + 9}" text-anchor="middle">${MK_ARROW[o.arrows[i]]}</text>`;
    if (has(o.next, i)) out += box(o.zone && o.zone[i] === 2 ? 'next far' : 'next'); if (has(o.sel, i)) out += box('sel');
    if (o.badge && o.badge[i]) out += pzBadge(x + cell - 9, y + 9, o.badge[i]);
    out += '</g>';
  }
  return out + '</svg>';
}
// The card's own before / after example.
function mkExample(c) {
  const val = ch => ({ c: 1, s: 1, h: 2, S: 2, T: 2, l: 3, C: -1, H: -2, L: -3 })[ch] || 0, e = c.ex, one = (rows, first) => {
    const w = rows[0].length, h = rows.length, u = 34; let o = '';
    rows.forEach((r, y) => [...r].forEach((ch, x) => { o += `<rect x="${x * u}" y="${y * u}" width="${u}" height="${u}" fill="${(e.m || []).some(q => q[0] === x && q[1] === y) ? '#f0b98a' : '#efe6d2'}" stroke="#b9ab8d"/>`; }));
    rows.forEach((r, y) => [...r].forEach((ch, x) => { const v = val(ch); if (!v) return; if ('sST'.includes(ch)) o += `<circle cx="${x * u + u / 2}" cy="${y * u + u / 2}" r="${u * .49}" fill="#f6c944"/>`; o += mkPiece(v, x * u + u / 2, y * u + u / 2, u * .86, 'Highland'); if (ch === 'T') o += `<circle cx="${x * u + u - 7}" cy="${y * u + 7}" r="6" fill="#7fe3cf" stroke="#14110d"/>`; }));
    if (first) for (const [x, y] of e.x || []) { const q = `M${x * u + u - 13} ${y * u + u - 13}l10 10m0-10l-10 10`; o += `<path d="${q}" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="${q}" stroke="#b3150f" stroke-width="4.5" stroke-linecap="round"/>`; }
    if (e.edge === 2) o += `<path d="M0 0V${h * u}" stroke="#5a2a12" stroke-width="7"/>`; if (e.edge) o += `<path d="M${w * u} 0V${h * u}" stroke="#5a2a12" stroke-width="7"/>`;
    return `<svg viewBox="-3 -2 ${w * u + 6} ${h * u + 4}" aria-hidden="true">${o}</svg>`;
  };
  return `<div class="mkex" data-nocard><figure>${one(e.b, true)}<figcaption>Before</figcaption></figure><span aria-hidden="true">→</span><figure>${one(e.a, false)}<figcaption>${esc(e.al || 'After')}</figcaption></figure></div><p class="small">${esc(e.t)}${e.act ? ' <b>+1 action.</b>' : ''}</p>`;
}
// The Mekari terms a card text uses (its plural forms count too).
const mkTermsOf = text => MK.data.terms.filter(t => new RegExp(`\\b${t.name}(es|s)?\\b`).test(text));
// Does it give a standard or combat move to a piece of its owner, so that the Mekari rule counts? (The Hell Bull and the Storm Elemental slide.)
const mkMoves = n => mkBase(n) ? !!mkBase(n).mv : !/Hell Bull|Storm Elemental/.test(n) && /(standard|combat) moves?\b/.test(mkEffect(n));
// The Mekari terms for a card or flare; Push and Pull belong to every such move.
const mkTerms = n => {
  const any = mkMoves(n), has = mkTermsOf(mkEffect(n)), l = MK.data.terms.filter(t => has.includes(t) || (any && (t.name === 'Push' || t.name === 'Pull')));
  return (any ? '<p class="small" data-nocard><b>Each of these moves may be a Push or a Pull.</b></p>' : '') + (l.length ? `<dl class="mkterms small" data-nocard>${l.map(t => `<dt>${esc(t.name)}</dt><dd>${esc(t.text)}</dd>`).join('')}</dl>` : '');
};
function mkRulesPage() {
  const uses = t => mkCards().filter(c => mkTermsOf(c.effect).includes(t)).map(c => `<span class="cn" data-card="${esc(c.name)}">${esc(c.name)}</span>`).join(', ');
  const T = MK.data.terms, R = MK.data.rule, main = t => t.name === 'Push' || t.name === 'Pull';
  $('#mk').innerHTML = `<section class="panel mkintro"><h2>The Mekari</h2>${MK.data.intro.map(t => `<p>${esc(t)}</p>`).join('')}</section>
    <section class="panel mkrule" aria-labelledby="mkRuleH"><p class="mkrk">The Mekari rule</p><h2 id="mkRuleH">${esc(R.head)}</h2><p class="mkrs">${esc(R.text)}</p>
      <div class="mkr2">${T.filter(main).map(t => `<div><h3>${esc(t.name)}</h3><p>${esc(t.text)}</p>${mkExample(t)}</div>`).join('')}</div>
      <div class="mkr2 mkryn"><div><b>Counts for</b><ul class="mkrl">${R.yes.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div><div><b>Does not count for</b><ul class="mkrl">${R.no.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div></div></section>
    <h2>Words on the cards</h2>
    <div class="mkrules">${T.filter(t => !main(t)).map(t => `<section class="panel"><h2>${esc(t.name)}</h2><p>${esc(t.text)}</p>${mkExample(t)}<p class="small muted">Used by ${uses(t)}</p></section>`).join('')}</div>
    <p class="small muted">In the pictures, gears are yours, and the yellow ring marks the piece that does the Push or Pull.</p>
    ${MK.data.rules.map(x => `<section class="panel"><h2>${esc(x.title)}</h2><ul class="mkrl" data-nocard>${x.items.map(l => `<li>${esc(l)}</li>`).join('')}</ul></section>`).join('')}
    <section class="panel"><h2>On the cards</h2><ul class="mkrl"><li>Brass dot: one of your pieces, of any rank.</li><li>White frame: the square you summon on.</li><li>Orange: a marked square, used by the effect. It doesn't need to be empty or full to summon.</li><li>Arrows: the directions the effect works in, all the way to the edge of the board. They turn with the formation.</li><li>Formations can be turned and mirrored, as in every school.</li></ul></section>`;
}
const mkEffect = name => { const c = mkCardOf(name) || allCards().find(x => x.name === name), f = /^Flare #(\d+)/.exec(name); return c ? c.effect : f ? `Upper half: ${S.cards.flares[f[1] - 1].heroic_effect} Lower half: ${S.cards.flares[f[1] - 1].total_effect}` : ''; };

/* ----- playing one turn by hand ----- */
/* MK.T: { pos, p (0 = Mekari moves, 1 = the other school), hist: [{ s, lines, lab, last }], past (undo, one click at a time), redo (what each undo left, until a move is made), what is chosen now: card, sq, clicks, mode, pick, ret (cards to return after a discard) }.
   free: the Try a card board. */
function mkTurn(pos, p, o = {}) { const s0 = SV._.initState(pos); return { pos, p, hist: [{ s: s0, lines: [], last: [] }], past: [], redo: [], discarded: [], retd: { b: [], l: [], f: false }, ...o }; }
const mkClear = T => { T.card = T.sq = T.clicks = T.mode = T.pick = T.ret = null; };
const mkNow = T => T.hist[T.hist.length - 1].s;
function mkStep(T, path) {
  let a = mkNow(T); const lines = [], ch = new Set(); path.forEach(t => { lines.push(...PZE.describe(a, t)); a.b.forEach((v, i) => { if (v !== t.b[i]) ch.add(i); }); a = t; });
  T.hist.push({ s: a, lines, lab: path[0].lab || null, last: [...ch], path }); T.redo = []; mkClear(T);
}
function mkMark(T) { const k = JSON.stringify([T.hist.length, T.card, T.sq, T.mode || '', T.pick ?? null, T.clicks || [], T.ret]), i = T.past.findIndex(x => x.k === k); if (i >= 0) T.past.length = i + 1; else T.past.push({ k, n: T.hist.length, ...mkPicked(T) }); }
const mkPicked = x => ({ card: x.card, sq: x.sq, mode: x.mode, pick: x.pick, clicks: x.clicks && x.clicks.slice(), ret: x.ret && x.ret.slice(), discarded: x.discarded.slice(), retd: MKG.copy(x.retd) });
function mkRedo(T) { Object.assign(T, T.redo.pop()); }
function mkUndo(T) { T.redo.push({ hist: T.hist.slice(), past: T.past.slice(), ...mkPicked(T) }); T.past.pop(); const x = T.past[T.past.length - 1]; T.hist.length = x.n; Object.assign(T, mkPicked(x)); }
// The card or flare whose effect is resolving.
function mkSource(T) { for (let i = T.hist.length - 1; i > 0; i--) { const l = T.hist[i].lab; if (l) return l[0] === 'flare' ? `Flare #${l[1] + 1}` : l[1]; } return 'Fabricator'; }
const MK_ASK = { away: 'the enemy piece to move away', flip: 'the piece to flip', pull: 'the piece that slides to the Magnetar', tow: 'the piece to pull along', wave: 'a piece to move it away', all: 'the middle of the shockwave to move them all', push: 'the arrow to push it on', onto: 'the piece again to destroy it', stay: 'the Reactor Knight again to stay where it is', dir: 'a direction', to: 'where it moves', move: 'the piece to move', kill: 'a piece to destroy', up: 'a piece to upgrade', swap: 'a piece to swap', with: 'the piece to swap it with', place1: 'a square to place a piece on', fab: 'a square for the heroic piece' };
const mkAsk = l => { const ks = l.filter(k => !['rank', 'up2', 'act'].includes(k)); return ks.every(k => MK_ASK[k]) ? `Click ${[...new Set(ks.map(k => MK_ASK[k]))].join(', ').replace(/, ([^,]*)$/, ' or $1')}.` : PZE.askText(ks); };
// Settle a state without choices left; a Fabricator's piece at the start of the turn is a step of its own.
const mkGo = (T, t) => { mkStep(T, PZE.settle(t)); };

/* Everything the page needs to draw the turn: { shown (state), board (options for mkBoard), prompt (html), onSq, wire } */
function mkTurnView(T, redraw) {
  const s = mkNow(T), h = T.hist[T.hist.length - 1], eff = s.q.length > 0, opts = PZE.options(s, true), b = { last: h.last }, btns = [];
  if (eff && opts.length === 1) { mkStep(T, PZE.settle(opts[0])); return mkTurnView(T, redraw); }
  const btn = (label, go, cls = 'ghost', prev = null) => { btns.push({ go: () => { go(); redraw(); }, prev }); return `<button type="button" class="${cls}" data-b="${btns.length - 1}">${esc(label)}</button>`; };
  const kind = (k, n) => opts.find(t => t.lab && t.lab[0] === k && (n == null || t.lab[1] === n)), byName = n => opts.filter(t => t.lab && t.lab[0] === 'summon' && t.lab[1] === n);
  let prompt = '', onSq = null, shown = s, quit = null, pick = [];
  const fx = n => { const t = mkEffect(n); return t ? `<p class="small muted" data-nocard>${esc(t)}</p>${mkBase(n) || !T.p ? mkTerms(n) : ''}` : ''; };
  // An effect: squares are clicked on the board, buttons only for what the board cannot show.
  const effect = (st, src, cancel) => {
    const kinds = PZE.modes(st.cands), none = st.cands.filter(c => !c.sq.length), play = c => { mkStep(T, st.path(c)); }, w = st.base.q[st.base.q.length - 1] || { k: '' }, going = !/^[@~*]/.test(w.k) && w.k !== 'frz';
    let cands = st.cands.filter(c => c.sq.length); if (kinds && !T.mode) cands = []; else if (kinds) cands = cands.filter(c => c.ks[0] === T.mode);
    if (!T.clicks) T.clicks = PZE.opening(cands);
    const side = c => PZE.sideText(st.base, c.t).join(', '), next = t => { const q = t.q[t.q.length - 1]; return q && q.k === 'G' ? PZE.cap(PZE.moveText(q.m, q.n)) : ''; };
    const down = w.k === 'chain' && cands.some(c => c.ks[0] === 'down'), txt = c => down && !w.n ? "Don't downgrade" : c.label || PZE.cap(side(c)) || next(c.t) || (going ? 'Stop here' : 'Do nothing');
    const lead = PZE.opening(cands).length, r = PZE.offer(cands, st.cands, T.clicks, c => !c.label && !side(c) && !next(c.t));
    b.next = r.next; b.sel = T.clicks; b.badge = r.badge; b.zone = r.zone; pick = r.cards; if (!cancel && r.quit) quit = () => play(r.quit); b.arrows = Object.fromEntries((r.open || []).filter(c => c.dir != null).map(c => [c.sq[0], c.dir]));
    shown = { ...st.base, b: PZE.soFar(st.base, cands.length ? cands : st.cands, T.clicks) };
    const out = [];
    if (kinds && !T.mode) for (const k of kinds) { const l = st.cands.filter(c => c.ks[0] === k); out.push(btn(PZE.modeText(k), () => { if (l.length === 1 && l[0].sq.length === 1) return play(l[0]); T.mode = k; T.clicks = null; }, '')); }
    // A move that is complete without a Pull: a click that starts the next move means "don't pull" (Alex). onward: what click i does after option c, or null.
    const onward = (c, i) => {
      const a = st.path(c).slice(-1)[0]; if (!a.q.length) return null; const cs = MKG.clickable(a, PZE.options(a, true)).filter(x => x.sq.length); if (i == null) return cs.length ? {} : null;
      const pre = PZE.opening(cs), at = c.sq[c.sq.length - 1];
      for (const p of [pre, [], ...(w.k === 'chain' ? [[at]] : [])]) { const cl = p.includes(i) ? p : [...p, i], n = PZE.narrow(cs, cl); if (n.done || n.open.length) return { cl: PZE.modes(cs) ? null : cl, done: n.done }; }
      return null;
    };
    const ex = r.exact || [], steps = ex.filter(c => c.ks[0] === 'move'), then = steps.length === 1 && r.ks.includes('tow') && onward(steps[0]), alike = new Set(ex.map(side)).size < ex.length;
    for (const c of ex) out.push(btn(ex.length === 1 && r.ks.includes('tow') ? "Don't pull" : ex.length === 1 && r.ks.includes('up') ? "Don't upgrade" : c.label || (ex.length === 1 ? 'Done' : alike ? PZE.cap([...PZE.opsText(st.base.b, c.ops), side(c)].filter(Boolean).join(', ')) : side(c) ? PZE.cap(side(c)) : 'Nothing more'), () => play(c), '', c.t.b));
    if (T.clicks.length <= lead) for (const c of none) out.push(btn(txt(c), () => play(c), 'ghost', c.t.b));
    if (T.mode) out.push(btn('Choose again', () => { T.clicks = T.mode = null; }));
    prompt = `<b data-nocard>${w.k === 'fab' ? 'Fabricator: the supply has too few pieces, so choose where to create one' : esc(src)}</b><p class="mkask">${kinds && !T.mode ? 'Choose what to do first:' : down && T.clicks.length <= lead ? w.n ? 'Click the Chain Warden to move again, or click the piece it pulled to downgrade it now.' : 'Click the piece it pulled to downgrade it.' : b.next.length || pick.length ? then ? 'Click the piece to pull along, or make the next move.' : ex.length > 1 && r.ks.includes('tow') ? 'Choose one, or click a piece to pull along.' : `${mkAsk(r.ks || [])} ${PZE.tapText(cands, T.clicks)}`.trim() : 'Choose one:'}</p>${out.length ? `<div class="mkbtns">${out.join('')}</div>` : ''}${w.k === 'fab' ? '' : fx(src)}`;
    return i => {
      const far = cands.find(c => c.ray && c.ray.includes(i)); if (far) { play(far); return redraw(); }
      if (r.end && i === T.clicks[T.clicks.length - 1]) { play(r.end); return redraw(); }
      if (steps.length && typeof i === 'number' && !b.next.includes(i) && i !== T.clicks[0]) {
        const on = steps.map(c => onward(c, i)).find(Boolean);
        if (on && steps.length > 1) return toast('Choose one of the two first.');
        if (on) { play(steps[0]); if (on.done) mkStep(T, PZE.settle(on.done.t)); else T.clicks = on.cl; return redraw(); }
      }
      if (T.clicks.length > lead && T.clicks.includes(i) && !b.next.includes(i)) { T.clicks = cands.some(c => c.ord) ? null : T.clicks.filter(x => x !== i); return redraw(); }
      const n = r.reads(i); if (!n) return kinds && !T.mode ? toast('Choose what to do first.') : r.ks && r.ks.includes('onto') ? toast('Click the piece again to destroy it, or the arrow to push it.') : undefined;
      if (n.done) play(n.done); else T.clicks = n.clicks; redraw();
    };
  };
  const hints = T.free || mkSaved().hints;
  if (T.ret) {
    const n = T.ret.length; prompt = `<b>Return cards</b><p class="mkask">Click other cards in your hand to put them back in their decks too. New ones are drawn at the end of the turn.</p><div class="mkbtns">${btn(n ? `Return ${n} card${n === 1 ? '' : 's'}` : 'Return nothing', () => {
      const t = { ...s, hand: s.hand.slice(), q: [] }; for (const c of T.ret) { if (/^Flare/.test(c)) { t.flare = -1; T.retd.f = true; } else { t.hand.splice(t.hand.indexOf(c), 1); T.retd[MKG.isLeg(c) ? 'l' : 'b'].push(c); } }
      const lines = n ? [`Return ${T.ret.join(', ')} to the bottom of the deck`] : []; if (n) T.hist.push({ s: t, lines, lab: null, last: [], path: [{ ...t, rt: 1 }] }); T.redo = []; mkClear(T); }, '')}</div>`;
  } else if (eff) onSq = effect(PZE.stepOf(s, opts, MKG.clickable), mkSource(T));
  else if (T.card) {
    const { name } = T.card, sm = byName(name), sqs = [...new Set(sm.map(t => t.lab[2]))], cancel = () => mkClear(T);
    if (T.sq != null) {
      const all = PZE.summonsOn(sm, name, T.sq), picks = [...new Set(all.map(w => w.pick))].filter(x => x != null);
      if (picks.length > 1 && T.pick == null) { b.next = picks; b.sel = [T.sq]; prompt = `<b>Summon ${esc(name)} on ${PZE.nm(T.sq)}</b><p class="mkask">No piece of this rank is left in the supply. Click the piece on the board to use for it.</p>`; onSq = i => { if (i === T.sq) { T.sq = null; redraw(); } else if (picks.includes(i)) { T.pick = i; redraw(); } }; }
      else { const st = MKG.fold(all.filter(w => T.pick == null || w.pick === T.pick)); if (st.cands.length === 1) { mkStep(T, st.path(st.cands[0])); return mkTurnView(T, redraw); } onSq = effect(st, name, cancel); }
    } else {
      const extra = [kind('warp', name) && btn('Play its warp effect', () => mkGo(T, kind('warp', name)), ''), !T.free && kind('discard', name) && btn('Discard it (uses an action)', () => { mkGo(T, kind('discard', name)); T.discarded.push(name); T.ret = []; })].filter(Boolean).join('');
      const can = s.act > 0 && sqs.length; prompt = `<b data-nocard>${esc(name)}</b>${fx(name)}<p class="mkask">${s.act <= 0 ? 'No actions left to summon it.' : sqs.length || !hints ? 'Click the square to summon it on.' : T.free ? 'Its formation is not on the board. Set up the board, or load the card\'s example.' : 'Its formation is not on the board.'}</p>${extra ? `<div class="mkbtns">${extra}</div>` : ''}`;
      if (can || !hints) { b.act = hints ? sqs : SV._.SQS; if (hints) b.fits = sqs; onSq = i => { if (s.act <= 0) return; if (!sqs.includes(i)) return toast(`${name} cannot be summoned on ${PZE.nm(i)}.`); T.sq = i; T.clicks = T.mode = T.pick = null; redraw(); }; }
    }
  } else {
    const places = new Map(opts.filter(t => t.lab && t.lab[0] === 'place').map(t => [t.lab[1], t]));
    prompt = `<b>${s.act > 0 ? `${s.act} action${s.act === 1 ? '' : 's'} left` : 'No actions left'}</b><p class="mkask">${s.act > 0 ? mkSmall.matches && !T.free ? 'Choose a card (hold it to read it), or tap an empty square to place a common piece.' : 'Choose a card, or click an empty square to place a common piece.' : T.free ? 'Undo, or set up a new position.' : 'End your turn when you are ready.'}</p>${!T.free && T.hist.length === 2 && !h.lab && h.lines.length ? `<p class="small">${h.lines.map(l => esc(mkWords(l, T.p))).join('<br>')}</p>` : ''}`;
    b.act = [...places.keys()]; onSq = i => { if (places.has(i)) { mkGo(T, places.get(i)); redraw(); } };
  }
  mkMark(T);
  const live = eff && !(s.q[s.q.length - 1].k === 'fab') ? mkSource(T) : T.sq != null && T.card ? T.card.name : '';
  const canSummon = n => hints && !eff && s.act > 0 && byName(n).length > 0;
  return { s, shown, b, prompt, onSq, quit, pick, btns, eff, live, canSummon, flare: kind('flare'), thaw: kind('thaw') };
}
// Hand cards of the turn being played. A card stays in the hand until its effect has finished.
function mkHand(T, V, ph) {
  const { s, live } = V, busy = V.eff, fl = /^Flare/.test(live) && s.flare < 0, hand = busy && live && !fl && !s.hand.includes(live) && live !== s.pend && live !== s.frozen ? [...s.hand, live] : s.hand;
  const picked = name => (T.clicks || []).includes('card:' + name);
  const slot = (name, k, note) => `<button type="button" class="mkslot ${V.pick.includes(name) ? 'pick' : picked(name) ? 'picked' : ''} ${T.card && T.card.name === name ? 'on' : ''} ${T.ret && T.ret.includes(name) ? 'ret' : ''} ${V.canSummon(name) ? 'can' : ''}" data-hand="${esc(name)}" data-k="${k}" ${busy && !V.quit && !V.pick.includes(name) && !picked(name) ? 'disabled' : ''} title="${esc(name)}">${ph ? mkTile(name, V.shown.b, T.p, T.pos.flare) : mkCard(name)}<small>${esc(T.ret && T.ret.includes(name) ? 'returns to its deck' : note || (V.canSummon(name) ? 'can be summoned' : ''))}</small></button>`;
  const order = c => MKG.isLeg(c) ? 1 : 0;
  return `<div class="mkhand${ph ? mkTiles() : ''}">${hand.slice().sort((a, b) => order(a) - order(b)).map(c => slot(c, 'hand', c === live ? 'resolving' : '')).join('')}${s.pend ? slot(s.pend, 'pend', 'pending') : ''}${s.frozen ? slot(s.frozen, 'frozen', 'frozen effect: use it') : ''}${s.flare >= 0 ? slot(`Flare #${s.flare + 1}`, 'flare', V.flare ? 'usable now' : 'not usable now') : fl ? slot(live, 'flare', 'resolving') : ''}</div>`;
}
function mkWireTurn(T, V, redraw, boardOf) {
  const B = $('#mkB'); B.onclick = ev => { const q = ev.target.closest('[data-sq]'); if (q && V.onSq) V.onSq(+q.dataset.sq); };
  B.onkeydown = ev => { if (ev.key !== 'Enter' && ev.key !== ' ') return; const q = ev.target.closest('[data-sq]'); if (q && V.onSq) { ev.preventDefault(); V.onSq(+q.dataset.sq); } };
  document.querySelectorAll('#mkP [data-b]').forEach(el => { const x = V.btns[+el.dataset.b]; el.onclick = x.go; if (!x.prev) return; el.onmouseenter = el.onfocus = () => { B.innerHTML = boardOf(x.prev, {}); }; el.onmouseleave = el.onblur = () => { B.innerHTML = boardOf(V.shown.b, V.b); }; });
  document.querySelectorAll('.mkslot[data-hand]').forEach(el => el.onclick = () => {
    const name = el.dataset.hand, k = el.dataset.k, tok = 'card:' + name;
    if (V.pick.includes(name) || (T.clicks || []).includes(tok)) return V.onSq(tok);
    if (V.eff) { // going on with another card ends an effect that may end here
      if (!V.quit) return; V.quit(); redraw(); if (name === V.live) return; if (mkNow(T).q.length) return toast('This has to be played first.');
      const c = [...document.querySelectorAll('.mkslot[data-hand]')].find(x => x.dataset.hand === name && x.dataset.k === k); if (c) c.click(); return;
    }
    if (T.ret) { if (k === 'pend' || k === 'frozen') return; T.ret = T.ret.includes(name) ? T.ret.filter(c => c !== name) : [...T.ret, name]; return redraw(); }
    if (k === 'flare') { if (!V.flare) return toast('Neither half of the flare is usable now.'); mkGo(T, V.flare); return redraw(); }
    if (k === 'frozen') { if (V.thaw) mkGo(T, V.thaw); return redraw(); }
    const same = T.card && T.card.name === name; mkClear(T); T.card = same ? null : { name, k }; redraw();
    const box = $('#mkB').getBoundingClientRect(); if (T.card && !$('.mkph') && (box.bottom < 200 || box.top > innerHeight - 100)) window.scrollTo({ top: Math.max(0, box.top + scrollY - 70) }); // on a phone the hand is below the board
  });
  const u = $('#mkUndo'); if (u) u.onclick = () => { mkUndo(T); redraw(); };
  const r = $('#mkRedo'); if (r) r.onclick = () => { mkRedo(T); redraw(); };
  const z = $('#mkReset'); if (z) z.onclick = () => { T.hist.length = 1; T.past = []; T.redo = []; T.discarded = []; T.retd = { b: [], l: [], f: false }; mkClear(T); redraw(); };
}
const mkFlip = (b, p) => p ? Array.from(b, v => v ? -v : 0) : Array.from(b);
const mkUndoBar = T => `<button type="button" class="ghost" id="mkUndo" ${T.past.length > 1 ? '' : 'disabled'}>Undo</button><button type="button" class="ghost" id="mkRedo" ${T.redo.length ? '' : 'disabled'}>Redo</button><button type="button" class="ghost" id="mkReset" ${T.past.length > 1 ? '' : 'disabled'}>Restart turn</button>`;

/* ----- Play a game ----- */
let mkWorker = null, mkTimer = 0;
function mkStop() { if (mkWorker) { mkWorker.terminate(); mkWorker = null; } clearTimeout(mkTimer); MK.wait = null; }
function mkKeep() { store.set(MK_GAME, MK.g ? { g: MK.g, snaps: MK.snaps, set: MK.set } : null); }
function mkSnap() { const { log, ...g } = MK.g; MK.snaps[MK.g.log.length] = MKG.copy(g); }
function mkStart(set) {
  mkStop(); MKG.setCards(mkFull());
  const first = set.first === 'random' ? Math.round(Math.random()) : +set.first, seed = Math.floor(Math.random() * 2 ** 31);
  MK.set = { ...set, first }; MK.g = MKG.newGame({ seed, opp: set.opp, first, hand: set.hand }); MK.g.id = Date.now(); MK.g.changed = Object.keys(mkSaved().patterns); MK.g.pat = Object.fromEntries(mkCards().map(c => [c.name, c.pattern])); MK.snaps = []; MK.T = null; MK.show = null; mkSnap(); mkKeep(); mkPlay();
}
const mkHuman = p => MK.set.who[p] === 'me';
const mkSide = p => MK.g.pl[p].school;
function mkPlay() {
  if (!MK.g) { const k = mkRead(MK_GAME, null); if (k && k.g) { for (const g of [k.g, ...k.snaps || []]) for (const q of g && g.pl || []) if (q.fab == null) q.fab = q.tok >= 0 ? 1 : 0; MK.g = k.g; MK.snaps = k.snaps; MK.set = k.set; MK.T = null; } }
  if (!MK.g) return mkSetup();
  mkRender();
}
function mkSetup() {
  const set = store.get('tk-mekari-setup', { opp: 'Imperial', who: ['me', 'pc'], first: 'random', hand: [] }), sp = mkSaved().speed, ch = Object.keys(mkSaved().patterns);
  const sel = (id, opts, v) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  $('#mk').innerHTML = `<form class="panel mkset" id="mkSet"><h2>New game</h2>
    <div class="mkform"><label>Opponent's school ${sel('mkOpp', DECKS.map(d => [d, d]), set.opp)}</label>
    <label>Mekari is played by ${sel('mkW0', [['me', 'You'], ['pc', 'The computer']], set.who[0])}</label>
    <label>The opponent is played by ${sel('mkW1', [['pc', 'The computer'], ['me', 'You or a friend, on this screen']], set.who[1])}</label>
    <label>Who starts ${sel('mkFirst', [['random', 'Random'], ['0', 'Mekari'], ['1', 'The opponent']], set.first)}</label>
    <label>Computer's thinking time ${sel('mkSpeed', Object.entries(MK_SPEED).map(([k, v]) => [k, `${v[0]} (up to ${v[1] / 1000} s a turn)`]), sp)}</label></div>
    <details ${set.hand.length ? 'open' : ''}><summary>Choose the Mekari starting hand</summary><p class="small muted">Pick up to three cards you want to test. The rest is drawn at random.</p>
      <div class="mkform">${[0, 1, 2].map(i => `<label>Card ${i + 1} ${sel('mkH' + i, [['', 'Random'], ...mkCards().map(c => [c.name, c.name])], set.hand[i] || '')}</label>`).join('')}</div></details>
    <p><button>Start game</button></p>
    <p class="small muted">High Form rules with tasks, legends, flares and the discard action.${ch.length ? ` Your changed formations are used: ${esc(ch.join(', '))}.` : ''}</p></form>`;
  $('#mkSet').onsubmit = e => { e.preventDefault(); const v = id => $('#' + id).value, o = { opp: v('mkOpp'), who: [v('mkW0'), v('mkW1')], first: v('mkFirst'), hand: [...new Set([v('mkH0'), v('mkH1'), v('mkH2')].filter(Boolean))] }; store.set('tk-mekari-setup', o); mkSave({ speed: +v('mkSpeed') }); mkStart(o); };
}
// "your piece" in a step is the mover's: name the schools instead.
function mkWords(line, p, opp = mkSide(1)) {
  const a = p ? opp : 'Mekari', b = p ? 'Mekari' : opp;
  return line.replace(/the opponent's (common|heroic|legendary) piece/g, (m, r) => `the ${b} ${r} piece`).replace(/your (common|heroic|legendary) piece/g, (m, r) => `the ${a} ${r} piece`).replace(/an enemy (common|heroic|legendary) piece/g, (m, r) => `the ${b} ${r} piece`).replace(/\byour\b/g, 'the').replace(/^The the/, 'The');
}
// What the two halves of flare number `flare` still need for side p on board b (own pieces positive): [label, missing, effect].
const mkHalves = (b, p, flare) => { const c = MKG.counts(mkFlip(b, p)), f = S.cards.flares[flare], k = p ? -1 : 1; return f ? [['upper', f.heroic - k * (c.ou - c.mu), f.heroic_effect], ['lower', f.total - k * (c.on - c.mn), f.total_effect]] : []; };
function mkPieces(b, p, s, flare, V, opp) {
  const c = MKG.counts(mkFlip(b, p)), f = S.cards.flares[flare], pc = (v, n) => `<span class="mkn"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">${mkPiece(v, 12, 12, 24, opp)}</svg><b>${n}</b></span>`;
  const half = ([l, n, e]) => `<span class="mkhalf ${n <= 0 ? 'on' : ''}" title="${esc(e)}">${l}: ${n <= 0 ? '✓ usable' : `${n} short`}</span>`;
  return `<div class="mkcounts"><span>Pieces ${pc(1, c.mn)} ${pc(-1, c.on)}</span><span>Upgraded ${pc(2, c.mu)} ${pc(-2, c.ou)}</span>${f && s.flare >= 0 ? `<span>Flare #${flare + 1} ${mkHalves(b, p, flare).map(half).join(' ')}</span>` : ''}</div>`;
}
const mkTaskCard = (t, cls, note) => `<div class="mktask ${cls}"><div class="cn" data-card="${esc(t)}">${artOn() ? artHTML(t) : `<b>${esc(t)}</b><p class="small">${esc(MKG.task(t).task)}</p>`}</div><small>${esc(note)}</small></div>`;
/* The phone layout of a game: everything on one screen. Score, goals and board stay in place; the tabs at the bottom choose what is below the board (MK.pane). */
const mkSmall = typeof matchMedia === 'function' ? matchMedia('(max-width:600px)') : { matches: false };
if (mkSmall.addEventListener) mkSmall.addEventListener('change', () => { if (mkHere('play') && MK.g) mkRender(); });
// A hand card as a small tile: formation, name, rank; for a flare how far each half is from usable.
function mkChip(name, b, p, flare) {
  if (/^Flare/.test(name)) return `<span class="mkcf mkfl" aria-hidden="true">✦</span><b>${esc(name)}</b><i>${b ? mkHalves(b, p, flare).map(([l, n]) => `${l} ${n <= 0 ? '✓' : `${n} short`}`).join('<br>') : 'Flare'}</i>`;
  const own = mkCardOf(name), c = own || allCards().find(x => x.name === name), q = own && mkPattern(own);
  return `<span class="mkcf" aria-hidden="true">${own ? `<svg viewBox="0 0 ${q.w} ${q.h}">${q.svg}</svg>` : patternHTML(c.pattern, Math.min(12, Math.floor(40 / Math.max(c.pattern.length, ...c.pattern.map(r => r.length))) - 1))}</span><b>${esc(name)}</b><i>${LEVEL[MKG.isLeg(name) ? 3 : c.level]}</i>`;
}
// With artwork on, the hand is one row of real cards, small, with the name below; for a flare what each half still needs (upgraded pieces, pieces).
function mkTile(name, b, p, flare) {
  if (!artOn()) return mkChip(name, b, p, flare);
  const h = /^Flare/.test(name) ? mkHalves(b, p, flare) : null;
  return `${mkCard(name, true)}<b>${h ? h.map(([l, n], i) => `<span aria-label="${l} half ${n <= 0 ? 'usable' : `${n} short`}">${i ? '●' : '▲'} ${n <= 0 ? '✓' : `${n} short`}</span>`).join('<br>') : esc(name)}</b>`;
}
const mkTiles = () => artOn() ? ' mkminis' : ' mkchips';
function mkPane(k) {
  MK.pane = k; const el = $('.mkph'); if (!el) return; el.dataset.pane = k;
  el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === k)); const x = $('#mkPane'); x.scrollTop = k === 'log' ? 1e6 : 0;
}
function mkRender() {
  if (!mkHere('play') || !MK.g) return;
  const g = MK.g, p = g.toMove, opp = mkSide(1), human = !g.over && mkHuman(p), sc = MKG.scores(g), sv = mkSaved(), show = MK.show;
  if (!g.over && !show) { if (human) { if (!MK.T || MK.T.turn !== g.log.length) MK.T = mkTurn(MKG.posFor(g), p, { turn: g.log.length }); } else { MK.T = null; if (!MK.wait && !MK.pause) mkThink(); } }
  const T = human && !show ? MK.T : null, V = T ? mkTurnView(T, mkRender) : null, log = g.log, L = show ? log[show.turn] : null, step = L ? L.steps[show.step] : null;
  const base = { opp }, marks = { fab: (T ? (p ? V.shown.ofab : V.shown.fab) : g.pl[0].fab) ? SV._.fabSpots(T ? V.shown.b : g.board, T && p ? -1 : 1) : [], gw: [T ? (p ? V.shown.gw : V.shown.ogw) : g.pl[1].gw].filter(i => i >= 0) };
  const boardOf = (b, o) => mkBoard(mkFlip(b, p), { ...base, ...marks, ...o });
  const diff = (a, b) => { const o = []; b.forEach((v, i) => { if (v !== a[i]) o.push(i); }); return o; };
  const startOf = t => t ? log[t - 1].board : Array(81).fill(0), prevB = L ? show.step > 0 ? L.steps[show.step - 1].b : startOf(show.turn) : null, nowB = L ? step ? step.b : show.step < 0 ? startOf(show.turn) : L.board : null;
  // The turn the computer just played: named above the prompt and marked on the board until the first click.
  const lt = log[log.length - 1], back1 = lt && V && !mkHuman(lt.p) && T.hist.length === 1 && !T.card && !V.eff && !T.ret;
  if (back1 && !(V.b.last || []).length) V.b.last = diff(startOf(log.length - 1), g.board);
  const board = L ? mkBoard(nowB, { ...base, last: show.step >= 0 ? diff(prevB, nowB) : [] }) : V ? boardOf(V.shown.b, V.b) : mkBoard(g.board, { ...base, ...marks });
  const s = V && V.shown, met = V && !V.eff && !T.ret && !T.card ? MKG.met(g, V.s) : [], scoreNow = i => V ? (() => { const c = MKG.counts(mkFlip(s.b, p)); return g.pl[i].pts + (i ? c.oL : c.mL) - ((i === p ? s.pend : g.pl[i].pend) ? 2 : 0); })() : L ? L.scores[i] : sc[i];
  // What side i has taken and what is still going on for it: during its own turn from the turn being played, in a turn shown again as it was then.
  const done = L && show.step >= L.steps.length - 1 ? 1 : 0, was = show && MK.snaps[show.turn + done] || g, card = c => `<span class="cn" data-card="${esc(c)}">${esc(c)}</span>`;
  const status = i => {
    const q = was.pl[i], mine = V && i === p ? V.s : null, x = mine || q, gw = V ? i === p ? V.shown.gw : V.shown.ogw : q.gw, less = (V && i !== p && V.s.al) || q.less || 0, won = (show ? log.slice(0, show.turn + done) : log).filter(l => l.p === i && l.claim).map(l => l.claim), out = [];
    out.push(['Tasks', won.length ? won.map(t => `${card(t)} ${MKG.val(t)}`).join(', ') : 'none yet']);
    if (x.pend) out.push(['Pending', `${card(x.pend)}, −2 points while it waits${x.mot ? `, holds a ${['', 'common', 'heroic', 'legendary'][Math.abs(x.mot)]} piece` : ''}`]);
    if (x.frozen) out.push(['Frozen effect', card(x.frozen)]);
    if (x.fab) out.push(['Fabricator', `${card('Fabricator')} in play${!show && marks.fab.length ? `, ready at ${marks.fab.map(PZE.nm).join(', ')}` : ''}`, 1]);
    if (gw >= 0) out.push(['Gateway', PZE.nm(gw)]);
    if (less) out.push([was.toMove === i ? 'This turn' : 'Next turn', `${less} action${less === 1 ? '' : 's'} less`]);
    if (mine) {
      if (mine.bomb >= 0) out.push([card('Bomb'), 'goes off when the next action starts']);
      if (mine.en) out.push(['Next summon', 'may use one enemy piece']); if (mine.vd) out.push(['Next summon', 'may use up to two empty squares as common pieces']); if (mine.poss) out.push(['Next summon', "uses the opponent's pieces"]);
      if (mine.mult > 1) out.push(['Destroyed pieces', `count ${mine.mult} times this turn`]);
    }
    return out;
  }, stHTML = i => `<div class="mkst">${status(i).map(([k, v, fab]) => fab ? `<div class="mkfab"><i aria-hidden="true"></i>${v}</div>` : `<div><b>${k}</b> ${v}</div>`).join('')}</div>`;
  const side = i => `<div class="mkside ${!g.over && p === i ? 'turn' : ''}"><span class="mkdot"><svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">${mkPiece(i ? -1 : 1, 15, 15, 30, opp)}</svg></span><div><b>${esc(mkSide(i))}</b><small>${mkHuman(i) ? 'played here' : 'computer'} · ${g.pl[i].deck.length} in deck</small></div><strong>${scoreNow(i)}</strong>${stHTML(i)}</div>`;
  const phase = g.over ? '' : g.trig == null ? '' : g.phase === 'last' && g.trig === p ? 'Last turn of the game' : `End of the game: ${mkSide(1 - g.trig)} plays once more, then ${mkSide(g.trig)}`;
  let main = '';
  if (show) main = `<b>${esc(mkSide(L.p))}, turn ${show.turn + 1}</b><ol class="mksteps">${L.steps.map((x, i) => `<li class="${i === show.step ? 'on' : i > show.step ? 'later' : ''}"><button type="button" data-step="${i}">${x.lines.map(l => esc(mkWords(l, L.p))).join('<br>')}</button></li>`).join('') || '<li>Did nothing.</li>'}</ol>${L.claim && show.step >= L.steps.length - 1 ? `<p>Claims <b class="cn" data-card="${esc(L.claim)}">${esc(L.claim)}</b> for ${MKG.val(L.claim)}.</p>` : ''}
      <div class="mkbtns"><button type="button" id="mkGo">${show.look ? 'Back to the game' : 'Continue'}</button>${show.look ? `<button type="button" class="ghost" id="mkBack">Play on from the start of this turn</button>` : ''}</div>`;
  else if (g.over) { const w = MKG.winner(g); main = `<h2>${w < 0 ? 'A full tie' : `${esc(mkSide(w))} wins`} ${sc.join('–')}</h2>${sc[0] === sc[1] && w >= 0 ? '<p class="small">Equal points: more upgraded pieces, then more pieces, decide.</p>' : ''}<p>How did the cards feel? Your verdicts and notes go into the report on the <a href="#/mekari/notes">Notes and results</a> page.</p>${mkVerdicts(Object.keys(g.use).filter(c => g.use[c].summoned))}<div class="mkbtns"><button type="button" id="mkNew">New game</button><button type="button" class="ghost" id="mkReplay">Watch the replay</button></div>`; }
  else if (V) {
    const claims = met.map(t => `<button type="button" data-end="${esc(t)}">End turn and claim ${esc(t)} (${MKG.val(t)})</button>`).join(''), ks = V.s.sm[0] && T.hist.some(h => h.lab && h.lab[1] === 'Kiskin Spirit') ? [...g.pl[p].pile, ...T.hist.filter(h => h.lab && h.lab[0] === 'summon' && !MKG.isLeg(h.lab[1]) && h.lab[1] !== 'Kiskin Spirit').map(h => h.lab[1])] : [];
    main = `${back1 ? `<p class="small mkdid"><b>${esc(mkSide(lt.p))}:</b> ${esc(lt.steps.flatMap(x => x.lines).map(l => mkWords(l, lt.p)).join('. ') || 'did nothing')}.${lt.claim ? ` Claims <b class="cn" data-card="${esc(lt.claim)}">${esc(lt.claim)}</b> for ${MKG.val(lt.claim)}.` : ''} <button type="button" class="ghost" id="mkAgain">Watch again</button></p>` : ''}${V.prompt}${!V.eff && !T.ret && !T.card ? `${ks.length ? `<label class="small">Kiskin Spirit puts on top of the deck <select id="mkKis">${ks.reverse().map(c => `<option>${esc(c)}</option>`).join('')}</select></label>` : ''}<div class="mkbtns mkend">${claims}<button type="button" class="${met.length ? 'ghost' : V.s.act > 0 ? 'ghost' : ''}" data-end="">${met.length ? 'End turn without claiming' : 'End turn'}</button></div>` : ''}`;
  } else main = `<b>${esc(mkSide(p))} is played by the computer</b><p class="mkask" role="status">${MK.err ? esc(MK.err) : MK.pause ? 'Paused.' : 'Thinking…'}</p>${!mkHuman(0) && !mkHuman(1) || MK.err ? `<div class="mkbtns"><button type="button" class="ghost" id="mkPause">${MK.pause || MK.err ? 'Go on' : 'Pause'}</button></div>` : ''}`;
  const handNames = i => { const q = g.pl[i]; return [...q.hand, ...(q.pend ? [q.pend] : []), ...q.legends, ...(q.flare >= 0 ? [`Flare #${q.flare + 1}`] : [])]; };
  const handOf = i => `<div class="mkhand">${handNames(i).map(c => `<div class="mkslot">${mkCard(c)}<small></small></div>`).join('')}</div>`;
  const shownHand = T ? p : mkHuman(0) ? 0 : mkHuman(1) ? 1 : 0, bothPeople = mkHuman(0) && mkHuman(1), open = V && T.hist.length === 1 && !V.eff && !T.card;
  const back = (() => { for (let i = log.length - 1; i >= 0; i--) if (mkHuman(log[i].p)) return i; return -1; })();
  const noteCard = MK.noteCard || (V && V.live && mkBase(V.live) ? V.live : T && T.card && mkBase(T.card.name) ? T.card.name : '');
  const logs = mkLogsHTML(T, show, i => g.over || sv.both || i === shownHand && !(bothPeople && !T)), lb = $('#mkLogB'), keepTop = lb && MK.logLen === log.length ? lb.scrollTop : null; MK.logLen = log.length;
  const opts = `<div class="mkopts small"><label><input type="checkbox" id="mkHints" ${sv.hints ? 'checked' : ''}> Show which cards can be summoned, and where</label><label><input type="checkbox" id="mkBoth" ${sv.both ? 'checked' : ''}> Show the other hand</label></div>`, swap = open && g.pl[p].hand.length && g.pl[p].deck.length ? `<details class="small" ${MK.swapOpen ? 'open' : ''} id="mkSwapD"><summary>Swap a card for testing</summary><div class="mkform"><label>Put back <select id="mkSwOut">${g.pl[p].hand.map(c => `<option>${esc(c)}</option>`).join('')}</select></label><label>Take from the deck <select id="mkSwIn">${g.pl[p].deck.slice().sort().map(c => `<option>${esc(c)}</option>`).join('')}</select></label><button type="button" class="ghost" id="mkSw">Swap</button></div></details>` : '', note = `<h3>Add a note <span class="small muted">Kept with turn ${mkNoteAt().turn}</span></h3><div class="mknote"><select id="mkNoteC" aria-label="About">${['', ...mkCards().map(c => c.name)].map(c => `<option value="${esc(c)}" ${c === noteCard ? 'selected' : ''}>${esc(c || 'The game in general')}</option>`).join('')}</select><textarea id="mkNote" rows="2" aria-label="Note" placeholder="What worked, what felt off?">${esc(MK.note || '')}</textarea><button type="button" id="mkNoteGo">Save note</button></div>`;
  const quit = `<button type="button" class="ghost" id="mkQuit">${g.over ? 'Close' : 'Stop this game'}</button>`, take = back >= 0 && !show && !g.over ? `<button type="button" class="ghost" id="mkTake">Take back my last turn</button>` : '';
  const ph = mkSmall.matches && !g.over, hidden = !T && bothPeople, few = show || (V && !T.ret && (T.card || V.eff || met.length || (!artOn() && V.s.act <= 0 && !V.flare)));
  const chips = i => `<div class="mkhand${mkTiles()}">${handNames(i).map(c => `<div class="mkslot">${mkTile(c, V ? V.shown.b : nowB || g.board, i, g.pl[i].flare)}</div>`).join('')}</div>`;
  const phone = () => {
    const pane = MK.pane = MK.pane || 'cards', c = MKG.counts(L ? nowB : V ? mkFlip(s.b, p) : g.board), pc = (v, n) => `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">${mkPiece(v, 12, 12, 24, opp)}</svg>${n}`;
    const box = i => { const more = status(i).slice(1).filter(x => !x[2]).map(([k, v]) => (/turn$/.test(k) ? v : k).replace(/<[^>]*>/g, '')).join(', '), fab = status(i).some(x => x[2]), n = i ? [c.on, c.ou] : [c.mn, c.mu], k = i ? -1 : 1; return `<button type="button" class="mkside ${p === i ? 'turn' : ''}" data-goals><span><b>${esc(mkSide(i))}${fab ? '<span class="mkfab"><i aria-hidden="true"></i>Fabricator</span>' : ''}</b><small aria-label="${n[0]} pieces, ${n[1]} upgraded">${pc(k, n[0])} ${pc(2 * k, n[1])}${more ? ` <em>${esc(more)}</em>` : ''}</small></span><strong>${scoreNow(i)}</strong></button>`; };
    const goal = (t, cls, nt) => `<div class="mkgoal ${cls}"><b>${esc(t)}</b> <span>${nt}</span><p>${esc(MKG.task(t).task)}</p></div>`, pts = t => `${MKG.val(t)} point${MKG.val(t) === 1 ? '' : 's'}`;
    return `<div class="mkplay mkph ${few ? 'few' : ''}" data-pane="${pane}"><div class="mkscore">${siteMenuButton()}${box(0)}${box(1)}</div>${phase ? `<p class="mkphase">${esc(phase)}</p>` : ''}
      <button type="button" class="mkgoals" data-goals aria-label="Goals: ${esc(g.offer.join(', '))}">${g.offer.map(t => `<span class="${met.includes(t) ? 'met' : ''}">${met.includes(t) ? '✓ ' : ''}${esc(t)} <b>${MKG.val(t)}</b></span>`).join('')}</button>
      <div id="mkB">${board}</div>
      ${artOn() ? `<div class="mkgc">${[...g.offer, ...(g.next ? [g.next] : [])].map(t => `<button type="button" data-goals class="${met.includes(t) ? 'met' : ''}">${artHTML(t)}<small>${t === g.next ? 'next' : met.includes(t) ? 'met now' : ''}</small></button>`).join('')}</div>` : ''}
      <div class="mkprompt" id="mkP">${main}</div>
      <div id="mkPane" data-nocard><section data-p="cards">${T ? mkHand(T, V, true) : hidden ? '<p class="small muted">Cards are hidden until the next turn starts.</p>' : chips(shownHand)}</section>
        <section data-p="log">${logs[1]}${logs[0]}</section>
        <section data-p="more">${mkFaceSwitch()}<div class="mkbtns">${take}${quit}</div>${opts}${sv.both ? `<h4>${esc(mkSide(1 - shownHand))} hand</h4>${chips(1 - shownHand)}` : ''}${swap}${note}
          <p class="mkmore"><a href="#/mekari/rules">Rules</a><a href="#/mekari/cards">All cards</a><a href="#/mekari/notes">Notes and results</a></p></section></div>
      <nav class="mktabs" aria-label="Below the board">${[['cards', 'Cards'], ['log', 'Log'], ['more', 'More']].map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${k === pane}">${l}</button>`).join('')}<button type="button" id="mkReset" ${T && T.past.length > 1 ? '' : 'disabled'}>Reset</button><button type="button" id="mkUndo" ${T && T.past.length > 1 ? '' : 'disabled'}>Undo</button><button type="button" id="mkRedo" ${T && T.redo.length ? '' : 'disabled'}>Redo</button></nav><div id="goalSrc" data-nocard hidden>${g.offer.map(t => goal(t, met.includes(t) ? 'met' : '', met.includes(t) ? `met now, ${pts(t)}` : pts(t))).join('')}${g.next ? goal(g.next, 'next', `next, ${pts(g.next)}`) : ''}${[0, 1].map(i => `<div class="mkgoal"><b>${esc(mkSide(i))}</b>${stHTML(i)}</div>`).join('')}</div></div>`;
  };
  const typing = document.activeElement && document.activeElement.id === 'mkNote';
  const pt = $('#mkPane'), paneTop = pt ? pt.scrollTop : 0, row = $('.mkph .mkhand'), rowLeft = row ? row.scrollLeft : 0;
  $('#mk').innerHTML = ph ? phone() : `<div class="mkgrid mkplay"><div class="mkleft"><div class="panel">
      <div class="mkscore">${side(0)}${side(1)}</div>${phase ? `<p class="mkphase">${esc(phase)}</p>` : ''}
      <div id="mkB">${board}</div>
      <div class="mkbar">${T ? mkUndoBar(T) : ''}${take}${quit}</div></div>
      <div class="panel mktp"><h3>Tasks</h3><div class="mktasks">${g.offer.map(t => mkTaskCard(t, met.includes(t) ? 'met' : '', met.includes(t) ? 'met now' : `${MKG.val(t)} point${MKG.val(t) === 1 ? '' : 's'}`)).join('')}${g.next ? mkTaskCard(g.next, 'next', 'next') : ''}</div></div>
      ${logs[0]}
      ${logs[1]}</div>
    <div class="mkright"><div class="panel mkprompt" id="mkP">${main}</div>
      ${V ? `<div class="panel mkslim">${mkPieces(s.b, p, s, T.pos.flare, V, opp)}</div>` : ''}
      <div class="panel"><h3>${T || bothPeople ? `${esc(mkSide(shownHand))} hand` : mkHuman(shownHand) ? 'Your hand' : `${esc(mkSide(shownHand))} hand`}</h3>${T ? mkHand(T, V) : bothPeople && !g.over ? '<p class="small muted">Hidden until the next turn starts.</p>' : handOf(shownHand)}
        ${opts}
        ${sv.both ? `<h4>${esc(mkSide(1 - shownHand))} hand</h4>${handOf(1 - shownHand)}` : ''}
        ${swap}</div>
      <div class="panel mklate">${note}</div>
    </div></div>`;
  /* wiring */
  if (ph) {
    const el = $('.mkph'), box = $('#mkPane'), pr = $('#mkP'), cur = pr.querySelector('.mksteps .on');
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => mkPane(b.dataset.tab === MK.pane && !b.closest('.mktabs') ? 'cards' : b.dataset.tab));
    $('#mkB').addEventListener('click', () => { if (el.dataset.pane !== 'cards') mkPane('cards'); }, true);
    if (cur && cur.offsetTop + cur.offsetHeight > pr.offsetTop + pr.clientHeight) pr.scrollTop = cur.offsetTop - pr.offsetTop - 20;
    const hand = $('.mkph .mkhand'), sel = hand && hand.querySelector('.on'); if (hand) hand.scrollLeft = sel ? sel.offsetLeft - hand.offsetLeft - 40 : rowLeft;
    box.scrollTop = el.dataset.pane === 'log' ? 1e6 : paneTop;
  }
  if (T) mkWireTurn(T, V, mkRender, boardOf);
  const on = (id, f) => { const el = $('#' + id); if (el) el.onclick = f; };
  document.querySelectorAll('[data-end]').forEach(el => el.onclick = () => mkEnd(el.dataset.end || null));
  document.querySelectorAll('[data-step]').forEach(el => el.onclick = () => { clearTimeout(mkTimer); show.step = +el.dataset.step; show.hold = true; mkRender(); });
  document.querySelectorAll('[data-turn]').forEach(el => el.onclick = () => { mkStop(); const t = +el.dataset.turn; MK.show = { turn: t, step: log[t].steps.length - 1, look: true }; mkRender(); });
  on('mkGo', () => { clearTimeout(mkTimer); MK.show = null; mkRender(); });
  on('mkAgain', () => { MK.show = { turn: log.length - 1, step: -1 }; mkRender(); });
  on('mkBack', () => mkRewind(show.turn)); on('mkTake', () => mkRewind(back)); on('mkReplay', () => { location.hash = `#/replay/${g.id}`; }); on('mkNew', () => { mkDrop(); mkPlay(); });
  on('mkQuit', () => { if (!g.over && !MK.quit) { MK.quit = true; $('#mkQuit').textContent = 'Really stop? Click again'; setTimeout(() => { MK.quit = false; const b = $('#mkQuit'); if (b && MK.g && !MK.g.over) b.textContent = 'Stop this game'; }, 4000); return; } mkDrop(); mkPlay(); });
  on('mkPause', () => { MK.pause = MK.err ? false : !MK.pause; MK.err = null; if (MK.pause) mkStop(); mkRender(); });
  on('mkSw', () => { MKG.swapCard(g, p, $('#mkSwOut').value, $('#mkSwIn').value); mkSnap(); MK.T = null; MK.swapOpen = true; mkKeep(); mkRender(); });
  const chk = (id, k) => { const el = $('#' + id); if (el) el.onchange = () => { mkSave({ [k]: el.checked }); mkRender(); }; }; chk('mkHints', 'hints'); chk('mkBoth', 'both');
  const d = $('#mkLogD'); d.ontoggle = () => { MK.logOpen = d.open; }; $('#mkLogB').scrollTop = keepTop ?? 1e6; const l1 = document.querySelector('.mklog1 .rplog'); if (l1) l1.scrollTop = 1e6; const sd = $('#mkSwapD'); if (sd) sd.ontoggle = () => { MK.swapOpen = sd.open; };
  mkWireNote(typing, mkNoteAt(), mkRender); mkWireVerdicts();
  if (show && !show.look && !show.hold) { clearTimeout(mkTimer); mkTimer = setTimeout(() => { if (!mkHere('play') || MK.show !== show) return; if (show.step < L.steps.length - 1) { show.step++; mkRender(); } else { MK.show = null; mkRender(); } }, show.step >= L.steps.length - 1 ? mkHuman(0) || mkHuman(1) ? 2200 : 1100 : show.step < 0 ? 350 : 1100); }
}
// The turn of the game on screen that a new note belongs to: the one shown, else the one being played.
const mkNoteAt = () => { const g = MK.g; return g ? { gid: g.id, game: `Mekari vs ${mkSide(1)}`, turn: MK.show ? MK.show.turn + 1 : g.log.length + (g.over ? 0 : 1) } : null; };
// where: the game and turn saved with the note (none on the Notes page); saved: called afterwards.
function mkWireNote(typing, where, saved) {
  const n = $('#mkNote'); if (!n) return; n.oninput = () => { MK.note = n.value; }; $('#mkNoteC').onchange = e => { MK.noteCard = e.target.value; };
  if (typing) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  $('#mkNoteGo').onclick = () => { const text = n.value.trim(); if (!text) return toast('Write something first.'); mkSave({ notes: [...mkSaved().notes, { card: $('#mkNoteC').value, text, at: Date.now(), ...(where || {}) }] }); MK.note = ''; MK.noteCard = ''; n.value = ''; toast('Note saved.'); mkShare(); if (saved) saved(); };
}
function mkDrop() { mkStop(); MK.g = MK.T = MK.show = null; MK.quit = MK.pause = false; MK.err = null; mkKeep(); }
function mkRewind(t) { mkStop(); const s = MK.snaps[t]; if (!s) return; const log = MK.g.log.slice(0, t); MK.g = { ...MKG.copy(s), log }; MK.snaps.length = t + 1; MK.T = MK.show = null; MK.err = null; mkKeep(); mkRender(); }
function mkFinish(r) {
  MKG.endTurn(MK.g, r); const g = MK.g; MK.T = null; mkSnap();
  if (g.over) { const w = MKG.winner(g), sc = MKG.scores(g); mkSave({ games: [...mkSaved().games.filter(x => x.id !== g.id), { id: g.id, at: Date.now(), opp: mkSide(1), who: MK.set.who, first: g.first, ...(g.from ? { from: g.from } : {}), scores: sc, win: w, turns: g.log.length, use: g.use, changed: g.changed, tasks: [0, 1].map(p => g.log.filter(l => l.p === p && l.claim).map(l => l.claim)) }].slice(-60) }); mkShare(); }
  mkKeep(); mkRecord();
}
function mkEnd(claim) {
  const g = MK.g, T = MK.T, s = mkNow(T), kis = $('#mkKis');
  // Steps: one per action, flare, warp or thaw, with everything that followed from it.
  const steps = []; for (const h of T.hist.slice(1)) { if (h.lab || !steps.length) steps.push({ lab: h.lab, lines: h.lines.slice(), b: Array.from(h.s.b) }); else { const o = steps[steps.length - 1]; o.lines.push(...h.lines); o.b = Array.from(h.s.b); } }
  mkFinish({ s, claim, steps: steps.filter(x => x.lines.length), path: [T.hist[0].s, ...T.hist.flatMap(h => h.path || [])], start: Array.from(T.hist[0].s.b), ret: T.retd, discarded: T.discarded, kiskin: kis ? kis.value : null }); MK.pane = 'cards'; window.scrollTo({ top: 0 }); mkRender();
}
// The computer's turn, worked out in a worker.
function mkThink() {
  const g = MK.g, [, ms, limit] = MK_SPEED[mkSaved().speed] || MK_SPEED[1], pos = MKG.posFor(g), at = g.log.length;
  MK.wait = at; MK.err = null; mkWorker = new Worker('assets/solver.js?v=' + mkVersion()); const fail = m => { mkStop(); MK.err = `The computer could not finish its turn (${m}).`; MK.pause = true; mkRender(); };
  mkWorker.onerror = e => fail(e.message || 'error');
  mkWorker.onmessage = e => {
    if (e.data.error) return fail(e.data.error); if (!e.data.play) return;
    mkStop(); if (MK.g !== g || g.log.length !== at) return;
    let r; try { r = MKG.fromBest(g, pos, e.data.play); } catch (err) { return fail(err.message); }
    mkFinish(r); MK.show = { turn: at, step: -1 }; if (mkHere('play')) mkRender();
  };
  mkWorker.postMessage({ cards: mkFull(), pos, play: MKG.infoFor(g), limit, ms });
}

/* ----- Try a card: a free board ----- */
const MK_BRUSH = [[1, 'Mekari common'], [2, 'Mekari heroic'], [3, 'Mekari legendary'], [-1, 'enemy common'], [-2, 'enemy heroic'], [-3, 'enemy legendary'], [0, 'Erase']];
// The card's example with its formation around it: ex.f from tools/mekari/example.js, or the first way that fits when the formation was changed.
function mkExampleBoard(c) {
  const val = ch => ({ c: 1, h: 2, l: 3, C: -1, H: -2, L: -3 })[ch] || 0, b = Array(81).fill(0), rows = c.ex.b, w = rows[0].length; let ox = Math.floor((9 - w) / 2), oy = 3, sq = -1; if (c.ex.edge === 1) ox = 9 - w; if (c.ex.edge === 2) ox = 1;
  if (c.ex.edge === 2) oy = 1; // the belt example fills a row from edge to edge: the 7-square second row
  rows.forEach((r, y) => [...r].forEach((ch, x) => { const i = (oy + y) * 9 + ox + x; if ('sST'.includes(ch)) sq = i; else b[i] = val(ch); }));
  if (!c.changed) { for (const [x, y] of c.ex.f) b[(oy + y) * 9 + ox + x] = 1; return b; }
  const v = SV._.CARD()[c.name].vars.map(o => o.req.map(([x, y]) => SV._.at(sq % 9 + x + 1, Math.floor(sq / 9) + y + 1))).find(q => q.every(i => i >= 0 && b[i] >= 0));
  for (const i of [...(v || []), ...(/X/.test(c.pattern.join('')) ? [sq] : [])]) b[i] = b[i] || 1; return b;
}
function mkTry(name) {
  const X = MK.box = MK.box || { b: Array(81).fill(0), card: 'Shifter', brush: 1, edit: true, opp: 'Imperial', T: null, ex: false };
  const load = n => { MKG.setCards(mkFull()); X.card = n; X.b = mkExampleBoard(mkCardOf(n)); X.ex = true; X.fab = 0; X.T = null; X.edit = false; };
  // Choosing a card: it can be summoned on the board as it stands now. Only the untouched example of another card makes way for its own.
  const choose = n => { const T = X.T, played = T && T.hist.length > 1; if (X.ex && !X.edit && !played && n !== X.card) return load(n); if (played && !mkNow(T).q.length) X.b = Array.from(mkNow(T).b); if (played) { X.ex = false; X.fab = mkNow(T).fab; } X.card = n; X.T = null; X.edit = false; };
  if (mkBase(name) && X.from !== name) { load(name); X.from = name; } else if (!X.seen) load(X.card); X.seen = true;
  const pos = () => { const board = {}; X.b.forEach((v, i) => { if (v) board[MKG.keyOf(i)] = v; }); return { board, mek: true, hand: [X.card], fab: X.fab, actions: 3, flare: -1, offer: [] }; };
  const draw = () => {
    if (!mkHere('try')) return;
    MKG.setCards(mkFull());
    if (!X.edit && !X.T) { X.T = mkTurn(pos(), 0, { free: true }); }
    const T = X.edit ? null : X.T; if (T && !T.card && !mkNow(T).q.length && mkNow(T).hand.includes(X.card)) T.card = { name: X.card, k: 'hand' }; const V = T ? mkTurnView(T, draw) : null, c = mkCardOf(X.card);
    const boardOf = (b, o) => mkBoard(b, { opp: X.opp, fab: V && V.shown.fab ? SV._.fabSpots(V.shown.b, 1) : [], ...o });
    const gone = V ? V.s.d.reduce((a, b) => a + b, 0) : 0;
    $('#mk').innerHTML = `<div class="mkgrid"><div class="mkleft"><div class="panel"><div class="mkseg" role="group" aria-label="Mode"><button type="button" id="mkEd" class="${X.edit ? '' : 'ghost'}" aria-pressed="${X.edit}">Set up the board</button><button type="button" id="mkPl" class="${X.edit ? 'ghost' : ''}" aria-pressed="${!X.edit}">Use the card</button></div>
        ${X.edit ? `<div class="mkbrush" role="group" aria-label="Piece to place">${MK_BRUSH.map(([v, l]) => `<button type="button" class="${X.brush === v ? 'on' : ''}" data-br="${v}" aria-pressed="${X.brush === v}" aria-label="${l}" title="${l}">${v ? `<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">${mkPiece(v, 17, 17, 34, X.opp)}</svg>` : 'Erase'}</button>`).join('')}<button type="button" class="ghost" id="mkClr">Clear board</button></div>` : ''}
        <div id="mkB">${T ? boardOf(V.shown.b, V.b) : mkBoard(X.b, { opp: X.opp, act: true })}</div><div class="mkbar">${T ? mkUndoBar(T).replace('Restart turn', 'Start over') : ''}</div></div></div>
      <div class="mkright"><div class="panel"><div class="mktryc"><button type="button" class="mkbig mkpick" id="mkPick" title="Summon it on this board">${mkCard(X.card)}</button><div><label>Card <select id="mkTc">${mkCards().map(k => `<option ${k.name === X.card ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>
          <div id="mkP" class="mkprompt">${T ? V.prompt : '<p class="mkask">Choose a piece above the board, then click squares. Clicking a square with the same piece clears it.</p>'}${T && T.hist.length > 1 ? `<p class="small">${T.hist.slice(1).flatMap(h => h.lines).map(l => mkWords(l, 0, X.opp)).map(esc).join('<br>')}</p>${gone ? `<p class="small"><b>${gone}</b> enemy piece${gone === 1 ? '' : 's'} destroyed.</p>` : ''}` : ''}</div>
          <div class="mkbtns"><button type="button" class="ghost" id="mkEx">Load the card's example</button>${T && T.hist.length > 1 && !V.eff ? '<button type="button" class="ghost" id="mkOn">Summon it again on this board</button>' : ''}${T && !V.eff && V.s.fab ? '<button type="button" id="mkNext">Start the next turn</button>' : ''}</div></div></div></div>
        <div class="panel"><h3>Example</h3>${mkExample(c)}</div></div></div>`;
    if (T) mkWireTurn(T, V, draw, boardOf);
    else $('#mkB').onclick = ev => { const q = ev.target.closest('[data-sq]'); if (!q) return; const i = +q.dataset.sq; X.b[i] = X.b[i] === X.brush ? 0 : X.brush; X.ex = false; draw(); };
    if (!T) $('#mkB').onkeydown = ev => { const q = ev.target.closest('[data-sq]'); if (q && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); q.dispatchEvent(new MouseEvent('click', { bubbles: true })); const n = $(`#mkB [data-sq="${q.dataset.sq}"]`); if (n) n.focus(); } };
    const on = (id, f) => { const el = $('#' + id); if (el) el.onclick = () => { f(); draw(); }; };
    on('mkEd', () => { X.edit = true; X.fab = 0; X.T = null; }); on('mkPl', () => { X.edit = false; }); on('mkClr', () => { X.b = Array(81).fill(0); X.ex = false; X.fab = 0; }); on('mkEx', () => load(X.card)); on('mkNext', () => { X.b = Array.from(V.s.b); X.ex = false; X.fab = 1; X.T = mkTurn({ ...pos(), start: true, ...(X.card === 'Fabricator' ? { hand: [] } : {}) }, 0, { free: true }); }); for (const id of ['mkOn', 'mkPick']) on(id, () => choose(X.card));
    document.querySelectorAll('[data-br]').forEach(el => el.onclick = () => { X.brush = +el.dataset.br; draw(); });
    $('#mkTc').onchange = e => { choose(e.target.value); draw(); };
  };
  draw();
}

/* ----- Cards: all 18, with the formation editor ----- */
const mkTRANS = [(x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y], (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x]];
// The arrangement of pieces alone, whatever way it is turned. Alex's rule: no two cards of a school may need the same one.
function mkShape(pattern) {
  const c = []; pattern.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === '1' || ch === 'X') c.push([x, y]); }));
  return mkTRANS.map(T => { const q = c.map(([x, y]) => T(x, y)), mx = Math.min(...q.map(a => a[0])), my = Math.min(...q.map(a => a[1])); return q.map(([x, y]) => `${x - mx},${y - my}`).sort().join(' '); }).sort()[0];
}
function mkCheckPattern(name, grid) {
  const base = mkBase(name), flat = grid.flat(), n = k => flat.filter(c => k.includes(c)).length, bad = [], warn = [], need = [...base.pattern.join('')].filter(c => c === 'r').length;
  if (n('SX') !== 1) bad.push('Mark one summoning square.');
  const p = n('1X'); if (p < 1) bad.push('Place at least one piece.');
  if (need && name === 'Conveyor Belt') { const c = []; grid.forEach((r, y) => r.forEach((ch, x) => { if (ch === 'r') c.push([x, y]); })); if (c.length < 2 || !(c.every(q => q[1] === c[0][1]) || c.every(q => q[0] === c[0][0]))) bad.push('The belt needs its marked squares in one line.'); }
  else if (need !== n('r')) bad.push(need ? `${name}'s effect needs ${mkBase(name).twin ? 'a second summoning square' : `${need} marked squares`}.` : `${name}'s effect does not use marked squares.`);
  if (/\//.test(base.pattern.join(''))) { const at = k => grid.flatMap((r, y) => r.map((c, x) => k.includes(c) ? [x, y] : null)).filter(Boolean), q = at('SX')[0]; if (!n('/') || !q || at('/').some(a => Math.max(Math.abs(a[0] - q[0]), Math.abs(a[1] - q[1])) !== 1)) bad.push(`${name} needs at least one direction, each next to the summoning square.`); }
  const rows = mkTrim(grid), same = rows.length ? mkCards().filter(c => c.name !== name && mkShape(c.pattern) === mkShape(rows)).map(c => c.name) : [];
  if (same.length) warn.push(`Same arrangement of pieces as ${same.join(' and ')}.`);
  const usual = base.level === 1 ? [2, 3] : [3, 4]; if (p && (p < usual[0] || p > usual[1])) warn.push(`${p} piece${p === 1 ? '' : 's'}: official ${base.level === 1 ? 'common' : 'heroic'} beings mostly need ${usual.join(' or ')}.`);
  return { bad, warn, rows };
}
function mkTrim(grid) { let ys = grid.map((r, y) => r.some(c => c !== '.') ? y : -1).filter(y => y >= 0), xs = [0, 1, 2, 3, 4].filter(x => grid.some(r => r[x] !== '.')); return ys.length ? grid.slice(ys[0], ys[ys.length - 1] + 1).map(r => r.slice(xs[0], xs[xs.length - 1] + 1).join('')) : []; }
function mkCardsPage() {
  const E = MK.edit, st = mkStats();
  $('#mk').innerHTML = `<p class="muted">All 18 cards. Try one on a free board, or change its formation: new games use your version, and it is saved in this browser. Push, Pull and the other special words are explained under <a href="#/mekari/rules">Rules</a>.</p>
    <div class="mkgal">${mkCards().map(c => { const s = st[c.name]; return `<article class="panel mkitem" id="mk-${esc(c.name.replace(/ /g, '-'))}"><div class="mkbig">${mkCard(c.name)}</div><div>${E && E.name === c.name ? mkEditor() : `${mkExample(c)}
      <p class="small muted">${s ? `Drawn ${s.drawn}, summoned ${s.summoned} in your games.` : 'Not played yet.'}</p><div class="mkbtns"><a class="mkbtn" href="#/mekari/try/${encodeURIComponent(c.name)}">Try it</a><button type="button" class="ghost" data-edit="${esc(c.name)}">Change formation</button>${c.changed ? `<button type="button" class="ghost" data-orig="${esc(c.name)}">Original formation</button>` : ''}</div>`}</div></article>`; }).join('')}</div>`;
  document.querySelectorAll('[data-edit]').forEach(el => el.onclick = () => { const c = mkCardOf(el.dataset.edit), w = Math.max(...c.pattern.map(r => r.length)), g = Array.from({ length: 5 }, () => Array(5).fill('.')), oy = Math.floor((5 - c.pattern.length) / 2), ox = Math.floor((5 - w) / 2); c.pattern.forEach((r, y) => [...r].forEach((ch, x) => { g[oy + y][ox + x] = ch; })); MK.edit = { name: c.name, g, brush: '1' }; mkCardsPage(); });
  document.querySelectorAll('[data-orig]').forEach(el => el.onclick = () => { const p = mkSaved().patterns; delete p[el.dataset.orig]; mkSave({ patterns: p }); mkCardsPage(); });
  document.querySelectorAll('[data-cell]').forEach(el => el.onclick = () => { const [x, y] = el.dataset.cell.split(',').map(Number), g = E.g, was = g[y][x]; if (E.brush === 'S') { if (was === 'S') g[y][x] = '.'; else if (was === 'X') g[y][x] = '1'; else { g.forEach(r => r.forEach((c, i) => { if (c === 'S') r[i] = '.'; if (c === 'X') r[i] = '1'; })); g[y][x] = was === '1' ? 'X' : 'S'; } } else if (E.brush === '1') g[y][x] = { '1': '.', X: 'S', S: 'X' }[was] || '1'; else if (E.brush === '/') g[y][x] = was === '/' ? '.' : '/'; else g[y][x] = was === 'r' ? '.' : 'r'; mkCardsPage(); const n = $(`[data-cell="${x},${y}"]`); if (n) n.focus(); });
  document.querySelectorAll('[data-cb]').forEach(el => el.onclick = () => { E.brush = el.dataset.cb; mkCardsPage(); });
  const sv = $('#mkSaveP'), no = $('#mkNoP'); if (no) no.onclick = () => { MK.edit = null; mkCardsPage(); };
  if (sv) sv.onclick = () => { const r = mkCheckPattern(E.name, E.g); if (r.bad.length) return; const p = mkSaved().patterns; if (r.rows.join('/') === mkBase(E.name).pattern.join('/')) delete p[E.name]; else p[E.name] = r.rows; mkSave({ patterns: p }); MK.edit = null; MKG.setCards(mkFull()); mkCardsPage(); toast(MK.g && !MK.g.over ? 'Saved. The game you are playing uses it from now on.' : 'Saved.'); };
}
function mkEditor() {
  const { name, g, brush } = MK.edit, r = mkCheckPattern(name, g), nm = { '.': 'empty', 1: 'your piece', S: 'summoning square', X: 'summoning square on your piece', r: 'marked square', '/': 'direction' }, marks = /r/.test(mkBase(name).pattern.join(''));
  return `<div class="mked"><h3>${esc(name)}: formation</h3><div class="mkseg">${[['1', 'Your piece'], ['S', 'Summoning square'], ...(marks ? [['r', mkBase(name).twin ? 'Second summoning square' : 'Marked square']] : []), ...(/\//.test(mkBase(name).pattern.join('')) ? [['/', 'Direction']] : [])].map(([k, l]) => `<button type="button" class="${brush === k ? '' : 'ghost'}" data-cb="${k}" aria-pressed="${brush === k}">${l}</button>`).join('')}</div>
    <div class="mkcells">${g.map((row, y) => row.map((c, x) => `<button type="button" data-cell="${x},${y}" class="c${c === '.' ? '0' : c === '/' ? 'd' : c}" aria-label="Column ${x + 1}, row ${y + 1}: ${nm[c]}"></button>`).join('')).join('')}</div>
    ${[...r.bad.map(t => `<p class="bad small">${esc(t)}</p>`), ...r.warn.map(t => `<p class="small mkwarn">${esc(t)}</p>`)].join('')}
    <div class="mkbtns"><button type="button" id="mkSaveP" ${r.bad.length ? 'disabled' : ''}>Save formation</button><button type="button" class="ghost" id="mkNoP">Cancel</button></div></div>`;
}

/* ----- Recorded games ----- */
/* Every turn, the whole game so far is saved as a record (assets/playlog.js) that the Replay page can show like a real game: one entry per game in this
   browser (MK_LOGS lists them, the last 40). Finished games of a browser that shares its notes also go to the branch `playtest`, one file per game. */
const MK_LOGS = 'tk-mekari-logs', MK_LOG = 'tk-mekari-log:', MK_LOG_KEEP = 40, mkLogFile = id => `mekari/games/${id}.json`;
const mkDropLog = id => { try { localStorage.removeItem(MK_LOG + id); } catch (e) { /* storage blocked */ } store.set(MK_LOGS, store.get(MK_LOGS, []).filter(x => x.id !== id)); };
const mkPack = () => PLG.pack(MK.g, MK.snaps, { lists: MKG.lists, who: MK.set.who, by: mkMe(), win: MKG.winner(MK.g), sc: MKG.scores(MK.g) });
function mkRecord() {
  const g = MK.g; if (!g || !g.log.length || !g.id) return; const R = mkPack(), text = JSON.stringify(R);
  let idx = store.get(MK_LOGS, []).filter(x => x.id !== R.id); while (idx.length >= MK_LOG_KEEP) { mkDropLog(idx[0].id); idx.shift(); }
  for (;;) try { localStorage.setItem(MK_LOG + R.id, text); break; } catch (e) { if (!idx.length) return; mkDropLog(idx[0].id); idx.shift(); } // storage full: the oldest makes room
  idx.push({ id: R.id, at: R.at, opp: R.opp, who: R.who, first: R.first, by: R.by, over: R.over, win: R.win, sc: R.sc, turns: R.tn.length, ...(R.from ? { from: R.from } : {}) }); store.set(MK_LOGS, idx);
}
async function mkReadJson(path) {
  const { owner, repo } = repoInfo(), t = Date.now();
  if (store.get('tk-token', '')) { const f = await gh(`/contents/${path}?ref=${MK_BRANCH}&t=${t}`), c = f.content || (await gh(`/git/blobs/${f.sha}`)).content; return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(c.replace(/\s/g, '')), x => x.charCodeAt(0)))); }
  const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${MK_BRANCH}/${path}?t=${t}`); if (!r.ok) throw new Error(`GitHub ${r.status}`); return r.json();
}
// Finished games not shared yet. The branch exists once a notes file does.
async function mkShareLogs() {
  for (const g of mkSaved().games.filter(x => !x.log)) {
    const R = store.get(MK_LOG + g.id, null); if (!R || !R.over) continue;
    try { await gh(`/contents/${mkLogFile(g.id)}`, { method: 'PUT', body: JSON.stringify({ message: `Mekari playtest game vs ${R.opp}`, content: btoa(Array.from(new TextEncoder().encode(JSON.stringify(R)), c => String.fromCharCode(c)).join('')), branch: MK_BRANCH }) }); }
    catch (e) { if (!/^GitHub 422/.test(e.message)) throw e; } // already there
    mkSave({ games: mkSaved().games.map(x => x.id === g.id ? { ...x, log: 1 } : x) });
  }
}
/* The Replay page's side. Mekari takes the place of "Alex" and the other school that of "Furf" in the steps, and mkPlayOn() shows the schools' names instead. */
const mkDay = at => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function mkPlays() {
  const all = new Map(), soon = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
  if (!MK.logsAt || Date.now() - MK.logsAt > 60000) { MK.logsAt = Date.now(); const l = await soon(Promise.all(PEOPLE.map(n => mkReadFile(n).then(f => f ? [n, f.d.games.filter(g => g.log), f.d] : null).catch(() => null))), 4000); if (l) { MK.shared = l.filter(Boolean); MK.others = Object.fromEntries(MK.shared.filter(([n]) => n !== mkMe()).map(([n, , d]) => [n, d])); } }
  for (const [n, l] of MK.shared || []) for (const g of l) all.set(g.id, { ...g, by: n, over: true, sc: g.scores, remote: true });
  for (const x of store.get(MK_LOGS, [])) all.set(x.id, x);
  MK.plays = new Map([...all.values()].filter(x => DECKS.includes(x.opp)).sort((a, b) => b.id - a.id).map(x => [x.id, { n: x.id, play: true, table: 'play-' + x.id, exact: true, type: 'playtest', date: mkDay(x.id), decks: { Alex: 'Mekari', Furf: x.opp }, first: PEOPLE[x.first], winner: x.over && x.win >= 0 ? PEOPLE[x.win] : null, scores: { Alex: x.sc[0], Furf: x.sc[1] }, over: x.over, who: x.who, by: x.by, turns: x.turns, from: x.from || null, remote: !!x.remote }]));
  return [...MK.plays.values()];
}
const mkPlayer = (g, i) => g.who[i] === 'pc' ? 'computer' : g.by || 'played by hand';
const mkPlayLabel = g => `Playtest · ${g.date} ${new Date(g.n).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · Mekari vs ${g.decks.Furf} · ${g.over ? `${g.scores.Alex}–${g.scores.Furf}` : `not finished, turn ${g.turns}`}${g.from ? ` · played on from turn ${g.from.turn}` : ''}`;
const mkPlayInfo = g => [`<span class="tag">Playtest</span>`, `Mekari ${g.scores.Alex}–${g.scores.Furf} ${esc(g.decks.Furf)}`, g.over ? g.winner ? `${esc(g.winner === 'Alex' ? 'Mekari' : g.decks.Furf)} won` : 'tie' : 'not finished', `<span data-raw>Mekari (${esc(mkPlayer(g, 0))}) vs ${esc(g.decks.Furf)} (${esc(mkPlayer(g, 1))})</span>`, `${esc(g.first === 'Alex' ? 'Mekari' : g.decks.Furf)} went first`, g.date, ...(g.from ? [`<a href="#/replay/${g.from.id}/${g.from.turn}">played on from turn ${g.from.turn} of another game</a>`] : [])].join(' · ');
// Shows a recorded game: its card data (with the formations it was played with) stands in for the site's until mkPlayOff(), and its steps are built.
async function mkPlayOn(g) {
  let R = store.get(MK_LOG + g.n, null); if (!R) try { R = await mkReadJson(mkLogFile(g.n)); } catch (e) { return null; }
  if (!R || R.v !== 1 || !DECKS.includes(R.opp)) return null;
  MK.rec = R; MK.base = MK.base || S.cards; MK.pat = R.pat; S.cards = mkFull(); cardIndex = cardRe = null;
  const steps = PLG.steps(R, PEOPLE, S.cards); S.logs[g.table] = steps.log; CK_STEPS.set(g.n, steps);
  if (!$('#mkDefs')) { const d = document.createElement('div'); d.id = 'mkDefs'; d.innerHTML = MK_DEFS; document.body.append(d); }
  const nm = { Alex: 'Mekari', Furf: R.opp }, re = /\b(Alex|Furf)\b/, all = /\b(Alex|Furf)\b/g, put = s => s.replace(all, m => nm[m]), skip = el => el && el.closest('select,textarea,[data-raw]');
  const fix = n => {
    if (n.nodeType === 3) { if (re.test(n.nodeValue) && !skip(n.parentElement)) n.nodeValue = put(n.nodeValue); return; } if (n.nodeType !== 1 || skip(n)) return;
    for (const el of [n, ...n.querySelectorAll('[title],[aria-label],[data-ctx]')]) for (const k of ['title', 'aria-label', 'data-ctx']) { const v = el.getAttribute(k); if (v && re.test(v)) el.setAttribute(k, put(v)); }
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); for (let t; (t = w.nextNode());) if (re.test(t.nodeValue) && !skip(t.parentElement)) t.nodeValue = put(t.nodeValue);
  };
  if (MK.names) MK.names.disconnect();
  MK.names = new MutationObserver(l => { for (const m of l) if (m.type === 'childList') m.addedNodes.forEach(fix); else fix(m.target); }); MK.names.observe($('#app'), { childList: true, subtree: true, characterData: true }); fix($('#app'));
  return steps;
}
// Called on every change of page (app.js): nothing of a playtest game stays behind.
function mkPlayOff() {
  if (!MK.base) return; S.cards = MK.base; MK.base = MK.pat = null; cardIndex = cardRe = null; if (MK.names) MK.names.disconnect(); MK.names = null;
  if (typeof gaJob !== 'undefined' && gaJob && MK.plays && MK.plays.has(gaJob.n)) gaJob.stop();
}

/* ----- Notes at their turn, and playing on ----- */
const mkNotesOf = id => mkAll().flatMap(([n, d, mine]) => d.notes.filter(x => x.gid === id).map(x => ({ ...x, by: n, mine }))).sort((a, b) => a.turn - b.turn || a.at - b.at);
const mkNoteLine = x => mkEditing(x) ? mkEditForm(x) : `<div class="mknl"><div>${x.by ? `<b data-raw>${esc(x.by)}</b> ` : ''}${x.card ? `<b>${esc(x.card)}</b>: ` : ''}<span data-raw>${esc(x.text)}</span></div>${mkNoteBtns(x)}</div>`;
// Your own notes can be edited and deleted wherever they show. MK.edit: { at, text } = the note being edited, so that a redraw keeps what was typed.
const mkEditing = x => x.mine && MK.edit && MK.edit.at === x.at;
const mkNoteBtns = x => x.mine ? `<span class="mknb"><button type="button" class="ghost" data-ne="${x.at}">Edit</button><button type="button" class="ghost" data-nd="${x.at}">Delete</button></span>` : '';
const mkEditForm = x => `<div class="mknote mkcnf"><textarea rows="2" data-net aria-label="Edit note">${esc(MK.edit.text)}</textarea><button type="button" data-nes="${x.at}">Save</button><button type="button" class="ghost" data-nec>Cancel</button></div>`;
function mkNotesRedraw() { if (mkHere('notes')) mkNotesPage(); else if (mkHere('play')) mkRender(); else if ($('#azPlay') && MK.panel) MK.panel(); const t = document.querySelector('[data-net]'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
if (typeof document !== 'undefined') {
  document.addEventListener('input', e => { if (e.target.matches('[data-net]') && MK.edit) MK.edit.text = e.target.value; });
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-ne],[data-nd],[data-nes],[data-nec]'); if (!b) return; const d = b.dataset;
    if (d.ne) { const x = mkSaved().notes.find(n => String(n.at) === d.ne); if (x) MK.edit = { at: x.at, text: x.text }; }
    else if (d.nd) { if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Really delete?'; setTimeout(() => { b.classList.remove('sure'); b.textContent = 'Delete'; }, 4000); return; } mkDelete('notes', 'at', d.nd); }
    else if (d.nes) { const text = MK.edit.text.trim(); if (!text) return toast('Write something first, or delete the note.'); mkSave({ notes: mkSaved().notes.map(n => String(n.at) === d.nes ? { ...n, text, ed: Date.now() } : n) }); MK.edit = null; toast('Note changed.'); mkShare(); }
    else MK.edit = null;
    mkNotesRedraw();
  });
}
const mkNoteForm = card => `<div class="mknote"><select id="mkNoteC" aria-label="About">${['', ...mkCards().map(c => c.name)].map(c => `<option value="${esc(c)}" ${c === card ? 'selected' : ''}>${esc(c || 'The game in general')}</option>`).join('')}</select><textarea id="mkNote" rows="2" aria-label="Note" placeholder="What worked, what felt off?">${esc(MK.note || '')}</textarea><button type="button" id="mkNoteGo">Save note</button></div>`;
// The Replay page's panel for a playtest game: the notes of the turn on screen, the other notes, a new note, and playing on. go(turn) moves the replay.
function mkReplayPanel(el, g, turn, end, go) {
  const R = MK.rec; if (!R || !el) return; const i = Math.max(0, end ? R.tn.length : turn - 1), can = !(R.over && i >= R.tn.length), key = `${g.n}/${turn}/${end}`; if (el.dataset.key === key && el.firstChild) return; el.dataset.key = key;
  const T = Math.max(1, Math.min(turn, R.tn.length)), notes = mkNotesOf(g.n), here = notes.filter(x => x.turn === T || (T === R.tn.length && x.turn > T)), rest = notes.filter(x => !here.includes(x)), mover = can ? (R.st[i].tm ?? (R.tn[i] ? R.tn[i].p : 1 - R.tn[i - 1].p)) : 0, side = k => k ? R.opp : 'Mekari';
  const who = MK.forkWho || (R.who.includes('me') ? R.who : [0, 1].map(k => k === mover ? 'me' : 'pc')), sel = k => `<label>${esc(side(k))} <select id="mkF${k}"><option value="me">played by you</option><option value="pc" ${who[k] === 'pc' ? 'selected' : ''}>played by the computer</option></select></label>`;
  el.innerHTML = `<div class="panel mkrp"><h3>Notes on turn ${T}</h3>${here.map(mkNoteLine).join('') || '<p class="small muted">None yet.</p>'}
    ${rest.length ? `<p class="small mkrest">Other notes in this game: ${[...new Set(rest.map(x => x.turn))].map(t => `<button type="button" class="ghost" data-nt="${t}">Turn ${t} (${rest.filter(x => x.turn === t).length})</button>`).join(' ')}</p>` : ''}${mkNoteForm(MK.noteCard || '')}</div>
    <div class="panel mkrp"><h3>Play on from here</h3>${can ? `<p class="small">Starts a new game from the start of turn ${i + 1}, with ${esc(side(mover))} to play${R.st[i].dk ? ' and the same cards still to be drawn' : '. The cards left in the decks are shuffled again'}. This recording stays as it is.</p><div class="mkform">${sel(0)}${sel(1)}</div><div class="mkbtns"><button type="button" id="mkFork">Play on from turn ${i + 1}</button></div>` : '<p class="small muted">The game is over here. Go back to an earlier turn to play on.</p>'}</div>`;
  MK.panel = () => { el.dataset.key = ''; mkReplayPanel(el, g, turn, end, go); };
  mkWireNote(false, { gid: g.n, game: `Mekari vs ${R.opp}`, turn: T }, MK.panel);
  el.querySelectorAll('[data-nt]').forEach(b => b.onclick = () => go(+b.dataset.nt));
  for (const k of [0, 1]) { const s = $('#mkF' + k); if (s) s.onchange = () => { MK.forkWho = [0, 1].map(j => $('#mkF' + j).value); }; }
  const b = $('#mkFork'); if (b) b.onclick = () => { const w = [0, 1].map(j => $('#mkF' + j).value); mkFork(R, i, w); };
}
// A new game that starts with the first i turns of a recorded one. It is played with today's cards and formations.
function mkFork(R, i, who) {
  mkStop(); mkPlayOff(); MKG.setCards(mkFull());
  const seed = Math.floor(Math.random() * 2 ** 31), st = R.st.slice(0, i + 1), x = { id: Date.now(), at: Date.now(), from: { id: R.id, turn: i + 1 }, changed: Object.keys(mkSaved().patterns), pat: Object.fromEntries(mkCards().map(c => [c.name, c.pattern])) };
  MK.snaps = st.map((_, k) => ({ ...MKG.restore(R, k, seed), ...x })); const names = ['Mekari', R.opp], C = PLG.index(mkFull());
  const log = R.tn.slice(0, i).map((t, k) => { // the log entries of endTurn, from the record
    const steps = []; for (const y of PLG.turn(R.st[k], { ...t, end: R.st[k + 1] }, names, C)) { const b = Array(81).fill(0); y.board.forEach((v, q) => { b[ckIx(q)] = (v.p === 'Mekari' ? 1 : -1) * (v.rank + 1); }); steps.push({ lab: null, lines: y.items.map(z => z.text), b }); }
    return { turn: k, p: t.p, extra: !!R.st[k].ex, xt: t.xt, at: t.at, kis: t.kis, rec: t.x, claim: t.claim, steps, board: PLG.dec(R.st[k + 1].b), scores: MKG.scores(MK.snaps[k + 1]), P: null, ret: t.ret, trig: !!t.tr };
  });
  MK.set = { opp: R.opp, who, first: R.first, hand: [] }; MK.g = { ...MKG.copy(MK.snaps[i]), log }; MK.T = MK.show = MK.err = null; MK.pause = MK.quit = false; mkKeep(); location.hash = '#/mekari';
}

/* ----- The logs beside a game: this turn and the whole game, in the words of the Replay page ----- */
// `see(i)`: may the cards player i draws be named?
const mkItem = (it, see) => rpItemHTML(it.hid && !see(it.p === 'Mekari' ? 0 : 1) ? { ...it, text: it.hid } : it);
function mkTurnItems(T) {
  if (!T) return []; const path = [T.hist[0].s, ...T.hist.flatMap(h => h.path || [])], ret = [...T.retd.b, ...T.retd.l, ...(T.retd.f ? ['their flare'] : [])];
  return PLG.turn(PLG.state(MK.g), { p: T.p, x: PLG.record(path, PZE.sideText), ret }, ['Mekari', mkSide(1)], PLG.index(mkFull())).flatMap(x => x.items);
}
function mkSteps() { const g = MK.g, k = `${g.id}/${g.log.length}/${g.log.length ? g.log[g.log.length - 1].at : 0}`; if (!MK.steps || MK.steps.k !== k) MK.steps = { k, s: PLG.steps(mkPack(), ['Mekari', mkSide(1)], mkFull()) }; return MK.steps.s; }
function mkLogsHTML(T, show, see) {
  const g = MK.g, st = mkSteps(), notes = mkNotesOf(g.id), row = it => `<li>${mkItem(it, see)}</li>`, now = show ? st.filter(s => s.turn === show.turn + 1).flatMap(s => s.desc) : T ? mkTurnItems(T) : [];
  const no = (show ? show.turn : g.log.length) + 1, p = show ? g.log[show.turn].p : g.toMove, tm = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const turns = [st.filter(s => !s.turn).flatMap(s => s.desc), ...g.log.map((l, i) => st.filter(s => s.turn === i + 1).flatMap(s => s.desc))];
  return [`${g.over && !show ? '' : `<div class="panel mklog1"><h3>This turn <span class="small muted">Turn ${no} · ${esc(mkSide(p))}</span></h3><ol class="rplog">${now.map(row).join('') || `<li>${T || show ? 'Nothing played yet.' : 'The computer is thinking.'}</li>`}</ol>${show ? '' : notes.filter(x => x.turn === no).map(mkNoteLine).join('')}</div>`}`,
    `<details class="panel logacc mklog2" ${MK.logOpen === false ? '' : 'open'} id="mkLogD"><summary><b>Whole game log</b> <span class="muted small">${g.log.length} turn${g.log.length === 1 ? '' : 's'} played</span></summary><div class="log" id="mkLogB">${turns.map((items, i) => { const l = g.log[i - 1];
      return `<div class="turn" style="--c:var(--${l ? esc(mkSide(l.p)) : 'line'})"><div class="mklogh">${l ? `<button type="button" class="ghost" data-turn="${i - 1}" title="Show this turn on the board">Turn ${i} · ${esc(mkSide(l.p))}</button><span class="small muted">${l.scores.join('–')}${l.at ? ` · ${tm(l.at)}` : ''}</span>` : '<b class="small">Set-up</b>'}</div>${items.map(it => `<div>${mkItem(it, see)}</div>`).join('')}${notes.filter(x => x.turn === i).map(mkNoteLine).join('')}</div>`; }).join('')}</div></details>`];
}

/* ----- Shared notes ----- */
/* Notes, results and verdicts live in this browser. With a name and a GitHub token (the one Add game uses) they are also saved to the repository:
   one file per person on the branch `playtest`, so a note never rebuilds the site and two people never write the same file. Everyone can read them.
   A person's own file is merged with this browser: notes by time, games by id, minus what was deleted (`gone`), the newest verdict of each card. */
const MK_BRANCH = 'playtest', mkFile = n => `mekari/${n.toLowerCase()}.json`, mkMe = () => PEOPLE.includes(mkSaved().name) ? mkSaved().name : '';
// Only the fields the page shows, with their types: the file comes from outside this browser.
function mkClean(d) {
  const N = v => Number(v) || 0, T = v => String(v ?? ''), L = v => Array.isArray(v) ? v : [], O = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, map = (o, f) => Object.fromEntries(Object.entries(O(o)).map(([k, v]) => [k, f(v)]));
  d = JSON.parse(JSON.stringify(O(d)).replace(/Replicator/g, 'Fabricator').replace(/Overclock Priest/g, 'Dynamo'));
  return { notes: L(d.notes).map(n => ({ card: T(n.card), text: T(n.text), at: N(n.at), ...(n.game ? { game: T(n.game), turn: N(n.turn) } : {}), ...(n.gid ? { gid: N(n.gid) } : {}), ...(n.ed ? { ed: N(n.ed) } : {}) })),
    games: L(d.games).map(g => ({ id: g.id, at: N(g.at), opp: T(g.opp), who: L(g.who).map(T), first: N(g.first), scores: L(g.scores).map(N), win: N(g.win), turns: N(g.turns), use: map(g.use, u => map(u, N)), changed: L(g.changed).map(T), tasks: L(g.tasks).map(l => L(l).map(T)), ...(g.log ? { log: 1 } : {}), ...(g.from ? { from: { id: N(g.from.id), turn: N(g.from.turn) } } : {}) })),
    verdicts: map(d.verdicts, T), vAt: map(d.vAt, N), gone: L(d.gone).map(T) };
}
function mkMerge(a, b) {
  const gone = [...new Set([...a.gone, ...b.gone])].sort(), by = (l, k) => [...new Map(l.map(x => [String(x[k]), x])).values()].filter(x => !gone.includes(String(x[k]))).sort((x, y) => x.at - y.at), out = { verdicts: { ...b.verdicts }, vAt: { ...b.vAt } };
  for (const c in a.verdicts) if (!(c in b.verdicts) || (a.vAt[c] || 0) >= (b.vAt[c] || 0)) { out.verdicts[c] = a.verdicts[c]; out.vAt[c] = a.vAt[c] || 0; }
  const logged = new Set([...a.games, ...b.games].filter(g => g.log).map(g => g.id)); // its full log is on the branch
  // An edited note (ed: when) replaces the older text, whichever side it comes from.
  return { notes: by([...b.notes, ...a.notes].sort((x, y) => (x.ed || 0) - (y.ed || 0)), 'at'), games: by([...b.games, ...a.games], 'id').slice(-200).map(g => logged.has(g.id) ? { ...g, log: 1 } : g), ...out, gone };
}
async function mkReadFile(n) { // -> { d, sha } or null when nothing was saved yet
  const { owner, repo } = repoInfo(), t = Date.now();
  if (store.get('tk-token', '')) {
    try { const f = await gh(`/contents/${mkFile(n)}?ref=${MK_BRANCH}&t=${t}`); return { sha: f.sha, d: mkClean(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g, '')), c => c.charCodeAt(0))))) }; }
    catch (e) { if (/^GitHub 404/.test(e.message)) return null; throw e; }
  }
  const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${MK_BRANCH}/${mkFile(n)}?t=${t}`); if (r.status === 404) return null; if (!r.ok) throw new Error(`GitHub ${r.status}`); return { d: mkClean(await r.json()) };
}
async function mkWriteFile(n, d, sha) {
  const content = btoa(Array.from(new TextEncoder().encode(JSON.stringify(d, null, 1)), c => String.fromCharCode(c)).join(''));
  const put = () => gh(`/contents/${mkFile(n)}`, { method: 'PUT', body: JSON.stringify({ message: `Mekari playtest notes: ${n}`, content, branch: MK_BRANCH, ...(sha ? { sha } : {}) }) });
  try { await put(); } catch (e) {
    if (sha || !/^GitHub 404/.test(e.message)) throw e;
    // First save ever: the branch starts empty, without the site's files.
    const tree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: 'Notes and results of the Mekari playtest page, one file per person. Written by the site.\n' }] }) });
    const c = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message: 'Start the playtest notes', tree: tree.sha, parents: [] }) });
    await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${MK_BRANCH}`, sha: c.sha }) }); await put();
  }
}
const mkMine = () => { const v = mkSaved(); return mkClean({ notes: v.notes, games: v.games, verdicts: v.verdicts, vAt: v.vAt, gone: v.gone }); };
// Another name gets its own data, so one person's notes never end up under the other's name. What was saved without a name goes with the first name chosen.
function mkSetName(n) {
  const old = mkMe(); if (n === old) return; if (!old) return mkSave({ name: n });
  store.set(`${MK_KEY}-${old}`, mkMine()); mkSave({ ...mkClean(store.get(`${MK_KEY}-${n || 'none'}`, {})), name: n });
}
let mkShareT = 0; const mkShare = () => { clearTimeout(mkShareT); mkShareT = setTimeout(mkSync, 2500); };
async function mkSync() {
  if (MK.syncing) { MK.again = true; return; }
  clearTimeout(mkShareT); MK.syncing = true; MK.synced = true; MK.syncErr = ''; mkSyncShow();
  try {
    const me = mkMe(), others = {};
    await Promise.all(PEOPLE.filter(n => n !== me).map(async n => { const f = await mkReadFile(n); if (f) others[n] = f.d; })); MK.others = others;
    if (me) for (let i = 0; ; i++) {
      const f = await mkReadFile(me); if (store.get('tk-token', '') && f && mkMe() === me) await mkShareLogs(); const before = mkMine(), all = f ? mkMerge(before, f.d) : before; if (mkMe() !== me) break;
      mkSave(all); if (!store.get('tk-token', '') || (f ? JSON.stringify(all) === JSON.stringify(mkMerge(f.d, f.d)) : !all.notes.length && !all.games.length && !Object.keys(all.verdicts).length)) break;
      try { await mkWriteFile(me, all, f && f.sha); if (!f && all.games.length) MK.again = true; break; } catch (e) { if (i > 1 || !/^GitHub (409|422)/.test(e.message)) throw e; } // saved from another device meanwhile: merge again
    }
    MK.syncAt = Date.now();
  } catch (e) { MK.syncErr = /^GitHub (401|403)/.test(e.message) ? "GitHub didn't accept this browser's token for saving." : /^GitHub/.test(e.message) ? e.message.slice(0, 120) : 'No connection to GitHub.'; }
  MK.syncing = false; if (MK.again) { MK.again = false; mkShare(); }
  if (mkHere('notes') && !/^(TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName)) mkNotesPage(); else mkSyncShow();
}
function mkSyncShow() {
  const el = $('#mkSyncS'); if (!el) return; const me = mkMe(), tok = !!store.get('tk-token', '');
  el.innerHTML = MK.syncing ? 'Loading and saving…' : MK.syncErr ? `<span class="bad">${esc(MK.syncErr)}</span> Your notes are safe in this browser. <button type="button" class="ghost" id="mkRetry">Try again</button>`
    : me && tok ? `Shared as ${esc(me)}. Notes, results and verdicts are saved for everyone to read.${MK.syncAt ? ` Last saved ${new Date(MK.syncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : ''}`
    : !tok ? `Your own notes are saved in this browser only. To share them, ${me ? '' : 'choose your name and '}add a GitHub token on the <a href="#/settings">Settings</a> page.` : 'Choose your name to share your notes. Until then they are saved in this browser only.';
  const b = $('#mkRetry'); if (b) b.onclick = mkSync;
}
// Everyone's data: [name ('' = this browser, no name chosen), data, is it mine]
const mkAll = () => [[mkMe(), mkMine(), true], ...Object.entries(MK.others || {}).filter(([n]) => n !== mkMe()).map(([n, d]) => [n, d, false])];
const mkBy = n => n ? `<span class="mkby" style="--c:var(--${n.toLowerCase()})">${esc(n)}</span>` : '';

/* ----- Notes and results ----- */
function mkStats() { const o = {}; for (const [, d] of mkAll()) for (const g of d.games) if (!g.from) for (const [k, u] of Object.entries(g.use)) { const t = o[k] = o[k] || { games: 0, sg: 0, wins: 0 }; t.games++; if (u.summoned) { t.sg++; if (g.win === 0) t.wins++; } for (const f in u) t[f] = (t[f] || 0) + u[f]; } return o; }
const mkVerdictOf = n => (mkSaved().verdicts || {})[n] || '';
const mkVerdictSel = n => `<select data-verdict="${esc(n)}" aria-label="Verdict on ${esc(n)}"><option value="">No verdict</option>${Object.entries(MK_VERDICT).map(([k, l]) => `<option value="${k}" ${mkVerdictOf(n) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const mkVerdicts = names => names.length ? `<div class="mkvs">${names.map(n => `<label data-nocard>${esc(n)} ${mkVerdictSel(n)}</label>`).join('')}</div>` : '';
function mkWireVerdicts() { document.querySelectorAll('[data-verdict]').forEach(el => el.onchange = () => { mkSave({ verdicts: { ...(mkSaved().verdicts || {}), [el.dataset.verdict]: el.value }, vAt: { ...(mkSaved().vAt || {}), [el.dataset.verdict]: Date.now() } }); mkShare(); }); }
// Who played each side of a finished game kept under the name n ('' = no name chosen in this browser); chip = how a name is shown.
const mkWho = (g, n, chip = x => x) => { const by = k => g.who[k] !== 'me' ? 'computer' : k && g.who[0] === 'me' ? 'by hand' : n ? chip(n) : 'you'; return `Mekari: ${by(0)}, ${g.opp}: ${by(1)}`; };
function mkReport() {
  const sv = mkSaved(), all = mkAll(), st = mkStats(), out = ['# Mekari playtest report', ''], per = (a, b) => b ? (a / b).toFixed(1) : '-', by = n => n ? `${n}: ` : '', list = k => all.flatMap(([n, d]) => d[k].map(x => [n, x])).sort((a, b) => a[1].at - b[1].at), games = list('games'), notes = list('notes');
  const ch = Object.entries(sv.patterns); if (ch.length) out.push('## Changed formations in this browser', ...ch.map(([n, p]) => `- ${n}: ${p.join(' / ')} (was ${mkBase(n).pattern.join(' / ')})`), '');
  out.push('## Games', ...(games.length ? games.map(([n, g]) => `- ${new Date(g.at).toISOString().slice(0, 10)} vs ${g.opp} (${mkWho(g, n)}, ${g.first ? g.opp : 'Mekari'} started): ${g.scores.join('-')}, ${g.win === 0 ? 'Mekari won' : g.win === 1 ? `${g.opp} won` : 'tie'}, ${g.turns} turns${g.from ? `; played on from turn ${g.from.turn} of a replay, not counted below` : ''}${g.changed.length ? `; changed: ${g.changed.join(', ')}` : ''}`) : ['None yet.']), '');
  out.push('## Cards', '| Card | Verdict | Drawn | Summoned | Discarded | Turns held per draw | Enemy destroyed per summon | Enemy moved per summon | Won when summoned |', '|---|---|---|---|---|---|---|---|---|', ...mkCards().map(c => { const u = st[c.name] || {}; return `| ${c.name} | ${all.filter(([, d]) => MK_VERDICT[d.verdicts[c.name]]).map(([n, d]) => by(n) + MK_VERDICT[d.verdicts[c.name]]).join('; ') || '-'} | ${u.drawn || 0} | ${u.summoned || 0} | ${(u.thrown || 0) + (u.returned || 0)} | ${per(u.held || 0, u.drawn)} | ${per(u.killed || 0, u.summoned)} | ${per(u.moved || 0, u.summoned)} | ${u.wins || 0} of ${u.sg || 0} |`; }), '');
  out.push('## Notes', ...(notes.length ? notes.map(([w, n]) => `- **${n.card || 'General'}**${w ? ` ${w}` : ''}${n.game ? ` (${n.game}, turn ${n.turn})` : ''}: ${n.text.replace(/\s+/g, ' ')}`) : ['None yet.'])); return out.join('\n') + '\n';
}
// Where a note was written; a link when that game has a replay.
const mkHasReplay = (id, logs) => logs.has(id) || mkAll().some(([, d]) => d.games.some(g => g.id === id && g.log));
const mkNoteFrom = (x, logs) => !x.game ? '' : `, ${x.gid && mkHasReplay(x.gid, logs) ? `<a href="#/replay/${x.gid}/${x.turn}">${esc(x.game)}, turn ${x.turn}</a>` : `${esc(x.game)}, turn ${x.turn}`}`;
// The notes about one card, one at a time (MK.cn: which one is shown per card), and a form for a new one (MK.cnNew: the card it is open for).
function mkCardNote(c, logs) {
  if (MK.cnNew === c) return `<div class="mknote mkcnf"><textarea id="mkCnT" rows="2" aria-label="Note about ${esc(c)}"></textarea><button type="button" data-cnsave>Save note</button><button type="button" class="ghost" data-cncancel>Cancel</button></div>`;
  const l = mkAll().flatMap(([n, d, mine]) => d.notes.filter(x => x.card === c).map(x => ({ ...x, by: n, mine }))).sort((a, b) => b.at - a.at), i = Math.min((MK.cn || {})[c] || 0, l.length - 1), x = l[i], add = '<button type="button" class="ghost" data-cnadd>Add a note</button>';
  if (!x) return `<span></span>${add}`;
  if (mkEditing(x)) return mkEditForm(x);
  return `<div class="mkcnt"><span class="small muted">${mkBy(x.by)} ${new Date(x.at).toLocaleDateString()}${mkNoteFrom(x, logs)}</span><br>${esc(x.text)}</div><div class="mkcnb">${l.length > 1 ? `<button type="button" class="ghost" data-cnp="${i - 1}" ${i ? '' : 'disabled'} aria-label="Newer note">‹</button><span class="small" aria-live="polite">${i + 1} of ${l.length}</span><button type="button" class="ghost" data-cnp="${i + 1}" ${i < l.length - 1 ? '' : 'disabled'} aria-label="Older note">›</button>` : ''}${mkNoteBtns(x)}${add}</div>`;
}
function mkDelete(k, id, v) { const sv = mkSaved(); mkSave({ [k]: sv[k].filter(x => String(x[id]) !== v), gone: [...(sv.gone || []), v] }); mkShare(); }
function mkWireCardNotes() {
  const logs = new Set(store.get(MK_LOGS, []).map(x => x.id));
  document.querySelectorAll('[data-cn]').forEach(el => {
    const c = el.dataset.cn, draw = () => { el.innerHTML = mkCardNote(c, logs); wire(); };
    const wire = () => {
      el.querySelectorAll('[data-cnp]').forEach(b => b.onclick = () => { MK.cn = { ...MK.cn, [c]: +b.dataset.cnp }; const nx = b.getAttribute('aria-label'); draw(); const f = el.querySelector(`[aria-label="${nx}"]`); if (f && !f.disabled) f.focus(); });
      const on = (k, f) => { const b = el.querySelector(`[data-${k}]`); if (b) b.onclick = f; };
      on('cnadd', () => { const o = MK.cnNew; MK.cnNew = c; if (o) mkNotesPage(); else draw(); $('#mkCnT').focus(); }); on('cncancel', () => { MK.cnNew = null; draw(); });
      on('cnsave', () => { const text = $('#mkCnT').value.trim(); if (!text) return toast('Write something first.'); mkSave({ notes: [...mkSaved().notes, { card: c, text, at: Date.now() }] }); MK.cnNew = null; MK.cn = { ...MK.cn, [c]: 0 }; mkNotesPage(); toast('Note saved.'); mkShare(); });
    }; wire();
  });
}
function mkNotesPage() {
  const logs = new Set(store.get(MK_LOGS, []).map(x => x.id)), all = mkAll(), others = all.filter(x => !x[2]), st = mkStats(), per = (a, b) => b ? (a / b).toFixed(1) : '–', list = k => all.flatMap(([n, d, mine]) => d[k].map(x => ({ n, x, mine }))).sort((a, b) => b.x.at - a.x.at), notes = list('notes').filter(({ x }) => !x.card || !mkBase(x.card)), games = list('games'), whole = games.filter(g => !g.x.from), w = whole.filter(g => g.x.win === 0).length, me = mkMe();
  // One verdict column per person: your own is a menu, the other's is text. Without a chosen name yours has its own column.
  const cols = [...(me ? [] : ['']), ...PEOPLE], said = (n, c) => { if (n === me) return mkVerdictSel(c); const o = others.find(x => x[0] === n); return (o && MK_VERDICT[o[1].verdicts[c]]) || '<span class="muted">–</span>'; };
  $('#mk').innerHTML = `<section class="panel mkshare"><label>Your name <select id="mkName"><option value="">Not chosen</option>${PEOPLE.map(n => `<option ${n === me ? 'selected' : ''}>${n}</option>`).join('')}</select></label><span class="small" id="mkSyncS" role="status"></span></section>
    <div class="mkbtns mktop"><button type="button" id="mkCopy">Copy report</button><button type="button" class="ghost" id="mkDown">Download report</button><span class="small muted">Everything below as text.</span></div>
    <section class="panel"><h2>General notes</h2><div class="mknote"><input type="hidden" id="mkNoteC" value=""><textarea id="mkNote" rows="2" aria-label="Note">${esc(MK.note || '')}</textarea><button type="button" id="mkNoteGo">Save note</button></div>
      <ul class="mknotes">${notes.map(({ n, x, mine }) => mkEditing({ ...x, mine }) ? `<li>${mkEditForm(x)}</li>` : `<li><div>${mkBy(n)} ${x.card ? `<b data-nocard>${esc(x.card)}</b> ` : ''}<span class="small muted">${new Date(x.at).toLocaleDateString()}${mkNoteFrom(x, logs)}</span><br>${esc(x.text)}</div>${mkNoteBtns({ ...x, mine })}</li>`).join('') || '<li class="muted">No general notes yet. You can also add them while playing. Notes about a card are in the table below.</li>'}</ul></section>
    <section class="panel"><h2>Cards</h2><p class="small muted">The notes about a card are under its row, the newest first.</p><div class="tablewrap"><table class="mktable"><thead><tr><th>Card</th>${cols.map(n => `<th>${n ? mkBy(n) : 'Your verdict'}</th>`).join('')}<th data-tip="times the card came into the Mekari hand">Drawn</th><th data-tip="times it was summoned">Summ.</th><th data-tip="thrown away or returned to the deck with the discard action">Disc.</th><th data-tip="Mekari turns the card stayed in hand, per time drawn: high means hard to summon">Held</th><th data-tip="enemy pieces that left the board, per summon">Destr.</th><th data-tip="enemy pieces that ended on another square, per summon">Moved</th><th data-tip="games won among the games in which it was summoned">Won</th></tr></thead><tbody>
      ${mkCards().map(c => { const u = st[c.name] || {}; return `<tr><td><span class="cn" data-card="${esc(c.name)}">${esc(c.name)}</span></td>${cols.map(n => `<td class="mkv">${said(n, c.name)}</td>`).join('')}<td>${u.drawn || 0}</td><td>${u.summoned || 0}</td><td>${(u.thrown || 0) + (u.returned || 0)}</td><td>${per(u.held || 0, u.drawn)}</td><td>${per(u.killed || 0, u.summoned)}</td><td>${per(u.moved || 0, u.summoned)}</td><td>${u.sg ? `${u.wins}/${u.sg}` : '–'}</td></tr><tr class="mkcn"><td colspan="${cols.length + 8}"><div data-cn="${esc(c.name)}">${mkCardNote(c.name, logs)}</div></td></tr>`; }).join('')}</tbody></table></div></section>
    <section class="panel"><h2>Finished games</h2>${games.length ? `<p>Mekari won ${w} of ${whole.length}.${whole.length < games.length ? ' Games played on from a replay are not counted, here or in the table above.' : ''}${!me && games.some(g => g.mine && g.x.who.includes('me')) ? ' To put your name on your games, choose it at the top of this page.' : ''}</p><ul class="mknotes">${games.map(({ n, x: g, mine }) => `<li><div><b>${g.scores.join('–')}</b> vs ${esc(g.opp)}, ${g.win === 0 ? 'Mekari won' : g.win === 1 ? `${esc(g.opp)} won` : 'tie'} <span class="small muted">${new Date(g.at).toLocaleDateString()}, ${g.turns} turns${g.from ? `, played on from turn ${g.from.turn} of a replay` : ''}${g.changed.length ? `, changed: ${esc(g.changed.join(', '))}` : ''}</span><br><span class="small">${mkWho({ ...g, opp: esc(g.opp) }, n, mkBy)}</span></div>${g.log || logs.has(g.id) ? `<a href="#/replay/${esc(g.id)}">Replay</a>` : ''}${mine ? `<button type="button" class="ghost" data-delg="${esc(g.id)}" aria-label="Delete this game">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted">No finished games yet.</p>'}</section>`;
  mkSyncShow(); $('#mkName').onchange = e => { mkSetName(e.target.value); e.target.blur(); mkNotesPage(); mkSync(); };
  mkWireVerdicts(); mkWireNote(false, null, mkNotesPage); mkWireCardNotes();
  document.querySelectorAll('[data-delg]').forEach(el => el.onclick = () => { mkDropLog(+el.dataset.delg); mkDelete('games', 'id', el.dataset.delg); mkNotesPage(); });
  $('#mkCopy').onclick = async () => { try { await navigator.clipboard.writeText(mkReport()); toast('Report copied.'); } catch (e) { toast('Copying is not allowed here. Use Download report.'); } };
  $('#mkDown').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([mkReport()], { type: 'text/markdown' })); a.download = 'mekari-playtest.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
}
if (typeof module !== 'undefined' && module.exports) module.exports = MKG;
