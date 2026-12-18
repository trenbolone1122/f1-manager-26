// Authoritative solid-world collider registry for Rapier WASM physics.
// Pure JS (zero DOM, zero three.js). Producers (track geometry, prop_modeler,
// nature_artist, road_engineer, tests) register world-space colliders via
// `world.solids.add(list, { tag })` (or `solids.add(list)` on a standalone registry).
//
// Entry schema:
// {
//   shape: 'box' | 'cylinder' | 'capsule' | 'hull' | 'trimesh',
//   pos?: [x, y, z],                  // World-space center (default [0,0,0])
//   quat?: [x, y, z, w],              // World-space unit quaternion, Three.js xyzw order (default [0,0,0,1])
//   half?: [hx, hy, hz],              // Required for 'box' (half-extents in metres)
//   r?: number, h?: number,           // Required for 'cylinder' (r=radius, h=total height) and 'capsule' (r=radius, h=shaft height; total=h+2r). Local +Y axis.
//   positions?: Float32Array|number[],// Required for 'hull' and 'trimesh' (flat xyz triples, local if pos/quat set or world if pos=[0,0,0])
//   indices?: Uint32Array|Uint16Array|number[], // Required for 'trimesh' (flat triangle vertex indices)
//   kind: string,                     // Material / semantic kind (see KIND_PROPS)
//   breakable?: boolean | { threshold: number, mass?: number }, // Knock-down / breakable prop (e.g. foam sign, light pole)
//   id?: string,                      // Optional identifier for contact telemetry (partB)
//   restitution?: number,             // Optional bounce override (0..1)
//   friction?: number,                // Optional friction override (0..2)
// }

// Rapier 16-bit collision group bitmasks (used as (membership << 16) | filter).
export const COLLISION_GROUPS = Object.freeze({
  CHASSIS:   0x0001, // Player & AI chassis compound colliders (wings, nose, tub, sidepods, engine cover, floor)
  WHEEL:     0x0002, // Player & AI 4 wheel colliders (solid vs walls, props, sausage kerbs, other cars/wheels)
  WALL:      0x0004, // Track barriers: concrete, armco, tecpro, tyre wall, catch fence, pit wall
  PROP:      0x0008, // Trackside structures: grandstands, pit buildings, marshal posts, bridges, gantry legs, signs, poles, trees
  TERRAIN:   0x0010, // Road deck, run-off, grass, gravel, banks (blocks chassis/debris/flipped cars; rolling tyres use 4-corner suspension)
  KERB:      0x0020, // Low kerbs (floor/bottoming/debris contact; rolling tyres use 4-corner suspension kick)
  KERB_HIGH: 0x0040, // Raised sausage kerbs (solid vs chassis AND wheels)
  DEBRIS:    0x0080, // Detached wing / carbon / breakable prop dynamic fragments
  AI_CAR:    0x0100, // AI dynamic/kinematic car bodies
});

const G = COLLISION_GROUPS;

