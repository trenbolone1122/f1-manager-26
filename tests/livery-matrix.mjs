// Compare the paint actually sent to the car with the mesh it lands on. Unlike the
// nominal slot rectangles, this includes the 2026 overrides, badges, plates and numbers.
import { createCanvas, pixels, diff } from './support/node-canvas.mjs';
import * as THREE from 'three';
import assert from 'node:assert/strict';
import { C, G, newGame } from './fm_commercial_dept-helpers.mjs';
import { CUSTOM_TEAM_ID } from '../js/data/season.js';
import { ATLAS_BASE as N, FRAMES, SLOTS, liveryBoxes, paintLivery, pickCarSlotAtUV, preloadLiveryAssets, withMissing, loadMissing } from '../js/livery.js';
import { paintHelmetSkin, preloadHelmetAssets, unrollVisorStrip, helmetSkinKey, exteriorStripUV } from '../js/helmet.js';
import { pickHelmetSlotFromPoint } from '../js/showroom.js';
import { dequantizeScene } from '../js/drive/perf/loaders.js';
import { setSteeringPartner, wheelCoverFor } from '../js/drive/look/livery.js';
import { loadGlbGroup, extractPaintTriangles, baryInTri } from '../tools/audit-livery-uv.mjs';
import { prepareLiveryGeometry } from '../js/drive/look/livery-uv.js';

const season = newGame({ seed: 7 }), options = G.teamEntryOptions(season);
assert.ok(G.foundTeam(season, {
  name: 'Apex Grand Prix', short: 'Apex', code: 'APX', engine: options.engines.find(e => e.ok).id,
  title: options.titles.find(t => t.ok).brand, livery: { mode: 'auto', follow: 'title' },
}).ok);
const teams = Object.keys(season.teams).map(id => ({
  team: C.teamVisual(season, id), drivers: G.lineup(season, id).map(d => G.driverInfo(season, d)),
}));
assert.equal(teams.length, 12);
assert.ok(teams.at(-1).team.id === CUSTOM_TEAM_ID && teams.every(t => t.drivers.length === 2 && t.drivers.every(Boolean)));
const probes = ['samsung', 'figma', 'bmw'];
const car = SLOTS.filter(s => s.area === 'car').map(s => s.id);
const helmets = SLOTS.filter(s => s.area === 'helmet').map(s => s.id);
assert.equal(car.length, 39);
assert.equal(helmets.length, 7);
const swapped = (team, ids, brand) => ({
  ...team, livery: { ...team.livery, slots: { ...team.livery.slots, ...Object.fromEntries(ids.map(id => [id, brand])) } },
});
async function complete(fn) {
  let result;
  for (let i = 0; i < 5; ++i) {
    const miss = withMissing(() => { result = fn(); });
    if (!miss.size || !await loadMissing(miss)) return result;
  }
  throw Error('Paint did not settle');
}
const verbose = process.argv.includes('--verbose');
const problems = new Set();
const fail = (label, problem) => problems.add(label + ': ' + problem);
const length = a => Math.hypot(...a);
const delta = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const unit = a => { const m = length(a); return a.map(x => x / m); };
const median = a => a.sort((x, y) => x - y)[a.length >> 1];

// Separating axes for rotated boxes. Ignore a fraction of one pixel of rounding at the edge.
function overlap(a, b) {
  for (const q of [a, b]) for (const p of [q[1], q[3]]) {
    const [x, y] = unit(delta(p, q[0])), project = v => y * v[0] - x * v[1];
    const A = a.map(project), B = b.map(project);
    if (Math.max(...A) <= Math.min(...B) + 0.4 || Math.max(...B) <= Math.min(...A) + 0.4) return false;
  }
  return true;
}

// Spatial index in atlas pixels, built once for the entire grid at each level of detail.
function surface(tris) {
  const cells = new Map();
  for (const t of tris) {
    for (let y = t.minT >> 4; y <= t.maxT >> 4; ++y) for (let x = t.minS >> 4; x <= t.maxS >> 4; ++x) {
      const k = y * 256 + x;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(t);
    }
  }
  return (x, y, take) => {
    for (const t of cells.get((y >> 4) * 256 + (x >> 4)) || []) {
      if (x < t.minS || x > t.maxS || y < t.minT || y > t.maxT) continue;
      if (baryInTri(x, y, t)) take(t, t.p0.map((p, i) => p + t.ps[i] * (x - t.s0) + t.pt[i] * (y - t.t0)));
    }
  };
}

