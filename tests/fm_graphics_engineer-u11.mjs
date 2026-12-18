// Update 11: the new garage and pit wall positions and the two-row partner board in the race view. Owner: fm_graphics_engineer.
//   flock -w 900 /tmp/fm-gl-B.lock timeout 900 node tests/fm_graphics_engineer-u11.mjs [circuit] [parts]
//   parts: any of old,state,sold,low,small (default all). SHOTS=1 keeps the frames in dev/shots/fm_graphics_engineer-u11-test-*.png
//   OLD=http://localhost:8810 is the frozen copy of commit 9b65cf3 the "old" part compares with.
// Checks: (1) in Node: the ten ids are slot ids of js/livery-slots.js and have a cell in the pit atlas, the board rows are
// not positions, boardBands lays the names out as agreed (headline row of 8, two lines of 26, only rows that hold a name).
// (2) in the browser: a career saved by 9b65cf3 with the new positions empty draws the same number of printed plates
// from the same number of atlas cells as that commit, none of them in a new position; its partner names are on the
// wall; with all ten positions sold every one of them has plates at high and at low, the atlas stays within twice its
// width, the board holds 60 names and its logos are drawn; in the garage picture at 869x554 the car, the team board and
// the partner board are inside the frame; nothing logs an error.
import { createRequire } from 'node:module';
import { TEAMS } from '../js/data/season.js';
import * as SLOTS from '../js/livery-slots.js';
import { PIT_SLOTS, BOARD, boardBands, cellAspect } from '../js/scenery/pitlayout.js';
const require = createRequire('/home/user/node_modules/');
const { chromium } = require('playwright');
const sharp = require('sharp');
const circuit = process.argv[2] || 'red-bull-ring', parts = (process.argv[3] || 'old,state,sold,low,small').split(',');
const base = process.env.BASE || 'http://localhost:8801', old = process.env.OLD || 'http://localhost:8810';
let fail = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok) { fail++; console.log('  FAIL ' + msg); } };

