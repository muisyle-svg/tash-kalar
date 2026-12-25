/* Task checker solver: can the player to move reach a goal (claim a task, or summon a chosen being) this turn?
   It searches every legal sequence of actions (place a common piece, summon a being, the discard action), flares,
   warp effects (Etherweave) and frozen effects (Everfrost), including every choice inside each card's effect.
   It only answers yes / no: it never reports how.
   Runs as a Web Worker (assets/solver.js posted {cards, pos, goals, limit}) and also loads in Node for tests.

   Board: squares 0..80, index = (x-1) + 9*(y-1), x = column 1–9 (A–I), y = BGA row counted from the top (shown as row 10 − y).
   A square holds 0 (empty), +r (your piece) or −r (the opponent's), r = 1 common, 2 heroic, 3 legendary. */
'use strict';

const SV = (() => {
  const ON = new Uint8Array(81), RED = new Uint8Array(81), GREEN = new Uint8Array(81), CENTRAL = new Uint8Array(81);
  const xy = i => [i % 9 + 1, ((i / 9) | 0) + 1], at = (x, y) => (x >= 1 && x <= 9 && y >= 1 && y <= 9 && ON[(x - 1) + 9 * (y - 1)]) ? (x - 1) + 9 * (y - 1) : -1;
  for (let y = 1; y <= 9; y++) for (let x = 1; x <= 9; x++) ON[(x - 1) + 9 * (y - 1)] = !((y === 1 || y === 9) && (x < 3 || x > 7)) && !((y === 2 || y === 8) && (x < 2 || x > 8)) ? 1 : 0;
  for (const [x, y] of [[4, 2], [5, 5], [8, 6], [3, 8]]) RED[at(x, y)] = 1;
  for (const [x, y] of [[3, 3], [7, 3], [9, 4], [1, 5], [6, 8]]) GREEN[at(x, y)] = 1;
  for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) CENTRAL[at(x, y)] = 1;
  const CENTER = at(5, 5);
  // 8 directions, 45° apart (index ±1 = 45° turn, +4 = opposite).
  const DIRS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
  const STEP = [], NEI = [], ORTH = [], DIAG = [], SQS = [];
  for (let i = 0; i < 81; i++) {
    const [x, y] = xy(i); STEP.push(DIRS.map(([dx, dy]) => ON[i] ? at(x + dx, y + dy) : -1));
    NEI.push(STEP[i].filter(j => j >= 0)); ORTH.push([0, 2, 4, 6].map(d => STEP[i][d]).filter(j => j >= 0)); DIAG.push([1, 3, 5, 7].map(d => STEP[i][d]).filter(j => j >= 0));
    if (ON[i]) SQS.push(i);
  }
  const dist = (a, b) => { const [ax, ay] = xy(a), [bx, by] = xy(b); return Math.max(Math.abs(ax - bx), Math.abs(ay - by)); };
  const ray = (i, d) => { const out = []; for (let j = STEP[i][d]; j >= 0; j = STEP[j][d]) out.push(j); return out; };
  const R = v => v < 0 ? -v : v;

  /* ---------- cards ---------- */
  let CARD = {}, CID = {};
  const TRANS = [(x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y], (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x]];
  const sgn = v => v > 0 ? 1 : v < 0 ? -1 : 0;
  let TASK_LIST = [];
  function setCards(cards) {
    TASK_LIST = cards.tasks;
    CARD = {}; CID = {};
    const add = (c, deck) => {
      const rows = c.pattern || [], cells = [];
      let sx = null, sy = null, hasX = false, xNeed = 1; // X: summoned on one of your pieces; Y: on one of your upgraded pieces (Angel of Death)
      rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === 'S' || ch === 'X' || ch === 'Y') { sx = x; sy = y; hasX = ch !== 'S'; xNeed = ch === 'Y' ? 2 : 1; } }));
      const special = sx == null ? 'anywhere' : null; // Time Traveler: summoned on any empty colorless square
      if (sx == null) { sx = 0; sy = 0; }
      rows.forEach((r, y) => [...r].forEach((ch, x) => cells.push([x - sx, y - sy, ch])));
      const vars = [], seen = new Set();
      for (const T of TRANS) {
        const v = { req: [], r: [], p: [], y: [], ym: [], arrows: [] };
        for (const [dx, dy, ch] of cells) {
          const [tx, ty] = T(dx, dy);
          if (ch === '1' || ch === '2') v.req.push([tx, ty, +ch]);
          else if (ch === 'r' || ch === 'p') v[ch].push([tx, ty]);
          else if (ch === 'y') { v.y.push([tx, ty]); const [mx, my] = T(-dx, dy); v.ym.push([mx, my]); }
          else if ('<>^v/\\'.includes(ch)) v.arrows.push(DIRS.findIndex(([ax, ay]) => ax === sgn(tx) && ay === sgn(ty)));
        }
        v.req.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
        const sig = JSON.stringify([v.req, [...v.r].sort(), [...v.p].sort(), [...v.y].sort(), [...v.arrows].sort()]);
        if (!seen.has(sig)) { seen.add(sig); vars.push(v); }
      }
      const eff = c.effect || '';
      CID[c.name] = Object.keys(CID).length + 1;
      if (c.lt) { CARD_LT[c.name] = c.lt; CARD_PTS[c.name] = c.pts; }
      CARD[c.name] = { name: c.name, deck, rank: c.level, hasX, xNeed, special, vars, warp: /🌀\s*Warp/.test(eff), frozen: /❄\s*Frozen/.test(eff), legend: deck === 'Legends' };
    };
    for (const d of cards.decks) for (const c of d.cards) add(c, d.name);
    for (const c of cards.legends) add(c, 'Legends');
    FLARES = cards.flares.map(f => [flareSteps(f.heroic_effect), flareSteps(f.total_effect), f.heroic, f.total]);
  }
  // Cards whose presence in the discard pile matters to some effect.
  const DISC_MATTERS = c => CARD[c] && (CARD[c].frozen || CARD[c].warp);

  /* ---------- flares ---------- */
  let FLARES = [];
  function flareSteps(text) {
    const t = text.toLowerCase();
    if (t === 'gain an action.') return [{ k: 'gain' }];
    if (/^place 1 common piece of your color on any empty square, or convert/.test(t)) return [{ k: 'fPlaceOrConvert' }];
    if (/^place 1 common piece of your color on any empty square, or upgrade/.test(t)) return [{ k: 'fPlaceOrUpg' }];
    if (/^place 1 common piece/.test(t)) return [{ k: 'fPlace', r: 1, n: 1 }];
    if (/^place 1 heroic piece/.test(t)) return [{ k: 'fPlace', r: 2, n: 1 }];
    if (/^place 2 common pieces/.test(t)) return [{ k: 'fPlace', r: 1, n: 2 }];
    if (/up to 3 standard moves, using your common/.test(t)) return [{ k: 'G', n: 3, m: 's', sel: 'C' }];
    if (/^do 1 standard move with one of your common pieces, or upgrade/.test(t)) return [{ k: 'fMoveOrUpg' }];
    if (/1 combat leap with 1 of your common/.test(t)) return [{ k: 'fLeap', m: 'c' }];
    if (/1 standard leap with 1 of your common/.test(t)) return [{ k: 'fLeap', m: 's' }];
    if (/^upgrade 1 of your common pieces\. gain an action/.test(t)) return [{ k: 'gain' }, { k: 'upgOwnC' }];
    if (/1 standard move and 1 combat move/.test(t)) return [{ k: 'fSC', s: 1, c: 1 }];
    if (/1 combat move or 2 standard moves, using your non-legendary/.test(t)) return [{ k: 'fCor2S' }];
    throw new Error('Unknown flare effect: ' + text);
  }

  /* ---------- state ---------- */
  // s: { b, act, hand[], pend, frozen, flare, disc[], gw, sup[myNL,myL,opNL,opL], d[c,h,l], sm[n,red,green,col,leg],
  //      en, poss, vd, mult, du (discard used), bomb, ee, first, mot, q[] (effect steps still to resolve, last = next), hit }
  // While a person plays a puzzle (assets/puzzle.js), REC is on and every state lists what changed on the board since the last choice
  // (s.ops: ['move', from, to] / ['kill' | 'up' | 'down' | 'take', square] / ['place' | 'conv', square, new piece] / ['swap', a, b] / ['dir', direction] first). Off during searches.
  let REC = false;
  const note = (s, ...op) => { if (REC) s.ops = [...(s.ops || []), op]; };
  const quiet = f => { const r = REC; REC = false; try { return f(); } finally { REC = r; } };
  const clone = s => { const t = clone0(s); if (REC) t.ops = s.ops; return t; };
  const clone0 = s => ({ b: s.b.slice(), act: s.act, hand: s.hand, pend: s.pend, frozen: s.frozen, flare: s.flare, disc: s.disc, gw: s.gw, sup: s.sup.slice(), d: s.d.slice(), sm: s.sm.slice(),
    en: s.en, poss: s.poss, vd: s.vd, mult: s.mult, du: s.du, bomb: s.bomb, ee: s.ee, first: s.first, mot: s.mot, q: s.q.slice(), hit: s.hit, xd: s.xd, pr: s.pr, al: s.al, hh: s.hh, fab: s.fab, ofab: s.ofab, ogw: s.ogw, mek: s.mek, fx: s.fx, fp: s.fp, bd: s.bd, kn: s.kn, th: s.th, wp: s.wp, wm: s.wm, pu: s.pu, mz: s.mz, mx: s.mx });
  // Boards are copied for every position looked at. Chrome's engine copies a plain array much faster than an Int8Array (short turns
  // took about half the time, 2026-12-21); Safari's (every iPhone browser) is the other way round. Same results either way.
  const PLAIN = typeof navigator !== 'undefined' && /Chrome\//.test(navigator.userAgent || '') || typeof process !== 'undefined' && !!process.versions && !!process.versions.v8 && !process.versions.bun;
  const ZERO = Array.from({ length: 81 }, () => 0); // (not new Array(81): Chrome copies that kind much slower)
  const newBoard = () => PLAIN ? ZERO.slice() : new Int8Array(81);
  // 64-bit hash of a state (two 32-bit FNV-style lanes), fed with numbers rather than a string key.
  let H1 = 0, H2 = 0;
  const feed = c => { H1 = Math.imul(H1 ^ c, 0x01000193); H2 = Math.imul(H2 ^ c, 0x5bd1e995); H2 ^= H2 >>> 15; };
  const cid = c => c ? CID[c] || 999 : 0;
  function hash(s) {
    H1 = 0x811c9dc5; H2 = 0x9e3779b1;
    const b = s.b; for (let i = 0; i < 81; i++) feed(b[i] + 4);
    feed(s.act + 100); for (const c of s.hand) feed(cid(c)); feed(1000); feed(cid(s.pend)); feed(cid(s.frozen)); feed(s.flare + 2000);
    for (const c of s.disc) feed(cid(c)); feed(1001); feed(s.gw + 3000);
    for (const x of s.sup) feed(x); for (const x of s.d) feed(Math.min(x, 9)); for (const x of s.sm) feed(Math.min(x, 3));
    feed(s.hit); feed(s.xd); feed(s.en); feed(s.poss); feed(s.vd); feed(s.mult); feed(s.du); feed(s.ee); feed(s.bomb + 4000); feed(s.mot + 5000); if (s.al) feed(6000 + s.al); if (s.hh) feed(6100); if (s.fab) feed(6200); if (s.ofab) feed(6300); if (s.ogw >= 0) feed(6400 + s.ogw); if (s.mz >= 0) feed(6600 + s.mz); if (s.fx) for (const f of s.fx) feed(6500 + f);
    if (s.q.length) { const k = JSON.stringify(s.q); for (let i = 0; i < k.length; i++) feed(k.charCodeAt(i)); }
    return [(H1 >>> 0) || 1, H2 >>> 0];
  }
  const mine = (s, i) => s.b[i] > 0, enemy = (s, i) => s.b[i] < 0;
  const myPieces = (s, f) => SQS.filter(i => s.b[i] > 0 && (!f || f(R(s.b[i]), i)));
  const enPieces = (s, f) => SQS.filter(i => s.b[i] < 0 && (!f || f(R(s.b[i]), i)));
  const allPieces = (s, f) => SQS.filter(i => s.b[i] !== 0 && (!f || f(R(s.b[i]), i)));
  const empties = (s, f) => SQS.filter(i => s.b[i] === 0 && (!f || f(i)));
  const counts = s => { let mn = 0, mu = 0, on = 0, ou = 0, mc = 0, oc = 0; for (const i of SQS) { const v = s.b[i]; if (v > 0) { mn++; if (v > 1) mu++; else mc++; } else if (v < 0) { on++; if (v < -1) ou++; else oc++; } } return { mn, mu, on, ou, mc, oc }; };

  // Besides your own Gateway (s.gw): the opponent's (ogw, -1 = none) and whether a Fabricator lies in front of you (fab) or the opponent (ofab). Only the Mekari page (assets/mekari.js) sets them.
  const dropMarks = (s, i) => { if (s.ogw === i) s.ogw = -1; if (s.mz === i) s.mz = -1; }; // mz = the marked piece of a maze puzzle, mx = the square it has to reach
  const moveMarks = (s, a, b) => { if (s.ogw === a) s.ogw = b; if (s.mz === a) s.mz = b; };
  const swapMarks = (s, a, b) => { s.ogw = s.ogw === a ? b : s.ogw === b ? a : s.ogw; };
  // Destroy the piece on square i (enemy pieces count for destruction tasks unless `free`; `x` = how many it counts as).
  function kill(s, i, free = false, x = 1, removed = false) {
    const v = s.b[i]; if (!v) return; note(s, 'kill', i); s.kn++;
    if (v < 0 && !free) s.d[R(v) - 1] += x * s.mult;
    if (!removed) s.sup[(v > 0 ? 0 : 2) + (R(v) === 3 ? 1 : 0)]++;
    if (s.gw === i) s.gw = -1; dropMarks(s, i);
    s.b[i] = 0;
  }
  // s.mv: the last move made in this state (not cloned, not hashed): lets the step-by-step text name moves onto your own pieces.
  function moveP(s, a, b) { s.mv = [a, b, s.b[b]]; note(s, 'move', a, b); if (s.b[b]) { if (REC) quiet(() => kill(s, b)); else kill(s, b); } s.b[b] = s.b[a]; s.b[a] = 0; if (s.gw === a) s.gw = b; moveMarks(s, a, b); }
  // Put a new piece of `owner` (+1 / −1) and rank r on empty square i, if the supply has one.
  function place(s, i, owner, r) {
    const k = (owner > 0 ? 0 : 2) + (r === 3 ? 1 : 0); if (s.sup[k] <= 0 || s.b[i]) return false;
    s.sup[k]--; s.b[i] = owner * r; note(s, 'place', i, s.b[i]); return true;
  }
  function upg(s, i) {
    const v = s.b[i], r = R(v), o = v > 0 ? 0 : 2; if (!v || r === 3) return false;
    if (r === 2) { if (s.sup[o + 1] <= 0) return false; s.sup[o + 1]--; s.sup[o]++; if (s.gw === i) s.gw = -1; if (s.ogw === i) s.ogw = -1; }
    s.b[i] = Math.sign(v) * (r + 1); note(s, 'up', i); return true;
  }
  function downg(s, i) {
    const v = s.b[i], r = R(v), o = v > 0 ? 0 : 2; if (r < 2) return false;
    if (r === 3) { if (s.sup[o] <= 0) return false; s.sup[o]--; s.sup[o + 1]++; }
    s.b[i] = Math.sign(v) * (r - 1); note(s, 'down', i); return true;
  }
  // Convert: the old piece is destroyed (counts if it was an enemy), a new piece of the other side takes its place.
  function convert(s, i, owner, r) {
    const k = (owner > 0 ? 0 : 2) + (r === 3 ? 1 : 0); if (s.sup[k] <= 0) return false;
    if (REC) { note(s, 'conv', i, owner * r); quiet(() => { kill(s, i); place(s, i, owner, r); }); } else { kill(s, i); place(s, i, owner, r); }
    return true;
  }
  const canStd = (s, a, b) => b >= 0 && b !== a && R(s.b[b]) < R(s.b[a]);
  const canCmb = (s, a, b) => b >= 0 && b !== a && R(s.b[b]) <= R(s.b[a]);
  const canMode = (s, a, b, m) => m === 's' ? canStd(s, a, b) : m === 'c' ? canCmb(s, a, b) : m === 'e' ? b >= 0 && !s.b[b] : m === 'k' ? b >= 0 && (!s.b[b] || R(s.b[b]) === 2) : false;
  const SEL = {
    mine: (s, i) => s.b[i] > 0, C: (s, i) => s.b[i] === 1, H: (s, i) => s.b[i] === 2, NL: (s, i) => s.b[i] === 1 || s.b[i] === 2,
  };
  const pop = s => { const t = clone(s); t.q.pop(); return t; };
  const push = (s, st) => { s.q.push(st); return s; };

  /* ---------- generic effect steps ---------- */
  const H = {};
  H.gain = s => { s.act++; return [s]; };
  H.done = s => [s];
  // Up to n moves (m: 's' standard, 'c' combat, 'e' onto empty squares only, 'k' Knight: empty or heroic).
  // p >= 0: one given piece (followed as it moves); otherwise any of your pieces matching `sel`, except square `x`.
  H.G = (s, st) => {
    if (s.mek && st.sel && (st.m === 's' || st.m === 'c')) return H.mk(s, mkOf(-1, Array(st.n).fill(st.m + 'PL'), { sel: st.sel })); // the Mekari rule
    const out = [s];
    const from = st.p >= 0 ? (s.b[st.p] > 0 ? [st.p] : []) : SQS.filter(i => SEL[st.sel || 'mine'](s, i) && i !== st.x);
    const pr = st.n === 1 ? relevant(s) : null; // first pass: a last move must land somewhere useful or destroy an enemy piece
    for (const a of from) for (const b of NEI[a]) if (canMode(s, a, b, st.m) && (!pr || pr[b] > 0 || s.b[b] < 0)) {
      const t = clone(s); moveP(t, a, b);
      if (st.n > 1) push(t, { ...st, n: st.n - 1, p: st.p >= 0 ? b : -1, x: st.x === b ? -1 : st.x });
      out.push(t);
    }
    return out;
  };
  // Place r-rank pieces of yours on empty squares (mandatory while possible), n of them.
  H.fPlace = (s, st) => {
    const sq = placeSquares(s); const out = [];
    if (!sq.length || s.sup[st.r === 3 ? 1 : 0] <= 0) return [s];
    for (const i of sq) { const t = clone(s); place(t, i, 1, st.r); if (st.n > 1) push(t, { ...st, n: st.n - 1 }); out.push(t); }
    return out;
  };
  H.fPlaceOrConvert = s => { const out = H.fPlace(clone(s), { r: 1, n: 1 }); for (const i of enPieces(s, r => r === 1)) { const t = clone(s); if (convert(t, i, 1, 1)) out.push(t); } return out; };
  H.upgOwnC = s => { const c = myPieces(s, r => r === 1); if (!c.length) return [s]; return c.map(i => { const t = clone(s); upg(t, i); return t; }); };
  H.fPlaceOrUpg = s => [...H.fPlace(clone(s), { r: 1, n: 1 }), ...H.upgOwnC(clone(s))];
  H.fMoveOrUpg = s => s.mek ? [...H.mk(s, mkOf(-1, ['sPL'], { sel: 'C' })), ...myPieces(s, r => r === 1).map(i => { const t = clone(s); upg(t, i); return clk(t, [i], ['up']); })] : [...H.G(clone(s), { n: 1, m: 's', sel: 'C', p: -1 }), ...H.upgOwnC(clone(s))];
  H.fLeap = (s, st) => { const out = [s]; for (const a of myPieces(s, r => r === 1)) for (const b of SQS) if ((st.m === 's' ? canStd : canCmb)(s, a, b)) { const t = clone(s); moveP(t, a, b); out.push(t); } return out; };
  H.fSC = (s, st) => {
    if (s.mek) return H.mk(s, mkOf(-1, ['sPL', 'cPL'], { sel: 'C' }));
    const out = [s];
    for (const a of myPieces(s, r => r === 1)) for (const b of NEI[a]) {
      if (st.s && canStd(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.c) push(t, { k: 'fSC', s: 0, c: 1 }); out.push(t); }
      if (st.c && canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.s) push(t, { k: 'fSC', s: 1, c: 0 }); out.push(t); }
    }
    return out;
  };
  H.fCor2S = s => s.mek ? [...H.mk(s, mkOf(-1, ['sPL', 'sPL'], { sel: 'NL' })), ...H.mk(clone(s), mkOf(-1, ['cL'], { sel: 'NL', hard: 1 })).slice(1)] : [s, push(clone(s), { k: 'G', n: 1, m: 'c', sel: 'NL', p: -1 }), push(clone(s), { k: 'G', n: 2, m: 's', sel: 'NL', p: -1 })];
  // One piece of yours (or a given one) leaps (m 's' / 'c') to any square allowed by `to`.
  const leaps = (s, a, m, to) => { const out = []; if (a < 0 || !s.b[a]) return out; for (const b of SQS) if ((m === 's' ? canStd : canCmb)(s, a, b) && (!to || to(b))) { const t = clone(s); moveP(t, a, b); out.push(t); } return out; };
  // Frozen effect choice after a summon: keep the new one or the one already in play.
  H.frz = (s, st) => {
    if (st.kd != null && s.d[2] > st.kd) s.hit = 1;
    if (!s.frozen) { s.frozen = st.c; return [s]; }
    const a = clone(s), b = clone(s);
    a.disc = addDisc(a.disc, a.frozen); a.frozen = st.c; b.disc = addDisc(b.disc, st.c);
    return [a, b];
  };
  H.disc = (s, st) => { if (st.kd != null && s.d[2] > st.kd) s.hit = 1; s.disc = addDisc(s.disc, st.c); return [s]; };
  // Your flare leaves your hand. Only puzzles give more than one: the others wait in s.fx (sorted; null = none) and move up; s.fp = flares played.
  const dropFlare = (s, f = s.flare) => { const l = [s.flare, ...(s.fx || [])]; l.splice(l.indexOf(f), 1); s.flare = l.length ? l[0] : -1; s.fx = l.length > 1 ? l.slice(1) : null; };
  const addDisc = (d, c) => DISC_MATTERS(c) || /Shadow Twin/.test(c) ? [...d, c].sort() : d;

  /* ---------- the summon action ---------- */
  // Piece shortage (rulebook: a summon is possible with no piece of the right type in the supply): with none left, you pick up
  // one of your own pieces of that type from the board and use it, but not one of the pieces forming the pattern (Alex; BGA's
  // piecePicked: 18 real legend summons with all 3 legendary pieces on the board, every one lifting a legendary piece). A
  // piece on the summoning square goes back to the supply first, so then nothing is picked up. False = this summon is impossible.
  function spares(s, rank, sq, used) {
    const k = rank === 3 ? 1 : 0; if (s.sup[k] > 0) return true;
    const v = s.b[sq]; if (v > 0 && (R(v) === 3) === (rank === 3)) return true;
    for (const i of SQS) { const w = s.b[i]; if (w > 0 && i !== sq && (R(w) === 3) === (rank === 3) && !used.includes(i)) return true; }
    return false;
  }
  const spareSqs = (s, rank, sq, used) => SQS.filter(i => { const w = s.b[i]; return w > 0 && i !== sq && (R(w) === 3) === (rank === 3) && !used.includes(i); });
  // Every way to summon `name` (from hand or as the pending being): [square, variant, pattern squares].
  function placements(s, name) {
    const c = CARD[name], out = [], seen = new Set();
    const sign = s.poss ? -1 : 1; // Possessed Summoner: use the opponent's pieces instead of yours
    const okReq = (i, need) => { const v = s.b[i] * sign; return v > 0 && v >= need ? 0 : (v < 0 && -v >= need && s.en > 0) ? 1 : (!s.b[i] && need === 1 && s.vd > 0) ? 2 : -1; };
    for (let vi = 0; vi < c.vars.length; vi++) {
      const v = c.vars[vi];
      const tryAt = sq => {
        if (sq < 0 || seen.has(vi * 100 + sq)) return; seen.add(vi * 100 + sq);
        const [x, y] = xy(sq); let en = 0, vd = 0; const used = [];
        if (c.hasX) { const k = okReq(sq, c.xNeed); if (k < 0) return; if (k === 1) en++; if (k === 2) vd++; if (R(s.b[sq]) > c.rank) return; }
        else if (c.special !== 'anywhere' && R(s.b[sq]) > c.rank) return;
        for (const [dx, dy, need] of v.req) {
          const j = at(x + dx, y + dy); if (j < 0) return; const k = okReq(j, need); if (k < 0) return;
          if (k === 1) en++; if (k === 2) vd++; used.push(j);
        }
        if (en > s.en || vd > s.vd) return;
        if (c.special === 'anywhere') { for (const t of SQS) if (!s.b[t] && !RED[t] && !GREEN[t] && !used.includes(t) && spares(s, c.rank, t, used)) out.push([t, vi, used]); return; }
        if (spares(s, c.rank, sq, used)) out.push([sq, vi, used]);
      };
      // Anchor on the first required piece: every square holding a suitable piece is a candidate.
      const [dx0, dy0] = v.req.length ? v.req[0] : [0, 0];
      for (const p of SQS) { if (s.b[p] === 0 && !(s.vd > 0)) continue; if (!v.req.length && !c.hasX) { tryAt(p); continue; } const [px, py] = xy(p); tryAt(at(px - dx0, py - dy0)); }
      if (!v.req.length && !c.hasX) for (const p of SQS) tryAt(p);
    }
    return out;
  }
  const summoned = (t, sq) => { t.sm[0]++; if (RED[sq]) t.sm[1]++; if (GREEN[sq]) t.sm[2]++; if (RED[sq] || GREEN[sq]) t.sm[3]++; };
  function summon(s, name, sq, vi, used, goal) {
    const c = CARD[name], t = clone(s);
    t.act--;
    if (t.pend === name) t.pend = null; else { const h = t.hand.slice(); h.splice(h.indexOf(name), 1); t.hand = h; }
    t.en = 0; t.poss = 0; t.vd = 0;
    const des = t.b[sq] < 0, own = t.b[sq] > 0, kd0 = t.d[2];
    if (t.b[sq]) kill(t, sq);
    const r = c.rank, k = r === 3 ? 1 : 0;
    // No piece of that type left in the supply: one of yours outside the pattern is picked up and used (one state per choice).
    const picks = t.sup[k] > 0 ? null : spareSqs(t, r, sq, used);
    if (picks && !picks.length) return [];
    if (!picks) t.sup[k]--;
    t.b[sq] = r;
    summoned(t, sq); if (c.legend) t.sm[4]++;
    if (c.deck === 'Nethervoid' && (t.gw < 0 || t.gw === sq || r > R(t.b[t.gw]))) t.gw = sq; // the Gateway (rulebook)
    // With goal.killLeg the goal is only met once this being has destroyed an enemy legendary piece: by being summoned on top of it
    // or with its effect (checked when the effect ends). Without goal.summon any being counts (any legend when goal.legend is set too).
    const kl = goal && goal.killLeg && (goal.summon ? goal.summon === name && (goal.sq == null || goal.sq === sq) : !goal.legend || c.legend);
    if (goal && goal.summon === name && (goal.sq == null || goal.sq === sq) && !kl) t.hit = 1;
    t.lab = ['summon', name, sq];
    // After the effect: the card goes to the discard pile, or its frozen effect is put into play.
    t.q.push(c.frozen ? { k: 'frz', c: name, ...(kl ? { kd: kd0 } : {}) } : { k: 'disc', c: name, ...(kl ? { kd: kd0 } : {}) });
    t.q.push({ k: '@' + name, sq, v: vi, u: used, des: des ? 1 : 0, ...(own ? { own: 1 } : {}) }); // des / own: an enemy / own piece was destroyed by the summoning
    if (!picks) return [t];
    return picks.map(i => { const u = clone(t); u.b[i] = 0; dropMarks(u, i); if (u.gw === i) u.gw = c.deck === 'Nethervoid' && r < 3 ? sq : -1; u.lab = ['summon', name, sq, i]; return u; });
  }

  /* ---------- card effects ---------- */
  const E = {}; // E[name](s, st, v) -> states; st.sq = where the being was summoned, v = pattern variant (marks / arrows), st.u = pattern squares
  const markSq = (st, v, kind) => { const [x, y] = xy(st.sq); return v[kind].map(([dx, dy]) => at(x + dx, y + dy)).filter(j => j >= 0); };
  const opt = (s, ...lists) => [s, ...lists.flat()];
  const each = (list, f) => list.flatMap(f);
  // All subsets of `arr` with size between lo and hi.
  function subsets(arr, lo, hi) { const out = []; const rec = (i, cur) => { if (cur.length >= lo) out.push(cur.slice()); if (cur.length === hi) return; for (let j = i; j < arr.length; j++) { cur.push(arr[j]); rec(j + 1, cur); cur.pop(); } }; rec(0, []); return out; }
  const withT = (s, f) => { const t = clone(s); return f(t) === false ? [] : [t]; };

  // ---- Mekari (Alex's own school, data/mekari.json; played on #/mekari only) ----
  // While a person plays (HAND), a state may carry `clk`: the squares to click for it on the board (assets/mekari.js), and long effects
  // are cut into steps. The end positions are the same either way.
  let HAND = false;
  const clk = (t, sq, ks, label, o) => { if (HAND) t.clk = { sq, ks, label, ...o }; return t; };
  const MKN = { s: 'Move', c: 'Combat move', P: 'Push', V: 'Shove', L: 'Pull', D: 'Drag' };
