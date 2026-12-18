// The local save store (js/save-store.js): same calls and replies js/cloud.js has always used, kept in the browser.
import assert from 'node:assert/strict';
const { createSaveStore, MAX_SAVES } = await import('../js/save-store.js');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const doc = (id, extra = '') => JSON.stringify({ game: 'f1-manager-26', meta: { id }, pad: extra });
function fakeArea(quotaChars = Infinity) {
  const m = new Map(); const used = () => { let t = 0; for (const [k, v] of m) t += k.length + v.length; return t; };
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { const before = m.has(k) ? k.length + m.get(k).length : 0; if (used() - before + k.length + String(v).length > quotaChars) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } m.set(k, String(v)); } };
}

await test('memory fallback works and says it is not persistent', async () => {
  const s = createSaveStore();           // Node has no browser storage
  assert.equal(s.persistent, false); assert.equal(s.available, true);
  assert.deepEqual(await s.list(), []);
  assert.equal((await s.health()).ok, true);
});

await test('put, list, get, prev, byCode, find, del round trip', async () => {
  const area = fakeArea(); const s = createSaveStore({ area });
  assert.equal(s.persistent, true);
  const r1 = await s.put('career_one', { manager: 'Ada  Lovelace', teamId: 'ferrari' }, doc('career_one', 'v1'));
  assert.match(r1.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/); assert.ok(r1.updated > 0);
  await assert.rejects(() => s.prev('career_one'), /No previous autosave/);
  const r2 = await s.put('career_one', { manager: 'Ada Lovelace', teamId: 'ferrari' }, doc('career_one', 'v2'));
  assert.equal(r2.code, r1.code, 'the code of a career never changes');
  await s.put('career_two', { manager: 'Grace Hopper' }, doc('career_two'));
  const list = await s.list(); assert.equal(list.length, 2); assert.ok(list[0].updated >= list[1].updated);
  assert.equal(JSON.parse((await s.get('career_one')).data).pad, 'v2');
  assert.equal(JSON.parse((await s.prev('career_one')).data).pad, 'v1');
  assert.equal((await s.byCode(r1.code.toLowerCase().replace('-', ''))).id, 'career_one');
  await assert.rejects(() => s.byCode('ZZZZ-9999'), /No save/);
  assert.equal((await s.find(' ada lovelace ')).length, 1);
  await assert.rejects(() => s.find('a'), /manager name/);
  assert.deepEqual(await s.del('career_two'), { deleted: 'career_two' });
  await assert.rejects(() => s.get('career_two'), /Save not found/);
  await assert.rejects(() => s.del('career_two'), /Save not found/);
  // a second store over the same area sees the same careers: this is what a page reload does
  const again = createSaveStore({ area });
  assert.equal((await again.list()).length, 1);
  assert.equal(JSON.parse((await again.get('career_one')).data).pad, 'v2');
});

await test('refuses bad ids, foreign files and a thirteenth career', async () => {
  const s = createSaveStore({ area: fakeArea() });
  await assert.rejects(() => s.put('../x', {}, doc('x')), /Bad save id/);
  await assert.rejects(() => s.put('abcd', {}, '{"game":"other"}'), /not an F1 Manager 26 save/);
  await assert.rejects(() => s.put('abcd', {}, ''), /missing or too large/);
  for (let i = 0; i < MAX_SAVES; i++) await s.put('slot_' + i, { manager: 'M' + i }, doc('slot_' + i));
  await assert.rejects(() => s.put('slot_extra', {}, doc('slot_extra')), /already has 12 saved careers/);
  await s.put('slot_3', { manager: 'again' }, doc('slot_3', 'new'));   // an existing career still saves
  assert.equal((await s.list()).length, MAX_SAVES);
});

await test('a full browser drops backups first, then says so in plain words', async () => {
  const area = fakeArea(30000); const s = createSaveStore({ area });
  const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(6000)), (b) => b.toString(36)).join('');   // does not compress away
  await s.put('aaaa', {}, doc('aaaa', rnd())); await s.put('aaaa', {}, doc('aaaa', rnd()));   // now has a backup
  let failed = null;
  for (let i = 0; i < 40 && !failed; i++) { try { await s.put('fill' + i, {}, doc('fill' + i, rnd())); } catch (e) { failed = e; } }
  assert.ok(failed, 'the quota is reached'); assert.match(failed.message, /no room left/); assert.equal(failed.status, 507);
  assert.ok((await s.list()).length >= 1 && (await s.list()).length < MAX_SAVES, 'room ran out before the slot cap');
  await assert.rejects(() => s.prev('aaaa'), /No previous autosave/, 'the backup went first');
  for (const e of await s.list()) assert.ok(JSON.parse((await s.get(e.id)).data).game, 'every listed career still loads');
});

await test('a corrupt index is treated as empty, not as a crash', async () => {
  const area = fakeArea(); area.setItem('f1m26:index', '{not json');
  const s = createSaveStore({ area });
  assert.deepEqual(await s.list(), []);
  await s.put('fresh', {}, doc('fresh')); assert.equal((await s.list()).length, 1);
});

await test('calls made at the same time do not lose each other', async () => {
  const s = createSaveStore({ area: fakeArea() });
  await Promise.all(Array.from({ length: 8 }, (_, i) => s.put('par_' + i, { manager: 'P' }, doc('par_' + i))));
  assert.equal((await s.list()).length, 8);
  await Promise.all([s.del('par_0'), s.put('par_8', {}, doc('par_8')), s.del('par_1')]);
  assert.deepEqual((await s.list()).map((e) => e.id).sort(), ['par_2', 'par_3', 'par_4', 'par_5', 'par_6', 'par_7', 'par_8']);
});

console.log(`${n} passed`);
