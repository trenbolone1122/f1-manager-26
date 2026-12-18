// Tour of a live race for screenshots (fm_race_engineer): a player pit stop, a safety car, the restart and the results.
//   flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js tour "type=race&laps=8&q=low&weather=dry" 1280x800 0 dev/fm_race_engineer-tour.js
module.exports = async (page, shot) => {
  const run = (ms, until) => page.evaluate(([ms, until]) => {
    const test = until ? new Function('s', 'R', 'return ' + until) : null, race = window.__fm.race;
    window.__skipRender = true; let left = ms, hit = false;
    while (left > 0 && !race.done) { window.advanceTime(250); left -= 250; if (test && test(race.snapshot(), race.R)) { hit = true; break; } }
    window.__skipRender = false; window.advanceTime(50); return hit;
  }, [ms, until || null]);
  const text = async () => { const t = JSON.parse(await page.evaluate(() => window.render_game_to_text())); return JSON.stringify({ t: t.t, lap: t.lap, phase: t.phase, flag: t.flag, sc: t.sc, focus: t.focus, modal: t.modal, players: t.players.map(p => [p.driver, p.pos, p.tyre, p.stops, p.inPit]), events: t.events.slice(0, 4), radio: t.radio.slice(0, 3) }); };
  const snap = async (tag) => { await page.waitForTimeout(700); await shot(tag); console.log(tag, await text()); };
  console.log('pit', await run(600000, "s.cars.some(c => c.isPlayer && c.inPit && c.pitPhase === 'stop')")); await snap('pit');
  await run(20000);
  await page.evaluate(() => { const R = window.__fm.race.R; R.deploySC('Safety car deployed: debris on the track'); });
  console.log('sc', await run(240000, "s.sc && s.sc.out && !s.sc.waiting && R.sc.bunched")); await snap('sc');
  console.log('green', await run(600000, "!s.sc")); await run(6000); await snap('restart');
  console.log('flag', await run(1500000, "s.phase === 'finished'")); await snap('flag');
  await page.evaluate(() => { window.advanceTime(4000); }); await page.waitForTimeout(1500); await snap('result');
};
