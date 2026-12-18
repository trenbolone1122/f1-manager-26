// Shared asset loaders for F1 Manager 26 + Drive mode:
// - Unified fetchWithRetry helper (4 attempts, 0.4s / 1.2s / 3s backoff + jitter, size-scaled timeout)
// - Retries network errors, timeouts, and HTTP 5xx / 429 / 408; never retries 404; leaves caches clean on failure
// - Per-part retries in fetchChunked so a single bad chunk retries only that part
// - importWithRetry(specifier, baseUrl) with cache-busting query on retry to bypass negative module-map entries
// - Mandatory-asset gate: requireAssets(listOrPreset) / getMissingMandatoryAssets / isAssetLoaded
// - Single GLTFLoader factory registering MeshoptDecoder and shared KTX2Loader (with retry-backed transcoder init)
// - Cross-session GLB, texture, and module memory caching with real byte/item load progress reporting
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CHUNKED_MANIFEST, chunkPartSuffix } from './chunked-manifest.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from '../../vendor/meshopt/meshopt_decoder.module.js';

const BASIS_TRANSCODER_PATH = new URL('../../vendor/basis/', import.meta.url).href;
const REPO_ROOT_URL = new URL('../../../', import.meta.url).href;
// A new skin palette must never be paired with last release's cached bind
// mesh. Only these coupled assets use the build id; unrelated track downloads
// stay cached. The local source tree has no version directory.
const FIT_REVISION = /\/js-([a-f0-9]{10})\/drive\/perf\//.exec(import.meta.url)?.[1] || '';
export function fittedAssetURL(url, revision = FIT_REVISION) {
  if (!revision || typeof url !== 'string' || !url.startsWith(REPO_ROOT_URL + 'assets/')) return url;
  const asset = normalizeAssetKey(url);
  if (!/^assets\/(?:models\/parts\/(?:mechanic_[a-z]+\.(?:webp|glb)|steering_wheel\.glb)|textures\/controls\/wheel_print(?:_1024)?\.(?:png|ktx2))$/.test(asset)) return url;
  const result = new URL(url);
  result.searchParams.set('fit', revision);
  return result.href;
}

// ---------------------------------------------------------------------------
// Unified retry policy (4 attempts: initial + 0.4s, 1.2s, 3.0s with jitter)
// ---------------------------------------------------------------------------
export const RETRY_BACKOFF_MS = Object.freeze([400, 1200, 3000]);
const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_JITTER = 0.2;
const BASE_TIMEOUT_MS = 12000;
const PER_MIB_TIMEOUT_MS = 8000;
const PER_RETRY_TIMEOUT_STEP_MS = 5000;
const MAX_TIMEOUT_MS = 90000;

let _customFetchImpl = null;
let _retryAttempts = 0;
let _retryRecovered = 0;
let _retryFailures = 0;

/** Optional test hook to override the underlying fetch implementation. Pass null to restore globalThis.fetch. */
export function setFetchImpl(fn) {
  _customFetchImpl = typeof fn === 'function' ? fn : null;
}

function activeFetchImpl(override) {
  if (typeof override === 'function') return override;
  if (_customFetchImpl) return _customFetchImpl;
  return globalThis.fetch;
}

/** True for transient HTTP statuses that should be retried (5xx, 429, 408). False for 404 and other 4xx. */
export function isRetryableStatus(status) {
  const s = Number(status);
  return s === 408 || s === 429 || (s >= 500 && s <= 599);
}

/** Per-attempt timeout that scales with expected file/chunk byte size and retry attempt index. */
export function computeAttemptTimeoutMs(expectedBytes = 0, attempt = 0) {
  const bytes = Math.max(0, Number(expectedBytes) || 0);
  const att = Math.max(0, Number(attempt) || 0);
  const sizeAdd = bytes > 0 ? Math.ceil((bytes / 1048576) * PER_MIB_TIMEOUT_MS) : 0;
  return Math.min(MAX_TIMEOUT_MS, BASE_TIMEOUT_MS + sizeAdd + att * PER_RETRY_TIMEOUT_STEP_MS);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeDelayMs(retryIndex, backoffMs, jitter, random) {
  const list = Array.isArray(backoffMs) && backoffMs.length ? backoffMs : RETRY_BACKOFF_MS;
  const base = list[Math.min(retryIndex, list.length - 1)];
  const j = Math.max(0, Math.min(0.5, Number(jitter) || 0));
  if (j === 0) return Math.max(0, Math.round(base));
  const r = typeof random === 'function' ? random() : Math.random();
  return Math.max(0, Math.round(base * (1 - j + 2 * j * r)));
}

function makeDownloadError(label, detail, extra = {}) {
  const prefix = extra.prefix || 'Download failed';
  const msg = detail ? `${prefix}: ${label} (${detail})` : `${prefix}: ${label}`;
  const err = new Error(msg);
  err.code = extra.code || 'ASSET_DOWNLOAD_FAILED';
  if (extra.status != null) err.status = extra.status;
  if (extra.attempts != null) err.attempts = extra.attempts;
  if (extra.url != null) err.url = extra.url;
  if (extra.retryable != null) err.retryable = extra.retryable;
  if (extra.cause != null) err.cause = extra.cause;
  return err;
}

async function readResponseArrayBuffer(res, onProgress, expectedBytes) {
  const clHeader = res && res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('content-length')
    : null;
  const headerTotal = clHeader && /^\d+$/.test(clHeader) ? Number(clHeader) : 0;
  const total = headerTotal || Math.max(0, Number(expectedBytes) || 0);

  if (onProgress && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength) {
          chunks.push(value);
          loaded += value.byteLength;
          onProgress(loaded, total);
        }
      }
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }
    if (chunks.length === 1 && chunks[0].byteOffset === 0 && chunks[0].byteLength === chunks[0].buffer.byteLength) {
      return chunks[0].buffer;
    }
    const out = new Uint8Array(loaded);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out.buffer;
  }

  const buf = await res.arrayBuffer();
  if (onProgress) onProgress(buf.byteLength, total || buf.byteLength);
  return buf;
}

async function readResponseBlob(res, onProgress, expectedBytes) {
  if (onProgress && res.body && typeof res.body.getReader === 'function') {
    const mime = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || 'application/octet-stream';
    const buf = await readResponseArrayBuffer(res, onProgress, expectedBytes);
    return new Blob([buf], { type: mime });
  }
  const blob = await res.blob();
  if (onProgress) onProgress(blob.size || 0, blob.size || expectedBytes || 0);
  return blob;
}

/**
 * Unified fetch helper with retry + backoff + jitter + size-scaled per-attempt timeout.
 * Retries network errors, per-attempt timeouts, and HTTP 5xx / 429 / 408.
 * Never retries HTTP 404 or other non-retryable 4xx responses, or caller-initiated aborts.
 */
