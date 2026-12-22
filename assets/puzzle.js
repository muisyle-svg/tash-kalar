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
  const sig = s => JSON.stringify([Array.from(s.b), s.act, s.hand, s.pend, s.frozen, s.flare, s.disc, s.gw, s.sup, s.d, s.sm, s.en, s.poss, s.vd, s.mult, s.du, s.bomb, s.ee, s.mot || 0, s.xd, s.al || 0, s.q]);
  // Short key of a position, used to store solutions (data/puzzles.json).
  const key = s => { const t = sig(s); let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < t.length; i++) { a = Math.imul(a ^ t.charCodeAt(i), 0x01000193); b = Math.imul(b ^ t.charCodeAt(i), 0x5bd1e995); b ^= b >>> 15; } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };

  // The legal next states from s, without duplicates. Direction effects keep every direction that is on the board, also when nothing is hit.
  function options(s) {
    const seen = new Set(), out = [];
    const w = s.q[s.q.length - 1];
    for (const t of sv().choices(s)) { const o = (t.ops || [])[0]; if (o && o[0] === 'dir' && step(w.sq, o[1]) < 0) t.ops = t.ops.slice(1); const d = t.ops[0] && t.ops[0][0] === 'dir' ? t.ops[0][1] : '', k = sig(t) + d + (t.lab ? t.lab[0] : ''); if (!seen.has(k)) { seen.add(k); out.push(t); } }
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
    if (k === 'place') return `Place a common piece on ${nm(x)}`;
    if (k === 'flare') return `Play Flare #${x + 1} (${y && z ? 'both halves' : y ? 'upper half' : 'lower half'})`;
    if (k === 'thaw') return `Thaw ${x}'s frozen effect`;
    if (k === 'warp') return `Play ${x}'s warp effect`;
    return `Discard ${x} (discard action)`;
  }
  // The text lines for going from s to t.
  function describe(s, t) {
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
  // Either/or effects with nothing to point at: chosen with buttons.
  const MENU = { 'Fire Elemental': ['Destroy all non-legendary enemy pieces next to it', 'Destroy all common enemy pieces up to distance 2'] };
  const ARROW = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'], DIR = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
  const step = (i, d) => { const [x, y] = sv()._.xy(i); return sv()._.at(x + DIR[d][0], y + DIR[d][1]); };
  const rayOf = (i, d) => { const out = []; for (let j = step(i, d); j >= 0; j = step(j, d)) out.push(j); return out; };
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
    return opts.filter((t, i) => all[i].length === 0 || !wasted(t, i)).map(t => {
      const n = opts.indexOf(t), full = all[n], ops = full.slice(pre), cl = [], res = { t, ops: full, pre, ord: !first && (SEQ.has(name) || ops.some(o => o[0] === 'move')), need: 1 };
      let moved = null, any = false;
      const add = (i, k, m) => { const l = cl[cl.length - 1]; if (l && l.sq === i) l.done = pre + m; else cl.push({ sq: i, k, done: pre + m }); };
      if (w.k[0] === '@' && MENU[name]) return { ...res, sq: [], ks: [], at: [], label: MENU[name][n] };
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
      return { ...res, sq: cl.map(c => c.sq), ks: cl.map(c => c.k), at: cl.map(c => c.done) };
    });
  }
  // When the same square could mean two different things ("move it or upgrade it"), that is chosen first: the kinds to choose from, else null.
  function modes(cands) {
    const m = new Map(), c = cands.filter(x => x.sq.length); let two = false;
    for (const x of c) x.sq.slice(0, x.ord ? 1 : undefined).forEach((q, i) => { if (!m.has(q)) m.set(q, x.ks[i]); else if (m.get(q) !== x.ks[i]) two = true; });
    return two ? [...new Set(c.map(x => x.ks[0]))] : null;
  }
  const moveText = (m, n) => `${+n === 1 ? '1' : `up to ${n}`} ${{ s: 'standard', c: 'combat' }[m] || ''} move${+n === 1 ? '' : 's'}`;
  function modeText(k) {
    const u = /^use:(\w*):(\d*)/.exec(k), v = +(/-?\d+$/.exec(k) || [0])[0];
    return u ? cap(moveText(u[1], u[2])) : /^place/.test(k) ? `Place ${v > 0 ? 'a' : 'an enemy'} ${RK[Math.abs(v)]} piece` : /^conv/.test(k) ? 'Convert a piece' : { move: 'Move a piece', up: 'Upgrade a piece', kill: 'Destroy a piece', down: 'Downgrade a piece', swap: 'Swap pieces', gate: 'Choose the Gateway' }[k] || k;
  }
  // What to click next, in words.
  function askText(ks) {
    const f = k => /^place-/.test(k) ? 'a square for the enemy piece' : /^place/.test(k) ? 'a square to place a piece on' : /^conv/.test(k) ? 'an enemy piece to convert' : /^use/.test(k) ? 'the piece to move'
      : { move: 'the piece to move', to: 'where it moves', up: 'a piece to upgrade', kill: 'a piece to destroy', down: 'a piece to downgrade', swap: 'the pieces to swap', take: 'a piece to take', gate: 'the piece that becomes the Gateway', dir: 'a direction', square: 'an empty square', last: 'the piece that moves there last' }[k] || 'a square';
    return `Click ${[...new Set(ks.map(f))].join(' or ')}.`;
  }
  const fits = (c, clicks) => c.ord ? clicks.length <= c.sq.length && clicks.every((x, i) => c.sq[i] === x) : clicks.every(x => c.sq.includes(x));
  // What a list of clicks means: {done: option} when it settles the choice, else the options still open, the complete ones and the squares to click next.
  function narrow(cands, clicks) {
    const open = cands.filter(c => c.sq.length && fits(c, clicks)), exact = clicks.length ? open.filter(c => c.sq.length === clicks.length) : [];
    if (clicks.length && open.length === 1 && (!open[0].ord || clicks.length >= open[0].need)) return { done: open[0] };
    if (exact.length && exact.length === open.length) { const inOrder = exact.filter(c => c.sq.every((x, i) => x === clicks[i])); if (inOrder.length === 1 && exact.length > 1) return { done: inOrder[0] }; }
    const next = new Map(); for (const c of open) c.sq.forEach((x, i) => { if (c.ord ? i === clicks.length : !clicks.includes(x)) next.set(x, c.ks[i]); });
    return { open, exact, next: [...next.keys()], ks: [...new Set(next.values())] };
  }
  // Clicks that every option starts with (the piece is already known).
  function opening(cands) { const c = cands.filter(x => x.sq.length); return c.length && c.every(x => x.ord && x.sq.length > 1 && x.sq[0] === c[0].sq[0]) ? [c[0].sq[0]] : []; }
  // The board with the clicks so far carried out (only what every option still open agrees on).
  function applyOps(b0, ops) {
    const b = Array.from(b0); for (const [k, i, j] of ops) { if (k === 'move') { b[j] = b[i]; b[i] = 0; } else if (k === 'kill' || k === 'take') b[i] = 0; else if (k === 'place' || k === 'conv') b[i] = j; else if (k === 'up') b[i] += Math.sign(b[i]); else if (k === 'down') b[i] -= Math.sign(b[i]); else if (k === 'swap') { const v = b[i]; b[i] = b[j]; b[j] = v; } } return b;
  }
  function soFar(s, cands, clicks) {
    if (!cands.length) return s.b;
    const open = cands.filter(c => fits(c, clicks) && (c.sq.length || !clicks.length)), c = open[0], shared = o => open.every(x => x.ops.some(y => JSON.stringify(y) === JSON.stringify(o)));
    if (!c) return s.b; const base = c.ops.slice(0, c.pre); if (!clicks.length || c.dir != null) return applyOps(s.b, base);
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
    for (const w of ways) for (const o of options(w.t)) { const d = (o.ops || [])[0], k = sig(o) + (d && d[0] === 'dir' ? d[1] : ''); if (!seen.has(k)) { seen.add(k); opts.push(o); from.set(o, w.t); } }
    return { base, cands: clickable(base, opts), path: c => [from.get(c.t), ...settle(c.t)] };
  }

  /* ---------- goals ---------- */
  // goals: 'win' | 'legend' | 'kill' | {task: name} | {points: n} = gain n points on the opponent this turn (best task on offer, legendary pieces won and lost). Every one has to be met at the end of the turn (one task claimed at most).
  function goalText(g) {
    return g === 'win' ? 'Win the game' : g === 'legend' ? 'Summon a legend' : g === 'kill' ? 'Destroy an enemy legendary piece' : g.points ? `Gain ${g.points} points in one turn` : `Claim ${g.task}`;
  }
  function check(pos, goals, s) {
    const T = goals.find(g => g.task), j = sv().judge(pos, T ? { task: T.task } : {}), okT = !T || sv().TASKS[T.task](s);
    const end = (okT ? j : sv().judge(pos, {})).endInfo(s);
    return { end, met: goals.map(g => g === 'win' ? okT && end.win : g === 'legend' ? s.sm[4] > 0 : g === 'kill' ? s.d[2] > 0 : g.points ? gained(pos)(s) >= g.points : okT), gain: gained(pos)(s) };
  }
  // Points gained on the opponent since the start of the turn, had it ended in s.
  const gained = pos => { const lead = (j, s) => { const [a, b] = j.scores(s); return a - b; }, J = sv().judge(pos, {}), was = lead(sv().judge({ ...pos, offer: [] }, {}), sv()._.initState(pos)); return s => lead(J, s) - was; };
  const start = pos => settle(sv()._.initState(pos))[0];
  // Play a stored solution: the list of [state, ...] stops, one per choice; null when it no longer fits the rules.
  function walk(pos, sol) {
    const out = [[start(pos)]]; for (const k of sol) { const p = out[out.length - 1], t = options(p[p.length - 1]).find(t => key(t) === k); if (!t) return null; out.push(settle(t)); } return out;
  }
  return { nm, cap, sig, key, options, settle, describe, opsText, sideText, labelText, clickable, modes, modeText, moveText, askText, narrow, opening, soFar, fold, summonsOn, goalText, check, gained, start, walk };
})();

