// Watched practice and qualifying: how a car leaves its garage and how it is put back (js/pitmotion.js, js/race/view.js,
// js/race/timed.js, js/drive/world/kit/garage-glb.js).
//   out:  straight out of its door, one arc on its lock into the fast lane, meeting the model's car there
//   in:   it stops on the apron past its door and is rolled back on its rear wheels
// Checked here: the rear axle never moves sideways, the drive out needs no more than the steering lock, nothing of the
// garage model stands in the strip either motion sweeps, the props that were moved were moved whole, and the shown car
// meets the model's car in the fast lane on real practice sessions without a jump.
// Run: node tests/garage-motion.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as PM from '../js/pitmotion.js';
import { sanitizePitGarageGeometry, APRON_PROP_MOVES, APRON_PROP_Z, APRON_PROP_Y } from '../js/drive/world/kit/garage-glb.js';
import { createRace, config } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const REAR = PM.CAR.rear, HL = PM.CAR.halfL, HW = PM.CAR.halfW, WB = PM.CAR.wheelbase;
const DOOR = 4.3, GARAGE_IN = 3.65;      // js/race/timed.js, js/race/view.js
const CAR_TOP = 1.25;                    // m: nothing of the car is higher
const ACROSS = 11.4, DEPTH = 6.9;        // garage to fast lane, garage to box line: the same on all 25 circuits (17 m bays)

// ---- the two paths
function walk(path, each) {
  let prev = null; const R = { slip: 0, steer: 0 };
  for (let g = 0; g <= path.len + 1e-9; g += 0.01) {
    const o = path.at(g, {}), hx = Math.cos(o.yaw), hy = Math.sin(o.yaw), rx = o.x - REAR * hx, ry = o.y - REAR * hy;
    if (prev) {
      const dx = rx - prev.rx, dy = ry - prev.ry, mid = (o.yaw + prev.yaw) / 2;
      R.slip = Math.max(R.slip, Math.abs(-dx * Math.sin(mid) + dy * Math.cos(mid)) / 0.01);
      const fwd = Math.hypot(dx, dy); if (fwd > 1e-6) R.steer = Math.max(R.steer, Math.abs(Math.atan(WB * (o.yaw - prev.yaw) / fwd)));
    }
    prev = { rx, ry, yaw: o.yaw };
    if (each) each(o, hx, hy);
  }
  return R;
}
const leave = PM.garageLeave(ACROSS), push = PM.garagePush(DEPTH);
ok('the drive out: the rear axle does not slide, the turn is inside the steering lock, it ends in the fast lane along it', () => {
  const r = walk(leave), end = leave.at(leave.len, {});
  assert.ok(r.slip < 0.002, `rear axle slides ${r.slip.toFixed(4)} m per metre`);
  assert.ok(r.steer <= PM.CAR.lock + 1e-3, `needs ${r.steer.toFixed(3)} rad of lock, the car has ${PM.CAR.lock}`);
  assert.ok(Math.abs(end.y - ACROSS) < 1e-6 && Math.abs(end.yaw) < 1e-9 && Math.abs(end.x - leave.ahead) < 1e-6);
  assert.ok(PM.LEAVE_V * PM.LEAVE_V / leave.R <= 0.85 * 9.81, 'more than 0.85 g on the arc');
});
ok('the roll back: the rear axle does not slide, it starts where the car stopped and ends where it parks', () => {
  const r = walk(push), a = push.at(0, {}), b = push.at(push.len, {});
  assert.ok(r.slip < 0.005, `rear axle slides ${r.slip.toFixed(4)} m per metre`);
  assert.ok(Math.abs(a.x - PM.GARAGE_AHEAD) < 1e-9 && Math.abs(a.y - DEPTH) < 1e-9 && a.yaw === 0);
  assert.ok(Math.abs(b.x) < 1e-9 && Math.abs(b.y) < 1e-9 && Math.abs(b.yaw - Math.PI / 2) < 1e-9);
  assert.ok(1.875 * push.len / PM.PUSH_TIME < 3.2, 'rolled back faster than a jog');
});

// ---- what either motion sweeps where it crosses the door line and inside the garage (metres along the lane from the door)
function sweep(path) {
  const S = { door: [1e9, -1e9], inside: [1e9, -1e9] };
  walk(path, (o, hx, hy) => {
    for (let u = -HL; u <= HL + 1e-9; u += 0.05) for (const sd of [-HW, HW]) {
      const px = o.x + u * hx - sd * hy, py = o.y + u * hy + sd * hx;      // py: metres out from where the car parks
      const z = GARAGE_IN - py;                                              // the bay's own depth axis: the door line is z = 0
      const k = z >= APRON_PROP_Z[0] - 0.02 && z <= -0.14 ? 'door' : z > -0.14 && z < GARAGE_IN + HL ? 'inside' : null;
      if (k) { S[k][0] = Math.min(S[k][0], px); S[k][1] = Math.max(S[k][1], px); }
    }
  });
  return S;
}
const SW = [sweep(leave), sweep(push)];
const reach = { door: Math.max(...SW.map((s) => Math.max(-s.door[0], s.door[1]))), inside: Math.max(...SW.map((s) => Math.max(-s.inside[0], s.inside[1]))) };
ok(`the strip swept at the door line is ${reach.door.toFixed(2)} m either side of the door, inside the garage ${reach.inside.toFixed(2)} m`, () => {
  assert.ok(reach.door <= PM.GARAGE_CLEAR, `sweeps ${reach.door.toFixed(2)} m, the strip kept clear is ${PM.GARAGE_CLEAR}`);
  assert.ok(reach.inside <= 1.25);
});

