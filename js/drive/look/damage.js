// Analytic bodywork damage state packing & shared GLSL shading helpers (Three.js r160, WebGL2).
//
// Zero-allocation uniform packer bridging js/drive/physics/damage-state.js (driven sessions & rivals)
// and staged watch-mode crash states (js/race/view.js) to the single shared car paint & carbon shaders:
//   - 4 car-local impact/scuff spots bounded to Body_shell (x in [-0.92,0.92], y in [0.06,1.02], z in [-2.42,3.02])
//   - Scuffed/abraded hazy clearcoat, chipped primer fracture rim, exposed dark 2x2 twill carbon core
//   - Longitudinal wall-scrape micro-streaks (kind 1) and stretched tyre-mark rubber smears (kind 2/3)
//   - Watertight vertex wing droop & tilt (front/rear) shared across paint + carbon primitives on Body_shell
//   - Zero new textures, zero extra draw calls, zero extra WebGLPrograms, zero per-frame allocations

export const DAMAGE_MAX_SPOTS = 4;

export const DAMAGE_KIND = Object.freeze({
  NONE: 0,
  WALL: 1,
  TYRE_BARRIER: 2,
  CAR_CONTACT: 3,
});

// Body_shell car-local envelope in metres (+X left, +Y up, +Z forward)
export const DAMAGE_BOUNDS = Object.freeze({
  xMin: -0.92, xMax: 0.92,
  yMin: 0.06,  yMax: 1.02,
  zMin: -2.42, zMax: 3.02,
  rMin: 0.16,  rMax: 0.85,
});

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!(n === n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

function makeVec4(Vec4Ctor) {
  if (typeof Vec4Ctor === 'function') return new Vec4Ctor(0, 0, 0, 0);
  return {
    x: 0, y: 0, z: 0, w: 0,
    set(x, y, z, w) {
      this.x = x; this.y = y; this.z = z; this.w = w;
      return this;
    },
  };
}

/**
 * Allocates one reusable per-car damage uniform bag (all Vector4s mutated in-place, zero per-frame allocs).
 * Pass THREE.Vector4 in browser/WebGL code, or omit in pure Node tests.
 */
export function createDamageUniforms(Vec4Ctor = null) {
  const spots = [];
  const params = [];
  for (let i = 0; i < DAMAGE_MAX_SPOTS; i++) {
    spots.push(makeVec4(Vec4Ctor));
    params.push(makeVec4(Vec4Ctor));
  }
  return {
    uDamageSpots: { value: spots },          // [4] vec4(x, y, z, radius) in car-local metres
    uDamageParams: { value: params },        // [4] vec4(depth, scuff, kind, zAspect)
    uDamageMeta: { value: makeVec4(Vec4Ctor) }, // vec4(activeStrength, frontDmg, rearDmg, bodyDmg)
    uDamageWing: { value: makeVec4(Vec4Ctor) }, // vec4(frontDroop, frontTilt, rearDroop, rearTilt)
    _state: {
      lastSource: null,
      lastVersion: -1,
      lastScalar: 0,
      active: false,
    },
  };
}

/** Resets all damage uniforms cleanly to undamaged zero state (used on pit repair, place(), or null ds). */
export function resetDamageUniforms(target) {
  if (!target || !target.uDamageSpots) return false;
  const st = target._state;
  const wasActive = st ? st.active : true;
  const spots = target.uDamageSpots.value;
  const params = target.uDamageParams.value;
  for (let i = 0; i < DAMAGE_MAX_SPOTS; i++) {
    spots[i].set(0, 0, 0, 0);
    params[i].set(0, 0, 0, 1);
  }
  target.uDamageMeta.value.set(0, 0, 0, 0);
  target.uDamageWing.value.set(0, 0, 0, 0);
  if (st) {
    st.lastSource = null;
    st.lastVersion = -1;
    st.lastScalar = 0;
    st.active = false;
  }
  return wasActive;
}

function inferAspect(x, z, kind) {
  if (kind === DAMAGE_KIND.CAR_CONTACT) return 2.25;
  const onFlank = Math.abs(x) > 0.34 && z > -2.10 && z < 1.85;
  if (kind === DAMAGE_KIND.TYRE_BARRIER) return onFlank ? 2.00 : 1.35;
  return onFlank ? 2.25 : 1.25;
}

function inferImpactSideSign(ds) {
  // Car-local +X is left (FL=0, RL=2), -X is right (FR=1, RR=3)
  if (ds && Array.isArray(ds.wheelBend) && ds.wheelBend.length >= 2) {
    const fl = ds.wheelBend[0];
    const fr = ds.wheelBend[1];
    const flMag = fl ? (Math.abs(fl.camber || 0) + Math.abs(fl.toe || 0)) : 0;
    const frMag = fr ? (Math.abs(fr.camber || 0) + Math.abs(fr.toe || 0)) : 0;
    if (frMag > flMag + 1e-4) return -1;
    if (flMag > frMag + 1e-4) return 1;
  }
  const ws = ds && ds.wingState;
  if (ws && Math.abs(ws.frontTilt || 0) > 1e-4) {
    return ws.frontTilt > 0 ? 1 : -1;
  }
  return 1;
}

/**
 * Packs a physics damageState, watch-mode synthetic crash object, scalar 0..1, or null into
 * pre-allocated GPU uniform vectors. Zero allocations; skips redundant work when ds.version is unchanged.
 * Returns true if uniform values changed, false otherwise.
 */
export function packDamageState(ds, target) {
  if (!target || !target.uDamageSpots) return false;
  const st = target._state;

  // Null / undefined / falsy -> clean undamaged reset
  if (ds == null || ds === false) {
    return resetDamageUniforms(target);
  }

  // Scalar 0..1 fallback (e.g. watch-mode simple damage scalar)
  if (typeof ds === 'number') {
    const dmg = clamp(ds, 0, 1);
    if (dmg <= 0.02) return resetDamageUniforms(target);
    if (st && st.lastSource === null && st.active && Math.abs(st.lastScalar - dmg) < 1e-4) {
      return false;
    }
    const spots = target.uDamageSpots.value;
    const params = target.uDamageParams.value;
    spots[0].set(0.46, 0.28, 2.34, clamp(0.28 + dmg * 0.34, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax));
    params[0].set(clamp(dmg * 0.85, 0, 1), clamp(0.30 + dmg * 0.65, 0, 1), DAMAGE_KIND.WALL, 1.30);
    spots[1].set(0.74, 0.42, 0.52, clamp(0.30 + dmg * 0.32, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax));
    params[1].set(clamp(dmg * 0.65, 0, 1), clamp(0.35 + dmg * 0.60, 0, 1), DAMAGE_KIND.CAR_CONTACT, 2.10);
    spots[2].set(0, 0, 0, 0); params[2].set(0, 0, 0, 1);
    spots[3].set(0, 0, 0, 0); params[3].set(0, 0, 0, 1);
    target.uDamageMeta.value.set(dmg, dmg, dmg * 0.35, dmg * 0.85);
    target.uDamageWing.value.set(dmg > 0.25 ? clamp((dmg - 0.25) * 0.55, 0, 0.6) : 0, 0, 0, 0);
    if (st) {
      st.lastSource = null;
      st.lastVersion = -1;
      st.lastScalar = dmg;
      st.active = true;
    }
    return true;
  }

  if (typeof ds !== 'object') return resetDamageUniforms(target);

  // Fast version check when the same damageState object is passed unchanged every frame
  const hasVer = typeof ds.version === 'number';
  if (st && hasVer && ds === st.lastSource && ds.version === st.lastVersion) {
    return false;
  }

  const parts = ds.parts || null;
  const frontDmg = clamp(parts ? parts.front : ds.frontWing, 0, 1);
  const rearDmg = clamp(parts ? parts.rear : ds.rearWing, 0, 1);
  const bodyDmg = clamp(parts ? Math.max(parts.body || 0, (parts.floor || 0) * 0.5) : Math.max(ds.sidepod || 0, (ds.floor || 0) * 0.5), 0, 1);
  let wheelMax = 0;
  if (parts && Array.isArray(parts.wheels)) {
    for (let i = 0; i < parts.wheels.length; i++) {
      const w = clamp(parts.wheels[i], 0, 1);
      if (w > wheelMax) wheelMax = w;
    }
  } else if (Array.isArray(ds.wheelBend)) {
    for (let i = 0; i < ds.wheelBend.length; i++) {
      const wb = ds.wheelBend[i];
      if (!wb) continue;
      const m = clamp((Math.abs(wb.camber || 0) + Math.abs(wb.toe || 0)) * 1.8, 0, 1);
      if (m > wheelMax) wheelMax = m;
    }
  }

  const ws = ds.wingState || null;
  const fDroop = ws ? clamp(ws.frontDroop, 0, 1) : 0;
  const fTilt = ws ? clamp(ws.frontTilt, -1, 1) : 0;
  const rDroop = ws ? clamp(ws.rearDroop, 0, 1) : 0;
  const rTilt = ws ? clamp(ws.rearTilt, -1, 1) : 0;

  const spotsOut = target.uDamageSpots.value;
  const paramsOut = target.uDamageParams.value;
  let activeCount = 0;
  let maxSpotStrength = 0;

  // 1. Copy explicit car-local spots from physics_engineer's damageState
  if (Array.isArray(ds.spots)) {
    const n = Math.min(DAMAGE_MAX_SPOTS, ds.spots.length);
    for (let i = 0; i < n; i++) {
      const sp = ds.spots[i];
      if (sp && sp.radius > 0.01 && ((sp.depth || 0) > 0.01 || (sp.scuff || 0) > 0.01)) {
        let sx = clamp(sp.x, DAMAGE_BOUNDS.xMin, DAMAGE_BOUNDS.xMax);
        let sy = clamp(sp.y, DAMAGE_BOUNDS.yMin, DAMAGE_BOUNDS.yMax);
        const sz = clamp(sp.z, DAMAGE_BOUNDS.zMin, DAMAGE_BOUNDS.zMax);
        // Project outer AABB/wheel-plane flank contacts inward onto the real tapered Body_shell bodywork
        // envelope (sidepod, rear coke-bottle engine cover, rear wing endplate, monocoque flank) so
        // side scrapes & wheel-to-wheel rubs land on visible bodywork rather than empty air beside tyres.
        if (sz < 1.75 && Math.abs(sx) > 0.36) {
          const sgn = sx >= 0 ? 1 : -1;
          if (sz > 0.90) {
            sx = sgn * Math.min(Math.abs(sx), 0.42);
            if (sy < 0.36) sy = 0.38;
          } else if (sz >= -0.85) {
            sx = sgn * Math.min(Math.abs(sx), 0.72);
            if (sy < 0.34) sy = 0.38;
          } else if (sz >= -2.05) {
            sx = sgn * Math.min(Math.abs(sx), 0.44);
            if (sy < 0.42) sy = 0.48;
          } else {
            sx = sgn * Math.min(Math.abs(sx), 0.54);
            if (sy < 0.52) sy = 0.62;
          }
        }
        const rad = clamp(sp.radius, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax);
        const depth = clamp(sp.depth, 0, 1);
        const scuff = clamp(sp.scuff, 0, 1);
        const kind = sp.kind === 3 ? 3 : sp.kind === 2 ? 2 : 1;
        const aspect = inferAspect(sx, sz, kind);
        spotsOut[activeCount].set(sx, sy, sz, rad);
        paramsOut[activeCount].set(depth, scuff, kind, aspect);
        const str = Math.max(depth, scuff);
        if (str > maxSpotStrength) maxSpotStrength = str;
        activeCount++;
      }
    }
  }

  // 1b. When a heavy front-corner impact (e.g. 160 km/h FL hit) lands out on the wing tip (|x| > 0.55, z > 1.80)
  //     and also damages body panels (bodyDmg > 0.20), propagate a matching abrasion onto the same-side nose shoulder
  //     if a spot slot is still free and no nose-cone spot is already present.
  if (activeCount > 0 && activeCount < DAMAGE_MAX_SPOTS && frontDmg > 0.35 && bodyDmg > 0.20) {
    let wingTipIdx = -1;
    let hasNoseSpot = false;
    for (let i = 0; i < activeCount; i++) {
      const sx = spotsOut[i].x, sz = spotsOut[i].z;
      if (sz > 1.65 && Math.abs(sx) < 0.45) hasNoseSpot = true;
      else if (sz > 1.80 && Math.abs(sx) > 0.55 && wingTipIdx < 0) wingTipIdx = i;
    }
    if (wingTipIdx >= 0 && !hasNoseSpot) {
      const sideSign = spotsOut[wingTipIdx].x >= 0 ? 1 : -1;
      const tipKind = paramsOut[wingTipIdx].z || DAMAGE_KIND.WALL;
      const rad = clamp(0.32 + frontDmg * 0.20, DAMAGE_BOUNDS.rMin, 0.54);
      const depth = clamp(frontDmg * 0.70, 0, 0.88);
      const scuff = clamp(0.45 + bodyDmg * 0.65, 0, 1);
      spotsOut[activeCount].set(sideSign * 0.18, 0.42, 2.26, rad);
      paramsOut[activeCount].set(depth, scuff, tipKind, 1.75);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
  }

  // 1c. Continuous flank-scrape propagation: because F1 wheels sit wider than the tapered sidepod,
  //     a high-speed barrier side-scrape often records spots at the front-wing tip (z > 1.5) and
  //     rear wheel/endplate (z < -1.3) on the same flank while skipping the mid-sidepod collider.
  //     When both ends (or a heavy rear-flank scrape with scuff > 0.45) exist on the same side and a
  //     spot slot is free, add a stretched sidepod/engine-cover scrape streak along that flank.
  if (activeCount > 0 && activeCount < DAMAGE_MAX_SPOTS) {
    let hasMidFlank = false;
    let rearFlankIdx = -1;
    let sameSideCount = 0;
    let flankSign = 0;
    let maxFlankScuff = 0;
    let maxFlankDepth = 0;
    let flankKind = DAMAGE_KIND.WALL;
    for (let i = 0; i < activeCount; i++) {
      const sx = spotsOut[i].x, sz = spotsOut[i].z;
      const sc = paramsOut[i].y, dp = paramsOut[i].x;
      if (Math.abs(sx) < 0.30) continue;
      const sgn = sx >= 0 ? 1 : -1;
      if (sz >= -0.95 && sz <= 0.95) hasMidFlank = true;
      if (sz < -1.15 && sc > 0.45) {
        if (rearFlankIdx < 0 || sc > maxFlankScuff) {
          rearFlankIdx = i;
          flankSign = sgn;
          flankKind = paramsOut[i].z || DAMAGE_KIND.WALL;
        }
      }
      if (flankSign === 0 || sgn === flankSign) {
        sameSideCount++;
        if (sc > maxFlankScuff) maxFlankScuff = sc;
        if (dp > maxFlankDepth) maxFlankDepth = dp;
      }
    }
    if (rearFlankIdx >= 0 && !hasMidFlank && (sameSideCount >= 2 || maxFlankScuff > 0.60)) {
      const rad = clamp(0.42 + maxFlankScuff * 0.16, DAMAGE_BOUNDS.rMin, 0.60);
      const depth = clamp(Math.max(maxFlankDepth * 1.65, maxFlankScuff * 0.36), 0.14, 0.58);
      const scuff = clamp(maxFlankScuff * 0.95, 0.40, 0.95);
      spotsOut[activeCount].set(flankSign * 0.64, 0.44, -0.18, rad);
      paramsOut[activeCount].set(depth, scuff, flankKind, 2.60);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
  }

  // 2. If no explicit spots exist (e.g. watch-mode staged crash via race/view.js makeCrashDamageState),
  //    synthesize deterministic car-local impact & tyre-mark spots from part damage & impact side.
  const overallIn = ds.overall != null
    ? clamp(ds.overall, 0, 1)
    : clamp(Math.max(frontDmg, rearDmg, bodyDmg, wheelMax * 0.8), 0, 1);

  if (activeCount === 0 && (overallIn > 0.04 || frontDmg > 0.06 || bodyDmg > 0.06 || rearDmg > 0.06)) {
    const xSign = inferImpactSideSign(ds);
    if (frontDmg > 0.08 && activeCount < DAMAGE_MAX_SPOTS) {
      const rad = clamp(0.32 + frontDmg * 0.34, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax);
      const depth = clamp(frontDmg * 0.90, 0, 1);
      const scuff = clamp(0.35 + frontDmg * 0.65, 0, 1);
      spotsOut[activeCount].set(xSign * 0.46, 0.28, 2.38, rad);
      paramsOut[activeCount].set(depth, scuff, DAMAGE_KIND.WALL, 1.30);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
    if ((bodyDmg > 0.08 || frontDmg > 0.40) && activeCount < DAMAGE_MAX_SPOTS) {
      const b = Math.max(bodyDmg, frontDmg * 0.55);
      const rad = clamp(0.34 + b * 0.30, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax);
      const depth = clamp(b * 0.78, 0, 1);
      const scuff = clamp(0.40 + b * 0.60, 0, 1);
      spotsOut[activeCount].set(xSign * 0.74, 0.44, 0.56, rad);
      paramsOut[activeCount].set(depth, scuff, DAMAGE_KIND.WALL, 2.10);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
    if ((bodyDmg > 0.24 || wheelMax > 0.22) && activeCount < DAMAGE_MAX_SPOTS) {
      const t = Math.max(bodyDmg, wheelMax);
      const rad = clamp(0.30 + t * 0.24, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax);
      const depth = clamp(t * 0.36, 0, 0.62);
      const scuff = clamp(0.55 + t * 0.45, 0, 1);
      spotsOut[activeCount].set(xSign * 0.76, 0.36, -0.34, rad);
      paramsOut[activeCount].set(depth, scuff, DAMAGE_KIND.CAR_CONTACT, 2.25);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
    if (rearDmg > 0.14 && activeCount < DAMAGE_MAX_SPOTS) {
      const rad = clamp(0.28 + rearDmg * 0.26, DAMAGE_BOUNDS.rMin, DAMAGE_BOUNDS.rMax);
      const depth = clamp(rearDmg * 0.85, 0, 1);
      const scuff = clamp(0.35 + rearDmg * 0.65, 0, 1);
      spotsOut[activeCount].set(xSign * 0.48, 0.66, -2.04, rad);
      paramsOut[activeCount].set(depth, scuff, DAMAGE_KIND.WALL, 1.35);
      maxSpotStrength = Math.max(maxSpotStrength, depth, scuff);
      activeCount++;
    }
  }

  for (let i = activeCount; i < DAMAGE_MAX_SPOTS; i++) {
    spotsOut[i].set(0, 0, 0, 0);
    paramsOut[i].set(0, 0, 0, 1);
  }

  const wingActive = fDroop > 0.004 || Math.abs(fTilt) > 0.004 || rDroop > 0.004 || Math.abs(rTilt) > 0.004;
  const activeStrength = activeCount > 0 ? clamp(Math.max(overallIn, maxSpotStrength), 0, 1) : 0;

  target.uDamageMeta.value.set(activeStrength, frontDmg, rearDmg, bodyDmg);
  target.uDamageWing.value.set(fDroop, fTilt, rDroop, rTilt);

  if (st) {
    st.lastSource = ds;
    st.lastVersion = hasVer ? ds.version : -2;
    st.lastScalar = 0;
    st.active = activeStrength > 0.004 || wingActive;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Shared GLSL ES 1.00 helpers for paint.js & materials.js carbon shaders
// ---------------------------------------------------------------------------

// Watertight car-local vertex wing droop & tilt displacement (returns delta in car-local metres).
// Executed identically on Body_shell paint, carbon, and carbon_matte primitives so wing seams stay sealed.
export const DAMAGE_VERTEX_GLSL = /* glsl */ `
vec3 evalDamageWingDeform( vec3 carPos, vec4 wing ) {
  vec3 disp = vec3( 0.0 );
  float fDroop = wing.x;
  float fTilt = wing.y;
  if ( fDroop > 0.004 || abs( fTilt ) > 0.004 ) {
    float fz = smoothstep( 2.12, 2.58, carPos.z );
    float fx = 0.28 + 0.72 * smoothstep( 0.14, 0.56, abs( carPos.x ) );
    float fw = fz * fx;
    float dy = -0.058 * fDroop * fw - carPos.x * 0.072 * fTilt * fz;
    dy = max( dy, 0.035 - carPos.y );
    disp.y += dy;
    disp.z -= 0.042 * fDroop * fw;
  }
  float rDroop = wing.z;
  float rTilt = wing.w;
  if ( rDroop > 0.004 || abs( rTilt ) > 0.004 ) {
    float rz = smoothstep( -1.86, -2.14, carPos.z );
    float ry = smoothstep( 0.44, 0.74, carPos.y );
    float rw = rz * ry;
    disp.y += -0.052 * rDroop * rw - carPos.x * 0.068 * rTilt * rw;
    disp.z += 0.030 * rDroop * rw;
  }
  return disp;
}
`;

// Analytic car-local bodywork damage evaluation (zero extra textures, fast early-out when uDamageMeta.x <= 0.005).
// Outputs:
//   dmgScuff  : abraded matte clearcoat halo & longitudinal scrape lines (0..1)
//   dmgCarbon : exposed raw dark woven 2x2 twill carbon core (0..1)
//   dmgRim    : chipped/delaminated primer-lacquer fracture lip (0..1)
//   dmgRubber : stretched dark tyre-mark rubber smear bands from tyre/wheel contact (0..1)
//   dmgGraze  : light metallic/concrete wall graze micro-streaks (0..1)
//   dmgNormal : local-space dented/crushed composite normal delta
export const DAMAGE_FRAGMENT_GLSL = /* glsl */ `
float dmgHash31( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}

float dmgNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = dmgHash31( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = dmgHash31( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = dmgHash31( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = dmgHash31( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = dmgHash31( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = dmgHash31( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = dmgHash31( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = dmgHash31( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  return mix( mix( nx00, nx10, f.y ), mix( nx01, nx11, f.y ), f.z );
}

// Procedural 2x2 diagonal twill weave in car-local metres (~16 mm tile -> 62.5 tiles/m), fades cleanly with pixel footprint.
float dmgCarbonTwill( vec3 carPos, vec3 carN ) {
  vec3 aw = abs( carN );
  vec2 uv = ( aw.y > aw.x && aw.y > aw.z ) ? carPos.xz : ( aw.x > aw.z ? carPos.zy : carPos.xy );
  vec2 cell = uv * 250.0; // 4 tows per 16 mm tile
  vec2 fw = fwidth( cell );
  float fade = 1.0 - smoothstep( 0.35, 1.25, max( fw.x, fw.y ) );
  if ( fade <= 0.01 ) return 0.5;
  vec2 id = floor( cell );
  vec2 f = fract( cell );
  float phase = mod( id.x + id.y, 4.0 );
  float isWarp = step( 1.5, phase );
  float crown = isWarp > 0.5 ? sin( f.x * 3.14159 ) : sin( f.y * 3.14159 );
  float crossShade = isWarp > 0.5 ? ( 0.72 + 0.28 * sin( f.y * 3.14159 ) ) : ( 0.72 + 0.28 * sin( f.x * 3.14159 ) );
  float weave = mix( 0.26, 0.94, crown * crossShade ) * mix( 0.82, 1.18, isWarp );
  return mix( 0.5, weave, fade );
}

struct BodyworkDamage {
  float scuff;
  float carbon;
  float rim;
  float rubber;
  float graze;
  float scratches;
  vec3 normalDelta;
};

BodyworkDamage evalBodyworkDamage(
  vec3 carPos,
  vec3 carN,
  vec4 spots[4],
  vec4 params[4],
  vec4 meta
) {
  BodyworkDamage res;
  res.scuff = 0.0;
  res.carbon = 0.0;
  res.rim = 0.0;
  res.rubber = 0.0;
  res.graze = 0.0;
  res.scratches = 0.0;
  res.normalDelta = vec3( 0.0 );

  if ( meta.x <= 0.005 ) return res;

  // Shared car-local procedural patterns computed once for all active spots (zero extra texture taps)
  float nLow = dmgNoise3( carPos * vec3( 7.2, 9.2, 4.0 ) );
  float nMid = dmgNoise3( carPos * vec3( 21.0, 26.0, 8.5 ) + vec3( 13.7, 5.1, 9.3 ) );
  float nStreak = dmgNoise3( vec3( carPos.x * 16.0, carPos.y * 58.0, carPos.z * 2.2 ) + vec3( 4.3, 17.9, 1.7 ) );
  float nFine = dmgNoise3( vec3( carPos.x * 32.0, carPos.y * 124.0, carPos.z * 4.5 ) + vec3( 9.1, 2.4, 21.3 ) );
  float nRubber = dmgNoise3( vec3( carPos.x * 14.0, carPos.y * 38.0, carPos.z * 1.6 ) + vec3( 29.1, 11.4, 6.2 ) );

  for ( int i = 0; i < 4; i++ ) {
    vec4 sp = spots[i];
    float rad = sp.w;
    if ( rad <= 0.005 ) continue;

    vec4 pr = params[i];
    float depth = pr.x;
    float scuff = pr.y;
    float kind = pr.z;
    float aspect = max( pr.w, 1.0 );

    vec3 d = carPos - sp.xyz;
    // Stretch impact ellipse longitudinally along Z (slide/airflow axis) and keep vertical wrap natural
    vec3 ds = vec3( d.x, d.y * 1.14, d.z / aspect );
    float dist = length( ds ) / rad;
    if ( dist > 1.38 ) continue;

    // Ragged delaminated contour + directional streak drag along Z
    float jagged = dist + ( nLow - 0.5 ) * 0.42 + ( nMid - 0.5 ) * 0.18 - ( nStreak - 0.5 ) * 0.16;

    // 1. Outer abraded / hazy clearcoat scuff halo + fine longitudinal scratch lines
    float sEnv = 1.0 - smoothstep( 0.44, 1.02, jagged );
    float sMask = sEnv * scuff;
    float linePat = smoothstep( 0.58, 0.88, nStreak * 0.58 + nFine * 0.42 );
    float scrMask = linePat * ( 1.0 - smoothstep( 0.20, 1.06, dist ) ) * scuff;

    // 2. Exposed dark woven carbon-fibre core (grows with impact depth)
    float coreEdge = mix( 0.16, 0.64, depth );
    float depthGate = smoothstep( 0.10, 0.28, depth );
    float cMask = ( 1.0 - smoothstep( coreEdge - 0.06, coreEdge + 0.025, jagged ) ) * depthGate;

    // 3. Torn/chipped lacquer-to-primer fracture lip around exposed carbon edge (tight & crisp)
    float rimBand = 1.0 - smoothstep( 0.008, 0.045, abs( jagged - coreEdge ) );
    float rimMask = rimBand * smoothstep( 0.16, 0.42, depth ) * ( 0.40 + 0.60 * nMid );

    // 4. Tyre-mark rubber smears (kind 2 = tyre barrier, kind 3 = wheel-to-wheel / car contact)
    float tyreW = ( kind > 2.5 ) ? 1.0 : ( ( kind > 1.5 ) ? 0.72 : 0.0 );
    float rMask = 0.0;
    if ( tyreW > 0.01 ) {
      float rib = smoothstep( 0.24, 0.76, nRubber * 0.68 + nStreak * 0.32 );
      float coreSmudge = 1.0 - smoothstep( 0.28, 0.84, jagged );
      rMask = clamp( ( sEnv * rib * 0.92 + coreSmudge * 0.52 ) * scuff * tyreW, 0.0, 1.0 );
    }

    // 5. Concrete/Armco metallic wall graze micro-streaks (kind 1)
    float wMask = 0.0;
    if ( kind > 0.5 && kind < 1.5 ) {
      float grazeLine = smoothstep( 0.66, 0.92, nStreak * 0.50 + nFine * 0.50 );
      wMask = grazeLine * sMask * ( 1.0 - cMask * 0.65 );
    }

    // 6. Dented / buckled panel normal perturbation around impact core + fibrous splinter relief
    float dentEnv = ( 1.0 - smoothstep( 0.0, 0.88, dist ) ) * ( 0.35 + 0.65 * depth );
    vec3 radial = ds / max( length( ds ), 0.02 );
    vec3 dentN = -radial * ( dentEnv * 0.24 * ( 0.6 + 0.4 * nLow ) );
    // Longitudinal scratch normal ripple + torn carbon edge lip
    vec3 scratchN = vec3( 0.0, ( nFine - 0.5 ) * ( scrMask * 0.18 + cMask * 0.28 ), ( nMid - 0.5 ) * ( cMask * 0.26 + rimMask * 0.22 ) );
    vec3 deltaN = dentN + scratchN;
    deltaN -= carN * dot( deltaN, carN );

    res.scuff = max( res.scuff, sMask );
    res.carbon = max( res.carbon, cMask );
    res.rim = max( res.rim, rimMask );
    res.rubber = max( res.rubber, rMask );
    res.graze = max( res.graze, wMask );
    res.scratches = max( res.scratches, scrMask );
    res.normalDelta += deltaN;
  }

  return res;
}
`;
