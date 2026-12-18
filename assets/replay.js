/* Replay viewer: rebuilds the board, hands, tasks and score after every logged action, from BGA's full data
   (data/raw/<table>.json, saved by imports since 1 Dec 2026). Board squares: column = x, row = 10 − y (BGA counts y upwards). */
const RP_RED = ['4,2', '5,5', '8,6', '3,8'], RP_GREEN = ['3,3', '7,3', '9,4', '1,5', '6,8'];
const RP_ON = (c, r) => !((r === 1 || r === 9) && (c < 3 || c > 7)) && !((r === 2 || r === 8) && (c < 2 || c > 8));

/* Log lines that the descriptions built from raw data replace. Other BGA lines (extra turns, conceding, stasis pick-ups, …) are kept as written. */
const RP_DESCRIBED = new Set(['placed', 'summoned', 'moved', 'destroyed', 'upgraded', 'downgraded', 'converted', 'invoked', 'gained', 'claimed', 'played', 'copied', 'thawed', 'released', 'couldn\'t']);
async function loadRaw(table) {
  if (!S.raws) S.raws = {};
  if (!(table in S.raws)) S.raws[table] = await fetch(`data/raw/${table}.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null).catch(() => null);
  return S.raws[table];
}
const RP_RANK = ['common', 'heroic', 'legendary'];
/* Square names: column letter A–I left to right (BGA x), row number 1–9 bottom to top (= 10 − BGA y; BGA's y counts down from the top). */
const rpSq = k => { if (!k) return '?'; const [c, r] = k.split(',').map(Number); return 'ABCDEFGHI'[c - 1] + (10 - r); };
const rpPiece = pc => !pc ? 'piece' : pc.being ? `${pc.being} (${RP_RANK[pc.rank]})` : `${RP_RANK[pc.rank]} piece`;
/* Swap BGA usernames in a logged line for the players' names. */
function rpNames(t) { for (const [k, v] of Object.entries(S.players || {})) t = t.split(k).join(v); return t.replace(/\((\d),(\d)\)/g, (m, x, y) => 'ABCDEFGHI'[x - 1] + y); }

/* Pieces each player has on the board, and how many of them are upgraded (heroic or legendary). */
function rpCount(board) {
  const c = {}; for (const p of PEOPLE) c[p] = { n: 0, up: 0 };
  for (const pc of board.values()) if (c[pc.p]) { c[pc.p].n++; if (pc.rank > 0) c[pc.p].up++; }
  return c;
}
/* Which halves of a flare its holder could use now: upper when the opponent leads by at least `heroic` upgraded pieces, lower when they lead by at least `total` pieces (matches BGA's own check in every game). */
function rpFlare(name, holder, c) {
  const f = S.cards.flares[+String(name).replace(/\D/g, '') - 1]; if (!f) return null;
  const opp = PEOPLE.find(q => q !== holder);
  return { upper: c[opp].up - c[holder].up >= f.heroic, lower: c[opp].n - c[holder].n >= f.total, f };
}

/* Score (rulebook, High Form): claimed task points + 1 per legendary piece on the board − 2 for an Etherweave pending being. */
function rpScore(taskPts, board, pend) { const s = {}; for (const p of PEOPLE) s[p] = (taskPts[p] || 0) - (pend && pend[p] ? 2 : 0); for (const pc of board.values()) if (pc.rank === 2 && s[pc.p] != null) s[pc.p]++; return s; }

function buildReplay(g, raw, log) {
  const ids = raw.players, people = PEOPLE, L = new Set(S.cards.legends.map(c => c.name));
  const pidOf = v => ids[String(v)] || null;
  const board = new Map(); // "c,r" -> { p, rank, being }
  const hand = { Alex: [], Furf: [] }, deckLeft = { Alex: null, Furf: null }, score = { Alex: 0, Furf: 0 };
  let tasks = [], nextTask = null, gateway = null;
  const lineByMove = new Map(); for (const l of log.lines) if (!l[5]) { const a = lineByMove.get(l[0]) || []; a.push(l); lineByMove.set(l[0], a); }
  const sq = a => { if (a.x == null) return null; const c = +a.x, r = +a.y; return c >= 1 && c <= 9 && r >= 1 && r <= 9 ? `${c},${r}` : null; };
  const cardName = {}, TYPEIDX = { Northern: 0, Southern: 1, Highland: 2, Sylvan: 3, Everfrost: 4, Nethervoid: 5, Etherweave: 6, Legends: 7 };
  const cardText = n => { const c = allCards().find(x => x.name === n); return c ? c.effect || '' : ''; };
  const steps = []; let turn = 0, cur = null, turnOf = { Alex: 0, Furf: 0 };
  const descByMove = new Map();
  // BGA's own running tally (piecesDiff: opponent's lead in pieces and in upgraded pieces, sent privately to each player) is checked against the rebuilt board after every move.
  const colorP = {}, tally = { ok: 0, bad: 0, first: [] }, school = {};
  /* What the actions in this turn belong to: null = the player's own actions (placement), or the summon / flare / warp / frozen effect being resolved.
     ctx.place says whether that effect can place pieces; ctx.done is set when its card is discarded (BGA discards it as the effect finishes). */
  let ctx = null, ctxPlayer = null, possessed = null; const pending = {}, frozen = { Alex: [], Furf: [] }, discPile = { Alex: [], Furf: [] }, stasisP = {}; let lastSummon = null;
  // Pieces left in each player's supply ([common/heroic, legendary], BGA's piecesDiff) and pieces removed from the game for good
  // (pieceRemoved {} right after the destroy it belongs to): pieces in stasis or removed are neither on the board nor in the supply.
  const supply = { Alex: null, Furf: null }, removed = { Alex: [0, 0], Furf: [0, 0] }; let lastGone = null;
  const whose = (owner, actor, own = 'their') => !owner ? 'a' : owner === actor ? own : `${owner}'s`;
  const via = () => { if (!ctx) return ''; ctx.used = true; return ctx.label; };
  const snap = (move, lines, marks, desc) => steps.push({ move, turn, p: cur, own: cur ? turnOf[cur] : 0, lines, marks, desc, board: new Map([...board].map(([k, v]) => [k, { ...v }])), hand: { Alex: [...hand.Alex], Furf: [...hand.Furf] }, deckLeft: { ...deckLeft }, score: rpScore(score, board, pending), pending: { ...pending }, frozen: { Alex: [...frozen.Alex], Furf: [...frozen.Furf] }, discPile: { Alex: [...discPile.Alex], Furf: [...discPile.Furf] }, stasis: { ...stasisP }, supply: { Alex: supply.Alex && [...supply.Alex], Furf: supply.Furf && [...supply.Furf] }, removed: { Alex: [...removed.Alex], Furf: [...removed.Furf] }, tasks: [...tasks], nextTask, gateway });
  const moves = raw.moves.filter(m => !m[2]).sort((a, b) => a[0] - b[0]);
  for (const [mid, time, , ns] of moves) {
    const marks = [], desc = [], seen = {}, ev = []; let endCtx = false, lastFlare = null; const exDisc = [], exRet = []; let exP = null;
    for (const [type, , a] of ns) {
      if (!a) continue;
      const p = pidOf(a.player_id), at = sq(a);
      if (p && p !== ctxPlayer) { ctx = null; possessed = null; ctxPlayer = p; }
      const wasPending = p && pending[p]; rawPendingApply(pending, type, a, pidOf);
      // A warped card leaves the hand to become the pending being; a pending being sent back (pendingMoved) returns to the hand.
      if (p && type === 'warpPlayed' && !a.copy && a.being) { const i = hand[p].indexOf(a.being); if (i >= 0) hand[p].splice(i, 1); }
      if (p && type === 'pendingMoved' && wasPending) hand[p].push(wasPending);
      const killed = (owner, rank, pc) => ` and destroyed ${whose(owner, p, 'their own')} ${pc && pc.being ? rpPiece(pc) : (RP_RANK[+rank] || '') + ' piece'}`.replace('  ', ' ');
      switch (type) {
        case 'piecePlayed': if (at) {
          const owner = pidOf(a.player || a.player_id), rank = +a.rank || 0;
          const eff = ctx && ((ctx.place && !ctx.done) || owner !== p); // a piece of the other colour is never a placement action
          desc.push([p, `placed ${owner === p ? 'a' : owner + "'s"} ${RP_RANK[rank]} piece on ${rpSq(at)}`, eff ? via() : 'placement action']);
          board.set(at, { p: owner, rank }); marks.push(['place', at]);
        } break;
        case 'cardPlayed': {
          lastSummon = { p, being: a.being, key: `${a.deck_id}_${a.card_id}` };
          const before = at && board.get(at);
          const legend = L.has(a.being) || a.deck_id === '7';
          let t = `summoned ${wasPending === a.being ? 'their pending being ' : legend ? 'the legend ' : ''}${a.being} on ${rpSq(at)}`;
          if (a.color_destroyed || (before && before.p)) t += killed(pidOf(a.color_destroyed) || (before && before.p), before ? before.rank : a.rank_destroyed, before);
          if (possessed) { t += ` using ${possessed}'s pieces`; possessed = null; }
          desc.push([p, t, '']); ev.push({ k: legend ? 'legend' : 'summon', p, name: a.being });
          if (at) { board.set(at, { p, rank: +a.rank || 0, being: a.being }); marks.push(['summon', at, a.being]); }
          const txt = a.text || cardText(a.being);
          ctx = { kind: 'summon', name: a.being, label: `${a.being}'s effect`, place: /\bplace/i.test(txt), card: a.deck_id != null ? `${a.deck_id}_${a.card_id}` : null };
          break;
        }
        case 'possessedSummoning': possessed = people.find(q => q !== p); break;
        case 'pieceMoved': {
          const from = sq({ x: a.from_x, y: a.from_y }); if (!from || !at) break;
          const pc = board.get(from), there = board.get(at);
          let t;
          if (a.swap && there) t = `swapped ${whose(pc && pc.p, p)} ${rpPiece(pc)} on ${rpSq(from)} with ${whose(there.p, p)} ${rpPiece(there)} on ${rpSq(at)}`;
          else {
            t = `moved ${whose(pc && pc.p, p)} ${rpPiece(pc)} from ${rpSq(from)} to ${rpSq(at)}`;
            if (a.color_destroyed) t += killed(pidOf(a.color_destroyed) || (there && there.p), there ? there.rank : a.rank_destroyed, there);
          }
          desc.push([p, t.replace(/\s+/g, ' '), via()]);
          board.delete(from);
          if (a.swap && there) board.set(from, there);
          if (pc) board.set(at, pc); marks.push(['move', from, at]); break;
        }
        case 'pieceDestroyed': if (at) {
          const pc = board.get(at), owner = pidOf(a.color_destroyed) || (pc && pc.p), rank = pc ? pc.rank : +a.rank_destroyed || 0;
          desc.push([p, `destroyed ${whose(owner, p, 'their own')} ${pc ? rpPiece(pc) : RP_RANK[rank] + ' piece'} on ${rpSq(at)}`, via()]);
          board.delete(at); marks.push(['kill', at]); lastGone = owner ? { p: owner, rank } : null;
        } break;
        case 'pieceRemoved': if (!a.n && lastGone && removed[lastGone.p]) { removed[lastGone.p][lastGone.rank === 2 ? 1 : 0]++; lastGone = null; } break;
        case 'pieceUpgraded': case 'pieceDowngraded': if (at) {
          const pc = board.get(at), up = type === 'pieceUpgraded';
          desc.push([p, `${up ? 'upgraded' : 'downgraded'} ${whose(pc ? pc.p : pidOf(a.id), p)} ${rpPiece(pc)} on ${rpSq(at)} to ${RP_RANK[+a.rank]}`, via()]);
          if (pc) { pc.rank = +a.rank; marks.push([up ? 'up' : 'down', at]); }
        } break;
        case 'pieceConverted': if (at) {
          const old = board.get(at) || {};
          desc.push([p, `converted ${whose(old.p || pidOf(a.color_destroyed), p)} ${old.p ? rpPiece(old) : 'piece'} on ${rpSq(at)} into their own ${RP_RANK[+a.newrank || 0]} piece`, via()]);
          board.set(at, { p, rank: +a.newrank || 0, being: old.being }); marks.push(['convert', at]);
        } break;
        case 'pieceCaptured': if (at) {
          const pc = board.get(at);
          desc.push([p, `put ${whose(pc && pc.p, p)} ${pc ? rpPiece(pc) : (a.rank_name || '') + ' piece'} on ${rpSq(at)} into stasis`, via()]);
          if (pc && p) stasisP[p] = { p: pc.p, rank: pc.rank }; // on the capturing player's Merchant of Time
          board.delete(at); marks.push(['kill', at]);
        } break;
        case 'pieceFreed': if (at) {
          const owner = pidOf(a.player_freed) || p;
          let t = `released ${whose(owner, p)} ${a.rank_name || RP_RANK[+a.rank_freed] || ''} piece from stasis onto ${rpSq(at)}`;
          if (a.color_destroyed) { const there = board.get(at); t += killed(pidOf(a.color_destroyed), there ? there.rank : a.rank_destroyed); }
          desc.push([p, t, via()]);
          board.set(at, { p: owner, rank: +a.rank_freed || 0 }); marks.push(['place', at]); if (p) delete stasisP[p];
        } break;
        case 'piecePicked': if (at) { // piece shortage: no piece of that type left in the supply, so the summon uses one from the board
          const pc = board.get(at);
          desc.push([p, `picked up ${whose(pc && pc.p, p)} ${pc ? rpPiece(pc) : RP_RANK[+a.rank] + ' piece'} on ${rpSq(at)} to use for the next summon (none of that type left in their supply)`, '']);
          board.delete(at); marks.push(['move', at]);
        } break;
        case 'flarePlayed': {
          const n = +a.flarenum + 1, part = /upper/.test(a.parts || '') ? 'upper' : /lower/.test(a.parts || '') ? 'lower' : 'both';
          const txt = part === 'upper' ? a.upgraded : part === 'lower' ? a.pieces : [a.upgraded, a.pieces].filter(Boolean).join(' Then: ');
          ev.push({ k: 'flare', p, card: `Flare #${n}`, name: `Flare #${n} (${part === 'both' ? 'both halves' : part + ' half'})` });
          desc.push([p, `played Flare #${n} (${part === 'both' ? 'both effects' : part + ' effect'}): ${txt || ''}`, '']);
          ctx = { kind: 'flare', label: `Flare #${n}`, place: /\bplace/i.test(txt || ''), card: `flare_${a.flarenum}` };
          break;
        }
        case 'warpPlayed':
          desc.push([p, `${a.copy ? 'copied' : 'played'} ${a.being}'s warp effect: ${a.warptext || ''}${a.copy ? '' : ` (${a.being} is now pending: −2 points until summoned)`}`, a.copy && ctx ? ctx.label : '']);
          ctx = { kind: 'warp', label: `${a.being}'s warp`, place: /\bplace/i.test(a.warptext || ''), parent: ctx && ctx.kind === 'summon' ? ctx : null };
          break;
        case 'frozenPlayed':
          desc.push([p, `thawed ${a.being}'s frozen effect: ${a.frozentext || ''}`, '']);
          ctx = { kind: 'frozen', label: `${a.being}'s frozen effect`, place: /\bplace/i.test(a.frozentext || '') };
          break;
        case 'flareDiscarded': desc.push([p, `discarded ${lastFlare || 'a flare'} without using it`, via()]); break;
        case 'actionGained': desc.push([p, 'gained an action', via()]); break;
        // BGA logs actionLost on the mover's turn both for Demon of Sloth (the mover spends an action; BGA's own log line says so) and
        // for a downgraded Everfrost Sentinel (the OTHER player has 1 less action on their next turn).
        case 'actionLost': if (ctx && /^Everfrost Sentinel/.test(ctx.label || '')) desc.push([p, `took an action from ${people.find(q => q !== p) || 'the opponent'}: 1 less action on their next turn`, via()]); break;
        case 'effectSkipped': if (ctx) desc.push([p, ctx.used ? `skipped the rest of ${ctx.label}` : `skipped ${ctx.label} (or couldn't use it)`, '']); break;
        case 'gatewayChanged': gateway = at; break;
        case 'retrieveCards': { // cards drawn (private to the drawer, so BGA's own log never names them)
          const got = {}; for (const c of a.retrieve || []) { const pl = pidOf(c.location_arg); if (!pl) continue; (got[pl] = got[pl] || []).push(c.type === 'Flare' ? `Flare #${+c.type_arg + 1}` : L.has(c.name) || c.type === 'Legends' ? `the legend ${c.name}` : c.name); }
          for (const [pl, list] of Object.entries(got)) desc.push([pl, `${turnOf[pl] ? 'drew' : 'drew their starting hand:'} ${list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]}`, '']);
        }
        for (const c of a.retrieve || []) { const pl = pidOf(c.location_arg); if (!pl) continue; if (TYPEIDX[c.type] != null) cardName[`${TYPEIDX[c.type]}_${c.type_arg}`] = c.name; hand[pl].push(c.type === 'Flare' ? `Flare #${+c.type_arg + 1}` : c.name); } break;
        case 'discardCard': {
          if (ctx && (a.card_id === ctx.card || (a.card && ctx.name && a.card.name === ctx.name) || (ctx.parent && a.card && a.card.name === ctx.parent.name))) endCtx = true;
          if (String(a.card_id || '').startsWith('flare_')) { const n = lastFlare = `Flare #${+String(a.card_id).slice(6) + 1}`; for (const q of people) { const i = hand[q].indexOf(n); if (i >= 0) { hand[q].splice(i, 1); break; } } break; }
          const nm = a.card ? a.card.name : cardName[a.card_id]; const pl = a.card ? pidOf(a.card.location_arg) : cur;
          if (nm) (a.to === 'deck' ? exRet : exDisc).push(nm); // named in the discard action's description below
          // Each player's discard pile (warps / Shadow Twins there matter to effects): the owner is whoever held the card.
          if (nm && a.to !== 'deck') { const ow = [pl, ...people].filter(Boolean).find(q => hand[q].includes(nm) || pending[q] === nm) || pl; if (ow && discPile[ow]) discPile[ow].push(nm); }
          // Cards returned to the deck carry no card object, and their private notice can come before the move's
          // public ones (so cur may still be the previous player): take the card from whichever hand holds it.
          if (nm) for (const q of [pl, ...people].filter(Boolean)) { const i = hand[q].indexOf(nm); if (i >= 0) { hand[q].splice(i, 1); break; } } break;
        }
        case 'frozenInPlay': { // an Everfrost being's frozen effect is stored face up after its summon (owner = whoever summoned it)
          // Only one frozen effect per player: when a second one comes in, the player keeps one and BGA sends frozenInPlay for the kept card.
          const key = `4_${a.card_id}`, own = lastSummon && lastSummon.key === key ? lastSummon : null;
          const pl = own ? own.p : cur, nm = a.being || (own ? own.being : cardName[key]);
          if (pl && nm) frozen[pl] = [nm];
          break;
        }
        case 'cardDiscarded': exP = pidOf(a.player_id); break; // the discard action (discard 1 being, return others to the deck bottoms)
        case 'discardFrozen': {
          if (ctx && ctx.kind === 'frozen') endCtx = true;
          const nm = a.card && a.card.name || cardName[`4_${a.card_id}`];
          for (const q of people) { const i = frozen[q].indexOf(nm); if (i >= 0) { frozen[q].splice(i, 1); if (discPile[q]) discPile[q].push(nm); break; } }
          break;
        }
        case 'putTopCardOnTop': { const q = pidOf(a.player_id); if (q && discPile[q]) discPile[q].pop(); break; } // top card of the discard pile back on top of the deck
        case 'chooseDeck': if (a.color) colorP[a.color] = pidOf(a.player_id); if (a.school && pidOf(a.player_id)) school[pidOf(a.player_id)] = a.school; break;
        case 'piecesDiff': for (const [k, v] of Object.entries(a)) { const m = k.match(/^cards_(\d+)$/); if (m && pidOf(m[1])) deckLeft[pidOf(m[1])] = +v; const sp = k.match(/^(non)?legendary_(\d+)$/); if (sp && pidOf(sp[2])) { const q = pidOf(sp[2]); supply[q] = supply[q] || [0, 0]; supply[q][sp[1] ? 0 : 1] = +v; } const o = k.match(/^piecesdiff_vs_(\w+)$/); if (o && colorP[o[1]]) seen[colorP[o[1]]] = [+v, +a['upgradeddiff_vs_' + o[1]]]; } break;
        case 'retrieveTasks': if (a.current) tasks = Object.values(a.current).map(t => t.name).filter(Boolean); if (a.next && a.next.name) nextTask = a.next.name; break;
        case 'taskClaimed': ev.push({ k: 'task', p, card: a.task_name, name: `${a.task_name} (${a.points} pt${+a.points === 1 ? '' : 's'})` }); desc.push([p, `claimed the task ${a.task_name} (${a.points} point${+a.points === 1 ? '' : 's'})`, '']); tasks = tasks.filter(t => t !== a.task_name); if (nextTask) tasks.push(nextTask); nextTask = a.new_task && a.new_task.name || null; if (p) score[p] = (score[p] || 0) + (+a.points || 0); break;
      }
    }
    // BGA files a move's private messages (the tally) ahead of its public ones, so the tally describes the board after the move.
    for (const [opp, [pd, ud]] of Object.entries(seen)) {
      const me = people.find(q => q !== opp), c = rpCount(board);
      if (c[opp].n - c[me].n === pd && c[opp].up - c[me].up === ud) tally.ok++; else { tally.bad++; if (tally.first.length < 10) tally.first.push([mid, opp, pd, ud, c]); }
    }
    if (exP) { const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];
      desc.push([exP, `discarded ${exDisc.length ? and(exDisc) : 'a card'}${exRet.length ? ` and put ${and(exRet)} back at the bottom of their deck${exRet.length > 1 ? 's' : ''}` : ''}`, 'discard action']); }
    // An effect ends once its card is discarded; from then on placements are the player's own actions again.
    if (endCtx && ctx) { if (ctx.parent) ctx = ctx.parent; ctx.done = true; }
    const lines = lineByMove.get(mid) || [];
    // Keep the BGA lines the descriptions don't cover (extra turns, conceding, card exchanges, …).
    const items = desc.filter((d, i) => !i || d[1] !== desc[i - 1][1] || d[2] !== desc[i - 1][2]).map(([p, t, how]) => ({ p, text: `${p} ${t}`, how }));
    const stasis = desc.some(d => /stasis/.test(d[1])), flareGone = desc.some(d => /discarded Flare/.test(d[1]));
    for (const l of lines) if (!RP_DESCRIBED.has(l[3]) && !(stasis && /stasis/.test(l[6])) && !(flareGone && /discarded a flare/.test(l[6])) && !(exP && /discarded a card/.test(l[6])) || !desc.length) items.push({ p: PEOPLE.includes(l[2]) ? l[2] : null, text: rpNames(l[6]), how: /discarded a card/.test(l[6]) ? 'discard action' : '' });
    if (items.length) descByMove.set(mid, { time: lines.length ? lines[0][1] : null, items });
    if (lines.length) {
      for (const l of lines) { const pl = l[2]; if (people.includes(pl) && l[3] !== 'chose_deck' && (pl !== cur || (l[3] === 'takes' && /extra turn/.test(l[6])))) { cur = pl; turn++; turnOf[pl]++; } }
      snap(mid, lines, marks, items); steps[steps.length - 1].ev = ev;
    } else if (steps.length) { // a move with no log text (board changes, private draws and discards): fold it into the previous step
      const s = steps[steps.length - 1]; s.hand = { Alex: [...hand.Alex], Furf: [...hand.Furf] }; s.deckLeft = { ...deckLeft }; s.tasks = [...tasks]; s.nextTask = nextTask; s.gateway = gateway; s.board = new Map([...board].map(([k, v]) => [k, { ...v }])); s.score = rpScore(score, board, pending); s.pending = { ...pending }; s.frozen = { Alex: [...frozen.Alex], Furf: [...frozen.Furf] }; s.discPile = { Alex: [...discPile.Alex], Furf: [...discPile.Furf] }; s.stasis = { ...stasisP }; s.supply = { Alex: supply.Alex && [...supply.Alex], Furf: supply.Furf && [...supply.Furf] }; s.removed = { Alex: [...removed.Alex], Furf: [...removed.Furf] }; s.marks.push(...marks); s.desc = s.desc.concat(items); s.ev = (s.ev || []).concat(ev);
    }
  }
  // Cards are drawn at the end of the turn, but BGA files the private draw ahead of the move's public lines (the claim, extra draws):
  // put the draws after the claim, behind an "ended their turn" line, and fold BGA's "drew 1 extra card…" lines into them.
  for (const st of steps) st.desc = rpEndTurn(st.desc);
  for (const [k, v] of descByMove) descByMove.set(k, { ...v, items: rpEndTurn(v.items) });
  steps.descByMove = descByMove; steps.school = school; steps.tally = tally;
  return steps;
}
function rpEndTurn(items) {
  if (!items || items.some(it => / ended their turn$/.test(it.text))) return items;
  const isDraw = it => it.p && it.text.startsWith(it.p + ' drew ') && !/drew their starting hand/.test(it.text);
  const draws = items.filter(isDraw); if (!draws.length) return items;
  const p = draws[0].p, rest = items.filter(it => !isDraw(it));
  const extra = draws.filter(it => /^\S+ drew \d+ extra card/.test(it.text)).map(it => it.text.replace(/^\S+ drew /, '').replace(/\b(his|her) deck/, 'their deck'));
  const named = draws.filter(it => !/^\S+ drew \d+ extra card/.test(it.text)).map(it => it.text.replace(/^\S+ drew /, ''));
  const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];
  const out = named.length ? [{ p, text: `${p} drew ${and(named)}${extra.length ? ` (including ${and(extra)})` : ''}`, how: '' }]
    : [{ p, text: `${p} drew ${and(extra)}`, how: '' }];
  // After everything the player did (the claim included), before the end-of-game and extra-turn notices.
  let at = rest.findIndex(it => /end of the game has been triggered|takes an extra turn|^End of game/i.test(it.text)); if (at < 0) at = rest.length;
  return [...rest.slice(0, at), { p, text: `${p} ended their turn`, how: '' }, ...out, ...rest.slice(at)];
}

