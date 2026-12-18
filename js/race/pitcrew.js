// Shared pit lane: team service crews, garage partner boards, apron tyre sets and release lights.
//
// createPitCrew(ctx) -> { group, update(dt, snapshot, opts), carState(car), stats, boardReady, partnerOf, brandCanvas, dispose }
//   ctx: { scene, camera, renderer, path, track, scn, env, quality, teams, drivers, teamIdx, cars, isNight, hasPitKit, carLook, isDriveMode }
//
// Drives all 11-12 team boxes strictly from the live snapshot (watched mode) or Drive world
// (via buildDrivePitSnapshot) through js/race/pitstop-choreo.js. The crew and car read
// the same work clock; no moving service object participates in vehicle physics.

import * as THREE from 'three';
import { resolveSlots } from '../livery-slots.js';
import { buildPitBrandAtlas, buildBoardAtlas, cellAspect, PIT_SLOTS, BOARD } from '../scenery/pitbrands.js';
import { teamPaint, sceneTeams, boxIndexOf } from '../scenery/teamlook.js';
import { resolveTeamGlovePalette } from '../drive/cockpit/glove.js';
import { createPitService, loadPitModels } from './pitcrew-service.js';
import {
  LAMP_STATE,
  clamp,
  buildPitApronSolids,
  createTeamBoxState,
  stepTeamBoxState,
  buildDrivePitSnapshot,
} from './pitstop-choreo.js';

export { buildDrivePitSnapshot };


const KIT = {
  mclaren: '#f47a0a',
  ferrari: '#d0101c',
  redbull: '#1c2b63',
  mercedes: '#2a2f36',
  astonmartin: '#0e6a52',
  williams: '#143a8f',
  audi: '#8d9197',
  alpine: '#1f6fd0',
  haas: '#e6e7e9',
  racingbulls: '#e9ebf0',
  cadillac: '#d8dadd',
};
const lumExact = c => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const BLANKET = [0.07, 0.075, 0.085];
const BANK = [0.1, 0.105, 0.12];
const BLANKET_HEX = '#' + new THREE.Color().setRGB(BLANKET[0], BLANKET[1], BLANKET[2]).getHexString();
const BANK_HEX = '#' + new THREE.Color().setRGB(BANK[0], BANK[1], BANK[2]).getHexString();


function teamColors(teamId, visual) {
  const p = teamPaint(teamId, visual);
  const crew = p.crew;
  const main = new THREE.Color(p.main);
  const kit = new THREE.Color(p.own ? p.main : (crew && crew.suit) || (p.look ? p.main : KIT[teamId] || p.main));
  const second = new THREE.Color(p.second);
  const trim = p.look && lumExact(main) < 0.02 ? second : main;
  const tvForGlove = visual ? Object.assign({ id: teamId }, visual) : { id: teamId };
  const gp = resolveTeamGlovePalette(tvForGlove, {
    primary: '#' + kit.getHexString(),
    secondary: '#' + second.getHexString(),
  });
  const glove = new THREE.Color(gp.baseHex || '#' + kit.getHexString());
  if (crew) {
    const C = (v, d) => new THREE.Color(typeof v === 'string' ? v : d);
    return {
      main, kit, second, trim, paint: p, glove,
      accent: C(crew.band, p.second),
      helm: C(crew.helmet, '#' + kit.getHexString()),
      stripe: C(crew.stripe, p.second),
      web: p.web ? p.web.map(h => new THREE.Color(h)) : null,
    };
  }
  const lk = lumExact(kit);
  const sat = c => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  let accent, helm, stripe;
  if (lk > 0.5) {
    const cand = [main, second].filter(c => lumExact(c) < 0.38).sort((a, b) => sat(a) - sat(b));
    accent = cand.length ? cand[cand.length - 1].clone() : new THREE.Color('#1b1d22');
    helm = new THREE.Color('#eceef1');
    stripe = accent.clone();
  } else if (lk < 0.1) {
    accent = new THREE.Color('#eef0f2');
    helm = new THREE.Color('#e6e8ec');
    stripe = ([main, second].find(c => lumExact(c) > 0.05 && sat(c) > 0.25) || kit).clone();
  } else {
    accent = new THREE.Color('#f1f1f2');
    helm = kit.clone();
    stripe = new THREE.Color('#f1f1f2');
  }
  return { main, kit, second, trim, paint: p, glove, accent, helm, stripe, web: null };
}

/**
 * Team kit colors, partner positions, and surface backgrounds in box order (11 or 12 teams).
 */
export function pitBrandInputs(teams) {
  const teamsHere = sceneTeams(teams);
  const colsOf = teamsHere.map(t => teamColors(t.id, teams && teams[t.id]));
  const slotsOf = teamsHere.map(t => {
    const v = teams && teams[t.id];
    let r = {};
    try { r = resolveSlots(Object.assign({ id: t.id }, v)) || {}; } catch (_) { r = {}; }
    const raw = v && v.livery && v.livery.slots;
    if (raw) {
      for (const k of PIT_SLOTS) {
        if (r[k] === undefined && raw[k]) {
          r = Object.assign({}, r);
          r[k] = raw[k];
        }
      }
    }
    return r;
  });
  const hex = c => '#' + c.getHexString();
  const surfaces = colsOf.map(c => {
    const light = lumExact(c.main) > 0.62;
    const board = light ? c.second : c.main;
    const bar = light ? c.main : c.second;
    const m = hex(c.main);
    const bd = hex(board);
    return {
      crewSuit: hex(c.kit),
      crewHelmet: hex(c.helm),
      pitGantry: m,
      pitWall: m,
      garage: bd,
      garageBar: hex(bar),
      garageInk: light ? null : c.paint.ink,
      paint: c.paint,
      garageHeader: m,
      garageWallLeft: bd,
      garageWallRight: bd,
      garageFloor: m,
      garageCabinets: bd,
      tyreBlankets: BLANKET_HEX,
      pitWallCanopy: m,
      pitWallScreens: BANK_HEX,
      pitWallSide: m,
      pitBoard: m,
    };
  });
  const boardRows = teamsHere.map(t => {
    const lv = teams && teams[t.id] && teams[t.id].livery;
    const br = lv && lv.boardRows;
    return br && (Array.isArray(br.top) || Array.isArray(br.row))
      ? { top: br.top || [], row: br.row || [] }
      : { top: [], row: (lv && Array.isArray(lv.board) && lv.board) || [] };
  });
  return { teamsHere, colsOf, slotsOf, surfaces, boardRows };
}

