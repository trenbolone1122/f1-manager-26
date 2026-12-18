#!/usr/bin/env node
// Verifies the built static deploy folder (/home/user/workspace/f1m-deploy) works cleanly with ?ktx2=0
// (compact 512px PNG/JPG fallbacks): 0 console errors, 0 404s, 0 .ktx2 fetches, live render + screenshots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

function parseArgs(argv) {
  const o = { dir: '/tmp/f1m-deploy', out: 'out/perf_engineer/fallback_512_deploy' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dir') o.dir = argv[++i];
    else if (argv[i] === '--out') o.out = argv[++i];
  }
  return o;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

function startServer(rootDir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(path.resolve(rootDir)) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function run() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(args.out, { recursive: true });
  const { srv, port } = await startServer(args.dir);
  const baseUrl = `http://127.0.0.1:${port}`;
  const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(' ').filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

  const results = {};
  try {
    // 1. Drive mode with ?ktx2=0 from f1m-deploy
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const errors = [];
      const bad404 = [];
      const ktx2Reqs = [];
      const fallbackTexReqs = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('response', (res) => {
        const u = res.url();
        if (res.status() >= 400) bad404.push({ status: res.status(), url: u });
        if (/\.ktx2(\?|$)/i.test(u)) ktx2Reqs.push(u);
        if (/assets\/textures\/(road|car|controls|look)\/.*\.(png|jpe?g)(\?|$)/i.test(u)) {
          fallbackTexReqs.push({ url: u.replace(baseUrl, ''), bytes: Number(res.headers()['content-length'] || 0) });
        }
      });

      const t0 = Date.now();
      await page.goto(`${baseUrl}/drive.html?go=1&mute=1&hud=0&auto=1&circuit=spa&mode=race&quality=high&rain=0&cam=chase&ktx2=0`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => !!(window.__drive && window.__drive.running), { timeout: 60000 });
      await page.waitForTimeout(1200);
      const readyMs = Date.now() - t0;
      const shotPath = path.join(args.out, 'drive_chase_ktx2_0.png');
      await page.screenshot({ path: shotPath });
      await page.evaluate(async () => {
        const v = window.__drive && window.__drive.view;
        if (v && v.setCamera) v.setCamera('cockpit');
      });
      await page.waitForTimeout(800);
      const cockpitShotPath = path.join(args.out, 'drive_cockpit_ktx2_0.png');
      await page.screenshot({ path: cockpitShotPath });
      const loaderStats = await page.evaluate(async () => {
        try {
          const m = await import('/js/drive/perf/loaders.js');
          return m.getLoaderCacheStats ? m.getLoaderCacheStats() : null;
        } catch { return null; }
      });
      results.drive = {
        readyMs,
        errors,
        bad404,
        ktx2ReqCount: ktx2Reqs.length,
        fallbackTexCount: fallbackTexReqs.length,
        fallbackTexSample: fallbackTexReqs.slice(0, 8),
        loaderStats,
        screenshots: [shotPath, cockpitShotPath],
      };
      await ctx.close();
    }

    // 2. Manager title + showroom with ?ktx2=0 from f1m-deploy
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const errors = [];
      const bad404 = [];
      const ktx2Reqs = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('response', (res) => {
        const u = res.url();
        if (res.status() >= 400 && !u.includes('/api/')) bad404.push({ status: res.status(), url: u });
        if (/\.ktx2(\?|$)/i.test(u)) ktx2Reqs.push(u);
      });

      const t0 = Date.now();
      await page.goto(`${baseUrl}/index.html?ktx2=0`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(3000);
      const readyMs = Date.now() - t0;
      const shotPath = path.join(args.out, 'manager_ktx2_0.png');
      await page.screenshot({ path: shotPath });
      results.manager = {
        readyMs,
        errors,
        bad404,
        ktx2ReqCount: ktx2Reqs.length,
        screenshot: shotPath,
      };
      await ctx.close();
    }

    const outJson = path.join(args.out, 'report.json');
    fs.writeFileSync(outJson, JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));

    const ok =
      results.drive.errors.length === 0 &&
      results.drive.bad404.length === 0 &&
      results.drive.ktx2ReqCount === 0 &&
      results.drive.fallbackTexCount >= 20 &&
      results.manager.errors.length === 0 &&
      results.manager.bad404.length === 0 &&
      results.manager.ktx2ReqCount === 0;
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    srv.close();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
