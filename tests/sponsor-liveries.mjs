// F1 Manager 26: a signed partner shows up everywhere its position is drawn. Node only: no browser and no GPU.
// The painters run on a CPU canvas (tests/support/node-canvas.mjs) and every check compares real pixels or game state.
//
//   node tests/sponsor-liveries.mjs                         every part, each in its own process (bounded memory, and a
//                                                           cold image cache, which is what a player's browser has)
//   node tests/sponsor-liveries.mjs --part car --team ferrari
//   needs: npm install --no-save @napi-rs/canvas
//
// Parts:
//   signing   career state: a signed deal puts its partner in the team's livery, in every phase and for every position,
//             and every signing changes the cache keys of the car, the helmets, the standing driver and the seated suit
//   artwork   every brand of the market paints a logo on a dark and on a light panel; every logo file named exists
//   car       car atlas: every car position of a team changes pixels when a partner is put in it; wheel covers
//   helmet    every helmet position of every driver
//   menu2d    the 2D kit sheets of the livery screen: every suit, helmet, team wear, garage, pit wall and paddock position
//   figure    the standing 3D driver of the livery screen: every suit position and the podium cap, from a cold cache
//   stage3d   the 3D scene builders (team wear, cap, headset, pit wall, paddock) painted after an await, from a cold cache
//   pit       the pit lane atlas of the race (watched and driven): every team, every position
//   drive     on track: gloves, wheel covers, and the seated driver's suit atlas on the real driver meshes
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..') + '/';
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const PART = arg('part'), TEAM = arg('team');
const ALL_TEAMS = ['ferrari', 'mercedes', 'redbull', 'mclaren', 'astonmartin', 'alpine', 'williams', 'racingbulls', 'haas', 'audi', 'cadillac'];
const PROBES = ['cocacola', 'rolex', 'santander'];      // brands no team carries on day one

