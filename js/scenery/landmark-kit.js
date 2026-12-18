// Shared procedural architectural & landmark building blocks for js/scenery/places/*.js.
// Every static helper writes directly into placekit's existing far/near batches (prop, pk_metal,
// pk_glass, emis, bld_*) so upgraded landmarks add zero extra draw calls and zero post-ready
// shader links, while scaling geometry detail cleanly across low / med / high quality tiers.
//
// Stable Exports:
//   - roofPlant(kit, { x, y, z, w, d, rot, parapet, parapetColor, plantColor, accentColor, helipad, lit })
//   - canopyRoof(kit, { x, y, z, w, d, rot, clearH, overW, overD, roofColor, soffitColor, accentColor, colColor, railing, vColumns, nightWash, lit })
//   - controlTower(kit, { x, z, rot, w, d, h, style, wallColor, glassColor, roofColor, accentColor, mastH, lit }) -> { y, top, deckTop }
//   - architecturalPodium(kit, { x, z, w, d, h, rot, style, color, trimColor, accentColor, roofColor, colonnade, pilasters, canopy, helipad, lit }) -> building result
//   - geodesicDome(kit, { x, y, z, r, h, drumH, shellColor, shellMat, ribColor, ribMat, drumColor, diagrid, rings, ribs, oculus, colonnade, lit }) -> { y, top }
//   - observationWheel(kit, { x, z, y, r, clear, rot, cabins, rimColor, spokeColor, legColor, cabinColor, glassColor, nightAccent, speed, station, overTrack, far }) -> THREE.Group
//   - sculptedYacht(kit, { x, z, y, len, rot, hullColor, navy, stripeColor, lit }) -> { y, top }
//   - towerCrown(kit, { x, y, z, w, d, rot, crownH, finH, baseY, color, glassColor, accentColor, spireH, lit }) -> { top }
//   - localFrame(x, y, z, rot) -> { sn, cs, pt(lx, ly, lz) }
//   - matOf(kit, mat) -> collapses 'metal'/'glass' to 'solid' on kit.quality === 'low' to stay within PLACE_BUDGET.low (10 calls)
import * as THREE from 'three';
import { Buf, addBox } from './batch.js';

const TAU = Math.PI * 2;
const _col = new THREE.Color();

// Keep low-tier (phone) static accents inside the existing 'solid' batch so tight 10-call
// circuits never incur extra pk_metal/pk_glass draw calls, while med/high get full PBR.
export function matOf(kit, m) {
  return (kit.quality === 'low' && (m === 'metal' || m === 'glass')) ? 'solid' : m;
}

function toRGB(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2]];
  _col.set(c === undefined ? '#d8d8d4' : c);
  return [_col.r, _col.g, _col.b];
}

export function localFrame(x, y, z, rot = 0) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  return {
    sn, cs,
    pt: (lx, ly, lz) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs],
  };
}

// Push a prismatic tube between p0 and p1 into raw typed-array buffers (for single-draw-call merged meshes).
function pushTube(pos, nrm, col, idx, p0, p1, r, sides, rgb) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const ax = dx / len, ay = dy / len, az = dz / len;
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(ay) > 0.9) { ux = 1; uy = 0; uz = 0; }
  let sx = ay * uz - az * uy, sy = az * ux - ax * uz, sz = ax * uy - ay * ux;
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl; sy /= sl; sz /= sl;
  const tx = sy * az - sz * ay, ty = sz * ax - sx * az, tz = sx * ay - sy * ax;
  const base = pos.length / 3;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    const nx = sx * ca + tx * sa, ny = sy * ca + ty * sa, nz = sz * ca + tz * sa;
    pos.push(p0[0] + nx * r, p0[1] + ny * r, p0[2] + nz * r);
    nrm.push(nx, ny, nz);
    if (col) col.push(rgb[0], rgb[1], rgb[2]);
    pos.push(p1[0] + nx * r, p1[1] + ny * r, p1[2] + nz * r);
    nrm.push(nx, ny, nz);
    if (col) col.push(rgb[0], rgb[1], rgb[2]);
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a0 = base + i * 2, a1 = a0 + 1, b0 = base + j * 2, b1 = b0 + 1;
    // t = s x axis: travel along the tube first for outward winding.
    idx.push(a0, b1, b0, a0, a1, b1);
  }
}

