/* Full game analysis (Replay page tab): every real turn of a game rated against the best move the engine finds for it.
   gaTurns() rebuilds the turns, gaRun() searches them in Web Workers (solver.js) and keeps one small entry per turn;
   gaReport() turns the entries into the numbers and gaStory() into the text, so both can change without searching again.
   Finished analyses are saved to data/analysis/<table>.json. docs/analysis.md explains the choices. */

// Bump when the engine's ratings or search change (solver.js, bmInfo, bmActual): saved analyses with another value are marked as older.
const GA_ENGINE = '2026-12-22b';
// What an older engine rated the same way as this one, so redoing an analysis only searches the rest.
// 2026-12-21 -> 22: only the turns after the end was triggered changed, and turns with Time Elemental's extra turn.
// deck = the mover's deck at the start of the turn: with 1-4 cards left, plans that use more cards than it holds were rated too high until 2026-12-22b.
const gaDeckOk = deck => !(deck >= 1 && deck <= 4);
const GA_SAME = { '2026-12-21': (e, g, deck) => !e.extra && !e.err && gaDeckOk(deck) && (g.trigger_turn == null || e.t <= g.trigger_turn), '2026-12-22': (e, g, deck) => !e.extra && !e.err && gaDeckOk(deck) };
// First every turn with a Quick search, then the turns it could not search completely again with a Normal one.
// More time than the panel's settings, because several searches share the processor.
const GA_PASS = [{ limit: 500000, ms: 30000 }, { limit: 2000000, ms: 100000 }];
const GA_KEY = 'tk-ga:';
const gaPath = g => `data/analysis/${g.table}.json`;

/* ---------- the turns ---------- */
// A board as 81 characters: '.' empty, a/b/c the mover's common/heroic/legendary piece, A/B/C the opponent's.
const gaEnc = arr => arr.map(v => v ? (v > 0 ? 'abc' : 'ABC')[Math.abs(v) - 1] : '.').join('');
const gaDec = s => [...s].map(c => c === '.' ? 0 : 'abc'.includes(c) ? 'abc'.indexOf(c) + 1 : -('ABC'.indexOf(c) + 1));
// One item per turn. Time Elemental's extra turn belongs to the turn that summoned it (it is searched and rated with it), and a
// turn that was never finished (the player conceded) has no move to rate: only what was still possible is looked at (conc).
function gaTurns(g, steps) {
  const out = [], turns = [...new Set(steps.filter(x => x.p).map(x => x.turn))];
  let prev = null;
  for (const t of turns) {
    const i = steps.findIndex(x => x.turn === t && x.p), p = steps[i].p; if (i < 1) continue;
    if (prev && prev.p === p) { prev.extra = true; continue; }
    const mine = steps.filter(x => x.turn === t), last = t === turns[turns.length - 1];
    if (last && g.ended_by === 'concession' && !mine.some(x => (x.desc || []).some(d => / ended their turn$/i.test(d.text || '')))) { if (p === g.winner) continue; out.push({ t, p, i, extra: false, conc: true }); continue; }
    out.push(prev = { t, p, i, extra: false });
  }
  return out;
}
// Everything the worker needs for one turn, the same as the Best move panel (what the player could know at the table).
function gaSetup(g, steps, x) {
  const ck = Object.assign(ckDefault(), ckFromGame(g, steps, x.t)), pos = ckPos(ck), info = bmInfo(g, steps, x.i, false);
  let act = null, err = null; if (!x.conc) try { act = bmActual(g, steps, x.i, pos, null); } catch (e) { err = String(e && e.message || e); }
  return { ck, pos, info, act, err, played: act && { pos: act.pos, claim: act.claim, disc: act.disc, ret: act.ret } };
}
// The part of a search result that is kept (a full result is ~50k characters, this is ~1k).
function gaEntry(x, s, r, pass) {
  const b = r.best, a = r.actual, noE = v => String(v || '').replace(/\|E[01]$/, ''), r3 = v => Math.round(v * 1000) / 1000, r2 = v => Math.round(v * 100) / 100;
  const lastB = tr => tr && tr.steps && tr.steps.length ? tr.steps[tr.steps.length - 1].b : null, sb = (b.f.te && lastB(b.f.te.trace)) || lastB(b.trace);
  const top = l => (l || []).slice().sort((u, v) => v.p * v.v - u.p * u.v)[0], tk = f => { const t = top(f.oppTasks); return t && t.p >= .05 ? [t.t, r2(t.p)] : null; };
  const thr = f => f.thr && f.thr.worst ? [f.thr.worst.n, r2(f.thr.worst.ph), f.thr.worst.kill, f.thr.worst.kl] : null;
  const side = (P, f) => ({ P: r3(P), me: f.me, op: f.op, claim: f.claim || null, trig: !!f.trig, task: tk(f), leg: r2(f.pLeg || 0), thr: thr(f), ...(f.reply ? { rp: [f.reply.w, f.reply.n] } : {}), ...(s.pos.lastTurn ? { cnt: ['mu', 'ou', 'mn', 'on'].map(k => (f.te ? f.te.f : f).counts[k]) } : {}) });
  bmW = r.W || {};
  const sums = labs => labs.filter(l => l[0] === 'summon').map(l => l[1]);
  const e = { t: x.t, p: x.p, ...(x.extra ? { extra: 1 } : {}), pass, full: !!r.complete, nodes: r.nodes, lastTurn: !!s.pos.lastTurn, from: [s.pos.myPoints, s.pos.oppPoints],
    best: { ...side(b.P, b.f), text: bmPlanText(b, false), summ: [...sums(b.labs), ...(b.f.te ? sums(b.f.te.labs) : [])], b: sb ? gaEnc([...sb]) : null } };
  if (r.final) e.fin = r.final.last ? (r.final.win ? 'win' : r.final.noWin ? 'none' : 'unsure') : 'reply';
  if (x.conc) { e.conc = 1; return e; }
  if (!a) { e.err = s.err || r.actualError || 'not rated'; return e; }
  const plans = r.planList || [], rank = plans.findIndex(([sig]) => noE(sig) === noE(s.act.sig));
  const A = bmFactors(b.f), B = bmFactors(a.f);
  e.real = { ...side(a.P, a.f), summ: s.act.summ, tasks: s.act.tasks, flare: !!s.act.flare, text: bmPlayedText(s.act).replace(/<[^>]+>/g, ''), b: gaEnc(bmArr(s.act.pos.board)) };
  e.same = !s.act.extra && rank === 0; e.rank = rank + 1; e.plans = plans.length;
  e.why = A.map(([k, v], i) => [k, r2(v - B[i][1])]).filter(v => Math.abs(v[1]) >= .1).sort((u, v) => Math.abs(v[1]) - Math.abs(u[1])).slice(0, 4);
  return e;
}

