/* Puzzle Mode (#/puzzles, #/puzzles/<id>): a position from data/puzzles.json, one turn to play by hand, one or more goals.
   The rules are the solver's own: every choice offered comes from SV.choices (solver.js), so a puzzle can do exactly what a
   solution search can. First half: the engine (no page, also used by tools/puzzles in Node). Second half: the page. */
'use strict';
const PZE = (() => {
  const sv = () => typeof SV !== 'undefined' ? SV : require('./solver.js');
  const nm = i => 'ABCDEFGHI'[i % 9] + (9 - Math.floor(i / 9));
  const RK = ['', 'common', 'heroic', 'legendary'];
  const pc = v => `${v > 0 ? 'your' : "the opponent's"} ${RK[Math.abs(v)]} piece`;
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  // Everything that makes two positions different for the rest of the turn.
  const sig = s => JSON.stringify([Array.from(s.b), s.act, s.hand, s.pend, s.frozen, s.flare, s.disc, s.gw, s.sup, s.d, s.sm, s.en, s.poss, s.vd, s.mult, s.du, s.bomb, s.ee, s.mot || 0, s.xd, s.al || 0, s.q, ...(s.fx || s.fp > 1 ? [s.fx, s.fp] : []), ...(s.bd ? ['bd'] : []), ...(s.mz >= 0 ? ['mz', s.mz] : [])]);
  // Short key of a position, used to store solutions (data/puzzles.json).
  const key = s => { const t = sig(s); let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < t.length; i++) { a = Math.imul(a ^ t.charCodeAt(i), 0x01000193); b = Math.imul(b ^ t.charCodeAt(i), 0x5bd1e995); b ^= b >>> 15; } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };

  // Mekari moves name the squares to click (t.clk). Two moves that end in the same position but are clicked differently both stay: without
  // that, a move without a Pull is missing whenever another piece's Pull would leave the same board.
  // How an option gets there: a piece's moves in a row count as one, and the order only matters when a piece moves.
  function wayOf(t) {
    if (t.clk) return ''; const l = []; let mv = false;
    for (const [k, i, j] of t.ops || []) { const z = l[l.length - 1]; if (k === 'move') { mv = true; if (z && z[0] === k && z[2] === i) { z[2] = j; continue; } } l.push([k, i, j]); }
    const w = l.map(x => x.join()); return (mv ? w : w.sort()).join(';');
  }
  const clicks = t => t.clk ? `|${t.clk.sq}|${t.clk.dir ?? ''}` : '';
  // The legal next states from s, without duplicates. Direction effects keep every direction that is on the board, also when nothing is hit.
  // ways: also keep different ways to the same position (for clicking them: any piece the Storm Elemental places is gone afterwards).
  function options(s, ways) {
    const seen = new Set(), out = [];
    const w = s.q[s.q.length - 1];
    for (const t of sv().choices(s)) { const o = (t.ops || [])[0]; if (o && o[0] === 'dir' && step(w.sq, o[1]) < 0) { t.ops = t.ops.slice(1); t.edge = o[1]; } const d = t.ops[0] && t.ops[0][0] === 'dir' ? t.ops[0][1] : '', k = sig(t) + d + (t.lab ? t.lab[0] : '') + clicks(t) + (ways ? wayOf(t) : ''); if (!seen.has(k)) { seen.add(k); out.push(t); } }
    return out;
  }
  // Steps that leave no choice are played at once. Returns the states passed through, the last one waits for a choice (or ends an action).
  function settle(s) { const path = [s]; for (;;) { const c = path[path.length - 1]; if (!c.q.length) return path; const o = options(c); if (o.length !== 1) return path; path.push(o[0]); } }

  /* ---------- in words ---------- */
  function opsText(b0, ops) {
    const b = Array.from(b0), out = [];
    for (let n = 0; n < ops.length; n++) {
      const [k, i, j] = ops[n];
      if (k === 'move') {
        let to = j, dead = []; const from = i, who = b[i];
        for (let a = i, m = n; ;) { const [, , z] = ops[m]; if (b[z]) dead.push(pc(b[z]) + ' on ' + nm(z)); b[z] = b[a]; b[a] = 0; to = z; n = m; const nx = ops[m + 1]; if (nx && nx[0] === 'move' && nx[1] === z) { a = z; m++; } else break; }
        out.push(`move ${pc(who)} from ${nm(from)} to ${nm(to)}${dead.length ? `, destroying ${dead.join(' and ')}` : ''}`);
      } else if (k === 'dir') out.push(`direction ${ARROW[i]}`);
      else if (k === 'kill') { out.push(`destroy ${pc(b[i])} on ${nm(i)}`); b[i] = 0; }
      else if (k === 'extra') { out.push(`${j}: ${j === 'Fabricator' ? 'create' : 'summon'} a heroic piece on ${nm(i)}`); b[i] = 2; }
      else if (k === 'place') { out.push(`place ${j > 0 ? 'a' : 'an enemy'} ${RK[Math.abs(j)]} piece on ${nm(i)}`); b[i] = j; }
      else if (k === 'up' || k === 'down') { const v = b[i]; b[i] = v + Math.sign(v) * (k === 'up' ? 1 : -1); out.push(`${k === 'up' ? 'upgrade' : 'downgrade'} ${pc(v)} on ${nm(i)} to ${RK[Math.abs(b[i])]}`); }
      else if (k === 'conv') { out.push(`turn ${pc(b[i])} on ${nm(i)} into ${pc(j)}`); b[i] = j; }
      else if (k === 'take') { out.push(`take ${pc(b[i])} on ${nm(i)} off the board`); b[i] = 0; }
      else if (k === 'swap') { out.push(`swap ${pc(b[i])} on ${nm(i)} with ${pc(b[j])} on ${nm(j)}`); const v = b[i]; b[i] = b[j]; b[j] = v; }
    }
    return out;
  }
  // Changes that are not on the board.
  function sideText(s, t) {
    const out = [], n = t.act - s.act, w = s.q.length ? s.q[s.q.length - 1] : null;
    if (!t.lab) { if (n > 0) out.push(n === 1 ? 'gain an action' : `gain ${n} actions`); if (n < 0) out.push('spend an action'); }
    if (s.flare >= 0 && t.flare < 0 && !t.lab) out.push('discard your flare');
    if (!t.lab) {
      const left = s.hand.slice(); for (const c of t.hand) { const i = left.indexOf(c); if (i >= 0) left.splice(i, 1); } if (left.length) out.push(`discard ${left.join(' and ')}`);
      if (s.pend && !t.pend) out.push(t.hand.length > s.hand.length ? `return ${s.pend} to your hand` : `discard your pending ${s.pend}`);
      if (t.frozen !== s.frozen && t.frozen) out.push(`put ${t.frozen}'s frozen effect into play${s.frozen ? ` (${s.frozen}'s is discarded)` : ''}`);
      if (w && w.k === 'frz' && s.frozen && t.frozen === s.frozen) out.push(`keep ${s.frozen}'s frozen effect (${w.c}'s is discarded)`);
    }
    if (t.gw !== s.gw && t.gw >= 0 && !(t.ops || []).some(o => o[0] === 'move' && o[1] === s.gw && o[2] === t.gw)) out.push(`the piece on ${nm(t.gw)} becomes the Gateway`);
    if ((t.al || 0) > (s.al || 0)) out.push('the opponent has 1 less action next turn');
    if (t.xd > s.xd) out.push('draw an extra card at the end of the turn');
    if (t.en > s.en) out.push('your next summon may use one enemy piece as yours');
    if (t.vd > s.vd) out.push('your next summon may use up to two empty squares as common pieces');
    if (t.poss && !s.poss) out.push("your next summon uses the opponent's pieces instead of yours");
    if (t.mult > s.mult) out.push('each piece you destroy this turn counts one more time');
    return out;
  }
  function labelText(t) {
    const [k, x, y, z] = t.lab;
    if (k === 'summon') return `Summon ${x} on ${nm(y)}${z != null ? `, using your piece from ${nm(z)}` : ''}`;
    if (k === 'place') return `Place a common piece on ${nm(x)}${y != null ? `, using your piece from ${nm(y)}` : ''}`;
    if (k === 'flare') return `Play Flare #${x + 1} (${y && z ? 'both halves' : y ? 'upper half' : 'lower half'})`;
    if (k === 'thaw') return `Thaw ${x}'s frozen effect`;
    if (k === 'warp') return `Play ${x}'s warp effect`;
    return `Discard ${x} (discard action)`;
  }
  // The text lines for going from s to t.
  function describe(s, t) {
    if (t.bd && !s.bd) return ['The Bomb explodes', ...opsText(s.b, t.ops || []).map(cap)];
    const l = t.lab, out = []; let ops = t.ops || [];
    if (l) {
      out.push(labelText(t));
      if (l[0] === 'place') ops = ops.filter((o, i) => !(i === ops.length - 1 && o[0] === 'place'));
    }
    return [...out, ...opsText(s.b, ops).map(cap), ...sideText(s, t).map(cap)];
  }

  /* ---------- choices as clicks on the board ---------- */
  // Effects with a blast: the first square is the choice, the rest follows from it. SEQ: steps in the order of the card's text.
  const FIRST = new Set(['Blood Shaman', 'Bone Catapult', 'Angel of Death', 'Swordmaster', 'Champion']), SEQ = new Set(['Earth Elemental', 'Acolyte of Destruction', 'Acolyte of Growth', 'Two-Headed Dragon']);
  const RINGS = new Set(['Fire Elemental']); // the choice is how far it reaches: click any square at distance 1 or 2
  const ARROW = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'], DIR = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
  const step = (i, d) => { const [x, y] = sv()._.xy(i); return sv()._.at(x + DIR[d][0], y + DIR[d][1]); };
  const rayOf = (i, d) => { const out = []; for (let j = step(i, d); j >= 0; j = step(j, d)) out.push(j); return out; };
  const far = (i, j) => { const [a, b] = sv()._.xy(i), [x, y] = sv()._.xy(j); return Math.max(Math.abs(a - x), Math.abs(b - y)); };
  /* Each option of an effect step becomes the squares to click for it: { t, sq, ks (what each click is), at (board changes done after n clicks),
     ops, ord (in order: a piece moves, or SEQ), need (clicks after which a single option left is taken), ray (direction effects: any square that way), dir }. */
  function clickable(s, opts) {
    const w = s.q[s.q.length - 1] || { k: '' }, name = /^[@~*]/.test(w.k) ? w.k.slice(1) : '', first = w.k[0] === '@' && FIRST.has(name);
    let pre = 0; const all = opts.map(t => t.ops || []);
    if (all.length > 1) while (all.every(o => o.length > pre && JSON.stringify(o[pre]) === JSON.stringify(all[0][pre]))) pre++;
    const stopHere = opts.filter((t, i) => all[i].length === pre), qTop = t => t.q.length ? t.q[t.q.length - 1] : {};
    const gates = new Set(stopHere.map(t => t.gw));
    // A move that could count as the standard or the combat move counts as the standard one: the combat move left over can do more.
    const spare = t => ['fSC', 'cav'].includes(qTop(t).k) ? qTop(t).c || 0 : 0, wasted = (t, n) => ['fSC', 'cav'].includes(w.k) && opts.some((o, i) => i !== n && JSON.stringify(all[i]) === JSON.stringify(all[n]) && spare(o) > spare(t));
    return again(s, opts.filter((t, i) => all[i].length === 0 || !wasted(t, i)).map(t => {
      const n = opts.indexOf(t), full = all[n], ops = full.slice(pre), cl = [], res = { t, ops: full, pre, ord: !first && (SEQ.has(name) || ops.some(o => o[0] === 'move')), need: 1 };
      let moved = null, any = false;
      const add = (i, k, m) => { const l = cl[cl.length - 1]; if (l && l.sq === i) l.done = pre + m; else cl.push({ sq: i, k, done: pre + m }); };
      if (w.k[0] === '@' && RINGS.has(name)) { const ray = sv()._.SQS.filter(i => far(i, w.sq) === n + 1); return { ...res, ord: false, sq: [ray[0]], ks: ['ring' + (n + 1)], at: [full.length], ray, ring: n + 1 }; }
      if (t.edge != null) return { ...res, sq: [], ks: [], at: [], label: `Direction ${ARROW[t.edge]}` }; // no square that way to click
      if (ops[0] && ops[0][0] === 'dir') { const ray = rayOf(w.sq, ops[0][1]); return { ...res, ord: false, sq: [ray[0]], ks: ['dir'], at: [full.length], ray, dir: ops[0][1] }; }
      if (name === 'Ice Wyvern' && w.k[0] === '@' && ops.length === 2) return { ...res, ord: true, need: 2, sq: [w.sq, ops[0][1]], ks: ['move', 'to'], at: [pre, full.length] };
      const lm = ops[ops.length - 1];
      if (name === 'Singularity' && lm && lm[0] === 'move') return { ...res, ord: true, sq: [lm[2], lm[1]], ks: ['square', 'last'], at: [pre, full.length] };
      (first ? ops.slice(0, 1) : ops).forEach(([k, i, j], m) => {
        if (k === 'move') { const l = cl[cl.length - 1]; if (moved === i && cl.length > 1) { l.sq = j; l.done = pre + m + 1; } else { add(i, 'move', m); add(j, 'to', m + 1); } moved = j; if (!any) { res.need = cl.length; any = true; } }
        else { add(i, k === 'place' || k === 'conv' ? k + j : k, m + 1); if (k === 'swap') add(j, k, m + 1); }
      });
      if (!cl.length && t.gw >= 0 && gates.size > 1) add(t.gw, 'gate', 0);
      if (!cl.length && stopHere.length > 1 && qTop(t).p >= 0 && qTop(t).p !== w.p) add(qTop(t).p, `use:${qTop(t).m || ''}:${qTop(t).n || ''}`, 0);
      if (!res.ord) { const seen = new Set(); for (let i = 0; i < cl.length; i++) if (seen.has(cl[i].sq)) cl.splice(i--, 1); else seen.add(cl[i].sq); }
      if (name === 'Translocationist' && cl.length > 2) res.pairs = true;
      for (const [c, k] of cardsOf(s, t)) cl.push({ sq: 'card:' + c, k, done: full.length });
      return { ...res, sq: cl.map(c => c.sq), ks: cl.map(c => c.k), at: cl.map(c => c.done) };
    }));
  }
  // Cards an option discards, takes back or keeps: they are clicked in the hand ('card:Name' among the squares).
  const flaresOf = s => s.flare < 0 ? [] : [s.flare, ...(s.fx || [])];
  function cardsOf(s, t) {
    const out = [], w = s.q[s.q.length - 1], minus = (a, b) => { const l = a.slice(); for (const c of b) { const i = l.indexOf(c); if (i >= 0) l.splice(i, 1); } return l; };
    if (w && w.k === 'frz') return s.frozen ? [[t.frozen, 'keep']] : [];
    for (const c of minus(s.hand, t.hand)) out.push([c, 'discard']);
    for (const f of minus(flaresOf(s), flaresOf(t))) out.push([`Flare #${f + 1}`, 'discard']);
    if (s.pend && !t.pend) out.push([s.pend, t.hand.length > s.hand.length ? 'return' : 'discard']);
    return out;
  }
  /* The same square meaning two things is settled by clicking it again (Alex, 2026-12-25: control everything on the board): a piece that may move or be
     upgraded, the rank of a placed piece, the Unicorn's action. `tap` = how many extra clicks, `badge` = the sign on the square for click n. */
  function again(s, cands) {
    const on = cands.filter(c => typeof c.sq[0] === 'number'), first = new Map();
    for (const c of on) if (c.ord || c.sq.length === 1) { const k = c.ks[0]; if (!first.has(c.sq[0])) first.set(c.sq[0], new Set()); first.get(c.sq[0]).add(k); }
    const rep = (c, n, k0, k, sign) => { const sq = c.sq[0], x = Array(n).fill(0); Object.assign(c, { sq: [...x.map(() => sq), ...c.sq], ks: [k0, ...x.map(() => k), ...c.ks.slice(1)], at: [...x.map(() => c.pre), ...c.at], ord: true, need: c.need > 1 ? c.need + n : 1, tap: n, badge: Object.fromEntries(x.map((_, i) => [i + 1, sign])) }); };
    for (const c of on) {
      const ks = first.get(c.sq[0]); if (!ks || ks.size < 2 || !(c.ord || c.sq.length === 1)) continue;
      const pl = [...ks].filter(k => /^place\d/.test(k)).sort(), n = pl.indexOf(c.ks[0]);
      if (pl.length === ks.size) { if (n) rep(c, n, pl[0], 'rank', '▲'); }
      else if (ks.size === 2 && ks.has('move') && ks.has('up') && c.ks[0] === 'up') { const w = s.q[s.q.length - 1]; c.stay = w && w.sq === c.sq[0] && cands.every(x => x.sq.length); rep(c, 1, 'move', 'up2', '▲'); }
    }
    const p = on.length && on.every(c => c.sq[0] === on[0].sq[0]) ? on[0].sq[0] : -1;
    if (p >= 0 && !on.some(c => c.tap)) for (const c of cands) if (!c.sq.length && !c.label && c.t.act > s.act) { Object.assign(c, { sq: [p], ks: ['act'], at: [c.pre] }); rep(c, 1, 'move', 'act', '⚡'); }
    return cands;
  }
  // "1 combat move or 2 standard moves" is not asked: the first move tells. One that only a combat move can do was the combat move; any other is the
  // first standard move. spread puts those moves in the place of the options that only name the kind; via = the option each one goes through.
  function spread(opts, via) {
    const kind = t => { const w = t.q[t.q.length - 1]; return !t.lab && !(t.ops || []).length && !t.clk && w && w.k === 'G' ? w : null; }, out = opts.filter(t => !kind(t)), std = new Set(), at = o => JSON.stringify(o.ops);
    for (const t of opts.filter(kind).sort((a, b) => (kind(a).m === 'c') - (kind(b).m === 'c'))) for (const o of options(t, true)) {
      if (!(o.ops || []).length) continue; if (kind(t).m === 's') std.add(at(o)); else if (std.has(at(o))) continue;
      via.set(o, [t]); out.push(o);
    }
    return out;
  }
  // One step of an effect as clicks: { base: the state shown, cands, path(option) }.
  function stepOf(s, opts, click = clickable) { const via = new Map(); return { base: s, cands: click(s, spread(opts, via)), path: c => [...(via.get(c.t) || []), ...settle(c.t)] }; }
  // When the same square could mean two different things ("move it or upgrade it"), that is chosen first: the kinds to choose from, else null.
  function modes(cands) {
    const m = new Map(), c = cands.filter(x => x.sq.length); let two = false;
    for (const x of c) x.sq.slice(0, x.ord ? 1 : undefined).forEach((q, i) => { if (!m.has(q)) m.set(q, x.ks[i]); else if (m.get(q) !== x.ks[i]) two = true; });
    return two ? [...new Set(c.map(x => x.ks[0]))] : null;
  }
  const moveText = (m, n) => `${+n === 1 ? '1' : `up to ${n}`} ${{ s: 'standard', c: 'combat' }[m] || ''} move${+n === 1 ? '' : 's'}`;
  function modeText(k) {
    const u = /^use:(\w*):(\d*)/.exec(k), v = +(/-?\d+$/.exec(k) || [0])[0];
    return u ? cap(moveText(u[1], u[2])) : /^place\d|^place-/.test(k) ? `Place ${v > 0 ? 'a' : 'an enemy'} ${RK[Math.abs(v)]} piece` : /^conv/.test(k) ? 'Convert a piece' : { move: 'Move a piece', up: 'Upgrade a piece', kill: 'Destroy a piece', down: 'Downgrade a piece', swap: 'Swap pieces', gate: 'Choose the Gateway' }[k] || k;
  }
  // What to click next, in words.
  function askText(ks) {
    if (ks.includes('ring1')) return 'Click a square next to it to destroy all non-legendary enemy pieces next to it, or a square two away (blue) to destroy all common enemy pieces up to distance 2.';
    ks = ks.filter(k => !['rank', 'up2', 'act'].includes(k)); if (!ks.length) return '';
    const f = k => /^place-/.test(k) ? 'a square for the enemy piece' : /^place/.test(k) ? 'a square to place a piece on' : /^conv/.test(k) ? 'an enemy piece to convert' : /^use/.test(k) ? 'the piece to move'
      : { move: 'the piece to move', to: 'where it moves', up: 'a piece to upgrade', kill: 'a piece to destroy', down: 'a piece to downgrade', swap: 'the pieces to swap', take: 'a piece to take', gate: 'the piece that becomes the Gateway', dir: 'a direction', discard: 'a card to discard', return: 'your pending being to take it back', keep: 'the card whose frozen effect you keep', square: 'an empty square', last: 'the piece that moves there last' }[k] || 'a square';
    return `Click ${[...new Set(ks.map(f))].join(' or ')}.`;
  }
  const TWICE = { up2: 'to upgrade it instead', act: 'to gain an action instead', rank: 'for a stronger piece' };
  // What clicking a square again would do, in words.
  function tapText(cands, clicks) {
    const c = cands.find(c => c.tap && fits(c, clicks) && clicks.length <= c.tap), k = c && c.ks[c.tap]; if (!k) return '';
    return clicks.length || k === 'rank' ? `Click ${k === 'rank' && !clicks.length ? 'the square' : 'it'} again ${TWICE[k]}.` : `Click the piece twice ${TWICE[k]}.`;
  }
  const fits = (c, clicks) => c.pairs ? clicks.every((x, i) => { const n = c.sq.indexOf(x); return n >= 0 && (i % 2 === 0 || c.sq[n ^ 1] === clicks[i - 1]); }) : c.ord ? clicks.length <= c.sq.length && clicks.every((x, i) => c.sq[i] === x) : clicks.every(x => c.sq.includes(x));
  // What a list of clicks means: {done: option} when it settles the choice, else the options still open, the complete ones and the squares to click next.
  function narrow(cands, clicks) {
    const open = cands.filter(c => c.sq.length && fits(c, clicks)), exact = clicks.length ? open.filter(c => c.sq.length === clicks.length) : [];
    if (clicks.length && open.length === 1 && (!open[0].ord || clicks.length >= open[0].need)) return { done: open[0] };
    if (exact.length && exact.length === open.length) { const inOrder = exact.filter(c => c.sq.every((x, i) => x === clicks[i])); if (inOrder.length === 1 && exact.length > 1) return { done: inOrder[0] }; }
    const next = new Map(); for (const c of open) c.sq.forEach((x, i) => { if (c.pairs && clicks.length % 2 ? x === c.sq[c.sq.indexOf(clicks[clicks.length - 1]) ^ 1] : c.ord ? i === clicks.length : !clicks.includes(x)) next.set(x, c.ks[i]); });
    return { open, exact, next: [...next.keys()], ks: [...new Set(next.values())] };
  }
  // Clicks that every option starts with (the piece is already known).
  function opening(cands) { const c = cands.filter(x => x.sq.length), p = lead(cands); return p.length && c.every(x => x.sq[0] === p[0] && x.sq[1] !== p[0]) ? p : []; }
  // The one piece every move starts with. When clicking that piece also means something (or a card may be clicked instead) it is not taken as clicked, but its moves can be clicked at once.
  function lead(cands) { const c = cands.filter(x => typeof x.sq[0] === 'number'); return c.length && c.every(x => x.ord && x.sq.length > 1 && x.sq[0] === c[0].sq[0]) ? [c[0].sq[0]] : []; }
  // What is on offer after these clicks, for both pages: narrow + the squares and cards to light up, the signs on them, and `quit`: the option that
  // applies when the player simply goes on with something else (another card, Submit). reads(i) = the clicks once i is clicked, or null.
  function offer(cands, all, clicks, plain) {
    const r = narrow(cands, clicks), soft = !clicks.length && !opening(cands).length ? lead(cands) : [], open = r.open || [], n = clicks.length, badge = {}, zone = {};
    let next = r.next || []; if (soft.length) next = [...new Set([...next, ...(narrow(cands, soft).next || []).filter(i => i !== soft[0])])];
    for (const c of open) { if (c.badge && c.badge[n]) badge[c.sq[n]] = c.badge[n]; if (c.ring) for (const i of c.ray) { zone[i] = c.ring; if (!next.includes(i)) next.push(i); } }
    const ex = r.exact || [], last = clicks[n - 1], end = n && ex.length === 1 && ex[0].ord && n > opening(cands).length && !next.includes(last) ? ex[0] : null; if (end) badge[last] = '✓';
    const stops = all.filter(c => !c.sq.length && plain(c)), moved = n > opening(cands).length, quit = moved && ex.length ? ex.length === 1 ? ex[0] : null : stops.length === 1 ? stops[0] : all.find(c => c.stay) || null;
    const reads = i => { for (const l of [[...clicks, i], ...(soft.length ? [[...soft, i]] : []), [i]]) { const x = narrow(cands, l); if (x.done || (x.open || []).length) return { clicks: l, done: x.done }; } return null; };
    return { ...r, next: next.filter(i => typeof i === 'number'), cards: next.filter(i => typeof i === 'string').map(c => c.slice(5)), badge, zone, end, quit, reads };
  }
  // The board with the clicks so far carried out (only what every option still open agrees on).
  function applyOps(b0, ops) {
    const b = Array.from(b0); for (const [k, i, j] of ops) { if (k === 'move') { b[j] = b[i]; b[i] = 0; } else if (k === 'kill' || k === 'take') b[i] = 0; else if (k === 'place' || k === 'conv') b[i] = j; else if (k === 'extra') b[i] = 2; else if (k === 'up') b[i] += Math.sign(b[i]); else if (k === 'down') b[i] -= Math.sign(b[i]); else if (k === 'swap') { const v = b[i]; b[i] = b[j]; b[j] = v; } } return b;
  }
  function soFar(s, cands, clicks) {
    if (!cands.length) return s.b;
    let open = cands.filter(c => fits(c, clicks) && (c.sq.length || !clicks.length)); const lo = clicks.length ? Math.min(...open.map(c => c.tap || 0)) : 0; if (clicks.length) open = open.filter(c => (c.tap || 0) === lo); // clicked once: a common piece, not yet the stronger one
    const c = open[0], shared = o => open.every(x => x.ops.some(y => JSON.stringify(y) === JSON.stringify(o)));
    if (!c) return s.b; const base = c.ops.slice(0, c.pre); if (!clicks.length || c.dir != null || c.ring) return applyOps(s.b, base);
    if (c.ord) { let n = c.pre; const end = c.at[clicks.length - 1]; while (n < end && open.every(x => JSON.stringify(x.ops[n]) === JSON.stringify(c.ops[n]))) n++; return applyOps(s.b, c.ops.slice(0, n)); }
    const whole = open.filter(x => x.sq.length === clicks.length); if (whole.length === 1) return applyOps(s.b, whole[0].ops); // what "Done" would give
    return applyOps(s.b, [...base, ...c.ops.slice(c.pre).filter(o => clicks.includes(o[1]) && (o[0] !== 'swap' || clicks.includes(o[2])) && shared(o))]);
  }

  /* ---------- summoning ---------- */
  const USES = new Set(['Master of Intrigue', 'Clan Guardian', 'Two-Headed Dragon']);
  // How a summon is turned: the squares its pattern uses, its marked squares and arrows; `sig` is the same when the difference cannot matter.
  function turnOf(t) {
    const st = t.q[t.q.length - 1], c = sv()._.CARD()[t.lab[1]], v = c.vars[st.v], [x, y] = sv()._.xy(t.lab[2]), on = l => l.map(([dx, dy]) => sv()._.at(x + dx, y + dy)).filter(i => i >= 0).sort((a, b) => a - b);
    const marks = { p: on(v.p), r: on(v.r), y: on(v.y) }, arrows = v.arrows.slice().sort();
    return { used: st.u, marks: [...marks.p, ...marks.r, ...marks.y], arrows, pick: t.lab[3], sig: JSON.stringify([marks, arrows, USES.has(c.name) ? st.u.slice().sort() : 0, t.lab[3] ?? -1]) };
  }
  // The different ways to summon `name` on square sq.
  function summonsOn(opts, name, sq) { const m = new Map(); for (const t of opts) if (t.lab && t.lab[0] === 'summon' && t.lab[1] === name && t.lab[2] === sq) { const w = turnOf(t); if (!m.has(w.sig)) m.set(w.sig, { t, ...w }); } return [...m.values()]; }

  // A summon that fits in several ways: the options of its effect over all of them, so that the choice is made with the effect itself.
  // Returns { base: the state shown, cands, path(option) }.
  function fold(ways) {
    const base = ways[0].t, from = new Map(), seen = new Set(), opts = [];
    for (const w of ways) for (const o of options(w.t, true)) { const d = (o.ops || [])[0], k = sig(o) + (d && d[0] === 'dir' ? d[1] : '') + wayOf(o); if (!seen.has(k)) { seen.add(k); opts.push(o); from.set(o, w.t); } }
    const st = stepOf(base, opts); return { ...st, path: c => { const p = st.path(c); return [from.get(p[0]), ...p]; } };
  }

  /* ---------- goals ---------- */
  // goals: 'win' | 'legend' | 'kill' | {task: name} | {points: n} = net n points: your score minus the opponent's goes up by n this turn (best task on offer, legendary pieces won and lost) | {want, n} = a made-up task. Every one has to be met at the end of the turn (one task claimed at most).
  // Made-up tasks, {want: key, n}: text(n), what counts, and the number reached in a state. Upgraded = heroic or legendary, as on the real tasks.
  const own = (s, f) => { let n = 0; for (let i = 0; i < 81; i++) if (f(s.b[i], i)) n++; return n; }, hue = i => sv()._.RED[i] || sv()._.GREEN[i];
  const WANTS = {
    kills: [n => `Destroy ${n} enemy pieces`, 'Enemy pieces you destroy this turn, of any rank. A piece that a card counts twice counts twice here.', s => s.d[0] + s.d[1] + s.d[2]],
    upkills: [n => `Destroy ${n} upgraded enemy pieces`, 'Heroic and legendary enemy pieces you destroy this turn. A piece that a card counts twice counts twice here.', s => s.d[1] + s.d[2]],
    legkills: [n => `Destroy ${n} enemy legendary pieces`, 'All in this one turn. A piece that a card counts twice counts twice here.', s => s.d[2]],
    beings: [n => `Summon ${n} beings`, 'All in this one turn. Legends count too.', s => s.sm[0]],
    colored: [n => n === 9 ? 'Take every colored square' : `Have pieces on ${n} colored squares`, 'Your pieces of any rank on red and green squares at the end of the turn. There are 4 red and 5 green squares.', s => own(s, (v, i) => v > 0 && hue(i))],
    upcolored: [n => `Have ${n} upgraded pieces on colored squares`, 'Your heroic and legendary pieces on red and green squares at the end of the turn.', s => own(s, (v, i) => v > 1 && hue(i))],
    reds: [n => n === 4 ? 'Take all 4 red squares' : `Have pieces on ${n} red squares`, 'Your pieces of any rank at the end of the turn.', s => own(s, (v, i) => v > 0 && sv()._.RED[i])],
    greens: [n => n === 5 ? 'Take all 5 green squares' : `Have pieces on ${n} green squares`, 'Your pieces of any rank at the end of the turn.', s => own(s, (v, i) => v > 0 && sv()._.GREEN[i])],
    center: [n => n === 9 ? 'Fill all nine central squares' : `Have pieces on ${n} central squares`, 'Your pieces of any rank on the darker squares in the middle at the end of the turn.', s => own(s, (v, i) => v > 0 && sv()._.CENTRAL()[i])],
    legends: [n => `Have ${n} legendary pieces on the board`, 'Your own, at the end of the turn.', s => own(s, v => v === 3)],
    legsummons: [n => `Summon ${n} legends`, 'All in this one turn. You still have only 3 legendary pieces.', s => s.sm[4]],
    flares: [n => n === 12 ? 'Play all 12 flares' : `Play ${n} flares`, 'All in this one turn. A flare counts when at least one of its halves was usable.', s => s.fp],
    warps: [n => `Use ${n} warp effects`, 'All in this one turn. A copied warp effect counts too.', s => s.wp],
    allwarps: [n => n === 11 ? 'Play all 11 warp effects' : `Play ${n} different warp effects`, 'All in this one turn, each one from its own card in your hand. Copied warp effects don\'t count.', s => { let n = 0; for (let m = s.wm; m; m &= m - 1) n++; return n; }],
    thaws: [n => `Thaw ${n} frozen effects`, 'All in this one turn. Only one frozen effect can be in play at a time.', s => s.th],
    gatered: [n => 'Put the Gateway on a red square', 'Where it stands at the end of the turn.', s => s.gw >= 0 && sv()._.RED[s.gw] ? 1 : 0],
    pieces: [n => `Have ${n} pieces on the board`, 'Your own, of any rank, at the end of the turn. You have 17 common and heroic pieces and 3 legendary ones.', s => own(s, v => v > 0)],
    nocommon: [n => 'Have no common pieces left', 'No common piece of yours may be on the board at the end of the turn.', s => own(s, v => v === 1) ? 0 : 1],
    upgraded: [n => `Have ${n} upgraded pieces`, 'Your heroic and legendary pieces at the end of the turn.', s => own(s, v => v > 1)],
    maze: [n => 'Guide the marked piece to the exit', 'The piece with the ring has to stand on the square with the flag at the end of the turn. It may be upgraded, but if it is destroyed, the way is lost.', s => s.mz >= 0 && s.mz === s.mx ? 1 : 0],
    nokill: [n => 'Destroy no enemy piece', 'Every piece of the maze has to survive the turn. Your own pieces may be destroyed.', s => s.d[0] + s.d[1] + s.d[2] ? 0 : 1],
    peace: [n => 'Destroy nothing', 'No piece of either side is destroyed this turn. Moving or summoning onto a piece destroys it, and so does converting it.', s => s.kn ? 0 : 1],
    empty: [n => 'Empty the board', 'No piece is left on the board at the end of the turn: not one of theirs, not one of yours.', s => own(s, v => v) ? 0 : 1],
    clear: [n => 'Wipe out the opponent', 'No enemy piece is left on the board at the end of the turn, however it went.', s => own(s, v => v < 0) ? 0 : 1],
    alone: [n => 'Leave no upgraded enemy piece', 'The opponent has only common pieces, or none, at the end of the turn.', s => own(s, v => v < -1) ? 0 : 1],
  };
  const goalNote = g => g.say ? g.say[1] : g.want ? WANTS[g.want][1] : '', reached = (g, s) => WANTS[g.want][2](s);
  function goalText(g) {
    if (g.say) return g.say[0]; // its own words, for a themed puzzle
    return g.want ? WANTS[g.want][0](g.n) : g === 'win' ? 'Win the game' : g === 'legend' ? 'Summon a legend' : g === 'kill' ? 'Destroy an enemy legendary piece' : g.points ? `Net ${g.points} point${g.points === 1 ? '' : 's'} this turn` : `Claim ${g.task}`;
  }
  function check(pos, goals, s) {
    const T = goals.find(g => g.task), j = sv().judge(pos, T ? { task: T.task } : {}), okT = !T || sv().TASKS[T.task](s);
    const end = (okT ? j : sv().judge(pos, {})).endInfo(s);
    const [m0, o0] = sv().judge({ ...pos, offer: [] }, {}).scores(sv()._.initState(pos)), [m1, o1] = sv().judge(pos, {}).scores(s);
    return { end, moved: [m1 - m0, o1 - o0], met: goals.map(g => g === 'win' ? okT && end.win : g === 'legend' ? s.sm[4] > 0 : g === 'kill' ? s.d[2] > 0 : g.want ? reached(g, s) >= g.n : g.points ? gained(pos)(s) >= g.points : okT), gain: gained(pos)(s) };
  }
  // Points gained on the opponent since the start of the turn, had it ended in s.
  const gained = pos => { const lead = (j, s) => { const [a, b] = j.scores(s); return a - b; }, J = sv().judge(pos, {}), was = lead(sv().judge({ ...pos, offer: [] }, {}), sv()._.initState(pos)); return s => lead(J, s) - was; };
  const start = pos => settle({ ...sv()._.initState(pos), pu: 1 })[0]; // pu: with no piece left, placing picks one up from the board
  // Play a stored solution: the list of [state, ...] stops, one per choice; null when it no longer fits the rules.
  function walk(pos, sol) {
    const out = [[start(pos)]]; for (const k of sol) { const p = out[out.length - 1], last = p[p.length - 1], at = x => options(x).find(t => key(t) === k); let t; const b = sv().blow(last);
      if (b && (t = at(b))) p.push(b); else t = at(last); if (!t) return null; out.push(settle(t)); } return out;
  }
  return { nm, cap, sig, clicks, wayOf, key, options, settle, describe, opsText, sideText, labelText, clickable, modes, modeText, moveText, askText, narrow, opening, offer, again, tapText, stepOf, soFar, fold, summonsOn, goalText, goalNote, reached, WANTS, check, gained, start, walk };
})();

/* ---------- the page ---------- */
const PZ_LEVEL = { 1: 'Tricky', 2: 'Hard', 3: 'Fiendish' };
const PZ_ABOUT = { 1: 'Up to 3 plays, from real games.', 2: '4 or 5 plays, from real games.', 3: '6 plays or more, from real games.' };
const PZ_COL = ['#f3d36b', '#a9c4ec', '#c6a5dc', '#a5c98b', '#f0b08a', '#9fd3cf', '#f2b3c0', '#cdd36f', '#cbbfa8'];
let PZ_LIST = null, PZ_BATCH = [], PZ = null, PZ_SV = null, PZ_SHOW = 'all';
const pzVersion = () => { const m = ([...document.scripts].map(s => s.src).find(s => /puzzle\.js\?v=/.test(s)) || '').match(/v=(\d+)/); return '?v=' + (m ? m[1] : ''); };
const pzScript = name => new Promise((ok, no) => { const el = document.createElement('script'); el.src = 'assets/' + name + pzVersion(); el.onload = ok; el.onerror = () => no(new Error(name)); document.head.append(el); });
// Two layouts of the menu: the list (pzMenu) and the walkable map (puzzlemap.js, loaded when first opened). #/puzzles shows the one used last.
let PZ_MAP = null;
const pzOnMap = () => store.get('tk-puzzle-view', 'list') === 'map';
async function pzOpenMap() {
  const at = location.hash;
  try { await (PZ_MAP = PZ_MAP || (async () => { await new Promise(ok => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'assets/puzzlemap.css' + pzVersion(); l.onload = l.onerror = ok; document.head.append(l); }); await pzScript('puzzlemap-art.js'); await pzScript('puzzlemap.js'); })()); }
  catch (e) { PZ_MAP = null; $('#app').innerHTML = `<p class="bad">Could not load the map: ${esc(e.message)}. <a href="#/puzzles/list">Open the list</a></p>`; return; }
  if (location.hash === at) pmMap();
}
async function pzLoad() {
  if (!PZ_LIST) { const d = await fetch('data/puzzles.json?t=' + Date.now()).then(r => r.json()); PZ_BATCH = d.batches || []; PZ_LIST = d.puzzles; }
  if (typeof SV === 'undefined') await (PZ_SV = PZ_SV || pzScript('solver.js').catch(e => { PZ_SV = null; throw e; }));
  SV.setCards(S.cards);
}
const pzSolved = () => store.get('tk-puzzles', []);
const pzScored = p => p.goals.some(g => g === 'win' || g.points); // the tasks on offer matter
const PZ_SKINS = ['Northern', 'Southern']; // the same pieces for you (teal) and the opponent (red) in every puzzle, whatever the cards
const pzHand = h => { const L = legendSet(); return h.slice().sort((a, b) => L.has(a) - L.has(b) || a.localeCompare(b)); }; // beings, then legends (the flare is drawn last)
// Cards held several times are shown once, with their number.
const pzCount = l => { const m = new Map(); for (const c of l) m.set(c, (m.get(c) || 0) + 1); return [...m]; };
const pzFlares = s => s.flare < 0 ? [] : [s.flare, ...(s.fx || [])];
const pzFlaresOf = p => p.pos.flare < 0 ? [] : [p.pos.flare, ...(p.pos.flares || [])];
const pzFree = s => s.act > 50; // unlimited actions
const pzHolds = p => p.library ? 'Every card in the game' : [...pzCount(pzHand(p.pos.hand)).map(([c, n]) => n > 1 ? `${n} × ${c}` : c), ...(p.pos.flares ? [`${pzFlaresOf(p).length} flares`] : [])].join(', ');
const pzGoals = p => p.goals.map(PZE.goalText);
const pzName = p => { const b = p.title ? null : PZ_BATCH.find(b => b.key === p.batch); return p.title || (b ? `${b.title} ${PZ_LIST.filter(x => x.batch === b.key).indexOf(p) + 1}` : `Puzzle ${p.id}`); };
// The menu in play order: the themed batches of puzzles.json, then the puzzles from real games by level.
// The practice puzzles belong to the tutorial: they are not in the menu or the counts (all = with them).
function pzGroups(all) {
  const keys = new Set(PZ_BATCH.map(b => b.key));
  return [...PZ_BATCH.map((b, i) => ({ title: b.title, about: b.about || '', col: PZ_COL[(i + 3) % PZ_COL.length], list: PZ_LIST.filter(x => x.batch === b.key), key: b.key, tut: b.key === 'practice' })).filter(g => all || !g.tut),
    ...[1, 2, 3].map(l => ({ title: PZ_LEVEL[l], about: PZ_ABOUT[l], col: PZ_COL[l - 1], real: true, list: PZ_LIST.filter(x => !keys.has(x.batch) && (x.level || 1) === l) }))].filter(g => g.list.length);
}
const pzGroupOf = p => pzGroups(true).find(g => g.list.includes(p));
/* Kept in the browser: tk-puzzles = solved ids, tk-puzzle-log = how each was first solved, tk-puzzle-save = turns in progress, tk-puzzle-days = days on which the puzzle of the day was solved. */
const pzDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The same puzzle for everyone on a date: the real-game puzzles in a fixed shuffled order, one a day.
function pzDaily() {
  const mix = n => { n = Math.imul(n ^ 0x9e37, 0x85ebca6b); n ^= n >>> 13; return Math.imul(n, 0xc2b2ae35) >>> 0; }, l = pzGroups().filter(g => g.real).flatMap(g => g.list).sort((a, b) => mix(a.id) - mix(b.id)), d = new Date();
  const own = PZ_LIST.find(x => x.day === pzDay()); if (own) return own; // made for this date
  return l.length ? l[Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5) % l.length] : null;
}
function pzStreak() { const days = new Set(store.get('tk-puzzle-days', [])), d = new Date(); let n = 0; if (!days.has(pzDay(d))) d.setDate(d.getDate() - 1); while (days.has(pzDay(d))) { n++; d.setDate(d.getDate() - 1); } return n; }
const pzClock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const pzTick = '<svg class="pztick" width="20" height="20" viewBox="0 0 20 20" role="img" aria-label="Solved"><circle cx="10" cy="10" r="10"/><path d="M5.5 10.5l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/* ---------- the same progress on every device ----------
   In a browser with a GitHub token and a chosen name, progress is also saved to puzzles/<name>.json on the branch playtest (not main: every push there rebuilds the site). Reading merges, so nothing solved is ever lost. The name is asked for because two people may use the same token. */
