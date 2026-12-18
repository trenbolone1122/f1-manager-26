// Node check for the pure slot module (js/livery-slots.js). Run: node tests/fm_livery_artist-slots.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../js/livery-slots.js';

const { SLOTS, SLOT_IDS, slotById, defaultSlots, realPlacements, realBrands, resolveSlots, DESIGNS, designsFor } = M;
const TEAM_IDS = ['ferrari', 'mclaren', 'mercedes', 'redbull', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac'];
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

ok('slot list shape', () => {
  assert.ok(Array.isArray(SLOTS) && SLOTS.length >= 14);
  const ids = new Set();
  for (const s of SLOTS) {
    assert.equal(typeof s.id, 'string'); assert.ok(!ids.has(s.id), 'duplicate ' + s.id); ids.add(s.id);
    assert.equal(typeof s.label, 'string'); assert.ok(s.label.length > 2);
    assert.ok(['car', 'suit', 'helmet', 'kit'].includes(s.area), s.id + ' area');
    assert.ok(['prime', 'major', 'minor', 'trim', 'board'].includes(s.cls), s.id + ' cls');
    assert.ok(['tv', 'paddock'].includes(s.vis), s.id + ' vis');
    assert.ok(Number.isFinite(s.exposure) && s.exposure >= 0, s.id + ' exposure');
    assert.equal(slotById[s.id], s);
  }
  assert.deepEqual([...SLOT_IDS], SLOTS.map(s => s.id));
});

ok('ids named in the contract exist', () => {
  for (const id of ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'airbox', 'halo', 'chassis', 'rwEndplate', 'fwEndplate', 'cockpit', 'mirror', 'floor', 'suitChest', 'suitArm', 'helmetVisor', 'helmetSide', 'garage', 'cap', 'teamShirt'])
    assert.ok(slotById[id], 'missing slot ' + id);
});

ok('the original car positions still sum to 100 and keep their class and exposure', () => {
  const v1 = SLOTS.filter(s => s.area === 'car' && M.SLOT_IDS_V1.includes(s.id));
  assert.equal(v1.reduce((a, s) => a + s.exposure, 0), 100);
  const prime = SLOTS.filter(s => s.cls === 'prime').map(s => s.id);
  assert.deepEqual(prime.sort(), ['engineCover', 'rearWing', 'sidepod']);
  for (const id of M.SLOT_IDS_V1) assert.ok(slotById[id], 'released slot ' + id + ' still exists');
  assert.equal(M.SLOT_IDS_V1.length, 24);
  assert.equal(slotById.sidepod.exposure, 19); assert.equal(slotById.mirror.exposure, 1); assert.equal(slotById.suitChest.cls, 'major');
});

ok('update 2 positions exist with a visibility class', () => {
  const need = ['wheelCover', 'engineFin', 'frontWingFlap', 'rearWingBack', 'chassisTop', 'headrest', 'sidepodTop', 'bargeboard', 'helmetTop', 'helmetFront', 'helmetRear',
    'suitCollar', 'suitShoulder', 'suitForearm', 'suitBelt', 'suitLeg', 'suitBack', 'gloves', 'boots', 'driverCap', 'teamShirtSleeve', 'teamShirtBack', 'capSide', 'teamJacket',
    'crewSuit', 'crewHelmet', 'headset', 'garageBoard', 'pitGantry', 'pitWall', 'backdrop', 'transporter', 'hospitality'];
  for (const id of need) assert.ok(slotById[id], 'missing slot ' + id);
  assert.ok(SLOTS.length >= 50);
  for (const s of SLOTS) if (s.area === 'car' || s.area === 'helmet') assert.equal(s.vis, 'tv', s.id);
  for (const id of ['boots', 'suitBelt', 'teamJacket', 'transporter', 'hospitality', 'backdrop']) assert.equal(slotById[id].vis, 'paddock', id);
  assert.equal(slotById.garageBoard.cls, 'board');
  assert.ok(SLOTS.some(s => s.cls === 'trim'));
});

ok('a save from the released build resolves: its 24 entries win, new ids fall back to the default', () => {
  const old = {}; for (const id of M.SLOT_IDS_V1) old[id] = id === 'sidepod' ? 'bmw' : id === 'halo' ? null : defaultSlots('williams')[id];
  const r = resolveSlots({ id: 'williams', livery: { slots: old } });
  assert.deepEqual(Object.keys(r).sort(), [...SLOT_IDS].sort());
  assert.equal(r.sidepod, 'bmw'); assert.equal(r.halo, null);
  for (const id of SLOT_IDS) if (!M.SLOT_IDS_V1.includes(id)) assert.equal(r[id], defaultSlots('williams')[id], id);
});

