// Unit tests for retry-backed asset/module loaders and mandatory-asset gate (js/drive/perf/loaders.js).
// Run: node tests/loader-retry.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

// Mirror index.html importmap for 'three/addons/*' under plain Node.
const hookSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('three/addons/')) {
    return nextResolve('three/examples/jsm/' + specifier.slice('three/addons/'.length), context);
  }
  return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hookSource));

const loaders = await import('../js/drive/perf/loaders.js');

const {
  RETRY_BACKOFF_MS,
  isRetryableStatus,
  computeAttemptTimeoutMs,
  fetchWithRetry,
  fetchBinaryCached,
  loadTextureAsync,
  importWithRetry,
  MANDATORY_ASSETS,
  getMandatoryAssets,
  requireAssets,
  isAssetLoaded,
  getMissingMandatoryAssets,
  clearLoaderCaches,
  getLoaderCacheStats,
} = loaders;

function okBufResponse(bytes, status = 200) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map([['content-length', String(buf.byteLength)], ['content-type', 'application/octet-stream']]),
    async arrayBuffer() { return buf.slice(0); },
    async blob() { return new Blob([buf.slice(0)], { type: 'image/png' }); },
    async text() { return new TextDecoder().decode(buf); },
  };
}

function statusResponse(status) {
  return {
    ok: false,
    status,
    headers: new Map(),
    async arrayBuffer() { return new ArrayBuffer(0); },
    async blob() { return new Blob([]); },
    async text() { return ''; },
  };
}

let passed = 0;
async function test(name, fn) {
  clearLoaderCaches();
  await fn();
  passed++;
  console.log('PASS', name);
}

await test('status classification and size-scaled per-attempt timeout', async () => {
  assert.equal(isRetryableStatus(500), true);
  assert.equal(isRetryableStatus(502), true);
  assert.equal(isRetryableStatus(503), true);
  assert.equal(isRetryableStatus(504), true);
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(408), true);
  assert.equal(isRetryableStatus(404), false);
  assert.equal(isRetryableStatus(403), false);
  assert.equal(isRetryableStatus(400), false);

  assert.deepEqual([...RETRY_BACKOFF_MS], [400, 1200, 3000]);

  const tSmall = computeAttemptTimeoutMs(0, 0);
  const t1MiB = computeAttemptTimeoutMs(1048576, 0);
  const t4MiB = computeAttemptTimeoutMs(4 * 1048576, 0);
  const tRetry = computeAttemptTimeoutMs(4 * 1048576, 2);
  assert.ok(tSmall >= 10000);
  assert.ok(t1MiB > tSmall, `expected 1 MiB timeout (${t1MiB}) > small (${tSmall})`);
  assert.ok(t4MiB > t1MiB, `expected 4 MiB timeout (${t4MiB}) > 1 MiB (${t1MiB})`);
  assert.ok(tRetry > t4MiB, `expected retry timeout (${tRetry}) > initial (${t4MiB})`);
});

await test('fake fetch fails twice (network error + 503) then succeeds on 3rd attempt with backoff', async () => {
  let calls = 0;
  const sleeps = [];
  const caches = [];
  const fakeFetch = async (_u, init) => {
    calls++;
    caches.push(init && init.cache);
    if (calls === 1) throw new TypeError('Failed to fetch');
    if (calls === 2) return statusResponse(503);
    return okBufResponse([1, 2, 3, 4]);
  };
  const buf = await fetchWithRetry('http://test/assets/models/parts/car_body.glb', {
    responseType: 'arraybuffer',
    fetchImpl: fakeFetch,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5, // midpoint -> exact base backoff
  });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [400, 1200]);
  assert.deepEqual(caches, [undefined, 'no-store', 'no-store']);
  assert.deepEqual([...new Uint8Array(buf)], [1, 2, 3, 4]);
});

await test('retries 429 and 408 across all 4 attempts with jitter bounds', async () => {
  let calls = 0;
  const sleeps = [];
  const fakeFetch = async () => {
    calls++;
    if (calls === 1) return statusResponse(429);
    if (calls === 2) return statusResponse(408);
    if (calls === 3) return statusResponse(502);
    return okBufResponse([9, 8, 7]);
  };
  const buf = await fetchWithRetry('http://test/assets/models/parts/safetycar.glb', {
    responseType: 'arraybuffer',
    fetchImpl: fakeFetch,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 1.0, // +20% jitter ceiling
  });
  assert.equal(calls, 4);
  assert.deepEqual(sleeps, [480, 1440, 3600]);
  assert.deepEqual([...new Uint8Array(buf)], [9, 8, 7]);
});

