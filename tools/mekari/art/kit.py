"""Modelling kit for the painted Mekari cards: worn metal materials, machine parts, lights, camera and render (Blender's bpy).
stage(lift) raises the floor for low subjects. x = right, y = away from the viewer, z = up, floor at z = 0. The card shows about x -1.8..1.8; the title plate starts at z 3.2."""
import bpy, math, random, contextlib
from mathutils import Matrix, Vector, Euler, noise
W, H = 750, 1260
STACK = [Matrix.Identity(4)]
MATS = {}

@contextlib.contextmanager
def at(loc=(0, 0, 0), rot=(0, 0, 0), s=1):
    """Everything made inside is moved, turned (degrees) and scaled."""
    m = Matrix.Translation(loc) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
    sc = s if isinstance(s, (tuple, list)) else (s, s, s)
    STACK.append(STACK[-1] @ m @ Matrix.Diagonal((*sc, 1))); yield; STACK.pop()

# ---- materials
def lin(h): return tuple(((int(h[i:i+2], 16) / 255 + .055) / 1.055) ** 2.4 if int(h[i:i+2], 16) > 10 else int(h[i:i+2], 16) / 3295 for i in (1, 3, 5)) + (1,)
def metal(name, base, dark, edge, rough=.38, metallic=1, bump=.25, scale=5):
    """Base colour with stained patches, bright worn edges and grime in the corners."""
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; l = m.node_tree.links; b = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord')
    no = n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = scale; no.inputs['Detail'].default_value = 9; no.inputs['Roughness'].default_value = .68
    l.new(n.new('ShaderNodeNewGeometry').outputs['Position'], no.inputs['Vector'])
    r = n.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = .36; r.color_ramp.elements[1].position = .62
    r.color_ramp.elements[0].color = lin(dark); r.color_ramp.elements[1].color = lin(base); l.new(no.outputs[0], r.inputs[0])
    bv = n.new('ShaderNodeBevel'); bv.samples = 4; bv.inputs['Radius'].default_value = .035
    ge = n.new('ShaderNodeNewGeometry'); dt = n.new('ShaderNodeVectorMath'); dt.operation = 'DOT_PRODUCT'
    l.new(bv.outputs[0], dt.inputs[0]); l.new(ge.outputs['Normal'], dt.inputs[1])
    er = n.new('ShaderNodeMapRange'); er.inputs['From Min'].default_value = .985; er.inputs['From Max'].default_value = .86; l.new(dt.outputs['Value'], er.inputs['Value'])
    mu = n.new('ShaderNodeMath'); mu.operation = 'MULTIPLY'; l.new(er.outputs[0], mu.inputs[0]); l.new(no.outputs[0], mu.inputs[1]); mu2 = n.new('ShaderNodeMath'); mu2.operation = 'MULTIPLY'; mu2.use_clamp = True; mu2.inputs[1].default_value = 1.1; l.new(mu.outputs[0], mu2.inputs[0])
    mx = n.new('ShaderNodeMix'); mx.data_type = 'RGBA'
    for i in mx.inputs:
        if i.type == 'RGBA' and i.name == 'B': i.default_value = lin(edge)
    ca = [i for i in mx.inputs if i.type == 'RGBA' and i.name == 'A'][0]; co = [o for o in mx.outputs if o.type == 'RGBA'][0]
    l.new(r.outputs[0], ca); l.new(mu2.outputs[0], mx.inputs[0])
    ao = n.new('ShaderNodeAmbientOcclusion'); ao.samples = 4; ao.inputs['Distance'].default_value = .22
    ar = n.new('ShaderNodeMapRange'); ar.inputs['From Min'].default_value = .25; ar.inputs['From Max'].default_value = .85; ar.inputs['To Min'].default_value = .12; l.new(ao.outputs['AO'], ar.inputs['Value'])
    mg = n.new('ShaderNodeMix'); mg.data_type = 'RGBA'; mg.blend_type = 'MULTIPLY'; mg.inputs[0].default_value = 1
    a2 = [i for i in mg.inputs if i.type == 'RGBA' and i.name == 'A'][0]; b2 = [i for i in mg.inputs if i.type == 'RGBA' and i.name == 'B'][0]; o2 = [o for o in mg.outputs if o.type == 'RGBA'][0]
    l.new(co, a2); l.new(ar.outputs[0], b2); l.new(o2, b.inputs['Base Color'])
    rr = n.new('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = min(1, rough + .4); rr.inputs['To Max'].default_value = rough + .08; rr.inputs['From Min'].default_value = .35; rr.inputs['From Max'].default_value = .65
    l.new(no.outputs[0], rr.inputs['Value']); l.new(rr.outputs[0], b.inputs['Roughness'])
    b.inputs['Metallic'].default_value = metallic
    bu = n.new('ShaderNodeBump'); bu.inputs['Strength'].default_value = bump; bu.inputs['Distance'].default_value = .03; l.new(no.outputs[0], bu.inputs['Height']); l.new(bu.outputs[0], b.inputs['Normal'])
    MATS[name] = m; return m
def glow(name, col, power=9):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0, 0, 0, 1); b.inputs['Emission Color'].default_value = lin(col); b.inputs['Emission Strength'].default_value = power; MATS[name] = m; return m
def mats():
    metal('steel', '#8f9895', '#4c4a47', '#e9ece6'); metal('dark', '#47494a', '#231f1d', '#a9a79c', .45); metal('brass', '#d79a41', '#7c4a1c', '#ffe2a0', .3)
    metal('copper', '#c26a3a', '#5d2c1a', '#ffbe8a', .34); metal('red', '#a62c1c', '#5a1711', '#d8b79a', .42, .35); metal('rust', '#7d4526', '#3a2015', '#c98b58', .7, .6, .6)
    metal('bone', '#d9c8a0', '#8a7350', '#fff3d4', .5, 0, .5); metal('wood', '#80502a', '#43260f', '#b98350', .65, 0, .5, 9); metal('rubber', '#2b2725', '#171412', '#5c534b', .7, 0); metal('stone', '#8d8375', '#4e463d', '#cbbfa9', .85, 0, .9, 4)
    metal('cloth', '#8a2318', '#43100c', '#b8452e', .85, 0, .3); metal('teal', '#3c8a82', '#1d4644', '#a8d8c8', .45, .5)
    glow('amber', '#ffa21c', 1); glow('fire', '#ff5a08', 1); glow('white', '#ffb838', 1.15); glow('cyan', '#5cf0e2', 1.05); glow('cyanlow', '#20a8a0', .8)

