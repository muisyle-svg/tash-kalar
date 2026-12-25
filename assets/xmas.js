/* Christmas graphics for a puzzle with theme: 'xmas' (docs/puzzles.md "Christmas"): the board, the pieces, falling snow. Only drawing: the rules and the clicks are those of pzBoard. */
'use strict';
const XM_SNOW = 'M0 -10V10M-8.7 -5L8.7 5M-8.7 5L8.7 -5M-3 -8.5L0 -5.5L3 -8.5M-3 8.5L0 5.5L3 8.5M-8.8 -1.6L-4.8 -2.8L-5.9 -6.8M8.8 1.6L4.8 2.8L5.9 6.8M-5.9 6.8L-4.8 2.8L-8.8 1.6M5.9 -6.8L4.8 -2.8L8.8 -1.6';
const xmStar = (cx, cy, r, k = .45) => 'M' + Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * k : r; return `${(cx + q * Math.cos(a)).toFixed(1)} ${(cy + q * Math.sin(a)).toFixed(1)}`; }).join('L') + 'Z';
// Your pieces are glass balls, the opponent's are peppermints. Heroic = gold rim and snowflake, legendary = a star in a gold ring. `star` = the piece to bring to the top.
function xmPiece(v, cx, cy, size, star) {
  const r = size * .4, a = Math.abs(v), f = n => n.toFixed(1), gold = a > 1 ? `<circle cx="${cx}" cy="${cy}" r="${f(r + 1)}" fill="none" stroke="#7a5200" stroke-width="${f(size * .13)}"/><circle cx="${cx}" cy="${cy}" r="${f(r + 1)}" fill="none" stroke="#ffd45e" stroke-width="${f(size * .085)}"/>` : '';
  if (star) return `<g class="xmstar"><circle cx="${cx}" cy="${cy}" r="${f(size * .5)}" fill="#fff3b0" fill-opacity=".35"/>${a > 1 ? gold : ''}<path d="${xmStar(cx, cy + size * .02, size * .5)}" fill="#ffcf33" stroke="#8a5a00" stroke-width="2" stroke-linejoin="round"/><path d="${xmStar(cx, cy + size * .02, size * .27)}" fill="#fff6c9"/></g>`;
  let o = `<ellipse cx="${cx}" cy="${f(cy + r * .95)}" rx="${f(r * .8)}" ry="${f(r * .25)}" fill="#000" fill-opacity=".3"/>`;
  if (v > 0) o += `<path d="M${f(cx - size * .06)} ${f(cy - r - size * .02)}h${f(size * .12)}v${f(size * .1)}h${f(-size * .12)}z" fill="#ffd45e" stroke="#7a5200"/><circle cx="${cx}" cy="${f(cy - r - size * .05)}" r="${f(size * .045)}" fill="none" stroke="#ffd45e" stroke-width="1.6"/><circle cx="${cx}" cy="${cy}" r="${f(r)}" fill="#12938a" stroke="#064b48" stroke-width="1.5"/><path d="M${f(cx - r)} ${cy}A${f(r)} ${f(r)} 0 0 0 ${f(cx + r)} ${cy}Q${cx} ${f(cy + r * .55)} ${f(cx - r)} ${cy}Z" fill="#0a6a66"/>${a === 1 ? `<path d="M${f(cx - r * .97)} ${f(cy + r * .1)}Q${cx} ${f(cy + r * .62)} ${f(cx + r * .97)} ${f(cy + r * .1)}" fill="none" stroke="#d9fff6" stroke-width="2.4"/>` : ''}<ellipse cx="${f(cx - r * .38)}" cy="${f(cy - r * .45)}" rx="${f(r * .26)}" ry="${f(r * .16)}" fill="#fff" fill-opacity=".8" transform="rotate(-35 ${f(cx - r * .38)} ${f(cy - r * .45)})"/>`;
  else {
    o += `<circle cx="${cx}" cy="${cy}" r="${f(r)}" fill="#fffafa" stroke="#7c0d18" stroke-width="1.5"/>`;
    for (let i = 0; i < 6; i++) { const p = (t, q) => { const w = t * Math.PI / 3; return `${f(cx + q * Math.cos(w))} ${f(cy + q * Math.sin(w))}`; }; o += `<path d="M${cx} ${cy}Q${p(i + .45, r * .6)} ${p(i, r)}A${f(r)} ${f(r)} 0 0 1 ${p(i + .55, r)}Q${p(i + 1, r * .6)} ${cx} ${cy}Z" fill="#d3172c"/>`; }
  }
  if (a === 2) o += gold + `<circle cx="${cx}" cy="${cy}" r="${f(r * .56)}" fill="${v > 0 ? '#064b48' : '#7c0d18'}"/><path d="${XM_SNOW}" transform="translate(${cx} ${cy}) scale(${f(size * .02)})" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`;
  if (a === 3) o += gold + `<circle cx="${cx}" cy="${cy}" r="${f(r * .68)}" fill="${v > 0 ? '#064b48' : '#7c0d18'}"/><path d="${xmStar(cx, cy, r * .62)}" fill="#ffd45e"/>`;
  return o;
}
// What lies under the squares (drawn on the 432 x 432 grid of pzBoard, with its margins).
function xmBack(mini) {
  const c = 48, tiers = [[1.05, 3.5, 1.6], [2.6, 5.4, 2.5], [4.3, 7.15, 3.95]], bulb = ['#ffd45e', '#ff5a5a', '#5ad1ff', '#7ff08a', '#ff9df0'];
  let o = `<defs><linearGradient id="xmN" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1740"/><stop offset=".7" stop-color="#2a4a86"/><stop offset="1" stop-color="#6f93c9"/></linearGradient><linearGradient id="xmT" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c8a4b"/><stop offset="1" stop-color="#0d4a28"/></linearGradient></defs><rect x="-42" y="-24" width="498" height="498" rx="26" fill="url(#xmN)"/>`;
  for (let i = 0; i < 46; i++) o += `<circle cx="${(i * 97) % 480 - 32}" cy="${(i * 61) % 330 - 14}" r="${.8 + i % 3 * .6}" fill="#fff" fill-opacity="${.35 + i % 4 * .15}"/>`;
  o += `<circle cx="404" cy="22" r="19" fill="#fff6d2"/><circle cx="396" cy="17" r="17" fill="#10204f"/><path d="M-42 372Q40 326 130 366T300 356T456 372V448Q456 474 430 474H-16Q-42 474 -42 448Z" fill="#dfeaf8"/><path d="M-42 408Q70 366 200 404T456 400V448Q456 474 430 474H-16Q-42 474 -42 448Z" fill="#f7fbff"/>`;
  o += `<rect x="${4.2 * c}" y="${7 * c}" width="${.6 * c}" height="${2.05 * c}" fill="#6b4225"/>`;
  for (const [y0, y1, w] of tiers.slice().reverse()) {
    const x = 4.5 * c, n = 6; let d = `M${x} ${y0 * c - 12}L${x + w * c} ${y1 * c}`; for (let i = 0; i < n; i++) { const a = x + w * c - (2 * w * c) * i / n, b = x + w * c - (2 * w * c) * (i + 1) / n; d += `Q${(a + b) / 2} ${y1 * c + 15} ${b} ${y1 * c}`; }
    o += `<path d="${d}Z" fill="url(#xmT)" stroke="#08351c" stroke-width="2"/><path d="M${x - w * c * .86} ${y1 * c - 14}Q${x} ${y1 * c + 16} ${x + w * c * .86} ${y1 * c - 14}" fill="none" stroke="#ffe9a8" stroke-opacity=".55" stroke-width="2" stroke-dasharray="1 9" stroke-linecap="round"/>`;
  }
  // Snow-capped frame with a string of lights.
  let l = ''; if (!mini) for (let i = 0; i < 13; i++) l += `<circle class="xmb b${i % 5}" cx="${-20 + i * 37.8}" cy="${-13 + (i % 2 ? 4 : 0)}" r="4.6" fill="${bulb[i % 5]}"/>`;
  return `${o}${mini ? '' : `<path d="M-36 -18Q-10 -6 18 -13T94 -13T170 -13T246 -13T322 -13T398 -13T450 -18" fill="none" stroke="#123d22" stroke-width="2"/>`}${l}`;
}
const xmSquare = (x, y, w, kind) => !kind && y > 370 ? `<rect x="${x + 1.5}" y="${y + 1.5}" width="${w - 3}" height="${w - 3}" rx="7" fill="#a9c4e6" fill-opacity=".35" stroke="#6f93c9" stroke-width="1.4"/>` : `<rect x="${x + 1.5}" y="${y + 1.5}" width="${w - 3}" height="${w - 3}" rx="7" fill="${kind === 'R' ? '#e0364a' : kind === 'G' ? '#4fd06f' : '#fff'}" fill-opacity="${kind ? .5 : .13}" stroke="${kind === 'R' ? '#ff9aa6' : kind === 'G' ? '#b4ffc2' : '#fff'}" stroke-opacity="${kind ? .95 : .4}" stroke-width="${kind ? 2 : 1}"/>`;
// Snow over the page while the puzzle is open.
function xmPage(on) {
  document.body.classList.toggle('xmas', on); const old = document.getElementById('xmSnow'); if (!on) { if (old) old.remove(); return; } if (old) return;
  const el = document.createElement('div'); el.id = 'xmSnow'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = Array.from({ length: 34 }, (_, i) => `<i style="left:${(i * 37) % 100}%;--s:${3 + i % 4 * 1.7}px;--d:${9 + (i * 7) % 11}s;--w:${-(i * 13) % 20}s;--x:${(i % 5 - 2) * 22}px"></i>`).join(''); document.body.append(el);
}
window.addEventListener('hashchange', () => setTimeout(() => { if (!document.querySelector('#pzB .pzboard.xm')) xmPage(false); }, 60));