await test('HTTP 404 is never retried and rejects immediately', async () => {
  let calls = 0;
  const sleeps = [];
  const fakeFetch = async () => {
    calls++;
    return statusResponse(404);
  };
  await assert.rejects(
    () => fetchWithRetry('http://test/assets/models/parts/missing.glb', {
      responseType: 'arraybuffer',
      fetchImpl: fakeFetch,
      sleep: async (ms) => { sleeps.push(ms); },
    }),
    (err) => {
      assert.equal(err.status, 404);
      assert.equal(err.attempts, 1);
      assert.equal(err.retryable, false);
      assert.match(err.message, /HTTP 404/);
      return true;
    }
  );
  assert.equal(calls, 1);
  assert.equal(sleeps.length, 0);
});

await test('per-attempt timeout aborts hung fetch, retries, and succeeds', async () => {
  let calls = 0;
  const fakeFetch = (_url, init) => new Promise((resolve, reject) => {
    calls++;
    if (calls === 1) {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      return; // hang forever until timeout aborts
    }
    resolve(okBufResponse([42, 43]));
  });
  const buf = await fetchWithRetry('http://test/assets/models/parts/cockpit.glb', {
    responseType: 'arraybuffer',
    timeoutMs: 35,
    backoffMs: [5, 5, 5],
    jitter: 0,
    fetchImpl: fakeFetch,
  });
  assert.equal(calls, 2);
  assert.deepEqual([...new Uint8Array(buf)], [42, 43]);
});

