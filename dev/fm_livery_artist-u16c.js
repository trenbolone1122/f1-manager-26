// Update 16c check page (owner: fm_livery_artist): how long the showroom camera takes from one view to the next.
// The page puts its own clock under the showroom (performance.now and requestAnimationFrame), so a renderer of any speed can
// be played: 60 frames a second, 30, or one frame every two seconds as software GL gives. Every frame is really drawn.
// Result: window.__u16c = { cases: [{ name, ok, note }], errors }. Run by tests/fm_livery_artist-u16c.mjs inside a GL lock.
const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)));

// ---- the clock the showroom runs on
let T, queue = [];
function ownClock() {
  T = performance.now();
  performance.now = () => T;
  window.requestAnimationFrame = cb => { queue.push(cb); return queue.length; };
  window.cancelAnimationFrame = () => { queue = []; };
}
/** One frame, ms after the last one. */
function tick(ms) { T += ms; const run = queue; queue = []; for (const cb of run) cb(T); }

const cases = [], out = document.getElementById('out'), grid = document.getElementById('grid');
const add = (name, ok, note) => { cases.push({ name, ok: !!ok, note: note == null ? '' : String(note) }); out.textContent += (ok ? 'ok   ' : 'FAIL ') + name + (note != null && note !== '' ? '   ' + note : '') + '\n'; };
const r3 = v => Math.round(v * 1000) / 1000;

