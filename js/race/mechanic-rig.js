// One row per active mechanic. Retarget the authored rig onto live wheel,
// floor and tool constraints. No per-person meshes or animation mixers.
import { Vector3 as V, Quaternion as Q, Matrix4, DataTexture, FloatType, RGBAFormat } from 'three';
import { JOINT as ID, REST, PARENT } from './mechanic-bind.js';

export const BONE_COUNT = REST.length;
const bind = REST.map(a=>new V(...a));
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const t = new V(), dir = new V(), pole = new V(), tmp = new V();
const basis = new Matrix4(), tx = new V(), ty = new V(), tz = new V();
function handFrame(q, finger, inward) {
  tx.copy(finger).normalize();
  ty.crossVectors(inward,tx);
  if (ty.lengthSq()<1e-7) ty.crossVectors(Math.abs(tx.x)<.8 ? X : Y,tx);
  ty.normalize(); tz.crossVectors(tx,ty);
  return q.setFromRotationMatrix(basis.makeBasis(tx,ty,tz));
}
function swing(q, from, to, a, b) {
  return q.setFromUnitVectors(tx.subVectors(to,from).normalize(),ty.subVectors(b,a).normalize());
}
function bend(start, goal, len1, len2, px, py, pz, joint) {
  dir.subVectors(goal, start);
  const d = clamp(dir.length(), Math.abs(len1 - len2) + 0.001, len1 + len2 - 0.001);
  dir.normalize();
  pole.set(px, py, pz);
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const along = (len1 * len1 - len2 * len2 + d * d) / (2 * d);
  return joint.copy(start).addScaledVector(dir, along)
    .addScaledVector(pole, Math.sqrt(Math.max(0, len1 * len1 - along * along)));
}

const pelvis = bind[ID.Hips], neck = bind[ID.Helmet];
const fingers = ['Little','Ring','Middle','Index','Thumb'];
export const landmarks = [1, -1].map((s, i) => {
  const side = i===0 ? 'Left' : 'Right', k=ID[side+'Thigh'];
  const [hip,knee,ankle,shoulder,elbow,wrist]=bind.slice(k,k+6);
  const palm = new V(.461*s,.915,.022);
  const gripInv = handFrame(new Q(),new V(.414*s,-.878,.224),Z).invert();
  const chains = fingers.map(f=>[1,2,3,4].map(d=>ID[side+f+d]));
  return { s, first:k, shoulder, elbow, wrist, palm, hip, knee, ankle,
    upper: shoulder.distanceTo(elbow), lower: elbow.distanceTo(wrist),
    thigh: hip.distanceTo(knee), shin: knee.distanceTo(ankle),
    clavicle:ID[side+'Clavicle'],twist:ID[side+'Twist'],toe:ID[side+'Toe'],
    chains,gripInv };
});
const root = new V(), shoulder = new V(), elbow = new V(), wrist = new V(), palm = new V();
const hip = new V(), knee = new V(), ankle = new V(), gaze = new V();
const trunk = new Q(), waist = new Q(), hat = new Q(), q = new Q(), glove = new Q(), r = new Q();
const handDir = new V(), normal = new V(), knuckle = new V(), fingerPivot=new V();
const upperQ = new Q(), lowerQ = new Q(), twistQ = new Q(), digitQ = new Q(), lastQ = new Q();
const spineBase=new V(),chestBase=new V(),collar=new V(),twist=new V();
const foreDir=new V(), handAxis=new V(), gripDir=new V();
const curls=[.195,.27,.34,.34], opposable=[-.63,-.52,-.48,-.48];
function articulate(write,l,carrier,idle,gun,jack,hold) {
  handAxis.crossVectors(handDir,normal).normalize();
  for (let f=0;f<5;f++) {
    const chain=l.chains[f];
    lastQ.copy(glove); fingerPivot.copy(wrist);
    for(let j=0;j<4;j++) {
      const id=chain[j];
      knuckle.subVectors(bind[id],bind[PARENT[id]]).applyQuaternion(lastQ).add(fingerPivot);
      const closed=(gun || jack ? .57 : idle ? .18 : .22)*(j+1);
      const relaxed=f===4 ? -.26 : closed;
      const angle=carrier ? relaxed*(1-hold)+(f===4?opposable:curls)[j]*hold : relaxed;
      digitQ.setFromAxisAngle(handAxis,angle).multiply(glove);
      write(id,digitQ,bind[id],knuckle);
      lastQ.copy(digitQ); fingerPivot.copy(knuckle);
    }
  }
}

