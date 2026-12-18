// Local +Z is into the building. Folded sections have no buried back plates:
// both the baked and procedural shells close their backs at different depths.
import { FAM } from './ids.js';
import { PAL } from './propkit.js';

function tally(k, start, counts) {
  const triangles = (k.b.idxLen[FAM.SOLID] - start) / 3;
  return Object.freeze({ frames: 0, fins: 0, soffits: 0, braces: 0, vents: 0, ...counts, triangles });
}

// Pair with the skin rather than the garage shell, which can be replaced by a
// loaded model. Same profile at every distance, using the existing solid batch.
export function pitFrontage(k, skin, isEnd) {
  const start = k.b.idxLen[FAM.SOLID];
  const end = isEnd ? 4.50 : 8.04;
  const stations = isEnd ? [-end, -2.25, 0, 2.25, end] : [-end, -6.13, -4.22, -2.11, 0, 2.11, 4.22, 6.13, end];
  const reach = { tensile: 1.10, wave: 0.94, mansard: 0.71, wing: 0.84 }[skin.roofStyle] || 0.84;
  const trim = () => k.bare(skin.trimBareKind, 0.34, skin.trim).occ(0.91);
  let frames = 0, braces = 0, soffits = 0;

  // Deep splayed returns framing the lounge glass. Feet are narrow enough
  // to clear the seat plinths; the heads pick up the projecting sun shelves.
  for (const x of stations) {
    k.steel(skin.strut, 0.4, 0.08).occ(0.76);
    for (const s of [-1, 1]) {
      // A 1:10 splay at both ends keeps the folded side exactly planar.
      const back = x + s * 0.12;
      k.quadFacing([back, 5.90, 0.04], [x + s * 0.099, 5.90, -0.17],
        [x + s * 0.07, 9.60, -0.46], [back, 9.60, 0.04], [s, 0, 0]);
    }
    trim();
    k.quadFacing([x - 0.099, 5.90, -0.17], [x + 0.099, 5.90, -0.17],
      [x + 0.07, 9.60, -0.46], [x - 0.07, 9.60, -0.46], [0, 0, -1]);
    frames++;
  }

  // Two folded blades with exposed metal noses and a dark underside. The
  // lower drip edge leaves 2.3 m clear over the occupied terrace.
  for (const [y, z] of [[8.24, -reach], [8.85, -reach * 0.82]]) {
    const l = -end - 0.17, r = -l, root = -0.21;
    const section = x => [[x, y, z], [x, y + 0.079, z], [x, y + 0.22, root], [x, y + 0.09, root]];
    const a = section(l), b = section(r);
    trim();
    k.quadFacing(a[0], b[0], b[1], a[1], [0, 0, -1]);
    k.quadFacing(a[1], b[1], b[2], a[2], [0, 1, 0]);
    k.quadFacing(...a, [-1, 0, 0]);
    k.quadFacing(...b, [1, 0, 0]);
    k.steel(skin.canopySoffit, 0.46, 0.08).occ(0.63);
    k.quadFacing(a[3], b[3], b[0], a[0], [0, -1, 0]);
    k.quadFacing(a[2], b[2], b[3], a[3], [0, 0, 1]);
    soffits++;
  }

  // Tapered plate haunches carry the balcony back to the outer piers, well
  // outside the team signs and the central overhead servicing equipment.
  for (const x of [-end, end]) {
    const section = u => [[u, 4.78, -0.01], [u, 5.50, -2.02], [u, 5.68, -2.02], [u, 5.68, -0.01]];
    const a = section(x - 0.092), b = section(x + 0.092);
    k.steel(skin.strut, 0.42, 0.09).occ(0.79);
    k.quadFacing(...a, [-1, 0, 0]);
    k.quadFacing(...b, [1, 0, 0]);
    trim();
    k.quadFacing(a[0], b[0], b[1], a[1], [0, -1, 0]);
    k.quadFacing(a[1], b[1], b[2], a[2], [0, 0, -1]);
    braces++;
  }
  return tally(k, start, { frames, soffits, braces });
}

// The front face of the precast plinth. Cut the openings into the actual
// wall surface so even at the ends no geometry projects past the concrete.
export function standFrontage(k, hw, skirtDrop) {
  const start = k.b.idxLen[FAM.SOLID];
  const plane = (l, r, y, h, z) => k.quadFacing([l, y, z], [r, y, z], [r, h, z], [l, h, z], [0, 0, -1]);
  const face = 0.02, inset = 0.26, sill = 0.42, head = 1.22;
  const inner = 0.84, outer = hw - 0.86;
  let fins = 0, vents = 0;
  k.concrete(PAL.concrete, 25, 0.36).occ(0.95);
  plane(-hw, hw, -skirtDrop, sill, face);
  plane(-hw, hw, head, 2.42, face);
  plane(-inner, inner, sill, head, face);
  plane(-hw, -outer, sill, head, face);
  plane(outer, hw, sill, head, face);
  for (const [l, r] of [[-outer, -inner], [inner, outer]]) {
    const a = l + 0.10, b = r - 0.10, low = sill + 0.08, high = head - 0.08;
    k.concrete(PAL.concreteLight, 0, 0.2).occ(0.86);
    k.quadFacing([l, sill, face], [r, sill, face], [b, low, inset], [a, low, inset], [0, 1, 0]);
    k.occ(0.64);
    k.quadFacing([l, sill, face], [l, head, face], [a, high, inset], [a, low, inset], [1, 0, 0]);
    k.quadFacing([r, sill, face], [r, head, face], [b, high, inset], [b, low, inset], [-1, 0, 0]);
    k.occ(0.48);
    k.quadFacing([l, head, face], [r, head, face], [b, high, inset], [a, high, inset], [0, -1, 0]);
    k.steel(PAL.graphite, 0.57, 0.18).occ(0.42);
    plane(a, b, low, high, inset);
    vents++;
    // Tilted louvres with folded leading lips. Depth and spacing are fixed
    // across all three LODs so the vent never flashes back to a solid wall.
    for (const y of [0.55, 0.76, 0.97]) {
      k.steel(PAL.steelMid, 0.42, 0.12).occ(0.78);
      k.quadFacing([l + 0.02, y, 0.085], [r - 0.02, y, 0.085], [r - 0.08, y + 0.12, 0.23], [l + 0.08, y + 0.12, 0.23], [0, 1, 0]);
      k.bare(2, 0.42, PAL.galv).occ(0.84);
      plane(l + 0.02, r - 0.02, y - 0.035, y, 0.085);
      fins++;
    }
  }
  return tally(k, start, { fins, vents });
}