export async function fetchWithRetry(url, opts = {}) {
  const {
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    backoffMs = RETRY_BACKOFF_MS,
    jitter = DEFAULT_JITTER,
    expectedBytes = 0,
    timeoutMs = null,
    label = null,
    errorPrefix = 'Download failed',
    responseType = 'response', // 'response' | 'arraybuffer' | 'blob' | 'text'
    onProgress = null,
    validate = null,
    signal = null,
    fetchImpl = null,
    sleep = defaultSleep,
    random = Math.random,
    fetchInit = null,
  } = opts;

  const doFetch = activeFetchImpl(fetchImpl);
  if (typeof doFetch !== 'function') {
    throw makeDownloadError(label || normalizeAssetKey(String(url)) || String(url), 'fetch unavailable', {
      url: String(url), attempts: 0, retryable: false, prefix: errorPrefix,
    });
  }

  const cleanLabel = label || normalizeAssetKey(String(url)) || String(url);
  const attemptsTotal = Math.max(1, Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS);
  let lastErr = null;

  for (let attempt = 0; attempt < attemptsTotal; attempt++) {
    if (signal && signal.aborted) {
      throw makeDownloadError(cleanLabel, 'aborted', { url: String(url), attempts: attempt, retryable: false, prefix: errorPrefix });
    }
    if (attempt > 0) {
      _retryAttempts++;
      const delay = computeDelayMs(attempt - 1, backoffMs, jitter, random);
      if (delay > 0) await sleep(delay);
      if (signal && signal.aborted) {
        throw makeDownloadError(cleanLabel, 'aborted', { url: String(url), attempts: attempt, retryable: false, prefix: errorPrefix });
      }
    }

    const perAttemptTimeout = timeoutMs != null
      ? Math.max(1, Number(timeoutMs))
      : computeAttemptTimeoutMs(expectedBytes, attempt);

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    let timer = null;
    const onExternalAbort = () => { if (ctrl) ctrl.abort(); };

    if (ctrl) {
      if (signal) {
        if (signal.aborted) {
          throw makeDownloadError(cleanLabel, 'aborted', { url: String(url), attempts: attempt, retryable: false, prefix: errorPrefix });
        }
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
      timer = setTimeout(() => {
        timedOut = true;
        try { ctrl.abort(); } catch (_) {}
      }, perAttemptTimeout);
    }

    try {
      const init = fetchInit ? { ...fetchInit } : {};
      if (attempt > 0 && init.cache == null) init.cache = 'no-store';
      if (ctrl) init.signal = ctrl.signal;
      const res = await doFetch(fittedAssetURL(url), init);
      if (!res || typeof res.ok !== 'boolean') {
        throw makeDownloadError(cleanLabel, 'invalid response', {
          url: String(url), attempts: attempt + 1, retryable: true, prefix: errorPrefix,
        });
      }
      if (!res.ok) {
        const status = Number(res.status) || 0;
        const retryable = isRetryableStatus(status);
        throw makeDownloadError(cleanLabel, `HTTP ${status}`, {
          status, url: String(url), attempts: attempt + 1, retryable, prefix: errorPrefix,
        });
      }

      let data = res;
      if (responseType === 'arraybuffer') {
        data = await readResponseArrayBuffer(res, onProgress, expectedBytes);
      } else if (responseType === 'blob') {
        data = await readResponseBlob(res, onProgress, expectedBytes);
      } else if (responseType === 'text') {
        data = await res.text();
        if (onProgress) onProgress(data.length, data.length);
      }

      if (typeof validate === 'function') {
        validate(data, res);
      }

      if (attempt > 0) _retryRecovered++;
      return data;
    } catch (err) {
      if (signal && signal.aborted && !timedOut) {
        throw makeDownloadError(cleanLabel, 'aborted', {
          url: String(url), attempts: attempt + 1, retryable: false, cause: err, prefix: errorPrefix,
        });
      }
      let wrapped;
      if (timedOut) {
        wrapped = makeDownloadError(cleanLabel, `timeout after ${perAttemptTimeout} ms`, {
          url: String(url), attempts: attempt + 1, retryable: true, cause: err, prefix: errorPrefix,
        });
      } else if (err && err.code === 'ASSET_DOWNLOAD_FAILED') {
        wrapped = err;
        wrapped.attempts = attempt + 1;
      } else {
        const detail = (err && err.message) ? err.message : 'network error';
        wrapped = makeDownloadError(cleanLabel, detail, {
          status: err && err.status != null ? err.status : undefined,
          url: String(url),
          attempts: attempt + 1,
          retryable: err && typeof err.retryable === 'boolean' ? err.retryable : true,
          cause: err,
          prefix: errorPrefix,
        });
      }
      lastErr = wrapped;
      if (!wrapped.retryable || attempt + 1 >= attemptsTotal) {
        _retryFailures++;
        throw wrapped;
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }

  _retryFailures++;
  throw lastErr || makeDownloadError(cleanLabel, 'network error', { url: String(url), attempts: attemptsTotal, prefix: errorPrefix });
}

function fetchArrayBufferWithRetry(url, opts = {}) {
  return fetchWithRetry(url, { ...opts, responseType: 'arraybuffer' });
}

function fetchBlobWithRetry(url, opts = {}) {
  return fetchWithRetry(url, { ...opts, responseType: 'blob' });
}

function fetchTextWithRetry(url, opts = {}) {
  return fetchWithRetry(url, { ...opts, responseType: 'text' });
}

// ---------------------------------------------------------------------------
// Dynamic module import with retry + cache-busting query on retry
// ---------------------------------------------------------------------------
const _modCache = new Map(); // resolvedUrl -> Promise<Module>
const _loadedKeys = new Set(); // fulfilled canonical keys/URLs currently in memory
let _importBustCounter = 1;

function resolveModuleSpecifier(specifier, baseUrl) {
  const s = String(specifier || '');
  if (!s) return s;
  if (/^(https?:|file:|data:|blob:)/i.test(s)) return s;
  if (baseUrl) {
    try { return new URL(s, String(baseUrl)).href; } catch (_) {}
  }
  if (/^(assets\/|js\/)/i.test(s)) {
    try { return new URL(s, REPO_ROOT_URL).href; } catch (_) {}
  }
  return s;
}

function withCacheBust(url, attempt) {
  const str = String(url);
  const hashIdx = str.indexOf('#');
  const main = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
  const hash = hashIdx >= 0 ? str.slice(hashIdx) : '';
  const sep = main.includes('?') ? '&' : '?';
  const token = `${attempt}_${Date.now()}_${_importBustCounter++}`;
  return `${main}${sep}_r=${token}${hash}`;
}

function isRetryableImportError(err) {
  if (!err) return true;
  if (err instanceof SyntaxError) return false;
  if (err.status != null && !isRetryableStatus(err.status)) return false;
  if (err.retryable === false) return false;
  return true;
}

/**
 * Dynamic ES module import with retry + backoff + cache-busting query on retries.
 * Some browsers remember a failed module fetch under its original URL, so after one plain retry
 * later attempts append `?_r=...` (or `&_r=...`) to force a fresh network fetch.
 *
 * Call pattern from any module:
 *   importWithRetry('./foo.js', import.meta.url)
 *   // or:
 *   importWithRetry(new URL('./foo.js', import.meta.url).href)
 */
export function importWithRetry(specifier, baseOrOpts = null, maybeOpts = null) {
  let baseUrl = null;
  let opts = {};
  if (typeof baseOrOpts === 'string') {
    baseUrl = baseOrOpts;
    opts = maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {};
  } else if (baseOrOpts && typeof baseOrOpts === 'object') {
    opts = baseOrOpts;
    baseUrl = opts.base || null;
  }

  const resolvedUrl = resolveModuleSpecifier(specifier, baseUrl);
  const {
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    backoffMs = RETRY_BACKOFF_MS,
    jitter = DEFAULT_JITTER,
    label = null,
    cache = true,
    importer = null,
    sleep = defaultSleep,
    random = Math.random,
  } = opts;

  if (cache && _modCache.has(resolvedUrl)) return _modCache.get(resolvedUrl);

  const doImport = typeof importer === 'function' ? importer : (u) => import(u);
  const cleanLabel = label || normalizeAssetKey(resolvedUrl) || resolvedUrl;
  const attemptsTotal = Math.max(1, Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS);

  const prom = (async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < attemptsTotal; attempt++) {
      if (attempt > 0) {
        _retryAttempts++;
        const delay = computeDelayMs(attempt - 1, backoffMs, jitter, random);
        if (delay > 0) await sleep(delay);
      }
      // The first retry reuses the address so the page keeps one copy of the module; later retries add a query.
      const targetUrl = attempt <= 1 ? resolvedUrl : withCacheBust(resolvedUrl, attempt);
      try {
        const mod = await doImport(targetUrl);
        if (attempt > 0) _retryRecovered++;
        _loadedKeys.add(resolvedUrl);
        const norm = normalizeAssetKey(resolvedUrl);
        if (norm) _loadedKeys.add(norm);
        return mod;
      } catch (err) {
        lastErr = err;
        if (!isRetryableImportError(err) || attempt + 1 >= attemptsTotal) {
          _retryFailures++;
          const detail = (err && err.message) ? err.message : 'module load error';
          throw makeDownloadError(cleanLabel, detail, {
            status: err && err.status != null ? err.status : undefined,
            url: resolvedUrl,
            attempts: attempt + 1,
            retryable: isRetryableImportError(err),
            cause: err,
          });
        }
      }
    }
    _retryFailures++;
    throw makeDownloadError(cleanLabel, (lastErr && lastErr.message) || 'module load error', {
      url: resolvedUrl, attempts: attemptsTotal, cause: lastErr,
    });
  })().catch((err) => {
    if (cache && _modCache.get(resolvedUrl) === prom) _modCache.delete(resolvedUrl);
    throw err;
  });

  if (cache) _modCache.set(resolvedUrl, prom);
  return prom;
}

// Relative asset paths (under assets/) that have pre-encoded .ktx2 siblings with mipmaps.
// Populated by tools/encode_ktx2.mjs; files absent from this set load their PNG/JPG directly
// without probing or triggering 404 console errors.
export const KTX2_MANIFEST = new Set([
  // road/* (flipY=true baked into KTX2)
  'assets/textures/road/asphalt_albedo.jpg',
  'assets/textures/road/asphalt_alt_albedo.jpg',
  'assets/textures/road/asphalt_normal.png',
  'assets/textures/road/asphalt_roughness.png',
  'assets/textures/road/concrete_normal.png',
  'assets/textures/road/concrete_roughness.png',
  'assets/textures/road/cracks_seams.png',
  'assets/textures/road/grass_albedo.jpg',
  'assets/textures/road/gravel_albedo.jpg',
  'assets/textures/road/kerb_normal.png',
  'assets/textures/road/kerb_roughness.png',
  'assets/textures/road/macro_variation.png',
  'assets/textures/road/paint_albedo.jpg',
  'assets/textures/road/paint_normal.png',
  'assets/textures/road/paint_roughness.png',
  'assets/textures/road/puddle_mask.png',
  'assets/textures/road/rubber_marks.png',
  // car/* (glTF flipY=false)
  'assets/textures/car/aero_ao.png',
  'assets/textures/car/brake_disc_albedo.png',
  'assets/textures/car/brake_disc_normal.png',
  'assets/textures/car/brake_disc_rough.png',
  'assets/textures/car/tyre_albedo.png',
  'assets/textures/car/tyre_band.png',
  'assets/textures/car/tyre_inter_normal.png',
  'assets/textures/car/tyre_normal.png',
  'assets/textures/car/tyre_rough.png',
  'assets/textures/car/tyre_wet_normal.png',
  'assets/textures/car/wheel_normal.png',
  'assets/textures/car/wheel_rough.png',
  // controls/* (glTF flipY=false)
  'assets/textures/controls/cockpit_print.png',
  'assets/textures/controls/cockpit_print_1024.png',
  'assets/textures/controls/tub_print.png',
  'assets/textures/controls/wheel_print.png',
  'assets/textures/controls/wheel_print_1024.png',
  // look/* (flipY=true baked into KTX2)
  'assets/textures/look/flake_normal.png',
  'assets/textures/look/gold_foil_normal.png',
  'assets/textures/look/lens_dirt.png',
  'assets/textures/look/orange_peel_normal.png',
  'assets/textures/look/rain_beads_normal.png',
  'assets/textures/look/tyre_inter_normal.png',
  'assets/textures/look/tyre_slick_normal.png',
  'assets/textures/look/tyre_wet_normal.png',
  // pitgarage/* (glTF flipY=false)
  'assets/textures/pitgarage/garage_albedo.png',
  'assets/textures/pitgarage/garage_normal.png',
  'assets/textures/pitgarage/garage_orm.png',
  'assets/textures/pitgarage/garage_emissive.png',
]);

// Canonical URL for the rigged driver body GLB. Callers pass this to loadGLB(), which
// transparently upgrades to driver_body.opt.glb via GLB_TWIN_MANIFEST and falls back to
// driver_body.glb automatically when KTX2 is disabled or unavailable.
export const DRIVER_BODY_URL = new URL('../../../assets/models/parts/driver_body.glb', import.meta.url).href;

// GLBs that have a lossless-geometry + KTX2/UASTC twin under a separate filename so the
// original file stays byte-identical on disk as the automatic fallback when KTX2 is unavailable.
export const GLB_TWIN_MANIFEST = new Map([
  ['assets/models/parts/driver_body.glb', 'assets/models/parts/driver_body.opt.glb'],
]);

let _ktx2Loader = null;
let _ktx2Supported = false;
let _ktx2Broken = false;
let _ktx2FallbackCount = 0;
let _ktx2SuccessCount = 0;
let _glbTwinSuccessCount = 0;
let _glbTwinFallbackCount = 0;
let _probeRenderer = null;
let _defaultMaxTextureSize = 0;

export function setMaxTextureSize(maxDim) {
  const n = Number(maxDim) || 0;
  _defaultMaxTextureSize = n > 0 ? (n | 0) : 0;
  return _defaultMaxTextureSize;
}

export function getMaxTextureSize() {
  return _defaultMaxTextureSize;
}

const _glbBufCache = new Map();    // normalizedUrl -> Promise<ArrayBuffer>
const _texMasterCache = new Map(); // cacheKey -> Promise<THREE.Texture>

/** Clears cached binaries, textures, and/or modules (primarily for tests or explicit recovery). */
export function clearLoaderCaches({ clearModels = true, clearTextures = true, clearModules = true } = {}) {
  if (clearModels) _glbBufCache.clear();
  if (clearTextures) _texMasterCache.clear();
  if (clearModules) _modCache.clear();
  if (clearModels && clearTextures && clearModules) {
    _loadedKeys.clear();
    _sessionPrefetchStarted = false;
  }
}

// ---------------------------------------------------------------------------
// Load progress tracking (consumed by session loading card)
// ---------------------------------------------------------------------------
let _progressListener = null;
let _phaseLabel = 'Loading assets';
let _nextItemId = 1;
let _totalBytesDownloaded = 0;
const _activeItems = new Map(); // id -> { loaded, total, done, label }

function emitProgress() {
  if (!_progressListener) return;
  try {
    _progressListener(getAssetLoadState());
  } catch (_) {}
}

export function computeLoadProgress(items) {
  let totalItems = 0;
  let doneItems = 0;
  let loadedBytes = 0;
  let knownTotalBytes = 0;
  let allHaveBytes = true;
  for (const it of items) {
    totalItems++;
    if (it.done) doneItems++;
    const lb = Math.max(0, Number(it.loaded) || 0);
    const tb = Math.max(0, Number(it.total) || 0);
    loadedBytes += lb;
    if (tb > 0) knownTotalBytes += Math.max(tb, lb);
    else if (!it.done) allHaveBytes = false;
  }
  if (totalItems === 0) {
    return { loadedItems: 0, totalItems: 0, loadedBytes: 0, totalBytes: 0, pct: 0 };
  }
  const itemRatio = doneItems / totalItems;
  let pct;
  if (knownTotalBytes > 0 && allHaveBytes) {
    pct = Math.min(1, loadedBytes / knownTotalBytes);
  } else if (knownTotalBytes > 0) {
    const byteRatio = Math.min(1, loadedBytes / Math.max(knownTotalBytes, loadedBytes));
    pct = 0.5 * itemRatio + 0.5 * byteRatio;
  } else {
    pct = itemRatio;
  }
  return {
    loadedItems: doneItems,
    totalItems,
    loadedBytes,
    totalBytes: knownTotalBytes,
    pct: Math.max(0, Math.min(1, pct)),
  };
}

export function beginAssetLoad(phaseLabel = 'Loading assets') {
  _phaseLabel = phaseLabel;
  _activeItems.clear();
  emitProgress();
}

export function setAssetLoadPhase(phaseLabel) {
  _phaseLabel = phaseLabel || _phaseLabel;
  emitProgress();
}

export function setAssetProgressListener(fn) {
  _progressListener = typeof fn === 'function' ? fn : null;
  if (_progressListener) emitProgress();
}

export function getAssetLoadState() {
  const s = computeLoadProgress(_activeItems.values());
  return { phase: _phaseLabel, ...s };
}

function trackStart(label) {
  const id = _nextItemId++;
  _activeItems.set(id, { loaded: 0, total: 0, done: false, label: label || '' });
  emitProgress();
  return id;
}

function trackProgress(id, loaded, total) {
  const it = _activeItems.get(id);
  if (!it) return;
  const prev = it.loaded;
  it.loaded = Math.max(prev, Number(loaded) || 0);
  if (Number(total) > 0) it.total = Math.max(it.total, Number(total));
  if (it.loaded > prev) _totalBytesDownloaded += (it.loaded - prev);
  emitProgress();
}

function trackDone(id) {
  const it = _activeItems.get(id);
  if (!it) return;
  if (it.total > it.loaded) {
    _totalBytesDownloaded += (it.total - it.loaded);
    it.loaded = it.total;
  }
  it.done = true;
  emitProgress();
}

function trackFail(id) {
  if (_activeItems.delete(id)) emitProgress();
}

// ---------------------------------------------------------------------------
// Pure URL & mipmap helpers (exported for Node unit tests)
// ---------------------------------------------------------------------------
export function normalizeAssetKey(url) {
  if (typeof url !== 'string') return '';
  const clean = url.split('?')[0].split('#')[0];
  const assetIdx = clean.indexOf('assets/');
  if (assetIdx >= 0) return clean.slice(assetIdx);
  const jsIdx = clean.indexOf('js/');
  if (jsIdx >= 0) return clean.slice(jsIdx);
  return clean.replace(/^\.\//, '');
}

export function ktx2UrlFor(url, manifest = KTX2_MANIFEST) {
  if (typeof url !== 'string') return null;
  const cleanUrl = url.split('?')[0];
  if (/\.ktx2$/i.test(cleanUrl)) return url;
  if (!/\.(png|jpe?g)$/i.test(cleanUrl)) return null;
  const key = normalizeAssetKey(url);
  if (manifest && !manifest.has(key)) return null;
  const qIdx = url.indexOf('?');
  const base = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const tail = qIdx >= 0 ? url.slice(qIdx) : '';
  return base.replace(/\.(png|jpe?g)$/i, '.ktx2') + tail;
}

export function glbTwinUrlFor(url, manifest = GLB_TWIN_MANIFEST) {
  if (typeof url !== 'string') return null;
  const key = normalizeAssetKey(url);
  if (!manifest || !manifest.has(key)) return null;
  const twinRel = manifest.get(key);
  const qIdx = url.indexOf('?');
  const base = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const tail = qIdx >= 0 ? url.slice(qIdx) : '';
  const assetIdx = base.indexOf(key);
  if (assetIdx >= 0) return base.slice(0, assetIdx) + twinRel + tail;
  return twinRel + tail;
}

export function trimCompressedMipmaps(tex, maxDim) {
  if (!tex || !tex.isCompressedTexture || !maxDim || !Array.isArray(tex.mipmaps) || tex.mipmaps.length <= 1) {
    return tex;
  }
  let drop = 0;
  while (drop < tex.mipmaps.length - 1) {
    const m = tex.mipmaps[drop];
    const w = (m && m.width) || 0;
    const h = (m && m.height) || 0;
    if (w <= maxDim && h <= maxDim) break;
    drop++;
  }
  if (drop > 0) {
    tex.mipmaps = tex.mipmaps.slice(drop);
    const top = tex.mipmaps[0];
    if (top) tex.image = { width: top.width, height: top.height };
    tex.needsUpdate = true;
  }
  return tex;
}

function isKtx2DisabledByQuery() {
  try {
    if (typeof location !== 'undefined' && location.search) {
      const p = new URLSearchParams(location.search);
      if (p.get('ktx2') === '0') return true;
    }
  } catch (_) {}
  return false;
}

// ---------------------------------------------------------------------------
// Shared KTX2Loader singleton (with retry-backed transcoder init + fetch)
// ---------------------------------------------------------------------------
function patchKTX2LoaderWithRetry(loader) {
  loader.init = function initWithRetry() {
    if (!this.transcoderPending) {
      const base = this.transcoderPath || BASIS_TRANSCODER_PATH;
      const jsUrl = base + 'basis_transcoder.js';
      const wasmUrl = base + 'basis_transcoder.wasm';
      const p = Promise.all([
        fetchTextWithRetry(jsUrl, { label: 'basis_transcoder.js', expectedBytes: 65536 }),
        fetchArrayBufferWithRetry(wasmUrl, { label: 'basis_transcoder.wasm', expectedBytes: 524288 }),
      ]).then(([jsContent, binaryContent]) => {
        const fn = KTX2Loader.BasisWorker.toString();
        const body = [
          '/* constants */',
          'let _EngineFormat = ' + JSON.stringify(KTX2Loader.EngineFormat),
          'let _TranscoderFormat = ' + JSON.stringify(KTX2Loader.TranscoderFormat),
          'let _BasisFormat = ' + JSON.stringify(KTX2Loader.BasisFormat),
          '/* basis_transcoder.js */',
          jsContent,
          '/* worker */',
          fn.substring(fn.indexOf('{') + 1, fn.lastIndexOf('}')),
        ].join('\n');
        this.workerSourceURL = URL.createObjectURL(new Blob([body]));
        this.transcoderBinary = binaryContent;
        this.workerPool.setWorkerCreator(() => {
          const worker = new Worker(this.workerSourceURL);
          const transcoderBinary = this.transcoderBinary.slice(0);
          worker.postMessage({ type: 'init', config: this.workerConfig, transcoderBinary }, [transcoderBinary]);
          return worker;
        });
      }).catch((err) => {
        // Leave transcoderPending clean so a later retry works.
        if (this.transcoderPending === p) this.transcoderPending = null;
        err._basisInitFailed = true;
        throw err;
      });
      this.transcoderPending = p;
    }
    return this.transcoderPending;
  };

  loader.load = function loadWithRetry(url, onLoad, onProgress, onError) {
    if (this.workerConfig === null) {
      throw new Error('THREE.KTX2Loader: Missing initialization with `.detectSupport( renderer )`.');
    }
    const strUrl = String(url);
    const isInline = /^(blob:|data:)/i.test(strUrl);
    const bufP = isInline
      ? activeFetchImpl()(strUrl).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
      : fetchArrayBufferWithRetry(strUrl, {
          label: normalizeAssetKey(strUrl) || strUrl,
          onProgress: onProgress
            ? (loaded, total) => onProgress({ loaded, total, lengthComputable: total > 0 })
            : null,
        });
    bufP
      .then((buffer) => this._createTexture(buffer))
      .then((texture) => { if (onLoad) onLoad(texture); })
      .catch((err) => { if (onError) onError(err); });
  };
  return loader;
}

export function initKTX2Support(renderer) {
  if (_ktx2Broken || isKtx2DisabledByQuery()) return null;
  if (typeof Worker === 'undefined') return null;
  if (_ktx2Loader && _ktx2Supported) return _ktx2Loader;
  if (!renderer) return _ktx2Loader;
  try {
    if (!_ktx2Loader) {
      _ktx2Loader = patchKTX2LoaderWithRetry(new KTX2Loader());
      _ktx2Loader.setTranscoderPath(BASIS_TRANSCODER_PATH);
      const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
      _ktx2Loader.setWorkerLimit(Math.max(1, Math.min(4, cores)));
    }
    _ktx2Loader.detectSupport(renderer);
    _ktx2Supported = true;
    return _ktx2Loader;
  } catch (_) {
    _ktx2Broken = true;
    return null;
  }
}

export function getKTX2Loader(renderer = null) {
  if (_ktx2Broken || isKtx2DisabledByQuery()) return null;
  if (renderer) return initKTX2Support(renderer);
  if (_ktx2Loader && _ktx2Supported) return _ktx2Loader;
  // Lazy one-time capability probe when called before explicit renderer init
  if (!_probeRenderer && typeof document !== 'undefined') {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (gl) {
        const fakeRenderer = {
          capabilities: { isWebGL2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext },
          extensions: { has: (ext) => !!gl.getExtension(ext) },
        };
        _probeRenderer = fakeRenderer;
        return initKTX2Support(fakeRenderer);
      }
    } catch (_) {}
  }
  return _ktx2Supported ? _ktx2Loader : null;
}

// ---------------------------------------------------------------------------
// GLTF Dequantizer: restores Float32 attributes & original Blender node T/R/S
// ---------------------------------------------------------------------------
const _DEQUANT_ATTRS = ['position', 'normal', 'uv', 'uv1', 'uv2', 'color', 'skinWeight', 'tangent'];

function promoteAttrToFloat32(attr) {
  if (!attr || !attr.count) return attr;
  const isInterleaved = !!attr.isInterleavedBufferAttribute;
  const isF32 = !isInterleaved && attr.array instanceof Float32Array;
  if (isF32 && !attr.normalized) return attr;
  const itemSize = attr.itemSize || 3;
  const count = attr.count;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    const o = i * itemSize;
    out[o] = attr.getX(i);
    if (itemSize > 1) out[o + 1] = attr.getY(i);
    if (itemSize > 2) out[o + 2] = attr.getZ(i);
    if (itemSize > 3) out[o + 3] = attr.getW(i);
  }
  return new THREE.BufferAttribute(out, itemSize, false);
}