// -----------------------------------------------------------------------------
// 1. roofPlant: rooftop mechanical penthouses, HVAC chiller banks, parapet
//    coping, and stair bulkheads so heli/TV views never see blank flat roofs.
// -----------------------------------------------------------------------------
export function roofPlant(kit, {
  x, y, z, w, d, rot = 0,
  parapet = true,
  parapetColor = '#c8c4bc',
  plantColor = '#b4b8be',
  accentColor = null,
  helipad = false,
  lit = 0.25,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const { pt } = localFrame(x, y, z, rot);

  if (parapet) {
    const ph = 0.72, ptW = 0.36;
    const hw = w / 2, hd = d / 2;
    const [fx, fy, fz] = pt(0, 0, hd - ptW / 2);
    const [bx, , bz] = pt(0, 0, -hd + ptW / 2);
    const [lx, , lz] = pt(-hw + ptW / 2, 0, 0);
    const [rx, , rz] = pt(hw - ptW / 2, 0, 0);
    kit.box({ x: fx, y: fy, z: fz, w, d: ptW, h: ph, rot, color: parapetColor, lit, reserve: false });
    kit.box({ x: bx, y: fy, z: bz, w, d: ptW, h: ph, rot, color: parapetColor, lit, reserve: false });
    kit.box({ x: lx, y: fy, z: lz, w: ptW, d: Math.max(0.5, d - ptW * 2), h: ph, rot, color: parapetColor, lit, reserve: false });
    kit.box({ x: rx, y: fy, z: rz, w: ptW, d: Math.max(0.5, d - ptW * 2), h: ph, rot, color: parapetColor, lit, reserve: false });
  }

  if (isLow) return;

  // Recessed stair/elevator core bulkhead + louvred chiller enclosure
  const minS = Math.min(w, d);
  if (minS >= 9) {
    const pw = Math.min(w * 0.32, 9.5), pd = Math.min(d * 0.28, 8.5), ph = 2.4;
    const [px, py, pz] = pt(-w * 0.16, 0, -d * 0.12);
    kit.box({ x: px, y: py, z: pz, w: pw, d: pd, h: ph, rot, color: plantColor, lit, reserve: false });
    kit.box({ x: px, y: py + ph, z: pz, w: pw + 0.3, d: pd + 0.3, h: 0.22, rot, color: '#565a62', mat: 'metal', lit, reserve: false });
    if (accentColor) {
      kit.box({ x: px, y: py + ph - 0.35, z: pz, w: pw + 0.16, d: pd + 0.16, h: 0.24, rot, color: accentColor, mat: 'metal', lit: 0.4, reserve: false });
    }
  }

  // Dual rooftop HVAC chiller units with dark intake fan shrouds
  if (minS >= 7) {
    const nUnits = isHi && Math.max(w, d) > 22 ? 3 : 2;
    const alongZ = d >= w;
    for (let i = 0; i < nUnits; i++) {
      const f = nUnits === 1 ? 0 : (i / (nUnits - 1) - 0.5) * 0.44;
      const lx = alongZ ? w * 0.2 : f * w;
      const lz = alongZ ? f * d : d * 0.2;
      const [ux, uy, uz] = pt(lx, 0, lz);
      const uw = Math.min(2.6, minS * 0.16), ud = Math.min(3.4, minS * 0.22), uh = 1.25;
      kit.box({ x: ux, y: uy, z: uz, w: uw, d: ud, h: uh, rot, color: '#8e949c', mat: 'metal', lit, reserve: false });
      const radius = Math.min(uw, ud) * .32;
      kit.cylinder({ x: ux, y: uy + uh, z: uz, r: radius, h: .22, sides: isHi ? 16 : 12, color: '#2b2f36', mat: 'metal', lit, reserve: false });
      // Fan guard over a recessed intake, with horizontal ventilation blades
      // on the outboard face. Keep skyline-only plant at the simpler profile.
      if (kit.trackGap(ux,uz) < 120) {
        const { pt: unit } = localFrame(ux,uy,uz,rot);
        const side = alongZ ? 1 : Math.sign(lx) || 1;
        for (let j = 0; j < (isHi ? 5 : 3); j++) {
          const h = .28+j*(isHi ? .18 : .34);
          // Folded louvres slope away from the cabinet; a flat bar here
          // also shared the plane of the adjoining canopy trim.
          const vane = (u,v) => unit(side*(uw*.5+u*.092),h-u*.069,v*ud*.4);
          kit.quad({points:[vane(0,-1),vane(1,-1),vane(1,1),vane(0,1)],
            color:'#404953',twoSided:true,mat:'metal',lit});
        }
        for (let j = -2; j <= 2; j++) {
          const v = j*radius*.34, u = Math.sqrt(radius*radius-v*v);
          kit.beam({from:unit(-u,uh+.25,v),to:unit(u,uh+.25,v),
            color:'#aeb6be',thick:.055,mat:'metal',lit});
        }
        kit.cylinder({x:ux,y:uy+uh+.22,z:uz,r:radius*.23,h:.135,sides:10,color:'#818a94',mat:'metal',lit,reserve:false});
      }
    }
  }

  if (helipad && minS >= 14) {
    const r = Math.min(minS * 0.32, 7.5);
    kit.cylinder({ x, y: y + 0.05, z, r, h: 0.18, sides: isHi ? 20 : 14, color: '#383d44', lit: 0.35, reserve: false });
    kit.cylinder({ x, y: y + 0.24, z, r: r * 0.84, h: 0.04, sides: isHi ? 20 : 14, color: '#e6c242', lit: 0.5, reserve: false });
    kit.cylinder({ x, y: y + 0.29, z, r: r * 0.74, h: 0.04, sides: isHi ? 20 : 14, color: '#383d44', lit: 0.35, reserve: false });
    const hBar = r * 0.48;
    const [hlx, , hlz] = pt(-r * 0.24, 0, 0), [hrx, , hrz] = pt(r * 0.24, 0, 0);
    kit.box({ x: hlx, y: y + 0.33, z: hlz, w: r * 0.12, d: hBar * 2, h: 0.04, rot, color: '#f2f2ee', lit: 0.5, reserve: false });
    kit.box({ x: hrx, y: y + 0.33, z: hrz, w: r * 0.12, d: hBar * 2, h: 0.04, rot, color: '#f2f2ee', lit: 0.5, reserve: false });
    kit.box({ x, y: y + 0.33, z, w: r * 0.56, d: r * 0.14, h: 0.04, rot, color: '#f2f2ee', lit: 0.5, reserve: false });
    if (kit.night) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const [gx, gy, gz] = pt(Math.cos(a) * r * 0.92, 0.38, Math.sin(a) * r * 0.92);
        kit.box({ x: gx, y: gy, z: gz, w: 0.28, d: 0.28, h: 0.22, rot, color: '#38e878', mat: 'emis', reserve: false });
      }
    }
  }
}

