/* The puzzle map (#/puzzles/map): the same puzzles as the list, as a pixel-art world to walk through.
   One town per difficulty, in it one district per kind of deck, in it one arena per puzzle. The world is laid out from data/puzzles.json by `pmPlan`, so new puzzles get an arena by themselves.
   Loaded on demand by puzzle.js, after puzzlemap-art.js (PMA = the drawings). */
'use strict';
const PM_T = 16, PM_KINDS = Object.keys(PMA.SCHOOLS), PM_TOWNS = { easy: 'Greenmeadow', medium: 'Millbridge', challenging: 'Stonewatch', expert: 'Highcrown', wild: 'Wildmoor', schools: 'Sixgates', 1: 'Old Harbor', 2: 'Ironford', 3: 'Dreadspire' };
const PM_AREA = { Imperial: 'Imperial Forum', Highland: 'Highland Camp', Sylvan: 'Sylvan Grove', Everfrost: 'Everfrost Reach', Nethervoid: 'Nethervoid Rift', Etherweave: 'Etherweave Sanctum', Mixed: 'Mixed Decks Bazaar' };
let PM_WORLD = null; // kept while the page is open; only the first visit builds it

// Cheapest way over the tiles (Dijkstra). cost(i) = Infinity for blocked; goal(i) ends it. Returns tile indexes from start to goal, or null.
function pmWay(W, H, cost, from, goal, diag) {
  const dist = new Float64Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1), heap = [];
  const push = (d, i) => { let k = heap.length; heap.push([d, i]); while (k) { const p = k - 1 >> 1; if (heap[p][0] <= d) break; heap[k] = heap[p]; k = p; } heap[k] = [d, i]; };
  const pop = () => { const top = heap[0], x = heap.pop(); if (heap.length) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= x[0]) break; heap[k] = heap[c]; k = c; } heap[k] = x; } return top; };
  for (const i of from) { dist[i] = 0; push(0, i); }
  while (heap.length) {
    const [d, i] = pop(); if (d > dist[i]) continue; if (goal(i)) { const out = [i]; for (let j = i; prev[j] >= 0;) out.push(j = prev[j]); return out.reverse(); }
    const x = i % W, y = (i / W) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy || dx && dy && !diag) continue; const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx, c = cost(j); if (c === Infinity) continue;
      if (dx && dy && (cost(y * W + nx) === Infinity || cost(ny * W + x) === Infinity)) continue; // no cutting corners
      const nd = d + c * (dx && dy ? 1.414 : 1); if (nd < dist[j]) { dist[j] = nd; prev[j] = i; push(nd, j); }
    }
  }
  return null;
}

