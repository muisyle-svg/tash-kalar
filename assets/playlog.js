/* Recorded playtest games: from the record of a game on the Mekari page (assets/mekari.js) to the same steps the Replay page draws for a
   real game (buildReplay in replay.js), so both pages show one kind of log. Loaded together with mekari.js, also used by tools in Node.
   A record: { v, id, at, opp, who, first, by, pat (formations used), st: [state before each turn, … state now], tn: [turns], over, win, sc }. */
'use strict';
const PLG = (() => {
  const RK = ['common', 'heroic', 'legendary'], K = i => `${i % 9 + 1},${Math.floor(i / 9) + 1}`, nm = i => 'ABCDEFGHI'[i % 9] + (9 - Math.floor(i / 9));
  const enc = b => Array.from(b, v => v + 3).join(''), dec = s => Array.from(s, c => +c - 3), and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];

  // The hidden piles in order, one letter per card (its place in the list of all such cards), so a recorded position can be played on (MKG.restore).
  const code = (l, all) => l.map(c => all.indexOf(c).toString(36)).join(''), uncode = (s, all) => Array.from(s, c => all[parseInt(c, 36)]);
  // One state of the game: g as in mekari.js, + = Mekari on the board. L: the lists for the hidden piles (MKG.lists).
  const state = (g, L) => ({ ...(L ? { tm: g.toMove, rs: g.rs, dk: [...g.pl.map(q => code(q.deck, L.deck(q.school))), code(g.legDeck, L.leg), code(g.flareDeck, L.fl), code(g.flareUsed, L.fl), code(g.tasks, L.task), code(g.legSeen, L.leg), ...g.pl.map(q => code(q.seen, L.deck(q.school)))], di: g.pl.map(q => q.disc) } : {}),
     b: enc(g.board), o: g.offer, n: g.next, tr: g.trig, ph: g.phase, ex: g.extra ? 1 : 0, pl: g.pl.map(q => ({ h: q.hand, l: q.legends, f: q.flare, pe: q.pend, fr: q.frozen, mo: q.mot || 0, pi: q.pile, gw: q.gw, fab: q.fab || 0, su: q.sup, pt: q.pts, d: q.deck.length, le: q.less })) });
  /* What happened between the solver's states of one turn (path[0] = its start), seen by the player who moves (+ = their pieces): l = what started it,
     o = changes on the board, s = other changes in words, then every value that is new. rt marks the cards put back after a discard. */
  function record(path, sideText) {
    let a = path[0]; const out = [];
    for (const t of path.slice(1)) {
      const x = {}; if (!t.rt) { if (t.lab) x.l = t.lab; if (t.ops && t.ops.length) x.o = t.ops; const s = sideText(a, t); if (s.length) x.s = s; }
      if (enc(a.b) !== enc(t.b)) x.b = enc(t.b);
      for (const k of ['act', 'hand', 'pend', 'frozen', 'flare', 'gw', 'ogw', 'fab', 'mot', 'sup']) if (JSON.stringify(a[k] ?? null) !== JSON.stringify(t[k] ?? null)) x[k] = t[k] ?? null;
      if (Object.keys(x).length) out.push(x); a = t;
    }
    return out;
  }
  // g with its log and the state before every turn (snaps, the last one = now) -> a record.
  function pack(g, snaps, o) {
    return { v: 1, id: g.id, at: g.at || g.id, opp: g.pl[1].school, who: o.who, first: g.first, by: o.by || '', pat: g.pat || {}, over: !!g.over, win: g.over ? o.win : null, sc: o.sc, st: snaps.slice(0, g.log.length + 1).map(s => state(s, o.lists)), ...(g.from ? { from: g.from } : {}),
      tn: g.log.map(l => ({ p: l.p, x: l.rec || l.steps.map(s => ({ ...(s.lab ? { l: s.lab } : {}), w: s.lines.slice(s.lab ? 1 : 0), b: enc(s.b.map(v => l.p ? -v : v)) })), claim: l.claim, ret: l.ret, kis: l.kis || null, at: l.at || 0, xt: l.xt || 0, tr: l.trig ? 1 : 0 })) };
  }

  /* One turn played over its starting state: a list of { items, ev, marks, ...state } per recorded change. names: how the two sides are called.
     An item: { p, text, how, hid (the text when the cards named in it are secret) }. */
  function turn(st, t, names, C) {
    const p = t.p, me = names[p], op = names[1 - p], sg = p ? -1 : 1, B = new Map((st.map || dec(st.b).map((v, i) => [K(i), v ? { p: names[v > 0 ? 0 : 1], rank: Math.abs(v) - 1 } : null]).filter(x => x[1]))), out = [];
    const own = v => v * sg > 0 ? names[0] : names[1], whose = (q, self = 'their') => q === me ? self : q + "'s", piece = q => q.being ? `${q.being} (${RK[q.rank]})` : `${RK[q.rank]} piece`;
    const q0 = st.pl[p], cur = { act: null, hand: [...q0.h, ...q0.l], pend: q0.pe, frozen: q0.fr, flare: q0.f, gw: q0.gw, ogw: st.pl[1 - p].gw, fab: q0.fab, mot: q0.mo, sup: [...q0.su, ...st.pl[1 - p].su] };
    const back = new Set((t.ret || []).map(c => c === 'their flare' ? 'their flare' : c)); let how = q0.fab ? 'Fabricator' : '', disc = null, bomb = -1;
    for (const x of t.x) {
      const items = [], ev = [], marks = [], say = (text, h = how, hid) => items.push({ p: me, text: `${me} ${text}`, how: h, ...(hid ? { hid: `${me} ${hid}` } : {}) });
      const kill = i => { const v = B.get(K(i)); return v ? ` and destroyed ${whose(v.p, 'their own')} ${piece(v)}` : ''; };
      let ops = x.o || [];
      // The Bomb goes off when the next action starts: what it destroyed comes before that action.
      if (x.l && bomb >= 0) {
        if (ops[0] && ops[0][0] === 'kill' && ops[0][1] === bomb) {
          let n = 0; for (; n < ops.length && ops[n][0] === 'kill'; n++) { const j = ops[n][1], v = B.get(K(j)); if (j !== bomb && !(v && !v.rank && Math.max(Math.abs(j % 9 - bomb % 9), Math.abs(Math.floor(j / 9) - Math.floor(bomb / 9))) === 1)) break; if (v) { say(`destroyed ${whose(v.p, 'their own')} ${piece(v)} on ${nm(j)}`, "Bomb's effect"); marks.push(['kill', K(j)]); B.delete(K(j)); } }
          ops = ops.slice(n);
        }
        bomb = -1;
      }
      if (x.l) {
        const [k, a, i, z] = x.l; how = '';
        if (k === 'summon') {
          const leg = C.leg.has(a); let tx = `summoned ${cur.pend === a ? 'their pending being ' : leg ? 'the legend ' : ''}${a} on ${nm(i)}${kill(i)}`;
          if (z != null) { tx += `, using their piece from ${nm(z)}`; B.delete(K(z)); }
          say(tx, ''); ev.push({ k: leg ? 'legend' : 'summon', p: me, name: a }); marks.push(['summon', K(i), a]); B.set(K(i), { p: me, rank: leg ? 2 : (C.level[a] || 1) - 1, being: a }); how = `${a}'s effect`; if (a === 'Bomb') bomb = i;
          const own = ops.findIndex(o => o[0] === 'kill' && o[1] === i); if (own === 0) ops = ops.slice(1); // the piece it was summoned on, named above
        } else if (k === 'place') { say(`placed a common piece on ${nm(a)}`, 'placement action'); marks.push(['place', K(a)]); B.set(K(a), { p: me, rank: 0 }); ops = ops.filter((o, n) => !(n === ops.length - 1 && o[0] === 'place')); }
        else if (k === 'flare') { const f = C.flares[a], h = [i && 'upper', z && 'lower'].filter(Boolean); say(`played Flare #${a + 1} (${h.length > 1 ? 'both effects' : h[0] + ' effect'}): ${[i && f.heroic_effect, z && f.total_effect].filter(Boolean).join(' ')}`, ''); ev.push({ k: 'flare', p: me, card: `Flare #${a + 1}`, name: `Flare #${a + 1} (${h.length > 1 ? 'both halves' : h[0] + ' half'})` }); how = `Flare #${a + 1}`; }
        else if (k === 'thaw') { say(`thawed ${a}'s frozen effect${C.part(a, /❄ Frozen: (.*)/)}`, ''); how = `${a}'s frozen effect`; }
        else if (k === 'warp') { say(`played ${a}'s warp effect${C.part(a, /🌀 Warp: (.*?)(?: — |$)/u)}`, ''); how = `${a}'s warp`; }
        else if (k === 'discard') { say(`discarded ${a}`, 'discard action'); disc = items[items.length - 1]; }
      }
      for (let n = 0; n < ops.length; n++) {
        const [k, i, j] = ops[n], at = K(i), v = B.get(at);
        if (k === 'move') { // several moves of one piece in a row are one line
          let to = i, dead = ''; const from = i, who = v;
          for (let m = n; ;) { const z = ops[m][2]; dead += kill(z); marks.push(['move', K(to), K(z)]); if (who) B.set(K(z), who); B.delete(K(to)); to = z; n = m; const nx = ops[m + 1]; if (nx && nx[0] === 'move' && nx[1] === z) m++; else break; }
          if (who) say(`moved ${whose(who.p)} ${piece(who)} from ${nm(from)} to ${nm(to)}${dead}`);
        } else if (k === 'kill' && v) { say(`destroyed ${whose(v.p, 'their own')} ${piece(v)} on ${nm(i)}`); marks.push(['kill', at]); B.delete(at); }
        else if (k === 'extra') { say(j === 'Fabricator' ? `created a heroic piece on ${nm(i)}${kill(i)}` : `placed the second piece of ${j} on ${nm(i)}${kill(i)}`, j === 'Fabricator' ? j : how); marks.push(['place', at]); B.set(at, { p: me, rank: 1, ...(j === 'Fabricator' ? {} : { being: j }) }); }
        else if (k === 'place') { const o = j > 0 ? me : op, r = Math.abs(j) - 1; say(`placed ${o === me ? 'a' : o + "'s"} ${RK[r]} piece on ${nm(i)}`); marks.push(['place', at]); B.set(at, { p: o, rank: r }); }
        else if ((k === 'up' || k === 'down') && v) { const r = v.rank + (k === 'up' ? 1 : -1); say(`${k}graded ${whose(v.p)} ${piece(v)} on ${nm(i)} to ${RK[r]}`); marks.push([k, at]); B.set(at, { ...v, rank: r }); }
        else if (k === 'conv' && v) { const o = j > 0 ? me : op, r = Math.abs(j) - 1; say(`converted ${whose(v.p)} ${piece(v)} on ${nm(i)} into ${o === me ? 'their own' : o + "'s"} ${RK[r]} piece`); marks.push(['convert', at]); B.set(at, { p: o, rank: r }); }
        else if (k === 'take' && v) { say(`took ${whose(v.p)} ${piece(v)} on ${nm(i)} off the board`); marks.push(['kill', at]); B.delete(at); }
        else if (k === 'swap' && v) { const w = B.get(K(j)); if (w) say(`swapped ${whose(v.p)} ${piece(v)} on ${nm(i)} with ${whose(w.p)} ${piece(w)} on ${nm(j)}`); marks.push(['move', at, K(j)]); B.set(K(j), v); if (w) B.set(at, w); else B.delete(at); }
      }
      for (const w of x.s || []) {
        let m;
        if (/^gain (an action|\d+ actions)/.test(w)) for (let n = +(/\d+/.exec(w) || [1])[0]; n > 0; n--) say('gained an action');
        else if (w === 'spend an action') say('lost an action');
        else if (/^the opponent has 1 less action/.test(w)) say(`took an action from ${op}`);
        else if ((m = /^the piece on (\w+) becomes the Gateway/.exec(w))) items.push({ p: null, text: `The piece at ${m[1]} became the Gateway`, how: '' });
        else if ((m = /^return (.+) to your hand/.exec(w))) say(`returned ${m[1]} to their hand`);
        else if ((m = /^(discard|keep|put|draw) (.*)/.exec(w))) say(`${{ discard: 'discarded', keep: 'kept', put: 'put', draw: 'will draw' }[m[1]]} ${m[2].replace(/\byour\b/g, 'their')}`);
        else if ((m = /^your next summon (?:may use|uses) (.*)/.exec(w))) say(`will use ${m[1].replace(/one enemy piece as yours/, 'one enemy piece as their own').replace(/instead of yours/, 'instead of their own')} for their next summon`);
        else say(w.replace(/^each piece you destroy/, 'makes each piece they destroy').replace(/ counts one more time/, ' count one more time'));
      }
      for (const w of x.w || []) items.push({ p: me, text: `${me}: ${w}`, how }); // a turn saved before every change was recorded
      if (x.b) dec(x.b).forEach((v, i) => { const c = B.get(K(i)); if (!v) { if (c) { B.delete(K(i)); turn.off++; if (turn.dbg) turn.dbg(x, items, i, c, 0); } } else { const q = v > 0 ? me : op, r = Math.abs(v) - 1; if (!c || c.p !== q || c.rank !== r) { B.set(K(i), { p: q, rank: r }); turn.off++; if (turn.dbg) turn.dbg(x, items, i, c, v); } } });
      for (const k in cur) if (k in x) cur[k] = x[k];
      if (x.l && x.l[0] === 'summon' && x.l[1] === 'Hell Hound') { const h = t.end && t.end.pl[p]; if (h && !h.pi.includes('Hell Hound')) ev.push({ k: 'back', p: me, name: 'Hell Hound' }); }
      const pos = { board: new Map(B), cur: { ...cur } }, last = out[out.length - 1];
      if (items.length) out.push({ items, ev, marks, ...pos }); else if (last) Object.assign(last, pos); else out.push({ items, ev, marks, ...pos });
    }
    if (disc && back.size) { const l = [...back].map(c => c === 'their flare' ? `Flare #${q0.f + 1}` : c); disc.hid = `${disc.text} and put ${l.length} card${l.length === 1 ? '' : 's'} back at the bottom of their deck${l.length === 1 ? '' : 's'}`; disc.text += ` and put ${and(l)} back at the bottom of their deck${l.length === 1 ? '' : 's'}`; }
    return out;
  }

  // The lookups turn() needs, from the card data (with the Mekari deck).
  const index = cards => ({ leg: new Set(cards.legends.map(c => c.name)), level: Object.fromEntries(cards.decks.flatMap(d => d.cards.map(c => [c.name, c.level]))), flares: cards.flares, part: (n, re) => { const c = cards.decks.flatMap(d => d.cards).find(x => x.name === n), m = re.exec(c && c.effect || ''); return m ? ': ' + m[1] : ''; }, val: Object.fromEntries(cards.tasks.map(t => [t.name, t.value])) });
  const drew = (l, C) => and(l.map(c => C.leg.has(c) ? 'the legend ' + c : c));

  // A record -> the steps of buildReplay(): set-up, then every change of every turn.
  function steps(R, names, cards) {
    const C = index(cards), out = [], school = { [names[0]]: 'Mekari', [names[1]]: R.opp === 'Imperial' ? 'Northern' : R.opp }, by = f => ({ [names[0]]: f(0), [names[1]]: f(1) }), own = [0, 0]; let move = 0, map = null;
    const handOf = q => [...q.h, ...q.l, ...(q.f >= 0 ? [`Flare #${q.f + 1}`] : [])];
    const snap = (st, board, o, mid) => { // mid: { p, cur } = the mover's cards and supplies during the turn
      const P = i => { const q = st.pl[i]; if (!mid) return q; const c = mid.cur; if (i !== mid.p) return { ...q, gw: c.ogw, su: c.sup.slice(2) };
        const keep = [...c.hand, c.pend, c.frozen, ...(mid.ret || [])], gone = [...q.h, q.pe, q.fr].filter(n => n && !keep.includes(n) && n !== 'Fabricator'); return { ...q, h: c.hand.filter(n => !C.leg.has(n)), l: c.hand.filter(n => C.leg.has(n)), f: c.flare, pe: c.pend, fr: c.frozen, mo: c.mot, gw: c.gw, fab: c.fab, su: c.sup.slice(0, 2), pi: [...q.pi, ...gone.filter(n => !q.pi.includes(n))] }; };
      const pl = [P(0), P(1)], cnt = [[0, 0], [0, 0]]; for (const v of board.values()) cnt[v.p === names[0] ? 0 : 1][v.rank === 2 ? 1 : 0]++;
      const stasis = {}; pl.forEach((q, i) => { if (q.mo) stasis[names[i]] = { p: names[q.mo > 0 ? i : 1 - i], rank: Math.abs(q.mo) - 1 }; });
      const held = (i, k) => Object.values(stasis).filter(x => x.p === names[i] && (x.rank === 2 ? 1 : 0) === k).length, gw = pl.find(q => q.gw >= 0);
      return { move: ++move, lines: [], marks: [], ev: [], desc: [], ...o, board: new Map(board), hand: by(i => handOf(pl[i])), deckLeft: by(i => pl[i].d), pending: by(i => pl[i].pe || null), frozen: by(i => pl[i].fr ? [pl[i].fr] : []), discPile: by(i => pl[i].pi.slice()), stasis,
        supply: by(i => pl[i].su.slice()), removed: by(i => [0, 1].map(k => Math.max(0, [17, 3][k] - pl[i].su[k] - cnt[i][k] - held(i, k)))), score: by(i => pl[i].pt + cnt[i][1] - (pl[i].pe ? 2 : 0)), tasks: (o.tasks || st.o).slice(), nextTask: 'nextTask' in o ? o.nextTask : st.n, gateway: gw ? K(gw.gw) : null, fab: by(i => pl[i].fab || 0) };
    };
    const S0 = R.st[0]; map = new Map();
    out.push(snap(S0, map, { turn: 0, p: null, own: 0, desc: [...[0, 1].map(i => ({ p: names[i], text: `${names[i]} drew their starting hand: ${drew(handOf(S0.pl[i]), C)}`, hid: `${names[i]} drew their starting hand`, how: '' })), { p: null, text: `${names[R.first]} goes first`, how: '' }] }));
    R.tn.forEach((t, n) => {
      const st = R.st[n], end = R.st[n + 1], me = names[t.p], no = n + 1, ret = (t.ret || []).filter(c => c !== 'their flare'); own[t.p]++;
      const list = turn({ ...st, map: [...map] }, { ...t, end }, names, C), base = { turn: no, p: me, own: own[t.p] };
      for (const x of list) out.push(snap(st, x.board, { ...base, desc: x.items, ev: x.ev, marks: x.marks }, { p: t.p, cur: x.cur, ret }));
      const lx = list[list.length - 1]; map = lx ? lx.board : map;
      if (t.claim) { const v = C.val[t.claim]; out.push({ ...base, desc: [{ p: me, text: `${me} claimed the task ${t.claim} (${v} point${v === 1 ? '' : 's'})`, how: '' }], ev: [{ k: 'task', p: me, name: `${t.claim} (${v} pt${v === 1 ? '' : 's'})`, card: t.claim }] }); }
      // The end of the turn belongs to its last step, as in a real game: cards drawn, notices, and the state the next turn starts from.
      const a = end.pl[t.p], c = lx ? lx.cur : { hand: [...st.pl[t.p].h, ...st.pl[t.p].l], flare: st.pl[t.p].f }, fl = (t.ret || []).includes('their flare') ? -1 : c.flare;
      const got = [...a.h, ...a.l].filter(x => !c.hand.includes(x) || ret.includes(x)), nf = a.f >= 0 && a.f !== fl ? [`Flare #${a.f + 1}`] : [], all = [...got, ...nf], d = [{ p: me, text: `${me} ended their turn`, how: '' }];
      if (t.kis) d.push({ p: me, text: `${me} put ${t.kis} on top of their deck`, how: "Kiskin Spirit's effect" });
      if (all.length) d.push({ p: me, text: `${me} drew ${drew(all, C)}`, hid: `${me} drew ${all.length} card${all.length === 1 ? '' : 's'}`, how: '' });
      if (t.tr) d.push({ p: null, text: `The end of the game has been triggered. ${me} will play the last turn.`, how: '' });
      if (t.xt && !(R.over && n === R.tn.length - 1)) d.push({ p: me, text: `${me} takes an extra turn !`, how: '' });
      if (R.over && n === R.tn.length - 1) d.push({ p: null, text: 'End of game', how: '' });
      const mine = out[out.length - 1], o = mine.turn === no ? out.pop() : { ...base, desc: [], ev: [], marks: [] };
      out.push(snap(end, map, { turn: no, p: me, own: base.own, desc: [...o.desc, ...d], ev: o.ev || [], marks: o.marks || [] }));
    });
    out.school = school; out.tally = {}; out.descByMove = new Map(out.map(s => [s.move, { time: null, items: s.desc }]));
    // The log's first column shows the time each turn ended.
    const time = at => { const d = new Date(at), z = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
    out.log = { lines: out.map(s => [s.move, time(s.turn && R.tn[s.turn - 1].at || R.at), s.p, 'play', '', 0, '']) };
    return out;
  }
  return { uncode, state, record, pack, turn, steps, index, enc, dec };
})();
PLG.turn.off = 0;
if (typeof module !== 'undefined') module.exports = PLG;
