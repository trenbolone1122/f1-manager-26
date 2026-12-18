"""
suspension_geom.py — Aerodynamic carbon-fibre F1 double-wishbone suspension arms,
front pushrods, steering track rods, rear pullrods, shrouded rear driveshaft/lower-rear
beams, and CNC titanium rod-end clevises.

Rig contract:
  - Parent empty: `Suspension` at world origin (0, 0, 0).
  - Every arm is an individual mesh object named `Arm_<corner>_<part>`:
      Front (FL/FR): UpperFront, UpperRear, Pushrod, TrackRod, LowerFront, LowerRear
      Rear  (RL/RR): UpperFront, UpperRear, Pullrod, LowerFront, Driveshaft
  - Each arm's object origin sits at its exact INBOARD (chassis/gearbox) pickup
    in car coordinates, with zero rotation and unit positive scale (1, 1, 1),
    so the game engine can aim each arm smoothly toward the moving wheel upright.
  - Supports lod in (0, 1, 2) with identical node names.
"""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix


def _car_to_bl(x, y, z):
    """Car frame (x=left, y=up, z=forward) -> Blender frame (x, -z, y)."""
    return Vector((x, -z, y))


def _set_smooth(bm, sharp_angle_deg=40.0):
    for f in bm.faces:
        f.smooth = True
    thresh = math.radians(sharp_angle_deg)
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > thresh]
    if edges:
        bmesh.ops.split_edges(bm, edges=edges)


# ---------------------------------------------------------------------------
# Suspension Arm Specifications (Left side, +X; Right side mirrors x -> -x)
#
# Optional `p_mid` gives the exact curve point at t = 0.5 (converted to a
# quadratic Bezier control point so the arm centreline passes directly through
# p_in at t=0, p_mid at t=0.5, and p_out at t=1.0).
# ---------------------------------------------------------------------------
FRONT_ARMS_LEFT = [
    {
        'part': 'UpperFront',
        'p_in':  (0.160, 0.5238, 1.8376),
        'p_out': (0.594, 0.5129, 1.8177),
        'chord_in': 0.084, 'chord_out': 0.080,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': 6.1, 'section': 'airfoil',
    },
    {
        'part': 'UpperRear',
        'p_in':  (0.205, 0.4514, 1.4143),
        'p_out': (0.592, 0.5090, 1.7866),
        'chord_in': 0.132, 'chord_out': 0.098,
        'thick_in': 0.022, 'thick_out': 0.020,
        'pitch_deg': 5.5, 'section': 'airfoil',
    },
    {
        'part': 'Pushrod',
        'p_in':  (0.174, 0.5538, 1.6748),
        'p_out': (0.588, 0.3811, 1.7883),
        'chord_in': 0.062, 'chord_out': 0.058,
        'thick_in': 0.019, 'thick_out': 0.018,
        'pitch_deg': 5.5, 'section': 'airfoil',
    },
    {
        'part': 'TrackRod',
        'p_in':  (0.156, 0.3476, 1.8886),
        'p_out': (0.592, 0.3405, 1.8798),
        'chord_in': 0.080, 'chord_out': 0.076,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': 6.5, 'section': 'airfoil',
    },
    {
        'part': 'LowerFront',
        'p_in':  (0.161, 0.3302, 1.7865),
        'p_out': (0.594, 0.3229, 1.7679),
        'chord_in': 0.085, 'chord_out': 0.080,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': 6.0, 'section': 'airfoil',
    },
    {
        'part': 'LowerRear',
        'p_in':  (0.214, 0.3128, 1.3520),
        'p_mid': (0.402, 0.3058, 1.5340),
        'p_out': (0.590, 0.3245, 1.7660),
        'chord_in': 0.140, 'chord_out': 0.118,
        'thick_in': 0.020, 'thick_out': 0.020,
        'pitch_deg': 3.5, 'section': 'airfoil',
    },
]

REAR_ARMS_LEFT = [
    {
        'part': 'UpperFront',
        'p_in':  (0.240, 0.4679, -1.3064),
        'p_out': (0.506, 0.5098, -1.6542),
        'chord_in': 0.114, 'chord_out': 0.104,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': -0.5, 'section': 'airfoil',
    },
    {
        'part': 'UpperRear',
        'p_in':  (0.115, 0.5030, -1.7768),
        'p_out': (0.506, 0.5117, -1.6743),
        'chord_in': 0.106, 'chord_out': 0.100,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': 1.0, 'section': 'airfoil',
    },
    {
        'part': 'Pullrod',
        'p_in':  (0.205, 0.3081, -1.2523),
        'p_out': (0.506, 0.4653, -1.5856),
        'chord_in': 0.058, 'chord_out': 0.055,
        'thick_in': 0.017, 'thick_out': 0.016,
        'pitch_deg': 0.0, 'section': 'airfoil',
    },
    {
        'part': 'LowerFront',
        'p_in':  (0.220, 0.2856, -1.1835),
        'p_out': (0.506, 0.3160, -1.4804),
        'chord_in': 0.102, 'chord_out': 0.096,
        'thick_in': 0.021, 'thick_out': 0.020,
        'pitch_deg': -0.8, 'section': 'airfoil',
    },
    {
        # Integrated rear lower-rear wishbone + driveshaft + toe-link cambered carbon aero fairing
        'part': 'Driveshaft',
        'p_in':  (0.155, 0.3320, -1.6548),
        'p_out': (0.506, 0.3692, -1.6723),
        'chord_in': 0.214, 'chord_out': 0.214,
        'thick_in': 0.0606, 'thick_out': 0.0606,
        'pitch_deg': -5.6, 'camber': -0.0072, 'section': 'airfoil',
    },
]


