// F1 Manager 26: per-circuit track context for the race model (fm_race_engineer). Pure, runs under Node.
// Every circuit module is imported statically so that simulateSession() can stay synchronous.
// getTrack(id) builds once and caches: the TrackPath, the racing line, the benchmark speed profile calibrated to
// circuit.targetLap, a time table along the lap, the pit lane speed-limit lines and the overtaking spots.
import albertPark from '../circuits/albert-park.js';
import baku from '../circuits/baku.js';
import barcelona from '../circuits/barcelona.js';
import cota from '../circuits/cota.js';
import hungaroring from '../circuits/hungaroring.js';
import interlagos from '../circuits/interlagos.js';
import jeddah from '../circuits/jeddah.js';
import lasVegas from '../circuits/las-vegas.js';
import lusail from '../circuits/lusail.js';
import madring from '../circuits/madring.js';
import marinaBay from '../circuits/marina-bay.js';
import mexicoCity from '../circuits/mexico-city.js';
import miami from '../circuits/miami.js';
import monaco from '../circuits/monaco.js';
import montreal from '../circuits/montreal.js';
import monza from '../circuits/monza.js';
import redBullRing from '../circuits/red-bull-ring.js';
import sakhir from '../circuits/sakhir.js';
import sepang from '../circuits/sepang.js';
import shanghai from '../circuits/shanghai.js';
import silverstone from '../circuits/silverstone.js';
import spa from '../circuits/spa.js';
import suzuka from '../circuits/suzuka.js';
import yasMarina from '../circuits/yas-marina.js';
import zandvoort from '../circuits/zandvoort.js';
import { TrackPath } from '../trackpath.js';
import * as AI from '../ai.js';
import * as SIM from '../sim.js';
import { strategyData } from '../data/strategy.js';
import { TEAMS } from '../data/season.js';

export const CIRCUIT_MODULES = Object.fromEntries([albertPark, baku, barcelona, cota, hungaroring, interlagos, jeddah, lasVegas, lusail, madring, marinaBay, mexicoCity,
  miami, monaco, montreal, monza, redBullRing, sakhir, sepang, shanghai, silverstone, spa, suzuka, yasMarina, zandvoort].map(c => [c.id, c]));

// The pit box of a team: its place in TEAMS, in pit lane order. A team founded in a career is not in TEAMS and takes the
// next box, the last one before the pit exit (path.pit.box(11)). The view and the pit crew use the same rule.
const BOX_OF = Object.fromEntries(TEAMS.map((t, i) => [t.id, i]));
export const boxIndexOf = (teamId) => (BOX_OF[teamId] == null ? TEAMS.length : BOX_OF[teamId]);

const cache = new Map();
const TAU_STEP = 0.02;      // seconds of benchmark time between entries of the inverse table