// ---------------------------------------------------------------- 1. ids and the board layout (Node)
const NEW = ['garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets', 'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard'];
for (const id of NEW) {
  check(PIT_SLOTS.includes(id), id + ' is drawn by the pit lane (PIT_SLOTS)');
  check(SLOTS.SLOT_IDS.includes(id) && SLOTS.SLOT_IDS_U11.includes(id), id + ' is a slot id of update 11 in js/livery-slots.js');
  check(cellAspect(id) > 1 && cellAspect(id) < 8, id + ' has a cell in the atlas');
}
check(!PIT_SLOTS.includes('boardTop') && !PIT_SLOTS.includes('boardRow') && !PIT_SLOTS.includes('pitJack') && !PIT_SLOTS.includes('beamWing'), 'the board rows are not positions; pitJack and beamWing do not exist');
check(SLOTS.BOARD_PLACES && SLOTS.BOARD_PLACES.boardTop === BOARD.maxTop && SLOTS.BOARD_PLACES.boardRow === BOARD.maxRow, 'the board holds 8 and 52 names, as the slot registry says');
for (const t of TEAMS) { const d = SLOTS.defaultSlots(t.id); check(NEW.every(id => !d[id]), 'the new positions are empty in the real layout of ' + t.id); }
const ids = (p, k) => Array.from({ length: k }, (_, i) => p + i);
{
  const e = boardBands(null), e2 = boardBands({ top: [], row: [] });
  check(e.names === 0 && e.height === 0 && e.bands.length === 0 && e2.names === 0 && e2.bands.length === 0, 'no names: no board');
  const full = boardBands({ top: ids('t', 8), row: ids('r', 52) });
  check(full.names === 60 && full.bands.length === 3 && full.bands[0].kind === 'top' && full.bands[0].ids.length === 8 && full.bands[1].ids.length === 26 && full.bands[2].ids.length === 26, 'full board: 8 over two lines of 26 ' + JSON.stringify(full.bands.map(b => [b.kind, b.ids.length])));
  check(Math.abs(full.height - (BOARD.top + 2 * BOARD.line + 2 * BOARD.gap)) < 1e-9 && full.bands.every((b, i) => i === 0 || b.y0 >= full.bands[i - 1].y1), 'full board: ' + full.height.toFixed(2) + ' m high, rows do not overlap');
  check(full.bands[0].y1 - full.bands[0].y0 > 2 * (full.bands[1].y1 - full.bands[1].y0), 'the headline row is more than twice as tall as a standard line');
  check(BOARD.y1 - full.height > 2.55, 'the full board clears the team board below it (bottom at ' + (BOARD.y1 - full.height).toFixed(2) + ' m)');
  const over = boardBands({ top: ids('t', 12), row: ids('r', 70) });
  check(over.names === 60 && over.bands[0].ids.length === 8, 'more names than places: 8 and 52 are shown');
  check(full.logos === 60 && full.bands.every(b => !b.both) && full.bands.every(b => b.at.every((a, i) => a.x > 0 && a.x < BOARD.width && (i === 0 || a.x - b.at[i - 1].x > 0.6))), 'full board: every name once, across the whole wall, at least 0.6 m apart');
  const flat = boardBands({ top: [], row: ids('r', 12) });
  check(flat.names === 12 && flat.bands.length === 1 && flat.bands[0].kind === 'row' && Math.abs(flat.height - BOARD.line) < 1e-9, 'a flat list of 12 (a career from before update 11): one standard line');
  check(flat.bands[0].both && flat.logos === 24 && flat.bands[0].at.filter(a => a.x < BOARD.width / 2).length === 12, 'a row no more than half full hangs in both car bays');
  const mid = b => { const xs = b.at.filter(a => a.x < BOARD.width / 2).map(a => a.x); return (xs[0] + xs[xs.length - 1]) / 2; };
  check(Math.abs(mid(flat.bands[0]) - BOARD.width / 4) < 1e-9, 'and is centred over each bay');
  const some = boardBands({ top: ids('t', 2), row: ids('r', 20) });
  check(some.bands.length === 3 && some.bands.every(b => b.both) && some.bands[1].ids.length === 10 && some.bands[2].ids.length === 10 && some.logos === 44, '2 headline and 20 standard names: two lines of 10, all of it in both bays');
  const two = boardBands({ top: ids('t', 5), row: ids('r', 27) });
  check(two.bands.length === 3 && two.bands[1].ids.length === 14 && two.bands[2].ids.length === 13 && two.bands.every(b => !b.both) && two.logos === 32, '5 headline and 27 standard names: lines of 14 and 13, once across the wall');
  const head = boardBands({ top: ids('t', 3), row: [] });
  check(head.names === 3 && head.bands.length === 1 && head.bands[0].kind === 'top' && head.logos === 6, 'headline names only: one row');
  const dup = boardBands({ top: ['a', 'b', 'a'], row: ['b', 'c', null, 'c'] });
  check(dup.names === 3 && dup.bands[0].ids.join() === 'a,b' && dup.bands[1].ids.join() === 'c', 'a name is on the board once, in its higher row');
}
console.log(`ids and layout: ${n} checks, ${fail} failed`);

