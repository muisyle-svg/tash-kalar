/* Best move suggestion for the Replay page's turn checks (only for a turn loaded from a game and left unchanged).
   bmInfo() collects what the player to move could know at the table; the search and scoring are SV.bestMove in solver.js.
   By default nothing hidden is used: the opponent's hand, flare and deck order stay unknown, and their possible cards are the
   cards of their school not yet seen in play (summoned, pending or frozen), legends not yet summoned and not in your hand.
   `peek` (off by default, ticked by the user) uses the opponent's real hand and flare from the replay instead. */

// Public information at the start of step i (the first step of the turn), from the point of view of the player to move.
function bmInfo(g, steps, i, peek, cards = S.cards) {
  const st = steps[i - 1], p = steps[i].p, o = PEOPLE.find(q => q !== p);
  const schoolOf = q => fam((steps.school && steps.school[q]) || (g.decks && g.decks[q]) || 'Imperial');
  const deckOf = school => { const d = cards.decks.find(x => x.name === school); return d ? d.cards.map(c => c.name) : []; };
  const LEG = new Set(cards.legends.map(c => c.name));
  const ev = steps.slice(0, i).flatMap(x => x.ev || []);
  // Beings used up: summoned, unless the card went back to its owner's deck afterwards (Hell Hound).
  const played = q => { const u = new Set(); for (const e of ev) if (e.p === q) { if (e.k === 'summon' || e.k === 'legend') u.add(e.name); else if (e.k === 'back') u.delete(e.name); } return u; };
  const myHand = st.hand[p] || [], oppHand = st.hand[o] || [];
  const myLegs = myHand.filter(c => LEG.has(c)), legSeen = new Set(ev.filter(e => e.k === 'legend').map(e => e.name));
  const oPend = (st.pending && st.pending[o]) || null, oFroz = ((st.frozen && st.frozen[o]) || [])[0] || null;
  const usedO = played(o), oDeck = deckOf(schoolOf(o));
  const fl = myHand.find(c => /^Flare/.test(c)), myFlare = fl ? +fl.replace(/\D/g, '') - 1 : -1;
  let oppBeings, oppLegs, flares;
  if (peek) {
    oppBeings = oppHand.filter(c => oDeck.includes(c)).map(c => [c, 1]);
    oppLegs = oppHand.filter(c => LEG.has(c)).map(c => [c, 1]);
    const of = oppHand.find(c => /^Flare/.test(c)); flares = of ? [+of.replace(/\D/g, '') - 1] : [];
  } else {
    const pool = oDeck.filter(c => !usedO.has(c) && c !== oPend && c !== oFroz);
    oppBeings = pool.map(c => [c, Math.min(1, 3 / pool.length)]);
    const lp = cards.legends.map(c => c.name).filter(c => !legSeen.has(c) && !myLegs.includes(c));
    oppLegs = lp.map(c => [c, Math.min(1, 2 / Math.max(1, lp.length))]);
    flares = cards.flares.map((f, k) => k).filter(k => k !== myFlare);
  }
  const usedMe = played(p), mPend = (st.pending && st.pending[p]) || null, mFroz = ((st.frozen && st.frozen[p]) || [])[0] || null;
  const myPool = deckOf(schoolOf(p)).filter(c => !usedMe.has(c) && !myHand.includes(c) && c !== mPend && c !== mFroz);
  const trig = steps.slice(0, i).flatMap(x => x.desc.map(d => d.text || '')).some(d => /end of the game has been triggered/i.test(d));
  return { next: st.nextTask || null, oppBeings, oppLegs, oppPend: oPend, flares, myPool, oppDeck: st.deckLeft && st.deckLeft[o] != null ? st.deckLeft[o] : null, endTrig: trig, peek: !!peek,
    oppN: { b: oppHand.filter(c => !LEG.has(c) && !/^Flare/.test(c)).length, l: oppHand.filter(c => LEG.has(c)).length, f: oppHand.some(c => /^Flare/.test(c)) ? 1 : 0 }, // how many cards they hold is public
    oppFrozen: oFroz, oppDiscard: schoolOf(o) === 'Etherweave' ? ckDiscOf(st, o, 'Etherweave') : [], oppGate: st.gateway && st.board.get(st.gateway) && st.board.get(st.gateway).p === o ? st.gateway : null,
    oppSchool: schoolOf(o), oppPoolSize: oppBeings.length, legPoolSize: oppLegs.length };
}

/* ---------- the panel ---------- */
let bmJob = null; // the search under way: { id, worker, progress }
// Search sizes: [label, positions, time limit in ms].
const BM_SIZES = [['Quick', 500000, 12000], ['Normal', 2000000, 45000], ['Thorough', 6000000, 120000], ['Very thorough', 15000000, 300000]];
// A two-turn set-up's weight over the turns left (same as solver.js persist): full on the turn after next, fading by hz.
const bmPersist = (R, hz) => hz >= 1 ? R - 1 : (1 - hz ** (R - 1)) / (1 - hz);
// Why an incomplete search stopped (r.stop from SV.bestMove).
const bmStopText = r => ({ positions: 'stopped by the position limit', table: 'stopped when its table of positions seen filled up', fit: 'stopped because the next, wider pass would not fit in the time left' }[r.stop]
  || (r.nodes >= r.limit ? 'stopped by the position limit' : 'stopped by the time limit'));
const bmPct = p => `${Math.round(p * 100)}%`;
const bmPts = (n, d = 1) => { const v = Math.round(n * 10 ** d) / 10 ** d; return `${v > 0 ? '+' : ''}${v}`; };
const bmCard = n => `<span class="cn" data-card="${esc(n)}">${esc(n)}</span>`;
const bmSq = i => ckName(ckSqOf(i));

function bmPanelHTML() {
  const ok = ckPristine();
  return `<div class="panel" id="bmPanel">
    <h3 style="margin-top:0">Best move suggestion</h3>
    <details class="small muted" style="margin:0 0 8px"><summary style="cursor:pointer">Rates every way to play this turn; an estimate, not perfect play. Only for a turn loaded from a game and left unchanged.</summary>It looks at where each line leaves the game: the score, whether the end of the game is triggered, which task to claim (or none), what the opponent could do next (tasks left on offer, legends or beings that look ready, an average flare given your lead) and how well the board sets up your own beings.</details>
    <div class="controls"><button id="bmGo" ${ok ? '' : 'disabled'}>Suggest the best move</button><button class="ghost" id="bmStop" hidden>Stop</button>
      <label class="small">Search <select id="bmLimit">${BM_SIZES.map(([l, n, ms]) => `<option value="${n}" ${n === (+CK.bmLimit || BM_SIZES[1][1]) ? 'selected' : ''}>${l} (${n / 1e6}M positions, up to ${ms >= 60000 ? ms / 60000 + ' min' : ms / 1000 + ' s'})</option>`).join('')}</select></label>
      <label class="small" title="Off: the opponent's hand, flare and deck are unknown, as at the table. On: uses their real cards from the replay."><input type="checkbox" id="bmPeek"> Use the opponent's real hand and flare (replay knowledge)</label></div>
    <p class="small muted" id="bmNote" style="margin:6px 0 0" ${ok ? 'hidden' : ''}>${bmNote()}</p>
    <div id="bmOut"></div></div>`;
}
const bmNote = () => CK.game == null ? 'Load a turn from a game with the bar at the top.' : 'This position has been edited: press reset (or reload the turn) to get a suggestion.';
// Called on every change to the position: the suggestion is only offered while the loaded position is unchanged.
function bmSync() {
  const b = document.getElementById('bmGo'), n = document.getElementById('bmNote'); if (!b) return; const ok = ckPristine();
  const running = !!bmJob && bmJob.id === bmId(bmPeekOn()); b.disabled = !ok || running; const sp = document.getElementById('bmStop'); if (sp) sp.hidden = !running; if (n) { n.hidden = ok; n.textContent = bmNote(); }
  const out = document.getElementById('bmOut'); if (out && !ok && out.firstElementChild && !out.querySelector('.bmstale')) out.insertAdjacentHTML('afterbegin', '<p class="small bad bmstale">The position has changed since this suggestion was made.</p>');
}