/**
 * Promotes any KHR_mesh_quantization integer/normalized attributes back to standard
 * Float32Array BufferAttributes and bakes any quantizer node-scale offset back into
 * geometry using node.userData.__origTRS so downstream code (livery-uv, LOD batching,
 * cockpit rig pivots, BVH) sees exact original local coordinates and transforms.
 */
export function dequantizeScene(root) {
  if (!root || typeof root.traverse !== 'function') return root;
  const _origM = new THREE.Matrix4();
  const _curM = new THREE.Matrix4();
  const _dqM = new THREE.Matrix4();
  const _t = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();

  // Pass 1: promote any non-Float32 geometry attributes to Float32Array
  const promotedGeos = new Set();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes) return;
    const g = obj.geometry;
    if (promotedGeos.has(g)) return;
    promotedGeos.add(g);
    let touched = false;
    for (const name of _DEQUANT_ATTRS) {
      const a = g.attributes[name];
      if (!a) continue;
      const promoted = promoteAttrToFloat32(a);
      if (promoted !== a) {
        g.setAttribute(name, promoted);
        touched = true;
      }
    }
    if (touched) {
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
  });

  // Pass 2: restore original Blender node T/R/S saved by compress_glbs.mjs in __origTRS
  const bakedMeshes = new WeakSet();
  root.traverse((obj) => {
    const orig = obj.userData && obj.userData.__origTRS;
    if (!Array.isArray(orig) || orig.length !== 3) return;
    const [ot, or, os] = orig;
    _t.set(ot[0], ot[1], ot[2]);
    _q.set(or[0], or[1], or[2], or[3]);
    _s.set(os[0], os[1], os[2]);
    _origM.compose(_t, _q, _s);
    _curM.compose(obj.position, obj.quaternion, obj.scale);
    _dqM.copy(_origM).invert().multiply(_curM);

    const targets = [];
    if (obj.isMesh) {
      targets.push(obj);
    } else if (obj.children && obj.children.length) {
      for (const ch of obj.children) {
        if (ch.isMesh) targets.push(ch);
      }
    }
    for (const mesh of targets) {
      if (!mesh.geometry || bakedMeshes.has(mesh)) continue;
      bakedMeshes.add(mesh);
      const g = mesh.geometry.clone();
      g.applyMatrix4(_dqM);
      g.computeBoundingBox();
      g.computeBoundingSphere();
      mesh.geometry = g;
    }
    obj.position.copy(_t);
    obj.quaternion.copy(_q);
    obj.scale.copy(_s);
    obj.updateMatrix();
    delete obj.userData.__origTRS;
  });

  return root;
}

