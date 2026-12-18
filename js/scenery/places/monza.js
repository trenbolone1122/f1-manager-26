// Autodromo Nazionale Monza (Parco di Monza): Duomo di Monza campanile & striped marble basilica,
// neoclassical Villa Reale with colonnades, arcades & balustrades, historic Sopraelevata concrete
// banked oval with viaduct trestles, Autodromo paddock & race control complex, and Lesmo royal cascine.
import {
  controlTower,
  canopyRoof,
  roofPlant,
  architecturalPodium,
  localFrame,
  matOf,
} from '../landmark-kit.js';

// Corner-exact rotated-rectangle reserve so no trunk (<3 m) or Parco di Monza canopy intersects walls, eaves, or porticos.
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

export default {
  id: 'monza',
  build(ctx) {
    const { kit, path, quality, clearOfTrack } = ctx;
    const { groundRange } = kit;
    const hi = quality === 'high', med = quality !== 'low', low = quality === 'low';
    if (med) kit.setChunk(2400, 640);

    const mMetal = matOf(kit, 'metal');
    const mGlass = matOf(kit, 'glass');

    const OCHRE = ['#e8c88a', '#e2bc84', '#efe5d0', '#d8956c', '#dfd2b8', '#e6c294'];
    const STONE = ['#d8cdb8', '#c8b8a0', '#e0d6c4', '#c69a7c'];
    const TILE = ['#b55d3a', '#a85334', '#c26b44'];

    // Helper: classical rooftop balustrade around rectangular roof perimeter (med/high only)
    function addBalustrade(x, y, z, w, d, rot, color = '#ece4d2') {
      if (low) return;
      const { pt } = localFrame(x, y, z, rot);
      const railH = 1.35, railW = 0.42;
      const hw = w * 0.5 - 0.35, hd = d * 0.5 - 0.35;
      // Continuous lower plinth & upper marble coping rail along all 4 sides
      const sides = [
        { cx: 0, cz: hd, rw: w - 0.4, rd: railW },
        { cx: 0, cz: -hd, rw: w - 0.4, rd: railW },
        { cx: hw, cz: 0, rw: railW, rd: Math.max(0.6, d - 1.1) },
        { cx: -hw, cz: 0, rw: railW, rd: Math.max(0.6, d - 1.1) },
      ];
      for (const s of sides) {
        const [sx, sy, sz] = pt(s.cx, 0, s.cz);
        kit.box({ x: sx, y: sy, z: sz, w: s.rw, d: s.rd, h: 0.34, rot, color: '#d8ceb8', reserve: false });
        kit.box({ x: sx, y: sy + railH - 0.24, z: sz, w: s.rw + 0.14, d: s.rd + 0.14, h: 0.24, rot, color, reserve: false });
      }
      // Repeating stone balustrade piers & balusters along front/back & sides
      const nX = Math.max(4, Math.min(hi ? 15 : 9, Math.round(w / (hi ? 5.5 : 8.5)) + 1));
      const nZ = Math.max(3, Math.min(hi ? 7 : 5, Math.round(d / (hi ? 5.5 : 8.5)) + 1));
      for (let i = 0; i < nX; i++) {
        const lx = ((i / (nX - 1)) - 0.5) * (w - 0.7);
        const major = i === 0 || i === nX - 1 || i % 3 === 0;
        const pw = major ? 0.68 : 0.36;
        for (const sz of [-1, 1]) {
          const [px, py, pz] = pt(lx, 0.32, sz * hd);
          kit.box({ x: px, y: py, z: pz, w: pw, d: pw, h: railH - 0.48, rot, color, reserve: false });
          if (major && hi) {
            // Classical sculpted marble urn finial atop major balustrade piers
            kit.cylinder({ x: px, y: py + railH - 0.16, z: pz, r: 0.26, rTop: 0.14, h: 0.55, sides: 6, color: '#f4eee0', reserve: false });
          }
        }
      }
      for (let i = 1; i < nZ - 1; i++) {
        const lz = ((i / (nZ - 1)) - 0.5) * (d - 0.7);
        const pw = i % 2 === 0 ? 0.58 : 0.34;
        for (const sx of [-1, 1]) {
          const [px, py, pz] = pt(sx * hw, 0.32, lz);
          kit.box({ x: px, y: py, z: pz, w: pw, d: pw, h: railH - 0.48, rot, color, reserve: false });
        }
      }
    }

    // Classic Lombardy cascina / royal park villa: warm ochre stucco + arched travertine portico + pilasters + terracotta hip roof
    function addVilla(x, z, w, d, h, rot, { color = OCHRE[0], wings = false, portico = true, tile = TILE[0], clearR = 0, hero = false } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.56, 12)) return;
      const g = groundRange(x, z, w + 4, d + 4, rot);
      const y0 = g.lo;
      if (clearR > 0) kit.reserve({ x, z, r: clearR });
      // Explicit corner-tight reservation (y0 skips auto-reserve!) covering plinth + cornice + portico
      reserveRect(kit, x, z, w + 2.4, d + (portico ? 6.0 : 2.4), rot, low ? 3.5 : 8.5);

      // Warm travertine/limestone base plinth
      kit.box({ x, z, y: y0 - 2.0, w: w + 1.6, d: d + 1.6, h: 3.8, rot, color: '#cfc4ae', reserve: true });
      const b = kit.building({ x, z, y: y0 + 1.6, w, d, h, rot, style: 'stucco', color, roof: 'hip', roofColor: tile, plinth: false, reserve: false });
      // Stone cornice belt beneath eaves
      kit.box({ x, z, y: b.top - 0.3, w: w + 1.0, d: d + 1.0, h: 0.6, rot, color: '#e6decb', reserve: false });

      if (low) return;

      const { pt } = localFrame(x, y0 + 1.6, z, rot);
      const sn = Math.sin(rot), cs = Math.cos(rot);

      // Horizontal piano-nobile stone stringcourse + projecting vertical corner & bay pilasters
      kit.box({ x, z, y: y0 + 1.6 + h * 0.46, w: w + 0.55, d: d + 0.55, h: 0.45, rot, color: '#e7dec9', reserve: false });
      const nPil = hero ? (hi ? 7 : 5) : (hi ? 5 : 3);
      for (let i = 0; i < nPil; i++) {
        const lx = ((i / (nPil - 1)) - 0.5) * (w - 0.8);
        for (const sz of [-1, 1]) {
          const [px, py, pz] = pt(lx, 0, sz * (d * 0.5 + 0.18));
          kit.box({ x: px, y: py, z: pz, w: 0.72, d: 0.42, h: h - 0.3, rot, color: '#e8dfc9', reserve: false });
        }
      }

      // Neoclassical courtyard wings flanking the main pavilion
      if (wings) {
        const ww = w * 0.34, wd = d * 0.90, wh = Math.max(8, h * 0.72);
        for (const sx of [-1, 1]) {
          const lx = sx * (w * 0.5 + ww * 0.40), lz = d * 0.36;
          const wx = x + lx * cs + lz * sn, wz = z - lx * sn + lz * cs;
          if (!clearOfTrack(wx, wz, Math.hypot(ww, wd) * 0.55, 10)) continue;
          reserveRect(kit, wx, wz, ww + 1.6, wd + 1.6, rot, 8.5);
          const wb = kit.building({ x: wx, z: wz, y: y0 + 1.4, w: ww, d: wd, h: wh, rot, style: 'stucco', color: '#ede3cc', roof: 'hip', roofColor: tile, plinth: false, reserve: false });
          kit.box({ x: wx, z: wz, y: wb.top - 0.25, w: ww + 0.8, d: wd + 0.8, h: 0.5, rot, color: '#e6decb', reserve: false });
        }
      }

      // Stone colonnade portico arches + fluted columns + terrace balustrade along front facade
      if (portico && w >= 24) {
        const nArch = Math.min(hi ? 7 : 5, Math.max(3, Math.floor(w / 6.8)));
        const portW = w - 3.6;
        const span = portW / nArch;
        const pZ = d * 0.5 + 2.2;
        // Shadowed recessed arcade floor & dark backing depth
        const [bx, by, bz] = pt(0, 0, d * 0.5 + 0.9);
        kit.box({ x: bx, y: by - 0.3, z: bz, w: portW + 1.8, d: 3.2, h: 0.55, rot, color: '#cfc4ae', reserve: false });
        for (let i = 0; i <= nArch; i++) {
          const lx = ((i / nArch) - 0.5) * portW;
          const [cx, cy, cz] = pt(lx, 0.2, pZ);
          kit.cylinder({ x: cx, y: cy, z: cz, r: 0.42, rTop: 0.36, h: 4.1, sides: hi ? 10 : 7, color: '#eae2cf', reserve: false });
          kit.box({ x: cx, y: cy + 4.1, z: cz, w: 1.05, d: 1.05, h: 0.32, rot, color: '#e2d9c4', reserve: false });
        }
        for (let i = 0; i < nArch; i++) {
          const lx = ((i + 0.5) / nArch - 0.5) * portW;
          const [ax, ay, az] = pt(lx, 3.6, pZ);
          kit.arch({ x: ax, z: az, y: ay, span: span * 0.86, rise: 1.85, thick: 0.58, depth: 1.25, rot, color: '#e3dac6', segs: hi ? 10 : 7 });
        }
        // Entablature terrace slab & portico balustrade above loggia
        const [ex, ey, ez] = pt(0, 5.7, d * 0.5 + 1.35);
        kit.box({ x: ex, y: ey, z: ez, w: portW + 2.0, d: 3.1, h: 0.65, rot, color: '#ece4d2', reserve: false });
        if (hero) {
          // Central triangular gable pediment crowning hero cascina
          const [gx, gy, gz] = pt(0, h - 0.2, d * 0.5 + 0.3);
          kit.box({ x: gx, y: gy, z: gz, w: w * 0.38, d: 1.8, h: 1.1, rot, color: '#efe7d5', reserve: false });
          kit.roof({ x: gx, y: gy + 1.1, z: gz, w: w * 0.38, d: 2.2, rot, kind: 'gable', rise: 3.4, color: '#e6ddc7', over: 0.3 });
          addBalustrade(ex, ey + 0.65, ez, portW + 1.4, 2.6, rot, '#efe7d6');
        }
      }

      // Traditional Lombardy terracotta chimney stacks on roof ridge
      if (hi && hero) {
        for (const sx of [-0.28, 0.28]) {
          const [cx, cy, cz] = pt(sx * w, h + 1.4, 0);
          kit.box({ x: cx, y: cy, z: cz, w: 1.2, d: 1.2, h: 3.2, rot, color: '#d8c8ae', reserve: false });
          kit.box({ x: cx, y: cy + 3.2, z: cz, w: 1.6, d: 1.6, h: 0.35, rot, color: tile, reserve: false });
        }
      }
    }

    // -------------------------------------------------------------------------
    // 1. LESMO / SERRAGLIO ROYAL PARK VISTA (framed dead-ahead from s=2600)
    // -------------------------------------------------------------------------
    addVilla(648, -610, 44, 20, 21, Math.PI - 0.08, { color: '#ecd198', wings: true, portico: true, tile: '#b85c38', clearR: 48, hero: true });

    // Historic Lombardy Brick & Travertine Estate Belvedere Watchtower (682, -608)
    {
      const btX = 682, btZ = -608;
      if (clearOfTrack(btX, btZ, 14, 14)) {
        const y0 = groundRange(btX, btZ, 14, 14, 0).lo;
        kit.reserve({ x: btX, z: btZ, r: 22 });
        if (low) {
          kit.box({ x: btX, z: btZ, y: y0 - 2.0, w: 11.5, d: 11.5, h: 32, color: '#cfa078', topColor: '#c29068', reserve: true });
          for (const bandY of [10, 20, 29]) {
            kit.box({ x: btX, z: btZ, y: y0 + bandY, w: 12.4, d: 12.4, h: 0.9, color: '#ede5d4', reserve: false });
          }
          kit.box({ x: btX, z: btZ, y: y0 + 30.0, w: 10.6, d: 10.6, h: 5.5, color: '#efe7d6', reserve: false });
          kit.roof({ x: btX, z: btZ, y: y0 + 35.5, w: 11.6, d: 11.6, rot: 0, kind: 'hip', rise: 4.8, color: '#b45a38', over: 0.7 });
        } else {
          // Stepped battered travertine base plinth + warm terracotta-brick shaft
          kit.box({ x: btX, z: btZ, y: y0 - 2.2, w: 13.4, d: 13.4, h: 5.6, color: '#cfc4ae', reserve: true });
          kit.box({ x: btX, z: btZ, y: y0 + 3.4, w: 11.4, d: 11.4, h: 26.6, color: '#c88c62', topColor: '#b97e56', reserve: false });
          // Corner brick/stone buttress pilasters rising cleanly to the corbeled cornice
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              kit.box({ x: btX + sx * 5.5, z: btZ + sz * 5.5, y: y0 + 3.4, w: 1.5, d: 1.5, h: 26.6, color: '#dfd5c0', reserve: false });
            }
          }
          // Stone belt stringcourses & dark recessed arched watch windows
          for (const bandY of [10.5, 19.5, 28.5]) {
            kit.box({ x: btX, z: btZ, y: y0 + bandY, w: 12.6, d: 12.6, h: 0.85, color: '#efe7d6', reserve: false });
          }
          for (const wy of [12.8, 21.8]) {
            for (const [dx, dz, rw, rd] of [[0, 5.75, 2.2, 0.3], [0, -5.75, 2.2, 0.3], [5.75, 0, 0.3, 2.2], [-5.75, 0, 0.3, 2.2]]) {
              kit.box({ x: btX + dx, z: btZ + dz, y: y0 + wy, w: rw, d: rd, h: 4.2, color: '#272932', reserve: false });
            }
          }
          // Corbeled machicolation cornice deck
          kit.box({ x: btX, z: btZ, y: y0 + 29.4, w: 13.4, d: 13.4, h: 1.1, color: '#e6ddc9', reserve: false });
          // Open 4-sided arched Belvedere Loggia chamber (dark recessed interior + corner piers + twin arches on all 4 faces!)
          const logY = y0 + 30.5;
          kit.box({ x: btX, z: btZ, y: logY, w: 8.6, d: 8.6, h: 5.8, color: '#22242c', reserve: false });
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              kit.box({ x: btX + sx * 5.2, z: btZ + sz * 5.2, y: logY, w: 1.55, d: 1.55, h: 6.2, color: '#efe7d6', reserve: false });
            }
          }
          for (let side = 0; side < 4; side++) {
            const r = side * Math.PI * 0.5;
            const sn = Math.sin(r), cs = Math.cos(r);
            const fx = btX + sn * 5.3, fz = btZ + cs * 5.3;
            // Central marble loggia column + paired arches
            kit.cylinder({ x: fx, y: logY, z: fz, r: 0.34, rTop: 0.30, h: 3.8, sides: 8, color: '#f2ead9', reserve: false });
            for (const s of [-1, 1]) {
              const ax = fx + cs * (s * 2.1), az = fz - sn * (s * 2.1);
              kit.arch({ x: ax, z: az, y: logY + 3.4, span: 3.6, rise: 1.8, thick: 0.55, depth: 1.1, rot: r, color: '#efe7d6', segs: 8 });
            }
          }
          // Crowning eaves cornice + overhanging terracotta hip roof + bronze finial
          kit.box({ x: btX, z: btZ, y: logY + 6.1, w: 12.6, d: 12.6, h: 0.85, color: '#ebe2cf', reserve: false });
          kit.roof({ x: btX, z: btZ, y: logY + 6.95, w: 12.2, d: 12.2, rot: 0, kind: 'hip', rise: 5.4, color: '#b45a38', over: 1.0 });
          kit.cylinder({ x: btX, y: logY + 12.2, z: btZ, r: 0.16, rTop: 0.05, h: 3.2, sides: 6, color: '#5c5448', mat: mMetal, reserve: false });
        }
      }
    }

    // Flanking historic park cascine & steward villas across the eastern/central Lesmo park vista
    const lesmoVillas = [
      { x: 595, z: -595, w: 32, d: 16, h: 17, rot: Math.PI + 0.06, color: '#efe4ce', wings: false, portico: true,  clearR: 32 },
      { x: 736, z: -620, w: 34, d: 18, h: 19, rot: Math.PI - 0.14, color: '#d8966e', wings: false, portico: true,  clearR: 30 },
      { x: 660, z: -450, w: 40, d: 18, h: 22, rot: Math.PI - 0.06, color: '#e6c48c', wings: true,  portico: false, clearR: 34 },
      { x: 718, z: -520, w: 32, d: 16, h: 18, rot: Math.PI - 0.10, color: '#ead8b2', wings: false, portico: false, clearR: 0 },
      { x: 545, z: -535, w: 30, d: 16, h: 17, rot: Math.PI + 0.12, color: '#e4be8a', wings: false, portico: false, clearR: 0 },
      { x: 678, z: -260, w: 38, d: 18, h: 21, rot: Math.PI - 0.05, color: '#e8cfa0', wings: true,  portico: false, clearR: 0 },
    ];
    for (let i = 0; i < lesmoVillas.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const v = lesmoVillas[i];
      addVilla(v.x, v.z, v.w, v.d, v.h, v.rot, { ...v, tile: TILE[i % TILE.length] });
    }

    // -------------------------------------------------------------------------
    // 2. ASCARI / VILLA REALE DI MONZA — Piermarini Neoclassical Royal Palace
    //    Colonnades, 11-bay ground travertine arcade, hexastyle pedimented portico,
    //    pilasters, and continuous rooftop balustrades on main body + wings!
    // -------------------------------------------------------------------------
    kit.reserve({ x: -386, z: 222, r: 46 });
    kit.reserve({ x: -414, z: 256, r: 44 });
    {
      const vrX = -434, vrZ = 274, vrRot = Math.PI + 0.44;
      if (clearOfTrack(vrX, vrZ, 52, 12)) {
        const y0 = groundRange(vrX, vrZ, 96, 40, vrRot).lo;
        kit.reserve({ x: vrX, z: vrZ, r: 64 });
        reserveRect(kit, vrX, vrZ, 100, 32, vrRot, low ? 3.5 : 9.0);
        const sn = Math.sin(vrRot), cs = Math.cos(vrRot);
        const { pt } = localFrame(vrX, y0 + 2.5, vrZ, vrRot);

        // Travertine royal plinth + main palace body
        kit.box({ x: vrX, z: vrZ, y: y0 - 2.0, w: 98, d: 26, h: 4.8, rot: vrRot, color: '#d8ceb8', reserve: true });
        const mb = kit.building({ x: vrX, z: vrZ, y: y0 + 2.5, w: 92, d: 22, h: 26, rot: vrRot, style: 'stucco', color: '#f3e8cc', roof: 'hip', roofColor: '#aa5b3c', plinth: false, reserve: false });
        kit.box({ x: vrX, z: vrZ, y: mb.top - 0.4, w: 34, d: 24, h: 6.2, rot: vrRot, color: '#f7efdc', reserve: false });
        kit.roof({ x: vrX, z: vrZ, y: mb.top + 5.8, w: 34, d: 24, rot: vrRot, kind: 'gable', rise: 6.6, color: '#b8603c', over: 0.5 });

        // Symmetrical neoclassical forecourt wings
        const wingRefs = [];
        for (const sx of [-1, 1]) {
          const lx = sx * 39, lz = 21;
          const wx = vrX + lx * cs + lz * sn, wz = vrZ - lx * sn + lz * cs;
          if (!clearOfTrack(wx, wz, 20, 10)) continue;
          reserveRect(kit, wx, wz, 22, 30, vrRot, low ? 3.5 : 9.0);
          const wb = kit.building({ x: wx, z: wz, y: y0 + 2.2, w: 20, d: 28, h: 20, rot: vrRot, style: 'stucco', color: '#ede0c2', roof: 'hip', roofColor: '#b05c3a', plinth: false, reserve: false });
          wingRefs.push({ sx, wx, wz, wb });
        }

        if (!low) {
          // Formal Cortile d'Onore pale gravel parterre forecourt decal
          const [cx, , cz] = pt(0, 0, 26);
          if (clearOfTrack(cx, cz, 26, 8)) {
            kit.decal({ x: cx, z: cz, w: 66, d: 38, rot: vrRot, color: '#d8cfb8' });
          }

          // Continuous ground-floor rusticated travertine arcade (11 semicircular arches across front facade!)
          const nArc = hi ? 11 : 7;
          const arcSpan = 88 / nArc;
          const fz = 11 + 2.4;
          // Recessed dark shadowed arcade gallery + stone base curb
          const [gx, gy, gz] = pt(0, 0, 11 + 1.1);
          kit.box({ x: gx, y: gy, z: gz, w: 90, d: 2.2, h: 6.8, rot: vrRot, color: '#2b2824', reserve: false });
          for (let i = 0; i <= nArc; i++) {
            const lx = ((i / nArc) - 0.5) * 88;
            const [px, py, pz] = pt(lx, 0, fz);
            kit.box({ x: px, y: py, z: pz, w: 1.35, d: 1.55, h: 5.4, rot: vrRot, color: '#e6ddc7', reserve: false });
          }
          for (let i = 0; i < nArc; i++) {
            const lx = ((i + 0.5) / nArc - 0.5) * 88;
            const [ax, ay, az] = pt(lx, 4.9, fz);
            kit.arch({ x: ax, z: az, y: ay, span: arcSpan * 0.84, rise: 2.3, thick: 0.72, depth: 1.55, rot: vrRot, color: '#ebe2cc', segs: hi ? 10 : 7 });
          }
          // Heavy rusticated stone piano-nobile belt course & projecting eaves modillion cornice
          kit.box({ x: vrX, z: vrZ, y: y0 + 10.1, w: 94.4, d: 26.8, h: 0.95, rot: vrRot, color: '#efe7d5', reserve: false });
          kit.box({ x: vrX, z: vrZ, y: mb.top - 0.55, w: 94.6, d: 24.4, h: 1.15, rot: vrRot, color: '#f2ead9', reserve: false });

          // Monumental Central Hexastyle Corinthian Portico + Grand Ceremonial Steps + Sculpted Pediment
          const pZ = 14.8;
          // Broad stepped marble entrance stairs
          for (let st = 0; st < 3; st++) {
            const [sx, sy, sz] = pt(0, -2.0 + st * 0.75, pZ + 3.2 - st * 1.1);
            kit.box({ x: sx, y: sy, z: sz, w: 28 + (2 - st) * 2.4, d: 3.4, h: 0.75, rot: vrRot, color: '#dfd6c2', reserve: false });
          }
          // 6 fluted giant-order Corinthian limestone columns rising cleanly across the piano nobile!
          const nCols = 6;
          for (let i = 0; i < nCols; i++) {
            const lx = ((i / (nCols - 1)) - 0.5) * 26;
            const [cx2, cy2, cz2] = pt(lx, 0.2, pZ);
            // Column pedestal base, tapered fluted shaft, flared Corinthian capital
            kit.box({ x: cx2, y: cy2, z: cz2, w: 1.85, d: 1.85, h: 1.4, rot: vrRot, color: '#e2d9c4', reserve: false });
            kit.cylinder({ x: cx2, y: cy2 + 1.4, z: cz2, r: 0.78, rTop: 0.66, h: 22.8, sides: hi ? 12 : 8, color: '#f5efe0', reserve: false });
            kit.box({ x: cx2, y: cy2 + 24.2, z: cz2, w: 2.1, d: 2.1, h: 0.95, rot: vrRot, color: '#efe7d4', reserve: false });
          }
          // Classical entablature architrave & sculpted open raking pediment crowning the portico!
          const [ex, ey, ez] = pt(0, 25.15, pZ - 1.2);
          kit.box({ x: ex, y: ey, z: ez, w: 31.6, d: 5.4, h: 1.8, rot: vrRot, color: '#f4eddc', reserve: false });
          // Recessed pediment tympanum & crisp raking stone cornice beams
          const pedApex = pt(0, 32.8, pZ + 0.9);
          const pedL = pt(-16.2, 26.9, pZ + 0.9);
          const pedR = pt(16.2, 26.9, pZ + 0.9);
          kit.beam({ from: pedL, to: pedApex, thick: 1.1, width: 1.6, color: '#f6f0e2' });
          kit.beam({ from: pedR, to: pedApex, thick: 1.1, width: 1.6, color: '#f6f0e2' });
          kit.beam({ from: pedL, to: pedR, thick: 0.95, width: 1.6, color: '#efe7d6' });
          // Imperial medallion crest at center of tympanum
          const [mx, my, mz] = pt(0, 29.0, pZ + 0.6);
          kit.cylinder({ x: mx, y: my, z: mz, r: 1.4, rTop: 1.4, h: 0.45, sides: 10, color: '#d8b468', reserve: false });

          // Rhythmic paired classical facade pilasters flanking the upper piano-nobile bays
          for (const lx of [-44, -36, -28, -20, 20, 28, 36, 44]) {
            for (const sz of [-1, 1]) {
              const [px, py, pz] = pt(lx, 7.6, sz * 11.25);
              kit.box({ x: px, y: py, z: pz, w: 1.1, d: 0.55, h: 18.2, rot: vrRot, color: '#f2ead7', reserve: false });
            }
          }

          // Continuous neoclassical rooftop balustrade along main palace + attic + BOTH courtyard wings!
          addBalustrade(vrX, mb.top + 0.55, vrZ, 92.6, 22.8, vrRot, '#f4eddc');
          for (const { sx, wx, wz, wb } of wingRefs) {
            kit.box({ x: wx, z: wz, y: wb.top - 0.35, w: 21.4, d: 29.4, h: 0.85, rot: vrRot, color: '#efe7d5', reserve: false });
            addBalustrade(wx, wb.top + 0.45, wz, 20.6, 28.6, vrRot, '#f2ead9');
            // Inner courtyard ground-floor arched loggia arcade along each wing's inward face
            const { pt: wpt } = localFrame(wx, y0 + 2.2, wz, vrRot);
            const inX = -sx * 10.6;
            const nWA = hi ? 5 : 3;
            const wSpan = 24 / nWA;
            for (let i = 0; i < nWA; i++) {
              const lz = ((i + 0.5) / nWA - 0.5) * 24;
              const [ax, ay, az] = wpt(inX, 4.4, lz);
              kit.arch({ x: ax, z: az, y: ay, span: wSpan * 0.84, rise: 1.9, thick: 0.62, depth: 1.3, rot: vrRot + Math.PI * 0.5, color: '#e8dfc9', segs: 7 });
            }
          }

          // Formal royal cypress avenues flanking the forecourt
          kit.treeLine({ from: [vrX - 54 * cs, vrZ + 54 * sn], to: [vrX + 54 * cs, vrZ - 54 * sn], spacing: 18, kind: 'conifer', scale: 0.95 });
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3. MONZA DUOMO CAMPANILE (~94m) & STRIPED LOMBARDY MARBLE BASILICA
    //    Hero target of Close-Up panel! Real brick/marble shaft, buttress pilasters,
    //    4-sided open arched belfry with visible hanging bronze bell, corbeled cornice
    //    & balustrade gallery with corner pinnacles, octagonal lantern & ribbed spire!
    // -------------------------------------------------------------------------
    {
      const cpX = -462, cpZ = 468;
      if (clearOfTrack(cpX, cpZ, 22, 12)) {
        const y0 = groundRange(cpX, cpZ, 18, 18, 0).lo;
        kit.reserve({ x: cpX, z: cpZ, r: 36 });

        if (low) {
          kit.box({ x: cpX, z: cpZ, y: y0 - 2.0, w: 15.2, d: 15.2, h: 64, color: '#d8b086', topColor: '#c8a076', reserve: true });
          for (const bandY of [18, 32, 46, 59]) {
            kit.box({ x: cpX, z: cpZ, y: y0 + bandY, w: 16.4, d: 16.4, h: 1.4, color: '#f0e8d6', reserve: false });
          }
          kit.box({ x: cpX, z: cpZ, y: y0 + 62, w: 14.0, d: 14.0, h: 12.5, color: '#efe6d4', reserve: false });
          kit.box({ x: cpX, z: cpZ, y: y0 + 74.5, w: 16.6, d: 16.6, h: 1.7, color: '#dfd6c2', reserve: false });
          kit.cylinder({ x: cpX, z: cpZ, y: y0 + 76.2, r: 7.4, rTop: 0.45, h: 18, sides: 4, color: '#b85a36', reserve: false });
          if (clearOfTrack(cpX + 36, cpZ - 14, 22, 10)) {
            kit.building({ x: cpX + 36, z: cpZ - 14, y: y0, w: 44, d: 26, h: 28, rot: 0.42, style: 'stone', color: '#eae2cf', roof: 'gable', roofColor: '#b45e3a', reserve: true });
          }
        } else {
          // A. Stepped Lombardy Carrara stone & warm terracotta base plinth with recessed arched portal
          kit.box({ x: cpX, z: cpZ, y: y0 - 2.2, w: 18.6, d: 18.6, h: 5.2, color: '#d8cfbc', reserve: true });
          kit.box({ x: cpX, z: cpZ, y: y0 + 3.0, w: 16.8, d: 16.8, h: 6.0, color: '#e6decb', reserve: false });
          // Recessed arched entrance portal on north face (facing Ascari/track)
          kit.box({ x: cpX, z: cpZ - 8.5, y: y0 + 3.0, w: 4.8, d: 1.2, h: 6.2, color: '#222026', reserve: false });
          kit.arch({ x: cpX, z: cpZ - 8.6, y: y0 + 6.4, span: 5.2, rise: 2.6, thick: 0.9, depth: 1.6, rot: 0, color: '#f0e8d6', segs: 10 });

          // B. Monumental Lombardy terracotta-brick campanile shaft (y = 9..61m)
          kit.box({ x: cpX, z: cpZ, y: y0 + 9.0, w: 14.8, d: 14.8, h: 52.0, color: '#c9885e', topColor: '#b87a52', reserve: false });
          // 8 paired corner & intermediate vertical stone-edged brick buttress pilasters framing shadowed recessed panels
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              kit.box({ x: cpX + sx * 7.2, z: cpZ + sz * 7.2, y: y0 + 9.0, w: 2.1, d: 2.1, h: 52.5, color: '#dfd5c0', reserve: false });
              if (hi) {
                // Secondary recessed brick pilaster strips framing center lancet bay on each face
                kit.box({ x: cpX + sx * 3.1, z: cpZ + sz * 7.55, y: y0 + 9.0, w: 0.95, d: 0.65, h: 51.0, color: '#ba7a52', reserve: false });
                kit.box({ x: cpX + sx * 7.55, z: cpZ + sz * 3.1, y: y0 + 9.0, w: 0.65, d: 0.95, h: 51.0, color: '#ba7a52', reserve: false });
              }
            }
          }
          // 4 horizontal Carrara marble stringcourse belts with corbeled Lombard dentil brackets
          for (const bandY of [18, 32, 46, 59.5]) {
            kit.box({ x: cpX, z: cpZ, y: y0 + bandY, w: 16.8, d: 16.8, h: 1.25, color: '#f0e8d6', reserve: false });
            kit.box({ x: cpX, z: cpZ, y: y0 + bandY - 0.65, w: 16.0, d: 16.0, h: 0.65, color: '#d8ceb9', reserve: false });
          }
          // Recessed dark arched lancet & bifore mullioned shaft windows on all 4 faces
          for (const wy of [22, 36, 49.5]) {
            for (let side = 0; side < 4; side++) {
              const r = side * Math.PI * 0.5;
              const sn = Math.sin(r), cs = Math.cos(r);
              const fx = cpX + sn * 7.45, fz = cpZ + cs * 7.45;
              kit.box({ x: fx, z: fz, y: y0 + wy, w: Math.abs(cs) > 0.5 ? 3.2 : 0.45, d: Math.abs(cs) > 0.5 ? 0.45 : 3.2, h: 6.4, color: '#20222a', reserve: false });
              kit.cylinder({ x: fx + sn * 0.12, y: y0 + wy, z: fz + cs * 0.12, r: 0.24, rTop: 0.20, h: 5.6, sides: 6, color: '#f2ead9', reserve: false });
              kit.arch({ x: fx + sn * 0.15, z: fz + cs * 0.15, y: y0 + wy + 5.6, span: 3.5, rise: 1.6, thick: 0.55, depth: 0.6, rot: r, color: '#efe7d6', segs: 8 });
            }
          }

          // C. Open 4-Sided Grand Arched Belfry Chamber (y = 61..74.5m) with VISIBLE HANGING BRONZE GREAT BELL!
          const bfY = y0 + 61.0;
          // Recessed shadowed interior core & floor deck
          kit.box({ x: cpX, z: cpZ, y: bfY, w: 14.8, d: 14.8, h: 1.2, color: '#e6ddc9', reserve: false });
          kit.box({ x: cpX, z: cpZ, y: bfY + 1.2, w: 9.2, d: 9.2, h: 11.4, color: '#1b1d24', reserve: false });
          // Heavy sculpted limestone corner belfry piers
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              kit.box({ x: cpX + sx * 6.3, z: cpZ + sz * 6.3, y: bfY + 1.0, w: 2.6, d: 2.6, h: 12.6, color: '#efe7d6', reserve: false });
            }
          }
          // Paired marble-column twin belfry arches (bifore) on ALL 4 faces + carved stone balustrades at sill!
          for (let side = 0; side < 4; side++) {
            const r = side * Math.PI * 0.5;
            const sn = Math.sin(r), cs = Math.cos(r);
            const fx = cpX + sn * 6.8, fz = cpZ + cs * 6.8;
            // Lower stone belfry sill balustrade
            kit.box({ x: fx, z: fz, y: bfY + 1.1, w: Math.abs(cs) > 0.5 ? 10.6 : 0.9, d: Math.abs(cs) > 0.5 ? 0.9 : 10.6, h: 1.8, color: '#dfd6c2', reserve: false });
            // Central twin-clustered marble belfry colonnette
            kit.cylinder({ x: fx, y: bfY + 2.8, z: fz, r: 0.48, rTop: 0.42, h: 7.2, sides: hi ? 10 : 7, color: '#f5efe0', reserve: false });
            kit.box({ x: fx, y: bfY + 9.8, z: fz, w: 1.35, d: 1.35, h: 0.55, color: '#ebe2cf', reserve: false });
            // Twin semicircular stone belfry arches
            for (const s of [-1, 1]) {
              const ax = fx + cs * (s * 2.55), az = fz - sn * (s * 2.55);
              kit.arch({ x: ax, z: az, y: bfY + 9.8, span: 4.5, rise: 2.35, thick: 0.78, depth: 1.5, rot: r, color: '#f2ead9', segs: hi ? 10 : 7 });
            }
          }
          // Hanging patinated bronze Monza Great Bell visible right inside the belfry arches!
          kit.beam({ from: [cpX - 4.8, bfY + 9.8, cpZ], to: [cpX + 4.8, bfY + 9.8, cpZ], thick: 0.65, color: '#4a3626' });
          kit.cylinder({ x: cpX, y: bfY + 5.2, z: cpZ, r: 2.35, rTop: 1.25, h: 3.4, sides: hi ? 14 : 10, color: '#786c48', mat: mMetal, reserve: false });
          kit.cylinder({ x: cpX, y: bfY + 4.8, z: cpZ, r: 2.65, rTop: 2.35, h: 0.55, sides: hi ? 14 : 10, color: '#64593c', mat: mMetal, reserve: false });
          kit.cylinder({ x: cpX, y: bfY + 4.1, z: cpZ, r: 0.34, rTop: 0.24, h: 1.2, sides: 6, color: '#423c2c', mat: mMetal, reserve: false });

          // D. Heavy Corbeled Lombardy Cornice + Perimeter Rooftop Balustrade Gallery + 4 Marble Corner Pinnacles
          const cornY = bfY + 13.6;
          kit.box({ x: cpX, z: cpZ, y: cornY, w: 16.6, d: 16.6, h: 1.1, color: '#dfd6c2', reserve: false });
          kit.box({ x: cpX, z: cpZ, y: cornY + 1.1, w: 17.8, d: 17.8, h: 1.2, color: '#f2ead9', reserve: false });
          addBalustrade(cpX, cornY + 2.3, cpZ, 16.8, 16.8, 0, '#f4eddc');
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const px = cpX + sx * 7.8, pz = cpZ + sz * 7.8;
              kit.box({ x: px, z: pz, y: cornY + 2.3, w: 1.65, d: 1.65, h: 3.4, color: '#efe7d6', reserve: false });
              kit.cylinder({ x: px, z: pz, y: cornY + 5.7, r: 0.88, rTop: 0.08, h: 4.2, sides: 4, color: '#f5efe0', reserve: false });
            }
          }

          // E. Octagonal Carrara Marble Lantern Drum + 8-Sided Ribbed Terracotta Spire + Gilded Bronze Orb & Cross!
          const lantY = cornY + 2.3;
          kit.cylinder({ x: cpX, z: cpZ, y: lantY, r: 6.2, rTop: 6.0, h: 7.4, sides: 8, color: '#efe7d5', reserve: false });
          kit.cylinder({ x: cpX, z: cpZ, y: lantY + 1.4, r: 6.12, rTop: 6.05, h: 4.2, sides: 8, color: '#262832', reserve: false });
          // 8 vertical marble ribs around the octagonal lantern
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
            kit.cylinder({ x: cpX + Math.cos(a) * 6.05, y: lantY, z: cpZ + Math.sin(a) * 6.05, r: 0.45, rTop: 0.40, h: 7.5, sides: 6, color: '#f5efe0', reserve: false });
          }
          kit.cylinder({ x: cpX, z: cpZ, y: lantY + 7.4, r: 6.7, rTop: 6.5, h: 0.95, sides: 8, color: '#f2ead9', reserve: false });
          // Flared 8-sided terracotta ribbed spire with white marble arris ribs!
          const spireY = lantY + 8.35, spireH = 16.5;
          kit.cylinder({ x: cpX, z: cpZ, y: spireY, r: 6.0, rTop: 0.55, h: spireH, sides: 8, color: '#b85a36', reserve: false });
          if (hi) {
            for (let i = 0; i < 8; i++) {
              const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
              kit.beam({
                from: [cpX + Math.cos(a) * 6.05, spireY, cpZ + Math.sin(a) * 6.05],
                to: [cpX + Math.cos(a) * 0.55, spireY + spireH, cpZ + Math.sin(a) * 0.55],
                thick: 0.34, color: '#f2ead9',
              });
            }
          }
          // Gilded bronze crowning orb & cross finial
          const finY = spireY + spireH;
          kit.dome({ x: cpX, y: finY - 0.1, z: cpZ, r: 0.95, h: 1.5, sides: 10, rings: 5, color: '#d8b054', mat: mMetal });
          kit.beam({ from: [cpX, finY + 1.2, cpZ], to: [cpX, finY + 5.6, cpZ], thick: 0.24, color: '#e0bc64', mat: mMetal });
          kit.beam({ from: [cpX - 1.5, finY + 4.1, cpZ], to: [cpX + 1.5, finY + 4.1, cpZ], thick: 0.22, color: '#e0bc64', mat: mMetal });

          // F. Adjacent Duomo di Monza Basilica — iconic green-and-white horizontal-striped Carrara marble facade + Rose Window!
          const bx = cpX + 36, bz = cpZ - 14, brot = 0.42;
          if (clearOfTrack(bx, bz, 26, 10)) {
            const { pt: bpt } = localFrame(bx, y0, bz, brot);
            // Explicit corner-tight reservation for Basilica nave + side aisles (50m wide) + protiro porch (y0 skips auto-reserve!)
            reserveRect(kit, bx, bz, 51, 52, brot, 9.0);
            // Main vaulted stone nave + lower side aisles + terracotta pitched roofs
            kit.building({ x: bx, z: bz, y: y0, w: 30, d: 44, h: 25, rot: brot, style: 'stone', color: '#ede5d2', roof: 'gable', roofColor: '#b45e3a', reserve: true });
            for (const sx of [-1, 1]) {
              const [ax, ay, az] = bpt(sx * 19.5, 0, -2);
              kit.building({ x: ax, z: az, y: ay, w: 10.5, d: 38, h: 15.5, rot: brot, style: 'stone', color: '#e6dec9', roof: 'hip', roofColor: '#aa5636', reserve: false });
            }
            // Iconic Duomo di Monza Tripartite Green-and-White Horizontal Striped Marble Front Screen Facade!
            const fz = -22.4;
            const [fx, fy, fzW] = bpt(0, 0, fz);
            kit.box({ x: fx, y: fy, z: fzW, w: 46, d: 2.2, h: 26, rot: brot, color: '#f2ebdc', reserve: false });
            kit.roof({ x: fx, y: fy + 26, z: fzW, w: 46, d: 2.6, rot: brot, kind: 'gable', rise: 8.5, color: '#f2ebdc', over: 0.2 });
            // Signature alternating dark Prato serpentinite-green marble stripes across facade
            for (let sy = 2.6; sy < 25.5; sy += 3.0) {
              kit.box({ x: fx, y: fy + sy, z: fzW, w: 46.2, d: 2.45, h: 1.05, rot: brot, color: '#455447', reserve: false });
            }
            // 6 vertical Gothic buttress pilasters dividing the facade into 5 bays + crowning stone tabernacle pinnacles!
            for (const lx of [-22.5, -13.5, -5.8, 5.8, 13.5, 22.5]) {
              const ph = Math.abs(lx) < 7 ? 32.5 : Math.abs(lx) < 15 ? 29.0 : 26.2;
              const [px, py, pz] = bpt(lx, 0, fz - 0.7);
              kit.box({ x: px, y: py, z: pz, w: 1.5, d: 1.6, h: ph, rot: brot, color: '#f4eddc', reserve: false });
              kit.cylinder({ x: px, y: py + ph, z: pz, r: 0.85, rTop: 0.08, h: 4.8, sides: 4, color: '#f7f1e3', reserve: false });
            }
            // Sculpted Gothic Circular Rose Window (dark recessed stained glass + stone ring + radial colonnettes!)
            const [rx, ry, rz] = bpt(0, 19.5, fz - 1.25);
            const rSegs = hi ? 16 : 10;
            // Dark recessed oculus plate
            kit.box({ x: rx, y: ry - 3.6, z: rz, w: 7.4, d: 0.6, h: 7.4, rot: brot, color: '#222b38', mat: mGlass, reserve: false });
            for (let i = 0; i < rSegs; i++) {
              const a0 = (i / rSegs) * Math.PI * 2, a1 = ((i + 1) / rSegs) * Math.PI * 2;
              const p0 = bpt(Math.cos(a0) * 4.2, 19.5 + Math.sin(a0) * 4.2, fz - 1.55);
              const p1 = bpt(Math.cos(a1) * 4.2, 19.5 + Math.sin(a1) * 4.2, fz - 1.55);
              kit.beam({ from: p0, to: p1, thick: 0.52, color: '#f4eddc' });
              if (i % 2 === 0) {
                kit.beam({ from: bpt(0, 19.5, fz - 1.55), to: p0, thick: 0.24, color: '#efe7d6' });
              }
            }
            // Projecting arched marble entrance porch canopy (Protiro)
            const [px2, py2, pz2] = bpt(0, 0, fz - 3.2);
            kit.arch({ x: px2, z: pz2, y: py2 + 5.8, span: 7.2, rise: 3.4, thick: 0.9, depth: 3.4, rot: brot, color: '#f2ead9', segs: 10 });
            for (const sx of [-1, 1]) {
              const [cx, cy, cz] = bpt(sx * 3.8, 0, fz - 4.4);
              kit.cylinder({ x: cx, y: cy, z: cz, r: 0.48, rTop: 0.42, h: 6.0, sides: 8, color: '#f5efe0', reserve: false });
            }
            kit.roof({ x: px2, y: py2 + 9.2, z: pz2, w: 9.2, d: 4.8, rot: brot, kind: 'gable', rise: 2.8, color: '#b45e3a', over: 0.3 });
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. HISTORIC BANKED OVAL — LA SOPRAELEVATA (Curva Nord & Curva Sud!)
    //    30° parabolic weathered concrete slab on radial reinforced-concrete
    //    viaduct trestle portal bents, upper crimson/white curb & double steel rails!
    //    Strictly med/high so low tier stays <= 3c / 788t; every vertex checked!
    // -------------------------------------------------------------------------
    function addHistoricBanking({ cx, cz, r, aStartDeg, aEndDeg, segs, bankW = 20, maxH = 11.4, clearPad = 14 }) {
      if (low) return;
      const a0 = (aStartDeg * Math.PI) / 180;
      const a1 = (aEndDeg * Math.PI) / 180;
      // 5 radial profile fractions across the parabolic concrete banking (0 = low inner apron, 1 = steep 30° outer rim!)
      const prof = [
        { fr: -0.44, fh: 0.03 }, // inner flat concrete apron
        { fr: -0.18, fh: 0.14 }, // lower lane transition
        { fr:  0.10, fh: 0.36 }, // mid tire-scrubbed racing groove
        { fr:  0.38, fh: 0.68 }, // steep upper banking
        { fr:  0.56, fh: 1.00 }, // dizzying high outer concrete crest
      ];
      const rings = prof.map(() => []);
      const rimIn = [], rimOut = [], railLo = [], railHi = [];
      const bents = [];

      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const a = a0 + (a1 - a0) * u;
        const ca = Math.cos(a), sa = Math.sin(a);
        const mx = cx + ca * r, mz = cz + sa * r;
        const ox = cx + ca * (r + bankW * 0.58), oz = cz + sa * (r + bankW * 0.58);
        // Guarantee ZERO track/pit/barrier intersections on every segment
        if (!clearOfTrack(mx, mz, bankW * 0.58, clearPad) || !clearOfTrack(ox, oz, 6, clearPad)) {
          return;
        }
        const gY = kit.groundY(mx, mz);
        const baseY = gY + 0.35;
        for (let p = 0; p < prof.length; p++) {
          const rp = r + prof[p].fr * bankW;
          const yp = baseY + prof[p].fh * maxH;
          rings[p].push([cx + ca * rp, yp, cz + sa * rp]);
        }
        // Upper faded red/white Monza rim curb & double-rail outer safety barrier
        const rCrest = r + 0.56 * bankW;
        const rLip = r + 0.62 * bankW;
        const yTop = baseY + maxH;
        rimIn.push([cx + ca * (rCrest - 0.8), yTop - 0.12, cz + sa * (rCrest - 0.8)]);
        rimOut.push([cx + ca * rLip, yTop + 0.14, cz + sa * rLip]);
        railLo.push([cx + ca * (rLip + 0.15), yTop + 0.68, cz + sa * (rLip + 0.15)]);
        railHi.push([cx + ca * (rLip + 0.15), yTop + 1.25, cz + sa * (rLip + 0.15)]);
        bents.push({ ca, sa, baseY, gY });
      }

      // Reserve parkland continuously along every banked oval segment so no trunk or crown pokes through the slab!
      for (let i = 0; i <= segs; i++) {
        const pMid = rings[2][i];
        kit.reserve({ x: pMid[0], z: pMid[2], r: bankW * 0.65 + 9.0 });
      }

      // 4 contiguous smooth weathered concrete banking strips (authentic historic Monza concrete tone & tire groove!)
      const stripCols = [
        ['#aca9a0', '#6d6b65'], // inner apron concrete
        ['#9c9a92', '#65645e'], // lower banking slab
        ['#82817c', '#585753'], // darker rubber-scrubbed historic racing groove
        ['#999790', '#62615c'], // steep upper concrete wall
      ];
      for (let p = 0; p < 4; p++) {
        kit.ribbon({ a: rings[p], b: rings[p + 1], color: stripCols[p][0], under: stripCols[p][1] });
      }
      // Subtle weathered outer concrete fascia drop-edge & historic faded crimson rim strip
      const outerDrop = rings[4].map(p => [p[0], p[1] - 1.35, p[2]]);
      kit.ribbon({ a: rings[4], b: outerDrop, color: '#8f8d86', under: '#64625c' });
      kit.ribbon({ a: rimIn, b: rimOut, color: '#b4483a', under: '#6e2e26' });

      // Double-rail galvanized steel tubular guardrail + stanchion posts curving along the top crest
      for (let i = 0; i < segs; i++) {
        kit.beam({ from: railLo[i], to: railLo[i + 1], thick: 0.20, color: '#b8bec6', mat: mMetal });
        kit.beam({ from: railHi[i], to: railHi[i + 1], thick: 0.22, color: '#c4cad2', mat: mMetal });
      }
      const postStep = hi ? 1 : 2;
      for (let i = 0; i <= segs; i += postStep) {
        const base = rimOut[i];
        kit.beam({ from: [base[0], base[1] - 0.1, base[2]], to: [railHi[i][0], railHi[i][1] + 0.12, railHi[i][2]], thick: 0.18, color: '#888e96', mat: mMetal });
      }

      // Iconic Reinforced-Concrete Viaduct Trestle Portal Bents underneath the banked concrete slab!
      const bentStep = hi ? 2 : 3;
      for (let i = 0; i <= segs; i += bentStep) {
        const { ca, sa, baseY, gY } = bents[i];
        // 3 radial stepped piers under the mid & high banked concrete soffit
        const pFracs = [
          { fr: 0.08, fh: 0.34, th: 0.85 },
          { fr: 0.32, fh: 0.62, th: 1.05 },
          { fr: 0.54, fh: 0.96, th: 1.25 },
        ];
        const tops = [];
        for (const pf of pFracs) {
          const rp = r + pf.fr * bankW;
          const px = cx + ca * rp, pz = cz + sa * rp;
          const topY = baseY + pf.fh * maxH - 0.45;
          const hCol = topY - (gY - 1.5);
          if (hCol > 1.2) {
            kit.box({ x: px, y: gY - 1.5, z: pz, w: pf.th, d: pf.th * 1.15, h: hCol, rot: Math.atan2(ca, sa), color: '#9a978e', reserve: false });
          }
          tops.push([px, topY, pz]);
        }
        // Sloped concrete cross-head beam tying the 3 radial viaduct piers beneath the banking slab
        kit.beam({ from: tops[0], to: tops[2], thick: 0.92, width: 1.15, color: '#949188' });
        // Mid-height horizontal concrete strut & diagonal brace on tall outer viaduct bay
        const midY = gY + maxH * 0.42;
        const pMid1 = [tops[1][0], midY, tops[1][2]];
        const pMid2 = [tops[2][0], midY, tops[2][2]];
        kit.beam({ from: pMid1, to: pMid2, thick: 0.62, color: '#8d8a82' });
        if (hi) {
          kit.beam({ from: [tops[1][0], gY + 1.0, tops[1][2]], to: pMid2, thick: 0.45, color: '#86837b' });
        }
      }
      // Longitudinal concrete viaduct spandrel beam linking outer trestle columns
      for (let i = 0; i < segs; i++) {
        const pA = rings[4][i], pB = rings[4][i + 1];
        kit.beam({ from: [pA[0], pA[1] - 1.1, pA[2]], to: [pB[0], pB[1] - 1.1, pB[2]], thick: 0.72, color: '#8d8a82' });
      }
    }

    // A. Curva Nord Sopraelevata (Grand Historic North Banking inside Curva Grande / Rettifilo / Serraglio bowl!)
    addHistoricBanking({ cx: -180, cz: -435, r: 145, aStartDeg: -162, aEndDeg: -10, segs: hi ? 26 : 16, bankW: 21, maxH: 11.6, clearPad: 18 });
    // B. Curva Sud Sopraelevata (Historic South Banking curving cleanly inside Parabolica bowl, visible from Pit Straight & Parabolica!)
    addHistoricBanking({ cx: -475, cz: 745, r: 70, aStartDeg: 68, aEndDeg: 168, segs: hi ? 16 : 10, bankW: 18, maxH: 10.6, clearPad: 16 });

    // -------------------------------------------------------------------------
    // 5. AUTODROMO NAZIONALE MONZA PADDOCK BUILDINGS & RACE CONTROL TOWER
    //    Behind the right-hand pit building along the Pit Straight (med/high only)
    // -------------------------------------------------------------------------
    if (med) {
      const pitSide = path.pit.sign > 0 ? 'L' : 'R';
      const p0 = ctx.behindWall(15, pitSide, 46);

      // Paddock asphalt courtyard apron behind the pit building
      if (clearOfTrack(p0.x, p0.z, 16, 12)) {
        kit.decal({ x: p0.x, z: p0.z, w: 46, d: 230, rot: p0.h, color: '#4d4e50' });
      }

      // Monza FIA Race Control & Press Tower at Pit Exit (visible from Pit Straight chase & Watch TV!)
      const ct = ctx.behindWall(140, pitSide, 34);
      if (clearOfTrack(ct.x, ct.z, 12, 10)) {
        reserveRect(kit, ct.x, ct.z, 17.0, 19.6, ct.h, 8.5);
        controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11.5, d: 14.0, h: 19.0,
          style: 'hotel',
          wallColor: '#eae3d5',
          glassColor: '#3f637e',
          roofColor: '#f3f2ee',
          accentColor: '#c82420',
          mastH: 11.5,
        });
      }

      // Autodromo Paddock Club & Italian Team Hospitality Pavilions (row 1 behind pit building)
      const padPavs = [
        { s: -74, off: 44, w: 15, d: 30, h: 14.2, style: 'hotel', col: '#ece4d6', canopy: true,  heli: false },
        { s: -24, off: 45, w: 16, d: 34, h: 16.0, style: 'glass', col: '#6e94b0', canopy: true,  heli: false },
        { s:  28, off: 45, w: 17, d: 36, h: 16.8, style: 'hotel', col: '#f0e9dc', canopy: true,  heli: false },
        { s:  80, off: 44, w: 15, d: 32, h: 15.0, style: 'glass', col: '#698fa8', canopy: true,  heli: false },
      ];
      for (const pv of padPavs) {
        const p = ctx.behindWall(pv.s, pitSide, pv.off);
        if (!clearOfTrack(p.x, p.z, Math.max(pv.w, pv.d) * 0.52, 10)) continue;
        reserveRect(kit, p.x, p.z, pv.w + (pv.canopy ? 7.4 : 2.0), pv.d + (pv.canopy ? 5.8 : 2.0), p.h, 8.5);
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h,
          style: pv.style,
          color: pv.col,
          trimColor: '#d8d0c0',
          accentColor: '#c82420',
          roofColor: '#5c5e64',
          colonnade: true,
          pilasters: true,
          canopy: false,
          helipad: pv.heli,
        });
        if (pv.canopy) {
          canopyRoof(kit, {
            x: p.x, y: b.top + 0.45, z: p.z, w: pv.w * 0.86, d: pv.d * 0.88, rot: p.h,
            clearH: 3.3, overW: 3.6, overD: 2.8,
            roofColor: '#f4f3ef', soffitColor: '#3f434a', accentColor: '#c82420',
            colColor: '#363b42', railing: true, vColumns: true,
          });
        }
      }

      // Rear Autodromo Press Center & Hospitality Hall with Rooftop Helipad (row 2 behind paddock courtyard)
      const rear = ctx.behindWall(18, pitSide, 74);
      if (clearOfTrack(rear.x, rear.z, 22, 12)) {
        reserveRect(kit, rear.x, rear.z, 18.0, 54.0, rear.h, 8.5);
        const b = architecturalPodium(kit, {
          x: rear.x, z: rear.z, w: 16, d: 52, h: 15.5, rot: rear.h,
          style: 'hotel',
          color: '#e8e0d0',
          trimColor: '#d4cab6',
          accentColor: '#1f7a44',
          roofColor: '#5e6064',
          colonnade: true,
          pilasters: true,
          canopy: false,
          helipad: true,
        });
        // Subtle Italian tricolore accent frieze stripe (green/white/red) crowning Monza Press Hall
        kit.box({ x: rear.x, y: b.top + 0.78, z: rear.z, w: 17.0, d: 53.0, h: 0.28, rot: rear.h, color: '#f3f2ee', mat: mMetal, reserve: false });
        kit.box({ x: rear.x, y: b.top + 1.06, z: rear.z, w: 17.0, d: 53.0, h: 0.28, rot: rear.h, color: '#c82420', mat: mMetal, reserve: false });
      }

      // Historic Monza Autodromo Media Annex south-east of Pit Entry (with roof plant)
      const annex = ctx.behindWall(-118, pitSide, 48);
      if (clearOfTrack(annex.x, annex.z, 16, 12)) {
        reserveRect(kit, annex.x, annex.z, 16.5, 29.5, annex.h, 8.5);
        const b = kit.building({ x: annex.x, z: annex.z, w: 15, d: 28, h: 12.5, rot: annex.h, style: 'stucco', color: '#eadcc2', roof: 'flat', roofColor: '#666460' });
        roofPlant(kit, { x: annex.x, y: b.top, z: annex.z, w: 15, d: 28, rot: annex.h, parapet: true, parapetColor: '#dfd6c2', accentColor: '#c82420' });
      }
    }

    // -------------------------------------------------------------------------
    // 6. COHESIVE MONZA / VEDANO LOMBARDY TERRACOTTA TOWN SKYLINE
    // -------------------------------------------------------------------------
    const townBlocks = [
      [-370,  310, 30, 16, 19, 0.36, 'stucco', 0],
      [-492,  234, 30, 16, 20, 0.46, 'stone',  0],
      [-520,  295, 32, 16, 21, 0.44, 'stucco', 3],
      // Monza town rim behind Duomo & Villa Reale (avoid overlapping the Autodromo paddock x=-570..-505, z=415..680 on med/high)
      [-418,  488, 34, 18, 24, 0.36, 'stucco', 1],
      ...(med ? [[-716, 476, 32, 16, 23, 0.44, 'stucco', 2], [-724, 612, 36, 18, 27, 0.40, 'stucco', 5]] : [[-538, 438, 32, 16, 23, 0.44, 'stucco', 2], [-544, 606, 36, 18, 27, 0.40, 'stucco', 5]]),
      [-474,  634, 34, 18, 26, 0.34, 'stone',  2],
      [-620,  560, 34, 18, 24, 0.46, 'stucco', 0],
      [-550,  828, 38, 18, 28, 0.38, 'stucco', 3],
      [-790,  716, 40, 18, 27, 0.44, 'stone',  1],
      [-724,  354, 32, 16, 20, 0.48, 'stucco', 4],
      [-395,  845, 30, 16, 22, 0.30, 'stucco', 2],
      [ 360, -820, 28, 16, 15, -0.18, 'stucco', 0],
      [ 495, -760, 26, 16, 14, -0.12, 'stone',  0],
    ];
    for (let i = 0; i < townBlocks.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const [x, z, w, d, h, rot, st, ci] = townBlocks[i];
      if (!clearOfTrack(x, z, 20, 12)) continue;
      const col = st === 'stone' ? STONE[ci % STONE.length] : OCHRE[ci % OCHRE.length];
      reserveRect(kit, x, z, w + 1.4, d + 1.4, rot, low ? 3.5 : 8.5);
      kit.building({ x, z, w, d, h, rot, style: st, color: col, roof: 'hip', roofColor: TILE[i % TILE.length] });
    }
  },
};
