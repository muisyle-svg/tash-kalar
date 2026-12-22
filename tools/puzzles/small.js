/* Makes small teaching positions: takes the board of a real turn, swaps in a hand of one to three cards and looks for a task that only one line of play
   reaches; then removes and downgrades pieces for as long as that stays true, so that only the bare necessities are left.
     node tools/puzzles/small.js <recipe,...|all> [seconds] [seed] [out.json]
   Every card in the hand has to be summoned in the solution. Recipe: cards = hands to try ([[card, ...], ...]), acts = actions, flare = flares to try, tasks = tasks to try (all when left out), plays = plays in the
   solution, spots = different summons (being + square) that must be possible, need = what every solution must do (see mine.js), max = most pieces. */
'use strict';
const fs = require('fs'), { games, SV, positions, everyEnd, planOf, posOf, Seen } = require('./lib.js');
const one = (...c) => c.map(x => [x]), PLACE = ['Red Conquest', 'Green Conquest', 'Color Conquest', 'Center Cross', 'Line Dominance', 'Diagonals', 'Side Chain', 'Corner Chain', 'Imprisonment', 'Envelopment', 'Central Dominance'], KILL = ['Destruction', 'Devastation', 'Heroic Destruction', 'Heroic Devastation', 'End of Legends'];
const RECIPES = {
  // Summoning: which spot, then beings whose effect adds pieces, then one being that completes the pattern of the next.
  s1: { cards: one('Everfrost Sentinel', 'Forest Mystic', 'Kiskin Spirit', 'Crystal Grower', 'Frostweave Summoner', 'Winter Whisperer'), acts: 1, tasks: PLACE, plays: 1, spots: 4, max: 13 },
  s2: { cards: one('Clan Healer', 'Summoner', 'Kiskin Farseeders', 'Chronicler', 'Sapling', 'High Priestess', 'Woodland Druid', 'Clan Guardian', 'Dryad', 'Sylvan Princess'), acts: 1, tasks: PLACE, plays: 1, spots: 3, max: 13 },
  s3: { cards: [['Sapling', 'Forest Mystic'], ['Kiskin Farseeders', 'Kiskin Spirit'], ['Messenger', 'Summoner'], ['Chronicler', 'Summoner'], ['Clan Healer', 'Ritual Keeper'], ['Clan Guardian', 'Clan Healer'], ['Crystal Grower', 'Everfrost Sentinel'], ['Naiad', 'Sapling']], acts: 2, plays: 2, spots: 5, max: 13 },
  // Movement
  m1: { cards: one('Herald', 'Messenger', 'Naiad', 'Snow Fox', 'Hungry Bear', 'Wild Eagle', 'Eagle Lord', 'War Drummer'), acts: 1, tasks: PLACE, plays: 1, spots: 3, max: 13 },
  m2: { cards: one('Infantry Captain', 'Cavalry Captain', 'Master of Intrigue', 'Hypnotist', 'Warlord', 'Wolf Rider', 'Centaur Chieftain', 'Charging Buck', 'War Sled', 'Kiskin Boughrunner', 'Frost Imp', 'Herald'), acts: 1, tasks: [...PLACE, 'Isolation'], plays: 1, spots: 3, max: 14 },
  m3: { cards: [['Herald', 'Infantry Captain'], ['Herald', 'Cavalry Captain'], ['Messenger', 'Master of Intrigue'], ['Naiad', 'Centaur Chieftain'], ['Charging Buck', 'Kiskin Boughrunner'], ['Dire Wolf', 'War Drummer'], ['Hungry Bear', 'Eagle Lord'], ['Snow Fox', 'War Sled']], acts: 2, tasks: [...PLACE, 'Isolation'], plays: 2, spots: 5, max: 14 },
  // Destruction
  d1: { cards: one('Cannon', 'Gun Tower', 'Kiskin Leafsplitter', 'Hill Giant', 'Mountain Troll', 'Snow Monster', 'Champion', 'Legend Slayer', 'Deathbringer', 'Clan Axeman', 'Assassin'), acts: 1, tasks: KILL, plays: 1, spots: 3, max: 13 },
  d2: { cards: one('Dire Wolf', 'Knight', 'Wolf Rider', 'Warlord', 'War Sled', 'Polar Bear', 'Centaur Spearman', 'Blood Shaman', 'Glacier Giant', 'Werewolf', 'Infantry Captain'), acts: 1, tasks: KILL, plays: 1, spots: 3, max: 13 },
  d3: { cards: [['Cannon', 'Swordmaster'], ['Gun Tower', 'Assassin'], ['Champion', 'Cannon'], ['Hill Giant', 'Clan Axeman'], ['Blood Shaman', 'Dire Wolf'], ['Kiskin Leafsplitter', 'Centaur Spearman'], ['Snow Monster', 'Polar Bear'], ['Knight', 'Gun Tower']], acts: 2, tasks: KILL, plays: 2, spots: 5, max: 14 },
  // Extra actions
  a1: { cards: [['Unicorn', 'Sapling'], ['Unicorn', 'Kiskin Boughrunner'], ['War Summoner', 'Clan Healer'], ['Time Mage', 'Messenger'], ['Time Mage', 'Herald'], ['Ritual Master', 'Dire Wolf'], ['War Summoner', 'Hill Giant'], ['Mountain Troll', 'Clan Axeman'], ['Time Mage', 'Gun Tower'], ['Unicorn', 'Kiskin Leafsplitter']], acts: 1, plays: 2, spots: 4, need: 'more', max: 13 },
  a2: { cards: [['Unicorn', 'Sapling'], ['Unicorn', 'Dryad'], ['War Summoner', 'Ritual Master'], ['Time Mage', 'Summoner'], ['Time Mage', 'Infantry Captain'], ['Ritual Master', 'Clan Healer'], ['War Summoner', 'Mountain Troll'], ['Ritual Master', 'Hungry Bear'], ['Time Mage', 'Cannon'], ['Unicorn', 'Sylvan Queen']], acts: 1, plays: 3, spots: 4, need: 'more', max: 13 },
  a3: { cards: [['War Summoner', 'Ritual Master', 'Clan Healer'], ['War Summoner', 'Mountain Troll', 'Ritual Master'], ['Time Mage', 'Herald', 'Cannon'], ['Time Mage', 'Chronicler', 'Infantry Captain'], ['Unicorn', 'Sapling', 'Dryad'], ['Unicorn', 'Woodland Druid', 'Naiad']], acts: 1, plays: 3, spots: 6, need: 'more', max: 14 },
  // Flares: usable from the start, then only after giving up pieces of your own
  f1: { cards: one('Herald', 'Dire Wolf', 'Sapling', 'Messenger', 'Clan Axeman', 'Hungry Bear', 'Naiad', 'Swordmaster', 'Snow Fox', 'Clan Healer'), acts: 1, flare: [2, 5, 8, 10, 11], plays: 2, spots: 2, max: 14 },
  f2: { cards: one('Assassin', 'Clan Axeman', 'Dire Wolf', 'Hill Giant', 'Blood Shaman', 'Cannon', 'Gun Tower', 'Hungry Bear', 'Kiskin Leafsplitter', 'Sapling', 'Herald', 'High Priestess', 'Ice Queen', 'War Drummer'), acts: 1, flare: [0, 2, 3, 5, 6, 7, 8, 10, 11], plays: 2, spots: 2, need: 'flare', max: 14 },
  f3: { cards: [['Assassin', 'Herald'], ['Clan Axeman', 'Wolf Rider'], ['Hungry Bear', 'Hill Giant'], ['Gun Tower', 'Messenger'], ['Blood Shaman', 'Clan Healer'], ['Cannon', 'Infantry Captain'], ['Dryad', 'Sapling']], acts: 1, flare: [2, 6, 7, 11], plays: 3, spots: 2, need: 'flare', max: 15 },
  // Legends
  l1: { cards: one('Fire Dragon', 'Bone Catapult', 'Hell Bull', 'Storm Elemental', 'Angel of Death', 'The Eldest Tree', 'Fire Elemental', 'Earth Elemental', 'Two-Headed Dragon'), acts: 1, plays: 1, spots: 2, max: 14 },
  l2: { cards: [['Chronicler', 'Hell Bull'], ['Chronicler', 'Fire Dragon'], ['Sapling', 'Bone Catapult'], ['Woodland Druid', 'The Eldest Tree'], ['Ritual Keeper', 'Angel of Death'], ['Messenger', 'Storm Elemental'], ['Clan Guardian', 'Hell Bull'], ['High Priestess', 'Earth Elemental'], ['Naiad', 'Two-Headed Dragon'], ['Herald', 'Titan']], acts: 2, plays: 2, spots: 4, max: 14 },
  l3: { cards: [['Unicorn', 'Sapling', 'Hell Bull'], ['Time Mage', 'Chronicler', 'Bone Catapult'], ['War Summoner', 'Clan Guardian', 'Storm Elemental'], ['Time Mage', 'Messenger', 'The Eldest Tree'], ['Ritual Master', 'Clan Healer', 'Angel of Death'], ['Unicorn', 'Naiad', 'Fire Dragon']], acts: 2, plays: 3, spots: 6, need: 'more', max: 15 },
};
const NEED = { more: 1, flare: 2, own: 4, over: 8 }, ALL = Object.keys(SV.TASKS), [names, secs, seed0, out] = [process.argv[2] || 'all', +(process.argv[3] || 50), +(process.argv[4] || 1), process.argv[5] || 'small.json'];
let seed = seed0 * 7919; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const seen = new Seen(18), mine = s => { let n = 0; for (const v of s.b) n += v > 0; return n; };
// Search the turn. With a task: { wins, plans, ... } for it, or null as soon as it breaks the recipe. Without: the tasks that few endings meet.
function look(pos, r, tasks, W) {
  const s0 = SV._.initState(pos), open = tasks.filter(t => !SV.TASKS[t](s0)), res = {}, spots = new Set(), ready = pos.flare < 0 ? {} : SV.flareReady(pos); let ends = 0, bad = false;
  const ok = everyEnd(pos, 90000, (s, trail, labs) => {
    ends++; for (const l of labs) if (l[0] === 'summon') spots.add(l[1] + l[2]);
    for (const t of open) {
      const g = res[t]; if (g && g.dead || !SV.TASKS[t](s)) continue; const x = g || (res[t] = { b: new Map(), plans: new Set(), need: 15, min: 99 });
      let m = 0; for (let i = 1; i < trail.length; i++) { const a = trail[i - 1], c = trail[i], l = c.lab; if (c.act > a.act) m |= 1; if (l && l[0] === 'flare' && !ready.upper && !ready.lower) m |= 2; if (l && l[0] === 'summon' && a.b[l[2]] > 0) m |= 8; if (mine(c) < mine(a)) m |= 4; }
      x.b.set(Array.from(s.b).join(''), 1); x.plans.add(planOf(labs)); x.need &= m; x.min = Math.min(x.min, labs.length); if (x.b.size > W || x.min < r.plays || pos.hand.some(c => !labs.some(l => l[0] === 'summon' && l[1] === c)) || (r.need && !(x.need & NEED[r.need]))) { x.dead = true; if (tasks.length === 1) { bad = true; return true; } }
    }
  }, seen);
  if (!ok || bad || spots.size < r.spots) return null;
  return Object.entries(res).filter(([, x]) => !x.dead && x.min === r.plays && x.plans.size === 1).map(([task, x]) => ({ task, ends, wins: x.b.size, plan: [...x.plans][0], spots: spots.size, need: Object.keys(NEED).filter(k => x.need & NEED[k]) }));
}
(async () => {
  const src = (await positions(games.filter(g => g.type === 'bga').map(g => g.n))).map(p => p.pos.board).filter(b => Object.keys(b).length >= 10), rows = [], used = names === 'all' ? Object.keys(RECIPES) : names.split(',');
  for (const name of used) {
    const r = RECIPES[name], stop = Date.now() + secs * 1000 / used.length, count = {}; let tried = 0;
    while (Date.now() < stop) {
      tried++; let board = { ...pick(src) }; const hand = pick(r.cards), key0 = hand.join('+'); const flare = r.flare ? pick(r.flare) : -1;
      const drop = rnd() * .4; for (const k of Object.keys(board)) if (rnd() < drop) delete board[k];
      if (r.flare) { // take your pieces away until the flare is usable; when it has to be made usable, put the last one or two back
        const own = shuffle(Object.keys(board).filter(k => board[k] > 0)), out = [], on = () => { const f = SV.flareReady(posOf(board, hand, r.acts, flare)); return f.upper || f.lower; };
        while (!on() && own.length) { const k = own.pop(); out.push([k, board[k]]); delete board[k]; } if (!own.length) continue;
        if (r.need === 'flare') { if (!out.length) continue; for (const [k, v] of out.slice(rnd() < .5 ? -1 : -2)) board[k] = v; }
      }
      const hits = look(posOf(board, hand, r.acts, flare), r, r.tasks || ALL, 2); if (!hits || !hits.length) continue;
      const hit = pick(hits.filter(h => !(count[key0 + h.task] >= 3))); if (!hit) continue; const fine = b => { const x = look(posOf(b, hand, r.acts, flare, hit.task), r, [hit.task], 2); return x && x[0]; };
      let best = null;
      for (let go = 0; go < 2; go++) {
        let b = { ...board }, last = fine(b), moved = true; if (!last) break;
        while (moved) { moved = false; for (const k of shuffle(Object.keys(b))) { const c = { ...b }; delete c[k]; const x = fine(c); if (x) { b = c; last = x; moved = true; } } }
        for (const k of Object.keys(b)) while (Math.abs(b[k]) > 1) { const c = { ...b, [k]: b[k] - Math.sign(b[k]) }, x = fine(c); if (!x) break; b = c; last = x; }
        if (!best || Object.keys(b).length < Object.keys(best.b).length) best = { b, last };
      }
      if (!best || Object.keys(best.b).length > r.max) continue; count[key0 + hit.task] = (count[key0 + hit.task] || 0) + 1;
      rows.push({ recipe: name, hand, acts: r.acts, flare, pieces: Object.keys(best.b).length, ...best.last, board: best.b });
    }
    console.log(name, tried, 'tried', rows.filter(x => x.recipe === name).length, 'found');
  }
  fs.writeFileSync(out, JSON.stringify(rows));
})();
