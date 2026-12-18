// Procedural Pit Complex & Pit Lane Furniture:
//   - pit_garage_bay      (17 m modular dual-car F1 garage: epoxy floor, back/side modular panels,
//                          tool cabinets & rolling trolleys, tyre racks with compound-striped heated
//                          blankets, spare multi-element front wings on stands, dual-sided telemetry
//                          monitors, lit overhead work gantries, grounded concrete threshold & drain,
//                          parked front/rear quick-lift jacks, wheel-gun stands & airline reels,
//                          twin fire extinguishers, cooling carts, Paddock Club glazed hospitality
//                          balcony & rooftop viewing terrace)
//   - pit_end_bay         (architectural end wing module flanking first/last garages with matching
//                          balcony, glass balustrade, service bay shutter & roof terrace continuity)
//   - race_control_tower  (13.5 m x 14 m x 17.6 m Race Control & Timing Tower with panoramic deck,
//                          louvres, glowing digital timing ticker & rooftop comms mast)
//   - pit_wall_stand      (slim elevated team pit-wall timing command stand perched strictly within
//                          the concrete pit wall envelope |d| <= hw + 1.80 m at car height, carrying
//                          glowing timing monitors, team livery fascia & high cantilevered canopy)
//   - pit_stop_gantry     (wall-cantilevered overhead pit-stop gantry centered over each pit box for
//                          side=R circuits where +X = forward: twin boom, cross-wings with 4 wheel-gun
//                          hose reels & coiled air drops, downward work LEDs & hooded driver stop light)
//   - pit_stop_gantry_l   (mirror-handed variant for side=L circuits where -X = forward, same geometry
//                          with clean outward normals and forward-facing driver stop-light hood)
//   - pit_speed_board_80  (80 km/h pit-entry speed limit board on twin galvanized posts + night LED)
//   - pit_speed_board_60  (60 km/h pit-entry speed limit board for Monaco & Marina Bay + night LED)
//   - pit_speed_end_board (pit-exit speed-limit cancellation board with diagonal black bars)
//   - pit_exit_light      (cantilevered hooded pit-exit 3-aspect LED signal post strictly clear of lane)
//   - pit_marshal_light   (pit-wall mounted FIA-style hooded LED marshal flag panel)
//
// Local frame (matches structures.js trackFrame / frame with right-handed det = +1):
//   +X = along pit lane (-sg * T)
//   +Y = up (pit lane surface y = 0; foundation extends to y = -3.0 m)
//   +Z = outward into building depth (z = 0 is garage front wall; -Z projects toward pit lane!)
import { FACADE, CHANNEL, TINT_PRIMARY, TINT_SECONDARY, facadeStyle } from './ids.js';
import { PropKit, PAL, railingRun } from './propkit.js';
import { ArchKit, rectRuns } from './archkit.js';
import { pitFrontage } from './venue-frontage.js';

export const PIT_GEO = Object.freeze({
  bayW: 17.0,
  depth: 15.0,
  gf: 4.2,
  doorH: 3.9,
  garageDepth: 7.4,
  height: 9.6,
  overhang: 2.6,
  pierW: 0.44,
  reveal: 0.46,
  skirtDrop: 3.0,
});

// Helper: subtle dark contact shadow pad grounded tightly onto a horizontal surface so props never float
function contactPad(k, x0, x1, z0, z1, y) {
  k.rubber([0.04, 0.042, 0.048], 0.92, 0).occ(0.28);
  const py = y + 0.010; // >= 14 mm above floor/apron (clears depth test cleanly while staying visually grounded)
  k.quadFacing([x0, py, z0], [x1, py, z0], [x1, py, z1], [x0, py, z1], [0, 1, 0]);
}

// Helper: spare F1 multi-element swept front wing resting on a rolling tubular stand inside the garage
function addFrontWingStand(k, cx, cy, cz) {
  contactPad(k, cx - 0.88, cx + 0.88, cz - 0.34, cz + 0.34, cy + 0.004);
  // Tubular H-frame steel rolling trolley (side rails butt cleanly between front/rear crossbars)
  k.steel(PAL.graphite, 0.38, 0.10).occ(0.84);
  k.box(cx - 0.72, cy + 0.05, cz - 0.24, cx + 0.72, cy + 0.10, cz - 0.18, { r: 0 });
  k.box(cx - 0.72, cy + 0.05, cz + 0.18, cx + 0.72, cy + 0.10, cz + 0.24, { r: 0 });
  for (const sx of [-0.66, 0.66]) {
    k.box(cx + sx - 0.03, cy + 0.05, cz - 0.178, cx + sx + 0.03, cy + 0.10, cz + 0.178, { r: 0 });
    k.box(cx + sx - 0.025, cy + 0.102, cz - 0.03, cx + sx + 0.025, cy + 0.66, cz + 0.03, { r: 0, capA: false });
  }
  k.rubber(PAL.rubber, 0.78, 0).occ(0.75);
  for (const sx of [-0.66, 0.66]) {
    for (const sz of [-0.20, 0.20]) {
      k.box(cx + sx - 0.03, cy, cz + sz - 0.03, cx + sx + 0.03, cy + 0.05, cz + sz + 0.03, { r: 0, capA: false });
    }
  }
  // Swept matte-carbon front wing mainplane + central nose stub
  k.steel(PAL.graphite, 0.28, 0.06).occ(0.92);
  k.box(cx - 0.855, cy + 0.66, cz - 0.16, cx + 0.855, cy + 0.71, cz + 0.12, { r: 0 });
  k.box(cx - 0.11, cy + 0.712, cz - 0.26, cx + 0.11, cy + 0.84, cz + 0.24, { r: 0, capA: false });
  // Angled upper aero flap elements painted in team primary & secondary (15 mm real aero slot gap!)
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(0.98);
  k.box(cx - 0.85, cy + 0.725, cz + 0.02, cx - 0.12, cy + 0.81, cz + 0.18, { r: 0 });
  k.box(cx + 0.12, cy + 0.725, cz + 0.02, cx + 0.85, cy + 0.81, cz + 0.18, { r: 0 });
  k.paint(TINT_SECONDARY, 0.28, 0.06).occ(1.0);
  k.box(cx - 0.84, cy + 0.825, cz + 0.09, cx - 0.14, cy + 0.88, cz + 0.21, { r: 0 });
  k.box(cx + 0.14, cy + 0.825, cz + 0.09, cx + 0.84, cy + 0.88, cz + 0.21, { r: 0 });
  // Sculpted vertical wing endplates
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(0.98);
  for (const sx of [-0.88, 0.88]) {
    k.box(cx + sx - 0.025, cy + 0.64, cz - 0.18, cx + sx + 0.025, cy + 0.94, cz + 0.22, { r: 0 });
  }
}

// Helper: rolling multi-drawer mechanic tool trolley parked inside garage
function addToolTrolley(k, cx, cy, cz) {
  contactPad(k, cx - 0.44, cx + 0.44, cz - 0.28, cz + 0.28, cy + 0.004);
  // Casters
  k.rubber(PAL.rubber, 0.78, 0).occ(0.75);
  for (const sx of [-0.32, 0.32]) for (const sz of [-0.18, 0.18]) {
    k.box(cx + sx - 0.04, cy, cz + sz - 0.04, cx + sx + 0.04, cy + 0.09, cz + sz + 0.04, { r: 0, capA: false });
  }
  // Team-painted chest body + dark top worktray
  k.paint(TINT_PRIMARY, 0.32, 0.10).occ(0.94);
  k.box(cx - 0.40, cy + 0.09, cz - 0.24, cx + 0.40, cy + 0.88, cz + 0.24, { r: 0 });
  k.steel(PAL.graphite, 0.38, 0.10).occ(0.95);
  k.box(cx - 0.42, cy + 0.882, cz - 0.26, cx + 0.42, cy + 0.95, cz + 0.26, { r: 0, capA: false });
  // Brushed aluminium drawer pulls & side push handle (16 mm proud of drawer front)
  k.bare(4, 0.28, PAL.alu).occ(0.96);
  for (const dy of [0.24, 0.42, 0.58, 0.74]) {
    k.quadFacing([cx - 0.34, cy + dy, cz - 0.256], [cx + 0.34, cy + dy, cz - 0.256], [cx + 0.34, cy + dy + 0.026, cz - 0.256], [cx - 0.34, cy + dy + 0.026, cz - 0.256], [0, 0, -1]);
  }
  k.box(cx + 0.402, cy + 0.84, cz - 0.20, cx + 0.50, cy + 0.88, cz + 0.20, { r: 0 });
}

// Helper: tubular steel tyre rack with stacked F1 slicks wrapped in compound-striped heated blankets
function addTyreRack(k, tx, cy, z0, count, facingSign) {
  const step = 0.78;
  const z1 = z0 + (count - 1) * step;
  contactPad(k, tx - 0.38, tx + 0.38, z0 - 0.40, z1 + 0.40, cy + 0.004);
  // Tubular steel rack frame + lower deck rails + overhead heater manifold bar (uprights stop cleanly under top bar)
  k.steel(PAL.graphite, 0.38, 0.10).occ(0.84);
  k.box(tx - 0.34, cy + 0.04, z0 - 0.36, tx + 0.34, cy + 0.13, z1 + 0.36, { r: 0, capA: false });
  for (const rz of [z0 - 0.34, z1 + 0.34]) {
    k.box(tx - 0.32, cy + 0.132, rz - 0.03, tx - 0.26, cy + 1.618, rz + 0.03, { r: 0, capA: false, capB: false });
    k.box(tx + 0.26, cy + 0.132, rz - 0.03, tx + 0.32, cy + 1.618, rz + 0.03, { r: 0, capA: false, capB: false });
  }
  k.box(tx - 0.32, cy + 1.62, z0 - 0.36, tx + 0.32, cy + 1.68, z1 + 0.36, { r: 0 });
  // Compound stripe palette (soft red, medium yellow, hard white — brand-free F1 tyre blankets)
  const compounds = [PAL.redAccent, PAL.yellowSafety, PAL.white, PAL.redAccent];
  for (let i = 0; i < count; i++) {
    const tz = z0 + i * step;
    const comp = compounds[i % compounds.length];
    // Matte-black quilted heated tyre blanket stack (r = 0.312 vs r = 0.332 bands -> 18 mm facet clearance on 7-gon!)
    k.rubber(PAL.rubber, 0.76, 0).occ(0.88);
    k.cyl([tx, cy + 0.132, tz], [tx, cy + 1.46, tz], 0.312, 0.312, 7, { capB: true });
    // Two crisp compound-colour bands + team stripe around blankets
    k.paint(comp, 0.36, 0.08).occ(0.98);
    k.cyl([tx, cy + 0.32, tz], [tx, cy + 0.41, tz], 0.332, 0.332, 7);
    k.cyl([tx, cy + 1.18, tz], [tx, cy + 1.27, tz], 0.332, 0.332, 7);
    k.paint(TINT_PRIMARY, 0.38, 0.10).occ(0.96);
    k.cyl([tx, cy + 0.74, tz], [tx, cy + 0.84, tz], 0.332, 0.332, 7);
    // Tiny green digital blanket-heater temperature indicator LED on rack header (16 mm proud of ±0.32)
    k.emissive([0.16, 0.94, 0.34], 2.8, CHANNEL.ALWAYS).occ(1.0);
    const ix = tx + facingSign * 0.336;
    k.quadFacing([ix, cy + 1.63, tz - 0.05], [ix, cy + 1.63, tz + 0.05], [ix, cy + 1.67, tz + 0.05], [ix, cy + 1.67, tz - 0.05], [facingSign, 0, 0]);
  }
}

// Helper: parked front/rear F1 quick-lift pit jack resting cleanly on the concrete threshold apron
function addQuickLiftJack(k, cx, cy, cz, isFront) {
  contactPad(k, cx - 0.55, cx + 0.55, cz - 0.22, cz + 0.22, cy + 0.004);
  // Low-profile carbon scoop / cradle head + twin alloy roller wheels
  k.steel(PAL.graphite, 0.30, 0.08).occ(0.88);
  k.box(cx - 0.24, cy + 0.02, cz - 0.15, cx + 0.24, cy + 0.075, cz + 0.15, { r: 0, capA: false });
  k.bare(4, 0.26, PAL.alu).occ(0.95);
  k.cyl([cx - 0.16, cy + 0.07, cz - 0.18], [cx - 0.16, cy + 0.07, cz + 0.18], 0.068, 0.068, 6, { capA: true, capB: true });
  // Swivel lift fork painted in team primary + secondary stripe
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
  k.box(cx - 0.12, cy + 0.077, cz - 0.12, cx + 0.18, cy + 0.22, cz + 0.12, { r: 0, capA: false });
  // Long angled ergonomic tubular carbon lift handle resting neatly toward garage pier
  const dir = isFront ? -1 : 1;
  k.steel(PAL.graphite, 0.32, 0.08).occ(0.92);
  k.bar([cx, cy + 0.18, cz], [cx + dir * 0.88, cy + 0.94, cz + 0.14], 0.042, 0.042, { r: 0 });
  // Cross T-grip handlebar in team secondary
  k.paint(TINT_SECONDARY, 0.32, 0.08).occ(0.98);
  k.bar([cx + dir * 0.88, cy + 0.94, cz - 0.08], [cx + dir * 0.88, cy + 0.94, cz + 0.36], 0.036, 0.036, { r: 0 });
}

// Helper: wheel-gun stand, pressurized nitrogen bottle & coiled pneumatic airline reel caddy
function addWheelGunStand(k, cx, cy, cz) {
  contactPad(k, cx - 0.38, cx + 0.38, cz - 0.26, cz + 0.26, cy + 0.004);
  // Weighted carbon base plate & twin uprights
  k.steel(PAL.graphite, 0.38, 0.10).occ(0.88);
  k.box(cx - 0.32, cy, cz - 0.20, cx + 0.32, cy + 0.06, cz + 0.20, { r: 0, capA: false });
  k.box(cx - 0.26, cy + 0.062, cz - 0.04, cx - 0.18, cy + 0.96, cz + 0.06, { r: 0, capA: false });
  // Pressurized nitrogen bottle (matte dark bottle + brushed brass/aluminium regulator crown)
  k.steel(PAL.steelMid, 0.34, 0.10).occ(0.92);
  k.cyl([cx + 0.14, cy + 0.062, cz], [cx + 0.14, cy + 0.96, cz], 0.105, 0.105, 6, { capB: true });
  k.bare(4, 0.26, PAL.alu).occ(0.96);
  k.cyl([cx + 0.14, cy + 0.962, cz], [cx + 0.14, cy + 1.08, cz], 0.045, 0.035, 5, { capB: true });
  // Coiled pneumatic airline reel drum mounted on stand + upright wheel-gun holster in team colour
  k.rubber(PAL.rubber, 0.72, 0).occ(0.86);
  k.cyl([cx - 0.22, cy + 0.56, cz - 0.14], [cx - 0.22, cy + 0.56, cz + 0.14], 0.18, 0.18, 8, { capA: true, capB: true });
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
  k.box(cx - 0.30, cy + 0.96, cz - 0.12, cx - 0.08, cy + 1.12, cz + 0.10, { r: 0 });
  // Pneumatic impact gun barrel + socket silhouette resting in cradle
  k.bare(4, 0.28, PAL.alu).occ(0.95);
  k.cyl([cx - 0.19, cy + 1.06, cz - 0.22], [cx - 0.19, cy + 1.06, cz + 0.14], 0.045, 0.032, 5, { capA: true, capB: true });
}

// Helper: rolling pit-lane cooling / brake-blower cart parked cleanly at garage apron
function addCoolingCart(k, cx, cy, cz) {
  contactPad(k, cx - 0.42, cx + 0.42, cz - 0.28, cz + 0.28, cy + 0.004);
  k.rubber(PAL.rubber, 0.78, 0).occ(0.76);
  for (const sx of [-0.30, 0.30]) {
    k.cyl([cx + sx, cy + 0.08, cz - 0.18], [cx + sx, cy + 0.08, cz + 0.18], 0.08, 0.08, 6, { capA: true, capB: true });
  }
  // Main dry-ice / blower cabinet in team primary + dark louvered front intake + stainless handle
  k.paint(TINT_PRIMARY, 0.34, 0.10).occ(0.94);
  k.box(cx - 0.36, cy + 0.10, cz - 0.20, cx + 0.36, cy + 0.76, cz + 0.20, { r: 0 });
  k.steel(PAL.graphite, 0.42, 0.12).occ(0.86);
  k.box(cx - 0.28, cy + 0.20, cz - 0.218, cx + 0.28, cy + 0.62, cz - 0.202, { r: 0 });
  k.box(cx - 0.34, cy + 0.762, cz - 0.18, cx + 0.34, cy + 0.84, cz + 0.18, { r: 0, capA: false });
  // Twin flexible intake cooling duct nozzles rising from blower cart
  k.bare(4, 0.30, PAL.alu).occ(0.94);
  k.bar([cx - 0.16, cy + 0.84, cz], [cx - 0.22, cy + 1.18, cz - 0.14], 0.075, 0.075, { r: 0 });
  k.bar([cx + 0.16, cy + 0.84, cz], [cx + 0.22, cy + 1.18, cz - 0.14], 0.075, 0.075, { r: 0 });
  k.paint(TINT_SECONDARY, 0.30, 0.08).occ(0.98);
  k.box(cx - 0.378, cy + 0.65, cz - 0.218, cx + 0.378, cy + 0.72, cz + 0.218, { r: 0 });
}

// Helper: twin safety-red fire extinguishers in pier brackets
function addFireExtinguishers(k, cx, cy, cz) {
  contactPad(k, cx - 0.22, cx + 0.22, cz - 0.14, cz + 0.14, cy + 0.004);
  for (const dx of [-0.11, 0.11]) {
    k.paint(PAL.redAccent, 0.24, 0.06).occ(0.96);
    k.cyl([cx + dx, cy + 0.02, cz], [cx + dx, cy + 0.62, cz], 0.082, 0.082, 6, { capB: true });
    k.bare(4, 0.26, PAL.alu).occ(0.96);
    k.cyl([cx + dx, cy + 0.62, cz], [cx + dx, cy + 0.72, cz], 0.032, 0.022, 5, { capB: true });
    k.rubber(PAL.rubber, 0.74, 0).occ(0.84);
    k.box(cx + dx + 0.03, cy + 0.44, cz - 0.08, cx + dx + 0.09, cy + 0.66, cz - 0.02, { r: 0 });
  }
}