/* ---------- the search ---------- */
let gaJob = null; // the analysis under way: { n, table, total, pass, done, of, stop(), onChange }
const gaLocal = g => { const x = store.get(GA_KEY + g.table, null); return x && x.engine === GA_ENGINE ? x : null; };
// Starts or resumes: turns already in this browser's copy are not searched again. Resolves with the analysis (complete or stopped).
async function gaRun(g, { workers } = {}) {
  if (gaJob) return null;
  const steps = await ckSteps(g); if (!steps) throw new Error('This game has no replay data.');
  const items = gaTurns(g, steps), A = gaLocal(g) || { n: g.n, table: g.table, engine: GA_ENGINE, turns: {} };
  if (!Object.keys(A.turns).length) { const old = await gaFetch(g), same = old && GA_SAME[old.engine]; if (same) for (const e of Object.values(old.turns)) { const x = items.find(y => y.t === e.t); if (x && same(e, g, gaSetup(g, steps, x).pos.deck)) A.turns[e.t] = e; } }
  if (gaJob) return null;
  delete A.done;
  const cores = navigator.hardwareConcurrency || 4, n = workers || Math.max(1, Math.min(6, cores > 4 ? cores - 2 : cores - 1));
  const keep = () => { try { localStorage.setItem(GA_KEY + g.table, JSON.stringify(A)); } catch (e) { /* storage full or blocked: only lost if the page closes */ } };
  const ws = [], job = gaJob = { n: g.n, table: g.table, A, total: items.length, pass: 0, done: 0, of: 0, t0: Date.now(), stopped: false, onChange: null };
  const change = kind => { if (job.onChange) job.onChange(kind); };
  let wake = null; job.stop = () => { job.stopped = true; ws.forEach(w => w.terminate()); if (wake) wake(); };
  try {
    for (let pass = 0; pass < GA_PASS.length && !job.stopped; pass++) {
      const todo = items.filter(x => { const e = A.turns[x.t]; return !e || (!e.full && e.pass < pass); });
      Object.assign(job, { pass, done: 0, of: todo.length, t0: Date.now() }); change('pass');
      await new Promise((ok, fail) => {
        wake = ok; let live = 0;
        const next = w => {
          if (job.stopped) return; const x = todo.shift(); if (!x) { if (!live) ok(); return; }
          live++; const s = gaSetup(g, steps, x);
          w.onmessage = m => {
            if (m.data.progress || job.stopped) return; live--;
            if (m.data.error) { if (!A.turns[x.t]) A.turns[x.t] = { t: x.t, p: x.p, pass, err: m.data.error }; else A.turns[x.t].pass = pass; }
            else { const e = gaEntry(x, s, m.data.best, pass), o = A.turns[x.t]; // a wider search never replaces a better line found before
              A.turns[x.t] = o && o.best && o.best.P > e.best.P ? { ...o, pass, full: e.full } : e; }
            job.done++; keep(); change('turn'); next(w);
          };
          w.onerror = e => { job.stopped = true; fail(new Error(e.message || 'The search failed.')); };
          w.postMessage({ cards: S.cards, pos: s.pos, best: s.info, ...GA_PASS[pass], actual: s.played });
        };
        while (ws.length < Math.min(n, todo.length)) ws.push(new Worker('assets/solver.js?v=' + bmVersion()));
        if (!todo.length) ok(); ws.forEach(next);
      });
    }
    if (!job.stopped) { A.done = new Date().toISOString().slice(0, 10); keep(); }
    return A;
  } finally { ws.forEach(w => w.terminate()); gaJob = null; change('end'); }
}

