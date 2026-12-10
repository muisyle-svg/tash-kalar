/* Task checker page (#/checker): set up a position and ask whether a task can be claimed, or a being summoned, this turn.
   The search runs in a Web Worker (assets/solver.js) and only ever answers yes / no, never how. */
const CK_KEY = 'tk-checker';
const CK_SCHOOLS = ['Imperial', 'Highland', 'Sylvan', 'Everfrost', 'Nethervoid', 'Etherweave'];
const CK_LIMITS = [['Quick', 500000], ['Normal', 2000000], ['Thorough', 8000000]];
// Squares: key "x,y" (x = column 1–9 = A–I, y = BGA row from the top); shown as letter + (10 − y).
const ckName = k => { const [x, y] = k.split(',').map(Number); return 'ABCDEFGHI'[x - 1] + (10 - y); };
const ckKeyOf = name => { const m = /^\s*([A-Ia-i])\s*([1-9])\s*$/.exec(name || ''); if (!m) return null; const k = `${'ABCDEFGHI'.indexOf(m[1].toUpperCase()) + 1},${10 - +m[2]}`; return RP_ON(...k.split(',').map(Number)) ? k : null; };
// Who is who: the player to move is "you". Names and colours come from the loaded game; a hand-made position has you in blue.
const ckMeCls = () => CK.me === 'Furf' ? 'p-Furf' : 'p-Alex', ckOppCls = () => CK.me === 'Furf' ? 'p-Alex' : 'p-Furf';
const ckMeName = () => CK.me || 'You', ckOppName = () => CK.opp || 'Opponent';
const ckMeHTML = (you = true) => `<span class="ckwho ${ckMeCls()}"><span class="ckdot ${ckMeCls()}"></span>${esc(ckMeName())}${CK.me && you ? ' <span class="ckyou">you</span>' : ''}</span>`;
const ckOppHTML = () => `<span class="ckwho ${ckOppCls()}"><span class="ckdot ${ckOppCls()}"></span>${esc(ckOppName())}${CK.opp ? ' <span class="ckyou opp">opponent</span>' : ''}</span>`;
function ckBrushesHTML() {
  const b = (v, l) => `<button class="ghost ${CK.brush === v ? 'on' : ''}" data-brush="${v}" title="${esc(typeof v === 'number' && v < 0 ? ckOppName() : ckMeName())} ${l.toLowerCase()}">${(CK.art ? ckPieceArt : ckPiece)(v)}<span>${l}</span></button>`;
  return `<div class="ckbrushes" role="toolbar" aria-label="Piece to place">
    <div class="ckbrow ${ckMeCls()}">${ckMeHTML()}${b(1, 'Common')}${b(2, 'Heroic')}${b(3, 'Legendary')}${CK.school === 'Nethervoid' ? b('gw', 'Gateway') : ''}</div>
    <div class="ckbrow ${ckOppCls()}">${ckOppHTML()}${b(-1, 'Common')}${b(-2, 'Heroic')}${b(-3, 'Legendary')}${b(0, 'Empty')}</div></div>`;
}
// The cards in a player's discard pile that matter to effects (warps, frozen effects, Shadow Twins), from the replay.
function ckDiscOf(st, p, school) {
  const deck = ckCards(school), pile = (st.discPile && st.discPile[p]) || [];
  return [...new Set(pile.filter(n => deck.includes(n) && (() => { const k = allCards().find(x => x.name === n); return k && (/🌀|❄/.test(k.effect || '') || /Shadow Twin/.test(n)); })()))];
}
function ckDefault() { return { oppDeck: '', me: '', opp: '', endTrig: false, game: null, turn: null, loadedSig: '', lastTurn: false, board: {}, gateway: null, school: 'Imperial', hand: ['', '', ''], legends: ['', ''], pending: '', frozen: '', discard: [], mot: 0, done: null, midStep: 0, flare: -1, actions: 2, first: false, tasks: [], summon: '', summonSq: '', killLeg: false, legend: false, endgame: false, lead: false, reach: false, reachPts: 9, together: false, offer: ['', '', ''], next: '', myPoints: 0, oppPoints: 0, oppPending: false, deck: '', limit: 2000000, brush: 1, from: null, art: false, oppSkin: '', mySkin: '' }; }
let CK = null, ckWorker = null;
// When set (the combined game analysis page), ckRender draws only the turn checks and the best move into this element.
let CK_EMBED = null; // a function on the combined game analysis page: it gets the panels' HTML and places them
const $o = q => document.querySelector(q) || {};

async function pageChecker(arg, arg2, arg3) {
  CK_EMBED = null;
  CK = Object.assign(ckDefault(), store.get(CK_KEY, {}));
  // #/checker/<game>/<turn>[/<card>]: with a card, the goal is set to summoning it and destroying an enemy legend with its effect.
  if (arg && arg2) { if (await ckLoadGame(+arg, +arg2) && arg3) { CK.summon = decodeURIComponent(arg3); CK.killLeg = true; ckSave(); } history.replaceState(null, '', '#/checker'); }
  // A turn loaded earlier and left unchanged is loaded again from the game, so it picks up anything the loader learned since
  // (e.g. the discard pile, added 2026-12-09); the goals set on it are kept.
  else if (CK.game != null && CK.turn != null && ckPristine()) {
    const keep = {}; for (const k of ['summon', 'summonSq', 'killLeg', 'legend', 'endgame', 'lead', 'reach', 'reachPts', 'together', 'tasks', 'limit', 'bmLimit']) if (k in CK) keep[k] = CK[k];
    if (await ckLoadGame(CK.game, CK.turn)) { Object.assign(CK, keep); ckSave(); }
  }
  ckRender();
}
const ckStateHTML = () => CK.game == null ? '' : ckPristine() ? '<span class="tag ok" title="Unchanged from the game: Show how and the best move suggestion are available">unchanged</span>' : '<span class="tag" title="Edited: Show how and the best move suggestion are not available">edited</span> <button class="ghost cklink" id="ckReset" title="Reload this turn as it was in the game">reset</button>';
const ckSave = () => { if (!CK_EMBED) store.set(CK_KEY, CK); else store.set('tk-az-opts', { ...store.get('tk-az-opts', {}), limit: CK.limit, bmLimit: CK.bmLimit }); const el = document.getElementById('ckState'); if (el) el.innerHTML = ckStateHTML(); if (typeof bmSync === 'function') bmSync(); const sb = document.getElementById('ckScore'); if (sb) sb.outerHTML = ckScoreboard();
  for (const [id, f] of [['ckTurnLine', ckTurnLineHTML], ['ckSc-me', () => ckScoreSideHTML('me')], ['ckSc-opp', () => ckScoreSideHTML('opp')]]) { const e = document.getElementById(id); if (e) e.outerHTML = f(); } };
// Scoreboard: whose turn it is and the score right now (tasks + legendary pieces on the board − 2 for a pending being).
// Pieces of the scoreboard for the Game analysis page: the turn line (who plays, turn, tags, who leads) and each side's score + deck.
function ckScoreNums() {
  let mL = 0, oL = 0; for (const v of Object.values(CK.board)) { if (v === 3) mL++; else if (v === -3) oL++; }
  const myPend = CK.school === 'Etherweave' && CK.pending;
  return { mL, oL, myPend, me: (+CK.myPoints || 0) + mL - (myPend ? 2 : 0), op: (+CK.oppPoints || 0) + oL - (CK.oppPending ? 2 : 0) };
}
function ckScoreSideHTML(side) {
  const n = ckScoreNums(), me = side === 'me', d = me ? CK.deck : CK.oppDeck, l = me ? n.mL : n.oL, pd = me ? n.myPend : CK.oppPending;
  const why = `${+(me ? CK.myPoints : CK.oppPoints) || 0} from tasks + ${l} legendary piece${l === 1 ? '' : 's'}${pd ? ' − 2 for a pending being' : ''}`;
  return `<span class="ckhsc" id="ckSc-${side}" title="${why}"><span><span class="big">${me ? n.me : n.op}</span><small> pts</small></span><small>${d === '' || d == null ? 'deck: ?' : `${d} card${+d === 1 ? '' : 's'} left in deck`}</small></span>`;
}
function ckTurnLineHTML() {
  const n = ckScoreNums(), a = CK.me || 'You', b = CK.opp || 'Opponent', ca = CK.me ? `p-${CK.me}` : 'p-Alex';
  const lead = n.me > n.op ? `${esc(a)} ${CK.me ? 'leads' : 'lead'} by ${n.me - n.op}` : n.op > n.me ? `${esc(b)} leads by ${n.op - n.me}` : 'Tied';
  const trigTxt = CK.endTrigTurn ? ` on turn ${CK.endTrigTurn}${CK.endTrigBy ? `: ${CK.endTrigBy} plays the last turn` : ''}` : '';
  const tags = [CK.midStep ? `mid-turn (${CK.actions} action${CK.actions === 1 ? '' : 's'} left)` : '', CK.first ? 'first turn' : '', CK.endTrig ? (CK.lastTurn ? `last turn of the game (end triggered${trigTxt})` : `end of the game triggered${trigTxt}`) : CK.lastTurn ? 'last turn of the game' : ''].filter(Boolean);
  return `<div class="ckturn" id="ckTurnLine"><span class="ckdot ${ca}"></span><b class="${ca}">${esc(a)}</b> to play${CK.turn && CK.game != null ? ` <span class="muted">· turn ${CK.turn}</span>` : ''}${tags.map(t => ` <span class="tag${/triggered|last turn/.test(t) ? ' trig' : ''}">${esc(t)}</span>`).join('')}<span class="ckleadl">${lead}</span></div>`;
}