// ---------------------------------------------------------------------------
// Shared GLTFLoader factory (registers MeshoptDecoder + KTX2Loader + retry fetch)
// ---------------------------------------------------------------------------
export function createGLTFLoader(renderer = null) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const ktx2 = getKTX2Loader(renderer);
  if (ktx2) loader.setKTX2Loader(ktx2);
  const origParse = loader.parse.bind(loader);
  loader.parse = function (data, path, onLoad, onError) {
    return origParse(
      data,
      path,
      (gltf) => {
        if (gltf && gltf.scene) dequantizeScene(gltf.scene);
        if (onLoad) onLoad(gltf);
      },
      onError
    );
  };
  loader.load = function loadViaRetry(url, onLoad, onProgress, onError) {
    const fullUrl = (this.path || '') + url;
    fetchBinaryCached(fullUrl, { cache: true })
      .then((buf) => {
        const resourcePath = this.resourcePath || THREE.LoaderUtils.extractUrlBase(String(fullUrl));
        return loader.parseAsync(buf, resourcePath);
      })
      .then((gltf) => { if (onLoad) onLoad(gltf); })
      .catch((err) => { if (onError) onError(err); });
  };
  return loader;
}

/** Manifest entry when the file is hosted as parts (see tools/split_large_assets.mjs), else null. */
export function chunkedEntryFor(url, manifest = CHUNKED_MANIFEST) {
  if (typeof url !== 'string' || !manifest) return null;
  return manifest.get(normalizeAssetKey(url)) || null;
}