await test('persistent timeout exhausts 4 attempts and rejects with timeout detail', async () => {
  let calls = 0;
  const fakeFetch = (_url, init) => new Promise((_resolve, reject) => {
    calls++;
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  await assert.rejects(
    () => fetchWithRetry('http://test/assets/models/parts/driver.glb', {
      responseType: 'arraybuffer',
      timeoutMs: 20,
      backoffMs: [5, 5, 5],
      jitter: 0,
      fetchImpl: fakeFetch,
    }),
    (err) => {
      assert.equal(err.attempts, 4);
      assert.match(err.message, /timeout/i);
      return true;
    }
  );
  assert.equal(calls, 4);
});

await test('fetchChunked retries only the 502 chunk part, not sibling parts', async () => {
  const manifest = new Map([
    ['assets/models/parts/fake_big.glb', { size: 10, parts: [4, 4, 2] }],
  ]);
  const counts = new Map();
  const partData = {
    '.p00.bin': new Uint8Array([10, 11, 12, 13]),
    '.p01.bin': new Uint8Array([20, 21, 22, 23]),
    '.p02.bin': new Uint8Array([30, 31]),
  };
  const fakeFetch = async (url) => {
    const suffix = Object.keys(partData).find((s) => url.endsWith(s));
    const n = (counts.get(suffix) || 0) + 1;
    counts.set(suffix, n);
    // Fail part 1 with HTTP 502 on attempt 1, then succeed on attempt 2
    if (suffix === '.p01.bin' && n === 1) return statusResponse(502);
    return okBufResponse(partData[suffix]);
  };
  const buf = await fetchBinaryCached('http://test/assets/models/parts/fake_big.glb', {
    chunkedManifest: manifest,
    fetchImpl: fakeFetch,
    sleep: async () => {},
  });
  assert.deepEqual([...new Uint8Array(buf)], [10, 11, 12, 13, 20, 21, 22, 23, 30, 31]);
  assert.equal(counts.get('.p00.bin'), 1, 'part 0 must be fetched only once');
  assert.equal(counts.get('.p01.bin'), 2, 'part 1 must retry once after 502');
  assert.equal(counts.get('.p02.bin'), 1, 'part 2 must be fetched only once');
});

await test('fetchChunked retries a truncated part response and verifies exact byte length', async () => {
  const manifest = new Map([
    ['assets/models/parts/fake_trunc.glb', { size: 6, parts: [3, 3] }],
  ]);
  const counts = new Map();
  const fakeFetch = async (url) => {
    const key = url.endsWith('.p00.bin') ? 'p0' : 'p1';
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    if (key === 'p1' && n === 1) return okBufResponse([99]); // truncated 1 byte instead of 3
    return okBufResponse(key === 'p0' ? [1, 2, 3] : [4, 5, 6]);
  };
  const buf = await fetchBinaryCached('http://test/assets/models/parts/fake_trunc.glb', {
    chunkedManifest: manifest,
    fetchImpl: fakeFetch,
    sleep: async () => {},
  });
  assert.deepEqual([...new Uint8Array(buf)], [1, 2, 3, 4, 5, 6]);
  assert.equal(counts.get('p0'), 1);
  assert.equal(counts.get('p1'), 2);
});

await test('cache stays clean after binary fetch failure so a later retry succeeds', async () => {
  let phase = 'fail';
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    if (phase === 'fail') return statusResponse(502);
    return okBufResponse([7, 7, 7]);
  };
  const url = 'http://test/assets/models/parts/steering_wheel.glb';
  await assert.rejects(() => fetchBinaryCached(url, { fetchImpl: fakeFetch, sleep: async () => {} }));
  assert.equal(calls, 4);
  assert.equal(getLoaderCacheStats().glbCached, 0, 'failed binary promise must be evicted from cache');
  assert.equal(isAssetLoaded(url), false);

  phase = 'ok';
  const buf = await fetchBinaryCached(url, { fetchImpl: fakeFetch, sleep: async () => {} });
  assert.equal(calls, 5);
  assert.deepEqual([...new Uint8Array(buf)], [7, 7, 7]);
  assert.equal(getLoaderCacheStats().glbCached, 1);
  assert.equal(isAssetLoaded(url), true);

  // Subsequent call hits memory cache without calling fetch
  const buf2 = await fetchBinaryCached(url, { fetchImpl: fakeFetch, sleep: async () => {} });
  assert.equal(calls, 5);
  assert.strictEqual(buf2, buf);
});

await test('texture fetch retries transient 502 and leaves cache clean on persistent failure', async () => {
  let phase = 'fail';
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    if (phase === 'fail') return statusResponse(502);
    if (calls === 5) return statusResponse(503); // one transient fail on second round
    return okBufResponse([137, 80, 78, 71]);
  };
  const url = 'http://test/assets/textures/road/concrete_albedo.jpg';
  await assert.rejects(() => loadTextureAsync(url, {
    tryKtx2: false,
    fetchImpl: fakeFetch,
    sleep: async () => {},
  }));
  assert.equal(calls, 4);
  assert.equal(getLoaderCacheStats().texCached, 0, 'failed texture promise must be evicted from cache');

  phase = 'recover';
  const tex = await loadTextureAsync(url, {
    tryKtx2: false,
    fetchImpl: fakeFetch,
    sleep: async () => {},
  });
  assert.ok(tex && tex.isTexture);
  assert.equal(calls, 6);
  assert.equal(getLoaderCacheStats().texCached, 1);
  assert.equal(isAssetLoaded(url), true);
});