# ---- parts
def add(o, mat, smooth=True, bevel=0, seg=3):
    """Into the scene with the current transform (baked in, so bevels keep their size)."""
    bpy.context.collection.objects.link(o); me = o.data; me.transform(STACK[-1])
    if STACK[-1].determinant() < 0: me.flip_normals()
    if o.type == 'MESH':
        me.materials.append(MATS[mat])
        for p in me.polygons: p.use_smooth = smooth
        me.set_sharp_from_angle(angle=math.radians(38))
        if bevel:
            b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = seg; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(38); b.harden_normals = True
    return o
def mesh(v, f, mat, bevel=0, smooth=True):
    me = bpy.data.meshes.new('m'); me.from_pydata(v, [], f); me.update(); return add(bpy.data.objects.new('m', me), mat, smooth, bevel)
def box(loc, size, mat='steel', rot=(0, 0, 0), bevel=.035, taper=1):
    """taper: size of the top relative to the bottom."""
    x, y, z = [q / 2 for q in size]; t = taper if isinstance(taper, tuple) else (taper, taper)
    v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x*t[0], -y*t[1], z), (x*t[0], -y*t[1], z), (x*t[0], y*t[1], z), (-x*t[0], y*t[1], z)]
    with at(loc, rot): return mesh(v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat, bevel)
def lathe(prof, loc=(0, 0, 0), rot=(0, 0, 0), mat='steel', n=48, bevel=0, s=1):
    """Turned shape: [(radius, height), ...] round the z axis."""
    v = []; f = []; k = len(prof)
    for i in range(n):
        a = 2 * math.pi * i / n; v += [(r * math.cos(a), r * math.sin(a), z) for r, z in prof]
    for i in range(n):
        for j in range(k - 1): a, b = i * k + j, ((i + 1) % n) * k + j; f.append((a, b, b + 1, a + 1))
    if prof[0][0] > 0: f.append(tuple(i * k for i in reversed(range(n))))
    if prof[-1][0] > 0: f.append(tuple(i * k + k - 1 for i in range(n)))
    with at(loc, rot, s): return mesh(v, f, mat, bevel)
def aim(a, b):
    a, b = Vector(a), Vector(b); return a, (b - a).to_track_quat('Z', 'Y').to_euler(), (b - a).length