export function packGroups(membership, filter) {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

// Default physical properties per solid kind.
// - restitution: energy returned on impact (tyre/tecpro absorb energy; concrete/armco rebound harder)
// - friction: barrier scrub friction during glancing wall contact
// - damageScale: multiplier on impact-energy damage to hitting car
// - group: collision group bitmask
// - breakThreshold: default normal impulse (N*s) to detach/knock down if breakable === true
export const KIND_PROPS = Object.freeze({
  concrete:     Object.freeze({ restitution: 0.04, friction: 0.46, damageScale: 1.15, group: G.WALL,      breakThreshold: 0 }),
  armco:        Object.freeze({ restitution: 0.04, friction: 0.42, damageScale: 1.00, group: G.WALL,      breakThreshold: 0 }),
  tecpro:       Object.freeze({ restitution: 0.02, friction: 0.50, damageScale: 0.55, group: G.WALL,      breakThreshold: 0 }),
  tyre:         Object.freeze({ restitution: 0.02, friction: 0.50, damageScale: 0.45, group: G.WALL,      breakThreshold: 0 }),
  fence:        Object.freeze({ restitution: 0.03, friction: 0.45, damageScale: 0.85, group: G.WALL,      breakThreshold: 0 }),
  pitwall:      Object.freeze({ restitution: 0.04, friction: 0.46, damageScale: 1.15, group: G.WALL,      breakThreshold: 0 }),
  barrier:      Object.freeze({ restitution: 0.04, friction: 0.46, damageScale: 1.00, group: G.WALL,      breakThreshold: 0 }),
  building:     Object.freeze({ restitution: 0.04, friction: 0.48, damageScale: 1.30, group: G.PROP,      breakThreshold: 0 }),
  grandstand:   Object.freeze({ restitution: 0.04, friction: 0.48, damageScale: 1.30, group: G.PROP,      breakThreshold: 0 }),
  marshal:      Object.freeze({ restitution: 0.04, friction: 0.48, damageScale: 1.05, group: G.PROP,      breakThreshold: 0 }),
  bridge:       Object.freeze({ restitution: 0.04, friction: 0.48, damageScale: 1.25, group: G.PROP,      breakThreshold: 0 }),
  gantry:       Object.freeze({ restitution: 0.04, friction: 0.45, damageScale: 1.35, group: G.PROP,      breakThreshold: 0 }),
  sign:         Object.freeze({ restitution: 0.02, friction: 0.20, damageScale: 0.00, group: G.PROP,      breakThreshold: 550 }),
  pole:         Object.freeze({ restitution: 0.04, friction: 0.45, damageScale: 1.20, group: G.PROP,      breakThreshold: 2600 }),
  tree:         Object.freeze({ restitution: 0.04, friction: 0.50, damageScale: 1.40, group: G.PROP,      breakThreshold: 0 }),
  kerb:         Object.freeze({ restitution: 0.03, friction: 0.44, damageScale: 0.20, group: G.KERB,      breakThreshold: 0 }),
  sausage_kerb: Object.freeze({ restitution: 0.03, friction: 0.42, damageScale: 0.40, group: G.KERB_HIGH, breakThreshold: 0 }),
  terrain:      Object.freeze({ restitution: 0.02, friction: 0.50, damageScale: 0.35, group: G.TERRAIN,   breakThreshold: 0 }),
  pit_equip:    Object.freeze({ restitution: 0.02, friction: 0.52, damageScale: 0.45, group: G.PROP,      breakThreshold: 0 }),
});

const VALID_SHAPES = new Set(['box', 'cylinder', 'capsule', 'hull', 'trimesh']);

function normalizePos(p) {
  if (!p || p.length < 3) return [0, 0, 0];
  const x = +p[0], y = +p[1], z = +p[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function normalizeQuat(q) {
  if (!q || q.length < 4) return [0, 0, 0, 1];
  let x = +q[0], y = +q[1], z = +q[2], w = +q[3];
  const len = Math.hypot(x, y, z, w);
  if (!Number.isFinite(len) || len < 1e-8) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [x * inv, y * inv, z * inv, w * inv];
}

function toFloat32(arr) {
  if (!arr || arr.length < 9) return null;
  if (arr instanceof Float32Array) return arr;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = +arr[i];
    if (!Number.isFinite(v)) return null;
    out[i] = v;
  }
  return out;
}

function toUint32(arr) {
  if (!arr || arr.length < 3) return null;
  if (arr instanceof Uint32Array) return arr;
  const out = new Uint32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] >>> 0;
  return out;
}

/**
 * Validate and normalize one solid descriptor. Returns null if malformed.
 */
export function normalizeSolid(raw, uid, tag = 'world') {
  if (!raw || typeof raw !== 'object') return null;
  const shape = raw.shape;
  if (!VALID_SHAPES.has(shape)) return null;

  const pos = normalizePos(raw.pos);
  if (!pos) return null;
  const quat = normalizeQuat(raw.quat);
  const kind = typeof raw.kind === 'string' && KIND_PROPS[raw.kind] ? raw.kind : 'barrier';
  const props = KIND_PROPS[kind];

  const entry = {
    uid,
    tag,
    id: typeof raw.id === 'string' && raw.id ? raw.id : `${kind}_${uid}`,
    shape,
    pos,
    quat,
    kind,
    group: props.group,
    restitution: Number.isFinite(raw.restitution) ? raw.restitution : props.restitution,
    friction: Number.isFinite(raw.friction) ? raw.friction : props.friction,
    damageScale: props.damageScale,
    breakable: false,
    breakThreshold: 0,
    breakMass: 18,
  };

  if (raw.breakable === true) {
    entry.breakable = true;
    entry.breakThreshold = props.breakThreshold > 0 ? props.breakThreshold : 1200;
  } else if (raw.breakable && typeof raw.breakable === 'object') {
    entry.breakable = true;
    entry.breakThreshold = Number.isFinite(raw.breakable.threshold) && raw.breakable.threshold > 0
      ? raw.breakable.threshold : (props.breakThreshold || 1200);
    if (Number.isFinite(raw.breakable.mass) && raw.breakable.mass > 0) entry.breakMass = raw.breakable.mass;
  }

  if (shape === 'box') {
    if (!raw.half || raw.half.length < 3) return null;
    const hx = +raw.half[0], hy = +raw.half[1], hz = +raw.half[2];
    if (!(hx > 1e-4 && hy > 1e-4 && hz > 1e-4)) return null;
    entry.half = [hx, hy, hz];
  } else if (shape === 'cylinder' || shape === 'capsule') {
    const r = +raw.r, h = +raw.h;
    if (!(r > 1e-4 && h > 1e-4)) return null;
    entry.r = r;
    entry.h = h;
  } else if (shape === 'hull') {
    const positions = toFloat32(raw.positions);
    if (!positions || positions.length < 12) return null;
    entry.positions = positions;
  } else if (shape === 'trimesh') {
    const positions = toFloat32(raw.positions);
    const indices = toUint32(raw.indices);
    if (!positions || !indices || indices.length < 3) return null;
    entry.positions = positions;
    entry.indices = indices;
  }

  return entry;
}

/**
 * Create a solid-world registry instance (one per driving world / session).
 * Producers call `solids.add(list, { tag })`. The Rapier engine subscribes via
 * `solids.subscribe({ onAdd, onRemove, onClear })` and receives both already-registered
 * solids (replay on subscribe) and any solids added later as async scene builders complete.
 */
export function createSolidsRegistry() {
  let nextUid = 1;
  let nextBatchId = 1;
  const byUid = new Map();
  const batches = new Map(); // batchId -> { tag, uids: number[] }
  const listeners = new Set();

  function add(input, opts = {}) {
    const list = Array.isArray(input) ? input : (input ? [input] : []);
    const tag = typeof opts === 'string' ? opts : (opts.tag || 'world');
    const batchId = nextBatchId++;
    const added = [];
    const uids = [];

    for (let i = 0; i < list.length; i++) {
      const uid = nextUid++;
      const entry = normalizeSolid(list[i], uid, tag);
      if (!entry) continue;
      byUid.set(uid, entry);
      added.push(entry);
      uids.push(uid);
    }

    if (uids.length > 0) {
      batches.set(batchId, { tag, uids });
      for (const fn of listeners) {
        if (fn.onAdd) fn.onAdd(added);
      }
    }

    return {
      batchId,
      tag,
      count: uids.length,
      remove() { removeBatch(batchId); },
    };
  }

  function removeBatch(batchId) {
    const b = batches.get(batchId);
    if (!b) return 0;
    batches.delete(batchId);
    const removed = [];
    for (const uid of b.uids) {
      if (byUid.delete(uid)) removed.push(uid);
    }
    if (removed.length > 0) {
      for (const fn of listeners) {
        if (fn.onRemove) fn.onRemove(removed);
      }
    }
    return removed.length;
  }

  function removeTag(tag) {
    let total = 0;
    for (const [batchId, b] of Array.from(batches.entries())) {
      if (b.tag === tag) total += removeBatch(batchId);
    }
    return total;
  }

  function clear() {
    if (byUid.size === 0 && batches.size === 0) return;
    byUid.clear();
    batches.clear();
    for (const fn of listeners) {
      if (fn.onClear) fn.onClear();
    }
  }

  function subscribe(listener, replayExisting = true) {
    listeners.add(listener);
    if (replayExisting && byUid.size > 0 && listener.onAdd) {
      listener.onAdd(Array.from(byUid.values()));
    }
    return () => { listeners.delete(listener); };
  }

  function stats() {
    const byKind = {};
    const byTag = {};
    for (const e of byUid.values()) {
      byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      byTag[e.tag] = (byTag[e.tag] || 0) + 1;
    }
    return { total: byUid.size, batches: batches.size, byKind, byTag };
  }

  return {
    add,
    removeBatch,
    removeTag,
    clear,
    subscribe,
    get: uid => byUid.get(uid) || null,
    list: () => Array.from(byUid.values()),
    count: () => byUid.size,
    stats,
  };
}

// Helper constructors for procedural builders (zero allocations beyond the entry object)
export function boxSolid(pos, half, kind, opts = {}) {
  return {
    shape: 'box',
    pos,
    quat: opts.quat || [0, 0, 0, 1],
    half,
    kind,
    breakable: opts.breakable || false,
    id: opts.id,
  };
}

export function cylinderSolid(pos, r, h, kind, opts = {}) {
  return {
    shape: 'cylinder',
    pos,
    quat: opts.quat || [0, 0, 0, 1],
    r,
    h,
    kind,
    breakable: opts.breakable || false,
    id: opts.id,
  };
}

export function capsuleSolid(pos, r, h, kind, opts = {}) {
  return {
    shape: 'capsule',
    pos,
    quat: opts.quat || [0, 0, 0, 1],
    r,
    h,
    kind,
    breakable: opts.breakable || false,
    id: opts.id,
  };
}

export function trimeshSolid(positions, indices, kind, opts = {}) {
  return {
    shape: 'trimesh',
    pos: opts.pos || [0, 0, 0],
    quat: opts.quat || [0, 0, 0, 1],
    positions,
    indices,
    kind,
    id: opts.id,
  };
}

/**
 * Helper: build a world-space quaternion [x, y, z, w] for pure Y-axis yaw rotation (radians).
 */
export function yawQuat(yawRad) {
  const half = yawRad * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}
