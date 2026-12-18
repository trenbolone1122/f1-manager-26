# Original modern FIA 8860-2018 Formula 1 full-face helmet.
# Root node named 'Helmet' placed at SPEC['helmet_centre'] so driver.js can rotate it
# cleanly for corner look-in / g-force head lean and hide it in cockpit view.
import math
import bpy, bmesh
from mathutils import Vector, Matrix
import f1
import common as C

HC = Vector(f1.SPEC['helmet_centre'])   # (0.0, 0.700, 0.120)
HR = f1.SPEC['helmet_radius']           # (0.124, 0.136, 0.160)

# Polar azimuthal UV mapping matching js/helmet.js (so team/driver helmet textures map cleanly)
P45 = math.radians(45.0)
PHMAX = math.radians(142.0)
RHO45 = 0.215
RHOK = (0.492 - RHO45) / (PHMAX - P45)


def helmet_polar_uv(th, ph):
    ph_c = C.clamp(ph, 0.0, PHMAX)
    rho = (RHO45 * ph_c / P45) if ph_c <= P45 else (RHO45 + RHOK * (ph_c - P45))
    u = 0.5 - rho * math.sin(th)
    # Blender UV v -> glTF flips to 1 - v -> matches Three.js helmet.js v = 0.5 - rho*cos(th)
    v = 0.5 + rho * math.cos(th)
    return (u, v)


def _shell_point(th, ph, inset=0.0):
    """Evaluate sculpted modern F1 helmet shell surface in helmet-local car frame (+X left, +Y up, +Z fwd)."""
    # Pitch helmet slightly forward (+5 deg) for aggressive seated sightline
    rx, ry, rz = HR
    st, ct = math.sin(th), math.cos(th)
    sp, cp = math.sin(ph), math.cos(ph)

    # Base ellipsoid
    x = rx * sp * st
    y = ry * cp
    z = rz * sp * ct

    # Smooth forward chin bar projection (ph ~ 85..135 deg, |th| < 65 deg)
    front = max(0.0, ct)
    chin_band = C.smoothstep(math.radians(78), math.radians(104), ph) * (
        1.0 - 0.35 * C.smoothstep(math.radians(125), math.radians(142), ph)
    )
    chin_ang = front ** 1.4
    z += 0.028 * chin_band * chin_ang
    y -= 0.008 * chin_band * chin_ang
    # Subtle aerodynamic V-crease along lower chin bar
    chin_v = (front ** 3.2) * C.smoothstep(math.radians(88), math.radians(118), ph)
    z += 0.007 * chin_v
    # Narrow the jaw/cheek slightly toward chin tip for sleek profile
    x *= 1.0 - 0.14 * chin_band * (front ** 1.2)

    # Slight aerodynamic brow ridge above visor (ph ~ 54..66 deg, front)
    brow = math.exp(-((ph - math.radians(60.0)) / math.radians(7.0)) ** 2) * (front ** 1.6)
    z += 0.0055 * brow

    # Subtle aero tail elongation & upper rear crown taper (modern F1 helmet silhouette)
    back = max(0.0, -ct)
    tail_band = C.smoothstep(math.radians(52), math.radians(88), ph) * (
        1.0 - C.smoothstep(math.radians(105), math.radians(136), ph)
    )
    z -= 0.015 * tail_band * (back ** 1.6)
    # Slight lower-rear neck clearance cutout for HANS collar
    neck_cut = C.smoothstep(math.radians(112), math.radians(142), ph) * (back ** 1.5)
    z += 0.012 * neck_cut
    y += 0.014 * neck_cut

    # Subtle twin crown aero channels
    crown_rib = math.exp(-((abs(th) - 0.42) / 0.18) ** 2) * math.exp(-((ph - math.radians(38)) / math.radians(22)) ** 2)
    y += 0.0028 * crown_rib

    # Bottom rim tuck-in (ph -> 142 deg)
    rim_tuck = C.smoothstep(math.radians(122), math.radians(142), ph)
    x *= 1.0 - 0.11 * rim_tuck
    z -= 0.008 * rim_tuck * front

    # Recessed eyeport step (physically inset where visor sits!)
    eye_az = 1.0 - C.smoothstep(math.radians(62), math.radians(74), abs(th))
    eye_top = C.smoothstep(math.radians(64), math.radians(69), ph)
    eye_bot = 1.0 - C.smoothstep(math.radians(95), math.radians(101), ph)
    eye_mask = eye_az * eye_top * eye_bot
    rec = 0.0065 * eye_mask + inset

    p = Vector((x, y, z))
    if abs(rec) > 1e-6 and p.length > 1e-6:
        # Push radially inward along surface normal approx
        n_approx = Vector((x / (rx * rx), y / (ry * ry), z / (rz * rz))).normalized()
        p -= n_approx * rec
    return p


