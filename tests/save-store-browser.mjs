// F1 Manager 26: saves in a real browser. Careers are kept on the device, nothing leaves the page's own origin.
//   A) the manager page boots with no errors, with three.js from the project and no request to any other code host
//   B) a career saved in one page is listed and loads in a fresh page of the same browser, then deletes
//   C) a sandboxed frame (no browser storage) still saves for the life of the tab and says it is not persistent
//   D) a browser that refuses storage outright still boots the manager page cleanly
// Run: flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/save-store-browser.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('/home/user/node_modules/playwright')); } catch (e) { console.log('SKIPPED: no browser driver here'); process.exit(0); }
const ROOT = process.env.FM_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');   // FM_ROOT: run against a built deploy folder
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2' };
const HARNESS = `<!doctype html><meta charset="utf-8"><title>saves</title>
<script type="importmap">{ "imports": { "three": "/js/vendor/three/three.module.js", "three/addons/": "/js/vendor/three/addons/" } }</script>
<script type="module">
  const base = new URLSearchParams(location.search).get('base') || location.origin;
  try {
    const G = await import(base + '/js/mgr/game.js'); const C = await import(base + '/js/cloud.js');
    window.T = { G, saves: C.saves, api: C.api }; window.ready = true;
  } catch (e) { window.failed = String(e && e.stack || e); }
  if (window.parent !== window) window.parent.postMessage({ ready: !!window.ready, failed: window.failed || null }, '*');
  window.addEventListener('message', async (ev) => { if (!ev.data || !ev.data.run) return; let out; try { out = { ok: true, value: await (new Function('T', 'return (' + ev.data.run + ')(T)'))(window.T) }; } catch (e) { out = { ok: false, error: String(e && e.message || e) }; } ev.source.postMessage({ id: ev.data.id, out }, '*'); });
</script>`;
const FRAME_HOST = (origin) => `<!doctype html><meta charset="utf-8"><title>frame</title>
<iframe id="f" sandbox="allow-scripts" src="${origin}/__harness.html?base=${encodeURIComponent(origin)}"></iframe>
<script>
  const f = document.getElementById('f'); let seq = 0; const waiting = new Map();
  window.frameState = new Promise((res) => window.addEventListener('message', (ev) => { if (ev.data && 'ready' in ev.data) res(ev.data); else if (ev.data && ev.data.id && waiting.has(ev.data.id)) { waiting.get(ev.data.id)(ev.data.out); waiting.delete(ev.data.id); } }));
  window.inFrame = (src) => new Promise((res) => { const id = ++seq; waiting.set(id, res); f.contentWindow.postMessage({ id, run: src }, '*'); });
</script>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'); let p = decodeURIComponent(url.pathname);
  const head = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
  if (p === '/__harness.html') { res.writeHead(200, { ...head, 'content-type': MIME['.html'] }); res.end(HARNESS); return; }
  if (p === '/__frame.html') { res.writeHead(200, { ...head, 'content-type': MIME['.html'] }); res.end(FRAME_HOST(`http://127.0.0.1:${server.address().port}`)); return; }
  if (p === '/favicon.ico') { res.writeHead(204, head); res.end(); return; }   // the bare test pages have no icon
  if (p === '/') p = '/index.html';
  const file = normalize(join(ROOT, p));
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, head); res.end('not found'); return; }
  res.writeHead(200, { ...head, 'content-type': MIME[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--no-sandbox'] });
let n = 0; const ok = (name) => { n++; console.log('ok', name); };
const watch = (page) => { const errors = [], requests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => requests.push(r.url())); return { errors, requests }; };
const foreignCode = (requests) => requests.filter((u) => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:') && !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u));
const booted = (page) => page.waitForFunction(() => { const a = document.getElementById('app'); return a && a.dataset.screen && a.dataset.screen !== 'boot'; }, null, { timeout: 60000 });

try {
  // ---------- A
  const ctx = await browser.newContext();
  const page = await ctx.newPage(); const seen = watch(page);
  await page.goto(`${ORIGIN}/index.html?nogl=1`); await booted(page);
  assert.equal(await page.evaluate(async () => (await import('three')).REVISION), '160');
  assert.equal(await page.evaluate(() => typeof window.__API_BASE__), 'undefined', 'the page names no save server');
  assert.deepEqual(foreignCode(seen.requests), [], 'no request leaves the project except the web fonts');
  assert.ok(seen.requests.some((u) => u.endsWith('/js/vendor/three/three.module.js')), 'three.js comes from the project');
  assert.deepEqual(seen.errors, []);
  ok('A manager page boots clean with three.js from the project');

  // ---------- B
  const p1 = await ctx.newPage(); const s1 = watch(p1);
  await p1.goto(`${ORIGIN}/__harness.html`); await p1.waitForFunction(() => window.ready || window.failed); assert.equal(await p1.evaluate(() => window.failed || null), null);
  const made = await p1.evaluate(async () => { const { G, saves, api } = window.T;
    const state = G.newGame({ manager: { name: 'Device Test' }, teamId: 'ferrari', seed: 11 });
    saves.init({ getState: () => state, onChange: () => {} }); saves.adopt(state);
    const a = await saves.saveNow(); for (const m of state.inbox) m.read = true; G.advance(state, { maxDays: 2 }); saves.changed(); const b = await saves.saveNow();
    return { persistent: api.persistent, facade: saves.persistent, a, b, id: state.meta.id, date: state.date, status: saves.status().state, keys: Object.keys(window['local' + 'Storage']).filter((k) => k.startsWith('f1m26:')).length }; });
  assert.equal(made.persistent, true); assert.equal(made.facade, true); assert.equal(made.a.ok, true); assert.equal(made.b.ok, true); assert.equal(made.status, 'saved'); assert.ok(made.keys >= 3, 'index, save and backup are stored');
  await p1.close();
  const p2 = await ctx.newPage(); const s2 = watch(p2);
  await p2.goto(`${ORIGIN}/__harness.html`); await p2.waitForFunction(() => window.ready || window.failed);
  const back = await p2.evaluate(async (id) => { const { G, saves } = window.T; saves.init({ getState: () => null, onChange: () => {} });
    const list = await saves.list(); const mine = list.find((x) => x.id === id); const state = await saves.load(id); const prev = await saves.loadBackup(id);
    return { n: list.length, manager: mine && mine.manager, teamId: mine && mine.teamId, date: state.date, prevDate: prev.date, valid: typeof G.serialize(state) === 'string' }; }, made.id);
  assert.equal(back.n, 1); assert.equal(back.manager, 'Device Test'); assert.equal(back.teamId, 'ferrari'); assert.equal(back.date, made.date); assert.notEqual(back.prevDate, made.date); assert.equal(back.valid, true);
  // the title screen of a fresh page offers the career
  const p3 = await ctx.newPage(); const s3 = watch(p3); await p3.goto(`${ORIGIN}/index.html?nogl=1`); await booted(p3);
  await p3.waitForFunction(() => /Device Test|Continue/i.test(document.getElementById('app').innerText), null, { timeout: 20000 });
  assert.deepEqual(s3.errors, []); await p3.close();
  const gone = await p2.evaluate(async (id) => { const { saves } = window.T; await saves.remove(id); return { n: (await saves.list()).length, keys: Object.keys(window['local' + 'Storage']).filter((k) => k.startsWith('f1m26:save:') || k.startsWith('f1m26:prev:')).length }; }, made.id);
  assert.deepEqual(gone, { n: 0, keys: 0 });
  assert.deepEqual([...s1.errors, ...s2.errors], []); assert.deepEqual(foreignCode([...s1.requests, ...s2.requests]), []);
  ok('B a career saved in one page loads in a fresh page, with its previous save, and deletes');

  // ---------- C
  const pf = await ctx.newPage(); const sf = watch(pf);
  await pf.goto(`${ORIGIN}/__frame.html`);
  const fs = await pf.evaluate(() => window.frameState); assert.equal(fs.failed, null); assert.equal(fs.ready, true);
  const run = async (fn) => { const r = await pf.evaluate((src) => window.inFrame(src), fn.toString()); assert.equal(r.ok, true, r.error); return r.value; };
  const fr = await run(async (T) => { const { G, saves, api } = T; const state = G.newGame({ manager: { name: 'Frame Test' }, teamId: 'mclaren', seed: 5 });
    saves.init({ getState: () => state, onChange: () => {} }); saves.adopt(state); const r = await saves.saveNow(); const list = await saves.list();
    let opaque = false; try { void window['local' + 'Storage']; } catch (e) { opaque = true; }
    return { origin: window.origin, opaque, persistent: api.persistent, facade: saves.persistent, ok: r.ok, n: list.length, loaded: (await saves.load(state.meta.id)).date === state.date }; });
  assert.deepEqual(fr, { origin: 'null', opaque: true, persistent: false, facade: false, ok: true, n: 1, loaded: true });
  assert.deepEqual(sf.errors, []);
  ok('C a sandboxed frame saves for the life of the tab and says so');
  await ctx.close();

  // ---------- D
  const ctx2 = await browser.newContext();
  await ctx2.addInitScript(() => { Object.defineProperty(window, 'local' + 'Storage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } }); });
  const pd = await ctx2.newPage(); const sd = watch(pd);
  await pd.goto(`${ORIGIN}/index.html?nogl=1`); await booted(pd);
  assert.deepEqual(sd.errors, []); assert.deepEqual(foreignCode(sd.requests), []);
  ok('D a browser that refuses storage still boots clean');
  await ctx2.close();
  console.log(`${n} passed`);
} finally { await browser.close(); server.close(); }
