// The floor of the pit garages. Pure math: no DOM, no Three.js, runs under Node.
// A garage bay (assets/models/parts/pit_garage_bay.glb as js/drive/world/kit/garage-glb.js loads it) is a flat piece
// that stands on the pit lane: a concrete apron in front of the doors, the garage floor behind them and a mat where
// each car stands. All of it is higher than the lane. A car that is over a bay rides on that floor, wherever it is
// drawn: the car that is driven (js/drive/physics/index.js) and the cars that are watched (js/race/view.js).
//
// Bay frame, metres: x along the lane (0 in the middle of the bay, the two doors at +-4.3), z into the building
// (0 at the door line, the lane is at z < 0), y up from the lane at the bay's station.

export const BAY_HALF_W = 8.5;
export const APRON_EDGE = -1.10;          // the lane ends and the apron slab begins
export const APRON_Y = 0.064;
export const FLOOR_Y = 0.120;             // garage floor, from the door line to the back wall
export const MAT_Y = 0.161;               // the mat a car stands on
export const MAT_X = [2.70, 5.90];        // |x| of each mat
export const MAT_Z = [0.94, 6.34];
const RAMP = 0.20;                        // a wheel climbs a step of this height over about this distance

const ramp = (v, a, b) => (v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a));

/**
 * Height of the surface a wheel stands on at (x, z) of a bay, above the bay's own ground, or -1 where the bay has
 * no floor (in front of the apron: the lane; beside the bay). Steps are ramps a wheel's width long.
 */
export function bayFloor(x, z) {
  if (Math.abs(x) > BAY_HALF_W || z < APRON_EDGE || z > 9.5) return -1;
  if (z < 0) return APRON_Y + (FLOOR_Y - APRON_Y) * ramp(z, -RAMP, 0);
  const ax = Math.abs(x);
  const onMat = Math.min(ramp(ax, MAT_X[0] - RAMP, MAT_X[0]), 1 - ramp(ax, MAT_X[1], MAT_X[1] + RAMP),
    ramp(z, MAT_Z[0] - RAMP, MAT_Z[0]), 1 - ramp(z, MAT_Z[1], MAT_Z[1] + RAMP));
  return FLOOR_Y + (MAT_Y - FLOOR_Y) * Math.max(0, onMat);
}

/**
 * The floors of all garage bays of a circuit, from the kit instances the scenery placed
 * (track.scenery.propLayout.instances: { piece, matrix: 16 floats, column-major, local to world }).
 * yAt(x, z, yLane): height of what a wheel stands on at world (x, z), where the lane under it is at yLane.
 */
export function createPitFloor(instances) {
  const bays = [];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const it of instances || []) {
    if (!it || it.piece !== 'pit_garage_bay' || !it.matrix) continue;
    const m = it.matrix, sx2 = m[0] * m[0] + m[2] * m[2], sz2 = m[8] * m[8] + m[10] * m[10], sy = Math.hypot(m[4], m[5], m[6]);
    if (!(sx2 > 1e-6 && sz2 > 1e-6 && sy > 1e-6)) continue;
    bays.push({ ox: m[12], oy: m[13], oz: m[14], ax: m[0] / sx2, az: m[2] / sx2, bx: m[8] / sz2, bz: m[10] / sz2, sy });
    const r = 21 * Math.max(Math.sqrt(sx2), Math.sqrt(sz2));
    x0 = Math.min(x0, m[12] - r); x1 = Math.max(x1, m[12] + r); z0 = Math.min(z0, m[14] - r); z1 = Math.max(z1, m[14] + r);
  }
  const near = (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  function yAt(x, z, yLane) {
    if (!near(x, z)) return yLane;
    let y = yLane;
    for (let i = 0; i < bays.length; i++) {
      const b = bays[i], dx = x - b.ox, dz = z - b.oz;
      const lx = dx * b.ax + dz * b.az; if (lx < -BAY_HALF_W || lx > BAY_HALF_W) continue;
      const lz = dx * b.bx + dz * b.bz, h = bayFloor(lx, lz);
      if (h >= 0) y = Math.max(y, b.oy + b.sy * h);
      else if (lz >= APRON_EDGE - RAMP && lz < APRON_EDGE) y = Math.max(y, yLane + (b.oy + b.sy * APRON_Y - yLane) * ramp(lz, APRON_EDGE - RAMP, APRON_EDGE));
    }
    return y;
  }
  return { count: bays.length, near, yAt };
}

const AXLE_F = 1.836, AXLE_R = 1.564, WB = AXLE_F + AXLE_R;      // js/drive/physics/config.js SPEC_2026
/**
 * How a car at (x, z) with heading h stands on the floor: out.lift, metres its centre is above the lane (yLane), and
 * out.pitch, rad about its left axis (negative: nose up, as a road that climbs). Front and rear axle each on its floor.
 */
export function carOnFloor(floor, x, z, h, yLane, out = {}) {
  out.lift = 0; out.pitch = 0;
  if (!floor || !floor.near(x, z)) return out;
  const fx = Math.sin(h), fz = Math.cos(h);
  const yF = floor.yAt(x + fx * AXLE_F, z + fz * AXLE_F, yLane), yR = floor.yAt(x - fx * AXLE_R, z - fz * AXLE_R, yLane);
  out.lift = yR + (yF - yR) * AXLE_R / WB - yLane;
  out.pitch = -Math.atan2(yF - yR, WB);
  return out;
}
