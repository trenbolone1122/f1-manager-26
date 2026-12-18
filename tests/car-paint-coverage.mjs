// The car's paint must fully cover its bodywork: no ragged black patches, no rows of shards where two colours of the
// artwork meet, and no artwork dragged out of place inside a panel. Node only: no browser and no GPU.
//
//   node tests/car-paint-coverage.mjs            needs: npm install --no-save @napi-rs/canvas
//
// How it measures. Each body model (LOD0, LOD1, LOD2) is prepared exactly as the game prepares it
// (prepareLiveryGeometry writes the livery lookup of every paint triangle), and the livery atlas is painted on a CPU
// canvas. Four checks:
//
// 1. Black borders. A texel counts as dark when it is black or unpainted for every one of a few teams, so team artwork
//    never counts. Every edge shared by two paint triangles is part of a dark border when
//      - one triangle looks up dark texels beside the edge and the other looks up paint,
//      - the two triangles take their lookup from different places of the atlas (so the border follows the triangles,
//        not the artwork),
//      - the surface is smooth there (the border is not a fold of the model), and
//      - the edge is not on one of the analytic cuts the geometry is sliced along (BODY_BOUNDARY_CUTS).
//    A border may cross a smooth panel only as a smooth curve. Where it turns sharply (measured over SPAN_M of border to
//    either side of a corner, so a tiny sliver cannot hide or fake a corner; corners on a fold of the model do not
//    count, the border turns with the surface there) it is a tooth of a sawtooth, which is what shows as a jagged
//    patch on the car. The length of border at such corners must be next to nothing.
//
// 2. Colour borders, per team. The same walk, but with the team's own artwork: an edge is part of a border when the two
//    triangles look up colours that differ by more than COLOUR_STEP beside it. This is what shows as a row of shards
//    where two parts of the body take their paint from different places of the artwork.
//
// 3. Lookup inside the side panels. The flank lookup bends over a few centimetres in places (it follows the bodywork).
//    The shader only knows the lookup at the corners of a triangle and draws a straight line between them, so a triangle
//    wider than a bend drags the artwork into a spike. For every triangle of the two flank charts the straight line is
//    compared with the true lookup at the middle of each edge and at the centre.
//
// 4. Chassis side ahead of the sidepod (LOD0). A patch with clean edges that takes the wrong view is seen by none of
//    the checks above. One such patch showed up while the borders were being smoothed; its place is pinned here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCanvas, pixels } from './support/node-canvas.mjs';
import * as THREE from 'three';
import { loadGlbGroup } from '../tools/audit-livery-uv.mjs';
import * as L from '../js/livery.js';
import { C, newGame } from './fm_commercial_dept-helpers.mjs';
import { prepareLiveryGeometry, isPaintMesh, BODY_BOUNDARY_CUTS, bodySideLookupUv } from '../js/drive/look/livery-uv.js';

