# Builds the game car body straight from the licensed CAD surface (see CREDITS.md): no re-modelling. Keeps the surface, opens the cockpit (the CAD
# closes it with a flat plate), assigns materials by region, makes three detail levels with normals carried over from
# the full-detail surface, and exports GLBs.
#   blender -b -P car_from_cad.py -- <out_dir> <car_aero.glb for the small light / mirror-glass nodes>
import bpy, bmesh, sys, os, math, time, json
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, AERO = argv[0], argv[1]
os.makedirs(OUT, exist_ok=True)
t0 = time.time()
def log(*a): print('[car]', *a, 'sec', round(time.time() - t0, 1), flush=True)

bpy.ops.wm.open_mainfile(filepath='/root/ref/parts/ref_all.blend')
ref = bpy.data.objects['REF_ALL']
scene = bpy.context.scene
def activate(o):
    for x in bpy.context.view_layer.objects: x.select_set(False)
    o.hide_set(False); o.select_set(True); bpy.context.view_layer.objects.active = o

ROLES = ['paint', 'carbon', 'carbon_matte', 'metal_dark']
COL = {'paint': (0.9, 0.32, 0.02, 1), 'carbon': (0.018, 0.018, 0.02, 1), 'carbon_matte': (0.02, 0.02, 0.022, 1), 'metal_dark': (0.08, 0.08, 0.085, 1)}
mats = {}
for r in ROLES:
    m = bpy.data.materials.new(r); m.use_nodes = True; m.use_backface_culling = True
    b = m.node_tree.nodes.get('Principled BSDF')
    if b: b.inputs['Base Color'].default_value = COL[r]; b.inputs['Roughness'].default_value = 0.4
    mats[r] = m

# ---- full-detail body: the fused body solid (0) + exhaust (4); wheels and mirror glasses are separate parts
hi = ref.copy(); hi.data = ref.data.copy(); hi.name = 'Body_hi'; scene.collection.objects.link(hi)
me = hi.data
me.materials.clear()
for r in ROLES: me.materials.append(mats[r])
bm = bmesh.new(); bm.from_mesh(me)
comp = bm.faces.layers.int.get('comp')
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[comp] not in (0, 4)], context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
log('body faces', len(bm.faces))

# Car frame: X left, Y up, Z forward. Blender frame here: (x, y, z) = (X, -Z, Y).
def cut(plane_co, plane_no, keep):
    """Cuts the faces selected by keep(centre) along a plane, so a material border there is a clean line."""
    box = [f for f in bm.faces if keep(f.calc_center_median())]
    geom = list({v for f in box for v in f.verts}) + list({e for f in box for e in f.edges}) + box
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=plane_co, plane_no=plane_no, clear_inner=False, clear_outer=False)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
FLOOR_Y, CAP_Y = 0.125, 0.576
cut((0, 0, FLOOR_Y), (0, 0, 1), lambda c: True)                                          # floor line, all round the car
rear = lambda c: c.y > 1.55 and c.z < 0.62 and abs(c.x) < 0.62                            # around the diffuser
cut((0, 1.72, 0), (0, 1, 0), rear); cut((0, 0, 0.46), (0, 0, 1), rear); cut((0.50, 0, 0), (1, 0, 0), rear); cut((-0.50, 0, 0), (1, 0, 0), rear)
cut((0, 0, 1.005), (0, 0, 1), lambda c: abs(c.x) < 0.2 and -0.02 < c.y < 0.36 and c.z > 0.9)   # under the camera pod
bm.faces.ensure_lookup_table(); bm.faces.index_update()

# ---- open the cockpit: the CAD closes the opening with a flat plate at CAP_Y; take the plate out and clear the
# hidden surfaces that sat under it, so the opening has one clean outline with nothing ragged inside
cap = [f for f in bm.faces if f.normal.z > 0.9 and abs(f.calc_center_median().z - CAP_Y) < 0.004 and abs(f.calc_center_median().x) < 0.36 and -1.0 < f.calc_center_median().y < 0.15]
cap_area = sum(f.calc_area() for f in cap); capset = set(cap)
# outline of the plate = its own outer edges (the plate is not welded to the rim everywhere, so read it from the plate)
pts = {}
for f in cap:
    for e in f.edges:
        if sum(1 for lf in e.link_faces if lf in capset) == 1:
            for v in e.verts: pts[(round(v.co.x, 4), round(-v.co.y, 4))] = 1          # car frame (x, z)
