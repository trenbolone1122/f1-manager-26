// Listener-relative spatial acoustics, opponent voice matching, and track zone probing.
// Zero per-frame heap allocations on the hot update path.
import { RPM_IDLE, RPM_SPAN, raceGearRpm } from './engine.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const SPEED_OF_SOUND = 343;

/**
 * Compute listener-relative acoustics for a world-space source relative to the player car.
 * Car frame: forward = (sin h, cos h), left = (cos h, -sin h), right = (-cos h, sin h).
 * Writes into caller-provided `out` object.
 */
export function spatializeCar(listener, src, out) {
  const dx = src.x - listener.x;
  const dz = src.z - listener.z;
  const distSq = dx * dx + dz * dz;
  const dist = Math.sqrt(distSq) || 0.001;

  const sh = Math.sin(listener.h);
  const ch = Math.cos(listener.h);
  // Forward projection (> 0 ahead, < 0 behind) and right projection (-1 left, +1 right).
  const fwd = dx * sh + dz * ch;
  const right = -dx * ch + dz * sh;
  const pan = clamp(right / Math.max(dist, 4.5), -1, 1);

  // Relative closing velocity along line of sight for physical Doppler pitch ratio.
  const rvx = (src.vx || 0) - (listener.vx || 0);
  const rvz = (src.vz || 0) - (listener.vz || 0);
  const closing = -(dx * rvx + dz * rvz) / dist; // > 0 approaching
  const doppler = clamp(SPEED_OF_SOUND / clamp(SPEED_OF_SOUND - closing, 220, 480), 0.72, 1.38);

  // Smooth inverse-distance rolloff with near-field clamp (audible out to ~150 m).
  const atten = clamp(1 / (1 + (dist / 17) * (dist / 17) * 0.65 + dist / 48), 0, 1);
  // Behind-car occlusion factor (0 when ahead, ramps up toward 1 behind listener).
  const behind = smoothstep(0.15, -0.55, fwd / Math.max(dist, 1.5));

  out.dist = dist;
  out.pan = pan;
  out.doppler = doppler;
  out.gain = atten;
  out.behind = behind;
  out.ahead = fwd;
  out.closing = closing;
  return out;
}

/**
 * Stable N-slot voice matcher so opponent cars stay assigned to the same voice slot across
 * frames and hand over smoothly without audio pops.
 */
export class OpponentMatcher {
  constructor(maxVoices = 6) {
    this.maxVoices = maxVoices;
    this.slotId = new Array(maxVoices).fill(-1);
    this.slotSerial = new Int32Array(maxVoices).fill(0);
    this.nextSerial = 1;
    // Pre-allocated candidate pool (up to 32 cars, zero GC).
    this.pool = [];
    for (let i = 0; i < 32; i++) {
      this.pool.push({
        id: -1, dist: 1e9, pan: 0, doppler: 1, gain: 0, behind: 0,
        rpm: 8000, throttle: 0.7, ahead: 0, closing: 0, wetSpray: 0,
      });
    }
    this.used = new Uint8Array(maxVoices);
    this.assigned = new Int32Array(32);
    this.slotOrder = new Int32Array(maxVoices);
    this.slotData = new Array(maxVoices).fill(null);
    this.pack = { energy: 0, pan: 0, rpm: 9500, doppler: 1, sprayAhead: 0, sprayPan: 0, slipstream: 0 };
  }

