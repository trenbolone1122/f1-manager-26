import os, bpy, bmesh
print('PARTS DIR:', sorted(os.listdir('/root/ref/parts')))
bpy.ops.wm.open_mainfile(filepath='/root/ref/parts/ref_all.blend')
o = bpy.data.objects['REF_ALL']
bm = bmesh.new(); bm.from_mesh(o.data)
cl = bm.faces.layers.int.get('comp')

def band(name, z0, z1, y0=-9, y1=9, x0=0, x1=9):
    pts = []
    for f in bm.faces:
        if cl and f[cl] != 0: continue
        c = f.calc_center_median()
        x, y, z = abs(c.x), c.z, -c.y
        if z0 <= z <= z1 and y0 <= y <= y1 and x0 <= x <= x1:
            pts.append((x, y, z))
    if not pts:
        print(f'{name}: EMPTY')
        return
    print(f'{name}: n={len(pts):5d}  |x|=[{min(p[0] for p in pts):.3f},{max(p[0] for p in pts):.3f}]  y=[{min(p[1] for p in pts):.3f},{max(p[1] for p in pts):.3f}]  z=[{min(p[2] for p in pts):.3f},{max(p[2] for p in pts):.3f}]')

# Nose underside vs front wing
for z in [2.95, 2.85, 2.70, 2.55, 2.40, 2.25]:
    # at x < 0.04 (strictly centerline): find y clusters!
    ys = sorted([f.calc_center_median().z for f in bm.faces if (not cl or f[cl]==0) and abs(-f.calc_center_median().y - z) < 0.015 and abs(f.calc_center_median().x) < 0.035])
    print(f'CL z={z:.2f}: n={len(ys):3d} min={ys[0]:.3f} max={ys[-1]:.3f} quantiles={[round(ys[int(q*(len(ys)-1))],3) for q in (0,0.15,0.3,0.5,0.7,0.85,1.0)]}' if ys else f'CL z={z:.2f}: empty')

# T-cam stalk vs roll hoop crown
for y in [0.96, 0.99, 1.01, 1.03, 1.05, 1.08]:
    band(f'top y>{y:.2f}', -0.60, 0.10, y0=y, y1=y+0.025)

# Halo height over cockpit
for z in [0.95, 0.85, 0.70, 0.40, 0.10, -0.05, -0.15, -0.22]:
    band(f'cockpit_top z={z:+.2f} y>0.68', z-0.02, z+0.02, y0=0.68, y1=1.05, x0=0, x1=0.35)

# Shark fin & rear engine cover aft of -1.10
for z in [-1.10, -1.25, -1.40, -1.55, -1.70, -1.80, -1.90, -2.05, -2.25, -2.38]:
    band(f'rear_in z={z:+.2f} |x|<0.25', z-0.02, z+0.02, y0=0.0, y1=0.95, x0=0, x1=0.25)

bm.free()