def turned(a, b, prof, mat='steel', n=32):
    """Lathe between two points; heights in the profile run 0..1."""
    p, e, L = aim(a, b); return lathe([(r, z * L) for r, z in prof], p, [math.degrees(q) for q in e], mat, n)
def cyl(a, b, r, mat='steel', r2=None, bevel=.02, n=32):
    r2 = r if r2 is None else r2; p, e, L = aim(a, b); q = min(bevel, L * .3, r * .5)
    return lathe([(r - q, 0), (r, q), (r2, L - q), (r2 - q, L)], p, [math.degrees(x) for x in e], mat, n)
def ball(loc, r, mat='steel', s=(1, 1, 1), rot=(0, 0, 0), cut=None):
    """Sphere; cut = only from this height up (-1..1)."""
    lo = -math.pi / 2 if cut is None else math.asin(cut); P = [(max(0, r * math.cos(lo + (math.pi / 2 - lo) * i / 20)), r * math.sin(lo + (math.pi / 2 - lo) * i / 20)) for i in range(21)]
    P[-1] = (0, r)
    if cut is None: P[0] = (0, -r)
    return lathe(P, loc, rot, mat, 40, s=s)
def ring(loc, R, r, mat='brass', rot=(0, 0, 0), s=(1, 1, 1)):
    P = [(R + r * math.cos(a), r * math.sin(a)) for a in [2 * math.pi * i / 14 for i in range(15)]]
    n, k, v, f = 48, 14, [], []
    for i in range(n):
        a = 2 * math.pi * i / n; v += [(q * math.cos(a), q * math.sin(a), z) for q, z in P[:14]]
    for i in range(n):
        for j in range(k): f.append((i * k + j, ((i + 1) % n) * k + j, ((i + 1) % n) * k + (j + 1) % k, i * k + (j + 1) % k))
    with at(loc, rot, s): return mesh(v, f, mat)
def tube(pts, r, mat='copper', smooth=True, r2=None):
    c = bpy.data.curves.new('c', 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = 5; c.use_fill_caps = True
    s = c.splines.new('NURBS' if smooth else 'POLY'); s.points.add(len(pts) - 1)
    for i, p in enumerate(pts): s.points[i].co = (*(STACK[-1] @ Vector(p)), 1); s.points[i].radius = 1 if r2 is None else 1 + (r2 / r - 1) * i / (len(pts) - 1)
    if smooth: s.use_endpoint_u = True; s.order_u = 4; c.resolution_u = 12
    c.bevel_depth = r * STACK[-1].median_scale
    o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); c.materials.append(MATS[mat]); return o
def slab(pts, depth, loc=(0, 0, 0), rot=(0, 0, 0), mat='steel', bevel=.03, s=1):
    """Outline in the x-z plane (counter-clockwise, seen from the front) with a thickness."""
    n = len(pts); v = [(x, -depth / 2, z) for x, z in pts] + [(x, depth / 2, z) for x, z in pts]
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    with at(loc, rot, s): return mesh(v, f, mat, bevel)
def gear(loc, r, n=12, depth=.12, mat='brass', rot=(0, 0, 0), hub='dark', spokes=5):
    """Faces the viewer; rot turns it."""
    v, f = [], []; o = []; 
    for i in range(n):
        for k, q in ((-.30, .84), (-.17, 1), (.17, 1), (.30, .84)):
            a = 2 * math.pi * (i + k) / n; o.append((r * q * math.cos(a), r * q * math.sin(a)))
    N = len(o); inn = [(x * .62 / math.hypot(x, z) * r, z * .62 / math.hypot(x, z) * r) for x, z in o]
    for y in (-depth / 2, depth / 2):
        v += [(x, y, z) for x, z in o] + [(x, y, z) for x, z in inn]
    for i in range(N):
        j = (i + 1) % N; f += [(i, j, N + j, N + i), (2*N + j, 2*N + i, 3*N + i, 3*N + j), (j, i, 2*N + i, 2*N + j), (N + i, N + j, 3*N + j, 3*N + i)]
    with at(loc, rot):
        mesh(v, f, mat, .012 * min(1, r * 3))
        for i in range(spokes):
            a = 2 * math.pi * i / spokes; box((math.cos(a) * r * .4, 0, math.sin(a) * r * .4), (r * .52, depth * .6, r * .16), mat, (0, -math.degrees(a), 0), .01)
        cyl((0, -depth * .7, 0), (0, depth * .7, 0), r * .24, mat); cyl((0, -depth * .95, 0), (0, depth * .5, 0), r * .12, hub)