function ckScoreboard() {
  let mL = 0, oL = 0; for (const v of Object.values(CK.board)) { if (v === 3) mL++; else if (v === -3) oL++; }
  const myPend = CK.school === 'Etherweave' && CK.pending, me = (+CK.myPoints || 0) + mL - (myPend ? 2 : 0), op = (+CK.oppPoints || 0) + oL - (CK.oppPending ? 2 : 0);
  const a = CK.me || 'You', b = CK.opp || 'Opponent', ca = CK.me ? `p-${CK.me}` : 'p-Alex', cb = CK.opp ? `p-${CK.opp}` : 'p-Furf';
  const lead = me > op ? `${esc(a)} ${CK.me ? 'leads' : 'lead'} by ${me - op}` : op > me ? `${esc(b)} leads by ${op - me}` : 'Tied';
  const deckTxt = d => d === '' || d == null ? 'deck: ?' : `${d} card${+d === 1 ? '' : 's'} left in deck`;
  const why = (n, t, l, pd) => `${n} from tasks + ${l} legendary piece${l === 1 ? '' : 's'}${pd ? ' − 2 for a pending being' : ''}`;
  const trigTxt = CK.endTrigTurn ? ` on turn ${CK.endTrigTurn}${CK.endTrigBy ? `: ${CK.endTrigBy} plays the last turn` : ''}` : '';
  const tags = [CK.midStep ? `mid-turn (${CK.actions} action${CK.actions === 1 ? '' : 's'} left)` : '', CK.first ? 'first turn' : '', CK.endTrig ? (CK.lastTurn ? `last turn of the game (end triggered${trigTxt})` : `end of the game triggered${trigTxt}`) : CK.lastTurn ? 'last turn of the game' : ''].filter(Boolean);
  return `<div class="panel ckscore" id="ckScore">
    <div class="ckturn"><span class="ckdot ${ca}"></span><b class="${ca}">${esc(a)}</b> ${CK.me ? 'to play' : 'to play (you)'}${CK.turn && CK.game != null ? ` <span class="muted">· turn ${CK.turn}</span>` : ''}${tags.map(t => ` <span class="tag${/triggered|last turn/.test(t) ? ' trig' : ''}">${esc(t)}</span>`).join('')}</div>
    <div class="ckpts"><span class="ckside" title="${why(+CK.myPoints || 0, 0, mL, myPend)}"><span><b class="${ca}">${esc(a)}</b>${CK.me ? ' <span class="ckyou">you</span>' : ''} <span class="big">${me}</span></span><small>${deckTxt(CK.deck)}</small></span><span class="muted">–</span><span class="ckside r" title="${why(+CK.oppPoints || 0, 0, oL, CK.oppPending)}"><span><span class="big">${op}</span> <b class="${cb}">${esc(b)}</b></span><small>${deckTxt(CK.oppDeck)}</small></span><span class="ckleadl">${lead}</span></div>
  </div>`;
}

function ckCards(school) { const d = S.cards.decks.find(x => x.name === school); return d ? d.cards.map(c => c.name) : []; }
function ckCounts() { let mn = 0, mu = 0, on = 0, ou = 0; for (const v of Object.values(CK.board)) { if (v > 0) { mn++; if (v > 1) mu++; } else if (v < 0) { on++; if (v < -1) ou++; } } return { mn, mu, on, ou }; }
function ckPos() {
  const hand = [...CK.hand, ...CK.legends].filter(Boolean);
  return { board: CK.board, gateway: CK.gateway, hand, ...(CK.mot ? { mot: CK.mot } : {}), pending: CK.school === 'Etherweave' ? CK.pending || null : null, frozen: CK.school === 'Everfrost' ? CK.frozen || null : null,
    discard: CK.discard, flare: CK.flare, actions: CK.actions, first: CK.first, ...(CK.done ? { done: CK.done } : {}),
    offer: CK.offer.filter(Boolean), myPoints: +CK.myPoints || 0, oppPoints: +CK.oppPoints || 0, oppPending: !!CK.oppPending, lastTurn: !!CK.lastTurn, deck: CK.deck === '' || CK.deck == null ? null : +CK.deck };
}

// Simple-view piece colours follow the players (Alex blue, Furf orange); a hand-made position has you in blue.
const ckCol = v => (v > 0) === (CK.me !== 'Furf') ? 'var(--alex)' : 'var(--furf)';
function ckBoardSVG(bd = CK.board, mk = null) {
  const edit = !mk;
  const size = 432, cell = size / 9, R = new Set(RP_RED), G = new Set(RP_GREEN);
  let out = `<svg viewBox="-16 0 ${size + 16} ${size + 18}" class="rpboard ckboard" role="img" aria-label="Board editor">`;
  for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${size + 13}" text-anchor="middle" font-size="11" fill="var(--muted)">${'ABCDEFGHI'[i - 1]}</text><text x="-8" y="${(9 - i + .5) * cell + 4}" text-anchor="middle" font-size="11" fill="var(--muted)">${i}</text>`;
  for (let r = 1; r <= 9; r++) for (let c = 1; c <= 9; c++) {
    if (!RP_ON(c, r)) continue;
    const k = `${c},${r}`, x = (c - 1) * cell, y = (r - 1) * cell, v = bd[k] || 0;
    const fill = R.has(k) ? '#e3a596' : G.has(k) ? '#b9d6a3' : ((c + r) % 2 ? '#efe3cf' : '#e8dac2');
    out += `<g ${edit ? `data-k="${k}" style="cursor:pointer"` : ''}><title>${ckName(k)}</title><rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${fill}"/>`;
    if (mk && mk[k]) out += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="none" stroke="${mk[k] === 'kill' ? '#b23a3a' : '#1f2328'}" stroke-width="2.5"/>`;
    if (edit && CK.summonSq === k) out += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="none" stroke="#1f2328" stroke-width="2.5" stroke-dasharray="5 3"/>`;
    if (edit && CK.gateway === k) out += `<rect x="${x + 3}" y="${y + 3}" width="${cell - 6}" height="${cell - 6}" rx="4" fill="none" stroke="#6b3fa0" stroke-width="3" stroke-dasharray="4 3"/>`;
    if (v) {
      const cx = x + cell / 2, cy = y + cell / 2, rad = cell * .34, col = ckCol(v), rank = Math.abs(v);
      if (rank === 3) out += `<circle cx="${cx}" cy="${cy}" r="${rad + 5}" fill="#d9a520" stroke="#fff" stroke-width="2"/>`;
      out += `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${col}" stroke="#fff" stroke-width="2"/>`;
      if (rank === 2) out += `<circle cx="${cx}" cy="${cy}" r="${rad * .45}" fill="none" stroke="#fff" stroke-width="2.5"/>`;
      if (rank === 3) out += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">L</text>`;
    }
    out += '</g>';
  }
  return out + '</svg>';
}
const ckPiece = v => `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">${v === 0 ? '<rect x="3" y="3" width="16" height="16" rx="3" fill="#efe3cf" stroke="#cfc8b9"/>' : v === 'gw' ? '<rect x="3" y="3" width="16" height="16" rx="3" fill="none" stroke="#6b3fa0" stroke-width="2.5" stroke-dasharray="3 2"/>'
  : `${Math.abs(v) === 3 ? '<circle cx="11" cy="11" r="10" fill="#d9a520"/>' : ''}<circle cx="11" cy="11" r="7.5" fill="${ckCol(v)}" stroke="#fff" stroke-width="1.5"/>${Math.abs(v) === 2 ? '<circle cx="11" cy="11" r="3.4" fill="none" stroke="#fff" stroke-width="2"/>' : ''}`}</svg>`;

