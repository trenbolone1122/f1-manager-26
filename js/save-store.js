// F1 Manager 26 save store: careers are kept in this browser, on this device. Nothing is sent anywhere.
// This is the only file that touches browser storage. Where the page has none (a sandboxed preview frame, private
// modes that refuse it) the same store runs from memory for the life of the tab, and `persistent` says so.
// The calls and their replies have the shape js/cloud.js has always used: list, get, prev, byCode, find, put, del.

const PREFIX = 'f1m26:';
const INDEX_KEY = PREFIX + 'index';
const TRIAL_KEY = PREFIX + 'trial-best';
const GAME = 'f1-manager-26';
export const MAX_SAVES = 12;
const MAX_DATA = 4 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
const CIRCUIT_RE = /^[A-Za-z0-9_-]{2,40}$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export class SaveStoreError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function memoryArea() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
function browserArea() {
  try {
    const s = globalThis.localStorage;   // reading the property throws in a sandboxed frame
    if (!s) return null;
    const k = PREFIX + 'probe'; s.setItem(k, '1'); s.removeItem(k);
    return s;
  } catch (e) { return null; }
}

// ---------- packing: a career is 100 to 900 KB of JSON and gzips about 8x, so twelve of them fit the browser's quota
const canGz = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && typeof Blob === 'function'
  && typeof Blob.prototype.stream === 'function' && typeof btoa === 'function' && typeof atob === 'function' && typeof Response === 'function';
async function pack(text) {
  if (canGz) {
    try {
      const buf = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
      let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return 'gz:' + btoa(s);
    } catch (e) { /* stored as text below */ }
  }
  return 'raw:' + text;
}
async function unpack(stored) {
  if (typeof stored !== 'string') throw new SaveStoreError(404, 'Save not found.');
  if (stored.startsWith('raw:')) return stored.slice(4);
  if (stored.startsWith('gz:')) {
    try {
      const bin = atob(stored.slice(3)); const buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } catch (e) { throw new SaveStoreError(500, 'The save could not be unpacked.'); }
  }
  throw new SaveStoreError(500, 'The save could not be read.');
}

