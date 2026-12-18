// Wet practice in the live session (fm_race_engineer): a run on Softs, ten minutes in the garage, then out again on Intermediates.
//   flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js pracwet "type=practice&q=low&circuit=albert-park&weather=showers" 1280x800 0 dev/fm_race_engineer-pracwet.js
module.exports = async (page, shot) => {
  const run = (ms, until) => page.evaluate(([ms, until]) => {
    const test = until ? new Function('s', 'R', 'return ' + until) : null, race = window.__fm.race;
    window.__skipRender = true; let left = ms, hit = false;
    while (left > 0 && !race.done) { window.advanceTime(250); left -= 250; if (test && test(race.snapshot(), race.R)) { hit = true; break; } }
    window.__skipRender = false; window.advanceTime(50); return hit;
  }, [ms, until || null]);
  const state = () => page.evaluate(() => { const s = window.__fm.race.snapshot(), c = s.cars.find(x => x.driverId === 'leclerc');
    return JSON.stringify({ t: Math.round(s.t), clock: Math.round(s.session.clock), line: +s.weather.line.toFixed(2), state: c.q.state, tyre: c.compound || (c.tyre && c.tyre.compound), sectors: c.sectors,
      radio: s.radio.filter(r => r.driverId === 'leclerc').slice(0, 3).map(r => r.text), events: window.__fm.race.R.allEvents.filter(e => e.type === 'weather').map(e => e.text) }); });
  const snap = async (tag) => { await page.waitForTimeout(700); await shot(tag); console.log(tag, await state()); };
  const send = (compound) => page.evaluate((compound) => window.__fm.race.command({ type: 'sendOut', driverId: 'leclerc', compound, laps: 2 }), compound);
  const me = "s.cars.find(c => c.driverId === 'leclerc').q.state";
  console.log('send S', await send('S')); console.log('back', await run(900000, `${me} === 'garage' && s.t > 60`));
  await run(600000); console.log('send I', await send('I')); await run(35000); await snap('outlap');
  console.log('flying', await run(300000, `${me} === 'flying'`)); await run(45000); await snap('flying');
  console.log('drying', await run(1500000, "R.allEvents.some(e => e.type === 'weather' && /stopped/.test(e.text))")); await run(4000); await snap('drying');
};
