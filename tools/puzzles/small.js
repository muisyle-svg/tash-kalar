/* Makes small teaching positions: takes the board of a real turn, swaps in a hand of one to three cards and looks for a task that only one line of play
   reaches; then removes and downgrades pieces for as long as that stays true, so that only the bare necessities are left.
     node tools/puzzles/small.js <recipe,...|all> [seconds] [seed] [out.json]
   Every card in the hand has to be summoned in the solution. Recipe: cards = hands to try ([[card, ...], ...]), acts = actions, flare = flares to try, tasks = tasks to try (all when left out), plays = plays in the
   solution, spots = different summons (being + square) that must be possible, need = what every solution must do (see mine.js), max = most pieces. */
'use strict';
const fs = require('fs'), { games, SV, E, positions, everyEnd, planOf, posOf, cards, Seen } = require('./lib.js');
const one = (...c) => c.map(x => [x]), PLACE = ['Red Conquest', 'Green Conquest', 'Color Conquest', 'Center Cross', 'Line Dominance', 'Diagonals', 'Side Chain', 'Corner Chain', 'Imprisonment', 'Envelopment', 'Central Dominance'], KILL = ['Destruction', 'Devastation', 'Heroic Destruction', 'Heroic Devastation', 'End of Legends'];
const MORE = ['Unicorn', 'War Summoner', 'Time Mage', 'Ritual Master', 'Mountain Troll', 'Champion', 'Demon of Greed', 'Translocationist'], ADD = ['Summoner', 'Clan Healer', 'Kiskin Farseeders', 'Dryad', 'Sylvan Queen', 'Sylvan Princess', 'Acolyte of Growth', 'Gate Keeper', 'Chronicler', 'Paradox Worm', 'Forest Ancient', 'Crystal Mirror', 'Polarity Queen'];
const MOVE = ['Herald', 'Messenger', 'Naiad', 'Snow Fox', 'Hungry Bear', 'Frost Imp', 'War Drummer', 'Cavalry Captain', 'Infantry Captain', 'Charging Buck', 'Shadow Imp', 'Hypnotist', 'Warlord', 'Ice Queen', 'Time Traveler', 'Demon of Lust'], LOSE = ['Assassin', 'Hungry Bear', 'Cavalry Captain', 'Hill Giant', 'Blood Shaman', 'Demon of Greed', 'War Drummer', 'Clan Axeman', 'Cannon', 'Gun Tower', 'Herald', 'High Priestess', 'Dire Wolf', 'Wolf Rider', 'Kiskin Boughrunner', 'Ice Queen', 'Titan', 'Hell Bull', 'Bone Catapult', 'Fire Dragon', 'Dryad', 'Infantry Captain'];
const BLAST = ['Cannon', 'Bomb', 'Hill Giant', 'Mountain Troll', 'Snow Monster', 'Kiskin Leafsplitter', 'Blood Shaman', 'Knight', 'Wolf Rider', 'War Sled', 'Infantry Captain', 'Demon of Wrath', 'Lesser Shadow Twin', 'Warlord', 'Fire Dragon', 'Fire Elemental', 'Bone Catapult', 'Hell Bull', 'Storm Elemental', 'Leviathan', 'Glacier Giant', 'Hell Rider'];
const HUNT = ['Assassin', 'Champion', 'Legend Slayer', 'Deathbringer', 'Iris of Eternity', 'Hell Hound', 'Angel of Death', 'Bone Catapult', 'Hell Bull', 'Storm Elemental', 'Glacier Giant', 'Gate of Oblivion'];
const HUNT3 = HUNT.filter(c => c !== 'Deathbringer' && c !== 'Gate of Oblivion'), MASS = ['Bone Catapult', 'Hell Bull', 'Storm Elemental', 'Glacier Giant', 'Leviathan']; // HUNT3: without the cards that count a piece twice
const NOTYET = ['Sapling', 'Everfrost Sentinel', 'Forest Mystic', 'Kiskin Spirit', 'Demon of Sloth', 'Glacier Giant', 'Merchant of Time', 'Frozen Chest', 'Doppelganger']; // cards left out of new puzzles
const UP = ['Greater Shadow Twin', 'Lesser Shadow Twin', 'Chronicler', 'High Priestess', 'Ritual Keeper', 'Woodland Druid', 'Tree Shepherd', 'Gate Keeper', 'Clan Guardian', 'Crystal Grower', 'Earth Elemental', 'Angel of Death', 'The Eldest Tree', 'Two-Headed Dragon']; // they make a piece heroic
const TWIN = ['Greater Shadow Twin', 'Lesser Shadow Twin'], MORE2 = ['Unicorn', 'War Summoner', 'Time Mage', 'Ritual Master'], HERO = cards.decks.flatMap(d => d.cards).filter(c => c.level === 2 && /[SXY]/.test(c.pattern.join('')) && !MORE.includes(c.name) && !NOTYET.includes(c.name)).map(c => c.name);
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
  // Puzzles: no formation is ready, the play itself has to make it (built = beings whose formation is not there at the start). pool = [cards that must be
  // there, others], size = cards in the hand, same = all of one school, mix = at least two, decoy = cards added that no solution needs. Boards are grown until every card can be summoned.
  p1: { pool: [MOVE, 'ANY'], size: 2, same: 1, acts: 2, plays: 2, built: 1, place: 0, spots: 6, max: 12 },
  p2: { pool: [ADD, 'ANY'], size: 2, same: 1, acts: 2, plays: 2, built: 1, place: 0, spots: 6, max: 12 },
  q1: { pool: [MORE, 'ANY'], size: 2, same: 1, acts: 1, plays: 2, built: 1, place: 1, spots: 5, need: 'more', max: 12 },
  q2: { pool: [MORE, 'ANY'], size: 3, same: 1, acts: 1, plays: 3, built: 2, place: 1, spots: 7, need: 'more', max: 14 },
  q7: { pool: [MORE, 'ANY'], size: 2, mix: 1, acts: 1, plays: 2, built: 1, place: 1, spots: 5, need: 'more', max: 12, decoy: 2 },
  q3: { pool: [MORE, 'ANY'], size: 3, mix: 1, acts: 1, plays: 3, built: 2, place: 1, spots: 8, need: 'more', max: 14, decoy: 1 },
  q4: { pool: [MORE, 'ANY', 'LEGEND'], size: 3, same: 1, acts: 1, plays: 3, built: 2, place: 1, spots: 5, need: 'more', max: 14 },
  q5: { pool: [MORE, MORE, 'ANY'], size: 4, mix: 1, acts: 1, plays: 4, built: 2, place: 1, spots: 9, need: 'more', max: 15, decoy: 1 },
  q6: { pool: [MORE, MORE, 'ANY', 'LEGEND'], size: 4, mix: 1, acts: 1, plays: 4, built: 2, place: 1, spots: 7, need: 'more', max: 15, decoy: 1 },
  o1: { pool: [LOSE, 'ANY'], size: 2, same: 1, acts: 1, flare: [2, 6, 7, 11], plays: 3, built: 1, place: 1, spots: 4, need: 'flare', max: 14 },
  o2: { pool: [LOSE, 'ANY'], size: 1, acts: 1, flare: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], plays: 2, built: 0, place: 1, spots: 3, need: 'flare', max: 14 },
  o3: { pool: [LOSE, 'ANY', 'ANY'], size: 3, acts: 1, flare: [2, 6, 7, 11], plays: 4, built: 2, place: 1, spots: 5, need: 'flare', max: 15 },
  // The extra action has to be earned: no being that gives actions can be summoned at the start (earn). For full.js, which fills the hand.
  k1: { pool: [MORE, 'ANY'], size: 3, same: 1, acts: 2, plays: 3, built: 2, place: 0, spots: 5, need: 'more', max: 14, earn: 1 },
  k2: { pool: [MORE, 'ANY'], size: 3, mix: 1, acts: 2, plays: 3, built: 2, place: 0, spots: 5, need: 'more', max: 14, earn: 1 },
  k3: { pool: [MORE, 'ANY'], size: 2, acts: 2, plays: 3, built: 2, place: 1, spots: 5, need: 'more', max: 12, earn: 1 },
  k4: { pool: [MORE, 'ANY'], size: 3, acts: 2, plays: 4, built: 3, place: 1, spots: 5, need: 'more', max: 14, earn: 1 },
  k5: { pool: [MORE, MORE, 'ANY'], size: 4, mix: 1, acts: 2, plays: 4, built: 3, place: 0, spots: 7, need: 'more', max: 15, earn: 1 },
  k6: { pool: [MORE, 'LEGEND', 'ANY'], size: 3, acts: 2, plays: 3, built: 2, place: 0, spots: 5, need: 'more', max: 14, earn: 1 },
  k7: { want: ['kills', 8, 9, 10], pool: [MORE, BLAST, BLAST], size: 3, acts: 2, plays: 3, built: 2, place: 0, spots: 5, max: 24, earn: 1 },
  k8: { want: ['upcolored', 5], pool: [[...MORE, 'Chronicler'], [...MOVE, 'Tree Shepherd', 'Woodland Druid'], 'ANY'], size: 3, wins: 20, acts: 2, plays: 3, built: 1, place: 0, spots: 5, max: 15, earn: 1 },
  k9: { want: ['upkills', 5], pool: [MORE, BLAST, HUNT], size: 3, acts: 2, plays: 3, built: 2, place: 0, spots: 4, max: 17, earn: 1 },
  // From nothing: none of the pieces counts at the start (zero); a warp effect counts as playing the card (warp).
  x1: { want: ['upcolored', 5], pool: [HERO, MORE2, HERO, TWIN, TWIN], size: 5, wins: 60, acts: 2, plays: 5, built: 1, place: 0, spots: 4, max: 17, earn: 1, zero: 1, warp: 1 },
  x2: { want: ['upcolored', 5], pool: [HERO, ['Ritual Master'], HERO, HERO, TWIN], size: 5, wins: 60, acts: 2, plays: 5, built: 1, place: 0, spots: 4, max: 17, earn: 1, zero: 1, warp: 1 },
  x3: { want: ['upcolored', 4], pool: [HERO, MORE2, HERO, TWIN], size: 4, wins: 40, acts: 2, plays: 4, built: 1, place: 0, spots: 4, max: 16, earn: 1, zero: 1, warp: 1 },
  // Made-up tasks (E.WANTS): want = [task, number]. The board grows until the number is reached.
  w1: { want: ['kills', 6, 7], pool: [BLAST, 'ANY'], size: 2, acts: 2, plays: 2, built: 1, place: 0, spots: 3, max: 18 },
  w2: { want: ['kills', 8, 9, 10, 10], pool: [MORE, BLAST, BLAST], size: 3, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 24 },
  w3: { want: ['legkills', 2], pool: [HUNT, HUNT], size: 2, acts: 2, plays: 2, built: 1, place: 0, spots: 3, max: 14 },
  w4: { want: ['legkills', 3], pool: [MORE, HUNT3, MASS], size: 3, acts: 1, plays: 3, built: 1, place: 0, spots: 3, max: 17 },
  w8: { want: ['legkills', 3], pool: [HUNT3, MASS], size: 2, acts: 2, plays: 2, built: 1, place: 0, spots: 3, max: 15 },
  w5: { want: ['upkills', 4, 5], pool: [MORE, BLAST, HUNT], size: 3, acts: 1, plays: 3, built: 1, place: 1, spots: 4, max: 17 },
  w6: { want: ['clear', 1], pool: [BLAST, 'ANY', 'ANY'], size: 3, acts: 2, plays: 2, built: 1, place: 0, spots: 4, min: 5, max: 15 },
  v1: { want: ['reds', 4], pool: [MORE, [...MOVE, ...ADD], 'ANY'], size: 3, wins: 20, acts: 1, plays: 3, built: 1, place: 1, spots: 4, max: 13, rare: 2 },
  v2: { want: ['greens', 5], pool: [MORE, [...MOVE, ...ADD], [...MOVE, ...ADD]], size: 3, wins: 20, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 14, rare: 2 },
  v3: { want: ['upcolored', 4, 5], pool: [[...MORE, 'Chronicler'], [...MOVE, 'Tree Shepherd', 'Woodland Druid'], 'ANY'], size: 3, wins: 20, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 15, rare: 2 },
  v4: { want: ['colored', 7, 8], pool: [MORE, ADD, MOVE], size: 3, wins: 20, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 17, rare: 2 },
  v5: { want: ['beings', 5], pool: [MORE, MORE, MORE, 'ANY', 'ANY'], size: 5, wins: 60, acts: 1, plays: 5, built: 3, place: 1, spots: 9, max: 15 },
  v6: { want: ['center', 8, 7], pool: [MORE, ADD, 'ANY'], size: 3, wins: 20, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 16 },
  v7: { want: ['legends', 3], pool: [MORE, 'LEGEND', 'LEGEND'], size: 3, decoy: 1, wins: 60, acts: 1, plays: 3, built: 1, place: 1, spots: 5, max: 16 },
  w7: { want: ['clear', 1], pool: [[...MORE, ...BLAST], BLAST], size: 2, acts: 1, plays: 2, built: 1, place: 0, spots: 3, min: 6, max: 15, decoy: 1 },
  // Legends
  l1: { cards: one('Fire Dragon', 'Bone Catapult', 'Hell Bull', 'Storm Elemental', 'Angel of Death', 'The Eldest Tree', 'Fire Elemental', 'Earth Elemental', 'Two-Headed Dragon'), acts: 1, plays: 1, spots: 2, max: 14 },
  l2: { cards: [['Chronicler', 'Hell Bull'], ['Chronicler', 'Fire Dragon'], ['Sapling', 'Bone Catapult'], ['Woodland Druid', 'The Eldest Tree'], ['Ritual Keeper', 'Angel of Death'], ['Messenger', 'Storm Elemental'], ['Clan Guardian', 'Hell Bull'], ['High Priestess', 'Earth Elemental'], ['Naiad', 'Two-Headed Dragon'], ['Herald', 'Titan']], acts: 2, plays: 2, spots: 4, max: 14 },
  l3: { cards: [['Unicorn', 'Sapling', 'Hell Bull'], ['Time Mage', 'Chronicler', 'Bone Catapult'], ['War Summoner', 'Clan Guardian', 'Storm Elemental'], ['Time Mage', 'Messenger', 'The Eldest Tree'], ['Ritual Master', 'Clan Healer', 'Angel of Death'], ['Unicorn', 'Naiad', 'Fire Dragon']], acts: 2, plays: 3, spots: 6, need: 'more', max: 15 },
};
const ANY = cards.decks.flatMap(d => d.cards.map(c => c.name)).filter(c => !NOTYET.includes(c)), LEGEND = cards.legends.map(c => c.name).filter(c => c !== 'Time Elemental');
const NEED = { more: 1, flare: 2, own: 4, over: 8 }, ALL = Object.keys(SV.TASKS), [names, secs, seed0, out] = [process.argv[2] || 'all', +(process.argv[3] || 50), +(process.argv[4] || 1), process.argv[5] || 'small.json'];
let seed = seed0 * 7919; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hits = (t, s) => { const w = t.split(':'); return w[1] ? E.WANTS[w[0]][2](s) >= +w[1] : SV.TASKS[t](s); }; // a task, or 'kills:10' for a made-up one
const seen = new Seen(20), mine = s => { let n = 0; for (const v of s.b) n += v > 0; return n; };
const deckOf = c => (cards.decks.find(d => d.cards.some(x => x.name === c)) || {}).name;
const drawn = r => { const h = []; while (h.length < r.size) { const g = r.pool[Math.min(h.length, r.pool.length - 1)], c = pick(g === 'ANY' ? ANY : g === 'LEGEND' ? LEGEND : g); if (!h.includes(c) && !(r.same && h.some(x => deckOf(x) && deckOf(c) && deckOf(x) !== deckOf(c)))) h.push(c); } return r.mix && new Set(h.map(deckOf).filter(Boolean)).size < 2 ? drawn(r) : h; };
// How far a turn gets: beings summoned, formations made on the way, a flare made usable. Used to grow a board.
function reach(pos, r, want) {
  const s0 = SV._.initState(pos), init = new Set(SV._.successors(s0, {}).filter(t => t.lab && t.lab[0] === 'summon').map(t => t.lab[1] + t.lab[2])), f = r.flare ? SV.flareReady(pos) : null; if (f && (f.upper || f.lower)) return -1; let best = 0;
  if (r.earn && pos.hand.some(c => MORE.includes(c) && [...init].some(x => x.startsWith(c)))) return -1;
  if (want) { const [k, n] = want.split(':'), c0 = E.WANTS[k][2](s0); if (c0 >= n || (r.zero && c0 > 0) || (k === 'clear' && Object.values(pos.board).filter(v => v < 0).length < r.min)) return -1;
    const plans = new Set(), wrong = new Set(), ends = new Set(), left = k === 'clear' ? s => -s.b.reduce((a, v) => a + (v < 0), 0) : null;
    everyEnd(pos, r.zero ? 25000 : 6000, (s, trail, labs) => {
      const c = left ? left(s) : Math.min(+n, E.WANTS[k][2](s)), won = left ? c === 0 : c >= n, sm = labs.filter(l => l[0] === 'summon'), cardsPlayed = r.warp ? new Set(labs.filter(l => l[0] === 'summon' || l[0] === 'warp').map(l => l[1])).size : sm.length, made = sm.filter(l => !init.has(l[1] + l[2])).length;
      const off = won && (cardsPlayed < r.size || labs.length < r.plays || made < r.built || labs.filter(l => l[0] === 'place').length > r.place);
      const v = 10 * (c - (off ? 1 : 0)) + 2 * Math.min(cardsPlayed, r.size) + (won && !off ? 5 : 0) + (won || c >= n - 2 ? 4 * Math.min(r.built, made) : 0) + (left ? 200 : 0);
      if (v > best) best = v; if (won) { ends.add(Array.from(s.b).join('')); plans.add(planOf(labs)); if (off) wrong.add(planOf(labs)); }
    }, seen);
    return wrong.size ? best - Math.min(8, wrong.size) : plans.size ? best + 1 / (plans.size + ends.size / 8) : best; } // fewer ways to win is better; ways that skip a card or a step cost more
  everyEnd(pos, 15000, (s, trail, labs) => { const sm = labs.filter(l => l[0] === 'summon'), v = 10 * sm.length + 4 * Math.min(r.built, sm.filter(l => !init.has(l[1] + l[2])).length) + (f && labs.some(l => l[0] === 'flare') ? 9 : 0); if (v > best) best = v; }, seen);
  if (f) { const F = cards.flares[pos.flare], n = (g, m) => Object.values(pos.board).filter(v => v * g > 0 && Math.abs(v) >= m).length, short = Math.min(F.heroic - n(-1, 2) + n(1, 2), F.total - n(-1, 1) + n(1, 1)); best += Math.max(0, 8 - Math.max(2, short)) / 10; } // nearly usable is a step in the right direction
  return best;
}
// A start for the recipes "from nothing": every heroic card of the hand lands on a colored square of its own, and the formation of the second one uses the piece of the first.
const CARD = Object.fromEntries(cards.decks.flatMap(d => d.cards).map(c => [c.name, c]));
const TURNS = {}; // name: [{ on: 'S' | 'X' | 'Y', cells: [[dx, dy, rank], ...] }, ...], the formation in all 8 directions, seen from the summoning square
const turnsOf = name => TURNS[name] ||= (() => {
  const cells = []; let c0 = null; CARD[name].pattern.forEach((row, y) => [...row].forEach((ch, x) => { if ('SXY'.includes(ch)) c0 = [x, y, ch]; else if (ch === '1' || ch === '2') cells.push([x, y, +ch]); }));
  return [0, 1, 2, 3, 4, 5, 6, 7].map(k => ({ on: c0[2], cells: cells.map(([x, y, v]) => { let a = x - c0[0], b = y - c0[1]; if (k & 4) a = -a; for (let i = 0; i < (k & 3); i++) [a, b] = [-b, a]; return [a, b, v]; }) }));
})();
function layOut(hand, twins) {
  const col = FREE.filter(q => { const i = SV._.at(...q.split(',').map(Number)); return SV._.RED[i] || SV._.GREEN[i]; }), green = q => SV._.GREEN[SV._.at(...q.split(',').map(Number))];
  for (let go = 0; go < 4000; go++) {
    const b = {}, land = [], sq = shuffle(col.slice()); let ok = true;
    for (const name of hand) {
      const q = sq.find(s => !land.includes(s) && !b[s] && (name !== 'Ritual Master' || green(s))), f = pick(turnsOf(name)); if (!q) { ok = false; break; } const [x, y] = q.split(',').map(Number); let uses = 0;
      for (const [dx, dy, v] of f.cells) { const c = `${x + dx},${y + dy}`; if (!FREE.includes(c)) { ok = false; break; } if (land.includes(c)) uses++; else b[c] = Math.max(b[c] || 0, v); }
      if (f.on !== 'S') b[q] = f.on === 'Y' ? 2 : 1; if (!ok || (land.length === 1 && !uses)) { ok = false; break; } land.push(q);
    }
    if (!ok || land.some((q, i) => b[q] && turnsOf(hand[i])[0].on === 'S') || col.some(q => b[q] > 1)) continue;
    const have = col.filter(q => b[q] && !land.includes(q)).length; for (const q of shuffle(col.filter(q => !b[q] && !land.includes(q))).slice(0, Math.max(0, twins - have))) b[q] = 1;
    if (Object.keys(b).length <= 15) return b;
  }
  return null;
}
const FREE = SV._.SQS.map(i => SV._.xy(i)).map(([x, y]) => `${x},${y}`);
function mutate(b, flare) {
  const c = { ...b }; const out = mutate1(c, flare); const n = f => Object.values(out).filter(f).length; return n(v => v === 3) > 3 || n(v => v === -3) > 3 || n(v => v === 1 || v === 2) > 16 || n(v => v === -1 || v === -2) > 17 ? b : out;
}
function mutate1(c, flare) {
  const ks = Object.keys(c), k = pick(ks), z = rnd(); let to = pick(FREE); if (rnd() < .7) { const [x, y] = pick(ks).split(',').map(Number), near = FREE.filter(q => { const [u, v] = q.split(',').map(Number); return Math.max(Math.abs(u - x), Math.abs(v - y)) === 1; }); to = pick(near); }
  if (z < .4) { if (!c[to]) { c[to] = c[k]; delete c[k]; } } else if (z < .65) { if (!c[to]) c[to] = (rnd() < (flare ? .5 : .65) ? 1 : -1) * (rnd() < .7 ? 1 : 2 + (rnd() < .1)); } else if (z < .8) { if (ks.length > 5) delete c[k]; } else if (z < .9) c[k] = -c[k]; else c[k] = Math.sign(c[k]) * (Math.abs(c[k]) === 1 ? 2 : 1);
  return c;
}
// Search the turn. With a task: { wins, plans, ... } for it, or null as soon as it breaks the recipe. Without: the tasks that few endings meet.
function look(pos, r, tasks, W) {
  const s0 = SV._.initState(pos), open = tasks.filter(t => !hits(t, s0)), res = {}, spots = new Set(), init = new Set(r.built ? SV._.successors(s0, {}).filter(t => t.lab && t.lab[0] === 'summon').map(t => t.lab[1] + t.lab[2]) : []), ready = pos.flare < 0 ? {} : SV.flareReady(pos); let ends = 0, bad = false;
  const ok = everyEnd(pos, r.cap || (r.zero ? 400000 : r.want ? 200000 : 90000), (s, trail, labs) => {
    ends++; for (const l of labs) if (l[0] === 'summon') spots.add(l[1] + l[2]);
    for (const t of open) {
      const g = res[t]; if (g && g.dead || !hits(t, s)) continue; const x = g || (res[t] = { b: new Map(), plans: new Set(), need: 15, min: 99 });
      let m = 0; for (let i = 1; i < trail.length; i++) { const a = trail[i - 1], c = trail[i], l = c.lab; if (c.act > a.act) m |= 1; if (l && l[0] === 'flare' && !ready.upper && !ready.lower) m |= 2; if (l && l[0] === 'summon' && a.b[l[2]] > 0) m |= 8; if (mine(c) < mine(a)) m |= 4; }
      x.b.set(Array.from(s.b).join(''), 1); x.plans.add(planOf(labs)); x.need &= m; x.min = Math.min(x.min, labs.length); if (x.b.size > W || x.min < r.plays || (r.built && (labs.filter(l => l[0] === 'summon' && !init.has(l[1] + l[2])).length < r.built || labs.filter(l => l[0] === 'place').length > r.place)) || (r.used || pos.hand).some(c => !labs.some(l => (l[0] === 'summon' || (r.warp && l[0] === 'warp')) && l[1] === c)) || (r.need && !(x.need & NEED[r.need]))) { x.dead = true; if (tasks.length === 1) { bad = true; return true; } }
    }
  }, seen);
  if (!ok || bad || spots.size < r.spots) return null;
  return Object.entries(res).filter(([, x]) => !x.dead && (r.want ? x.min >= r.plays : x.min === r.plays) && (x.plans.size === 1 || r.pool && x.plans.size === 2 && x.b.size <= 2 || r.want && x.plans.size <= 3)).map(([task, x]) => ({ task, ends, wins: x.b.size, plan: [...x.plans][0], spots: spots.size, need: Object.keys(NEED).filter(k => x.need & NEED[k]) }));
}
(async () => {
  const src = (await positions(games.filter(g => g.type === 'bga').map(g => g.n))).map(p => p.pos.board).filter(b => Object.keys(b).length >= 10), rows = [], used = names === 'all' ? Object.keys(RECIPES) : names.split(',');
  for (const name of used) {
    let r = RECIPES[name]; const stop = Date.now() + secs * 1000 / used.length, count = {}, stat = []; let tried = 0;
    while (Date.now() < stop) {
      tried++; let board = { ...pick(src) }, wantNow = null; r = RECIPES[name]; let hand = r.pool ? drawn(r) : pick(r.cards); const key0 = hand.join('+'); const flare = r.flare ? pick(r.flare) : -1;
      if (r.pool) { // grow a board on which every card can be summoned, then walk over such boards until one line of play is left for some task
        const W = r.want && `${r.want[0]}:${pick(r.want.slice(1))}`, full = W ? (r.want[0] === 'clear' ? 200 : 10 * +W.split(':')[1]) + 2 * r.size + 5 + 4 * r.built : 10 * hand.length + 4 * r.built + (r.flare ? 9 : 0), t1 = Date.now() + (r.zero ? 60000 : r.want ? 50000 : r.size > 2 ? 14000 : 5000); for (const k of shuffle(Object.keys(board)).slice(9 + Math.floor(rnd() * 5))) delete board[k];
        if (W && /colored|reds|greens|center|legends/.test(W)) { // start two short of the number
          const [k, n] = W.split(':'), sq = { reds: SV._.RED, greens: SV._.GREEN, center: SV._.CENTRAL() }[k], on = FREE.filter(q => { const [x, y] = q.split(',').map(Number), i = SV._.at(x, y); return k === 'legends' || (sq ? sq[i] : SV._.RED[i] || SV._.GREEN[i]); });
          if (r.zero) { for (const q of on) delete board[q]; if (k === 'upcolored') for (const q of shuffle(on).slice(0, 3)) board[q] = 1; } // start from nothing
          else for (const q of shuffle(on).slice(0, n - 2)) board[q] = k === 'legends' ? 3 : k === 'upcolored' ? 2 : 1;
        }
        if (W && /kills/.test(W)) { const n = +W.split(':')[1]; for (let k = 0; k < 60 && Object.values(board).filter(v => v < 0).length < n + 1; k++) { const q = pick(FREE); if (!board[q]) board[q] = -1; } if (!/^kills/.test(W)) for (const q of shuffle(Object.keys(board).filter(q => board[q] < 0)).slice(0, n)) board[q] = /^leg/.test(W) ? -3 : Math.min(board[q], -2); }
        if (r.zero) { const sum = hand.filter(c => !/Shadow Twin/.test(c)), b = layOut(sum, r.size - sum.length); if (!b) continue; board = b;
          // keep it only when the number can be reached, with the cards that this takes
          let win = null; everyEnd(posOf(b, hand, r.acts, -1), 25000, (s, trail, labs) => { if (E.WANTS[r.want[0]][2](s) >= +W.split(':')[1]) { win = [...new Set(labs.filter(l => l[0] === 'summon' || l[0] === 'warp').map(l => l[1]))]; return true; } }, seen);
          if (!win || win.length < 4) continue; hand = win; r = { ...r, size: hand.length, plays: hand.length };
        }
        let v = reach(posOf(board, hand, r.acts, flare), r, W), ok = false, bad = 0, steps = 0; if (v < 0 && !r.flare && !W) continue; if (r.zero && v < 10 * +W.split(':')[1] - 1) continue; wantNow = W;
        while (Date.now() < Math.min(t1, stop) && !ok) {
          if (++bad > (v < full ? 500 : 1500)) break; steps++;
          let c = mutate(board, r.flare); if (rnd() < .3) c = mutate(c, r.flare); if (Object.keys(c).length > r.max + 1) continue; const w = reach(posOf(c, hand, r.acts, flare), r, W); if (w < v) continue; if (w > v) bad = 0; board = c; v = w;
          if (v >= full) { const h = (!W || v >= full + .2) && look(posOf(board, hand, r.acts, flare), r, W ? [W] : ALL, W ? r.wins || 8 : 2); ok = !!(h && h.some(x => !(count[x.task] >= (/Summoning/.test(x.task) ? 1 : W ? 9 : 4)))); }
        }
        if (process.env.CAND && v >= full + .2) fs.appendFileSync(process.env.CAND, JSON.stringify({ hand, acts: r.acts, flare: -1, want: r.want[0], n: +W.split(':')[1], board, v }) + '\n'); // to look at by hand
        if (W || process.env.STAT) stat.push(v.toFixed(2) + '/' + full + (ok ? '!' : '') + ' n' + steps + ' t' + Math.round((Date.now() - t1 + 24000) / 1000)); if (!ok) continue;
      } else {
      const drop = rnd() * (r.pool ? .6 : .4); for (const k of Object.keys(board)) if (rnd() < drop) delete board[k];
      if (r.flare && !r.pool) { // take your pieces away until the flare is usable; when it has to be made usable, put the last one or two back
        const own = shuffle(Object.keys(board).filter(k => board[k] > 0)), out = [], on = () => { const f = SV.flareReady(posOf(board, hand, r.acts, flare)); return f.upper || f.lower; };
        while (!on() && own.length) { const k = own.pop(); out.push([k, board[k]]); delete board[k]; } if (!own.length) continue;
        if (r.need === 'flare') { if (!out.length) continue; for (const [k, v] of out.slice(rnd() < .5 ? -1 : -2)) board[k] = v; }
      }
      }
      const hits = look(posOf(board, hand, r.acts, flare), r, wantNow ? [wantNow] : r.tasks || ALL, r.want ? r.wins || 8 : 2); if (!hits || !hits.length) continue;
      const hit = pick(hits.filter(h => !(count[key0 + h.task] >= 3) && !(r.pool && count[h.task] >= (/Summoning/.test(h.task) ? 1 : wantNow ? 9 : 4)))); if (!hit) continue; const fine = b => { if (wantNow === 'clear:1' && Object.values(b).filter(v => v < 0).length < r.min) return null; const x = look(posOf(b, hand, r.acts, flare, hit.task), r, [hit.task], r.want ? r.wins || 8 : 2); return x && x[0]; };
      let best = null;
      for (let go = 0; go < 2; go++) {
        let b = { ...board }, last = fine(b), moved = true; if (!last) break;
        while (moved) { moved = false; for (const k of shuffle(Object.keys(b))) { const c = { ...b }; delete c[k]; const x = fine(c); if (x) { b = c; last = x; moved = true; } } }
        for (const k of Object.keys(b)) while (Math.abs(b[k]) > 1) { const c = { ...b, [k]: b[k] - Math.sign(b[k]) }, x = fine(c); if (!x) break; b = c; last = x; }
        if (!best || Object.keys(b).length < Object.keys(best.b).length) best = { b, last };
      }
      if (!best || Object.keys(best.b).length > r.max) continue; count[key0 + hit.task] = (count[key0 + hit.task] || 0) + 1; count[hit.task] = (count[hit.task] || 0) + 1;
      const extra = []; for (let k = 0; k < 30 && extra.length < (r.decoy || 0); k++) { const c = pick(ANY); if (hand.includes(c) || extra.includes(c)) continue; const x = look(posOf(best.b, [...hand, ...extra, c], r.acts, flare, hit.task), { ...r, used: hand }, [hit.task], r.want ? r.wins || 8 : 2); if (x && x[0] && x[0].ends > best.last.ends * 1.3) { extra.push(c); best.last = x[0]; } }
      rows.push({ recipe: name, hand: [...hand, ...extra], decoy: extra, acts: r.acts, flare, pieces: Object.keys(best.b).length, ...best.last, board: best.b });
      fs.writeFileSync(out, JSON.stringify(rows));
    }
    fs.writeFileSync(out, JSON.stringify(rows)); console.log(name, tried, 'tried', rows.filter(x => x.recipe === name).length, 'found', process.env.STAT ? stat.join(' ') : '');
  }
  fs.writeFileSync(out, JSON.stringify(rows));
})();