/* Artwork view: same page and data, drawn with the board, piece and card art (see art.js). */
const CK_SKINS = ['Northern', 'Southern', 'Highland', 'Sylvan', 'Everfrost', 'Nethervoid', 'Etherweave'];
const ckMySkin = () => CK.school === 'Imperial' ? (CK.mySkin === 'Southern' ? 'Southern' : 'Northern') : CK.school;
const ckOppSkin = () => CK.oppSkin && CK.oppSkin !== ckMySkin() ? CK.oppSkin : CK_SKINS.find(k => k !== ckMySkin() && k !== 'Southern');
function ckBoardArtSVG(bd = CK.board, mk = null) {
  const edit = !mk;
  const size = 432, cell = size / 9, k0 = cell / 47.6;
  let out = `<svg viewBox="-42 -24 ${size + 66} ${size + 66}" class="rpboard art ckboard" role="img" aria-label="Board editor"><image href="img/board_hf.jpg" x="${-18 * k0}" y="${-18 * k0}" width="${466 * k0}" height="${466 * k0}"/>`;
  for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${size + 36}" text-anchor="middle" font-size="11">${'ABCDEFGHI'[i - 1]}</text><text x="-30" y="${(9 - i + .5) * cell + 4}" text-anchor="middle" font-size="11">${i}</text>`;
  for (let r = 1; r <= 9; r++) for (let c = 1; c <= 9; c++) {
    if (!RP_ON(c, r)) continue;
    const k = `${c},${r}`, x = (c - 1) * cell, y = (r - 1) * cell, v = bd[k] || 0;
    out += `<g ${edit ? `data-k="${k}" style="cursor:pointer"` : ''}><title>${ckName(k)}</title><rect class="hot" x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4"/>`;
    if (mk && mk[k]) out += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="none" stroke="${mk[k] === 'kill' ? '#ff6b5a' : '#fff'}" stroke-width="3"/>`;
    if (edit && CK.summonSq === k) out += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="none" stroke="#fff" stroke-width="2.5" stroke-dasharray="5 3"/>`;
    if (edit && CK.gateway === k) out += `<rect x="${x + 3}" y="${y + 3}" width="${cell - 6}" height="${cell - 6}" rx="4" fill="none" stroke="#c9a2ff" stroke-width="3" stroke-dasharray="4 3"/>`;
    if (v) out += artPieceSVG(x + cell / 2, y + cell / 2, cell * .86, v > 0 ? ckMySkin() : ckOppSkin(), Math.abs(v) - 1);
    out += '</g>';
  }
  return out + '</svg>';
}
const ckPieceArt = v => v === 0 || v === 'gw' ? ckPiece(v) : `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">${artPieceSVG(12, 12, 24, v > 0 ? ckMySkin() : ckOppSkin(), Math.abs(v) - 1)}</svg>`;
// A card slot: the chosen card's art, or an empty "+" box. Clicking opens the picker.
function ckSlot(kind, i, name, empty) {
  const deck = ckMySkin();
  return `<button type="button" class="ckslot ${kind === 'offer' || kind === 'next' ? 'task' : ''} ${name ? '' : 'empty'}" data-slot="${kind}" data-i="${i}" aria-label="${name ? esc(name) + ' (change)' : esc(empty)}">${name ? artHTML(name, deck) || `<span>${esc(name)}</span>` : `<span>＋<br>${esc(empty)}</span>`}</button>`;
}
// Slot kinds: [CK field, options, label for an empty slot].
function ckSlotDef(kind) {
  const cards = ckCards(CK.school), eff = n => (allCards().find(x => x.name === n) || {}).effect || '';
  return {
    hand: ['hand', cards, 'Hand card'], leg: ['legends', S.cards.legends.map(c => c.name), 'Legend'],
    pend: ['pending', cards.filter(n => /🌀/.test(eff(n))), 'Pending being'], frozen: ['frozen', cards.filter(n => /❄/.test(eff(n))), 'Frozen effect'],
    flare: ['flare', S.cards.flares.map((f, i) => `Flare #${i + 1}`), 'Flare'], offer: ['offer', S.cards.tasks.map(t => t.name), 'Task on offer'], next: ['next', S.cards.tasks.map(t => t.name), 'Next task'],
  }[kind];
}
function ckSlotGet(kind, i) { const [f] = ckSlotDef(kind); if (kind === 'flare') return CK.flare < 0 ? '' : `Flare #${CK.flare + 1}`; return Array.isArray(CK[f]) ? CK[f][i] || '' : CK[f] || ''; }
function ckSlotSet(kind, i, name) {
  const [f] = ckSlotDef(kind);
  if (kind === 'offer') return ckSetOffer(i, name);
  if (kind === 'flare') CK.flare = name ? +name.replace(/\D/g, '') - 1 : -1; else if (Array.isArray(CK[f])) CK[f][i] = name; else CK[f] = name;
}
// Changing a task on offer keeps its tick: a ticked task replaced by another leaves the new one ticked.
function ckSetOffer(i, name) {
  const old = CK.offer[i], was = old && CK.tasks.includes(old);
  CK.offer[i] = name;
  if (was && !CK.offer.includes(old)) CK.tasks = CK.tasks.filter(t => t !== old);
  if (was && name && !CK.tasks.includes(name)) CK.tasks.push(name);
}
function ckPick(kind, i) {
  const [f, opts, label] = ckSlotDef(kind), cur = ckSlotGet(kind, i), taken = kind === 'next' ? CK.offer.filter(Boolean) : Array.isArray(CK[f]) ? CK[f].filter((x, j) => x && j !== i) : [];
  const el = document.createElement('div'); el.className = 'ckpick'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Choose ' + label);
  el.innerHTML = `<div class="ckpick-in panel"><div class="ckpick-h"><b>Choose: ${esc(label.toLowerCase())}</b><span><button class="ghost" data-pick="">Empty slot</button> <button class="ghost" data-close>Close</button></span></div>
    <div class="ckpick-g ${kind === 'offer' || kind === 'next' ? 'task' : ''}">${opts.filter(n => !taken.includes(n)).map(n => `<button type="button" class="ckslot ${kind === 'offer' || kind === 'next' ? 'task' : ''} ${n === cur ? 'on' : ''}" data-pick="${esc(n)}" title="${esc(n)}">${artHTML(n, ckMySkin()) || esc(n)}<small>${esc(n)}</small></button>`).join('')}</div></div>`;
  const close = () => { el.remove(); document.removeEventListener('keydown', key); }, key = e => { if (e.key === 'Escape') close(); };
  el.onclick = e => {
    if (e.target === el || e.target.closest('[data-close]')) return close();
    const b = e.target.closest('[data-pick]'); if (!b) return;
    ckSlotSet(kind, i, b.dataset.pick); close(); ckSave(); ckRender();
  };
  document.addEventListener('keydown', key); document.body.appendChild(el);
}

// Flare status: which halves are usable on the current board, drawn as two cards (green = usable now).
function ckFlareSlot() {
  const st = ckFlareState(), html = ckSlot('flare', 0, ckSlotGet('flare', 0), 'Flare');
  if (!st) return html;
  const on = st.up || st.low;
  return `<div class="ckflslot ${on ? 'on' : ''}">${html}<span class="ckflb">${st.up && st.low ? 'Both usable' : st.up ? 'Upper usable' : st.low ? 'Lower usable' : 'Not usable'}</span></div>`;
}
function ckFlareState() {
  if (CK.flare < 0) return null;
  const f = S.cards.flares[CK.flare], c = ckCounts(), u = c.ou - c.mu, t = c.on - c.mn;
  return { f, u, t, up: u >= f.heroic, low: t >= f.total };
}
function ckFlareLine() {
  const st = ckFlareState(); if (!st) return '<span class="muted">No flare in hand.</span>';
  const { f, u, t, up, low } = st, opp = esc(ckOppName());
  const half = (name, on, now, need, what, eff) => `<div class="ckfh ${on ? 'on' : ''}">
      <div class="ckfh-h"><b>${name}</b><span class="ckfh-s">${on ? '✓ Usable now' : `Not yet: ${need - now} more`}</span></div>
      <div class="ckfh-m" title="${opp} is ${now} ${what} ahead; ${need} needed"><i style="width:${Math.max(0, Math.min(100, now / need * 100))}%"></i></div>
      <div class="small muted">Needs ${opp} ${need}+ ${what} (now ${now >= 0 ? `${now} ahead` : `${-now} behind`})</div>
      <div class="ckfh-e">${esc(eff)}</div></div>`;
  return `<div class="ckfhead"><b>Flare #${CK.flare + 1}</b> <span class="tag ${up || low ? 'ok' : ''} ckfsum">${up && low ? 'Both halves usable' : up ? 'Upper half usable' : low ? 'Lower half usable' : 'Not usable yet'}</span></div>
    <div class="ckfh2">${half('Upper', up, u, f.heroic, 'upgraded pieces', f.heroic_effect)}${half('Lower', low, t, f.total, 'pieces', f.total_effect)}</div>
    ${up || low ? '' : '<p class="small muted">The checker still tries it after every action, in case your moves or destroyed pieces make it usable.</p>'}`;
}

