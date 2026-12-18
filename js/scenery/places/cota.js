// Circuit of the Americas (Austin): sculpted 77m crimson steel-veil observation tower with
// cross-braced ribs & mullioned panoramic sky-deck, full Austin360 Amphitheatre curved tensile
// canopy shell & truss masts, Texas limestone paddock pavilions, and FIA race control tower.
import {
  controlTower,
  canopyRoof,
  roofPlant,
  architecturalPodium,
  localFrame,
  matOf,
} from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

// Corner-exact rotated-rectangle reserve so no trunk (<3 m) or Texas live-oak crown intersects walls, sails, or roofs.
function reserveRect(kit, x, z, w, d, rot, pad = 3) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const cell = Math.max(8, Math.min(16, Math.min(w, d)));
  const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
  const sx = w / nx, sz = d / nz, r = 0.5 * Math.hypot(sx, sz) + pad;
  for (let ix = 0; ix < nx; ix++) {
    const lx = ((ix + 0.5) / nx - 0.5) * w;
    for (let iz = 0; iz < nz; iz++) {
      const lz = ((iz + 0.5) / nz - 0.5) * d;
      kit.reserve({ x: x + lx * cs + lz * sn, z: z - lx * sn + lz * cs, r });
    }
  }
}

// Sculpted 77m COTA Observation Tower + integrated Austin360 Amphitheatre Canopy Complex
function buildObservationTowerAndAmphitheatre(ctx, x, z, rot) {
  const { kit, quality } = ctx;
  const hi = quality === 'high', low = quality === 'low';
  const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
  const baseY = kit.groundRange(x, z, 34, 34, rot).lo;
  const { pt: toW } = localFrame(x, baseY, z, rot);
  // Explicit reservation for Observation Tower plaza (r=21m) + crimson steel veil fan (since y: baseY skips auto-reserve!)
  kit.reserve({ x, z, r: 34 });
  const [veilX, , veilZ] = toW(0, 0, 24);
  reserveRect(kit, veilX, veilZ, 44, 34, rot, 10);

  // 1. Stepped Texas-limestone circular plaza plinth & mullioned glazed atrium lobby drum
  const podSides = kit.q(14, 22, 28);
  if (!low) {
    // Broad lower Texas limestone terrace plaza step
    kit.cylinder({ x, y: baseY - 1.2, z, r: 21.0, rTop: 20.2, h: 2.0, color: '#d4cab6', sides: podSides, reserve: false });
  }
  const pod = kit.cylinder({ x, y: baseY, z, r: 16.5, rTop: 15.8, h: 3.4, color: '#ded5c3', sides: podSides });
  kit.cylinder({ x, y: pod.top, z, r: 9.4, rTop: 9.0, h: 5.0, color: '#587f9a', mat: mGlass, sides: kit.q(12, 18, 24), reserve: false });
  if (!low) {
    // Vertical charcoal-steel lobby curtain-wall mullions & overhanging entrance visor ring
    const nLobM = hi ? 18 : 12;
    for (let i = 0; i < nLobM; i++) {
      const a = (i / nLobM) * Math.PI * 2;
      const [mx, my, mz] = toW(Math.cos(a) * 9.3, 3.4, Math.sin(a) * 9.3);
      kit.box({ x: mx, y: my, z: mz, w: 0.24, d: 0.24, h: 5.1, rot, color: '#2b3038', mat: mMetal, reserve: false });
    }
    kit.cylinder({ x, y: pod.top + 5.0, z, r: 11.4, rTop: 11.0, h: 0.55, color: '#f2f1ed', mat: mMetal, sides: podSides, reserve: false });
    kit.cylinder({ x, y: pod.top + 5.55, z, r: 11.5, rTop: 11.4, h: 0.28, color: '#c82924', mat: mMetal, sides: podSides, reserve: false });
  }

  // 2. Tapered charcoal-steel elevator core rising 68m + panoramic mullioned glass elevator shaft
  kit.cylinder({ x, y: pod.top, z, r: 3.6, rTop: 2.8, h: 66.0, color: '#393e46', mat: mMetal, sides: kit.q(10, 14, 18), reserve: false });
  kit.box({ x, y: pod.top + 3.0, z, w: 3.2, d: 8.2, h: 59.0, rot, color: '#6b94b0', mat: mGlass, reserve: false });
  if (!low) {
    // Structural steel collar rings & elevator guide rails along the 66m core shaft
    for (let cy = 11.0; cy <= 61.0; cy += 7.2) {
      const rCol = 3.85 - (cy / 68.0) * 0.75;
      kit.cylinder({ x, y: baseY + cy, z, r: rCol, rTop: rCol, h: 0.42, color: '#272c33', mat: mMetal, sides: 14, reserve: false });
      // Panoramic glass shaft horizontal transom bars
      kit.box({ x, y: baseY + cy, z, w: 3.45, d: 8.45, h: 0.20, rot, color: '#272c33', mat: mMetal, reserve: false });
    }
    // Vertical steel corner mullions framing the panoramic glass elevator shaft
    for (const sx of [-1.62, 1.62]) {
      for (const sz of [-4.12, 4.12]) {
        const [ex, ey, ez] = toW(sx, 6.4, sz);
        kit.box({ x: ex, y: ey, z: ez, w: 0.22, d: 0.22, h: 59.0, rot, color: '#2a2f37', mat: mMetal, reserve: false });
      }
    }
  }

  // 3. Cantilevered Architectural Panoramic Sky-Deck at h = 65m (with under-deck radial brackets,
  //    24 curtain-wall mullions, outer open-air glass viewing walkway & twin lightning spires!)
  const deckY = baseY + 65.0;
  const deckSides = kit.q(14, 22, 30);
  const deckFloor = kit.cylinder({ x, y: deckY, z, r: 9.8, rTop: 12.0, h: 1.8, color: '#e8e4da', sides: deckSides, reserve: false });
  const deckGlass = kit.cylinder({ x, y: deckFloor.top, z, r: 10.6, rTop: 11.2, h: 4.8, color: '#4d7896', mat: mGlass, sides: deckSides, reserve: false });
  kit.cylinder({ x, y: deckGlass.top, z, r: 12.8, rTop: 12.2, h: 1.25, color: '#f2f1ed', mat: mMetal, sides: deckSides, reserve: false });
  if (!low) {
    // Radial structural steel cantilever fin brackets under the flared observation deck
    const nBrk = hi ? 16 : 10;
    for (let i = 0; i < nBrk; i++) {
      const a = (i / nBrk) * Math.PI * 2;
      kit.beam({
        from: toW(Math.cos(a) * 3.1, 61.2, Math.sin(a) * 3.1),
        to: toW(Math.cos(a) * 11.6, 65.4, Math.sin(a) * 11.6),
        thick: 0.34, color: '#343942', mat: mMetal,
      });
    }
    // 24 vertical dark aluminium curtain-wall mullions + horizontal transom ring around sky-deck glazing
    const nMul = hi ? 24 : 16;
    for (let i = 0; i < nMul; i++) {
      const a = (i / nMul) * Math.PI * 2;
      const [mx, my, mz] = toW(Math.cos(a) * 11.15, 66.8, Math.sin(a) * 11.15);
      kit.box({ x: mx, y: my, z: mz, w: 0.18, d: 0.28, h: 4.8, rot: rot - a, color: '#262b33', mat: mMetal, reserve: false });
    }
    kit.cylinder({ x, y: deckFloor.top + 3.0, z, r: 11.25, rTop: 11.25, h: 0.16, color: '#262b33', mat: mMetal, sides: deckSides, reserve: false });
    // Cantilevered open-air viewing walkway ring + tinted glass safety balustrade + stainless handrail!
    kit.cylinder({ x, y: deckFloor.top - 0.15, z, r: 13.0, rTop: 13.1, h: 0.38, color: '#d8d4ca', mat: mMetal, sides: deckSides, reserve: false });
    kit.cylinder({ x, y: deckFloor.top + 0.23, z, r: 12.95, rTop: 12.95, h: 1.05, color: '#789eb8', mat: mGlass, sides: deckSides, reserve: false });
    kit.cylinder({ x, y: deckFloor.top + 1.28, z, r: 13.02, rTop: 13.02, h: 0.12, color: '#dce0e8', mat: mMetal, sides: deckSides, reserve: false });
    // Crimson roof fascia rim + rooftop mechanical drum + dual tapered silver lightning spires
    kit.cylinder({ x, y: deckGlass.top + 1.25, z, r: 12.5, rTop: 12.3, h: 0.42, color: '#c82924', mat: mMetal, sides: deckSides, reserve: false });
    kit.cylinder({ x, y: deckGlass.top + 1.67, z, r: 5.6, rTop: 5.2, h: 2.0, color: '#70757e', mat: mMetal, sides: 14, reserve: false });
    for (const sx of [-2.4, 2.4]) {
      const [spX, spY, spZ] = toW(sx, 74.8, -1.2);
      kit.cylinder({ x: spX, y: spY, z: spZ, r: 0.22, rTop: 0.06, h: 9.5, sides: 8, color: '#d4dae2', mat: mMetal, reserve: false });
    }
  }

  // 4. Iconic 80m Sweeping Crimson Steel-Tube Veil with Cross-Bracing Rings & Core Tie-Back Struts!
  const nRibs = kit.q(7, 13, 19);
  const segs = kit.q(6, 12, 16);
  const crimson = '#cf2822';
  const darkRed = '#911b17';

  // Precompute full 2D grid of veil nodes [r][k] so ribs, cross-bracing rings, tie-backs & canopy lock cleanly!
  const grid = [];
  for (let r = 0; r < nRibs; r++) {
    const f = nRibs === 1 ? 0 : (r / (nRibs - 1)) * 2 - 1;
    const pts = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const spread = (1 - Math.pow(t, 0.54)) * 21.0 + Math.pow(t, 2.8) * 6.0 + 2.4;
      const lx = f * spread;
      const lz = (1 - t) * (1 - t) * 26.5 - Math.sin(t * Math.PI) * 5.2 + Math.pow(t, 3.8) * 15.8;
      const ly = 5.4 + t * 74.2 + Math.sin(t * Math.PI) * 3.6 - Math.abs(f) * (1 - t) * 2.2;
      pts.push(toW(lx, ly, lz));
    }
    grid.push(pts);
    const thick = Math.abs(f) < 0.35 ? 0.68 : 0.50;
    for (let k = 0; k < segs; k++) {
      kit.beam({ from: pts[k], to: pts[k + 1], thick, color: r % 2 === 0 ? crimson : darkRed, mat: mMetal });
    }
  }

  // Transverse structural steel cross-bracing rings & spine tie-back struts (med/high)
  if (!low) {
    const ringKs = hi ? [0, 2, 4, 6, 8, 10, 12, 14, 16] : [0, 3, 6, 9, 12];
    for (const k of ringKs) {
      if (k > segs) continue;
      const rTh = k === 0 || k === segs ? 0.58 : 0.34;
      const rCol = k === 0 || k === segs ? '#e23a32' : '#9c1e1a';
      for (let r = 0; r < nRibs - 1; r++) {
        kit.beam({ from: grid[r][k], to: grid[r + 1][k], thick: rTh, color: rCol, mat: mMetal });
      }
      // Structural steel tie-back struts connecting veil spine solidly into the central charcoal elevator core!
      if (k >= 2 && k <= segs - 2) {
        const midR = Math.floor(nRibs / 2);
        const yCore = grid[midR][k][1] - baseY;
        if (yCore > 8 && yCore < 66) {
          for (const dr of [-3, 0, 3]) {
            const rr = Math.max(0, Math.min(nRibs - 1, midR + dr));
            kit.beam({ from: toW(0, yCore, 0), to: grid[rr][k], thick: 0.32, color: '#3c414a', mat: mMetal });
          }
        }
      }
    }
  }

  // Sculpted Multi-Band Red Translucent Shade Canopy woven seamlessly along the lower tower veil fan!
  if (low) {
    const fanA = [], fanB = [];
    for (let r = 0; r < nRibs; r++) {
      fanA.push(grid[r][0]);
      fanB.push(grid[r][Math.min(2, segs)]);
    }
    kit.ribbon({ a: fanA, b: fanB, color: '#b92622', under: '#691815' });
  } else {
    const kMax = Math.max(3, Math.round(segs * 0.34));
    for (let k = 0; k < kMax; k++) {
      const stripA = [], stripB = [];
      for (let r = 0; r < nRibs; r++) {
        stripA.push(grid[r][k]);
        stripB.push(grid[r][k + 1]);
      }
      kit.ribbon({ a: stripA, b: stripB, color: k % 2 === 0 ? '#c42722' : '#b2221e', under: '#6c1714' });
    }
  }

  // 5. GERMANIA / AUSTIN360 AMPHITHEATRE CANOPY SHELL, TRUSS MASTS & TERRACED BOWL (med/high only!)
  //    Extends cleanly forward along rot = 2.55 (verified 35m..68m clear of track on every point!)
  if (!low) {
    const [stgX, stgY, stgZ] = toW(0, 0, 29);
    if (safePlace(ctx, stgX, stgZ, 24)) {
      // Reserve full Amphitheatre stage, canopy shell, raked masts/tie-backs (lx +/-35.5, lz 21..45) & 5-tier seating bowl (lz 38..66)
      reserveRect(kit, stgX, stgZ, 74, 38, rot, 10);
      const [bowlCX, , bowlCZ] = toW(0, 0, 52);
      reserveRect(kit, bowlCX, bowlCZ, 58, 30, rot, 10);

      // A. Elevated Texas Limestone & Charcoal Concert Stage Deck + Acoustic Proscenium Backdrop
      kit.box({ x: stgX, y: baseY - 1.0, z: stgZ, w: 42.0, d: 15.0, h: 2.8, rot, color: '#d8cfc0', reserve: false });
      kit.box({ x: stgX, y: baseY + 1.8, z: stgZ, w: 38.0, d: 12.8, h: 0.45, rot, color: '#33363c', reserve: false });
      // Acoustic louvered stage back wall + twin dark-steel audio/LED rigging wing towers flanking the stage!
      const [bwX, bwY, bwZ] = toW(0, 2.2, 23.0);
      kit.box({ x: bwX, y: bwY, z: bwZ, w: 26.0, d: 1.4, h: 9.5, rot, color: '#2d3139', mat: mMetal, reserve: false });
      for (const sx of [-1, 1]) {
        const [wx, wy, wz] = toW(sx * 16.5, 2.2, 26.5);
        kit.box({ x: wx, y: wy, z: wz, w: 5.6, d: 3.4, h: 11.8, rot, color: '#242830', mat: mMetal, reserve: false });
        // Vertical crimson trim framing the stage wings & crisp white acoustic LED screen panel
        kit.box({ x: wx, y: wy + 3.0, z: wz, w: 4.4, d: 3.55, h: 5.4, rot, color: '#365878', mat: mGlass, reserve: false });
        kit.box({ x: wx, y: wy + 11.8, z: wz, w: 6.0, d: 3.8, h: 0.55, rot, color: '#c82924', mat: mMetal, reserve: false });
      }

      // B. Soaring Double-Curved White Tension-Fabric Amphitheatre Canopy Shell (48m wide x 23m deep!)
      //    Sculpted hyperbolic-paraboloid swoop rising boldly high over the front stage edge!
      const uSegs = hi ? 14 : 10;
      const vBands = 3;
      const canopyGrid = [];
      for (let v = 0; v <= vBands; v++) {
        const vf = v / vBands; // 0 = rear behind stage (lz=19), 1 = bold front cantilevered crest over bowl (lz=43)!
        const row = [];
        const halfW = 19.5 + vf * 7.5; // fans wider toward audience (39m -> 54m!)
        const lz = 19.5 + vf * 23.5;
        for (let u = 0; u <= uSegs; u++) {
          const uf = (u / uSegs) * 2 - 1; // -1 .. +1 lateral
          const lx = uf * halfW;
          // Iconic swooping gull-wing arch: lifts high at the front peak and sweeps gracefully down toward flanks!
          const archCurve = Math.cos(uf * Math.PI * 0.48);
          const frontLift = vf * 8.2 + Math.sin(vf * Math.PI) * 1.8;
          const ly = 11.2 + frontLift * (0.55 + 0.45 * archCurve) + archCurve * 4.4 - uf * uf * 2.4;
          row.push(toW(lx, ly, lz));
        }
        canopyGrid.push(row);
      }
      for (let v = 0; v < vBands; v++) {
        kit.ribbon({ a: canopyGrid[v], b: canopyGrid[v + 1], color: '#f3f2ed', under: '#c4bfb4' });
      }
      // Bold crimson architectural structural edge beam along the sweeping front lip & structural under-canopy ribs!
      for (let u = 0; u < uSegs; u++) {
        kit.beam({ from: canopyGrid[vBands][u], to: canopyGrid[vBands][u + 1], thick: 0.52, color: '#c82924', mat: mMetal });
        kit.beam({ from: canopyGrid[0][u], to: canopyGrid[0][u + 1], thick: 0.36, color: '#383d46', mat: mMetal });
      }
      const ribStep = hi ? 2 : 3;
      for (let u = 0; u <= uSegs; u += ribStep) {
        for (let v = 0; v < vBands; v++) {
          const p0 = canopyGrid[v][u], p1 = canopyGrid[v + 1][u];
          kit.beam({ from: [p0[0], p0[1] - 0.35, p0[2]], to: [p1[0], p1[1] - 0.35, p1[2]], thick: 0.32, color: '#363b44', mat: mMetal });
        }
      }
      // Charcoal-steel stage lighting bridge truss suspended under the front amphitheatre canopy
      kit.beam({ from: toW(-18, 16.4, 34), to: toW(18, 16.4, 34), thick: 0.55, color: '#262b32', mat: mMetal });
      kit.beam({ from: toW(-18, 15.2, 34), to: toW(18, 15.2, 34), thick: 0.35, color: '#262b32', mat: mMetal });

      // C. 4 Dramatic Raked Crimson-Steel Amphitheatre Truss Masts & Tension Stay-Cables!
      const masts = [
        { bx: -24.5, bz: 25.0, tx: -27.5, ty: 26.5, tz: 24.0, anchorU: 1,  anchorV: 1, tieX: -32.0, tieZ: 21.0 },
        { bx:  24.5, bz: 25.0, tx:  27.5, ty: 26.5, tz: 24.0, anchorU: uSegs - 1, anchorV: 1, tieX:  32.0, tieZ: 21.0 },
        { bx: -27.0, bz: 41.0, tx: -30.5, ty: 29.5, tz: 43.0, anchorU: 0,  anchorV: vBands, tieX: -35.5, tieZ: 45.0 },
        { bx:  27.0, bz: 41.0, tx:  30.5, ty: 29.5, tz: 43.0, anchorU: uSegs, anchorV: vBands, tieX:  35.5, tieZ: 45.0 },
      ];
      for (const m of masts) {
        const pBase = toW(m.bx, -0.5, m.bz);
        const pTop = toW(m.tx, m.ty, m.tz);
        const pTip = canopyGrid[m.anchorV][m.anchorU];
        const pMid = canopyGrid[m.anchorV][Math.max(0, Math.min(uSegs, m.anchorU + (m.bx < 0 ? 3 : -3)))];
        const pAnchor = toW(m.tieX, 0.2, m.tieZ);
        // Heavy concrete mast footing
        kit.box({ x: pBase[0], y: baseY - 0.6, z: pBase[2], w: 2.6, d: 2.6, h: 2.2, rot, color: '#c8c2b4', reserve: false });
        // Twin raked crimson steel mast legs forming an engineered A-frame lattice mast
        kit.beam({ from: pBase, to: pTop, thick: 0.78, color: '#c82924', mat: mMetal });
        kit.beam({ from: toW(m.bx + (m.bx < 0 ? 1.8 : -1.8), -0.5, m.bz), to: pTop, thick: 0.56, color: '#9c1c18', mat: mMetal });
        // High-tension steel stay cables suspending canopy corners & ridge + ground tie-back cable!
        kit.beam({ from: pTop, to: pTip, thick: 0.20, color: '#cfd5dd', mat: mMetal });
        kit.beam({ from: pTop, to: pMid, thick: 0.18, color: '#cfd5dd', mat: mMetal });
        if (safePlace(ctx, pAnchor[0], pAnchor[2], 4)) {
          kit.beam({ from: pTop, to: pAnchor, thick: 0.22, color: '#b6bec8', mat: mMetal });
          kit.box({ x: pAnchor[0], y: baseY - 0.5, z: pAnchor[2], w: 1.8, d: 1.8, h: 1.4, rot, color: '#b8b2a6', reserve: false });
        }
      }

      // D. Concentric Stepped Texas Limestone Amphitheatre Seating Bowl (fanning radially in front of stage!)
      const [bowlX, , bowlZ] = toW(0, 0, 50);
      if (safePlace(ctx, bowlX, bowlZ, 18)) {
        const tiers = hi ? 5 : 3;
        const bSegs = hi ? 8 : 6;
        for (let t = 0; t < tiers; t++) {
          const rIn = 18.0 + t * 4.2;
          const rOut = rIn + 3.8;
          const yStep = 0.6 + t * 0.72;
          const arcA = [], arcB = [];
          for (let i = 0; i <= bSegs; i++) {
            const ang = ((i / bSegs) - 0.5) * 1.55; // +/- 44 deg fan facing stage
            const sa = Math.sin(ang), ca = Math.cos(ang);
            arcA.push(toW(sa * rIn, yStep, 26.0 + ca * rIn));
            arcB.push(toW(sa * rOut, yStep + 0.58, 26.0 + ca * rOut));
          }
          kit.ribbon({ a: arcA, b: arcB, color: t % 2 === 0 ? '#dcd4c4' : '#cec5b4', under: '#948d80' });
        }
      }
    }
  }
}

