// Run with node tests/commercial-propagation.mjs. Real negotiated deals and the car painter, no WebGL.
import assert from 'node:assert/strict';
import { createCanvas, pixels } from './support/node-canvas.mjs';
import { G, S, C, newGame, run } from './fm_commercial_dept-helpers.mjs';
import { swapDrivers } from '../js/mgr/people.js';
import { signedPlacement } from '../js/ui/screens/sponsors.js';
import { bindState, portraitTeamVisual } from '../js/ui/kit.js';
import { portraitMarkKey } from '../js/figure-stage.js';
import { resolveSlots } from '../js/livery-slots.js';
import { liveryBoxes, liveryKey, loadMissing, paintLivery, withMissing } from '../js/livery.js';

const brand = 'perplexity';
const reload = state => G.deserialize(G.serialize(state));
const visual = state => G.teamVisual(state, state.teamId);
const canvas = createCanvas(1024, 1024);

async function paint(team, number) {
  for (let pass = 0; pass < 5; pass++) {
    const missing = withMissing(() => paintLivery(canvas, team, [number]));
    if (!missing.size) return { boxes: liveryBoxes(canvas), rgba: pixels(canvas) };
    await loadMissing(missing);
  }
  assert.fail('Unresolved car artwork');
}

// Read the actual signed decal footprint, not just a revision or a changed pixel elsewhere on the car.
function changedPixels(before, after, quad) {
  const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(canvas.width, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(canvas.height, Math.ceil(Math.max(...ys)));
  let changed = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = 4 * (y * canvas.width + x);
    if ([0, 1, 2].some(c => Math.abs(before[i + c] - after[i + c]) > 16)) changed++;
  }
  return changed;
}

function agree(st, start = st.season) {
  const t = C.openTalks(st, brand);
  assert.equal(t.status, 'open', t.reason);
  const slots = [...new Set([...t.ask.slots, 'frontWing', 'haloFront', 'steeringWheel', 'sidepodTop',
    'sidepodShoulder', 'cockpitFront', 'haloSide'])];
  const offer = { ...t.ask, slots, start };
  assert.deepEqual(C.assess(st, t, offer).issues, []);
  const result = C.propose(st, t, offer);
  assert.equal(result.status, 'accepted', result.reason);
  return t;
}

function onTeam(team, deal) {
  assert.ok(team.livery.partners.includes(deal.brand));
  const positions = resolveSlots(team);
  for (const id of deal.slots) assert.equal(positions[id], deal.brand, team.id + ': ' + id);
}

function firstRace(st, deal) {
  for (let i = 0; i < 30 && !st.weekend; i++) {
    const step = G.advance(st, { maxDays: 7 });
    if (step.stop === 'decision') S.markRead(st, step.message.id);
  }
  assert.ok(st.weekend);
  const cfg = G.sessionConfig(reload(st), 'race'), teamId = st.teamId;
  const cars = cfg.entries.filter(e => e.teamId === teamId);
  assert.equal(cars.length, 2);
  assert.deepEqual(cars.map(e => e.driverId), st.teams[teamId].drivers);
  assert.deepEqual(cfg.playerDrivers, cfg.teams[teamId].drivers);
  for (const car of cars) {
    const team = cfg.teams[car.teamId], driver = cfg.drivers[car.driverId];
    assert.equal(driver.team, teamId);
    assert.equal(car.teamName, team.short);
    assert.equal(team.name, G.teamName(st, teamId).name);
    assert.equal(liveryKey(team, driver.num), liveryKey(visual(st), driver.num));
    onTeam(team, deal);
  }
}

