// Batched GPU verification capture for tyre compounds, wear, flat spots, wet look,
// live compound switch, cockpit mirrors, and rival LOD0/1/2/3 + mirror proxy parity.
// Usage: node /tmp/wheels_tyre_proof.mjs --root /root/w/wheels --out out/tyre-proof
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..')));
const OUT = path.resolve(ROOT, arg('out', 'out/tyre-proof'));
fs.mkdirSync(OUT, { recursive: true });
const W = 1600, H = 900;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

const consoleErrors = [];
const pageErrors = [];
const httpErrors = [];
const warnings = [];
page.on('console', m => {
  const t = m.type(), txt = m.text().slice(0, 1500);
  if (t === 'error') consoleErrors.push(`[console.error] ${txt}`);
  else if (t === 'warning') warnings.push(`[console.warn] ${txt}`);
});
page.on('pageerror', e => pageErrors.push('[pageerror] ' + String((e && e.stack) || e).slice(0, 2000)));
page.on('response', r => { if (r.status() >= 400) httpErrors.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`); });

const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=spa&mode=race&auto=1&quality=high&cam=chase&rain=0`;
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });

let started = false;
for (let k = 0; k < 400; k++) {
  const st = await page.evaluate(() => ({
    running: !!(window.__drive && window.__drive.running),
    error: window.__drive && window.__drive.error,
  }));
  if (st.running) { started = true; break; }
  if (st.error) { consoleErrors.push('[start error] ' + st.error); break; }
  await page.waitForTimeout(250);
}
if (!started) throw new Error('Session failed to start: ' + consoleErrors.join('\n'));

const report = {
  startedMs: Date.now() - t0,
  gl: await page.evaluate(() => {
    const r = window.__drive.view.renderer, gl = r.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), webgl2: r.capabilities.isWebGL2 };
  }),
  shots: [],
  audits: {},
};

const waitFrames = async (n = 5) => {
  await page.evaluate(cnt => new Promise(res => {
    let i = 0;
    const step = () => (++i >= cnt ? res() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
};

const snap = async (name, extra = {}) => {
  const file = path.join(OUT, name + '.png');
  await page.screenshot({ path: file, type: 'png' });
  const st = await page.evaluate(() => {
    const d = window.__drive, b = d.world.body;
    // Also read back actual player RL tyre uniform values to confirm live GPU state
    let rlHex = null, rlWear = null, rlFlat = null, rlMode = null, rlWet = null;
    d.view.player.car.group.traverse(o => {
      if (o.isMesh && o.name === 'Tyre_RL' && o.material && o.material.userData && o.material.userData.tyreUniforms) {
        const u = o.material.userData.tyreUniforms;
        rlHex = u.uCompoundColor ? '#' + u.uCompoundColor.value.getHexString() : null;
        rlWear = u.uWear ? +u.uWear.value.toFixed(2) : null;
        rlFlat = u.uFlatSpot ? +u.uFlatSpot.value.toFixed(2) : null;
        rlMode = u.uTreadMode ? u.uTreadMode.value : null;
        rlWet = u.uWet ? +u.uWet.value.toFixed(2) : null;
      }
    });
    return {
      t: +d.world.time.toFixed(2),
      kmh: Math.round(b.speed * 3.6),
      compound: b.tyres.compound,
      wear: Array.from(b.tyres.wear, v => +v.toFixed(2)),
      gpuRL: { hex: rlHex, wear: rlWear, flat: rlFlat, mode: rlMode, wet: rlWet },
      cam: d.view.camera,
      stats: d.view.stats(),
    };
  });
  report.shots.push({ name, file: name + '.png', ...st, ...extra });
  console.log(`shot ${name}: comp=${st.compound} rl=${JSON.stringify(st.gpuRL)} calls=${st.stats.calls} tex=${st.stats.textures} prog=${st.stats.programs}`);
};

// ------------------------------------------------------------
// 1. REAL RACE START + LIVE RUNNING BEFORE/AFTER COMPOUND SWITCH
// ------------------------------------------------------------
for (let k = 0; k < 400; k++) {
  const st = await page.evaluate(() => ({
    t: window.__drive.world.time,
    kmh: window.__drive.world.body.speed * 3.6,
  }));
  if (st.t >= 4.0 && st.kmh >= 40) break;
  await page.waitForTimeout(100);
}
report.audits.raceStart = await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  return { time: +d.world.time.toFixed(2), phase: d.world.phase, kmh: Math.round(b.speed * 3.6), cars: d.world.cars.length, stats: d.view.stats() };
});

// Live BEFORE: worn Soft with front-left lock-up on moving player car
await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  d.world.setCompound('S');
  for (let i = 0; i < 4; i++) {
    const wv = [0.90, 0.86, 0.84, 0.80][i];
    b.tyres.wear[i] = wv;
    if (b.wheels && b.wheels[i]) {
      b.wheels[i].wear = wv;
      b.wheels[i].flatSpot = i === 0 ? 0.92 : 0;
    }
  }
});
await waitFrames(5);
await snap('live_before_soft_worn');