const MODELS = ['assets/models/parts/car_body.glb', 'assets/models/parts/car_body_lod1.glb', 'assets/models/parts/car_body_lod2.glb'];
const DARK_TEAMS = ['haas', 'mclaren', 'williams'];
const ALL_TEAMS = ['mclaren', 'ferrari', 'redbull', 'mercedes', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac'];
const CUSTOM = { id: 'custom', base: 'williams', livery: { design: 'split', colors: { base: '#0b3d91', secondary: '#ffffff', accent: '#ffd100' } } };   // a generic design in the player's own colours
const N = 2048;                      // atlas size the artwork is read at
const CREASE_DEG = 30;               // a fold at least this sharp is a border of the model, not of the paint
const SPAN_M = 0.008;                // length of border looked at on each side of a corner
const TURN_DEG = 50;                 // a corner sharper than this is a tooth
const COLOUR_STEP = 60;              // of 255, on any channel: two colours this far apart read as a border
// Limits of check 1. Before the first fix the three models measured 35.39 m, 5.38 m and 1.83 m of ragged border. What
// is left (0.60 m, 0.29 m, 0.32 m) is spread over small spots that were each looked at in GPU renders: the joint of two
// cooling pipes inside the engine cover (never visible), the underside of the halo hoop, a narrow vent slot behind the
// airbox and a few corners shorter than 0.05 m. None of them shows as a patch. The limits sit just above that
// remainder, so one new tooth run of a few centimetres fails the test.
const MAX_RAGGED_M = 0.70;           // metres of ragged dark border allowed per model
const MAX_SPOT_M = 0.20;             // and in any one 0.2 m cell of the car (left and right side added together)
// Check 4. The chassis side ahead of the sidepod is a flat panel of a few large triangles under the edge of the view
// from above. Smoothing that border once handed 50 cm2 of the left side to the view from above: a square block of the
// top colour on the flank (seen on the Mercedes). Without it 3 to 5 cm2 per side are not looked up from the side there.
const CHASSIS_BOX = [0.08, 0.24, 0.38, 0.52, 1.25, 1.45];   // |x|, y, z range in metres, car frame
const MAX_CHASSIS_OTHER_CM2 = 15;
// Limits of checks 2 and 3: see LIMITS at the end of the file, next to the numbers they were set from.
const VERBOSE = process.argv.includes('--verbose');
const SEGS_OUT = process.argv.includes('--segments') ? process.argv[process.argv.indexOf('--segments') + 1] : '';   // debug: write the ragged pieces of LOD0 as [x,y,z, x,y,z, ...]

await L.preloadLiveryAssets();
async function paintAtlas(tv) {
  const cv = createCanvas(N, N);
  for (let i = 0; i < 5; i++) { const miss = L.withMissing(() => L.paintLivery(cv, tv, ['23'])); if (!miss.size || !(await L.loadMissing(miss))) break; }
  return pixels(cv);
}
const teamVisual = (teamId) => C.teamVisual(newGame({ teamId, seed: 3 }), teamId);
const texel = (u, v) => Math.min(N - 1, Math.max(0, Math.floor((1 - v) * N))) * N + Math.min(N - 1, Math.max(0, Math.floor(u * N)));

const dark = new Uint8Array(N * N).fill(1);
for (const teamId of DARK_TEAMS) {
  const px = await paintAtlas(teamVisual(teamId));
  for (let i = 0; i < N * N; i++) if (px[4 * i + 3] >= 250 && Math.max(px[4 * i], px[4 * i + 1], px[4 * i + 2]) >= 48) dark[i] = 0;
}
const isDark = (u, v) => dark[texel(u, v)];

function onCut(P, a, b) {
  for (const c of BODY_BOUNDARY_CUTS) {
    let ok = true;
    for (const i of [a, b]) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      if (x < c.xMin - 1e-3 || x > c.xMax + 1e-3 || y < c.yMin - 1e-3 || y > c.yMax + 1e-3 || z < c.zMin - 1e-3 || z > c.zMax + 1e-3 || Math.abs(c.fn(x, y, z)) > 2e-3) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

// Flank lookup, metres of car per unit of u: turns a lookup error into a distance on the car.
const _s0 = bodySideLookupUv('L', 0.5, 0.5, 0, [0, 0]), _s1 = bodySideLookupUv('L', 0.5, 0.5, 1, [0, 0]);
const SIDE_UV_PER_M = Math.abs(_s1[0] - _s0[0]);

// Prepares one model and returns, per paint mesh, what the three checks need: car-space corners, the lookup, face
// normals and the pairs of triangles at every welded edge.
async function load(file) {
  const root = await loadGlbGroup(file); root.updateMatrixWorld(true);
  prepareLiveryGeometry(root, { attachNumberDecal: false });
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const model = { file, area: 0, darkArea: 0, meshes: [], sideArea: 0, sideOff: [], chassisOther: [0, 0] };   // sideOff: [metres off, area, x, y, z] per flank triangle
  const o1 = [0, 0];
  root.traverse((o) => {
    if (!o.isMesh || !isPaintMesh(o)) return;
    const g = o.geometry, p = g.attributes.position, uv = g.attributes.uv2, ix = g.index, T = (ix ? ix.count : p.count) / 3;
    const I = (k) => (ix ? ix.getX(k) : k), M = new THREE.Matrix4().copy(inv).multiply(o.matrixWorld), v = new THREE.Vector3();
    const P = new Float64Array(p.count * 3), vid = new Int32Array(p.count), key = new Map();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(M); P.set([v.x, v.y, v.z], 3 * i);
      const k = Math.round(v.x * 1e4) + ',' + Math.round(v.y * 1e4) + ',' + Math.round(v.z * 1e4);
      let id = key.get(k); if (id === undefined) { id = key.size; key.set(k, id); } vid[i] = id;
    }
    const nor = new Float64Array(T * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    const edges = new Map();           // welded vertex pair -> [{ t, i, j, k }]: triangle, the edge's two corners, the far corner
    for (let t = 0; t < T; t++) {
      const q = [I(3 * t), I(3 * t + 1), I(3 * t + 2)];
      a.fromArray(P, 3 * q[0]); b.fromArray(P, 3 * q[1]); c.fromArray(P, 3 * q[2]);
      n.crossVectors(b.sub(a), c.sub(a)); const ar = n.length() / 2; n.normalize(); nor.set([n.x, n.y, n.z], 3 * t);
      model.area += ar;
      if (isDark((uv.getX(q[0]) + uv.getX(q[1]) + uv.getX(q[2])) / 3, (uv.getY(q[0]) + uv.getY(q[1]) + uv.getY(q[2])) / 3)) model.darkArea += ar;
      if (ar < 1e-12) continue;
      for (let e = 0; e < 3; e++) {
        const i = q[e], j = q[(e + 1) % 3], k = q[(e + 2) % 3], A = vid[i], B = vid[j];
        if (A === B) continue;
        const ek = A < B ? A + '_' + B : B + '_' + A; let list = edges.get(ek); if (!list) edges.set(ek, list = []);
        list.push(A < B ? { t, i, j, k } : { t, i: j, j: i, k });
      }
      // Check 3: a flank triangle is one whose three corners carry exactly the flank lookup of their own position.
      const side = P[3 * q[0]] + P[3 * q[1]] + P[3 * q[2]] >= 0 ? 'L' : 'R';
      let flank = true;
      for (const i of q) { bodySideLookupUv(side, P[3 * i], P[3 * i + 1], P[3 * i + 2], o1); if (Math.abs(o1[0] - uv.getX(i)) > 1e-5 || Math.abs(o1[1] - uv.getY(i)) > 1e-5) { flank = false; break; } }
      if (!flank) {
        // Check 4: paint on the chassis side ahead of the sidepod that is not looked up from the side.
        const cx = Math.abs(P[3 * q[0]] + P[3 * q[1]] + P[3 * q[2]]) / 3, cy = (P[3 * q[0] + 1] + P[3 * q[1] + 1] + P[3 * q[2] + 1]) / 3, cz = (P[3 * q[0] + 2] + P[3 * q[1] + 2] + P[3 * q[2] + 2]) / 3;
        if (cx >= CHASSIS_BOX[0] && cx <= CHASSIS_BOX[1] && cy >= CHASSIS_BOX[2] && cy <= CHASSIS_BOX[3] && cz >= CHASSIS_BOX[4] && cz <= CHASSIS_BOX[5]) model.chassisOther[side === 'L' ? 0 : 1] += ar * 1e4;
        continue;
      }
      let off = 0;
      for (const w of [[0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3]]) {
        const at = (d) => w[0] * P[3 * q[0] + d] + w[1] * P[3 * q[1] + d] + w[2] * P[3 * q[2] + d];
        bodySideLookupUv(side, at(0), at(1), at(2), o1);
        const iu = w[0] * uv.getX(q[0]) + w[1] * uv.getX(q[1]) + w[2] * uv.getX(q[2]), iv = w[0] * uv.getY(q[0]) + w[1] * uv.getY(q[1]) + w[2] * uv.getY(q[2]);
        off = Math.max(off, Math.hypot(o1[0] - iu, o1[1] - iv) / SIDE_UV_PER_M);
      }
      model.sideArea += ar; model.sideOff.push([off, ar]);
    }
    model.meshes.push({ P, vid, nor, edges, uv });
  });
  return model;
}

// Walks the borders of one model. sample(u, v) is what a triangle shows at a lookup; differ(a, b) says whether two
// samples are the two sides of a border. Returns metres of border across smooth panels and metres of it at teeth.
function borders(model, sample, differ) {
  const out = { border: 0, ragged: 0, spots: [], segs: [] };
  const cosCrease = Math.cos(CREASE_DEG * Math.PI / 180), cosTurn = Math.cos(TURN_DEG * Math.PI / 180);
  for (const { P, vid, nor, edges, uv } of model.meshes) {
    const beside = (h, s) => {         // the sample just inside triangle h beside its edge, at fraction s along the edge
      const wi = (1 - s) * 0.88, wj = s * 0.88, wk = 0.12;
      return sample(wi * uv.getX(h.i) + wj * uv.getX(h.j) + wk * uv.getX(h.k), wi * uv.getY(h.i) + wj * uv.getY(h.j) + wk * uv.getY(h.k));
    };
    const at = new Map(), pos = new Map();   // welded vertex -> border edges at it, and one vertex index for its position
    const fold = new Set();                  // welded vertices on a fold or on an open edge of the model
    for (const list of edges.values()) {
      if (list.length !== 2) { fold.add(vid[list[0].i]).add(vid[list[0].j]); continue; }
      const [h0, h1] = list;
      const d = nor[3 * h0.t] * nor[3 * h1.t] + nor[3 * h0.t + 1] * nor[3 * h1.t + 1] + nor[3 * h0.t + 2] * nor[3 * h1.t + 2];
      if (d < cosCrease) { fold.add(vid[h0.i]).add(vid[h0.j]); continue; }
      const jump = Math.max(Math.abs(uv.getX(h0.i) - uv.getX(h1.i)), Math.abs(uv.getY(h0.i) - uv.getY(h1.i)), Math.abs(uv.getX(h0.j) - uv.getX(h1.j)), Math.abs(uv.getY(h0.j) - uv.getY(h1.j)));
      if (jump < 1e-4) continue;
      let n = 0; for (const s of [0.2, 0.5, 0.8]) if (differ(beside(h0, s), beside(h1, s))) n++;
      if (!n || onCut(P, h0.i, h0.j)) continue;
      const A = vid[h0.i], B = vid[h0.j];
      const len = Math.hypot(P[3 * h0.i] - P[3 * h0.j], P[3 * h0.i + 1] - P[3 * h0.j + 1], P[3 * h0.i + 2] - P[3 * h0.j + 2]);
      const be = { A, B, len, share: n / 3 };
      for (const w of [A, B]) { let l = at.get(w); if (!l) at.set(w, l = []); l.push(be); }
      pos.set(A, h0.i); pos.set(B, h0.j);
      out.border += len * be.share;
    }
    // Walk the border from corner w along edge e for SPAN_M (or to the end of the chain); returns the point reached.
    const pt = (w) => [P[3 * pos.get(w)], P[3 * pos.get(w) + 1], P[3 * pos.get(w) + 2]];
    const walk = (w, e) => {
      let left = SPAN_M, from = w;
      for (let guard = 0; guard < 64; guard++) {
        const to = e.A === from ? e.B : e.A, p = pt(from), q = pt(to);
        if (e.len >= left) { const s = left / e.len; return p.map((c, i) => c + (q[i] - c) * s); }
        left -= e.len;
        const next = at.get(to);
        if (next.length !== 2 || fold.has(to)) return q;
        from = to; e = next[0] === e ? next[1] : next[0];
      }
      return pt(from);
    };
    for (const [w, list] of at) {
      if (list.length !== 2 || fold.has(w)) continue;     // where the border crosses a fold it turns with the model
      const v = pt(w), p = walk(w, list[0]), q = walk(w, list[1]);
      const ax = v[0] - p[0], ay = v[1] - p[1], az = v[2] - p[2], bx = q[0] - v[0], by = q[1] - v[1], bz = q[2] - v[2];
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
      if (la < 1e-9 || lb < 1e-9 || (ax * bx + ay * by + az * bz) / (la * lb) >= cosTurn) continue;
      const len = (list[0].len * list[0].share + list[1].len * list[1].share) / 2;
      out.ragged += len; out.spots.push([len, v[0], v[1], v[2]]);
      for (const e of list) out.segs.push(...pt(e.A), ...pt(e.B));
    }
  }
  return out;
}

function worstCell(spots) {            // where the ragged border is, in 0.2 m cells of the car frame (x mirrored)
  const bins = new Map();
  for (const [len, x, y, z] of spots) { const k = [Math.abs(x), y, z].map((q) => (Math.floor(q / 0.2) * 0.2).toFixed(1)).join(' '); bins.set(k, (bins.get(k) || 0) + len); }
  const sorted = [...bins.entries()].sort((p, q) => q[1] - p[1]);
  if (VERBOSE) for (const [k, len] of sorted.slice(0, 12)) console.log(`    |x| y z from ${k}: ${len.toFixed(3)} m`);
  return sorted[0] || ['none', 0];
}

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('PASS:', name); } catch (err) { failed++; console.error('FAIL:', err.message); } };

// ---- checks 1 and 3, every model -----------------------------------------------------------------------------------
// Limits of check 3: square centimetres of flank whose straight-line lookup is more than OFF_M away from the true one.
// OFF_M grows with the size of the model's triangles (the lower models are only drawn far from the camera).
// Measured before the fix: 7077, 10963 and 10937 cm2 (worst 48 to 51 mm). After it: 60, 48 and 40 cm2, all of it on
// the one hard step of the flank lookup (z = 2.05, 33 mm), which no triangle size can follow.
const LOOKUP = { 'car_body.glb': { off: 0.004, cm2: 80 }, 'car_body_lod1.glb': { off: 0.008, cm2: 65 }, 'car_body_lod2.glb': { off: 0.016, cm2: 55 } };
const models = [];
for (const file of MODELS) {
  const m = await load(file); models.push(m);
  const r = borders(m, isDark, (p, q) => p !== q);
  console.log(`${file}: paint ${m.area.toFixed(2)} m2, dark ${m.darkArea.toFixed(2)} m2, dark border across smooth panels ${r.border.toFixed(2)} m, of it ragged ${r.ragged.toFixed(3)} m`);
  const [cell, cellLen] = worstCell(r.spots);
  if (SEGS_OUT && file === MODELS[0]) fs.writeFileSync(SEGS_OUT, JSON.stringify(r.segs.map((q) => +q.toFixed(4))));
  check(`${file}: black borders`, () => {
    assert.ok(r.ragged <= MAX_RAGGED_M, `${file}: ${r.ragged.toFixed(3)} m of ragged black border on the paint (allowed ${MAX_RAGGED_M} m)`);
    assert.ok(cellLen <= MAX_SPOT_M, `${file}: ${cellLen.toFixed(3)} m of ragged black border in the cell from |x| y z ${cell} (allowed ${MAX_SPOT_M} m)`);
  });
  const lim = LOOKUP[file.split('/').pop()];
  let cm2 = 0, worst = 0; for (const [off, ar] of m.sideOff) { if (off > worst) worst = off; if (off > lim.off) cm2 += ar * 1e4; }
  if (VERBOSE) for (const t of [0.003, 0.004, 0.006, 0.008, 0.012, 0.016, 0.024]) console.log(`    flank off by more than ${t * 1000} mm: ${m.sideOff.reduce((s, [off, ar]) => s + (off > t ? ar * 1e4 : 0), 0).toFixed(0)} cm2`);
  console.log(`${file}: flank ${m.sideArea.toFixed(2)} m2 in ${m.sideOff.length} triangles, lookup off by more than ${lim.off * 1000} mm on ${cm2.toFixed(0)} cm2, worst ${(worst * 1000).toFixed(1)} mm`);
  if (file === MODELS[0]) {
    console.log(`${file}: chassis side ahead of the sidepod, not looked up from the side: ${m.chassisOther.map((v) => v.toFixed(1)).join(' / ')} cm2 (left / right)`);
    check(`${file}: chassis side`, () => assert.ok(Math.max(...m.chassisOther) <= MAX_CHASSIS_OTHER_CM2, `${file}: ${Math.max(...m.chassisOther).toFixed(0)} cm2 of the chassis side ahead of the sidepod take another view than the side (allowed ${MAX_CHASSIS_OTHER_CM2} cm2)`));
  }
  check(`${file}: flank lookup`, () => assert.ok(cm2 <= lim.cm2, `${file}: the flank lookup is more than ${lim.off * 1000} mm out of place on ${cm2.toFixed(0)} cm2 (allowed ${lim.cm2} cm2)`));
}

// ---- check 2, every team on the model seen up close ----------------------------------------------------------------
// Limits of check 2, metres of ragged colour border per livery on LOD0 / LOD1 / LOD2. Measured before the fix (LOD0):
// McLaren 23.9, Ferrari 7.3, Red Bull 14.2, Mercedes 3.3, Aston Martin 10.9, Williams 17.3, Audi 4.0, Alpine 16.9,
// Haas 12.5, Racing Bulls 10.6, Cadillac 13.9, custom 23.3. Each limit is what was measured after the fix plus 15% and
// 0.05 m, rounded up to 0.1 m. What is left is not zero: it sits where the wing charts meet the body charts and in
// short pieces on tight curves; the bodywork panels the fix covers were looked at in GPU renders.
const COLOUR_LIMIT_M = {
  mclaren: [4.6, 2.7, 0.8],
  ferrari: [1.5, 1.0, 1.1],
  redbull: [3.4, 1.5, 0.9],
  mercedes: [1.0, 0.7, 0.5],
  astonmartin: [3.0, 1.6, 0.7],
  williams: [3.5, 2.4, 1.1],
  audi: [1.2, 0.7, 0.6],
  alpine: [4.5, 2.5, 1.0],
  haas: [2.8, 1.5, 0.9],
  racingbulls: [2.2, 1.5, 0.7],
  cadillac: [3.4, 1.1, 0.6],
  custom: [6.3, 3.6, 1.6],
};
const liveries = ALL_TEAMS.map((id) => ({ id, tv: teamVisual(id) }));
{ const tv = teamVisual(CUSTOM.base); liveries.push({ id: CUSTOM.id, tv: { ...tv, livery: { ...tv.livery, ...CUSTOM.livery } } }); }
for (const { id, tv } of liveries) {
  const px = await paintAtlas(tv);
  const sample = (u, v) => { const i = 4 * texel(u, v); return px[i + 3] < 250 ? 0 : (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]; };
  const differ = (p, q) => Math.abs((p >> 16) - (q >> 16)) > COLOUR_STEP || Math.abs(((p >> 8) & 255) - ((q >> 8) & 255)) > COLOUR_STEP || Math.abs((p & 255) - (q & 255)) > COLOUR_STEP;
  const r = models.map((m) => borders(m, sample, differ));
  console.log(`${id}: colour border across smooth panels ${r.map((q) => q.border.toFixed(1)).join(' / ')} m, of it ragged ${r.map((q) => q.ragged.toFixed(2)).join(' / ')} m`);
  if (VERBOSE) worstCell(r[0].spots);
  const lim = COLOUR_LIMIT_M[id];
  if (lim) check(`${id}: colour borders`, () => r.forEach((q, i) => assert.ok(q.ragged <= lim[i], `${id}: ${q.ragged.toFixed(2)} m of ragged colour border on ${MODELS[i]} (allowed ${lim[i]} m)`)));
}

if (failed) process.exitCode = 1;
else console.log('car paint coverage: all checks pass');
