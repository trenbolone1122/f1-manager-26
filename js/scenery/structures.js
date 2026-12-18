// Trackside structures: start gantry with working lights, pit building, grandstands with crowd, sponsor boards and
// overhead banners, distance boards, marshal posts, TV towers, floodlight rigs, bridge decks. Static parts go into
// the shared batch; only the start lights and the floodlight glow are separate objects. Owner: track_builder.
import * as THREE from 'three';
import { PIT, hash01 } from '../trackpath.js';
import { Batch, mulberry } from './batch.js';
import { videoBoard } from './video-board.js';
import { STAND } from './plan.js';
import { dressGrandstand, eventPalette, pitTerraces } from './event-architecture.js';
import { barrierKind } from './barriers.js';
import { frameBoxSolid, frameCylSolid } from '../drive/world/kit/colliders.js';

// local frame: a along T, b along B, y up
function frame(ox, oy, oz, tx, tz, bx, bz) {
  return {
    ox, oy, oz, tx, tz, bx, bz,
    p: (a, b, y) => [ox + a * tx + b * bx, oy + y, oz + a * tz + b * bz],
    n: (a, b, y) => { const l = Math.hypot(a, b, y) || 1; return [(a * tx + b * bx) / l, y / l, (a * tz + b * bz) / l]; },
  };
}
// quad from four local points (perimeter order); uv rect maps to corners 0:(u0,v0) 1:(u1,v0) 2:(u1,v1) 3:(u0,v1)
function fq(buf, F, P, N, uv, col) {
  const n = F.n(N[0], N[1], N[2]), u = uv || [0, 0, 1, 1], c = col || [1, 1, 1];
  const UV = [[u[0], u[1]], [u[2], u[1]], [u[2], u[3]], [u[0], u[3]]];
  const id = P.map((q, i) => { const p = F.p(q[0], q[1], q[2]); return buf.v(p[0], p[1], p[2], n[0], n[1], n[2], UV[i][0], UV[i][1], c[0], c[1], c[2]); });
  buf.quad(id[0], id[1], id[2], id[3]);
}
// box in the local frame; faces: 'a-','a+','b-','b+','top','bottom'
function fbox(buf, F, a0, a1, b0, b1, y0, y1, col, skip = '') {
  const s = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  if (!skip.includes('b-')) fq(buf, F, [[a0, b0, y0], [a1, b0, y0], [a1, b0, y1], [a0, b0, y1]], [0, -1, 0], null, col);
  if (!skip.includes('b+')) fq(buf, F, [[a1, b1, y0], [a0, b1, y0], [a0, b1, y1], [a1, b1, y1]], [0, 1, 0], null, col);
  if (!skip.includes('a-')) fq(buf, F, [[a0, b1, y0], [a0, b0, y0], [a0, b0, y1], [a0, b1, y1]], [-1, 0, 0], null, s(col, 0.9));
  if (!skip.includes('a+')) fq(buf, F, [[a1, b0, y0], [a1, b1, y0], [a1, b1, y1], [a1, b0, y1]], [1, 0, 0], null, s(col, 0.9));
  if (!skip.includes('top')) fq(buf, F, [[a0, b0, y1], [a1, b0, y1], [a1, b1, y1], [a0, b1, y1]], [0, 0, 1], null, col);
  if (!skip.includes('bottom')) fq(buf, F, [[a0, b0, y0], [a1, b0, y0], [a1, b1, y0], [a0, b1, y0]], [0, 0, -1], null, s(col, 0.55));
}

const STEEL = [0.2, 0.21, 0.23], CONC = [0.62, 0.62, 0.6], WHITE = [0.9, 0.9, 0.88], DARK = [0.09, 0.09, 0.1];

