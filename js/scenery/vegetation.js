// Trees: alpha-tested crossed cards with painted canopies, instanced per 400 m tile so three.js culls them by
// frustum. One texture atlas (broadleaf, gum, conifer, palm). Owner: track_builder.
import * as THREE from 'three';
import { mulberry, fbm } from './batch.js';
import { canvas, maskedTex } from './textures.js';

const KINDS = { broadleaf: 0, gum: 1, conifer: 2, palm: 3 };
const SIZE = {   // [hMin, hMax, width/height]
  broadleaf: [8, 15, 0.92], gum: [12, 21, 0.72], conifer: [11, 21, 0.46], palm: [8, 13, 0.62],
};

export function treeTexture(quality, aniso = 4) {
  const C = 512, W = C * 4, col = canvas(W, C), al = canvas(W, C), g = col.getContext('2d'), a = al.getContext('2d');
  const r = mulberry(4242);
  g.fillStyle = '#1f3318'; g.fillRect(0, 0, W, C); a.fillStyle = '#000'; a.fillRect(0, 0, W, C);
  const k = C / 512;
  const blob = (x, y, rad, color) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill(); a.fillStyle = '#fff'; a.beginPath(); a.arc(x, y, rad * 0.92, 0, 6.2832); a.fill(); };
  const hsl = (h, s, l) => `hsl(${h | 0},${s | 0}%,${Math.max(4, Math.min(90, l)) | 0}%)`;
  const trunk = (x0, yb, yt, wb, wt, color) => {
    for (const c of [g, a]) { c.fillStyle = c === g ? color : '#fff'; c.beginPath(); c.moveTo(x0 - wb, yb); c.lineTo(x0 - wt, yt); c.lineTo(x0 + wt, yt); c.lineTo(x0 + wb, yb); c.closePath(); c.fill(); }
    const gr = g.createLinearGradient(x0 - wb, 0, x0 + wb, 0); gr.addColorStop(0, 'rgba(0,0,0,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x0 - wb, yb); g.lineTo(x0 - wt, yt); g.lineTo(x0 + wt, yt); g.lineTo(x0 + wb, yb); g.closePath(); g.fill();
  };
  // canopy made of clumps; each clump is shaded from its own top to bottom, lower clumps are darker
  const canopy = (ox, clumps, hue, sat, light, leaf) => {
    const blobs = [];
    for (const [cx, cy, rx, ry] of clumps) {
      const count = Math.round(rx * ry / (leaf * leaf) * 2.6);
      for (let i = 0; i < count; i++) {
        const an = r() * 6.2832, q = Math.sqrt(r()), dx = Math.cos(an) * q, dy = Math.sin(an) * q;
        const up = -dy * 0.5 + 0.5, hgt = 1 - (cy + dy * ry) / 512;
        blobs.push({ x: ox + (cx + dx * rx) * k, y: (cy + dy * ry) * k, rad: leaf * (0.7 + r() * 0.7) * k, l: light * (0.30 + 0.58 * up + 0.36 * hgt) + (r() - 0.5) * 6, h: hue + (r() - 0.5) * 16, z: up + r() * 0.6 + q * 0.2 });
      }
    }
    blobs.sort((p, q) => p.z - q.z);
    for (const b of blobs) blob(b.x, b.y, b.rad, hsl(b.h, sat + (r() - 0.5) * 10, b.l));
  };
  // 0 broadleaf
  trunk(256 * k, 512 * k, 250 * k, 15 * k, 8 * k, '#4a3626');
  canopy(0, [[256, 215, 150, 120], [150, 250, 95, 85], [362, 250, 95, 85], [256, 130, 120, 95], [185, 320, 75, 55], [330, 320, 75, 55], [256, 290, 110, 70]], 96, 40, 28, 8.5);
  // 1 gum: tall pale trunk, open crown
  trunk(C + 256 * k, 512 * k, 150 * k, 11 * k, 5 * k, '#b0a48f');
  canopy(C, [[256, 120, 105, 80], [170, 185, 70, 55], [345, 180, 75, 58], [230, 255, 60, 42], [320, 265, 50, 36], [256, 70, 70, 45]], 84, 27, 30, 7.5);
  // 2 conifer: layered tiers
  trunk(2 * C + 256 * k, 512 * k, 380 * k, 9 * k, 6 * k, '#3d2c1f');
  { const tiers = []; for (let i = 0; i < 9; i++) { const t = i / 8, y = 440 - t * 400, w = 118 * (1 - t * 0.9) + 8; tiers.push([256, y, w, 34 - t * 12]); } canopy(2 * C, tiers, 138, 30, 19, 6.5); }
  // 3 palm: slender trunk and a crown of fronds
  { const x0 = 3 * C + 256 * k;
    for (const c of [g, a]) { c.strokeStyle = c === g ? '#8a7558' : '#fff'; c.lineWidth = 13 * k; c.lineCap = 'round'; c.beginPath(); c.moveTo(x0 - 14 * k, 512 * k); c.quadraticCurveTo(x0 - 16 * k, 300 * k, x0, 150 * k); c.stroke(); }
    for (let i = 0; i < 13; i++) {
      const an = -Math.PI * (i + 0.5) / 13, len = (185 + r() * 40) * k, droop = (0.5 + Math.abs(Math.cos(an)) * 0.9) * 90 * k;
      const ex = x0 + Math.cos(an) * len, ey = 150 * k + Math.sin(an) * len * 0.55 + droop, mx = x0 + Math.cos(an) * len * 0.55, my = 150 * k + Math.sin(an) * len * 0.75;
      const L = 20 + r() * 14;
      for (const c of [g, a]) {
        c.strokeStyle = c === g ? hsl(92 + r() * 12, 40, L) : '#fff'; c.lineWidth = 5 * k; c.beginPath(); c.moveTo(x0, 150 * k); c.quadraticCurveTo(mx, my, ex, ey); c.stroke();
        c.lineWidth = 2.6 * k;
        for (let q = 0.12; q < 1; q += 0.045) {
          const u = 1 - q, bx = u * u * x0 + 2 * u * q * mx + q * q * ex, by = u * u * 150 * k + 2 * u * q * my + q * q * ey, fl = 30 * k * Math.sin(q * 3.0 + 0.2);
          c.strokeStyle = c === g ? hsl(92 + r() * 14, 42, L + (r() - 0.3) * 12) : '#fff';
          c.beginPath(); c.moveTo(bx, by); c.lineTo(bx - Math.sin(an) * 6 * k - 3 * k, by + fl); c.stroke();
        }
      }
    }
    blob(x0, 152 * k, 13 * k, '#5d4a30');
  }
  return maskedTex(col, al, { aniso, repeat: false });
}

