// Dev only (fm_race_hud_builder): a small stand-in for js/race/model.js so the HUD can be built and tested without WebGL
// or the real model. It follows the RaceSnapshot and command shapes of CONTRACT.md. Not shipped in the game flow.
import { TEAMS, DRIVERS, POINTS } from '../js/data/season.js';
import * as SIM from '../js/sim.js';
import { PROGRAMMES } from '../js/race/timed.js';

function rng32(seed) { let a = seed >>> 0; const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.gauss = () => (f() + f() + f() + f() - 2) * 1.2; return f; }
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r3 = (x) => Math.round(x * 1000) / 1000;

export function fakeConfig({ type = 'race', circuitId = 'monza', laps = 14, teamId = 'ferrari', weather = 'showers', seed = 7 } = {}) {
  const teams = {}, drivers = {}, entries = [];
  for (const t of TEAMS) {
    teams[t.id] = { ...t };
    for (const id of t.drivers) { const d = DRIVERS.find(x => x.id === id); drivers[id] = { ...d, team: t.id }; entries.push({ driverId: id, teamId: t.id, pace: t.perf.pace, rating: (d.rating && d.rating[0]) || 85 }); }
  }
  const order = entries.slice().sort((a, b) => (b.pace * 2 + b.rating) - (a.pace * 2 + a.rating));
  const r = rng32(seed); for (let i = order.length - 1; i > 0; i--) { const j = Math.max(0, i - 1 - Math.floor(r() * 2)); const x = order[i]; order[i] = order[j]; order[j] = x; }
  const info = SIM.circuitInfo(circuitId);
  const lapT = info.lap * 1.07, total = laps * lapT;
  const fc = weather === 'dry' ? [{ t0: 0, t1: total, rain: 0, chance: 0.05 }]
    : weather === 'wet' ? [{ t0: 0, t1: total, rain: 0.55, chance: 0.9 }]
    : [{ t0: 0, t1: total * 0.32, rain: 0, chance: 0.2 }, { t0: total * 0.32, t1: total * 0.62, rain: 0.6, chance: 0.7 }, { t0: total * 0.62, t1: total, rain: 0, chance: 0.3 }];
  return { type, season: 2026, round: { round: 16, id: 'italy', name: 'Italian Grand Prix', circuit: circuitId, cc: 'it', date: '2026-09-06', laps: info.laps }, circuitId, entries, teams, drivers,
    grid: order.map(e => e.driverId), laps, playerTeamId: teamId, playerDrivers: teams[teamId].drivers.slice(), settings: { raceLength: 25, difficulty: 50, quality: 'low', speed: 1 }, seed, weather: { forecast: fc } };
}