/** URLs of the parts of a chunked file, in order. Query string and hash stay on every part. */
export function chunkPartUrls(url, entry) {
  const cut = url.search(/[?#]/);
  const base = cut >= 0 ? url.slice(0, cut) : url;
  const tail = cut >= 0 ? url.slice(cut) : '';
  return entry.parts.map((_, i) => base + chunkPartSuffix(i) + tail);
}

/** Joins part buffers into one ArrayBuffer and checks every length against the manifest. */
export function joinChunkParts(buffers, entry, key = '') {
  if (buffers.length !== entry.parts.length) throw new Error(`Asset download failed: ${key} (${buffers.length}/${entry.parts.length} parts)`);
  const out = new Uint8Array(entry.size);
  let off = 0;
  for (let i = 0; i < buffers.length; i++) {
    const part = buffers[i];
    if (!part || part.byteLength !== entry.parts[i]) throw new Error(`Asset download failed: ${key} (part ${i} is ${part ? part.byteLength : 0} bytes, expected ${entry.parts[i]})`);
    out.set(new Uint8Array(part), off);
    off += part.byteLength;
  }
  if (off !== entry.size) throw new Error(`Asset download failed: ${key} (${off} of ${entry.size} bytes)`);
  return out.buffer;
}

// Files above the hosting single-file limit are served as parts and joined here. Each part
// retries independently through fetchWithRetry so a transient failure on one chunk never
// re-downloads sibling chunks. Joined bytes are identical to the original file.
function fetchChunked(url, entry, key, itemId, retryOpts = {}) {
  const urls = chunkPartUrls(url, entry);
  const partLoaded = new Array(urls.length).fill(0);
  const updateTotalProgress = () => {
    let sum = 0;
    for (let j = 0; j < partLoaded.length; j++) sum += partLoaded[j];
    trackProgress(itemId, sum, entry.size);
  };
  return Promise.all(urls.map((partUrl, i) => {
    const expected = entry.parts[i];
    return fetchArrayBufferWithRetry(partUrl, {
      ...retryOpts,
      expectedBytes: expected,
      label: `${key} (part ${i})`,
      errorPrefix: 'Asset download failed',
      onProgress: (loaded) => {
        partLoaded[i] = Math.min(expected, Math.max(0, loaded));
        updateTotalProgress();
      },
      validate: (buf) => {
        if (!buf || buf.byteLength !== expected) {
          throw makeDownloadError(key, `part ${i} is ${buf ? buf.byteLength : 0} bytes, expected ${expected}`, {
            url: partUrl, retryable: true, prefix: 'Asset download failed',
          });
        }
      },
    }).then((buf) => {
      partLoaded[i] = buf.byteLength;
      updateTotalProgress();
      return buf;
    }, (err) => {
      if (err && /^Asset download failed/.test(err.message)) throw err;
      const reason = err && err.status ? `HTTP ${err.status}` : ((err && err.message) || 'network error');
      throw makeDownloadError(key, `part ${i}, ${reason}`, {
        status: err && err.status,
        attempts: err && err.attempts,
        url: partUrl,
        retryable: err && err.retryable,
        cause: err,
        prefix: 'Asset download failed',
      });
    });
  })).then((buffers) => joinChunkParts(buffers, entry, key));
}

/**
 * Fetches a binary asset (GLB or chunked GLB) with retry + backoff + per-attempt timeout.
 * Replaces FileLoader with fetch() so HTTP status codes are inspected cleanly.
 * Failed promises are evicted from _glbBufCache immediately so a later retry works.
 */
export function fetchBinaryCached(url, opts = {}) {
  const {
    cache = true,
    label = null,
    expectedBytes = 0,
    chunkedManifest = CHUNKED_MANIFEST,
    maxAttempts,
    backoffMs,
    jitter,
    timeoutMs,
    fetchImpl,
    sleep,
    random,
    signal,
  } = opts;
  const key = normalizeAssetKey(url) || String(url);
  if (cache && _glbBufCache.has(key)) return _glbBufCache.get(key);
  const itemId = trackStart(label || key);
  const retryOpts = {};
  if (maxAttempts != null) retryOpts.maxAttempts = maxAttempts;
  if (backoffMs != null) retryOpts.backoffMs = backoffMs;
  if (jitter != null) retryOpts.jitter = jitter;
  if (timeoutMs != null) retryOpts.timeoutMs = timeoutMs;
  if (fetchImpl != null) retryOpts.fetchImpl = fetchImpl;
  if (sleep != null) retryOpts.sleep = sleep;
  if (random != null) retryOpts.random = random;
  if (signal != null) retryOpts.signal = signal;

  const chunked = chunkedEntryFor(url, chunkedManifest);
  const work = chunked
    ? fetchChunked(url, chunked, key, itemId, retryOpts)
    : fetchArrayBufferWithRetry(url, {
        ...retryOpts,
        expectedBytes,
        label: label || key,
        onProgress: (loaded, total) => trackProgress(itemId, loaded, total),
      });

  const prom = work.then((buf) => {
    trackDone(itemId);
    _loadedKeys.add(key);
    return buf;
  }, (err) => {
    trackFail(itemId);
    if (cache && _glbBufCache.get(key) === prom) _glbBufCache.delete(key);
    throw err;
  });

  if (cache) _glbBufCache.set(key, prom);
  return prom;
}

const _MAT_TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'clearcoatNormalMap'];

function trimSceneCompressedMipmaps(root, maxDim) {
  if (!root || !maxDim) return;
  const seen = new Set();
  root.traverse((obj) => {
    if (!obj || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      for (const slot of _MAT_TEX_SLOTS) {
        const tex = m[slot];
        if (tex && tex.isCompressedTexture && !seen.has(tex)) {
          seen.add(tex);
          trimCompressedMipmaps(tex, maxDim);
        }
      }
    }
  });
}

/**
 * Loads a GLB with MeshoptDecoder + KTX2Loader registered.
 * When KTX2 is active and a lossless twin is registered in GLB_TWIN_MANIFEST, loads the twin
 * first and falls back automatically to the untouched original GLB on any failure or ?ktx2=0.
 * Caches the fetched ArrayBuffer across sessions (0 network bytes on reuse) while parsing
 * a fresh scene per call so callers can freely mutate or dispose without corrupting caches.
 */
export async function loadGLB(url, { renderer = null, cache = true, label = null } = {}) {
  const ktx2 = getKTX2Loader(renderer);
  const twinUrl = ktx2 ? glbTwinUrlFor(url) : null;
  if (twinUrl) {
    try {
      const buf = await fetchBinaryCached(twinUrl, { cache, label });
      const loader = createGLTFLoader(renderer);
      const resourcePath = THREE.LoaderUtils.extractUrlBase(String(twinUrl));
      const gltf = await loader.parseAsync(buf, resourcePath);
      if (_defaultMaxTextureSize > 0 && gltf && gltf.scene) {
        trimSceneCompressedMipmaps(gltf.scene, _defaultMaxTextureSize);
      }
      _glbTwinSuccessCount++;
      const origKey = normalizeAssetKey(url);
      if (origKey) _loadedKeys.add(origKey);
      return gltf;
    } catch (_) {
      _glbTwinFallbackCount++;
    }
  }
  const buf = await fetchBinaryCached(url, { cache, label });
  const loader = createGLTFLoader(renderer);
  const resourcePath = THREE.LoaderUtils.extractUrlBase(String(url));
  const gltf = await loader.parseAsync(buf, resourcePath);
  if (_defaultMaxTextureSize > 0 && gltf && gltf.scene) {
    trimSceneCompressedMipmaps(gltf.scene, _defaultMaxTextureSize);
  }
  return gltf;
}

// ---------------------------------------------------------------------------
// Shared Texture loader (KTX2 with mipmaps -> automatic PNG/JPG fallback)
// Both KTX2 and PNG/JPG paths use fetchWithRetry and leave cache clean on error.
// ---------------------------------------------------------------------------
function downsampleImageToCanvas(img, maxDim) {
  if (!img || !maxDim || typeof document === 'undefined') return img;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  // Never downsample N^2 x N color-grading strip LUTs (e.g. 1024x32 lut_broadcast.png)
  if (h > 0 && h <= 64 && w === h * h) return img;
  if (w <= maxDim && h <= maxDim) return img;
  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(4, Math.round(w * scale));
  const nh = Math.max(4, Math.round(h * scale));
  const cv = document.createElement('canvas');
  cv.width = nw;
  cv.height = nh;
  const ctx = cv.getContext('2d');
  if (!ctx) return img;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, nw, nh);
  return cv;
}