// Where the Fabricator's formation stands for sign g (+1 yours, -1 the opponent's) around a square without a legendary piece.
  const fabSpots = (b, g) => { const c = CARD.Fabricator; return c ? SQS.filter(i => R(b[i]) < 3 && (!c.hasX || b[i] * g > 0) && c.vars.some(v => { const [x, y] = xy(i); return v.req.every(([dx, dy, r]) => { const j = at(x + dx, y + dy); return j >= 0 && b[j] * g >= r; }); })) : []; };
  // A heroic piece made by a card's text on square i (not legendary), which replaces what is there; `who` names the card in the turn's text.
  const extraHeroic = (t, i, who) => { if (t.b[i] < 0) kill(t, i); if (!t.b[i]) t.sup[0]--; t.b[i] = 2; note(t, 'extra', i, who); };
  // The start of a turn with a Fabricator: a heroic piece on every such square at once. It creates pieces and summons no being, so tasks don't count it (Alex). A choice only when the supply has too few pieces.
  H.fab = s => {
    const sq = fabSpots(s.b, 1).filter(i => s.b[i] !== 2), need = sq.filter(i => s.b[i] <= 0), n = Math.min(need.length, s.sup[0]);
    return subsets(need, n, n).map(l => { const t = clone(s); for (const i of sq) { if (s.b[i] <= 0 && !l.includes(i)) continue; extraHeroic(t, i, 'Fabricator'); } return n < need.length ? clk(t, l, l.map(() => 'fab')) : t; });
  };
  const NLP = (s, i) => i >= 0 && s.b[i] !== 0 && R(s.b[i]) < 3;
  // One Mekari move of own piece a in direction d: s/c = standard/combat move, P/V = push / shove, L/D = pull / drag of the piece on e (any neighbour of a: it follows into a, like a trailer), after a combat move if cmb. -> [state, {old: new}]
  function mkMove(s, a, d, m, e, cmb) {
    const b = STEP[a][d]; if (b < 0) return null;
    if (m === 's' || m === 'c') { if (!(m === 's' ? canStd : canCmb)(s, a, b)) return null; const t = clone(s); moveP(t, a, b); return [t, { [a]: b }]; }
    if (m === 'P' || m === 'V') { if (!s.b[b] || R(s.b[b]) > R(s.b[a]) + (m === 'V' ? 1 : 0)) return null; const c = STEP[b][d]; if (c < 0 || !canStd(s, b, c)) return null;
      const t = clone(s); moveP(t, b, c); moveP(t, a, b); return [t, { [a]: b, [b]: c }]; }
    if (e === b || !s.b[e] || R(s.b[e]) > R(s.b[a]) + (m === 'D' ? 1 : 0) || !(cmb ? canCmb : canStd)(s, a, b)) return null;
    const t = clone(s); moveP(t, a, b); moveP(t, e, a); return [t, { [a]: b, [e]: a }];
  }
  // The Mekari rule: a standard or combat move of your own piece may be a Push or a Pull. Every such move of piece a in direction d with
  // the kinds in ms: [state, {old: new}, kind, clicks]. few: 1 = pull only enemy pieces, 2 = only straight behind, 3 = none (see H.mk).
  const mkMoves = (s, a, d, ms, few) => {
    const b = STEP[a][d], out = [], tows = []; if (b < 0) return out;
    for (const m of ms) {
      if (m !== 'L' && m !== 'D') { const r = mkMove(s, a, d, m); if (r) out.push([...r, m]); continue; }
      const back = STEP[a][(d + 4) % 8]; for (const e of few === 3 ? [] : few === 2 ? (back < 0 ? [] : [back]) : NEI[a]) { if (few && s.b[e] > 0) continue; const r = mkMove(s, a, d, m, e, ms.includes('c')); if (r) tows.push([...r, m, e]); }
    }
    return [...out, ...tows].map(([t, mp, m, e]) => { if (HAND) { if (e != null) clk(t, [a, b, e], ['move', 'to', 'tow']); else clk(t, [a, b], ['move', 'to'], MKN[m]); } return [t, mp, m]; });
  };
  // Moves one after another. gs: the kinds allowed for each move still to do, used in any order (['cPL', 'V'] = 1 combat move and 1 Shove).
  // p: a given piece, else sel or any; x: excluded square; u: squares of pieces already used (null = may repeat); hard: only what a standard move cannot do.
  // few: with a free choice of pieces there are far too many ways to search, so the computer looks at fewer pulls: only enemy pieces, and with 3 moves or late in the effect hardly any.
  H.mk = (s, st) => {
    const out = [s], few = HAND || st.p >= 0 ? 0 : st.i ? st.gs.length > 1 || st.u ? 3 : 2 : st.gs.length > 2 ? 2 : 1, from = st.p >= 0 ? (s.b[st.p] > 0 ? [st.p] : []) : SQS.filter(i => (st.sel ? SEL[st.sel](s, i) : s.b[i] > 0) && i !== st.x && !(st.u && st.u.includes(i)));
    const gs = [...new Set(st.gs)].sort((a, b) => b.includes('s') - a.includes('s')), took = new Set(), pr = few ? relevant(s) : null;
    for (const g of gs) {
      const ms = [...g].filter(m => !took.has(m) || (m === 'L' && g.includes('c'))).join(''), std = gs[0].includes('s') && !g.includes('s'), rest = st.gs.slice(); rest.splice(rest.indexOf(g), 1); if (g.includes('s')) for (const m of g) took.add(m);
      for (const a of from) for (let d = 0; d < 8; d++) for (const [t, mp, m] of mkMoves(s, a, d, ms, few)) {
        const b = STEP[a][d], h = i => mp[i] ?? i; if ((m === 'c' || (m === 'L' && g.includes('c'))) && (std || st.hard) && canStd(s, a, b)) continue; if (st.col && !RED[b] && !GREEN[b]) continue;
        if (few && (m === 's' || m === 'c') && (s.b[b] > 0 || (pr && !rest.length && !(pr[b] > 0) && !s.b[b]))) continue; // as in H.G: a last move must land somewhere useful or destroy an enemy piece
        if (rest.length) push(t, { ...st, gs: rest, i: 1, p: st.p >= 0 ? h(st.p) : -1, x: st.x >= 0 ? h(st.x) : -1, u: st.u ? [...st.u.map(h), h(a)] : null });
        out.push(t);
      }
    }
    return out;
  };
  const mkOf = (p, gs, o) => ({ k: 'mk', p, x: -1, u: null, gs, ...o });
  E['Shifter'] = (s, st) => H.mk(s, mkOf(-1, ['sPL', 'sPL'], { x: st.sq }));
  E['Redirector'] = (s, st) => H.mk(s, mkOf(st.sq, ['sPL', 'sPL']));
  E['Actuator'] = (s, st) => { const out = [s]; for (let d = 0; d < 8; d++) { const j = STEP[st.sq][d]; if (!NLP(s, j)) continue; const e = STEP[j][d]; if (e < 0 || s.b[e]) out.push(...withT(s, t => kill(t, j))); } return out; };
  E['Transposer'] = s => { const out = [s]; for (const a of SQS) if (NLP(s, a)) for (const b of NEI[a]) if (b > a && NLP(s, b)) {
    const t = clone(s), v = t.b[a]; t.b[a] = t.b[b]; t.b[b] = v; note(t, 'swap', a, b); for (const k of ['ogw', 'gw']) t[k] = t[k] === a ? b : t[k] === b ? a : t[k];
    const ups = t.b[a] > 0 && t.b[b] > 0 ? [a, b].filter(i => t.b[i] === 1) : [];
    for (const [x, y] of HAND ? [[a, b], [b, a]] : [[a, b]]) { out.push(clk(clone(t), [x, y], ['swap', 'with'])); for (const i of ups) out.push(...withT(t, u => { upg(u, i); clk(u, [x, y, i], ['swap', 'with', 'up']); })); } } return out; };
  E['Adjuster'] = (s, st) => H.mk(s, mkOf(st.sq, ['cPL', 'V']));
  E['Leverguard'] = (s, st) => { const out = [s]; for (let d = 0; d < 8; d++) { const j = STEP[st.sq][d]; if (j < 0 || s.b[j] >= 0) continue; const e = STEP[j][d]; if (!canStd(s, j, e)) continue; const t = clone(s); if (R(t.b[j]) === 3) t.act++; moveP(t, j, e); out.push(clk(t, [j], ['away'])); } return out; };
  E['Flipper Robot'] = (s, st) => { const out = [s]; for (let d = 0; d < 8; d++) { const a = STEP[st.sq][d], b = STEP[st.sq][(d + 4) % 8]; if (a >= 0 && b >= 0 && s.b[a] && canCmb(s, a, b)) out.push(...withT(s, t => { moveP(t, a, b); clk(t, [a], ['flip']); })); } return out; };
  // Its pattern has two summoning squares: S and r. The mirrored formation swaps them, so either can be clicked, also when a legend blocks the other.
  // Two pieces but one being (Alex): for the color tasks that being stands on both squares.
  E['Duplicator'] = (s, st, v) => { const j = markSq(st, v, 'r')[0]; if (j == null || R(s.b[j]) === 3 || (s.b[j] <= 0 && s.sup[0] <= 0)) return [s]; const t = clone(s); extraHeroic(t, j, 'Duplicator'); const o = st.sq; if (RED[j] && !RED[o]) t.sm[1]++; if (GREEN[j] && !GREEN[o]) t.sm[2]++; if ((RED[j] || GREEN[j]) && !RED[o] && !GREEN[o]) t.sm[3]++; return [clk(t, [j], ['fab'])]; };
  // Any piece on one of the arrows' lines slides to the Magnetar; one that destroys it is destroyed as well (legends too).
  E['Magnetar'] = (s, st, v) => {
    const out = [];
    for (const d of v.arrows) { const y = ray(st.sq, d); y.forEach((j, n) => { if (!s.b[j]) return; const t = clone(s); let p = j; for (let k = n - 1; k >= -1; k--) { const b = k < 0 ? st.sq : y[k]; if (!canCmb(t, p, b)) break; moveP(t, p, b); p = b; } if (p === st.sq) kill(t, p); out.push(clk(t, [j], ['pull'])); }); }
    return out.length ? out : [s];
  };
  // The Mass Driver itself (any direction) or an adjacent non-legendary piece of either player (straight away from it) slides.
  E['Mass Driver'] = (s, st) => {
    const out = [s];
    for (let d = 0; d < 8; d++) for (const a of [st.sq, STEP[st.sq][d]]) {
      if (!NLP(s, a)) continue;
      const t = clone(s); let p = a;
      for (;;) { const b = STEP[p][d]; if (!canCmb(t, p, b)) break; const same = R(t.b[b]) === R(t.b[p]); moveP(t, p, b); p = b; out.push(clk(clone(t), [a, p], ['move', 'to'])); if (same) break; }
    }
    return out;
  };
  // Up to 2 standard moves, each may Drag; st.dr = where the enemy pieces it pulled stand now, one of them may be downgraded at the end.
  E['Chain Warden'] = (s, st) => H.chain(s, { p: st.sq, n: 2, dr: [] });
  H.chain = (s, st) => {
    const out = [s];
    if (st.n) for (let d = 0; d < 8; d++) for (const [t, mp, m] of mkMoves(s, st.p, d, 'sPD')) {
      const dr = st.dr.map(i => mp[i] ?? i).filter(i => t.b[i] < 0); if (m === 'D' && t.b[st.p] < 0 && !dr.includes(st.p)) dr.push(st.p);
      if (st.n > 1 || dr.some(i => t.b[i] < -1)) push(t, { k: 'chain', p: STEP[st.p][d], n: st.n - 1, dr });
      out.push(t);
    }
    for (const i of st.dr) if (s.b[i] < -1) out.push(...withT(s, t => { if (!downg(t, i)) return false; clk(t, [i], ['down']); }));
    return out;
  };
  E['Conveyor Belt'] = (s, st, v) => { const [x, y] = xy(st.sq), o = v.r; const same = o[0][0] === o[1][0], line = SQS.filter(i => same ? xy(i)[0] === x + o[0][0] : xy(i)[1] === y + o[0][1]); if (!line.some(i => s.b[i])) return [s];
    return [line, line.slice().reverse()].map(L => { const t = clone(s); if (HAND) { const d = STEP[L[0]].indexOf(L[1]); note(t, 'dir', d); clk(t, [L[L.length - 1]], ['dir'], null, { dir: d, ray: L.slice(5) }); } for (let k = L.length - 1; k >= 0; k--) { if (!t.b[L[k]]) continue; let p = k; while (p < L.length - 1 && canCmb(t, L[p], L[p + 1])) { moveP(t, L[p], L[p + 1]); p++; } } return t; }); };
  E['Iron Marshal'] = s => H.mk(s, mkOf(-1, ['sVL', 'sVL', 'sVL'], { u: [] }));
  E['Fabricator'] = s => { s.fab = 1; return [s]; };
  // The Reactor Knight's shockwave from square c: every adjacent non-legendary piece (squares still to do in st.left, null = not set off yet) does a
  // standard move straight away from c, or is destroyed. Your own pieces may Push or Pull with it (Alex), so the order can matter: by hand any order,
  // the computer takes the opponent's pieces first and pulls only those.
  H.blast = (s, st) => {
    const start = !st.left, left = st.left || NEI[st.c].filter(i => NLP(s, i)), out = []; if (!left.length) return [s];
    // [state, {old: new}] for the piece on j; plain = its simplest move only
    const step = (t, j, plain) => {
      const d = STEP[st.c].indexOf(j), l = t.b[j] > 0 ? mkMoves(t, j, d, plain ? 'sP' : 'sPL', HAND ? 0 : 1) : []; if (l.length) return l;
      const u = clone(t), e = STEP[j][d]; if (canStd(u, j, e)) moveP(u, j, e); else kill(u, j); return [[clk(u, [j], ['wave']), {}]];
    };
    if (HAND) {
      if (start || left.length > 1) out.push(clk(left.reduce((t, j) => step(t, j, true)[0][0], s), [], [], start ? 'Move them all' : 'Move the rest'));
    } else left.sort((a, b) => (s.b[a] > 0) - (s.b[b] > 0));
    for (const j of HAND ? left : left.slice(0, 1)) for (const [t, mp] of step(s, j)) { const rest = left.filter(i => i !== j).map(i => mp[i] ?? i); out.push(rest.length ? push(t, { ...st, left: rest }) : t); }
    return out;
  };
  E['Reactor Knight'] = (s, st) => {
    const out = [clk(push(clone(s), { k: 'blast', c: st.sq }), [], [], 'Stay here')];
    for (let d = 0; d < 8; d++) for (const [t] of mkMoves(s, st.sq, d, 'cPL')) out.push(push(t, { k: 'blast', c: STEP[st.sq][d] }));
    return out;
  };
  // 1 standard move, and an action if it was a Push or a Pull (then a second piece moved).
  E['Dynamo'] = (s, st) => { const out = [s]; for (let d = 0; d < 8; d++) for (const [t, mp] of mkMoves(s, st.sq, d, 'sPL')) { if (Object.keys(mp).length > 1) t.act++; out.push(t); } return out; };
  E['Assembly Master'] = s => { const q = s.sup[0] > 0 ? empties(s, i => NEI[i].filter(j => s.b[j] > 0).length >= 2) : []; if (!q.length) return [s]; const out = []; for (const i of q) { const t = clone(s); place(t, i, 1, 1); out.push(clk(t, [i], ['place1'])); for (const j of NEI[i]) if (t.b[j] === 1) out.push(...withT(t, u => { upg(u, j); clk(u, [i, j], ['place1', 'up']); })); } return out; };
  // Up to 3 combat moves in one direction, each may be a Shove.
  H.ram = (s, st) => {
    const out = [s];
    for (let d = 0; d < 8; d++) if (st.d < 0 || d === st.d) for (const [t] of mkMoves(s, st.p, d, 'cVL')) { if (st.n > 1) push(t, { k: 'ram', p: STEP[st.p][d], d, n: st.n - 1 }); out.push(t); }
    return out;
  };
  E['Ram Unit'] = (s, st) => H.ram(s, { p: st.sq, d: -1, n: 3 });


  // Imperial
  E['Swordmaster'] = (s, st) => opt(s, each(DIAG[st.sq].filter(j => s.b[j] === -1), j => withT(s, t => { kill(t, j); if (t.b[st.sq] > 0) upg(t, st.sq); })));
  E['Messenger'] = s => { const out = [s]; for (const a of myPieces(s, r => r < 3)) for (let d = 0; d < 8; d++) { const t = clone(s); let p = a; for (;;) { const b = STEP[p][d]; if (!canStd(t, p, b)) break; moveP(t, p, b); p = b; out.push(clone(t)); } } return out; };
  E['Herald'] = s => H.G(s, { k: 'G', n: 2, m: 'e', p: -1 });
  E['Bomb'] = (s, st) => { s.bomb = st.sq; return [s]; };
  E['Chronicler'] = (s, st) => { const c = myPieces(s, (r, i) => r === 1 && i !== st.sq); if (!c.length) return [s]; return each(c, i => { const t = clone(s); upg(t, i); return [t, ...NEI[i].filter(b => canStd(t, i, b)).map(b => { const u = clone(t); moveP(u, i, b); return u; })]; }); };
  E['Assassin'] = (s, st, v) => { const p = markSq(st, v, 'p')[0]; if (p == null) return [s]; if (s.b[p]) return withT(s, t => kill(t, p)); return opt(s, s.b[st.sq] > 0 ? withT(s, t => moveP(t, st.sq, p)) : []); };
  E['Time Mage'] = (s, st, v) => { s.act++; const p = markSq(st, v, 'p')[0]; if (p != null && s.b[p] < 0) kill(s, p); return [s]; };
  E['Summoner'] = (s, st, v) => { const y = markSq(st, v, 'y').filter(j => !s.b[j]); return subsets(y, 0, 2).map(set => { const t = clone(s); for (const j of set) place(t, j, 1, 1); return t; }); };
  E['Hypnotist'] = s => H.hyp(s, { r: 0, n: 0, mv: [] });
  H.hyp = (s, st) => {
    const out = [s];
    for (const a of enPieces(s, r => (st.r ? r === st.r : r < 3))) {
      if (st.mv.includes(a)) continue; const r = R(s.b[a]);
      for (const b of NEI[a]) if (canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); const n = st.n + 1; if (n < (r === 1 ? 3 : 2)) push(t, { k: 'hyp', r, n, mv: [...st.mv.filter(x => x !== b), b] }); out.push(t); }
    }
    return out;
  };
  E['Cannon'] = (s, st, v) => opt(s, v.arrows.map(d => { const t = clone(s); note(t, 'dir', d); for (const j of ray(st.sq, d)) if (R(t.b[j]) === 1) kill(t, j); return t; }));
  E['Champion'] = (s, st) => opt(s, each(NEI[st.sq].filter(j => s.b[j] < 0), j => withT(s, t => { const L = t.b[j] === -3; kill(t, j); if (L) { kill(t, st.sq); t.act++; } })));
  E['Infantry Captain'] = (s, st) => H.G(s, { k: 'G', n: 2, m: 'c', p: -1, x: st.sq });
  E['Cavalry Captain'] = (s, st) => opt(s, myPieces(s, (r, i) => i !== st.sq).map(p => push(clone(s), { k: 'cav', p, c: 1, m: 2 })));
  H.cav = (s, st) => { const out = [s]; const a = st.p; if (s.b[a] <= 0) return out; for (const b of NEI[a]) { if (st.c && canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.m) push(t, { ...st, p: b, c: 0 }); out.push(t); } if (st.m && canStd(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.c || st.m > 1) push(t, { ...st, p: b, m: st.m - 1 }); out.push(t); } } return out; };
  E['Gryphon Rider'] = (s, st) => { const out = [s]; if (s.b[st.sq] <= 0) return out; for (const j of SQS) if (canCmb(s, st.sq, j)) { const t = clone(s); moveP(t, st.sq, j); out.push(t); for (const e of NEI[j]) if (!t.b[e]) { const u = clone(t); if (downg(u, j) && place(u, e, 1, 1)) out.push(u); } } return out; };
  E['Knight'] = (s, st) => H.G(s, { k: 'G', n: 3, m: 'k', p: st.sq });
  E['High Priestess'] = (s, st) => { const pos = [[s, st.sq], ...NEI[st.sq].filter(b => canStd(s, st.sq, b)).map(b => { const t = clone(s); moveP(t, st.sq, b); return [t, b]; })]; return each(pos, ([t, p]) => [t, ...NEI[p].filter(j => R(t.b[j]) === 1).map(j => { const u = clone(t); upg(u, j); return u; })]); };
  E['Master of Intrigue'] = (s, st) => H.moi(s, { m: st.sq, u: st.u.filter(j => R(s.b[j]) < 3), n: 3 });
  H.moi = (s, st) => {
    const out = [s]; const nx = (t, m, u) => { if (st.n > 1) push(t, { k: 'moi', m, u, n: st.n - 1 }); out.push(t); };
    if (st.m >= 0 && s.b[st.m] > 0) for (const b of NEI[st.m]) if (canStd(s, st.m, b)) { const t = clone(s); moveP(t, st.m, b); nx(t, b, st.u.filter(j => j !== b)); }
    for (const a of st.u) if (s.b[a] > 0 && s.b[a] < 3) for (const b of NEI[a]) if (canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); nx(t, b === st.m ? -1 : st.m, st.u.filter(j => j !== b).map(j => j === a ? b : j)); }
    return out;
  };
  E['Gun Tower'] = (s, st, v) => opt(s, v.arrows.map(d => { const t = clone(s); note(t, 'dir', d); let k = 0; for (const j of ray(st.sq, d)) { if (!t.b[j]) continue; if (R(t.b[j]) === 3) break; kill(t, j); if (++k === 2) break; } return t; }));

  // Highland
  E['Wild Eagle'] = E['Eagle Lord'] = (s, st) => opt(s, leaps(s, st.sq, 'c'));
  E['Dire Wolf'] = E['Wolf Rider'] = (s, st) => H.G(s, { k: 'G', n: 2, m: 'c', p: st.sq });
  E['Clan Axeman'] = (s, st) => opt(s, each(ORTH[st.sq].filter(j => s.b[j] && R(s.b[j]) < 3), j => withT(s, t => kill(t, j))));
  E['Ritual Keeper'] = (s, st) => { if (GREEN[st.sq]) return H.upgOwnC(s); if (RED[st.sq]) return [s, push(clone(s), { k: 'G', n: 1, m: 'c', p: -1 })]; return [s]; };
  E['Clan Healer'] = s => { const e = empties(s, i => NEI[i].some(j => GREEN[j])); return subsets(e, 0, 2).map(set => { const t = clone(s); for (const j of set) place(t, j, 1, 1); return t; }); };
  E['War Drummer'] = (s, st) => [s, push(clone(s), { k: 'G', n: 1, m: 'c', p: -1, x: st.sq }), push(clone(s), { k: 'G', n: 2, m: 's', p: -1, x: st.sq })];
  E['Warlord'] = (s, st) => H.wl(s, { w: st.sq, n: 3, u: 0 });
  H.wl = (s, st) => {
    const out = [s];
    for (const a of myPieces(s)) { if (st.n === 1 && !st.u && a !== st.w) continue;
      for (const b of NEI[a]) if (canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); const w = a === st.w ? b : b === st.w ? -1 : st.w; if (st.n > 1) push(t, { k: 'wl', w, n: st.n - 1, u: st.u || (a === st.w ? 1 : 0) }); out.push(t); } }
    return out;
  };
  E['Blood Shaman'] = s => { const c = allPieces(s, r => r < 3); if (!c.length) return [s]; return c.map(j => { const t = clone(s); kill(t, j); if (RED[j]) for (const n of NEI[j]) if (R(t.b[n]) === 1) kill(t, n); return t; }); };
  E['War Summoner'] = s => { s.act++; s.en++; return [s]; };
  E['Hill Giant'] = (s, st) => { for (const j of ORTH[st.sq]) if (s.b[j] && R(s.b[j]) < 3) kill(s, j); return [s]; };
  E['Ritual Master'] = (s, st) => {
    if (GREEN[st.sq]) { s.act += 2; return [s]; }
    if (!RED[st.sq]) return [s];
    const hs = [-1, ...allPieces(s, r => r === 2)], cs = [-1, ...allPieces(s, r => r === 1)], out = [];
    for (const h of hs) for (const c of cs) { const t = clone(s); if (h >= 0) kill(t, h); if (c >= 0) kill(t, c); out.push(t); }
    return out;
  };
  E['Legend Slayer'] = (s, st) => { const d = DIAG[st.sq]; return [...subsets(d.filter(j => s.b[j] && R(s.b[j]) < 3), 0, 2), ...d.filter(j => R(s.b[j]) === 3).map(j => [j])].map(set => { const t = clone(s); for (const j of set) kill(t, j); return t; }); };
  E['Mountain Troll'] = (s, st) => { let n = 0; for (const j of NEI[st.sq]) if (s.b[j] === -1) { kill(s, j); n++; } if (n >= 2) s.act++; return [s]; };
  E['Hungry Bear'] = (s, st) => H.bear(s, { p: st.sq, n: 2 });
  H.bear = (s, st) => { const out = [s]; for (const b of NEI[st.p]) if (canStd(s, st.p, b)) { const t = clone(s); const e = !t.b[b]; moveP(t, st.p, b); if (!e && st.n > 1) push(t, { k: 'bear', p: b, n: st.n - 1 }); out.push(t); } return out; };
  E['Werewolf'] = (s, st) => (RED[st.sq] || GREEN[st.sq]) && st.sq !== CENTER ? H.G(s, { k: 'G', n: 3, m: 'c', p: st.sq }) : H.G(s, { k: 'G', n: 1, m: 's', p: st.sq });
  E['Clan Guardian'] = (s, st) => opt(s, st.u.filter(j => s.b[j] === 1).map(j => { const t = clone(s); upg(t, j); return t; }));

  // Sylvan
  E['Sapling'] = (s, st) => { upg(s, st.sq); return [s]; };
  E['Kiskin Farseeders'] = s => opt(s, empties(s, i => NEI[i].some(j => s.b[j] > 0)).map(i => { const t = clone(s); place(t, i, 1, 1); return t; }));
  E['Charging Buck'] = (s, st) => H.buck(s, { p: st.sq, n: 2 });
  H.buck = (s, st) => { const out = [s]; if (s.b[st.p] <= 0) return out; for (const b of SQS) if (dist(st.p, b) === 2 && canCmb(s, st.p, b)) { const t = clone(s); moveP(t, st.p, b); if (st.n > 1) push(t, { k: 'buck', p: b, n: st.n - 1 }); out.push(t); } return out; };
  E['Forest Wardens'] = s => {
    const c = counts(s), cs = c.oc > c.mc ? enPieces(s, r => r === 1) : [], hs = c.ou > c.mu ? enPieces(s, r => r === 2) : [];
    const out = []; for (const a of cs.length ? cs : [-1]) for (const b of hs.length ? hs : [-1]) { const t = clone(s); if (a >= 0) kill(t, a); if (b >= 0) kill(t, b); out.push(t); } return out;
  };
  E['Naiad'] = (s, st) => H.naiad(s, { c: NEI[st.sq].filter(j => s.b[j] > 0), n: 2 });
  H.naiad = (s, st) => { const out = [s]; for (const a of st.c) if (s.b[a] > 0) for (const b of NEI[a]) if (canStd(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.n > 1) push(t, { k: 'naiad', c: st.c.filter(j => j !== a && j !== b), n: st.n - 1 }); out.push(t); } return out; };
  // Card draws only matter for the end-of-game check (drawing the last card of your deck).
  E['Kiskin Spirit'] = s => [s, withT(s, t => { t.xd++; })[0]];
  E['Forest Mystic'] = s => { s.xd++; return [s]; };
  E['Dryad'] = (s, st) => opt(s, NEI[st.sq].filter(j => s.b[j] < 0 && s.b[j] > -3).map(j => withT(s, t => convert(t, j, 1, 1))).flat());
  E['Centaur Spearman'] = (s, st) => opt(s, each([0, 1, 2, 3, 4, 5, 6, 7], d => { const b = STEP[st.sq][d]; if (!canCmb(s, st.sq, b)) return []; const t = clone(s); moveP(t, st.sq, b); const n = ray(b, d).find(j => t.b[j]); if (n != null && R(t.b[n]) < 3) kill(t, n); return [t]; }));
  E['Centaur Chieftain'] = (s, st) => opt(s, each([0, 1, 2, 3, 4, 5, 6, 7], d => { const b = STEP[st.sq][d]; if (!canCmb(s, st.sq, b)) return []; const t = clone(s); moveP(t, st.sq, b); return [push(t, { k: 'chief', d, x: b, n: 3 })]; }));
  H.chief = (s, st) => { const out = [s]; for (const a of myPieces(s, (r, i) => i !== st.x)) { const b = STEP[a][st.d]; if (canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.n > 1) push(t, { ...st, x: b === st.x ? -1 : st.x, n: st.n - 1 }); out.push(t); } } return out; };
  E['Unicorn'] = (s, st) => [s, withT(s, t => { t.act++; })[0], ...H.G(clone(s), { k: 'G', n: 1, m: 'c', p: st.sq }).slice(1)];
  E['Sylvan Queen'] = (s, st) => opt(s, DIAG[st.sq].filter(j => s.b[j] < 0 && s.b[j] > -3).flatMap(j => withT(s, t => convert(t, j, 1, R(t.b[j])))));
  E['Sylvan Princess'] = (s, st) => opt(s, DIAG[st.sq].filter(j => s.b[j] === -1).flatMap(j => withT(s, t => convert(t, j, 1, 1))));
  E['Woodland Druid'] = s => { const a = myPieces(s, r => r === 1), b = enPieces(s, r => r === 1), out = []; for (const i of a.length ? a : [-1]) for (const j of b.length ? b : [-1]) { const t = clone(s); if (i >= 0) upg(t, i); if (j >= 0) upg(t, j); out.push(t); } return out; };
  E['Forest Ancient'] = (s, st) => {
    const e = empties(s, i => dist(i, st.sq) <= 2), n = Math.min(2, s.sup[2], e.length);
    return subsets(e, n, n).map(set => { const t = clone(s); for (const j of set) place(t, j, -1, 1); return push(t, { k: 'ancient', sq: st.sq }); });
  };
  H.ancient = (s, st) => { const c = enPieces(s, (r, i) => r === 1 && dist(i, st.sq) <= 3), n = Math.min(2, c.length); return subsets(c, n, n).map(set => { const t = clone(s); for (const j of set) kill(t, j); return t; }); };
  E['Kiskin Leafsplitter'] = (s, st) => H.leaf(s, { sq: st.sq, n: 2 });
  H.leaf = (s, st) => opt(s, [1, 3, 5, 7].map(d => { const j = ray(st.sq, d).find(i => s.b[i]); if (j == null) return null; const t = clone(s); kill(t, j); if (st.n > 1) push(t, { k: 'leaf', sq: st.sq, n: st.n - 1 }); return t; }).filter(Boolean));
  E['Kiskin Boughrunner'] = (s, st) => H.bough(s, { p: st.sq, n: 3 });
  H.bough = (s, st) => { const out = [s]; if (s.b[st.p] <= 0) return out; for (const b of NEI[st.p]) if (canCmb(s, st.p, b)) { const t = clone(s); moveP(t, st.p, b); if (!NEI[b].some(j => t.b[j] > 0)) continue; if (st.n > 1) push(t, { k: 'bough', p: b, n: st.n - 1 }); out.push(t); } return out; };
  E['Tree Shepherd'] = s => { const c = myPieces(s); if (!c.length) return [s]; return each(c, i => { const r = s.b[i]; if (r === 1) return withT(s, t => upg(t, i)); return [s, ...NEI[i].filter(b => (r === 2 ? canCmb : canStd)(s, i, b)).map(b => { const t = clone(s); moveP(t, i, b); return t; })]; }); };

  // Everfrost (frozen effects are F[name])
  const F = {};
  E['Crystal Grower'] = s => { const c = enPieces(s, r => r === 1); if (!c.length) return [s]; return c.map(j => withT(s, t => upg(t, j))[0]); };
  F['Crystal Grower'] = s => H.upgOwnC(s);
  E['Crystal Mirror'] = (s, st, v) => {
    const [x, y] = xy(st.sq), pairs = v.y.map(([dx, dy], k) => [at(x + dx, y + dy), at(x + v.ym[k][0], y + v.ym[k][1])]).filter(([a, b]) => a >= 0 && b >= 0 && s.b[a] && !s.b[b]);
    const hs = pairs.filter(([a]) => R(s.b[a]) === 2).map(p => [p]), cs = subsets(pairs.filter(([a]) => R(s.b[a]) === 1), 1, 2);
    return opt(s, [...hs, ...cs].map(set => { const t = clone(s); for (const [a, b] of set) place(t, b, 1, R(s.b[a])); return t; }));
  };
  E['Deathbringer'] = (s, st) => opt(s, NEI[st.sq].filter(j => {
    const r = R(s.b[j]); if (!r) return false; const others = NEI[j].filter(n => n !== st.sq && s.b[n] > 0).length;
    return r === 1 || (r === 2 && others >= 1) || (r === 3 && others >= 3);
  }).map(j => withT(s, t => kill(t, j, false, 2, true))[0]));
  // Downgrading it takes an action from the opponent's next turn (s.al; valued in bestMove's full()).
  E['Everfrost Sentinel'] = (s, st) => st.des ? [s, withT(s, t => { t.al = (t.al || 0) + 1; return downg(t, st.sq); })].flat() : [s];
  E['Frost Imp'] = (s, st) => opt(s, each(NEI[st.sq].filter(j => R(s.b[j]) === 1), a => [0, 1, 2, 3, 4, 5, 6, 7].map(d => { const t = clone(s); let p = a, moved = false; for (let b = STEP[p][d]; b >= 0 && !t.b[b]; b = STEP[p][d]) { moveP(t, p, b); p = b; moved = true; } return moved ? t : null; }).filter(Boolean)));
  E['Frostweave Illusionist'] = (s, st) => { if (s.b[st.sq] > 0) convert(s, st.sq, -1, 1); return [s]; };
  F['Frostweave Illusionist'] = s => { const c = enPieces(s, r => r === 1); if (!c.length) return [s]; return opt(s, c.flatMap(j => withT(s, t => convert(t, j, 1, 1)))); };
  E['Frostweave Summoner'] = s => [s];
  F['Frostweave Summoner'] = s => { s.en++; return [s]; };
  E['Frozen Chest'] = s => opt(s, [...new Set(s.disc.filter(c => CARD[c] && CARD[c].frozen))].map(c => { const t = clone(s); const d = t.disc.slice(); d.splice(d.indexOf(c), 1); t.disc = d; return push(t, { k: 'frz', c }); }));
  E['Glacier Giant'] = (s, st, v) => {
    const out = [s];
    for (const d of v.arrows) { const t = clone(s); let p = st.sq; for (;;) { const b = STEP[p][d]; if (b >= 0 && R(t.b[b]) === 3 && p !== st.sq) { const u = clone(t); kill(u, b); kill(u, p); out.push(u); } if (!canCmb(t, p, b)) break; moveP(t, p, b); p = b; out.push(clone(t)); } }
    return out;
  };
  E['Ice Princess'] = (s, st) => H.G(s, { k: 'G', n: 1, m: 'c', sel: 'C', p: -1, x: st.sq });
  F['Ice Princess'] = s => H.G(s, { k: 'G', n: 1, m: 's', sel: 'C', p: -1 });
  E['Ice Queen'] = (s, st) => H.G(s, { k: 'G', n: 1, m: 'c', sel: 'H', p: -1, x: st.sq });
  F['Ice Queen'] = s => H.G(s, { k: 'G', n: 1, m: 's', sel: 'H', p: -1 });
  E['Ice Wyvern'] = (s, st) => opt(s, SQS.filter(b => canCmb(s, st.sq, b)).map(b => { const t = clone(s); if (t.b[b]) { kill(t, b); kill(t, st.sq); } else moveP(t, st.sq, b); return t; }));
  F['Ice Wyvern'] = s => opt(s, empties(s, i => NEI[i].some(j => s.b[j] === 2)).map(i => { const t = clone(s); place(t, i, 1, 1); return t; }));
  E['Polar Bear'] = (s, st) => H.polar(s, { p: st.sq, n: 0 });
  H.polar = (s, st) => { const out = [s]; for (const b of NEI[st.p]) { const ok = st.n === 0 ? canCmb(s, st.p, b) : st.n === 1 ? canStd(s, st.p, b) : b >= 0 && !s.b[b]; if (!ok) continue; const t = clone(s); const hit = !!t.b[b]; moveP(t, st.p, b); if (hit && st.n < 2) push(t, { k: 'polar', p: b, n: st.n + 1 }); out.push(t); } return out; };
  E['Royal Reindeer'] = (s, st) => { const out = [withT(s, t => { if (!st.des && !st.own) upg(t, st.sq); })[0]]; for (const b of SQS) if (dist(st.sq, b) === 2 && canCmb(s, st.sq, b)) { const t = clone(s); const hit = !!t.b[b]; moveP(t, st.sq, b); if (!hit && !st.des && !st.own) upg(t, b); out.push(t); } return out; };
  E['Snow Fox'] = (s, st) => H.G(s, { k: 'G', n: 2, m: 's', p: st.sq });
  E['Snow Monster'] = (s, st) => { const c = enPieces(s, (r, i) => r === 1 && dist(i, st.sq) <= 2 && NEI[i].some(j => s.b[j] > 0)); for (const j of c) kill(s, j); return [s]; };
  E['War Sled'] = (s, st, v) => H.sled(s, { p: st.sq, n: 3, d: -1, a: v.arrows });
  H.sled = (s, st) => { const out = [s]; const ds = st.d < 0 ? st.a : [(st.d + 7) % 8, st.d, (st.d + 1) % 8]; for (const d of ds) { const b = STEP[st.p][d]; if (!canCmb(s, st.p, b)) continue; const t = clone(s); moveP(t, st.p, b); if (st.n > 1) push(t, { k: 'sled', p: b, n: st.n - 1, d, a: [] }); out.push(t); } return out; };
  E['Winter Whisperer'] = s => [s];
  F['Winter Whisperer'] = s => { const out = []; for (const c of [-1, ...myPieces(s, r => r === 1)]) for (const f of s.flare >= 0 ? [0, 1] : [0]) { const t = clone(s); if (c >= 0) kill(t, c); if (f) dropFlare(t); if (c >= 0 && f) t.act++; out.push(t); } return out; };

  // Nethervoid (the Gateway is s.gw: one of your common/heroic pieces, −1 = none)
  E['Acolyte of Destruction'] = s => { const c = allPieces(s, r => r === 1); if (!c.length) return [s]; return each(c, j => { const t = clone(s); kill(t, j); if (t.gw >= 0 && RED[t.gw]) return [t, ...NEI[j].filter(n => R(t.b[n]) === 2).map(n => withT(t, u => kill(u, n))[0])]; return [t]; }); };
  E['Acolyte of Growth'] = s => { const e = empties(s); if (!e.length || s.sup[0] <= 0) return [s]; return each(e, i => { const t = clone(s); place(t, i, 1, 1); if (t.gw >= 0 && GREEN[t.gw]) { const h = NEI[i].filter(j => !t.b[j]); if (h.length && t.sup[0] > 0) return h.map(j => withT(t, u => place(u, j, 1, 2))[0]); } return [t]; }); };
  E['Demon of Envy'] = s => H.envy(s, {});
  H.envy = s => { if (s.gw < 0) return [s]; const c = counts(s); const e = NEI[s.gw].filter(j => !s.b[j]); if (!e.length || c.on <= c.mn || s.sup[0] <= 0) return [s]; return e.map(j => { const t = clone(s); place(t, j, 1, 1); return push(t, { k: 'envy' }); }); };
  E['Demon of Gluttony'] = (s, st) => H.glut(s, { p: st.sq, n: 0 });
  H.glut = (s, st) => { const out = [s]; for (const b of NEI[st.p]) if (canCmb(s, st.p, b)) { const t = clone(s); const hit = !!t.b[b]; moveP(t, st.p, b); if (hit) { if (st.n === 0) { upg(t, b); push(t, { k: 'glut', p: b, n: 1 }); } else if (t.b[b] > 0 && R(t.b[b]) < 3) t.gw = b; } out.push(t); } return out; };
  E['Demon of Greed'] = s => { const c = myPieces(s, (r, i) => r === 1 && i !== s.gw), h = myPieces(s, (r, i) => r === 2 && i !== s.gw), out = []; for (const a of c.length ? c : [-1]) for (const b of h.length ? h : [-1]) { const t = clone(s); if (a >= 0) { kill(t, a); t.act++; } if (b >= 0) { kill(t, b); t.act++; } out.push(t); } return out; };
  E['Demon of Lust'] = s => H.lust(s, { n: 2, mv: [] });
  H.lust = (s, st) => { const out = [s]; if (s.gw < 0) return out; for (const a of allPieces(s)) { if (a === s.gw || st.mv.includes(a)) continue; for (const b of NEI[a]) if (b !== s.gw && canCmb(s, a, b) && dist(b, s.gw) < dist(a, s.gw)) { const t = clone(s); moveP(t, a, b); if (st.n > 1) push(t, { k: 'lust', n: st.n - 1, mv: [...st.mv.filter(x => x !== b), b] }); out.push(t); } } return out; };
  E['Demon of Pride'] = (s, st) => { upg(s, st.sq); if (s.b[st.sq] > 0 && s.b[st.sq] < 3) s.gw = st.sq; return H.G(s, { k: 'G', n: 1, m: 'c', p: st.sq }); };
  E['Demon of Sloth'] = s => { if (s.act > 0) s.act--; else if (s.gw >= 0) kill(s, s.gw); return [s]; };
  E['Demon of Wrath'] = s => {
    if (s.gw < 0) return [s];
    const wrath = (t, g) => { for (const j of NEI[g]) if (t.b[j] === -1) kill(t, j); return t; };
    if (NEI[s.gw].some(j => s.b[j] === -1)) return [wrath(s, s.gw)];
    return [s, ...NEI[s.gw].filter(b => canStd(s, s.gw, b)).map(b => { const t = clone(s); const g = s.gw; moveP(t, g, b); return wrath(t, b); })];
  };
  E['Flame Imp'] = s => s.gw < 0 ? [s] : opt(s, NEI[s.gw].filter(j => R(s.b[j]) === 1).map(j => withT(s, t => kill(t, j))[0]));
  E['Gate Keeper'] = s => opt(s, myPieces(s, r => r === 1).map(i => withT(s, t => { upg(t, i); t.gw = i; })[0]), s.sup[0] > 0 ? empties(s).map(i => withT(s, t => { place(t, i, 1, 1); t.gw = i; })[0]) : []);
  E['Gate Master'] = (s, st) => {
    if (s.gw >= 0) { const g = s.gw; upg(s, g); if (R(s.b[g]) === 3) { s.gw = -1; s.sm[4]++; } }
    const c = myPieces(s, r => r < 3); if (!c.length) return [s];
    return c.map(i => withT(s, t => { t.gw = i; })[0]);
  };
  // Unless he destroys a legendary piece, his card goes to the bottom of your deck (s.hh = 1), before the end-of-turn draw.
  E['Hell Hound'] = (s, st) => opt(withT(s, t => { t.hh = 1; })[0], NEI[st.sq].filter(j => s.b[j]).map(j => withT(s, t => { if (R(s.b[j]) !== 3) t.hh = 1; kill(t, j); })[0]));
  // Cards in your deck when you draw at the end of the turn (a deck that is out of cards takes no card back).
  const deckNow = (deck, s) => deck == null ? null : deck > 0 ? deck + (s.hh || 0) : 0;
  E['Hell Rider'] = (s, st) => H.G(s, { k: 'G', n: s.gw === st.sq ? 1 : 3, m: 'c', p: st.sq });
  E['Possessed Summoner'] = s => {
    const e = s.sup[2] > 0 ? empties(s, i => NEI[i].some(j => s.b[j] < 0)) : [];
    const base = e.length ? e.map(i => withT(s, t => place(t, i, -1, 1))[0]) : [s];
    return each(base, t => { t.poss = 1; return t.flare >= 0 ? [t, withT(t, u => { dropFlare(u); u.act++; })[0]] : [t]; });
  };
  E['Power Seeker'] = (s, st) => { if (s.gw === st.sq) return H.G(s, { k: 'G', n: 1, m: 's', p: st.sq }); return H.seek(s, { p: st.sq }); };
  H.seek = (s, st) => { const out = [s]; if (s.gw < 0 || s.b[st.p] <= 0) return out; for (const b of NEI[st.p]) if (canCmb(s, st.p, b) && dist(b, s.gw) < dist(st.p, s.gw)) { const t = clone(s); moveP(t, st.p, b); if (t.gw >= 0) push(t, { k: 'seek', p: b }); out.push(t); } return out; };
  E['Shadow Imp'] = (s, st) => opt(s, each([0, 1, 2, 3, 4, 5, 6, 7], d => { const b = STEP[st.sq][d]; if (!canCmb(s, st.sq, b)) return []; const t = clone(s); moveP(t, st.sq, b); const out = [t]; if (t.gw >= 0 && t.gw !== b) { const g = t.gw, c = STEP[g][d]; if (canCmb(t, g, c)) { const u = clone(t); moveP(u, g, c); out.push(u); } } return out; }));
  E['Vortex Master'] = s => { const a = [s]; if (s.gw >= 0) for (const b of NEI[s.gw]) if (canCmb(s, s.gw, b)) { const t = clone(s); moveP(t, s.gw, b); a.push(t); } return each(a, t => [t, ...(t.gw >= 0 ? NEI[t.gw].filter(i => t.b[i] > 0).flatMap(i => H.G(clone(t), { k: 'G', n: 1, m: 'c', p: i }).slice(1)) : [])]); };

  // Etherweave (warp effects are W[name])
  const W = {};
  const WARPS = ['Antimatter Spirit', 'Eternal Emperor', 'Gate of Oblivion', 'Greater Shadow Twin', 'Lesser Shadow Twin', 'Merchant of Time', 'Paradox Worm', 'Polarity Queen', 'Translocationist', 'Void Summoner', 'Ziggurat Sentinel']; // s.wm: which of them were played as a warp this turn (one bit each)
  W['Antimatter Spirit'] = s => {
    const out = [];
    if (s.sup[0] > 0 && s.sup[2] > 0) for (const e of empties(s, i => !RED[i] && !GREEN[i])) for (let d = 0; d < 8; d++) {
      const t = clone(s); place(t, e, 1, 1); const b = STEP[e][d]; if (!canCmb(t, e, b)) continue; moveP(t, e, b);
      place(t, e, -1, 1); const c = STEP[e][(d + 4) % 8]; if (!canCmb(t, e, c)) continue; moveP(t, e, c); out.push(t);
    }
    return out.length ? out : [s];
  };
  E['Antimatter Spirit'] = s => [s];
  E['Dark Sphere'] = (s, st) => H.sphere(s, { k: 'sphere', sq: st.sq, n: 3, m: 0, o: 0, mv: [] });
  H.sphere = (s, st) => { const out = [s]; for (const a of allPieces(s, (r, i) => r < 3 && i !== st.sq)) { if (st.mv.includes(a)) continue; const me = s.b[a] > 0; if ((me ? st.m : st.o) >= 2) continue; for (const b of NEI[a]) if (canCmb(s, a, b) && dist(b, st.sq) === 2) { const t = clone(s); moveP(t, a, b); if (st.n > 1) push(t, { ...st, n: st.n - 1, m: st.m + (me ? 1 : 0), o: st.o + (me ? 0 : 1), mv: [...st.mv.filter(x => x !== b), b] }); out.push(t); } } return out; };
  E['Doppelganger'] = s => (s.pend && W[s.pend] && s.pend !== 'Merchant of Time') ? (s.wp++, W[s.pend](s, {})) : [s];
  W['Eternal Emperor'] = s => {
    const out = [];
    s.ee = 1;
    if (s.sup[0] > 0) for (const i of empties(s)) { const t = clone(s); place(t, i, 1, 1); out.push(t); }
    for (const a of myPieces(s)) for (const b of NEI[a]) if ((s.b[a] === 1 ? canCmb : canStd)(s, a, b)) { const t = clone(s); moveP(t, a, b); out.push(t); }
    return out.length ? out : [s];
  };
  E['Eternal Emperor'] = s => s.ee ? [s] : [s, ...W['Eternal Emperor'](clone(s), {})];
  W['Gate of Oblivion'] = s => { s.mult++; return [s]; };
  E['Gate of Oblivion'] = (s, st, v) => { const p = markSq(st, v, 'p')[0]; if (p != null && s.b[p]) kill(s, p); return opt(s, markSq(st, v, 'r').filter(j => s.b[j] && R(s.b[j]) < 3).map(j => withT(s, t => kill(t, j))[0])); };
  W['Greater Shadow Twin'] = W['Lesser Shadow Twin'] = s => H.upgOwnC(s);
  E['Greater Shadow Twin'] = s => s.disc.includes('Lesser Shadow Twin') ? opt(s, allPieces(s, (r, i) => r === 2 && NEI[i].filter(j => s.b[j] > 0).length >= 2).map(j => withT(s, t => kill(t, j))[0])) : [s];
  E['Lesser Shadow Twin'] = s => { if (!s.disc.includes('Greater Shadow Twin')) return [s]; const out = [s]; for (const p of myPieces(s)) for (const set of subsets(NEI[p].filter(j => R(s.b[j]) === 1), 1, 2)) { const t = clone(s); for (const j of set) kill(t, j); out.push(t); } return out; };
  E['Iris of Eternity'] = (s, st) => opt(s, NEI[st.sq].filter(j => R(s.b[j]) === 3).map(j => withT(s, t => kill(t, j))[0]), withT(s, t => { if (!upg(t, st.sq)) return false; if (t.b[st.sq] === 3) { t.sm[4]++; t.hand = t.hand.filter(c => !CARD[c].legend); } }));
  W['Merchant of Time'] = s => { const c = allPieces(s, (r, i) => !RED[i] && !GREEN[i]); if (!c.length) return [s]; return c.map(i => { const t = clone(s); t.mot = t.b[i]; if (t.gw === i) t.gw = -1; dropMarks(t, i); t.b[i] = 0; note(t, 'take', i); return t; }); };
  E['Merchant of Time'] = s => { if (!s.mot) return [s]; const r = R(s.mot), out = []; for (const b of SQS) if (!RED[b] && !GREEN[b] && R(s.b[b]) < r) { const t = clone(s); if (t.b[b]) kill(t, b); t.b[b] = t.mot; t.mot = 0; note(t, 'place', b, t.b[b]); out.push(t); } return out.length ? out : [s]; };
  W['Paradox Worm'] = s => { const c = enPieces(s, r => r === 1); const base = c.length ? c.map(j => withT(s, t => upg(t, j))[0]) : [s]; return each(base, t => t.pend && t.pend !== 'Merchant of Time' ? [t, withT(t, u => { u.disc = addDisc(u.disc, u.pend); u.pend = null; })[0]] : [t]); };
  E['Paradox Worm'] = s => { const out = [s]; for (const a of myPieces(s, r => r < 3)) for (const b of enPieces(s, r => r === R(s.b[a]))) { const t = clone(s); const v = t.b[a]; t.b[a] = t.b[b]; t.b[b] = v; if (t.gw === a) t.gw = b; swapMarks(t, a, b); note(t, 'swap', a, b); out.push(t); } return out; };
  W['Polarity Queen'] = s => { const e = s.sup[0] > 0 ? empties(s, i => NEI[i].some(j => s.b[j] < 0)) : []; return e.length ? e.map(i => withT(s, t => place(t, i, 1, 1))[0]) : [s]; };
  E['Polarity Queen'] = (s, st) => {
    const out = [], ps = myPieces(s, (r, i) => r < 3 && i !== st.sq);
    for (const a of ps) for (const b of ps) if (a !== b) for (let d = 0; d < 8; d++) { const t = clone(s); const a2 = STEP[a][d]; if (a2 === b || !canCmb(t, a, a2)) continue; /* two different pieces: one that lands on the other destroys it */ moveP(t, a, a2); if (t.b[b] <= 0) continue; const b2 = STEP[b][(d + 4) % 8]; if (!canCmb(t, b, b2)) continue; moveP(t, b, b2); out.push(t); }
    return out.length ? out : [s];
  };
  // Reality Patch: destroy up to 1 enemy heroic piece, may discard the pending being, may discard one card of any type from hand.
  E['Reality Patch'] = s => each(each([-1, ...enPieces(s, r => r === 2)], j => { const t = clone(s); if (j >= 0) kill(t, j); return t.pend && t.pend !== 'Merchant of Time' ? [t, withT(t, u => { u.disc = addDisc(u.disc, u.pend); u.pend = null; })[0]] : [t]; }),
    t => [t, ...[...new Set(t.hand)].map(c => withT(t, u => { const h = u.hand.slice(); h.splice(h.indexOf(c), 1); u.hand = h; u.disc = addDisc(u.disc, c); })[0]), ...(t.flare >= 0 ? [withT(t, u => { dropFlare(u); })[0]] : [])]);
  E['Singularity'] = s => { const e = empties(s, i => !RED[i] && !GREEN[i]); if (!e.length) return [s]; return each(e, i => { const c = NEI[i].filter(j => R(s.b[j]) === 1); if (!c.length) return [s]; return c.map(l => { const t = clone(s); for (const j of c) if (j !== l) kill(t, j); moveP(t, l, i); return t; }); }); };
  E['Time Traveler'] = (s, st) => opt(s, NEI[st.sq].filter(j => R(s.b[j]) === 1).map(j => withT(s, t => kill(t, j))[0]));
  W['Translocationist'] = s => { s.act++; return [s]; };
  E['Translocationist'] = s => {
    const out = [s]; const hs = myPieces(s, r => r === 2), cs = myPieces(s, r => r === 1);
    const swap = (t, a, b) => { const v = t.b[a]; t.b[a] = t.b[b]; t.b[b] = v; if (t.gw === a) t.gw = b; else if (t.gw === b) t.gw = a; swapMarks(t, a, b); note(t, 'swap', a, b); };
    for (const h of hs) for (const c of cs) { const t = clone(s); swap(t, h, c); out.push(t); for (const h2 of hs) for (const c2 of cs) if (h2 !== h && c2 !== c && h2 > h) { const u = clone(t); swap(u, h2, c2); out.push(u); } }
    return out;
  };
  W['Void Summoner'] = s => H.G(s, { k: 'G', n: 1, m: 's', sel: 'NL', p: -1 });
  E['Void Summoner'] = s => { s.vd = 2; return [s]; };
  E['Warpmaster'] = (s, st) => { const out = H.G(s, { k: 'G', n: 1, m: 's', p: st.sq }); if (s.pend && !(s.pend === 'Merchant of Time' && s.mot)) out.push(withT(s, t => { t.hand = [...t.hand, t.pend].sort(); t.pend = null; })[0]); return out; };
  W['Ziggurat Sentinel'] = s => [s, ...myPieces(s, r => r < 3).flatMap(p => [push(clone(s), { k: 'G', n: 1, m: 'c', p }), push(clone(s), { k: 'G', n: 2, m: 's', p })])];
  E['Ziggurat Sentinel'] = (s, st, v) => [...H.zig(clone(s), { n: 3, p: st.sq, d: v.arrows[0] }), ...[...new Set(s.disc)].filter(c => W[c] && c !== 'Merchant of Time').flatMap(c => W[c](withT(s, t => { t.wp++; })[0], {}))];

  // Legends
  E['Fire Dragon'] = (s, st, v) => v.arrows.map(d => { const t = clone(s); note(t, 'dir', d); for (const dd of [(d + 7) % 8, d, (d + 1) % 8]) for (const j of ray(st.sq, dd).slice(0, 2)) if (t.b[j] && R(t.b[j]) < 3) kill(t, j); return t; });
  E['Hell Bull'] = (s, st) => { const out = [s]; for (let d = 0; d < 8; d++) { const t = clone(s); let p = st.sq; for (;;) { const b = STEP[p][d]; if (!canCmb(t, p, b)) break; const L = R(t.b[b]) === 3; moveP(t, p, b); p = b; out.push(clone(t)); if (L) break; } } return out; };
  E['Angel of Death'] = (s, st) => opt(s, allPieces(s, (r, i) => i !== st.sq).flatMap(j => withT(s, t => { if (!upg(t, j)) return false; moveP(t, st.sq, j); })));
  E['The Eldest Tree'] = (s, st) => { const c = NEI[st.sq].filter(j => (s.b[j] < 0 && s.b[j] > -3) || s.b[j] === 1 || !s.b[j]); return subsets(c, 0, 3).map(set => { const t = clone(s); for (const j of set) { if (t.b[j] < 0) kill(t, j); else if (t.b[j] === 1) upg(t, j); else place(t, j, 1, 1); } return t; }); };
  E['Bone Catapult'] = (s, st, v) => opt(s, each(v.arrows, d => ray(st.sq, d).filter(j => s.b[j]).map(j => { const t = clone(s); kill(t, j); for (const n of NEI[j]) if (R(t.b[n]) === 1) kill(t, n); return t; })));
  E['Fire Elemental'] = (s, st) => [withT(s, t => { for (const j of NEI[st.sq]) if (t.b[j] < 0 && t.b[j] > -3) kill(t, j); })[0], withT(s, t => { for (const j of SQS) if (t.b[j] === -1 && dist(j, st.sq) <= 2) kill(t, j); })[0]];
  E['Leviathan'] = s => {
    const groups = (f, max) => { const out = new Map(); const grow = set => { const k = set.slice().sort((a, b) => a - b).join(','); if (out.has(k)) return; out.set(k, set.slice()); if (set.length === max) return; for (const i of set) for (const j of NEI[i]) if (!set.includes(j) && f(j)) grow([...set, j]); }; for (const i of SQS) if (f(i)) grow([i]); return [...out.values()]; };
    const res = [...groups(i => R(s.b[i]) >= 2, 3).map(g => withT(s, t => { for (const j of g) downg(t, j); })[0]), ...groups(i => R(s.b[i]) === 1, 4).map(g => withT(s, t => { for (const j of g) kill(t, j); })[0])];
    return res.length ? res : [s];
  };
  E['Two-Headed Dragon'] = (s, st) => opt(s, st.u.flatMap(j => withT(s, t => upg(t, j)).flatMap(t => [t, ...NEI[j].filter(n => R(t.b[n]) === 2).map(n => withT(t, u => kill(u, n))[0])])));
  E['Earth Elemental'] = (s, st) => {
    const nearR = i => RED[i] || NEI[i].some(j => RED[j]), nearG = i => GREEN[i] || NEI[i].some(j => GREEN[j]);
    const a = allPieces(s, (r, i) => r < 3 && nearR(i)); const s1 = a.length ? a.map(j => withT(s, t => kill(t, j))[0]) : [s];
    const s2 = each(s1, t => { const c = allPieces(t, (r, i) => r === 1 && nearG(i)); return c.length ? c.map(j => withT(t, u => upg(u, j))[0]) : [t]; });
    if (s.mek) return s2.map(t => t.b[st.sq] > 0 ? push(t, mkOf(st.sq, ['cPL'], { col: 1 })) : t); // the Mekari rule
    return each(s2, t => [t, ...(t.b[st.sq] > 0 ? NEI[st.sq].filter(b => (RED[b] || GREEN[b]) && canCmb(t, st.sq, b)).map(b => withT(t, u => moveP(u, st.sq, b))[0]) : [])]);
  };
  E['Time Elemental'] = s => [s]; // the extra turn comes after this one
  E['Storm Elemental'] = (s, st) => {
    const out = [s];
    for (const r of [1, 2, 3]) { if (s.sup[r === 3 ? 1 : 0] <= 0) continue; for (const e of empties(s, i => dist(i, st.sq) <= 3)) for (let d = 0; d < 8; d++) { const t = clone(s); place(t, e, 1, r); let p = e; for (let k = 0; k < (r === 3 ? 1 : r === 2 ? 3 : 5); k++) { const b = STEP[p][d]; if (!canCmb(t, p, b)) break; moveP(t, p, b); p = b; const u = clone(t); kill(u, p); out.push(u); } } }
    return out;
  };
  E['Titan'] = (s, st) => { for (const j of ORTH[st.sq]) kill(s, j, true); for (const j of DIAG[st.sq]) if (R(s.b[j]) < 3) kill(s, j, true); return [s]; };

  // Ziggurat Sentinel's normal effect: up to 3 combat moves in its marked direction.
  H.zig = (s, st) => { const out = [s]; const a = st.p; if (a < 0 || s.b[a] <= 0) return out; const b = STEP[a][st.d]; if (canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.n > 1) push(t, { k: 'zig', n: st.n - 1, p: b, d: st.d }); out.push(t); } return out; };

  /* ---------- turn-level choices ---------- */
  function fireBomb(t) {
    if (t.bomb < 0) return; const i = t.bomb; t.bomb = -1;
    if (t.b[i] > 0) kill(t, i); for (const j of NEI[i]) if (R(t.b[j]) === 1) kill(t, j);
  }
  function successors(s, goal) {
    if (s.q.length) {
      const st = s.q[s.q.length - 1], t = pop(s);
      if (st.k[0] === '@') { const name = st.k.slice(1), c = CARD[name]; const f = E[name]; return f ? f(t, st, c.vars[st.v]) : [t]; }
      if (st.k[0] === '~') return W[st.k.slice(1)](t, st);
      if (st.k[0] === '*') return F[st.k.slice(1)](t, st);
      return H[st.k](t, st);
    }
    const out = [];
    // Flare: not an action; criteria checked when it is invoked; upper effect first.
    if (s.flare >= 0) for (const f of s.fx ? [s.flare, ...s.fx] : [s.flare]) {
      const [up, low, nh, nt] = FLARES[f], c = counts(s), u = c.ou - c.mu >= nh, l = c.on - c.mn >= nt;
      if (u || l) { const t = clone(s); t.lab = ['flare', f, u ? 1 : 0, l ? 1 : 0]; dropFlare(t, f); t.fp++; if (l) t.q.push(...low.slice().reverse()); if (u) t.q.push(...up.slice().reverse()); out.push(t); }
    }
    // Thaw the frozen effect in play.
    if (s.frozen && F[s.frozen]) { const t = clone(s); t.lab = ['thaw', s.frozen]; t.th++; t.disc = addDisc(t.disc, t.frozen); t.q.push({ k: '*' + t.frozen }); t.frozen = null; out.push(t); }
    // Play a warp effect from hand (not on your first turn, not while you have a pending being).
    if (!s.first && !s.pend) for (const c of new Set(s.hand)) if (W[c]) { const t = clone(s); t.lab = ['warp', c]; t.wp++; t.wm |= 1 << WARPS.indexOf(c); const h = t.hand.slice(); h.splice(h.indexOf(c), 1); t.hand = h; t.pend = c; if (c === 'Eternal Emperor') t.ee = 1; t.q.push({ k: '~' + c }); out.push(t); }
    if (s.act > 0) {
      const base = clone(s); fireBomb(base); base.bd = 0;
      // Summon a being (hand or pending being).
      for (const name of new Set([...s.hand, ...(s.pend ? [s.pend] : [])])) {
        if (!CARD[name]) continue;
        for (const [sq, vi, used] of placements(base, name)) for (const t of summon(base, name, sq, vi, used, goal)) { if (t.hit && goal.pure) return [t]; out.push(t); }
      }
      // Place a common piece.
      if (base.sup[0] > 0) for (const i of placeSquares(base)) { const t = clone(base); t.act--; place(t, i, 1, 1); t.lab = ['place', i]; out.push(t); }
      // None left in the supply: the action begins by picking up one of your common or heroic pieces (full rules). Only where `pu` is set (Puzzle Mode): it is far too many states for the searches.
      else if (s.pu) for (const i of placeSquares(base)) for (const j of spareSqs(base, 1, i, [])) { const t = clone(base); t.act--; t.b[j] = 0; dropMarks(t, j); if (t.gw === j) t.gw = -1; t.b[i] = 1; t.lab = ['place', i, j]; out.push(t); }
      // Discard action: matters for cards that use the discard pile, and for ending the game by drawing your last card
      // (one card fewer in hand = one more card drawn at the end of the turn; cards returned to the deck cancel out).
      if (!s.du && (DISC_ANY || NEEDS_DISC(s))) for (const c of new Set(s.hand)) if (!CARD[c].legend) { const t = clone(base); t.act--; t.du = 1; t.lab = ['discard', c]; const h = t.hand.slice(); h.splice(h.indexOf(c), 1); t.hand = h; t.disc = addDisc(t.disc, c); out.push(t); }
    }
    return out;
  }
  // By hand the Bomb goes off right after its summoning, as on the card, when an action is left. bd = 1: that action still has to be taken
  // (the search lets it go off with the next action, which ends in the same position).
  function blow(s) { if (s.bomb < 0 || s.act <= 0 || s.q.length) return null; REC = true; try { const t = clone(s); t.ops = []; t.lab = null; fireBomb(t); t.bd = 1; return t; } finally { REC = false; } }
  let DISC_ANY = false;
  const NEEDS_DISC = s => [...s.hand, s.pend, s.frozen].some(c => c === 'Ziggurat Sentinel' || c === 'Frozen Chest' || /Shadow Twin/.test(c || ''));

  const N2 = []; for (let i = 0; i < 81; i++) N2.push(ON[i] ? SQS.filter(j => j !== i && dist(i, j) <= 2) : []);
  const MK = new Int32Array(81), QU = new Int16Array(81); let STAMP = 0;

  const DIAG1 = SQS.filter(i => { const [x, y] = xy(i); return x === y; }), DIAG2 = SQS.filter(i => { const [x, y] = xy(i); return x + y === 10; });
  const PLUS = [[5, 4], [4, 5], [5, 5], [6, 5], [5, 6]].map(([x, y]) => at(x, y)), CROSS = [[4, 4], [6, 4], [5, 5], [4, 6], [6, 6]].map(([x, y]) => at(x, y));
  const LINES = [4, 5, 6].flatMap(k => [SQS.filter(i => xy(i)[0] === k), SQS.filter(i => xy(i)[1] === k)]);
  const SIDES = [[SQS.filter(i => xy(i)[1] === 1), SQS.filter(i => xy(i)[1] === 9)], [SQS.filter(i => xy(i)[0] === 1), SQS.filter(i => xy(i)[0] === 9)]];
  // Corners: the cut diagonal edges of the board (3 squares each).
  const CORN = [[[1, 3], [2, 2], [3, 1]], [[7, 1], [8, 2], [9, 3]], [[9, 7], [8, 8], [7, 9]], [[3, 9], [2, 8], [1, 7]]].map(c => c.map(([x, y]) => at(x, y)));
  const CORNERS = [[CORN[0], CORN[2]], [CORN[1], CORN[3]]];
  function chain(s, A, B) { const seen = new Uint8Array(81), st = A.filter(i => s.b[i] > 0); for (const i of st) seen[i] = 1; while (st.length) { const i = st.pop(); if (B.includes(i)) return true; for (const j of NEI[i]) if (!seen[j] && s.b[j] > 0) { seen[j] = 1; st.push(j); } } return false; }
  const TASKS = {
    'Destruction': s => s.d[0] + s.d[1] + s.d[2] >= 3,
    'Devastation': s => s.d[0] + s.d[1] + s.d[2] >= 4,
    'Heroic Destruction': s => s.d[0] + s.d[1] + s.d[2] >= 3 && s.d[1] + s.d[2] >= 1,
    'Heroic Devastation': s => s.d[0] + s.d[1] + s.d[2] >= 4 && s.d[1] + s.d[2] >= 2,
    'End of Legends': s => s.d[2] >= 1 || s.d[1] >= 2,
    'Red Conquest': s => { const p = SQS.filter(i => RED[i] && s.b[i] > 0); return p.length >= 3 && p.filter(i => s.b[i] > 1).length >= 2; },
    'Green Conquest': s => { const p = SQS.filter(i => GREEN[i] && s.b[i] > 0); return p.length >= 3 && p.filter(i => s.b[i] > 1).length >= 2; },
    'Color Conquest': s => { const p = SQS.filter(i => (RED[i] || GREEN[i]) && s.b[i] > 0); return p.length >= 5 && p.filter(i => s.b[i] > 1).length >= 3; },
    'Red Legends': s => { const p = SQS.filter(i => RED[i] && s.b[i] > 1); return p.length >= 2 && p.some(i => s.b[i] === 3); },
    'Green Legends': s => { const p = SQS.filter(i => GREEN[i] && s.b[i] > 1); return p.length >= 2 && p.some(i => s.b[i] === 3); },
    'Rainbow Dominance': s => { const n = (f, g) => SQS.filter(i => f[i] && g(s.b[i])).length; return n(RED, v => v > 1) > n(RED, v => v < -1) && n(GREEN, v => v > 1) > n(GREEN, v => v < -1); },
    'Red Summoning': s => s.sm[0] >= 2 && s.sm[1] >= 1,
    'Green Summoning': s => s.sm[0] >= 2 && s.sm[2] >= 1,
    'Colored Summoning': s => s.sm[3] >= 2,
    'Legendary Summoning': s => s.sm[0] >= 2 && s.sm[4] >= 1,
    'Central Dominance': s => { const p = SQS.filter(i => CENTRAL[i] && s.b[i] > 0); return p.length >= 5 && p.filter(i => s.b[i] > 1).length >= 2; },
    'Center Cross': s => PLUS.every(i => s.b[i] > 0) || CROSS.every(i => s.b[i] > 0),
    'Line Dominance': s => LINES.some(l => l.filter(i => s.b[i] > 0).length - l.filter(i => s.b[i] < 0).length >= 6),
    'Diagonals': s => [DIAG1, DIAG2].every(d => d.filter(i => s.b[i] > 0).length >= 4 && d.some(i => s.b[i] > 1)),
    'Side Chain': s => SIDES.some(([a, b]) => chain(s, a, b)),
    'Corner Chain': s => CORNERS.some(([a, b]) => chain(s, a, b)),
    'Imprisonment': s => SQS.some(i => s.b[i] < 0 && NEI[i].filter(j => s.b[j] > 0).length >= 6),
    'Envelopment': s => SQS.some(i => s.b[i] < 0 && NEI[i].filter(j => s.b[j] > 0).length >= 7),
    // An enemy piece within 2 squares of another enemy piece that cannot get next to any other enemy piece in 3 moves through empty squares.
    'Isolation': s => {
      const b = s.b; for (const a of SQS) { if (b[a] >= 0) continue; let near = false; for (const q of N2[a]) if (b[q] < 0) { near = true; break; } if (!near) continue;
        let ok = true; STAMP++; MK[a] = STAMP; let n = 1, from = 0; QU[0] = a;
        for (let k = 0; k <= 3 && ok; k++) { const to = n; for (let f = from; f < to && ok; f++) for (const j of NEI[QU[f]]) { if (b[j] < 0) { if (j !== a) { ok = false; break; } } else if (!b[j] && k < 3 && MK[j] !== STAMP) { MK[j] = STAMP; QU[n++] = j; } } from = to; }
        if (ok) return true; } return false; },
  };

  // Rough progress toward each task (higher = closer): the search tries the most promising choices first.
  const cnt = (s, f) => { let n = 0; for (const i of SQS) if (f(i, s.b[i])) n++; return n; };
  const PROGRESS = {
    'Destruction': s => s.d[0] + s.d[1] + s.d[2], 'Devastation': s => s.d[0] + s.d[1] + s.d[2],
    'Heroic Destruction': s => s.d[0] + 2 * (s.d[1] + s.d[2]), 'Heroic Devastation': s => s.d[0] + 2 * (s.d[1] + s.d[2]),
    'End of Legends': s => s.d[1] + 2 * s.d[2],
    'Red Conquest': s => Math.min(3, cnt(s, (i, v) => RED[i] && v > 0)) + Math.min(2, cnt(s, (i, v) => RED[i] && v > 1)),
    'Green Conquest': s => Math.min(3, cnt(s, (i, v) => GREEN[i] && v > 0)) + Math.min(2, cnt(s, (i, v) => GREEN[i] && v > 1)),
    'Color Conquest': s => Math.min(5, cnt(s, (i, v) => (RED[i] || GREEN[i]) && v > 0)) + Math.min(3, cnt(s, (i, v) => (RED[i] || GREEN[i]) && v > 1)),
    'Red Legends': s => Math.min(2, cnt(s, (i, v) => RED[i] && v > 1)) + Math.min(1, cnt(s, (i, v) => RED[i] && v > 2)),
    'Green Legends': s => Math.min(2, cnt(s, (i, v) => GREEN[i] && v > 1)) + Math.min(1, cnt(s, (i, v) => GREEN[i] && v > 2)),
    'Rainbow Dominance': s => cnt(s, (i, v) => (RED[i] || GREEN[i]) && v > 1) - cnt(s, (i, v) => (RED[i] || GREEN[i]) && v < -1),
    'Red Summoning': s => s.sm[0] + s.sm[1], 'Green Summoning': s => s.sm[0] + s.sm[2], 'Colored Summoning': s => s.sm[3] * 2 + s.sm[0], 'Legendary Summoning': s => s.sm[0] + s.sm[4],
    'Central Dominance': s => Math.min(5, cnt(s, (i, v) => CENTRAL[i] && v > 0)) + Math.min(2, cnt(s, (i, v) => CENTRAL[i] && v > 1)),
    'Center Cross': s => Math.max(PLUS.filter(i => s.b[i] > 0).length, CROSS.filter(i => s.b[i] > 0).length),
    'Line Dominance': s => Math.max(...LINES.map(l => l.filter(i => s.b[i] > 0).length - l.filter(i => s.b[i] < 0).length)),
    'Diagonals': s => Math.min(...[DIAG1, DIAG2].map(d => Math.min(4, d.filter(i => s.b[i] > 0).length) + (d.some(i => s.b[i] > 1) ? 1 : 0))),
    'Imprisonment': s => Math.max(0, ...SQS.filter(i => s.b[i] < 0).map(i => NEI[i].filter(j => s.b[j] > 0).length)),
    'Envelopment': s => Math.max(0, ...SQS.filter(i => s.b[i] < 0).map(i => NEI[i].filter(j => s.b[j] > 0).length)),
  };

  // Squares that would complete, or nearly complete, the pattern of a card you can summon (more weight = fewer pieces missing).
  // First pass of the search: placements only on squares that help a pattern or the task (the second pass drops this).
  let REL = null;
  // Worked out at the start of each action (turn-level position) and reused inside the effects that follow.
  const computeRel = s => {
    const pr = prioMap(s, REL.only, Math.min(4, s.act + 2));
    for (const i of SQS) if (!pr[i] && (REL.sq[i] || (REL.adjEnemy && NEI[i].some(j => s.b[j] < 0)))) pr[i] = 0.5;
    return pr;
  };
  const relevant = s => { if (!REL) return null; if (!s.pr) s.pr = computeRel(s); return s.pr; };
  // Empty squares to try for a placement: all of them, or (first pass) the useful ones, most useful first.
  const placeSquares = s => { const pr = relevant(s); const e = empties(s, i => !pr || pr[i] > 0); if (pr) e.sort((a, b) => pr[b] - pr[a]); return e; };
  // Every on-board placement of each card's pattern, as flat arrays: summon square, then the squares and ranks it needs.
  function tableOf(c) {
    if (c.tab) return c.tab;
    const sqs = [], reqs = [], needs = [];
    for (const v of c.vars) for (const sq of SQS) {
      const [x, y] = xy(sq), js = [], ns = []; let ok = true;
      for (const [dx, dy, need] of v.req) { const j = at(x + dx, y + dy); if (j < 0) { ok = false; break; } js.push(j); ns.push(need); }
      if (ok) { sqs.push(sq); reqs.push(Int8Array.from(js)); needs.push(Int8Array.from(ns)); }
    }
    return (c.tab = { sqs, reqs, needs });
  }
  const MISS = new Int16Array(16), WEIGHT = [0, 8, 3, 1, 0.3, 0.1, 0.1, 0.1];
  function prioMap(s, only, maxMiss = 2) {
    const pr = new Float32Array(81), b = s.b;
    const names = only ? [only] : [...s.hand, ...(s.pend ? [s.pend] : [])];
    for (const name of names) {
      const c = CARD[name]; if (!c || c.special) continue;
      const { sqs, reqs, needs } = tableOf(c), rank = c.rank;
      for (let e = 0; e < sqs.length; e++) {
        const sq = sqs[e], o = b[sq]; if ((o < 0 ? -o : o) > rank) continue;
        let m = 0;
        if (c.hasX && !(o >= c.xNeed)) { if (o) continue; MISS[m++] = sq; }
        const js = reqs[e], ns = needs[e]; let bad = false;
        for (let k = 0; k < js.length; k++) {
          const v = b[js[k]], need = ns[k];
          if (v >= need) continue;
          if (v >= 0) { if (m >= maxMiss) { bad = true; break; } MISS[m++] = js[k]; } else { bad = true; break; }
        }
        if (bad || !m) continue;
        const w = WEIGHT[m]; for (let k = 0; k < m; k++) pr[MISS[k]] += w;
      }
    }
    return pr;
  }

  /* ---------- search ---------- */
  class Seen { // open-addressing set of 64-bit hashes of state keys
    constructor(bits) { this.n = 1 << bits; this.m = this.n - 1; this.a = new Uint32Array(this.n * 2); this.size = 0; }
    add([h1, h2]) {
      let i = h1 & this.m; for (;;) { const a = this.a[2 * i]; if (!a) { this.a[2 * i] = h1; this.a[2 * i + 1] = h2; this.size++; return true; } if (a === h1 && this.a[2 * i + 1] === h2) return false; i = (i + 1) & this.m; } }
  }
  function initState(pos) {
    const b = newBoard();
    for (const [k, v] of Object.entries(pos.board || {})) { const [x, y] = k.split(',').map(Number); const i = at(x, y); if (i >= 0) b[i] = v; }
    const s = { b, act: pos.actions ?? 2, hand: (pos.hand || []).filter(c => CARD[c]).sort(), pend: pos.pending && CARD[pos.pending] ? pos.pending : null, frozen: pos.frozen && CARD[pos.frozen] ? pos.frozen : null,
      flare: pos.flare != null && pos.flare >= 0 ? pos.flare : -1, disc: [], gw: -1, sup: [0, 0, 0, 0], d: [0, 0, 0], sm: [0, 0, 0, 0, 0], en: 0, poss: 0, vd: 0, mult: 1, du: 0, bomb: -1, ee: 0, first: pos.first ? 1 : 0, mot: pos.mot && pos.pending === 'Merchant of Time' ? pos.mot : 0, q: [], hit: 0, xd: 0, pr: null, mek: pos.mek ? 1 : 0, fab: pos.fab ? 1 : 0, ofab: pos.ofab ? 1 : 0, ogw: pos.ogw ?? -1, fx: pos.flares && pos.flares.length ? pos.flares.slice() : null, fp: 0, kn: 0, th: 0, wp: 0, wm: 0, pu: 0, mz: pos.runner ?? -1, mx: pos.exit ?? -1 }; // kn = pieces destroyed on either side, th = frozen effects thawed, wp = warp effects done (copies too): goals of puzzles
    for (const c of pos.discard || []) s.disc = addDisc(s.disc, c);
    // Mid-turn start: what was already done this turn (enemy pieces destroyed, beings summoned, discard action used).
    if (pos.start && s.fab && fabSpots(b, 1).some(i => b[i] !== 2)) s.q.push({ k: 'fab' }); // the start of the turn
    if (pos.al) s.al = pos.al; if (pos.hh) s.hh = 1; if (pos.xd) s.xd = pos.xd; if (pos.done) { if (pos.done.al) s.al = pos.done.al; if (pos.done.xd && !pos.xd) s.xd = pos.done.xd; if (pos.done.d) s.d = pos.done.d.slice(0, 3); if (pos.done.sm) s.sm = pos.done.sm.slice(0, 5); if (pos.done.du) s.du = 1; }
    if (pos.gateway) { const [x, y] = pos.gateway.split(',').map(Number); const i = at(x, y); if (i >= 0 && b[i] > 0 && b[i] < 3) s.gw = i; }
    const c = { m: [0, 0], o: [0, 0] }; for (const i of SQS) { const v = b[i]; if (v) (v > 0 ? c.m : c.o)[R(v) === 3 ? 1 : 0]++; }
    const sp = pos.supply || {};
    s.sup = [sp.myNL ?? Math.max(0, 17 - c.m[0]), sp.myL ?? Math.max(0, 3 - c.m[1]), sp.opNL ?? Math.max(0, 17 - c.o[0]), sp.opL ?? Math.max(0, 3 - c.o[1])];
    return s;
  }
  // goal: any of { task, summon (+ sq), killLeg (the summoned being, or any being / any legend without summon, destroys an enemy legendary piece by being summoned on it or with its effect), legend: true, endgame: true, lead: true, points: X }, all required together. Returns { ok: true | false | null (search limit reached), nodes }.
  // The winning line, for the checker to show (only when asked): every state on the path with what started it.
  function traceOf(trail, goal, end) {
    return { task: end.task, end, steps: trail.map(t => ({ lab: t.lab || null, b: Array.from(t.b), act: t.act, hand: t.hand.slice(), pend: t.pend, frozen: t.frozen, flare: t.flare, mv: t.mv || null, eff: t.q.filter(x => x.k[0] === '@' || x.k[0] === '~' || x.k[0] === '*').map(x => x.k) })) };
  }
  // Scores, end of the game and who is ahead if the turn ended in a given state (used by solve and by the puzzles).
  function judge(pos, goal) {
    // End of the game (High Form): at the end of this turn either player has 9+ points (tasks + legendary pieces − 2 for a
    // pending being), or you draw the last card of your deck. The task you claim this turn counts toward your points.
    const VAL = {}; for (const t of TASK_LIST) VAL[t.name] = t.value;
    const offer = (pos.offer || []).filter(t => TASKS[t]);
    // End-of-turn scores: [yours (incl. the best task you could claim now, or the goal task), opponent's].
    const scores = s => {
      let mineL = 0, oppL = 0; for (const i of SQS) { if (s.b[i] === 3) mineL++; else if (s.b[i] === -3) oppL++; }
      const claim = goal.task ? VAL[goal.task] : Math.max(0, ...offer.filter(t => TASKS[t](s)).map(t => VAL[t] || 0));
      return [(pos.myPoints || 0) + claim + mineL - (s.pend ? 2 : 0), (pos.oppPoints || 0) + oppL - (pos.oppPending ? 2 : 0)];
    };
    const endgame = s => {
      const [me, op] = scores(s); if (me >= 9 || op >= 9) return true;
      if (pos.deck != null && pos.deck > 0) { const kept = s.hand.filter(c => !CARD[c].legend).length + (s.pend ? 1 : 0); if (Math.max(0, 3 - kept) + s.xd >= deckNow(pos.deck, s)) return true; }
      return false;
    };
    // Summary of the end of the turn on the winning line (for "Show how").
    const endInfo = s => {
      let mineL = 0, oppL = 0; for (const i of SQS) { if (s.b[i] === 3) mineL++; else if (s.b[i] === -3) oppL++; }
      const ok = offer.filter(t => TASKS[t](s)).sort((a, b) => (VAL[b] || 0) - (VAL[a] || 0));
      const task = goal.task || ok[0] || null, [me, op] = scores(s), c = counts(s);
      const kept = s.hand.filter(x => !CARD[x].legend).length + (s.pend ? 1 : 0), draws = Math.max(0, 3 - kept) + s.xd;
      return { task, claim: task ? VAL[task] || 0 : 0, myTasks: pos.myPoints || 0, oppTasks: pos.oppPoints || 0, mineL, oppL, myPend: s.pend || null, oppPend: !!pos.oppPending,
        me, op, lastTurn: !!pos.lastTurn, win: ahead(s), deck: deckNow(pos.deck, s), hh: s.hh || 0, draws, deckOut: pos.deck != null && pos.deck > 0 && draws >= deckNow(pos.deck, s), ends: endgame(s),
        met: TASK_LIST.filter(t => TASKS[t.name] && TASKS[t.name](s)).map(t => t.name), offerMet: ok, counts: c, act: s.act, hand: s.hand.slice(), frozen: s.frozen, flare: s.flare, sup: s.sup.slice(), d: s.d.slice(), sm: s.sm.slice(), xd: s.xd };
    };
    // On the last turn of the game "take the lead" means winning: a points tie goes to more upgraded pieces on the board, then to more
    // pieces on the board (all 16 tied games in the data follow this; 6 were tied on upgraded pieces). A full tie is not counted as a win.
    const ahead = s => { const [me, op] = scores(s); if (me !== op) return me > op; if (!pos.lastTurn) return false; const c = counts(s); return c.mu !== c.ou ? c.mu > c.ou : c.mn > c.on; };
    return { scores, endgame, endInfo, ahead };
  }
  function solve(pos, goal, opts = {}) {
    // "Destroy an enemy legend" with no being named: try each being in hand (or pending) in turn, legends first.
    if (goal.killLeg && !goal.summon) {
      const t0 = Date.now(), cands = [...new Set([...(pos.hand || []), ...(pos.pending ? [pos.pending] : [])])].filter(c => CARD[c] && (!goal.legend || CARD[c].legend))
        .sort((a, b) => CARD[b].rank - CARD[a].rank);
      let nodes = 0, unsure = false;
      for (const c of cands) {
        const g = { ...goal, summon: c }; if (CARD[c].legend) delete g.legend; // a legend that kills meets "summon a legend" too
        const r = solve(pos, g, { ...opts, progress: opts.progress && (n => opts.progress(nodes + n)) }); nodes += r.nodes;
        if (r.ok) return { ...r, nodes, ms: Date.now() - t0 };
        if (r.ok === null) unsure = true;
      }
      return { ok: unsure ? null : false, nodes, ms: Date.now() - t0 };
    }
    const limit = opts.limit || 2e6, t0 = Date.now(), deadline = opts.deadline || 0; let seen, nodes0 = 0, passLimit = 0, timedOut = false;
    if (goal.sq != null && typeof goal.sq === 'string') { const [x, y] = goal.sq.split(',').map(Number); goal = { ...goal, sq: at(x, y) }; }
    const taskOk = goal.task ? TASKS[goal.task] : null; if (goal.task && !taskOk) throw new Error('Unknown task ' + goal.task);
    if (goal.summon && !CARD[goal.summon]) throw new Error('Unknown card ' + goal.summon);
    if (goal.points != null) goal = { ...goal, points: Number(goal.points) };
    goal = { ...goal, pure: !!goal.summon && !goal.task && !goal.legend && !goal.endgame && !goal.lead && goal.points == null };
    DISC_ANY = !!(goal.endgame && pos.deck != null && pos.deck > 0);
    const s0 = initState(pos);
    const { scores, endgame, endInfo, ahead } = judge(pos, goal);
    const scoreOk = s => { if (!goal.lead && goal.points == null) return true; const [me] = scores(s); return (!goal.lead || ahead(s)) && (goal.points == null || me >= goal.points); };
    const done = s => (!taskOk || taskOk(s)) && ((!goal.summon && !goal.killLeg) || s.hit) && (!goal.legend || s.sm[4] > 0) && (!goal.endgame || endgame(s)) && scoreOk(s);
    let nodes = 0, trail = null; const LIMIT = {};
    const tprog = goal.task && PROGRESS[goal.task];
    const scoring = goal.endgame || goal.lead || goal.points != null;
    const prog = tprog || goal.legend || goal.killLeg || scoring ? (s => (tprog ? tprog(s) : 0) + (goal.legend ? 3 * s.sm[4] : 0) + (goal.killLeg ? 5 * s.d[2] : 0) + (scoring ? 2 * cnt(s, (i, v) => v === 3) - (goal.lead ? 2 * cnt(s, (i, v) => v === -3) : 0) : 0)) : null;
    const dfs = s => {
      if (++nodes > passLimit) throw LIMIT;
      if (deadline && !(nodes & 0x3ff) && Date.now() > deadline) { timedOut = true; throw LIMIT; }
      if (opts.progress && !(nodes & 0xffff)) opts.progress(nodes);
      if (goal.pure && s.hit) return true;
      if (!s.q.length && !goal.pure && done(s)) return true;
      if (seen.size > seen.n * 0.7) throw LIMIT;
      if (REL && !s.q.length) s.pr = computeRel(s);
      let kids = successors(s, goal);
      if (kids.length > 1 && (prog || REL)) {
        // Most promising first: progress toward the task, then (first pass) pieces landing on squares that complete a pattern.
        const pr = relevant(s), b0 = s.b;
        const sc = kids.map((t, i) => { let v = (prog ? 10 * prog(t) : 0) + t.act + (t.hit ? 1e6 : 0); if (pr) { const b = t.b; for (let j = 0; j < 81; j++) if (b[j] > 0 && b[j] !== b0[j]) v += pr[j]; } return [v, i]; });
        sc.sort((a, b) => b[0] - a[0] || a[1] - b[1]); kids = sc.map(x => kids[x[1]]);
      }
      for (const t of kids) if ((goal.pure && t.hit) || seen.add(hash(t))) { if (trail) trail.push(t); if (dfs(t)) return true; if (trail) trail.pop(); }
      return false;
    };
    // Pass 1: placements limited to useful squares (finds most "yes" answers fast). Pass 2: everything.
    const taskSq = new Uint8Array(81), T = goal.task || '';
    for (const i of SQS) taskSq[i] = (/Red|Color|Rainbow/.test(T) && RED[i]) || (/Green|Color|Rainbow/.test(T) && GREEN[i]) || (T === 'Central Dominance' && CENTRAL[i])
      || (T === 'Center Cross' && (PLUS.includes(i) || CROSS.includes(i))) || (T === 'Line Dominance' && LINES.some(l => l.includes(i))) || (T === 'Diagonals' && (DIAG1.includes(i) || DIAG2.includes(i)))
      || /Chain|Isolation/.test(T) ? 1 : 0;
    let passes = [[{ only: goal.summon || null, sq: taskSq, adjEnemy: /Imprisonment|Envelopment/.test(T) }, Math.max(1, Math.floor(limit * (goal.killLeg ? 0.6 : 0.3)))], [null, limit]];
    if (opts.pass1) passes = [[passes[0][0], limit]];
    let reachedLimit = false;
    for (const [rel, lim] of passes) {
      REL = rel; seen = new Seen(opts.bits || 23); nodes0 = nodes; passLimit = nodes + (rel ? lim : limit - nodes);
      if (opts.trace) trail = [s0];
      try { seen.add(hash(s0)); if (dfs(s0)) { REL = null; return { ok: true, nodes, ms: Date.now() - t0, ...(trail ? { trace: traceOf(trail, goal, endInfo(trail[trail.length - 1])), ...(opts.raw ? { states: trail.slice() } : {}) } : {}) }; } }
      catch (e) { if (e !== LIMIT) { REL = null; throw e; } if (!rel || timedOut) reachedLimit = true; if (timedOut) break; }
    }
    REL = null;
    return { ok: reachedLimit ? null : false, nodes, ms: Date.now() - t0, ...(timedOut ? { timedOut } : {}) };
  }
  /* ---------- best move suggestion (a heuristic, not perfect play) ----------
     Every end-of-turn position reachable this turn is generated (same move generator as the checker), each with every
     possible task claim (or none). Each is scored as an estimated chance to win, from:
       - the score after the turn, and whether the turn triggers the end of the game (how many turns are left changes how much
         a lead can still swing: when far behind, a longer game is better);
       - what the opponent can likely do next turn, judged ONLY from public information unless `info.peek` is set: tasks left on
         offer they could claim with a couple of placements (the task revealed by your claim included), legends they might hold
         that are (nearly) set up on the board, other beings of their school not seen yet, their pending being, and how likely an
         average flare is usable given your lead in pieces / upgraded pieces;
       - what you can likely do on your next turn: beings in hand (and likely draws) whose patterns are on the board, tasks you
         could then claim, your flare;
       - a little for upgraded pieces and pieces on the board (tiebreakers and future patterns).
     The win model: final lead ≈ lead now + expected gains on the remaining turns, normal with sd 1.3 points per turn (fitted on
     the site's games: late-game gain per turn ≈ 1.2–1.4 points, sd ≈ 1.3). */
  /* Summon preview (2026-12-16, Alex: two end positions can both leave a being summonable, but only one leaves it a useful
     angle, a kill on a coloured square or a task): from board b, for side sg, every way to summon `name` next turn with at most
     one placement action first, every choice inside its effect included. Returns the best task value it would meet on `offer`,
     the best weighted kill (common 1, heroic 2, legendary 3), whether it is a legend, and how many ends were found. The board
     between now and then is taken as unchanged. */
  function preview(b, sg, name, offer, cap = 12000, sup = null) {
    const s0 = initState({ hand: [name], actions: 2 }); s0.b = newBoard(); for (let i = 0; i < 81; i++) if (b[i]) s0.b[i] = sg * b[i];
    // Supply as the side to move sees it ([mine NL, mine L, theirs NL, theirs L]); without one, everything not on the board.
    if (sup) s0.sup = sup.slice(); else { const c = [0, 0, 0, 0]; for (const i of SQS) { const v = s0.b[i]; if (v) c[(v > 0 ? 0 : 2) + (R(v) === 3 ? 1 : 0)]++; } s0.sup = [17 - c[0], 3 - c[1], 17 - c[2], 3 - c[3]].map(x => Math.max(0, x)); }
    const VALS = {}; for (const t of TASK_LIST) VALS[t.name] = t.value;
    const r = { task: 0, kill: 0, kl: 0, leg: CARD[name] && CARD[name].legend ? 1 : 0, n: 0 }, seen = new Set(), G = {}; let nodes = 0;
    const end = t => { r.n++; const k = t.d[0] + 2 * t.d[1] + 3 * t.d[2]; if (k > r.kill) r.kill = k; if (t.d[2] > r.kl) r.kl = t.d[2]; for (const x of offer) if (TASKS[x] && (VALS[x] || 0) > r.task && TASKS[x](t)) r.task = VALS[x] || 0; };
    const go = (t, placed) => {
      if (++nodes > cap) return;
      if (t.q.length) { for (const u of successors(t, G)) go(u, placed); return; }
      if (t.sm[0] > 0) { end(t); return; }
      if (t.act <= 0) return;
      for (const u of successors(t, G)) { const l = u.lab; if (!l) continue;
        if (l[0] === 'place') { if (!placed) { const h = hash(u).join(','); if (!seen.has(h)) { seen.add(h); go(u, 1); } } }
        else if (l[0] === 'summon') go(u, placed); }
    };
    go(s0, 0); r.nodes = nodes; return r;
  }
  const BM = { MU: 1.2, SIG: 1.3 };
  // What each flare half is worth, in common placements (place a common = 1, a heroic = 2, gain an action = 1.3, moves less),
  // by BGA flare number: [upper, lower].
  const FLARE_POW = [[1, 2], [1, 1], [.9, 1.3], [1, 1.3], [.8, 2], [1.1, .7], [1, 2.2], [1.3, 1], [2, .9], [2, 1], [1, .8], [.5, 1.3]];
  // Weights of the win model (tools/tune-bestmove.js fits them to real game outcomes; opts.W overrides any of them).
  // TE: what Time Elemental's extra turn is worth on top of a legend's point, in points (real games: 77 extra turns gained 1.82
  // points on average against 0.63 for an ordinary turn; the player who got the extra turn won 55 of 77). Used for the
  // opponent's Time Elemental chances and for your own set-up; when you can summon it this turn, the extra turn is searched.
  // Refitted 2026-12-09 with the two-turn plan terms hT (tasks), hL (legends), hz (share on later turns) (CV log loss 0.5877, same as without them: they
  // don't predict who wins better, they change which move is preferred; self-play decides whether they help).
  // Refitted 2026-12-08 after calibrating the next-turn chances to real play (CV log loss 0.5898; before: 0.592). First fit: 4,897 positions (every real turn of 216 games; 5-fold by game: log loss 0.608 → 0.592 with the flare
  // value terms; the old hand-set weights were MU 1.2, SIG 1.3, tb .5, up .08, pc .03, flow .12, meS .75, meTask 1, meFl .3, meHold .15, oTask 1, oLeg 1.6, oBeing .4, oFlare .5, oPend 2.5).
  // oFlare: the opponent's expected flare value (FLARE_POW); oKeep: the part that stays usable after you gain 2 pieces back; meFl: your flare's usable value.
  // Long-term card value (2026-12-16, Alex: a hierarchy for which cards to discard or send back: cheap 2–3 piece beings
  // matter early, strong heroic ones later, and the discarded card is gone for good). CARD_LT: chance a card kept at the end
  // of a turn is summoned within the next 3 own turns, by cards left in the deck (13+, 8–12, 7 or fewer); CARD_PTS: task points
  // on the turns it was summoned (+1 for a legend's piece). Both measured on 4,992 real turns and shrunk toward cards of the
  // same kind (tools/tune-bestmove/calibrate6.js). A card returned to its deck comes back later about 30% of the time
  // (beings 31%, legends 27%, flares 2% in real games): RET_BACK, which only matters by how much better or worse that card is than
  // an average draw (when it comes back it takes the place of another card).
  const CARD_LT = {"Acolyte of Destruction":[0.738,0.927,0.875],"Acolyte of Growth":[0.395,0.674,0.582],"Angel of Death":[0.047,0.197,0.287],"Antimatter Spirit":[0.846,0.861,0.592],"Assassin":[0.623,0.683,0.667],"Blood Shaman":[0.628,0.829,0.687],"Bomb":[0.836,0.805,0.592],"Bone Catapult":[0.029,0.197,0.443],"Cannon":[0.805,0.751,0.75],"Cavalry Captain":[0.461,0.785,0.833],"Centaur Chieftain":[0.296,0.532,0.745],"Centaur Spearman":[0.612,0.741,0.759],"Champion":[0.552,0.669,0.71],"Charging Buck":[0.936,0.876,0.912],"Chronicler":[0.933,0.868,0.878],"Clan Axeman":[0.957,0.931,0.596],"Clan Guardian":[0.755,0.911,0.779],"Clan Healer":[0.81,0.897,0.858],"Crystal Grower":[0.884,0.882,0.832],"Crystal Mirror":[0.965,0.947,0.723],"Dark Sphere":[0.658,0.754,0.735],"Deathbringer":[0.539,0.512,0.65],"Demon of Envy":[0.748,0.813,0.797],"Demon of Gluttony":[0.849,0.924,0.921],"Demon of Greed":[0.413,0.786,0.854],"Demon of Lust":[0.711,0.869,0.756],"Demon of Pride":[0.873,0.918,0.943],"Demon of Sloth":[0.727,0.698,0.72],"Demon of Wrath":[0.705,0.707,0.721],"Dire Wolf":[0.732,0.907,0.942],"Doppelganger":[0.762,0.928,0.762],"Dryad":[0.731,0.702,0.694],"Eagle Lord":[0.409,0.581,0.679],"Earth Elemental":[0.039,0.18,0.447],"Eternal Emperor":[0.681,0.776,0.703],"Everfrost Sentinel":[0.615,0.695,0.767],"Fire Dragon":[0.028,0.223,0.306],"Fire Elemental":[0.045,0.133,0.221],"Flame Imp":[0.955,0.904,0.771],"Forest Ancient":[0.644,0.796,0.723],"Forest Mystic":[0.764,0.751,0.713],"Forest Wardens":[0.742,0.829,0.828],"Frost Imp":[0.839,0.783,0.779],"Frostweave Illusionist":[0.728,0.751,0.629],"Frostweave Summoner":[0.84,0.786,0.843],"Frozen Chest":[0.731,0.674,0.678],"Gate Keeper":[0.822,0.886,0.895],"Gate Master":[0.428,0.496,0.493],"Gate of Oblivion":[0.512,0.403,0.494],"Glacier Giant":[0.585,0.647,0.61],"Greater Shadow Twin":[0.687,0.82,0.871],"Gryphon Rider":[0.559,0.788,0.78],"Gun Tower":[0.533,0.627,0.631],"Hell Bull":[0.045,0.167,0.324],"Hell Hound":[0.394,0.737,0.609],"Hell Rider":[0.616,0.805,0.804],"Herald":[0.748,0.934,0.931],"High Priestess":[0.832,0.765,0.72],"Hill Giant":[0.388,0.49,0.398],"Hungry Bear":[0.896,0.885,0.863],"Hypnotist":[0.684,0.794,0.823],"Ice Princess":[0.802,0.84,0.889],"Ice Queen":[0.59,0.711,0.756],"Ice Wyvern":[0.573,0.749,0.822],"Infantry Captain":[0.333,0.551,0.474],"Iris of Eternity":[0.381,0.478,0.582],"Kiskin Boughrunner":[0.666,0.799,0.778],"Kiskin Farseeders":[0.869,0.919,0.826],"Kiskin Leafsplitter":[0.405,0.433,0.509],"Kiskin Spirit":[0.895,0.859,0.838],"Knight":[0.675,0.779,0.837],"Legend Slayer":[0.486,0.765,0.516],"Lesser Shadow Twin":[0.819,0.853,0.934],"Leviathan":[0.055,0.182,0.42],"Master of Intrigue":[0.56,0.58,0.529],"Merchant of Time":[0.534,0.692,0.733],"Messenger":[0.954,0.914,0.857],"Mountain Troll":[0.587,0.48,0.553],"Naiad":[0.744,0.874,0.862],"Paradox Worm":[0.769,0.748,0.724],"Polar Bear":[0.68,0.766,0.777],"Polarity Queen":[0.77,0.754,0.73],"Possessed Summoner":[0.666,0.789,0.675],"Power Seeker":[0.581,0.633,0.673],"Reality Patch":[0.741,0.732,0.656],"Ritual Keeper":[0.918,0.717,0.819],"Ritual Master":[0.822,0.8,0.781],"Royal Reindeer":[0.858,0.95,0.936],"Sapling":[0.831,0.786,0.782],"Shadow Imp":[0.937,0.831,0.865],"Singularity":[0.573,0.567,0.59],"Snow Fox":[0.902,0.881,0.857],"Snow Monster":[0.566,0.635,0.607],"Storm Elemental":[0.118,0.372,0.505],"Summoner":[0.832,0.822,0.841],"Swordmaster":[0.809,0.695,0.621],"Sylvan Princess":[0.787,0.751,0.833],"Sylvan Queen":[0.475,0.588,0.676],"The Eldest Tree":[0.095,0.213,0.295],"Time Elemental":[0.058,0.228,0.264],"Time Mage":[0.477,0.517,0.773],"Time Traveler":[0.819,0.776,0.654],"Titan":[0.036,0.198,0.344],"Translocationist":[0.488,0.816,0.813],"Tree Shepherd":[0.571,0.731,0.71],"Two-Headed Dragon":[0.027,0.08,0.128],"Unicorn":[0.77,0.768,0.822],"Void Summoner":[0.654,0.785,0.758],"Vortex Master":[0.529,0.799,0.803],"War Drummer":[0.692,0.547,0.687],"War Sled":[0.608,0.828,0.685],"War Summoner":[0.623,0.799,0.684],"Warlord":[0.343,0.403,0.571],"Warpmaster":[0.809,0.843,0.797],"Werewolf":[0.773,0.786,0.875],"Wild Eagle":[0.92,0.865,0.817],"Winter Whisperer":[0.59,0.659,0.778],"Wolf Rider":[0.782,0.794,0.743],"Woodland Druid":[0.733,0.664,0.72],"Ziggurat Sentinel":[0.428,0.559,0.627]}, CARD_PTS = {"Swordmaster":0.16,"Messenger":0.39,"Herald":0.38,"Bomb":0.31,"Chronicler":0.24,"Assassin":0.21,"Time Mage":0.34,"Summoner":0.25,"Hypnotist":0.27,"Cannon":0.26,"Champion":0.37,"Infantry Captain":0.56,"Cavalry Captain":0.62,"Gryphon Rider":0.43,"Knight":0.45,"High Priestess":0.28,"Master of Intrigue":0.49,"Gun Tower":0.4,"Wild Eagle":0.18,"Dire Wolf":0.39,"Clan Axeman":0.16,"Ritual Keeper":0.22,"Clan Healer":0.35,"Eagle Lord":0.39,"Wolf Rider":0.5,"War Drummer":0.5,"Warlord":0.51,"Blood Shaman":0.3,"War Summoner":0.32,"Hill Giant":0.33,"Ritual Master":0.43,"Legend Slayer":0.19,"Mountain Troll":0.33,"Hungry Bear":0.32,"Werewolf":0.3,"Clan Guardian":0.28,"Sapling":0.29,"Kiskin Farseeders":0.31,"Charging Buck":0.29,"Forest Wardens":0.23,"Naiad":0.26,"Kiskin Spirit":0.2,"Dryad":0.28,"Centaur Spearman":0.35,"Centaur Chieftain":0.61,"Unicorn":0.35,"Sylvan Queen":0.31,"Sylvan Princess":0.23,"Woodland Druid":0.3,"Forest Ancient":0.33,"Kiskin Leafsplitter":0.22,"Kiskin Boughrunner":0.46,"Forest Mystic":0.16,"Tree Shepherd":0.38,"Crystal Grower":0.3,"Crystal Mirror":0.34,"Deathbringer":0.32,"Everfrost Sentinel":0.27,"Frost Imp":0.31,"Frostweave Illusionist":0.27,"Frostweave Summoner":0.24,"Frozen Chest":0.22,"Glacier Giant":0.39,"Ice Princess":0.37,"Ice Queen":0.37,"Ice Wyvern":0.53,"Polar Bear":0.45,"Royal Reindeer":0.43,"Snow Fox":0.32,"Snow Monster":0.29,"War Sled":0.55,"Winter Whisperer":0.41,"Acolyte of Destruction":0.29,"Acolyte of Growth":0.33,"Demon of Envy":0.27,"Demon of Gluttony":0.37,"Demon of Greed":0.25,"Demon of Lust":0.3,"Demon of Pride":0.33,"Demon of Sloth":0.37,"Demon of Wrath":0.34,"Flame Imp":0.18,"Gate Keeper":0.26,"Gate Master":0.24,"Hell Hound":0.18,"Hell Rider":0.47,"Possessed Summoner":0.46,"Power Seeker":0.3,"Shadow Imp":0.27,"Vortex Master":0.51,"Antimatter Spirit":0.42,"Dark Sphere":0.58,"Doppelganger":0.39,"Eternal Emperor":0.48,"Gate of Oblivion":0.42,"Greater Shadow Twin":0.36,"Iris of Eternity":0.32,"Lesser Shadow Twin":0.24,"Merchant of Time":0.39,"Paradox Worm":0.33,"Polarity Queen":0.4,"Reality Patch":0.26,"Singularity":0.44,"Time Traveler":0.28,"Translocationist":0.44,"Void Summoner":0.44,"Warpmaster":0.47,"Ziggurat Sentinel":0.5,"Fire Dragon":1.48,"Hell Bull":1.5,"Angel of Death":1.47,"The Eldest Tree":1.31,"Bone Catapult":1.44,"Fire Elemental":1.44,"Leviathan":1.25,"Two-Headed Dragon":1.44,"Earth Elemental":1.42,"Time Elemental":1.07,"Storm Elemental":1.4,"Titan":1.27}, RET_BACK = { b: .31, l: .27 }, RET_LM = .15, RET_FM = .05, DECK_RATE = 1.15, DECK_SD = .7;
  const ltStage = d => d == null ? 1 : d >= 13 ? 0 : d >= 8 ? 1 : 2;
  const ltOf = (n, st) => (CARD_LT[n] ? CARD_LT[n][st] : .5) * (CARD_PTS[n] ?? .4);
  let PH = -1, PT = []; // persist() is called for every end position: remembered per number of turns
  const persist = (R, hz) => { if (hz !== PH) { PH = hz; PT = []; } const c = PT[R]; if (c !== undefined) return c; return (PT[R] = persist0(R, hz)); };
  const persist0 = (R, hz) => hz >= 1 ? R - 1 : (1 - hz ** (R - 1)) / (1 - hz);
  const TE_N = 'Time Elemental';
  // Refit 2026-12-16 with the summon-spots term `spots` (see full()): CV log loss 0.5893 → 0.5875.
  // When these or anything else that changes a rating changes: bump GA_ENGINE in gameanalysis.js (saved game analyses).
  const BMW = { MU: .851, SIG: 1.455, tb: .074, up: .023, pc: .027, flow: .213, flowD: .12, meS: .81, meTask: 1.073, meFl: .452, meHold: .238, oTask: .819, oLeg: 1.981, oBeing: .547, oFlare: .891, oKeep: .336, oPend: 2.722, hT: .626, hL: .948, hz: .362, TE: 1.29, spots: .079, lt: .188, kL: 1, kX: .045 };
  const LTBAR = 1.289; // mean of f.ltM over the 4,992 real turns; lt fitted alone (CV log loss 0.5851 with or without it)
  // Tasks that need beings (destruction / summoning), plus colour/position tasks that need upgrades: the chance a player
  // claims it on a turn when they summon something (measured on 4,897 real turns, 2026-12-08). Multiplied by the chance
  // they summon at all, so a player who can't summon (e.g. on the first turns) gets ~0. Keys listed in BM_BASE are judged this way.
  const BM_BASE = { 'Destruction': .3, 'Devastation': .15, 'Heroic Destruction': .15, 'Heroic Devastation': .06, 'End of Legends': .1,
    'Red Summoning': .25, 'Green Summoning': .25, 'Colored Summoning': .12, 'Legendary Summoning': .08, 'Isolation': .15, 'Rainbow Dominance': .1, 'Red Legends': .05, 'Green Legends': .05 };
  const BM_COND = { 'Destruction': .22, 'Devastation': .13, 'Heroic Destruction': .19, 'Heroic Devastation': .22, 'End of Legends': .35,
    'Red Summoning': .24, 'Green Summoning': .16, 'Colored Summoning': .14, 'Legendary Summoning': .22, 'Isolation': .08, 'Rainbow Dominance': .18, 'Red Legends': .1, 'Green Legends': .07,
    'Red Conquest': .077, 'Green Conquest': .072, 'Color Conquest': .031, 'Central Dominance': .12, 'Diagonals': .013 };
  const condP = (t, pSum) => (BM_COND[t] ?? .08) * pSum;
  const PHI = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
  // How far a being is from being summonable for the side `sg` (+1 you, −1 the opponent): roughly the actions needed to finish
  // the pattern (an empty square needing a common = 1, needing a heroic = 2.5, a common needing an upgrade = 1.5, an enemy piece in the way = 2+).
  // What a card's closest pattern placement still lacks on the board, for side sg: h = squares that need an upgraded piece of
  // yours and don't have one, e = empty squares needing a common piece, x = enemy pieces on squares needing a common one.
  // Picks the placement with the smallest 3h + e + 2x. A placement action only puts a common piece on an empty square, so h
  // can only be met by beings' pieces, effects or flares.
  function patternGap(b, sg, name) {
    const c = CARD[name]; if (!c) return null; if (c.special) return { e: 0, h: 0, x: 0, hu: 0 };
    const { sqs, reqs, needs } = tableOf(c); let best = null, bv = 99;
    for (let i = 0; i < sqs.length; i++) {
      const o = b[sqs[i]] * sg; if ((o < 0 ? -o : o) > c.rank) continue;
      let e = 0, h = 0, x = 0, hu = 0; if (c.hasX && o < c.xNeed) { if (c.xNeed > 1) { h++; if (o > 0) hu++; } else if (o === 0) e++; else x++; }
      const js = reqs[i], ns = needs[i];
      for (let k = 0; k < js.length; k++) { const v = b[js[k]] * sg, need = ns[k]; if (v >= need) continue; if (need > 1) { h++; if (v > 0) hu++; } else if (v === 0) e++; else x++; }
      const val = 3 * h + e + 2 * x; if (val < bv) { bv = val; best = { e, h, x, hu }; if (!val) break; }
    }
    return best || { e: 9, h: 9, x: 9, hu: 0 };
  }
  // How many places a card could be summoned from on this board for side sg: [ready now, within one common placement].
  function spotCount(b, sg, name) {
    const c = CARD[name]; if (!c || c.special) return [0, 0, 0, 0];
    const { sqs, reqs, needs } = tableOf(c); let n0 = 0, n1 = 0, k0 = 0, k1 = 0;
    for (let i = 0; i < sqs.length; i++) {
      const o = b[sqs[i]] * sg; if ((o < 0 ? -o : o) > c.rank) continue;
      let miss = c.hasX && o < c.xNeed ? (o === 0 && c.xNeed === 1 ? 1 : 9) : 0;
      const js = reqs[i], ns = needs[i];
      for (let k = 0; k < js.length && miss < 2; k++) { const v = b[js[k]] * sg; if (v >= ns[k]) continue; miss += v === 0 && ns[k] === 1 ? 1 : 9; }
      if (!miss) { n0++; if (o < 0) k0++; } else if (miss === 1) { n1++; if (o < 0) k1++; }
    }
    return [n0, n1, k0, k1]; // k0/k1: of those, spots whose summoning square holds an enemy piece (the summon destroys it)
  }
  function readyCost(b, sg, name, best = 9, mask = null) { // mask: only summoning squares marked in it (e.g. red ones)
    const c = CARD[name]; if (!c) return 9; if (c.special) return mask && c.special === 'anywhere' ? 9 : 0;
    const { sqs, reqs, needs } = tableOf(c);
    for (let e = 0; e < sqs.length; e++) {
      if (mask && !mask[sqs[e]]) continue;
      const o = b[sqs[e]] * sg; if ((o < 0 ? -o : o) > c.rank) continue;
      let cost = c.hasX ? (o >= c.xNeed ? 0 : o > 0 ? 1.5 : o === 0 ? (c.xNeed > 1 ? 2.5 : 1) : 2) : 0; if (cost >= best) continue;
      const js = reqs[e], ns = needs[e];
      for (let k = 0; k < js.length && cost < best; k++) { const v = b[js[k]] * sg, need = ns[k]; if (v >= need) continue; cost += v === 0 ? (need === 1 ? 1 : 2.5) : v > 0 ? 1.5 : 1 + need; }
      if (cost < best) { best = cost; if (!best) break; }
    }
    return best;
  }
  // Chance that a held card with that cost gets summoned next turn, measured on 4,897 real turns (2026-12-08; each player's
  // real hand vs what they summoned): beings, without / with a usable flare. Cost bins 0, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7+.
  // Legends: by what their pattern lacks on the board (LG0 / LGF below).
  const QB = [[.55, .42, .24, .056, .03, .006, 0, 0, 0, 0], [.52, .5, .45, .4, .28, .16, .016, 0, 0, 0]];
  // Card-by-card chances don't add up exactly (players pick one summon, the hand is unknown), so the totals are mapped onto
  // what really happened next turn in the same 4,897 turns (piecewise linear, model value → real rate).
  // leg refit 2026-12-15 for the board-based legend chances (LG0 / LGF).
  const CAL = { leg: [[0, 0], [.004, 0], [.02, .011], [.043, .019], [.079, .065], [.123, .142], [.173, .232], [.247, .346], [.345, .446], [.442, .516], [.56, .62], [1, .9]],
    being: [[0, 0], [.034, 0], [.09, .04], [.13, .06], [.26, .28], [.43, .69], [.62, .78], [1, .8]],
    // oTask / meTask refit 2026-12-15 with the colour task distances (tools/tune-bestmove/calibrate3.js).
    oTask: [[0, 0], [.06, .02], [.13, .14], [.2, .21], [.26, .28], [.33, .35], [.43, .5], [.59, .68], [1.11, 1.37], [4, 3]],
    meTask: [[0, 0], [.05, .1], [.12, .19], [.17, .24], [.24, .41], [.32, .43], [.42, .54], [.64, .72], [1.14, .95], [4, 2]] };
  // Next-turn task points with the summon previews (preview()): least squares on 4,992 real turns (2026-12-16,
  // tools/tune-bestmove/fitpv.js after rate.js). o: opponent = [1, eTask, chance a card they may hold meets a task, best
  // hold-weighted task value, hold-weighted kills]; m: you = [1, eTaskMe, best task value, best weighted kill, legend summonable].
  // R² of next-turn task points (cross-validated): opponent 0.236 → 0.271, you 0.096 → 0.121.
  const PV = { o: [-.064, .778, .428, .204, .028], m: [-.033, .642, .137, .053, .073] };
  // Threats to your pieces next turn, from the opponent previews' list of [chance they hold it, weighted kill (common 1, heroic 2,
  // legendary 3), your legendary pieces destroyed, card] per card they might hold: the expected damage of the worst card they
  // actually hold (holdings taken as independent; a big threat from an unlikely card counts by its chance, and a likely card
  // with a small kill isn't added on top of a bigger one). Real turns (4,772, 2026-12-16): kx matched the weighted kill they
  // really made (e.g. kx 2.8 → 2.5, 4.5 → 3.9), and your legend was destroyed 48% of the time when kl ≥ 0.5 vs 15% at 0.
  // KBAR = averages over those turns: positions without previews count as average.
  const threatOf = L => { const by = j => { let q = 1, e = 0; for (const r of L.slice().sort((u, v) => v[j] - u[j])) { e += q * r[0] * r[j]; q *= 1 - r[0]; } return e; };
    const w = L.slice().sort((u, v) => v[0] * v[1] + 3 * v[0] * v[2] - u[0] * u[1] - 3 * u[0] * u[2])[0];
    return { kx: by(1), kl: by(2), worst: w && w[1] ? { n: w[3], ph: w[0], kill: w[1], kl: w[2] } : null, legBy: L.filter(r => r[2] > 0).sort((u, v) => v[0] - u[0]).map(r => ({ n: r[3], ph: r[0], kl: r[2] })).slice(0, 3) }; };
  const KBAR = { x: 1.778, l: .0376 };
  // An opponent who lost an action to Everfrost Sentinel (1 action next turn), measured on the 40 real turns after one
  // (2026-12-16): task points 0.23 vs 0.58 predicted with 2 actions, a summon 58% vs 78%, a legend 5% vs 20%. Multipliers on
  // their next-turn tasks / legends (incl. Time Elemental, pending being) / beings and threats, shrunk toward 1 (small sample).
  const AL_F = { t: .5, l: .4, b: .8 };
  const calib = (x, T) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const [a, b] = T[i - 1], [c, d] = T[i]; return b + (d - b) * (x - a) / (c - a); } return T[T.length - 1][1]; };
  // Legends by what their closest pattern placement still lacks on the board (patternGap; 2026-12-15, Alex: a legend needs
  // several pieces, upgraded ones among them, so the board says when it can't be summoned). Measured on 4,992 real turns with
  // the real hands (tools/tune-bestmove/calibrate4.js): next turn without a usable flare by h (squares needing an upgraded piece,
  // 3 = 3+), hu (of those, own commons that only need upgrading) and ex (empty or enemy-held squares needing a common, 3 = 3+);
  // with a usable flare by h and ex; and the turn after next (summoned then, not next turn) for each side. E.g. two squares
  // short of an upgraded piece and one more piece missing: 0 of 895 summoned next turn without a flare.
  const LG0 = {"100":0.161,"101":0.035,"102":0.009,"103":0,"110":0.301,"111":0.04,"112":0,"113":0,"200":0.009,"201":0.002,"202":0,"203":0,"210":0.034,"211":0,"212":0,"213":0,"220":0.029,"221":0.006,"222":0,"223":0,"300":0,"301":0,"302":0,"303":0,"310":0,"311":0,"312":0,"313":0,"320":0.001,"321":0,"322":0,"323":0,"000":0.571,"001":0.329,"002":0.087,"003":0.023}, LGF = {"10":0.427,"11":0.165,"12":0.041,"13":0.007,"20":0.076,"21":0.022,"22":0.007,"23":0,"30":0.005,"31":0,"32":0,"33":0,"00":0.85,"01":0.484,"02":0.169,"03":0.108}, LG2O = {"10":0.128,"11":0.095,"12":0.054,"13":0.008,"20":0.071,"21":0.038,"22":0.009,"23":0,"30":0.009,"31":0.006,"32":0,"33":0,"00":0.128,"01":0.125,"02":0.125,"03":0.06}, LG2M = {"10":0.12,"11":0.07,"12":0.045,"13":0.012,"20":0.06,"21":0.022,"22":0,"23":0,"30":0.009,"31":0.004,"32":0,"33":0,"00":0.12,"01":0.119,"02":0.1,"03":0.063};
  const gapKey = q => [`${Math.min(q.h, 3)}${Math.min(q.hu, 2)}${Math.min(q.e + q.x, 3)}`, `${Math.min(q.h, 3)}${Math.min(q.e + q.x, 3)}`];
  const legNext = (q, pf) => { const [k0, k1] = gapKey(q); return (1 - pf) * (LG0[k0] || 0) + pf * (LGF[k1] || 0); };
  // YOUR next turn comes after the opponent's, which often changes the board (2026-12-16, Alex: a set-up only counts for what
  // survives). Measured on your own next turns (tools/tune-bestmove/calibrate5.js, 4,992 real turns): beings by pattern cost,
  // ready ones split by how many places they could be summoned from (1 / 2–3 / 4+; a ready card with one place is still ready
  // after the opponent's turn 48% of the time, with 4+ places 80%); legends by what the pattern lacks (a complete legend
  // pattern left on the board: summoned next turn 38% of the time, against 57% for the opponent's legends on their next turn).
  const OWN_B = [0.456,0.499,0.516,0.347,0.22,0.093,0.055,0.016,0,0,0,0], OWN_L = {"10":0.136,"11":0.037,"12":0.016,"13":0,"20":0.018,"21":0.002,"22":0,"23":0,"30":0.001,"31":0,"32":0,"33":0,"00":0.377,"01":0.204,"02":0.077,"03":0.03};
  // One placement short: by how many placements would complete it (1 / 2–3 / 4–7 / 8+), since edges and enemy pieces can
  // leave few (2026-12-16, Alex: a placement against the edge of the board, or easy to block, keeps fewer summons open).
  // Measured on real next turns (calibrate5.js): 28 / 32 / 36 / 38%. A summoning square on an enemy piece doesn't change the
  // chance; its kill is valued by the summon previews.
  const OWN_B1 = [0.277, 0.316, 0.357, 0.38];
  const ownB = (b, n, cost) => { if (cost === 1) { const k = spotCount(b, 1, n)[1]; return OWN_B1[k <= 1 ? 0 : k <= 3 ? 1 : k <= 7 ? 2 : 3]; } if (cost > 0) return OWN_B[2 + qBin(cost)]; const r = spotCount(b, 1, n)[0]; return OWN_B[r <= 1 ? 0 : r <= 3 ? 1 : 2]; };
  const qBin = c => c <= 0 ? 0 : c <= 1 ? 1 : c <= 1.5 ? 2 : c <= 2 ? 3 : c <= 2.5 ? 4 : c <= 3 ? 5 : c <= 4 ? 6 : c <= 5 ? 7 : c <= 6 ? 8 : 9;
  const pReady = (cost, pf) => { const i = qBin(cost); return (1 - pf) * QB[0][i] + pf * QB[1][i]; };
  // Fewest common placements that let a side (sg: +1 you, −1 the opponent) meet a board / colour / position task with no cards
  // (0 = met already, 4 = not by placing commons alone, null = the task needs beings or upgrades).
  const COLOR_M = new Uint8Array(81); for (const i of SQS) COLOR_M[i] = RED[i] || GREEN[i] ? 1 : 0;
  const CENTRAL_SQ = SQS.filter(i => CENTRAL[i]), RED_SQ = SQS.filter(i => RED[i]), GREEN_SQ = SQS.filter(i => GREEN[i]), COLOR_SQ = SQS.filter(i => RED[i] || GREEN[i]);
  const SIDE_SETS = SIDES.flat(2), CORNER_SETS = CORNERS.flat(2);
  // Placements needed for `n` own pieces (with `u` upgraded among them) on the squares `sqs`.
  const fill = (b, sg, sqs, n, u, cap = 4) => { let own = 0, up = 0, emp = 0; for (const i of sqs) { const v = b[i] * sg; if (v > 0) { own++; if (v > 1) up++; } else if (!v) emp++; } if (up < u) return null; const k = Math.max(0, n - own); return k <= emp ? Math.min(cap, k) : cap; };
  // Shortest chain of own pieces between two sets of squares: own piece = 0, empty = 1 placement, enemy = blocked.
  function chainDist(b, sg, A, B) {
    const d = new Int8Array(81).fill(99), dq = []; for (const i of A) { const v = b[i] * sg; if (v >= 0) { d[i] = v > 0 ? 0 : 1; dq.push(i); } }
    for (let h = 0; h < dq.length; h++) { const i = dq[h]; for (const j of NEI[i]) { const v = b[j] * sg; if (v < 0) continue; const nd = d[i] + (v > 0 ? 0 : 1); if (nd < d[j]) { d[j] = nd; dq.push(j); } } }
    let best = 99; for (const i of B) best = Math.min(best, d[i]); return best;
  }
  function placementsFor(b, sg, task, cap = KCAP) {
    switch (task) {
      case 'Red Conquest': return fill(b, sg, RED_SQ, 3, 2, cap);
      case 'Green Conquest': return fill(b, sg, GREEN_SQ, 3, 2, cap);
      case 'Color Conquest': return fill(b, sg, COLOR_SQ, 5, 3, cap);
      case 'Central Dominance': return fill(b, sg, CENTRAL_SQ, 5, 2, cap);
      case 'Center Cross': return Math.min(fill(b, sg, PLUS, 5, 0, cap), fill(b, sg, CROSS, 5, 0, cap));
      case 'Diagonals': { const a = fill(b, sg, DIAG1, 4, 1, cap), c = fill(b, sg, DIAG2, 4, 1, cap); return a == null || c == null ? null : Math.min(cap, a + c); }
      case 'Line Dominance': { let k = cap; for (const l of LINES) { let d = 0, e = 0; for (const i of l) { const v = b[i] * sg; if (v > 0) d++; else if (v < 0) d--; else e++; } const need = Math.max(0, 6 - d); if (need <= e) k = Math.min(k, need); } return k; }
      case 'Side Chain': return Math.min(cap, ...SIDES.map(([A, B]) => chainDist(b, sg, A, B)));
      case 'Corner Chain': return Math.min(cap, ...CORNERS.map(([A, B]) => chainDist(b, sg, A, B)));
      case 'Imprisonment': case 'Envelopment': { const need = task === 'Imprisonment' ? 6 : 7; let k = cap; for (const i of SQS) if (b[i] * sg < 0) { let own = 0, e = 0; for (const j of NEI[i]) { const v = b[j] * sg; if (v > 0) own++; else if (!v) e++; } const m = Math.max(0, need - own); if (m <= e) k = Math.min(k, m); } return k; }
      default: { // Isolation, Rainbow Dominance, Red/Green Legends: met now, else judged as needing beings
        const s = { b: sg > 0 ? b : b.map(v => -v) }; return TASKS[task] && TASKS[task](s) ? 0 : null; }
    }
  }
  
  // Colour tasks by distance (2026-12-15, Alex: colour play was valued too coarsely). Before, a colour task short of upgraded
  // pieces (and Red/Green Legends, Rainbow Dominance always) was one flat "needs beings" chance, so one upgrade away looked the
  // same as three. Now each has a distance for the side sg, and claim chances measured per distance on 4,992 real turns
  // (tools/tune-bestmove/calibrate3.js): t1 = next turn (the opponent's, used for both sides like pTask), o2 / m2 = their / your
  // turn after next (as T2O / T2M).
  //   Red / Green / Color Conquest: steps = pieces still missing on those squares + 2 × upgraded pieces still missing (cap 9).
  //   Red / Green Legends: upgraded pieces missing on that colour (0–2) and whether a legendary one is there.
  //   Rainbow Dominance: how many more upgraded pieces you need on red plus on green to be ahead on both (cap 2).
  //   Red / Green / Colored Summoning: beings held that are ready (≤ 1 action from their pattern) on such a square, and
  //   anywhere (the opponent's hand counted by how likely they hold each card).
  const COLOR_T = { 'Red Conquest': 1, 'Green Conquest': 1, 'Color Conquest': 1, 'Red Legends': 1, 'Green Legends': 1, 'Rainbow Dominance': 1 };
  const SUMMON_T = { 'Red Summoning': 1, 'Green Summoning': 1, 'Colored Summoning': 1 };
  function colorKey(b, sg, t) {
    const cnt = sq => { let own = 0, up = 0, leg = 0, en = 0; for (const i of sq) { const v = b[i] * sg; if (v > 0) { own++; if (v > 1) up++; if (v > 2) leg++; } else if (v < -1) en++; } return { own, up, leg, en }; };
    if (/Conquest$/.test(t)) { const sq = t[0] === 'R' ? RED_SQ : t[0] === 'G' ? GREEN_SQ : COLOR_SQ, n = t[0] === 'C' ? 5 : 3, u = t[0] === 'C' ? 3 : 2, c = cnt(sq);
      return 'q' + Math.min(9, Math.max(0, n - c.own) + 2 * Math.max(0, u - c.up)); }
    if (t === 'Red Legends' || t === 'Green Legends') { const c = cnt(t[0] === 'R' ? RED_SQ : GREEN_SQ); return 'l' + Math.max(0, 2 - c.up) + (c.leg ? 0 : 1); }
    if (t === 'Rainbow Dominance') { const r = cnt(RED_SQ), g = cnt(GREEN_SQ); return 'r' + Math.min(2, Math.max(0, r.en - r.up + 1) + Math.max(0, g.en - g.up + 1)); }
    return null;
  }
  const COLOR_P = {q1: {t1: 0.762,o2: 0.131,m2: 0.121},q2: {t1: 0.762,o2: 0.131,m2: 0.121},q3: {t1: 0.429,o2: 0.131,m2: 0.121},q4: {t1: 0.215,o2: 0.131,m2: 0.097},q5: {t1: 0.104,o2: 0.131,m2: 0.064},q6: {t1: 0.024,o2: 0.084,m2: 0.064},q7: {t1: 0.012,o2: 0.034,m2: 0.025},q8: {t1: 0.008,o2: 0.024,m2: 0.021},q9: {t1: 0.002,o2: 0.012,m2: 0.01},q0: {t1: 0.7,o2: 0.2,m2: 0.08},l10: {t1: 0.633,o2: 0.118,m2: 0.078},l01: {t1: 0.321,o2: 0.118,m2: 0.078},l11: {t1: 0.072,o2: 0.064,m2: 0.078},l21: {t1: 0.033,o2: 0.049,m2: 0.042},l00: {t1: 0.7,o2: 0.2,m2: 0.08},r1: {t1: 0.587,o2: 0.122,m2: 0.155},r2: {t1: 0.09,o2: 0.107,m2: 0.077},r0: {t1: 0.7,o2: 0.2,m2: 0.08}};
  const colorP = (b, sg, t, w) => { const k = colorKey(b, sg, t); if (k == null) return null; const r = COLOR_P[k]; return r ? r[w] : 0; };
  // Summoning tasks: held = [[name, chance held]]; real = the hand is known (yours) or only guessed (the opponent's).
  const SUMMON_P = {gS2a: 0.254,gS2: 0.105,gS1a: 0.105,gS1: 0.094,gS0a: 0.061,gS0: 0.015,gC3: 0.213,gC2: 0.121,gC1: 0.047,gC0: 0.022,kS2a: 0.269,kS2: 0.088,kS0a: 0.082,kS0: 0.028,kC3: 0.254,kC2: 0.066,kC0: 0.025};
  function summonKey(b, sg, t, held) {
    const mask = t === 'Red Summoning' ? RED : t === 'Green Summoning' ? GREEN : COLOR_M; let nA = 0, nC = 0;
    for (const [n, ph] of held) { if (!CARD[n]) continue; if (readyCost(b, sg, n) <= 1) nA += ph; if (readyCost(b, sg, n, 9, mask) <= 1) nC += ph; }
    const bn = v => v < .25 ? 0 : v < .75 ? 1 : v < 1.5 ? 2 : 3; // 0, about ½, about 1, 2 or more
    return t === 'Colored Summoning' ? 'C' + bn(nC) : 'S' + Math.min(2, bn(nC)) + (bn(nA) >= 3 ? 'a' : '');
  }
  const summonWhy = (b, sg, t, held) => { const k = summonKey(b, sg, t, held), w = ['no', 'perhaps one', 'one', 'two or more'];
    return t === 'Colored Summoning' ? `${w[+k[1]]} being${k[1] === '3' ? 's' : ''} ready to summon on a coloured square` : `${w[+k[1]]} ready on a ${t[0] === 'R' ? 'red' : 'green'} square${k[2] ? ', two or more ready in all' : ''}`; };
  // 2026-12-18 (Alex: Green Summoning showed 2% for a player with no pieces on the board): with at most 1 own piece on the board
  // and no being near its pattern, two summons in one turn came true 1 time in 233 real cases (vs 1.5–2.5% for the key overall).
  const summonP = (b, sg, t, held, real) => { const k = summonKey(b, sg, t, held); if (k[1] === '0') { let n = 0; for (const v of b) if (v * sg > 0) n++; if (n <= 1) return .004; }
    return SUMMON_P[(real ? 'k' : 'g') + k] ?? SUMMON_P['g' + k] ?? .05; };
  // What the distance means, for the panel.
  function colorWhy(b, sg, t) {
    const k = colorKey(b, sg, t); if (k == null) return '';
    const n = +k.slice(1), pl = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
    if (k[0] === 'q') { if (n === 0) return 'already met'; const sq = t[0] === 'R' ? RED_SQ : t[0] === 'G' ? GREEN_SQ : COLOR_SQ, need = t[0] === 'C' ? [5, 3] : [3, 2]; let own = 0, up = 0; for (const i of sq) { const v = b[i] * sg; if (v > 0) { own++; if (v > 1) up++; } }
      const pc = Math.max(0, need[0] - own), u = Math.max(0, need[1] - up); return [pc ? pl(pc, 'piece') : '', u ? pl(u, 'upgraded piece') : ''].filter(Boolean).join(' and ') + ' short'; }
    if (k[0] === 'l') { const u = +k[1], l = +k[2]; return !u && !l ? 'already met' : [u ? pl(u, 'upgraded piece') + ' missing' : '', l ? 'no legendary piece there yet' : ''].filter(Boolean).join(', '); }
    return n === 0 ? 'already met' : n === 1 ? 'one upgraded piece short' : 'two or more upgraded pieces short';
  }

  // Chance to claim a board task needing k more common placements (measured on real turns, 2026-12-08; pf = flare usable).
  // 2026-12-18 (Alex: Corner Chain on turn 2 showed ~1%, though it can't be done from there): k used to be capped at 4, so every
  // far-off task got the 4-placement rate. Measured again by exact distance on 5,016 real turns (k = KCAP: blocked by enemy
  // pieces, needs beings): k 4: 1.8% (15% with a usable flare); 5–6: under 1% (2–5% with a flare), chains never (0 of 1,422);
  // 7+: never (0 of 513); blocked: 4% (chains can't be blocked short of the whole board).
  const KCAP = 20, CHAIN_T = { 'Corner Chain': 1, 'Side Chain': 1 };
  const pTask = (k, pf, t) => k === 0 ? .7 : k === 1 ? .6 : k === 2 ? .5 : k === 3 ? .065 + .34 * pf : k === 4 ? .018 + .135 * pf
    : k >= KCAP ? (CHAIN_T[t] ? 0 : .04) : k >= 7 || CHAIN_T[t] ? 0 : k === 5 ? .005 + .015 * pf : .005 + .02 * pf;
  // Two-turn tables by k: 0–7 measured, 8 = blocked (needs beings); 8+ placements away never came true in two turns (0 of 132).
  const t2k = (T, k) => k >= KCAP ? T[8] : k >= 8 ? 0 : T[k];
  // Two turns ahead ("plans"): the chance a set-up turns into points on a player's SECOND turn from now (not the next one),
  // measured on 4,920 real turns (2026-12-09, tools/tune-bestmove/calibrate2.js). Board tasks by common placements needed
  // now (0..8, 8 = 8+ or not by commons), for the opponent (their turn after next) and for you (your turn after next);
  // tasks needing beings ~ a flat rate; legends: LG2O / LG2M above.
  const T2O = [.2, .09, .07, .09, .046, .021, .01, .012, .04], T2M = [.08, .115, .056, .069, .031, .016, .01, .02, .02], T2C = [.104, .092];
  // Averages of the two-turn terms over the same real turns (the model uses the difference from average).
  const H2BAR = { eo: .361, lo: .114, em: .338, lm: .133 };
  // Expected points from claiming at most one task, highest value first.
  const bestOf = list => { let e = 0, miss = 1; for (const x of list.slice().sort((a, b) => b.v - a.v)) { e += miss * x.p * x.v; miss *= 1 - x.p; } return e; };

  function bestMove(pos, info, opts = {}) {
    const t0 = Date.now(), limit = opts.limit || 1500000, W = Object.assign({}, BMW, opts.W || {});
    const VAL = {}; for (const t of TASK_LIST) VAL[t.name] = t.value;
    const offer = (pos.offer || []).filter(t => TASKS[t]), next = info.next && TASKS[info.next] ? info.next : null;
    const flares = (info.flares || []).filter(i => FLARES[i]);
    REL = null; DISC_ANY = true;
    const s0 = initState(pos);
    // Fabricators in front of the players: what their formations on the board will summon. The opponent's come first and are certain; of
    // yours about 4 in 10 still stand a turn later (real games). Half a piece for the card itself, for later formations.
    const fabWorth = s => { const of = g => fabSpots(s.b, g).reduce((n, i) => { const v = s.b[i] * g; return n + (v === 2 ? .15 * W.pc : v === 1 ? W.up : (W.up + W.pc) + (v < 0 ? W.pc + (v < -1 ? W.up : 0) : 0)); }, .5 * W.pc); return (s.fab ? .3 * W.pc + .4 * of(1) : 0) - (s.ofab ? of(-1) : 0); };
    const count = s => { let mL = 0, oL = 0; const c = counts(s); for (const i of SQS) { if (s.b[i] === 3) mL++; else if (s.b[i] === -3) oL++; } return { ...c, mL, oL, ...(s.fab || s.ofab ? { fb: fabWorth(s) } : {}) }; };
    const NOGOAL = {};
    // Score, end trigger and draws at the end of the turn for a claim.
    const endOf = (s, c, claim) => {
      const me = (pos.myPoints || 0) + (claim ? VAL[claim] || 0 : 0) + c.mL - (s.pend ? 2 : 0), op = (pos.oppPoints || 0) + c.oL - (pos.oppPending ? 2 : 0);
      const kept = s.hand.filter(x => !CARD[x].legend).length + (s.pend ? 1 : 0), draws = Math.max(0, 3 - kept) + s.xd;
      const deck = deckNow(pos.deck, s), deckOut = pos.deck != null && pos.deck > 0 && draws >= deck;
      return { me, op, draws, drawn: deck == null ? draws : Math.min(draws, deck), deckOut, trig: !info.endTrig && !info.endTrigMine && !pos.lastTurn && (me >= 9 || op >= 9 || deckOut), deck, deckAfter: deck == null ? null : Math.max(0, deck - draws) };
    };
    // A returned Hell Hound is at the bottom of the deck: drawn at the end of this turn only when the whole deck is.
    const hhDrawn = (s, e) => !!s.hh && pos.deck != null && pos.deck > 0 && e.draws >= e.deck;
    // Opponent's chance of a usable flare (average over the flares they might hold) given your lead after the turn.
    const flareOpp = c => !flares.length ? 0 : flares.filter(i => c.mu - c.ou >= FLARES[i][2] || c.mn - c.on >= FLARES[i][3]).length / flares.length;
    const myFlare = (s, c) => s.flare >= 0 && (c.ou - c.mu >= FLARES[s.flare][2] || c.on - c.mn >= FLARES[s.flare][3]);
    // Flare strength: the opponent's expected flare value (average over the flares they might hold of the halves usable
    // after your turn) and the part that stays usable even if you gain 2 pieces back ("keep": a dominant flare position);
    // yours: the value of your own flare's usable halves.
    const flarePow = c => { if (!flares.length) return { pow: 0, keep: 0 }; let pow = 0, keep = 0; const du = c.mu - c.ou, dn = c.mn - c.on;
      for (const i of flares) { const F = FLARES[i], P = FLARE_POW[i] || [1, 1]; if (du >= F[2]) { pow += P[0]; if (du >= F[2] + 2) keep += P[0]; } if (dn >= F[3]) { pow += P[1]; if (dn >= F[3] + 2) keep += P[1]; } }
      return { pow: pow / flares.length, keep: keep / flares.length }; };
    const myFlarePow = (s, c) => { if (s.flare < 0) return 0; const F = FLARES[s.flare], P = FLARE_POW[s.flare] || [1, 1]; return (c.ou - c.mu >= F[2] ? P[0] : 0) + (c.on - c.mn >= F[3] ? P[1] : 0); };
    // Win chance from the lead and the expected gains on the turns left.
    // h = { m, o }: how much better (or worse) than average each side's set-up is for its turn after next (points), from the
    // two-turn plans; it counts in full on that turn and a share hz on each later turn (hard tasks on offer, nothing close:
    // fewer points per turn, so a lead lasts and stalling pays).
    // On the game's last turn only the final score and the tiebreakers count (L is then the plain score difference; before
    // 2026-12-22 it carried the material and cycled-cards terms, which could decide a tie). `te`: Time Elemental's extra turn,
    // still to be searched, may yet win. On your last turn with one opponent turn to come (final): fitted on 144 real ones,
    // log loss 0.227 -> 0.219; the best positions are then rated by the opponent's replies (see reply()).
    const final = !!info.endTrig && !pos.lastTurn, over = final || !!pos.lastTurn; // over: no turn of yours comes after this one
    const win = (L, tb, e, meNext, oppNext, h, te) => {
      const hm = h ? h.m : 0, ho = h ? h.o : 0, rM = Math.max(.3, W.MU + W.hz * hm), rO = Math.max(.3, W.MU + W.hz * ho);
      if (pos.lastTurn) return { P: L > 0 || (L === 0 && tb > 0) ? 1 : te ? .5 : 0, m: L + .3 * tb, Rm: 0, Ro: 0 };
      // A two-turn set-up counts in full on the turn after next and a share that fades by hz per turn after that
      // (2026-12-16: it used to add hz on EVERY later turn, so early in the game a set-up counted ~5 times over and
      // outweighed a being made ready for next turn; Alex, game 226 turn 2). Outcome fit 0.5857 vs 0.5859.
      const later = (R, d) => R >= 2 ? W.MU * (R - 1) + d * persist(R, W.hz) : 0;
      const one = (Rm, Ro) => { const m = L + (Rm ? meNext + later(Rm, hm) : 0) - (Ro ? oppNext + later(Ro, ho) : 0), sd = Math.max(.35, W.SIG * Math.sqrt(Rm + Ro));
        return { P: PHI((m + W.tb * tb) / sd), m, Rm, Ro, sd }; };
      if (final) { const m = L - .8 * oppNext - .3; return { P: PHI(m), m, Rm: 0, Ro: 1, sd: 1 }; }
      if (e.trig || info.endTrigMine) return one(1, 1);
      // Turns left (points still needed / points per turn, capped by the cards left in each deck) as a mix of the two
      // nearest whole numbers, so one card more or less in a deck (a discard action) can't swing a whole turn
      // (2026-12-16: before, rounding up made a turn-1 discard action look like it cost the opponent a turn).
      const mix = c => { const v = Math.max(1, c + .5), k = Math.floor(v), fr = v - k; return fr < 1e-9 ? [[k, 1]] : [[k, 1 - fr], [k + 1, fr]]; };
      const cap = (A, C) => !C ? A : A.flatMap(([a, w]) => C.map(([c, u]) => [Math.max(1, Math.min(a, c)), w * u]));
      // Turns until a deck runs out: cards left / 1.15 beings drawn per turn on average, spread by how much the draws vary
      // (sd 0.81 a turn: 0.7 × √turns), so far from the end one card more or less barely moves it (2026-12-16).
      const mixD = d => { const c = d / DECK_RATE, sd = DECK_SD * Math.sqrt(c); if (sd < .3) return mix(c); const v = Math.max(1, c + .5), out = []; let tot = 0;
        for (let k = Math.max(1, Math.floor(v - 2.5 * sd)); k <= Math.floor(v + 2.5 * sd); k++) { const w = PHI((k + 1 - v) / sd) - PHI((k - v) / sd); if (w > 1e-4) { out.push([k, w]); tot += w; } }
        return out.map(([k, w]) => [k, w / tot]); };
      const KO = cap(oppNext >= 9 - e.op ? [[1, 1]] : mix(Math.max(0, 9 - e.op - oppNext) / rO).map(([k, w]) => [1 + k, w]), info.oppDeck != null ? mixD(info.oppDeck) : null);
      const KM = cap(mix(Math.max(0, 9 - e.me - meNext) / rM).map(([k, w]) => [1 + k, w]), e.deckAfter != null ? mixD(e.deckAfter) : null);
      let P = 0, m = 0, Rm = 0, Ro = 0, best = null, bw = -1;
      for (const [ko, wo] of KO) for (const [km, wm] of KM) { const w = wo * wm, r = ko <= km ? one(ko, ko + 1) : one(km + 1, km + 1);
        P += w * r.P; m += w * r.m; Rm += w * r.Rm; Ro += w * r.Ro; if (w > bw) { bw = w; best = r; } }
      // Rm/Ro reported as the most likely whole numbers; the average ones in RmA/RoA.
      return { P, m, Rm: best.Rm, Ro: best.Ro, RmA: Rm, RoA: Ro, sd: best.sd };
    };
    const tbOf = c => c.mu !== c.ou ? Math.sign(c.mu - c.ou) : Math.sign(c.mn - c.on);
    const cl4 = v => Math.max(-4, Math.min(4, v));
    const matOf = c => pos.lastTurn ? 0 : final ? .1 * cl4(c.mu - c.ou) + .06 * cl4(c.mn - c.on) : W.up * (c.mu - c.ou) + W.pc * (c.mn - c.on) + (c.fb || 0);
    // Quick score for every end position: score, trigger, flare exposure, material; average next turns.
    // The opponent's expected task points next turn, from the board alone (cheap enough for every end position).
    // Also their set-ups for the turn after (two-turn plans), so that positions that break them up get a full rating.
    const oppTaskQuick = (b, claim, pf) => { const l1 = [], l2 = [];
      for (const t of claim ? [...offer.filter(t => t !== claim), ...(next ? [next] : [])] : offer) {
        const v = VAL[t] || 0; if (COLOR_T[t]) { l1.push({ p: colorP(b, -1, t, 't1'), v }); l2.push({ p: colorP(b, -1, t, 'o2'), v }); continue; }
        const k = BM_BASE[t] != null && !/Isolation|Rainbow|Red Legends|Green Legends/.test(t) ? null : placementsFor(b, -1, t);
        l1.push({ p: k == null ? condP(t, pSum0) : pTask(k, pf, t), v }); l2.push({ p: k == null ? T2C[0] : t2k(T2O, k), v }); }
      return bestOf(l1) + W.hT * (bestOf(l2) - H2BAR.eo); };
    const quick = (s, c, claim) => { const e = endOf(s, c, claim), pf = flareOpp(c); const w = win(e.me - e.op + matOf(c), tbOf(c), e, .7, (s.al ? AL_F.b : 1) * .9 + .5 * pf); return w.P + .002 * w.m; };

    const trailOf = s => { const t = []; for (let x = s; x; x = x.par) t.push(x); return t.reverse(); };
    // Did this line summon Time Elemental (its extra turn follows this turn)?
    const teLine = s => { if (opts.noTE) return false; for (let x = s; x; x = x.par) if (x.lab && x.lab[0] === 'summon' && x.lab[1] === TE_N) return true; return false; };
    const teHeld = !opts.noTE && ((pos.hand || []).includes(TE_N) || pos.pending === TE_N);
    const oppB = info.oppBeings || [], oppL = info.oppLegs || [], myPool = info.myPool || [];
    // Opponent's chance to summon anything next turn, from the board at the start of this turn (for the quick pass only).
    const pSumOf = (b, pf) => 1 - [...oppL.map(([n, ph]) => ph * legNext(patternGap(b, -1, n), pf)), ...oppB.map(([n, ph]) => ph * pReady(readyCost(b, -1, n), pf, 0)),
      ...(info.oppPend ? [pReady(readyCost(b, -1, info.oppPend), pf, 0)] : [])].reduce((m, p) => m * (1 - p), 1);
    const pSum0 = pSumOf(s0.b, 0);
    const extraTurn = (x, ms, lim) => {
      const s = x.s, c = count(s), e = endOf(s, c, x.claim), board = {};
      for (const i of SQS) if (s.b[i]) board[xy(i).join(',')] = s.b[i];
      const offerAfter = x.claim ? [...offer.filter(t => t !== x.claim), ...(next ? [next] : [])] : offer.slice();
      const pool = myPool.filter(n => !s.hand.includes(n) && n !== s.pend && n !== s.frozen && n !== TE_N && !(s.hh && n === 'Hell Hound') && !x.trail.some(t => t.lab && t.lab[0] === 'discard' && t.lab[1] === n));
      if (hhDrawn(s, e)) pool.push('Hell Hound');
      const known = e.draws >= pool.length, hand = [...s.hand, ...(known ? pool : [])];
      const p2 = { board, gateway: s.gw >= 0 ? xy(s.gw).join(',') : null, hand, pending: s.pend, frozen: s.frozen, discard: s.disc.slice(), flare: s.flare, actions: 2, first: false,
        offer: offerAfter, myPoints: (pos.myPoints || 0) + (x.claim ? VAL[x.claim] || 0 : 0), oppPoints: pos.oppPoints || 0, oppPending: pos.oppPending, lastTurn: !!pos.lastTurn,
        deck: e.deckAfter, supply: { myNL: s.sup[0], myL: s.sup[1], opNL: s.sup[2], opL: s.sup[3] } };
      const i2 = { ...info, next: x.claim ? null : info.next, endTrigMine: !info.endTrig && (e.trig || !!info.endTrigMine), myPool: known ? [] : pool };
      // Cards still to be drawn: the chance each can be summoned right away on the extra turn (as for a next turn).
      const pD = known || !pool.length ? 0 : Math.min(1, e.draws / pool.length);
      const bonus = known ? 0 : W.meS * pool.reduce((a, n) => a + pD * pReady(readyCost(s.b, 1, n), 0, CARD[n].legend ? 1 : 0) * (CARD[n].rank === 2 ? .7 : .5), 0);
      try { const r = bestMove(p2, i2, { limit: lim, ms, noTE: true, noPv: true, replyTop: 1, mBonus: bonus, W: opts.W }); return r && r.best ? { ...r, known, bonus } : null; } catch (err) { if (opts.log) opts.log('extra turn', err.message); return null; }
    };
    let done = 0, pickN = 0;
    // Previews of what each side's cards could do next turn from an end position (see preview()): your kept cards; the
    // opponent's possible cards weighted by the chance they hold each. Only cards within 1.5 actions of their pattern.
    const pvCache = new Map();
    let pvSup = null; // the end position's supply, seen from the side previewed
    const pvOf = (b, sg, n, offerAfter) => { const sp = sg > 0 ? pvSup : [pvSup[2], pvSup[3], pvSup[0], pvSup[1]], k = sg + n + b.join('') + offerAfter.join() + sp.join();
      let r = pvCache.get(k); if (!r) { r = preview(b, sg, n, offerAfter, 12000, sp); pvCache.set(k, r); } return r; };
    const previewSides = (s, offerAfter) => {
      const b = s.b, me = { task: 0, kill: 0, leg: 0 }, op = { pT: 0, eT: 0, pK: 0 }; let qT = 1; pvSup = s.sup;
      for (const n of new Set([...s.hand, ...(s.pend ? [s.pend] : [])])) { if (!CARD[n] || readyCost(b, 1, n) > 1.5) continue; const r = pvOf(b, 1, n, offerAfter); if (!r.n) continue;
        if (r.task > me.task) { me.task = r.task; me.taskBy = n; } if (r.kill > me.kill) { me.kill = r.kill; me.killBy = n; } me.leg = Math.max(me.leg, r.leg); }
      for (const [n, ph] of [...oppB, ...oppL, ...(info.oppPend ? [[info.oppPend, 1]] : [])]) { if (!CARD[n] || readyCost(b, -1, n) > 1.5) continue; const r = pvOf(b, -1, n, offerAfter); if (!r.n) continue;
        if (r.task > 0) qT *= 1 - ph; if (ph * r.task > op.eT) { op.eT = ph * r.task; op.taskBy = n; op.taskV = r.task; } op.pK += ph * r.kill; (op.L || (op.L = [])).push([ph, r.kill, r.kl, n]); if (r.kill > (op.killMax || 0)) { op.killMax = r.kill; op.killBy = n; } }
      op.pT = 1 - qT; return { me, op };
    };
    const full = (x, withPv) => {
      x.trail = trailOf(x.s);
      const s = x.s, b = s.b, c = count(s), e = endOf(s, c, x.claim), pf = flareOpp(c), fp = flarePow(c);
      // Opponent next turn.
      const offerAfter = x.claim ? [...offer.filter(t => t !== x.claim), ...(next ? [next] : [])] : offer.slice();
      const pv = withPv ? previewSides(s, offerAfter) : null;
      const legs = oppL.map(([n, ph]) => { const cost = readyCost(b, -1, n), gap = patternGap(b, -1, n); return { n, ph, cost, gap, p: ph * legNext(gap, pf) }; }).sort((a, b) => b.p - a.p);
      const pLegRaw = 1 - legs.reduce((m, l) => m * (1 - l.p), 1), pLeg = calib(pLegRaw, CAL.leg);
      const teO = legs.find(l => l.n === TE_N), pTEo = teO ? teO.p : 0;
      const beings = oppB.map(([n, ph]) => { const cost = readyCost(b, -1, n); return { n, ph, cost, p: ph * pReady(cost, pf, 0) }; }).sort((a, b) => b.p - a.p);
      const pBeing = calib(1 - beings.reduce((m, l) => m * (1 - l.p), 1), CAL.being);
      const pend = info.oppPend ? { n: info.oppPend, cost: readyCost(b, -1, info.oppPend) } : null; if (pend) pend.p = pReady(pend.cost, pf, 0);
      const pSum = 1 - (1 - pLeg) * (1 - pBeing) * (1 - (pend ? pend.p : 0));
      const oppHeld = [...oppB, ...oppL, ...(info.oppPend ? [[info.oppPend, 1]] : [])];
      const oppTasks = offerAfter.map(t => { if (COLOR_T[t]) return { t, k: null, p: colorP(b, -1, t, 't1'), v: VAL[t] || 0, why: colorWhy(b, -1, t) };
        if (SUMMON_T[t]) return { t, k: null, p: summonP(b, -1, t, oppHeld, false), v: VAL[t] || 0, why: summonWhy(b, -1, t, oppHeld) };
        const k = BM_BASE[t] != null && !/Isolation|Rainbow|Red Legends|Green Legends/.test(t) ? null : placementsFor(b, -1, t); let p = k == null ? condP(t, pSum) : pTask(k, pf, t);
        if (t === 'End of Legends') p = c.mL ? condP(t, pSum) : c.mu >= 2 ? .3 * condP(t, pSum) : 0; if (t === 'Legendary Summoning') p = Math.min(.9, .8 * pLeg); return { t, k, p, v: VAL[t] || 0 }; });
      const eTask0 = calib(bestOf(oppTasks), CAL.oTask), eTask = pv ? Math.max(0, PV.o[0] + PV.o[1] * eTask0 + PV.o[2] * pv.op.pT + PV.o[3] * pv.op.eT + PV.o[4] * pv.op.pK) : eTask0, pendP = pend ? pend.p : 0;
      // Threats to your pieces (2026-12-16, Alex: worst cases count a little, since they may not hold the card): from the
      // previews, the expected damage of the WORST card the opponent holds (see threatOf). Positions without previews count as average.
      const thr = pv ? threatOf(pv.op.L || []) : null, thk = thr || { kx: KBAR.x, kl: KBAR.l }, risk = (W.kL || 0) * thk.kl + (W.kX || 0) * thk.kx;
      // Everfrost Sentinel downgraded this turn (s.al): the opponent has 1 less action next turn (AL_F).
      const fT = s.al ? AL_F.t : 1, fL = s.al ? AL_F.l : 1, fB = s.al ? AL_F.b : 1;
      const oppNext = W.oTask * eTask * fT + (W.oLeg * pLeg + W.TE * pTEo + W.oPend * pendP) * fL + W.oBeing * pBeing * fB + W.oFlare * fp.pow + W.oKeep * fp.keep + risk * fB;
      // You on your next turn (after the opponent's: discounted).
      // Your cards next turn. At the end of the turn the hand is refilled to 3 beings, 2 legends and 1 flare (rulebook), so
      // legends and a flare played this turn come back as random ones. With a discard action this turn, any cards still in
      // hand may also go back to the bottoms of their decks to be replaced (real games: 314 of 318 discard actions returned
      // cards, about 3 each, mostly legends): a card goes back when a random replacement is worth more on this board.
      const cardVal = (n, src) => { const cd = CARD[n]; return src === 'pending' ? 2.5 : n === TE_N ? 1.6 + W.TE : cd.legend ? 1.6 : cd.rank === 2 ? .7 : .5; };
      const cardP = n => { const cd = CARD[n]; if (cd.legend) { const gap = patternGap(b, 1, n); return { gap, cost: readyCost(b, 1, n), p: OWN_L[gapKey(gap)[1]] || 0 }; } const cost = readyCost(b, 1, n); return { cost, p: ownB(b, n, cost) }; };
      const discN = x.trail.filter(t => t.lab && t.lab[0] === 'discard').map(t => t.lab[1]);
      const pool0 = myPool.filter(n => !s.hand.includes(n) && n !== s.pend && n !== s.frozen && !discN.includes(n) && !(s.hh && n === 'Hell Hound'));
      if (hhDrawn(s, e)) pool0.push('Hell Hound');
      const legPool = oppL.map(([n]) => n).filter(n => CARD[n] && !s.hand.includes(n) && n !== s.pend);
      const flPool = FLARES.map((f, i) => i).filter(i => i !== pos.flare && i !== s.flare);
      const flPowOf = i => { const F = FLARES[i], P = FLARE_POW[i] || [1, 1]; return (c.ou - c.mu >= F[2] ? P[0] : 0) + (c.on - c.mn >= F[3] ? P[1] : 0); };
      const avg = (xs, f) => xs.length ? xs.reduce((a, y) => a + f(y), 0) / xs.length : 0;
      const rB = avg(pool0, n => cardP(n).p * cardVal(n)), rL = avg(legPool, n => cardP(n).p * cardVal(n)), rF = avg(flPool, flPowOf);
      // Long-term worth of a card kept (ltOf) and of a random replacement; a returned card may come back later (RET_BACK).
      // (The stage leaves out a returned Hell Hound: one card more at the bottom doesn't make it an earlier stage of the game.)
      const stg = ltStage(e.deckAfter == null ? null : Math.max(0, e.deckAfter - (s.hh || 0))), ltB = avg(pool0, n => ltOf(n, stg)), ltL = avg(legPool, n => ltOf(n, stg)), wLT = W.lt || 0;
      const ret = { b: [], l: [], f: false };
      // A rated move (the move actually played) brings its own returns, so it is scored exactly like the search's lines.
      if (x.ret) { ret.b = x.ret.b.filter(n => s.hand.includes(n)); ret.l = x.ret.l.filter(n => s.hand.includes(n)); ret.f = !!x.ret.f && s.flare >= 0; }
      else if (s.du && !opts.rate) {
        // Legends and the flare (2026-12-16, Alex: when discarding, players almost always send their legends back except
        // Time Elemental or one they are very close to, and their flare to dig for one with lower thresholds). Real discard
        // actions: 77% of legends returned (Time Elemental 2%; only commons missing from the pattern: 36–50%), 76% of flares
        // (both thresholds summing to 10: 91%, 7: 43%). A legend's worth = its value × (2 × chance next turn from the board +
        // 2 × its chance to be summoned within 3 own turns at this stage, CARD_LT); sent back unless worth more than the
        // average legend it could be replaced by + RET_LM (the fresh draws are the point of the discard action). A flare's
        // worth = each half's power × 0.5 per piece still short; sent back unless worth more than the average other flare +
        // RET_FM. Agreement with the real choices: legends 81% (returning every one but Time Elemental: 84%), flares 77% (returning every flare: 76%).
        const legW = n => cardVal(n) * (2 * cardP(n).p + 2 * ((CARD_LT[n] || [0, 0, 0])[stg] || 0));
        const flW = i => { const F = FLARES[i], P = FLARE_POW[i] || [1, 1]; return P[0] * .5 ** Math.max(0, F[2] - (c.ou - c.mu)) + P[1] * .5 ** Math.max(0, F[3] - (c.on - c.mn)); };
        const legAvg = avg(legPool, legW);
        for (const n of s.hand) { const L = CARD[n].legend; if (L ? !legPool.length : !pool0.length) continue;
          if (L) { if (legW(n) <= legAvg + RET_LM) ret.l.push(n); continue; }
          const keep = W.meS * cardP(n).p * cardVal(n) + wLT * ltOf(n, stg), back = W.meS * rB + wLT * (ltB + RET_BACK.b * (ltOf(n, stg) - ltB));
          if (keep + 1e-9 < back) ret.b.push(n); }
        if (s.flare >= 0 && flPool.length && flW(s.flare) <= avg(flPool, flW) + RET_FM) ret.f = true;
      }
      const hand = s.hand.filter(n => !ret.b.includes(n) && !ret.l.includes(n));
      const newFl = s.flare < 0 || ret.f;
      const myFl = newFl ? avg(flPool, i => myFlare({ flare: i }, c) ? 1 : 0) : myFlare(s, c) ? 1 : 0, myFlP = newFl ? rF : myFlarePow(s, c);
      const kept = [...hand.map(n => ({ n, src: 'hand' })), ...(s.pend ? [{ n: s.pend, src: 'pending' }] : [])];
      // Returned cards go to the BOTTOM of their decks, so the replacements drawn now come from the rest (before 2026-12-16
      // they could be redrawn at once, which made throwing away a hard-to-summon card look like it improved the draws).
      const pool = pool0.filter(n => !ret.b.includes(n)), legPoolD = legPool.filter(n => !ret.l.includes(n)), nB = e.drawn + ret.b.length, nL = Math.max(0, 2 - hand.filter(n => CARD[n].legend).length);
      const pDraw = pool.length ? Math.min(1, nB / pool.length) : 0, pDrawL = legPoolD.length ? Math.min(1, nL / legPoolD.length) : 0;
      const ltBD = avg(pool, n => ltOf(n, stg)), ltLD = avg(legPoolD, n => ltOf(n, stg));
      // The hand's long-term worth: cards kept + replacements drawn (+ what returned cards may bring back later).
      const ltM = kept.reduce((a, k) => a + ltOf(k.n, stg), 0) + Math.min(nB, pool.length) * ltBD + Math.min(nL, legPoolD.length) * ltLD
        + (s.hh ? RET_BACK.b * ltOf('Hell Hound', stg) : 0) + ret.b.reduce((a, n) => a + RET_BACK.b * (ltOf(n, stg) - ltB), 0) + ret.l.reduce((a, n) => a + RET_BACK.l * (ltOf(n, stg) - ltL), 0), ltT = over ? 0 : wLT * (ltM - LTBAR);
      const mine = [...kept.map(k => ({ ...k, ph: 1 })), ...pool.map(n => ({ n, src: 'draw', ph: pDraw })), ...(pDrawL ? legPoolD.map(n => ({ n, src: 'draw', ph: pDrawL })) : [])].map(k => {
        const q = cardP(k.n);
        return { ...k, cost: q.cost, val: cardVal(k.n, k.src), ...(q.gap ? { gap: q.gap } : {}), p: k.ph * q.p };
      }).sort((a, b) => b.p * b.val - a.p * a.val);
      const eBeing = mine.length ? mine[0].p * mine[0].val + (mine[1] ? .5 * mine[1].p * mine[1].val : 0) : 0;
      const mySum = 1 - mine.reduce((m, k) => m * (1 - k.p), 1);
      const myHeld = mine.map(k => [k.n, k.ph]);
      const myTasks = offerAfter.map(t => { const k = COLOR_T[t] || SUMMON_T[t] || BM_BASE[t] != null && !/Isolation|Rainbow|Red Legends|Green Legends/.test(t) ? null : placementsFor(b, 1, t); const o = oppTasks.find(z => z.t === t);
        const p0 = COLOR_T[t] ? colorP(b, 1, t, 't1') : SUMMON_T[t] ? summonP(b, 1, t, myHeld, true) : k == null ? condP(t, mySum) : pTask(k, myFl * .8, t);
        return { t, k, p: p0 * .7 * (1 - .8 * o.p), v: VAL[t] || 0, why: COLOR_T[t] ? colorWhy(b, 1, t) : SUMMON_T[t] ? summonWhy(b, 1, t, myHeld) : '' }; });
      const eTaskMe0 = calib(bestOf(myTasks), CAL.meTask), eTaskMe = pv ? Math.max(0, PV.m[0] + PV.m[1] * eTaskMe0 + PV.m[2] * pv.me.task + PV.m[3] * pv.me.kill + PV.m[4] * pv.me.leg) : eTaskMe0, meNext = W.meS * (eBeing + W.meTask * eTaskMe) + W.meFl * myFlP + (s.flare >= 0 || (newFl && flPool.length) ? W.meHold : 0);
      // Two turns ahead: tasks each side is building toward (or that you just broke up), legends taking shape.
      const tk = t => BM_BASE[t] != null && !/Isolation|Rainbow|Red Legends|Green Legends/.test(t) ? null : placementsFor(b, -1, t);
      const plansO = offerAfter.map(t => { if (COLOR_T[t]) return { t, k: null, p: colorP(b, -1, t, 'o2'), v: VAL[t] || 0, why: colorWhy(b, -1, t) }; const k = tk(t); return { t, k, p: k == null ? T2C[0] : t2k(T2O, k), v: VAL[t] || 0 }; });
      const plansM = offerAfter.map(t => { if (COLOR_T[t]) return { t, k: null, p: colorP(b, 1, t, 'm2'), v: VAL[t] || 0, why: colorWhy(b, 1, t) }; const k = BM_BASE[t] != null && !/Isolation|Rainbow|Red Legends|Green Legends/.test(t) ? null : placementsFor(b, 1, t); return { t, k, p: k == null ? T2C[1] : t2k(T2M, k), v: VAL[t] || 0 }; });
      const e2o = bestOf(plansO), e2m = bestOf(plansM);
      const l2o = 1 - legs.reduce((m, l) => m * (1 - l.ph * LG2O[gapKey(l.gap)[1]]), 1);
      const myLegs = kept.filter(k => CARD[k.n].legend).map(k => ({ n: k.n, cost: readyCost(b, 1, k.n), gap: patternGap(b, 1, k.n) }));
      const l2m = 1 - myLegs.reduce((m, l) => m * (1 - LG2M[gapKey(l.gap)[1]]), 1);
      // Time Elemental taking shape (theirs: only as likely as them holding it; yours: in hand), "just in case".
      const te2o = teO ? teO.ph * LG2O[gapKey(teO.gap)[1]] : 0, teM = myLegs.find(l => l.n === TE_N), te2m = teM ? LG2M[gapKey(teM.gap)[1]] : 0;
      const h = { o: W.hT * (e2o - H2BAR.eo) + W.hL * (l2o - H2BAR.lo) + W.TE * te2o, m: W.hT * (e2m - H2BAR.em) + W.hL * (l2m - H2BAR.lm) + W.TE * te2m };
      // Cards played or discarded are replaced at the end of the turn: a little for the fresh options (the deck running out is in the end-of-game estimate).
      // Only cards the deck still holds: a second card played when one empties the deck isn't replaced, so it's one fewer for
      // your last turn (2026-12-22, Alex; before, both the bonus and the chance to draw each card counted it as replaced).
      // (Beings sent back with the discard action aren't counted here: what they bring is judged by the cards drawn instead.)
      const draws = Math.min(x.ovr && x.ovr.draws != null ? x.ovr.draws : e.draws, e.deck == null ? 99 : e.deck), dsc = x.disc != null ? x.disc : s.du ? 1 : 0;
      // The discard action's own draw counts less than a draw after a summon (2026-12-16, Alex: an early discard action
      // gives up initiative on the board): fitted separately on real turns, 0.12 against 0.21 (most draws follow a summon,
      // so the flow weight alone credited a discard action with a summon's momentum).
      const flow = over ? 0 : W.flow * Math.min(3, Math.max(0, draws - dsc)) + (W.flowD ?? W.flow) * Math.min(dsc, draws);
      if (x.ovr && x.ovr.trig != null) e.trig = x.ovr.trig;
      // Summon spots (2026-12-16): how many places each card could be summoned from right now on this board, log(1 + n),
      // summed over your cards (drawn ones by the chance of drawing them) minus the same for the cards the opponent might hold
      // (by the chance they hold each). Of the board features tried (coloured squares, shapes, contact with enemy pieces,
      // central squares, isolated pieces), only this one improved the outcome fit.
      let spM = 0, spO = 0, spMn = 0, spOn = 0;
      for (const k of mine) { const n0 = spotCount(b, 1, k.n)[0]; spM += k.ph * Math.log1p(n0); if (k.src !== 'draw') spMn += n0; }
      for (const [n, ph] of [...oppB, ...oppL, ...(info.oppPend ? [[info.oppPend, 1]] : [])]) { const n0 = spotCount(b, -1, n)[0]; spO += ph * Math.log1p(n0); spOn += ph * n0; }
      const spT = over ? 0 : (W.spots || 0) * (spM - spO), L = e.me - e.op, mat = matOf(c) + flow, teL = teLine(s), w = win(L + mat + spT + ltT + (over ? 0 : opts.mBonus || 0) + (teL && !pos.lastTurn ? W.MU + W.TE : 0), tbOf(c), e, meNext, oppNext, h, teL);
      if (pos.lastTurn) w.m += .02 * cl4(c.mu - c.ou) + .002 * cl4(c.mn - c.on); if (over && dsc) w.m -= .02; // (a discard action does nothing for you now)
      if (opts.progress && !(++done % 10)) opts.progress({ phase: 'eval', done, of: pickN });
      return { ...x, P: w.P, m: w.m, f: { me: e.me, op: e.op, L, claim: x.claim, claimV: x.claim ? VAL[x.claim] || 0 : 0, trig: e.trig, deckOut: e.deckOut, draws: e.draws, Rm: w.Rm, Ro: w.Ro,
        offerAfter, oppTasks, oppLegs: legs.slice(0, 4), pLeg, oppBeings: beings.slice(0, 4), pBeing, oppPend: pend, pf, fpow: fp.pow, fkeep: fp.keep, myFlP, oppNext, mine: mine.slice(0, 5), myTasks, myFl, meNext, mat: mat - flow, flow, h, plansO, plansM, e2o, e2m, l2o, l2m, myLegs, pTEo, te2o, te2m, pv, thr, risk, al: s.al || 0, spT, spM, spO, spMn, spOn, ltM, ltT, eTask0, eTaskMe0, teO: teO ? { cost: teO.cost, ph: teO.ph, gap: teO.gap } : null,
        counts: { mn: c.mn, mu: c.mu, on: c.on, ou: c.ou, mL: c.mL, oL: c.oL }, flareKept: s.flare >= 0 && !ret.f, actLeft: s.act, ret: ret.b.length || ret.l.length || ret.f ? { b: ret.b, l: ret.l, f: ret.f ? s.flare : null } : null,
        raw: { spM, spO, ltM, pLegRaw, mL: c.mL, ...(thr ? { kx: thr.kx, kl: thr.kl } : {}), ...(pv ? { pvT: pv.me.task, pvK: pv.me.kill, pvL: pv.me.leg, pvOT: pv.op.pT, pvOE: pv.op.eT, pvOK: pv.op.pK, pvOLst: (pv.op.L || []).filter(q => q[1] > 0).map(q => [+q[0].toFixed(3), q[1], q[2]]) } : {}), eTask0, eTaskMe0, eBeing, eTaskMe, eTaskOpp: eTask, eTaskOppRaw: bestOf(oppTasks), eTaskMeRaw: bestOf(myTasks), myFl, hold: s.flare >= 0 || (newFl && flPool.length) ? 1 : 0, pLeg, pBeing, pf, fpow: fp.pow, fkeep: fp.keep, myFlP, pendP, me: e.me, op: e.op, deckAfter: e.deckAfter, trig: e.trig, tb: tbOf(c), up: c.mu - c.ou, pc: c.mn - c.on, draws: Math.min(3, draws), e2o, e2m, l2o, l2m } } };
    };
    // The end of the turn, in the shape the checker's "Show how" uses.
    const endInfo = x => {
      const s = x.s, c = count(s), e = endOf(s, c, x.claim), ok = offer.filter(t => TASKS[t](s)), R0 = x.f && x.f.ret || null;
      return { task: x.claim, claim: x.claim ? VAL[x.claim] || 0 : 0, myTasks: pos.myPoints || 0, oppTasks: pos.oppPoints || 0, mineL: c.mL, oppL: c.oL, myPend: s.pend || null, oppPend: !!pos.oppPending,
        me: e.me, op: e.op, lastTurn: !!pos.lastTurn, win: e.me > e.op || (e.me === e.op && tbOf(c) > 0), deck: e.deck, hh: s.hh || 0, draws: e.draws, deckOut: e.deckOut, ends: e.trig,
        met: TASK_LIST.filter(t => TASKS[t.name] && TASKS[t.name](s)).map(t => t.name), offerMet: ok, counts: c, act: s.act, hand: s.hand.filter(n => !(R0 && (R0.b.includes(n) || R0.l.includes(n)))), frozen: s.frozen, flare: R0 && R0.f != null ? -1 : s.flare, sup: s.sup.slice(), ret: R0 };
    };
    // Your last turn, with the opponent's last turn to come (2026-12-22, Alex): what counts is how many of the hands they could
    // hold win the game for them. The same hands (drawn from what you could know: info.oppBeings / oppLegs / flares, as many
    // cards as they hold) are tried on every position with the checker's search (goal: win, tiebreakers included). On 144 real
    // last-but-one turns, whenever the real hand could win by this search the opponent did win (98 of 98), and when it
    // couldn't they never did. A hand the search can't settle within REPLY_LIM counts as a win for them 1 time in 4 (as in real
    // games). 20% of the plain rating stays in: log loss 0.227 -> about 0.2.
    const REPLY_N = 24, REPLY_LIM = 30000, REPLY_SCREEN = 3000, REPLY_MORE = 500000; // (9 in 10 of the real wins were found within 3,000 positions)
    let hands = null; const replyHands = () => { if (hands) return hands; let sd = (hash(s0)[0] % 2147483646) + 1; const rnd = () => (sd = sd * 48271 % 2147483647) / 2147483647;
      const pick = (xs, n) => { const a = xs.slice(), o = []; while (o.length < n && a.length) o.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return o; };
      const N = info.oppN || { b: info.oppPend ? 2 : 3, l: 2, f: 1 }, B = oppB.map(x => x[0]).filter(n => CARD[n]), Lg = oppL.map(x => x[0]).filter(n => CARD[n]);
      return hands = Array.from({ length: REPLY_N }, () => ({ hand: [...pick(B, N.b), ...pick(Lg, N.l)], flare: N.f && flares.length ? pick(flares, 1)[0] : -1 })); };
    const reply = (x, n, lim = REPLY_LIM) => { // tries hands up to the n-th; x.rp = { n, w: hands that win for the opponent, u: not settled }
      const res = x.rh || (x.rh = []), s = x.s, board = {}; // res: per hand [true / false / null, the limit it was tried with]
      for (const i of SQS) if (s.b[i]) board[xy(i).join(',')] = -s.b[i];
      const p2 = { board, gateway: info.oppGate || null, pending: info.oppPend || null, frozen: info.oppFrozen || null, discard: info.oppDiscard || [], actions: 2 - (s.al || 0), first: false,
        offer: x.claim ? [...offer.filter(t => t !== x.claim), ...(next ? [next] : [])] : offer, myPoints: pos.oppPoints || 0, oppPoints: (pos.myPoints || 0) + (x.claim ? VAL[x.claim] || 0 : 0), oppPending: !!s.pend, lastTurn: true, deck: null,
        supply: { myNL: s.sup[2], myL: s.sup[3], opNL: s.sup[0], opL: s.sup[1] } };
      const d0 = DISC_ANY; for (let k = 0; k < n; k++) if (!res[k] || (res[k][0] === null && res[k][1] < lim)) res[k] = [solve({ ...p2, ...replyHands()[k] }, { lead: true }, { limit: lim, bits: 17 }).ok, lim];
      // Hands still open get a longer try, up to REPLY_MORE positions for the lot (a count, not a time, so ratings stay repeatable).
      if (lim === REPLY_LIM) for (let k = 0, left = REPLY_MORE; k < n && left > 0; k++) if (res[k][0] === null && res[k][1] < 1e5) { const q = solve({ ...p2, ...replyHands()[k] }, { lead: true }, { limit: 1e5, bits: 18 }); left -= q.nodes; res[k] = [q.ok, 1e5]; }
      const rp = x.rp = { n: res.length, w: res.filter(q => q[0]).length, u: res.filter(q => q[0] === null).length };
      REL = null; DISC_ANY = d0; if (x.P0 == null) x.P0 = x.P; x.P = .2 * x.P0 + .8 * (1 - (rp.w + .25 * rp.u) / rp.n); x.f = { ...x.f, reply: { ...rp } }; };
    // Rate given end positions only (no search): used by tools/tune-bestmove.js.
    if (opts.rate) return opts.rate.map(r => { const x = full({ s: r.s, claim: r.claim || null, ovr: r.ovr, disc: r.disc, ret: r.ret }, !opts.noPv); if (final && !opts.noReply) reply(x, REPLY_N); if (opts.endInfo) x.end = endInfo(x); return x; });
    /* 1. Every end of turn: keep the best few of each plan (which cards, flare, claim, trigger). Each state points to the one
       before it (par), so the line that led to a position can be read back. */
    let seen = new Seen(opts.bits || (limit > 3e6 ? 24 : 22)), nodes = 0, ends = 0, complete = false, mode = 'all', beamW = 0, beamP = 0, seeds = 0, stopWhy = '', sawTE = false;
    // Each plan keeps its best KEEP end positions by the quick rating; PER of them get the full rating, or more when every way to
    // play the turn was searched (the quick rating leaves out e.g. breaking the opponent's legend patterns: game 226 turn 16).
    const groups = new Map(), PER = 6, KEEP = 40, KEEP_Q = 120, LIMIT = {};
    const sigOf = (s, claim, trig) => { const p = []; let n = 0; for (let x = s; x; x = x.par) { const l = x.lab; if (!l) continue; if (l[0] === 'place') n++; else p.push(l[0] === 'flare' ? 'flare' : l[0] + ':' + l[1]); } p.sort(); return p.join('|') + '|P' + n + '|C:' + (claim || '') + '|E' + (trig ? 1 : 0); };
    // Quick estimate of your own beings' next turn: the best kept being's chance (by its pattern cost on the board) × value,
    // + half the second best (as eBeing in the full rating, without draws). QB_LO + meS × it replaces the flat 0.7.
    const QB_MAX = .52 * .7 * 1.5, QB_LO = .45;
    const quickBeings = s => { let a = 0, b2 = 0; for (const n of s.pend ? [...s.hand, s.pend] : s.hand) { const cd = CARD[n]; if (cd.legend) continue;
        const v = ownB(s.b, n, readyCost(s.b, 1, n)) * (n === s.pend ? 2.5 : cd.rank === 2 ? .7 : .5); if (v > a) { b2 = a; a = v; } else if (v > b2) b2 = v; }
      return Math.min(QB_MAX, a + .5 * b2); };
    // Records an end position; returns its best quick margin (for the beam).
    const consider = s => {
      ends++; const c = count(s); let bestM = -99; if (teHeld && !sawTE && teLine(s)) sawTE = true; const bk = s.b.join(''); // same rating and same board = the same end position
      for (const claim of [null, ...offer.filter(t => TASKS[t](s))]) {
        const e = endOf(s, c, claim), pf = flareOpp(c), fq = flarePow(c), teL = teLine(s), L0 = e.me - e.op + matOf(c) + (teL && !pos.lastTurn ? W.MU + W.TE : 0), oN = (s.al ? AL_F.b : 1) * (.5 + oppTaskQuick(s.b, claim, pf)) + W.oFlare * fq.pow + W.oKeep * fq.keep,
          w = win(L0, tbOf(c), e, .7, oN, null, teL), v = w.P + .002 * w.m, sig = sigOf(s, claim, e.trig);
        if (w.m > bestM) bestM = w.m;
        let g = groups.get(sig); if (!g) groups.set(sig, g = []);
        const kq = dfsRun ? 1000 : KEEP_Q; // the first, depth-first pass keeps more: if it finishes, every position can be re-ranked
        if (g.length < kq || v > g[g.length - 1].v) {
          let lo = 0, hi = g.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (g[mid].v >= v) lo = mid + 1; else hi = mid; }
          let dup = false; for (let i = lo - 1; i >= 0 && g[i].v === v; i--) if (g[i].claim === claim && g[i].k === bk) { dup = true; break; }
          if (!dup) { g.splice(lo, 0, { v, s, claim, sig, k: bk, q: [L0, tbOf(c), e, oN, teL] }); if (g.length > kq) g.pop(); } }
      }
      return bestM;
    };
    // 10% of the time is kept for the summon previews of the best positions (see below).
    // On your last turn a third of it goes to the opponent's replies.
    const rpRes = final && !opts.noReply ? .35 : 0, pvRes = (opts.noPv ? 0 : .1) + rpRes; let tEnd = t0 + (opts.ms || 25000) * ((teHeld ? Math.min(.7, 1 - rpRes) : 1) - pvRes); let tDfs = 0, dfsRun = false, dfsLimit = 0, limit0 = 0;
    // Why the search stopped (reported with the result): 'positions' (the position limit), 'time' (the time setting), 'table'
    // (the table of positions already seen filled up), 'fit' (the next, wider beam pass would not fit in the time left).
    const tick = () => { if (++nodes > (dfsRun ? dfsLimit : limit)) { if (!dfsRun) stopWhy = 'positions'; throw LIMIT; } if (!(nodes & 0xfff) && Date.now() > (dfsRun ? tDfs : tEnd)) { if (!dfsRun) stopWhy = 'time'; throw LIMIT; } if (opts.progress && !(nodes & 0xffff)) opts.progress({ phase: 'moves', nodes, limit }); };
    const kidsOf = s => { const out = []; for (const t of successors(s, NOGOAL)) if (seen.add(hash(t))) { t.par = s; out.push(t); } if (seen.size > seen.n * .7) { if (!dfsRun) stopWhy = 'table'; throw LIMIT; } return out; };
    const dfs = s => { tick(); if (!s.q.length) consider(s); for (const t of kidsOf(s)) dfs(t); };
    // Lines found by the checker's goal search ("seeds"): their end positions are rated too, and their turn-level positions
    // start the refinement and the beam below, so that the rest of the turn around them gets looked at.
    const seedFront = [], seedLines = [], got = new Set();
    const held = [...new Set([...(pos.hand || []), ...(pos.pending ? [pos.pending] : [])])].filter(n => CARD[n]);
    // goals: [goal, share] with share = fraction of the window (a number ≤ 1) or a weight (> 1) for sharing what is left.
    const seedRun = (goals, tWin) => {
      for (let k = 0; k < goals.length; k++) {
        const [g, w] = goals[k], now = Date.now(); if (now > tWin) break;
        if (g.summon && got.has(g.summon)) continue;
        const wLeft = goals.slice(k).reduce((a, x) => a + (x[1] > 1 ? x[1] : 0), 0) || 1, frac = w <= 1 ? w : w / wLeft;
        const tStop = now + (tWin - now) * frac;
        const r = solve(pos, g, { limit: opts.seedLimit || Math.max(4000000, Math.floor(limit * .7)), trace: true, raw: true, deadline: tStop });
        if (opts.log) opts.log('seed', JSON.stringify(g), r.ok, Date.now() - now, Math.round(tStop - now));
        if (g.lead) noWin = r.ok === false;
        if (g.summon === TE_N && r.ok === false) tEnd = t0 + MS * (1 - pvRes); // Time Elemental can't be summoned: no extra turn to keep time for
        if (!r.ok || !r.trace) continue;
        const st = r.states.map(x => { const y = clone(x); y.lab = x.lab; y.hit = 0; return y; });
        const line = []; seedLines.push(line);
        for (let j = 1; j < st.length; j++) { st[j].par = st[j - 1]; if (!st[j].q.length && j < st.length - 1) { seedFront.push(st[j]); line.push(st[j]); } if (st[j].lab && st[j].lab[0] === 'summon') got.add(st[j].lab[1]); }
        st[0].par = null; consider(st[st.length - 1]); seeds++;
      }
      REL = null; DISC_ANY = true;
    };
    // First, the lines that change the score most: destroying an enemy legend (up to 32% of the time; it can be a deep search)
    // and summoning a legend.
    const MS = opts.ms || 25000, enemyLeg = SQS.some(i => s0.b[i] === -3), anyLeg = held.some(n => CARD[n].legend);
    seen.add(hash(s0));
    const phases = [], mark = k => phases.push([k, Date.now() - t0, nodes, ends]);
    // a) Every line, depth first, while the turn is small enough to finish within 35% of the budget and 15% of the time.
    tDfs = t0 + MS * .1;
    try { dfsLimit = Math.floor(limit * .35); dfsRun = true; dfs(s0); complete = true; } catch (e) { if (e !== LIMIT) throw e; }
    dfsRun = false; mark(complete ? 'all' : 'dfs'); if (!complete) for (const g of groups.values()) if (g.length > KEEP_Q) g.length = KEEP_Q;
    // The goal searches share at most 60% of what is left of the search time (unused time passes on to the next ones), so the
    // refinement and the beam always get the rest (before 2026-12-15 their windows could add up to more than the time setting).
    let seedEnd = Date.now() + Math.max(0, tEnd - Date.now()) * .6; const upto = f => Date.now() + Math.max(0, seedEnd - Date.now()) * f;
    // The game's last turn: only winning counts, so look for that first. A search that ends without finding it proves there is no way.
    let noWin = null; if (!complete && pos.lastTurn) seedRun([[{ lead: true }, .8]], upto(.8));
    // Time Elemental first when held: its extra turn is worth the most, and other legend seeds may stop at another legend.
    if (!complete && teHeld) { const tE = tEnd; seedRun([[{ summon: TE_N, points: -99 }, .95]], upto(.4)); if (tEnd > tE) seedEnd += (tEnd - tE) * .6; }
    if (!complete && (enemyLeg || anyLeg)) seedRun([...(enemyLeg ? [[{ killLeg: true }, .85]] : []), ...(anyLeg ? [[{ legend: true }, 1]] : [])], upto(.6));
    if (!complete) {
      seedRun([...offer.slice().sort((a, b) => (VAL[b] || 0) - (VAL[a] || 0)).map(t => [{ task: t }, 1.5]), ...held.map(n => [{ summon: n, points: -99 }, 1])], seedEnd); // (points: −99 = finish the effect too)
      // Around each seed line: every way to finish the turn from each of its turn-level positions, deepest first, within a
      // share of the budget (other squares for the same cards, a different last action, ...).
      // Time kept for Time Elemental's extra turn: given back when no line so far summons it.
      if (teHeld && !sawTE && tEnd < t0 + MS * (1 - pvRes)) tEnd = t0 + MS * (1 - pvRes);
      mark('seeds'); seen = new Seen(opts.bits || (limit > 3e6 ? 24 : 22));
      const per = Math.floor(limit * .25 / Math.max(1, seedLines.length)), tRef = Date.now() + Math.max(0, tEnd - Date.now()) * .35;
      for (const line of seedLines) for (const x of line.slice().reverse()) {
        const n0 = nodes, stopAt = Math.min(limit, n0 + per / line.length); if (Date.now() > tRef) break;
        const walk = t => { if (nodes > stopAt || (!(nodes & 0xfff) && Date.now() > tRef)) throw LIMIT; tick(); if (!t.q.length) consider(t); for (const u of kidsOf(t)) walk(u); };
        try { seen.add(hash(x)); for (const u of kidsOf(x)) walk(u); } catch (e) { if (e !== LIMIT) throw e; if (nodes >= limit) break; }
      }
    }
    // b) Otherwise a beam over turn-level positions: after each action (with every choice inside its effect) keep the most
    //    promising positions, a few per plan, and continue from those. Promise = quick rating if the turn ended there, plus
    //    what is still to come (actions left, beings that can be summoned now, a usable flare).
    if (!complete) {
      mode = 'beam'; dfsRun = false;
      const cardV = n => CARD[n].legend ? 1.6 : CARD[n].rank === 2 ? .7 : .5;
      const promise = (s, m) => {
        let p = m; if (s.act > 0) { p += .25 * s.act; for (const n of new Set([...s.hand, ...(s.pend ? [s.pend] : [])])) if (CARD[n] && placements(s, n).length) p += .6 * cardV(n); }
        if (s.flare >= 0) { const c = counts(s), F = FLARES[s.flare]; if (c.ou - c.mu >= F[2] || c.on - c.mn >= F[3]) p += .3; }
        return p;
      };
      // Wider beams while the budget allows (each run starts afresh; what earlier runs found is kept). A run keeps at most B
      // positions after each action and P per plan; the next run widens whichever of the two actually cut positions (before
      // 2026-12-15 only B grew, so once the per-plan cap was the only cut the same run was repeated until the time ran out).
      // A run that cut nothing has expanded every position of the turn: the search is then complete.
      try { for (let B = opts.beam || 300, P = 6; ;) {
        const n0 = nodes, tRun = Date.now(); seen = new Seen(opts.bits || (limit > 3e6 ? 24 : 22)); seen.add(hash(s0));
        let front = [s0, ...seedFront.filter(x => seen.add(hash(x)))], cutB = false, cutP = false;
        for (let depth = 0; front.length && depth < 12; depth++) {
          const next = [];
          const settle = s => { for (const t of kidsOf(s)) { tick(); if (t.q.length) settle(t); else next.push(t); } };
          for (const f of front) settle(f);
          for (const t of next) t.pm = promise(t, consider(t));
          next.sort((a, b) => b.pm - a.pm);
          const per = new Map(); front = [];
          for (const t of next) { const k = sigOf(t, null, false), n = per.get(k) || 0; if (n >= P) { cutP = true; continue; } if (front.length >= B) { cutB = true; break; } per.set(k, n + 1); front.push(t); }
        }
        beamW = B; beamP = P; mark('beam ' + B + '/' + P);
        if (!cutB && !cutP && !front.length) { complete = true; break; }
        // Grow by up to 2.5×, as much as the time and positions left allow (a run costs about as much more as it is wider).
        const gT = .8 * (tEnd - Date.now()) / Math.max(1, Date.now() - tRun), gN = .8 * (limit - nodes) / Math.max(1, nodes - n0), g = Math.min(2.5, gT, gN);
        if (g < 1.3) { stopWhy = gN < gT ? 'positions' : 'fit'; break; }
        if (cutB) B = Math.round(B * g); if (cutP) P = Math.max(P + 1, Math.round(P * g));
      } } catch (e) { if (e !== LIMIT) throw e; }
    }
    REL = null; DISC_ANY = false; if (!complete) mark(mode === 'beam' ? 'beam end' : 'refine');
    /* 2. Full evaluation of the most promising positions. */
    // Each plan kept its best KEEP_Q positions by the quick rating; for the 120 best plans (up to 15,000 positions) they are re-ranked with your own
    // beings' readiness for next turn (quickBeings: 2026-12-16, Alex, game 226 turn 2: placing two pieces so that Charging
    // Buck was one placement from its pattern was never fully rated, because the quick rating ignored your own hand; too slow
    // to work out for every end position), then cut to KEEP.
    { const gs = [...groups.values()].sort((a, b) => b[0].v - a[0].v);
      let budget = 15000; // quickBeings calls (~40 µs each)
      gs.forEach((g, gi) => { if (gi < 120 && budget >= g.length) { budget -= g.length; const qb = new Map(); for (const y of g) { let eb = qb.get(y.s); if (eb == null) qb.set(y.s, eb = quickBeings(y.s));
          const w = win(y.q[0], y.q[1], y.q[2], QB_LO + W.meS * eb, y.q[3], null, y.q[4]); y.v = w.P + .002 * w.m; } g.sort((a, b) => b.v - a.v); }
        if (g.length > KEEP) g.length = KEEP; }); }
    let cands = [...groups.values()].flat().sort((a, b) => b.v - a.v);
    // First up to 50 plans (best first), each with its best 6 positions; then more positions of up to 120 plans (up to 40 each,
    // 1,500 in all, best quick rating first) while time is left: until the time setting, or at least 30% of it more when the
    // search was complete (the quick rating leaves out e.g. breaking the opponent's legend patterns: game 226 turn 16).
    const pick = [], perSig = new Map(), wide = !opts.full, nTop = opts.full || 250;
    for (const x of cands) { if (pick.length >= nTop) break; const n = perSig.get(x.sig) || 0; if (n < PER && (n || perSig.size < 50)) { pick.push(x); perSig.set(x.sig, n + 1); x.pk = 1; } }
    const nTier1 = pick.length;
    if (wide) for (const x of cands) { if (pick.length >= 1500) break; if (x.pk) continue; const n = perSig.get(x.sig) || 0; if (n < KEEP && (n || perSig.size < 120)) { pick.push(x); perSig.set(x.sig, n + 1); } }
    pickN = pick.length;
    const ev = [], tFull = complete ? Math.max(tEnd, Date.now() + (opts.ms || 25000) * .3) : tEnd;
    for (let k = 0; k < pick.length; k++) { if (k >= nTier1 && Date.now() > tFull) break; ev.push(full(pick[k])); }
    pickN = ev.length; ev.sort((a, b) => b.P - a.P || b.m - a.m); mark('full ' + ev.length);
    // Summon previews (preview()) for the best positions: up to 3 per plan, 40 in all, best first; at least 10, then while
    // the time setting (+10% of it) allows. The previewed rating is the same model with better next-turn task estimates.
    let pvN = 0;
    if (!opts.noPv) {
      const tPv = Math.max(tEnd + (opts.ms || 25000) * (pvRes - rpRes), Date.now()), per = new Map();
      for (let k = 0; k < ev.length && pvN < 40; k++) { const x = ev[k], n = per.get(x.sig) || 0; if (n >= 3) continue; if (pvN >= 10 && Date.now() > tPv) break; per.set(x.sig, n + 1); ev[k] = full(x, true); pvN++; }
      ev.sort((a, b) => b.P - a.P || b.m - a.m);
      // Previews can lower a rating: keep going until the best 5 are all previewed (so the suggestion and its rivals are).
      for (let guard = 0; guard < 60; guard++) { const k = ev.slice(0, 5).findIndex(x => !x.f.pv); if (k < 0) break; ev[k] = full(ev[k], true); pvN++; ev.sort((a, b) => b.P - a.P || b.m - a.m); }
      mark('preview ' + pvN);
    }
    // Time Elemental: the extra turn comes right after this one, on a board we know. For the best few end positions that
    // summoned it, search the extra turn with the cards known to be in hand (all of the deck if the draws empty it); cards
    // still to be drawn add the chance they can be summoned at once. The end position is then worth the extra turn's best.
    let teN = 0;
    if (teHeld) {
      const tes = [], tsig = new Set(); for (const x of ev) if (teLine(x.s) && tes.length < 4 && !tsig.has(x.sig)) { tsig.add(x.sig); tes.push(x); }
      // (at least a quarter of the time setting, even if the search of this turn ran over)
      const t1 = Math.max(t0 + (opts.ms || 25000), Date.now() + (opts.ms || 25000) * .25);
      for (let k = 0; k < tes.length; k++) {
        const x = tes[k], left = t1 - Date.now(); if (left < 300) break;
        const r = extraTurn(x, Math.max(300, left / (tes.length - k)), Math.floor(limit * .3 / tes.length));
        if (r) { teN++; x.te = r; x.P = r.best.P; x.m = r.best.m; x.f = { ...x.f, te: { P: r.best.P, labs: r.best.labs, f: r.best.f, trace: r.best.trace, known: r.known, drawBonus: r.bonus, complete: r.complete } }; }
      }
      // Positions with Time Elemental whose extra turn wasn't searched keep only a rough estimate: leave them out once some were.
      if (teN) for (let k = ev.length - 1; k >= 0; k--) if (!ev[k].te && teLine(ev[k].s)) ev.splice(k, 1);
      ev.sort((a, b) => b.P - a.P || b.m - a.m);
    }
    if (pos.lastTurn) for (const x of ev) if (!x.te && x.P === .5) x.P = 0; // its extra turn wasn't searched
    // The opponent's replies: a few hands for many positions, more for the best ones, all of them for the best two or more. Only
    // positions tried with every hand can be suggested, so that the same move always gets the same rating.
    let rpDone = 0;
    if (final && !opts.noReply && ev.length) {
      const tR = Math.max(t0 + MS, Date.now() + MS * rpRes * .5), tA = Date.now(), per = new Map(), top = opts.replyTop || 2;
      let c = ev.filter(x => !x.te).filter(x => { const n = per.get(x.sig) || 0; per.set(x.sig, n + 1); return n < 4; }).slice(0, 60);
      const by = (a, b) => b.P - a.P || b.m - a.m;
      for (const [n, k, share] of [[4, 60, .3], [10, 24, .5], [REPLY_N, 10, .7]]) { c = c.slice(0, k); const did = [];
        for (const x of c) { if (did.length >= top && Date.now() > tA + (tR - tA) * share) break; reply(x, n, REPLY_SCREEN); did.push(x); if (opts.progress) opts.progress({ phase: 'eval', done: did.length, of: c.length }); }
        c = did.sort(by); }
      const fin = new Set(ev.filter(x => x.te)); for (const x of c) { if (fin.size >= top && Date.now() > tR || fin.size >= top + 5) break; reply(x, REPLY_N); fin.add(x); }
      const lo = Math.min(...[...fin].map(x => x.P)); for (const x of ev) if (!fin.has(x)) x.P = Math.min(x.P, lo - .001 * (x.rp ? 1 : 2)); rpDone = fin.size;
      for (const x of ev) x.P = Math.max(0, x.P); mark('replies ' + rpDone);
    }
    const value = x => x.P + .01 * x.m;
    ev.sort((a, b) => value(b) - value(a));
    // Plans: the best position of each distinct plan.
    const plans = []; const gotSig = new Set(); for (const x of ev) if (!gotSig.has(x.sig)) { gotSig.add(x.sig); plans.push(x); }
    const out = x => ({ P: x.P, m: x.m, f: x.f, sig: x.sig, labs: x.trail.filter(t => t.lab).map(t => t.lab), trace: traceOf(x.trail, NOGOAL, endInfo(x)), ...(opts.state ? { s: x.s } : {}) });
    const best = plans[0], second = plans[1];
    const sameVariants = ev.filter(x => x.sig === best.sig && value(best) - value(x) < .005).length;
    const nextVariant = ev.find(x => x.sig === best.sig && x !== best);
    // Confidence that this plan is the best: from the gap to the next plan, cut when the search was incomplete or the
    // model is unsure (hidden-information terms dominate), capped (it is a heuristic).
    const gap = second ? value(best) - value(second) : .2;
    let conf = 1 - .5 * Math.exp(-gap / .035);
    if (!complete) conf *= .85;
    if (pos.lastTurn) conf = Math.min(.97, conf + .1);
    conf = Math.max(.3, Math.min(.92, conf));
    mark('done');
    return { W, ok: true, phases, pvN, mode, beam: beamW, beamP, stop: complete ? 'done' : stopWhy || 'time', seeds, limit, nodes, ends, complete, ms: Date.now() - t0, groups: groups.size, evaluated: ev.length, conf, gap, teN, sameVariants, nextVariant: nextVariant ? { P: nextVariant.P } : null,
      final: pos.lastTurn ? { last: true, win: best.P === 1, noWin: best.P < 1 && !teHeld && (complete || noWin === true) } : final ? { last: false } : null,
      best: out(best), alts: plans.slice(1).filter(x => !rpDone || x.te || (x.rp && x.rp.n === REPLY_N)).slice(0, opts.state ? 40 : 6).map(out), ...(opts.debug ? { debug: plans.filter(x => opts.debug.test(x.sig)).slice(0, 2).map(out) } : {}), plans: plans.length, planList: plans.slice(0, 80).map(x => [x.sig, Math.round(x.P * 1000) / 1000, Math.round(x.m * 100) / 100]) };
  }

  // Which halves of the flare are usable on this board (the same rule the site uses elsewhere).
  function flareReady(pos) { const s = initState(pos), c = counts(s); if (s.flare < 0) return null; const [, , nh, nt] = FLARES[s.flare]; return { upper: c.ou - c.mu >= nh, lower: c.on - c.mn >= nt }; }
  const MODELLED = () => Object.keys(CARD).filter(n => !E[n]);
  /* ---------- playing a turn by hand (puzzles) ---------- */
  // Every legal next state from s, each with s.ops = what it changes on the board (see REC). The discard action is always offered.
  // flat: keep the effects as the search resolves them (to follow a searched line), instead of the steps for playing by hand.
  function choices(s, flat) {
    const d = DISC_ANY; REL = null; REC = true; DISC_ANY = true; HAND = !flat;
    try { const t = clone(s); t.ops = []; t.lab = null; return successors(t, {}); } finally { REC = HAND = false; DISC_ANY = d; }
  }
  return { persist, setCards, solve, choices, blow, judge, bestMove, flareReady, TASKS, MODELLED, BMW, _: { initState, successors, fabSpots, hash, placements, CARD: () => CARD, at, xy, readyCost, patternGap, spotCount, NEI: () => NEI, CENTRAL: () => CENTRAL, placementsFor, RED, GREEN, SQS, colorKey, summonKey, H2BAR } };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SV;