def bolts(pts, r=.035, mat='brass', d=(0, -1, 0)):
    for p in pts:
        q = Vector(p); cyl(q - Vector(d) * r * .5, q + Vector(d) * r * .8, r, mat, r * .75, .008, 6)
def ringbolts(loc, R, n, r=.03, mat='brass', rot=(0, 0, 0)):
    with at(loc, rot): bolts([(R * math.cos(2 * math.pi * i / n), 0, R * math.sin(2 * math.pi * i / n)) for i in range(n)], r, mat)
def lens(loc, r, col='amber', rot=(0, 0, 0), rim='brass', brow=0):
    """Lit round eye in a socket, facing the viewer. brow = side (-1 left, 1 right) of an angry lid."""
    with at(loc, rot):
        ring((0, 0, 0), r * 1.15, r * .28, rim, (90, 0, 0)); cyl((0, .1 * r, 0), (0, r * .9, 0), r * 1.1, 'dark'); ball((0, .36 * r, 0), r * .64, col, (1, .5, 1)); ring((0, -.02 * r, 0), r * .8, r * .1, 'dark', (90, 0, 0))
        if brow: slab([(-1.35*r, .15*r), (1.35*r, .15*r), (1.1*r, 1.3*r), (-1.1*r, 1.3*r)], r * .9, (0, -r * .12, r * .12), (0, brow * -20, 0), 'dark', r * .12)
def joint(p, r, mat='brass', d=(0, 1, 0)):
    v = Vector(d).normalized(); p = Vector(p); cyl(p - v * r * .95, p + v * r * .95, r, mat, None, r * .2); cyl(p - v * r * 1.12, p + v * r * 1.12, r * .5, 'dark')
def limb(a, b, c, r=.13, mat='steel', cap='brass', piston=True, d=(0, 1, 0)):
    """Shoulder-elbow-hand (or hip-knee-foot) with a sleeve, a rod and a piston on each half."""
    a, b, c = Vector(a), Vector(b), Vector(c)
    turned(a, b, [(r*.6, 0), (r*.95, .08), (r*1.05, .3), (r*.85, .62), (r*.6, .66), (r*.55, 1)], mat)
    turned(b, c, [(r*.55, 0), (r*.75, .1), (r*1.15, .28), (r*1.05, .55), (r*.8, .84), (r*.95, .87), (r*.95, .95), (r*.5, 1)], mat)
    turned(b, c, [(r*1.0, .82), (r*1.08, .84), (r*1.08, .9), (r*1.0, .92)], cap); turned(a, b, [(r*.95, .53), (r*1.02, .55), (r*1.0, .61), (r*.9, .63)], cap)
    joint(b, r * .85, cap, d); joint(a, r * .9, cap, d)
    if piston:
        q = Vector((0, -r * 1.25, 0)); cyl(a.lerp(b, .25) + q, a.lerp(b, .7) + q, r * .24, cap); cyl(a.lerp(b, .6) + q, b + q * .8, r * .13, 'steel')
def claw(p, d, r=.13, mat='steel', n=3, open_=35):
    """Hand of curved fingers reaching along d."""
    q, e, _ = aim(p, Vector(p) + Vector(d))
    with at(q, [math.degrees(x) for x in e]):
        cyl((0, 0, -r*.3), (0, 0, r*.7), r * .85, 'brass')
        for i in range(n):
            with at((0, 0, r*.5), (0, 0, 360 * i / n + 20)):
                k = math.sin(math.radians(open_)) * r
                tube([(r*.5, 0, 0), (r*.8 + k, 0, r*.8), (r*.9 + k, 0, r*1.7), (r*.25 + k * .4, 0, r*2.5)], r * .3, mat, True, r * .12); ball((r*.75 + k * .8, 0, r*.75), r*.34, 'brass')
def fist(p, d, r=.15, mat='steel'):
    q, e, _ = aim(p, Vector(p) + Vector(d))
    with at(q, [math.degrees(x) for x in e]):
        box((0, 0, r*.7), (r*1.5, r*1.5, r*1.3), mat, bevel=r*.25)
        for i in range(4): box(((i - 1.5) * r*.4, -r*.75, r*.75), (r*.34, r*.4, r*.95), 'brass', bevel=r*.12)