/* ---------- the layout ---------- */
// ground: 0 water, 1 sand, 2 grass, 3 + n = the ground of PM_KINDS[n]. path: 1 road, 2 plaza, 3 bridge. solid: cannot be walked on.
function pmPlan(groups) {
  const { hash, noise } = PMA, sets = groups.filter(g => !g.real), real = groups.filter(g => g.real), PLAZA = 12;
  const towns = [sets, real].flatMap(list => list.map((g, i) => {
    const tier = list.length > 1 ? Math.round(i / (list.length - 1) * 2) : 0, z = PMA.SIZE[tier], pw = z.w + 3, ph = z.h + 5 + tier, by = {}; for (const p of g.list) (by[PM_KINDS.includes(p.school) ? p.school : 'Mixed'] ??= []).push(p);
    const sides = [{ h: 0, w: 13, l: [] }, { h: 0, w: 13, l: [] }], flip = i % 2 === 1; // flip: the plaza lies north of the districts
    for (const [kind, list] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) { const n = list.length, cols = n < 4 ? n : n < 5 ? 2 : n < 7 ? 3 : n < 9 ? 4 : Math.ceil(Math.sqrt(n * 1.1)), d = { kind, list, cols, w: cols * pw + 2, h: Math.ceil(n / cols) * ph + 1 }, s = sides[0].h <= sides[1].h ? sides[0] : sides[1]; d.dy = s.h; s.h += d.h + 3; s.w = Math.max(s.w, d.w); s.l.push(d); }
    return { g, key: g.key || g.list[0].level || 1, tier, z, pw, ph, sides, flip, w: sides[0].w + sides[1].w + 5, h: Math.max(sides[0].h, sides[1].h) + PLAZA };
  }));
  // Each land has two columns of towns, climbing first one way, then back: the sets in the west, the puzzles from real games in the east.
  const M = 13, nS = sets.length, col = i => i % 4 === 1 || i % 4 === 2 ? 1 : 0, lands = [towns.slice(0, nS), towns.slice(nS)].filter(l => l.length).map(l => { const rh = []; l.forEach((t, i) => rh[i >> 1] = Math.max(rh[i >> 1] || 0, t.h)); return { l, rh, cw: [0, 1].map(c => Math.max(0, ...l.filter((t, i) => col(i) === c).map(t => t.w))), h: rh.reduce((x, y) => x + y + 13, -13) }; });
  const H = Math.max(...lands.map(l => l.h)) + 2 * M, rivers = []; let W = M;
  for (const n of lands) { n.x = W; let y = H - M - Math.round((H - 2 * M - n.h) / 2); n.l.forEach((t, i) => { const last = i % 2 || i === n.l.length - 1; t.x = col(i) ? W + n.cw[0] + 11 : W + n.cw[0] - t.w; t.y = y - t.h; if (last) { y -= n.rh[i >> 1] + 13; if (i < n.l.length - 1) rivers.push([y + 7, W - 6, W + n.cw[0] + n.cw[1] + 17]); } }); W += n.cw[0] + (n.cw[1] ? 11 + n.cw[1] : 0) + 21; } W += M - 21;
  const N = W * H, ground = new Uint8Array(N), path = new Uint8Array(N), solid = new Uint8Array(N), area = new Int16Array(N).fill(-1), taken = new Uint8Array(N), at = (x, y) => y * W + x, inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const districts = [], spots = [], things = []; const lay = (x, y, w, h, v) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (inside(i, j)) path[at(i, j)] = Math.max(path[at(i, j)], v); }, block = (x, y, w, h) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (inside(i, j)) solid[at(i, j)] = 1; };
  const add = (img, x, y, o = {}) => things.push({ img, x, y, sort: y, ...o }); // x = middle, y = bottom, in pixels
  towns.forEach((t, ti) => {
    const ax = t.ax = t.x + t.sides[0].w + 1, top = t.y + (t.flip ? PLAZA : 0), pz = t.flip ? t.y : t.y + t.h - PLAZA; t.name = PM_TOWNS[t.key] || t.g.title; t.plaza = { x: ax + 1, y: pz + 8 };
    let far = t.flip ? top : pz;
    t.sides.forEach((s, si) => s.l.forEach(d => {
      d.town = t; d.id = districts.length; districts.push(d); const y0 = t.flip ? top + d.dy : pz - d.dy - d.h; d.y = y0; d.x = si ? ax + 4 : ax - 1 - d.w;
      for (let j = d.y; j < d.y + d.h; j++) for (let i = d.x; i < d.x + d.w; i++) taken[at(i, j)] = 1;
      d.list.forEach((p, n) => {
        const r = Math.floor(n / d.cols), c = n % d.cols, last = d.list.length - r * d.cols, off = last < d.cols && !si ? (d.cols - last) * t.pw : 0; // a short row keeps to the avenue
        const x = d.x + 2 + c * t.pw + off + (hash(n, d.id) > .5 ? 1 : 0), yy = d.y + r * t.ph + 3 + t.tier, gx = x + (t.z.w >> 1), gy = yy + t.z.h;
        block(x, yy, t.z.w, t.z.h); solid[at(gx, gy - 1)] = 0; spots.push({ p, d, t, n: spots.length, gx, gy, x, y: yy, tier: t.tier, v: (n + d.id) % 3 }); path[at(gx, gy - 1)] = 1; lay(gx - 1, gy, 3, 1, 1);
        lay(Math.min(gx - 1, ax), gy, Math.max(gx + 2, ax) - Math.min(gx - 1, ax), 2, 1); far = t.flip ? Math.max(far, gy + 2) : Math.min(far, gy);
      });
    }));
    lay(ax, Math.min(far, pz + 4), 3, Math.abs(far - pz) + 4, 1); lay(ax - 6, pz + 2, 15, 8, 2); if (!t.flip) lay(ax, pz + 8, 3, 4, 1); else lay(ax, pz, 3, 4, 1);
    const cx = ax * PM_T + 24; add('fountain', cx, (pz + 7) * PM_T, { sort: (pz + 7) * PM_T - 6 }); block(ax - 1, pz + 4, 5, 3); const gy = t.flip ? pz + 1 : pz + 12; add('gate', cx, gy * PM_T); block(ax - 1, gy - 1, 1, 1); block(ax + 3, gy - 1, 1, 1); solid[at(ax, gy - 1)] = solid[at(ax + 2, gy - 1)] = 0; path[at(ax - 1, gy - 1)] = path[at(ax + 3, gy - 1)] = 1;
    for (const [x, yy] of [[ax - 5, pz + 4], [ax + 7, pz + 4], [ax - 5, pz + 9], [ax + 7, pz + 9]]) { add('lamp', x * PM_T + 8, yy * PM_T); block(x, yy - 1, 1, 1); }
    for (const [i, x] of [ax - 4, ax + 5].entries()) if (t.tier || i) { add('stall', x * PM_T + 16, (pz + 4) * PM_T, { v: ti + i }); block(x, pz + 3, 2, 1); }
  });
  // land around the towns, sea elsewhere, a river between the rows of sets
  const box = (r, x, y) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w + 1), Math.max(r.y - y, 0, y - r.y - r.h + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = at(x, y), d = Math.min(...towns.map(t => box(t, x, y))), edge = Math.min(x, y, W - 1 - x, H - 1 - y), n = noise(x / 7, y / 7, 2) * 5 + noise(x / 3, y / 3, 3) * 1.5; let sea = d - n - 3.6; if (edge < 2) sea = 1; for (const [r, x0, x1] of rivers) if (x > x0 && x < x1) sea = Math.max(sea, 1.4 - Math.abs(y - r - Math.sin(x / 9) * 2.4 - noise(x / 6, 1, 9) * 1.6));
    ground[i] = path[i] || taken[i] ? 2 : sea > 0 ? 0 : sea > -1.3 ? 1 : 2;
    if (ground[i]) { let best = 1.6, k = -1; for (const e of districts) { const q = box(e, x, y) + (noise(x / 4, y / 4, 7) - .5) * 3.4; if (q < best) { best = q; k = e.id; } } if (k >= 0) { ground[i] = 3 + PM_KINDS.indexOf(districts[k].kind); area[i] = k; } }
  }
  // roads from town to town; over water they are bridges
  const streets = towns.map(t => { const s = new Set(); for (let y = t.y; y < t.y + t.h; y++) for (let x = t.ax; x < t.ax + 3; x++) if (path[at(x, y)] && !solid[at(x, y)]) s.add(at(x, y)); return s; });
  const near = (x, y, r, f) => { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (inside(x + i, y + j) && f(at(x + i, y + j))) return true; return false; };
  const links = towns.slice(1).map((t, i) => [i, i + 1]); if (nS > 1 && real.length) links.push([1, nS]); if (nS > 3) links.push([0, 3]);
  for (const [f, g] of links) {
    const way = pmWay(W, H, i => { const x = i % W, y = (i / W) | 0; if (x < 3 || y < 3 || x > W - 4 || y > H - 4 || (taken[i] || solid[i]) && !path[i] || taken[i]) return Infinity; return path[i] ? .5 : ground[i] ? 1 + noise(x / 4, y / 4, 11) * 2.5 + (near(x, y, 1, j => taken[j]) ? 4 : 0) : 5; }, streets[f], i => streets[g].has(i));
    if (way) for (const i of way) for (const j of [i, i + 1, i + W, i + W + 1]) if (!path[j] && !taken[j] && !solid[j]) path[j] = ground[j] ? 1 : 3;
  }
  for (let i = 0; i < N; i++) if (!ground[i] && path[i] !== 3) solid[i] = 1;
  // houses, then trees and other things that fit the ground
  const free = (x, y) => inside(x, y) && !path[at(x, y)] && !solid[at(x, y)] && !taken[at(x, y)] && ground[at(x, y)] > 1, busy = (x, y, r) => near(x, y, r, i => path[i]);
  towns.forEach((t, ti) => { let n = 0; for (let k = 0; k < 500 && n < 5 + t.tier * 3; k++) { const x = t.x - 3 + Math.floor(hash(k, ti, 21) * (t.w + 2)), y = t.y - 2 + Math.floor(hash(k, ti, 22) * (t.h + 3)); let ok = true; for (let j = -2; j < 5 && ok; j++) for (let i = -1; i < 5 && ok; i++) ok = free(x + i, y + j); if (!ok || !busy(x + 1, y + 3, 7)) continue; add('house', (x + 2) * PM_T, (y + 4) * PM_T, { v: Math.floor(hash(k, ti, 23) * 6) }); block(x, y + 1, 4, 3); for (let j = y - 1; j < y + 5; j++) for (let i = x - 1; i < x + 5; i++) taken[at(i, j)] = 2; n++; } });
  const TALL = { Imperial: ['cypress', 'cypress', 'column', 'statue'], Highland: ['pine', 'autumn', 'standing', 'tent', 'totem'], Sylvan: ['grove', 'elder', 'oak', 'grove'], Everfrost: ['snowpine', 'snowpine', 'icespire'], Nethervoid: ['dead', 'obsidian', 'dead'], Etherweave: ['crystal', 'obelisk', 'crystal'], Mixed: ['stall', 'oak', 'tent', 'autumn'] };
  const LOW = { Imperial: ['bush', 'column'], Highland: ['rock', 'fire', 'stump'], Sylvan: ['mushroom', 'bush', 'stump'], Everfrost: ['snowrock', 'snowrock'], Nethervoid: ['pool', 'rock'], Etherweave: ['rock', 'crystal'], Mixed: ['barrel', 'barrel', 'bush'] }, WIDE = { tent: 1, stall: 1, pool: 1, grove: 1, elder: 1 };
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = at(x, y), g = ground[i]; if (g < 1 || path[i] || solid[i] || taken[i] === 2) continue; const r = hash(x, y, 31), q = hash(x, y, 32), below = [1, 2, 3].some(k => inside(x, y - k) && path[at(x, y - k)]), beside = path[i - 1] || path[i + 1] || path[i + W]; let kind = null;
    if (g === 1) { if (r > .985) kind = 'rock'; } else if (g === 2) { const f = noise(x / 6, y / 6, 41); if (!below && !beside && r < (f > .56 ? .62 : .05)) kind = noise(x / 14, y / 14, 42) > .52 ? 'pine' : q > .93 ? 'autumn' : 'oak'; else if (r > .985) kind = q > .5 ? 'rock' : 'bush'; }
    else { const s = PM_KINDS[g - 3], rim = !taken[i], tall = !below && !beside, list = tall ? TALL[s] : LOW[s], sides = solid[i - 1] || solid[i + 1]; if (r < (rim ? (tall ? .4 : .12) : tall ? .17 : .09)) { kind = list[Math.floor(q * list.length)]; if (WIDE[kind] && (sides || beside)) kind = LOW[s][0]; if (WIDE[kind] && beside) kind = null; } }
    if (!kind) continue; const jx = Math.round((hash(x, y, 33) - .5) * 5), jy = Math.round(hash(x, y, 34) * 4); add(kind, x * PM_T + 8 + jx, (y + 1) * PM_T - jy, { v: Math.floor(hash(x, y, 35) * 12) }); solid[i] = 1; if (WIDE[kind] && !['grove', 'elder'].includes(kind)) { if (!path[i + 1]) solid[i + 1] = 1; if (!path[i - 1]) solid[i - 1] = 1; }
  }
  return { W, H, ground, path, solid, area, towns, districts, spots, things, start: { x: (towns[0].plaza.x + .5) * PM_T, y: (towns[0].plaza.y + .5) * PM_T } };
}