function ckRender() {
  const sel = (id, opts, val, blank = '—') => `<select id="${id}">${blank != null ? `<option value="">${blank}</option>` : ''}${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
  const cards = ckCards(CK.school), legends = S.cards.legends.map(c => c.name), c = ckCounts();
  const discOpts = cards.filter(n => { const k = allCards().find(x => x.name === n); return /🌀|❄/.test(k.effect || '') || /Shadow Twin/.test(n); });
  const games = S.games.filter(g => g.exact && g.table).sort((a, b) => b.n - a.n);
  const groups = {}; for (const t of S.cards.tasks) (groups[t.type] = groups[t.type] || []).push(t);
  const summonOpts = [...new Set([...CK.hand, ...CK.legends, CK.school === 'Etherweave' ? CK.pending : ''].filter(Boolean))];
  const offTicked = CK.tasks.filter(t => !CK.offer.includes(t)).length;
  const taskOpts = S.cards.tasks.map(t => t.name);
  const offerHTML = CK.art
    ? `<div class="ckslots task ckoffer">${[0, 1, 2].map(i => `<div class="ckoff">${ckSlot('offer', i, CK.offer[i], 'Task on offer')}${CK.offer[i] ? `<label class="cktick"><input type="checkbox" data-offtick="${i}" ${CK.tasks.includes(CK.offer[i]) ? 'checked' : ''}> Check</label>` : ''}</div>`).join('')}
        <div class="ckoff next">${ckSlot('next', 0, CK.next, 'Next task')}<span class="small muted" title="Comes on offer after a task is claimed; it cannot be claimed this turn">Next up</span></div></div>`
    : `<div class="ckoffer simple">${[0, 1, 2].map(i => `<label class="ckoff"><input type="checkbox" data-offtick="${i}" ${CK.offer[i] && CK.tasks.includes(CK.offer[i]) ? 'checked' : ''} ${CK.offer[i] ? '' : 'disabled'} aria-label="Check this task">${sel('ckOffer' + i, taskOpts, CK.offer[i])}</label>`).join('')}
        <label class="ckoff next"><span class="cksp"></span>${sel('ckNext', taskOpts, CK.next)}<span class="small muted">next up (not on offer yet)</span></label></div>`;
  const otherTasks = Object.entries(groups).map(([type, ts]) => [type, ts.filter(t => !CK.offer.includes(t.name))]).filter(([, ts]) => ts.length);
  const colHTML = `      <div class="ckcol"><div class="panel">
        <h3 style="margin-top:0">Check this turn</h3>
        <div class="small muted" style="margin-bottom:4px">Tasks on offer: tick the ones to check</div>
        ${offerHTML}
        <details class="ckother" ${offTicked ? 'open' : ''}><summary class="small">Tasks not on offer${offTicked ? ` <span class="tag">${offTicked} ticked</span>` : ''}</summary>
          <div class="cktasks ${CK.art ? 'art' : ''}">${otherTasks.map(([type, ts]) => `<div><div class="small muted">${esc(type)}</div>${ts.map(t => CK.art ? `<label class="cktaskart" title="${esc(t.name)}"><input type="checkbox" data-task="${esc(t.name)}" ${CK.tasks.includes(t.name) ? 'checked' : ''}>${artHTML(t.name)}<span class="sr">${esc(t.name)}</span></label>` : `<label><input type="checkbox" data-task="${esc(t.name)}" ${CK.tasks.includes(t.name) ? 'checked' : ''}>${esc(t.name)}</label>`).join('')}</div>`).join('')}</div></details>
        <div class="small muted" style="margin:10px 0 4px">Other goals</div>
        <div class="controls ckgoals"><label>Summon ${sel('ckSummon', summonOpts, CK.summon, '(no being)')}</label><label>on square <input id="ckSq" placeholder="any" style="width:60px" value="${CK.summonSq ? ckName(CK.summonSq) : ''}"></label><label title="Counts if the being destroys an enemy legendary piece, either by being summoned on top of it or with its effect. With no being chosen, any being counts (any legend if 'summon any legend' is ticked too)."><input type="checkbox" id="ckKillLeg" ${CK.killLeg ? 'checked' : ''}> and destroy an enemy legend with it</label></div>
        <div class="ckchecks" style="margin:6px 0 0"><label><input type="checkbox" id="ckLegend" ${CK.legend ? 'checked' : ''}>Summon any legend</label><label><input type="checkbox" id="ckEnd" ${CK.endgame ? 'checked' : ''}>Trigger the end of the game</label><label><input type="checkbox" id="ckLead" ${CK.lead ? 'checked' : ''}>${CK.lastTurn ? 'Win the game (including tiebreakers)' : 'Take the lead'}</label><label><input type="checkbox" id="ckReach" ${CK.reach ? 'checked' : ''}>Reach <input type="number" id="ckReachPts" min="1" max="30" value="${CK.reachPts ?? 9}" style="width:3.5em"> points</label></div>
        <div class="ckchecks ckmode" style="margin:10px 0 0"><label><input type="radio" name="ckMode" value="0" ${CK.together ? '' : 'checked'}>Each goal separately</label><label title="Only one task can be claimed per turn, so each ticked task is checked together with all the other goals."><input type="radio" name="ckMode" value="1" ${CK.together ? 'checked' : ''}>All in the same turn <span class="small muted">(one check per ticked task)</span></label></div>
        <div class="controls" style="margin:10px 0 0"><button id="ckGo">Check</button><button class="ghost" id="ckStop" hidden>Stop</button>
          <label class="small">Search ${sel('ckLimit', CK_LIMITS.map(([l, n]) => [n, `${l} (${n / 1e6}M positions)`]), CK.limit, null)}</label></div>
        <div id="ckOut"></div>
      </div>
      ${bmPanelHTML()}</div>`;
  const boardPanel = `<div class="panel">
        ${ckBrushesHTML()}
        <div id="ckBoard">${CK.art ? ckBoardArtSVG() : ckBoardSVG()}</div>
        <div class="ckbinfo small muted"><span>Click a square to put the chosen piece there (again to clear it). ${CK.art ? `${esc(ckMeName())}${CK.me ? "'s" : 'r'} pieces are ${ckMySkin()}, ${esc(CK.opp ? CK.opp + "'s" : "the opponent's")} ${ckOppSkin()}.` : ''} Pieces on the board: <b class="${ckMeCls()}">${esc(ckMeName())}</b> ${c.mn} (${c.mu} upgraded), <b class="${ckOppCls()}">${esc(ckOppName())}</b> ${c.on} (${c.ou} upgraded).</span><span class="ckbtns">${CK.game != null ? '<button class="ghost" id="ckResetBd" title="Put the position back as it was in the game at this point">Reset</button>' : ''}<button class="ghost" id="ckClear">Clear board</button></span></div>
      </div>`;
  const cardsPanel = `<div class="panel ckmine ${ckMeCls()}">
        <h3 style="margin-top:0">${CK.me ? `${ckMeHTML(false)}<span class="ckh">'s cards</span> <span class="ckyou ${ckMeCls()}">you</span>` : 'Your cards'}${CK_EMBED ? ckScoreSideHTML('me') : ''}</h3>
        <div class="ckform">
          <label>School ${sel('ckSchool', CK_SCHOOLS, CK.school, null)}${CK.art && CK.school === 'Imperial' ? ` <span class="small muted">art</span> ${sel('ckMySkin', [['Northern', 'Northern'], ['Southern', 'Southern']], ckMySkin(), null)}` : ''}${CK.art ? ` <span class="small muted">${CK.opp ? esc(CK.opp) + "'s" : "opponent's"} pieces</span> ${sel('ckOppSkin', CK_SKINS.filter(k => k !== ckMySkin()), ckOppSkin(), null)}` : ''}</label>
          ${CK.art ? `<div><div class="ckslots">${[0, 1, 2].map(i => ckSlot('hand', i, CK.hand[i], 'Hand card')).join('')}${[0, 1].map(i => ckSlot('leg', i, CK.legends[i], 'Legend')).join('')}${CK.school === 'Etherweave' ? ckSlot('pend', 0, CK.pending, 'Pending being') : ''}${CK.school === 'Everfrost' ? ckSlot('frozen', 0, CK.frozen, 'Frozen effect') : ''}${ckFlareSlot()}</div><span class="small muted">Click a card to change it.</span></div>` : `<label>Hand ${[0, 1, 2].map(i => sel('ckHand' + i, cards, CK.hand[i])).join(' ')}</label>
          <label>Legends ${[0, 1].map(i => sel('ckLeg' + i, legends, CK.legends[i])).join(' ')}</label>
          ${CK.school === 'Etherweave' ? `<label>Pending being ${sel('ckPend', cards.filter(n => /🌀/.test((allCards().find(x => x.name === n) || {}).effect || '')), CK.pending)}</label>` : ''}
          ${CK.school === 'Everfrost' ? `<label>Frozen effect in play ${sel('ckFrozen', cards.filter(n => /❄/.test((allCards().find(x => x.name === n) || {}).effect || '')), CK.frozen)}</label>` : ''}
          <label>Flare ${sel('ckFlare', S.cards.flares.map((f, i) => [i, `Flare #${i + 1}`]), CK.flare < 0 ? '' : CK.flare, 'none')}</label>`}
          <div class="small ckflare" id="ckFlareLine">${ckFlareLine()}</div>
          ${discOpts.length ? `<details class="ckdisc" ${CK.discard.length ? 'open' : ''}><summary class="small">Discard pile${CK.discard.length ? ` (${CK.discard.length})` : ''} <span class="muted">· only cards that matter to effects</span></summary><div class="ckchecks">${discOpts.map(n => `<label><input type="checkbox" data-disc="${esc(n)}" ${CK.discard.includes(n) ? 'checked' : ''}>${esc(n)}</label>`).join('')}</div></details>` : ''}
        </div>
        <h3>Turn and score</h3>
        <div class="ckform">
          <div class="cknum"><span></span><b class="small ${ckMeCls()}">${esc(ckMeName())}${CK.me ? ' (you)' : ''}</b><b class="small ${ckOppCls()}">${esc(ckOppName())}</b>
            <span>Points from tasks</span><input id="ckMyPts" type="number" min="0" max="30" value="${CK.myPoints}" aria-label="Your points from tasks"><input id="ckOppPts" type="number" min="0" max="30" value="${CK.oppPoints}" aria-label="Opponent's points from tasks">
            <span>Cards left in deck</span><input id="ckDeck" type="number" min="0" max="30" placeholder="?" value="${CK.deck}" aria-label="Cards left in your deck"><input id="ckOppDeck" type="number" min="0" max="30" placeholder="?" value="${CK.oppDeck}" aria-label="Cards left in the opponent's deck">
            <span>Actions this turn</span><input id="ckAct" type="number" min="0" max="9" value="${CK.actions}" aria-label="Actions this turn"><span></span></div>
          <div class="ckchecks"><label><input type="checkbox" id="ckFirst" ${CK.first ? 'checked' : ''}> My first turn (no warp effects)</label>
            <label title="A tie in points goes to more upgraded pieces, then to more pieces on the board"><input type="checkbox" id="ckLast" ${CK.lastTurn ? 'checked' : ''}> Last turn of the game</label>
            <label><input type="checkbox" id="ckOppPend" ${CK.oppPending ? 'checked' : ''}> ${CK.opp ? `<b class="${ckOppCls()}">${esc(CK.opp)}</b>` : 'Opponent'} has a pending being (−2)</label></div>
          <p class="small muted" style="margin:0">Points on the board (legendary pieces, −2 for a pending being) come from the position.</p>
        </div>
      </div>`;
  const assumeHTML = `<details class="panel small"><summary><b>What the checker assumes</b></summary>
        <ul>
          <li>Only this turn counts: Time Elemental's extra turn and cards drawn at the end of the turn are not used.</li>
          <li>Only one task can be claimed per turn. With "All in the same turn", each ticked task is checked on its own together with every other goal ticked.</li>
          <li>Tasks are checked at the end of the turn; destroyed pieces count when they are the opponent's (converting counts, Titan's do not; Gate of Oblivion and Deathbringer count extra).</li>
          <li>Piece supply: 17 common/heroic and 3 legendary pieces each, minus those on the board. Effects that need a piece fail when none is left.</li>
          <li>The Bomb explodes when you take your next action. Distance counts diagonal steps as 1. Centaur Spearman hits the first piece beyond him in his direction.</li>
          <li>The game ends when either player has 9 or more points at the end of your turn (the task you claim this turn counts), or when you draw the last card of your deck.</li>
          <li>Scores (end of game, take the lead, reach X points) are worked out at the end of the turn: task points + 1 per legendary piece on the board − 2 for a pending Etherweave being. The best task you could claim (from the tasks on offer, or the task goal ticked) is counted. Taking the lead means strictly ahead, except on the last turn of the game, where it means winning the game: a tie in points goes to the player with more upgraded pieces (heroic or legendary) on the board, and if that is tied too, to the player with more pieces on the board. Every tied game in the site's data ended this way. A tie on all three does not count as a win.</li>
          <li>"Not possible" means every sequence was tried. If the search limit is reached first, it says it could not tell.</li>
          <li>The next task is shown for reference only: it cannot be claimed this turn.</li>
        </ul>
      </details>`;
  // The combined game analysis page lays the parts out itself.
  if (typeof CK_EMBED === 'function') { CK_EMBED({ boardPanel, cardsPanel, colHTML, assumeHTML }); ckWire(); return; }
  const top = `<h1>Task checker</h1>
  <p class="muted ckintro">Load a turn from a game or set up a position, then check whether a task, a summon or another goal can be done this turn. The checker tries every legal sequence and answers yes or no; for a turn loaded from a game and left unchanged it can also show how.</p>
  ${ckGameBar(games)}
  ${ckScoreboard()}`;
  $('#app').innerHTML = `${top}
  <div class="ckgrid ${CK.art ? 'art' : ''}">
    <div>${boardPanel}</div>
    <div class="ckright">${cardsPanel}
${colHTML}
      ${assumeHTML}
    </div>
  </div>`;
  ckWire();
}

function ckWire() {
  const games = S.games.filter(g => g.exact && g.table).sort((a, b) => b.n - a.n);
  const rerender = () => { ckSave(); ckRender(); };
  for (const b of document.querySelectorAll('[data-brush]')) b.onclick = () => { const v = b.dataset.brush; CK.brush = v === 'gw' ? 'gw' : +v; rerender(); };
  $o('#ckBoard').onclick = e => {
    const g = e.target.closest('[data-k]'); if (!g) return; const k = g.dataset.k, cur = CK.board[k] || 0;
    if (CK.brush === 'gw') { if (cur > 0 && cur < 3) CK.gateway = CK.gateway === k ? null : k; else toast('The Gateway must be one of your common or heroic pieces.'); }
    else { const v = cur === CK.brush ? 0 : CK.brush; if (v) CK.board[k] = v; else delete CK.board[k]; if (CK.gateway === k && !(v > 0 && v < 3)) CK.gateway = null; }
    CK.from = null; rerender();
  };
  $o('#ckClear').onclick = () => { CK.board = {}; CK.gateway = null; CK.from = null; rerender(); };
  $o('#ckSchool').onchange = e => { CK.school = e.target.value; CK.hand = ['', '', '']; CK.pending = ''; CK.frozen = ''; CK.discard = []; rerender(); };
  for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { CK.art = b.dataset.view === '1'; rerender(); };
  for (const b of document.querySelectorAll('[data-slot]')) b.onclick = () => ckPick(b.dataset.slot, +b.dataset.i);
  if ($('#ckMySkin')) $o('#ckMySkin').onchange = e => { CK.mySkin = e.target.value; rerender(); };
  if ($('#ckOppSkin')) $o('#ckOppSkin').onchange = e => { CK.oppSkin = e.target.value; rerender(); };
  [0, 1, 2].forEach(i => { if ($('#ckHand' + i)) $('#ckHand' + i).onchange = e => { CK.hand[i] = e.target.value; rerender(); }; });
  [0, 1].forEach(i => { if ($('#ckLeg' + i)) $('#ckLeg' + i).onchange = e => { CK.legends[i] = e.target.value; rerender(); }; });
  if ($('#ckPend')) $o('#ckPend').onchange = e => { CK.pending = e.target.value; rerender(); };
  if ($('#ckFrozen')) $o('#ckFrozen').onchange = e => { CK.frozen = e.target.value; ckSave(); };
  for (const cb of document.querySelectorAll('[data-disc]')) cb.onchange = () => { CK.discard = [...document.querySelectorAll('[data-disc]:checked')].map(x => x.dataset.disc); ckSave(); };
  if ($('#ckFlare')) $o('#ckFlare').onchange = e => { CK.flare = e.target.value === '' ? -1 : +e.target.value; ckSave(); $('#ckFlareLine').innerHTML = ckFlareLine(); };
  $o('#ckAct').onchange = e => { CK.actions = Math.max(0, Math.min(9, +e.target.value || 0)); ckSave(); };
  $o('#ckFirst').onchange = e => { CK.first = e.target.checked; if (CK.first) { CK.actions = 1; $('#ckAct').value = 1; } ckSave(); };
  const tick = (name, on) => { CK.tasks = CK.tasks.filter(t => t !== name); if (on) CK.tasks.push(name); ckSave(); };
  for (const cb of document.querySelectorAll('[data-task]')) cb.onchange = () => { tick(cb.dataset.task, cb.checked); const n = CK.tasks.filter(t => !CK.offer.includes(t)).length, s = document.querySelector('.ckother summary'); if (s) s.innerHTML = `Tasks not on offer${n ? ` <span class="tag">${n} ticked</span>` : ''}`; };
  for (const cb of document.querySelectorAll('[data-offtick]')) cb.onchange = () => { const n = CK.offer[+cb.dataset.offtick]; if (n) tick(n, cb.checked); };
  if ($('#ckNext')) $o('#ckNext').onchange = e => { CK.next = e.target.value; ckSave(); };
  $o('#ckSummon').onchange = e => { CK.summon = e.target.value; ckSave(); };
  $o('#ckKillLeg').onchange = e => { CK.killLeg = e.target.checked; ckSave(); };
  $o('#ckLegend').onchange = e => { CK.legend = e.target.checked; ckSave(); };
  $o('#ckEnd').onchange = e => { CK.endgame = e.target.checked; ckSave(); };
  $o('#ckLead').onchange = e => { CK.lead = e.target.checked; ckSave(); };
  $o('#ckReach').onchange = e => { CK.reach = e.target.checked; ckSave(); };
  $o('#ckReachPts').oninput = e => { CK.reachPts = Math.max(1, +e.target.value || 1); if (!CK.reach) { CK.reach = true; $('#ckReach').checked = true; } ckSave(); };
  for (const r of document.querySelectorAll('[name=ckMode]')) r.onchange = () => { CK.together = $('[name=ckMode]:checked').value === '1'; ckSave(); };
  $o('#ckMyPts').onchange = e => { CK.myPoints = Math.max(0, +e.target.value || 0); ckSave(); };
  $o('#ckOppPts').onchange = e => { CK.oppPoints = Math.max(0, +e.target.value || 0); ckSave(); };
  $o('#ckOppPend').onchange = e => { CK.oppPending = e.target.checked; ckSave(); };
  $o('#ckLast').onchange = e => { CK.lastTurn = e.target.checked; rerender(); };
  $o('#ckOppDeck').onchange = e => { CK.oppDeck = e.target.value === '' ? '' : Math.max(0, +e.target.value || 0); ckSave(); };
  $o('#ckDeck').onchange = e => { CK.deck = e.target.value === '' ? '' : Math.max(0, +e.target.value || 0); ckSave(); };
  [0, 1, 2].forEach(i => { if ($('#ckOffer' + i)) $('#ckOffer' + i).onchange = e => { ckSetOffer(i, e.target.value); rerender(); }; });
  // "reset" next to the edited tag reloads the turn as it was in the game.
  // Reset: reload the loaded position (the turn start, or the step it was loaded from) as it was in the game.
  const resetPos = () => { if (CK.game != null && CK.turn != null) { const keep = { art: CK.art, limit: CK.limit, bmLimit: CK.bmLimit }; ckGoto(CK.game, CK.turn, CK.at ?? null).then(() => { if (CK.art !== keep.art) { Object.assign(CK, keep); ckRender(); } }); } };
  const st = $('#ckState'); if (st) st.onclick = e => { if (e.target.closest('#ckReset')) resetPos(); };
  $o('#ckResetBd').onclick = resetPos;
  $o('#ckSq').onchange = e => { const v = e.target.value.trim(); const k = v ? ckKeyOf(v) : ''; if (v && !k) { toast('Write a square like E5 (column A–I, row 1–9).'); e.target.value = ''; } CK.summonSq = k || ''; rerender(); };
  $o('#ckLimit').onchange = e => { CK.limit = +e.target.value; ckSave(); };
  if ($('#ckGame')) ckWireGameBar(games);
  $o('#ckGo').onclick = ckRun;
  if ($('#bmGo')) $o('#bmGo').onclick = bmRun;
  if ($('#bmLimit')) $o('#bmLimit').onchange = e => { CK.bmLimit = +e.target.value; ckSave(); };
  $o('#ckStop').onclick = () => { if (ckWorker) ckWorker.terminate(); ckWorker = null; $('#ckGo').disabled = false; $('#ckStop').hidden = true; const r = document.querySelector('#ckOut .run'); if (r) r.innerHTML = '<span class="muted">stopped</span>'; };
}

/* Copy the position at the start of turn `t` of game `n` (from the replay data), seen from the player to move. */
/* Game bar: pick a game (or step to the previous/next one) and scrub through its turns; each change loads that turn. */
const CK_STEPS = new Map();
async function ckSteps(g) {
  if (CK_STEPS.has(g.n)) return CK_STEPS.get(g.n);
  const [log, raw] = [await loadLog(g.table), await loadRaw(g.table)];
  const steps = log && raw ? buildReplay(g, raw, log) : null; CK_STEPS.set(g.n, steps); return steps;
}
const ckTurns = steps => { const out = []; for (const x of steps || []) if (x.p && !out.some(o => o[0] === x.turn)) out.push([x.turn, x.p]); return out; };
function ckGameBar(games) {
  const n = CK.game ?? store.get('tk-ck-game', games[0] && games[0].n), steps = CK_STEPS.get(n), turns = ckTurns(steps);
  const ti = Math.max(0, turns.findIndex(x => x[0] === CK.turn)), cur = turns[ti], g = games.find(x => x.n === n);
  const state = `<span id="ckState">${ckStateHTML()}</span>`;
  return `<div class="panel ckgame">
    <div class="ckgame-g"><button class="ghost" id="ckGPrev" title="Previous game (Shift+←)" aria-label="Previous game">‹</button>
      <select id="ckGame" aria-label="Game">${games.map(x => `<option value="${x.n}" ${x.n === n ? 'selected' : ''}>Game ${x.n}${x.date ? ' · ' + esc(x.date) : ''}${x.winner ? ' · ' + esc(x.winner) + ' won' : ''}</option>`).join('')}</select>
      <button class="ghost" id="ckGNext" title="Next game (Shift+→)" aria-label="Next game">›</button>${g ? ` <a class="small" href="#/game/${n}">replay</a>` : ''}</div>
    ${turns.length ? `<div class="ckgame-t"><button class="ghost" id="ckTPrev" title="Previous turn (←)" aria-label="Previous turn">◀</button>
      <input type="range" id="ckTurnR" min="0" max="${turns.length - 1}" value="${ti}" aria-label="Turn">
      <button class="ghost" id="ckTNext" title="Next turn (→)" aria-label="Next turn">▶</button>
      <span id="ckTurnL" class="ckturnl">${CK.game === n && cur ? `Turn ${cur[0]} of ${turns[turns.length - 1][0]} · <b class="p-${cur[1]}">${cur[1]}</b> to play` : ''}</span> ${CK.game === n ? state : ''}</div>`
      : `<div class="ckgame-t small muted">Loading turns…</div>`}
    <div class="ckview" role="group" aria-label="View"><button class="ghost ${CK.art ? '' : 'on'}" data-view="0">Simple</button><button class="ghost ${CK.art ? 'on' : ''}" data-view="1">Artwork</button></div>
  </div>`;
}
async function ckGoto(n, t, at = null) { if (await ckLoadGame(n, t, at)) { ckRender(); return true; } return false; }
function ckWireGameBar(games) {
  const n = +$('#ckGame').value, g = games.find(x => x.n === n);
  // Fetch the turn list for the selected game if it is not cached yet.
  if (g && !CK_STEPS.has(n)) ckSteps(g).then(() => { if ($('#ckGame') && +$('#ckGame').value === n) ckRender(); });
  const turns = () => ckTurns(CK_STEPS.get(+$('#ckGame').value));
  const gameAt = d => { const i = games.findIndex(x => x.n === +$('#ckGame').value) + d; return games[i]; };
  const openGame = async x => { if (!x) return; const st = await ckSteps(x), ts = ckTurns(st); if (!ts.length) { toast('This game has no full data to load from.'); return; } await ckGoto(x.n, ts[0][0]); };
  $('#ckGame').onchange = () => openGame(games.find(x => x.n === +$('#ckGame').value));
  $('#ckGPrev').onclick = () => openGame(gameAt(1)); $('#ckGNext').onclick = () => openGame(gameAt(-1));
  const r = $('#ckTurnR'); if (!r) return;
  const at = i => { const ts = turns(); return ts[Math.max(0, Math.min(ts.length - 1, i))]; };
  r.oninput = () => { const ts = turns(), x = at(+r.value); $('#ckTurnL').innerHTML = `Turn ${x[0]} of ${ts[ts.length - 1][0]} · <b class="p-${x[1]}">${x[1]}</b> to play`; };
  r.onchange = () => ckGoto(+$('#ckGame').value, at(+r.value)[0]);
  $('#ckTPrev').onclick = () => ckGoto(+$('#ckGame').value, at(+r.value - 1)[0]);
  $('#ckTNext').onclick = () => ckGoto(+$('#ckGame').value, at(+r.value + 1)[0]);
}
// Keys: ← → previous/next turn, Shift+← → previous/next game (not while typing in a field).
document.addEventListener('keydown', e => {
  if (!/^#\/checker/.test(location.hash) || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  if (e.target.closest && e.target.closest('input,select,textarea,.ckpick')) return;
  const b = e.shiftKey ? (e.key === 'ArrowLeft' ? '#ckGPrev' : '#ckGNext') : (e.key === 'ArrowLeft' ? '#ckTPrev' : '#ckTNext');
  if ($(b)) { e.preventDefault(); $(b).click(); }
});

// Can a check start from step j of a game? Only between actions: not while a summon's, flare's, warp's or frozen effect is still resolving
// (the next step of the same turn has to start something new).
function ckCleanAt(steps, j) {
  const s = steps[j], nx = steps[j + 1]; if (!s || !nx || !nx.p || !s.p || nx.turn !== s.turn) return true;
  const h = (nx.desc[0] || {}).how || ''; return h === '' || h === 'placement action' || h === 'discard action';
}
// What the player to move has already done this turn up to step `at`: actions used/gained, the discard action, enemy pieces destroyed
// (by rank; converting counts, Titan's don't) and beings summoned (for the destroy / summoning tasks).
function ckDoneSoFar(steps, i, at, p, o) {
  const d = { d: [0, 0, 0], sm: [0, 0, 0, 0, 0], du: 0 }, R = new Set(RP_RED), G = new Set(RP_GREEN), RK = ['common', 'heroic', 'legendary'];
  let used = 0;
  const re = new RegExp(`(?:destroyed|converted) ${o}'s (?:[^()]*?\\((common|heroic|legendary)\\)|(common|heroic|legendary) piece)`, 'g');
  for (let k = i; k <= at; k++) {
    for (const it of steps[k].desc) {
      if (it.p !== p) continue; const h = it.how || '', tx = it.text || '';
      if (h === 'placement action') used++;
      else if (h === 'discard action') { used++; d.du = 1; }
      else if (h === '' && / summoned /.test(tx)) used++;
      if (/gained an action/.test(tx)) used--;
      if (/\blos[te]s? an action/.test(tx)) used++;
      if (!/^Titan/.test(h)) for (const m of tx.matchAll(re)) d.d[RK.indexOf(m[1] || m[2])]++;
    }
    for (const m of steps[k].marks || []) if (m[0] === 'summon' && steps[k].p === p) {
      d.sm[0]++; if (R.has(m[1])) d.sm[1]++; if (G.has(m[1])) d.sm[2]++; if (R.has(m[1]) || G.has(m[1])) d.sm[3]++; if (S.cards.legends.some(l => l.name === m[2])) d.sm[4]++;
    }
  }
  d.used = used; d.n = at - i + 1; return d;
}
async function ckLoadGame(n, t, at = null) {
  const g = S.games.find(x => x.n === n); if (!g || !g.table) { toast('Game not found.'); return false; }
  const steps = await ckSteps(g); if (!steps) { toast('This game has no full data to load from.'); return false; }
  const i = steps.findIndex(x => x.turn === t && x.p);
  if (i < 1) { toast(`Game ${n} has no turn ${t}.`); return false; }
  if (at != null && (at < i - 1 || steps[at].turn !== (at === i - 1 ? steps[i - 1].turn : t))) at = null;
  const mid = at != null && at >= i, st = steps[mid ? at : i - 1], p = steps[i].p, school = fam((steps.school && steps.school[p]) || (g.decks && g.decks[p]) || 'Imperial');
  const board = {}; for (const [k, v] of st.board) board[k] = (v.p === p ? 1 : -1) * (v.rank + 1);
  const hand = st.hand[p] || [], isLeg = c => S.cards.legends.some(l => l.name === c), deck = ckCards(school);
  const beings = hand.filter(c => deck.includes(c)), legs = hand.filter(isLeg), fl = hand.find(c => /^Flare/.test(c));
  const firstTurn = !steps.slice(0, i).some(x => x.p === p), o = PEOPLE.find(q => q !== p);
  // Points from tasks = score − legendary pieces on the board + 2 back for a pending being.
  const legs2 = q => [...st.board.values()].filter(v => v.p === q && v.rank === 2).length, pend = q => !!(st.pending && st.pending[q]);
  const taskPts = q => st.score && st.score[q] != null ? st.score[q] - legs2(q) + (pend(q) ? 2 : 0) : 0;
  const offer = (st.tasks || []).filter(x => S.cards.tasks.some(k => k.name === x));
  // The end is triggered before this turn; the player who triggered it ("X will play the last turn") takes the game's last turn.
  const trig = steps.slice(0, i).flatMap(x => x.desc.map(d => d.text || '')).filter(d => /end of the game has been triggered/i.test(d));
  const trigStep = steps.slice(0, i).find(x => x.desc.some(d => /end of the game has been triggered/i.test(d.text || ''))), trigBy = trigStep ? (/(\w+) will play the last turn/.exec(trigStep.desc.map(d => d.text).join(' ')) || [])[1] || trigStep.p : null;
  Object.assign(CK, { board, school, hand: [0, 1, 2].map(k => beings[k] || ''), legends: [0, 1].map(k => legs[k] || ''), flare: fl ? +fl.replace(/\D/g, '') - 1 : -1,
    pending: (st.pending && st.pending[p]) || '', frozen: ((st.frozen && st.frozen[p]) || [])[0] || '', discard: ckDiscOf(st, p, school), mot: st.stasis && st.stasis[p] && st.pending && st.pending[p] === 'Merchant of Time' ? (st.stasis[p].p === p ? 1 : -1) * (st.stasis[p].rank + 1) : 0, gateway: st.gateway && st.board.get(st.gateway) && st.board.get(st.gateway).p === p ? st.gateway : null,
    ...(() => { const base = firstTurn && steps.slice(0, i).every(x => !x.p) ? 1 : 2; if (!mid) return { actions: base, done: null, midStep: 0 }; const dn = ckDoneSoFar(steps, i, at, p, o); return { actions: Math.max(0, base - dn.used), done: { d: dn.d, sm: dn.sm, du: dn.du }, midStep: dn.n }; })(), first: firstTurn, tasks: offer.slice(), offer: [0, 1, 2].map(k => offer[k] || ''), next: st.nextTask || '', myPoints: taskPts(p), oppPoints: taskPts(o), oppPending: pend(o), lastTurn: trig.some(d => d.includes(`${p} will play the last turn`)), me: p, opp: o, endTrig: trig.length > 0,
    endTrigTurn: trigStep ? trigStep.turn : null, endTrigBy: trigBy, deck: st.deckLeft && st.deckLeft[p] != null ? st.deckLeft[p] : '', oppDeck: st.deckLeft && st.deckLeft[o] != null ? st.deckLeft[o] : '', legend: false, endgame: false, lead: false, reach: false, summon: '', summonSq: '', killLeg: false, from: `game ${n}, turn ${t}${mid ? ' (mid-turn)' : ''} (${p} to play)`,
    mySkin: (steps.school && steps.school[p]) || '', oppSkin: (steps.school && steps.school[o]) || (g.decks && g.decks[o]) || '' });
  CK.game = n; CK.turn = t; CK.at = mid ? at : null; if (!CK_EMBED) { store.set('tk-ck-game', n); store.set('tk-ck-turn', t); }
  CK.loadedSig = ckSig(); ckSave(); return true;
}