/* ---------- the numbers ---------- */
// How much win chance a move gave up against the best one found. Under 4 points is within what the ratings can tell apart.
const GA_MARKS = [[.15, 'big', 'Big mistake'], [.08, 'medium', 'Mistake'], [.04, 'small', 'Small mistake']];
const gaMark = loss => GA_MARKS.find(m => loss >= m[0] - 1e-9) || null;
// 100 for the best move, about 83 for 4 points given up, 50 for 15, 15 for 40 (the curve chess sites use for move accuracy).
const gaAcc = loss => Math.max(0, Math.min(100, 103.17 * Math.exp(-4.354 * loss) - 3.17));
// Each rated turn from its mover's side: `before` = what the last rating (after the opponent's turn) left them, best = after the best
// move found, real = after the move played. best - before is what their cards and the board offered beyond that; best - real is what
// their choice gave up. Added up over the game the two explain the whole way from 50% to the result.
function gaReport(A, g) {
  const T = Object.values(A.turns).sort((a, b) => a.t - b.t), P = {}; for (const p of PEOPLE) P[p] = { acc: [], marks: { big: 0, medium: 0, small: 0 }, lost: 0, cards: 0, n: 0, over: 0, worst: null, peak: null };
  let chance = .5; const rows = []; // chance: Alex's
  let conc = null;
  for (const e of T) {
    if (e.conc) { conc = e; continue; }
    if (!e.real || !e.best) { rows.push({ e, p: e.p, t: e.t, bad: true, alex: chance }); continue; }
    const q = P[e.p], before = e.p === 'Alex' ? chance : 1 - chance, real = e.real.P, best = Math.max(e.best.P, real), loss = best - real, mark = gaMark(loss);
    const r = { e, p: e.p, t: e.t, before, best, real, loss, cards: best - before, swing: real - before, mark, over: real - e.best.P >= .04 };
    q.n++; q.acc.push(gaAcc(loss)); q.lost += loss; q.cards += r.cards; if (mark) q.marks[mark[1]]++; if (r.over) q.over++;
    if (!q.worst || loss > q.worst.loss) q.worst = r; if (!q.peak || best > q.peak.best) q.peak = r;
    chance = e.p === 'Alex' ? real : 1 - real; r.alex = chance; r.alexBest = e.p === 'Alex' ? best : 1 - best; rows.push(r);
  }
  for (const p of PEOPLE) P[p].accuracy = P[p].n ? Math.round(P[p].acc.reduce((a, b) => a + b, 0) / P[p].n) : null;
  const w = PEOPLE.includes(g.winner) ? g.winner : null, end = w === 'Alex' ? 1 : w === 'Furf' ? 0 : .5;
  return { rows, P, conc, winner: w, loser: w && other(w), last: chance, end, rest: end - chance };
}

/* ---------- the story ---------- */
const gaPc = v => `${Math.round(v * 100)}%`, gaPt = v => Math.round(Math.abs(v) * 100);
const gaDid = r => r.e.real.text.replace(/summoned nothing(, )?/, '').replace(/,? ?claimed no task/, '').replace(/^ /, '').replace(/, $/, '') || 'did nothing';
const gaCould = r => { const s = r.e.best.text.replace(/; claim nothing/, '').replace(/; claim/, ', and claim').replace(/(\d pts?\)); this triggers/, '$1; this triggers'); return s.charAt(0).toLowerCase() + s.slice(1); };
// What was wrong with a move, in words, from the parts of the rating that differ most.
function gaWhy(r) {
  const { best: b, real: a, why } = r.e, o = other(r.p), out = [], W = Object.fromEntries(why || []), pts = n => `${n} point${n === 1 ? '' : 's'}`;
  if (r.e.lastTurn) return [`this was the last turn, and the other line wins the game`];
  if (b.rp && a.rp) return a.rp[0] > b.rp[0] ? [`it let ${o} win with ${a.rp[0]} of the ${a.rp[1]} hands tried, instead of ${b.rp[0]}`] : [];
  if (b.me - b.op > a.me - a.op) out.push(b.claim && b.claim !== a.claim ? `it left ${b.claim} unclaimed (score ${b.me}–${b.op} instead of ${a.me}–${a.op})` : `the score could have been ${b.me}–${b.op} instead of ${a.me}–${a.op}`);
  if (b.trig !== a.trig) out.push(a.trig ? 'it triggered the end of the game too early' : 'it did not trigger the end of the game when that was better');
  if (W.oppTask >= .1 && a.task) out.push(`it left ${o} about a ${gaPc(a.task[1])} chance at ${a.task[0]}`);
  if (W.oppLeg >= .1 && a.leg >= b.leg + .08) out.push(`it gave ${o} about a ${gaPc(a.leg)} chance to summon a legend next turn, instead of ${gaPc(b.leg)}`);
  if (W.threat >= .1 && a.thr) out.push(`it left pieces open to ${a.thr[0]}`);
  if (W.flare >= .2) out.push(`it made ${o}'s flare more useful`);
  if (W.setup >= .2) out.push(`it set ${r.p}'s next turn up less well`);
  if (W.plans >= .2) out.push('it did less for the turn after next');
  if (W.spots >= .2) out.push(`it left ${r.p}'s cards fewer places to be summoned from`);
  if (W.flow >= .2) out.push('it used fewer cards');
  return out.slice(0, 2);
}
const gaList = xs => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
const gaScore = r => { const a = r.e.real, x = r.p === 'Alex' ? [a.me, a.op] : [a.op, a.me]; return `${x[0]}–${x[1]}`; };
// The turns that mattered most: a move that gave up a lot, or a turn after which the chances were very different.
function gaKey(R, n = 6) {
  return R.rows.filter(r => !r.bad && (r.loss >= .08 || Math.abs(r.swing) >= .12)).sort((a, b) => Math.max(b.loss, Math.abs(b.swing)) - Math.max(a.loss, Math.abs(a.swing))).slice(0, n).sort((a, b) => a.t - b.t);
}
// The final turns: when nothing could win any more.
const gaNoWin = r => r.e.fin === 'none' ? `There was no way left to win on this last turn: every way to play it was looked at, tiebreakers included.`
  : r.e.fin === 'unsure' && r.best < .5 ? 'No way to win was found on this last turn.' : r.e.best.rp && r.e.best.rp[0] === r.e.best.rp[1] ? `It was ${r.p}'s last turn, and whatever ${r.p} played, ${other(r.p)} could win with every hand tried.` : '';