def _airfoil_loop(chord, thick, pitch_rad, n_pts=18, section='airfoil', camber=0.0):
    """
    Generate a closed 2D streamlined aero section [(dz_car, dy_car), ...]
    centered at (0, 0) in the streamwise YZ plane, rotated by pitch_rad
    (+pitch raises leading edge +Z, -pitch raises trailing edge -Z), with
    optional negative/positive mid-chord camber.
    """
    c_p = math.cos(pitch_rad)
    s_p = math.sin(pitch_rad)
    half_c = 0.5 * chord
    half_t = 0.5 * thick

    pts = []
    for k in range(n_pts):
        ang = 2.0 * math.pi * k / n_pts
        # x_n in [0..1]: 0 at leading edge (+half_c), 1 at trailing edge (-half_c)
        x_n = 0.5 * (1.0 - math.cos(ang))
        sgn = 1.0 if math.sin(ang) >= 0.0 else -1.0
        # Classic symmetric NACA 4-digit thickness distribution (max at 30% chord)
        yt = 5.0 * (
            0.2969 * math.sqrt(max(x_n, 0.0))
            - 0.1260 * x_n
            - 0.3516 * (x_n ** 2)
            + 0.2843 * (x_n ** 3)
            - 0.1015 * (x_n ** 4)
        )
        # Parabolic mean camber line (zero at LE/TE, peak `camber` at mid-chord)
        yc = camber * 4.0 * x_n * (1.0 - x_n)
        norm_t = 0.5946 if camber != 0.0 else 0.505
        s_z = half_c - x_n * chord
        s_y = yc + sgn * half_t * (yt / norm_t)
        dz = s_z * c_p - s_y * s_p
        dy = s_z * s_p + s_y * c_p
        pts.append((dz, dy))
    return pts


def _eval_centerline(p0, p1, p_mid, t):
    """Evaluate linear or exact-midpoint quadratic Bezier curve at parameter t in [0..1]."""
    if p_mid is None:
        return (
            p0[0] + t * (p1[0] - p0[0]),
            p0[1] + t * (p1[1] - p0[1]),
            p0[2] + t * (p1[2] - p0[2]),
        )
    # Control point pc so B(0.5) = 0.25*p0 + 0.5*pc + 0.25*p1 == p_mid
    u = 1.0 - t
    out = []
    for a, b, m in zip(p0, p1, p_mid):
        c = 2.0 * m - 0.5 * (a + b)
        out.append(u * u * a + 2.0 * u * t * c + t * t * b)
    return tuple(out)


