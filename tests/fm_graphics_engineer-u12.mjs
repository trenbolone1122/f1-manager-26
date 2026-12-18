// Update 12 (section E): a twelfth team in the race view. Owner: fm_graphics_engineer.
//   flock -w 900 /tmp/fm-gl-B.lock timeout 1100 node tests/fm_graphics_engineer-u12.mjs [circuit] [parts]
//   parts: any of eleven,found,garage,grid,career,rival (default all). SHOTS=1 keeps the frames in
//   dev/shots/fm_graphics_engineer-u12-test-*.png. OLD=http://localhost:8810 is the frozen copy of 9b65cf3.
// Checks: (1) in Node: the teams of a session (js/scenery/teamlook.js sceneTeams, teamPaints, boxIndexOf) are the
// season list when no team was founded and twelve with one, the box rule is the one of the race model, an id nobody
// knows gets an answer, and at all 25 circuits the twelfth garage fits inside the pit lane. (2) in the browser: with
// eleven teams the pit building, the garages, the grid paint and the triangles of the circuit are the ones of 9b65cf3;
// with a founded team there are twelve garages, twelve crews, 24 cars, the building is one bay longer, the stop and
// the garage of the new team are in the picture in its colours, a career with twelve teams (the player's own and a
// rival's) loads, and nothing logs an error.
import { createRequire } from 'node:module';
import { TEAMS } from '../js/data/season.js';
import { sceneTeams, teamPaints, teamPaint, teamBoardLogo, boxIndexOf, MAX_BOXES } from '../js/scenery/teamlook.js';
import { boxIndexOf as modelBox, CIRCUIT_MODULES } from '../js/race/tracks.js';
import { TrackPath } from '../js/trackpath.js';
const require = createRequire('/home/user/node_modules/');
const { chromium } = require('playwright');
const sharp = require('sharp');
const circuit = process.argv[2] || 'red-bull-ring', parts = (process.argv[3] || 'eleven,found,garage,grid,career,rival').split(',');
const base = process.env.BASE || 'http://localhost:8801', old = process.env.OLD || 'http://localhost:8810';
let fail = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok) { fail++; console.log('  FAIL ' + msg); } };
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------------------------------------------------------- 1. the rules (Node)
{
  const T12 = { name: 'Test Grand Prix', short: 'Test GP', code: 'TGP', color: '#19C3B2', color2: '#101820', livery: { base: '#19C3B2', secondary: '#101820', accent: '#FFFFFF', finish: 'gloss', design: 'classic' } };
  check(MAX_BOXES === 12, 'twelve pit boxes at most');
  check(sceneTeams(null).length === 11 && sceneTeams(null).every((t, i) => t === TEAMS[i]), 'no founded team: the season list, the same objects');
  const all = Object.fromEntries(TEAMS.map(t => [t.id, { ...t }]));
  check(sceneTeams(all).length === 11 && sceneTeams({}).length === 11, 'visuals of the season teams only: eleven teams');
  const st = sceneTeams({ ...all, team12: T12 });
  check(st.length === 12 && st[11].id === 'team12' && st[11].founded === true && st[11].short === 'Test GP' && st[11].code === 'TGP' && eq(st[11].color, '#19C3B2'), 'a founded team is the twelfth: ' + JSON.stringify(st[11]));
  check(st.slice(0, 11).every((t, i) => t === TEAMS[i]), 'the first eleven are the season teams, in order');
  check(sceneTeams({ team12: T12, other: { name: 'Other' } }).length === 12, 'never more than twelve');
  const bare = sceneTeams({ team12: null })[11];
  check(bare && bare.id === 'team12' && typeof bare.name === 'string' && bare.name && /^#[0-9a-f]{6}$/i.test(bare.color) && /^#[0-9a-f]{6}$/i.test(bare.color2), 'a team nobody describes still has a name and colours: ' + JSON.stringify(bare));
  for (const t of TEAMS) check(boxIndexOf(t.id) === modelBox(t.id), 'box of ' + t.id + ' as in the race model');
  check(boxIndexOf('team12') === 11 && modelBox('team12') === 11 && boxIndexOf('anything') === 11 && boxIndexOf(undefined) === 11, 'a founded team stands in box index 11');
  const ps = teamPaints({ team12: T12 });
  check(ps.length === 12 && teamPaints(null).length === 11, 'teamPaints follows the session');
  const p = ps[11];
  check(p.id === 'team12' && p.founded && eq(p.main, '#19C3B2') && eq(p.second, '#101820') && eq(p.box, '#19C3B2') && p.short === 'Test GP' && !p.look && !p.web, 'its paint comes from its visual: ' + JSON.stringify({ main: p.main, second: p.second, box: p.box, short: p.short }));
  check(ps.slice(0, 11).every((q, i) => !q.founded && eq(q.main, teamPaint(TEAMS[i].id, null).main)), 'the season teams are painted as before');
  let logo = 'x'; try { logo = teamBoardLogo(p); } catch (e) { logo = 'threw ' + e.message; }
  check(logo === null || (typeof logo === 'string' && /^data:image\//.test(logo)), 'the board logo of a founded team is its badge or nothing: ' + String(logo).slice(0, 40));
  let q0 = null; try { q0 = teamPaint('team12', null); } catch (e) { q0 = null; }
  check(q0 && /^#[0-9a-f]{6}$/i.test(q0.main) && /^#[0-9a-f]{6}$/i.test(q0.second) && /^#[0-9a-f]{6}$/i.test(q0.box), 'teamPaint answers for an id it does not know');
  // the lane: box 12 one spacing after box 11, inside the full width part of the lane, the building one bay longer and not cut
  for (const id of Object.keys(CIRCUIT_MODULES)) {
    const path = new TrackPath(CIRCUIT_MODULES[id]), pit = path.pit, o = i => path.wrap(pit.boxS(i) - pit.entryS), lim = pit.zoneLen - pit.ramp - 2;
    check(Math.abs(o(11) - o(10) - pit.boxSpacing) < 0.01 && Math.abs(pit.boxS(12) - pit.boxS(11)) < 1e-9, id + ': box 12 is one spacing after box 11 and the last');
    check(o(11) + 15 <= lim + 1e-6, id + ': the building is cut short of the twelfth garage, ' + (lim - o(11)).toFixed(1) + ' m left');
    const b = pit.box(11, {});
    check(b && Number.isFinite(b.s) && Number.isFinite(b.d) && Math.abs(b.d - pit.box(10, {}).d) < 2.5, id + ': box 12 sits in the working lane');
  }
}
console.log(`rules and lanes: ${n} checks, ${fail} failed`);

// ---------------------------------------------------------------- 2. the scene (browser)
// parts 'none': the rules only, no browser
if (!['eleven', 'found', 'garage', 'grid', 'career', 'rival'].some(p => parts.includes(p))) { console.log(fail ? `fm_graphics_engineer-u12: ${fail} of ${n} checks FAILED` : `fm_graphics_engineer-u12: all ${n} checks passed`); process.exit(fail ? 1 : 0); }
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const probe = async page => page.evaluate(() => {
  const v = window.__view, s = v.stats(), scn = v.track.scenery || {}, crew = s.crew || {}, path = v.path, pit = path.pit;
  const pb = scn.pitBuilding || null, cars = v.cars || [];
  // the cars on the grid: how far each stands from its slot
  let off = 0; cars.forEach((c, i) => { const g = path.gridSlot(i, {}); off = Math.max(off, Math.abs(path.delta ? path.delta(c.s, g.s) : c.s - g.s), Math.abs(c.d - g.d)); });
  return {
    errors: window.__errors, stats: { calls: s.calls, tris: s.triangles, q: s.quality, track: s.track ? s.track.tris : null },
    boxes: scn.pitBoxes, garages: (scn.garages || []).length, boards: (scn.garageBoards || []).length, pb: pb ? { o0: +pb.o0.toFixed(3), o1: +pb.o1.toFixed(3) } : null, spacing: pit.boxSpacing,
    stages: crew.stages || '', figures: crew.figures, panels: crew.panels, cells: crew.brandCells, cars: cars.length, teams: [...new Set(cars.map(c => c.teamId))].length, gridOff: +off.toFixed(3),
    frame: window.__frame ? window.__frame() : null, finite: cars.every(c => Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z)),
  };
});
// share of the picture in a colour (within `tol` per channel of the lit colour range of a hue): counts pixels whose hue is the team's
const hueShare = async (buf, rgb) => {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true }), ch = info.channels;
  const hue = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (d < 28) return -1; let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; return h < 0 ? h + 360 : h; };
  const want = hue(rgb[0], rgb[1], rgb[2]); let hit = 0, tot = 0;
  for (let i = 0; i < data.length; i += ch) { tot++; const h = hue(data[i], data[i + 1], data[i + 2]); if (h >= 0 && Math.min(Math.abs(h - want), 360 - Math.abs(h - want)) < 16) hit++; }
  return +(hit / tot).toFixed(4);
};
async function run(name, query, { origin = base, W = 640, H = 400, colour = null } = {}) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  // never write to the real save server from a test page
  await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
  const logs = [];
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver Message|Failed to load resource|willReadFrequently/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  try {
    await page.goto(`${origin}/dev/fm_graphics_engineer-view.html?hud=0&still=1&c=${circuit}&q=low&${query}`);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 200000 });
    const out = await probe(page), shot = await page.screenshot({ timeout: 90000 });
    if (process.env.SHOTS) await sharp(shot).toFile(`dev/shots/fm_graphics_engineer-u12-test-${name}.png`);
    if (colour) out.share = await hueShare(shot, colour);
    check(!out.errors || out.errors.length === 0, name + ': page errors ' + JSON.stringify(out.errors));
    check(logs.length === 0, name + ': console ' + logs.slice(0, 4).join(' | '));
    check(out.stats.calls > 0 && out.stats.tris > 0 && out.finite, name + ': nothing drawn or a car without a place');
    console.log(`${name}: ${JSON.stringify(out.stats)} boxes ${out.boxes} garages ${out.garages} building ${JSON.stringify(out.pb)} crews ${out.stages} cars ${out.cars} teams ${out.teams} panels ${out.panels} cells ${out.cells}${colour ? ' share ' + out.share : ''}`);
    return out;
  } finally { await page.close().catch(() => {}); }
}
const inPicture = (b, size, m = 2) => b && b[0] >= -m && b[1] >= -m && b[2] <= size[0] + m && b[3] <= size[1] + m;
const TEAL = [25, 195, 178];
try {
  let eleven = null;
  if (parts.includes('eleven')) {
    // the released scene: eleven garages, the building where it was. The frozen copy has no pitBoxes, the rest is compared
    eleven = await run('eleven', 'scene=pitstop&cam=pit&focus=hamilton&pt=1.4');
    const o = await run('old', 'scene=pitstop&cam=pit&focus=hamilton&pt=1.4', { origin: old });
    check(eleven.boxes === 11 && eleven.garages === 11 && eleven.stages.length === 11 && eleven.cars === 22 && eleven.teams === 11, 'eleven: eleven garages, crews and teams, 22 cars');
    check(o.boards === eleven.boards && JSON.stringify(o.pb) === JSON.stringify(eleven.pb), 'eleven: the pit building stands where it did at 9b65cf3: ' + JSON.stringify(o.pb) + ' now ' + JSON.stringify(eleven.pb));
    check(o.stats.track === eleven.stats.track, 'eleven: the circuit has the triangles of 9b65cf3: ' + o.stats.track + ' now ' + eleven.stats.track);
    check(JSON.stringify(o.frame.car) === JSON.stringify(eleven.frame.car), 'eleven: the pit stop picture is framed as at 9b65cf3');
  }
  if (parts.includes('found')) {
    const o = await run('found', 'scene=pitstop&cam=pit&found=1&team=team12&focus=tsunoda&pt=1.4', { colour: TEAL });
    check(o.boxes === 12 && o.garages === 12 && o.boards === (eleven ? eleven.boards / 11 * 12 : o.boards) && o.boards % 12 === 0 && o.boards >= 12, 'found: twelve garages, each with its team boards: ' + [o.boxes, o.garages, o.boards]);
    check(o.stages.length === 12 && o.stages[11] === 'w', 'found: twelve crews, the twelfth at work: ' + o.stages);
    check(o.cars === 24 && o.teams === 12, 'found: 24 cars of twelve teams');
    check(o.frame && o.frame.shot === 'pit' && inPicture(o.frame.car, o.frame.size), 'found: the stop of the new team is in the picture: ' + JSON.stringify(o.frame && o.frame.car));
    check(o.share > 0.03, 'found: its crew and garage are in its colour (teal share ' + o.share + ')');
    if (eleven) {
      check(Math.abs(o.pb.o0 - eleven.pb.o0) < 0.01 && Math.abs(o.pb.o1 - eleven.pb.o1 - o.spacing) < 0.01, 'found: the building is one bay longer at the pit exit end: ' + JSON.stringify(eleven.pb) + ' -> ' + JSON.stringify(o.pb));
      check(o.stats.track > eleven.stats.track, 'found: the circuit gained the twelfth garage');
      check(o.cells >= eleven.cells + 1 && o.panels >= eleven.panels, 'found: the new team has its own mark in the lane: cells ' + eleven.cells + ' -> ' + o.cells);
    }
  }
  if (parts.includes('garage')) {
    const o = await run('garage', 'scene=garage&cam=pit&found=1&team=team12&focus=tsunoda', { colour: TEAL });
    check(o.frame && inPicture(o.frame.car, o.frame.size) && o.frame.board && inPicture(o.frame.board, o.frame.size), 'garage: the car and the team board of the new team are in the picture: ' + JSON.stringify(o.frame));
    check(o.share > 0.3, 'garage: the garage is in the colour of the new team (teal share ' + o.share + ')');
  }
  if (parts.includes('grid')) {
    const o = await run('grid', 'scene=grid&cam=tv&found=1&team=team12&focus=tsunoda');
    check(o.cars === 24 && o.gridOff < 0.5, 'grid: 24 cars, each on its slot (worst ' + o.gridOff + ' m)');
  }
  if (parts.includes('career')) {
    // the player's own founded team, in the first weekend of its first season
    const o = await run('career', 'scene=garage&cam=pit&state=twelve-player-weekend&team=team12');
    check(o.boxes === 12 && o.garages === 12 && o.cars === 24 && o.teams === 12 && o.stages.length === 12, 'career: twelve teams, 24 cars: ' + [o.boxes, o.garages, o.cars, o.teams]);
    check(o.frame && inPicture(o.frame.car, o.frame.size) && o.frame.board && inPicture(o.frame.board, o.frame.size), 'career: the car and the team board are in the picture');
  }
  if (parts.includes('rival')) {
    // a rival founded the team: the player's stop, the new garage further down the lane
    const o = await run('rival', 'scene=pitstop&cam=pit&state=twelve-rival-weekend&team=williams&focus=sainz&pt=1.4');
    check(o.boxes === 12 && o.garages === 12 && o.cars === 24 && o.teams === 12 && o.stages.length === 12, 'rival: twelve teams, 24 cars: ' + [o.boxes, o.garages, o.cars, o.teams]);
  }
} catch (e) { fail++; console.log('  FAIL exception ' + (e && e.stack || e)); }
finally { await browser.close().catch(() => {}); }
console.log(fail ? `fm_graphics_engineer-u12: ${fail} of ${n} checks FAILED` : `fm_graphics_engineer-u12: all ${n} checks passed`);
process.exit(fail ? 1 : 0);
