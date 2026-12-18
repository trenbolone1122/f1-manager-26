// F1 Manager 26 cloud save API (Cloudflare Worker + D1 metadata + R2 gzipped blobs).
// Mirrors server/api_server.py routes, caps, validation, and error texts without a host proxy.

const MAX_BODY = 2 * 1024 * 1024;
const MAX_DATA = 2 * 1024 * 1024;
const MAX_META = 2048;
const MAX_SAVES = 12;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
const DEVICE_COOKIE = 'fm_device';
const DEVICE_HEADER = 'X-FM-Device';
const DEVICE_RE = /^[A-Za-z0-9]{16,64}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const GAME = 'f1-manager-26';

const WINDOW_MS = 60_000;
const WRITE_LIMIT_DEVICE = 30;
const WRITE_LIMIT_IP = 90;
const LOOKUP_LIMIT_IP = 60;

const DEFAULT_ALLOWED_ORIGINS = 'http://localhost:8000';
const LOCALHOST_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

const enc = new TextEncoder();
const decFatal = new TextDecoder('utf-8', { fatal: true });

class HttpError extends Error {
  constructor(status, detail, headers = null) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.headers = headers;
  }
}

function parseAllowedOrigins(env) {
  const raw = env && typeof env.ALLOWED_ORIGINS === 'string' && env.ALLOWED_ORIGINS.trim()
    ? env.ALLOWED_ORIGINS
    : DEFAULT_ALLOWED_ORIGINS;
  const set = new Set();
  for (const part of raw.split(',')) {
    const o = part.trim().replace(/\/+$/, '');
    if (o && o !== '*' && o !== 'null') set.add(o);
  }
  return set;
}

// Returns { allowed: boolean, allowCredentials: boolean, isOpaque: boolean }.
// Exact configured origins + localhost/127.0.0.1 get credentials; opaque 'null' origin gets CORS without credentials.
export function classifyOrigin(origin, env) {
  if (!origin) return { allowed: false, allowCredentials: false, isOpaque: false };
  if (origin === 'null') return { allowed: true, allowCredentials: false, isOpaque: true };
  if (LOCALHOST_RE.test(origin)) return { allowed: true, allowCredentials: true, isOpaque: false };
  const exact = parseAllowedOrigins(env);
  if (exact.has(origin)) return { allowed: true, allowCredentials: true, isOpaque: false };
  return { allowed: false, allowCredentials: false, isOpaque: false };
}

function corsHeaders(origin, env, preflight = false) {
  const h = new Headers();
  h.set('Vary', 'Origin');
  h.set('Cache-Control', 'no-store');
  h.set('X-Content-Type-Options', 'nosniff');
  const cls = classifyOrigin(origin, env);
  if (cls.allowed) {
    h.set('Access-Control-Allow-Origin', origin);
    if (cls.allowCredentials) h.set('Access-Control-Allow-Credentials', 'true');
    h.set('Access-Control-Expose-Headers', `${DEVICE_HEADER}, Retry-After`);
    if (preflight) {
      h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      h.set('Access-Control-Allow-Headers', `Content-Type, ${DEVICE_HEADER}`);
      h.set('Access-Control-Max-Age', '86400');
    }
  }
  return h;
}

function jsonResponse(data, status, origin, env, identity = null, extraHeaders = null) {
  const h = corsHeaders(origin, env, false);
  h.set('Content-Type', 'application/json; charset=utf-8');
  if (identity) {
    if (identity.deviceKey) h.set(DEVICE_HEADER, identity.deviceKey);
    if (identity.setCookie) h.append('Set-Cookie', identity.setCookie);
  }
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) h.set(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function getCookie(request, name) {
  const raw = request.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function randomHex(byteLen) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function newCode() {
  // Rejection sampling avoids modulo bias across the 31-char alphabet.
  const limit = Math.floor(256 / CODE_ALPHABET.length) * CODE_ALPHABET.length;
  let out = '';
  const buf = new Uint8Array(16);
  while (out.length < 8) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < 8; i++) {
      if (buf[i] < limit) out += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
    }
  }
  return out;
}

function showCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function normalizeName(v) {
  return String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function checkId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'Bad save id.');
  }
  if (!ID_RE.test(id)) throw new HttpError(400, 'Bad save id.');
  return id;
}

function parseGzFlag(url) {
  const v = url.searchParams.get('gz');
  return v !== null && v !== '' && v !== '0' && v !== 'false';
}

function clientIp(request) {
  const cfIp = (request.headers.get('cf-connecting-ip') || '').trim();
  return cfIp ? cfIp.slice(0, 64) : 'unknown';
}

function cookieAttr(key) {
  return `${DEVICE_COOKIE}=${key}; Max-Age=63072000; Path=/; Secure; HttpOnly; SameSite=None; Partitioned`;
}

function resolveIdentity(request, origin, env) {
  const cls = classifyOrigin(origin, env);
  // Opaque 'null' origin (sandboxed preview iframe) may only use the in-memory X-FM-Device key, never cookies.
  const allowCookies = !origin || cls.allowCredentials;
  const rawCookie = allowCookies ? getCookie(request, DEVICE_COOKIE) : null;
  const cookieKey = rawCookie && DEVICE_RE.test(rawCookie) ? rawCookie : null;
  const rawHeader = (request.headers.get(DEVICE_HEADER) || '').trim();
  const headerKey = rawHeader && DEVICE_RE.test(rawHeader) ? rawHeader : null;
  const existing = cookieKey || headerKey;
  if (existing) {
    const setCookie = allowCookies && !cookieKey ? cookieAttr(existing) : null;
    return { deviceKey: existing, fresh: false, setCookie };
  }
  const issued = randomHex(16);
  return {
    deviceKey: issued,
    fresh: true,
    setCookie: allowCookies ? cookieAttr(issued) : null,
  };
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (!b64 || b64.length % 4 !== 0 || !B64_RE.test(b64)) {
    throw new HttpError(400, 'Save data could not be read.');
  }
  let bin;
  try {
    bin = atob(b64);
  } catch {
    throw new HttpError(400, 'Save data could not be read.');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function gzipBytes(raw) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(raw);
      controller.close();
    },
  }).pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function decompressBounded(raw, format) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(raw);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_DATA) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'Save is too large.');
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Save data could not be read.');
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function gunzipB64(b64) {
  const raw = base64ToBytes(b64);
  let format = null;
  if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) format = 'gzip';
  else if (raw.length >= 2 && raw[0] === 0x78) format = 'deflate';
  else throw new HttpError(400, 'Save data could not be read.');

  const out = await decompressBounded(raw, format);
  let text;
  try {
    text = decFatal.decode(out);
  } catch {
    throw new HttpError(400, 'Save data could not be read.');
  }
  return { text, utf8: out, gzRaw: format === 'gzip' ? raw : null };
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, '0');
  return hex;
}

function checkContentLength(request) {
  const cl = request.headers.get('content-length');
  if (cl === null) return;
  const n = Number(cl);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, 'Request body is not JSON.');
  if (n > MAX_BODY) throw new HttpError(413, 'Save is too large.');
}

async function readJsonBody(request) {
  checkContentLength(request);
  if (!request.body) throw new HttpError(400, 'Request body is not JSON.');
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'Save is too large.');
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  let body;
  try {
    body = JSON.parse(decFatal.decode(buf));
  } catch {
    throw new HttpError(400, 'Request body is not JSON.');
  }
  if (!isPlainObject(body)) throw new HttpError(400, 'Request body is not a JSON object.');
  return body;
}

function scheduleRateLimitPrune(env, ctx, windowStart) {
  if (Math.random() >= 0.02) return;
  const cutoff = windowStart - WINDOW_MS;
  const p = env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(cutoff).run().catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
}

