// F1 Manager 26: a career stays reachable when the host gives the browser a new visitor id (it does, about once a day).
// Runs its own save server on a throwaway database: node tests/root-save-recovery.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, '..', '..', 'f1-manager-26-server', 'api_server.py');
if (!existsSync(server)) { console.log('SKIPPED: no save server next to the project'); process.exit(0); }
const PORT = 8014; const U = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'fm-recovery-'));
const proc = spawn('python3', [server], { env: { ...process.env, FM_DB: join(dir, 'data.db'), FM_PORT: String(PORT) }, stdio: 'ignore' });
const stop = (code) => { try { proc.kill(); } catch (e) { /* gone */ } try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* busy */ } process.exit(code); };
process.on('uncaughtException', (e) => { console.error(e); stop(1); });
process.on('unhandledRejection', (e) => { console.error(e); stop(1); });

const call = async (path, { visitor, cookie, method = 'GET', body } = {}) => {
  const headers = {}; if (visitor) headers['x-visitor-id'] = visitor; if (cookie) headers.cookie = `fm_device=${cookie}`;
  const res = await fetch(U + path, { method, headers, body });
  return { status: res.status, json: await res.json().catch(() => null), setCookie: res.headers.get('set-cookie') };
};
for (let i = 0; ; i++) { try { if ((await call('/api/health')).status === 200) break; } catch (e) { /* not up yet */ } if (i > 60) throw new Error('the save server did not start'); await new Promise((r) => setTimeout(r, 250)); }

const G = await import('../js/mgr/game.js');
const career = (name, teamId, seed) => { const s = G.newGame({ manager: { name }, teamId, seed }); return { id: s.meta.id, body: JSON.stringify({ meta: G.saveMeta(s), data: G.serialize(s) }), state: s }; };

// 1. a browser without a device key is handed one, and it is a long-lived cookie that works inside a frame
let r = await call('/api/saves', { visitor: 'day1' });
assert.deepEqual(r.json, []);
assert.match(r.setCookie, /^fm_device=[0-9a-f]{32}; /); assert.match(r.setCookie, /Max-Age=\d{8}/); assert.match(r.setCookie, /Secure; HttpOnly; SameSite=None; Partitioned/);
const key = /^fm_device=([0-9a-f]+)/.exec(r.setCookie)[1];

// 2. the career saved on day one
const a = career('Recovery Test', 'astonmartin', 5);
r = await call(`/api/saves/${a.id}`, { visitor: 'day1', cookie: key, method: 'POST', body: a.body });
assert.equal(r.status, 200); const code = r.json.code; assert.match(code, /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/); assert.equal(r.setCookie, null, 'a browser that has its key is not handed another');

// 3. the next day the host calls the same browser something else: the career is still listed, loads, saves into the same slot and keeps its code
r = await call('/api/saves', { visitor: 'day2', cookie: key });
assert.equal(r.json.length, 1); assert.equal(r.json[0].id, a.id); assert.equal(r.json[0].code, code);
r = await call(`/api/saves/${a.id}`, { visitor: 'day2', cookie: key }); assert.equal(r.status, 200); assert.equal(JSON.parse(r.json.data).meta.id, a.id);
G.advance(a.state, { maxDays: 2 });
r = await call(`/api/saves/${a.id}`, { visitor: 'day3', cookie: key, method: 'POST', body: JSON.stringify({ meta: G.saveMeta(a.state), data: G.serialize(a.state) }) });
assert.equal(r.status, 200); assert.equal(r.json.code, code);
r = await call('/api/saves', { visitor: 'day3', cookie: key }); assert.equal(r.json.length, 1);
r = await call(`/api/saves/${a.id}/prev`, { visitor: 'day4', cookie: key }); assert.equal(r.status, 200, 'the one-step backup follows the browser too');

// 4. a different browser on a later visitor id never sees it (the key decides, not the id of the day)
r = await call('/api/saves', { visitor: 'day3' }); assert.deepEqual(r.json, []);
r = await call('/api/saves', { visitor: 'day3', cookie: 'f'.repeat(32) }); assert.deepEqual(r.json, []);
r = await call('/api/saves', { visitor: 'day5', cookie: 'not a key' }); assert.deepEqual(r.json, [], 'a malformed key is ignored');
r = await call('/api/saves', { visitor: 'day1' }); assert.equal(r.json.length, 1, 'without a key the visitor id of the first day still owns the career');

// 5. a browser that lost everything finds the career by the manager name: exact, any case, extra spaces ignored
for (const name of ['Recovery Test', 'recovery test', '  RECOVERY   test ']) {
  r = await call(`/api/find?manager=${encodeURIComponent(name)}`, { visitor: 'elsewhere' });
  assert.equal(r.status, 200); assert.equal(r.json.length, 1); assert.equal(r.json[0].code, code); assert.equal(r.json[0].meta.manager, 'Recovery Test'); assert.ok(!('data' in r.json[0]));
}
for (const name of ['Recovery', 'Recovery Test 2', 'zz']) { r = await call(`/api/find?manager=${encodeURIComponent(name)}`); assert.deepEqual(r.json, [], `no partial match for ${name}`); }
for (const name of ['', 'R', '   ']) { r = await call(`/api/find?manager=${encodeURIComponent(name)}`); assert.equal(r.status, 400); }

// 6. loading it there is a copy: the finder saves its own slot, the original is untouched, and the name finds one line (the latest copy)
r = await call(`/api/code/${code}`, { visitor: 'elsewhere' }); assert.equal(r.status, 200);
const copy = G.deserialize(r.json.data); G.advance(copy, { maxDays: 3 });
r = await call(`/api/saves/${copy.meta.id}`, { visitor: 'elsewhere', method: 'POST', body: JSON.stringify({ meta: G.saveMeta(copy), data: G.serialize(copy) }) });
assert.equal(r.status, 200); assert.notEqual(r.json.code, code);
const copyCode = r.json.code;
r = await call(`/api/code/${code}`); assert.equal(G.deserialize(r.json.data).date, a.state.date, 'the original did not move');
r = await call('/api/find?manager=recovery%20test'); assert.equal(r.json.length, 1); assert.equal(r.json[0].code, copyCode, 'one line per career: the latest copy');

// 7. two careers under one manager name are both listed, newest first; a career saved without a visitor id (a development page) is not
const b = career('Recovery Test', 'williams', 6);
r = await call(`/api/saves/${b.id}`, { visitor: 'day4', cookie: key, method: 'POST', body: b.body }); assert.equal(r.status, 200);
const c = career('Recovery Test', 'haas', 7);
r = await call(`/api/saves/${c.id}`, { method: 'POST', body: c.body }); assert.equal(r.status, 200);
r = await call('/api/find?manager=Recovery%20Test'); assert.deepEqual(r.json.map((x) => x.meta.teamId), ['williams', 'astonmartin']);

// 8. the facade the screens use
globalThis.window = { __API_BASE__: U }; globalThis.location = { hostname: 'localhost' };
const { saves } = await import('../js/cloud.js');
saves.init({ getState: () => null });
const hits = await saves.find(' recovery test ');
assert.equal(hits.length, 2); assert.equal(hits[0].teamId, 'williams'); assert.match(hits[0].code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/); assert.equal(hits[0].current, false); assert.equal(hits[0].manager, 'Recovery Test');
const loaded = await saves.loadCode(hits[1].code); assert.equal(loaded.teamId, 'astonmartin'); assert.equal(loaded.date, copy.date);
await assert.rejects(() => saves.find('x'), /manager name/);

console.log('save recovery OK');
stop(0);