// ------------------------------------------------------------------ simple static box/drum batcher
function shapes() {
  const pos = [], nor = [], col = [], idx = [];
  return {
    box(F, x0, x1, y0, y1, z0, z1, c) {
      const ch = Math.cos(F.h), sh = Math.sin(F.h);
      const P = (x, y, z) => [F.x + x * ch + z * sh, F.y + y, F.z - x * sh + z * ch];
      const N = (x, y, z) => [x * ch + z * sh, y, -x * sh + z * ch];
      const faces = [
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]],
        [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]],
        [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]],
        [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0]],
        [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
      ];
      for (const f of faces) {
        const b = pos.length / 3;
        const n = N(f[4][0], f[4][1], f[4][2]);
        const k = f[4][1] < 0 ? 0.55 : 1;
        for (let i = 0; i < 4; i++) {
          const p = P(f[i][0], f[i][1], f[i][2]);
          pos.push(p[0], p[1], p[2]);
          nor.push(n[0], n[1], n[2]);
          col.push(c[0] * k, c[1] * k, c[2] * k);
        }
        const p0 = [pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]];
        const p1 = [pos[b * 3 + 3], pos[b * 3 + 4], pos[b * 3 + 5]];
        const p2 = [pos[b * 3 + 6], pos[b * 3 + 7], pos[b * 3 + 8]];
        const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
        const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
        const d = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
        if (d >= 0) idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
        else idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
      }
    },
    drum(F, x, z, y0, y1, r, c, top = c, sides = 10) {
      const ch = Math.cos(F.h), sh = Math.sin(F.h);
      const cx = F.x + x * ch + z * sh, cz = F.z - x * sh + z * ch;
      const b = pos.length / 3;
      for (let i = 0; i < sides; i++) {
        const t = i / sides * Math.PI * 2;
        const nx = Math.cos(t), nz = Math.sin(t);
        pos.push(cx + nx * r, F.y + y0, cz + nz * r, cx + nx * r, F.y + y1, cz + nz * r);
        nor.push(nx, 0, nz, nx, 0, nz);
        col.push(c[0], c[1], c[2], c[0], c[1], c[2]);
      }
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        idx.push(b + i * 2, b + i * 2 + 1, b + j * 2 + 1, b + i * 2, b + j * 2 + 1, b + j * 2);
      }
      const t0 = pos.length / 3;
      pos.push(cx, F.y + y1, cz); nor.push(0, 1, 0); col.push(top[0], top[1], top[2]);
      for (let i = 0; i < sides; i++) {
        const t = i / sides * Math.PI * 2;
        pos.push(cx + Math.cos(t) * r, F.y + y1, cz + Math.sin(t) * r);
        nor.push(0, 1, 0);
        col.push(top[0], top[1], top[2]);
      }
      for (let i = 0; i < sides; i++) idx.push(t0, t0 + 1 + (i + 1) % sides, t0 + 1 + i);
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      return g;
    },
    get tris() { return idx.length / 3; },
  };
}