function applyTextureOptions(tex, opts) {
  const {
    wrapS = THREE.RepeatWrapping,
    wrapT = THREE.RepeatWrapping,
    srgb = false,
    flipY = true,
    channel = 0,
    anisotropy = 1,
    generateMipmaps = true,
    minFilter = THREE.LinearMipmapLinearFilter,
    magFilter = THREE.LinearFilter,
    maxDim = 0,
  } = opts;

  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.channel = channel;
  tex.anisotropy = Math.max(1, anisotropy | 0);
  tex.magFilter = magFilter;

  const effectiveMaxDim = maxDim > 0
    ? (_defaultMaxTextureSize > 0 ? Math.min(maxDim, _defaultMaxTextureSize) : maxDim)
    : (_defaultMaxTextureSize > 0 && (tex.isCompressedTexture || generateMipmaps) ? _defaultMaxTextureSize : 0);

  if (tex.isCompressedTexture) {
    if (effectiveMaxDim > 0) trimCompressedMipmaps(tex, effectiveMaxDim);
    tex.generateMipmaps = false;
    tex.minFilter = (tex.mipmaps && tex.mipmaps.length > 1) ? minFilter : THREE.LinearFilter;
  } else {
    tex.flipY = flipY;
    if (effectiveMaxDim > 0 && tex.image) {
      const resized = downsampleImageToCanvas(tex.image, effectiveMaxDim);
      if (resized !== tex.image) tex.image = resized;
    }
    tex.generateMipmaps = generateMipmaps;
    tex.minFilter = generateMipmaps ? minFilter : THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  return tex;
}

function cloneMasterTexture(master, opts) {
  let tex;
  if (master.isCompressedTexture) {
    const mips = Array.isArray(master.mipmaps) ? master.mipmaps.slice() : [];
    const w = (master.image && master.image.width) || (mips[0] && mips[0].width) || 1;
    const h = (master.image && master.image.height) || (mips[0] && mips[0].height) || 1;
    tex = new THREE.CompressedTexture(mips, w, h, master.format, master.type, master.mapping);
    tex.flipY = master.flipY;
    // Prevent Material.clone() -> JSON.stringify(userData) from logging Three.js serialization warnings
    tex.toJSON = () => ({ uuid: tex.uuid });
  } else {
    tex = master.clone();
    if (master.image) tex.source = new THREE.Source(master.image);
  }
  return applyTextureOptions(tex, opts);
}

function decodeBlobToImage(blob, label) {
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.resolve({ width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, _blob: blob });
  }
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(makeDownloadError(label, 'image decode failed', { retryable: false }));
    };
    img.src = objUrl;
  });
}