// Live AFTER: immediate fresh Hard compound switch while racing
await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  d.world.setCompound('H');
  for (let i = 0; i < 4; i++) {
    b.tyres.wear[i] = 0;
    if (b.wheels && b.wheels[i]) { b.wheels[i].wear = 0; b.wheels[i].flatSpot = 0; }
  }
});
await waitFrames(5);
await snap('live_after_hard_new');

// Live AFTER 2: immediate fresh Inter switch while racing
await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  d.world.setCompound('I');
  for (let i = 0; i < 4; i++) {
    b.tyres.wear[i] = 0;
    if (b.wheels && b.wheels[i]) { b.wheels[i].wear = 0; b.wheels[i].flatSpot = 0; }
  }
});
await waitFrames(5);
await snap('live_after_inter_new');

// ------------------------------------------------------------
// 2. FREEZE SESSION FOR STUDIO-CONSISTENT COMPOUND / WEAR / WET / MIRROR SHEETS
// ------------------------------------------------------------
const setupInfo = await page.evaluate(() => {
  const d = window.__drive, b = d.world.body, path = d.view.path;
  d.freeze = true;
  d.world.setWeather({ rain: 0, wet: 0 });
  const pg = d.view.playerGroup(), scene = pg.parent;

  // Helper to place any rival at exact track (s, d) including world x,y,z,h
  window.__placeCarAt = (carW, s, dOff) => {
    const sw = path.wrap(s), a = path.at(sw);
    carW.s = sw; carW.d = dOff;
    carW.x = a.x + a.nx * dOff; carW.z = a.z + a.nz * dOff; carW.y = a.y;
    carW.h = a.h; carW.vx = 0; carW.vy = 0; carW.vz = 0; carW.r = 0; carW.v = 0;
    if ('speed' in carW) carW.speed = 0;
  };
  // Zero player velocity so alpha extrapolation stays stationary while frozen
  b.vx = 0; b.vy = 0; b.vz = 0; b.r = 0;

  // Determine sunlit side in player's local frame (+1 left, -1 right)
  let sunDir = null;
  scene.traverse(o => {
    if (o.isDirectionalLight && !sunDir && o.intensity > 0.5) {
      sunDir = o.position.clone().sub(o.target ? o.target.position : o.position.clone().set(0, 0, 0)).normalize();
    }
  });
  pg.updateWorldMatrix(true, false);
  let sunlitSide = 1;
  let localSunArr = [0, 1, 0];
  if (sunDir) {
    const q = pg.getWorldQuaternion(new (pg.quaternion.constructor)());
    const localSun = sunDir.clone().applyQuaternion(q.invert());
    localSunArr = [+localSun.x.toFixed(3), +localSun.y.toFixed(3), +localSun.z.toFixed(3)];
    sunlitSide = localSun.x >= 0 ? 1 : -1;
  }

  // Compute exact wheel spin angle so tread UV u=0.18 (flat spot center) faces upper-rear toward camera!
  const targetTyreName = sunlitSide > 0 ? 'Tyre_RL' : 'Tyre_RR';
  let spinAngleForFlatSpot = 0, foundFlatSpotVert = false;
  pg.traverse(o => {
    if (o.isMesh && o.name === targetTyreName && !foundFlatSpotVert) {
      const pos = o.geometry.attributes.position, uv = o.geometry.attributes.uv;
      if (pos && uv) {
        let sy = 0, sz = 0, cnt = 0;
        for (let i = 0; i < pos.count; i++) {
          const u = uv.getX(i), v = uv.getY(i);
          if (v < 0.45 && Math.abs(v - 0.25) < 0.06 && Math.abs(u - 0.18) < 0.025) {
            sy += pos.getY(i); sz += pos.getZ(i); cnt++;
          }
        }
        if (cnt > 0) {
          const curAng = Math.atan2(sy / cnt, sz / cnt);
          const wantAng = Math.atan2(0.75, -0.66); // upper-rear facing our closeup camera
          spinAngleForFlatSpot = curAng - wantAng;
          foundFlatSpotVert = true;
        }
      }
    }
  });

  // Place two rivals directly behind player on both sides so BOTH left and right cockpit wing mirrors
  // show large, crisp reflections of rival cars' Batch_mirror_tyre_band!
  const rivals = d.world.cars.filter(c => !c.isPlayer);
  if (rivals.length >= 2) {
    window.__placeCarAt(rivals[0], b.s - 5.4, b.d - 1.85);
    rivals[0].compound = 'S'; rivals[0].wear = 0;
    window.__placeCarAt(rivals[1], b.s - 5.4, b.d + 1.85);
    rivals[1].compound = 'M'; rivals[1].wear = 0;
    for (let i = 2; i < rivals.length; i++) {
      window.__placeCarAt(rivals[i], b.s - 90 - i * 10, ((i % 3) - 1) * 2.5);
    }
  }
  // Sync all rivals' materials immediately (since vehicle.js skips update(0) while frozen)
  for (const entry of d.view.cars) {
    if (!entry.isPlayer) {
      entry.car.setCompound(entry.w.compound || 'M');
      entry.car.setTyreWear(entry.w.wear || 0, null);
      entry.car.update(0.0001);
    }
  }
  return { sunlitSide, localSunArr, foundFlatSpotVert, spinAngleForFlatSpot: +spinAngleForFlatSpot.toFixed(3), targetTyreName };
});
report.audits.setup = setupInfo;
console.log('setup:', JSON.stringify(setupInfo));