const PZ_BRANCH = 'playtest', PZS = { at: 0, busy: false, again: false, err: '', timer: 0 }, pzFile = n => `puzzles/${n.toLowerCase()}.json`;
const pzName0 = () => { const n = store.get('tk-puzzle-me', null) || (store.get('tk-mekari', null) || {}).name; return PEOPLE.includes(n) ? n : ''; }; // a name chosen on the Mekari page counts here too
const pzMe = () => store.get('tk-token', '') ? pzName0() : '';
function pzClean(d) {
  const o = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {}, L = x => Array.isArray(x) ? x : [], N = x => +x || 0, map = (m, f) => Object.fromEntries(Object.entries(o(m)).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, v]) => [k, f(o(v))])); d = o(d);
  const old = Date.now() - 60 * 864e5, save = map(d.save, v => v.x ? { x: 1, at: N(v.at) } : { h: L(v.h).map(k => L(k).map(String)), ...(L(v.a).length ? { a: v.a.map(k => L(k).map(String)) } : {}), t: N(v.t), tries: N(v.tries), seen: !!v.seen, at: N(v.at) });
  for (const k in save) if (save[k].x && save[k].at < old) delete save[k];
  return { solved: [...new Set(L(d.solved).filter(x => /^(number|string)$/.test(typeof x)))].sort((a, b) => String(a) < String(b) ? -1 : 1), log: map(d.log, v => ({ on: String(v.on || ''), t: N(v.t), plays: N(v.plays), tries: N(v.tries), seen: !!v.seen })), days: [...new Set(L(d.days).map(String))].sort(), save };
}
function pzMerge(a, b) {
  const log = { ...a.log }, save = { ...a.save };
  for (const [k, v] of Object.entries(b.log)) { const w = log[k]; if (!w) { log[k] = v; continue; } const first = v.on < w.on || (v.on === w.on && v.t < w.t) ? v : w, clean = [v, w].filter(x => !x.seen).map(x => x.plays); log[k] = { ...first, plays: first.seen || !clean.length ? first.plays : Math.min(...clean) }; }
  for (const [k, v] of Object.entries(b.save)) { const w = save[k]; if (!w || v.at > w.at || (v.at === w.at && (v.t || 0) > (w.t || 0))) save[k] = v; }
  return pzClean({ solved: [...a.solved, ...b.solved], log, days: [...a.days, ...b.days], save });
}
const pzMine = () => pzClean({ solved: store.get('tk-puzzles', []), log: store.get('tk-puzzle-log', {}), days: store.get('tk-puzzle-days', []), save: store.get('tk-puzzle-save', {}) });
function pzKeep(d) { store.set('tk-puzzles', d.solved); store.set('tk-puzzle-log', d.log); store.set('tk-puzzle-days', d.days); store.set('tk-puzzle-save', d.save); }
// Another name has its own progress. What was played before any name was chosen goes with the first one.
function pzSetName(n) { const old = pzName0(); if (n !== old && old) { store.set('tk-puzzle-of-' + old, pzMine()); pzKeep(pzClean(store.get('tk-puzzle-of-' + n, {}))); } store.set('tk-puzzle-me', n); PZS.at = 0; }
function pzShare(ms) { if (!pzMe()) return; clearTimeout(PZS.timer); PZS.timer = setTimeout(pzSync, ms); }
async function pzSync() {
  const me = pzMe(); if (!me) return; if (PZS.busy) { PZS.again = true; return; }
  clearTimeout(PZS.timer); PZS.timer = 0; PZS.busy = true; PZS.err = ''; pzSyncShow(); const text = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  try {
    for (let i = 0; ; i++) {
      let f = null; try { f = await gh(`/contents/${pzFile(me)}?ref=${PZ_BRANCH}&t=${Date.now()}`); } catch (e) { if (!/^GitHub 404/.test(e.message)) throw e; }
      if (pzMe() !== me) { PZS.again = true; break; }
      const far = pzClean(f ? JSON.parse(text(f.content)) : {}), mine = pzMine(), all = pzMerge(mine, far), was = JSON.stringify(mine);
      if (JSON.stringify(all) !== was) { pzKeep(all); pzTakeUp(mine, all); }
      if (JSON.stringify(all) === JSON.stringify(far)) break;
      const content = btoa(Array.from(new TextEncoder().encode(JSON.stringify(all)), c => String.fromCharCode(c)).join(''));
      try { await gh(`/contents/${pzFile(me)}`, { method: 'PUT', body: JSON.stringify({ message: `Puzzle progress: ${me}`, content, branch: PZ_BRANCH, ...(f ? { sha: f.sha } : {}) }) }); break; }
      catch (e) { if (i > 1 || !/^GitHub (409|422)/.test(e.message)) throw e; } // saved from another device meanwhile: merge again
    }
    PZS.at = Date.now();
  } catch (e) { PZS.err = /^GitHub (401|403)/.test(e.message) ? "GitHub didn't accept this browser's token for saving." : /^GitHub/.test(e.message) ? e.message.slice(0, 120) : 'No connection to GitHub.'; }
  PZS.busy = false; if (PZS.again) { PZS.again = false; pzShare(500); } pzSyncShow();
}
// Newer progress arrived: redraw the menu, or take up the open puzzle where the other device left it.
function pzTakeUp(was, all) {
  if ($('.pzhome')) { const y = scrollY; pzMenu(); window.scrollTo(0, y); return; }
  if (!$('#pzB') || !PZ || PZ.done || PZ.sol) return; const k = PZ.p.id, h = x => JSON.stringify([(x && x.h) || [], (x && x.a) || []]);
  if (h(was.save[k]) !== h(all.save[k])) { pzOpen(PZ.p); toast('Continued from your other device.'); }
}
function pzSyncShow() {
  const el = $('#pzSync'); if (!el) return; const tok = !!store.get('tk-token', ''), me = pzName0(), pick = l => l.map(n => `<button type="button" data-me="${n}">${n}</button>`).join('');
  el.innerHTML = !tok ? 'Your progress is kept in this browser only. With a GitHub token on the <a href="#/settings">Settings</a> page it is saved for all your devices.'
    : !me ? `Save your progress for all your devices as ${pick(PEOPLE)}`
    : `${PZS.err ? `<span class="bad">${esc(PZS.err)}</span> Your progress is safe in this browser. <button type="button" id="pzRetry">Try again</button>` : PZS.busy ? `Saving as ${esc(me)}…` : `Saved for all your devices as ${esc(me)}.`} <span>Not ${esc(me)}? ${pick(PEOPLE.filter(n => n !== me))}</span>`;
  el.querySelectorAll('[data-me]').forEach(b => b.onclick = () => { pzSetName(b.dataset.me); pzMenu(); pzSync(); }); const r = $('#pzRetry'); if (r) r.onclick = pzSync;
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden ? PZS.timer : ($('.pzhome') || $('#pzB')) && Date.now() - PZS.at > 30000) pzSync(); });
async function pagePuzzles(id) {
  $('#app').innerHTML = '<p class="muted">Loading…</p>'; const at = location.hash;
  try { await pzLoad(); } catch (e) { $('#app').innerHTML = `<p class="bad">Could not load the puzzles: ${esc(e.message)}</p>`; return; }
  if (location.hash !== at) return;
  if (pzMe() && Date.now() - PZS.at > 30000) pzSync(); // what other devices saved
  if (id === 'tutorial') return pageTutorial(); // tutorial.js
  const p = PZ_LIST.find(x => String(x.id) === id); if (p) return pzOpen(p); // batch puzzles have ids such as "movement-3"
  if (id === 'map' || id === 'list') store.set('tk-puzzle-view', id);
  if (pzOnMap()) pzOpenMap(); else pzMenu();
}
const pzMini = x => `<div class="pzmini">${pzBoard(PZE.start(x.pos), x, { mini: true })}</div>`;
const pzTile = (x, g, solved, going) => `<a class="pztile ${solved ? 'solved' : ''}" style="--c:${g.col}" href="#/puzzles/${x.id}" data-nocard>${pzMini(x)}<div class="pztt"><b>${esc(pzName(x))}</b>${solved ? `<span class="pzdone">${pzTick}Solved</span>` : going ? '<span class="pzgoing">In progress</span>' : ''}</div><div class="pztg">${pzGoals(x).map(esc).join('<br>')}</div><div class="pztf">${x.batch ? `<span>${esc(pzHolds(x))}</span>` : deckTag(x.school)}${x.source && x.source.undos >= 10 ? `<span>${x.source.undos} undos in the real game</span>` : ''}</div></a>`;
function pzMenu() {
  const done = new Set(pzSolved()), save = store.get('tk-puzzle-save', {}), going = x => ['h', 'a'].some(k => ((save[x.id] || {})[k] || []).length), day = pzDaily(), today = store.get('tk-puzzle-days', []).includes(pzDay()), streak = pzStreak(), groups = pzGroups();
  const mini = pzMini, show = x => PZ_SHOW === 'all' || done.has(x.id) === (PZ_SHOW === 'done'), tile = (x, g) => pzTile(x, g, done.has(x.id), going(x));
  $('#app').innerHTML = `<div class="pzhome"><header class="pzhead"><h1>Puzzles</h1><p>One turn. Meet every goal.</p><div class="pzview" role="group" aria-label="Layout"><a href="#/puzzles/list" aria-current="page">List</a><a href="#/puzzles/map">Map</a></div></header>
    ${day ? `<a class="pzday" style="--c:${pzGroupOf(day).col}" href="#/puzzles/${day.id}" data-nocard>${mini(day)}<div><div class="pzdate">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div><h2>Puzzle of the day</h2><p>${pzGoals(day).map(esc).join('<br>')}</p><p class="pzdl">${esc(pzGroupOf(day).title)}</p><span class="pzpill dark">${today ? 'Solved today' : going(day) ? 'Continue' : 'Play'}</span></div></a>` : ''}
    <div class="pzstats"><button type="button" id="pzMine" title="Show the puzzles you have solved"><b>${groups.flatMap(g => g.list).filter(x => done.has(x.id)).length}<small>/${groups.flatMap(g => g.list).length}</small></b><span>solved</span></button><div><b>${streak}</b>day streak</div><div class="pzfilter" role="group" aria-label="Puzzles shown">${[['all', 'All'], ['todo', 'Unsolved'], ['done', 'Solved']].map(([k, l]) => `<button data-show="${k}" aria-pressed="${PZ_SHOW === k}">${l}</button>`).join('')}</div></div><div id="pzSync" data-nocard></div>
    ${groups.map((g, i) => { const nx = g.list.find(x => !done.has(x.id)), n = g.list.filter(x => done.has(x.id)).length, l = g.list.filter(show); return l.length ? `${g.key && !i ? '<div class="pzpart"><h2>Puzzle sets</h2><p>Harder as they go.</p></div>' : g.real && !(groups[i - 1] || {}).real ? '<div class="pzpart"><h2>From real games</h2><p>Full positions from the games between Alex and Furf.</p></div>' : ''}<section class="${g.key ? 'small' : ''}" style="--c:${g.col}"><div class="pzsec"><h3 data-nocard>${esc(g.title)}</h3>${g.key === 'easy' ? '<a class="pzlearn" href="#/puzzles/tutorial">New to the game? Learn to play</a>' : ''}<span class="pzprog" title="${n} of ${g.list.length} solved"><i style="width:${100 * n / g.list.length}%"></i></span><b>${n}/${g.list.length}</b>${nx ? `<a class="pzpill" href="#/puzzles/${nx.id}" aria-label="${n ? 'Continue' : 'Start'} ${esc(g.title)}">${n ? 'Continue' : 'Start'}</a>` : ''}<p>${esc(g.about)}</p></div><div class="pztiles">${l.map(x => tile(x, g)).join('')}</div></section>` : ''; }).join('') || '<p class="pznone">No puzzles here yet.</p>'}</div>`;
  pzSyncShow();
  $('#pzMine').onclick = () => { PZ_SHOW = 'done'; pzMenu(); };
  document.querySelectorAll('.pzfilter button').forEach(b => b.onclick = () => { PZ_SHOW = b.dataset.show; const y = scrollY; pzMenu(); window.scrollTo(0, y); });
}
// The board of a state. o.next = squares to click, o.sel = squares chosen, o.used / o.mark = outlined squares, o.last = squares changed by the last step.
function pzBoard(s, p, o = {}) {
  const xm = p.theme === 'xmas', art = xm || artOn(), size = 432, cell = size / 9, k0 = cell / 47.6, R = new Set(RP_RED), G = new Set(RP_GREEN), has = (l, i) => !!l && l.includes(i);
  let out = `<svg viewBox="${art ? o.mini ? `${-18 * k0} ${-18 * k0} ${466 * k0} ${466 * k0}` : `-42 -24 ${size + 66} ${size + 66}` : `-16 0 ${size + 16} ${size + 18}`}" class="rpboard pzboard ${art ? 'art' : ''} ${xm ? 'xm' : ''}" ${o.mini ? 'aria-hidden="true"' : 'role="group" aria-label="Board"'}>`;
  if (xm) out += xmBack(o.mini); else if (art) out += `<image href="img/board_hf.jpg" x="${-18 * k0}" y="${-18 * k0}" width="${466 * k0}" height="${466 * k0}"/>`;
  if (!o.mini) for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${size + (art ? 36 : 13)}" text-anchor="middle" font-size="11"${xm ? ' class="xmd"' : ''}>${'ABCDEFGHI'[i - 1]}</text><text x="${art ? -30 : -8}" y="${(9 - i + .5) * cell + 4}" text-anchor="middle"${xm && i === 1 ? ' class="xmd"' : ''} font-size="11">${i}</text>`;
  for (let i = 0; i < 81; i++) {
    const c = i % 9 + 1, r = Math.floor(i / 9) + 1; if (!RP_ON(c, r)) continue;
    const x = (c - 1) * cell, y = (r - 1) * cell, v = s.b[i], k = `${c},${r}`, box = (cls, d = 2) => `<rect class="${cls}" x="${x + d}" y="${y + d}" width="${cell - 2 * d}" height="${cell - 2 * d}" rx="4"/>`;
    const what = v ? `${v > 0 ? 'your' : "opponent's"} ${['', 'common', 'heroic', 'legendary'][Math.abs(v)]} piece${s.gw === i ? ' (Gateway)' : ''}${s.mz === i ? ' (marked)' : ''}` : 'empty', on = has(o.next, i);
    out += `<g ${o.mini ? '' : `data-sq="${i}" ${on ? 'tabindex="0" role="button"' : ''} aria-label="${PZE.nm(i)}, ${what}${s.mx === i ? ', exit' : ''}"`} class="${on ? 'can' : ''}">${art ? box('hot', 1) : `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${R.has(k) ? '#e3a596' : G.has(k) ? '#b9d6a3' : (c + r) % 2 ? '#efe3cf' : '#e8dac2'}"/>`}${o.mini ? '' : `<title>${PZE.nm(i)}: ${what}</title>`}`;
    if (xm) out += xmSquare(x, y, cell, R.has(k) ? 'R' : G.has(k) ? 'G' : '');
    if (has(o.last, i)) out += box('last', 1);
    if (v) {
      out += `<g class="pzpc ${o.hop && v > 0 ? 'hop' : has(o.pop, i) ? 'pop' : ''}" ${o.hop ? `style="animation-delay:${(c + 9 - r) * 45}ms"` : ''}>`;
      const cx = x + cell / 2, cy = y + cell / 2, a = Math.abs(v), rad = cell * .34;
      if (xm) out += xmPiece(v, cx, cy, cell * .86, s.mz === i);
      else if (art) out += artPieceSVG(cx, cy, cell * .86, PZ_SKINS[v > 0 ? 0 : 1], a - 1);
      else out += `${a === 3 ? `<circle cx="${cx}" cy="${cy}" r="${rad + 5}" fill="#d9a520" stroke="#fff" stroke-width="2"/>` : ''}<circle cx="${cx}" cy="${cy}" r="${rad}" fill="var(--${v > 0 ? 'alex' : 'furf'})" stroke="#fff" stroke-width="2"/>${a === 2 ? `<circle cx="${cx}" cy="${cy}" r="${rad * .45}" fill="none" stroke="#fff" stroke-width="2.5"/>` : ''}${a === 3 ? `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="700" style="fill:#fff">L</text>` : ''}`;
      out += '</g>';
    }
    if (s.gw === i) out += box('gw', 3);
    if (s.mx === i && xm) out += v ? '' : `<path class="xmtop" d="${xmStar(x + cell / 2, y + cell / 2, cell * .44)}"/>`;
    else if (s.mx === i) out += `<g class="pzexit">${box('ex', 2)}${v ? '' : `<path d="M${x + cell * .34} ${y + cell * .82}V${y + cell * .18}l${cell * .4} ${cell * .17}-${cell * .4} ${cell * .17}"/>`}</g>`;
    if (s.mz === i && !xm) out += `<circle class="pzrun" cx="${x + cell / 2}" cy="${y + cell / 2}" r="${cell * .43}"/>`;
    if (has(o.used, i)) out += box('used');
    if (has(o.mark, i)) out += box('mark', 4);
    if (o.arrows && o.arrows[i] != null) out += `<text class="pzarr" x="${x + cell / 2}" y="${y + cell / 2 + 9}" text-anchor="middle">${['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][o.arrows[i]]}</text>`;
    if (on) out += box(o.zone && o.zone[i] === 2 ? 'next far' : 'next'); if (has(o.sel, i)) out += box('sel');
    if (o.badge && o.badge[i]) out += pzBadge(x + cell - 9, y + 9, o.badge[i]);
    out += '</g>';
  }
  return out + '</svg>';
}
// The small sign on a square: what clicking it (again) does.
const pzBadge = (x, y, t) => `<g class="pzbadge" transform="translate(${x} ${y})"><circle r="10"/><text y="4.5" text-anchor="middle">${t}</text></g>`;
const pzPiece = (v, p) => `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">${p && p.theme === 'xmas' ? xmPiece(v, 12, 12, 24) : artOn() ? artPieceSVG(12, 12, 24, PZ_SKINS[v > 0 ? 0 : 1], Math.abs(v) - 1) : `<circle cx="12" cy="12" r="9" fill="var(--${v > 0 ? 'alex' : 'furf'})"/>${Math.abs(v) > 1 ? '<circle cx="12" cy="12" r="4" fill="none" stroke="#fff" stroke-width="2"/>' : ''}`}</svg>`;
function pzOpen(p, fresh) {
  const old = fresh && PZ && PZ.p === p ? PZ : store.get('tk-puzzle-save', {})[p.id] || {};
  PZ = { p, hist: [{ s: PZE.start(p.pos), lines: [], path: [] }], ahead: [], redo: [], card: null, sq: null, clicks: null, res: null, sol: null, at: 0, past: [], t: old.t || 0, tries: old.tries || 0, seen: !!old.seen, done: !!old.done, deck: fresh && PZ ? PZ.deck : null };
  if (!fresh) for (const keys of [...(old.h || []), ...(old.a || [])]) { // take up a turn in progress again
    const from = PZ.hist[PZ.hist.length - 1].s, path = []; let a = from;
    for (const k of keys) { a = PZE.options(a).find(t => PZE.key(t) === k) || [SV.blow(a)].find(t => t && PZE.key(t) === k); if (!a) break; path.push(a); }
    if (!a || !path.length) break;
    pzMark(); pzAdd(pzStop(from, path));
  }
  if (!fresh && (old.a || []).length) pzRewind(Math.min((old.h || []).length, PZ.hist.length - 1));
  pzRender(); pzTimer(); if (!store.get('tk-puzzle-help', 0)) { store.set('tk-puzzle-help', 1); pzHelp(); }
}
function pzSave() {
  const all = store.get('tk-puzzle-save', {}), h = PZ.hist.slice(1).map(x => x.keys), a = PZ.ahead.map(x => x.keys);
  // at = when the turn itself last changed (the clock alone does not count): the newer side wins between devices. x = finished, so an older copy elsewhere does not bring it back.
  const old = all[PZ.p.id], sig = o => JSON.stringify([o.h || [], o.a || [], o.tries || 0, !!o.seen]), now = { h, ...(a.length ? { a } : {}), t: Math.round(PZ.t), tries: PZ.tries, seen: PZ.seen };
  if (PZ.done) { if (old && !old.x) { all[PZ.p.id] = { x: 1, at: Date.now() }; store.set('tk-puzzle-save', all); pzShare(1500); } return; }
  if (!(h.length || a.length || PZ.tries || PZ.seen || PZ.t >= 5)) { if (!old || old.x) return; }
  const same = sig(old || {}) === sig(now); all[PZ.p.id] = { ...now, at: same ? (old && old.at) || 0 : Date.now() }; store.set('tk-puzzle-save', all); if (!same) pzShare(15000);
}
// Counts only while the puzzle is on screen, unsolved and not behind a window. A click on the clock hides it.
let PZ_INT = null;
function pzTimer() {
  clearInterval(PZ_INT);
  PZ_INT = setInterval(() => { const el = $('#pzTime'); if (!el) return clearInterval(PZ_INT); if (document.hidden || PZ.done || PZ.sol || document.querySelector('.pzdlg')) return; PZ.t++; el.textContent = pzTimeText(); if (PZ.t % 5 === 0) pzSave(); }, 1000);
}
const pzTimeText = () => store.get('tk-puzzle-clock', 1) ? pzClock(PZ.t) : 'Timer';
// Undo goes back one click: past = the stops of the turn and the choices inside a step. Coming back to an earlier stop (cancel, start over) drops what came after it.
function pzMark() { const k = JSON.stringify([PZ.hist.length, PZ.sq, PZ.mode || '', PZ.pick ?? null, PZ.clicks || []]), i = PZ.past.findIndex(x => x.k === k); if (i >= 0) PZ.past.length = i + 1; else PZ.past.push({ k, n: PZ.hist.length, card: PZ.card, sq: PZ.sq, mode: PZ.mode, pick: PZ.pick, clicks: PZ.clicks && PZ.clicks.slice() }); }
function pzUndo() { PZ.redo.push({ hist: [...PZ.hist], ahead: PZ.ahead, past: [...PZ.past], card: PZ.card, sq: PZ.sq, mode: PZ.mode, pick: PZ.pick, clicks: PZ.clicks && [...PZ.clicks] }); PZ.past.pop(); const { k, n, ...x } = PZ.past[PZ.past.length - 1]; pzClear(); Object.assign(PZ, x);
  while (PZ.hist.length > n) { const h = PZ.hist.pop(); PZ.ahead = h.was || [h, ...PZ.ahead]; }
  pzRender(); }