  /**
   * Update slot assignments from `world.cars` (or a traffic array) and populate `this.slotData`
   * and `this.pack`.
   */
  updateFromWorld(body, cars, wet = 0) {
    const maxV = this.maxVoices;
    let count = 0;
    let slipstream = 0;
    let sprayAhead = 0;
    let sprayPanSum = 0;
    let sprayW = 0;

    if (cars && cars.length) {
      for (let i = 0; i < cars.length && count < 32; i++) {
        const c = cars[i];
        if (!c || c.isPlayer || c === body || c.out || c.hidden) continue;
        const item = this.pool[count];
        item.id = c.id ?? i;
        spatializeCar(body, c, item);
        if (item.dist > 175) continue;

        // Estimate opponent RPM from speed/gear when not supplied directly.
        if (c.rpmRaw > 100) {
          item.rpm = c.rpmRaw;
        } else if (c.rpm > 100) {
          item.rpm = c.rpm;
        } else if (c.rpm != null) {
          // Path-following cars report a fraction of redline (not idle-relative).
          item.rpm = Math.max(RPM_IDLE, sat(c.rpm) * (RPM_IDLE + RPM_SPAN));
        } else {
          raceGearRpm(c.speed ?? c.v ?? Math.hypot(c.vx || 0, c.vz || 0), c.inPit, false, c.gear, item);
        }
        item.throttle = c.throttle != null ? sat(c.throttle) : (item.closing < -4 ? 0.25 : 0.82);

        // Slipstream dirty-air buffeting & wet rooster-tail spray from cars ahead.
        if (item.ahead > 2.5 && item.ahead < 48 && Math.abs(item.pan) < 0.48) {
          const latMask = 1 - Math.abs(item.pan) / 0.48;
          const tow = (1 - smoothstep(10, 46, item.ahead)) * latMask * smoothstep(25, 65, body.speed || 0);
          if (tow > slipstream) slipstream = tow;
          if (wet > 0.05) {
            const sp = c.speed || Math.hypot(c.vx || 0, c.vz || 0);
            const spAmt = (1 - smoothstep(6, 48, item.ahead)) * latMask * wet * smoothstep(12, 55, sp);
            sprayAhead += spAmt;
            sprayPanSum += item.pan * spAmt;
            sprayW += spAmt;
          }
        }
        count++;
      }
    }

    // Insertion-sort active candidates by distance (tiny N <= 22, zero allocation).
    for (let i = 1; i < count; i++) {
      const cur = this.pool[i];
      let j = i - 1;
      while (j >= 0 && this.pool[j].dist > cur.dist) {
        this.pool[j + 1] = this.pool[j];
        j--;
      }
      this.pool[j + 1] = cur;
    }

    const fullN = count < maxV ? count : maxV;
    this.used.fill(0);
    this.slotData.fill(null);

    // Pass 1: preserve existing slot assignments for cars staying in the nearest N.
    for (let i = 0; i < fullN; i++) {
      this.assigned[i] = -1;
      const id = this.pool[i].id;
      for (let s = 0; s < maxV; s++) {
        if (!this.used[s] && this.slotId[s] === id) {
          this.used[s] = 1;
          this.assigned[i] = s;
          this.slotData[s] = this.pool[i];
          break;
        }
      }
    }

    // Pass 2: assign newly arrived nearest cars into free slots with a fresh serial number.
    for (let i = 0; i < fullN; i++) {
      if (this.assigned[i] >= 0) continue;
      for (let s = 0; s < maxV; s++) {
        if (!this.used[s]) {
          this.used[s] = 1;
          this.slotId[s] = this.pool[i].id;
          this.slotSerial[s] = this.nextSerial++;
          this.slotData[s] = this.pool[i];
          break;
        }
      }
    }

    // Clear departed slots.
    for (let s = 0; s < maxV; s++) {
      if (!this.used[s]) this.slotId[s] = -1;
    }

    // Aggregate cars beyond nearest N into the far-field summed pack bed.
    let eSum = 0, panSum = 0, rpmSum = 0, dopSum = 0;
    for (let i = fullN; i < count; i++) {
      const it = this.pool[i];
      const w = it.gain * it.gain;
      eSum += w;
      panSum += it.pan * w;
      rpmSum += it.rpm * w;
      dopSum += it.doppler * w;
    }
    this.pack.energy = sat(Math.sqrt(eSum) * 1.15);
    this.pack.pan = eSum > 1e-6 ? clamp(panSum / eSum, -1, 1) : 0;
    this.pack.rpm = eSum > 1e-6 ? clamp(rpmSum / eSum, 4200, 14500) : 9500;
    this.pack.doppler = eSum > 1e-6 ? clamp(dopSum / eSum, 0.78, 1.28) : 1;
    this.pack.slipstream = sat(slipstream);
    this.pack.sprayAhead = sat(sprayAhead);
    this.pack.sprayPan = sprayW > 1e-4 ? clamp(sprayPanSum / sprayW, -1, 1) : 0;
  }

  /** Fallback adapter for legacy `audio.traffic([{ dist, pan, rpm, closing, id }])`. */
  updateFromLegacyList(list) {
    const maxV = this.maxVoices;
    const count = list ? Math.min(list.length, 32) : 0;
    for (let i = 0; i < count; i++) {
      const t = list[i];
      const item = this.pool[i];
      item.id = t.id ?? i;
      item.dist = Math.max(1, t.dist || 50);
      item.pan = clamp(t.pan || 0, -1, 1);
      const closing = clamp(t.closing || 0, -90, 90);
      item.doppler = clamp(SPEED_OF_SOUND / clamp(SPEED_OF_SOUND - closing, 220, 480), 0.72, 1.38);
      item.gain = clamp(1 / (1 + (item.dist / 17) * (item.dist / 17) * 0.65 + item.dist / 48), 0, 1);
      item.behind = 0.25;
      item.rpm = t.rpm > 100 ? t.rpm : RPM_IDLE + sat(t.rpm ?? 0.5) * RPM_SPAN;
      item.throttle = 0.75;
    }
    const fullN = count < maxV ? count : maxV;
    this.used.fill(0);
    this.slotData.fill(null);
    for (let i = 0; i < fullN; i++) {
      this.assigned[i] = -1;
      for (let s = 0; s < maxV; s++) {
        if (!this.used[s] && this.slotId[s] === this.pool[i].id) {
          this.used[s] = 1;
          this.assigned[i] = s;
          this.slotData[s] = this.pool[i];
          break;
        }
      }
    }
    for (let i = 0; i < fullN; i++) {
      if (this.assigned[i] >= 0) continue;
      for (let s = 0; s < maxV; s++) {
        if (!this.used[s]) {
          this.used[s] = 1;
          this.slotId[s] = this.pool[i].id;
          this.slotSerial[s] = this.nextSerial++;
          this.slotData[s] = this.pool[i];
          break;
        }
      }
    }
    for (let s = 0; s < maxV; s++) {
      if (!this.used[s]) this.slotId[s] = -1;
    }
    this.pack.energy = 0;
  }
}

