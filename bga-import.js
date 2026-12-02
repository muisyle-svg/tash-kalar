/*
 * Tash-Kalar import tool. Run on boardgamearena.com (via the "TK import" bookmark, or pasted into the console).
 * On a game page it imports that game; anywhere else it asks for table numbers.
 * It downloads BGA's full log, replays every step/undo/redo so undone tries are marked,
 * and sends the result to the Tash-Kalar site to be saved.
 */
(async () => {
  const SITE = 'https://muisyle-svg.github.io/tash-kalar/';
  if (!/boardgamearena\.com$/.test(location.hostname)) { alert('Open boardgamearena.com first, then run this.'); return; }
  const token = window.bgaConfig && bgaConfig.requestToken;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ajax = url => fetch(url + '&dojo.preventCache=' + Date.now(), { credentials: 'include', headers: { 'X-Request-Token': token, 'X-Requested-With': 'XMLHttpRequest' } }).then(r => r.json());
  const pad = n => String(n).padStart(2, '0');
  const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const fill = (log, args) => String(log || '').replace(/\$\{([^}]+)\}/g, (_, k) => { let v = args ? args[k] : ''; if (v && typeof v === 'object' && 'log' in v) v = fill(v.log, v.args); return v == null ? '' : String(v); });
  const strip = s => { const d = document.createElement('div'); d.innerHTML = s; return d.textContent.replace(/\s+/g, ' ').trim(); };

  // ---------- UI ----------
  document.getElementById('tk-imp')?.remove();
  const box = document.createElement('div'); box.id = 'tk-imp';
  box.style.cssText = 'position:fixed;top:16px;right:16px;z-index:999999;width:420px;background:#fff;color:#222;border:2px solid #2b2118;border-radius:10px;padding:12px;font:13px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.3)';
  box.innerHTML = '<b>Tash-Kalar import</b><span id="tki-x" style="float:right;cursor:pointer">✕</span><div id="tki-b" style="margin-top:8px"></div><div id="tki-s" style="margin-top:8px;max-height:220px;overflow:auto;font:12px monospace;white-space:pre-wrap"></div>';
  document.body.appendChild(box);
  box.querySelector('#tki-x').onclick = () => box.remove();
  const say = m => { const s = box.querySelector('#tki-s'); s.textContent += m + '\n'; s.scrollTop = 1e9; };
  const body = box.querySelector('#tki-b');

  const here = (location.search.match(/table=(\d+)/) || [])[1];
  let ids = here ? [here] : await new Promise(res => {
    body.innerHTML = '<div>Table numbers or game links, one per line:</div><textarea id="tki-t" rows="6" style="width:100%;font:12px monospace"></textarea><button id="tki-go" style="margin-top:6px">Import</button>';
    body.querySelector('#tki-go').onclick = () => res([...new Set(body.querySelector('#tki-t').value.split(/[\s,]+/).map(s => (s.match(/table=(\d+)/) || s.match(/^(\d+)$/) || [])[1]).filter(Boolean))]);
  });
  body.innerHTML = '';
  if (!ids.length) { say('No table numbers.'); return; }

  // ---------- fetching ----------
  async function getInfo(id) {
    const j = await ajax(`/table/table/tableinfos.html?id=${id}`);
    if (j.status != 1) throw new Error(j.error || 'table info error');
    const d = j.data || {}, res = d.result || {};
    const list = Array.isArray(res.player) ? res.player : Object.values(res.player || {});
    if (d.game_name && d.game_name !== 'tashkalar') throw new Error('not a Tash-Kalar game');
    const formOpt = Object.values(d.options || {}).find(o => /form/i.test(o.name || ''));
    const form = formOpt && formOpt.values && formOpt.values[formOpt.value] ? formOpt.values[formOpt.value].name : null;
    return { form, endgame_reason: res.endgame_reason || '', duration_min: res.time_duration ? Math.round(res.time_duration / 60) : null,
      players: list.map(p => ({ id: String(p.player_id || p.id || ''), name: p.name, rank: +p.gamerank, score: +p.score, tiebreak: +p.score_aux, play_order: +p.playorder })) };
  }
  async function getLogs(id) {
    let j = await ajax(`/archive/archive/logs.html?table=${id}&translated=true`);
    for (let t = 0; j.status != 1 && /archiv|cannot find/i.test(j.error || '') && t < 4; t++) {
      if (t === 0) await ajax(`/gamereview/gamereview/requestTableArchive.html?table=${id}`);
      await sleep(2500 + t * 2000);
      j = await ajax(`/archive/archive/logs.html?table=${id}&translated=true`);
    }
    if (j.status != 1) throw new Error(j.error || 'log error');
    return j.data.logs;
  }

  // ---------- parsing ----------
  function parseAction(text, names) {
    const r = { player: '', action: '', detail: '' };
    if (/^End of game/i.test(text)) return { ...r, action: 'game_end' };
    const nm = names.find(n => text === n || text.startsWith(n + ' ') || text.startsWith(n + "'s "));
    if (!nm) return { ...r, action: 'other' };
    r.player = nm; const rest = text.slice(nm.length).trim(); let m;
    if ((m = rest.match(/^chose the (.+?) deck/i))) { r.action = 'chose_deck'; r.detail = m[1]; }
    else if ((m = rest.match(/^summoned (?:an? |the )?(.+?)(?: and |,|$)/i))) { r.action = 'summoned'; r.detail = m[1].replace(/\s*\((?:\d+ points? gained|becoming the Gateway)[^)]*\)/ig, '').trim(); }
    else if ((m = rest.match(/^placed an? (.+?) piece/i))) { r.action = 'placed'; r.detail = m[1]; }
    else if (rest.startsWith("'s ")) r.action = 'other';
    else r.action = (rest.split(' ')[0] || '').toLowerCase().replace(/[^a-z']/g, '');
    return r;
  }
  // Any task object in a notification (initial tasks, the task revealed after a claim) means it was on offer.
  function collectTasks(o, set, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 5) return;
    if (o.type === 'task' && o.name) set.add(strip(String(o.name)));
    if (o.task_name) set.add(strip(String(o.task_name)));
    for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === 'object') collectTasks(v, set, depth + 1);
  }
  // Everything BGA logged, minus display-only noise, so later analysis can use data that has no log text
  // (exact scores, piece counts and deck sizes, piece positions, whose piece was destroyed, cards in hand).
  const SKIP_RAW = new Set(['updateReflexionTime', 'nextChunk', 'piecesDiffSpectator', 'simpleNode', 'simpleNote', 'resend']);
  const DROP_KEYS = new Set(['i18n', 'orig', 'icon', 'chunk', 'used', 'player_name', 'clickable', 'log', 'preserve']);
  function compact(o, depth = 0) {
    if (o == null || typeof o !== 'object') return typeof o === 'string' && /</.test(o) ? strip(o) : o;
    if (depth > 6) return null;
    if (Array.isArray(o)) return o.map(v => compact(v, depth + 1));
    const r = {}; for (const [k, v] of Object.entries(o)) { if (DROP_KEYS.has(k) || v === '' || v == null) continue; const c = compact(v, depth + 1); if (c !== null && !(typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length)) r[k] = c; }
    return r;
  }
  function analyse(packets, names) {
    const rawSeen = new Set();
    const moves = new Map(), seen = new Set(), cards = new Map(); let line = 0, active = null;
    const addCard = c => { if (c && c.name && c.text && c.type && c.type !== 'Flare' && !cards.has(c.name)) cards.set(c.name, { name: c.name, deck: c.type, text: strip(c.text) }); };
    for (const p of packets) {
      const mid = +p.move_id;
      if (!moves.has(mid)) moves.set(mid, { mid, time: +p.time || 0, lines: [], raw: [], undo: 0, redo: 0, activeBefore: active, activeAfter: null, tasks: new Set(), undone: 0 });
      const m = moves.get(mid);
      for (const n of p.data || []) {
        const a = n.args || {};
        if (n.type === 'takeBack') { if (a.type === 'undo') m.undo++; else if (a.type === 'redo') m.redo++; }
        if (n.type === 'gameStateChange' && a.active_player != null) active = String(a.active_player);
        collectTasks(a, m.tasks);
        if (!(n.uid && rawSeen.has(n.uid)) && !SKIP_RAW.has(n.type)) { if (n.uid) rawSeen.add(n.uid); m.raw.push([n.type, /^\/player/.test(n.channel || p.channel || '') ? 'p' : 't', compact(n.type === 'gameStateChange' ? { name: a.name, active_player: a.active_player } : a)]); }
        if (a.card) addCard(a.card); if (Array.isArray(a.retrieve)) a.retrieve.forEach(addCard); if (Array.isArray(a.hand)) a.hand.forEach(addCard);
        if (n.log && !(n.uid && seen.has(n.uid))) {
          if (n.uid) seen.add(n.uid);
          const text = strip(fill(n.log, a));
          if (text) { line++; const d = p.time ? new Date(+p.time * 1000) : null; m.lines.push({ line, mid, time: d ? fmt(d) : '', text }); }
        }
      }
      m.activeAfter = active;
    }
    let stack = [], redoStack = [], owner = null; const stats = { undos: 0, redos: 0 };
    for (const m of [...moves.values()].sort((a, b) => a.mid - b.mid)) {
      if (m.activeBefore !== owner) { stack = []; redoStack = []; owner = m.activeBefore; }
      if (m.undo || m.redo) {
        for (let i = 0; i < m.undo; i++) { const s = stack.pop(); if (!s) continue; stats.undos++; redoStack.push(s); s.undone = 1; s.lines.forEach(l => l.undone = 1); }
        for (let i = 0; i < m.redo; i++) { const s = redoStack.pop(); if (!s) continue; stats.redos++; stack.push(s); s.undone = 0; s.lines.forEach(l => l.undone = 0); }
        m.undone = 1; m.lines.forEach(l => l.undone = 1);
      } else { stack.push(m); redoStack = []; }
      if (m.activeAfter !== m.activeBefore) { stack = []; redoStack = []; owner = m.activeAfter; }
    }
    const all = [...moves.values()].flatMap(m => m.lines).sort((a, b) => a.line - b.line);
    const sorted = [...names].sort((a, b) => b.length - a.length);
    const lines = all.map(l => { const r = parseAction(l.text, sorted); return [l.mid, l.time, r.player, r.action, r.detail, l.undone ? 1 : 0, l.text]; });
    const tasksSeen = [...new Set([...moves.values()].filter(m => !m.undone).flatMap(m => [...m.tasks]))];
    const raw = [...moves.values()].sort((a, b) => a.mid - b.mid).filter(m => m.raw.length).map(m => [m.mid, m.time, m.undone ? 1 : 0, m.raw]);
    return { lines, cards: [...cards.values()], stats, tasksSeen, raw };
  }

  // ---------- run ----------
  const games = [], archived = [];
  let stopped = false;
  const one = async (id, label) => {
    const info = await getInfo(id);
    const packets = await getLogs(id);
    const r = analyse(packets, info.players.map(p => p.name));
    games.push({ table: id, info, lines: r.lines, cards: r.cards, tasks_seen: r.tasksSeen, raw: r.raw });
    say(`${label} ${id}: ${info.players.map(p => `${p.name} ${p.score}`).join(' vs ')}, ${r.lines.length} lines, ${r.stats.undos} undos`);
  };
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    try { await one(id, `[${i + 1}/${ids.length}]`); }
    catch (e) {
      if (/archiv|cannot find/i.test(e.message)) { archived.push(id); say(`[${i + 1}/${ids.length}] ${id}: BGA is still unpacking this old game from its archive; will try it again at the end.`); }
      else say(`[${i + 1}/${ids.length}] ${id}: ${e.message}`);
      if (/limit/i.test(e.message)) { say('BGA replay limit reached; try the rest later.'); stopped = true; break; }
    }
    if (i < ids.length - 1) await sleep(1500);
  }
  // Old games are kept in BGA's archive; asking for them starts an unpack that can take a minute or two.
  if (archived.length && !stopped) {
    say(`Waiting 60 s for BGA to unpack ${archived.length} archived game${archived.length === 1 ? '' : 's'}…`);
    await sleep(60000);
    for (let k = 0; k < archived.length; k++) {
      try { await one(archived[k], `[retry ${k + 1}/${archived.length}]`); }
      catch (e) { say(`[retry ${k + 1}/${archived.length}] ${archived[k]}: ${/archiv|cannot find/i.test(e.message) ? 'still archived; import it again later (it will be ready by then)' : e.message}`); if (/limit/i.test(e.message)) break; }
      await sleep(1500);
    }
  }
  if (!games.length) return;
  const payload = { source: 'tk-bga-import', version: 1, games };

  // ---------- deliver ----------
  const copyBtn = () => {
    body.innerHTML = '<button id="tki-c">Copy import text instead</button>';
    body.querySelector('#tki-c').onclick = () => {
      const ta = document.createElement('textarea'); ta.value = JSON.stringify(payload); document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove();
      say(ok ? 'Copied. On the site, open Import and paste it into the box.' : 'Copy failed. In the console, run copy(window.tkImport)');
    };
  };
  window.tkImport = JSON.stringify(payload);
  const win = window.open(SITE + '#/import', 'tk-site');
  if (!win) { say('Pop-up blocked. Allow pop-ups for this site, or copy instead:'); copyBtn(); return; }
  say('Opening the site…');
  let sent = false;
  const onMsg = e => {
    if (!e.data || e.data.source !== 'tk-site') return;
    if (e.data.ready && !sent) { sent = true; win.postMessage(payload, new URL(SITE).origin); }
    if (e.data.received) { sent = true; say('✔ Sent. Press "Save to GitHub" on the site.'); window.removeEventListener('message', onMsg); }
  };
  window.addEventListener('message', onMsg);
  // the site may already be open in that tab and not announce itself: keep offering until it answers
  for (let t = 0; t < 20 && !sent; t++) { await sleep(500); try { win.postMessage(payload, new URL(SITE).origin); } catch (e) {} }
  copyBtn();
})();