cx = sum(p[0] for p in pts) / len(pts); cz = sum(p[1] for p in pts) / len(pts)
loop = sorted(pts, key=lambda p: math.atan2(p[1] - cz, p[0] - cx))                   # the outline is convex: order by angle
def turn(a, b, c): return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
convex = all(turn(loop[i - 2], loop[i - 1], loop[i]) > -1e-6 for i in range(len(loop)))
log('cockpit plate: faces', len(cap), 'area m2', round(cap_area, 3), 'outline points', len(loop), 'convex', convex)
if not convex or len(loop) < 8: raise SystemExit('cockpit outline is not a clean convex loop')
xs = [p[0] for p in loop]; zs = [p[1] for p in loop]
bmesh.ops.delete(bm, geom=cap, context='FACES')
def in_loop(x, z, grow=0.0):
    """True when (x, z) lies inside the outline (grown outward by grow metres)."""
    for i in range(len(loop)):
        a, b = loop[i - 1], loop[i]; ex, ez = b[0] - a[0], b[1] - a[1]; L = math.hypot(ex, ez)
        if ((x - a[0]) * -ez + (z - a[1]) * ex) / L < -grow: return False
    return True
# cut the hidden surfaces along every wall of the opening, then remove what lies inside it below the plate level
SHELL_Y = 0.14
PAD_Z, PAD_TOP = 0.31, 0.632       # the CAD lays solid side pads in the opening; forward of the headrest they leave no room for arms
near = lambda c: abs(c.x) < max(xs) + 0.06 and min(zs) - 0.06 < -c.y < max(zs) + 0.06 and SHELL_Y - 0.02 < c.z < 0.76
cut((0, 0, CAP_Y - 0.0015), (0, 0, 1), near); cut((0, 0, SHELL_Y + 0.004), (0, 0, 1), near); cut((0, -PAD_Z, 0), (0, 1, 0), near)
for i in range(len(loop)):
    a, b = loop[i - 1], loop[i]
    cut((a[0], -a[1], 0), (-(b[1] - a[1]), -(b[0] - a[0]), 0), near)
bm.faces.ensure_lookup_table()
hidden = []
for f in bm.faces:
    c = f.calc_center_median()
    if SHELL_Y + 0.004 < c.z < CAP_Y - 0.0015 and in_loop(c.x, -c.y, -0.0005): hidden.append(f)
    elif CAP_Y - 0.0015 <= c.z < PAD_TOP and -c.y > PAD_Z and in_loop(c.x, -c.y, -0.003): hidden.append(f)   # side pads forward of the headrest
hid_area = sum(f.calc_area() for f in hidden)
bmesh.ops.delete(bm, geom=hidden, context='FACES')
bm.faces.ensure_lookup_table(); bm.faces.index_update(); bm.edges.ensure_lookup_table()
log('hidden surfaces and forward side pads removed: faces', len(hidden), 'area m2', round(hid_area, 3))
# the opening outline for whoever builds the interior (car frame, metres)
TUN_X, TUN_Y0, TUN_Y1, TUN_Z, RIM_Y = 0.17, 0.28, 0.56, 1.22, 0.6195
json.dump({'note': 'car frame, metres: +X left, +Y up, +Z forward', 'y': CAP_Y, 'shell_floor_y': SHELL_Y, 'x': [min(xs), max(xs)], 'z': [min(zs), max(zs)],
           'outline_xz': [list(p) for p in loop], 'deck_y': 0.621,
           'headrest': {'z': [min(zs), PAD_Z], 'inner_half_width': 0.16, 'top_y': 0.73, 'note': 'padded surround kept from the body, open below y'},
           'footwell': {'half_width': TUN_X, 'y': [TUN_Y0, TUN_Y1], 'z_end': TUN_Z}}, open(os.path.join(OUT, 'cockpit_opening.json'), 'w'), indent=1)
log('opening x', round(min(xs), 3), round(max(xs), 3), 'z', round(min(zs), 3), round(max(zs), 3))

