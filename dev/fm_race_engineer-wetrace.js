// A race that is wet from lights to flag in the live session (fm_race_engineer): the default plan is one set of Intermediates with the pace preset to Conserve.
//   flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js wetrace "type=race&q=low&circuit=montreal&weather=wet&laps=18&seed=4" 1280x800 0 dev/fm_race_engineer-wetrace.js
module.exports = async (page, shot) => {
  const run = (ms, until) => page.evaluate(([ms, until]) => {
    const test = until ? new Function('s', 'R', 'return ' + until) : null, race = window.__fm.race;
    window.__skipRender = true; let left = ms, hit = false;
    while (left > 0 && !race.done) { window.advanceTime(250); left -= 250; if (test && test(race.snapshot(), race.R)) { hit = true; break; } }
    window.__skipRender = false; window.advanceTime(50); return hit;
  }, [ms, until || null]);
  const state = () => page.evaluate(() => { const s = window.__fm.race.snapshot(), R = window.__fm.race.R;
    const mine = s.cars.filter(x => x.driverId === 'leclerc' || x.driverId === 'hamilton').map(c => { const k = R.cars.find(x => x.driverId === c.driverId);
      return { id: c.driverId, pos: c.pos, lap: c.lap, pace: k.pace, nurse: !!k.nurse, tyre: k.tyre.compound, wear: +(k.tyre.eff || 0).toFixed(1), plan: k.plan.map(x => x.compound + x.laps).join(' '), out: !!k.out }; });
    const lit = [...document.querySelectorAll('button')].filter(b => /Conserve|Balanced|Push/.test(b.textContent) && (b.classList.contains('on') || b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true')).map(b => b.textContent.trim());
    return JSON.stringify({ t: Math.round(s.t), line: +s.weather.line.toFixed(2), mine, lit, radio: s.radio.filter(r => /Conserve|plan/i.test(r.text)).slice(0, 4).map(r => r.driverId + ': ' + r.text) }); });
  const snap = async (tag) => { await page.waitForTimeout(700); await shot(tag); console.log(tag, await state()); };
  const lap = "s.cars.find(c => c.driverId === 'leclerc').lap";
  await run(30000, `${lap} >= 1 && s.t > 25`); await snap('start');
  await run(1500000, `${lap} >= 9`); await snap('half');
  await run(3000000); await snap('flag');
};