function gaKeyText(r) {
  const p = r.p, up = r.swing >= 0, why = gaWhy(r), s = [];
  s.push(`${p} ${gaDid(r)}. ${Math.abs(r.swing) < .03 ? `${p}'s chance stayed at about ${gaPc(r.real)}` : `${p}'s chance went ${up ? 'up' : 'down'} from ${gaPc(r.before)} to ${gaPc(r.real)}`}${r.e.real.me !== r.e.from[0] || r.e.real.op !== r.e.from[1] || r.e.real.claim ? `, with the score at ${gaScore(r)} (Alex–Furf)` : ''}.`);
  if (gaNoWin(r)) s.push(gaNoWin(r));
  if (r.mark) s.push(`The best move found would have made it ${gaPc(r.best)}: ${gaCould(r)}.${why.length ? ` ${gaList(why).replace(/^it /, 'the move played ').replace(/^./, c => c.toUpperCase())}.` : ''}`);
  if (r.cards <= -.08 && !gaNoWin(r)) s.push(`${r.mark ? 'But even' : 'Even'} the best move found was worth ${gaPt(r.cards)} points less than the position had promised, so most of the drop was not a matter of choice.`);
  else if (r.cards >= .12 && !(r.loss >= .08)) s.push(`The cards in hand fitted the position much better than ${other(p)} could have expected.`);
  if (r.e.extra && r.mark) s.push('This covers the extra turn from Time Elemental too, so the comparison is rougher than usual.');
  if (r.over) s.push('This was a better move than the engine found by itself.');
  return s.join(' ');
}
function gaStory(R, g) {
  const { rows, P, winner: w, loser: l } = R, ok = rows.filter(r => !r.bad), first = ok[0], deck = p => (g.decks && g.decks[p]) || '', out = {};
  if (!ok.length || !w) return { intro: '', key: [], end: '', verdict: '', head: '' };
  // The opening: how long neither side was past 60%.
  let k = 0; while (k < ok.length && ok[k].alex > .4 && ok[k].alex < .6) k++;
  const lead = k < ok.length ? (ok[k].alex >= .6 ? 'Alex' : 'Furf') : null;
  out.intro = `${first.p} (${deck(first.p)}) went first against ${other(first.p)} (${deck(other(first.p))}). ` + (!lead ? 'The game stayed close from start to finish: neither player\'s chance passed 60% before the end.'
    : k < 3 ? `${lead} was ahead early, with a ${gaPc(lead === 'Alex' ? ok[k].alex : 1 - ok[k].alex)} chance after turn ${ok[k].t}.` : `The first ${ok[k - 1].t} turns were even. ${lead} was the first to pull ahead, with a ${gaPc(lead === 'Alex' ? ok[k].alex : 1 - ok[k].alex)} chance after turn ${ok[k].t}.`);
  // How often the lead changed hands (past 55%, so wobbles around even don't count).
  let side = 0, turns = 0; for (const r of ok) { const s = r.alex >= .55 ? 1 : r.alex <= .45 ? -1 : 0; if (s && side && s !== side) turns++; if (s) side = s; }
  if (turns) out.intro += ` The favourite changed ${turns === 1 ? 'once' : turns === 2 ? 'twice' : turns + ' times'}.`;
  out.key = gaKey(R);
  const last = ok[ok.length - 1], lw = w === 'Alex' ? last.alex : 1 - last.alex, sc = gaScore(last);
  out.end = g.ended_by === 'concession' ? `${l} conceded after turn ${last.t}, at ${sc} (Alex–Furf). ${w}'s chance was ${gaPc(lw)} by then${lw < .6 && R.conc && R.conc.fin === 'none' ? `, as far as ${w} could know` : ''}.${lw < .6 && !(R.conc && R.conc.fin) ? ` By the engine's rating ${l} still had a real chance.` : ''}`
    : `${g.trigger ? `${g.trigger} triggered the end of the game${g.trigger_turn ? ` on turn ${g.trigger_turn}` : ''}. ` : ''}${w} won${g.scores && g.scores.Alex != null ? ` ${g.scores.Alex}–${g.scores.Furf} (Alex–Furf)` : ''}.`;
  // Conceded: what that turn could still have brought. A tie: what decided it. The loser's own last turn, when nothing could win.
  const C = R.conc, lm = ok.filter(r => r.p === l).pop();
  if (C && C.best) out.end += C.fin === 'none' ? ` It was ${l}'s last turn, and there was no way left to win: every way to play it was looked at, tiebreakers included.${C.best.me === C.best.op && C.best.cnt ? ` The closest ended ${bmTie({ mu: C.best.cnt[0], ou: C.best.cnt[1], mn: C.best.cnt[2], on: C.best.cnt[3] }, l, w)}.` : ''}`
    : C.fin === 'win' ? ` But ${l} could still have won on that last turn: ${gaCould({ e: C })}.` : C.fin === 'unsure' ? ` It was ${l}'s last turn, and no way to win was found.` : C.best.rp && C.best.rp[0] === C.best.rp[1] ? ` It was ${l}'s last turn, and even after the best move found ${w} could win with every hand tried.` : ` The best move found for ${l} would still have given ${gaPc(C.best.P)}.`;
  else if (lm && gaNoWin(lm) && !out.key.includes(lm)) out.end += ` Turn ${lm.t}: ${gaNoWin(lm).replace(/^./, c => c.toLowerCase())}`;
  if (last.e.lastTurn && last.e.real.me === last.e.real.op && last.e.real.cnt) { const c = last.e.real.cnt; out.end += ` The game was ${bmTie({ mu: c[0], ou: c[1], mn: c[2], on: c[3] }, last.p, other(last.p))}.`; }
  // Was it lost by choices or by what the cards offered? Judged on the loser's costliest move while the game was still open, and on
  // their best chance in the game.
  const L = P[l], W = P[w], open = ok.filter(r => r.p === l && r.loss >= .08 && r.best >= .4).sort((a, b) => b.loss - a.loss)[0], x = open || L.worst, bad = L.marks.big + L.marks.medium, net = L.cards - W.cards;
  const peakOpp = Math.max(...ok.filter(r => r.p === w).map(r => 1 - r.real), 0), peak = Math.max(L.peak ? L.peak.best : 0, peakOpp);
  if (open) {
    out.head = `${l} could have won this`;
    out.verdict = `The game was within ${l}'s reach. On turn ${x.t} the best move found would have left ${l} at ${gaPc(x.best)}; the move played left ${gaPc(x.real)}. ${x.best >= .5 && x.real < .5 ? `With it ${l}, not ${w}, would have been the favourite.` : x.best >= .5 ? `${l} would have been a clearer favourite.` : 'It would have kept the game open.'}${peak >= .65 && peak > x.best + .1 ? ` Earlier ${l} had been as high as ${gaPc(peak)}.` : ''}`;
  } else if (!bad) {
    out.head = peak < .55 ? `${l} played well and had little chance` : net <= -.25 ? `${l} played well, but the cards favoured ${w}` : `Decided by the cards more than by mistakes`;
    out.verdict = `${l} made no move that cost 8 points or more, so no single other choice would have turned the game around. ${peak < .55 ? `${l}'s chance was never above ${gaPc(peak)}.` : `${l}'s best moment was a ${gaPc(peak)} chance.`}`;
  } else {
    out.head = peak >= .6 ? `${l} lost a good position before the big mistakes` : `${l} was already behind when the mistakes came`;
    out.verdict = `${l}'s costliest move, on turn ${x.t}, gave up ${gaPt(x.loss)} points, but the best move found would only have made it ${gaPc(x.best)}.`;
  }
  if (Math.abs(net) >= .1) out.verdict += ` Cards and openings favoured ${net > 0 ? l : w} by ${gaPt(net)} points over the game${net > 0 ? `, so ${l} lost it through choices, not draws` : ''}.`;
  if (W.lost >= L.lost + .08) out.verdict += ` ${w} actually gave up more in total (${gaPt(W.lost)} points against ${gaPt(L.lost)}) and still won.`;
  return out;
}

