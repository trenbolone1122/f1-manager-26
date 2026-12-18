// Update 12 tour with 24 cars (fm_race_engineer): the back of the grid, the getaway, a stop at the twelfth box, the results.
//   flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js u12-cota "type=race&laps=6&circuit=cota&cars=24&team=team12&q=low" 869x554 0 dev/fm_race_engineer-u12.js
module.exports = async (page, shot) => {
  const run = (ms, until) => page.evaluate(([ms, until]) => {
    const test = until ? new Function('s', 'R', 'return ' + until) : null, race = window.__fm.race;
    window.__skipRender = true; let left = ms, hit = false;
    while (left > 0 && !race.done) { window.advanceTime(100); left -= 100; if (test && test(race.snapshot(), race.R)) { hit = true; break; } }
    window.__skipRender = false; window.advanceTime(50); return hit;
  }, [ms, until || null]);
  const text = async () => { const t = JSON.parse(await page.evaluate(() => window.render_game_to_text())); return JSON.stringify({ t: t.t, lap: t.lap, phase: t.phase, camera: t.camera, focus: t.focus, modal: t.modal, players: t.players.map(p => [p.driver, p.pos, p.tyre, p.stops, p.inPit]), order: t.order.slice(-4) }); };
  const snap = async (tag) => { await page.waitForTimeout(700); await shot(tag); console.log(tag, await text()); };
  const cam = (name, focus) => page.evaluate(([n, f]) => { const a = window.__fm.api; if (f) a.focus(f); return a.camera(n); }, [name, focus || null]);
  console.log('camera', await cam('heli', 'camara')); await run(1500); await snap('grid');
  console.log('away', await run(30000, "s.phase === 'racing'")); await run(5000); await snap('away');
  console.log('camera', await cam('pit', 'tsunoda'));
  console.log('pit', await run(900000, "R.cars.some(c => c.driverId === 'tsunoda' && c.inPit && c.pit && c.pit.phase === 'stop' && !c.pit.queue)")); await snap('pit');
  await cam('auto');
  console.log('flag', await run(1500000, "s.phase === 'finished'")); await page.evaluate(() => { window.advanceTime(4000); }); await page.waitForTimeout(1200); await snap('result');
};
