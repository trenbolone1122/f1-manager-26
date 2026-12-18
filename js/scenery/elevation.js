// Construction-time policy, independent of the camera, for every shared
// street building. Measure to the nearest part of the *rotated footprint*,
// including a second branch of the circuit across a tight switchback.
export function facadeRange(path, x, z, width, depth, rot) {
  const c = Math.cos(rot), s = Math.sin(rot), w = width * .5, d = depth * .5;
  const limit = 190 + Math.hypot(w,d);
  let best = 190 * 190;
  for (let i = 0; i < path.n; i++) {
    const a = path.px[i] - x;
    if (a > limit || a < -limit) continue;
    const b = path.pz[i] - z;
    if (b > limit || b < -limit) continue;
    const u = Math.max(0, Math.abs(c*a - s*b) - w);
    const v = Math.max(0, Math.abs(s*a + c*b) - d);
    best = Math.min(best,u*u + v*v);
  }
  return Math.sqrt(best);
}

// Optional build audit. Measure only the wall and its relief, explicitly
// excluding plinths, rooftop HVAC, towers and every neighbouring building
// in the same batch. No history or callbacks are attached during gameplay.
export function measureWalls(scn, kind, style, x, y, z, w, d, h, rot, range, plan) {
  if (!scn.elevationAudit) return;
  const record = {kind,style,x,y,z,w,d,h,rot,range,main:plan?.main,
    sides:plan?.sides?.filter(Boolean).length || 0, bands:0,wall:0,relief:0,projection:0};
  scn.elevationAudit.push(record);
  const c = Math.cos(rot), s = Math.sin(rot);
  return (wall,trim,initialWall,initialTrim,cx,cz,width,depth) => {
    record.bands++;
    record.wall += (wall.idx.length-initialWall)/3;
    record.relief += (trim.idx.length-initialTrim)/3;
    const p=trim.pos;
    for (let j=initialTrim;j<trim.idx.length;j++) {
      const a=3*trim.idx[j], dx=p[a]-cx, dz=p[a+2]-cz;
      const extent=Math.max(Math.abs(dx*c-dz*s)-width*.5,Math.abs(dx*s+dz*c)-depth*.5);
      record.projection=Math.max(record.projection,extent);
    }
  };
}