// -----------------------------------------------------------------------------
// 2. canopyRoof: architectural cantilevered roof terrace / sun canopy with
//    sculpted fascia, recessed soffit, structural purlins, V-columns or braced
//    steel piers, perimeter glass balustrade, and optional night soffit wash.
// -----------------------------------------------------------------------------
export function canopyRoof(kit, {
  x, y, z, w, d, rot = 0,
  clearH = 3.4,
  overW = 3.2,
  overD = 2.4,
  roofColor = '#f0efe9',
  soffitColor = '#4a4e54',
  accentColor = '#c42b26',
  colColor = '#3a3f46',
  railing = true,
  vColumns = true,
  nightWash = true,
  lit = 0.4,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const cw = w + overW, cd = d + overD;
  const { pt } = localFrame(x, y, z, rot);

  // Recessed dark soffit + bold crisp overhanging roof slab + coloured cornice fascia
  const mMetal = matOf(kit, 'metal');
  // Placekit boxes normally omit the ground face. From below an elevated roof
  // this exposed the sky behind the V columns. Close the recessed ceiling and
  // just the exposed stepped returns; no duplicate faces inside the sandwich.
  const underEdge = (level,inner,outer,color) => {
    const ring = offset => {
      const hw = cw*.5+offset, hd = cd*.5+offset;
      return [pt(-hw,level,-hd),pt(hw,level,-hd),pt(hw,level,hd),pt(-hw,level,hd)];
    };
    const a = ring(outer), b = ring(inner);
    for (let i=0;i<4;i++) {
      const j = (i+1)%4;
      kit.quad({points:[a[i],a[j],b[j],b[i]],normal:[0,-1,0],color,mat:mMetal,lit});
    }
  };
  kit.box({ x, y: y + clearH, z, w: cw - 0.8, d: cd - 0.8, h: 0.26, rot, color: soffitColor, mat: mMetal, lit, bottom: true, reserve: false });
  kit.box({ x, y: y + clearH + 0.26, z, w: cw, d: cd, h: 0.44, rot, color: roofColor, mat: mMetal, lit, reserve: false });
  underEdge(clearH+.26,-.4,0,roofColor);
  if (accentColor) {
    kit.box({ x, y: y + clearH + 0.70, z, w: cw + 0.14, d: cd + 0.14, h: 0.28, rot, color: accentColor, mat: mMetal, lit: 0.55, reserve: false });
    underEdge(clearH+.70,0,.07,accentColor);
  }

  // Underside cross-purlin structural steel ribs (med/high)
  if (!isLow) {
    const alongZ = cd >= cw;
    const span = alongZ ? cd : cw;
    const cross = alongZ ? cw : cd;
    const end = Math.min(cross*.46, cross*.5-.56);
    const nRibs = Math.max(3, Math.min(isHi ? 7 : 5, Math.round(span / 6.5)));
    for (let i = 0; i < nRibs; i++) {
      const f = nUnitsPos(i, nRibs, 0.84);
      const a = alongZ ? pt(-end, clearH - 0.08, f * cd) : pt(f * cw, clearH - 0.08, -end);
      const b = alongZ ? pt(end, clearH - 0.08, f * cd) : pt(f * cw, clearH - 0.08, end);
      kit.beam({ from: a, to: b, thick: 0.22, width: 0.16, caps: true, color: '#2e333a', mat: mMetal, lit });
    }
  }

  // Structural columns (V-braced steel piers on med/high, clean piers on low)
  const colsZ = Math.max(2, Math.min(5, Math.round(d / 11) + 1));
  for (const sx of [-1, 1]) {
    for (let iz = 0; iz < colsZ; iz++) {
      const fz = nUnitsPos(iz, colsZ, 0.82);
      const lx = sx * w * 0.43, lz = fz * d;
      const base = pt(lx, 0, lz);
      if (!isLow && vColumns) {
        const splay = Math.min(1.5, d / (colsZ * 2.4));
        const topA = pt(lx + sx * 0.45, clearH + 0.06, lz - splay * 0.55);
        const topB = pt(lx + sx * 0.45, clearH + 0.06, lz + splay * 0.55);
        kit.beam({ from: base, to: topA, thick: 0.22, color: colColor, mat: mMetal, lit });
        kit.beam({ from: base, to: topB, thick: 0.22, color: colColor, mat: mMetal, lit });
        kit.box({ x: base[0], y: y, z: base[2], w: 0.62, d: 0.62, h: 0.28, rot, color: '#5c6068', mat: mMetal, lit, reserve: false });
      } else {
        kit.beam({ from: base, to: pt(lx, clearH + 0.06, lz), thick: 0.26, color: colColor, mat: mMetal, lit });
      }
    }
  }

  // Perimeter terrace glass balustrade with brushed stainless top rail
  if (railing && !isLow) {
    const railH = 1.12, hw = w * 0.48, hd = d * 0.48;
    const sides = [
      { cx: 0, cz: hd, rw: w * 0.96, rd: 0.08 },
      { cx: 0, cz: -hd, rw: w * 0.96, rd: 0.08 },
      { cx: hw, cz: 0, rw: 0.08, rd: d * 0.96 },
      { cx: -hw, cz: 0, rw: 0.08, rd: d * 0.96 },
    ];
    for (const s of sides) {
      const [rx, ry, rz] = pt(s.cx, 0, s.cz);
      kit.box({ x: rx, y: ry, z: rz, w: s.rw, d: s.rd, h: 0.20, rot, color: '#4c5158', mat: 'metal', lit, reserve: false });
      kit.box({ x: rx, y: ry + 0.20, z: rz, w: s.rw, d: s.rd, h: railH - 0.28, rot, color: '#7ea2ba', mat: 'glass', lit: 0.5, reserve: false });
      kit.box({ x: rx, y: ry + railH - 0.08, z: rz, w: s.rw + 0.04, d: s.rd + 0.04, h: 0.08, rot, color: '#cfd4dc', mat: 'metal', lit: 0.6, reserve: false });
      // Round stainless uprights terminate at the underside of the handrail.
      // Their facets meet rather than run parallel to the glass.
      const bays = Math.min(18, Math.ceil(Math.max(s.rw,s.rd)/(isHi ? 2.4 : 3.6)));
      for (let i = 0; i < bays; i++) {
        const f = (i/bays-.5)*(s.cx > 0 || s.cz < 0 ? -1 : 1);
        const x = s.cx ? s.cx : f*s.rw, z = s.cz ? s.cz : f*s.rd;
        const [px,py,pz] = pt(x,.20,z);
        kit.cylinder({x:px,y:py,z:pz,r:.072,h:railH-.28,sides:isHi ? 8 : 4,
          cap:false,reserve:false,color:'#d6d9df',mat:mMetal,lit});
      }
    }
  }

  // Subtle recessed architectural soffit wash lights on night circuits
  if (kit.night && nightWash) {
    const alongZ = cd >= cw;
    const nL = isLow ? 2 : 4;
    for (let i = 0; i < nL; i++) {
      const f = nUnitsPos(i, nL, 0.72);
      const lx = alongZ ? 0 : f * w * 0.82;
      const lz = alongZ ? f * d * 0.82 : 0;
      const [wx, wy, wz] = pt(lx, clearH - 0.115, lz);
      kit.box({ x: wx, y: wy, z: wz, w: alongZ ? w * 0.6 : 1.8, d: alongZ ? 1.8 : d * 0.6, h: 0.13, rot, color: '#ffd9a0', mat: 'emis', bottom:true, reserve: false });
    }
  }
}

function nUnitsPos(i, n, span = 0.8) {
  return n <= 1 ? 0 : (i / (n - 1) - 0.5) * span;
}

// -----------------------------------------------------------------------------
// 3. controlTower: FIA-grade Race Control & Media Tower with stepped plinth,
//    pilastered multi-story shaft, cantilevered mullioned panoramic glass deck,
//    wrap-around observation balcony, visor roof canopy, and comms mast.
// -----------------------------------------------------------------------------
export function controlTower(kit, {
  x, z, rot = 0,
  w = 12, d = 14, h = 18,
  style = 'hotel',
  wallColor = '#e6e0d4',
  glassColor = '#4c708a',
  roofColor = '#f0efe9',
  accentColor = '#c82a24',
  mastH = 10,
  lit = 0.5,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const b = kit.building({ x, z, w, d, h, rot, style, color: wallColor, roof: 'flat', roofColor: '#484c54', lit });
  const { pt } = localFrame(x, b.y, z, rot);

  // Structural corner pilasters & recessed plinth collar (med/high)
  if (!isLow) {
    const pw = 0.68;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [px, py, pz] = pt(sx * (b.w / 2 + 0.08), 0, sz * (b.d / 2 + 0.08));
        kit.box({ x: px, y: py, z: pz, w: pw, d: pw, h: b.h + 0.4, rot, color: '#d4d0c6', lit, reserve: false });
      }
    }
    // Horizontal architectural floor stringcourses every ~7m
    for (let fy = 4.2; fy < b.h - 2.0; fy += 7.0) {
      kit.box({ x, y: b.y + fy, z, w: b.w + 0.55, d: b.d + 0.55, h: 0.34, rot, color: '#cbc6bc', lit, reserve: false });
    }
  }

  // Cantilevered panoramic Race Control deck (base slab + wrap-around balcony + mullioned glazing)
  const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
  const deckW = b.w + 3.2, deckD = b.d + 3.2;
  const deckH = 4.2;
  const deckY = b.top + 0.25;
  kit.box({ x, y: deckY, z, w: deckW + 1.2, d: deckD + 1.2, h: 0.55, rot, color: '#dcd9d0', mat: mMetal, lit, reserve: false });
  // Diagonal cantilever knee brackets under deck
  if (!isLow) {
    const { pt: ptTop } = localFrame(x, deckY, z, rot);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        kit.beam({
          from: ptTop(sx * b.w * 0.46, -2.2, sz * b.d * 0.46),
          to: ptTop(sx * deckW * 0.48, 0.1, sz * deckD * 0.48),
          thick: 0.28, color: '#3b4048', mat: mMetal, lit,
        });
      }
    }
  }

  // Dark panoramic wrap-around observation glazing + structural vertical aluminium mullions
  const glY = deckY + 0.55;
  kit.box({ x, y: glY, z, w: deckW - 0.6, d: deckD - 0.6, h: deckH, rot, color: glassColor, mat: mGlass, lit: 0.65, reserve: false });
  if (!isLow) {
    const { pt: ptGl } = localFrame(x, glY, z, rot);
    const mw = Math.max(3, Math.round(deckW / 2.6));
    const md = Math.max(3, Math.round(deckD / 2.6));
    for (let i = 0; i <= mw; i++) {
      const lx = (i / mw - 0.5) * (deckW - 0.4);
      for (const sz of [-1, 1]) {
        const [mx, my, mz] = ptGl(lx, 0, sz * (deckD - 0.5) / 2);
        kit.box({ x: mx, y: my, z: mz, w: 0.14, d: 0.22, h: deckH, rot, color: '#2b3038', mat: 'metal', lit, reserve: false });
      }
    }
    for (let i = 1; i < md; i++) {
      const lz = (i / md - 0.5) * (deckD - 0.4);
      for (const sx of [-1, 1]) {
        const [mx, my, mz] = ptGl(sx * (deckW - 0.5) / 2, 0, lz);
        kit.box({ x: mx, y: my, z: mz, w: 0.22, d: 0.14, h: deckH, rot, color: '#2b3038', mat: 'metal', lit, reserve: false });
      }
    }
    // Mid-height horizontal transom bar + 4-sided perimeter balcony glass balustrade & handrail
    kit.box({ x, y: glY + deckH * 0.62, z, w: deckW - 0.42, d: deckD - 0.42, h: 0.12, rot, color: '#2b3038', mat: 'metal', lit, reserve: false });
    const bhw = (deckW + 0.9) * 0.5, bhd = (deckD + 0.9) * 0.5;
    for (const side of [
      { cx: 0, cz: bhd, rw: bhw * 2, rd: 0.10 },
      { cx: 0, cz: -bhd, rw: bhw * 2, rd: 0.10 },
      { cx: bhw, cz: 0, rw: 0.10, rd: bhd * 2 },
      { cx: -bhw, cz: 0, rw: 0.10, rd: bhd * 2 },
    ]) {
      const [rx, ry, rz] = ptGl(side.cx, 0, side.cz);
      kit.box({ x: rx, y: ry + 0.12, z: rz, w: side.rw, d: side.rd, h: 0.88, rot, color: '#789cb6', mat: 'glass', lit: 0.5, reserve: false });
      kit.box({ x: rx, y: ry + 1.00, z: rz, w: side.rw + 0.04, d: side.rd + 0.04, h: 0.09, rot, color: '#d4d8e0', mat: 'metal', lit: 0.6, reserve: false });
    }
  }
  if (kit.night) {
    // Subtle warm interior control-room ceiling glow strip visible behind glazing
    kit.box({ x, y: glY + deckH - 0.65, z, w: deckW - 0.9, d: deckD - 0.9, h: 0.22, rot, color: '#ffe0a8', mat: 'emis', reserve: false });
  }

  // Deep cantilevered sun-visor roof + bold accent fascia + rooftop comms lattice mast
  const roofY = glY + deckH;
  kit.box({ x, y: roofY, z, w: deckW + 2.4, d: deckD + 2.4, h: 0.58, rot, color: roofColor, mat: mMetal, lit: 0.55, reserve: false });
  if (accentColor) {
    kit.box({ x, y: roofY + 0.58, z, w: deckW + 2.55, d: deckD + 2.55, h: 0.36, rot, color: accentColor, mat: mMetal, lit: 0.6, reserve: false });
  }

  const mastBase = roofY + 0.94;
  // Equipment penthouse + tapered tubular mast + radar/telemetry dishes + aviation beacon
  kit.box({ x, y: mastBase, z, w: b.w * 0.46, d: b.d * 0.46, h: 1.5, rot, color: '#787e86', mat: mMetal, lit, reserve: false });
  kit.cylinder({ x, y: mastBase + 1.5, z, r: 0.34, rTop: 0.10, h: mastH, sides: isHi ? 12 : 8, color: '#cfd4dc', mat: mMetal, lit: 0.6, reserve: false });
  if (!isLow) {
    const { pt: ptM } = localFrame(x, mastBase + 1.5, z, rot);
    // Two cross-arms with microwave/timing transceiver dishes
    for (const fy of [0.42, 0.72]) {
      const a = ptM(-1.6, mastH * fy, 0), bPt = ptM(1.6, mastH * fy, 0);
      kit.beam({ from: a, to: bPt, thick: 0.12, color: '#9ca4ae', mat: 'metal', lit: 0.5 });
      const sx = fy < .5 ? 1 : -1;
      const dish = (t, r, depth) => ptM(sx*1.15+r*Math.cos(t),mastH*fy+r*Math.sin(t),sx*depth);
      const n = isHi ? 16 : 10;
      for (let i = 0; i < n; i++) {
        const a = TAU*i/n, b = TAU*(i+1)/n;
        kit.quad({points:[dish(a,.08,.09),dish(b,.08,.09),dish(b,.51,.31),dish(a,.51,.31)],
          color:'#e6e8ec',mat:mMetal,lit,twoSided:true});
        if (i%Math.ceil(n/3) === 0) kit.beam({from:dish(a,.47,.3),to:dish(0,0,.53),thick:.045,color:'#59626b',mat:mMetal,lit});
      }
      kit.beam({from:dish(0,0,0),to:dish(0,0,.54),thick:.14,color:'#c3cbd1',mat:mMetal,lit});
    }
  }
  if (kit.night) {
    kit.box({ x, y: mastBase + 1.5 + mastH, z, w: 0.34, d: 0.34, h: 0.34, rot, color: '#ff2818', mat: 'emis', reserve: false });
  }
  return { y: b.y, top: mastBase + 1.5 + mastH, deckTop: roofY + 0.94 };
}

