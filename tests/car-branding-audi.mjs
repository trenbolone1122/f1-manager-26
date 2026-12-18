// Reconstructed sponsor layout, on the car atlas actually painted for a new career.
// Run with node tests/car-branding-audi.mjs
import assert from 'node:assert/strict';
import { createCanvas } from './support/node-canvas.mjs';
import { C, newGame } from './fm_commercial_dept-helpers.mjs';
import { standing, offerIssues } from '../js/mgr/commercial/market.js';
import { SHOWROOM_VIEWS } from '../js/showroom.js';
import { BRAND_LOGO } from '../js/data/brand-assets.js';
import { resolveSlots, SLOT_VIEW } from '../js/livery-slots.js';
import {
  ATLAS_BASE as size, CAR_SLOT_IDS, FRAMES, frameUV, liveryBoxes, liveryKey, loadMissing,
  paintLivery, pickCarSlotAtUV, withMissing,
} from '../js/livery.js';

const s = newGame({ teamId: 'audi', seed: 3 });
const team = C.teamVisual(s, 'audi');
const placements = {
  frontWingFlap: 'snowflake', cockpitFront: 'netflix', chassisTop: 'perplexity',
  sidepodLower: 'visa', sidepodInlet: 'honda', sidepodTop: 'nvidia', sidepodShoulder: 'perplexity',
};
assert.equal(CAR_SLOT_IDS.length, 39);
assert.equal(SLOT_VIEW.sidepodShoulder, 'top');
for (const id of ['car-wing', 'car-shoulder', 'car-deck']) assert.ok(SHOWROOM_VIEWS.includes(id));
for (const id of Object.keys(placements)) assert.equal(team.livery.slots[id], null, id + ' free in new career');
const edit = slots => ({ ...team, livery: { ...team.livery, slots: { ...team.livery.slots, ...slots } } });
const previous = edit({ sidepodTop: 'nvidia' });
delete previous.livery.slots.sidepodShoulder;
assert.deepEqual(resolveSlots(previous), { ...previous.livery.slots, sidepodShoulder: null });

const canvas = createCanvas(size, size);
const paint = async visual => {
  for (let pass = 0; pass < 5; pass++) {
    const missing = withMissing(() => paintLivery(canvas, visual, [2]));
    if (!missing.size) return liveryBoxes(canvas);
    await loadMissing(missing);
  }
  assert.fail('unresolved artwork');
};
const scale = FRAMES.T.m[0];
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const bySlot = (boxes, id) => boxes.filter(b => b.tag === id).map(({quad}) => quad);
const position = (x, z) => {
  const uv = [];
  frameUV('T', x, 0, z, uv, 0);
  return pickCarSlotAtUV(...uv, { teamId: team.id, canvas });
};
const right = q => Math.max(...q.map(p => p[0]));
const left = q => Math.min(...q.map(p => p[0]));
const gap = (a, b) => Math.max(left(a) - right(b), left(b) - right(a)) / scale;
const ink = q => {
  const x = Math.floor(left(q)), y = Math.floor(Math.min(...q.map(p => p[1])));
  const w = Math.ceil(right(q)) - x, h = Math.ceil(Math.max(...q.map(p => p[1]))) - y;
  return canvas.getContext('2d').getImageData(x, y, w, h).data;
};
const changed = (a, b) => a.reduce((n, x, i) => n + (i % 4 !== 3 && Math.abs(x - b[i]) > 36 ? 1 : 0), 0);

await paint(team);
for (const side of [-1, 1]) {
  // Test tips as well as centres: the empty flap follows the sweep of the main plane.
  assert.equal(position(.60 * side, 2.473), 'frontWingFlap');
  assert.equal(position(.25 * side, 2.616), 'frontWingFlap');
  assert.equal(position(.60 * side, 2.655), 'frontWing');
  assert.equal(position(.482 * side, .301), 'sidepodShoulder');
  assert.equal(position(.479 * side, -.17), 'sidepodTop');
}
// Fix negotiation acceptance, but use the actual term sheet, signature, save and visual for these four deals.
for (const slot of ['frontWingFlap', 'cockpitFront', 'sidepodTop', 'sidepodShoulder']) {
  const brand = placements[slot], available = standing(s, 'audi', brand), talks = C.openTalks(s, brand);
  assert.ok(available.open && talks?.status === 'open', brand);
  const offer = C.cleanOffer(s, { ...talks.ask, slots: [slot], tier: 'partner', board: null, naming: false }, brand);
  assert.deepEqual(offerIssues(s, 'audi', brand, offer, available), []);
  talks.status = 'accepted'; talks.agreed = offer;
  assert.ok(C.sign(s, talks));
  assert.equal(C.teamVisual(s, 'audi').livery.slots[slot], brand);
}
const filled = C.teamVisual(s, 'audi');
// Include two competing teams' restricted brands as visual fixtures, not signable prospects.
Object.assign(filled.livery.slots, { sidepodLower: 'visa', sidepodInlet: 'honda', chassisTop: 'perplexity' });
const boxes = await paint(filled);
const quads = id => bySlot(boxes, id);
for (const [id, brand] of Object.entries(placements)) {
  assert.equal(quads(id).length, ['cockpitFront', 'chassisTop'].includes(id) ? 1 : 2, id);
  for (const q of quads(id)) {
    const w = length(q[0], q[1]), h = length(q[0], q[3]);
    const expected = id === 'sidepodInlet' ? BRAND_LOGO[brand].markAspect : BRAND_LOGO[brand].aspect;
    assert.ok(Math.abs(w / h / expected - 1) < .06, id + ' aspect');
    if (id === 'frontWingFlap') assert.ok(w / scale > .36 && h / scale > .084, 'full-size flap');
    if (id === 'cockpitFront') assert.ok(w / scale > .27, 'one full-width wordmark');
    assert.equal(pickCarSlotAtUV((q[0][0] + q[2][0]) / (2 * size), 1 - (q[0][1] + q[2][1]) / (2 * size), { canvas }), id);
  }
}
for (const i of [0, 1]) {
  assert.ok(gap(quads('sidepodTop')[i], quads('sidepodShoulder')[i]) > .035);
  assert.ok(gap(quads('sidepodInlet')[i], quads('sidepodLower')[i]) > .035);
}
assert.ok(gap(quads('cockpitFront')[0], quads('chassisTop')[0]) > .055, 'separate deck marks');
for (const id of ['cockpitFront', 'chassisTop']) {
  const q = quads(id)[0];
  assert.ok(q[1][1] > q[0][1], id + ' reads from the cockpit');
}
const deck = quads('sidepodShoulder')[0], front = ink(deck), rear = ink(quads('sidepodTop')[0]);
for (const brand of ['snowflake', null]) {
  const next = structuredClone(filled);
  next.livery.slots.sidepodShoulder = brand;
  assert.notEqual(liveryKey(next), liveryKey(filled));
  const after = await paint(next);
  assert.equal(bySlot(after, 'sidepodShoulder').length, brand ? 2 : 0);
  assert.ok(changed(front, ink(deck)) > 400, 'shoulder updated');
  assert.equal(changed(rear, ink(quads('sidepodTop')[0])), 0, 'neighbour unchanged');
  assert.equal(position(.482, .301), 'sidepodShoulder');
}
const primary = bySlot(await paint(edit({ frontWing: 'snowflake' })), 'frontWing');
assert.equal(primary.length, 2);
for (const q of primary) assert.ok(length(q[0], q[1]) / scale > .40, 'full-size main plane');
console.log('PASS: Audi wing, centered cockpit, spaced sidepod marks, picking, replacement, removal and legacy save');