function inspect(box, sample) {
  const { quad } = box;
  const X = delta(quad[1], quad[0]), Y = delta(quad[3], quad[0]);
  const [x, y] = quad[0].map((v, i) => v + (X[i] + Y[i]) * 0.5);
  const frame = Object.keys(FRAMES).find(f => {
    const [u, v, w, h] = FRAMES[f].rect;
    return x >= u && x < u + w && y >= v && y < v + h;
  });
  if (!frame || frame === 'SW') return [];
  const [ux, uy] = unit(X), [vx, vy] = unit(Y);
  const nx = 19, ny = 11, charts = new Map();
  for (let j = 0; j < ny; ++j) for (let i = 0; i < nx; ++i) {
    const k = j * nx + i, s = (i + 0.5) / nx, t = (j + 0.5) / ny;
    sample(quad[0][0] + s * X[0] + t * Y[0], quad[0][1] + s * X[1] + t * Y[1], (tri, p) => {
      const id = ['M', 'HS', 'FI'].includes(frame) ? (p[0] > 0 ? 'L' : 'R') : frame === 'W' ? (tri.n[2] < 0 ? 'rear' : 'front') : frame;
      if (!charts.has(id)) charts.set(id, new Map());
      const row = charts.get(id);
      // On a compound panel the visible hit is the outside face. A folded
      // return or recessed filler behind it must not count as a gap in it.
      if (row.has(k) && (!['L', 'R'].includes(frame) || Math.abs(row.get(k).p[0]) >= Math.abs(p[0]))) return;
      const along = (a, b) => tri.ps.map((v, d) => a * v + b * tri.pt[d]);
      // Font slant is intentional. Measure the surface perpendicular to the baseline.
      const right = along(ux, uy), down = along(-uy, ux);
      row.set(k, { p, right, down, mirrored: tri.orient < 0 || ux * vy < uy * vx });
    });
  }
  const results = [];
  for (const [face, row] of charts) {
    const hits = [...row.values()];
    const aspect = median(hits.map(p => length(p.right) / length(p.down)));
    const shear = median(hits.map(p => Math.abs(dot(unit(p.right), unit(p.down)))));
    const mirror = hits.filter(p => p.mirrored).length;
    let seam = 0;
    for (const [k, h] of row) {
      for (const [step, size] of [[1, length(X) / nx], [nx, length(Y) / ny]]) {
        if (step === 1 && (k + 1) % nx === 0) continue;
        const next = row.get(k + step);
        if (next) seam = Math.max(seam, length(delta(h.p, next.p)) - 2 * size / Math.abs(FRAMES[frame].m[0]));
      }
    }
    results.push({ face, cover: hits.length / (nx * ny), aspect, shear, mirror, seam,
      w: length(X), h: length(Y), height: length(Y) / Math.abs(FRAMES[frame].m[0]) });
  }
  return results;
}

// Covers use the wheel's own UV0. The deck instead uses a UV2 patch on a
// rotating mesh. The atlas must survive a replacement and a removal.
async function wheels(team) {
  const wheel = { group: new THREE.Group() };
  let decal, prev, disposal = 0;
  for (const brand of [...probes, null]) {
    const visual = swapped(team, ['steeringWheel', 'wheelCover'], brand);
    const label = team.id + '/' + brand, map = new THREE.Texture();
    map.addEventListener('dispose', () => fail(label, 'deck released the shared car atlas'));
    setSteeringPartner(wheel, { team: visual, liveryMap: map });
    if (brand) {
      if (!decal) {
        decal = wheel.partner;
        decal.geometry.addEventListener('dispose', () => ++disposal);
        decal.material.addEventListener('dispose', () => ++disposal);
      }
      assert.equal(wheel.partner, decal);
      assert.equal(decal.parent, wheel.group);
      assert.equal(decal.material.map, map);
      assert.ok(decal.position.y > 0.091 && decal.position.y < 0.092);
      const uv = decal.geometry.attributes.uv2, [x, y, w, h] = FRAMES.SW.rect;
      for (let i = 0; i < uv.count; i++) {
        const s = uv.getX(i) * N, t = (1 - uv.getY(i)) * N;
        assert.ok(s >= x && s <= x + w && t >= y && t <= y + h);
      }
    } else {
      assert.ok(!wheel.partner && !decal.parent && disposal === 2);
    }
    const cover = wheelCoverFor(visual);
    if (!cover && !brand) continue;
    assert.ok(cover && await cover.ready);
    assert.ok(!cover.map.flipY && cover.map.channel === 0);
    const data = pixels(cover.map.image), size = cover.map.image.width;
    if (prev) {
      const d = diff(prev, data, size, size);
      if (d.n < 20 || d.y0 > size * 0.4 || d.y1 < size * 0.6) fail(label, 'wheel cover did not update on both halves');
    }
    prev = data;
    let disposed = false;
    cover.map.addEventListener('dispose', () => { disposed = true; });
    cover.release();
    assert.ok(disposed);
  }
}