/* One log entry: the action, then what it was part of (a placement action, a card's effect, a flare…). */
function rpItemHTML(it) { return `${esc(it.text)}${it.how ? ` <span class="how">· ${esc(it.how)}</span>` : ''}`; }

// `decks` (player -> school) picks each player's piece colour when the artwork is on.
function replayBoardSVG(st, size = 468, decks = null) {
  const cell = size / 9, R = new Set(RP_RED), Gr = new Set(RP_GREEN), art = decks && artOn();
  const mk = new Map(); for (const m of st.marks) for (const k of m.slice(1, m[0] === 'move' ? 3 : 2)) mk.set(k, m[0]);
  // The board art (466 px) has its 9×9 grid at 18 px with 47.6 px squares; scale it so the grid lands on ours.
  const k0 = cell / 47.6, lx = art ? -30 : -8, ly = art ? size + 36 : size + 13;
  let out = art ? `<svg viewBox="-42 -24 ${size + 66} ${size + 66}" class="rpboard art" role="img" aria-label="Board"><image href="img/board_hf.jpg" x="${-18 * k0}" y="${-18 * k0}" width="${466 * k0}" height="${466 * k0}"/>`
    : `<svg viewBox="-16 0 ${size + 16} ${size + 18}" class="rpboard" role="img" aria-label="Board">`;
  // Square names used in the log: letters A–I along the bottom, numbers 1–9 up the side.
  for (let i = 1; i <= 9; i++) out += `<text x="${(i - .5) * cell}" y="${ly}" text-anchor="middle" font-size="11" fill="var(--muted)">${'ABCDEFGHI'[i - 1]}</text><text x="${lx}" y="${(9 - i + .5) * cell + 4}" text-anchor="middle" font-size="11" fill="var(--muted)">${i}</text>`;
  for (let r = 1; r <= 9; r++) for (let c = 1; c <= 9; c++) {
    if (!RP_ON(c, r)) continue;
    const k = `${c},${r}`, x = (c - 1) * cell, y = (r - 1) * cell;
    const fill = R.has(k) ? '#e3a596' : Gr.has(k) ? '#b9d6a3' : ((c + r) % 2 ? '#efe3cf' : '#e8dac2');
    if (!art) out += `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${fill}"/>`;
    if (st.gateway === k) out += `<rect x="${x + 3}" y="${y + 3}" width="${cell - 6}" height="${cell - 6}" rx="4" fill="none" stroke="#6b3fa0" stroke-width="3" stroke-dasharray="4 3"/>`;
    if (mk.has(k)) out += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="none" stroke="${mk.get(k) === 'kill' ? '#b23a3a' : '#1f2328'}" stroke-width="2.5"/>`;
    const pc = st.board.get(k);
    if (pc) {
      const cx = x + cell / 2, cy = y + cell / 2, rad = cell * .34, col = pc.p === 'Alex' ? 'var(--alex)' : 'var(--furf)';
      out += `<g${pc.being ? ` class="cn" data-card="${esc(pc.being)}"` : ''}><title>${esc(pc.p || '')} ${['common', 'heroic', 'legendary'][pc.rank] || ''}${pc.being ? ' · ' + esc(pc.being) : ''}</title>`;
      if (art) { out += artPieceSVG(cx, cy, cell * .86, decks[pc.p], pc.rank) + `</g>`; continue; }
      if (pc.rank === 2) out += `<circle cx="${cx}" cy="${cy}" r="${rad + 5}" fill="#d9a520" stroke="#fff" stroke-width="2"/>`;
      out += `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${col}" stroke="#fff" stroke-width="2"/>`;
      if (pc.rank === 1) out += `<circle cx="${cx}" cy="${cy}" r="${rad * .45}" fill="none" stroke="#fff" stroke-width="2.5"/>`;
      if (pc.rank === 2) out += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">L</text>`;
      out += `</g>`;
    }
  }
  return out + `</svg>`;
}

