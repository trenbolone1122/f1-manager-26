// Update 10, section A: the race scene follows the team visual's look (Alpine as Gucci Racing). Owner: fm_graphics_engineer.
//   flock -w 900 /tmp/fm-gl-B.lock timeout 600 node tests/fm_graphics_engineer-u10.mjs [circuit] [parts]
//   parts: any of base,look,paint,state,high (default all). SHOTS=1 keeps the frames in dev/shots/fm_graphics_engineer-u10-test-*.png
// Checks: (1) js/scenery/teamlook.js in Node: no visual = the season data, a look = its colours, logo and web stripe,
// the player's repaint wins. (2) in the browser: crew kit and surface colours of all eleven teams without a look are
// the values of HEAD bd2f074; with the look only Alpine changes; the team boards of the other ten teams are pixel
// identical; the Alpine board is black with gold and the web stripe; the garage frame is black, gold, green and red
// where it was blue; a repaint by the player removes the look; nothing logs an error at low or high.
import { createRequire } from 'node:module';
import { TEAMS } from '../js/data/season.js';
import { teamPaint, teamPaints, teamBoardLogo } from '../js/scenery/teamlook.js';
import * as SLOTS from '../js/livery-slots.js';
const require = createRequire('/home/user/node_modules/');
const { chromium } = require('playwright');
const sharp = require('sharp');
const circuit = process.argv[2] || 'red-bull-ring', parts = (process.argv[3] || 'base,look,paint,state,high').split(',');
const base = process.env.BASE || 'http://localhost:8801';
let fail = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok) { fail++; console.log('  FAIL ' + msg); } };
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------------------------------------------------------- 1. the paint rules (Node)
const LOOK = SLOTS.TEAM_LOOKS && SLOTS.TEAM_LOOKS.alpine && SLOTS.TEAM_LOOKS.alpine.gucci;
check(!!LOOK && typeof SLOTS.lookOf === 'function', 'TEAM_LOOKS.alpine.gucci and lookOf exist in js/livery-slots.js');
for (const t of TEAMS) {
  const p = teamPaint(t.id, null);
  check(eq(p.main, t.color) && eq(p.second, t.color2) && eq(p.box, t.color) && !p.look && !p.web && !p.crew && !p.ink && p.logo === t.id && p.short === t.short, 'no visual: ' + t.id + ' is the season data ' + JSON.stringify(p));
  const q = teamPaint(t.id, Object.assign({}, t));
  check(eq(q.main, t.color) && eq(q.second, t.color2) && !q.look && q.logo === t.id, 'plain visual: ' + t.id + ' is the season data');
  check(teamBoardLogo(p) === null || typeof teamBoardLogo(p) === 'string', 'board logo of ' + t.id);
}
check(teamPaints(null).length === 11 && teamPaints(null).every((p, i) => p.id === TEAMS[i].id), 'teamPaints: eleven teams in box order');
const gv = LOOK ? { id: 'alpine', short: 'Alpine', look: 'gucci', logo: LOOK.logo, color: LOOK.color, color2: LOOK.color2 } : null;
if (LOOK) {
  const p = teamPaint('alpine', gv);
  check(eq(p.main, LOOK.livery.base) && eq(p.second, LOOK.color) && eq(p.box, LOOK.color) && eq(p.ink, LOOK.color), 'look: black surfaces, gold second, gold pit box paint and lettering ' + JSON.stringify([p.main, p.second, p.box, p.ink]));
  check(p.logo === 'alpine-gucci' && p.look === LOOK && p.crew === LOOK.crew, 'look: logo alpine-gucci, crew kit of the look');
  check(Array.isArray(p.web) && p.web.length === 3 && eq(p.web[0], LOOK.web[0]) && eq(p.web[1], LOOK.web[1]) && eq(p.web[2], LOOK.web[2]) && eq(p.web[0], p.web[2]), 'look: web stripe green, red, green');
  const bl = teamBoardLogo(p); check(bl === null || typeof bl === 'string', 'look: board logo never throws, missing art falls back');
  const o = teamPaint('alpine', Object.assign({}, gv, { livery: { colors: { base: '#aa2222', secondary: '#ffffff' } } }));
  check(eq(o.main, '#aa2222') && eq(o.second, '#ffffff') && o.own && !o.look && !o.web && !o.crew && !o.ink && o.logo === 'alpine-gucci', 'repaint by the player wins over the look ' + JSON.stringify([o.main, o.second, o.logo]));
  const w = teamPaint('ferrari', { id: 'ferrari', look: 'gucci' });
  check(!w.look && eq(w.main, TEAMS.find(t => t.id === 'ferrari').color), 'a look id another team does not have is ignored');
  const idx = TEAMS.findIndex(t => t.id === 'alpine'), all = teamPaints({ alpine: gv });
  check(all.every((q, i) => i === idx ? !!q.look : !q.look && eq(q.main, TEAMS[i].color)), 'teamPaints: only Alpine changes');
}
console.log(`paint rules: ${n} checks, ${fail} failed`);