const setPlayerTyreState = async ({ compound, wear = 0, flatSpot = 0, wet = 0, rain = 0, spinOverride = null }) => {
  await page.evaluate(({ compound, wear, flatSpot, wet, rain, spinOverride }) => {
    const d = window.__drive, b = d.world.body;
    d.world.setWeather({ rain, wet });
    if (b.tyres.compound !== compound) d.world.setCompound(compound);
    const wArr = Array.isArray(wear) ? wear : [wear, wear, wear, wear];
    const fArr = Array.isArray(flatSpot) ? flatSpot : [flatSpot, flatSpot, flatSpot, flatSpot];
    for (let i = 0; i < 4; i++) {
      b.tyres.wear[i] = wArr[i];
      if (b.wheels && b.wheels[i]) { b.wheels[i].wear = wArr[i]; b.wheels[i].flatSpot = fArr[i]; }
    }
    b.tyreWear = wArr[0];
    b.flatSpotMax = Math.max(...fArr);
    // Explicitly apply to player car + tick wet uniform while frozen
    const pCar = d.view.player.car;
    pCar.setState({ compound, tyreWear: wArr, tyreFlatSpot: fArr, wet, rain, speed: 0 });
    pCar.setCompound(compound);
    pCar.setTyreWear(wArr, fArr);
    pCar.update(0.0001);
    if (spinOverride != null) {
      const pg = d.view.playerGroup();
      pg.traverse(o => {
        if (/^Spin_(FL|FR|RL|RR)$/.test(o.name)) o.rotation.x = spinOverride;
      });
    }
  }, { compound, wear, flatSpot, wet, rain, spinOverride });
  await waitFrames(6);
};