export function getTrack(circuitId) {
  if (cache.has(circuitId)) return cache.get(circuitId);
  const circuit = CIRCUIT_MODULES[circuitId];
  if (!circuit) throw new Error(`Unknown circuit: ${circuitId}`);
  SIM.registerCircuit(circuit);
  const info = SIM.circuitInfo(circuitId);
  const path = new TrackPath(circuit);
  const line = AI.buildRaceLine(path);
  const zones = AI.buildZones(path, line);
  const cal = AI.calibrate(path, line, zones, circuit.targetLap);
  const profile = cal.profile, n = path.n, ds = path.ds, L = path.length;
  // time table: tS[i] = benchmark time from the line to centreline point i
  const tS = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) tS[i + 1] = tS[i] + ds * line.stretch[i] / (0.5 * (profile.v[i] + profile.v[(i + 1) % n]));
  const T0 = tS[n];
  const m = Math.ceil(T0 / TAU_STEP) + 1, sTab = new Float64Array(m + 1);
  for (let j = 0, i = 0; j <= m; j++) {
    const t = Math.min(T0, j * TAU_STEP);
    while (i < n - 1 && tS[i + 1] < t) i++;
    const span = tS[i + 1] - tS[i];
    sTab[j] = (i + (span > 0 ? (t - tS[i]) / span : 0)) * ds;
  }
  const sOfTau = (tau) => { const u = tau / TAU_STEP; let j = u | 0; if (j < 0) return 0; if (j >= m) return L; return sTab[j] + (sTab[j + 1] - sTab[j]) * (u - j); };
  const tauOfS = (s) => { const u = s / ds; let i = u | 0; if (i < 0) return 0; if (i >= n) return T0; return tS[i] + (tS[i + 1] - tS[i]) * (u - i); };
  const vAt = (s) => { const u = s / ds; let i = u | 0; if (i >= n) i = n - 1; const j = i === n - 1 ? 0 : i + 1; return profile.v[i] + (profile.v[j] - profile.v[i]) * (u - i); };
  const lineD = (s) => { const u = s / ds; let i = u | 0; if (i >= n) i = n - 1; const j = i === n - 1 ? 0 : i + 1; return line.d[i] + (line.d[j] - line.d[i]) * (u - i); };
  const lineK = (s) => { let i = Math.round(s / ds); if (i >= n) i -= n; return line.k[i]; };
  const halfW = (s) => { let i = Math.round(s / ds); if (i >= n) i -= n; return path.hw[i]; };
  const inZone = (s) => { let i = Math.round(s / ds); if (i >= n) i -= n; return zones.mask[i] === 1; };

  // Overtaking spots: heavy braking zones at the end of a flat-out run. q = how good a place to pass it is (0..1).
  const spots = [];
  {
    const v = profile.v, ph = profile.phase;
    let i0 = 0; while (i0 < n && ph[i0] === -1) i0++;
    for (let c = 0; c < n; c++) {
      const i = (i0 + c) % n;
      if (ph[i] !== -1 || ph[(i - 1 + n) % n] === -1) continue;
      let j = i, cnt = 0; while (ph[j] === -1 && cnt < n) { j = (j + 1) % n; cnt++; }
      const drop = v[i] - v[j]; c += cnt;
      if (drop < 14 || v[i] < 55) continue;
      // length of the run before the braking point with little steering
      let run = 0, b = i; while (run < 1400 && Math.abs(line.k[b]) < 0.004 && ph[b] !== -1 || run === 0) { b = (b - 1 + n) % n; run += ds; if (ph[b] === -1) break; }
      // apex: slowest point after the braking zone
      let a = j, best = v[j]; for (let q = 0; q < Math.round(120 / ds); q++) { const x = (j + q) % n; if (v[x] < best) { best = v[x]; a = x; } }
      let side = 0; for (let q = 0; q < Math.round(160 / ds) && !side; q++) { const k = line.k[(i + q) % n]; if (Math.abs(k) > 0.006) side = k > 0 ? 1 : -1; }
      const q = Math.min(1, run / 750) * Math.min(1, drop / 45) * Math.min(1, (v[i] - 50) / 30);
      if (q < 0.06) continue;
      spots.push({ s0: ((b * ds) % L + L) % L, sBrake: i * ds, sEnd: j * ds, sApex: a * ds, run, drop, side: side || 1, q });
    }
    spots.sort((x, y) => x.sBrake - y.sBrake);
    const sum = spots.reduce((t, x) => t + x.q, 0) || 1;
    for (const x of spots) x.share = x.q / sum;
  }
  const P = path.pit;
  const pitLim = P && P.zoneLen ? AI.pitLimitZone(path, profile, cal.perf, info.pitLoss || 21) : null;
  const sectors = (circuit.sectors && circuit.sectors.length === 2 ? circuit.sectors : [L / 3, 2 * L / 3]).slice();
  const ctx = { id: circuitId, circuit, info, path, L, n, ds, line, zones, profile, perf: cal.perf, T0, tS, sOfTau, tauOfS, vAt, lineD, lineK, halfW, inZone, spots, pitLim, sectors,
    pitLoss: pitLim ? pitLim.loss : info.pitLoss, strategy: strategyData(circuitId) || null };
  cache.set(circuitId, ctx);
  return ctx;
}