/* ---------- the page ---------- */
const PZ_LEVEL = { 1: 'Tricky', 2: 'Hard', 3: 'Fiendish' };
let PZ_LIST = null, PZ_BATCH = [], PZ = null, PZ_SV = null;
async function pzLoad() {
  if (!PZ_LIST) { const d = await fetch('data/puzzles.json?t=' + Date.now()).then(r => r.json()); PZ_BATCH = d.batches || []; PZ_LIST = pzGroups(d.puzzles).flatMap(g => g.list); }
  if (typeof SV === 'undefined') await (PZ_SV = PZ_SV || new Promise((ok, no) => { const el = document.createElement('script'), m = ([...document.scripts].map(s => s.src).find(s => /puzzle\.js\?v=/.test(s)) || '').match(/v=(\d+)/); el.src = 'assets/solver.js?v=' + (m ? m[1] : ''); el.onload = ok; el.onerror = () => { PZ_SV = null; no(new Error('solver.js')); }; document.head.append(el); }));
  SV.setCards(S.cards);
}
// The puzzles in playing order: the themed batches of small positions, then the turns from real games by level. [{ name, text, list }]
function pzGroups(all) {
  return [...PZ_BATCH.map(b => ({ name: b.title, text: b.about, list: all.filter(p => p.batch === b.key) })), ...[1, 2, 3].map(l => ({ name: PZ_LEVEL[l], real: true, list: all.filter(p => !p.batch && p.level === l) }))].filter(g => g.list.length);
}
const pzName = p => p.batch ? `${PZ_BATCH.find(b => b.key === p.batch).title} ${p.id.split('-')[1]}` : `Puzzle ${p.id}`;
const pzSolved = () => store.get('tk-puzzles', []);
const pzScored = p => p.goals.some(g => g === 'win' || g.points); // the tasks on offer matter
const pzGoals = p => p.goals.map(PZE.goalText);
async function pagePuzzles(id) {
  $('#app').innerHTML = '<p class="muted">Loading…</p>';
  try { await pzLoad(); } catch (e) { $('#app').innerHTML = `<p class="bad">Could not load the puzzles: ${esc(e.message)}</p>`; return; }
  const p = PZ_LIST.find(x => String(x.id) === id); if (p) return pzOpen(p);
  const done = pzSolved(), groups = pzGroups(PZ_LIST);
  const card = x => `<a class="panel pzcard" href="#/puzzles/${x.id}" data-nocard><div class="pzmini">${pzBoard(PZE.start(x.pos), x, { mini: true })}</div><div><b>${pzName(x)}</b>${done.includes(x.id) ? ' <span class="tag ok">solved</span>' : ''}<div>${pzGoals(x).map(esc).join('<br>')}</div><div class="small muted">${x.batch ? x.pos.hand.map(esc).join(', ') : deckTag(x.school)}${x.source && x.source.undos >= 10 ? ` · ${x.source.undos} undos in the real game` : ''}</div></div></a>`;
  $('#app').innerHTML = `<h1>Puzzles</h1><p class="muted">You have one turn. Find a sequence that meets every goal of the puzzle; any solution counts.</p>
    ${groups.map((g, i) => {
      const n = g.list.filter(x => done.includes(x.id)).length, next = g.list.find(x => !done.includes(x.id));
      return `${i === 0 && !g.real ? '<h2>Introduction</h2><p class="muted">Small positions with one idea each. Every batch gets harder as it goes.</p>' : g.real && (!i || !groups[i - 1].real) ? '<h2>From real games</h2>' : ''}
      <section class="pzbatch"><div class="pzbh"><h3>${esc(g.name)}</h3><span class="small muted">${n} of ${g.list.length} solved</span>${next ? `<a class="button" href="#/puzzles/${next.id}">${n ? 'Continue' : 'Start'}</a>` : ''}</div>${g.text ? `<p class="small muted">${esc(g.text)}</p>` : ''}<div class="pzlist">${g.list.map(card).join('')}</div></section>`;
    }).join('')}`;
}
// The board of a state. o.next = squares to click, o.sel = squares chosen, o.used / o.mark = outlined squares, o.last = squares changed by the last step.
function pzBoard(s, p, o = {}) {
  const art = artOn(), size = 432, cell = size / 9, k0 = cell / 47.6, R = new Set(RP_RED), G = new Set(RP_GREEN), has = (l, i) => !!l && l.includes(i);
  let out = `<svg viewBox="${art ? `-42 -24 ${size + 66} ${size + 66}` : `-16 0 ${size + 16} ${size + 18}`}" class="rpboard pzboard ${art ? 'art' : ''}" ${o.mini ? 'aria-hidden="true"' : 'role="group" aria-label="Board"'}>`;
  if (art) out += `<image href="img/board_hf.jpg" x="${-18 * k0}" y="${-18 * k0}" width="${466 * k0}" height="${466 * k0}"/>`;
  if (!o.mini) for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${size + (art ? 36 : 13)}" text-anchor="middle" font-size="11">${'ABCDEFGHI'[i - 1]}</text><text x="${art ? -30 : -8}" y="${(9 - i + .5) * cell + 4}" text-anchor="middle" font-size="11">${i}</text>`;
  for (let i = 0; i < 81; i++) {
    const c = i % 9 + 1, r = Math.floor(i / 9) + 1; if (!RP_ON(c, r)) continue;
    const x = (c - 1) * cell, y = (r - 1) * cell, v = s.b[i], k = `${c},${r}`, box = (cls, d = 2) => `<rect class="${cls}" x="${x + d}" y="${y + d}" width="${cell - 2 * d}" height="${cell - 2 * d}" rx="4"/>`;
    const what = v ? `${v > 0 ? 'your' : "opponent's"} ${['', 'common', 'heroic', 'legendary'][Math.abs(v)]} piece${s.gw === i ? ' (Gateway)' : ''}` : 'empty', on = has(o.next, i);
    out += `<g ${o.mini ? '' : `data-sq="${i}" ${on ? 'tabindex="0" role="button"' : ''} aria-label="${PZE.nm(i)}, ${what}"`} class="${on ? 'can' : ''}">${art ? box('hot', 1) : `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${R.has(k) ? '#e3a596' : G.has(k) ? '#b9d6a3' : (c + r) % 2 ? '#efe3cf' : '#e8dac2'}"/>`}${o.mini ? '' : `<title>${PZE.nm(i)}: ${what}</title>`}`;
    if (has(o.last, i)) out += box('last', 1);
    if (v) {
      const cx = x + cell / 2, cy = y + cell / 2, a = Math.abs(v), rad = cell * .34;
      if (art) out += artPieceSVG(cx, cy, cell * .86, v > 0 ? p.skins[0] : p.skins[1], a - 1);
      else out += `${a === 3 ? `<circle cx="${cx}" cy="${cy}" r="${rad + 5}" fill="#d9a520" stroke="#fff" stroke-width="2"/>` : ''}<circle cx="${cx}" cy="${cy}" r="${rad}" fill="var(--${v > 0 ? 'alex' : 'furf'})" stroke="#fff" stroke-width="2"/>${a === 2 ? `<circle cx="${cx}" cy="${cy}" r="${rad * .45}" fill="none" stroke="#fff" stroke-width="2.5"/>` : ''}${a === 3 ? `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="700" style="fill:#fff">L</text>` : ''}`;
    }
    if (s.gw === i) out += box('gw', 3);
    if (has(o.used, i)) out += box('used');
    if (has(o.mark, i)) out += box('mark', 4);
    if (o.arrows && o.arrows[i] != null) out += `<text class="pzarr" x="${x + cell / 2}" y="${y + cell / 2 + 9}" text-anchor="middle">${['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][o.arrows[i]]}</text>`;
    if (on) out += box('next'); if (has(o.sel, i)) out += box('sel');
    out += '</g>';
  }
  return out + '</svg>';
}
const pzPiece = (v, p) => `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">${artOn() ? artPieceSVG(12, 12, 24, v > 0 ? p.skins[0] : p.skins[1], 0) : `<circle cx="12" cy="12" r="9" fill="var(--${v > 0 ? 'alex' : 'furf'})"/>`}</svg>`;
function pzOpen(p) { PZ = { p, hist: [{ s: PZE.start(p.pos), lines: [], path: [] }], card: null, sq: null, clicks: null, res: null, sol: null, at: 0, past: [] }; pzRender(); }
// Undo goes back one click: past = the stops of the turn and the choices inside a step. Coming back to an earlier stop (cancel, start over) drops what came after it.
function pzMark() { const k = JSON.stringify([PZ.hist.length, PZ.sq, PZ.mode || '', PZ.pick ?? null, PZ.clicks || []]), i = PZ.past.findIndex(x => x.k === k); if (i >= 0) PZ.past.length = i + 1; else PZ.past.push({ k, n: PZ.hist.length, card: PZ.card, sq: PZ.sq, mode: PZ.mode, pick: PZ.pick, clicks: PZ.clicks && PZ.clicks.slice() }); }
function pzUndo() { PZ.past.pop(); const { k, n, ...x } = PZ.past[PZ.past.length - 1]; PZ.hist.length = n; pzClear(); Object.assign(PZ, x); pzRender(); }
const pzNow = () => PZ.sol ? PZ.sol[PZ.at] : PZ.hist[PZ.hist.length - 1];
// One stop of the turn: the choice made plus everything that followed without a choice.
function pzStop(from, path) { const lines = []; let a = from; const ch = new Set(); path.forEach(t => { lines.push(...PZE.describe(a, t)); a.b.forEach((v, i) => { if (v !== t.b[i]) ch.add(i); }); a = t; }); return { s: a, lines, head: !!path[0].lab, last: [...ch] }; }
const pzClear = () => { PZ.card = PZ.sq = PZ.clicks = PZ.mode = PZ.pick = PZ.res = null; };
function pzPlay(path) { PZ.hist.push(pzStop(pzNow().s, path)); pzClear(); pzRender(); }
function pzRender() {
  const { p } = PZ, h = pzNow(), s = h.s, view = !!PZ.sol, eff = s.q.length > 0, opts = view ? [] : PZE.options(s), b = { last: h.last };
  let prompt = '', btns = []; let needBtn = false; const btn = (label, go, cls = 'ghost', prev = null, attr = '') => { btns.push({ go, prev }); return `<button class="${cls}" ${attr} data-b="${btns.length - 1}">${esc(label)}</button>`; };
  const byName = n => opts.filter(t => t.lab && t.lab[0] === 'summon' && t.lab[1] === n), kind = (k, n) => opts.find(t => t.lab && t.lab[0] === k && (n == null || t.lab[1] === n));
  let onSq = null, shown = s;
  // An effect resolves on the board; the window only asks for what the board cannot show (move or upgrade, stop, gain an action...).
  const effect = (st, src, cancel) => {
    const kinds = PZE.modes(st.cands), none = st.cands.filter(c => !c.sq.length), play = c => pzPlay(st.path(c)), w = st.base.q[st.base.q.length - 1], going = w && !/^[@~*]/.test(w.k) && w.k !== 'frz';
    let cands = st.cands.filter(c => c.sq.length); if (kinds && !PZ.mode) cands = []; else if (kinds) cands = cands.filter(c => c.ks[0] === PZ.mode);
    if (!PZ.clicks) PZ.clicks = PZE.opening(cands); const lead = PZE.opening(cands).length, r = PZE.narrow(cands, PZ.clicks);
    const side = c => PZE.sideText(st.base, c.t).join(', '), txt = c => c.label || PZE.cap(side(c)) || pzNext(c.t) || (going ? 'Stop here' : 'Do nothing');
    b.next = r.next || []; b.sel = PZ.clicks; b.arrows = Object.fromEntries((r.open || []).filter(c => c.dir != null).map(c => [c.sq[0], c.dir]));
    shown = { ...st.base, b: PZE.soFar(st.base, cands.length ? cands : st.cands, PZ.clicks) };
    const id = c => `data-c="${st.cands.indexOf(c)}"`, out = [];
    if (kinds && !PZ.mode) for (const k of kinds) { const l = st.cands.filter(c => c.ks[0] === k), self = l.length === 1 && w && l[0].sq[0] === w.sq; out.push(btn(self && k === 'up' ? 'Upgrade it where it is' : self && k === 'move' ? 'Move it' : PZE.modeText(k), () => { if (l.length === 1 && l[0].sq.length === 1) return play(l[0]); PZ.mode = k; PZ.clicks = null; pzRender(); }, '', null, `data-m="${k}"`)); }
    const ex = r.exact || [], alike = new Set(ex.map(side)).size < ex.length;
    for (const c of ex) out.push(btn(ex.length === 1 ? 'Done' : alike ? PZE.cap([...PZE.opsText(st.base.b, c.ops), side(c)].filter(Boolean).join(', ')) : side(c) ? PZE.cap(side(c)) : 'Nothing more', () => play(c), '', null, id(c)));
    if (PZ.clicks.length <= lead) for (const c of none) out.push(btn(txt(c), () => play(c), 'ghost', c.t.b, id(c)));
    if (PZ.clicks.length > lead || PZ.mode) out.push(btn('Start this step over', () => { PZ.clicks = PZ.mode = null; pzRender(); }));
    if (cancel) out.push(btn('Cancel summon', cancel));
    const ask = kinds && !PZ.mode ? 'Choose what to do first:' : b.next.length ? PZE.askText(r.ks) : 'Choose one:';
    prompt = `<b>${esc(src)}</b>${pzEffect(src)}<p class="pzask">${ask}</p><div class="pzbtns">${out.join('')}</div>`; needBtn = out.length > 0 && !b.next.length;
    return i => {
      const far = cands.find(c => c.ray && c.ray.includes(i)); if (far) return play(far);
      if (PZ.clicks.length > lead && PZ.clicks.includes(i) && !b.next.includes(i)) { PZ.clicks = cands.some(c => c.ord) ? null : PZ.clicks.filter(x => x !== i); return pzRender(); }
      let cl = [...PZ.clicks, i], n = PZE.narrow(cands, cl);
      if (!n.done && !n.open.length) { cl = [i]; n = PZE.narrow(cands, cl); if (!n.done && !n.open.length) return kinds && !PZ.mode ? toast('Choose what to do first.') : undefined; }
      if (n.done) play(n.done); else { PZ.clicks = cl; pzRender(); }
    };
  };
  if (view) prompt = `<b>Solution, step ${PZ.at} of ${PZ.sol.length - 1}</b><div class="pzbtns">${btn('◀ Back', () => { PZ.at = Math.max(0, PZ.at - 1); pzRender(); })}${btn('Next ▶', () => { PZ.at = Math.min(PZ.sol.length - 1, PZ.at + 1); pzRender(); }, '')}${btn('Return to my turn', () => { PZ.sol = null; pzRender(); })}</div>`;
  else if (eff) { const st = { base: s, cands: PZE.clickable(s, opts), path: c => PZE.settle(c.t) }; onSq = effect(st, pzSource()); }
  else {
    const places = new Map(opts.filter(t => t.lab[0] === 'place').map(t => [t.lab[1], t]));
    if (PZ.card) {
      const c = PZ.card, name = c.name, sm = byName(name), sqs = [...new Set(sm.map(t => t.lab[2]))];
      const extra = [kind('warp', name) && btn('Play its warp effect', () => pzPlay(PZE.settle(kind('warp', name))), ''), kind('discard', name) && btn('Discard it (discard action)', () => pzPlay(PZE.settle(kind('discard', name))))].filter(Boolean).join('');
      if (PZ.sq != null) {
        const all = PZE.summonsOn(sm, name, PZ.sq), picks = [...new Set(all.map(w => w.pick))], cancel = () => { pzClear(); pzRender(); };
        if (picks.length > 1 && PZ.pick == null) { // no piece of that type left: which of your pieces on the board to use
          b.next = picks; b.sel = [PZ.sq]; prompt = `<b>Summon ${esc(name)} on ${PZE.nm(PZ.sq)}</b><p class="pzask">No piece of this rank is left in your supply. Click the piece on the board to use for it.</p><div class="pzbtns">${btn('Cancel summon', cancel)}</div>`;
          onSq = i => { if (!picks.includes(i)) return; const l = all.filter(w => w.pick === i); if (l.length === 1) return pzPlay(PZE.settle(l[0].t)); PZ.pick = i; pzRender(); };
        } else { const st = PZE.fold(all.filter(w => PZ.pick == null || w.pick === PZ.pick)); if (st.cands.length === 1) return pzPlay(st.path(st.cands[0])); onSq = effect(st, name, cancel); }
      } else { prompt = `<b>${esc(name)}</b>${pzEffect(name)}<p>${s.act > 0 ? 'Click the square to summon it on.' : 'You have no actions left to summon it.'}</p><div class="pzbtns">${extra}${btn('Cancel', () => { PZ.card = null; pzRender(); })}</div>`; }
      if (PZ.sq == null) { b.click = s.act > 0 ? SV._.SQS : []; // every square looks the same: finding where a being fits is part of the puzzle
      onSq = i => { if (s.act <= 0) return; if (!sqs.includes(i)) return toast(`${name} cannot be summoned on ${PZE.nm(i)}.`); const ways = PZE.summonsOn(sm, name, i); if (ways.length === 1) pzPlay(PZE.settle(ways[0].t)); else { PZ.sq = i; PZ.clicks = PZ.mode = PZ.pick = null; pzRender(); } }; }
    } else {
      prompt = `<b>${s.act > 0 ? `${s.act} action${s.act === 1 ? '' : 's'} left` : 'No actions left'}</b><p>${s.act > 0 ? 'Choose a card to use it, or click an empty square to place a common piece.' : 'You can still use a flare, a warp or a frozen effect if you have one. Otherwise, submit your turn.'}</p>`;
      b.quiet = true; onSq = i => { if (places.has(i)) pzPlay(PZE.settle(places.get(i))); };
      b.click = [...places.keys()];
    }
  }
  const e = PZE.check(p.pos, p.goals, s), res = PZ.res, used = PZ.hist.length > 1;
  const canFl = kind('flare');
  const card = (name, k, note, on) => `<button type="button" class="ckslot pzc ${PZ.card && PZ.card.name === name && PZ.card.k === k ? 'on' : ''} ${on ? '' : 'dim'}" data-card-k="${k}" data-name="${esc(name)}" ${view || eff ? 'disabled' : ''} ${note === 'resolving' ? 'aria-current="step"' : ''} title="${esc(name)}">${artOn() ? artHTML(name, p.skins[0]) : `<span class="pztxt" data-nocard><b>${esc(name)}</b>${patternHTML((allCards().find(c => c.name === name) || {}).pattern, 12)}</span>`}<small>${esc(note)}</small></button>`;
  if (!view) pzMark();
  // A card stays in the hand until its effect has finished.
  const live = !view && eff ? pzSource() : PZ.sq != null && PZ.card ? PZ.card.name : '', busyFl = /^Flare/.test(live) && s.flare < 0, handNow = eff && live && !busyFl && !s.hand.includes(live) && live !== s.pend && live !== s.frozen ? [...s.hand, live].sort() : s.hand;
  const board = o => pzBoard(o.s || shown, p, { ...b, ...o });
  const log = view ? PZ.sol : PZ.hist;
  $('#app').innerHTML = `<p class="pzback"><a href="#/puzzles">← All puzzles</a></p><h1>${pzName(p)}${p.batch ? '' : ` <span class="tag">${PZ_LEVEL[p.level]}</span>`}</h1>${pzNav(p)}
  <div class="ckgrid pz"><div>
    <div class="panel pzgoal"><div class="pzgoals">${p.goals.map((g, i) => `<div class="pzg ${res ? (res.met[i] ? 'yes' : 'no') : ''}">${g.task ? artOn() ? artHTML(g.task, null, 150) : '' : ''}<div><b>${res ? (res.met[i] ? '✓ ' : '✗ ') : ''}${esc(PZE.goalText(g))}</b>${g.task ? `<div class="small">${esc(S.cards.tasks.find(t => t.name === g.task).task)}</div>` : g.points ? `<div class="small">The points of one task on offer (${p.pos.offer.map(n => `${esc(n)} ${(S.cards.tasks.find(t => t.name === n) || {}).value}`).join(', ')}), +1 for each legendary piece you add, +1 for each opposing legendary piece you destroy, −1 for each one you lose.</div>` : g === 'win' ? '<div class="small">This is the last turn. Points decide, then upgraded pieces, then pieces on the board.</div>' : ''}</div></div>`).join('')}</div>
      ${res ? `<p class="pzres ${res.ok ? 'yes' : 'no'}" role="status">${res.ok ? '<b>Solved!</b> ' : '<b>Not yet.</b> '}${pzResText(res, p)}</p>${res.ok && pzNextUp(p) ? `<div class="pzbar"><a class="button" id="pzNext" href="#/puzzles/${pzNextUp(p).id}">Next: ${esc(pzName(pzNextUp(p)))} →</a></div>` : ''}` : ''}</div>
    <div class="panel"><div id="pzB">${board({})}</div>
      <div class="pzbar"><button class="ghost" id="pzUndo" ${PZ.past.length > 1 && !view ? '' : 'disabled'}>Undo</button><button class="ghost" id="pzReset" ${used || view ? '' : 'disabled'}>Reset</button><button id="pzGo" ${eff || view ? 'disabled' : ''}>Submit turn</button><button class="ghost" id="pzShow" ${view ? 'disabled' : ''}>Show solution</button></div></div>
  </div><div>
    <div class="panel pzstrip" id="pzF">${pzFlare(shown, p, view)}</div>
    <div class="panel pzprompt" id="pzP">${prompt}</div>
    <div class="panel"><h3>Your hand</h3><div class="ckslots pzhand">${handNow.map(c => card(c, 'hand', c === live ? 'resolving' : '', true)).join('')}${s.pend ? card(s.pend, 'pend', s.pend === live ? 'resolving' : 'pending', true) : ''}${s.frozen ? card(s.frozen, 'frozen', 'frozen effect: use it', true) : ''}${s.flare >= 0 ? card(`Flare #${s.flare + 1}`, 'flare', canFl ? 'usable now' : 'not usable now', canFl) : busyFl ? card(live, 'flare', 'resolving', true) : ''}</div></div>
    <div class="panel"><h3>Position</h3><p class="small">Your supply: ${s.sup[0]} common/heroic, ${s.sup[1]} legendary. This turn: ${s.d[0] + s.d[1] + s.d[2]} enemy piece${s.d[0] + s.d[1] + s.d[2] === 1 ? '' : 's'} destroyed, ${s.sm[0]} being${s.sm[0] === 1 ? '' : 's'} summoned.</p>
      ${pzScored(p) ? `${p.goals.includes('win') ? `<p class="small">Score before this turn's task: you <b>${e.end.me - e.end.claim}</b>, opponent <b>${e.end.op}</b> (task points plus legendary pieces on the board${s.pend ? ', −2 for your pending being' : ''}${p.pos.oppPending ? ', −2 for their pending being' : ''}).</p>` : ''}<p class="small">Tasks on offer (claim one at most):</p><div class="pztasks">${p.pos.offer.map(t => artOn() ? `<div class="cn" data-card="${esc(t)}">${artHTML(t)}</div>` : `<div class="small">${esc(t)}</div>`).join('')}</div>` : ''}</div>
    <div class="panel"><h3>${view ? 'Solution' : 'Your turn so far'}</h3>${log.length > 1 ? `<ol class="pzlog">${log.slice(1).map((x, i) => `<li class="${x.head ? 'head' : 'sub'} ${view && i + 1 === PZ.at ? 'on' : ''}" ${view ? `data-at="${i + 1}"` : ''}>${x.lines.length ? x.lines.map(l => `<div>${esc(l)}</div>`).join('') : '<div class="muted">Did nothing more</div>'}</li>`).join('')}</ol>` : '<p class="muted small">Nothing yet.</p>'}</div>
  </div></div>`;
  // The cards are tall: when an effect needs a choice while its panel is scrolled out of view, bring it back.
  const P = $('#pzP'); if (needBtn && P.getBoundingClientRect().top < 60) window.scrollTo({ top: Math.max(0, P.getBoundingClientRect().top + scrollY - 150) });
  const B = $('#pzB'), wire = () => {
    B.onclick = ev => { const g = ev.target.closest('[data-sq]'); if (g && onSq) onSq(+g.dataset.sq); };
    B.onkeydown = ev => { if (ev.key !== 'Enter' && ev.key !== ' ') return; const g = ev.target.closest('[data-sq]'); if (g && onSq) { ev.preventDefault(); onSq(+g.dataset.sq); } };
  };
  wire(); if (b.click) for (const i of b.click) { const g = B.querySelector(`[data-sq="${i}"]`); if (g) { g.classList.add('can'); g.setAttribute('tabindex', 0); g.setAttribute('role', 'button'); } }
  document.querySelectorAll('#pzP [data-b]').forEach(el => {
    const x = btns[+el.dataset.b]; el.onclick = x.go; if (!x.prev) return;
    const o = { s: { ...shown, b: x.prev }, next: [], sel: [] }; const F = $('#pzF'); el.onmouseenter = el.onfocus = () => { B.innerHTML = board(o); F.innerHTML = pzFlare(o.s, p, true); }; el.onmouseleave = el.onblur = () => { B.innerHTML = board({}); F.innerHTML = pzFlare(shown, p, view); };
  });
  document.querySelectorAll('.pzc').forEach(el => el.onclick = () => {
    const k = el.dataset.cardK, name = el.dataset.name; PZ.sq = PZ.clicks = PZ.mode = PZ.pick = null;
    if (k === 'flare') { if (canFl) pzPlay(PZE.settle(canFl)); else toast('Neither half of your flare is usable now.'); return; }
    if (k === 'frozen') return pzPlay(PZE.settle(kind('thaw')));
    PZ.card = PZ.card && PZ.card.name === name && PZ.card.k === k ? null : { name, k }; pzRender();
  });
  $('#pzF').onclick = ev => { if (ev.target.closest('#pzFl') && canFl) pzPlay(PZE.settle(canFl)); };
  document.querySelectorAll('.pzlog [data-at]').forEach(el => el.onclick = () => { PZ.at = +el.dataset.at; pzRender(); });
  $('#pzUndo').onclick = pzUndo;
  $('#pzReset').onclick = () => pzOpen(p);
  $('#pzGo').onclick = () => { const r = PZE.check(p.pos, p.goals, s); pzClear(); PZ.res = { ...r, ok: r.met.every(Boolean) }; if (PZ.res.ok && !pzSolved().includes(p.id)) store.set('tk-puzzles', [...pzSolved(), p.id]); pzRender(); };
  $('#pzShow').onclick = () => { const w = PZE.walk(p.pos, p.sol); if (!w) return toast('The stored solution could not be loaded.'); PZ.sol = [PZ.hist[0], ...w.slice(1).map((path, i) => pzStop(w[i][w[i].length - 1], path))]; PZ.at = 1; PZ.res = null; pzRender(); };
}
// Piece counts and flare status of a state, shown at the top beside the board (below it on a phone) and redrawn after every change (and for a previewed option).
function pzFlare(s, p, view) {
  let mn = 0, mu = 0, on = 0, ou = 0; for (const v of s.b) { if (v > 0) { mn++; if (v > 1) mu++; } else if (v < 0) { on++; if (v < -1) ou++; } }
  const f = p.pos.flare >= 0 ? S.cards.flares[p.pos.flare] : null, played = f && s.flare < 0, up = f && ou - mu >= f.heroic, low = f && on - mn >= f.total, any = !played && (up || low), busy = s.q.length > 0;
  const lead = d => d > 0 ? `opponent +${d}` : d < 0 ? `you +${-d}` : 'level';
  const count = (name, a, b) => `<span>${name} ${pzPiece(1, p)}<b>${a}</b> ${pzPiece(-1, p)}<b>${b}</b> <small>${lead(b - a)}</small></span>`;
  const half = (name, ok, d, need, what, eff) => `<span class="pzhalf ${ok ? 'on' : ''}" title="${esc(eff)}">${name}: ${ok ? '✓ usable' : `${need - d} short`} <small>(${Math.max(0, d)} of ${need} ${what})</small></span>`;
  return `<div class="pzcount">${count('Pieces', mn, on)}${count('Upgraded', mu, ou)}</div>
    <div class="pzflh">${!f ? '<span class="muted">No flare in this puzzle</span>' : `<b>Flare #${p.pos.flare + 1}</b>${played ? '<span class="muted">used this turn</span>' : half('Upper', up, ou - mu, f.heroic, 'upgraded', f.heroic_effect) + half('Lower', low, on - mn, f.total, 'pieces', f.total_effect)}${any && !view ? `<button id="pzFl" ${busy ? 'disabled title="After this effect"' : ''}>Play flare</button>` : ''}`}</div>`;
}
// The card or flare whose effect is resolving, and its text.
function pzSource() { for (let i = PZ.hist.length - 1; i > 0; i--) { const h = PZ.hist[i]; if (h.head) { const m = /^(?:Summon (.+?) on [A-I]\d|Thaw (.+?)'s|Play (Flare #\d+)|Play (.+?)'s warp)/.exec(h.lines[0]); if (m) return m[1] || m[2] || m[3] || m[4]; } } return ''; }
function pzEffect(name) { const c = allCards().find(x => x.name === name), f = /^Flare #(\d+)/.exec(name), t = c ? c.effect : f ? [S.cards.flares[f[1] - 1].heroic_effect, S.cards.flares[f[1] - 1].total_effect].join(' / ') : ''; return t ? `<p class="small muted">${esc(t)}</p>` : ''; }
// A follow-up step in words, for options that only differ in what comes next ("1 combat move or 2 standard moves").
function pzNext(t) { const w = t.q[t.q.length - 1]; return w && w.k === 'G' ? PZE.cap(PZE.moveText(w.m, w.n)) : ''; }
// The next puzzle in playing order, and the row of numbers above the board to move within a batch.
const pzNextUp = p => PZ_LIST[PZ_LIST.indexOf(p) + 1];
function pzNav(p) {
  const g = pzGroups(PZ_LIST).find(x => x.list.includes(p)), done = pzSolved(), i = PZ_LIST.indexOf(p), arrow = (q, t, l) => q ? `<a href="#/puzzles/${q.id}" aria-label="${l}: ${esc(pzName(q))}" title="${esc(pzName(q))}">${t}</a>` : '';
  return `<nav class="pznav" aria-label="${esc(g.name)}">${arrow(PZ_LIST[i - 1], '←', 'Previous')}${g.list.map(x => `<a href="#/puzzles/${x.id}" class="${done.includes(x.id) ? 'done' : ''}" ${x === p ? 'aria-current="page"' : ''} title="${esc(pzName(x))}${done.includes(x.id) ? ', solved' : ''}">${p.batch ? x.id.split('-')[1] : x.id}</a>`).join('')}${arrow(PZ_LIST[i + 1], '→', 'Next')}</nav>`;
}
function pzResText(r, p) {
  const e = { ...r.end, gain: r.gain }, tie = e.me === e.op; let sc = p.goals.includes('win') ? `You end on ${e.me} point${e.me === 1 ? '' : 's'}${e.claim ? ` (claiming ${e.task})` : ''}, the opponent on ${e.op}${tie ? `; upgraded pieces ${e.counts.mu} to ${e.counts.ou}, pieces ${e.counts.mn} to ${e.counts.on}` : ''}. ` : '';
  if (p.goals.some(g => g.points)) sc += `You gained ${e.gain} point${e.gain === 1 ? '' : 's'}${e.claim ? ` (claiming ${e.task})` : ''}. `;
  const src = p.source ? `<a href="#/replay/${p.source.n}/${p.source.turn}">${p.source.changed ? 'Based on' : 'This was'} game ${p.source.n}, turn ${p.source.turn}.</a>${p.source.undos ? ` It took ${p.source.by} ${p.source.undos} undos in the real game.` : ''}` : '';
  return esc(sc) + (r.ok ? src : 'Undo or reset, and try something else.');
}
if (typeof module !== 'undefined' && module.exports) module.exports = PZE;