function solve(write, role, pitch, yaw, dy, dz, sx, sz, reachX, reachZ, hold, contact, support) {
  const gun = role === 'GunnerWork', wing = role === 'GunnerReady';
  const carrier = role === 'TyreHold' || role === 'TyreEmpty';
  const jack = role === 'JackLift', idle = role === 'StandReady';
  const kneel = gun || wing;
  const lift = clamp((.10 + pitch) * 3, 0, 1);
  const depth = carrier ? clamp((.94 - (contact?.wheelY ?? .57)) / .58, 0, 1) : 0;
  const lean = (gun ? .74 : wing ? .65 : jack ? .72 : carrier ? .24+.565*depth : idle ? .035 : .76)
    + (carrier ? pitch*.24 : pitch);
  const height = kneel ? .431 + .032 * lift : idle ? .902 : jack ? .739 - .062 * lift :
    carrier ? .904 - .307 * depth : .745 - .070 * lift;
  waist.setFromAxisAngle(X, lean * .43);
  root.set(sx * .11, height, idle ? -.008 : carrier ? -.064+.049*lift : -.038+.061*lift);
  if (kneel) {
    const leg = landmarks[0];
    tmp.subVectors(leg.hip, pelvis).applyQuaternion(waist);
    root.x = 0;
    root.z = .110 - tmp.z - Math.sqrt(Math.max(.002, leg.thigh ** 2 -
      (height + tmp.y - .086) ** 2 - (.178 - tmp.x) ** 2));
  }
  write(ID.Hips, waist, pelvis, root);
  spineBase.subVectors(bind[ID.Spine],pelvis).applyQuaternion(waist).add(root);
  q.setFromAxisAngle(X,lean*.98);
  write(ID.Spine,q,bind[ID.Spine],spineBase);
  chestBase.subVectors(bind[ID.Chest],bind[ID.Spine]).applyQuaternion(q).add(spineBase);
  trunk.setFromAxisAngle(X, lean*1.13);
  write(ID.Chest, trunk, bind[ID.Chest], chestBase);
  collar.subVectors(bind[ID.Neck],bind[ID.Chest]).applyQuaternion(trunk).add(chestBase);
  hat.setFromAxisAngle(Y, yaw).multiply(q.setFromAxisAngle(X,
    idle ? .035 : gun ? .55 + pitch : jack ? .21 + pitch * .4 : .53 + pitch * .64));
  q.copy(trunk).slerp(hat,.63);
  write(ID.Neck,q,bind[ID.Neck],collar);
  gaze.subVectors(neck,bind[ID.Neck]).applyQuaternion(q).add(collar);
  write(ID.Helmet, hat, neck, gaze);
  for (const l of landmarks) {
    const { first: k, s } = l;
    hip.subVectors(l.hip, pelvis).applyQuaternion(waist).add(root);
    const step = s * (idle ? 0 : .73);
    if (kneel) {
      // Both padded knees take weight. The upturned heel leaves the toe box
      // on the ground, with the shins extending behind the mechanic.
      const pad = support ? support(s * .178, .110, 0, 1) : 0;
      const toe = support ? support(s * .189, -.246, s * .115, 2) : 0;
      knee.set(s * .178, .086 + pad, .110);
      ankle.set(s * .189, .224 + toe, knee.z - Math.sqrt(Math.max(.01, l.shin ** 2 -
        (toe - pad + .138) ** 2 - .011 ** 2)));
      // Shift this hip by the same amount as the pad, keeping the thigh
      // length fixed even on a banked pit lane.
      hip.y += pad;
    } else {
      if (contact?.feet) ankle.copy(contact.feet[s > 0 ? 0 : 1]);
      else ankle.set(s * (idle ? .167 : jack ? .216 : .190) + step * sx,
        .111 + Math.max(0, step * (sx + sz)) * .24,
        (idle ? -.04 : -.147) + s * (idle ? .045 : jack ? .164 : .145) + step * sz);
      // The master has a pitched sole. Align heel and ball together at rest.
      ankle.y -= .01925;
      if (support) ankle.y += support(ankle.x, ankle.z, s * (idle ? .012 : .115) +
        (contact?.feet?.[s > 0 ? 0 : 1]?.turn || 0), 0);
      bend(hip, ankle, l.thigh, l.shin, s * (idle ? .16 : .25), 0, 1, knee);
    }
    write(k,swing(q,l.hip,l.knee,hip,knee),l.hip,hip);
    write(k+1,swing(q,l.knee,l.ankle,knee,ankle),l.knee,knee);
    q.setFromAxisAngle(Y, s * (idle ? .012 : .115) + (contact?.feet ? contact.feet[s > 0 ? 0 : 1].turn : 0));
    q.multiply(r.setFromAxisAngle(X,kneel ? 1.53 : -.098));
    write(k + 2, q, l.ankle, ankle);
    write(l.toe,q,bind[l.toe],tmp.subVectors(bind[l.toe],l.ankle).applyQuaternion(q).add(ankle));
    collar.subVectors(bind[l.clavicle],bind[ID.Chest]).applyQuaternion(trunk).add(chestBase);
    q.setFromAxisAngle(Y,-s*(idle ? .045 : carrier ? .27+.125*depth : .23)).multiply(trunk);
    write(l.clavicle,q,bind[l.clavicle],collar);
    shoulder.subVectors(l.shoulder,bind[l.clavicle]).applyQuaternion(q).add(collar);
    // Palm targets, not the wrist, sit on the actual equipment.
    if (jack) {
      palm.set(s * .222, .681 + dy, .391 + dz);
      normal.set(.12 * s, .87, .49);
    } else if (gun) {
      const toolPitch = contact?.toolPitch || 0, c = Math.cos(toolPitch), t = Math.sin(toolPitch);
      const uy = s > 0 ? -.032 : -.078, uz = s > 0 ? .012 : -.092;
      palm.set(s > 0 ? .094 : -.013, .615 + dy + uy * c - uz * t, .47 + dz + uy * t + uz * c);
      normal.set(s, .32, -.25);
    } else if (carrier) {
      const base = role === 'TyreHold' ? .724 : .648;
      // The wheel does not turn when the handler pivots. Resolve both palm
      // anchors on the cylindrical tread in its frame, then rotate them back
      // into the character frame. The outer hand rolls over the crown.
      const pivot = clamp((Math.abs(reachX) - .41) / .54, 0, 1);
      const outward = Math.sign(reachX);
      const across = s * .087 * (1 - pivot) + .086 * outward * pivot;
      const radial = .29 * (1 - pivot) - s * .29 * outward * pivot;
      const top = Math.sqrt(.378 ** 2 - radial ** 2);
      palm.set(((contact?.wheelX || 0) - reachZ * across - reachX * radial) * hold + .21 * s * (1 - hold),
        base + dy + (top - .12) * hold, ((contact?.wheelZ ?? .57) - reachX * across + reachZ * radial) * hold +
          (.36 + dz) * (1 - hold));
      normal.set(-reachX * radial + .015 * s, top, reachZ * radial);
    } else if (idle) {
      palm.set(s * .298, .876, .127);
      normal.set(s * .79, 0, .65);
    } else {
      const pressure = contact?.weight || 0;
      // Handholds on the wing's upper flap and the two different heights
      // of the sidepod shoulder, indexed in car space rather than handedness.
      const target = (s * contact?.side > 0 ? .620 : .497) + .036;
      if (wing) palm.set(s * (.173 - .084 * pressure), .71 + dy, .50 + dz);
      else palm.set(s * (.263 - .083 * pressure), .866 + dy + pressure * (target - .866), .635 + dz);
      normal.set(.32 * s, 1, .33);
    }
    const hand = l.palm.distanceTo(l.wrist);
    bend(shoulder, palm, l.upper, l.lower + hand, s * .91, -.27, -.78, elbow);
    handDir.subVectors(palm, elbow).normalize();
    normal.normalize();
    if (carrier && hold > 0) {
      // Along the tread, palm inward. Blend the direction at release, not
      // the wrist position: both palms remain pinned during the exchange.
      gripDir.copy(handDir).addScaledVector(normal,-normal.dot(handDir));
      if (gripDir.lengthSq()<.035) gripDir.copy(Z);
      gripDir.normalize().addScaledVector(normal,-.088).normalize();
      handDir.lerp(gripDir,hold).normalize();
    }
    handFrame(glove,handDir,tmp.copy(normal).negate()).multiply(l.gripInv);
    wrist.subVectors(l.wrist,l.palm).applyQuaternion(glove).add(palm);
    const reach = shoulder.distanceTo(wrist) - l.upper - l.lower;
    if (reach > -.001) shoulder.addScaledVector(dir.subVectors(wrist,shoulder).normalize(),reach+.001);
    bend(shoulder, wrist, l.upper, l.lower, s * .91, -.27, -.78, elbow);
    swing(upperQ,l.shoulder,l.elbow,shoulder,elbow);
    swing(lowerQ,l.elbow,l.wrist,elbow,wrist);
    foreDir.subVectors(l.wrist,l.elbow).normalize().applyQuaternion(glove);
    twistQ.setFromUnitVectors(foreDir,tmp.subVectors(wrist,elbow).normalize()).multiply(glove);
    lowerQ.slerp(twistQ,.37);
    write(k + 3, upperQ, l.shoulder, shoulder);
    write(k + 4, lowerQ, l.elbow, elbow);
    twist.subVectors(bind[l.twist],l.elbow).applyQuaternion(lowerQ).add(elbow);
    write(l.twist,q.copy(lowerQ).slerp(twistQ,.58),bind[l.twist],twist);
    write(k + 5, glove, l.wrist, wrist);
    articulate(write,l,carrier,idle,gun,jack,hold);
  }
}

