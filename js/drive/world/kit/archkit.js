// Architectural kit with 2D transform stack, plan runs, procedural FACADE wall bands,
// mitred cornice/ledge sweeps, cantilevered balconies, canopies, parapets, and roof plant.
// Emits into the same GeoBuilder as PropKit so buildings combine analytic facades with sculpted 3D steelwork.
import { FACADE, CHANNEL, clamp, facadeStyle } from './ids.js';
import { PropKit, PAL, railingRun, triangulate2D, vnorm, vcross } from './propkit.js';

// Build perimeter runs around a rectangle [x0..x1] x [z0..z1] (CCW in XZ looking down from +Y so outward normal points out).
// Each run: { pts: [[x,z], ...], len, cls, dir: [dx, dz], out: [nx, nz] }
export function rectRuns(x0, z0, x1, z1) {
  const mk = (a, b, cls) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    // Outward normal for CCW polygon in (x, z) where +z is front:
    // Front edge (x0,z1)->(x1,z1) has dir (+1,0), outward (0,+1) = (-dz/len, dx/len)? Check: (-0, 1) = (0,+1). YES!
    return { pts: [a, b], len, cls, dir: [dx / len, dz / len], out: [-dz / len, dx / len] };
  };
  return [
    mk([x0, z1], [x1, z1], 'front'),
    mk([x1, z1], [x1, z0], 'right'),
    mk([x1, z0], [x0, z0], 'back'),
    mk([x0, z0], [x0, z1], 'left'),
  ];
}

export function polyRuns(pts, classes = null) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    out.push({ pts: [a, b], len, cls: (classes && classes[i]) || 'side', dir: [dx / len, dz / len], out: [-dz / len, dx / len] });
  }
  return out;
}

export class ArchKit {
  constructor(kitOrLod = 0, seed = 29) {
    this.k = kitOrLod instanceof PropKit ? kitOrLod : new PropKit(kitOrLod, seed);
    this.lod = this.k.lod;
    this.near = this.k.near;
    this.mid = this.k.mid;
    this.far = this.k.far;
    // 2D XZ transform stack: { ox, oy, oz, ux, uz, vx, vz } where local +x -> (ux,0,uz), +z -> (vx,0,vz)
    this._stack = [{ ox: 0, oy: 0, oz: 0, ux: 1, uz: 0, vx: 0, vz: 1 }];
  }

  get _tf() { return this._stack[this._stack.length - 1]; }

  push() {
    const t = this._tf;
    this._stack.push({ ...t });
    return this;
  }

  pop() {
    if (this._stack.length > 1) this._stack.pop();
    return this;
  }

  translate(dx, dy, dz) {
    const t = this._tf;
    t.ox += dx * t.ux + dz * t.vx;
    t.oy += dy;
    t.oz += dx * t.uz + dz * t.vz;
    return this;
  }

  rotateY(rad) {
    const t = this._tf, c = Math.cos(rad), s = Math.sin(rad);
    const ux = t.ux * c + t.vx * s, uz = t.uz * c + t.vz * s;
    const vx = -t.ux * s + t.vx * c, vz = -t.uz * s + t.vz * c;
    t.ux = ux; t.uz = uz; t.vx = vx; t.vz = vz;
    return this;
  }

  // Enter wall-local frame along a run: x along wall [0..run.len], z outward from wall plane, y vertical.
  onRun(run, fn) {
    const [a] = run.pts;
    const [dx, dz] = run.dir;
    const [nx, nz] = run.out;
    const p0 = this.pt(a[0], 0, a[1]);
    const t = this._tf;
    const ux = dx * t.ux + dz * t.vx, uz = dx * t.uz + dz * t.vz;
    const vx = nx * t.ux + nz * t.vx, vz = nx * t.uz + nz * t.vz;
    this._stack.push({ ox: p0[0], oy: p0[1], oz: p0[2], ux, uz, vx, vz });
    fn(run.len, run);
    this._stack.pop();
    return this;
  }

  pt(x, y, z) {
    const t = this._tf;
    return [t.ox + x * t.ux + z * t.vx, t.oy + y, t.oz + x * t.uz + z * t.vz];
  }

  dir3(dx, dy, dz) {
    const t = this._tf;
    return vnorm([dx * t.ux + dz * t.vx, dy, dx * t.uz + dz * t.vz]);
  }

