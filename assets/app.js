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
const deckTag = d => d ? `<span class="deck dk-${esc(d)}" style="background:var(--${d},var(--${fam(d)},#888))">${esc(d)}</span>` : '';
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
  // Optional: solver verdicts on held legend killers (tools/held-killers.js).
  S.held = await fetch('data/held_killers.json' + bust).then(r => r.ok ? r.json() : null).catch(() => null);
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
  // On <owner>.github.io/<repo>/ the address names the repo; elsewhere (garagegames.org/tash/) it's the default.
  const pages = location.hostname.endsWith('.github.io');
  const owner = pages ? location.hostname.split('.')[0] : 'muisyle-svg';
  const repo = (pages && location.pathname.split('/').filter(x => x && !x.includes('.'))[0]) || 'tash-kalar';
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
async function commitFiles(files, message, progress) { // one commit with several files
  const branch = repoInfo().branch || 'main';
  const ref = await gh(`/git/ref/heads/${branch}`);
  const base = await gh(`/git/commits/${ref.object.sha}`);
  const entries = Object.entries(files), total = entries.reduce((s, [, c]) => s + c.length, 0);
  let tree;
  if (total < 2e6) tree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base.tree.sha, tree: entries.map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) }) });
  else {
    // big saves: upload each file on its own first (GitHub refuses one huge request), then build the tree from their ids
    const items = [];
    for (let i = 0; i < entries.length; i++) {
      const [path, content] = entries[i];
      if (progress) progress(`Uploading ${i + 1} of ${entries.length} files…`);
      let blob = null;
      for (let t = 0; t < 4 && !blob; t++) { try { blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content, encoding: 'utf-8' }) }); } catch (e) { if (t === 3) throw e; await new Promise(r => setTimeout(r, 4000 * (t + 1))); } }
      items.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      await new Promise(r => setTimeout(r, 300)); // stay under GitHub's rate limits
    }
    if (progress) progress('Writing the commit…');
    for (let i = 0, baseSha = base.tree.sha; i < items.length; i += 400) { tree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: baseSha, tree: items.slice(i, i + 400) }) }); baseSha = tree.sha; }
  }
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
/* Undo stats for the Stats page (BGA games imported with full data: g.undos / g.undo_seq, one entry per turn in turn_seq). */
function undoStats(gs) {
  const G = gs.filter(g => g.undos && g.undo_seq && g.turn_seq); if (!G.length) return '';
  const tv = taskPts(), med = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : 0; };
  const f1 = (a, b) => b ? (a / b).toFixed(1) : '–';
  const P = {}; for (const p of PEOPLE) P[p] = { u: [], turns: 0, any: 0, total: 0, stage: [[0, 0], [0, 0], [0, 0]], st: { ahead: [0, 0], level: [0, 0], behind: [0, 0] }, max: null, rows: [] };
  for (const g of G) {
    const S2 = turnStates(g, tv), n = S2.length;
    S2.forEach((s, i) => {
      const u = g.undo_seq[i] || 0, x = P[s.p]; x.turns++; if (u) x.any++;
      const ph = Math.min(2, Math.floor(3 * i / Math.max(1, n))); x.stage[ph][0] += u; x.stage[ph][1]++;
      const lead = (s.p === 'Alex' ? 1 : -1) * s.leadBefore, k = lead > 0 ? 'ahead' : lead < 0 ? 'behind' : 'level'; x.st[k][0] += u; x.st[k][1]++;
    });
    for (const p of PEOPLE) { const x = P[p], u = g.undos[p] || 0; x.u.push(u); x.total += u; x.rows.push([g, u]); if (!x.max || u > x.max[1]) x.max = [g, u]; }
  }
  // Win % in each player's lighter-undo half of games against their heavier half (split at their own median, per turn).
  const own = (g, p) => Math.max(1, [...g.turn_seq].filter(c => c.toUpperCase() === p[0]).length);
  const halves = p => { const r = P[p].rows.filter(([g]) => PEOPLE.includes(g.winner)).map(([g, u]) => [g, u / own(g, p)]), m = med(r.map(x => x[1])); const lo = r.filter(x => x[1] <= m), hi = r.filter(x => x[1] > m); const w = a => a.filter(([g]) => g.winner === p).length; return [[w(lo), lo.length], [w(hi), hi.length]]; };
  const H = Object.fromEntries(PEOPLE.map(p => [p, halves(p)]));
  const all = P.Alex.total + P.Furf.total;
  const row = (label, f, tip) => `<tr><td${tip ? ` title="${esc(tip)}"` : ''}>${label}</td>${PEOPLE.map(p => `<td class="num">${f(P[p], p)}</td>`).join('')}</tr>`;
  const playerTable = `<table><tr><th></th>${PEOPLE.map(p => `<th class="num">${who(p)}</th>`).join('')}</tr>
    ${row('Undos per game', x => `${f1(x.total, x.u.length)} <span class="pm">median ${med(x.u)}</span>`)}
    ${row('Undos per own turn', x => f1(x.total, x.turns))}
    ${row('Turns with an undo', x => pct(x.any, x.turns), 'share of your own turns in which you undid at least once')}
    ${row('Most in one game', x => x.max ? `${x.max[1]} <a class="pm" href="#/replay/${x.max[0].n}">game ${x.max[0].n}</a>` : '–')}
    ${row('Share of all undos', x => pct(x.total, all))}
    ${row('Per turn: early / middle / late game', x => x.stage.map(a => f1(a[0], a[1])).join(' / '), 'each game split into thirds by turn')}
    ${row('Per turn: ahead / level / behind', x => ['ahead', 'level', 'behind'].map(k => f1(x.st[k][0], x.st[k][1])).join(' / '), 'standing on points at the start of the turn')}
    ${row('Win %: lighter-undo / heavier-undo games', (x, p) => H[p].map(([w, n]) => `${pct(w, n)} <span class="pm">${w}–${n - w}</span>`).join(' / '), "each player's own games split at their median undos per turn")}
  </table>`;
  // by deck played
  const D = {}; for (const g of G) for (const p of PEOPLE) { const d = g.decks && fam(g.decks[p]); if (!d) continue; const k = D[d] = D[d] || { Alex: [0, 0, 0], Furf: [0, 0, 0] }; k[p][0] += g.undos[p] || 0; k[p][1] += own(g, p); k[p][2]++; }
  const deckTable = `<table class="sortable"><thead><tr><th data-help="Deck">Deck</th><th class="num" data-help="Undos/turn" data-tip="Alex's undos per own turn with this deck">Alex</th><th class="num" data-help="Undos/turn" data-tip="Furf's undos per own turn with this deck">Furf</th><th class="num" data-help="Undos/turn" data-tip="both players">All</th><th class="num" data-help="Games" data-tip="player-games with this deck">Games</th></tr></thead><tbody>
    ${DECKS.filter(d => D[d]).map(d => { const k = D[d], a = k.Alex, f = k.Furf, t = [a[0] + f[0], a[1] + f[1]]; const c = v => `<td class="num" data-v="${v[1] ? v[0] / v[1] : -1}">${f1(v[0], v[1])}</td>`; return `<tr><td data-v="${d}">${deckTag(d)}</td>${c(a)}${c(f)}${c(t)}<td class="num">${a[2] + f[2]}</td></tr>`; }).join('')}</tbody></table>`;
  // heaviest games
  const top = [...G].sort((a, b) => (b.undos.Alex + b.undos.Furf) - (a.undos.Alex + a.undos.Furf)).slice(0, 10);
  const topTable = `<table class="sortable"><thead><tr><th class="num">#</th><th>Date</th><th class="num" data-tip="Alex's undos">Alex</th><th class="num" data-tip="Furf's undos">Furf</th><th class="num" data-tip="both players">Total</th><th class="num" data-tip="turns in the game">Turns</th><th>Winner</th></tr></thead><tbody>
    ${top.map(g => `<tr class="click" data-n="${g.n}"><td class="num">${g.n}</td><td>${esc(g.date || '')}</td><td class="num">${g.undos.Alex}</td><td class="num">${g.undos.Furf}</td><td class="num">${g.undos.Alex + g.undos.Furf}</td><td class="num">${g.turn_seq.length}</td><td>${who(g.winner)}</td></tr>`).join('')}</tbody></table>`;
  return `<h2 style="margin-top:26px">Undos</h2>
  <p class="small muted">Every single-step undo from BGA's take-back records, in the ${G.length} games imported with full data, credited to whoever's turn it was. <a href="#/analysis">Analysis</a> has a read of what they mean.</p>
  <div class="grid g2"><div><h3>By player</h3>${playerTable}<h3>By deck played</h3>${deckTable}</div><div><h3>Most undos in a game</h3><div class="tablewrap" style="max-height:none">${topTable}</div></div></div>`;
}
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
    return `<tr><td data-v="${d}">${deckTag(d)}</td>${cells.map(([w, g]) => `<td class="num" data-v="${w + g / 1000}">${w}–${g - w}</td><td class="num" data-v="${g ? w / g : -1}">${pct(w, g)}</td>`).join('')}<td class="num" data-v="${tg}">${tw}–${tg - tw}</td><td data-v="${tg ? tw / tg : -1}"><div class="bar"><i style="width:${tg ? 100 * tw / tg : 0}%"></i></div> <span class="small">${pct(tw, tg)}</span></td></tr>`;
  });
  // matchups
  const mxWho = store.get('tk-mx', 'both'); const mxPeople = PEOPLE.includes(mxWho) ? [mxWho] : PEOPLE;
  const M = {}; for (const g of gs) { if (!g.decks) continue; for (const p of mxPeople) { const a = fam(g.decks[p]), b = fam(g.decks[other(p)]); if (!a || !b) continue; const k = a + '|' + b; M[k] = M[k] || [0, 0]; M[k][1]++; if (g.winner === p) M[k][0]++; } }
  const mx = `<table class="matrix"><tr><th>Deck ↓ vs →</th>${DECKS.map(d => `<th>${deckTag(d)}</th>`).join('')}</tr>${DECKS.map(a => `<tr><th>${deckTag(a)}</th>${DECKS.map(b => { const v = M[a + '|' + b]; if (!v) return '<td class="muted">·</td>'; const x = v[0] / v[1]; return `<td style="background:rgba(${x < .5 ? '178,58,58' : '46,125,79'},${Math.abs(x - .5) * 1.4})" title="${v[0]} won of ${v[1]} games">${pct(v[0], v[1])}<div class="small muted">${v[0]}–${v[1] - v[0]}</div></td>`; }).join('')}</tr>`).join('')}</table>`;
  // Sections: one shown at a time (#/stats/<id>); the game filter at the top applies to all of them.
  const sec = ['overview', 'games', 'creatures', 'legends', 'flares', 'tasks', 'undos'].includes(location.hash.split('/')[2]) ? location.hash.split('/')[2] : 'overview';
  const SECS = [['overview', 'Overview'], ['games', 'Games'], ['creatures', 'Creatures'], ['legends', 'Legends'], ['flares', 'Flares'], ['tasks', 'Tasks'], ['undos', 'Undos']];
  const cardHead = (title, more) => `<div class="controls" style="margin-top:6px"><h2 style="margin:0;flex:1">${title}</h2>${whoSelect('cw', cWho)}</div>
  <p class="small muted">Card stats use BGA logs only.${(() => { const k = gs.filter(g => g.undo_checked === false).length; return k ? ` ${k} BGA game${k === 1 ? '' : 's'} still waiting for undo removal ${k === 1 ? 'is' : 'are'} left out of this section until re-imported (Import page).` : ''; })()}</p>${more ? `<p class="small muted">${more}</p>` : ''}`;
  const body = {
    overview: () => `  <div class="grid g4">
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
      <tr><td>Avg score (games to points)</td>${per.map(x => `<td class="num">${x.avg}</td>`).join('')}</tr>
</table></div>
    <div><h2>By deck</h2><div class="tablewrap" style="max-height:none"><table class="sortable"><thead><tr><th data-help="Deck">Deck</th><th class="num" data-help="Alex" data-tip="Alex's win–loss with this deck">Alex</th><th class="num" data-help="%">%</th><th class="num" data-help="Furf" data-tip="Furf's win–loss with this deck">Furf</th><th class="num" data-help="%">%</th><th class="num" data-help="All">All</th><th data-help="Win %" data-tip="win % of whoever played this deck">Win %</th></tr></thead><tbody>${deckRows.join('')}</tbody></table></div></div>
  </div>
  <div class="controls" style="margin-top:22px"><h2 style="margin:0;flex:1">Deck matchups</h2><select id="mxw">${[['both', 'Both players'], ...PEOPLE.map(p => [p, p + "'s deck (rows)"])].map(([v, l]) => `<option value="${v}" ${v === mxWho ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
  <p class="small muted">Win % and W–L of the row deck against the column deck${PEOPLE.includes(mxWho) ? `, with ${esc(mxWho)} playing the row deck` : ', both players combined'}.</p><div class="tablewrap" style="max-height:none">${mx}</div>
`,
    creatures: () => cardHead('Creatures', 'See also <a href="#/analysis/cards">Analysis: card rankings</a> and <a href="#/analysis/key">key cards</a>.') + creatureTable(cleanGames(gs), cWho),
    legends: () => cardHead('Legends', 'See also <a href="#/analysis/key">Analysis: key cards and legend killers</a>.') + legendSection(cleanGames(gs), cWho),
    flares: () => cardHead('Flares') + flareSection(cleanGames(gs), cWho),
    tasks: () => cardHead('Tasks') + taskSection(cleanGames(gs), cWho),
    games: () => gamesSection(gs),
    undos: () => undoStats(gs).replace('<h2 style="margin-top:26px">Undos</h2>', '<h2>Undos</h2>'),
  }[sec];
  $('#app').innerHTML = `
  <div class="controls"><h1 style="margin:0;flex:1">Head-to-head stats</h1>${filterControl()}</div>
  <nav class="chapters">${SECS.map(([id, t]) => `<a href="#/stats/${id}" class="${id === sec ? 'on' : ''}">${t}</a>`).join('')}</nav>
  ${body()}`;
  bindSortable(); bindViewTabs(pageStats); bindGamesSection(pageStats);
  $('#app').querySelectorAll('tr.click[data-n]').forEach(tr => tr.onclick = () => location.hash = '#/replay/' + tr.dataset.n);
  [['#crd', 'tk-cdeck'], ['#crk', 'tk-crank']].forEach(([id, k]) => { const el = $(id); if (el) el.onchange = () => { store.set(k, el.value); pageStats(); }; });
  if ($('#cw')) $('#cw').onchange = e => { store.set('tk-cw', e.target.value); pageStats(); };
  bindFilter(pageStats);
  if ($('#mxw')) $('#mxw').onchange = e => { store.set('tk-mx', e.target.value); pageStats(); };
}
function creatureStats(gs) {
  const st = {};
  for (const g of gs) { if (!g.summons) continue; for (const p of PEOPLE) { const seen = new Set(); for (const c of g.summons[p] || []) { const s = st[c] = st[c] || { n: 0, g: 0, w: 0, by: { Alex: 0, Furf: 0 } }; s.n++; s.by[p]++; if (!seen.has(c)) { seen.add(c); s.g++; if (g.winner === p) s.w++; } } } }
  return st;
}
/* ---------- card analytics ----------
   Unit of analysis: a player-game (one player's side of one game).
   Exp % for a player-game = how often that player won with that deck in their OTHER games, shrunk toward their
   overall win rate (SHRINK pseudo-games). Lift = actual − expected; ± is a 95% range from binomial noise. */
const SHRINK = 4;
// Card/legend/flare/task stats skip BGA games whose undone tries haven't been removed yet.
const cleanGames = gs => gs.filter(g => g.undo_checked !== false);
const FX = ['common', 'heroic', 'legendary', 'upgrades', 'converts', 'downgrades', 'moves', 'actions'];
const cardSpan = n => `<span class="cn" data-card="${esc(n)}">${esc(n)}</span>`;
const legendSet = () => new Set(S.cards.legends.map(c => c.name));
const taskPts = () => Object.fromEntries(S.cards.tasks.map(t => [t.name, t.value]));
function playerGames(gs, wh) {
  const ppl = PEOPLE.includes(wh) ? [wh] : PEOPLE;
  const out = [];
  for (const g of gs) { if (!g.winner || !PEOPLE.includes(g.winner)) continue; for (const p of ppl) out.push({ g, p, deck: g.decks ? fam(g.decks[p]) : null, opp: g.decks ? fam(g.decks[other(p)]) : null, win: g.winner === p ? 1 : 0 }); }
  const tot = {}, pd = {};
  for (const x of out) { const a = tot[x.p] = tot[x.p] || [0, 0]; a[0] += x.win; a[1]++; if (x.deck) { const b = pd[x.p + '|' + x.deck] = pd[x.p + '|' + x.deck] || [0, 0]; b[0] += x.win; b[1]++; } }
  for (const x of out) {
    const t = tot[x.p], base = (t[0] - x.win) / Math.max(1, t[1] - 1);
    const b = x.deck && pd[x.p + '|' + x.deck];
    x.exp = b ? (b[0] - x.win + SHRINK * base) / (b[1] - 1 + SHRINK) : base;
  }
  return out;
}
const sgn = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
const pp = v => v == null || isNaN(v) ? '–' : Math.round(100 * v) + '%';
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const sum = a => a.reduce((s, v) => s + v, 0);
const fmt1 = v => v == null ? '–' : v.toFixed(1);
function cardRow(sub) {
  const n = sub.length, w = sum(sub.map(x => x.win)), e = sum(sub.map(x => x.exp)), v = sum(sub.map(x => x.exp * (1 - x.exp)));
  return { n, w, wr: n ? w / n : null, ew: n ? e / n : null, wae: w - e, sd: Math.sqrt(v) };
}
const cls = (n, d, t) => n < 5 ? 'muted' : d >= t ? 'up' : d <= -t ? 'down' : '';
const pm = s => `<span class="pm">±${s}</span>`;
const liftCell = r => { if (!r.n) return '<td class="num" data-v="-1e9">–</td>'; const d = r.wr - r.ew, ci = 1.96 * r.sd / r.n; return `<td class="num ${cls(r.n, d, .05)}" data-v="${d.toFixed(4)}" title="${r.w} wins in ${r.n} games, ${(r.ew * r.n).toFixed(1)} expected">${d >= 0 ? '+' : '−'}${Math.round(Math.abs(d) * 100)} ${pm(Math.round(ci * 100))}</td>`; };
const waeCell = r => { if (!r.n) return '<td class="num" data-v="-1e9">–</td>'; return `<td class="num ${cls(r.n, r.wae, 1)}" data-v="${r.wae.toFixed(3)}" title="${r.w} wins vs ${(r.ew * r.n).toFixed(1)} expected">${sgn(r.wae)} ${pm((1.96 * r.sd).toFixed(1))}</td>`; };
const numCell = (v, txt, extra = '') => `<td class="num ${extra}" data-v="${v == null || isNaN(v) ? -1e9 : v}">${txt ?? (v == null ? '–' : v)}</td>`;
const rateCell = (v, d = 2) => numCell(v, v == null ? '–' : v.toFixed(d));
function sortTable(rows, cols, cap = '') {
  return `<div class="tablewrap">${cap}<table class="sortable"><thead><tr>${cols.map(([l, t, num]) => `<th class="${num ? 'num' : ''}" data-help="${esc(l)}" data-tip="${esc(t || '')}">${l}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function bindSortable(root = document) {
  root.querySelectorAll('table.sortable').forEach(tb => {
    tb.querySelectorAll('thead th').forEach((th, i) => {
      th.onclick = () => {
        const dir = th.classList.contains('desc') ? 'asc' : 'desc';
        tb.querySelectorAll('thead th').forEach(h => h.classList.remove('asc', 'desc'));
        th.classList.add(dir);
        const body = tb.tBodies[0], rows = [...body.rows];
        const val = r => { const c = r.cells[i]; if (!c) return ''; if (c.dataset.v != null) { const n = parseFloat(c.dataset.v); return isNaN(n) ? c.dataset.v.toLowerCase() : n; } const t = c.textContent.trim(); const n = parseFloat(t.replace('−', '-')); return /^[−+-]?\d/.test(t) && !isNaN(n) ? n : t.toLowerCase(); };
        rows.sort((a, b) => { const x = val(a), y = val(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); return dir === 'asc' ? r : -r; });
        rows.forEach(r => body.appendChild(r));
      };
    });
  });
}
function whoSelect(id, val) { return `<select id="${id}">${[['both', 'Both players'], ...PEOPLE.map(p => [p, p])].map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`; }
function viewTabs(key, views, cur) { return `<div class="tabs small" data-view="${key}">${views.map(([v, l]) => `<a href="javascript:void 0" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</a>`).join('')}</div>`; }
function bindViewTabs(rerender) { document.querySelectorAll('.tabs[data-view]').forEach(t => t.querySelectorAll('a').forEach(a => a.onclick = () => { store.set('tk-view-' + t.dataset.view, a.dataset.v); rerender(); })); }

/* ---- logistic regression (ridge), Newton steps ---- */
function solve(A, b) { // Gaussian elimination with partial pivoting; returns x and A^-1 diagonal
  const n = b.length, M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => i === j ? 1 : 0), b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c] || 1e-12;
    for (let k = c; k <= 2 * n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) { const f = M[r][c]; for (let k = c; k <= 2 * n; k++) M[r][k] -= f * M[c][k]; }
  }
  return { x: M.map(r => r[2 * n]), inv: M.map((r, i) => r[n + i]) };
}
function ridgeLogit(X, y, lam, iters = 12) {
  const n = X.length, k = lam.length; let b = new Array(k).fill(0), inv = new Array(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: k }, () => new Array(k).fill(0)), gr = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i]; let z = 0; for (const [j, v] of xi) z += b[j] * v;
      const p = 1 / (1 + Math.exp(-z)), w = p * (1 - p), e = y[i] - p;
      for (const [j, v] of xi) { gr[j] += e * v; for (const [m, u] of xi) H[j][m] += w * v * u; }
    }
    for (let j = 0; j < k; j++) { gr[j] -= lam[j] * b[j]; H[j][j] += lam[j]; }
    const s = solve(H, gr); b = b.map((v, j) => v + s.x[j]); inv = s.inv;
    if (Math.max(...s.x.map(Math.abs)) < 1e-6) break;
  }
  return { b, se: inv.map(v => Math.sqrt(Math.max(v, 0))) };
}
const _adjCache = {};
/* Adjusted card value: win ~ player + own deck + opponent deck + went first + game length + every card/legend played.
   Card coefficients are shrunk hard toward 0 (ridge), so a card needs consistent evidence to move. Reported as
   points of win % at a 50/50 game (coefficient × 25). */
function adjustedValues(gs, wh) {
  const key = wh + '|' + gs.map(g => g.n).join(','); if (_adjCache[key]) return _adjCache[key];
  const pg = playerGames(gs.filter(g => g.summons && g.decks), wh);
  const cards = [...new Set(allCards().map(c => c.name))];
  const idx = {}; let k = 0; const lam = [];
  const add = (nm, l) => { idx[nm] = k++; lam.push(l); };
  add('_b', 0.01); add('_alex', 1); add('_first', 1); add('_len', 1);
  DECKS.forEach(d => { add('d:' + d, 2); add('o:' + d, 2); });
  cards.forEach(c => add('c:' + c, 6));
  const lens = pg.map(x => x.g.turns || 0), ml = avg(lens) || 1, sl = Math.sqrt(avg(lens.map(v => (v - ml) ** 2))) || 1;
  const X = [], y = [];
  for (const x of pg) {
    const row = [[0, 1]];
    if (x.p === 'Alex') row.push([1, 1]);
    if (x.g.first === x.p) row.push([2, 1]);
    if (x.g.turns) row.push([3, (x.g.turns - ml) / sl]);
    if (x.deck && idx['d:' + x.deck] != null) row.push([idx['d:' + x.deck], 1]);
    if (x.opp && idx['o:' + x.opp] != null) row.push([idx['o:' + x.opp], 1]);
    for (const c of new Set(x.g.summons[x.p] || [])) if (idx['c:' + c] != null) row.push([idx['c:' + c], 1]);
    X.push(row); y.push(x.win);
  }
  const res = X.length > 20 ? ridgeLogit(X, y, lam) : null;
  const out = {};
  if (res) for (const c of cards) { const j = idx['c:' + c]; out[c] = { v: res.b[j] * 25, ci: 1.96 * res.se[j] * 25 }; }
  if (res) { const f = j => ({ v: res.b[j] * 25, ci: 1.96 * res.se[j] * 25 }); Object.defineProperty(out, '_controls', { value: { first: f(2), alex: f(1), len: f(3), deck: Object.fromEntries(DECKS.map(d => [d, f(idx['d:' + d])])), opp: Object.fromEntries(DECKS.map(d => [d, f(idx['o:' + d])])) }, enumerable: false }); }
  return (_adjCache[key] = out);
}
const adjCell = a => a ? `<td class="num ${a.v - a.ci > 0 ? 'up' : a.v + a.ci < 0 ? 'down' : ''}" data-v="${a.v.toFixed(3)}">${sgn(a.v)} ${pm(a.ci.toFixed(0))}</td>` : '<td class="num" data-v="-1e9">–</td>';

/* ---- win probability model (for WPA) ----
   State after each turn: point lead from tasks and how far into the game we are. P(win) = σ(a·lead + b·lead·t/10). */
const _wpCache = {};
function wpModel(gs) {
  const key = gs.map(g => g.n).join(','); if (_wpCache[key]) return _wpCache[key];
  const tv = taskPts(), X = [], y = [];
  for (const g of gs) {
    if (!g.turn_seq || !g.tasks || !PEOPLE.includes(g.winner)) continue;
    for (const st of turnStates(g, tv)) for (const p of PEOPLE) { const lead = p === 'Alex' ? st.lead : -st.lead; X.push([[0, lead], [1, lead * st.t / 10]]); y.push(g.winner === p ? 1 : 0); }
  }
  const res = X.length ? ridgeLogit(X, y, [0.1, 0.1]) : { b: [0.5, 0] };
  const f = (lead, t) => 1 / (1 + Math.exp(-(res.b[0] * lead + res.b[1] * lead * t / 10)));
  return (_wpCache[key] = f);
}
// Walk a game turn by turn: who played, what they summoned and claimed, Alex's lead before/after.
function turnStates(g, tv) {
  // Score after each turn = task points (never lost) + 1 per legendary piece on the board − 2 for an Etherweave pending being.
  const cnt = { Alex: 0, Furf: 0 }, task = { Alex: 0, Furf: 0 }, out = [];
  const seq = g.turn_seq || '', L = g.leg_seq || [];
  const legs = t => L[t] ? { Alex: L[t][0], Furf: L[t][1] } : { Alex: 0, Furf: 0 };
  let prevLead = 0;
  for (let t = 0; t < seq.length; t++) {
    const p = seq[t].toUpperCase() === 'A' ? 'Alex' : 'Furf', extra = seq[t] !== seq[t].toUpperCase(); cnt[p]++;
    const summons = (g.summons[p] || []).filter((_, i) => (g.summon_turn[p] || [])[i] === cnt[p]);
    const tasks = (g.tasks[p] || []).filter((_, i) => (g.task_turn[p] || [])[i] === cnt[p]);
    for (const k of tasks) task[p] += tv[k] || 0;
    const lg = legs(t), ex = g.score_seq && g.score_seq[t];
    const score = ex ? { Alex: ex[0], Furf: ex[1] } : { Alex: task.Alex + lg.Alex, Furf: task.Furf + lg.Furf }; // exact BGA score when the import saved it
    out.push({ t: t + 1, p, extra, summons, tasks, leadBefore: prevLead, lead: score.Alex - score.Furf, score, task: { ...task }, legs: lg, afterTrigger: g.trigger_turn != null && t >= g.trigger_turn });
    prevLead = score.Alex - score.Furf;
  }
  return out;
}
/* Per-card and per-task turn credit: task assists and win probability added. */
function turnCredit(gs, wh) {
  const tv = taskPts(), wp = wpModel(gs), card = {}, task = {};
  const te = { granted: 0, summons: 0, tasks: 0, pts: 0, wpaOwn: 0, wpaExtra: 0, closer: 0, closerWins: 0, games: 0 }; let lastTE = null;
  const C = n => card[n] = card[n] || { s: 0, taskTurns: 0, taskPts: 0, wpa: 0, wpa2: 0, oppPts: 0, oppSum: 0, oppN: 0, ownPts: 0, ownN: 0 };
  const base = { wpa2: 0, s: 0, oppPts: 0, oppSum: 0, oppN: 0, ownPts: 0, ownN: 0 };
  const T = n => task[n] = task[n] || { n: 0, wpa: 0 };
  for (const g of gs) {
    if (!g.turn_seq || !g.tasks || !PEOPLE.includes(g.winner)) continue;
    const sts = turnStates(g, tv);
    sts.forEach((st, i) => {
      if (PEOPLE.includes(wh) && st.p !== wh) return;
      const sign = st.p === 'Alex' ? 1 : -1;
      // two-turn view: from before this turn to the end of the player's next regular turn (so the opponent's reply counts)
      if (st.summons.length) {
        const opp = sts.slice(i + 1).find(q => q.p !== st.p), own = sts.slice(i + 1).find(q => q.p === st.p && !q.extra);
        const endS = own || sts[sts.length - 1];
        const d2 = wp(sign * endS.lead, endS.t) - wp(sign * st.leadBefore, st.t - 1), k = st.summons.length;
        const oppGain = opp ? opp.score[opp.p] - (sts[opp.t - 2] ? sts[opp.t - 2].score[opp.p] : 0) : null;
        const ownGain = own ? own.score[own.p] - sts[own.t - 2].score[own.p] : null;
        for (const c of st.summons) {
          const r = C(c); r.wpa2 += d2 / k;
          if (oppGain != null) { r.oppPts += oppGain; r.oppSum += opp.summons.length; r.oppN++; }
          if (ownGain != null) { r.ownPts += ownGain; r.ownN++; }
        }
        base.wpa2 += d2; base.s += k;
        if (oppGain != null) { base.oppPts += oppGain * k; base.oppSum += opp.summons.length * k; base.oppN += k; }
        if (ownGain != null) { base.ownPts += ownGain * k; base.ownN += k; }
      }
      const d = wp(sign * st.lead, st.t) - wp(sign * st.leadBefore, st.t - 1);
      const got = sum(st.tasks.map(k => tv[k] || 0));
      if (st.extra) { // the Time Elemental's extra turn: all of it is credited to the Time Elemental
        te.granted++; te.summons += st.summons.length; te.tasks += st.tasks.length; te.pts += got; te.wpaExtra += d;
        const r = C('Time Elemental+'); r.taskPts += got; r.wpa += d; if (st.tasks.length && lastTE && !lastTE.task) { r.taskTurns++; lastTE.task = true; }
      }
      if (st.summons.includes('Time Elemental')) {
        te.wpaOwn += d / st.summons.length; if (st.afterTrigger) { te.closer++; if (g.winner === st.p) te.closerWins++; }
        const r = C('Time Elemental+'); r.s++; r.wpa += d / st.summons.length; if (st.tasks.length) { r.taskTurns++; r.taskPts += got / st.summons.length; } lastTE = { task: st.tasks.length > 0 };
      }
      for (const c of st.summons) { const r = C(c); r.s++; if (st.tasks.length) { r.taskTurns++; r.taskPts += got / st.summons.length; } r.wpa += d / st.summons.length; }
      for (const k of st.tasks) { const r = T(k); r.n++; r.wpa += got ? d * (tv[k] || 0) / got : 0; }
    });
  }
  // Points are only scored on your own turn, so the raw average is positive; centre card WPA on the average summon.
  const real = Object.entries(card).filter(([k]) => k !== 'Time Elemental+').map(([, r]) => r), mean = sum(real.map(r => r.wpa)) / Math.max(1, sum(real.map(r => r.s)));
  for (const r of Object.values(card)) r.wpa -= mean * r.s;
  // next-turn figures relative to the average summon
  const m2 = base.wpa2 / Math.max(1, base.s), mOpp = base.oppPts / Math.max(1, base.oppN), mOppS = base.oppSum / Math.max(1, base.oppN), mOwn = base.ownPts / Math.max(1, base.ownN);
  for (const [k, r] of Object.entries(card)) { if (k === 'Time Elemental+') continue; r.wpa2 -= m2 * r.s; r.oppD = r.oppN ? r.oppPts / r.oppN - mOpp : null; r.oppSD = r.oppN ? r.oppSum / r.oppN - mOppS : null; r.ownD = r.ownN ? r.ownPts / r.ownN - mOwn : null; }
  return { card, task, te, mean, base: { oppPts: mOpp, oppSum: mOppS, ownPts: mOwn } };
}
function fxTotals(gs, wh) {
  const out = {};
  const addTo = (c, v) => { const a = out[c] = out[c] || new Array(9).fill(0); v.forEach((x, i) => a[i] += x); };
  for (const g of gs) { if (!g.fx) continue; for (const p of PEOPLE) { if (PEOPLE.includes(wh) && p !== wh) continue; for (const [c, v] of Object.entries(g.fx[p] || {})) { addTo(c, v); if (c === 'Time Elemental' || c === '_extra') addTo('Time Elemental+', v); } } }
  return out;
}
const WAE_NOTE = `<b>Exp %</b>: how often that player usually wins with that deck (from their other games). <b>Lift</b>: actual win % minus Exp %, in points, with a 95% range. <b>+/− wins</b>: wins above expectation. <b>Early</b>: the card was one of the player's first 3 summons. <b>Adj. value</b>: estimated effect of playing the card on win chance, from a model that also accounts for player, both decks, going first, game length and every other card played; ranges that don't cross 0 are coloured. Greyed values come from fewer than 5 games.`;
const FX_NOTE = `Per summon. Effects are credited to the card whose summon (or warp / frozen effect) they followed in the same turn; destroyed pieces can be either colour, and placing common pieces isn't counted because it can't be told apart from the normal place action. <b>Kill value</b> counts common 1, heroic 2, legendary 3. <b>Task turn %</b>: summons made on a turn when that player claimed a task; <b>Task pts</b>: task points from those turns, split between the cards summoned that turn. <b>WPA</b>: win probability added: the change in that player's chance of winning over the turn (from the task-point lead and how late it is), split between the cards summoned that turn, in points of %, relative to the average summon (0 = average). <b>Time Elemental+</b> (legends) counts everything done in the extra turn it grants (pieces destroyed, upgrades, tasks, win probability) as if the Time Elemental had done it itself.`;

function earlyOf(x) { const L = legendSet(); return new Set((x.g.summons[x.p] || []).slice(0, 3)); }
/* "Without it": how the player did in games with the same deck where the card was NOT summoned,
   comparing only games of similar length (how many of their deck's other cards they got out) and measured
   against each game's expected win %, so deck strength, player and game length are all held level. */
function withoutIt(name, pool) {
  const L = legendSet(), strata = {};
  for (const x of pool) {
    const own = new Set((x.g.summons[x.p] || []).filter(c => !L.has(c) && c !== name)).size;
    const k = own <= 9 ? 'a' : own <= 11 ? 'b' : 'c', has = (x.g.summons[x.p] || []).includes(name);
    const s = strata[k] = strata[k] || [[], []]; s[has ? 1 : 0].push(x.win - x.exp);
  }
  let num = 0, den = 0, v = 0, nNot = 0;
  for (const [a, h] of Object.values(strata)) {
    nNot += a.length; if (!a.length || !h.length) continue;
    const w = a.length * h.length / (a.length + h.length), d = avg(a) - avg(h); // negative = worse without it
    num += w * d; den += w; v += w * w * (.25 / a.length + .25 / h.length);
  }
  return den ? { d: num / den, ci: 1.96 * Math.sqrt(v) / den, nNot } : { d: null, ci: null, nNot };
}
const withoutCell = w => w.d == null ? `<td class="num" data-v="-1e9" title="${w.nNot} games without it">–</td>` : `<td class="num ${w.nNot < 5 ? 'muted' : w.d - w.ci > 0 ? 'up' : w.d + w.ci < 0 ? 'down' : ''}" data-v="${w.d.toFixed(4)}" title="based on ${w.nNot} games with this deck where it wasn't summoned">${sgn(100 * w.d, 0)} ${pm(Math.round(100 * w.ci))}<span class="pm"> · ${w.nNot}g</span></td>`;
function cardResultRows(names, pg, adj, opts) {
  return names.map(({ name, deck, level }) => {
    const pool = deck ? pg.filter(x => x.deck === deck) : pg;
    const has = pool.filter(x => (x.g.summons[x.p] || []).includes(name));
    const early = pool.filter(x => earlyOf(x).has(name));
    const r = cardRow(has), e = cardRow(early);
    const by = PEOPLE.map(p => has.filter(x => x.p === p).length);
    return `<tr><td>${esc(name)}</td>${deck ? `<td data-v="${deck}">${deckTag(deck)}</td><td data-v="${level}">${LEVEL[level] || ''}</td>` : ''}
      ${numCell(r.n)}${opts.byPlayer ? by.map(v => numCell(v)).join('') : ''}${numCell(pool.length ? has.length / pool.length : null, pool.length ? pp(has.length / pool.length) : '–')}
      ${numCell(r.wr, pp(r.wr), r.n < 5 ? 'muted' : '')}${numCell(r.ew, pp(r.ew))}${liftCell(r)}${waeCell(r)}
      ${opts.noEarly ? '' : numCell(e.n) + liftCell(e)}${deck ? withoutCell(withoutIt(name, pool)) : ''}${adjCell(adj[name])}</tr>`;
  });
}
function cardEffectRows(names, fx, tc, opts) {
  return names.map(({ name, deck, level }) => {
    const c = tc.card[name] || { s: 0, taskTurns: 0, taskPts: 0, wpa: 0 }, n = c.s, f = fx[name] || new Array(9).fill(0);
    const per = v => n ? v / n : null;
    const kills = f[0] + f[1] + f[2], kv = f[0] + 2 * f[1] + 3 * f[2];
    return `<tr><td>${esc(name)}</td>${deck ? `<td data-v="${deck}">${deckTag(deck)}</td><td data-v="${level}">${LEVEL[level] || ''}</td>` : ''}${numCell(n)}
      <td class="num" data-v="${per(kills) ?? -1e9}" title="common ${f[0]}, heroic ${f[1]}, legendary ${f[2]}">${per(kills) == null ? '–' : per(kills).toFixed(2)}</td>${rateCell(per(kv))}${rateCell(per(f[8]))}
      ${rateCell(per(f[3]))}${rateCell(per(f[6]))}${rateCell(per(f[4]))}${rateCell(per(f[5]))}${rateCell(per(f[7]))}
      ${numCell(per(c.taskTurns), n ? pp(c.taskTurns / n) : '–')}${rateCell(per(c.taskPts))}
      ${numCell(per(c.wpa), n ? sgn(100 * c.wpa / n) : '–', n >= 5 ? (c.wpa / n >= .02 ? 'up' : c.wpa / n <= -.02 ? 'down' : '') : 'muted')}
      ${c.wpa2 == null || !n ? numCell(null) : numCell(c.wpa2 / n, sgn(100 * c.wpa2 / n), n >= 5 ? (c.wpa2 / n >= .03 ? 'up' : c.wpa2 / n <= -.03 ? 'down' : '') : 'muted')}
      ${c.oppD == null ? numCell(null) : numCell(c.oppD, sgn(c.oppD, 2), c.oppN >= 5 ? (c.oppD <= -.25 ? 'up' : c.oppD >= .25 ? 'down' : '') : 'muted')}
      ${c.ownD == null ? numCell(null) : numCell(c.ownD, sgn(c.ownD, 2), c.ownN >= 5 ? (c.ownD >= .25 ? 'up' : c.ownD <= -.25 ? 'down' : '') : 'muted')}</tr>`;
  });
}
const RESULT_COLS = (deckCols, byPlayer, noEarly) => [['Card'], ...(deckCols ? [['Deck'], ['Rank']] : []), ['Games', 'games it was summoned in', 1], ...(byPlayer ? PEOPLE.map(p => [p, `games ${p} summoned it in`, 1]) : []), ['Play rate', deckCols ? 'games summoned / games with this deck' : 'games summoned / all player-games', 1], ['Win %', 'win % in games where it was summoned', 1], ['Exp %', 'expected win %', 1], ['Lift', 'win % minus expected, points, ±95%', 1], ['+/− wins', 'wins above expectation', 1], ...(noEarly ? [] : [['Early', 'games where it was one of the first 3 summons', 1], ['Early lift', 'lift in those games', 1]]), ...(deckCols ? [['Without it', 'change in win % in similar-length games with the same deck when the card was not summoned (negative = worse without it); game count = games without it', 1]] : []), ['Adj. value', 'model-estimated effect on win %, points, ±95%', 1]];
const EFFECT_COLS = deckCols => [['Card'], ...(deckCols ? [['Deck'], ['Rank']] : []), ['Summons', '', 1], ['Destroyed', 'pieces destroyed per summon (hover for breakdown)', 1], ['Kill value', 'common 1, heroic 2, legendary 3, per summon', 1], ['Placed', 'common pieces placed by the effect, per summon', 1], ['Upgrades', 'per summon', 1], ['Moves', 'per summon', 1], ['Converts', 'per summon', 1], ['Downgrades', 'per summon', 1], ['+Actions', 'actions gained per summon', 1], ['Task turn %', 'summons on a turn the player claimed a task', 1], ['Task pts', 'task points per summon', 1], ['WPA', 'win probability added per summon, points', 1], ['WPA 2 turns', 'win probability added from before this turn to the end of your next turn, per summon', 1], ['Opp. next', "opponent's points on their next turn, vs average (negative = held them back)", 1], ['Own next', 'your points on your next turn, vs average', 1]];

/* ---------- draws and hands (games imported with BGA's full data) ---------- */
// difference in (win − expected) between player-games where pred is true and false, comparing games of similar length
function stratDiff(pool, pred) {
  const lens = pool.map(x => x.g.turns || 0).sort((a, b) => a - b), q1 = lens[Math.floor(lens.length / 3)] || 0, q2 = lens[Math.floor(2 * lens.length / 3)] || 0;
  const strata = {};
  for (const x of pool) { const t = x.g.turns || 0, k = t <= q1 ? 'a' : t <= q2 ? 'b' : 'c', v = pred(x); if (v == null) continue; (strata[k] = strata[k] || [[], []])[v ? 1 : 0].push(x.win - x.exp); }
  let num = 0, den = 0, vv = 0, nF = 0, nT = 0;
  for (const [f, t] of Object.values(strata)) { nF += f.length; nT += t.length; if (!f.length || !t.length) continue; const w = f.length * t.length / (f.length + t.length); num += w * (avg(t) - avg(f)); den += w; vv += w * w * (.25 / f.length + .25 / t.length); }
  return den ? { d: num / den, ci: 1.96 * Math.sqrt(vv) / den, nF, nT } : { d: null, ci: null, nF, nT };
}
const diffCell = (w, nKey = 'nF', unit = 'g', invert = false) => { if (w.d == null) return '<td class="num" data-v="-1e9">–</td>'; const d = invert ? -w.d : w.d, n = w[nKey]; return `<td class="num ${n < 5 ? 'muted' : d - w.ci > 0 ? 'up' : d + w.ci < 0 ? 'down' : ''}" data-v="${d.toFixed(4)}" title="based on ${w.nT} and ${w.nF} games">${sgn(100 * d, 0)} ${pm(Math.round(100 * w.ci))}<span class="pm"> · ${n}${unit}</span></td>`; };
function handRows(names, pg, opts = {}) {
  const withHand = pg.filter(x => x.g.hand && x.g.hand[x.p]);
  return names.map(({ name, deck, level }) => {
    const pool = deck ? withHand.filter(x => x.deck === deck) : withHand;
    const inst = x => x.g.hand[x.p].filter(h => h[0] === name);
    const drawn = pool.filter(x => inst(x).length), opening = pool.filter(x => inst(x).some(h => h[1] === 0));
    const played = drawn.filter(x => inst(x).some(h => h[3] === 'p')), stuck = drawn.filter(x => !inst(x).some(h => h[3] === 'p'));
    const wait = drawn.flatMap(x => inst(x).filter(h => h[3] === 'p').map(h => Math.max(0, h[2] - (h[1] + 1))));
    const thrown = sum(drawn.map(x => inst(x).filter(h => h[3] === 'x').length)), returned = sum(drawn.map(x => inst(x).filter(h => h[3] === 'r').length)), draws = sum(drawn.map(x => inst(x).length));
    const notDrawn = stratDiff(pool, x => inst(x).length > 0), open = stratDiff(pool, x => inst(x).some(h => h[1] === 0)), stuckD = stratDiff(drawn, x => inst(x).some(h => h[3] === 'p'));
    return `<tr><td>${esc(name)}</td>${deck ? `<td data-v="${deck}">${deckTag(deck)}</td><td data-v="${level}">${LEVEL[level] || ''}</td>` : ''}
      ${numCell(pool.length ? drawn.length / pool.length : null, pool.length ? pp(drawn.length / pool.length) : '–')}${diffCell(notDrawn, 'nF', 'g', true)}
      ${numCell(opening.length)}${diffCell(open, 'nT')}
      ${numCell(drawn.length ? stuck.length / drawn.length : null, drawn.length ? pp(stuck.length / drawn.length) : '–', drawn.length < 5 ? 'muted' : '')}${diffCell(stuckD, 'nF', 'g', true)}
      ${rateCell(avg(wait), 1)}${numCell(draws ? (thrown + returned) / draws : null, draws ? pp((thrown + returned) / draws) : '–')}</tr>`;
  });
}
const HAND_COLS = deckCols => [['Card'], ...(deckCols ? [['Deck'], ['Rank']] : []), ['Drawn', 'share of games in which the player drew it', 1], ['Not drawn', 'win chance in games where it was never drawn, against games where it was (similar length games); negative = worse without it; game count = games not drawn', 1], ['Opening hand', 'games where it was in the starting hand', 1], ['Opening lift', 'win chance when it was in the starting hand, against when it wasn\'t; game count = opening-hand games', 1], ['Stuck', 'share of the games it was drawn in where it was never played', 1], ['Stuck lift', 'win chance when it was drawn but never played, against drawn and played; negative = getting stuck with it hurts; game count = stuck games', 1], ['Turns in hand', 'average own turns between drawing it and playing it', 1], ['Exchanged', 'share of draws that were thrown away or sent back to the deck in an exchange', 1]];
const HAND_NOTE = n => `From the ${n} games imported with BGA's full data, which record every card each player drew. <b>Not drawn</b> is the cleanest luck test: whether you draw a card is random, so this says what it's worth to have it at all. <b>Stuck</b> separates the other case, drawing it but never getting it out. <b>Opening lift</b> is the win chance when it was in your starting hand. Game counts are shown after each ±.`;

function flareIdTable(gs, wh) {
  const pg = playerGames(gs.filter(g => g.flare_ids), wh); if (!pg.length) return '';
  const F = S.cards.flares || [];
  const rows = F.map((f, i) => {
    const used = pg.filter(x => (x.g.flare_ids[x.p] || []).includes(i)), r = cardRow(used), n = sum(used.map(x => x.g.flare_ids[x.p].filter(v => v === i).length));
    const by = PEOPLE.map(p => sum(used.filter(x => x.p === p).map(x => x.g.flare_ids[p].filter(v => v === i).length)));
    // which half was played each time (flare_parts lines up with flare_ids)
    const half = { u: 0, l: 0, b: 0 }; for (const x of used) { const ids = x.g.flare_ids[x.p], pt = (x.g.flare_parts && x.g.flare_parts[x.p]) || []; ids.forEach((v, k) => { if (v === i && half[pt[k]] != null) half[pt[k]]++; }); }
    return `<tr><td data-v="${i}" style="white-space:nowrap">Flare #${i + 1}</td><td class="small" data-nocard>${f.heroic}: ${esc(f.heroic_effect)}</td><td class="small" data-nocard>${f.total}: ${esc(f.total_effect)}</td>${numCell(n)}${numCell(half.u)}${numCell(half.l)}${numCell(half.b)}${wh === 'both' ? by.map(v => numCell(v)).join('') : ''}${numCell(r.wr, pp(r.wr), r.n < 5 ? 'muted' : '')}${numCell(r.ew, pp(r.ew))}${liftCell(r)}</tr>`;
  });
  return `<h4 style="margin:18px 0 4px">Each flare</h4><p class="small muted">From the ${pg.length / (wh === 'both' ? 2 : 1)} games with BGA's full data. The number before each effect is how far ahead the opponent must be to use that half (upgraded pieces for the upper half, all pieces for the lower half). Hover a flare to see the card.</p>` +
    sortTable(rows, [['Flare'], ['Upper half'], ['Lower half'], ['Used', 'times played', 1], ['Upper', 'played for the upper half only', 1], ['Lower', 'played for the lower half only', 1], ['Both', 'played for both halves', 1], ...(wh === 'both' ? [['Alex', 'times Alex played it', 1], ['Furf', 'times Furf played it', 1]] : []), ['Win %', 'win % in games where it was played', 1], ['Exp %', '', 1], ['Lift', '', 1]]);
}

function creatureTable(gs, wh) {
  const view = store.get('tk-view-cre', 'results');
  const fDeck = store.get('tk-cdeck', ''), fRank = store.get('tk-crank', '');
  const names = []; for (const d of S.cards.decks) for (const c of d.cards) if ((!fDeck || d.name === fDeck) && (!fRank || String(c.level) === fRank)) names.push({ name: c.name, deck: d.name, level: c.level });
  const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  const filters = `<div class="controls" style="margin:8px 0">${viewTabs('cre', [['results', 'Win impact'], ['effects', 'What it does'], ['hand', 'Draws & hand']], view).replace('class="tabs small"', 'class="tabs small" style="margin:0;flex:1"')}
    <select id="crd">${opt('', 'All decks', fDeck)}${DECKS.map(d => opt(d, d, fDeck)).join('')}</select>
    <select id="crk">${opt('', 'All ranks', fRank)}${opt('1', 'Common', fRank)}${opt('2', 'Heroic', fRank)}</select>
    <span class="small muted">${names.length} cards</span></div>`;
  const tabs = filters;
  if (view === 'effects') return tabs + `<p class="small muted">${FX_NOTE}</p>` + sortTable(cardEffectRows(names, fxTotals(gs, wh), turnCredit(gs, wh)), EFFECT_COLS(true));
  if (view === 'hand') { const pgH = playerGames(gs.filter(g => g.hand), wh); return tabs + `<p class="small muted">${HAND_NOTE(gs.filter(g => g.hand).length)}</p>` + sortTable(handRows(names, pgH), HAND_COLS(true)); }
  const pg = playerGames(gs.filter(g => g.summons), wh);
  return tabs + `<p class="small muted">Deck creatures only (legends are below). "Play rate" = share of that deck's games in which the card was summoned. Most of a deck gets played whether you win or lose, so look at Early lift and Adj. value rather than raw win %. ${WAE_NOTE}</p>` +
    sortTable(cardResultRows(names, pg, adjustedValues(gs, wh), {}), RESULT_COLS(true, false));
}
function legendSection(gs, wh) {
  const view = store.get('tk-view-leg', 'results');
  const all = gs.filter(g => g.summons), L = legendSet();
  const pg = playerGames(all, wh);
  const names = S.cards.legends.map(c => ({ name: c.name }));
  const lc = (g, p) => (g.summons[p] || []).filter(n => L.has(n)).length;
  const ppl = PEOPLE.filter(p => wh === 'both' || wh === p);
  const kp = ppl.map(p => { const gg = all.filter(g => PEOPLE.includes(g.winner)); return `<div class="kpi"><div class="v p-${p}">${(sum(gg.map(g => lc(g, p))) / Math.max(1, gg.length)).toFixed(2)}</div><div class="l">legends per game, ${p}</div></div>`; }).join('');
  const more = all.filter(g => PEOPLE.includes(g.winner) && lc(g, 'Alex') !== lc(g, 'Furf') && (wh === 'both' || lc(g, wh) > lc(g, other(wh))));
  const moreW = more.filter(g => lc(g, g.winner) > lc(g, other(g.winner))).length;
  const fl = all.filter(g => g.first_legend && PEOPLE.includes(g.winner) && (wh === 'both' || g.first_legend === wh)); const flW = fl.filter(g => g.first_legend === g.winner).length;
  const none = cardRow(pg.filter(x => !(x.g.summons[x.p] || []).some(n => L.has(n))));
  const lead = wh === 'both' ? 'whoever summoned' : wh + ' when they summoned';
  const head = `<div class="grid g4">${kp}
    <div class="kpi"><div class="v">${pct(moreW, more.length)}</div><div class="l">won by ${lead} more legends (${moreW}/${more.length})</div></div>
    <div class="kpi"><div class="v">${pct(flW, fl.length)}</div><div class="l">won by ${lead} the first legend (${flW}/${fl.length})</div></div>
    <div class="kpi"><div class="v">${pp(none.wr)}</div><div class="l">win % with no legend (expected ${pp(none.ew)}, ${none.n} games)</div></div></div>`;
  const tabs = viewTabs('leg', [['results', 'Win impact'], ['effects', 'What it does'], ['hand', 'Draws & hand']], view);
  const tc0 = turnCredit(all, wh), T = tc0.te;
  const teP = pg.filter(x => (x.g.summons[x.p] || []).includes('Time Elemental')), teR = cardRow(teP);
  const teBox = T.granted ? `<div class="panel tebox"><h4 style="margin:0 0 8px">${cardSpan('Time Elemental')}: the extra turn</h4><div class="grid g4">
    <div class="kpi"><div class="v">${T.granted}</div><div class="l">extra turns taken${wh === 'both' ? '' : ' by ' + wh}</div></div>
    <div class="kpi"><div class="v">${(T.summons / T.granted).toFixed(2)}</div><div class="l">summons in the extra turn (average)</div></div>
    <div class="kpi"><div class="v">${(T.pts / T.granted).toFixed(2)}</div><div class="l">task points scored in the extra turn (average; a task claimed in ${pct(T.tasks, T.granted)} of extra turns)</div></div>
    <div class="kpi"><div class="v">${sgn(100 * (T.wpaOwn + T.wpaExtra) / T.granted)}</div><div class="l">win % added per Time Elemental (its own turn ${sgn(100 * T.wpaOwn / T.granted)} + extra turn ${sgn(100 * T.wpaExtra / T.granted)}; typical summon ${sgn(100 * tc0.mean)})</div></div>
    <div class="kpi"><div class="v">${pp(teR.wr)}</div><div class="l">win % when summoning it (expected ${pp(teR.ew)}, ${teR.n} games)</div></div>
    <div class="kpi"><div class="v">${T.closer}</div><div class="l">summoned after the end was triggered, as a last-turn closer: won ${pct(T.closerWins, T.closer)}</div></div>
    </div><p class="small muted">The Time Elemental grants an immediate extra turn, even after the end of the game has been triggered. In the "What it does" table, <b>Time Elemental+</b> is the Time Elemental with everything from its extra turn counted as its own; the plain row is just its own turn.</p></div>` : '';
  const fxNames = names.flatMap(n => n.name === 'Time Elemental' ? [n, { name: 'Time Elemental+' }] : [n]);
  if (view === 'hand') { const pgH = playerGames(all.filter(g => g.hand), wh); return head + teBox + tabs + `<p class="small muted">${HAND_NOTE(all.filter(g => g.hand).length)} Legends come from a shared legend deck.</p>` + sortTable(handRows(names, pgH), HAND_COLS(false)); }
  if (view === 'effects') return head + teBox + tabs + `<p class="small muted">${FX_NOTE}</p>` + sortTable(cardEffectRows(fxNames, fxTotals(gs, wh), turnCredit(gs, wh)), EFFECT_COLS(false));
  return head + teBox + tabs + `<p class="small muted">${WAE_NOTE.replace(/<b>Early<\/b>[^.]*\. /, '')}</p>` + sortTable(cardResultRows(names, pg, adjustedValues(gs, wh), { byPlayer: wh === 'both', noEarly: true }), RESULT_COLS(false, wh === 'both', true));
}
function flareSection(gs, wh) {
  const all = gs.filter(g => g.flares);
  if (!all.length) return '<p class="muted small">No flare data for these games (flares come from BGA logs).</p>';
  const pg = playerGames(all, wh);
  const used = x => { const f = x.g.flares[x.p]; return f.upper + f.lower + f.both; };
  const rows = PEOPLE.filter(p => wh === 'both' || wh === p).map(p => {
    const mine = pg.filter(x => x.p === p); const f = { upper: 0, lower: 0, both: 0, discarded: 0 }; mine.forEach(x => { for (const k in f) f[k] += x.g.flares[p][k]; });
    const tot = f.upper + f.lower + f.both; const withF = mine.filter(x => used(x) > 0); const r = cardRow(withF);
    return `<tr><td data-v="${p}">${who(p)}</td>${numCell(tot)}${rateCell(tot / mine.length)}${numCell(f.upper)}${numCell(f.lower)}${numCell(f.both)}${numCell(f.discarded)}${numCell(withF.length / mine.length, pp(withF.length / mine.length))}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${liftCell(r)}${waeCell(r)}</tr>`;
  });
  const buckets = [[0, '0'], [1, '1'], [2, '2'], [3, '3–4'], [5, '5+']];
  const brow = buckets.map(([lo, lab], i) => { const hi = i + 1 < buckets.length ? buckets[i + 1][0] : 1e9; const r = cardRow(pg.filter(x => used(x) >= lo && used(x) < hi)); return `<tr><td data-v="${lo}">${lab}</td>${numCell(r.n)}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${liftCell(r)}${waeCell(r)}</tr>`; });
  return `<p class="small muted">Flares can only be played from behind, so compare win % with Exp %. Every game records which half of the flare was played; games with BGA's full data also record which flare it was (see Each flare below).</p>
    ${sortTable(rows, [['Player'], ['Flares used', 'flare invocations', 1], ['Per game', '', 1], ['Upper', 'upper (upgraded-pieces) half only', 1], ['Lower', 'lower (all-pieces) half only', 1], ['Both', 'both halves', 1], ['Discarded', '', 1], ['Games used', 'share of games with at least one flare', 1], ['Win %', 'win % in games where they used a flare', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]])}
    <p class="small muted" style="margin-top:12px">Win rate by how many flares the player used in the game:</p>
    <div style="max-width:680px">${sortTable(brow, [['Flares in game'], ['Games', '', 1], ['Win %', '', 1], ['Exp %', '', 1], ['Lift', '', 1], ['+/− wins', '', 1]])}</div>${flareIdTable(gs, wh)}`;
}
function taskSection(gs, wh) {
  const all = gs.filter(g => g.tasks && PEOPLE.includes(g.winner));
  if (!all.length) return '<p class="muted small">No task data for these games (tasks come from BGA logs).</p>';
  const pg = playerGames(all, wh), tc = turnCredit(all, wh), tv = taskPts();
  const seenGames = all.filter(g => g.tasks_seen);
  const rows = S.cards.tasks.map(t => {
    const has = [], by = { Alex: 0, Furf: 0 };
    for (const x of pg) { if (!(x.g.tasks[x.p] || []).includes(t.name)) continue; has.push(x); by[x.p]++; }
    const r = cardRow(has), w = tc.task[t.name];
    const shown = seenGames.filter(g => g.tasks_seen.includes(t.name)), taken = shown.filter(g => PEOPLE.some(p => (wh === 'both' || wh === p) && g.tasks[p].includes(t.name))).length;
    const both = by.Alex + by.Furf;
    return `<tr><td data-v="${esc(t.name)}">${esc(t.name)}${t.advanced ? ' <span class="tag">adv</span>' : ''}</td><td data-nocard>${esc(t.type)}</td>${numCell(t.value)}${numCell(r.n)}
      ${wh === 'both' ? numCell(by.Alex) + numCell(by.Furf) + numCell(both ? by.Alex / both : null, both ? `${Math.round(100 * by.Alex / both)}–${100 - Math.round(100 * by.Alex / both)}` : '–', both < 5 ? 'muted' : '') : ''}
      ${seenGames.length ? numCell(shown.length / seenGames.length, `${shown.length}<span class="pm">/${seenGames.length}</span>`) + numCell(shown.length ? taken / shown.length : null, shown.length ? `${taken}/${shown.length} <span class="pm">${pp(taken / shown.length)}</span>` : '–', shown.length < 5 ? 'muted' : '') : ''}
      ${numCell(r.wr, pp(r.wr), r.n < 5 ? 'muted' : '')}${numCell(r.ew, pp(r.ew))}${liftCell(r)}${w && w.n ? numCell(w.wpa / w.n, sgn(100 * w.wpa / w.n), w.n < 5 ? 'muted' : '') : numCell(null)}</tr>`;
  });
  const ppl = PEOPLE.filter(p => wh === 'both' || wh === p);
  const ptsOf = (g, p) => sum(g.tasks[p].map(t => tv[t] || 0));
  const kp = ppl.map(p => `<div class="kpi"><div class="v p-${p}">${(sum(all.map(g => g.tasks[p].length)) / all.length).toFixed(2)}</div><div class="l">tasks per game, ${p} (${(sum(all.map(g => ptsOf(g, p))) / all.length).toFixed(1)} pts)</div></div>`).join('');
  const more = all.filter(g => ptsOf(g, 'Alex') !== ptsOf(g, 'Furf') && (wh === 'both' || ptsOf(g, wh) > ptsOf(g, other(wh))));
  const moreW = more.filter(g => ptsOf(g, g.winner) > ptsOf(g, other(g.winner))).length;
  const fc = all.map(g => { let best = null; for (const p of PEOPLE) { const t = g.task_turn && g.task_turn[p] && g.task_turn[p][0]; if (t != null && (best === null || t < best[1] || (t === best[1] && p === g.first))) best = [p, t]; } return best && [best[0], g.winner]; }).filter(x => x && (wh === 'both' || x[0] === wh));
  const fcw = fc.filter(([p, w]) => p === w).length;
  const lead = wh === 'both' ? 'whoever' : wh + ' when they';
  // how many tasks got taken in a game (both players), and win rate by how many the player took
  const totBuckets = [[0, '0'], [1, '1–2'], [3, '3–4'], [5, '5–6'], [7, '7–8'], [9, '9+']];
  const tot = g => g.tasks.Alex.length + g.tasks.Furf.length;
  const dist = totBuckets.map(([lo, lab], i) => { const hi = i + 1 < totBuckets.length ? totBuckets[i + 1][0] : 1e9; const gg = all.filter(g => tot(g) >= lo && tot(g) < hi); const ends = gg.filter(g => g.ended_by === 'points').length; return `<tr><td data-v="${lo}">${lab}</td>${numCell(gg.length)}${numCell(all.length ? gg.length / all.length : 0, pct(gg.length, all.length))}${numCell(gg.length ? ends / gg.length : null, pct(ends, gg.length))}${numCell(avg(gg.map(g => g.turns || 0)), fmt1(avg(gg.map(g => g.turns || 0))))}</tr>`; });
  const mine = [[0, '0'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5+']].map(([k, lab], i, arr) => { const hi = i + 1 < arr.length ? arr[i + 1][0] : 1e9; const r = cardRow(pg.filter(x => x.g.tasks[x.p].length >= k && x.g.tasks[x.p].length < hi)); return `<tr><td data-v="${k}">${lab}</td>${numCell(r.n)}${numCell(r.wr, pp(r.wr))}${numCell(r.ew, pp(r.ew))}${liftCell(r)}</tr>`; });
  return `<div class="grid g4">${kp}
    <div class="kpi"><div class="v">${pct(moreW, more.length)}</div><div class="l">won by ${lead} claimed more task points (${moreW}/${more.length})</div></div>
    <div class="kpi"><div class="v">${pct(fcw, fc.length)}</div><div class="l">won by ${lead} claimed the first task (${fcw}/${fc.length})</div></div></div>
    <p class="small muted">Three tasks are on offer at a time, drawn at random, and both players race for the same ones, so how often a task gets claimed mostly reflects how often it happened to come up. Read the per-claim columns instead: <b>Split A–F</b> (how the claims of that task divide between Alex and Furf, in %), win % / Lift when claimed, and <b>WPA</b> (how much the claim raised the claimer's chance of winning: +10 = from, say, 50% to 60%). ${seenGames.length ? `<b>Came up</b> and <b>Taken when up</b> only cover the ${seenGames.length} games whose import recorded which tasks were on offer, a smaller sample than the Claimed column (all ${all.length} games).` : 'Which tasks were on offer isn\'t in the older logs.'}</p>` +
    sortTable(rows, [['Task'], ['Type'], ['Pts', 'points', 1], ['Claimed', 'times claimed', 1], ...(wh === 'both' ? [['Alex', '', 1], ['Furf', '', 1], ['Split A–F', 'share of the claims of this task taken by Alex – Furf, in %', 1]] : []), ...(seenGames.length ? [['Came up', `games it came up in, out of the ${seenGames.length} games where the tasks on offer are known`, 1], ['Taken when up', 'of those games, how many it was claimed in', 1]] : []), ['Win %', 'win % of the claimer', 1], ['Exp %', '', 1], ['Lift', '', 1], ['WPA', 'win probability added per claim', 1]]) +
    `<div class="grid g2" style="margin-top:14px"><div><p class="small muted">Tasks claimed in a game (both players together):</p>${sortTable(dist, [['Tasks in game'], ['Games', '', 1], ['Share', '', 1], ['Ended on points', 'the rest were concessions', 1], ['Avg turns', '', 1]])}</div>
    <div><p class="small muted">Win rate by how many tasks the player claimed:</p>${sortTable(mine, [['Tasks claimed'], ['Games', '', 1], ['Win %', '', 1], ['Exp %', '', 1], ['Lift', '', 1]])}</div></div>`;
}


/* ---------------- analysis page ---------------- */
const wilson = (w, n) => { if (!n) return [0, 0]; const z = 1.96, p = w / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [c - h, c + h]; };
function svgForest(items, { min = -40, max = 40, unit = '', leftLabel = '', rightLabel = '', step = 10, rowH = 24, axis = 'more (+) or fewer (−) wins in every 100 games' } = {}) {
  const W = 900, top = leftLabel || rightLabel ? 40 : 26, left = 200, right = 120, H = top + rowH * items.length + 30 + (axis ? 16 : 0), axisY = H - (axis ? 16 : 0);
  const X = v => left + (W - left - right) * (Math.max(min, Math.min(max, v)) - min) / (max - min);
  const ticks = []; for (let t = min; t <= max; t += step) ticks.push(t);
  return `<svg viewBox="0 0 ${W} ${H}" class="viz" role="img">
    ${leftLabel ? `<text x="${X(0) - 10}" y="16" text-anchor="end" font-size="12" font-weight="600" fill="#1f2328">← ${esc(leftLabel)}</text>` : ''}${rightLabel ? `<text x="${X(0) + 10}" y="16" font-size="12" font-weight="600" fill="#1f2328">${esc(rightLabel)} →</text>` : ''}
    ${ticks.map(t => `<line x1="${X(t)}" x2="${X(t)}" y1="${top - 6}" y2="${axisY - 26}" stroke="${t === 0 ? '#9a958b' : '#ece8df'}" stroke-width="1"/><text x="${X(t)}" y="${axisY - 10}" text-anchor="middle" font-size="11" fill="#6b6f76">${t > 0 ? '+' : ''}${t}${unit}</text>`).join('')}
    ${items.map((it, i) => { const y = top + i * rowH + rowH / 2, clear = it.v - it.ci > 0 || it.v + it.ci < 0;
      return `<g class="hov"><title>${esc(it.tip || `${it.name} (${it.deck}): ${sgn(it.v)} ±${it.ci.toFixed(0)} points${it.n ? `, ${it.n} games` : ''}`)}</title>
      <rect x="0" y="${y - rowH / 2}" width="${W}" height="${rowH}" fill="transparent"/>
      <text x="${left - 12}" y="${y + 4}" text-anchor="end" font-size="13" fill="#1f2328" ${clear ? 'font-weight="700"' : ''}>${esc(it.name)}</text>
      <line x1="${X(it.v - it.ci)}" x2="${X(it.v + it.ci)}" y1="${y}" y2="${y}" stroke="#b9b3a7" stroke-width="2" stroke-linecap="round"/>
      <circle cx="${X(it.v)}" cy="${y}" r="5.5" fill="var(--${it.deck},#888)" stroke="#fff" stroke-width="2"/>
      <text x="${W - right + 12}" y="${y + 4}" font-size="12" fill="#1f2328">${sgn(it.v)} <tspan fill="#6b6f76">±${it.ci.toFixed(0)}</tspan></text></g>`; }).join('')}
    ${axis ? `<text x="${X((min + max) / 2)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#6b6f76">${esc(axis)}</text>` : ''}
  </svg>`;
}
function svgBars(items, { max = 1, ref = .5, fmt = v => Math.round(v * 100) + '%', W = 900, axis = 'games won' } = {}) {
  // horizontal bars with a 95% whisker; items: {label, v, lo, hi, color, tip}
  const rowH = 30, left = 120, right = 70, top = 10, H = top + rowH * items.length + 26 + (axis ? 16 : 0), aY = H - (axis ? 16 : 0);
  const X = v => left + (W - left - right) * v / max;
  return `<svg viewBox="0 0 ${W} ${H}" class="viz" role="img">
    ${[0, .25, .5, .75, 1].filter(t => t <= max).map(t => `<line x1="${X(t)}" x2="${X(t)}" y1="${top}" y2="${aY - 22}" stroke="${t === ref ? '#9a958b' : '#ece8df'}"/><text x="${X(t)}" y="${aY - 8}" text-anchor="middle" font-size="11" fill="#6b6f76">${fmt(t)}</text>`).join('')}
    ${items.map((it, i) => { const y = top + i * rowH + 7, h = 16;
      return `<g class="hov"><title>${esc(it.tip || '')}</title><rect x="0" y="${y - 7}" width="${W}" height="${rowH}" fill="transparent"/>
      <text x="${left - 12}" y="${y + 12}" text-anchor="end" font-size="13" fill="#1f2328">${esc(it.label)}</text>
      <path d="M${X(0)} ${y} H${X(it.v) - 4} a4 4 0 0 1 4 4 V${y + h - 4} a4 4 0 0 1 -4 4 H${X(0)} Z" fill="${it.color}"/>
      ${it.lo != null ? `<line x1="${X(it.lo)}" x2="${X(it.hi)}" y1="${y + h / 2}" y2="${y + h / 2}" stroke="#1f2328" stroke-opacity=".45" stroke-width="1.5"/><line x1="${X(it.lo)}" x2="${X(it.lo)}" y1="${y + 4}" y2="${y + h - 4}" stroke="#1f2328" stroke-opacity=".45"/><line x1="${X(it.hi)}" x2="${X(it.hi)}" y1="${y + 4}" y2="${y + h - 4}" stroke="#1f2328" stroke-opacity=".45"/>` : ''}
      <text x="${Math.max(X(it.v), it.hi != null ? X(it.hi) : 0) + 8}" y="${y + 12}" font-size="12" fill="#1f2328">${fmt(it.v)}</text></g>`; }).join('')}
    ${axis ? `<text x="${X(max / 2)}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#6b6f76">${esc(axis)}</text>` : ''}
  </svg>`;
}
function svgColumns(items, { label = '', ylabel = 'games won', fmt = v => Math.round(v * 100) + '%', W = 900 } = {}) {
  // vertical columns 0..100% with whiskers; items: {x, v, lo, hi, tip}
  const H = 280, left = 58, right = 16, top = 16, bottom = 40, bw = Math.min(48, (W - left - right) / items.length * .55);
  const X = i => left + (W - left - right) * (i + .5) / items.length, Y = v => top + (H - top - bottom) * (1 - v);
  return `<svg viewBox="0 0 ${W} ${H}" class="viz" role="img">
    ${[0, .25, .5, .75, 1].map(t => `<line x1="${left}" x2="${W - right}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === .5 ? '#9a958b' : '#ece8df'}"/><text x="${left - 6}" y="${Y(t) + 4}" text-anchor="end" font-size="11" fill="#6b6f76">${t * 100}%</text>`).join('')}
    ${items.map((it, i) => it.n ? `<g class="hov"><title>${esc(it.tip)}</title><rect x="${X(i) - bw / 2 - 6}" y="${top}" width="${bw + 12}" height="${H - top - bottom}" fill="transparent"/>
      <path d="M${X(i) - bw / 2} ${Y(0)} V${Y(it.v) + 4} a4 4 0 0 1 4 -4 H${X(i) + bw / 2 - 4} a4 4 0 0 1 4 4 V${Y(0)} Z" fill="var(--accent)" fill-opacity="${it.n < 10 ? .35 : .85}"/>
      <line x1="${X(i)}" x2="${X(i)}" y1="${Y(it.lo)}" y2="${Y(it.hi)}" stroke="#1f2328" stroke-opacity=".45" stroke-width="1.5"/>
      <text x="${X(i)}" y="${Y(Math.max(it.v, it.hi)) - 6}" text-anchor="middle" font-size="11" fill="#1f2328">${fmt(it.v)}</text></g>` : '').join('')}
    ${items.map((it, i) => `<text x="${X(i)}" y="${H - bottom + 16}" text-anchor="middle" font-size="12" fill="#1f2328">${esc(it.x)}</text>`).join('')}
    <text x="${(left + W - right) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#6b6f76">${esc(label)}</text>
    <text x="12" y="${(top + H - bottom) / 2}" transform="rotate(-90 12 ${(top + H - bottom) / 2})" text-anchor="middle" font-size="11" fill="#6b6f76">${esc(ylabel)}</text>
  </svg>`;
}
function svgNoise(z) {
  // histogram of standardized lifts vs the curve pure chance would give
  const bins = []; for (let a = -3; a < 3; a += .5) bins.push([a, a + .5]);
  const cnt = bins.map(([a, b]) => z.filter(v => v >= a && (v < b || (b === 3 && v <= 3.5))).length);
  const phi = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  const exp = bins.map(([a]) => z.length * .5 * phi(a + .25));
  const W = 900, H = 240, left = 40, right = 16, top = 14, bottom = 40, mx = Math.max(...cnt, ...exp) * 1.1;
  const bw = (W - left - right) / bins.length, X = i => left + bw * i, Y = v => top + (H - top - bottom) * (1 - v / mx);
  return `<svg viewBox="0 0 ${W} ${H}" class="viz" role="img">
    <line x1="${left}" x2="${W - right}" y1="${Y(0)}" y2="${Y(0)}" stroke="#d8d3c8"/>
    ${cnt.map((c, i) => `<g class="hov"><title>${c} cards between ${bins[i][0]} and ${bins[i][1]} (pure chance would give about ${exp[i].toFixed(1)})</title><path d="M${X(i) + 1} ${Y(0)} V${Y(c) + (c ? 4 : 0)} ${c ? `a4 4 0 0 1 4 -4 H${X(i) + bw - 5} a4 4 0 0 1 4 4` : `H${X(i) + bw - 1}`} V${Y(0)} Z" fill="var(--accent)" fill-opacity=".8"/></g>`).join('')}
    <path d="${exp.map((e, i) => (i ? 'L' : 'M') + (X(i) + bw / 2).toFixed(1) + ' ' + Y(e).toFixed(1)).join('')}" fill="none" stroke="#1f2328" stroke-width="2" stroke-dasharray="0" stroke-linejoin="round"/>
    ${bins.map(([a], i) => i % 2 === 0 ? `<text x="${X(i)}" y="${H - bottom + 16}" text-anchor="middle" font-size="11" fill="#6b6f76">${a > 0 ? '+' : ''}${a}</text>` : '').join('')}<text x="${X(bins.length)}" y="${H - bottom + 16}" text-anchor="middle" font-size="11" fill="#6b6f76">+3</text>
    <text x="${(left + W - right) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#6b6f76">how far each card's Lift is from zero, measured in "chance-sized" steps</text>
  </svg>`;
}

/* ---- how games unfold: point lead over time ---- */
function gameFlow(gs) {
  const tv = taskPts(), G = gs.filter(g => g.turn_seq && g.tasks && PEOPLE.includes(g.winner));
  const per = Object.fromEntries(PEOPLE.map(p => [p, { wins: 0, first: 0, firstWin: 0, wire: 0, dominant: 0, comeback3: 0, blew3: 0, lateFlip: 0, conceded: 0, concDef: [], pts6: [], behindN: 0, behindW: 0 }]));
  const R = { n: G.length, first: 0, firstWin: 0, noChange: 0, changes: [], wire: 0, comeback3: 0, comeback5: 0, lateFlip: 0, bigHalfN: 0, bigHalfW: 0, conc: 0, concTurns: [], playTurns: [], behindN: 0, behindW: 0, closePlay: 0, tiePlay: 0, nPlay: 0 };
  const lead = { third: [0, 0], half: [0, 0], two3: [0, 0] };
  const deciles = Array.from({ length: 18 }, () => ({ Alex: [], Furf: [], all: [], leadN: 0, leadW: 0 })); // by round: [k] = after both players' k-th turn (0 = start)
  for (const g of G) {
    const st = turnStates(g, tv), n = st.length; if (!n) continue;
    const w = g.winner, l = other(w), wd = st.map(s => w === 'Alex' ? s.lead : -s.lead);
    per[w].wins++;
    // first task
    const fi = st.findIndex(s => s.tasks.length); if (fi >= 0) { const fp = st[fi].p; R.first++; per[fp].first++; if (fp === w) { R.firstWin++; per[fp].firstWin++; } }
    // lead changes
    let prev = 0, ch = 0; for (const d of wd) { const s = Math.sign(d); if (s && prev && s !== prev) ch++; if (s) prev = s; }
    R.changes.push(ch); if (!ch) R.noChange++;
    const mn = Math.min(0, ...wd);
    if (mn >= 0) { R.wire++; per[w].wire++; }
    if (mn <= -3) { R.comeback3++; per[w].comeback3++; per[l].blew3++; }
    if (mn <= -5) R.comeback5++;
    const startI = fi >= 0 ? fi : n, after = wd.slice(startI);
    if (after.length && after.filter(d => d > 0).length / after.length >= .8) per[w].dominant++;
    if (n > 4 && wd[n - 5] <= 0 && wd[n - 1] > 0) { R.lateFlip++; per[w].lateFlip++; }
    for (const [k, f] of [['third', 1 / 3], ['half', .5], ['two3', 2 / 3]]) { const d = wd[Math.max(0, Math.floor(n * f) - 1)]; if (d) { lead[k][1]++; if (d > 0) lead[k][0]++; } }
    const dh = wd[Math.max(0, Math.floor(n / 2) - 1)]; if (Math.abs(dh) >= 4) { R.bigHalfN++; if (dh > 0) R.bigHalfW++; }
    { const at = [0]; let reg = 0; st.forEach((x, i) => { if (!x.extra) reg++; if (reg % 2 === 0 && reg / 2 < deciles.length) at[reg / 2] = wd[i]; });
      at.forEach((d, k) => { if (d == null) return; deciles[k][w].push(d); deciles[k].all.push(d); if (d) { deciles[k].leadN++; if (d > 0) deciles[k].leadW++; } }); }
    for (const p of PEOPLE) { let own = 0; for (const s of st) { if (s.p === p) own++; if (own === 6) { per[p].pts6.push(p === 'Alex' ? s.lead + (s.lead < 0 ? 0 : 0) : 0); break; } } }
    // points by own turn 6 (each player's own total)
    for (const p of PEOPLE) { let own = 0, pts = 0; for (const s of st) { if (s.p === p) { own++; pts += sum(s.tasks.map(t => tv[t] || 0)); if (own === 6) break; } } per[p].pts6[per[p].pts6.length - 1] = pts; }
    if (g.ended_by === 'concession') { R.conc++; R.concTurns.push(n); per[l].conceded++; per[l].concDef.push(-(l === 'Alex' ? st[n - 1].lead : -st[n - 1].lead)); }
    else {
      R.playTurns.push(n); R.nPlay++;
      if (g.scores && Math.abs(g.scores.Alex - g.scores.Furf) <= 3) R.closePlay++;
      if (g.scores && g.scores.Alex === g.scores.Furf) R.tiePlay++;
      const s23 = st[Math.max(0, Math.floor(n * 2 / 3) - 1)];
      for (const p of PEOPLE) { const d = p === 'Alex' ? s23.lead : -s23.lead; if (d <= -3) { R.behindN++; per[p].behindN++; if (w === p) { R.behindW++; per[p].behindW++; } } }
    }
  }
  return { R, per, lead, deciles };
}
function svgFlow(deciles) {
  const W = 900, H = 260, left = 44, right = 90, top = 16, bottom = 36;
  const maxR = Math.max(1, ...deciles.map((d, k) => PEOPLE.every(p => d[p].length >= 10) ? k : 0));
  const series = PEOPLE.map(p => ({ p, pts: deciles.slice(0, maxR + 1).map((d, k) => [k, avg(d[p]) ?? 0, d[p].length]) }));
  const mx = Math.max(1, ...series.flatMap(s => s.pts.map(q => q[1]))) * 1.15, mnv = Math.min(0, ...series.flatMap(s => s.pts.map(q => q[1])));
  const X = v => left + (W - left - right) * v / maxR, Y = v => top + (H - top - bottom) * (mx - v) / (mx - mnv);
  const ticks = []; for (let t = Math.ceil(mnv); t <= mx; t++) ticks.push(t);
  return `<svg viewBox="0 0 ${W} ${H}" class="viz" role="img">
    ${ticks.map(t => `<line x1="${left}" x2="${W - right}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 0 ? '#9a958b' : '#ece8df'}"/><text x="${left - 6}" y="${Y(t) + 4}" text-anchor="end" font-size="11" fill="#6b6f76">${t > 0 ? '+' : ''}${t}</text>`).join('')}
    <text x="12" y="${(top + H - bottom) / 2}" transform="rotate(-90 12 ${(top + H - bottom) / 2})" text-anchor="middle" font-size="11" fill="#6b6f76">points ahead</text>
    ${series[0].pts.map(q => `<text x="${X(q[0])}" y="${H - bottom + 16}" text-anchor="middle" font-size="11" fill="#6b6f76">${q[0] === 0 ? 'start' : q[0]}</text>`).join('')}
    <text x="${(left + W - right) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#6b6f76">round (both players have had this many turns)</text>
    ${series.map(s => `<path d="${s.pts.map((q, i) => (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('')}" fill="none" stroke="var(--${s.p.toLowerCase()})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${s.pts.map(q => `<g class="hov"><title>${q[0] ? `After round ${q[0]}` : 'At the start'}: in the ${q[2]} games ${s.p} won that lasted this long, ${s.p} was ahead by ${q[1].toFixed(1)} points on average</title><circle cx="${X(q[0])}" cy="${Y(q[1])}" r="9" fill="transparent"/><circle cx="${X(q[0])}" cy="${Y(q[1])}" r="4" fill="var(--${s.p.toLowerCase()})" stroke="#fff" stroke-width="2"/></g>`).join('')}
      <text x="${X(maxR) + 10}" y="${Y(s.pts[maxR][1]) + 4}" font-size="12" fill="#1f2328">${s.p} wins</text>`).join('')}
  </svg>`;
}
function flowSection(gs) {
  const { R, per, lead, deciles } = gameFlow(gs); if (!R.n) return '';
  const lw = deciles.map((d, k) => ({ x: String(k), v: d.leadN ? d.leadW / d.leadN : 0, ...(() => { const [lo, hi] = wilson(d.leadW, d.leadN); return { lo, hi }; })(), n: d.leadN, tip: `After round ${k}: whoever was ahead went on to win ${d.leadW} of ${d.leadN} games (95% range ${Math.round(100 * wilson(d.leadW, d.leadN)[0])}–${Math.round(100 * wilson(d.leadW, d.leadN)[1])}%)` })).slice(1).filter(x => x.n >= 10);
  const P = p => per[p];
  const row = (label, f, tip) => `<tr><td title="${esc(tip || '')}">${label}</td>${PEOPLE.map(p => `<td class="num">${f(P(p), p)}</td>`).join('')}</tr>`;
  const concAvg = p => P(p).concDef.length ? avg(P(p).concDef).toFixed(1) : '–';
  return `<h2>How games unfold</h2>
  <p>Built from the running score after every turn: task points plus 1 for each legend on the board. ${R.n} BGA games with undone tries removed.</p>
  <div class="grid g4">
    <div class="kpi"><div class="v">${pct(R.firstWin, R.first)}</div><div class="l">won by whoever claims the first task (${R.firstWin}/${R.first})</div></div>
    <div class="kpi"><div class="v">${pct(R.noChange, R.n)}</div><div class="l">of games never change leader (average ${avg(R.changes).toFixed(1)} lead changes a game)</div></div>
    <div class="kpi"><div class="v">${pct(lead.half[0], lead.half[1])}</div><div class="l">won by the leader at halfway; ${pct(lead.two3[0], lead.two3[1])} by the leader two-thirds through</div></div>
    <div class="kpi"><div class="v">${pct(R.comeback3, R.n)}</div><div class="l">of games won from 3 or more points down (${R.comeback5} from 5 or more)</div></div>
  </div>
  <div style="margin-top:14px">
    <div><h3>The winner's lead, on average</h3><div class="panel">${svgFlow(deciles)}</div><p class="small">In games each player won, how many points ahead they were after each round, counting only games that lasted that long. A line that climbs early means wins built from the front; a late rise means wins that came together at the end.</p></div>
    <div><h3>How safe is a lead?</h3><div class="panel">${svgColumns(lw, { label: 'round (both players have had this many turns)', ylabel: 'leader went on to win' })}</div><p class="small">After each round, how often whoever was ahead went on to win (ties left out; rounds with fewer than 10 games not shown). Leads matter from early on and harden steadily; a lead of 4+ at halfway held ${R.bigHalfW} of ${R.bigHalfN} times.</p></div>
  </div>
  <ul class="luck">
    <li><b>Front-runners mostly win.</b> The winner never trailed at all in ${pct(R.wire, R.n)} of games. Comebacks happen but are uncommon: from 3 down in ${pct(R.comeback3, R.n)} of games, from 5 down only ${R.comeback5} times.</li>
    <li><b>Late drama.</b> In ${pct(R.lateFlip, R.n)} of games the eventual winner was level or behind four turns from the end: the final turns (after the end is triggered, or with a ${cardSpan('Time Elemental')} extra turn) can still swing it.</li>
    <li><b>Close finishes.</b> Of games played to the end, ${pct(R.closePlay, R.nPlay)} finished within 3 points and ${R.tiePlay} were tied on points (decided on the tiebreak).</li>
    <li><b>Concessions are late.</b> They come around turn ${Math.round(avg(R.concTurns))}, against ${Math.round(avg(R.playTurns))} for games played out, so they are end-of-game resignations rather than early bail-outs. In games that were played out, a player 3 or more points down two-thirds of the way through still came back ${R.behindW} times out of ${R.behindN} (${pct(R.behindW, R.behindN)}).</li>
  </ul>
  <h3>Player tendencies</h3>
  <table class="ptend"><thead><tr><th></th>${PEOPLE.map(p => `<th class="num p-${p}">${p}</th>`).join('')}</tr></thead><tbody>
    ${row('Task points by own turn 6 (average)', x => avg(x.pts6).toFixed(2), 'how fast each of you starts scoring')}
    ${row('Takes the first task', x => `${x.first} <span class="pm">wins ${pct(x.firstWin, x.first)}</span>`)}
    ${row('Wins where they led most of the game', x => `${x.dominant} <span class="pm">of ${x.wins} wins</span>`, 'ahead for at least 80% of turns after the first task')}
    ${row('Wins without ever trailing', x => `${x.wire} <span class="pm">of ${x.wins}</span>`)}
    ${row('Wins from 3+ points down', x => `${x.comeback3} <span class="pm">of ${x.wins}</span>`)}
    ${row('Lost after leading by 3+', x => x.blew3)}
    ${row('Won after being level or behind 4 turns from the end', x => x.lateFlip)}
    ${row('Games conceded', x => x.conceded)}
    ${row('Average deficit when conceding', (x, p) => concAvg(p) + ' <span class="pm">pts</span>')}
    ${row('Came back from 3+ down at the two-thirds mark (played-out games)', x => `${x.behindW} <span class="pm">of ${x.behindN}</span>`)}
  </tbody></table>
  <p class="small muted">The overall patterns (first task, halfway leader, big leads) rest on 100+ games. The player-vs-player rows rest on 10–40 games each, so a handful of games either way would change them.</p>`;
}

/* ---- the endgame trigger ----
   The end is triggered by reaching 9 points or by drawing the last card of your deck; then each player gets one
   more turn, the triggering player last. If the first player triggers they end up with one more turn than the other. */
function endgameData(gs) {
  const tv = taskPts(), out = [];
  for (const g of gs) {
    const T = g.trigger, tt = g.trigger_turn;
    if (!g.turn_seq || !g.tasks || !PEOPLE.includes(g.winner) || !PEOPLE.includes(T) || !tt) continue;
    const st = turnStates(g, tv), O = other(T); if (!st[tt - 1]) continue;
    const at = st[tt - 1].score, fin = st[st.length - 1].score, seq = g.turn_seq;
    const normal = p => [...seq].filter(c => c === p[0]).length;
    out.push({ g, T, O, reason: g.trigger_reason || (at[T] >= 9 ? 'points' : 'deck'), lead: at[T] - at[O], at, fin, won: g.winner === T, played: g.ended_by === 'points', extra: g.ended_by === 'points' ? normal(T) > normal(O) : null });
  }
  return out;
}
function endgameSection(gs) {
  const E = endgameData(gs); if (E.length < 10) return '';
  const rate = a => ({ n: a.length, w: a.filter(x => x.won).length });
  const bar = (label, a, color, tip) => { const r = rate(a), [lo, hi] = wilson(r.w, r.n); return { label, v: r.n ? r.w / r.n : 0, lo, hi, color, tip: `${tip || label}: triggering player won ${r.w} of ${r.n}` }; };
  const byPts = E.filter(x => x.reason === 'points'), byDeck = E.filter(x => x.reason === 'deck'), all = rate(E);
  const ahead = E.filter(x => x.lead > 0), level = E.filter(x => x.lead === 0), behind = E.filter(x => x.lead < 0);
  const played = E.filter(x => x.played), ex = played.filter(x => x.extra), noex = played.filter(x => !x.extra);
  const conc = E.filter(x => !x.played), concOther = conc.filter(x => x.won).length;
  const finT = avg(played.map(x => x.fin[x.T] - x.at[x.T])), finO = avg(played.map(x => x.fin[x.O] - x.at[x.O]));
  const flipped = played.filter(x => x.lead !== 0 && (x.lead > 0) !== x.won).length;
  const trigBehindWon = played.filter(x => x.lead < 0 && x.won).length, trigBehind = played.filter(x => x.lead < 0).length;
  const P = p => E.filter(x => x.T === p);
  const prow = (label, f) => `<tr><td>${label}</td>${PEOPLE.map(p => `<td class="num">${f(P(p), p)}</td>`).join('')}</tr>`;
  return `<h2>The endgame trigger</h2>
  <p>The end comes when someone reaches 9 points or draws the last card of their deck. Then each player gets one more turn, with the triggering player going last, so if the first player triggers, they get one more turn than their opponent. ${E.length} cleaned BGA games had a trigger. For games imported with BGA's full data (${E.filter(x => x.g.trigger_reason).length} games) the reason is exact: whether the triggering player's deck was empty. For the rest it's inferred: if the triggering player had 9+ points at that moment (tasks plus legends on the board) it was points, otherwise their deck ran out.</p>
  <div class="grid g4">
    <div class="kpi"><div class="v">${pct(byDeck.length, E.length)}</div><div class="l">of endings come from a deck running out (${byDeck.length}); ${byPts.length} from reaching 9 points</div></div>
    <div class="kpi"><div class="v">${pct(all.w, all.n)}</div><div class="l">won by the player who triggers the end (${all.w}/${all.n})</div></div>
    <div class="kpi"><div class="v">${pct(rate(byPts).w, byPts.length)}</div><div class="l">won when triggering by reaching 9 points; ${pct(rate(byDeck).w, byDeck.length)} when triggering by deck-out</div></div>
    <div class="kpi"><div class="v">${pct(concOther, conc.length)}</div><div class="l">of the ${conc.length} games conceded after the trigger were conceded by the other player</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div><h3>Does triggering help?</h3>${svgBars([
      bar('Ahead', ahead, 'var(--win)', 'Ahead on points when they triggered'),
      bar('Level', level, '#9a958b', 'Level when they triggered'),
      bar('Behind', behind, 'var(--loss)', 'Behind when they triggered')], { W: 470 })}
      <p class="small">Win % of the triggering player by where they stood at the moment of triggering. Triggering while ahead almost always wins; triggering while behind wins ${pct(rate(behind).w, behind.length)}, usually a deck running out at a bad moment.</p></div>
    <div><h3>Does the extra turn matter?</h3>${svgBars([
      bar('Extra turn', ex, 'var(--accent)', 'First player triggered, so got one more turn'),
      bar('Equal turns', noex, '#b9b3a7', 'Second player triggered, so turns were equal')], { W: 470 })}
      <p class="small">Games played to the end only (${played.length}). When the first player triggers they get one more turn than their opponent; when the second player triggers, turns come out equal. ${Math.abs(rate(ex).w / Math.max(1, ex.length) - rate(noex).w / Math.max(1, noex.length)) < .08 ? 'The extra turn makes no clear difference: the triggering player wins about as often either way.' : rate(ex).w / Math.max(1, ex.length) > rate(noex).w / Math.max(1, noex.length) ? 'The extra turn looks like it helps.' : 'The triggering player does a little worse with the extra turn, which is likely chance at this sample size.'}</p></div>
  </div>
  <ul class="luck">
    <li><b>The final round.</b> After the trigger, the triggering player gains ${finT.toFixed(2)} points on average in the final round and the other player ${finO.toFixed(2)}: the player who didn't trigger gets slightly more out of the last round, probably because they know it's their final chance. The final round overturned the trigger-time leader in ${flipped} of ${played.length} played-out games.</li>
    <li><b>Triggering from behind.</b> In played-out games, the triggering player was behind at the moment of triggering ${trigBehind} times and still won ${trigBehindWon}: going last means a task claimed in your final turn can't be answered.</li>
    <li><b>How the score is rebuilt.</b> Points are task points (never lost) plus 1 for each legendary piece on the board, minus 2 while an Etherweave player has a pending being (a warp effect played but its being not yet summoned), as the rulebooks define the High Form score (a legendary piece made by an upgrade counts too, and one that is destroyed, downgraded or put into stasis stops counting; losing points can't undo a trigger, which is only checked at the end of a turn). For games with BGA's full data the board is rebuilt exactly, and this matches every BGA final score; for older games the log doesn't say whose legendary piece was destroyed, so it is assumed to be the opponent's. Checked against final scores, the rebuilt score is exact for ${pct(E.filter(x => x.played).reduce((s, x) => s + PEOPLE.filter(p => x.g.scores && x.fin[p] === x.g.scores[p]).length, 0), 2 * E.filter(x => x.played).length)} of player-games and almost always within a point.</li>
  </ul>
  <table class="ptend"><thead><tr><th></th>${PEOPLE.map(p => `<th class="num p-${p}">${p}</th>`).join('')}</tr></thead><tbody>
    ${prow('Triggered the end', a => a.length)}
    ${prow('…by reaching 9 points / by deck-out', a => `${a.filter(x => x.reason === 'points').length} / ${a.filter(x => x.reason === 'deck').length}`)}
    ${prow('Won after triggering', a => `${a.filter(x => x.won).length} <span class="pm">${pct(a.filter(x => x.won).length, a.length)}</span>`)}
    ${prow('Triggered while behind', a => `${a.filter(x => x.lead < 0).length} <span class="pm">won ${a.filter(x => x.lead < 0 && x.won).length}</span>`)}
    ${prow('Got the extra turn (played-out games)', a => `${a.filter(x => x.extra).length} <span class="pm">won ${a.filter(x => x.extra && x.won).length}</span>`)}
  </tbody></table>`;
}

/* ---- per-summon records, for conditional / timing splits ---- */
function summonRecords(gs) {
  const tv = taskPts(), wp = wpModel(gs), pgs = playerGames(gs, 'both'), expOf = new Map(pgs.map(x => [x.g.n + x.p, x.exp])), out = [];
  for (const g of gs) {
    if (!g.turn_seq || !g.tasks || !PEOPLE.includes(g.winner)) continue;
    const sts = turnStates(g, tv), idx = { Alex: 0, Furf: 0 };
    sts.forEach((st, i) => {
      if (!st.summons.length) return;
      const sign = st.p === 'Alex' ? 1 : -1, opp = sts.slice(i + 1).find(q => q.p !== st.p), own = sts.slice(i + 1).find(q => q.p === st.p && !q.extra), endS = own || sts[sts.length - 1];
      const d2 = (wp(sign * endS.lead, endS.t) - wp(sign * st.leadBefore, st.t - 1)) / st.summons.length;
      const oppGain = opp ? opp.score[opp.p] - (sts[opp.t - 2] ? sts[opp.t - 2].score[opp.p] : 0) : null;
      for (const c of st.summons) {
        const k = idx[st.p]++, fx = (g.summon_fx && g.summon_fx[st.p] && g.summon_fx[st.p][k]) || null;
        out.push({ card: c, g, p: st.p, order: k, turn: st.t, fx, wpa2: d2, oppGain, win: g.winner === st.p ? 1 : 0, exp: expOf.get(g.n + st.p) ?? .5 });
      }
    });
  }
  return out;
}
function keyCardsSection(gs) {
  const recs = summonRecords(gs); if (!recs.length) return '';
  const tc = turnCredit(gs, 'both'), adj = adjustedValues(gs, 'both'), fx = fxTotals(gs, 'both'), pgs = playerGames(gs, 'both'), all = allCards();
  const mean2 = avg(recs.map(r => r.wpa2)), meanOpp = avg(recs.filter(r => r.oppGain != null).map(r => r.oppGain));
  const sub = (a, label) => { const n = a.length; if (!n) return null; return { label, n, w2: 100 * (avg(a.map(r => r.wpa2)) - mean2), lift: avg(a.map(r => r.win - r.exp)), opp: avg(a.filter(r => r.oppGain != null).map(r => r.oppGain)) - meanOpp }; };
  const KEY = [['Summoner', 'Imperial'], ['Ritual Master', 'Highland'], ['Forest Ancient', 'Sylvan'], ['Everfrost Sentinel', 'Everfrost'], ['Demon of Greed', 'Nethervoid'], ['Possessed Summoner', 'Nethervoid'], ['Translocationist', 'Etherweave'], ['Time Elemental', 'Legends']];
  const effectLine = (name) => { const f = fx[name], n = (tc.card[name] || {}).s; if (!f || !n) return ''; const bits = []; const k = f[0] + f[1] + f[2]; if (k / n >= .3) bits.push(`${(k / n).toFixed(1)} destroyed`); if (f[8] / n >= .3) bits.push(`${(f[8] / n).toFixed(1)} placed`); if (f[7] / n >= .3) bits.push(`${(f[7] / n).toFixed(1)} actions`); if (f[6] / n >= .3) bits.push(`${(f[6] / n).toFixed(1)} moves`); if (f[3] / n >= .3) bits.push(`${(f[3] / n).toFixed(1)} upgrades`); return bits.join(', ') || 'little visible'; };
  const rows = KEY.map(([name, deck]) => {
    const c = tc.card[name] || {}, a = adj[name], pool = deck === 'Legends' ? pgs : pgs.filter(x => x.deck === deck), w = deck === 'Legends' ? null : withoutIt(name, pool);
    const deckCards = deck === 'Legends' ? S.cards.legends : S.cards.decks.find(d => d.name === deck).cards;
    const rank = (k) => { const vals = deckCards.map(x => [x.name, k(x.name)]).filter(v => v[1] != null).sort((p, q) => q[1] - p[1]); return vals.findIndex(v => v[0] === name) + 1 + '/' + vals.length; };
    const w2 = c.s ? 100 * c.wpa2 / c.s : null;
    return `<tr><td>${cardSpan(name)}</td><td>${deck === 'Legends' ? '<span class="tag">Legend</span>' : deckTag(deck)}</td><td class="small">${effectLine(name)}</td>
      ${adjCell(a)}<td class="num">${rank(n => adj[n] ? adj[n].v : null)}</td>${w ? withoutCell(w) : '<td class="num">–</td>'}
      ${numCell(w2, w2 == null ? '–' : sgn(w2), w2 >= 3 ? 'up' : w2 <= -3 ? 'down' : '')}<td class="num">${rank(n => tc.card[n] && tc.card[n].s >= 5 ? tc.card[n].wpa2 / tc.card[n].s : null)}</td>
      ${numCell(c.oppD, c.oppD == null ? '–' : sgn(c.oppD, 2), c.oppD <= -.25 ? 'up' : c.oppD >= .25 ? 'down' : '')}</tr>`;
  });
  // splits
  const R = n => recs.filter(r => r.card === n);
  const rm = R('Ritual Master'), rmA = sub(rm.filter(r => r.fx && r.fx[7] > 0), 'gained actions (green square)'), rmM = sub(rm.filter(r => r.fx && !r.fx[7] && r.fx[6] > 0), 'combat move instead (red square)'), rmN = sub(rm.filter(r => r.fx && !r.fx[7] && !r.fx[6]), 'no visible effect');
  const sm = R('Summoner'), smE = sub(sm.filter(r => r.order < 3), 'one of the first 3 summons'), smL = sub(sm.filter(r => r.order >= 3), 'later');
  const sm2 = sub(sm.filter(r => r.fx && r.fx[8] >= 2), 'placed both pieces'), sm1 = sub(sm.filter(r => r.fx && r.fx[8] < 2), 'placed fewer');
  const dg = R('Demon of Greed'), dgA = sub(dg.filter(r => r.fx && r.fx[7] >= 2), '2+ actions'), dgB = sub(dg.filter(r => r.fx && r.fx[7] < 2), 'fewer');
  const es = R('Everfrost Sentinel'), esE = sub(es.filter(r => r.order < 4), 'early'), esL = sub(es.filter(r => r.order >= 4), 'later');
  const splitTable = (title, parts) => { parts = parts.filter(Boolean); if (!parts.length) return ''; return `<p class="small" style="margin:10px 0 4px"><b>${title}</b></p><table class="ptend"><thead><tr><th></th><th class="num">Summons</th><th class="num" data-help="WPA 2 turns">WPA 2 turns</th><th class="num" data-help="Opp. next">Opp. next</th><th class="num" data-help="Lift">Lift</th></tr></thead><tbody>${parts.map(x => `<tr><td>${x.label}</td><td class="num">${x.n}</td><td class="num">${sgn(x.w2)}</td><td class="num">${isNaN(x.opp) ? '–' : sgn(x.opp, 2)}</td><td class="num ${x.n < 8 ? 'muted' : ''}">${x.lift >= 0 ? '+' : '−'}${Math.round(Math.abs(x.lift) * 100)}</td></tr>`).join('')}</tbody></table>`; };
  const c = n => tc.card[n] || {};
  const es2 = c('Everfrost Sentinel'), te2 = c('Time Elemental'), sm0 = c('Summoner'), fa = c('Forest Ancient');
  const top2 = Object.entries(tc.card).filter(([k, r]) => k !== 'Time Elemental+' && r.s >= 15).sort((a, b) => b[1].wpa2 / b[1].s - a[1].wpa2 / a[1].s);
  const oppTop = Object.entries(tc.card).filter(([k, r]) => k !== 'Time Elemental+' && r.oppN >= 15).sort((a, b) => a[1].oppD - b[1].oppD);
  const nm = list => list.map(([k]) => cardSpan(k)).join(', ');
  return `<h2>Key cards, measured by what they actually do</h2>
  <p>Some cards feel decisive but don't stand out in the win-rate columns: they set things up for a later turn, put extra pieces on the board, or cripple the opponent's reply. Three measures try to catch that. <b>Placed</b> counts the pieces an effect puts down (worked out from each turn's action budget, since the log doesn't label them). <b>WPA 2 turns</b> follows the win chance from just before the card's turn to the end of the player's next turn, so the opponent's reply and the follow-up count. <b>Opp. next</b> is how many points the opponent scored on their reply compared with usual (negative = held back). Hover any header for more.</p>
  <div class="tablewrap"><table class="sortable"><thead><tr><th data-help="Card">Card</th><th data-help="Deck">Deck</th><th>Per summon</th><th class="num" data-help="Adj. value">Adj. value</th><th class="num" data-tip="rank by Adj. value within its deck">Rank</th><th class="num" data-help="Without it">Without it</th><th class="num" data-help="WPA 2 turns">WPA 2 turns</th><th class="num" data-tip="rank by WPA 2 turns within its deck">Rank</th><th class="num" data-help="Opp. next">Opp. next</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
  <h3>What stands out</h3>
  <ul class="luck">
    <li><b>${cardSpan('Everfrost Sentinel')} has the most hidden value.</b> On its own turn it looks below average (WPA ${sgn(100 * es2.wpa / es2.s)}), but over two turns it's ${sgn(100 * es2.wpa2 / es2.s)}, and the opponent's reply scores ${Math.abs(es2.oppD).toFixed(2)} points less than usual and brings out ${Math.abs(es2.oppSD).toFixed(2)} fewer beings: the biggest suppression of any card. It holds the opponent back more than any other card${esE && esL ? `, and timing matters: played later in the game it's worth ${sgn(esL.w2)} over two turns, against ${sgn(esE.w2)} early` : ''}.</li>
    <li><b>${cardSpan('Time Elemental')} stays the strongest card in the game</b> on every measure (${sgn(100 * te2.wpa2 / te2.s)} over two turns), even though opponents score more than usual on the turn after it, probably because it's often played in the scramble at the end.</li>
    <li><b>${cardSpan('Summoner')} really does put pieces down</b> (${(fx['Summoner'][8] / sm0.s).toFixed(1)} per summon), but that doesn't turn into points within two turns (${sgn(100 * sm0.wpa2 / sm0.s)}). ${smE && smL ? `An early Summoner (one of the first 3 summons) actually looks ${smE.w2 < smL.w2 ? 'weaker' : 'stronger'} than a later one (${sgn(smE.w2)} against ${sgn(smL.w2)}), though with ${smE.n} early summons that's within luck.` : ''} ${sm2 && sm1 ? `Games where it placed both pieces went ${sm2.lift >= sm1.lift ? 'better' : 'worse'} than ones where it placed fewer (lift ${sgn(100 * sm2.lift, 0)} against ${sgn(100 * sm1.lift, 0)}).` : ''}</li>
    <li><b>${cardSpan('Ritual Master')}</b> gets its 2 actions ${rmA ? pct(rmA.n, rm.length) : '–'} of the time. Those turns come out about average on their own, but over two turns it ranks near the top of Highland, so the extra actions do seem to feed the following turn. ${rmM && rmM.n >= 3 ? `The ${rmM.n} times it was used for the combat move instead are too few to read.` : ''}</li>
    <li><b>${cardSpan('Forest Ancient')}</b> does a lot on the board (about ${((fx['Forest Ancient'][0] + fx['Forest Ancient'][1]) / fa.s).toFixed(1)} enemy pieces destroyed and ${(fx['Forest Ancient'][8] / fa.s).toFixed(1)} placed per summon) but its two-turn figure is below average (${sgn(100 * fa.wpa2 / fa.s)}). Its value (breaking up formations, not handing the opponent a flare) may not show up as points within two turns.</li>
    <li><b>${cardSpan('Translocationist')} and ${cardSpan('Possessed Summoner')}</b> are mildly positive over two turns and set up your next turn better than most; ${cardSpan('Demon of Greed')} is not, despite its actions.</li>
    <li><b>Across all cards</b>, the best two-turn swings come from ${nm(top2.slice(0, 6))}: mostly legends and big removal. The cards that most suppress the opponent's reply are ${nm(oppTop.slice(0, 5))}.</li>
  </ul>
  <div class="grid g2">
    <div>${splitTable('Ritual Master, by what its effect did', [rmA, rmM, rmN])}${splitTable('Demon of Greed, by actions gained', [dgA, dgB])}</div>
    <div>${splitTable('Summoner, by timing', [smE, smL])}${splitTable('Summoner, by pieces placed', [sm2, sm1])}${splitTable('Everfrost Sentinel, by timing', [esE, esL])}</div>
  </div>
  <p class="small muted">The ranges on all of these are wide (each card has 25–75 summons). "Lift" here is per summon: win % minus expected for the games it was summoned in. These measures only see points scored within two turns; long-term positional value, like a broken formation that never recovers, still isn't captured.</p>`;
}

/* ---- cards that can destroy legends ---- */
const LEGEND_KILLERS = ['Assassin', 'Champion', 'Time Mage', 'Legend Slayer', 'Kiskin Leafsplitter', 'Deathbringer', 'Glacier Giant', 'Hell Hound', 'Iris of Eternity', 'Gate of Oblivion'];
function legendKillerSection(gs) {
  const recs = summonRecords(gs); if (!recs.length) return '';
  const L = legendSet(), adj = adjustedValues(gs, 'both'), pgs = playerGames(gs, 'both'), all = allCards();
  const oppLegBefore = r => { const ls = r.g.leg_seq; if (!ls) return 0; const i = r.turn - 2; if (i < 0) return 0; return ls[i][r.p === 'Alex' ? 1 : 0]; };
  const mean2 = avg(recs.map(r => r.wpa2));
  const agg = a => ({ n: a.length, w2: a.length ? 100 * (avg(a.map(r => r.wpa2)) - mean2) : null, lift: a.length ? avg(a.map(r => r.win - r.exp)) : null });
  // who kills legends overall
  let byLegend = 0, byKiller = 0, byOther = 0;
  for (const r of recs) { const k = r.fx ? r.fx[2] : 0; if (!k) continue; if (L.has(r.card)) byLegend += k; else if (LEGEND_KILLERS.includes(r.card)) byKiller += k; else byOther += k; }
  const totalKills = byLegend + byKiller + byOther;
  const legSummons = recs.filter(r => L.has(r.card)).length;
  const stats = [];
  const rows = LEGEND_KILLERS.filter(n => all.some(c => c.name === n)).map(name => {
    const c = all.find(x => x.name === name), rs = recs.filter(r => r.card === name); if (!rs.length) return '';
    const opp = rs.filter(r => oppLegBefore(r) > 0), kill = rs.filter(r => r.fx && r.fx[2] > 0), killT = opp.filter(r => r.fx && r.fx[2] > 0), missed = opp.filter(r => !(r.fx && r.fx[2] > 0));
    const kills = sum(rs.map(r => r.fx ? r.fx[2] : 0)), K = agg(kill), M = agg(missed);
    stats.push({ name, n: rs.length, opp: opp.length, rate: opp.length ? killT.length / opp.length : null, kills, K });
    const pool = pgs.filter(x => x.deck === c.deck), w = withoutIt(name, pool);
    return `<tr><td>${cardSpan(name)}</td><td>${deckTag(c.deck)}</td><td class="num">${rs.length}</td><td class="num">${opp.length} <span class="pm">${pct(opp.length, rs.length)}</span></td>
      <td class="num">${kills}</td>${numCell(opp.length ? killT.length / opp.length : null, opp.length ? pct(killT.length, opp.length) : '–', opp.length < 5 ? 'muted' : '')}
      ${numCell(K.w2, K.n ? sgn(K.w2) : '–', K.n < 5 ? 'muted' : K.w2 >= 3 ? 'up' : K.w2 <= -3 ? 'down' : '')}${numCell(K.lift, K.n ? sgn(100 * K.lift, 0) : '–', K.n < 5 ? 'muted' : '')}
      ${numCell(M.lift, M.n ? sgn(100 * M.lift, 0) : '–', M.n < 5 ? 'muted' : '')}${adjCell(adj[name])}${withoutCell(w)}</tr>`;
  }).join('');
  // being on the receiving end
  const lost = pgs.filter(x => x.g.leg_seq && x.g.leg_seq.some((v, i) => i > 0 && v[x.p === 'Alex' ? 0 : 1] < x.g.leg_seq[i - 1][x.p === 'Alex' ? 0 : 1]));
  const hadLeg = pgs.filter(x => (x.g.summons[x.p] || []).some(c => L.has(c)));
  const lostR = cardRow(lost.filter(x => hadLeg.includes(x))), keptR = cardRow(hadLeg.filter(x => !lost.includes(x)));
  return `<h2>Legend killers</h2>
  <p>Deck cards whose effect can destroy a legendary piece. A legend is worth a point while it stands and is often the piece a task or formation depends on, so taking one out is a swing. "Had a target" means the opponent had at least one legend on the board when the card was summoned; the kill rate is measured against those chances.</p>
  <div class="grid g4">
    <div class="kpi"><div class="v">${totalKills}</div><div class="l">legendary pieces destroyed in ${gs.length} games (${(totalKills / gs.length).toFixed(2)} a game)</div></div>
    <div class="kpi"><div class="v">${pct(byKiller, totalKills)}</div><div class="l">of them by these deck cards; ${pct(byLegend, totalKills)} by other legends, ${pct(byOther, totalKills)} by combat moves and other effects</div></div>
    <div class="kpi"><div class="v">${pp(lostR.wr)}</div><div class="l">win % when one of your legends was destroyed (expected ${pp(lostR.ew)}, ${lostR.n} games)</div></div>
    <div class="kpi"><div class="v">${pp(keptR.wr)}</div><div class="l">win % when all your legends survived (expected ${pp(keptR.ew)}, ${keptR.n} games)</div></div>
  </div>
  <div class="tablewrap" style="margin-top:12px"><table class="sortable"><thead><tr><th data-help="Card">Card</th><th data-help="Deck">Deck</th><th class="num" data-help="Summons">Summons</th><th class="num" data-tip="summons when the opponent had a legend on the board">Had a target</th><th class="num" data-tip="legendary pieces this card destroyed">Legends killed</th><th class="num" data-tip="share of the summons with a target that killed a legend">Kill rate</th><th class="num" data-help="WPA 2 turns" data-tip="on the summons that killed a legend">WPA 2 turns (kill)</th><th class="num" data-help="Lift" data-tip="win % minus expected, games where it killed a legend">Lift (kill)</th><th class="num" data-help="Lift" data-tip="win % minus expected, when it had a target but didn't kill">Lift (had target, no kill)</th><th class="num" data-help="Adj. value">Adj. value</th><th class="num" data-help="Without it">Without it</th></tr></thead><tbody>${rows}</tbody></table></div>
  ${(() => {
    const ok = stats.filter(x => x.K.n >= 3), bySwing = [...ok].sort((a, b) => b.K.w2 - a.K.w2), reliable = stats.filter(x => x.opp >= 6 && x.rate != null).sort((a, b) => b.rate - a.rate);
    const flaky = reliable.filter(x => x.rate < .5);
    const kill2 = avg(ok.map(x => x.K.w2)) || 0;
    return `<h3>What stands out</h3><ul class="luck">
    <li><b>Most legends die to other legends.</b> Deck cards account for ${pct(byKiller, totalKills)} of legend kills; the rest mostly come from legends, led by ${(() => { const c = {}; for (const r of recs) if (L.has(r.card) && r.fx && r.fx[2]) c[r.card] = (c[r.card] || 0) + r.fx[2]; return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${cardSpan(k)} (${v})`).join(', '); })()}.</li>
    <li><b>The reliable killers</b> almost always land the kill when a target is there: ${reliable.filter(x => x.rate >= .7).map(x => `${cardSpan(x.name)} (${pct(Math.round(x.rate * x.opp), x.opp)})`).join(', ')}. ${flaky.length ? `${flaky.map(x => cardSpan(x.name)).join(', ').replace(/, ([^,]*)$/, ' and $1')} ${flaky.length === 1 ? 'needs' : 'need'} the legend in a specific spot, so ${flaky.length === 1 ? 'it lands' : 'they land'} far less often.` : ''}</li>
    <li><b>A kill swings the game, measured in-game:</b> summons that killed a legend average ${sgn(kill2)} in two-turn win chance against the average summon. The biggest swings come from ${bySwing.slice(0, 3).map(x => `${cardSpan(x.name)} (${sgn(x.K.w2)})`).join(', ')}.</li>
    <li><b>Lift looks bad here, as expected.</b> You can only kill a legend when your opponent has one out, which usually means they're ahead, so games with a kill start from a worse position than the expected win % assumes. The two-turn figure, which starts from the position at the time, is the fairer read here.</li>
    <li><b>Losing a legend isn't fatal:</b> players who lost one still won ${pp(lostR.wr)} (expected ${pp(lostR.ew)}), about the same as players whose legends all survived. Getting a legend out matters far more than keeping it.</li>
    </ul>`; })()}
  <p class="small muted">Legend kills come from the log ("destroyed a legendary piece") credited to the card whose effect it followed; whose legend it was isn't logged, so a few may be your own. Each figure rests on a handful of kills per card.</p>`;
}

/* ---- legend killers held while an enemy legend was on the board (solver verdicts from data/held_killers.json) ---- */
const HK_KINDS = [['no', "Couldn't summon"], ['summon', 'No legend kill'], ['kill', 'Could kill'], ['?', "Couldn't tell"]];
const hkKind = r => r.res === 'summon?' ? '?' : r.res;
function hkRows(recs, keyOf, labelOf) {
  const by = new Map(); for (const r of recs) { const k = keyOf(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by].map(([k, rs]) => {
    const n = rs.length, played = rs.filter(r => r.res === 'played').length, disc = rs.filter(r => r.res === 'discarded').length, held = rs.filter(r => !['played', 'discarded'].includes(r.res));
    const c = kind => held.filter(r => hkKind(r) === kind).length;
    return `<tr>${labelOf(k)}<td class="num">${n}</td><td class="num">${played} <span class="pm">${pct(played, n)}</span></td><td class="num">${disc}</td><td class="num">${held.length} <span class="pm">${pct(held.length, n)}</span></td>
      ${HK_KINDS.map(([kind]) => numCell(held.length ? c(kind) / held.length : null, `${c(kind)} <span class="pm">${pct(c(kind), held.length)}</span>`, kind === 'kill' && c(kind) ? 'down' : '')).join('')}</tr>`;
  }).join('');
}
const HK_HEAD = first => `<thead><tr>${first}<th class="num" data-help="Chances">Chances</th><th class="num" data-help="Played">Played</th><th class="num" data-help="Killer discarded">Discarded</th><th class="num" data-help="Held">Held</th>${HK_KINDS.map(([, l]) => `<th class="num" data-help="${l}">${l}</th>`).join('')}</tr></thead>`;
function hkCardTable(who) {
  const recs = (window.HK_RECS || []).filter(r => who === 'both' || r.p === who), all = allCards();
  return `<table class="sortable">${HK_HEAD('<th data-help="Card">Card</th><th data-help="Deck">Deck</th>')}<tbody>${hkRows(recs, r => r.card, k => { const c = all.find(x => x.name === k); return `<td>${cardSpan(k)}</td><td>${c ? deckTag(c.deck) : ''}</td>`; })}</tbody></table>`;
}
function hkWho(v) { const el = $('#hkCards'); if (!el) return; el.innerHTML = hkCardTable(v); bindSortable(el); }
function heldKillerSection(gs) {
  const H = S.held; if (!H || !H.recs) return '';
  const ns = new Set(gs.map(g => g.n)), recs = H.recs.filter(r => ns.has(r.n)), covered = gs.filter(g => H.games.includes(g.n)).length;
  if (!recs.length) return '';
  window.HK_RECS = recs;
  const held = recs.filter(r => !['played', 'discarded'].includes(r.res)), k = kind => held.filter(r => hkKind(r) === kind).length;
  const kills = held.filter(r => r.res === 'kill');
  const sq = r => `<a href="#/replay/${r.n}/${r.turn}/${encodeURIComponent(r.card)}">game ${r.n}, turn ${r.turn}</a>`;
  return `<h3>Holding a legend killer</h3>
  <p>Each time a player started a turn with one of these cards in hand (or as their pending being) while the opponent had a legend on the board, counted once per card. If the card wasn't summoned or discarded that turn, the turn checker's solver replayed the position and searched every legal line of play to see whether the card could have been summoned, and whether its effect could then have destroyed an enemy legend. It works from the start of the turn, so it also finds lines that needed both actions, a flare or a frozen effect to set up.</p>
  <div class="grid g4">
    <div class="kpi"><div class="v">${recs.length}</div><div class="l">chances: a legend killer in hand with an enemy legend on the board (${covered} games checked)</div></div>
    <div class="kpi"><div class="v">${pct(held.length, recs.length)}</div><div class="l">of them the card was held (${held.length}); ${pct(recs.filter(r => r.res === 'played').length, recs.length)} it was summoned</div></div>
    <div class="kpi"><div class="v">${pct(k('no'), held.length)}</div><div class="l">of the held cards couldn't be summoned at all that turn; another ${pct(k('summon'), held.length)} could, but not to kill a legend</div></div>
    <div class="kpi"><div class="v">${pct(k('kill'), held.length)}</div><div class="l">could have killed a legend and were held anyway (${k('kill')} times)${k('?') ? `; ${k('?')} too complex to settle` : ''}</div></div>
  </div>
  <div class="tablewrap" style="margin-top:12px"><table class="sortable">${HK_HEAD('<th>Player</th>')}<tbody>${hkRows(recs, r => r.p, p => `<td><b class="p-${p}">${p}</b></td>`)}${hkRows(recs, () => 'Both', () => '<td>Both</td>')}</tbody></table></div>
  <div class="controls" style="margin-top:12px"><b style="flex:1">By card</b><select id="hkWhoSel" onchange="hkWho(this.value)">${[['both', 'Both players'], ...PEOPLE.map(p => [p, p])].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
  <div class="tablewrap" id="hkCards">${hkCardTable('both')}</div>
  ${kills.length ? `<details style="margin-top:10px"><summary>The ${kills.length} times a legend kill was there and the card was held</summary><ul class="small">${kills.map(r => `<li>${sq(r)}: <b class="p-${r.p}">${r.p}</b> held ${cardSpan(r.card)} (${r.legs} enemy legend${r.legs > 1 ? 's' : ''} on the board)</li>`).join('')}</ul><p class="small muted">Each link opens the start of that turn on the Replay page with the goal set to summoning the card and destroying an enemy legend with it; "Show how" then gives one line that works. A kill can still have been the wrong play: it may have cost the task or the summon that mattered more that turn.</p></details>` : ''}
  <p class="small muted">"Discarded" means the card left the hand that turn without being summoned (the discard action or an effect). "Couldn't tell" means the search hit its limit (up to ${(H.limit / 1e6).toFixed(0)} million positions) before settling it. The solver's card readings are the checker's: see the Task checker page for its interpretations.</p>`;
}

/* ---- key cards by deck: a combined score built from the qualities that make a card "key" ---- */
const YOUR_KEY = ['Summoner', 'Ritual Master', 'Forest Ancient', 'Everfrost Sentinel', 'Demon of Greed', 'Possessed Summoner', 'Translocationist', 'Time Elemental'];
function keyCardScores(gs) {
  const pgs = playerGames(gs, 'both'), adj = adjustedValues(gs, 'both'), tc = turnCredit(gs, 'both'), fx = fxTotals(gs, 'both');
  const rows = [];
  for (const d of S.cards.decks) {
    const pool = pgs.filter(x => x.deck === d.name); if (!pool.length) continue;
    for (const c of d.cards) {
      const has = pool.filter(x => (x.g.summons[x.p] || []).includes(c.name)), t = tc.card[c.name] || { s: 0 }, f = fx[c.name] || new Array(9).fill(0), n = t.s || 1, w = withoutIt(c.name, pool);
      rows.push({ name: c.name, deck: d.name, pieces: (c.pattern || []).join('').replace(/[^12X]/g, '').length, play: has.length / pool.length, early: pool.filter(x => earlyOf(x).has(c.name)).length / Math.max(1, has.length), s: t.s,
        kv: (f[0] + 2 * f[1] + 3 * f[2]) / n, act: f[7] / n, placed: f[8] / n, upg: f[3] / n, conv: f[4] / n, taskTurn: t.s ? t.taskTurns / n : 0, wpa2: t.s ? 100 * t.wpa2 / n : 0, opp: t.oppD || 0, own: t.ownD || 0,
        adj: adj[c.name] ? adj[c.name].v : 0, without: w.d == null ? 0 : 100 * w.d, wn: w.nNot });
    }
  }
  const z = (k, sign = 1) => { const v = rows.map(r => r[k] || 0), m = avg(v), sd = Math.sqrt(avg(v.map(x => (x - m) ** 2))) || 1; rows.forEach(r => r['z_' + k] = sign * ((r[k] || 0) - m) / sd); };
  [['play', 1], ['early', 1], ['pieces', -1], ['kv', 1], ['act', 1], ['placed', 1], ['upg', 1], ['conv', 1], ['taskTurn', 1], ['wpa2', 1], ['opp', -1], ['own', 1], ['adj', 1], ['without', -1]].forEach(([k, s]) => z(k, s));
  for (const r of rows) {
    r.ease = (r.z_play + r.z_early + r.z_pieces) / 3;
    r.adds = Math.max(r.z_act, r.z_placed, r.z_upg, r.z_conv);
    r.disrupt = (r.z_kv + r.z_opp) / 2;
    r.payoff = (r.z_wpa2 + r.z_taskTurn + r.z_own) / 3;
    r.wins = (r.z_adj + r.z_without) / 2;
    r.key = .15 * r.ease + .2 * Math.max(r.adds, r.disrupt) + .35 * r.payoff + .3 * r.wins;
  }
  return rows;
}
function keyReasons(r) {
  const out = [];
  if (r.pieces <= 2) out.push(`${r.pieces}-piece pattern`);
  if (r.early >= .33) out.push(`an early summon ${pp(r.early)} of the time`);
  if (r.act >= .7) out.push(`${r.act.toFixed(1)} extra actions`);
  if (r.placed >= .8) out.push(`places ${r.placed.toFixed(1)} pieces`);
  if (r.upg >= .8) out.push(`${r.upg.toFixed(1)} upgrades`);
  if (r.conv >= .5) out.push(`converts ${r.conv.toFixed(1)}`);
  if (r.kv >= 2.5) out.push(`kill value ${r.kv.toFixed(1)}`);
  if (r.taskTurn >= .45) out.push(`task claimed on ${pp(r.taskTurn)} of its turns`);
  if (r.wpa2 >= 2) out.push(`${sgn(r.wpa2)} win chance over two turns`);
  if (r.opp <= -.25) out.push(`opponent's reply ${sgn(r.opp, 2)} pts`);
  if (r.own >= .3) out.push(`sets up your next turn (${sgn(r.own, 2)} pts)`);
  if (r.adj >= 5) out.push(`card value ${sgn(r.adj)}`);
  if (r.without <= -15 && r.wn >= 5) out.push(`${sgn(r.without, 0)} without it`);
  return out;
}
function keyCardsByDeckSection(gs) {
  const rows = keyCardScores(gs); if (!rows.length) return '';
  const bar = (v, lab) => { const w = Math.max(0, Math.min(100, 50 + v * 25)); return `<div class="kbar" title="${lab}: ${v >= 0 ? '+' : ''}${v.toFixed(2)} (0 = average card)"><span class="small muted">${lab}</span><div class="bar"><i style="width:${w}%"></i></div></div>`; };
  const decks = S.cards.decks.map(d => d.name).filter(d => rows.some(r => r.deck === d));
  const blocks = decks.map(d => {
    const rs = rows.filter(r => r.deck === d).sort((a, b) => b.key - a.key), top = rs.slice(0, 3), last = rs[rs.length - 1];
    return `<div class="panel kdeck"><h3 style="margin-top:0">${deckTag(d)}</h3>${top.map((r, i) => `<div class="krow"><div><b>${i + 1}. ${cardSpan(r.name)}</b>${YOUR_KEY.includes(r.name) ? ' <span class="tag" title="one of the cards Alex and Furf consider key">key card</span>' : ''}<div class="small">${keyReasons(r).join(' · ') || 'solid all round'}</div></div>
      <div class="kbars">${bar(r.ease, 'easy')}${bar(Math.max(r.adds, r.disrupt), r.adds >= r.disrupt ? 'adds' : 'disrupts')}${bar(r.payoff, 'pays off')}${bar(r.wins, 'wins')}</div></div>`).join('')}
      <p class="small muted" style="margin:6px 0 0">${rs.filter(r => YOUR_KEY.includes(r.name) && !top.includes(r)).map(r => `${cardSpan(r.name)} (key card) ranks ${rs.indexOf(r) + 1} of ${rs.length}.`).join(' ')} Lowest: ${cardSpan(last.name)}.</p></div>`;
  }).join('');
  return `<h2>Key cards by deck</h2>
  <p>A combined score for every deck card, built from what makes a card key: it's <b>easy</b> to get out (small pattern, played often and early), it <b>adds</b> resources (actions, placed pieces, upgrades, conversions) or <b>disrupts</b> (removal, holding back the opponent's next turn), it <b>pays off</b> (two-turn win chance, task turns, setting up your next turn), and it <b>wins</b> (card value, and how much worse you do without it). Payoff and winning count most. The bars show each part against the average card; hover a bar for the number.</p>
  <div class="grid g2">${blocks}</div>
  <p class="small muted">Every part of the score has wide ranges at this sample size, so cards close together can swap places as games are added. Cards tagged "key card" are the ones Alex and Furf consider key.</p>`;
}

function handSection(gs) {
  const G = gs.filter(g => g.hand); if (G.length < 20) return '';
  const pg = playerGames(G, 'both'), L = legendSet(), adj = adjustedValues(gs, 'both'), all = allCards();
  const H = x => x.g.hand[x.p] || [];
  // overall hand facts
  const deckDraws = pg.map(x => H(x).filter(h => !L.has(h[0]))), legDraws = pg.map(x => H(x).filter(h => L.has(h[0])));
  const dDrawn = avg(deckDraws.map(a => new Set(a.map(h => h[0])).size)), dPlayed = avg(deckDraws.map(a => a.filter(h => h[3] === 'p').length)), dStuck = avg(deckDraws.map(a => a.filter(h => h[3] === 'h').length));
  const lDrawn = avg(legDraws.map(a => a.length)), lPlayed = avg(legDraws.map(a => a.filter(h => h[3] === 'p').length));
  const exch = avg(pg.map(x => H(x).filter(h => h[3] === 'x').length));
  // opening-hand quality: average card value of the starting hand
  const val = n => adj[n] ? adj[n].v : 0;
  const scored = pg.map(x => ({ x, q: avg(H(x).filter(h => h[1] === 0).map(h => val(h[0]))) ?? 0, lq: sum(H(x).filter(h => h[1] === 0 && L.has(h[0])).map(h => val(h[0]))) })).sort((a, b) => a.q - b.q);
  const third = k => scored.slice(Math.floor(scored.length * k / 3), Math.floor(scored.length * (k + 1) / 3)).map(s => s.x);
  const oq = [0, 1, 2].map(k => { const r = cardRow(third(k)), [lo, hi] = wilson(r.w, r.n); return { x: ['Weakest third', 'Middle third', 'Strongest third'][k], v: r.wr, lo, hi, n: r.n, tip: `${r.n} player-games: won ${r.w} (expected ${pp(r.ew)})`, exp: r.ew }; });
  // legends drawn vs played
  const lb = [2, 3, 4, 5, 6, 7].map(k => { const sub = pg.filter(x => { const n = legDraws[pg.indexOf(x)].length; return k === 2 ? n <= 2 : k === 7 ? n >= 7 : n === k; }); const r = cardRow(sub), [lo, hi] = wilson(r.w, r.n); return { x: k === 2 ? '2 or fewer' : k === 7 ? '7+' : String(k), v: r.wr, lo, hi, n: r.n, tip: `${r.n} player-games: won ${r.w} (expected ${pp(r.ew)})` }; });
  const ls = [0, 1, 2, 3].map(k => { const sub = pg.filter(x => { const n = legDraws[pg.indexOf(x)].filter(h => h[3] === 'p').length; return k === 3 ? n >= 3 : n === k; }); const r = cardRow(sub); return `${k === 3 ? '3+' : k}: ${pp(r.wr)}`; }).join(', ');
  // cards most often stuck (deck cards drawn in 15+ games)
  const cardStuck = all.filter(c => c.deck !== 'Legends').map(c => { const d = pg.filter(x => x.deck === c.deck && H(x).some(h => h[0] === c.name)); const st = d.filter(x => !H(x).some(h => h[0] === c.name && h[3] === 'p')); return { c, n: d.length, r: d.length ? st.length / d.length : 0 }; }).filter(o => o.n >= 15).sort((a, b) => b.r - a.r);
  const thrown = {}; for (const x of pg) for (const h of H(x)) if (h[3] === 'x' || h[3] === 'r') thrown[h[0]] = (thrown[h[0]] || 0) + 1;
  const topThrown = Object.entries(thrown).sort((a, b) => b[1] - a[1]).slice(0, 6);
  // your key cards: not drawn vs drawn-but-stuck
  const keyRows = YOUR_KEY.filter(n => n !== 'Time Elemental').map(n => { const c = all.find(x => x.name === n); if (!c) return ''; const pool = pg.filter(x => x.deck === c.deck), inst = x => H(x).filter(h => h[0] === n), drawn = pool.filter(x => inst(x).length);
    const nd = stratDiff(pool, x => inst(x).length > 0), sd = stratDiff(drawn, x => inst(x).some(h => h[3] === 'p')), op = stratDiff(pool, x => inst(x).some(h => h[1] === 0));
    return `<tr><td>${cardSpan(n)}</td><td>${deckTag(c.deck)}</td>${diffCell(nd, 'nF', 'g', true)}${numCell(drawn.length ? drawn.filter(x => !inst(x).some(h => h[3] === 'p')).length / drawn.length : null, drawn.length ? pct(drawn.filter(x => !inst(x).some(h => h[3] === 'p')).length, drawn.length) : '–')}${diffCell(sd, 'nF', 'g', true)}${diffCell(op, 'nT')}</tr>`; }).join('');
  return `<h2>Draws and hands</h2>
  <p>Games imported with BGA's full data (${G.length} so far) record every card each player drew, when, and what happened to it, which separates <i>never drawing</i> a card (pure luck) from <i>drawing it and not getting it out</i>.</p>
  <div class="grid g4">
    <div class="kpi"><div class="v">${dDrawn.toFixed(1)}</div><div class="l">of your 18 deck cards drawn in a typical game; ${dPlayed.toFixed(1)} played, ${dStuck.toFixed(1)} still in hand at the end</div></div>
    <div class="kpi"><div class="v">${lDrawn.toFixed(1)}</div><div class="l">legends drawn per game, of which ${lPlayed.toFixed(1)} summoned (${pct(Math.round(lPlayed * 100), Math.round(lDrawn * 100))})</div></div>
    <div class="kpi"><div class="v">${exch.toFixed(2)}</div><div class="l">cards thrown away in exchanges per game</div></div>
    <div class="kpi"><div class="v">${pp(oq[2].v)} / ${pp(oq[0].v)}</div><div class="l">win % with the strongest vs weakest third of starting hands (by card value)</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div><h3>Does the starting hand matter?</h3>${svgColumns(oq, { label: 'starting hands, ranked by the average value of their cards', W: 470 })}<p class="small">Starting hands are split into thirds by the average Adj. value of the cards in them. ${Math.abs(oq[2].v - oq[0].v) < .1 ? 'The gap is small: a bad starting hand is very recoverable.' : `The best third wins ${Math.round(100 * (oq[2].v - oq[0].v))} more games in every 100 than the worst third, so the opening draw does matter.`}</p></div>
    <div><h3>Legends drawn</h3>${svgColumns(lb, { label: 'legends drawn in the game', W: 470 })}<p class="small">Win rate by how many legend cards a player drew (two come in the starting hand). Drawing more of them goes with winning more (${pp(lb[0].v)} with 2 or fewer, ${pp(lb[lb.length - 1].v)} with 7+), though partly because longer, better games draw more cards. What matters most is getting them out. Only about ${pct(Math.round(lPlayed * 100), Math.round(lDrawn * 100))} of drawn legends are ever summoned, and win % by legends <i>summoned</i> is ${ls}.</p></div>
  </div>
  <ul class="luck">
    <li><b>Most of your deck turns up.</b> With about ${dDrawn.toFixed(0)} of 18 cards drawn, a given card is missing from only around ${pct(Math.round((18 - dDrawn) * 10), 180)} of games, so "never drew it" samples are small for every deck card. The bigger difference between games is what you <i>can't get out</i>.</li>
    <li><b>Cards most often stuck in hand</b> (drawn but never played): ${cardStuck.slice(0, 6).map(o => `${cardSpan(o.c.name)} (${pp(o.r)})`).join(', ')}. Least often: ${cardStuck.slice(-4).reverse().map(o => `${cardSpan(o.c.name)} (${pp(o.r)})`).join(', ')}.</li>
    <li><b>What gets exchanged away</b> most: ${topThrown.map(([k, v]) => `${cardSpan(k)} (${v})`).join(', ')}.</li>
  </ul>
  <h3>Key cards: missing vs stuck</h3>
  <p class="small">Does it cost more to never draw a key card, or to draw it and not get it out? Negative = worse; the number after each range is how many games it rests on.</p>
  <div class="tablewrap"><table class="sortable"><thead><tr><th data-help="Card">Card</th><th data-help="Deck">Deck</th><th class="num" data-help="Not drawn">Not drawn</th><th class="num" data-help="Stuck">Stuck</th><th class="num" data-help="Stuck lift">Stuck lift</th><th class="num" data-help="Opening lift">Opening lift</th></tr></thead><tbody>${keyRows}</tbody></table></div>
  <p class="small muted">Per-card versions are on the Stats page, in the "Draws &amp; hand" view of the <a href="#/stats/creatures">Creatures</a> and <a href="#/stats/legends">Legends</a> tables.</p>`;
}

function undoSection(gs) {
  const G = gs.filter(g => g.undos && g.undo_seq && g.turn_seq && PEOPLE.includes(g.winner)); if (G.length < 20) return '';
  const tv = taskPts(), pg = playerGames(G, 'both');
  const ownTurns = (g, p) => [...g.turn_seq].filter(c => c.toUpperCase() === p[0]).length;
  const rate = x => x.g.undos[x.p] / Math.max(1, ownTurns(x.g, x.p));
  // per player
  const per = PEOPLE.map(p => { const mine = pg.filter(x => x.p === p); return { p, perGame: avg(mine.map(x => x.g.undos[p])), perTurn: sum(mine.map(x => x.g.undos[p])) / sum(mine.map(x => ownTurns(x.g, p))), max: Math.max(...mine.map(x => x.g.undos[p])) }; });
  // tertiles within each player (so one player's habit doesn't masquerade as an effect)
  const tert = [0, 1, 2].map(k => { const sub = PEOPLE.flatMap(p => { const m = pg.filter(x => x.p === p).sort((a, b) => rate(a) - rate(b)); return m.slice(Math.floor(m.length * k / 3), Math.floor(m.length * (k + 1) / 3)); }); const r = cardRow(sub), [lo, hi] = wilson(r.w, r.n); return { x: ['Fewest undos', 'Middle', 'Most undos'][k], v: r.wr, lo, hi, n: r.n, tip: `${r.n} player-games: won ${r.w}, expected ${pp(r.ew)}`, r }; });
  const more = G.filter(g => g.undos.Alex !== g.undos.Furf), moreW = more.filter(g => g.undos[g.winner] > g.undos[other(g.winner)]).length;
  // undos per turn by standing at the start of the turn, and by stage of the game
  const st = { ahead: [0, 0], level: [0, 0], behind: [0, 0] }, stage = [[0, 0], [0, 0], [0, 0]];
  for (const g of G) {
    const S2 = turnStates(g, tv), n = S2.length;
    S2.forEach((s, i) => { const u = g.undo_seq[i] || 0, lead = (s.p === 'Alex' ? 1 : -1) * s.leadBefore, k = lead > 0 ? 'ahead' : lead < 0 ? 'behind' : 'level'; st[k][0] += u; st[k][1]++; const ph = Math.min(2, Math.floor(3 * i / n)); stage[ph][0] += u; stage[ph][1]++; });
  }
  const r2 = a => (a[0] / Math.max(1, a[1])).toFixed(1);
  const trend = tert[2].r.wr - tert[2].r.ew - (tert[0].r.wr - tert[0].r.ew);
  return `<h2>Undos</h2>
  <p>BGA lets you undo freely until you end your turn; its take-back records (in the ${G.length} games imported with full data) count every single-step undo.</p>
  <div class="grid g4">
    ${per.map(x => `<div class="kpi"><div class="v p-${x.p}">${x.perGame.toFixed(0)}</div><div class="l">undos per game, ${x.p} (${x.perTurn.toFixed(1)} per turn; most in one game ${x.max})</div></div>`).join('')}
    <div class="kpi"><div class="v">${pct(moreW, more.length)}</div><div class="l">of games won by whoever undid more (${moreW}/${more.length})</div></div>
    <div class="kpi"><div class="v">${r2(st.behind)} / ${r2(st.ahead)}</div><div class="l">undos per turn when behind / when ahead (level: ${r2(st.level)})</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div>${svgColumns(tert, { label: "each player's games, split by how much they undid (per turn)", W: 470 })}</div>
    <div><ul class="luck">
      <li><b>${trend <= -.05 ? 'Heavy-undo games go worse.' : trend >= .05 ? 'Heavy-undo games go better.' : 'Undoing more or less makes little difference.'}</b> Splitting each player's own games into thirds by undo rate, win % against expected goes from ${sgn(100 * (tert[0].r.wr - tert[0].r.ew), 0)} (fewest) to ${sgn(100 * (tert[2].r.wr - tert[2].r.ew), 0)} (most).</li>
      <li><b>Cause or effect?</b> Unclear. Being behind barely changes how much players undo (${r2(st.behind)} a turn when behind, ${r2(st.ahead)} when ahead); the big driver is the stage of the game (${stage.map(r2).join(' → ')} per turn across the early, middle and late game) as boards fill up and turns get bigger. So heavy-undo games are partly long, tangled games, and that isn't the same as undoing causing losses.</li>
      <li><b>Style:</b> ${per[0].perTurn > per[1].perTurn ? per[0].p : per[1].p} undoes about ${(Math.max(per[0].perTurn, per[1].perTurn) / Math.min(per[0].perTurn, per[1].perTurn)).toFixed(1)}× as often as ${per[0].perTurn > per[1].perTurn ? per[1].p : per[0].p} per turn, a difference in habit; the thirds above are split within each player's own games, so it doesn't explain the trend.</li>
    </ul></div>
  </div>`;
}

/* Openings: where the first pieces go, discarding in the first turns, how soon the first summon comes, and the early board.
   Uses g.opening (derive.js, games with BGA's full data). Win rates are compared with each player's expected rate for that deck. */
function openingSection(gs) {
  const G = gs.filter(g => g.opening && g.first); if (G.length < 30) return '';
  const pg = playerGames(G, 'both'), op = x => x.g.opening[x.p];
  const col = (x, sub, tip) => { const r = cardRow(sub), [lo, hi] = wilson(r.w, r.n); return { x, v: r.wr || 0, lo, hi, n: r.n, r, tip: `${tip || x}: won ${r.w} of ${r.n} (95% range ${Math.round(100 * lo)}–${Math.round(100 * hi)}%; ${r.n ? pp(r.ew) : '–'} expected from the player and deck)` }; };
  const vs = c => c.r.n ? `${sgn(100 * (c.r.wr - c.r.ew), 0)} against expected` : '–';
  const w = c => `${pp(c.v)} (${c.r.w} of ${c.r.n})`;
  // 1. Going second: how close the first piece went to the first player's pieces
  const sec = pg.filter(x => x.g.first !== x.p && op(x).d != null);
  const near = [col('Touching', sec.filter(x => op(x).d === 1)), col('2 squares away', sec.filter(x => op(x).d === 2)), col('3 or more', sec.filter(x => op(x).d >= 3))];
  const adjBy = PEOPLE.map(p => [p, col(p, sec.filter(x => x.p === p && op(x).d === 1)), col(p, sec.filter(x => x.p === p && op(x).d > 1))]);
  const early = (g, p) => (g.summon_turn[p] || []).filter(t => t <= 3).length;
  const oppEarly = k => avg(sec.filter(x => k ? op(x).d === 1 : op(x).d > 1).map(x => early(x.g, other(x.p))));
  // 2. Centre or edge (distance of the first piece from the centre square)
  const cd = x => { const s = op(x).sq; return s ? Math.max(Math.abs(s[0] - 5), Math.abs(s[1] - 5)) : null; };
  const cen = [col('Centre or next to it', pg.filter(x => cd(x) != null && cd(x) <= 1)), col('2 away', pg.filter(x => cd(x) === 2)), col('3 or more away', pg.filter(x => cd(x) >= 3))];
  // 3. Discarding in the first 3 turns, by how hard the opening hand was (fewest pieces any of its beings needs)
  const pat = Object.fromEntries(allCards().filter(c => c.pattern && c.deck !== 'Legends').map(c => [c.name, [...c.pattern.join('')].filter(ch => ch === '1' || ch === 'X' || ch === 'Y').length]));
  const need = x => { const h = (x.g.hand && x.g.hand[x.p] || []).filter(c => c[1] === 0 && pat[c[0]] != null).map(c => pat[c[0]]); return h.length ? Math.min(...h) : null; };
  const disc = x => op(x).disc.some(t => t <= 3);
  const hp = pg.filter(x => need(x) != null), hard = x => need(x) >= 4;
  const dsc = [col('Kept', pg.filter(x => !disc(x)), 'Kept their cards'), col('Discarded', pg.filter(disc), 'Used the discard action in their first 3 turns'),
    col('Hard, kept', hp.filter(x => hard(x) && !disc(x)), 'Hard opening hand (every being needs 4+ pieces), kept'), col('Hard, discarded', hp.filter(x => hard(x) && disc(x)), 'Hard opening hand, discarded')];
  const first1 = pg.filter(x => x.g.first === x.p && op(x).disc.includes(1)), f1 = col('', first1);
  const fs = x => (x.g.summon_turn[x.p] || [])[0];
  const fsAvg = f => { const a = hp.filter(f).map(fs).filter(t => t != null); return a.length ? avg(a).toFixed(1) : '–'; };
  const rateP = p => pct(pg.filter(x => x.p === p && disc(x)).length, pg.filter(x => x.p === p).length);
  // 4. How soon the first summon came, and summons in the first 3 turns
  const sumT = [col('Turn 2 or earlier', pg.filter(x => fs(x) != null && fs(x) <= 2)), col('Turn 3', pg.filter(x => fs(x) === 3)), col('Turn 4', pg.filter(x => fs(x) === 4)), col('Turn 5 or later', pg.filter(x => fs(x) == null || fs(x) >= 5))];
  const sum3 = [0, 1, 2, 3].map(k => col(k === 3 ? '3 or more' : String(k), pg.filter(x => k === 3 ? early(x.g, x.p) >= 3 : early(x.g, x.p) === k)));
  // 5. The board after round 3 (6 turns)
  const L3 = pg.filter(x => op(x).lead3), ld = x => op(x).lead3[0];
  const lead = [col('2+ behind', L3.filter(x => ld(x) <= -2)), col('1 behind', L3.filter(x => ld(x) === -1)), col('Level', L3.filter(x => ld(x) === 0)), col('1 ahead', L3.filter(x => ld(x) === 1)), col('2+ ahead', L3.filter(x => ld(x) >= 2))];
  const firstLead = avg(L3.filter(x => x.g.first === x.p).map(ld)), fw = G.filter(g => g.first === g.winner).length;
  const nearGap = near[0].v - avg([near[1], near[2]].filter(c => c.n).map(c => c.v));
  return `<h2>Openings</h2>
  <p>The first few turns of the ${G.length} games imported with BGA's full data. Each bar is a win rate with its 95% range; hover for the count and the rate expected from the player and their deck, which takes out who was playing and with what. These are patterns in past games, not proof that a choice causes the result, and the ranges are wide.</p>
  <h3>Going second: near the opponent or far away?</h3>
  <div class="grid g2"><div>${svgColumns(near, { label: "second player's first piece: distance to the nearest piece of the first player", W: 470 })}</div>
  <div><ul class="luck">
    <li><b>${nearGap >= .08 ? 'Opening right next to the first player pays.' : nearGap <= -.08 ? 'Keeping your distance does better.' : 'Distance makes little difference.'}</b> Going second, a first piece touching the opponent's won ${w(near[0])}, ${vs(near[0])}; 2 squares away ${w(near[1])}; 3 or more ${w(near[2])}.</li>
    <li><b>Both players:</b> ${adjBy.map(([p, a, b]) => `${p} ${pp(a.v)} touching against ${pp(b.v)} further away`).join('; ')}.</li>
    <li><b>Why it might work:</b> when the second player opens touching, the first player gets ${oppEarly(1).toFixed(1)} summons out in their first 3 turns, against ${oppEarly(0).toFixed(1)} otherwise. Crowding their first pieces seems to get in the way of their patterns.</li>
  </ul></div></div>
  <h3>Centre or edge?</h3>
  <div class="grid g2"><div>${svgColumns(cen, { label: 'first piece: distance from the centre square (both players)', W: 470 })}</div>
  <div><ul class="luck"><li><b>${cen[2].v < cen[0].v - .08 ? 'A slight lean toward the centre.' : 'No clear difference.'}</b> First pieces on or next to the centre won ${w(cen[0])}, 2 away ${w(cen[1])}, 3 or more away ${w(cen[2])}. Few openings go far out, so the last bar is the least certain.</li></ul></div></div>
  <h3>Discarding a tough hand</h3>
  <div class="grid g2"><div>${svgColumns(dsc, { label: 'discard action in the first 3 turns (hard: every being needs 4+ pieces)', W: 470 })}</div>
  <div><ul class="luck">
    <li><b>${Math.abs(dsc[1].v - dsc[0].v) < .06 ? 'Roughly break-even.' : dsc[1].v > dsc[0].v ? 'Discarding has done a little better.' : 'Discarding has done a little worse.'}</b> Players who discarded in their first 3 turns won ${w(dsc[1])} (${vs(dsc[1])}); those who kept won ${w(dsc[0])} (${vs(dsc[0])}).</li>
    <li><b>Hard hands:</b> discarding won ${w(dsc[3])}, keeping ${w(dsc[2])}. Discarders got their first summon out on their own turn ${fsAvg(x => hard(x) && disc(x))} on average, keepers on turn ${fsAvg(x => hard(x) && !disc(x))}, so the action spent seems to be won back.</li>
    <li><b>Discarding on the very first turn</b> as first player costs the whole turn; it still won ${w(f1)}.</li>
    <li><b>Habit:</b> Alex discards early in ${rateP('Alex')} of games, Furf in ${rateP('Furf')}.</li>
  </ul></div></div>
  <h3>Summon early</h3>
  <div class="grid g2"><div>${svgColumns(sumT, { label: 'own turn of the first summon', W: 470 })}</div><div>${svgColumns(sum3, { label: 'summons in the first 3 own turns', W: 470 })}</div></div>
  <p class="small">The first summon matters more than anything else in the opening: on turn 2 or earlier ${w(sumT[0])}, turn 4 ${w(sumT[2])}, turn 5 or later ${w(sumT[3])}. Part of this is the luck of the draw, since an early summon needs a being whose pattern fits.</p>
  <h3>The board after round 3</h3>
  <div class="grid g2"><div>${svgColumns(lead, { label: 'your pieces minus the opponent\'s after both players have had 3 turns', W: 470 })}</div>
  <div><ul class="luck">
    <li><b>Going first:</b> the first player won ${fw} of ${G.length} games (${pct(fw, G.length)}), with no measurable advantage.</li>
    <li><b>A small early deficit is normal for the first player:</b> they have one action less, and after round 3 they average ${sgn(firstLead)} pieces against the second player, yet win as often. Beyond that, each extra piece on the board helps a little.</li>
  </ul></div></div>`;
}

function pageAnalysis() {
  const allG = S.games.filter(g => PEOPLE.includes(g.winner));
  const gs = cleanGames(S.games.filter(g => g.type === 'bga' && g.summons && PEOPLE.includes(g.winner)));
  const pg = playerGames(gs, 'both'), adj = adjustedValues(gs, 'both'), ctl = adj._controls || {}, tc = turnCredit(gs, 'both'), fx = fxTotals(gs, 'both');
  const L = legendSet(), cards = allCards();
  const stat = c => { const has = pg.filter(x => (x.g.summons[x.p] || []).includes(c.name) && (c.deck === 'Legends' || x.deck === c.deck)); const r = cardRow(has); const t = tc.card[c.name] || { s: 0, wpa: 0, taskPts: 0 }; const f = fx[c.name] || [0, 0, 0, 0, 0, 0, 0, 0];
    return { ...c, r, a: adj[c.name], wpa: t.s ? 100 * t.wpa / t.s : null, s: t.s, kv: t.s ? (f[0] + 2 * f[1] + 3 * f[2]) / t.s : null }; };
  const st = cards.map(stat).filter(c => c.a && c.r.n >= 5);
  const byAdj = [...st].sort((a, b) => b.a.v - a.a.v);
  const clear = byAdj.filter(c => c.a.v - c.a.ci > 0 || c.a.v + c.a.ci < 0);
  const creatures = byAdj.filter(c => c.deck !== 'Legends');
  const legends = byAdj.filter(c => c.deck === 'Legends');
  const z = st.filter(c => c.r.n >= 10 && c.r.sd > 0).map(c => (c.r.wr - c.r.ew) / (c.r.sd / c.r.n));
  const zsd = Math.sqrt(avg(z.map(v => v * v)));
  const names = a => { const x = a.map(c => cardSpan(c.name)); return x.length < 2 ? x.join('') : x.slice(0, -1).join(', ') + ' and ' + x[x.length - 1]; };
  const n = allG.length, aw = allG.filter(g => g.winner === 'Alex').length, sdW = Math.sqrt(n) / 2;
  const fg = allG.filter(g => g.first), fw = fg.filter(g => g.first === g.winner).length, fci = wilson(fw, fg.length);
  const con = allG.filter(g => g.ended_by === 'concession').length;
  // decks: win % as deck and against deck
  const deckW = DECKS.map(d => { const as = [], vs = []; for (const g of allG) if (g.decks) for (const p of PEOPLE) { if (fam(g.decks[p]) === d) as.push(g.winner === p); if (fam(g.decks[other(p)]) === d && fam(g.decks[p]) !== d) vs.push(g.winner === p); } const w = as.filter(Boolean).length, v = vs.filter(Boolean).length; return { d, w, n: as.length, vw: v, vn: vs.length }; });
  const deckBars = deckW.map(x => { const [lo, hi] = wilson(x.w, x.n); return { label: x.d, v: x.n ? x.w / x.n : 0, lo, hi, color: `var(--${x.d})`, tip: `${x.d}: won ${x.w} of ${x.n} games (95% range ${Math.round(lo * 100)}–${Math.round(hi * 100)}%)` }; });
  const vsBars = deckW.map(x => { const [lo, hi] = wilson(x.vw, x.vn); return { label: 'vs ' + x.d, v: x.vn ? x.vw / x.vn : 0, lo, hi, color: `var(--${x.d})`, tip: `Facing ${x.d}: won ${x.vw} of ${x.vn} (95% range ${Math.round(lo * 100)}–${Math.round(hi * 100)}%)` }; });
  // legends advantage
  const lc = (g, p) => (g.summons[p] || []).filter(c => L.has(c)).length;
  const ld = [-3, -2, -1, 0, 1, 2, 3].map(k => { const sub = pg.filter(x => { const d = lc(x.g, x.p) - lc(x.g, other(x.p)); return k === -3 ? d <= -3 : k === 3 ? d >= 3 : d === k; }); const w = sum(sub.map(x => x.win)); const [lo, hi] = wilson(w, sub.length); return { x: (k > 0 ? '+' : '') + k + (Math.abs(k) === 3 ? (k > 0 ? ' or more' : ' or fewer') : ''), v: sub.length ? w / sub.length : 0, lo, hi, n: sub.length, tip: `${sub.length} player-games, won ${w}` }; });
  const lcount = [0, 1, 2, 3].map(k => { const sub = pg.filter(x => k === 3 ? lc(x.g, x.p) >= 3 : lc(x.g, x.p) === k); return { k, r: cardRow(sub) }; });
  // task points lead at the end
  const tv = taskPts(), tp = (g, p) => sum((g.tasks[p] || []).map(t => tv[t] || 0));
  // flares
  const used = x => { const f = x.g.flares && x.g.flares[x.p]; return f ? f.upper + f.lower + f.both : 0; };
  const fl0 = cardRow(pg.filter(x => used(x) <= 1)), fl3 = cardRow(pg.filter(x => used(x) >= 3));
  // cards played
  const playedFrac = avg(pg.map(x => new Set((x.g.summons[x.p] || []).filter(c => !L.has(c))).size));
  const wpaTop = cards.map(stat).filter(c => c.s >= 15 && c.wpa != null && c.deck !== 'Legends').sort((a, b) => b.wpa - a.wpa);
  const kvTop = cards.map(stat).filter(c => c.s >= 15 && c.kv != null && c.deck !== 'Legends').sort((a, b) => b.kv - a.kv);
  const pick = (a, k) => a.slice(0, k);
  const deckBest = DECKS.map(d => { const c = creatures.filter(x => x.deck === d); return c.length ? `<tr><td>${deckTag(d)}</td><td>${names(pick(c, 3))}</td><td>${names(c.slice(-2).reverse())}</td></tr>` : ''; }).join('');
  const te = tc.te;
  const forestItems = [...pick(byAdj, 12), ...byAdj.slice(-8)].map(c => ({ name: c.name, deck: c.deck, v: c.a.v, ci: c.a.ci, n: c.r.n }));
  // per player
  const perP = PEOPLE.map(p => {
    const a = adjustedValues(gs, p), pgp = playerGames(gs, p);
    const rows = cards.map(c => { const has = pgp.filter(x => (x.g.summons[x.p] || []).includes(c.name) && (c.deck === 'Legends' || x.deck === c.deck)); return { ...c, r: cardRow(has), a: a[c.name] }; }).filter(c => c.a && c.r.n >= 5).sort((x, y) => y.a.v - x.a.v);
    return { p, rows, by: Object.fromEntries(rows.map(c => [c.name, c])) };
  });
  const diff = cards.map(c => { const A = perP[0].by[c.name], F = perP[1].by[c.name]; if (!A || !F) return null; return { name: c.name, deck: c.deck, d: A.a.v - F.a.v, ci: Math.sqrt(A.a.ci ** 2 + F.a.ci ** 2), A, F }; }).filter(Boolean).sort((x, y) => y.d - x.d);
  const pRow = c => `<tr><td>${cardSpan(c.name)}</td><td>${c.deck === 'Legends' ? '<span class="tag">Legend</span>' : deckTag(c.deck)}</td><td class="num">${c.r.n}</td><td class="num">${pp(c.r.wr)} <span class="pm">exp ${pp(c.r.ew)}</span></td><td class="num ${c.a.v - c.a.ci > 0 ? 'up' : c.a.v + c.a.ci < 0 ? 'down' : ''}">${sgn(c.a.v)} ${pm(c.a.ci.toFixed(0))}</td></tr>`;
  const pTable = (p, list) => `<div class="tablewrap" style="max-height:none"><table class="sortable"><thead><tr><th data-help="Card">Card</th><th data-help="Deck">Deck</th><th class="num" data-help="Games" data-tip="${p}'s games with it">Games</th><th class="num" data-help="Win %" data-tip="${p}'s win % with it, and expected">Win %</th><th class="num" data-help="Adj. value" data-tip="for ${p} only">Adj. value</th></tr></thead><tbody>${list.map(pRow).join('')}</tbody></table></div>`;
  const perPlayerHTML = `<h2>Which cards work for whom</h2>
  <p>The same model run separately for each player, so it asks "when <i>Alex</i> plays this card, does <i>Alex</i> win more?" and likewise for Furf. Each player has only ${gs.length} games of data, so these ranges are wider (about ±${Math.round(avg(perP[0].rows.map(c => c.a.ci)))}); read them as tendencies in how each plays.</p>
  <div class="grid g2">${perP.map(({ p, rows }) => `<div><h3 class="p-${p}">${p}: works best</h3>${pTable(p, rows.slice(0, 8))}<h3 class="p-${p}">${p}: works worst</h3>${pTable(p, rows.slice(-5).reverse())}</div>`).join('')}</div>
  <h3>Where Alex and Furf differ most</h3>
  <p>Cards one player gets clearly more out of than the other (difference in Adj. value). A big gap can mean a different way of using the card, or just luck: even the largest gaps here come with ranges of about ±${Math.round(avg(diff.map(x => x.ci)))}.</p>
  <div class="grid g2">
    <div><p class="small muted">Better for Alex than for Furf:</p><table><tbody>${diff.slice(0, 6).map(x => `<tr><td>${cardSpan(x.name)}</td><td class="num">${sgn(x.d)} <span class="pm">Alex ${sgn(x.A.a.v)} vs Furf ${sgn(x.F.a.v)}</span></td></tr>`).join('')}</tbody></table></div>
    <div><p class="small muted">Better for Furf than for Alex:</p><table><tbody>${diff.slice(-6).reverse().map(x => `<tr><td>${cardSpan(x.name)}</td><td class="num">${sgn(-x.d)} <span class="pm">Furf ${sgn(x.F.a.v)} vs Alex ${sgn(x.A.a.v)}</span></td></tr>`).join('')}</tbody></table></div>
  </div>
  <p class="small muted">Only cards each player has played in at least 5 games are compared. For full per-player tables, pick a player in the "Both players" box on the <a href="#/stats/creatures">Stats page</a>.</p>
  <h3>Every card, Alex vs Furf</h3>
  <div class="controls" style="margin:6px 0"><span class="small muted" style="flex:1">Right of the centre line: the card does more for Alex than for Furf. Left: more for Furf. The grey bar is the 95% range; names in bold are clear of the centre line. Hover a row for both players' numbers.</span>
    <select id="dvd">${[['', 'All cards'], ...DECKS.map(d => [d, d]), ['Legends', 'Legends']].map(([v, l]) => `<option value="${v}" ${v === store.get('tk-dvd', '') ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="dvs">${[['diff', 'Sort by difference'], ['deck', 'Group by deck']].map(([v, l]) => `<option value="${v}" ${v === store.get('tk-dvs', 'diff') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
  <div class="panel">${(() => {
    const f = store.get('tk-dvd', ''), so = store.get('tk-dvs', 'diff'), order = [...DECKS, 'Legends'];
    let list = diff.filter(x => !f || x.deck === f);
    if (so === 'deck') list = [...list].sort((a, b) => order.indexOf(a.deck) - order.indexOf(b.deck) || b.d - a.d);
    if (!list.length) return '<p class="muted small">No cards that both players have played in 5+ games.</p>';
    const lim = Math.max(30, Math.ceil(Math.max(...list.map(x => Math.abs(x.d) + x.ci)) / 10) * 10);
    return svgForest(list.map(x => ({ name: x.name, deck: x.deck, v: x.d, ci: x.ci, tip: `${x.name}: ${sgn(x.d)} ±${x.ci.toFixed(0)} for Alex vs Furf. Alex ${sgn(x.A.a.v)} (${x.A.r.n} games, won ${pp(x.A.r.wr)}), Furf ${sgn(x.F.a.v)} (${x.F.r.n} games, won ${pp(x.F.r.wr)})` })), { min: -Math.min(lim, 60), max: Math.min(lim, 60), leftLabel: 'better for Furf', rightLabel: 'better for Alex', rowH: 20, axis: 'difference in wins per 100 games with the card' });
  })()}<p class="small muted">${diff.length} cards. The difference is Alex's Adj. value minus Furf's: +10 means the card is worth about 10 more wins in every 100 games to Alex than to Furf. Dot colour = deck (orange = legend).</p></div>`;
  // Chapters: one shown at a time, chosen by #/analysis/<id>, with a contents bar and a link to the next chapter.
  const chapters = [
    ['summary', 'Summary', 'What decides games, in brief.', () => `  <div class="callout">${aw > n - aw ? `Alex leads ${aw}–${n - aw}` : aw < n - aw ? `Furf leads ${n - aw}–${aw}` : `The record is level at ${aw}–${n - aw}`}${Math.abs(aw - n / 2) <= 2 * sdW ? `, within what chance alone produces over ${n} games` : ` over ${n} games, more than chance alone usually produces`}. Going first ${Math.abs(fw / Math.max(1, fg.length) - .5) < .05 ? 'makes no measurable difference' : `wins ${pct(fw, fg.length)} of the time, within the range of chance`}. <b>Legends matter most</b>: whoever gets more of them out usually wins${legends.some(c => c.a.v - c.a.ci > 0) ? `, and ${names(legends.filter(c => c.a.v - c.a.ci > 0))} ${legends.filter(c => c.a.v - c.a.ci > 0).length === 1 ? 'is the only card' : 'are the only cards'} whose effect on winning is clear of chance` : ''}. Differences between ordinary deck cards are still within what luck alone would produce, so card rankings are best read as tendencies.</div>
  <h2>What decides games</h2>
  <div style="max-width:760px"><h3>Legend advantage</h3>${svgColumns(ld, { label: 'your legends minus your opponent\'s, in a game', W: 700 })}<p class="small">Getting one more legend out than your opponent takes you from about ${pp(ld[3].v)} to ${pp(ld[4].v)}; with no legend at all you win ${pp(lcount[0].r.wr)} of the time. Part of this is the luck of the legend draw, but each legend still needs its pattern built.</p></div>
  <h3>Decks</h3>
  <div class="grid g2"><div><p class="small muted">Win % when playing each deck (both players):</p>${svgBars(deckBars, { W: 470 })}</div><div><p class="small muted">Win % when facing each deck:</p>${svgBars(vsBars, { W: 470 })}</div></div>
  <p class="small">Some deck differences look large, but almost every range overlaps 50%, and once players and cards are accounted for no deck is clearly stronger. ${(() => { const v = deckW.filter(x => x.vn >= 15).map(x => ({ d: x.d, r: x.vw / x.vn })).sort((a, b) => b.r - a.r); return v.length > 1 ? `The clearest pattern is the opposing deck: players do best against ${v[0].d} (${pp(v[0].r)}) and worst against ${v[v.length - 1].d} (${pp(v[v.length - 1].r)}).` : ''; })()}</p>

`],
    ['cards', 'Card rankings', 'Which cards go with winning, and which shape the board.', () => `<h2>Best and worst cards</h2>
  <p>Cards are ranked by <b>Adj. value</b>: the change in win chance that goes with playing the card, once the player, both decks, who went first, game length and every other card played are taken into account. The dot is the estimate and the grey line its 95% range. Names in bold have their whole range on one side of zero.</p>
  <div class="panel">${svgForest(forestItems)}<p class="small muted">Top 12 and bottom 8 of ${byAdj.length} cards with at least 5 games. Dot colour = deck (orange = legend). Hover a row for the numbers.</p></div>
  <div class="grid g2">
    <div><h3>Top of the ranking</h3><p><b>Legends:</b> ${names(pick(legends, 4))}. ${names(pick(legends, 2))} rank highest.</p><p><b>Deck cards:</b> ${names(pick(creatures, 6))}.</p></div>
    <div><h3>Bottom of the ranking</h3><p><b>Legends:</b> ${names(legends.slice(-3).reverse())} come out roughly break-even.</p><p><b>Deck cards:</b> ${names(creatures.slice(-6).reverse())}.</p></div>
  </div>
  <h3>Best and worst within each deck</h3>
  <table><thead><tr><th>Deck</th><th>Highest Adj. value</th><th>Lowest Adj. value</th></tr></thead><tbody>${deckBest}</tbody></table>
  <p class="small muted">Within a deck the gaps are a few points against ranges of about ±${Math.round(avg(creatures.map(c => c.a.ci)))}, so these lists can reshuffle as games come in.</p>

  <h2>Cards with the most impact on the board</h2>
  <p>These measures count every summon rather than every game, so they rest on thousands of data points and are much steadier than win rates.</p>
  <div class="grid g2">
    <div class="panel"><h3 style="margin-top:0">Turn swingers (WPA)</h3><p>Cards summoned on turns that move the win chance most, mostly by completing tasks: ${names(pick(wpaTop, 6))}. At the bottom: ${names(wpaTop.slice(-4).reverse())}.</p></div>
    <div class="panel"><h3 style="margin-top:0">Removal (kill value per summon)</h3><p>The heaviest hitters among deck cards: ${names(pick(kvTop, 6))}. Legends hit harder still (${cardSpan('Storm Elemental')}, ${cardSpan('Titan')}, ${cardSpan('Bone Catapult')}). Heavy removal doesn't guarantee wins: several of these sit mid-table on Adj. value.</p></div>
  </div>
  ${te.granted ? `<div class="panel"><h3 style="margin-top:0">${cardSpan('Time Elemental')}</h3><p>Its own turn adds little, but the extra turn it grants is worth a lot: on average ${(te.summons / te.granted).toFixed(1)} more summons and ${(te.pts / te.granted).toFixed(1)} task points, and about ${sgn(100 * (te.wpaOwn + te.wpaExtra) / te.granted)} points of win chance in total, several times a normal summon. Played as a closer after the end was triggered, it won ${pct(te.closerWins, te.closer)} of ${te.closer} times; it is often the play of whoever is behind.</p></div>` : ''}

`],
    ['key', 'Key cards', 'Cards measured by what they do over two turns, the combined key-card score per deck, and legend killers.', () => keyCardsSection(gs) + keyCardsByDeckSection(gs) + legendKillerSection(gs) + heldKillerSection(gs)],
    ['players', 'Alex vs Furf', 'Which cards work for each player.', () => perPlayerHTML],
    ['hands', 'Draws and hands', 'Missing a card against drawing it and not getting it out.', () => handSection(gs)],
    ['openings', 'Openings', 'Where to start, discarding early, and how soon the first summon comes.', () => openingSection(gs)],
    ['flow', 'How games unfold', 'Leads, comebacks and the endgame trigger.', () => flowSection(gs) + endgameSection(gs)],
    ['undos', 'Undos', 'How often each player undoes, and whether it goes with winning.', () => undoSection(gs)],
    ['luck', 'Luck and reliability', 'How much chance is in these numbers, and which ones to trust.', () => `  <h2>How much is luck?</h2>
  <p>Chance plays a large part in every result here.</p>
  <ul class="luck">
    <li><b>The overall record.</b> Over ${n} games, two equally good players would typically end up within about ±${Math.round(sdW)} wins of even just by chance. ${aw}–${n - aw} is well inside that: so the record alone doesn't show either player to be stronger.</li>
    <li><b>Going first.</b> The first player won ${fw} of ${fg.length} (${pct(fw, fg.length)}, range ${Math.round(fci[0] * 100)}–${Math.round(fci[1] * 100)}%). There is no measurable advantage.</li>
    <li><b>The draw.</b> Each player holds 3 cards and refills as they play, so the order cards arrive in is random. On average a player gets ${playedFrac.toFixed(1)} of their 18 deck cards out; the rest were never drawn. That's why "win % when not played" is meaningless, and why short games (often concessions, ${pct(con, n)} of all games) leave many cards unplayed.</li>
    <li><b>Legend draw.</b> Which legends show up is random, and legends are the biggest single factor above. Drawing ${names(pick(legends, 3))} rather than ${names(legends.slice(-2))} is a real piece of luck.</li>
    <li><b>Tasks.</b> Three random tasks are on offer at a time and both players race for them. Some games offer easy points to whoever has the right pieces; some offer almost none. For that reason tasks are judged per claim, not by how often they were claimed.</li>
    <li><b>Flares.</b> Flares can only be played from behind, so they mark bad games rather than cause them: players using 0–1 flares win ${pp(fl0.wr)}, players needing 3 or more win ${pp(fl3.wr)}.</li>
    <li><b>Card rankings.</b> The chart below tests this directly. For each card it measures how far its Lift is from zero in units of "how much chance alone would move it". If every card were equally good, the bars would follow the black curve. (The pile sits a little right of zero because the more cards you get out, the longer and better the game tends to be.) They ${zsd < 1.15 ? 'do, closely' : 'spread a bit wider than the curve'} (spread ${zsd.toFixed(2)} against 1.00 for pure chance), which means ${zsd < 1.15 ? 'most of the difference between cards is luck. Real differences surely exist, but there aren\'t enough games yet to tell most of them apart' : 'some real differences are showing through, but many individual rankings are still luck'}.</li>
  </ul>
  <div class="panel">${svgNoise(z)}<p class="small muted">${z.length} cards with at least 10 games. Bars = actual cards; black line = what pure chance would produce.</p></div>

  <h2>Which numbers to trust</h2>
  <table class="trust"><thead><tr><th>Solid</th><th>Fairly reliable</th><th>Unsure, treat as hints</th></tr></thead><tbody><tr>
    <td><ul><li>Game results, record, who went first</li><li>What a card does per summon: pieces destroyed, kill value, upgrades, moves, actions</li><li>Play rates and summon counts</li><li>Legends per game, task points per game</li></ul></td>
    <td><ul><li>The legend advantage and task-lead charts</li><li>WPA and task points per summon (lots of data, but only task points count)</li><li>Legend Adj. values (±13 or so)</li><li>The Time Elemental extra-turn numbers</li></ul></td>
    <td><ul><li>Adj. value and Lift for individual deck cards (±15–18)</li><li>Early lift (only 5–25 games per card)</li><li>Deck strength and the deck matchup grid (many cells have under 15 games)</li><li>Anything shown in grey on the Stats page</li></ul></td>
  </tr></tbody></table>
  <p class="small muted">Rough guide: a win-rate figure from 100 games is good to about ±10 points; from 25 games, ±20. Every new game narrows these ranges${(() => { const k = S.games.filter(g => g.undo_checked === false).length; return k ? `, as will re-importing the ${k} older BGA games that still include undone moves` : ''; })()}.</p>
`],
  ];
  const cur = location.hash.split('/')[2], ci = Math.max(0, chapters.findIndex(c => c[0] === cur)), [cid, ctitle, cblurb, body] = chapters[ci], nx = chapters[ci + 1];
  $('#app').innerHTML = `<div class="analysis">
  <h1>Analysis</h1>
  <p class="lead">What the numbers on the Stats page say, updated as games are added. Card sections use the ${gs.length} BGA games with undone moves removed; results and decks use all ${n} games.</p>
  <nav class="chapters">${chapters.map(([id, t], k) => `<a href="#/analysis/${id}" class="${k === ci ? 'on' : ''}">${t}</a>`).join('')}</nav>
  <p class="small muted chblurb">${cblurb}</p>
  ${body()}
  ${nx ? `<p class="chnext"><a href="#/analysis/${nx[0]}">Next: ${nx[1]} →</a></p>` : ''}
  </div>`;
  bindSortable();
  [['#dvd', 'tk-dvd'], ['#dvs', 'tk-dvs']].forEach(([id, k]) => { const el = $(id); if (el) el.onchange = () => { store.set(k, el.value); const y = scrollY; pageAnalysis(); scrollTo(0, y); }; });
}

// Stats → Games: every game (the stats filter at the top applies), with its own deck/winner filters; a row opens its replay.
function gamesSection(base) {
  const q = store.get('tk-gq', { deck: '', winner: '' });
  const gs = base.filter(g => (!q.winner || g.winner === q.winner) && (!q.deck || (g.decks && Object.values(g.decks).some(d => fam(d) === q.deck)))).sort((a, b) => b.n - a.n);
  const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  return `<div class="controls" style="margin-top:6px"><h2 style="margin:0;flex:1">Games <span class="muted small">${gs.length} shown</span></h2>
    <select id="qd">${opt('', 'Any deck', q.deck)}${DECKS.map(d => opt(d, d, q.deck)).join('')}</select>
    <select id="qw">${opt('', 'Any winner', q.winner)}${PEOPLE.map(p => opt(p, p + ' won', q.winner)).join('')}</select></div>
  <p class="small muted">Click a game to open its replay. Live and DraftKalar games have no move data, so no replay.</p>
  <div class="tablewrap"><table class="sortable"><thead><tr><th class="num" data-help="#">#</th><th>Date</th><th data-tip="BGA, live, or DraftKalar">Type</th><th data-help="First">First</th><th data-tip="Alex's deck">Alex</th><th data-tip="Furf's deck">Furf</th><th data-help="Winner">Winner</th><th class="num" data-help="Score">Score</th><th data-help="Ended">Ended</th><th class="num" data-tip="undos, Alex–Furf (BGA games with full data)">Undos</th><th data-help="TE">TE</th><th data-help="Trigger">Trigger</th></tr></thead><tbody>
  ${gs.map(g => `<tr class="${g.exact && g.table ? 'click' : ''}" ${g.exact && g.table ? `data-n="${g.n}" title="Open the replay of game ${g.n}"` : 'title="No replay: no move data for this game"'}><td class="num">${g.n}</td><td>${esc(g.date || '')}</td><td><span class="tag">${g.type === 'draft' ? 'Draft' : g.type.toUpperCase()}</span></td><td>${who(g.first)}</td>
    <td>${deckTag(g.decks?.Alex)}</td><td>${deckTag(g.decks?.Furf)}</td><td>${who(g.winner)}</td>
    <td class="num" data-v="${g.scores && g.scores.Alex != null ? g.scores.Alex - g.scores.Furf : -1e9}" title="sorts by Alex's margin">${g.scores && g.scores.Alex != null ? `${g.scores.Alex}–${g.scores.Furf}` : ''}</td><td class="small">${g.ended_by === 'concession' ? 'concession' : g.ended_by ? 'points' : ''}</td><td class="num" data-v="${g.undos ? g.undos.Alex + g.undos.Furf : -1}">${g.undos ? `${g.undos.Alex}–${g.undos.Furf}` : ''}</td><td>${esc(g.te || '')}</td><td>${who(g.trigger)}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function bindGamesSection(rerender) {
  const save = () => { store.set('tk-gq', { deck: $('#qd').value, winner: $('#qw').value }); rerender(); };
  ['#qd', '#qw'].forEach(id => { const el = $(id); if (el) el.onchange = save; });
}

// The whole game's log, one block per turn: the replay's plain-English lines where raw data exists, BGA's text otherwise.
function gameLogHTML(log, desc, showUndone) {
  const lines = log.lines.filter(l => showUndone || !l[5]);
  let html = '', cur = null, buf = '';
  const flush = () => { if (buf) html += `<div class="turn" style="--c:var(--${cur === 'Alex' ? 'alex' : cur === 'Furf' ? 'furf' : 'line'})">${buf}</div>`; buf = ''; };
  const row = (p, time, mv, body, undone) => { if (p !== cur) { flush(); cur = p; } buf += `<div class="ln ${undone ? 'undone' : ''}"><span class="t">${esc((time || '').slice(11, 16))} #${mv ?? ''}</span><span>${body}</span></div>`; };
  const done = new Set(), seq = [...lines];
  if (desc) { const logged = new Set(log.lines.map(l => l[0])); for (const [mv] of desc) if (!logged.has(mv)) seq.push([mv, null, null]); seq.sort((a, b) => a[0] - b[0]); }
  let lastTime = null;
  for (const l of seq) {
    if (l[1]) lastTime = l[1]; else l[1] = lastTime;
    const d = desc && !l[5] && desc.get(l[0]);
    if (d) { if (done.has(l[0])) continue; done.add(l[0]); for (const it of d.items) row(it.p || l[2] || null, l[1], l[0], rpItemHTML(it), false); continue; }
    row(l[2] || null, l[1], l[0], esc(desc ? rpNames(l[6]) : l[6]), l[5]);
  }
  flush();
  return html;
}


/* Replay (#/replay/<game>[/<turn>[/<card>]]): one view built from the replay and the turn checks (replaced the Game page and the
   Task checker on 2026-12-10; their last code is in archive/). With a card, its summon + "destroy an enemy legend" goal is preset.
   Top: game picker, the replay's controls, the checker's scoreboard. Left: the checker's board (editable at the start of a turn,
   the replay's position read-only during the turn) with the turn's log under it. Right: both hands (the player to move's as the
   checker's card editor at the start of the turn), then the checks with the tasks on offer and the best move suggestion.
*/
let azTimer = null;
// The Replay page: board and tasks left; both hands side by side, a folded options window and one tool at a time (best move or turn check) right.
let checkPlays = false; // the box was just ticked: say how many playtest games there are
async function pageAnalyze(n, t, card) {
  const base = '#/replay/', real = S.games.filter(g => g.exact && g.table).sort((a, b) => b.n - a.n);
  // Recorded playtest games (assets/mekari.js) are listed when the box is ticked or when one is opened by its address; their numbers are times.
  let plays = [];
  if (store.get('tk-az-playtest', false) || +n > 1e11) {
    const at = location.hash; $('#app').innerHTML = '<p class="muted">Loading…</p>';
    try { await loadMekari(); await mkLoadData(); plays = await mkPlays(); } catch (e) { toast(`Could not load the playtest games: ${e.message}`); }
    if (location.hash !== at) return;
  }
  const games = [...plays, ...real], any = plays.find(x => x.n === +n) || S.games.find(x => x.n === +n);
  if (!any && +n > 1e11) toast('This playtest game is not saved in this browser.');
  const info = x => x.play ? mkPlayInfo(x) : [x.winner && `${who(x.winner)} won${x.scores && x.scores.Alex != null ? ` ${x.scores.Alex}–${x.scores.Furf} (Alex–Furf)` : ''}${x.ended_by === 'concession' ? ' by concession' : ''}`,
    x.decks && `${who('Alex')} ${deckTag(x.decks.Alex)} vs ${who('Furf')} ${deckTag(x.decks.Furf)}`, x.first && `${who(x.first)} went first`, x.date && esc(x.date), x.duration_min && x.duration_min + ' min', x.notes && esc(x.notes)].filter(Boolean).join(' · ');
  if (any && !(any.exact && any.table)) { $('#app').innerHTML = `<h1>Replay · game ${any.n}</h1><div class="panel"><p class="small">${info(any)}</p><p class="muted">No replay for this game: it was ${any.type === 'bga' ? 'imported without move data' : 'played live'}, so there are no moves to show.</p></div><p><a href="#/stats/games">← All games</a></p>`; return; }
  const g = any || real[0] || games[0];
  if (!g) { $('#app').innerHTML = '<p>No games with full data.</p>'; return; }
  let preset = card && t ? decodeURIComponent(card) : null;
  CK_EMBED = null;
  const opt = store.get('tk-az-opts', {});
  $('#app').innerHTML = `<h1>Replay</h1>
    <div class="panel azbar"><button class="ghost" id="azPrev" title="Older game" aria-label="Older game">‹</button><select id="azGame" aria-label="Game">${games.map(x => `<option value="${x.n}" ${x.n === g.n ? 'selected' : ''}>${x.play ? esc(mkPlayLabel(x)) + '</option>' : `Game ${x.n}${x.date ? ' · ' + esc(x.date) : ''}${x.winner ? ' · ' + esc(x.winner) + ' won' : ''}</option>`}`).join('')}</select><button class="ghost" id="azNext" title="Newer game" aria-label="Newer game">›</button>
      ${g.type === 'bga' ? `<a class="small" href="https://boardgamearena.com/gamereview?table=${g.table}" target="_blank" rel="noopener">open on BGA</a>` : ''}<a class="small" href="#/stats/games">all games</a><label class="small" title="Also list the games recorded on the Playtesting page"><input type="checkbox" id="azPt" ${store.get('tk-az-playtest', false) ? 'checked' : ''}> Include playtest games</label><span class="azstate small">Position: <span id="ckState"></span></span><div class="azinfo small muted">${info(g)}</div></div>
    <div id="azTop"></div>
    <div class="ckgrid azgrid az2"><div class="azleft"><div class="panel azwin"><div class="azhead"><div id="azTurn"></div><button class="ghost small" id="azWide"></button></div><div id="azIn"><div id="azCtl"><p class="muted">Loading…</p></div></div><p id="azNote" class="small muted aznote"></p><div id="azBoard"></div></div><div class="panel az2tasks" id="azTasks"></div><div id="azLog"></div><details class="panel logacc" id="azFull"><summary><b>Whole game log</b></summary><div class="log" id="azFullLog"><p class="muted small">Loading…</p></div></details></div>
      <div class="az2right"><div id="azHands" class="azhands az2hands"></div>${g.play ? '<div id="azPlay"></div>' : ''}
        <details class="panel az2opts" id="azOptsWin"><summary><b>Flare details, score and options</b> <span id="azOptsSum" class="small muted"></span></summary><div id="azOpts"></div></details>
        <div class="panel az2tools"><div class="az2tabs" role="tablist"><button class="ghost" data-tool="bm" role="tab">Best move suggestion</button><button class="ghost" data-tool="ck" role="tab">Check this turn</button><button class="ghost" data-tool="ga" id="azGaTab" role="tab">Full game analysis</button></div><div id="azCol"></div><div id="azGa" hidden></div></div></div></div>`;
  // The timeline sits in the board window; "Wide timeline" moves it back to a full-width bar above (choice kept per browser).
  const wide = on => { store.set('tk-az-wide', on); $(on ? '#azTop' : '#azIn').appendChild($('#azCtl'));
    $('#azWide').textContent = on ? 'Collapse timeline' : 'Expand timeline'; $('#azWide').title = on ? 'Put the timeline back in the board window' : 'Show the timeline as a full-width bar above'; };
  wide(!!store.get('tk-az-wide', false)); $('#azWide').onclick = () => wide(!store.get('tk-az-wide', false));
  // Which tool is shown (best move by default) and whether the options window is open, kept per browser.
  const tool = () => { const t = store.get('tk-az2-tool', 'bm'); return ['ck', 'ga'].includes(t) ? t : 'bm'; };
  const showTool = () => { for (const b of document.querySelectorAll('[data-tool]')) { const on = b.dataset.tool === tool(); b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    for (const [id, k] of [['#az2bm', 'bm'], ['#az2ck', 'ck']]) if ($(id)) $(id).hidden = tool() !== k;
    $('#azGa').hidden = tool() !== 'ga'; $('#azCol').hidden = tool() === 'ga'; };
  for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => { store.set('tk-az2-tool', b.dataset.tool); showTool(); };
  $('#azOptsWin').open = !!store.get('tk-az2-opts-open', false); $('#azOptsWin').ontoggle = () => store.set('tk-az2-opts-open', $('#azOptsWin').open);
  const pick = d => { const i = games.indexOf(g) + d; if (games[i]) location.hash = base + games[i].n; };
  $('#azGame').onchange = e => { location.hash = base + e.target.value; };
  $('#azPrev').onclick = () => pick(1); $('#azNext').onclick = () => pick(-1);
  $('#azPt').onchange = e => { store.set('tk-az-playtest', e.target.checked); if (e.target.checked || !g.play) { history.replaceState(null, '', base + g.n); route(); if (e.target.checked) checkPlays = true; } else location.hash = base; };
  if (checkPlays) { checkPlays = false; toast(plays.length ? `${plays.length} playtest game${plays.length === 1 ? '' : 's'} added to the list of games.` : 'No playtest games saved yet. Games played on the Playtesting page appear here.'); }
  const steps = g.play ? await mkPlayOn(g) : await ckSteps(g);
  if (!$('#azCtl')) return;
  if (!steps || !steps.length) { $('#azCtl').innerHTML = '<p class="muted">This game has no replay data.</p>'; return; }
  // A turn in the address starts at the start of that turn (the last step before it).
  // The timeline shown: every real step, plus a "start of turn" step after each turn's last step. That last step belongs to the
  // turn that just ended (its log, its player's cards); the start step that follows has the same board, the next turn's log and
  // the next player's cards. vmap[v] = { j: real step index, start: the turn it starts, or null }.
  const realStarts = new Set(steps.map((x, k) => k > 0 && x.p && (steps[k - 1].turn !== x.turn || !steps[k - 1].p) ? k - 1 : -1).filter(k => k >= 0));
  const vsteps = [], vmap = [];
  steps.forEach((x, j) => {
    vsteps.push(x); vmap.push({ j, start: null });
    if (realStarts.has(j)) { const nx = steps[j + 1]; vsteps.push({ ...x, turn: nx.turn, p: nx.p, own: nx.own, marks: [], desc: [], ev: [], vstart: true }); vmap.push({ j, start: nx.turn }); }
  });
  vsteps.descByMove = steps.descByMove; vsteps.school = steps.school;
  const starts = vmap.map((m, v) => m.start != null ? v : -1).filter(v => v >= 0);
  // Where checks can start: a turn start, or a step between actions (not mid-effect, not the end of a turn).
  const kindAt = v => { const m = vmap[v]; return m.start != null ? 'start' : !steps[m.j].p ? 'none' : realStarts.has(m.j) ? 'end' : ckCleanAt(steps, m.j) ? 'mid' : 'effect'; };
  const prevOk = v => { let k = v; while (k > 0 && !['start', 'mid'].includes(kindAt(k))) k--; return k; };
  // The editors always show the step on screen: every step is loaded into the checker as soon as it is shown (no delay, nothing
  // swapped out), also while the replay plays (locked then). Checks only make sense at a start or between actions; elsewhere they are dimmed.
  let si = 0, R = null, SI = null, parts = null, tok = 0, loadedAt = -1;
  const place = () => {
    if (!R || !parts || !$('#azBoard')) return;
    const kind = kindAt(si), ok = kind === 'start' || kind === 'mid', dim = (!ok && ckPristine()) || R.playing;
    $('#azCol').classList.toggle('azstale', dim);
    for (const id of ['#azBoard', '#azHands']) $(id).classList.toggle('azlocked', !!R.playing);
    const m = vmap[si];
    $('#azNote').innerHTML = R.playing ? 'Playing: checks are paused.'
      : kind === 'effect' ? `In the middle of an effect: checks pick up once it has finished, or <button class="ghost cklink" id="azBack">go back to before it</button>.`
      : kind === 'end' ? `End of turn ${steps[m.j].turn}: step forward for the start of turn ${steps[m.j + 1] ? steps[m.j + 1].turn : ''}.` : kind === 'none' ? 'Before the first turn: the checker shows the start of turn 1.' : '&nbsp;';
    if ($('#azBack')) $('#azBack').onclick = () => rp.go(prevOk(si));
    $('#azTurn').innerHTML = ckTurnLineHTML();
    $('#azBoard').innerHTML = parts.boardPanel;
    // Both hands in the same frame: name, role, score and deck; pieces on the board; the cards (4 per row, the same size).
    const c = ckCounts(), st = SI || {}, ord = x => /^Flare/.test(x) ? 2 : S.cards.legends.some(l => l.name === x) ? 1 : 0;
    const icon = p => artOn() && R.decks ? `<svg width="24" height="24" viewBox="0 0 26 26" aria-hidden="true">${artPieceSVG(13, 13, 26, R.decks[p], 0)}</svg>` : '';
    const frame = (p, role, score, line, cards, turn) => `<div class="panel az2hand ${turn ? 'turn' : ''}" style="--c:var(--${p === 'Alex' ? 'alex' : 'furf'})"><div class="az2hh">${icon(p)}<b class="p-${p}">${esc(p)}</b><span class="ckyou ${role === 'you' ? '' : 'opp'}">${role}</span>${score}</div>
      <p class="small muted az2line">${line}</p><div class="az2cards" data-nocard>${cards}</div></div>`;
    const front = p => st.fab && st.fab[p] ? ' · in front: Fabricator' : '', op = CK.opp, cap = (h, t) => `<div class="az2cap">${h}<span class="small muted">${t}</span></div>`;
    const oppCards = (st.hand && st.hand[op] || []).map((x, k) => [ord(x), k, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => R.cardBox(x[2], op)).join('')
      + (st.pending && st.pending[op] ? cap(R.cardBox(st.pending[op], op), 'pending (−2)') : '') + (st.frozen && st.frozen[op] || []).map(x => cap(R.cardBox(x, op, true), 'frozen effect')).join('');
    $('#azHands').innerHTML = frame(CK.me, 'you', ckScoreSideHTML('me'), `${c.mn} pieces on the board (${c.mu} upgraded)${front(CK.me)}`, parts.slotsHTML, true)
      + frame(op, 'opponent', ckScoreSideHTML('opp'), `${c.on} pieces on the board (${c.ou} upgraded)${front(op)}`, oppCards || '<span class="small muted">no cards</span>', false);
    $('#azOpts').innerHTML = parts.cardsExtra;
    // The tasks on offer and the next one, always in view (the checker's tick boxes stay in its own tab).
    const tk = (t, next) => { const d = t && S.cards.tasks.find(x => x.name === t);
      return `<div class="az2task ${next ? 'next' : ''}">${!t ? '<span class="small muted">—</span>' : artOn() && artTile(t) ? `<div class="cn" data-card="${esc(t)}">${artHTML(t)}</div>` : `<div class="az2tname"><span class="cn" data-card="${esc(t)}">${esc(t)}</span>${d ? ` <b>${d.value}</b>` : ''}</div>`}</div>`; };
    $('#azTasks').innerHTML = `<div class="az2th"><b>Tasks on offer</b></div><div class="az2tl">${[0, 1, 2].map(k => tk(CK.offer[k])).join('')}${tk(CK.next, true)}<div class="az2tnote small muted"><b>Next up</b>: comes on offer when a task is claimed; it can't be claimed this turn.</div></div>`;
    $('#azOptsWin').classList.toggle('azlocked', !!R.playing);
    const fs = ckFlareState();
    $('#azOptsSum').textContent = `· ${fs ? `Flare #${CK.flare + 1} ${fs.up && fs.low ? 'both halves usable' : fs.up ? 'upper half usable' : fs.low ? 'lower half usable' : 'not usable yet'}` : 'no flare'} · ${CK.actions} action${CK.actions === 1 ? '' : 's'}${CK.lastTurn ? ' · last turn' : ''}`;
  };
  const load = async v => {
    const my = ++tok, m = vmap[v];
    if (ckWorker) { ckWorker.terminate(); ckWorker = null; } // (a best move search carries on and is remembered)
    Object.assign(opt, store.get('tk-az-opts', {}));
    const prev = CK; CK = Object.assign(ckDefault(), { limit: opt.limit || 2000000, bmLimit: opt.bmLimit, art: artOn() });
    // Steps before the first turn (game set-up) load the start of the first turn.
    const ok = await ckLoadGame(g.n, m.start != null ? m.start : steps[m.j].p ? steps[m.j].turn : vmap[starts[0]].start, m.j);
    if (my !== tok || !$('#azCol')) return;
    if (!ok) { CK = prev; if (parts) place(); return; }
    CK.art = artOn();
    if (preset && m.start === +t) { CK.summon = preset; CK.killLeg = true; preset = null; } // from a "Holding a legend killer" link
    CK_EMBED = p => {
      parts = p; if (!$('#azCol')) return;
      $('#azCol').innerHTML = `<div id="az2bm">${bmPanelHTML()}</div><div id="az2ck">${p.checkHTML}${p.assumeHTML}</div>`; showTool();
      const st = $('#ckState'); if (st) st.innerHTML = ckStateHTML();
      place();
    };
    ckRender();
  };
  const key = 'rpa-' + g.n;
  if (t) { const v = vmap.findIndex(m => m.start === +t); if (v >= 0) sessionStorage.setItem(key, v); history.replaceState(null, '', base + g.n); }
  { const k0 = +(sessionStorage.getItem(key) || 0); if (!(k0 < vsteps.length)) sessionStorage.setItem(key, starts[0] || 0); else if (!starts.includes(k0) && kindAt(k0) !== 'mid') { let b = starts[0] || 0; for (const k of starts) if (k <= k0) b = k; sessionStorage.setItem(key, b); } }
  const rp = mountReplay($('#azCtl'), g, vsteps, { starts, storeKey: key, onStep: (s, i, r) => {
    si = i; R = r; SI = s; gaCursor(s.p ? s.turn : null);
    if (g.play) mkReplayPanel($('#azPlay'), g, s.turn || 1, i === vsteps.length - 1, turn => { const v = vmap.findIndex(m => m.start === turn); if (v >= 0) rp.go(v); });
    $('#azLog').innerHTML = r.logHTML;
    const on = document.querySelector('#azLog .rplog li.on'); if (on) { const box = on.parentElement; box.scrollTop = Math.max(0, on.offsetTop - box.offsetTop - box.clientHeight / 2); }
    if (i !== loadedAt) { loadedAt = i; load(i); return; }
    if (CK && parts && CK.art !== artOn()) { CK.art = artOn(); ckRender(); return; } // the Artwork box was changed
    place(); ckWire(); // pausing: same step, refresh the note, dimming and lock
  } });
  showTool(); gaMount($('#azGa'), $('#azGaTab'), g, turn => { const v = vmap.findIndex(m => m.start === turn); if (v >= 0) rp.go(v); }); gaCursor(SI && SI.p ? SI.turn : null);
  // The whole game's text log, folded away under the turn log.
  (async () => { const log = g.table && await loadLog(g.table); const el = $('#azFullLog'); if (!el) return;
    el.innerHTML = log ? gameLogHTML(log, steps.descByMove, false) : '<p class="muted small">No log saved for this game.</p>'; })();
}

function patternHTML(rows, px = 18) {
  if (!rows || !rows.length) return '';
  const w = Math.max(...rows.map(r => r.length));
  const cell = ch => ch === '1' ? '<i class="p1" title="your piece"></i>' : ch === '2' ? '<i class="p2" title="heroic piece"></i>'
    : ch === 'S' ? '<i class="ps" title="summoning square"></i>' : ch === 'X' ? '<i class="p1 ps" title="summoned on one of your pieces"></i>' : ch === 'Y' ? '<i class="p2 ps" title="summoned on one of your upgraded pieces"></i>'
    : 'ypr'.includes(ch) ? `<i class="m${ch}" title="marked square"></i>` : /[<>^v\/\\]/.test(ch) ? `<i class="ar">${({ '<': '←', '>': '→', '^': '↑', 'v': '↓', '/': ch === '/' ? '⟋' : '', '\\': '⟍' })[ch] || esc(ch)}</i>` : '<i></i>';
  return `<div class="pat" style="grid-template-columns:repeat(${w},${px}px);--px:${px}px">${rows.map(r => [...r.padEnd(w, '.')].map(cell).join('')).join('')}</div>`;
}
function pageCards(tab) {
  const tabs = [...DECKS, 'Legends', 'Flares', 'Tasks']; tab = tabs.includes(tab) ? tab : 'Imperial';
  const st = creatureStats(cleanGames(std()));
  let body = '';
  const art = artOn();
  if (tab === 'Flares' && art) {
    body = `<p class="small muted">Each flare has an upper (heroic) effect and a lower effect. The number is how far ahead the opponent must be for it to be playable: upgraded pieces for the upper half, all pieces for the lower half.</p><div class="artgrid">${S.cards.flares.map((f, i) => `<div class="cn" data-card="Flare #${i + 1}">${artHTML('Flare #' + (i + 1))}<div class="small muted">Flare #${i + 1}</div></div>`).join('')}</div>`;
  } else if (tab === 'Tasks' && art) {
    body = `<div class="artgrid tasks">${S.cards.tasks.map(t => `<div>${artHTML(t.name)}<div class="small muted">${esc(t.type)}${t.advanced ? ' · advanced' : ''}</div></div>`).join('')}</div>`;
  } else if (tab === 'Flares') {
    body = `<p class="small muted">Each flare has an upper (heroic) effect and a lower effect. The number is how far ahead the opponent must be for it to be playable: upgraded pieces for the upper half, all pieces for the lower half.</p><table><tr><th class="num">Upgraded ahead</th><th>Upper effect</th><th class="num">Pieces ahead</th><th>Lower effect</th></tr>${S.cards.flares.map(f => `<tr><td class="num">${f.heroic}</td><td>${esc(f.heroic_effect)}</td><td class="num">${f.total}</td><td>${esc(f.total_effect)}</td></tr>`).join('')}</table>`;
  } else if (tab === 'Tasks') {
    body = `<table><tr><th>Task</th><th class="num">Points</th><th>Type</th><th>Requirement</th><th>Advanced</th></tr>${S.cards.tasks.map(t => `<tr><td>${esc(t.name)}</td><td class="num">${t.value}</td><td data-nocard>${esc(t.type)}</td><td data-nocard>${esc(t.task)}</td><td>${t.advanced ? 'yes' : ''}</td></tr>`).join('')}</table>`;
  } else {
    const deck = tab === 'Legends' ? { name: 'Legends', cards: S.cards.legends } : S.cards.decks.find(d => d.name === tab);
    body = `${deck.note ? `<p class="small muted">${esc(deck.note)}</p>` : ''}<p class="small muted">Pattern key: <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="ps"></i></span> where the being is summoned, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p1 ps"></i></span> summoned on one of your pieces, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p1"></i></span> your piece, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="p2"></i></span> heroic piece, <span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="my"></i></span><span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="mp"></i></span><span class="pat" style="grid-template-columns:repeat(1,18px)"><i class="mr"></i></span> squares the effect refers to, arrows = directions.</p>
    <div class="cards">${deck.cards.map(c => { const s = st[c.name]; return `<div class="card" style="--c:var(--${tab})">
      <h4><span>${esc(c.name)}</span>${c.level ? `<span class="tag">${LEVEL[c.level] || c.level}</span>` : ''}</h4>
      ${art && artTile(c.name) ? artHTML(c.name) : `${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy">` : ''}
      ${patternHTML(c.pattern)}
      <div class="eff">${c.effect ? esc(c.effect) : '<span class="muted">Effect not recorded yet.</span>'}</div>`}
      ${s ? `<div class="cstats">Summoned ${s.n}× (Alex ${s.by.Alex}, Furf ${s.by.Furf}) in ${s.g} games · summoner won ${pct(s.w, s.g)}</div>` : ''}</div>`; }).join('')}</div>`;
  }
  $('#app').innerHTML = `<h1>Cards</h1><p class="small muted"><label><input type="checkbox" id="artT" ${art ? 'checked' : ''}> Show card artwork</label> (or simple icons and text; also in Settings)</p><div class="tabs">${tabs.map(t => `<a href="#/cards/${t}" class="${t === tab ? 'on' : ''}">${t}</a>`).join('')}</div>${body}`;
  $('#artT').onchange = e => { store.set('tk-art', e.target.checked ? 'art' : 'icons'); pageCards(tab); };
}

function pageTracker() {
  const T = store.get('tk-tracker', { mine: 'Imperial', theirs: 'Highland', played: {} });
  // How cards are shown: card art (default), pattern + effect text, or names only.
  const view = T.view || (artOn() ? 'art' : 'details');
  const flares = S.cards.flares.map((f, i) => ({ name: `Flare #${i + 1}`, flare: f }));
  const tile = (c, key, color) => {
    const k = key + ':' + c.name, played = T.played[k];
    if (view === 'art' && artTile(c.name)) return `<div class="tc tca ${played ? 'played' : ''}" data-k="${esc(k)}">${artHTML(c.name)}${played ? '<span class="tcmark">played</span>' : ''}</div>`;
    const body = view === 'names' ? '' : c.flare ? `<div class="ef"><b>Upper</b> (${c.flare.heroic}+ upgraded ahead): ${esc(c.flare.heroic_effect)}</div><div class="ef"><b>Lower</b> (${c.flare.total}+ pieces ahead): ${esc(c.flare.total_effect)}</div>` : `${patternHTML(c.pattern)}<div class="ef">${esc(c.effect || '')}</div>`;
    return `<div class="tc ${played ? 'played' : ''}" data-k="${esc(k)}" style="--c:var(--${color})"><div class="nm">${esc(c.name)} ${c.level ? `<span class="tag">${LEVEL[c.level] || c.level}</span>` : ''}</div>${body}</div>`;
  };
  const section = (title, cards, key, color) => {
    const left = cards.filter(c => !T.played[key + ':' + c.name]).length;
    return `<section class="trksec"><div class="trkhead"><h2 style="margin:0">${title}</h2><span class="muted">${left} of ${cards.length} left</span></div>
      <div class="trk ${view === 'art' ? 'trk-art' : ''}" data-nocard>${cards.map(c => tile(c, key, color)).join('')}</div></section>`;
  };
  const dk = n => S.cards.decks.find(d => d.name === n);
  const sel = (id, v) => `<select id="${id}">${DECKS.map(d => `<option ${d === v ? 'selected' : ''}>${d}</option>`).join('')}</select>`;
  $('#app').innerHTML = `<h1>Card tracker</h1>
   <p class="small muted">Tap a card when it's played (or summoned). Saved on this device until you reset.</p>
   <div class="controls">My deck ${sel('tm', T.mine)} Opponent ${sel('to', T.theirs)}
     <select id="tv">${[['art', 'Card art'], ['details', 'Patterns and effects'], ['names', 'Names only']].map(([v, l]) => `<option value="${v}" ${v === view ? 'selected' : ''}>${l}</option>`).join('')}</select>
     <button class="ghost" id="tr">New game (reset)</button></div>
   <div class="trkgrid">${section('My deck: ' + T.mine, dk(T.mine).cards, 'm', T.mine)}
   ${section('Opponent: ' + T.theirs, dk(T.theirs).cards, 'o', T.theirs)}
   ${section('Legends (shared)', S.cards.legends, 'l', 'Legends')}
   ${section('Flares (shared)', flares, 'f', 'Everfrost')}</div>`;
  const save = () => { store.set('tk-tracker', T); pageTracker(); };
  $('#tm').onchange = e => { T.mine = e.target.value; save(); };
  $('#to').onchange = e => { T.theirs = e.target.value; save(); };
  $('#tv').onchange = e => { T.view = e.target.value; save(); };
  $('#tr').onclick = () => { if (confirm('Clear all played cards?')) { T.played = {}; save(); } };
  $('#app').querySelectorAll('.tc').forEach(el => el.onclick = () => { const k = el.dataset.k; T.played[k] = !T.played[k]; if (!T.played[k]) delete T.played[k]; const y = scrollY; save(); scrollTo(0, y); });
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
      toast(`Saved as game ${g.n}. The live site updates in about a minute.`); location.hash = '#/replay/' + g.n;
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
  const rawIds = Object.fromEntries((raw.info.players || []).filter(p => p.id).map(p => [p.id, S.players[p.name] || S.players[String(p.name).toLowerCase()] || p.name]));
  const ex = deriveExtras(lines, { legends: S.cards.legends.map(c => c.name), people: PEOPLE, names: S.players, places: Object.fromEntries(allCards().filter(c => c.places).map(c => [c.name, c.places])), raw: raw.raw, ids: rawIds }); const summons = ex.summons;
  const te = kept.find(l => l[3] === 'summoned' && l[4] === 'Time Elemental');
  const trig = kept.find(l => /end of the game has been triggered/i.test(l[6]));
  const trigBy = trig ? (Object.entries(S.players).find(([k]) => trig[6].includes(k + ' will')) || [])[1] : null;
  const winner = PEOPLE.find(p => +by[p].rank === 1 && !(+by[other(p)].rank === 1));
  const times = kept.map(l => l[1]).filter(Boolean).sort();
  const game = { type: 'bga', table: String(raw.table), date: (times[0] || '').slice(0, 10) || null, start: (times[0] || '').slice(0, 16), end: (times[times.length - 1] || '').slice(0, 16),
    duration_min: raw.info.duration_min ?? null, first: PEOPLE.find(p => +by[p].play_order === 1) || null, decks: { Alex: deck.Alex || null, Furf: deck.Furf || null },
    winner: winner || (+by.Alex.score > +by.Furf.score ? 'Alex' : 'Furf'), scores: { Alex: +by.Alex.score, Furf: +by.Furf.score },
    ended_by: raw.info.endgame_reason === 'normal_concede_end' ? 'concession' : 'points', trigger: trigBy || 'N/A',
    te: te ? (te[2] === winner ? 'W' : 'L') : 'N/A', undo_checked: true, log_lines: kept.length, summons, summon_turn: ex.summon_turn, tasks: ex.tasks, task_turn: ex.task_turn, flares: ex.flares, first_legend: ex.first_legend, turns: ex.turns, turn_seq: ex.turn_seq, trigger_turn: ex.trigger_turn, leg_seq: ex.leg_seq, fx: ex.fx, summon_fx: ex.summon_fx, ...(ex.exact ? { score_seq: ex.score_seq, deck_seq: ex.deck_seq, trigger_reason: ex.trigger_reason, exact: ex.exact, ...(ex.hand ? { hand: ex.hand, flare_ids: ex.flare_ids, flare_parts: ex.flare_parts } : {}), ...(ex.undos ? { undos: ex.undos, undo_seq: ex.undo_seq } : {}), ...(ex.opening ? { opening: ex.opening } : {}) } : {}), ...(raw.tasks_seen && raw.tasks_seen.length ? { tasks_seen: raw.tasks_seen } : {}) };
  return { game, log: { table: String(raw.table), undo_checked: true, lines }, cards: raw.cards || [], raw: raw.raw && raw.raw.length ? { table: String(raw.table), players: Object.fromEntries((raw.info.players || []).filter(p => p.id).map(p => [p.id, S.players[p.name] || S.players[String(p.name).toLowerCase()] || p.name])), moves: raw.raw } : null };
}
function pageImport() {
  const pending = S.games.filter(g => g.type === 'bga' && g.undo_checked === false).map(g => g.table);
  const site = location.href.split('#')[0];
  // BGA's security policy won't load scripts from other sites, so the bookmark carries the whole import tool.
  let bm = 'javascript:void(alert("The import bookmark is still loading on the Tash-Kalar site; reload the Import page and drag it again."))';
  $('#app').innerHTML = `<h1>Import BGA games</h1>
  <div class="panel"><h3>1. One-time setup</h3>
    <p>Drag this to your bookmarks bar: <a class="tag" id="bmlink" href="${esc(bm)}" style="font-size:14px;padding:4px 10px">TK import</a> <span class="small muted" id="bmstat">preparing…</span></p>
    <p class="small muted"><b>Last updated 2 December 2026</b> (retries old archived games automatically). If your bookmark is older than that, delete it and drag this one again. Re-drag it whenever the import tool is updated.</p>
    <p class="small muted">If dragging doesn't work: copy <button class="ghost" id="cbm" style="padding:2px 8px">this bookmark code</button>, make a new bookmark, and paste it as the URL.</p>
    <h3>2. After each game</h3>
    <p>Open the finished game on boardgamearena.com (the game review or table page, while logged in) and click <b>TK import</b>. It reads the full log, removes undone tries, and sends the game here. Then press <b>Save</b> below.</p>
    <p class="small muted">Click it on any other BGA page to import several games by table number. If nothing happens, BGA may be blocking bookmarklets: open the console there (F12), paste <button class="ghost" id="ccs" style="padding:2px 8px">the import script</button>, and press Enter.</p>
    ${(() => { const missing = S.games.filter(g => g.type === 'bga' && g.undo_checked !== false && !g.exact).length; return missing ? `<p class="small"><b>${missing} games</b> were imported before the tool saved BGA's full data (exact scores, cards left in each deck, whose piece was destroyed, which tasks were on offer). Re-importing them fills that in: copy <button class="ghost" id="cfull" style="padding:2px 8px">their table numbers</button> and paste them into the import tool's box, after the games below.</p>` : ''; })()}
    ${pending.length ? `<p class="small"><b>${pending.length} older games</b> still need their undo check. Paste <button class="ghost" id="cpend" style="padding:2px 8px">their table numbers</button> into the import tool's box on BGA when the replay limit allows.</p>` : ''}
  </div>
  <div class="panel"><h3>Load a saved import</h3><p class="small muted">If you downloaded a backup of an import (the "Download a backup" button, or tk-import-backup.json), load it here, then Save.</p><input type="file" id="bkfile" accept=".json,application/json"> <span id="bkstat" class="small muted"></span></div>
  <div class="panel"><h3>Or paste an import</h3><textarea id="paste" rows="3" style="width:100%" placeholder="Paste the text the import tool copied, if it couldn't open this page"></textarea><button class="ghost" id="pp">Load pasted import</button></div>
  <div id="prev"></div>`;
  const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch (e) { prompt('Copy this:', t); } };
  // The import tool sends games to whichever address of the site made the bookmark.
  const here = location.origin + location.pathname;
  const tool = () => fetch('bga-import.js?t=' + Date.now()).then(r => r.text()).then(code => code.replace(/const SITE = '[^']*'/, `const SITE = ${JSON.stringify(here)}`));
  tool().then(code => {
    const body = code.replace(/^\/\*[\s\S]*?\*\/\s*/, '').replace(/^\s*\/\/.*$/gm, '').replace(/\n\s*\n/g, '\n');
    bm = 'javascript:' + encodeURIComponent(body);
    const a = $('#bmlink'); if (a) { a.href = bm; $('#bmstat').textContent = `ready (${Math.round(bm.length / 1024)} KB)`; }
  }).catch(() => { const st = $('#bmstat'); if (st) st.textContent = "couldn't load the tool; use the console method below"; });
  $('#cbm').onclick = () => copy(bm);
  $('#ccs').onclick = async () => copy(await tool());
  const cp = $('#cpend'); if (cp) cp.onclick = () => copy(pending.join('\n'));
  const cf = $('#cfull'); if (cf) cf.onclick = () => copy(S.games.filter(g => g.type === 'bga' && g.undo_checked !== false && !g.exact).sort((a, b) => b.n - a.n).map(g => g.table).join('\n'));
  $('#bkfile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; $('#bkstat').textContent = 'Reading…';
    try {
      const j = JSON.parse(await f.text());
      if (j.source === 'tk-built' && Array.isArray(j.built)) { pendingImport = { built: j.built, at: Date.now() }; showImportPreview(); $('#bkstat').textContent = `Loaded ${j.built.length} games.`; }
      else if (j.source === 'tk-bga-import') { receiveImport(j); $('#bkstat').textContent = `Loaded ${j.games.length} games.`; }
      else throw new Error('not an import file');
    } catch (err) { $('#bkstat').textContent = "That file isn't an import backup."; }
  };
  $('#pp').onclick = () => { try { receiveImport(JSON.parse($('#paste').value)); } catch (e) { toast('That text is not a valid import.'); } };
  if (pendingImport) showImportPreview();
}
let queuedImport = null;
function downloadImportBackup() {
  if (!pendingImport) return;
  const b = new Blob([JSON.stringify({ source: 'tk-built', built: pendingImport.built })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `tk-import-backup-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove();
}
function receiveImport(payload) {
  if (!payload || payload.source !== 'tk-bga-import') return;
  if (!S.cards) { queuedImport = payload; return; }
  const built = payload.games.map(buildFromBGA);
  pendingImport = { built, at: Date.now() };
  if (!location.hash.startsWith('#/import')) location.hash = '#/import';
  else if (!adminUnlocked()) route();
  else showImportPreview();
}
function showImportPreview() {
  const ok = pendingImport.built.filter(b => !b.error), bad = pendingImport.built.filter(b => b.error);
  const existing = new Map(S.games.filter(g => g.table).map(g => [g.table, g]));
  $('#prev').innerHTML = `<div class="panel"><h3>Ready to save: ${ok.length} game${ok.length === 1 ? '' : 's'}</h3>
   ${bad.map(b => `<p class="bad small">${esc(b.error)}</p>`).join('')}
   <table><tr><th>BGA table</th><th>Date</th><th>Alex</th><th>Furf</th><th>Winner</th><th class="num">Score</th><th class="num">Undone lines</th><th></th></tr>
   ${ok.map(b => `<tr><td>${b.game.table}</td><td>${esc(b.game.date)}</td><td>${deckTag(b.game.decks.Alex)}</td><td>${deckTag(b.game.decks.Furf)}</td><td>${who(b.game.winner)}</td><td class="num">${b.game.scores.Alex}–${b.game.scores.Furf}</td><td class="num">${b.log.lines.filter(l => l[5]).length}</td><td class="small">${existing.has(b.game.table) ? 'updates game ' + existing.get(b.game.table).n : 'new'}</td></tr>`).join('')}</table>
   <p><button id="sv" ${ok.length ? '' : 'disabled'}>Save to GitHub</button> <button class="ghost" id="bkp">Download a backup</button> <span id="svs" class="small muted"></span></p></div>`;
  $('#bkp').onclick = () => downloadImportBackup();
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
        if (b.raw) files[`data/raw/${b.game.table}.json`] = JSON.stringify(b.raw);
      }
      // fill in card effects we don't have yet, from BGA's own card text
      let filled = 0; const byName = new Map(); for (const d of cards.decks) for (const c of d.cards) byName.set(c.name, c); for (const c of cards.legends) byName.set(c.name, c);
      for (const b of ok) for (const c of b.cards) { const t = byName.get(c.name); if (t && !t.effect && c.text) { t.effect = c.text; filled++; } }
      if (filled) files['data/cards.json'] = JSON.stringify(cards, null, 1);
      data.games.sort((a, b) => a.n - b.n);
      files['data/games.json'] = gamesFile(data.games, data.players);
      await commitFiles(files, `Import ${ok.length} BGA game${ok.length === 1 ? '' : 's'}${filled ? `, ${filled} card effects` : ''}`, m => $('#svs').textContent = m);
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
   <p><input id="tk" type="password" style="width:min(100%,420px)" placeholder="${has ? 'Token saved. Paste a new one to replace it' : 'github_pat_…'}"> <button id="tks">Save token</button> ${has ? '<button class="ghost" id="tkc">Remove (locks Add game, Import and Settings here)</button>' : ''}</p>
   <p class="small" id="tkt"></p></div>
  <div class="panel"><h3>Artwork</h3><p class="small">How cards, pieces and the board look on this device.</p>
   <p><label><input type="radio" name="art" value="art" ${artOn() ? 'checked' : ''}> Game artwork</label> &nbsp; <label><input type="radio" name="art" value="icons" ${artOn() ? '' : 'checked'}> Simple icons and text</label></p></div>
  <div class="panel"><h3>Player names</h3><p class="small">BGA usernames that count as Alex and Furf: ${Object.entries(S.players).map(([k, v]) => `<code>${esc(k)}</code> → ${who(v)}`).join(', ')}. To add another BGA account, edit <code>players</code> at the top of <code>data/games.json</code> in the repo.</p></div>`;
  $('#tks').onclick = async () => { const v = $('#tk').value.trim(); if (!v) return; store.set('tk-token', v); try { await gh(''); $('#tkt').innerHTML = '<span class="ok">Token works.</span>'; } catch (e) { $('#tkt').innerHTML = `<span class="bad">${esc(e.message)}</span>`; } };
  const c = $('#tkc'); if (c) c.onclick = () => { localStorage.removeItem('tk-token'); route(); };
  for (const r of document.querySelectorAll('input[name=art]')) r.onchange = () => { store.set('tk-art', r.value); toast(r.value === 'art' ? 'Artwork on.' : 'Simple icons on.'); };
}

/* ---------------- editor lock: Add game / Import / Settings ---------------- */
// These pages open only in a browser holding a GitHub token that GitHub confirms can write
// to the repo (the same token that saving needs), so the lock can't be skipped by reading the code.
const adminUnlocked = () => !!store.get('tk-token', '');
function pageLocked() {
  const r = repoInfo();
  $('#app').innerHTML = `<h1>Editors only</h1>
  <div class="panel"><p class="small">Adding and importing games and the settings need a GitHub token that can write to <code>${esc(r.owner)}/${esc(r.repo)}</code>. It's checked with GitHub and stored only in this browser.</p>
   <form id="unlock"><input id="pw" type="password" autocomplete="off" placeholder="github_pat_…" style="width:min(100%,420px)"> <button>Unlock</button></form>
   <p class="small" id="pwt"></p>
   <p class="small muted">To make a token: GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate new token: Repository access = only <code>${esc(r.repo)}</code>, Permissions → Repository → <b>Contents: Read and write</b>.</p></div>`;
  $('#pw').focus();
  $('#unlock').onsubmit = async e => {
    e.preventDefault();
    const v = $('#pw').value.trim(); if (!v) return;
    $('#pwt').textContent = 'Checking with GitHub…';
    store.set('tk-token', v);
    let ok = false;
    try { ok = !!(await gh('')).permissions?.push; } catch (err) {}
    if (ok) route();
    else { localStorage.removeItem('tk-token'); $('#pwt').innerHTML = "<span class=\"bad\">GitHub didn't accept that token for saving to this site.</span>"; }
  };
}

// The Mekari playtest page (assets/mekari.js) is loaded only when it is opened.
let mekariReady = null;
function loadMekari() {
  const v = ([...document.scripts].map(s => s.src).find(s => /app\.js\?v=/.test(s)) || '').match(/v=(\d+)/), q = v ? '?v=' + v[1] : '';
  const script = f => new Promise((ok, no) => { const el = document.createElement('script'); el.src = `assets/${f}${q}`; el.onload = ok; el.onerror = () => no(new Error(f)); document.head.append(el); });
  mekariReady = mekariReady || (async () => { await new Promise(ok => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'assets/mekari.css' + q; l.onload = l.onerror = ok; document.head.append(l); }); await script('mekari-art.js'); await script('playlog.js'); await script('mekari.js'); })();
  return mekariReady;
}
function openMekari(...args) {
  $('#app').innerHTML = '<p class="muted">Loading…</p>';
  loadMekari().then(() => { if (/^#\/mekari/.test(location.hash)) pageMekari(...args); }).catch(e => { mekariReady = null; $('#app').innerHTML = `<p class="bad">Could not load the page: ${esc(e.message)}</p>`; });
}

/* The games that fill a phone's screen (puzzles, Playtesting) hide the site header; this button opens the same links. kept: what happens to the game. */
const siteMenuButton = () => '<button type="button" class="sitebtn" data-sitemenu aria-label="Site menu" title="Site menu"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>';
document.addEventListener('click', e => {
  if (!e.target.closest('[data-sitemenu]')) return;
  const d = document.createElement('dialog'), pz = !!$('.pzph'), links = q => [...document.querySelectorAll(q)].map(a => `<a href="${a.getAttribute('href')}" class="${a.classList.contains('on') ? 'on' : ''}">${esc(a.textContent)}</a>`).join('');
  d.className = 'sitemenu'; d.setAttribute('aria-label', 'Site menu');
  d.innerHTML = `<div class="smh"><b>Tash-Kalar</b><button type="button" data-x aria-label="Close">×</button></div><nav>${links('#nav a')}</nav><nav class="sm2">${links('#more .menu a')}</nav><p>${pz ? 'Your turn is kept for when you come back.' : 'Your game is kept. Open Playtesting again to go on.'}</p>`;
  document.body.append(d); d.onclose = () => d.remove(); d.onclick = x => { if (x.target === d || x.target.closest('[data-x], a')) d.close(); }; d.showModal(); window.addEventListener('hashchange', () => d.close(), { once: true });
});
// On a phone, a finger held on anything marked data-goals shows the goals (goalPop); held on a small card or task it shows it large above the finger; sliding along the hand goes to the next one, letting go closes it.
// Cards are found by position, not by the event's target: a disabled button (while an effect resolves) reports no touches.
const HOLD = '.pzhand .pzc, .pzused, .pzpo .art, .mkph .mkhand .mkslot, .mkgc button';
document.addEventListener('touchstart', e => {
  const root = e.target.closest('.pzph, .mkph'); if (!root || e.touches.length > 1) return;
  const at = t => [...root.querySelectorAll(HOLD)].find(el => { const r = el.getBoundingClientRect(); return t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top && t.clientY <= r.bottom; });
  const el = e.target, t0 = e.touches[0], x0 = t0.clientX, y0 = t0.clientY; const goals = !at(t0) && el.closest('[data-goals]'), since = Date.now(); if (!at(t0) && !goals) return;
  let big = null, now = '';
  const show = c => {
    const inner = c.querySelector('[data-mk], .art'), name = c.dataset.name || c.dataset.hand || (inner && inner.dataset.mk) || (inner || c).getAttribute('aria-label') || (c.querySelector('b') || c).textContent; if (name === now) return; now = name;
    const task = S.cards.tasks.some(t => t.name === name), html = root.matches('.mkph') && !task ? mkCard(name) : artOn() ? artHTML(name, PZ_SKINS[0]) : task ? '' : pzTextCard(name); if (!html) return;
    if (!big) { big = document.createElement('div'); big.className = 'bigcard'; big.setAttribute('aria-hidden', 'true'); document.body.append(big); }
    const room = c.getBoundingClientRect().top - 18, w = document.documentElement.clientWidth; // above the finger, as large as fits
    big.style.width = (task ? Math.min(w - 24, 406) : Math.min(w - 60, 320, Math.max(200, room * 250 / 420))) + 'px'; big.innerHTML = html;
    big.style.top = Math.max(8, room + 8 - big.offsetHeight) + 'px';
  };
  const timer = setTimeout(() => { if (goals) { big = goalPop(goals); return; } const c = at(t0); if (c) show(c); }, goals && goals.matches('button.goalbtn') ? 0 : 350);
  const move = ev => { const t = ev.touches[0]; if (big) { ev.preventDefault(); const c = !goals && at(t); if (c) show(c); } else if (Math.hypot(t.clientX - x0, t.clientY - y0) > 10) end(ev); };
  const end = ev => { clearTimeout(timer); if (big) { if (ev.cancelable) ev.preventDefault(); if (goals && ev.type === 'touchend' && Date.now() - since < 250) big.classList.add('pin'); else big.remove(); big = null; } el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); };
  el.addEventListener('touchmove', move, { passive: false }); el.addEventListener('touchend', end, { passive: false }); el.addEventListener('touchcancel', end); // on the element itself: it may be redrawn during the touch
}, { passive: true });
document.addEventListener('contextmenu', e => { if (e.target.closest('.pzph, .mkph') && e.target.closest('.pzhand, .pzlibg, [data-goals], .mkhand')) e.preventDefault(); });
// Everything about the goals (the hidden #goalSrc of the page), floating over the game. Held open by a finger, or pinned by a tap: then the next tap closes it.
function goalPop(from, pinned) {
  document.querySelectorAll('.goalback').forEach(x => x.remove()); const back = document.createElement('div'), r = from.getBoundingClientRect(); back.className = 'goalback'; back.innerHTML = `<div class="goalpop" role="dialog" aria-label="Goals">${$('#goalSrc').innerHTML}</div>`;
  document.body.append(back); const box = back.firstChild, max = innerHeight - 16; // the whole text has to show at once: a held finger cannot scroll
  for (let z = 1; box.getBoundingClientRect().height > max && z > .6;) box.style.zoom = z -= .05;
  const h = box.getBoundingClientRect().height, z = +box.style.zoom || 1; box.style.top = (r.top < innerHeight / 3 && r.bottom + h + 16 < innerHeight ? r.bottom + 8 : Math.max(8, r.top - 10 - h)) / z + 'px';
  back.onclick = () => back.remove(); window.addEventListener('hashchange', () => back.remove(), { once: true }); if (pinned) back.classList.add('pin'); return back;
}
document.addEventListener('click', e => { const g = e.target.closest('[data-goals]'); if (g) goalPop(g, true); });

/* ---------------- router ---------------- */
function route() {
  if (typeof mkPlayOff === 'function') mkPlayOff();
  const [, page, arg, arg2, arg3] = (location.hash || '#/stats').split('/');
  document.querySelectorAll('#nav a, #more a').forEach(a => a.classList.toggle('on', a.getAttribute('href').split('/')[1] === page));
  const nav = document.getElementById('nav'), cur = nav.querySelector('.on'); if (cur) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2; // on a phone the bar scrolls sideways: keep the current page in view
  const more = document.getElementById('more'); if (more) { more.open = false; more.classList.toggle('on', ['add', 'import', 'settings'].includes(page)); }
  document.body.classList.toggle('pzmode', page === 'puzzles');
  window.scrollTo(0, 0);
  if (['add', 'import', 'settings'].includes(page) && !adminUnlocked()) return pageLocked();
  // Old addresses (the Games list, Game page, Task checker and the test page) lead to the Replay page / Stats → Games.
  const to = h => location.replace(h);
  ({ stats: pageStats, analysis: pageAnalysis, games: () => to('#/stats/games'), game: () => to('#/replay/' + (arg || '')), replay: () => pageAnalyze(arg, arg2, arg3), replay2: () => to('#/replay' + (arg ? '/' + arg + (arg2 ? '/' + arg2 : '') : '')), cards: () => pageCards(decodeURIComponent(arg || '')), tracker: pageTracker, puzzles: () => pagePuzzles(arg), mekari: () => openMekari(arg, arg2),
    checker: () => to('#/replay' + (arg && arg2 ? `/${arg}/${arg2}${arg3 ? '/' + arg3 : ''}` : '')), analyze: () => to('#/replay' + (arg ? '/' + arg + (arg2 ? '/' + arg2 : '') : '')), add: pageAdd, import: pageImport, settings: pageSettings }[page] || pageStats)();
}
/* ---------- hover cards: any card, legend or task name on the page shows the card ---------- */
let cardIndex = null, cardRe = null;
function buildCardIndex() {
  cardIndex = {};
  for (const c of allCards()) cardIndex[c.name] = { kind: 'card', ...c };
  for (const t of S.cards.tasks) if (!cardIndex[t.name]) cardIndex[t.name] = { kind: 'task', ...t };
  S.cards.flares.forEach((f, i) => { cardIndex[`Flare #${i + 1}`] = { kind: 'flare', name: `Flare #${i + 1}`, ...f }; });
  const names = Object.keys(cardIndex).sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  cardRe = new RegExp(`(^|[^A-Za-z])(${names.join('|')})(?![A-Za-z0-9])`, 'g');
}
const SKIP = 'script,style,select,option,textarea,input,button,thead,.cn,.card h4,[data-nocard],#cardtip,svg';
function decorateCards(root) {
  if (!cardRe) buildCardIndex();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => !n.nodeValue.trim() || (n.parentElement && n.parentElement.closest(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const todo = []; for (let n; (n = walker.nextNode());) { cardRe.lastIndex = 0; if (cardRe.test(n.nodeValue)) todo.push(n); }
  for (const n of todo) {
    const frag = document.createDocumentFragment(), t = n.nodeValue; let last = 0; cardRe.lastIndex = 0;
    for (let m; (m = cardRe.exec(t));) {
      const start = m.index + m[1].length;
      frag.append(t.slice(last, start));
      const sp = document.createElement('span'); sp.className = 'cn'; sp.dataset.card = m[2]; sp.textContent = m[2]; frag.append(sp);
      last = start + m[2].length;
    }
    frag.append(t.slice(last)); n.replaceWith(frag);
  }
}
function cardTipHTML(c) {
  if (artOn() && artTile(c.name)) { // the artwork carries the card's text; keep a short header
    const tag = c.kind === 'flare' ? 'Flare' : c.kind === 'task' ? `Task · ${c.value} pt${c.value === 1 ? '' : 's'}` : c.deck === 'Legends' ? 'Legend' : LEVEL[c.level] || '';
    return `<div class="ct-h"><b>${esc(c.name)}</b>${c.kind === 'card' && c.deck !== 'Legends' ? deckTag(c.deck) : ''}<span class="tag">${tag}</span></div>${artHTML(c.name, null, c.kind === 'task' ? 340 : 220)}`;
  }
  if (c.kind === 'flare') return `<div class="ct-h"><b>${esc(c.name)}</b><span class="tag">Flare</span></div><p><b>Upper</b> (opponent ${c.heroic}+ upgraded pieces ahead): ${esc(c.heroic_effect)}</p><p><b>Lower</b> (opponent ${c.total}+ pieces ahead): ${esc(c.total_effect)}</p>`;
  if (c.kind === 'task') return `<div class="ct-h"><b>${esc(c.name)}</b><span class="tag">Task · ${c.value} pt${c.value === 1 ? '' : 's'}</span></div><div class="small muted">${esc(c.type)}${c.advanced ? ' · advanced' : ''}</div><p>${esc(c.task)}</p>`;
  return `<div class="ct-h" style="--c:var(--${c.deck})"><b>${esc(c.name)}</b>${c.deck === 'Legends' ? '' : deckTag(c.deck)}<span class="tag">${LEVEL[c.level] || ''}</span></div>
    ${c.image ? `<img src="${esc(c.image)}" alt="">` : ''}${patternHTML(c.pattern)}<p>${esc(c.effect || '')}</p>`;
}
(function setupCardTips() {
  const tip = document.createElement('div'); tip.id = 'cardtip'; tip.hidden = true; document.body.appendChild(tip);
  let cur = null;
  const place = e => { const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + pad, y = e.clientY + pad; if (x + w > innerWidth - 8) x = e.clientX - w - pad; if (y + h > innerHeight - 8) y = Math.max(8, e.clientY - h - pad); tip.style.left = Math.max(8, x) + 'px'; tip.style.top = y + 'px'; };
  const helpHTML = th => { const k = th.dataset.help, h = typeof HELP !== 'undefined' && HELP[k], t = th.dataset.tip; if (!h && !t) return null; return `<div class="ct-h"><b>${esc(th.textContent.replace(/[▲▼]/g, '').trim())}</b></div>${t ? `<p><b>${esc(t.charAt(0).toUpperCase() + t.slice(1))}.</b></p>` : ''}${h ? h.map((x, i) => `<p class="${i ? 'ex' : ''}">${x}</p>`).join('') : ''}${th.closest('table.sortable') ? '<p class="small muted">Click to sort.</p>' : ''}`; };
  document.addEventListener('mouseover', e => { const th = e.target.closest && e.target.closest('th[data-help], th[data-tip]'); if (th) { if (th === cur) return; const html = helpHTML(th); if (html) { cur = th; tip.innerHTML = html; tip.classList.add('help'); tip.hidden = false; place(e); return; } } });
  document.addEventListener('mouseover', e => { if (e.target.closest && e.target.closest('th[data-help], th[data-tip]')) return; tip.classList.remove('help'); const el = e.target.closest && e.target.closest('.cn'); if (!el) { if (cur) { tip.hidden = true; cur = null; } return; } if (el === cur) return; const c = cardIndex && cardIndex[el.dataset.card]; if (!c) return; cur = el; tip.innerHTML = (el.dataset.ctx ? `<div class="small muted" style="margin-bottom:6px">${esc(el.dataset.ctx)}</div>` : '') + cardTipHTML(c); tip.hidden = false; place(e); });
  document.addEventListener('mousemove', e => { if (cur) place(e); });
  document.addEventListener('scroll', () => { tip.hidden = true; cur = null; }, true);
  let timer = null;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => { if (S.cards) decorateCards($('#app')); }, 30); }).observe($('#app'), { childList: true, subtree: true });
})();

loadData().then(() => { window.addEventListener('hashchange', route); route(); if (queuedImport) receiveImport(queuedImport); }).catch(e => { $('#app').innerHTML = `<p class="bad">Could not load data: ${esc(e.message)}</p>`; });
document.addEventListener('click', e => { const m = document.getElementById('more'); if (m && m.open && !m.contains(e.target)) m.open = false; });
// GitHub Pages lets browsers keep the page for a few minutes: if a newer version is live, offer a reload.
(async function checkVersion() {
  try {
    const mine = ([...document.scripts].map(s => s.src).find(s => /app\.js\?v=/.test(s)) || '').match(/v=(\d+)/);
    const live = (await fetch('index.html?t=' + Date.now(), { cache: 'no-store' }).then(r => r.text())).match(/app\.js\?v=(\d+)/);
    if (mine && live && live[1] !== mine[1] && !document.querySelector('.updbar')) {
      const b = document.createElement('div'); b.className = 'updbar';
      b.innerHTML = 'A newer version of this site is available. <button>Reload</button>';
      b.querySelector('button').onclick = () => location.reload();
      document.body.prepend(b);
    }
  } catch (e) { /* offline or blocked: ignore */ }
  setTimeout(checkVersion, 5 * 60 * 1000);
})();