const setCamMode = async (mode) => {
  await page.evaluate(({ mode, side }) => {
    const d = window.__drive;
    if (mode === 'closeup') {
      d.hud.setVisible(false);
      // near: false + view: 'chase' keeps all 4 wheels and body in one unified depth buffer!
      d.view.setFreeCam({ pos: [side * 1.62, 0.54, -2.52], look: [side * 0.74, 0.36, -1.65], fov: 32, frame: 'car', near: false, view: 'chase' });
    } else if (mode === 'closeup_tread') {
      d.hud.setVisible(false);
      // Rear-3/4 tread-emphasizing angle (great for flat spot + graining + Inter/Wet grooves + inner sidewall!)
      d.view.setFreeCam({ pos: [side * 1.24, 0.70, -2.74], look: [side * 0.73, 0.40, -1.65], fov: 30, frame: 'car', near: false, view: 'chase' });
    } else if (mode === 'chase') {
      d.hud.setVisible(true);
      d.view.setFreeCam(null);
      d.view.setCamera('chase');
    } else if (mode === 'cockpit') {
      d.hud.setVisible(false);
      d.view.setFreeCam(null);
      d.view.setCamera('cockpit');
    }
  }, { mode, side: setupInfo.sunlitSide });
  await waitFrames(8);
};

// All 5 compounds NEW: close-up, chase, cockpit mirror (also sync the two mirror rivals to compound c so live mirrors show all 5!)
for (const c of ['S', 'M', 'H', 'I', 'W']) {
  await setPlayerTyreState({ compound: c, wear: 0, flatSpot: 0, wet: 0, rain: 0, spinOverride: 0.35 });
  await page.evaluate((comp) => {
    const d = window.__drive;
    const rivals = d.world.cars.filter(x => !x.isPlayer);
    for (let i = 0; i < 2 && i < rivals.length; i++) {
      rivals[i].compound = comp;
      rivals[i].wear = 0;
      const entry = d.view.cars.find(e => !e.isPlayer && e.w === rivals[i]);
      if (entry) { entry.car.setCompound(comp); entry.car.setTyreWear(0, null); entry.car.update(0.0001); }
    }
  }, c);
  await setCamMode('closeup');
  await snap(`comp_${c}_closeup`);
  await setCamMode('chase');
  await snap(`comp_${c}_chase`);
  await setCamMode('cockpit');
  await snap(`comp_${c}_mirror`);
}

// Soft wear 0.5 & 1.0: close-up, chase, cockpit mirror (0.0 already captured as comp_S_*)
for (const [tag, wv] of [['05', 0.5], ['10', 1.0]]) {
  await setPlayerTyreState({ compound: 'S', wear: wv, flatSpot: 0, wet: 0, rain: 0, spinOverride: 0.35 });
  await page.evaluate((wv) => {
    const d = window.__drive;
    const rivals = d.world.cars.filter(x => !x.isPlayer);
    for (let i = 0; i < 2 && i < rivals.length; i++) {
      rivals[i].compound = 'S';
      rivals[i].wear = wv;
      const entry = d.view.cars.find(e => !e.isPlayer && e.w === rivals[i]);
      if (entry) { entry.car.setCompound('S'); entry.car.setTyreWear(wv, null); entry.car.update(0.0001); }
    }
  }, wv);
  await setCamMode('closeup');
  await snap(`wear_S_${tag}_closeup`);
  await setCamMode('chase');
  await snap(`wear_S_${tag}_chase`);
  await setCamMode('cockpit');
  await snap(`wear_S_${tag}_mirror`);
}

