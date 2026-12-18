// node tests/apparel-layout.mjs
// Sample the actual shirt mesh and the canvas transforms used to print it.
import assert from 'node:assert/strict';
import { createCanvas } from './support/node-canvas.mjs';
import { STAGE_PAINT_HELPERS } from '../js/figure-stage.js';
import { buildTeamGarmentObject, paintPitCrewSuitTextures } from '../js/stage/teamwear.js';
import { GARMENT_X, GARMENT_Y, POLO_PRINTS, JACKET_PRINTS, STANDING_SUIT, hemY } from '../js/stage/apparel-layout.js';
import { DRIVER_FRONT_SLOTS, PHONE_DRIVER_FRONT_SLOTS, paintDriverSuitTextures } from '../js/stage/suit-print.js';

const near = (x, expected) => assert.ok(Math.abs(x - expected) < 1e-5, x + ' != ' + expected);
const tv = { id: 'ferrari' };
const wear = { body: '#de0022', side: '#20232b', trim: '#ffffff', line: '#ffe600' };
const st = { renderer: null, sharedGeos: new Map() };
const prints = [];
const helpers = {
  ...STAGE_PAINT_HELPERS,
  drawTeamMark() {},
  drawBrandWithLook(c, team, look, id, x, y, width, height, options) {
    const m = c.getTransform(), W = c.canvas.width, H = c.canvas.height;
    const u = (m.e + x * m.a) / W, v = 1 - (m.f + y * m.d) / H;
    const w = width * m.a / W, h = height * m.d / H;
    assert.ok(u > w / 2 && u < 1 - w / 2 && v > h / 2 && v < 1 - h / 2, id + ' bleeds past atlas edge');
    prints.push({ id, u, v, w, h, options, aspect: (m.a / W) / (m.d / H) });
  },
};
const sold = new Proxy({}, { get: (_, id) => id });
for (const isPhone of [false, true]) for (const jacket of [false, true]) {
  prints.length = 0;
  const panels = jacket ? JACKET_PRINTS : POLO_PRINTS;
  const obj = buildTeamGarmentObject(st, tv, wear, null, sold, jacket, helpers, { isPhone });
  const pack = [...st.sharedGeos.values()].find(p => p.torso?.outer === obj.children[0].geometry);
  const { position, uv } = pack.torso.outer.attributes;
  for (const p of panels) {
    if (jacket && !p.back) assert.ok(Math.abs(p.x) - p.w / 2 > 0.021, 'zipper clearance');
    if (!p.id) continue;
    const mark = prints.find(q => q.id === p.id);
    near(mark.aspect, GARMENT_X / GARMENT_Y);
    near(mark.w / GARMENT_X, p.w);
    near(mark.h / GARMENT_Y, p.h);
    let n = 0;
    for (let i = 0; i < position.count; ++i) {
      if (Math.abs(uv.getX(i) - mark.u) > mark.w / 2 || Math.abs(uv.getY(i) - mark.v) > mark.h / 2) continue;
      near((uv.getX(i) - mark.u) / GARMENT_X + p.x, (p.back ? -1 : 1) * position.getX(i));
      near((uv.getY(i) - mark.v) / GARMENT_Y + p.y, position.getY(i));
      near(uv.getY(i) / GARMENT_Y + hemY(jacket), position.getY(i));
      n++;
    }
    assert.ok(n > 3, p.id + ' missed the mesh');
  }
  const sleeve = prints.filter(p => p.id.endsWith('Sleeve'));
  assert.equal(sleeve.length, 1, 'one print on the shared sleeve texture');
  for (const arm of [pack.sleeveL, pack.sleeveR]) {
    const a = arm.mainSleeve.attributes;
    let nearest = Infinity, k;
    for (let i = 0; i < a.uv.count; ++i) {
      const d = Math.hypot(a.uv.getX(i) - sleeve[0].u, a.uv.getY(i) - sleeve[0].v);
      if (d < nearest) { nearest = d; k = i; }
    }
    assert.ok(a.normal.getZ(k) > 0.85, 'patch must face front');
    const delta = attr => attr.getX(k + 1) - attr.getX(k - 1);
    assert.ok(delta(a.position) * delta(a.uv) > 0, 'no mirrored sleeve text');
    assert.ok(Math.abs(sleeve[0].aspect * arm.print.width / arm.print.height - 1) < 0.01);
  }
  obj.userData.dispose?.();
}

const rig = { frontCanvas: createCanvas(512, 720), backCanvas: createCanvas(512, 720), frontTex: {}, backTex: {} };
for (const isStatic of [false, true]) {
  const slots = isStatic ? PHONE_DRIVER_FRONT_SLOTS : DRIVER_FRONT_SLOTS;
  const slot = id => slots.find(s => s.id === id);
  const row = ['suitCollar', 'suitChest', 'suitChestLower', 'suitAbdomen', 'suitBelt'].map(slot);
  const flank = slot('suitSide');
  assert.ok(Math.abs(flank.x) + flank.h / 2 < 0.112, 'flank onto piping or arm');
  assert.ok(Math.abs(flank.x) - flank.h / 2 > slot('suitChestLower').w / 2 + 0.005, 'crowded flank');
  for (let i = 1; i < row.length; i++) {
    const a = row[i - 1], b = row[i];
    assert.ok(a.y - b.y > (a.h + b.h) / 2 + 0.012, 'crowded ' + b.id);
  }
  prints.length = 0;
  paintDriverSuitTextures({ ...rig, isStatic }, tv, {}, sold, wear, null, helpers);
  for (const p of prints) near(p.aspect, 1.56 / 1.12);
  for (const id of ['suitSide', 'suitLeg', 'suitShin', 'suitForearm']) {
    const strip = prints.find(p => p.id === id);
    assert.ok(strip.w * 1.12 > 2 * strip.h * 1.56, 'print width before rotation: ' + id);
    assert.ok(Math.abs(strip.options.rot) > 45 && strip.options.up, 'upright compact variant: ' + id);
  }
}
for (const standing of [false, true]) {
  prints.length = 0;
  paintPitCrewSuitTextures(rig, tv, sold, wear, null, helpers, standing ? STANDING_SUIT : undefined);
  const chest = prints[0];
  near(chest.v, standing ? 1.214 / 1.56 : (1.214 + 0.04) / 1.66);
  near(chest.aspect, standing ? 1.56 / 1.12 : 1.66 / 1.18);
}
console.log('Apparel: desktop and phone mesh projections, sleeves, print spacing and both crew UVs passed.');