export function createFakeRace(config, circuit) {
  const info = SIM.circuitInfo(circuit || config.circuitId);
  const L = circuit ? circuit.n * circuit.ds : info.lengthM;
  const pitEntry = circuit && circuit.pit ? circuit.pit.entryS : L - 250, pitExit = circuit && circuit.pit ? circuit.pit.exitS : 350;
  const pitLen = ((pitExit - pitEntry) % L + L) % L;
  const rnd = rng32(config.seed || 1);
  const timed = config.type === 'quali' || config.type === 'sprintQuali' || config.type === 'practice';
  const practice = config.type === 'practice';
  const N = config.laps || 12; const wearScale = clamp(info.laps / N, 1, 16);
  const players = new Set(config.playerDrivers);
  const grid = config.grid || config.entries.map(e => e.driverId);
  let evId = 0, rdId = 0;
  const events = [], radio = [], stopsLog = [];
  const S = { phase: timed ? 'racing' : 'grid', flag: 'green', t: 0, lap: timed ? 0 : 1, speed: 1, paused: false, lights: 0, order: 'free', sc: null, fastest: null, gridT: 0, done: false, finishT: null };
  const Q = timed ? { segs: config.type === 'practice' ? [{ name: 'FP', len: 600, advance: 0 }] : [{ name: 'Q1', len: 420, advance: 16 }, { name: 'Q2', len: 360, advance: 10 }, { name: 'Q3', len: 320, advance: 0 }], i: 0, clock: 0, between: false } : null;
  if (Q) { if (config.type === 'sprintQuali') Q.segs.forEach((s, i) => { s.name = 'SQ' + (i + 1); }); Q.clock = Q.segs[0].len; }
  const fcast = (config.weather && config.weather.forecast) || [];
  const W = { rain: 0, wetness: 0, trend: 'steady' }; let wetEver = false, dryEver = false;
  const rainAt = (t) => { for (const f of fcast) if (t >= f.t0 && t < f.t1) return f.rain; return 0; };

  const planFor = (i) => {
    const one = [['M', 'H'], ['M', 'H'], ['S', 'H'], ['H', 'M'], ['S', 'M']][i % 5];
    const first = Math.max(1, Math.round(N * (one[0] === 'S' ? 0.3 : one[0] === 'M' ? 0.44 : 0.58)) + ((i * 7) % 3) - 1);
    return [{ compound: one[0], laps: first }, { compound: one[1], laps: N - first }];
  };
  const cars = grid.map((id, i) => {
    const e = config.entries.find(x => x.driverId === id);
    const plan = planFor(i);
    return { driverId: id, teamId: e.teamId, k: 1 + (100 - e.pace) * 0.0006 + (95 - (e.rating || 88)) * 0.0004, pos: i + 1, gridPos: i + 1, s: timed ? pitEntry + pitLen * 0.5 : L - 9 - i * 8, d: (i % 2 ? -3 : 3), v: 0, lap: timed ? 0 : 0, dist: timed ? 0 : -(9 + i * 8),
      gap: 0, interval: 0, lastLap: null, bestLap: null, lapStart: 0, tyre: { compound: timed ? 'S' : plan[0].compound, age: 0, wear: 0, temp: 0.75 }, stops: 0, inPit: timed, pitPhase: timed ? 'garage' : null, pitT: 0, out: false,
      pace: 'balanced', energy: 'balanced', battery: 1, fuel: 1, damage: 0, penalty: 0, isPlayer: players.has(id), aero: 'corner', plan, box: null, instr: { defend: false, noFight: false, kerbs: true, liftCoast: false }, auto: false,
      noise: 0, finished: false, finishTime: null, sectors: [null, null, null], secState: ['', '', ''], secT: 0, sec: 0, tyres: [timed ? 'S' : plan[0].compound],
      q: timed ? { state: 'garage', best: null, lapsOnTyre: 0, eliminated: false, runs: 0, sets: practice ? { S: 2, M: 2, H: 1, I: 2, W: 2 } : { S: 5, M: 1, H: 0, I: 3, W: 2 }, programme: null, prep: practice ? { setup: 0.34, knowledge: 0.34, tyreData: 0.34 } : null, next: 5 + rnd() * 60 } : null, advice: null };
  });
  const byId = new Map(cars.map(c => [c.driverId, c]));
  const name = (id) => { const d = config.drivers[id]; return d ? d.last : id; };
  const ev = (type, text, driverId) => { events.unshift({ id: ++evId, t: S.t, lap: S.lap, type, driverId, text }); if (events.length > 40) events.pop(); };
  const say = (driverId, text, kind = 'info') => { radio.unshift({ id: ++rdId, t: S.t, driverId, text, kind }); if (radio.length > 30) radio.pop(); };

  function lapFactor(c) {
    const tm = SIM.tyreModel[c.tyre.compound] || SIM.tyreModel.M; const w = W.wetness;
    let f = c.k * 1.07;
    const slick = c.tyre.compound !== 'I' && c.tyre.compound !== 'W';
    if (slick) f += tm.pace + tm.deg * c.tyre.age * wearScale + (c.tyre.wear > 0.78 ? (c.tyre.wear - 0.78) * 0.25 : 0) + w * 0.26;
    else if (c.tyre.compound === 'I') f += 0.035 + Math.abs(w - 0.4) * 0.09 + (w < 0.12 ? 0.03 : 0);
    else f += 0.075 + (1 - w) * 0.1;
    f += { attack: -0.006, push: -0.003, balanced: 0, conserve: 0.006 }[c.pace] || 0;
    f += c.battery > 0.03 ? ({ overtake: -0.003, balanced: 0, harvest: 0.003 }[c.energy] || 0) : 0.004;
    if (c.instr.liftCoast) f += 0.004; if (!c.instr.kerbs) f += 0.001;
    return f + c.noise;
  }
  function boxWanted(c) {
    if (c.box) return c.box.when === 'now' || c.box.when === 'next' ? c.box.when === 'now' : c.lap >= c.box.when;
    if (timed) return false;
    let acc = 0; for (let i = 0; i < c.plan.length - 1; i++) { acc += c.plan[i].laps; if (c.lap === acc && c.stops === i) return true; }
    return false;
  }
  function nextCompound(c) { if (c.box && c.box.compound) return c.box.compound; const p = c.plan[c.stops + 1]; return p ? p.compound : (c.tyre.compound === 'H' ? 'M' : 'H'); }
  function newLap(c) {
    const tx = S.t - c.s / Math.max(c.v, 5); const lt = tx - c.lapStart; c.lapStart = tx;
    if (c.lap >= 1 && (!timed || (c.q && c.q.state === 'flying'))) {
      c.lastLap = r3(lt);
      if (!c.bestLap || lt < c.bestLap) { c.bestLap = r3(lt); if (timed) c.q.best = c.bestLap; }
      if (!S.fastest || lt < S.fastest.time) { S.fastest = { driverId: c.driverId, time: r3(lt), lap: c.lap }; if (c.lap > 2 || timed) ev('fastest', `Fastest lap: ${name(c.driverId)} ${fmt(lt)}`, c.driverId); }
    }
    c.lap++; c.tyre.age++; c.noise = rnd.gauss() * 0.0018; c.sec = 0; c.secT = S.t;
    if (c.box && c.box.when === 'next') c.box.when = 'now';
    if (timed) {
      const q = c.q;
      if (q.state === 'out') { q.state = 'flying'; c.lastLap = null; }
      else if (q.state === 'flying') { q.lapsOnTyre++; q.left--; if (q.left <= 0) q.state = 'in'; const pr = practice && PROGRAMMES[q.programme]; if (pr) for (const k in pr.yield) q.prep[k] = r3(Math.min(1, q.prep[k] + pr.yield[k])); }
    } else if (!S.done && c.pos === 1) {
      if (c.lap > N) { S.done = true; S.flag = 'chequered'; S.finishT = S.t; ev('flag', 'Chequered flag', c.driverId); } else S.lap = c.lap;
    }
    if (!timed && S.done && !c.finished) { c.finished = true; c.finishTime = S.t; }
    if (c.isPlayer && !timed && !c.finished) {
      if (c.tyre.wear > 0.7 && !c.box) say(c.driverId, 'Tyres are going away. We need to think about boxing.', 'warn');
      else if (c.lap % 3 === 0) say(c.driverId, c.interval && c.interval < 1.2 ? 'Car ahead is within range. Overtake mode is available.' : 'Pace is good. Keep it clean.');
    }
  }
  const fmt = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3); };

  function stepCar(c, dt) {
    if (c.out || (c.finished && S.t - c.finishTime > 12)) { c.v = Math.max(0, c.v - 30 * dt); if (c.finished) { c.s = (c.s + c.v * dt) % L; } return; }
    if (timed && c.q.state === 'garage') { c.v = 0; return; }
    const base = L / (info.lap * lapFactor(c));
    let v = base * (1 + 0.16 * Math.sin((c.s / L) * Math.PI * 10 + 1.3));
    if (S.phase === 'sc') v = Math.min(v, base * 0.62); else if (S.phase === 'vsc') v = base * 0.66;
    if (timed && (c.q.state === 'out' || c.q.state === 'in')) v *= 0.72;
    const rel = ((c.s - pitEntry) % L + L) % L;
    if (!c.inPit && rel < 40 && rel >= 0 && c.lap >= 1 && (boxWanted(c) || (timed && c.q.state === 'in')) && !c.passedEntry) {
      c.inPit = true; c.pitPhase = 'in'; c.pitT = 0; c.pitStop = timed ? 0 : 2.1 + rnd() * 0.9 + (rnd() < 0.06 ? 3 : 0);
      if (!timed) { ev('pit', `${name(c.driverId)} pits from P${c.pos}`, c.driverId); if (c.isPlayer) say(c.driverId, 'Box, box. Pit lane entry now.'); }
    }
    if (c.inPit) {
      v = 80 / 3.6;
      if (c.pitPhase === 'in' && rel >= pitLen * 0.5) { c.pitPhase = 'stop'; c.pitT = 0; }
      if (c.pitPhase === 'stop') {
        v = 0; c.pitT += dt;
        if (timed) { c.q.state = 'garage'; c.pitPhase = 'garage'; c.q.next = S.t + 25 + rnd() * 50; c.tyre.age = 0; c.tyre.wear = 0; c.v = 0; return; }
        if (c.pitT >= c.pitStop) {
          const from = c.tyre.compound, to = nextCompound(c);
          c.tyre = { compound: to, age: 0, wear: 0, temp: 0.4 }; c.tyres.push(to); c.stops++; c.box = null; c.pitPhase = 'out';
          stopsLog.push({ driverId: c.driverId, lap: c.lap, time: r3(c.pitStop), from, to });
          ev('pit', `${name(c.driverId)} ${c.pitStop.toFixed(1)} s stop, ${SIM.tyreModel[to].name} tyres`, c.driverId);
          if (c.isPlayer) say(c.driverId, `Good stop, ${c.pitStop.toFixed(1)} seconds. ${SIM.tyreModel[to].name} tyres fitted.`);
        }
      } else if (rel >= pitLen && rel < pitLen + 60) { c.inPit = false; c.pitPhase = null; }
    }
    c.v += clamp(v - c.v, -60 * dt, 22 * dt);
    const ds = c.v * dt; const s0 = c.s; c.s += ds; c.dist += ds;
    const sec = circuit && circuit.sectors ? circuit.sectors : [L / 3, 2 * L / 3];
    if (c.sec < 2 && c.s >= sec[c.sec] && s0 < sec[c.sec]) { c.sectors[c.sec] = r3(S.t - c.secT); c.secState[c.sec] = rnd() < 0.2 ? 'sb' : rnd() < 0.5 ? 'pb' : ''; c.secT = S.t; c.sec++; if (c.sec === 1) { c.sectors[1] = c.sectors[2] = null; c.secState[1] = c.secState[2] = ''; } }
    if (c.s >= L) { c.s -= L; if (c.sec === 2) { c.sectors[2] = r3(S.t - c.secT); c.secState[2] = rnd() < 0.2 ? 'sb' : rnd() < 0.5 ? 'pb' : ''; } newLap(c); }
    const slick = c.tyre.compound !== 'I' && c.tyre.compound !== 'W';
    const tm = SIM.tyreModel[c.tyre.compound] || SIM.tyreModel.M;
    const wk = ({ attack: 1.35, push: 1.15, balanced: 1, conserve: 0.8 }[c.pace] || 1) * (slick ? 1 : (W.wetness < 0.15 ? 3 : 0.8));
    c.tyre.wear = clamp(c.tyre.wear + (ds / L) * tm.wear * wearScale * info.tyre * wk, 0, 1);
    c.tyre.temp = clamp(c.tyre.temp + ((c.inPit ? 0.4 : 0.9 + (c.pace === 'attack' ? 0.2 : c.pace === 'conserve' ? -0.12 : 0) - W.wetness * 0.3) - c.tyre.temp) * dt * 0.1, 0, 1);
    c.battery = clamp(c.battery + ({ overtake: -0.012, balanced: 0.001, harvest: 0.01 }[c.energy] || 0) * dt * (0.8 + 0.4 * Math.sin(c.s / 300)), 0, 1);
    c.fuel = clamp(1 - c.dist / (N * L), 0, 1);
    c.aero = Math.sin((c.s / L) * Math.PI * 10 + 1.3) > 0.2 ? 'straight' : 'corner';
  }

  function order() {
    if (timed) {
      const seg = Q.segs[Q.i];
      const live = cars.filter(c => !c.q.eliminated).sort((a, b) => (a.q.best == null) - (b.q.best == null) || (a.q.best || 0) - (b.q.best || 0) || a.gridPos - b.gridPos);
      const outL = cars.filter(c => c.q.eliminated).sort((a, b) => a.pos - b.pos);
      live.forEach((c, i) => { c.pos = i + 1; c.gap = i === 0 || c.q.best == null || live[0].q.best == null ? (i === 0 ? 0 : null) : r3(c.q.best - live[0].q.best); c.interval = i === 0 || c.q.best == null || live[i - 1].q.best == null ? null : r3(c.q.best - live[i - 1].q.best); });
      outL.forEach((c, i) => { c.pos = live.length + i + 1; });
      return seg;
    }
    const run = cars.filter(c => !c.out).sort((a, b) => (a.finished && b.finished ? a.finishTime - b.finishTime : (b.finished - a.finished) || b.dist - a.dist));
    const outs = cars.filter(c => c.out).sort((a, b) => b.dist - a.dist);
    const lead = run[0]; const vAvg = L / (info.lap * 1.08);
    run.forEach((c, i) => {
      if (c.pos !== i + 1 && S.phase === 'racing' && S.t > 20 && i < c.pos - 1 && !c.inPit && run[i + 1] && !run[i + 1].inPit && rnd() < 0.5) ev('overtake', `${name(c.driverId)} takes P${i + 1} from ${name(run[i + 1].driverId)}`, c.driverId);
      c.pos = i + 1;
      const lapsDown = Math.floor((lead.dist - c.dist) / L);
      if (c.finished && lead.finished) { c.gap = i === 0 ? 0 : r3(c.finishTime - lead.finishTime); c.interval = i === 0 ? 0 : r3(c.finishTime - (run[i - 1].finishTime || c.finishTime)); return; }
      c.gap = i === 0 ? 0 : lapsDown >= 1 ? `+${lapsDown} LAP${lapsDown > 1 ? 'S' : ''}` : r3((lead.dist - c.dist) / vAvg);
      c.interval = i === 0 ? 0 : r3((run[i - 1].dist - c.dist) / vAvg);
    });
    outs.forEach((c, i) => { c.pos = run.length + i + 1; c.gap = 'OUT'; c.interval = 'OUT'; });
  }
  function advise() {
    for (const c of cars) {
      if (!c.isPlayer || timed) continue;
      let acc = 0, win = null; for (let i = 0; i < c.plan.length - 1; i++) { acc += c.plan[i].laps; if (i === c.stops) win = { open: Math.max(1, acc - 2), best: acc, close: Math.min(N - 1, acc + 3) }; }
      const loss = info.pitLoss * (S.phase === 'sc' ? 0.55 : 1);
      const rejoin = c.pos + cars.filter(o => !o.out && o.pos > c.pos && typeof o.gap === 'number' && typeof c.gap === 'number' && o.gap - c.gap < loss).length;
      const behind = cars.find(o => o.pos === c.pos + 1);
      const threat = behind && typeof behind.interval === 'number' && behind.interval < 2.5 && behind.stops === c.stops && c.tyre.age > 3 ? { by: behind.driverId, risk: behind.interval < 1.2 ? 'high' : 'med' } : null;
      const mate = cars.find(o => o.isPlayer && o !== c);
      const w = W.wetness, slick = c.tyre.compound !== 'I' && c.tyre.compound !== 'W';
      let text = '';
      if (slick && w > 0.22) text = w > 0.75 ? 'Full wets are now quicker' : 'Inters are now quicker';
      else if (!slick && w < 0.12) text = 'Slicks are now quicker';
      else if (S.phase === 'sc') text = 'Safety car: a stop now costs about ' + Math.round(loss) + ' s';
      c.advice = { window: win, undercut: threat, rejoin, stack: !!(mate && mate.box && c.box && mate.box.when === c.box.when), text, cross: text && S.phase !== 'sc' ? (slick ? (w > 0.75 ? 'W' : 'I') : 'slick') : null };
    }
  }

  let scPlan = !timed && N >= 8 ? { lap: Math.max(3, Math.round(N * 0.55)), len: 2 } : null;
  let retire = !timed ? { lap: Math.max(2, Math.round(N * 0.4)), idx: 17 } : null;
  let saidRain = 0;
  function step(dt) {
    if (S.paused || S.phase === 'finished') return;
    dt = Math.min(dt, 0.25);
    if (S.phase === 'grid') {
      S.gridT += dt; S.lights = clamp(Math.floor(S.gridT - 1), 0, 5);
      if (S.gridT > 7.2) { S.phase = 'racing'; S.lights = 0; S.t = 0; cars.forEach(c => { c.lapStart = 0; c.secT = 0; }); ev('flag', 'Lights out'); }
      return;
    }
    S.t += dt;
    const target = rainAt(S.t), ahead = rainAt(S.t + 180);
    W.rain += clamp(target - W.rain, -0.02 * dt, 0.02 * dt);
    W.wetness = clamp(W.wetness + (W.rain > 0.02 ? W.rain * 0.035 : -0.012) * dt, 0, 1);
    if (W.wetness > 0.17) wetEver = true; else dryEver = true;
    W.trend = ahead > W.rain + 0.05 ? 'worsening' : ahead < W.rain - 0.05 ? 'easing' : 'steady';
    if (!saidRain && ahead > 0.2 && W.rain < 0.05) { saidRain = 1; ev('info', 'Rain expected in 3 minutes'); for (const id of players) say(id, 'Rain is on the radar. Three minutes out.', 'warn'); }
    if (saidRain === 1 && W.rain > 0.15) { saidRain = 2; ev('info', 'Rain in the pit lane. Track declared wet.'); for (const id of players) say(id, 'It is raining now. Tell us when you want inters.', 'urgent'); }
    if (saidRain === 2 && W.rain < 0.03 && W.wetness < 0.5) { saidRain = 3; ev('info', 'Rain has stopped. A dry line is forming.'); for (const id of players) say(id, 'Rain has stopped. Track is drying.', 'info'); }
    for (const c of cars) {
      // rival strategists switch tyres with the weather
      if (!timed && !c.isPlayer && !c.box && !c.inPit && !c.out) {
        const slick = c.tyre.compound !== 'I' && c.tyre.compound !== 'W';
        if (slick && W.wetness > 0.28 + (c.gridPos % 5) * 0.05) c.box = { compound: 'I', when: 'now' };
        else if (!slick && W.wetness < 0.1 - (c.gridPos % 4) * 0.015) c.box = { compound: 'M', when: 'now' };
      }
      c.passedEntry = false; stepCar(c, dt);
    }
    if (timed) {
      Q.clock -= dt; const seg = Q.segs[Q.i];
      for (const c of cars) {
        const q = c.q; if (q.eliminated || c.isPlayer) continue;
        if (q.state === 'garage' && S.t >= q.next && Q.clock > info.lap * 2.2 && !Q.between) send(c, 'S', 1);
      }
      if (Q.clock <= 0 && !Q.between) {
        const flying = cars.some(c => !c.q.eliminated && (c.q.state === 'flying'));
        if (!flying || Q.clock < -info.lap * 1.2) endSegment(seg);
      }
      order();
    } else {
      order(); advise();
      if (scPlan && S.lap === scPlan.lap && S.phase === 'racing') { S.phase = 'sc'; S.flag = 'sc'; S.sc = { type: 'sc', lapsLeft: scPlan.len, ending: false, until: S.lap + scPlan.len }; ev('sc', 'Safety car deployed'); for (const id of players) say(id, 'Safety car, safety car. Stay positive on the delta.', 'urgent'); }
      if (S.phase === 'sc' && S.sc) { S.sc.lapsLeft = Math.max(0, S.sc.until - S.lap); if (S.sc.lapsLeft <= 1 && !S.sc.ending) { S.sc.ending = true; ev('sc', 'Safety car in this lap'); } if (S.lap >= S.sc.until) { S.phase = 'racing'; S.flag = 'green'; S.sc = null; scPlan = null; ev('flag', 'Green flag. Racing resumes.'); } }
      if (config.retirePlayer && S.lap >= 2) { const c = cars.find(x => x.isPlayer && !x.out); config.retirePlayer = false; if (c) { c.out = true; c.reason = 'Mechanical'; c.box = null; ev('retire', `${name(c.driverId)} is out. Power unit failure.`, c.driverId); } }
      if (retire && S.lap === retire.lap) { const c = cars.find(x => x.gridPos === retire.idx && !x.isPlayer); retire = null; if (c) { c.out = true; ev('retire', `${name(c.driverId)} retires with a power unit failure`, c.driverId); } }
      if (S.done && (cars.every(c => c.out || c.finished) || S.t - S.finishT > 45)) S.phase = 'finished';
    }
  }
  function send(c, compoundId, laps, prog) {
    const q = c.q; if (!q || q.eliminated || q.state !== 'garage' || Q.between) return;
    if (practice) { q.programme = PROGRAMMES[prog] ? prog : (laps >= 2 ? 'raceSim' : 'qualiSim'); laps = PROGRAMMES[q.programme].laps; }
    q.state = 'out'; q.runs++; q.left = laps || 1; q.lapsOnTyre = 0; c.inPit = true; c.pitPhase = 'out'; if (q.sets[compoundId] > 0) q.sets[compoundId]--; c.tyre = { compound: compoundId || 'S', age: 0, wear: 0, temp: 0.4 }; c.lap = 0; c.lapStart = S.t;
    if (c.isPlayer) say(c.driverId, 'Clear track ahead. Out lap, then push.');
  }
  function endSegment(seg) {
    Q.between = true; S.flag = 'chequered';
    ev('flag', `${seg.name} is over`);
    if (seg.advance > 0) cars.filter(c => !c.q.eliminated).sort((a, b) => a.pos - b.pos).slice(seg.advance).forEach(c => { c.q.eliminated = true; c.q.state = 'garage'; c.inPit = true; c.v = 0; });
    if (Q.i === Q.segs.length - 1) S.phase = 'finished';
  }
  function command(cmd) {
    const c = cmd.driverId ? byId.get(cmd.driverId) : null;
    if (cmd.type === 'pace' && c) c.pace = cmd.mode;
    else if (cmd.type === 'energy' && c) c.energy = cmd.mode;
    else if (cmd.type === 'box' && c) { if (timed) { if (c.q.state !== 'garage') c.q.state = 'in'; } else { c.box = { compound: cmd.compound, when: cmd.when || 'now' }; say(c.driverId, `Copy. Box ${cmd.when === 'next' ? 'next lap' : 'this lap'} for ${SIM.tyreModel[cmd.compound].name.toLowerCase()}s.`); } }
    else if (cmd.type === 'cancelBox' && c) { c.box = null; say(c.driverId, 'Stay out, stay out.'); }
    else if (cmd.type === 'plan' && c) { c.plan = cmd.stints.map(s => ({ compound: s.compound, laps: s.laps })); say(c.driverId, 'New plan received.'); }
    else if (cmd.type === 'order') { S.order = cmd.kind; ev('info', cmd.kind === 'swap' ? 'Team order: swap positions' : cmd.kind === 'hold' ? 'Team order: hold position' : 'Team order: free to race'); }
    else if (cmd.type === 'instruction' && c) c.instr[cmd.kind] = !!cmd.on;
    else if (cmd.type === 'auto' && c) c.auto = !!cmd.on;
    else if (cmd.type === 'sendOut' && c) send(c, cmd.compound, cmd.laps, cmd.programme);
    else if (cmd.type === 'nextSegment' && Q && Q.between && Q.i < Q.segs.length - 1) {
      Q.i++; Q.clock = Q.segs[Q.i].len; Q.between = false; S.flag = 'green'; S.fastest = null;
      cars.forEach(k => { if (!k.q.eliminated) { k.q.best = null; k.bestLap = null; k.lastLap = null; k.q.state = 'garage'; k.q.next = S.t + 4 + rnd() * 40; k.sectors = [null, null, null]; k.secState = ['', '', '']; k.inPit = true; k.v = 0; } });
    }
    else return false;
    return true;        // as the model answers: true when the command was taken
  }
  function snapshot() {
    return { type: config.type, wearScale, ranking: cars.slice().sort((a, b) => a.pos - b.pos).map(c => c.driverId), phase: S.phase, flag: S.flag, t: S.t, lap: Math.min(S.lap, N), totalLaps: N, speed: S.speed, paused: S.paused, lights: S.lights, order: S.order, sc: S.sc, fastest: S.fastest, events, radio,
      weather: { rain: W.rain, wetness: W.wetness, line: W.wetness * 0.8, trend: W.trend, declaredWet: W.wetness > 0.2, forecast: fcast },
      session: Q ? { type: config.type, segment: Q.segs[Q.i].name, clock: Math.max(0, Q.clock), advance: Q.segs[Q.i].advance, between: Q.between, index: Q.i, count: Q.segs.length } : { type: config.type },
      cars: cars.map(c => ({ driverId: c.driverId, teamId: c.teamId, pos: c.pos, gridPos: c.gridPos, s: c.s, d: c.d, v: c.v, lap: Math.max(timed ? 0 : 1, Math.min(c.lap, N)), gap: c.gap, interval: c.interval, lastLap: c.lastLap, bestLap: c.bestLap,
        tyre: { ...c.tyre }, stops: c.stops, inPit: c.inPit, pitPhase: c.pitPhase, out: c.out, reason: c.reason || '', pace: c.pace, energy: c.energy, battery: c.battery, fuel: c.fuel, damage: c.damage, penalty: c.penalty, isPlayer: c.isPlayer, aero: c.aero,
        plan: c.plan, stint: c.stops, auto: c.auto, box: c.box, instr: { ...c.instr }, sectors: c.sectors.slice(), secState: c.secState.slice(), advice: c.advice, q: c.q ? { state: c.q.state, best: c.q.best, lapsOnTyre: c.q.lapsOnTyre, eliminated: c.q.eliminated, runs: c.q.runs, sets: { ...c.q.sets }, programme: c.q.programme, prep: c.q.prep ? { ...c.q.prep } : null } : undefined, finished: c.finished })) };
  }
  function result() {
    const list = cars.slice().sort((a, b) => a.pos - b.pos); const pts = config.type === 'sprint' ? POINTS.sprint : POINTS.race; const lead = list[0];
    return { type: config.type, circuitId: config.circuitId, completed: S.phase === 'finished', laps: N,
      classification: list.map((c, i) => ({ driverId: c.driverId, teamId: c.teamId, pos: i + 1, grid: c.gridPos, laps: Math.min(c.lap - 1, N), time: timed ? c.q.best : r3(c.finishTime || S.t),
        gap: timed ? (i === 0 || c.q.best == null || lead.q.best == null ? (i === 0 ? 0 : null) : r3(c.q.best - lead.q.best)) : c.out ? 'DNF' : i === 0 ? 0 : c.gap, best: c.bestLap, pits: c.stops, tyres: c.tyres.slice(),
        status: c.out ? 'DNF' : 'FIN', penalty: 0, points: timed || c.out ? 0 : (pts[i] || 0), reason: c.out ? 'Power unit' : undefined })),
      fastestLap: S.fastest, events: events.slice().reverse(), stops: stopsLog.slice(), conditions: wetEver ? (dryEver ? 'mixed' : 'wet') : 'dry',
      prep: practice ? Object.fromEntries(cars.filter(c => c.q.runs > 0).map(c => [c.driverId, { ...c.q.prep }])) : undefined };
  }
  return { step, snapshot, command, result, get done() { return S.phase === 'finished'; }, setSpeed(x) { S.speed = x; }, pause() { S.paused = true; }, resume() { S.paused = false; }, state: S };
}