/* ---------- the ground, one pixel at a time ---------- */
function pmGround(w) {
  const { hash, noise, tone, mixc, C, SCHOOLS } = PMA, { W, H, ground, path } = w, G = C.leaf, lawn = PMA.ramp('#3d7a3c #4b8d42 #599c48 #69aa50 #86bf5f');
  const cl = (v, m) => v < 0 ? 0 : v >= m ? m - 1 : v, tile = (g, x, y) => g[cl(y >> 4, H) * W + cl(x >> 4, W)];
  // what a pixel belongs to: 0 water, 1.. ground, +20 road, +40 plaza, 60 bridge
  const kind = (x, y) => { if (tile(path, x, y) === 3) return 60; const a = noise(x / 5, y / 5, 51) - .5, b = noise(x / 5, y / 5, 52) - .5, p = tile(path, x + a * 7 | 0, y + b * 7 | 0), c = noise(x / 13, y / 13, 53) - .5, d = noise(x / 13, y / 13, 54) - .5, g = tile(ground, x + c * 20 + a * 5 | 0, y + d * 20 + b * 5 | 0); return p === 1 || p === 2 ? (g || 2) + 20 * p : g; };
  const floor = (k, x, y) => {
    if (k === 60) return tone(C.wood, y % 16 === 0 || x % 8 === 0 ? 1 : 2.6 + (hash(x >> 3, y >> 4, 3) - .5) * 1.4);
    const h = hash(x, y, 1), n = noise(x / 9, y / 9, 61), p = Math.floor(k / 20), g = k % 20, s = g > 2 ? PM_KINDS[g - 3] : null, S = s && SCHOOLS[s];
    if (g === 0) { const deep = noise(x / 26, y / 20, 5); return deep > .5 ? 0xffa8703a : 0xffb87f45; }
    if (p === 2) { const r = S ? S.path : C.rock, u = (x + (y >> 3 & 1) * 6) % 12, v = y % 8; return tone(r, u === 0 || v === 0 ? 1.9 : 3 + (hash(Math.floor((x + (y >> 3 & 1) * 6) / 12), y >> 3, 4) - .5) * 1.1); }
    if (p === 1) { const r = S ? S.path : SCHOOLS.Highland.path; if (s === 'Imperial' || s === 'Etherweave') { const u = (x + (y >> 3 & 1) * 5) % 10, v = y % 8; return tone(r, u === 0 || v === 0 ? 2 : 3 + (hash(Math.floor((x + (y >> 3 & 1) * 5) / 10), y >> 3, 4) - .5)); } return tone(r, 2.6 + (n > .6 ? .8 : n < .34 ? -.7 : 0) + (h > .97 ? -1.3 : h < .02 ? 1.2 : 0)); }
    if (g === 1) return tone(C.sand, 3 + (n > .62 ? .7 : 0) + (h > .97 ? -1 : 0));
    if (g === 2) return tone(lawn, 1.8 + (n > .58 ? .9 : n < .36 ? -.8 : 0) + (h > .985 ? 1.5 : 0));
    const r = S.ground, m = noise(x / 4, y / 4, 62);
    if (s === 'Imperial') { const u = x % 16, v = y % 16, q = hash(x >> 4, y >> 4, 6); return tone(r, u === 0 || v === 0 ? 1.4 : u === 1 || v === 1 ? 3.6 : 2.4 + (q - .5) * 1.5 + (q > .86 && Math.abs(u - 8) + Math.abs(v - 8) < 5 ? 1.2 : 0)); }
    if (s === 'Everfrost') return tone(r, 2.6 + (noise(x / 14, y / 4, 63) > .62 ? -1 : 0) + (n > .6 ? 1 : 0) + (h > .992 ? 2 : 0));
    if (s === 'Nethervoid') { const c = Math.abs(noise(x / 11, y / 9, 64) - .5), e = Math.abs(noise(x / 11 + 40, y / 9, 65) - .5), q = noise(x / 40, y / 40, 66); return q > .5 && Math.min(c, e) < .016 ? tone(C.lava, 1.6 + q * 2.2) : tone(r, 1.8 + (n > .58 ? 1 : n < .4 ? -1 : 0) + (Math.min(c, e) < .035 ? -1 : 0)); }
    if (s === 'Etherweave') { const u = (x + 8) % 32, v = (y + 8) % 32, e = Math.abs(u - 16) + Math.abs(v - 16); return u === 0 || v === 0 ? r[0] : e === 9 && hash(x >> 5, y >> 5, 8) > .55 ? C.glow[2] : tone(r, 2 + (hash((x + 8) >> 5, (y + 8) >> 5, 6) - .5) * 1.5 + (u === 1 || v === 1 ? 1 : 0) + (m > .72 ? .7 : 0)); }
    if (s === 'Mixed') return tone(r, 2 + ((x >> 4) + (y >> 4) & 1 ? .9 : 0) + (h > .96 ? .8 : h < .03 ? -.8 : 0));
    return tone(r, 2 + (n > .57 ? .9 : n < .38 ? -.9 : 0) + (h > .97 ? 1.4 : 0) + (m > .76 ? .7 : 0)); // Highland heath, Sylvan moss
  };
  function chunk(cx, cy, S) {
    const c = PMA.canvas(S, S), g = c.getContext('2d'), px = new Uint32Array(S * S), M = 5, K = new Uint8Array((S + 2) * (S + 2 * M)), kw = S + 2, X = cx * S, Y = cy * S; for (let y = -M; y < S + M; y++) for (let x = -1; x <= S; x++) K[(y + M) * kw + x + 1] = kind(X + x, Y + y);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y + M) * kw + x + 1, k = K[i], wx = X + x, wy = Y + y; let v = floor(k, wx, wy);
      if (k === 0) { let up = 0; for (let j = 1; j <= 5; j++) if (K[i - j * kw]) { up = j; break; } const side = K[i - 1] || K[i + 1] || K[i + kw]; if (up && up < 4) v = K[i - up * kw] === 60 ? C.wood[0] : tone(C.bark, 3.2 - up * .9); else if (up || side) v = 0xffeed9a6; }
      else if (k >= 20 && k < 60) { if (K[i - kw] < 20 || K[i - 1] < 20) v = mixc(v, 0xff241c2e, .3); else if (K[i + kw] < 20 || K[i + 1] < 20) v = mixc(v, 0xffffffff, .22); }
      else if (k !== 60) { const o = K[i - kw], e = K[i + 1]; if (o && o < 20 && o !== k && k > 1 || e && e < 20 && e !== k && k > 1) v = mixc(v, 0xff241c2e, .16); if (K[i + kw] === 0) v = mixc(v, 0xffffffff, .25); }
      px[y * S + x] = v;
    }
    g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), S, S), 0, 0);
    const T = PM_T, dot = (x, y, a, b, c) => { g.fillStyle = PMA.css(c); g.fillRect(x, y, a, b); }; // small growth and litter
    for (let ty = Y / T; ty < (Y + S) / T; ty++) for (let tx = X / T; tx < (X + S) / T; tx++) {
      const i = ty * W + tx; if (tx >= W || ty >= H || path[i] || ground[i] < 1) continue; const q = hash(tx, ty, 71), x = tx * T - X + 3 + Math.floor(hash(tx, ty, 72) * 8), y = ty * T - Y + 4 + Math.floor(hash(tx, ty, 73) * 8), s = ground[i] > 2 ? PM_KINDS[ground[i] - 3] : ground[i] === 2 ? 'grass' : 'sand';
      if (s === 'grass' || s === 'Sylvan' || s === 'Highland') { if (q < .3) { const r = s === 'Highland' ? C.moss : G; dot(x, y, 1, 3, r[s === 'Sylvan' ? 3 : 1]); dot(x + 2, y - 1, 1, 4, r[3]); dot(x + 4, y, 1, 3, r[s === 'Sylvan' ? 3 : 1]); } else if (q < .36) { const f = [C.red[3], C.gold[4], C.violet[3], C.bone[4]][Math.floor(q * 997) % 4]; dot(x, y, 3, 1, f); dot(x + 1, y - 1, 1, 3, f); dot(x + 1, y, 1, 1, C.gold[3]); dot(x + 1, y + 2, 1, 2, C.leaf[1]); } }
      else if (s === 'Everfrost' && q < .12) { dot(x, y, 5, 1, C.snow[1]); dot(x + 1, y + 2, 5, 1, C.snow[2]); } else if (s === 'Nethervoid' && q < .08) { dot(x, y, 4, 3, C.bone[3]); dot(x + 1, y + 1, 1, 1, C.void[0]); dot(x + 3, y + 1, 1, 1, C.void[0]); dot(x + 1, y + 3, 2, 1, C.bone[2]); }
      else if (s === 'sand' && q < .1) { dot(x, y, 2, 1, C.bone[4]); dot(x + 1, y + 1, 2, 1, C.bone[2]); } else if (s === 'Mixed' && q < .16) dot(x, y, 2, 2, [C.red[2], C.royal[2], C.green[2], C.gold[2]][Math.floor(q * 991) % 4]);
    }
    g.fillStyle = 'rgba(25,18,45,.26)'; for (const t of w.near(X - 70, Y - 40, S + 140, S + 80)) { const r = t.shade; if (r) { g.beginPath(); g.ellipse(Math.round(t.x - X + r * .22), Math.round(t.y - Y - (t.lift || 2)), r, Math.max(3, r * (t.spot ? .72 : .34)), 0, 0, 7); g.fill(); } }
    return c;
  }
  return { chunk, color: (x, y) => floor(kind(x, y), x, y) };
}

