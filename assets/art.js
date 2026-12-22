/* Card and piece artwork (img/). Every sprite sheet is one row of equal tiles; a tile is shown by sizing the sheet as the
   background of a box and shifting it (no separate files needed). Deck sheets are in BGA's card order (= the type_arg in
   BGA's data, checked against every card in data/raw), legends and tasks in data/cards.json order, flares by BGA flare
   number. Whether art is used is a per-browser preference (localStorage tk-art: 'art' or 'icons'). */
const ART_DECKS = {
  Northern: ['Swordmaster', 'Messenger', 'Herald', 'Bomb', 'Chronicler', 'Assassin', 'Time Mage', 'Summoner', 'Hypnotist', 'Cannon', 'Champion', 'Infantry Captain', 'Cavalry Captain', 'Gryphon Rider', 'Knight', 'High Priestess', 'Master of Intrigue', 'Gun Tower'],
  Highland: ['Wild Eagle', 'Clan Axeman', 'Clan Healer', 'Dire Wolf', 'Ritual Keeper', 'Eagle Lord', 'Wolf Rider', 'Blood Shaman', 'War Drummer', 'Hill Giant', 'Warlord', 'War Summoner', 'Ritual Master', 'Legend Slayer', 'Mountain Troll', 'Hungry Bear', 'Werewolf', 'Clan Guardian'],
  Sylvan: ['Sapling', 'Kiskin Farseeders', 'Charging Buck', 'Forest Wardens', 'Naiad', 'Kiskin Spirit', 'Dryad', 'Centaur Spearman', 'Centaur Chieftain', 'Unicorn', 'Sylvan Queen', 'Sylvan Princess', 'Woodland Druid', 'Forest Ancient', 'Forest Mystic', 'Kiskin Leafsplitter', 'Kiskin Boughrunner', 'Tree Shepherd'],
  Everfrost: ['Snow Fox', 'Royal Reindeer', 'Crystal Mirror', 'Crystal Grower', 'Ice Princess', 'Ice Queen', 'Frostweave Summoner', 'Winter Whisperer', 'Frozen Chest', 'Everfrost Sentinel', 'Glacier Giant', 'Polar Bear', 'War Sled', 'Snow Monster', 'Frost Imp', 'Ice Wyvern', 'Deathbringer', 'Frostweave Illusionist'],
  Nethervoid: ['Shadow Imp', 'Flame Imp', 'Gate Keeper', 'Demon of Gluttony', 'Demon of Pride', 'Acolyte of Destruction', 'Acolyte of Growth', 'Power Seeker', 'Hell Hound', 'Vortex Master', 'Gate Master', 'Hell Rider', 'Demon of Wrath', 'Demon of Greed', 'Demon of Lust', 'Demon of Sloth', 'Demon of Envy', 'Possessed Summoner'],
  Etherweave: ['Doppelganger', 'Paradox Worm', 'Lesser Shadow Twin', 'Translocationist', 'Antimatter Spirit', 'Merchant of Time', 'Gate of Oblivion', 'Time Traveler', 'Greater Shadow Twin', 'Warpmaster', 'Dark Sphere', 'Void Summoner', 'Eternal Emperor', 'Reality Patch', 'Polarity Queen', 'Singularity', 'Ziggurat Sentinel', 'Iris of Eternity'],
};
// Piece sprites (common/heroic/legendary.png): 45 px tiles, one column per colour in this order.
const ART_COLORS = ['Northern', 'Southern', 'Highland', 'Sylvan', 'Everfrost', 'Nethervoid', 'Etherweave'];
const artOn = () => { try { return (JSON.parse(localStorage.getItem('tk-art')) || 'art') === 'art'; } catch (e) { return true; } };
// Background CSS that shows tile i of an n-tile sheet.
const artBg = (file, i, n) => `background-image:url(img/${file});background-size:${n * 100}% 100%;background-position:${n > 1 ? (100 * i / (n - 1)).toFixed(4) : 0}% 0`;
// Which sheet and tile a card, flare or task uses. `deck` picks Northern/Southern art for Imperial cards (default Northern).
function artTile(name, deck) {
  let m = /^Flare #(\d+)$/.exec(name || '');
  if (m) return { file: 'flares_big.jpg', i: +m[1] - 1, n: 12, kind: 'card' };
  for (const [d, list] of Object.entries(ART_DECKS)) {
    const i = list.indexOf(name);
    if (i >= 0) return { file: (d === 'Northern' && deck === 'Southern' ? 'southern' : d.toLowerCase()) + '_big.jpg', i, n: 18, kind: 'card' };
  }
  if (typeof mkCard === 'function' && S.cards && S.cards.decks.some(d => d.name === 'Mekari' && d.cards.some(c => c.name === name))) return { mek: true, kind: 'card' }; // a playtest game on the Replay page
  const li = S.cards ? S.cards.legends.findIndex(c => c.name === name) : -1;
  if (li >= 0) return { file: 'legends_big.jpg', i: li, n: 12, kind: 'card' };
  const ti = S.cards ? S.cards.tasks.findIndex(t => t.name === name) : -1;
  if (ti >= 0) return { file: 'tasks_big.jpg', i: ti, n: 24, kind: 'task' };
  return null;
}
// A card (250×420) or task (406×240) image as a box `w` px wide (or 100% of its container when w is null).
function artHTML(name, deck, w, cls = '') {
  const t = artTile(name, deck); if (!t) return '';
  const ratio = t.kind === 'task' ? '406/240' : '250/420';
  return `<div class="art ${t.kind === 'task' ? 'art-task' : 'art-card'} ${cls}" role="img" aria-label="${esc(name)}" style="${w ? `width:${w}px;` : ''}aspect-ratio:${ratio};${t.mek ? '' : artBg(t.file, t.i, t.n)}">${t.mek ? mkCard(name) : ''}</div>`;
}
// Piece image for the replay board (SVG), cropped from the sprite by a nested <svg> viewBox.
function artPieceSVG(cx, cy, size, deck, rank) {
  if (deck === 'Mekari' && typeof mkPieceSVG === 'function') return mkPieceSVG(cx, cy, size, rank + 1);
  const col = Math.max(0, ART_COLORS.indexOf(deck === 'Imperial' ? 'Northern' : deck));
  const file = ['common', 'heroic', 'legendary'][rank] || 'common', h = rank === 1 ? 360 : 45;
  return `<svg x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" viewBox="${col * 45} 0 45 45"><image href="img/${file}.png" width="315" height="${h}"/></svg>`;
}