// Helper: mobile pit-perch telemetry stand tucked beside rear bay wall (matches pit_garage_bay.glb & colliders.js)
function addPitPerchStand(k, px, cy, pz) {
  contactPad(k, px - 0.38, px + 0.38, pz - 0.32, pz + 0.32, cy + 0.004);
  k.rubber(PAL.rubber, 0.78, 0).occ(0.75);
  for (const ox of [-0.28, 0.28]) for (const oz of [-0.22, 0.22]) {
    k.box(px + ox - 0.03, cy, pz + oz - 0.03, px + ox + 0.03, cy + 0.05, pz + oz + 0.03, { r: 0, capA: false });
  }
  k.steel(PAL.graphite, 0.38, 0.10).occ(0.86);
  k.box(px - 0.34, cy + 0.052, pz - 0.28, px + 0.34, cy + 0.10, pz + 0.28, { r: 0, capA: false });
  k.bare(4, 0.26, PAL.alu).occ(0.94);
  for (const ox of [-0.17, 0.17]) {
    k.cyl([px + ox, cy + 0.102, pz], [px + ox, cy + 0.878, pz], 0.022, 0.022, 6);
    k.cyl([px + ox, cy + 0.922, pz], [px + ox, cy + 1.178, pz], 0.022, 0.022, 6);
  }
  k.steel(PAL.graphite, 0.36, 0.08).occ(0.90);
  k.box(px - 0.32, cy + 0.88, pz - 0.20, px + 0.32, cy + 0.92, pz + 0.16, { r: 0 });
  k.box(px - 0.42, cy + 1.18, pz - 0.08, px + 0.42, cy + 1.67, pz + 0.12, { r: 0 });
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
  k.box(px - 0.44, cy + 1.672, pz - 0.20, px + 0.44, cy + 1.72, pz + 0.14, { r: 0, capA: false });
  k.emissive(PAL.screenCyan, 3.0, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([px - 0.38, cy + 1.24, pz - 0.098], [px + 0.38, cy + 1.24, pz - 0.098], [px + 0.38, cy + 1.64, pz - 0.098], [px - 0.38, cy + 1.64, pz - 0.098], [0, 0, -1]);
}

function buildPitGarageBay(lod, seed = 83, skin = null) {
  const k = new PropKit(lod, seed);
  const a = new ArchKit(k);
  const { bayW, depth, gf, doorH, garageDepth: GD, height: HT, overhang: OV, pierW: PW, reveal: RV, skirtDrop } = PIT_GEO;
  const hw = bayW * 0.5;
  const ew = hw - 0.018; // Inset 18 mm per side so adjacent procedural bays never share coplanar end faces!
  const d0 = -hw + PW, d1 = hw - PW;
  const floorY = 0.12;
  const apronY = 0.04;
  const cladCol = skin ? skin.cladding : PAL.concreteLight;
  const cladAlt = skin ? skin.claddingAlt : PAL.offWhite;
  const bandCol = skin ? skin.band : PAL.graphite;
  const trimCol = skin ? skin.trim : PAL.alu;
  const trimBare = skin ? skin.trimBareKind : 1;
  const fasciaCol = skin ? skin.fascia : PAL.graphite;
  const roofCol = skin ? skin.roof : [0.30, 0.32, 0.35];
  const curtainCol = skin ? skin.curtainTint : PAL.steelLight;

  // ---- 1. Ground floor: structural piers, grounded threshold apron & poured epoxy floor
  const gfMark = k.mark();
  k.concrete(cladCol, 18, 0.24).occ(0.96);
  // Left & right structural piers facing pit lane (z = 0..RV) + foundation skirt
  k.box(-ew, -skirtDrop, 0.0, d0, gf, RV, { r: 0.008 });
  k.box(d1, -skirtDrop, 0.0, ew, gf, RV, { r: 0.008 });
  // Lintel beam above garage opening (y = doorH..gf)
  k.box(d0, doorH, 0.0, d1, gf, RV, { r: 0.006 });

  // Team accent plinth strip at base of piers & slim lintel highlight bar (TINT_PRIMARY)
  k.paint(TINT_PRIMARY, 0.34, 0.12).occ(0.98);
  k.box(-ew, apronY, -0.025, d0 + 0.018, 0.22, -0.002, { r: 0 });
  k.box(d1 - 0.018, apronY, -0.025, ew, 0.22, -0.002, { r: 0 });
  k.box(d0, doorH - 0.02, -0.025, d1, doorH + 0.09, -0.002, { r: 0 });
  // Brushed stainless corner bumper guards & safety kickplates on inner pier jambs
  if (k.near) {
    k.bare(4, 0.28, PAL.alu).occ(0.94);
    k.box(d0 - 0.024, apronY, -0.03, d0 + 0.024, 1.35, 0.08, { r: 0 });
    k.box(d1 - 0.024, apronY, -0.03, d1 + 0.024, 1.35, 0.08, { r: 0 });
    k.paint(PAL.yellowSafety, 0.42, 0.16).occ(0.96);
    k.box(d0 - 0.018, apronY + 0.016, 0.082, d0 + 0.022, 0.46, RV - 0.04, { r: 0 });
    k.box(d1 - 0.022, apronY + 0.016, 0.082, d1 + 0.018, 0.46, RV - 0.04, { r: 0 });
  }

  // Open folded sectional roller shutter pack tucked under lintel + vertical guide tracks
  if (k.mid) {
    k.bare(4, 0.32, PAL.alu).occ(0.84);
    k.box(d0 + 0.02, doorH - 0.28, RV - 0.14, d1 - 0.02, doorH, RV + 0.14, { r: 0 });
    if (k.near) {
      // Sectional shutter slat reveal lines facing pit lane (-Z, 16 mm proud of RV - 0.14)
      k.steel(PAL.graphite, 0.44, 0.10).occ(0.78);
      for (const sy of [doorH - 0.22, doorH - 0.13]) {
        k.quadFacing([d0 + 0.06, sy, RV - 0.156], [d1 - 0.06, sy, RV - 0.156], [d1 - 0.06, sy + 0.02, RV - 0.156], [d0 + 0.06, sy + 0.02, RV - 0.156], [0, 0, -1]);
      }
      // Brushed aluminium vertical roller-door guide channels
      k.bare(4, 0.32, PAL.alu).occ(0.88);
      k.box(d0, floorY, RV - 0.06, d0 + 0.08, doorH, RV + 0.04, { r: 0, capA: false });
      k.box(d1 - 0.08, floorY, RV - 0.06, d1, doorH, RV + 0.04, { r: 0, capA: false });
    }
  }

  // Grounded concrete threshold apron (-1.12..0.0) with solid -0.38 m front curb skirt so it NEVER floats on sloped pit lanes!
  k.concrete(PAL.concreteDark, 20, 0.34).occ(0.90);
  k.quadFacing([-ew, apronY, -1.12], [ew, apronY, -1.12], [ew, apronY, -0.14], [-ew, apronY, -0.14], [0, 1, 0]);
  // Solid front curb skirt dropping down to -0.38 m (facing -Z toward pit lane)
  k.quadFacing([-ew, -0.38, -1.12], [ew, -0.38, -1.12], [ew, apronY, -1.12], [-ew, apronY, -1.12], [0, 0, -1]);
  // Crisp short bevelled concrete threshold ramp up to poured epoxy garage floor (-0.14..0.0)
  k.concrete(PAL.concreteLight, 10, 0.26).occ(0.93);
  k.quadFacing([-ew, apronY, -0.14], [ew, apronY, -0.14], [ew, floorY, 0.0], [-ew, floorY, 0.0], [0, 0.87, -0.49]);
  // Linear galvanized trench drain channel integrated along the concrete threshold edge (non-overlapping Z strips at +14 mm!)
  if (k.mid) {
    const dy = apronY + 0.014;
    k.steel(PAL.graphite, 0.48, 0.14).occ(0.68);
    k.quadFacing([-ew, dy, -1.08], [ew, dy, -1.08], [ew, dy, -0.94], [-ew, dy, -0.94], [0, 1, 0]);
    k.bare(2, 0.36, PAL.galv).occ(0.88);
    k.quadFacing([-ew, dy, -1.11], [ew, dy, -1.11], [ew, dy, -1.08], [-ew, dy, -1.08], [0, 1, 0]);
    k.quadFacing([-ew, dy, -0.94], [ew, dy, -0.94], [ew, dy, -0.91], [-ew, dy, -0.91], [0, 1, 0]);
  }

  // Glossy poured light-grey EPOXY garage floor (0.0..GD, tucked behind ±7.08 piers to prevent curved-pit-lane bay bleed)
  const iw = hw - 0.34;
  k.epoxy([0.46, 0.48, 0.51], 0.07, 0.26).occ(0.96);
  k.quadFacing([-iw, floorY, 0.0], [iw, floorY, 0.0], [iw, floorY, GD], [-iw, floorY, GD], [0, 1, 0], [0, 0, iw * 2, 0, iw * 2, GD, 0, GD]);

  // Acoustic clean dark-grey garage ceiling slab (facing DOWN -Y into garage)
  k.steel([0.16, 0.17, 0.19], 0.58, 0.06).occ(0.74);
  k.quadFacing([iw, doorH - 0.02, RV], [-iw, doorH - 0.02, RV], [-iw, doorH - 0.02, GD], [iw, doorH - 0.02, GD], [0, -1, 0]);

  // Garage back wall (z = GD = 7.40, facing -Z toward pit lane; split into non-overlapping vertical bands for zero coplanarity!)
  k.block(TINT_PRIMARY, 0.50, 0.16).occ(0.90);
  k.quadFacing([-iw, floorY, GD], [iw, floorY, GD], [iw, 2.66, GD], [-iw, 2.66, GD], [0, 0, -1], [0, 0, iw * 2, 0, iw * 2, 2.66 - floorY, 0, 2.66 - floorY]);
  // Crisp team secondary stripe, upper clean composite panel band & dark acoustic upper fascia along back wall
  k.paint(TINT_SECONDARY, 0.34, 0.10).occ(0.98);
  k.quadFacing([-iw, 2.66, GD], [iw, 2.66, GD], [iw, 2.76, GD], [-iw, 2.76, GD], [0, 0, -1]);
  k.paint(PAL.offWhite, 0.40, 0.12).occ(0.94);
  k.quadFacing([-iw, 2.76, GD], [iw, 2.76, GD], [iw, 3.44, GD], [-iw, 3.44, GD], [0, 0, -1]);
  k.steel([0.20, 0.21, 0.24], 0.46, 0.08).occ(0.86);
  k.quadFacing([-iw, 3.44, GD], [iw, 3.44, GD], [iw, doorH, GD], [-iw, doorH, GD], [0, 0, -1]);
  // Bright upper cove LED strip washing the garage back wall (ALWAYS lit for crisp interior depth!)
  k.emissive(PAL.coolLight, 4.4, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([-iw + 0.25, doorH - 0.18, GD - 0.025], [iw - 0.25, doorH - 0.18, GD - 0.025], [iw - 0.25, doorH - 0.07, GD - 0.025], [-iw + 0.25, doorH - 0.07, GD - 0.025], [0, 0, -1]);

  // Modular back-wall vertical panel seams (outside the team board zone)
  if (k.near) {
    k.steel(PAL.graphite, 0.44, 0.08).occ(0.84);
    for (const px of [-6.4, -2.4, 2.4, 6.4]) {
      k.box(px - 0.02, 2.76, GD - 0.04, px + 0.02, doorH - 0.18, GD - 0.002, { r: 0 });
    }
  }

  // Side partition walls (inset behind structural piers ±7.08 with 0.68 m inter-bay party clearance so curved/sloped adjacent bays never bleed!)
  for (const [wx, nx] of [[-iw + 0.02, 1], [iw - 0.02, -1]]) {
    k.block(TINT_PRIMARY, 0.52, 0.16).occ(0.86);
    k.quadFacing([wx, -0.30, RV], [wx, -0.30, GD], [wx, 1.18, GD], [wx, 1.18, RV], [nx, 0, 0], [0, 0, GD - RV, 0, GD - RV, 1.48, 0, 1.48]);
    k.paint(PAL.white, 0.38, 0.12).occ(0.92);
    k.quadFacing([wx, 1.18, RV], [wx, 1.18, GD], [wx, doorH + 0.25, GD], [wx, doorH + 0.25, RV], [nx, 0, 0], [0, 0, GD - RV, 0, GD - RV, doorH + 0.25 - 1.18, 0, doorH + 0.25 - 1.18]);
    if (k.near) {
      k.paint(TINT_SECONDARY, 0.34, 0.10).occ(0.98);
      k.quadFacing([wx + nx * 0.016, 1.16, RV], [wx + nx * 0.016, 1.16, GD], [wx + nx * 0.016, 1.24, GD], [wx + nx * 0.016, 1.24, RV], [nx, 0, 0]);
    }
  }
  k.ground(gfMark, 0.72, 0.30, 0);

  // ---- 2. Detailed 3D garage interior equipment (cabinets, trolleys, tyre racks, spare front wings, monitors, overhead work gantries)
  if (k.mid) {
    // Sidewall modular stainless/team cabinets + upper wall lockers
    for (const [wx, dir] of [[-iw + 0.04, 1], [iw - 0.04, -1]]) {
      const x0 = Math.min(wx, wx + dir * 0.52), x1 = Math.max(wx, wx + dir * 0.52);
      contactPad(k, x0 - 0.04, x1 + 0.04, 1.12, GD - 0.86, floorY + 0.004);
      k.steel(TINT_PRIMARY, 0.36, 0.10).occ(0.88);
      k.box(x0, floorY, 1.18, x1, 0.98, GD - 0.90, { r: 0, capA: false });
      k.steel(PAL.graphite, 0.42, 0.10).occ(0.95);
      k.box(x0 - 0.02, 0.982, 1.15, x1 + 0.02, 1.05, GD - 0.87, { r: 0, capA: false });
      if (k.near) {
        // Upper wall-mounted brushed stainless tool lockers + drawer pulls
        const ux0 = Math.min(wx, wx + dir * 0.40), ux1 = Math.max(wx, wx + dir * 0.40);
        k.steel(PAL.steelLight, 0.34, 0.08).occ(0.92);
        k.box(ux0, 2.22, 1.35, ux1, 2.86, GD - 1.10, { r: 0 });
        k.bare(4, 0.28, PAL.alu).occ(0.95);
        const fx = dir > 0 ? x1 + 0.016 : x0 - 0.016;
        for (const dy of [0.36, 0.62, 0.84]) {
          k.quadFacing([fx, dy, 1.35], [fx, dy, GD - 1.05], [fx, dy + 0.03, GD - 1.05], [fx, dy + 0.03, 1.35], [dir, 0, 0]);
        }
      }
    }

    // Rear mechanic workbench counter + glowing diagnostic consoles (below back-wall team boards at y = 1.55..2.55)
    contactPad(k, -hw + 0.88, hw - 0.88, GD - 0.84, GD - 0.02, floorY + 0.004);
    k.steel(PAL.graphite, 0.40, 0.12).occ(0.84);
    k.box(-hw + 0.92, floorY, GD - 0.78, hw - 0.92, 0.98, GD - 0.02, { r: 0, capA: false });
    k.paint(TINT_SECONDARY, 0.34, 0.10).occ(0.96);
    k.quadFacing([-hw + 0.95, 0.64, GD - 0.796], [hw - 0.95, 0.64, GD - 0.796], [hw - 0.95, 0.73, GD - 0.796], [-hw + 0.95, 0.73, GD - 0.796], [0, 0, -1]);
    if (k.near) {
      // Diagnostic telemetry monitors sitting on rear workbench
      for (const mx of [-5.2, -3.1, 3.1, 5.2]) {
        k.steel(PAL.graphite, 0.36, 0.08).occ(0.90);
        k.box(mx - 0.34, 0.982, GD - 0.44, mx + 0.34, 1.36, GD - 0.34, { r: 0, capA: false });
        k.emissive(mx < 0 ? PAL.screenCyan : PAL.screenBlue, 3.0, CHANNEL.ALWAYS).occ(1.0);
        k.quadFacing([mx - 0.30, 1.04, GD - 0.456], [mx + 0.30, 1.04, GD - 0.456], [mx + 0.30, 1.32, GD - 0.456], [mx - 0.30, 1.32, GD - 0.456], [0, 0, -1]);
      }
    }

    // Center dual-car engineers' telemetry island with glowing multi-screen display walls (pad stops before rear workbench pad!)
    contactPad(k, -0.22, 0.22, 2.80, GD - 0.86, floorY + 0.004);
    k.steel(PAL.graphite, 0.36, 0.10).occ(0.88);
    k.box(-0.12, floorY, 2.86, 0.12, 2.62, GD - 0.78, { r: 0, capA: false });
    // Front team-colour vertical trim strip & ceiling cable conduit (16 mm proud & butt-fitted at z = 2.86)
    k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
    k.box(-0.136, floorY + 0.06, 2.815, 0.136, 2.60, 2.858, { r: 0 });
    if (k.near) {
      k.steel(PAL.steelMid, 0.36, 0.10).occ(0.86);
      k.box(-0.08, 2.622, 4.45, 0.08, doorH - 0.022, 4.85, { r: 0, capA: false, capB: false });
    }
    for (const sx of [-1, 1]) {
      for (let col = 0; col < 3; col++) {
        for (let row = 0; row < 2; row++) {
          const z0 = 3.08 + col * 1.12, z1 = z0 + 0.98;
          const y0 = 1.44 + row * 0.52, y1 = y0 + 0.43;
          const scrCol = (col + row) % 3 === 0 ? PAL.screenCyan : (col + row) % 3 === 1 ? PAL.screenBlue : [0.22, 0.86, 0.46];
          k.emissive(scrCol, 3.2, CHANNEL.ALWAYS).occ(1.0);
          k.quadFacing([sx * 0.136, y0, z0], [sx * 0.136, y0, z1], [sx * 0.136, y1, z1], [sx * 0.136, y1, z0], [sx, 0, 0]);
        }
      }
    }

    // Dual car work bays: ribbed dark rubber floor mats (>= 14 mm layer steps, clear of flanking prop pads!) + overhead LED gantries
    for (const cx of [-hw * 0.5 - 0.1, hw * 0.5 + 0.1]) {
      const mw = 1.40, z0 = 0.84, z1 = 6.45;
      k.paint(TINT_SECONDARY, 0.34, 0.12).occ(0.96);
      k.quadFacing([cx - mw - 0.09, floorY + 0.014, z0 - 0.09], [cx + mw + 0.09, floorY + 0.014, z0 - 0.09], [cx + mw + 0.09, floorY + 0.014, z1 + 0.09], [cx - mw - 0.09, floorY + 0.014, z1 + 0.09], [0, 1, 0]);
      k.rubber(PAL.rubber, 0.68, 1).occ(0.92);
      k.quadFacing([cx - mw, floorY + 0.028, z0], [cx + mw, floorY + 0.028, z0], [cx + mw, floorY + 0.028, z1], [cx - mw, floorY + 0.028, z1], [0, 1, 0]);

      // Overhead structural gantry frame carrying bright work LED banks (y = 3.48; crossbars butt cleanly inside longitudinal rails!)
      const gy = 3.48, gw = mw + 0.26;
      k.steel(PAL.graphite, 0.38, 0.08).occ(0.88);
      k.box(cx - gw - 0.07, gy, z0 + 0.22, cx - gw + 0.07, gy + 0.20, z1 - 0.22, { r: 0 });
      k.box(cx + gw - 0.07, gy, z0 + 0.22, cx + gw + 0.07, gy + 0.20, z1 - 0.22, { r: 0 });
      k.box(cx - gw + 0.072, gy, z0 + 0.22, cx + gw - 0.072, gy + 0.20, z0 + 0.36, { r: 0 });
      k.box(cx - gw + 0.072, gy, z1 - 0.36, cx + gw - 0.072, gy + 0.20, z1 - 0.22, { r: 0 });
      if (k.near) {
        for (const sx of [-1, 1]) for (const bz of [z0 + 0.29, z1 - 0.29]) {
          k.bar([cx + sx * gw, gy + 0.202, bz], [cx + sx * gw, doorH - 0.022, bz], 0.048, 0.048, { r: 0 });
        }
        k.paint(TINT_PRIMARY, 0.34, 0.10).occ(1.0);
        k.quadFacing([cx - gw, gy + 0.02, z0 + 0.202], [cx + gw, gy + 0.02, z0 + 0.202], [cx + gw, gy + 0.18, z0 + 0.202], [cx - gw, gy + 0.18, z0 + 0.202], [0, 0, -1]);
      }
      // Bright linear overhead garage LED light banks shining DOWN (-Y, 18 mm below gantry soffit)
      k.emissive(PAL.coolLight, 5.4, CHANNEL.ALWAYS).occ(1.0);
      for (const lz of [z0 + 0.62, (z0 + z1) * 0.5, z1 - 0.62]) {
        k.quadFacing([cx + gw - 0.18, gy - 0.018, lz - 0.14], [cx - gw + 0.18, gy - 0.018, lz - 0.14], [cx - gw + 0.18, gy - 0.018, lz + 0.14], [cx + gw - 0.18, gy - 0.018, lz + 0.14], [0, -1, 0]);
      }
    }
    // Doorway entrance overhead wash LED strip (makes open garage glow warmly/cleanly from pit lane!)
    k.emissive(PAL.coolLight, 5.0, CHANNEL.ALWAYS).occ(1.0);
    k.quadFacing([d1 - 0.4, doorH - 0.038, 0.62], [d0 + 0.4, doorH - 0.038, 0.62], [d0 + 0.4, doorH - 0.038, 0.84], [d1 - 0.4, doorH - 0.038, 0.84], [0, -1, 0]);

    // LOD0 hero garage equipment + grounded garage-front pit-stop gear strip (strictly z in [-1.04, -0.10])
    if (k.near) {
      // Two rolling tool trolleys parked near the front of both car bays
      addToolTrolley(k, -6.00, floorY, 1.55);
      addToolTrolley(k, 6.00, floorY, 1.55);
      // Two tubular steel tyre racks with stacked slicks in heated compound-striped blankets
      addTyreRack(k, -hw + 1.38, floorY, 2.75, 3, 1);
      addTyreRack(k, hw - 1.38, floorY, 2.75, 3, -1);
      // Two spare swept multi-element F1 front wings on rolling tubular stands (clearly visible from pit lane!)
      addFrontWingStand(k, -1.92, floorY, 1.48);
      addFrontWingStand(k, 1.92, floorY, 1.48);
      // Two mobile pit-perch telemetry stands tucked behind tyre racks (matches pit_garage_bay.glb & colliders.js)
      addPitPerchStand(k, -6.62, floorY, 5.60);
      addPitPerchStand(k, 6.62, floorY, 5.60);

      // ---- Garage-front pit-stop equipment strip (flat concrete apron shelf z = -0.90 .. -0.16, clear of ramp & drain!)
      // Parked front & rear quick-lift pit jacks
      addQuickLiftJack(k, 2.67, apronY, -0.52, true);
      addQuickLiftJack(k, -2.67, apronY, -0.52, false);
      // Wheel-gun stands & pneumatic nitrogen/airline reel caddies
      addWheelGunStand(k, -6.35, apronY, -0.46);
      addWheelGunStand(k, 6.35, apronY, -0.46);
      // Cooling / brake-blower pit carts
      addCoolingCart(k, -1.48, apronY, -0.48);
      addCoolingCart(k, 1.48, apronY, -0.48);
      // Twin safety-red fire extinguishers tucked cleanly beside each pier jamb
      addFireExtinguishers(k, -hw + 0.68, apronY, -0.38);
      addFireExtinguishers(k, hw - 0.68, apronY, -0.38);
    } else {
      // LOD1 lightweight silhouette cues for tyres, pit-perch stands & garage-front carts (low tri count, zero pop-in!)
      k.rubber(PAL.rubber, 0.76, 0).occ(0.86);
      for (const sx of [-1, 1]) {
        const tx = sx * (hw - 1.38);
        k.box(tx - 0.34, floorY, 2.45, tx + 0.34, floorY + 1.42, 4.75, { r: 0 });
      }
      k.steel(PAL.graphite, 0.38, 0.10).occ(0.88);
      for (const sx of [-1, 1]) {
        k.box(sx * 6.62 - 0.36, floorY, 5.36, sx * 6.62 + 0.36, floorY + 1.66, 5.84, { r: 0, capA: false });
      }
      k.paint(TINT_PRIMARY, 0.34, 0.10).occ(0.92);
      for (const sx of [-1, 1]) {
        k.box(sx * 1.48 - 0.36, apronY, -0.72, sx * 1.48 + 0.36, apronY + 0.78, -0.24, { r: 0 });
        k.box(sx * 6.35 - 0.30, apronY, -0.70, sx * 6.35 + 0.30, apronY + 1.06, -0.22, { r: 0 });
      }
    }
  } else {
    // LOD2: clean bright interior ceiling glow strip so garages stay lit at long distance
    k.emissive(PAL.coolLight, 4.6, CHANNEL.ALWAYS).occ(1.0);
    k.quadFacing([hw - 1.0, doorH - 0.06, 1.8], [-hw + 1.0, doorH - 0.06, 1.8], [-hw + 1.0, doorH - 0.06, 3.4], [hw - 1.0, doorH - 0.06, 3.4], [0, -1, 0]);
  }

  // ---- 3. Illuminated Mezzanine team-name fascia (y = 4.20..5.72, z = 0.0; structures.js team sign sits cleanly at z = -0.10!)
  k.steel(bandCol, 0.40, 0.08).occ(0.95);
  k.box(-ew, gf, 0.0, ew, 5.72, 0.45, { r: 0 });
  if (k.mid && !skin) {
    // Architectural framing rails above & below team sign + downward LED wash bar (skinned bays use pit_bay_skin_crown!)
    k.bare(trimBare, 0.30, trimCol).occ(0.96);
    k.box(-ew + 0.16, gf, -0.06, ew - 0.16, gf + 0.07, -0.002, { r: 0 });
    k.box(-ew + 0.16, 5.62, -0.14, ew - 0.16, 5.70, -0.002, { r: 0 });
    k.emissive(PAL.coolLight, 3.4, CHANNEL.ALWAYS).occ(1.0);
    k.quadFacing([ew - 0.4, 5.602, -0.13], [-ew + 0.4, 5.602, -0.13], [-ew + 0.4, 5.602, -0.04], [ew - 0.4, 5.602, -0.04], [0, -1, 0]);
  }
  // Vertical architectural bay divider fins framing each team's zone (inset strictly inside ±ew & clear of z = 0!)
  k.bare(trimBare, 0.32, trimCol).occ(0.98);
  for (const fx of [-ew + 0.10, ew - 0.10]) {
    k.box(fx - 0.10, gf + 0.002, -0.36, fx + 0.10, HT - 0.002, -0.002, { r: 0 });
  }

  // ---- 4. Cantilevered Paddock Club VIP balcony (y = 5.66..5.90, projecting z = -2.25..0.0 over pit apron!)
  // Emitted at ALL LODs (compact fascia at LOD2 so heli & far main-straight views preserve the architectural overhang!)
  a.push();
  k.concrete(PAL.concreteDark, 15, 0.24).occ(0.95);
  k.quadFacing([-ew, 5.90, -2.22], [ew, 5.90, -2.22], [ew, 5.90, 0.05], [-ew, 5.90, 0.05], [0, 1, 0]);
  k.steel(fasciaCol, skin && skin.matteFascia > 0.5 ? 0.50 : 0.34, 0.08).occ(1.0);
  k.quadFacing([-ew, 5.66, -2.22], [ew, 5.66, -2.22], [ew, 5.90, -2.22], [-ew, 5.90, -2.22], [0, 0, -1]);
  // Crisp team accent hairline along balcony fascia edge (-Z, 18 mm proud of -2.22)
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(1.0);
  k.quadFacing([-ew + 0.12, 5.70, -2.238], [ew - 0.12, 5.70, -2.238], [ew - 0.12, 5.76, -2.238], [-ew + 0.12, 5.76, -2.238], [0, 0, -1]);
  if (k.mid) {
    k.steel(PAL.charcoal, 0.54, 0.08).occ(0.48);
    k.quadFacing([ew, 5.66, -2.22], [-ew, 5.66, -2.22], [-ew, 5.66, 0.0], [ew, 5.66, 0.0], [0, -1, 0]);
    // Recessed warm soffit downlight strip along balcony underside (-Y, 18 mm below 5.66)
    k.emissive(PAL.warmLight, 3.4, CHANNEL.ALWAYS).occ(1.0);
    k.quadFacing([ew - 0.5, 5.642, -1.80], [-ew + 0.5, 5.642, -1.80], [-ew + 0.5, 5.642, -1.62], [ew - 0.5, 5.642, -1.62], [0, -1, 0]);
    if (k.near) {
      railingRun(k, [[-ew + 0.12, 5.90, -2.16], [ew - 0.12, 5.90, -2.16]], 1.12, {
        glass: true,
        glassColor: PAL.clearGlass,
        glassOpacity: 0.34,
        color: PAL.alu,
        postGap: 2.8,
      });
      // Paddock Club hospitality cocktail tables & lounge planters
      for (const tx of [-5.2, -1.7, 1.9, 5.4]) {
        k.bare(4, 0.28, PAL.alu).occ(0.92);
        k.cyl([tx, 5.90, -1.25], [tx, 6.92, -1.25], 0.03, 0.03, 5);
        k.paint(PAL.offWhite, 0.34, 0.08).occ(0.98);
        k.cyl([tx, 6.92, -1.25], [tx, 6.97, -1.25], 0.36, 0.36, 8, { capA: true, capB: true });
      }
      // Architectural terrace deck lounge benches & timber planter plinths
      for (const bx of [-6.9, 0.1, 7.0]) {
        k.wood([0.44, 0.32, 0.21], 0.52, 0.20).occ(0.92);
        k.box(bx - 0.55, 5.90, -0.78, bx + 0.55, 6.38, -0.22, { r: 0, capA: false });
      }
    } else {
      k.bare(4, 0.32, PAL.alu).occ(0.95);
      k.bar([-ew + 0.12, 7.00, -2.16], [ew - 0.12, 7.00, -2.16], 0.06, 0.05, { r: 0 });
      // Keep reflective FAM.GLASS balustrade panes active at LOD1 so mid-range pit straight has zero pop-in
      k.glass(PAL.clearGlass, 0.34).occ(1.0);
      k.quadFacing([-ew + 0.12, 5.96, -2.16], [ew - 0.12, 5.96, -2.16], [ew - 0.12, 6.96, -2.16], [-ew + 0.12, 6.96, -2.16], [0, 0, -1]);
    }
  }
  a.pop();

  // ---- 5. Upper Paddock Club glazed hospitality floor (y = 5.72..9.60)
  // Offset outward by 0.035 m from front/rear building planes so procedural/fallback FACADE never sits coplanar with GLB walls
  k.facade(facadeStyle(FACADE.PIT_CURTAIN, 0, false), curtainCol, 39, 34, seed & 255).occ(0.95);
  k.quadFacing(
    [-ew, 5.72, -0.035],
    [ew, 5.72, -0.035],
    [ew, HT, -0.035],
    [-ew, HT, -0.035],
    [0, 0, -1],
    [0, 0, bayW, 0, bayW, HT - 5.72, 0, HT - 5.72],
  );
  // Rear paddock elevation (z = depth + 0.035 so it never sits coplanar with pit_garage_bay.glb rear wall at z = 15.0)
  k.facade(facadeStyle(FACADE.PADDOCK_MODERN, 0, true), cladAlt, 42, 34, (seed + 19) & 255).occ(0.92);
  k.quadFacing(
    [ew, -skirtDrop, depth + 0.035],
    [-ew, -skirtDrop, depth + 0.035],
    [-ew, HT, depth + 0.035],
    [ew, HT, depth + 0.035],
    [0, 0, 1],
    [0, 0, bayW, 0, bayW, HT + skirtDrop, 0, HT + skirtDrop],
  );
  // Outward-facing side gable walls at x = ±(iw + 0.02) (inset from ±hw so curved bays like Monaco never cross neighboring partitions, while sealing Zandvoort depth steps)
  k.concrete(cladCol, 18, 0.24).occ(0.92);
  for (const [sx, nx] of [[-iw - 0.02, -1], [iw + 0.02, 1]]) {
    k.quadFacing(
      [sx, -skirtDrop, 0.0],
      [sx, -skirtDrop, depth],
      [sx, HT + 0.52, depth],
      [sx, HT + 0.52, 0.0],
      [nx, 0, 0],
      [0, 0, depth, 0, depth, HT + 0.52 + skirtDrop, 0, HT + 0.52 + skirtDrop],
    );
  }

  // ---- 6. Cantilevered aerodynamic pit wing roof & upper roof viewing terrace (y = 9.60..13.20)
  // Membrane inner roof deck + warm timber hospitality promenade along the front terrace (all LODs so heli looks richly articulated!)
  k.roofing(2, roofCol, 0.26).occ(0.96);
  k.quadFacing([-ew, HT + 0.56, 2.02], [ew, HT + 0.56, 2.02], [ew, HT + 0.52, depth + 0.12], [-ew, HT + 0.52, depth + 0.12], [0, 1, 0]);
  k.wood([0.48, 0.36, 0.24], 0.52, 0.18).occ(0.98);
  k.quadFacing([-ew, HT + 0.57, -OV + 0.16], [ew, HT + 0.57, -OV + 0.16], [ew, HT + 0.57, 2.02], [-ew, HT + 0.57, 2.02], [0, 1, 0]);
  // Roof fascia nose & team accent trim along roof wing edge (inset 18 mm at bay ends so adjacent bays never overlap!)
  k.steel(fasciaCol, skin && skin.matteFascia > 0.5 ? 0.50 : 0.34, 0.08).occ(1.0);
  k.box(-ew, HT, -OV - 0.08, ew, HT + 0.58, -OV + 0.16, { r: 0 });
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(1.0);
  k.quadFacing([-ew + 0.12, HT + 0.42, -OV - 0.105], [ew - 0.12, HT + 0.42, -OV - 0.105], [ew - 0.12, HT + 0.52, -OV - 0.105], [-ew + 0.12, HT + 0.52, -OV - 0.105], [0, 0, -1]);
  // Shaded roof soffit (-Y, butts cleanly behind fascia box at -OV + 0.16) + warm wash LED
  k.steel(PAL.charcoal, 0.54, 0.08).occ(0.46);
  k.quadFacing([ew, HT, -OV + 0.16], [-ew, HT, -OV + 0.16], [-ew, HT, 0.04], [ew, HT, 0.04], [0, -1, 0]);
  k.emissive(skin ? skin.nightGlow : PAL.warmLight, 2.4, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([ew - 0.7, HT - 0.025, -OV + 0.45], [-ew + 0.7, HT - 0.025, -OV + 0.45], [-ew + 0.7, HT - 0.025, -OV + 0.62], [ew - 0.7, HT - 0.025, -OV + 0.62], [0, -1, 0]);
  if (k.near) {
    // Exposed cantilever outrigger ribs under the roof wing
    k.steel(PAL.steelMid, 0.38, 0.10).occ(0.64);
    for (let x = -hw + 1.5; x <= hw - 1.4; x += 4.25) {
      k.box(x - 0.08, HT - 0.24, -OV + 0.162, x + 0.08, HT - 0.002, 0.04, { r: 0, capB: false });
    }
    // Roof terrace viewing deck glass parapet
    railingRun(k, [[-ew + 0.16, HT + 0.56, -OV + 0.10], [ew - 0.16, HT + 0.56, -OV + 0.10]], 1.06, {
      glass: true,
      glassColor: PAL.clearGlass,
      glassOpacity: 0.30,
      color: PAL.alu,
      postGap: 4.1,
    });
  } else if (k.mid) {
    // LOD1 crisp roof terrace stainless handrail + reflective glass parapet (seamless across LOD switches!)
    k.bare(4, 0.32, PAL.alu).occ(0.96);
    k.bar([-ew + 0.12, HT + 1.58, -OV + 0.10], [ew - 0.12, HT + 1.58, -OV + 0.10], 0.055, 0.055, { r: 0 });
    k.glass(PAL.clearGlass, 0.30).occ(1.0);
    k.quadFacing([-ew + 0.14, HT + 0.60, -OV + 0.10], [ew - 0.14, HT + 0.60, -OV + 0.10], [ew - 0.14, HT + 1.54, -OV + 0.10], [-ew + 0.14, HT + 1.54, -OV + 0.10], [0, 0, -1]);
  }
  // Rooftop Paddock Club Hospitality Sky-Lounge Conservatory (z = 1.95..5.6, clear of GLB deck & HVAC!)
  // Glass sky-lounge enclosure renders in FAM.GLASS at ALL LODs (even alongside LOD0/1 GLB!).
  k.glass([0.14, 0.22, 0.30], 0.52).occ(0.96);
  k.quadFacing([-hw + 1.4, HT + 0.58, 2.05], [hw - 1.4, HT + 0.58, 2.05], [hw - 1.4, HT + 2.842, 2.05], [-hw + 1.4, HT + 2.842, 2.05], [0, 0, -1]);
  k.quadFacing([-hw + 1.4, HT + 2.842, 2.05], [hw - 1.4, HT + 2.842, 2.05], [hw - 1.4, HT + 2.842, 5.25], [-hw + 1.4, HT + 2.842, 5.25], [0, 1, 0]);
  // Unskinned default rooftop pergola (when skin is active, pit_bay_skin_crown provides the full regional 3D canopy across all LODs!)
  if (!skin) {
    k.steel(PAL.offWhite, 0.34, 0.10).occ(0.98);
    k.box(-hw + 1.0, HT + 2.86, 1.55, hw - 1.0, HT + 3.16, 5.65, { r: 0 });
    k.steel(PAL.graphite, 0.36, 0.10).occ(0.92);
    for (const cx of [-hw + 1.4, 0.0, hw - 1.4]) {
      k.box(cx - 0.14, HT + 0.562, 2.06, cx + 0.14, HT + 2.858, 2.33, { r: 0, capA: false, capB: false });
      k.box(cx - 0.14, HT + 0.562, 5.05, cx + 0.14, HT + 2.858, 5.33, { r: 0, capA: false, capB: false });
    }
  }
  // Louvred mechanical screen wall concealing rear rooftop chillers + rear roof parapet coping
  k.steel(PAL.steelMid, 0.42, 0.16).occ(0.94);
  k.box(-hw + 0.8, HT + 0.55, 6.2, hw - 0.8, HT + 1.85, 6.42, { r: 0, capA: false });
  k.steel(cladAlt, 0.44, 0.14).occ(0.98);
  k.box(-ew, HT, depth + 0.12, ew, HT + 0.84, depth + 0.42, { r: 0 });
  a.roofPlant(-hw + 1.0, 6.6, hw - 1.0, depth - 1.2, HT + 0.52, { units: 2 });

  return k;
}

// Closed architectural end wing module flanking the first/last garages of the pit building (10 m nominal width, scaled in X).
function buildPitEndBay(lod, seed = 97, skin = null) {
  const k = new PropKit(lod, seed);
  const a = new ArchKit(k);
  const { depth, gf, height: HT, overhang: OV, skirtDrop } = PIT_GEO;
  const hw = 5.0 - 0.018; // Inset 18 mm per side so end bays never share coplanar seams with neighbor garages!
  const cladCol = skin ? skin.cladding : PAL.concreteLight;
  const cladAlt = skin ? skin.claddingAlt : PAL.offWhite;
  const bandCol = skin ? skin.band : PAL.graphite;
  const trimCol = skin ? skin.trim : PAL.alu;
  const trimBare = skin ? skin.trimBareKind : 1;
  const fasciaCol = skin ? skin.fascia : PAL.graphite;
  const roofCol = skin ? skin.roof : [0.30, 0.32, 0.35];
  const curtainCol = skin ? skin.curtainTint : PAL.steelLight;

  const m = k.mark();
  k.concrete(PAL.concreteDark, 0, 0.34).occ(0.88);
  k.box(-hw, -skirtDrop, 0.0, hw, 0.36, depth, { r: 0 });
  k.concrete(cladCol, 20, 0.24).occ(0.95);
  k.box(-hw, 0.36, 0.0, hw, gf, depth, { r: 0 });
  // Recessed scrutineering / service roller shutter + aluminium frame + subtle doorway light (non-overlapping Z & Y!)
  if (k.mid) {
    k.steel(PAL.graphite, 0.40, 0.12).occ(0.86);
    k.box(-1.95, 0.04, -0.05, 1.95, 3.25, -0.002, { r: 0 });
    k.bare(4, 0.34, PAL.steelMid).occ(0.88);
    k.box(-1.82, 0.06, -0.072, 1.82, 3.12, -0.052, { r: 0 });
    k.emissive(skin ? skin.nightGlow : PAL.coolLight, 2.8, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([-1.75, 3.30, -0.08], [1.75, 3.30, -0.08], [1.75, 3.40, -0.08], [-1.75, 3.40, -0.08], [0, 0, -1]);
    // Architectural vertical end-bay divider fins
    k.bare(trimBare, 0.32, trimCol).occ(0.96);
    for (const fx of [-hw + 0.12, hw - 0.12]) {
      k.box(fx - 0.09, gf + 0.002, -0.34, fx + 0.09, HT - 0.002, -0.002, { r: 0 });
    }
  }
  k.ground(m, 0.9, 0.36, 0);

  // Upper facade + continuous cantilevered balcony + glass rail matching pit_garage_bay seamlessly
  k.steel(bandCol, 0.40, 0.10).occ(0.95);
  k.box(-hw, gf, 0.0, hw, 5.72, 0.45, { r: 0 });
  k.concrete(PAL.concreteDark, 15, 0.24).occ(0.95);
  k.quadFacing([-hw, 5.90, -2.22], [hw, 5.90, -2.22], [hw, 5.90, 0.05], [-hw, 5.90, 0.05], [0, 1, 0]);
  k.steel(fasciaCol, skin && skin.matteFascia > 0.5 ? 0.50 : 0.34, 0.08).occ(1.0);
  k.quadFacing([-hw, 5.66, -2.22], [hw, 5.66, -2.22], [hw, 5.90, -2.22], [-hw, 5.90, -2.22], [0, 0, -1]);
  k.paint(TINT_PRIMARY, 0.32, 0.08).occ(1.0);
  k.quadFacing([-hw + 0.12, 5.70, -2.238], [hw - 0.12, 5.70, -2.238], [hw - 0.12, 5.76, -2.238], [-hw + 0.12, 5.76, -2.238], [0, 0, -1]);
  if (k.mid) {
    k.steel(PAL.charcoal, 0.54, 0.08).occ(0.46);
    k.quadFacing([hw, 5.66, -2.22], [-hw, 5.66, -2.22], [-hw, 5.66, 0.0], [hw, 5.66, 0.0], [0, -1, 0]);
    k.bare(4, 0.32, PAL.alu).occ(0.95);
    k.bar([-hw + 0.10, 7.00, -2.16], [hw - 0.10, 7.00, -2.16], 0.055, 0.055, { r: 0 });
    // Continuous FAM.GLASS balcony balustrade matching pit_garage_bay (renders alongside pit_end_bay.glb!)
    k.glass(PAL.clearGlass, 0.34).occ(1.0);
    k.quadFacing([-hw + 0.10, 5.96, -2.16], [hw - 0.10, 5.96, -2.16], [hw - 0.10, 6.96, -2.16], [-hw + 0.10, 6.96, -2.16], [0, 0, -1]);
  }
  // Front Paddock Club glazing + offset side/rear architectural FACADE elevations (+0.035m outside pit_end_bay.glb to eliminate coplanar z-fighting!)
  const ox = 5.0 + 0.035, oz = depth + 0.035;
  k.facade(facadeStyle(FACADE.PIT_CURTAIN, 0, false), curtainCol, 39, 34, seed & 255).occ(0.94);
  k.quadFacing([-hw, 5.72, -0.02], [hw, 5.72, -0.02], [hw, HT, -0.02], [-hw, HT, -0.02], [0, 0, -1], [0, 0, 10, 0, 10, HT - 5.72, 0, HT - 5.72]);
  // Wrap Paddock Club curtain glazing around the front upper corner of both flanks (z = 0..6.4, y = 5.72..HT)
  k.quadFacing([-ox, 5.72, 6.4], [-ox, 5.72, 0.0], [-ox, HT, 0.0], [-ox, HT, 6.4], [-1, 0, 0], [0, 0, 6.4, 0, 6.4, HT - 5.72, 0, HT - 5.72]);
  k.quadFacing([ox, 5.72, 0.0], [ox, 5.72, 6.4], [ox, HT, 6.4], [ox, HT, 0.0], [1, 0, 0], [0, 0, 6.4, 0, 6.4, HT - 5.72, 0, HT - 5.72]);
  // Louvred precast architectural paddock cladding (flag=true -> brise-soleil louvers!) on lower & rear side bays + rear facade
  k.facade(facadeStyle(FACADE.PADDOCK_MODERN, 0, true), cladAlt, 42, 34, (seed + 7) & 255).occ(0.92);
  k.quadFacing([-ox, -skirtDrop, depth], [-ox, -skirtDrop, 0.0], [-ox, 5.72, 0.0], [-ox, 5.72, depth], [-1, 0, 0], [0, 0, depth, 0, depth, 5.72 + skirtDrop, 0, 5.72 + skirtDrop]);
  k.quadFacing([ox, -skirtDrop, 0.0], [ox, -skirtDrop, depth], [ox, 5.72, depth], [ox, 5.72, 0.0], [1, 0, 0], [0, 0, depth, 0, depth, 5.72 + skirtDrop, 0, 5.72 + skirtDrop]);
  k.quadFacing([-ox, 5.72, depth], [-ox, 5.72, 6.4], [-ox, HT, 6.4], [-ox, HT, depth], [-1, 0, 0], [0, 0, depth - 6.4, 0, depth - 6.4, HT - 5.72, 0, HT - 5.72]);
  k.quadFacing([ox, 5.72, 6.4], [ox, 5.72, depth], [ox, HT, depth], [ox, HT, 6.4], [1, 0, 0], [0, 0, depth - 6.4, 0, depth - 6.4, HT - 5.72, 0, HT - 5.72]);
  k.quadFacing([hw, -skirtDrop, oz], [-hw, -skirtDrop, oz], [-hw, HT, oz], [hw, HT, oz], [0, 0, 1], [0, 0, 10, 0, 10, HT + skirtDrop, 0, HT + skirtDrop]);

  // Continuous cantilevered roof wing, timber roof terrace & mechanical parapet matching pit_garage_bay
  k.roofing(2, roofCol, 0.26).occ(0.96);
  k.quadFacing([-hw, HT + 0.56, 2.02], [hw, HT + 0.56, 2.02], [hw, HT + 0.52, depth + 0.12], [-hw, HT + 0.52, depth + 0.12], [0, 1, 0]);
  k.wood([0.48, 0.36, 0.24], 0.52, 0.18).occ(0.98);
  k.quadFacing([-hw, HT + 0.57, -OV + 0.16], [hw, HT + 0.57, -OV + 0.16], [hw, HT + 0.57, 2.02], [-hw, HT + 0.57, 2.02], [0, 1, 0]);
  k.steel(fasciaCol, skin && skin.matteFascia > 0.5 ? 0.50 : 0.34, 0.08).occ(1.0);
  k.box(-hw, HT, -OV - 0.08, hw, HT + 0.58, -OV + 0.16, { r: 0 });
  k.steel(PAL.charcoal, 0.54, 0.08).occ(0.46);
  k.quadFacing([hw, HT, -OV + 0.16], [-hw, HT, -OV + 0.16], [-hw, HT, 0.04], [hw, HT, 0.04], [0, -1, 0]);
  if (k.mid) {
    k.bare(4, 0.32, PAL.alu).occ(0.95);
    k.bar([-hw + 0.10, HT + 1.58, -OV + 0.10], [hw - 0.10, HT + 1.58, -OV + 0.10], 0.055, 0.055, { r: 0 });
    k.glass(PAL.clearGlass, 0.30).occ(1.0);
    k.quadFacing([-hw + 0.10, HT + 0.60, -OV + 0.10], [hw - 0.10, HT + 0.60, -OV + 0.10], [hw - 0.10, HT + 1.54, -OV + 0.10], [-hw + 0.10, HT + 1.54, -OV + 0.10], [0, 0, -1]);
  }
  // End-bay rooftop stair bulkhead / mechanical parapet & HVAC unit (eliminates flat empty roof in heli!)
  k.steel(cladAlt, 0.44, 0.14).occ(0.98);
  k.box(-hw, HT, depth + 0.12, hw, HT + 0.84, depth + 0.42, { r: 0 });
  a.roofPlant(-hw + 0.8, 3.6, hw - 0.8, depth - 1.2, HT + 0.52, { units: 1 });

  return k;
}

// ---- Landmark Race Control, Timing & FIA Podium Tower (13.5 m wide x 14 m deep x 17.6 m + 8.5 m lattice broadcast mast)
function buildRaceControlTower(lod, seed = 109, skin = null) {
  const k = new PropKit(lod, seed);
  const a = new ArchKit(k);
  const hw = 6.75, D = 14.0, skirt = 3.0;
  const yPodium = 4.2, yMidTop = 13.6, yCtrlTop = 17.3;
  const baseCol   = skin ? skin.towerBase   : PAL.concrete;
  const shaftCol  = skin ? skin.towerShaft  : PAL.offWhite;
  const trimCol   = skin ? skin.trim        : PAL.steelLight;
  const trimBare  = skin ? skin.trimBareKind : 1;
  const bridgeCol = skin ? skin.towerBridge : PAL.graphite;
  const roofCol   = skin ? skin.towerRoof   : [0.30, 0.32, 0.35];
  const browGlow  = skin ? skin.nightGlow   : PAL.coolLight;
  const accentCol = skin ? skin.accent      : null;

  const podRuns = rectRuns(-hw, 0, hw, D);
  a.walls(podRuns, -skirt, [
    {
      h: skirt + yPodium,
      storey: 4.2,
      bay: 3.375,
      spec: (run) => ({
        style: facadeStyle(FACADE.PADDOCK_MODERN, 0, false),
        color: baseCol,
        grounded: true,
        seed: (seed + (run.cls === 'back' ? 1 : 9)) & 255,
      }),
    },
    {
      h: yMidTop - yPodium,
      storey: 3.13,
      bay: 2.7,
      spec: () => ({
        style: facadeStyle(FACADE.PADDOCK_MODERN, 0, true),
        color: shaftCol,
        grounded: false,
        seed: (seed + 23) & 255,
      }),
    },
  ]);

  // Architectural corner pilasters framing all four corners of the main tower shaft
  k.steel(trimCol, 0.36, 0.12).occ(0.96);
  for (const sx of [-1, 1]) {
    for (const sz of [0.16, D - 0.16]) {
      k.box(sx * (hw + 0.08) - 0.28, -skirt, sz - 0.28, sx * (hw + 0.08) + 0.28, yMidTop, sz + 0.28, { r: 0 });
    }
  }

  for (const ly of [yPodium, 7.35, 10.48, yMidTop]) {
    a.ledge(podRuns, ly - 0.22, ly + 0.14, 0.38, {
      lipColor: trimCol,
      topColor: baseCol,
      soffitColor: PAL.charcoal,
      underOcc: 0.45,
    });
  }

  // ---- Cantilevered FIA Podium Presentation Balcony (y = 5.45..8.50, projecting z = -2.55..0.0 over pit exit — clear above 4.5 m!)
  {
    const pw = 4.65, py = 5.76, pz = -2.55;
    // Cantilevered podium deck slab + brushed edge + motorsport accent hairline + soffit wash
    k.steel(bridgeCol, 0.34, 0.08).occ(0.98);
    k.box(-pw, py - 0.32, pz, pw, py, 0.06, { r: 0 });
    k.bare(trimBare, 0.28, trimCol).occ(0.98);
    k.box(-pw - 0.04, py - 0.06, pz - 0.04, pw + 0.04, py + 0.04, pz + 0.08, { r: 0 });
    k.paint(accentCol || TINT_PRIMARY, 0.30, 0.08).occ(1.0);
    k.quadFacing([-pw + 0.10, py - 0.24, pz - 0.018], [pw - 0.10, py - 0.24, pz - 0.018], [pw - 0.10, py - 0.12, pz - 0.018], [-pw + 0.10, py - 0.12, pz - 0.018], [0, 0, -1]);
    // Diagonal steel cantilever struts supporting the podium deck
    k.steel(PAL.steelMid, 0.38, 0.10).occ(0.90);
    for (const sx of [-3.6, -1.2, 1.2, 3.6]) {
      k.bar([sx, 4.35, -0.06], [sx, py - 0.28, pz + 0.35], 0.14, 0.16, { r: 0 });
    }
    // Warm recessed podium soffit downlight & overhead champagne broadcast keylight canopy bar
    k.emissive(PAL.warmLight, 3.8, CHANNEL.ALWAYS).occ(1.0);
    k.quadFacing([pw - 0.4, py - 0.338, pz + 0.45], [-pw + 0.4, py - 0.338, pz + 0.45], [-pw + 0.4, py - 0.338, pz + 0.72], [pw - 0.4, py - 0.338, pz + 0.72], [0, -1, 0]);
    if (k.mid) {
      // Sculpted 3-tier P1 / P2 / P3 winner's plinth + white ceremonial backdrop wall + overhead broadcast lighting hood
      k.paint(PAL.offWhite, 0.34, 0.08).occ(0.98);
      k.box(-3.8, py, -0.24, 3.8, py + 2.55, -0.02, { r: 0 });
      k.paint(TINT_PRIMARY, 0.30, 0.08).occ(1.0);
      k.quadFacing([-3.6, py + 2.12, -0.258], [3.6, py + 2.12, -0.258], [3.6, py + 2.40, -0.258], [-3.6, py + 2.40, -0.258], [0, 0, -1]);
      // 1st / 2nd / 3rd stepped podium blocks
      k.steel(PAL.graphite, 0.32, 0.08).occ(0.96);
      k.box(-0.78, py, -1.65, 0.78, py + 0.74, -0.58, { r: 0 });  // P1 center
      k.box(-2.38, py, -1.58, -0.86, py + 0.50, -0.62, { r: 0 }); // P2 left
      k.box(0.86, py, -1.58, 2.38, py + 0.36, -0.62, { r: 0 });   // P3 right
      k.paint(PAL.offWhite, 0.32, 0.06).occ(1.0);
      k.box(-0.72, py + 0.74, -1.60, 0.72, py + 0.80, -0.62, { r: 0 });
      k.box(-2.32, py + 0.50, -1.54, -0.92, py + 0.55, -0.66, { r: 0 });
      k.box(0.92, py + 0.36, -1.54, 2.32, py + 0.41, -0.66, { r: 0 });
      // Overhead cantilevered podium canopy + broadcast keylight bar
      k.steel(bridgeCol, 0.34, 0.08).occ(0.96);
      k.box(-pw + 0.15, py + 2.58, pz + 0.12, pw - 0.15, py + 2.84, 0.02, { r: 0 });
      k.emissive(PAL.coolLight, 4.6, CHANNEL.ALWAYS).occ(1.0);
      k.quadFacing([pw - 0.6, py + 2.562, pz + 0.38], [-pw + 0.6, py + 2.562, pz + 0.38], [-pw + 0.6, py + 2.562, pz + 0.70], [pw - 0.6, py + 2.562, pz + 0.70], [0, -1, 0]);
      // Glass podium front balustrade & flanking glass windscreens
      if (k.near) {
        railingRun(k, [[-pw + 0.12, py, -0.06], [-pw + 0.12, py, pz + 0.08], [pw - 0.12, py, pz + 0.08], [pw - 0.12, py, -0.06]], 1.08, {
          glass: true,
          glassColor: PAL.clearGlass,
          glassOpacity: 0.34,
          color: trimCol,
          postGap: 2.2,
        });
      } else {
        k.glass(PAL.clearGlass, 0.34).occ(1.0);
        k.quadFacing([-pw + 0.14, py + 0.06, pz + 0.08], [pw - 0.14, py + 0.06, pz + 0.08], [pw - 0.14, py + 1.06, pz + 0.08], [-pw + 0.14, py + 1.06, pz + 0.08], [0, 0, -1]);
      }
    }
  }

  // ---- Cantilevered Outward-Raked Panoramic Race Control Bridge (y = 13.6..17.3)
  const ctrlRuns = rectRuns(-hw - 0.80, -1.65, hw + 0.80, D + 0.45);
  a.ledge(ctrlRuns, yMidTop - 0.48, yMidTop + 0.14, 0.22, {
    lipColor: bridgeCol,
    topColor: bridgeCol,
    soffitColor: PAL.charcoal,
    underOcc: 0.40,
  });
  // Regional accent strip + glowing live timing ticker on the bridge cantilever apron (>= 22 mm proud of ledge front -1.87)
  k.paint(accentCol || TINT_PRIMARY, 0.30, 0.08).occ(1.0);
  k.quadFacing([-hw - 1.02, yMidTop - 0.44, -1.892], [hw + 1.02, yMidTop - 0.44, -1.892], [hw + 1.02, yMidTop - 0.32, -1.892], [-hw - 1.02, yMidTop - 0.32, -1.892], [0, 0, -1]);
  k.emissive(PAL.screenCyan, 3.2, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([-5.2, yMidTop - 0.26, -1.894], [5.2, yMidTop - 0.26, -1.894], [5.2, yMidTop - 0.02, -1.894], [-5.2, yMidTop - 0.02, -1.894], [0, 0, -1]);

  // 4 heavy diagonal structural steel knee-struts supporting the cantilevered Race Control bridge
  k.steel(skin ? skin.strut : PAL.steelMid, 0.36, 0.10).occ(0.88);
  for (const sx of [-hw + 0.4, -2.4, 2.4, hw - 0.4]) {
    k.bar([sx, yMidTop - 2.35, -0.08], [sx, yMidTop - 0.44, -1.65], 0.22, 0.22, { r: 0 });
  }

  // Outward-raked panoramic Race Control glazing (top tilted outward by 0.36m like real FIA bridges to cut track glare!)
  {
    const y0 = yMidTop + 0.14, y1 = yCtrlTop, rake = 0.36;
    const x0 = -hw - 0.80, x1 = hw + 0.80, z0 = -1.65, z1 = D + 0.45;
    const hBand = y1 - y0;
    const wF = x1 - x0, wS = z1 - z0;
    k.facade(facadeStyle(FACADE.RACE_CONTROL, 0, false), bridgeCol, 36, 24, (seed + 41) & 255).occ(0.96);
    // Front (-Z) outward-sloped panoramic glass wall
    k.quadFacing([x0, y0, z0], [x1, y0, z0], [x1 + rake, y1, z0 - rake], [x0 - rake, y1, z0 - rake], [0, -0.10, -0.995], [0, 0, wF, 0, wF, hBand, 0, hBand]);
    // Rear (+Z) glass wall
    k.quadFacing([x1, y0, z1], [x0, y0, z1], [x0 - rake * 0.5, y1, z1 + rake * 0.5], [x1 + rake * 0.5, y1, z1 + rake * 0.5], [0, -0.05, 0.998], [0, 0, wF, 0, wF, hBand, 0, hBand]);
    // Left (-X) & Right (+X) outward-sloped observation flanks
    k.quadFacing([x0, y0, z1], [x0, y0, z0], [x0 - rake, y1, z0 - rake], [x0 - rake * 0.5, y1, z1 + rake * 0.5], [-0.995, -0.10, 0], [0, 0, wS, 0, wS, hBand, 0, hBand]);
    k.quadFacing([x1, y0, z0], [x1, y0, z1], [x1 + rake * 0.5, y1, z1 + rake * 0.5], [x1 + rake, y1, z0 - rake], [0.995, -0.10, 0], [0, 0, wS, 0, wS, hBand, 0, hBand]);
    // Crisp 3D angled anodized steel window mullions framing the raked glass
    if (k.mid) {
      k.steel(PAL.charcoal, 0.34, 0.08).occ(0.95);
      const nM = k.near ? 6 : 4;
      for (let i = 0; i <= nM; i++) {
        const f = i / nM;
        const bx = x0 + f * wF, tx = (x0 - rake) + f * (wF + rake * 2);
        k.bar([bx, y0, z0 - 0.03], [tx, y1, z0 - rake - 0.03], 0.11, 0.12, { r: 0 });
      }
      for (const sx of [-1, 1]) {
        const bx = sx < 0 ? x0 : x1, tx = sx < 0 ? x0 - rake : x1 + rake;
        k.bar([bx, y0, z0 + 3.2], [tx, y1, z0 + 3.2], 0.11, 0.12, { r: 0 });
        k.bar([bx, y0, z0 + 8.6], [tx, y1, z0 + 8.6], 0.11, 0.12, { r: 0 });
      }
    }
  }

  // Deep overhanging aerodynamic sun-visor roof canopy + parapet + camera deck handrail
  const roofRuns = rectRuns(-hw - 1.55, -2.55, hw + 1.55, D + 1.05);
  a.ledge(roofRuns, yCtrlTop, yCtrlTop + 0.62, 0.10, {
    lipColor: skin ? skin.fascia : PAL.graphite,
    topColor: trimCol,
    soffitColor: PAL.charcoal,
    underOcc: 0.42,
  });
  a.parapet(roofRuns, yCtrlTop + 0.636, 0.44, {
    roofKind: 2,
    roofColor: roofCol,
    color: trimCol,
  });
  // Regional architectural visor accent atop the front Race Control brow (strictly in front of lattice mast at z = 2.6!)
  if (skin) {
    const rw = hw + 1.62;
    const by = yCtrlTop + 0.62;
    if (skin.roofStyle === 'tensile') {
      // Sculpted ivory-white arched Arabian shade hood + champagne-gold front lip
      k.fabric(skin.canopy, 0, 0).occ(0.98);
      k.quadFacing([-rw, by + 0.56, -2.65], [0, by + 1.38, -2.05], [0, by + 1.02, -0.35], [-rw, by + 0.46, -0.45], [-0.12, 0.96, -0.22]);
      k.quadFacing([0, by + 1.38, -2.05], [rw, by + 0.56, -2.65], [rw, by + 0.46, -0.45], [0, by + 1.02, -0.35], [0.12, 0.96, -0.22]);
      k.bare(3, 0.28, skin.trim).occ(0.98);
      k.bar([-rw, by + 0.54, -2.66], [0, by + 1.36, -2.06], 0.14, 0.14, { r: 0 });
      k.bar([0, by + 1.36, -2.06], [rw, by + 0.54, -2.66], 0.14, 0.14, { r: 0 });
    } else if (skin.roofStyle === 'mansard') {
      // Classic pitched standing-seam zinc-slate front mansard brow + bronze cornice coping
      k.roofing(1, skin.canopy, 0.20).occ(0.96);
      k.quadFacing([-rw, by + 0.42, -2.58], [rw, by + 0.42, -2.58], [rw - 0.65, by + 1.48, -0.65], [-rw + 0.65, by + 1.48, -0.65], [0, 0.86, -0.51]);
      k.bare(3, 0.34, skin.trim).occ(0.96);
      k.box(-rw + 0.62, by + 1.44, -0.76, rw - 0.62, by + 1.58, -0.54, { r: 0 });
    } else if (skin.roofStyle === 'wave') {
      // Sculpted pearl-white curved coastal brow + glowing cyan-aqua cornice hairline
      k.paint(skin.canopy, 0.26, 0.06).occ(0.99);
      k.quadFacing([-rw - 0.18, by + 0.58, -2.85], [rw + 0.18, by + 0.58, -2.85], [rw, by + 1.18, -1.45], [-rw, by + 1.18, -1.45], [0, 0.92, -0.39]);
      k.quadFacing([-rw, by + 1.18, -1.45], [rw, by + 1.18, -1.45], [rw - 0.10, by + 0.54, -0.25], [-rw + 0.10, by + 0.54, -0.25], [0, 0.88, 0.47]);
      k.emissive(skin.nightGlow, 3.2, CHANNEL.NIGHT).occ(1.0);
      k.quadFacing([-rw, by + 0.44, -2.74], [rw, by + 0.44, -2.74], [rw, by + 0.56, -2.74], [-rw, by + 0.56, -2.74], [0, 0, -1]);
    } else {
      // Sleek upswept modern titanium aero visor lip
      k.steel(skin.canopy, 0.28, 0.08).occ(0.98);
      k.quadFacing([-rw - 0.14, by + 0.82, -2.88], [rw + 0.14, by + 0.82, -2.88], [rw, by + 0.44, -0.55], [-rw, by + 0.44, -0.55], [0, 0.98, -0.16]);
    }
  }
  // Downlight wash under the Race Control brow (-Z)
  k.emissive(browGlow, 3.0, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([hw + 0.6, yCtrlTop - 0.02, -2.28], [-hw - 0.6, yCtrlTop - 0.02, -2.28], [-hw - 0.6, yCtrlTop - 0.02, -2.08], [hw + 0.6, yCtrlTop - 0.02, -2.08], [0, -1, 0]);

  if (k.near) {
    // Vertical architectural brise-soleil fins & horizontal sunshades on mid-tower shaft
    k.steel(skin ? skin.strut : PAL.steelMid, 0.38, 0.12).occ(0.92);
    for (let x = -hw + 1.35; x <= hw - 1.34; x += 2.7) {
      k.box(x - 0.06, 8.6, -0.44, x + 0.06, yMidTop - 0.22, -0.02, { r: 0 });
    }
    k.bare(trimBare, 0.36, trimCol).occ(0.94);
    for (const fy of [9.55, 12.65]) {
      k.box(-hw + 0.3, fy, -0.52, hw - 0.3, fy + 0.09, -0.04, { r: 0 });
    }
    // Side shaft architectural louver fins
    for (const sx of [-1, 1]) {
      const fx = sx * (hw + 0.24);
      for (const fz of [2.5, 5.5, 8.5, 11.5]) {
        k.box(fx - 0.16, yPodium + 0.2, fz - 0.06, fx + 0.16, yMidTop - 0.2, fz + 0.06, { r: 0 });
      }
    }
    // Camera-deck perimeter stainless safety rail atop Race Control roof
    railingRun(k, [[-hw - 0.9, yCtrlTop + 1.04, -1.85], [hw + 0.9, yCtrlTop + 1.04, -1.85]], 0.95, {
      glass: false,
      color: PAL.alu,
      postGap: 3.0,
    });
  }

  // ---- Rooftop Louvered Mechanical Penthouse + Real 3D Tapered Triangular Steel Lattice Broadcast Tower
  const rY = yCtrlTop + 0.64;
  // Mechanical enclosure screen hiding rear HVAC plant
  k.steel(PAL.steelMid, 0.44, 0.16).occ(0.94);
  k.box(-hw + 1.2, rY, 6.2, hw - 1.2, rY + 1.85, 12.0, { r: 0, capA: false });
  k.steel(PAL.graphite, 0.38, 0.12).occ(0.96);
  k.box(-hw + 1.05, rY + 1.852, 6.05, hw - 1.05, rY + 2.02, 12.15, { r: 0, capA: false });
  a.roofPlant(-hw + 1.4, 6.5, hw - 1.4, 11.8, rY + 2.02, { units: k.near ? 2 : 1, mast: false });

  // Tapered 3-leg steel lattice comms/broadcast tower (y = rY .. rY + 8.6m) with dish deck & twin red beacons
  {
    const mx = 0, mz = 2.6, mh = 8.6, rBot = 1.15, rTop = 0.28;
    const legPt = (i, frac) => {
      const ang = (i / 3) * Math.PI * 2 - Math.PI / 2;
      const rad = rBot + (rTop - rBot) * frac;
      return [mx + Math.cos(ang) * rad, rY + mh * frac, mz + Math.sin(ang) * rad];
    };
    k.steel(PAL.offWhite, 0.36, 0.12).occ(0.98);
    // Concrete/steel mast base plinth
    k.box(mx - 1.35, rY, mz - 1.35, mx + 1.35, rY + 0.42, mz + 1.35, { r: 0, capA: false });
    for (let i = 0; i < 3; i++) {
      k.bar(legPt(i, 0), legPt(i, 1), 0.11, 0.11, { r: 0 });
    }
    // Lattice horizontal rings & diagonal cross-bracing bays (ring bars trimmed 60 mm inside legs so corners never overlap!)
    const bays = k.near ? 5 : k.mid ? 3 : 2;
    k.bare(1, 0.36, PAL.alu).occ(0.95);
    for (let b = 1; b <= bays; b++) {
      const f0 = (b - 1) / bays, f1 = b / bays;
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        const pA = legPt(i, f1), pB = legPt(j, f1);
        const dx = pB[0] - pA[0], dz = pB[2] - pA[2], len = Math.hypot(dx, dz) || 1;
        const trim = Math.min(0.065, len * 0.22);
        k.bar(
          [pA[0] + (dx / len) * trim, pA[1], pA[2] + (dz / len) * trim],
          [pB[0] - (dx / len) * trim, pB[1], pB[2] - (dz / len) * trim],
          0.055, 0.055, { r: 0 },
        );
        if (k.mid) {
          k.bar(legPt(i, f0), legPt(j, f1), 0.045, 0.045, { r: 0 });
        }
      }
    }
    // Mid-height broadcast microwave transceiver dish ring + twin parabolic dishes (y = rY + 5.2m)
    const platY = rY + mh * 0.58;
    k.steel(PAL.graphite, 0.36, 0.10).occ(0.96);
    k.cyl([mx, platY, mz], [mx, platY + 0.16, mz], 1.15, 1.15, k.n(10, 6), { capA: true, capB: true });
    if (k.mid) {
      k.paint(PAL.offWhite, 0.32, 0.08).occ(0.98);
      for (const sx of [-1.05, 1.05]) {
        k.cyl([mx + sx, platY + 0.55, mz - 0.10], [mx + sx, platY + 0.55, mz - 0.48], 0.48, 0.18, k.n(10, 6), { capA: true, capB: true });
      }
    }
    // Top pinnacle timing dipole mast + twin red aviation obstruction beacons
    k.steel(PAL.white, 0.36, 0.10).occ(1.0);
    k.cyl([mx, rY + mh, mz], [mx, rY + mh + 2.4, mz], 0.07, 0.025, k.n(6, 4), { capB: true });
    k.emissive([1.0, 0.14, 0.08], 16, CHANNEL.BEACON).occ(1.0);
    k.ellipsoid([mx, rY + mh + 2.52, mz], 0.14, 0.18, 0.14, k.n(8, 4), k.n(5, 3));
  }

  return k;
}

// ---- Slim Elevated Team Pit-Wall Command Stand (4.6 m long x 0.275 m base outer face x 2.52 m tall)
// Placed at e.pitWallD + sg * 0.02 (pit-lane side of catch fence & concrete wall -> world |d| in [hw+1.52, hw+1.795]).
// Lower cladding sits cleanly outside pit_wall_2m (+0.245..+0.275, >= 25 mm clear of wall face, strictly inside +0.28 foot collider),
// desk & upper structure start at z >= 0.085..0.115 (clear of pit_fence_3m base/gussets/posts) and strictly <= hw + 1.80 m at car height.
function buildPitWallStand(lod, seed = 149) {
  const k = new PropKit(lod, seed);
  const hw = 2.30;
  const dIn = 0.245; // >= 25 mm clear of pit_wall_2m sloped face (<= 0.22 in stand coords)
  const dMax = 0.275; // strictly inside pit_wall_2m foot (+0.28) and <= hw + 1.80 m
  const cH = 2.36;   // cantilevered roof canopy starts cleanly above car height (y = 2.36..2.50 m)
  const m = k.mark();

  // Lower pit-lane cladding split into non-overlapping horizontal livery bands (zero coplanar faces with wall or self!)
  k.steel(PAL.graphite, 0.34, 0.10).occ(0.92);
  k.box(-hw, 0.24, dIn, hw, 0.44, dMax, { r: 0 });
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(0.98);
  k.box(-hw, 0.44, dIn, hw, 0.88, dMax, { r: 0 });
  if (k.mid) {
    k.paint(TINT_SECONDARY, 0.28, 0.06).occ(1.0);
    k.box(-hw, 0.88, dIn, hw, 0.98, dMax, { r: 0 });
  } else {
    k.steel(PAL.graphite, 0.34, 0.10).occ(0.92);
    k.box(-hw, 0.88, dIn, hw, 0.98, dMax, { r: 0 });
  }
  k.steel(PAL.graphite, 0.34, 0.10).occ(0.92);
  k.box(-hw, 0.98, dIn, hw, 1.13, dMax, { r: 0 });

  // Carbon desk console capping pit-lane side of wall (y = 1.13..1.24, clears wall top 1.106 & fence base z <= 0.10)
  k.steel(PAL.charcoal, 0.30, 0.08).occ(0.96);
  k.box(-hw - 0.02, 1.13, 0.115, hw + 0.02, 1.24, dMax, { r: 0 });
  // Sculpted end cheeks split cleanly in Y (clear of fence gussets/posts z <= 0.060; zero overlapping paint boxes!)
  for (const sx of [-1, 1]) {
    const x0 = sx < 0 ? -hw : hw - 0.10, x1 = sx < 0 ? -hw + 0.10 : hw;
    k.steel(PAL.graphite, 0.34, 0.08).occ(0.94);
    k.box(x0, 1.24, 0.085, x1, 1.40, dMax - 0.005, { r: 0 });
    if (k.near) {
      k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
    }
    k.box(x0, 1.40, 0.085, x1, 2.20, dMax - 0.005, { r: 0 });
    k.steel(PAL.graphite, 0.34, 0.08).occ(0.94);
    k.box(x0, 2.20, 0.085, x1, cH, dMax - 0.005, { r: 0 });
  }

  // Enclosed carbon telemetry monitor hood (y = 1.56..2.14, z = 0.105..0.250 — recessed 22 mm behind screens & clear of fence!)
  k.steel(PAL.graphite, 0.34, 0.08).occ(0.92);
  k.box(-hw + 0.12, 1.56, 0.105, hw - 0.12, 2.14, 0.250, { r: 0 });
  // Crisp team livery stripe on the track-facing back of the monitor hood (non-overlapping z = 0.085..0.105, clear of fence!)
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(0.98);
  k.box(-hw + 0.14, 1.66, 0.085, hw - 0.14, 2.02, 0.105, { r: 0 });

  // 5 glowing live-timing telemetry screens facing pit lane (+Z at z = 0.272, 22 mm proud of hood front 0.250!)
  if (k.mid) {
    const nScr = k.near ? 5 : 3;
    const span = hw * 2 - 0.44;
    const cellW = span / nScr;
    for (let i = 0; i < nScr; i++) {
      const mx0 = -hw + 0.22 + i * cellW + 0.04;
      const mx1 = mx0 + cellW - 0.08;
      const col = i % 3 === 0 ? PAL.screenCyan : i % 3 === 1 ? PAL.screenBlue : [0.22, 0.88, 0.46];
      k.emissive(col, 3.2, CHANNEL.ALWAYS).occ(1.0);
      k.quadFacing([mx0, 1.62, 0.272], [mx1, 1.62, 0.272], [mx1, 2.06, 0.272], [mx0, 2.06, 0.272], [0, 0, 1]);
    }
  }
  // Compact strategy keyboard consoles along the desk (cleanly above desk y = 1.24 & inside cheeks)
  if (k.near) {
    for (let i = 0; i < 4; i++) {
      const sx = -hw + 0.62 + i * 1.12;
      k.plastic(PAL.charcoal, 0.40, 0.14).occ(0.88);
      k.box(sx - 0.22, 1.24, 0.125, sx + 0.22, 1.35, 0.260, { r: 0 });
    }
  }

  // High cantilevered aerodynamic carbon wing canopy (y = 2.36..2.50, z = 0.105..0.855, strictly clear of fence posts!)
  k.steel(PAL.graphite, 0.32, 0.08).occ(0.98);
  k.box(-hw - 0.10, cH, 0.105, hw + 0.10, cH + 0.14, 0.855, { r: 0 });
  // Bold team primary canopy nose trim bands (non-overlapping front/rear edges, >= 20 mm thick)
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(1.0);
  k.box(-hw - 0.10, cH + 0.015, 0.085, hw + 0.10, cH + 0.125, 0.105, { r: 0 });
  k.box(-hw - 0.10, cH + 0.015, 0.855, hw + 0.10, cH + 0.125, 0.880, { r: 0 });
  // Downward desk LED strip 22 mm under the high canopy (-Y) illuminating the pit wall stand at night
  k.emissive(PAL.coolLight, 4.0, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([hw - 0.25, cH - 0.022, 0.30], [-hw + 0.25, cH - 0.022, 0.30], [-hw + 0.25, cH - 0.022, 0.52], [hw - 0.25, cH - 0.022, 0.52], [0, -1, 0]);
  // Twin telemetry whip aerials & smoked glass side wind-deflectors (inside cheeks, 25 mm clear of inner cheek faces)
  if (k.near) {
    k.bare(4, 0.28, PAL.alu).occ(0.95);
    for (const ax of [-hw + 0.35, hw - 0.35]) {
      k.cyl([ax, cH + 0.14, 0.22], [ax, cH + 0.62, 0.22], 0.016, 0.010, 5, { capB: true });
    }
    k.glass(PAL.clearGlass, 0.36).occ(0.95);
    k.quadFacing([-hw + 0.125, 1.26, 0.11], [-hw + 0.125, 1.26, 0.26], [-hw + 0.125, cH - 0.02, 0.26], [-hw + 0.125, cH - 0.02, 0.11], [-1, 0, 0]);
    k.quadFacing([hw - 0.125, 1.26, 0.26], [hw - 0.125, 1.26, 0.11], [hw - 0.125, cH - 0.02, 0.11], [hw - 0.125, cH - 0.02, 0.26], [1, 0, 0]);
  }

  k.ground(m, 0.45, 0.30, 0);
  return k;
}

// ---- Wall-Cantilevered Overhead F1 Pit-Stop Boom Gantry (centered at x = 0 directly over pit box!)
// Zero vertical pole obstructing the garage doorway: structurally bolted to garage lintel/mezzanine
// at y = 3.92..5.45 m, z = 0, cantilevering out over the working lane to z = -5.45 m at y = 4.04..4.28 m.
// Underside clearance strictly >= 2.95 m everywhere!
// fwdSign = +1 when local +X points in driving direction (sg < 0, side=R); -1 when -X points forward (sg > 0, side=L).
function buildPitStopGantry(lod, seed = 163, fwdSign = 1) {
  const k = new PropKit(lod, seed);
  const h = 4.14;
  const reach = 5.42;
  const boxZ = -3.25; // exact pit box centerline relative to garage wall z = 0

  // Heavy structural steel lintel/mezzanine wall-mount bracket (y = 3.92..5.52, z = -0.06..0.16)
  k.steel(PAL.graphite, 0.36, 0.10).occ(0.92);
  k.box(-0.34, 3.94, -0.08, 0.34, 4.50, 0.14, { r: 0 });
  if (k.mid) {
    // Upper tension tie-rod anchor plate & twin diagonal steel tension rods to boom (land cleanly inside ±0.16 boom top)
    k.box(-0.24, 5.26, -0.06, 0.24, 5.56, 0.12, { r: 0 });
    for (const sx of [-0.09, 0.09]) {
      k.cyl([sx, 5.40, -0.06], [sx, h + 0.152, -reach * 0.62], 0.026, 0.026, 5);
    }
  }

  // Main overhead cantilevered carbon/aluminium spine boom extending from garage lintel over pit box
  // Outer tip pulled back 10 mm (-reach + 0.010) so tip lens at -reach - 0.008 is 18 mm proud; top at h + 0.152 clears highlight!
  k.steel(PAL.graphite, 0.34, 0.08).occ(0.92);
  k.box(-0.16, h - 0.12, -reach + 0.010, 0.16, h + 0.152, -0.04, { r: 0 });
  // Bold team-primary aerodynamic side fairings & secondary highlight (non-overlapping Y bands, 22 mm proud of spine!)
  k.paint(TINT_PRIMARY, 0.30, 0.08).occ(0.98);
  k.box(-0.182, h - 0.06, -reach + 0.10, 0.182, h + 0.082, -0.30, { r: 0 });
  if (k.mid) {
    k.paint(TINT_SECONDARY, 0.28, 0.06).occ(1.0);
    k.box(-0.182, h + 0.088, -reach + 0.18, 0.182, h + 0.132, -0.40, { r: 0 });
  }

  // Transverse overhead wheel-gun cross-booms centered over front (+1.70 m) & rear (-1.70 m) car axles
  if (k.mid) {
    k.steel(PAL.graphite, 0.36, 0.08).occ(0.90);
    // Longitudinal lateral carrier bar along x = -2.15..+2.35 at boxZ (-3.25)
    k.box(-2.15, h - 0.10, boxZ - 0.10, 2.35, h + 0.068, boxZ + 0.10, { r: 0 });
    // Twin wheel-gun swing arms centered over inner (z = -2.37) and outer (z = -4.13) wheel tracks (+/-0.88 m from boxZ)
    k.box(-1.85, h - 0.08, boxZ + 0.80, 1.85, h + 0.04, boxZ + 0.96, { r: 0 });
    k.box(-1.85, h - 0.08, boxZ - 0.96, 1.85, h + 0.04, boxZ - 0.80, { r: 0 });
    // Team trim on cross-beam (22 mm proud of ±0.10 carrier bar, split clear of spine boom!)
    k.paint(TINT_PRIMARY, 0.32, 0.08).occ(0.98);
    k.box(-2.10, h - 0.04, boxZ - 0.122, -0.20, h + 0.04, boxZ + 0.122, { r: 0 });
    k.box(0.20, h - 0.04, boxZ - 0.122, 2.30, h + 0.04, boxZ + 0.122, { r: 0 });
  }

  // High-output downward pit-box work LED banks along main boom & cross-boom (-Y, >= 25 mm below soffits!)
  k.emissive(PAL.coolLight, 5.6, CHANNEL.ALWAYS).occ(1.0);
  k.quadFacing([-0.10, h - 0.145, -reach + 0.32], [0.10, h - 0.145, -reach + 0.32], [0.10, h - 0.145, -1.25], [-0.10, h - 0.145, -1.25], [0, -1, 0]);
  if (k.mid) {
    k.quadFacing([-2.00, h - 0.125, boxZ - 0.06], [-0.20, h - 0.125, boxZ - 0.06], [-0.20, h - 0.125, boxZ + 0.06], [-2.00, h - 0.125, boxZ + 0.06], [0, -1, 0]);
    k.quadFacing([0.20, h - 0.125, boxZ - 0.06], [2.15, h - 0.125, boxZ - 0.06], [2.15, h - 0.125, boxZ + 0.06], [0.20, h - 0.125, boxZ + 0.06], [0, -1, 0]);
  }

  // 4 Overhead pneumatic airline reels & coiled flexible air-line drops aligned to js/car.js axles (+/-1.70 m)
  if (k.near) {
    const axleXs = [fwdSign * 1.70, -fwdSign * 1.70];
    const wheelZs = [boxZ + 0.88, boxZ - 0.88];
    for (const ax of axleXs) {
      for (const wz of wheelZs) {
        // Brushed aluminium overhead swivel reel drum
        k.bare(4, 0.30, PAL.alu).occ(0.92);
        k.cyl([ax, h - 0.18, wz - 0.07], [ax, h - 0.18, wz + 0.07], 0.11, 0.11, 6, { capA: true, capB: true });
        // Coiled dark pneumatic air hose hanging cleanly down to y = 2.98 m (well above car height!)
        k.rubber(PAL.rubber, 0.72, 0).occ(0.84);
        k.cyl([ax, h - 0.24, wz], [ax, 3.04, wz], 0.026, 0.022, 5, { capB: true });
        // Bright anodized quick-coupler nozzle cap at hose tip
        k.paint(TINT_SECONDARY, 0.30, 0.08).occ(0.98);
        k.cyl([ax, 2.96, wz], [ax, 3.06, wz], 0.036, 0.030, 5, { capA: true });
      }
    }
  }

  // Hooded Overhead Driver Stop / Release Traffic Light Pod positioned ahead of driver's cockpit eye line!
  // Centered laterally over pit box (z = -3.25), forward at x = fwdSign * 2.25 m, underside at y = 3.16 m (>= 2.8 m!).
  const lx = fwdSign * 2.25;
  const ly0 = 3.18, ly1 = 3.68;
  // Vertical suspension strut from cross-boom down to light pod
  k.steel(PAL.graphite, 0.34, 0.08).occ(0.90);
  k.box(lx - 0.045, ly1, boxZ - 0.045, lx + 0.045, h - 0.06, boxZ + 0.045, { r: 0 });
  // Matte-carbon traffic light housing (driver-facing front recessed 14 mm behind smoked lenses!) + non-overlapping sun-visor hood
  const boxMinX = fwdSign > 0 ? lx - 0.106 : lx - 0.12;
  const boxMaxX = fwdSign > 0 ? lx + 0.12 : lx + 0.106;
  k.box(boxMinX, ly0, boxZ - 0.22, boxMaxX, ly1, boxZ + 0.22, { r: 0 });
  if (k.mid) {
    const hx0 = fwdSign > 0 ? lx - 0.28 : lx + 0.112;
    const hx1 = fwdSign > 0 ? lx - 0.112 : lx + 0.28;
    // Top visor brow + non-overlapping side sun blinkers (strictly outside housing Y/Z bounds)
    k.box(hx0, ly1 + 0.002, boxZ - 0.24, hx1, ly1 + 0.036, boxZ + 0.24, { r: 0 });
    k.box(hx0, ly0, boxZ - 0.242, hx1, ly1, boxZ - 0.222, { r: 0 });
    k.box(hx0, ly0, boxZ + 0.222, hx1, ly1, boxZ + 0.242, { r: 0 });
  }
  // Dark smoked-glass recessed lens bezels facing approaching driver (-fwdSign along X, 16 mm proud of housing!).
  // Live 3-aspect stop/hold/go LED illumination is driven dynamically per pit box by js/race/pitcrew.js
  // (at faceX - fwdSign * 0.008) so idle boxes stay unlit and release lights flip RED -> AMBER -> GREEN cleanly!
  const faceX = lx - fwdSign * 0.122;
  const fn = [-fwdSign, 0, 0];
  const lensSlots = [
    [ly0 + 0.34, ly0 + 0.45],
    [ly0 + 0.19, ly0 + 0.30],
    [ly0 + 0.04, ly0 + 0.15],
  ];
  k.plastic([0.05, 0.055, 0.068], 0.18, 0.08).occ(0.85);
  for (const [yA, yB] of lensSlots) {
    k.quadFacing([faceX, yA, boxZ - 0.14], [faceX, yA, boxZ + 0.14], [faceX, yB, boxZ + 0.14], [faceX, yB, boxZ - 0.14], fn);
  }
  // Smoked lens window at outer tip of main boom facing pit lane (-Z, 18 mm proud of -reach + 0.010); illuminated by pitcrew.js when active
  k.plastic([0.06, 0.07, 0.08], 0.20, 0.08).occ(0.86);
  k.quadFacing([-0.12, h - 0.08, -reach - 0.008], [0.12, h - 0.08, -reach - 0.008], [0.12, h + 0.08, -reach - 0.008], [-0.12, h + 0.08, -reach - 0.008], [0, 0, -1]);

  return k;
}

// ---- Helper: crisp 3D geometric 7-segment digit strokes for brand-free pit speed limit boards ("80" / "60")
const DIGIT_SEGS = {
  '0': ['a', 'b', 'mr', 'c', 'd', 'e', 'ml', 'f'],
  '6': ['a', 'c', 'd', 'e', 'f', 'g'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
};

function addBoardDigit(k, ch, cx, cy, zFace, w, h, t) {
  // Viewed from -Z looking toward +Z: viewer's LEFT is +X and viewer's RIGHT is -X!
  // Vertical strokes (f, e, b, c) sit strictly between horizontal bars (a, g, d) so zero corners overlap!
  const segs = DIGIT_SEGS[ch] || [];
  const hw = w * 0.5, hh = h * 0.5, ht = t * 0.5;
  for (const s of segs) {
    if (s === 'a') k.quadFacing([cx - hw, cy + hh - t, zFace], [cx + hw, cy + hh - t, zFace], [cx + hw, cy + hh, zFace], [cx - hw, cy + hh, zFace], [0, 0, -1]);
    else if (s === 'd') k.quadFacing([cx - hw, cy - hh, zFace], [cx + hw, cy - hh, zFace], [cx + hw, cy - hh + t, zFace], [cx - hw, cy - hh + t, zFace], [0, 0, -1]);
    else if (s === 'g') k.quadFacing([cx - hw, cy - ht, zFace], [cx + hw, cy - ht, zFace], [cx + hw, cy + ht, zFace], [cx - hw, cy + ht, zFace], [0, 0, -1]);
    else if (s === 'f') k.quadFacing([cx + hw - t, cy + ht, zFace], [cx + hw, cy + ht, zFace], [cx + hw, cy + hh - t, zFace], [cx + hw - t, cy + hh - t, zFace], [0, 0, -1]);
    else if (s === 'e') k.quadFacing([cx + hw - t, cy - hh + t, zFace], [cx + hw, cy - hh + t, zFace], [cx + hw, cy - ht, zFace], [cx + hw - t, cy - ht, zFace], [0, 0, -1]);
    else if (s === 'b') k.quadFacing([cx - hw, cy + ht, zFace], [cx - hw + t, cy + ht, zFace], [cx - hw + t, cy + hh - t, zFace], [cx - hw, cy + hh - t, zFace], [0, 0, -1]);
    else if (s === 'c') k.quadFacing([cx - hw, cy - hh + t, zFace], [cx - hw + t, cy - hh + t, zFace], [cx - hw + t, cy - ht, zFace], [cx - hw, cy - ht, zFace], [0, 0, -1]);
    else if (s === 'ml') k.quadFacing([cx + hw - t, cy - ht, zFace], [cx + hw, cy - ht, zFace], [cx + hw, cy + ht, zFace], [cx + hw - t, cy + ht, zFace], [0, 0, -1]);
    else if (s === 'mr') k.quadFacing([cx - hw, cy - ht, zFace], [cx - hw + t, cy - ht, zFace], [cx - hw + t, cy + ht, zFace], [cx - hw, cy + ht, zFace], [0, 0, -1]);
  }
}

// ---- Pit Entry / Exit Speed-Limit Boards (local -Z faces oncoming traffic!)
// Compact 0.72 m x 0.72 m motorsport sign mounted on twin galvanized steel posts (y = -0.30..2.42 m, depth <= 0.14 m).
function buildPitSpeedBoard(lod, seed, text) {
  const k = new PropKit(lod, seed);
  const cy = 1.98;
  const rOut = 0.36;

  // Galvanized twin pedestal posts extending to y = -0.30 (grounded on sloped pit entries/exits) + steel base flanges (top y = 0.044 clears track:paint!)
  k.bare(2, 0.36, PAL.galv).occ(0.90);
  if (k.near) {
    k.box(-0.22, -0.02, -0.06, -0.10, 0.044, 0.06, { r: 0, capA: false });
    k.box(0.10, -0.02, -0.06, 0.22, 0.044, 0.06, { r: 0, capA: false });
  }
  k.cyl([-0.16, -0.30, 0], [-0.16, cy + 0.20, 0], 0.026, 0.024, k.n(6, 4), { capB: true });
  k.cyl([0.16, -0.30, 0], [0.16, cy + 0.20, 0], 0.026, 0.024, k.n(6, 4), { capB: true });

  // Matte-dark backing plate (front face recessed to z = -0.010 so sign face at -0.024 is 14 mm proud!)
  k.steel(PAL.graphite, 0.42, 0.10).occ(0.92);
  k.box(-rOut, cy - rOut, -0.010, rOut, cy + rOut, 0.04, { r: 0 });
  if (text === 'END') {
    // End-of-speed-limit white board (14 mm proud of backing) + 4 diagonal de-restriction stripes (14 mm proud of white!)
    k.paint(PAL.white, 0.36, 0.06).occ(1.0);
    k.quadFacing([-rOut + 0.032, cy - rOut + 0.032, -0.024], [rOut - 0.032, cy - rOut + 0.032, -0.024], [rOut - 0.032, cy + rOut - 0.032, -0.024], [-rOut + 0.032, cy + rOut - 0.032, -0.024], [0, 0, -1]);
    k.steel(PAL.graphite, 0.44, 0.08).occ(0.96);
    for (const off of [-0.14, -0.046, 0.046, 0.14]) {
      const a0 = Math.max(-0.26, -0.26 + off), a1 = Math.min(0.26, 0.26 + off);
      k.quadFacing([a0 - 0.020, cy - 0.25, -0.038], [a0 + 0.020, cy - 0.25, -0.038], [a1 + 0.020, cy + 0.25, -0.038], [a1 - 0.020, cy + 0.25, -0.038], [0, 0, -1]);
    }
  } else {
    // Safety-red perimeter frame (4 non-overlapping miter strips) + white reflective center on same z = -0.024 (14 mm proud of backing!)
    const rF = rOut - 0.016, rIn = rOut - 0.082;
    k.paint(PAL.redAccent, 0.30, 0.06).occ(1.0);
    k.quadFacing([-rF, cy + rIn, -0.024], [rF, cy + rIn, -0.024], [rF, cy + rF, -0.024], [-rF, cy + rF, -0.024], [0, 0, -1]);
    k.quadFacing([-rF, cy - rF, -0.024], [rF, cy - rF, -0.024], [rF, cy - rIn, -0.024], [-rF, cy - rIn, -0.024], [0, 0, -1]);
    k.quadFacing([-rF, cy - rIn, -0.024], [-rIn, cy - rIn, -0.024], [-rIn, cy + rIn, -0.024], [-rF, cy + rIn, -0.024], [0, 0, -1]);
    k.quadFacing([rIn, cy - rIn, -0.024], [rF, cy - rIn, -0.024], [rF, cy + rIn, -0.024], [rIn, cy + rIn, -0.024], [0, 0, -1]);
    k.paint(PAL.white, 0.34, 0.05).occ(1.0);
    k.quadFacing([-rIn, cy - rIn, -0.024], [rIn, cy - rIn, -0.024], [rIn, cy + rIn, -0.024], [-rIn, cy + rIn, -0.024], [0, 0, -1]);
    // Crisp black digits 14 mm proud of white center (-0.038 vs -0.024!)
    k.steel([0.04, 0.04, 0.045], 0.48, 0.05).occ(1.0);
    addBoardDigit(k, text[0], 0.12, cy, -0.038, 0.17, 0.33, 0.044);
    addBoardDigit(k, text[1], -0.12, cy, -0.038, 0.17, 0.33, 0.044);
  }

  // Night illuminator LED brow over sign board (emissive quad 14 mm below brow bottom!)
  if (k.mid) {
    k.steel(PAL.graphite, 0.36, 0.08).occ(0.92);
    k.box(-0.27, cy + rOut + 0.024, -0.20, 0.27, cy + rOut + 0.084, 0.02, { r: 0 });
    k.emissive(PAL.coolLight, 4.0, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([-0.22, cy + rOut + 0.010, -0.16], [0.22, cy + rOut + 0.010, -0.16], [0.22, cy + rOut + 0.010, -0.05], [-0.22, cy + rOut + 0.010, -0.05], [0, -1, 0]);
  }
  return k;
}

// ---- Pit Exit Signal Light Post (local -Z faces oncoming pit-exit traffic!)
// Placed strictly outside the driving lane (on pit wall or outer pit shoulder), mast rises cleanly to y = 3.82 m
// with a sculpted matte-dark hooded 3-aspect motorsport LED signal pod (blue exit caution, red standby, green open).
function buildPitExitLight(lod, seed = 179) {
  const k = new PropKit(lod, seed);
  const m = k.mark();
  const housingDk = [0.065, 0.070, 0.080];
  const hoodDk = [0.045, 0.048, 0.055];

  // Grounded bolted base flange + gusset collar + tapered galvanized structural signal mast (y = -0.30..3.74)
  k.bare(2, 0.40, PAL.galv).occ(0.90);
  if (k.near) {
    // Non-overlapping 3-segment mast with flush mid-mast FIA yellow safety band (zero radial sleeve overlap!)
    k.cyl([0, -0.30, 0.05], [0, 1.98, 0.05], 0.072, 0.062, 7);
    k.paint(PAL.yellowSafety, 0.44, 0.12).occ(0.92);
    k.cyl([0, 1.98, 0.05], [0, 2.16, 0.05], 0.064, 0.063, 7);
    k.bare(2, 0.40, PAL.galv).occ(0.90);
    k.cyl([0, 2.16, 0.05], [0, 3.74, 0.05], 0.061, 0.054, 7, { capB: true });
  } else {
    k.cyl([0, -0.30, 0.05], [0, 3.74, 0.05], 0.072, 0.054, k.n(7, 5), { capB: true });
  }
  if (k.mid) {
    k.steel(PAL.steelDark, 0.40, 0.10).occ(0.92);
    k.box(-0.14, -0.04, -0.09, 0.14, 0.05, 0.19, { r: 0, capA: false });
    k.box(-0.10, 0.052, -0.04, 0.10, 0.18, 0.14, { r: 0, capA: false });
    // Twin horizontal mounting clamp brackets tying signal pod rear to structural mast (clear of housing back z = 0.04!)
    for (const by of [2.66, 3.46]) {
      k.box(-0.085, by - 0.05, 0.042, 0.085, by + 0.05, 0.13, { r: 0 });
    }
    // Compact weatherproof IP66 telemetry controller junction box + rear conduit pipe
    k.box(-0.11, 1.38, 0.095, 0.11, 1.78, 0.21, { r: 0 });
    if (k.near) {
      k.bare(2, 0.42, PAL.galv).occ(0.88);
      k.cyl([0.055, 1.78, 0.11], [0.055, 2.66, 0.11], 0.015, 0.015, 5);
    }
  }

  // Sculpted matte-dark vertical 3-aspect motorsport LED signal head (y = 2.48..3.72, facing -Z)
  k.steel(housingDk, 0.44, 0.08).occ(0.94);
  k.box(-0.20, 2.48, -0.14, 0.20, 3.72, 0.04, { r: 0 });
  if (k.mid) {
    // Non-overlapping perimeter dark bezel & visor frame (strictly outside housing Y/X bounds, rear stops at z = -0.142!)
    k.steel(hoodDk, 0.50, 0.06).occ(0.96);
    k.box(-0.23, 3.722, -0.32, 0.23, 3.76, -0.142, { r: 0 });
    k.box(-0.23, 2.44, -0.22, 0.23, 2.478, -0.142, { r: 0 });
    k.box(-0.23, 2.48, -0.24, -0.202, 3.72, -0.142, { r: 0 });
    k.box(0.202, 2.48, -0.24, 0.23, 3.72, -0.142, { r: 0 });
    // Deep angled sun-visors + horizontal baffle dividers shading each discrete LED aspect (strictly in front of -0.140 & inside ±0.20!)
    for (const vy of [2.87, 3.28]) {
      k.box(-0.185, vy - 0.022, -0.30, 0.185, vy + 0.022, -0.144, { r: 0 });
    }
    if (k.near) {
      // Rear extruded aluminum cooling fins (clear of central mast bracket x in [-0.085, 0.085] and housing back z = 0.04!)
      k.steel(PAL.steelDark, 0.44, 0.10).occ(0.88);
      for (const rx of [-0.14, 0.14]) {
        k.box(rx - 0.012, 2.56, 0.042, rx + 0.012, 3.64, 0.070, { r: 0 });
      }
      k.cyl([0, 3.74, 0.05], [0, 3.84, 0.05], 0.036, 0.028, 6, { capB: true });
    }
  }
  // 3 discrete FIA LED pixel-cluster lenses (16 mm proud of housing front -0.140 -> zero z-fighting at all LODs!)
  k.lens([0.14, 0.52, 0.98], 2.0, 4).occ(1.0);
  k.quadFacing([-0.13, 3.35, -0.156], [0.13, 3.35, -0.156], [0.13, 3.61, -0.156], [-0.13, 3.61, -0.156], [0, 0, -1], [0, 0, 6, 6]);
  k.lens([0.48, 0.06, 0.04], 0.24, 4).occ(0.8);
  k.quadFacing([-0.13, 2.94, -0.156], [0.13, 2.94, -0.156], [0.13, 3.20, -0.156], [-0.13, 3.20, -0.156], [0, 0, -1], [0, 0, 6, 6]);
  k.lens([0.10, 0.90, 0.28], 2.2, 4).occ(1.0);
  k.quadFacing([-0.13, 2.53, -0.156], [0.13, 2.53, -0.156], [0.13, 2.79, -0.156], [-0.13, 2.79, -0.156], [0, 0, -1], [0, 0, 6, 6]);

  k.ground(m, 0.5, 0.34, 0);
  return k;
}

// ---- Pit-Wall Mounted FIA LED Marshal Light Panel (strictly <= 0.24 m thick atop pit wall!)
// Local -Z faces oncoming traffic along track & pit straight; back (+Z) is strictly dark enclosed cabinet + bracket.
function buildPitMarshalLight(lod, seed = 191) {
  const k = new PropKit(lod, seed);
  const housingDk = [0.065, 0.070, 0.080];
  const hoodDk = [0.042, 0.045, 0.052];

  // Galvanized mounting post seated cleanly atop 1.08 m concrete pit wall crown (y = 1.082..2.46, behind panel at z = +0.055)
  k.bare(2, 0.38, PAL.galv).occ(0.90);
  k.box(-0.075, 1.082, -0.055, 0.075, 1.148, 0.115, { r: 0, capA: false });
  if (k.near) {
    // Non-overlapping 3-segment mast with flush FIA yellow band (zero radial sleeve overlap!)
    k.cyl([0, 1.148, 0.055], [0, 1.80, 0.055], 0.036, 0.034, 6);
    k.paint(PAL.yellowSafety, 0.44, 0.12).occ(0.92);
    k.cyl([0, 1.80, 0.055], [0, 1.92, 0.055], 0.036, 0.035, 6);
    k.bare(2, 0.38, PAL.galv).occ(0.90);
    k.cyl([0, 1.92, 0.055], [0, 2.46, 0.055], 0.034, 0.032, 6, { capB: true });
  } else {
    k.cyl([0, 1.148, 0.055], [0, 2.46, 0.055], 0.036, 0.032, k.n(6, 4), { capB: true });
  }
  if (k.mid) {
    // Base socket collar, mid-mast IP66 controller box & rear mounting bracket arms (clear of housing back z = 0.025!)
    k.steel(PAL.steelDark, 0.42, 0.10).occ(0.92);
    k.box(-0.055, 1.150, -0.01, 0.055, 1.25, 0.10, { r: 0, capA: false });
    k.box(-0.08, 1.44, 0.02, 0.08, 1.72, 0.12, { r: 0 });
    k.box(-0.20, 2.22, 0.028, 0.20, 2.27, 0.095, { r: 0 });
    k.box(-0.20, 2.50, 0.028, 0.20, 2.55, 0.095, { r: 0 });
  }

  // Deep matte-black hooded rectangular FIA LED marshal panel cabinet (0.72 m wide x 0.52 m tall)
  k.steel(housingDk, 0.46, 0.08).occ(0.94);
  k.box(-0.36, 2.14, -0.08, 0.36, 2.66, 0.025, { r: 0 });
  if (k.mid) {
    // Non-overlapping recessed perimeter bezel & overhanging anti-glare visor hood (strictly outside housing Y/X bounds & z <= -0.082!)
    k.steel(hoodDk, 0.52, 0.06).occ(0.96);
    k.box(-0.39, 2.662, -0.21, 0.39, 2.70, -0.082, { r: 0 });
    k.box(-0.39, 2.10, -0.14, 0.39, 2.138, -0.082, { r: 0 });
    k.box(-0.39, 2.14, -0.18, -0.362, 2.66, -0.082, { r: 0 });
    k.box(0.362, 2.14, -0.18, 0.39, 2.66, -0.082, { r: 0 });
    if (k.near) {
      // Dark rear aluminum cooling fins (strictly outside ±0.20 brackets & z >= 0.028) + top RF antenna
      k.steel(PAL.steelDark, 0.44, 0.10).occ(0.88);
      for (const rx of [-0.27, 0.27]) {
        k.box(rx - 0.012, 2.20, 0.028, rx + 0.012, 2.60, 0.055, { r: 0 });
      }
      k.cyl([0.24, 2.70, -0.02], [0.24, 2.88, -0.02], 0.008, 0.005, 5, { capB: true });
    }
  }
  // Front-only (-Z) FIA LED pixel matrix (16 mm proud of housing front -0.080 -> zero z-fighting at all LODs!)
  k.lens([0.10, 0.88, 0.28], 1.8, 4).occ(1.0);
  k.quadFacing([-0.29, 2.20, -0.096], [0.29, 2.20, -0.096], [0.29, 2.60, -0.096], [-0.29, 2.60, -0.096], [0, 0, -1], [0, 0, 14, 9]);

  return k;
}

// ---- Regional Pit-Building Architectural Crown & Signage-Band Trim (FAM.SOLID only -> 0 extra draw calls!)
// Attaches cleanly at the exact pit_garage_bay (hw = 8.5) / pit_end_bay (hw = 5.0) matrix across all LODs.
// All clearances stay strictly outside team banners (y=4.32..5.58, z=-0.10), roof handrails (y=10.16..11.20, z=-2.50),
// rooftop sky-lounge glass (y<=12.46, z=2.05..5.25), and rear chillers (z>=6.50).
function buildPitBaySkinCrown(lod, seed, skin, isEnd = false) {
  const k = new PropKit(lod, seed);
  if (!skin) return k;

  const { height: HT, overhang: OV } = PIT_GEO;
  // Inset 35 mm from bay edges (±8.5 / ±5.0) so adjacent bay crowns never share coplanar end faces or GLB piers!
  const hw = (isEnd ? 5.0 : 8.5) - 0.035;
  const trimBare = skin.trimBareKind ?? 1;
  const deckY = HT + 0.56; // 10.16 m (flush with GLB roof deck)
  const style = skin.roofStyle || 'wing';

  // ---- 1. Regional Signage-Band Cornice Rails & Framing Pilasters (inset 20 cm from ±hw to clear GLB end piers & back z = -0.015!)
  if (k.mid) {
    const shw = hw - 0.20;
    // Bottom cornice ledge below team banner (y = 4.16..4.26, clear of GLB front fascia & end piers!)
    k.bare(trimBare, 0.30, skin.trim).occ(0.96);
    if (!isEnd) {
      k.box(-shw, 4.16, -0.15, -0.38, 4.26, -0.015, { r: 0 });
      k.box(0.38, 4.16, -0.15, shw, 4.26, -0.015, { r: 0 });
    } else {
      k.box(-shw, 4.16, -0.15, shw, 4.26, -0.015, { r: 0 });
    }
    // Top cornice entablature above team banner (y = 5.585..5.640 -> clear of banner top 5.58, 20 mm below balcony soffit 5.66, & clear of GLB piers!)
    k.box(-shw, 5.585, -0.175, shw, 5.640, -0.015, { r: 0 });

    // Regional signage accent band & wave night hairline (non-overlapping Y bands, >= 22 mm proud of -0.175 cornice!)
    if (style === 'wave') {
      k.paint(skin.accent, 0.28, 0.06).occ(1.0);
      k.quadFacing([-shw + 0.04, 5.587, -0.198], [shw - 0.04, 5.587, -0.198], [shw - 0.04, 5.612, -0.198], [-shw + 0.04, 5.612, -0.198], [0, 0, -1]);
    } else if (style === 'tensile' || style === 'mansard') {
      k.paint(skin.accent, 0.28, 0.06).occ(1.0);
      k.quadFacing([-shw + 0.04, 5.590, -0.198], [shw - 0.04, 5.590, -0.198], [shw - 0.04, 5.635, -0.198], [-shw + 0.04, 5.635, -0.198], [0, 0, -1]);
    }
    // Architectural vertical bay framing pilasters flanking the signage band (clear of top/bottom cornices & GLB front piers!)
    if (!isEnd) {
      const pCol = style === 'mansard' ? skin.accent : skin.trim;
      if (style === 'mansard') k.paint(pCol, 0.42, 0.14).occ(0.96);
      else k.bare(trimBare, 0.30, pCol).occ(0.96);
      for (const sx of [-1, 1]) {
        const px0 = sx < 0 ? -shw : shw - 0.16;
        const px1 = sx < 0 ? -shw + 0.16 : shw;
        k.box(px0, 4.262, -0.14, px1, 5.583, -0.015, { r: 0 });
      }
    }
    // Regional night architectural wash strip recessed 22 mm under upper signage cornice (clear of banner top 5.58)
    k.emissive(skin.nightGlow, skin.nightRad || 2.8, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([shw - 0.18, 5.563, -0.17], [-shw + 0.18, 5.563, -0.17], [-shw + 0.18, 5.563, -0.09], [shw - 0.18, 5.563, -0.09], [0, -1, 0]);
    if (style === 'wave') {
      // Iconic coastal cyan-aqua hairline glowing along upper half of signage cornice at night (zero overlap with accent!)
      k.quadFacing([-shw + 0.06, 5.615, -0.198], [shw - 0.06, 5.615, -0.198], [shw - 0.06, 5.639, -0.198], [-shw + 0.06, 5.639, -0.198], [0, 0, -1]);
    }
  }

  // ---- 2. Roof-Edge Architectural Brow Cap (y = 10.205..10.35, z = -2.75..-2.58; >= 25 mm clear above GLB fascia top 10.18!)
  if (style === 'wave') {
    k.paint(skin.fascia, 0.28, 0.06).occ(0.99);
    k.box(-hw, HT + 0.605, -OV - 0.15, hw, HT + 0.75, -OV + 0.02, { r: 0 });
    k.emissive(skin.nightGlow, skin.nightRad || 3.0, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([-hw + 0.04, HT + 0.63, -OV - 0.174], [hw - 0.04, HT + 0.63, -OV - 0.174], [hw - 0.04, HT + 0.72, -OV - 0.174], [-hw + 0.04, HT + 0.72, -OV - 0.174], [0, 0, -1]);
  } else if (style === 'tensile') {
    k.bare(3, 0.28, skin.trim).occ(0.98);
    k.box(-hw, HT + 0.605, -OV - 0.14, hw, HT + 0.75, -OV + 0.02, { r: 0 });
  } else if (style === 'mansard') {
    k.concrete(skin.cladding, 14, 0.18).occ(0.96);
    k.box(-hw, HT + 0.605, -OV - 0.15, hw, HT + 0.76, -OV + 0.02, { r: 0 });
  } else {
    k.bare(4, 0.30, skin.trim).occ(0.98);
    k.box(-hw, HT + 0.605, -OV - 0.13, hw, HT + 0.71, -OV + 0.02, { r: 0 });
  }

  // ---- 3. Regional 3D Rooftop Canopy / Pavilion Crown (y = 10.16..14.40, z = -2.76..6.10; clear of handrail, sky-lounge & HVAC!)
  const mastXs = isEnd ? [-hw + 0.65, hw - 0.65] : [-hw + 0.75, 0.0, hw - 0.75];

  if (style === 'tensile') {
    // GULF: Sculpted twin-arched ivory-white PTFE tensile shade sails on champagne-gold V-masts (separated roots -> zero root overlap!)
    k.bare(3, 0.30, skin.strut).occ(0.96);
    for (const mx of mastXs) {
      k.bar([mx, deckY, 1.96], [mx, HT + 3.42, 0.55], 0.18, 0.18, { r: 0 });
      k.bar([mx, deckY, 2.22], [mx, HT + 3.04, 2.65], 0.15, 0.15, { r: 0 });
      if (k.mid) {
        k.bar([mx, deckY, 5.22], [mx, HT + 3.04, 5.25], 0.15, 0.15, { r: 0 });
      }
    }
    // Arched PTFE shade-sail vaults (2 vaults per 17 m bay, 1 vault on end bay)
    const nVaults = isEnd ? 1 : 2;
    const vw = (hw * 2) / nVaults;
    const segU = k.near ? 4 : k.mid ? 2 : 2;
    const zLead = -OV - 0.14; // -2.74
    const zPeak = -0.35;
    const zMid  = 2.65;
    const zRear = 5.95;

    const sailY = (u, zFrac) => {
      // Parabolic arch across X (u in 0..1) + sweeping rise toward front crest
      const arch = 4 * u * (1 - u); // 0 at valley edges, 1 at vault center
      if (zFrac === 0) return HT + 3.45 + 0.52 * arch; // front cantilevered lip
      if (zFrac === 1) return HT + 3.72 + 1.12 * arch; // dramatic arched sail crest
      if (zFrac === 2) return HT + 3.12 + 0.68 * arch; // mid ridge over sky-lounge
      return HT + 2.98 + 0.28 * arch;                  // rear trailing edge
    };
    const zs = [zLead, zPeak, zMid, zRear];

    for (let v = 0; v < nVaults; v++) {
      const xStart = -hw + v * vw;
      // Top white tensile fabric membrane
      k.fabric(skin.canopy, 0, 0).occ(0.99);
      for (let zi = 0; zi < 3; zi++) {
        const z0 = zs[zi], z1 = zs[zi + 1];
        for (let si = 0; si < segU; si++) {
          const u0 = si / segU, u1 = (si + 1) / segU;
          const x0 = xStart + u0 * vw, x1 = xStart + u1 * vw;
          const y00 = sailY(u0, zi), y10 = sailY(u1, zi);
          const y01 = sailY(u0, zi + 1), y11 = sailY(u1, zi + 1);
          k.quadFacing([x0, y00, z0], [x1, y10, z0], [x1, y11, z1], [x0, y01, z1], [0, 1, 0]);
        }
      }
      // Illuminated warm cream underside soffit (-Y, 0.14 m thick)
      k.fabric(skin.canopySoffit, 0, 0).occ(0.76);
      for (let zi = 0; zi < 3; zi++) {
        const z0 = zs[zi], z1 = zs[zi + 1];
        for (let si = 0; si < segU; si++) {
          const u0 = si / segU, u1 = (si + 1) / segU;
          const x0 = xStart + u0 * vw, x1 = xStart + u1 * vw;
          const y00 = sailY(u0, zi) - 0.14, y10 = sailY(u1, zi) - 0.14;
          const y01 = sailY(u0, zi + 1) - 0.14, y11 = sailY(u1, zi + 1) - 0.14;
          k.quadFacing([x1, y10, z0], [x0, y00, z0], [x0, y01, z1], [x1, y11, z1], [0, -1, 0]);
        }
      }
      // Sculpted champagne-gold arched front lip & central spine rib (seated cleanly beneath the -0.14 m sail soffit!)
      k.bare(3, 0.28, skin.trim).occ(0.98);
      for (let si = 0; si < segU; si++) {
        const u0 = si / segU, u1 = (si + 1) / segU;
        const x0 = xStart + u0 * vw, x1 = xStart + u1 * vw;
        k.bar([x0, sailY(u0, 0) - 0.07, zLead - 0.06], [x1, sailY(u1, 0) - 0.07, zLead - 0.06], 0.11, 0.11, { r: 0 });
      }
      if (k.mid) {
        const xC = xStart + vw * 0.5;
        k.bar([xC, sailY(0.5, 0) - 0.21, zLead + 0.04], [xC, sailY(0.5, 1) - 0.21, zPeak], 0.11, 0.10, { r: 0 });
        k.bar([xC, sailY(0.5, 1) - 0.21, zPeak], [xC, sailY(0.5, 3) - 0.21, zRear - 0.04], 0.10, 0.10, { r: 0 });
      }
    }
    // Warm golden indirect night uplight ribbon washing the tensile sail soffit
    k.emissive(skin.nightGlow, skin.nightRad || 3.4, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([hw - 0.4, HT + 3.34, zLead + 0.35], [-hw + 0.4, HT + 3.34, zLead + 0.35], [-hw + 0.4, HT + 3.34, zLead + 0.62], [hw - 0.4, HT + 3.34, zLead + 0.62], [0, -1, 0]);
  } else if (style === 'mansard') {
    // HERITAGE: Classic European Grand Prix pitched standing-seam zinc-slate pavilion roof + dark-bronze knee-braces
    const zEave = -2.42, zRidge = 1.65, zBack = 6.08;
    const yEave = HT + 2.94, yRidge = HT + 4.42, yBack = HT + 3.04;

    // Dark patinated bronze columns + forged diagonal eave knee-braces (trimmed cleanly below roof soffit & tie-bar!)
    k.steel(skin.strut, 0.42, 0.14).occ(0.92);
    for (const mx of mastXs) {
      k.box(mx - 0.15, deckY, 2.02, mx + 0.15, yRidge - 0.30, 2.32, { r: 0, capA: false, capB: false });
      k.box(mx - 0.14, deckY, 5.10, mx + 0.14, yEave - 0.26, 5.38, { r: 0, capA: false, capB: false });
      // Cantilevered eave truss brace reaching toward front eave (strictly clear of column face & eave soffit)
      k.bar([mx, deckY + 1.35, 2.00], [mx, yEave - 0.24, -1.65], 0.11, 0.12, { r: 0 });
      if (k.mid) {
        k.bar([mx, yEave - 0.16, -2.20], [mx, yEave - 0.16, 5.80], 0.10, 0.11, { r: 0 });
      }
    }
    // Pitched standing-seam zinc-slate roof planes (front mansard slope + rear slope)
    k.roofing(1, skin.canopy, 0.22).occ(0.97);
    k.quadFacing([-hw, yEave, zEave], [hw, yEave, zEave], [hw, yRidge, zRidge], [-hw, yRidge, zRidge], [0, 0.94, -0.34]);
    k.quadFacing([hw, yBack, zBack], [-hw, yBack, zBack], [-hw, yRidge, zRidge], [hw, yRidge, zRidge], [0, 0.95, 0.30]);
    // Warm timber eaves soffit underneath
    k.wood(skin.canopySoffit, 0.56, 0.18).occ(0.76);
    k.quadFacing([hw, yEave - 0.16, zEave], [-hw, yEave - 0.16, zEave], [-hw, yRidge - 0.22, zRidge], [hw, yRidge - 0.22, zRidge], [0, -0.94, 0.34]);
    k.quadFacing([-hw, yBack - 0.16, zBack], [hw, yBack - 0.16, zBack], [hw, yRidge - 0.22, zRidge], [-hw, yRidge - 0.22, zRidge], [0, -0.95, -0.30]);
    // Crisp bronze eave gutter fascia & brass ridge coping cap (strictly clear of roof slope planes!)
    k.steel(skin.strut, 0.38, 0.10).occ(0.98);
    k.box(-hw, yEave - 0.20, zEave - 0.14, hw, yEave + 0.04, zEave - 0.008, { r: 0 });
    k.bare(3, 0.34, skin.trim).occ(0.98);
    k.box(-hw, yRidge + 0.015, zRidge - 0.14, hw, yRidge + 0.16, zRidge + 0.14, { r: 0 });
    if (k.near) {
      // Rhythmic exposed architectural bronze rafters under the front eaves overhang
      k.steel(skin.strut, 0.44, 0.12).occ(0.72);
      const step = isEnd ? 2.4 : 2.8;
      for (let rx = -hw + 1.1; rx <= hw - 1.0; rx += step) {
        k.bar([rx, yEave - 0.16, zEave + 0.15], [rx, yEave + 0.80, 1.45], 0.09, 0.12, { r: 0 });
      }
    }
    if (isEnd) {
      // Solid triangular gable end-walls closing the two outer ends of the pit building
      k.concrete(skin.cladding, 14, 0.22).occ(0.92);
      k.tri([-hw, yEave - 0.14, zEave], [-hw, yBack - 0.14, zBack], [-hw, yRidge - 0.04, zRidge]);
      k.tri([hw, yBack - 0.14, zBack], [hw, yEave - 0.14, zEave], [hw, yRidge - 0.04, zRidge]);
    }
    // Warm tungsten eaves downlight strip at night (25 mm below eave soffit)
    k.emissive(skin.nightGlow, skin.nightRad || 2.8, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([hw - 0.4, yEave - 0.225, zEave + 0.18], [-hw + 0.4, yEave - 0.225, zEave + 0.18], [-hw + 0.4, yEave - 0.225, zEave + 0.42], [hw - 0.4, yEave - 0.225, zEave + 0.42], [0, -1, 0]);
  } else if (style === 'wave') {
    // COASTAL: Sculpted pearl-white twin-camber gullwing wave canopy + warm coastal cedar soffit + cyan night ribbon
    // Sleek outward-angled white architectural V-masts (separated roots -> zero root overlap!)
    k.paint(skin.strut, 0.30, 0.06).occ(0.98);
    for (const mx of mastXs) {
      k.bar([mx, deckY, 1.94], [mx, HT + 3.92, -0.35], 0.20, 0.22, { r: 0 });
      k.bar([mx, deckY, 2.24], [mx, HT + 3.22, 2.85], 0.16, 0.18, { r: 0 });
      if (k.mid) {
        k.bar([mx, deckY, 5.20], [mx, HT + 3.04, 5.25], 0.16, 0.18, { r: 0 });
      }
    }
    // Sculpted gullwing wave cross-section profile [z, yTop, thickness]
    const prof = k.near
      ? [
          [-2.78, HT + 3.84, 0.18],
          [-1.35, HT + 4.36, 0.26],
          [ 0.70, HT + 3.88, 0.24],
          [ 3.25, HT + 3.22, 0.22],
          [ 6.05, HT + 3.06, 0.18],
        ]
      : [
          [-2.78, HT + 3.84, 0.18],
          [-1.25, HT + 4.35, 0.26],
          [ 2.10, HT + 3.38, 0.22],
          [ 6.05, HT + 3.06, 0.18],
        ];
    // Bright architectural pearl-white sculpted upper shell
    k.paint(skin.canopy, 0.26, 0.05).occ(0.99);
    for (let i = 0; i < prof.length - 1; i++) {
      const [z0, y0] = prof[i], [z1, y1] = prof[i + 1];
      k.quadFacing([-hw, y0, z0], [hw, y0, z0], [hw, y1, z1], [-hw, y1, z1], [0, 1, 0]);
    }
    // Leading & trailing crisp white nose caps
    const pF = prof[0], pB = prof[prof.length - 1];
    k.quadFacing([-hw, pF[1] - pF[2], pF[0]], [hw, pF[1] - pF[2], pF[0]], [hw, pF[1], pF[0]], [-hw, pF[1], pF[0]], [0, 0, -1]);
    k.quadFacing([hw, pB[1] - pB[2], pB[0]], [-hw, pB[1] - pB[2], pB[0]], [-hw, pB[1], pB[0]], [hw, pB[1], pB[0]], [0, 0, 1]);
    // Warm slatted coastal cedar/teak wood soffit underneath
    k.wood(skin.canopySoffit, 0.48, 0.14).occ(0.82);
    for (let i = 0; i < prof.length - 1; i++) {
      const [z0, y0, t0] = prof[i], [z1, y1, t1] = prof[i + 1];
      k.quadFacing([hw, y0 - t0, z0], [-hw, y0 - t0, z0], [-hw, y1 - t1, z1], [hw, y1 - t1, z1], [0, -1, 0]);
    }
    if (isEnd) {
      // Close the sculptural wave profile on the two outer ends of the pit building
      k.paint(skin.canopy, 0.26, 0.05).occ(0.96);
      for (let i = 0; i < prof.length - 1; i++) {
        const [z0, y0, t0] = prof[i], [z1, y1, t1] = prof[i + 1];
        k.quadFacing([-hw, y0 - t0, z0], [-hw, y1 - t1, z1], [-hw, y1, z1], [-hw, y0, z0], [-1, 0, 0]);
        k.quadFacing([hw, y1 - t1, z1], [hw, y0 - t0, z0], [hw, y0, z0], [hw, y1, z1], [1, 0, 0]);
      }
    }
    // Crisp coastal aqua-cyan daylight accent lip & glowing night ribbon (non-overlapping Y bands, 24 mm proud of nose!)
    const yMidWave = pF[1] - pF[2] * 0.5;
    k.paint(skin.accent, 0.24, 0.04).occ(1.0);
    k.quadFacing([-hw, yMidWave + 0.005, pF[0] - 0.024], [hw, yMidWave + 0.005, pF[0] - 0.024], [hw, pF[1] - 0.02, pF[0] - 0.024], [-hw, pF[1] - 0.02, pF[0] - 0.024], [0, 0, -1]);
    k.emissive(skin.nightGlow, skin.nightRad || 3.2, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([-hw + 0.05, pF[1] - pF[2] + 0.02, pF[0] - 0.024], [hw - 0.05, pF[1] - pF[2] + 0.02, pF[0] - 0.024], [hw - 0.05, yMidWave - 0.005, pF[0] - 0.024], [-hw + 0.05, yMidWave - 0.005, pF[0] - 0.024], [0, 0, -1]);
    k.quadFacing([hw - 0.4, pF[1] - pF[2] - 0.024, pF[0] + 0.22], [-hw + 0.4, pF[1] - pF[2] - 0.024, pF[0] + 0.22], [-hw + 0.4, pF[1] - pF[2] - 0.024, pF[0] + 0.48], [hw - 0.4, pF[1] - pF[2] - 0.024, pF[0] + 0.48], [0, -1, 0]);
  } else {
    // MODERN: Swept cantilevered titanium-silver aerodynamic airfoil wing + raked carbon-steel masts
    const zLead = -2.68, zMid = 1.65, zRear = 6.08;
    const yLead = HT + 3.88, yMid = HT + 3.36, yRear = HT + 2.98;

    k.steel(skin.strut, 0.34, 0.08).occ(0.94);
    for (const mx of mastXs) {
      k.bar([mx, deckY, 2.08], [mx, yLead - 0.24, -0.75], 0.20, 0.22, { r: 0 });
      k.bar([mx, deckY, 5.20], [mx, yRear - 0.08, 5.20], 0.16, 0.18, { r: 0 });
    }
    // Upswept titanium-silver metallic wing top skin + sharp front bevel
    k.steel(skin.canopy, 0.28, 0.08).occ(0.99);
    k.quadFacing([-hw, yLead, zLead], [hw, yLead, zLead], [hw, yMid, zMid], [-hw, yMid, zMid], [0, 0.99, 0.12]);
    k.quadFacing([-hw, yMid, zMid], [hw, yMid, zMid], [hw, yRear, zRear], [-hw, yRear, zRear], [0, 0.99, 0.09]);
    k.quadFacing([-hw, yLead - 0.16, zLead], [hw, yLead - 0.16, zLead], [hw, yLead, zLead], [-hw, yLead, zLead], [0, 0, -1]);
    k.quadFacing([hw, yRear - 0.16, zRear], [-hw, yRear - 0.16, zRear], [-hw, yRear, zRear], [hw, yRear, zRear], [0, 0, 1]);
    // Dark graphite ribbed aerodynamic soffit underneath
    k.steel(skin.canopySoffit, 0.44, 0.10).occ(0.68);
    k.quadFacing([hw, yLead - 0.16, zLead], [-hw, yLead - 0.16, zLead], [-hw, yMid - 0.26, zMid], [hw, yMid - 0.26, zMid], [0, -0.99, -0.12]);
    k.quadFacing([hw, yMid - 0.26, zMid], [-hw, yMid - 0.26, zMid], [-hw, yRear - 0.16, zRear], [hw, yRear - 0.16, zRear], [0, -0.99, -0.09]);
    if (k.near) {
      // Exposed brushed-titanium structural wing ribs under the cantilever
      k.bare(4, 0.30, skin.trim).occ(0.84);
      const step = isEnd ? 2.5 : 3.2;
      for (let rx = -hw + 1.2; rx <= hw - 1.1; rx += step) {
        k.bar([rx, yLead - 0.18, zLead + 0.18], [rx, yMid - 0.26, zMid], 0.08, 0.12, { r: 0 });
      }
    }
    // Crisp cool-white architectural night wash along leading wing soffit (25 mm below soffit)
    k.emissive(skin.nightGlow, skin.nightRad || 2.6, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing([hw - 0.4, yLead - 0.185, zLead + 0.22], [-hw + 0.4, yLead - 0.185, zLead + 0.22], [-hw + 0.4, yLead - 0.185, zLead + 0.46], [hw - 0.4, yLead - 0.185, zLead + 0.46], [0, -1, 0]);
  }

  k.frontage = pitFrontage(k, skin, isEnd);
  return k;
}

// Compile a single PropKit piece spec across LOD 0, 1, 2 into the runtime prototype format.
function compilePitPrototype(name, category, buildFn) {
  const lods = [];
  const lodTris = [];
  let bounds = null, frontage;
  for (let lod = 0; lod < 3; lod++) {
    const k = buildFn(lod);
    if (lod === 0) { bounds = k.b.bounds(); frontage = k.frontage; }
    const prims = k.b.toPrimitives();
    lods.push(prims);
    let t = 0;
    for (let i = 0; i < prims.length; i++) t += prims[i].tris;
    lodTris.push(t);
  }
  return {
    name,
    category,
    length: bounds ? bounds.size[0] : 1,
    ...(frontage && { frontage }),
    bounds,
    lods,
    lodTris,
  };
}

const _skinnedPitCache = new Map();

/**
 * Lazily builds and caches the 5 skin-tailored pit-complex prototypes for one regional skin:
 *   pit_garage_bay, pit_end_bay, race_control_tower, pit_bay_skin_crown, pit_end_skin_crown.
 * At most 4 entries exist across all 25 circuits.
 */
export function getSkinnedPitPieces(skin) {
  if (!skin || !skin.id) return null;
  let cached = _skinnedPitCache.get(skin.id);
  if (cached) return cached;
  cached = {
    pit_garage_bay:     compilePitPrototype('pit_garage_bay',     'pitBuilding', (lod) => buildPitGarageBay(lod, 83, skin)),
    pit_end_bay:        compilePitPrototype('pit_end_bay',        'pitBuilding', (lod) => buildPitEndBay(lod, 97, skin)),
    race_control_tower: compilePitPrototype('race_control_tower', 'raceControl', (lod) => buildRaceControlTower(lod, 109, skin)),
    pit_bay_skin_crown: compilePitPrototype('pit_bay_skin_crown', 'pitBuilding', (lod) => buildPitBaySkinCrown(lod, 113, skin, false)),
    pit_end_skin_crown: compilePitPrototype('pit_end_skin_crown', 'pitBuilding', (lod) => buildPitBaySkinCrown(lod, 119, skin, true)),
  };
  _skinnedPitCache.set(skin.id, cached);
  return cached;
}

export const PIT_SPECS = {
  pit_garage_bay: {
    category: 'pitBuilding',
    build: (lod) => buildPitGarageBay(lod, 83),
  },
  pit_end_bay: {
    category: 'pitBuilding',
    build: (lod) => buildPitEndBay(lod, 97),
  },
  race_control_tower: {
    category: 'raceControl',
    build: (lod) => buildRaceControlTower(lod, 109),
  },
  pit_wall_stand: {
    category: 'pitBuilding',
    build: (lod) => buildPitWallStand(lod, 149),
  },
  pit_stop_gantry: {
    category: 'pitBuilding',
    build: (lod) => buildPitStopGantry(lod, 163, 1),
  },
  pit_stop_gantry_l: {
    category: 'pitBuilding',
    build: (lod) => buildPitStopGantry(lod, 167, -1),
  },
  pit_speed_board_80: {
    category: 'pitBuilding',
    build: (lod) => buildPitSpeedBoard(lod, 173, '80'),
  },
  pit_speed_board_60: {
    category: 'pitBuilding',
    build: (lod) => buildPitSpeedBoard(lod, 175, '60'),
  },
  pit_speed_end_board: {
    category: 'pitBuilding',
    build: (lod) => buildPitSpeedBoard(lod, 177, 'END'),
  },
  pit_exit_light: {
    category: 'pitBuilding',
    build: (lod) => buildPitExitLight(lod, 179),
  },
  pit_marshal_light: {
    category: 'pitBuilding',
    build: (lod) => buildPitMarshalLight(lod, 191),
  },
};
