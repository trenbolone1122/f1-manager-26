// Barrier and car-to-car collision response + localized aero/body damage.
// Keeps walls authoritative (car can never pass outside track or pit walls),
// computes restitution + scrub friction + nose alignment, and routes frontal impacts to front-wing damage.

import { SPEC_2026, clamp, wrapAngle } from './config.js';

const S = SPEC_2026;
const edgeTmp = {};
const atTmp = {};

/**
 * Resolve barrier and pit-wall contact for the player car.
 * Returns wall impact speed (m/s) or 0 if no contact.
 */
export function resolveBarrierContact(car, path, dt, susp) {
  const pr = path.project(car.x, car.z, car.s);
  const e = path.edge(pr.s, edgeTmp);
  const pa = path.at(pr.s, atTmp);
  const sr = Math.sin(wrapAngle(car.h - pa.h));
  const half = S.width * 0.5 + Math.abs(sr) * (S.length * 0.5 - S.width * 0.5);

  let over = pr.d > 0 ? pr.d + half - e.wallL : -pr.d + half - e.wallR;
  let side = pr.d > 0 ? 1 : -1;

  if (e.pitWallD != null) {
    const pw = e.pitWallD, ps = pw > 0 ? 1 : -1;
    const ad = pr.d * ps, aw = Math.abs(pw);
    if (car.pitSide == null) car.pitSide = ad > aw ? 1 : 0;
    if (car.pitSide === 0) {
      const o2 = ad + half - (aw - 0.3);
      if (o2 > over) { over = o2; side = ps; }
    } else {
      const o2 = (aw + 0.3) - (ad - half);
      if (o2 > over) { over = o2; side = -ps; }
    }
  } else {
    car.pitSide = null;
  }

  if (over <= 0) return 0;

  const nx = -side * pa.nx;
  const nz = -side * pa.nz;
  car.x += nx * over;
  car.z += nz * over;

  const vn = car.vx * nx + car.vz * nz;
  if (vn >= 0) return 0;

  const tx = pa.tx, tz = pa.tz;
  let vt = car.vx * tx + car.vz * tz;
  const hit = -vn;
  // Speed-dependent inelastic restitution: gentle low-speed bounce, dead crumple at high speed
  vt *= Math.max(0, 1 - 0.25 * Math.min(1, hit / 8) - 0.6 * dt);
  const eRest = 0.02 + 0.14 * Math.exp(-hit / 6.0);
  const vnew = hit * eRest;
  car.vx = tx * vt + nx * vnew;
  car.vz = tz * vt + nz * vnew;

  const fx = Math.sin(car.h), fz = Math.cos(car.h);
  car.u = car.vx * fx + car.vz * fz;
  car.w = car.vx * fz - car.vz * fx;

  // Align car smoothly along the barrier and damp spin
  const along = wrapAngle((vt >= 0 ? pa.h : pa.h + Math.PI) - car.h);
  car.r = car.r * 0.5 + clamp(along, -0.6, 0.6) * Math.min(6, 1.5 + hit * 0.4);

  // Determine how frontal the hit was (nose pointing into the wall -> front wing damage!)
  const noseIntoWall = clamp(-(fx * nx + fz * nz), 0, 1);
  applyLocalizedDamage(car, hit, noseIntoWall, 6.0);

  // Feed physical impact jolt into sprung pitch/roll
  if (susp) {
    susp.vPitch += noseIntoWall * clamp(hit * 0.015, 0, 0.35);
    susp.vRoll += side * clamp(hit * 0.018, 0, 0.40);
  }
  car.lastImpact = hit;
  return hit;
}

/**
 * Apply an external impulse (N*s) at world point (px, pz) — used by car-to-car contact in ai.collidePlayer.
 */
export function applyWorldImpulse(car, jx, jz, px, pz, susp) {
  const m = car.perf.mass + car.fuelKg;
  car.vx += jx / m;
  car.vz += jz / m;

  const rx = px - car.x, rz = pz - car.z;
  // Yaw torque around +Y: rz * jx - rx * jz
  car.r = clamp(car.r + (rz * jx - rx * jz) / (S.Iz * 1.6), -3.5, 3.5);

  const fx = Math.sin(car.h), fz = Math.cos(car.h);
  car.u = car.vx * fx + car.vz * fz;
  car.w = car.vx * fz - car.vz * fx;

  const dv = Math.hypot(jx, jz) / m;
  if (dv > 0.5) {
    const lx = fz, lz = -fx;
    const localZ = rx * fx + rz * fz; // > 0 front of car
    const localX = rx * lx + rz * lz; // > 0 left of car
    const frontFactor = clamp((localZ + 0.5) / (S.length * 0.5), 0, 1);
    // Route heavier car-to-car frontal knocks into front-wing aero damage without double-penalising minor rubs
    applyLocalizedDamage(car, dv * 1.15, frontFactor, 4.0);
    if (susp) {
      susp.vPitch += clamp(-localZ * dv * 0.008, -0.25, 0.25);
      susp.vRoll += clamp(localX * dv * 0.014, -0.35, 0.35);
    }
    car.lastImpact = dv;
  }
}

/**
 * Route impact energy into front-wing aero damage and general body damage.
 * Keeps aggregate `car.damage` in 0..1.
 */
export function applyLocalizedDamage(car, hitSpeed, frontFactor, threshold = 6.0) {
  if (hitSpeed <= threshold) return;
  const sev = (hitSpeed - threshold) * 0.0085;
  const fShare = 0.30 + 0.70 * clamp(frontFactor, 0, 1);
  const bShare = 1.0 - 0.45 * clamp(frontFactor, 0, 1);
  car.damageFront = clamp((car.damageFront || 0) + sev * fShare, 0, 1);
  car.damageBody = clamp((car.damageBody || 0) + sev * bShare * 0.75, 0, 1);
  car.damage = clamp(Math.max(car.damage, 0.6 * car.damageFront + 0.4 * car.damageBody), 0, 1);
}