/* ---------- the tab ---------- */
// Alex's win chance after every turn. The dot is coloured by who moved; on a mistake a thin line runs to where the best move would have been.
function gaChart(R, g, narrow) {
  const W = narrow ? 350 : 640, H = narrow ? 230 : 270, left = 40, right = 16, top = 22, bottom = 34, pts = [{ t: 0, alex: .5 }, ...R.rows.filter(r => !r.bad)], lt = pts[pts.length - 1];
  const tail = Math.abs(R.rest) > .001 && R.winner, n = lt.t + (tail ? 1 : 0), X = t => left + (W - left - right) * t / Math.max(1, n), Y = v => top + (H - top - bottom) * (1 - v), f = v => v.toFixed(1);
  const xy = pts.map(p => [X(p.t), Y(p.alex)]); if (tail) xy.push([X(n), Y(R.end)]);
  const line = xy.slice(0, pts.length).map(([x, y], i) => (i ? 'L' : 'M') + f(x) + ' ' + f(y)).join(''), area = `M${f(xy[0][0])} ${f(Y(.5))}` + xy.map(([x, y]) => `L${f(x)} ${f(y)}`).join('') + `L${f(xy[xy.length - 1][0])} ${f(Y(.5))}Z`;
  const step = n > 30 ? (narrow ? 10 : 5) : n > 16 ? 4 : 2, cw = (W - left - right) / Math.max(1, n);
  return `<svg viewBox="0 0 ${W} ${H}" class="viz gachart" role="img" aria-label="Alex's win chance after each turn">
    <defs><clipPath id="gaUp"><rect x="0" y="0" width="${W}" height="${Y(.5)}"/></clipPath><clipPath id="gaDn"><rect x="0" y="${Y(.5)}" width="${W}" height="${H}"/></clipPath></defs>
    ${[0, .25, .5, .75, 1].map(v => `<line x1="${left}" x2="${W - right}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === .5 ? '#9a958b' : '#ece8df'}"/><text x="${left - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="#6b6f76">${v * 100}%</text>`).join('')}
    <path d="${area}" fill="var(--alex)" opacity=".14" clip-path="url(#gaUp)"/><path d="${area}" fill="var(--furf)" opacity=".14" clip-path="url(#gaDn)"/>
    <text x="${left + 6}" y="${top + 14}" font-size="12" fill="#1f2328">Alex ahead</text><text x="${left + 6}" y="${H - bottom - 7}" font-size="12" fill="#1f2328">Furf ahead</text>
    ${Array.from({ length: n }, (_, i) => i + 1).filter(t => t % step === 0 && t <= lt.t).map(t => `<text x="${X(t)}" y="${H - bottom + 15}" text-anchor="middle" font-size="11" fill="#6b6f76">${t}</text>`).join('')}<text x="${(left + W - right) / 2}" y="${H - 3}" text-anchor="middle" font-size="11" fill="#6b6f76">turn</text>
    <line id="gaCur" y1="${top}" y2="${H - bottom}" stroke="#7a4a1c" stroke-dasharray="3 3" hidden/>
    <path d="${line}" fill="none" stroke="#4a4640" stroke-width="2" stroke-linejoin="round"/>${tail ? `<path d="M${f(X(lt.t))} ${f(Y(lt.alex))}L${f(X(n))} ${f(Y(R.end))}" fill="none" stroke="#4a4640" stroke-width="2" stroke-dasharray="4 4"/><circle cx="${f(X(n))}" cy="${f(Y(R.end))}" r="4" fill="var(--${R.winner.toLowerCase()})"/>` : ''}
    ${pts.slice(1).map(r => { const c = `var(--${r.p.toLowerCase()})`, m = r.mark && r.mark[1] !== 'small'; return `${m ? `<line x1="${f(X(r.t))}" x2="${f(X(r.t))}" y1="${f(Y(r.alex))}" y2="${f(Y(r.alexBest))}" stroke="${c}" stroke-width="2" stroke-dasharray="2 3"/><circle cx="${f(X(r.t))}" cy="${f(Y(r.alexBest))}" r="4" fill="#fff" stroke="${c}" stroke-width="2"/>` : ''}<circle cx="${f(X(r.t))}" cy="${f(Y(r.alex))}" r="${m ? 6 : 4}" fill="${c}" stroke="#fff" stroke-width="2"/>`; }).join('')}
    ${pts.slice(1).map(r => `<rect class="gahit" data-t="${r.t}" x="${f(X(r.t) - cw / 2)}" y="${top}" width="${f(cw)}" height="${H - top - bottom}" fill="transparent"/>`).join('')}
  </svg>`;
}
const gaTag = r => r.mark ? `<span class="tag ga-${r.mark[1]}">${r.mark[2]}</span>` : r.over ? '<span class="tag ok">Beat the engine</span>' : '';
// A turn's two end boards side by side, drawn as the replay draws that turn's position.
function gaBoards(g, steps, r) {
  const keep = CK; try { CK = Object.assign(ckDefault(), ckFromGame(g, steps, r.t), { art: artOn() }); const b = r.e.best.b, a = r.e.real.b;
    return `<div class="bmcmp"><div class="bmcmpc sug"><div class="bmcmph"><span class="small muted">Best move found</span><span class="bmcmpp">${gaPc(r.e.best.P)}</span></div><p class="bmcmpt">${esc(r.e.best.text)}.</p>${b ? `<div class="bmcmpb">${bmEndBoard(gaDec(b))}</div>` : ''}</div>
      <div class="bmcmpc act"><div class="bmcmph"><span class="small muted">What ${r.p} played</span><span class="bmcmpp">${gaPc(r.real)}</span></div><p class="bmcmpt">${esc(r.p)} ${esc(r.e.real.text)}.</p><div class="bmcmpb">${bmEndBoard(gaDec(a))}</div></div></div>`;
  } finally { CK = keep; }
}
function gaReportHTML(g, R, st, narrow) {
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const who1 = p => { const q = R.P[p], m = q.marks, w = q.worst; return `<div class="wcard" style="border-top-color:var(--${p.toLowerCase()})"><div class="wt">${who(p)} ${deckTag(g.decks && g.decks[p])}</div>
    <div class="gaacc"><span class="wbig">${q.accuracy ?? '–'}</span><span class="small muted">accuracy out of 100</span></div>
    <p class="small">${m.big + m.medium + m.small ? gaList([m.big && pl(m.big, 'big mistake'), m.medium && pl(m.medium, 'mistake'), m.small && pl(m.small, 'small mistake')].filter(Boolean)) : 'No mistakes'} in ${pl(q.n, 'turn')}.</p>
    <p class="small">${gaPt(q.lost)} points of win chance given up${q.n ? `, ${(100 * q.lost / q.n).toFixed(1)} a turn` : ''}.</p>
    ${w && w.mark ? `<p class="small">Costliest: <button class="ghost cklink" data-gat="${w.t}">turn ${w.t}</button> (−${gaPt(w.loss)}).</p>` : ''}${q.over ? `<p class="small">${pl(q.over, 'move')} better than the engine found.</p>` : ''}</div>`; };
  const [a, f] = PEOPLE.map(p => R.P[p]), sg = v => `${v >= .005 ? '+' : v <= -.005 ? '−' : ''}${gaPt(v)}`;
  // From 50% to the result, in Alex's win chance.
  const bal = [["Alex's choices", -a.lost], ["Furf's choices", f.lost], ['Cards and openings', a.cards - f.cards], ...(Math.abs(R.rest) > .005 ? [[g.ended_by === 'concession' ? 'Conceding' : 'After the last rated turn', R.rest]] : [])], mx = Math.max(.01, ...bal.map(b => Math.abs(b[1])));
  const keyRow = r => `<li><div class="gakh"><button class="ghost cklink" data-gat="${r.t}">Turn ${r.t}</button> <b class="p-${r.p}">${r.p}</b> ${gaTag(r)}</div><p>${esc(gaKeyText(r))}</p>${r.mark ? `<details class="cksolw" data-gab="${r.t}"><summary>Compare the boards</summary><div class="gabd"></div></details>` : ''}</li>`;
  const row = r => r.bad ? `<tr><td class="num">${r.t}</td><td>${who(r.p)}</td><td colspan="4" class="muted">Couldn't be rated.</td></tr>`
    : `<tr data-row="${r.t}"><td class="num"><button class="ghost cklink" data-gat="${r.t}">${r.t}</button></td><td>${who(r.p)}</td><td>${esc(gaDid(r).replace(/^./, c => c.toUpperCase()))}${r.e.same && r.loss >= .04 ? ' <span class="muted">(the right plan, on weaker squares)</span>' : ''}</td><td class="num">${gaPc(r.real)}</td><td class="num">${gaPc(r.best)}</td><td class="num">${r.loss >= .005 ? '−' + gaPt(r.loss) : '0'} ${gaTag(r)}</td></tr>`;
  const part = R.rows.filter(r => !r.bad && !r.e.full).length;
  return `<div class="ga">${st.head ? `<p class="gahead">${esc(st.head)}</p><p>${esc(st.verdict)}</p>` : ''}
    <div class="gawho">${who1('Alex')}${who1('Furf')}</div>
    <h4>Win chance after each turn</h4>${gaChart(R, g, narrow)}<p class="small muted garead" id="gaRead">Point at a turn to read it, click to go to it. A hollow dot shows where the best move would have led.</p>
    <h4>The story of the game</h4><p>${esc(st.intro)}</p>${st.key.length ? `<ol class="gakey">${st.key.map(keyRow).join('')}</ol>` : '<p>No single turn moved the chances by much.</p>'}<p>${esc(st.end)}</p>
    <h4>What decided it</h4><div class="wdiv gabal">${bal.map(([k, d]) => `<div class="wdr"><span class="wl">${k}</span><span class="wneg">${d < 0 ? `<i style="width:${Math.abs(d) / mx * 100}%"></i>` : ''}</span><span class="wpos">${d > 0 ? `<i style="width:${d / mx * 100}%"></i>` : ''}</span><b>${sg(d)}</b></div>`).join('')}</div>
    <p class="small muted">In points of Alex's win chance, from 50% to the result: right is good for Alex, left for Furf. Choices: what each player's moves gave up against the best ones found. Cards and openings: how much better or worse a player's options were than the position promised after the opponent's turn (their hand, their draws, and openings the opponent left).</p>
    <details class="cksolw"><summary>Every turn</summary><div class="tablewrap"><table><thead><tr><th>Turn</th><th>Player</th><th>Played</th><th data-help="Chance">Chance</th><th data-help="Best found">Best found</th><th data-help="Given up">Given up</th></tr></thead><tbody>${R.rows.map(row).join('')}</tbody></table></div></details>
    <details class="bmcav"><summary><b>How to read this</b></summary><ul class="small">
      <li>Each move is judged on what the player could know at the table: their own cards, the board and the cards already seen, never the opponent's hand.</li>
      <li>Win chances are the engine's estimates. Differences under 4 points are too small to mean anything, so they are not called mistakes.</li>
      <li>A better move shows how much the chances would have changed on that turn, not how the rest of the game would have gone.</li>
      <li>A low best chance means the engine found nothing better. It does not prove that a game could not be won.</li>
      ${part ? `<li>${part} turn${part === 1 ? ' had' : 's had'} too many possible moves to look at all of them, so an even better move may exist there.</li>` : ''}</ul></details></div>`;
}