# ---- materials by region
k = len(bm.faces)
cen = np.array([f.calc_center_median()[:] for f in bm.faces], np.float32); nor = np.array([f.normal[:] for f in bm.faces], np.float32)
area = np.array([f.calc_area() for f in bm.faces], np.float32); cp = np.array([f[comp] for f in bm.faces], np.int32)
X = np.abs(cen[:, 0]); Y = cen[:, 2]; Z = -cen[:, 1]
tree = BVHTree.FromBMesh(bm)
idx = np.zeros(k, np.int32)                                                               # paint
# suspension arms: thin blades inside the arm zones (the body next to them is thick)
zone = ((Z > 1.26) & (Z < 2.18) & (X > 0.12) & (Y > 0.13)) | ((Z > -2.05) & (Z < -1.12) & (X > 0.09) & (X < 0.535) & (Y > 0.13) & (Y < 0.62))
thin = np.zeros(k, bool)
c50, s50 = math.cos(math.radians(50)), math.sin(math.radians(50))
for i in np.nonzero(zone)[0]:
    f = bm.faces[i]; n = f.normal; c = f.calc_center_median() - n * 1e-3
    t = n.orthogonal().normalized(); b = n.cross(t)
    best = 9.0
    for d in (-n, -n * c50 + t * s50, -n * c50 - t * s50, -n * c50 + b * s50, -n * c50 - b * s50):
        h = tree.ray_cast(c, d, 0.5)
        if h[0] is not None and h[3] < best: best = h[3]
    thin[i] = best < 0.045
for _ in range(2):                                                                        # remove speckles: follow the neighbours
    new = thin.copy()
    for i in np.nonzero(zone)[0]:
        nb = [lf.index for e in bm.faces[i].edges for lf in e.link_faces if lf.index != i]
        if nb:
            s = sum(thin[j] for j in nb)
            if s == len(nb): new[i] = True
            elif s == 0: new[i] = False
    thin = new
tcam = (Y > 1.005) & (X < 0.13) & (Z > -0.28) & (Z < -0.07)
# the camera pod: follow the surface from its top; when the pod is its own island this gives its true edge
bm.faces.ensure_lookup_table()
box = np.nonzero(tcam)[0]; seed = int(box[np.argmax(Y[box])]); seen = {seed}; stack = [seed]
while stack and len(seen) < 40000:
    for e in bm.faces[stack.pop()].edges:
        for lf in e.link_faces:
            if lf.index not in seen: seen.add(lf.index); stack.append(lf.index)
isl = np.fromiter(seen, np.int64)
if len(seen) < 40000 and float(area[isl].sum()) < 0.5:
    tcam = np.zeros(k, bool); tcam[isl] = True
log('camera pod: island faces', len(seen), 'area m2', round(float(area[isl].sum()), 3), 'used island', len(seen) < 40000 and float(area[isl].sum()) < 0.5)
idx[(zone & thin) | tcam] = 1
idx[(Z <= -1.72) & (Y <= 0.46) & (X <= 0.50)] = 2                                         # diffuser and crash structure
# cockpit surround: the headrest padding (whole block) and the rim walls of the opening. Chosen by position inside the
# opening outline, whose planes were cut into the surface above, so every border is a clean line.
inside = np.zeros(k, bool)
for i in np.nonzero((Z > min(zs) - 0.02) & (Z < max(zs) + 0.02) & (X < max(xs) + 0.02) & (Y > CAP_Y - 0.002) & (Y < 0.745))[0]:
    if not in_loop(float(cen[i, 0]), float(Z[i]), 0.0008): continue
    if Z[i] < PAD_Z + 0.002 or (Y[i] < 0.66 and abs(nor[i, 2]) < 0.5): inside[i] = True
idx[inside] = 2
idx[Y <= FLOOR_Y + 1e-4] = 2                                                              # floor and plank
idx[cp == 4] = 3                                                                          # exhaust
for f in bm.faces: f.material_index = int(idx[f.index])
log('area per role m2', dict(zip(ROLES, [round(float(area[idx == i].sum()), 2) for i in range(4)])), 'recess wall m2', round(float(area[inside].sum()), 3))
bm.to_mesh(me); me.update()
n = len(me.polygons)

# ---- cockpit shell: closes the opened cockpit so nothing shows through. A wall straight down from every edge of the
# opening outline, a floor, a rim strip up to the deck where the side pads were, and a footwell tunnel running forward
# under the chassis top to the pedals. The detailed interior (liner, seat, padding) sits inside it.
sb = bmesh.new()
ccx, ccz = sum(xs) / len(xs), sum(zs) / len(zs)
def face(pts, toward):
    """pts and toward in the car frame (x, y, z); the face is turned to look toward that direction."""
    f = sb.faces.new([sb.verts.new((p[0], -p[2], p[1])) for p in pts]); f.normal_update()
    if f.normal.dot(Vector((toward[0], -toward[2], toward[1]))) < 0: f.normal_flip()
