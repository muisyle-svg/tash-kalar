"""The metal title plate and text panel laid over every painted Mekari card. python frame.py <out.png> (transparent, 750 x 1260); convert to img/mekari/frame.webp at 500 x 840.
Card units here: 250 x 420 as on the printed cards, y down."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
import kit
reset()
metal('plate', '#f3efe6', '#d3cabb', '#ffffff', .6, .1, .12, 7); metal('trim', '#b98343', '#6d4522', '#ffe3ae', .34, .9)
def X(x): return (x - 125) / 100
def Z(y): return (210 - y) / 100
def poly(p, d, y0, mat, bev): slab([(X(x), Z(y)) for x, y in reversed(p)] if True else p, d, (0, y0, 0), mat=mat, bevel=bev)
def cham(x0, y0, x1, y1, c): return [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]
# title plate with pipes above and below and the medallion for the rank
poly(cham(24, 14, 243, 49, 6), .1, .05, 'trim', .02); poly(cham(30, 18, 238, 45, 4), .1, .0, 'plate', .012)
for x in (233,): [cyl((X(x), -.1, Z(y)), (X(x), .02, Z(y)), .022, 'trim', .018, .006, 12) for y in (23, 40)]
gear((X(27), .02, Z(31.5)), .27, 14, .12, 'trim', (0, 6, 0), 'dark', 0); cyl((X(27), -.13, Z(31.5)), (X(27), .1, Z(31.5)), .205, 'trim', None, .025, 48); cyl((X(27), -.16, Z(31.5)), (X(27), .1, Z(31.5)), .172, 'plate', None, .015, 48)
# text panel
T = 291
poly(cham(12, T, 238, 410, 10), .1, .06, 'trim', .025); poly(cham(18, T + 6, 232, 404, 7), .1, .0, 'plate', .015)
for x, y in ((22, T + 9), (228, T + 9), (22, 400), (228, 400)):
    gear((X(x), -.03, Z(y)), .115, 9, .08, 'trim', (0, 10, 0), 'dark', 0); cyl((X(x), -.12, Z(y)), (X(x), 0, Z(y)), .05, 'dark', .04, .01, 6)
for y in (T + 1, 409): [cyl((X(x), -.05, Z(y)), (X(x), .02, Z(y)), .02, 'trim', .016, .005, 10) for x in (60, 92, 158, 190)]; poly(cham(108, y - 6, 142, y + 6, 4), .12, -.0, 'trim', .02)
s = bpy.context.scene; c = bpy.data.cameras.new('c'); o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); s.camera = o; c.type = 'ORTHO'; c.sensor_fit = 'HORIZONTAL'; c.ortho_scale = 2.5; o.location = (0, -5, 0); o.rotation_euler = (math.pi / 2, 0, 0)
w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = lin('#e6d8c4'); w.node_tree.nodes['Background'].inputs[1].default_value = .95
for loc, e, col in (((-2.5, -3, 3.5), 210, '#fff6ea'), ((2.5, -2, -2.5), 40, '#ffd0a8')):
    a = bpy.data.lights.new('a', 'AREA'); a.size = 1.2; a.energy = e; a.color = lin(col)[:3]; q = bpy.data.objects.new('a', a); q.location = loc; q.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); bpy.context.collection.objects.link(q)
render(os.path.abspath(sys.argv[1]), 32)
