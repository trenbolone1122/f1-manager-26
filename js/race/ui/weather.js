// Weather widget: rain now, track wetness, trend and the forecast for the next half hour (fm_race_hud_builder).
import { el, setText, setHTML, setVar, ICON, pct } from './util.js';
import { rainLabel } from '../weather.js';

// same bands as the model and race control, so the card and the messages agree
export const rainWord = (r) => (r < 0.03 ? 'Dry' : rainLabel(r));
export const trackWord = (w) => (w < 0.05 ? 'Dry track' : w < 0.25 ? 'Damp track' : w < 0.6 ? 'Wet track' : 'Very wet track');

/** Forecast rain and chance at a session time from [{ t0, t1, rain, chance }] (absolute seconds). */
export function forecastAt(forecast, t) {
  if (!forecast) return null;
  for (let i = 0; i < forecast.length; i++) { const f = forecast[i]; if (t >= f.t0 && t < f.t1) return f; }
  return forecast.length && t >= forecast[forecast.length - 1].t1 ? forecast[forecast.length - 1] : null;
}
/** Expected rain intensity: intensity weighted by its chance. */
export const expectedRain = (f) => (f ? (f.rain || 0) * (f.chance == null ? 1 : f.chance) : 0);

/** One line about what the sky does next. unit: seconds per "lap" or null for minutes. */
export function outlook(weather, t, lapTime) {
  const fc = weather && weather.forecast; if (!fc || !fc.length) return '';
  const wetNow = (weather.rain || 0) > 0.03;
  const when = (dt) => (lapTime ? `in about ${Math.max(1, Math.round(dt / lapTime))}\u00a0lap${Math.round(dt / lapTime) > 1 ? 's' : ''}` : `in ${Math.max(1, Math.round(dt / 60))}\u00a0min`);
  let slim = 0;
  for (let dt = 30; dt <= 1800; dt += 30) {
    const f = forecastAt(fc, t + dt); if (!f) break;
    if ((f.rain || 0) > 0.03 && f.chance != null && f.chance < 0.3) slim = Math.max(slim, f.chance);
    const wet = (f.rain || 0) > 0.03 && (f.chance == null || f.chance >= 0.3);
    if (!wetNow && wet) return `${f.rain >= 0.6 ? 'Heavy rain' : f.rain >= 0.25 ? 'Rain' : 'Light rain'} ${when(dt)}, ${pct(f.chance == null ? 1 : f.chance)}% chance`;
    if (wetNow && (f.rain || 0) <= 0.03) return `Rain should stop ${when(dt)}`;
  }
  if (!wetNow && slim >= 0.08) return `Small chance of a shower, ${pct(slim)}%`;
  return wetNow ? 'Rain stays for the next half hour' : 'No rain expected in the next half hour';
}

export function createWeather(config, { lapTime } = {}) {
  const root = el('div', 'rc-wx rc-pe');
  root.innerHTML = `
    <div class="rc-wx-now"><span class="rc-wx-icon"></span><div><b class="rc-wx-word"></b><span class="rc-wx-track"></span></div></div>
    <div class="rc-wx-wet" role="img"><i></i></div>
    <div class="rc-wx-fc"></div>
    <div class="rc-wx-out"><span class="rc-wx-trend"></span><span class="rc-wx-outtx"></span></div>`;
  const icon = root.querySelector('.rc-wx-icon'), word = root.querySelector('.rc-wx-word'), track = root.querySelector('.rc-wx-track'), trend = root.querySelector('.rc-wx-trend');
  const wet = root.querySelector('.rc-wx-wet i'), fcEl = root.querySelector('.rc-wx-fc'), out = root.querySelector('.rc-wx-outtx');
  const STEPS = [0, 5, 10, 15, 20, 25, 30];
  fcEl.innerHTML = STEPS.map((m) => `<span><i></i><em>${m === 0 ? 'Now' : '+' + m}</em></span>`).join('');
  const bars = Array.from(fcEl.querySelectorAll('i'));
  let lastKey = '';
  function update(snap) {
    const w = snap.weather; if (!w) { if (!root.hidden) root.hidden = true; return; }
    if (root.hidden) root.hidden = false;
    const rain = w.rain || 0, wetness = w.wetness || 0;
    const ic = rain > 0.03 ? 'rain' : wetness > 0.05 || (w.trend === 'worsening') ? 'cloud' : 'sun';
    if (icon._i !== ic) { icon.innerHTML = ICON[ic]; icon._i = ic; root.dataset.sky = ic; }
    setText(word, rain < 0.03 && wetness >= 0.05 ? 'No rain' : rainWord(rain));
    setText(track, trackWord(wetness) + (wetness >= 0.05 ? ' ' + pct(wetness) + '%' : ''));
    const tr = w.trend === 'worsening' ? 'Worsening' : w.trend === 'easing' ? 'Easing' : '';
    setText(trend, tr); if (trend._t !== w.trend) { trend.dataset.trend = w.trend || 'steady'; trend._t = w.trend; }
    setVar(wet, '--w', pct(wetness) + '%');
    const t = snap.t || 0; const key = Math.floor(t / 20) + '|' + (w.forecast ? w.forecast.length : 0) + '|' + Math.round(rain * 20);
    if (key !== lastKey) {
      lastKey = key;
      STEPS.forEach((m, i) => {
        const f = m === 0 ? { rain, chance: 1 } : forecastAt(w.forecast, t + m * 60);
        const r = f ? f.rain || 0 : 0, ch = f && f.chance != null ? f.chance : 1;
        bars[i].style.setProperty('--h', Math.round(Math.max(0.06, r) * 100) + '%');
        bars[i].style.setProperty('--o', r > 0.03 ? (0.2 + 0.8 * ch).toFixed(2) : '0.25');
        bars[i].className = r > 0.03 ? 'wet' : '';
        bars[i].title = r > 0.03 ? `${rainWord(r)}, ${pct(ch)}% chance` : 'Dry';
      });
      const lt = typeof lapTime === 'function' ? lapTime(snap) : null;
      setText(out, outlook(w, t, lt));
    }
  }
  return { el: root, update };
}

/** Small chip for the phone stage: icon and one word. */
export function createWeatherChip() {
  const root = el('div', 'rc-wxchip');
  root.innerHTML = '<span class="rc-wx-icon"></span><b></b>';
  const icon = root.firstChild, b = root.lastChild;
  return { el: root, update(snap) {
    const w = snap.weather; if (!w) { root.hidden = true; return; } root.hidden = false;
    const rain = w.rain || 0, wetness = w.wetness || 0; const ic = rain > 0.03 ? 'rain' : wetness > 0.05 || w.trend === 'worsening' ? 'cloud' : 'sun';
    if (icon._i !== ic) { icon.innerHTML = ICON[ic]; icon._i = ic; root.dataset.sky = ic; }
    setText(b, rain > 0.03 ? rainWord(rain) : wetness >= 0.05 ? trackWord(wetness).replace(' track', '') : w.trend === 'worsening' ? 'Rain coming' : 'Dry');
  } };
}
