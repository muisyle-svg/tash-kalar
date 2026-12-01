/* Tash-Kalar stats site. Static site; data lives in /data and is saved back via the GitHub API. */
'use strict';
const S = { games: [], cards: null, players: {}, logs: {} };
const PEOPLE = ['Alex', 'Furf'];
const LEVEL = { 1: 'Common', 2: 'Heroic', 3: 'Legendary' };
const DECKS = ['Imperial', 'Highland', 'Sylvan', 'Everfrost', 'Nethervoid', 'Etherweave'];
const fam = d => (d === 'Northern' || d === 'Southern') ? 'Imperial' : d;
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
const deckTag = d => d ? `<span class="deck" style="background:var(--${fam(d)},#888)">${esc(d)}</span>` : '';
const who = p => p && PEOPLE.includes(p) ? `<span class="p-${p}">${p}</span>` : esc(p || '');
const other = p => p === 'Alex' ? 'Furf' : 'Alex';
const std = () => S.games.filter(g => g.type !== 'draft');
function toast(msg, ms = 4000) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms); }
const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

/* ---------------- data ---------------- */
async function loadData() {
  const bust = '?t=' + Date.now();
  const [g, c] = await Promise.all([fetch('data/games.json' + bust).then(r => r.json()), fetch('data/cards.json' + bust).then(r => r.json())]);
  S.games = g.games; S.players = g.players || {}; S.cards = c;
}
async function loadLog(table) {
  if (!S.logs[table]) S.logs[table] = await fetch(`data/logs/${table}.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null);
  return S.logs[table];
}
function allCards() {
  const out = [];
  for (const d of S.cards.decks) for (const c of d.cards) out.push({ ...c, deck: d.name });
  for (const c of S.cards.legends) out.push({ ...c, deck: 'Legends' });
  return out;
}

/* ---------------- GitHub saving ---------------- */
function repoInfo() {
  const s = store.get('tk-repo', null);
  if (s && s.owner && s.repo) return s;
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'muisyle-svg';
  const repo = location.pathname.split('/').filter(x => x && !x.includes('.'))[0] || 'tash-kalar';
  return { owner, repo, branch: 'main' };
}
async function gh(path, opt = {}) {
  const token = store.get('tk-token', '');
  if (!token) throw new Error('No GitHub token yet. Add one on the Settings page.');
  const { owner, repo } = repoInfo();
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    ...opt, headers: { Authorization: 'Bearer ' + token, Accept: opt.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return opt.raw ? r.text() : r.json();
}
async function latestJson(path) { // read straight from the repo, so we never overwrite someone else's newer save
  const { branch } = repoInfo();
  return JSON.parse(await gh(`/contents/${path}?ref=${branch || 'main'}&t=${Date.now()}`, { raw: true }));
}
async function commitFiles(files, message) { // one commit with several files
  const branch = repoInfo().branch || 'main';
  const ref = await gh(`/git/ref/heads/${branch}`);
  const base = await gh(`/git/commits/${ref.object.sha}`);
  const tree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) }) });
  const c = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }) });
  await gh(`/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
  return c.sha;
}
const gamesFile = (games, players) => JSON.stringify({ players, games }, null, 0);

/* ---------------- stats helpers ---------------- */
function record(games) {
  const r = { Alex: 0, Furf: 0 };
  for (const g of games) if (r[g.winner] != null) r[g.winner]++;
  return r;
}
function filtered() {
  const f = store.get('tk-filter', 'all');
  // DraftKalar games are live games: they count in "All" and "Live" records.
  return S.games.filter(g => f === 'all' || g.type === f || (f === 'live' && g.type === 'draft'));
}
function filterControl() {
  const f = store.get('tk-filter', 'all');
  return `<select id="srcf">${[['all', 'All games'], ['bga', 'BGA only'], ['live', 'Live only (incl. DraftKalar)']].map(([v, l]) => `<option value="${v}" ${v === f ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}
function bindFilter(rerender) { const s = $('#srcf'); if (s) s.onchange = () => { store.set('tk-filter', s.value); rerender(); }; }

function cumulativeChart(games) {
  const gs = [...games].sort((a, b) => a.n - b.n); if (!gs.length) return '';
  let a = 0, f = 0; const pts = { Alex: [], Furf: [] };
  gs.forEach((g, i) => { if (g.winner === 'Alex') a++; if (g.winner === 'Furf') f++; pts.Alex.push([i + 1, a]); pts.Furf.push([i + 1, f]); });
  const W = 900, H = 260, pad = 34, mx = gs.length, my = Math.max(a, f, 1);
  const X = x => pad + (W - pad * 2) * x / mx, Y = y => H - pad - (H - pad * 2) * y / my;
  const path = p => p.map((q, i) => (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('');
  const ticks = [0, Math.round(my / 2), my].map(t => `<text x="${pad - 6}" y="${Y(t) + 4}" text-anchor="end" font-size="11" fill="#6b6f76">${t}</text><line x1="${pad}" x2="${W - pad}" y1="${Y(t)}" y2="${Y(t)}" stroke="#e3dfd6"/>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative wins">${ticks}
    <path d="${path(pts.Alex)}" fill="none" stroke="var(--alex)" stroke-width="2.5"/><path d="${path(pts.Furf)}" fill="none" stroke="var(--furf)" stroke-width="2.5"/>
    <text x="${X(mx) - 4}" y="${a >= f ? Y(a) - 6 : Y(a) + 16}" text-anchor="end" font-size="12" fill="var(--alex)">Alex ${a}</text>
    <text x="${X(mx) - 4}" y="${f > a ? Y(f) - 6 : Y(f) + 16}" text-anchor="end" font-size="12" fill="var(--furf)">Furf ${f}</text>
    <text x="${W / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#6b6f76">game number</text></svg></div>`;
}

/* ---------------- pages ---------------- */
function pageStats() {
  const cWho = store.get('tk-cw', 'both');
  const gs = filtered(); const r = record(gs); const n = gs.length;
  const firstGames = gs.filter(g => g.first); const firstWins = firstGames.filter(g => g.first === g.winner).length;
  const teG = gs.filter(g => g.te === 'W' || g.te === 'L'); const teW = teG.filter(g => g.te === 'W').length;
  const trG = gs.filter(g => PEOPLE.includes(g.trigger)); const trW = trG.filter(g => g.trigger === g.winner).length;
  const conc = gs.filter(g => g.ended_by === 'concession').length;
  const draft = record(gs.filter(g => g.type === 'draft'));
  // per player
  const per = PEOPLE.map(p => {
    const mine = gs.filter(g => g.decks && g.decks[p]);
    const f1 = gs.filter(g => g.first === p), f2 = gs.filter(g => g.first === other(p));
    const pts = gs.filter(g => g.scores && g.ended_by === 'points' && g.scores[p] != null);
    return { p, w: r[p], f1w: f1.filter(g => g.winner === p).length, f1: f1.length, f2w: f2.filter(g => g.winner === p).length, f2: f2.length,
      avg: pts.length ? (pts.reduce((s, g) => s + g.scores[p], 0) / pts.length).toFixed(1) : '–', trig: gs.filter(g => g.trigger === p).length, mine };
  });
  // deck table
  const deckRows = DECKS.map(d => {
    const cells = PEOPLE.map(p => { const gg = gs.filter(g => g.decks && fam(g.decks[p]) === d); const w = gg.filter(g => g.winner === p).length; return [w, gg.length]; });
    const tw = cells[0][0] + cells[1][0], tg = cells[0][1] + cells[1][1];
    return `<tr><td>${deckTag(d)}</td>${cells.map(([w, g]) => `<td class="num">${w}–${g - w}</td><td class="num">${pct(w, g)}</td>`).join('')}<td class="num">${tw}–${tg - tw}</td><td><div class="bar"><i style="width:${tg ? 100 * tw / tg : 0}%"></i></div> <span class="small">${pct(tw, tg)}</span></td></tr>`;
  }).join('');
  // matchups
  const mxWho = store.get('tk-mx', 'both'); const mxPeople = PEOPLE.includes(mxWho) ? [mxWho] : PEOPLE;
  const M = {}; for (const g of gs) { if (!g.decks) continue; for (const p of mxPeople) { const a = fam(g.decks[p]), b = fam(g.decks[other(p)]); if (!a || !b) continue; const k = a + '|' + b; M[k] = M[k] || [0, 0]; M[k][1]++; if (g.winner === p) M[k][0]++; } }
  const mx = `<table class="matrix"><tr><th>Deck ↓ vs →</th>${DECKS.map(d => `<th>${deckTag(d)}</th>`).join('')}</tr>${DECKS.map(a => `<tr><th>${deckTag(a)}</th>${DECKS.map(b => { const v = M[a + '|' + b]; if (!v) return '<td class="muted">·</td>'; const x = v[0] / v[1]; return `<td style="background:rgba(${x < .5 ? '178,58,58' : '46,125,79'},${Math.abs(x - .5) * 1.4})" title="${v[0]} won of ${v[1]} games">${pct(v[0], v[1])}<div class="small muted">${v[0]}–${v[1] - v[0]}</div></td>`; }).join('')}</tr>`).join('')}</table>`;
  $('#app').innerHTML = `
  <div class="controls"><h1 style="margin:0;flex:1">Head-to-head stats</h1>${filterControl()}</div>
  <div class="grid g4">
    <div class="kpi"><div class="v"><span class="p-Alex">${r.Alex}</span> – <span class="p-Furf">${r.Furf}</span></div><div class="l">Alex – Furf, ${n} games</div></div>
    <div class="kpi"><div class="v">${pct(firstWins, firstGames.length)}</div><div class="l">first player wins (${firstWins}/${firstGames.length})</div></div>
    <div class="kpi"><div class="v">${pct(trW, trG.length)}</div><div class="l">end-game triggerer wins (${trW}/${trG.length})</div></div>
    <div class="kpi"><div class="v">${pct(teW, teG.length)}</div><div class="l">Time Elemental player wins (${teW}/${teG.length})</div></div>
    <div class="kpi"><div class="v">${conc}</div><div class="l">games ended by concession (BGA)</div></div>
    ${draft.Alex + draft.Furf ? `<div class="kpi"><div class="v">${draft.Alex}–${draft.Furf}</div><div class="l">of which DraftKalar (Alex–Furf)</div></div>` : ''}
  </div>
  <h2>Cumulative wins</h2><div class="panel">${cumulativeChart(gs)}</div>
  <div class="grid g2">
    <div><h2>By player</h2><table><tr><th></th>${per.map(x => `<th class="num">${who(x.p)}</th>`).join('')}</tr>
      <tr><td>Wins</td>${per.map(x => `<td class="num">${x.w} (${pct(x.w, n)})</td>`).join('')}</tr>
      <tr><td>Going first</td>${per.map(x => `<td class="num">${x.f1w}–${x.f1 - x.f1w} (${pct(x.f1w, x.f1)})</td>`).join('')}</tr>
      <tr><td>Going second</td>${per.map(x => `<td class="num">${x.f2w}–${x.f2 - x.f2w} (${pct(x.f2w, x.f2)})</td>`).join('')}</tr>
      <tr><td>Triggered the end</td>${per.map(x => `<td class="num">${x.trig}</td>`).join('')}</tr>
      <tr><td>Avg score (games to points)</td>${per.map(x => `<td class="num">${x.avg}</td>`).join('')}</tr></table></div>
    <div><h2>By deck</h2><table><tr><th>Deck</th><th class="num">Alex</th><th class="num">%</th><th class="num">Furf</th><th class="num">%</th><th class="num">All</th><th>Win %</th></tr>${deckRows}</table></div>
  </div>
  <div class="controls" style="margin-top:22px"><h2 style="margin:0;flex:1">Deck matchups</h2><select id="mxw">${[['both', 'Both players'], ...PEOPLE.map(p => [p, p + "'s deck (rows)"])].map(([v, l]) => `<option value="${v}" ${v === mxWho ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
  <p class="small muted">Win % and W–L of the row deck against the column deck${PEOPLE.includes(mxWho) ? `, with ${esc(mxWho)} playing the row deck` : ', both players combined'}.</p><div class="tablewrap" style="max-height:none">${mx}</div>
  <div class="controls" style="margin-top:26px"><h2 style="margin:0;flex:1">Cards, legends, flares and tasks</h2>${whoSelect('cw', cWho)}</div>
  <p class="small muted">Card stats use BGA logs only.${(() => { const k = gs.filter(g => g.undo_checked === false).length; return k ? ` ${k} BGA game${k === 1 ? '' : 's'} still waiting for undo removal ${k === 1 ? 'is' : 'are'} left out of this section until re-imported (Import page).` : ''; })()}</p>
  <h3>Creatures</h3>${creatureTable(cleanGames(gs), cWho)}
  <h3>Legends</h3>${legendSection(cleanGames(gs), cWho)}
  <h3>Flares</h3>${flareSection(cleanGames(gs), cWho)}
  <h3>Tasks</h3>${taskSection(cleanGames(gs), cWho)}`;
  bindSortable();
  $('#cw').onchange = e => { store.set('tk-cw', e.target.value); pageStats(); };
  bindFilter(pageStats);
  $('#mxw').onchange = e => { store.set('tk-mx', e.target.value); pageStats(); };
}
function creatureStats(gs) {
  const st = {};
  for (const g of gs) { if (!g.summons) continue; for (const p of PEOPLE) { const seen = new Set(); for (const c of g.summons[p] || []) { const s = st[c] = st[c] || { n: 0, g: 0, w: 0, by: { Alex: 0, Furf: 0 } }; s.n++; s.by[p]++; if (!seen.has(c)) { seen.add(c); s.g++; if (g.winner === p) s.w++; } } } }
  return st;
}
/* ---------- card analytics ----------
   Every stat is per player-game: one player's side of one game.
   Expected win % for a player-game = how often that player won with that deck in their OTHER games,
   shrunk toward their overall win rate (k = 4 pseudo-games) so small samples don't swing it. */
const SHRINK = 4;
// Card/legend/flare/task stats skip BGA games whose undone tries haven't been removed yet.
const cleanGames = gs => gs.filter(g => g.undo_checked !== false);
function playerGames(gs, who) {
  const ppl = PEOPLE.includes(who) ? [who] : PEOPLE;
  const out = [];
  for (const g of gs) { if (!g.winner || !PEOPLE.includes(g.winner)) continue; for (const p of ppl) out.push({ g, p, deck: g.decks ? fam(g.decks[p]) : null, opp: g.decks ? fam(g.decks[other(p)]) : null, win: g.winner === p ? 1 : 0 }); }
  // expectation
  const tot = {}, pd = {};
  for (const x of out) { const a = tot[x.p] = tot[x.p] || [0, 0]; a[0] += x.win; a[1]++; if (x.deck) { const b = pd[x.p + '|' + x.deck] = pd[x.p + '|' + x.deck] || [0, 0]; b[0] += x.win; b[1]++; } }
  for (const x of out) {
    const t = tot[x.p], base = (t[0] - x.win) / Math.max(1, t[1] - 1);
    const b = x.deck && pd[x.p + '|' + x.deck];
    x.exp = b ? (b[0] - x.win + SHRINK * base) / (b[1] - 1 + SHRINK) : base;
  }
  return out;
}
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
const pp = v => v == null || isNaN(v) ? '–' : Math.round(100 * v) + '%';
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const fmt1 = v => v == null ? '–' : v.toFixed(1);
// accumulate a metric over a subset of player-games
function cardRow(sub, extra) {
  const n = sub.length, w = sub.reduce((s, x) => s + x.win, 0), e = sub.reduce((s, x) => s + x.exp, 0);
  return { n, w, wr: n ? w / n : null, ew: n ? e / n : null, wae: w - e, ...extra };
}
const waeCell = (r) => `<td class="num ${r.n < 5 ? 'muted' : r.wae >= 1 ? 'up' : r.wae <= -1 ? 'down' : ''}" data-v="${r.wae.toFixed(3)}" title="${r.w} wins vs ${(r.ew * r.n).toFixed(1)} expected">${sgn(r.wae)}</td>`;
const liftCell = (r) => { const d = r.wr - r.ew; return `<td class="num ${r.n < 5 ? 'muted' : d >= .05 ? 'up' : d <= -.05 ? 'down' : ''}" data-v="${d.toFixed(4)}">${d >= 0 ? '+' : '−'}${Math.round(Math.abs(d) * 100)}</td>`; };
const numCell = (v, txt) => `<td class="num" data-v="${v ?? -1e9}">${txt ?? (v ?? '–')}</td>`;
function sortTable(rows, cols, opts = {}) {
  return `<div class="tablewrap"><table class="sortable"><thead><tr>${cols.map(([l, t, num]) => `<th class="${num ? 'num' : ''}" title="${esc(t || '')}">${l}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function bindSortable(root = document) {
  root.querySelectorAll('table.sortable').forEach(tb => {
    tb.querySelectorAll('thead th').forEach((th, i) => {
      th.onclick = () => {
        const dir = th.dataset.dir === 'desc' ? 'asc' : 'desc';
        tb.querySelectorAll('thead th').forEach(h => { delete h.dataset.dir; h.classList.remove('asc', 'desc'); });
        th.dataset.dir = dir; th.classList.add(dir);
        const body = tb.tBodies[0], rows = [...body.rows];
        const val = r => { const c = r.cells[i]; const v = c.dataset.v ?? c.textContent.trim(); const n = parseFloat(v); return isNaN(n) || (c.dataset.v == null && !/^[−+-]?\d/.test(v)) ? v.toLowerCase() : n; };
        rows.sort((a, b) => { const x = val(a), y = val(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); return dir === 'asc' ? r : -r; });
        rows.forEach(r => body.appendChild(r));
      };
    });
  });
}
function whoSelect(id, val) { return `<select id="${id}">${[['both', 'Both players'], ...PEOPLE.map(p => [p, p])].map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`; }
const WAE_NOTE = `<b>Exp %</b> is how often that player usually wins with that deck (from their other games). <b>Lift</b> = actual win % minus Exp %, in points. <b>+/− wins</b> = wins above expectation, summed over the games. Greyed values have fewer than 5 games.`;

function creatureTable(gs, wh) {
  const pg = playerGames(gs.filter(g => g.summons), wh);
  const legend = new Set(S.cards.legends.map(c => c.name));
  const rows = [];
  for (const d of S.cards.decks) {
    const deckPG = pg.filter(x => x.deck === d.name); if (!deckPG.length) continue;
    for (const c of d.cards) {
      const has = [], not = [], cnt = [], turn = [];
      for (const x of deckPG) {
        const list = x.g.summons[x.p] || []; const k = list.filter(n => n === c.name).length;
        if (k) { has.push(x); cnt.push(k); const ti = list.indexOf(c.name); const tt = x.g.summon_turn && x.g.summon_turn[x.p]; if (tt && tt[ti] != null) turn.push(tt[ti]); } else not.push(x);
      }
      const r = cardRow(has); const nr = cardRow(not);
      rows.push(`<tr><td>${esc(c.name)}</td><td data-v="${d.name}">${deckTag(d.name)}</td><td data-v="${c.level}">${LEVEL[c.level] || ''}</td>
        ${numCell(cnt.reduce((s, v) => s + v, 0))}${numCell(r.n)}${numCell(has.length / deckPG.length, pp(has.length / deckPG.length))}${numCell(avg(cnt), fmt1(avg(cnt)))}${numCell(avg(turn), fmt1(avg(turn)))}
        ${numCell(r.wr, pp(r.wr))}${numCell(nr.wr, pp(nr.wr))}${numCell(r.ew, pp(r.ew))}${r.n ? liftCell(r) + waeCell(r) : '<td></td><td></td>'}</tr>`);
    }
  }
  return `<p class="small muted">Deck creatures only (legends are below). Cards that only come out in long games will look a little better than they are, because short games are often concessions. "Play rate" = share of that deck's games in which the card was summoned at least once. ${WAE_NOTE} Click a column to sort.</p>` +
    sortTable(rows, [['Creature'], ['Deck'], ['Rank'], ['Summons', 'total summons', 1], ['Games', 'games summoned in', 1], ['Play rate', 'games summoned / games with this deck', 1], ['Per game', 'average summons in games where it was played', 1], ['1st turn', 'average turn (of that player) it was first summoned', 1], ['Win %', 'win % in games where it was summoned', 1], ['Win % w/o', 'win % with the same deck when it was NOT summoned', 1], ['Exp %', 'expected win %', 1], ['Lift', 'win % minus expected, in points', 1], ['+/− wins', 'wins above expectation', 1]]);
}

function legendSection(gs, wh) {
  const all = gs.filter(g => g.summons);
  const pg = playerGames(all, wh);
  const names = S.cards.legends.map(c => c.name), L = new Set(names);
  const rows = names.map(nm => {
    const has = [], cnt = [], turn = [], by = { Alex: 0, Furf: 0 };
    for (const x of pg) { const list = x.g.summons[x.p] || []; const k = list.filter(n => n === nm).length; if (!k) continue; has.push(x); cnt.push(k); by[x.p]++; const tt = x.g.summon_turn && x.g.summon_turn[x.p]; const ti = list.indexOf(nm); if (tt && tt[ti] != null) turn.push(tt[ti]); }
    const r = cardRow(has);
    return `<tr><td>${esc(nm)}</td>${numCell(cnt.reduce((s, v) => s + v, 0))}${numCell(r.n)}${numCell(by.Alex)}${numCell(by.Furf)}${numCell(has.length / pg.length, pp(has.length / pg.length))}${numCell(avg(turn), fmt1(avg(turn)))}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${r.n ? liftCell(r) + waeCell(r) : '<td></td><td></td>'}</tr>`;
  });
  // headline numbers
  const lc = (g, p) => (g.summons[p] || []).filter(n => L.has(n)).length;
  const per = PEOPLE.map(p => { const gg = all.filter(g => PEOPLE.includes(g.winner)); const t = gg.reduce((s, g) => s + lc(g, p), 0); return `${wh === 'both' || wh === p ? `<div class="kpi"><div class="v p-${p}">${(t / Math.max(1, gg.length)).toFixed(2)}</div><div class="l">legends per game, ${p}</div></div>` : ''}`; }).join('');
  const more = all.filter(g => PEOPLE.includes(g.winner) && lc(g, 'Alex') !== lc(g, 'Furf'));
  const moreW = more.filter(g => lc(g, g.winner) > lc(g, other(g.winner))).length;
  const fl = all.filter(g => g.first_legend && PEOPLE.includes(g.winner)); const flW = fl.filter(g => g.first_legend === g.winner).length;
  const none = pg.filter(x => !(x.g.summons[x.p] || []).some(n => L.has(n))); const nr = cardRow(none);
  return `<div class="grid g4">${per}
    <div class="kpi"><div class="v">${pct(moreW, more.length)}</div><div class="l">games won by whoever summoned more legends (${moreW}/${more.length})</div></div>
    <div class="kpi"><div class="v">${pct(flW, fl.length)}</div><div class="l">games won by whoever summoned the first legend (${flW}/${fl.length})</div></div>
    <div class="kpi"><div class="v">${pp(nr.wr)}</div><div class="l">win % when summoning no legend (expected ${pp(nr.ew)}, ${nr.n} games)</div></div></div>
    <p class="small muted">${WAE_NOTE} "Play rate" = share of all player-games in which it was summoned.</p>` +
    sortTable(rows, [['Legend'], ['Summons', '', 1], ['Games', '', 1], ['Alex', 'games Alex summoned it in', 1], ['Furf', 'games Furf summoned it in', 1], ['Play rate', '', 1], ['1st turn', 'average turn it was first summoned', 1], ['Win %', '', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]]);
}

function flareSection(gs, wh) {
  const all = gs.filter(g => g.flares);
  if (!all.length) return '<p class="muted small">No flare data for these games (flares come from BGA logs).</p>';
  const pg = playerGames(all, wh);
  const used = x => { const f = x.g.flares[x.p]; return f.upper + f.lower + f.both; };
  const rows = PEOPLE.filter(p => wh === 'both' || wh === p).map(p => {
    const mine = pg.filter(x => x.p === p); const f = { upper: 0, lower: 0, both: 0, discarded: 0 }; mine.forEach(x => { for (const k in f) f[k] += x.g.flares[p][k]; });
    const tot = f.upper + f.lower + f.both; const withF = mine.filter(x => used(x) > 0); const r = cardRow(withF);
    return `<tr><td>${who(p)}</td>${numCell(tot)}${numCell(tot / mine.length, (tot / mine.length).toFixed(2))}${numCell(f.upper)}${numCell(f.lower)}${numCell(f.both)}${numCell(f.discarded)}${numCell(withF.length / mine.length, pp(withF.length / mine.length))}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${r.n ? liftCell(r) + waeCell(r) : '<td></td><td></td>'}</tr>`;
  });
  const buckets = [[0, '0'], [1, '1'], [2, '2'], [3, '3–4'], [5, '5+']];
  const brow = buckets.map(([lo, lab], i) => { const hi = i + 1 < buckets.length ? buckets[i + 1][0] : 1e9; const sub = pg.filter(x => used(x) >= lo && used(x) < hi); const r = cardRow(sub); return `<tr><td data-v="${lo}">${lab}</td>${numCell(r.n)}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${r.n ? liftCell(r) + waeCell(r) : '<td></td><td></td>'}</tr>`; });
  return `<p class="small muted">Flares are only playable when you're behind, so a raw win % undersells them; compare with Exp %. The log doesn't name which flare was used, only which half.</p>
    <div>${sortTable(rows, [['Player'], ['Flares used', 'flare invocations', 1], ['Per game', '', 1], ['Upper', 'upper (upgraded-pieces) half only', 1], ['Lower', 'lower (all-pieces) half only', 1], ['Both', 'both halves', 1], ['Discarded', '', 1], ['Games used', 'share of games with at least one flare', 1], ['Win %', 'win % in games where they used a flare', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]])}</div>
    <p class="small muted" style="margin-top:12px">Win rate by how many flares the player used in the game:</p>
    <div style="max-width:640px">${sortTable(brow, [['Flares in game'], ['Games', '', 1], ['Win %', '', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]])}</div>`;
}

function taskSection(gs, wh) {
  const all = gs.filter(g => g.tasks);
  if (!all.length) return '<p class="muted small">No task data for these games (tasks come from BGA logs).</p>';
  const pg = playerGames(all, wh);
  const rows = S.cards.tasks.map(t => {
    const has = [], by = { Alex: 0, Furf: 0 }, turn = [];
    for (const x of pg) { const list = x.g.tasks[x.p] || []; const i = list.indexOf(t.name); if (i < 0) continue; has.push(x); by[x.p]++; const tt = x.g.task_turn && x.g.task_turn[x.p]; if (tt && tt[i] != null) turn.push(tt[i]); }
    const r = cardRow(has);
    return `<tr><td>${esc(t.name)}${t.advanced ? ' <span class="tag">adv</span>' : ''}</td><td>${esc(t.type)}</td>${numCell(t.value)}${numCell(r.n)}${numCell(by.Alex)}${numCell(by.Furf)}${numCell(r.n * t.value)}${numCell(avg(turn), fmt1(avg(turn)))}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${r.n ? liftCell(r) + waeCell(r) : '<td></td><td></td>'}</tr>`;
  });
  const tv = Object.fromEntries(S.cards.tasks.map(t => [t.name, t.value]));
  const kp = PEOPLE.filter(p => wh === 'both' || wh === p).map(p => { const mine = all.filter(g => PEOPLE.includes(g.winner)); const n = mine.reduce((s, g) => s + g.tasks[p].length, 0), pts = mine.reduce((s, g) => s + g.tasks[p].reduce((a, t) => a + (tv[t] || 0), 0), 0); return `<div class="kpi"><div class="v p-${p}">${(n / mine.length).toFixed(2)}</div><div class="l">tasks per game, ${p} (${(pts / mine.length).toFixed(1)} pts)</div></div>`; }).join('');
  const fc = all.filter(g => PEOPLE.includes(g.winner)).map(g => { let best = null; for (const p of PEOPLE) { const t = g.task_turn && g.task_turn[p] && g.task_turn[p][0]; if (t != null && (best === null || t < best[1] || (t === best[1] && p === g.first))) best = [p, t]; } return best && [best[0], g.winner]; }).filter(Boolean);
  const fcw = fc.filter(([p, w]) => p === w).length;
  return `<div class="grid g4">${kp}<div class="kpi"><div class="v">${pct(fcw, fc.length)}</div><div class="l">games won by whoever claimed the first task (${fcw}/${fc.length})</div></div></div>
    <p class="small muted">"1st turn" = average turn of the claiming player. ${WAE_NOTE}</p>` +
    sortTable(rows, [['Task'], ['Type'], ['Pts', 'points', 1], ['Claimed', 'times claimed', 1], ['Alex', '', 1], ['Furf', '', 1], ['Pts won', 'total points from this task', 1], ['Turn', 'average turn claimed', 1], ['Win %', '', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]]);
}

function pageGames() {
  const q = store.get('tk-gq', { type: 'all', deck: '', winner: '' });
  const gs = S.games.filter(g => (q.type === 'all' || g.type === q.type) && (!q.winner || g.winner === q.winner) && (!q.deck || (g.decks && Object.values(g.decks).some(d => fam(d) === q.deck)))).sort((a, b) => b.n - a.n);
  const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  $('#app').innerHTML = `<h1>Games <span class="muted small">${gs.length} shown</span></h1>
  <div class="controls">
    <select id="qt">${opt('all', 'All types', q.type)}${opt('bga', 'BGA', q.type)}${opt('live', 'Live', q.type)}${opt('draft', 'DraftKalar', q.type)}</select>
    <select id="qd">${opt('', 'Any deck', q.deck)}${DECKS.map(d => opt(d, d, q.deck)).join('')}</select>
    <select id="qw">${opt('', 'Any winner', q.winner)}${PEOPLE.map(p => opt(p, p + ' won', q.winner)).join('')}</select>
  </div>
  <div class="tablewrap"><table><tr><th class="num">#</th><th>Date</th><th>Type</th><th>First</th><th>Alex</th><th>Furf</th><th>Winner</th><th class="num">Score</th><th>Ended</th><th>TE</th><th>Trigger</th></tr>
  ${gs.map(g => `<tr class="click" data-n="${g.n}"><td class="num">${g.n}</td><td>${esc(g.date || '')}</td><td><span class="tag">${g.type === 'draft' ? 'Draft' : g.type.toUpperCase()}</span></td><td>${who(g.first)}</td>
    <td>${deckTag(g.decks?.Alex)}</td><td>${deckTag(g.decks?.Furf)}</td><td>${who(g.winner)}</td>
    <td class="num">${g.scores && g.scores.Alex != null ? `${g.scores.Alex}–${g.scores.Furf}` : ''}</td><td class="small">${g.ended_by === 'concession' ? 'concession' : g.ended_by ? 'points' : ''}</td><td>${esc(g.te || '')}</td><td>${who(g.trigger)}</td></tr>`).join('')}
  </table></div>`;
  const save = () => { store.set('tk-gq', { type: $('#qt').value, deck: $('#qd').value, winner: $('#qw').value }); pageGames(); };
  ['#qt', '#qd', '#qw'].forEach(s => $(s).onchange = save);
  $('#app').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => location.hash = '#/game/' + tr.dataset.n);
}

async function pageGame(n) {
  const g = S.games.find(x => x.n === +n); if (!g) { $('#app').innerHTML = '<p>Game not found.</p>'; return; }
  const showUndone = store.get('tk-undone', false);
  const head = `<p><a href="#/games">← All games</a></p><h1>Game ${g.n} ${g.type === 'bga' ? `<span class="muted small">BGA table ${g.table} · <a href="https://boardgamearena.com/gamereview?table=${g.table}" target="_blank" rel="noopener">open on BGA</a></span>` : ''}</h1>
  <div class="panel">${g.variant ? `<p><b>${esc(g.variant)}</b></p>` : ''}
    <p><b>Winner:</b> ${who(g.winner)} ${g.scores && g.scores.Alex != null ? `(${g.scores.Alex}–${g.scores.Furf}, Alex–Furf)` : ''} ${g.ended_by === 'concession' ? '· by concession' : ''}</p>
    ${g.decks ? `<p><b>Decks:</b> ${who('Alex')} ${deckTag(g.decks.Alex)} vs ${who('Furf')} ${deckTag(g.decks.Furf)} · <b>First:</b> ${who(g.first)}</p>` : ''}
    <p class="small muted">${[g.date && 'Date: ' + g.date, g.start && `Played ${g.start} – ${g.end}`, g.duration_min && g.duration_min + ' min', g.trigger && 'End triggered by: ' + g.trigger, g.te && 'TE: ' + g.te, g.notes].filter(Boolean).map(esc).join(' · ')}</p></div>`;
  if (!g.table) { $('#app').innerHTML = head + '<p class="muted">Live game: no move log.</p>'; return; }
  $('#app').innerHTML = head + '<p class="muted">Loading log…</p>';
  const log = await loadLog(g.table);
  if (!log) { $('#app').innerHTML = head + '<p class="muted">No log saved for this game.</p>'; return; }
  const lines = log.lines.filter(l => showUndone || !l[5]);
  let html = '', cur = null, buf = '';
  const flush = () => { if (buf) html += `<div class="turn" style="--c:var(--${cur === 'Alex' ? 'alex' : cur === 'Furf' ? 'furf' : 'line'})">${buf}</div>`; buf = ''; };
  for (const l of lines) { const p = l[2] || null; if (p !== cur) { flush(); cur = p; } buf += `<div class="ln ${l[5] ? 'undone' : ''}"><span class="t">${esc((l[1] || '').slice(11, 16))} #${l[0] ?? ''}</span><span>${esc(l[6])}</span></div>`; }
  flush();
  const nUndone = log.lines.filter(l => l[5]).length;
  $('#app').innerHTML = head + `<div class="controls"><h2 style="margin:0;flex:1">Log</h2>
    ${log.undo_checked ? `<label class="small"><input type="checkbox" id="su" ${showUndone ? 'checked' : ''}> show ${nUndone} undone tries</label>` : '<span class="tag">undo check pending: may include undone tries</span>'}</div><div class="log">${html}</div>`;
  const su = $('#su'); if (su) su.onchange = () => { store.set('tk-undone', su.checked); pageGame(n); };
}

function patternHTML(rows) {
  if (!rows || !rows.length) return '';
  const w = Math.max(...rows.map(r => r.length));
  const cell = ch => ch === '1' ? '<i class="p1" title="your piece"></i>' : ch === '2' ? '<i class="p2" title="heroic piece"></i>'
    : ch === 'S' ? '<i class="ps" title="summoning square"></i>' : ch === 'X' ? '<i class="p1 ps" title="summoned on one of your pieces"></i>'
    : 'ypr'.includes(ch) ? `<i class="m${ch}" title="marked square"></i>` : /[<>^v\/\\]/.test(ch) ? `<i class="ar">${({ '<': '←', '>': '→', '^': '↑', 'v': '↓', '/': ch === '/' ? '⟋' : '', '\\': '⟍' })[ch] || esc(ch)}</i>` : '<i></i>';
  return `<div class="pat" style="grid-template-columns:repeat(${w},18px)">${rows.map(r => [...r.padEnd(w, '.')].map(cell).join('')).join('')}</div>`;
}
function pageCards(tab) {
  const tabs = [...DECKS, 'Legends', 'Flares', 'Tasks']; tab = tabs.includes(tab) ? tab : 'Imperial';
  const st = creatureStats(cleanGames(std()));
  let body = '';
  if (tab === 'Flares') {
    body = `<p class="small muted">Each flare has an upper (heroic) effect and a lower effect. The number is how far ahead the opponent must be for it to be playable: upgraded pieces for the upper half, all pieces for the lower half.</p><table><tr><th class="num">Upgraded ahead</th><th>Upper effect</th><th class="num">Pieces ahead</th><th>Lower effect</th></tr>${S.cards.flares.map(f => `<tr><td class="num">${f.heroic}</td><td>${esc(f.heroic_effect)}</td><td class="num">${f.total}</td><td>${esc(f.total_effect)}</td></tr>`).join('')}</table>`;
  } else if (tab === 'Tasks') {
    body = `<table><tr><th>Task</th><th class="num">Points</th><th>Type</th><th>Requirement</th><th>Advanced</th></tr>${S.cards.tasks.map(t => `<tr><td>${esc(t.name)}</td><td class="num">${t.value}</td><td>${esc(t.type)}</td><td>${esc(t.task)}</td><td>${t.advanced ? 'yes' : ''}</td></tr>`).join('')}</table>`;
  } else {
    const deck = tab === 'Legends' ? { name: 'Legends', cards: S.cards.legends } : S.cards.decks.find(d => d.name === tab);
    body = `${deck.note ? `<p class="small muted">${esc(deck.note)}</p>` : ''}<p class="small muted">Pattern key: <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="ps"></i></span> where the being is summoned, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p1 ps"></i></span> summoned on one of your pieces, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p1"></i></span> your piece, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p2"></i></span> heroic piece, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="my"></i></span><span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="mp"></i></span><span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="mr"></i></span> squares the effect refers to, arrows = directions.</p>
    <div class="cards">${deck.cards.map(c => { const s = st[c.name]; return `<div class="card" style="--c:var(--${tab})">
      <h4><span>${esc(c.name)}</span>${c.level ? `<span class="tag">${LEVEL[c.level] || c.level}</span>` : ''}</h4>
      ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy">` : ''}
      ${patternHTML(c.pattern)}
      <div class="eff">${c.effect ? esc(c.effect) : '<span class="muted">Effect not recorded yet.</span>'}</div>
      ${s ? `<div class="cstats">Summoned ${s.n}× (Alex ${s.by.Alex}, Furf ${s.by.Furf}) in ${s.g} games · summoner won ${pct(s.w, s.g)}</div>` : ''}</div>`; }).join('')}</div>`;
  }
  $('#app').innerHTML = `<h1>Cards</h1><div class="tabs">${tabs.map(t => `<a href="#/cards/${t}" class="${t === tab ? 'on' : ''}">${t}</a>`).join('')}</div>${body}`;
}

function pageTracker() {
  const T = store.get('tk-tracker', { mine: 'Imperial', theirs: 'Highland', played: {}, showEff: false });
  const section = (title, deckName, cards, key, color) => {
    const left = cards.filter(c => !T.played[key + ':' + c.name]).length;
    return `<div class="trkhead"><h2 style="margin:0">${title}</h2><span class="muted">${left} of ${cards.length} left</span></div>
      <div class="trk">${cards.map(c => `<div class="tc ${T.played[key + ':' + c.name] ? 'played' : ''}" data-k="${esc(key + ':' + c.name)}" style="--c:var(--${color})"><div class="nm">${esc(c.name)} ${c.level ? `<span class="tag">${LEVEL[c.level] || c.level}</span>` : ''}</div>${T.showEff ? `${patternHTML(c.pattern)}<div class="ef">${esc(c.effect || '')}</div>` : ''}</div>`).join('')}</div>`;
  };
  const dk = n => S.cards.decks.find(d => d.name === n);
  const sel = (id, v) => `<select id="${id}">${DECKS.map(d => `<option ${d === v ? 'selected' : ''}>${d}</option>`).join('')}</select>`;
  $('#app').innerHTML = `<h1>Card tracker</h1>
   <p class="small muted">Tap a card when it's played (or summoned). Saved on this device until you reset.</p>
   <div class="controls">My deck ${sel('tm', T.mine)} Opponent ${sel('to', T.theirs)}
     <label class="small"><input type="checkbox" id="te" ${T.showEff ? 'checked' : ''}> show effects</label>
     <button class="ghost" id="tr">New game (reset)</button></div>
   ${section('My deck: ' + T.mine, T.mine, dk(T.mine).cards, 'm', T.mine)}
   ${section('Opponent: ' + T.theirs, T.theirs, dk(T.theirs).cards, 'o', T.theirs)}
   ${section('Legends (shared)', 'Legends', S.cards.legends, 'l', 'Legends')}`;
  const save = () => { store.set('tk-tracker', T); pageTracker(); };
  $('#tm').onchange = e => { T.mine = e.target.value; save(); };
  $('#to').onchange = e => { T.theirs = e.target.value; save(); };
  $('#te').onchange = e => { T.showEff = e.target.checked; save(); };
  $('#tr').onclick = () => { if (confirm('Clear all played cards?')) { T.played = {}; save(); } };
  $('#app').querySelectorAll('.tc').forEach(el => el.onclick = () => { const k = el.dataset.k; T.played[k] = !T.played[k]; if (!T.played[k]) delete T.played[k]; save(); });
}

function pageAdd() {
  const today = new Date().toISOString().slice(0, 10);
  const dsel = id => `<select id="${id}">${DECKS.map(d => `<option>${d}</option>`).join('')}</select>`;
  const psel = (id, extra = []) => `<select id="${id}">${[...PEOPLE, ...extra].map(p => `<option>${p}</option>`).join('')}</select>`;
  $('#app').innerHTML = `<h1>Add a live game</h1>
  <form class="panel" id="f">
    <div class="row"><label>Date</label><input type="date" id="fd" value="${today}"></div>
    <div class="row"><label>Kind</label><select id="fk"><option value="live">Standard</option><option value="draft">DraftKalar / other variant</option></select></div>
    <div class="row" id="vr" hidden><label>Variant</label><input id="fv" placeholder="e.g. All Decks 2+1 Random Draw"></div>
    <div class="row"><label>Went first</label>${psel('ff')}</div>
    <div class="row"><label>Alex's deck</label>${dsel('fa')}</div>
    <div class="row"><label>Furf's deck</label>${dsel('fu')}</div>
    <div class="row"><label>Winner</label>${psel('fw')}</div>
    <div class="row"><label>Score (Alex – Furf)</label><div><input id="sa" type="number" min="0" style="width:80px"> – <input id="sf" type="number" min="0" style="width:80px"> <span class="small muted">optional</span></div></div>
    <div class="row"><label>Ended by</label><select id="fe"><option value="points">Points</option><option value="concession">Concession</option></select></div>
    <div class="row"><label>End triggered by</label>${psel('ft', ['N/A'])}</div>
    <div class="row"><label>Time Elemental</label><select id="fte"><option>N/A</option><option value="W">Played, and its player won (W)</option><option value="L">Played, and its player lost (L)</option></select></div>
    <div class="row"><label>Notes</label><input id="fn"></div>
    <div class="row"><span></span><div><button type="submit">Save game</button> <span class="small muted" id="fs"></span></div></div>
  </form>`;
  $('#fk').onchange = () => $('#vr').hidden = $('#fk').value !== 'draft';
  $('#f').onsubmit = async e => {
    e.preventDefault(); const btn = e.target.querySelector('button'); btn.disabled = true; $('#fs').textContent = 'Saving…';
    try {
      const data = await latestJson('data/games.json');
      const kind = $('#fk').value, num = v => v === '' ? null : +v;
      const g = { n: Math.max(0, ...data.games.map(x => x.n)) + 1, type: kind, table: null, date: $('#fd').value || null,
        first: $('#ff').value, decks: { Alex: $('#fa').value, Furf: $('#fu').value }, winner: $('#fw').value,
        scores: ($('#sa').value !== '' || $('#sf').value !== '') ? { Alex: num($('#sa').value), Furf: num($('#sf').value) } : null,
        ended_by: $('#fe').value, trigger: $('#ft').value, te: $('#fte').value, notes: $('#fn').value || null, summons: null };
      if (kind === 'draft') g.variant = 'DraftKalar: ' + ($('#fv').value || 'variant');
      data.games.push(g);
      await commitFiles({ 'data/games.json': gamesFile(data.games, data.players) }, `Add live game ${g.n}: ${g.winner} wins`);
      S.games = data.games; S.players = data.players;
      toast(`Saved as game ${g.n}. The live site updates in about a minute.`); location.hash = '#/game/' + g.n;
    } catch (err) { $('#fs').textContent = err.message; btn.disabled = false; }
  };
}

/* ---------- BGA import ---------- */
let pendingImport = null;
function buildFromBGA(raw) {
  // raw: {table, info, lines:[[move,time,bgaName,action,detail,undone,text]], cards:[...]}
  const map = n => S.players[n] || null;
  const ps = raw.info.players || [];
  const names = ps.map(p => map(p.name));
  if (raw.info.form && raw.info.form !== 'High Form') return { error: `table ${raw.table}: played in ${raw.info.form} mode, only High Form games are recorded; skipped` };
  if (names.length !== 2 || names.includes(null) || names[0] === names[1]) return { error: `table ${raw.table}: players ${ps.map(p => p.name).join(', ')} aren't the two of you; skipped` };
  const by = {}; ps.forEach(p => by[map(p.name)] = p);
  const lines = raw.lines.map(l => [l[0], l[1], map(l[2]) || l[2] || '', l[3], l[4], l[5] ? 1 : 0, l[6]]);
  const kept = lines.filter(l => !l[5]);
  const deck = {}; for (const l of kept) if (l[3] === 'chose_deck' && PEOPLE.includes(l[2]) && !deck[l[2]]) deck[l[2]] = l[4];
  const ex = deriveExtras(lines, S.cards.legends.map(c => c.name), PEOPLE); const summons = ex.summons;
  const te = kept.find(l => l[3] === 'summoned' && l[4] === 'Time Elemental');
  const trig = kept.find(l => /end of the game has been triggered/i.test(l[6]));
  const trigBy = trig ? (Object.entries(S.players).find(([k]) => trig[6].includes(k + ' will')) || [])[1] : null;
  const winner = PEOPLE.find(p => +by[p].rank === 1 && !(+by[other(p)].rank === 1));
  const times = kept.map(l => l[1]).filter(Boolean).sort();
  const game = { type: 'bga', table: String(raw.table), date: (times[0] || '').slice(0, 10) || null, start: (times[0] || '').slice(0, 16), end: (times[times.length - 1] || '').slice(0, 16),
    duration_min: raw.info.duration_min ?? null, first: PEOPLE.find(p => +by[p].play_order === 1) || null, decks: { Alex: deck.Alex || null, Furf: deck.Furf || null },
    winner: winner || (+by.Alex.score > +by.Furf.score ? 'Alex' : 'Furf'), scores: { Alex: +by.Alex.score, Furf: +by.Furf.score },
    ended_by: raw.info.endgame_reason === 'normal_concede_end' ? 'concession' : 'points', trigger: trigBy || 'N/A',
    te: te ? (te[2] === winner ? 'W' : 'L') : 'N/A', undo_checked: true, log_lines: kept.length, summons, summon_turn: ex.summon_turn, tasks: ex.tasks, task_turn: ex.task_turn, flares: ex.flares, first_legend: ex.first_legend, turns: ex.turns };
  return { game, log: { table: String(raw.table), undo_checked: true, lines }, cards: raw.cards || [] };
}
function pageImport() {
  const pending = S.games.filter(g => g.type === 'bga' && g.undo_checked === false).map(g => g.table);
  const site = location.href.split('#')[0];
  const bm = `javascript:(()=>{const s=document.createElement('script');s.src='${site}bga-import.js?v='+Date.now();s.onerror=()=>alert('BGA blocked the import script. Use the console method on the Import page instead.');document.body.appendChild(s)})()`;
  $('#app').innerHTML = `<h1>Import BGA games</h1>
  <div class="panel"><h3>1. One-time setup</h3>
    <p>Drag this to your bookmarks bar: <a class="tag" href="${esc(bm)}" style="font-size:14px;padding:4px 10px">TK import</a></p>
    <p class="small muted">If dragging doesn't work: copy <button class="ghost" id="cbm" style="padding:2px 8px">this bookmark code</button>, make a new bookmark, and paste it as the URL.</p>
    <h3>2. After each game</h3>
    <p>Open the finished game on boardgamearena.com (the game review or table page, while logged in) and click <b>TK import</b>. It reads the full log, removes undone tries, and sends the game here. Then press <b>Save</b> below.</p>
    <p class="small muted">Click it on any other BGA page to import several games by table number. If nothing happens, BGA may be blocking bookmarklets: open the console there (F12), paste <button class="ghost" id="ccs" style="padding:2px 8px">the import script</button>, and press Enter.</p>
    ${pending.length ? `<p class="small"><b>${pending.length} older games</b> still need their undo check. Paste <button class="ghost" id="cpend" style="padding:2px 8px">their table numbers</button> into the import tool's box on BGA when the replay limit allows.</p>` : ''}
  </div>
  <div class="panel"><h3>Or paste an import</h3><textarea id="paste" rows="3" style="width:100%" placeholder="Paste the text the import tool copied, if it couldn't open this page"></textarea><button class="ghost" id="pp">Load pasted import</button></div>
  <div id="prev"></div>`;
  const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch (e) { prompt('Copy this:', t); } };
  $('#cbm').onclick = () => copy(bm);
  $('#ccs').onclick = async () => copy(await fetch('bga-import.js?t=' + Date.now()).then(r => r.text()));
  const cp = $('#cpend'); if (cp) cp.onclick = () => copy(pending.join('\n'));
  $('#pp').onclick = () => { try { receiveImport(JSON.parse($('#paste').value)); } catch (e) { toast('That text is not a valid import.'); } };
  if (pendingImport) showImportPreview();
}
let queuedImport = null;
function receiveImport(payload) {
  if (!payload || payload.source !== 'tk-bga-import') return;
  if (!S.cards) { queuedImport = payload; return; }
  const built = payload.games.map(buildFromBGA);
  pendingImport = { built, at: Date.now() };
  if (location.hash.startsWith('#/import')) showImportPreview(); else location.hash = '#/import';
}
function showImportPreview() {
  const ok = pendingImport.built.filter(b => !b.error), bad = pendingImport.built.filter(b => b.error);
  const existing = new Map(S.games.filter(g => g.table).map(g => [g.table, g]));
  $('#prev').innerHTML = `<div class="panel"><h3>Ready to save: ${ok.length} game${ok.length === 1 ? '' : 's'}</h3>
   ${bad.map(b => `<p class="bad small">${esc(b.error)}</p>`).join('')}
   <table><tr><th>BGA table</th><th>Date</th><th>Alex</th><th>Furf</th><th>Winner</th><th class="num">Score</th><th class="num">Undone lines</th><th></th></tr>
   ${ok.map(b => `<tr><td>${b.game.table}</td><td>${esc(b.game.date)}</td><td>${deckTag(b.game.decks.Alex)}</td><td>${deckTag(b.game.decks.Furf)}</td><td>${who(b.game.winner)}</td><td class="num">${b.game.scores.Alex}–${b.game.scores.Furf}</td><td class="num">${b.log.lines.filter(l => l[5]).length}</td><td class="small">${existing.has(b.game.table) ? 'updates game ' + existing.get(b.game.table).n : 'new'}</td></tr>`).join('')}</table>
   <p><button id="sv" ${ok.length ? '' : 'disabled'}>Save to GitHub</button> <span id="svs" class="small muted"></span></p></div>`;
  $('#sv').onclick = async () => {
    const btn = $('#sv'); btn.disabled = true; $('#svs').textContent = 'Saving…';
    try {
      const data = await latestJson('data/games.json'); const cards = await latestJson('data/cards.json');
      const files = {}; let next = Math.max(0, ...data.games.map(x => x.n)) + 1; const added = [];
      const sorted = [...ok].sort((a, b) => (a.game.start || '').localeCompare(b.game.start || ''));
      for (const b of sorted) {
        const i = data.games.findIndex(g => g.table === b.game.table);
        if (i >= 0) data.games[i] = { ...data.games[i], ...b.game, n: data.games[i].n }; else { data.games.push({ n: next++, ...b.game }); added.push(next - 1); }
        files[`data/logs/${b.game.table}.json`] = JSON.stringify(b.log);
      }
      // fill in card effects we don't have yet, from BGA's own card text
      let filled = 0; const byName = new Map(); for (const d of cards.decks) for (const c of d.cards) byName.set(c.name, c); for (const c of cards.legends) byName.set(c.name, c);
      for (const b of ok) for (const c of b.cards) { const t = byName.get(c.name); if (t && !t.effect && c.text) { t.effect = c.text; filled++; } }
      if (filled) files['data/cards.json'] = JSON.stringify(cards, null, 1);
      data.games.sort((a, b) => a.n - b.n);
      files['data/games.json'] = gamesFile(data.games, data.players);
      await commitFiles(files, `Import ${ok.length} BGA game${ok.length === 1 ? '' : 's'}${filled ? `, ${filled} card effects` : ''}`);
      S.games = data.games; S.cards = cards; ok.forEach(b => S.logs[b.game.table] = b.log); pendingImport = null;
      $('#prev').innerHTML = `<div class="panel ok">Saved ${ok.length} game${ok.length === 1 ? '' : 's'}${added.length ? ` (new: ${added.join(', ')})` : ''}${filled ? ` and ${filled} card effects` : ''}. The live site updates in about a minute.</div>`;
    } catch (err) { $('#svs').textContent = err.message; btn.disabled = false; }
  };
}
window.addEventListener('message', e => {
  let host = ''; try { host = new URL(e.origin).hostname; } catch (err) { return; }
  if (!/(^|\.)boardgamearena\.com$/.test(host)) return;
  if (e.data && e.data.source === 'tk-bga-import') { receiveImport(e.data); e.source?.postMessage({ source: 'tk-site', received: true }, e.origin); }
});
if (window.opener) { try { window.opener.postMessage({ source: 'tk-site', ready: true }, '*'); } catch (e) {} }

function pageSettings() {
  const r = repoInfo(); const has = !!store.get('tk-token', '');
  $('#app').innerHTML = `<h1>Settings</h1>
  <div class="panel"><h3>GitHub token (needed to save games)</h3>
   <p class="small">Saving writes to <code>${esc(r.owner)}/${esc(r.repo)}</code>. Create a token once at GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate new token: Repository access = only <code>${esc(r.repo)}</code>, Permissions → Repository → <b>Contents: Read and write</b>. Paste it here. It's stored only in this browser.</p>
   <p><input id="tk" type="password" style="width:min(100%,420px)" placeholder="${has ? 'Token saved. Paste a new one to replace it' : 'github_pat_…'}"> <button id="tks">Save token</button> ${has ? '<button class="ghost" id="tkc">Remove</button>' : ''}</p>
   <p class="small" id="tkt"></p></div>
  <div class="panel"><h3>Player names</h3><p class="small">BGA usernames that count as Alex and Furf: ${Object.entries(S.players).map(([k, v]) => `<code>${esc(k)}</code> → ${who(v)}`).join(', ')}. To add another BGA account, edit <code>players</code> at the top of <code>data/games.json</code> in the repo.</p></div>`;
  $('#tks').onclick = async () => { const v = $('#tk').value.trim(); if (!v) return; store.set('tk-token', v); try { await gh(''); $('#tkt').innerHTML = '<span class="ok">Token works.</span>'; } catch (e) { $('#tkt').innerHTML = `<span class="bad">${esc(e.message)}</span>`; } };
  const c = $('#tkc'); if (c) c.onclick = () => { localStorage.removeItem('tk-token'); pageSettings(); };
}

/* ---------------- router ---------------- */
function route() {
  const [, page, arg] = (location.hash || '#/stats').split('/');
  document.querySelectorAll('#nav a, #more a').forEach(a => a.classList.toggle('on', a.getAttribute('href').split('/')[1] === page));
  const more = document.getElementById('more'); if (more) { more.open = false; more.classList.toggle('on', ['add', 'import', 'settings'].includes(page)); }
  window.scrollTo(0, 0);
  ({ stats: pageStats, games: pageGames, game: () => pageGame(arg), cards: () => pageCards(decodeURIComponent(arg || '')), tracker: pageTracker, add: pageAdd, import: pageImport, settings: pageSettings }[page] || pageStats)();
}
loadData().then(() => { window.addEventListener('hashchange', route); route(); if (queuedImport) receiveImport(queuedImport); }).catch(e => { $('#app').innerHTML = `<p class="bad">Could not load data: ${esc(e.message)}</p>`; });
document.addEventListener('click', e => { const m = document.getElementById('more'); if (m && m.open && !m.contains(e.target)) m.open = false; });