function newCode() {
  const out = []; const n = CODE_ALPHABET.length;
  const rnd = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? () => { const b = new Uint8Array(1); const lim = Math.floor(256 / n) * n; do { crypto.getRandomValues(b); } while (b[0] >= lim); return b[0] % n; } : () => Math.floor(Math.random() * n);
  for (let i = 0; i < 8; i++) out.push(CODE_ALPHABET[rnd()]);
  return out.join('');
}
const showCode = (c) => (typeof c === 'string' && c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c || null);
const normName = (s) => String(s == null ? '' : s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const plainMeta = (m) => { try { const o = JSON.parse(JSON.stringify(m == null ? {} : m)); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };

/** createSaveStore({ area }) -> store. `area` is for tests: anything with getItem, setItem and removeItem. */
export function createSaveStore({ area = null } = {}) {
  const real = area || browserArea();
  const store = real || memoryArea();
  const persistent = !!real;
  let chain = Promise.resolve();   // one call at a time: a save and a delete never interleave their index writes
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.then(() => {}, () => {}); return p; };

  function readIndex() {
    try {
      const o = JSON.parse(store.getItem(INDEX_KEY) || 'null');
      const list = o && Array.isArray(o.saves) ? o.saves : [];
      return list.filter((e) => e && typeof e.id === 'string' && ID_RE.test(e.id));
    } catch (e) { return []; }
  }
  const writeIndex = (list) => store.setItem(INDEX_KEY, JSON.stringify({ v: 1, saves: list }));
  const dataKey = (id) => `${PREFIX}save:${id}`;
  const prevKey = (id) => `${PREFIX}prev:${id}`;
  const summary = (e) => ({ id: e.id, code: showCode(e.code), meta: plainMeta(e.meta), updated: e.updated });
  const byNewest = (a, b) => (b.updated - a.updated) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const FULL = 'This browser has no room left for saves. Delete a career on the Load screen, or download the save file to keep it.';

  // Writes `value`; when the browser refuses for lack of room, the older backup copies go first, then one more try.
  function setWithRoom(key, value, list) {
    try { store.setItem(key, value); return; } catch (e) { /* make room below */ }
    for (const e of list.slice().sort((a, b) => a.updated - b.updated)) { if (e.hasPrev) { try { store.removeItem(prevKey(e.id)); } catch (x) { /* next */ } e.hasPrev = false; } }
    try { store.setItem(key, value); } catch (e) { throw new SaveStoreError(507, FULL); }
  }

  return {
    available: true,
    persistent,
    health: async () => ({ ok: true, game: GAME, persistent }),
    list: () => serial(async () => readIndex().sort(byNewest).map(summary)),
    get: (id) => serial(async () => {
      const e = readIndex().find((x) => x.id === id);
      if (!e) throw new SaveStoreError(404, 'Save not found.');
      return { ...summary(e), data: await unpack(store.getItem(dataKey(id))) };
    }),
    prev: (id) => serial(async () => {
      const e = readIndex().find((x) => x.id === id);
      const stored = e && e.hasPrev ? store.getItem(prevKey(id)) : null;
      if (!e || stored == null) throw new SaveStoreError(404, 'No previous autosave.');
      return { id: e.id, code: showCode(e.code), data: await unpack(stored) };
    }),
    byCode: (code) => serial(async () => {
      const c = String(code == null ? '' : code).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const e = c.length === 8 ? readIndex().find((x) => x.code === c) : null;
      if (!e) throw new SaveStoreError(404, 'No save on this device has that code.');
      return { ...summary(e), data: await unpack(store.getItem(dataKey(e.id))) };
    }),
    find: (manager) => serial(async () => {
      const name = normName(manager);
      if (name.length < 2) throw new SaveStoreError(400, 'Enter the manager name of the career.');
      return readIndex().filter((e) => normName(e.meta && e.meta.manager) === name).sort(byNewest).slice(0, 8).map(summary);
    }),
    put: (id, meta, text) => serial(async () => {
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new SaveStoreError(400, 'Bad save id.');
      if (typeof text !== 'string' || !text || text.length > MAX_DATA) throw new SaveStoreError(413, 'Save data is missing or too large.');
      let game = null; try { game = JSON.parse(text).game; } catch (e) { game = null; }
      if (game !== GAME) throw new SaveStoreError(400, 'That is not an F1 Manager 26 save.');
      const list = readIndex();
      let e = list.find((x) => x.id === id);
      if (!e && list.length >= MAX_SAVES) throw new SaveStoreError(409, `This browser already has ${MAX_SAVES} saved careers. Delete one on the Load screen, then save again.`);
      const packed = await pack(text);
      if (e) {
        const old = store.getItem(dataKey(id));
        if (old != null && old !== packed) { try { store.setItem(prevKey(id), old); e.hasPrev = true; } catch (x) { /* no room for a backup: the save itself matters more */ } }
      } else {
        const taken = new Set(list.map((x) => x.code)); let code = newCode(); while (taken.has(code)) code = newCode();
        e = { id, code, meta: {}, updated: 0, hasPrev: false }; list.push(e);
      }
      const fresh = !e.updated;
      setWithRoom(dataKey(id), packed, list);
      e.meta = plainMeta(meta); e.updated = Date.now();
      try { writeIndex(list); } catch (x) {
        if (fresh) { try { store.removeItem(dataKey(id)); } catch (y) { /* nothing listed points at it */ } }   // a career that is not listed leaves nothing behind
        throw new SaveStoreError(507, FULL);
      }
      return { id, code: showCode(e.code), updated: e.updated };
    }),
    del: (id) => serial(async () => {
      const list = readIndex(); const i = list.findIndex((x) => x.id === id);
      if (i < 0) throw new SaveStoreError(404, 'Save not found.');
      list.splice(i, 1);
      try { store.removeItem(dataKey(id)); store.removeItem(prevKey(id)); } catch (e) { /* the index decides what exists */ }
      try { writeIndex(list); } catch (e) { throw new SaveStoreError(507, FULL); }
      return { deleted: id };
    }),
  };
}

function cleanTrialEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const time = Number(e.time);
  if (!Number.isFinite(time) || time <= 0) return null;
  const out = {
    time: Math.round(time * 1000) / 1000,
    teamId: typeof e.teamId === 'string' && e.teamId.length <= 48 ? e.teamId : null,
    driverId: typeof e.driverId === 'string' && e.driverId.length <= 48 ? e.driverId : null,
    compound: typeof e.compound === 'string' && /^[SMHIW]$/.test(e.compound) ? e.compound : 'S',
    updated: Number.isFinite(Number(e.updated)) ? Number(e.updated) : 0,
  };
  if (Array.isArray(e.trace) && e.trace.length >= 2 && e.trace.length <= 1200) {
    out.trace = e.trace.map((v) => Math.max(0, Math.round(Number(v) || 0)));
  }
  if (Array.isArray(e.traceD) && e.traceD.length >= 2 && e.traceD.length <= 1200) {
    out.traceD = e.traceD.map((v) => Math.max(-400, Math.min(400, Math.round(Number(v) || 0))));
  }
  return out;
}

