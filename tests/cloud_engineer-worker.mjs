// F1 Manager 26: Cloudflare Worker API tests (CORS, cookie path, in-memory key path,
// ownership isolation, caps, validation, large R2 blob round-trip, and rate limits).
// Run: node tests/cloud_engineer-worker.mjs
// Optional env: FM_API (defaults to deployed Worker), FM_SKIP_IP_RL=1 (skip per-IP limit burst).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.FM_API || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const ALLOWED_ORIGIN = 'http://localhost:8000';
const G = await import('../js/mgr/game.js');

const created = []; // { id, deviceKey } cleaned up in finally

function track(id, deviceKey) {
  created.push({ id, deviceKey });
}

async function req(path, { method = 'GET', origin, cookie, device, body, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (origin !== undefined) headers.Origin = origin;
  if (cookie) headers.Cookie = `fm_device=${cookie}`;
  if (device) headers['X-FM-Device'] = device;
  const res = await fetch(`${BASE}${path}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return {
    status: res.status,
    json,
    text,
    headers: res.headers,
    setCookie: res.headers.get('set-cookie'),
    deviceHeader: res.headers.get('x-fm-device'),
    acao: res.headers.get('access-control-allow-origin'),
    acac: res.headers.get('access-control-allow-credentials'),
  };
}

function makeCareer(managerName, teamId = 'williams', seed = 11) {
  const state = G.newGame({ manager: { name: managerName }, teamId, seed });
  return {
    id: state.meta.id,
    state,
    meta: G.saveMeta(state),
    data: G.serialize(state),
  };
}

function assertNoStack(r, label) {
  assert.ok(!/at\s+\S+\s*\(|Error:|worker\.mjs|D1_ERROR|SQLITE_/i.test(r.text), `${label}: leaked internal error: ${r.text}`);
}

const runTag = Math.random().toString(36).slice(2, 8);

try {
  // 1. Health + security headers
  {
    const r = await req('/api/health', { origin: ALLOWED_ORIGIN });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, game: 'f1-manager-26' });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('vary'), 'Origin');
    assert.equal(r.setCookie, null);
    assert.equal(r.acao, ALLOWED_ORIGIN);
    assert.equal(r.acac, 'true');
  }

  // 2. Strict CORS policy
  {
    for (const okOrigin of [ALLOWED_ORIGIN, 'http://localhost:8801', 'http://127.0.0.1:8801']) {
      const pre = await req('/api/saves', { method: 'OPTIONS', origin: okOrigin });
      assert.equal(pre.status, 204, `preflight allowed for ${okOrigin}`);
      assert.equal(pre.acao, okOrigin);
      assert.equal(pre.acac, 'true');
      assert.match(pre.headers.get('access-control-allow-headers') || '', /X-FM-Device/i);
    }

    // Opaque null origin: allowed WITHOUT credentials and WITHOUT cookies
    const preNull = await req('/api/saves', { method: 'OPTIONS', origin: 'null' });
    assert.equal(preNull.status, 204);
    assert.equal(preNull.acao, 'null');
    assert.equal(preNull.acac, null, 'opaque origin must never allow credentials');

    // Other pplx.app subdomains, perplexity.ai, and foreign origins must be rejected
    for (const badOrigin of [
      'https://other-site.pplx.app',
      'https://perplexity.ai',
      'https://www.perplexity.ai',
      'http://localhost:8000.evil.com',
      'https://evil.example.com',
    ]) {
      const pre = await req('/api/saves', { method: 'OPTIONS', origin: badOrigin });
      assert.equal(pre.status, 403, `preflight rejected for ${badOrigin}`);
      assert.equal(pre.acao, null);
      assert.equal(pre.acac, null);

      const post = await req('/api/saves/badtest1', { method: 'POST', origin: badOrigin, body: '{}' });
      assert.equal(post.status, 403, `POST rejected for ${badOrigin}`);
      assert.equal(post.acao, null);
      assert.equal(post.acac, null);

      const get = await req('/api/saves', { origin: badOrigin });
      assert.equal(get.acao, null, `GET omits ACAO for ${badOrigin}`);
      assert.equal(get.acac, null);
      assert.equal(get.setCookie, null, `GET omits Set-Cookie for ${badOrigin}`);
    }
  }

  // 3. Cookie path (normal https origin, no X-FM-Device sent back by client)
  let cookieKey;
  let careerA;
  let codeA;
  {
    const r0 = await req('/api/saves', { origin: ALLOWED_ORIGIN });
    assert.equal(r0.status, 200);
    assert.deepEqual(r0.json, []);
    assert.match(r0.setCookie || '', /^fm_device=[0-9a-f]{32}; /);
    assert.match(r0.setCookie || '', /Max-Age=63072000/);
    assert.match(r0.setCookie || '', /Secure; HttpOnly; SameSite=None; Partitioned/);
    cookieKey = /^fm_device=([0-9a-f]{32})/.exec(r0.setCookie)[1];
    assert.equal(r0.deviceHeader, cookieKey);

    careerA = makeCareer(`CookieMgr ${runTag}`, 'ferrari', 21);
    const putBody = JSON.stringify({ meta: careerA.meta, gz: gzipSync(Buffer.from(careerA.data)).toString('base64') });
    const rPut = await req(`/api/saves/${careerA.id}`, {
      method: 'PUT',
      origin: ALLOWED_ORIGIN,
      cookie: cookieKey,
      body: putBody,
    });
    assert.equal(rPut.status, 200);
    track(careerA.id, cookieKey);
    assert.equal(rPut.setCookie, null, 'cookie already present: do not mint another');
    codeA = rPut.json.code;
    assert.match(codeA, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // Identical re-save preserves lack of prev backup
    const rSame = await req(`/api/saves/${careerA.id}`, {
      method: 'POST',
      origin: ALLOWED_ORIGIN,
      cookie: cookieKey,
      body: JSON.stringify({ meta: careerA.meta, data: careerA.data }),
    });
    assert.equal(rSame.status, 200);
    assert.equal(rSame.json.code, codeA);
    const rNoPrev = await req(`/api/saves/${careerA.id}/prev`, { origin: ALLOWED_ORIGIN, cookie: cookieKey });
    assert.equal(rNoPrev.status, 404);
    assert.equal(rNoPrev.json.detail, 'No previous autosave.');

    // Advance state and save again -> prev backup appears
    const dateV1 = careerA.state.date;
    G.advance(careerA.state, { maxDays: 3 });
    const rV2 = await req(`/api/saves/${careerA.id}`, {
      method: 'POST',
      origin: ALLOWED_ORIGIN,
      cookie: cookieKey,
      body: JSON.stringify({ meta: G.saveMeta(careerA.state), data: G.serialize(careerA.state) }),
    });
    assert.equal(rV2.status, 200);
    assert.equal(rV2.json.code, codeA);

    const rList = await req('/api/saves', { origin: ALLOWED_ORIGIN, cookie: cookieKey });
    assert.equal(rList.status, 200);
    assert.equal(rList.json.length, 1);
    assert.equal(rList.json[0].id, careerA.id);
    assert.equal(rList.json[0].code, codeA);

    const rGet = await req(`/api/saves/${careerA.id}`, { origin: ALLOWED_ORIGIN, cookie: cookieKey });
    assert.equal(rGet.status, 200);
    assert.equal(JSON.parse(rGet.json.data).date, careerA.state.date);

    const rGetGz = await req(`/api/saves/${careerA.id}?gz=1`, { origin: ALLOWED_ORIGIN, cookie: cookieKey });
    assert.equal(rGetGz.status, 200);
    assert.equal(typeof rGetGz.json.gz, 'string');
    assert.equal('data' in rGetGz.json, false);

    const rPrev = await req(`/api/saves/${careerA.id}/prev`, { origin: ALLOWED_ORIGIN, cookie: cookieKey });
    assert.equal(rPrev.status, 200);
    assert.equal(JSON.parse(rPrev.json.data).date, dateV1);
    assert.equal('meta' in rPrev.json, false);
    assert.equal('updated' in rPrev.json, false);
  }

  // 4. In-memory X-FM-Device path (Origin: null, no cookies) + cookie ignored on Origin: null
  let nullKey;
  {
    const rInit = await req('/api/saves', { origin: 'null', cookie: cookieKey });
    assert.equal(rInit.status, 200);
    assert.deepEqual(rInit.json, [], 'Origin: null must ignore cookies and never read cookieKey saves');
    assert.equal(rInit.setCookie, null, 'Origin: null must never emit Set-Cookie');
    assert.equal(rInit.acac, null);
    assert.match(rInit.deviceHeader || '', /^[0-9a-f]{32}$/);
    nullKey = rInit.deviceHeader;

    const cNull = makeCareer(`OpaqueMgr ${runTag}`, 'mclaren', 22);
    const rSave = await req(`/api/saves/${cNull.id}`, {
      method: 'POST',
      origin: 'null',
      device: nullKey,
      body: JSON.stringify({ meta: cNull.meta, data: cNull.data }),
    });
    assert.equal(rSave.status, 200);
    track(cNull.id, nullKey);
    assert.equal(rSave.setCookie, null);
    assert.equal(rSave.deviceHeader, nullKey);

    const rList = await req('/api/saves', { origin: 'null', device: nullKey });
    assert.equal(rList.status, 200);
    assert.equal(rList.json.length, 1);
    assert.equal(rList.json[0].id, cNull.id);

    const rDel = await req(`/api/saves/${cNull.id}/delete`, {
      method: 'POST',
      origin: 'null',
      device: nullKey,
      body: '{}',
    });
    assert.equal(rDel.status, 200);
    assert.deepEqual(rDel.json, { deleted: cNull.id });
  }

  // 5. Ownership isolation, read-only save codes, and manager-name finder
  {
    // Read via code (case/hyphen insensitive)
    const rCode = await req(`/api/code/${codeA.toLowerCase().replace('-', '')}`);
    assert.equal(rCode.status, 200);
    assert.equal(JSON.parse(rCode.json.data).meta.id, careerA.id);

    // Finder (exact, case & extra whitespace insensitive, no partial match)
    const rFind = await req(`/api/find?manager=${encodeURIComponent(`  cookiemgr   ${runTag.toUpperCase()} `)}`);
    assert.equal(rFind.status, 200);
    assert.equal(rFind.json.length, 1);
    assert.equal(rFind.json[0].code, codeA);
    assert.equal('data' in rFind.json[0], false);

    const rPartial = await req(`/api/find?manager=${encodeURIComponent('CookieMgr')}`);
    assert.equal(rPartial.status, 200);
    assert.deepEqual(rPartial.json, []);

    const rShort = await req('/api/find?manager=a');
    assert.equal(rShort.status, 400);
    assert.equal(rShort.json.detail, 'Enter the manager name of the career.');

    // Another device key cannot delete or overwrite Owner A's save
    const otherKey = 'b'.repeat(32);
    const rDelOther = await req(`/api/saves/${careerA.id}`, { method: 'DELETE', device: otherKey });
    assert.equal(rDelOther.status, 404);
    assert.equal(rDelOther.json.detail, 'Save not found.');

    const rDelPostOther = await req(`/api/saves/${careerA.id}/delete`, { method: 'POST', device: otherKey, body: '{}' });
    assert.equal(rDelPostOther.status, 404);

    // Saving a copy of careerA under otherKey creates B's own slot with a new code; A's slot stays untouched
    const copyState = G.deserialize(rCode.json.data);
    G.advance(copyState, { maxDays: 4 });
    const rCopy = await req(`/api/saves/${copyState.meta.id}`, {
      method: 'POST',
      device: otherKey,
      body: JSON.stringify({ meta: G.saveMeta(copyState), data: G.serialize(copyState) }),
    });
    assert.equal(rCopy.status, 200);
    track(copyState.meta.id, otherKey);
    assert.notEqual(rCopy.json.code, codeA);

    const rOrigCheck = await req(`/api/code/${codeA}`);
    assert.equal(rOrigCheck.status, 200);
    assert.equal(JSON.parse(rOrigCheck.json.data).date, careerA.state.date, 'original save is untouched');

    // Finder deduplicates by career id and shows the newest copy
    const rFindDedup = await req(`/api/find?manager=${encodeURIComponent(`CookieMgr ${runTag}`)}`);
    assert.equal(rFindDedup.status, 200);
    assert.equal(rFindDedup.json.length, 1);
    assert.equal(rFindDedup.json[0].code, rCopy.json.code);

    // Clean up B's copy and A's save via DELETE
    const rCleanB = await req(`/api/saves/${copyState.meta.id}`, { method: 'DELETE', device: otherKey });
    assert.equal(rCleanB.status, 200);
    const rCleanA = await req(`/api/saves/${careerA.id}`, { method: 'DELETE', cookie: cookieKey });
    assert.equal(rCleanA.status, 200);
  }

  // 6. Caps, input validation, gzip bomb, large R2 blob (~737 KB fixture + ~1.8 MB payload), and 12-save limit
  {
    const valKey = 'c'.repeat(32);

    // Bad save ids
    for (const bad of ['ab', 'bad%20id', '%E0%A4%A']) {
      const r = await req(`/api/saves/${bad}`, { device: valKey });
      assert.equal(r.status, 400);
      assert.equal(r.json.detail, 'Bad save id.');
      assertNoStack(r, `bad id ${bad}`);
    }

    // Invalid JSON / non-object JSON
    const rBadJson = await req('/api/saves/val01', { method: 'POST', device: valKey, body: '{not-json' });
    assert.equal(rBadJson.status, 400);
    assert.equal(rBadJson.json.detail, 'Request body is not JSON.');
    assertNoStack(rBadJson, 'bad json');

    const rArr = await req('/api/saves/val01', { method: 'POST', device: valKey, body: '[1,2]' });
    assert.equal(rArr.status, 400);
    assert.equal(rArr.json.detail, 'Request body is not a JSON object.');

    // Not an F1 Manager 26 save
    const rWrongGame = await req('/api/saves/val01', {
      method: 'POST',
      device: valKey,
      body: JSON.stringify({ data: JSON.stringify({ game: 'other', manager: { name: 'X' }, teams: { a: 1 } }) }),
    });
    assert.equal(rWrongGame.status, 400);
    assert.equal(rWrongGame.json.detail, 'That is not an F1 Manager 26 save.');

    // Bad gzip payload
    const rBadGz = await req('/api/saves/val01', {
      method: 'POST',
      device: valKey,
      body: JSON.stringify({ gz: 'bm90LWd6aXA=' }),
    });
    assert.equal(rBadGz.status, 400);
    assert.equal(rBadGz.json.detail, 'Save data could not be read.');

    // Meta caps
    const validMin = JSON.stringify({ game: 'f1-manager-26', manager: { name: 'Cap' }, teams: { ferrari: {} } });
    const rMetaType = await req('/api/saves/val01', {
      method: 'POST',
      device: valKey,
      body: JSON.stringify({ data: validMin, meta: 'oops' }),
    });
    assert.equal(rMetaType.status, 400);
    assert.equal(rMetaType.json.detail, 'Save summary must be an object.');

    const rMetaBig = await req('/api/saves/val01', {
      method: 'POST',
      device: valKey,
      body: JSON.stringify({ data: validMin, meta: { note: 'x'.repeat(2100) } }),
    });
    assert.equal(rMetaBig.status, 400);
    assert.equal(rMetaBig.json.detail, 'Save summary is too large.');

    // Oversized body (> 2 MiB) rejected with 413
    const overBody = '{"data":"' + 'a'.repeat(2 * 1024 * 1024 + 64) + '"}';
    const rOver = await req('/api/saves/val01', { method: 'POST', device: valKey, body: overBody });
    assert.equal(rOver.status, 413);
    assert.equal(rOver.json.detail, 'Save is too large.');

    // Gzip bomb (small compressed payload expanding > 2 MiB) rejected with 413
    const bombGz = gzipSync(Buffer.alloc(2 * 1024 * 1024 + 4096, 65)).toString('base64');
    const rBomb = await req('/api/saves/val01', {
      method: 'POST',
      device: valKey,
      body: JSON.stringify({ gz: bombGz }),
    });
    assert.equal(rBomb.status, 413);
    assert.equal(rBomb.json.detail, 'Save is too large.');

    // Large real fixture (~737 KB) + near-2MB update (proves R2 handles >2MB combined current+prev)
    const bigKey = 'd'.repeat(32);
    const fixText = readFileSync(join(here, '..', 'dev', 'fixtures', 'fm_car_dept-u14-porsche-rival.json'), 'utf8');
    const rBig1 = await req('/api/saves/bigslot1', {
      method: 'POST',
      device: bigKey,
      body: JSON.stringify({ meta: { manager: `BigTest ${runTag}` }, gz: gzipSync(Buffer.from(fixText)).toString('base64') }),
    });
    assert.equal(rBig1.status, 200);
    track('bigslot1', bigKey);

    const near2Mb = JSON.stringify({
      game: 'f1-manager-26',
      manager: { name: `BigTest ${runTag}` },
      teams: { ferrari: { pad: 'z'.repeat(1_850_000) } },
    });
    const rBig2 = await req('/api/saves/bigslot1', {
      method: 'POST',
      device: bigKey,
      body: JSON.stringify({ meta: { manager: `BigTest ${runTag}` }, gz: gzipSync(Buffer.from(near2Mb)).toString('base64') }),
    });
    assert.equal(rBig2.status, 200, '1.85 MB current + 737 KB prev succeeds via R2');
    const rBigLoad = await req('/api/saves/bigslot1', { device: bigKey });
    assert.equal(rBigLoad.status, 200);
    assert.equal(rBigLoad.json.data.length, near2Mb.length);
    const rBigPrev = await req('/api/saves/bigslot1/prev', { device: bigKey });
    assert.equal(rBigPrev.status, 200);
    assert.equal(rBigPrev.json.data.length, fixText.length);
    await req('/api/saves/bigslot1', { method: 'DELETE', device: bigKey });

    // 12-save cap per owner
    const capKey = `cap${runTag}0000000000000000`.slice(0, 32);
    const tinyBody = JSON.stringify({ meta: { manager: `Cap12 ${runTag}` }, data: validMin });
    for (let i = 1; i <= 12; i++) {
      const id = `slot${String(i).padStart(2, '0')}`;
      const r = await req(`/api/saves/${id}`, { method: 'POST', device: capKey, body: tinyBody });
      assert.equal(r.status, 200, `slot ${i} should succeed (got ${r.status}: ${r.text})`);
      track(id, capKey);
    }
    const r13 = await req('/api/saves/slot13', { method: 'POST', device: capKey, body: tinyBody });
    assert.equal(r13.status, 409);
    assert.equal(
      r13.json.detail,
      'This browser already has 12 saved careers. Delete one on the Load screen, then save again.'
    );
    // Delete one slot and verify slot13 now works
    const rFree = await req('/api/saves/slot01', { method: 'DELETE', device: capKey });
    assert.equal(rFree.status, 200);
    const r13Ok = await req('/api/saves/slot13', { method: 'POST', device: capKey, body: tinyBody });
    assert.equal(r13Ok.status, 200);
    track('slot13', capKey);
    // Clean up all 12 slots on capKey (use a fresh IP-friendly cleanup via a separate loop or clean up at end)
    for (let i = 2; i <= 13; i++) {
      const id = `slot${String(i).padStart(2, '0')}`;
      const rd = await req(`/api/saves/${id}`, { method: 'DELETE', device: capKey });
      assert.equal(rd.status, 200, `cleanup ${id} failed: ${rd.status}`);
    }
  }

  // 7. Per-device write rate limit (30/60s) and isolation from another device, then per-IP limit (90/60s)
  {
    const rlDev = `rldev${runTag}00000000000000000000000`.slice(0, 32);
    let hit429 = false;
    let first429 = null;
    for (let i = 1; i <= 35; i++) {
      const r = await req('/api/saves/rlcheck1', { method: 'POST', device: rlDev, body: '{}' });
      if (r.status === 429) {
        hit429 = true;
        first429 = { i, r };
        break;
      }
      assert.equal(r.status, 400, `expected 400 before rate limit at req ${i}, got ${r.status}`);
    }
    assert.ok(hit429, 'per-device write rate limit must trigger 429');
    assert.equal(first429.r.json.detail, 'Too many saves right now. Try again in a moment.');
    assert.ok(Number(first429.r.headers.get('retry-after')) >= 1, '429 must include Retry-After');
    assertNoStack(first429.r, 'device 429');
    assert.equal(first429.i, 31, `per-device 429 should trigger on req 31, got ${first429.i}`);

    if (process.env.FM_SKIP_IP_RL !== '1') {
      // A fresh device key must STILL get 400 (not 429) until the per-IP limit (90/60s) trips
      const freshDev = `rliso${runTag}00000000000000000000000`.slice(0, 32);
      const rOther = await req('/api/saves/rlcheck1', { method: 'POST', device: freshDev, body: '{}' });
      assert.equal(rOther.status, 400, `separate device must not inherit per-device 429 (got ${rOther.status})`);

      let ipHit429 = false;
      let ipRes = null;
      for (let i = 0; !ipHit429 && i < 100; i++) {
        const d = `rlip${String(i).padStart(2, '0')}${runTag}0000000000000000000000`.slice(0, 32);
        const r = await req('/api/saves/rlcheck1', { method: 'POST', device: d, body: '{}' });
        if (r.status === 429) {
          ipHit429 = true;
          ipRes = r;
          break;
        }
        assert.equal(r.status, 400);
      }
      assert.ok(ipHit429, 'per-IP write rate limit must trigger 429 across rotating devices');
      assert.equal(ipRes.json.detail, 'Too many saves right now. Try again in a moment.');
      assert.ok(Number(ipRes.headers.get('retry-after')) >= 1);
    }
  }

  console.log('cloud worker tests OK');
} finally {
  // Best-effort cleanup of any tracked saves (ignoring 404 already-deleted)
  for (const item of created) {
    try {
      await req(`/api/saves/${item.id}`, { method: 'DELETE', device: item.deviceKey });
    } catch {
      /* ignore */
    }
  }
}