function pmBuild() {
  const w = pmPlan(pzGroups()), art = PMA.props(), cache = {}, S = 256, chunks = new Map();
  for (const t of w.things) { const l = art[t.img]; t.c = l[(t.v || 0) % l.length]; t.shade = { fountain: 0, gate: 0, house: 27, lamp: 5, pool: 0, fire: 8 }[t.img] ?? Math.min(18, t.c.width * .42); t.left = Math.round(t.x - t.c.width / 2); t.top = Math.round(t.y - t.c.height); if (t.img === 'house') t.lift = 6; }
  for (const s of w.spots) { const a = cache[s.d.kind + s.tier + s.v] ??= PMA.arena(s.d.kind, s.tier, s.v), x = s.gx * PM_T + 8, y = s.gy * PM_T; s.thing = { spot: s, c: a.img, x, y, sort: y - 15, left: Math.round(x - a.w / 2), top: y + a.foot - a.h, shade: a.w * .5, lift: PMA.SIZE[s.tier].ry, gate: a.gate.h }; w.things.push(s.thing); const l = s.p.batch ? pzGroupOf(s.p).list : null; s.no = l ? l.indexOf(s.p) + 1 : s.p.id; }
  w.things.sort((a, b) => a.sort - b.sort); const ys = w.things.map(t => t.sort);
  w.near = (x, y, ww, hh) => { let lo = 0, hi = ys.length; while (lo < hi) { const m = lo + hi >> 1; if (ys[m] < y) lo = m + 1; else hi = m; } const out = []; for (; lo < ys.length && ys[lo] < y + hh + 170; lo++) { const t = w.things[lo]; if (t.left < x + ww && t.left + t.c.width > x && t.top < y + hh) out.push(t); } return out; };
  const G = pmGround(w); w.color = G.color; w.chunk = (cx, cy, make = true) => { const k = cx + ',' + cy; let c = chunks.get(k); if (c) { chunks.delete(k); chunks.set(k, c); } else if (make) { c = G.chunk(cx, cy, S); chunks.set(k, c); if (chunks.size > 70) chunks.delete(chunks.keys().next().value); } return c; };
  w.S = S; w.sig = `${w.W}x${w.H}x${w.spots.length}`; w.heroes = {}; w.hero = k => w.heroes[k] ??= PMA.hero(k); return w;
}