const gaRemote = new Map(); // table -> the saved analysis, or null
async function gaFetch(g) {
  if (!gaRemote.has(g.table)) gaRemote.set(g.table, await fetch(`${gaPath(g)}?t=${Date.now()}`).then(r => r.ok ? r.json() : null).catch(() => null));
  return gaRemote.get(g.table);
}
// The saved analysis, or this browser's own when that is newer or the only finished one.
async function gaPick(g) {
  const r = g.play ? null : await gaFetch(g), l = gaLocal(g);
  if (r && r.done && (!l || !l.done || (r.engine === l.engine && r.done >= l.done))) return { A: r, saved: true, part: l && !l.done ? l : null };
  return { A: l && l.done ? l : null, saved: !!(l && l.done && l.saved), // (saved from here, but not on the site yet)
     part: l && !l.done && Object.keys(l.turns).length ? l : null };
}
// One commit with the analysis; tried again when somebody else saved at the same moment.
async function gaSave(g, A) {
  for (let k = 0; ; k++) try { await commitFiles({ [gaPath(g)]: JSON.stringify(A) }, `Full game analysis: game ${g.n}`); gaRemote.set(g.table, A); return; }
  catch (e) { if (k >= 2 || !/GitHub (409|422)/.test(e.message)) throw e; await new Promise(r => setTimeout(r, 1500)); }
}
let gaMsg = null; // { n, html }: what happened to the last run or save
async function gaStart(g, fresh) {
  if (fresh) try { localStorage.removeItem(GA_KEY + g.table); } catch (e) { /* storage blocked */ }
  gaMsg = null; let A = null;
  try { A = await gaRun(g); } catch (e) { gaMsg = { n: g.n, html: `<span class="bad">The analysis stopped: ${esc(e.message)}</span>` }; }
  if (A && A.done && !g.play && adminUnlocked()) { gaMsg = { n: g.n, html: 'Saving it for everyone…' }; gaRefresh(); await gaSaveNow(g, A); }
  gaRefresh();
}
async function gaSaveNow(g, A) {
  try { await gaSave(g, A); store.set(GA_KEY + g.table, { ...A, saved: 1 }); gaMsg = { n: g.n, html: '<span class="ok">Saved for everyone. Other visitors see it in a minute or two.</span>' }; }
  catch (e) { gaMsg = { n: g.n, html: `<span class="bad">Couldn't save it to GitHub: ${esc(e.message)}</span>` }; }
}
const gaShare = () => { const j = gaJob; return !j ? 0 : (j.pass ? .35 : 0) + (j.pass ? .65 : .35) * (j.of ? j.done / j.of : 1); };
let gaRefresh = () => {}, gaCursor = () => {}; // set by gaMount for the page on screen
// el: the tab's body, btn: the tab itself, go(turn): move the replay to the start of a turn.
function gaMount(el, btn, g, go) {
  let cur = null, tok = 0; const here = () => el.isConnected;
  const label = s => { btn.textContent = s; };
  const warn = g.play ? 'It looks for the best move of every turn, which usually takes 2 to 10 minutes on a computer and longer on a phone. Leaving this game pauses it; you can resume later.' : `It looks for the best move of every turn, which usually takes 2 to 10 minutes on a computer and longer on a phone. You can use the rest of the site meanwhile. Closing or reloading the page pauses it; you can resume later.`;
  const where = () => g.play ? 'The result stays in this browser.' : adminUnlocked() ? 'When it is done it is saved to the site, so nobody has to generate it again.' : 'The result stays in this browser. To save it for everyone, <a href="#/settings">add a GitHub token</a> that can write to the site first.';
  const prog = () => { const j = gaJob; return `${j.pass ? 'Second look at the turns with the most possible moves' : 'First look at every turn'}: ${j.done} of ${j.of} done`; };
  const report = A => { const R = gaReport(A, g), st = gaStory(R, g); return [gaReportHTML(g, R, st, innerWidth < 560), R]; };
  const wire = R => {
    for (const b of el.querySelectorAll('[data-gat]')) b.onclick = () => go(+b.dataset.gat);
    for (const d of el.querySelectorAll('[data-gab]')) d.ontoggle = async () => { const box = $('.gabd', d); if (!d.open || box.firstChild) return; const steps = await ckSteps(g); box.innerHTML = gaBoards(g, steps, R.rows.find(r => r.t === +d.dataset.gab)); };
    const read = $('#gaRead'), idle = read && read.innerHTML;
    for (const h of el.querySelectorAll('.gahit')) { const r = R.rows.find(x => x.t === +h.dataset.t);
      h.onmouseenter = () => { read.innerHTML = `<b>Turn ${r.t}</b>, ${who(r.p)} ${esc(gaDid(r))}. Alex ${gaPc(r.alex)}, Furf ${gaPc(1 - r.alex)}${r.mark ? `; ${gaPt(r.loss)} points below the best move found` : ''}.`; }; h.onmouseleave = () => { read.innerHTML = idle; }; h.onclick = () => go(r.t); }
    gaCursor(cur);
  };
  gaCursor = t => { cur = t; if (!here()) return; const c = $('#gaCur', el), h = el.querySelector(`.gahit[data-t="${t}"]`); if (c) { c.toggleAttribute('hidden', !h); if (h) { const x = +h.getAttribute('x') + h.getAttribute('width') / 2; c.setAttribute('x1', x); c.setAttribute('x2', x); } }
    for (const r of el.querySelectorAll('[data-row]')) r.classList.toggle('on', +r.dataset.row === t); };
  const draw = async () => {
    const my = ++tok, x = await gaPick(g); if (!here() || my !== tok) return;
    const j = gaJob && gaJob.table === g.table ? gaJob : null, msg = gaMsg && gaMsg.n === g.n ? `<p class="small" id="gaMsg">${gaMsg.html}</p>` : '';
    if (j) {
      j.onChange = kind => { if (!here()) return; if (kind === 'pass') { draw(); return; } if (kind !== 'turn') return; label(`Analyzing the game… ${gaPc(gaShare())}`); const p = $('#gaProg', el), b = $('#gaBar', el); if (p) p.textContent = prog(); if (b) b.style.width = gaShare() * 100 + '%'; };
      label(`Analyzing the game… ${gaPc(gaShare())}`);
      const first = j.pass > 0 && Object.keys(j.A.turns).length ? report(j.A) : null;
      el.innerHTML = `<div class="gabox"><p class="small" id="gaProg">${prog()}</p><div class="gabar"><i id="gaBar" style="width:${gaShare() * 100}%"></i></div><button class="ghost" id="gaStop">Pause</button>${first ? '<p class="small muted">Below are the first results. They can still change.</p>' : ''}</div>${first ? first[0] : ''}`;
      $('#gaStop', el).onclick = () => j.stop(); if (first) wire(first[1]); return;
    }
    const busy = gaJob ? `<p class="small muted">Game ${gaJob.n} is being analyzed now. This one can start when that is finished or paused.</p>` : '', dis = gaJob ? 'disabled' : '';
    if (x.A) {
      const old = x.A.engine !== GA_ENGINE, [html, R] = report(x.A);
      label('View full game analysis');
      el.innerHTML = `${msg}${old ? `<div class="gabox"><p class="small"><span class="tag trig">Older engine</span> Made on ${esc(x.A.done)} with an earlier version of the best move engine. ${x.part ? '' : warn}</p>${busy}<button class="ghost" id="gaGo" ${dis}>${x.part ? 'Resume the new analysis' : 'Analyze it again'}</button></div>` : ''}${!x.saved && !g.play ? `<div class="gabox"><p class="small">Only in this browser so far.${adminUnlocked() ? '' : ' To save it for everyone, <a href="#/settings">add a GitHub token</a> that can write to the site.'}</p>${adminUnlocked() ? '<button id="gaPut">Save it for everyone</button>' : ''}</div>` : ''}${html}<p class="small muted">Analyzed on ${esc(x.A.done)}.</p>`;
      wire(R); const p = $('#gaPut', el); if (p) p.onclick = async () => { p.disabled = true; p.textContent = 'Saving…'; await gaSaveNow(g, x.A); draw(); };
    } else {
      const n = x.part ? Object.keys(x.part.turns).length : 0; label(n ? 'Resume full game analysis' : 'Generate full game analysis');
      el.innerHTML = `${msg}<div class="gabox"><p>Compares every move of this game with the best one the engine finds: an accuracy score and the mistakes of both players, a win chance graph, the turning points and how the game was decided.</p>
        <p class="small"><b>This takes a while.</b> ${warn} ${where()}</p>${busy}<button id="gaGo" ${dis}>${n ? `Resume (${n} turn${n === 1 ? '' : 's'} looked at)` : 'Generate the analysis'}</button></div>`;
    }
    const b = $('#gaGo', el); if (b) b.onclick = () => { b.disabled = true; gaStart(g); setTimeout(draw, 50); };
  };
  gaRefresh = () => { if (here()) draw(); };
  draw();
}
