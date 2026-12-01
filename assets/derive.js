/* Per-game extras derived from a cleaned BGA log. Shared by the site (on import) and the backfill script (node).
   lines: [[move, time, player('Alex'|'Furf'|''), action, detail, undone(0|1), text], ...]
   legends: array of legend names. Returns {turns, summons, summon_turn, tasks, task_turn, flares, first_legend}. */
function deriveExtras(lines, legends, people) {
  people = people || ['Alex', 'Furf'];
  const isLegend = new Set(legends || []);
  const kept = lines.filter(l => !l[5]);
  const turnOf = {}; people.forEach(p => turnOf[p] = 0);
  const out = { turns: 0, summons: {}, summon_turn: {}, tasks: {}, task_turn: {}, flares: {}, first_legend: null };
  people.forEach(p => { out.summons[p] = []; out.summon_turn[p] = []; out.tasks[p] = []; out.task_turn[p] = []; out.flares[p] = { upper: 0, lower: 0, both: 0, discarded: 0 }; });
  let cur = null;
  for (const l of kept) {
    const p = l[2], a = l[3], t = l[6] || '';
    if (!people.includes(p) || a === 'chose_deck' || a === 'game_end' || a === 'other') continue;
    if (p !== cur) { cur = p; turnOf[p]++; out.turns++; }
    if (a === 'summoned' && l[4]) {
      out.summons[p].push(l[4]); out.summon_turn[p].push(turnOf[p]);
      if (!out.first_legend && isLegend.has(l[4])) out.first_legend = p;
    } else if (a === 'claimed') {
      const m = t.match(/claimed (.+?)\s*$/); if (m) { out.tasks[p].push(m[1]); out.task_turn[p].push(turnOf[p]); }
    } else if (a === 'invoked' && /flare/i.test(t)) {
      const k = /both/i.test(t) ? 'both' : /upper/i.test(t) ? 'upper' : /lower/i.test(t) ? 'lower' : 'upper';
      out.flares[p][k]++;
    } else if (a === 'discarded' && /flare/i.test(t)) out.flares[p].discarded++;
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = { deriveExtras };
