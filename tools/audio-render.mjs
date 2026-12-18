#!/usr/bin/env node
// Offline audio scenario renderer.
// Usage:
//   node tools/audio-render.mjs --node    [--suite m2] [--filter name] [--out out/audio]
//   node tools/audio-render.mjs --browser [--suite m2] [--filter name] [--out out/audio]
//
// `--node` runs the exact production `createDriveAudio()` + `DriveSynth` + real `createWorld`
// locally for rapid iteration and accurate isolated V8 CPU-per-128-sample-quantum measurement.
// `--browser` launches headless Chromium (Playwright) against `dev/audio-bench.html` to render
// through a real Web Audio `OfflineAudioContext` + `AudioWorkletNode`.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createDsp } from '../js/drive/audio/dsp/index.js';
import { createDriveAudio } from '../js/drive/audio/index.js';
import { buildScenarios, runScenarioTimeline } from './audio-scenarios.mjs';

const args = process.argv.slice(2);
const flag = (k, def) => {
  const i = args.indexOf(k);
  if (i < 0) return def;
  return args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
};

const modeBrowser = args.includes('--browser');
const runSmoke = args.includes('--smoke');
const suite = flag('--suite', 'm2');
const filter = flag('--filter', null);
const outDir = path.resolve(process.cwd(), flag('--out', 'out/audio'));
fs.mkdirSync(outDir, { recursive: true });

function writeWav16(filePath, left, right, sampleRate) {
  const frames = left.length;
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    let l = left[i]; if (l > 1) l = 1; else if (l < -1) l = -1;
    let r = right[i]; if (r > 1) r = 1; else if (r < -1) r = -1;
    buf.writeInt16LE(l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), off);
    buf.writeInt16LE(r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), off + 2);
    off += 4;
  }
  fs.writeFileSync(filePath, buf);
}

/** Direct in-process host shim so Node executes 100% of production `createDriveAudio()`. */
function createNodeAudio(sampleRate = 48000, seed = 2026) {
  const K = createDsp();
  const synth = new K.DriveSynth(sampleRate, seed);
  const host = {
    ctl: synth.ctl,
    live: true,
    sampleRate,
    meter: { peakL: 0, peakR: 0, cpuUs: 0 },
    async start() { return true; },
    async resume() {},
    async suspend() {},
    pushState() {},
    sendEvent(type, a = 0, b = 0, c = 0, d = 0) {
      synth.handleEvent(type, a, b, c, d);
    },
  };
  const audio = createDriveAudio({ host, seed });
  audio.init();
  return { audio, synth };
}

async function runNodeMode() {
  const sr = 48000;
  const ctrlHz = 60;
  const framesPerTick = sr / ctrlHz; // 800 samples exact at 48 kHz / 60 Hz
  const scenarios = buildScenarios(suite).filter((s) => !filter || s.name.includes(filter));

  for (const spec of scenarios) {
    const { audio, synth } = createNodeAudio(sr, 2026);
    const totalSamples = Math.round(spec.duration * sr);
    const outL = new Float32Array(totalSamples);
    const outR = new Float32Array(totalSamples);
    const blkL = new Float32Array(128);
    const blkR = new Float32Array(128);
    let cursor = 0;
    let renderMs = 0;
    let quanta = 0;

    const telemetry = await runScenarioTimeline(spec, audio, {
      ctrlHz,
      sampleRate: sr,
      async onTick() {
        let remain = framesPerTick;
        while (remain > 0 && cursor < totalSamples) {
          const n = Math.min(128, remain, totalSamples - cursor);
          const t0 = performance.now();
          synth.render(blkL, blkR, n);
          renderMs += performance.now() - t0;
          if (n === 128) quanta++;
          outL.set(n === 128 ? blkL : blkL.subarray(0, n), cursor);
          outR.set(n === 128 ? blkR : blkR.subarray(0, n), cursor);
          cursor += n;
          remain -= n;
        }
      },
    });

    const cpuUsPerQuantum = quanta > 0 ? (renderMs * 1000) / quanta : 0;
    const budgetUs = (128 / sr) * 1e6; // 2666.67 us
    telemetry.renderMode = 'node-dsp';
    telemetry.cpuUsPerQuantum = +cpuUsPerQuantum.toFixed(2);
    telemetry.cpuPctOfBudget = +((cpuUsPerQuantum / budgetUs) * 100).toFixed(2);

    const wavPath = path.join(outDir, `${spec.name}.wav`);
    const metaPath = path.join(outDir, `${spec.name}.json`);
    writeWav16(wavPath, outL, outR, sr);
    fs.writeFileSync(metaPath, JSON.stringify(telemetry, null, 2));
    console.log(
      `[node] ${spec.name}: ${(totalSamples / sr).toFixed(2)}s -> ${path.relative(process.cwd(), wavPath)} ` +
      `(CPU ${cpuUsPerQuantum.toFixed(1)} us / ${budgetUs.toFixed(0)} us = ${telemetry.cpuPctOfBudget.toFixed(1)}%)`
    );
  }
}