const RP_EVENTS = [['summon', 'Summons'], ['legend', 'Legends'], ['task', 'Tasks'], ['flare', 'Flares']];

/* The replay viewer, drawn into `el` (the game page puts it above the log). */
function mountReplay(el, g, steps, opts = {}) {
  const turnStarts = steps.map((s, i) => i === 0 || s.turn !== steps[i - 1].turn ? i : -1).filter(i => i >= 0);
  let i = Math.min(steps.length - 1, +(sessionStorage.getItem(opts.storeKey || 'rp-' + g.n) || 0)), timer = null;
  const evOn = store.get('tk-rpev', {});
  // Each player's school (Northern/Southern rather than Imperial when BGA's data says which), for piece colours and card art.
  const decks = {}; for (const p of PEOPLE) decks[p] = (steps.school && steps.school[p]) || (g.decks && g.decks[p]) || 'Northern';
  el.innerHTML = `<div class="rpctl panel"><div class="rpbtns"><button class="ghost" id="rpT0" title="previous turn (Shift+←)">⏮</button><button class="ghost" id="rpS0" title="previous action (←)">◀</button><button id="rpPlay" title="play / pause (space)">▶</button><button class="ghost" id="rpS1" title="next action (→)">▶</button><button class="ghost" id="rpT1" title="next turn (Shift+→)">⏭</button></div>
      <div class="rpslider"><input type="range" id="rpR" min="0" max="${steps.length - 1}" value="${i}"><div class="rpticks">${turnStarts.map(t => `<i style="left:${100 * t / Math.max(1, steps.length - 1)}%"></i>`).join('')}</div><div id="rpLanes"></div>
        <div class="rpshow small muted">Show on the timeline: ${RP_EVENTS.map(([k, label]) => `<label><input type="checkbox" data-ev="${k}" ${evOn[k] ? 'checked' : ''}><span class="rpmk rpmk-${k}"></span>${label}</label>`).join('')}<label title="Card and piece artwork or simple icons (also in Settings)"><input type="checkbox" id="rpArt" ${artOn() ? 'checked' : ''}>Artwork</label></div></div><span id="rpPos" class="small muted"></span></div>${opts.bare ? '' : `
    <div class="rpgrid"><div id="rpP-Alex" class="rpside"></div><div class="rpmid"><div class="panel rpbd" id="rpBoard"></div><div id="rpSide"></div></div><div id="rpP-Furf" class="rpside"></div></div>
    <p class="small muted">Rebuilt from BGA's full data for this game, without undone tries. With artwork on, pieces show each player's deck colour (see the piece next to each name); with simple icons, blue = Alex, orange = Furf, a white ring marks a heroic piece and gold with an L a legend. Outlined squares changed in this action (red = something was destroyed); the purple dashed square is the Nethervoid Gateway. Squares are named by column letter and row number, as in the log. Hover a summoned piece or any card name to see the card. Keys: ← → step, Shift+← → turn, space play.</p>`}`;
  const draw = () => {
    const s = steps[i]; sessionStorage.setItem(opts.storeKey || 'rp-' + g.n, i);
    $('#rpR').value = i; $('#rpPos').textContent = s.vstart ? `Start of turn ${s.turn} · step ${i + 1} of ${steps.length}` : !s.p && !s.turn ? `Game set-up · step ${i + 1} of ${steps.length}` : `Turn ${s.turn} · action ${i + 1} of ${steps.length}`;
    if (!opts.bare) $('#rpBoard').innerHTML = replayBoardSVG(s, 468, decks);
    const tl = steps.filter(x => x.turn === s.turn);
    const cnt = rpCount(s.board), flareTag = (c, p) => { const e = rpFlare(c, p, cnt); if (!e) return `<span class="tag">${esc(c)}</span>`; const on = [e.upper && 'upper', e.lower && 'lower'].filter(Boolean); return `<span class="tag ${on.length ? 'leg' : ''}" title="Upper (${esc(e.f.heroic_effect)}) needs the opponent ${e.f.heroic}+ upgraded pieces ahead; lower (${esc(e.f.total_effect)}) needs them ${e.f.total}+ pieces ahead.">${esc(c)}${on.length ? ' · ' + on.join(' + ') + ' ready' : ''}</span>`; };
    // Hands as small cards: name, rank, summoning pattern and effect; flares show both halves and which are usable now.
    const cardBox = (c, p, frozenOnly) => {
      if (artOn() && artTile(c)) { // the card's own art (its text is on it); flares also say which halves are usable now
        const e = /^Flare/.test(c) && rpFlare(c, p, cnt), on = e ? [e.upper && 'upper', e.lower && 'lower'].filter(Boolean) : [];
        return `<div class="rpcard rpart ${on.length ? 'ready' : ''} cn" data-card="${esc(c)}">${artHTML(c, decks[p])}${frozenOnly ? '<div class="rpbadge">❄ frozen effect</div>' : ''}${on.length ? `<div class="rpbadge">${on.join(' + ')} ready</div>` : ''}</div>`;
      }
      if (/^Flare/.test(c)) {
        const e = rpFlare(c, p, cnt); if (!e) return `<div class="rpcard"><h5>${esc(c)}</h5></div>`;
        return `<div class="rpcard ${e.upper || e.lower ? 'ready' : ''}"><h5>${esc(c)}<span>Flare</span></h5><p class="${e.upper ? '' : 'off'}"><b>Upper</b> (${e.f.heroic}+ upgraded ahead${e.upper ? ', ready' : ''}): ${esc(e.f.heroic_effect)}</p><p class="${e.lower ? '' : 'off'}"><b>Lower</b> (${e.f.total}+ pieces ahead${e.lower ? ', ready' : ''}): ${esc(e.f.total_effect)}</p></div>`;
      }
      const k = allCards().find(x => x.name === c); if (!k) return `<div class="rpcard"><h5>${esc(c)}</h5></div>`;
      const leg = S.cards.legends.some(l => l.name === c);
      if (frozenOnly) return `<div class="rpcard" style="--c:var(--${k.deck},var(--${fam(k.deck)},#999))"><h5>${esc(c)}<span>Frozen</span></h5><p>❄ ${esc((k.effect || '').split(/❄\s*Frozen:\s*/)[1] || k.effect || '')}</p></div>`;
      return `<div class="rpcard ${leg ? 'leg' : ''}" style="--c:var(--${k.deck},var(--${fam(k.deck)},#999))"><h5>${esc(c)}<span>${leg ? 'Legend' : LEVEL[k.level] || ''}</span></h5>${patternHTML(k.pattern, 12)}<p>${esc(k.effect || '')}</p></div>`;
    };
    // Tasks on offer: the task card itself (artwork), or its name, points and requirement.
    const taskBox = t => { const k = S.cards.tasks.find(x => x.name === t);
      if (artOn() && artTile(t)) return `<div class="cn rptask-art" data-card="${esc(t)}">${artHTML(t)}</div>`;
      return `<div class="rpcard"><h5>${esc(t)}<span>${k ? `${k.value} pt${k.value === 1 ? '' : 's'}` : ''}</span></h5>${k ? `<p>${esc(k.task)}</p>` : ''}</div>`; };
    // Hands are shown beings first, then legends, then the flare.
    const handOrder = c => /^Flare/.test(c) ? 2 : S.cards.legends.some(l => l.name === c) ? 1 : 0;
    // One panel per player (Alex left, Furf right on wide screens): score, pieces, deck, pending being and hand.
    // o.head replaces the score (and the deck count) in the header; o.noTag drops the "to play" tag.
    const playerHTML = (p, o = {}) => `<div class="panel rpp ${s.p === p && !o.noTag ? 'turn' : ''}" style="--c:var(--${p === 'Alex' ? 'alex' : 'furf'})">
      <div class="rpph">${artOn() ? `<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">${artPieceSVG(13, 13, 26, decks[p], 0)}</svg>` : ''}<b class="p-${p}">${p}</b>${s.p === p && !o.noTag ? '<span class="tag">to play</span>' : ''}${o.head || `<span class="rpsc">${s.score[p] || 0}<small> pts</small></span>`}</div>
      <p class="small muted" style="margin:4px 0 0">${cnt[p].n} pieces on the board (${cnt[p].up} upgraded)${s.deckLeft[p] != null && !o.head ? ` · ${s.deckLeft[p]} cards in deck` : ''}</p>
      <h4 style="margin:10px 0 4px">Hand</h4><div class="rpcards" data-nocard>${s.hand[p].map((c, i) => [handOrder(c), i, c]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => cardBox(x[2], p)).join('') || '<span class="small muted">empty</span>'}</div>
      ${s.pending && s.pending[p] ? `<h4 style="margin:10px 0 4px">Pending being <span class="small muted">(−2 points until summoned)</span></h4><div class="rpcards" data-nocard>${cardBox(s.pending[p], p)}</div>` : ''}
      ${s.frozen && s.frozen[p] && s.frozen[p].length ? `<h4 style="margin:10px 0 4px">Frozen effect <span class="small muted">(can be thawed for free)</span></h4><div class="rpcards" data-nocard>${s.frozen[p].map(c => cardBox(c, p, true)).join('')}</div>` : ''}</div>`;
    const logHTML = `<div class="panel"><p class="small" style="margin:0">Turn ${s.turn}${s.p ? ` · <span class="p-${s.p}">${s.p}</span>'s turn ${s.own}` : ''}</p>
      <h4 style="margin:8px 0 6px">This turn</h4><ol class="rplog">${tl.map(x => x.desc.map(it => `<li class="${x === s ? 'on' : ''}">${rpItemHTML(it)}</li>`).join('')).join('')}</ol></div>`;
    if (opts.bare) opts.onStep(s, i, { playerHTML, logHTML, cardBox, decks, playing: !!timer });
    else { for (const p of PEOPLE) $('#rpP-' + p).innerHTML = playerHTML(p);
    $('#rpSide').innerHTML = `<div class="panel"><p class="small" style="margin:0">Turn ${s.turn}${s.p ? ` · <span class="p-${s.p}">${s.p}</span>'s turn ${s.own}` : ''}</p>
      <h4 style="margin:8px 0 6px">This turn</h4><ol class="rplog">${tl.map(x => x.desc.map(it => `<li class="${x === s ? 'on' : ''}">${rpItemHTML(it)}</li>`).join('')).join('')}</ol></div>
      <div class="panel"><h4 style="margin:0 0 6px">Tasks on offer</h4><div class="rptasks" data-nocard>${s.tasks.map(t => taskBox(t)).join('')}</div>${s.nextTask ? `<div class="small muted" style="margin-top:6px">Next up: ${cardSpan(s.nextTask)}</div>` : ''}</div>
      ${s.turn >= 1 && !opts.onStep ? `<p class="small"><a href="#/replay/${g.n}/${s.turn}">Open this turn on the Replay page</a></p>` : ''}`; }
    const on = document.querySelector('.rplog li.on'); if (on) { const box = on.parentElement; box.scrollTop = Math.max(0, on.offsetTop - box.offsetTop - box.clientHeight / 2); }
    if (opts.onStep && !opts.bare) opts.onStep(s, i);
  };
  const go = k => { i = Math.max(0, Math.min(steps.length - 1, k)); draw(); };
  // Optional marker lanes under the slider: one row per chosen kind of event, coloured by player; click a marker to jump there.
  const lanes = () => {
    const on = RP_EVENTS.filter(([k]) => evOn[k]), last = Math.max(1, steps.length - 1);
    $('#rpLanes').innerHTML = on.map(([k, label]) => `<div class="rplane" title="${label}">${steps.map((st, j) => (st.ev || []).filter(e => e.k === k).map(e =>
      `<button class="rpmk rpmk-${k} p-${e.p} cn" style="left:${100 * j / last}%" data-i="${j}" data-card="${esc(e.card || e.name)}" data-ctx="Turn ${st.turn} · ${esc(e.p)} ${({ summon: 'summoned', legend: 'summoned', task: 'claimed', flare: 'played' })[k]} ${esc(e.name)}" aria-label="Turn ${st.turn}: ${esc(e.p)} · ${esc(e.name)}"></button>`).join('')).join('')}</div>`).join('');
    for (const b of document.querySelectorAll('#rpLanes .rpmk')) b.onclick = () => go(+b.dataset.i);
  };
  for (const c of el.querySelectorAll('.rpshow input')) c.onchange = () => { evOn[c.dataset.ev] = c.checked; store.set('tk-rpev', evOn); lanes(); };
  lanes();
  $('#rpArt').onchange = e => { store.set('tk-art', e.target.checked ? 'art' : 'icons'); draw(); };
  $('#rpR').oninput = e => go(+e.target.value);
  // opts.starts (game analysis page): turn buttons and the slider land on turn starts, where the position can be edited.
  const snap = v => { let b = opts.starts[0] || 0; for (const k of opts.starts) if (k <= v) b = k; return b; };
  if (opts.starts) $('#rpR').onchange = e => go(snap(+e.target.value));
  $('#rpS0').onclick = () => go(i - 1); $('#rpS1').onclick = () => go(i + 1);
  if (opts.starts) { $('#rpT0').onclick = () => go(snap(i - 1)); $('#rpT1').onclick = () => { const k = opts.starts.find(k => k > i); go(k == null ? steps.length - 1 : k); }; }
  else $('#rpT0').onclick = () => { const t0 = steps.findIndex(x => x.turn === steps[i].turn); go(i > t0 ? t0 : steps.findIndex(x => x.turn === steps[i].turn - 1)); };
  if (!opts.starts) $('#rpT1').onclick = () => { const k = steps.findIndex(x => x.turn === steps[i].turn + 1); go(k >= 0 ? k : steps.length - 1); };
  const stop = () => { const was = !!timer; clearInterval(timer); timer = null; const b = $('#rpPlay'); if (b) b.textContent = '▶'; if (was && opts.bare && el.isConnected) draw(); };
  $('#rpPlay').onclick = () => { if (timer) return stop(); $('#rpPlay').textContent = '⏸'; timer = setInterval(() => { if (!el.isConnected || !$('#rpR') || i >= steps.length - 1) return stop(); go(i + 1); }, 700); if (opts.bare) draw(); };
  const key = e => { if (!el.isConnected || !$('#rpR')) { document.removeEventListener('keydown', key); return; } if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.id !== 'rpR') return;
    if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? $('#rpT1').click() : go(i + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? $('#rpT0').click() : go(i - 1); } else if (e.key === ' ') { e.preventDefault(); $('#rpPlay').click(); } };
  document.addEventListener('keydown', key);
  draw();
  return { go: k => go(k) };
}