// Soft wear 0.55 + heavy lock-up flat spot rotated directly toward camera!
await setPlayerTyreState({
  compound: 'S', wear: 0.55, flatSpot: 0.95, wet: 0, rain: 0,
  spinOverride: setupInfo.spinAngleForFlatSpot,
});
await setCamMode('closeup_tread');
await snap('wear_S_flatspot_closeup');
await setCamMode('closeup');
await snap('wear_S_flatspot_34');

// Inter & Wet tread depth loss as wear goes 0.0 -> 0.6 -> 1.0
for (const c of ['I', 'W']) {
  for (const [tag, wv] of [['00', 0.0], ['06', 0.6], ['10', 1.0]]) {
    await setPlayerTyreState({ compound: c, wear: wv, flatSpot: 0, wet: 0, rain: 0, spinOverride: 0.35 });
    await setCamMode('closeup_tread');
    await snap(`tread_${c}_${tag}`);
  }
}

// ------------------------------------------------------------
// 3. RIVALS AT LOD0 / LOD1 / LOD2 / LOD3 / MIRROR PROXY WITH DIFFERENT COMPOUNDS
//    (SHOT IN CLEAN DRY WEATHER BEFORE WET-ROAD SHOTS — ZERO RAIN STREAKS!)
// ------------------------------------------------------------
await setPlayerTyreState({ compound: 'S', wear: 0, flatSpot: 0, wet: 0, rain: 0, spinOverride: 0.35 });
await page.evaluate(() => { window.__drive.hud.setVisible(false); });

const rivalSetup = await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  const rivals = d.world.cars.filter(c => !c.isPlayer);
  const byTeam = new Map();
  let pair = null;
  for (const r of rivals) {
    const tid = r.teamId || 'unk';
    if (byTeam.has(tid)) { pair = [byTeam.get(tid), r]; break; }
    byTeam.set(tid, r);
  }
  const chosen = [];
  if (pair) chosen.push(pair[0], pair[1]);
  for (const r of rivals) {
    if (chosen.length >= 5) break;
    if (!chosen.includes(r)) chosen.push(r);
  }
  const compounds = ['S', 'H', 'M', 'I', 'W'];
  const wears = [0.0, 0.55, 0.0, 0.0, 0.0];
  // Staggered 2-row chevron ahead of player on straight track (all cleanly visible!)
  const offsets = [
    { ds: 12.0, dd: -3.2 },
    { ds: 15.2, dd: -1.6 },
    { ds: 12.0, dd:  0.0 },
    { ds: 15.2, dd: +1.6 },
    { ds: 12.0, dd: +3.2 },
  ];
  const info = [];
  for (let i = 0; i < chosen.length; i++) {
    const r = chosen[i];
    window.__placeCarAt(r, b.s + offsets[i].ds, b.d + offsets[i].dd);
    r.compound = compounds[i];
    r.wear = wears[i];
    const entry = d.view.cars.find(c => !c.isPlayer && c.w === r);
    if (entry) {
      entry.car.setState({ compound: r.compound, tyreWear: r.wear, wet: 0, rain: 0, speed: 0 });
      entry.car.setCompound(r.compound);
      entry.car.setTyreWear(r.wear, null);
      entry.car.update(0.0001);
    }
    info.push({ code: r.code, teamId: r.teamId, compound: r.compound, wear: r.wear });
  }
  for (const r of rivals) {
    if (!chosen.includes(r)) window.__placeCarAt(r, b.s - 140, 0);
  }
  window.__chosenRivals = info;
  return { sameTeamPair: !!pair, rivals: info };
});
report.audits.rivalSetup = rivalSetup;
console.log('rivalSetup:', JSON.stringify(rivalSetup));

