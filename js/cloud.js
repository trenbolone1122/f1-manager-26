// F1 Manager 26 saves (fm_core_engineer): the autosave engine and `saves`, the one object the shell needs (see the end of
// the file). Careers are kept in this browser by js/save-store.js; nothing is sent to a server. A career moves to another
// device as a save file (Download file, Upload a file). Where the page has no browser storage (a sandboxed preview frame)
// the store runs from memory for the life of the tab and `saves.persistent` is false.
// Everything here degrades quietly: nothing throws at import time, and the game never depends on a save going through.
import { serialize, deserialize, saveMeta, copyCareer } from './mgr/game.js';
import { createSaveStore } from './save-store.js';

const doc = typeof document !== 'undefined' ? document : null;

const T_CALL = 6000;   // kept for callers that pass a timeout
const DEBOUNCE = 1500; // autosave delay after the last change
const RETRY = 15000;   // while a save was refused with unsaved changes

export class CloudError extends Error {
  // status 0: the store could not be used at all. Anything else: it answered with a message the player can read.
  constructor(status, message) { super(message); this.status = status; }
  get unreachable() { return this.status === 0; }
}

const store = createSaveStore();
const run = (p) => p.catch((e) => { throw new CloudError(e && e.status ? e.status : 0, (e && e.message) || 'The career could not be saved in this browser.'); });
const listOf = (a) => { if (!Array.isArray(a)) throw new CloudError(0, 'Saved careers could not be read.'); return a; };

export const api = {
  available: true,
  persistent: store.persistent,
  health: () => run(store.health()),
  list: () => run(store.list()).then(listOf),
  get: (id) => run(store.get(id)),
  prev: (id) => run(store.prev(id)),
  byCode: (code) => run(store.byCode(code)),
  find: (manager) => run(store.find(manager)).then(listOf),
  put: (id, meta, text) => run(store.put(id, meta, text)),
  del: (id) => run(store.del(id)),
};

// ---------- autosave engine ----------
// The game calls touch() after anything that may have changed the career. touch() takes a snapshot, and if the text differs from
// what the server has, a save goes out 1.5 s after the last change. One request at a time; a change made while a save is in the
// air is picked up when it lands.
const st = {
  id: null,          // sid of the career being tracked
  savedText: null,   // text the server has
  fileText: null,    // text last written to a downloaded file
  seenText: null,    // text at the last touch()
  code: null, savedAt: 0, bytes: 0, ms: 0,
  online: api.available ? null : false, // null: not known yet
  error: null,       // message from the server when it refused the save (for example the limit of 12 careers)
  dirty: false, busy: false,
  list: null, listState: api.available ? 'idle' : 'error', // idle | loading | ready | error
};
let snapshot = () => null, onChange = () => {};
let debounceTimer = 0, inflight = null, listReq = null, started = false;
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const emit = () => { try { onChange(); } catch (e) { console.error(e); } };

export const autosave = {
  get state() { return st; },
  // snapshotFn() returns { id, text, meta } for the career in memory, or null when there is none.
  init(snapshotFn, onChangeFn) {
    snapshot = typeof snapshotFn === 'function' ? snapshotFn : () => null; onChange = typeof onChangeFn === 'function' ? onChangeFn : () => {};
    if (started) return; // init twice only swaps the callbacks
    started = true;
    setInterval(() => { if (st.id && st.dirty && st.online === false && !st.error && !inflight && !(doc && doc.hidden)) flush(); }, RETRY);
    if (doc) doc.addEventListener('visibilitychange', () => { if (doc.hidden && st.id && st.dirty && st.online !== false && !st.error) { clearTimeout(debounceTimer); flush(); } });
  },
  // 'saving' | 'offline' | 'dirty' | 'saved' | 'none'
  get status() { return !st.id ? 'none' : st.busy ? 'saving' : (st.online === false || st.error) ? 'offline' : st.dirty ? 'dirty' : 'saved'; },
  // True when the only copy of the latest changes is this page: the server does not have them and no file was downloaded since.
  get unsaved() { return !!st.id && st.dirty && st.seenText !== st.fileText; },
  get offline() { return st.online === false || !!st.error; },

  touch() {
    const snap = snapshot();
    if (!snap) { if (st.id) { reset(null); emit(); } return; }
    if (snap.id !== st.id) reset(snap.id);
    const changed = snap.text !== st.seenText;
    st.seenText = snap.text;
    const was = st.dirty; st.dirty = snap.text !== st.savedText;
    if (st.dirty && changed && !st.error) { clearTimeout(debounceTimer); debounceTimer = setTimeout(flush, DEBOUNCE); }
    if (!st.dirty) clearTimeout(debounceTimer);
    if (changed || was !== st.dirty) emit();
  },
  // The career in memory was just loaded from the server: that text is already saved.
  adopt(id, text, info) { reset(id); st.savedText = text; st.code = (info && info.code) || null; st.savedAt = (info && info.updated) || Date.now(); st.online = true; },
  // The player downloaded a save file holding `text`.
  filed(text) { st.fileText = text; emit(); },
  // Save right away. Resolves { ok: true } or { ok: false, message }.
  async saveNow(timeout = 3500) {
    clearTimeout(debounceTimer);
    if (inflight) await inflight;
    st.error = null;
    return flush(true, timeout);
  },
  // Saved careers for this browser. Resolves the list, or null when the server cannot be reached.
  refreshList() {
    if (!api.available) return Promise.resolve(null);
    if (listReq) return listReq;
    if (!st.list) st.listState = 'loading';
    listReq = api.list().then((a) => { st.list = a; st.listState = 'ready'; st.online = true; return a; }, () => { st.listState = st.list ? 'ready' : 'error'; if (!st.list) st.online = st.online === null ? false : st.online; return null; })
      .finally(() => { listReq = null; emit(); });
    return listReq;
  },
  // Deletes a save on the server. Rejects with a CloudError when it cannot.
  async remove(id) {
    await api.del(id);
    if (st.list) st.list = st.list.filter(x => x.id !== id);
    if (st.error) { st.error = null; if (st.id && st.dirty) { clearTimeout(debounceTimer); debounceTimer = setTimeout(flush, 50); } }
    emit();
  },
};

