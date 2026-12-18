// Render-only service equipment. The crew never registers actors, colliders or
// impulses in the driven world. All distances here are metres in the box frame.
import * as THREE from 'three';
import { loadGLB, loadTextureAsync } from '../drive/perf/loaders.js';
import { createMechanicRig } from './mechanic-rig.js';
import { makeMechanicFinish } from './mechanic-finish.js';
import { createPitFloor } from '../pitfloor.js';
import { compColor, createPitKit } from './pitcrew-kit.js';
import { clamp, lerp, smooth01 } from './pitstop-choreo.js';

const FULL = new URL('../../assets/models/parts/pitcrew.glb', import.meta.url).href;
const ROLES = ['GunnerWork', 'TyreEmpty', 'TyreHold', 'GunnerReady', 'JackLift', 'Stabilizer', 'StandReady'];
const TOOLS = ['WheelGun', 'JackFrontBase', 'JackFrontArm', 'JackRearBase', 'JackRearArm'];
const PI = Math.PI;
const UP = new THREE.Vector3(0, 1, 0);
const SIDES = [1, -1];
const readyLed = new THREE.Color(0.08, 2.8, 0.21);
const workingLed = new THREE.Color(2.8, 0.045, 0.01);
// Wheel node transforms in the vehicle GLB, not the physics body's centre of mass.
export const HUBS = [
  { x: 0.76350, y: 0.35946, z: 1.75500 },
  { x: 0.72771, y: 0.35939, z: -1.64502 },
];

async function models(url) {
  const map = new Map();
  try {
    const gltf = await loadGLB(url);
    gltf.scene.traverse(o => { if (o.isMesh) map.set(o.name, o.geometry); });
  } catch (e) {
    console.warn('[pit lane] service model', e);
  }
  return map;
}

export async function loadPitModels(quality) {
  const dir = '../../assets/models/parts/';
  const asset = name => new URL(dir + 'mechanic_' + name, import.meta.url).href;
  const low = quality === 'low';
  const texture = (name, srgb) => loadTextureAsync(asset(name + '.webp'), {
    srgb, flipY: false, tryKtx2: false, anisotropy: low ? 2 : 4,
    maxDim: low ? 1024 : quality === 'high' ? 4096 : 2048,
  });
  return Promise.all([
    // Use the same round tread at all tiers. The simplified equipment has
    // different tyre dimensions, so hands cannot stay on it during a swap.
    models(FULL),
    models(asset('distance.glb')),
    !low && models(asset(quality === 'high' ? 'close.glb' : 'medium.glb')),
    Promise.all([texture('cloth', true), texture('normal', false), texture('surface', false)]),
  ]);
}

// The equipment still uses the packed colour and material classes authored
// with the tyres and jacks. Never derive body weights from these attributes.
function prepare(g) {
  const { uv1, uv, color } = g.attributes;
  g.setAttribute('aCrewCol', color);
  g.setAttribute('aCrewUv', uv);
  g.setAttribute('aCrewUv1', uv1);
  g.deleteAttribute('color'); g.deleteAttribute('uv'); g.deleteAttribute('uv1');
  return g;
}

// Shared vertex/index storage, independent instance streams by service role.
function batchGeometry(master) {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(master.index);
  for (const [name, a] of Object.entries(master.attributes)) geo.setAttribute(name, a);
  return geo;
}