// ---- the garage model
await MeshoptDecoder.ready;
function loadBay(file) {
  const b = fs.readFileSync(new URL(file, import.meta.url)), jl = b.readUInt32LE(12), j = JSON.parse(b.slice(20, 20 + jl).toString()), bin = b.slice(20 + jl + 8);
  const node = j.nodes.find((x) => /Main/.test(x.name)), prim = j.meshes[node.mesh].primitives[0];
  const dec = (i) => { const e = j.bufferViews[i].extensions.EXT_meshopt_compression, out = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, new Uint8Array(bin.buffer, bin.byteOffset + (e.byteOffset || 0), e.byteLength), e.mode, e.filter); return { out, stride: e.byteStride }; };
  const pa = j.accessors[prim.attributes.POSITION], pv = dec(pa.bufferView), dv = new DataView(pv.out.buffer), S = node.scale || [1, 1, 1], T = node.translation || [0, 0, 0];
  const P = new Float32Array(pa.count * 3);
  for (let i = 0; i < pa.count; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = Math.max(dv.getInt16(i * pv.stride + k * 2, true) / 32767, -1) * S[k] + T[k];
  const ia = j.accessors[prim.indices], iv = dec(ia.bufferView), I = iv.stride === 2 ? new Uint16Array(iv.out.buffer.slice(0)) : new Uint32Array(iv.out.buffer.slice(0));
  return { P, I };
}
const inMoveBox = (x, y, z) => { if (!(z > APRON_PROP_Z[0] && z < APRON_PROP_Z[1] && y >= APRON_PROP_Y[0] && y <= APRON_PROP_Y[1])) return -1; const ax = Math.abs(x); return APRON_PROP_MOVES.findIndex((p) => ax >= p.from[0] && ax <= p.from[1]); };
for (const file of ['../assets/models/parts/pit_garage_bay.glb', '../assets/models/parts/pit_garage_bay_lod1.glb']) {
  const { P, I } = loadBay(file), name = file.split('/').pop();
  ok(`${name}: the props that move are whole (no triangle has one corner in a moved box and one outside)`, () => {
    let cut = 0, moved = 0;
    for (let t = 0; t < I.length; t += 3) { const k = [0, 1, 2].map((q) => inMoveBox(P[I[t + q] * 3], P[I[t + q] * 3 + 1], P[I[t + q] * 3 + 2])); if (k[0] !== k[1] || k[1] !== k[2]) cut++; else if (k[0] >= 0) moved++; }
    assert.equal(cut, 0, `${cut} triangles would be stretched`);
    assert.ok(moved > 100, 'nothing to move: the model has changed');
  });
  ok(`${name}: as the game loads it, nothing stands in the way of a car at either door`, () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P.slice(), 3)); geo.setIndex(new THREE.BufferAttribute(I, 1));
    sanitizePitGarageGeometry(geo, {});
    const pos = geo.getAttribute('position'), idx = geo.index, hit = [];
    for (let t = 0; t < idx.count; t += 3) {
      // a triangle is in the way when its box overlaps the swept strip above the floor
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let q = 0; q < 3; q++) { const i = idx.getX(t + q), x = Math.abs(pos.getX(i)), y = pos.getY(i), z = pos.getZ(i); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      if (y1 < 0.30 || y0 > CAR_TOP) continue;                                // the floor, its mats and lines; whatever hangs above a car
      const door = z1 > APRON_PROP_Z[0] && z0 < -0.14 && x1 > DOOR - reach.door && x0 < DOOR + reach.door;
      const inside = z1 > -0.14 && z0 < GARAGE_IN + HL && x1 > DOOR - reach.inside && x0 < DOOR + reach.inside;
      if (door || inside) hit.push(`x ${x0.toFixed(2)}..${x1.toFixed(2)} z ${z0.toFixed(2)}..${z1.toFixed(2)} y ${y0.toFixed(2)}..${y1.toFixed(2)}`);
    }
    if (process.argv.includes('--verbose')) console.log(hit.join('\n'));
    assert.equal(hit.length, 0, `${hit.length} triangles in the strip, first: ${hit.slice(0, 3).join(' | ')}`);
  });
}