// -----------------------------------------------------------------------------
// 4. architecturalPodium: replaces raw untextured box podiums, casinos, malls,
//    convention halls, and resort blocks with glazed facade bays, projecting
//    pilasters, ground-floor colonnade/porte-cochere, cornice, and roof plant.
// -----------------------------------------------------------------------------
export function architecturalPodium(kit, {
  x, z, w, d, h, rot = 0,
  style = 'hotel',
  color = '#dfd8ca',
  trimColor = '#c8c0b0',
  accentColor = null,
  roofColor = '#66686e',
  colonnade = true,
  pilasters = true,
  canopy = false,
  helipad = false,
  lit = 0.45,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const b = kit.building({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor, lit });
  const { pt } = localFrame(x, b.y, z, rot);

  // Projecting stone/metal cornice molding & lower podium datum belt
  const mMetal = matOf(kit, 'metal');
  kit.box({ x, y: b.top - 0.15, z, w: b.w + 0.9, d: b.d + 0.9, h: 0.62, rot, color: trimColor, lit, reserve: false });
  if (accentColor) {
    kit.box({ x, y: b.top + 0.47, z, w: b.w + 1.0, d: b.d + 1.0, h: 0.32, rot, color: accentColor, mat: mMetal, lit: 0.6, reserve: false });
  }

  if (!isLow) {
    // Ground-floor podium plinth / projecting entrance colonnade piers along the front face
    if (colonnade && b.w >= 14 && b.h >= 7) {
      const colH = Math.min(4.6, b.h * 0.45);
      const nCols = Math.max(3, Math.min(isHi ? 9 : 6, Math.round(b.w / 7.5) + 1));
      const fz = b.d / 2 + 1.15;
      for (let i = 0; i < nCols; i++) {
        const lx = nUnitsPos(i, nCols, 0.88) * b.w;
        const [cx, cy, cz] = pt(lx, 0, fz);
        kit.box({ x: cx, y: cy, z: cz, w: 0.68, d: 0.68, h: colH, rot, color: trimColor, lit, reserve: false });
      }
      const [ex, ey, ez] = pt(0, colH, b.d / 2 + 0.72);
      kit.box({ x: ex, y: ey, z: ez, w: b.w + 0.6, d: 2.1, h: 0.56, rot, color: trimColor, lit, reserve: false });
      if (kit.night) {
        kit.box({ x: ex, y: ey - 0.08, z: ez, w: b.w * 0.82, d: 0.22, h: 0.08, rot, color: '#ffdca8', mat: 'emis', reserve: false });
      }
    }

    // Projecting vertical facade pilasters breaking up wide walls
    if (pilasters && Math.max(b.w, b.d) >= 18) {
      const nW = Math.max(2, Math.min(isHi ? 7 : 5, Math.round(b.w / 14) + 1));
      for (let i = 0; i < nW; i++) {
        const lx = nUnitsPos(i, nW, 0.96) * b.w;
        for (const sz of [-1, 1]) {
          const [px, py, pz] = pt(lx, 0, sz * (b.d / 2 + 0.14));
          kit.box({ x: px, y: py, z: pz, w: 0.58, d: 0.36, h: b.h, rot, color: trimColor, lit, reserve: false });
        }
      }
      const nD = Math.max(2, Math.min(isHi ? 7 : 5, Math.round(b.d / 14) + 1));
      for (let i = 1; i < nD - 1; i++) {
        const lz = nUnitsPos(i, nD, 0.96) * b.d;
        for (const sx of [-1, 1]) {
          const [px, py, pz] = pt(sx * (b.w / 2 + 0.14), 0, lz);
          kit.box({ x: px, y: py, z: pz, w: 0.36, d: 0.58, h: b.h, rot, color: trimColor, lit, reserve: false });
        }
      }
    }

    if (canopy) {
      canopyRoof(kit, { x, y: b.top + 0.45, z, w: b.w * 0.78, d: b.d * 0.78, rot, clearH: 3.0, overW: 2.8, overD: 2.4, accentColor: accentColor || '#c82a24', lit });
    } else {
      roofPlant(kit, { x, y: b.top + 0.45, z, w: b.w, d: b.d, rot, parapet: true, parapetColor: trimColor, accentColor, helipad, lit });
    }
  }
  return b;
}

// -----------------------------------------------------------------------------
// 5. geodesicDome: ribbed / triangulated architectural shell dome with drum
//    colonnade, structural meridian/diagrid ribs, compression rings, and crown
//    oculus (Palacio de los Deportes, Biosphere, Gardens by the Bay, Esplanade,
//    Hungaroring rotunda, mosques).
// -----------------------------------------------------------------------------
export function geodesicDome(kit, {
  x, y, z, r, h,
  drumH = 0,
  shellColor = '#b48a5c',
  shellMat = 'metal',
  ribColor = '#5a4e42',
  ribMat = 'metal',
  drumColor = '#d6cfc2',
  diagrid = true,
  rings = 3,
  ribs = null,
  oculus = true,
  colonnade = false,
  lit = 0.45,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mShell = matOf(kit, shellMat), mRib = matOf(kit, ribMat), mGlass = matOf(kit, 'glass');
  const baseY = y !== undefined ? y : kit.groundRange(x, z, r * 1.5, r * 1.5).lo;
  let domeY = baseY;

  if (drumH > 0) {
    const sides = kit.q(14, 22, 30);
    kit.cylinder({ x, y: baseY, z, r: r * 1.03, rTop: r * 1.01, h: drumH, sides, color: drumColor, lit });
    // Dark recessed glazed ribbon around upper drum + projecting cornice ring
    kit.cylinder({ x, y: baseY + drumH * 0.56, z, r: r * 1.022, rTop: r * 1.022, h: drumH * 0.28, sides, color: '#3b566c', mat: mGlass, lit: 0.6, reserve: false });
    kit.cylinder({ x, y: baseY + drumH - 0.3, z, r: r * 1.06, rTop: r * 1.05, h: 0.65, sides, color: ribColor, mat: mRib, lit, reserve: false });
    if (colonnade && !isLow) {
      const nPiers = kit.q(12, 18, 24);
      for (let i = 0; i < nPiers; i++) {
        const a = (i / nPiers) * TAU;
        const px = x + Math.cos(a) * (r * 1.045), pz = z + Math.sin(a) * (r * 1.045);
        kit.beam({ from: [px, baseY, pz], to: [px, baseY + drumH, pz], thick: Math.max(0.45, r * 0.022), color: drumColor, lit });
      }
    }
    domeY = baseY + drumH;
  }

  // Smooth inner architectural shell
  const nRibs = ribs || kit.q(10, 16, 22);
  const segs = kit.q(4, 6, 8);
  kit.dome({ x, y: domeY, z, r, h, sides: kit.q(16, 24, 32), rings: kit.q(6, 9, 12), color: shellColor, mat: mShell, lit });

  // External meridian structural ribs + horizontal compression rings + optional diagrid triangulation
  if (!isLow) {
    const ribR = r * 1.014, ribH = h * 1.014;
    const th = Math.max(0.24, r * 0.015);
    const ptAt = (a, k) => {
      const phi = (k / segs) * (Math.PI * 0.48);
      const sr = Math.sin(phi), cr = Math.cos(phi);
      return [x + Math.cos(a) * sr * ribR, domeY + cr * ribH, z + Math.sin(a) * sr * ribR];
    };
    for (let i = 0; i < nRibs; i++) {
      const a0 = (i / nRibs) * TAU;
      const a1 = ((i + 1) / nRibs) * TAU;
      for (let k = 1; k < segs; k++) {
        kit.beam({ from: ptAt(a0, k), to: ptAt(a0, k + 1), thick: th, color: ribColor, mat: ribMat, lit });
        if (diagrid && (isHi || k % 2 === 1)) {
          kit.beam({ from: ptAt(a0, k), to: ptAt(a1, k + 1), thick: th * 0.72, color: ribColor, mat: ribMat, lit });
        }
      }
    }
    // Horizontal compression rings
    const nRings = Math.min(rings, segs - 1);
    for (let rk = 1; rk <= nRings; rk++) {
      const k = Math.round((rk / (nRings + 0.5)) * segs);
      for (let i = 0; i < nRibs; i++) {
        const a0 = (i / nRibs) * TAU, a1 = ((i + 1) / nRibs) * TAU;
        kit.beam({ from: ptAt(a0, k), to: ptAt(a1, k), thick: th * 0.85, color: ribColor, mat: ribMat, lit });
      }
    }
  }

  // Crown oculus ring + optional warm night crown lantern
  if (oculus) {
    const ocR = r * 0.16;
    const ocY = domeY + h * 0.96;
    kit.cylinder({ x, y: ocY, z, r: ocR, rTop: ocR * 0.92, h: Math.max(0.9, h * 0.08), sides: kit.q(10, 14, 18), color: ribColor, mat: mRib, lit, reserve: false });
    kit.cylinder({ x, y: ocY + Math.max(0.9, h * 0.08), z, r: ocR * 0.76, rTop: ocR * 0.5, h: Math.max(0.5, h * 0.05), sides: kit.q(10, 14, 18), color: kit.night ? '#ffe0a8' : '#7ba4be', mat: kit.night ? 'emis' : mGlass, lit: 0.7, reserve: false });
  }
  return { y: baseY, top: domeY + h };
}

// -----------------------------------------------------------------------------
// 6. observationWheel: real 3D truss-rimmed Ferris wheel with splayed radial
//    tension spokes, twin tubular A-frame legs with cross-bracing, boarding
//    pavilion, and counter-stabilised panoramic glass passenger capsules that
//    stay upright as the wheel rotates. Zero LineSegments wireframes!
//    Budget: only 2-3 draw calls for the entire animated wheel + 0 for static legs.
// -----------------------------------------------------------------------------
export function observationWheel(kit, {
  x, z, y,
  r = 65,
  clear = 8,
  rot = 0,
  cabins = 28,
  rimColor = null,
  spokeColor = '#c8ced8',
  legColor = '#d8dce2',
  cabinColor = '#eceef2',
  glassColor = '#4a7290',
  nightAccent = '#78b8ff',
  speed = 0.032,
  station = true,
  overTrack = false,
  far = 0,
} = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const night = kit.night;
  const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
  const baseY = y !== undefined ? y : kit.groundY(x, z);
  const hubY = baseY + r + clear;
  const N = isLow ? Math.min(14, Math.round(cabins * 0.55)) : isHi ? cabins : Math.round(cabins * 0.75);
  const segs = isLow ? 24 : isHi ? 48 : 36;
  const { pt } = localFrame(x, hubY, z, rot);

  // 1. Static A-frame tubular legs, diagonal tie bracing, hub spindle & boarding pavilion (merged into kit.far = 0 extra calls)
  const legW = r * 0.44, legZ = r * 0.16, hubZ = r * 0.075;
  const legTh = Math.max(0.7, r * 0.028);
  const footY = -(r + clear + 1.5);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.beam({ from: pt(0, 0, sz * hubZ), to: pt(sx * legW, footY, sz * legZ), thick: legTh, color: legColor, mat: mMetal, lit: 0.55, overTrack });
    }
    // Concrete anchor footings
    for (const sz of [-1, 1]) {
      const [fx, , fz] = pt(sx * legW, footY, sz * legZ);
      if (overTrack || kit.clearOfTrack(fx, fz, legTh * 2, 1.5)) {
        kit.box({ x: fx, y: baseY - 1.0, z: fz, w: legTh * 2.4, d: legTh * 2.4, h: 3.2, rot, color: '#9a9ca2', lit: 0.4, reserve: false, overTrack });
      }
    }
    // Horizontal cross-ties between front & back legs on each A-frame side
    if (!isLow) {
      for (const f of [0.35, 0.68]) {
        const lx = sx * legW * f, ly = footY * f, lz = hubZ + (legZ - hubZ) * f;
        kit.beam({ from: pt(lx, ly, -lz), to: pt(lx, ly, lz), thick: legTh * 0.55, color: legColor, mat: mMetal, lit: 0.5, overTrack });
      }
    }
  }
  // Central horizontal hub spindle + flared hub cheeks
  kit.beam({ from: pt(0, 0, -hubZ * 1.35), to: pt(0, 0, hubZ * 1.35), thick: r * 0.065, color: '#bcc2cc', mat: mMetal, lit: 0.6, caps: true, overTrack });

  // Boarding station pavilion directly under the wheel rim (only if clear of track!)
  if (station) {
    const stW = r * 0.56, stD = r * 0.22, stH = Math.min(7.5, clear * 0.82);
    if (kit.clearOfTrack(x, z, Math.max(stW, stD) * 0.5, 2.5)) {
      kit.box({ x, y: baseY, z, w: stW, d: stD, h: stH * 0.52, rot, color: '#4c6d84', mat: mGlass, lit: 0.55, reserve: false });
      kit.box({ x, y: baseY + stH * 0.52, z, w: stW + 2.4, d: stD + 2.0, h: 0.65, rot, color: '#e6e8ec', mat: mMetal, lit: 0.55, reserve: false });
      if (night) {
        kit.box({ x, y: baseY + stH * 0.42, z, w: stW * 0.85, d: stD + 0.14, h: 0.22, rot, color: '#ffdca4', mat: 'emis', reserve: false });
      }
    }
  }

  // 2. Merged single-draw-call 3D rotating rim truss + inner compression ring + splayed tension spokes + hub ring
  const pos = [], nrm = [], col = [], idx = [];
  const cRim = toRGB(rimColor || (night ? nightAccent : '#e4e7ee'));
  const cWeb = toRGB(night ? '#7e9ec4' : '#c6ccd6');
  const cSpoke = toRGB(spokeColor);
  const rimZ = r * 0.036;
  const rInner = r * 0.915;
  const tubeRim = Math.max(0.32, r * 0.0115);
  const tubeWeb = Math.max(0.18, r * 0.0068);
  const tubeSpoke = Math.max(0.12, r * 0.0044);
  const sides = isLow ? 4 : 5;

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    // Twin outer rim chords (front & back of triangular/box rim truss)
    for (const sz of [-1, 1]) {
      pushTube(pos, nrm, col, idx, [c0 * r, s0 * r, sz * rimZ], [c1 * r, s1 * r, sz * rimZ], tubeRim, sides, cRim);
    }
    // Inner apex truss ring
    pushTube(pos, nrm, col, idx, [c0 * rInner, s0 * rInner, 0], [c1 * rInner, s1 * rInner, 0], tubeRim * 0.85, sides, cWeb);
    // Lateral cross-ties and V-web diagonals linking outer chords to inner ring
    if (!isLow) {
      pushTube(pos, nrm, col, idx, [c0 * r, s0 * r, -rimZ], [c0 * r, s0 * r, rimZ], tubeWeb, 4, cWeb);
      pushTube(pos, nrm, col, idx, [c0 * r, s0 * r, -rimZ], [c0 * rInner, s0 * rInner, 0], tubeWeb, 4, cWeb);
      pushTube(pos, nrm, col, idx, [c0 * r, s0 * r, rimZ], [c0 * rInner, s0 * rInner, 0], tubeWeb, 4, cWeb);
      if (isHi) {
        pushTube(pos, nrm, col, idx, [c0 * r, s0 * r, rimZ], [c1 * rInner, s1 * rInner, 0], tubeWeb * 0.8, 4, cWeb);
      }
    }
  }

  // Splayed twin radial tension spokes from hub flanges to inner truss ring (real bicycle-wheel cable geometry!)
  const nSpokes = isLow ? Math.min(16, N) : Math.max(N, 24);
  const hubR = r * 0.085;
  for (let i = 0; i < nSpokes; i++) {
    const a = (i / nSpokes) * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (const sz of [-1, 1]) {
      pushTube(pos, nrm, col, idx, [ca * hubR, sa * hubR, sz * hubZ * 0.9], [ca * rInner, sa * rInner, 0], tubeSpoke, 4, cSpoke);
    }
  }
  // Hub ring collar
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * TAU, a1 = ((i + 1) / 12) * TAU;
    for (const sz of [-1, 1]) {
      pushTube(pos, nrm, col, idx, [Math.cos(a0) * hubR, Math.sin(a0) * hubR, sz * hubZ * 0.9], [Math.cos(a1) * hubR, Math.sin(a1) * hubR, sz * hubZ * 0.9], tubeRim * 1.1, 4, cSpoke);
    }
  }

  const trussGeo = new THREE.BufferGeometry();
  trussGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trussGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  trussGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  trussGeo.setIndex(idx);
  trussGeo.computeBoundingSphere();

  const trussMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: night ? 0.32 : 0.36,
    metalness: 0.72,
    emissive: night ? new THREE.Color(nightAccent) : new THREE.Color(0x000000),
    emissiveIntensity: night ? 0.55 : 0,
  });

  const g = new THREE.Group();
  g.position.set(x, hubY, z);
  g.rotation.y = rot;
  g.name = 'landmark:wheel';

  const trussMesh = new THREE.Mesh(trussGeo, trussMat);
  g.add(trussMesh);

  // 3. Sculpted panoramic capsules (rounded cylinder pod + metallic endcaps/yoke) kept upright every frame!
  const podLen = Math.max(2.6, r * 0.085);
  const podRad = Math.max(1.4, r * 0.044);
  const podOrbit = r + podRad * 0.95;

  // Panoramic glazed cabin barrel (rotated along Z so circular window face looks sideways/outward)
  const glassGeo = new THREE.CylinderGeometry(podRad, podRad, podLen, isLow ? 8 : isHi ? 24 : 16, 1);
  glassGeo.rotateX(Math.PI / 2);
  const glassMat = new THREE.MeshStandardMaterial({
    color: glassColor,
    roughness: 0.16,
    metalness: 0.8,
    emissive: night ? new THREE.Color('#ffd498') : new THREE.Color(0x000000),
    emissiveIntensity: night ? 0.78 : 0,
  });
  const glassInst = new THREE.InstancedMesh(glassGeo, glassMat, N);
  g.add(glassInst);

  const disposeList = [trussGeo, trussMat, glassGeo, glassMat];
  let frameInst = null;
  if (!isLow) {
    // Structural cabin floor/roof shell & mounting ring cradle (1 extra InstancedMesh on med/high)
    const cradle = new Buf({});
    addBox(cradle,0,-podRad*.86,0,podRad*.84,podRad*.135,podLen*.54,0);
    const frameTube = (a,b,r) => pushTube(cradle.pos,cradle.nor,null,cradle.idx,a,b,r,4);
    // Steel end hoops, belt rails and a central hoop turn with the carriage.
    // The glass, cradles and rings still share the same two instance streams.
    for (const z of isHi ? [-.5,0,.5] : [-.5,.5]) {
      const steps = isHi ? 18 : 12;
      const at = i => [Math.cos(TAU*i/steps)*podRad,Math.sin(TAU*i/steps)*podRad,z*podLen];
      for (let i = 0; i < steps; i++) frameTube(at(i),at(i+1),podRad*.06);
    }
    for (const s of [-1,1]) {
      frameTube([s*podRad,0,-podLen*.5],[s*podRad,0,podLen*.5],podRad*.046);
      frameTube([-podRad,-podRad*.26,s*podLen*.5],[podRad,-podRad*.26,s*podLen*.5],podRad*.05);
    }
    const frameGeo = new THREE.BufferGeometry();
    frameGeo.setAttribute('position',new THREE.Float32BufferAttribute(cradle.pos,3));
    frameGeo.setAttribute('normal',new THREE.Float32BufferAttribute(cradle.nor,3));
    frameGeo.setIndex(cradle.idx);
    const frameMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.38, metalness: 0.55 });
    frameInst = new THREE.InstancedMesh(frameGeo, frameMat, N);
    g.add(frameInst);
    disposeList.push(frameGeo, frameMat);
  }

  const m4 = new THREE.Matrix4();
  const placePods = (ang) => {
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU + ang;
      m4.makeTranslation(Math.cos(a) * podOrbit, Math.sin(a) * podOrbit, 0);
      glassInst.setMatrixAt(i, m4);
      if (frameInst) frameInst.setMatrixAt(i, m4);
    }
    glassInst.instanceMatrix.needsUpdate = true;
    if (frameInst) frameInst.instanceMatrix.needsUpdate = true;
  };
  let angle = 0;
  placePods(0);

  kit.object(g, {
    far,
    dispose: disposeList,
    update: (dt) => {
      angle = (angle + dt * speed) % TAU;
      trussMesh.rotation.z = angle;
      placePods(angle);
    },
  });
  kit.reserve({ x, z, r: r * 0.6 });
  return g;
}