def boot(p, s=1, mat='steel', yaw=0):
    with at(p, (0, 0, yaw), s):
        box((0, -.09, .07), (.3, .52, .14), mat, bevel=.05); box((0, .02, .19), (.25, .28, .18), mat, bevel=.05, taper=.75); box((0, -.27, .09), (.31, .16, .15), 'brass', bevel=.05); cyl((0, 0, .2), (0, 0, .34), .1, 'dark')
def chain(pts, r=.05, mat='steel'):
    """Links along a smooth curve through the points."""
    P = [Vector(p) for p in pts]; out = []
    for i in range(len(P) - 1):
        a, b, c, d = P[max(0, i-1)], P[i], P[i+1], P[min(len(P)-1, i+2)]
        for k in range(30):
            t = k / 30; out.append(.5 * ((2*b) + (c-a)*t + (2*a-5*b+4*c-d)*t*t + (-a+3*b-3*c+d)*t*t*t))
    out.append(P[-1]); step = r * 2.05; last = out[0]; acc = 0; k = 0
    for q in out[1:]:
        if (q - last).length >= step:
            e = (q - last).to_track_quat('X', 'Z').to_euler(); m = (q + last) / 2
            with at(m, [math.degrees(x) for x in e]): ring((0, 0, 0), r * .82, r * .27, mat, (90 * (k % 2) + 20, 0, 0), (1.55, 1, 1))
            last = q; k += 1
def hook(p, r=.2, mat='steel', rot=(0, 0, 0)):
    with at(p, rot): tube([(0, 0, 0), (0, 0, -r), (r*.1, 0, -r*1.7), (r, 0, -r*2.2), (r*1.8, 0, -r*1.5), (r*1.6, 0, -r*.7)], r * .28, mat, True, r * .06); ring((0, 0, r*.15), r*.3, r*.13, 'brass', (90, 0, 0))
def crate(loc, s, rot=(0, 0, 0)):
    with at(loc, rot):
        h = s / 2; box((0, 0, 0), (s*.94, s*.94, s*.94), 'wood', bevel=.01)
        for a in (0, 90, 180, 270):
            with at(rot=(0, 0, a)):
                for x in (-1, 1): box((x*h*.86, -h, 0), (s*.14, s*.07, s), 'dark', bevel=.01); box((0, -h, x*h*.86), (s, s*.07, s*.14), 'dark', bevel=.01)
                box((0, -h*.97, 0), (s*1.15, s*.05, s*.12), 'wood', (0, 45, 0), .01); bolts([(x*h*.86, -h*1.08, z*h*.86) for x in (-1, 1) for z in (-1, 1)], s*.035)
        for x in (-.3, 0, .3): box((x*s, 0, h*.96), (s*.28, s*.9, s*.05), 'wood', bevel=.01)
def rock(loc, r, seed=0, mat='stone', s=(1, 1, 1)):
    import bmesh
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=4, radius=r)
    for v in bm.verts:
        c = v.co / r; q = noise.cell_vector(c * 1.6 + Vector((seed, 0, 0))); v.co *= 1 + .28 * noise.noise(c * 1.4 + Vector((seed, 3, 1))) + .1 * noise.noise(c * 4 + Vector((seed, 0, 5))) + .05 * q.x
    me = bpy.data.meshes.new('r'); bm.to_mesh(me); bm.free()
    with at(loc, s=s): return add(bpy.data.objects.new('r', me), mat, False)
def wheel(loc, r, w=.16, rot=(0, 0, 0), tyre='rubber', spokes=6):
    with at(loc, rot):
        cyl((0, -w/2, 0), (0, w/2, 0), r, tyre, None, .03); cyl((0, -w*.56, 0), (0, 0, 0), r*.78, 'dark'); ring((0, -w*.56, 0), r*.76, r*.07, 'brass', (90, 0, 0))
        for i in range(spokes): a = math.pi * 2 * i / spokes; cyl((0, -w*.6, 0), (math.cos(a)*r*.74, -w*.6, math.sin(a)*r*.74), r*.07, 'steel')
        cyl((0, -w*.8, 0), (0, 0, 0), r*.24, 'brass')
