// Worked example of a place module (docs/PLACES.md). Not a real place: it exercises every part of the kit beside the
// main straight of whatever circuit it is loaded on. See it with
//   dev/f1_graphics_engineer-viewer.html?c=monza&place=_example&cam=orbit&s=250&d=-90&dist=260&az=200&y=70
export default {
  id: '_example',
  sources: [{ what: 'nothing real, this is the framework test piece', url: 'docs/PLACES.md' }],

  // Facts about the surroundings. An object, or a function of env when it needs coordinates.
  config: env => ({
    trees: 0.5, kinds: ['broadleaf', 'conifer'],
    // a lake: polygon in world metres (use env.geoPoly([[lat, lon], ...]) for real outlines)
    water: { mode: 'poly', points: (() => { const p = env.path.toWorld(520, -230), o = []; for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; o.push([p.x + Math.cos(a) * 110, p.z + Math.sin(a) * 70]); } return o; })(), margin: 20 },
  }),

  build(ctx) {
    const { kit, behindWall, isNight } = ctx;
    // everything is placed from points 'off' metres behind the right-hand wall; h = track heading there
    const at = (s, off) => behindWall(s, 'R', off);
    const right = h => h - Math.PI / 2;            // heading that points away from the track on the right side
    const face = h => h + Math.PI / 2;             // heading that looks back at the track from the right side

    // 1. a hotel block with lit windows, a glass tower and an old stone house
    let p = at(120, 60);
    kit.building({ x: p.x, z: p.z, w: 46, d: 18, h: 30, rot: face(p.h), style: 'hotel', color: '#e9e2d2' });
    p = at(190, 80);
    const tower = kit.building({ x: p.x, z: p.z, w: 26, d: 26, h: 90, rot: face(p.h), style: 'glass', color: '#9fc4d8' });
    kit.label({ x: p.x - Math.sin(right(p.h)) * 13.2, z: p.z - Math.cos(right(p.h)) * 13.2, y: tower.top - 7, w: 20, h: 4, rot: face(p.h), text: 'GRAND HOTEL', color: '#ffd9a0', bg: null, glow: true });
    p = at(250, 45);
    kit.building({ x: p.x, z: p.z, w: 14, d: 12, h: 9, rot: face(p.h), style: 'stone', roof: 'hip', color: '#d8c9a8' });

    // 2. primitives: a steel and glass pavilion with a curved roof
    p = at(320, 50);
    kit.box({ x: p.x, z: p.z, w: 40, d: 16, h: 7, rot: face(p.h), mat: 'glass', color: '#6f93a8' });
    const loc = (lx, ly, lz) => { const sn = Math.sin(face(p.h)), cs = Math.cos(face(p.h)); return [p.x + lx * cs + lz * sn, p.y + ly, p.z - lx * sn + lz * cs]; };
    const a = [], b = []; for (let i = 0; i <= 12; i++) { const u = i / 12 - 0.5; a.push(loc(u * 46, 8 + Math.cos(u * Math.PI) * 4, -11)); b.push(loc(u * 46, 8 + Math.cos(u * Math.PI) * 4, 11)); }
    kit.ribbon({ a, b, color: '#eef0f2', under: '#7d8087', mat: 'metal' });
    for (const u of [-0.5, 0, 0.5]) kit.truss({ from: loc(u * 44, 0, 10), to: loc(u * 44, 8 + Math.cos(u * Math.PI) * 4, 10), size: 0.9, color: '#d9dbde' });
    kit.arch({ x: loc(0, 0, 26)[0], z: loc(0, 0, 26)[2], span: 30, rise: 14, thick: 1.2, depth: 1.2, rot: face(p.h), color: '#c8302a', mat: 'metal' });
    kit.cylinder({ x: loc(-34, 0, 0)[0], z: loc(-34, 0, 0)[2], r: 5, h: 22, color: '#d9d4c8' });
    kit.dome({ x: loc(-34, 0, 0)[0], z: loc(-34, 0, 0)[2], y: p.y + 22, r: 5, h: 4, color: '#3f7f6a', mat: 'metal' });

    // 3. signs and lights
    p = at(380, 14);
    kit.sign({ x: p.x, z: p.z, w: 12, h: 3, rot: face(p.h), logo: 'pirelli', lift: 5 });
    p = at(420, 30);
    kit.floodlight({ x: p.x, z: p.z, h: 34, rot: face(p.h) });
    if (isNight) kit.lightStrip({ from: loc(-23, 7.2, 8.2), to: loc(23, 7.2, 8.2), color: '#7fd0ff', thick: 0.25 });

    // 4. ground: a car park decal, trees around it, a pond with a boat on the lake from config.water
    p = at(470, 70);
    kit.decal({ x: p.x, z: p.z, w: 60, d: 40, rot: p.h, color: '#3c3d40' });
    kit.reserve({ x: p.x, z: p.z, w: 60, d: 40, rot: p.h });
    const l = at(455, 70), r = at(485, 112);
    kit.treeLine({ from: [l.x, l.z], to: [r.x, r.z], kind: 'palm', spacing: 8 });
    const lake = ctx.path.toWorld(520, -230);
    kit.yacht({ x: lake.x, z: lake.z, len: 26, rot: 0.7 });

    // 5. stands: one beside the track (the planner sets it back from the wall), one free-standing facing the pavilion
    kit.trackStand({ s: 620, side: 'R', len: 60, rows: 18, roof: true });
    p = at(330, 110);
    kit.grandstand({ x: p.x, z: p.z, facing: face(p.h), len: 40, rows: 12 });
  },
};