const inspectRivalLods = async (label) => page.evaluate((label) => {
  const d = window.__drive;
  const chosen = window.__chosenRivals || [];
  const out = [];
  for (const info of chosen) {
    const entry = d.view.cars.find(c => !c.isPlayer && c.w && c.w.code === info.code);
    if (!entry) { out.push({ code: info.code, missing: true }); continue; }
    const grp = entry.car.group;
    const bandColors = {};
    const treadModes = {};
    grp.traverse(o => {
      if (!o.isMesh || !o.material) return;
      const m = o.material;
      const u = m.userData;
      if (u && u.tyreBandUniforms && u.tyreBandUniforms.uCompoundColor) {
        bandColors[o.name] = '#' + u.tyreBandUniforms.uCompoundColor.value.getHexString();
      } else if (m.name === 'tyre_band' && m.color) {
        bandColors[o.name] = '#' + m.color.getHexString();
      }
      if (u && u.tyreUniforms && u.tyreUniforms.uCompoundColor) {
        treadModes[o.name] = {
          mode: u.tyreUniforms.uTreadMode ? u.tyreUniforms.uTreadMode.value : null,
          hex: '#' + u.tyreUniforms.uCompoundColor.value.getHexString(),
          wear: u.tyreUniforms.uWear ? +u.tyreUniforms.uWear.value.toFixed(2) : null,
        };
      }
    });
    out.push({
      code: info.code, teamId: info.teamId, compound: info.compound,
      activeLod: entry.lod, carLod: entry.car.lod,
      bandColors,
      sampleTread: Object.entries(treadModes).slice(0, 3),
    });
  }
  return { label, statsLods: d.view.stats().lods, rivals: out };
}, label);

// 3a. Natural LOD0 distance (~10m behind chevron)
await page.evaluate(() => {
  window.__drive.view.setFreeCam({ pos: [-2.2, 2.1, 3.6], look: [0.0, 0.55, 13.5], fov: 46, frame: 'car', near: false, view: 'chase' });
});
await waitFrames(8);
report.audits.rivalsNaturalLod0 = await inspectRivalLods('natural_lod0');
await snap('rivals_natural_lod0');

// 3b. Natural LOD1 distance (~34m behind chevron, fov=58 -> eff ~ 42m in [26..95] => LOD1!)
await page.evaluate(() => {
  window.__drive.view.setFreeCam({ pos: [-3.2, 3.4, -22.0], look: [0.0, 0.65, 13.5], fov: 58, frame: 'car', near: false, view: 'chase' });
});
await waitFrames(8);
report.audits.rivalsNaturalLod1 = await inspectRivalLods('natural_lod1');
await snap('rivals_natural_lod1');

// 3c. Natural LOD2 distance (~105m behind chevron, fov=58 -> eff ~ 115m in [95..230] => LOD2!)
await page.evaluate(() => {
  window.__drive.view.setFreeCam({ pos: [-4.0, 6.0, -94.0], look: [0.0, 0.65, 13.5], fov: 58, frame: 'car', near: false, view: 'chase' });
});
await waitFrames(8);
report.audits.rivalsNaturalLod2 = await inspectRivalLods('natural_lod2');
await snap('rivals_natural_lod2');

// 3d. Close-up verification of the EXACT LOD0 / LOD1 / LOD2 / LOD3 / MirrorProxy meshes on all 5 rivals!
// Stop RAF loop so lodMgr doesn't revert our explicit LOD/MirrorProxy switch before render.
await page.evaluate(() => {
  const d = window.__drive;
  if (d.raf) { cancelAnimationFrame(d.raf); d.raf = 0; }
  // Rear-3/4 elevated view showing all 5 rivals' outer sidewalls + rear tyres clearly
  d.view.setFreeCam({ pos: [-2.8, 1.85, 5.2], look: [0.0, 0.52, 13.5], fov: 46, frame: 'car', near: false, view: 'chase' });
  d.view.update(0, { paused: true });
});

const snapForcedRivalSlot = async (slotName, outName) => {
  const audit = await page.evaluate((slotName) => {
    const d = window.__drive;
    const chosen = window.__chosenRivals || [];
    const found = [];
    for (const info of chosen) {
      const entry = d.view.cars.find(c => !c.isPlayer && c.w && c.w.code === info.code);
      if (!entry) continue;
      if (slotName === 'MirrorProxy') {
        entry.car.setMirrorProxy(true);
      } else {
        entry.car.setMirrorProxy(false);
        const lvl = Number(slotName.replace('LOD', ''));
        entry.car.setLOD(lvl);
      }
      found.push({ code: info.code, compound: info.compound, carLod: entry.car.lod });
    }
    d.view.render();
    return { slotName, found };
  }, slotName);
  report.audits['forced_' + slotName] = audit;
  await snap(outName, { forcedSlot: slotName });
};