export default {
  id: 'cota',
  config() {
    return { genericLandmarks: false };
  },
  build(ctx) {
    const { kit, path, quality } = ctx;
    const hi = quality === 'high', low = quality === 'low';
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');

    // On COTA, pitSign = +1 (LEFT side of main straight!)
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const oppSide = pitSide === 'L' ? 'R' : 'L';
    const p0 = ctx.behindWall(0, pitSide, 40);

    // 1. Paddock tarmac courtyard behind the left-side pit building
    const padC = ctx.behindWall(5, pitSide, 42);
    if (safePlace(ctx, padC.x, padC.z, 18)) {
      kit.decal({ x: padC.x, z: padC.z, w: 48, d: 235, rot: p0.h, color: '#4c4c4a' });
    }

    // 2. Modern Texas Architectural-Limestone & Cantilevered-Canopy Paddock Club & Hospitality Row
    const pavs = [
      { s: -88, off: 38, w: 15, d: 30, h: 14.0, style: 'hotel', col: '#e8e0cf', shade: true },
      { s: -46, off: 39, w: 16, d: 34, h: 15.8, style: 'glass', col: '#7ea4c0', shade: true },
      { s: -2,  off: 40, w: 17, d: 38, h: 17.0, style: 'hotel', col: '#ede6d8', shade: true },
      { s: 44,  off: 39, w: 16, d: 34, h: 15.5, style: 'glass', col: '#789cb8', shade: true },
      { s: 86,  off: 38, w: 15, d: 28, h: 14.2, style: 'hotel', col: '#e4dbc8', shade: false },
    ];
    for (const pv of pavs) {
      const p = ctx.behindWall(pv.s, pitSide, pv.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(pv.w, pv.d) * 0.52)) continue;
      reserveRect(kit, p.x, p.z, pv.w + (pv.shade ? 8.4 : 2.0), pv.d + (pv.shade ? 5.6 : 2.0), p.h, low ? 3.5 : 8.5);
      if (low) {
        const b = kit.building({ x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h, style: pv.style, color: pv.col, roof: 'flat', roofColor: '#5c5b58' });
        if (pv.shade) {
          kit.box({ x: p.x, y: b.top + 3.2, z: p.z, w: b.w + 4.2, d: b.d + 2.8, h: 0.65, rot: p.h, color: '#f2f1ed', mat: mMetal, reserve: false });
          kit.box({ x: p.x, y: b.top + 3.85, z: p.z, w: b.w + 4.3, d: b.d + 2.9, h: 0.34, rot: p.h, color: '#c42b26', mat: mMetal, reserve: false });
        }
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h,
          style: pv.style,
          color: pv.col,
          trimColor: '#d8d0c0',
          accentColor: '#c42b26',
          roofColor: '#5c5b58',
          colonnade: true,
          pilasters: true,
          canopy: false,
          helipad: false,
        });
        if (pv.shade) {
          canopyRoof(kit, {
            x: p.x, y: b.top + 0.45, z: p.z, w: pv.w * 0.88, d: pv.d * 0.88, rot: p.h,
            clearH: 3.4, overW: 4.4, overD: 3.0,
            roofColor: '#f4f3ef', soffitColor: '#48423c', accentColor: '#c42b26',
            colColor: '#363a42', railing: true, vColumns: true,
          });
        }
      }
    }

    // 3. Rear Paddock Media & Team Hospitality Hall with VIP Rooftop Helipad (second row, off = 65m)
    const rear = ctx.behindWall(8, pitSide, 65);
    if (safePlace(ctx, rear.x, rear.z, 22)) {
      reserveRect(kit, rear.x, rear.z, 19.0, 50.5, rear.h, low ? 3.5 : 8.5);
      if (low) {
        const b = kit.building({ x: rear.x, z: rear.z, w: 16, d: 48, h: 15.0, rot: rear.h, style: 'hotel', color: '#e6ded0', roof: 'flat', roofColor: '#66635c' });
        kit.box({ x: rear.x, y: b.top + 0.5, z: rear.z, w: b.w + 2.6, d: b.d + 2.2, h: 0.6, rot: rear.h, color: '#c42b26', mat: mMetal, reserve: false });
      } else {
        architecturalPodium(kit, {
          x: rear.x, z: rear.z, w: 16, d: 48, h: 15.0, rot: rear.h,
          style: 'hotel', color: '#e8e0d2', trimColor: '#d4cbb8', accentColor: '#c42b26',
          roofColor: '#5e5d58', colonnade: true, pilasters: true, canopy: false, helipad: true,
        });
      }
    }

    // 4. Pit-Exit FIA Race Control & Press Tower (s = +134 on pitSide)
    const ct = ctx.behindWall(134, pitSide, 26);
    if (safePlace(ctx, ct.x, ct.z, 10)) {
      reserveRect(kit, ct.x, ct.z, 17.0, 18.6, ct.h, low ? 3.5 : 8.0);
      if (low) {
        const b = kit.building({ x: ct.x, z: ct.z, w: 11, d: 13, h: 17.5, rot: ct.h, style: 'hotel', color: '#eae2d4', roof: 'flat', roofColor: '#4c4f56' });
        kit.box({ x: ct.x, y: b.top + 0.4, z: ct.z, w: 13.6, d: 15.4, h: 4.0, rot: ct.h, color: '#5a829e', mat: mGlass, reserve: false });
        kit.box({ x: ct.x, y: b.top + 4.4, z: ct.z, w: 16.0, d: 17.6, h: 0.8, rot: ct.h, color: '#f3f2ee', mat: mMetal, reserve: false });
        kit.box({ x: ct.x, y: b.top + 5.2, z: ct.z, w: 16.1, d: 17.7, h: 0.36, rot: ct.h, color: '#c62a24', mat: mMetal, reserve: false });
      } else {
        controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11.2, d: 13.4, h: 17.8,
          style: 'hotel',
          wallColor: '#ece4d6',
          glassColor: '#486f8c',
          roofColor: '#f3f2ee',
          accentColor: '#c82924',
          mastH: 10.5,
        });
      }
    }

    // 5. Rear Main-Stand Welcome & Fan Plaza Concourse Pavilions (opposite side behind main stands)
    for (const ds of [-35, 45]) {
      const p = ctx.behindWall(ds, oppSide, 54);
      if (!safePlace(ctx, p.x, p.z, 18)) continue;
      reserveRect(kit, p.x, p.z, 22.0, 39.0, p.h, low ? 3.5 : 8.5);
      if (low) {
        const b = kit.building({ x: p.x, z: p.z, w: 16, d: 34, h: 14.5, rot: p.h, style: 'hotel', color: '#e8e0d0', roof: 'flat', roofColor: '#5c5e62' });
        kit.box({ x: p.x, y: b.top + 0.5, z: p.z, w: b.w + 2.4, d: b.d + 2.0, h: 0.5, rot: p.h, color: '#c42b26', mat: mMetal, reserve: false });
      } else {
        architecturalPodium(kit, {
          x: p.x, z: p.z, w: 16, d: 34, h: 14.5, rot: p.h,
          style: 'hotel', color: '#eae2d2', trimColor: '#d6cebe', accentColor: '#c42b26',
          roofColor: '#5c5e62', colonnade: true, pilasters: true, canopy: true,
        });
      }
    }

    // 6. Sculpted 77m Iconic Red Observation Tower + Full Austin360 Amphitheatre Canopy Complex!
    if (safePlace(ctx, -530, 195, 24)) {
      buildObservationTowerAndAmphitheatre(ctx, -530, 195, 2.55);
    }

    // 7. Grand Plaza & Esses Hilltop Hospitality Pavilions with Sculpted Twin-Wing Texas Tensile Sails!
    const plazaPavs = [
      { x: -435, z: 35,   w: 26, d: 18, h: 12.5, rot: 0.62, style: 'glass', col: '#7da4c0' },
      { x: -395, z: 5,    w: 22, d: 16, h: 11.2, rot: 0.58, style: 'hotel', col: '#eae2d2' },
      { x: 449,  z: -110, w: 26, d: 18, h: 14.0, rot: 1.05, style: 'glass', col: '#7da4c0' },
      { x: 394,  z: -70,  w: 22, d: 16, h: 13.0, rot: 1.02, style: 'hotel', col: '#ebe3d4' },
    ];
    for (const pp of plazaPavs) {
      if (!safePlace(ctx, pp.x, pp.z, 18)) continue;
      // Reserve full twin-wing tensile sail canopy envelope (2*hw = 1.24*w, 2*hd = 1.16*d) + live-oak crown margin
      reserveRect(kit, pp.x, pp.z, pp.w * 1.26, pp.d * 1.18, pp.rot, low ? 3.5 : 9.0);
      if (low) {
        const b = kit.building({ x: pp.x, z: pp.z, w: pp.w, d: pp.d, h: pp.h, rot: pp.rot, style: pp.style, color: pp.col, roof: 'flat', roofColor: '#626468' });
        kit.box({ x: pp.x, y: b.top + 0.15, z: pp.z, w: b.w + 1.4, d: b.d + 1.4, h: 0.35, rot: pp.rot, color: '#c42b26', mat: mMetal, reserve: false });
      } else {
        const b = architecturalPodium(kit, {
          x: pp.x, z: pp.z, w: pp.w, d: pp.d, h: pp.h, rot: pp.rot,
          style: pp.style, color: pp.col, trimColor: '#dcd5c6', accentColor: '#c42b26',
          roofColor: '#5c6066', colonnade: true, pilasters: true, canopy: false,
        });
        // Sculpted sweeping twin-wing cantilevered Texas tensile sail canopy on V-steel struts!
        const { pt } = localFrame(pp.x, b.top + 0.6, pp.z, pp.rot);
        const sailSegs = hi ? 8 : 6;
        const hw = pp.w * 0.62, hd = pp.d * 0.58;
        const sailA = [], sailM = [], sailB = [];
        for (let i = 0; i <= sailSegs; i++) {
          const u = (i / sailSegs) * 2 - 1;
          const lift = 3.2 + (1 - u * u) * 2.4;
          const dip = 2.6 + Math.abs(u) * 1.9;
          sailA.push(pt(u * hw, dip + 1.2, -hd));
          sailM.push(pt(u * hw, lift + 1.6, 0));
          sailB.push(pt(u * hw, dip + 1.2, hd));
        }
        kit.ribbon({ a: sailA, b: sailM, color: '#f5f4f0', under: '#c4c0b6' });
        kit.ribbon({ a: sailM, b: sailB, color: '#f2f1ec', under: '#c0bcb2' });
        // Crimson ridge spine & splayed V-steel canopy masts
        for (let i = 0; i < sailSegs; i++) {
          kit.beam({ from: sailM[i], to: sailM[i + 1], thick: 0.32, color: '#c82924', mat: mMetal });
        }
        for (const sx of [-0.72, 0, 0.72]) {
          const lx = sx * pp.w * 0.5;
          for (const sz of [-1, 1]) {
            const lz = sz * pp.d * 0.42;
            kit.beam({ from: pt(lx, 0, lz), to: pt(lx * 1.12, 3.6, lz * 1.22), thick: 0.24, color: '#383d46', mat: mMetal });
          }
        }
      }
    }
  },
};