/* ---------- the page ---------- */
const pmMine = () => store.get('tk-puzzle-map', {}), pmKeep = o => store.set('tk-puzzle-map', { ...pmMine(), ...o });
function pmMap() {
  const w = PM_WORLD = PM_WORLD || pmBuild(), T = PM_T, me = pmMine(), css = PMA.css, C = PMA.C, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  $('#app').innerHTML = `<div class="pm" data-nocard><canvas class="pmc" tabindex="0" role="application" aria-label="Map of the puzzles. Arrow keys walk, Enter goes into the arena you stand at. The list view shows the same puzzles as links."></canvas>
    <div class="pmtop"><div class="pmsw" role="group" aria-label="Layout"><a href="#/puzzles/list">List</a><a href="#/puzzles/map" aria-current="page">Map</a></div><span class="pmbox" id="pmDone"></span><i></i><button class="pmbox" id="pmWorld">World map</button><button class="pmbox pmme" id="pmHero" aria-label="Choose your character"></button></div>
    <div class="pmzone" id="pmZone" aria-live="polite"></div><div class="pmsign" id="pmSign" hidden></div><div class="pmhelp" id="pmHelp" ${me.x ? 'hidden' : ''}>${matchMedia('(pointer:coarse)').matches ? 'Tap where you want to go. Tap an arena to walk to its gate.' : 'Walk with the arrow keys or WASD, or click where you want to go. Go through a gate to play the puzzle.'}</div></div>`;
  const root = $('.pm'), cv = $('.pmc'), g = cv.getContext('2d', { alpha: false }), sign = $('#pmSign'), zone = $('#pmZone');
  const kept = me.sig === w.sig && me.x && !w.solid[(me.y >> 4) * w.W + (me.x >> 4)], last = PZ && w.spots.find(s => s.p === PZ.p);
  const you = { ...(kept ? { x: me.x, y: me.y } : w.start), dir: 0, step: 0, hero: PMA.HEROES[me.hero] ? me.hero : 'Imperial' }, keys = new Set(), sparks = [], motes = [];
  let k = 3, vw = 0, vh = 0, cam = null, way = [], goal = null, spot = null, area, town, done, save, day, t0 = 0, saved = 0, wipe = calm ? 0 : 1, leaving = null, chosen = !!PMA.HEROES[me.hero], hold = null;
  const read = () => { done = new Set(pzSolved()); save = store.get('tk-puzzle-save', {}); day = pzDaily(); const n = w.spots.filter(s => done.has(s.p.id)).length; $('#pmDone').textContent = `${n}/${w.spots.length} solved`; }, going = p => !!(save[p.id] && save[p.id].h && save[p.id].h.length);
  const place = s => { you.x = s.gx * T + 8; you.y = s.gy * T + 9; you.dir = 0; way = []; cam = null; };
  if (last) { place(last); if (PZ.done && !PZ.partied) { PZ.partied = true; if (PZ.res && PZ.res.ok && !calm) for (let i = 0; i < 70; i++) sparks.push({ x: you.x + (i % 2 ? 18 : -18), y: you.y - 34, vx: (Math.random() - .5) * 90, vy: -60 - Math.random() * 90, t: 1.2 + Math.random() * 1.4, c: css([C.red, C.gold, C.green, C.royal, C.violet][i % 5][3]) }); } }
  read();
  const face = () => { const b = $('#pmHero'), c = PMA.canvas(22, 22); c.getContext('2d').drawImage(w.hero(you.hero), 0, 1, 22, 22, 0, 0, 22, 22); b.replaceChildren(c, Object.assign(document.createElement('span'), { textContent: PMA.HEROES[you.hero].name })); }; face();
  const size = () => { const top = root.getBoundingClientRect().top + scrollY, r = devicePixelRatio || 1, W = root.clientWidth, H = Math.max(380, innerHeight - top); root.style.height = H + 'px'; k = Math.max(1, Math.round(r * PMA.clamp(Math.min(W / 420, H / 230), 1.9, 5))); vw = Math.ceil(W * r / k); vh = Math.ceil(H * r / k); cv.width = vw; cv.height = vh; cv.style.width = vw * k / r + 'px'; cv.style.height = vh * k / r + 'px'; }; size();
  const free = (x, y) => { for (const [a, b] of [[-4, -4], [4, -4], [-4, 1], [4, 1]]) { const tx = x + a >> 4, ty = y + b >> 4; if (tx < 0 || ty < 0 || tx >= w.W || ty >= w.H || w.solid[ty * w.W + tx]) return false; } return true; };
  const gates = new Set(w.spots.map(s => (s.gy - 1) * w.W + s.gx)); // a path never leads through a gate: that would start the puzzle
  const walkTo = (tx, ty) => { // to the tile, or the nearest one that can be reached
    let best = -1, bd = 1e9; for (let r = 0; r < 9 && best < 0; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const x = tx + i, y = ty + j, q = y * w.W + x; if (x < 0 || y < 0 || x >= w.W || y >= w.H || w.solid[q] || i * i + j * j >= bd) continue; best = q; bd = i * i + j * j; }
    if (best < 0) return;
    const r = pmWay(w.W, w.H, i => w.solid[i] || gates.has(i) && i !== best ? Infinity : 1, [(you.y >> 4) * w.W + (you.x >> 4)], i => i === best, true); way = r ? r.slice(1).map(i => [i % w.W * T + 8, ((i / w.W) | 0) * T + 10]) : [];
  };
  const enter = s => { if (leaving) return; place(s); keep(); if (calm) { location.hash = '#/puzzles/' + s.p.id; return; } leaving = s; wipe = 0; };
  const keep = () => pmKeep({ hero: chosen ? you.hero : null, x: Math.round(you.x), y: Math.round(you.y), sig: w.sig });
  const showSign = s => {
    spot = s; sign.hidden = !s; if (!s) return; const p = s.p, g = pzGroupOf(p), ok = done.has(p.id);
    sign.innerHTML = `${pzMini(p)}<div><h2>${esc(pzName(p))}</h2><p class="pmk">${esc(g.title)} · ${esc(p.school === 'Mixed' ? 'Mixed decks' : p.school)}${p === day ? ' · Puzzle of the day' : ''}${ok ? ' · <b>Solved</b>' : going(p) ? ' · In progress' : ''}</p><p>${pzGoals(p).map(esc).join('<br>')}</p></div><button id="pmGo">${ok ? 'Play again' : going(p) ? 'Continue' : 'Enter'}</button>`; $('#pmGo').onclick = () => enter(s);
  };
  const showZone = () => { const i = (you.y >> 4) * w.W + (you.x >> 4), a = w.area[i], d = w.districts[a], t = d ? d.town : w.towns.find(t => you.x >= (t.x - 2) * T && you.x < (t.x + t.w + 2) * T && you.y >= (t.y - 2) * T && you.y < (t.y + t.h + 2) * T); const key = d ? 'd' + a : t ? 't' + t.name : ''; if (key === area) return; area = key; you.kind = d && d.kind; if (!key || !d && town === t) { town = t || town; return; } town = t; const l = d ? d.list : t.g.list, n = l.filter(p => done.has(p.id)).length; zone.innerHTML = `<div><b>${esc(d ? PM_AREA[d.kind] : t.name)}</b><span>${d ? esc(t.name) + ' · ' : ''}${esc(t.g.title)} · ${n}/${l.length} solved</span></div>`; };
  const at = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * vw / r.width + cam.x, (e.clientY - r.top) * vh / r.height + cam.y]; };
  const hit = (x, y) => w.near(x, y, 1, 1).filter(t => t.spot && y < t.y + 4 && x > t.left + 5 && x < t.left + t.c.width - 5 && y > t.top + 8).pop();
  cv.onpointerdown = e => { if (e.button) return; cv.focus({ preventScroll: true }); $('#pmHelp').hidden = true; const [x, y] = at(e), h = hit(x, y); if (h) { if (spot === h.spot && Math.abs(you.x - h.x) < 12) return enter(h.spot); walkTo(h.spot.gx, h.spot.gy); return; } walkTo(x >> 4, y >> 4); goal = { x: (x >> 4) * T + 8, y: (y >> 4) * T + 10, t: 1 }; hold = { e, t: 0 }; try { cv.setPointerCapture(e.pointerId); } catch (_) { } };
  cv.onpointermove = e => { if (hold) hold.e = e; else cv.style.cursor = cam && hit(...at(e)) ? 'pointer' : 'default'; }; cv.onpointerup = cv.onpointercancel = () => { hold = null; };
  const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };
  const down = e => { if (!cv.isConnected) return off(); if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return; const ui = e.target.closest && e.target.closest('a,button,input,select,summary'); if (DIRS[e.code]) { keys.add(e.code); way = []; $('#pmHelp').hidden = true; e.preventDefault(); } else if ((e.key === 'Enter' || e.key === ' ') && !ui && spot) { e.preventDefault(); enter(spot); } else if (e.code === 'KeyM' && !ui) { e.preventDefault(); world(); } };
  const up = e => keys.delete(e.code), blur = () => { keys.clear(); hold = null; }, off = () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur); removeEventListener('resize', size); };
  addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur); addEventListener('resize', size);
  const travel = (x, y, s) => { if (s) place(s); else { you.x = x; you.y = y; way = []; cam = null; } wipe = calm ? 0 : 1; area = town = undefined; keep(); cv.focus({ preventScroll: true }); };
  const world = () => pmWorldMap(w, you, { done, going, day, travel }), pick = () => pmPick(you.hero, h => { you.hero = h; chosen = true; face(); keep(); cv.focus({ preventScroll: true }); });
  $('#pmWorld').onclick = world; $('#pmHero').onclick = pick;

  function move(dt) {
    let dx = 0, dy = 0; for (const c of keys) { dx += DIRS[c][0]; dy += DIRS[c][1]; }
    if (hold && (hold.t += dt) > .25) { hold.t = 0; const [x, y] = at(hold.e); walkTo(x >> 4, y >> 4); goal = null; }
    let pace = 104 * dt; if (way.length > 14) pace *= 1.6;
    if (dx || dy) { const n = Math.hypot(Math.sign(dx), Math.sign(dy)) || 1; dx = Math.sign(dx) / n * pace; dy = Math.sign(dy) / n * pace; if (dx && free(you.x + dx, you.y)) you.x += dx; else if (dx && !dy) for (const s of [-3, 3]) if (free(you.x + dx, you.y + s)) { you.y += Math.sign(s) * pace * .6; break; } if (dy && free(you.x, you.y + dy)) you.y += dy; else if (dy && !dx) for (const s of [-5, 5]) if (free(you.x + s, you.y + dy)) { you.x += Math.sign(s) * pace * .6; break; } }
    else if (way.length) { while (pace > 0 && way.length) { const [x, y] = way[0], ex = x - you.x, ey = y - you.y, d = Math.hypot(ex, ey); dx = ex || dx; dy = ey || dy; if (d <= pace) { you.x = x; you.y = y; way.shift(); pace -= d; } else { you.x += ex / d * pace; you.y += ey / d * pace; pace = 0; } } }
    else { you.step = 0; return; }
    you.dir = Math.abs(dx) > Math.abs(dy) * 1.1 ? dx > 0 ? 1 : 3 : dy > 0 ? 0 : 2; you.step += dt * 8;
    const tx = you.x >> 4, ty = you.y - 3 >> 4, s = w.spots.find(s => s.gx === tx && s.gy - 1 === ty); if (s) enter(s);
  }
  function draw(now, dt) {
    const mx = w.W * T - vw, my = w.H * T - vh, want = { x: PMA.clamp(you.x - vw / 2, 0, Math.max(0, mx)), y: PMA.clamp(you.y - 14 - vh / 2 + (spot && vw < 260 ? 26 : 0), 0, Math.max(0, my)) }; if (!cam) cam = want; else { const f = 1 - Math.exp(-dt * 7); cam = { x: cam.x + (want.x - cam.x) * f, y: cam.y + (want.y - cam.y) * f }; }
    const cx = Math.round(cam.x), cy = Math.round(cam.y), S = w.S, sec = now / 1000; g.imageSmoothingEnabled = false; g.fillStyle = '#3a70a8'; g.fillRect(0, 0, vw, vh);
    for (let y = Math.floor(cy / S); y * S < cy + vh; y++) for (let x = Math.floor(cx / S); x * S < cx + vw; x++) g.drawImage(w.chunk(x, y), x * S - cx, y * S - cy);
    g.fillStyle = '#a6d9ee'; for (let y = cy >> 4; y * T < cy + vh; y++) for (let x = cx >> 4; x * T < cx + vw; x++) { if (x < 1 || y < 1 || x >= w.W - 1 || y >= w.H - 1) continue; const i = y * w.W + x; if (w.ground[i] || w.path[i]) continue; const h = PMA.hash(x, y, 9), q = (sec * .4 + h * 7) % 3; if (h < .3 && q < 1 && !w.ground[i - w.W] && !w.ground[i + w.W] && !w.ground[i - 1] && !w.ground[i + 1]) { const l = Math.round(2 + Math.sin(q * 3.14) * 5); g.globalAlpha = Math.sin(q * 3.14) * .8; g.fillRect(x * T - cx + 8 - (l >> 1), y * T - cy + Math.floor(h * 40), l, 1); } } g.globalAlpha = 1;
    if (goal && way.length) { goal.t += dt * 3; const r = 4 + Math.round(Math.sin(goal.t * 3)); g.fillStyle = '#fff6d8'; for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { g.fillRect(goal.x - cx + a * r - (a > 0 ? 2 : 0), goal.y - cy + b * r - (b > 0 ? 0 : 0), 3, 1); g.fillRect(goal.x - cx + a * r, goal.y - cy + b * r - (b > 0 ? 2 : 0), 1, 3); } }
    let drawn = false; const hero = () => { drawn = true; const x = Math.round(you.x) - cx, y = Math.round(you.y) - cy; g.fillStyle = 'rgba(25,18,45,.3)'; g.beginPath(); g.ellipse(x, y, 7, 3, 0, 0, 7); g.fill(); g.drawImage(w.hero(you.hero), (Math.floor(you.step) & 3) * PMA.HW, you.dir * PMA.HH, PMA.HW, PMA.HH, x - 11, y - 25, PMA.HW, PMA.HH); };
    const tops = []; for (const t of w.near(cx, cy, vw, vh)) { if (!drawn && t.sort > you.y) hero(); const hid = drawn && t.c.height > 45 && !(t.img === 'gate') && you.x > t.left - 2 && you.x < t.left + t.c.width + 2 && you.y - 12 > t.top && you.y < t.y; if (hid) g.globalAlpha = .55; g.drawImage(t.c, t.left - cx, t.top - cy); g.globalAlpha = 1; if (t.spot) tops.push(gate(t, cx, cy, sec)); }
    if (!drawn) hero(); tops.forEach(f => f && f());
    for (let i = sparks.length; i--;) { const s = sparks[i]; s.t -= dt; s.vy += 130 * dt; s.x += s.vx * dt; s.y += s.vy * dt; if (s.t < 0) { sparks.splice(i, 1); continue; } g.fillStyle = s.c; g.fillRect(Math.round(s.x) - cx, Math.round(s.y) - cy, 2, 2); }
    if (!calm) weather(cx, cy, dt);
    if (wipe > 0 || leaving) { wipe = leaving ? wipe + dt * 2.6 : wipe - dt * 2.4; const r = Math.max(0, 1 - wipe) * Math.hypot(vw, vh) * .6, x = you.x - cx, y = you.y - cy - 12; g.fillStyle = '#17121f'; g.beginPath(); g.rect(0, 0, vw, vh); g.arc(x, y, r, 0, 7, true); g.fill(); if (leaving && wipe >= 1) { const s = leaving; leaving = null; location.hash = '#/puzzles/' + s.p.id; } }
  }
  // Flags, sign and torches of an arena. What floats above everything is returned and drawn last.
  function gate(t, cx, cy, sec) {
    const s = t.spot, x = t.x - cx, y = t.y - cy, ok = done.has(s.p.id), go = !ok && going(s.p), S = PMA.SCHOOLS[s.d.kind]; g.fillStyle = '#17121f';
    for (const [i, sx] of [-21, 20].entries()) { g.fillStyle = css(C.bark[1]); g.fillRect(x + sx, y - 33, 2, 33); g.fillStyle = css(C.gold[3]); g.fillRect(x + sx, y - 35, 2, 2); const r = ok ? C.green : i ? S.flag2 : S.flag; for (let q = 0; q < 11; q++) { const d = calm ? 0 : Math.round(Math.sin(sec * 5 - q * .6 + s.n) * (q / 9)); g.fillStyle = css(r[d < 0 ? 3 : 2]); g.fillRect(x + sx + (i ? 2 + q : -1 - q), y - 32 + d + (q >> 2), 1, 8 - (q >> 1)); } if (ok) { const f = calm ? 0 : Math.floor(sec * 8 + i) & 1; g.fillStyle = css(C.lava[3]); g.fillRect(x + sx + (i ? -5 : 5), y - 17 - f, 2, 4 + f); g.fillStyle = css(C.lava[4]); g.fillRect(x + sx + (i ? -5 : 5), y - 15, 2, 2); } }
    const txt = String(s.no), ww = txt.length * 4 + 5, py = y - t.gate + 1; g.fillStyle = '#17121f'; g.fillRect(x - (ww >> 1) - 1, py - 1, ww + 2, 11); g.fillStyle = ok ? css(C.green[2]) : go ? css(C.lava[2]) : css(C.wood[1]); g.fillRect(x - (ww >> 1), py, ww, 9); PMA.number(g, txt, x - (ww >> 1) + 3, py + 2, '#fff6d8');
    const bob = calm ? 0 : Math.round(Math.sin(sec * 3) * 2), top = py - 14 + bob; if (s.p === day) return () => { for (const [a, b, l] of [[5, 0, 1], [4, 1, 3], [4, 2, 3], [0, 3, 11], [1, 4, 9], [2, 5, 7], [2, 6, 7], [1, 7, 9], [1, 8, 3], [7, 8, 3]]) { g.fillStyle = '#17121f'; g.fillRect(x - 7 + a, top - 1 + b, l + 2, 3); } for (const [a, b, l] of [[5, 0, 1], [4, 1, 3], [4, 2, 3], [0, 3, 11], [1, 4, 9], [2, 5, 7], [2, 6, 7], [1, 7, 9], [1, 8, 3], [7, 8, 3]]) { g.fillStyle = b < 4 ? '#fff0a0' : '#f7cc56'; g.fillRect(x - 6 + a, top + b, l, 1); } };
    if (s === spot) return () => { g.fillStyle = '#17121f'; g.fillRect(x - 5, top + 1, 9, 5); g.fillRect(x - 3, top + 5, 5, 4); g.fillStyle = '#fff6d8'; g.fillRect(x - 4, top + 2, 7, 2); g.fillRect(x - 3, top + 4, 5, 1); g.fillRect(x - 2, top + 5, 3, 1); g.fillRect(x - 1, top + 6, 1, 1); };
  }
  const AIR = { Everfrost: ['#ffffff', 14, 8], Nethervoid: ['#fb9a2e', -16, 5], Sylvan: ['#a9e58e', 9, 14], Etherweave: ['#8ff3d3', -9, 3], Highland: ['#ec9447', 12, 18] };
  function weather(cx, cy, dt) { const a = AIR[you.kind]; if (a && motes.length < vw * vh / 2600) motes.push({ x: Math.random() * vw + cx, y: Math.random() * vh + cy, t: 0, l: 2 + Math.random() * 3, a, q: Math.random() * 6 }); for (let i = motes.length; i--;) { const m = motes[i]; m.t += dt; if (m.t > m.l) { motes.splice(i, 1); continue; } m.y += m.a[1] * dt; m.x += Math.sin(m.t * 2 + m.q) * m.a[2] * dt; g.globalAlpha = Math.sin(m.t / m.l * 3.14) * .9; g.fillStyle = m.a[0]; const z = m.q > 4 ? 2 : 1; g.fillRect(Math.round(m.x) - cx, Math.round(m.y) - cy, z, z); } g.globalAlpha = 1; }
  function frame(now) {
    if (!cv.isConnected) return off(); const dt = Math.min(.05, (now - (t0 || now)) / 1000); t0 = now;
    if (!leaving) move(dt); if (now - saved > 1500) { saved = now; read(); if (!leaving) keep(); }
    const s = w.spots.find(s => Math.abs(you.x - s.gx * T - 8) < 22 && you.y > s.gy * T - 4 && you.y < s.gy * T + 26) || null; if (s !== spot) showSign(s); showZone(); draw(now, dt); requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame); cv.focus({ preventScroll: true }); if (!chosen) pick();
}