def tracks(loc, L, r, w=.3, yaw=0):
    """Caterpillar track, long side along x."""
    with at(loc, (0, 0, yaw)):
        n = 30; per = 2 * L + 2 * math.pi * r
        for i in range(n):
            d = per * i / n
            if d < L: p, a = (-L/2 + d, r), 0
            elif d < L + math.pi*r: t = (d - L) / r; p, a = (L/2 + r*math.sin(t), r*math.cos(t)), math.degrees(t)
            elif d < 2*L + math.pi*r: p, a = (L/2 - (d - L - math.pi*r), -r), 180
            else: t = (d - 2*L - math.pi*r) / r; p, a = (-L/2 - r*math.sin(t), -r*math.cos(t)), 180 + math.degrees(t)
            box((p[0], 0, p[1] + r), (per / n * .82, w, .06), 'dark', (0, a, 0), .012)
        k = max(3, round(L / r / 1.4) + 1)
        for i in range(k): wheel((-L/2 + L*i/(k-1), -w*.12, r), r*.84, w*.75, (0, i*17, 0), 'steel', 5)
def arc(a, b, seed=0, r=.022, mat='cyan', wob=.16, fork=True):
    """Lightning."""
    R = random.Random(seed); a, b = Vector(a), Vector(b); n = 11; L = (b - a).length
    P = [a.lerp(b, i / n) + (Vector([R.uniform(-1, 1) for _ in range(3)]) * wob * L * .5 if 0 < i < n else Vector()) for i in range(n + 1)]
    tube(P, r, mat, False, r * .4)
    if fork: q = P[5]; arc(q, q + Vector((R.uniform(-1, 1), 0, R.uniform(-1, 1))) * L * .35, seed + 9, r * .5, mat, wob, False)
def lamp(loc, col, power, r=.1):
    l = bpy.data.lights.new('p', 'POINT'); l.energy = power; l.color = lin(col)[:3]; l.shadow_soft_size = r; o = bpy.data.objects.new('p', l); o.location = STACK[-1] @ Vector(loc); bpy.context.collection.objects.link(o)

# ---- bodies
def helm(kind, loc, s=1, rot=(0, 0, 0), eye='amber', mat='brass'):
    with at(loc, rot, s):
        if kind == 'visor':   # knight: tall helm with a cross slit
            lathe([(.2, -.26), (.25, -.1), (.255, .1), (.2, .27), (.09, .38), (0, .4)], mat=mat); box((0, -.235, .05), (.36, .06, .055), eye, bevel=.01); box((0, -.27, -.09), (.05, .06, .3), 'steel', bevel=.01); box((0, -.25, .115), (.44, .1, .05), 'steel', bevel=.015); box((0, -.25, -.0), (.44, .1, .03), 'steel', bevel=.01)
            for x in (-.1, .1): bolts([(x, -.225, -.1), (x*1.1, -.215, -.18)], .018, 'dark')
            slab([(-.03, .3), (.03, .3), (.05, .55), (-.05, .55)], .45, (0, .02, -.06), mat='steel'); 
        elif kind == 'grill':  # jailer: bucket with bars
            lathe([(.25, -.25), (.28, -.2), (.27, .12), (.18, .27), (0, .31)], mat=mat); box((0, -.2, -.02), (.38, .16, .26), 'dark', bevel=.03)
            for x in (-.14, -.07, 0, .07, .14): cyl((x, -.31, -.17), (x, -.31, .13), .018, 'steel')
            for z in (-.17, .13): box((0, -.29, z), (.44, .08, .05), 'steel', bevel=.015)
            for x in (-.09, .09): ball((x, -.27, 0), .042, eye)
        elif kind == 'goggle':  # worker: round head, two lenses
            ball((0, 0, 0), .27, mat, (1, 1, 1.05)); ring((0, 0, .02), .272, .03, 'dark')
            for x in (-.115, .115): lens((x, -.27, .02), .085, eye, brow=1 if x > 0 else -1)
            box((0, -.22, -.16), (.2, .14, .1), 'dark', bevel=.02); cyl((.27, 0, .02), (.35, 0, .02), .09, 'steel'); cyl((-.27, 0, .02), (-.35, 0, .02), .09, 'steel')
            for i in range(4): box((-.06 + i*.04, -.3, -.16), (.018, .02, .07), 'steel', bevel=.004)
        elif kind == 'marshal':  # officer: peaked cap shape and crest
            lathe([(.19, -.26), (.24, -.12), (.25, .06), (.23, .12)], mat=mat); lathe([(.27, .1), (.29, .14), (.27, .2), (.2, .3), (0, .34)], mat='steel'); box((0, -.24, .11), (.46, .2, .035), 'steel', (14, 0, 0), .015)
            box((0, -.225, .02), (.34, .06, .05), eye, bevel=.01); box((0, -.24, -.12), (.13, .1, .2), 'steel', bevel=.03, taper=.7)
            for i in range(11): t = i / 10; a = math.radians(-50 + 190 * t); box((0, -math.cos(a)*.34 + .02, math.sin(a)*.34 + .1), (.07, .1, .17), 'cloth', (90 - math.degrees(a) , 0, 0), .02)