await test('importWithRetry appends cache-busting query on retries, caches on success, and cleans cache on failure', async () => {
  const seenUrls = [];
  const sleeps = [];
  let shouldFailCount = 2;
  const fakeImporter = async (u) => {
    seenUrls.push(u);
    if (shouldFailCount > 0) {
      shouldFailCount--;
      throw new TypeError('Failed to fetch dynamically imported module: ' + u);
    }
    return { ok: true, loadedFrom: u };
  };
  const mod = await importWithRetry('./cockpit/driver.js', 'http://test/js/drive/view.js', {
    importer: fakeImporter,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
  });
  assert.equal(mod.ok, true);
  assert.equal(seenUrls.length, 3);
  assert.equal(seenUrls[0], 'http://test/js/drive/cockpit/driver.js');
  assert.equal(seenUrls[1], 'http://test/js/drive/cockpit/driver.js');
  assert.match(seenUrls[2], /^http:\/\/test\/js\/drive\/cockpit\/driver\.js\?_r=2_/);
  assert.notEqual(seenUrls[1], seenUrls[2]);
  assert.deepEqual(sleeps, [400, 1200]);

  // Cached hit reuses module without calling importer again
  const mod2 = await importWithRetry('./cockpit/driver.js', 'http://test/js/drive/view.js', { importer: fakeImporter });
  assert.strictEqual(mod2, mod);
  assert.equal(seenUrls.length, 3);

  // Persistent failure evicts from module cache so later retry succeeds
  let failAll = true;
  let attempts = 0;
  const failingImporter = async (u) => {
    attempts++;
    if (failAll) throw new TypeError('Failed to fetch dynamically imported module: ' + u);
    return { recovered: true };
  };
  await assert.rejects(
    () => importWithRetry('./world/props.js', 'http://test/js/drive/view.js', {
      importer: failingImporter,
      sleep: async () => {},
    }),
    /Download failed:/
  );
  assert.equal(attempts, 4);
  failAll = false;
  const recovered = await importWithRetry('./world/props.js', 'http://test/js/drive/view.js', {
    importer: failingImporter,
    sleep: async () => {},
  });
  assert.equal(recovered.recovered, true);
  assert.equal(attempts, 5);

  // SyntaxError is not retried
  let syntaxCalls = 0;
  await assert.rejects(
    () => importWithRetry('./broken.js', 'http://test/js/drive/view.js', {
      importer: async () => { syntaxCalls++; throw new SyntaxError('Unexpected token'); },
      sleep: async () => {},
    }),
    /Download failed:/
  );
  assert.equal(syntaxCalls, 1);
});

await test('requireAssets gates mandatory list, reports readable failure, and Retry re-fetches only failed item', async () => {
  // Verify presets contain every required asset family
  for (const mode of ['watch', 'drive']) {
    const urls = getMandatoryAssets(mode).map((a) => a.url);
    for (const req of [
      'assets/models/parts/car_body.glb',
      'assets/models/parts/car_wheels.glb',
      'assets/models/parts/cockpit.glb',
      'assets/models/parts/steering_wheel.glb',
      'assets/models/parts/driver_body.glb',
      'assets/models/parts/driver.glb',
      'assets/models/parts/driver_lod1.glb',
      'assets/models/parts/safetycar.glb',
      'js/drive/world/props.js',
    ]) {
      assert.ok(urls.includes(req), `${mode} preset missing ${req}`);
    }
  }
  assert.ok(MANDATORY_ASSETS.showroom.some((a) => a.url === 'assets/models/parts/driver_body.glb'));

  const list = [
    { url: 'http://test/assets/models/parts/car_body.glb', label: 'car body', kind: 'glb' },
    { url: 'http://test/assets/models/parts/safetycar.glb', label: 'safety car', kind: 'glb' },
  ];
  assert.equal(getMissingMandatoryAssets(list).length, 2);

  const hits = new Map();
  let failSafety = true;
  const fakeFetch = async (url) => {
    hits.set(url, (hits.get(url) || 0) + 1);
    if (failSafety && url.includes('safetycar.glb')) return statusResponse(502);
    return okBufResponse([1, 2, 3, 4]);
  };

  await assert.rejects(
    () => requireAssets(list, { retryOpts: { fetchImpl: fakeFetch, sleep: async () => {} } }),
    (err) => {
      assert.equal(err.message, 'Download failed: safety car');
      assert.equal(err.code, 'ASSET_DOWNLOAD_FAILED');
      assert.equal(err.failed.length, 1);
      assert.equal(err.failed[0].label, 'safety car');
      return true;
    }
  );
  assert.equal(isAssetLoaded(list[0].url), true, 'car body must remain cached');
  assert.equal(isAssetLoaded(list[1].url), false, 'failed safety car must stay uncached');
  assert.equal(getMissingMandatoryAssets(list).length, 1);

  // Retry: only safety car should hit network again
  failSafety = false;
  const res = await requireAssets(list, { retryOpts: { fetchImpl: fakeFetch, sleep: async () => {} } });
  assert.equal(res.ok, true);
  assert.equal(res.count, 2);
  assert.equal(hits.get(list[0].url), 1, 'already-cached car body must not be re-downloaded on Retry');
  assert.equal(hits.get(list[1].url), 5, 'safety car: 4 failed attempts + 1 retry');
  assert.equal(getMissingMandatoryAssets(list).length, 0);
});

console.log(`\nALL ${passed} LOADER-RETRY TESTS PASSED`);
