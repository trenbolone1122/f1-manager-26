// Shared by the live car panel, the grid planner and the paused strategy editor.
import { projectStint } from '../pitwall.js';
import { tyreModel } from '../../sim.js';
import { pct } from './util.js';

export function outlookFor(car, snap, { stint, firstLap, end, pace, wetAt, lapTime, rate } = {}) {
  const t = car.tyre, total = snap.totalLaps;
  const idx = car.stint ?? car.stops ?? 0;
  const start = firstLap == null ? (t.progress ?? Math.max(0, (car.lap || 1) - 1)) : firstLap;
  if (end == null) {
    end = car.plan?.length ? car.plan.slice(0, idx + 1).reduce((n, s) => n + s.laps, 0) : total;
    if (car.box) end = typeof car.box.when === 'number' ? car.box.when : car.lap + (car.box.when === 'next' ? 1 : 0);
  }
  const compound = stint?.compound || t.compound;
  const current = firstLap == null && t.compound === compound;
  const eff = current ? t.eff ?? (t.wear || 0) / (tyreModel[compound] || tyreModel.M).wear : 0;
  return projectStint({
    compound, rate: t.rate || rate || 1, pace: pace || car.pace, start, end: Math.min(total, end), total, eff,
    instr: car.instr, defending: current && t.defending, neutral: current && (snap.flag === 'sc' || snap.flag === 'vsc'),
    line: snap.weather?.line ?? snap.weather?.wetness ?? 0, wetAt, lapTime,
  });
}

export function windowLabel(projection) {
  const w = projection.window;
  return !w ? 'To flag' : w.open === w.close ? 'Box L' + w.open : 'Box L' + w.open + '-' + w.close;
}

// One point per completed lap on this set. The fixed scale is always 100% to 0%.
export function conditionTrend(history) {
  if (!history || history.length < 2) return null;
  const last = history.length - 1, n = Math.min(3, last);
  const average = (history[last] - history[last - n]) / n;
  const points = history.map((v, i) => (i * 60 / last).toFixed(1) + ',' + (1 + v * 16).toFixed(1)).join(' ');
  return {
    average, n, points,
    label: 'Condition over ' + last + (last === 1 ? ' lap: ' : ' laps: ') + '100% to ' + pct(1 - history[last]) + '%',
  };
}

export const lossLabel = value => (100 * value).toFixed(1) + '%/lap';
export const paceLabel = p => (p.delta > 0 ? '+' : '') + p.delta.toFixed(2) + 's';
export const wearLabel = p => (p.wearDelta > 0 ? '+' : '') + p.wearDelta + '% wear';
