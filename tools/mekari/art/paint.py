"""Turns the renders into painted cards: a loose foundry backdrop in the school's copper, then the whole picture laid down again in
thousands of bristle strokes, broad ones first and finer ones only where the subject needs them. Like the printed schools: one main
colour per card, a quiet background, texture from the brush instead of small details.
python paint.py <render folder> <out folder> [slug ...] writes <slug>.webp (500 x 840)."""
import sys, os, glob, zlib, math
import numpy as np, cv2
W, H = 750, 1260
COOL = {'magnetar', 'mass-driver', 'dynamo', 'transposer', 'assembly-master'}      # a little verdigris in the darks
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
    n = fbm(r, W, H, 2, 6, 1, 1.2); wx = fbm(r, W, H, 2, 4) - .5; n2 = cv2.remap(n, xx + wx * 260, yy + wx * 160, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    d = np.sqrt(((xx - cx) / 520) ** 2 + ((yy - cy) / 520) ** 2); v = np.clip(1.0 - d * .62 + (n2 - .5) * 1.25, 0, 1)
    if slug in COOL: st = [(0, '#161613'), (.3, '#4a4236'), (.55, '#956639'), (.78, '#d09a5c'), (1, '#f4dcae')]
    elif slug in HOT: st = [(0, '#1c0c07'), (.3, '#642c17'), (.55, '#a95527'), (.78, '#dc9250'), (1, '#fadaa2')]
    else: st = [(0, '#1c0f08'), (.3, '#5e351c'), (.55, '#a5632f'), (.78, '#d89a58'), (1, '#f8deac')]
    img = ramp(v, st); fog = ramp(np.clip(v * .5 + .42, 0, 1), st)
    for dep in (0, 1):
        m, tips = skyline(r, hor + 6, dep); m = (blur(m, 4 - dep * 1.5) * np.clip(.72 + n * .9 - .2 * (1 - dep), 0, 1))[..., None]; near = np.clip((yy - (hor - 330)) / 330, 0, 1)[..., None]
        col = fog * (.68 - .26 * dep) * (1 - near * .1) + fog * near * .2; img = img * (1 - m) + col * m
        for tx, ty in tips:   # smoke
            s = np.zeros((H, W), np.float32); px, py, rad = tx, ty, 14.
            while py > -80: cv2.circle(s, (int(px), int(py)), int(rad), 1, -1); py -= rad * .55; px += rad * .28 + r.uniform(-6, 6); rad *= 1.075
            s = blur(s, 14) * np.clip(n2 * 2.2 - .45, 0, 1); img = img * (1 - .4 * s[..., None]) + ramp(np.clip(n * 1.3 - .1, 0, 1), st) * .4 * s[..., None]
    mist = np.exp(-((yy - hor) / 110) ** 2) * np.clip(n2 * 1.8 - .1, 0, 1); img = img * (1 - .6 * mist[..., None]) + fog * 1.12 * .6 * mist[..., None]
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
def brushes(r, n=10):
    """Bristle marks, 48 x 160: streaks along the stroke, ragged at both ends, thinner towards the lift."""
    out = []
    for _ in range(n):
        x = np.linspace(-1, 1, 48)[:, None]; t = np.linspace(0, 1, 160)[None]; hair = cv2.GaussianBlur(r.random((48, 1), np.float32), (0, 0), .8)[:, 0]; hair = (hair - hair.min()) / (np.ptp(hair) + 1e-6)
        streak = cv2.GaussianBlur(r.random((48, 160), np.float32), (0, 0), 9, sigmaY=.7); streak = (streak - streak.min()) / np.ptp(streak); start, end = r.uniform(0, .1, 48) + .02, 1 - r.uniform(0, .3, 48) * (1.1 - hair)
        m = np.clip((t - start[:, None]) * 14, 0, 1) * np.clip((end[:, None] - t) * 9, 0, 1) * np.clip((1.02 - np.abs(x) ** 2.5) * 2.2, 0, 1); out.append((m * np.clip(.42 + .55 * hair[:, None] + .5 * (streak - .4) , 0, 1)).astype(np.float32))
    return out
def field(img, r, sm):
    """Direction of the strokes: along the shapes where there are any, else in slow sweeps."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY); g = blur(g, 1.5); gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1); E, F, G = (blur(q, sm) for q in (gx * gx, gx * gy, gy * gy))
    c2, s2 = -(E - G), -2 * F; k = np.sqrt(c2 * c2 + s2 * s2) + 1e-9; w = np.clip(k * 900, 0, 1); a = (fbm(r, W, H, 2, 3) - .5) * 5 + 1.9; c2, s2 = c2 / k * w + np.cos(2 * a) * (1 - w), s2 / k * w + np.sin(2 * a) * (1 - w)
    return .5 * np.arctan2(s2, c2)
def lay(can, hgt, ref, ang, r, br, width, length, where=None, err=None, step=.62, jit=.05, opa=.92):
    """One layer of strokes over the canvas. where = chance per place, err = only where the canvas is still this far off."""
    st = max(2, width * step); gy, gx = np.mgrid[0:H:st, 0:W:st]; X = (gx + r.uniform(-.5, .5, gx.shape) * st).ravel().clip(0, W - 1).astype(int); Y = (gy + r.uniform(-.5, .5, gx.shape) * st).ravel().clip(0, H - 1).astype(int)
    rb = blur(ref, max(.8, width * .28)); keep = np.ones(len(X), bool)
    if where is not None: keep &= r.random(len(X)) < where[Y, X]
    if err is not None: d = blur(np.abs(can - rb).sum(-1), width * .5); keep &= d[Y, X] > err
    X, Y = X[keep], Y[keep]; o = r.permutation(len(X)); cache = {}
    for x, y in zip(X[o], Y[o]):
        k = (int(r.integers(len(br))), int(round(math.degrees(ang[y, x]) + r.normal(0, 7)) % 180 // 7.5) + 24 * int(r.integers(2)), int(r.integers(3)))
        if k not in cache:
            w, l = width * (.75, 1, 1.25)[k[2]], length * (.7, 1, 1.35)[k[2]]; n = int(math.hypot(w, l)) + 3; c, s = math.cos(math.radians(k[1] * 7.5)), math.sin(math.radians(k[1] * 7.5)); sx, sy = l / 160, w / 48
            cache[k] = cv2.warpAffine(br[k[0]], np.float32([[c * sx, -s * sy, n / 2 - c * sx * 80 + s * sy * 24], [s * sx, c * sy, n / 2 - s * sx * 80 - c * sy * 24]]), (n, n), flags=cv2.INTER_AREA)
        m = cache[k]; n = m.shape[0]; x0, y0 = x - n // 2, y - n // 2; a, b, c, d = max(0, x0), max(0, y0), min(W, x0 + n), min(H, y0 + n); m = m[b - y0:d - y0, a - x0:c - x0]
        col = rb[y, x] * (1 + r.normal(0, jit)) + r.normal(0, jit * .22, 3); q = (m * opa)[..., None]; can[b:d, a:c] += (col.astype(np.float32) - can[b:d, a:c]) * q; hgt[b:d, a:c] += (m - hgt[b:d, a:c]) * m * .8
def paint(src, dst, slug):
    p = cv2.resize(cv2.imread(src, cv2.IMREAD_UNCHANGED), (W, H), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255; a = p[..., 3:]; c = p[..., :3]
    sub = cv2.resize(cv2.imread(src[:-4] + '.mask.png', cv2.IMREAD_UNCHANGED), (W, H), interpolation=cv2.INTER_AREA)[..., 3].astype(np.float32) / 255
    bg, st, r, n, n2 = backdrop(slug); hor = HORIZON.get(slug, 730); yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    lum = lambda i: i @ np.array([.114, .587, .299], np.float32)
    # floor: the render's light and shadow, in the backdrop's colours
    fl = ramp(np.clip(lum(c) * 1.25 + .1 + (n2 - .5) * .35, 0, 1), st) * .8 + c * .2; glow_ = np.clip(cv2.cvtColor(c, cv2.COLOR_BGR2HSV)[..., 1:2] - .75, 0, 1) * lum(c)[..., None]; fl += glow_ * c
    # subject: values kept, colour pulled towards the school's copper, most in the shadows
    l = lum(c); warm = ramp(np.clip(l * 1.02, 0, 1), [(0, '#160a07'), (.25, '#4c2a1c'), (.5, '#94694c'), (.75, '#d2ae88'), (1, '#fff3da')]); hs = cv2.cvtColor(c, cv2.COLOR_BGR2HSV); lit = np.clip((hs[..., 1] - .5) * 3, 0, 1) * np.clip((hs[..., 2] - .8) * 5, 0, 1)
    k = (.55 - .25 * np.clip(l * 1.6, 0, 1)) * (1 - lit); sc = c * (1 - k[..., None]) + warm * k[..., None]; sc = np.clip(sc, 0, 1)
    form = blur(l * sub, 16) / (blur(sub, 16) + 1e-3); gain = np.clip(.62 + (form - .16) * 2.1 + (n - .5) * .5, .45, 1.28); side = np.clip(1.08 - (xx / W - .35) * .35 - (yy / H - .3) * .35, .6, 1.15); sc = np.clip(sc * (1 + (gain * side * 1.34 - 1) * (1 - lit))[..., None], 0, 1.3); sc = sc / (1 + .2 * sc * sc)   # stronger light and shadow than the render
    sc = sc * (1 + lit * ((fbm(r, W, H, 9, 4) - .5) * 1.7 + .04))[..., None]   # fire and lamps flicker instead of being flat
    sc = sc * (1 - .14 * (1 - lit[..., None])) + hexc(st[2][1]) * .14 * (1 - lit[..., None]) * np.clip(1 - l * 2, 0, 1)[..., None] * .8   # the sky's colour in the shadows
    img = (fl * a + bg * (1 - a)); halo = blur(sub, 40)[..., None]; img = img * (1 + .12 * halo * (yy < hor)[..., None]); lost = np.clip((n2 - .42) * 3, 0, 1) * np.clip((yy - hor + 210) / 260, 0, 1) * .5   # mist takes the feet
    q = (sub * (1 - lost))[..., None]; img = sc * q + img * (1 - q)
    hot = lit[..., None] * c * sub[..., None]; img = 1 - (1 - np.clip(img, 0, 1)) * (1 - np.clip(blur(hot, 9) * .6 + blur(hot, 34) * .9, 0, .9)); img = np.clip(img, 0, 1).astype(np.float32)
    # painting
    br = brushes(r); S = (sub > .6).astype(np.float32); far, near = field(img, r, 9), field(img, r, 3.2)
    can = ramp(np.clip(.5 + (n - .5) * .5, 0, 1), st) * .9; hgt = np.zeros((H, W), np.float32)
    lay(can, hgt, img, far, r, br, 50, 170, jit=.07); lay(can, hgt, img, far, r, br, 26, 100, None, .05, jit=.07); lay(can, hgt, img, far, r, br, 14, 60, None, .09, jit=.06)
    back = can * .68 + kuwahara(np.clip(blur(can, 1.6), 0, 1), 5) * .32   # quieter than the subject
    lay(can, hgt, img, near, r, br, 13, 44, S, None, jit=.07); lay(can, hgt, img, near, r, br, 7.5, 28, S, .06, .6, .08); lay(can, hgt, img, near, r, br, 4.4, 18, S, .11, .6, .07)
    det = kuwahara(img, 3.4); m = np.clip(blur(np.clip(sub * (1 - lost * .7), 0, 1), 1.3) * 1.5 - .25 + (n2 - .5) * .25, 0, 1)[..., None]; m = np.maximum(m * (sub[..., None] > .02), 0); can = can * m + back * (1 - m)   # edges firm, broken here and there
    det = det; w = (np.clip(cv2.erode(sub, np.ones((3, 3))), 0, 1) * .42)[..., None]; out = can * (1 - w) + det * w   # some of the drawing shows through
    gl = np.clip(hot.max(-1), 0, 1)[..., None]; out = out * (1 - gl * .6) + img * gl * .6
    h = blur(hgt, .7); rel = np.roll(h, 1, 0) + np.roll(h, 1, 1) - np.roll(h, -1, 0) - np.roll(h, -1, 1); out = out * (1 - np.clip(rel, -.8, .8)[..., None] * .16)   # light on the ridges of the paint
    for _ in range(14):   # embers
        x, y = int(r.uniform(0, W)), int(r.triangular(120, 520, hor))
        if S[y, x] < .5: cv2.ellipse(out, (x, y), (int(r.integers(2, 5)), 1), float(r.uniform(-70, 20)), 0, 360, tuple(float(v) for v in hexc('#ffce8a')), -1, cv2.LINE_AA)
    out = np.clip(out, 0, 1); out = np.clip(out + (out - blur(out, 1.4)) * .3, 0, 1); out = out * out * (3 - 2 * out) * .3 + out * .7
    vig = 1 - .36 * np.clip((np.abs(xx / W - .5) * 1.5) ** 3 + (np.abs(yy / H - .42) * 1.25) ** 3.2, 0, 1); out = out * vig[..., None]
    cv2.imwrite(dst, cv2.resize((np.clip(out, 0, 1) * 255).astype(np.uint8), (500, 840), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82])
if __name__ == '__main__':
    src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
    for f in sorted(f for f in glob.glob(src + '/*.png') if not f.endswith('.mask.png')):
        k = os.path.basename(f)[:-4]
        if len(sys.argv) < 4 or k in sys.argv[3:]: paint(f, f'{out}/{k}.webp', k); print(k, flush=True)