const RL_SQL =
  'INSERT INTO rate_limits (k, window_start, count) VALUES (?, ?, 1) ' +
  'ON CONFLICT(k) DO UPDATE SET ' +
  'count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END, ' +
  'window_start = excluded.window_start ' +
  'RETURNING count';

async function enforceWriteRateLimit(env, ctx, deviceKey, ip) {
  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const retryAfter = Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000));
  const [devRes, ipRes] = await env.DB.batch([
    env.DB.prepare(RL_SQL).bind(`w:dev:${deviceKey}`, windowStart),
    env.DB.prepare(RL_SQL).bind(`w:ip:${ip}`, windowStart),
  ]);
  scheduleRateLimitPrune(env, ctx, windowStart);
  const devCount = (devRes.results && devRes.results[0] && devRes.results[0].count) || 0;
  const ipCount = (ipRes.results && ipRes.results[0] && ipRes.results[0].count) || 0;
  if (devCount > WRITE_LIMIT_DEVICE || ipCount > WRITE_LIMIT_IP) {
    throw new HttpError(429, 'Too many saves right now. Try again in a moment.', {
      'Retry-After': String(retryAfter),
    });
  }
}

async function enforceLookupRateLimit(env, ctx, ip) {
  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const retryAfter = Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000));
  const res = await env.DB.prepare(RL_SQL).bind(`r:ip:${ip}`, windowStart).first();
  scheduleRateLimitPrune(env, ctx, windowStart);
  if ((res && res.count) > LOOKUP_LIMIT_IP) {
    throw new HttpError(429, 'Too many requests right now. Try again in a moment.', {
      'Retry-After': String(retryAfter),
    });
  }
}

function parseMeta(metaText) {
  try {
    const m = JSON.parse(metaText || '{}');
    return isPlainObject(m) ? m : {};
  } catch {
    return {};
  }
}

function rowToSummary(row) {
  return {
    id: row.id,
    code: showCode(row.code),
    meta: parseMeta(row.meta),
    updated: row.updated,
  };
}

async function fetchBlobPayload(env, key, gz) {
  const obj = await env.BLOBS.get(key);
  if (!obj) throw new HttpError(404, 'Save not found.');
  const gzBytes = new Uint8Array(await obj.arrayBuffer());
  if (gz) return { gz: bytesToBase64(gzBytes) };
  const raw = await decompressBounded(gzBytes, 'gzip');
  return { data: decFatal.decode(raw) };
}

function deleteR2Keys(env, ctx, keys) {
  const valid = keys.filter(Boolean);
  if (!valid.length) return;
  const p = Promise.all(valid.map((k) => env.BLOBS.delete(k).catch(() => {})));
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
}

async function handleList(env, identity) {
  if (identity.fresh) return [];
  const res = await env.DB.prepare(
    'SELECT id, code, meta, updated FROM saves ' +
      'WHERE owner = COALESCE((SELECT owner FROM devices WHERE device = ?), ?) ' +
      'ORDER BY updated DESC, id'
  )
    .bind(identity.deviceKey, identity.deviceKey)
    .all();
  return (res.results || []).map(rowToSummary);
}

async function handleGetSave(env, identity, saveId, gz) {
  if (identity.fresh) throw new HttpError(404, 'Save not found.');
  const row = await env.DB.prepare(
    'SELECT id, code, meta, data_key, updated FROM saves ' +
      'WHERE owner = COALESCE((SELECT owner FROM devices WHERE device = ?), ?) AND id = ?'
  )
    .bind(identity.deviceKey, identity.deviceKey, saveId)
    .first();
  if (!row) throw new HttpError(404, 'Save not found.');
  const blob = await fetchBlobPayload(env, row.data_key, gz);
  return { ...rowToSummary(row), ...blob };
}