def build_arm_object(name, spec, side_sign, mat_carbon, mat_titanium, lod=0):
    """
    Build one suspension arm mesh (`Arm_<corner>_<part>`) with its Blender object
    origin at the exact INBOARD chassis pickup, unit positive scale, zero rotation.
    Material slot 0: carbon (aero shroud), Material slot 1: titanium (CNC end collars/joints).
    """
    pin = spec['p_in']
    pout = spec['p_out']
    pmid_raw = spec.get('p_mid')

    p0 = (side_sign * pin[0], pin[1], pin[2])
    p1 = (side_sign * pout[0], pout[1], pout[2])
    pm = (side_sign * pmid_raw[0], pmid_raw[1], pmid_raw[2]) if pmid_raw else None

    arm_len = math.sqrt((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2 + (p1[2] - p0[2]) ** 2)

    n_prof = {0: 24, 1: 8, 2: 6}[lod]
    pitch_rad = math.radians(spec['pitch_deg'])
    is_driveshaft = (spec['part'] == 'Driveshaft')

    # Spanwise stations t in [0..1] along arm centreline.
    # Full aerodynamic chord along [0.04..0.96], smooth subtle chamfered titanium end cuffs!
    if lod == 0:
        stations = [
            (0.000, 0.72 if is_driveshaft else 0.55, 0.88 if is_driveshaft else 0.80),
            (0.030, 0.94, 0.96),
            (0.080, 1.00, 1.00),
            (0.200, 1.00, 1.00),
            (0.350, 1.00, 1.00),
            (0.500, 1.00, 1.00),
            (0.650, 1.00, 1.00),
            (0.800, 1.00, 1.00),
            (0.920, 1.00, 1.00),
            (0.970, 0.94, 0.96),
            (1.000, 0.72 if is_driveshaft else 0.55, 0.88 if is_driveshaft else 0.80),
        ]
    elif lod == 1:
        stations = [
            (0.000, 0.70, 0.85),
            (0.080, 1.00, 1.00),
            (0.500, 1.00, 1.00),
            (0.920, 1.00, 1.00),
            (1.000, 0.70, 0.85),
        ]
    else:
        stations = [
            (0.000, 0.85, 0.90),
            (0.500, 1.00, 1.00),
            (1.000, 0.85, 0.90),
        ]

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    rings = []
    for t, cs, ts in stations:
        px, py, pz = _eval_centerline(p0, p1, pm, t)
        cx, cy, cz = px - p0[0], py - p0[1], pz - p0[2]
        chord = (spec['chord_in'] + t * (spec['chord_out'] - spec['chord_in'])) * cs
        thick = (spec['thick_in'] + t * (spec['thick_out'] - spec['thick_in'])) * ts
        loop2d = _airfoil_loop(
            chord, thick, pitch_rad, n_pts=n_prof,
            section=spec.get('section', 'airfoil'),
            camber=spec.get('camber', 0.0) * ts,
        )
        ring = []
        for dz_l, dy_l in loop2d:
            ring.append(bm.verts.new(_car_to_bl(cx, cy + dy_l, cz + dz_l)))
        rings.append(ring)

    # Loft aero carbon shroud tube
    n_st = len(rings)
    for i in range(n_st - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        u0 = stations[i][0] * arm_len * 3.0
        u1 = stations[i + 1][0] * arm_len * 3.0
        # First & last narrow end collars get titanium CNC material slot (1) at LOD0
        mat_idx = 1 if (lod == 0 and (i == 0 or i == n_st - 2)) else 0
        for k in range(n_prof):
            kn = (k + 1) % n_prof
            f = bm.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
            f.smooth = True
            f.material_index = mat_idx
            for lp, uv in zip(f.loops, ((u0, k / n_prof), (u1, k / n_prof), (u1, (k + 1) / n_prof), (u0, (k + 1) / n_prof))):
                lp[uv_layer].uv = uv

    # End caps
    cap_mat = 1 if lod == 0 else 0
    f0 = bm.faces.new(rings[0][::-1])
    f1 = bm.faces.new(rings[-1])
    for fc in (f0, f1):
        fc.smooth = False
        fc.material_index = cap_mat
        for lp in fc.loops:
            lp[uv_layer].uv = (0.5, 0.5)

    # Compact CNC titanium spherical-bearing rod-end bosses at LOD0 (tucked cleanly flush inside rod ends!)
    if lod == 0 and not is_driveshaft:
        for end_t in (0.0, 1.0):
            px, py, pz = _eval_centerline(p0, p1, pm, end_t)
            pos_bl = _car_to_bl(px - p0[0], py - p0[1], pz - p0[2])
            res = bmesh.ops.create_cone(
                bm, cap_ends=True, cap_tris=False, segments=10,
                radius1=0.0085, radius2=0.0085, depth=0.012
            )
            verts_b = res['verts']
            bmesh.ops.transform(bm, matrix=Matrix.Translation(pos_bl), verts=verts_b)
            vset = set(verts_b)
            for f in bm.faces:
                if f.verts[0] in vset:
                    f.smooth = True
                    f.material_index = 1
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=42.0)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = _car_to_bl(*p0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    obj.data.materials.append(mat_carbon)
    obj.data.materials.append(mat_titanium)
    return obj


def build_all_suspension(mat_carbon, mat_titanium, lod=0):
    """
    Create the `Suspension` empty and all 22 individual `Arm_<corner>_<part>` objects
    (6 front arms x 2 sides + 5 rear arms x 2 sides), parented cleanly under `Suspension`.
    Returns (susp_empty, dict_of_arm_objects).
    """
    susp_empty = bpy.data.objects.new('Suspension', None)
    susp_empty.empty_display_type = 'PLAIN_AXES'
    susp_empty.empty_display_size = 0.15
    susp_empty.location = (0.0, 0.0, 0.0)
    bpy.context.collection.objects.link(susp_empty)

    arms = {}
    for corner, side_sign, specs in [
        ('FL', +1, FRONT_ARMS_LEFT),
        ('FR', -1, FRONT_ARMS_LEFT),
        ('RL', +1, REAR_ARMS_LEFT),
        ('RR', -1, REAR_ARMS_LEFT),
    ]:
        for sp in specs:
            arm_name = f"Arm_{corner}_{sp['part']}"
            obj = build_arm_object(arm_name, sp, side_sign, mat_carbon, mat_titanium, lod=lod)
            obj.parent = susp_empty
            arms[arm_name] = obj

    return susp_empty, arms
