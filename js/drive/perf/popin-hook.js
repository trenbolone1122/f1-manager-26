// Zero-cost-when-off pop-in & streaming audit hook.
// Enabled ONLY when ?popinAudit=1 is present in the page URL.
// Tracks LOD switches, visibility toggles, chunk builds, late GPU uploads,
// late shader links, frame hitches, flora/pitcrew/barrier/floodlight scene diffs,
// and pixel-aligned before/after frame crops for the worst visible events.
import * as THREE from 'three';

export const POPIN_AUDIT_ON = typeof location !== 'undefined' &&
  /(?:[?&])popinAudit=1(?:&|$)/.test(location.search || '');

const NO_CAPTURE = typeof location !== 'undefined' &&
  /(?:[?&])popinNoCapture=1(?:&|$)/.test(location.search || '');

const REF_W = 1920;
const REF_H = 1080;
const MAX_EVENTS = 25000;
const MAX_CAPTURES = 36;
const CROP_W = 160;
const CROP_H = 120;
const SNAP_W = 960;
const SNAP_H = 540;

function geoTris(geo) {
  if (!geo) return 0;
  if (geo.index) return (geo.index.count / 3) | 0;
  const pos = geo.attributes && geo.attributes.position;
  return pos ? ((pos.count / 3) | 0) : 0;
}

function classifyMesh(obj) {
  let p = obj;
  let rootName = '';
  while (p) {
    const n = String(p.name || '');
    if (n === 'procedural-barriers') return 'barrier';
    if (n === 'kit-floodlights') return 'floodlight';
    if (n === 'pit-lane' || n === 'pit-crew' || n.startsWith('pitcrew') || n.startsWith('Crew_') || n.startsWith('Eq_')) return 'pit_crew';
    if (n === 'safety-car') return 'safety_car';
    if (n === 'procedural-structures') return 'structure_mesh';
    if (n === 'place-far' || n === 'place-near') return 'place_mesh';
    if (n === 'procedural-nature' || n === 'nature') return 'nature_mesh';
    if (n === 'trackside-props') return 'trackside_prop';
    if (n) rootName = n;
    p = p.parent;
  }
  const on = String(obj.name || '').toLowerCase();
  if (on.includes('barrier') || on.includes('fence')) return 'barrier';
  if (on.includes('flood')) return 'floodlight';
  if (on.includes('crew') || on.includes('pit_')) return 'pit_crew';
  if (on.includes('safety')) return 'safety_car';
  return rootName ? `mesh:${rootName}` : 'mesh';
}

