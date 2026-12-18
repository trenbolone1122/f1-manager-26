// In the fixed driver's-eye projection almost all of each mirror is outside
// a 16:9 frame. Fit a forward-swept pair of stays on the cockpit car, keeping
// the glass and the entire surrounding shell rigid. Leave the eye, wheel,
// halo and every exterior/other car's shared CAD geometry alone.
import * as THREE from 'three';

const FORWARD = 0.20;
const INBOARD = 0.028;

// The painted housing and both stays are fused into the Body_shell paint
// primitive. Work in the CAD frame *after* livery UV splits; do not reproject
// sponsors. The lower stay grows from the sidepod, the inner from the tub.
function sweptShell(shell) {
  const m = shell.parent.matrix.elements;
  const scale = m[0];
  if (scale <= 0 || m[5] !== scale || m[10] !== scale) return null;
  const geom = shell.geometry.clone();
  const { position: p, normal: n } = geom.attributes;
  const normal = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * scale + m[12], ax = Math.abs(x);
    if (ax <= 0.25 || ax > 0.68) continue;
    const y = p.getY(i) * scale + m[13], z = p.getZ(i) * scale + m[14];
    if (z < 0.54 || z > 0.79 || y > 0.74) continue;
    const lowerStay = ax > 0.54 && ax < 0.56 && y < 0.675;
    if (y <= (lowerStay ? 0.63 : 0.675)) continue;
    const sign = Math.sign(x), dx = -sign * INBOARD;
    const w = lowerStay ? (y - 0.63) / 0.045 : Math.min(1, (ax - 0.25) / 0.22);
    p.setXYZ(i, p.getX(i) + dx * w / scale, p.getY(i), p.getZ(i) + FORWARD * w / scale);
    if (w >= 1 || !n) continue;
    // Inverse transpose of the stay shear. Preserve the artist's normals
    // everywhere else, particularly the seams between the livery charts.
    normal.fromBufferAttribute(n, i);
    const d = normal.x * dx + normal.z * FORWARD;
    if (lowerStay) normal.y -= d / 0.045;
    else normal.x -= sign * d / (0.22 - INBOARD);
    normal.normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
  }
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export function createMirrorMount() {
  let original = null, swept = null, shell = null, glass = [], active = false;
  function setActive(on) {
    if (!shell || !swept || active === on) return;
    active = on;
    shell.geometry = on ? swept : original;
    for (const { mesh, rest, side } of glass) {
      mesh.position.copy(rest);
      if (on) {
        mesh.position.x -= side * INBOARD;
        mesh.position.z += FORWARD;
      }
      // Drive and Watch can both freeze world matrices for the whole frame.
      mesh.updateMatrix();
      mesh.updateWorldMatrix(false, false);
    }
  }
  function bind(left, right) {
    setActive(false);
    shell = null;
    glass = [];
    if (!left || !right || left.parent !== right.parent) return;
    const paint = left.parent?.getObjectByName('Body_shell_1');
    if (paint?.parent?.name !== 'Body_shell' || paint.parent.parent !== left.parent) return;
    // The production loader bakes quantizer translations into positions.
    // Validate the centres in the common body frame, not the node pivots.
    const center = new THREE.Vector3();
    for (const mesh of [left, right]) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      mesh.geometry.boundingBox.getCenter(center).applyMatrix4(mesh.matrix);
      if (Math.abs(center.z - 0.661585) > 0.001 || Math.abs(Math.abs(center.x) - 0.576135) > 0.001) return;
    }
    shell = paint;
    if (original !== shell.geometry) {
      swept?.dispose();
      original = shell.geometry;
      swept = sweptShell(shell);
    }
    glass = [left, right].map((mesh, i) => ({ mesh, rest: mesh.position.clone(), side: i ? -1 : 1 }));
  }
  function dispose() {
    setActive(false);
    swept?.dispose();
    original = swept = shell = null;
    glass = [];
  }
  return { bind, setActive, dispose };
}
