# Checks the shared library on the pod: builds a stand-in block at the hard points, renders two views, exports a GLB.
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
import f1, bpy, math
f1.reset()
S = f1.SPEC
body = f1.mesh_object('Body', [(-0.4, 0.05, -2.2), (0.4, 0.05, -2.2), (0.4, 0.6, -2.2), (-0.4, 0.6, -2.2), (-0.15, 0.05, 2.9), (0.15, 0.05, 2.9), (0.15, 0.3, 2.9), (-0.15, 0.3, 2.9)],
                      [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])
f1.subsurf(body, 3); f1.assign(body, 'paint')
for name, ax, sx in (('Wheel_FL', 'front', 1), ('Wheel_FR', 'front', -1), ('Wheel_RL', 'rear', 1), ('Wheel_RR', 'rear', -1)):
    t = S[ax]; z = S['axle_front_z'] if ax == 'front' else S['axle_rear_z']
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=t['tyre_radius'], depth=t['tyre_width'], location=f1.V(sx * t['x'], t['tyre_radius'], z), rotation=(0, math.pi / 2, 0))
    w = bpy.context.object; w.name = name; f1.assign(w, 'tyre')
out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'out/_selftest'
f1.studio(samples=48)
f1.review(out, 'selftest-', ['chase', 'front34'], res=(1280, 720))
f1.export_glb(os.path.join(out, 'selftest.glb'))