def humanoid(hip=(0, 0, 1.15), chest=(0, 0, 1.75), feet=((-.38, -.05, 0), (.38, -.05, 0)), knees=None, hands=((-.9, -.2, 1.2), (.9, -.2, 1.2)), elbows=None, w=.5, bulk=1, mat='steel', cap='brass', r=.13, pad=.27, legr=.16, toe=(-18, 18), core=None):
    """Machine body. Points: hip, chest, feet, knees, hands, elbows (left first as seen by the viewer)."""
    hip, chest = Vector(hip), Vector(chest); sh = [chest + Vector((x * w, 0, .16)) for x in (-1, 1)]; tilt = math.degrees(math.atan2(chest.x - hip.x, chest.z - hip.z)); lean = -math.degrees(math.atan2(-(chest.y - hip.y), chest.z - hip.z)) * -1
    with at(chest, (lean, tilt, 0), bulk):
        lathe([(.2, -.46), (.3, -.38), (.42, -.1), (.47, .1), (.42, .27), (.26, .38), (.16, .4)], mat=mat, s=(w/.5, .74, 1))
        slab([(-.33, -.02), (0, -.12), (.33, -.02), (.36, .2), (.2, .31), (-.2, .31), (-.36, .2)], .1, (0, -.33, .02), (-8, 0, 0), cap, .03, (w/.5, 1, 1))
        ring((0, 0, .4), .2, .05, cap)
        for z in (-.2, -.29, -.38): ring((0, 0, z), .345 + (z + .2) * .75, .025, cap, s=(w/.5, .76, 1))
        bolts([(x * w/.5, -.4, z) for x, z in ((-.27, .2), (.27, .2), (-.25, .06), (.25, .06))], .026, 'dark')
        if core: lens((0, -.42, .1), .15, core)
    turned(hip, chest, [(.17, 0), (.15, .2), (.19, .4), (.15, .5), (.2, .7)], 'dark')
    lathe([(.16, -.14), (.27, -.08), (.3, .06), (.24, .14)], hip, mat=mat, s=(1.05 * w/.5, .85, 1)); ring(hip + Vector((0, 0, .1)), .27, .035, cap, s=(w/.5, .85, 1)); slab([(-.13, .08), (-.09, -.25), (0, -.32), (.09, -.25), (.13, .08)], .07, hip + Vector((0, -.27, -.02)), (6, 0, 0), cap)
    for i, x in enumerate((-1, 1)):
        h = hip + Vector((x * .2 * w/.5, 0, -.06)); f = Vector(feet[i]); a = f + Vector((0, 0, .26)); k = Vector(knees[i]) if knees else h.lerp(a, .5) + Vector((x * .07, -.13, .02))
        limb(h, k, a, legr, mat, cap, True); ball(k + Vector((0, -legr*.8, .03)), legr*.95, cap, (1, .6, 1.15)); boot(f, legr/.16 * 1.0, mat, toe[i])
        s = sh[i]; g = Vector(hands[i]); e = Vector(elbows[i]) if elbows else s.lerp(g, .5) + Vector((x * .16, .06, -.1))
        limb(s, e, g, r, mat, cap)
        if pad:
            out = (90 - 38, 0, 0); ball(s + Vector((x*.05, 0, .03)), pad, mat, (1, 1, .95), (0, x*32, 0), -.15); 
            with at(s + Vector((x*.05, 0, .03)), (0, x*32, 0)): ring((0, 0, -.04), pad*1.0, .03, cap); ring((0, 0, pad*.62), pad*.76, .02, cap); ball((0, 0, pad*.92), pad*.2, cap); [bolts([(pad*.98*math.cos(q), pad*.98*math.sin(q), pad*.2)], .022, cap, (math.cos(q), math.sin(q), .2)) for q in [math.radians(200 + i*28) for i in range(6)]]
    return sh