export function createMechanicRig(capacity) {
  const data = new Float32Array(capacity * BONE_COUNT * 8);
  const texture = new DataTexture(data, 2 * BONE_COUNT, capacity, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  let row = 0;
  function write(i, q, rest, posed) {
    const j = 8 * (row * BONE_COUNT + i);
    q.toArray(data, j);
    const { x, y, z } = t.copy(rest).applyQuaternion(q).sub(posed).multiplyScalar(-0.5);
    data[j + 4] = x * q.w + y * q.z - z * q.y;
    data[j + 5] = y * q.w + z * q.x - x * q.z;
    data[j + 6] = z * q.w + x * q.y - y * q.x;
    data[j + 7] = -x * q.x - y * q.y - z * q.z;
  }
  function pose(role, pitch, yaw, dy, dz, sx, sz, reachX, reachZ, hold = 1, contact, support) {
    if (row >= capacity) throw new Error('Service rig exhausted');
    solve(write, role, pitch, yaw, dy, dz, sx, sz, reachX, reachZ, hold, contact, support);
    return row++;
  }
  return { texture, pose, reset() { row = 0; }, flush() { if (row) texture.needsUpdate = true; } };
}

export const BIND_GLSL = `
attribute vec4 _link;
attribute vec4 _mix;
attribute vec4 _shape;
attribute vec4 iTeam;
uniform highp sampler2D uJoints;
mat3 linearPose;
vec3 shiftPose;
void accumulateJoint(float id,float weight) {
  if (weight < .0001) return;
  ivec2 at=ivec2(int(id)*2,int(iTeam.z+.5));
  vec4 r=texelFetch(uJoints,at,0), d=texelFetch(uJoints,at+ivec2(1,0),0);
  vec3 a = 2.*r.xyz;
  linearPose+=weight*mat3(
    1.-a.y*r.y-a.z*r.z, a.y*r.x+a.z*r.w, a.z*r.x-a.y*r.w,
    a.x*r.y-a.z*r.w, 1.-a.x*r.x-a.z*r.z, a.z*r.y+a.x*r.w,
    a.x*r.z+a.y*r.w, a.y*r.z-a.x*r.w, 1.-a.x*r.x-a.y*r.y
  );
  shiftPose+=weight*2.*(r.w*d.xyz-d.w*r.xyz+cross(r.xyz,d.xyz));
}
void readPose() {
  linearPose=mat3(0.); shiftPose=vec3(0.);
  accumulateJoint(_link.x,_mix.x); accumulateJoint(_link.y,_mix.y);
  accumulateJoint(_link.z,_mix.z); accumulateJoint(_link.w,_mix.w);
}
vec3 turnBone(vec3 v) {return linearPose*v;}
vec3 bendBone(vec3 v,float hold) {
  vec3 delta=(_shape.xyz/32767.)*(_shape.w>.5 ? hold : iTeam.w);
  return linearPose*(v+delta)+shiftPose;
}
`;