function patch(mat) {
  mat.onBeforeCompile = sh => {
    // cards are lit by their own (mostly upward) normal on both faces, otherwise back faces go black
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifndef FLAT_SHADED\n normal = normalize(vNormal);\n#endif');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCell;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv.x = (uv.x + aCell) * 0.25;\n#endif')
      // the horizontal canopy card only exists for cameras looking down on the tree; edge-on it would be a slab
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        if (normal.y > 0.99) {
          vec3 tw = (modelMatrix * instanceMatrix * vec4(0.0, position.y, 0.0, 1.0)).xyz, tv = cameraPosition - tw;
          transformed.xz *= smoothstep(0.2, 0.46, tv.y / max(1.0, length(tv))) * (aCell > 1.5 ? 0.0 : 1.0);
        }
        #endif`);
  };
  return mat;
}

// ctx: { path, scn, terrain, quality, group, plan, blocked?(x,z) }
export function buildVegetation(ctx) {
  const { path, scn, terrain, quality, group, plan } = ctx;
  const asked = scn.placeTrees || [];
  const cfg = scn.trees && scn.trees.density > 0 ? scn.trees : asked.length ? { density: 0, kinds: ['broadleaf'] } : null;
  if (!cfg) return { update() {}, dispose() {}, count: 0 };
  const rand = mulberry(scn.seed * 3 + 11), t = {}, pr = {};
  const budget = quality === 'low' ? 7000 : quality === 'med' ? 13000 : 24000;
  const TILE = quality === 'low' ? 800 : 400, tiles = new Map(), trees = [];
  const smooth = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
  const standHit = (x, z) => {
    for (const s of plan.stands) { const ex = x - s.x, ez = z - s.z, al = ex * s.tx + ez * s.tz, b = ex * s.bx + ez * s.bz; if (Math.abs(al) < s.len / 2 + 5 && b > -4 && b < s.depth + 6) return true; }
    return false;
  };
  // Terrain excludes bridgeMask samples so ground follows the lower track; exclude trees under overhead bridge decks separately
  const bridgeZones = [];
  if (path?.bridgeMask) {
    const n = path.n, ds = path.ds, seen = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!path.bridgeMask[i]) continue;
      for (let off = -3; off <= 3; off++) {
        const j = (i + off + n) % n;
        if (seen[j]) continue;
        seen[j] = 1;
        bridgeZones.push({
          x: path.px[j], z: path.pz[j],
          tx: Math.sin(path.hh[j]), tz: Math.cos(path.hh[j]),
          wl: path.lay?.wall?.[0]?.[j] || 10, wr: path.lay?.wall?.[1]?.[j] || 10,
          ds,
        });
      }
    }
  }
  const underBridge = (x, z, pad = 9.0) => {
    for (let k = 0; k < bridgeZones.length; k++) {
      const b = bridgeZones[k];
      const ex = x - b.x, ez = z - b.z;
      const al = ex * b.tx + ez * b.tz;
      if (Math.abs(al) > b.ds * 1.15 + pad * 0.5) continue;
      const lat = ex * b.tz - ez * b.tx;
      if (lat > 0 ? lat < b.wl + pad : -lat < b.wr + pad) return true;
    }
    return false;
  };
  const pit = path.pit;
  const add = (x, z, minDist, kindName, scale = 1) => {
    if (underBridge(x, z, 9.0)) return false;
    terrain.sample(x, z, t);
    if (t.dist < minDist) return false;
    if (scn.water && scn.water(x, z, t.dist) > 0.02) return false;
    if (ctx.blocked && ctx.blocked(x, z)) return false;
    if (t.dist < 60) {
      if (standHit(x, z)) return false;
      if (pit.zoneLen > 0) { path.project(x, z, undefined, pr); if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < 45) return false; }
    }
    let kind = kindName || cfg.kinds[Math.floor(rand() * cfg.kinds.length)];
    if (scn.id === 'zandvoort' && kind === 'palm') kind = 'broadleaf';
    const sz = SIZE[kind];
    const h = (sz[0] + rand() * (sz[1] - sz[0])) * scale, w = h * sz[2] * (0.9 + rand() * 0.25);
    const tone = (0.62 + rand() * 0.3) * (0.82 + 0.36 * fbm(x / 90, z / 90, 2, scn.seed + 40)), nightK = scn.night ? 1 - 0.86 * smooth((t.dist - 6) / 90) : 1;
    trees.push({ x, y: t.y - 0.25, z, h, w, rot: rand() * Math.PI, cell: KINDS[kind], kind, dist: t.dist, scale, c: [tone * (0.94 + rand() * 0.12) * nightK, tone * nightK, tone * (0.9 + rand() * 0.12) * nightK] });
    return true;
  };
  // trees a place module asked for, exactly where it asked (still never inside the walls, under bridges, in water, or inside buildings/reserves)
  for (const q of asked) {
    if (underBridge(q.x, q.z, 9.0)) continue;
    terrain.sample(q.x, q.z, t);
    if (t.dist < 4 || (scn.water && scn.water(q.x, q.z, t.dist) > 0.02) || standHit(q.x, q.z) || (ctx.blocked && ctx.blocked(q.x, q.z))) continue;
    let kind = KINDS[q.kind] !== undefined ? q.kind : cfg.kinds[Math.floor(rand() * cfg.kinds.length)];
    if (scn.id === 'zandvoort' && kind === 'palm') kind = 'broadleaf';
    const sz = SIZE[kind];
    const qScale = q.scale || 1;
    const h = (sz[0] + rand() * (sz[1] - sz[0])) * qScale, w = h * sz[2] * (0.9 + rand() * 0.25);
    const tone = (0.62 + rand() * 0.3) * (0.82 + 0.36 * fbm(q.x / 90, q.z / 90, 2, scn.seed + 40)), nightK = scn.night ? 1 - 0.86 * smooth((t.dist - 6) / 90) : 1;
    trees.push({ x: q.x, y: t.y - 0.25, z: q.z, h, w, rot: rand() * Math.PI, cell: KINDS[kind], kind, dist: t.dist, scale: qScale, c: [tone * (0.94 + rand() * 0.12) * nightK, tone * nightK, tone * (0.9 + rand() * 0.12) * nightK] });
  }
  const placed = trees.length;
  // tree lines behind the barriers
  if (cfg.density > 0 && scn.curtain > 0) {
    const step = 9 / Math.max(0.35, scn.curtain);
    for (const sg of [1, -1]) {
      const side = sg > 0 ? 0 : 1;
      for (const [off, jit] of [[12, 7], [24, 10], [38, 12]]) {
        for (let s = rand() * step; s < path.length; s += step * (0.7 + rand() * 0.6)) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i]) continue;
          const d = path.lay.wall[side][i] + off + rand() * jit;
          if (path.freeRaw[side][i] < d + 6) continue;
          if (fbm(path.px[i] / 170 + 3, path.pz[i] / 170 - 8, 2, scn.seed + side) < 0.36 * (1.6 - scn.curtain)) continue;   // clearings
          const p = path.toWorld(s, sg * d, pr);
          if (scn.treeMask && scn.treeMask(p.x, p.z) === 0) continue;      // a place keeps this ground open (sight line to a landmark)
          add(p.x, p.z, 8.5);
        }
      }
    }
  }
  // scatter over the whole terrain, denser near the track
  if (cfg.density > 0) {
    const G = quality === 'low' ? 17 : 11, x0 = terrain.x0, z0 = terrain.z0, nx = Math.ceil((terrain.x1 - x0) / G), nz = Math.ceil((terrain.z1 - z0) / G);
    const cand = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + (i + rand()) * G, z = z0 + (j + rand()) * G;
      const m = scn.treeMask ? scn.treeMask(x, z) : 1;
      if (rand() > m * (0.55 + 0.45 * cfg.density)) continue;
      terrain.sample(x, z, t);
      if (t.dist < 10) continue;
      // full density beside the track, thinning with distance (trees get bigger there so the canopy still closes)
      cand.push(x, z, rand(), t.dist < 140 ? 1 : Math.max(0.1, Math.pow(140 / t.dist, 1.15)));
    }
    const room = Math.max(0, budget - (trees.length - placed));
    let lo = 0, hi = 1;
    for (let it = 0; it < 18; it++) { const k = (lo + hi) / 2; let sum = 0; for (let q = 3; q < cand.length; q += 4) sum += Math.min(1, cand[q] * k * 4); if (sum > room) hi = k; else lo = k; }
    for (let q = 0; q < cand.length; q += 4) {
      const p = Math.min(1, cand[q + 3] * lo * 4);
      if (cand[q + 2] > p) continue;
      add(cand[q], cand[q + 1], 10, null, 1 + Math.min(0.6, (1 - p) * 0.7));
    }
  }
  // Step-0 & per-circuit layered understory: street planters, tropical banana/fern banks,
  // desert agave/oleander/scrub pockets, and parkland/woodland mid-story shrub walls closing
  // bare ground & horizon voids under trunks. Spa is untouched.
  const extraBushes = [];
  if (scn.id !== 'spa' && path && terrain) {
    const bRand = mulberry((scn.seed || 7) * 17 + 211);
    const aBuf = {};
    const canBush = (x, z, minClear = 1.6) => {
      if (underBridge(x, z, 4.5)) return null;
      terrain.sample(x, z, t);
      if (t.dist < minClear) return null;
      if (scn.water && scn.water(x, z, t.dist) > 0.02) return null;
      if (ctx.blocked && ctx.blocked(x, z)) return null;
      if (standHit(x, z)) return null;
      if (pit && pit.zoneLen > 0) {
        path.project(x, z, undefined, pr);
        if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < 38) return null;
      }
      return { y: t.y, dist: t.dist };
    };
    const BUSH_BASE_R = {
      bush_tropical_fern: 1.67,
      bush_banana: 2.48,
      bush_understory_lush: 2.40,
      bush_planter_bed: 0.95,
      bush_bamboo: 2.78,
      bush_hawthorn: 1.92,
      bush_oleander: 1.77,
      bush_agave: 1.63,
      bush_desert_scrub: 1.63,
      bush_woodland_a: 1.51,
      bush_woodland_b: 1.23,
      bush_scrub: 1.18,
    };
    const pushBush = (x, y, z, dist, sp, sy, sxy, rot, tone, prio) => {
      path.project(x, z, undefined, pr);
      const side = pr.d >= 0 ? 0 : 1;
      const idx = Math.round(pr.s / path.ds) % path.n;
      const wallD = path.lay?.wall?.[side]?.[idx] || 14;
      const clear = Math.abs(pr.d) - wallD;
      if (clear < 0.65) return;
      const baseR = BUSH_BASE_R[sp] || 1.65;
      const maxR = clear - 0.22;
      let cSxy = sxy;
      let cSy = sy;
      if (baseR * cSxy > maxR) {
        cSxy = Math.max(0.35, maxR / baseR);
        cSy = Math.min(cSy, cSxy * 1.15);
      }
      extraBushes.push({
        x, y, z, sp, sy: cSy, sxy: cSxy,
        rot,
        tiltX: (bRand() - 0.5) * 0.05,
        tiltZ: (bRand() - 0.5) * 0.05,
        cr: tone * (0.93 + bRand() * 0.14),
        cg: tone * (0.96 + bRand() * 0.10),
        cb: tone * (0.89 + bRand() * 0.14),
        prio,
        dist,
      });
    };
    const id = scn.id;

    // 1. Aligned boulevard planter / hedge runs on street & night-city circuits
    const isStreetPlanter = id === 'marina-bay' || id === 'las-vegas' || id === 'jeddah'
      || id === 'baku' || id === 'madring' || id === 'monaco' || scn.setting === 'street' || scn.setting === 'city-night';
    if (isStreetPlanter) {
      const pStep = 8.4;
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5.0; s < path.length; s += pStep * (0.85 + bRand() * 0.30)) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          path.at(s, aBuf);
          const tangRot = Math.atan2(-aBuf.tz, aBuf.tx);
          for (const off of [2.1, 3.8, 6.2]) {
            const d = wall + off;
            if (freeMax < d + 1.4) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 1.5);
            if (!hit) continue;
            const sy = 0.88 + bRand() * 0.32;
            const sxy = 0.92 + bRand() * 0.24;
            pushBush(p.x, hit.y - 0.04, p.z, hit.dist, 'bush_planter_bed', sy, sxy, tangRot, 0.88 + bRand() * 0.22, 0.04 + bRand() * 0.34);
            break;
          }
        }
      }
    }

    // 2. Circuit-tailored Batch 1 mid-story understory & desert/tropical accent layers
    if (id === 'marina-bay') {
      // Tropical banana clumps + lush fern banks filling street edges & park bays under rain trees
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 8; s < path.length; s += 9.5 + bRand() * 5.5) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [4.2, 8.5, 14.5]) {
            const d = wall + off + bRand() * 2.5;
            if (freeMax < d + 2.0) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const isBanana = bRand() < 0.42;
            const sy = isBanana ? (0.85 + bRand() * 0.42) : (0.90 + bRand() * 0.45);
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, isBanana ? 'bush_banana' : 'bush_tropical_fern', sy, sy * (0.90 + bRand() * 0.24), bRand() * Math.PI * 2, 0.86 + bRand() * 0.26, 0.06 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'las-vegas') {
      // Sculptural Strip xeriscape agave rosettes + resort oleander beds
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 7; s < path.length; s += 9.0 + bRand() * 5.0) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.5, 7.2, 12.5]) {
            const d = wall + off + bRand() * 2.2;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.0);
            if (!hit) continue;
            const isOle = bRand() < 0.45;
            const sy = isOle ? (0.82 + bRand() * 0.42) : (0.90 + bRand() * 0.44);
            pushBush(p.x, hit.y - 0.06, p.z, hit.dist, isOle ? 'bush_oleander' : 'bush_agave', sy, sy * (0.92 + bRand() * 0.24), bRand() * Math.PI * 2, 0.88 + bRand() * 0.24, 0.06 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'jeddah') {
      // Red Sea Corniche flowering oleander hedges + rocky coastal desert scrub
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 8; s < path.length; s += 9.5 + bRand() * 5.5) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [4.2, 8.8, 15.0]) {
            const d = wall + off + bRand() * 2.8;
            if (freeMax < d + 2.0) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const isScrub = off > 8 && bRand() < 0.50;
            const sy = isScrub ? (0.85 + bRand() * 0.45) : (0.85 + bRand() * 0.42);
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, isScrub ? 'bush_desert_scrub' : 'bush_oleander', sy, sy * (0.92 + bRand() * 0.26), bRand() * Math.PI * 2, 0.86 + bRand() * 0.26, 0.06 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'sakhir' || id === 'lusail' || id === 'yas-marina' || scn.setting === 'desert') {
      // Gulf desert & marina circuits: irrigated oleander & agave beds along landscaped avenues + organic dry desert scrub mounds
      const stepG = id === 'yas-marina' ? 7.6 : 8.8;
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 7; s < path.length; s += stepG + bRand() * 4.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + (id === 'yas-marina' ? 3.2 : 4.0) + bRand() * 15.0;
          if (freeMax < d + 2.4) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.8);
          if (!hit) continue;
          const band = fbm(p.x / 180 + 2.5, p.z / 180 - 1.8, 2, (scn.seed || 7) + 73);
          let sp = 'bush_desert_scrub';
          if ((id === 'yas-marina' && d < wall + 13) || (band > 0.44 && d < wall + 12)) {
            sp = bRand() < 0.62 ? 'bush_oleander' : 'bush_agave';
          }
          const sy = sp === 'bush_desert_scrub' ? (0.78 + bRand() * 0.54) : (0.86 + bRand() * 0.44);
          pushBush(p.x, hit.y - 0.08, p.z, hit.dist, sp, sy, sy * (0.90 + bRand() * 0.30), bRand() * Math.PI * 2, 0.86 + bRand() * 0.26, 0.05 + bRand() * 0.38);
        }
      }
    } else if (id === 'miami') {
      // South Florida Hard Rock Stadium campus: dense tropical fern banks, banana clumps & flowering oleander closing fence-line lawn voids
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5; s < path.length; s += 6.8 + bRand() * 4.2) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [2.6, 6.2, 11.5]) {
            const d = wall + off + bRand() * 2.2;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 1.9);
            if (!hit) continue;
            const r = bRand();
            const sp = r < 0.48 ? 'bush_tropical_fern' : r < 0.78 ? 'bush_banana' : 'bush_oleander';
            const sy = sp === 'bush_banana' ? (0.90 + bRand() * 0.46) : (0.88 + bRand() * 0.46);
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, sp, sy, sy * (0.92 + bRand() * 0.28), bRand() * Math.PI * 2, 0.88 + bRand() * 0.24, 0.04 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'baku' || id === 'madring' || id === 'monaco') {
      // Mediterranean / Riviera / Caspian boulevard flowering oleander & park shrub beds tucked behind sidewalk planters
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 7; s < path.length; s += 8.6 + bRand() * 5.0) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.8, 7.6, 13.0]) {
            const d = wall + off + bRand() * 2.4;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.0);
            if (!hit) continue;
            const sec = id === 'baku' ? 'bush_understory_lush' : 'bush_scrub';
            const useOle = bRand() < 0.64;
            const sy = 0.84 + bRand() * 0.44;
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, useOle ? 'bush_oleander' : sec, sy, sy * (0.92 + bRand() * 0.26), bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, 0.05 + bRand() * 0.37);
            break;
          }
        }
      }
    } else if (id === 'montreal') {
      // Île Notre-Dame island parkland: lush lakeside woodland understory hiding bare tree trunks right behind catch fences
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5; s < path.length; s += 6.4 + bRand() * 3.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [2.2, 5.4, 10.0]) {
            const d = wall + off + bRand() * 2.0;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 1.8);
            if (!hit) continue;
            const sp = bRand() < 0.68 ? 'bush_understory_lush' : 'bush_woodland_a';
            const sy = 0.92 + bRand() * 0.56;
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, sp, sy, sy * (0.94 + bRand() * 0.28), bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, 0.04 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'red-bull-ring') {
      // Styrian Alps mountain meadow: rich alpine forest-edge shrub skirt framing tree lines while keeping sweeping meadows open
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 6; s < path.length; s += 7.2 + bRand() * 4.2) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 3.2 + bRand() * 10.8;
          if (freeMax < d + 2.2) continue;
          const p = path.toWorld(s, sg * d, pr);
          if (scn.treeMask && scn.treeMask(p.x, p.z) === 0 && bRand() > 0.22) continue;
          if (fbm(p.x / 140 - 1.4, p.z / 140 + 2.2, 2, (scn.seed || 7) + 83) < 0.28) continue;
          const hit = canBush(p.x, p.z, 2.4);
          if (!hit) continue;
          const sp = bRand() < 0.64 ? 'bush_understory_lush' : 'bush_woodland_a';
          const sy = 0.86 + bRand() * 0.52;
          pushBush(p.x, hit.y - 0.10, p.z, hit.dist, sp, sy, sy * (0.92 + bRand() * 0.28), bRand() * Math.PI * 2, 0.85 + bRand() * 0.26, 0.05 + bRand() * 0.36);
        }
      }
    } else if (id === 'suzuka') {
      // Mie Prefecture Japanese hillside parkland: iconic tall bamboo groves & broad lush understory lining the Esses & Spoon Curve
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5; s < path.length; s += 5.4 + bRand() * 3.4) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [1.8, 5.2, 10.5]) {
            const d = wall + off + bRand() * 2.0;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            if (scn.treeMask && scn.treeMask(p.x, p.z) === 0 && bRand() > 0.30) continue;
            const hit = canBush(p.x, p.z, 1.8);
            if (!hit) continue;
            const bambooGrove = fbm(p.x / 120 + 3.1, p.z / 120 - 2.4, 2, (scn.seed || 7) + 97);
            const useBamboo = (bambooGrove > 0.44 && bRand() < 0.65) || bRand() < 0.26;
            const sp = useBamboo ? 'bush_bamboo' : 'bush_understory_lush';
            const sy = useBamboo ? (0.95 + bRand() * 0.55) : (1.05 + bRand() * 0.60);
            const sxy = useBamboo ? sy * (0.96 + bRand() * 0.28) : sy * (1.08 + bRand() * 0.32);
            const prio = off < 4.0 ? (0.04 + bRand() * 0.14) : (0.18 + bRand() * 0.22);
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, sp, sy, sxy, bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, prio);
            break;
          }
        }
      }
    } else if (id === 'sepang') {
      // Malaysian equatorial rainforest & palm estate: broad wall-to-wall giant tropical fern mounds & banana clumps right behind the Armco (2 bush sp -> <=24 calls on high)
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 4.5; s < path.length; s += 5.0 + bRand() * 2.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.4, 6.0, 10.2]) {
            const d = wall + off + bRand() * 1.8;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 1.9);
            if (!hit) continue;
            const useBanana = bRand() < 0.28;
            const sp = useBanana ? 'bush_banana' : 'bush_tropical_fern';
            const sy = useBanana ? (1.08 + bRand() * 0.52) : (1.30 + bRand() * 0.65);
            const sxy = useBanana ? sy * (1.08 + bRand() * 0.28) : sy * (1.18 + bRand() * 0.32);
            const prio = off < 5.0 ? (0.04 + bRand() * 0.12) : (0.18 + bRand() * 0.22);
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, sp, sy, sxy, bRand() * Math.PI * 2, 0.88 + bRand() * 0.24, prio);
            break;
          }
        }
      }
    } else if (id === 'barcelona') {
      // Catalan Mediterranean hillside garrigue: flowering oleander + aromatic dry coastal scrub beneath stone pines & holm oaks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 6.0; s < path.length; s += 7.4 + bRand() * 4.4) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [4.2, 10.5, 19.0]) {
            const d = wall + off + bRand() * 3.8;
            if (freeMax < d + 2.2) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const useOle = bRand() < 0.56;
            const sy = useOle ? (0.86 + bRand() * 0.44) : (0.78 + bRand() * 0.42);
            pushBush(p.x, hit.y - 0.09, p.z, hit.dist, useOle ? 'bush_oleander' : 'bush_scrub', sy, sy * (0.94 + bRand() * 0.30), bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, 0.05 + bRand() * 0.37);
            if (bRand() < 0.62) break;
          }
        }
      }
    } else if (id === 'silverstone') {
      // Iconic English Northamptonshire hawthorn hedgerows aligned along trackside fences + pasture boundary hedges & copse understory
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        // Continuous trackside hawthorn hedgerow runs directly behind every un-grandstanded fence section
        for (let s = bRand() * 2.0; s < path.length; s += 2.6 + bRand() * 0.5) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 2.0 + bRand() * 1.4;
          if (freeMax < d + 1.6) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 1.8);
          if (!hit) continue;
          path.at(s, aBuf);
          const tangRot = Math.atan2(-aBuf.tz, aBuf.tx);
          const sy = 0.96 + bRand() * 0.30;
          pushBush(p.x, hit.y - 0.09, p.z, hit.dist, 'bush_hawthorn', sy, sy * (1.28 + bRand() * 0.22), tangRot + (bRand() - 0.5) * 0.05, 0.86 + bRand() * 0.20, 0.04 + bRand() * 0.12);
        }
        // Secondary pasture-boundary hawthorn hedge stretches & copse-edge lush understory clusters
        for (let s = bRand() * 5.0; s < path.length; s += 6.0 + bRand() * 2.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 12.0 + bRand() * 11.0;
          if (freeMax < d + 2.5) continue;
          const p = path.toWorld(s, sg * d, pr);
          if (fbm(p.x / 160, p.z / 160, 2, (scn.seed || 7) + 41) < 0.38) continue;
          const hit = canBush(p.x, p.z, 2.8);
          if (!hit) continue;
          path.at(s, aBuf);
          const tangRot = Math.atan2(-aBuf.tz, aBuf.tx);
          const isHedge = bRand() < 0.55;
          const sy = isHedge ? (0.90 + bRand() * 0.30) : (0.86 + bRand() * 0.38);
          pushBush(p.x, hit.y - 0.10, p.z, hit.dist, isHedge ? 'bush_hawthorn' : 'bush_understory_lush', sy, sy * (1.06 + bRand() * 0.24), isHedge ? (tangRot + (bRand() - 0.5) * 0.12) : (bRand() * Math.PI * 2), 0.84 + bRand() * 0.24, 0.20 + bRand() * 0.20);
        }
      }
    } else if (id === 'zandvoort') {
      // Dutch North Sea coastal sand-dune scrub & wind-sculpted sea-buckthorn/hawthorn thickets clustered in dune pockets (bare sandy crests)
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 3.8; s < path.length; s += 4.2 + bRand() * 2.6) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          path.at(s, aBuf);
          const tangRot = Math.atan2(-aBuf.tz, aBuf.tx);
          for (const off of [2.6, 7.2, 15.0]) {
            const d = wall + off + bRand() * 3.4;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            // Cluster scrub into sheltered dune pockets, keeping open sandy dune crests bare
            if (off > 4.5 && fbm(p.x / 85 + 2.1, p.z / 85 - 1.7, 2, (scn.seed || 7) + 57) < 0.38) continue;
            const hit = canBush(p.x, p.z, 1.9);
            if (!hit) continue;
            const isHaw = bRand() < 0.36;
            const sy = isHaw ? (0.68 + bRand() * 0.30) : (0.86 + bRand() * 0.38);
            const sxy = isHaw ? (sy * (1.16 + bRand() * 0.26)) : (sy * (1.02 + bRand() * 0.30));
            const rot = isHaw && off < 5.0 ? (tangRot + (bRand() - 0.5) * 0.20) : (bRand() * Math.PI * 2);
            const prio = off < 4.5 ? (0.04 + bRand() * 0.14) : (0.20 + bRand() * 0.20);
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, isHaw ? 'bush_hawthorn' : 'bush_scrub', sy, sxy, rot, 0.84 + bRand() * 0.24, prio);
            if (bRand() < 0.58) break;
          }
        }
      }
    } else if (id === 'hungaroring') {
      // Hungarian Pannonian hillside bowl: dense staggered front fence-line dry hawthorn hedgerows & hillside shrub mid-story hiding bare trunks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        // Front embankment hedgerow & shrub skirt right behind barriers so lower trunks are sealed
        for (let s = bRand() * 3.0; s < path.length; s += 3.8 + bRand() * 1.6) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 2.4 + bRand() * 3.2;
          if (freeMax < d + 1.8) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.0);
          if (!hit) continue;
          path.at(s, aBuf);
          const tangRot = Math.atan2(-aBuf.tz, aBuf.tx);
          const useHaw = bRand() < 0.52;
          const sy = useHaw ? (1.04 + bRand() * 0.34) : (1.08 + bRand() * 0.42);
          const sxy = useHaw ? (sy * (1.18 + bRand() * 0.22)) : (sy * (1.14 + bRand() * 0.26));
          const rot = useHaw ? (tangRot + (bRand() - 0.5) * 0.12) : (bRand() * Math.PI * 2);
          pushBush(p.x, hit.y - 0.10, p.z, hit.dist, useHaw ? 'bush_hawthorn' : 'bush_understory_lush', sy, sxy, rot, 0.84 + bRand() * 0.24, 0.04 + bRand() * 0.16);
        }
        // Staggered second slope shrub band tucking right beneath front-row bowl oak/beech trunks
        for (let s = bRand() * 4.5; s < path.length; s += 6.2 + bRand() * 2.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 6.5 + bRand() * 6.5;
          if (freeMax < d + 2.2) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.4);
          if (!hit) continue;
          const useHaw = bRand() < 0.34;
          const sy = 1.02 + bRand() * 0.42;
          pushBush(p.x, hit.y - 0.10, p.z, hit.dist, useHaw ? 'bush_hawthorn' : 'bush_understory_lush', sy, sy * (1.10 + bRand() * 0.24), bRand() * Math.PI * 2, 0.82 + bRand() * 0.24, 0.18 + bRand() * 0.20);
        }
      }
    } else if (id === 'monza') {
      // Parco di Monza royal woodland understory: dense staggered two-row lush & woodland shrub wall directly behind barriers closing bare-trunk gaps
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        // Front barrier-backing woodland shrub wall
        for (let s = bRand() * 2.6; s < path.length; s += 3.8 + bRand() * 1.4) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 2.2 + bRand() * 2.8;
          if (freeMax < d + 1.8) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.0);
          if (!hit) continue;
          const useLush = bRand() < 0.72;
          const sy = useLush ? (1.16 + bRand() * 0.38) : (1.10 + bRand() * 0.38);
          const sxy = sy * (1.20 + bRand() * 0.24);
          pushBush(p.x, hit.y - 0.12, p.z, hit.dist, useLush ? 'bush_understory_lush' : 'bush_woodland_a', sy, sxy, bRand() * Math.PI * 2, 0.82 + bRand() * 0.22, 0.04 + bRand() * 0.14);
        }
        // Staggered second woodland skirt layer directly beneath front cathedral beech/oak_b/plane trunks
        for (let s = bRand() * 4.0; s < path.length; s += 5.4 + bRand() * 2.4) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 5.5 + bRand() * 5.2;
          if (freeMax < d + 2.0) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.2);
          if (!hit) continue;
          const useWood = bRand() < 0.55;
          const sy = 1.12 + bRand() * 0.40;
          pushBush(p.x, hit.y - 0.12, p.z, hit.dist, useWood ? 'bush_woodland_a' : 'bush_understory_lush', sy, sy * (1.18 + bRand() * 0.24), bRand() * Math.PI * 2, 0.80 + bRand() * 0.24, 0.16 + bRand() * 0.18);
        }
      }
    } else if (id === 'albert-park') {
      // Melbourne lakeside parkland: dense two-row lush & woodland shrub banks right behind catch fences closing the empty flat lawn void under eucalyptus trunks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 4.5; s < path.length; s += 5.8 + bRand() * 3.2) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [2.2, 5.8, 10.8]) {
            const d = wall + off + bRand() * 2.2;
            if (freeMax < d + 1.8) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 1.8);
            if (!hit) continue;
            const useLush = bRand() < 0.68;
            const sy = 0.90 + bRand() * 0.52;
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, useLush ? 'bush_understory_lush' : 'bush_woodland_a', sy, sy * (0.96 + bRand() * 0.30), bRand() * Math.PI * 2, 0.84 + bRand() * 0.24, 0.04 + bRand() * 0.35);
            if (bRand() < 0.65) break;
          }
        }
      }
    } else if (id === 'mexico-city') {
      // Magdalena Mixhuca park: flowering oleander beds & sculptural agave rosettes framing stadium fences & jacaranda trunks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5.0; s < path.length; s += 6.6 + bRand() * 3.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.4, 7.6, 13.5]) {
            const d = wall + off + bRand() * 2.4;
            if (freeMax < d + 2.0) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const isOle = bRand() < 0.64;
            const sy = isOle ? (0.88 + bRand() * 0.48) : (0.86 + bRand() * 0.44);
            pushBush(p.x, hit.y - 0.08, p.z, hit.dist, isOle ? 'bush_oleander' : 'bush_agave', sy, sy * (0.94 + bRand() * 0.28), bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, 0.04 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'interlagos') {
      // São Paulo Mata Atlântica hillside bowl: lush tropical fern & banana banks tucked behind barriers and under rain-tree/jacaranda trunks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5.0; s < path.length; s += 6.6 + bRand() * 3.8) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.2, 7.8, 13.5]) {
            const d = wall + off + bRand() * 2.6;
            if (freeMax < d + 2.0) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const isBanana = bRand() < 0.36;
            const sy = isBanana ? (0.88 + bRand() * 0.46) : (0.90 + bRand() * 0.50);
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, isBanana ? 'bush_banana' : 'bush_tropical_fern', sy, sy * (0.94 + bRand() * 0.28), bRand() * Math.PI * 2, 0.84 + bRand() * 0.26, 0.04 + bRand() * 0.36);
            break;
          }
        }
      }
    } else if (id === 'cota') {
      // Austin Texas Hill Country: sun-baked scrub mounds & sculptural yucca/agave rosettes along dry slopes beneath live oaks & mesquite
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 6.0; s < path.length; s += 7.8 + bRand() * 4.4) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 4.0 + bRand() * 14.0;
          if (freeMax < d + 2.4) continue;
          const p = path.toWorld(s, sg * d, pr);
          const hit = canBush(p.x, p.z, 2.6);
          if (!hit) continue;
          const isAgave = bRand() < 0.34;
          const sy = isAgave ? (0.82 + bRand() * 0.42) : (0.80 + bRand() * 0.48);
          pushBush(p.x, hit.y - 0.08, p.z, hit.dist, isAgave ? 'bush_agave' : 'bush_desert_scrub', sy, sy * (0.92 + bRand() * 0.30), bRand() * Math.PI * 2, 0.86 + bRand() * 0.26, 0.05 + bRand() * 0.37);
        }
      }
    } else if (id === 'shanghai') {
      // Jiading wetland parkland: tall bamboo accents & dense manicured shrub understory hiding open lawns under camphor/ginkgo trunks
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * 5.0; s < path.length; s += 6.4 + bRand() * 3.6) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          for (const off of [3.4, 7.6, 13.5]) {
            const d = wall + off + bRand() * 2.4;
            if (freeMax < d + 2.0) continue;
            const p = path.toWorld(s, sg * d, pr);
            const hit = canBush(p.x, p.z, 2.2);
            if (!hit) continue;
            const bambooZone = fbm(p.x / 135 + 2.1, p.z / 135 - 1.7, 2, (scn.seed || 7) + 107);
            const useBamboo = (bambooZone > 0.44 && bRand() < 0.62) || bRand() < 0.28;
            const sy = useBamboo ? (0.84 + bRand() * 0.46) : (0.88 + bRand() * 0.50);
            pushBush(p.x, hit.y - 0.10, p.z, hit.dist, useBamboo ? 'bush_bamboo' : 'bush_understory_lush', sy, sy * (0.94 + bRand() * 0.28), bRand() * Math.PI * 2, 0.86 + bRand() * 0.24, 0.04 + bRand() * 0.36);
            break;
          }
        }
      }
    } else {
      // Shared Step-0 mid-story understory layer for all non-Spa parkland, woodland, hill, coastal & stadium circuits:
      // dense tall shrub banks along fence lines & tucked beneath front-row deciduous trunks so bare ground & open horizon voids vanish
      const isTropical = id === 'sepang' || id === 'miami' || id === 'interlagos';
      const isCoastalDry = id === 'zandvoort' || id === 'monaco' || id === 'barcelona';
      const underSp = isTropical ? 'bush_tropical_fern' : isCoastalDry ? 'bush_oleander' : 'bush_understory_lush';
      const secSp = isTropical ? 'bush_banana' : isCoastalDry ? 'bush_scrub' : 'bush_woodland_a';
      const step = (scn.setting === 'forest' || scn.setting === 'park' || scn.setting === 'hills') ? 8.5 : 11.5;
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (let s = bRand() * step; s < path.length; s += step * (0.72 + bRand() * 0.56)) {
          const i = Math.round(s / path.ds) % path.n;
          if (plan.occ[side][i] || path.bridgeMask[i] || path.tunnelMask?.[i]) continue;
          const wall = path.lay.wall[side][i];
          const freeMax = path.freeRaw[side][i];
          const d = wall + 4.5 + bRand() * 11.5;
          if (freeMax < d + 2.5) continue;
          const p = path.toWorld(s, sg * d, pr);
          if (scn.treeMask && scn.treeMask(p.x, p.z) === 0 && bRand() > 0.25) continue;
          const hit = canBush(p.x, p.z, 2.5);
          if (!hit) continue;
          const useSec = bRand() < 0.28;
          const sy = useSec ? (0.85 + bRand() * 0.45) : (0.82 + bRand() * 0.52);
          pushBush(p.x, hit.y - 0.10, p.z, hit.dist, useSec ? secSp : underSp, sy, sy * (0.92 + bRand() * 0.30), bRand() * Math.PI * 2, 0.84 + bRand() * 0.28, 0.05 + bRand() * 0.39);
        }
      }
    }
  }

  if (!trees.length) {
    group.userData.vegetation = { trees, extraBushes, meshes: [], cfg, scn, path, terrain, plan, blocked: ctx.blocked, setVisible() {} };
    return { update() {}, dispose() {}, count: 0, trees, setVisible() {} };
  }

  // Optional skip of legacy crossed-card meshes when the upgraded 3D nature system replaces them
  if (ctx.skipLegacyTrees) {
    group.userData.vegetation = { trees, extraBushes, meshes: [], cfg, scn, path, terrain, plan, blocked: ctx.blocked, setVisible() {} };
    return { count: trees.length, tris: 0, meshes: 0, trees, setVisible() {}, update() {}, dispose() {} };
  }

  // geometry: crossed cards, normals mostly up so both faces light evenly
  const cards = 3, pos = [], nor = [], uv = [], idx = [];
  for (let c = 0; c < cards; c++) {
    const an = c / cards * Math.PI, cx = Math.cos(an) * 0.5, cz = Math.sin(an) * 0.5, b = pos.length / 3;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz);
    for (let q = 0; q < 4; q++) nor.push(-cz * 0.25, 0.95, cx * 0.25);
    uv.push(0.02, 0.01, 0.98, 0.01, 0.98, 0.99, 0.02, 0.99);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  // one horizontal canopy card so woods read from TV-height and top-down cameras (palms keep their crown shape)
  { const b = pos.length / 3, y = 0.66, r = 0.46;
    pos.push(-r, y, -r, r, y, -r, r, y, r, -r, y, r); for (let q = 0; q < 4; q++) nor.push(0, 1, 0);
    uv.push(0.14, 0.42, 0.86, 0.42, 0.86, 0.97, 0.14, 0.97); idx.push(b, b + 2, b + 1, b, b + 3, b + 2); }
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); base.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); base.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); base.setIndex(idx);
  const tex = treeTexture(quality, 4);
  const mat = patch(new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.42, side: THREE.DoubleSide }));
  const depth = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.42, side: THREE.DoubleSide }));
  for (const tr of trees) { const key = Math.floor(tr.x / TILE) + '|' + Math.floor(tr.z / TILE); let a = tiles.get(key); if (!a) tiles.set(key, a = []); a.push(tr); }
  const meshes = [], m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  for (const list of tiles.values()) {
    const geo = base.clone(), cell = new Float32Array(list.length);
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    list.forEach((tr, i) => {
      q4.setFromAxisAngle(up, tr.rot); m4.compose(v.set(tr.x, tr.y, tr.z), q4, sc.set(tr.w, tr.h, tr.w)); mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.setRGB(tr.c[0], tr.c[1], tr.c[2])); cell[i] = tr.cell;
      minX = Math.min(minX, tr.x - tr.w); maxX = Math.max(maxX, tr.x + tr.w); minZ = Math.min(minZ, tr.z - tr.w); maxZ = Math.max(maxZ, tr.z + tr.w); minY = Math.min(minY, tr.y); maxY = Math.max(maxY, tr.y + tr.h);
    });
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 1));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
    geo.boundingSphere = new THREE.Sphere(); geo.boundingBox.getBoundingSphere(geo.boundingSphere);
    mesh.boundingSphere = geo.boundingSphere.clone(); mesh.boundingBox = geo.boundingBox.clone();
    mesh.customDepthMaterial = depth; mesh.castShadow = quality === 'high'; mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false; mesh.name = 'trees';
    mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh); meshes.push(mesh);
  }
  const castOrig = quality === 'high';
  const setVisible = (v) => {
    for (const m of meshes) { m.visible = !!v; m.castShadow = !!v && castOrig; }
  };
  group.userData.vegetation = { trees, extraBushes, meshes, cfg, scn, path, terrain, plan, blocked: ctx.blocked, setVisible };
  return {
    count: trees.length, tris: trees.length * (cards + 1) * 2, meshes: meshes.length, trees, setVisible,
    update() {},
    dispose() { for (const m of meshes) { m.geometry.dispose(); m.dispose(); } base.dispose(); tex.dispose(); mat.dispose(); depth.dispose(); },
  };
}
