/* Per-game extras derived from a cleaned BGA log. Shared by the site (on import) and the backfill script (node).
   lines: [[move, time, player('Alex'|'Furf'|''), action, detail, undone(0|1), text], ...]
   opts: { legends: [names], people: ['Alex','Furf'], names: {bgaName: player}, places: {card: max common pieces its effect places} }
   Returns:
     turns         total turns in the game
     turn_seq      string of 'A'/'F', one letter per turn in order (whose turn it was); lower case = an extra turn (Time Elemental)
     trigger_turn  number of turns completed when the end of the game was triggered (null if never)
     leg_seq       [[Alex, Furf] legendary pieces on the board after each turn] — each is worth 1 point while it stays on the board.
                   Exact with raw data (rebuilt board); without it, approximate: the log doesn't say whose legendary piece was
                   destroyed, so it's taken to be the opponent's.
     summons       {p: [card, ...]} in order
     summon_turn   {p: [own turn number of each summon]}
     summon_fx     {p: [[...FX_KEYS counts] for each summon]} what each individual summon did
     tasks         {p: [task, ...]}, task_turn {p: [own turn number]}
     flares        {p: {upper, lower, both, discarded}}
     first_legend  who summoned the first legend
     fx            {p: {card: [...FX_KEYS counts]}}: effects credited to the card whose summon (or warp / frozen effect) they
                   followed in the same turn. fx[p]._extra holds everything done during Time Elemental extra turns.
   With opts.raw (BGA's full notification data, saved by imports from 1 Dec 2026) and opts.ids (BGA player id -> player):
     score_seq     [[Alex, Furf] exact score after each turn]: task points + legendary pieces on the rebuilt board − 2 for an
                   Etherweave pending being (the rulebook's High Form score; matches every BGA final score)
     deck_seq      [[Alex, Furf] cards left in each deck after each turn]
     trigger_reason 'points' | 'deck' (deck if the triggering player's deck was empty when the end was triggered)
     exact         which of these came from the raw data; legendary kills are then credited to the real owner
     hand          {p: [[card, ownTurnDrawn (0 = opening hand), ownTurnPlayed or -1, how it left: 'p'layed | 'x' thrown away
                   in an exchange | 'r'eturned to the deck in an exchange | 'h'eld at the end]]}: every card each player drew
     undos         {p: number of single-step undos the player made} (from BGA's take-back records)
     undo_seq      [undos made during each turn]
     flare_ids     {p: [flare number (index into cards.json flares) of each flare used, in order]}
     flare_parts   {p: ['u'|'l'|'b' for each flare in flare_ids: upper half, lower half or both]}
     opening       {p: {sq: [x, y] (BGA coordinates) of the player's first placement action, d: distance (Chebyshev) from it to
                   the nearest opposing piece then on the board (null if none), disc: [own turn of each discard action],
                   lead3: [pieces, upgraded pieces] the player had more than the opponent after 6 turns (null if shorter)}}
   Placed common pieces: the log can't tell an effect's placement from the normal "place a piece" action, so they are
   worked out from the turn's action budget (2 actions, 1 on the game's first turn, plus actions gained, minus actions
   lost to Everfrost Sentinel). Placements beyond what the remaining actions allow come from effects, and are credited to
   the card (or flare) they followed, up to what that card can place. */
/* Applies one BGA board notification to a board Map ("x,y" in BGA coordinates -> {p, rank}). Checked against BGA's own
   piece tally after every move of every game with full data; pieceRemoved is not a board change (see docs/bga-data.md). */
function rawBoardApply(board, type, a, pidOf) {
  if (!a) return;
  const k = (x, y) => x == null ? null : `${+x},${+y}`, at = k(a.x, a.y);
  switch (type) {
    case 'piecePlayed': if (at) board.set(at, { p: pidOf(a.player || a.player_id), rank: +a.rank || 0 }); break;
    case 'cardPlayed': if (at) board.set(at, { p: pidOf(a.player_id), rank: +a.rank || 0 }); break;
    case 'pieceMoved': { const from = k(a.from_x, a.from_y); if (!from || !at) break; const pc = board.get(from), there = board.get(at); board.delete(from); if (a.swap && there) board.set(from, there); if (pc) board.set(at, pc); break; }
    case 'pieceDestroyed': case 'pieceCaptured': case 'piecePicked': if (at) board.delete(at); break;
    case 'pieceUpgraded': case 'pieceDowngraded': if (at && board.has(at)) board.get(at).rank = +a.rank; break;
    case 'pieceConverted': if (at) board.set(at, { p: pidOf(a.player_id), rank: +a.newrank || 0 }); break;
    case 'pieceFreed': if (at) board.set(at, { p: pidOf(a.player_freed) || pidOf(a.player_id), rank: +a.rank_freed || 0 }); break;
  }
}
/* Etherweave pending being (rulebook): a warp effect played from hand (not a copy) makes that card the player's pending
   being until it is summoned, returned to hand (pendingMoved) or discarded. While pending it costs 2 points. BGA's running
   score leaves the penalty out, but the final score and the end-of-turn trigger check include it. */