function startStaticServer(rootDir) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.glb': 'model/gltf-binary',
    '.hdr': 'application/octet-stream',
    '.ktx2': 'image/ktx2',
    '.wasm': 'application/wasm',
    '.bin': 'application/octet-stream',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
  };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const full = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function loadPlaywright() {
  for (const name of ['playwright', 'playwright-core']) {
    try { return await import(name); } catch (_) {}
  }
  const roots = [process.env.NODE_PATH];
  try { roots.push(execSync('npm root -g', { encoding: 'utf8' }).trim()); } catch (_) {}
  for (const r of roots) {
    if (!r) continue;
    try {
      const req = createRequire(r.endsWith('/') ? r : r + '/');
      for (const name of ['playwright', 'playwright-core']) {
        try { return req(name); } catch (_) {}
      }
    } catch (_) {}
  }
  throw new Error('Could not resolve playwright or playwright-core');
}

async function runBrowserMode() {
  const pw = await loadPlaywright();
  const rootDir = process.cwd();
  const srv = await startStaticServer(rootDir);
  const { port } = srv.address();
  const url = `http://127.0.0.1:${port}/dev/audio-bench.html`;

  const launchArgs = runSmoke
    ? (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
        .split(' ')
        .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars', '--no-sandbox'])
    : ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--no-sandbox'];
  let browser;
  try {
    browser = await pw.chromium.launch({ channel: 'chrome', headless: true, args: launchArgs });
  } catch (_) {
    browser = await pw.chromium.launch({ headless: true, args: launchArgs });
  }
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__audioBench));

    const results = await page.evaluate(
      ({ suiteName, filterName }) => window.__audioBench.runSuite(suiteName, filterName),
      { suiteName: suite, filterName: filter }
    );

    if (errors.length) console.warn('[browser] console/page errors:', errors);

    for (const item of results) {
      const wavPath = path.join(outDir, `${item.name}.wav`);
      const metaPath = path.join(outDir, `${item.name}.json`);
      const wavBuf = Buffer.from(item.wavBase64, 'base64');
      fs.writeFileSync(wavPath, wavBuf);
      item.telemetry.renderMode = 'chromium-offline-audioworklet';
      fs.writeFileSync(metaPath, JSON.stringify(item.telemetry, null, 2));
      console.log(
        `[browser] ${item.name}: ${item.telemetry.duration}s -> ${path.relative(process.cwd(), wavPath)} (${(wavBuf.length / 1024).toFixed(0)} KiB)`
      );
    }

    if (runSmoke) {
      await page.close();
      const gamePage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
      const gameErrors = [];
      gamePage.on('pageerror', (e) => gameErrors.push('[pageerror] ' + String(e && e.stack || e)));
      gamePage.on('console', (m) => { if (m.type() === 'error') gameErrors.push('[console] ' + m.text()); });
      gamePage.on('response', (r) => { if (r.status() >= 400) gameErrors.push('[http ' + r.status() + '] ' + r.url()); });

      const gameUrl = `http://127.0.0.1:${port}/drive.html?go=1&auto=1&circuit=spa&mode=race`;
      const tStart = Date.now();
      await gamePage.goto(gameUrl, { waitUntil: 'domcontentloaded' });
      let started = false;
      for (let k = 0; k < 240; k++) {
        const st = await gamePage.evaluate(() => ({
          running: Boolean(window.__drive && window.__drive.running),
          error: window.__drive && window.__drive.error,
        }));
        if (st.running) { started = true; break; }
        if (st.error) { gameErrors.push('[start error] ' + st.error); break; }
        await gamePage.waitForTimeout(250);
      }
      const startMs = Date.now() - tStart;
      let smoke = { started, startMs, errors: gameErrors };
      if (started) {
        // Check audio state IMMEDIATELY on first running frame (proves buffers & worklet built behind loading screen)
        const immediate = await gamePage.evaluate(() => {
          const d = window.__drive;
          return {
            audioDebug: d.audio && d.audio.debug ? d.audio.debug() : null,
            worldTime: d.world ? d.world.time : null,
          };
        });
        // Exercise live gameplay + pit request + breakaway + contact + wet transition and time updateSession()
        const runtime = await gamePage.evaluate(async () => {
          const d = window.__drive;
          const origUpdate = d.audio.updateSession;
          const callUs = [];
          d.audio.updateSession = function wrappedUpdate(dt, w, v, evs) {
            const t0 = performance.now();
            const r = origUpdate.call(this, dt, w, v, evs);
            callUs.push((performance.now() - t0) * 1000);
            return r;
          };
          // Fire F pit request + synthetic contact/breakaway + rain transition while running
          if (d.world && d.world.pit && d.world.pit.toggleRequest) d.world.pit.toggleRequest();
          await new Promise((r) => setTimeout(r, 800));
          if (d.audio && d.audio.event) {
            d.audio.event('contact', { gain: 0.5, pan: 0.2, material: 3, debris: 0.4 });
            d.audio.event('breakaway', { gain: 0.7, pan: -0.2 });
            d.audio.event('pitAction', { kind: 4, gain: 0.8 });
            d.audio.event('wheelGun', { gain: 0.9, pan: 0.5, mode: 1, pitchMul: 1.0 });
          }
          await new Promise((r) => setTimeout(r, 1400));
          d.audio.updateSession = origUpdate;
          callUs.sort((a, b) => a - b);
          const avgUs = callUs.length ? callUs.reduce((s, x) => s + x, 0) / callUs.length : 0;
          const p95Us = callUs.length ? callUs[Math.min(callUs.length - 1, Math.floor(callUs.length * 0.95))] : 0;
          const maxUs = callUs.length ? callUs[callUs.length - 1] : 0;
          return {
            samples: callUs.length,
            updateSessionAvgUs: +avgUs.toFixed(1),
            updateSessionP95Us: +p95Us.toFixed(1),
            updateSessionMaxUs: +maxUs.toFixed(1),
            audioDebugAfter: d.audio && d.audio.debug ? d.audio.debug() : null,
            worldTimeAfter: d.world ? +d.world.time.toFixed(2) : null,
          };
        });
        smoke = { ...smoke, immediate, runtime };
      }
      const smokePath = path.join(outDir, 'game_smoke.json');
      fs.writeFileSync(smokePath, JSON.stringify(smoke, null, 2));
      console.log('[smoke] game start:', JSON.stringify(smoke));
    }
  } finally {
    await browser.close();
    srv.close();
  }
}

if (modeBrowser) {
  await runBrowserMode();
} else {
  await runNodeMode();
}