function reset(id) {
  clearTimeout(debounceTimer);
  Object.assign(st, { id, savedText: null, fileText: null, seenText: null, code: null, savedAt: 0, dirty: false, error: null });
}

function flush(force = false, timeout = T_CALL) {
  if (inflight) return inflight; // the landing request re-checks, so a newer change is not lost
  const snap = snapshot();
  if (!snap || snap.id !== st.id) return Promise.resolve({ ok: false, message: 'No career to save.' });
  if (!force && snap.text === st.savedText) { st.dirty = false; emit(); return Promise.resolve({ ok: true }); }
  if (!api.available) { st.online = false; emit(); return Promise.resolve({ ok: false, message: 'Autosave is offline.' }); }
  st.busy = true; emit();
  inflight = (async () => {
    const t0 = now();
    try {
      if (st.online === false) await api.health(); // a cheap probe before uploading again
      const r = await api.put(snap.id, snap.meta, snap.text, timeout);
      if (st.id === snap.id) { st.savedText = snap.text; st.code = r.code || st.code; st.savedAt = Date.now(); st.bytes = snap.text.length; st.ms = Math.round(now() - t0); }
      st.online = true; st.error = null;
      if (st.list) { st.list = [{ id: snap.id, code: r.code, meta: snap.meta, updated: r.updated }, ...st.list.filter(x => x.id !== snap.id)]; }
      return { ok: true };
    } catch (e) {
      if (e.unreachable) st.online = false; else { st.online = true; st.error = e.message; }
      return { ok: false, message: e.message, refused: !e.unreachable };
    }
  })();
  return inflight.then((res) => {
    inflight = null; st.busy = false;
    const cur = snapshot(); // anything that changed while the request was in the air
    if (cur && cur.id === st.id) {
      st.seenText = cur.text; st.dirty = cur.text !== st.savedText;
      if (st.dirty && res.ok) { clearTimeout(debounceTimer); debounceTimer = setTimeout(flush, DEBOUNCE); }
    }
    emit();
    return res;
  });
}

// ---------- saves: what the shell calls ----------
// saves.init({ getState, onChange })   getState() returns the career in memory or null; onChange(status) fires whenever the save status changes.
// saves.changed()                      call after anything that changed the state (ctx.changed does). Autosaves 1.5 s after the last change.
// saves.saveNow()                      -> Promise<{ ok, message? }>. Sends the career at once (the Save now button, and every stop of Continue).
// saves.status()                       -> { state: 'none'|'saved'|'saving'|'unsaved'|'offline', savedAt /* ms, 0 = never */, code /* 'ABCD-2345' | null */, error, label }
// saves.list()                         -> Promise<[{ id, code, updated, current, name, manager, teamId, team, season, date, round, rounds, pos, cash, seasons }] | null (server unreachable)>
// saves.find(managerName)              -> Promise<[the same lines]>: careers with that manager name saved from any browser (the latest copy of each). Load one with saves.loadCode(line.code).
// saves.load(id) / saves.loadCode(code) / saves.loadBackup(id)   -> Promise<state>; the caller makes it the current career, then calls saves.adopt(state).
// saves.adopt(state)                   tells the autosave that this state is the career being played (after load, upload or new game).
// saves.rename(name)                   names the current career slot and saves.
// saves.saveAs(name)                  -> Promise<{ ok, id, code, message? }>; stores a copy of the current career as another slot. The career being played does not change.
// saves.remove(id)                     -> Promise; deletes a career on the server.
// saves.download()                     -> { ok, filename, text }; hands the player a .json file of the current career.
// saves.upload(file | text)            -> Promise<state>; reads a save file. Rejects with a readable message when it is not a save.
// Errors are CloudError (or Error) with a message that can be shown as it is.
let getState = () => null; let listener = () => {};
let adopted = null;   // { id, text, info } of a career that was just fetched from the server
const pretty = (c) => { const x = String(c || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); return x.length === 8 ? `${x.slice(0, 4)}-${x.slice(4)}` : (c || null); };
const clock = (ms) => { const d = new Date(ms); const p = (n) => (n < 10 ? '0' + n : '' + n); return `${p(d.getHours())}:${p(d.getMinutes())}`; };