// ---------------------------------------------------------------- 2. the scene (browser)
// crew and surface colours of HEAD bd2f074 (pitBrandInputs(null)): main kit second accent helm stripe | crewSuit crewHelmet pitGantry pitWall garage garageBar
const HEAD = {
  mclaren: '#ff8000 #f47a0a #1d202b #f1f1f2 #f47a0a #f1f1f2 #f47a0a #f47a0a #ff8000 #ff8000 #ff8000 #1d202b',
  ferrari: '#e8002d #d0101c #ffffff #f1f1f2 #d0101c #f1f1f2 #d0101c #d0101c #e8002d #e8002d #e8002d #ffffff',
  redbull: '#3671c6 #1c2b63 #11205e #eef0f2 #e6e8ec #3671c6 #1c2b63 #e6e8ec #3671c6 #3671c6 #3671c6 #11205e',
  mercedes: '#27f4d2 #2a2f36 #0b0d12 #eef0f2 #e6e8ec #27f4d2 #2a2f36 #e6e8ec #27f4d2 #27f4d2 #0b0d12 #27f4d2',
  astonmartin: '#229971 #0e6a52 #cedc00 #f1f1f2 #0e6a52 #f1f1f2 #0e6a52 #0e6a52 #229971 #229971 #229971 #cedc00',
  williams: '#1868db #143a8f #ffffff #eef0f2 #e6e8ec #1868db #143a8f #e6e8ec #1868db #1868db #1868db #ffffff',
  audi: '#ff2d00 #8d9197 #aeb0b2 #f1f1f2 #8d9197 #f1f1f2 #8d9197 #8d9197 #ff2d00 #ff2d00 #ff2d00 #aeb0b2',
  alpine: '#00a1e8 #1f6fd0 #ff87bc #f1f1f2 #1f6fd0 #f1f1f2 #1f6fd0 #1f6fd0 #00a1e8 #00a1e8 #00a1e8 #ff87bc',
  haas: '#dee1e2 #e6e7e9 #e00024 #e00024 #eceef1 #e00024 #e6e7e9 #eceef1 #dee1e2 #dee1e2 #e00024 #dee1e2',
  racingbulls: '#6692ff #e9ebf0 #ffffff #6692ff #eceef1 #6692ff #e9ebf0 #eceef1 #6692ff #6692ff #6692ff #ffffff',
  cadillac: '#aaaaad #d8dadd #111111 #111111 #eceef1 #111111 #d8dadd #eceef1 #aaaaad #aaaaad #aaaaad #111111',
};
// colour classes of a frame or a board, sRGB 0..255
const KIND = {
  blue: (r, g, b) => b > 165 && g > 110 && b - r > 70,
  dark: (r, g, b) => Math.max(r, g, b) < 100 && Math.max(r, g, b) - Math.min(r, g, b) < 30,
  gold: (r, g, b) => r > 140 && r < 245 && g > 100 && g < 205 && b > 35 && b < 150 && r - g > 18 && g - b > 28,
  red: (r, g, b) => r > 140 && g < 90 && b < 95 && r - g > 90,
  green: (r, g, b) => g > r + 18 && g > b + 8 && g > 45 && g < 150 && r < 70,
};
const share = (data, ch, W, x0, y0, x1, y1) => {
  const out = { blue: 0, dark: 0, gold: 0, red: 0, green: 0 }; let tot = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * ch, r = data[o], g = data[o + 1], b = data[o + 2]; tot++; for (const k in KIND) if (KIND[k](r, g, b)) out[k]++; }
  for (const k in out) out[k] = +(out[k] / tot).toFixed(4);
  return out;
};
// in the page: crew colours of every team and what the team boards of the sign atlas hold
const probe = async page => page.evaluate(async () => {
  const m = await import('../js/race/pitcrew.js'), v = window.__view, r = m.pitBrandInputs(window.__teams), hx = c => '#' + c.getHexString();
  const cols = {}, web = {};
  r.teamsHere.forEach((t, i) => {
    const c = r.colsOf[i], s = r.surfaces[i];
    cols[t.id] = [hx(c.main), hx(c.kit), hx(c.second), hx(c.accent), hx(c.helm), hx(c.stripe), s.crewSuit, s.crewHelmet, s.pitGantry, s.pitWall, s.garage, s.garageBar].join(' ');
    web[t.id] = c.web ? c.web.map(hx) : null;
  });
  const signs = v.track.signs, cv = signs.canvas, g = cv.getContext('2d', { willReadFrequently: true }), boards = {};
  for (const t of r.teamsHere) {
    const u = signs.uv('team:' + t.id), x = Math.round(u[0] * cv.width), y = Math.round((1 - u[3]) * cv.height), w = Math.round((u[2] - u[0]) * cv.width), h = Math.round((u[3] - u[1]) * cv.height);
    const d = g.getImageData(x, y, w, h).data; let hash = 2166136261;
    for (let i = 0; i < d.length; i++) hash = Math.imul(hash ^ d[i], 16777619) >>> 0;
    boards[t.id] = { hash, w, h, px: Array.from(d) };
  }
  const s = v.stats();
  return { cols, web, boards, errors: window.__errors, stats: { calls: s.calls, tris: s.triangles, q: s.quality } };
});
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const W = 640, H = 400;
async function run(name, query) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  // never write to the real save server from a test page
  await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
  const logs = [];
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver Message|Failed to load resource|willReadFrequently/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  try {
    await page.goto(`${base}/dev/fm_graphics_engineer-view.html?hud=0&still=1&c=${circuit}&team=alpine&focus=gasly&${query}`);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    const out = await probe(page);
    const png = await page.screenshot({ timeout: 90000 });
    if (process.env.SHOTS) await sharp(png).toFile(`dev/shots/fm_graphics_engineer-u10-test-${name}.png`);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    out.frame = share(data, info.channels, info.width, 0, 0, info.width, Math.round(info.height * 0.5));       // the back wall and the board, above the car (a career with partner names has the board above the team board in the picture too, update 11, so the web stripe sits lower in the frame)
    for (const id in out.boards) { const b = out.boards[id]; b.all = share(b.px, 4, b.w, 0, 0, b.w, b.h); b.bar = share(b.px, 4, b.w, 0, Math.round(b.h * 0.86), b.w, b.h); delete b.px; }
    check(!out.errors || out.errors.length === 0, name + ': page errors ' + JSON.stringify(out.errors));
    check(logs.length === 0, name + ': console ' + logs.slice(0, 4).join(' | '));
    check(out.stats.calls > 0 && out.stats.tris > 0, name + ': nothing drawn');
    console.log(`${name}: ${JSON.stringify(out.stats)} frame ${JSON.stringify(out.frame)} alpine board ${JSON.stringify(out.boards.alpine.all)} bar ${JSON.stringify(out.boards.alpine.bar)}`);
    return out;
  } finally { await page.close().catch(() => {}); }
}
try {
  let ref = null;
  if (parts.includes('base')) {
    const o = ref = await run('base', 'q=low&scene=garage');
    for (const id in HEAD) check(o.cols[id] === HEAD[id], 'base: crew and surfaces of ' + id + ' as at HEAD: ' + o.cols[id]);
    check(Object.values(o.web).every(w => w === null), 'base: no team has a web stripe');
    check(o.boards.alpine.all.blue > 0.5 && o.boards.alpine.all.gold < 0.01, 'base: the Alpine board is blue ' + JSON.stringify(o.boards.alpine.all));
    check(o.frame.blue > 0.3, 'base: the Alpine garage is blue ' + JSON.stringify(o.frame));
  }
  if (parts.includes('look')) {
    const o = await run('look', 'q=low&scene=garage&look=alpine:gucci');
    for (const id in HEAD) if (id !== 'alpine') check(o.cols[id] === HEAD[id], 'look: ' + id + ' unchanged: ' + o.cols[id]);
    const c = o.cols.alpine.split(' ');
    check(eq(c[0], '#0a0a0c') && eq(c[1], '#0a0a0c') && eq(c[2], '#c8a064'), 'look: Alpine main black, overalls black, second gold: ' + c.slice(0, 3));
    check(eq(c[3], '#c8a064') && eq(c[4], '#0a0a0c') && eq(c[5], '#c8a064'), 'look: Alpine yoke gold, helmet black, stripe gold: ' + c.slice(3, 6));
    check(eq(c[6], '#0a0a0c') && eq(c[7], '#0a0a0c') && eq(c[8], '#0a0a0c') && eq(c[9], '#0a0a0c') && eq(c[10], '#0a0a0c') && eq(c[11], '#c8a064'), 'look: partner surfaces black, the garage bar gold: ' + c.slice(6));
    check(o.web.alpine && o.web.alpine.join() === '#1e5e45,#c4202c,#1e5e45', 'look: Alpine crew carries the web stripe ' + JSON.stringify(o.web.alpine));
    check(Object.keys(o.web).every(id => id === 'alpine' || o.web[id] === null), 'look: no other team has a web stripe');
    if (ref) for (const id in HEAD) if (id !== 'alpine') check(o.boards[id].hash === ref.boards[id].hash, 'look: the board of ' + id + ' is pixel identical');
    const b = o.boards.alpine;
    check(b.all.dark > 0.55 && b.all.blue < 0.005, 'look: the Alpine board is black, no blue ' + JSON.stringify(b.all));
    check(b.all.gold > 0.02, 'look: gold on the Alpine board ' + JSON.stringify(b.all));
    check(b.bar.red > 0.2 && b.bar.green > 0.35, 'look: the web stripe along the bottom of the board ' + JSON.stringify(b.bar));
    check(o.frame.blue < 0.01 && o.frame.dark > 0.4, 'look: the garage is black, no blue ' + JSON.stringify(o.frame));
    check(o.frame.red > 0.004 && o.frame.green > 0.008 && o.frame.gold > 0.004, 'look: the web stripe and gold in the garage ' + JSON.stringify(o.frame));
  }
  if (parts.includes('paint')) {
    const o = await run('paint', 'q=low&scene=garage&look=alpine:gucci&paint=alpine:aa2222:ffffff');
    const c = o.cols.alpine.split(' ');
    check(eq(c[0], '#aa2222') && eq(c[1], '#aa2222') && eq(c[2], '#ffffff') && o.web.alpine === null, 'paint: the repaint wins, no web stripe: ' + c.slice(0, 3));
    check(o.boards.alpine.all.red > 0.5 && o.boards.alpine.bar.green < 0.01, 'paint: the board is the repaint colour ' + JSON.stringify(o.boards.alpine.all));
    for (const id in HEAD) if (id !== 'alpine') check(o.cols[id] === HEAD[id], 'paint: ' + id + ' unchanged');
  }
  if (parts.includes('state')) {
    // the user's career as migrated by this build (1 Jan 2027, Aston Martin): the visuals come from game.teamVisual
    const o = await run('state', 'q=low&scene=garage&state=fm_commercial_dept-u10-user');
    for (const id in HEAD) if (id !== 'alpine') check(o.cols[id] === HEAD[id], 'state: ' + id + ' unchanged: ' + o.cols[id]);
    const c = o.cols.alpine.split(' ');
    check(eq(c[0], '#0a0a0c') && eq(c[1], '#0a0a0c') && eq(c[3], '#c8a064') && eq(c[11], '#c8a064') && o.web.alpine && o.web.alpine.length === 3, 'state: Alpine of the 2027 career is Gucci Racing: ' + c.join(' '));
    check(o.boards.alpine.all.dark > 0.55 && o.boards.alpine.bar.red > 0.2, 'state: the Alpine board is black with the web stripe ' + JSON.stringify(o.boards.alpine.all));
    check(o.frame.blue < 0.01 && o.frame.dark > 0.4 && o.frame.red > 0.004, 'state: the Alpine garage is black with the web stripe ' + JSON.stringify(o.frame));
  }
  if (parts.includes('high')) {
    const o = await run('high', 'q=high&scene=pitstop&cam=pit&look=alpine:gucci');
    check(o.web.alpine && o.web.alpine.length === 3, 'high: the pit stop of the look draws');
    const c = o.cols.alpine.split(' ');
    check(eq(c[1], '#0a0a0c') && eq(c[3], '#c8a064'), 'high: Alpine crew in black and gold');
  }
} catch (e) { fail++; console.log('  FAIL exception ' + (e && e.stack || e)); }
finally { await browser.close().catch(() => {}); }
console.log(fail ? `fm_graphics_engineer-u10: ${fail} of ${n} checks FAILED` : `fm_graphics_engineer-u10: all ${n} checks passed`);
process.exit(fail ? 1 : 0);