// The position as the solver sees it, for telling whether a loaded game position is still unchanged.
const ckSig = () => JSON.stringify(ckPos());
const ckPristine = () => !!CK.loadedSig && CK.loadedSig === ckSig();

/* The winning line, shown only for positions loaded from a game and not changed since. */
const CK_RANK = ['', 'common', 'heroic', 'legendary'];
const ckSqOf = i => `${i % 9 + 1},${Math.floor(i / 9) + 1}`;
const ckWho = v => v > 0 ? (CK.me ? `${CK.me}'s` : 'your') : (CK.opp ? `${CK.opp}'s` : "the opponent's");
const ckPc = v => `${ckWho(v)} ${CK_RANK[Math.abs(v)]} piece`;
// What changed on the board between two states, in words, plus squares to outline.
function ckDiff(a, b, sumSq, mv) {
  const out = [], mk = {}, gone = [], added = [], used = new Set();
  // A recorded move (one move per step) is named directly: the board alone can't show a piece moving onto one of the same side.
  if (mv && a[mv[0]] && b[mv[1]] === a[mv[0]] && !b[mv[0]]) { const [i, j, d] = mv, nm = i => ckName(ckSqOf(i));
    if (d && a[j] && Math.abs(d) > Math.abs(a[j])) out.push(`upgrade ${ckPc(a[j])} on ${nm(j)} to ${CK_RANK[Math.abs(d)]}`);
    out.push(`move ${ckPc(a[i])} from ${nm(i)} to ${nm(j)}${d ? `, destroying ${a[j] && Math.abs(d) > Math.abs(a[j]) ? 'it' : ckPc(d)}` : ''}`); mk[ckSqOf(i)] = 'move'; mk[ckSqOf(j)] = d ? 'kill' : 'move'; used.add(i); used.add(j); }
  for (let i = 0; i < 81; i++) if (a[i] !== b[i]) { if (a[i] && (!b[i] || Math.sign(b[i]) !== Math.sign(a[i]))) gone.push(i); if (b[i] && Math.sign(b[i]) !== Math.sign(a[i] || 0)) added.push(i); }
  const nm = i => ckName(ckSqOf(i));
  // Swaps, then moves (a piece leaves one square and the same piece arrives on another).
  for (const i of gone) for (const j of gone) if (i < j && !used.has(i) && !used.has(j) && a[i] === b[j] && a[j] === b[i]) { used.add(i); used.add(j); out.push(`${ckPc(a[i])} on ${nm(i)} swaps places with ${ckPc(a[j])} on ${nm(j)}`); mk[ckSqOf(i)] = mk[ckSqOf(j)] = 'move'; }
  for (const i of gone) { if (used.has(i) || b[i]) continue; const j = added.find(j => !used.has(j) && b[j] === a[i] && j !== sumSq); if (j == null) continue; used.add(i); used.add(j); out.push(`move ${ckPc(a[i])} from ${nm(i)} to ${nm(j)}${a[j] ? `, destroying ${ckPc(a[j])}` : ''}`); mk[ckSqOf(i)] = 'move'; mk[ckSqOf(j)] = a[j] ? 'kill' : 'move'; }
  for (let i = 0; i < 81; i++) {
    if (a[i] === b[i] || used.has(i)) continue; const k = ckSqOf(i);
    if (i === sumSq) { mk[k] = a[i] ? 'kill' : 'move'; if (a[i]) out.push(`summoned onto ${ckPc(a[i])} on ${nm(i)}, destroying it`); continue; }
    if (!a[i]) { out.push(`place ${ckPc(b[i])} on ${nm(i)}`); mk[k] = 'move'; }
    else if (!b[i]) { out.push(`destroy ${ckPc(a[i])} on ${nm(i)}`); mk[k] = 'kill'; }
    else if (Math.sign(a[i]) !== Math.sign(b[i])) { out.push(`${ckPc(a[i])} on ${nm(i)} becomes ${ckPc(b[i])}`); mk[k] = 'kill'; }
    else { out.push(`${Math.abs(b[i]) > Math.abs(a[i]) ? 'upgrade' : 'downgrade'} ${ckPc(a[i])} on ${nm(i)} to ${CK_RANK[Math.abs(b[i])]}`); mk[k] = 'move'; }
  }
  return { out, mk };
}
function ckLabel(lab) {
  const [k, x, y, z] = lab;
  if (k === 'summon') return `Summon ${x} on ${ckName(ckSqOf(y))}`;
  if (k === 'place') return `Place a common piece on ${ckName(ckSqOf(x))} (action)`;
  if (k === 'flare') return `Play Flare #${x + 1} (${y && z ? 'both halves' : y ? 'upper half' : 'lower half'})`;
  if (k === 'thaw') return `Thaw ${x}'s frozen effect`;
  if (k === 'warp') return `Play ${x}'s warp effect (${x} becomes your pending being)`;
  if (k === 'discard') return `Discard action: discard ${x}`;
  return k;
}
function ckSolutionHTML(tr, goal) {
  const st = tr.steps, groups = [];
  let cur = { head: 'Start of the turn', lines: [], b: st[0].b, mk: {} };
  for (let n = 1; n < st.length; n++) {
    const a = st[n - 1], b = st[n];
    if (b.lab) { groups.push(cur); cur = { head: ckLabel(b.lab), lines: [], b: b.b, mk: {} }; }
    const d = ckDiff(a.b, b.b, b.lab && b.lab[0] === 'summon' ? b.lab[2] : -1, b.lab ? null : b.mv);
    if (b.lab && b.lab[0] === 'summon') d.mk[ckSqOf(b.lab[2])] = d.mk[ckSqOf(b.lab[2])] || 'move';
    const card = !b.lab && a.eff.length ? a.eff[a.eff.length - 1].slice(1) : null;
    for (const l of d.out) cur.lines.push(l.charAt(0).toUpperCase() + l.slice(1) + (card && !l.startsWith("summoned") ? ` (${card})` : ''));
    if (b.act > a.act && !b.lab) cur.lines.push(`Gain ${b.act - a.act === 1 ? 'an action' : b.act - a.act + ' actions'}${card ? ` (${card})` : ''}`);
    Object.assign(cur.mk, d.mk); cur.b = b.b;
  }
  groups.push(cur);
  const bd = arr => { const o = {}; arr.forEach((v, i) => { if (v) o[ckSqOf(i)] = v; }); return o; };
  const board = g => CK.art ? ckBoardArtSVG(bd(g.b), g.mk) : ckBoardSVG(bd(g.b), g.mk);
  const e = tr.end, allMk = Object.assign({}, ...groups.slice(1).map(g => g.mk));
  return `<ol class="cksol">${groups.slice(1).map(g => `<li><div><b>${esc(g.head)}</b>${g.lines.length ? `<ul>${g.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</div><div class="cksolb">${board(g)}</div></li>`).join('')}
    <li class="end">${e ? ckEndHTML(e, board({ b: st[st.length - 1].b, mk: allMk })) : ''}</li></ol>`;
}

// The state at the end of the turn on the winning line: claim, scores, end-of-game trigger, board and what is left.
function ckEndHTML(e, boardSVG) {
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, diff = e.me - e.op;
  const why = [];
  if (e.me >= 9) why.push(`you have ${e.me} points (9 or more)`);
  if (e.op >= 9) why.push(`the opponent has ${e.op} points (9 or more)`);
  if (e.deckOut) why.push(`you draw your last card (${pl(e.draws, 'card')} to draw, ${e.deck} left in your deck)`);
  const deckLine = e.deck == null ? 'cards left in your deck not set' : `you draw ${pl(e.draws, 'card')}, ${pl(Math.max(0, e.deck - e.draws), 'card')} left in your deck after`;
  const c = e.counts, hand = e.hand.filter(Boolean);
  return `<b>End of the turn</b>
  <div class="ckend"><div>
    <p><b>Claim:</b> ${e.task ? `<span class="cn" data-card="${esc(e.task)}">${esc(e.task)}</span> (${pl(e.claim, 'point')})` : 'no task'}${e.offerMet.length > 1 ? ` <span class="small muted">(also met: ${e.offerMet.filter(t => t !== e.task).map(esc).join(', ')}; only one can be claimed)</span>` : ''}</p>
    <p><b>Score:</b></p><ul class="cksc">
      <li><span class="${ckMeCls()}">${esc(ckMeName())}</span>: <b>${e.me}</b> = ${e.myTasks} from tasks${e.claim ? ` + ${e.claim} for this task` : ''} + ${pl(e.mineL, 'legendary piece')}${e.myPend ? ' − 2 for your pending being' : ''}</li>
      <li><span class="${ckOppCls()}">${esc(ckOppName())}</span>: <b>${e.op}</b> = ${e.oppTasks} from tasks + ${pl(e.oppL, 'legendary piece')}${e.oppPend ? ' − 2 for their pending being' : ''}</li></ul>
    <p><b>Lead:</b> ${diff > 0 ? `${CK.me ? esc(CK.me) + ' leads' : 'you lead'} by ${pl(diff, 'point')}` : diff < 0 ? `${CK.opp ? esc(CK.opp) : 'the opponent'} leads by ${pl(-diff, 'point')}` : `tied; upgraded pieces ${c.mu} (${esc(ckMeName())}) to ${c.ou} (${esc(ckOppName())})`}</p>
    ${e.lastTurn ? `<p><b>Last turn of the game:</b> ${e.win ? '<span class="tag ok">you win</span>' : diff === 0 && c.mu === c.ou && c.mn === c.on ? 'a complete tie' : 'the opponent wins'}${diff === 0 ? (c.mu !== c.ou ? ' (decided on upgraded pieces)' : c.mn !== c.on ? ` (tied on points and upgraded pieces; decided on total pieces, ${c.mn} to ${c.on})` : ' (tied on points, upgraded pieces and total pieces)') : ''}.</p>` : ''}
    ${e.lastTurn ? '' : CK.endTrig ? `<p><b>End of the game:</b> <span class="tag ok">already triggered</span> before this turn${CK.endTrigTurn ? ` (turn ${CK.endTrigTurn})` : ''}: the opponent plays the last turn after this one${e.deckOut ? ` (you also draw your last card: ${pl(e.draws, 'card')} to draw, ${e.deck} left in your deck, which changes nothing once the end is triggered)` : ''}.</p>` : `<p><b>End of the game:</b> ${e.ends ? `<span class="tag ok">triggered</span> because ${why.join(' and ')}. The opponent gets one last turn, then you get one more.` : `not triggered (no one has 9 points; ${deckLine}).`}</p>`}
    <p><b>Board:</b> your ${pl(c.mn, 'piece')} (${c.mu} upgraded) · the opponent's ${c.on} (${c.ou} upgraded). Left in your supply: ${e.sup[0]} common/heroic, ${e.sup[1]} legendary.</p>
    <p><b>Left over:</b> ${pl(e.act, 'action')}; in hand ${hand.length ? hand.map(n => `<span class="cn" data-card="${esc(n)}">${esc(n)}</span>`).join(', ') : 'nothing'}${e.myPend ? `; pending being ${esc(e.myPend)}` : ''}${e.frozen ? `; frozen effect ${esc(e.frozen)}` : ''}${e.flare >= 0 ? `; Flare #${e.flare + 1} still in hand` : ''}.</p>
    ${e.met.length ? `<p><b>Tasks met at the end:</b> ${e.met.map(t => `${esc(t)}${e.offerMet.includes(t) ? '' : ' <span class="small muted">(not on offer)</span>'}`).join(', ')}</p>` : ''}
  </div><div class="cksolb end">${boardSVG}</div></div>`;
}

function ckRun() {
  let goals = [...CK.tasks.map(t => ({ task: t, label: `Claim ${t}` }))];
  if (CK.summon) goals.push({ summon: CK.summon, sq: CK.summonSq || null, ...(CK.killLeg ? { killLeg: true } : {}), label: `Summon ${CK.summon}${CK.summonSq ? ' on ' + ckName(CK.summonSq) : ''}${CK.killLeg ? ' and destroy an enemy legend with it' : ''}` });
  if (CK.killLeg && !CK.summon) goals.push({ killLeg: true, ...(CK.legend ? { legend: true } : {}), label: CK.legend ? 'Summon a legend that destroys an enemy legend' : 'Summon a being that destroys an enemy legend' });
  if (CK.legend && !(CK.killLeg && !CK.summon)) goals.push({ legend: true, label: 'Summon a legend' });
  if (CK.endgame) goals.push({ endgame: true, label: 'Trigger the end of the game' });
  if (CK.lead) goals.push({ lead: true, label: CK.lastTurn ? 'Win the game (take the lead; ties broken by upgraded pieces, then by total pieces)' : 'Take the lead' });
  if (CK.reach) goals.push({ points: CK.reachPts ?? 9, label: `Reach ${CK.reachPts ?? 9} points` });
  if (!goals.length) { $('#ckOut').innerHTML = '<p class="small muted">Tick at least one goal.</p>'; return; }
  // All in the same turn: only one task can be claimed per turn, so each ticked task becomes its own check together with every other goal.
  if (CK.together && goals.length > 1) {
    const lc = l => l.charAt(0).toLowerCase() + l.slice(1), tk = goals.filter(g => g.task), rest = goals.filter(g => !g.task);
    if (rest.length) {
      const base = Object.assign({}, ...rest.map(({ label, ...g }) => g)), lab = rest.map(g => lc(g.label)).join(' + ');
      goals = tk.length ? tk.map(t => ({ ...base, task: t.task, label: `All in one turn: ${lc(t.label)} + ${lab}` })) : [{ ...base, label: 'All in one turn: ' + lab }];
    }
  }
  const pos = ckPos();
  if (CK.summon && !pos.hand.includes(CK.summon) && pos.pending !== CK.summon) { $('#ckOut').innerHTML = '<p class="small bad">That being is not in your hand.</p>'; return; }
  if (ckWorker) ckWorker.terminate();
  const v = (([...document.scripts].map(s => s.src).find(s => /app\.js\?v=/.test(s)) || '').match(/v=(\d+)/) || [])[1] || Date.now();
  ckWorker = new Worker('assets/solver.js?v=' + v);
  const trace = ckPristine();
  $('#ckOut').innerHTML = `<ul class="ckres">${goals.map((g, i) => `<li id="ckR${i}"><div class="ckrow"><span>${esc(g.label)}</span><span class="run muted">${i ? 'waiting' : 'checking…'}</span></div></li>`).join('')}</ul>
    <p class="small muted">${trace ? 'This position is unchanged from the game it was loaded from, so the way to do it can be shown.' : 'The way to do it is only shown for positions loaded from a game and not changed since.'}</p>`;
  $('#ckGo').disabled = true; $('#ckStop').hidden = false;
  const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k';
  ckWorker.onmessage = e => {
    const m = e.data;
    if (m.error) { $('#ckOut').innerHTML += `<p class="bad small">Error: ${esc(m.error)}</p>`; ckWorker.terminate(); ckWorker = null; $('#ckGo').disabled = false; $('#ckStop').hidden = true; return; }
    if (m.done) { ckWorker.terminate(); ckWorker = null; $('#ckGo').disabled = false; $('#ckStop').hidden = true; return; }
    const li = $('#ckR' + m.i); if (!li) return; const r = li.querySelector('.run');
    if (m.progress) { r.textContent = `checking… ${fmt(m.progress)} positions`; return; }
    r.className = 'run'; li.className = m.ok === true ? 'yes' : m.ok === false ? 'no' : 'unk';
    r.innerHTML = m.ok === true ? '<b>Possible</b>' : m.ok === false ? `<b>Not possible</b> <span class="small muted">(all ${fmt(m.nodes)} positions tried)</span>` : `<b>Couldn't tell</b> <span class="small muted">(no way found in ${fmt(m.nodes)} positions; try a longer search)</span>`;
    if (m.ok === true && m.trace) { const d = document.createElement('details'); d.className = 'cksolw'; d.innerHTML = `<summary>Show how</summary>${ckSolutionHTML(m.trace, goals[m.i])}`; li.appendChild(d); }
    const nx = $('#ckR' + (m.i + 1)); if (nx) nx.querySelector('.run').textContent = 'checking…';
  };
  ckWorker.onerror = e => { $('#ckOut').innerHTML += `<p class="bad small">Error: ${esc(e.message)}</p>`; $('#ckGo').disabled = false; $('#ckStop').hidden = true; };
  ckWorker.postMessage({ cards: S.cards, pos, goals: goals.map(({ label, ...g }) => g), limit: CK.limit, trace });
}