// ---- real practice sessions: the shown car meets the model's car in the fast lane
function session(circuitId, seed) {
  const cfg = config({ type: 'practice', circuitId, seed }); delete cfg.laps;
  const race = createRace(cfg), R = race.R, path = race.track.path, P = path.pit, DT = 0.02, LAG = 0.45;
  const cars = R.cars.map((c) => ({ c, hist: [], m: null, done: null, wasGarage: true, flip: 0 }));
  const worst = { gapAtJoin: 0, dip: 0, lat: 0, joinAt: 0, joins: 0, late: 0, early: 0, backWait: 1e9, stopGap: 1e9 };
  // where the cars stand: no two closer than a car's length plus a metre
  const stops = R.cars.map((c) => c.q.box.s).sort((a, b) => a - b);
  for (let i = 1; i < stops.length; i++) worst.stopGap = Math.min(worst.stopGap, stops[i] - stops[i - 1]);
  let t = 0;
  for (let f = 0; f < 420 / DT && !race.done; f++) {
    if (f % 5 === 0) race.step(0.1);
    t += DT;
    for (const k of cars) {
      const c = k.c, garage = c.q.state === 'garage' && c.inPit;
      k.hist.push({ t, s: c.s, d: c.d, v: c.v, ph: c.pit ? c.pit.phase : null, inPit: c.inPit }); if (k.hist.length > 200) k.hist.shift();
      const sh = k.hist.find((h) => h.t >= t - LAG) || k.hist[0];             // what the view shows now
      if (k.wasGarage && !garage) { k.flip = t; if (c.q.inAt > R.t - 0.2) worst.backWait = Math.min(worst.backWait, c.pit.stopT); }
      k.wasGarage = garage;
      if (!k.m && !garage && k.flip === t && !k.done && c.q.inAt <= R.t) {
        const sc = Math.max(0.5, 1 - c.q.box.d * (path.at(c.q.box.s, {}).k || 0));
        const sG = path.wrap(c.q.box.s - PM.GARAGE_AHEAD / sc), e = path.edge(sG, {}), wall = Math.abs(P.sign > 0 ? e.wallL : e.wallR), dG = P.sign * (wall + GARAGE_IN);
        const lane = P.laneD(path.wrap(sG + (PM.LEAVE_R + REAR) / sc)), lp = PM.garageLeave(P.sign * (dG - lane));
        k.m = { w: 0, v: 0, lp, sc, s0: c.q.box.s, base: lp.len - lp.ahead + PM.GARAGE_AHEAD, len: lp.len, late: false, peak: 0, t0: t, vmPeak: 0, held: false };
      }
      const m = k.m; if (!m) continue;
      const pitGo = c.pit.leaving && c.pit.phase === 'stop' ? Math.max(0, c.pit.stopT - c.pit.t) : null;
      if (m.w <= 0 && pitGo != null && pitGo + LAG > PM.LEAVE_LEAD) continue;
      const wm = m.base + path.delta(m.s0, sh.s) * m.sc, gap = PM.leaveStep(m, wm, sh.v, DT);
      if (m.w > PM.leaveCap(m.base, path.delta(m.s0, sh.s) * m.sc) + 0.3) worst.early++;      // further out than it may be while the model's car has hardly moved
      if (sh.v < m.vmPeak - 0.5) m.held = true; m.vmPeak = Math.max(m.vmPeak, sh.v);                      // the model's own car slowed for traffic: the shown one slows with it
      m.peak = Math.max(m.peak, m.v); if (m.w < m.lp.len && !m.held && !m.late && sh.v > 0.3) { worst.dip = Math.max(worst.dip, m.peak - m.v); if (m.w > m.lp.straight) worst.lat = Math.max(worst.lat, m.v * m.v / m.lp.R); }
      const laneNow = P.laneD(sh.s);
      if (m.w >= m.lp.len && Math.abs(gap) < 0.06 && (laneNow == null || Math.abs(sh.d - laneNow) < 0.05)) {
        worst.joins++; worst.joinAt = Math.max(worst.joinAt, path.delta(m.s0, sh.s) * m.sc); k.m = null; k.done = true;
      } else if (t - m.t0 > 16 || !sh.inPit) { worst.late++; k.m = null; k.done = true; }
    }
  }
  return worst;
}
for (const [id, seed] of [['monza', 1], ['monaco', 2], ['cota', 3], ['spa', 4]]) {
  const w = session(id, seed);
  ok(`${id}: ${w.joins} cars drove out of their garages and met the model's car ${w.joinAt.toFixed(1)} m down the lane at most; speed dips ${w.dip.toFixed(2)} m/s, ${(w.lat / 9.81).toFixed(2)} g on the arc`, () => {
    assert.ok(w.joins >= 10, `only ${w.joins} cars left their garages in seven minutes`);
    assert.equal(w.late, 0, `${w.late} cars never met the model's car`);
    assert.equal(w.early, 0, `a car was further out of its garage than the model's car allows for ${w.early} frames`);
    assert.ok(w.joinAt < 60, `met ${w.joinAt.toFixed(1)} m down the lane`);
    assert.ok(w.dip < 1.2, `the car slows by ${w.dip.toFixed(2)} m/s on its way out`);
    assert.ok(w.lat <= 1.1 * 9.81, `${(w.lat / 9.81).toFixed(2)} g on the arc`);
    assert.ok(w.stopGap > 2 * HL + 1, `two cars stand ${w.stopGap.toFixed(2)} m apart on the apron`);
  });
}
console.log(`garage-motion: ${n} checks passed`);
