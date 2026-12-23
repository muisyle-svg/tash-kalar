"""Turns the renders into painted cards: foundry backdrop, smoke, bloom, brush strokes, colour grade.
python paint.py <render folder> <out folder> [slug ...] writes <slug>.webp (500 x 840)."""
import sys, os, glob, zlib, math
import numpy as np, cv2
W, H = 750, 1260
COOL = {'magnetar', 'mass-driver', 'dynamo', 'transposer', 'assembly-master'}      # more verdigris in the sky
HOT = {'reactor-knight', 'actuator', 'fabricator', 'chain-warden', 'duplicator', 'ram-unit'}  # furnace light
HORIZON = {'shifter': 640, 'transposer': 690, 'flipper-robot': 650, 'mass-driver': 650, 'conveyor-belt': 640, 'ram-unit': 650, 'redirector': 690}  # y of the far floor edge, 1260 high
def fbm(r, w, h, base=3, octaves=6, sx=1.0, sy=1.0, gain=.55):
    out = np.zeros((h, w), np.float32); a = 1; t = 0
    for o in range(octaves):
        n = base * 2 ** o; g = r.random((int(n * h / w * sy) + 3, int(n * sx) + 3), np.float32); out += a * cv2.resize(g, (w, h), interpolation=cv2.INTER_CUBIC); t += a; a *= gain
    return out / t
def hexc(h): return np.array([int(h[i:i+2], 16) for i in (5, 3, 1)], np.float32) / 255  # BGR
def ramp(v, stops):
    xs = [s[0] for s in stops]; cs = np.array([hexc(s[1]) for s in stops]); return np.stack([np.interp(v, xs, cs[:, k]) for k in range(3)], -1).astype(np.float32)
def gearpoly(cx, cy, r, n, a0):
    p = []
    for i in range(n):
        for k, q in ((-.3, .86), (-.17, 1), (.17, 1), (.3, .86)): a = a0 + 2 * math.pi * (i + k) / n; p.append((cx + r * q * math.cos(a), cy + r * q * math.sin(a)))
    return np.array(p, np.int32)