async function bodies() {
  const cv = createCanvas(N, N), cases = [];
  // Focused geometry regression: node tests/livery-matrix.mjs --car --team audi
  const ix = process.argv.indexOf('--team');
  const cars = ix === -1 ? teams : teams.filter(({ team }) => team.id === process.argv[ix + 1]);
  assert.ok(cars.length, 'unknown team');
  await preloadLiveryAssets();
  for (const { team } of cars) await wheels(team);
  for (const { team, drivers } of cars) for (const brand of ['stock', ...probes]) {
    const v = brand === 'stock' ? team : swapped(team, car, brand);
    await complete(() => paintLivery(cv, v, [drivers[0].num]));
    const boxes = liveryBoxes(cv);
    const label = team.id + '/' + brand;
    const decals = boxes.filter(b => car.includes(b.tag));
    for (const id of car) if (id !== 'wheelCover' && v.livery.slots[id] && !decals.some(d => d.tag === id)) fail(label, 'missing ' + id);
    for (const { tag, quad } of decals) {
      for (const b of boxes) if (b.tag !== tag && overlap(quad, b.quad)) fail(label, tag + ' overlaps ' + b.tag);
      const [s, t] = quad[0].map((x, i) => (x + quad[2][i]) / (2 * N));
      const got = pickCarSlotAtUV(s, 1 - t, { canvas: cv, teamId: team.id });
      if (got !== tag) fail(label, tag + ' picks ' + got);
    }
    cases.push({ label, decals });
  }
  for (const lod of [0, 1, 2]) {
    const file = 'assets/models/parts/car_body' + (lod ? '_lod' + lod : '') + '.glb';
    const root = await loadGlbGroup(file);
    prepareLiveryGeometry(root, { attachNumberDecal: false });
    const sample = surface(extractPaintTriangles(root)), cached = new Map();
    let count = 0;
    for (const { label, decals } of cases) for (const b of decals) {
      if (b.tag === 'steeringWheel') continue;
      const k = JSON.stringify(b.quad);
      if (!cached.has(k)) cached.set(k, inspect(b, sample));
      const results = cached.get(k);
      if (!results.length) fail(label, b.tag + ' missing at LOD' + lod);
      for (const r of results) {
        ++count;
        const dimensions = [r.w, r.h].map(n => n.toFixed(1)).join('x');
        const line = [label, b.tag, lod, r.face, (r.cover * 100).toFixed(1), r.aspect.toFixed(3), r.shear.toFixed(3), r.mirror, Math.round(1000 * r.seam), dimensions].join(' ');
        if (verbose) console.log(line);
        // Keep strict ratios on full-detail panels. Decimation can move an
        // edge of the small patches a few mm: bound both the physical error
        // and the fraction lost. Never allow a mirror or a separated panel.
        const edge = [0, 0.004, 0.008][lod] / r.height;
        if (r.mirror || r.seam > 0.025 || r.cover < Math.max(0.75, 1 - Math.max(0.06, edge)) ||
            Math.abs(r.aspect - 1) > Math.max(0.075, edge) || r.shear > Math.max(0.12, edge)) fail(label, line);
      }
    }
    console.log('LOD' + lod + ': ' + count + ' painted faces');
  }
  console.log('Car: ' + cases.length + ' paints, 3 detail levels');
}