async function handleGetPrev(env, identity, saveId, gz) {
  if (identity.fresh) throw new HttpError(404, 'No previous autosave.');
  const row = await env.DB.prepare(
    'SELECT id, code, prev_key FROM saves ' +
      'WHERE owner = COALESCE((SELECT owner FROM devices WHERE device = ?), ?) AND id = ?'
  )
    .bind(identity.deviceKey, identity.deviceKey, saveId)
    .first();
  if (!row || !row.prev_key) throw new HttpError(404, 'No previous autosave.');
  const blob = await fetchBlobPayload(env, row.prev_key, gz);
  return { id: row.id, code: showCode(row.code), ...blob };
}

async function handlePutSave(env, ctx, identity, saveId, body) {
  let dataText;
  let utf8Bytes;
  let gzRaw = null;

  if ((body.data === undefined || body.data === null) && typeof body.gz === 'string') {
    const unpacked = await gunzipB64(body.gz);
    dataText = unpacked.text;
    utf8Bytes = unpacked.utf8;
    gzRaw = unpacked.gzRaw;
  } else {
    if (typeof body.data !== 'string') {
      throw new HttpError(400, 'Save data is missing or too large.');
    }
    if (body.data.length > MAX_DATA) {
      throw new HttpError(413, 'Save data is missing or too large.');
    }
    utf8Bytes = enc.encode(body.data);
    if (utf8Bytes.byteLength > MAX_DATA) {
      throw new HttpError(413, 'Save data is missing or too large.');
    }
    dataText = body.data;
  }

  let game = null;
  try {
    game = JSON.parse(dataText);
  } catch {
    game = null;
  }
  if (
    !isPlainObject(game) ||
    game.game !== GAME ||
    !isPlainObject(game.manager) ||
    Object.keys(game.manager).length === 0 ||
    !isPlainObject(game.teams) ||
    Object.keys(game.teams).length === 0
  ) {
    throw new HttpError(400, 'That is not an F1 Manager 26 save.');
  }

  const meta = body.meta == null ? {} : body.meta;
  if (!isPlainObject(meta)) throw new HttpError(400, 'Save summary must be an object.');
  const metaText = JSON.stringify(meta);
  if (enc.encode(metaText).byteLength > MAX_META) {
    throw new HttpError(400, 'Save summary is too large.');
  }

  const managerNorm = normalizeName(meta.manager);
  const dataHash = await sha256Hex(utf8Bytes);
  const now = Date.now();

  const devRow = await env.DB.prepare('SELECT owner FROM devices WHERE device = ?')
    .bind(identity.deviceKey)
    .first();
  const owner = devRow ? devRow.owner : identity.deviceKey;

  const [existingRes, countRes] = await env.DB.batch([
    env.DB.prepare('SELECT code, data_key, prev_key, data_hash FROM saves WHERE owner = ? AND id = ?').bind(owner, saveId),
    env.DB.prepare('SELECT COUNT(*) AS n FROM saves WHERE owner = ?').bind(owner),
  ]);
  const existing = existingRes.results && existingRes.results[0];
  const count = (countRes.results && countRes.results[0] && countRes.results[0].n) || 0;

  if (!existing && count >= MAX_SAVES) {
    throw new HttpError(
      409,
      `This browser already has ${MAX_SAVES} saved careers. Delete one on the Load screen, then save again.`
    );
  }

  if (existing && existing.data_hash === dataHash) {
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO devices (device, owner, created) VALUES (?, ?, ?)').bind(
        identity.deviceKey,
        owner,
        now
      ),
      env.DB.prepare(
        'UPDATE saves SET meta = ?, manager_norm = ?, updated = ? WHERE owner = ? AND id = ?'
      ).bind(metaText, managerNorm, now, owner, saveId),
    ]);
    return { id: saveId, code: showCode(existing.code), updated: now };
  }

  const gzToStore = gzRaw || (await gzipBytes(utf8Bytes));
  const blobKey = `blobs/${owner}/${saveId}/${now}-${randomHex(8)}.json.gz`;
  await env.BLOBS.put(blobKey, gzToStore, {
    httpMetadata: { contentType: 'application/gzip' },
  });

  if (existing) {
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO devices (device, owner, created) VALUES (?, ?, ?)').bind(
          identity.deviceKey,
          owner,
          now
        ),
        env.DB.prepare(
          'UPDATE saves SET meta = ?, manager_norm = ?, prev_key = data_key, data_key = ?, data_hash = ?, updated = ? ' +
            'WHERE owner = ? AND id = ?'
        ).bind(metaText, managerNorm, blobKey, dataHash, now, owner, saveId),
      ]);
    } catch (e) {
      deleteR2Keys(env, ctx, [blobKey]);
      throw e;
    }
    if (existing.prev_key && existing.prev_key !== existing.data_key) {
      deleteR2Keys(env, ctx, [existing.prev_key]);
    }
    return { id: saveId, code: showCode(existing.code), updated: now };
  }

  let savedCode = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = newCode();
    try {
      const [, insRes] = await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO devices (device, owner, created) VALUES (?, ?, ?)').bind(
          identity.deviceKey,
          owner,
          now
        ),
        env.DB.prepare(
          'INSERT INTO saves (owner, id, code, manager_norm, meta, data_key, prev_key, data_hash, updated) ' +
            'SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ? WHERE (SELECT COUNT(*) FROM saves WHERE owner = ?) < ?'
        ).bind(owner, saveId, code, managerNorm, metaText, blobKey, dataHash, now, owner, MAX_SAVES),
      ]);
      const changes = (insRes && insRes.meta && insRes.meta.changes) || 0;
      if (changes === 0) {
        deleteR2Keys(env, ctx, [blobKey]);
        throw new HttpError(
          409,
          `This browser already has ${MAX_SAVES} saved careers. Delete one on the Load screen, then save again.`
        );
      }
      savedCode = code;
      break;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      const msg = String((e && e.message) || '');
      if (msg.includes('UNIQUE') && msg.includes('code')) continue;
      deleteR2Keys(env, ctx, [blobKey]);
      throw e;
    }
  }
  if (!savedCode) {
    deleteR2Keys(env, ctx, [blobKey]);
    throw new HttpError(409, 'Could not create a save code. Try again.');
  }
  return { id: saveId, code: showCode(savedCode), updated: now };
}