// ---------------------------------------------------------------------------------------------------------
// Parent: one child process per part
// ---------------------------------------------------------------------------------------------------------
if (!PART) {
  const jobs = [['signing'], ['artwork'], ...ALL_TEAMS.map(t => ['car', t]), ['helmet'],
    ...['ferrari', 'williams', 'cadillac'].map(t => ['menu2d', t]), ...['ferrari', 'mercedes', 'williams', 'haas'].map(t => ['figure', t]),
    ...['ferrari', 'mclaren'].map(t => ['stage3d', t]), ['pit'], ['drive']];
  let pass = 0, fail = 0; const failed = [];
  for (const [part, team] of jobs) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--part', part, ...(team ? ['--team', team] : [])], { encoding: 'utf8', maxBuffer: 1 << 26 });
    const out = (r.stdout || '') + (r.stderr || ''), m = /RESULT (\d+) (\d+)/.exec(out);
    const p = m ? +m[1] : 0, f = m ? +m[2] : 1;
    pass += p; fail += f;
    const label = part + (team ? ':' + team : '');
    console.log(`${f || r.status ? 'FAIL' : 'PASS'} ${label.padEnd(20)} ${p} checks${f ? ', ' + f + ' failed' : ''}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    if (f || r.status) { failed.push(label); console.log(out.split('\n').filter(l => /FAIL|Error|error/.test(l)).slice(0, 30).map(l => '    ' + l.slice(0, 400)).join('\n')); if (!m) fail++; }
  }
  console.log(`\nsponsor liveries: ${pass} checks passed, ${fail} failed${failed.length ? ' (' + failed.join(', ') + ')' : ''}`);
  process.exit(fail ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------------------
// Child: one part
// ---------------------------------------------------------------------------------------------------------
const NC = await import('./support/node-canvas.mjs');
const { createCanvas, pixels, diff } = NC;
let passed = 0, failedN = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { failedN++; console.log('FAIL', name, detail); } };
const done = () => { console.log(`RESULT ${passed} ${failedN}`); process.exit(failedN ? 1 : 0); };
const cp = (v) => JSON.parse(JSON.stringify(v));
const imp = (p) => import(ROOT + p);
const L = await imp('js/livery.js');
const SL = await imp('js/livery-slots.js');
const { C, newGame, run, toPhase } = await imp('tests/fm_commercial_dept-helpers.mjs');
const { driverById, DRIVERS } = await imp('js/data/season.js');
const visual = (teamId, seed = 3) => { const s = newGame({ teamId, seed }); return { s, tv: C.teamVisual(s, teamId) }; };
// paints until no logo file is missing (what every painter of the game does with withMissing/loadMissing)
async function loaded(paint) { let r; for (let i = 0; i < 5; i++) { const miss = L.withMissing(() => { r = paint(); }); if (!miss.size) break; if (!(await L.loadMissing(miss))) break; } return r; }
const withSlot = (tv, id, brand) => { const w = cp(tv); w.livery.slots[id] = brand; return w; };
// canvases painted into the materials of a built 3D object
const canvasesOf = (o) => { const out = [], seen = new Set(); o.traverse(m => { const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : []; for (const mt of mats) for (const k of ['map', 'emissiveMap']) { const im = mt[k] && mt[k].image; if (im && im.getContext && !seen.has(im)) { seen.add(im); out.push(im); } } }); return out; };
const changed = (a, b) => { let n = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) n += a[i].width === b[i].width && a[i].height === b[i].height ? diff(pixels(a[i]), pixels(b[i]), a[i].width, a[i].height).n : 1e6; return n; };

const parts = {};

parts.signing = async () => {
  const MK = await imp('js/mgr/commercial/market.js'), MD = await imp('js/mgr/commercial/model.js');
  const H = await imp('js/helmet.js'), DF = await imp('js/stage/driver-figure.js'), DS = await imp('js/drive/look/livery-suit.js');
  // 1. negotiate and sign every open prospect, in three phases: the partner is in the livery (or on the board) at once,
  //    unless the deal only starts next season
  for (const teamId of ['williams', 'ferrari', 'cadillac']) {
    const s = newGame({ teamId, seed: 5 });
    const phases = [['preseason', JSON.stringify(s)]];
    run(s, st => st.phase === 'season' && (st.round || 0) >= 6, { auto: false }); phases.push(['midseason', JSON.stringify(s)]);
    toPhase(s, 'offseason'); phases.push(['offseason', JSON.stringify(s)]);
    for (const [label, base] of phases) {
      let signed = 0; const lost = [];
      for (const p of C.prospects(JSON.parse(base)).filter(x => x.open)) {
        const g = JSON.parse(base), t = C.openTalks(g, p.brand);
        if (!t || t.status !== 'open') continue;
        let r = C.propose(g, t, t.ask), guard = 0;
        while (r.status === 'counter' && guard++ < 4) r = C.propose(g, t, r.counter);
        if (r.status !== 'accepted') continue;
        const deal = C.sign(g, t); if (!deal) continue;
        signed++;
        const tv = C.teamVisual(g, teamId), named = deal.slots || [];
        const shown = named.length ? named.every(id => tv.livery.slots[id] === p.brand) : (Object.values(tv.livery.slots).includes(p.brand) || tv.livery.board.includes(p.brand));
        if (!shown && deal.start <= C.layoutSeason(g)) lost.push(p.brand);
      }
      check(`signing ${teamId} ${label}: every signed partner is shown (${signed} deals)`, signed > 0 && !lost.length, lost.join(','));
    }
  }
  // 2. every position that can be offered, one by one: it carries the partner after the signing, and the textures that
  //    show it are invalidated (the cache keys change)
  for (const teamId of ['williams', 'haas']) {
    const base = JSON.stringify(newGame({ teamId, seed: 5 })), pros = C.prospects(JSON.parse(base)).filter(p => p.open);
    let offered = 0; const notShown = [], stale = [];
    for (const slot of SL.SLOTS) {
      if (slot.cls === 'board') continue;
      let ok = false;
      for (const tier of ['supplier', 'partner', 'principal', 'title']) {
        if (ok || !MD.TIER_CLASSES[tier].includes(slot.cls)) continue;
        for (const p of pros) {
          const g = JSON.parse(base), st = MK.standing(g, teamId, p.brand); if (!st.open) continue;
          const t = C.openTalks(g, p.brand); if (!t || t.status !== 'open') continue;
          const o = C.cleanOffer(g, { ...t.ask, tier, slots: tier === 'title' ? [...new Set(['sidepod', slot.id])] : [slot.id], board: null, naming: false }, p.brand);
          if (MK.offerIssues(g, teamId, p.brand, o, st).length) continue;
          const d = driverById[g.teams[teamId].drivers[0]], tv0 = C.teamVisual(g, teamId);
          const keys = (tv) => ({ car: L.liveryKey(tv, d.num), helmet: H.helmetSkinKey(d, tv), figure: DF.driverSubjectKey(tv, d), suit: DS.sharedSuitFor(tv, { quality: 'low' }).suitKey });
          const k0 = keys(tv0);
          t.status = 'accepted'; t.agreed = o;
          const deal = C.sign(g, t); if (!deal) continue;
          offered++; ok = true;
          const tv1 = C.teamVisual(g, teamId), k1 = keys(tv1);
          if (deal.start <= C.layoutSeason(g) && tv1.livery.slots[slot.id] !== p.brand) notShown.push(slot.id);
          const must = slot.area === 'car' ? ['car'] : slot.area === 'helmet' ? ['helmet'] : slot.area === 'suit' ? ['figure'] : [];
          if (DS.SUIT_PARTNER_SLOTS.includes(slot.id)) must.push('suit');
          for (const k of must) if (k0[k] === k1[k]) stale.push(`${slot.id}/${k}`);
          break;
        }
      }
    }
    check(`signing ${teamId}: every offered position carries the partner (${offered} positions)`, offered >= 60 && !notShown.length, notShown.join(','));
    check(`signing ${teamId}: every signing invalidates the textures that show it`, !stale.length, stale.join(','));
  }
  // 3. day one: no team has a partner that pays for a place and has none
  const unplaced = [];
  for (const teamId of ALL_TEAMS) { const s = newGame({ teamId, seed: 7 }); for (const t of Object.keys(s.teams)) for (const r of C.placements(s, t)) if (!r.owner && r.vis !== 'associate' && !r.slots.length && r.next) unplaced.push(`${t}/${r.brand}`); }
  check('day one: no partner without a place, any team', !unplaced.length, [...new Set(unplaced)].slice(0, 8).join(','));
};

parts.artwork = async () => {
  const { BRANDS } = await imp('js/data/sponsors.js'), BA = await imp('js/data/brand-assets.js'), AS = await imp('js/data/assets.js');
  const cv = createCanvas(512, 256), ctx = cv.getContext('2d'), bad = [];
  for (const b of BRANDS) for (const surf of ['#1a1d24', '#f2f2f2']) {
    await loaded(() => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = surf; ctx.fillRect(0, 0, 512, 256); ctx.translate(256, 128); L.placeBrand(ctx, b.id, 430, 180, { hc: 200, surface: surf }); });
    const p = pixels(cv), c = surf === '#1a1d24' ? [0x1a, 0x1d, 0x24] : [0xf2, 0xf2, 0xf2]; let ink = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - c[0]) + Math.abs(p[i + 1] - c[1]) + Math.abs(p[i + 2] - c[2]) > 40) ink++;
    if (ink < 300) bad.push(`${b.id} on ${surf}`);
  }
  check(`all ${BRANDS.length} brands paint a logo on a dark and on a light panel`, BRANDS.length > 400 && !bad.length, bad.slice(0, 10).join(','));
  let n = 0; const gone = [];
  const walk = (v) => { if (typeof v === 'string') { if (/^\.?\/?assets\/.*\.(png|svg|jpg|webp)$/i.test(v)) { n++; const f = ROOT + v.replace(/^\.\//, ''); if (!fs.existsSync(f) || !fs.statSync(f).size) gone.push(v); } } else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k]); };
  for (const k of Object.keys(BA)) walk(BA[k]);
  for (const k of Object.keys(AS)) if (/LOGO/.test(k)) walk(AS[k]);
  check(`every logo file named in the brand tables exists (${n} files)`, n > 3000 && !gone.length, gone.slice(0, 6).join(' '));
};

parts.car = async () => {
  const teamId = TEAM || 'ferrari', { tv } = visual(teamId), N = 1024, cv = createCanvas(N, N);
  await L.preloadLiveryAssets();
  let k = 0; const paint = async (v) => { if (++k % 8 === 0 && global.gc) global.gc(); await loaded(() => L.paintLivery(cv, v, ['23'])); return pixels(cv); };
  // the wheel cover is not on the body atlas: it has its own painter, checked in the part 'drive'
  const onAtlas = L.CAR_SLOT_IDS.filter(id => id !== 'wheelCover'), none = [];
  for (const [i, slot] of onAtlas.entries()) {
    const base = await paint(withSlot(tv, slot, null)), d = diff(base, await paint(withSlot(tv, slot, PROBES[i % PROBES.length])), N, N);
    if (d.n < 12) none.push(slot);
  }
  check(`${teamId} car atlas: all ${onAtlas.length} positions show a new partner`, onAtlas.length >= 37 && !none.length, none.join(','));
  // control: the same livery painted twice is the same picture, so the differences above are the partner and nothing else
  check(`${teamId} car atlas: repainting the same livery changes nothing`, diff(await paint(tv), await paint(cp(tv)), N, N, 0).n === 0);
  // every car position of the slot table is painted on the atlas or is the wheel cover
  const carIds = SL.SLOTS.filter(x => x.area === 'car').map(x => x.id), orphan = carIds.filter(id => !L.CAR_SLOT_IDS.includes(id) && id !== 'wheelCover');
  check('every car position of the slot table has a painter', carIds.length === 39 && !orphan.length, orphan.join(','));
  // and has a place on the CAD body (the geometry audit covers it; the steering wheel is its own mesh)
  const A = await imp('tools/audit-livery-uv.mjs'), spec = new Set(A.SLOT_SPECS.map(x => x.id)), noGeo = onAtlas.filter(id => !spec.has(id) && id !== 'steeringWheel');
  check('every car atlas position is in the CAD body audit (tools/audit-livery-uv.mjs)', !noGeo.length, noGeo.join(','));
};

parts.helmet = async () => {
  const H = await imp('js/helmet.js'), s = newGame({ teamId: 'williams', seed: 3 }), N = 512;
  await L.preloadLiveryAssets(); await H.preloadHelmetAssets();
  const ids = SL.SLOTS.filter(x => x.area === 'helmet').map(x => x.id);
  const paint = async (d, tv) => { const r = await loaded(() => H.paintHelmetSkin(d, tv, N)); const p = pixels(r.canvas); r.canvas.width = r.canvas.height = 1; return p; };
  const none = []; let n = 0, drivers = 0;
  for (const d of DRIVERS) {
    if (!s.teams[d.team]) continue;
    drivers++;
    const tv = C.teamVisual(s, d.team);
    for (const [i, slot] of ids.entries()) {
      const base = await paint(d, withSlot(tv, slot, null)), df = diff(base, await paint(d, withSlot(tv, slot, PROBES[(i + drivers) % PROBES.length])), N, N); n++;
      // one position is the driver's own: Hamilton's crown carries his personal partner whatever the team sells
      if (df.n < 6 && !(d.id === 'hamilton' && slot === 'helmetTop')) none.push(`${d.id}/${slot}`);
    }
    if (global.gc) global.gc();
  }
  check(`helmets: ${drivers} drivers x ${ids.length} positions show a new partner (${n} paints)`, drivers >= 22 && ids.length === 7 && !none.length, none.slice(0, 10).join(','));
};

parts.menu2d = async () => {
  const K = await imp('js/kit2d.js'), teamId = TEAM || 'ferrari', { s, tv } = visual(teamId);
  await L.preloadLiveryAssets();
  const d = driverById[s.teams[teamId].drivers[1]] || driverById[s.teams[teamId].drivers[0]];
  const mk = (w, h) => { const c = createCanvas(w, h); c.style = {}; return c; };
  const sheets = [
    ['driver', mk(1500, 900), (cv, v) => K.renderDriver(cv, v, d, { view: 'both', mode: '2d' })],
    ['helmet', mk(1400, 500), (cv, v) => K.renderHelmet(cv, v, d, { view: 'all', mode: '2d' })],
    ['team wear', mk(1500, 900), (cv, v) => K.renderTeamWear(cv, v, { mode: '2d' })],
    ['garage', mk(1500, 900), (cv, v) => K.renderGarage(cv, v, { scene: 'garage', mode: '2d' })],
    ['pit wall', mk(1500, 900), (cv, v) => K.renderGarage(cv, v, { scene: 'pitwall', mode: '2d' })],
    ['paddock', mk(1500, 900), (cv, v) => K.renderGarage(cv, v, { scene: 'paddock', mode: '2d' })],
  ];
  const seen = new Set();
  for (const [name, cv, fn] of sheets) {
    await fn(cv, tv);
    const ids = [...new Set(K.kitSpots(cv).map(x => x.id))].filter(id => SL.slotById[id] && SL.slotById[id].cls !== 'board'), none = [];
    for (const [i, slot] of ids.entries()) {
      seen.add(slot);
      await fn(cv, withSlot(tv, slot, null)); const base = pixels(cv);
      await fn(cv, withSlot(tv, slot, PROBES[i % PROBES.length]));
      if (diff(base, pixels(cv), cv.width, cv.height).n < 20 && !(d.id === 'hamilton' && slot === 'helmetTop')) none.push(slot);
    }
    check(`${teamId} ${name} sheet: all ${ids.length} positions show a new partner`, ids.length > 0 && !none.length, none.join(','));
    if (global.gc) global.gc();
  }
  const orphan = SL.SLOTS.filter(x => x.area !== 'car' && x.cls !== 'board' && !seen.has(x.id)).map(x => x.id);
  check('every suit, helmet and kit position of the slot table is on a sheet', !orphan.length, orphan.join(','));
};

parts.figure = async () => {
  // cold image cache on purpose: nothing is preloaded, as when a player opens the driver view for the first time
  const DF = await imp('js/stage/driver-figure.js'), teamId = TEAM || 'ferrari', { s, tv } = visual(teamId);
  const d = driverById[s.teams[teamId].drivers[0]], brand = PROBES[ALL_TEAMS.indexOf(teamId) % PROBES.length];
  const rig = { isStatic: false, frontCanvas: createCanvas(1024, 1440), backCanvas: createCanvas(1024, 1440), frontTex: {}, backTex: {} };
  const ids = SL.SLOTS.filter(x => x.area === 'suit' && x.id !== 'gloves' && x.id !== 'driverCap').map(x => x.id), none = [];
  for (const id of ids) {
    await DF.paintDriverSuitLoaded(rig, withSlot(tv, id, null), d);
    const f0 = pixels(rig.frontCanvas), b0 = pixels(rig.backCanvas);
    await DF.paintDriverSuitLoaded(rig, withSlot(tv, id, brand), d);
    if (diff(f0, pixels(rig.frontCanvas), 1024, 1440).n + diff(b0, pixels(rig.backCanvas), 1024, 1440).n < 20) none.push(id);
  }
  check(`${teamId} standing driver: all ${ids.length} suit positions show ${brand}`, ids.length === 15 && !none.length, none.join(','));
  await DF.paintDriverSuitLoaded(rig, tv, d); const same = pixels(rig.frontCanvas);
  await DF.paintDriverSuitLoaded(rig, cp(tv), d);
  check(`${teamId} standing driver: repainting the same suit changes nothing`, diff(same, pixels(rig.frontCanvas), 1024, 1440, 0).n === 0);
  // the team's own day-one suit partners, each one against the suit without it
  const own = ids.filter(id => tv.livery.slots[id]), lost = [];
  for (const id of own) {
    await DF.paintDriverSuitLoaded(rig, withSlot(tv, id, null), d); const f0 = pixels(rig.frontCanvas), b0 = pixels(rig.backCanvas);
    await DF.paintDriverSuitLoaded(rig, tv, d);
    if (diff(f0, pixels(rig.frontCanvas), 1024, 1440).n + diff(b0, pixels(rig.backCanvas), 1024, 1440).n < 20) lost.push(`${id}=${tv.livery.slots[id]}`);
  }
  check(`${teamId} standing driver: its own suit partners are painted (${own.length})`, own.length > 0 && !lost.length, lost.join(','));
  const capSt = { renderer: null, sharedGeos: new Map() };
  const c0 = await DF.buildDriverCapLoaded(capSt, withSlot(tv, 'driverCap', null), d, false), c1 = await DF.buildDriverCapLoaded(capSt, withSlot(tv, 'driverCap', brand), d, false);
  check(`${teamId} podium cap shows ${brand}`, !!c0 && !!c1 && changed(canvasesOf(c0), canvasesOf(c1)) > 20);
};

parts.stage3d = async () => {
  // The scenes of js/figure-stage.js paint after an await, outside withMissing(): the files they asked for come from
  // pendingLogos(). Cold image cache, and the same loop as renderFigure3D.
  const FS = await imp('js/figure-stage.js'), TW = await imp('js/stage/teamwear.js'), PW = await imp('js/stage/pitwall.js'), PD = await imp('js/stage/paddock.js');
  const HP = FS.STAGE_PAINT_HELPERS, teamId = TEAM || 'ferrari', { tv } = visual(teamId), brand = PROBES[ALL_TEAMS.indexOf(teamId) % PROBES.length];
  const wear = { body: tv.color || '#D40000', side: '#20232b', trim: '#ffffff', line: tv.accent || '#ffe600' };
  const st = () => ({ renderer: null, sharedGeos: new Map() });
  const stage = async (build) => { let o = null; for (let round = 0; round < 3; round++) { await null; o = build(); const miss = L.pendingLogos(); if (!miss.size) break; if (!(await L.loadMissing(miss))) break; } return o; };
  const look = (v) => SL.dressOf(v);
  const scenes = {
    'team shirt': [['teamShirt', 'teamShirtSleeve', 'teamShirtUpper', 'teamShirtLower', 'teamShirtCollar', 'teamShirtBack'], (v, sl) => TW.buildTeamGarmentObject(st(), v, wear, look(v), sl, false, HP, {})],
    'team jacket': [['teamJacket', 'teamJacketUpper', 'teamJacketLower', 'teamJacketSleeve'], (v, sl) => TW.buildTeamGarmentObject(st(), v, wear, look(v), sl, true, HP, {})],
    'team cap': [['cap', 'capSide'], (v, sl) => TW.buildTeamCapObject(st(), v, wear, look(v), sl.cap, sl.capSide, HP, {})],
    headset: [['headset'], (v, sl) => TW.buildTeamHeadsetObject(st(), v, wear, look(v), sl.headset, HP, {})],
    'pit wall': [['pitWallCanopy', 'pitWall', 'pitWallScreens', 'pitWallSide', 'pitBoard'], (v, sl) => PW.buildPitWallScene(st(), v, sl, wear, look(v), { isPhone: false, includeU11Spots: true }, { drawBrandWithLook: HP.drawBrandWithLook, drawTeamMark: HP.drawTeamMark, drawWebBand: HP.drawWebBand, inkOnHex: HP.inkOnHex, driverById, createHeadsetObject: (a, b, c, e, f, o) => TW.buildTeamHeadsetObject(a, b, c, e, f, HP, o) }).root],
    backdrop: [['backdrop'], (v, sl) => PD.buildPaddockItem('backdrop', { tv: v, slots: sl, wear, look: look(v), tier: 'full', helpers: HP }).root],
    transporter: [['transporter'], (v, sl) => PD.buildPaddockItem('transporter', { tv: v, slots: sl, wear, look: look(v), tier: 'full', helpers: HP }).root],
    hospitality: [['hospitality'], (v, sl) => PD.buildPaddockItem('hospitality', { tv: v, slots: sl, wear, look: look(v), tier: 'full', helpers: HP }).root],
  };
  check('a logo asked for outside withMissing() is reported by pendingLogos()', (() => { const c = createCanvas(64, 64).getContext('2d'); L.placeBrand(c, 'heineken', 60, 30, { surface: '#101010' }); return L.pendingLogos().size > 0; })());
  for (const [name, [ids, build]] of Object.entries(scenes)) {
    const none = [];
    for (const id of ids) {
      const e = withSlot(tv, id, null), w = withSlot(tv, id, brand);
      const o0 = await stage(() => build(e, SL.resolveSlots(e))), o1 = await stage(() => build(w, SL.resolveSlots(w)));
      if (changed(canvasesOf(o0), canvasesOf(o1)) < 20) none.push(id);
    }
    check(`${teamId} 3D ${name}: all ${ids.length} positions show ${brand}`, !none.length, none.join(','));
    if (global.gc) global.gc();
  }
  check('nothing is left waiting after the scenes are built', L.pendingLogos().size === 0);
};

parts.pit = async () => {
  const PB = await imp('js/scenery/pitbrands.js'), PC = await imp('js/race/pitcrew.js'), s = newGame({ teamId: 'williams', seed: 3 });
  await L.preloadLiveryAssets();
  const teamsV = {}; for (const id of Object.keys(s.teams)) { const w = cp(C.teamVisual(s, id)); for (const k of PB.PIT_SLOTS) w.livery.slots[k] = PROBES[0]; teamsV[id] = w; }
  const inp = PC.pitBrandInputs(teamsV);
  const atlas = await PB.buildPitBrandAtlas({ teams: inp.teamsHere, slots: inp.slotsOf, surfaces: inp.surfaces, signs: null, quality: 'high' });
  const cv = atlas.tex.image, W = cv.width, H = cv.height, P = pixels(cv), bad = [];
  inp.teamsHere.forEach((t, i) => {
    for (const k of PB.PIT_SLOTS) {
      if (!atlas.has(i, k) || atlas.brand(i, k) !== PROBES[0]) { bad.push(`${t.id}/${k}: not in the atlas`); continue; }
      const [u0, v0, u1, v1] = atlas.uv(i, k), x0 = Math.floor(u0 * W), x1 = Math.ceil(u1 * W), y0 = Math.floor((1 - v1) * H), y1 = Math.ceil((1 - v0) * H);
      // the cell is not one flat colour: a logo is drawn in it
      const first = (y0 * W + x0) * 4; let ink = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = (y * W + x) * 4; if (Math.abs(P[j] - P[first]) + Math.abs(P[j + 1] - P[first + 1]) + Math.abs(P[j + 2] - P[first + 2]) + Math.abs(P[j + 3] - P[first + 3]) > 40) ink++; }
      if (ink < 40) bad.push(`${t.id}/${k}: empty cell`);
    }
  });
  check(`pit lane atlas: ${inp.teamsHere.length} teams x ${PB.PIT_SLOTS.length} positions carry the partner`, inp.teamsHere.length === 11 && PB.PIT_SLOTS.length === 15 && !bad.length, bad.slice(0, 8).join(' | '));
  const kit = SL.SLOTS.filter(x => ['crewSuit', 'crewHelmet', 'pitGantry', 'garage', 'pitWall'].includes(x.id)).length;
  check('the pit lane positions are positions of the slot table', kit === 5 && PB.PIT_SLOTS.every(id => SL.slotById[id]));
};

parts.drive = async () => {
  const DL = await imp('js/drive/look/livery.js'), GL = await imp('js/drive/cockpit/glove.js'), DS = await imp('js/drive/look/livery-suit.js');
  const s = newGame({ teamId: 'williams', seed: 3 }), teams = Object.keys(s.teams);
  await L.preloadLiveryAssets();
  // gloves and wheel covers
  const g = [], wc = [];
  for (const [i, id] of teams.entries()) {
    const tv = C.teamVisual(s, id), b = PROBES[i % PROBES.length];
    const gl = GL.paintGloveLogoTexture(withSlot(tv, 'gloves', b), null);
    if (!gl.texture) g.push(id); else { await gl.ready; const p = pixels(gl.texture.image); let ink = 0; for (let k = 3; k < p.length; k += 4) if (p[k] > 40) ink++; if (ink < 400) g.push(id); }
    const h0 = DL.wheelCoverFor(withSlot(tv, 'wheelCover', null), { hero: true }), h1 = DL.wheelCoverFor(withSlot(tv, 'wheelCover', b), { hero: true });
    if (!h1) { wc.push(id); continue; }
    await h1.ready; if (h0) await h0.ready;
    const size = h1.map.image.width; if (diff(h0 ? pixels(h0.map.image) : new Uint8ClampedArray(size * size * 4), pixels(h1.map.image), size, size).n < 30) wc.push(id);
  }
  check('driven car: gloves carry the partner, 11 teams', teams.length === 11 && !g.length, g.join(','));
  check('driven car: wheel covers carry the partner, 11 teams', !wc.length, wc.join(','));
  const m0 = L.getWheelMaterials('M', '#1a2a5a', null, null), m1 = L.getWheelMaterials('M', '#1a2a5a', PROBES[0], null);
  await new Promise(r => setTimeout(r, 800));
  check('watched car: wheel covers carry the partner', diff(pixels(m0.sharp.map.image), pixels(m1.sharp.map.image), m0.sharp.map.image.width, m0.sharp.map.image.height).n > 30);

  // the seated driver's suit atlas: the collar, shoulder and chest partners are painted inside their panels, nothing else moves
  const PANEL = { suitCollar: [0.42, 0, 0.58, 0.085], suitShoulder: [0.26, 0.02, 0.74, 0.19], suitChest: [0.365, 0.15, 0.635, 0.345] };
  const none = [], spill = [], keys = [];
  for (const [i, id] of teams.entries()) for (const q of ['high', 'low']) for (const slot of DS.SUIT_PARTNER_SLOTS) {
    const tv = C.teamVisual(s, id), b = PROBES[i % PROBES.length];
    const a = DS.sharedSuitFor(withSlot(tv, slot, null), { quality: q }), c = DS.sharedSuitFor(withSlot(tv, slot, b), { quality: q });
    await a.ready; await c.ready;
    const W = c.suitTexture.image.width, H = c.suitTexture.image.height, d = diff(pixels(a.suitTexture.image), pixels(c.suitTexture.image), W, H, 6), r = PANEL[slot];
    if (d.n < (q === 'high' ? 60 : 8)) none.push(`${id}/${q}/${slot}`);
    else if (d.x0 < Math.floor(r[0] * W) - 1 || d.x1 > Math.ceil(r[2] * W) + 1 || d.y0 < Math.floor(r[1] * H) - 1 || d.y1 > Math.ceil(r[3] * H) + 1) spill.push(`${id}/${q}/${slot}`);
    if (a.suitKey === c.suitKey) keys.push(`${id}/${slot}`);
    a.release(); c.release();
  }
  check(`seated suit atlas: ${DS.SUIT_PARTNER_SLOTS.join(', ')} show the partner, 11 teams, high and low`, DS.SUIT_PARTNER_SLOTS.length === 3 && !none.length, none.slice(0, 8).join(','));
  check('seated suit atlas: a partner only changes its own panel', !spill.length, spill.slice(0, 8).join(','));
  check('seated suit atlas: a new partner makes a new atlas (cache key)', !keys.length, keys.slice(0, 8).join(','));
  // every team's own day-one chest partner is on its suit
  const own = [];
  for (const id of teams) {
    const tv = C.teamVisual(s, id); if (!tv.livery.slots.suitChest) { own.push(id + ': no chest partner'); continue; }
    const a = DS.sharedSuitFor(withSlot(tv, 'suitChest', null), { quality: 'high' }), c = DS.sharedSuitFor(tv, { quality: 'high' }); await a.ready; await c.ready;
    if (diff(pixels(a.suitTexture.image), pixels(c.suitTexture.image), 1024, 512, 6).n < 60) own.push(id);
  }
  check('seated suit atlas: every team carries its chest partner', !own.length, own.join(','));

  // and the panels are on the real driver meshes: the chest logo on the chest of the rival body and of the player's body,
  // the collar and the shoulders on the player's body (the rival body starts below them)
  const THREE = await import('three'), { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { MeshoptDecoder } = await imp('js/vendor/meshopt/meshopt_decoder.module.js'), LD = await imp('js/drive/perf/loaders.js');
  const loadGlb = async (p) => {      // geometry only: Node decodes no images, so the materials are dropped from the file's JSON
    await MeshoptDecoder.ready;
    const buf = fs.readFileSync(ROOT + p), jl = buf.readUInt32LE(12), json = JSON.parse(buf.slice(20, 20 + jl).toString('utf8')), rest = buf.slice(20 + jl);
    for (const m of json.meshes || []) for (const pr of m.primitives) delete pr.material;
    delete json.materials; delete json.textures; delete json.images; delete json.samplers;
    let js = Buffer.from(JSON.stringify(json), 'utf8'); while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
    const head = Buffer.alloc(20); head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + js.length + rest.length, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4E4F534A, 16);
    const nb = Buffer.concat([head, js, rest]), loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const gl = await new Promise((res, rej) => loader.parse(nb.buffer.slice(nb.byteOffset, nb.byteOffset + nb.byteLength), '', res, rej));
    LD.dequantizeScene(gl.scene); gl.scene.updateMatrixWorld(true); return gl.scene;
  };
  const find = (root, test) => { let f = null; root.traverse(o => { if (!f && o.isMesh && test(o)) f = o; }); return f; };
  // area (cm2) of the front-facing triangles of a mesh whose uv1 lies in an atlas box, optionally only where keep(z) holds
  const areaIn = (geo, box, keep) => {
    const pos = geo.attributes.position, uv = geo.attributes.uv1, idx = geo.index, [u0, v0, u1, v1] = box; let area = 0;
    for (let t = 0; t < idx.count / 3; t++) {
      const a = idx.getX(t * 3), b = idx.getX(t * 3 + 1), c = idx.getX(t * 3 + 2);
      const cu = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, cvv = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
      if (cu < u0 || cu > u1 || cvv < v0 || cvv > v1) continue;
      const ax = pos.getX(b) - pos.getX(a), ay = pos.getY(b) - pos.getY(a), az = pos.getZ(b) - pos.getZ(a), bx = pos.getX(c) - pos.getX(a), by = pos.getY(c) - pos.getY(a), bz = pos.getZ(c) - pos.getZ(a);
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      if (nz <= 0) continue;                                    // faces the back: the front of the suit is what a logo reads on
      if (keep && !keep((pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3)) continue;
      area += 0.5 * Math.hypot(nx, ny, nz) * 1e4;
    }
    return area;
  };
  const boxOf = (slot, k = 0) => { const [x, y, w, h] = DS.suitPartnerBoxes(slot, 1000, 1000)[k]; return [x / 1000, y / 1000, (x + w) / 1000, (y + h) / 1000]; };
  const ext = find(await loadGlb('assets/models/parts/driver_lod1.glb'), o => o.name === 'DriverExt_Body').geometry.clone(); ext.userData = {};
  DS.prepareExtSuitUv1(ext);
  const extChest = areaIn(ext, boxOf('suitChest'), z => z < 0.22);
  check(`rival driver body: the chest partner lies on the chest (${extChest.toFixed(0)} cm2 facing forward)`, extChest > 80);
  const rig = find(await loadGlb('assets/models/parts/driver_body.glb'), o => o.isSkinnedMesh);
  DS.prepareRigSuitUv1(rig, null);
  const rigArea = { chest: areaIn(rig.geometry, boxOf('suitChest')), collar: areaIn(rig.geometry, boxOf('suitCollar')), shoulderR: areaIn(rig.geometry, boxOf('suitShoulder', 0)), shoulderL: areaIn(rig.geometry, boxOf('suitShoulder', 1)) };
  check(`player driver body: chest, collar and both shoulder partners lie on the front of the suit (${Object.entries(rigArea).map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')} cm2)`, rigArea.chest > 150 && rigArea.collar > 8 && rigArea.shoulderR > 15 && rigArea.shoulderL > 15);
  void THREE;
};

if (!parts[PART]) { console.log('FAIL unknown part', PART); failedN++; done(); }
try { await parts[PART](); } catch (e) { failedN++; console.log('FAIL', PART, 'threw:', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e); }
done();