// Build a per-texel hit map from the shipped shell, not an ideal sphere.
// Helmet maps have a downward V axis. Preserve handedness on both sides.
const size = 512;
const twoSides = new Set(['helmetSide', 'helmetChinSide', 'helmetLowerSide']);
function shellMap(o) {
  const g = o.geometry.clone().applyMatrix4(o.matrixWorld).translate(0, -0.700, -0.120);
  const uv = g.attributes.uv, pos = g.attributes.position;
  const glass = o.name.includes('Visor');
  for (let i = 0; i < uv.count; i++) {
    if (!glass) uv.setY(i, 1 - uv.getY(i));
    else if (uv.getX(i) >= 0.25) uv.setXY(i, 0, 0);
    else {
      const [s, t] = exteriorStripUV(pos.getX(i), pos.getY(i), pos.getZ(i));
      uv.setXY(i, s, 1 - t);
    }
  }
  const shell = new THREE.Mesh(g);
  shell.material.name = 'paint';
  const sample = surface(extractPaintTriangles(shell, 'uv')), zones = new Map();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    sample((x + 0.5) * N / size, (y + 0.5) * N / size, (tri, p) => {
      if (glass && (p[1] < 0.030 || p[1] > 0.049)) return;
      const slot = pickHelmetSlotFromPoint(...p, o.name);
      const face = slot + (twoSides.has(slot) ? (p[0] > 0 ? 'L' : 'R') : '');
      if (!zones.has(face)) zones.set(face, []);
      zones.get(face).push(4 * (y * size + x));
    });
  }
  const expected = glass ? ['helmetVisor'] : helmets.flatMap(id => twoSides.has(id) ? [id + 'L', id + 'R'] : [id]);
  assert.deepEqual([...zones.keys()].sort(), expected.sort(), o.name);
  return { name: o.name, zones };
}

function helmetPixels(c) {
  const strip = createCanvas(256, 16);
  assert.ok(unrollVisorStrip(c, strip));
  return { skin: pixels(c), strip: pixels(strip) };
}
async function heads() {
  await preloadHelmetAssets();
  const maps = [];
  for (const file of ['driver', 'driver_lod1']) {
    const root = await loadGlbGroup('assets/models/parts/' + file + '.glb', { geometryOnly: true });
    dequantizeScene(root);
    root.updateMatrixWorld(true);
    root.traverse(o => {
      if (o.isMesh && /^(Helmet_Shell|Driver(Ext|Mid|Far)_Helmet|DriverExt_Visor(Wheel)?)$/.test(o.name)) maps.push(shellMap(o));
    });
  }
  assert.equal(maps.length, 6);
  let count = 0;
  for (const { team, drivers } of teams) for (const d of drivers) {
    const empty = swapped(team, helmets, null);
    const paint = async tv => helmetPixels((await complete(() => paintHelmetSkin(d, tv, size, { model: true }))).canvas);
    const blank = await paint(empty);
    for (const id of helmets) {
      const single = swapped(empty, [id], probes[0]);
      const changed = helmetSkinKey(d, empty, size) !== helmetSkinKey(d, single, size);
      const fixed = id === 'helmetTop' && d.id === 'hamilton';
      assert.equal(changed, !fixed, d.id + '/' + id);
      // Compare with only this slot changed. A high side wordmark can
      // extend into the crown's picking region without touching its art.
      if (fixed) assert.equal(diff((await paint(single)).skin, blank.skin, size, size, 0).n, 0);
    }
    for (const brand of ['stock', ...probes]) {
      const tv = brand === 'stock' ? team : swapped(team, helmets, brand);
      const label = team.id + '/' + d.id + '/' + brand, data = await paint(tv);
      ++count;
      for (const { name, zones } of maps) for (const [zone, indices] of zones) {
        const id = zone.replace(/[LR]$/, '');
        const fixed = id === 'helmetTop' && d.id === 'hamilton';
        if (!tv.livery.slots[id] || fixed) continue;
        let n = 0;
        for (const i of indices) {
          const a = data.skin, b = blank.skin;
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 72) ++n;
        }
        if (verbose) console.log(label, name, zone, n);
        if (n < 5) fail(label, name + ' ' + zone + ' ' + n + ' changed pixels');
      }
      if (tv.livery.slots.helmetVisor && diff(data.strip, blank.strip, 256, 16).n < 5) fail(label, 'missing visor strip');
    }
  }
  console.log('Helmet: ' + count + ' paints plus ' + teams.length * 2 + ' blank controls, ' + maps.length + ' meshes');
}
if (!process.argv.includes('--helmet')) await bodies();
if (!process.argv.includes('--car')) await heads();
console.log('Matrix failures: ' + problems.size);
for (const message of problems) console.error(message);
if (problems.size) process.exitCode = 1;