async function handleDelete(env, ctx, identity, saveId) {
  if (identity.fresh) throw new HttpError(404, 'Save not found.');
  const row = await env.DB.prepare(
    'DELETE FROM saves WHERE owner = COALESCE((SELECT owner FROM devices WHERE device = ?), ?) AND id = ? ' +
      'RETURNING data_key, prev_key'
  )
    .bind(identity.deviceKey, identity.deviceKey, saveId)
    .first();
  if (!row) throw new HttpError(404, 'Save not found.');
  deleteR2Keys(env, ctx, [row.data_key, row.prev_key]);
  return { deleted: saveId };
}

async function handleByCode(env, rawCode, gz) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawCode);
  } catch {
    throw new HttpError(404, 'No save has that code.');
  }
  const c = decoded.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (c.length !== 8) throw new HttpError(404, 'No save has that code.');
  const row = await env.DB.prepare('SELECT id, code, meta, data_key, updated FROM saves WHERE code = ?')
    .bind(c)
    .first();
  if (!row) throw new HttpError(404, 'No save has that code.');
  const blob = await fetchBlobPayload(env, row.data_key, gz);
  return { ...rowToSummary(row), ...blob };
}

async function handleFind(env, managerParam) {
  const name = normalizeName(managerParam);
  if (name.length < 2) throw new HttpError(400, 'Enter the manager name of the career.');
  const res = await env.DB.prepare(
    "SELECT id, code, meta, updated FROM saves WHERE manager_norm = ? AND owner != 'local' ORDER BY updated DESC, id LIMIT 64"
  )
    .bind(name)
    .all();
  const out = [];
  const seen = new Set();
  for (const r of res.results || []) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(rowToSummary(r));
    if (out.length >= 8) break;
  }
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('origin');
    const method = request.method.toUpperCase();
    const originCls = classifyOrigin(origin, env);

    if (method === 'OPTIONS') {
      if (origin && !originCls.allowed) {
        return new Response(null, { status: 403, headers: corsHeaders(null, env, false) });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin, env, true) });
    }

    // Block cross-origin mutating requests from disallowed origins (protects simple text/plain POSTs).
    if (origin && !originCls.allowed && (method === 'POST' || method === 'PUT' || method === 'DELETE')) {
      return jsonResponse({ detail: 'Origin not allowed.' }, 403, null, env);
    }

    let identity = null;
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      if (path === '/api/health') {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        return jsonResponse({ ok: true, game: GAME }, 200, origin, env);
      }

      if (path === '/api/find') {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        await enforceLookupRateLimit(env, ctx, clientIp(request));
        const hits = await handleFind(env, url.searchParams.get('manager') || '');
        return jsonResponse(hits, 200, origin, env);
      }

      const codeMatch = /^\/api\/code\/([^/]+)$/.exec(path);
      if (codeMatch) {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        await enforceLookupRateLimit(env, ctx, clientIp(request));
        const res = await handleByCode(env, codeMatch[1], parseGzFlag(url));
        return jsonResponse(res, 200, origin, env);
      }

      if (path === '/api/saves') {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        identity = resolveIdentity(request, origin, env);
        const list = await handleList(env, identity);
        return jsonResponse(list, 200, origin, env, identity);
      }

      const prevMatch = /^\/api\/saves\/([^/]+)\/prev$/.exec(path);
      if (prevMatch) {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        identity = resolveIdentity(request, origin, env);
        const saveId = checkId(prevMatch[1]);
        const res = await handleGetPrev(env, identity, saveId, parseGzFlag(url));
        return jsonResponse(res, 200, origin, env, identity);
      }

      const delPostMatch = /^\/api\/saves\/([^/]+)\/delete$/.exec(path);
      if (delPostMatch) {
        if (method !== 'POST') throw new HttpError(405, 'Method not allowed.');
        identity = resolveIdentity(request, origin, env);
        const saveId = checkId(delPostMatch[1]);
        await enforceWriteRateLimit(env, ctx, identity.deviceKey, clientIp(request));
        const res = await handleDelete(env, ctx, identity, saveId);
        return jsonResponse(res, 200, origin, env, identity);
      }

      const saveMatch = /^\/api\/saves\/([^/]+)$/.exec(path);
      if (saveMatch) {
        identity = resolveIdentity(request, origin, env);
        const saveId = checkId(saveMatch[1]);
        if (method === 'GET') {
          const res = await handleGetSave(env, identity, saveId, parseGzFlag(url));
          return jsonResponse(res, 200, origin, env, identity);
        }
        if (method === 'PUT' || method === 'POST') {
          checkContentLength(request);
          await enforceWriteRateLimit(env, ctx, identity.deviceKey, clientIp(request));
          const body = await readJsonBody(request);
          const res = await handlePutSave(env, ctx, identity, saveId, body);
          return jsonResponse(res, 200, origin, env, identity);
        }
        if (method === 'DELETE') {
          await enforceWriteRateLimit(env, ctx, identity.deviceKey, clientIp(request));
          const res = await handleDelete(env, ctx, identity, saveId);
          return jsonResponse(res, 200, origin, env, identity);
        }
        throw new HttpError(405, 'Method not allowed.');
      }

      throw new HttpError(404, 'Not found.');
    } catch (e) {
      if (e instanceof HttpError) {
        return jsonResponse({ detail: e.detail }, e.status, origin, env, identity, e.headers);
      }
      return jsonResponse({ detail: 'Internal error.' }, 500, origin, env, identity);
    }
  },
};