function loadMasterTexture(url, opts = {}) {
  const {
    renderer = null,
    tryKtx2 = true,
    preferKtx2 = true,
    decodeImage = null,
    maxAttempts,
    backoffMs,
    jitter,
    timeoutMs,
    fetchImpl,
    sleep,
    random,
    signal,
  } = opts;
  const useKtx2 = tryKtx2 !== false && preferKtx2 !== false;
  const ktxUrl = useKtx2 ? ktx2UrlFor(url) : null;
  const ktxLoader = ktxUrl ? getKTX2Loader(renderer) : null;
  const normKey = normalizeAssetKey(url) || String(url);
  const cacheKey = `${ktxLoader ? 'ktx2' : 'img'}|${normKey}`;
  if (_texMasterCache.has(cacheKey)) return _texMasterCache.get(cacheKey);

  const retryOpts = {};
  if (maxAttempts != null) retryOpts.maxAttempts = maxAttempts;
  if (backoffMs != null) retryOpts.backoffMs = backoffMs;
  if (jitter != null) retryOpts.jitter = jitter;
  if (timeoutMs != null) retryOpts.timeoutMs = timeoutMs;
  if (fetchImpl != null) retryOpts.fetchImpl = fetchImpl;
  if (sleep != null) retryOpts.sleep = sleep;
  if (random != null) retryOpts.random = random;
  if (signal != null) retryOpts.signal = signal;

  const itemId = trackStart(normKey);
  const loadViaImage = async () => {
    const blob = await fetchBlobWithRetry(url, {
      ...retryOpts,
      label: normKey,
      onProgress: (loaded, total) => trackProgress(itemId, loaded, total),
    });
    const img = typeof decodeImage === 'function'
      ? await decodeImage(blob, normKey)
      : await decodeBlobToImage(blob, normKey);
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    trackDone(itemId);
    _loadedKeys.add(normKey);
    return tex;
  };

  const prom = (async () => {
    if (ktxLoader && ktxUrl && !_ktx2Broken) {
      try {
        const buf = await fetchArrayBufferWithRetry(ktxUrl, {
          ...retryOpts,
          label: normalizeAssetKey(ktxUrl) || normKey,
          onProgress: (loaded, total) => trackProgress(itemId, loaded, total),
        });
        const tex = await ktxLoader._createTexture(buf);
        trackDone(itemId);
        _ktx2SuccessCount++;
        _loadedKeys.add(normKey);
        return tex;
      } catch (err) {
        _ktx2FallbackCount++;
        // Only disable KTX2 globally if Basis transcoder initialization itself failed.
        if (err && err._basisInitFailed && _ktx2SuccessCount === 0 && _ktx2FallbackCount >= 2) {
          _ktx2Broken = true;
        }
      }
    }
    return loadViaImage();
  })().catch((err) => {
    trackFail(itemId);
    if (_texMasterCache.get(cacheKey) === prom) _texMasterCache.delete(cacheKey);
    throw err;
  });

  _texMasterCache.set(cacheKey, prom);
  return prom;
}

/**
 * Loads a texture asynchronously, preferring KTX2 (with prebuilt mipmaps) when available
 * and falling back transparently to PNG/JPG. Both paths use fetchWithRetry.
 */
export async function loadTextureAsync(url, opts = {}) {
  const master = await loadMasterTexture(url, opts);
  return cloneMasterTexture(master, opts);
}

/**
 * Synchronous-placeholder handle + ready promise (matches TextureLoader.load pattern
 * where materials bind a texture immediately and update once decoded).
 */
export function loadTextureDeferred(url, opts = {}) {
  const placeholder = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  placeholder.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  placeholder.needsUpdate = true;
  const ready = loadTextureAsync(url, opts).then((tex) => {
    tex.userData._loaded = true;
    return tex;
  }).catch(() => {
    placeholder.userData._failed = true;
    return placeholder;
  });
  return { placeholder, ready };
}

// ---------------------------------------------------------------------------
// Mandatory-asset manifests and readiness gate
// ---------------------------------------------------------------------------
const CORE_CAR_AND_DRIVER_ASSETS = Object.freeze([
  Object.freeze({ url: 'assets/models/parts/car_body.glb', label: 'car body', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/car_wheels.glb', label: 'car wheels', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/cockpit.glb', label: 'cockpit', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/cockpit_controls.glb', label: 'cockpit controls', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/steering_wheel.glb', label: 'steering wheel', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/driver_body.glb', label: 'driver body', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/driver.glb', label: 'driver gear', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/driver_lod1.glb', label: 'exterior driver', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/f1car_ai_helmet.glb', label: 'driver helmet', kind: 'glb' }),
]);