export function buildStructures(ctx) {
  const { path, stations, batch, scn, terrain, quality, atlas, plan, group } = ctx;
  const rand = mulberry(scn.seed + 5), L = path.length, a = {}, t = {};
  const event = eventPalette(scn.id);
  const disposables = [], dyn = [];
  // frame on the track at s: T = forward, B = left normal * sg
  const trackFrame = (s, d = 0, sg = 1, y = 0) => { path.at(s, a); return frame(a.x + d * a.nx, a.y + y, a.z + d * a.nz, a.tx, a.tz, sg * a.nx, sg * a.nz); };
  const edgeAt = s => path.edge(path.wrap(s));
  const wallAt = (s, sg) => { const e = edgeAt(s); return sg > 0 ? e.wallL : e.wallR; };
  const groundY = (x, z) => terrain.sample(x, z, t).y;
  const P = (key, x, z) => batch.get(key, x, z);
  const leg = (scn.propLegacy || (scn.propLegacy = {}));
  // Per-category legacy index-range collector matching barriers.js { key, v0, firstIdx, vFirst, ranges } schema
  const legByCat = {
    gantries: new Map(),
    pitBuilding: new Map(),
    raceControl: new Map(),
    grandstands: new Map(),
    floodlights: new Map(),
  };
  const addLegRange = (cat, buf, start, end) => {
    if (!(end > start)) return;
    const byBuf = legByCat[cat];
    let ent = byBuf.get(buf);
    if (!ent) { ent = { buf, ranges: [] }; byBuf.set(buf, ent); }
    const r = ent.ranges;
    if (r.length && r[r.length - 1][1] === start) r[r.length - 1][1] = end;
    else r.push([start, end]);
  };
  const recCat = (cat, buf, fn) => {
    const start = buf.idx.length;
    fn();
    addLegRange(cat, buf, start, buf.idx.length);
  };
  const layout = (scn.propLayout || (scn.propLayout = {}));
  const sLayout = (layout.structures = {
    startGantry: null, banners: [], stands: [], boards: [],
    brakingBoards: [], marshalPosts: [], tvTowers: [], bigScreens: [],
    floodlights: [], bridgeRuns: [],
  });
  // Unified procedural kit instance list consumed by js/drive/world/props.js
  // Each entry: { piece, category, s, matrix (16 floats, det > 0), tintA [r,g,b,seed], tintB [r,g,b,extra], radius }
  const kitInstances = (layout.instances = []);
  const extraSolids = (layout.extraSolids = []);
  const pushExtraBox = (F, a0, a1, b0, b1, y0, y1, kind, opts) => {
    const s = frameBoxSolid(F.ox, F.oy, F.oz, F.tx, F.tz, F.bx, F.bz, a0, a1, b0, b1, y0, y1, kind, opts);
    if (s) extraSolids.push(s);
  };
  const pushExtraCyl = (F, ca, cb, y0, y1, r, kind, opts) => {
    const s = frameCylSolid(F.ox, F.oy, F.oz, F.tx, F.tz, F.bx, F.bz, ca, cb, y0, y1, r, kind, opts);
    if (s) extraSolids.push(s);
  };
  const pushInst = (piece, category, s, ox, oy, oz, zx, zz, sx = 1, sy = 1, sz = 1, tintA = null, tintB = null, radius = 14) => {
    const zl = Math.hypot(zx, zz) || 1;
    const nzx = zx / zl, nzz = zz / zl;
    // Right-handed frame: Y = (0,1,0), Z = (nzx,0,nzz), X = Y x Z = (nzz,0,-nzx) -> det = +sx*sy*sz > 0
    const xx = nzz, xz = -nzx;
    kitInstances.push({
      piece,
      category,
      s,
      matrix: [
        xx * sx, 0,  xz * sx, 0,
        0,       sy, 0,       0,
        nzx * sz, 0, nzz * sz, 0,
        ox,      oy, oz,      1,
      ],
      tintA: tintA || [0.75, 0.14, 0.14, 0.25],
      tintB: tintB || [0.85, 0.85, 0.85, 0.0],
      radius,
    });
  };
  let seqI = Math.floor(rand() * 50);
  const nextSponsor = () => atlas.seq[(seqI++) % atlas.seq.length];

  // ------------------------------------------------------------------ gantries
  // spans the track at s between d = dl (left, positive) and d = -dr; returns the frame used
  function gantry(s, dl, dr, height, opt = {}) {
    path.at(s, a);
    const F = frame(a.x, a.y, a.z, a.nx, a.nz, -a.tx, -a.tz);        // a = towards the left, b = towards oncoming cars, so 'b-' faces away
    const buf = P('prop', a.x, a.z), th = opt.beam || 0.9, cw = 0.42;
    const gl = groundY(a.x + dl * a.nx, a.z + dl * a.nz) - a.y, gr = groundY(a.x - dr * a.nx, a.z - dr * a.nz) - a.y;
    recCat('gantries', buf, () => {
      fbox(buf, F, dl - cw / 2, dl + cw / 2, -cw / 2, cw / 2, Math.min(0, gl) - 0.5, height + th, STEEL);
      fbox(buf, F, -dr - cw / 2, -dr + cw / 2, -cw / 2, cw / 2, Math.min(0, gr) - 0.5, height + th, STEEL);
      // truss: top and bottom chords with a dark web between
      fbox(buf, F, -dr, dl, -0.3, 0.3, height + th - 0.14, height + th, STEEL);
      fbox(buf, F, -dr, dl, -0.3, 0.3, height, height + 0.14, STEEL);
      fbox(buf, F, -dr, dl, -0.05, 0.05, height + 0.14, height + th - 0.14, [0.13, 0.135, 0.15], 'top bottom');
    });
    // the legs stand beside the road, full height: the camera survey keeps them out of the middle of a picture (scn.posts)
    (scn.posts || (scn.posts = [])).push({ x: a.x + dl * a.nx, z: a.z + dl * a.nz, top: a.y + height + th }, { x: a.x - dr * a.nx, z: a.z - dr * a.nz, top: a.y + height + th });
    return F;
  }

  // ------------------------------------------------------------------ start lights
  const lights = { pods: [], n: -1 };
  {
    const s = plan.gantryS, e = edgeAt(s);
    const pitL = e.pitWallD !== null && e.pitWallD > 0, pitR = e.pitWallD !== null && e.pitWallD < 0;
    const dl = pitL ? e.pitWallD : e.wallL + 0.9;
    const dr = pitR ? -e.pitWallD : e.wallR + 0.9;
    const H = 6.4, F = gantry(s, dl, dr, H, { beam: 1.0 });
    path.at(s, a);
    sLayout.startGantry = { s, dl, dr, H, beam: 1.0, x: a.x, y: a.y, z: a.z, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, h: a.h };
    const mid = (dl - dr) / 2;
    const lightMid = Math.max(-dr + 4.8, Math.min(dl - 4.8, 0));
    // Emit procedural start gantry towers, modular 4 m Warren truss spans, and FIA 5-pod hooded start light rig
    {
      const pL = F.p(dl, 0, 0), pR = F.p(-dr, 0, 0);
      pushInst('start_gantry_tower', 'gantries', s, pL[0], pL[1], pL[2], -a.tx, -a.tz, 1, 1, 1, [0.82, 0.10, 0.08, 0.11], null, 9);
      pushInst('start_gantry_tower', 'gantries', s, pR[0], pR[1], pR[2], -a.tx, -a.tz, 1, 1, 1, [0.82, 0.10, 0.08, 0.23], null, 9);
      const spanW = dl + dr, nSpans = Math.max(1, Math.round(spanW / 4.0)), stepW = spanW / nSpans;
      for (let k = 0; k < nSpans; k++) {
        const ac = -dr + (k + 0.5) * stepW, pS = F.p(ac, 0, 0);
        pushInst('start_gantry_span', 'gantries', s, pS[0], pS[1], pS[2], -a.tx, -a.tz, stepW / 4.0, 1, 1, [0.82, 0.10, 0.08, (k * 37 % 255) / 255], null, 6);
      }
      const pRig = F.p(lightMid, 0, 0);
      pushInst('start_light_rig', 'gantries', s, pRig[0], pRig[1], pRig[2], -a.tx, -a.tz, 1, 1, 1, [0.82, 0.10, 0.08, 0.41], null, 7);
    }
    const buf = P('prop', a.x, a.z), sb = P('sign', a.x, a.z);
    // light board hangs under the beam; five pods centered over the starting grid, counted from the drivers' left
    const pw = 0.62, ph = 1.3, gap = 0.5, y1 = H - 0.08, y0 = y1 - ph;
    recCat('gantries', buf, () => fbox(buf, F, lightMid - 4.4, lightMid + 4.4, 0.05, 0.3, y0 - 0.12, y1 + 0.02, DARK));
    const lampGeo = new THREE.CircleGeometry(0.2, 20), glowTex = ctx.tex.glow;
    disposables.push(lampGeo);
    for (let i = 0; i < 5; i++) {
      const ac = lightMid + (2 - i) * (pw + gap);
      recCat('gantries', buf, () => fbox(buf, F, ac - pw / 2, ac + pw / 2, 0.3, 0.42, y0, y1, [0.02, 0.02, 0.022]));
      const mat = new THREE.MeshBasicMaterial({ color: 0x1a0503, toneMapped: false, fog: false });
      const gmat = new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff2408, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
      const pod = new THREE.Group();
      for (const ly of [y0 + 0.33, y0 + 0.92]) {
        const p = F.p(ac, 0.435, ly), m = new THREE.Mesh(lampGeo, mat);
        m.position.set(p[0], p[1], p[2]); m.rotation.y = a.h + Math.PI; pod.add(m);
        const q = F.p(ac, 0.47, ly), gm = new THREE.Mesh(lampGeo, gmat);
        gm.position.set(q[0], q[1], q[2]); gm.rotation.y = a.h + Math.PI; gm.scale.setScalar(5.5); gm.visible = false; gm.renderOrder = 5; pod.add(gm);
      }
      // unlit upper pair (the real panel has more lamps than the start sequence uses)
      disposables.push(mat, gmat);
      group.add(pod); lights.pods.push({ mat, pod });
    }
    // Framed 3D aluminum-composite (ACM) fascia cassette + anodized perimeter bezel + boxed side returns
    // Emitted outside recCat('gantries') so panels stay framed with the procedural kit gantries in driven & watched races.
    const emitSignFascia = (ox, oz, Fm, ac, bw, y0, y1, faceB) => {
      const pb = P('prop', ox, oz), mb = P('pk_metal', ox, oz);
      const a0 = ac - bw * 0.5, a1 = ac + bw * 0.5;
      const coreB = faceB - 0.018;
      // Dark anthracite ACM structural cassette backing (18 mm behind sign quad -> zero z-fighting!)
      fbox(pb, Fm, a0 - 0.04, a1 + 0.04, -coreB, coreB, y0 - 0.035, y1 + 0.035, [0.13, 0.14, 0.16]);
      if (quality === 'low') return;
      const fm = 0.052, lipB = faceB + 0.042;
      const ANOD_F = [0.14, 0.15, 0.17], GALV_F = [0.58, 0.61, 0.65];
      // Extruded dark anodized top & bottom horizontal bezel rails + non-overlapping boxed side returns
      fbox(mb, Fm, a0 - fm, a1 + fm, -lipB, lipB, y1 - 0.008, y1 + fm, ANOD_F);
      fbox(mb, Fm, a0 - fm, a1 + fm, -lipB, lipB, y0 - fm, y0 + 0.008, ANOD_F);
      fbox(mb, Fm, a0 - fm - 0.018, a0 + 0.012, -lipB, lipB, y0 + 0.010, y1 - 0.010, ANOD_F, 'top bottom');
      fbox(mb, Fm, a1 - 0.012, a1 + fm + 0.018, -lipB, lipB, y0 + 0.010, y1 - 0.010, ANOD_F, 'top bottom');
      // Subtle brushed-aluminum outer drip reveal strips strictly outside top bezel rail faces
      fbox(mb, Fm, a0 - fm, a1 + fm, lipB + 0.002, lipB + 0.016, y1 + fm - 0.020, y1 + fm, GALV_F);
      fbox(mb, Fm, a0 - fm, a1 + fm, -lipB - 0.016, -lipB - 0.002, y1 + fm - 0.020, y1 + fm, GALV_F);
      // Galvanized rear clamping cleats anchoring cassette to the truss chords (clear of top/bottom bezel faces!)
      for (const frac of [-0.32, 0.32]) {
        const ca = ac + bw * frac;
        fbox(mb, Fm, ca - 0.045, ca + 0.045, -coreB, coreB, y1 + fm + 0.002, y1 + fm + 0.058, GALV_F);
        fbox(mb, Fm, ca - 0.045, ca + 0.045, -coreB, coreB, y0 - fm - 0.058, y0 - fm - 0.002, GALV_F);
      }
    };
    // partner band on the beam, both faces, wrapped in 3D framed ACM fascia housings
    const cell = 'board:series', has = atlas.has(cell), bh = 0.86, bw = bh * atlas.aspect, reps = Math.max(1, Math.floor((dl + dr - 1) / (bw + 0.5)));
    for (let k = 0; k < reps; k++) {
      const ac = mid + (k - (reps - 1) / 2) * (bw + 0.5), nm = has && k % 2 === 0 ? cell : nextSponsor();
      emitSignFascia(a.x, a.z, F, ac, bw, H + 0.07, H + 0.07 + bh, 0.33);
      fq(sb, F, [[ac + bw / 2, 0.33, H + 0.07], [ac - bw / 2, 0.33, H + 0.07], [ac - bw / 2, 0.33, H + 0.07 + bh], [ac + bw / 2, 0.33, H + 0.07 + bh]], [0, 1, 0], atlas.uv(nm));
      fq(sb, F, [[ac - bw / 2, -0.33, H + 0.07], [ac + bw / 2, -0.33, H + 0.07], [ac + bw / 2, -0.33, H + 0.07 + bh], [ac - bw / 2, -0.33, H + 0.07 + bh]], [0, -1, 0], atlas.uv(nm));
    }
  }
  const setStartLights = n => {
    n = Math.max(0, Math.min(5, n | 0)); if (n === lights.n) return; lights.n = n;
    lights.pods.forEach((p, i) => { const on = i < n; p.mat.color.setRGB(on ? 1 : 0.1, on ? 0.06 : 0.02, on ? 0.02 : 0.012); p.pod.children.forEach((m, k) => { if (k % 2 === 1) m.visible = on; }); });
  };
  setStartLights(0);

  // ------------------------------------------------------------------ overhead banners
  for (let bi = 0; bi < plan.banners.length; bi++) {
    const b = plan.banners[bi];
    const e = edgeAt(b.s), dl = e.wallL + 0.9, dr = e.wallR + 0.9, H = 6.6, bh = 1.9, F = gantry(b.s, dl, dr, H, { beam: bh + 0.3 });
    path.at(b.s, a);
    sLayout.banners.push({ s: b.s, dl, dr, H, bh, beam: bh + 0.3, x: a.x, y: a.y, z: a.z, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, h: a.h });
    // Procedural overhead banner lattice towers + 4 m modular spans
    {
      const pL = F.p(dl, 0, 0), pR = F.p(-dr, 0, 0);
      pushInst('banner_gantry_tower', 'gantries', b.s, pL[0], pL[1], pL[2], -a.tx, -a.tz, 1, 1, 1, [0.75, 0.14, 0.14, (bi * 43 + 7) % 255 / 255], null, 10);
      pushInst('banner_gantry_tower', 'gantries', b.s, pR[0], pR[1], pR[2], -a.tx, -a.tz, 1, 1, 1, [0.75, 0.14, 0.14, (bi * 43 + 19) % 255 / 255], null, 10);
      const spanW = dl + dr, nSpans = Math.max(1, Math.round(spanW / 4.0)), stepW = spanW / nSpans;
      for (let k = 0; k < nSpans; k++) {
        const ac = -dr + (k + 0.5) * stepW, pS = F.p(ac, 0, 0);
        pushInst('banner_gantry_span', 'gantries', b.s, pS[0], pS[1], pS[2], -a.tx, -a.tz, stepW / 4.0, 1, 1, [0.75, 0.14, 0.14, ((bi * 19 + k * 31) % 255) / 255], null, 7);
      }
    }
    const sb = P('sign', a.x, a.z), pb = P('prop', a.x, a.z), mb = P('pk_metal', a.x, a.z), eb = P('emis', a.x, a.z);
    const bw = bh * atlas.aspect, reps = Math.max(1, Math.floor((dl + dr - 0.6) / (bw + 0.4))), nm = nextSponsor(), mid = (dl - dr) / 2;
    const ANOD_B = [0.13, 0.14, 0.16], GALV_B = [0.58, 0.61, 0.65];
    for (let k = 0; k < reps; k++) {
      const ac = mid + (k - (reps - 1) / 2) * (bw + 0.4);
      const a0 = ac - bw * 0.5, a1 = ac + bw * 0.5, y0 = H + 0.2, y1 = H + 0.2 + bh;
      // 3D ACM cassette backing (18 mm behind ±0.34 sign quads!) + non-overlapping anodized perimeter frame & boxed side returns
      fbox(pb, F, a0 - 0.05, a1 + 0.05, -0.322, 0.322, y0 - 0.05, y1 + 0.05, [0.13, 0.14, 0.16]);
      if (quality !== 'low') {
        const fm = 0.068, lipB = 0.388;
        fbox(mb, F, a0 - fm, a1 + fm, -lipB, lipB, y1 - 0.01, y1 + fm, ANOD_B);
        fbox(mb, F, a0 - fm, a1 + fm, -lipB, lipB, y0 - fm, y0 + 0.01, ANOD_B);
        fbox(mb, F, a0 - fm - 0.022, a0 + 0.014, -lipB, lipB, y0 + 0.012, y1 - 0.012, ANOD_B, 'top bottom');
        fbox(mb, F, a1 - 0.014, a1 + fm + 0.022, -lipB, lipB, y0 + 0.012, y1 - 0.012, ANOD_B, 'top bottom');
        // Brushed metallic drip trim strictly outside top bezel + galvanized truss clamping cleats clear of top/bottom rails
        fbox(mb, F, a0 - fm, a1 + fm, lipB + 0.002, lipB + 0.018, y1 + fm - 0.022, y1 + fm, GALV_B);
        fbox(mb, F, a0 - fm, a1 + fm, -lipB - 0.018, -lipB - 0.002, y1 + fm - 0.022, y1 + fm, GALV_B);
        for (const frac of [-0.34, 0, 0.34]) {
          const ca = ac + bw * frac;
          fbox(mb, F, ca - 0.05, ca + 0.05, -0.32, 0.32, y1 + fm + 0.002, y1 + fm + 0.066, GALV_B);
          fbox(mb, F, ca - 0.05, ca + 0.05, -0.32, 0.32, y0 - fm - 0.066, y0 - fm - 0.002, GALV_B);
        }
      }
      fq(sb, F, [[ac + bw / 2, 0.34, H + 0.2], [ac - bw / 2, 0.34, H + 0.2], [ac - bw / 2, 0.34, H + 0.2 + bh], [ac + bw / 2, 0.34, H + 0.2 + bh]], [0, 1, 0], atlas.uv(nm));
      fq(sb, F, [[ac - bw / 2, -0.34, H + 0.2], [ac + bw / 2, -0.34, H + 0.2], [ac + bw / 2, -0.34, H + 0.2 + bh], [ac - bw / 2, -0.34, H + 0.2 + bh]], [0, -1, 0], atlas.uv(nm));
    }
    // Centered Overhead FIA Digital Marshal / DRS LED Gantry Pod bolted cleanly beneath lower box-girder (y = 5.44..6.26 m)
    if (quality !== 'low') {
      const pMid = Math.max(-dr + 3.2, Math.min(dl - 3.2, 0));
      const pW = 1.08, pY0 = 5.44, pY1 = 6.22;
      // Twin dark-steel flanged mounting struts + upper flange clamp saddles (non-overlapping Z bounds!)
      for (const sx of [-0.74, 0.74]) {
        fbox(mb, F, pMid + sx - 0.055, pMid + sx + 0.055, -0.08, 0.08, pY1 + 0.002, H - 0.162, ANOD_B);
        fbox(mb, F, pMid + sx - 0.14, pMid + sx + 0.14, -0.22, 0.22, H - 0.16, H + 0.04, GALV_B);
      }
      // Chamfered weatherproof aluminum LED pod chassis + rear heat-sink service module (20 mm clear of optical face!)
      fbox(mb, F, pMid - pW, pMid + pW, -0.15, 0.148, pY0, pY1, ANOD_B);
      fbox(mb, F, pMid - 0.64, pMid + 0.64, -0.24, -0.152, pY0 + 0.10, pY1 - 0.10, [0.22, 0.24, 0.27]);
      // Anti-glare projecting top brow & side cheek sun-shields strictly outside chassis X/Y/B bounds
      fbox(mb, F, pMid - pW - 0.045, pMid + pW + 0.045, 0.150, 0.36, pY1 + 0.002, pY1 + 0.052, ANOD_B);
      fbox(mb, F, pMid - pW - 0.045, pMid - pW - 0.002, 0.150, 0.30, pY0, pY1, ANOD_B);
      fbox(mb, F, pMid + pW + 0.002, pMid + pW + 0.045, 0.150, 0.30, pY0, pY1, ANOD_B);
      // Matte-black recessed LED matrix optical face (18 mm proud of chassis front 0.148!)
      fbox(pb, F, pMid - pW + 0.08, pMid + pW - 0.08, 0.150, 0.168, pY0 + 0.07, pY1 - 0.07, [0.025, 0.028, 0.032]);
      // Subtle FIA green-track digital marshal status corner bars & overhead lane-open chevron strip (16 mm proud of optical face!)
      const LED_GRN = [0.16, 0.92, 0.34], LED_AMB = [0.95, 0.68, 0.12];
      fq(eb, F, [[pMid + 0.88, 0.184, pY0 + 0.14], [pMid + 0.72, 0.184, pY0 + 0.14], [pMid + 0.72, 0.184, pY1 - 0.14], [pMid + 0.88, 0.184, pY1 - 0.14]], [0, 1, 0], null, LED_GRN);
      fq(eb, F, [[pMid - 0.72, 0.184, pY0 + 0.14], [pMid - 0.88, 0.184, pY0 + 0.14], [pMid - 0.88, 0.184, pY1 - 0.14], [pMid - 0.72, 0.184, pY1 - 0.14]], [0, 1, 0], null, LED_GRN);
      // Center green lane status bars (DRS / Track Clear indicator)
      fq(eb, F, [[pMid + 0.44, 0.184, pY0 + 0.34], [pMid - 0.44, 0.184, pY0 + 0.34], [pMid - 0.44, 0.184, pY0 + 0.46], [pMid + 0.44, 0.184, pY0 + 0.46]], [0, 1, 0], null, LED_GRN);
      // Subtle corner amber safety beacons on top brow
      for (const sx of [-0.90, 0.90]) {
        fq(eb, F, [[pMid + sx + 0.07, 0.184, pY1 - 0.12], [pMid + sx - 0.07, 0.184, pY1 - 0.12], [pMid + sx - 0.07, 0.184, pY1 - 0.06], [pMid + sx + 0.07, 0.184, pY1 - 0.06]], [0, 1, 0], null, LED_AMB);
      }
    }
  }

  // ------------------------------------------------------------------ pit building
  if (plan.pitBuilding) {
    const pb = plan.pitBuilding, pit = path.pit, sg = pit.sign, D = pb.depth, HT = pb.height, OV = 2.6;
    const inside = st => { const o = path.wrap(st.s - pit.entryS); return o >= pb.o0 - 1e-6 && o <= pb.o1 + 1e-6 && st.e.pitLaneD !== null; };
    const wl = st => (sg > 0 ? st.e.wallL : st.e.wallR);
    const u = st => (path.wrap(st.s - pit.entryS) - (pb.ob0 - 8.5)) / 17 * (sg > 0 ? 1 : -1);
    const strip = (key, A, B, dA, yA, dB, yB, nrm, uvA, uvB, col) => {
      // quad between stations A and B from (d = wall + dA, yA) to (wall + dB, yB)
      const buf = P(key, B.x, B.z), id = [];
      const idx0 = buf.idx.length;
      for (const [S, d, y, uu, vv] of [[A, dA, yA, uvA[0], uvA[1]], [B, dA, yA, uvB[0], uvA[1]], [B, dB, yB, uvB[0], uvB[1]], [A, dB, yB, uvA[0], uvB[1]]]) {
        const dd = sg * (wl(S) + d);
        id.push(buf.v(S.x + dd * S.nx, S.y + y, S.z + dd * S.nz, sg * nrm[0] * S.nx, nrm[1], sg * nrm[0] * S.nz, uu, vv, col ? col[0] : 1, col ? col[1] : 1, col ? col[2] : 1));
      }
      buf.quad(id[0], id[1], id[2], id[3]);
      addLegRange('pitBuilding', buf, idx0, buf.idx.length);
    };
    const GF = 4.2;                 // the ground floor is built bay by bay below
    let first = null, last = null;
    for (let q = 1; q < stations.length; q++) {
      const A = stations[q - 1], B = stations[q];
      if (!inside(A) || !inside(B)) continue;
      // first and last along the building, not along the lap: the building may straddle the start line
      const oA = path.wrap(A.s - pit.entryS), oB = path.wrap(B.s - pit.entryS);
      if (!first || oA < path.wrap(first.s - pit.entryS)) first = A;
      if (!last || oB > path.wrap(last.s - pit.entryS)) last = B;
      const uA = u(A), uB = u(B);
      strip('pitfacade', A, B, 0, GF, 0, HT, [-1, 0], [uA, GF / 9.6], [uB, 1]);                 // front, above the garages
      strip('prop', A, B, -OV, HT + 0.5, D + 0.4, HT + 0.5, [0, 1], [0, 0], [0, 0], [0.8, 0.81, 0.82]);   // roof
      strip('prop', A, B, -OV, HT, -OV, HT + 0.5, [-1, 0], [0, 0], [0, 0], [0.24, 0.25, 0.27]);  // roof edge
      strip('prop', A, B, -OV, HT, 0, HT, [0, -1], [0, 0], [0, 0], [0.3, 0.31, 0.33]);           // soffit
      strip('prop', A, B, D, -3, D, HT + 0.5, [1, 0], [0, 0], [0, 0], [0.7, 0.71, 0.7]);         // back
    }
    for (const [S, dir] of [[first, -1], [last, 1]]) {
      if (!S) continue;
      const buf = P('prop', S.x, S.z), w = wl(S), id = [];
      recCat('pitBuilding', buf, () => {
        for (const [d, y] of [[w, -3], [w + D, -3], [w + D, HT + 0.5], [w, HT + 0.5]]) id.push(buf.v(S.x + sg * d * S.nx, S.y + y, S.z + sg * d * S.nz, dir * S.tx, 0, dir * S.tz, 0, 0, 0.74, 0.75, 0.74));
        buf.quad(id[0], id[1], id[2], id[3]);
      });
    }
    // ground floor: one open garage per team (piers, door header, floor, walls in the team colour, the team board on
    // the back wall, cabinets, the partition with the screens, strip lights), plain walls at both ends of the building
    {
      const sp = pit.boxSpacing || 17, half = sp / 2, PW = 0.42, DH = 3.9, GD = Math.min(7.4, D - 1), RV = 0.45;
      const hexc = h => { const c = new THREE.Color(h || '#888888'); return [c.r, c.g, c.b]; };
      const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
      const lumOf = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const PIER = [0.86, 0.87, 0.86], FLOOR = [0.43, 0.445, 0.47], PANEL = [0.7, 0.72, 0.745], GRAPH = [0.1, 0.105, 0.12], CEIL = [0.17, 0.18, 0.2];
      const lamp = scn.night ? [2.4, 2.4, 2.3] : [1.5, 1.5, 1.45], fill = scn.night ? 1 : 1.18;      // interiors are lit by their own strip lights
      // Exact rear-depth scale so pit_garage_bay (15.42 m) and pit_end_bay (15.0 m) never protrude through an adjacent track barrier (Zandvoort Turn 3)
      const pitBackScale = (sMid, halfX, wFront, maxDepth) => {
        const sideIdx = sg > 0 ? 0 : 1;
        if (path.freeRaw && path.freeRaw[sideIdx]) {
          let minF = 999;
          for (const ds of [-halfX, 0, halfX]) {
            const sw = path.wrap(sMid + ds);
            minF = Math.min(minF, path.freeRaw[sideIdx][Math.round(sw / path.ds) % path.n] - wFront);
          }
          if (minF >= maxDepth + 4.0) return 1;
        }
        const tmp = {}; path.at(sMid, tmp);
        const nx = sg * tmp.nx, nz = sg * tmp.nz;
        let minZ = maxDepth;
        for (let u = -1; u <= 1.001; u += 0.25) {
          const fx = tmp.x + wFront * nx + u * halfX * tmp.tx;
          const fz = tmp.z + wFront * nz + u * halfX * tmp.tz;
          for (let k = 0; k < stations.length; k++) {
            const st = stations[k];
            let dS = Math.abs(path.wrap(st.s - sMid));
            if (dS > L * 0.5) dS = L - dS;
            if (dS < 80) continue;
            const dx0 = fx - st.x, dz0 = fz - st.z;
            if (dx0 * dx0 + dz0 * dz0 > 2500) continue;
            const al0 = dx0 * st.tx + dz0 * st.tz, dAl = nx * st.tx + nz * st.tz;
            const lat0 = dx0 * st.nx + dz0 * st.nz, dLat = nx * st.nx + nz * st.nz;
            for (let z = 0; z <= minZ; z += 0.15) {
              if (Math.abs(al0 + z * dAl) > 4.0) continue;
              const lat = lat0 + z * dLat;
              const wall = lat >= 0 ? st.e.wallL : st.e.wallR;
              if (Math.abs(lat) < wall + 0.65) { minZ = Math.max(0, z - 0.15); break; }
            }
          }
        }
        return Math.max(0.36, Math.min(1, minZ / maxDepth));
      };
      ctx.teams.forEach((team, i) => {
        if (i > 11) return;
        const b = pit.box(i), sb = pit.boxS(i), e = edgeAt(sb), w = (sg > 0 ? e.wallL : e.wallR);
        const baySx = Math.max(0.5, (sp - 0.02) / 17.0);
        const baySz = pitBackScale(sb, half + 0.25, w, 15.42);
        const bayGD = GD * baySz;
        const F = trackFrame(sb, sg * w, sg), buf = P('prop', a.x, a.z), em = P('emis', a.x, a.z), sgn = P('sign', a.x, a.z), dir = sg > 0 ? 1 : -1;
        const bufStart = buf.idx.length, emStart = em.idx.length;
        const tc = hexc(team.color), l = lumOf(tc), plainTeam = l > 0.45 || l < 0.02;
        const web = Array.isArray(team.web) && team.web.length === 3 ? team.web.map(hexc) : null;
        const wallC = web && plainTeam && l < 0.02 ? [0.042, 0.042, 0.048] : plainTeam ? [0.13, 0.14, 0.16] : tc, accent = plainTeam ? (l > 0.45 ? tc : hexc(team.color2 || '#ffffff')) : tc;
        // Emit procedural 3D pit garage bay, centered overhead pit-stop boom/gantry & trackside pit-wall stand!
        {
          const secC = hexc(team.color2 || '#d8dce2');
          const seedF = ((i * 29 + 17) % 255) / 255;
          const tintA = [accent[0], accent[1], accent[2], seedF];
          const tintB = [secC[0], secC[1], secC[2], 0.0];
          // The bay's primary mask covers the entire wall. Keep the web
          // look's black body there, not the gold used on the gantry.
          const bayTint = web ? [tc[0], tc[1], tc[2], seedF] : tintA;
          const pBay = F.p(0, 0, 0);
          // Subtle alternating 0.24% vertical scale breaks coplanarity at curved-pit bay joints (0 mm at floor, 24 mm at roof, 34 mm at crown)
          const baySy = (i & 1) ? 1.0024 : 1.0;
          pushInst('pit_garage_bay', 'pitBuilding', sb, pBay[0], pBay[1], pBay[2], sg * a.nx, sg * a.nz, baySx, baySy, baySz, bayTint, tintB, 14);
          // Overhead pit-stop gantry & stop-light boom cantilevered from garage lintel (z=0) directly over actual pit box b.d
          const gntPiece = sg < 0 ? 'pit_stop_gantry' : 'pit_stop_gantry_l';
          const gntSz = Math.max(0.68, Math.min(1.15, (w - Math.abs(b.d)) / 3.25));
          pushInst(gntPiece, 'pitBuilding', sb, pBay[0], pBay[1], pBay[2], sg * a.nx, sg * a.nz, 1, 1, gntSz, tintA, tintB, 7);
          // Formula 1 team pit-wall timing stand seated directly atop concrete pit wall (|d| <= hw + 1.78 m even on curved pit walls!)
          if (e.pitWallD !== null && e.pitLaneD !== null && Math.abs(e.pitLaneD - e.pitWallD) >= 2.1) {
            const dStand = e.pitWallD + sg * 0.02;
            const px = a.x + dStand * a.nx, pz = a.z + dStand * a.nz;
            pushInst('pit_wall_stand', 'pitBuilding', sb, px, a.y, pz, sg * a.nx, sg * a.nz, 1, 1, 1, tintA, tintB, 4.5);
          }
        }
        const a0 = -half, a1 = half, d0 = a0 + PW, d1 = a1 - PW;
        // piers and the door header on the lane side
        for (const [x0, x1] of [[a0 - 0.04, d0], [d1, a1 + 0.04]]) {
          fq(buf, F, [[x0, -0.02, -0.6], [x1, -0.02, -0.6], [x1, -0.02, GF], [x0, -0.02, GF]], [0, -1, 0], null, PIER);
          fq(buf, F, [[x0, -0.025, 0], [x1, -0.025, 0], [x1, -0.025, 0.14], [x0, -0.025, 0.14]], [0, -1, 0], null, accent);
        }
        fq(buf, F, [[d0, 0, -0.6], [d0, RV, -0.6], [d0, RV, DH], [d0, 0, DH]], [1, 0, 0], null, mul(PIER, 0.82));
        fq(buf, F, [[d1, 0, -0.6], [d1, RV, -0.6], [d1, RV, DH], [d1, 0, DH]], [-1, 0, 0], null, mul(PIER, 0.82));
        fq(buf, F, [[d0, -0.02, DH + 0.07], [d1, -0.02, DH + 0.07], [d1, -0.02, GF], [d0, -0.02, GF]], [0, -1, 0], null, PIER);
        fq(buf, F, [[d0, -0.02, DH], [d1, -0.02, DH], [d1, -0.02, DH + 0.07], [d0, -0.02, DH + 0.07]], [0, -1, 0], null, accent);
        fq(buf, F, [[d0, -0.02, DH], [d1, -0.02, DH], [d1, RV, DH], [d0, RV, DH]], [0, 0, -1], null, mul(PIER, 0.6));
        // floor, ceiling, walls; a concrete apron in front of the door meets the pit lane
        fq(buf, F, [[a0 - 0.04, -1.5, 0.018], [a1 + 0.04, -1.5, 0.018], [a1 + 0.04, -0.02, 0.018], [a0 - 0.04, -0.02, 0.018]], [0, 0, 1], null, [0.34, 0.35, 0.37]);
        fq(buf, F, [[a0, -0.02, 0.025], [a1, -0.02, 0.025], [a1, GD, 0.025], [a0, GD, 0.025]], [0, 0, 1], null, FLOOR);
        fq(buf, F, [[a0, RV, DH - 0.02], [a1, RV, DH - 0.02], [a1, GD, DH - 0.02], [a0, GD, DH - 0.02]], [0, 0, -1], null, CEIL);
        fq(buf, F, [[a0, GD, 0], [a1, GD, 0], [a1, GD, DH], [a0, GD, DH]], [0, -1, 0], null, mul(wallC, fill));
        // a light line under the ceiling; the wall below it is free for the partner board (js/race/pitcrew.js)
        fq(buf, F, [[a0, GD - 0.02, DH - 0.2], [a1, GD - 0.02, DH - 0.2], [a1, GD - 0.02, DH - 0.14], [a0, GD - 0.02, DH - 0.14]], [0, -1, 0], null, mul(plainTeam ? accent : [1, 1, 1], fill));
        for (const [x, nx] of [[a0 + 0.1, 1], [a1 - 0.1, -1]]) {
          fq(buf, F, [[x, RV, 1.15], [x, GD, 1.15], [x, GD, DH], [x, RV, DH]], [nx, 0, 0], null, mul(PANEL, fill * 0.92));
          fq(buf, F, [[x, RV, 0], [x, GD, 0], [x, GD, 1.15], [x, RV, 1.15]], [nx, 0, 0], null, mul(wallC, fill * 0.9));
          // cabinets along the wall, dark worktop
          const c0 = Math.min(x, x + nx * 0.72), c1 = Math.max(x, x + nx * 0.72);
          fbox(buf, F, c0, c1, 1.3, GD - 0.9, 0.03, 0.98, web && wallC !== tc ? [0.075, 0.075, 0.085] : mul(accent, plainTeam && l < 0.02 ? 0.8 : 0.72), 'bottom');
          fbox(buf, F, c0 - 0.02, c1 + 0.02, 1.28, GD - 0.88, 0.98, 1.03, GRAPH, 'bottom');
        }
        // counter along the back wall
        fbox(buf, F, a0 + 0.95, a1 - 0.95, GD - 0.75, GD - 0.02, 0.03, 0.95, GRAPH, 'bottom b+');
        fq(buf, F, [[a0 + 0.95, GD - 0.77, 0.6], [a1 - 0.95, GD - 0.77, 0.6], [a1 - 0.95, GD - 0.77, 0.66], [a0 + 0.95, GD - 0.77, 0.66]], [0, -1, 0], null, accent);
        // partition between the two cars with the engineers' screens on both sides
        const split = sp >= 10.5;
        if (split) {
          fbox(buf, F, -0.07, 0.07, 3.3, GD - 0.75, 0.03, 2.55, GRAPH, 'bottom');
          for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) for (let r = 0; r < 2; r++)
            fq(em, F, [[sx * 0.078, 3.55 + k * 1.3, 1.45 + r * 0.5], [sx * 0.078, 4.65 + k * 1.3, 1.45 + r * 0.5], [sx * 0.078, 4.65 + k * 1.3, 1.89 + r * 0.5], [sx * 0.078, 3.55 + k * 1.3, 1.89 + r * 0.5]], [sx, 0, 0], null, (k + r) % 2 ? [0.16, 0.42, 0.85] : [0.5, 0.72, 0.95]);
        }
        // each car's bay: a dark floor mat edged in the team colour and the overhead gantry that carries lights and air lines
        for (const cx of split ? [-half / 2 - 0.1, half / 2 + 0.1] : [0]) {
          const mw = Math.min(1.55, half * (split ? 0.36 : 0.6)), b0 = 0.9, b1 = Math.min(GD - 1.0, 6.6);
          fq(buf, F, [[cx - mw - 0.08, b0 - 0.08, 0.032], [cx + mw + 0.08, b0 - 0.08, 0.032], [cx + mw + 0.08, b1 + 0.08, 0.032], [cx - mw - 0.08, b1 + 0.08, 0.032]], [0, 0, 1], null, accent);
          fq(buf, F, [[cx - mw, b0, 0.04], [cx + mw, b0, 0.04], [cx + mw, b1, 0.04], [cx - mw, b1, 0.04]], [0, 0, 1], null, [0.2, 0.21, 0.225]);
          const gy = 3.5, gw = mw + 0.25;          // high enough to leave the board on the back wall clear from the pit lane
          for (const sx of [-1, 1]) fbox(buf, F, cx + sx * gw - 0.07, cx + sx * gw + 0.07, b0 + 0.2, b1 - 0.2, gy, gy + 0.2, GRAPH);
          for (const bb of [b0 + 0.2, (b0 + b1) / 2, b1 - 0.2]) { fbox(buf, F, cx - gw, cx + gw, bb - 0.06, bb + 0.06, gy, gy + 0.2, GRAPH); for (const sx of [-1, 1]) fbox(buf, F, cx + sx * gw - 0.03, cx + sx * gw + 0.03, bb - 0.03, bb + 0.03, gy + 0.2, DH - 0.02, GRAPH, 'top bottom'); }
          for (const sx of [-1, 1]) fq(buf, F, [[cx + sx * (gw + 0.075), b0 + 0.2, gy + 0.02], [cx + sx * (gw + 0.075), b1 - 0.2, gy + 0.02], [cx + sx * (gw + 0.075), b1 - 0.2, gy + 0.18], [cx + sx * (gw + 0.075), b0 + 0.2, gy + 0.18]], [sx, 0, 0], null, accent);
          fq(buf, F, [[cx - gw, b0 + 0.135, gy + 0.02], [cx + gw, b0 + 0.135, gy + 0.02], [cx + gw, b0 + 0.135, gy + 0.18], [cx - gw, b0 + 0.135, gy + 0.18]], [0, -1, 0], null, accent);
          fq(em, F, [[cx - gw + 0.2, b0 + 0.5, gy - 0.01], [cx + gw - 0.2, b0 + 0.5, gy - 0.01], [cx + gw - 0.2, b0 + 0.72, gy - 0.01], [cx - gw + 0.2, b0 + 0.72, gy - 0.01]], [0, 0, -1], null, lamp);
          fq(em, F, [[cx - gw + 0.2, b1 - 0.72, gy - 0.01], [cx + gw - 0.2, b1 - 0.72, gy - 0.01], [cx + gw - 0.2, b1 - 0.5, gy - 0.01], [cx - gw + 0.2, b1 - 0.5, gy - 0.01]], [0, 0, -1], null, lamp);
        }
        // strip lights
        for (const u of split ? [-0.72, -0.28, 0.28, 0.72] : [-0.55, 0, 0.55]) {
          const x = u * (half - 0.4);
          fq(em, F, [[x - 0.11, 1.0, DH - 0.05], [x + 0.11, 1.0, DH - 0.05], [x + 0.11, GD - 1.0, DH - 0.05], [x - 0.11, GD - 1.0, DH - 0.05]], [0, 0, -1], null, lamp);
        }
        // the team board on the back wall, one per car when the bay is wide enough
        const bh = split ? Math.min(1.0, (half - 1.6) / atlas.aspect) : Math.min(1.0, (sp - 3) / atlas.aspect), bw = bh * atlas.aspect;
        for (const cx of split ? [-half / 2 - 0.2, half / 2 + 0.2] : [0]) {
          const quad = [[cx - dir * bw / 2, bayGD - 0.065, 1.55], [cx + dir * bw / 2, bayGD - 0.065, 1.55], [cx + dir * bw / 2, bayGD - 0.065, 1.55 + bh], [cx - dir * bw / 2, bayGD - 0.065, 1.55 + bh]];
          fq(sgn, F, quad, [0, -1, 0], atlas.uv('team:' + team.id));
          // where the board hangs, for the garage partner panel of the race view (js/race/pitcrew.js)
          (scn.garageBoards || (scn.garageBoards = [])).push({ team: i, pts: quad.map(q => F.p(q[0], q[1], q[2])), n: F.n(0, -1, 0) });
        }
        // the garage in its own frame, for what the race view hangs in it (partner positions, the partner board):
        // p(across, depth, height) -> world, n the same for a direction; across runs along the lane, dir = +1 when it
        // reads left to right seen from the pit lane
        (scn.garages || (scn.garages = []))[i] = { team: i, p: F.p, n: F.n, dir, half, depth: bayGD, height: DH, front: RV, split, bays: split ? [-half / 2 - 0.1, half / 2 + 0.1] : [0], boardTop: 1.55 + bh };
        addLegRange('pitBuilding', buf, bufStart, buf.idx.length);
        addLegRange('pitBuilding', em, emStart, em.idx.length);
        // Shared by the fallback building and the detailed garage kit.
        if (web) {
          // A backlit rail above the worktops, below the team boards. Keep
          // it outside the replaced shell ranges and just proud of the
          // wall panels and posts (z = 7.36, |x| = 8.078 before scaling).
          const back = bayGD - 0.075, edge = 8.078 * baySx - 0.022, front = 0.62 * baySz;
          let y = 1.18;
          for (const ink of [accent, ...web, accent]) {
            const rail = ink === accent, top = y + (rail ? 0.016 : 0.08);
            const target = rail ? buf : em;
            fq(target, F, [[-edge, back, y], [edge, back, y], [edge, back, top], [-edge, back, top]], [0, -1, 0], null, ink);
            for (const sx of [-1, 1]) {
              const x = sx * edge;
              fq(target, F, [[x, front, y], [x, back, y], [x, back, top], [x, front, top]], [-sx, 0, 0], null, ink);
            }
            y = top;
          }
        }
        pitTerraces(F, buf, P('crowd', F.ox, F.oz), half, i, baySz, accent, event);
      });
      // the ends of the building beyond the first and the last garage
      const endWall = (sA, sB, endIdx) => {
        const len = path.wrap(sB - sA); if (!(len > 0.3) || len > 300) return;
        // Emit procedural pit_end_bay tiled smoothly across end span
        const nBays = Math.max(1, Math.round(len / 10.0)), bayLen = len / nBays;
        for (let b = 0; b < nBays; b++) {
          const sMid = path.wrap(sA + (b + 0.5) * bayLen);
          path.at(sMid, a);
          const wAbs = wallAt(sMid, sg), w = sg * wAbs;
          const endSz = pitBackScale(sMid, bayLen * 0.5 + 0.25, wAbs, 15.0);
          const endSy = 1.0048 + (b & 1) * 0.0024;
          pushInst('pit_end_bay', 'pitBuilding', sMid, a.x + w * a.nx, a.y, a.z + w * a.nz, sg * a.nx, sg * a.nz, Math.max(0.3, (bayLen - 0.02) / 10.0), endSy, endSz, [0.75, 0.14, 0.14, ((endIdx * 41 + b * 17) % 255) / 255], null, 12);
        }
        const nSeg = Math.max(1, Math.ceil(len / 5)), pts = [];
        for (let k = 0; k <= nSeg; k++) { const s = path.wrap(sA + len * k / nSeg); path.at(s, a); const w = sg * (wallAt(s, sg) - 0.02); pts.push([a.x + w * a.nx, a.y, a.z + w * a.nz, -sg * a.nx, -sg * a.nz]); }
        for (let k = 0; k < nSeg; k++) {
          const p = pts[k], q = pts[k + 1], buf = P('prop', p[0], p[2]);
          const b0 = buf.idx.length;
          const band = (y0, y1, c, lift = 0) => {
            const id = [[p, y0], [q, y0], [q, y1], [p, y1]].map(([v, y]) => buf.v(v[0] + v[3] * lift, v[1] + y, v[2] + v[4] * lift, v[3], 0, v[4], 0, 0, c[0], c[1], c[2]));
            buf.quad(id[0], id[1], id[2], id[3]);
          };
          band(-0.6, 0.32, [0.3, 0.31, 0.33]); band(0.32, GF, PIER);
          if (nSeg >= 2 && k === (nSeg >> 1)) band(0.32, 2.75, [0.36, 0.38, 0.41], 0.03);      // service door
          addLegRange('pitBuilding', buf, b0, buf.idx.length);
        }
      };
      if (first) endWall(first.s, path.wrap(pit.boxS(0) - half), 0);
      if (last) endWall(path.wrap(pit.boxS(Math.max(11, Math.min(12, ctx.teams.length)) - 1) + half), last.s, 1);
    }
    // team banners over the garages (box i belongs to ctx.teams[i])
    ctx.teams.forEach((team, i) => {
      if (i > 11) return;
      const sb = pit.boxS(i), e = edgeAt(sb), w = (sg > 0 ? e.wallL : e.wallR) - 0.1, bh = 1.26, bw = bh * atlas.aspect;
      const F = trackFrame(sb, sg * w, sg), buf = P('sign', a.x, a.z), dir = sg > 0 ? 1 : -1;
      fq(buf, F, [[-dir * bw / 2, 0, 4.32], [dir * bw / 2, 0, 4.32], [dir * bw / 2, 0, 4.32 + bh], [-dir * bw / 2, 0, 4.32 + bh]], [0, -1, 0], atlas.uv('team:' + team.id));
    });
    // race control tower at the pit exit end
    if (last) {
      const F = frame(last.x + sg * (wl(last) + 0.5) * last.nx, last.y, last.z + sg * (wl(last) + 0.5) * last.nz, last.tx, last.tz, sg * last.nx, sg * last.nz);
      const pRC = F.p(8.25, 0, 0);
      pushInst('race_control_tower', 'raceControl', last.s, pRC[0], pRC[1], pRC[2], sg * last.nx, sg * last.nz, 1, 1, 1, [0.80, 0.12, 0.12, 0.31], [0.90, 0.90, 0.92, 0.0], 18);
      const buf = P('prop', last.x, last.z), b0 = buf.idx.length;
      fbox(buf, F, 1.5, 15, 0, D - 1, -3, HT + 7.5, [0.76, 0.77, 0.78]);
      fbox(buf, F, 1.0, 15.5, -1.2, D - 0.5, HT + 7.5, HT + 8.0, [0.25, 0.26, 0.28]);
      // glazing: the control room at the top, ribbon windows on the floors below, on every side
      const gb = P('pk_glass', last.x, last.z), g0 = gb.idx.length, GL = [0.1, 0.16, 0.22];
      for (const [y0, y1] of [[HT + 4.9, HT + 7.0], [HT + 2.3, HT + 3.6], [5.6, 8.2], [1.2, 3.4]]) {
        fq(gb, F, [[1.9, -0.04, y0], [14.6, -0.04, y0], [14.6, -0.04, y1], [1.9, -0.04, y1]], [0, -1, 0], null, GL);
        fq(gb, F, [[1.9, D - 0.96, y0], [14.6, D - 0.96, y0], [14.6, D - 0.96, y1], [1.9, D - 0.96, y1]], [0, 1, 0], null, GL);
        fq(gb, F, [[1.46, 0.5, y0], [1.46, D - 1.5, y0], [1.46, D - 1.5, y1], [1.46, 0.5, y1]], [-1, 0, 0], null, GL);
        fq(gb, F, [[15.04, 0.5, y0], [15.04, D - 1.5, y0], [15.04, D - 1.5, y1], [15.04, 0.5, y1]], [1, 0, 0], null, GL);
      }
      // mullions and floor lines over the glass
      for (let x = 1.9; x <= 14.61; x += 1.27) fbox(buf, F, x - 0.04, x + 0.04, -0.09, -0.03, 1.2, HT + 7.0, [0.8, 0.81, 0.82], 'bottom b+');
      for (const y of [3.4, 5.6, 8.2, HT + 2.3, HT + 3.6, HT + 4.9]) fbox(buf, F, 1.5, 15, -0.12, -0.03, y - 0.06, y + 0.12, [0.8, 0.81, 0.82], 'b+');
      addLegRange('raceControl', buf, b0, buf.idx.length);
      addLegRange('raceControl', gb, g0, gb.idx.length);
    }
    // Pit lane entry/exit speed-limit boards, pit-exit signal light post, and pit-wall marshal LED boards
    // Every piece is placed strictly outside the [hw + 1.80, hw + 10.60] pit driving corridor on all 25 circuits!
    {
      const sLim0 = path.wrap(pit.entryS + pit.ramp);
      const sLim1 = path.wrap(pit.entryS + pit.zoneLen - pit.ramp);
      const limitKph = Math.round((pit.limit || (80 / 3.6)) * 3.6);
      const entryBoardPiece = limitKph <= 65 ? 'pit_speed_board_60' : 'pit_speed_board_80';
      const placeFacingOncoming = (piece, sPos, dSigned, rad = 3.5, seedF = 0.25) => {
        path.at(sPos, a);
        const px = a.x + dSigned * a.nx, pz = a.z + dSigned * a.nz;
        // dir = +T -> local +Z = +T, so local -Z faces straight back toward oncoming drivers!
        pushInst(piece, 'pitBuilding', sPos, px, a.y, pz, a.tx, a.tz, 1, 1, 1, [0.85, 0.85, 0.85, seedF], null, rad);
      };
      // Entry speed-limit board pair (pit-wall side strictly clear of catch fence + outer shoulder strictly in front of outer wall/fence)
      {
        const e0 = edgeAt(sLim0), e0In = edgeAt(path.wrap(sLim0 + 2.5));
        const w0 = (sg > 0 ? e0.wallL : e0.wallR);
        const pw0 = e0.pitWallD !== null ? e0.pitWallD : e0In.pitWallD;
        if (pw0 !== null) {
          // Board half-width 0.36 m at |pitWallD| + 0.44 spans [hw+1.58..hw+2.30]: strictly pit-lane side of catch fence (hw+1.50), zero track overhang
          placeFacingOncoming(entryBoardPiece, sLim0, pw0 + sg * 0.44, 3.0, 0.11);
        }
        const lane0 = e0.pitLaneD !== null ? Math.abs(e0.pitLaneD) : (e0.halfW + 4.05);
        if (w0 - lane0 >= 3.8) {
          placeFacingOncoming(entryBoardPiece, sLim0, sg * (w0 - 0.55), 3.0, 0.23);
        } else {
          placeFacingOncoming(entryBoardPiece, sLim0, sg * (w0 + 0.56), 3.0, 0.23);
        }
      }
      // Pit exit end-of-speed-limit board + hooded 3-aspect pit-exit signal light post
      {
        const e1 = edgeAt(sLim1), e1In = edgeAt(path.wrap(sLim1 - 4.0));
        const w1 = (sg > 0 ? e1.wallL : e1.wallR);
        const sWallExit = e1.pitWallD !== null ? sLim1 : (e1In.pitWallD !== null ? path.wrap(sLim1 - 4.0) : null);
        if (sWallExit !== null) {
          const ew = edgeAt(sWallExit);
          placeFacingOncoming('pit_exit_light', sWallExit, ew.pitWallD + sg * 0.10, 4.2, 0.37);
          // Place the end-of-limit board 3.8 m ahead of the exit light on the pit-lane side of the catch fence (zero fence clipping!)
          const sEndBoard = path.wrap(sWallExit - 3.8), eEnd = edgeAt(sEndBoard);
          const pwEnd = eEnd.pitWallD !== null ? eEnd.pitWallD : ew.pitWallD;
          placeFacingOncoming('pit_speed_end_board', sEndBoard, pwEnd + sg * 0.44, 3.0, 0.43);
        }
        const lane1 = e1.pitLaneD !== null ? Math.abs(e1.pitLaneD) : (e1.halfW + 4.05);
        if (w1 - lane1 >= 4.0) {
          placeFacingOncoming('pit_speed_end_board', sLim1, sg * (w1 - 0.55), 3.0, 0.51);
        } else if (sWallExit === null) {
          placeFacingOncoming('pit_exit_light', sLim1, sg * (e1.halfW + 1.48), 4.2, 0.37);
        }
      }
      // Pit-wall LED marshal light panels spaced cleanly along the pit wall (between team timing stands!)
      {
        const nTeams = Math.min(12, ctx.teams.length);
        const boxSList = [];
        for (let i = 0; i < nTeams; i++) boxSList.push(pit.boxS(i));
        const usable = Math.max(0, pit.zoneLen - 2 * pit.ramp - 16);
        const nPanels = Math.min(6, Math.max(2, Math.floor(usable / 46)));
        for (let k = 0; k < nPanels; k++) {
          let sTry = path.wrap(sLim0 + 10 + (k + 0.5) * (usable / nPanels));
          // Nudge away from any team pit-wall timing stand (width 4.6 m -> keep >= 3.8 m clear!)
          for (const bs of boxSList) {
            const ds = path.wrap(sTry - bs + L * 0.5) - L * 0.5;
            if (Math.abs(ds) < 4.0) { sTry = path.wrap(bs + (ds >= 0 ? 4.4 : -4.4)); break; }
          }
          const em = edgeAt(sTry);
          if (em.pitWallD !== null) {
            // Offset 16 cm onto pit-lane side of 0.60 m pit wall cap so base flange clears pit_fence_3m posts on the centerline
            placeFacingOncoming('pit_marshal_light', sTry, em.pitWallD + sg * 0.16, 3.0, ((k * 37 + 13) % 255) / 255);
          }
        }
      }
    }
    // Night & dusk static pit-apron & overhead pit-box lighting pools (balanced for the new floodlighting; zero white washout or apron step clipping)
    if ((scn.night || scn.dusk) && ctx.tex && ctx.tex.glow) {
      const kPool = scn.night ? 0.34 : 0.18;
      const pPos = [], pUv = [], pCol = [], pIdx = [];
      const addApronPool = (sA, sB, dA, dB, col, yOff = 0.036) => {
        const dLo = Math.min(dA, dB), dHi = Math.max(dA, dB);
        const base = pPos.length / 3;
        const corners = [
          [sA, dLo, 0, 0], [sA, dHi, 1, 0], [sB, dHi, 1, 1], [sB, dLo, 0, 1],
        ];
        for (const [ss, dd, u, v] of corners) {
          path.at(path.wrap(ss), a);
          pPos.push(a.x + dd * a.nx, a.y + yOff, a.z + dd * a.nz);
          pUv.push(u, v);
          pCol.push(col[0] * kPool, col[1] * kPool, col[2] * kPool);
        }
        pIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      const nPools = Math.min(12, ctx.teams.length);
      for (let i = 0; i < nPools; i++) {
        const b = pit.box(i), sb = pit.boxS(i), eb = edgeAt(sb), wb = (sg > 0 ? eb.wallL : eb.wallR);
        const tc = new THREE.Color(ctx.teams[i].color || '#ffffff');
        // Subtle overhead gantry work-light pool directly on each painted pit box
        addApronPool(sb - 4.4, sb + 4.4, b.d - 2.6, b.d + 2.6, [0.42, 0.45, 0.50], 0.036);
        // Subtle warm-white + faint team-tinted doorway light spill cleanly above the concrete apron (y = 0.048, never clipped by the 0.04 apron curb!)
        addApronPool(sb - 6.2, sb + 6.2, sg * (wb - 2.4), sg * (wb - 0.14), [0.38 + tc.r * 0.10, 0.38 + tc.g * 0.10, 0.36 + tc.b * 0.10], 0.048);
      }
      if (pIdx.length) {
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
        pg.setAttribute('uv', new THREE.Float32BufferAttribute(pUv, 2));
        pg.setAttribute('color', new THREE.Float32BufferAttribute(pCol, 3));
        pg.setIndex(pIdx);
        pg.computeBoundingSphere();
        const pm = new THREE.MeshBasicMaterial({
          map: ctx.tex.glow, vertexColors: true, transparent: true,
          blending: THREE.AdditiveBlending, depthWrite: false,
          polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
          side: THREE.DoubleSide, fog: true,
        });
        const poolMesh = new THREE.Mesh(pg, pm);
        poolMesh.name = 'pitApronLightPools';
        poolMesh.renderOrder = 3;
        poolMesh.frustumCulled = false;
        group.add(poolMesh);
        disposables.push(pg, pm);
      }
    }
  }

  // ------------------------------------------------------------------ grandstands
  const nightDim = scn.night ? 0.5 : 1;
  const fanCols = (scn.fans || ['#c4161c']).map(h => { const c = new THREE.Color(h); return [c.r * nightDim, c.g * nightDim, c.b * nightDim]; });
  // Vivid outdoor linear RGB palette for circuit stadium seats & fan club accents
  const standAccents = (scn.fans && scn.fans.length ? scn.fans : ['#c4161c', '#1848a8', '#e66a0c', '#0e7c5b']).map(h => {
    const c = new THREE.Color(h);
    return [c.r, c.g, c.b];
  });
  for (let standIdx = 0; standIdx < plan.stands.length; standIdx++) {
    const st = plan.stands[standIdx];
    const { tread, rise, front, walk } = STAND;
    const len = st.len, rows = st.rows, a0 = -len / 2, a1 = len / 2, depth = walk + rows * tread, top = front + rows * rise;
    // base level: track height; the skirt reaches down to the lowest ground under the footprint
    let gmin = st.y, gmax = -Infinity;
    for (const al of [a0, 0, a1]) for (const b of [0, depth / 2, depth + 1]) { const y = groundY(st.x + al * st.tx + b * st.bx, st.z + al * st.tz + b * st.bz); gmin = Math.min(gmin, y); gmax = Math.max(gmax, y); }
    const lift = Math.max(0, Math.min(3, gmax - st.y));           // ground rises behind: lift the whole stand a little
    const F = frame(st.x, st.y + lift, st.z, st.tx, st.tz, st.bx, st.bz), sk = st.y + lift - gmin + 1.2;
    const pb = P('prop', st.x, st.z), cb = P('crowd', st.x, st.z), db = P('deck', st.x, st.z), sb = P('sign', st.x, st.z);
    const pb0 = pb.idx.length, cb0 = cb.idx.length, db0 = db.idx.length;
    sLayout.stands.push({
      s: st.s, sg: st.sg, len, rows, roof: !!st.roof,
      x: st.x, y: st.y + lift, z: st.z, tx: st.tx, tz: st.tz, bx: st.bx, bz: st.bz,
      depth, top, sk,
    });
    // painted steel cladding on the sides and back (a few muted tones), concrete at the front
    const tone = 0.92 + rand() * 0.1, clad = [[0.40, 0.43, 0.48], [0.47, 0.48, 0.49], [0.36, 0.40, 0.44], [0.52, 0.52, 0.50]][Math.floor(rand() * 4)];
    const wallC = [clad[0] * tone, clad[1] * tone, clad[2] * tone], frontC = [0.66 * tone, 0.67 * tone, 0.68 * tone], ribC = [wallC[0] * 1.35, wallC[1] * 1.35, wallC[2] * 1.35];
    // stair aisles divide the seating into blocks
    const nBlk = Math.max(1, Math.round(len / 7.6)), aisleW = 1.1, blkL = len / nBlk;
    fq(pb, F, [[a0, 0, -sk], [a1, 0, -sk], [a1, 0, front + 0.95], [a0, 0, front + 0.95]], [0, -1, 0], null, frontC);
    fq(pb, F, [[a0, 0, front + 0.95], [a1, 0, front + 0.95], [a1, 0.18, front + 0.95], [a0, 0.18, front + 0.95]], [0, 0, 1], null, WHITE);
    fq(pb, F, [[a0, 0.18, front], [a1, 0.18, front], [a1, walk, front], [a0, walk, front]], [0, 0, 1], null, [0.42, 0.42, 0.43]);
    // deck with the far-view crowd, then one card per row
    const du = len / 8, dv = rows / 8, uo = Math.floor(rand() * 16) / 16;
    fq(db, F, [[a0, walk, front], [a1, walk, front], [a1, depth, top], [a0, depth, top]], [0, -rise, tread], [uo, 0, uo + du, dv]);
    // rows come in blocks that share one offset along the strip, so supporter clusters stack into patches
    let u0 = rand(), blockEnd = 0;
    for (let r = 0; r < rows; r++) {
      if (r >= blockEnd) { u0 = rand(); blockEnd = r + 3 + Math.floor(rand() * 3); }
      const b = walk + (r + 0.55) * tread, y0 = front + r * rise + 0.4, k = r % 4, sh = 0.9 + rand() * 0.12;
      // v runs bottom to top of strip k
      for (let q = 0; q < nBlk; q++) {
        const s0 = a0 + q * blkL + (q ? aisleW / 2 : 0), s1 = a0 + (q + 1) * blkL - (q < nBlk - 1 ? aisleW / 2 : 0);
        fq(cb, F, [[s0, b, y0], [s1, b, y0], [s1, b + 0.16, y0 + 1.0], [s0, b + 0.16, y0 + 1.0]], [0, -0.75, 0.66], [u0 + (s0 - a0) / 16, k / 4 + 0.004, u0 + (s1 - a0) / 16, (k + 1) / 4 - 0.004], [sh, sh, sh]);
      }
    }
    // the aisles themselves: bare concrete steps on the deck, with a painted nosing line down each side
    for (let q = 1; q < nBlk; q++) {
      const ac = a0 + q * blkL, lift = 0.05, dz = lift * tread / Math.hypot(tread, rise), db2 = -lift * rise / Math.hypot(tread, rise);
      fq(pb, F, [[ac - aisleW / 2, walk + db2, front + dz], [ac + aisleW / 2, walk + db2, front + dz], [ac + aisleW / 2, depth + db2, top + dz], [ac - aisleW / 2, depth + db2, top + dz]], [0, -rise, tread], null, [0.47, 0.47, 0.46]);
      for (const e of [-1, 1]) fq(pb, F, [[ac + e * aisleW / 2 - 0.06, walk + db2 * 1.3, front + dz * 1.3], [ac + e * aisleW / 2 + 0.06, walk + db2 * 1.3, front + dz * 1.3], [ac + e * aisleW / 2 + 0.06, depth + db2 * 1.3, top + dz * 1.3], [ac + e * aisleW / 2 - 0.06, depth + db2 * 1.3, top + dz * 1.3]], [0, -rise, tread], null, [0.8, 0.66, 0.16]);
    }
    // a few supporter flags on poles above the crowd
    if (rows >= 6) for (let f = 0, nf = Math.floor(len / 22 + rand() * 1.5); f < nf; f++) {
      const ac = a0 + 2 + rand() * (len - 5), r = 2 + Math.floor(rand() * (rows - 3)), b = walk + (r + 0.7) * tread, y0 = front + r * rise + 0.9, ph = 1.9 + rand() * 0.9, fw = 1.0 + rand() * 0.5, fh = fw * 0.62;
      const c1 = fanCols[Math.floor(rand() * fanCols.length)], c2 = rand() < 0.45 ? [0.86, 0.86, 0.84] : c1, dir = rand() < 0.5 ? 1 : -1;
      fbox(pb, F, ac - 0.025, ac + 0.025, b - 0.025, b + 0.025, y0, y0 + ph, [0.75, 0.75, 0.74], 'top bottom');
      for (const [f0, f1, c] of [[0, 0.5, c1], [0.5, 1, c2]]) for (const n of [-1, 1]) {
        const x0 = ac + dir * (0.03 + f0 * fw), x1 = ac + dir * (0.03 + f1 * fw), sag = q => 0.08 * q;
        fq(pb, F, [[x0, b + n * 0.01, y0 + ph - fh - sag(f0)], [x1, b + n * 0.01, y0 + ph - fh - sag(f1)], [x1, b + n * 0.01, y0 + ph - sag(f1)], [x0, b + n * 0.01, y0 + ph - sag(f0)]], [0, n, 0], null, c);
      }
    }
    // sides, back
    // sides: dark plinth, cladding above it with ribs, and a partner banner where the wall is big enough
    const pl = Math.min(1.0, front * 0.6), sideC = [wallC[0] * 0.74, wallC[1] * 0.74, wallC[2] * 0.74], rake = b => front + 0.95 + (top + 0.15 - front) * b / depth;
    for (const [al, nrm] of [[a0, -1], [a1, 1]]) {
      fq(pb, F, [[al, 0, -sk], [al, depth, -sk], [al, depth, pl], [al, 0, pl]], [nrm, 0, 0], null, [0.24, 0.25, 0.27]);
      fq(pb, F, [[al, 0, pl], [al, depth, pl], [al, depth, top + 1.1], [al, 0, front + 0.95]], [nrm, 0, 0], null, sideC);
      if (quality !== 'low') for (let q = 1; q * 2.6 < depth - 0.6; q++) { const b = q * 2.6; fq(pb, F, [[al + nrm * 0.05, b - 0.09, pl], [al + nrm * 0.05, b + 0.09, pl], [al + nrm * 0.05, b + 0.09, rake(b)], [al + nrm * 0.05, b - 0.09, rake(b)]], [nrm, 0, 0], null, ribC); }
      const bh = 1.25, bw = bh * atlas.aspect, bb0 = depth - 0.9 - bw, by = pl + 0.7;
      if (quality !== 'low' && bb0 > 0.5 && rake(bb0) > by + bh + 0.5) {      // phone tier: no side banner (it stretches the sign chunk bounds and can cost a draw call)
        const u0 = atlas.uv(nextSponsor()), fwd = (nrm > 0) === (st.sg > 0), uv = fwd ? u0 : [u0[2], u0[1], u0[0], u0[3]];
        fq(sb, F, [[al + nrm * 0.07, bb0, by], [al + nrm * 0.07, bb0 + bw, by], [al + nrm * 0.07, bb0 + bw, by + bh], [al + nrm * 0.07, bb0, by + bh]], [nrm, 0, 0], uv);
      }
    }
    // back: dark cladding over a plinth, a pale fascia along the top carrying partner boards
    const backC = [wallC[0] * 0.6, wallC[1] * 0.62, wallC[2] * 0.66];
    fq(pb, F, [[a1, depth, -sk], [a0, depth, -sk], [a0, depth, top + 1.1], [a1, depth, top + 1.1]], [0, 1, 0], null, backC);
    fq(pb, F, [[a1, depth + 0.03, -sk], [a0, depth + 0.03, -sk], [a0, depth + 0.03, pl], [a1, depth + 0.03, pl]], [0, 1, 0], null, [0.2, 0.21, 0.23]);
    if (top > 4.2) {
      const fy0 = top - 0.75, fy1 = top + 1.1;
      fq(pb, F, [[a1, depth + 0.04, fy0], [a0, depth + 0.04, fy0], [a0, depth + 0.04, fy1], [a1, depth + 0.04, fy1]], [0, 1, 0], null, [0.84, 0.85, 0.86]);
      if (quality !== 'low') {
        const bh = 1.3, bw = bh * atlas.aspect, reps = Math.min(6, Math.floor((len - 1) / (bw + 1.2))), nm = nextSponsor(), u0 = atlas.uv(nm), uvB = st.sg > 0 ? [u0[2], u0[1], u0[0], u0[3]] : u0;
        for (let k = 0; k < reps; k++) { const ac = (k - (reps - 1) / 2) * (bw + 1.2); fq(sb, F, [[ac - bw / 2, depth + 0.4, fy0 + 0.27], [ac + bw / 2, depth + 0.4, fy0 + 0.27], [ac + bw / 2, depth + 0.4, fy0 + 0.27 + bh], [ac - bw / 2, depth + 0.4, fy0 + 0.27 + bh]], [0, 1, 0], uvB); }
      }
    }
    // steel columns and a rail along the back, a handrail up each side: breaks up the big flat walls
    for (let q = 0; q <= nBlk; q++) { const ac = Math.min(a1 - 0.2, Math.max(a0 + 0.2, a0 + q * blkL)); fbox(pb, F, ac - 0.2, ac + 0.2, depth, depth + 0.3, -sk, top + 1.1, ribC, 'bottom'); }
    fbox(pb, F, a0 - 0.05, a1 + 0.05, depth - 0.05, depth + 0.34, top + 0.95, top + 1.2, ribC, 'bottom');
    fbox(pb, F, a0 - 0.05, a1 + 0.05, depth, depth + 0.32, Math.min(top * 0.45, 3.2), Math.min(top * 0.45, 3.2) + 0.3, ribC, 'bottom');
    for (const al of [a0, a1]) for (const [u0r, u1r] of [[0.02, 0.1]]) {
      const e = al === a0 ? -1 : 1;
      fq(pb, F, [[al + e * 0.05, walk, front + 1.0 + u0r], [al + e * 0.05, depth, top + 1.15 + u0r], [al + e * 0.05, depth, top + 1.15 + u1r + 0.14], [al + e * 0.05, walk, front + 1.0 + u1r + 0.14]], [e, 0, 0], null, ribC);
    }
    // sponsor fascia along the front wall
    {
      const bh = 1.0, bw = bh * atlas.aspect, reps = Math.floor(len / (bw + 0.25)), nm = nextSponsor(), u0 = atlas.uv(nm), uvF = st.sg > 0 ? u0 : [u0[2], u0[1], u0[0], u0[3]];
      for (let k = 0; k < reps; k++) { const ac = (k - (reps - 1) / 2) * (bw + 0.25); fq(sb, F, [[ac - bw / 2, -0.04, front - 0.3], [ac + bw / 2, -0.04, front - 0.3], [ac + bw / 2, -0.04, front - 0.3 + bh], [ac - bw / 2, -0.04, front - 0.3 + bh]], [0, -1, 0], uvF); }
    }
    if (st.roof || rows >= 18) {
      // Match the procedural bays so the venue's leading edge fits both
      // the fallback and the full structure.
      const ref = rows >= 18 ? 22 : 12, sy = top / (front + ref * rise);
      const ry = top + (ref === 22 ? 4.93 : 4.71) * sy, rf = top + (ref === 22 ? 6.43 : 5.61) * sy;
      fq(pb, F, [[a0 - 0.6, -2.2, rf], [a1 + 0.6, -2.2, rf], [a1 + 0.6, depth + 0.8, ry], [a0 - 0.6, depth + 0.8, ry]], [0, 0, 1], null, [0.86, 0.87, 0.88]);
      fq(pb, F, [[a0 - 0.6, -2.2, rf - 0.35], [a1 + 0.6, -2.2, rf - 0.35], [a1 + 0.6, depth + 0.8, ry - 0.35], [a0 - 0.6, depth + 0.8, ry - 0.35]], [0, 0, -1], null, [0.22, 0.23, 0.25]);
      fq(pb, F, [[a0 - 0.6, -2.2, rf - 0.35], [a1 + 0.6, -2.2, rf - 0.35], [a1 + 0.6, -2.2, rf], [a0 - 0.6, -2.2, rf]], [0, -1, 0], null, [0.3, 0.31, 0.33]);
      for (let k = 0; k <= 4; k++) { const ac = a0 + 0.4 + k * (len - 0.8) / 4; fbox(pb, F, ac - 0.18, ac + 0.18, depth + 0.1, depth + 0.5, top, ry - 0.35, STEEL, 'top bottom'); fbox(pb, F, ac - 0.1, ac + 0.1, walk * 0.4, walk * 0.4 + 0.2, front, rf - 0.6 + (ry - rf) * 0.2, STEEL, 'top bottom'); }
    }
    // Emit procedural modular grandstand bays, solid end caps, and stacked 4-row 3D spectator blocks!
    {
      const nBays = Math.max(1, Math.round(len / 10.0));
      const bayW = len / nBays;
      const sx = bayW / 10.0;
      const isLarge = rows >= 18;
      const refRows = isLarge ? 22 : 12;
      const bayPiece = isLarge ? 'grandstand_bay_22' : (st.roof ? 'grandstand_bay_12_roof' : 'grandstand_bay_12');
      const endPiece = isLarge ? 'grandstand_end_22' : (st.roof ? 'grandstand_end_12_roof' : 'grandstand_end_12');
      const refDepth = walk + refRows * tread;
      const refTop = front + refRows * rise;
      const sz = rows === refRows ? 1.0 : depth / refDepth;
      const sy = rows === refRows ? 1.0 : top / refTop;
      const cA = standAccents[standIdx % standAccents.length];
      const cB = standAccents[(standIdx + 1) % standAccents.length];
      const oy = st.y + lift;
      // Right-handed horizontal X axis matching pushInst (Y x Z where Z = (st.bx, 0, st.bz))
      const zl = Math.hypot(st.bx, st.bz) || 1;
      const nzx = st.bx / zl, nzz = st.bz / zl;
      const xx = nzz, xz = -nzx;
      const standRad = Math.hypot(bayW * 0.5, depth, top) + 2;
      for (let b = 0; b < nBays; b++) {
        const lx = (b - (nBays - 1) * 0.5) * bayW;
        const bxPos = st.x + lx * xx, bzPos = st.z + lx * xz;
        const bSeed = ((standIdx * 31 + b * 17) % 255) / 255;
        pushInst(bayPiece, 'grandstands', st.s || 0, bxPos, oy, bzPos, nzx, nzz, sx, sy, sz, [cA[0], cA[1], cA[2], bSeed], [cB[0], cB[1], cB[2], 0.0], standRad);
        // 4-row 3D sculpted spectator crowd blocks stacked cleanly up the concrete seating deck
        for (let r0 = 0; r0 + 3 < refRows; r0 += 4) {
          const ly = (front + (r0 + 1) * rise) * sy;
          const lz = (walk + r0 * tread) * sz;
          const cxPos = bxPos + lz * nzx, czPos = bzPos + lz * nzz;
          const cPiece = ((standIdx + b + (r0 >> 2)) & 1) ? 'crowd_block_b' : 'crowd_block_a';
          const cSeed = ((standIdx * 43 + b * 23 + r0 * 7) % 255) / 255;
          const swayAmp = 0.65 + 0.35 * hash01(standIdx * 17 + b, r0 + 3);
          pushInst(cPiece, 'grandstands', st.s || 0, cxPos, oy + ly, czPos, nzx, nzz, sx, sy, sz, [cA[0], cA[1], cA[2], cSeed], [cB[0], cB[1], cB[2], swayAmp], 8.5);
        }
      }
      // Solid architectural end-cap wings closing off both ends of the grandstand
      for (const endSign of [-1, 1]) {
        const lx = endSign * (len * 0.5);
        const exPos = st.x + lx * xx, ezPos = st.z + lx * xz;
        pushInst(endPiece, 'grandstands', st.s || 0, exPos, oy, ezPos, nzx, nzz, 1, sy, sz, [cA[0], cA[1], cA[2], ((standIdx * 13 + (endSign > 0 ? 5 : 2)) % 255) / 255], [cB[0], cB[1], cB[2], 0.0], standRad);
      }
    }
    addLegRange('grandstands', pb, pb0, pb.idx.length);
    addLegRange('grandstands', cb, cb0, cb.idx.length);
    addLegRange('grandstands', db, db0, db.idx.length);
    dressGrandstand(F, pb, st, event, standIdx, scn.night, quality === 'low');
  }

  // ------------------------------------------------------------------ local detail builders for track-level props
  // Scoped strictly to lines 745-962 (hoardings, distance boards, marshal posts, TV camera towers, big screens).
  // Uses existing pre-warmed batch buffers (prop, pk_metal, pk_glass, emis, sign) -> zero new shaders or materials.
  const hiProp = quality !== 'low';
  const GALV = [0.60, 0.63, 0.66], GALV_DK = [0.36, 0.39, 0.42], ANOD = [0.14, 0.15, 0.17];
  const ORANGE_FIA = [0.92, 0.40, 0.06], ORANGE_RIB = [0.76, 0.31, 0.05], RED_EXT = [0.78, 0.09, 0.08];
  const YEL_SAFE = [0.90, 0.72, 0.08], CONC_PAD = [0.58, 0.58, 0.56], CONC_DK = [0.40, 0.40, 0.39];
  const RUBBER_DK = [0.10, 0.10, 0.11], BLUE_BC = [0.09, 0.22, 0.44], NAVY_TOP = [0.11, 0.14, 0.19];

  // Cylindrical tube/strut between two local frame points p0=[a,b,y] and p1=[a,b,y]
  const frod = (buf, F, p0, p1, r, segs, col) => {
    const da = p1[0] - p0[0], db = p1[1] - p0[1], dy = p1[2] - p0[2];
    const len = Math.hypot(da, db, dy);
    if (len < 1e-4) return;
    const ta = da / len, tb = db / len, ty = dy / len;
    let ua, ub, uy;
    if (Math.abs(ty) < 0.9) { ua = -tb; ub = ta; uy = 0; }
    else { ua = 1; ub = 0; uy = 0; }
    const ul = Math.hypot(ua, ub, uy) || 1; ua /= ul; ub /= ul; uy /= ul;
    const va = tb * uy - ty * ub, vb = ty * ua - ta * uy, vy = ta * ub - tb * ua;
    const S = Math.max(4, segs | 0);
    for (let i = 0; i < S; i++) {
      const a0 = (i / S) * Math.PI * 2, a1 = ((i + 1) / S) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const n0a = ua * c0 + va * s0, n0b = ub * c0 + vb * s0, n0y = uy * c0 + vy * s0;
      const n1a = ua * c1 + va * s1, n1b = ub * c1 + vb * s1, n1y = uy * c1 + vy * s1;
      const q0 = F.p(p0[0] + n0a * r, p0[1] + n0b * r, p0[2] + n0y * r);
      const q1 = F.p(p0[0] + n1a * r, p0[1] + n1b * r, p0[2] + n1y * r);
      const q2 = F.p(p1[0] + n1a * r, p1[1] + n1b * r, p1[2] + n1y * r);
      const q3 = F.p(p1[0] + n0a * r, p1[1] + n0b * r, p1[2] + n0y * r);
      const nA = F.n(n0a, n0b, n0y), nB = F.n(n1a, n1b, n1y);
      const sh = 0.84 + 0.16 * (0.5 + 0.5 * n0y);
      const rC = col[0] * sh, gC = col[1] * sh, bC = col[2] * sh;
      const v0 = buf.v(q0[0], q0[1], q0[2], nA[0], nA[1], nA[2], 0, 0, rC * 0.9, gC * 0.9, bC * 0.9);
      const v1 = buf.v(q1[0], q1[1], q1[2], nB[0], nB[1], nB[2], 0, 0, rC * 0.9, gC * 0.9, bC * 0.9);
      const v2 = buf.v(q2[0], q2[1], q2[2], nB[0], nB[1], nB[2], 0, 0, rC, gC, bC);
      const v3 = buf.v(q3[0], q3[1], q3[2], nA[0], nA[1], nA[2], 0, 0, rC, gC, bC);
      buf.quad(v0, v1, v2, v3);
    }
  };

  // Vertical cylinder (optionally tapered) in local frame F at (ca, cb), y in [y0, y1]
  const fcyl = (buf, F, ca, cb, y0, y1, r0, r1, segs, col, capTop = true) => {
    const S = Math.max(5, segs | 0);
    const topPts = [];
    for (let i = 0; i < S; i++) {
      const a0 = (i / S) * Math.PI * 2, a1 = ((i + 1) / S) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const q0 = F.p(ca + c0 * r0, cb + s0 * r0, y0);
      const q1 = F.p(ca + c1 * r0, cb + s1 * r0, y0);
      const q2 = F.p(ca + c1 * r1, cb + s1 * r1, y1);
      const q3 = F.p(ca + c0 * r1, cb + s0 * r1, y1);
      const nA = F.n(c0, s0, 0), nB = F.n(c1, s1, 0);
      const sh = 0.85 + 0.15 * Math.cos(a0 - 0.7);
      const rC = col[0] * sh, gC = col[1] * sh, bC = col[2] * sh;
      const v0 = buf.v(q0[0], q0[1], q0[2], nA[0], nA[1], nA[2], 0, 0, rC * 0.82, gC * 0.82, bC * 0.82);
      const v1 = buf.v(q1[0], q1[1], q1[2], nB[0], nB[1], nB[2], 0, 0, rC * 0.82, gC * 0.82, bC * 0.82);
      const v2 = buf.v(q2[0], q2[1], q2[2], nB[0], nB[1], nB[2], 0, 0, rC, gC, bC);
      const v3 = buf.v(q3[0], q3[1], q3[2], nA[0], nA[1], nA[2], 0, 0, rC, gC, bC);
      buf.quad(v0, v1, v2, v3);
      if (capTop) topPts.push(q3);
    }
    if (capTop && topPts.length >= 3) {
      const cp = F.p(ca, cb, y1), nT = F.n(0, 0, 1);
      const cIdx = buf.v(cp[0], cp[1], cp[2], nT[0], nT[1], nT[2], 0, 0, col[0] * 1.04, col[1] * 1.04, col[2] * 1.04);
      const rIds = topPts.map(q => buf.v(q[0], q[1], q[2], nT[0], nT[1], nT[2], 0, 0, col[0], col[1], col[2]));
      const p = buf.pos;
      for (let i = 0; i < rIds.length; i++) {
        const b = rIds[i], c = rIds[(i + 1) % rIds.length];
        const ux = p[b * 3] - cp[0], uy = p[b * 3 + 1] - cp[1], uz = p[b * 3 + 2] - cp[2];
        const vx = p[c * 3] - cp[0], vy = p[c * 3 + 1] - cp[1], vz = p[c * 3 + 2] - cp[2];
        const cy = uz * vx - ux * vz;
        if (cy >= 0) buf.tri(cIdx, b, c); else buf.tri(cIdx, c, b);
      }
    }
  };

  // ------------------------------------------------------------------ sponsor boards along the walls
  const hoardOcc = [new Uint8Array(path.n), new Uint8Array(path.n)];
  {
    const street = path.walls, bh = street ? 0.84 : 1.06, bw = bh * atlas.aspect, pitch = bw + (street ? 0.08 : 0.28);
    const pit = path.pit;
    for (const sg of [1, -1]) {
      const side = sg > 0 ? 0 : 1;
      let s = 40 + (sg > 0 ? 0 : 90) + rand() * 60;
      while (s < L - 30) {
        const count = street ? 8 + Math.floor(rand() * 8) : 5 + Math.floor(rand() * 4);
        // Mix 3 distinct partners across each run (2-3 panels per partner) so long walls never look like repeating stickers
        const runPartners = [nextSponsor(), nextSponsor(), nextSponsor()];
        const groupLen = street ? 3 : 2;
        const runLen = count * pitch;
        let ok = true;
        for (let q = 0; q <= count; q++) {
          const ss = path.wrap(s + q * pitch), i = Math.round(ss / path.ds) % path.n;
          if (path.bridgeMask[i] || plan.occ[side][i] || (pit.zoneLen > 0 && pit.inZone(ss) && pit.sign === sg) || Math.abs(path.kk[i]) > (street ? 0.03 : 0.012)) { ok = false; break; }
        }
        if (ok) {
          if (!street) {
            const i0 = Math.floor(s / path.ds) - 1, i1 = Math.ceil((s + runLen) / path.ds) + 1;
            for (let iq = i0; iq <= i1; iq++) hoardOcc[side][((iq % path.n) + path.n) % path.n] = 1;
          }
          for (let q = 0; q < count; q++) {
            const nm = runPartners[Math.floor(q / groupLen) % runPartners.length];
            const s0 = s + q * pitch, s1 = s0 + bw, w0 = wallAt(s0, sg), w1 = wallAt(s1, sg);
            const wm = wallAt((s0 + s1) * 0.5, sg);
            if (street && (Math.abs(w1 - w0) > 0.25 || Math.abs(wm - (w0 + w1) * 0.5) > 0.12)) continue;
            const off = street ? -0.035 : 2.3, y0 = street ? 0.1 : 1.0;
            const p0 = path.toWorld(s0, sg * (w0 + off), {}), p1 = path.toWorld(s1, sg * (w1 + off), {});
            path.at(s0 + bw / 2, a);
            const buf = P('sign', p0.x, p0.z), uv = atlas.uv(nm), nx = -sg * a.nx, nz = -sg * a.nz;
            const [A, B] = sg > 0 ? [p0, p1] : [p1, p0];
            const id = [buf.v(A.x, A.y + y0, A.z, nx, 0, nz, uv[0], uv[1]), buf.v(B.x, B.y + y0, B.z, nx, 0, nz, uv[2], uv[1]), buf.v(B.x, B.y + y0 + bh, B.z, nx, 0, nz, uv[2], uv[3]), buf.v(A.x, A.y + y0 + bh, A.z, nx, 0, nz, uv[0], uv[3])];
            buf.quad(id[0], id[1], id[2], id[3]);
            const Fb = frame(p0.x, p0.y, p0.z, (p1.x - p0.x) / bw, (p1.z - p0.z) / bw, sg * a.nx, sg * a.nz);
            if (!street) {
              const pbuf = P('prop', p0.x, p0.z), mbuf = P('pk_metal', p0.x, p0.z);
              const gxB = groundY(p0.x + sg * 0.45 * a.nx, p0.z + sg * 0.45 * a.nz) - p0.y;
              const gxB1 = groundY(p1.x + sg * 0.45 * a.nx, p1.z + sg * 0.45 * a.nz) - p1.y;
              const gy = Math.min(0, groundY(p0.x, p0.z) - p0.y, groundY(p1.x, p1.z) - p1.y, gxB, gxB1) - 0.55;
              const a0 = q === 0 ? -0.04 : 0.004;
              const a1 = q === count - 1 ? bw + 0.04 : bw - 0.004;
              const CONC_PLINTH = [0.25, 0.245, 0.23], CONC_CAP = [0.33, 0.32, 0.30];
              const CONC_TOE = [0.13, 0.13, 0.125], SKIRT_DK = [0.13, 0.14, 0.16], STEEL_MT = [0.22, 0.24, 0.26];
              if (hiProp) {
                // Continuous weathered precast concrete base wall plinth split cleanly into non-overlapping toe / shaft / cap tiers
                fbox(pbuf, Fb, a0, a1, -0.08, 0.44, gy, 0.070, CONC_TOE, 'top bottom');
                fbox(pbuf, Fb, a0, a1, -0.08, 0.44, 0.072, 0.358, CONC_PLINTH, 'bottom');
                fbox(pbuf, Fb, a0 + 0.02, a1 - 0.02, -0.05, 0.41, 0.360, 0.44, CONC_CAP, 'bottom');
                // Precast drainage slot & bay expansion joint reveal placed cleanly outside/between adjacent plinths
                fbox(pbuf, Fb, bw * 0.5 - 0.18, bw * 0.5 + 0.18, 0.442, 0.460, 0.02, 0.14, [0.05, 0.05, 0.055], 'bottom');
                if (q > 0) {
                  fbox(pbuf, Fb, -0.003, 0.003, -0.08, 0.44, 0.04, 0.43, [0.07, 0.07, 0.075], 'bottom');
                }
                // Solid matte dark lower acoustic/steel kick-skirt closing the 0.44..y0-fm gap cleanly to the concrete base wall
                fbox(pbuf, Fb, 0.01, bw - 0.01, 0.004, 0.064, 0.442, y0 - 0.046, SKIRT_DK, 'top bottom');
                // Extruded dark-anodized perimeter channel frame (non-overlapping corners around front sign face)
                const fm = 0.045;
                fbox(mbuf, Fb, -fm, bw + fm, -0.022, 0.072, y0 + bh - 0.015, y0 + bh + fm, ANOD);
                fbox(mbuf, Fb, -fm, bw + fm, -0.022, 0.072, y0 - fm, y0 + 0.015, ANOD);
                fbox(mbuf, Fb, -fm, 0.015, -0.022, 0.072, y0 + 0.016, y0 + bh - 0.016, ANOD, 'top bottom');
                fbox(mbuf, Fb, bw - 0.015, bw + fm, -0.022, 0.072, y0 + 0.016, y0 + bh - 0.016, ANOD, 'top bottom');
                // Matte dark composite backing tray + matte dark-steel horizontal stiffening rails (cleanly stratified in depth!)
                fbox(pbuf, Fb, 0.016, bw - 0.016, 0.024, 0.064, y0 + 0.016, y0 + bh - 0.016, [0.16, 0.17, 0.19], 'b-');
                for (const ry of [0.68, y0 + bh * 0.24, y0 + bh * 0.76]) {
                  fbox(mbuf, Fb, 0.05, bw - 0.05, 0.066, 0.104, ry - 0.028, ry + 0.028, STEEL_MT);
                }
                // Matte dark-steel rear structural uprights + diagonal gusset braces bolted atop concrete plinth cap (z >= 0.442)
                const legA = [bw * 0.16, bw * 0.84];
                for (const la of legA) {
                  fbox(mbuf, Fb, la - 0.036, la + 0.036, 0.106, 0.165, 0.474, y0 + bh - 0.08, ANOD, 'bottom');
                  frod(mbuf, Fb, [la, 0.165, y0 + bh * 0.56], [la, 0.36, 0.474], 0.026, 5, STEEL_MT);
                  fbox(mbuf, Fb, la - 0.08, la + 0.08, 0.06, 0.40, 0.442, 0.472, ANOD, 'bottom');
                }
                // Central vertical stiffening mullion on rear (strictly behind horizontal rails!)
                fbox(mbuf, Fb, bw * 0.5 - 0.024, bw * 0.5 + 0.024, 0.106, 0.144, 0.442, y0 + bh - 0.04, ANOD, 'top bottom');
              } else {
                // Low tier: lean grounded concrete base plinth + closed dark rear backing (zero floating legs, no heavier)
                fbox(pbuf, Fb, a0, a1, -0.06, 0.36, gy, 0.44, CONC_PLINTH, 'bottom');
                fbox(pbuf, Fb, 0.0, bw, 0.022, 0.08, 0.442, y0 + bh, SKIRT_DK, 'bottom');
              }
              pushExtraBox(Fb, a0, a1, -0.08, 0.44, Math.min(0, gy), 0.44, 'concrete', { id: `sponsor_plinth_${sg > 0 ? 'L' : 'R'}_${Math.round(s0)}` });
              pushExtraBox(Fb, 0, bw, -0.06, 0.22, 0.44, y0 + bh, 'sign', { breakable: { threshold: 800, mass: 18 }, id: `sponsor_${sg > 0 ? 'L' : 'R'}_${Math.round(s0)}` });
            } else if (hiProp) {
              // Street circuit wall/guardrail hoarding: slim dark anodized aluminum frame rails (non-overlapping corners!) + barrier-top clamp hooks
              const mbuf = P('pk_metal', p0.x, p0.z);
              fbox(mbuf, Fb, -0.018, bw + 0.018, -0.014, 0.026, y0 + bh - 0.008, y0 + bh + 0.028, ANOD);
              fbox(mbuf, Fb, -0.018, bw + 0.018, -0.014, 0.026, y0 - 0.024, y0 + 0.008, ANOD);
              fbox(mbuf, Fb, -0.018, 0.012, -0.014, 0.026, y0 + 0.009, y0 + bh - 0.009, ANOD, 'top bottom');
              fbox(mbuf, Fb, bw - 0.012, bw + 0.018, -0.014, 0.026, y0 + 0.009, y0 + bh - 0.009, ANOD, 'top bottom');
              for (const ca of [bw * 0.22, bw * 0.78]) {
                fbox(mbuf, Fb, ca - 0.032, ca + 0.032, 0.005, 0.095, y0 + bh + 0.030, y0 + bh + 0.072, GALV);
              }
            }
          }
        }
        s += runLen + (street ? 22 + rand() * 44 : 70 + rand() * 130);
      }
    }
  }

  // ------------------------------------------------------------------ distance boards before heavy braking
  {
    // Only real corners (skip gentle straight-line kinks that sit ahead of a heavier corner).
    const realCorners = path.cornersGeo.filter(c => c.angle >= 0.25 && c.radius <= 140);
    const brakeCorners = realCorners.filter(c => c.drop >= 20).sort((x, y) => y.drop - x.drop);
    const placedBoards = [];
    const inCornerWindow = (s, oc) => {
      const span = path.wrap(oc.sB - oc.sA);
      const rel = path.wrap(s - (oc.sA - 18));
      return rel <= span + 30;
    };
    const isApproachStraight = (sStart, sEnd) => {
      const len = path.wrap(sEnd - sStart);
      if (len <= 0 || len > 200) return false;
      for (let d = 0; d <= len; d += 4) {
        const ii = Math.round(path.wrap(sStart + d) / path.ds) % path.n;
        if (Math.abs(path.kk[ii]) > 0.016) return false;
      }
      return true;
    };
    for (const c of brakeCorners) {
      const sg = -c.sign;
      // Walk backward from the braking zone (50 -> 100 -> 150) and stop once the approach curves.
      for (const dist of [50, 100, 150]) {
        const s = path.wrap(c.sA - dist);
        if (!isApproachStraight(s, path.wrap(c.sA - 16))) break;
        const e = edgeAt(s), i = Math.round(s / path.ds) % path.n;
        if (Math.abs(path.kk[i]) > 0.014) continue;
        if (path.bridgeMask[i] || scn.inTunnel(s, 6)) continue;
        if (realCorners.some(oc => oc !== c && inCornerWindow(s, oc))) break;
        if (placedBoards.some(b => b.sg === sg && Math.min(path.wrap(s - b.s), path.wrap(b.s - s)) < 38)) continue;
        if (e.pitLaneD !== null && (e.pitLaneD > 0) === (sg > 0)) continue;
        const wl = sg > 0 ? e.wallL : e.wallR, kb = sg > 0 ? e.kerbL : e.kerbR;
        const rn = sg > 0 ? e.runL : e.runR, rt = sg > 0 ? e.typeL : e.typeR;
        const eM = edgeAt(path.wrap(s - 0.6)), eP = edgeAt(path.wrap(s + 0.6));
        const wlSafe = Math.max(wl, sg > 0 ? eM.wallL : eM.wallR, sg > 0 ? eP.wallL : eP.wallR);
        const stProbe = { s, i, e, k: path.kk[i], bridge: !!path.bridgeMask[i] };
        const bKind = barrierKind(path, stProbe, sg, scn);
        if (bKind === 'none') continue;
        const wantFence = !!(scn.fenceZones ? scn.fenceZones(stProbe, sg) : path.walls);
        const hasRail = !!(scn.rail && bKind === 'concrete' && !stProbe.bridge && (e.pitLaneD === null || (e.pitLaneD > 0) !== (sg > 0)));
        const grassVerge = !path.walls && (rn <= 1.5 || rt === 'grass') && (wl - (e.halfW + kb) >= 4.2);
        let bw = 1.15, bh = 1.0, d, y0, cant = 0, wallCopingBase = false;
        if (grassVerge) {
          // Clean grass verge with room: place track-side of the Armco barrier, >=1.8 m beyond kerb/white line and >=0.8 m clear of barrier.
          const dMin = e.halfW + kb + (kb > 0 ? 1.85 : 1.75) + bw * 0.5;
          const dMax = wl - 0.85 - bw * 0.5;
          d = Math.min(dMax, Math.max(dMin, e.halfW + kb + 2.6 + bw * 0.5));
          y0 = 0.75;
        } else if (wantFence && (bKind === 'concrete' || bKind === 'armco')) {
          // Fenced wall: mount above the barrier on the track-side face of the catch-fence (strictly outside wlSafe, unobstructed by fence mesh).
          bw = 1.05;
          if (bKind === 'concrete' && !hasRail) {
            cant = 0.16; // ~9.2 deg: radial half-span 0.123 m -> inboard >= wlSafe+0.027 m, front face in front of fence (0.26 m)
            d = wlSafe + 0.15;
            y0 = 1.75;
            wallCopingBase = true;
          } else if (bKind === 'concrete') {
            cant = 0.26; // ~15 deg: inboard >= wlSafe+0.06 m, outboard < rail fence (0.42 m)
            d = wlSafe + 0.24;
            y0 = 1.75;
            wallCopingBase = true;
          } else {
            cant = 0.30; // ~17 deg: inboard >= wlSafe+0.12 m, outboard < armco fence (0.52 m)
            d = wlSafe + 0.32;
            y0 = 1.55;
          }
        } else if (wantFence) {
          // Wide tecwall / tecpro / tyre barrier with catch-fence behind: mount perpendicular strictly outside wlSafe and in front of fence mesh.
          bw = 1.10;
          d = wlSafe + 0.65;
          y0 = 1.45;
          wallCopingBase = true;
        } else {
          // Unfenced barrier (asphalt/gravel runoff or narrow verge): mount perpendicular strictly behind the barrier.
          let clearOff;
          if (bKind === 'tecwall') clearOff = 1.52;
          else if (bKind === 'tecpro') clearOff = 1.42;
          else if (bKind === 'tyre') clearOff = 1.48;
          else if (bKind === 'armco') clearOff = 0.45;
          else clearOff = hasRail ? 0.42 : 0.52;
          d = wlSafe + clearOff + bw * 0.5;
          y0 = (bKind === 'tecwall' || bKind === 'tecpro' || bKind === 'tyre') ? 1.45 : 1.35;
        }
        path.at(s, a);
        let fx, fz, bx, bz;
        if (cant > 0) {
          const cs = Math.cos(cant), sn = Math.sin(cant);
          bx = -sg * cs * a.nx - sn * a.tx;
          bz = -sg * cs * a.nz - sn * a.tz;
          fx = -bz; fz = bx;
        } else {
          fx = a.nx; fz = a.nz; bx = -a.tx; bz = -a.tz;
        }
        const F = frame(a.x + sg * d * a.nx, a.y, a.z + sg * d * a.nz, fx, fz, bx, bz);
        const gyRel = groundY(F.ox, F.oz) - a.y;
        const postBot = wallCopingBase ? 0.98 : (!grassVerge && gyRel < -1.2 ? -0.35 : Math.min(0, gyRel) - 0.4);
        const sb = P('sign', a.x, a.z), pb = P('prop', a.x, a.z), mb = P('pk_metal', a.x, a.z);
        fq(sb, F, [[bw / 2, 0.030, y0], [-bw / 2, 0.030, y0], [-bw / 2, 0.030, y0 + bh], [bw / 2, 0.030, y0 + bh]], [0, 1, 0], atlas.uv('dist:' + dist));
        if (hiProp) {
          // Real FIA braking-marker board assembly: deep extruded matte-black outer frame + overhanging rain/glare
          // top hood + recessed backing tray + twin galvanized C-channel steel posts + cross-tie & rear brace structure.
          // Front face stays tightly recessed (b <= 0.068, rain lip b <= 0.095); collider pushExtraBox below is unchanged.
          const FM_DK = [0.016, 0.018, 0.022], HOOD_DK = [0.009, 0.010, 0.012], BACK_DK = [0.026, 0.029, 0.034];
          const G_POST = [0.34, 0.37, 0.40], G_CLAMP = [0.13, 0.15, 0.17];
          const fm = 0.072, hw = bw * 0.5;
          // Dark rigid composite rear backing tray (recessed behind sign face at b = 0.030)
          fbox(pb, F, -hw - 0.005, hw + 0.005, -0.048, 0.024, y0 - 0.005, y0 + bh + 0.005, BACK_DK, 'b+');
          // Deep stepped matte-black extruded aluminum bezel rails framing all 4 edges (projects forward past sign face)
          fbox(mb, F, -hw - fm, hw + fm, -0.054, 0.068, y0 + bh - 0.010, y0 + bh + fm, FM_DK);
          fbox(mb, F, -hw - fm, hw + fm, -0.054, 0.068, y0 - fm, y0 + 0.010, FM_DK);
          fbox(mb, F, -hw - fm, -hw + 0.010, -0.054, 0.068, y0, y0 + bh, FM_DK, 'top bottom');
          fbox(mb, F, hw - 0.010, hw + fm, -0.054, 0.068, y0, y0 + bh, FM_DK, 'top bottom');
          // Overhanging matte-black anti-glare top drip visor hood + corner reinforcing gussets
          fbox(mb, F, -hw - fm - 0.012, hw + fm + 0.012, -0.054, 0.096, y0 + bh + fm - 0.026, y0 + bh + fm + 0.014, HOOD_DK);
          // Twin heavy galvanized rear Unistrut horizontal rails + rear steel diagonal X-bracing
          for (const ry of [y0 + bh * 0.22, y0 + bh * 0.78]) {
            fbox(mb, F, -hw + 0.04, hw - 0.04, -0.092, -0.046, ry - 0.032, ry + 0.032, G_POST);
          }
          frod(mb, F, [-hw + 0.14, -0.088, y0 + bh * 0.22], [hw - 0.14, -0.088, y0 + bh * 0.78], 0.016, 4, G_CLAMP);
          frod(mb, F, [hw - 0.14, -0.088, y0 + bh * 0.22], [-hw + 0.14, -0.088, y0 + bh * 0.78], 0.016, 4, G_CLAMP);
          // Twin substantial galvanized steel C-channel posts + horizontal lower cross-tie + 45 deg knee braces
          const pOff = hw - 0.17;
          const tieY = Math.max(postBot + 0.28, y0 * 0.42);
          fbox(mb, F, -pOff + 0.03, pOff - 0.03, -0.105, -0.042, tieY - 0.026, tieY + 0.026, G_POST);
          for (const pa of [-pOff, pOff]) {
            // Substantial galvanized vertical steel post (wider & deeper so it reads solidly day and night)
            fbox(mb, F, pa - 0.046, pa + 0.046, -0.118, -0.036, postBot, y0 + bh * 0.88, G_POST, 'bottom');
            // Bolted dark steel saddle clamp collars tying post to rear horizontal Unistrut channels
            for (const ry of [y0 + bh * 0.22, y0 + bh * 0.78]) {
              fbox(mb, F, pa - 0.068, pa + 0.068, -0.130, -0.088, ry - 0.044, ry + 0.044, G_CLAMP);
            }
            // Diagonal under-board steel knee brace from post into lower board rail
            frod(mb, F, [pa, -0.075, tieY], [pa + (pa < 0 ? 0.26 : -0.26), -0.060, y0 - fm + 0.02], 0.020, 4, G_CLAMP);
            if (cant > 0 || wallCopingBase) {
              // Fenced / coping-mounted steel clamp shoes + rear wire-mesh tie brackets (-b behind board)
              fbox(mb, F, pa - 0.078, pa + 0.078, -0.125, 0.015, postBot, postBot + 0.048, G_POST);
              if (cant > 0) {
                fbox(mb, F, pa - 0.052, pa + 0.052, -0.185, -0.108, y0 + bh * 0.18, y0 + bh * 0.28, G_CLAMP);
                fbox(mb, F, pa - 0.052, pa + 0.052, -0.185, -0.108, y0 + bh * 0.72, y0 + bh * 0.82, G_CLAMP);
              }
            } else {
              // Ground-mounted bolted FIA shear-plate footing + rear A-frame steel kicker strut (-b = downstream)
              const baseY = Math.max(postBot + 0.35, -0.02);
              fbox(mb, F, pa - 0.095, pa + 0.095, -0.135, 0.028, baseY, baseY + 0.042, G_CLAMP);
              fbox(pb, F, pa - 0.115, pa + 0.115, -0.145, 0.038, postBot, baseY, [0.16, 0.16, 0.155], 'bottom');
              // Angled galvanized rear raker brace strut + rear footing shoe (strictly behind board on -b)
              frod(mb, F, [pa, -0.095, y0 + bh * 0.26], [pa, -0.34, baseY + 0.03], 0.022, 4, G_POST);
              fbox(pb, F, pa - 0.085, pa + 0.085, -0.42, -0.26, postBot, baseY + 0.02, [0.16, 0.16, 0.155], 'bottom');
            }
          }
          // Crisp FIA amber safety trim accent inlaid along lower front bezel lip
          fbox(pb, F, -hw + 0.06, hw - 0.06, 0.064, 0.072, y0 - fm + 0.010, y0 - 0.014, [0.68, 0.44, 0.02], 'b-');
        } else {
          fbox(pb, F, -bw / 2, bw / 2, -0.03, 0.02, y0, y0 + bh, [0.3, 0.3, 0.3], 'b+');
          fbox(pb, F, -bw / 2 + 0.08, -bw / 2 + 0.16, -0.06, 0.0, postBot, y0, STEEL, 'top bottom');
          fbox(pb, F, bw / 2 - 0.16, bw / 2 - 0.08, -0.06, 0.0, postBot, y0, STEEL, 'top bottom');
        }
        const colHalfB = cant > 0 ? 0.04 : 0.10;
        pushExtraBox(F, -bw / 2, bw / 2, -colHalfB, colHalfB, 0.0, y0 + bh, 'sign', { breakable: { threshold: 550, mass: 12 }, id: `dist_${dist}_${Math.round(s)}` });
        placedBoards.push({ s, sg });
      }
    }
  }

  // ------------------------------------------------------------------ marshal posts and TV towers
  {
    let k = 0;
    for (let s = 120; s < L - 60; s += 190 + rand() * 60, k++) {
      const sg = k % 2 ? 1 : -1, side = sg > 0 ? 0 : 1, i = Math.round(s / path.ds) % path.n;
      if (path.bridgeMask[i] || plan.occ[side][i] || (path.pit.zoneLen > 0 && path.pit.inZone(s))) continue;
      if (path.freeRaw[side][i] < path.lay.wall[side][i] + 7) continue;
      const w = wallAt(s, sg) + (path.walls ? 0.9 : 1.6), F = trackFrame(s, sg * w, sg);
      const buf = P('prop', a.x, a.z), mb = P('pk_metal', a.x, a.z), eb = P('emis', a.x, a.z);
      const gy = Math.min(0, groundY(a.x + sg * (w + 1.2) * a.nx, a.z + sg * (w + 1.2) * a.nz) - a.y) - 0.3;
      if (hiProp) {
        // 1. Chamfered concrete plinth + raised non-slip deck + 2 rear access stairs
        fbox(buf, F, -1.26, 1.26, -0.04, 2.26, gy, 0.28, CONC_DK, 'bottom');
        fbox(buf, F, -1.22, 1.22, 0.0, 2.22, 0.28, 0.36, CONC_PAD, 'bottom');
        // Dark steel deck apron trim + rear entry steps (a in [0.32, 1.08], b = 1.96..2.34)
        fbox(mb, F, -1.23, 1.23, -0.01, 2.23, 0.32, 0.365, GALV_DK, 'bottom');
        fbox(buf, F, 0.32, 1.08, 2.18, 2.35, gy, 0.19, CONC_PAD, 'bottom');
        fbox(mb, F, 0.32, 1.08, 2.31, 2.355, 0.17, 0.20, YEL_SAFE);
        fbox(mb, F, 0.32, 1.08, 2.18, 2.225, 0.34, 0.37, YEL_SAFE);

        // 2. Ribbed FIA Safety-Orange front & side protective parapet wall + black rubber bumper coping + white safety band
        fbox(buf, F, -1.16, 1.16, 0.08, 0.20, 0.36, 1.20, ORANGE_FIA, 'bottom');
        fbox(buf, F, -1.16, -1.04, 0.08, 1.25, 0.36, 1.20, ORANGE_FIA, 'bottom');
        fbox(buf, F, 1.04, 1.16, 0.08, 1.25, 0.36, 1.20, ORANGE_FIA, 'bottom');
        // Vertical stamped stiffening ribs across the front safety parapet
        for (let ri = -4; ri <= 4; ri++) {
          const ra = ri * 0.24;
          fbox(buf, F, ra - 0.04, ra + 0.04, 0.055, 0.085, 0.42, 1.14, ORANGE_RIB, 'b+');
        }
        // Reflective white FIA horizontal safety stripe across front & sides
        fbox(buf, F, -1.17, 1.17, 0.05, 0.21, 0.88, 0.98, WHITE);
        // Thick black rubber top bumper coping on front parapet + interior clipboard/comms desk ledge
        fbox(buf, F, -1.19, 1.19, 0.04, 0.24, 1.20, 1.27, RUBBER_DK);
        fbox(buf, F, -0.95, 0.35, 0.24, 0.50, 1.02, 1.07, [0.34, 0.35, 0.38]);
        // Marshal radio comms box + whip antenna on the desk
        fbox(mb, F, -0.82, -0.52, 0.28, 0.46, 1.07, 1.22, ANOD, 'bottom');
        fbox(buf, F, -0.78, -0.60, 0.26, 0.29, 1.11, 1.18, YEL_SAFE);
        fcyl(mb, F, -0.56, 0.42, 1.22, 1.72, 0.008, 0.004, 5, ANOD, false);

        // 3. Rear & side galvanized tubular steel perimeter safety guardrails + kickboard (leaving stair opening clear)
        fbox(mb, F, -1.14, 0.30, 2.06, 2.11, 0.36, 0.49, YEL_SAFE, 'bottom');
        fbox(mb, F, -1.14, -1.09, 1.25, 2.11, 0.36, 0.49, YEL_SAFE, 'bottom');
        fbox(mb, F, 1.09, 1.14, 1.25, 2.11, 0.36, 0.49, YEL_SAFE, 'bottom');
        for (const ry of [0.80, 1.18]) {
          frod(mb, F, [-1.10, 2.08, ry], [0.30, 2.08, ry], 0.022, 5, GALV);
          frod(mb, F, [-1.10, 1.22, ry], [-1.10, 2.08, ry], 0.022, 5, GALV);
          frod(mb, F, [1.10, 1.22, ry], [1.10, 2.08, ry], 0.022, 5, GALV);
        }
        // Intermediate guardrail stanchions
        fcyl(mb, F, -0.40, 2.08, 0.36, 1.20, 0.024, 0.024, 6, GALV, true);
        fcyl(mb, F, 0.30, 2.08, 0.36, 1.20, 0.024, 0.024, 6, GALV, true);

        // 4. Four galvanized structural tubular corner posts + bolted base shoes + diagonal corner knee braces + roof frame
        const posts = [[-1.08, 0.14], [1.08, 0.14], [-1.08, 2.08], [1.08, 2.08]];
        for (const [pa, pb] of posts) {
          const topY = pb < 1.0 ? 2.60 : 2.48;
          fcyl(mb, F, pa, pb, 0.36, topY, 0.044, 0.042, 6, GALV, false);
          fbox(mb, F, pa - 0.085, pa + 0.085, pb - 0.085, pb + 0.085, 0.36, 0.40, GALV_DK, 'bottom');
        }
        // Roof perimeter purlins + diagonal knee braces on front & rear bays
        frod(mb, F, [-1.08, 0.14, 2.58], [1.08, 0.14, 2.58], 0.034, 5, GALV);
        frod(mb, F, [-1.08, 2.08, 2.46], [1.08, 2.08, 2.46], 0.034, 5, GALV);
        frod(mb, F, [-1.08, 0.14, 2.58], [-1.08, 2.08, 2.46], 0.032, 5, GALV);
        frod(mb, F, [1.08, 0.14, 2.58], [1.08, 2.08, 2.46], 0.032, 5, GALV);
        frod(mb, F, [-1.08, 0.14, 2.22], [-0.72, 0.14, 2.58], 0.022, 5, GALV_DK);
        frod(mb, F, [1.08, 0.14, 2.22], [0.72, 0.14, 2.58], 0.022, 5, GALV_DK);
        frod(mb, F, [-1.08, 0.14, 2.24], [-1.08, 0.54, 2.55], 0.022, 5, GALV_DK);
        frod(mb, F, [1.08, 0.14, 2.24], [1.08, 0.54, 2.55], 0.022, 5, GALV_DK);

        // 5. Sloped standing-seam white FIA canopy roof with dark-anthracite gutter fascia
        fq(buf, F, [[-1.30, -0.14, 2.66], [1.30, -0.14, 2.66], [1.30, 2.34, 2.52], [-1.30, 2.34, 2.52]], [0, 0.056, 0.998], null, WHITE);
        fq(buf, F, [[-1.30, 2.34, 2.46], [1.30, 2.34, 2.46], [1.30, -0.14, 2.59], [-1.30, -0.14, 2.59]], [0, -0.052, -0.998], null, [0.68, 0.70, 0.72]);
        // Perimeter fascia gutter trim
        fbox(mb, F, -1.31, 1.31, -0.16, -0.10, 2.56, 2.68, ANOD);
        fbox(mb, F, -1.31, 1.31, 2.30, 2.36, 2.44, 2.54, ANOD);
        fbox(mb, F, -1.32, -1.26, -0.14, 2.34, 2.48, 2.65, ANOD);
        fbox(mb, F, 1.26, 1.32, -0.14, 2.34, 2.48, 2.65, ANOD);
        // 5 raised standing-seam metal ribs running front-to-back over roof
        for (let ri = -2; ri <= 2; ri++) {
          const ra = ri * 0.52;
          frod(mb, F, [ra, -0.12, 2.67], [ra, 2.32, 2.53], 0.018, 4, GALV);
        }

        // 6. Hooded FIA DigiFlag LED light panel mounted on cantilevered brackets facing oncoming traffic (-a)
        const DF_CAB = [0.018, 0.020, 0.024], DF_HOOD = [0.008, 0.009, 0.011], DF_BED = [0.006, 0.007, 0.009];
        for (const ly of [1.62, 2.10]) {
          frod(mb, F, [-1.06, 0.14, ly], [-1.22, -0.08, ly], 0.028, 5, GALV);
          fbox(mb, F, -1.25, -1.17, -0.15, -0.01, ly - 0.05, ly + 0.05, DF_CAB);
        }
        // Main sealed matte-black cabinet + dark rear cooling ribs & IP66 junction box (+a back strictly dark)
        fbox(mb, F, -1.36, -1.20, -0.48, 0.30, 1.44, 2.28, DF_CAB);
        for (const rb of [-0.36, -0.18, 0.0, 0.18]) {
          fbox(mb, F, -1.20, -1.17, rb - 0.016, rb + 0.016, 1.50, 2.22, DF_HOOD);
        }
        // Deep front-only (-a) perimeter bezel + overhanging top & tapered cheek anti-glare sun visors
        fbox(mb, F, -1.56, -1.35, -0.49, 0.31, 2.24, 2.29, DF_HOOD);
        fbox(mb, F, -1.52, -1.35, -0.49, -0.44, 1.80, 2.25, DF_HOOD);
        fbox(mb, F, -1.52, -1.35, 0.26, 0.31, 1.80, 2.25, DF_HOOD);
        fbox(mb, F, -1.45, -1.35, -0.49, -0.44, 1.44, 1.80, DF_HOOD);
        fbox(mb, F, -1.45, -1.35, 0.26, 0.31, 1.44, 1.80, DF_HOOD);
        fbox(mb, F, -1.43, -1.35, -0.49, 0.31, 1.44, 1.49, DF_HOOD);
        // Recessed pitch-black LED louver bed + 6x5 small discrete spaced LED diode dots (strongly attenuated in daylight)
        fq(buf, F, [[-1.364, -0.43, 1.49], [-1.364, 0.25, 1.49], [-1.364, 0.25, 2.23], [-1.364, -0.43, 2.23]], [-1, 0, 0], null, DF_BED);
        const dfLedCol = scn.night ? [0.05, 0.46, 0.14] : [0.022, 0.16, 0.050];
        for (let gx = 0; gx < 6; gx++) {
          for (let gyi = 0; gyi < 5; gyi++) {
            const b0 = -0.395 + gx * 0.106, b1 = b0 + 0.052;
            const yy0 = 1.545 + gyi * 0.132, yy1 = yy0 + 0.064;
            fq(eb, F, [[-1.370, b0, yy0], [-1.370, b1, yy0], [-1.370, b1, yy1], [-1.370, b0, yy1]], [-1, 0, 0], null, dfLedCol);
          }
        }

        // 7. Trackside signal flag rack + 4 angled rolled FIA flags (Yellow, Blue, Red, White)
        fbox(mb, F, 0.36, 0.98, 0.22, 0.34, 0.72, 0.80, GALV_DK);
        const flagCols = [YEL_SAFE, [0.08, 0.32, 0.88], [0.85, 0.10, 0.09], WHITE];
        for (let fi = 0; fi < 4; fi++) {
          const fa = 0.44 + fi * 0.15;
          frod(mb, F, [fa, 0.28, 0.50], [fa + 0.04, 0.44, 1.62], 0.014, 5, GALV);
          frod(buf, F, [fa + 0.02, 0.36, 1.02], [fa + 0.04, 0.43, 1.56], 0.036, 6, flagCols[fi]);
        }

        // 8. Twin FIA 6 kg red dry-powder fire extinguishers in steel deck cradle (left interior deck)
        fbox(mb, F, -0.98, -0.46, 0.42, 0.74, 0.36, 0.44, GALV_DK, 'bottom');
        for (const ea of [-0.84, -0.60]) {
          fcyl(buf, F, ea, 0.58, 0.40, 0.94, 0.095, 0.095, 8, RED_EXT, false);
          fcyl(buf, F, ea, 0.58, 0.94, 1.01, 0.095, 0.038, 8, RED_EXT, true);
          fcyl(mb, F, ea, 0.58, 1.01, 1.08, 0.026, 0.022, 6, GALV, true);
          fbox(mb, F, ea - 0.015, ea + 0.08, 0.56, 0.60, 1.05, 1.09, ANOD);
          frod(buf, F, [ea - 0.06, 0.56, 1.02], [ea - 0.10, 0.52, 0.64], 0.016, 5, RUBBER_DK);
        }
      } else {
        fbox(buf, F, -1.2, 1.2, 0, 2.2, gy, 0.35, CONC);
        fbox(buf, F, -1.1, 1.1, 0.1, 2.1, 0.35, 1.25, [0.92, 0.45, 0.08], 'bottom');
        for (const [al, b] of [[-1.05, 0.15], [1.05, 0.15], [-1.05, 2.05], [1.05, 2.05]]) fbox(buf, F, al - 0.05, al + 0.05, b - 0.05, b + 0.05, 1.25, 2.55, STEEL, 'top bottom');
        fbox(buf, F, -1.3, 1.3, -0.15, 2.35, 2.55, 2.67, WHITE);
        fbox(buf, F, -1.36, -1.22, -0.5, 0.3, 1.4, 2.3, [0.015, 0.017, 0.020], 'bottom');
        fq(buf, F, [[-1.37, -0.44, 1.46], [-1.37, 0.24, 1.46], [-1.37, 0.24, 2.24], [-1.37, -0.44, 2.24]], [-1, 0, 0], null, scn.night ? [0.05, 0.45, 0.14] : [0.028, 0.18, 0.055]);
      }
      pushExtraBox(F, -1.3, 1.3, -0.15, 2.35, gy, 2.67, 'marshal', { id: `marshal_${k}` });
    }

    // TV camera towers beside some stands and on the outside of big corners
    let tv = 0;
    for (const c of path.cornersGeo) {
      if (tv >= (quality === 'low' ? 4 : 9) || c.angle < 0.7) continue;
      const sg = -c.sign, side = sg > 0 ? 0 : 1, s = path.wrap(c.sApex - 46), i = Math.round(s / path.ds) % path.n;
      if (plan.occ[side][i] || path.bridgeMask[i] || path.freeRaw[side][i] < path.lay.wall[side][i] + 12) continue;
      const w = wallAt(s, sg) + 4.5, F = trackFrame(s, sg * w, sg), H = 7.5;
      const buf = P('prop', a.x, a.z), mb = P('pk_metal', a.x, a.z), gb = P('pk_glass', a.x, a.z), eb = P('emis', a.x, a.z);
      const gy = Math.min(0, groundY(a.x + sg * (w + 1.5) * a.nx, a.z + sg * (w + 1.5) * a.nz) - a.y) - 0.4;
      if (hiProp) {
        const corners = [[-1.4, 0], [1.4, 0], [-1.4, 2.8], [1.4, 2.8]];
        // 1. Concrete foundation pad footings + bolted galvanized base plates + 4 tubular steel scaffold standards
        const baseY = Math.max(gy + 0.36, -0.05);
        for (const [al, bl] of corners) {
          fbox(buf, F, al - 0.28, al + 0.28, bl - 0.28, bl + 0.28, gy, baseY + 0.14, CONC_PAD, 'bottom');
          fbox(mb, F, al - 0.17, al + 0.17, bl - 0.17, bl + 0.17, baseY + 0.14, baseY + 0.19, GALV_DK, 'bottom');
          fcyl(mb, F, al, bl, baseY + 0.18, H + 1.14, 0.058, 0.054, 6, GALV, true);
        }
        // 2. Three structural scaffold bays with horizontal ledgers & full diagonal X-bracing on ALL 4 faces
        const bays = [Math.max(baseY + 0.35, 0.25), 2.55, 5.00, H - 0.04];
        for (let bi = 0; bi < bays.length; bi++) {
          const yL = bays[bi];
          frod(mb, F, [-1.4, 0, yL], [1.4, 0, yL], 0.036, 5, GALV);
          frod(mb, F, [-1.4, 2.8, yL], [1.4, 2.8, yL], 0.036, 5, GALV);
          frod(mb, F, [-1.4, 0, yL], [-1.4, 2.8, yL], 0.036, 5, GALV);
          frod(mb, F, [1.4, 0, yL], [1.4, 2.8, yL], 0.036, 5, GALV);
          if (bi < bays.length - 1) {
            const yU = bays[bi + 1];
            // Front & back X-bracing
            frod(mb, F, [-1.4, 0, yL], [1.4, 0, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [1.4, 0, yL], [-1.4, 0, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [-1.4, 2.8, yL], [1.4, 2.8, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [1.4, 2.8, yL], [-1.4, 2.8, yU], 0.026, 4, GALV_DK);
            // Left & right X-bracing
            frod(mb, F, [-1.4, 0, yL], [-1.4, 2.8, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [-1.4, 2.8, yL], [-1.4, 0, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [1.4, 0, yL], [1.4, 2.8, yU], 0.026, 4, GALV_DK);
            frod(mb, F, [1.4, 2.8, yL], [1.4, 0, yU], 0.026, 4, GALV_DK);
          }
        }
        // 3. Vertical steel access ladder along the left face with cylindrical rungs + upper fall-arrest safety cage
        const ladA = -1.46, lb0 = 1.15, lb1 = 1.65;
        frod(mb, F, [ladA, lb0, baseY + 0.15], [ladA, lb0, H + 0.95], 0.024, 5, GALV);
        frod(mb, F, [ladA, lb1, baseY + 0.15], [ladA, lb1, H + 0.95], 0.024, 5, GALV);
        for (let yr = baseY + 0.50; yr <= H + 0.1; yr += 0.42) {
          frod(mb, F, [ladA, lb0, yr], [ladA, lb1, yr], 0.015, 4, GALV);
        }
        // Safety cage vertical straps + 5 rectangular cage hoops from y = 3.0 to 7.1
        for (let yc = 3.0; yc <= 7.1; yc += 1.0) {
          frod(mb, F, [ladA, lb0, yc], [ladA - 0.56, lb0 - 0.08, yc], 0.014, 4, GALV_DK);
          frod(mb, F, [ladA - 0.56, lb0 - 0.08, yc], [ladA - 0.56, lb1 + 0.08, yc], 0.014, 4, GALV_DK);
          frod(mb, F, [ladA - 0.56, lb1 + 0.08, yc], [ladA, lb1, yc], 0.014, 4, GALV_DK);
        }
        frod(mb, F, [ladA - 0.56, 1.40, 3.0], [ladA - 0.56, 1.40, 7.1], 0.014, 4, GALV_DK);

        // 4. Galvanized slatted camera deck + I-beam perimeter fascia + hi-vis kickplate + 3-tier safety handrails
        fbox(mb, F, -1.60, 1.60, -0.20, 3.00, H - 0.02, H + 0.14, GALV_DK);
        for (let da = -1.35; da <= 1.35; da += 0.45) {
          fbox(mb, F, da - 0.18, da + 0.18, -0.14, 2.94, H + 0.135, H + 0.158, GALV, 'bottom');
        }
        // Hi-vis safety-yellow toe kickplate around deck perimeter
        fbox(buf, F, -1.61, 1.61, -0.21, -0.17, H + 0.14, H + 0.30, YEL_SAFE);
        fbox(buf, F, -1.61, 1.61, 2.97, 3.01, H + 0.14, H + 0.30, YEL_SAFE);
        fbox(buf, F, -1.61, -1.57, -0.20, 3.00, H + 0.14, H + 0.30, YEL_SAFE);
        fbox(buf, F, 1.57, 1.61, -0.20, 3.00, H + 0.14, H + 0.30, YEL_SAFE);
        // Perimeter guardrail stanchions + mid & top tubular safety rails
        for (const [ra, rb] of [[-1.56, -0.16], [0, -0.16], [1.56, -0.16], [-1.56, 2.96], [0, 2.96], [1.56, 2.96], [-1.56, 1.40], [1.56, 1.40]]) {
          fcyl(mb, F, ra, rb, H + 0.14, H + 1.14, 0.028, 0.026, 5, GALV, true);
        }
        for (const ry of [H + 0.62, H + 1.10]) {
          frod(mb, F, [-1.56, -0.16, ry], [1.56, -0.16, ry], 0.024, 5, GALV);
          frod(mb, F, [-1.56, 2.96, ry], [1.56, 2.96, ry], 0.024, 5, GALV);
          frod(mb, F, [-1.56, -0.16, ry], [-1.56, 2.96, ry], 0.024, 5, GALV);
          frod(mb, F, [1.56, -0.16, ry], [1.56, 2.96, ry], 0.024, 5, GALV);
        }
        // Framed deep-blue broadcast scrim panel clipped across the front rail
        fbox(buf, F, -1.48, 1.48, -0.215, -0.185, H + 0.30, H + 1.06, BLUE_BC);
        fbox(mb, F, -1.50, 1.50, -0.225, -0.175, H + 1.04, H + 1.09, ANOD);

        // 5. Heavy 3-leg broadcast tripod + spreader + machined fluid pan-tilt head + detailed F1 broadcast telephoto camera
        const camA = 0.0, camB = 0.62, headY = H + 1.38;
        const feet = [[camA, camB - 0.44], [camA - 0.42, camB + 0.36], [camA + 0.42, camB + 0.36]];
        for (const [fa, fb] of feet) {
          frod(mb, F, [fa, fb, H + 0.16], [camA, camB, headY - 0.10], 0.024, 5, ANOD);
          frod(mb, F, [camA, camB, H + 0.56], [fa * 0.72 + camA * 0.28, fb * 0.72 + camB * 0.28, H + 0.56], 0.015, 4, GALV_DK);
          fcyl(mb, F, fa, fb, H + 0.15, H + 0.20, 0.048, 0.036, 6, RUBBER_DK, true);
        }
        // Fluid head & quick-release wedge plate
        fcyl(mb, F, camA, camB, headY - 0.14, headY, 0.095, 0.088, 8, ANOD, true);
        fbox(mb, F, camA - 0.11, camA + 0.11, camB - 0.14, camB + 0.16, headY, headY + 0.06, GALV_DK);
        // Broadcast box camera body + side monitor viewfinder hood + twin pan-bar handles
        fbox(buf, F, camA - 0.15, camA + 0.15, camB - 0.12, camB + 0.42, headY + 0.06, headY + 0.36, [0.11, 0.12, 0.14]);
        fbox(mb, F, camA - 0.16, camA + 0.16, camB - 0.06, camB + 0.36, headY + 0.36, headY + 0.40, ANOD);
        // Top carry handle + rear OLED broadcast viewfinder with sun hood
        frod(mb, F, [camA, camB - 0.02, headY + 0.46], [camA, camB + 0.30, headY + 0.46], 0.018, 5, ANOD);
        fbox(buf, F, camA - 0.13, camA + 0.13, camB + 0.42, camB + 0.64, headY + 0.28, headY + 0.48, DARK);
        fq(gb, F, [[camA - 0.10, camB + 0.645, headY + 0.31], [camA + 0.10, camB + 0.645, headY + 0.31], [camA + 0.10, camB + 0.645, headY + 0.45], [camA - 0.10, camB + 0.645, headY + 0.45]], [0, 1, 0], null, [0.16, 0.28, 0.42]);
        // Twin angled operator pan/zoom handles projecting rearward
        frod(mb, F, [camA - 0.14, camB + 0.12, headY + 0.04], [camA - 0.28, camB + 0.72, headY - 0.06], 0.015, 5, GALV_DK);
        frod(mb, F, [camA + 0.14, camB + 0.12, headY + 0.04], [camA + 0.28, camB + 0.72, headY - 0.06], 0.015, 5, GALV_DK);
        // Long stepped broadcast telephoto box-lens barrel pointing toward track (-b) + matte box sun hood + glass lens
        frod(mb, F, [camA, camB - 0.12, headY + 0.21], [camA, camB - 0.46, headY + 0.21], 0.092, 8, ANOD);
        frod(mb, F, [camA, camB - 0.46, headY + 0.21], [camA, camB - 0.78, headY + 0.21], 0.112, 8, [0.16, 0.17, 0.20]);
        // Matte-box lens hood + reflective optical front glass element + live red ON-AIR tally LED
        fbox(buf, F, camA - 0.15, camA + 0.15, camB - 0.94, camB - 0.76, headY + 0.09, headY + 0.34, DARK);
        fq(gb, F, [[camA - 0.10, camB - 0.785, headY + 0.12], [camA + 0.10, camB - 0.785, headY + 0.12], [camA + 0.10, camB - 0.785, headY + 0.30], [camA - 0.10, camB - 0.785, headY + 0.30]], [0, -1, 0], null, [0.18, 0.26, 0.38]);
        fbox(eb, F, camA - 0.045, camA + 0.045, camB - 0.88, camB - 0.78, headY + 0.34, headY + 0.385, [1.0, 0.12, 0.08]);

        // 6. Broadcast fiber-optic control flight case & coiled cable drum on deck (replaces old cartoon box operator!)
        fbox(buf, F, 0.78, 1.38, 1.55, 2.15, H + 0.16, H + 0.68, ANOD, 'bottom');
        fbox(mb, F, 0.76, 1.40, 1.53, 2.17, H + 0.64, H + 0.70, GALV);
        fcyl(buf, F, -0.88, 1.92, H + 0.16, H + 0.42, 0.24, 0.24, 8, RUBBER_DK, true);
        fcyl(mb, F, -0.88, 1.92, H + 0.42, H + 0.46, 0.10, 0.10, 6, YEL_SAFE, true);

        // 7. Overhead lightweight tubular weather canopy frame + taut dark shade cover over camera station
        for (const [ca, cb] of [[-1.54, -0.14], [1.54, -0.14], [-1.54, 2.94], [1.54, 2.94]]) {
          fcyl(mb, F, ca, cb, H + 1.12, H + 2.54, 0.026, 0.024, 5, GALV, false);
        }
        frod(mb, F, [-1.54, -0.14, H + 2.52], [1.54, -0.14, H + 2.52], 0.024, 5, GALV);
        frod(mb, F, [-1.54, 2.94, H + 2.40], [1.54, 2.94, H + 2.40], 0.024, 5, GALV);
        frod(mb, F, [-1.54, -0.14, H + 2.52], [-1.54, 2.94, H + 2.40], 0.024, 5, GALV);
        frod(mb, F, [1.54, -0.14, H + 2.52], [1.54, 2.94, H + 2.40], 0.024, 5, GALV);
        fq(buf, F, [[-1.62, -0.22, H + 2.56], [1.62, -0.22, H + 2.56], [1.62, 3.02, H + 2.43], [-1.62, 3.02, H + 2.43]], [0, 0.04, 0.999], null, NAVY_TOP);
        fq(buf, F, [[-1.62, 3.02, H + 2.40], [1.62, 3.02, H + 2.40], [1.62, -0.22, H + 2.53], [-1.62, -0.22, H + 2.53]], [0, -0.04, -0.999], null, [0.08, 0.10, 0.13]);
      } else {
        for (const [al, b] of [[-1.4, 0], [1.4, 0], [-1.4, 2.8], [1.4, 2.8]]) fbox(buf, F, al - 0.07, al + 0.07, b - 0.07, b + 0.07, gy, H + 1.1, STEEL, 'top bottom');
        for (const y of [2.4, 4.9]) { fbox(buf, F, -1.4, 1.4, -0.04, 0.04, y, y + 0.08, STEEL); fbox(buf, F, -1.4, 1.4, 2.76, 2.84, y, y + 0.08, STEEL); fbox(buf, F, -1.44, -1.36, 0, 2.8, y, y + 0.08, STEEL); fbox(buf, F, 1.36, 1.44, 0, 2.8, y, y + 0.08, STEEL); }
        fbox(buf, F, -1.6, 1.6, -0.2, 3.0, H, H + 0.12, [0.45, 0.45, 0.46]);
        fbox(buf, F, -1.6, 1.6, -0.22, -0.18, H + 0.12, H + 1.1, [0.1, 0.25, 0.5], 'top bottom');
        fbox(buf, F, -0.25, 0.25, 0.3, 1.0, H + 1.2, H + 1.6, DARK);
        fbox(buf, F, -0.05, 0.05, 0.6, 0.7, H + 0.12, H + 1.2, STEEL, 'top bottom');
      }
      pushExtraBox(F, -1.55, 1.55, -0.15, 2.95, gy, H + 1.1, 'building', { id: `tv_tower_${tv}` });
      tv++;
    }
  }

  // ------------------------------------------------------------------ big screens opposite the largest stands
  {
    const screens = new Batch();
    const big = plan.stands.filter(q => q.s !== undefined && q.sg !== undefined && q.rows >= 8).sort((p, q) => q.len * q.rows - p.len * p.rows);
    let made = 0; const used = [];
    for (const st of big) {
      if (made >= (quality === 'low' ? 2 : 4)) break;
      const sg = -st.sg, side = sg > 0 ? 0 : 1, s = path.wrap(st.s), i = Math.round(s / path.ds) % path.n;
      if (used.some(u => Math.abs(u - s) < 160)) continue;
      let ok = !path.bridgeMask[i] && !scn.inTunnel(s, 12) && !(path.pit.zoneLen > 0 && path.pit.inZone(s) && path.pit.sign === sg) && path.freeRaw[side][i] >= path.lay.wall[side][i] + 9;
      for (let q = -2; ok && q <= 2; q++) if (plan.occ[side][(i + q * 2 + path.n) % path.n]) ok = false;
      if (!ok) continue;
      const w = wallAt(s, sg) + 4.2, F = trackFrame(s, sg * w, sg), pb = P('prop', a.x, a.z), mb = P('pk_metal', a.x, a.z), eb = hiProp ? P('emis', a.x, a.z) : null;
      const gy = Math.min(0, groundY(a.x + sg * (w + 0.5) * a.nx, a.z + sg * (w + 0.5) * a.nz) - a.y) - 0.4;
      const W2 = 4.6, y0 = 3.4, y1 = 8.6;
      if (hiProp) {
        const CAB_BK = [0.011, 0.013, 0.016], HOOD_BK = [0.007, 0.008, 0.010], CAB_REAR = [0.019, 0.021, 0.026];
        const TRUSS_G = [0.34, 0.37, 0.40], TRUSS_DK = [0.13, 0.15, 0.18], PLINTH_C = [0.17, 0.17, 0.165];
        const baseY = Math.max(gy + 0.38, -0.05);
        const legTop = y0 - 0.54;
        // 1. Twin 4-chord open steel lattice truss-tower legs on stepped concrete plinths (unmistakably twin-truss from every angle)
        for (const al of [-3.2, 3.2]) {
          // Stepped concrete foundation plinth + chamfered cap + bolted steel baseplate
          fbox(pb, F, al - 0.58, al + 0.58, -0.06, 0.96, gy, baseY + 0.30, PLINTH_C, 'bottom');
          fbox(pb, F, al - 0.48, al + 0.48, 0.04, 0.86, baseY + 0.30, baseY + 0.44, [0.22, 0.22, 0.215], 'bottom');
          fbox(mb, F, al - 0.40, al + 0.40, 0.10, 0.78, baseY + 0.44, baseY + 0.52, TRUSS_DK, 'bottom');
          // 4 vertical steel chords forming a 0.56 m x 0.50 m open lattice truss tower per leg
          const aL = al - 0.28, aR = al + 0.28, bF = 0.20, bR = 0.68;
          for (const [ca, cb] of [[aL, bF], [aR, bF], [aL, bR], [aR, bR]]) {
            frod(mb, F, [ca, cb, baseY + 0.50], [ca, cb, legTop + 0.06], 0.046, 5, TRUSS_G);
          }
          // 3 lattice bracing bays with horizontal girts & diagonal X-bracing on front, back, left & right faces
          const nBay = 3, bayH = (legTop - (baseY + 0.50)) / nBay;
          for (let bi = 0; bi < nBay; bi++) {
            const ya = baseY + 0.50 + bi * bayH, yb = ya + bayH;
            frod(mb, F, [aL, bF, yb], [aR, bF, yb], 0.026, 4, TRUSS_DK);
            frod(mb, F, [aL, bR, yb], [aR, bR, yb], 0.026, 4, TRUSS_DK);
            frod(mb, F, [aL, bF, yb], [aL, bR, yb], 0.024, 4, TRUSS_DK);
            frod(mb, F, [aR, bF, yb], [aR, bR, yb], 0.024, 4, TRUSS_DK);
            // Front & back X-braces
            frod(mb, F, [aL, bF, ya], [aR, bF, yb], 0.022, 4, TRUSS_G);
            frod(mb, F, [aR, bF, ya], [aL, bF, yb], 0.022, 4, TRUSS_G);
            frod(mb, F, [aL, bR, ya], [aR, bR, yb], 0.022, 4, TRUSS_G);
            frod(mb, F, [aR, bR, ya], [aL, bR, yb], 0.022, 4, TRUSS_G);
            // Side alternating diagonals (critical for 3/4 oblique views like cota P08!)
            frod(mb, F, [aL, bF, bi & 1 ? yb : ya], [aL, bR, bi & 1 ? ya : yb], 0.020, 4, TRUSS_DK);
            frod(mb, F, [aR, bF, bi & 1 ? ya : yb], [aR, bR, bi & 1 ? yb : ya], 0.020, 4, TRUSS_DK);
          }
          // Angled twin steel outrigger knee braces tying leg into horizontal spreader truss (both inner & outer overhang)
          frod(mb, F, [al, 0.44, legTop - 0.95], [al + (al < 0 ? 1.05 : -1.05), 0.44, legTop + 0.02], 0.044, 5, TRUSS_DK);
          frod(mb, F, [al, 0.44, legTop - 0.78], [al + (al < 0 ? -1.10 : 1.10), 0.44, legTop + 0.02], 0.040, 5, TRUSS_DK);
          pushExtraBox(F, al - 0.20, al + 0.20, 0.20, 0.64, gy, y0, 'gantry', { id: `bigscreen_${made}_leg_${al < 0 ? 'L' : 'R'}` });
        }
        // Horizontal Warren box-truss spreader girder spanning full width beneath screen (y = legTop..y0)
        for (const [ty, tb] of [[legTop, 0.20], [legTop, 0.68], [y0 - 0.04, 0.20], [y0 - 0.04, 0.68]]) {
          frod(mb, F, [-W2 + 0.16, tb, ty], [W2 - 0.16, tb, ty], 0.042, 5, TRUSS_DK);
        }
        for (let wi = 0; wi < 8; wi++) {
          const wa = -W2 + 0.20 + wi * ((W2 * 2 - 0.40) / 8);
          const wb = wa + ((W2 * 2 - 0.40) / 8);
          frod(mb, F, [wa, 0.20, legTop], [wa, 0.20, y0 - 0.04], 0.024, 4, TRUSS_G);
          frod(mb, F, [wa, 0.68, legTop], [wa, 0.68, y0 - 0.04], 0.024, 4, TRUSS_G);
          frod(mb, F, [wa, 0.20, wi & 1 ? legTop : y0 - 0.04], [wb, 0.20, wi & 1 ? y0 - 0.04 : legTop], 0.022, 4, TRUSS_G);
          frod(mb, F, [wa, 0.68, wi & 1 ? legTop : y0 - 0.04], [wb, 0.68, wi & 1 ? y0 - 0.04 : legTop], 0.022, 4, TRUSS_G);
        }
        // Caged access ladder climbing inner rear of left truss tower up to rear service catwalk
        frod(mb, F, [-2.96, 0.74, baseY + 0.48], [-2.96, 0.74, y0 + 0.92], 0.020, 4, TRUSS_G);
        frod(mb, F, [-3.34, 0.74, baseY + 0.48], [-3.34, 0.74, y0 + 0.92], 0.020, 4, TRUSS_G);
        for (let yr = baseY + 0.76; yr <= y0 + 0.08; yr += 0.38) {
          frod(mb, F, [-3.34, 0.74, yr], [-2.96, 0.74, yr], 0.013, 4, TRUSS_G);
        }

        // 2. True matte-black modular LED cabinet + deep protruding bezel + overhanging anti-glare sun brow & roof truss header
        fbox(pb, F, -W2, W2, 0.0, 0.54, y0, y1, CAB_BK);
        // Deep stepped matte-black front bezel perimeter framing recessed display cavity
        fbox(mb, F, -W2 - 0.22, W2 + 0.22, -0.46, 0.08, y1 - 0.02, y1 + 0.20, HOOD_BK);
        fbox(mb, F, -W2 - 0.22, W2 + 0.22, -0.22, 0.08, y0 - 0.18, y0 + 0.04, HOOD_BK);
        fbox(mb, F, -W2 - 0.22, -W2 + 0.04, -0.34, 0.08, y0, y1, HOOD_BK, 'top bottom');
        fbox(mb, F, W2 - 0.04, W2 + 0.22, -0.34, 0.08, y0, y1, HOOD_BK, 'top bottom');
        // Recessed inner chamfer bezel trim lip
        fbox(mb, F, -W2 - 0.04, W2 + 0.04, -0.10, 0.02, y1 - 0.16, y1 - 0.02, CAB_REAR);
        fbox(mb, F, -W2 - 0.04, W2 + 0.04, -0.10, 0.02, y0 + 0.04, y0 + 0.16, CAB_REAR);
        fbox(mb, F, -W2 + 0.02, -W2 + 0.16, -0.10, 0.02, y0 + 0.16, y1 - 0.16, CAB_REAR, 'top bottom');
        fbox(mb, F, W2 - 0.16, W2 - 0.02, -0.10, 0.02, y0 + 0.16, y1 - 0.16, CAB_REAR, 'top bottom');
        // Rooftop steel header truss bar + dual red aviation obstruction lights & lightning rods
        frod(mb, F, [-W2 + 0.10, 0.34, y1 + 0.56], [W2 - 0.10, 0.34, y1 + 0.56], 0.036, 5, TRUSS_DK);
        for (const ha of [-4.2, -2.1, 0.0, 2.1, 4.2]) {
          frod(mb, F, [ha, 0.34, y1 + 0.16], [ha, 0.34, y1 + 0.56], 0.030, 4, TRUSS_G);
        }
        for (const ba of [-W2 + 0.18, W2 - 0.18]) {
          fcyl(mb, F, ba, 0.34, y1 + 0.56, y1 + 0.86, 0.022, 0.014, 5, TRUSS_DK, true);
          if (eb) fbox(eb, F, ba - 0.06, ba + 0.06, 0.28, 0.40, y1 + 0.84, y1 + 0.96, scn.night ? [0.95, 0.09, 0.05] : [0.42, 0.05, 0.03]);
        }

        // 3. Rear modular LED cabinet grid + heavy rear steel space-frame + catwalk + twin IP66 processor cabinets
        for (const ra of [-3.2, -1.6, 0, 1.6, 3.2]) {
          fbox(mb, F, ra - 0.045, ra + 0.045, 0.52, 0.62, y0 + 0.06, y1 - 0.06, CAB_REAR);
        }
        for (const ry of [y0 + 1.30, y0 + 2.60, y0 + 3.90]) {
          fbox(mb, F, -W2 + 0.10, W2 - 0.10, 0.52, 0.60, ry - 0.04, ry + 0.04, CAB_REAR);
        }
        // Twin rear weatherproof LED controller / power distribution cabinets bolted to lower rear face
        for (const pa of [-1.8, 1.8]) {
          fbox(mb, F, pa - 0.52, pa + 0.52, 0.54, 0.96, y0 + 0.14, y0 + 1.48, CAB_REAR);
          fbox(mb, F, pa - 0.48, pa + 0.48, 0.96, 1.00, y0 + 0.24, y0 + 1.38, TRUSS_DK);
        }
        // Bold space-frame rear truss chords + verticals + diagonal X-bracing (b = 0.54..1.34)
        for (const ty of [y0 + 0.25, (y0 + y1) * 0.5, y1 - 0.25]) {
          frod(mb, F, [-W2 + 0.20, 1.30, ty], [W2 - 0.20, 1.30, ty], 0.048, 5, TRUSS_G);
        }
        const tCols = [-4.2, -1.4, 1.4, 4.2];
        for (let ci = 0; ci < tCols.length; ci++) {
          const ca = tCols[ci];
          frod(mb, F, [ca, 1.30, y0 + 0.08], [ca, 1.30, y1 - 0.10], 0.050, 5, TRUSS_G);
          for (const ty of [y0 + 0.25, (y0 + y1) * 0.5, y1 - 0.25]) {
            frod(mb, F, [ca, 0.54, ty], [ca, 1.30, ty], 0.038, 4, TRUSS_DK);
          }
          if (ci < tCols.length - 1) {
            const cb = tCols[ci + 1];
            frod(mb, F, [ca, 1.30, y0 + 0.25], [cb, 1.30, (y0 + y1) * 0.5], 0.032, 4, TRUSS_DK);
            frod(mb, F, [cb, 1.30, y0 + 0.25], [ca, 1.30, (y0 + y1) * 0.5], 0.032, 4, TRUSS_DK);
            frod(mb, F, [ca, 1.30, (y0 + y1) * 0.5], [cb, 1.30, y1 - 0.25], 0.032, 4, TRUSS_DK);
            frod(mb, F, [cb, 1.30, (y0 + y1) * 0.5], [ca, 1.30, y1 - 0.25], 0.032, 4, TRUSS_DK);
          }
        }
        // Rear maintenance catwalk grating + safety handrail
        fbox(mb, F, -W2 + 0.16, W2 - 0.16, 0.54, 1.38, y0 - 0.06, y0 + 0.05, TRUSS_DK);
        frod(mb, F, [-W2 + 0.18, 1.36, y0 + 1.04], [W2 - 0.18, 1.36, y0 + 1.04], 0.026, 4, [0.68, 0.48, 0.03]);
        frod(mb, F, [-W2 + 0.18, 1.36, y0 + 0.54], [W2 - 0.18, 1.36, y0 + 0.54], 0.020, 4, TRUSS_G);
        pushExtraBox(F, -W2, W2, -0.05, 0.52, y0, y1 + 0.12, 'gantry', { id: `bigscreen_${made}_panel` });

      } else {
        for (const al of [-3.2, 3.2]) {
          fbox(pb, F, al - 0.16, al + 0.16, 0.25, 0.6, gy, y0, STEEL, 'top bottom');
          pushExtraBox(F, al - 0.20, al + 0.20, 0.20, 0.64, gy, y0, 'gantry', { id: `bigscreen_${made}_leg_${al < 0 ? 'L' : 'R'}` });
        }
        fbox(pb, F, -W2, W2, 0, 0.5, y0, y1, [0.015, 0.017, 0.021]);
        pushExtraBox(F, -W2, W2, -0.05, 0.52, y0, y1 + 0.12, 'gantry', { id: `bigscreen_${made}_panel` });
        fbox(pb, F, -W2 - 0.12, W2 + 0.12, -0.05, 0.0, y0 - 0.12, y0, STEEL, 'b+');
        fbox(pb, F, -W2 - 0.12, W2 + 0.12, -0.05, 0.0, y1, y1 + 0.12, STEEL, 'b+');
      }
      // The truss and cabinet stay in their existing batches. All emitting
      // faces share one draw, with lettering upright on both track sides.
      const X = (W2 - 0.16) * sg, ya = y0 + 0.18, yb = y1 - 0.18;
      fq(screens.get('venue-screen', 0, 0), F,
        [[-X, -0.026, ya], [X, -0.026, ya], [X, -0.026, yb], [-X, -0.026, yb]], [0, -1, 0]);
      used.push(s); made++;
    }
    if (made && atlas.canvas) {
      const map = videoBoard(path, atlas, quality);
      const mat = new THREE.MeshBasicMaterial({ map, toneMapped: false });
      screens.build(group, { 'venue-screen': mat }, { 'venue-screen': { receive: false } });
      disposables.push(mat, map);
    }
  }

  // ------------------------------------------------------------------ trackside recovery cranes & marshal/medical shade tents
  // Placed strictly behind the barrier line on verified flat open service ground (zero track/run-off collider impact,
  // zero new shaders/materials, skipped on low/phone tier via hiProp).
  if (hiProp) {
    const craneUsed = [];
    const tentUsed = [];
    sLayout.recoveryCranes = [];
    sLayout.shadeTents = [];
    const safeServiceSpot = (s, sg, minFree, minGap, listA, listB) => {
      const side = sg > 0 ? 0 : 1, i = Math.round(s / path.ds) % path.n;
      if (path.bridgeMask[i] || scn.inTunnel(s, 14)) return null;
      if (path.pit.zoneLen > 0 && path.pit.inZone(s) && path.pit.sign === sg) return null;
      for (let q = -4; q <= 4; q++) {
        const iq = (i + q + path.n) % path.n;
        if (plan.occ[side][iq] || hoardOcc[side][iq]) return null;
        if (path.freeRaw[side][iq] < path.lay.wall[side][iq] + minFree) return null;
      }
      const tooClose = (arr, gap) => arr.some(u => {
        const d = Math.abs(u - s);
        return Math.min(d, L - d) < gap;
      });
      if (tooClose(listA, minGap) || (listB && tooClose(listB, 55))) return null;
      const w = wallAt(s, sg) + 3.2;
      const F = trackFrame(s, sg * w, sg);
      // Keep recovery bays & shade tents clear of any previously placed distance board, marshal post, tower, screen or hoarding
      const padCx = F.ox + 2.4 * F.bx, padCz = F.oz + 2.4 * F.bz;
      for (let ei = 0; ei < extraSolids.length; ei++) {
        const es = extraSolids[ei];
        if (!es || !es.pos) continue;
        const eRad = es.half ? Math.hypot(es.half[0], es.half[2]) : (es.r || 0.5);
        const dx = es.pos[0] - padCx, dz = es.pos[2] - padCz;
        if (dx * dx + dz * dz < (8.0 + eRad) * (8.0 + eRad)) return null;
      }
      const samples = [
        groundY(F.ox + 2.2 * F.bx, F.oz + 2.2 * F.bz) - a.y,
        groundY(F.ox + 0.8 * F.bx, F.oz + 0.8 * F.bz) - a.y,
        groundY(F.ox + 3.6 * F.bx, F.oz + 3.6 * F.bz) - a.y,
        groundY(F.ox + 2.2 * F.bx + 2.6 * F.tx, F.oz + 2.2 * F.bz + 2.6 * F.tz) - a.y,
        groundY(F.ox + 2.2 * F.bx - 2.6 * F.tx, F.oz + 2.2 * F.bz - 2.6 * F.tz) - a.y,
      ];
      const gMin = Math.min(...samples), gMax = Math.max(...samples);
      if (Math.abs(samples[0]) > 1.7 || (gMax - gMin) > 0.44) return null;
      return { F, g0: samples[0] - 0.02, w };
    };

    // Oriented rectangular steel box-beam from p0=[a0,b0,y0] to p1=[a1,b1,y1] with lateral half-width hb and depth hh
    const fbeam = (buf, F, p0, p1, hb, hh, col) => {
      const da = p1[0] - p0[0], db = p1[1] - p0[1], dy = p1[2] - p0[2];
      const len = Math.hypot(da, db, dy);
      if (len < 1e-4) return;
      const ta = da / len, tb = db / len, ty = dy / len;
      // Lateral axis u roughly along +b, perpendicular height axis v = t x u pointing roughly +y
      let ua = -tb, ub = ta, uy = 0;
      const ul = Math.hypot(ua, ub);
      if (ul < 0.05) { ua = 0; ub = 1; uy = 0; } else { ua /= ul; ub /= ul; }
      const va = tb * uy - ty * ub, vb = ty * ua - ta * uy, vy = ta * ub - tb * ua;
      const sgnV = vy >= 0 ? 1 : -1;
      const wa = va * sgnV, wb = vb * sgnV, wy = vy * sgnV;
      const pt = (p, su, sw) => [
        p[0] + ua * su * hb + wa * sw * hh,
        p[1] + ub * su * hb + wb * sw * hh,
        p[2] + uy * su * hb + wy * sw * hh,
      ];
      const sC = (k) => [col[0] * k, col[1] * k, col[2] * k];
      const a00 = pt(p0, -1, -1), a10 = pt(p0, 1, -1), a11 = pt(p0, 1, 1), a01 = pt(p0, -1, 1);
      const b00 = pt(p1, -1, -1), b10 = pt(p1, 1, -1), b11 = pt(p1, 1, 1), b01 = pt(p1, -1, 1);
      fq(buf, F, [a01, b01, b11, a11], [wa, wb, wy], null, sC(1.04));       // top
      fq(buf, F, [a10, b10, b00, a00], [-wa, -wb, -wy], null, sC(0.58));    // bottom
      fq(buf, F, [a00, b00, b01, a01], [-ua, -ub, -uy], null, sC(0.92));    // -b side
      fq(buf, F, [a11, b11, b10, a10], [ua, ub, uy], null, sC(0.88));       // +b side
      fq(buf, F, [a00, a01, a11, a10], [-ta, -tb, -ty], null, sC(0.80));    // rear cap
      fq(buf, F, [b10, b11, b01, b00], [ta, tb, ty], null, sC(0.84));       // front cap
    };

    // Normal-checked triangle emitter (matches buf.quad orientation automatically regardless of sg = +1 or -1)
    const ftri = (dst, ia, ib, ic) => {
      const p = dst.pos, n = dst.nor;
      const ax = p[ia * 3], ay = p[ia * 3 + 1], az = p[ia * 3 + 2];
      const ux = p[ib * 3] - ax, uy = p[ib * 3 + 1] - ay, uz = p[ib * 3 + 2] - az;
      const vx = p[ic * 3] - ax, vy = p[ic * 3 + 1] - ay, vz = p[ic * 3 + 2] - az;
      const s = (uy * vz - uz * vy) * n[ia * 3] + (uz * vx - ux * vz) * n[ia * 3 + 1] + (ux * vy - uy * vx) * n[ia * 3 + 2];
      if (s >= 0) dst.tri(ia, ib, ic); else dst.tri(ia, ic, ib);
    };

    // Convex/monotone 2D (a, y) polygon extruded across b in [b0, b1] for sloped hoods, counterweights & cab cowls
    const fprismB = (buf, F, poly, b0, b1, col) => {
      const n = poly.length;
      if (n < 3) return;
      const sC = (k) => [col[0] * k, col[1] * k, col[2] * k];
      // Perimeter walls
      for (let i = 0; i < n; i++) {
        const pA = poly[i], pB = poly[(i + 1) % n];
        const da = pB[0] - pA[0], dy = pB[1] - pA[1];
        const l = Math.hypot(da, dy) || 1;
        const na = -dy / l, ny = da / l;
        const sh = 0.72 + 0.28 * Math.max(0, ny * 0.7 + 0.3);
        fq(buf, F, [[pA[0], b0, pA[1]], [pB[0], b0, pB[1]], [pB[0], b1, pB[1]], [pA[0], b1, pA[1]]], [na, 0, ny], null, sC(sh));
      }
      // End caps at b0 and b1 (fan from centroid, auto-wound to outward normal)
      let ca = 0, cy = 0;
      for (const p of poly) { ca += p[0]; cy += p[1]; }
      ca /= n; cy /= n;
      for (const [bFace, sgn, sh] of [[b0, -1, 0.94], [b1, 1, 0.88]]) {
        const cCol = sC(sh), nF = F.n(0, sgn, 0);
        const cp = F.p(ca, bFace, cy);
        const cId = buf.v(cp[0], cp[1], cp[2], nF[0], nF[1], nF[2], 0, 0, cCol[0], cCol[1], cCol[2]);
        const ids = poly.map(p => {
          const wp = F.p(p[0], bFace, p[1]);
          return buf.v(wp[0], wp[1], wp[2], nF[0], nF[1], nF[2], 0, 0, cCol[0], cCol[1], cCol[2]);
        });
        for (let i = 0; i < n; i++) ftri(buf, cId, ids[i], ids[(i + 1) % n]);
      }
    };

    // Heavy off-road lugged telehandler wheel (1.20 m tall at r=0.60, beveled shoulders, 16 chevron tread lugs,
    // dished steel wheel rim, planetary reduction hub cap + 8 wheel lug nuts)
    const fwheelLugged = (buf, mb, F, ca, cb, cy, r, wb, rimCol) => {
      const S = 16;
      const b0 = cb - wb * 0.5, b1 = cb + wb * 0.5;
      const bSh0 = b0 + wb * 0.14, bSh1 = b1 - wb * 0.14;
      const rSh = r * 0.94, rRim = r * 0.56, rDish = r * 0.49, rHub = r * 0.24;
      // Calibrated linear-RGB industrial rubber so tyres read as rich dark charcoal rubber, not light grey plastic
      const tireC = [0.044, 0.045, 0.048], sideC = [0.056, 0.058, 0.062], lugC = [0.028, 0.029, 0.032];
      for (let k = 0; k < S; k++) {
        const t0 = (k / S) * Math.PI * 2, t1 = ((k + 1) / S) * Math.PI * 2;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const sh = 0.78 + 0.22 * (0.5 + 0.5 * s0);
        const tc = [tireC[0] * sh, tireC[1] * sh, tireC[2] * sh];
        const sc = [sideC[0] * sh, sideC[1] * sh, sideC[2] * sh];
        // Center tread crown barrel + inner/outer beveled shoulders
        const emitRing = (rA, bA, rB, bB, nOut, col) => {
          const q0 = F.p(ca + c0 * rA, bA, cy + s0 * rA), q1 = F.p(ca + c1 * rA, bA, cy + s1 * rA);
          const q2 = F.p(ca + c1 * rB, bB, cy + s1 * rB), q3 = F.p(ca + c0 * rB, bB, cy + s0 * rB);
          const nA = F.n(c0 * nOut[0], nOut[1], s0 * nOut[0]), nB = F.n(c1 * nOut[0], nOut[1], s1 * nOut[0]);
          const v0 = buf.v(q0[0], q0[1], q0[2], nA[0], nA[1], nA[2], 0, 0, col[0], col[1], col[2]);
          const v1 = buf.v(q1[0], q1[1], q1[2], nB[0], nB[1], nB[2], 0, 0, col[0], col[1], col[2]);
          const v2 = buf.v(q2[0], q2[1], q2[2], nB[0], nB[1], nB[2], 0, 0, col[0], col[1], col[2]);
          const v3 = buf.v(q3[0], q3[1], q3[2], nA[0], nA[1], nA[2], 0, 0, col[0], col[1], col[2]);
          buf.quad(v0, v1, v2, v3);
        };
        emitRing(r, bSh0, r, bSh1, [1, 0], tc);
        emitRing(rSh, b0, r, bSh0, [0.72, -0.69], sc);
        emitRing(r, bSh1, rSh, b1, [0.72, 0.69], sc);
        // Chunky alternating chevron off-road tread lug protruding +0.034 m off tread barrel
        const tm = (t0 + t1) * 0.5, cm = Math.cos(tm), sm = Math.sin(tm);
        const lugSide = (k % 2 === 0) ? -1 : 1;
        const lb0 = lugSide < 0 ? bSh0 - 0.01 : cb - 0.03;
        const lb1 = lugSide < 0 ? cb + 0.03 : bSh1 + 0.01;
        const rL = r + 0.034, tL0 = tm - 0.095, tL1 = tm + 0.095;
        const cl0 = Math.cos(tL0), sl0 = Math.sin(tL0), cl1 = Math.cos(tL1), sl1 = Math.sin(tL1);
        const lc = [lugC[0] * sh, lugC[1] * sh, lugC[2] * sh];
        fq(buf, F, [
          [ca + cl0 * rL, lb0, cy + sl0 * rL], [ca + cl1 * rL, lb0, cy + sl1 * rL],
          [ca + cl1 * rL, lb1, cy + sl1 * rL], [ca + cl0 * rL, lb1, cy + sl0 * rL],
        ], [cm, 0, sm], null, lc);
        fq(buf, F, [
          [ca + cl0 * r, lb0, cy + sl0 * r], [ca + cl0 * rL, lb0, cy + sl0 * rL],
          [ca + cl0 * rL, lb1, cy + sl0 * rL], [ca + cl0 * r, lb1, cy + sl0 * r],
        ], [-sm, 0, cm], null, [lc[0] * 0.72, lc[1] * 0.72, lc[2] * 0.72]);
        fq(buf, F, [
          [ca + cl1 * rL, lb0, cy + sl1 * rL], [ca + cl1 * r, lb0, cy + sl1 * r],
          [ca + cl1 * r, lb1, cy + sl1 * r], [ca + cl1 * rL, lb1, cy + sl1 * rL],
        ], [sm, 0, -cm], null, [lc[0] * 0.72, lc[1] * 0.72, lc[2] * 0.72]);

        // Sidewalls + rolled steel rim lip + recessed wheel dish + planetary reduction hub on both wheel faces
        for (const [bFace, sgnB] of [[b0, -1], [b1, 1]]) {
          const nF = F.n(0, sgnB, 0);
          const qFace = (dst, rOut, bOut, rIn, bIn, cOut, cIn) => {
            const o0 = F.p(ca + c0 * rOut, bOut, cy + s0 * rOut), o1 = F.p(ca + c1 * rOut, bOut, cy + s1 * rOut);
            const i0 = F.p(ca + c0 * rIn,  bIn,  cy + s0 * rIn),  i1 = F.p(ca + c1 * rIn,  bIn,  cy + s1 * rIn);
            const v0 = dst.v(o0[0], o0[1], o0[2], nF[0], nF[1], nF[2], 0, 0, cOut[0], cOut[1], cOut[2]);
            const v1 = dst.v(o1[0], o1[1], o1[2], nF[0], nF[1], nF[2], 0, 0, cOut[0], cOut[1], cOut[2]);
            const v2 = dst.v(i1[0], i1[1], i1[2], nF[0], nF[1], nF[2], 0, 0, cIn[0], cIn[1], cIn[2]);
            const v3 = dst.v(i0[0], i0[1], i0[2], nF[0], nF[1], nF[2], 0, 0, cIn[0], cIn[1], cIn[2]);
            dst.quad(v0, v1, v2, v3);
          };
          qFace(buf, rSh, bFace, rRim, bFace, sideC, [sideC[0] * 0.80, sideC[1] * 0.80, sideC[2] * 0.80]);
          // Outer steel rim flange stepping deep inward into dished wheel center
          qFace(mb, rRim, bFace + sgnB * 0.008, rDish, bFace - sgnB * 0.075, rimCol, [rimCol[0] * 0.72, rimCol[1] * 0.72, rimCol[2] * 0.72]);
          qFace(mb, rDish, bFace - sgnB * 0.075, rHub, bFace - sgnB * 0.045, [rimCol[0] * 0.84, rimCol[1] * 0.84, rimCol[2] * 0.84], ANOD);
          // Stepped planetary reduction hub boss protruding cleanly from recessed wheel dish (flush with outer rim)
          qFace(mb, rHub, bFace - sgnB * 0.045, rHub * 0.84, bFace - sgnB * 0.004, [0.075, 0.080, 0.090], [0.105, 0.112, 0.125]);
          const hc = F.p(ca, bFace, cy);
          const p0 = F.p(ca + c0 * rHub * 0.84, bFace - sgnB * 0.004, cy + s0 * rHub * 0.84);
          const p1 = F.p(ca + c1 * rHub * 0.84, bFace - sgnB * 0.004, cy + s1 * rHub * 0.84);
          const vh0 = mb.v(p0[0], p0[1], p0[2], nF[0], nF[1], nF[2], 0, 0, 0.08, 0.085, 0.095);
          const vh1 = mb.v(p1[0], p1[1], p1[2], nF[0], nF[1], nF[2], 0, 0, 0.08, 0.085, 0.095);
          const vhc = mb.v(hc[0], hc[1], hc[2], nF[0], nF[1], nF[2], 0, 0, 0.13, 0.14, 0.16);
          ftri(mb, vh0, vh1, vhc);
        }
      }
      // 8 individual 3D steel lug nuts seated flush on the recessed wheel dish (both outer & inner faces)
      const rNut = r * 0.36;
      for (let ln = 0; ln < 8; ln++) {
        const ang = (ln / 8) * Math.PI * 2;
        const na = ca + Math.cos(ang) * rNut, ny = cy + Math.sin(ang) * rNut;
        fbox(mb, F, na - 0.024, na + 0.024, b0 + 0.018, b0 + 0.068, ny - 0.024, ny + 0.024, [0.76, 0.78, 0.82]);
        fbox(mb, F, na - 0.024, na + 0.024, b1 - 0.068, b1 - 0.018, ny - 0.024, ny + 0.024, [0.76, 0.78, 0.82]);
      }
    };

    // Reflective trackside safety cone / bollard with octagonal rubber base + twin bright reflective bands
    const fbollard = (buf, eb, F, ca, cb, y0, tag) => {
      fcyl(buf, F, ca, cb, y0 - 0.04, y0 + 0.055, 0.21, 0.19, 8, [0.05, 0.05, 0.055], true);
      fcyl(buf, F, ca, cb, y0 + 0.055, y0 + 0.24, 0.132, 0.104, 10, ORANGE_FIA, false);
      fcyl(eb,  F, ca, cb, y0 + 0.24,  y0 + 0.36, 0.104, 0.088, 10, [0.95, 0.96, 0.98], false);
      fcyl(buf, F, ca, cb, y0 + 0.36,  y0 + 0.48, 0.088, 0.072, 10, ORANGE_FIA, false);
      fcyl(eb,  F, ca, cb, y0 + 0.48,  y0 + 0.58, 0.072, 0.058, 10, [0.95, 0.96, 0.98], false);
      fcyl(buf, F, ca, cb, y0 + 0.58,  y0 + 0.76, 0.058, 0.036, 10, ORANGE_FIA, true);
      pushExtraCyl(F, ca, cb, y0 - 0.25, y0 + 0.80, 0.24, 'sign', { breakable: { threshold: 250, mass: 6 }, id: tag });
    };

    // 1. FIA Trackside Recovery Telehandler Crane (full 6.0 m chassis scale, 1.20 m lugged tyres, 4 stabiliser legs,
    //    6-pillar smoked-glass ROPS/FOPS cab with interior/mirrors/beacons/work-lights, low open left nose, sloped
    //    louvered right engine bay + outboard chrome exhaust stack, chamfered counterweight + hi-vis safety chevrons
    //    + marshal livery, 3-stage telescopic boom + twin chrome lift rams + head sheave + hook + spreader + navy slings)
    const CRANE_YEL = [0.85, 0.58, 0.05], CRANE_DK = [0.66, 0.43, 0.04], CHROME = [0.84, 0.87, 0.90];
    const CAST_IRON = [0.085, 0.092, 0.102], CHASSIS_DK = [0.055, 0.060, 0.068], RIM_YEL = [0.80, 0.56, 0.06];
    const CHEV_RED = [0.78, 0.08, 0.06], CHEV_WHT = [0.88, 0.88, 0.85], SLING_NAVY = [0.04, 0.12, 0.34];
    const craneMax = path.walls ? 2 : 4;
    let cranes = 0;
    for (let s = 260; s < L - 180 && cranes < craneMax; s += 80) {
      const i = Math.round(s / path.ds) % path.n;
      const prefSg = Math.abs(path.kk[i]) > 0.008 ? (path.kk[i] > 0 ? -1 : 1) : (cranes % 2 ? 1 : -1);
      for (const sg of [prefSg, -prefSg]) {
        if (cranes >= craneMax) break;
        const spot = safeServiceSpot(s, sg, 12.2, 420, craneUsed, null);
        if (!spot) continue;
        const { F, g0 } = spot;
        const buf = P('prop', F.ox, F.oz), mb = P('pk_metal', F.ox, F.oz), gb = P('pk_glass', F.ox, F.oz), eb = P('emis', F.ox, F.oz);
        const bC = 2.45; // crane centerline cleanly 5.65 m behind barrier (stabiliser edge stays >= 4.1 m behind wall)
        const wheelR = 0.60, wheelW = 0.46; // 1.20 m tall x 0.46 m wide heavy off-road telehandler tyres

        // (a) 4 lugged 1.20 m off-road wheels + heavy steering axles + central differential housings + tie rods
        for (const wa of [-1.78, 1.72]) {
          fwheelLugged(buf, mb, F, wa, bC - 1.00, g0 + wheelR, wheelR, wheelW, RIM_YEL);
          fwheelLugged(buf, mb, F, wa, bC + 1.00, g0 + wheelR, wheelR, wheelW, RIM_YEL);
          // Heavy axle housing + central planetary differential pumpkin + tie rod
          frod(mb, F, [wa, bC - 0.86, g0 + wheelR], [wa, bC + 0.86, g0 + wheelR], 0.105, 8, CHASSIS_DK);
          fcyl(mb, F, wa, bC, g0 + wheelR - 0.18, g0 + wheelR + 0.18, 0.21, 0.19, 8, CAST_IRON, true);
          frod(mb, F, [wa + 0.20, bC - 0.78, g0 + wheelR - 0.08], [wa + 0.20, bC + 0.78, g0 + wheelR - 0.08], 0.030, 5, GALV_DK);
          // Sculpted 3-segment curved wrap-around mudguards/fenders + hanging rubber mudflaps over every wheel
          for (const wb of [bC - 1.00, bC + 1.00]) {
            const fb0 = wb - 0.26, fb1 = wb + 0.26;
            fbeam(buf, F, [wa - 0.74, wb, g0 + 0.96], [wa - 0.42, wb, g0 + 1.29], 0.26, 0.032, CHASSIS_DK);
            fbeam(buf, F, [wa - 0.42, wb, g0 + 1.29], [wa + 0.42, wb, g0 + 1.29], 0.26, 0.032, CHASSIS_DK);
            fbeam(buf, F, [wa + 0.42, wb, g0 + 1.29], [wa + 0.74, wb, g0 + 0.96], 0.26, 0.032, CHASSIS_DK);
            fbox(buf, F, wa - 0.36, wa + 0.36, wb < bC ? fb0 - 0.015 : fb1 - 0.015, wb < bC ? fb0 + 0.015 : fb1 + 0.015, g0 + 1.26, g0 + 1.32, CRANE_YEL);
            fbox(buf, F, wa - 0.76, wa - 0.71, fb0 + 0.02, fb1 - 0.02, g0 + 0.48, g0 + 0.96, [0.04, 0.04, 0.045]);
          }
        }

        // (b) Heavy twin-rail steel ladder chassis + belly skid plate + under-cab 2-step boarding ladder & grab rail
        for (const rb of [bC - 0.56, bC + 0.56]) {
          fbox(mb, F, -2.85, 2.55, rb - 0.12, rb + 0.12, g0 + 0.62, g0 + 1.06, CHASSIS_DK);
        }
        fbox(mb, F, -2.65, 2.35, bC - 0.58, bC + 0.58, g0 + 0.56, g0 + 0.74, CAST_IRON);
        for (const sy of [g0 + 0.48, g0 + 0.84]) {
          fbox(mb, F, -0.30, 0.34, bC - 1.24, bC - 0.94, sy, sy + 0.045, GALV_DK);
        }
        frod(mb, F, [-0.28, bC - 1.20, g0 + 0.48], [-0.28, bC - 1.06, g0 + 1.12], 0.022, 5, CHASSIS_DK);
        frod(mb, F, [ 0.32, bC - 1.20, g0 + 0.48], [ 0.32, bC - 1.06, g0 + 1.12], 0.022, 5, CHASSIS_DK);
        frod(mb, F, [ 0.36, bC - 1.14, g0 + 1.18], [ 0.36, bC - 1.14, g0 + 2.02], 0.020, 5, CRANE_YEL);

        // (c) 4 Deployed Hydraulic Outrigger / Stabiliser Legs (angled yellow housings + vertical jacks + chrome rams + ground pads)
        for (const [oa, dirA] of [[2.38, 1], [-2.52, -1]]) {
          for (const sideB of [-1, 1]) {
            const bIn = bC + sideB * 0.62, bOut = bC + sideB * 1.38;
            fbeam(buf, F, [oa, bIn, g0 + 1.04], [oa + dirA * 0.24, bOut, g0 + 0.84], 0.10, 0.11, CRANE_YEL);
            fcyl(mb, F, oa + dirA * 0.24, bOut, g0 + 0.42, g0 + 1.12, 0.088, 0.088, 8, CHASSIS_DK, true);
            fcyl(mb, F, oa + dirA * 0.24, bOut, g0 + 0.12, g0 + 0.44, 0.054, 0.054, 8, CHROME, false);
            fbox(mb, F, oa + dirA * 0.24 - 0.24, oa + dirA * 0.24 + 0.24, bOut - 0.24, bOut + 0.24, g0 - 0.02, g0 + 0.11, CAST_IRON);
            fbox(buf, F, oa + dirA * 0.24 - 0.21, oa + dirA * 0.24 + 0.21, bOut - 0.21, bOut + 0.21, g0 + 0.11, g0 + 0.15, CRANE_DK);
          }
        }

        // (d) Sculpted Chamfered Cast-Iron Rear Counterweight + Tow Pintle + Front Bumper + Red/White Hi-Vis Chevrons
        // Two-tier tapered counterweight (core + chamfered rear overhang)
        fprismB(buf, F, [
          [-2.96, g0 + 0.84], [-2.88, g0 + 1.66], [-2.54, g0 + 1.84],
          [-2.08, g0 + 1.84], [-2.08, g0 + 0.72], [-2.82, g0 + 0.68],
        ], bC - 1.14, bC + 1.14, CAST_IRON);
        fprismB(buf, F, [
          [-3.12, g0 + 0.90], [-3.06, g0 + 1.54], [-2.86, g0 + 1.68],
          [-2.86, g0 + 0.76],
        ], bC - 0.96, bC + 0.96, [0.068, 0.072, 0.082]);
        // Rear forged steel tow clevis + twin rubber dock bumper pads + yellow/black corner warning blocks
        fbox(mb, F, -3.28, -3.10, bC - 0.14, bC + 0.14, g0 + 0.76, g0 + 0.94, CHASSIS_DK);
        frod(mb, F, [-3.24, bC - 0.16, g0 + 0.85], [-3.24, bC + 0.16, g0 + 0.85], 0.032, 6, CHEV_RED);
        for (const sideB of [-1, 1]) {
          const cb = bC + sideB * 1.06;
          fbox(buf, F, -3.02, -2.90, cb - 0.08, cb + 0.08, g0 + 0.86, g0 + 1.48, [0.04, 0.04, 0.045]);
          fbox(buf, F, -2.92, -2.32, cb + sideB * 0.07, cb + sideB * 0.11, g0 + 1.44, g0 + 1.66, CRANE_YEL);
        }
        // Rear & front alternating red/white hi-vis safety chevron bumper bands (7 crisp blocks each)
        for (let ci = 0; ci < 7; ci++) {
          const cb0 = (bC - 0.91) + ci * 0.26, cb1 = cb0 + 0.255;
          const cCol = (ci % 2 === 0) ? CHEV_RED : CHEV_WHT;
          fbox(buf, F, -3.16, -3.11, cb0, cb1, g0 + 0.92, g0 + 1.14, cCol);
          fbox(buf, F,  2.62,  2.70, (bC - 0.98) + ci * 0.28, (bC - 0.98) + ci * 0.28 + 0.275, g0 + 0.76, g0 + 0.98, cCol);
        }
        // Heavy front steel bumper crossbeam + central front tow clevis + dual front headlights & rear LED clusters
        fbox(mb, F, 2.32, 2.64, bC - 1.04, bC + 1.04, g0 + 0.72, g0 + 1.04, CHASSIS_DK);
        fbox(mb, F, 2.64, 2.78, bC - 0.12, bC + 0.12, g0 + 0.76, g0 + 0.92, CAST_IRON);
        for (const sb of [bC - 0.84, bC + 0.84]) {
          fbox(mb, F, 2.38, 2.62, sb - 0.16, sb + 0.16, g0 + 1.04, g0 + 1.24, CAST_IRON);
          fbox(eb, F, 2.61, 2.65, sb - 0.13, sb + 0.04, g0 + 1.07, g0 + 1.21, [1.0, 0.96, 0.88]);
          fbox(eb, F, 2.61, 2.65, sb + 0.05, sb + 0.13, g0 + 1.07, g0 + 1.21, [1.0, 0.56, 0.04]);
          fbox(mb, F, -3.15, -3.07, sb - 0.18, sb + 0.18, g0 + 1.20, g0 + 1.38, CHASSIS_DK);
          fbox(eb, F, -3.17, -3.14, sb - 0.15, sb + 0.02, g0 + 1.23, g0 + 1.35, [0.96, 0.10, 0.08]);
          fbox(eb, F, -3.17, -3.14, sb + 0.04, sb + 0.15, g0 + 1.23, g0 + 1.35, [1.0, 0.58, 0.04]);
        }

        // (e) True Offset Telehandler Hull: Low open left chassis deck ahead of cab + Sculpted Right-Side Engine Bay
        // Lower main chassis apron between wheels (drops cleanly ahead of cab on left so front wheel/axle are exposed)
        fbox(buf, F, -2.12, 1.46, bC - 1.08, bC + 1.08, g0 + 1.04, g0 + 1.48, CRANE_YEL);
        fbox(buf, F,  1.42, 2.40, bC - 0.68, bC + 0.68, g0 + 1.02, g0 + 1.24, CHASSIS_DK); // low front center nose deck
        fbox(buf, F, -2.10, 1.44, bC - 1.11, bC + 1.11, g0 + 0.98, g0 + 1.12, CHASSIS_DK); // dark steel rocker sill
        // FIA Marshal / Recovery horizontal black-and-white livery stripe + red rescue cross along both flanks
        for (const sideB of [-1, 1]) {
          const bf0 = sideB < 0 ? bC - 1.105 : bC + 1.075, bf1 = sideB < 0 ? bC - 1.075 : bC + 1.105;
          fbox(buf, F, -2.06, 1.40, bf0, bf1, g0 + 1.20, g0 + 1.34, [0.05, 0.055, 0.065]);
          fbox(buf, F, -2.06, 1.40, bf0, bf1, g0 + 1.34, g0 + 1.39, CHEV_WHT);
          fbox(buf, F, -1.94, -1.34, bf0 - sideB * 0.006, bf1 + sideB * 0.006, g0 + 1.14, g0 + 1.44, CHEV_WHT);
          fbox(buf, F, -1.74, -1.54, bf0 - sideB * 0.012, bf1 + sideB * 0.012, g0 + 1.18, g0 + 1.40, CHEV_RED);
          fbox(buf, F, -1.86, -1.42, bf0 - sideB * 0.012, bf1 + sideB * 0.012, g0 + 1.25, g0 + 1.33, CHEV_RED);
        }
        // Sculpted chamfered right-side engine hood (sloping cleanly forward to nose grille + dark service hatch seams)
        fprismB(buf, F, [
          [-2.08, g0 + 1.46], [-2.02, g0 + 2.08], [0.82, g0 + 2.04],
          [1.86, g0 + 1.68], [2.36, g0 + 1.34], [2.36, g0 + 1.06], [-2.08, g0 + 1.06],
        ], bC + 0.22, bC + 1.10, CRANE_DK);
        // Chamfered top crown ridge + dark recessed front radiator intake mesh on sloped engine nose
        fprismB(buf, F, [
          [-1.96, g0 + 2.06], [-1.88, g0 + 2.18], [0.70, g0 + 2.14], [1.68, g0 + 1.78], [1.74, g0 + 1.68],
        ], bC + 0.34, bC + 0.98, CRANE_YEL);
        fbox(mb, F, 2.34, 2.40, bC + 0.30, bC + 1.02, g0 + 1.08, g0 + 1.34, [0.04, 0.045, 0.05]);
        // Recessed black radiator grille box + 6 crisp metal louver slats on engine flank + black door latches
        fbox(mb, F, -1.54, 0.78, bC + 1.09, bC + 1.14, g0 + 1.54, g0 + 1.98, [0.035, 0.038, 0.044]);
        for (let lv = 0; lv < 6; lv++) {
          const ly = g0 + 1.57 + lv * 0.066;
          fbox(mb, F, -1.48, 0.72, bC + 1.13, bC + 1.17, ly, ly + 0.022, [0.18, 0.19, 0.21]);
        }
        fbox(mb, F, -1.35, 0.55, bC + 0.42, bC + 0.92, g0 + 2.15, g0 + 2.20, [0.05, 0.055, 0.06]);
        // Round engine air-filter pre-cleaner snorkel mushroom rising atop right hood
        fcyl(mb, F, 0.88, bC + 0.76, g0 + 2.04, g0 + 2.36, 0.048, 0.048, 8, CHASSIS_DK, false);
        fcyl(mb, F, 0.88, bC + 0.76, g0 + 2.34, g0 + 2.48, 0.125, 0.115, 10, CAST_IRON, true);
        // Side hydraulic oil tank + red filler cap + OUTBOARD diesel muffler, heat shield & tall chrome exhaust stack
        fbox(mb, F, -0.55, 0.55, bC + 1.06, bC + 1.24, g0 + 1.08, g0 + 1.46, CAST_IRON);
        fcyl(mb, F, 0.38, bC + 1.15, g0 + 1.46, g0 + 1.54, 0.045, 0.045, 6, CHEV_RED, true);
        // Outboard mounted vertical exhaust stack at rear-right shoulder (clear silhouette in front & rear views!)
        fbox(mb, F, -2.02, -1.82, bC + 0.96, bC + 1.16, g0 + 1.92, g0 + 2.04, CHASSIS_DK);
        fcyl(mb, F, -1.92, bC + 1.08, g0 + 1.98, g0 + 2.58, 0.125, 0.125, 10, CHASSIS_DK, true);
        fcyl(mb, F, -1.92, bC + 1.08, g0 + 2.08, g0 + 2.50, 0.145, 0.145, 10, [0.48, 0.50, 0.54], false); // perforated heat shield
        fcyl(mb, F, -1.92, bC + 1.08, g0 + 2.58, g0 + 3.24, 0.064, 0.056, 8, CHROME, true);
        fbeam(mb, F, [-1.92, bC + 1.08, g0 + 3.20], [-2.12, bC + 1.08, g0 + 3.36], 0.048, 0.048, CHROME);

        // (f) Realistic 6-Pillar Sloped-Windscreen Operator Cab (track-facing side b = bC - 1.14 .. bC - 0.14)
        const cB0 = bC - 1.14, cB1 = bC - 0.14, cBM = (cB0 + cB1) * 0.5;
        const cY0 = g0 + 1.46, cYMid = g0 + 1.98, cYTop = g0 + 2.90;
        // Lower cab bulkhead + sloped forward nose cowl + stepped yellow roof canopy with projecting front sun visor
        fprismB(buf, F, [
          [-0.96, cY0], [-0.96, cYMid], [1.14, cYMid], [1.44, g0 + 1.66], [1.44, cY0],
        ], cB0, cB1, CHASSIS_DK);
        fprismB(buf, F, [
          [-0.98, cYTop - 0.04], [-0.92, cYTop + 0.12], [0.96, cYTop + 0.12],
          [1.26, cYTop + 0.02], [1.26, cYTop - 0.04],
        ], cB0 - 0.03, cB1 + 0.03, CRANE_YEL);
        // Distinct 6 structural ROPS cab pillars: sloped A-pillars, vertical B-pillars, sturdy rear C-pillars
        for (const pb of [cB0 + 0.048, cB1 - 0.048]) {
          fbeam(mb, F, [1.26, pb, cYMid - 0.12], [0.92, pb, cYTop - 0.02], 0.048, 0.052, CHASSIS_DK);
          fbox(mb, F, -0.04, 0.08, pb - 0.046, pb + 0.046, cYMid - 0.04, cYTop, CHASSIS_DK);
          fbox(mb, F, -0.96, -0.80, pb - 0.050, pb + 0.050, cYMid - 0.04, cYTop, CHASSIS_DK);
        }
        // Horizontal window sill rails framing recessed dark-smoked glass cleanly
        fbox(mb, F, -0.96, 1.22, cB0, cB0 + 0.06, cYMid - 0.04, cYMid + 0.05, CHASSIS_DK);
        fbox(mb, F, -0.96, 1.22, cB1 - 0.06, cB1, cYMid - 0.04, cYMid + 0.05, CHASSIS_DK);
        // Framed telehandler cab door on track-facing flank with lower glass pane, handle & hinges
        const gCol = [0.032, 0.055, 0.088]; // linear-RGB dark smoked automotive cab glazing
        fbox(mb, F, 0.02, 1.00, cB0 - 0.012, cB0 + 0.025, cY0 + 0.05, cYMid - 0.02, CAST_IRON);
        fbox(gb, F, 0.10, 0.90, cB0 - 0.005, cB0 + 0.040, cY0 + 0.14, cYMid - 0.08, gCol);
        fbox(mb, F, 0.08, 0.25, cB0 - 0.052, cB0 - 0.005, cYMid - 0.18, cYMid - 0.11, CHROME);
        for (const hy of [cY0 + 0.34, cYMid + 0.24]) {
          fbox(mb, F, -0.04, 0.04, cB0 - 0.038, cB0 + 0.01, hy - 0.048, hy + 0.048, GALV_DK);
        }
        // Recessed smoked glazing panels (sloped front windscreen, left/right upper side windows, rear window)
        fq(gb, F, [[1.20, cB0 + 0.08, cYMid + 0.02], [1.20, cB1 - 0.08, cYMid + 0.02], [0.90, cB1 - 0.08, cYTop - 0.04], [0.90, cB0 + 0.08, cYTop - 0.04]], [0.94, 0, 0.34], null, gCol);
        fbox(gb, F, -0.82, 0.88, cB0 + 0.04, cB0 + 0.075, cYMid + 0.04, cYTop - 0.04, gCol);
        fbox(gb, F, -0.82, 0.88, cB1 - 0.075, cB1 - 0.04, cYMid + 0.04, cYTop - 0.04, gCol);
        fbox(gb, F, -0.92, -0.88, cB0 + 0.08, cB1 - 0.08, cYMid + 0.04, cYTop - 0.04, gCol);
        // Windscreen wiper arm & blade resting across sloped front windshield
        frod(mb, F, [1.21, cBM, cYMid + 0.05], [1.02, cBM - 0.30, cYMid + 0.56], 0.015, 4, CHASSIS_DK);

        // Interior operator station visible through dark-smoked glass: suspension seat, steering wheel & joystick console
        fbox(buf, F, -0.56, -0.06, cBM - 0.24, cBM + 0.24, cY0 + 0.26, cY0 + 0.42, [0.16, 0.17, 0.19]);
        fbeam(buf, F, [-0.46, cBM, cY0 + 0.40], [-0.58, cBM, cY0 + 1.02], 0.23, 0.07, [0.16, 0.17, 0.19]);
        fbox(buf, F, -0.62, -0.48, cBM - 0.14, cBM + 0.14, cY0 + 1.02, cY0 + 1.18, CRANE_DK);
        fbox(buf, F, 0.56, 1.06, cB0 + 0.12, cB1 - 0.12, cY0 + 0.22, cYMid - 0.02, CAST_IRON);
        frod(mb,  F, [0.72, cBM, cY0 + 0.36], [0.44, cBM, cYMid + 0.18], 0.032, 6, CHASSIS_DK);
        fcyl(mb,  F, 0.42, cBM, cYMid + 0.16, cYMid + 0.22, 0.18, 0.18, 10, [0.12, 0.12, 0.14], true);
        frod(mb,  F, [0.18, cBM + 0.26, cY0 + 0.52], [0.24, cBM + 0.26, cYMid + 0.10], 0.016, 4, CHASSIS_DK);

        // Prominent dual stalk convex wing mirrors with housings + reflective silver mirror faces
        for (const [mB, mOut] of [[cB0, -1], [cB1, 1]]) {
          frod(mb, F, [1.14, mB, cYMid + 0.60], [1.30, mB + mOut * 0.28, cYMid + 0.64], 0.016, 5, CHASSIS_DK);
          frod(mb, F, [1.18, mB, cYMid + 0.16], [1.30, mB + mOut * 0.28, cYMid + 0.24], 0.016, 5, CHASSIS_DK);
          fbox(mb, F, 1.25, 1.34, mB + mOut * 0.20, mB + mOut * 0.36, cYMid + 0.20, cYMid + 0.66, CHASSIS_DK);
          fbox(mb, F, 1.23, 1.26, mB + mOut * 0.21, mB + mOut * 0.35, cYMid + 0.22, cYMid + 0.64, CHROME);
        }

        // Overhead FOPS tubular safety cage + prominent twin amber LED beacons on lightbar bridge + 4 brow flood work-lights
        for (const cbBar of [cB0 + 0.04, cB1 - 0.04]) {
          frod(mb, F, [-0.88, cbBar, cYTop + 0.16], [1.20, cbBar, cYTop + 0.16], 0.024, 5, CHASSIS_DK);
        }
        for (let ga = -0.80; ga <= 1.12; ga += 0.32) {
          frod(mb, F, [ga, cB0 + 0.02, cYTop + 0.17], [ga, cB1 - 0.02, cYTop + 0.17], 0.018, 4, CHASSIS_DK);
        }
        // High-visibility twin amber LED safety beacons + cross bar mount
        fbox(mb, F, 0.22, 0.42, cB0 + 0.08, cB1 - 0.08, cYTop + 0.13, cYTop + 0.20, CHASSIS_DK);
        for (const bb of [cB0 + 0.22, cB1 - 0.22]) {
          fcyl(mb, F, 0.32, bb, cYTop + 0.18, cYTop + 0.28, 0.105, 0.092, 10, CHASSIS_DK, false);
          fcyl(eb, F, 0.32, bb, cYTop + 0.28, cYTop + 0.52, 0.092, 0.078, 10, [1.0, 0.58, 0.02], true);
        }
        for (const wb of [cB0 + 0.22, cB1 - 0.22]) {
          fbox(mb, F, 1.18, 1.30, wb - 0.10, wb + 0.10, cYTop - 0.02, cYTop + 0.12, CHASSIS_DK);
          fbox(eb, F, 1.29, 1.32, wb - 0.08, wb + 0.08, cYTop + 0.00, cYTop + 0.10, [1.0, 0.96, 0.88]);
          fbox(mb, F, -1.04, -0.94, wb - 0.10, wb + 0.10, cYTop - 0.02, cYTop + 0.12, CHASSIS_DK);
          fbox(eb, F, -1.06, -1.03, wb - 0.08, wb + 0.08, cYTop + 0.00, cYTop + 0.10, [1.0, 0.94, 0.84]);
        }

        // (g) Multi-Section 3-Stage Telescopic Box Crane Boom + Heavy Pivot Turret + Prominent Twin Chrome Lift Rams
        const bBoom = bC + 0.14;
        fprismB(mb, F, [
          [-2.62, g0 + 1.46], [-2.54, g0 + 2.48], [-1.96, g0 + 2.48], [-1.70, g0 + 1.46],
        ], bBoom - 0.32, bBoom - 0.20, CAST_IRON);
        fprismB(mb, F, [
          [-2.62, g0 + 1.46], [-2.54, g0 + 2.48], [-1.96, g0 + 2.48], [-1.70, g0 + 1.46],
        ], bBoom + 0.20, bBoom + 0.32, CAST_IRON);
        fbox(mb, F, -2.56, -1.86, bBoom - 0.22, bBoom + 0.22, g0 + 1.46, g0 + 2.24, CHASSIS_DK);
        frod(mb, F, [-2.26, bBoom - 0.36, g0 + 2.26], [-2.26, bBoom + 0.36, g0 + 2.26], 0.092, 8, GALV);

        // Stage 1 (Outer yellow box-section boom, 0.42 m x 0.48 m) + collar + marshal stripe + black hydraulic hoses
        const pB0 = [-2.24, bBoom, g0 + 2.26], pB1 = [1.35, bBoom, g0 + 3.96];
        const pB2 = [2.95, bBoom, g0 + 4.72], pB3 = [4.05, bBoom, g0 + 5.24];
        fbeam(buf, F, pB0, pB1, 0.21, 0.24, CRANE_YEL);
        fbeam(mb,  F, [1.14, bBoom, g0 + 3.86], [1.40, bBoom, g0 + 3.98], 0.24, 0.27, CHASSIS_DK);
        fbeam(buf, F, [-1.85, bBoom - 0.22, g0 + 2.45], [0.95, bBoom - 0.22, g0 + 3.77], 0.015, 0.065, [0.05, 0.055, 0.065]);
        // Twin flexible black hydraulic hose lines clipped along boom flank
        frod(buf, F, [-1.85, bBoom + 0.24, g0 + 2.38], [1.22, bBoom + 0.24, g0 + 3.84], 0.026, 5, [0.04, 0.04, 0.045]);
        frod(buf, F, [-1.85, bBoom + 0.24, g0 + 2.50], [1.22, bBoom + 0.24, g0 + 3.96], 0.026, 5, [0.04, 0.04, 0.045]);
        // Stage 2 (Mid telescopic steel section) + collar + Stage 3 (Inner jib extension)
        fbeam(buf, F, [1.26, bBoom, g0 + 3.92], pB2, 0.16, 0.19, [0.11, 0.12, 0.14]);
        fbeam(mb,  F, [2.78, bBoom, g0 + 4.64], [2.98, bBoom, g0 + 4.73], 0.185, 0.215, CRANE_YEL);
        fbeam(mb,  F, [2.88, bBoom, g0 + 4.69], pB3, 0.11, 0.13, [0.22, 0.24, 0.27]);

        // Prominent twin underslung hydraulic elevation cylinders (exposed clearly under Stage 1 boom!)
        for (const hrB of [bBoom - 0.14, bBoom + 0.14]) {
          frod(mb, F, [0.05, hrB, g0 + 1.56], [0.78, hrB, g0 + 2.74], 0.084, 8, CHASSIS_DK);
          frod(mb, F, [0.74, hrB, g0 + 2.68], [1.30, hrB, g0 + 3.60], 0.052, 8, CHROME);
          frod(mb, F, [1.30, bBoom - 0.25, g0 + 3.60], [1.30, bBoom + 0.25, g0 + 3.60], 0.048, 6, GALV);
        }

        // (h) Sculpted Boom Jib Head Sheave + Wire Rope + Striped Pulley Hook Block + Forged Red Hook + Spreader & Navy Slings
        const hA = 4.18, hY = g0 + 5.26;
        fbox(mb, F, 3.86, 4.38, bBoom - 0.20, bBoom - 0.13, hY - 0.26, hY + 0.22, CHASSIS_DK);
        fbox(mb, F, 3.86, 4.38, bBoom + 0.13, bBoom + 0.20, hY - 0.26, hY + 0.22, CHASSIS_DK);
        fbox(mb, F, 3.86, 4.34, bBoom - 0.14, bBoom + 0.14, hY + 0.14, hY + 0.22, CRANE_YEL);
        for (let sk = 0; sk < 10; sk++) {
          const sa0 = (sk / 10) * Math.PI * 2, sa1 = ((sk + 1) / 10) * Math.PI * 2;
          const rShv = 0.21;
          fq(mb, F, [
            [hA + Math.cos(sa0) * rShv, bBoom - 0.11, hY - 0.04 + Math.sin(sa0) * rShv],
            [hA + Math.cos(sa1) * rShv, bBoom - 0.11, hY - 0.04 + Math.sin(sa1) * rShv],
            [hA + Math.cos(sa1) * rShv, bBoom + 0.11, hY - 0.04 + Math.sin(sa1) * rShv],
            [hA + Math.cos(sa0) * rShv, bBoom + 0.11, hY - 0.04 + Math.sin(sa0) * rShv],
          ], [Math.cos((sa0 + sa1) * 0.5), 0, Math.sin((sa0 + sa1) * 0.5)], null, [0.42, 0.44, 0.48]);
        }
        frod(mb, F, [hA, bBoom - 0.23, hY - 0.04], [hA, bBoom + 0.23, hY - 0.04], 0.048, 6, GALV);

        // Twin wire hoist cables dropping vertically from head sheave to weighted safety-striped hook block
        const hkY = g0 + 3.88;
        frod(mb, F, [hA + 0.06, bBoom - 0.04, hY - 0.12], [hA + 0.06, bBoom - 0.04, hkY + 0.34], 0.016, 5, GALV);
        frod(mb, F, [hA - 0.06, bBoom + 0.04, hY - 0.12], [hA - 0.06, bBoom + 0.04, hkY + 0.34], 0.016, 5, GALV);
        fbox(buf, F, hA - 0.15, hA + 0.15, bBoom - 0.11, bBoom + 0.11, hkY + 0.04, hkY + 0.36, CRANE_YEL);
        fbox(buf, F, hA - 0.16, hA + 0.16, bBoom - 0.115, bBoom + 0.115, hkY + 0.14, hkY + 0.23, CHASSIS_DK);
        fcyl(mb,  F, hA, bBoom, hkY - 0.06, hkY + 0.06, 0.055, 0.055, 6, GALV_DK, true);
        // Curved 3-segment forged red crane hook + silver spring safety latch
        fbeam(mb, F, [hA, bBoom, hkY - 0.04], [hA + 0.07, bBoom, hkY - 0.19], 0.032, 0.034, CHEV_RED);
        fbeam(mb, F, [hA + 0.07, bBoom, hkY - 0.19], [hA - 0.05, bBoom, hkY - 0.29], 0.032, 0.034, CHEV_RED);
        fbeam(mb, F, [hA - 0.05, bBoom, hkY - 0.29], [hA - 0.13, bBoom, hkY - 0.17], 0.026, 0.028, CHEV_RED);
        frod(mb,  F, [hA - 0.01, bBoom, hkY - 0.09], [hA - 0.12, bBoom, hkY - 0.17], 0.011, 4, CHROME);

        // FIA Overhead Carbon-Car Recovery Spreader Bar + 4 industrial navy webbing bridle slings with red D-shackles
        const spY = hkY - 0.42;
        frod(mb, F, [hA, bBoom, hkY - 0.24], [hA - 0.56, bBoom, spY + 0.06], 0.016, 4, GALV);
        frod(mb, F, [hA, bBoom, hkY - 0.24], [hA + 0.56, bBoom, spY + 0.06], 0.016, 4, GALV);
        fbox(buf, F, hA - 0.68, hA + 0.68, bBoom - 0.075, bBoom + 0.075, spY - 0.06, spY + 0.08, CRANE_YEL);
        fbox(buf, F, hA - 0.26, hA + 0.26, bBoom - 0.082, bBoom + 0.082, spY - 0.065, spY + 0.085, CHASSIS_DK);
        for (const [saOff, sbOff] of [[-0.60, -0.05], [-0.60, 0.05], [0.60, -0.05], [0.60, 0.05]]) {
          fbeam(buf, F, [hA + saOff, bBoom + sbOff, spY - 0.06], [hA + saOff * 0.86, bBoom + sbOff * 4.2, spY - 0.92], 0.032, 0.012, SLING_NAVY);
          fbox(mb, F, hA + saOff * 0.86 - 0.035, hA + saOff * 0.86 + 0.035, bBoom + sbOff * 4.2 - 0.035, bBoom + sbOff * 4.2 + 0.035, spY - 1.00, spY - 0.90, CHEV_RED);
        }

        // Reflective intervention cones marking the recovery bay apron
        fbollard(buf, eb, F, -3.55, bC - 1.50, g0, `crane_${cranes}_coneL`);
        fbollard(buf, eb, F,  3.25, bC - 1.50, g0, `crane_${cranes}_coneR`);
        pushExtraBox(F, -3.2, 4.4, bC - 1.60, bC + 1.60, g0 - 0.5, g0 + 5.4, 'building', { id: `recovery_crane_${cranes}` });
        sLayout.recoveryCranes.push({ s, sg, w: spot.w + bC, y: F.oy + g0 });
        craneUsed.push(s);
        cranes++;
      }
    }

    // 2. High-Effort Trackside Marshal / Medical Pop-Up Gazebo Tents (up to 6 per circuit behind barrier bays)
    //    Includes hexagonal aluminum legs + sandbag leg weights, 3-bay scissor truss, taut guy lines + ground pegs,
    //    curved 2-ring catenary fabric canopy, scalloped valance + tie-back curtains, and full interior medical/marshal kit
    const WHITE_TENT = [0.85, 0.85, 0.82], SHADE_TENT = [0.72, 0.73, 0.74], NAVY_TENT = [0.16, 0.22, 0.34];
    const tentMax = path.walls ? 2 : 6;
    let tents = 0;
    for (let s = 175; s < L - 120 && tents < tentMax; s += 90) {
      const prefSg = tents % 2 ? -1 : 1;
      for (const sg of [prefSg, -prefSg]) {
        if (tents >= tentMax) break;
        const spot = safeServiceSpot(s, sg, 11.2, 260, tentUsed, craneUsed);
        if (!spot) continue;
        const { F, g0 } = spot;
        const buf = P('prop', F.ox, F.oz), mb = P('pk_metal', F.ox, F.oz), eb = P('emis', F.ox, F.oz);
        const medical = (tents % 2 === 0);
        const roofC = medical ? WHITE_TENT : NAVY_TENT;
        const valC = medical ? RED_EXT : ORANGE_FIA;
        const tw = 1.95, b0 = 0.85, b1 = 4.65, bMid = (b0 + b1) * 0.5, yEave = g0 + 2.30, yPeak = g0 + 3.42;

        // 4 heavy cast-iron leg anchor plates + sandbag ballast pouches + hexagonal aluminum legs + locking collars
        // + diagonal guy lines with tension sliders staked into angled orange ground tent pegs
        const cornersT = [
          [-tw, b0, -1, -1], [tw, b0, 1, -1], [tw, b1, 1, 1], [-tw, b1, -1, 1],
        ];
        for (const [la, lb, sx, sy] of cornersT) {
          fbox(mb, F, la - 0.19, la + 0.19, lb - 0.19, lb + 0.19, g0 - 0.22, g0 + 0.08, ANOD, 'bottom');
          // Strapped yellow/charcoal sandbag leg weight wrapping each corner leg base
          fcyl(buf, F, la + sx * 0.05, lb + sy * 0.05, g0 + 0.08, g0 + 0.34, 0.13, 0.11, 7, [0.22, 0.23, 0.25], true);
          fcyl(buf, F, la + sx * 0.05, lb + sy * 0.05, g0 + 0.17, g0 + 0.24, 0.135, 0.135, 7, CRANE_YEL, false);
          // Telescopic anodized hexagonal leg + upper/lower sleeve collar + eaves knuckle bracket
          fcyl(mb, F, la, lb, g0 + 0.08, g0 + 1.24, 0.034, 0.032, 6, GALV_DK, false);
          fcyl(mb, F, la, lb, g0 + 1.20, g0 + 1.34, 0.044, 0.044, 6, ANOD, true);
          fcyl(mb, F, la, lb, g0 + 1.32, yEave, 0.030, 0.028, 6, GALV, false);
          fbox(mb, F, la - 0.055, la + 0.055, lb - 0.055, lb + 0.055, yEave - 0.08, yEave + 0.04, ANOD);
          // Taut diagonal guy line running from upper eave corner to angled orange ground peg
          const pegA = la + sx * 0.92, pegB = lb + sy * 0.92;
          frod(buf, F, [la + sx * 0.04, lb + sy * 0.04, yEave - 0.05], [pegA, pegB, g0 + 0.08], 0.008, 4, [0.88, 0.86, 0.78]);
          // Sliding metal line tensioner + angled ground tent peg
          fbox(mb, F, (la + pegA) * 0.5 - 0.025, (la + pegA) * 0.5 + 0.025, (lb + pegB) * 0.5 - 0.025, (lb + pegB) * 0.5 + 0.025, g0 + 1.12, g0 + 1.20, GALV);
          frod(buf, F, [pegA + sx * 0.05, pegB + sy * 0.05, g0 - 0.10], [pegA - sx * 0.04, pegB - sy * 0.04, g0 + 0.18], 0.018, 5, ORANGE_FIA);
        }

        // Articulated 3-bay aluminum scissor-truss X-lattice perimeter struts under eaves (all 4 sides)
        const sidesT = [
          [[-tw, b0], [tw, b0]], [[tw, b0], [tw, b1]], [[tw, b1], [-tw, b1]], [[-tw, b1], [-tw, b0]],
        ];
        for (const [pA, pB] of sidesT) {
          for (let seg = 0; seg < 3; seg++) {
            const t0 = seg / 3, t1 = (seg + 1) / 3;
            const a0 = pA[0] + (pB[0] - pA[0]) * t0, bb0 = pA[1] + (pB[1] - pA[1]) * t0;
            const a1 = pA[0] + (pB[0] - pA[0]) * t1, bb1 = pA[1] + (pB[1] - pA[1]) * t1;
            frod(mb, F, [a0, bb0, yEave - 0.38], [a1, bb1, yEave - 0.05], 0.014, 4, GALV);
            frod(mb, F, [a0, bb0, yEave - 0.05], [a1, bb1, yEave - 0.38], 0.014, 4, GALV);
          }
        }
        // Central roof king-post spire + 4 hip rafters + cross collar struts
        fcyl(mb, F, 0, bMid, yEave - 0.14, yPeak + 0.18, 0.028, 0.016, 6, GALV, true);
        for (const [la, lb] of [[-tw, b0], [tw, b0], [tw, b1], [-tw, b1]]) {
          frod(mb, F, [la, lb, yEave], [0, bMid, yPeak], 0.020, 4, GALV_DK);
          frod(mb, F, [la * 0.55, bMid + (lb - bMid) * 0.55, yEave + (yPeak - yEave) * 0.45], [0, bMid, yEave - 0.04], 0.014, 4, GALV);
        }

        // Curved 2-ring catenary fabric canopy roof (realistic slight fabric sag between peak and eave) + hip ridge seams
        const peak = [0, bMid, yPeak + 0.02];
        const eaveC = [[-tw - 0.10, b0 - 0.10, yEave], [tw + 0.10, b0 - 0.10, yEave], [tw + 0.10, b1 + 0.10, yEave], [-tw - 0.10, b1 + 0.10, yEave]];
        // Mid-slope ring gently sagged -0.10 m downward for organic tensioned fabric silhouette
        const midC = eaveC.map(c => [c[0] * 0.52, bMid + (c[1] - bMid) * 0.52, yEave + (yPeak - yEave) * 0.44]);
        const slopeSh = [1.0, 0.92, 0.86, 0.94];
        const slopeN = [[0, -0.52, 0.85], [0.52, 0, 0.85], [0, 0.52, 0.85], [-0.52, 0, 0.85]];
        for (let si = 0; si < 4; si++) {
          const sj = (si + 1) % 4;
          const sc = [roofC[0] * slopeSh[si], roofC[1] * slopeSh[si], roofC[2] * slopeSh[si]];
          const scU = [sc[0] * 0.48, sc[1] * 0.48, sc[2] * 0.48];
          const n = slopeN[si];
          // Lower catenary skirt panel (eave -> mid) + upper pitched peak panel (mid -> peak)
          fq(buf, F, [eaveC[si], eaveC[sj], midC[sj], midC[si]], n, null, sc);
          fq(buf, F, [eaveC[si], midC[si], midC[sj], eaveC[sj]], [-n[0], -n[1], -n[2]], null, scU);
          fq(buf, F, [midC[si], midC[sj], peak, peak], [n[0] * 0.92, n[1] * 0.92, 0.92], null, [sc[0] * 1.03, sc[1] * 1.03, sc[2] * 1.03]);
          fq(buf, F, [midC[si], peak, midC[sj], midC[sj]], [-n[0], -n[1], -n[2]], null, scU);
          // Stitched corner hip-seam welting rib
          frod(buf, F, eaveC[si], peak, 0.015, 4, valC);
        }

        // Hanging valance fascia around all 4 eaves + dark hem piping + Medical Red Cross / FIA Marshal header badge
        const vY0 = yEave - 0.30, vY1 = yEave + 0.02;
        fbox(buf, F, -tw - 0.10, tw + 0.10, b0 - 0.11, b0 - 0.04, vY0, vY1, valC);
        fbox(buf, F, -tw - 0.10, tw + 0.10, b1 + 0.04, b1 + 0.11, vY0, vY1, valC);
        fbox(buf, F, -tw - 0.11, -tw - 0.04, b0 - 0.10, b1 + 0.10, vY0, vY1, valC);
        fbox(buf, F,  tw + 0.04,  tw + 0.11, b0 - 0.10, b1 + 0.10, vY0, vY1, valC);
        // Crisp dark hem piping strip along bottom edge of valance
        fbox(buf, F, -tw - 0.11, tw + 0.11, b0 - 0.115, b0 - 0.035, vY0 - 0.025, vY0 + 0.01, CHASSIS_DK);
        fbox(buf, F, -tw - 0.115, -tw - 0.035, b0 - 0.11, b1 + 0.11, vY0 - 0.025, vY0 + 0.01, CHASSIS_DK);
        fbox(buf, F,  tw + 0.035,  tw + 0.115, b0 - 0.11, b1 + 0.11, vY0 - 0.025, vY0 + 0.01, CHASSIS_DK);
        if (medical) {
          fbox(buf, F, -0.52, 0.52, b0 - 0.13, b0 - 0.10, vY0 + 0.03, vY1 - 0.03, WHITE_TENT);
          fbox(buf, F, -0.20, 0.20, b0 - 0.145, b0 - 0.12, vY0 + 0.12, vY0 + 0.20, RED_EXT);
          fbox(buf, F, -0.045, 0.045, b0 - 0.145, b0 - 0.12, vY0 + 0.05, vY0 + 0.27, RED_EXT);
        } else {
          fbox(buf, F, -0.58, 0.58, b0 - 0.13, b0 - 0.10, vY0 + 0.04, vY1 - 0.04, WHITE_TENT);
          fbox(buf, F, -0.44, 0.44, b0 - 0.142, b0 - 0.12, vY0 + 0.10, vY0 + 0.22, NAVY_TENT);
        }

        // Rear windbreak fabric curtain + half-height side windbreak + rolled tie-back corner curtain flaps
        fbox(buf, F, -tw + 0.04, tw - 0.04, b1 - 0.03, b1 + 0.04, g0 + 0.04, vY0, SHADE_TENT, 'bottom');
        fbox(buf, F, -tw - 0.04, -tw + 0.03, b0 + 0.08, b1 - 0.08, g0 + 0.04, g0 + 1.08, SHADE_TENT, 'bottom');
        frod(mb,  F, [-tw, b0 + 0.04, g0 + 1.08], [-tw, b1 - 0.04, g0 + 1.08], 0.016, 4, GALV_DK); // half-wall rail
        // Slim rolled tied-back corner curtain drapes tucked neatly behind front aluminum legs (leaving legs exposed)
        for (const [rl, sgnA] of [[-tw + 0.08, 1], [tw - 0.08, -1]]) {
          fcyl(buf, F, rl, b0 + 0.14, g0 + 0.22, vY0, 0.044, 0.056, 7, SHADE_TENT, true);
          fcyl(buf, F, rl, b0 + 0.14, g0 + 1.12, g0 + 1.19, 0.052, 0.052, 7, valC, false); // tie strap
          frod(buf, F, [rl - sgnA * 0.08, b0, g0 + 1.15], [rl, b0 + 0.14, g0 + 1.15], 0.012, 4, valC);
        }

        // Rich interior trackside equipment kit:
        // 1) Folding aluminum work table with X-frame legs
        const tY = g0 + 0.78, tB0 = bMid + 0.22, tB1 = bMid + 1.00;
        fbox(buf, F, -1.02, 0.76, tB0, tB1, tY, tY + 0.055, WHITE_TENT);
        fbox(mb,  F, -1.03, 0.77, tB0 - 0.01, tB1 + 0.01, tY - 0.02, tY + 0.01, GALV_DK);
        for (const ta of [-0.90, 0.64]) {
          frod(mb, F, [ta, tB0 + 0.06, g0], [ta, tB1 - 0.06, tY], 0.016, 4, GALV_DK);
          frod(mb, F, [ta, tB1 - 0.06, g0], [ta, tB0 + 0.06, tY], 0.016, 4, GALV_DK);
        }
        // 2) On-table kit: blue hydration cooler with white lid & spigot, red/white trauma defibrillator case,
        //    race-control radio base station + glowing status screen + whip antenna, and twin handheld radios
        fcyl(buf, F, -0.68, tB0 + 0.36, tY + 0.055, tY + 0.50, 0.175, 0.165, 8, [0.10, 0.40, 0.78], true);
        fcyl(buf, F, -0.68, tB0 + 0.36, tY + 0.50,  tY + 0.56, 0.185, 0.175, 8, WHITE_TENT, true);
        fbox(buf, F, -0.26, 0.22, tB0 + 0.18, tB0 + 0.54, tY + 0.055, tY + 0.28, medical ? RED_EXT : [0.22, 0.24, 0.28]);
        fbox(buf, F, -0.10, 0.06, tB0 + 0.17, tB0 + 0.55, tY + 0.13, tY + 0.21, WHITE_TENT); // latch/cross accent
        fbox(mb,  F,  0.32, 0.66, tB0 + 0.24, tB0 + 0.56, tY + 0.055, tY + 0.24, CHASSIS_DK); // radio base unit
        fbox(eb,  F,  0.36, 0.54, tB0 + 0.22, tB0 + 0.25, tY + 0.11, tY + 0.19, [0.18, 0.88, 0.42]); // LCD screen
        frod(mb,  F, [0.60, tB0 + 0.48, tY + 0.24], [0.60, tB0 + 0.48, tY + 0.78], 0.008, 4, GALV); // radio antenna
        for (const ha of [0.28, 0.38]) {
          fbox(mb, F, ha, ha + 0.055, tB0 + 0.06, tB0 + 0.12, tY + 0.055, tY + 0.22, CHASSIS_DK); // handheld radio
        }
        // 3) 2 Folding marshal camp chairs (crossed aluminum X-legs + canvas seat & backrest)
        for (const chA of [-0.62, 0.26]) {
          const chB = bMid - 0.52;
          frod(mb, F, [chA - 0.22, chB - 0.20, g0], [chA + 0.22, chB + 0.20, g0 + 0.46], 0.014, 4, GALV_DK);
          frod(mb, F, [chA + 0.22, chB - 0.20, g0], [chA - 0.22, chB + 0.20, g0 + 0.46], 0.014, 4, GALV_DK);
          fbox(buf, F, chA - 0.24, chA + 0.24, chB - 0.22, chB + 0.22, g0 + 0.44, g0 + 0.49, NAVY_TENT);
          fbox(buf, F, chA - 0.24, chA + 0.24, chB - 0.24, chB - 0.18, g0 + 0.48, g0 + 0.94, NAVY_TENT);
        }
        // 4) Orange rigid rescue spine board leaning on rear frame + twin pressurized red fire extinguishers w/ hoses + flag rack
        fbeam(buf, F, [-1.42, b1 - 0.22, g0 + 0.02], [-1.42, b1 - 0.08, g0 + 1.66], 0.22, 0.032, ORANGE_FIA);
        for (const sy of [g0 + 0.45, g0 + 0.92, g0 + 1.35]) {
          fbox(buf, F, -1.65, -1.19, b1 - 0.24, b1 - 0.09, sy, sy + 0.045, CHASSIS_DK); // board straps
        }
        for (const [ea, ebPos] of [[1.18, tB0 + 0.35], [1.46, tB0 + 0.58]]) {
          fcyl(buf, F, ea, ebPos, g0 + 0.02, g0 + 0.62, 0.092, 0.092, 8, RED_EXT, true);
          fcyl(mb,  F, ea, ebPos, g0 + 0.62, g0 + 0.74, 0.028, 0.022, 6, [0.76, 0.64, 0.26], true); // brass valve
          frod(buf, F, [ea + 0.04, ebPos, g0 + 0.68], [ea + 0.12, ebPos - 0.08, g0 + 0.32], 0.015, 4, CHASSIS_DK); // discharge hose
        }
        // Trackside rolled yellow/green/blue flag rack + yellow oil-absorbent spill bin
        fbox(buf, F, 1.08, 1.56, b0 + 0.48, b0 + 0.92, g0 + 0.02, g0 + 0.58, CRANE_YEL);
        fbox(buf, F, 1.06, 1.58, b0 + 0.46, b0 + 0.94, g0 + 0.58, g0 + 0.64, CHASSIS_DK);
        for (const [fi, fCol] of [[0, YEL_SAFE], [1, [0.14, 0.62, 0.24]], [2, [0.12, 0.36, 0.78]]]) {
          const fa = 1.18 + fi * 0.14, fb = b1 - 0.26;
          frod(mb, F, [fa, fb, g0 + 0.02], [fa, fb + 0.08, g0 + 1.48], 0.012, 4, GALV);
          fbox(buf, F, fa - 0.03, fa + 0.03, fb - 0.04, fb + 0.12, g0 + 0.88, g0 + 1.44, fCol);
        }

        // Reflective cones flanking tent bay
        fbollard(buf, eb, F, -tw - 0.56, b0 - 0.24, g0, `tent_${tents}_coneL`);
        fbollard(buf, eb, F,  tw + 0.56, b0 - 0.24, g0, `tent_${tents}_coneR`);
        pushExtraBox(F, -tw - 0.22, tw + 0.22, b0 - 0.14, b1 + 0.14, g0 - 0.5, yPeak + 0.2, 'building', { id: `track_tent_${tents}` });
        sLayout.shadeTents.push({ s, sg, w: spot.w + bMid, y: F.oy + g0, medical });
        tentUsed.push(s);
        tents++;
      }
    }
  }

  // ------------------------------------------------------------------ bridge decks
  // Identify contiguous bridge runs so intermediate viaduct pier bents, bridge-side sponsor signage,
  // cantilevered overpass arch ribs & abutment portal pylons align cleanly across the span and clear lower tracks.
  const bridgeRuns = [];
  for (let q = 0; q < stations.length; q++) {
    if (stations[q].bridge && (q === 0 || !stations[q - 1].bridge)) {
      let q1 = q;
      while (q1 + 1 < stations.length && stations[q1 + 1].bridge) q1++;
      bridgeRuns.push({ q0: q, q1 });
      q = q1;
    }
  }
  const bridgePierQs = new Set();
  const bridgeSignStarts = new Set();
  for (const run of bridgeRuns) {
    const spanQs = run.q1 - run.q0;
    // Choose two symmetrical flanking pier bent stations well outside the lower underpass track walls (>= 18 m from lower CL)
    const minLowerDist = (S) => {
      let best = 1e9;
      for (let i = 0; i < stations.length; i += 2) {
        const O = stations[i];
        if (O.bridge) continue;
        if (Math.abs(O.y - S.y) > 12) continue;
        const d = Math.hypot(O.x - S.x, O.z - S.z);
        if (d < best) best = d;
      }
      return best;
    };
    if (spanQs >= 12) {
      for (const frac of [0.22, 0.78]) {
        const qCand = Math.round(run.q0 + spanQs * frac);
        const S = stations[qCand];
        if (minLowerDist(S) >= 18.0) bridgePierQs.add(qCand);
      }
    }
    // Framed circuit/sponsor fascia panels centered across the main viaduct span (each spans 2 segments ≈ 8 m)
    const qMid = Math.round(0.5 * (run.q0 + run.q1));
    for (const dq of [-6, -3, 0, 3]) {
      const qs = qMid + dq;
      if (qs >= run.q0 + 2 && qs <= run.q1 - 3) bridgeSignStarts.add(qs);
    }
  }

  for (let q = 1; q < stations.length; q++) {
    const A = stations[q - 1], B = stations[q];
    if (!A.bridge && !B.bridge) continue;
    if (!(A.bridge && B.bridge)) {
      // abutment: wall across the end of the deck down to the ground + sculpted architectural portal pylons
      const S = A.bridge ? A : B, dir = A.bridge ? 1 : -1, buf = P('concrete', S.x, S.z), wL = S.e.wallL + 0.5, wR = S.e.wallR + 0.5;
      const g0 = Math.min(groundY(S.x + wL * S.nx, S.z + wL * S.nz), groundY(S.x - wR * S.nx, S.z - wR * S.nz), groundY(S.x, S.z)) - 1;
      const id = [[wL, g0 - S.y], [-wR, g0 - S.y], [-wR, 0], [wL, 0]].map(([d, y]) => buf.v(S.x + d * S.nx, S.y + y, S.z + d * S.nz, -dir * S.tx, 0, -dir * S.tz, d / 16, y / 3.2));
      buf.quad(id[0], id[1], id[2], id[3]);
      const zTop = -1.3; // bottom of bridge deck (TH = 1.3) so abutment collider clears the upper road surface
      const Fab = frame(S.x, S.y, S.z, S.nx, S.nz, S.tx, S.tz);
      if (S.y + zTop - g0 > 0.5) {
        const Fg = frame(S.x, S.y, S.z, S.nx, S.nz, -S.tx, -S.tz);
        const pb = P('prop', S.x, S.z), mb = P('pk_metal', S.x, S.z);
        const yBot = g0 - S.y;
        for (const [d0, d1] of [[-wR + 0.02, -wR + 0.96], [wL - 0.96, wL - 0.02]]) {
          fbox(pb, Fg, d0, d1, -0.48, 0.48, yBot, zTop, [0.56, 0.56, 0.54]);
        }
        // Bridge seat shelf & elastomeric steel-laminated bearing blocks strictly inside abutment collider envelope
        fbox(pb, Fg, -wR + 0.02, wL - 0.02, -0.48, 0.48, zTop - 0.48, zTop - 0.18, [0.50, 0.50, 0.48]);
        if (quality !== 'low') {
          for (let bx = -wR + 1.4; bx <= wL - 1.4; bx += 3.2) {
            fbox(mb, Fg, bx - 0.36, bx + 0.36, -0.32, 0.32, zTop - 0.18, zTop, [0.14, 0.15, 0.17]);
          }
        }
        // Sculpted outboard bridge-end architectural portal end-pylons anchoring the parapet & overpass crown rail
        // Strictly outboard of the road deck walls (|x| >= wOut + 0.04), matching pushExtraBox below
        for (const sg of [1, -1]) {
          const wOut = sg > 0 ? wL : wR;
          const x0 = sg > 0 ? wOut + 0.04 : -(wOut + 0.78);
          const x1 = sg > 0 ? wOut + 0.78 : -(wOut + 0.04);
          fbox(pb, Fg, x0, x1, -0.52, 0.52, yBot, 0.28, [0.52, 0.52, 0.50]);
          fbox(mb, Fg, x0 + 0.04, x1 - 0.04, -0.44, 0.44, 0.28, 3.96, [0.18, 0.20, 0.23]);
          // Bold Suzuka crimson motorsport portal band on abutment monument
          fbox(pb, Fg, x0 + 0.01, x1 - 0.01, -0.46, 0.46, 0.92, 1.34, [0.76, 0.13, 0.14]);
          fbox(mb, Fg, x0 - 0.04, x1 + 0.04, -0.50, 0.50, 3.88, 4.04, [0.64, 0.67, 0.71]);
          pushExtraBox(Fab, x0, x1, -0.52, 0.52, yBot, 4.04, 'bridge', { id: `bridge_pylon_${q}_${sg > 0 ? 'l' : 'r'}` });
        }
        pushExtraBox(Fab, -wR, wL, -0.5, 0.5, g0 - S.y, zTop, 'bridge', { id: `bridge_abut_${q}` });
      }
      continue;
    }

    const buf = P('concrete', B.x, B.z), TH = 1.48;
    const pt = (S, d, y, nx, ny, u, v) => buf.v(S.x + d * S.nx, S.y + y, S.z + d * S.nz, nx * S.nx, ny, nx * S.nz, u, v);
    const mb = P('pk_metal', B.x, B.z), pb = P('prop', B.x, B.z);
    const mpt = (bb, S, d, y, nx, ny, c) => bb.v(S.x + d * S.nx, S.y + y, S.z + d * S.nz, nx * S.nx, ny, nx * S.nz, 0, 0, c[0], c[1], c[2]);
    const gWebOuter = [0.19, 0.21, 0.24], gFlange = [0.12, 0.14, 0.17], cDeck = [0.80, 0.80, 0.78];
    const cRed = [0.78, 0.13, 0.14], cSoff = [0.36, 0.37, 0.39], railCol = [0.62, 0.65, 0.69];

    for (const sg of [1, -1]) {
      const wa = (sg > 0 ? A.e.wallL : A.e.wallR) + 0.5, wb = (sg > 0 ? B.e.wallL : B.e.wallR) + 0.5;
      // Structural concrete backing web
      const id = [pt(A, sg * wa, -TH, sg, 0, A.s / 16, 0.1), pt(B, sg * wb, -TH, sg, 0, B.s / 16, 0.1), pt(B, sg * wb, 0.2, sg, 0, B.s / 16, 0.55), pt(A, sg * wa, 0.2, sg, 0, A.s / 16, 0.55)];
      buf.quad(id[0], id[1], id[2], id[3]);

      // Deep dark-anthracite steel plate-girder outer fascia (-1.48..-0.18) with heavy top/bottom flanges (ALL tiers!)
      const wf = [mpt(mb, A, sg * (wa + 0.16), -TH, sg, 0, gWebOuter), mpt(mb, B, sg * (wb + 0.16), -TH, sg, 0, gWebOuter), mpt(mb, B, sg * (wb + 0.16), -0.18, sg, 0, gWebOuter), mpt(mb, A, sg * (wa + 0.16), -0.18, sg, 0, gWebOuter)];
      mb.quad(wf[0], wf[1], wf[2], wf[3]);
      // Heavy projecting lower box-girder flange bar (-1.58..-1.34, outboard +0.32 m)
      const gf = [mpt(mb, A, sg * (wa + 0.32), -TH - 0.10, sg, 0, gFlange), mpt(mb, B, sg * (wb + 0.32), -TH - 0.10, sg, 0, gFlange), mpt(mb, B, sg * (wb + 0.32), -TH + 0.16, sg, 0, gFlange), mpt(mb, A, sg * (wa + 0.32), -TH + 0.16, sg, 0, gFlange)];
      mb.quad(gf[0], gf[1], gf[2], gf[3]);
      // Cantilevered crisp architectural white parapet fascia (-0.18..+0.92) + bold Suzuka crimson racing stripe (+0.92..+1.26)
      const cid = [mpt(pb, A, sg * (wa + 0.34), -0.18, sg, 0, cDeck), mpt(pb, B, sg * (wb + 0.34), -0.18, sg, 0, cDeck), mpt(pb, B, sg * (wb + 0.34), 0.92, sg, 0, cDeck), mpt(pb, A, sg * (wa + 0.34), 0.92, sg, 0, cDeck)];
      pb.quad(cid[0], cid[1], cid[2], cid[3]);
      const sid = [mpt(pb, A, sg * wa, -0.18, 0, -1, cSoff), mpt(pb, B, sg * wb, -0.18, 0, -1, cSoff), mpt(pb, B, sg * (wb + 0.34), -0.18, 0, -1, cSoff), mpt(pb, A, sg * (wa + 0.34), -0.18, 0, -1, cSoff)];
      pb.quad(sid[0], sid[1], sid[2], sid[3]);
      const redId = [mpt(pb, A, sg * (wa + 0.36), 0.92, sg, 0, cRed), mpt(pb, B, sg * (wb + 0.36), 0.92, sg, 0, cRed), mpt(pb, B, sg * (wb + 0.36), 1.26, sg, 0, cRed), mpt(pb, A, sg * (wa + 0.36), 1.26, sg, 0, cRed)];
      pb.quad(redId[0], redId[1], redId[2], redId[3]);

      // Continuous 3D boxed dark-steel & metallic crown header rail linking the cantilevered catch-fence portal ribs (y = 3.68..3.94 m)
      // Solid 4-sided box section (outer, inner, top, bottom) so it reads cleanly from TV5, TV10, and underpass chase!
      const cOutA = sg * (wa + 0.02), cOutB = sg * (wb + 0.02);
      const cInA = sg * (wa - 0.24), cInB = sg * (wb - 0.24);
      const crOut = [mpt(mb, A, cOutA, 3.68, sg, 0, gWebOuter), mpt(mb, B, cOutB, 3.68, sg, 0, gWebOuter), mpt(mb, B, cOutB, 3.94, sg, 0, gWebOuter), mpt(mb, A, cOutA, 3.94, sg, 0, gWebOuter)];
      mb.quad(crOut[0], crOut[1], crOut[2], crOut[3]);
      const crIn = [mpt(mb, A, cInA, 3.68, -sg, 0, gFlange), mpt(mb, B, cInB, 3.68, -sg, 0, gFlange), mpt(mb, B, cInB, 3.94, -sg, 0, gFlange), mpt(mb, A, cInA, 3.94, -sg, 0, gFlange)];
      mb.quad(crIn[0], crIn[1], crIn[2], crIn[3]);
      const crTop = [mpt(mb, A, cInA, 3.94, 0, 1, railCol), mpt(mb, B, cInB, 3.94, 0, 1, railCol), mpt(mb, B, cOutB, 3.94, 0, 1, railCol), mpt(mb, A, cOutA, 3.94, 0, 1, railCol)];
      mb.quad(crTop[0], crTop[1], crTop[2], crTop[3]);
      const crBot2 = [mpt(mb, A, cInA, 3.68, 0, -1, gFlange), mpt(mb, B, cInB, 3.68, 0, -1, gFlange), mpt(mb, B, cOutB, 3.68, 0, -1, gFlange), mpt(mb, A, cOutA, 3.68, 0, -1, gFlange)];
      mb.quad(crBot2[0], crBot2[1], crBot2[2], crBot2[3]);

      if (quality !== 'low') {
        // Anodized parapet top cap & mid catch-fence horizontal tension wire bar
        const capId = [mpt(mb, A, sg * (wa + 0.36), 1.26, sg, 0, railCol), mpt(mb, B, sg * (wb + 0.36), 1.26, sg, 0, railCol), mpt(mb, B, sg * (wb + 0.36), 1.36, sg, 0, railCol), mpt(mb, A, sg * (wa + 0.36), 1.36, sg, 0, railCol)];
        mb.quad(capId[0], capId[1], capId[2], capId[3]);
        const midRail = [mpt(mb, A, sg * (wa + 0.18), 2.48, sg, 0, railCol), mpt(mb, B, sg * (wb + 0.18), 2.48, sg, 0, railCol), mpt(mb, B, sg * (wb + 0.18), 2.58, sg, 0, railCol), mpt(mb, A, sg * (wa + 0.18), 2.58, sg, 0, railCol)];
        mb.quad(midRail[0], midRail[1], midRail[2], midRail[3]);
      }

      // Large framed GP circuit/sponsor graphic boards bolted proud (+0.39 m, clear of stiffeners!) onto the dark-steel girder fascia
      // Each spans 2 segments (~8 m wide x 1.06 m tall) with crisp brushed-silver perimeter bezel for instant TV5 & TV10 readability!
      if (bridgeSignStarts.has(q) && q + 1 < stations.length && stations[q + 1].bridge) {
        const C = stations[q + 1];
        const wA = (sg > 0 ? A.e.wallL : A.e.wallR) + 0.5 + 0.39;
        const wC = (sg > 0 ? C.e.wallL : C.e.wallR) + 0.5 + 0.39;
        const sBuf = P('sign', B.x, B.z);
        const uv = atlas.uv(q % 2 === 0 ? 'board:series' : nextSponsor());
        const y0 = -1.30, y1 = -0.24;
        const spt = (S, d, y, u, v) => sBuf.v(S.x + d * S.nx, S.y + y, S.z + d * S.nz, sg * S.nx, 0, sg * S.nz, u, v);
        // Orient UVs left-to-right when viewed from outside each face (sg = -1 faces +Z Degner TV5; sg = +1 faces -Z 130R TV10)
        const sq = sg < 0
          ? [spt(A, sg * wA, y0, uv[0], uv[1]), spt(C, sg * wC, y0, uv[2], uv[1]), spt(C, sg * wC, y1, uv[2], uv[3]), spt(A, sg * wA, y1, uv[0], uv[3])]
          : [spt(C, sg * wC, y0, uv[0], uv[1]), spt(A, sg * wA, y0, uv[2], uv[1]), spt(A, sg * wA, y1, uv[2], uv[3]), spt(C, sg * wC, y1, uv[0], uv[3])];
        sBuf.quad(sq[0], sq[1], sq[2], sq[3]);
        // Crisp brushed-aluminum perimeter bezel frame backing the proud-mounted board (+0.36 m)
        const fA = (sg > 0 ? A.e.wallL : A.e.wallR) + 0.5 + 0.36;
        const fC = (sg > 0 ? C.e.wallL : C.e.wallR) + 0.5 + 0.36;
        const bz = [mpt(mb, A, sg * fA, y0 - 0.06, sg, 0, railCol), mpt(mb, C, sg * fC, y0 - 0.06, sg, 0, railCol), mpt(mb, C, sg * fC, y1 + 0.06, sg, 0, railCol), mpt(mb, A, sg * fA, y1 + 0.06, sg, 0, railCol)];
        mb.quad(bz[0], bz[1], bz[2], bz[3]);
      }
    }

    // Underside bridge concrete deck soffit
    const id = [pt(A, A.e.wallL + 0.5, -TH, 0, -1, 0, 0.2), pt(B, B.e.wallL + 0.5, -TH, 0, -1, 0.2, 0.2), pt(B, -B.e.wallR - 0.5, -TH, 0, -1, 0.2, 0.5), pt(A, -A.e.wallR - 0.5, -TH, 0, -1, 0, 0.5)];
    buf.quad(id[0], id[1], id[2], id[3]);

    // Twin-column sculpted viaduct hammerhead pier bents flanking the lower track (cleanly outside lower walls!)
    if (bridgePierQs.has(q)) {
      const Fg = frame(B.x, B.y, B.z, B.nx, B.nz, -B.tx, -B.tz);
      const Fcol = frame(B.x, B.y, B.z, B.nx, B.nz, B.tx, B.tz);
      const bL = B.e.wallL + 0.5, bR = B.e.wallR + 0.5;
      const gPier = Math.min(groundY(B.x + (bL - 1.5) * B.nx, B.z + (bL - 1.5) * B.nz), groundY(B.x - (bR - 1.5) * B.nx, B.z - (bR - 1.5) * B.nz), groundY(B.x, B.z)) - 1.4;
      const yBot = gPier - B.y;
      if (yBot < -2.6) {
        // Heavy dark-steel hammerhead pier cap crossbeam + flared bearing pedestals supporting the underside girders
        fbox(mb, Fg, -bR - 0.24, bL + 0.24, -0.78, 0.78, -TH - 1.05, -TH - 0.34, gWebOuter);
        fbox(pb, Fg, -bR + 0.15, bL - 0.15, -0.68, 0.68, -TH - 1.24, -TH - 1.04, [0.54, 0.54, 0.52]);
        for (const [c0, c1, tag] of [[-bR + 0.45, -bR + 1.95, 'r'], [bL - 1.95, bL - 0.45, 'l']]) {
          // Grounded concrete plinth footing + octagonal-feel concrete pier column + flared stepped hammerhead capital
          fbox(pb, Fg, c0 - 0.24, c1 + 0.24, -0.96, 0.96, yBot, yBot + 1.45, [0.46, 0.46, 0.44]);
          fbox(pb, Fg, c0, c1, -0.72, 0.72, yBot + 1.45, -TH - 1.85, [0.58, 0.58, 0.56]);
          // Stepped architectural hammerhead haunch flaring smoothly into the pier cap crossbeam
          fbox(pb, Fg, c0 - 0.28, c1 + 0.28, -0.78, 0.78, -TH - 1.85, -TH - 1.50, [0.56, 0.56, 0.54]);
          fbox(mb, Fg, c0 - 0.48, c1 + 0.48, -0.82, 0.82, -TH - 1.50, -TH - 1.22, gFlange);
          pushExtraBox(Fcol, c0 - 0.24, c1 + 0.24, -0.96, 0.96, yBot, -TH - 0.34, 'bridge', { id: `bridge_pier_${q}_${tag}` });
        }
      }
    }

    if (quality !== 'low') {
      // Engineered underside bridge steelwork (4 continuous longitudinal I-girders + transverse cross-frames,
      // rhythmic every-4 m exterior vertical web stiffeners & cantilevered canted catch-fence portal arch ribs!)
      const gWeb = [0.22, 0.24, 0.27], gBot = [0.14, 0.16, 0.19], gStiff = [0.28, 0.30, 0.34];
      const gy0 = -TH - 0.36, gy1 = -TH;
      for (const f of [-0.72, -0.24, 0.24, 0.72]) {
        const dA = f > 0 ? f * (A.e.wallL + 0.3) : f * (A.e.wallR + 0.3);
        const dB = f > 0 ? f * (B.e.wallL + 0.3) : f * (B.e.wallR + 0.3);
        const w1 = [mpt(mb, A, dA + 0.14, gy0, 1, 0, gWeb), mpt(mb, B, dB + 0.14, gy0, 1, 0, gWeb), mpt(mb, B, dB + 0.14, gy1, 1, 0, gWeb), mpt(mb, A, dA + 0.14, gy1, 1, 0, gWeb)];
        mb.quad(w1[0], w1[1], w1[2], w1[3]);
        const w2 = [mpt(mb, A, dA - 0.14, gy0, -1, 0, gWeb), mpt(mb, B, dB - 0.14, gy0, -1, 0, gWeb), mpt(mb, B, dB - 0.14, gy1, -1, 0, gWeb), mpt(mb, A, dA - 0.14, gy1, -1, 0, gWeb)];
        mb.quad(w2[0], w2[1], w2[2], w2[3]);
        const bf = [mpt(mb, A, dA + 0.24, gy0, 0, -1, gBot), mpt(mb, B, dB + 0.24, gy0, 0, -1, gBot), mpt(mb, B, dB - 0.24, gy0, 0, -1, gBot), mpt(mb, A, dA - 0.24, gy0, 0, -1, gBot)];
        mb.quad(bf[0], bf[1], bf[2], bf[3]);
      }
      const Fg = frame(B.x, B.y, B.z, B.nx, B.nz, -B.tx, -B.tz);
      const bL = B.e.wallL + 0.5, bR = B.e.wallR + 0.5;
      // Rhythmic exterior vertical plate-girder web stiffeners EVERY 4 m (readable at 70-250 m in TV cams!)
      for (const sg of [1, -1]) {
        const wOut = sg > 0 ? bL : bR;
        const x0 = sg > 0 ? wOut + 0.08 : -(wOut + 0.34);
        const x1 = sg > 0 ? wOut + 0.34 : -(wOut + 0.08);
        fbox(mb, Fg, x0, x1, -0.075, 0.075, -TH - 0.10, -0.18, gStiff);
      }
      // Every 8 m: underside transverse cross-frame diaphragm + cantilevered curved-top catch-fence portal ribs!
      if (q % 2 === 0) {
        fbox(mb, Fg, -bR * 0.72, bL * 0.72, -0.10, 0.10, gy0 + 0.04, gy1 - 0.02, gStiff, 'top');
        for (const sg of [1, -1]) {
          const wOut = sg > 0 ? bL : bR;
          // Lower vertical cantilevered rib post outboard of parapet (y = 0.20..2.92 m)
          const rx = sg * (wOut + 0.26);
          fbox(mb, Fg, rx - 0.09, rx + 0.09, -0.09, 0.09, 0.20, 2.94, gWebOuter);
          // Upper canted inward gooseneck crown rib tying cleanly into continuous crown header at y = 3.82 m
          // Strictly outside track barriers (|x| >= wOut - 0.16, y >= 2.90 m)
          const topX = sg * (wOut - 0.14);
          const midX = 0.5 * (rx + topX);
          fbox(mb, Fg, Math.min(rx, midX) - 0.08, Math.max(rx, midX) + 0.08, -0.08, 0.08, 2.90, 3.44, gWebOuter);
          fbox(mb, Fg, Math.min(midX, topX) - 0.08, Math.max(midX, topX) + 0.08, -0.08, 0.08, 3.40, 3.92, gWebOuter);
        }
      }
    }
  }

  // ------------------------------------------------------------------ tunnels
  // Shell along the wall lines: unlit interior with baked light pools ('tunnel'), ceiling fixtures ('emis'),
  // concrete outside, fascia and jambs at both portals. The inner wall face is the barrier.
  for (const tn of scn.tunnels) {
    const H = tn.height, T = 1.0, TOP = H + 1.4;
    const inT = S => S.s > tn.from - 0.01 && S.s < tn.to + 0.01;
    const lum = S => 0.72 + 0.4 * (0.5 + 0.5 * Math.cos(S.s * 0.7854)) * Math.min(1, (S.s - tn.from + 2) / 14, (tn.to + 2 - S.s) / 14) + 0.5 * Math.max(0, 1 - Math.min(S.s - tn.from, tn.to - S.s) / 10);
    const WALL = [0.115, 0.113, 0.11], BAND = [0.3, 0.3, 0.29], RED = [0.42, 0.06, 0.05], CEIL = [0.03, 0.03, 0.033];
    const outY = (S, d) => Math.min(0, groundY(S.x + d * S.nx, S.z + d * S.nz) - S.y) - 1.2;
    let first = null, last = null;
    for (let q = 1; q < stations.length; q++) {
      const A = stations[q - 1], B = stations[q];
      if (!inT(A) || !inT(B)) continue;
      if (!first) first = A; last = B;
      const tb = P('tunnel', B.x, B.z), cb = P('concrete', B.x, B.z), pb = P('prop', B.x, B.z);
      const la = lum(A), lb = lum(B);
      for (const sg of [1, -1]) {
        const wa = sg > 0 ? A.e.wallL : A.e.wallR, wb = sg > 0 ? B.e.wallL : B.e.wallR;
        const V = (S, w, y, c, k) => tb.v(S.x + sg * w * S.nx, S.y + y, S.z + sg * w * S.nz, -sg * S.nx, 0, -sg * S.nz, 0, 0, c[0] * k, c[1] * k, c[2] * k);
        const strip = (y0, y1, c0, c1) => { const id = [V(A, wa, y0, c0, la), V(B, wb, y0, c0, lb), V(B, wb, y1, c1, lb), V(A, wa, y1, c1, la)]; tb.quad(id[0], id[1], id[2], id[3]); };
        strip(-0.4, 0.95, BAND, BAND); strip(0.95, 1.12, RED, RED); strip(1.12, H * 0.62, WALL, WALL); strip(H * 0.62, H, WALL, CEIL);
        // outside
        const oa = wa + T, ob = wb + T, ya = outY(A, sg * (oa + 0.6)), yb = outY(B, sg * (ob + 0.6));
        const id = [[A, oa, ya], [B, ob, yb], [B, ob, TOP], [A, oa, TOP]].map(([S, w, y]) => cb.v(S.x + sg * w * S.nx, S.y + y, S.z + sg * w * S.nz, sg * S.nx, 0, sg * S.nz, S.s / 16, y / 3.2));
        cb.quad(id[0], id[1], id[2], id[3]);
      }
      // ceiling and roof
      const cv = (S, d, k) => tb.v(S.x + d * S.nx, S.y + H, S.z + d * S.nz, 0, -1, 0, 0, 0, CEIL[0] * k, CEIL[1] * k, CEIL[2] * k);
      for (const [f0, f1, k0, k1] of [[1, 0.72, 2.6, 1], [0.72, -0.72, 1, 1], [-0.72, -1, 1, 2.6]]) {
        const d = (S, f) => f > 0 ? f * S.e.wallL : f * S.e.wallR;
        const id = [cv(A, d(A, f0), k0 * la), cv(B, d(B, f0), k0 * lb), cv(B, d(B, f1), k1 * lb), cv(A, d(A, f1), k1 * la)];
        tb.quad(id[0], id[1], id[2], id[3]);
      }
      const rc = [0.5, 0.5, 0.48];
      const rid = [[A, A.e.wallL + T], [B, B.e.wallL + T], [B, -B.e.wallR - T], [A, -A.e.wallR - T]].map(([S, d]) => pb.v(S.x + d * S.nx, S.y + TOP, S.z + d * S.nz, 0, 1, 0, 0, 0, rc[0], rc[1], rc[2]));
      pb.quad(rid[0], rid[1], rid[2], rid[3]);
    }
    // Ceiling light fixtures + engineered tunnel interior architecture (vault ribs, corner haunches,
    // wall pilasters, overhead ventilation ducts, 3D luminaire bays, jet-fan banks & emergency refuge bays)
    for (let s = tn.from + 4, k = 0; s < tn.to - 3; s += 8, k++) {
      path.at(s, a); const e = edgeAt(s), eb = P('emis', a.x, a.z), F = frame(a.x, a.y, a.z, a.tx, a.tz, a.nx, a.nz);
      for (const d of [e.wallL - 1.1, -e.wallR + 1.1]) {
        fq(eb, F, [[-1.4, d - 0.22, H - 0.05], [1.4, d - 0.22, H - 0.05], [1.4, d + 0.22, H - 0.05], [-1.4, d + 0.22, H - 0.05]], [0, 0, -1], null, [1, 0.88, 0.62]);
        const sd = d > 0 ? 1 : -1;
        fq(eb, F, [[-1.4, d + sd * 0.22, H - 0.05], [1.4, d + sd * 0.22, H - 0.05], [1.4, d + sd * 0.22, H - 0.3], [-1.4, d + sd * 0.22, H - 0.3]], [0, -sd, 0], null, [0.9, 0.76, 0.5]);
      }
      if (quality === 'low') continue;
      // Right-handed track frame inside tunnel: a = +N across track, b = -T along track, c = +Y up
      const Fg = frame(a.x, a.y, a.z, a.nx, a.nz, -a.tx, -a.tz);
      const tb = P('tunnel', a.x, a.z);
      const lk = lum({ s });
      const sc = (c, m = 1) => [c[0] * lk * m, c[1] * lk * m, c[2] * lk * m];
      const wl = e.wallL, wr = e.wallR, midT = (wl - wr) * 0.5;
      const RIB_C = [0.21, 0.21, 0.205], HAUNCH_C = [0.17, 0.17, 0.168], PIL_C = [0.18, 0.18, 0.176];
      const DUCT_C = [0.34, 0.36, 0.39], LUM_C = [0.06, 0.065, 0.075], REF_C = [0.46, 0.41, 0.31];

      // 1. Structural transverse concrete ceiling vault rib (offset +4 m between light bays so fixtures sit inside coffers!)
      if (s + 4 < tn.to - 4) {
        path.at(s + 4, t);
        const er = edgeAt(s + 4);
        const Fr = frame(t.x, t.y, t.z, t.nx, t.nz, -t.tx, -t.tz);
        const tbr = P('tunnel', t.x, t.z);
        const rwl = er.wallL, rwr = er.wallR;
        const lkr = lum({ s: s + 4 });
        const scr = (c, m = 1) => [c[0] * lkr * m, c[1] * lkr * m, c[2] * lkr * m];
        // Main overhead transverse reinforced-concrete rib beam spanning wall-to-wall
        fbox(tbr, Fr, -rwr, rwl, -0.26, 0.26, H - 0.38, H + 0.02, scr(RIB_C), 'top');
        // Stepped concrete corner haunch brackets (strictly >= H - 1.10 m, >5.1 m headroom!)
        fbox(tbr, Fr, rwl - 0.52, rwl, -0.28, 0.28, H - 0.72, H - 0.34, scr(HAUNCH_C), 'top');
        fbox(tbr, Fr, rwl - 0.28, rwl, -0.28, 0.28, H - 1.12, H - 0.70, scr(HAUNCH_C), 'top');
        fbox(tbr, Fr, -rwr, -rwr + 0.52, -0.28, 0.28, H - 0.72, H - 0.34, scr(HAUNCH_C), 'top');
        fbox(tbr, Fr, -rwr, -rwr + 0.28, -0.28, 0.28, H - 1.12, H - 0.70, scr(HAUNCH_C), 'top');
        // Flush architectural wall pilasters rising strictly above the 1.12 m barrier height (zero road encroachment!)
        fbox(tbr, Fr, rwl - 0.12, rwl + 0.02, -0.24, 0.24, 1.12, H - 0.34, scr(PIL_C));
        fbox(tbr, Fr, -rwr - 0.02, -rwr + 0.12, -0.24, 0.24, 1.12, H - 0.34, scr(PIL_C));
      }

      // 2. 3D anodized-aluminum recessed ceiling luminaire bay framing each glowing light bar (never occluding it!)
      for (const d of [wl - 1.1, -wr + 1.1]) {
        const sd = d > 0 ? 1 : -1;
        // Ceiling mounting backing plate behind the H - 0.05 diffuser + flanking anodized side rails & end caps
        fbox(tb, Fg, d - 0.36, d + 0.36, -1.62, 1.62, H - 0.042, H + 0.01, sc(LUM_C, 1.1), 'top');
        fbox(tb, Fg, d - 0.36, d - 0.23, -1.62, 1.62, H - 0.16, H - 0.03, sc(LUM_C, 1.1), 'top');
        fbox(tb, Fg, d + 0.23, d + 0.36, -1.62, 1.62, H - 0.16, H - 0.03, sc(LUM_C, 1.1), 'top');
        fbox(tb, Fg, d - 0.24, d + 0.24, -1.62, -1.42, H - 0.16, H - 0.03, sc(LUM_C, 1.1), 'top');
        fbox(tb, Fg, d - 0.24, d + 0.24, 1.42, 1.62, H - 0.16, H - 0.03, sc(LUM_C, 1.1), 'top');
        // Warm specular reflector baffle along inner roadway edge of the lighting bay (ordered a0 < a1!)
        const rx0 = d - sd * 0.38, rx1 = d - sd * 0.26;
        fbox(tb, Fg, Math.min(rx0, rx1), Math.max(rx0, rx1), -1.55, 1.55, H - 0.24, H - 0.12, sc(REF_C, 1.15), 'top');
      }

      // 3. Twin continuous overhead galvanized ventilation ducts & cable raceways running through the ceiling vault
      for (const d of [wl - 2.15, -wr + 2.15]) {
        fbox(tb, Fg, d - 0.26, d + 0.26, -4.02, 4.02, H - 0.34, H - 0.06, sc(DUCT_C), 'top');
        // Galvanized duct joint flange collar at each 8 m bay
        fbox(tb, Fg, d - 0.31, d + 0.31, -0.06, 0.06, H - 0.38, H - 0.02, sc([0.46, 0.48, 0.51]), 'top');
      }

      // 4. Shrouded twin ceiling axial jet-fan banks every 48 m along the tunnel interior (y >= H - 0.84, 5.36 m clear!)
      if (k > 1 && k % 6 === 0 && s < tn.to - 16 && H >= 4.6) {
        const fanY0 = H - 0.82, fanY1 = H - 0.14;
        for (const fa of [midT - 2.25, midT + 2.25]) {
          // Ceiling hanger rods
          for (const fs of [-0.34, 0.34]) {
            fbox(tb, Fg, fa + fs - 0.035, fa + fs + 0.035, -0.78, -0.70, fanY1, H + 0.01, sc(DUCT_C), 'top');
            fbox(tb, Fg, fa + fs - 0.035, fa + fs + 0.035, 0.70, 0.78, fanY1, H + 0.01, sc(DUCT_C), 'top');
          }
          // Octagonal shrouded jet-fan housing, twin galvanized bellmouth collars & recessed dark rotor cavities
          fbox(tb, Fg, fa - 0.36, fa + 0.36, -1.05, 1.05, fanY0 + 0.06, fanY1 - 0.06, sc([0.19, 0.21, 0.24]));
          fbox(tb, Fg, fa - 0.42, fa + 0.42, 0.96, 1.12, fanY0, fanY1, sc([0.44, 0.46, 0.50]));
          fbox(tb, Fg, fa - 0.42, fa + 0.42, -1.12, -0.96, fanY0, fanY1, sc([0.44, 0.46, 0.50]));
          fbox(tb, Fg, fa - 0.29, fa + 0.29, 1.10, 1.14, fanY0 + 0.09, fanY1 - 0.09, [0.015, 0.018, 0.022]);
          fbox(tb, Fg, fa - 0.29, fa + 0.29, -1.14, -1.10, fanY0 + 0.09, fanY1 - 0.09, [0.015, 0.018, 0.022]);
        }
      }

      // 5. Recessed emergency refuge & fire-safety wall bays every 32 m on alternating tunnel walls (strictly y >= 1.16 m!)
      if (k % 4 === 2) {
        const sg = (k % 8 === 2) ? 1 : -1;
        const w = sg > 0 ? wl : wr;
        const nIn = sg > 0 ? w - 0.09 : -w;
        const nOut = sg > 0 ? w + 0.02 : -w + 0.09;
        // Dark steel alcove surround frame + galvanized fire-safety cabinet door
        fbox(tb, Fg, nIn, nOut, -1.05, 1.05, 1.16, 2.52, sc([0.10, 0.11, 0.12]));
        const dIn = sg > 0 ? w - 0.11 : -w + 0.01;
        const dOut = sg > 0 ? w - 0.01 : -w + 0.11;
        fbox(tb, Fg, dIn, dOut, -0.68, 0.68, 1.24, 2.24, sc([0.36, 0.37, 0.39]));
        // Illuminated FIA/tunnel green emergency exit indicator plaque above cabinet
        const exD = sg > 0 ? w - 0.125 : -w + 0.125;
        const exN = [-sg, 0, 0];
        if (sg > 0) {
          fq(eb, Fg, [[exD, -0.46, 2.30], [exD, 0.46, 2.30], [exD, 0.46, 2.50], [exD, -0.46, 2.50]], exN, null, [0.14, 0.92, 0.38]);
        } else {
          fq(eb, Fg, [[exD, 0.46, 2.30], [exD, -0.46, 2.30], [exD, -0.46, 2.50], [exD, 0.46, 2.50]], exN, null, [0.14, 0.92, 0.38]);
        }
      }
    }
    // Engineered architectural tunnel portals (cantilevered ribbed canopy, cheek pilasters, anodized arch fascia,
    // overhead lane/caution LED signal gantry bar & twin ceiling ventilation jet-fan barrels)
    for (const [S, dir] of [[first, -1], [last, 1]]) {
      if (!S) continue;
      const cb = P('concrete', S.x, S.z), pb = P('prop', S.x, S.z), mb = P('pk_metal', S.x, S.z), eb = P('emis', S.x, S.z);
      const wl = S.e.wallL, wr = S.e.wallR;
      const q = (buf, pts, col) => { const id = pts.map(([d, y, u, v]) => buf.v(S.x + d * S.nx + dir * 0.02 * S.tx, S.y + y, S.z + d * S.nz + dir * 0.02 * S.tz, dir * S.tx, 0, dir * S.tz, u, v, col && col[0], col && col[1], col && col[2])); buf.quad(id[0], id[1], id[2], id[3]); };
      q(cb, [[wl + T, H, 0, 0.1], [-wr - T, H, (wl + wr + 2 * T) / 16, 0.1], [-wr - T, TOP, (wl + wr + 2 * T) / 16, 0.55], [wl + T, TOP, 0, 0.55]]);
      for (const sg of [1, -1]) { const w = sg > 0 ? wl : wr, y0 = outY(S, sg * (w + T + 0.6)); q(cb, [[sg * w, y0, 0, y0 / 3.2], [sg * (w + T), y0, T / 16, y0 / 3.2], [sg * (w + T), H, T / 16, H / 3.2], [sg * w, H, 0, H / 3.2]]); }
      if (quality === 'low') {
        q(pb, [[wl + 0.02, H - 0.35, 0, 0], [-wr - 0.02, H - 0.35, 0, 0], [-wr - 0.02, H + 0.02, 0, 0], [wl + 0.02, H + 0.02, 0, 0]], [0.78, 0.76, 0.7]);
        continue;
      }
      // Right-handed local portal frame for BOTH entry (dir=-1) & exit (dir=+1):
      // a = -dir * N across track, b = dir * T outward from tunnel mouth, c = +Y up (always right-handed!)
      const Fp = frame(S.x, S.y, S.z, -dir * S.nx, -dir * S.nz, dir * S.tx, dir * S.tz);
      const wlP = dir < 0 ? wl : wr, wrP = dir < 0 ? wr : wl;
      const CONC_L = [0.68, 0.67, 0.64], CONC_M = [0.54, 0.54, 0.52], CONC_D = [0.36, 0.36, 0.35];
      const ANOD_P = [0.14, 0.15, 0.17], GALV_P = [0.58, 0.61, 0.65], YEL_P = [0.88, 0.66, 0.08];
      const pL = wlP + T + 0.42, pR = -wrP - T - 0.42;
      const midP = (wlP - wrP) * 0.5;

      // Stepped architectural cheek pilasters flanking left & right portal mouths (strictly outside [-wrP, wlP] road!)
      for (const sg of [1, -1]) {
        const wIn = sg > 0 ? wlP : -wrP;
        const wOut = sg > 0 ? pL : pR;
        const a0 = Math.min(wIn, wOut), a1 = Math.max(wIn, wOut);
        const yBot = outY(S, -dir * sg * ((sg > 0 ? wlP : wrP) + T + 0.6));
        fbox(pb, Fp, a0, a1, -0.05, 0.92, yBot, TOP + 0.24, CONC_M);
        // Chamfered outer pilaster buttress cap & horizontal shadow reveal grooves
        fbox(pb, Fp, sg > 0 ? wlP + 0.25 : pR, sg > 0 ? pL + 0.18 : -wrP - 0.25, 0.12, 1.18, yBot, TOP + 0.36, CONC_L);
        for (let ry = 1.2; ry < H; ry += 1.35) {
          fbox(pb, Fp, a0, a1, 0.88, 0.96, ry - 0.05, ry + 0.05, CONC_D);
        }
        // High-visibility tunnel mouth corner safety chevron collar (strictly outside clear roadway)
        const cIn = sg > 0 ? wlP + 0.02 : -wrP - 0.48;
        const cOut = sg > 0 ? wlP + 0.48 : -wrP - 0.02;
        for (let sy = 0.20, idx = 0; sy < 1.55; sy += 0.28, idx++) {
          fbox(pb, Fp, cIn, cOut, 0.91, 0.98, sy, sy + 0.24, idx % 2 === 0 ? YEL_P : ANOD_P);
        }
      }

      // Cantilevered architectural concrete hood canopy & sculpted vertical structural sun-shade fins
      fbox(pb, Fp, pR - 0.18, pL + 0.18, -0.08, 1.72, H + 0.22, TOP + 0.22, CONC_L);
      // Darker recessed underside canopy soffit & extruded anodized aluminum roof drip coping
      fbox(pb, Fp, -wrP - 0.04, wlP + 0.04, 0.02, 1.66, H + 0.14, H + 0.24, CONC_D);
      fbox(mb, Fp, pR - 0.24, pL + 0.24, -0.12, 1.82, TOP + 0.22, TOP + 0.42, ANOD_P);
      fbox(mb, Fp, pR - 0.24, pL + 0.24, 1.78, 1.88, TOP + 0.32, TOP + 0.44, GALV_P);
      // Sculpted vertical concrete structural rib fins stepping across the cantilevered canopy face
      const nRibs = Math.max(4, Math.round((wlP + wrP) / 2.2));
      for (let ri = 0; ri <= nRibs; ri++) {
        const ra = -wrP + (ri / nRibs) * (wlP + wrP);
        fbox(pb, Fp, ra - 0.11, ra + 0.11, 1.52, 1.92, H + 0.16, TOP + 0.22, CONC_M);
      }

      // Recessed dark anodized steel portal arch fascia collar lining the exact clearance mouth (H - 0.28..H + 0.16)
      fbox(mb, Fp, -wrP - 0.08, wlP + 0.08, -0.22, 0.42, H - 0.26, H + 0.16, ANOD_P);
      // Brushed-aluminum horizontal clearance-height datum strip along the arch brow
      fbox(mb, Fp, -wrP + 0.06, wlP - 0.06, 0.40, 0.48, H - 0.22, H - 0.10, GALV_P);

      // Overhead FIA Tunnel-Entry Digital Lane & Caution LED Signal Gantry Bar across canopy brow
      const sigB = 1.88;
      fbox(mb, Fp, -wrP + 0.4, wlP - 0.4, 1.62, sigB, H + 0.28, H + 0.44, GALV_P);
      // Twin lane-status green indicator pods + twin outer amber caution warning pods
      const laneOff = Math.min(3.4, (wlP + wrP) * 0.24);
      for (const la of [midP - laneOff, midP + laneOff]) {
        fbox(mb, Fp, la - 0.62, la + 0.62, sigB - 0.06, sigB + 0.22, H - 0.18, H + 0.56, ANOD_P);
        // Sun visor hood
        fbox(mb, Fp, la - 0.64, la + 0.64, sigB + 0.18, sigB + 0.44, H + 0.48, H + 0.56, ANOD_P);
        // Optical green lane-open chevron bars
        fbox(pb, Fp, la - 0.52, la + 0.52, sigB + 0.20, sigB + 0.24, H - 0.10, H + 0.46, [0.02, 0.025, 0.03]);
        fq(eb, Fp, [[la + 0.34, sigB + 0.25, H + 0.10], [la - 0.34, sigB + 0.25, H + 0.10], [la - 0.34, sigB + 0.25, H + 0.28], [la + 0.34, sigB + 0.25, H + 0.28]], [0, 1, 0], null, [0.18, 0.94, 0.36]);
      }
      for (const ca of [-wrP + 0.95, wlP - 0.95]) {
        fbox(mb, Fp, ca - 0.32, ca + 0.32, sigB - 0.04, sigB + 0.20, H - 0.04, H + 0.48, ANOD_P);
        fq(eb, Fp, [[ca + 0.20, sigB + 0.22, H + 0.08], [ca - 0.20, sigB + 0.22, H + 0.08], [ca - 0.20, sigB + 0.22, H + 0.36], [ca + 0.20, sigB + 0.22, H + 0.36]], [0, 1, 0], null, [0.98, 0.68, 0.10]);
      }

      // Twin ceiling-hung tunnel ventilation jet-fan barrels tucked just inside the vault (b = -3.4..-1.3 m, y >= H - 0.85)
      if (H >= 4.6) {
        const fanY0 = H - 0.82, fanY1 = H - 0.14;
        for (const fa of [midP - 2.3, midP + 2.3]) {
          // Galvanized steel ceiling trapeze hangers
          for (const fs of [-0.36, 0.36]) {
            fbox(mb, Fp, fa + fs - 0.04, fa + fs + 0.04, -2.9, -2.8, fanY1, H + 0.02, GALV_P);
            fbox(mb, Fp, fa + fs - 0.04, fa + fs + 0.04, -1.8, -1.7, fanY1, H + 0.02, GALV_P);
          }
          // Octagonal-profiled shrouded jet-fan housing + intake bellmouth flange + dark rotor cavity
          fbox(mb, Fp, fa - 0.36, fa + 0.36, -3.3, -1.35, fanY0 + 0.06, fanY1 - 0.06, [0.32, 0.35, 0.38]);
          fbox(mb, Fp, fa - 0.42, fa + 0.42, -1.42, -1.28, fanY0, fanY1, GALV_P);
          fbox(pb, Fp, fa - 0.30, fa + 0.30, -1.30, -1.26, fanY0 + 0.08, fanY1 - 0.08, [0.02, 0.022, 0.026]);
        }
      }
    }
  }

  // ------------------------------------------------------------------ floodlights (night / dynamic night sky)
  // Always populate sLayout.floodlights (SP = 36 m, phase 0 matching road.js pool cosine) so procedural
  // floodlight masts can activate on any circuit when ?sky=night or sky.nightFactor > 0.
  let glow = null;
  {
    const pos = [], SP = 36, eb = () => P('emis', a.x, a.z);
    const nativeNight = !!(scn.night || scn.dusk);
    for (let k = 0; k * SP < L - SP * 0.5; k++) {
      const s = k * SP, sg = k % 2 ? 1 : -1, side = sg > 0 ? 0 : 1, i = Math.round(s / path.ds) % path.n;
      if (path.bridgeMask[i] || scn.inTunnel(s, 10)) continue;
      const inPit = path.pit.zoneLen > 0 && path.pit.inZone(s) && path.pit.sign === sg;
      const pb = plan.pitBuilding;
      const pitOff = inPit && pb ? path.wrap(s - path.pit.entryS) : -1;
      // Skip masts straddling the pit building gable end walls so stanchions never overhang the roof edge.
      if (inPit && pb && ((pitOff >= pb.o0 - 1.5 && pitOff < pb.o0 + 1.2) || (pitOff > pb.o1 - 1.2 && pitOff <= pb.o1 + 1.5))) continue;
      const eAtS = inPit ? edgeAt(s) : null;
      const roofMount = !!(inPit && pb && eAtS.pitLaneD !== null && pitOff >= pb.o0 + 1.2 && pitOff <= pb.o1 - 1.2);
      const wallD = wallAt(s, sg);
      let w = wallD + (roofMount ? 1.0 : (plan.occ[side][i] === 1 ? 1.55 : 1.45));
      let F = trackFrame(s, sg * w, sg);
      let gY = groundY(F.ox, F.oz);
      const cliffDrop = a.y - gY;
      // On steep cliffside retaining walls (e.g. Monaco hillside streets), bolt the mast base onto
      // the retaining parapet ledge behind the catch fence instead of overhanging the drop-off.
      if (!roofMount && cliffDrop > 4.5) {
        const isTecWall = !!(path.walls && Math.abs(path.kk[i]) > 0.032 && path.kk[i] * sg < 0 && !scn.inTunnel(s, 12));
        w = wallD + (isTecWall ? 1.28 : 0.78);
        F = trackFrame(s, sg * w, sg);
        gY = groundY(F.ox, F.oz);
      }
      const oy = roofMount ? (a.y + 10.14) : (cliffDrop > 4.5 ? a.y : Math.min(a.y + 2.4, Math.max(a.y, gY)));
      const zx = sg * a.nx, zz = sg * a.nz;
      const zl = Math.hypot(zx, zz) || 1;
      const nzx = zx / zl, nzz = zz / zl;
      const cz = roofMount ? -2.95 : -2.85;
      const lh = roofMount ? 6.85 : 15.15;
      const lampPos = [F.ox + nzx * cz, oy + lh - 0.15, F.oz + nzz * cz];
      sLayout.floodlights.push({
        s, sg, roofMount,
        matrix: [nzz, 0, -nzx, 0, 0, 1, 0, 0, nzx, 0, nzz, 0, F.ox, oy, F.oz, 1],
        lampPos,
        seed: (k * 0.6180339887) % 1,
      });

      if (nativeNight) {
        const H = roofMount ? 17 : 15, buf = P('prop', a.x, a.z);
        const gy = Math.min(0, gY - a.y) - 0.5;
        recCat('floodlights', buf, () => {
          if (!roofMount) fbox(buf, F, -0.16, 0.16, -0.16, 0.16, gy, H, STEEL, 'top bottom');
          fbox(buf, F, -1.7, 1.7, -1.5, -0.2, H - 0.1, H + 0.25, [0.12, 0.12, 0.13], 'bottom');
          fbox(buf, F, -0.1, 0.1, -1.2, 0.1, H - 0.4, H - 0.2, STEEL);
        });
        const e2 = eb();
        recCat('floodlights', e2, () => {
          fq(e2, F, [[-1.6, -1.45, H - 0.11], [1.6, -1.45, H - 0.11], [1.6, -0.25, H - 0.11], [-1.6, -0.25, H - 0.11]], [0, 0, -1], null, [1, 0.97, 0.9]);
          fq(e2, F, [[-1.6, -1.52, H - 0.1], [1.6, -1.52, H - 0.1], [1.6, -1.52, H + 0.2], [-1.6, -1.52, H + 0.2]], [0, -1, 0], null, [1, 0.97, 0.9]);
        });
        pos.push(lampPos[0], lampPos[1], lampPos[2]);
      }
    }
    if (nativeNight && pos.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeBoundingSphere();
      const m = new THREE.PointsMaterial({ map: ctx.tex.glow, size: quality === 'low' ? 16 : 23, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xfff1d8, fog: false, opacity: 0.85 });
      glow = new THREE.Points(g, m); glow.name = 'floodGlow'; glow.renderOrder = 6; glow.frustumCulled = false;
      group.add(glow); disposables.push(g, m);
    }
  }

  // Finalize per-category legacy mesh stripping metadata (exact barriers.js schema for props.js)
  for (const [cat, byBuf] of Object.entries(legByCat)) {
    const out = [];
    for (const { buf, ranges } of byBuf.values()) {
      if (!ranges.length || !buf.idx.length) continue;
      const fi = buf.idx[ranges[0][0]];
      out.push({
        key: buf.key,
        v0: [buf.pos[0], buf.pos[1], buf.pos[2]],
        firstIdx: fi,
        vFirst: [buf.pos[fi * 3], buf.pos[fi * 3 + 1], buf.pos[fi * 3 + 2]],
        ranges,
      });
    }
    leg[cat] = out;
  }

  return { setStartLights, dispose() { for (const d of disposables) d.dispose(); }, dyn };
}