def _to_local_bl(p_car_local):
    """Convert helmet-local car-frame vector to Blender-local coordinates of Helmet node."""
    return f1.V(p_car_local.x, p_car_local.y, p_car_local.z)


def _create_child_mesh(name, bm, parent, role, mat_name=None, coll=None, smooth=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = smooth
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    ob.parent = parent
    C.assign_role(ob, role, mat_name)
    return ob


def _build_shell(parent, coll):
    """Build main outer helmet shell with polar UV0, dark interior cavity, and lower rim bevel."""
    n_th = 64
    n_ph = 36
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    # Crown pole vertex
    p_top = _shell_point(0.0, 0.002)
    v_top = bm.verts.new(_to_local_bl(p_top))

    rings = []
    phs = [C.lerp(math.radians(3.5), PHMAX, i / (n_ph - 1)) for i in range(n_ph)]
    for ph in phs:
        row = []
        for j in range(n_th):
            th = -math.pi + (j / n_th) * math.tau
            p = _shell_point(th, ph)
            row.append((bm.verts.new(_to_local_bl(p)), th, ph))
        rings.append(row)

    # Crown triangle fan
    for j in range(n_th):
        j2 = (j + 1) % n_th
        v1, th1, ph1 = rings[0][j]
        v2, th2, ph2 = rings[0][j2]
        f = bm.faces.new([v_top, v2, v1])
        f.smooth = True
        th_mid = 0.5 * (th1 + th2) if abs(th2 - th1) < 1.0 else math.pi
        for lp, uv in zip(f.loops, [helmet_polar_uv(th_mid, 0.0), helmet_polar_uv(th2, ph2), helmet_polar_uv(th1, ph1)]):
            lp[uv_layer].uv = uv

    # Main quads
    for i in range(n_ph - 1):
        for j in range(n_th):
            j2 = (j + 1) % n_th
            v00, th00, ph00 = rings[i][j]
            v01, th01, ph01 = rings[i][j2]
            v11, th11, ph11 = rings[i + 1][j2]
            v10, th10, ph10 = rings[i + 1][j]
            f = bm.faces.new([v00, v01, v11, v10])
            f.smooth = True
            for lp, uv in zip(f.loops, [
                helmet_polar_uv(th00, ph00),
                helmet_polar_uv(th01, ph01),
                helmet_polar_uv(th11, ph11),
                helmet_polar_uv(th10, ph10),
            ]):
                lp[uv_layer].uv = uv

    # Close bottom opening cleanly (inward return lip + inner dome cap so underside never looks hollow)
    inner_lip = []
    for j in range(n_th):
        th = -math.pi + (j / n_th) * math.tau
        p = _shell_point(th, PHMAX, inset=0.016)
        p.y += 0.008
        inner_lip.append(bm.verts.new(_to_local_bl(p)))
    for j in range(n_th):
        j2 = (j + 1) % n_th
        f = bm.faces.new([rings[-1][j][0], rings[-1][j2][0], inner_lip[j2], inner_lip[j]])
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (0.02, 0.02)

    # Inner dark neck aperture cap
    v_bot = bm.verts.new(_to_local_bl(Vector((0.0, -0.088, 0.0))))
    for j in range(n_th):
        j2 = (j + 1) % n_th
        f = bm.faces.new([inner_lip[j], inner_lip[j2], v_bot])
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (0.02, 0.02)

    return _create_child_mesh('Helmet_Shell', bm, parent, 'helmet', coll=coll, smooth=True)


def _build_visor_and_gasket(parent, coll):
    """Build curved mirrored visor, upper Zylon brow strip, and full rubber eyeport gasket."""
    objs = []
    # Visor angular span
    th_max = math.radians(73.0)
    ph_top = math.radians(65.5)
    ph_bot = math.radians(98.5)
    nu, nv = 34, 14

    def build_patch(name, ph_a, ph_b, inset_outer, thick, role, th_lim=th_max):
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new('UVMap')
        outer_g, inner_g = [], []
        for i in range(nv + 1):
            t_v = i / nv
            ph = C.lerp(ph_a, ph_b, t_v)
            row_o, row_i = [], []
            for j in range(nu + 1):
                t_u = j / nu
                th = C.lerp(-th_lim, th_lim, t_u)
                # Subtle visor bottom curve rising slightly at temples
                edge_lift = 0.05 * ((abs(th) / th_lim) ** 2.4) * (ph - ph_a)
                ph_adj = ph - edge_lift
                p_o = _shell_point(th, ph_adj, inset=inset_outer)
                p_i = _shell_point(th, ph_adj, inset=inset_outer + thick)
                row_o.append(bm.verts.new(_to_local_bl(p_o)))
                row_i.append(bm.verts.new(_to_local_bl(p_i)))
            outer_g.append(row_o)
            inner_g.append(row_i)
        for i in range(nv):
            for j in range(nu):
                fo = bm.faces.new([outer_g[i][j], outer_g[i][j + 1], outer_g[i + 1][j + 1], outer_g[i + 1][j]])
                fo.smooth = True
                for lp, uv in zip(fo.loops, [(j / nu, i / nv), ((j + 1) / nu, i / nv), ((j + 1) / nu, (i + 1) / nv), (j / nu, (i + 1) / nv)]):
                    lp[uv_layer].uv = uv
                fi = bm.faces.new([inner_g[i][j], inner_g[i + 1][j], inner_g[i + 1][j + 1], inner_g[i][j + 1]])
                fi.smooth = True
                for lp in fi.loops:
                    lp[uv_layer].uv = (0.5, 0.5)
        # Perimeter bevel thickness
        for j in range(nu):
            bm.faces.new([outer_g[0][j], inner_g[0][j], inner_g[0][j + 1], outer_g[0][j + 1]]).smooth = True
            bm.faces.new([outer_g[nv][j], outer_g[nv][j + 1], inner_g[nv][j + 1], inner_g[nv][j]]).smooth = True
        for i in range(nv):
            bm.faces.new([outer_g[i][0], outer_g[i + 1][0], inner_g[i + 1][0], inner_g[i][0]]).smooth = True
            bm.faces.new([outer_g[i][nu], inner_g[i][nu], inner_g[i + 1][nu], outer_g[i + 1][nu]]).smooth = True
        return _create_child_mesh(name, bm, parent, role, coll=coll, smooth=True)

    # Main mirrored visor (sits slightly proud of recessed eyeport floor, flush with shell contour!)
    objs.append(build_patch('Helmet_Visor', ph_top + math.radians(3.4), ph_bot, inset_outer=-0.0048, thick=0.0032, role='visor'))
    # Upper Zylon ballistic strip spanning FULL eyeport width (+/-73 deg) so zero gap shows at temples!
    objs.append(build_patch('Helmet_ZylonStrip', ph_top - math.radians(2.2), ph_top + math.radians(4.0),
                            inset_outer=-0.0054, thick=0.0024, role='carbon', th_lim=th_max))

    # Rubber eyeport seal gasket running all the way around eyeport border
    gasket_pts = []
    n_top = 24
    for j in range(n_top + 1):
        th = C.lerp(-th_max, th_max, j / n_top)
        gasket_pts.append(_shell_point(th, ph_top - math.radians(0.8), inset=-0.0018))
    for i in range(1, 8):
        ph = C.lerp(ph_top, ph_bot, i / 7)
        gasket_pts.append(_shell_point(th_max, ph, inset=-0.0018))
    for j in range(n_top, -1, -1):
        th = C.lerp(-th_max, th_max, j / n_top)
        edge_lift = 0.05 * ((abs(th) / th_max) ** 2.4) * (ph_bot - ph_top)
        gasket_pts.append(_shell_point(th, ph_bot - edge_lift + math.radians(0.6), inset=-0.0018))
    for i in range(6, 0, -1):
        ph = C.lerp(ph_top, ph_bot, i / 7)
        gasket_pts.append(_shell_point(-th_max, ph, inset=-0.0018))

    gasket_car = [HC + p for p in gasket_pts]
    ob_g = C.build_tube('Helmet_EyeportSeal', gasket_car, 0.0036, seg=10, role='rubber',
                        cap_a=False, cap_b=False, coll=coll)
    # Reparent to Helmet keeping world transform
    ob_g.matrix_world = ob_g.matrix_world
    for v in ob_g.data.vertices:
        v.co -= f1.V(*HC)
    ob_g.parent = parent
    objs.append(ob_g)

    # Lower rubber neck edge roll around bottom of helmet
    rim_pts = []
    n_rim = 48
    for j in range(n_rim + 1):
        th = -math.pi + (j / n_rim) * math.tau
        rim_pts.append(HC + _shell_point(th, PHMAX, inset=0.001))
    ob_rim = C.build_tube('Helmet_EdgeRoll', rim_pts, (0.0055, 0.0042), seg=10, role='rubber',
                          cap_a=False, cap_b=False, coll=coll)
    for v in ob_rim.data.vertices:
        v.co -= f1.V(*HC)
    ob_rim.parent = parent
    objs.append(ob_rim)

    return objs


def _add_local_part(name, bm_car_local, parent, role, coll, smooth=True):
    """Helper: bm verts are in helmet-local car coordinates -> convert to Blender local."""
    for v in bm_car_local.verts:
        v.co = _to_local_bl(v.co)
    uv = bm_car_local.loops.layers.uv.verify()
    for f in bm_car_local.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            p = f1.to_car(lp.vert.co)
            lp[uv].uv = (p[0], p[2]) if ay >= ax and ay >= az else (p[2], p[1]) if ax >= ay and ax >= az else (p[0], p[1])
    return _create_child_mesh(name, bm_car_local, parent, role, coll=coll, smooth=smooth)


def _build_hardware_and_aero(parent, coll):
    """Build visor pivots, tear-off posts, chin/brow/crown vents, rear aero spoiler, HANS anchor posts."""
    objs = []

    # 1. Rear aero spoiler winglet along upper rear lip (signature modern F1 helmet feature)
    sp_rings = []
    n_s = 22
    for j in range(n_s + 1):
        t = j / n_s
        th = C.lerp(-math.radians(180 - 52), math.radians(180 - 52), t)
        # Map to rear arc around th = +/-pi
        ang = math.pi + C.lerp(-math.radians(52), math.radians(52), t)
        if ang > math.pi:
            ang -= math.tau
        # Winglet tapers cleanly to tips
        w_fac = math.sin(t * math.pi) ** 0.55
        p_base = _shell_point(ang, math.radians(74.0), inset=-0.001)
        p_back = p_base + Vector((0.0, 0.006 * w_fac, -0.024 * w_fac))
        p_top = p_base + Vector((0.0, 0.011 * w_fac, -0.006 * w_fac))
        p_bot = p_base + Vector((0.0, -0.004 * w_fac, -0.003 * w_fac))
        p_tip_top = p_back + Vector((0.0, 0.0022 * w_fac, 0.0))
        p_tip_bot = p_back + Vector((0.0, -0.0018 * w_fac, 0.0))
        sp_rings.append([HC + p_top, HC + p_tip_top, HC + p_tip_bot, HC + p_bot])
    ob_sp = C.build_loft('Helmet_RearSpoiler', sp_rings, 'carbon', closed_u=True, cap_a=True, cap_b=True, coll=coll)
    for v in ob_sp.data.vertices:
        v.co -= f1.V(*HC)
    ob_sp.parent = parent
    objs.append(ob_sp)

    # 2. Chin bar intake scoop + recessed vent grille bars
    bm_chin = bmesh.new()
    bmesh.ops.create_cube(bm_chin, size=1.0)
    bmesh.ops.scale(bm_chin, vec=(0.068, 0.020, 0.018), verts=bm_chin.verts)
    for v in bm_chin.verts:
        # Wrap slightly around chin curve
        v.co.z -= (v.co.x * v.co.x) * 3.8
        v.co += Vector((0.0, -0.060, 0.163))
    bmesh.ops.bevel(bm_chin, geom=list(bm_chin.edges), offset=0.0028, segments=2, affect='EDGES')
    objs.append(_add_local_part('Helmet_ChinVent', bm_chin, parent, 'carbon', coll))

    # Horizontal vent slats inside chin scoop
    for k, dy in enumerate((-0.0045, 0.0, 0.0045)):
        bm_s = bmesh.new()
        bmesh.ops.create_cube(bm_s, size=1.0)
        bmesh.ops.scale(bm_s, vec=(0.056, 0.0022, 0.012), verts=bm_s.verts)
        for v in bm_s.verts:
            v.co.z -= (v.co.x * v.co.x) * 3.8
            v.co += Vector((0.0, -0.060 + dy, 0.168))
        objs.append(_add_local_part(f'Helmet_ChinSlat_{k}', bm_s, parent, 'plastic', coll))

    # 3. Sleek low-profile teardrop aero intake ducts curved flush into the shell surface
    vent_specs = [
        ('CrownVent_FL',  math.radians(38), math.radians(20),  0.015, 0.0042, 0.036),
        ('CrownVent_FR',  math.radians(38), math.radians(-20), 0.015, 0.0042, 0.036),
        ('CrownVent_RL',  math.radians(58), math.radians(150), 0.013, 0.0036, 0.028),
        ('CrownVent_RR',  math.radians(58), math.radians(-150),0.013, 0.0036, 0.028),
        ('BrowVent_L',    math.radians(59), math.radians(14),  0.012, 0.0030, 0.016),
        ('BrowVent_R',    math.radians(59), math.radians(-14), 0.012, 0.0030, 0.016),
    ]
    for vname, ph_v, th_v, vw, vh, vl in vent_specs:
        p_surf = _shell_point(th_v, ph_v, inset=0.0005)
        n_surf = Vector((p_surf.x / (HR[0] ** 2), p_surf.y / (HR[1] ** 2), p_surf.z / (HR[2] ** 2))).normalized()
        fwd = Vector((0, 0, 1)) - n_surf * n_surf.z
        if fwd.length < 1e-4:
            fwd = Vector((0, 1, 0))
        fwd.normalize()
        side = n_surf.cross(fwd).normalized()
        # Smooth aerodynamic teardrop dome loft along forward axis
        v_rings = []
        for k in range(7):
            t = k / 6.0  # 0 = rear tapered tail, 1 = front open scoop mouth
            z_off = C.lerp(-vl * 0.55, vl * 0.45, t)
            w_t = vw * 0.5 * (0.35 + 0.65 * math.sin(t * math.pi * 0.72 + 0.25))
            h_t = vh * (0.20 + 0.80 * (t ** 0.75)) * (1.0 - 0.15 * C.smoothstep(0.85, 1.0, t))
            # Curve base down slightly onto sphere curvature
            drop = -0.0018 * (z_off / (vl * 0.5)) ** 2
            prof = [
                (-w_t,        drop - 0.0015),
                (-w_t * 0.82, drop + h_t * 0.65),
                ( 0.0,        drop + h_t),
                ( w_t * 0.82, drop + h_t * 0.65),
                ( w_t,        drop - 0.0015),
            ]
            v_rings.append([HC + p_surf + side * px + n_surf * py + fwd * z_off for px, py in prof])
        ob_v = C.build_loft(f'Helmet_{vname}', v_rings, 'plastic', closed_u=True, cap_a=True, cap_b=True, coll=coll)
        for v in ob_v.data.vertices:
            v.co -= f1.V(*HC)
        ob_v.parent = parent
        objs.append(ob_v)

    # 4. Flat machined visor pivot discs with recessed hex bolt, tear-off posts, center lock, HANS posts
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        p_piv = _shell_point(sgn * math.radians(74.5), math.radians(81.0), inset=-0.0032)
        n_piv = Vector((p_piv.x / (HR[0] ** 2), p_piv.y / (HR[1] ** 2), p_piv.z / (HR[2] ** 2))).normalized()
        q_rot = Vector((0, 0, 1)).rotation_difference(n_piv).to_matrix()
        bm_p = bmesh.new()
        bmesh.ops.create_cone(bm_p, cap_ends=True, cap_tris=False, segments=22,
                              radius1=0.0115, radius2=0.0108, depth=0.0032)
        bmesh.ops.bevel(bm_p, geom=[e for e in bm_p.edges if len(e.link_faces) == 2], offset=0.0006, segments=2, affect='EDGES')
        for v in bm_p.verts:
            v.co = p_piv + q_rot @ v.co
        objs.append(_add_local_part(f'Helmet_VisorPivot_{tag}', bm_p, parent, 'metal', coll, smooth=False))
        bm_pb = bmesh.new()
        bmesh.ops.create_cone(bm_pb, cap_ends=True, cap_tris=False, segments=6,
                              radius1=0.0042, radius2=0.0042, depth=0.0022)
        for v in bm_pb.verts:
            v.co = p_piv + q_rot @ (v.co + Vector((0, 0, 0.0018)))
        objs.append(_add_local_part(f'Helmet_VisorBolt_{tag}', bm_pb, parent, 'plastic', coll, smooth=False))

        # Tear-off post on visor (th ~ +/-42 deg, ph ~ 83 deg)
        p_to = _shell_point(sgn * math.radians(42.0), math.radians(83.0), inset=-0.0072)
        n_to = Vector((p_to.x / (HR[0] ** 2), p_to.y / (HR[1] ** 2), p_to.z / (HR[2] ** 2))).normalized()
        bm_to = bmesh.new()
        bmesh.ops.create_cone(bm_to, cap_ends=True, cap_tris=False, segments=12,
                              radius1=0.0038, radius2=0.0028, depth=0.0065)
        q_to = Vector((0, 0, 1)).rotation_difference(n_to).to_matrix()
        for v in bm_to.verts:
            v.co = p_to + q_to @ v.co
        objs.append(_add_local_part(f'Helmet_TearOff_{tag}', bm_to, parent, 'metal', coll))

        # FIA HANS anchor post (machined aluminum mushroom post at rear-lower side)
        p_hans = _shell_point(sgn * math.radians(114.0), math.radians(116.0), inset=-0.002)
        n_hans = Vector((p_hans.x / (HR[0] ** 2), p_hans.y / (HR[1] ** 2), p_hans.z / (HR[2] ** 2))).normalized()
        q_h = Vector((0, 0, 1)).rotation_difference(n_hans).to_matrix()
        bm_h = bmesh.new()
        bmesh.ops.create_cone(bm_h, cap_ends=True, cap_tris=False, segments=16,
                              radius1=0.011, radius2=0.009, depth=0.005)
        bm_h2 = bmesh.new()
        bmesh.ops.create_cone(bm_h2, cap_ends=True, cap_tris=False, segments=16,
                              radius1=0.0055, radius2=0.0085, depth=0.009)
        for v in bm_h2.verts:
            v.co.z += 0.006
        for v in bm_h.verts:
            v.co = p_hans + q_h @ v.co
        for v in bm_h2.verts:
            v.co = p_hans + q_h @ v.co
        objs.append(_add_local_part(f'Helmet_HansBase_{tag}', bm_h, parent, 'metal', coll))
        objs.append(_add_local_part(f'Helmet_HansPost_{tag}', bm_h2, parent, 'metal', coll))

    # Central front visor locking latch
    p_lk = _shell_point(0.0, math.radians(97.5), inset=-0.0075)
    bm_lk = bmesh.new()
    bmesh.ops.create_cube(bm_lk, size=1.0)
    bmesh.ops.scale(bm_lk, vec=(0.018, 0.009, 0.006), verts=bm_lk.verts)
    bmesh.ops.bevel(bm_lk, geom=list(bm_lk.edges), offset=0.0012, segments=2, affect='EDGES')
    for v in bm_lk.verts:
        v.co += p_lk
    objs.append(_add_local_part('Helmet_VisorLatch', bm_lk, parent, 'metal', coll))

    return objs


def build_helmet(coll=None):
    """Build complete helmet under root node 'Helmet' at SPEC['helmet_centre']."""
    coll = coll or f1.collection('driver')
    root = bpy.data.objects.new('Helmet', None)
    root.empty_display_type = 'PLAIN_AXES'
    root.empty_display_size = 0.05
    root.location = f1.V(*HC)
    f1.link(root, coll)

    parts = []
    parts.append(_build_shell(root, coll))
    parts.extend(_build_visor_and_gasket(root, coll))
    parts.extend(_build_hardware_and_aero(root, coll))

    # Join static helmet sub-meshes by material? Keep unified single mesh 'Helmet_Geo' OR keep clean submeshes under 'Helmet'.
    # Joining into one multi-material mesh 'Helmet_Mesh' parented to 'Helmet' reduces draw calls while keeping all materials clean!
    # Wait: let's keep 'Helmet_Shell' separate (or multi-mat) — actually keeping 1 multi-material mesh 'Helmet_Geo'
    # under Empty 'Helmet' (or directly naming the mesh 'Helmet' with origin at HC) is super clean!
    # Even better: keep 'Helmet' as the parent Empty at HC and join all helmet parts into 'Helmet_Geo'
    # so driver.js can find 'Helmet' by name, rotate it cleanly, hide it cleanly, and still inspect materials by role!
    joined = C.join_objects(parts, 'Helmet_Geo', coll=coll)
    joined.parent = root
    joined.matrix_parent_inverse = Matrix.Identity(4)

    # Also return world-space HANS anchor positions (car frame) so HANS tethers connect precisely!
    hans_anchors = {}
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        p_h = _shell_point(sgn * math.radians(114.0), math.radians(116.0), inset=-0.011)
        hans_anchors[tag] = HC + p_h
    return root, [root, joined], hans_anchors