function statusNow() {
  const s = autosave.status; const off = !api.available;
  const state = s === 'none' ? 'none' : s === 'saving' ? 'saving' : s === 'offline' ? 'offline' : s === 'dirty' ? 'unsaved' : 'saved';
  const label = state === 'none' ? '' : state === 'saving' ? 'Saving' : state === 'offline' ? (st.error ? 'Not saved' : off ? 'Saving is off' : 'Offline') : state === 'unsaved' ? 'Unsaved changes' : st.savedAt ? `Saved ${clock(st.savedAt)}` : 'Saved';
  return { state, savedAt: st.savedAt || 0, code: pretty(st.code), error: st.error || null, label, bytes: st.bytes || 0, available: api.available };
}
function snap() {
  const state = getState();
  if (!state || !state.meta || !state.meta.id) return null;
  return { id: state.meta.id, text: serialize(state), meta: saveMeta(state) };
}
const fromServer = (o) => { const state = deserialize(o.data); adopted = { id: state.meta.id, text: o.data, info: { code: o.code, updated: o.updated } }; return state; };

export const saves = {
  /** False when this page has no browser storage: careers then last only as long as the tab. */
  get persistent() { return api.persistent; },
  available: api.available,
  init({ getState: g, onChange } = {}) {
    getState = typeof g === 'function' ? g : () => null;
    listener = typeof onChange === 'function' ? onChange : () => {};
    autosave.init(snap, () => { try { listener(statusNow()); } catch (e) { console.error(e); } });
  },
  status: statusNow,
  changed() {
    const state = getState();
    if (state && state.settings && state.settings.autosave === false) { // autosave switched off: track the change, do not send it
      const s = snap(); if (s) { if (s.id !== st.id) autosave.adopt(s.id, null, null); st.seenText = s.text; st.dirty = s.text !== st.savedText; try { listener(statusNow()); } catch (e) { console.error(e); } }
      return;
    }
    autosave.touch();
  },
  async saveNow() {
    const s = snap(); if (!s) return { ok: false, message: 'There is no career to save.' };
    if (!api.available) return { ok: false, message: 'Saving is not available here. Download a save file to keep your career.' };
    if (s.id !== st.id) autosave.touch();
    const r = await autosave.saveNow(8000);
    return r.ok ? { ok: true, code: pretty(st.code) } : { ok: false, message: r.message || 'The career could not be saved in this browser.' };
  },
  adopt(state) {
    if (!state || !state.meta) return;
    if (adopted && adopted.id === state.meta.id) autosave.adopt(adopted.id, adopted.text, adopted.info);
    adopted = null;
    autosave.touch();
  },
  async list() {
    const a = await autosave.refreshList(); if (!a) return null;
    const cur = getState(); const curId = cur && cur.meta ? cur.meta.id : null;
    return a.map(x => ({ ...(x.meta || {}), id: x.id, code: pretty(x.code), updated: x.updated, current: x.id === curId }));
  },
  async find(name) {
    const a = await api.find(String(name || '').trim());
    const cur = getState(); const curId = cur && cur.meta ? cur.meta.id : null;
    return a.map(x => ({ ...(x.meta || {}), id: x.id, code: pretty(x.code), updated: x.updated, current: x.id === curId }));
  },
  load: async (id) => fromServer(await api.get(id)),
  loadCode: async (code) => fromServer(await api.byCode(code)),
  // The version before the latest autosave of that career (one step back).
  loadBackup: async (id) => { const o = await api.prev(id); const state = deserialize(o.data); adopted = null; return state; },
  async rename(name) {
    const state = getState(); if (!state) return { ok: false, message: 'There is no career to rename.' };
    state.meta.name = String(name || '').trim().slice(0, 40) || state.meta.name;
    return saves.saveNow();
  },
  async saveAs(name) {
    const state = getState(); if (!state) return { ok: false, message: 'There is no career to copy.' };
    const c = copyCareer(state, name);
    try { const r = await api.put(c.meta.id, saveMeta(c), serialize(c)); autosave.refreshList(); return { ok: true, id: c.meta.id, code: pretty(r && r.code) }; }
    catch (e) { return { ok: false, message: (e && e.message) || 'The copy could not be saved.' }; }
  },
  remove: (id) => autosave.remove(id),
  download() {
    const state = getState(); if (!state) return { ok: false, message: 'There is no career to download.' };
    const text = serialize(state);
    const safe = String(state.meta.name || 'career').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'career';
    const filename = `f1-manager-26-${safe}-${state.season}-r${state.round}.json`;
    let ok = false;
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = doc.createElement('a'); a.href = url; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
      doc.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      ok = true; autosave.filed(text);
    } catch (e) { ok = false; }
    return { ok, filename, text };
  },
  async upload(file) {
    let text;
    try { text = typeof file === 'string' ? file : await file.text(); } catch (e) { throw new Error('The file could not be read.'); }
    adopted = null;
    return deserialize(text);   // throws a readable Error when it is not a save
  },
};
