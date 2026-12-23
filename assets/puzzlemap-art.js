/* The pixel art of the puzzle map (puzzlemap.js): everything is drawn by code, once, into small canvases.
   Buildings are height fields seen from the front and above: a plan of w x d pixels with a height per pixel, so walls, seats and roofs hide each other correctly. */
'use strict';
const PMA = (() => {
  const hex = h => { const n = parseInt(h.slice(1), 16); return (0xff << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0; }; // #rrggbb as a little-endian canvas pixel
  const R = s => s.split(' ').map(hex); // a ramp, dark to light
  const css = c => `rgb(${c & 255},${c >> 8 & 255},${c >> 16 & 255})`;
  const mixc = (a, b, t) => { const f = s => Math.round((a >> s & 255) * (1 - t) + (b >> s & 255) * t); return (0xff << 24 | f(16) << 16 | f(8) << 8 | f(0)) >>> 0; };
  const hash = (x, y = 0, s = 0) => { let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041); n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
  const smooth = t => t * t * (3 - 2 * t);
  const noise = (x, y, s = 0) => { const a = Math.floor(x), b = Math.floor(y), u = smooth(x - a), v = smooth(y - b); return (hash(a, b, s) * (1 - u) + hash(a + 1, b, s) * u) * (1 - v) + (hash(a, b + 1, s) * (1 - u) + hash(a + 1, b + 1, s) * u) * v; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  /* ---------- colors ---------- */
  const C = {
    marble: R('#6f6257 #a8937a #d3bf9d #ecdfc2 #fff8e6'), gold: R('#6b4312 #a86d1c #dd9f2c #f7cc56 #fff0a0'), royal: R('#1d2a5e #2c4391 #4066c4 #6b92e6 #a6c2f7'), crimson: R('#571526 #8d2030 #c23a3c #e66a55 #f8a585'),
    wood: R('#3b2418 #5f3b22 #8a5a31 #b07d45 #d2a566'), rock: R('#39363d #5b5760 #827d83 #a9a4a3 #cdc9c1'), thatch: R('#5e431d #8b6428 #b98b38 #d9b155 #f0d482'), rust: R('#4f2414 #81391b #b35827 #d9823c #f0ac62'),
    leaf: R('#143a2c #1f5a35 #33803c #5aa744 #94cc57'), moss: R('#22331f #37512a #567638 #7b9a48 #a7bf68'), pine: R('#10312f #1a4c40 #2a6b4b #43895a #6cab70'), bark: R('#2b1b19 #4a3024 #6d4932 #8e6844 #b08c5e'),
    ice: R('#2f5486 #4c80b4 #7bb1d9 #b2dcef #ecfbff'), snow: R('#6f8bb5 #9db6d6 #c6d9ec #e6f0f9 #ffffff'), void: R('#150f1f #271b36 #3d2b50 #5a4270 #80649a'), lava: R('#6d1420 #b22a1c #ea5a1f #fb9a2e #ffe27a'), bone: R('#51424a #85736c #b5a591 #dbcfb2 #f5edd6'),
    arcane: R('#23314f #38537a #5480a0 #83b1bd #bfe0d8'), sand: R('#7a5a45 #a98462 #cfae82 #e8cfa2 #f8e8c4'), glow: R('#10635f #1c9a8b #3fd3b4 #8ff3d3 #e2fff3'), violet: R('#3b1d5e #63339a #935ccb #c08ee8 #e8c9fb'), tan: R('#6b4a34 #96704c #bf9869 #dcbd8b #f1dcb3'),
    red: R('#5b1420 #96242c #cf3f3b #ec7257 #f9ab86'), green: R('#123f2b #1d6b3b #2f9a4b #63c465 #a9e58e'), skin: R('#7a4632 #b06a48 #dc9b6c #f3c295 #ffe2bf'),
  };
  // One entry per kind of deck: ground colors, arena materials and banners.
  const SCHOOLS = {
    Imperial: { wall: C.marble, trim: C.gold, seat: C.marble, floor: C.sand, flag: C.royal, flag2: C.crimson, roof: C.royal, ground: R('#8d8069 #b3a588 #c6b99b #d3c8ac #e2d9c0'), path: R('#8a6b4d #b08d64 #c9a77a #dcbe92 #ecd4ac') },
    Highland: { wall: C.wood, trim: C.rock, seat: C.thatch, floor: C.tan, flag: C.rust, flag2: C.thatch, roof: C.thatch, ground: R('#5a5a2e #7c7a3a #938f45 #a7a253 #bdb768'), path: R('#59412c #7b5c3b #97744a #b08c5d #c8a878') },
    Sylvan: { wall: C.leaf, trim: C.bark, seat: C.moss, floor: C.moss, flag: C.leaf, flag2: C.thatch, roof: C.leaf, ground: R('#1c4a30 #2b6338 #37773f #478949 #64a053'), path: R('#4b3a24 #6c5430 #87703f #a38c54 #bda86f') },
    Everfrost: { wall: C.ice, trim: C.snow, seat: C.snow, floor: C.ice, flag: C.ice, flag2: C.royal, roof: C.ice, ground: R('#93aed0 #b9cde4 #d6e3f1 #e8f1f9 #ffffff'), path: R('#6484ab #86a5c8 #a3bfda #bcd3e6 #d6e6f2') },
    Nethervoid: { wall: C.void, trim: C.lava, seat: C.void, floor: C.lava, flag: C.lava, flag2: C.violet, roof: C.crimson, ground: R('#221829 #35263f #44324f #533f5f #685173'), path: R('#5a3a40 #7a5350 #946a5f #ab8272 #c29c88') },
    Etherweave: { wall: C.arcane, trim: C.glow, seat: C.arcane, floor: C.violet, flag: C.glow, flag2: C.violet, roof: C.violet, ground: R('#3f5674 #56728c #65849a #7495a6 #93b3bb'), path: R('#7d6a78 #a48f97 #bda9a8 #d2c0b7 #e6d8ca') },
    Mixed: { wall: C.tan, trim: C.wood, seat: C.sand, floor: C.sand, flag: C.red, flag2: C.thatch, roof: C.red, ground: R('#8f6a3f #b98e55 #cda268 #dbb57b #ecce98'), path: R('#6d4f37 #927051 #ad8a66 #c5a480 #dcc09c') },
  };
  const MIX = ['Imperial', 'Sylvan', 'Highland', 'Everfrost', 'Nethervoid', 'Etherweave'];

  /* ---------- height fields ---------- */
  // mat: { ramp, top (tone of the top, 0-4, or a function), side(u, z, zTop, n) -> color, roof: small drops look like the top }
  class Field {
    constructor(w, d, up) { this.w = w; this.d = d; this.up = up; const n = w * d; this.h = new Float32Array(n); this.n = new Float32Array(n); this.u = new Float32Array(n); this.t = new Uint32Array(n); this.m = new Array(n); }
    put(x, y, h, mat, n = 0, u = x, top) { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= this.w || y >= this.d) return; const i = y * this.w + x; if (h < this.h[i]) return; this.h[i] = h; this.m[i] = mat; this.n[i] = n; this.u[i] = u; this.t[i] = top ?? mat.ramp[clamp(Math.round((mat.top ?? 3.4) - n * .9), 0, 4)]; }
    box(x, y, w, d, h, mat, top) { for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, typeof h === 'function' ? h(i, j) : h, mat, 0, i, typeof top === 'function' ? top(i, j) : top); }
    drum(cx, cy, rx, ry, h, mat, cone = 0, top) { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) { const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry, r = Math.hypot(dx, dy); if (r <= 1) this.put(x, y, h + cone * (1 - r), mat, dx, Math.asin(clamp(dx, -1, 1)) * rx, typeof top === 'function' ? top(dx, dy) : top); } }
    draw(line = true) {
      const { w, d, up } = this, H = d + up, px = new Uint32Array(w * H);
      for (let x = 0; x < w; x++) for (let y = 0; y < d; y++) {
        const i = y * w + x, h = Math.round(this.h[i]); if (h <= 0) continue; const m = this.m[i], sy = y + up - h, next = y + 1 < d ? Math.round(this.h[i + w]) : 0;
        if (sy >= 0) px[sy * w + x] = this.t[i];
        for (let z = h - 1; z >= Math.max(0, next); z--) { const q = y + up - z; if (q < 0) continue; px[q * w + x] = m.roof && h - next < 7 ? this.t[i] : m.side ? m.side(this.u[i], z, h, this.n[i]) : m.ramp[clamp(Math.round(1.6 - this.n[i] * 1.3), 0, 4)]; }
      }
      return finish(px, w, H, line);
    }
  }
  function finish(px, w, h, line = true) { // a dark outline in the colors of the thing itself
    if (line) { const o = px.slice(), at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : o[y * w + x]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!o[y * w + x]) { const c = at(x, y + 1) || at(x, y - 1) || at(x + 1, y) || at(x - 1, y); if (c) px[y * w + x] = mixc(c, 0xff2b161c, .74); } }
    const c = canvas(w, h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0); return c;
  }
  const tone = (ramp, t) => ramp[clamp(Math.round(t), 0, 4)];
  const block = (ramp, bw = 6, bh = 4, base = 2) => (u, z, top, n) => { const row = Math.floor(z / bh), q = Math.floor(u) + (row % 2 ? bw >> 1 : 0) + 200; return tone(ramp, base - n * 1.3 - (z % bh === 0 || q % bw === 0 ? .8 : 0) + (hash(Math.floor(q / bw), row, 7) - .5) * .7 + (z >= top - 1 ? 1.5 : 0)); };
  const plank = (ramp, w = 4, base = 2) => (u, z, top, n) => { const q = Math.floor(u) + 200; return tone(ramp, base - n * 1.3 + (q % w === 0 ? -1.2 : q % w === 1 ? .7 : 0) + (z % 9 === 4 ? -.6 : 0) + (z >= top - 1 ? 1.2 : 0)); };
  // Arches in rows of `s` pixels high
  const arches = (ramp, trim, { per = 10, half = 3, s = 14, dark = 0xff2a1f28, lit = 0 } = {}) => { const wall = block(ramp, 6, 4, 2.4); return (u, z, top, n) => {
    const f = Math.floor(z / s), zz = z - f * s, q = ((Math.floor(u) % per) + per) % per - per / 2, r = s - 6 - half;
    if (zz >= s - 2 && top - z > 0) return tone(trim, (zz === s - 1 ? 3.6 : 1.7) - n); if (top - f * s >= s - 2 && zz >= 1 && Math.abs(q + .5) <= half && (zz <= r || (q + .5) ** 2 + (zz - r) ** 2 <= half * half + 1)) return q + .5 > half - 1 ? tone(ramp, 1 - n) : lit && zz < 5 ? lit : dark;
    return wall(u, z, top, n); }; };

  /* ---------- foliage, rocks, crystals ---------- */
  function blobs(w, h, list, ramp, { seed = 1, rough = .9, cap = null, line = true, base = 2.1 } = {}) { // clusters of leaves: spheres lit from the upper left
    const px = new Uint32Array(w * h);
    for (const [cx, cy, r, sq = 1] of list) for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue; const dx = (x + .5 - cx) / r, dy = (y + .5 - cy) / (r * sq), q = dx * dx + dy * dy + (hash(x >> 1, y >> 1, seed) - .5) * .22; if (q > 1) continue;
      const l = base - dx * 1.2 - dy * 1.9 + (hash(x >> 1, y, seed + 3) - .5) * rough; px[y * w + x] = cap && dy < -.05 + hash(x >> 1, 0, seed) * .4 ? tone(cap, l + .7) : tone(ramp, l);
    }
    return { px, w, h, done: () => finish(px, w, h, line) };
  }
  const trunk = (o, cx, y0, y1, r, ramp = C.bark) => { for (let y = y0; y < y1; y++) { const e = y > y1 - 3 ? 1 : 0; for (let x = cx - r - e; x < cx + r + e; x++) { const i = y * o.w + x; if (!o.px[i]) o.px[i] = tone(ramp, 2.4 - (x - cx) / r * 1.3 - (y - y0 < 3 ? 1.2 : 0)); } } return o; };
  const rect = (o, x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (i >= 0 && j >= 0 && i < o.w && j < o.h) o.px[j * o.w + i] = c; };
  function spire(o, cx, base, w, h, ramp, lean = 0) { h = Math.round(h); for (let y = 0; y < h; y++) { const t = y / h, half = w / 2 * Math.min(1, t * 1.6) * (t > .85 ? 1 - (t - .85) * 1.2 : 1), mx = cx + lean * (1 - t); for (let x = Math.round(mx - half); x < Math.round(mx + half); x++) { const q = (x + .5 - mx) / Math.max(1, half), yy = base - h + y; if (yy >= 0 && x >= 0 && x < o.w) o.px[yy * o.w + x] = tone(ramp, q < -.35 ? 3.4 : q < .25 ? 4 - t * 1.2 : 1.4 - t * .6); } } }
  const empty = (w, h) => ({ px: new Uint32Array(w * h), w, h });
  const tree = (ramp, seed, big) => { const w = big ? 40 : 30, h = big ? 48 : 36, s = big ? 1.32 : 1, j = i => (hash(seed, i) - .5) * 3, o = blobs(w, h, [[w / 2 + 1, 19 * s, 10 * s], [w / 2 - 6 * s + j(1), 16 * s, 7 * s], [w / 2 + 6 * s, 15 * s + j(2), 7 * s], [w / 2 + j(3), 10 * s, 8 * s], [w / 2 - 3 * s, 20 * s, 6 * s]], ramp, { seed }); trunk(o, w / 2, Math.round(24 * s), h - 1, big ? 4 : 3); return finish(o.px, w, h); };
  const conifer = (ramp, seed, cap) => { const w = 26, h = 40, o = empty(w, h); for (let k = 2; k >= 0; k--) { const y0 = 1 + k * 9, hh = 15, hw = 6 + k * 2.6; for (let y = 0; y < hh; y++) { const half = hw * y / hh + 1 + (y % 3 === 2 ? 1 : 0); for (let x = Math.round(13 - half); x < Math.round(13 + half); x++) { const q = (x + .5 - 13) / half, sn = cap && y < 6 + hash(x >> 1, k, seed) * 5 && q < .7; rect(o, x, y0 + y, 1, 1, tone(sn ? cap : ramp, 2.4 - q * 1.5 - (y > hh - 3 ? 1 : 0) + (hash(x, y0 + y, seed) - .5))); } } } trunk(o, 13, 34, 39, 2); return finish(o.px, w, h); };
  const boulder = (ramp, seed, w = 20, h = 15, cap) => { const px = new Uint32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = (x + .5 - w / 2) / (w / 2 - 1), dy = (y + .5 - h * .55) / (h * .45), a = Math.atan2(dy, dx), r = Math.hypot(dx, dy) + (noise(a * 1.6 + 9, seed, 5) - .5) * .35; if (r < 1 || (dy > 0 && Math.abs(dx) < .82 && dy < .9)) { const f = noise(x / 5, y / 4, seed) * 1.6; px[y * w + x] = cap && dy < -.2 + f * .2 ? tone(cap, 3.6 - dx) : tone(ramp, 2.2 - dx * .9 - dy * 1.5 + Math.round(f) - .8); } } return finish(px, w, h); };
  const crystals = (ramp, seed) => { const o = empty(26, 32); spire(o, 8, 28, 9, 16 + hash(seed) * 5, ramp, -4); spire(o, 19, 29, 8, 13 + hash(seed, 2) * 5, ramp, 4); spire(o, 13, 31, 10, 26, ramp); return finish(o.px, 26, 32); };

  function props() {
    const P = {}, f = (w, d, up, go) => { const F = new Field(w, d, up); go(F); return F.draw(); }, S = SCHOOLS;
    P.oak = [1, 2, 3].map(i => tree(C.leaf, i)); P.elder = [1, 2].map(i => tree(C.leaf, i + 9, true)); P.autumn = [1, 2].map(i => tree(C.rust, i + 5)); P.grove = [tree(C.pine, 21, true), tree(C.moss, 22, true)];
    P.pine = [1, 2].map(i => conifer(C.pine, i)); P.snowpine = [1, 2].map(i => conifer(C.pine, i, C.snow));
    P.bush = [1, 2].map(i => blobs(18, 14, [[6, 8, 5], [12, 8, 5], [9, 6, 5]], C.leaf, { seed: i }).done()); P.rock = [boulder(C.rock, 1), boulder(C.rock, 4, 16, 12)]; P.snowrock = [boulder(C.rock, 2, 20, 15, C.snow)]; P.standing = [boulder(C.rock, 3, 13, 26), boulder(C.rock, 8, 11, 21)];
    P.icespire = [1, 2].map(i => crystals(C.ice, i)); P.crystal = [crystals(C.violet, 3), crystals(C.glow, 4)]; P.obsidian = [crystals(C.void, 5), crystals(C.void, 7)];
    { const o = empty(28, 34), b = (x, y, dx, dy, n, r) => { for (let i = 0; i < n; i++) rect(o, Math.round(x + dx * i), Math.round(y + dy * i), Math.max(1, Math.round(r * (1 - i / n)) + 1), 2, tone(C.void, 2.6 + (i % 5 === 0 ? 1 : 0))); }; b(12, 33, 0, -1, 24, 4); b(13, 20, -.9, -.8, 11, 2); b(15, 17, .9, -1, 11, 2); b(13, 26, .9, -.55, 10, 1); b(7, 14, -.2, -1, 6, 1); b(21, 11, .8, -.3, 6, 1); P.dead = [finish(o.px, 28, 34)]; }
    P.mushroom = [C.red, C.violet].map(r => { const o = empty(18, 20); rect(o, 7, 10, 5, 9, C.bone[3]); rect(o, 7, 10, 1, 9, C.bone[4]); rect(o, 11, 10, 1, 9, C.bone[1]); for (let y = 0; y < 11; y++) for (let x = 0; x < 18; x++) { const dx = (x + .5 - 9) / 8, dy = (y + 1 - 11) / 10; if (dx * dx + dy * dy < 1) o.px[(y + 1) * 18 + x] = tone(r, 2 - dx * 1.2 - dy - 1 + (dy + 1)); } for (const [x, y] of [[5, 5], [10, 3], [13, 8], [8, 9], [3, 9]]) rect(o, x, y, 2, 2, C.bone[4]); return finish(o.px, 18, 20); });
    P.stump = [f(14, 10, 8, F => F.drum(7, 5, 6, 4.5, 7, { ramp: C.bark, side: plank(C.bark, 3) }, 0, (x, y) => tone(C.thatch, 2.4 + (Math.floor(Math.hypot(x, y) * 4) % 2))))];
    P.column = [f(14, 12, 34, F => { F.box(1, 2, 12, 9, 4, { ramp: C.marble, side: block(C.marble) }); F.drum(7, 6, 4, 3.4, 28, { ramp: C.marble, side: (u, z, t, n) => tone(C.marble, 2.8 - n * 1.6 - (Math.floor(u + 20) % 3 === 0 ? .9 : 0)) }); F.box(2, 3, 10, 7, (i, j) => 0, { ramp: C.marble }); F.drum(7, 6, 5.6, 4.6, 31, { ramp: C.marble, side: (u, z, t, n) => z > 27 ? tone(C.gold, 2.6 - n) : tone(C.marble, 2.6 - n * 1.5 - (Math.floor(u + 20) % 3 === 0 ? .9 : 0)) }); }), f(14, 12, 18, F => { F.box(1, 2, 12, 9, 4, { ramp: C.marble, side: block(C.marble) }); F.drum(7, 6, 4, 3.4, 14, { ramp: C.marble, side: (u, z, t, n) => tone(C.marble, 2.6 - n * 1.5 - (Math.floor(u + 20) % 3 === 0 ? .9 : 0)) }, 3); })];
    P.cypress = [f(16, 12, 32, F => { F.box(3, 3, 10, 8, 6, { ramp: C.marble, side: block(C.marble, 5, 3) }); F.drum(8, 7, 5, 4, 10, { ramp: C.leaf, roof: 1, side: (u, z, t, n) => tone(C.leaf, 2 - n * 1.4 + (hash(u, z) - .5) * 1.4) }, 20); })];
    P.tent = [C.rust, C.thatch, C.crimson].map((r, k) => f(34, 22, 24, F => { for (let y = 0; y < 20; y++) for (let x = 0; x < 32; x++) { const h = 21 * (1 - Math.abs(x + .5 - 16) / 16) * (y < 14 ? 1 : 1); if (h > 1) F.put(x + 1, y + 1, h, { ramp: r, roof: 0, side: (u, z, t) => Math.abs(x + .5 - 16) < 5 - z * .28 ? C.bark[0] : tone(r, x < 16 ? 2.6 : 1.7) }, 0, x, tone(r, (x < 16 ? 3.3 : 1.5) + (((x + y) >> 2) % 5 === 0 ? -.8 : 0))); } }));
    P.totem = [f(14, 10, 40, F => F.drum(7, 5, 5, 4, 36, { ramp: C.wood, side: (u, z, t, n) => { const q = z % 12, e = Math.abs(u); return z > 32 ? tone(C.rust, 2.8 - n) : q === 0 ? C.wood[0] : q === 7 && e > 1 && e < 3.4 ? C.lava[4] : q > 1 && q < 4 && e < 3 ? C.crimson[1] : tone([C.wood, C.rust, C.thatch][Math.floor(z / 12) % 3], 2.3 - n * 1.4); } }))];
    P.fire = [f(18, 12, 6, F => { F.drum(9, 6, 8, 5.4, 4, { ramp: C.rock, side: block(C.rock, 4, 4) }); F.h.fill(0); for (let a = 0; a < 9; a++) F.drum(9 + Math.cos(a * .7) * 6.5, 6 + Math.sin(a * .7) * 4, 2, 1.7, 3, { ramp: C.rock }); F.box(5, 5, 8, 2, 2, { ramp: C.bark }); })];
    P.obelisk = [f(16, 12, 42, F => { F.box(1, 2, 14, 9, 4, { ramp: C.arcane, side: block(C.arcane, 5, 4) }); for (let k = 0; k < 4; k++) F.box(4 + (k > 1), 4, 8 - 2 * (k > 1), 5, [12, 20, 28, 34][k], { ramp: C.arcane, side: (u, z, t) => u > 1 && u < 5 && z % 8 > 2 && z % 8 < 6 && hash(u, z >> 3, 4) > .35 ? C.glow[3] : tone(C.arcane, u < 2 ? 3.4 : 2.2) }); F.drum(8, 6, 3, 2.4, 35, { ramp: C.glow }, 6); })];
    P.statue = [f(20, 16, 36, F => { F.box(1, 3, 18, 12, 9, { ramp: C.marble, side: block(C.marble, 6, 4) }); F.box(3, 5, 14, 8, 11, { ramp: C.marble }); F.drum(10, 9, 4.4, 3, 24, { ramp: C.marble, side: (u, z, t, n) => tone(C.marble, 2.6 - n * 1.6 - (z === 17 ? 1.4 : 0)) }); F.drum(10, 9, 2.8, 2.4, 32, { ramp: C.marble }, 2); F.box(16, 8, 1, 2, 33, { ramp: C.gold }); })];
    P.stall = [C.red, C.royal, C.green, C.violet].map((r, k) => f(34, 22, 26, F => { F.box(2, 4, 30, 15, 9, { ramp: C.wood, side: plank(C.wood, 5) }, (x, y) => hash(x >> 1, y >> 1, k) > .35 ? [C.red, C.thatch, C.green, C.rust][Math.floor(hash(x >> 2, y >> 2, k) * 4)][3] : C.wood[1]); F.box(1, 2, 32, 10, (x, y) => 25 - y * .7, { ramp: r, roof: 1, side: (u, z, t) => z > t - 5 && (z > t - 4 || Math.floor(u / 4) % 2) ? tone(Math.floor(u / 4) % 2 ? C.bone : r, 2.6) : u < 3 || u > 28 ? C.wood[2] : 0 }, (x, y) => tone(Math.floor(x / 4) % 2 ? C.bone : r, 3.6 - y * .1)); }));
    P.barrel = [f(24, 14, 14, F => { for (const [x, y] of [[7, 5], [17, 6], [12, 9]]) F.drum(x, y, 5, 4, 11, { ramp: C.wood, side: (u, z, t, n) => z === 3 || z === 8 ? tone(C.rock, 2.5 - n) : plank(C.wood, 3)(u, z, t, n) }, 0, C.wood[3]); })];
    P.pool = [f(30, 18, 5, F => { F.drum(15, 9, 14, 8, 3, { ramp: C.void, side: block(C.void, 5, 3) }); F.h.fill(0); F.drum(15, 9, 14, 8, 2, { ramp: C.void, side: block(C.void, 5, 3) }, 0, (x, y) => { const r = Math.hypot(x, y) + (noise(x * 4, y * 4, 3) - .5) * .4; return r > .8 ? C.void[3] : tone(C.lava, 4.6 - r * 3 + (hash(x * 9, y * 9) > .8 ? .8 : 0)); }); })];
    P.lamp = [f(10, 8, 28, F => { F.box(3, 3, 4, 3, 3, { ramp: C.rock }); F.box(4, 7, 2, 1, 14, { ramp: C.rock }); F.box(2, 2, 6, 5, 21, { ramp: C.gold, side: (u, z) => z > 14 && z < 20 ? C.lava[4] : z < 14 ? 0 : C.gold[1] }); F.drum(5, 4.5, 4, 3, 21, { ramp: C.rock, side: (u, z) => z < 21 ? (z > 13 && Math.abs(u) < 2.5 ? C.lava[4] : 0) : C.rock[1] }, 4); })];
    P.house = [['royal', 'marble'], ['rust', 'tan'], ['thatch', 'wood'], ['pine', 'bone'], ['violet', 'rock'], ['crimson', 'bone']].map(([r, w], k) => f(56, 38, 44, F => {
      const W = 48, D = 30, wh = 17, ro = C[r], wa = C[w], win = (u, z) => z > 6 && z < 13 && ((u > 7 && u < 14) || (u > 33 && u < 40)), door = (u, z) => z < 12 - (Math.abs(u - 23.5) > 3 ? 1 : 0) && Math.abs(u - 23.5) < 5;
      const side = (u, z) => door(u, z) ? u > 26 && z === 5 ? C.gold[4] : tone(C.wood, 1 + (Math.floor(u) % 3 === 0 ? -.8 : .3)) : win(u, z) ? z === 9 || u === 10 || u === 36 ? C.wood[1] : z > 9 ? C.lava[4] : C.thatch[3] : u < 2 || u > W - 7 || z > wh - 2 || z < 2 ? tone(C.wood, 1.6) : k % 2 ? tone(wa, 3 + (hash(u >> 1, z >> 1, k) - .5) * .7) : block(wa, 6, 4, 2.8)(u, z, 99, 0);
      F.box(6, 5, W - 4, D - 2, wh, { ramp: wa, side }); const top = (x, y) => tone(ro, (y < D / 2 ? 1.3 : 3.1) + (y % 4 === 0 ? -1 : (x + (y >> 2) * 3) % 6 === 0 ? -.6 : 0) + (x < 2 || x > W + 1 ? .8 : 0) - (Math.abs(y - D / 2 + 1) < 1 ? -1 : 0));
      F.box(2, 2, W + 4, D, (x, y) => wh + 1 + Math.min(y, D - 1 - y) * .95, { ramp: ro, roof: 1, side: (u, z, t) => z > wh - 1 ? tone(ro, .6) : side(Math.floor(u) - 4, z) }, top); F.box(39, 8, 7, 6, 38, { ramp: C.rock, side: block(C.rock, 4, 3) }, C.rock[0]); }));
    P.fountain = [f(66, 48, 34, F => { const m = { ramp: C.rock, side: block(C.rock, 7, 4) }; F.drum(33, 24, 31, 22, 7, m); for (let y = 0; y < 48; y++) for (let x = 0; x < 66; x++) { const r = Math.hypot((x + .5 - 33) / 31, (y + .5 - 24) / 22); if (r < .86) { const i = y * 66 + x; F.h[i] = 4; F.t[i] = tone(C.ice, 2 + (noise(x / 5, y / 2, 2) > .62 ? 1.6 : 0) - (y < 12 ? 1 : 0)); } } F.drum(33, 24, 5, 4, 20, m); F.drum(33, 24, 11, 8, 18, { ramp: C.rock, side: (u, z, t, n) => z > 13 ? tone(C.rock, 2.4 - n * 1.3) : Math.abs(u) < 4 ? tone(C.rock, 1.6 - n * 2) : 0 }, 0, (x, y) => Math.hypot(x, y) > .78 ? C.rock[4] : C.ice[3]); F.drum(33, 24, 3, 2.4, 30, { ramp: C.gold }, 3); })];
    P.gate = [f(74, 14, 46, F => { const m = { ramp: C.rock, side: block(C.rock, 6, 4) }; for (const x of [1, 59]) { F.box(x, 1, 14, 12, 36, m); F.box(x - 1, 0, 16, 14, (i, j) => i >> 2 & 1 || j > 3 && j < 10 ? 0 : 41, m); F.box(x, 0, 14, 13, 38, m); } F.box(14, 4, 46, 6, 35, { ramp: C.wood, side: (u, z, t) => z > 24 ? z === 25 || z === 34 ? C.wood[0] : tone(C.wood, 2.6 + (z % 3 === 0 ? -.8 : 0)) : 0 }); })];
    return P;
  }

  /* ---------- arenas ---------- */
  const SIZE = [{ w: 5, h: 4, rx: 38, ry: 28 }, { w: 7, h: 5, rx: 50, ry: 36 }, { w: 7, h: 5, rx: 55, ry: 39 }]; // tiles taken and half axes in pixels, by grandeur
  const crowd = [C.red[2], C.royal[3], C.gold[3], C.bone[4], C.green[2], C.violet[3], C.skin[3], C.rust[3]];
  function arena(school, tier, v) {
    const S = SCHOOLS[school], z = SIZE[tier], pad = 6, w = z.rx * 2 + pad * 2, d = z.ry * 2 + 14, up = [44, 54, 72][tier], F = new Field(w, d, up), cx = w / 2, cy = z.ry + 4;
    const sq = { Etherweave: 5, Imperial: 2.1, Highland: v === 1 ? 3 : 2 }[school] || (v === 2 ? 2.5 : 2), hb = [20, 30, 42][tier], hf = [11, 15, 16][tier], cut = [.1, .22, .3][tier] - v * .16, inner = .84, fr = .5, steps = tier + 3;
    const own = { // the outer wall of each school
      Imperial: { ramp: C.marble, side: arches(C.marble, C.gold, { per: 10, half: 3 }) },
      Highland: v === 2 ? { ramp: C.rock, side: block(C.rock, 8, 6) } : { ramp: C.wood, side: plank(C.wood, 5) },
      Sylvan: { ramp: C.leaf, top: 3, side: (u, zz, t, n) => { const l = noise(u / 3 + 50, zz / 3, v); return zz < 5 && Math.floor(u + 200) % 11 < 3 ? tone(C.bark, 2 - n) : l > .78 ? [C.lava[4], C.crimson[4], C.violet[4]][v] : tone(C.leaf, 1.8 - n * 1.3 + (l - .5) * 3 + (zz > t - 3 ? .8 : 0)); } },
      Everfrost: { ramp: C.ice, top: 4, side: (u, zz, t, n) => { const q = Math.floor(u + 200) % 9; return zz > t - 3 - hash(u >> 1, v) * 5 ? tone(C.snow, 3.6 - n) : tone(C.ice, 2.1 - n * 1.3 + (q === 0 ? -1 : q === 2 ? 1.4 : 0) + (noise(u / 5, zz / 4, 1) - .5)); } },
      Nethervoid: { ramp: C.void, side: (u, zz, t, n) => { const c = Math.abs(noise(u / 6 + 30, zz / 6, v + 4) - .5); return c < .045 && zz < t - 3 ? tone(C.lava, 3.4 - zz / t * 2) : block(C.void, 7, 5, 1.8)(u, zz, t, n); } },
      Etherweave: { ramp: C.arcane, side: (u, zz, t, n) => { const q = Math.floor(u + 200) % 12, f = zz % 14; return f > 4 && f < 10 && q > 3 && q < 8 && hash(q, f >> 1, Math.floor((u + 200) / 12)) > .4 ? C.glow[3] : f === 0 ? C.arcane[0] : f === 1 ? C.arcane[4] : tone(C.arcane, 2 - n * 1.1 + (q === 0 ? -.8 : 0)); } },
    };
    const part = a => MIX[Math.floor((a + Math.PI) / (2 * Math.PI) * 6 + v * .5) % 6], shapeAt = (x, y) => { const dx = (x + .5 - cx) / z.rx, dy = (y + .5 - cy) / z.ry; return [dx, dy, (Math.abs(dx) ** sq + Math.abs(dy) ** sq) ** (1 / sq)]; };
    const floorAt = (x, y, dx, dy) => { // the arena floor: the squares of the board, a few of them red and green
      const gx = Math.floor((dx / fr + 1) * 4.5), gy = Math.floor((dy / fr + 1) * 4.5), k = hash(gx, gy, 3); if (school === 'Nethervoid') return tone(C.lava, 1 + noise(x / 4, y / 3, v) * 3.4); if (school === 'Everfrost') return tone(C.ice, 2.8 + (gx + gy & 1) * .8 + (noise(x / 6, y / 2, 3) > .7 ? 1 : 0));
      return k > .9 ? C.red[3] : k < .1 ? C.green[3] : tone(S.floor, 3 + (gx + gy & 1) * .9 - (dy < -fr * .7 ? 1 : 0)); };
    for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) {
      const [dx, dy, r] = shapeAt(x, y); if (r > 1) continue; const a = Math.atan2(dy, dx), u = sq > 3 ? dx * z.rx : Math.asin(clamp(dx / Math.max(r, .01), -1, 1)) * z.rx, kind = school === 'Mixed' ? part(a) : school, m = own[kind], ks = SCHOOLS[kind];
      const back = dy < cut, H = back ? hb : hf, nn = dy > 0 ? dx : -dx * .6;
      if (r > inner) {
        let h = H; const k = Math.floor(u + 300);
        if (kind === 'Imperial') h += r > .93 && k % 6 < 3 && tier > 0 ? 3 : 0; else if (kind === 'Highland') h += v === 2 ? hash(k >> 3, back ? 1 : 0, v) * 9 - 3 : k % 5 === 0 ? -1 : k % 5 === 2 ? 3 : 1; else if (kind === 'Sylvan') h += noise(u / 5 + 40, r * 6, v) * 9 - 3;
        else if (kind === 'Everfrost') h += Math.max(0, 4 - Math.abs(k % 18 - 9)) * (back ? 2.6 : 1.5); else if (kind === 'Nethervoid') h += Math.max(0, 3.5 - Math.abs(k % 13 - 6)) * (back ? 3.4 : 1.8); else h += r > .92 ? 0 : -2;
        F.put(x, y, h, m, nn, u, kind === 'Sylvan' ? tone(C.leaf, 2.4 + (noise(x / 2.5, y / 2.5, v) - .4) * 4) : undefined);
      } else if (r > fr) {
        const q = (r - fr) / (inner - fr) * steps, k = Math.floor(q), h = 3 + k * (H - 7) / steps, e = q - k, c = hash(x >> 1, y >> 1, v + 11), full = c < (.26 + tier * .07) && e > .3 && hash(x, y) > .25;
        F.put(x, y, h, { ramp: ks.seat, side: (uu, zz, t, n) => tone(ks.seat, 1.3 - n * .7) }, -nn, u, full ? crowd[Math.floor(c * 97) % 8] : tone(ks.seat, (dy < 0 ? 3.1 : 2.2) - dx * .7 + (e > .75 ? .8 : 0) - (Math.abs(dx) < .07 && dy < 0 ? 1 : 0)));
      } else F.put(x, y, 2, { ramp: S.floor }, 0, u, r > fr - .05 ? S.trim[1] : floorAt(x, y, dx, dy));
    }
    // towers on the wall
    const at = (deg, k = .93) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), q = (Math.abs(c) ** sq + Math.abs(s) ** sq) ** (-1 / sq); return [cx + c * q * z.rx * k, cy + s * q * z.ry * k]; }, ring = tier === 2 ? [180, 225, 270, 315, 0, 140, 40] : tier === 1 ? [205, 335, 145, 35] : v === 1 ? [215, 325] : v === 2 ? [180, 0] : [];
    ring.forEach((deg, i) => {
      const [x, y] = at(deg), kind = school === 'Mixed' ? MIX[(i + v) % 6] : school, k = SCHOOLS[kind], hi = (deg > 170 || !deg ? hb : hf) + 5 + tier * 3, r = 5 + tier, wall = { ramp: k.wall, side: kind === 'Imperial' ? arches(C.marble, C.gold, { per: 40, half: 2, s: 14 }) : own[kind].side };
      if (kind === 'Imperial') { F.drum(x, y, r, r * .75, hi, wall); F.drum(x, y, r + 1, r * .75 + 1, hi + 1, { ramp: v === 1 ? C.crimson : C.royal, roof: 1, side: wall.side }, 12); }
      else if (kind === 'Highland') { F.drum(x, y, r, r * .75, hi, v === 2 ? wall : { ramp: C.wood, side: plank(C.wood, 3) }); if (v !== 2) F.drum(x, y, r + 2, r + 1, hi + 1, { ramp: C.thatch, roof: 1, side: plank(C.wood, 3) }, 11); }
      else if (kind === 'Sylvan') { F.drum(x, y, 3, 2.4, hi, { ramp: C.bark, side: plank(C.bark, 3) }); for (let j = -9; j <= 9; j++) for (let q = -11; q <= 11; q++) { const e = (q / 11) ** 2 + (j / 9) ** 2; if (e < 1) F.put(x + q, y + j, hi + 4 + Math.sqrt(1 - e) * 9, { ramp: C.leaf, roof: 1, side: (u, zz, t, n) => zz > hi + 2 ? tone(C.leaf, 1 - q / 14) : Math.abs(q) < 3 ? tone(C.bark, 2 - q * .5) : 0 }, q / 11, q, tone(C.leaf, 2.6 - q / 9 - j / 9 + (hash(q >> 1, j >> 1, v) - .5) * 1.8)); } }
      else if (kind === 'Everfrost') F.drum(x, y, r - .5, r * .7, hi - 4, { ramp: C.ice, roof: 1, side: (u, zz, t, n) => tone(C.ice, n < -.2 ? 3.6 : n < .4 ? 2.6 : 1) }, 24 + tier * 5);
      else if (kind === 'Nethervoid') F.drum(x, y, r - 1, r * .7, hi, { ramp: C.void, roof: 1, side: (u, zz, t, n) => zz % 9 === 3 && Math.abs(u) < 2 ? C.lava[3] : tone(C.void, 2 - n * 1.6) }, 20 + tier * 4);
      else { F.box(x - r + 1, y - r * .7, 2 * r - 1, r * 1.4, hi + 2, wall); F.drum(x, y, 3.5, 2.8, hi + 3, { ramp: i % 2 ? C.violet : C.glow, roof: 1 }, 11); }
    });
    // the gate, in front
    const gw = 13, gh = [23, 27, 30][tier], g0 = cy + z.ry - 3, gk = school === 'Mixed' ? 'Highland' : school, gr = { Highland: C.rock, Sylvan: C.bark, Mixed: C.wood }[school] || S.wall, base = school === 'Sylvan' ? plank(gr, 4, 2.4) : block(gr, 6, 4, 2.5);
    F.h.forEach((h, i) => { const x = i % w, y = (i / w) | 0; if (y > g0 && Math.abs(x + .5 - cx) < gw) F.h[i] = 0; });
    F.box(cx - gw, g0, gw * 2, 9, (x, y) => gh + (school === 'Imperial' || school === 'Mixed' ? Math.max(0, 7 - Math.abs(x - gw + .5) * .55) : school === 'Nethervoid' || school === 'Everfrost' ? Math.max(0, 5 - Math.min(x, gw * 2 - 1 - x) * 1.4) * 2 : (x >> 2 & 1) * 2), { ramp: gr, side: (u, zz, t) => { const q = Math.abs(u - gw + .5); return q < 5.5 && zz < 11 || q * q + (zz - 11) ** 2 < 31 && zz >= 11 ? (q > 4 && zz < 12 ? 0xff3a2a30 : 0xff1d1218) : q < 7.2 && zz < 12 || q * q + (zz - 11) ** 2 < 54 && zz >= 11 ? tone(S.trim, u < gw ? 3.2 : 2.2) : base(u, zz, t, u < 3 ? -.5 : u > gw * 2 - 4 ? .7 : 0); } });
    const img = F.draw(), out = canvas(w, d + up + 2), c = out.getContext('2d'); c.drawImage(img, 0, 0);
    return { img: out, w, h: d + up, foot: Math.round(d - (g0 + 9)), gate: { x: cx, h: gh } }; // foot = empty pixels below the gate
  }

  /* ---------- avatars ---------- */
  // Front and back are the left half, mirrored; the side faces right. Letters are colors of `pal`.
  const HEROES = {
    Imperial: { name: 'Knight', pal: { r: '#d4453c', R: '#8d2030', s: '#c3ccd6', S: '#eef3f7', d: '#76808f', f: '#f3c295', F: '#dc9b6c', e: '#2a1f28', g: '#f0bf45', G: '#a86d1c', b: '#4066c4', B: '#2c4391', k: '#4a3024' },
      front: '.......r/.....Rrr/....SSrr/...SSSss/...Sssss/..Ssssss/..sdffff/..sdfeff/..sdfeff/..ddffff/...dfFFF/..SSgbbb/.SssBbbg/.SsdBbgg/.ssdBbbg/.ff.Bbbb/....gggg/....Bbbb/....BbbB',
      back: '.......r/.....Rrr/....SSrr/...SSSsr/...Ssssr/..Sssssr/..ssssss/..ssssss/..sdssss/..dddddd/...ddddd/..SSrrrr/.SssRrrr/.SsdRrrr/.ssdRrrr/.ff.Rrrr/....Rrrr/....RRrr/.....RRR',
      side: '...rrrr........./..rrSSSrr......./.rrSSSSSr......./.rRSSSSSSs....../.r.Ssssssss...../.r.sssssdff...../...ssssdfff...../...sssddfef...../...dssdffef...../...ddddffff...../....ddddfF....../...rggbbb......./..RrbSSSbb....../..RrbSssbb....../..RrBssdbb....../..RrBbffbb....../..RRgggggg....../..RrBbbbbb....../...rBBbbbb......', tool: ['sword', '#eef3f7', '#a86d1c'] },
    Highland: { name: 'Clan warrior', pal: { h: '#c9622a', H: '#8f3b18', o: '#ec9447', f: '#f0b988', F: '#cf8d5c', e: '#2a1f28', u: '#9a7a55', U: '#6d4f37', w: '#d8c39a', t: '#8a3b2a', T: '#5c2420', g: '#4f7a45', G: '#35552f', d: '#4a3024', s: '#a9a4a3', b: '#e9e0cb' },
      front: '......hh/..b.hhoo/.bb.hooh/.bssssss/..sddddd/..hhffff/..hfffff/..hfeefH/..hffeff/..HhfFhh/..Hhhhoo/.wwHhhoo/wuwwHhho/uUwuwHhh/ffUuuwHh/ff.ddsss/...gtgtg/...tgtgt/...GTGTG',
      back: '......hh/..b.hhoo/.bb.hooh/.bssssss/..sddddd/..hhhhoh/..hhhohh/..hhohhh/..Hhhhoh/..HHhhhh/..HHHhoh/.wwwHHhh/wuwuwwHH/uUuwuuwu/ffUuuwuu/ff.dddds/...gtgtg/...tgtgt/...GTGTG',
      side: '.....hhhh......./...hhoooh......./..bhhoohhh....../.bbssssssss...../.b.sddddddd...../...hhhhfff....../..hhhhhffff...../..hhhhhfeef...../..Hhhhhffef...../..HHhhhhfff...../..HHHhhhoohh...../..wwwHhhoohh..../..wuuwwHhoh...../..uUuuuuHhh...../..uUuffuwh....../...dddffsd....../...gtgtgtg....../...tgtgtgt....../...GTGTGTG......', tool: ['axe', '#cdc9c1', '#6d4932'] },
    Sylvan: { name: 'Forest archer', pal: { g: '#3f9447', G: '#256336', l: '#83c653', f: '#f7d3a5', F: '#dba172', e: '#1f4a2c', h: '#e8c65a', H: '#b98b38', b: '#8e6844', B: '#5b3d2a', t: '#d9c48a', r: '#e66a55' },
      front: '.......g/......gg/.....ggl/....ggll/...gggll/..Gggggg/f.Gghhhh/ff.hhfhf/.fFhfeff/...hfeff/...hffFF/...Ggggg/..ggGgll/..gGGggl/..gGbggl/..ff.bbb/....Gggt/....Gggg/....G.Gg',
      back: '.......g/......gg/.....ggl/....ggll/...gggll/..Ggggll/f.Ggggll/ff.Ggggl/.f.Ghhhh/...hhhhh/...Hhhhh/...GggHH/..ggGggg/..gGGggb/..gGGgbb/..ff.bBb/....Ggbb/....Gggg/....G.Gg',
      side: '..g............./.ggggg........../..Ggglll......../...Gggllg......./...Gggglgg....../...Ggggggg....../..fGghhhhh....../..ffhhhfff....../...fFhhfef....../...hhhhfef....../...HhhffF......./..bBggggg......./.bBBggGgl......./.bBBgGGgl......./..bBgGfgg......./...bbbffb......./....Gggggt....../....Gggggg....../....GG.Ggg......', tool: ['bow', '#8e6844', '#f5edd6'] },
    Everfrost: { name: 'Ice witch', pal: { w: '#ffffff', W: '#c9dcf0', i: '#7bb1d9', I: '#4c80b4', D: '#2f5486', f: '#f9dccb', F: '#dba99a', e: '#2b5aa0', c: '#aef0ff', g: '#e6f0f9' },
      front: '.......c/...c..cc/...cc.cc/...iiccc/...wwwww/..wwwwWw/..wwffff/..wffFff/..wffeff/..wffeff/..Wwffff/..Wggwgg/..ggIiic/.WiiIiii/.Wi.Iiii/.ff.Iiii/....Iiii/...IIiii/...DIIiI',
      back: '.......c/...c..cc/...cc.cc/...iiccc/...wwwww/..wwwwWw/..wwwwww/..wwwWww/..wwwWww/..WwwwwW/..WwwwwW/..Wwwwww/..gWwwWw/.WiiWwww/.Wi.IWWw/.ff.IiiW/....Iiii/...IIiii/...DIIiI',
      side: '....c..c......../....cc.cc......./....iciccc....../...wwwwwww....../..wwwwwwwww...../..wwwwWwfff...../..wwwwwffff...../..wwwwwfFef...../..wwwwwffef...../..WwwwwffF....../..Wwwwggg......./..WwwwIiig....../..WWwIiiii....../..WWwIWiii....../...WWIWWii....../....IIffii....../....Iiiiii....../...IIiiiiii...../...DIIiIIii.....', tool: ['staff', '#4c80b4', '#aef0ff'] },
    Nethervoid: { name: 'Demon', pal: { p: '#9a4ac0', P: '#6a2d92', q: '#c07fe0', e: '#ffe27a', b: '#efe2c4', B: '#b5a591', k: '#33223f', K: '#201528', r: '#d4453c', R: '#8d2030', o: '#fb9a2e' },
      front: '.b....../.bb...../.Bb...../..Bbpppp/...ppqqq/...ppppp/..pPeepp/P.pppeep/PPpppppp/..Ppbkkk/...PPppp/..rrPPrr/.pprkkkk/.pqPkkoo/.pp.kkko/.pp.Kkkk/....oRrR/....kRRr/.....RRR',
      back: '.b....../.bb...../.Bb...../..Bbpppp/...ppqqq/...ppppp/..pppppp/P.pppppp/PPpppppp/..Pppppp/...PPppp/..rrrrrr/.ppRrrrr/PpqRrrrr/Ppp.Rrrr/.pp.Rrrr/....RRrr/....RRrr/.....RRR',
      side: '...bb.........../..bb............/..bbb.........../...Bbpppp......./...ppqqqpp....../..pppppppp....../..ppPpppee....../.PPPPpppep....../..PPpppppp....../...PppbbkF....../....PPppp......./..rrrPrr......../..RrkkPkkk....../..RrkppPko....../..RrkpqPkk....../..RrKkppkk....../..RRooooo......./...RkRRrr......./....kRRRr.......', tool: ['fork', '#d4453c', '#33223f'] },
    Etherweave: { name: 'Mage', pal: { v: '#8a56c6', V: '#5a3192', l: '#c08ee8', t: '#3fd3b4', T: '#1c9a8b', f: '#c58a5c', F: '#96603c', e: '#e2fff3', w: '#ece4f4', y: '#f7cc56', d: '#2f1b4c' },
      front: '.......v/......vv/......vl/.....vvl/....Vvvl/....vvvy/...yyyyy/.VVvvvvv/VVVVVVVV/...dfeff/...wfeff/...wwwww/..vVwwww/.vvVvwww/.vvVvvww/.fF.tttw/....Vvvt/...VVvvt/...VVVvt',
      back: '.......v/......vv/......vl/.....vvl/....Vvvl/....vvvv/...yyyyy/.VVvvvvv/VVVVVVVV/...wwwww/...wwwww/...Vwwww/..vVvvww/.vvVvvvl/.vvVvvvl/.fF.tttt/....Vvvv/...VVvvv/...VVVvv',
      side: '.vv............./..vvv.........../...vvvl........./...Vvvvl......../...Vvvvll......./...vvvvvv......./...yyyyyyy....../..VVvvvvvvv...../.VVVVVVVVVVV..../....wwfffe....../....wwwffe....../....wwwwww....../...VVvwwww....../...VvVVvww....../...VvVvvvw....../...VvvffVt....../...Vvvvvvt....../..VVvvvvvt....../..VVVvvvvt......', tool: ['orb', '#3fd3b4', '#e2fff3'] },
    Mixed: { name: 'Wanderer', pal: { h: '#8e6844', H: '#5b3d2a', y: '#d9b155', Y: '#a87a30', f: '#eab98a', F: '#c98a5c', e: '#2a1f28', r: '#cf3f3b', b: '#4066c4', g: '#3f9447', p: '#935ccb', w: '#f1dcb3', W: '#bf9869', s: '#7a3f30' },
      front: '......../.....YYy/....Yyyy/....yyyy/....rrrr/.YYyyyyy/YYYyyyyy/...HHHHH/..Hhffff/..hhfeff/...ffeff/...frrrr/..rrrwrr/.gggwwrw/.bbwwWww/.ff.bbyy/....ppgg/....Wrrb/....WWWW',
      back: '......../.....YYy/....Yyyy/....yyyy/....rrrr/.YYyyyyy/YYYyyyyy/...HHHHH/..Hhhhhh/..hhhhhh/...hhhhh/...rrrrr/..rrssss/.gghhhhh/.bbhHhhh/.ffhhhyy/....hhhh/....Wrrb/....WWWW',
      side: '................/....YYyyy......./...YYyyyy......./...Yyyyyy......./...rrrrrr......./.YYyyyyyyyy...../YYYyyyyyyyyy..../...HHHHfff....../...Hhhhffef...../...hhhfffef...../....hhffff....../...srrrrrF....../..hhrrwrr......./.hhhsggww......./.hHhsbbww......./.hhhsyffy......./..hh.ppgg......./....Wrrbbr....../....WWWWWW......', tool: ['staff', '#8e6844', '#fb9a2e'] },
  };
  const HW = 22, HH = 28; // a frame; the feet stand at (11, 26)
  function hero(school) {
    const D = HEROES[school], pal = Object.fromEntries(Object.entries(D.pal).map(([k, v]) => [k, hex(v)])), leg = { Imperial: [C.rock[3], C.rock[1]], Highland: [C.skin[2], C.bark[1]], Sylvan: [C.thatch[2], C.bark[1]], Everfrost: [C.ice[1], C.ice[0]], Nethervoid: [C.violet[2], C.void[1]], Etherweave: [C.violet[1], C.void[1]], Mixed: [C.royal[1], C.bark[1]] }[school];
    const out = canvas(HW * 4, HH * 4), c = out.getContext('2d'); // rows: down, right, up, left; columns: steps
    const tool = (o, dir, by, step) => {
      const [kind, a, b] = D.tool, A = hex(a), B = hex(b), x = dir === 'side' ? 13 + (step === 1 ? 1 : 0) : dir === 'front' ? 18 : 3, y = 17 + by, r = (...q) => rect(o, ...q); if (dir === 'side' && kind === 'orb') { r(15, y - 2, 3, 3, A); r(15, y - 2, 1, 1, B); return; }
      if (kind === 'sword') { r(x, y - 9, 2, 9, A); r(x + 1, y - 8, 1, 8, C.rock[3]); r(x - 1, y, 4, 1, C.gold[3]); r(x, y + 1, 2, 2, B); } if (kind === 'axe') { r(x, y - 10, 1, 15, B); r(x + 1, y - 10, 3, 5, A); r(x + 3, y - 11, 1, 7, C.bone[4]); r(x - 1, y - 9, 1, 3, A); }
      if (kind === 'bow') { r(x, y - 6, 1, 1, A); r(x + 1, y - 5, 1, 2, A); r(x + 2, y - 3, 1, 6, A); r(x + 1, y + 3, 1, 2, A); r(x, y + 5, 1, 1, A); r(x, y - 5, 1, 10, B); } if (kind === 'staff') { r(x, y - 8, 1, 14, A); r(x - 1, y - 11, 3, 3, B); r(x, y - 12, 1, 5, B); r(x - 1, y - 10, 1, 1, C.bone[4]); }
      if (kind === 'fork') { r(x, y - 7, 1, 13, B); r(x - 2, y - 11, 1, 4, A); r(x, y - 12, 1, 5, A); r(x + 2, y - 11, 1, 4, A); r(x - 2, y - 7, 5, 1, A); } if (kind === 'orb') { r(x - 1, y - 7, 3, 3, A); r(x - 1, y - 7, 1, 1, B); r(x, y - 8, 1, 5, A); }
    };
    ['front', 'side', 'back'].forEach((dir, di) => { for (let step = 0; step < 4; step++) {
      const o = empty(HW, HH), up = step % 2 ? -1 : 0, y0 = 5 + up, rows = D[dir].split('/'); const legs = () => { const s = step === 1 ? 1 : step === 3 ? -1 : 0, L = (x, y, h) => { rect(o, x, y, 3, h, leg[0]); rect(o, x, y + h - 2, 3, 2, leg[1]); }; if (dir === 'side') { L(8 + s * 2, 22, s < 0 ? 4 : s ? 3 : 4); L(9 - s * 2, 22, s > 0 ? 4 : s ? 3 : 4); if (s) rect(o, 9 + s * 2 + (s > 0 ? 2 : -2), 23, 1, 1, leg[1]); } else { L(7, 22, s > 0 ? 3 : 4); L(12, 22, s < 0 ? 3 : 4); } };
      legs(); if (dir !== 'front') tool(o, dir, up, step);
      rows.forEach((row, y) => { const full = dir === 'side' ? row : row + [...row].reverse().join(''); [...full].forEach((k, x) => { if (pal[k]) o.px[(y + y0 - 1) * HW + x + 3] = pal[k]; }); });
      if (dir === 'front') tool(o, dir, up, step);
      const f = finish(o.px, HW, HH); c.drawImage(f, step * HW, di * HH); if (dir === 'side') { c.save(); c.translate((step + 1) * HW, 3 * HH); c.scale(-1, 1); c.drawImage(f, 0, 0); c.restore(); }
    } });
    return out;
  }

  /* ---------- digits for the signs ---------- */
  const FONT = { 0: '75557', 1: '26227', 2: '71747', 3: '71717', 4: '55711', 5: '74717', 6: '74757', 7: '71122', 8: '75757', 9: '75717' };
  function number(g, text, x, y, color) { g.fillStyle = color; [...String(text)].forEach((ch, i) => [...(FONT[ch] || '00000')].forEach((r, j) => { for (let b = 0; b < 3; b++) if (+r & 4 >> b) g.fillRect(x + i * 4 + b, y + j, 1, 1); })); }
  return { ramp: R, C, SCHOOLS, SIZE, HEROES, HW, HH, hash, noise, clamp, tone, mixc, css, canvas, props, arena, hero, number };
})();