function rawPendingApply(pend, type, a, pidOf) {
  if (!a) return;
  const p = pidOf(a.player_id);
  if (type === 'warpPlayed' && p && !a.copy) pend[p] = a.being;
  else if (type === 'cardPlayed' && p && pend[p] === a.being) pend[p] = null;
  else if (type === 'pendingMoved' && p) pend[p] = null;
  else if (type === 'discardCard' && a.card && typeof a.card === 'object' && a.card.name) { const q = pidOf(a.card.location_arg); if (q && pend[q] === a.card.name) pend[q] = null; }
}
/* High Form score (rulebook): points of claimed tasks + 1 per legendary piece the player has on the board, − 2 for a pending being. */
function rawLegends(board, people) { const c = {}; for (const p of people) c[p] = 0; for (const pc of board.values()) if (pc.rank === 2 && c[pc.p] != null) c[pc.p]++; return c; }

const FX_KEYS = ['common', 'heroic', 'legendary', 'upgrades', 'converts', 'downgrades', 'moves', 'actions', 'placed'];
const FXN = FX_KEYS.length;
function deriveExtras(lines, legendsOrOpts, peopleArg, namesArg) {
  const optsIn = legendsOrOpts;
  const opts = Array.isArray(legendsOrOpts) ? { legends: legendsOrOpts, people: peopleArg, names: namesArg } : (legendsOrOpts || {});
  const people = opts.people || ['Alex', 'Furf'], names = opts.names || {}, places = opts.places || {};
  const isLegend = new Set(opts.legends || []);
  const kept = lines.filter(l => !l[5]);
  const turnOf = {}; people.forEach(p => turnOf[p] = 0);
  const out = { turns: 0, turn_seq: '', trigger_turn: null, leg_seq: [], summons: {}, summon_turn: {}, summon_fx: {}, tasks: {}, task_turn: {}, flares: {}, first_legend: null, fx: {} };
  people.forEach(p => { out.summons[p] = []; out.summon_turn[p] = []; out.summon_fx[p] = []; out.tasks[p] = []; out.task_turn[p] = []; out.flares[p] = { upper: 0, lower: 0, both: 0, discarded: 0 }; out.fx[p] = {}; });
  const zero = () => new Array(FXN).fill(0);
  // ---- raw notifications, by move ----
  const ids = opts.ids || {}, rawMoves = (opts.raw || []).filter(m => !m[2]).sort((a, b) => a[0] - b[0]);
  let rawI = 0; const deckLeft = {}, taskPts = {}, board = new Map(), pending = {}; let sawScore = false, sawDeck = false, sawOwner = false;
  const pendingLegKills = [];
  const TYPEIDX = { Northern: 0, Southern: 1, Highland: 2, Sylvan: 3, Everfrost: 4, Nethervoid: 5, Etherweave: 6, Legends: 7 };
  const cardName = {}; // BGA card_id ("deck_typearg") -> name
  const hand = {}, flareIds = {}, flareParts = {}; people.forEach(p => { hand[p] = []; flareIds[p] = []; flareParts[p] = []; });
  const openCard = (p, name) => hand[p].find(h => h[0] === name && h[3] === null); // owners of legendary pieces destroyed in the current move, from raw data
  const pidOf = v => ids[String(v)] || null;
  const lastPlaced = {}, opening = {}; people.forEach(p => opening[p] = { sq: null, d: null, disc: [], lead3: null });
  const scanRaw = (o, fn, d = 0) => { if (!o || typeof o !== 'object' || d > 4) return; fn(o); for (const v of Object.values(o)) if (v && typeof v === 'object') scanRaw(v, fn, d + 1); };
  const takeRaw = mid => {
    pendingLegKills.length = 0;
    while (rawI < rawMoves.length && rawMoves[rawI][0] <= mid) {
      const isCur = rawMoves[rawI][0] === mid;
      const exch = {}, playedThisMove = {};
      let moveOwner = null; for (const [ty, , a] of rawMoves[rawI][3]) { if (a && a.player_id && pidOf(a.player_id) && !moveOwner) moveOwner = pidOf(a.player_id); if (ty === 'cardDiscarded' && a && pidOf(a.player_id)) exch[pidOf(a.player_id)] = true; }
      for (const [type, , a] of rawMoves[rawI][3]) {
        if (type === 'piecesDiff' && a) for (const [k, v] of Object.entries(a)) { const m = k.match(/^cards_(\d+)$/); if (m && pidOf(m[1])) { deckLeft[pidOf(m[1])] = +v; sawDeck = true; } }
        // score = task points + 1 per legendary piece on the board (rebuilt board; matches BGA's own score in every undo snapshot)
        if (type === 'piecePlayed' && a && a.x != null) { // remembered for the opening: where it went, and how close to the opponent
          const pl = pidOf(a.player || a.player_id); let d = null;
          for (const [kk, pc] of board) if (pc.p && pc.p !== pl) { const [x, y] = kk.split(',').map(Number), e = Math.max(Math.abs(x - +a.x), Math.abs(y - +a.y)); if (d == null || e < d) d = e; }
          if (pl) lastPlaced[pl] = { sq: [+a.x, +a.y], d };
        }
        rawBoardApply(board, type, a, pidOf); rawPendingApply(pending, type, a, pidOf);
        if (a && type === 'taskClaimed' && pidOf(a.player_id)) taskPts[pidOf(a.player_id)] = (taskPts[pidOf(a.player_id)] || 0) + (+a.points || 0);
        if (a && (type === 'cardPlayed' || type === 'piecePlayed')) sawScore = true;
        // ---- cards in hand ----
        if (a && type === 'retrieveCards' && Array.isArray(a.retrieve)) for (const c of a.retrieve) {
          if (!c || !c.name || c.type === 'Flare') continue;
          if (TYPEIDX[c.type] != null) cardName[`${TYPEIDX[c.type]}_${c.type_arg}`] = c.name;
          const pl = pidOf(c.location_arg); if (pl) hand[pl].push([c.name, turnOf[pl], -1, null]);
        }
        if (a && type === 'cardDiscarded' && pidOf(a.player_id)) exch[pidOf(a.player_id)] = true;
        if (a && type === 'discardCard' && a.to === 'deck') {
          if (a.card && a.card.name && pidOf(a.card.location_arg)) { const pl = pidOf(a.card.location_arg), h = openCard(pl, a.card.name); if (h) { h[2] = turnOf[pl]; h[3] = exch[pl] ? 'r' : 'p'; } } // Everfrost: frozen face down (played) unless it's an exchange
          else { const nm = cardName[a.card_id]; const pl = moveOwner; if (nm && pl) { const h = openCard(pl, nm); if (h) h[3] = 'r'; } }
        }
        if (a && type === 'discardCard' && a.to === 'discard' && a.card && a.card.name) { const pl = pidOf(a.card.location_arg); if (pl && exch[pl] && !playedThisMove[pl + a.card.name]) { const h = openCard(pl, a.card.name); if (h) h[3] = 'x'; } }
        if (a && (type === 'cardPlayed' || type === 'warpPlayed' || type === 'frozenPlayed') && a.being && pidOf(a.player_id)) { const pl = pidOf(a.player_id); const h = openCard(pl, a.being); if (h) { h[2] = turnOf[pl]; h[3] = 'p'; } playedThisMove[pl + a.being] = true; }
        if (a && type === 'flarePlayed' && pidOf(a.player_id) && a.flarenum != null) { flareIds[pidOf(a.player_id)].push(+a.flarenum); flareParts[pidOf(a.player_id)].push(/both/.test(a.parts || '') ? 'b' : /upper/.test(a.parts || '') ? 'u' : /lower/.test(a.parts || '') ? 'l' : ''); }
        if (isCur) scanRaw(a, o => { if (o.color_destroyed != null && String(o.rank_destroyed) === '2' && pidOf(o.color_destroyed)) { pendingLegKills.push(pidOf(o.color_destroyed)); sawOwner = true; } });
      }
      rawI++;
    }
  };
  const onBoard = {}; people.forEach(p => onBoard[p] = 0);
  const lost = {}; people.forEach(p => lost[p] = 0); // actions lost on the player's next turn
  const oppOf = p => people.find(q => q !== p);
  const who = n => names[n] || names[String(n).toLowerCase()] || null;
  const killIdx = t => /legendary/.test(t) ? 2 : /heroic/.test(t) ? 1 : 0;
  let cur = null, act = null, inExtra = false, lastSummon = null, T = null;
  const turnStartMove = [];
  // act = the effect source currently resolving: { card, summonIdx } or { flare: true }
  const credit = (p, i, n = 1) => {
    if (inExtra) (out.fx[p]._extra = out.fx[p]._extra || zero())[i] += n;
    if (!act || !act.card) return;
    (out.fx[p][act.card] = out.fx[p][act.card] || zero())[i] += n;
    if (act.summonIdx != null) out.summon_fx[p][act.summonIdx][i] += n;
  };
  const endTurn = () => {
    if (!out.turns) return;
    // With raw data the board is exact; otherwise legends are counted from the log text (approximate).
    const legs = sawScore ? rawLegends(board, people) : null;
    out.leg_seq[out.turns - 1] = people.map(p => legs ? legs[p] : onBoard[p]);
    if (sawScore) (out.score_seq = out.score_seq || [])[out.turns - 1] = people.map(p => (taskPts[p] || 0) + legs[p] - (pending[p] ? 2 : 0));
    if (sawDeck) (out.deck_seq = out.deck_seq || [])[out.turns - 1] = people.map(p => deckLeft[p] ?? null);
    if (out.turns === 6 && sawScore) people.forEach(p => { const c = q => { let n = 0, u = 0; for (const pc of board.values()) if (pc.p === q) { n++; if (pc.rank > 0) u++; } return [n, u]; }; const a = c(p), b = c(oppOf(p)); opening[p].lead3 = [a[0] - b[0], a[1] - b[1]]; });
    if (!T) return;
    // resolve common-piece placements for the turn that just ended
    const budget = Math.max(0, (out.turns === 1 ? 1 : 2) + T.gained - T.lostBudget);
    const normalSlots = Math.max(0, budget - T.summons - T.exchanges);
    const effect = Math.max(0, T.places.length - normalSlots);
    const groups = [];
    for (const pl of T.places) { if (!pl.act) continue; const g = groups.find(x => x.act === pl.act); if (g) g.n++; else groups.push({ act: pl.act, n: 1 }); }
    for (const g of groups) g.n = Math.min(g.n, g.act.flare ? 2 : (places[g.act.card] || 0));
    let total = groups.reduce((s, g) => s + g.n, 0);
    for (let i = groups.length - 1; i >= 0 && total > effect; i--) { const cut = Math.min(groups[i].n, total - effect); groups[i].n -= cut; total -= cut; }
    const saved = act, savedExtra = inExtra; inExtra = T.extra;
    for (const g of groups) if (g.n && !g.act.flare) { act = g.act; credit(T.p, 8, g.n); }
    act = saved; inExtra = savedExtra;
  };
  const newTurn = (p, extra) => {
    endTurn(); inExtra = !!extra; cur = p; turnOf[p]++; out.turns++; out.turn_seq += extra ? p[0].toLowerCase() : p[0]; act = null;
    T = { p, extra: !!extra, summons: 0, exchanges: 0, gained: 0, lostBudget: extra ? 0 : lost[p], places: [] };
    if (!extra) lost[p] = 0;
  };
  for (const l of kept) {
    const p = l[2], a = l[3], t = l[6] || '';
    if (rawMoves.length && l[0] != null && (!takeRaw.last || l[0] !== takeRaw.last)) { takeRaw(+l[0]); takeRaw.last = l[0]; }
    if (out.trigger_turn == null && /end of the game has been triggered/i.test(t)) {
      out.trigger_turn = out.turns;
      if (sawDeck && cur) out.trigger_reason = deckLeft[cur] === 0 ? 'deck' : 'points';
    }
    { const m = t.match(/^(\S+)'s last upgrade counts as summoning a legend/); if (m && who(m[1])) onBoard[who(m[1])]++; }
    { const m = t.match(/put (\S+)'s legendary piece in stasis/); if (m && who(m[1])) onBoard[who(m[1])]--; }
    { const m = t.match(/released (\S+)'s legendary piece/); if (m && who(m[1])) onBoard[who(m[1])]++; }
    { const m = t.match(/players but (\S+) have 1 less action on their next turn/); if (m && who(m[1])) people.filter(q => q !== who(m[1])).forEach(q => lost[q]++); }
    if (people.includes(p)) {
      if (a === 'summoned' && isLegend.has(l[4])) onBoard[p]++;
      if (/destroyed a legendary piece/.test(t)) { const owner = pendingLegKills.length ? pendingLegKills.shift() : null; if (owner) onBoard[owner]--; else if (lastSummon === 'Storm Elemental') onBoard[p]--; else onBoard[oppOf(p)]--; }
      if (a === 'summoned') lastSummon = l[4];
    }
    if (!people.includes(p) || a === 'chose_deck' || a === 'game_end' || a === 'other') continue;
    if (p !== cur) { newTurn(p); turnStartMove.push(+l[0]); }
    else if (a === 'takes' && /extra turn/i.test(t)) { newTurn(p, true); turnStartMove.push(+l[0]); continue; }
    if (a === 'summoned' && l[4]) {
      out.summons[p].push(l[4]); out.summon_turn[p].push(turnOf[p]); out.summon_fx[p].push(zero());
      if (!out.first_legend && isLegend.has(l[4])) out.first_legend = p;
      act = { card: l[4], summonIdx: out.summons[p].length - 1 }; T.summons++;
      out.fx[p][l[4]] = out.fx[p][l[4]] || zero();
      if (/destroyed/.test(t)) credit(p, killIdx(t));
    } else if (a === 'claimed') {
      const m = t.match(/claimed (.+?)\s*$/); if (m) { out.tasks[p].push(m[1]); out.task_turn[p].push(turnOf[p]); }
    } else if (a === 'invoked' && /flare/i.test(t)) {
      const k = /both/i.test(t) ? 'both' : /upper/i.test(t) ? 'upper' : /lower/i.test(t) ? 'lower' : 'upper';
      out.flares[p][k]++; act = { flare: true };
    } else if (a === 'discarded') {
      if (/flare/i.test(t)) out.flares[p].discarded++;
      if (/returned \d+ other/.test(t)) { T.exchanges++; opening[p].disc.push(turnOf[p]); }
      act = null;
    }
    else if ((a === 'played' || a === 'thawed') && /'s (warp|frozen) effect/.test(t)) { const m = t.match(/(?:played|thawed) (.+?)'s (?:warp|frozen) effect/); act = m ? { card: m[1], summonIdx: null } : null; }
    else if (a === 'placed' && /common/.test(t)) { T.places.push({ act }); if (!act && !opening[p].sq && lastPlaced[p]) Object.assign(opening[p], lastPlaced[p]); }
    else if (a === 'destroyed') credit(p, killIdx(t));
    else if (a === 'moved') { credit(p, 6); if (/destroyed/.test(t)) credit(p, killIdx(t)); }
    else if (a === 'upgraded') credit(p, 3);
    else if (a === 'placed' && /heroic/.test(t)) credit(p, 3);
    else if (a === 'converted') credit(p, 4);
    else if (a === 'downgraded') credit(p, 5);
    else if (a === 'gained' && /action/.test(t)) { credit(p, 7); T.gained++; }
  }
  endTurn();
  if (rawMoves.length) {
    while (rawI < rawMoves.length) takeRaw(Infinity);
    // undos: every take-back of type "undo", credited to whoever's turn it was (undone moves included, since that's where they live)
    const und = {}; people.forEach(q => und[q] = 0); let act = null;
    for (const m of (opts.raw || []).slice().sort((a, b) => a[0] - b[0])) for (const [ty, , a] of m[3]) {
      if (ty === 'gameStateChange' && a && a.active_player != null && pidOf(a.active_player)) act = pidOf(a.active_player);
      if (ty === 'takeBack' && a && a.type === 'undo' && act) {
        und[act]++;
        let ti = -1; for (let i = 0; i < turnStartMove.length && turnStartMove[i] <= m[0]; i++) ti = i;
        if (ti >= 0) { out.undo_seq = out.undo_seq || new Array(out.turns).fill(0); out.undo_seq[ti]++; }
      }
    }
    out.undos = und;
    out.exact = { score: sawScore, deck: sawDeck, legend_owner: sawOwner, hand: people.some(p => hand[p].length > 0) };
    if (out.exact.hand) { people.forEach(p => hand[p].forEach(h => { if (h[3] === null) h[3] = 'h'; })); out.hand = hand; out.flare_ids = flareIds; out.flare_parts = flareParts; }
    if (sawScore) out.opening = opening;
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = { deriveExtras, FX_KEYS };