const RACE_EXTRA_ASSETS = Object.freeze([
  Object.freeze({ url: 'assets/models/parts/car_body_lod1.glb', label: 'car body LOD1', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/car_wheels_lod1.glb', label: 'car wheels LOD1', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/car_body_lod2.glb', label: 'car body LOD2', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/car_wheels_lod2.glb', label: 'car wheels LOD2', kind: 'glb' }),
  Object.freeze({ url: 'assets/models/parts/safetycar.glb', label: 'safety car', kind: 'glb' }),
  Object.freeze({ url: 'js/drive/world/props.js', label: 'track kit', kind: 'module' }),
  Object.freeze({ url: 'js/drive/world/nature.js', label: 'track surroundings', kind: 'module' }),
  Object.freeze({ url: 'js/drive/look/road.js', label: 'track surface', kind: 'module' }),
]);

export const MANDATORY_ASSETS = Object.freeze({
  showroom: CORE_CAR_AND_DRIVER_ASSETS,
  drive: Object.freeze([...CORE_CAR_AND_DRIVER_ASSETS, ...RACE_EXTRA_ASSETS]),
  watch: Object.freeze([...CORE_CAR_AND_DRIVER_ASSETS, ...RACE_EXTRA_ASSETS]),
});

/** Returns the mandatory asset list for 'watch' | 'drive' | 'showroom'. */
export function getMandatoryAssets(mode = 'watch') {
  return MANDATORY_ASSETS[mode] || MANDATORY_ASSETS.watch;
}

function resolveRepoAssetUrl(url) {
  const s = String(url || '');
  if (!s || /^(https?:|file:|data:|blob:)/i.test(s)) return s;
  return new URL(s.replace(/^\.?\//, ''), REPO_ROOT_URL).href;
}

function inferAssetKind(item) {
  if (item && item.kind) return item.kind;
  const url = typeof item === 'string' ? item : (item && item.url) || '';
  const clean = String(url).split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.glb') || clean.endsWith('.gltf')) return 'glb';
  if (/\.(png|jpe?g|ktx2|webp)$/i.test(clean)) return 'texture';
  if (/\.(m?js)$/i.test(clean)) return 'module';
  return 'binary';
}

function normalizeRequirement(raw) {
  if (typeof raw === 'string') {
    const key = normalizeAssetKey(raw) || raw;
    return { url: raw, label: key, kind: inferAssetKind(raw), load: null };
  }
  const url = (raw && raw.url) || '';
  const key = normalizeAssetKey(url) || url;
  return {
    url,
    label: (raw && raw.label) || key || 'asset',
    kind: inferAssetKind(raw),
    load: raw && typeof raw.load === 'function' ? raw.load : null,
  };
}

/** True when the given asset URL/key (or its KTX2 GLB twin) is already loaded and cached in memory. */
export function isAssetLoaded(urlOrKey) {
  const key = normalizeAssetKey(String(urlOrKey || '')) || String(urlOrKey || '');
  if (!key) return false;
  if (_loadedKeys.has(key)) return true;
  const twin = glbTwinUrlFor(key);
  if (twin && _loadedKeys.has(normalizeAssetKey(twin) || twin)) return true;
  return false;
}

/** Returns descriptors for any mandatory assets in the preset or list that are not yet loaded in memory. */
export function getMissingMandatoryAssets(listOrPreset, opts = {}) {
  const items = typeof listOrPreset === 'string'
    ? getMandatoryAssets(listOrPreset)
    : (Array.isArray(listOrPreset) ? listOrPreset : []);
  const missing = [];
  for (const raw of items) {
    const req = normalizeRequirement(raw);
    if (!req.url) continue;
    if (!isAssetLoaded(req.url)) missing.push(req);
  }
  return missing;
}

/**
 * Mandatory-asset gate for watched race, driven race, and showroom sessions.
 * Resolves only when every listed asset is loaded into memory (with full retry + twin fallback).
 * Rejects with a readable Error("Download failed: <what>") and `err.failed = [...]` if any
 * mandatory asset fails after retries. Successful items remain cached so a subsequent Retry
 * only re-downloads what failed.
 */
export async function requireAssets(listOrPreset, opts = {}) {
  const {
    renderer = null,
    onProgress = null,
    retryOpts = null,
  } = opts;

  const items = typeof listOrPreset === 'string'
    ? getMandatoryAssets(listOrPreset)
    : (Array.isArray(listOrPreset) ? listOrPreset : []);

  const reqs = items.map(normalizeRequirement);
  const ktx2 = getKTX2Loader(renderer);
  let doneCount = 0;
  const totalCount = reqs.length;

  const notify = (label) => {
    if (typeof onProgress === 'function') {
      try { onProgress({ loaded: doneCount, total: totalCount, pct: totalCount ? doneCount / totalCount : 1, label }); } catch (_) {}
    }
  };

  const settled = await Promise.allSettled(reqs.map(async (req) => {
    if (req.load) {
      await req.load();
      if (req.url) {
        const k = normalizeAssetKey(req.url) || req.url;
        _loadedKeys.add(k);
      }
      doneCount++;
      notify(req.label);
      return req;
    }

    const fullUrl = resolveRepoAssetUrl(req.url);
    const sharedOpts = retryOpts ? { ...retryOpts } : {};

    if (req.kind === 'glb') {
      const twinUrl = ktx2 ? glbTwinUrlFor(fullUrl) : null;
      if (twinUrl) {
        try {
          await fetchBinaryCached(twinUrl, { ...sharedOpts, cache: true, label: req.label });
          const origKey = normalizeAssetKey(fullUrl);
          if (origKey) _loadedKeys.add(origKey);
          doneCount++;
          notify(req.label);
          return req;
        } catch (_) {
          // Fall back to untouched original GLB (also retried via fetchBinaryCached)
        }
      }
      await fetchBinaryCached(fullUrl, { ...sharedOpts, cache: true, label: req.label });
    } else if (req.kind === 'texture') {
      await loadMasterTexture(fullUrl, { ...sharedOpts, renderer, tryKtx2: true, preferKtx2: true });
    } else if (req.kind === 'module') {
      await importWithRetry(fullUrl, { ...sharedOpts, label: req.label });
    } else {
      await fetchBinaryCached(fullUrl, { ...sharedOpts, cache: true, label: req.label });
    }

    doneCount++;
    notify(req.label);
    return req;
  }));

  const failed = [];
  for (let i = 0; i < settled.length; i++) {
    const s = settled[i];
    if (s.status === 'rejected') {
      const req = reqs[i];
      failed.push({
        label: req.label,
        url: req.url,
        kind: req.kind,
        reason: (s.reason && s.reason.message) || String(s.reason || 'failed'),
      });
    }
  }

  if (failed.length > 0) {
    const summary = failed.map((f) => f.label).join(', ');
    const err = makeDownloadError(summary, null, { code: 'ASSET_DOWNLOAD_FAILED', retryable: true });
    err.failed = failed;
    throw err;
  }

  return { ok: true, count: reqs.length, loaded: reqs.map((r) => r.label) };
}

export const SESSION_PREFETCH_GLBS = [
  'assets/models/parts/car_body.glb',
  'assets/models/parts/car_wheels.glb',
  'assets/models/parts/car_body_lod1.glb',
  'assets/models/parts/car_wheels_lod1.glb',
  'assets/models/parts/car_body_lod2.glb',
  'assets/models/parts/car_wheels_lod2.glb',
  'assets/models/parts/driver_lod1.glb',
  'assets/models/f1car_ai_helmet.glb',
  'assets/models/parts/driver_body.glb',
  'assets/models/parts/driver.glb',
  'assets/models/parts/steering_wheel.glb',
  'assets/models/parts/cockpit.glb',
  'assets/models/parts/cockpit_controls.glb',
  'assets/models/parts/safetycar.glb',
];

export function sessionPrefetchTexturesForQuality(quality = 'high') {
  const isLow = quality === 'low' || quality === 'phone';
  const list = [];
  for (const rel of KTX2_MANIFEST) {
    if (isLow && (rel === 'assets/textures/controls/cockpit_print.png' || rel === 'assets/textures/controls/wheel_print.png')) continue;
    if (!isLow && (rel === 'assets/textures/controls/cockpit_print_1024.png' || rel === 'assets/textures/controls/wheel_print_1024.png')) continue;
    list.push(rel);
  }
  return list;
}

export const SESSION_PREFETCH_EXTRA_TEXTURES = [
  'assets/textures/road/concrete_albedo.jpg',
  'assets/textures/road/kerb_detail_mask.png',
  'assets/textures/look/blue_noise_64.png',
  'assets/textures/look/lut_broadcast.png',
];

const SESSION_PREFETCH_MODULES = [
  '../look/road.js',
  '../look/mirror.js',
  '../world/props.js',
  '../world/nature.js',
  '../look/probe.js',
  '../look/shadows.js',
  '../cockpit/index.js',
  '../cockpit/wheel.js',
  '../cockpit/tub.js',
  '../cockpit/controls.js',
  '../cockpit/driver.js',
  '../../scenery/safetycar.js',
  '../../race/pitcrew.js',
  '../../scenery/pitbrands.js',
  '../../race/pitstop-choreo.js',
];

let _sessionPrefetchStarted = false;
/**
 * Non-blocking session-only asset & module prefetcher. Called ONLY when a live race/drive session
 * starts (never on manager menus) so GLB downloads, KTX2 Web Worker transcodes, and dynamic JS
 * module fetches overlap with synchronous track/livery/scenery construction on the main thread.
 */
export function prefetchSessionAssets(renderer, { quality = 'high' } = {}) {
  if (_sessionPrefetchStarted || typeof document === 'undefined') return;
  _sessionPrefetchStarted = true;
  const ktx2 = getKTX2Loader(renderer);
  for (const rel of SESSION_PREFETCH_GLBS) {
    const abs = new URL('../../../' + rel, import.meta.url).href;
    const target = (ktx2 && glbTwinUrlFor(abs)) || abs;
    fetchBinaryCached(target, { cache: true, label: rel }).catch(() => {});
  }
  for (const rel of sessionPrefetchTexturesForQuality(quality)) {
    const abs = new URL('../../../' + rel, import.meta.url).href;
    loadMasterTexture(abs, { renderer, tryKtx2: true, preferKtx2: true }).catch(() => {});
  }
  for (const rel of SESSION_PREFETCH_EXTRA_TEXTURES) {
    const abs = new URL('../../../' + rel, import.meta.url).href;
    loadMasterTexture(abs, { renderer, tryKtx2: false, preferKtx2: false }).catch(() => {});
  }
  for (const mod of SESSION_PREFETCH_MODULES) {
    importWithRetry(mod, import.meta.url).catch(() => {});
  }
}

export function getLoaderCacheStats() {
  return {
    glbCached: _glbBufCache.size,
    texCached: _texMasterCache.size,
    modCached: _modCache.size,
    loadedKeys: _loadedKeys.size,
    ktx2Active: !!(_ktx2Loader && _ktx2Supported && !_ktx2Broken && !isKtx2DisabledByQuery()),
    ktx2SuccessCount: _ktx2SuccessCount,
    ktx2FallbackCount: _ktx2FallbackCount,
    glbTwinSuccessCount: _glbTwinSuccessCount,
    glbTwinFallbackCount: _glbTwinFallbackCount,
    retryAttempts: _retryAttempts,
    retryRecovered: _retryRecovered,
    retryFailures: _retryFailures,
    totalBytesDownloaded: _totalBytesDownloaded,
  };
}
