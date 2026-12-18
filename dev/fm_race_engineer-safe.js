// The HUD's clear rectangle reaches the view through the session (fm_race_engineer).
//   flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js safe "type=quali&q=low&circuit=monza" 869x554 0 dev/fm_race_engineer-safe.js
module.exports = async (page, shot) => {
  await page.evaluate(() => { const v = window.__fm.view; window.__safe = []; const f = v.setSafeArea.bind(v); v.setSafeArea = (o) => { window.__safe.push(o); return f(o); }; });
  await page.evaluate(() => { window.advanceTime(600); });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { window.advanceTime(600); });
  await page.waitForTimeout(700);
  await shot('garage');
  await page.setViewportSize({ width: 1040, height: 620 });
  await page.waitForTimeout(900);
  await page.evaluate(() => { window.advanceTime(600); });
  await page.waitForTimeout(900);
  await shot('wide');
  console.log(await page.evaluate(() => JSON.stringify({ clear: window.__fm.ui.clearRect(), later: window.__safe, stage: (() => { const r = document.querySelector('.rc-stage').getBoundingClientRect(); return [r.width, r.height]; })() })));
};