async function main() {
  const SR = await import('../js/showroom.js');
  const GLIDE = SR.GLIDE;
  const stage = document.createElement('div'); stage.style.cssText = 'width:300px;height:190px;position:relative';
  const canvas = document.createElement('canvas'); canvas.style.cssText = 'width:100%;height:100%;display:block';
  stage.append(canvas); grid.append(stage);
  const sr = SR.createShowroom(canvas, { quality: 'low' });
  const who = { teamId: 'astonmartin', driverId: 'alonso' };
  const go = view => sr.show(Object.assign({ view }, who));
  const KEYS = ['az', 'el', 'dist', 'x', 'y', 'z', 'fov', 'exp'];
  const wrap = a => ((a % 360) + 540) % 360 - 180;
  /** How far the camera is from the view's own preset: the largest of the differences (degrees, metres). */
  const off = p => Math.max(...KEYS.map(k => Math.abs(k === 'az' ? wrap(p.cur.az - p.preset.az) : p.cur[k] - p.preset[k])));
  const snapShot = label => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 190; c.title = label;
    c.getContext('2d').drawImage(canvas, 0, 0, 300, 190);
    const f = document.createElement('figure'); f.style.cssText = 'margin:0'; const cap = document.createElement('figcaption'); cap.textContent = label; f.append(c, cap); grid.append(f);
  };
  const pointer = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 7, bubbles: true }));
  const wheel = dy => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, bubbles: true }));

  add('the showroom tells how long a glide takes: between 0.8 and 1.0 s', GLIDE >= 0.8 && GLIDE <= 1.0 && typeof sr.pose === 'function', GLIDE + ' s');
  // Real asset loading can yield between shader compilations. Do not take over
  // the page clock before the car, seated driver and secondary views are ready.
  await sr.ready; go('car'); await sr.settle(); await sr.compileSecondaryViews(who);
  sr.stop(); ownClock(); sr.start(); tick(16.667); tick(16.667);
  async function swapTo(view) {
    go(view);
    // A subject swap keeps the previous subject on screen until commit. Wait
    // for that commit, without advancing the simulated camera even one frame.
    for (let i = 0; i < 1000; i++) {
      if (sr.pose().view === view) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('subject did not commit: ' + view);
  }
  add('start: the car view stands on its preset', off(sr.pose()) < 0.2 && !sr.pose().gliding, r3(off(sr.pose())));

  // ---- 1. a slow renderer: one frame every two seconds
  {
    const bad = [], order = ['onboard', 'car', 'side', 'top', 'rear', 'onboard', 'rear', 'top', 'side', 'car', 'top', 'onboard', 'side', 'rear', 'car'];
    snapShot('Front, before the click');
    order.forEach((v, i) => {
      go(v); const g = sr.pose().gliding; tick(2000); const p = sr.pose();
      if (!g || p.gliding || p.view !== v || off(p) > 1e-9) bad.push(`${v}: gliding ${g} then ${p.gliding}, off ${off(p)}`);
      if (i === 0) snapShot('On board, the first frame 2 s after the click');
    });
    add('one frame every 2 s: every car angle stands exactly on its view at the first frame after the click', !bad.length, bad.join('; ') || order.length + ' changes, both ways between the five angles');
  }
  {
    // 2.5 frames a second: done at the first frame 0.9 s or more after the click, on the way before
    go('onboard'); tick(400); const a = sr.pose(); tick(400); const b = sr.pose(); tick(400); const c = sr.pose();
    add('a frame every 0.4 s: on the way at 0.4 and 0.8 s, there at 1.2 s', a.gliding && b.gliding && !c.gliding && off(a) > off(b) && off(b) > 0 && off(c) <= 1e-9, [a, b, c].map(p => r3(off(p))).join(' > '));
  }
  // nothing moves a view without sway or spin once it stands; a swaying view stays within its sway
  {
    go('top'); tick(2000); let worst = 0; for (let i = 0; i < 6; i++) { tick(2000); worst = Math.max(worst, off(sr.pose())); }
    go('side'); tick(2000); let sw = 0; const lim = sr.pose().preset.sway; for (let i = 0; i < 12; i++) { tick(2000); sw = Math.max(sw, off(sr.pose())); }
    add('after it arrives: the top view stays put, the side view only sways', worst <= 1e-9 && sw > 0 && sw <= lim + 1e-6, `top ${worst}, side sways up to ${r3(sw)} of ${lim} degrees`);
  }

  // ---- 2. 60 and 30 frames a second: a smooth, eased move of the same length
  for (const fps of [60, 30]) {
    go('car'); tick(2000);
    const ms = 1000 / fps, p0 = sr.pose().cur; go('onboard');
    const steps = []; let n = 0, end = null, same = true;
    while (n < 200) {
      tick(ms); n++; const p = sr.pose(); const k = (p.cur.az - p0.az) / (p.goal.az - p0.az); steps.push(k);
      for (const q of ['el', 'dist', 'y', 'z', 'fov']) if (Math.abs((p.cur[q] - p0[q]) - (p.goal[q] - p0[q]) * k) > 1e-9) same = false;
      if (fps === 60 && [13, 27, 40].includes(n)) snapShot(`60 frames a second: frame ${n}`);
      if (!p.gliding) { end = p; break; }
    }
    if (fps === 60) snapShot(`60 frames a second: frame ${n}, arrived`);
    const want = Math.ceil(GLIDE * fps - 1e-6), d = steps.map((k, i) => k - (i ? steps[i - 1] : 0)), mid = steps[Math.round(GLIDE * fps / 2) - 1];
    add(`${fps} frames a second: the glide takes ${GLIDE} s and ends exactly on the view`, end && (n === want || n === want + 1) && off(end) <= 1e-9, `${n} frames, ${r3(n * ms / 1000)} s`);
    add(`${fps} frames a second: it eases in and out, never jumps, never turns back`, d.every(x => x >= -1e-12) && Math.max(...d) <= 3.2 / (GLIDE * fps) && d[0] < 0.002 * (60 / fps) ** 3 && d[d.length - 1] < 0.02 * (60 / fps) && Math.abs(mid - 0.5) < 0.06 && same,
      `largest step ${r3(Math.max(...d) * 100)} % of the way, first ${(d[0] * 100).toFixed(4)} %, half way at ${r3(mid)}`);
  }

  // ---- 3. the hand interrupts: drag
  {
    go('side'); for (let i = 0; i < 18; i++) tick(1000 / 60);                       // 0.3 s into the turn from On board to Side
    const a = sr.pose(); pointer('pointerdown', 150, 90); const b = sr.pose();
    pointer('pointermove', 110, 90); const c = sr.pose();
    add('drag: a grab ends the glide where the camera is', a.gliding && !b.gliding && KEYS.every(k => a.cur[k] === b.cur[k]) && Math.abs(b.goal.az - a.cur.az) < 1e-9 && off(a) > 5, `grabbed ${r3(Math.abs(wrap(a.cur.az - a.preset.az)))} degrees short of the view`);
    add('drag: the camera turns with the hand from there (40 px is 14 degrees)', Math.abs(c.goal.az - (a.cur.az + 14)) < 1e-9);
    for (let i = 0; i < 30; i++) tick(1000 / 60);
    const d = sr.pose(), rest = Math.max(...['dist', 'x', 'y', 'z', 'fov'].map(k => Math.abs(d.cur[k] - d.preset[k]) / Math.max(1, Math.abs(d.preset[k]))));
    add('drag: half a second on it stands where the hand put it, with the new view\'s distance and lens', Math.abs(d.cur.az - (a.cur.az + 14)) < 0.05 && Math.abs(wrap(d.cur.az - d.preset.az)) > 5 && rest < 0.005, `az ${r3(d.cur.az)}, rest off by ${r3(rest * 100)} %`);
    pointer('pointerup', 110, 90);
    for (let i = 0; i < 90; i++) tick(100);                                        // let go: after 2.5 s it turns home
    const e = sr.pose();
    add('drag: let go, the view turns home on its own', Math.abs(wrap(e.cur.az - e.preset.az)) <= e.preset.sway + 0.5 && Math.abs(e.cur.el - e.preset.el) < 0.05, `${r3(wrap(e.cur.az - e.preset.az))} degrees from home, sway ${e.preset.sway}`);
  }
  // ---- 4. the wheel interrupts
  {
    go('rear'); for (let i = 0; i < 18; i++) tick(1000 / 60);
    const a = sr.pose(); wheel(100); const b = sr.pose(), want = Math.min(a.preset.zoom[1], a.preset.dist * 1.08);
    add('wheel: a turn of the wheel ends the glide without a jump and asks for the new distance', a.gliding && !b.gliding && KEYS.every(k => a.cur[k] === b.cur[k]) && Math.abs(b.goal.dist - want) < 1e-9, `${r3(b.goal.dist)} m`);
    for (let i = 0; i < 138; i++) tick(1000 / 60);
    const c = sr.pose();
    add('wheel: 2.3 s on the camera stands on the view, zoomed', Math.abs(c.cur.dist - want) / want < 0.002 && Math.abs(wrap(c.cur.az - c.preset.az)) < 0.2 && Math.abs(c.cur.el - c.preset.el) < 0.05, `dist ${r3(c.cur.dist)}, ${r3(wrap(c.cur.az - c.preset.az))} degrees off`);
  }
  // ---- 5. drag and wheel on the slow renderer follow within a frame or two
  {
    go('side'); tick(2000); tick(2000);
    pointer('pointerdown', 150, 90); pointer('pointermove', 110, 90); const g = sr.pose().goal.az; tick(2000); const a = sr.pose(); pointer('pointerup', 110, 90);
    wheel(-100); const gd = sr.pose().goal.dist; tick(2000); tick(2000); const b = sr.pose();
    add('one frame every 2 s: a drag is followed in one frame, the wheel in two', Math.abs(a.cur.az - g) < 0.01 && Math.abs(b.cur.dist - gd) / gd < 0.002, `az off ${r3(Math.abs(a.cur.az - g))}, dist off ${r3(Math.abs(b.cur.dist - gd) / gd * 100)} %`);
  }
  // ---- 6. a second click during a glide; the same view asked again
  {
    go('car'); tick(2000);
    go('top'); for (let i = 0; i < 20; i++) tick(1000 / 60);
    const a = sr.pose(); go('side'); tick(1000 / 60); const b = sr.pose();
    let n = 1; while (sr.pose().gliding && n < 200) { tick(1000 / 60); n++; }
    const step = Math.max(...KEYS.map(k => Math.abs(b.cur[k] - a.cur[k])));
    add('a second angle during a glide: the camera goes on from where it is, for one more glide', a.gliding && b.gliding && step < 0.05 && (n === 54 || n === 55) && off(sr.pose()) <= 1e-9, `first step ${r3(step)}, ${n} frames`);
    go('onboard'); for (let i = 0; i < 20; i++) tick(1000 / 60);
    go('onboard'); let m = 20; while (sr.pose().gliding && m < 200) { tick(1000 / 60); m++; }
    add('the same angle asked again (a repaint) does not start the glide over', m === 54 || m === 55, m + ' frames in all');
  }
  // ---- 7. the groups: car to helmet and back change the model, so the camera stands at once and the picture fades in
  {
    await swapTo('helmet-front'); const p0 = sr.pose(); tick(1000 / 60); const p1 = sr.pose();
    let n = 1; while (sr.pose().fade < 1 && n < 200) { tick(1000 / 60); n++; }
    add('car to helmet at 60 frames a second: the camera stands at once, the picture fades in within half a second', !p0.gliding && off(p1) < 0.2 && p1.fade < 0.2 && n * 1000 / 60 <= 520, `${n} frames, ${r3(n / 60)} s`);
    const bad = [];
    for (const v of ['helmet-side', 'helmet-top', 'helmet-rear', 'helmet', 'helmet-front']) { go(v); const g = sr.pose().gliding; tick(2000); const p = sr.pose(); if (!g || p.gliding || p.view !== v || off(p) > 1e-9) bad.push(`${v}: ${g} ${p.gliding} ${off(p)}`); }
    add('one frame every 2 s: every helmet angle stands exactly on its view at the first frame after the click', !bad.length, bad.join('; ') || '5 changes');
    await swapTo('onboard'); tick(2000); const q = sr.pose();
    add('one frame every 2 s: helmet to car stands on the view and is fully lit at the first frame', !q.gliding && off(q) < 0.2 && q.fade === 1 && q.view === 'onboard', `fade ${q.fade}`);
    snapShot('helmet to On board, first frame');
  }
  // ---- 8. the turning car view keeps turning; a stopped showroom jumps
  {
    go('car'); tick(2000); const a = sr.pose(); for (let i = 0; i < 40; i++) tick(100); const b = sr.pose();
    add('the Front view starts its slow turn again after the glide', a.cur.az === a.goal.az && b.cur.az - a.cur.az > 3 && b.cur.az - a.cur.az < 25, `${r3(b.cur.az - a.cur.az)} degrees in 4 s`);
    sr.stop(); go('rear'); const c = sr.pose();
    add('stopped (not drawing every frame): a new angle stands at once', !c.gliding && off(c) <= 1e-9);
    sr.start();
  }
  // ---- 9. an upright phone stage has its own presets
  {
    stage.style.width = '150px'; stage.style.height = '260px'; sr.resize(); tick(2000);
    const bad = []; for (const v of ['top', 'rear', 'onboard', 'side', 'car']) { go(v); tick(2000); const p = sr.pose(); if (p.gliding || off(p) > 1e-9) bad.push(`${v}: ${off(p)}`); }
    add('upright stage, one frame every 2 s: every car angle stands on its upright preset at the first frame', !bad.length, bad.join('; '));
    snapShot('upright stage, Front');
  }
  sr.stop();
}
main().catch(e => errors.push(String(e && e.stack || e))).then(() => { window.__u16c = { cases, errors }; });