// -----------------------------------------------------------------------------
// 7. sculptedYacht: multi-deck sleek superyacht with flared bow hull, boot
//    stripe, recessed stern beach-club swim platform, teak aft decks, raked
//    tinted-glass saloon ribbons, overhanging deck eaves, radar arch, satcom
//    domes, and subtle warm aft-deck lighting at night (0 extra draw calls).
// -----------------------------------------------------------------------------
export function sculptedYacht(kit, {
  x, z, y,
  len = 36,
  rot = 0,
  hullColor = '#f4f4f2',
  navy = false,
  dry = false,
  stripeColor = '#1e2c44',
  lit = 0.55,
} = {}) {
  return kit.yacht({x, z, y: y ?? kit.groundY(x,z) + .1, len, rot,
    hullColor, navy, stripeColor, lit, dry});
}

// -----------------------------------------------------------------------------
// 8. towerCrown: architectural stepped setback crown, mechanical louvre band,
//    vertical structural corner fins, and twin spire/antenna masts for tall
//    hero skyscrapers & hotel towers.
// -----------------------------------------------------------------------------
export function towerCrown(kit, {
  x, y, z, w, d, rot = 0,
  crownH = 6.5,
  finH = 0,
  baseY = 0,
  color = '#d8dce2',
  glassColor = '#4c708a',
  accentColor = null,
  spireH = 0,
  lit = 0.5,
} = {}) {
  const isLow = kit.quality === 'low';
  const { pt } = localFrame(x, y, z, rot);

  // Setback glazed mechanical crown + overhanging cornice cap
  const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
  const cw = w * 0.82, cd = d * 0.82;
  kit.box({ x, y, z, w: w + 0.5, d: d + 0.5, h: 0.65, rot, color, mat: mMetal, lit, reserve: false });
  kit.box({ x, y: y + 0.65, z, w: cw, d: cd, h: crownH, rot, color: glassColor, mat: mGlass, lit: 0.6, reserve: false });
  kit.box({ x, y: y + 0.65 + crownH, z, w: cw + 0.7, d: cd + 0.7, h: 0.55, rot, color, mat: mMetal, lit, reserve: false });

  if (!isLow) {
    // External vertical fin ribs on the crown & optionally down the tower corners
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [cx, , cz] = pt(sx * cw * 0.5, 0, sz * cd * 0.5);
        kit.box({ x: cx, y: y + 0.65, z: cz, w: 0.55, d: 0.55, h: crownH + 0.9, rot, color, mat: mMetal, lit, reserve: false });
        if (finH > 0) {
          const [fx, , fz] = pt(sx * (w / 2 + 0.16), 0, sz * (d / 2 + 0.16));
          kit.box({ x: fx, y: baseY, z: fz, w: 0.52, d: 0.52, h: finH, rot, color, mat: mMetal, lit, reserve: false });
        }
      }
    }
    if (accentColor) {
      kit.box({ x, y: y + crownH + 0.15, z, w: cw + 0.2, d: cd + 0.2, h: 0.32, rot, color: accentColor, mat: kit.night ? 'emis' : mMetal, lit: 0.65, reserve: false });
    }
  }

  let top = y + 0.65 + crownH + 0.55;
  if (spireH > 0) {
    kit.cylinder({ x, y: top, z, r: Math.min(1.4, Math.min(w, d) * 0.06), rTop: 0.12, h: spireH, sides: isLow ? 6 : 10, color: '#cfd6e0', mat: mMetal, lit: 0.65, reserve: false });
    top += spireH;
    if (kit.night) {
      kit.box({ x, y: top, z, w: 0.48, d: 0.48, h: 0.48, rot, color: '#ff2416', mat: 'emis', reserve: false });
    }
  }
  return { top };
}
