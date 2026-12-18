// F1 Manager 26: the saves facade of js/cloud.js against the running save server (port 8003).
// It creates two careers of its own under a throwaway visitor and deletes them again. Run: node tests/fm_core_engineer-cloud.mjs
import assert from 'node:assert/strict';
globalThis.window = { __API_BASE__: process.env.FM_API || 'http://localhost:8003' }; globalThis.location = { hostname: 'localhost' };
const G = await import('../js/mgr/game.js');
const { saves, api } = await import('../js/cloud.js');

try { await api.health(); } catch (e) { console.log('SKIPPED: the save server is not reachable on ' + globalThis.window.__API_BASE__); process.exit(0); }

let state = G.newGame({ manager: { name: 'Cloud Test' }, teamId: 'williams', seed: 3 });
const seen = [];
saves.init({ getState: () => state, onChange: (s) => seen.push(s.state) });
assert.equal(saves.status().state, 'none');
saves.adopt(state);
assert.equal(saves.status().state, 'unsaved');
let r = await saves.saveNow();
assert.equal(r.ok, true); assert.match(r.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
let s = saves.status(); assert.equal(s.state, 'saved'); assert.ok(s.savedAt > 0); assert.match(s.label, /^Saved \d\d:\d\d$/); assert.equal(s.code, r.code);
for (const m of state.inbox) m.read = true;
G.advance(state, { maxDays: 3 }); saves.changed();
assert.equal(saves.status().state, 'unsaved');
r = await saves.saveNow(); assert.equal(r.ok, true); assert.equal(saves.status().state, 'saved');

let list = await saves.list(); const mine = list.find(x => x.id === state.meta.id);
assert.ok(mine && mine.current && mine.teamId === 'williams' && mine.season === 2026 && mine.manager === 'Cloud Test' && mine.code === r.code);
const byCode = await saves.loadCode(mine.code.toLowerCase().replace('-', ''));
assert.equal(G.serialize(byCode), G.serialize(state));
const byId = await saves.load(state.meta.id); assert.equal(byId.date, state.date);
const backup = await saves.loadBackup(state.meta.id); assert.equal(backup.date, '2026-02-16', 'the backup is the save before the latest one');
state = byId; saves.adopt(state); assert.equal(saves.status().state, 'saved', 'a career fetched from the server is already saved');

r = await saves.rename('Williams revival'); assert.equal(r.ok, true);
list = await saves.list(); assert.equal(list.find(x => x.id === state.meta.id).name, 'Williams revival');
const copy = await saves.saveAs('Second slot'); assert.equal(copy.ok, true); assert.notEqual(copy.id, state.meta.id);
list = await saves.list(); assert.ok(list.some(x => x.id === copy.id && x.name === 'Second slot' && !x.current));

await assert.rejects(() => saves.upload('{"game":"other"}'), /not an F1 Manager 26 save/);
await assert.rejects(() => saves.loadCode('ZZZZ-9999'));
const up = await saves.upload(G.serialize(state)); assert.equal(up.teamId, 'williams');
const up2 = await saves.upload({ text: async () => G.serialize(state) }); assert.equal(up2.meta.id, state.meta.id);

// autosave off: changes are tracked, nothing is sent until Save now
state.settings.autosave = false; G.advance(state, { maxDays: 2 }); saves.changed();
assert.equal(saves.status().state, 'unsaved');
await new Promise(res => setTimeout(res, 2200));
assert.equal(saves.status().state, 'unsaved');
r = await saves.saveNow(); assert.equal(r.ok, true); assert.equal(saves.status().state, 'saved');
// autosave on: a change goes out by itself
state.settings.autosave = true; G.advance(state, { maxDays: 2 }); saves.changed();
await new Promise(res => setTimeout(res, 3200));
assert.equal(saves.status().state, 'saved', 'autosave after 1.5 s');
assert.equal((await saves.load(state.meta.id)).date, state.date);

await saves.remove(copy.id); await saves.remove(state.meta.id);
list = await saves.list(); assert.ok(!list.some(x => x.id === state.meta.id || x.id === copy.id));
assert.ok(seen.includes('saving') && seen.includes('saved') && seen.includes('unsaved'));
console.log('cloud saves OK');
process.exit(0);
