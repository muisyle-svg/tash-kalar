/* Per-game extras derived from a cleaned BGA log. Shared by the site (on import) and the backfill script (node).
   lines: [[move, time, player('Alex'|'Furf'|''), action, detail, undone(0|1), text], ...]
   Returns:
     turns         total turns in the game
     turn_seq      string of 'A'/'F', one letter per turn in order (whose turn it was); lower case = an extra turn (Time Elemental)
     trigger_turn  number of turns completed when the end of the game was triggered (null if never)
     summons       {p: [card, ...]} in order
     summon_turn   {p: [own turn number of each summon]}
     tasks         {p: [task, ...]}, task_turn {p: [own turn number]}
     flares        {p: {upper, lower, both, discarded}}
     first_legend  who summoned the first legend
     fx            {p: {card: [common, heroic, legendary destroyed, upgrades, converts, downgrades, moves, actions gained]}}
                   effects credited to the card whose summon (or warp / frozen effect) they followed in the same turn.
                   Common-piece placements are not counted: they can't be told apart from the normal place action.
                   fx[p]._extra holds everything that happened during Time Elemental extra turns, whatever caused it. */
const FX_KEYS = ['common', 'heroic', 'legendary', 'upgrades', 'converts', 'downgrades', 'moves', 'actions'];
function deriveExtras(lines, legends, people) {
  people = people || ['Alex', 'Furf'];
  const isLegend = new Set(legends || []);
  const kept = lines.filter(l => !l[5]);
  const turnOf = {}; people.forEach(p => turnOf[p] = 0);
  const out = { turns: 0, turn_seq: '', trigger_turn: null, summons: {}, summon_turn: {}, tasks: {}, task_turn: {}, flares: {}, first_legend: null, fx: {} };
  people.forEach(p => { out.summons[p] = []; out.summon_turn[p] = []; out.tasks[p] = []; out.task_turn[p] = []; out.flares[p] = { upper: 0, lower: 0, both: 0, discarded: 0 }; out.fx[p] = {}; });
  let cur = null, src = null, inExtra = false;
  const newTurn = (p, extra) => { inExtra = !!extra; cur = p; turnOf[p]++; out.turns++; out.turn_seq += extra ? p[0].toLowerCase() : p[0]; src = null; };
  const credit = (p, i, n = 1) => { if (inExtra) { const e = out.fx[p]._extra = out.fx[p]._extra || [0, 0, 0, 0, 0, 0, 0, 0]; e[i] += n; } if (!src) return; const a = out.fx[p][src] = out.fx[p][src] || [0, 0, 0, 0, 0, 0, 0, 0]; a[i] += n; };
  const killIdx = t => /legendary/.test(t) ? 2 : /heroic/.test(t) ? 1 : 0;
  for (const l of kept) {
    const p = l[2], a = l[3], t = l[6] || '';
    if (out.trigger_turn == null && /end of the game has been triggered/i.test(t)) out.trigger_turn = out.turns;
    if (!people.includes(p) || a === 'chose_deck' || a === 'game_end' || a === 'other') continue;
    if (p !== cur) newTurn(p);
    else if (a === 'takes' && /extra turn/i.test(t)) { newTurn(p, true); continue; }
    if (a === 'summoned' && l[4]) {
      out.summons[p].push(l[4]); out.summon_turn[p].push(turnOf[p]);
      if (!out.first_legend && isLegend.has(l[4])) out.first_legend = p;
      src = l[4];
      out.fx[p][src] = out.fx[p][src] || [0, 0, 0, 0, 0, 0, 0, 0];
      if (/destroyed/.test(t)) credit(p, killIdx(t));
    } else if (a === 'claimed') {
      const m = t.match(/claimed (.+?)\s*$/); if (m) { out.tasks[p].push(m[1]); out.task_turn[p].push(turnOf[p]); }
    } else if (a === 'invoked' && /flare/i.test(t)) {
      const k = /both/i.test(t) ? 'both' : /upper/i.test(t) ? 'upper' : /lower/i.test(t) ? 'lower' : 'upper';
      out.flares[p][k]++; src = null;
    } else if (a === 'discarded') { if (/flare/i.test(t)) out.flares[p].discarded++; src = null; }
    else if ((a === 'played' || a === 'thawed') && /'s (warp|frozen) effect/.test(t)) { const m = t.match(/(?:played|thawed) (.+?)'s (?:warp|frozen) effect/); src = m ? m[1] : null; }
    else if (a === 'destroyed') credit(p, killIdx(t));
    else if (a === 'moved') { credit(p, 6); if (/destroyed/.test(t)) credit(p, killIdx(t)); }
    else if (a === 'upgraded') credit(p, 3);
    else if (a === 'placed' && /heroic/.test(t)) credit(p, 3);
    else if (a === 'converted') credit(p, 4);
    else if (a === 'downgraded') credit(p, 5);
    else if (a === 'gained' && /action/.test(t)) credit(p, 7);
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = { deriveExtras, FX_KEYS };