/**
 * Sample track acoustic environment (tunnel, pit wall / street walls, under-stand / gantry,
 * grandstand crowd proximity & stereo direction) with zero per-frame heap allocations.
 */
export function sampleTrackAcoustics(world, view, out) {
  const b = world && world.body;
  const path = world && world.path;
  if (!b || !path) {
    out.tunnel = 0; out.pitWall = 0; out.underStand = 0;
    out.crowdProx = 0.2; out.crowdPan = 0;
    return out;
  }

  const s = b.s || 0;
  const d = b.d || 0;
  const track = view && view.track;
  const scn = track && track.scenery;
  const plan = track && track.plan;

  // 1. Tunnel detection (smooth 14 m entry/exit fade).
  let tunnel = 0;
  if (scn && scn.tunnels && scn.tunnels.length) {
    for (let i = 0; i < scn.tunnels.length; i++) {
      const tn = scn.tunnels[i];
      if (s >= tn.from - 14 && s <= tn.to + 14) {
        const enter = smoothstep(tn.from - 14, tn.from + 6, s);
        const exit = 1 - smoothstep(tn.to - 6, tn.to + 14, s);
        const v = enter * exit;
        if (v > tunnel) tunnel = v;
      }
    }
  } else if (scn && scn.inTunnel && scn.inTunnel(s, 0)) {
    tunnel = 1;
  }

  // 2. Pit wall & close street-circuit barrier reflection.
  let pitWall = 0;
  if (b.inPitLane) {
    pitWall = 0.95;
  } else if (path.pit && path.pit.zoneLen > 0 && path.pit.inZone && path.pit.inZone(s)) {
    pitWall = 0.68;
  }
  if (path.edge) {
    const e = path.edge(s);
    const distL = Math.max(0.5, (e.wallL || 14) - d);
    const distR = Math.max(0.5, (e.wallR || 14) + d);
    const nearWall = Math.min(distL, distR);
    const wallRefl = (1 - smoothstep(2.5, 11.5, nearWall)) * (path.walls ? 0.85 : 0.45);
    if (wallRefl > pitWall) pitWall = wallRefl;
  }

  // 3. Under-stand / gantry / pit building roof reflection.
  let underStand = 0;
  if (plan && plan.banners && plan.banners.length) {
    for (let i = 0; i < plan.banners.length; i++) {
      const bn = plan.banners[i];
      const ds = Math.abs(path.wrap(s - (bn.s || bn) + path.length * 0.5) - path.length * 0.5);
      if (ds < 14) {
        const v = 1 - smoothstep(3, 14, ds);
        if (v > underStand) underStand = v;
      }
    }
  }
  if (b.inPitLane) underStand = Math.max(underStand, 0.55);

  // 4. Grandstand crowd proximity & stereo direction.
  let crowdProx = 0;
  let crowdPan = 0;
  if (plan && plan.stands && plan.stands.length) {
    const sh = Math.sin(b.h || 0), ch = Math.cos(b.h || 0);
    let wSum = 0, pSum = 0;
    for (let i = 0; i < plan.stands.length; i++) {
      const st = plan.stands[i];
      const dx = st.x - b.x;
      const dz = st.z - b.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 260 * 260) continue;
      const dist = Math.sqrt(distSq) || 1;
      const sizeMul = clamp((st.rows || 14) / 20, 0.5, 1.3);
      const prox = (1 - smoothstep(18, 220, dist)) * sizeMul;
      if (prox > crowdProx) crowdProx = prox;
      if (st.roof && dist < 32) {
        underStand = Math.max(underStand, (1 - smoothstep(12, 32, dist)) * 0.45);
      }
      const right = -dx * ch + dz * sh;
      const pan = clamp(right / Math.max(dist, 6), -1, 1);
      wSum += prox;
      pSum += pan * prox;
    }
    crowdProx = sat(crowdProx);
    crowdPan = wSum > 1e-4 ? clamp(pSum / wSum, -1, 1) : 0;
  } else {
    // Fallback near start/finish straight when scenery plan is absent.
    const distStart = Math.min(s, Math.max(0, path.length - s));
    crowdProx = 0.25 + 0.65 * (1 - smoothstep(20, 260, distStart));
    crowdPan = 0;
  }

  out.tunnel = tunnel;
  out.pitWall = pitWall;
  out.underStand = underStand;
  out.crowdProx = crowdProx;
  out.crowdPan = crowdPan;
  return out;
}