  // Box in current architectural transform frame; faces string selects emitted faces from 'xXzZyY' (default all).
  box(x0, y0, z0, x1, y1, z1, faces = 'xXzZyY') {
    const p = (x, y, z) => this.pt(x, y, z);
    const sx = Math.abs(x1 - x0), sy = Math.abs(y1 - y0), sz = Math.abs(z1 - z0);
    const k = this.k;
    if (faces.includes('Z')) k.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), [0, 0, sx, 0, sx, sy, 0, sy]);
    if (faces.includes('z')) k.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), [0, 0, sx, 0, sx, sy, 0, sy]);
    if (faces.includes('X')) k.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), [0, 0, sz, 0, sz, sy, 0, sy]);
    if (faces.includes('x')) k.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), [0, 0, sz, 0, sz, sy, 0, sy]);
    if (faces.includes('Y')) k.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), [0, 0, sx, 0, sx, sz, 0, sz]);
    if (faces.includes('y')) k.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), [0, 0, sx, 0, sx, sz, 0, sz]);
    return this;
  }

  // Horizontal cap polygon [[x, z], ...] at height y.
  cap(polyXZ, y, flipDown = false) {
    const tris = triangulate2D(polyXZ);
    const n = flipDown ? [0, -1, 0] : [0, 1, 0];
    const k = this.k;
    const ids = polyXZ.map(([x, z]) => k._v(this.pt(x, y, z), n, x, z));
    for (let i = 0; i < tris.length; i += 3) {
      if (flipDown) k.b.tri(ids[tris[i]], ids[tris[i + 1]], ids[tris[i + 2]], k._fam);
      else k.b.tri(ids[tris[i]], ids[tris[i + 2]], ids[tris[i + 1]], k._fam);
    }
    return this;
  }

  // Emit FACADE wall bands around perimeter runs.
  // bands: [{ h, storey, bay, spec: (run) => ({ style, color, bay?, storey?, seed?, grounded? }) | null }]
  walls(runs, y0, bands) {
    let y = y0;
    const out = [];
    for (let bi = 0; bi < bands.length; bi++) {
      const band = bands[bi];
      const y1 = y + band.h;
      const storey = band.storey || band.h;
      for (let ri = 0; ri < runs.length; ri++) {
        const run = runs[ri];
        const sp = typeof band.spec === 'function' ? band.spec(run, bi) : band.spec;
        if (!sp) continue;
        const style = sp.style !== undefined ? sp.style : facadeStyle(FACADE.PIT_CURTAIN, 0, false);
        const bayNom = sp.bay || band.bay || 3.4;
        const nBays = Math.max(1, Math.round(run.len / bayNom));
        const exactBay = run.len / nBays;
        const bayDm = clamp(Math.round(exactBay * 10), 8, 255);
        const stDm = clamp(Math.round((sp.storey || storey) * 10), 10, 255);
        const seed = sp.seed !== undefined ? sp.seed : ((this.k.seed + bi * 17 + ri * 31) & 255);
        const col = sp.color || PAL.white;
        const grounded = sp.grounded !== undefined ? sp.grounded : (bi === 0);

        const [a, b] = run.pts;
        const pA0 = this.pt(a[0], y, a[1]);
        const pB0 = this.pt(b[0], y, b[1]);
        const pB1 = this.pt(b[0], y1, b[1]);
        const pA1 = this.pt(a[0], y1, a[1]);
        const n = this.dir3(run.out[0], 0, run.out[1]);

        this.k.facade(style, col, stDm, bayDm, seed);
        const occBot = grounded ? 0.68 : (sp.occBot !== undefined ? sp.occBot : 0.92);
        const occTop = sp.occTop !== undefined ? sp.occTop : 1.0;

        // Subdivide near ground so ground-line AO gradient stays tight (0.9 m reach)
        if (grounded && band.h > 1.2 && this.mid) {
          const ym = Math.min(y + 0.9, y1);
          const pAm = this.pt(a[0], ym, a[1]);
          const pBm = this.pt(b[0], ym, b[1]);
          const v0 = this.k._v(pA0, n, 0, 0, occBot);
          const v1 = this.k._v(pB0, n, run.len, 0, occBot);
          const v2 = this.k._v(pBm, n, run.len, ym - y, 0.97);
          const v3 = this.k._v(pAm, n, 0, ym - y, 0.97);
          const v4 = this.k._v(pB1, n, run.len, band.h, occTop);
          const v5 = this.k._v(pA1, n, 0, band.h, occTop);
          this.k.b.quad(v0, v1, v2, v3, this.k._fam);
          this.k.b.quad(v3, v2, v4, v5, this.k._fam);
        } else {
          const v0 = this.k._v(pA0, n, 0, 0, occBot);
          const v1 = this.k._v(pB0, n, run.len, 0, occBot);
          const v2 = this.k._v(pB1, n, run.len, band.h, occTop);
          const v3 = this.k._v(pA1, n, 0, band.h, occTop);
          this.k.b.quad(v0, v1, v2, v3, this.k._fam);
        }
      }
      out.push({ y0: y, y1, h: band.h, storey });
      y = y1;
    }
    return out;
  }

  // Mitred cornice / horizontal slab edge / roof coping projecting `proj` beyond runs from y0 to y1.
  ledge(runs, y0, y1, proj, opts = {}) {
    if (!runs.length) return this;
    const n = runs.length;
    const closed = opts.closed !== false && n >= 3;
    const outer = [];
    for (let i = 0; i < n; i++) {
      const rPrev = runs[(i + n - 1) % n], rCur = runs[i];
      const p = rCur.pts[0];
      if (!closed && i === 0) {
        outer.push([p[0] + rCur.out[0] * proj, p[1] + rCur.out[1] * proj]);
      } else {
        const n1 = rPrev.out, n2 = rCur.out;
        const denom = Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
        const s = proj / denom;
        outer.push([p[0] + (n1[0] + n2[0]) * s, p[1] + (n1[1] + n2[1]) * s]);
      }
    }
    if (!closed) {
      const last = runs[n - 1];
      const p = last.pts[1];
      outer.push([p[0] + last.out[0] * proj, p[1] + last.out[1] * proj]);
    }

    const k = this.k;
    for (let i = 0; i < n; i++) {
      const r = runs[i];
      const inA = r.pts[0], inB = r.pts[1];
      const outA = outer[i], outB = outer[(i + 1) % outer.length];
      // Outer fascia
      if (opts.lipColor) k.steel(opts.lipColor, 0.42, 0.14);
      k.occ(1.0);
      k.quad(this.pt(outA[0], y0, outA[1]), this.pt(outB[0], y0, outB[1]), this.pt(outB[0], y1, outB[1]), this.pt(outA[0], y1, outA[1]));
      // Top surface
      if (opts.top !== false) {
        if (opts.topColor) k.steel(opts.topColor, 0.5, 0.16);
        k.occ(1.0);
        k.quad(this.pt(inA[0], y1, inA[1]), this.pt(outA[0], y1, outA[1]), this.pt(outB[0], y1, outB[1]), this.pt(inB[0], y1, inB[1]));
      }
      // Underside soffit (baked occlusion!)
      if (opts.bottom !== false && !this.far) {
        if (opts.soffitColor) k.steel(opts.soffitColor, 0.58, 0.12);
        k.occ(opts.underOcc !== undefined ? opts.underOcc : 0.48);
        k.quad(this.pt(outA[0], y0, outA[1]), this.pt(inA[0], y0, inA[1]), this.pt(inB[0], y0, inB[1]), this.pt(outB[0], y0, outB[1]));
      }
    }
    k.occ(1.0);
    return this;
  }

  // Roof deck with perimeter parapet wall and coping cap.
  parapet(runs, roofY, h = 0.65, opts = {}) {
    const t = opts.t || 0.28;
    const inner = [];
    const n = runs.length;
    for (let i = 0; i < n; i++) {
      const rPrev = runs[(i + n - 1) % n], rCur = runs[i], p = rCur.pts[0];
      const n1 = rPrev.out, n2 = rCur.out;
      const s = t / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
      inner.push([p[0] - (n1[0] + n2[0]) * s, p[1] - (n1[1] + n2[1]) * s]);
    }
    const outer = runs.map((r) => r.pts[0]);

    // Roof surface
    this.k.roofing(opts.roofKind !== undefined ? opts.roofKind : 2, opts.roofColor || [0.36, 0.37, 0.39], 0.3).occ(0.95);
    this.cap(inner, roofY, false);

    // Outer & inner parapet faces + coping
    for (let i = 0; i < n; i++) {
      const oA = outer[i], oB = outer[(i + 1) % n];
      const iA = inner[i], iB = inner[(i + 1) % n];
      this.k.steel(opts.color || PAL.steelLight, 0.46, 0.14).occ(1.0);
      this.k.quad(this.pt(oA[0], roofY, oA[1]), this.pt(oB[0], roofY, oB[1]), this.pt(oB[0], roofY + h, oB[1]), this.pt(oA[0], roofY + h, oA[1]));
      if (!this.far) {
        this.k.concrete(opts.innerColor || PAL.concreteDark, 24, 0.35).occ(0.75);
        this.k.quad(this.pt(iB[0], roofY, iB[1]), this.pt(iA[0], roofY, iA[1]), this.pt(iA[0], roofY + h, iA[1]), this.pt(iB[0], roofY + h, iB[1]));
      }
      this.k.bare(1, 0.36, opts.copingColor || PAL.alu).occ(1.0);
      this.k.quad(this.pt(iA[0], roofY + h, iA[1]), this.pt(oA[0], roofY + h, oA[1]), this.pt(oB[0], roofY + h, oB[1]), this.pt(iB[0], roofY + h, iB[1]));
    }
    return this;
  }

  // Cantilevered balcony in current wall frame (call inside onRun): deck slab + fascia + glass/steel balustrade.
  balcony(x0, x1, y, proj, opts = {}) {
    if (this.far) return this;
    const th = opts.th || 0.24;
    const h = opts.railH || 1.12;
    const k = this.k;

    // Deck top & soffit
    k.concrete(opts.deckColor || PAL.concreteDark, 15, 0.28).occ(0.95);
    this.box(x0, y - th, 0, x1, y, proj, 'Y');
    k.steel(opts.fasciaColor || PAL.graphite, 0.38, 0.1).occ(1.0);
    this.box(x0, y - th, 0, x1, y, proj, 'xXZ');
    k.steel(opts.soffitColor || PAL.charcoal, 0.55, 0.1).occ(0.45);
    this.box(x0, y - th, 0, x1, y, proj, 'y');

    // Architectural stainless & glass balustrade
    const pts = [];
    if (opts.leftRail !== false) pts.push(this.pt(x0 + 0.06, y, 0.04));
    pts.push(this.pt(x0 + 0.06, y, proj - 0.06));
    pts.push(this.pt(x1 - 0.06, y, proj - 0.06));
    if (opts.rightRail !== false) pts.push(this.pt(x1 - 0.06, y, 0.04));
    railingRun(k, pts, h, {
      glass: opts.glass !== false,
      glassColor: opts.glassColor || PAL.clearGlass,
      glassOpacity: opts.glassOpacity ?? 0.36,
      color: opts.railColor || PAL.alu,
      postGap: opts.postGap || 1.8,
    });
    k.occ(1.0);
    return this;
  }

  // Industrial rooftop HVAC chiller banks, vents, and broadcast/timing antennas inside [x0..x1] x [z0..z1].
  // Also emits compact LOD2 silhouettes so heli / long-range shots never see bare grey roof slabs.
  roofPlant(x0, z0, x1, z1, y, opts = {}) {
    const w = x1 - x0, d = z1 - z0;
    if (w < 2.5 || d < 2.5) return this;
    const k = this.k;
    const units = opts.units !== undefined ? opts.units : Math.max(1, Math.min(4, Math.floor(w / 5)));

    if (this.far) {
      // Lightweight LOD2 mechanical penthouse & chiller silhouette (10 tris/unit, no fans/ducts)
      const farUnits = Math.min(2, Math.max(1, units));
      for (let i = 0; i < farUnits; i++) {
        const f = (i + 0.5) / farUnits;
        const ux = x0 + 1.0 + f * Math.max(0.5, w - 2.0);
        const uz = z0 + d * (0.42 + 0.22 * k.h(101 + i));
        k.steel(PAL.steelLight, 0.48, 0.20).occ(0.95);
        this.box(ux - 0.95, y, uz - 0.72, ux + 0.95, y + 1.15, uz + 0.72, 'xXzZY');
      }
      if (opts.mast) {
        const mx = opts.mastX !== undefined ? opts.mastX : (x0 + x1) * 0.5;
        const mz = opts.mastZ !== undefined ? opts.mastZ : (z0 + z1) * 0.5;
        const mh = opts.mastH || 5.2;
        k.steel(PAL.white, 0.4, 0.14).occ(1.0);
        k.cyl(this.pt(mx, y, mz), this.pt(mx, y + mh, mz), 0.11, 0.04, 4, { capB: true });
        k.emissive([1.0, 0.14, 0.08], 14, CHANNEL.BEACON);
        this.box(mx - 0.12, y + mh, mz - 0.12, mx + 0.12, y + mh + 0.24, mz + 0.12, 'xXzZyY');
      }
      k.occ(1.0);
      return this;
    }

    for (let i = 0; i < units; i++) {
      const f = (i + 0.5) / units;
      const ux = x0 + 1.0 + f * Math.max(0.5, w - 2.0);
      const uz = z0 + d * (0.35 + 0.3 * k.h(101 + i));
      const hw = 0.85, hd = 0.62, uh = 0.92;
      // Concrete plinth pad
      k.concrete(PAL.concrete, 0, 0.35).occ(0.88);
      this.box(ux - hw - 0.08, y, uz - hd - 0.08, ux + hw + 0.08, y + 0.12, uz + hd + 0.08, 'xXzZY');
      // Louvred chiller housing
      k.steel(PAL.offWhite, 0.48, 0.22).occ(0.96);
      this.box(ux - hw, y + 0.12, uz - hd, ux + hw, y + 0.12 + uh, uz + hd, 'xXzZY');
      // Top dark fan shrouds
      if (k.near) {
        k.steel(PAL.graphite, 0.55, 0.15).occ(0.75);
        for (const ox of [-0.42, 0.42]) {
          const c0 = this.pt(ux + ox, y + 0.12 + uh, uz);
          const c1 = this.pt(ux + ox, y + 0.12 + uh + 0.1, uz);
          k.cyl(c0, c1, 0.3, 0.28, 8, { capB: true });
        }
      }
    }

    // Galvanised extraction ducts / roof vents
    if (k.near) {
      k.bare(2, 0.48, PAL.galv).occ(0.92);
      const nv = Math.min(4, Math.max(1, Math.floor(w / 4)));
      for (let i = 0; i < nv; i++) {
        const vx = x0 + 0.8 + ((i + 0.5) / nv) * (w - 1.6);
        const vz = z0 + d * 0.78;
        const p0 = this.pt(vx, y, vz), p1 = this.pt(vx, y + 0.52, vz), p2 = this.pt(vx, y + 0.66, vz);
        k.cyl(p0, p1, 0.11, 0.11, 6);
        k.cyl(p1, p2, 0.2, 0.04, 6, { capA: true, capB: true });
      }
    }

    // Optional rooftop timing / telemetry mast with red aviation beacon
    if (opts.mast) {
      const mx = opts.mastX !== undefined ? opts.mastX : (x0 + x1) * 0.5;
      const mz = opts.mastZ !== undefined ? opts.mastZ : (z0 + z1) * 0.5;
      const mh = opts.mastH || 5.2;
      const p0 = this.pt(mx, y, mz), p1 = this.pt(mx, y + mh, mz);
      k.steel(PAL.white, 0.4, 0.14).occ(1.0);
      k.cyl(p0, p1, 0.09, 0.035, k.n(8, 4), { capB: true });
      if (k.near) {
        // Crossbar antennas
        for (const fy of [0.58, 0.76, 0.90]) {
          const ay = y + mh * fy, span = 0.85 * (1.2 - fy);
          k.bare(1, 0.35, PAL.alu).cyl(this.pt(mx - span, ay, mz), this.pt(mx + span, ay, mz), 0.016, 0.016, 4, { capA: true, capB: true });
        }
      }
      // Red aviation obstruction beacon on top
      k.emissive([1.0, 0.14, 0.08], 14, CHANNEL.BEACON);
      k.ellipsoid(this.pt(mx, y + mh + 0.12, mz), 0.11, 0.14, 0.11, k.n(8, 4), k.n(5, 3));
    }
    k.occ(1.0);
    return this;
  }
}
