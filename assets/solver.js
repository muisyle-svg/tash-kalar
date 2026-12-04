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
      let sx = null, sy = null, hasX = false;
      rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === 'S' || ch === 'X') { sx = x; sy = y; hasX = ch === 'X'; } }));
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
      CARD[c.name] = { name: c.name, deck, rank: c.level, hasX, special, vars, warp: /🌀\s*Warp/.test(eff), frozen: /❄\s*Frozen/.test(eff), legend: deck === 'Legends' };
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
  const clone = s => ({ b: s.b.slice(), act: s.act, hand: s.hand, pend: s.pend, frozen: s.frozen, flare: s.flare, disc: s.disc, gw: s.gw, sup: s.sup.slice(), d: s.d.slice(), sm: s.sm.slice(),
    en: s.en, poss: s.poss, vd: s.vd, mult: s.mult, du: s.du, bomb: s.bomb, ee: s.ee, first: s.first, mot: s.mot, q: s.q.slice(), hit: s.hit, xd: s.xd, pr: s.pr });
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
    feed(s.hit); feed(s.xd); feed(s.en); feed(s.poss); feed(s.vd); feed(s.mult); feed(s.du); feed(s.ee); feed(s.bomb + 4000); feed(s.mot + 5000);
    if (s.q.length) { const k = JSON.stringify(s.q); for (let i = 0; i < k.length; i++) feed(k.charCodeAt(i)); }
    return [(H1 >>> 0) || 1, H2 >>> 0];
  }
  const mine = (s, i) => s.b[i] > 0, enemy = (s, i) => s.b[i] < 0;
  const myPieces = (s, f) => SQS.filter(i => s.b[i] > 0 && (!f || f(R(s.b[i]), i)));
  const enPieces = (s, f) => SQS.filter(i => s.b[i] < 0 && (!f || f(R(s.b[i]), i)));
  const allPieces = (s, f) => SQS.filter(i => s.b[i] !== 0 && (!f || f(R(s.b[i]), i)));
  const empties = (s, f) => SQS.filter(i => s.b[i] === 0 && (!f || f(i)));
  const counts = s => { let mn = 0, mu = 0, on = 0, ou = 0, mc = 0, oc = 0; for (const i of SQS) { const v = s.b[i]; if (v > 0) { mn++; if (v > 1) mu++; else mc++; } else if (v < 0) { on++; if (v < -1) ou++; else oc++; } } return { mn, mu, on, ou, mc, oc }; };

  // Destroy the piece on square i (enemy pieces count for destruction tasks unless `free`; `x` = how many it counts as).
  function kill(s, i, free = false, x = 1, removed = false) {
    const v = s.b[i]; if (!v) return;
    if (v < 0 && !free) s.d[R(v) - 1] += x * s.mult;
    if (!removed) s.sup[(v > 0 ? 0 : 2) + (R(v) === 3 ? 1 : 0)]++;
    if (s.gw === i) s.gw = -1;
    s.b[i] = 0;
  }
  function moveP(s, a, b) { if (s.b[b]) kill(s, b); s.b[b] = s.b[a]; s.b[a] = 0; if (s.gw === a) s.gw = b; }
  // Put a new piece of `owner` (+1 / −1) and rank r on empty square i, if the supply has one.
  function place(s, i, owner, r) {
    const k = (owner > 0 ? 0 : 2) + (r === 3 ? 1 : 0); if (s.sup[k] <= 0 || s.b[i]) return false;
    s.sup[k]--; s.b[i] = owner * r; return true;
  }
  function upg(s, i) {
    const v = s.b[i], r = R(v), o = v > 0 ? 0 : 2; if (!v || r === 3) return false;
    if (r === 2) { if (s.sup[o + 1] <= 0) return false; s.sup[o + 1]--; s.sup[o]++; if (s.gw === i) s.gw = -1; }
    s.b[i] = Math.sign(v) * (r + 1); return true;
  }
  function downg(s, i) {
    const v = s.b[i], r = R(v), o = v > 0 ? 0 : 2; if (r < 2) return false;
    if (r === 3) { if (s.sup[o] <= 0) return false; s.sup[o]--; s.sup[o + 1]++; }
    s.b[i] = Math.sign(v) * (r - 1); return true;
  }
  // Convert: the old piece is destroyed (counts if it was an enemy), a new piece of the other side takes its place.
  function convert(s, i, owner, r) {
    const k = (owner > 0 ? 0 : 2) + (r === 3 ? 1 : 0); if (s.sup[k] <= 0) return false;
    kill(s, i); place(s, i, owner, r); return true;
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
  H.fMoveOrUpg = s => [...H.G(clone(s), { n: 1, m: 's', sel: 'C', p: -1 }), ...H.upgOwnC(clone(s))];
  H.fLeap = (s, st) => { const out = [s]; for (const a of myPieces(s, r => r === 1)) for (const b of SQS) if ((st.m === 's' ? canStd : canCmb)(s, a, b)) { const t = clone(s); moveP(t, a, b); out.push(t); } return out; };
  H.fSC = (s, st) => {
    const out = [s];
    for (const a of myPieces(s, r => r === 1)) for (const b of NEI[a]) {
      if (st.s && canStd(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.c) push(t, { k: 'fSC', s: 0, c: 1 }); out.push(t); }
      if (st.c && canCmb(s, a, b)) { const t = clone(s); moveP(t, a, b); if (st.s) push(t, { k: 'fSC', s: 1, c: 0 }); out.push(t); }
    }
    return out;
  };
  H.fCor2S = s => [s, push(clone(s), { k: 'G', n: 1, m: 'c', sel: 'NL', p: -1 }), push(clone(s), { k: 'G', n: 2, m: 's', sel: 'NL', p: -1 })];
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
  const addDisc = (d, c) => DISC_MATTERS(c) || /Shadow Twin/.test(c) ? [...d, c].sort() : d;

  /* ---------- the summon action ---------- */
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
        if (c.hasX) { const k = okReq(sq, 1); if (k < 0) return; if (k === 1) en++; if (k === 2) vd++; if (R(s.b[sq]) > c.rank) return; }
        else if (c.special !== 'anywhere' && R(s.b[sq]) > c.rank) return;
        for (const [dx, dy, need] of v.req) {
          const j = at(x + dx, y + dy); if (j < 0) return; const k = okReq(j, need); if (k < 0) return;
          if (k === 1) en++; if (k === 2) vd++; used.push(j);
        }
        if (en > s.en || vd > s.vd) return;
        if (c.special === 'anywhere') { for (const t of SQS) if (!s.b[t] && !RED[t] && !GREEN[t] && !used.includes(t)) out.push([t, vi, used]); return; }
        out.push([sq, vi, used]);
      };
      // Anchor on the first required piece: every square holding a suitable piece is a candidate.
      const [dx0, dy0] = v.req.length ? v.req[0] : [0, 0];
      for (const p of SQS) { if (s.b[p] === 0 && !(s.vd > 0)) continue; if (!v.req.length && !c.hasX) { tryAt(p); continue; } const [px, py] = xy(p); tryAt(at(px - dx0, py - dy0)); }
      if (!v.req.length && !c.hasX) for (const p of SQS) tryAt(p);
    }
    return out;
  }
  function summon(s, name, sq, vi, used, goal) {
    const c = CARD[name], t = clone(s);
    t.act--;
    if (t.pend === name) t.pend = null; else { const h = t.hand.slice(); h.splice(h.indexOf(name), 1); t.hand = h; }
    t.en = 0; t.poss = 0; t.vd = 0;
    const des = t.b[sq] < 0, kd0 = t.d[2];
    if (t.b[sq]) kill(t, sq);
    const r = c.rank, k = r === 3 ? 1 : 0;
    if (t.sup[k] > 0) t.sup[k]--; // (with no piece left in the supply the summon still happens)
    t.b[sq] = r;
    t.sm[0]++; if (RED[sq]) t.sm[1]++; if (GREEN[sq]) t.sm[2]++; if (RED[sq] || GREEN[sq]) t.sm[3]++; if (c.legend) t.sm[4]++;
    if (c.deck === 'Nethervoid' && (t.gw < 0 || t.gw === sq || r > R(t.b[t.gw]))) t.gw = sq; // the Gateway (rulebook)
    // With goal.killLeg the goal is only met once this being has destroyed an enemy legendary piece: by being summoned on top of it
    // or with its effect (checked when the effect ends). Without goal.summon any being counts (any legend when goal.legend is set too).
    const kl = goal && goal.killLeg && (goal.summon ? goal.summon === name && (goal.sq == null || goal.sq === sq) : !goal.legend || c.legend);
    if (goal && goal.summon === name && (goal.sq == null || goal.sq === sq) && !kl) t.hit = 1;
    t.lab = ['summon', name, sq];
    // After the effect: the card goes to the discard pile, or its frozen effect is put into play.
    t.q.push(c.frozen ? { k: 'frz', c: name, ...(kl ? { kd: kd0 } : {}) } : { k: 'disc', c: name, ...(kl ? { kd: kd0 } : {}) });
    t.q.push({ k: '@' + name, sq, v: vi, u: used, des: des ? 1 : 0 });
    return t;
  }

  /* ---------- card effects ---------- */
  const E = {}; // E[name](s, st, v) -> states; st.sq = where the being was summoned, v = pattern variant (marks / arrows), st.u = pattern squares
  const markSq = (st, v, kind) => { const [x, y] = xy(st.sq); return v[kind].map(([dx, dy]) => at(x + dx, y + dy)).filter(j => j >= 0); };
  const opt = (s, ...lists) => [s, ...lists.flat()];
  const each = (list, f) => list.flatMap(f);
  // All subsets of `arr` with size between lo and hi.
  function subsets(arr, lo, hi) { const out = []; const rec = (i, cur) => { if (cur.length >= lo) out.push(cur.slice()); if (cur.length === hi) return; for (let j = i; j < arr.length; j++) { cur.push(arr[j]); rec(j + 1, cur); cur.pop(); } }; rec(0, []); return out; }
  const withT = (s, f) => { const t = clone(s); return f(t) === false ? [] : [t]; };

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
  E['Cannon'] = (s, st, v) => opt(s, v.arrows.map(d => { const t = clone(s); for (const j of ray(st.sq, d)) if (R(t.b[j]) === 1) kill(t, j); return t; }));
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
  E['Gun Tower'] = (s, st, v) => opt(s, v.arrows.map(d => { const t = clone(s); let k = 0; for (const j of ray(st.sq, d)) { if (!t.b[j]) continue; if (R(t.b[j]) === 3) break; kill(t, j); if (++k === 2) break; } return t; }));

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
  E['Everfrost Sentinel'] = (s, st) => st.des ? [s, withT(s, t => downg(t, st.sq))].flat() : [s];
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
  E['Royal Reindeer'] = (s, st) => { const out = [withT(s, t => { if (!st.des) upg(t, st.sq); })[0]]; for (const b of SQS) if (dist(st.sq, b) === 2 && canCmb(s, st.sq, b)) { const t = clone(s); const hit = !!t.b[b]; moveP(t, st.sq, b); if (!hit && !st.des) upg(t, b); out.push(t); } return out; };
  E['Snow Fox'] = (s, st) => H.G(s, { k: 'G', n: 2, m: 's', p: st.sq });
  E['Snow Monster'] = (s, st) => { const c = enPieces(s, (r, i) => r === 1 && dist(i, st.sq) <= 2 && NEI[i].some(j => s.b[j] > 0)); for (const j of c) kill(s, j); return [s]; };
  E['War Sled'] = (s, st, v) => H.sled(s, { p: st.sq, n: 3, d: -1, a: v.arrows });
  H.sled = (s, st) => { const out = [s]; const ds = st.d < 0 ? st.a : [(st.d + 7) % 8, st.d, (st.d + 1) % 8]; for (const d of ds) { const b = STEP[st.p][d]; if (!canCmb(s, st.p, b)) continue; const t = clone(s); moveP(t, st.p, b); if (st.n > 1) push(t, { k: 'sled', p: b, n: st.n - 1, d, a: [] }); out.push(t); } return out; };
  E['Winter Whisperer'] = s => [s];
  F['Winter Whisperer'] = s => { const out = []; for (const c of [-1, ...myPieces(s, r => r === 1)]) for (const f of s.flare >= 0 ? [0, 1] : [0]) { const t = clone(s); if (c >= 0) kill(t, c); if (f) t.flare = -1; if (c >= 0 && f) t.act++; out.push(t); } return out; };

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
  E['Hell Hound'] = (s, st) => opt(s, NEI[st.sq].filter(j => s.b[j]).map(j => withT(s, t => kill(t, j))[0]));
  E['Hell Rider'] = (s, st) => H.G(s, { k: 'G', n: s.gw === st.sq ? 1 : 3, m: 'c', p: st.sq });
  E['Possessed Summoner'] = s => {
    const e = s.sup[2] > 0 ? empties(s, i => NEI[i].some(j => s.b[j] < 0)) : [];
    const base = e.length ? e.map(i => withT(s, t => place(t, i, -1, 1))[0]) : [s];
    return each(base, t => { t.poss = 1; return t.flare >= 0 ? [t, withT(t, u => { u.flare = -1; u.act++; })[0]] : [t]; });
  };
  E['Power Seeker'] = (s, st) => { if (s.gw === st.sq) return H.G(s, { k: 'G', n: 1, m: 's', p: st.sq }); return H.seek(s, { p: st.sq }); };
  H.seek = (s, st) => { const out = [s]; if (s.gw < 0 || s.b[st.p] <= 0) return out; for (const b of NEI[st.p]) if (canCmb(s, st.p, b) && dist(b, s.gw) < dist(st.p, s.gw)) { const t = clone(s); moveP(t, st.p, b); if (t.gw >= 0) push(t, { k: 'seek', p: b }); out.push(t); } return out; };
  E['Shadow Imp'] = (s, st) => opt(s, each([0, 1, 2, 3, 4, 5, 6, 7], d => { const b = STEP[st.sq][d]; if (!canCmb(s, st.sq, b)) return []; const t = clone(s); moveP(t, st.sq, b); const out = [t]; if (t.gw >= 0 && t.gw !== b) { const g = t.gw, c = STEP[g][d]; if (canCmb(t, g, c)) { const u = clone(t); moveP(u, g, c); out.push(u); } } return out; }));
  E['Vortex Master'] = s => { const a = [s]; if (s.gw >= 0) for (const b of NEI[s.gw]) if (canCmb(s, s.gw, b)) { const t = clone(s); moveP(t, s.gw, b); a.push(t); } return each(a, t => [t, ...(t.gw >= 0 ? NEI[t.gw].filter(i => t.b[i] > 0).flatMap(i => H.G(clone(t), { k: 'G', n: 1, m: 'c', p: i }).slice(1)) : [])]); };

  // Etherweave (warp effects are W[name])
  const W = {};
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
  E['Doppelganger'] = s => (s.pend && W[s.pend] && s.pend !== 'Merchant of Time') ? W[s.pend](s, {}) : [s];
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
  W['Merchant of Time'] = s => { const c = allPieces(s, (r, i) => !RED[i] && !GREEN[i]); if (!c.length) return [s]; return c.map(i => { const t = clone(s); t.mot = t.b[i]; if (t.gw === i) t.gw = -1; t.b[i] = 0; return t; }); };
  E['Merchant of Time'] = s => { if (!s.mot) return [s]; const r = R(s.mot), out = []; for (const b of SQS) if (!RED[b] && !GREEN[b] && R(s.b[b]) < r) { const t = clone(s); if (t.b[b]) kill(t, b); t.b[b] = t.mot; t.mot = 0; out.push(t); } return out.length ? out : [s]; };
  W['Paradox Worm'] = s => { const c = enPieces(s, r => r === 1); const base = c.length ? c.map(j => withT(s, t => upg(t, j))[0]) : [s]; return each(base, t => t.pend && t.pend !== 'Merchant of Time' ? [t, withT(t, u => { u.disc = addDisc(u.disc, u.pend); u.pend = null; })[0]] : [t]); };
  E['Paradox Worm'] = s => { const out = [s]; for (const a of myPieces(s, r => r < 3)) for (const b of enPieces(s, r => r === R(s.b[a]))) { const t = clone(s); const v = t.b[a]; t.b[a] = t.b[b]; t.b[b] = v; if (t.gw === a) t.gw = b; out.push(t); } return out; };
  W['Polarity Queen'] = s => { const e = s.sup[0] > 0 ? empties(s, i => NEI[i].some(j => s.b[j] < 0)) : []; return e.length ? e.map(i => withT(s, t => place(t, i, 1, 1))[0]) : [s]; };
  E['Polarity Queen'] = (s, st) => {
    const out = [], ps = myPieces(s, (r, i) => r < 3 && i !== st.sq);
    for (const a of ps) for (const b of ps) if (a !== b) for (let d = 0; d < 8; d++) { const t = clone(s); const a2 = STEP[a][d]; if (!canCmb(t, a, a2)) continue; moveP(t, a, a2); if (t.b[b] <= 0) continue; const b2 = STEP[b][(d + 4) % 8]; if (!canCmb(t, b, b2)) continue; moveP(t, b, b2); out.push(t); }
    return out.length ? out : [s];
  };
  E['Reality Patch'] = s => each([-1, ...enPieces(s, r => r === 2)], j => { const t = clone(s); if (j >= 0) kill(t, j); return t.pend && t.pend !== 'Merchant of Time' ? [t, withT(t, u => { u.disc = addDisc(u.disc, u.pend); u.pend = null; })[0]] : [t]; });
  E['Singularity'] = s => { const e = empties(s, i => !RED[i] && !GREEN[i]); if (!e.length) return [s]; return each(e, i => { const c = NEI[i].filter(j => R(s.b[j]) === 1); if (!c.length) return [s]; return c.map(l => { const t = clone(s); for (const j of c) if (j !== l) kill(t, j); moveP(t, l, i); return t; }); }); };
  E['Time Traveler'] = (s, st) => opt(s, NEI[st.sq].filter(j => R(s.b[j]) === 1).map(j => withT(s, t => kill(t, j))[0]));
  W['Translocationist'] = s => { s.act++; return [s]; };
  E['Translocationist'] = s => {
    const out = [s]; const hs = myPieces(s, r => r === 2), cs = myPieces(s, r => r === 1);
    const swap = (t, a, b) => { const v = t.b[a]; t.b[a] = t.b[b]; t.b[b] = v; if (t.gw === a) t.gw = b; else if (t.gw === b) t.gw = a; };
    for (const h of hs) for (const c of cs) { const t = clone(s); swap(t, h, c); out.push(t); for (const h2 of hs) for (const c2 of cs) if (h2 !== h && c2 !== c && h2 > h) { const u = clone(t); swap(u, h2, c2); out.push(u); } }
    return out;
  };
  W['Void Summoner'] = s => H.G(s, { k: 'G', n: 1, m: 's', sel: 'NL', p: -1 });
  E['Void Summoner'] = s => { s.vd = 2; return [s]; };
  E['Warpmaster'] = (s, st) => { const out = H.G(s, { k: 'G', n: 1, m: 's', p: st.sq }); if (s.pend && !(s.pend === 'Merchant of Time' && s.mot)) out.push(withT(s, t => { t.hand = [...t.hand, t.pend].sort(); t.pend = null; })[0]); return out; };
  W['Ziggurat Sentinel'] = s => [s, ...myPieces(s, r => r < 3).flatMap(p => [push(clone(s), { k: 'G', n: 1, m: 'c', p }), push(clone(s), { k: 'G', n: 2, m: 's', p })])];
  E['Ziggurat Sentinel'] = (s, st, v) => [...H.zig(clone(s), { n: 3, p: st.sq, d: v.arrows[0] }), ...[...new Set(s.disc)].filter(c => W[c] && c !== 'Merchant of Time').flatMap(c => W[c](clone(s), {}))];

  // Legends
  E['Fire Dragon'] = (s, st, v) => v.arrows.map(d => { const t = clone(s); for (const dd of [(d + 7) % 8, d, (d + 1) % 8]) for (const j of ray(st.sq, dd).slice(0, 2)) if (t.b[j] && R(t.b[j]) < 3) kill(t, j); return t; });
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
    if (s.flare >= 0) {
      const [up, low, nh, nt] = FLARES[s.flare], c = counts(s), u = c.ou - c.mu >= nh, l = c.on - c.mn >= nt;
      if (u || l) { const t = clone(s); t.lab = ['flare', s.flare, u ? 1 : 0, l ? 1 : 0]; t.flare = -1; if (l) t.q.push(...low.slice().reverse()); if (u) t.q.push(...up.slice().reverse()); out.push(t); }
    }
    // Thaw the frozen effect in play.
    if (s.frozen && F[s.frozen]) { const t = clone(s); t.lab = ['thaw', s.frozen]; t.disc = addDisc(t.disc, t.frozen); t.q.push({ k: '*' + t.frozen }); t.frozen = null; out.push(t); }
    // Play a warp effect from hand (not on your first turn, not while you have a pending being).
    if (!s.first && !s.pend) for (const c of new Set(s.hand)) if (W[c]) { const t = clone(s); t.lab = ['warp', c]; const h = t.hand.slice(); h.splice(h.indexOf(c), 1); t.hand = h; t.pend = c; if (c === 'Eternal Emperor') t.ee = 1; t.q.push({ k: '~' + c }); out.push(t); }
    if (s.act > 0) {
      const base = clone(s); fireBomb(base);
      // Summon a being (hand or pending being).
      for (const name of new Set([...s.hand, ...(s.pend ? [s.pend] : [])])) {
        if (!CARD[name]) continue;
        for (const [sq, vi, used] of placements(base, name)) { const t = summon(base, name, sq, vi, used, goal); if (t.hit && goal.pure) return [t]; out.push(t); }
      }
      // Place a common piece.
      if (base.sup[0] > 0) for (const i of placeSquares(base)) { const t = clone(base); t.act--; place(t, i, 1, 1); t.lab = ['place', i]; out.push(t); }
      // Discard action: matters for cards that use the discard pile, and for ending the game by drawing your last card
      // (one card fewer in hand = one more card drawn at the end of the turn; cards returned to the deck cancel out).
      if (!s.du && (DISC_ANY || NEEDS_DISC(s))) for (const c of new Set(s.hand)) if (!CARD[c].legend) { const t = clone(base); t.act--; t.du = 1; t.lab = ['discard', c]; const h = t.hand.slice(); h.splice(h.indexOf(c), 1); t.hand = h; t.disc = addDisc(t.disc, c); out.push(t); }
    }
    return out;
  }
  let DISC_ANY = false;
  const NEEDS_DISC = s => [...s.hand, s.pend, s.frozen].some(c => c === 'Ziggurat Sentinel' || c === 'Frozen Chest' || /Shadow Twin/.test(c || ''));

  /* ---------- tasks (checked at the end of the turn) ---------- */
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
    'Isolation': s => SQS.some(a => {
      if (s.b[a] >= 0 || !SQS.some(b => b !== a && s.b[b] < 0 && dist(a, b) <= 2)) return false;
      let front = [a]; const seen = new Set(front);
      for (let k = 0; k <= 3; k++) { for (const i of front) if (NEI[i].some(j => j !== a && s.b[j] < 0)) return false; if (k === 3) break; const nx = []; for (const i of front) for (const j of NEI[i]) if (!seen.has(j) && !s.b[j]) { seen.add(j); nx.push(j); } front = nx; }
      return true;
    }),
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
        if (c.hasX && !(o > 0)) { if (o) continue; MISS[m++] = sq; }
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
    const b = new Int8Array(81);
    for (const [k, v] of Object.entries(pos.board || {})) { const [x, y] = k.split(',').map(Number); const i = at(x, y); if (i >= 0) b[i] = v; }
    const s = { b, act: pos.actions ?? 2, hand: (pos.hand || []).filter(c => CARD[c]).sort(), pend: pos.pending && CARD[pos.pending] ? pos.pending : null, frozen: pos.frozen && CARD[pos.frozen] ? pos.frozen : null,
      flare: pos.flare != null && pos.flare >= 0 ? pos.flare : -1, disc: [], gw: -1, sup: [0, 0, 0, 0], d: [0, 0, 0], sm: [0, 0, 0, 0, 0], en: 0, poss: 0, vd: 0, mult: 1, du: 0, bomb: -1, ee: 0, first: pos.first ? 1 : 0, mot: 0, q: [], hit: 0, xd: 0, pr: null };
    for (const c of pos.discard || []) s.disc = addDisc(s.disc, c);
    if (pos.gateway) { const [x, y] = pos.gateway.split(',').map(Number); const i = at(x, y); if (i >= 0 && b[i] > 0 && b[i] < 3) s.gw = i; }
    const c = { m: [0, 0], o: [0, 0] }; for (const i of SQS) { const v = b[i]; if (v) (v > 0 ? c.m : c.o)[R(v) === 3 ? 1 : 0]++; }
    const sp = pos.supply || {};
    s.sup = [sp.myNL ?? Math.max(0, 17 - c.m[0]), sp.myL ?? Math.max(0, 3 - c.m[1]), sp.opNL ?? Math.max(0, 17 - c.o[0]), sp.opL ?? Math.max(0, 3 - c.o[1])];
    return s;
  }
  // goal: any of { task, summon (+ sq), killLeg (the summoned being, or any being / any legend without summon, destroys an enemy legendary piece by being summoned on it or with its effect), legend: true, endgame: true, lead: true, points: X }, all required together. Returns { ok: true | false | null (search limit reached), nodes }.
  // The winning line, for the checker to show (only when asked): every state on the path with what started it.
  function traceOf(trail, goal, end) {
    return { task: end.task, end, steps: trail.map(t => ({ lab: t.lab || null, b: Array.from(t.b), act: t.act, hand: t.hand.slice(), pend: t.pend, frozen: t.frozen, flare: t.flare, eff: t.q.filter(x => x.k[0] === '@' || x.k[0] === '~' || x.k[0] === '*').map(x => x.k) })) };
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
    const limit = opts.limit || 2e6, t0 = Date.now(); let seen, nodes0 = 0, passLimit = 0;
    if (goal.sq != null && typeof goal.sq === 'string') { const [x, y] = goal.sq.split(',').map(Number); goal = { ...goal, sq: at(x, y) }; }
    const taskOk = goal.task ? TASKS[goal.task] : null; if (goal.task && !taskOk) throw new Error('Unknown task ' + goal.task);
    if (goal.summon && !CARD[goal.summon]) throw new Error('Unknown card ' + goal.summon);
    if (goal.points != null) goal = { ...goal, points: Number(goal.points) };
    goal = { ...goal, pure: !!goal.summon && !goal.task && !goal.legend && !goal.endgame && !goal.lead && goal.points == null };
    DISC_ANY = !!(goal.endgame && pos.deck != null && pos.deck > 0);
    const s0 = initState(pos);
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
      if (pos.deck != null && pos.deck > 0) { const kept = s.hand.filter(c => !CARD[c].legend).length + (s.pend ? 1 : 0); if (Math.max(0, 3 - kept) + s.xd >= pos.deck) return true; }
      return false;
    };
    // Summary of the end of the turn on the winning line (for "Show how").
    const endInfo = s => {
      let mineL = 0, oppL = 0; for (const i of SQS) { if (s.b[i] === 3) mineL++; else if (s.b[i] === -3) oppL++; }
      const ok = offer.filter(t => TASKS[t](s)).sort((a, b) => (VAL[b] || 0) - (VAL[a] || 0));
      const task = goal.task || ok[0] || null, [me, op] = scores(s), c = counts(s);
      const kept = s.hand.filter(x => !CARD[x].legend).length + (s.pend ? 1 : 0), draws = Math.max(0, 3 - kept) + s.xd;
      return { task, claim: task ? VAL[task] || 0 : 0, myTasks: pos.myPoints || 0, oppTasks: pos.oppPoints || 0, mineL, oppL, myPend: s.pend || null, oppPend: !!pos.oppPending,
        me, op, lastTurn: !!pos.lastTurn, win: ahead(s), deck: pos.deck, draws, deckOut: pos.deck != null && pos.deck > 0 && draws >= pos.deck, ends: endgame(s),
        met: TASK_LIST.filter(t => TASKS[t.name] && TASKS[t.name](s)).map(t => t.name), offerMet: ok, counts: c, act: s.act, hand: s.hand.slice(), frozen: s.frozen, flare: s.flare, sup: s.sup.slice() };
    };
    // On the last turn of the game "take the lead" means winning: a points tie goes to more upgraded pieces on the board, then to more
    // pieces on the board (all 16 tied games in the data follow this; 6 were tied on upgraded pieces). A full tie is not counted as a win.
    const ahead = s => { const [me, op] = scores(s); if (me !== op) return me > op; if (!pos.lastTurn) return false; const c = counts(s); return c.mu !== c.ou ? c.mu > c.ou : c.mn > c.on; };
    const scoreOk = s => { if (!goal.lead && goal.points == null) return true; const [me] = scores(s); return (!goal.lead || ahead(s)) && (goal.points == null || me >= goal.points); };
    const done = s => (!taskOk || taskOk(s)) && ((!goal.summon && !goal.killLeg) || s.hit) && (!goal.legend || s.sm[4] > 0) && (!goal.endgame || endgame(s)) && scoreOk(s);
    let nodes = 0, trail = null; const LIMIT = {};
    const tprog = goal.task && PROGRESS[goal.task];
    const scoring = goal.endgame || goal.lead || goal.points != null;
    const prog = tprog || goal.legend || goal.killLeg || scoring ? (s => (tprog ? tprog(s) : 0) + (goal.legend ? 3 * s.sm[4] : 0) + (goal.killLeg ? 5 * s.d[2] : 0) + (scoring ? 2 * cnt(s, (i, v) => v === 3) - (goal.lead ? 2 * cnt(s, (i, v) => v === -3) : 0) : 0)) : null;
    const dfs = s => {
      if (++nodes > passLimit) throw LIMIT;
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
      try { seen.add(hash(s0)); if (dfs(s0)) { REL = null; return { ok: true, nodes, ms: Date.now() - t0, ...(trail ? { trace: traceOf(trail, goal, endInfo(trail[trail.length - 1])) } : {}) }; } }
      catch (e) { if (e !== LIMIT) { REL = null; throw e; } if (!rel) reachedLimit = true; }
    }
    REL = null;
    return { ok: reachedLimit ? null : false, nodes, ms: Date.now() - t0 };
  }
  // Which halves of the flare are usable on this board (the same rule the site uses elsewhere).
  function flareReady(pos) { const s = initState(pos), c = counts(s); if (s.flare < 0) return null; const [, , nh, nt] = FLARES[s.flare]; return { upper: c.ou - c.mu >= nh, lower: c.on - c.mn >= nt }; }
  const MODELLED = () => Object.keys(CARD).filter(n => !E[n]);
  return { setCards, solve, flareReady, TASKS, MODELLED, _: { initState, successors, hash, placements, CARD: () => CARD, at, xy } };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SV;
else if (typeof importScripts === 'function' && typeof document === 'undefined') {
  // Web Worker: {cards, pos, goals: [goal...], limit} -> one {i, ok, nodes} message per goal, then {done:true}.
  self.onmessage = e => {
    const { cards, pos, goals, limit, trace } = e.data;
    try {
      SV.setCards(cards);
      goals.forEach((g, i) => { const r = SV.solve(pos, g, { limit, trace, progress: n => self.postMessage({ i, progress: n }) }); self.postMessage({ i, ...r }); });
      self.postMessage({ done: true });
    } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
  };
}