# ---- stage and render
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); MATS.clear(); mats()
def stage(lift=0, cam_z=1.35, key='#ffe2b8', rim='#ffa765', rim2='#9fb0a0', floor=True):
    s = bpy.context.scene; c = bpy.data.cameras.new('c'); o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); s.camera = o
    o.location = (0, -11, cam_z); o.rotation_euler = (math.pi / 2, 0, 0); c.sensor_fit = 'HORIZONTAL'; c.sensor_width = 36; c.lens = 36 * 11 / 3.6; c.shift_y = (.86 - lift - cam_z) / 3.6
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; n = w.node_tree.nodes; l = w.node_tree.links; bg = n['Background']
    tc = n.new('ShaderNodeTexCoord'); no = n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = 2.2; no.inputs['Detail'].default_value = 5; l.new(tc.outputs['Generated'], no.inputs['Vector'])
    r = n.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = .38; r.color_ramp.elements[0].color = lin('#1c0f0a'); r.color_ramp.elements[1].position = .7; r.color_ramp.elements[1].color = lin('#e0a468'); l.new(no.outputs[0], r.inputs[0]); l.new(r.outputs[0], bg.inputs['Color']); bg.inputs['Strength'].default_value = .55
    def area(loc, to, size, e, col):
        a = bpy.data.lights.new('a', 'AREA'); a.size = size; a.energy = e; a.color = lin(col)[:3]; q = bpy.data.objects.new('a', a); q.location = loc; q.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); bpy.context.collection.objects.link(q)
    area((-4.2, -5, 5.6), (0, 0, 1.4), 2.8, 1150, key); area((4.4, 3, 3.6), (0, 0, 1.4), 2.4, 420, rim); area((-4.2, 3.4, 3), (0, 0, 1.5), 2.2, 170, rim2); area((2.5, -7, 1.5), (0, 0, 1.2), 4, 130, '#d8b090')
    if floor:
        m = bpy.data.materials.new('floor'); m.use_nodes = True; n = m.node_tree.nodes; l = m.node_tree.links; b = n['Principled BSDF']; g = n.new('ShaderNodeNewGeometry'); sx = n.new('ShaderNodeSeparateXYZ'); l.new(g.outputs['Position'], sx.inputs[0])
        no = n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = 2.5; no.inputs['Detail'].default_value = 10; l.new(g.outputs['Position'], no.inputs['Vector'])
        ra = n.new('ShaderNodeValToRGB'); ra.color_ramp.elements[0].position = .35; ra.color_ramp.elements[1].position = .7; ra.color_ramp.elements[0].color = lin('#33251c'); ra.color_ramp.elements[1].color = lin('#6e5340'); l.new(no.outputs[0], ra.inputs[0]); l.new(ra.outputs[0], b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = .75; bu = n.new('ShaderNodeBump'); bu.inputs['Distance'].default_value = .05; bu.inputs['Strength'].default_value = .7; l.new(no.outputs[0], bu.inputs['Height']); l.new(bu.outputs[0], b.inputs['Normal'])
        al = n.new('ShaderNodeMapRange'); al.inputs['From Min'].default_value = .8; al.inputs['From Max'].default_value = 7; al.inputs['To Min'].default_value = 1; al.inputs['To Max'].default_value = 0; l.new(sx.outputs[1], al.inputs['Value']); l.new(al.outputs[0], b.inputs['Alpha']); MATS['floor'] = m
        mesh([(-12, -9, 0), (12, -9, 0), (12, 9, 0), (-12, 9, 0)], [(0, 1, 2, 3)], 'floor').name = 'floor'
def render(path, samples=96, scale=100):
    s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.samples = samples; s.cycles.use_denoising = True; s.cycles.use_adaptive_sampling = True; s.cycles.adaptive_threshold = .03; s.cycles.max_bounces = 5; s.cycles.transparent_max_bounces = 8; s.cycles.sample_clamp_indirect = 4
    s.render.resolution_x = W; s.render.resolution_y = H; s.render.resolution_percentage = scale; s.render.film_transparent = True; s.view_settings.view_transform = 'Khronos PBR Neutral'
    s.render.image_settings.file_format = 'PNG'; s.render.image_settings.color_mode = 'RGBA'; s.render.filepath = path; bpy.ops.render.render(write_still=True)
    # a second picture of the subject alone, without the floor: paint.py needs to know where it is
    f = bpy.data.objects.get('floor')
    if f: f.hide_render = True
    m = bpy.data.materials.new('mask'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Strength'].default_value = 1; bpy.context.view_layer.material_override = m
    s.cycles.samples = 6; s.cycles.use_denoising = False; s.cycles.max_bounces = 0; s.render.filepath = path[:-4] + '.mask.png'; bpy.ops.render.render(write_still=True)