await snapForcedRivalSlot('LOD0', 'rivals_closeup_lod0');
await snapForcedRivalSlot('LOD1', 'rivals_closeup_lod1');
await snapForcedRivalSlot('LOD2', 'rivals_closeup_lod2');
await snapForcedRivalSlot('LOD3', 'rivals_closeup_lod3');
await snapForcedRivalSlot('MirrorProxy', 'rivals_closeup_mirrorproxy');

// ------------------------------------------------------------
// 4. WET ROAD GLOSSY LOOK (LAST SO RAIN PARTICLES NEVER OVERLAP DRY SHOTS!)
// ------------------------------------------------------------
await page.evaluate(() => {
  const d = window.__drive;
  // Restore rivals behind player & switch back to normal rendering
  for (const entry of d.view.cars) {
    if (!entry.isPlayer) {
      entry.car.setMirrorProxy(false);
      entry.car.setLOD(0);
      window.__placeCarAt(entry.w, d.world.body.s - 120, 0);
    }
  }
});
const snapWetStatic = async (compound, camMode, outName) => {
  await page.evaluate(({ compound, camMode, side }) => {
    const d = window.__drive, b = d.world.body;
    d.world.setWeather({ rain: 0.65, wet: 0.92 });
    if (b.tyres.compound !== compound) d.world.setCompound(compound);
    for (let i = 0; i < 4; i++) {
      b.tyres.wear[i] = 0;
      if (b.wheels && b.wheels[i]) { b.wheels[i].wear = 0; b.wheels[i].flatSpot = 0; }
    }
    const pCar = d.view.player.car;
    pCar.setState({ compound, tyreWear: [0, 0, 0, 0], tyreFlatSpot: [0, 0, 0, 0], wet: 0.92, rain: 0.65, speed: 0 });
    pCar.setCompound(compound);
    pCar.setTyreWear([0, 0, 0, 0], [0, 0, 0, 0]);
    pCar.update(0.0001);
    d.view.playerGroup().traverse(o => { if (/^Spin_(FL|FR|RL|RR)$/.test(o.name)) o.rotation.x = 0.35; });
    if (camMode === 'closeup') {
      d.hud.setVisible(false);
      d.view.setFreeCam({ pos: [side * 1.62, 0.54, -2.52], look: [side * 0.74, 0.36, -1.65], fov: 32, frame: 'car', near: false, view: 'chase' });
    } else {
      d.hud.setVisible(true);
      d.view.setFreeCam(null);
      d.view.setCamera('chase');
    }
    for (let k = 0; k < 4; k++) { d.view.update(0.016, { paused: true }); d.view.render(); }
  }, { compound, camMode, side: setupInfo.sunlitSide });
  await snap(outName);
};
await snapWetStatic('S', 'closeup', 'wet_S_00_closeup');
await snapWetStatic('W', 'closeup', 'wet_W_00_closeup');
await snapWetStatic('W', 'chase', 'wet_W_00_chase');

report.consoleErrors = consoleErrors;
report.pageErrors = pageErrors;
report.httpErrors = httpErrors;
report.warnings = warnings;
report.errorCount = consoleErrors.length + pageErrors.length + httpErrors.length;
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`\nDONE: ${report.shots.length} shots, ${consoleErrors.length} consoleErrors, ${pageErrors.length} pageErrors, ${httpErrors.length} httpErrors, ${warnings.length} warnings`);
for (const e of [...consoleErrors, ...pageErrors, ...httpErrors]) console.log('  ERROR:', e);

await browser.close();
server.close();
if (report.errorCount > 0) process.exit(1);