/**
 * createTrialBestStore({ area }) -> per-circuit time-trial personal best store kept on this device.
 * Uses the same storage area and memory fallback as createSaveStore so no other file touches browser storage.
 */
export function createTrialBestStore({ area = null } = {}) {
  const real = area || browserArea();
  const store = real || memoryArea();
  const persistent = !!real;

  function readDoc() {
    try {
      const o = JSON.parse(store.getItem(TRIAL_KEY) || 'null');
      const raw = o && o.circuits && typeof o.circuits === 'object' ? o.circuits : {};
      const circuits = {};
      for (const [cid, val] of Object.entries(raw)) {
        if (!CIRCUIT_RE.test(cid)) continue;
        const clean = cleanTrialEntry(val);
        if (clean) circuits[cid] = clean;
      }
      const launch = o && o.launch && typeof o.launch === 'object' ? o.launch : null;
      return { v: 1, circuits, launch };
    } catch (e) {
      return { v: 1, circuits: {}, launch: null };
    }
  }

  function writeDoc(doc) {
    try {
      store.setItem(TRIAL_KEY, JSON.stringify({ v: 1, circuits: doc.circuits, launch: doc.launch || null }));
      return true;
    } catch (e) {
      // If quota is tight, drop ghost trace arrays first so lap times still persist
      const slim = {};
      for (const [cid, val] of Object.entries(doc.circuits)) {
        const { trace, traceD, ...rest } = val;
        void trace; void traceD;
        slim[cid] = rest;
      }
      try {
        store.setItem(TRIAL_KEY, JSON.stringify({ v: 1, circuits: slim, launch: doc.launch || null }));
        return true;
      } catch (e2) {
        return false;
      }
    }
  }

  return {
    available: true,
    persistent,
    all() {
      return readDoc().circuits;
    },
    get(circuitId) {
      if (typeof circuitId !== 'string' || !CIRCUIT_RE.test(circuitId)) return null;
      return readDoc().circuits[circuitId] || null;
    },
    record(circuitId, entry) {
      if (typeof circuitId !== 'string' || !CIRCUIT_RE.test(circuitId)) return { improved: false, best: null };
      const clean = cleanTrialEntry({ ...(entry || {}), updated: Date.now() });
      if (!clean) return { improved: false, best: this.get(circuitId) };
      const doc = readDoc();
      const prev = doc.circuits[circuitId] || null;
      if (prev && clean.time >= prev.time - 0.0005) {
        return { improved: false, best: prev };
      }
      doc.circuits[circuitId] = clean;
      writeDoc(doc);
      return { improved: true, best: clean };
    },
    clear(circuitId = null) {
      const doc = readDoc();
      if (circuitId == null) doc.circuits = {};
      else if (typeof circuitId === 'string') delete doc.circuits[circuitId];
      writeDoc(doc);
    },
    setLaunchCar(info) {
      const doc = readDoc();
      doc.launch = info && typeof info === 'object' ? plainMeta(info) : null;
      writeDoc(doc);
    },
    getLaunchCar(teamId) {
      const l = readDoc().launch;
      if (!l || (teamId && l.teamId !== teamId)) return null;
      return l;
    },
  };
}

export default { createSaveStore, createTrialBestStore, SaveStoreError, MAX_SAVES };