function createPopinAudit() {
  let phase = 'boot';
  let frame = 0;
  let readyAtMs = 0;
  let inMirrorPass = false;
  let stageRef = null;
  let lastRenderEndMs = 0;

  const events = [];
  const thisFrameEvents = [];
  const hitches = [];
  const glLinks = [];
  const glUploads = [];
  const frameDts = [];
  let sumCalls = 0, maxCalls = 0, sumTris = 0, maxTris = 0, renderSamples = 0;
  let frameCalls = 0, frameTris = 0, inPostRender = false;
  const captures = []; // bounded top MAX_CAPTURES worst events with before/after crops
  const captureCountByKey = new Map();
  const classSummary = Object.create(null);

  // Camera state tracking for aligned before/after crops and cut detection
  let hasPrevFrame = false;
  let isCamCut = true;
  let prevFov = 0;
  const prevCamPos = new THREE.Vector3();
  const curCamPos = new THREE.Vector3();
  const prevCamDir = new THREE.Vector3();
  const curCamDir = new THREE.Vector3();
  const prevProjScreen = new THREE.Matrix4();
  const curProjScreen = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const tmpV = new THREE.Vector3();
  const tmpS = new THREE.Sphere();
  const tmpBox = new THREE.Box3();

  // Offscreen canvases for before/after frame capture (lazily allocated)
  let prevCanvas = null;
  let prevCtx = null;
  let scratchBefore = null;
  let scratchBeforeCtx = null;
  let scratchAfter = null;
  let scratchAfterCtx = null;

  // Scene-diff state for uninstrumented / external-owner subsystems
  const meshVisState = new WeakMap();
  const meshCountState = new WeakMap();
  const meshWorldInfo = new WeakMap();
  const meshInstKeys = new WeakMap();
  let prevFlora = new Map();
  let curFlora = new Map();
  const hookedGl = new WeakSet();

  function ensureClassRec(cls) {
    let rec = classSummary[cls];
    if (!rec) {
      rec = {
        total: 0,
        visible: 0,
        visibleOver3px: 0,
        nonFadeOver3px: 0,
        worstProjH: 0,
        worstDiffMean: 0,
        worstDiffP95: 0,
        byKind: Object.create(null),
      };
      classSummary[cls] = rec;
    }
    return rec;
  }

  function ensureCanvases(w, h) {
    if (typeof document === 'undefined') return false;
    if (!prevCanvas) {
      prevCanvas = document.createElement('canvas');
      prevCanvas.width = w;
      prevCanvas.height = h;
      prevCtx = prevCanvas.getContext('2d', { alpha: false });
      scratchBefore = document.createElement('canvas');
      scratchBefore.width = CROP_W;
      scratchBefore.height = CROP_H;
      scratchBeforeCtx = scratchBefore.getContext('2d', { willReadFrequently: true, alpha: false });
      scratchAfter = document.createElement('canvas');
      scratchAfter.width = CROP_W;
      scratchAfter.height = CROP_H;
      scratchAfterCtx = scratchAfter.getContext('2d', { willReadFrequently: true, alpha: false });
    } else if (prevCanvas.width !== w || prevCanvas.height !== h) {
      prevCanvas.width = w;
      prevCanvas.height = h;
    }
    return !!(prevCtx && scratchBeforeCtx && scratchAfterCtx);
  }

  function projectBounds(pos, radius, height, projMat, camPos) {
    const x = pos[0], y = pos[1], z = pos[2];
    const r = Math.max(0.25, radius || 1.0);
    const h = Math.max(0.25, height || (r * 2));
    const dx = x - camPos.x;
    const dy = y - camPos.y;
    const dz = z - camPos.z;
    const dist = Math.hypot(dx, dy, dz);

    // Project 8 corners of an upright bounding box around (x, y, z)
    const hr = Math.min(r, Math.max(0.4, r));
    const hh = h * 0.5;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let anyFront = false;
    let allBehind = true;

    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sy = -1; sy <= 1; sy += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
          tmpV.set(x + sx * hr, y + sy * hh, z + sz * hr);
          const e = projMat.elements;
          const cw = e[3] * tmpV.x + e[7] * tmpV.y + e[11] * tmpV.z + e[15];
          if (cw <= 0.1) continue;
          allBehind = false;
          const cx = (e[0] * tmpV.x + e[4] * tmpV.y + e[8] * tmpV.z + e[12]) / cw;
          const cy = (e[1] * tmpV.x + e[5] * tmpV.y + e[9] * tmpV.z + e[13]) / cw;
          const cz = (e[2] * tmpV.x + e[6] * tmpV.y + e[10] * tmpV.z + e[14]) / cw;
          if (cz >= -1.0 && cz <= 1.0) anyFront = true;
          const px = (cx * 0.5 + 0.5) * REF_W;
          const py = (0.5 - cy * 0.5) * REF_H;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
    }

    if (allBehind || !Number.isFinite(minX)) {
      return { dist, projH: 0, projW: 0, inFrustum: false, rect: null };
    }

    const rawW = Math.max(0, maxX - minX);
    const rawH = Math.max(0, maxY - minY);
    const clippedX0 = Math.max(0, Math.min(REF_W, minX));
    const clippedY0 = Math.max(0, Math.min(REF_H, minY));
    const clippedX1 = Math.max(0, Math.min(REF_W, maxX));
    const clippedY1 = Math.max(0, Math.min(REF_H, maxY));
    const onScreen = anyFront && clippedX1 > clippedX0 + 0.5 && clippedY1 > clippedY0 + 0.5;

    // Also validate against camera frustum sphere
    tmpS.center.set(x, y, z);
    tmpS.radius = Math.max(r, hh);
    const inFrust = onScreen && frustum.intersectsSphere(tmpS);

    // Analytical vertical height fallback in case corners clipped near plane
    let projH = rawH;
    const cam = stageRef && stageRef.camera;
    if (cam && dist > 0.5 && (projH > REF_H * 2 || !Number.isFinite(projH))) {
      const f = (REF_H * 0.5) / Math.tan((cam.fov * Math.PI) / 360);
      projH = Math.min(REF_H, (h / Math.max(0.5, dist)) * f);
    }

    return {
      dist: +dist.toFixed(2),
      projH: +Math.min(REF_H * 1.5, projH).toFixed(2),
      projW: +Math.min(REF_W * 1.5, rawW).toFixed(2),
      inFrustum: inFrust,
      rect: inFrust ? [
        Math.round(clippedX0),
        Math.round(clippedY0),
        Math.round(clippedX1),
        Math.round(clippedY1),
      ] : null,
    };
  }

  function checkUnoccluded(pos, height) {
    if (!stageRef || !stageRef.track || !stageRef.track.terrain || typeof stageRef.track.terrain.heightAt !== 'function') {
      return true;
    }
    const cam = stageRef.camera;
    if (!cam) return true;
    const terrain = stageRef.track.terrain;
    const x0 = cam.position.x, y0 = cam.position.y, z0 = cam.position.z;
    const x1 = pos[0], y1 = pos[1] + Math.max(0.5, (height || 2) * 0.45), z1 = pos[2];
    // Sample 4 points along ray from camera to upper body of object; if terrain blocks LOS by > 1.8m, mark occluded.
    for (let k = 1; k <= 4; k++) {
      const t = k / 5;
      const sx = x0 + (x1 - x0) * t;
      const sy = y0 + (y1 - y0) * t;
      const sz = z0 + (z1 - z0) * t;
      const th = terrain.heightAt(sx, sz);
      if (Number.isFinite(th) && th > sy + 1.8) return false;
    }
    return true;
  }

  function currentMeta() {
    const perf = stageRef && stageRef.perf;
    const getCam = stageRef && stageRef.getCamMode;
    return {
      tier: perf ? perf.tier : (stageRef ? stageRef.quality : 'unknown'),
      shed: perf && perf.governor ? perf.governor.shedLevel : 0,
      cam: typeof getCam === 'function' ? getCam() : 'unknown',
    };
  }

  function finalizeEventMetrics(rec) {
    const cam = stageRef && stageRef.camera;
    if (cam && rec.pos) {
      const p = projectBounds(rec.pos, rec.radius, rec.height, curProjScreen, cam.position);
      rec.dist = p.dist;
      rec.projH = p.projH;
      rec.projW = p.projW;
      rec.inFrustum = p.inFrustum;
      rec.rect = p.rect;
      if (rec.inFrustum && rec.projH >= 2.0) {
        rec.unoccluded = checkUnoccluded(rec.pos, rec.height || (rec.radius ? rec.radius * 2 : 2));
      } else {
        rec.unoccluded = rec.inFrustum;
      }
    }
    rec.isCamCut = isCamCut;
    const cs = ensureClassRec(rec.cls);
    cs.total++;
    cs.byKind[rec.kind] = (cs.byKind[rec.kind] || 0) + 1;
    if (rec.inFrustum && rec.unoccluded && !rec.isCamCut) {
      cs.visible++;
      if (rec.projH > cs.worstProjH) cs.worstProjH = rec.projH;
      if (rec.projH > 3.0) {
        cs.visibleOver3px++;
        if (!rec.ditherFade) cs.nonFadeOver3px++;
      }
    }
    rec._finalized = true;
  }

  function log(ev) {
    if (phase !== 'ready' || inMirrorPass) return null;
    const meta = currentMeta();
    const tSec = readyAtMs ? +((performance.now() - readyAtMs) / 1000).toFixed(3) : 0;
    const rec = {
      frame,
      t: tSec,
      kind: ev.kind || 'lod_switch',
      cls: ev.cls || 'unknown',
      id: String(ev.id || ''),
      dist: ev.dist ?? -1,
      projH: ev.projH ?? 0,
      projW: ev.projW ?? 0,
      inFrustum: ev.inFrustum ?? false,
      unoccluded: ev.unoccluded ?? true,
      isCamCut,
      rect: ev.rect || null,
      pos: ev.pos ? [+ev.pos[0].toFixed(1), +ev.pos[1].toFixed(1), +ev.pos[2].toFixed(1)] : null,
      radius: ev.radius != null ? +Number(ev.radius).toFixed(2) : null,
      height: ev.height != null ? +Number(ev.height).toFixed(2) : null,
      lodBefore: ev.lodBefore ?? null,
      lodAfter: ev.lodAfter ?? null,
      visBefore: ev.visBefore ?? null,
      visAfter: ev.visAfter ?? null,
      trisBefore: ev.trisBefore ?? 0,
      trisAfter: ev.trisAfter ?? 0,
      ditherFade: !!ev.ditherFade,
      fadeAlpha: ev.fadeAlpha != null ? +Number(ev.fadeAlpha).toFixed(3) : null,
      ms: ev.ms != null ? +Number(ev.ms).toFixed(2) : null,
      detail: ev.detail || null,
      tier: meta.tier,
      shed: meta.shed,
      cam: meta.cam,
      pixelDiff: null,
      _finalized: false,
    };

    if (events.length < MAX_EVENTS) {
      events.push(rec);
    }
    thisFrameEvents.push(rec);
    return rec;
  }

  function scanFlora(natureGroup) {
    if (!natureGroup) return;
    curFlora.clear();

    natureGroup.traverse((m) => {
      if (!m || !m.isInstancedMesh || !m.visible || m.count <= 0) return;
      for (let p = m.parent; p && p !== natureGroup; p = p.parent) if (!p.visible) return;
      const name = String(m.name || '');
      let cls = 'tree';
      let lod = 0;
      let species = name;
      if (name.includes('grass') || name.includes('turf') || name.includes('meadow') || name.includes('verge')) {
        cls = 'grass';
      } else if (name.includes('bush') || name.includes('shrub') || name.includes('hedge')) {
        cls = 'bush';
        if (name.includes('_L1')) lod = 1;
      } else {
        if (name.includes('_wood')) return; // pair tracked via foliage mesh to avoid 2x counting every tree
        if (name.includes('_L0')) lod = 0;
        else if (name.includes('_L1')) lod = 1;
        else if (name.includes('_L2')) lod = 2;
        const idx = name.indexOf('_L');
        if (idx > 0) species = name.slice(0, idx);
      }

      const geo = m.geometry;
      if (geo && !geo.boundingBox) geo.computeBoundingBox();
      const baseH = geo && geo.boundingBox ? Math.max(0.3, geo.boundingBox.max.y - geo.boundingBox.min.y) : (cls === 'grass' ? 0.5 : cls === 'bush' ? 1.5 : 8.0);
      const baseR = geo && geo.boundingBox
        ? Math.max(0.3, Math.hypot(geo.boundingBox.max.x - geo.boundingBox.min.x, geo.boundingBox.max.z - geo.boundingBox.min.z) * 0.5)
        : baseH * 0.4;
      const trisPerInst = geoTris(geo);
      const arr = m.instanceMatrix.array;
      const fadeAttr = geo && geo.attributes && geo.attributes.aInstFadeOut;
      const fadeArr = fadeAttr ? fadeAttr.array : null;
      const count = m.count;
      const stride = (cls === 'grass' && count > 1500) ? Math.ceil(count / 1500) : 1;

      for (let k = 0; k < count; k += stride) {
        const off = k * 16;
        const wx = arr[off + 12];
        const wy = arr[off + 13];
        const wz = arr[off + 14];
        const sxy = Math.hypot(arr[off], arr[off + 1], arr[off + 2]) || 1;
        const sy = Math.hypot(arr[off + 4], arr[off + 5], arr[off + 6]) || 1;
        const fadeOut = fadeArr ? fadeArr[k] : 0;
        const alpha = Math.max(0, Math.min(1, 1 - fadeOut));
        if (alpha <= 0.01) continue;

        const key = `${cls}|${species}|${Math.round(wx * 2)}|${Math.round(wz * 2)}`;
        const h = baseH * sy;
        const r = Math.max(baseR * sxy, h * 0.35);
        const existing = curFlora.get(key);
        if (!existing) {
          curFlora.set(key, {
            cls, species, wx, wy: wy + h * 0.5, wz, h, r,
            lod, alpha, tris: trisPerInst,
            crossFading: false,
            lods: 1 << lod,
          });
        } else {
          // Both LODs present simultaneously = cross-fading!
          existing.crossFading = true;
          existing.lods |= (1 << lod);
          if (alpha > existing.alpha) {
            existing.lod = lod;
            existing.alpha = alpha;
            existing.tris = trisPerInst;
          }
        }
      }
    });

    if (prevFlora.size > 0) {
      // Check new appearances & LOD switches
      for (const [key, cur] of curFlora.entries()) {
        const prev = prevFlora.get(key);
        if (!prev) {
          // Newly appeared! If alpha > 0.30 on first frame, it popped in without gradual fade.
          const isFadeIn = cur.alpha <= 0.30;
          log({
            kind: 'vis_toggle',
            cls: cur.cls,
            id: `${cur.species}@${Math.round(cur.wx)},${Math.round(cur.wz)}`,
            pos: [cur.wx, cur.wy, cur.wz],
            radius: cur.r,
            height: cur.h,
            visBefore: false,
            visAfter: true,
            lodAfter: cur.lod,
            trisBefore: 0,
            trisAfter: cur.tris,
            ditherFade: isFadeIn,
            fadeAlpha: cur.alpha,
          });
        } else if (prev.lod !== cur.lod) {
          // LOD switched! Check if cross-fade overlapped smoothly or snapped.
          const smooth = cur.crossFading || prev.crossFading;
          log({
            kind: 'lod_switch',
            cls: cur.cls,
            id: `${cur.species}@${Math.round(cur.wx)},${Math.round(cur.wz)}`,
            pos: [cur.wx, cur.wy, cur.wz],
            radius: cur.r,
            height: cur.h,
            lodBefore: prev.lod,
            lodAfter: cur.lod,
            trisBefore: prev.tris,
            trisAfter: cur.tris,
            ditherFade: smooth,
            fadeAlpha: cur.alpha,
          });
        }
      }
      // Check sudden disappearances (when prev alpha > 0.30 and vanished immediately)
      for (const [key, prev] of prevFlora.entries()) {
        if (!curFlora.has(key)) {
          const smoothOut = prev.alpha <= 0.30;
          log({
            kind: 'vis_toggle',
            cls: prev.cls,
            id: `${prev.species}@${Math.round(prev.wx)},${Math.round(prev.wz)}`,
            pos: [prev.wx, prev.wy, prev.wz],
            radius: prev.r,
            height: prev.h,
            visBefore: true,
            visAfter: false,
            lodBefore: prev.lod,
            trisBefore: prev.tris,
            trisAfter: 0,
            ditherFade: smoothOut,
            fadeAlpha: prev.alpha,
          });
        }
      }
    }

    const tmp = prevFlora;
    prevFlora = curFlora;
    curFlora = tmp;
  }

  function getMeshWorldBounds(obj) {
    let info = meshWorldInfo.get(obj);
    const isStatic = obj.matrixWorldAutoUpdate === false && info;
    if (isStatic) return info;
    const geo = obj.geometry;
    if (!geo) return null;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox || geo.boundingBox.isEmpty()) return null;
    tmpBox.copy(geo.boundingBox).applyMatrix4(obj.matrixWorld);
    tmpBox.getCenter(tmpV);
    const sx = tmpBox.max.x - tmpBox.min.x;
    const sy = tmpBox.max.y - tmpBox.min.y;
    const sz = tmpBox.max.z - tmpBox.min.z;
    info = {
      pos: [tmpV.x, tmpV.y, tmpV.z],
      height: Math.max(0.3, sy),
      radius: Math.max(0.3, Math.hypot(sx, sy, sz) * 0.5),
      tris: geoTris(geo),
    };
    meshWorldInfo.set(obj, info);
    return info;
  }

  function scanSceneDiff(scene) {
    if (!scene) return;
    const propsGroup = stageRef && stageRef.getPropsGroup ? stageRef.getPropsGroup() : null;
    const natureGroup = stageRef && stageRef.getNatureGroup ? stageRef.getNatureGroup() : null;

    if (natureGroup) {
      scanFlora(natureGroup);
    }

    // Track visibility / instanced-count toggles on barriers, floodlights, pit crew, safety car, etc.
    const scanSubtree = (root, clsOverride) => {
      if (!root) return;
      root.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.geometry) return;
        const cls = clsOverride || classifyMesh(obj);
        // Skip subsystems that log directly with higher precision
        if (cls === 'structure_mesh' || cls === 'place_mesh' || cls === 'nature_mesh') return;

        // Effective visibility walking parents
        let effVis = true;
        for (let p = obj; p; p = p.parent) {
          if (!p.visible) { effVis = false; break; }
        }
        const prevVis = meshVisState.get(obj);
        const curCount = obj.isInstancedMesh ? obj.count : (effVis ? 1 : 0);
        const prevCount = meshCountState.get(obj);

        if (prevVis !== undefined && effVis !== prevVis) {
          const b = getMeshWorldBounds(obj);
          if (b) {
            const tris = obj.isInstancedMesh ? b.tris * Math.max(1, curCount) : b.tris;
            log({
              kind: 'vis_toggle',
              cls,
              id: obj.name || `${cls}#${obj.id}`,
              pos: b.pos,
              radius: b.radius,
              height: b.height,
              visBefore: prevVis,
              visAfter: effVis,
              trisBefore: prevVis ? tris : 0,
              trisAfter: effVis ? tris : 0,
            });
          }
        } else if (obj.isInstancedMesh && effVis && prevCount !== undefined && cls === 'pit_crew') {
          // Track exact added/removed pit-crew instance coordinates so distance & screen rect are exact
          const arr = obj.instanceMatrix && obj.instanceMatrix.array;
          const prevMap = meshInstKeys.get(obj);
          const curMap = new Map();
          if (arr && curCount > 0) {
            const lim = Math.min(curCount, 256);
            for (let k = 0; k < lim; k++) {
              const ox = arr[k * 16 + 12], oy = arr[k * 16 + 13], oz = arr[k * 16 + 14];
              const key = `${Math.round(ox * 2)}|${Math.round(oz * 2)}`;
              if (!curMap.has(key)) curMap.set(key, [ox, oy + 0.9, oz]);
            }
          }
          if (prevMap && curCount !== prevCount) {
            const trisPer = geoTris(obj.geometry);
            let logged = 0;
            for (const [k, p] of curMap.entries()) {
              if (!prevMap.has(k) && logged < 4) {
                logged++;
                log({
                  kind: 'vis_toggle',
                  cls: 'pit_crew',
                  id: `${obj.name || 'crew'}@${k}`,
                  pos: p,
                  radius: 0.95,
                  height: 1.75,
                  visBefore: false,
                  visAfter: true,
                  trisBefore: 0,
                  trisAfter: trisPer,
                });
              }
            }
            for (const [k, p] of prevMap.entries()) {
              if (!curMap.has(k) && logged < 6) {
                logged++;
                log({
                  kind: 'vis_toggle',
                  cls: 'pit_crew',
                  id: `${obj.name || 'crew'}@${k}`,
                  pos: p,
                  radius: 0.95,
                  height: 1.75,
                  visBefore: true,
                  visAfter: false,
                  trisBefore: trisPer,
                  trisAfter: 0,
                });
              }
            }
          }
          meshInstKeys.set(obj, curMap);
        }
        meshVisState.set(obj, effVis);
        meshCountState.set(obj, curCount);
      });
    };

    if (propsGroup) {
      for (let i = 0; i < propsGroup.children.length; i++) {
        const ch = propsGroup.children[i];
        if (!ch) continue;
        if (ch.name === 'procedural-barriers') scanSubtree(ch, 'barrier');
        else if (ch.name === 'kit-floodlights') scanSubtree(ch, 'floodlight');
        else if (ch.name !== 'procedural-structures') scanSubtree(ch, 'trackside_prop');
      }
    }
    // Pit crew & safety car live directly under scene
    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      if (!ch) continue;
      if (ch.name === 'safety-car') scanSubtree(ch, 'safety_car');
      else if (ch.name === 'pit-lane' || ch.name === 'pit-crew' || (ch.name && ch.name.toLowerCase().includes('crew'))) scanSubtree(ch, 'pit_crew');
    }
  }

  function computeCropDiff(webglCanvas, ev) {
    const w = webglCanvas.width;
    const h = webglCanvas.height;
    if (!w || !h || !ensureCanvases(SNAP_W, SNAP_H) || !hasPrevFrame || !ev.pos || !ev.rect) return null;

    // Project object center on prev frame and cur frame to pixel-register the moving crop
    const curProj = projectBounds(ev.pos, ev.radius, ev.height, curProjScreen, curCamPos);
    const prevProj = projectBounds(ev.pos, ev.radius, ev.height, prevProjScreen, prevCamPos);
    const rCur = curProj.rect || ev.rect;
    if (!rCur) return null;

    // prevCanvas is snapped at SNAP_W x SNAP_H; webglCanvas is w x h
    const sw = prevCanvas.width;
    const sh = prevCanvas.height;
    const sxW = w / REF_W, syW = h / REF_H;
    const sxP = sw / REF_W, syP = sh / REF_H;
    const rx0 = rCur[0] * sxW, ry0 = rCur[1] * syW, rx1 = rCur[2] * sxW, ry1 = rCur[3] * syW;
    const rw = Math.max(4, rx1 - rx0);
    const rh = Math.max(4, ry1 - ry0);
    const pad = Math.max(20, Math.round(Math.max(rw, rh) * 0.45));

    // Keep crop aspect matching CROP_W:CROP_H (4:3)
    let cw = Math.min(w, Math.max(64, Math.round(rw + pad * 2)));
    let ch = Math.min(h, Math.max(48, Math.round(rh + pad * 2)));
    if (cw / ch > CROP_W / CROP_H) ch = Math.min(h, Math.round(cw * (CROP_H / CROP_W)));
    else cw = Math.min(w, Math.round(ch * (CROP_W / CROP_H)));

    const curCx = (rx0 + rx1) * 0.5;
    const curCy = (ry0 + ry1) * 0.5;
    const prevCx = prevProj.rect ? ((prevProj.rect[0] + prevProj.rect[2]) * 0.5 * sxP) : (curCx * (sw / w));
    const prevCy = prevProj.rect ? ((prevProj.rect[1] + prevProj.rect[3]) * 0.5 * syP) : (curCy * (sh / h));
    const cwP = Math.max(16, Math.min(sw, Math.round(cw * (sw / w))));
    const chP = Math.max(12, Math.min(sh, Math.round(ch * (sh / h))));

    const curX0 = Math.max(0, Math.min(w - cw, Math.round(curCx - cw * 0.5)));
    const curY0 = Math.max(0, Math.min(h - ch, Math.round(curCy - ch * 0.5)));
    const prevX0 = Math.max(0, Math.min(sw - cwP, Math.round(prevCx - cwP * 0.5)));
    const prevY0 = Math.max(0, Math.min(sh - chP, Math.round(prevCy - chP * 0.5)));

    scratchBeforeCtx.drawImage(prevCanvas, prevX0, prevY0, cwP, chP, 0, 0, CROP_W, CROP_H);
    scratchAfterCtx.drawImage(webglCanvas, curX0, curY0, cw, ch, 0, 0, CROP_W, CROP_H);

    // Compute pixel diff strictly inside the object's mapped bounding rectangle within the crop
    const bx0 = Math.max(0, Math.min(CROP_W - 1, Math.floor(((rx0 - curX0) / cw) * CROP_W)));
    const by0 = Math.max(0, Math.min(CROP_H - 1, Math.floor(((ry0 - curY0) / ch) * CROP_H)));
    const bx1 = Math.max(bx0 + 1, Math.min(CROP_W, Math.ceil(((rx1 - curX0) / cw) * CROP_W)));
    const by1 = Math.max(by0 + 1, Math.min(CROP_H, Math.ceil(((ry1 - curY0) / ch) * CROP_H)));

    const imgA = scratchBeforeCtx.getImageData(0, 0, CROP_W, CROP_H).data;
    const imgB = scratchAfterCtx.getImageData(0, 0, CROP_W, CROP_H).data;

    let sum = 0;
    let maxD = 0;
    let changed = 0;
    let count = 0;
    const diffs = [];
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const i = (y * CROP_W + x) * 4;
        const d = (Math.abs(imgA[i] - imgB[i]) + Math.abs(imgA[i + 1] - imgB[i + 1]) + Math.abs(imgA[i + 2] - imgB[i + 2])) / 3;
        sum += d;
        if (d > maxD) maxD = d;
        if (d > 12) changed++;
        diffs.push(d);
        count++;
      }
    }
    diffs.sort((a, b) => a - b);
    const mean = count ? sum / count : 0;
    const p95 = count ? diffs[Math.min(count - 1, Math.floor(count * 0.95))] : 0;
    const changedPct = count ? (changed / count) * 100 : 0;

    return {
      mean: +mean.toFixed(2),
      p95: +p95.toFixed(2),
      max: +maxD.toFixed(1),
      changedPct: +changedPct.toFixed(1),
      boxInCrop: [bx0, by0, bx1, by1],
      cropRect: [curX0, curY0, cw, ch],
    };
  }

  function maybeSaveCapture(webglCanvas, ev) {
    const score = ev.projH * (ev.ditherFade ? 0.45 : 1.0) * (ev.kind === 'vis_toggle' || ev.kind === 'lod_switch' || ev.kind === 'chunk_build' ? 1.2 : 1.0);
    // Deduplicate: keep at most 3 captures per (cls, id) so contact sheet shows diverse offenders
    const key = `${ev.cls}|${ev.id}`;
    const existingForKey = captureCountByKey.get(key) || 0;
    if (existingForKey >= 2 && captures.length >= MAX_CAPTURES) return;
    if (captures.length >= MAX_CAPTURES && score <= captures[captures.length - 1].score) return;

    const diff = computeCropDiff(webglCanvas, ev);
    if (!diff) return;
    ev.pixelDiff = diff;
    const cs = ensureClassRec(ev.cls);
    if (diff.mean > cs.worstDiffMean) cs.worstDiffMean = diff.mean;
    if (diff.p95 > cs.worstDiffP95) cs.worstDiffP95 = diff.p95;

    // Weight final ranking by BOTH projected height and actual visual pixel diff
    const rankScore = score * (0.35 + Math.min(2.5, diff.mean / 12));
    if (captures.length >= MAX_CAPTURES && rankScore <= captures[captures.length - 1].score) return;

    const beforeUrl = scratchBefore.toDataURL('image/jpeg', 0.80);
    const afterUrl = scratchAfter.toDataURL('image/jpeg', 0.80);

    captures.push({
      score: +rankScore.toFixed(2),
      key,
      event: ev,
      diff,
      beforeUrl,
      afterUrl,
    });
    captureCountByKey.set(key, existingForKey + 1);
    captures.sort((a, b) => b.score - a.score);
    if (captures.length > MAX_CAPTURES) {
      const dropped = captures.pop();
      if (dropped) {
        const n = (captureCountByKey.get(dropped.key) || 1) - 1;
        captureCountByKey.set(dropped.key, Math.max(0, n));
      }
    }
  }

  function installWebGLHooks(renderer) {
    if (!renderer || typeof renderer.getContext !== 'function') return;
    const gl = renderer.getContext();
    if (!gl || hookedGl.has(gl)) return;
    hookedGl.add(gl);

    const origLink = gl.linkProgram.bind(gl);
    gl.linkProgram = function (prog) {
      const t0 = performance.now();
      const res = origLink(prog);
      const dt = performance.now() - t0;
      if (phase === 'ready') {
        const entry = { frame, t: +((performance.now() - readyAtMs) / 1000).toFixed(3), dt: +dt.toFixed(2) };
        glLinks.push(entry);
        log({ kind: 'shader_link', cls: 'shader_link', id: `link#${glLinks.length}`, ms: dt, inFrustum: true, unoccluded: true, projH: 0 });
      }
      return res;
    };

    const origTex2D = gl.texImage2D.bind(gl);
    gl.texImage2D = function (...args) {
      const t0 = performance.now();
      const res = origTex2D(...args);
      const dt = performance.now() - t0;
      if (phase === 'ready') {
        const src = args[args.length - 1];
        const w = args.length >= 9 ? args[3] : ((src && (src.naturalWidth || src.videoWidth || src.width)) || 0);
        const h = args.length >= 9 ? args[4] : ((src && (src.naturalHeight || src.videoHeight || src.height)) || 0);
        if (w >= 16 && h >= 16) {
          glUploads.push({ frame, op: 'texImage2D', w, h, dt: +dt.toFixed(2) });
          log({ kind: 'late_upload', cls: 'gpu_tex_upload', id: `tex2d_${w}x${h}`, ms: dt, detail: `${w}x${h}` });
        }
      }
      return res;
    };

    if (typeof gl.compressedTexImage2D === 'function') {
      const origComp = gl.compressedTexImage2D.bind(gl);
      gl.compressedTexImage2D = function (...args) {
        const t0 = performance.now();
        const res = origComp(...args);
        const dt = performance.now() - t0;
        if (phase === 'ready') {
          const w = args[3] || 0, h = args[4] || 0;
          if (w >= 16 && h >= 16) {
            glUploads.push({ frame, op: 'compressedTexImage2D', w, h, dt: +dt.toFixed(2) });
            log({ kind: 'late_upload', cls: 'gpu_tex_upload', id: `ctex_${w}x${h}`, ms: dt, detail: `${w}x${h}` });
          }
        }
        return res;
      };
    }

    const origBufData = gl.bufferData.bind(gl);
    gl.bufferData = function (target, data, usage) {
      const t0 = performance.now();
      const res = origBufData(target, data, usage);
      const dt = performance.now() - t0;
      if (phase === 'ready' && usage !== gl.DYNAMIC_DRAW) {
        const bytes = typeof data === 'number' ? data : (data && data.byteLength ? data.byteLength : 0);
        if (bytes >= 8192) {
          glUploads.push({ frame, op: 'bufferData', bytes, dt: +dt.toFixed(2) });
          log({ kind: 'late_upload', cls: 'gpu_geo_upload', id: `vbo_${Math.round(bytes / 1024)}KB`, ms: dt, detail: `${bytes}B` });
        }
      }
      return res;
    };
  }

  function onBeforeRender(scene, camera) {
    if (phase !== 'ready' || inMirrorPass) return;
    frame++;
    camera.updateMatrixWorld();
    curCamPos.copy(camera.position);
    camera.getWorldDirection(curCamDir);
    curProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(curProjScreen);

    if (!hasPrevFrame) {
      isCamCut = true;
    } else {
      const jump = curCamPos.distanceTo(prevCamPos);
      const cosAng = curCamDir.dot(prevCamDir);
      const fovJump = Math.abs((camera.fov || 0) - prevFov);
      isCamCut = jump > 5.0 || cosAng < 0.99 || fovJump > 0.5;
    }

    frameCalls = 0;
    frameTris = 0;
    inPostRender = true;
    scanSceneDiff(scene);

    // Finalize projection & summary stats for all events recorded on this frame using finalized camera pose
    for (let i = 0; i < thisFrameEvents.length; i++) {
      const rec = thisFrameEvents[i];
      if (!rec._finalized) finalizeEventMetrics(rec);
    }
  }

  function onAfterRender(webglCanvas, camera) {
    if (phase !== 'ready' || inMirrorPass) return;
    inPostRender = false;
    const now = performance.now();
    // Finalize any events logged during render (e.g. late shader link / upload)
    for (let i = 0; i < thisFrameEvents.length; i++) {
      const rec = thisFrameEvents[i];
      if (!rec._finalized) finalizeEventMetrics(rec);
    }
    if (frameCalls > 0 || frameTris > 0) {
      sumCalls += frameCalls;
      sumTris += frameTris;
      if (frameCalls > maxCalls) maxCalls = frameCalls;
      if (frameTris > maxTris) maxTris = frameTris;
      renderSamples++;
    }
    if (lastRenderEndMs > 0) {
      const dtMs = now - lastRenderEndMs;
      if (frameDts.length < 30000) frameDts.push(+dtMs.toFixed(2));
      if (dtMs > 50.0) {
        const causes = thisFrameEvents
          .filter(e => e.kind === 'chunk_build' || e.kind === 'late_upload' || e.kind === 'shader_link' || e.kind === 'tier_drop' || e.kind === 'lod_switch')
          .slice(0, 8)
          .map(e => `${e.kind}:${e.cls}:${e.id}`);
        hitches.push({
          frame,
          t: readyAtMs ? +((now - readyAtMs) / 1000).toFixed(3) : 0,
          dtMs: +dtMs.toFixed(2),
          causes,
        });
      }
    }
    lastRenderEndMs = now;

    // Evaluate before/after crops for up to 3 worst visible unoccluded events on this frame
    if (!NO_CAPTURE && hasPrevFrame && !isCamCut && thisFrameEvents.length > 0 && webglCanvas) {
      const candidates = thisFrameEvents.filter(e => e.inFrustum && e.unoccluded && e.projH >= 2.0 && e.rect && e.pos);
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.projH - a.projH);
        const lim = Math.min(3, candidates.length);
        for (let i = 0; i < lim; i++) {
          maybeSaveCapture(webglCanvas, candidates[i]);
        }
      }
    }

    // Snapshot current rendered frame into downscaled prevCanvas for the next frame's "before" image
    if (!NO_CAPTURE && webglCanvas && webglCanvas.width > 0 && webglCanvas.height > 0 && ensureCanvases(SNAP_W, SNAP_H)) {
      prevCtx.drawImage(webglCanvas, 0, 0, SNAP_W, SNAP_H);
      prevProjScreen.copy(curProjScreen);
      prevCamPos.copy(curCamPos);
      prevCamDir.copy(curCamDir);
      prevFov = camera ? (camera.fov || 0) : prevFov;
      hasPrevFrame = true;
    } else if (NO_CAPTURE) {
      prevProjScreen.copy(curProjScreen);
      prevCamPos.copy(curCamPos);
      prevCamDir.copy(curCamDir);
      prevFov = camera ? (camera.fov || 0) : prevFov;
      hasPrevFrame = true;
    }

    thisFrameEvents.length = 0;
  }

  function attachStage(refs) {
    stageRef = refs;
    if (refs && refs.renderer) {
      installWebGLHooks(refs.renderer);
      if (!refs.renderer._popinRenderWrapped && typeof refs.renderer.render === 'function') {
        const origR = refs.renderer.render.bind(refs.renderer);
        refs.renderer._popinRenderWrapped = true;
        refs.renderer.render = function (sc, cam) {
          const r = origR(sc, cam);
          if (inPostRender && !inMirrorPass && refs.renderer.info && refs.renderer.info.render) {
            frameCalls += refs.renderer.info.render.calls || 0;
            frameTris += refs.renderer.info.render.triangles || 0;
          }
          return r;
        };
      }
    }
    // Wrap post.render once so both Drive and Watch views trigger before/after capture cleanly
    if (refs && refs.post && typeof refs.post.render === 'function' && !refs.post._popinWrapped) {
      const origRender = refs.post.render.bind(refs.post);
      refs.post._popinWrapped = true;
      refs.post.render = function (sc, cam) {
        onBeforeRender(sc, cam);
        const r = origRender(sc, cam);
        onAfterRender(refs.canvas || (refs.renderer && refs.renderer.domElement), cam);
        return r;
      };
    }
  }

  function setPhase(next) {
    if (next === phase) return;
    phase = next;
    if (next === 'ready') {
      readyAtMs = performance.now();
      lastRenderEndMs = 0;
      hasPrevFrame = false;
      thisFrameEvents.length = 0;
    }
  }

  function resetWarmup() {
    phase = 'loading';
    frame = 0;
    readyAtMs = 0;
    lastRenderEndMs = 0;
    hasPrevFrame = false;
    isCamCut = true;
    events.length = 0;
    thisFrameEvents.length = 0;
    hitches.length = 0;
    glLinks.length = 0;
    glUploads.length = 0;
    frameDts.length = 0;
    sumCalls = 0;
    maxCalls = 0;
    sumTris = 0;
    maxTris = 0;
    renderSamples = 0;
    frameCalls = 0;
    frameTris = 0;
    captures.length = 0;
    captureCountByKey.clear();
    prevFlora.clear();
    curFlora.clear();
    for (const k of Object.keys(classSummary)) delete classSummary[k];
  }

  function setMirrorPass(on) {
    inMirrorPass = !!on;
  }

  function forceGovernorShed(level = 6) {
    const gov = stageRef && stageRef.perf && stageRef.perf.governor;
    if (gov && typeof gov.forceShed === 'function') {
      return gov.forceShed(level);
    }
    return false;
  }

  function getReport({ maxCaptures = 30 } = {}) {
    const sortedDts = frameDts.slice().sort((a, b) => a - b);
    const n = sortedDts.length;
    const avgMs = n ? sortedDts.reduce((a, b) => a + b, 0) / n : 0;
    const p95 = n ? sortedDts[Math.min(n - 1, Math.floor(n * 0.95))] : 0;
    const p99 = n ? sortedDts[Math.min(n - 1, Math.floor(n * 0.99))] : 0;
    const worstMs = n ? sortedDts[n - 1] : 0;

    // Top 30 worst captures sorted by visual impact score
    const topCaptures = captures.slice(0, maxCaptures).map((c, idx) => ({
      rank: idx + 1,
      score: c.score,
      event: c.event,
      diff: c.diff,
      beforeUrl: c.beforeUrl,
      afterUrl: c.afterUrl,
    }));

    // Top 50 worst visible events (even if not in capture list)
    const worstVisible = events
      .filter(e => e.inFrustum && e.unoccluded && !e.isCamCut)
      .sort((a, b) => b.projH - a.projH)
      .slice(0, 50);

    return {
      phase,
      frames: frame,
      durationSec: readyAtMs ? +((performance.now() - readyAtMs) / 1000).toFixed(2) : 0,
      perf: {
        frames: n,
        avgMs: +avgMs.toFixed(2),
        fps: avgMs > 0 ? +(1000 / avgMs).toFixed(1) : 0,
        p95Ms: +p95.toFixed(2),
        p99Ms: +p99.toFixed(2),
        worstMs: +worstMs.toFixed(2),
        hitchesOver50ms: hitches.length,
        streamingHitchesOver50ms: hitches.filter(h => h.causes.length > 0).length,
        avgCalls: renderSamples ? Math.round(sumCalls / renderSamples) : 0,
        maxCalls,
        avgTris: renderSamples ? Math.round(sumTris / renderSamples) : 0,
        maxTris,
      },
      hitches: hitches.slice(0, 50),
      glLinksAfterReady: glLinks.length,
      glLinkSamples: glLinks.slice(0, 20),
      glUploadsAfterReady: glUploads.length,
      glUploadSamples: glUploads.slice(0, 30),
      totalEvents: events.length,
      byClass: classSummary,
      worstVisible,
      captures: topCaptures,
    };
  }

  return {
    log,
    attachStage,
    setPhase,
    resetWarmup,
    setMirrorPass,
    forceGovernorShed,
    getReport,
    get phase() { return phase; },
    get frame() { return frame; },
    get events() { return events; },
    get hitches() { return hitches; },
  };
}

const instance = POPIN_AUDIT_ON ? createPopinAudit() : null;
if (instance && typeof window !== 'undefined') {
  window.__popinAudit = instance;
}

export function logPopinEvent(ev) {
  if (instance) return instance.log(ev);
  return null;
}

export function attachPopinStage(refs) {
  if (instance) instance.attachStage(refs);
}

export function setPopinPhase(phase) {
  if (instance) instance.setPhase(phase);
}

export function resetPopinWarmup() {
  if (instance) instance.resetWarmup();
}

export function setPopinMirrorPass(on) {
  if (instance) instance.setMirrorPass(on);
}

export default {
  POPIN_AUDIT_ON,
  logPopinEvent,
  attachPopinStage,
  setPopinPhase,
  resetPopinWarmup,
  setPopinMirrorPass,
};