function pmPick(now, go) {
  const w = PM_WORLD, d = pzDialog(`<h2>Choose your character</h2><p class="pzlead">One for every deck, and one for mixed decks. You can change any time.</p><div class="pmpick">${PM_KINDS.map(k => `<button type="button" data-k="${k}" aria-pressed="${k === now}"><canvas width="${PMA.HW}" height="${PMA.HH}"></canvas><b>${esc(PMA.HEROES[k].name)}</b><span>${k === 'Mixed' ? 'Mixed decks' : k}</span></button>`).join('')}</div>`, 'Choose your character'); d.classList.add('pmdlg');
  let n = 0; const paint = () => { d.querySelectorAll('[data-k]').forEach(b => { const c = b.firstChild.getContext('2d'); c.clearRect(0, 0, 99, 99); c.drawImage(w.hero(b.dataset.k), (b.matches(':hover,:focus-visible') ? n & 3 : 0) * PMA.HW, 0, PMA.HW, PMA.HH, 0, 0, PMA.HW, PMA.HH); }); n++; }; paint(); const t = setInterval(() => d.isConnected ? paint() : clearInterval(t), 130);
  let chosen = now; d.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { chosen = b.dataset.k; d.close(); }); d.addEventListener('close', () => go(chosen));
}

// The whole world at a quarter of its size, with a marker for every arena. A click travels there.
function pmWorldMap(w, you, o) {
  const Z = 4, T = PM_T, cw = w.W * T / Z, ch = w.H * T / Z;
  if (!w.small) { const c = w.small = PMA.canvas(cw, ch), g = c.getContext('2d'), px = new Uint32Array(cw * ch); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) px[y * cw + x] = w.color(x * Z + 2, y * Z + 2); g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), cw, ch), 0, 0); g.imageSmoothingQuality = 'high'; for (const t of w.things) g.drawImage(t.c, t.left / Z, t.top / Z, t.c.width / Z, t.c.height / Z); }
  const n = t => t.g.list.filter(p => o.done.has(p.id)).length, pos = (x, y) => `left:${100 * x / (w.W * T)}%;top:${100 * y / (w.H * T)}%`;
  const d = pzDialog(`<h2>World map</h2><p class="pzlead" id="pmWhat">Choose a town or an arena to travel there.</p><div class="pmscroll"><div class="pmworld" style="--r:${cw / ch}"><canvas width="${cw}" height="${ch}"></canvas>${w.towns.map((t, i) => `<button type="button" data-t="${i}" style="${pos((t.x + t.w / 2) * T, (t.y - 1) * T)}"><b>${esc(t.name)}</b><span>${esc(t.g.title)} · ${n(t)}/${t.g.list.length}</span></button>`).join('')}</div></div><p class="pmkey"><i style="background:#fff6d8"></i>to solve <i style="background:#fb9a2e"></i>in progress <i style="background:#2f9a4b"></i>solved <i style="background:#f7cc56" class="day"></i>puzzle of the day <i style="background:#e0402f"></i>you</p><p><a class="pzlearn" href="#/puzzles/tutorial">New to the game? Learn to play</a></p>`, 'World map'); d.classList.add('pmdlg', 'pmbig');
  const c = d.querySelector('canvas'), g = c.getContext('2d'), what = d.querySelector('#pmWhat'); g.drawImage(w.small, 0, 0); const dot = (x, y, r, col) => { g.fillStyle = '#17121f'; g.fillRect(x - r - 1, y - r - 1, 2 * r + 3, 2 * r + 3); g.fillStyle = col; g.fillRect(x - r, y - r, 2 * r + 1, 2 * r + 1); };
  const mid = s => [Math.round((s.gx + .5) * T / Z), Math.round((s.gy - 1.5) * T / Z)]; for (const s of w.spots) dot(...mid(s), s.p === o.day ? 5 : 3, s.p === o.day ? '#f7cc56' : o.done.has(s.p.id) ? '#2f9a4b' : o.going(s.p) ? '#fb9a2e' : '#fff6d8'); dot(Math.round(you.x / Z), Math.round(you.y / Z), 3, '#e0402f');
  const scr = d.querySelector('.pmscroll'); scr.scrollLeft = you.x / (w.W * T) * scr.scrollWidth - scr.clientWidth / 2;
  const at = e => { const r = c.getBoundingClientRect(), f = cw / r.width, x = (e.clientX - r.left) * f, y = (e.clientY - r.top) * f; let best = null, bd = Math.max(12, 16 * f) ** 2; for (const s of w.spots) { const [a, b] = mid(s), q = (a - x) ** 2 + (b - y) ** 2; if (q < bd) { bd = q; best = s; } } return best; };
  c.onpointermove = e => { const s = at(e); c.style.cursor = s ? 'pointer' : 'default'; what.textContent = s ? `${pzName(s.p)}: ${pzGoals(s.p).join(', ')}` : 'Choose a town or an arena to travel there.'; };
  c.onclick = e => { const s = at(e); if (s) { d.close(); o.travel(0, 0, s); } }; d.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { const t = w.towns[+b.dataset.t]; d.close(); o.travel((t.plaza.x + .5) * T, (t.plaza.y + .5) * T); });
}
