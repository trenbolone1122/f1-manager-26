// api.set reports the choice to config.onSetting (fm_race_engineer).
//   flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_race_engineer-shot.js setting "type=race&laps=5&nogl=1" 900x600 0 dev/fm_race_engineer-setting.js
module.exports = async (page) => {
  const out = await page.evaluate(() => { const api = window.__fm.api; const a = api.set('quality', 'high'), b = api.set('sound', false), c = api.set('quality', 'low'); return { ret: [a, b, c], seen: window.__settings, settings: api.settings }; });
  console.log(JSON.stringify(out));
};