def wall(a, b, y0, y1, inset=0.0):
    ex, ez = b[0] - a[0], b[1] - a[1]; L = math.hypot(ex, ez); nx, nz = -ez / L, ex / L
    mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    if nx * (ccx - mx) + nz * (ccz - mz) < 0: nx, nz = -nx, -nz
    a = (a[0] + nx * inset, a[1] + nz * inset); b = (b[0] + nx * inset, b[1] + nz * inset)
    face([(a[0], y1, a[1]), (b[0], y1, b[1]), (b[0], y0, b[1]), (a[0], y0, a[1])], (nx, 0, nz))
is_mouth = lambda p: abs(p[0]) <= TUN_X + 1e-6 and p[1] > 0.74
for i in range(len(loop)):
    a, b = loop[i - 1], loop[i]
    if is_mouth(a) and is_mouth(b): wall(a, b, SHELL_Y, TUN_Y0); wall(a, b, TUN_Y1, CAP_Y)      # the footwell opens here
    else: wall(a, b, SHELL_Y, CAP_Y)
    lo, hi_ = (a, b) if a[1] <= b[1] else (b, a)                                                # rim strip forward of the headrest
    if hi_[1] > PAD_Z + 1e-4:
        if lo[1] < PAD_Z: t = (PAD_Z - lo[1]) / (hi_[1] - lo[1]); lo = (lo[0] + (hi_[0] - lo[0]) * t, PAD_Z)
        wall(lo, hi_, CAP_Y, RIM_Y, 0.001)
face([(x, SHELL_Y, z) for x, z in loop], (0, 1, 0))
def x_at(zq, side):                                                                             # outline half-width at a station
    best = None
    for i in range(len(loop)):
        a, b = loop[i - 1], loop[i]
        if (a[1] - zq) * (b[1] - zq) <= 0 and a[1] != b[1] and (a[0] + b[0]) * side > 0:
            x = a[0] + (b[0] - a[0]) * (zq - a[1]) / (b[1] - a[1])
            if best is None or abs(x) > abs(best): best = x
    return best
for side in (1, -1):                                                                            # front face of the headrest pads where the cut was made
    xo = x_at(PAD_Z, side)
    face([(side * 0.16, CAP_Y, PAD_Z), (xo, CAP_Y, PAD_Z), (xo, 0.6215, PAD_Z), (side * 0.16, 0.6215, PAD_Z)], (0, 0, 1))
mouth = sorted([p for p in loop if is_mouth(p)], key=lambda p: p[0])
x0, x1 = mouth[0][0], mouth[-1][0]
for xw, zw, sgn in ((x0, mouth[0][1], 1), (x1, mouth[-1][1], -1)):
    face([(xw, TUN_Y0, zw), (xw, TUN_Y0, TUN_Z), (xw, TUN_Y1, TUN_Z), (xw, TUN_Y1, zw)], (sgn, 0, 0))
face([(x0, TUN_Y0, TUN_Z), (x1, TUN_Y0, TUN_Z), (x1, TUN_Y1, TUN_Z), (x0, TUN_Y1, TUN_Z)], (0, 0, -1))
face([(x, TUN_Y0, z) for x, z in mouth] + [(x1, TUN_Y0, TUN_Z), (x0, TUN_Y0, TUN_Z)], (0, 1, 0))
face([(x, TUN_Y1, z) for x, z in mouth] + [(x1, TUN_Y1, TUN_Z), (x0, TUN_Y1, TUN_Z)], (0, -1, 0))
bmesh.ops.triangulate(sb, faces=sb.faces[:])
log('footwell mouth points', len(mouth), 'x', round(x0, 3), round(x1, 3), 'from z', round(mouth[0][1], 3))
shell_me = bpy.data.meshes.new('Cockpit_Shell'); sb.to_mesh(shell_me); sb.free(); bm.free()
shell_me.materials.append(mats['carbon_matte'])
shell = bpy.data.objects.new('Cockpit_Shell', shell_me); scene.collection.objects.link(shell)
shell_me.polygons.foreach_set('use_smooth', np.ones(len(shell_me.polygons), bool)); shell_me.set_sharp_from_angle(angle=math.radians(40))
log('cockpit shell faces', len(shell_me.polygons))

