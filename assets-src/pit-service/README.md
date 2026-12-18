# Pit service mechanic

The neutral fitting image is original generated artwork of an anonymous tyre
mechanic. The textured master is a single image-to-3D reconstruction from that
image, not a scan of an identifiable person or a modified driver mesh. The
641,540 triangles and three 4096-square maps stay together in the master.
Neither source file is served by the game.

The original GLB is stored as four lossless parts. The builder reads them directly. Run `node tools/restore-mechanic.mjs` from the repository root to write the single 49,448,688-byte GLB for use in a 3D editor. The script verifies the original SHA-256 before writing.

Build from the repository root with Node 20+, ImageMagick 7 and meshoptimizer
1.3.0 installed in an external tool directory:

```sh
ASSET_TOOLS_DIR=/path/to/tools node tools/build_pit_mechanic.mjs assets-src/pit-service/mechanic.glb
node tests/pitcrew-service.mjs
```

The builder reads the 1.82 m authoring rig and generates the rest landmarks,
preserving UV seams, four influences per vertex, and two pose correctives.
It exports 48,000, 23,500 and 8,500 triangle meshes, pinning samples on
the boot soles and fingers at every tier. Append `--mesh-only` only when
the texture maps have not changed. Never serve the authoring rig directly.

The 63-joint rig includes wrists, forearm twist, clavicles, toe joints and
all five fingers per hand. Each active worker gets one palette row. Colour
and shadow passes use the same weighted transforms, tread contact and flexion.
Team colours replace the red dye only. The partner artwork uses rest coordinates
so it follows the suit and does not slide with camera or pose. The simulator
still owns the work clock, jack heights, tyre exchange and release.