function makeSimplePool(geo, mat, maxCount, name, withColor, castShadow, receiveShadow, withAlpha = false, depthMat = null) {
  const m = new THREE.InstancedMesh(geo, mat, maxCount);
  m.name = name;
  m.count = 0;
  m.visible = true;
  m.frustumCulled = false;
  m.castShadow = !!castShadow;
  m.receiveShadow = !!receiveShadow;
  if (castShadow && depthMat) m.customDepthMaterial = depthMat;
  m.userData.skipMirror = true;
  m.userData.skipProbe = true;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (withColor) {
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  if (withAlpha) {
    const iAlpha = new THREE.InstancedBufferAttribute(new Float32Array(maxCount).fill(1), 1);
    iAlpha.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iAlpha', iAlpha);
    m.userData.iAlpha = iAlpha;
  }
  m.userData.n = 0;
  m.userData.max = maxCount;
  return m;
}

// ------------------------------------------------------------------ module entry
export async function createPitCrew(ctx) {
  const { scene, path, quality = 'med', cars = [], isNight = false, hasPitKit = false, isDriveMode = false, world = null } = ctx;
  const pit = path && path.pit;
  let group = null;
  const none = {
    group: null,
    update() {},
    carState() { return null; },
    dispose() {},
    get stats() { return { figures: 0, stages: '', panels: 0 }; },
    boardReady: Promise.resolve(true),
    partnerOf() { return null; },
    brandCanvas: null,
  };
  if (!pit || !(pit.zoneLen > 0)) return none;

  const sg = pit.sign;
  const low = quality === 'low';
  const high = quality === 'high';
  const spacing = pit.boxSpacing || 17;
  const teamIdx = ctx.teamIdx || boxIndexOf;
  group = new THREE.Group();
  group.name = 'pit-lane';
  group.userData.skipMirror = true;
  group.userData.skipProbe = true;
  scene.add(group);

  const disposables = [];
  const own = x => { if (x) disposables.push(x); return x; };
  const A = {};
  const E = path._newEdge ? path._newEdge() : {};
  const { teamsHere, colsOf, slotsOf, surfaces, boardRows } = pitBrandInputs(ctx.teams);
  const partner = (i, name) => {
    const v = slotsOf[i] && slotsOf[i][name];
    return v && !(name === 'garage' && v === teamsHere[i].id) ? v : null;
  };
  const plates = [];

  // Per-team pit box coordinate frames + exact alignment to pitcomplex.js pit_stop_gantry
  const boxes = teamsHere.map((t, i) => {
    const b = pit.box(i, {});
    const a = path.at(b.s, A);
    const e = path.edge(b.s, E);
    const wallD = Math.abs(sg > 0 ? e.wallL : e.wallR);
    const rawFront = wallD - Math.abs(b.d);
    const gntSz = clamp(rawFront / 3.25, 0.68, 1.15);
    const gntBoxLat = sg * (rawFront - 3.25 * gntSz);
    return {
      i,
      s: b.s,
      d: b.d,
      x: a.x + a.nx * b.d,
      y: a.y,
      z: a.z + a.nz * b.d,
      h: a.h,
      ch: Math.cos(a.h),
      sh: Math.sin(a.h),
      slope: a.slope || 0,
      front: clamp(rawFront, 2.6, 4.2),
      rawFront,
      gntSz,
      gntBoxLat,
      pitWall: e.pitWallD,
      pitLane: e.pitLaneD,
    };
  });
  const wx = (b, lat, fwd) => b.x + lat * b.ch + fwd * b.sh;
  const wz = (b, lat, fwd) => b.z - lat * b.sh + fwd * b.ch;

  // ------------------------------------------------------------------ partner logo atlas
  const signs = ctx.track && ctx.track.signs;
  const aniso = ctx.renderer && ctx.renderer.capabilities
    ? Math.min(low ? 2 : 8, ctx.renderer.capabilities.getMaxAnisotropy())
    : 4;

  const [brands, meshes] = await Promise.all([
    buildPitBrandAtlas({ teams: teamsHere, slots: slotsOf, surfaces, signs, quality, aniso })
      .then(b => own(b))
      .catch(e => { console.warn('[pit lane] partner logos', e); return null; }),
    loadPitModels(quality),
  ]);

  // ------------------------------------------------------------------ apron tyre blankets + legacy dressing / partner plates
  const legacyLampSpots = [];
  {
    const S = shapes();
    const STEEL = [0.16, 0.17, 0.19];
    const ALU = [0.62, 0.64, 0.67];
    const latPlate = (i, b, name, side, lx, fc, cy, pw, ph) => {
      const f0 = fc + side * pw / 2;
      const f1 = fc - side * pw / 2;
      plates.push({
        i, name, n: [side * b.ch, 0, -side * b.sh],
        p: [
          [wx(b, lx, f0), cy - ph / 2, wz(b, lx, f0)],
          [wx(b, lx, f1), cy - ph / 2, wz(b, lx, f1)],
          [wx(b, lx, f1), cy + ph / 2, wz(b, lx, f1)],
          [wx(b, lx, f0), cy + ph / 2, wz(b, lx, f0)],
        ],
      });
    };
    const fwdPlate = (i, b, name, dir, mid, fz, cy, pw, ph) => {
      const rx = dir * pw / 2;
      plates.push({
        i, name, n: [dir * b.sh, 0, dir * b.ch],
        p: [
          [wx(b, mid - rx, fz), cy - ph / 2, wz(b, mid - rx, fz)],
          [wx(b, mid + rx, fz), cy - ph / 2, wz(b, mid + rx, fz)],
          [wx(b, mid + rx, fz), cy + ph / 2, wz(b, mid + rx, fz)],
          [wx(b, mid - rx, fz), cy + ph / 2, wz(b, mid - rx, fz)],
        ],
      });
    };
    const roofPlate = (i, b, name, mid, y, width) => {
      const hw = (mid < 0 ? -1 : 1) * width / 2, hh = hw / cellAspect(name);
      const point = (x, z) => [wx(b, x, z), y, wz(b, x, z)];
      plates.push({
        i, name, n: [0, 1, 0],
        p: [point(mid - hh, -hw), point(mid - hh, hw), point(mid + hh, hw), point(mid + hh, -hw)],
      });
    };

    boxes.forEach((b, i) => {
      const c = colsOf[i];
      const tc = [c.main.r, c.main.g, c.main.b];
      const trimC = [c.trim.r, c.trim.g, c.trim.b];
      const F = { x: b.x, y: b.y, z: b.z, h: b.h };
      const gSide = sg;
      const front = b.front;

      if (!hasPitKit) {
        // Legacy overhead boom + release housing when procedural pitcomplex.js kit is absent
        const z0 = 2.95, x0 = gSide * (front - 0.05), x1 = -gSide * 0.55;
        S.box(F, Math.min(x0, x1), Math.max(x0, x1), 3.18, 3.34, z0 - 0.09, z0 + 0.09, STEEL);
        S.box(F, Math.min(x0, x0 - gSide * 0.5), Math.max(x0, x0 - gSide * 0.5), 2.7, 3.34, z0 - 0.07, z0 + 0.07, STEEL);
        S.box(F, -0.04, 0.04, 2.52, 3.2, z0 - 0.04, z0 + 0.04, STEEL);
        S.box(F, -0.36, 0.36, 2.1, 2.54, z0 - 0.07, z0 + 0.07, [0.05, 0.05, 0.06]);
        S.box(F, -0.4, 0.4, 2.54, 2.6, z0 - 0.1, z0 + 0.1, trimC);
        if (partner(i, 'pitGantry')) {
          const HH = 0.44, HD = 0.27, ar = cellAspect('pitGantry'), room = front - 0.5 - 0.95;
          const len = clamp(room, 1.25, HH * ar), mid = gSide * (0.95 + room / 2), y0 = 3.0, y1 = y0 + HH;
          S.box(F, mid - len / 2, mid + len / 2, y0, y1, z0 - HD, z0 + HD, tc);
          const pw = Math.min(len - 0.06, (HH - 0.05) * ar), ph = pw / ar, cy = b.y + (y0 + y1) / 2;
          for (const dir of [1, -1]) fwdPlate(i, b, 'pitGantry', dir, mid, z0 + dir * (HD + 0.004), cy, pw, ph);
          const tw = Math.min(len - 0.06, (2 * HD - 0.06) * ar), th = tw / ar, ty = b.y + y1 + 0.004;
          plates.push({
            i, name: 'pitGantry', n: [0, 1, 0],
            p: [
              [wx(b, mid + tw / 2, z0 - th / 2), ty, wz(b, mid + tw / 2, z0 - th / 2)],
              [wx(b, mid - tw / 2, z0 - th / 2), ty, wz(b, mid - tw / 2, z0 - th / 2)],
              [wx(b, mid - tw / 2, z0 + th / 2), ty, wz(b, mid - tw / 2, z0 + th / 2)],
              [wx(b, mid + tw / 2, z0 + th / 2), ty, wz(b, mid + tw / 2, z0 + th / 2)],
            ],
          });
        }
        if (!low) {
          for (const zz of [1.7, -1.7]) S.box(F, gSide * 1.95 - 0.02, gSide * 1.95 + 0.02, 0.9, 3.2, zz - 0.02, zz + 0.02, [0.08, 0.08, 0.09]);
          S.box(F, gSide * 1.95 - 0.05, gSide * 1.95 + 0.05, 3.18, 3.3, -1.75, z0, STEEL);
        }
        legacyLampSpots.push({ x: wx(b, 0, z0), y: b.y + 2.32, z: wz(b, 0, z0), h: b.h });
      } else if (partner(i, 'pitGantry')) {
        // Mount partner branding cleanly onto pitcomplex.js pit_stop_gantry spine boom (y = 4.14)
        const ar = cellAspect('pitGantry');
        const spanLat = clamp(b.gntSz * 2.1, 1.35, 2.3);
        const midLat = gSide * (b.rawFront - 1.85 * b.gntSz);
        const ph = Math.min(0.24, spanLat / ar), pw = ph * ar, cy = b.y + 4.15;
        for (const dir of [1, -1]) fwdPlate(i, b, 'pitGantry', dir, midLat, dir * 0.205, cy, pw, ph);
        const tw = Math.min(spanLat, 0.30 * ar), th = tw / ar, ty = b.y + 4.305;
        plates.push({
          i, name: 'pitGantry', n: [0, 1, 0],
          p: [
            [wx(b, midLat + tw / 2, -th / 2), ty, wz(b, midLat + tw / 2, -th / 2)],
            [wx(b, midLat - tw / 2, -th / 2), ty, wz(b, midLat - tw / 2, -th / 2)],
            [wx(b, midLat - tw / 2, th / 2), ty, wz(b, midLat - tw / 2, th / 2)],
            [wx(b, midLat + tw / 2, th / 2), ty, wz(b, midLat + tw / 2, th / 2)],
          ],
        });
      }

      // Tyre-blanket trolleys on garage apron flanking both ends of the bay
      for (const zz of [-(spacing / 2 - 1.5), spacing / 2 - 1.5]) {
        for (let k = 0; k < (low ? 1 : 2); k++) {
          const xx = gSide * (front - 0.55);
          const z2 = zz + (zz > 0 ? -1 : 1) * k * 0.82;
          S.box(F, xx - 0.4, xx + 0.4, 0.06, 0.12, z2 - 0.4, z2 + 0.4, STEEL);
          if (low) {
            S.drum(F, xx, z2, 0.12, 0.12 + 4 * 0.37, 0.385, BLANKET, trimC, 8);
          } else {
            // Split each tyre blanket into 3 non-overlapping stacked bands (zero radial coplanar overlap; identical trolley centers!)
            for (let q = 0; q < 4; q++) {
              const y0 = 0.12 + q * 0.37;
              S.drum(F, xx, z2, y0, y0 + 0.13, 0.385, BLANKET, BLANKET, 12);
              S.drum(F, xx, z2, y0 + 0.13, y0 + 0.215, 0.392, trimC, trimC, 12);
              S.drum(F, xx, z2, y0 + 0.215, y0 + 0.345, 0.385, BLANKET, q === 3 ? [0.13, 0.135, 0.15] : BLANKET, 12);
            }
          }
          if (partner(i, 'tyreBlankets')) {
            const ar = cellAspect('tyreBlankets'), g = gSide;
            if (!low) {
              for (let q = 0; q < 4; q++) {
                const ph = 0.17, pw = ph * ar, R = 0.412, th0 = pw / 2 / R;
                const n = high ? 6 : 4, cy = b.y + 0.12 + q * 0.37 + 0.1725;
                const at = th => [xx - g * R * Math.cos(th), z2 + g * R * Math.sin(th)];
                const nrm = th => {
                  const nl = -g * Math.cos(th), nf = g * Math.sin(th);
                  return [nl * b.ch + nf * b.sh, 0, -nl * b.sh + nf * b.ch];
                };
                for (let k2 = 0; k2 < n; k2++) {
                  const ta = -th0 + 2 * th0 * k2 / n, tb = -th0 + 2 * th0 * (k2 + 1) / n, tm = (ta + tb) / 2;
                  const A2 = at(ta), B2 = at(tb);
                  plates.push({
                    i, name: 'tyreBlankets', uf: [k2 / n, (k2 + 1) / n], n: nrm(tm), ns: [nrm(ta), nrm(tb)],
                    p: [
                      [wx(b, A2[0], A2[1]), cy - ph / 2, wz(b, A2[0], A2[1])],
                      [wx(b, B2[0], B2[1]), cy - ph / 2, wz(b, B2[0], B2[1])],
                      [wx(b, B2[0], B2[1]), cy + ph / 2, wz(b, B2[0], B2[1])],
                      [wx(b, A2[0], A2[1]), cy + ph / 2, wz(b, A2[0], A2[1])],
                    ],
                  });
                }
              }
            }
            const tw = 0.6, th = tw / ar;
            const ty = b.y + (low ? 0.12 + 4 * 0.37 : 0.12 + 3 * 0.37 + 0.345) + 0.022;
            plates.push({
              i, name: 'tyreBlankets', n: [0, 1, 0],
              p: [
                [wx(b, xx - g * th / 2, z2 - g * tw / 2), ty, wz(b, xx - g * th / 2, z2 - g * tw / 2)],
                [wx(b, xx - g * th / 2, z2 + g * tw / 2), ty, wz(b, xx - g * th / 2, z2 + g * tw / 2)],
                [wx(b, xx + g * th / 2, z2 + g * tw / 2), ty, wz(b, xx + g * th / 2, z2 + g * tw / 2)],
                [wx(b, xx + g * th / 2, z2 - g * tw / 2), ty, wz(b, xx + g * th / 2, z2 - g * tw / 2)],
              ],
            });
          }
        }
      }

      // Pit wall stand (procedural kit owns the mesh when hasPitKit === true; we only attach partner plates)
      if (b.pitWall != null) {
        const lat = b.pitWall - b.d;
        const ts = lat < 0 ? -1 : 1;
        const has = name => !!partner(i, name);
        const ar = cellAspect('pitWall');
        if (!hasPitKit) {
          const wy = 1.05;
          const x = v => lat + v;
          const span = (v0, v1) => [Math.min(x(v0), x(v1)), Math.max(x(v0), x(v1))];
          S.box(F, x(-0.42), x(0.42), wy, wy + 0.1, -2.6, 2.6, [0.2, 0.21, 0.23]);
          const bank = span(ts * 0.04, ts * 0.36), rail = has('pitWallScreens');
          S.box(F, bank[0], bank[1], wy + 0.1, wy + (rail ? 0.67 : 0.5), -2.45, 2.45, BANK);
          if (!low) {
            const sc = span(ts * 0.026, ts * 0.04);
            for (let k = 0; k < 5; k++) S.box(F, sc[0], sc[1], wy + 0.14, wy + 0.46, -2.2 + k * 0.92, -2.2 + k * 0.92 + 0.72, [0.25, 0.5, 0.8]);
          }
          if (rail) {
            const a2 = cellAspect('pitWallScreens');
            if (!low) for (const fc of [-1.84, -0.61, 0.61, 1.84]) latPlate(i, b, 'pitWallScreens', -ts, lat + ts * 0.036, fc, b.y + wy + 0.585, 0.13 * a2, 0.13);
            for (const fc of low ? [0] : [-1.84, 0, 1.84]) latPlate(i, b, 'pitWallScreens', ts, lat + ts * 0.364, fc, b.y + wy + 0.31, 0.28 * a2, 0.28);
          }
          for (const zz of [-2.5, 2.5]) for (const xx of [-0.36, 0.36]) S.box(F, x(xx - 0.035), x(xx + 0.035), wy, wy + 1.95, zz - 0.035, zz + 0.035, ALU);
          S.box(F, x(-0.85), x(0.85), wy + 1.95, wy + 2.06, -2.75, 2.75, tc);
          S.box(F, x(-0.87), x(0.87), wy + 2.06, wy + 2.1, -2.77, 2.77, [0.9, 0.9, 0.9]);
          if (has('pitWall')) {
            const FH = 0.36, y0 = wy + 1.95 - FH, pw = (FH - 0.04) * ar, ph = FH - 0.04, cy = b.y + y0 + FH / 2;
            S.box(F, x(-0.86), x(0.86), y0, wy + 1.95, -2.76, 2.76, tc);
            for (const side of [-1, 1]) for (const fc of low ? [0] : [-1.84, 0, 1.84]) latPlate(i, b, 'pitWall', side, lat + side * 0.864, fc, cy, pw, ph);
          }
          if (has('pitWallCanopy')) {
            const UH = 0.26, ph = 0.2, pw = ph * cellAspect('pitWallCanopy');
            for (const side of [-1, 1]) {
              const e = span(side * 0.845, side * 0.885);
              S.box(F, e[0], e[1], wy + 2.06, wy + 2.06 + UH, -2.785, 2.785, tc);
              for (const fc of low ? [0] : [-1.84, 0, 1.84]) latPlate(i, b, 'pitWallCanopy', side, lat + side * 0.889, fc, b.y + wy + 2.06 + UH / 2, pw, ph);
            }
          }
          const roof = has('pitWallCanopy') ? 'pitWallCanopy' : (has('pitWall') ? 'pitWall' : null);
          if (roof) {
            S.box(F, x(-0.82), x(0.82), wy + 2.1, wy + 2.102, -2.72, 2.72, tc);
            roofPlate(i, b, roof, lat, b.y + wy + 2.106, 4.4);
          }
          if (has('pitWallSide')) {
            const pw = 0.6, ph = pw / cellAspect('pitWallSide');
            for (const dir of [-1, 1]) {
              const zc = dir * 2.5;
              S.box(F, x(-0.325), x(0.325), wy + 0.1, wy + 1.95, zc - 0.02, zc + 0.02, tc);
              for (const face of low ? [dir] : [dir, -dir]) fwdPlate(i, b, 'pitWallSide', face, lat, zc + face * 0.024, b.y + wy + 1.3, pw, ph);
            }
          }
          if (has('pitBoard')) {
            const zc = -3.45, xc = lat + ts * 0.62, h2 = b.h - ts * 0.5, c2 = Math.cos(h2), s2 = Math.sin(h2);
            const F2 = { x: wx(b, xc, zc), y: b.y, z: wz(b, xc, zc), h: h2 };
            const P2 = (px, py, pz) => [F2.x + px * c2 + pz * s2, F2.y + py, F2.z - px * s2 + pz * c2];
            const arm = span(ts * 0.3, ts * 0.62);
            S.box(F, arm[0], arm[1], wy + 0.58, wy + 0.62, zc - 0.02, zc + 0.02, ALU);
            S.box(F, x(ts * 0.3) - 0.025, x(ts * 0.3) + 0.025, wy - 0.1, wy + 0.62, zc - 0.025, zc + 0.025, ALU);
            S.box(F2, -0.45, 0.45, 0.55, 1.67, -0.016, 0.016, [0.03, 0.03, 0.035]);
            for (let k = 0; k < 3; k++) S.box(F2, -0.4, 0.4, 0.6 + k * 0.24, 0.8 + k * 0.24, -0.021, -0.016, [0.075, 0.075, 0.085]);
            S.box(F2, -0.45, 0.45, 1.33, 1.67, -0.024, -0.016, tc);
            const pw = 0.88, ph = pw / cellAspect('pitBoard'), cy = 1.5;
            plates.push({
              i, name: 'pitBoard', n: [-s2, 0, -c2],
              p: [
                P2(pw / 2, cy - ph / 2, -0.028),
                P2(-pw / 2, cy - ph / 2, -0.028),
                P2(-pw / 2, cy + ph / 2, -0.028),
                P2(pw / 2, cy + ph / 2, -0.028),
              ],
            });
          }
        } else if (b.pitLane != null && Math.abs(b.pitLane - b.pitWall) >= 2.1) {
          // Match the stand placement guard in structures.js. Local depth in
          // pitcomplex.js runs from the fence towards the lane on either side.
          const at = depth => lat + gSide * (0.02 + depth);
          const panel = (d0, d1, y0, y1, f0, f1, color) => {
            const x0 = at(d0), x1 = at(d1);
            S.box(F, Math.min(x0, x1), Math.max(x0, x1), y0, y1, f0, f1, color);
          };
          const centers = low ? [0] : [-1.45, 0, 1.45];
          if (has('pitWall')) {
            const ph = low ? 0.32 : 0.28, pw = ph * ar;
            for (const fc of centers) {
              latPlate(i, b, 'pitWall', gSide, at(0.279), fc, b.y + 0.66, pw, ph);
              latPlate(i, b, 'pitWall', -gSide, at(0.071), fc, b.y + 1.84, pw, ph);
            }
          }
          if (has('pitWallCanopy')) {
            const ph = 0.10, pw = ph * cellAspect('pitWallCanopy');
            for (const fc of centers) {
              latPlate(i, b, 'pitWallCanopy', gSide, at(0.894), fc, b.y + 2.43, pw, ph);
              latPlate(i, b, 'pitWallCanopy', -gSide, at(0.071), fc, b.y + 2.43, pw, ph);
            }
            // Clear both aerials and the narrow nose trims.
            roofPlate(i, b, 'pitWallCanopy', at(0.48), b.y + 2.514, 3.12);
          }
          if (has('pitWallScreens')) {
            // Double-sided header seated on the monitor hood. The displays end
            // at 2.06 m and the canopy light starts at 2.338 m.
            panel(0.124, 0.252, 2.14, 2.31, -2.14, 2.14, BANK);
            const ph = 0.14, pw = ph * cellAspect('pitWallScreens'), cy = b.y + 2.225;
            for (const fc of low ? [0] : [-1.56, -0.52, 0.52, 1.56]) latPlate(i, b, 'pitWallScreens', gSide, at(0.266), fc, cy, pw, ph);
            if (!low) for (const fc of [-1.42, 0, 1.42]) latPlate(i, b, 'pitWallScreens', -gSide, at(0.110), fc, cy, pw, ph);
          }
          if (has('pitWallSide')) {
            // Extend each cheek under the wing, above car height. Both faces
            // are exposed, ahead of the glass rather than inside the console.
            const pw = 0.52, ph = pw / cellAspect('pitWallSide');
            for (const dir of [-1, 1]) {
              const fc = dir * 2.25;
              panel(0.27, 0.83, 1.96, 2.36, fc - 0.03, fc + 0.03, tc);
              for (const face of low ? [dir] : [dir, -dir]) fwdPlate(i, b, 'pitWallSide', face, at(0.55), fc + face * 0.044, b.y + 2.16, pw, ph);
            }
          }
          if (has('pitBoard')) {
            // Hinge the timing board off the upstream post, parallel to the
            // fence and inside the wall footprint, not out over either lane.
            const fc = -2.88, pw = 0.78;
            for (const y of [1.44, 2.12]) panel(0.16, 0.21, y, y + 0.055, fc + 0.43, -2.30, ALU);
            panel(0.138, 0.228, 1.30, 2.32, fc - 0.43, fc + 0.43, tc);
            for (const y of [1.335, 1.56, 1.785]) panel(0.114, 0.138, y, y + 0.19, fc - 0.39, fc + 0.39, [0.03, 0.03, 0.035]);
            latPlate(i, b, 'pitBoard', -gSide, at(0.124), fc, b.y + 2.15, pw, pw / cellAspect('pitBoard'));
          }
        }
      }
    });

    if (S.tris > 0) {
      const geo = own(S.geometry());
      const mat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }));
      const m = new THREE.Mesh(geo, mat);
      m.name = 'pit-dressing';
      m.castShadow = !low && !isNight;
      m.receiveShadow = !low;
      m.userData.skipMirror = true;
      m.userData.skipProbe = true;
      group.add(m);
    }
  }

  // ------------------------------------------------------------------ partner plates & garage sponsor boards
  let panels = 0;
  const byName = {};
  if (brands) {
    for (const g of (ctx.scn && ctx.scn.garageBoards) || []) {
      if (!brands.has(g.team, 'garage')) continue;
      plates.push({
        i: g.team, name: 'garage', n: g.n,
        p: g.pts.map(q => [q[0] + g.n[0] * 0.035, q[1] + g.n[1] * 0.035, q[2] + g.n[2] * 0.035]),
      });
    }
    for (const G of (ctx.scn && ctx.scn.garages) || []) {
      if (!G || !teamsHere[G.team]) continue;
      const i = G.team, d = G.dir, half = G.half, GD = G.depth;
      const has = name => brands.has(i, name);
      const quad = (name, pts, nrm, lift = 0.03) => {
        const n = G.n(nrm[0], nrm[1], nrm[2]);
        plates.push({
          i, name, n,
          p: pts.map(q => { const w = G.p(q[0], q[1], q[2]); return [w[0] + n[0] * lift, w[1] + n[1] * lift, w[2] + n[2] * lift]; }),
        });
      };
      const facing = (name, ca, depth, y0, pw, ph, lift) => quad(
        name,
        [[ca - d * pw / 2, depth, y0], [ca + d * pw / 2, depth, y0], [ca + d * pw / 2, depth, y0 + ph], [ca - d * pw / 2, depth, y0 + ph]],
        [0, -1, 0],
        lift
      );
      const onSide = (name, sx, across, dc, y0, pw, ph) => {
        const aw = sx * d * across, r = -sx * pw / 2;
        quad(name, [[aw, dc - r, y0], [aw, dc + r, y0], [aw, dc + r, y0 + ph], [aw, dc - r, y0 + ph]], [-sx * d, 0, 0]);
      };
      if (has('garageHeader')) {
        const ph = 0.9, pw = ph * cellAspect('garageHeader');
        const bw = 1.26 * ((signs && signs.aspect) || 4.5);
        const ca = Math.min(bw / 2 + 0.35 + pw / 2, half - 0.3 - pw / 2);
        for (const sx of [-1, 1]) facing('garageHeader', sx * ca, 0, 4.5, pw, ph, 0.135);
      }
      for (const [name, sx] of [['garageWallLeft', -1], ['garageWallRight', 1]]) {
        if (!has(name)) continue;
        const ph = 0.8, pw = Math.min(ph * cellAspect(name), GD - G.front - 1.2);
        const wallAcross = hasPitKit ? half * (8.25 / 8.5) - 0.04 : half - 0.1;
        onSide(name, sx, wallAcross, (G.front + GD) / 2, 1.95, pw, pw / cellAspect(name));
      }
      if (has('garageFloor')) {
        const pw = Math.min(4.4, G.split ? 2 * (half / 2 - 1.9) : 4.4);
        const ph = pw / cellAspect('garageFloor');
        const b0 = G.split ? 0.5 : -0.15 - ph;
        const fy = hasPitKit ? 0.090 : 0.038;
        quad('garageFloor', [[-d * pw / 2, b0, fy], [d * pw / 2, b0, fy], [d * pw / 2, b0 + ph, fy], [-d * pw / 2, b0 + ph, fy]], [0, 0, 1], 0.012);
      }
      if (has('garageCabinets') && !low) {
        const pw = 1.5, ph = pw / cellAspect('garageCabinets');
        const backCabDepth = hasPitKit ? GD - 0.92 : GD - 0.75;
        for (const ca of G.split ? [-(half - 1.75), -1.75, 1.75, half - 1.75] : [-(half - 1.75), half - 1.75]) {
          facing('garageCabinets', ca, backCabDepth, 0.14, pw, ph, 0.025);
        }
        const sideCabAcross = hasPitKit ? half * (8.25 / 8.5) - 0.72 : half - 0.82;
        for (const sx of [-1, 1]) onSide('garageCabinets', sx, sideCabAcross, 2.6, 0.32, pw, ph);
      }
    }
    const pos = [], nor = [], uvs = [], idx = [];
    for (const pl of plates) {
      const r = brands.uv(pl.i, pl.name);
      if (!r) continue;
      const ua = pl.uf ? r[0] + (r[2] - r[0]) * pl.uf[0] : r[0];
      const ub = pl.uf ? r[0] + (r[2] - r[0]) * pl.uf[1] : r[2];
      const b0 = pos.length / 3;
      const P = pl.p;
      const UV = [[ua, r[1]], [ub, r[1]], [ub, r[3]], [ua, r[3]]];
      for (let k = 0; k < 4; k++) {
        const nn = pl.ns ? pl.ns[k === 1 || k === 2 ? 1 : 0] : pl.n;
        pos.push(P[k][0], P[k][1], P[k][2]);
        nor.push(nn[0], nn[1], nn[2]);
        uvs.push(UV[k][0], UV[k][1]);
      }
      const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2];
      const vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2];
      const dd = (uy * vz - uz * vy) * pl.n[0] + (uz * vx - ux * vz) * pl.n[1] + (ux * vy - uy * vx) * pl.n[2];
      if (dd >= 0) idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
      else idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
      panels++;
      byName[pl.name] = (byName[pl.name] || 0) + 1;
    }
    if (panels) {
      const geo = own(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx);
      const mat = own(new THREE.MeshStandardMaterial({
        map: brands.tex,
        roughness: 0.55,
        metalness: 0.1,
        emissive: 0xffffff,
        emissiveMap: brands.tex,
        emissiveIntensity: isNight ? 0.55 : 0,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }));
      const m = new THREE.Mesh(geo, mat);
      m.name = 'pit-brands';
      m.renderOrder = 2;
      m.castShadow = false;
      m.receiveShadow = !low;
      m.userData.skipMirror = true;
      m.userData.skipProbe = true;
      group.add(m);
    }
  }

  let board = null;
  let boardNames = 0;
  if (ctx.scn && ctx.scn.garages && boardRows.some(r => (r.top && r.top.length) || (r.row && r.row.length))) {
    try {
      const hero = new Set((cars || []).filter(c => c && c.isPlayer).map(c => teamIdx(c.teamId)));
      board = own(buildBoardAtlas({
        teams: teamsHere,
        rows: boardRows,
        surfaces: surfaces.map(sf => ({ board: sf.garage, bar: sf.garageBar })),
        hero,
        quality,
        aniso,
      }));
      const pos = [], nor = [], uvs = [], idx = [];
      for (const G of ctx.scn.garages) {
        if (!G || !teamsHere[G.team]) continue;
        const pieces = board.pieces(G.team);
        if (!pieces.length) continue;
        boardNames += board.names(G.team);
        const d = G.dir, n = G.n(0, -1, 0);
        const W = Math.min(BOARD.width, 2 * G.half - 0.6);
        const top = Math.min(BOARD.y1, G.height - 0.28);
        for (const pc of pieces) {
          const a0 = -d * W / 2 + d * W * pc.f0;
          const a1 = -d * W / 2 + d * W * pc.f1;
          const y0 = top - pc.y1, y1 = top - pc.y0;
          const b0 = pos.length / 3, r = pc.uv;
          const P = [[a0, y0], [a1, y0], [a1, y1], [a0, y1]].map(q => G.p(q[0], G.depth - 0.095, q[1]));
          const UV = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
          for (let k = 0; k < 4; k++) {
            pos.push(P[k][0], P[k][1], P[k][2]);
            nor.push(n[0], n[1], n[2]);
            uvs.push(UV[k][0], UV[k][1]);
          }
          const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2];
          const vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2];
          const dd = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
          if (dd >= 0) idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
          else idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
        }
        for (const g of ctx.scn.garageBoards || []) {
          if (g.team === G.team) g.above = top - (G.boardTop || 2.55) + 0.08;
        }
      }
      if (idx.length) {
        const geo = own(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(idx);
        const mat = own(new THREE.MeshStandardMaterial({
          map: board.tex,
          roughness: 0.6,
          metalness: 0.05,
          emissive: 0xffffff,
          emissiveMap: board.tex,
          emissiveIntensity: isNight ? 0.55 : 0.12,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }));
        const m = new THREE.Mesh(geo, mat);
        m.name = 'pit-board';
        m.renderOrder = 2;
        m.castShadow = false;
        m.receiveShadow = false;
        m.userData.skipMirror = true;
        m.userData.skipProbe = true;
        group.add(m);
      }
    } catch (e) {
      console.warn('[pit lane] partner board', e);
      board = null;
    }
  }

  const MAX_BOXES = boxes.length;
  const allSimplePools = [];

  // ------------------------------------------------------------------ Live 3-aspect release LEDs + boom-tip LED (1 draw call)
  const ledGeo = own(new THREE.BoxGeometry(1, 1, 1));
  const ledMat = own(new THREE.MeshBasicMaterial({ toneMapped: false }));
  const ledPool = makeSimplePool(ledGeo, ledMat, MAX_BOXES * 16, 'release-lights', true, false, false);
  group.add(ledPool);
  allSimplePools.push(ledPool);

  // Subtle night pit-box release glow light (1 single non-shadow light following nearest active box on high)
  let boxLampLight = null;
  if (isNight && high) {
    boxLampLight = new THREE.PointLight(0xff2222, 0, 11, 2);
    boxLampLight.name = 'pit-release-glow';
    boxLampLight.layers.enable(1);
    (scene || group).add(boxLampLight);
  }

  const C_RED_ON = new THREE.Color(2.4, 0.08, 0.06);
  const C_RED_OFF = new THREE.Color(0.06, 0.012, 0.012);
  const C_AMB_ON = new THREE.Color(2.5, 1.35, 0.05);
  const C_AMB_OFF = new THREE.Color(0.05, 0.032, 0.008);
  const C_GRN_ON = new THREE.Color(0.10, 2.6, 0.34);
  const C_GRN_OFF = new THREE.Color(0.008, 0.045, 0.014);
  const C_TIP_OFF = new THREE.Color(0.04, 0.045, 0.055);

  // ------------------------------------------------------------------ Reusable math scratch (zero per-frame alloc)
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3(1, 1, 1);
  const _eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const _projScreen = new THREE.Matrix4();
  const _frustum = new THREE.Frustum();
  const _sphere = new THREE.Sphere(new THREE.Vector3(), 10.5);

  function pushLed(x, y, z, yaw, sx, sy, sz, col) {
    if (!ledPool || ledPool.userData.n >= ledPool.userData.max) return;
    const idx = ledPool.userData.n++;
    _pos.set(x, y, z);
    _eul.set(0, yaw, 0, 'YXZ');
    _quat.setFromEuler(_eul);
    _scale.set(sx, sy, sz);
    _m4.compose(_pos, _quat, _scale);
    ledPool.setMatrixAt(idx, _m4);
    ledPool.setColorAt(idx, col);
  }

  // ------------------------------------------------------------------ Per-team pit box state (stop timing, release lamp, tyre set)
  const states = teamsHere.map((t, i) => createTeamBoxState(i, t.id));
  group.userData.states = states;
  group.userData.boxes = boxes;

  const service = await createPitService({ ctx, group, own, teamsHere, colsOf, slotsOf, brands, meshes, aniso, pushLed })
    .catch(e => { console.warn('[pit lane] service', e); return null; });

  // Only permanent dressing on the garage apron is solid in the driven world.
  if (world && world.solids && typeof world.solids.add === 'function') {
    const apronSolids = buildPitApronSolids(boxes, { sg, low, hasPitKit, spacing });
    if (apronSolids.length) world.solids.add(apronSolids, { tag: 'pit-apron' });
  }

  const seenIn = new Map();
  const driveAdapterOut = { cars: [], snapshot: { t: 0, weather: { rain: 0, wetness: 0 }, events: [] } };
  let renderClock = 0;
  let lastVisibleBoxes = 0;

  const CULL_DIST = 750;

  function emitGantryLights(b, lamp, flashOn) {
    let cR = C_RED_OFF, cA = C_AMB_OFF, cG = C_GRN_OFF, cTip = C_TIP_OFF;
    if (lamp === LAMP_STATE.RED) {
      cR = C_RED_ON; cTip = C_RED_ON;
    } else if (lamp === LAMP_STATE.GREEN) {
      cG = C_GRN_ON; cTip = C_GRN_ON;
    } else if (lamp === LAMP_STATE.AMBER) {
      cA = C_AMB_ON; cTip = C_AMB_ON;
    } else if (lamp === LAMP_STATE.AMBER_FLASH) {
      cA = flashOn ? C_AMB_ON : C_AMB_OFF;
      cR = flashOn ? C_RED_OFF : C_RED_ON;
      cTip = flashOn ? C_AMB_ON : C_TIP_OFF;
    } else if (lamp === LAMP_STATE.UNSAFE_FLASH) {
      cR = flashOn ? C_RED_ON : C_RED_OFF;
      cA = flashOn ? C_AMB_OFF : C_AMB_ON;
      cTip = flashOn ? C_RED_ON : C_AMB_ON;
    }

    if (hasPitKit) {
      // Exact smoked bezel slots on pitcomplex.js pit_stop_gantry (driver face fwd = +2.116, TV repeater face fwd = +2.382)
      const pw = 0.25 * b.gntSz;
      for (const fOff of [2.116, 2.382]) {
        const lx = wx(b, b.gntBoxLat, fOff);
        const lz = wz(b, b.gntBoxLat, fOff);
        pushLed(lx, b.y + 3.575, lz, b.h, pw, 0.095, 0.024, cR);
        pushLed(lx, b.y + 3.425, lz, b.h, pw, 0.095, 0.024, cA);
        pushLed(lx, b.y + 3.275, lz, b.h, pw, 0.095, 0.024, cG);
      }
      // Outer boom-tip status beacon facing into pit fast lane
      const tipLat = sg * (b.rawFront - 5.42 * b.gntSz) - sg * 0.018;
      pushLed(wx(b, tipLat, 0), b.y + 4.14, wz(b, tipLat, 0), b.h, 0.026, 0.13, 0.22, cTip);
    } else {
      const spot = legacyLampSpots[b.i];
      if (spot) {
        for (const side of [-1, 1]) {
          const sx = spot.x + side * 0.08 * b.sh;
          const sz = spot.z + side * 0.08 * b.ch;
          pushLed(sx - 0.17 * b.ch, spot.y, sz + 0.17 * b.sh, b.h, 0.16, 0.16, 0.02, cR);
          pushLed(sx, spot.y, sz, b.h, 0.14, 0.14, 0.02, cA);
          pushLed(sx + 0.17 * b.ch, spot.y, sz - 0.17 * b.sh, b.h, 0.16, 0.16, 0.02, cG);
        }
      }
    }
  }

  // ------------------------------------------------------------------ per-frame update
  function update(dt, snapshot, opts = {}) {
    const speed = opts.speed != null ? opts.speed : 1;
    const paused = !!opts.paused;
    const dtReal = clamp(dt || 0, 0, 0.1);
    const dts = paused ? 0 : Math.min(dtReal * clamp(speed, 0, 16), 0.35);
    // Support both Watched mode (ctx.cars + snapshot) and shared Drive mode (opts.driveWorld)
    let activeCars = cars;
    let activeSnap = snapshot;
    if (opts.driveWorld) {
      const adapted = buildDrivePitSnapshot(opts.driveWorld, opts.driveCars || cars, driveAdapterOut);
      activeCars = adapted.cars;
      activeSnap = adapted.snapshot;
    }
    if (!paused) renderClock += dts;

    // Track each car's compound BEFORE it crosses into the pit stop so the old tyre is always exact
    for (let i = 0; i < activeCars.length; i++) {
      const c = activeCars[i];
      if (!c) continue;
      if (c.inPit && c.pitPhase !== 'stop' && c.pitPhase !== 'out') {
        seenIn.set(c.id, c.fromCompound || c.compound || 'M');
      } else if (!c.inPit) {
        seenIn.delete(c.id);
      }
    }

    ledPool.userData.n = 0;
    if (service) service.begin(activeSnap && activeSnap.weather && activeSnap.weather.wetness);

    // Frustum & camera position: lamps are only written for boxes the camera can see
    const cam = opts.camera || ctx.camera || null;
    let hasCam = false;
    let camX = 0, camY = 0, camZ = 0;
    if (cam && cam.projectionMatrix && cam.matrixWorldInverse) {
      camX = cam.position.x; camY = cam.position.y; camZ = cam.position.z;
      _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      hasCam = true;
    }

    const flashOn = (Math.floor(renderClock * 4.5) & 1) === 0;
    const driveFlag = isDriveMode || !!opts.driveWorld;
    let visBoxes = 0;
    let bestLightDistSq = 1e9;
    let bestLightBox = null;
    let bestLightLamp = LAMP_STATE.OFF;

    // Every box steps its O(1) state machine (stop timing, release lamp, tyre set); visible boxes show their lamps
    for (let bi = 0; bi < boxes.length; bi++) {
      const b = boxes[bi];
      const S = states[bi];
      stepTeamBoxState(S, {
        box: b,
        cars: activeCars,
        snapshot: activeSnap,
        path,
        seenIn,
        dts,
        dtReal: paused ? 0 : dtReal,
        isDriveMode: driveFlag,
      });

      let dist = 0;
      if (hasCam) {
        const dx = b.x - camX, dy = (b.y + 1.5) - camY, dz = b.z - camZ;
        dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > CULL_DIST) continue;
        _sphere.center.set(b.x, b.y + 1.5, b.z);
        _sphere.radius = Math.max(22.0, dist * 0.14);
        if (!_frustum.intersectsSphere(_sphere)) continue;
      }
      visBoxes++;

      if (service && S.crewAlpha > 0) {
        const actor = opts.driveWorld && S.car ? (opts.driveCars || cars)[S.car.slot] : S.car;
        service.draw(b, S, dist, renderClock, actor);
      }

      // Gantry 3-aspect release light + outer boom tip beacon
      emitGantryLights(b, S.lamp, flashOn);
      if (boxLampLight && S.lamp !== LAMP_STATE.OFF) {
        const dSq = dist * dist;
        if (dSq < bestLightDistSq) {
          bestLightDistSq = dSq;
          bestLightBox = b;
          bestLightLamp = S.lamp;
        }
      }
    }

    // Update optional single night release PointLight
    if (boxLampLight) {
      if (bestLightBox && bestLightLamp !== LAMP_STATE.OFF) {
        boxLampLight.position.set(wx(bestLightBox, bestLightBox.gntBoxLat, 1.8), bestLightBox.y + 3.25, wz(bestLightBox, bestLightBox.gntBoxLat, 1.8));
        if (bestLightLamp === LAMP_STATE.GREEN) {
          boxLampLight.color.setHex(0x22ff55);
          boxLampLight.intensity = 6.5;
        } else if (bestLightLamp === LAMP_STATE.AMBER || bestLightLamp === LAMP_STATE.AMBER_FLASH) {
          boxLampLight.color.setHex(0xffaa11);
          boxLampLight.intensity = (bestLightLamp === LAMP_STATE.AMBER || flashOn) ? 6.0 : 1.5;
        } else {
          boxLampLight.color.setHex(0xff2222);
          boxLampLight.intensity = (bestLightLamp === LAMP_STATE.UNSAFE_FLASH && !flashOn) ? 2.0 : 5.5;
        }
      } else {
        boxLampLight.intensity = 0;
      }
    }

    // Commit GPU buffers (keep visible=true; count===0 skips the draw)
    for (let i = 0; i < allSimplePools.length; i++) {
      const m = allSimplePools[i];
      m.count = m.userData.n;
      m.visible = true;
      if (m.count > 0) {
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    }

    if (service) service.endFrame(warmupUpdatesLeft > 0);
    if (warmupUpdatesLeft > 0) {
      armWarmupSlot();
      if (dt > 0) warmupUpdatesLeft--;
    }

    lastVisibleBoxes = visBoxes;
  }

  // Keep one zero-scale lamp armed across init + first 6 rendered frames AND whenever the renderer
  // switches tier/shadow/post state mid-session, so the lamp shader links ONCE before any pit stop.
  let warmupUpdatesLeft = 6;
  const seenRenderSigs = new Set();
  function noteRenderState(renderer, sc) {
    if (!renderer || (sc && sc.overrideMaterial)) return;
    const sig = (renderer.shadowMap && renderer.shadowMap.enabled ? 1 : 0)
      | (renderer.getRenderTarget() ? 2 : 0)
      | ((renderer.toneMapping | 0) << 2);
    if (!seenRenderSigs.has(sig)) {
      seenRenderSigs.add(sig);
      if (warmupUpdatesLeft < 3) warmupUpdatesLeft = 3;
    }
  }
  const pitDressing = group.getObjectByName('pit-dressing');
  if (pitDressing) pitDressing.onBeforeRender = noteRenderState;
  ledPool.onBeforeRender = noteRenderState;

  function armWarmupSlot() {
    if (ledPool.count !== 0) return;
    _m4.makeScale(0, 0, 0);
    ledPool.setMatrixAt(0, _m4);
    ledPool.setColorAt(0, C_RED_OFF);
    ledPool.instanceColor.needsUpdate = true;
    ledPool.instanceMatrix.needsUpdate = true;
    ledPool.count = 1;
    ledPool.visible = true;
  }

  // ------------------------------------------------------------------ carState(car) contract
  // The rigid hub slide and the crew's free wheel paths meet exactly at handoff.
  // If the service models are unavailable, keep the car complete on the ground.
  const pitVisualOut = {
    active: false,
    swapStage: 'none',
    wheelOut: [0, 0, 0, 0],
    wheelSpinOff: [0, 0, 0, 0],
    wheelInHands: [false, false, false, false],
    overrideTyres: false,
    displayCompound: 'M',
    displayWear: 0,
    displayFlatSpot: null,
  };
  const carStateOut = {
    lift: 0,
    pitch: 0,
    compound: 'M',
    pitVisual: pitVisualOut,
  };

  function carState(c) {
    if (!c || !c.inPit) return null;
    const S = states[teamIdx(c.teamId)];
    if (!S || S.stage !== 'work') return null;
    const cid = c.id || c.driverId;
    if (S.car !== c && S.carId !== cid) return null;
    const ch = S.choreo;
    if (service) {
      carStateOut.lift = S.lift;
      carStateOut.pitch = S.pitch;
      pitVisualOut.wheelOut = ch.wheelOut;
      pitVisualOut.wheelSpinOff = ch.wheelSpinOff;
      pitVisualOut.wheelInHands = ch.wheelInHands;
    }
    carStateOut.compound = ch.displayCompound || (ch.swapCommitted ? S.to : S.old);
    pitVisualOut.active = !!ch.active;
    pitVisualOut.swapStage = ch.swapStage;
    pitVisualOut.overrideTyres = true;
    pitVisualOut.displayCompound = carStateOut.compound;
    pitVisualOut.displayWear = ch.swapCommitted ? 0 : (c.wear != null ? c.wear : 0.45);
    pitVisualOut.displayFlatSpot = null;
    return carStateOut;
  }

  // Populate the initial idle state
  update(0, null, {});

  return {
    group,
    update,
    carState,
    get stats() {
      return {
        figures: service ? service.stats.figures : 0,
        service: service ? { ...service.stats } : null,
        stages: states.map(s => s.stage[0]).join(''),
        visibleBoxes: lastVisibleBoxes,
        hasPitKit: !!hasPitKit,
        panels,
        brandCells: brands ? brands.cells : 0,
        brandAtlas: brands ? [brands.width, brands.height] : null,
        plates: byName,
        board: board ? { names: boardNames, logos: board.logos, drawn: board.drawn, size: [board.width, board.height] } : null,
      };
    },
    boardReady: board ? board.ready.then(() => true, () => false) : Promise.resolve(true),
    partnerOf(teamId, name) {
      const i = teamsHere.findIndex(t => t.id === teamId);
      return i < 0 || !brands ? null : brands.brand(i, name);
    },
    get brandCanvas() { return brands ? brands.canvas : null; },
    dispose() {
      if (service) service.dispose();
      if (world && world.solids && typeof world.solids.removeTag === 'function') {
        world.solids.removeTag('pit-apron');
      }
      for (let i = 0; i < allSimplePools.length; i++) allSimplePools[i].dispose();
      for (let i = 0; i < disposables.length; i++) {
        const d = disposables[i];
        if (d && typeof d.dispose === 'function') d.dispose();
      }
      group.removeFromParent();
      if (boxLampLight) boxLampLight.removeFromParent();
    },
  };
}