function contactTexture() {
  const data = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 1024; i++) {
    const x = ((i & 31) - 15.5) / 16, y = ((i >> 5) - 15.5) / 16;
    data[i * 4 + 3] = 145 * Math.max(0, 1 - x * x - y * y) ** 2;
  }
  const tex = new THREE.DataTexture(data, 32, 32);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export async function createPitService(options) {
  const { ctx, group, own, teamsHere, meshes, pushLed } = options;
  const [src, lite, near, maps] = meshes;
  if (!src.has('Eq_WheelF') || !lite.has('Mechanic')) return null;
  const detailed = ctx.quality === 'high';
  const { crewMat, wheelMat, bandMat, crewDepthMat, wheelDepthMat } =
    await createPitKit({ ...options, detailed: true });
  const rig = createMechanicRig(teamsHere.length * 19);
  own(rig.texture);
  const people = makeMechanicFinish(rig, crewMat, maps.map(t => own(t)), ctx.isNight, !!crewDepthMat, own);
  const low = ctx.quality === 'low', sg = ctx.path.pit.sign;
  const floor = createPitFloor(ctx.scn?.propLayout?.instances);
  const pools = [];
  const teamCount = teamsHere.length;
  const stats = { figures: 0, nearFigures: 0, tyres: 0, calls: 0, triangles: 0 };
  const matrix = new THREE.Matrix4(), v = new THREE.Vector3(), scale = new THREE.Vector3();
  const q = new THREE.Quaternion(), euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const end = new THREE.Vector3(), mid = new THREE.Vector3(), line = new THREE.Vector3();
  const service = new THREE.Group();
  service.name = 'pit-service';
  service.userData.skipProbe = service.userData.skipMirror = true;
  group.add(service);

  function pool(name, geo, mat, capacity, depth = null, tint = false) {
    const m = new THREE.InstancedMesh(own(geo), mat, teamCount * capacity);
    m.name = name;
    m.count = 0;
    m.castShadow = !!depth;
    m.receiveShadow = !low && mat !== contactMat;
    if (depth) m.customDepthMaterial = depth;
    m.frustumCulled = false;
    m.userData.skipMirror = m.userData.skipProbe = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (tint) {
      m.setColorAt(0, workingLed);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    const attributes = [];
    const add = (name, size) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(teamCount * capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      attributes.push(a);
      return a;
    };
    if (mat === crewMat || mat === people.material) {
      m.userData.team = add('iTeam', 4);
      m.userData.motion = add('iMotion', 4);
      if (mat === people.material) m.userData.tread = add('iTread', 4);
    } else if (mat === bandMat || mat === wheelMat) m.userData.alpha = add('iAlpha', 1);
    m.userData.attributes = attributes;
    m.userData.triangles = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    pools.push(m);
    service.add(m);
    return m;
  }

  const contactMat = own(new THREE.MeshBasicMaterial({
    map: own(contactTexture()), transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  const contact = pool('crew-contact', new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), contactMat, 80);
  const hose = !low && ctx.hasPitKit && pool('pit-air-hoses',
    new THREE.CylinderGeometry(0.012, 0.012, 1, 6),
    own(new THREE.MeshStandardMaterial({ color: 0x181c20, roughness: 0.62 })), 32);
  const close = {}, far = {}, tools = {}, wheels = [];
  for (const role of ROLES) {
    const base = lite.get('Mechanic');
    const hero = (near && near.get('Mechanic')) || base;
    close[role] = pool('crew-' + role, batchGeometry(hero), people.material, 4, people.depth);
    far[role] = base !== hero
      ? pool('crew-far-' + role, batchGeometry(base), people.material, 4) : close[role];
  }
  for (const name of TOOLS) {
    const key = 'Eq_' + name;
    tools[name] = pool(key, prepare(src.get(key)), crewMat, name === 'WheelGun' ? 4 : 1, crewDepthMat);
  }
  for (const key of ['Eq_WheelF', 'Eq_WheelR']) {
    // The compound stripe was just inside the shoulder. Offset only the
    // overlay, leaving the tread and the physical wheel profile unchanged.
    const stripe = src.get(key + '_Band').clone();
    const wall = stripe.attributes.position;
    const face = key === 'Eq_WheelF' ? .1696 : .215;
    for (let i=0; i<wall.count; i++) wall.setX(i, Math.sign(wall.getX(i))*face);
    wheels.push({
      body: pool(key, prepare(src.get(key)), wheelMat, 4, wheelDepthMat),
      band: pool(key + '_Band', stripe, bandMat, 4, null, true),
    });
  }

  let box, team, rolePools, alpha, clock, ox, oy, oz, h, sh, ch, slope, boxSin, boxCos;
  const X = (x, z) => ox + ch * x + sh * z;
  const Z = (x, z) => oz + ch * z - sh * x;
  // The car pitches and rises independently of the lane. Do not parent
  // the crew to a lifted chassis or to its changing suspension pitch.
  const ground = (x, z) => {
    const wx = X(x, z), wz = Z(x, z);
    return floor.yAt(wx, wz, box.y + (box.slope || 0) * ((wx - box.x) * boxSin + (wz - box.z) * boxCos));
  };
  let px, pz, py, ps, pc;
  function support(dx, dz, turn, kind) {
    const x = px + pc * dx + ps * dz, z = pz - ps * dx + pc * dz;
    const sa = Math.sin(turn), ca = Math.cos(turn), cs = pc * ca - ps * sa, sn = ps * ca + pc * sa;
    // A boot can bridge the apron seam. Use the higher edge of the sole,
    // not a sample under the pelvis. A kneeling boot rests on the toe box.
    const hw = kind === 1 ? .099 : .093;
    const back = kind === 0 ? -.085 : kind === 1 ? -.095 : -.08;
    const front = kind === 0 ? .22 : kind === 1 ? .105 : .105;
    let top = ground(x,z);
    for (const sign of SIDES) {
      const a = x + sign * hw * cs, b = z - sign * hw * sn;
      top = Math.max(top, ground(a + back * sn, b + back * cs), ground(a + front * sn, b + front * cs));
    }
    return top - py;
  }
  function transform(x, y, z, face, pitch = 0, sx = 1, sz = 1) {
    v.set(X(x, z), y, Z(x, z));
    q.setFromEuler(euler.set(pitch, h + face, 0, 'YXZ'));
    matrix.compose(v, q, scale.set(sx, 1, sz));
  }
  function shadow(x, y, z, face, sx, sz) {
    if (alpha < 0.15) return;
    transform(x, y + 0.014, z, face, 0, sx * alpha, sz * alpha);
    contact.setMatrixAt(contact.count++, matrix);
  }
  function put(m, x, y, z, face, pitch, bend, look, dy, dz, stepX, stepZ) {
    const i = m.count++;
    transform(x, y, z, face, pitch);
    m.setMatrixAt(i, matrix);
    m.userData.team.setXYZW(i, team, alpha, bend, look);
    m.userData.motion.setXYZW(i, dy, dz, stepX, stepZ);
  }
  function person(role, x, z, face, bend, look, dy, dz, stepX = 0, stepZ = 0, reachX = 0, reachZ = 0, hold = 1, contactPose) {
    const floorY = ground(x, z);
    const breathing = Math.sin(clock * 3.4 + x * 7.1 + z * 3.5) * 0.013;
    px = x; pz = z; py = floorY; ps = Math.sin(face); pc = Math.cos(face);
    const row = rig.pose(role, bend + breathing, look, dy, dz, stepX, stepZ, reachX, reachZ, hold, contactPose, support);
    const flex = contactPose === carryGrip ? clamp((.94-carryGrip.wheelY)/.58,0,1) :
      role.startsWith('Gunner') ? .36 : role==='StandReady' ? .02 : clamp(.58+bend,0,1);
    // Deep knee flexion flattens the front pad between thigh and shin.
    // Restore the swept volume below the hinge only on the kneeling roles.
    const padExtension = role.startsWith('Gunner') ? .04225 : 0;
    put(rolePools[role], x, floorY, z, face, 0, row, flex, dy, dz, padExtension, stepZ);
    const pool = rolePools[role], slot = pool.count - 1;
    if (contactPose === carryGrip && carryGrip.contact) {
      pool.userData.tread.setXYZW(slot, carryGrip.wheelX, carryGrip.wheelY, carryGrip.wheelZ, carryGrip.axle ? -hold : hold);
      pool.userData.motion.setXY(slot, pc, ps);
    } else pool.userData.tread.setXYZW(slot, 0, 0, 0, 0);
    shadow(x, floorY, z, face, 1.15, 1.12);
    // Ground the boots and kneepads separately. Contact follows the actual
    // weight shift through the step, not the centre of the instanced batch.
    const kneel = role.startsWith('Gunner'), idle = role === 'StandReady';
    const sn = Math.sin(face), cs = Math.cos(face);
    for (const s of SIDES) {
      const foot = contactPose?.feet?.[s > 0 ? 0 : 1];
      const dx = foot ? foot.x : s * (kneel ? .178 : idle ? .167 : role === 'JackLift' ? .216 : .190) +
        (kneel || idle ? 0 : s * .73 * stepX);
      const dz = foot ? foot.z + .058 : kneel ? .110 : idle ? .015 + s * .045 :
        -.089 + s * (role === 'JackLift' ? .164 : .145) + s * .73 * stepZ;
      const fx = x + cs * dx + sn * dz, fz = z - sn * dx + cs * dz;
      shadow(fx, ground(fx, fz) + .015, fz, face, .39, .62);
      if (kneel) shadow(fx - sn * .37, ground(fx - sn * .37, fz - cs * .37) + .015, fz - cs * .37, face, .29, .40);
    }
    stats.figures++;
    if (rolePools === close) stats.nearFigures++;
  }
  function tool(m, x, y, z, face, pitch = 0) {
    put(m, x, y, z, face, pitch, 0, 0, 0, 0, 0, 0);
  }
  function tyre(axle, x, y, z, face, compound) {
    const { body, band } = wheels[axle];
    transform(x, y, z, face);
    const i = body.count++;
    band.count++;
    body.setMatrixAt(i, matrix);
    band.setMatrixAt(i, matrix);
    band.setColorAt(i, compColor(compound));
    body.userData.alpha.setX(i, alpha);
    band.userData.alpha.setX(i, alpha);
    shadow(x, ground(x, z), z, face, 0.68, 0.78);
    stats.tyres++;
  }
  function airLine(side, dir, x, y, z) {
    if (!hose || alpha < 0.1) return;
    const ax = box.gntBoxLat + side * 0.88 * box.gntSz, az = dir * 1.70;
    v.set(X(ax, az), box.y + 2.96, Z(ax, az));
    for (let j = 1; j <= 8; j++) {
      const k = j / 8, bow = 4 * k * (1 - k);
      const lx = lerp(ax, x, k) - side * 0.18 * bow;
      const lz = lerp(az, z, k) - side * 0.40 * bow;
      end.set(X(lx, lz), lerp(box.y + 2.96, y, k) - 0.25 * bow, Z(lx, lz));
      line.subVectors(end, v);
      const len = line.length();
      q.setFromUnitVectors(UP, line.normalize());
      mid.lerpVectors(v, end, 0.5);
      matrix.compose(mid, q, scale.set(alpha, len + 0.006, alpha));
      hose.setMatrixAt(hose.count++, matrix);
      v.copy(end);
    }
  }

  const toolGrip = { toolPitch: 0 };
  const carryGrip = { feet: [new THREE.Vector3(), new THREE.Vector3()], wheelX: 0, wheelZ: 0 };
  const brace = { feet: [new THREE.Vector3(), new THREE.Vector3()], side: 1, weight: 0 };
  const wingGrip = { weight: 0 };
  function plant(foot, x, z, turn, fx, fz, angle, lateral, forward, lift) {
    const ux = fx + Math.cos(angle) * lateral + Math.sin(angle) * forward - x;
    const uz = fz - Math.sin(angle) * lateral + Math.cos(angle) * forward - z;
    foot.set(Math.cos(turn) * ux - Math.sin(turn) * uz, .111 + lift,
      Math.sin(turn) * ux + Math.cos(turn) * uz);
    foot.turn = angle - turn;
  }
  // The old and new sets cross on opposite sides of each hub. Footfalls use
  // the same path, but each boot rests while the other one takes a step.
  // These are analytical poses so pause, seek and replay have identical feet.
  function placeBoots(x, z, turn, side, toward, p, startX, hubZ) {
    for (let i = 0; i < 2; i++) {
      const s = SIDES[i], foot = carryGrip.feet[i];
      const lead = s * toward * side > 0;
      const half = p > .5 ? 1 : 0;
      const swing = smooth01((2 * p - half - (lead ? 0 : .46)) / .54);
      const at = .5 * (half + swing);
      const a = .71 + .64 * at;
      const yaw = Math.atan2(-side * Math.sin(a), -toward * Math.cos(a));
      const forward = -.132 + s * toward * side * .125, across = s * .193;
      plant(foot, x, z, turn, side * lerp(startX, 2.135, at), hubZ + toward * lerp(.574, 1.105, at),
        yaw, across, forward, .058 * Math.sin(swing * PI));
    }
  }
  function corner(S, i, work, clear, engage, watch) {
    const C = S.choreo, side = (i & 1) ? -1 : 1, axle = i >> 1, dir = axle ? -1 : 1;
    const hub = HUBS[axle], z = hub.z;
    const hubY = oy + hub.y + S.lift + (slope - S.pitch) * z;
    const out = work ? C.wheelOut[i] : 0;
    const pass = work ? C.transfer[i] : clear ? 1 : 0;
    const trigger = work ? smooth01(C.gunIn[i] / .55) : 0;
    const buzz = work ? C.gunBuzz[i] * Math.sin(clock * 109 + i) : 0;
    const ready = clear || (work && C.gunReady[i] > 0);
    const face = -side * PI / 2;
    const withdraw = smooth01(out / .35);
    const socket = hub.x + out + (axle ? .196 : .162) + .265;
    const xTool = side * lerp(1.49 + .135 * withdraw, socket, trigger);
    const yTool = lerp(oy + slope * z + .655 + .205 * withdraw, hubY, trigger);
    const xKnee = side * 1.91;
    const recoil = Math.sin(clock * 76 + i) * 0.014 * Math.abs(buzz);
    toolGrip.toolPitch = .13 * (1 - trigger) + recoil;
    person('GunnerWork', xKnee, z, face, -.155 + .326 * trigger - .105 * withdraw + recoil,
      side * (watch - 0.13 * Math.sin(pass * PI)),
      yTool - ground(xKnee, z) - 0.615, side * (xKnee - xTool) - 0.47,
      0, 0, 0, 0, 1, toolGrip);
    tool(tools.WheelGun, xTool, yTool, z, face, toolGrip.toolPitch);
    airLine(side, dir, xTool + side * 0.175, yTool, z);
    if (alpha > 0.7) pushLed(X(xTool, z), yTool + 0.064, Z(xTool, z), h + face,
      0.042, 0.018, 0.04, ready ? readyLed : workingLed);

    // Tyre-on stands toward the end of the car; tyre-off toward the cockpit.
    // Each person turns with their load, then pivots away as their hands clear.
    for (let k = 0; k < 2; k++) {
      const fresh = k === 0, toward = fresh ? dir : -dir;
      const carry = fresh ? 1 - pass : pass;
      const inHands = work && C.wheelInHands[i];
      const loaded = inHands || (fresh ? pass === 0 : pass === 1);
      const reach = !work ? 0 : fresh ? pass * (1 - C.onBack[i]) : (1 - pass) * smooth01(engage);
      const waiting = fresh ? pass * (work ? C.onBack[i] : 1) : (1 - engage) * (1 - pass);
      const wx = side * lerp(hub.x + out, 1.60 + 0.08 * (1 - engage), carry);
      const wz = z + toward * (carry * 0.99);
      const wy = lerp(hubY, ground(wx, wz) + 0.57, carry);
      const progress = lerp(lerp(out * .78, 1, carry), .5, waiting);
      const angle = .71 + .64 * progress;
      const facing = Math.atan2(-side * Math.sin(angle), -toward * Math.cos(angle));
      const startX = hub.x + .482;
      const x = side * lerp(startX, 2.135, progress);
      const f = z + toward * lerp(.574, 1.105, progress);
      const stroke = Math.sin(PI * progress);
      const palmY = lerp(wy + 0.12 - ground(x, f), 0.67, waiting);
      placeBoots(x, f, facing, side, toward, progress, startX, z);
      carryGrip.wheelX = (wx - x) * Math.cos(facing) - (wz - f) * Math.sin(facing);
      carryGrip.wheelZ = (wx - x) * Math.sin(facing) + (wz - f) * Math.cos(facing);
      carryGrip.wheelY = wy - ground(x, f);
      carryGrip.axle = axle;
      carryGrip.contact = loaded || waiting < 1;
      person(fresh ? 'TyreHold' : 'TyreEmpty', x, f, facing,
        -.12 + .34 * reach + .11 * stroke, side * (watch - toward * .12 * reach),
        palmY - (fresh ? 0.724 : 0.648), 0.07 + 0.06 * reach - 0.14 * waiting,
        toward * side * stroke * 0.10, 0.12 * Math.sin((reach + carry) * PI * 2),
        Math.sin(facing) * toward, Math.cos(facing) * toward, 1 - waiting, carryGrip);
      if (loaded) tyre(axle, wx, wy, wz, side > 0 ? 0 : PI, fresh ? S.to : S.old);
    }
  }

  function jack(front, aside, lift, watch) {
    const dir = front ? 1 : -1;
    // The fork stays on the centre line during the lift. The handle yaws out
    // toward the garage so the rear operator never fills the chase camera.
    const yaw = front ? PI + sg * (.68 - .41 * aside) : -sg * (.75 - .36 * aside);
    const sn = Math.sin(yaw), cs = Math.cos(yaw);
    const bx = sg * lerp(front ? 0.047 : 0.15, 1.67, aside);
    const bz = dir * lerp(front ? 2.93 : 2.59, front ? 3.45 : 3.35, aside);
    const baseY = ground(bx, bz), pivot = front ? 0.068 : 0.072;
    const pitch = 0.094 - 0.27 * lift;
    const rise = front ? 0.66 : 0.64, run = front ? 0.82 : 0.94;
    const handleY = baseY + pivot + rise * Math.cos(pitch) + run * Math.sin(pitch);
    const dist = run * Math.cos(pitch) - rise * Math.sin(pitch) + 0.43;
    const x = bx - sn * dist, z = bz - cs * dist;
    // Pivot the bar while the operator is braced, then step it to safety.
    // The handle's changing radius must not pull both boots across the floor.
    for (let i = 0; i < 2; i++) {
      const s = SIDES[i], cycle = aside > .5 ? 1 : 0;
      const u = smooth01((2 * aside - cycle - (s * sg * dir < 0 ? 0 : .44)) / .56);
      const at = .5 * (cycle + u);
      const a = front ? PI + sg * (.68 - .41 * at) : -sg * (.75 - .36 * at);
      const fx = sg * lerp(front ? .047 : .15, 1.67, at) - Math.sin(a) * (run + .445);
      const fz = dir * lerp(front ? 2.93 : 2.59, front ? 3.45 : 3.35, at) - Math.cos(a) * (run + .445);
      plant(brace.feet[i], x, z, yaw, fx, fz, a, s * .206, -.119 + s * .145, .065 * Math.sin(PI * u));
    }
    person('JackLift', x, z, yaw, -0.14 + lift * 0.35, sg * (watch + 0.19 * aside),
      handleY - ground(x, z) - 0.681, 0.039, sg * Math.sin(aside * PI * 3) * 0.19, 0, 0, 0, 1, brace);
    tool(front ? tools.JackFrontBase : tools.JackRearBase, bx, baseY, bz, yaw);
    tool(front ? tools.JackFrontArm : tools.JackRearArm, bx, baseY + pivot, bz, yaw, pitch);
  }

  function draw(b, S, distance, now, actor) {
    if (S.crewAlpha < 0.003 || distance > 240) return;
    box = b; team = b.i; clock = now;
    boxSin = Math.sin(box.h); boxCos = Math.cos(box.h);
    alpha = S.crewAlpha * smooth01((240 - distance) / 55);
    const C = S.choreo, work = S.stage === 'work';
    const clear = S.stage === 'hold' || (S.stage === 'back' && S.frontAside > 0.5);
    const closeEnough = work && actor && (actor.x - b.x) ** 2 + (actor.z - b.z) ** 2 < 0.36;
    ox = closeEnough ? actor.x : b.x;
    oy = closeEnough ? actor.y : b.y;
    oz = closeEnough ? actor.z : b.z;
    h = closeEnough ? actor.h : b.h;
    slope = closeEnough && Number.isFinite(actor.pitch) ? -actor.pitch : b.slope;
    sh = Math.sin(h); ch = Math.cos(h);
    rolePools = !low && distance < (detailed ? 23 : 17) ? close : far;
    const engage = work ? C.steadyIn : 0;
    const watch = work ? 0 : clear ? -0.35 : 0.44 * smooth01(S.nearestDistM / 16);
    for (let i = 0; i < 4; i++) corner(S, i, work, clear, engage, watch);
    jack(true, S.frontAside, work ? C.frontJackAngle : 0, watch);
    jack(false, work ? 1 - C.rearJackIn : 1, work ? C.rearJackAngle : 0, watch);
    for (const side of SIDES) {
      const face = -side * PI / 2, repair = work ? C.wingSwap : 0;
      const wing = work ? C.wingIn : 0;
      const cx = side * (1.81 - .57 * engage);
      brace.weight = engage; brace.side = side;
      for (let i = 0; i < 2; i++) {
        const s = SIDES[i];
        const u = smooth01((engage - (s === side ? 0 : .44)) / .56);
        plant(brace.feet[i], cx, .11, face, side * (1.81 - .57 * u), .11,
          face, s * .190, -.12 + s * side * .132, .062 * Math.sin(PI * u));
      }
      person('Stabilizer', cx, .11, face, -.12 + .34 * engage, side * watch,
        S.lift, .045 * engage, 0, 0, 0, 0, 1, brace);
      wingGrip.weight = wing;
      person('GunnerReady', side * 1.235, 3.145, side * -2.55,
        -.06 + .544 * wing, side * (watch + .20 * repair), -.382 * wing + S.lift,
        .307 * wing + .03 * Math.sin(clock * 18) * repair, 0, 0, 0, 0, 1, wingGrip);
    }
    person('StandReady', sg * (b.front - 0.75), -3.50, -sg * (1.39 - 0.74 * engage),
      0.09 * engage, sg * (watch + 0.28 * Math.sin(clock * 2.5)), 0, 0);
  }

  function begin(wet) {
    rig.reset();
    stats.figures = stats.nearFigures = stats.tyres = stats.calls = stats.triangles = 0;
    crewMat.userData.uniforms.uWet.value = clamp(wet || 0, 0, 1);
    for (const pool of pools) pool.count = 0;
  }
  function endFrame(warm) {
    rig.flush();
    for (const m of pools) {
      if (m.count) {
        stats.calls++;
        stats.triangles += m.count * m.userData.triangles;
      } else if (warm) {
        // Link depth, lighting and wheel shader variants during stage warmup only.
        m.setMatrixAt(0, matrix.makeScale(0, 0, 0));
        m.count = 1;
      }
      m.visible = !!m.count;
      if (!m.visible) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      for (const a of m.userData.attributes) a.needsUpdate = true;
    }
    service.visible = !!stats.calls || warm;
  }
  return { begin, draw, endFrame, stats, dispose() { for (const m of pools) m.dispose(); } };
}