// ---------------------------------------------------------------- 2. the scene (browser)
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
// in the page: the crew's numbers, what the visuals hold, and how much of the player's partner board is ink
const probe = async page => page.evaluate(async () => {
  const v = window.__view, s = v.stats(), crew = s.crew || {}, teams = window.__teams || {};
  const NEW = ['garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets', 'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard'];
  let sold = 0, names = 0;
  for (const id in teams) { const lv = teams[id] && teams[id].livery; if (!lv) continue; for (const k of NEW) if (lv.slots && lv.slots[k]) sold++; names += lv.boardRows ? new Set([...(lv.boardRows.top || []), ...(lv.boardRows.row || [])]).size : (lv.board || []).length; }
  let mesh = null; v.scene.traverse(o => { if (o.name === 'pit-board') mesh = o; });
  let ink = null;
  if (mesh && mesh.material.map && mesh.material.map.image) {
    const cv = mesh.material.map.image, g = cv.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, cv.width, cv.height).data;
    const hist = new Map(); for (let i = 0; i < d.length; i += 16) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; hist.set(k, (hist.get(k) || 0) + 1); }
    const flat = [...hist.values()].sort((a, b) => b - a).slice(0, 14).reduce((a, b) => a + b, 0);      // the plain grounds: eleven team colours, the gutter, hairlines
    ink = +(1 - flat / (d.length / 16)).toFixed(4);
  }
  return { crew, sold, names, ink, tris: mesh ? mesh.geometry.index.count / 3 : 0, frame: window.__frame ? window.__frame() : null, errors: window.__errors, stats: { calls: s.calls, tris: s.triangles, q: s.quality } };
});
async function run(name, query, { origin = base, W = 640, H = 400 } = {}) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  // never write to the real save server from a test page
  await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
  const logs = [];
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver Message|Failed to load resource|willReadFrequently/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  try {
    await page.goto(`${origin}/dev/fm_graphics_engineer-view.html?hud=0&still=1&c=${circuit}&team=astonmartin&focus=alonso&${query}`);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 200000 });
    const out = await probe(page);
    if (process.env.SHOTS) await sharp(await page.screenshot({ timeout: 90000 })).toFile(`dev/shots/fm_graphics_engineer-u11-test-${name}.png`);
    check(!out.errors || out.errors.length === 0, name + ': page errors ' + JSON.stringify(out.errors));
    check(logs.length === 0, name + ': console ' + logs.slice(0, 4).join(' | '));
    check(out.stats.calls > 0 && out.stats.tris > 0, name + ': nothing drawn');
    console.log(`${name}: ${JSON.stringify(out.stats)} panels ${out.crew.panels} cells ${out.crew.brandCells} atlas ${JSON.stringify(out.crew.brandAtlas)} board ${JSON.stringify(out.crew.board || null)} ink ${out.ink} plates ${JSON.stringify(out.crew.plates || null)}`);
    return out;
  } finally { await page.close().catch(() => {}); }
}
const STATE = 'state=fm_commercial_dept-u10-user';
const SOLD = 'slots=garageHeader:arm,garageWallLeft:cognizant,garageWallRight:valvoline,garageFloor:aramco,garageCabinets:boss,tyreBlankets:pirelli,pitWallCanopy:arm,pitWallScreens:netapp,pitWallSide:cognizant,pitBoard:boss&board=8:52&boards=3:20';
// plates a position has at the full tier and at the light tier (per team that sold it; one bay of two cars)
const PLATES = { garageHeader: [2, 2], garageWallLeft: [1, 1], garageWallRight: [1, 1], garageFloor: [1, 1], garageCabinets: [4, 0], tyreBlankets: [20, 2], pitWallCanopy: [7, 3], pitWallScreens: [7, 1], pitWallSide: [4, 2], pitBoard: [1, 1] };
try {
  let now = null;
  if (parts.includes('state')) {
    // the user's career (1 Jan 2027, Aston Martin, saved before update 11): the new positions are empty, the names are on the wall
    const o = now = await run('state', 'q=low&scene=garage&' + STATE);
    check(o.sold === 0, 'state: no new position holds a brand in a career from before update 11 (' + o.sold + ')');
    check(NEW.every(id => !(o.crew.plates || {})[id]), 'state: no plate in a new position ' + JSON.stringify(o.crew.plates));
    check(o.names > 0 && o.crew.board && o.crew.board.names === o.names, 'state: every name the visuals list is on a wall: ' + o.names + ' listed, ' + (o.crew.board && o.crew.board.names) + ' on the boards');
    check(o.crew.board && o.crew.board.drawn && o.ink > 0.004, 'state: the logos of the boards are drawn (ink ' + o.ink + ')');
    check(o.frame && o.frame.board && o.frame.partners, 'state: the garage picture has the team board and the partner board ' + JSON.stringify(o.frame));
  }
  if (parts.includes('old')) {
    const o = await run('old', 'q=low&scene=garage&' + STATE, { origin: old });
    if (!now) now = await run('state', 'q=low&scene=garage&' + STATE);
    check(o.crew.panels > 0 && o.crew.panels === now.crew.panels, 'old: as many printed plates as commit 9b65cf3: ' + o.crew.panels + ' then, ' + now.crew.panels + ' now');
    check(o.crew.brandCells === now.crew.brandCells, 'old: as many atlas cells as commit 9b65cf3: ' + o.crew.brandCells + ' then, ' + now.crew.brandCells + ' now');
    check(JSON.stringify(o.crew.brandAtlas) === JSON.stringify(now.crew.brandAtlas), 'old: the atlas has the size of commit 9b65cf3: ' + JSON.stringify(o.crew.brandAtlas) + ' then, ' + JSON.stringify(now.crew.brandAtlas) + ' now');
  }
  if (parts.includes('sold')) {
    const o = await run('sold', 'q=high&scene=pitstop&cam=pit&' + STATE + '&' + SOLD);
    for (const id of NEW) check(((o.crew.plates || {})[id] || 0) >= PLATES[id][0], 'sold, high: ' + id + ' has ' + ((o.crew.plates || {})[id] || 0) + ' plates, at least ' + PLATES[id][0] + ' expected');
    check(o.crew.brandAtlas && o.crew.brandAtlas[1] <= 2 * o.crew.brandAtlas[0], 'sold, high: the atlas is no taller than twice its width ' + JSON.stringify(o.crew.brandAtlas));
    const b = o.crew.board;
    check(b && b.drawn && b.names === 60 + 10 * 23 && b.logos === 60 + 10 * 46, 'sold, high: 60 names for the player and 23 for each rival (in both bays), every logo placed ' + JSON.stringify(b));
    check(b && b.size[0] <= 2048 && b.size[1] <= 2048, 'sold, high: the board texture is no larger than 2048 square ' + JSON.stringify(b && b.size));
    check(o.ink > 0.03, 'sold, high: the boards carry logos (ink ' + o.ink + ')');
    check(o.tris === 2 * (2 + 10), 'sold, high: one mesh, two pieces for the player and one for each rival (' + o.tris + ' triangles)');
  }
  if (parts.includes('low')) {
    const o = await run('low', 'q=low&scene=garage&' + STATE + '&' + SOLD);
    for (const id of NEW) { const k = (o.crew.plates || {})[id] || 0; check(PLATES[id][1] ? k >= PLATES[id][1] : k === 0, 'sold, low: ' + id + ' has ' + k + ' plates, ' + (PLATES[id][1] ? 'at least ' + PLATES[id][1] : 'none') + ' expected'); }
    check(o.crew.brandAtlas && o.crew.brandAtlas[0] === 1024 && o.crew.brandAtlas[1] <= 2048, 'sold, low: the atlas stays at 1024 wide, no taller than twice that ' + JSON.stringify(o.crew.brandAtlas));
    const b = o.crew.board;
    check(b && b.drawn && b.logos === 60 + 10 * 6, 'sold, low: the player has all 60 names, the rivals their headline row (in both bays) ' + JSON.stringify(b));
    check(b && b.size[0] === 1024 && b.size[1] <= 1024, 'sold, low: the board texture is 1024 wide ' + JSON.stringify(b && b.size));
  }
  if (parts.includes('small')) {
    // the user's window: 869x554, the full board above the car
    const W = 869, H = 554, o = await run('small', 'q=med&scene=garage&' + STATE + '&' + SOLD, { W, H });
    const f = o.frame || {}, inside = r => r && r[0] >= -2 && r[1] >= -2 && r[2] <= W + 2 && r[3] <= H + 2;
    check(inside(f.car), 'small: the car is whole in the picture ' + JSON.stringify(f.car));
    check(inside(f.board), 'small: the team board is whole in the picture ' + JSON.stringify(f.board));
    check(f.partners && f.partners[1] >= -2 && f.partners[3] <= H, 'small: the partner board is in the picture from its top edge down ' + JSON.stringify(f.partners));
    check(f.partners && f.car && f.partners[3] <= f.car[1] + 40, 'small: the car does not stand in front of the partner board ' + JSON.stringify([f.partners, f.car]));
    check(o.crew.board && o.crew.board.drawn && o.ink > 0.03, 'small: the logos are drawn (ink ' + o.ink + ')');
  }
} catch (e) { fail++; console.log('  FAIL exception ' + (e && e.stack || e)); }
finally { await browser.close().catch(() => {}); }
console.log(fail ? `fm_graphics_engineer-u11: ${fail} of ${n} checks FAILED` : `fm_graphics_engineer-u11: all ${n} checks passed`);
process.exit(fail ? 1 : 0);