else if (typeof importScripts === 'function' && typeof document === 'undefined') {
  // Web Worker: {cards, pos, goals: [goal...], limit} -> one {i, ok, nodes} message per goal, then {done:true}.
  self.onmessage = e => {
    const { cards, pos, goals, limit, trace, best, ms, actual, play } = e.data;
    try {
      SV.setCards(cards);
      if (play) { const r = SV.bestMove(pos, play, { limit, ms, state: true }); self.postMessage({ play: { best: r.best, alts: r.alts } }); return; } // the computer's turn on the Mekari page
      if (best) { const r = SV.bestMove(pos, best, { limit, ms, progress: p => self.postMessage({ progress: p }) });
        // The move actually played (end of the turn rebuilt from the replay), rated the same way.
        if (actual) try { const [a] = SV.bestMove({ ...pos, myPoints: actual.pos.myPoints }, best, { rate: [{ s: SV._.initState(actual.pos), claim: actual.claim, disc: actual.disc ? 1 : 0, ret: actual.ret }], endInfo: true }); r.actual = { P: a.P, m: a.m, f: a.f, end: a.end }; } catch (err) { r.actualError = String(err && err.message || err); }
        self.postMessage({ best: r }); return; }
      goals.forEach((g, i) => { const r = SV.solve(pos, g, { limit, trace, progress: n => self.postMessage({ i, progress: n }) }); self.postMessage({ i, ...r }); });
      self.postMessage({ done: true });
    } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
  };
}
