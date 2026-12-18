// Benchmark runner: drives the real game in GPU Chrome (Playwright, ANGLE OpenGL) on a fixed autopilot segment
// and writes out/perf/<name>.json with frame-time percentiles, GPU/CPU ms, worst hitches and render counts.
//
// Usage:
//   node tools/perf.mjs --name spa-race-high --circuit spa --mode race --rain 0 --cam chase --quality high --duration 12
//   node tools/perf.mjs --suite baseline [--out out/perf] [--duration 10] [--shot]
//   node tools/perf.mjs --name spa-stress4k --circuit spa --mode race --quality high --stress --duration 10
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const has = k => args.includes('--' + k);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/perf')));
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const SUITES = {
  baseline: [
    { name: 'baseline-spa-trial-dry-chase-high', circuit: 'spa', mode: 'trial', rain: 0, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'baseline-spa-race-dry-chase-high', circuit: 'spa', mode: 'race', rain: 0, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'baseline-spa-race-rain-chase-high', circuit: 'spa', mode: 'race', rain: 0.85, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'baseline-spa-race-dry-cockpit-high', circuit: 'spa', mode: 'race', rain: 0, cam: 'cockpit', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'baseline-spa-race-dry-chase-low', circuit: 'spa', mode: 'race', rain: 0, cam: 'chase', quality: 'low', size: '1920x1080', scale: 1 },
    { name: 'baseline-spa-race-dry-chase-stress4k', circuit: 'spa', mode: 'race', rain: 0, cam: 'chase', quality: 'high', size: '3840x2160', scale: 1, stress: true },
  ],
  quick: [
    { name: 'quick-spa-race-dry-chase-high', circuit: 'spa', mode: 'race', rain: 0, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'quick-spa-race-rain-chase-high', circuit: 'spa', mode: 'race', rain: 0.85, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'quick-spa-race-dry-chase-low', circuit: 'spa', mode: 'race', rain: 0, cam: 'chase', quality: 'low', size: '1920x1080', scale: 1 },
  ],
  tiers: [
    { name: 'tier-spa-race-low', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'low', size: '1920x1080', scale: 1 },
    { name: 'tier-spa-race-med', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'med', size: '1920x1080', scale: 1 },
    { name: 'tier-spa-race-high', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1 },
    { name: 'tier-spa-race-ultra', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  ab: [
    { name: 'ab-full', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0' },
    { name: 'ab-no-sky', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=sky' },
    { name: 'ab-no-road', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=road' },
    { name: 'ab-no-props', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=props' },
    { name: 'ab-no-nature', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=nature' },
    { name: 'ab-no-post', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=post' },
    { name: 'ab-no-probe', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=probe' },
    { name: 'ab-no-shadow', circuit: 'spa', mode: 'race', rain: 0.6, cam: 'chase', quality: 'high', size: '1920x1080', scale: 1, extra: 'governor=0&nolook=shadow' },
  ],
  matrix: [
    { name: 'mat-spa-dry-low',   circuit: 'spa', mode: 'race', rain: 0,   cam: 'chase,cockpit,tcam', quality: 'low',   size: '1600x900', scale: 1 },
    { name: 'mat-spa-dry-med',   circuit: 'spa', mode: 'race', rain: 0,   cam: 'chase,cockpit,tcam', quality: 'med',   size: '1600x900', scale: 1 },
    { name: 'mat-spa-dry-high',  circuit: 'spa', mode: 'race', rain: 0,   cam: 'chase,cockpit,tcam', quality: 'high',  size: '1600x900', scale: 1 },
    { name: 'mat-spa-dry-ultra', circuit: 'spa', mode: 'race', rain: 0,   cam: 'chase,cockpit,tcam', quality: 'ultra', size: '1600x900', scale: 1 },
    { name: 'mat-spa-rain-low',   circuit: 'spa', mode: 'race', rain: 0.7, cam: 'chase,cockpit', quality: 'low',   size: '1600x900', scale: 1 },
    { name: 'mat-spa-rain-med',   circuit: 'spa', mode: 'race', rain: 0.7, cam: 'chase,cockpit', quality: 'med',   size: '1600x900', scale: 1 },
    { name: 'mat-spa-rain-high',  circuit: 'spa', mode: 'race', rain: 0.7, cam: 'chase,cockpit', quality: 'high',  size: '1600x900', scale: 1 },
    { name: 'mat-spa-rain-ultra', circuit: 'spa', mode: 'race', rain: 0.7, cam: 'chase,cockpit', quality: 'ultra', size: '1600x900', scale: 1 },
  ],
  spa_audit: [
    // 1 car (trial) — dry & rain 0.8 across all 4 tiers, chase + cockpit
    { name: 'audit-spa-1car-dry-low',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-med',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-high',   circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-ultra',  circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-low',   circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-med',   circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-high',  circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-ultra', circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
    // Full grid (race, 22 cars) — dry & rain 0.8 across all 4 tiers, chase + cockpit
    { name: 'audit-spa-grid-dry-low',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-med',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-high',   circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-ultra',  circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-low',   circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-med',   circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-high',  circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-ultra', circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  // Short single-scenario suites (<3 min each, within the 4-min solo pod queue cutoff)
  spa_1car_dry: [
    { name: 'audit-spa-1car-dry-low',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-med',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-high',   circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-dry-ultra',  circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  spa_1car_rain: [
    { name: 'audit-spa-1car-rain-low',   circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-med',   circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-high',  circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-1car-rain-ultra', circuit: 'spa', mode: 'trial', rain: 0.8, cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  spa_grid_dry: [
    { name: 'audit-spa-grid-dry-low',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-med',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-high',   circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-dry-ultra',  circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  spa_grid_rain: [
    { name: 'audit-spa-grid-rain-low',   circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'low',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-med',   circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'med',   size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-high',  circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'audit-spa-grid-rain-ultra', circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase,cockpit', quality: 'ultra', size: '1920x1080', scale: 1 },
  ],
  spa_smoke: [
    { name: 'smoke-spa-1car-dry-high',   circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
    { name: 'smoke-spa-grid-dry-high',   circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase,cockpit', quality: 'high',  size: '1920x1080', scale: 1 },
  ],
  // Budget gate: single short solo run (~40-60s) printing PASS/FAIL per system
  gate: [
    { name: 'gate-spa-1car-dry-high',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true },
  ],
  gate_grid: [
    { name: 'gate-spa-grid-dry-high',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true },
  ],
  gate_matrix: [
    { name: 'auto-spa-1car-dry',         circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'auto',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
    { name: 'gate-spa-grid-dry-high',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 8 },
    { name: 'gate-spa-1car-dry-med',     circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'med',   size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
  ],
  gate_phys_wx: [
    { name: 'gate-spa-1car-dry-high',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
    { name: 'gate-spa-grid-dry-high',    circuit: 'spa', mode: 'race',  rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
    { name: 'gate-spa-grid-rain-high',   circuit: 'spa', mode: 'race',  rain: 0.8, cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
  ],
  auto_tier: [
    { name: 'auto-spa-1car-dry',         circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'auto',  size: '1920x1080', scale: 1, audit: true, gate: true },
  ],
  cockpit_pass: [
    { name: 'cockpit-pass-spa-dry-high', circuit: 'spa', mode: 'trial', rain: 0,   cam: 'cockpit',       quality: 'high',  size: '1920x1080', scale: 1, cockpitPassProbe: true },
  ],
  // Combined short solo verification (<90s total): auto-tier + 1-car budget gate + cockpit double-render pass probe
  verify_perf: [
    { name: 'auto-spa-1car-dry',         circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'auto',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
    { name: 'gate-spa-1car-dry-high',    circuit: 'spa', mode: 'trial', rain: 0,   cam: 'chase',         quality: 'high',  size: '1920x1080', scale: 1, audit: true, gate: true, duration: 6 },
    { name: 'cockpit-pass-spa-dry-high', circuit: 'spa', mode: 'trial', rain: 0,   cam: 'cockpit',       quality: 'high',  size: '1920x1080', scale: 1, cockpitPassProbe: true, shot: true, duration: 4 },
  ],
};

function evaluateBudgetGate(report, cfg) {
  const q = cfg.quality === 'auto' ? (report.config.qualityActive || 'high') : cfg.quality;
  const tierKey = q === 'ultra' ? 'high' : q;
  const isGrid = cfg.mode === 'race';
  const sys = report.steady.cpuBySystem || {};
  const sb = report.sceneBreakdown || {};
  const sa = report.sceneAudit || null;
  const propsLimits = {
    high: { tris: 220000, shadowTris: 60000 },
    med:  { tris: 110000, shadowTris: 25000 },
    low:  { tris: 60000,  shadowTris: 0 },
  }[tierKey] || { tris: 220000, shadowTris: 60000 };

  const checks = [];
  const add = (system, metric, actual, budget, unit, pass) => {
    checks.push({ system, metric, actual, budget, unit, status: pass ? 'PASS' : 'FAIL' });
  };

  if (sys.cockpitUpd) {
    add('driver', 'cockpitUpd avg', sys.cockpitUpd.avg, 0.3, 'ms', sys.cockpitUpd.avg <= 0.3);
  }
  if (sys.physics) {
    const pLim = isGrid ? 4.0 : 2.0;
    add('physics', isGrid ? 'physics avg (22 cars)' : 'physics avg (1 car)', sys.physics.avg, pLim, 'ms', sys.physics.avg <= pLim);
  }
  const pTris = sb.props ? sb.props.tris : 0;
  const pShad = sb.props ? sb.props.shadowTris : 0;
  add('props', `visible tris (${tierKey})`, pTris, propsLimits.tris, 'tris', pTris <= propsLimits.tris);
  add('props', `shadow tris (${tierKey})`, pShad, propsLimits.shadowTris, 'tris', pShad <= propsLimits.shadowTris);

  const cams = report.config.cameras || [];
  if (cams.length === 1 && cams[0] === 'chase') {
    const cTris = sb.cockpit ? sb.cockpit.tris : 0;
    add('cockpit', 'tub+wheel+ctrl chase', cTris, 15000, 'tris', cTris <= 15000);
    if (sb.driver) {
      add('driver', 'driver tris in chase', sb.driver.tris, 15000, 'tris', sb.driver.tris <= 15000);
    }
  }
  const cCamSys = report.steady.perCam && report.steady.perCam.cockpit && report.steady.perCam.cockpit.cpuBySystem;
  if (cCamSys && cCamSys.cockpitMirrors) {
    add('cockpit', 'mirrors avg (cockpit)', cCamSys.cockpitMirrors.avg, 1.0, 'ms', cCamSys.cockpitMirrors.avg <= 1.0);
  }
  const texMB = sa && sa.textures ? (sa.textures.totalMB != null ? sa.textures.totalMB : sa.textures.estimatedMB) : null;
  if (texMB != null) {
    add('look', 'texture VRAM', Math.round(texMB * 100) / 100, 700, 'MB', texMB <= 700);
  }
  if (sys.weatherCover) {
    if (cfg.rain === 0) {
      add('weather', 'weatherCover dry avg', sys.weatherCover.avg, 0.1, 'ms', sys.weatherCover.avg <= 0.1);
    } else {
      add('weather', 'weatherCover rain avg', sys.weatherCover.avg, 0.25, 'ms', sys.weatherCover.avg <= 0.25);
    }
  }
  add('frame', 'steady avg fps', report.steady.fpsAvg, 55, 'fps', report.steady.fpsAvg >= 55);
  add('frame', 'steady p95 frame', report.steady.frameMs.p95, 22, 'ms', report.steady.frameMs.p95 <= 22);

  const passed = checks.filter(c => c.status === 'PASS').length;
  return {
    pass: passed === checks.length,
    passed,
    total: checks.length,
    tierEvaluated: tierKey,
    checks,
  };
}

function printBudgetGate(name, gate) {
  console.log(`\n[gate] ${name} (${gate.passed}/${gate.total} PASS — overall ${gate.pass ? 'PASS' : 'FAIL'}):`);
  for (const c of gate.checks) {
    const cmp = c.metric.includes('fps') ? `>= ${c.budget}` : `<= ${c.budget}`;
    console.log(`  [${c.status}] ${c.system.padEnd(8)} ${c.metric.padEnd(24)} actual=${String(c.actual).padStart(9)} ${c.unit.padEnd(4)} (budget ${cmp} ${c.unit})`);
  }
}

function statsFrom(arr) {
  if (!arr.length) return { p50: 0, p95: 0, p99: 0, worst1Pct: 0, max: 0, mean: 0, min: 0, samples: 0 };
  const s = arr.slice().sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += s[i];
  const r = v => Math.round(v * 100) / 100;
  const at = p => s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
  const wCount = Math.max(1, Math.ceil(s.length * 0.01));
  let wSum = 0;
  for (let i = s.length - wCount; i < s.length; i++) wSum += s[i];
  return {
    p50: r(at(0.50)),
    p95: r(at(0.95)),
    p99: r(at(0.99)),
    worst1Pct: r(wSum / wCount),
    max: r(s[s.length - 1]),
    mean: r(sum / s.length),
    min: r(s[0]),
    samples: s.length,
  };
}

async function runCase(browser, port, cfg) {
  const [W, H] = (cfg.stress && !cfg.sizeExplicit ? '3840x2160' : cfg.size).split('x').map(Number);
  const scale = cfg.scale != null ? cfg.scale : 1;
  const cams = String(cfg.cam || 'chase').split(',').filter(Boolean);
  const durationSec = cfg.duration;
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

  const log = [];
  page.on('console', m => {
    const t = m.type();
    if (t === 'error' || t === 'warning' || /\[(drive|perf)/.test(m.text())) log.push(`[${t}] ${m.text()}`.slice(0, 1200));
  });
  page.on('pageerror', e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 1500)));

  // Instrument rAF + lightweight steady-phase WebGL2 compile/upload hooks before any page script executes.
  await page.addInitScript(() => {
    const rec = {
      active: false,
      phase: 'boot',
      glTrack: false,
      frames: [],
      gpuMs: [],
      lastNow: 0,
      gpuTimerOk: false,
      gpuDisjoint: 0,
      tOrigin: performance.now(),
      sysActive: false,
      curGl: { link: 0, compile: 0, mip: 0, bigTex: [], bufN: 0, bufBytes: 0, hints: [] },
      curSys: {
        physics: 0, fx: 0, weatherUpd: 0, weatherCover: 0, sparks: 0,
        flora: 0, props: 0, cockpitUpd: 0, cockpitMirrors: 0,
        postTotal: 0, sceneDraw: 0, roadUpd: 0, roadMirror: 0,
        sky: 0, probe: 0, sunShadow: 0, track: 0, cars: 0,
        hud: 0, audio: 0, viewUpd: 0, viewRnd: 0,
      },
    };
    window.__perfBench = rec;
    const proto = typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext.prototype : null;
    if (proto) {
      const oLink = proto.linkProgram;
      proto.linkProgram = function () {
        if (rec.glTrack) rec.curGl.link++;
        return oLink.apply(this, arguments);
      };
      const oComp = proto.compileShader;
      proto.compileShader = function () {
        if (rec.glTrack) rec.curGl.compile++;
        return oComp.apply(this, arguments);
      };
      const oSrc = proto.shaderSource;
      proto.shaderSource = function (_sh, src) {
        if (rec.glTrack && typeof src === 'string' && rec.curGl.hints.length < 6) {
          const m = src.match(/#define SHADER_NAME ([^\n]+)|\/\/\s*(post-[^\n]+|kit-[^\n]+|fx-[^\n]+|spray[^\n]*)|uniform\s+\w+\s+(u[A-Z]\w+)/);
          if (m) rec.curGl.hints.push((m[1] || m[2] || m[3] || '').trim().slice(0, 60));
        }
        return oSrc.apply(this, arguments);
      };
      const oMip = proto.generateMipmap;
      proto.generateMipmap = function () {
        if (rec.glTrack) rec.curGl.mip++;
        return oMip.apply(this, arguments);
      };
      const oTex2 = proto.texImage2D;
      proto.texImage2D = function () {
        if (rec.glTrack) {
          const a = arguments;
          const w = typeof a[3] === 'number' ? a[3] : (a[5] && (a[5].naturalWidth || a[5].width) || 0);
          const h = typeof a[4] === 'number' ? a[4] : (a[5] && (a[5].naturalHeight || a[5].height) || 0);
          if ((w >= 256 || h >= 256) && rec.curGl.bigTex.length < 8) rec.curGl.bigTex.push(`${w}x${h}`);
        }
        return oTex2.apply(this, arguments);
      };
      const oSub2 = proto.texSubImage2D;
      proto.texSubImage2D = function () {
        if (rec.glTrack) {
          const a = arguments;
          const w = typeof a[4] === 'number' ? a[4] : (a[6] && (a[6].naturalWidth || a[6].width) || 0);
          const h = typeof a[5] === 'number' ? a[5] : (a[6] && (a[6].naturalHeight || a[6].height) || 0);
          if ((w >= 256 || h >= 256) && rec.curGl.bigTex.length < 8) rec.curGl.bigTex.push(`sub:${w}x${h}`);
        }
        return oSub2.apply(this, arguments);
      };
      const oBuf = proto.bufferData;
      proto.bufferData = function (_t, d) {
        if (rec.glTrack) {
          rec.curGl.bufN++;
          rec.curGl.bufBytes += typeof d === 'number' ? d : (d && d.byteLength ? d.byteLength : 0);
        }
        return oBuf.apply(this, arguments);
      };
    }
    const origRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = function (cb) {
      return origRaf(now => {
        const dt = rec.lastNow > 0 ? now - rec.lastNow : 0;
        rec.lastNow = now;
        const cs = rec.curSys;
        if (rec.sysActive) {
          for (const k in cs) cs[k] = 0;
        }
        const g = rec.curGl;
        if (rec.glTrack) {
          g.link = 0; g.compile = 0; g.mip = 0; g.bufN = 0; g.bufBytes = 0;
          g.bigTex.length = 0; g.hints.length = 0;
        }
        const c0 = performance.now();
        cb(now);
        const cpuMs = performance.now() - c0;
        const d = window.__drive;
        if (d && d.running) {
          const w = d.world, b = w && w.body, v = d.view;
          const info = v && v.renderer && v.renderer.info;
          const entry = {
            n: rec.frames.length,
            phase: rec.phase,
            wallMs: Math.round((now - rec.tOrigin) * 10) / 10,
            worldTime: w ? Math.round(w.time * 100) / 100 : 0,
            racePhase: w ? w.phase : '',
            frameMs: Math.round(dt * 100) / 100,
            cpuMs: Math.round(cpuMs * 100) / 100,
            cam: v ? v.camera : '',
            kmh: b ? Math.round((b.speed || 0) * 3.6) : 0,
            s: b ? Math.round(b.s || 0) : 0,
            calls: v && v.post ? v.post.lastCalls : 0,
            tris: v && v.post ? v.post.lastTris : 0,
          };
          if (rec.glTrack && info) {
            entry.progs = info.programs ? info.programs.length : 0;
            entry.texs = info.memory ? info.memory.textures : 0;
            entry.geos = info.memory ? info.memory.geometries : 0;
            if (g.link || g.compile || g.bigTex.length || g.bufBytes >= 32768 || g.mip >= 2) {
              entry.gl = {
                link: g.link,
                compile: g.compile,
                mip: g.mip,
                bufN: g.bufN,
                bufBytes: g.bufBytes,
                bigTex: g.bigTex.slice(),
                hints: g.hints.slice(),
              };
            }
          }
          if (rec.sysActive && rec.phase === 'steady') {
            const postFx = Math.max(0, cs.postTotal - cs.sceneDraw);
            entry.sys = {
              physics: cs.physics,
              fx: cs.fx,
              weather: cs.weatherUpd + cs.weatherCover + cs.sparks,
              weatherUpd: cs.weatherUpd,
              weatherCover: cs.weatherCover,
              sparks: cs.sparks,
              flora: cs.flora,
              props: cs.props,
              cockpit: cs.cockpitUpd + cs.cockpitMirrors,
              cockpitUpd: cs.cockpitUpd,
              cockpitMirrors: cs.cockpitMirrors,
              post: cs.postTotal,
              sceneDraw: cs.sceneDraw,
              postFx,
              road: cs.roadUpd + cs.roadMirror,
              roadUpd: cs.roadUpd,
              roadMirror: cs.roadMirror,
              sky: cs.sky,
              probe: cs.probe,
              sunShadow: cs.sunShadow,
              track: cs.track,
              cars: cs.cars,
              hud: cs.hud,
              audio: cs.audio,
              viewUpd: cs.viewUpd,
              viewRnd: cs.viewRnd,
            };
          }
          rec.frames.push(entry);
        }
      });
    };
  });

  const qp = [
    'go=1', 'mute=1', 'hud=0', 'auto=1',
    `circuit=${encodeURIComponent(cfg.circuit)}`,
    `mode=${encodeURIComponent(cfg.mode)}`,
    `rain=${cfg.rain}`,
    `quality=${encodeURIComponent(cfg.quality)}`,
    `cam=${encodeURIComponent(cams[0])}`,
  ];
  if (scale !== 1) qp.push(`scale=${scale}`);
  if (cfg.noWarmup) qp.push('warmup=0');
  if (cfg.noGovernor) qp.push('governor=0');
  if (cfg.extra) qp.push(cfg.extra);
  if (cfg.shot) qp.push('capture=1');
  const url = `http://127.0.0.1:${port}/drive.html?${qp.join('&')}`;

  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let started = false;
  for (let k = 0; k < 240; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { log.push('[start error] ' + st.error); break; }
    await page.waitForTimeout(250);
  }
  const startedMs = Date.now() - t0;
  if (!started) {
    console.error(`[perf] ${cfg.name}: FAILED TO START (${startedMs}ms)`, log);
    await page.close();
    return { name: cfg.name, started: false, startedMs, log };
  }

  // Attach GPU timer query hook on view.render if native window.__perf() does not already own it,
  // and run gpu.js detection/micro-benchmark once if not already run by the game.
  const envInfo = await page.evaluate(async () => {
    const d = window.__drive, v = d.view, r = v.renderer, gl = r.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glInfo = {
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      webgl2: r.capabilities.isWebGL2,
      maxTextureSize: r.capabilities.maxTextureSize,
      maxAnisotropy: r.capabilities.getMaxAnisotropy(),
      maxSamples: r.capabilities.isWebGL2 ? gl.getParameter(gl.MAX_SAMPLES) : 0,
      timerQuery: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      parallelCompile: !!gl.getExtension('KHR_parallel_shader_compile'),
    };
    const hasNativePerf = typeof window.__perf === 'function' && !!(v.perf && v.perf.meter);
    let gpuDetect = v.perf && v.perf.gpu ? v.perf.gpu : null;
    if (!gpuDetect) {
      try {
        const mod = await import('/js/drive/perf/gpu.js');
        gpuDetect = await mod.detectGpuTier(r, { forceBench: true, ignoreSavedOverride: true });
      } catch (e) {
        gpuDetect = { error: String(e && e.message || e) };
      }
    }
    const nativeWarmup = v.perf && v.perf.warmupReport ? v.perf.warmupReport : null;
    if (!hasNativePerf && glInfo.timerQuery) {
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const free = Array.from({ length: 8 }, () => gl.createQuery());
      const pending = [];
      const rec = window.__perfBench;
      rec.gpuTimerOk = true;
      const origRender = v.render.bind(v);
      v.render = function () {
        if (pending.length) {
          const disj = gl.getParameter(ext.GPU_DISJOINT_EXT);
          if (disj) rec.gpuDisjoint++;
          while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = pending.shift();
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            free.push(q);
            if (!disj && typeof ns === 'number' && ns >= 0) {
              rec.gpuMs.push({ phase: rec.phase, ms: Math.round(ns * 1e-4) / 100 });
            }
          }
        }
        const q = free.pop();
        if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        origRender();
        if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(q); }
      };
    }
    // Attach zero-alloc per-system CPU timing wrappers on live game subsystems
    const rec = window.__perfBench;
    const cs = rec.curSys;
    const wrap = (obj, method, key) => {
      if (!obj || typeof obj[method] !== 'function') return;
      const orig = obj[method];
      obj[method] = function (...a) {
        const t0 = performance.now();
        const out = orig.apply(this, a);
        cs[key] += performance.now() - t0;
        return out;
      };
    };
    wrap(d.world, 'step', 'physics');
    wrap(v.fx, 'update', 'fx');
    wrap(v.weather, 'update', 'weatherUpd');
    wrap(v.weather, 'renderCover', 'weatherCover');
    wrap(v.sparks, 'update', 'sparks');
    wrap(v.look && v.look.nature, 'update', 'flora');
    wrap(v.look && v.look.props, 'update', 'props');
    wrap(v.cockpit, 'update', 'cockpitUpd');
    wrap(v.cockpit, 'renderMirrors', 'cockpitMirrors');
    wrap(v.post, 'render', 'postTotal');
    wrap(v.post, 'draw', 'sceneDraw');
    wrap(v.look && v.look.road, 'update', 'roadUpd');
    wrap(v.look && v.look.road, 'renderMirror', 'roadMirror');
    wrap(v.look && v.look.sky, 'update', 'sky');
    wrap(v.look && v.look.probe, 'update', 'probe');
    wrap(v.look && v.look.sunShadow, 'update', 'sunShadow');
    wrap(v.track, 'update', 'track');
    if (Array.isArray(v.cars)) {
      for (let i = 0; i < v.cars.length; i++) {
        if (v.cars[i] && v.cars[i].car) wrap(v.cars[i].car, 'update', 'cars');
      }
    }
    wrap(d.hud, 'update', 'hud');
    wrap(d.audio, 'updateSession', 'audio');
    wrap(v, 'update', 'viewUpd');
    wrap(v, 'render', 'viewRnd');
    rec.sysActive = true;
    return { glInfo, hasNativePerf, gpuDetect, nativeWarmup };
  });

  // Use native warmupReport when view.js ran warmupSession; only invoke standalone warmup if native did not run
  let warmupResult = envInfo.nativeWarmup || null;
  if (cfg.warmup && !warmupResult) {
    warmupResult = await page.evaluate(async () => {
      const d = window.__drive, v = d.view;
      try {
        const mod = await import('/js/drive/perf/warmup.js');
        const res = await mod.warmupSession({
          renderer: v.renderer,
          scene: v.scene,
          camera: v.camera3d,
          post: v.post,
          cars: v.cars,
          player: v.player,
          weather: v.weather,
          road: v.look && v.look.road,
          cockpit: v.cockpit,
          carProbe: v.look && v.look.probe,
        });
        window.__perfBench.frames.length = 0;
        window.__perfBench.gpuMs.length = 0;
        window.__perfBench.lastNow = 0;
        return res;
      } catch (e) {
        return { error: String(e && e.stack || e) };
      }
    });
  }

  // Cold-start phase (default 2.0s; shortened via --cold-sec for batched hitch scans)
  const coldMs = Math.max(0, Math.round((cfg.coldSec != null ? cfg.coldSec : 2) * 1000));
  if (coldMs > 0) {
    await page.evaluate(() => { window.__perfBench.phase = 'cold'; });
    await page.waitForTimeout(coldMs);
  }

  // In race mode, wait for lights out so steady-state measures 22 cars actively racing; otherwise short settle
  if (cfg.mode === 'race') {
    await page.evaluate(() => { window.__perfBench.phase = 'grid'; });
    for (let k = 0; k < 160; k++) {
      const ph = await page.evaluate(() => window.__drive.world && window.__drive.world.phase);
      if (ph === 'racing') break;
      await page.waitForTimeout(100);
    }
  }

  // Optional pit-stop prep: place car cleanly ~320 m before pit entry before steady recording begins
  let pitEvents = null;
  if (cfg.pitStop) {
    pitEvents = { requested: false, phases: [], startCompound: null, endCompound: null };
    const prep = await page.evaluate(() => {
      const d = window.__drive, w = d.world;
      const P = w.path && w.path.pit;
      if (!P || !w.pit) return { ok: false, reason: 'no-pit' };
      const s0 = w.path.wrap(P.entryS - 320);
      const d0 = w.line ? w.line.at(s0, 'd') : 0;
      const v0 = Math.min(48, (w.path && w.track ? 48 : 48));
      w.body.place(s0, d0, v0);
      w.body.dist = s0 - w.path.length;
      if (d.view && d.view.look && d.view.look.probe && typeof d.view.look.probe.update === 'function') {
        try { d.view.look.probe.update(d.view.camera3d, d.view.player && d.view.player.car && d.view.player.car.group, { forceAll: true }); } catch {}
      }
      return { ok: true, entryS: Math.round(P.entryS), s0: Math.round(s0), compound: w.body.compound };
    });
    pitEvents.prep = prep;
    await page.waitForTimeout(800);
  }

  // Steady-state measurement window (fixed autopilot driving segment)
  await page.evaluate(() => {
    window.__perfBench.phase = 'steady';
    window.__perfBench.glTrack = true;
    const meter = window.__drive && window.__drive.view && window.__drive.view.perf && window.__drive.view.perf.meter;
    if (meter && typeof meter.reset === 'function') meter.reset();
  });

  if (cfg.pitStop) {
    await page.keyboard.press('KeyF');
    pitEvents.requested = true;
    const targetCompound = pitEvents.prep && pitEvents.prep.compound === 'I' ? 'W' : 'I';
    const tEnd = Date.now() + durationSec * 1000;
    let swapped = false;
    while (Date.now() < tEnd) {
      await page.waitForTimeout(250);
      const st = await page.evaluate((tc) => {
        const w = window.__drive && window.__drive.world;
        const p = w && w.pit;
        if (!p) return null;
        if (p.canChoose && !p.confirmed) {
          p.selectCompound(tc);
          p.confirmSelection();
        }
        return { phase: p.phase, compound: w.body.compound, active: p.active, confirmed: p.confirmed };
      }, targetCompound);
      if (st) {
        if (!pitEvents.phases.length || pitEvents.phases[pitEvents.phases.length - 1] !== st.phase) {
          pitEvents.phases.push(st.phase);
        }
        pitEvents.endCompound = st.compound;
        if (st.phase === 'idle' && pitEvents.phases.includes('out')) {
          // Completed full pit entry -> stop -> exit; drive 3 more seconds on track then finish
          if (!swapped) { swapped = true; await page.waitForTimeout(3000); break; }
        }
      }
    }
  } else if (cfg.midRainSec > 0) {
    const firstMs = Math.min(durationSec * 1000 - 2000, Math.max(1000, Math.round(cfg.midRainSec * 1000)));
    await page.waitForTimeout(firstMs);
    await page.keyboard.press('KeyN'); // dry -> light rain + Inter tyres
    await page.waitForTimeout(Math.min(4000, Math.max(1500, durationSec * 1000 - firstMs - 1500)));
    await page.keyboard.press('KeyN'); // light rain -> heavy rain + Wet tyres
    const remMs = Math.max(1000, durationSec * 1000 - firstMs - 4000);
    await page.waitForTimeout(remMs);
  } else {
    const segMs = Math.round((durationSec * 1000) / cams.length);
    for (let i = 0; i < cams.length; i++) {
      if (i > 0) {
        await page.evaluate(c => { window.__drive.view.setCamera(c); }, cams[i]);
      }
      await page.waitForTimeout(segMs);
    }
  }
  await page.evaluate(() => { window.__perfBench.glTrack = false; });

  let shotFile = null;
  if (cfg.shot) {
    shotFile = path.join(OUT, cfg.name + '.png');
    await page.screenshot({ path: shotFile, type: 'png' });
  }

  const collected = await page.evaluate(async (doAudit) => {
    const d = window.__drive, v = d.view, w = d.world;
    let sceneAudit = null;
    if (doAudit) {
      try {
        const bmod = await import('/js/drive/perf/budget.js');
        sceneAudit = bmod.auditScene(v.scene, v.renderer);
      } catch (e) {
        sceneAudit = { error: String(e && e.message || e) };
      }
    }
    // Lightweight per-subsystem scene breakdown (visible meshes, tris, shadow casters, shadow tris)
    const sceneBreakdown = {};
    const addB = (cat, tris, casts) => {
      let b = sceneBreakdown[cat];
      if (!b) b = sceneBreakdown[cat] = { meshes: 0, tris: 0, shadowCasters: 0, shadowTris: 0 };
      b.meshes++;
      b.tris += tris;
      if (casts) {
        b.shadowCasters++;
        b.shadowTris += tris;
      }
    };
    const classify = (obj) => {
      let p = obj;
      while (p && p !== v.scene) {
        const n = p.name || '';
        if (n === 'drive-driver') return 'driver';
        if (n === 'drive-cockpit' || n.startsWith('cockpit-') || n === 'drive-steer') return 'cockpit';
        if (n.startsWith('car-')) return 'cars';
        if (n === 'trackside-props' || n.startsWith('trackside-')) return 'props';
        if (v.track && p === v.track.group) return 'track';
        if (/nature|flora|foliage|tree|bush|grass|turf/i.test(n)) return 'flora';
        if (/prop|trackside|kit|grandstand|gantry|barrier|marshal|building|structure/i.test(n)) return 'props';
        if (/rain|spray|weather|lightning|lens|puddle|cloud/i.test(n)) return 'weather';
        if (/drive-fx|fx-|spark|smoke|dust|debris|exhaust/i.test(n)) return 'fx';
        if (/sky/i.test(n)) return 'sky';
        p = p.parent;
      }
      return 'other';
    };
    const isVisChain = (obj) => {
      let p = obj;
      while (p) { if (!p.visible) return false; p = p.parent; }
      return true;
    };
    const shadowMapOn = !!(v.renderer && v.renderer.shadowMap && v.renderer.shadowMap.enabled);
    v.scene.traverse(o => {
      if (!o.isMesh || !o.geometry || !isVisChain(o)) return;
      const g = o.geometry;
      const baseTris = Math.floor((g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3);
      const count = o.isInstancedMesh ? (o.count || 0) : 1;
      if (count <= 0) return;
      addB(classify(o), baseTris * count, shadowMapOn && !!o.castShadow);
    });
    return {
      frames: window.__perfBench.frames,
      gpuMs: window.__perfBench.gpuMs,
      gpuTimerOk: window.__perfBench.gpuTimerOk,
      gpuDisjoint: window.__perfBench.gpuDisjoint,
      viewStats: v.stats(),
      nativePerf: typeof window.__perf === 'function' ? window.__perf() : null,
      sceneAudit,
      sceneBreakdown,
      mirrorFrames: v.mirrorFrames ? v.mirrorFrames() : null,
      worldEnd: { time: Math.round(w.time * 100) / 100, lap: w.timing.lap, phase: w.phase, s: Math.round(w.body.s), kmh: Math.round(w.body.speed * 3.6) },
    };
  }, !!cfg.audit);

  // Optional hardware GPU-timer per-system bisect (freezes on a busy steady frame and times each system solo)
  let gpuBisect = null;
  if (cfg.bisect) {
    gpuBisect = await page.evaluate(async () => {
      const d = window.__drive, v = d.view, r = v.renderer, gl = r.getContext();
      const sc = v.scene, cam = v.camera3d;
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!ext) return { error: 'no-timer-query' };

      // Hold main.js rAF completely during bisect (window.__drive IS state in main.js!)
      // and disable meter's internal beginGpu()/endGpu() so our bisect query never nests (GL_INVALID_OPERATION).
      const prevRunning = d.running;
      const prevRaf = d.raf;
      d.running = false;
      if (prevRaf) cancelAnimationFrame(prevRaf);
      const meter = v.perf && v.perf.meter;
      const origBeginGpu = meter && meter.beginGpu;
      const origEndGpu = meter && meter.endGpu;
      if (meter) {
        if (origBeginGpu) meter.beginGpu = () => {};
        if (origEndGpu) meter.endGpu = () => {};
      }
      const isVis = (o) => { let p = o; while (p) { if (!p.visible) return false; p = p.parent; } return true; };
      const countVis = (root) => {
        let meshes = 0, tris = 0;
        if (!root) return { meshes, tris };
        root.traverse(o => {
          if (!o.isMesh || !o.geometry || !isVis(o)) return;
          const g = o.geometry;
          const bt = Math.floor((g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3);
          const cnt = o.isInstancedMesh ? (o.count || 0) : 1;
          if (cnt <= 0) return;
          meshes++;
          tris += bt * cnt;
        });
        return { meshes, tris };
      };

      // Warm GPU up to full boost clock (P0) before timing by rendering 40 tight frames
      for (let i = 0; i < 40; i++) v.render();
      gl.finish();

      async function timeMode(label, frames = 30, setup = null, teardown = null, customRender = null) {
        if (setup) setup();
        for (let i = 0; i < 6; i++) {
          if (customRender) customRender(); else v.render();
        }
        gl.finish();
        const free = Array.from({ length: 8 }, () => gl.createQuery());
        const pending = [];
        const gpuSamples = [];
        const cpuSamples = [];
        let callsSum = 0, trisSum = 0, nCalls = 0;
        for (let i = 0; i < frames; i++) {
          while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = pending.shift();
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            free.push(q);
            if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && ns >= 0) gpuSamples.push(ns * 1e-6);
          }
          // Wait if query pool full
          if (!free.length && pending.length) {
            gl.flush();
            await new Promise(res => setTimeout(res, 2));
            while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
              const q = pending.shift();
              const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
              free.push(q);
              if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && ns >= 0) gpuSamples.push(ns * 1e-6);
            }
          }
          const q = free.pop();
          const t0 = performance.now();
          if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          if (customRender) customRender(); else v.render();
          if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(q); }
          cpuSamples.push(performance.now() - t0);
          callsSum += customRender ? r.info.render.calls : (v.post ? v.post.lastCalls : r.info.render.calls);
          trisSum += customRender ? r.info.render.triangles : (v.post ? v.post.lastTris : r.info.render.triangles);
          nCalls++;
        }
        gl.finish();
        for (let tries = 0; tries < 20 && pending.length; tries++) {
          while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = pending.shift();
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            free.push(q);
            if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && ns >= 0) gpuSamples.push(ns * 1e-6);
          }
          if (pending.length) await new Promise(res => setTimeout(res, 5));
        }
        for (const q of free) gl.deleteQuery(q);
        for (const q of pending) gl.deleteQuery(q);
        if (teardown) teardown();
        gpuSamples.sort((a, b) => a - b);
        cpuSamples.sort((a, b) => a - b);
        const med = arr => arr.length ? Math.round(arr[Math.floor(arr.length / 2)] * 100) / 100 : 0;
        const mean = arr => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : 0;
        return {
          label,
          gpuP50: med(gpuSamples),
          gpuMean: mean(gpuSamples),
          cpuP50: med(cpuSamples),
          calls: Math.round(callsSum / Math.max(1, nCalls)),
          tris: Math.round(trisSum / Math.max(1, nCalls)),
          samples: gpuSamples.length,
        };
      }

      const hideList = (nodes) => {
        const saved = nodes.map(n => [n, n.visible]);
        for (const n of nodes) n.visible = false;
        return () => { for (const [n, vis] of saved) n.visible = vis; };
      };

      const carGroups = (v.cars || []).map(c => c && c.car && c.car.group).filter(Boolean);
      const trackGrp = v.track && v.track.group;
      const propsGrp = sc.getObjectByName('trackside-props');
      const floraNodes = sc.children.filter(c => /nature|flora|foliage/i.test(c.name || ''));
      const skyNodes = sc.children.filter(c => /sky/i.test(c.name || ''));
      const fxNodes = sc.children.filter(c => /drive-fx|fx-|rain|spray|weather/i.test(c.name || ''));
      const roadNodes = [];
      const bldNodes = [];
      const terrainNodes = [];
      const otherTrackNodes = [];
      const facadeShaderNodes = [];
      const fenceShaderNodes = [];
      const checkShaderTag = (o) => {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          const ck = m && typeof m.customProgramCacheKey === 'function' ? String(m.customProgramCacheKey() || '') : '';
          if (ck.includes('facade')) facadeShaderNodes.push(o);
          if (ck.includes('fence')) fenceShaderNodes.push(o);
        }
      };
      if (trackGrp) {
        trackGrp.traverse(o => {
          if (!o.isMesh) return;
          checkShaderTag(o);
          const n = (o.name || '').toLowerCase();
          const mn = (o.material && o.material.name || '').toLowerCase();
          const ck = o.material && typeof o.material.customProgramCacheKey === 'function' ? String(o.material.customProgramCacheKey() || '') : '';
          if ((o.material && o.material.userData && o.material.userData.roadUpgraded) || ck.includes('road-pbr') || n.includes('road') || n.includes('asphalt') || n.includes('tarmac') || n.includes('pitlane') || n.includes('surface') || mn.includes('road') || mn.includes('asphalt')) roadNodes.push(o);
          else if (ck.includes('facade') || n.includes('bld') || n.includes('building') || n.includes('facade') || n.includes('night-') || n.includes('tower') || n.includes('city') || mn.includes('bld_')) bldNodes.push(o);
          else if (n.includes('terrain') || n.includes('ground') || n.includes('grass') || n.includes('skirt') || n.includes('water') || n.includes('sea') || n.includes('hill')) terrainNodes.push(o);
          else otherTrackNodes.push(o);
        });
      }
      const barrierNodes = [];
      const structNodes = [];
      const floodNodes = [];
      if (propsGrp) {
        propsGrp.traverse(checkShaderTag);
        for (const ch of propsGrp.children) {
          const n = (ch.name || '').toLowerCase();
          if (n.includes('barrier') || n.includes('fence')) barrierNodes.push(ch);
          else if (n.includes('flood')) floodNodes.push(ch);
          else structNodes.push(ch);
        }
      }

      // Inspect top track/car/prop meshes for transparency & shader types
      const meshProfile = {
        cars: countVis({ traverse: fn => carGroups.forEach(g => g.traverse(fn)) }),
        track: countVis(trackGrp),
        road: { count: roadNodes.length },
        buildings: { count: bldNodes.length },
        terrain: { count: terrainNodes.length },
        otherTrack: { count: otherTrackNodes.length, names: [...new Set(otherTrackNodes.map(o => o.name || o.material?.name || '?'))].slice(0, 20) },
        props: countVis(propsGrp),
        propsChildren: propsGrp ? propsGrp.children.map(c => c.name || c.type) : [],
        flora: { nodes: floraNodes.map(n => n.name) },
        pixelRatio: r.getPixelRatio(),
        drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        postStats: v.post && v.post.stats ? v.post.stats() : null,
      };

      const rows = [];
      const base = await timeMode('baseline');
      rows.push(base);

      const tests = [
        ['no_cars', carGroups],
        ['no_track', trackGrp ? [trackGrp] : []],
        ['no_road', roadNodes],
        ['no_buildings', bldNodes],
        ['no_facade_shader', facadeShaderNodes],
        ['no_fence_shader', fenceShaderNodes],
        ['no_terrain', terrainNodes],
        ['no_other_track', otherTrackNodes],
        ['no_props', propsGrp ? [propsGrp] : []],
        ['no_barriers', barrierNodes],
        ['no_structures', structNodes],
        ['no_floodlights', floodNodes],
        ['no_flora', floraNodes],
        ['no_sky', skyNodes],
        ['no_fx_weather', fxNodes],
      ];
      for (const [label, nodes] of tests) {
        if (!nodes.length) continue;
        let undo = null;
        const m = await timeMode(label, 25, () => { undo = hideList(nodes); }, () => { if (undo) undo(); });
        m.deltaGpuMs = Math.round((base.gpuP50 - m.gpuP50) * 100) / 100;
        m.deltaCalls = base.calls - m.calls;
        m.deltaTris = base.tris - m.tris;
        rows.push(m);
      }

      // Also test direct render to default FBO (bypasses post HDR RT + FXAA + grade + sharpen + dither)
      const direct = await timeMode('direct_no_post', 25, null, null, () => {
        r.setRenderTarget(null);
        r.render(sc, cam);
      });
      direct.deltaGpuMs = Math.round((base.gpuP50 - direct.gpuP50) * 100) / 100;
      rows.push(direct);

      // Test disabling post FXAA / sharpen / fireflyAA individually if post.set exists
      if (v.post && typeof v.post.set === 'function') {
        const noFirefly = await timeMode('post_no_firefly', 25, () => v.post.set({ fireflyAA: false }), () => v.post.set({ fireflyAA: true }));
        noFirefly.deltaGpuMs = Math.round((base.gpuP50 - noFirefly.gpuP50) * 100) / 100;
        rows.push(noFirefly);

        const noSharpen = await timeMode('post_no_sharpen', 25, () => v.post.set({ sharpen: false }), () => v.post.set({ sharpen: true }));
        noSharpen.deltaGpuMs = Math.round((base.gpuP50 - noSharpen.gpuP50) * 100) / 100;
        rows.push(noSharpen);

        const noFxaa = await timeMode('post_no_fxaa', 25, () => v.post.set({ fxaa: false, sharpen: false }), () => v.post.set({ fxaa: true, sharpen: true }));
        noFxaa.deltaGpuMs = Math.round((base.gpuP50 - noFxaa.gpuP50) * 100) / 100;
        rows.push(noFxaa);
      }

      // Test forcing all AI cars to LOD2 (shows exact GPU cost of LOD0/1 car meshes on low tier)
      const savedCarLods = [];
      const carLod2 = await timeMode('ai_cars_lod2', 25, () => {
        for (const c of (v.cars || [])) {
          if (!c || c.isPlayer || !c.car || typeof c.car.setLOD !== 'function') continue;
          savedCarLods.push([c, c.lod]);
          c.car.setLOD(2);
        }
      }, () => {
        for (const [c, lod] of savedCarLods) if (lod >= 0) c.car.setLOD(lod);
      });
      carLod2.deltaGpuMs = Math.round((base.gpuP50 - carLod2.gpuP50) * 100) / 100;
      carLod2.deltaCalls = base.calls - carLod2.calls;
      carLod2.deltaTris = base.tris - carLod2.tris;
      rows.push(carLod2);

      // Re-measure baseline at end to confirm GPU clock did not drift across bisect
      const baseEnd = await timeMode('baseline_end', 25);
      baseEnd.deltaGpuMs = Math.round((base.gpuP50 - baseEnd.gpuP50) * 100) / 100;
      rows.push(baseEnd);

      if (meter) {
        if (origBeginGpu) meter.beginGpu = origBeginGpu;
        if (origEndGpu) meter.endGpu = origEndGpu;
      }
      d.running = prevRunning;
      return { meshProfile, rows };
    });
  }

  // Optional cockpit double-render pass probe (L_WORLD vs L_NEAR cost & cockpit-only near pass test)
  let cockpitPassReport = null;
  if (cfg.cockpitPassProbe) {
    cockpitPassReport = await page.evaluate(async () => {
      const d = window.__drive, v = d.view, r = v.renderer, gl = r.getContext();
      const sc = v.scene, cam = v.camera3d;
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const isVis = (o) => { let p = o; while (p) { if (!p.visible) return false; p = p.parent; } return true; };
      const triOf = (o) => {
        const g = o.geometry;
        if (!g) return 0;
        const base = Math.floor((g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3);
        return base * (o.isInstancedMesh ? (o.count || 0) : 1);
      };
      const isDescendant = (node, anc) => {
        let p = node;
        while (p) { if (p === anc) return true; p = p.parent; }
        return false;
      };
      const cockpitGrp = v.cockpit ? v.cockpit.group : null;
      const playerGrp = v.player && v.player.car ? v.player.car.group : null;

      const auditLayers = () => {
        const out = {
          sceneNodes: 0,
          worldMeshes: 0, worldTris: 0,
          nearMeshes: 0, nearTris: 0,
          nearCockpitMeshes: 0, nearCockpitTris: 0,
          nearPlayerExtMeshes: 0, nearPlayerExtTris: 0,
          nearOtherMeshes: 0, nearOtherTris: 0,
          bothLayersMeshes: 0, bothLayersTris: 0,
          nearPlayerExtNames: [],
        };
        sc.traverse(o => {
          out.sceneNodes++;
          if (!o.isMesh || !o.geometry || !isVis(o)) return;
          const t = triOf(o);
          const inW = (o.layers.mask & 1) !== 0;
          const inN = (o.layers.mask & 2) !== 0;
          if (inW) { out.worldMeshes++; out.worldTris += t; }
          if (inN) {
            out.nearMeshes++; out.nearTris += t;
            if (cockpitGrp && isDescendant(o, cockpitGrp)) {
              out.nearCockpitMeshes++; out.nearCockpitTris += t;
            } else if (playerGrp && isDescendant(o, playerGrp)) {
              out.nearPlayerExtMeshes++; out.nearPlayerExtTris += t;
              if (out.nearPlayerExtNames.length < 30 && t > 500) {
                out.nearPlayerExtNames.push({ name: o.name || (o.parent && o.parent.name) || 'unnamed', tris: t, inWorld: inW });
              }
            } else {
              out.nearOtherMeshes++; out.nearOtherTris += t;
            }
          }
          if (inW && inN) { out.bothLayersMeshes++; out.bothLayersTris += t; }
        });
        out.nearPlayerExtNames.sort((a, b) => b.tris - a.tris);
        return out;
      };

      const timePassMode = async (label, frames = 20) => {
        const worldCpu = [], nearCpu = [], worldCalls = [], nearCalls = [], worldTris = [], nearTris = [];
        const worldGpu = [], nearGpu = [];
        const origDraw = v.post.draw;
        const origRender = r.render.bind(r);
        // Pause outer perf.meter GPU timer query so per-pass TIME_ELAPSED_EXT never nests
        const meter = v.perf && v.perf.meter;
        const origBeginGpu = meter && meter.beginGpu;
        const origEndGpu = meter && meter.endGpu;
        if (meter) { meter.beginGpu = () => {}; meter.endGpu = () => {}; }
        let passIdx = 0;
        const pendingQ = [];
        const drainQ = () => {
          if (!ext) return;
          const disj = gl.getParameter(ext.GPU_DISJOINT_EXT);
          while (pendingQ.length && gl.getQueryParameter(pendingQ[0].q, gl.QUERY_RESULT_AVAILABLE)) {
            const item = pendingQ.shift();
            const ns = gl.getQueryParameter(item.q, gl.QUERY_RESULT);
            gl.deleteQuery(item.q);
            if (!disj && typeof ns === 'number' && ns >= 0) {
              (item.idx === 0 ? worldGpu : nearGpu).push(ns * 1e-6);
            }
          }
        };
        v.post.draw = function (s, c) {
          passIdx = 0;
          drainQ();
          return origDraw.call(this, s, c);
        };
        r.render = function (s, c) {
          const isMain = s === sc && c === cam;
          const idx = passIdx;
          if (isMain) passIdx++;
          const q = (isMain && ext && idx < 2) ? gl.createQuery() : null;
          if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          const t0 = performance.now();
          const out = origRender(s, c);
          const dt = performance.now() - t0;
          if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pendingQ.push({ q, idx }); }
          if (isMain) {
            if (idx === 0) {
              worldCpu.push(dt);
              worldCalls.push(r.info.render.calls);
              worldTris.push(r.info.render.triangles);
            } else if (idx === 1) {
              nearCpu.push(dt);
              nearCalls.push(r.info.render.calls);
              nearTris.push(r.info.render.triangles);
            }
          }
          return out;
        };
        for (let i = 0; i < frames; i++) {
          await new Promise(res => requestAnimationFrame(res));
        }
        for (let i = 0; i < 6 && pendingQ.length; i++) {
          await new Promise(res => requestAnimationFrame(res));
          drainQ();
        }
        r.render = origRender;
        v.post.draw = origDraw;
        if (meter) { meter.beginGpu = origBeginGpu; meter.endGpu = origEndGpu; }
        for (const item of pendingQ) gl.deleteQuery(item.q);
        const avg = (a) => a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : 0;
        return {
          label,
          frames: worldCpu.length,
          worldPass: { cpuAvgMs: avg(worldCpu), gpuAvgMs: avg(worldGpu), gpuSamples: worldGpu.length, callsAvg: Math.round(avg(worldCalls)), trisAvg: Math.round(avg(worldTris)) },
          nearPass: { cpuAvgMs: avg(nearCpu), gpuAvgMs: avg(nearGpu), gpuSamples: nearGpu.length, callsAvg: Math.round(avg(nearCalls)), trisAvg: Math.round(avg(nearTris)) },
        };
      };

      const layersBaseline = auditLayers();
      const baseline = await timePassMode('baseline', 20);

      // Test cockpit-only near pass (disable L_NEAR on player exterior meshes outside cockpit.group)
      const savedMasks = [];
      if (playerGrp) {
        playerGrp.traverse(o => {
          if (cockpitGrp && isDescendant(o, cockpitGrp)) return;
          if ((o.layers.mask & 2) !== 0) {
            savedMasks.push([o, o.layers.mask]);
            o.layers.disable(1);
          }
        });
      }
      const layersCockpitOnly = auditLayers();
      const cockpitOnly = await timePassMode('cockpitOnlyNear', 20);

      // Restore masks and test nearPass = false
      for (const [o, m] of savedMasks) o.layers.mask = m;
      v.toggles.nearPass = false;
      const nearOff = await timePassMode('nearOff', 20);
      v.toggles.nearPass = true;

      return { layersBaseline, layersCockpitOnly, baseline, cockpitOnly, nearOff };
    });

    if (cfg.shot) {
      await page.screenshot({ path: path.join(OUT, cfg.name + '-baseline.png'), type: 'png' });
      await page.evaluate(() => {
        const v = window.__drive.view;
        const cg = v.cockpit ? v.cockpit.group : null;
        const pg = v.player && v.player.car ? v.player.car.group : null;
        const isDesc = (n, a) => { let p = n; while (p) { if (p === a) return true; p = p.parent; } return false; };
        if (pg) pg.traverse(o => { if (!cg || !isDesc(o, cg)) o.layers.disable(1); });
      });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(OUT, cfg.name + '-cockpitonly.png'), type: 'png' });
    }
  }

  await page.close();

  const coldFrames = collected.frames.filter(f => f.phase === 'cold' && f.frameMs > 0);
  const steadyFrames = collected.frames.filter(f => f.phase === 'steady' && f.frameMs > 0);
  const steadyFrameMs = steadyFrames.map(f => f.frameMs);
  const steadyCpuMs = steadyFrames.map(f => f.cpuMs);
  const steadyGpuMs = collected.nativePerf && collected.nativePerf.gpuMs && collected.nativePerf.gpuMs.samples > 0
    ? null
    : collected.gpuMs.filter(g => g.phase === 'steady').map(g => g.ms);

  const fStat = statsFrom(steadyFrameMs);
  const cStat = statsFrom(steadyCpuMs);
  const gStat = steadyGpuMs ? { supported: collected.gpuTimerOk, ...statsFrom(steadyGpuMs), disjoint: collected.gpuDisjoint } : (collected.nativePerf ? collected.nativePerf.gpuMs : { supported: false, samples: 0 });
  const coldStat = statsFrom(coldFrames.map(f => f.frameMs));

  const summarizeSys = (frames) => {
    const withSys = frames.filter(f => f.sys);
    if (!withSys.length) return null;
    const keys = Object.keys(withSys[0].sys);
    const out = {};
    for (const k of keys) {
      const st = statsFrom(withSys.map(f => f.sys[k] || 0));
      out[k] = { avg: st.mean, p95: st.p95, max: st.max };
    }
    return out;
  };
  const cpuBySystem = summarizeSys(steadyFrames);

  const frameByN = new Map();
  for (let i = 0; i < collected.frames.length; i++) frameByN.set(collected.frames[i].n, collected.frames[i]);
  const worstHitches = steadyFrames
    .filter(f => f.frameMs >= 25)
    .sort((a, b) => b.frameMs - a.frameMs)
    .slice(0, 20)
    .map(f => {
      const p = frameByN.get(f.n - 1);
      if (!p) return f;
      return {
        ...f,
        prev: {
          n: p.n,
          frameMs: p.frameMs,
          cpuMs: p.cpuMs,
          progs: p.progs,
          texs: p.texs,
          geos: p.geos,
          gl: p.gl || null,
          sys: p.sys || null,
        },
      };
    });
  const steadyGl = (() => {
    const first = steadyFrames[0];
    const last = steadyFrames[steadyFrames.length - 1];
    let links = 0, compiles = 0, bigTexFrames = 0, mipMultiFrames = 0, maxBufBytes = 0;
    const hints = [];
    const glEvents = [];
    for (let i = 0; i < steadyFrames.length; i++) {
      const f = steadyFrames[i];
      if (!f.gl) continue;
      links += f.gl.link || 0;
      compiles += f.gl.compile || 0;
      if (f.gl.bigTex && f.gl.bigTex.length) bigTexFrames++;
      if ((f.gl.mip || 0) >= 2) mipMultiFrames++;
      if ((f.gl.bufBytes || 0) > maxBufBytes) maxBufBytes = f.gl.bufBytes;
      if (f.gl.hints) {
        for (const h of f.gl.hints) if (h && !hints.includes(h) && hints.length < 20) hints.push(h);
      }
      if ((f.gl.link || f.gl.compile || (f.gl.bigTex && f.gl.bigTex.length) || f.gl.mip >= 2) && glEvents.length < 25) {
        glEvents.push({ n: f.n, frameMs: f.frameMs, cpuMs: f.cpuMs, kmh: f.kmh, s: f.s, gl: f.gl });
      }
    }
    return {
      programsStart: first && first.progs != null ? first.progs : null,
      programsEnd: last && last.progs != null ? last.progs : null,
      programsDelta: (first && last && first.progs != null && last.progs != null) ? (last.progs - first.progs) : null,
      texturesStart: first && first.texs != null ? first.texs : null,
      texturesEnd: last && last.texs != null ? last.texs : null,
      texturesDelta: (first && last && first.texs != null && last.texs != null) ? (last.texs - first.texs) : null,
      links,
      compiles,
      bigTexFrames,
      mipMultiFrames,
      maxBufBytes,
      hints,
      events: glEvents,
    };
  })();
  const worstCold = coldFrames
    .slice()
    .sort((a, b) => b.frameMs - a.frameMs)
    .slice(0, 8);

  const callsArr = steadyFrames.map(f => f.calls).filter(n => n > 0);
  const trisArr = steadyFrames.map(f => f.tris).filter(n => n > 0);

  const perCam = {};
  for (const cName of cams) {
    const cf = steadyFrames.filter(f => f.cam === cName);
    if (!cf.length) continue;
    const fs = statsFrom(cf.map(f => f.frameMs));
    const cs = statsFrom(cf.map(f => f.cpuMs));
    const cCalls = cf.map(f => f.calls).filter(n => n > 0);
    const cTris = cf.map(f => f.tris).filter(n => n > 0);
    perCam[cName] = {
      samples: cf.length,
      fpsAvg: fs.mean > 0 ? Math.round((1000 / fs.mean) * 10) / 10 : 0,
      fpsP50: fs.p50 > 0 ? Math.round((1000 / fs.p50) * 10) / 10 : 0,
      fps1PctLow: fs.worst1Pct > 0 ? Math.round((1000 / fs.worst1Pct) * 10) / 10 : 0,
      frameAvg: fs.mean,
      frameP95: fs.p95,
      frameP99: fs.p99,
      frameWorst1Pct: fs.worst1Pct,
      frameMax: fs.max,
      cpuAvg: cs.mean,
      cpuP50: cs.p50,
      cpuP95: cs.p95,
      callsAvg: cCalls.length ? Math.round(cCalls.reduce((a, b) => a + b, 0) / cCalls.length) : 0,
      trisAvg: cTris.length ? Math.round(cTris.reduce((a, b) => a + b, 0) / cTris.length) : 0,
      cpuBySystem: summarizeSys(cf),
    };
  }

  const report = {
    name: cfg.name,
    started: true,
    timestamp: new Date().toISOString(),
    environment: {
      host: 'render-pod',
      glBackend: 'ANGLE OpenGL ES 3.2 (--use-angle=gl-egl)',
      gl: envInfo.glInfo,
      viewport: [W, H],
      renderScale: scale,
      effectivePixels: Math.round(W * H * scale * scale),
      stressApproximation: !!cfg.stress,
      disclaimer: cfg.stress
        ? 'Measured on pod RTX A5000 with ANGLE OpenGL at elevated resolution to approximate fill-rate load; NOT a real GTX 1650 measurement.'
        : 'Measured on pod RTX A5000 with ANGLE OpenGL ES 3.2.',
    },
    config: {
      circuit: cfg.circuit,
      mode: cfg.mode,
      rain: cfg.rain,
      cameras: cams,
      qualityRequested: cfg.quality,
      qualityActive: collected.viewStats.quality,
      extra: cfg.extra || '',
      durationSec,
    },
    gpuDetection: envInfo.gpuDetect ? {
      detectedTier: envInfo.gpuDetect.detectedTier,
      source: envInfo.gpuDetect.source,
      heuristic: envInfo.gpuDetect.heuristic,
      bench: envInfo.gpuDetect.bench,
      benchTier: envInfo.gpuDetect.benchTier,
    } : null,
    load: {
      startedMs,
      trackBuildMs: collected.viewStats.track && collected.viewStats.track.buildMs,
      warmup: warmupResult,
      coldStartFrameMs: coldStat,
      worstColdHitches: worstCold,
    },
    steady: {
      fpsAvg: fStat.mean > 0 ? Math.round((1000 / fStat.mean) * 10) / 10 : 0,
      fpsP50: fStat.p50 > 0 ? Math.round((1000 / fStat.p50) * 10) / 10 : 0,
      fpsP95: fStat.p95 > 0 ? Math.round((1000 / fStat.p95) * 10) / 10 : 0,
      fps1PctLow: fStat.worst1Pct > 0 ? Math.round((1000 / fStat.worst1Pct) * 10) / 10 : 0,
      frameMs: fStat,
      cpuMs: cStat,
      gpuMs: gStat,
      cpuBySystem,
      perCam,
      dropsOver20ms: steadyFrameMs.filter(x => x > 20).length,
      dropsOver25ms: steadyFrameMs.filter(x => x > 25).length,
      dropsOver33ms: steadyFrameMs.filter(x => x > 33).length,
      dropsOver50ms: steadyFrameMs.filter(x => x > 50).length,
      dropsOver100ms: steadyFrameMs.filter(x => x > 100).length,
    },
    steadyGl,
    pitEvents,
    worstHitches,
    render: {
      tier: collected.viewStats.tier,
      renderScale: collected.viewStats.renderScale,
      shed: collected.viewStats.shed,
      calls: statsFrom(callsArr),
      triangles: statsFrom(trisArr),
      programs: collected.viewStats.programs,
      textures: collected.viewStats.textures,
      geometries: collected.viewStats.geometries,
      cars: collected.viewStats.cars,
      lodsAtEnd: collected.viewStats.lods,
      lookActive: collected.viewStats.look,
      vehicle: collected.viewStats.vehicle,
      post: collected.viewStats.post,
    },
    nativePerf: collected.nativePerf,
    sceneAudit: collected.sceneAudit,
    sceneBreakdown: collected.sceneBreakdown,
    gpuBisect,
    cockpitPassReport,
    mirrorCadence: (() => {
      const mf = collected.mirrorFrames;
      if (!mf) return null;
      const summarize = (arr) => {
        if (!Array.isArray(arr) || !arr.length) return { count: 0, allEveryFrame: false };
        let minD = Infinity, maxD = 0, skipped = 0;
        for (let i = 1; i < arr.length; i++) {
          const d = arr[i] - arr[i - 1];
          if (d < minD) minD = d;
          if (d > maxD) maxD = d;
          if (d !== 1) skipped += Math.max(1, d - 1);
        }
        return {
          count: arr.length,
          firstFrame: arr[0],
          lastFrame: arr[arr.length - 1],
          minDelta: arr.length > 1 ? minD : 0,
          maxDelta: arr.length > 1 ? maxD : 0,
          skippedFrames: skipped,
          allEveryFrame: arr.length >= 2 && minD === 1 && maxD === 1,
          frames: arr,
        };
      };
      const out = { frameN: mf.frameN, road: null, cockpit: null };
      if (mf.road) {
        out.road = {
          redrawCount: mf.road.redrawCount,
          lastFrame: mf.road.lastFrame,
          active: mf.road.active,
          ...summarize(mf.road.frames),
        };
      }
      if (mf.cockpit && Array.isArray(mf.cockpit.sides)) {
        out.cockpit = {
          fallbackReason: mf.cockpit.fallbackReason,
          sides: mf.cockpit.sides.map(s => ({
            name: s.name,
            w: s.w,
            h: s.h,
            usingLive: s.usingLive,
            redrawCount: s.redrawCount,
            ...summarize(s.frames),
          })),
        };
      }
      return out;
    })(),
    worldEnd: collected.worldEnd,
    screenshot: shotFile ? path.relative(ROOT, shotFile) : null,
    log,
  };

  if (cfg.gate || cfg.name.startsWith('gate-') || cfg.name.startsWith('audit-') || cfg.name.startsWith('auto-')) {
    report.budgetGate = evaluateBudgetGate(report, cfg);
  }

  const outFile = path.join(OUT, cfg.name + '.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

  const gStr = gStat && gStat.samples > 0 ? `gpu p50=${gStat.p50}ms p95=${gStat.p95}ms` : 'gpu=n/a';
  const camStr = Object.keys(perCam).length > 1
    ? ' | ' + Object.entries(perCam).map(([k, v]) => `${k}=${v.fpsAvg}fps(avg=${v.frameAvg}ms,w1%=${v.frameWorst1Pct}ms,${v.callsAvg}c/${Math.round(v.trisAvg / 1000)}k)`).join(' ')
    : '';
  const sysStr = cpuBySystem
    ? ` | sys(ms): phys=${cpuBySystem.physics.avg} fx=${cpuBySystem.fx.avg} wx=${cpuBySystem.weather.avg} flora=${cpuBySystem.flora.avg} props=${cpuBySystem.props.avg} ckpt=${cpuBySystem.cockpit.avg} post=${cpuBySystem.post.avg}(draw=${cpuBySystem.sceneDraw.avg}+fx=${cpuBySystem.postFx.avg})`
    : '';
  const glTag = steadyGl
    ? ` | d25=${report.steady.dropsOver25ms} d33=${report.steady.dropsOver33ms} d50=${report.steady.dropsOver50ms} | gl:dP=${steadyGl.programsDelta} dT=${steadyGl.texturesDelta} link=${steadyGl.links} bigT=${steadyGl.bigTexFrames}`
    : '';
  console.log(
    `[perf] ${cfg.name}: ${report.steady.fpsAvg} fps | frame avg=${fStat.mean} w1%=${fStat.worst1Pct} p99=${fStat.p99} max=${fStat.max} ms${glTag} | ` +
    `cpu avg=${cStat.mean}ms | ${gStr} | tier=${report.render.tier} scale=${report.render.renderScale} shed=${report.render.shed} | coldMax=${coldStat.max}ms${camStr}${sysStr}`
  );
  if (steadyGl && steadyGl.hints && steadyGl.hints.length) {
    console.log(`[perf-gl] ${cfg.name}: hints=${JSON.stringify(steadyGl.hints)}`);
  }
  if (pitEvents) {
    console.log(`[perf-pit] ${cfg.name}: phases=${JSON.stringify(pitEvents.phases)} compound=${pitEvents.prep && pitEvents.prep.compound}->${pitEvents.endCompound}`);
  }
  if (report.gpuDetection) {
    const b = report.gpuDetection.bench;
    console.log(`[auto-tier] detected=${report.gpuDetection.detectedTier} source=${report.gpuDetection.source} heuristic=${report.gpuDetection.heuristic && report.gpuDetection.heuristic.tier} bench=${b ? `${b.ms}ms(dt1=${b.dt1Ms}ms,dtN=${b.dtNMs}ms,n=${b.iterations})` : 'n/a'}`);
  }
  if (report.budgetGate) printBudgetGate(cfg.name, report.budgetGate);
  if (gpuBisect && gpuBisect.rows) {
    console.log(`[bisect] ${cfg.name} (buf=${gpuBisect.meshProfile?.drawingBuffer} pr=${gpuBisect.meshProfile?.pixelRatio}):`);
    for (const r of gpuBisect.rows) {
      const dStr = r.deltaGpuMs != null ? ` delta=${r.deltaGpuMs >= 0 ? '+' : ''}${r.deltaGpuMs}ms (${r.deltaCalls != null ? r.deltaCalls + 'c/' + Math.round((r.deltaTris || 0) / 1000) + 'k' : ''})` : '';
      console.log(`  ${r.label.padEnd(18)} gpuP50=${String(r.gpuP50).padStart(6)}ms gpuMean=${String(r.gpuMean).padStart(6)}ms cpuP50=${String(r.cpuP50).padStart(5)}ms calls=${String(r.calls).padStart(4)} tris=${String(Math.round(r.tris / 1000)).padStart(5)}k${dStr}`);
    }
  }
  if (cockpitPassReport) {
    const b = cockpitPassReport.baseline, c = cockpitPassReport.cockpitOnly, o = cockpitPassReport.nearOff;
    console.log(`[cockpit-pass] baseline: world=${b.worldPass.cpuAvgMs}ms cpu/${b.worldPass.gpuAvgMs}ms gpu (${b.worldPass.callsAvg}c/${Math.round(b.worldPass.trisAvg / 1000)}k) | near=${b.nearPass.cpuAvgMs}ms cpu/${b.nearPass.gpuAvgMs}ms gpu (${b.nearPass.callsAvg}c/${Math.round(b.nearPass.trisAvg / 1000)}k)`);
    console.log(`[cockpit-pass] cockpitOnlyNear: world=${c.worldPass.cpuAvgMs}ms cpu/${c.worldPass.gpuAvgMs}ms gpu | near=${c.nearPass.cpuAvgMs}ms cpu/${c.nearPass.gpuAvgMs}ms gpu (${c.nearPass.callsAvg}c/${Math.round(c.nearPass.trisAvg / 1000)}k)`);
    console.log(`[cockpit-pass] nearOff: world=${o.worldPass.cpuAvgMs}ms cpu/${o.worldPass.gpuAvgMs}ms gpu (${o.worldPass.callsAvg}c/${Math.round(o.worldPass.trisAvg / 1000)}k)`);
  }
  return report;
}

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (e) { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

// Same ANGLE OpenGL (EGL) backend as tools/capture.mjs (Vulkan segfaults with shadow maps on this pod)
const baseFlags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization').split(' ');
if (has('uncapped')) baseFlags.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
const FLAGS = baseFlags.concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

const suiteName = arg('suite', '');
const circuitsArg = arg('circuits', '');
const qualitiesArg = arg('qualities', '');
const prefixArg = arg('prefix', '');
const duration = +(arg('duration', '10'));
const coldSecArg = arg('cold-sec', '');
const midRainSec = +(arg('mid-rain', '0'));
const pitStopFlag = has('pit-stop');
const bisectFlag = has('bisect');
const takeShot = has('shot');
const doWarmup = has('warmup');
const noWarmup = has('no-warmup');
const noGovernor = has('no-governor');
const doAudit = has('audit');

let cases;
if (suiteName && SUITES[suiteName]) {
  cases = SUITES[suiteName].map(c => ({
    ...c,
    duration: c.duration || duration,
    coldSec: coldSecArg !== '' ? +coldSecArg : (c.coldSec != null ? c.coldSec : 2),
    midRainSec: midRainSec || c.midRainSec || 0,
    pitStop: pitStopFlag || !!c.pitStop,
    bisect: bisectFlag || !!c.bisect,
    shot: takeShot || !!c.shot,
    warmup: doWarmup,
    noWarmup,
    noGovernor,
    audit: doAudit || !!c.audit,
    extra: [c.extra, arg('extra', '')].filter(Boolean).join('&'),
  }));
} else if (circuitsArg) {
  const cList = circuitsArg.split(',').map(s => s.trim()).filter(Boolean);
  const qList = (qualitiesArg || arg('quality', 'high')).split(',').map(s => s.trim()).filter(Boolean);
  const sizeExplicit = args.includes('--size');
  const modeVal = arg('mode', 'race');
  const pref = prefixArg || `hitch-${modeVal}`;
  cases = [];
  for (const circuit of cList) {
    for (const quality of qList) {
      cases.push({
        name: `${pref}-${circuit}-${quality}`,
        circuit,
        mode: modeVal,
        rain: +(arg('rain', '0')),
        cam: arg('cam', 'chase'),
        quality,
        size: arg('size', '1920x1080'),
        sizeExplicit,
        scale: +(arg('scale', '1')),
        stress: has('stress'),
        warmup: doWarmup,
        noWarmup,
        noGovernor,
        audit: doAudit,
        extra: arg('extra', ''),
        duration,
        coldSec: coldSecArg !== '' ? +coldSecArg : 0.5,
        midRainSec,
        pitStop: pitStopFlag,
        bisect: bisectFlag,
        shot: takeShot,
      });
    }
  }
} else {
  const sizeExplicit = args.includes('--size');
  cases = [{
    name: arg('name', `perf-${arg('circuit', 'spa')}-${arg('mode', 'race')}-${arg('quality', 'high')}`),
    circuit: arg('circuit', 'spa'),
    mode: arg('mode', 'race'),
    rain: +(arg('rain', '0')),
    cam: arg('cam', 'chase'),
    quality: arg('quality', 'high'),
    size: arg('size', '1920x1080'),
    sizeExplicit,
    scale: +(arg('scale', '1')),
    stress: has('stress'),
    warmup: doWarmup,
    noWarmup,
    noGovernor,
    audit: doAudit,
    extra: arg('extra', ''),
    duration,
    coldSec: coldSecArg !== '' ? +coldSecArg : 2,
    midRainSec,
    pitStop: pitStopFlag,
    bisect: bisectFlag,
    shot: takeShot,
  }];
}

const results = [];
for (const c of cases) {
  results.push(await runCase(browser, port, c));
}

const summaryName = suiteName || (circuitsArg ? (prefixArg || 'batch') : '');
if (summaryName) {
  const summary = {
    suite: summaryName,
    timestamp: new Date().toISOString(),
    environment: results[0] && results[0].environment ? results[0].environment : null,
    cases: results.map(r => r.started ? ({
      name: r.name,
      config: r.config,
      viewport: r.environment.viewport,
      stressApproximation: r.environment.stressApproximation,
      startedMs: r.load.startedMs,
      coldMaxMs: r.load.coldStartFrameMs.max,
      fpsAvg: r.steady.fpsAvg,
      frameMs: r.steady.frameMs,
      cpuMs: r.steady.cpuMs,
      gpuMs: r.steady.gpuMs,
      dropsOver25ms: r.steady.dropsOver25ms,
      dropsOver33ms: r.steady.dropsOver33ms,
      dropsOver50ms: r.steady.dropsOver50ms,
      steadyGl: r.steadyGl ? {
        programsDelta: r.steadyGl.programsDelta,
        texturesDelta: r.steadyGl.texturesDelta,
        links: r.steadyGl.links,
        bigTexFrames: r.steadyGl.bigTexFrames,
        hints: r.steadyGl.hints,
      } : null,
      pitEvents: r.pitEvents || null,
      callsP50: r.render.calls.p50,
      trisP50: r.render.triangles.p50,
      programs: r.render.programs,
      textures: r.render.textures,
      geometries: r.render.geometries,
    }) : ({ name: r.name, started: false, startedMs: r.startedMs })),
  };
  fs.writeFileSync(path.join(OUT, `${summaryName}-summary.json`), JSON.stringify(summary, null, 2));
}

await browser.close();
server.close();
