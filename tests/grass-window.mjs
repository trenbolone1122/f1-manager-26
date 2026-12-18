// Grass never springs up at the edge of its window. Node only.
// Every grass layer is a window of tufts that follows the camera. A tuft the window reaches while it is still inside the
// layer's fade distance stands up at once, and at speed that reads as grass popping in all along the road. This test
// repeats the window and fade maths of js/drive/world/flora/grass.js for every quality tier and checks that
//   1. where a window ends inside the view, its tufts have already faded to nothing (driven cameras, longest lens),
//   2. the next cascade is standing where the one before has gone, so the handover leaves no bare ring,
//   3. through a long lens (watched cameras) the same holds, because the fades are bound to the window as well.
import assert from 'node:assert/strict';
const { grassFadePlan, GRASS_WINDOW: G } = await import('../js/drive/world/flora/grass.js');

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// what the vertex shader multiplies a tuft's height by, for the tuft that fades furthest out (h2 = 1) or nearest (h2 = 0)
const fadeK = (h2) => 1 - G.FADE_SPREAD + 2 * G.FADE_SPREAD * h2;
const fOut = (f, camDist, zoom, h2) => (1 - smooth(f.fadeOut0 * fadeK(h2), f.fadeOut1 * fadeK(h2), camDist / zoom)) * (1 - smooth(f.reach * G.WIN_SOFT, f.reach, camDist));
const fIn = (f, camDist, zoom, h2) => (f.fadeIn1 > 0.01 ? Math.max(smooth(f.fadeIn0 * fadeK(h2), f.fadeIn1 * fadeK(h2), camDist / zoom), f.prevReach > 0 ? smooth(f.prevReach * G.WIN_SOFT, f.prevReach, camDist) : 0) : 1);
const TIERS = Object.keys(G.tiers), VERGE = ['vergeC0', 'vergeC1', 'vergeC2'], ROUGH = ['roughC0', 'roughC1', 'plants'];

// where the edge ramp of a window begins, as a distance from the camera
/** Verge: along the track ahead of a camera that looks along it; on a bend the chord is shorter than the arc. */
const vergeEdge = (c, radius) => { const arc = (0.5 + G.VERGE_BIAS - G.WIN_RAMP) * c.nS * c.stepS; return radius ? 2 * radius * Math.sin(Math.min(Math.PI / 2, arc / (2 * radius))) : arc; };
/** Rough: the square window is world aligned and centred ahead of the camera; heading and view angle in radians. */
function roughEdge(c, heading, off) {
  const L = c.n * c.step, half = (0.5 - G.WIN_RAMP) * L, cx = Math.cos(heading) * G.ROUGH_FWD * L, cz = Math.sin(heading) * G.ROUGH_FWD * L;
  const dx = Math.cos(heading + off), dz = Math.sin(heading + off);
  // the camera sits at (-cx, -cz) from the window centre
  const tx = dx > 0 ? (half + cx) / dx : dx < 0 ? (-half + cx) / dx : Infinity, tz = dz > 0 ? (half + cz) / dz : dz < 0 ? (-half + cz) / dz : Infinity;
  return Math.min(tx, tz);
}

for (const q of TIERS) {
  const plan = grassFadePlan(q), cfg = G.tiers[q];
  ok(`${q}: where a verge window ends ahead, its tufts are down (straight, and bends down to 120 m radius)`, () => {
    for (const k of VERGE) for (const radius of [0, 400, 120]) for (const zoom of [0.85, 1, G.DRIVE_ZOOM]) {
      const d = vergeEdge(cfg[k], radius), v = fOut(plan[k], d, zoom, 1);
      // on a bend the far cascade is seen across the inside of the corner, a little nearer than it is along the road
      assert.ok(v <= (radius && radius < 400 ? 0.12 : 0.02), `${k} radius ${radius} zoom ${zoom}: a tuft ${d.toFixed(1)} m away stands ${(v * 100).toFixed(0)}% tall at the window edge`);
    }
  });
  ok(`${q}: where a rough window ends inside the view, its tufts are down (every heading, out to ${(G.VIEW_HALF * 180 / Math.PI).toFixed(0)} degrees off the lens axis)`, () => {
    for (const k of ROUGH) {
      if (!cfg[k].n) continue;
      for (let h = 0; h < 360; h += 3) for (let a = -G.VIEW_HALF; a <= G.VIEW_HALF + 1e-9; a += G.VIEW_HALF / 16) for (const zoom of [0.85, G.DRIVE_ZOOM]) {
        const d = roughEdge(cfg[k], h * Math.PI / 180, a), v = fOut(plan[k], d, zoom, 1);
        assert.ok(v <= 0.02, `${k} heading ${h} view ${(a * 180 / Math.PI).toFixed(0)}: a tuft ${d.toFixed(1)} m away stands ${(v * 100).toFixed(0)}% tall at the window edge`);
      }
    }
  });
  ok(`${q}: a cascade is up where the one before it has gone down`, () => {
    for (const [a, b] of [['vergeC0', 'vergeC1'], ['vergeC1', 'vergeC2'], ['roughC0', 'roughC1']]) {
      const A = plan[a], B = plan[b];
      assert.ok(B.fadeIn0 <= A.fadeOut0 + 1e-6 && B.fadeIn1 <= A.fadeOut1 + 1e-6, `${b} starts at ${B.fadeIn0.toFixed(1)}..${B.fadeIn1.toFixed(1)} m, ${a} ends at ${A.fadeOut0.toFixed(1)}..${A.fadeOut1.toFixed(1)} m`);
      for (const zoom of [0.85, 1, G.DRIVE_ZOOM, 1.6, 2.85]) for (let d = 0.5; d < A.reach * 1.2; d += 0.25) {
        const sum = fOut(A, d, zoom, 0.5) + fIn(B, d, zoom, 0.5) * fOut(B, d, zoom, 0.5);
        assert.ok(sum >= 0.72, `${a} to ${b}, zoom ${zoom}: ${d.toFixed(1)} m from the camera the two stand ${(sum * 100).toFixed(0)}% tall together`);
      }
    }
  });
  ok(`${q}: through a long lens the fades still end inside the window`, () => {
    for (const k of [...VERGE, ...ROUGH]) {
      if (cfg[k].n === 0) continue;
      const f = plan[k];
      for (const zoom of [1.6, 2.85]) assert.ok(fOut(f, f.reach, zoom, 1) === 0 && fOut(f, f.reach * 0.6, zoom, 1) > 0.5, `${k} zoom ${zoom}`);
    }
  });
  ok(`${q}: the near grass still reaches as far as before the windows were bound (hero strip 10 m, near rough 20 m)`, () => {
    assert.ok(plan.vergeC0.fadeOut1 >= 10 && plan.roughC0.fadeOut1 >= 20, `${plan.vergeC0.fadeOut1.toFixed(1)} m, ${plan.roughC0.fadeOut1.toFixed(1)} m`);
  });
}
console.log(`grass-window: ${n} checks passed`);