# vertices on a material border or on the opening edge are kept by the reduction, so those lines stay clean
mi = np.empty(n, np.int32); me.polygons.foreach_get('material_index', mi)
lt = np.empty(n * 3, np.int32); me.polygons.foreach_get('vertices', lt); lt = lt.reshape(n, 3)
nv = len(me.vertices); vmin = np.full(nv, 99, np.int32); vmax = np.full(nv, -1, np.int32)
for c in range(3): np.minimum.at(vmin, lt[:, c], mi); np.maximum.at(vmax, lt[:, c], mi)
co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(nv, 3)
edge = (np.abs(co[:, 2] - CAP_Y) < 0.004) & (np.abs(co[:, 0]) < 0.40) & (co[:, 1] > -1.05) & (co[:, 1] < 0.2)
edge |= (np.abs(co[:, 1] + PAD_Z) < 0.002) & (np.abs(co[:, 0]) < 0.30) & (co[:, 2] > CAP_Y - 0.01) & (co[:, 2] < 0.75)   # headrest pad cut
free = np.nonzero((vmin == vmax) & ~edge)[0].tolist()
vg = hi.vertex_groups.new(name='reduce'); vg.add(free, 1.0, 'REPLACE')
log('kept verts', nv - len(free))

def smooth(mesh, angle):
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    mesh.set_sharp_from_angle(angle=math.radians(angle)); mesh.update()
smooth(me, 32)

# ---- the small nodes the game drives: rain lights and mirror glasses (already fitted to the same surface)
before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=AERO)
KEEP = ('MirrorGlass_L', 'MirrorGlass_R', 'Light_Rain', 'Light_Endplate_L', 'Light_Endplate_R')
small = []
for o in [o for o in bpy.data.objects if o not in before]:
    if o.name in KEEP and o.type == 'MESH':
        w = o.matrix_world.copy(); o.parent = None; o.matrix_world = w; small.append(o)
for o in [o for o in bpy.data.objects if o not in before and o not in small]: bpy.data.objects.remove(o, do_unlink=True)
log('small nodes', [o.name for o in small])

def clean_attrs(mesh):
    for a in list(mesh.attributes):
        if a.name == 'comp':
            try: mesh.attributes.remove(a)
            except Exception: pass
    while mesh.color_attributes: mesh.color_attributes.remove(mesh.color_attributes[0])

def export(body, path, extra):
    for x in bpy.context.view_layer.objects: x.select_set(False)
    body.select_set(True)
    for o in extra: o.select_set(True)
    bpy.context.view_layer.objects.active = body
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_normals=True, export_apply=False, export_materials='EXPORT', export_animations=False)
    try: bpy.ops.export_scene.gltf(export_vertex_color='NONE', **kw)
    except TypeError: bpy.ops.export_scene.gltf(**kw)
    log('wrote', path, os.path.getsize(path) // 1024, 'KB')

# ---- detail levels. Normals of the first two come from the full-detail surface, so shading stays that of the CAD.
LEVELS = [('car_body.glb', 180000, True, small + [shell]), ('car_body_lod1.glb', 45000, True, small + [shell]), ('car_body_lod2.glb', 9000, False, small)]
for fname, target, fine, extra in LEVELS:
    o = hi.copy(); o.data = hi.data.copy(); o.name = 'Body_shell'; o.data.name = 'Body_shell'; scene.collection.objects.link(o)
    activate(o)
    d = o.modifiers.new('dec', 'DECIMATE'); d.decimate_type = 'COLLAPSE'; d.ratio = min(1.0, target / n); d.use_collapse_triangulate = True
    if fine: d.vertex_group = 'reduce'
    bpy.ops.object.modifier_apply(modifier='dec')
    smooth(o.data, 34)
    if fine:
        t = o.modifiers.new('nt', 'DATA_TRANSFER'); t.object = hi; t.use_loop_data = True; t.data_types_loops = {'CUSTOM_NORMAL'}; t.loop_mapping = 'POLYINTERP_NEAREST'
        bpy.ops.object.modifier_apply(modifier='nt')
    clean_attrs(o.data)
    log(fname, 'tris', len(o.data.polygons))
    export(o, os.path.join(OUT, fname), extra)
    o.name = 'Body_done_' + fname; o.data.name = 'Body_done_' + fname
log('done')