// The move actually played this turn, rebuilt from the replay as an end-of-turn position for the same rating: the board at
// the end of the turn, the cards kept from the start of the turn (not the ones drawn at its end), pending / frozen / discard
// pile, the flare if it was kept, and the task claimed (with Time Elemental's extra turn, an earlier claim counts as points).
function bmActual(g, steps, i, pos, at = null) {
  const mid = at != null && at >= i, from = mid ? at + 1 : i; // mid-turn: only what was played after the loaded step counts as the move
  const p = steps[i].p, t = steps[i].turn; let e = i; while (e + 1 < steps.length && steps[e + 1].turn === t) e++;
  // Time Elemental's extra turn is the next turn number, played by the same player: include it.
  let extra = false; if (e + 1 < steps.length && steps[e + 1].turn === t + 1 && steps.slice(e + 1).find(x => x.p) && steps.slice(e + 1).find(x => x.p).p === p) { extra = true; while (e + 1 < steps.length && steps[e + 1].turn === t + 1) e++; }
  const st = steps[e], school = fam((steps.school && steps.school[p]) || (g.decks && g.decks[p]) || 'Imperial');
  const board = {}; for (const [k, v] of st.board) board[k] = (v.p === p ? 1 : -1) * (v.rank + 1);
  const ev = steps.slice(from, e + 1).flatMap(x => x.ev || []).filter(x => x.p === p);
  const endHand = (st.hand[p] || []).slice(), kept = [];
  for (const c of pos.hand) { const k = endHand.indexOf(c); if (k >= 0) { endHand.splice(k, 1); kept.push(c); } }
  const fl = pos.flare >= 0 && (st.hand[p] || []).includes(`Flare #${pos.flare + 1}`) && !ev.some(x => x.k === 'flare') ? pos.flare : -1;
  const tasks = ev.filter(x => x.k === 'task'), pts = x => +((/\((\d+) pt/.exec(x.name) || [])[1] || 0);
  const claim = tasks.length ? tasks[tasks.length - 1].card : null;
  const end = { ...pos, board, hand: kept, pending: school === 'Etherweave' ? (st.pending && st.pending[p]) || null : null,
    frozen: school === 'Everfrost' ? ((st.frozen && st.frozen[p]) || [])[0] || null : null, discard: ckDiscOf(st, p, school), flare: fl, actions: 0,
    myPoints: (pos.myPoints || 0) + tasks.slice(0, -1).reduce((a, x) => a + pts(x), 0) };
  if (st.fab) { delete end.start; end.fab = st.fab[p] || 0; end.ofab = st.fab[PEOPLE.find(q => q !== p)] || 0; } // playtest games
  // A task that came on offer after the first of two turns (Time Elemental) counts as points too: it can't be claimed from the offer rated.
  if (claim && !pos.offer.includes(claim)) end.myPoints += pts(tasks[tasks.length - 1]);
  delete end.mot; end.supply = ckSupplyFrom(board, ckCapOf(st, p));
  const summ = ev.filter(x => x.k === 'summon' || x.k === 'legend').map(x => x.card || x.name);
  // The turn as it was played, one group per BGA move: what the player did (from the replay's plain-English log) and the board after.
  const groups = [];
  for (let j = i; j <= e; j++) {
    const x = steps[j], lines = (x.desc || []).filter(d => (!d.p || d.p === p) && d.text && !/\bdrew\b|extra turn| ended their turn$/i.test(d.text)).map(d => d.text.replace(new RegExp('^' + p + ' '), ''));
    if (!lines.length) continue;
    const bd = {}; for (const [k, v] of x.board) bd[k] = (v.p === p ? 1 : -1) * (v.rank + 1);
    const mk = {}; for (const [kind, at] of x.marks || []) if (at) mk[at] = kind === 'kill' ? 'kill' : 'move';
    groups.push({ head: lines[0], lines: lines.slice(1), bd, mk, extra: x.turn !== t, before: mid && j <= at });
  }
  // The played turn as a plan, in the search's terms (solver sigOf: summons, discard action, warps, thaws, flare, number of
  // placement actions, the claim), so "same plan" also tells a placement from a discard action. Only the turn itself, not a
  // Time Elemental extra turn (the search rates that one separately).
  const sg = [], rt = { b: [], l: [], f: false }; let nPl = 0, retB = 0;
  for (let j = from; j <= e; j++) { if (steps[j].turn !== t) break; for (const d of steps[j].desc || []) {
    if (d.p !== p || !d.text) continue; const tx = d.text.slice(p.length + 1), h = d.how || ''; let m;
    if (h === 'placement action' && /^placed /.test(tx)) nPl++;
    else if (h === 'discard action' && (m = /^discarded (.+?)(?: and put |$)/.exec(tx)) && m[1] !== 'a card') { sg.push('discard:' + m[1].split(/, | and /)[0]);
      // Beings put back at the bottom of the deck are drawn again from a deck that much bigger (for the deck running out).
      const bk = /and put (.+) back at the bottom/.exec(tx); if (bk) for (const n of bk[1].split(/, | and /)) {
        if (/^Flare/.test(n)) rt.f = true; else if (S.cards.legends.some(l => l.name === n)) rt.l.push(n); else { rt.b.push(n); retB++; } } }
    else if ((m = /^played (.+)'s warp effect/.exec(tx))) sg.push('warp:' + m[1]);
    else if ((m = /^thawed (.+)'s frozen effect/.exec(tx))) sg.push('thaw:' + m[1]);
    else if (/^played Flare #/.test(tx)) sg.push('flare');
  } }
  for (const x of ev) if ((x.k === 'summon' || x.k === 'legend') && (!extra || steps.slice(from, e + 1).some(y => y.turn === t && (y.ev || []).includes(x)))) sg.push('summon:' + (x.card || x.name));
  const firstClaim = steps.slice(from, e + 1).filter(y => y.turn === t).flatMap(y => y.ev || []).filter(x => x.k === 'task' && x.p === p).map(x => x.card).pop() || null;
  // The cards sent back go into the rating as part of the hand plus a return list, so the move played gets the same accounting
  // as the search's own discard lines (before 2026-12-18 they were simply missing from the hand, which counted the cards drawn
  // for them as fresh draws after a summon: game 227 turn 10 rated Furf's discard + returns 0.6 pt too high on card flow).
  const back = { b: rt.b.filter(n => pos.hand.includes(n) && !end.hand.includes(n)), l: rt.l.filter(n => pos.hand.includes(n) && !end.hand.includes(n)), f: rt.f && pos.flare >= 0 && !ev.some(x => x.k === 'flare') };
  end.hand = [...end.hand, ...back.b, ...back.l]; if (back.f) end.flare = pos.flare;
  if (retB && end.deck != null && end.deck !== '') end.deck = +end.deck + retB;
  // Extra draws at the end of the turn (Forest Mystic, Kiskin Spirit): the beings drawn beyond the refill to 3. The search counts
  // them for its own lines (s.xd), so without them the move played drew fewer cards than the same line suggested.
  if (!extra) { const isB = n => !/^Flare/.test(n) && !S.cards.legends.some(l => l.name === n), keptB = kept.filter(isB).length + (end.pending ? 1 : 0);
    const xd = endHand.filter(isB).length - Math.max(0, 3 - keptB); if (xd > 0) end.xd = xd; }
  // Everfrost Sentinel downgraded this turn: the opponent has 1 less action next turn.
  const al = steps.slice(from, e + 1).reduce((a, x) => a + (x.desc || []).filter(d => d.p === p && /took an action from/.test(d.text || '')).length, 0); if (al) end.al = al;
  // Hell Hound summoned and put back at the bottom of the deck.
  if (ev.some(x => x.k === 'back') && ev.some(x => x.k === 'summon' && x.name === 'Hell Hound')) end.hh = 1;
  sg.sort(); const sig = sg.join('|') + '|P' + nPl + '|C:' + (extra ? firstClaim || '' : claim || '');
  return { pos: end, groups, claim: claim && pos.offer.includes(claim) ? claim : null, summ, flare: ev.some(x => x.k === 'flare'), tasks: tasks.map(x => x.card),
    extra, mid, sig, disc: sg.some(x => x.startsWith("discard:")), ret: back.b.length || back.l.length || back.f ? back : null };
}
// What the player had already done this turn before the loaded step (mid-turn positions only).
function bmDoneSoFar(steps, i, at, p) {
  if (at == null || at < i) return null;
  const lines = steps.slice(i, at + 1).flatMap(x => (x.desc || []).filter(d => d.p === p && d.text && !/\bdrew\b| ended their turn$/i.test(d.text)).map(d => d.text.replace(new RegExp('^' + p + ' '), '')));
  return lines.length ? lines : null;
}

/* ---------- remembered suggestions ----------
   A finished suggestion is kept in this browser (localStorage: BM_IDX lists them, newest last; one BM_PRE+id entry each), so coming
   back to a position shows it at once. The id is the step on screen + the "real hand" box; `sig` covers the site version and
   everything the search was given, so a new version, changed cards or re-imported game data never shows an old answer.
   One search runs at a time; it carries on (and is remembered) when you step to another position. */
const BM_IDX = 'tk-bm-index', BM_PRE = 'tk-bm:', BM_KEEP = 40, BM_CHARS = 1500000; // at most ~1.5M characters of the browser's ~5M
const bmVersion = () => (([...document.scripts].map(s => s.src).find(s => /app\.js\?v=/.test(s)) || '').match(/v=(\d+)/) || [])[1] || 'dev';
const bmPeekOn = () => !!($('#bmPeek') && $('#bmPeek').checked);
const bmId = peek => `${CK.game}/${CK.turn}/${CK.at ?? ''}/${peek ? 1 : 0}`;
const bmHash = s => { let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); b ^= b >>> 15; } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };
function bmRemember(id, sig, size, r) {
  let idx = store.get(BM_IDX, []); const text = JSON.stringify({ size, r });
  const drop = e => { try { localStorage.removeItem(BM_PRE + e.id); } catch (err) { /* storage blocked */ } };
  const ver = bmVersion(); idx = idx.filter(e => { const ok = e.id !== id && e.ver === ver; if (!ok) drop(e); return ok; });
  if (text.length > BM_CHARS) { store.set(BM_IDX, idx); return; }
  let total = idx.reduce((a, e) => a + e.n, text.length);
  while (idx.length && (idx.length >= BM_KEEP || total > BM_CHARS)) { const e = idx.shift(); total -= e.n; drop(e); }
  try { localStorage.setItem(BM_PRE + id, text); idx.push({ id, sig, ver, n: text.length }); } catch (e) { /* storage full or blocked: not remembered */ }
  store.set(BM_IDX, idx);
}
function bmRecall(id, sig) { const e = store.get(BM_IDX, []).find(x => x.id === id && x.sig === sig); return e ? store.get(BM_PRE + id, null) : null; }
// Everything a search of the position on screen needs, and its signature.
async function bmSetup(peek) {
  const g = gameOf(CK.game), id = bmId(peek), steps = g && await ckSteps(g); if (!steps || !ckPristine() || bmId(peek) !== id) return null;
  const i = steps.findIndex(x => x.turn === CK.turn && x.p); if (i < 1) return null;
  const info = bmInfo(g, steps, i, peek), pos = ckPos();
  info.doneSoFar = bmDoneSoFar(steps, i, CK.at, steps[i].p);
  let actual = null; try { actual = bmActual(g, steps, i, pos, CK.at); } catch (err) { console.warn('actual move', err); actual = { error: String(err && err.message || err) }; }
  const played = actual && actual.pos && { pos: actual.pos, claim: actual.claim, disc: actual.disc, ret: actual.ret };
  return { id, info, pos, actual, played, sig: bmHash(JSON.stringify([bmVersion(), S.cards, pos, info, played])) };
}
const bmProgText = p => { const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k';
  return !p ? 'Generating every way to play the turn…' : p.phase === 'moves' ? `Generating every way to play the turn… ${fmt(p.nodes)} positions` : `Rating the most promising end positions… ${p.done} of ${p.of}`; };
function bmStopJob() { if (bmJob) bmJob.worker.terminate(); bmJob = null; }
// The search under way belongs to the position on screen: show its progress and the Stop button.
function bmShowJob() {
  $('#bmOut').innerHTML = `<p class="small muted" id="bmProg">${bmProgText(bmJob.progress)}</p>`; bmSync();
  $('#bmStop').onclick = () => { bmStopJob(); $('#bmOut').innerHTML = '<p class="small muted">Stopped.</p>'; bmSync(); };
}
// Called whenever the panel is drawn (`force`: the "real hand" box was changed): show the search under way or a remembered suggestion.
async function bmRestore(force) {
  const out = $('#bmOut'); if (!out || (!force && out.firstElementChild) || !ckPristine()) return;
  const idx = store.get(BM_IDX, []);
  for (const peek of force ? [bmPeekOn()] : [false, true]) {
    const id = bmId(peek), tick = () => { $('#bmPeek').checked = peek; };
    if (bmJob && bmJob.id === id) { tick(); bmShowJob(); return; }
    if (!idx.some(e => e.id === id)) continue;
    const x = await bmSetup(peek); if (!out.isConnected) return; if (!x) continue;
    const m = bmRecall(id, x.sig); if (!m || (!force && out.firstElementChild)) continue;
    tick(); out.innerHTML = `<p class="small muted">Remembered from an earlier ${esc(m.size)} search. Press the button to search again.</p>${bmResultHTML(m.r, x.info, x.actual)}`; bmSync(); return;
  }
  if (force) { out.innerHTML = ''; bmSync(); }
}

async function bmRun() {
  if (!ckPristine()) return;
  const x = await bmSetup(bmPeekOn()); if (!x) return;
  bmStopJob();
  const [size, limit, ms] = BM_SIZES.find(s => s[1] === +CK.bmLimit) || BM_SIZES[1];
  const job = bmJob = { id: x.id, worker: new Worker('assets/solver.js?v=' + bmVersion()), progress: null };
  // The panel, if it still shows the position this search is for.
  const here = () => { const o = $('#bmOut'); return o && ckPristine() && bmId(bmPeekOn()) === job.id ? o : null; };
  const finish = html => { const o = here(); bmStopJob(); if (o) o.innerHTML = html(); bmSync(); };
  job.worker.onmessage = e => {
    const m = e.data; if (bmJob !== job) return;
    if (m.error) { finish(() => `<p class="bad small">Error: ${esc(m.error)}</p>`); return; }
    if (m.progress) { job.progress = m.progress; const el = here() && $('#bmProg'); if (el) el.textContent = bmProgText(m.progress); return; }
    if (m.best) { bmRemember(x.id, x.sig, size, m.best); finish(() => bmResultHTML(m.best, x.info, x.actual)); }
  };
  job.worker.onerror = e => { if (bmJob === job) finish(() => `<p class="bad small">Error: ${esc(e.message)}</p>`); };
  bmShowJob();
  job.worker.postMessage({ cards: S.cards, pos: x.pos, best: x.info, limit, ms, actual: x.played });
}

// What was played this turn, in one sentence (without the player's name).
function bmPlayedText(act) {
  const list = xs => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
  const nP = +((/\|P(\d+)\|/.exec(act.sig || '') || [])[1] || 0), dA = (/discard:([^|]+)/.exec(act.sig || '') || [])[1];
  return [nP ? `placed ${nP === 1 ? 'a common piece' : nP + ' common pieces'}` : '', dA ? `discarded ${bmCard(dA)} (discard action)${act.ret ? ` and returned ${list([...act.ret.b, ...act.ret.l].map(bmCard).concat(act.ret.f ? ['the flare'] : []))} to the bottom of the decks` : ''}` : '', act.flare ? 'played a flare' : '', act.summ.length ? `summoned ${list(act.summ.map(bmCard))}` : 'summoned nothing', act.tasks.length ? `claimed ${list(act.tasks.map(bmCard))}` : 'claimed no task'].filter(Boolean).join(', ') + (act.extra ? ' (with Time Elemental\'s extra turn)' : '');
}

// The move played, one group per BGA move with the board after it, then the end of the turn.
function bmActualSteps(r, act) {
  return `<ol class="cksol">${act.groups.map((g, k) => `${act.mid && (!k || g.before !== act.groups[k - 1].before) ? `<li class="small muted" style="display:block"><b>${g.before ? 'Already played before the position checked' : 'From the position checked'}</b></li>` : ''}${g.extra && (!k || !act.groups[k - 1].extra) ? '<li class="small muted" style="display:block"><b>Extra turn (Time Elemental)</b></li>' : ''}<li><div><b>${esc(g.head.charAt(0).toUpperCase() + g.head.slice(1))}</b>${g.lines.length ? `<ul>${g.lines.map(l => `<li>${esc(l.charAt(0).toUpperCase() + l.slice(1))}</li>`).join('')}</ul>` : ''}</div><div class="cksolb">${CK.art ? ckBoardArtSVG(g.bd, g.mk) : ckBoardSVG(g.bd, g.mk)}</div></li>`).join('')}${r.actual.end ? `<li class="end">${ckEndHTML(r.actual.end, CK.art ? ckBoardArtSVG(act.pos.board, {}) : ckBoardSVG(act.pos.board, {}))}</li>` : ''}</ol>`;
}
// What was actually played this turn, rated with the same model, against the suggestion.
function bmActualHTML(r, act) {
  // Always say something about the move played: a failure to rebuild or rate it is shown, never dropped.
  if (!act) return '<p class="small bad">The move actually played couldn\'t be rebuilt from the replay.</p>';
  if (act.error) return `<p class="small bad">The move actually played couldn't be rebuilt from the replay (${esc(act.error)}).</p>`;
  if (!r.actual) return `<p class="small bad">The move actually played couldn't be rated${r.actualError ? ` (${esc(r.actualError)})` : ''}.</p>`;
  const b = r.best, a = { ...r.actual, labs: [] };
  const sumB = [...b.labs.filter(l => l[0] === 'summon').map(l => l[1]), ...(b.f.te ? b.f.te.labs.filter(l => l[0] === 'summon').map(l => l[1]) : [])].sort().join('|');
  const noE = x => String(x || '').replace(/\|E[01]$/, ''), bSig = r.planList && r.planList[0] ? noE(r.planList[0][0]) : null;
  const sumA = act.summ.slice().sort().join('|'), same = bSig && act.sig && !act.extra && !b.f.te ? noE(act.sig) === bSig : sumA === sumB && (act.claim || null) === (b.f.claim || null);
  // Where the played plan (same beings and claim) sits among the plans the search rated.
  const plans = r.planList || [], rank = act.sig && !act.extra ? plans.findIndex(([sig]) => noE(sig) === noE(act.sig)) : plans.findIndex(([sig]) => { const parts = sig.split('|'); return parts.filter(x => x.startsWith('summon:')).map(x => x.slice(7)).sort().join('|') === sumA && ((parts.find(x => x.startsWith('C:')) || 'C:').slice(2) || null) === (act.claim || null); });
  const d = b.P - a.P, pp = v => Math.round(Math.abs(v) * 100);
  let verdict, why = [];
  if (Math.abs(d) < .015) verdict = `About as good as the suggestion (${bmPct(a.P)} against ${bmPct(b.P)}).`;
  else if (d > 0) { verdict = `Rated lower than the suggestion: ${bmPct(a.P)} against ${bmPct(b.P)} estimated win chance (about ${pp(d)} fewer wins per 100 games).`; why = bmWhy(b, a).map(l => l.replace(/the alternative/g, 'the move played')); }
  else { verdict = `Rated higher than the suggestion: ${bmPct(a.P)} against ${bmPct(b.P)}. The search didn't find this line${r.complete ? ' among the positions it rated in detail' : ' (it didn\'t look at every way to play the turn)'}; a bigger search may.`; why = bmWhy(a, b).map(l => l.replace(/the suggested move/g, 'the move played').replace(/the alternative/g, 'the suggestion')); }
  return `<div class="bmverd small"><p>${same ? '<b>Same plan as the suggestion</b> (the squares may differ). ' : ''}<b>${verdict}</b>${rank >= 0 && !r.final ? ` The move played ranked ${rank + 1} of the ${plans.length} plans the search rated.` : ''}</p>
    ${why.length ? `<ul>${why.map(l => `<li>${esc(l.charAt(0).toUpperCase() + l.slice(1))}</li>`).join('')}</ul>` : ''}</div>`;
}

// One line per plan: the actions in order, then the claim.
// Cards a discard action sends back to the bottoms of their decks (f.ret: beings, legends, the flare), as a list.
function bmRetText(r) {
  const xs = [...r.b, ...r.l, ...(r.f != null ? [`Flare #${r.f + 1}`] : [])];
  return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
}
function bmPlanText(x, short) {
  const parts = [], places = [];
  for (const l of x.labs) {
    if (l[0] === 'place') { places.push(bmSq(l[1])); continue; }
    if (places.length) { parts.push(`place ${places.length === 1 ? 'a common piece' : places.length + ' common pieces'} (${places.join(', ')})`); places.length = 0; }
    const rt = l[0] === 'discard' && x.f && x.f.ret ? bmRetText(x.f.ret) : '';
    parts.push(ckLabel(l).replace(/ \(action\)$/, '').replace(/^./, c => c.toLowerCase()) + (rt ? ` and return ${rt} to the bottom of ${/ and |, /.test(rt) ? 'their decks' : 'its deck'}` : ''));
  }
  if (places.length) parts.push(`place ${places.length === 1 ? 'a common piece' : places.length + ' common pieces'} (${places.join(', ')})`);
  if (!parts.length) parts.push('no actions');
  const f = x.f, claim = f.claim ? `claim ${f.claim} (${f.claimV} pt${f.claimV === 1 ? '' : 's'})` : 'claim nothing';
  let s = `${parts.join(', then ')}; ${claim}${f.trig ? '; this triggers the end of the game' : ''}`;
  if (f.te) s += `. Extra turn (Time Elemental): ${bmPlanText({ labs: f.te.labs, f: f.te.f }, true)}`;
  return short ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

// The factors, each in points (positive = good for you), used to explain the differences between plans.
let bmW = {};
function bmFactors(f) {
  const W = Object.assign({ oTask: 1, oLeg: 1.6, oPend: 2.5, oFlare: .5, oKeep: .25, meS: .75, meFl: .3, hz: .44 }, bmW);
  const al = f.al ? { t: .5, l: .4 } : { t: 1, l: 1 }, oppTask = al.t * f.oppTasks.reduce((a, t) => Math.max(a, t.p * t.v), 0);
  return [
    ['score', f.L, 'score after the turn'],
    ['oppTask', -W.oTask * oppTask, 'tasks the opponent could claim next turn'],
    ['oppLeg', -al.l * (W.oLeg * f.pLeg + (f.oppPend ? W.oPend * f.oppPend.p : 0)), "the opponent's chances to summon a legend (or their pending being)"],
    ['flare', -(W.oFlare * (f.fpow ?? f.pf) + (W.oKeep || 0) * (f.fkeep || 0)), "the opponent's flare: what its usable halves are worth, more if they stay usable after your next turn"],
    ['setup', f.Rm === 0 ? 0 : f.meNext - W.meFl * (f.myFlP ?? f.myFl), 'your set-up for next turn (beings ready, tasks within reach)'],
    ['plans', !f.h ? 0 : (f.Rm >= 2 ? f.h.m * bmPersist(f.Rm, W.hz ?? .44) : 0) - (f.Ro >= 2 ? f.h.o * bmPersist(f.Ro, W.hz ?? .44) : 0), 'set-ups two turns ahead (tasks and legends each side is building toward)'],
    ['mat', f.mat, 'upgraded pieces and pieces on the board'],
    ['lt', f.ltT || 0, 'the long-term worth of the cards you keep or draw (how often such a card gets summoned in the next few turns at this stage of the game, and what its summons usually score)'],
    ['spots', f.spT || 0, 'how many places your cards could be summoned from right now, against the cards the opponent might hold'],
    ['flow', f.flow, 'cards used and replaced this turn'],
    ['threat', -(f.risk || 0), 'threats to your pieces (what the most dangerous card the opponent might hold could destroy next turn, by the chance they hold it)'],
  ];
}
// Two turns ahead: the set-ups each side is building toward (tasks by placements still needed, legends taking shape).
function bmPlansLine(f) {
  const top = l => l.filter(t => (t.k != null && t.k <= 6) || (t.why && t.p >= .06)).sort((a, b) => b.p * b.v - a.p * a.v)[0];
  const o = top(f.plansO), m = top(f.plansM), word = d => d > .08 ? 'more than usual' : d < -.08 ? 'less than usual' : 'about as usual';
  const tk = t => `${bmCard(t.t)} (${t.why ? t.why : t.k === 0 ? 'already met' : `${t.k} placement${t.k === 1 ? '' : 's'} away`})`;
  return `<li><b>Two turns ahead:</b> the opponent's set-up is worth ${word(f.h.o)}${o ? `; their closest board task is ${tk(o)}` : ''}${f.l2o >= .15 ? `; a legend of theirs is taking shape (${bmPct(f.l2o)} by their turn after next)` : ''}. Yours is worth ${word(f.h.m)}${m ? `; your closest board task is ${tk(m)}` : ''}${f.l2m >= .15 ? `; a legend in your hand is taking shape (${bmPct(f.l2m)})` : ''}.${f.h.o < -.08 && f.h.m < -.08 ? ' Both sides are far from what is on offer, so fewer points per turn are expected and a lead lasts longer.' : ''}</li>`;
}
// The final turns (r.final from SV.bestMove). bmTie: how a game level on points is decided.
let bmFin = null;
const bmTie = (c, me, op) => c.mu !== c.ou ? `level on points, and ${c.mu > c.ou ? me : op} wins on upgraded pieces, ${Math.max(c.mu, c.ou)} to ${Math.min(c.mu, c.ou)}`
  : c.mn !== c.on ? `level on points and upgraded pieces, and ${c.mn > c.on ? me : op} wins on total pieces, ${Math.max(c.mn, c.on)} to ${Math.min(c.mn, c.on)}` : 'level on points, upgraded pieces and total pieces';
const bmReplyText = (rp, op) => rp.w === rp.n ? `${op} wins with all ${rp.n} hands tried` : `${op} wins with ${rp.w} of the ${rp.n} hands tried${rp.u ? ` (${rp.u} more couldn't be settled)` : ''}`;
function bmFinalHTML(r, me, op) {
  const f = r.best.f, F = r.final; if (!F) return '';
  const box = (cls, head, text) => `<div class="bmfinal ${cls}"><b>${head}</b> ${text}</div>`;
  if (F.last) {
    const e = f.te ? f.te.f : f, sc = `${esc(me)} ${e.me} – ${e.op} ${esc(op)}${e.me === e.op ? `: ${esc(bmTie(e.counts, me, op))}` : ''}`;
    return F.win ? box('ok', 'This wins the game.', `Final score ${sc}.`)
      : F.noWin ? box('bad', 'There is no way to win from here.', `This is the last turn of the game, and every way to play it was looked at, tiebreakers included (upgraded pieces, then total pieces). The move below ends at ${sc}.`)
        : box('bad', 'No way to win was found.', 'This is the last turn of the game. Not every way to play it could be looked at, so a bigger search may still find one.');
  }
  if (!f.reply) return '';
  return f.reply.w === f.reply.n ? box('bad', 'There is practically no way to win from here.', `This is ${esc(me)}'s last turn, and ${esc(op)} plays the last one of the game. Even after the best move found, ${esc(bmReplyText(f.reply, op))}.`)
    : box('', `This is ${esc(me)}'s last turn.`, `${esc(op)} plays the last one of the game, so what counts is whether they can still win. After this move ${esc(bmReplyText(f.reply, op))}.`);
}
function bmWhy(best, alt) {
  if (bmFin && bmFin.last) { const t = f => `${(f.te ? f.te.f : f).me}–${(f.te ? f.te.f : f).op}`, ps = x => x.P > .5; return [ps(best) === ps(alt) ? `both ${ps(best) ? 'win' : 'lose'} the game: ${t(best.f)} against ${t(alt.f)}` : `the suggested move wins the game (${t(best.f)}); the alternative doesn't (${t(alt.f)})`]; }
  if (best.f.reply && alt.f.reply) return [`after the suggested move ${bmReplyText(best.f.reply, 'the opponent')}; after the alternative ${bmReplyText(alt.f.reply, 'the opponent')}`];
  const a = bmFactors(best.f), b = bmFactors(alt.f), lines = [];
  if (best.f.trig !== alt.f.trig) lines.push(best.f.trig ? `for the suggested move, ending the game now is worth more than playing on (${bmPct(best.P)} against ${bmPct(alt.P)} estimated win chance)` : `for the suggested move, not triggering the end keeps more turns to catch up or build on (${bmPct(best.P)} against ${bmPct(alt.P)})`);
  if (!!best.f.te !== !!alt.f.te) lines.push(best.f.te ? `the suggested move summons Time Elemental, and its extra turn (searched on the board it leaves) is worth more (${bmPct(best.P)} against ${bmPct(alt.P)})` : `the alternative summons Time Elemental, but its extra turn comes out worth less here (${bmPct(alt.P)} against ${bmPct(best.P)})`);
  const d = a.map(([k, v, l], i) => [v - b[i][1], l, k]).filter(x => Math.abs(x[0]) >= .1).sort((x, y) => Math.abs(y[0]) - Math.abs(x[0]));
  for (const [v, l, k] of d.slice(0, 3)) {
    if (k === 'oppTask') { const tb = best.f.oppTasks.slice().sort((x, y) => y.p * y.v - x.p * x.v)[0], ta = alt.f.oppTasks.slice().sort((x, y) => y.p * y.v - x.p * x.v)[0]; lines.push(`the suggested move ${v > 0 ? 'leaves the opponent less' : 'leaves the opponent more'} to claim${ta && v > 0 ? `: after the alternative they would have about a ${bmPct(ta.p)} chance at ${ta.t}` : tb ? `: about a ${bmPct(tb.p)} chance at ${tb.t}` : ''} (${bmPts(v)} pt)`); continue; }
    lines.push(`the suggested move is ${v > 0 ? 'better' : 'worse'} on ${l} (${bmPts(v)} pt)`);
  }
  return lines;
}

// Summon previews (solver preview()): what the cards could do next turn from the board this move leaves.
const bmKillTxt = k => `pieces worth ${k} (common 1, heroic 2, legendary 3)`;
function bmPvMine(pv) {
  if (!pv) return ''; const m = pv.me, a = [];
  if (m.task) a.push(`${bmCard(m.taskBy)} could meet a ${m.task}-point task on offer`);
  if (m.kill) a.push(`${m.killBy === m.taskBy && m.task ? 'it' : bmCard(m.killBy)} could destroy ${bmKillTxt(m.kill)}`);
  return a.length ? ` From this board (if it stays as it is): ${a.join('; ')}.` : ' From this board, none of your cards could meet a task or destroy enemy pieces with one summon.';
}
function bmPvOpp(pv) {
  const o = pv.op;
  return `<li><b>Opponent's summons from this board:</b> ${o.pT >= .01 ? `about a ${bmPct(o.pT)} chance they hold a card that could meet a task on offer${o.taskBy ? ` (e.g. ${bmCard(o.taskBy)}, ${o.taskV} points)` : ''}` : 'no card they might hold could meet a task on offer with one summon'}${o.killMax ? `; their strongest kill: ${bmCard(o.killBy)}, ${bmKillTxt(o.killMax)}` : ''}.</li>`;
}

// Threats to your pieces from the cards the opponent might hold (solver threatOf, from the previews).
function bmThreat(f) {
  const t = f.thr; if (!t) return '';
  const pLeg = 1 - t.legBy.reduce((m, x) => m * (1 - x.ph), 1), w = t.worst;
  const a = [w ? `the most dangerous card they might hold is ${bmCard(w.n)} (${w.ph >= .995 ? 'they hold it' : `about a ${bmPct(w.ph)} chance they hold it`}): it could destroy ${bmKillTxt(w.kill)}${w.kl ? `, including ${w.kl === 1 ? 'a legend' : `${w.kl} legends`} of yours` : ''}` : 'no card they might hold could destroy your pieces with one summon'];
  if (pLeg >= .01) a.push(`about a ${bmPct(pLeg)} chance they hold a card that could destroy your legend (${t.legBy.map(x => bmCard(x.n)).join(', ')})`);
  return `<li><b>Threats to your pieces:</b> ${a.join('; ')}. Expected damage from the worst card they hold: pieces worth about ${Math.round(t.kx * 10) / 10}${t.kl >= .01 ? ` and ${Math.round(t.kl * 100) / 100} of your legendary pieces` : ''}.</li>`;
}

// The suggestion's end position and the actual move's side by side at the top of the result.
const bmArr = o => Array.from({ length: 81 }, (_, i) => (o || {})[ckSqOf(i)] || 0);
const bmObj = a => { const o = {}; a.forEach((v, i) => { if (v) o[ckSqOf(i)] = v; }); return o; };
// A board at the end of the turn, with every square that changed during the turn marked.
const bmEndBoard = arr => { const mk = ckDiff(bmArr(CK.board), arr, -1, null, null).mk, o = bmObj(arr); return CK.art ? ckBoardArtSVG(o, mk) : ckBoardSVG(o, mk); };
function bmCompareHTML(r, info, act) {
  const b = r.best, f = b.f, me = esc(CK.me || 'You'), op = esc(CK.opp || 'Opponent');
  const lastB = tr => tr && tr.steps && tr.steps.length ? tr.steps[tr.steps.length - 1].b : null;
  const sb = (f.te && lastB(f.te.trace)) || lastB(b.trace);
  const score = e => e ? `<p class="small">After the turn: <b>${me} ${e.me} – ${e.op} ${op}</b> · ${e.task ? `claims ${bmCard(e.task)}` : 'no task claimed'}${e.ends ? ' · <span class="tag ok">end triggered</span>' : ''}</p>` : '';
  const sug = `<div class="bmcmpc sug"><div class="bmcmph"><span class="small muted">${info.doneSoFar ? 'Suggested rest of the turn' : 'Suggested move'}</span><span class="bmcmpp">${bmPct(b.P)}</span></div>
    <p class="bmcmpt"><b>${esc(bmPlanText(b, false))}</b>${f.te ? ' <span class="small muted">(board after the extra turn)</span>' : ''}</p>
    ${sb ? `<div class="bmcmpb">${bmEndBoard(sb)}</div>` : ''}${score(f.te && f.te.trace && f.te.trace.end || b.trace && b.trace.end)}</div>`;
  let actH;
  if (!act || act.error || !r.actual) actH = `<p class="small bad">The move actually played couldn't be ${!act || act.error ? 'rebuilt from the replay' : 'rated'}${act && act.error ? ` (${esc(act.error)})` : r.actualError ? ` (${esc(r.actualError)})` : ''}.</p>`;
  else actH = `<div class="bmcmph"><span class="small muted">What ${esc(CK.me || 'the player')} actually played</span><span class="bmcmpp">${bmPct(r.actual.P)}</span></div>
    <p class="bmcmpt">${esc(CK.me || 'The player')} ${bmPlayedText(act)}.</p>
    <div class="bmcmpb">${bmEndBoard(bmArr(act.pos.board))}</div>${score(r.actual.end)}`;
  const okAct = act && !act.error && r.actual;
  const steps = `<details class="cksolw bmsteps2"><summary>Show the steps of both moves</summary><div class="bmcmp">
    <div class="bmstepc"><h4>Suggested</h4>${ckSolutionHTML(b.trace, {})}${f.te ? `<h4>Extra turn (Time Elemental)</h4><p class="small muted">${f.te.known ? 'All the cards you will hold are known (the draws empty your deck), so this is the extra turn as it can be played.' : `Played with the cards known to be in your hand; the cards you draw at the end of this turn are unknown, and the chance that they can be summoned straight away adds about ${bmPts(f.te.drawBonus)} pt.`}</p>${ckSolutionHTML(f.te.trace, {})}` : ''}</div>
    <div class="bmstepc"><h4>Actually played</h4>${okAct && act.groups && act.groups.length ? bmActualSteps(r, act) : '<p class="small muted">Not available.</p>'}</div></div></details>`;
  return `<div class="bmcmp">${sug}<div class="bmcmpc act">${actH}</div></div>
    <p class="small muted bmcmpk">Win chances are the engine's estimates${okAct ? `, both with what ${esc(CK.me || 'the player')} could know at the table${$('#bmPeek') && $('#bmPeek').checked ? ' plus the opponent\'s real hand' : ''}` : ''}. Marked squares changed during the turn.</p>
    ${okAct ? bmActualHTML(r, act) : ''}${steps}`;
}
// "Why" as stat cards. What decided it (the model's terms, suggestion minus the move played or the next best
// plan, in points), then one card per question: the opponent's next turn, threats, your next turn, two turns ahead, the end.
const BM_FLAB = { score: 'Score after the turn', oppTask: "Opponent's tasks next turn", oppLeg: "Opponent's legends", flare: "Opponent's flare", setup: 'Your next turn', plans: 'Set-ups two turns ahead', mat: 'Pieces on the board', lt: 'Cards kept for later', spots: 'Summon spots', flow: 'Cards cycled', threat: 'Threats to your pieces' };
function bmWhyCards(r, info, actual) {
  const b = r.best, f = b.f, me = esc(CK.me || 'You'), op = esc(CK.opp || 'the opponent');
  const meter = (label, p, cls, val) => `<div class="wm ${cls}"><span class="wl">${label}</span><span class="wbar"><i style="width:${Math.max(2, Math.min(100, p * 100))}%"></i></span><b>${val ?? bmPct(p)}</b></div>`;
  const card = (title, body, cls = '') => `<div class="wcard ${cls}"><div class="wt">${title}</div>${body}</div>`;
  // What decided it.
  const act = actual && !actual.error && r.actual ? r.actual : null;
  const noE = x => String(x || '').replace(/\|E[01]$/, ''), same = act && actual.sig && r.planList && r.planList[0] && noE(actual.sig) === noE(r.planList[0][0]);
  const vs = act && !same ? { x: { ...act, labs: [] }, name: `what ${me} played` } : r.alts[0] ? { x: r.alts[0], name: 'the next best plan' } : null;
  let decided = '';
  if (vs) {
    const A = bmFactors(f), B = bmFactors(vs.x.f), rows = A.map(([k, v], i) => [k, v - B[i][1]]).filter(x => Math.abs(x[1]) >= .05).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 5);
    const mx = Math.max(.5, ...rows.map(x => Math.abs(x[1]))), notes = [];
    if (f.trig !== vs.x.f.trig) notes.push(f.trig ? 'The suggestion ends the game now; the other move plays on.' : 'The suggestion plays on; the other move ends the game.');
    const byResult = r.final && (r.final.last || (f.reply && vs.x.f.reply)); if (byResult) { notes.length = 0; notes.push(esc(bmWhy(b, vs.x)[0].replace(/the alternative/g, vs.name).replace(/the opponent/g, op).replace(/^./, c => c.toUpperCase())) + '.'); }
    else if (!!f.te !== !!vs.x.f.te) notes.push(f.te ? 'The suggestion summons Time Elemental and gets an extra turn.' : 'The other move summons Time Elemental, but its extra turn is worth less here.');
    decided = `<div class="wdec"><div class="wt">What decided it <span class="muted">· suggestion against ${vs.name}: ${bmPct(b.P)} against ${bmPct(vs.x.P)}</span></div>
      ${notes.map(n => `<p class="small" style="margin:2px 0 6px">${n}</p>`).join('')}
      ${byResult ? '' : rows.length ? `<div class="wdiv">${rows.map(([k, d]) => `<div class="wdr"><span class="wl">${BM_FLAB[k] || k}</span><span class="wneg">${d < 0 ? `<i style="width:${Math.abs(d) / mx * 100}%"></i>` : ''}</span><span class="wpos">${d > 0 ? `<i style="width:${d / mx * 100}%"></i>` : ''}</span><b class="${d > 0 ? 'ok' : 'bad'}">${bmPts(d)}</b></div>`).join('')}</div>
      <p class="small muted" style="margin:4px 0 0">Points in the engine's rating. Green: the suggestion is better there; red: ${vs.name} is.</p>` : '<p class="small muted">The two are rated almost the same on every part.</p>'}</div>`;
  }
  const cards = [];
  // The opponent's next turn.
  if (!CK.lastTurn) {
    const ts = f.oppTasks.slice().sort((x, y) => y.p * y.v - x.p * x.v).filter(t => t.p >= .01).slice(0, 3);
    const lg = f.oppLegs.filter(l => l.p >= .01)[0];
    cards.push(card(`${op}'s next turn`, `${ts.map(t => meter(`${bmCard(t.t)} <small>${t.v} pt</small>`, t.p, 'opp')).join('') || '<p class="small muted">No task on offer within reach.</p>'}
      ${meter(`A legend${lg ? ` <small>(closest: ${bmCard(lg.n)})</small>` : ''}`, f.pLeg, 'opp')}${meter('Flare usable', f.pf || 0, 'opp')}
      ${f.oppPend ? `<p class="small">Pending ${bmCard(f.oppPend.n)}: ${f.oppPend.cost <= 0 ? 'ready to summon' : `about ${Math.ceil(f.oppPend.cost)} action(s) away`}.</p>` : ''}${f.al ? '<p class="small ok">1 action less (Everfrost Sentinel).</p>' : ''}`, 'opp'));
  }
  // Threats.
  if (f.thr && !CK.lastTurn) {
    const t = f.thr, w = t.worst, pLeg = 1 - t.legBy.reduce((m, x) => m * (1 - x.ph), 1);
    const sev = !w ? 0 : t.kl >= .05 || t.kx >= 1.5 ? 2 : t.kx >= .5 ? 1 : 0;
    cards.push(card('Threats to your pieces', w ? `<div class="wbig ${sev === 2 ? 'bad' : ''}">${['Low', 'Some', 'High'][sev]}<span class="small muted" style="font-weight:400"> · worst: ${bmCard(w.n)}</span></div><p class="small">${w.ph >= .995 ? 'They hold it' : `${bmPct(w.ph)} chance they hold it`}: could destroy pieces worth ${w.kill}${w.kl ? `, ${w.kl === 1 ? 'a legend' : w.kl + ' legends'} included` : ''}.</p>${pLeg >= .01 ? meter('They can kill a legend', pLeg, 'opp') : ''}`
      : '<div class="wbig ok">None</div><p class="small">No card they might hold destroys your pieces with one summon.</p>', sev ? 'opp' : ''));
  }
  // Your next turn.
  if (CK.lastTurn) { /* no turn after this one */ }
  else if (f.Rm === 0) cards.push(card('Your next turn', '<div class="wbig">None</div><p class="small">The game ends after the opponent\'s last turn.</p>'));
  else {
    const bs = f.mine.filter(m => m.p >= .05).slice(0, 3), mt = f.myTasks.filter(t => t.p >= .1).slice(0, 2);
    cards.push(card('Your next turn', `${bs.map(m => meter(`${bmCard(m.n)}${m.src === 'draw' ? ' <small>if drawn</small>' : m.src === 'pending' ? ' <small>pending</small>' : ''}`, m.p, 'me')).join('') || '<p class="small muted">No being close to its pattern.</p>'}
      ${mt.map(t => meter(`${bmCard(t.t)} <small>${t.v} pt</small>`, t.p, 'me')).join('')}${f.pv && f.pv.me && (f.pv.me.task || f.pv.me.kill) ? `<p class="small">${f.pv.me.task ? `${bmCard(f.pv.me.taskBy)} could meet a ${f.pv.me.task}-point task` : `${bmCard(f.pv.me.killBy)} could destroy pieces worth ${f.pv.me.kill}`} from this board.</p>` : ''}`, 'me'));
  }
  // Two turns ahead.
  if (f.h && f.Ro >= 2) {
    const top = l => l.filter(t => (t.k != null && t.k <= 6) || (t.why && t.p >= .06)).sort((a, b) => b.p * b.v - a.p * a.v)[0];
    const row = (who, d, t, cls) => `<div class="wrow"><span class="warr ${d > .08 ? cls[0] : d < -.08 ? cls[1] : ''}">${d > .08 ? '▲' : d < -.08 ? '▼' : '•'}</span><span><b>${who}</b> ${d > .08 ? 'better set up than usual' : d < -.08 ? 'worse set up than usual' : 'set up as usual'}${t ? `<br><small>closest: ${bmCard(t.t)} (${t.why || (t.k === 0 ? 'met' : `${t.k} placement${t.k === 1 ? '' : 's'} away`)})</small>` : ''}</span></div>`;
    cards.push(card('Two turns ahead', row(op, f.h.o, top(f.plansO), ['bad', 'ok']) + row(me, f.h.m, top(f.plansM), ['ok', 'bad'])));
  }
  // The end of the game, and summon spots.
  cards.push(card('End of the game', CK.lastTurn ? '<div class="wbig">Last turn</div><p class="small">Only the final score counts.</p>'
    : info.endTrig ? `<div class="wbig">Already triggered</div><p class="small">${op} plays the last turn after this one.</p>`
    : f.trig ? `<div class="wbig">Triggered now</div><p class="small">${f.deckOut ? 'You draw your last card. ' : ''}${op} gets one last turn, then you get one more.</p>`
    : `<div class="wbig">${f.Rm} more turn${f.Rm === 1 ? '' : 's'}</div><p class="small">for you, ${f.Ro} for ${op} (estimate).</p>`));
  if (f.spMn != null && !CK.lastTurn && f.Rm !== 0) cards.push(card('Summon spots', `<div class="wvs"><div><span class="wbig">${f.spMn}</span><small>${me}</small></div><span class="muted">vs</span><div><span class="wbig">${Math.round(f.spOn * 10) / 10}</span><small>${op} (weighted)</small></div></div><p class="small">Places your cards could be summoned from now, against the cards they might hold.</p>`));
  return `${decided}<div class="wgrid">${cards.join('')}</div>`;
}
function bmResultHTML(r, info, actual) {
  bmW = r.W || {}; bmFin = r.final || null;
  const b = r.best, f = b.f, me = CK.me || 'You', op = CK.opp || 'the opponent';
  const confWord = r.conf >= .8 ? 'high' : r.conf >= .6 ? 'medium' : 'low';
  const task = t => `${bmCard(t.t)} ${t.why ? `(${t.why}: ${bmPct(t.p)})` : t.k == null ? `<span class="muted">(needs beings or upgrades: about ${bmPct(t.p)})</span>` : t.k === 0 ? '(already met on the board)' : t.k <= 3 ? `(${t.k} placement${t.k === 1 ? '' : 's'} away: ${bmPct(t.p)})` : t.k >= 20 ? `(blocked by enemy pieces, needs beings: ${bmPct(t.p)})` : `(${t.k} placements away: ${bmPct(t.p)})`}`;
  const away = c => c <= 0 ? 'ready' : `about ${Math.ceil(c)} action${Math.ceil(c) === 1 ? '' : 's'} away`;
  // A legend's pattern by what it still lacks on the board (upgraded pieces can't come from a placement action).
  const gapTxt = q => { const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, n = q.e + q.x, a = [q.hu ? `${pl(q.hu, 'piece')} upgraded` : '', q.h - q.hu ? pl(q.h - q.hu, 'more upgraded piece') : '', n ? pl(n, 'more piece') : ''].filter(Boolean);
    return a.length ? `needs ${a.join(' and ')}` : 'pattern already on the board'; };
  const legTxt = l => `${bmCard(l.n)} (${l.gap ? gapTxt(l.gap) : away(l.cost)}: ${bmPct(l.p / (l.ph || 1))}${l.ph < 1 ? " if they hold it" : ""})`;
  // Factor table for the best plan.
  const legNow = v => Object.values(CK.board).filter(x => x === v).length, killed = legNow(-3) - f.counts.oL, made = f.counts.mL - legNow(3);
  const facts = [
    ...(killed > 0 || made > 0 ? [`<li><b>Legendary pieces:</b> ${[made > 0 ? `you gain ${made} (+${made} point${made === 1 ? '' : 's'})` : '', killed > 0 ? `the opponent loses ${killed} (−${killed} for them)` : ''].filter(Boolean).join(' and ')}.</li>`] : []),
    `<li><b>Score after the turn:</b> ${esc(me)} ${f.me} – ${f.op} ${esc(op)}${f.claim ? ` (claiming ${bmCard(f.claim)} for ${f.claimV})` : ''}.</li>`,
    `<li><b>End of the game:</b> ${CK.lastTurn ? 'this is the last turn.' : info.endTrig ? `already triggered${CK.endTrigTurn ? ` on turn ${CK.endTrigTurn}` : ''}, so nothing this turn can trigger it again (drawing your last card included); the opponent plays the last turn after this one.` : f.trig ? `triggered by this move${f.deckOut ? ' (you draw your last card)' : ''}: the opponent gets one last turn, then you get one more.` : `not triggered; about ${f.Rm} more turn${f.Rm === 1 ? '' : 's'} for you and ${f.Ro} for the opponent expected.`}</li>`,
    `<li><b>Tasks on offer afterwards</b> and the opponent's chance to claim each next turn: ${f.oppTasks.map(task).join('; ') || 'none'}${f.claim && info.next ? ` (${bmCard(info.next)} comes up because of your claim)` : ''}.</li>`,
    `<li><b>Opponent's legends:</b> ${f.pLeg < .02 ? 'nothing looks close.' : `about a ${bmPct(f.pLeg)} chance they summon one next turn${f.oppLegs.filter(l => l.p >= .01).length ? `; closest: ${f.oppLegs.filter(l => l.p >= .01).slice(0, 3).map(legTxt).join(', ')}` : ''}.`}${f.teO && f.pTEo >= .01 && !f.oppLegs.slice(0, 3).some(l => l.n === 'Time Elemental' && l.p >= .01) ? ` ${bmCard('Time Elemental')} (if they hold it: ${bmPct(f.teO.ph)}) is ${f.teO.gap ? gapTxt(f.teO.gap) : away(f.teO.cost)}: about ${bmPct(f.pTEo)} next turn.` : ''}${f.oppPend ? ` Their pending being ${bmCard(f.oppPend.n)} is ${f.oppPend.cost <= 0 ? 'ready to summon' : away(f.oppPend.cost)}.` : ''}</li>`,
    `<li><b>Opponent's flare:</b> ${f.pf ? `${bmPct(f.pf)} of the flares they might hold would be usable (after this move you have ${f.counts.mn - f.counts.on >= 0 ? `${f.counts.mn - f.counts.on} more` : `${f.counts.on - f.counts.mn} fewer`} pieces and ${f.counts.mu - f.counts.ou >= 0 ? `${f.counts.mu - f.counts.ou} more` : `${f.counts.ou - f.counts.mu} fewer`} upgraded pieces than them).` : 'no flare usable: you are not far enough ahead in pieces or upgraded pieces.'}</li>`,
    ...(f.h && f.Ro >= 2 ? [bmPlansLine(f)] : []),
    f.Rm === 0 ? '<li><b>Your next turn:</b> none: the game ends after the opponent\'s last turn.</li>' : `<li><b>Your next turn:</b> ${f.mine.filter(m => m.p >= .05).slice(0, 3).map(m => m.gap ? `${bmCard(m.n)} (${gapTxt(m.gap)})` : `${bmCard(m.n)}${m.src === 'draw' ? ' (if drawn)' : m.src === 'pending' ? ' (pending)' : ''} ${away(m.cost)}`).join(', ') || 'no being close to its pattern'}${f.myTasks.filter(t => t.p >= .15).length ? `; tasks within reach: ${f.myTasks.filter(t => t.p >= .15).map(t => bmCard(t.t)).join(', ')}` : ''}${f.myFl ? '; your flare should be usable' : ''}.${bmPvMine(f.pv)}</li>`,
    ...(f.pv ? [bmPvOpp(f.pv)] : []),
    ...(f.thr ? [bmThreat(f)] : []),
    ...(f.al ? [`<li><b>${bmCard('Everfrost Sentinel')}:</b> downgraded this turn, so the opponent has 1 less action on their next turn (in real games their next turn then scored about half as many task points and summoned a legend a quarter as often).</li>`] : []),
    ...(f.spMn != null ? [`<li><b>Summon spots:</b> your cards in hand could be summoned from ${f.spMn} place${f.spMn === 1 ? '' : 's'} right now; the cards the opponent might hold, from about ${Math.round(f.spOn * 10) / 10} (weighted by the chance they hold each). More places = more ways to use them next turn.</li>`] : []),
  ];
  const alts = r.alts.slice(0, 4);
  const altHTML = alts.map(a => `<li><div><b>${bmPct(a.P)}</b> · ${esc(bmPlanText(a, false))}</div><ul class="small">${bmWhy(b, a).map(l => `<li>${esc(l.charAt(0).toUpperCase() + l.slice(1))}</li>`).join('') || '<li>Nearly the same: the difference is small.</li>'}</ul>
    <details class="cksolw"><summary>Steps</summary>${ckSolutionHTML(a.trace, {})}</details></li>`).join('');
  // Considerations that could make this not the best move.
  const cav = [];
  if (!info.peek) cav.push(`The opponent's hand is unknown: it is treated as 3 of the ${info.oppPoolSize} ${esc(info.oppSchool)} cards not yet seen and 2 of the ${info.legPoolSize} legends not yet summoned, and their flare as any of the other ${info.flares.length}.`);
  else cav.push("This uses the opponent's real hand and flare from the replay: not information you had at the table.");
  const readyO = f.oppBeings.filter(l => l.cost <= 1).map(l => l.n);
  if (readyO.length && !info.peek) cav.push(`If the opponent holds ${readyO.slice(0, 3).map(bmCard).join(' or ')}, its pattern is (nearly) on the board after this move.`);
  if (f.pLeg >= .15) cav.push(`A legend of theirs looks within reach (${bmPct(f.pLeg)}); a move that breaks its pattern may be worth more if you think they hold it.`);
  if (f.pf >= .4) cav.push(`Your lead in pieces makes many flares usable for the opponent (${bmPct(f.pf)}).`);
  if (!f.trig && !CK.lastTurn && !info.endTrig && r.alts.some(a => a.f.trig)) cav.push('A move that triggers the end of the game was rated lower; that depends on how many points each side is expected to score per turn (about 1).');
  if (f.trig && r.alts.some(a => !a.f.trig)) cav.push('Triggering the end gives the opponent one last turn; if they can score a lot in one turn (a legend, a 3-point task), the margin may not hold.');
  if (f.flareKept && CK.flare >= 0) cav.push('Your flare is kept for later.');
  if (r.sameVariants > 1) cav.push(`${r.sameVariants} versions of this plan (different squares) rate almost the same; the one shown is the highest.`);
  if (!r.complete) cav.push(`Not every way to play this turn was looked at: the search went through ${Math.round(r.nodes / 1e3).toLocaleString()}k positions before it ${r.nodes >= r.limit ? `reached its limit of ${r.limit / 1e6}M` : 'ran out of time'} (the total number of ways to play the turn isn't known, only that it is larger). A bigger search setting looks at more.`);
  if (r.final && !r.final.last) cav.push('The hands tried are random picks from the cards the opponent could still hold, and each reply is searched only up to a limit. One that could not be settled counts as a win for them 1 time in 4, as in real games.');
  if (!r.final) cav.push('It looks two turns ahead only through set-ups (how often similar ones turned into points in real games), not by playing out the next turns. For the best positions it previews one summon of each card (yours, and those the opponent might hold) on the board the move leaves, with at most one placement first, as if that board stayed unchanged; it does not play out the opponent\'s turn in between. Time Elemental\'s extra turn is searched when you can summon it this turn.');
  return `<div class="bm">
    ${info.doneSoFar ? `<div class="bmmid small"><b>Started mid-turn.</b> ${esc(me)} had already played this turn (these are not part of the suggestion):<ol>${info.doneSoFar.map(l => `<li>${esc(l.charAt(0).toUpperCase() + l.slice(1))}</li>`).join('')}</ol>The suggestion below is only for the rest of the turn: ${CK.actions} action${CK.actions === 1 ? '' : 's'} left${CK.done && CK.done.du ? ', discard action already used' : ''}. The score after the turn counts the whole turn.</div>` : ''}
    ${bmFinalHTML(r, me, op)}${bmCompareHTML(r, info, actual)}
    <p class="small">${r.final && r.final.last ? '' : `<span class="bmconf ${confWord} bmconfs" title="How sure the suggestion is that this plan beats the next best one (${bmPct(r.gap)} estimated win chance ahead of it)">Confidence <b>${bmPct(r.conf)}</b> (${confWord})</span> `}Estimated win chance after this move: <b>${bmPct(b.P)}</b>${alts[0] ? `; next best plan ${bmPct(alts[0].P)}` : ''}. Rated ${r.evaluated} end positions in detail out of ${r.ends.toLocaleString()} (${r.plans} different plans); ${r.complete ? `every way to play the turn was looked at (${Math.round(r.nodes / 1e3).toLocaleString()}k positions)` : `${Math.round(r.nodes / 1e3).toLocaleString()}k positions searched in ${Math.round(r.ms / 1e3)} s (${bmStopText(r)}), not every way to play the turn: a bigger search may find more`}.</p>
    <h4>Why</h4>${bmWhyCards(r, info, actual)}<details class="cksolw"><summary>All the details</summary><ul class="small">${facts.join('')}</ul></details>
    ${alts.length ? `<details class="cksolw bmaltw"><summary>Compared with other plans (${alts.length})</summary><ol class="bmalts">${altHTML}</ol></details>` : ''}
    <details class="bmcav"><summary><b>Things that could make it not the best move</b></summary><ul class="small">${cav.map(c => `<li>${c}</li>`).join('')}</ul></details>
  </div>`;
}