// Redo takes back the last Undo exactly (redo = what each Undo left, until a move is made); without one it goes on to the next greyed-out step.
function pzRedo() { const n = PZ.hist.length, r = PZ.redo.pop(); if (r) { pzClear(); Object.assign(PZ, r); } else pzRewind(n); PZ.fresh = PZ.hist.length > n; pzRender(); }
// The turn is one line of stops: hist = up to where the board is now, ahead = the later ones after going back to a step (greyed out in the list, still links).
// A new move replaces what is ahead and remembers it (was), so that Undo can bring it back. by = the clicks that led to a stop, for Undo after a jump.
function pzAdd(stop) {
  const a = PZ.ahead, same = a.length && JSON.stringify(a[0].keys) === JSON.stringify(stop.keys); // the same move again only steps forward
  if (same) stop = a[0]; else if (a.length) stop.was = a;
  stop.by = PZ.past.filter(x => x.n === PZ.hist.length); PZ.ahead = same ? a.slice(1) : []; PZ.redo = []; PZ.hist.push(stop);
}
function pzRewind(n) { const all = [...PZ.hist, ...PZ.ahead]; PZ.hist = all.slice(0, n + 1); PZ.ahead = all.slice(n + 1); PZ.past = PZ.hist.slice(1).flatMap(h => h.by); PZ.redo = []; pzClear(); }
const pzNow = () => PZ.sol ? PZ.sol[PZ.at] : PZ.hist[PZ.hist.length - 1];
// One stop of the turn: the choice made plus everything that followed without a choice.
function pzStop(from, path) { const lines = []; let a = from; const ch = new Set(); path.forEach(t => { lines.push(...PZE.describe(a, t)); a.b.forEach((v, i) => { if (v !== t.b[i]) ch.add(i); }); a = t; }); return { s: a, lines, keys: path.map(PZE.key), head: !!path[0].lab, last: [...ch] }; }
const pzClear = () => { PZ.card = PZ.sq = PZ.clicks = PZ.mode = PZ.pick = PZ.res = null; };
function pzPlay(path) { const b = SV.blow(path[path.length - 1]); if (b) path = [...path, b]; pzAdd(pzStop(pzNow().s, path)); pzClear(); PZ.fresh = true; pzRender(); }
const pzPlays = hist => hist.filter(h => h.head).length;
function pzSolution(p) { const w = PZE.walk(p.pos, p.sol); return w && w.slice(1).map((path, i) => pzStop(w[i][w[i].length - 1], path)); }
/* ---------- windows: how to play, result ---------- */
function pzDialog(html, label) {
  document.querySelectorAll('.pzdlg').forEach(x => x.remove());
  const d = document.createElement('dialog'); d.className = 'pzdlg'; d.setAttribute('aria-label', label);
  d.innerHTML = `<button class="pzx" data-close aria-label="Close">×</button>${html}`; document.body.append(d);
  d.onclose = () => d.remove(); d.onclick = e => { if (e.target === d || e.target.closest('[data-close], a')) d.close(); }; d.showModal(); return d;
}
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => document.querySelectorAll('.pzdlg').forEach(d => d.close()));
function pzHelp() {
  pzDialog(`<h2>How to play</h2><p class="pzlead">Meet every goal in one turn.</p><ul><li>Click a card, then the square to summon it on.</li><li>Click an empty square to place a common piece.</li>${pzSmall.matches ? '<li>Hold your finger on a card to see it large, or on the goals to see what they ask for.</li>' : ''}<li>Effects are played on the board: click the highlighted squares. Which kind of move you use follows from the move itself. A sign on a square says what clicking it again does. Cards to discard or keep are clicked in your hand.</li><li>To stop an effect early, just click your next card, or submit.</li><li>Submit your turn when you think every goal is met. Any solution counts.</li></ul>
    <p>Undo takes back one click, Redo steps forward again until you make a new move, and Reset takes back the whole turn, as often as you like. Under the board, click any step of your turn to go back to it. The later steps stay there until you make a different move. A turn in progress is kept for when you come back.</p><p>There is a new puzzle of the day every day. Solve it on its day, without looking at the solution, to build a streak.</p><p><a class="pzlearn" href="#/puzzles/tutorial">New to the game? Learn to play</a></p><button class="pzpill dark" data-close>Play</button>`, 'How to play');
}
// The puzzle after this one: the next unsolved one in menu order, starting over at the top.
function pzAfter(p) { const own = pzGroupOf(p), l = [...(own.tut ? own.list : []), ...pzGroups().flatMap(g => g.list)], i = l.indexOf(p), done = pzSolved(); return [...l.slice(i + 1), ...l.slice(0, i)].find(x => !done.includes(x.id)) || null; }
function pzWon(p, res) {
  const plays = pzPlays(PZ.hist), sol = pzSolution(p), best = sol ? pzPlays(sol) : 0, star = best && plays <= best && !PZ.seen, next = pzAfter(p), g = pzGroupOf(p), left = g.list.filter(x => !pzSolved().includes(x.id)).length, streak = pzStreak(), day = pzDaily() === p;
  const text = `Tash-Kalar ${pzName(p)}${g.key ? '' : ` (${g.title})`}\n${'⬛'.repeat(Math.min(PZ.tries, 8))}${'🟩'.repeat(plays)}${star ? ' ⭐' : ''}\n${plays} play${plays === 1 ? '' : 's'}, ${pzClock(PZ.t)}\n${location.href}`;
  const d = pzDialog(`<div class="pzwin" style="--c:${g.col}">${pzTick}<h2>${star ? 'Perfect!' : 'Solved!'}</h2><p class="pzlead">${star ? plays < best ? `A new record: the shortest known solution took ${best} plays.` : 'No shorter solution is known.' : PZ.seen ? 'Solved after looking at the solution.' : best && plays > best ? `It can be done in ${best} play${best === 1 ? '' : 's'}.` : ''}</p></div>
    <div class="pznums"><div><b>${pzClock(PZ.t)}</b>time</div><div><b>${plays}</b>play${plays === 1 ? '' : 's'}</div><div><b>${PZ.tries}</b>wrong tr${PZ.tries === 1 ? 'y' : 'ies'}</div>${day ? `<div><b>${streak}</b>day streak</div>` : ''}</div>
    <p class="small">${pzResText(res, p)}</p><p class="small muted">${left ? `${left} left in ${esc(g.title)}.` : `You have solved all of ${esc(g.title)}!`}</p>
    <div class="pzdb">${next ? `<a class="pzpill dark" id="pzNext" href="#/puzzles/${next.id}">Next: ${esc(pzName(next))}</a>` : '<a class="pzpill dark" href="#/puzzles">All puzzles</a>'}${pzOnMap() ? '<a class="pzpill" href="#/puzzles">Back to the map</a>' : ''}<button class="pzpill" id="pzShare">Share</button><button class="pzpill" data-close>View board</button></div>`, 'Puzzle solved');
  d.querySelector('#pzShare').onclick = async e => { const b = e.currentTarget; try { if (navigator.share && matchMedia('(pointer:coarse)').matches) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } } catch (err) { if (err.name !== 'AbortError') b.textContent = 'Could not copy'; } };
}
// The Bomb that has just gone off, left on the board instead: then its summoning is the last action.
function pzKeepBomb() { const h = PZ.hist.pop(), from = pzNow().s; let a = from; const path = []; for (const k of h.keys.slice(0, -1)) { a = PZE.options(a).find(t => PZE.key(t) === k); path.push(a); } PZ.hist.push({ ...pzStop(from, path), by: h.by, was: PZ.ahead.length ? [h, ...PZ.ahead] : h.was }); PZ.ahead = []; PZ.redo = []; pzClear(); pzRender(); }
function pzSubmit(p, s) {
  if (s.bd) return toast('The Bomb only explodes if another action follows. Take one more action first.', 4500);
  const r = PZE.check(p.pos, p.goals, s), ok = r.met.every(Boolean); pzClear(); PZ.pane = 'cards'; PZ.res = { ...r, ok };
  if (!ok) { if (!PZ.done) PZ.tries++; pzRender(); $('#pzB').classList.add('shake'); toast(p.goals.length > 1 ? `Not yet: ${r.met.filter(Boolean).length} of ${p.goals.length} goals met` : 'Not yet', 2500); return; }
  if (!PZ.done) {
    PZ.done = true; const log = store.get('tk-puzzle-log', {}), days = store.get('tk-puzzle-days', []), plays = pzPlays(PZ.hist), was = log[p.id];
    if (!pzSolved().includes(p.id)) store.set('tk-puzzles', [...pzSolved(), p.id]);
    if (!was) log[p.id] = { on: pzDay(), t: Math.round(PZ.t), plays, tries: PZ.tries, seen: PZ.seen }; else if (!PZ.seen && plays < was.plays) was.plays = plays; store.set('tk-puzzle-log', log);
    if (pzDaily() === p && !PZ.seen && !days.includes(pzDay())) store.set('tk-puzzle-days', [...days, pzDay()]);
    pzShare(1500);
  }
  const mine = PZ; PZ.hop = true; pzRender(); setTimeout(() => { if (PZ === mine && PZ.res && PZ.res.ok && $('#pzB')) pzWon(p, PZ.res); }, matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 1300);
}
// On a phone a puzzle is one screen, like a game on the Playtesting page: phone() in pzRender is a second template with the same ids.
const pzSmall = typeof matchMedia === 'function' ? matchMedia('(max-width:600px)') : { matches: false };
if (pzSmall.addEventListener) pzSmall.addEventListener('change', () => { if (PZ && $('#pzP')) pzRender(); });
function pzRender() {
  const { p } = PZ, h = pzNow(), s = h.s, view = !!PZ.sol, eff = s.q.length > 0, opts = view ? [] : PZE.options(s, true), b = { last: h.last };
  let prompt = '', btns = []; let needBtn = false; const btn = (label, go, cls = 'ghost', prev = null, attr = '') => { btns.push({ go, prev }); return `<button class="${cls}" ${attr} data-b="${btns.length - 1}">${esc(label)}</button>`; };
  const byName = n => opts.filter(t => t.lab && t.lab[0] === 'summon' && t.lab[1] === n), kind = (k, n) => opts.find(t => t.lab && t.lab[0] === k && (n == null || t.lab[1] === n));
  let onSq = null, quit = null, pick = [], shown = s; const fresh = PZ.fresh, hop = PZ.hop, handX = ($('.pzhand') || {}).scrollLeft || 0, libY = ($('.pzlibg') || {}).scrollTop || 0, logY = ($('.pzlog') || {}).scrollTop || 0, libAt = PZ.libAt; PZ.libAt = PZ.deck; PZ.fresh = PZ.hop = false;
  // An effect resolves on the board; the window only asks for what the board cannot show (move or upgrade, stop, gain an action...).
  const effect = (st, src, cancel) => {
    const kinds = PZE.modes(st.cands), none = st.cands.filter(c => !c.sq.length), play = c => pzPlay(st.path(c)), w = st.base.q[st.base.q.length - 1], going = w && !/^[@~*]/.test(w.k) && w.k !== 'frz';
    let cands = st.cands.filter(c => c.sq.length); if (kinds && !PZ.mode) cands = []; else if (kinds) cands = cands.filter(c => c.ks[0] === PZ.mode);
    if (!PZ.clicks) PZ.clicks = PZE.opening(cands);
    const side = c => PZE.sideText(st.base, c.t).join(', '), txt = c => c.label || PZE.cap(side(c)) || pzNext(c.t) || (going ? 'Stop here' : 'Do nothing');
    const lead = PZE.opening(cands).length, r = PZE.offer(cands, st.cands, PZ.clicks, c => !c.label && !side(c) && !pzNext(c.t));
    b.next = r.next; b.sel = PZ.clicks; b.badge = r.badge; b.zone = r.zone; pick = r.cards; if (!cancel && r.quit) quit = () => play(r.quit); b.arrows = Object.fromEntries((r.open || []).filter(c => c.dir != null).map(c => [c.sq[0], c.dir]));
    shown = { ...st.base, b: PZE.soFar(st.base, cands.length ? cands : st.cands, PZ.clicks) };
    const id = c => `data-c="${st.cands.indexOf(c)}"`, out = [];
    if (kinds && !PZ.mode) for (const k of kinds) { const l = st.cands.filter(c => c.ks[0] === k), self = l.length === 1 && w && l[0].sq[0] === w.sq; out.push(btn(self && k === 'up' ? 'Upgrade it where it is' : self && k === 'move' ? 'Move it' : PZE.modeText(k), () => { if (l.length === 1 && l[0].sq.length === 1) return play(l[0]); PZ.mode = k; PZ.clicks = null; pzRender(); }, '', null, `data-m="${k}"`)); }
    const ex = r.exact || [], alike = new Set(ex.map(side)).size < ex.length;
    for (const c of ex) out.push(btn(ex.length === 1 ? 'Done' : alike ? PZE.cap([...PZE.opsText(st.base.b, c.ops), side(c)].filter(Boolean).join(', ')) : side(c) ? PZE.cap(side(c)) : 'Nothing more', () => play(c), '', null, id(c)));
    if (PZ.clicks.length <= lead) for (const c of none) out.push(btn(txt(c), () => play(c), 'ghost', c.t.b, id(c)));
    if (PZ.mode) out.push(btn('Choose again', () => { PZ.clicks = PZ.mode = null; pzRender(); }));
    const ask = kinds && !PZ.mode ? 'Choose what to do first:' : b.next.length || pick.length ? `${PZE.askText(r.ks || [])} ${PZE.tapText(cands, PZ.clicks)}`.trim() : 'Choose one:';
    prompt = `<b>${esc(src)}</b>${pzEffect(src)}<p class="pzask">${ask}</p><div class="pzbtns">${out.join('')}</div>`; needBtn = out.length > 0 && !b.next.length && !pick.length;
    return i => {
      const far = cands.find(c => c.ray && c.ray.includes(i)); if (far) return play(far);
      if (r.end && i === PZ.clicks[PZ.clicks.length - 1]) return play(r.end);
      if (PZ.clicks.length > lead && PZ.clicks.includes(i) && !b.next.includes(i)) { PZ.clicks = cands.some(c => c.ord) ? null : PZ.clicks.filter(x => x !== i); return pzRender(); }
      const n = r.reads(i); if (!n) return kinds && !PZ.mode ? toast('Choose what to do first.') : undefined;
      if (n.done) play(n.done); else { PZ.clicks = n.clicks; pzRender(); }
    };
  };
  if (view) prompt = `<b>Solution, step ${PZ.at} of ${PZ.sol.length - 1}</b><div class="pzbtns">${btn('◀ Back', () => { PZ.at = Math.max(0, PZ.at - 1); pzRender(); })}${btn('Next ▶', () => { PZ.at = Math.min(PZ.sol.length - 1, PZ.at + 1); pzRender(); }, '')}${btn('Return to my turn', () => { PZ.sol = null; pzRender(); })}</div>`;
  else if (eff) { onSq = effect(PZE.stepOf(s, opts), pzSource()); }
  else {
    const places = new Map(opts.filter(t => t.lab[0] === 'place').map(t => [t.lab[1], t]));
    if (PZ.card) {
      const c = PZ.card, name = c.name, sm = byName(name), sqs = [...new Set(sm.map(t => t.lab[2]))];
      const extra = [kind('warp', name) && btn('Play its warp effect', () => pzPlay(PZE.settle(kind('warp', name))), ''), kind('discard', name) && btn('Discard it (discard action)', () => pzPlay(PZE.settle(kind('discard', name))))].filter(Boolean).join('');
      if (PZ.sq != null) {
        const all = PZE.summonsOn(sm, name, PZ.sq), picks = [...new Set(all.map(w => w.pick))], cancel = () => { const c = PZ.card; pzClear(); PZ.card = c; pzRender(); };
        if (picks.length > 1 && PZ.pick == null) { // no piece of that type left: which of your pieces on the board to use
          b.next = picks; b.sel = [PZ.sq]; prompt = `<b>Summon ${esc(name)} on ${PZE.nm(PZ.sq)}</b><p class="pzask">No piece of this rank is left in your supply. Click the piece on the board to use for it.</p>`;
          onSq = i => { if (i === PZ.sq) return cancel(); if (!picks.includes(i)) return; const l = all.filter(w => w.pick === i); if (l.length === 1) return pzPlay(PZE.settle(l[0].t)); PZ.pick = i; pzRender(); };
        } else { const st = PZE.fold(all.filter(w => PZ.pick == null || w.pick === PZ.pick)); if (st.cands.length === 1) return pzPlay(st.path(st.cands[0])); onSq = effect(st, name, cancel); }
      } else { prompt = `<b>${esc(name)}</b>${pzEffect(name)}<p>${s.act > 0 ? 'Click the square to summon it on.' : 'You have no actions left to summon it.'}</p>${extra ? `<div class="pzbtns">${extra}</div>` : ''}`; }
      if (PZ.sq == null) { b.click = s.act > 0 ? SV._.SQS : []; // every square looks the same: finding where a being fits is part of the puzzle
      onSq = i => { if (s.act <= 0) return; if (!sqs.includes(i)) return toast(`${name} cannot be summoned on ${PZE.nm(i)}.`); const ways = PZE.summonsOn(sm, name, i); if (ways.length === 1) pzPlay(PZE.settle(ways[0].t)); else { PZ.sq = i; PZ.clicks = PZ.mode = PZ.pick = null; pzRender(); } }; }
    } else {
      prompt = `${s.act > 0 ? '' : pzSmall.matches ? '<p>No actions left: submit, or use a flare, warp or frozen effect.</p>' : '<p>You can still use a flare, a warp or a frozen effect if you have one. Otherwise, submit your turn.</p>'}${s.bd ? `<p>The Bomb exploded because another action follows. Take that action before you submit.</p><div class="pzbtns">${btn('Make the Bomb my last action (no explosion)', pzKeepBomb)}</div>` : s.bomb >= 0 && s.act > 0 ? '<p>If you take another action, the Bomb explodes first.</p>' : ''}`;
      b.quiet = true; b.click = [...places.keys()];
      onSq = i => { const t = places.get(i); if (!t) return; if (t.lab[2] == null) return pzPlay(PZE.settle(t)); pzClear(); PZ.sq = i; pzRender(); };
      if (PZ.sq != null) { // no common or heroic piece left: which of your pieces on the board to use
        const ways = new Map(opts.filter(t => t.lab[0] === 'place' && t.lab[1] === PZ.sq).map(t => [t.lab[2], t]));
        b.next = [...ways.keys()]; b.sel = [PZ.sq]; b.quiet = false; prompt = `<b>Place a common piece on ${PZE.nm(PZ.sq)}</b><p class="pzask">All your common and heroic pieces are on the board. Click the one to pick up and place there.</p>`;
        onSq = i => { if (ways.has(i)) pzPlay(PZE.settle(ways.get(i))); else if (i === PZ.sq) { pzClear(); pzRender(); } };
      }
    }
  }
  const e = PZE.check(p.pos, p.goals, s), res = PZ.res, used = PZ.hist.length + PZ.ahead.length > 1;
  // Going on with something else ends an effect that may end here. A step that still has to be played stays in front.
  const goOn = then => { quit(); if (!pzNow().s.q.length) then(); else toast('This has to be played first.'); };
  const canFl = kind('flare'), FL = pzFlares(s), many = pzFlaresOf(p).length > 1;
  const card = (name, k, note, on) => `<button type="button" class="ckslot pzc ${pick.includes(name) ? 'pick' : (PZ.clicks || []).includes('card:' + name) ? 'picked' : ''} ${PZ.card && PZ.card.name === name && PZ.card.k === k ? 'on' : ''} ${on ? '' : 'dim'}" data-card-k="${k}" data-name="${esc(name)}" ${view || eff && !quit && !pick.includes(name) && !(PZ.clicks || []).includes('card:' + name) ? 'disabled' : ''} ${note === 'resolving' ? 'aria-current="step"' : ''} title="${esc(name)}">${artOn() ? artHTML(name, PZ_SKINS[0]) : `<span class="pztxt" data-nocard><b>${esc(name)}</b>${patternHTML((allCards().find(c => c.name === name) || {}).pattern, pzSmall.matches ? 8 : 12)}</span>`}${pzSmall.matches && artOn() ? `<b class="pznm">${esc(name)}</b>` : ''}<small>${esc(pzSmall.matches && note === 'frozen effect: use it' ? 'frozen' : note)}</small></button>`;
  // Across the flare, as on the Replay page: which half is usable, by the same counts as the strip.
  const flareCard = f => { const { up, low } = pzFlState(shown, f); return `<div class="ckflslot ${up || low ? 'on' : ''}">${card(`Flare #${f + 1}`, 'flare', '', true)}<span class="ckflb">${pzSmall.matches ? `${up ? '▲✓ ' : ''}${low ? '●✓' : ''}` || 'Not yet' : up && low ? 'Both usable' : up ? 'Upper usable' : low ? 'Lower usable' : 'Not usable'}</span></div>`; };
  if (!view) pzMark();
  // A card stays in the hand until its effect has finished.
  const live = !view && eff ? pzSource() : PZ.sq != null && PZ.card ? PZ.card.name : '', busyFl = /^Flare/.test(live) && !FL.includes(+live.slice(7) - 1), handNow = pzHand(eff && live && !busyFl && !s.hand.includes(live) && live !== s.pend && live !== s.frozen ? [...s.hand, live] : s.hand);
  const board = o => pzBoard(o.s || shown, p, { ...b, ...o });
  const log = view ? PZ.sol : PZ.hist, line = view ? log : [...log, ...PZ.ahead], cur = view ? PZ.at : log.length - 1, G = pzGroupOf(p), order = G.tut ? G.list : pzGroups().flatMap(g => g.list), io = order.indexOf(p), step = (x, l, a) => x ? `<a class="pzic" href="#/puzzles/${x.id}" title="${l}: ${esc(pzName(x))}" aria-label="${l}">${a}</a>` : `<span class="pzic off">${a}</span>`;
  if (!view) pzSave();
  xmPage(p.theme === 'xmas');
  const goalsHTML = `<div class="pzgoals">${p.goals.map((g, i) => `<div class="pzg ${res ? (res.met[i] ? 'yes' : 'no') : ''}">${g.task ? artOn() ? artHTML(g.task, null, 150) : '' : ''}<div><b>${res ? (res.met[i] ? '✓ ' : '✗ ') : ''}${esc(PZE.goalText(g))}</b>${g.want ? `<div class="small">${esc(PZE.goalNote(g))}${g.n > 1 ? ` <b>${PZE.reached(g, shown)} of ${g.n}</b> now.` : ''}</div>` : ''}${g.task ? `<div class="small">${esc(S.cards.tasks.find(t => t.name === g.task).task)}</div>` : g.points ? `<div class="small">Your score minus your opponent's has to go up by ${g.points}. You score one task on offer (${p.pos.offer.map(n => `${esc(n)} ${(S.cards.tasks.find(t => t.name === n) || {}).value}`).join(', ')}) and 1 for each legendary piece you add. Destroying an opposing legendary piece scores you nothing, but costs your opponent 1. Losing one of yours costs you 1.</div>` : g === 'win' ? '<div class="small">This is the last turn. Points decide, then upgraded pieces, then pieces on the board.</div>' : ''}${g === 'win' ? `<div class="small">Score before this turn's task: you <b>${e.end.me - e.end.claim}</b>, opponent <b>${e.end.op}</b> (task points plus legendary pieces on the board${s.pend ? ', −2 for your pending being' : ''}${p.pos.oppPending ? ', −2 for their pending being' : ''}).</div>` : ''}</div>${g === 'win' || g.points ? `<div class="pzoffer"><div class="small">Tasks on offer (claim one at most):</div><div class="pztasks">${p.pos.offer.map(t => artOn() ? `<div class="cn" data-card="${esc(t)}">${artHTML(t)}</div>` : `<div class="small">${esc(t)}</div>`).join('')}</div></div>` : ''}</div>`).join('')}</div>`;
  const resHTML = res && (res.ok || pzScored(p)) ? `<p class="pzres ${res.ok ? 'yes' : 'no'}" role="status">${res.ok ? '<b>Solved!</b> ' : '<b>Not yet.</b> '}${pzResText(res, p)}${res.ok && pzAfter(p) ? ` <a class="pzpill dark" href="#/puzzles/${pzAfter(p).id}">Next puzzle</a>` : ''}</p>` : '';
  const tap = h => pzSmall.matches ? h.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap') : h;
  const tipHTML = tap(`${p.rules ? `<p class="pztip pzrules"><b>Special rules.</b> ${esc(p.rules)}${p.golf ? ` <b>Plays so far: ${pzPlays(log.slice(0, view ? PZ.at + 1 : undefined))}. ${((store.get('tk-puzzle-log', {})[p.id] || {}).plays) ? `Your best: ${store.get('tk-puzzle-log', {})[p.id].plays}. ` : ''}Shortest known: ${p.golf}.</b>` : ''}</p>` : ''}${p.tip && !res ? `<p class="pztip">${esc(p.tip)}</p>` : ''}`);
  const navHTML = G.list.map((x, i) => `<a href="#/puzzles/${x.id}" class="${pzSolved().includes(x.id) ? 'done' : ''}" ${x === p ? 'aria-current="page"' : ''} title="${esc(pzName(x))}${pzSolved().includes(x.id) ? ', solved' : ''}">${G.key ? i + 1 : x.id}</a>`).join('');
  const logHTML = tap(line.length > 1 ? `<p class="pzloghint">${view ? 'Click a step to see it.' : '↶ Click a step to go back to it.'}</p><ol class="pzlog">${line.map((x, i) => `<li class="${!i || x.head ? 'head' : 'sub'} ${i === cur ? 'on' : i > cur && !view ? 'later' : ''}"><button type="button" data-at="${i}" ${i === cur ? 'aria-current="step"' : ''} title="${i === cur ? 'You are here' : i > cur ? 'Go forward to this point' : 'Go back to this point'}"><i aria-hidden="true">${i === cur ? '' : i > cur ? '↷' : '↶'}</i><b class="pzno">${i && x.head ? pzPlays(line.slice(0, i + 1)) : ''}</b><div>${(i ? x.lines.length ? x.lines : ['Did nothing more'] : ['Start of the turn']).map(l => `<span>${esc(l)}</span>`).join('')}</div></button></li>`).join('')}</ol>` : '<p class="muted small">Nothing yet.</p>');
  const handHTML = `${[false, true].map(L => { const of = c => c && legendSet().has(c) === L; return pzCount(handNow.filter(of)).map(([c, n]) => n > 1 ? `<div class="pzstack">${card(c, 'hand', c === live ? 'resolving' : '', true)}<span>× ${n}</span></div>` : card(c, 'hand', c === live ? 'resolving' : '', true)).join('') + (of(s.pend) ? card(s.pend, 'pend', s.pend === live ? 'resolving' : 'pending', true) : '') + (of(s.frozen) ? card(s.frozen, 'frozen', 'frozen effect: use it', true) : ''); }).join('')}${busyFl ? card(live, 'flare', 'resolving', true) : ''}${FL.map(flareCard).join('')}`;
  const ph = pzSmall.matches, pane = PZ.pane = PZ.pane || 'cards', few = view || eff || !!PZ.card || PZ.sq != null, tidy = `<div class="ckslots pzhand">${p.library ? pzLibrary(p, s, live, card, true) : handHTML}</div>`;
  if (ph) prompt = !few && p.rules && !res && !s.bd && !used ? '' : tap(prompt);
  const phone = () => `<div class="pzph ${few ? 'few' : ''}" data-pane="${pane}" style="--c:${G.col}">
    <div class="pzptop">${siteMenuButton()}<a class="pzic" href="#/puzzles${G.tut ? '/tutorial' : ''}" aria-label="${G.tut ? 'Learn to play' : pzOnMap() ? 'Back to the map' : 'All puzzles'}">←</a><h1 data-nocard>${esc(pzName(p))}${pzSolved().includes(p.id) ? pzTick : ''}</h1><button class="pzic" id="pzTime" title="Show or hide the time">${pzTimeText()}</button>${step(order[io - 1], 'Previous puzzle', '‹')}${step(order[io + 1], 'Next puzzle', '›')}</div>
    <button type="button" class="pzst" id="pzF" data-goals>${pzStat(shown, p)}</button>
    <div id="pzB">${board(fresh && !view ? { pop: h.last } : hop ? { hop } : {})}</div>
    <button type="button" class="pzpg n${p.goals.length}" data-goals aria-label="Goals">${p.goals.map((g, i) => `<span class="${res ? (res.met[i] ? 'yes' : 'no') : ''}">${g.task && artOn() && p.goals.length < 3 ? artHTML(g.task) : ''}<span><b>${res ? (res.met[i] ? '✓ ' : '✗ ') : ''}${esc(PZE.goalText(g))}</b>${g.want && g.n > 1 ? ` <em>${PZE.reached(g, shown)} of ${g.n}</em>` : ''}${g === 'win' ? ` <em>${e.end.me - e.end.claim} to ${e.end.op}</em>` : ''}</span></span>`).join('')}${pzScored(p) && artOn() ? `<span class="pzpo">${p.pos.offer.map(t => artHTML(t)).join('')}</span>` : ''}</button>
    <div class="pzprompt" id="pzP">${few ? prompt : `<div class="pzidle"><div>${res && !s.bd ? '' : prompt}${resHTML}${res && !resHTML ? '<p>Not yet. Go on, or undo and try something else.</p>' : prompt || res ? '' : p.rules || p.tip ? tipHTML : s.act > 0 ? '<p>Choose a card (hold it to read it), or tap an empty square to place a common piece.</p>' : ''}</div></div>`}</div>
    <div id="pzPane"><section data-p="cards">${tidy}</section>
      <section data-p="log">${logHTML}</section>
      <section data-p="more"><div class="pzbar"><button class="pzpill" id="pzLen">How many plays?</button><button class="pzpill" id="pzShow" ${view ? 'disabled' : ''}>Show solution</button><button class="pzpill" id="pzHelp">How to play</button></div><h3>${esc(G.title)}</h3><nav class="pznav" aria-label="${esc(G.title)}">${navHTML}</nav></section></div>
    <nav class="pztabs" aria-label="Below the board">${[['cards', 'Cards'], ['log', 'Steps'], ['more', 'More']].map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${k === pane}">${l}</button>`).join('')}<button type="button" class="act" id="pzReset" ${used || view ? '' : 'disabled'}>Reset</button><button type="button" class="act" id="pzUndo" ${PZ.past.length > 1 && !view ? '' : 'disabled'}>Undo</button><button type="button" class="act" id="pzRedo" ${(PZ.redo.length || PZ.ahead.length) && !view ? '' : 'disabled'}>Redo</button><button type="button" class="act dark" id="pzGo" ${eff && !quit || view ? 'disabled' : ''}>Submit</button></nav>
    <div id="goalSrc" data-nocard hidden>${goalsHTML}${resHTML}${tipHTML}<div class="pzstrip">${pzFlare(shown, p, true)}</div></div></div>`;
  const paneTop = ($('#pzPane') || {}).scrollTop || 0;
  $('#app').innerHTML = ph ? phone() : `<div class="pztool" style="--c:${G.col}"><a class="pzic" href="#/puzzles${G.tut ? '/tutorial' : ''}">← <span>${G.tut ? 'Learn to play' : pzOnMap() ? 'Map' : 'All puzzles'}</span></a><h1 data-nocard>${esc(pzName(p))} ${G.key ? '' : `<span class="pzlv">${esc(G.title)}</span>`}${pzSolved().includes(p.id) ? pzTick : ''}</h1><div class="pzicons"><button class="pzic" id="pzTime" title="Show or hide the time">${pzTimeText()}</button><details class="pzhint"><summary class="pzic">Hints</summary><div><button id="pzLen">How many plays?</button><button id="pzShow" ${view ? 'disabled' : ''}>Show solution</button></div></details><button class="pzic" id="pzHelp" aria-label="How to play" title="How to play">?</button>${step(order[io - 1], 'Previous puzzle', '‹')}${step(order[io + 1], 'Next puzzle', '›')}</div></div>
  <nav class="pznav" style="--c:${G.col}" aria-label="${esc(G.title)}">${navHTML}</nav>
  <div class="pzgoal">${goalsHTML}
      ${resHTML}</div>
  ${tipHTML}
  <div class="ckgrid pz"><div>
    <div class="panel"><div class="pzwho"><span>${pzPiece(1, p)}<b>You</b></span><span>${pzPiece(-1, p)}Opponent</span></div><div id="pzB">${board(fresh && !view ? { pop: h.last } : hop ? { hop } : {})}</div>
      <div class="pzbar"><button class="pzpill" id="pzUndo" ${PZ.past.length > 1 && !view ? '' : 'disabled'}>Undo</button><button class="pzpill" id="pzRedo" ${(PZ.redo.length || PZ.ahead.length) && !view ? '' : 'disabled'}>Redo</button><button class="pzpill" id="pzReset" ${used || view ? '' : 'disabled'}>Reset</button><button class="pzpill dark" id="pzGo" ${eff && !quit || view ? 'disabled' : ''}>Submit</button></div></div>
    <div class="panel pzturn"><h3>${view ? 'Solution' : 'Your turn so far'}</h3>${logHTML}</div>
  </div><div>
    <div class="panel pzstrip"><div class="pzact ${s.act > 0 ? '' : 'none'}" role="status"><span><svg width="30" height="42" viewBox="0 0 20 28" aria-hidden="true"><path d="M12 1 2 16h7l-2 11L18 11h-7z"/></svg><b>${pzFree(s) ? '∞' : s.act}</b></span><small>${s.act === 1 ? 'action' : 'actions'} left</small></div><div id="pzF">${pzFlare(shown, p, view)}</div><div class="pzprompt" id="pzP">${prompt}</div></div>
    <div class="panel"><h3>${p.library ? 'Every card in the game' : 'Your hand'}</h3>${p.library ? pzLibrary(p, s, live, card) : `<div class="ckslots pzhand ${many ? 'many' : ''}">${handHTML}</div>`}</div>
  </div></div>`;
  if (ph) {
    const el = $('.pzph'), show = k => { PZ.pane = k; el.dataset.pane = k; el.querySelectorAll('.pztabs [data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === k)); $('#pzPane').scrollTop = 0; };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab === PZ.pane && !b.closest('.pztabs') ? 'cards' : b.dataset.tab));
    $('#pzB').addEventListener('click', () => { if (PZ.pane !== 'cards') show('cards'); }, true);
    $('#pzPane').scrollTop = paneTop; const row = $('.pzhand'), sel = row.querySelector('.pzc.on, .pzc[aria-current]');
    if (sel) { row.scrollLeft = handX; const a = sel.getBoundingClientRect(), r = row.getBoundingClientRect(); PZ.handX = a.left < r.left || a.right > r.right ? handX + a.left - r.left - 40 : handX; } else PZ.handX = handX;
  }
  // The cards are tall: when an effect needs a choice while its panel is scrolled out of view, bring it back.
  const P = $('#pzP'); if (needBtn && P.getBoundingClientRect().top < 60) window.scrollTo({ top: Math.max(0, P.getBoundingClientRect().top + scrollY - 150) });
  if ($('.pzhand')) $('.pzhand').scrollLeft = ph ? PZ.handX : handX;
  if ($('.pzlibg') && libAt === PZ.deck) $('.pzlibg').scrollTop = libY;
  const B = $('#pzB'), wire = () => {
    B.onclick = ev => { const g = ev.target.closest('[data-sq]'); if (g && onSq) onSq(+g.dataset.sq); };
    B.onkeydown = ev => { if (ev.key !== 'Enter' && ev.key !== ' ') return; const g = ev.target.closest('[data-sq]'); if (g && onSq) { ev.preventDefault(); onSq(+g.dataset.sq); } };
  };
  wire(); if (b.click) for (const i of b.click) { const g = B.querySelector(`[data-sq="${i}"]`); if (g) { g.classList.add('can'); g.setAttribute('tabindex', 0); g.setAttribute('role', 'button'); } }
  document.querySelectorAll('#pzP [data-b]').forEach(el => {
    const x = btns[+el.dataset.b]; el.onclick = x.go; if (!x.prev || !matchMedia('(hover:hover)').matches) return; // a preview under a finger makes an iPhone ignore the tap
    const o = { s: { ...shown, b: x.prev }, next: [], sel: [] }; const F = $('#pzF'); el.onmouseenter = el.onfocus = () => { F.style.height = F.offsetHeight + 'px'; F.style.overflow = 'hidden'; B.innerHTML = board(o); /* fixed height: the button must not move away */ F.innerHTML = ph ? pzStat(o.s, p) : pzFlare(o.s, p, true); }; el.onmouseleave = el.onblur = () => { F.style.height = F.style.overflow = ''; B.innerHTML = board({}); F.innerHTML = ph ? pzStat(shown, p) : pzFlare(shown, p, view); };
  });
  const toBoard = () => { if (!ph && $('#pzB').getBoundingClientRect().top < 56) $('#pzB').scrollIntoView({ block: 'start', behavior: 'smooth' }); }; // on a phone the hand is below the board
  document.querySelectorAll('.pzc').forEach(el => el.onclick = () => {
    const k = el.dataset.cardK, name = el.dataset.name, tok = 'card:' + name;
    if (pick.includes(name) || (PZ.clicks || []).includes(tok)) return onSq(tok);
    if (eff) { if (!quit) return; if (name === live) return quit(); return goOn(() => { const c = [...document.querySelectorAll('.pzc')].find(x => x.dataset.cardK === k && x.dataset.name === name); if (c) c.click(); }); }
    PZ.sq = PZ.clicks = PZ.mode = PZ.pick = null;
    if (k === 'flare') { const t = kind('flare', +name.slice(7) - 1); if (t) { pzPlay(PZE.settle(t)); toBoard(); } else toast(`Neither half of ${many ? name : 'your flare'} is usable now.`); return; }
    if (k === 'frozen') return pzPlay(PZE.settle(kind('thaw')));
    PZ.card = PZ.card && PZ.card.name === name && PZ.card.k === k ? null : { name, k }; pzRender();
    if (PZ.card) toBoard();
  });
  if (!ph) $('#pzF').onclick = ev => { if (ev.target.closest('#pzFl') && canFl) pzPlay(PZE.settle(canFl)); };
  document.querySelectorAll('.pzlog [data-at]').forEach(el => el.onclick = () => {
    if (view) PZ.at = +el.dataset.at; else pzRewind(+el.dataset.at);
    pzRender(); $('.pzlog .on button').focus({ preventScroll: true }); if (matchMedia('(max-width:900px)').matches) toBoard();
  });
  const on = $('.pzlog .on'); if (on) { const box = on.parentElement, y = on.offsetTop - box.offsetTop; box.scrollTop = logY; if (y < logY || y + on.offsetHeight > logY + box.clientHeight) box.scrollTop = y - box.clientHeight / 2; }
  document.querySelectorAll('.pzlib [data-deck]').forEach(b => b.onclick = () => { PZ.deck = b.dataset.deck; PZ.find = ''; pzRender(); });
  const fi = $('#pzFind'); if (fi) fi.oninput = () => { PZ.find = fi.value; const at = fi.selectionStart; pzRender(); const n = $('#pzFind'); n.focus(); n.setSelectionRange(at, at); };
  $('#pzUndo').onclick = pzUndo; $('#pzRedo').onclick = pzRedo;
  $('#pzReset').onclick = () => pzOpen(p, true);
  $('#pzHelp').onclick = pzHelp;
  $('#pzTime').onclick = () => { store.set('tk-puzzle-clock', store.get('tk-puzzle-clock', 1) ? 0 : 1); $('#pzTime').textContent = pzTimeText(); };
  $('#pzLen').onclick = () => { const w = pzSolution(p), n = w ? pzPlays(w) : 0; const hint = $('.pzhint'); if (hint) hint.open = false; toast(n ? `The shortest known solution takes ${n} play${n === 1 ? '' : 's'}.` : 'The stored solution could not be loaded.'); };
  $('#pzGo').onclick = () => eff ? goOn(() => pzSubmit(p, pzNow().s)) : pzSubmit(p, s);
  $('#pzShow').onclick = () => { const w = pzSolution(p); if (!w) return toast('The stored solution could not be loaded.'); pzClear(); if (!PZ.done) PZ.seen = true; pzSave(); PZ.sol = [PZ.hist[0], ...w]; PZ.at = 1; PZ.pane = 'cards'; pzRender(); };
}
// The hand of a puzzle with every card: a tab per deck and a search, as in the card picker of the Replay page. Cards already used stay visible, greyed out.
const pzDecks = () => { const m = new Map(); for (const c of allCards()) { if (!m.has(c.deck)) m.set(c.deck, []); m.get(c.deck).push(c.name); } return m; };
function pzLibrary(p, s, live, card, phone) {
  const decks = pzDecks(), tab = PZ.deck || (PZ.deck = [...decks.keys()][0]), find = (PZ.find || '').trim().toLowerCase(), had = new Set(p.pos.hand), now = PZ.card && PZ.card.k === 'hand' ? PZ.card.name : live && !/^Flare/.test(live) ? live : '';
  const names = (find ? [...decks.values()].flat().filter(n => n.toLowerCase().includes(find)) : decks.get(tab)).filter(n => had.has(n)).sort((a, b) => a.localeCompare(b));
  const top = [now && now !== s.pend && now !== s.frozen ? card(now, 'hand', now === live ? 'resolving' : 'chosen', true) : '', s.pend ? card(s.pend, 'pend', s.pend === live ? 'resolving' : 'pending', true) : '', s.frozen ? card(s.frozen, 'frozen', 'frozen effect: use it', true) : ''].join('');
  const own = names.map(n => s.hand.includes(n) ? card(n, 'hand', '', true) : `<div class="pzused">${artOn() ? artHTML(n, PZ_SKINS[0]) : `<b>${esc(n)}</b>`}<span>Used</span></div>`).join('') || '<p class="muted small">No card with that name.</p>';
  const pick = `<div class="pzlib"><input id="pzFind" type="search" placeholder="Find a card" aria-label="Find a card" value="${esc(PZ.find || '')}">${[...decks].map(([d, l]) => `<button type="button" data-deck="${esc(d)}" aria-pressed="${!find && d === tab}">${esc(d)} <small>${l.filter(n => s.hand.includes(n)).length}</small></button>`).join('')}</div>`;
  if (phone) return `${now === live || !names.includes(now) ? top : top.slice(card(now, 'hand', 'chosen', true).length)}${own}</div>${pick}<div hidden>`; // one row: the cards, below it the decks and the search
  return `${top ? `<div class="ckslots pzhand">${top}</div>` : ''}${pick}
    <div class="pzlibg">${own}</div>`;
}
// Pieces and upgraded pieces of both sides, and which halves of the puzzle's flare those counts make usable.
function pzFlState(s, i) {
  let mn = 0, mu = 0, on = 0, ou = 0; for (const v of s.b) { if (v > 0) { mn++; if (v > 1) mu++; } else if (v < 0) { on++; if (v < -1) ou++; } }
  const f = i >= 0 ? S.cards.flares[i] : null; return { mn, mu, on, ou, f, up: f && ou - mu >= f.heroic, low: f && on - mn >= f.total };
}
// Piece counts and flare status of a state, shown at the top beside the board (below it on a phone) and redrawn after every change (and for a previewed option).
function pzFlare(s, p, view) {
  const all = pzFlaresOf(p), left = pzFlares(s), { mn, mu, on, ou, f, up, low } = pzFlState(s, p.pos.flare), played = f && s.flare < 0, any = !played && (up || low), busy = s.q.length > 0;
  const lead = d => d > 0 ? `opponent +${d}` : d < 0 ? `you +${-d}` : 'level';
  const count = (name, a, b, r = 1) => `<span>${name} ${pzPiece(r, p)}<b>${a}</b> ${pzPiece(-r, p)}<b>${b}</b> <small>${lead(b - a)}</small></span>`;
  const half = (name, ok, d, need, what, eff) => `<span class="pzhalf ${ok ? 'on' : ''}" title="${esc(eff)}">${name}: ${ok ? '✓ usable' : `${need - d} short`} <small>(${Math.max(0, d)} of ${need} ${what})</small></span>`;
  return `<div class="pzcount">${count('Pieces', mn, on)}${count('Upgraded', mu, ou, 2)}</div><div class="pzcount"><span>Your supply <b>${s.sup[0]}</b> <small>common/heroic</small> <b>${s.sup[1]}</b> <small>legendary</small></span><span>This turn <b>${s.d[0] + s.d[1] + s.d[2]}</b> <small>enemy destroyed</small> <b>${s.sm[0]}</b> <small>summoned</small></span></div>
    <div class="pzflh">${!f ? '<span class="muted">No flare in this puzzle</span>' : all.length > 1 ? `<b>${left.length} of ${all.length} flares left</b><span class="muted">${left.filter(i => { const x = pzFlState(s, i); return x.up || x.low; }).length} usable now</span>` : `<b>Flare #${p.pos.flare + 1}</b>${played ? '<span class="muted">used this turn</span>' : half('Upper', up, ou - mu, f.heroic, 'upgraded', f.heroic_effect) + half('Lower', low, on - mn, f.total, 'pieces', f.total_effect)}${any && !view ? `<button id="pzFl" ${busy ? 'disabled title="After this effect"' : ''}>Play flare</button>` : ''}`}</div>`;
}
// The same on a phone, as one row above the board: actions, pieces, upgraded pieces, supply and what the flare still needs.
function pzStat(s, p) {
  const all = pzFlaresOf(p), { mn, mu, on, ou, f, up, low } = pzFlState(s, p.pos.flare), pc = v => pzPiece(v, p), part = (t, h, c = '') => `<span class="${c}"><small>${t}</small><b>${h}</b></span>`;
  const half = (i, name, ok, short) => `<i class="${ok ? 'ok' : ''}" aria-label="${name} half ${ok ? 'usable' : `${short} short`}">${i}${ok ? '✓' : short}</i>`;
  return part(s.act === 1 ? 'action' : 'actions', `⚡${pzFree(s) ? '∞' : s.act}`, `act ${s.act > 0 ? '' : 'none'}`) + part('pieces', `${pc(1)}${mn} ${pc(-1)}${on}`) + part('upgraded', `${pc(2)}${mu} ${pc(-2)}${ou}`) + part('supply', `${s.sup[0]} + ${s.sup[1]}`)
    + (!f ? '' : all.length > 1 ? part('flares', `${pzFlares(s).length} left`) : part(`Flare #${p.pos.flare + 1}`, s.flare < 0 ? 'used' : half('▲', 'Upper', up, f.heroic - ou + mu) + (low && !up ? 'short ' : '') + half('●', 'Lower', low, f.total - on + mn) + (low ? '' : 'short')));
}
// The card or flare whose effect is resolving, and its text.
function pzSource() { for (let i = PZ.hist.length - 1; i > 0; i--) { const h = PZ.hist[i]; if (h.head) { const m = /^(?:Summon (.+?) on [A-I]\d|Thaw (.+?)'s|Play (Flare #\d+)|Play (.+?)'s warp)/.exec(h.lines[0]); if (m) return m[1] || m[2] || m[3] || m[4]; } } return ''; }
const pzTextCard = name => `<div class="panel"><b>${esc(name)}</b>${/^Flare/.test(name) ? '' : patternHTML((allCards().find(x => x.name === name) || {}).pattern, 16)}${pzEffect(name)}</div>`;
function pzEffect(name) { const c = allCards().find(x => x.name === name), f = /^Flare #(\d+)/.exec(name), t = c ? c.effect : f ? [S.cards.flares[f[1] - 1].heroic_effect, S.cards.flares[f[1] - 1].total_effect].join(' / ') : ''; return t ? `<p class="small muted">${esc(t)}</p>` : ''; }
// A follow-up step in words, for options that only differ in what comes next ("1 combat move or 2 standard moves").
function pzNext(t) { const w = t.q[t.q.length - 1]; return w && w.k === 'G' ? PZE.cap(PZE.moveText(w.m, w.n)) : ''; }
function pzResText(r, p) {
  const e = { ...r.end, gain: r.gain }, tie = e.me === e.op; let sc = p.goals.includes('win') ? `You end on ${e.me} point${e.me === 1 ? '' : 's'}${e.claim ? ` (claiming ${e.task})` : ''}, the opponent on ${e.op}${tie ? `; upgraded pieces ${e.counts.mu} to ${e.counts.ou}, pieces ${e.counts.mn} to ${e.counts.on}` : ''}. ` : '';
  if (p.goals.some(g => g.points)) { const by = n => n ? (n > 0 ? '+' : '−') + Math.abs(n) : 'unchanged'; sc += `Your score ${by(r.moved[0])}${e.claim ? ` (claiming ${e.task})` : ''}, your opponent's ${by(r.moved[1])}: net ${e.gain < 0 ? '−' : ''}${Math.abs(e.gain)} point${Math.abs(e.gain) === 1 ? '' : 's'}. `; }
  const src = p.source ? `<a href="#/replay/${p.source.n}/${p.source.turn}">${p.source.changed ? 'Based on' : 'This was'} game ${p.source.n}, turn ${p.source.turn}.</a>${p.source.undos ? ` It took ${p.source.by} ${p.source.undos} undos in the real game.` : ''}` : '';
  return esc(sc) + (r.ok ? src : 'Undo or reset, and try something else.');
}
if (typeof module !== 'undefined' && module.exports) module.exports = PZE;