def skyline(r, hor, depth):
    """Silhouettes of a foundry town: halls with saw roofs, chimneys, domes, cranes, great gears. depth 0 = far."""
    m = np.zeros((H, W), np.uint8); x = -60; hs = (210, 300)[depth]; tips = []
    while x < W + 40:
        k = r.integers(0, 6); w = int(r.integers(60, 130) * (1 + .5 * depth)); h = int(hs * r.uniform(.35, .95) * (.6 + .7 * abs(x + w / 2 - W / 2) / (W / 2)))
        if k == 0:
            cw = int(26 + 16 * depth); top = hor - int(h * 1.55); cv2.fillPoly(m, [np.array([(x, hor), (x + 7, top), (x + cw - 7, top), (x + cw, hor)])], 255); cv2.rectangle(m, (x + 1, top - 14), (x + cw - 1, top), 255, -1); cv2.rectangle(m, (x + 2, top + 40), (x + cw - 2, top + 48), 255, -1); tips.append((x + cw // 2, top - 14)); w = cw + 14
        elif k == 1:
            cv2.rectangle(m, (x, hor - h), (x + w, hor), 255, -1); n = 3
            for i in range(n): q = w // n; cv2.fillPoly(m, [np.array([(x + i*q, hor - h), (x + i*q, hor - h - 34), (x + (i+1)*q, hor - h)])], 255)
        elif k == 2: cv2.rectangle(m, (x, hor - h), (x + w, hor), 255, -1); cv2.ellipse(m, (x + w // 2, hor - h), (w // 2, w // 2), 0, 180, 360, 255, -1); cv2.line(m, (x + w // 2, hor - h - w // 2), (x + w // 2, hor - h - w // 2 - 50), 255, 5)
        elif k == 3: cv2.fillPoly(m, [gearpoly(x + w // 2, hor - int(h * .7), int(w * .95), 18, r.random())], 255); cv2.circle(m, (x + w // 2, hor - int(h * .7)), int(w * .6), 0, -1); [cv2.line(m, (x + w // 2, hor - int(h * .7)), (int(x + w / 2 + math.cos(a) * w * .7), int(hor - h * .7 + math.sin(a) * w * .7)), 255, 12) for a in np.arange(0, 6.28, 1.047) + r.random()]
        elif k == 4:
            top = hor - int(h * 1.3); cv2.line(m, (x + 20, hor), (x + 20, top), 255, 9); cv2.line(m, (x + 44, hor), (x + 44, top), 255, 9); [cv2.line(m, (x + 20, y), (x + 44, y - 24), 255, 4) for y in range(top + 24, hor, 24)]; cv2.line(m, (x - 40, top), (x + 130, top - 14), 255, 10); cv2.line(m, (x + 100, top - 10), (x + 100, top + 70), 255, 3); w = 70
        else: cv2.rectangle(m, (x, hor - h), (x + w, hor), 255, -1); cv2.rectangle(m, (x + w // 4, hor - h - 40), (x + w // 2, hor), 255, -1)
        x += w + int(r.integers(-6, 26))
    return m.astype(np.float32) / 255, tips
def blur(a, s):
    k = 4 if s > 8 else 1
    if k == 1: return cv2.GaussianBlur(a, (0, 0), s)
    return cv2.resize(cv2.GaussianBlur(cv2.resize(a, (a.shape[1] // k, a.shape[0] // k), interpolation=cv2.INTER_AREA), (0, 0), s / k), (a.shape[1], a.shape[0]), interpolation=cv2.INTER_LINEAR)
def backdrop(slug):
    r = np.random.default_rng(zlib.crc32(slug.encode()) + 5); hor = HORIZON.get(slug, 730)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); cx, cy = W * r.uniform(.3, .7), hor - 330
    n = fbm(r, W, H, 2, 7, 1, 1.5); wx = fbm(r, W, H, 2, 4) - .5; n2 = cv2.remap(n, xx + wx * 300, yy + wx * 200, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    d = np.sqrt(((xx - cx) / 430) ** 2 + ((yy - cy) / 420) ** 2); v = np.clip(1.02 - d * .62 + (n2 - .5) * 1.7, 0, 1)
    if slug in COOL: st = [(0, '#101a1a'), (.3, '#28403c'), (.55, '#6f7a62'), (.78, '#cfa76a'), (1, '#f6dfae')]
    elif slug in HOT: st = [(0, '#1b0c08'), (.3, '#4f2112'), (.55, '#9c4a1e'), (.78, '#dd8a3c'), (1, '#ffd48a')]
    else: st = [(0, '#1d130d'), (.3, '#4a3020'), (.55, '#8d6238'), (.78, '#cb9a5c'), (1, '#f5dcaa')]
    img = ramp(v, st); fog = ramp(np.clip(v * .6 + .28, 0, 1), st)
    for dep in (0, 1):
        m, tips = skyline(r, hor + 6, dep); m = blur(m, 2.2 - dep * .9)[..., None]; near = np.clip((yy - (hor - 330)) / 330, 0, 1)[..., None]
        col = fog * (.62 - .30 * dep) * (1 - near * .1) + fog * near * .22; img = img * (1 - m) + col * m
        win = (r.random((H // 14 + 1, W // 11 + 1)) > .93).astype(np.float32); win = cv2.resize(win, (W // 11 * 11 + 11, H // 14 * 14 + 14), interpolation=cv2.INTER_NEAREST)[:H, :W]; cell = ((xx % 11 > 3) & (yy % 14 > 5)).astype(np.float32)
        lit = win * cell * (cv2.erode(m[..., 0], np.ones((15, 15))) > .9) * (yy < hor - 20); img += (blur(lit, 1.2) * (.45 + .3 * dep))[..., None] * hexc('#ffb04a')
        for tx, ty in tips:   # smoke
            s = np.zeros((H, W), np.float32); px, py, rad = tx, ty, 14.
            while py > -80: cv2.circle(s, (int(px), int(py)), int(rad), 1, -1); py -= rad * .55; px += rad * .28 + r.uniform(-6, 6); rad *= 1.075
            s = blur(s, 14) * np.clip(n2 * 2.2 - .45, 0, 1); img = img * (1 - .55 * s[..., None]) + ramp(np.clip(n * 1.3 - .15, 0, 1), st) * .55 * s[..., None]
    mist = np.exp(-((yy - hor) / 95) ** 2) * np.clip(n2 * 1.8 - .2, 0, 1); img = img * (1 - .6 * mist[..., None]) + fog * 1.15 * .6 * mist[..., None]
    return np.clip(img, 0, 1), st, r, n, n2
def kuwahara(img, rad, q=8):
    """Brush strokes along the shapes: each pixel takes the calmest of 8 sectors, turned and stretched along the local edge direction."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY); gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1); E, F, G = (blur(a, 3.0) for a in (gx * gx, gx * gy, gy * gy))
    th = .5 * np.arctan2(2 * F, E - G) + np.pi / 2; an = np.sqrt((E - G) ** 2 + 4 * F * F) / (E + G + 1e-6); a, b = rad * (1 + an * .9), rad / (1 + an * .9); ct, sn = np.cos(th), np.sin(th)
    yy, xx = np.mgrid[0:img.shape[0], 0:img.shape[1]].astype(np.float32); num = np.zeros_like(img); den = np.zeros(img.shape[:2], np.float32); im2 = np.dstack([img, g * g])
    for s in range(q):
        m = 0; k = 0
        for u, da in ((.0, 0), (.4, -.25), (.4, .25), (.72, -.33), (.72, 0), (.72, .33), (1, -.2), (1, .2)):
            t = 2 * math.pi * s / q + da; ex, ey = u * math.cos(t) * a, u * math.sin(t) * b; m = m + cv2.remap(im2, xx + (ex * ct - ey * sn).astype(np.float32), yy + (ex * sn + ey * ct).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT); k += 1
        m = m / k; mg = m[..., :3] @ np.array([.114, .587, .299], np.float32); var = np.maximum(m[..., 3] - mg * mg, 0); w = 1 / (1 + (var * 2600)) ** 4; num += m[..., :3] * w[..., None]; den += w
    return num / den[..., None]
def paint(src, dst, slug):
    p = cv2.resize(cv2.imread(src, cv2.IMREAD_UNCHANGED), (W, H), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255; a = p[..., 3:]; c = p[..., :3]
    bg, st, r, n, n2 = backdrop(slug)
    halo = blur(a[..., 0] * (np.mgrid[0:H, 0:W][0] < HORIZON.get(slug, 730) - 20), 34)[..., None]; bg = bg * (1 + .28 * halo) + .05 * halo * hexc(st[-1][1])  # light behind the subject
    img = c * a + bg * (1 - a)
    hsv = cv2.cvtColor(c * a, cv2.COLOR_BGR2HSV); hot = ((hsv[..., 1] > .55) & (hsv[..., 2] > .93)).astype(np.float32)[..., None] * c
    img = 1 - (1 - np.clip(img, 0, 1)) * (1 - np.clip(blur(hot, 9) * .75 + blur(hot, 30) * 1.0, 0, .9))
    sm = np.clip(n2 * 2.4 - 1.0, 0, 1) * np.clip((np.mgrid[0:H, 0:W][0] - HORIZON.get(slug, 730) + 30) / 160, 0, 1) * .33; img = img * (1 - sm[..., None]) + hexc(st[2][1]) * 1.1 * sm[..., None]  # low smoke over the floor
    img = np.clip(img, 0, 1).astype(np.float32); soft = kuwahara(img, 7); fine = kuwahara(img, 3.6); k = blur(a[..., 0], 2)[..., None]; img = fine * k + soft * (1 - k)
    tex = fbm(r, W, H, 60, 3, 1, .35) - .5; tex2 = fbm(r, W, H, 40, 3, .3, 1.4) - .5; img = img * (1 + (tex + tex2)[..., None] * .06)
    R = r; 
    for _ in range(46):   # sparks
        x, y, q = R.integers(0, W), int(R.triangular(120, 620, 800)), R.uniform(.7, 2.2); cv2.circle(img, (int(x), y), int(round(q)), tuple(float(v) for v in hexc('#ffc060' if slug not in COOL else '#a8f0dc')), -1, cv2.LINE_AA)
    l = img @ np.array([.114, .587, .299], np.float32); img = img * .84 + ramp(np.clip(l, 0, 1), [(0, '#0e0806'), (.35, '#5b3a25'), (.7, '#c9965c'), (1, '#fff0cc')]) * .16   # pull everything into the school's colour
    img = np.clip(img, 0, 1) ** .86; img = np.clip(img + (img - blur(img, 2.0)) * .55, 0, 1); img = img * img * (3 - 2 * img) * .35 + img * .65
    yy, xx = np.mgrid[0:H, 0:W]; vig = 1 - .42 * np.clip((np.abs(xx / W - .5) * 1.5) ** 3 + (np.abs(yy / H - .42) * 1.25) ** 3.2, 0, 1); img *= vig[..., None]
    out = cv2.resize((np.clip(img, 0, 1) * 255).astype(np.uint8), (500, 840), interpolation=cv2.INTER_AREA); cv2.imwrite(dst, out, [cv2.IMWRITE_WEBP_QUALITY, 82])
if __name__ == '__main__':
    src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
    for f in sorted(glob.glob(src + '/*.png')):
        k = os.path.basename(f)[:-4]
        if len(sys.argv) < 4 or k in sys.argv[3:]: paint(f, f'{out}/{k}.webp', k); print(k, flush=True)