ok('every slot has a view; the race scene positions have a real default on every team', () => {
  for (const id of SLOT_IDS) assert.ok(typeof M.SLOT_VIEW[id] === 'string', 'SLOT_VIEW ' + id);
  for (const t of ['ferrari', 'mclaren', 'mercedes', 'redbull', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac']) {
    const d = defaultSlots(t);
    for (const id of ['crewSuit', 'crewHelmet', 'pitGantry', 'pitWall', 'garage', 'suitBack']) assert.ok(d[id], t + ' ' + id);
    assert.equal(d.crewSuit, d.suitChest); assert.equal(d.pitGantry, d.garage); assert.equal(d.garageBoard, null);
  }
});

ok('the crown art carried in js/helmet.js is the official files, byte for byte', () => {
  const src = fs.readFileSync(new URL('../js/helmet.js', import.meta.url), 'utf8');
  for (const [name, file] of [['PPLX_MARK_SVG_B64', 'perplexity-mark-offblack.svg'], ['PPLX_WORD_SVG_B64', 'perplexity-wordmark-offblack.svg']]) {
    const m = src.match(new RegExp('const ' + name + " = '([A-Za-z0-9+/=]+)';"));
    assert.ok(m, name + ' present');
    assert.ok(Buffer.from(m[1], 'base64').equals(fs.readFileSync(new URL('../assets/brand/' + file, import.meta.url))), name + ' equals ' + file);
  }
  assert.ok(!/slots\.helmetTop/.test(src.slice(src.indexOf('function paintHamilton'), src.indexOf('function paintGeneric'))), 'paintHamilton never reads helmetTop');
});

ok('Hamilton carries Perplexity on the crown personally, whatever the team', () => {
  assert.equal(M.personalMark('hamilton', 'helmetTop'), 'perplexity');
  assert.equal(M.slotLocked('hamilton', 'helmetTop'), true);
  assert.equal(M.personalMark('hamilton', 'helmetSide'), null);
  assert.equal(M.personalMark('leclerc', 'helmetTop'), null);
  assert.equal(typeof M.LOCK_REASON.hamilton.helmetTop, 'string');
});

ok('defaultSlots covers every slot for the 11 teams', () => {
  for (const t of TEAM_IDS) {
    const d = defaultSlots(t);
    assert.deepEqual(Object.keys(d).sort(), [...SLOT_IDS].sort(), t);
    for (const [k, v] of Object.entries(d)) assert.ok(v === null || (typeof v === 'string' && /^[a-z0-9]+$/.test(v)), t + '.' + k + ' = ' + v);
    assert.ok(d.sidepod && d.rearWing, t + ' has its sidepod and rear wing filled');
    assert.notEqual(defaultSlots(t), d, 'defaultSlots returns a fresh object');
    const brands = realBrands(t);
    for (const v of Object.values(d)) if (v) assert.ok(brands.includes(v), t + ' realBrands has ' + v);
    for (const [slot, brand] of realPlacements(t)) assert.equal(d[slot], brand, t + ' ' + slot);
  }
  assert.equal(defaultSlots('ferrari').sidepod, 'shell');
  assert.equal(defaultSlots('ferrari').engineCover, 'hp');
  assert.equal(defaultSlots('ferrari').helmetVisor, 'hp');
  assert.equal(defaultSlots('mclaren').rearWing, 'mastercard');
  assert.deepEqual(Object.values(defaultSlots('nobody')).filter(Boolean), []);
});

ok('resolveSlots applies overrides, null empties a slot', () => {
  const base = defaultSlots('ferrari');
  assert.deepEqual(resolveSlots({ id: 'ferrari' }), base);
  assert.deepEqual(resolveSlots({ id: 'ferrari', livery: {} }), base);
  const r = resolveSlots({ id: 'ferrari', livery: { slots: { sidepod: 'bmw', rearWing: null, bogus: 'x' } } });
  assert.equal(r.sidepod, 'bmw'); assert.equal(r.rearWing, null); assert.equal(r.engineCover, base.engineCover);
  assert.ok(!('bogus' in r));
});

ok('designs', () => {
  assert.ok(DESIGNS.length >= 2);
  for (const t of TEAM_IDS) {
    const d = designsFor(t);
    assert.ok(d.length >= 2, t + ' has an alternative design');
    assert.equal(d[0].id, 'real');
    for (const x of d) { assert.equal(typeof x.id, 'string'); assert.equal(typeof x.label, 'string'); }
  }
});

// ---- update 5: more partner positions on the nose, the race suit front and legs, the team shirt and jacket fronts and the helmet
const U5 = { noseTip: 'car', noseUpper: 'car', suitChestLower: 'suit', suitAbdomen: 'suit', suitSide: 'suit', suitHip: 'suit', suitKnee: 'suit', suitShin: 'suit',
  teamShirtUpper: 'kit', teamShirtLower: 'kit', teamShirtCollar: 'kit', teamJacketUpper: 'kit', teamJacketLower: 'kit', teamJacketSleeve: 'kit', helmetChinSide: 'helmet', helmetLowerSide: 'helmet' };
// every position that existed before update 5: id:area:class:exposure:visibility. None of these may change.
const BEFORE_U5 = 'sidepod:car:prime:19:tv engineCover:car:prime:15:tv rearWing:car:prime:13:tv nose:car:major:7:tv frontWing:car:major:6:tv airbox:car:major:6:tv halo:car:major:5:tv chassis:car:major:5:tv sidepodLower:car:major:5:tv rwEndplate:car:minor:4:tv fwEndplate:car:minor:3:tv cockpit:car:minor:3:tv engineCoverRear:car:minor:3:tv noseSide:car:minor:2:tv rwEndplateLower:car:minor:2:tv floor:car:minor:1:tv mirror:car:minor:1:tv sidepodTop:car:minor:3:tv rearWingBack:car:minor:3:tv engineFin:car:minor:3:tv wheelCover:car:minor:2:tv chassisTop:car:minor:2:tv frontWingFlap:car:minor:2:tv headrest:car:trim:1:tv bargeboard:car:trim:1:tv suitChest:suit:major:6:tv suitArm:suit:minor:3:tv suitShoulder:suit:minor:3:tv suitCollar:suit:trim:1:tv suitForearm:suit:minor:2:tv gloves:suit:minor:2:tv driverCap:suit:minor:2:tv suitBack:suit:minor:2:paddock suitLeg:suit:minor:2:paddock suitBelt:suit:trim:1:paddock boots:suit:trim:1:paddock helmetVisor:helmet:minor:3:tv helmetSide:helmet:minor:2:tv helmetTop:helmet:minor:3:tv helmetFront:helmet:minor:2:tv helmetRear:helmet:trim:1:tv garage:kit:minor:2:tv cap:kit:minor:2:paddock teamShirt:kit:minor:2:paddock crewSuit:kit:minor:3:tv crewHelmet:kit:minor:2:tv pitGantry:kit:minor:3:tv pitWall:kit:minor:2:tv headset:kit:trim:1:paddock teamShirtBack:kit:trim:1:paddock teamShirtSleeve:kit:trim:1:paddock capSide:kit:trim:1:paddock teamJacket:kit:minor:2:paddock backdrop:kit:minor:2:paddock transporter:kit:trim:1:paddock hospitality:kit:trim:1:paddock garageBoard:kit:board:1:paddock';

ok('update 5: the 16 new positions exist in the right area, 73 in all before update 11, ids unique', () => {
  assert.equal(SLOTS.length - (M.SLOT_IDS_U11 || []).length - (M.SLOT_IDS_U16 || []).length - M.SLOT_IDS_U17.length, 73);
  assert.equal(new Set(SLOT_IDS).size, SLOTS.length);
  assert.deepEqual([...M.SLOT_IDS_U5].sort(), Object.keys(U5).sort());
  for (const [id, area] of Object.entries(U5)) {
    const s = slotById[id]; assert.ok(s, 'missing slot ' + id); assert.equal(s.area, area, id + ' area');
    assert.ok(['minor', 'trim'].includes(s.cls), id + ' is a small position'); assert.ok(s.exposure >= 1 && s.exposure <= 3, id + ' exposure');
    assert.ok(!/[\u2014!]/.test(s.label), id + ' label');
  }
  // seen on TV: the nose and the helmet; paddock level: the legs, the jacket and the shirt
  for (const id of ['noseTip', 'noseUpper', 'helmetChinSide', 'helmetLowerSide']) assert.equal(slotById[id].vis, 'tv', id);
  for (const id of ['suitShin', 'suitKnee', 'suitHip', 'teamJacketLower', 'teamJacketUpper', 'teamJacketSleeve', 'teamShirtLower']) assert.equal(slotById[id].vis, 'paddock', id);
  assert.ok(slotById.noseTip.exposure >= slotById.noseUpper.exposure && slotById.helmetChinSide.exposure >= slotById.helmetLowerSide.exposure);
});

ok('update 5: every older position keeps its id, area, class, exposure and visibility', () => {
  for (const row of BEFORE_U5.split(' ')) {
    const [id, area, cls, exposure, vis] = row.split(':'), s = slotById[id];
    assert.ok(s, 'slot ' + id + ' still exists');
    assert.deepEqual([s.area, s.cls, String(s.exposure), s.vis], [area, cls, exposure, vis], id);
  }
  assert.equal(BEFORE_U5.split(' ').length + Object.keys(U5).length, SLOTS.length - (M.SLOT_IDS_U11 || []).length - (M.SLOT_IDS_U16 || []).length - M.SLOT_IDS_U17.length);
});

ok('update 5: the new positions are empty on every team by default and in an older save, and nothing placed moves', () => {
  for (const t of TEAM_IDS) {
    const d = defaultSlots(t);
    for (const id of Object.keys(U5)) assert.equal(d[id], null, t + ' ' + id + ' has no real placement on record');
    // a save written before update 5: all its entries win, the new ids resolve to empty
    const old = {}; for (const row of BEFORE_U5.split(' ')) { const id = row.split(':')[0]; old[id] = id === 'nose' ? 'perplexity' : d[id]; }
    const r = resolveSlots({ id: t, livery: { slots: old } });
    for (const id of Object.keys(old)) assert.equal(r[id], old[id], t + ' ' + id);
    for (const id of Object.keys(U5)) assert.equal(r[id], null, t + ' ' + id);
  }
  assert.equal(resolveSlots({ id: 'ferrari', livery: { slots: { noseTip: 'ibm', helmetChinSide: 'shell' } } }).noseTip, 'ibm');
});

ok('every position has a painter that draws it', () => {
  const read = f => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  const livery = read('livery.js'), helmet = read('helmet.js'), kit = read('kit2d.js'), car = read('car.js');
  const geom = livery.slice(livery.indexOf('const GEOM = {'), livery.indexOf('const TEAM_GEOM = {'));
  for (const s of SLOTS) {
    if (s.area === 'car') assert.ok(new RegExp('\\n  ' + s.id + ': \\{ f: ').test(geom) || livery.includes(".slot('" + s.id + "'") || car.includes(').' + s.id + ' '), 'car painter has a safe area for ' + s.id);
    else if (s.area === 'helmet') { assert.ok(helmet.includes('slots.' + s.id), 'helmet painter reads ' + s.id); assert.ok(new RegExp('\\b' + s.id + ': \\[').test(kit), '2D helmet views know where ' + s.id + ' sits'); }
    else assert.ok(kit.includes("'" + s.id + "'"), '2D kit draws ' + s.id);
  }
  // Hamilton's art takes the two new helmet positions and still never reads the crown position
  const ham = helmet.slice(helmet.indexOf('function paintHamilton'), helmet.indexOf('function paintGeneric'));
  assert.ok(ham.includes('slots.helmetChinSide') && ham.includes('slots.helmetLowerSide'));
  assert.ok(!/slots\.helmetTop/.test(ham));
});

// The user's real career from the released build (read only): through the normal load path every saved position
// keeps its brand (an emptied one stays empty) and every new position resolves to something defined.
const FIX = new URL('../dev/fixtures/user-released-save.json', import.meta.url);
if (fs.existsSync(FIX)) {
  const raw = JSON.parse(fs.readFileSync(FIX, 'utf8'));
  const G = await import('../js/mgr/game.js');
  const st = G.deserialize(JSON.stringify(raw));
  ok('released save: all 24 saved positions of the 11 teams survive loading, new ids resolve', () => {
    assert.equal(st.teamId, raw.teamId);
    for (const id of Object.keys(raw.teams)) {
      const saved = raw.teams[id].livery.slots, tv = G.teamVisual(st, id), r = resolveSlots(tv);
      assert.equal(Object.keys(saved).length, 24, id + ' saved positions');
      for (const k of Object.keys(saved)) assert.equal(r[k] ?? null, saved[k] ?? null, id + ' ' + k);
      for (const k of SLOT_IDS) assert.ok(k in r, id + ' resolves ' + k);
      assert.ok(Array.isArray(tv.livery.board), id + ' partner board list');
      assert.equal(r.garageBoard, null);
    }
    assert.equal(resolveSlots(G.teamVisual(st, 'astonmartin')).nose, 'perplexity');
  });
}

console.log(n + ' checks passed');