for (const teamId of ['ferrari', 'cadillac']) {
  const st = newGame({ teamId, seed: 11 }), team = st.teams[teamId];
  const rival = teamId === 'cadillac' ? 'ferrari' : 'cadillac';
  const other = G.teamVisual(st, rival);
  if (teamId === 'cadillac') {
    // The existing AI partner limits competing brands. End its real deal using the portfolio transaction.
    const old = team.sponsors.find(d => d.brand === 'twgai');
    const cost = C.terminationCost(st, old.id), cash = team.finance.cash;
    assert.equal(C.terminate(st, old.id), cost);
    assert.equal(team.finance.cash, cash - cost);
    assert.ok(!visual(st).livery.partners.includes(old.brand));
  }
  assert.ok(C.prospects(st, teamId).some(p => p.brand === brand && p.open));
  const before = visual(st), number = G.driverInfo(st, team.drivers[0]).num;
  const t = agree(st);
  assert.deepEqual(visual(st), before, 'Accepting terms must not paint the car');
  const deal = C.sign(st, t);
  assert.ok(deal, t.reason);
  assert.equal(deal.tier, teamId === 'cadillac' ? 'title' : 'principal');
  assert.equal(C.sign(st, t), null, 'An old term sheet cannot sign twice');
  assert.equal(team.sponsors.filter(d => d.brand === brand).length, 1);
  const receipt = signedPlacement(st, deal.id);
  assert.ok(receipt.active);
  assert.equal(receipt.slot, teamId === 'cadillac' ? 'sidepod' : 'nose');
  assert.equal(receipt.onboard, 'haloFront');
  assert.deepEqual(receipt.slots, deal.slots);
  assert.equal(receipt.slots.length, teamId === 'cadillac' ? 10 : 8);
  const signed = visual(st);
  assert.deepEqual(signed, C.teamVisual(st, teamId));
  assert.ok(signed.livery.rev > before.livery.rev);
  assert.notEqual(liveryKey(signed, number), liveryKey(before, number));
  assert.ok(!Object.values(resolveSlots(before)).includes(brand));
  assert.deepEqual(G.teamVisual(st, rival), other);
  onTeam(signed, deal);

  const prev = await paint(before, number), next = await paint(visual(reload(st)), number);
  for (const id of deal.slots) {
    const boxes = next.boxes.filter(b => b.tag === id);
    assert.ok(boxes.length, teamId + ': missing artwork for ' + id);
    for (const b of boxes) assert.ok(changedPixels(prev.rgba, next.rgba, b.quad) > 10, teamId + ': unchanged ' + id);
  }
  if (deal.naming) {
    const driver = G.driverInfo(st, team.drivers[0]);
    const driverMark = tv => portraitMarkKey(tv, 'driver', driver);
    const staffMark = tv => portraitMarkKey(tv, 'staff');
    assert.equal(driverMark(signed), driverMark(before), 'Car paint alone does not invalidate a driver portrait');
    assert.equal(staffMark(signed), staffMark(before), 'Car paint alone does not invalidate staff portraits');
    const kit = reload(st);
    bindState(kit, G.teamVisual);
    const current = () => portraitTeamVisual(teamId);
    assert.deepEqual(current(), signed);
    assert.ok(C.assignSlot(kit, 'helmetChinSide', brand).ok);
    bindState(kit, G.teamVisual);
    const helmet = current();
    assert.notEqual(driverMark(helmet), driverMark(signed));
    assert.equal(staffMark(helmet), staffMark(signed));
    assert.ok(C.assignSlot(kit, 'headset', brand).ok);
    bindState(kit, G.teamVisual);
    assert.equal(driverMark(current()), driverMark(helmet));
    assert.notEqual(staffMark(current()), staffMark(helmet));
    bindState(null);
    const name = C.canRename(st).suggestions[0];
    assert.equal(C.renameTeam(st, { name, short: 'Perplexity' }).effective, 'now');
    assert.equal(visual(st).name, name);
    assert.notEqual(liveryKey(visual(st), number), liveryKey(signed, number));
  }
  const oldDriver = team.drivers[0];
  assert.ok(swapDrivers(st, teamId, oldDriver).ok);
  assert.equal(signed.drivers[0], oldDriver, 'An existing visual must not change under a driver swap');
  assert.notEqual(visual(st).drivers[0], oldDriver);
  assert.deepEqual(visual(st).drivers, team.drivers);
  const loaded = reload(st);
  assert.deepEqual(visual(loaded), visual(st));
  assert.deepEqual(signedPlacement(loaded, deal.id).slots, deal.slots);
  firstRace(loaded, deal);
  if (deal.naming) {
    const fixed = visual(loaded).name;
    assert.equal(C.renameTeam(loaded, { name: C.canRename(loaded).suggestions[0] }).effective, 'nextSeason');
    assert.ok(C.terminate(loaded, deal.id) > 0);
    assert.equal(visual(loaded).name, fixed);
    assert.equal(loaded.commercial.pendingName, null);
  }
  assert.ok(C.terminate(st, deal.id) > 0);
  const ended = reload(st);
  assert.equal(signedPlacement(ended, deal.id), null);
  assert.ok(!visual(ended).livery.partners.includes(brand));
  assert.ok(!Object.values(resolveSlots(visual(ended))).includes(brand));
  assert.deepEqual(visual(ended).livery.personal, before.livery.personal);
  assert.equal(visual(ended).name, before.name);
  assert.equal(visual(ended).short, before.short);
  console.log('PASS:', teamId, deal.tier, deal.slots.length, 'painted positions, both race cars, reload and removal');
}

{
  const st = newGame({ teamId: 'ferrari', seed: 11 });
  const current = resolveSlots(visual(st));
  const deal = C.sign(st, agree(st, st.season + 1));
  const loaded = reload(st);
  assert.deepEqual(resolveSlots(visual(loaded)), current);
  assert.ok(!visual(loaded).livery.partners.includes(brand));
  assert.equal(signedPlacement(loaded, deal.id).active, false);
  assert.deepEqual(signedPlacement(loaded, deal.id).slots, []);
  assert.ok(run(loaded, s => s.phase === 'offseason'));
  assert.equal(signedPlacement(loaded, deal.id).active, true);
  onTeam(visual(reload(loaded)), deal);
  console.log('PASS: a future signature waits for its own layout');
}

{
  const st = newGame({ teamId: 'ferrari', seed: 11 });
  const options = G.teamEntryOptions(st, { manage: true });
  const title = options.titles.find(t => t.ok), engine = options.engines.find(e => e.ok && e.kind !== 'works');
  const result = G.foundTeam(st, { name: 'Apex Grand Prix', short: 'Apex', code: 'APX', engine: engine.id, title: title.brand,
    livery: { mode: 'auto', follow: 'title' }, manage: true });
  assert.ok(result.ok, result.reason);
  const deal = st.teams[st.teamId].sponsors.find(d => d.brand === title.brand);
  assert.equal(deal.value, title.fee);
  const loaded = reload(st);
  assert.equal(visual(loaded).id, result.teamId);
  assert.equal(visual(loaded).livery.base, visual(st).livery.base);
  onTeam(visual(loaded), deal);
  firstRace(loaded, deal);
  console.log('PASS: founding a new team keeps its contracted title marks and paint on the race entry');
}
