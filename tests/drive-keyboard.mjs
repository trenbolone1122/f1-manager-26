// Keyboard playability checks for the driven car. Run: node tests/drive-keyboard.mjs
//
// A scripted driver presses keys the way a person does (binary keys through the same ramps as js/drive/input.js) and
// laps the full driving world. The car must stay catchable and tidy with the default aids, and a beginner who only holds
// keys must get round with the aids on High. These guard the steering aid against the regression where a slide at speed
// could no longer be caught.
import assert from 'node:assert/strict';
import { createWorld, STEP } from '../js/drive/world.js';
import { keyboard } from './support/drive-handling.mjs';

const DEG = 57.2958;

function drive(circuitId, style, opts = {}, maxT = 260) {
  const w = createWorld({ circuitId, mode: 'trial', ...opts });
  const b = w.body;
  const { input, key } = keyboard();
  const st = input.state;
  let L = false, R = false, T = true, B = false;
  const r = { lap: null, valid: false, spinT: 0, offT: 0, scrubT: 0, maxBeta: 0, hits: 0, t: 0 };
  for (let t = 0; t < maxT && r.lap == null; t += STEP) {
    const a = w.autoControls(0.97);            // where a competent driver would point the car and use the pedals
    if (style === 'tap') {                     // attentive player: taps towards the line, lifts and brakes on time
      L = a.steer > st.steer + 0.12 || (L && a.steer > st.steer - 0.02);
      R = a.steer < st.steer - 0.12 || (R && a.steer < st.steer + 0.02);
      if (L && R) { L = a.steer > st.steer; R = !L; }
      T = a.throttle > 0.35; B = a.brake > 0.25;
    } else if (style === 'hold') {             // casual player: holds the steering key through the corner, late on the brakes
      L = a.steer > 0.18; R = a.steer < -0.18; T = a.brake < 0.2; B = a.brake > 0.2;
    } else {                                   // beginner: holds the steering key, never lifts, never brakes
      L = a.steer > 0.18; R = a.steer < -0.18; T = true; B = false;
    }
    key('KeyA', L); key('KeyD', R); key('KeyW', T); key('KeyS', B);
    w.step(STEP, input.read(STEP, b.speed));
    for (const e of w.drain()) { if (e.type === 'hit') r.hits++; if (e.type === 'lap') { r.lap = e.time; r.valid = e.valid; } }
    assert.ok(['x', 'y', 'z', 'h'].every(k => Number.isFinite(b[k])), 'non-finite car state');
    const beta = Math.abs(Math.atan2(b.w || 0, Math.max(Math.abs(b.u || 0), 3))) * DEG;
    const frontSlip = Math.max(Math.abs(b.wheels[0].slipAngle || 0), Math.abs(b.wheels[1].slipAngle || 0)) * DEG;
    if (beta > 25 && b.speed > 8) r.spinT += STEP;
    if (b.speed > 40 && frontSlip > 8) r.scrubT += STEP;
    if (b.offTrack) r.offT += STEP;
    if (b.speed > 20) r.maxBeta = Math.max(r.maxBeta, beta);
    r.t = t;
  }
  input.dispose();
  w.dispose();
  return r;
}

const out = [];
const test = (name, fn) => { const t0 = Date.now(); const info = fn(); out.push(`ok  ${name}  [${info}]  (${((Date.now() - t0) / 1000).toFixed(1)}s)`); };
const fmt = r => `lap ${r.lap == null ? 'none' : r.lap.toFixed(2)}${r.valid ? '' : '*'} off ${r.offT.toFixed(1)}s spin ${r.spinT.toFixed(1)}s scrub ${r.scrubT.toFixed(1)}s hits ${r.hits} beta ${r.maxBeta.toFixed(1)}`;

test('default aids, attentive keyboard driver: clean laps, no spin, no front plough', () => {
  const info = [];
  for (const [id, lim] of [['spa', 118], ['silverstone', 99], ['suzuka', 100], ['monaco', 80]]) {
    const r = drive(id, 'tap');
    assert.ok(r.lap != null, `${id}: no lap completed`);
    assert.ok(r.lap < lim, `${id}: lap too slow for an attentive driver (${r.lap.toFixed(2)} s)`);
    assert.equal(r.spinT, 0, `${id}: the car spun`);
    assert.ok(r.maxBeta < 15, `${id}: slide of ${r.maxBeta.toFixed(1)} deg at speed`);
    assert.ok(r.scrubT < 0.3, `${id}: front tyres ploughing for ${r.scrubT.toFixed(1)} s`);
    assert.ok(r.offT < 4, `${id}: off the track for ${r.offT.toFixed(1)} s`);
    info.push(`${id} ${fmt(r)}`);
  }
  return info.join(' | ');
});

test('default aids, key held through fast corners: the nose tucks in, the car never spins', () => {
  const info = [];
  for (const id of ['spa', 'silverstone']) {
    const r = drive(id, 'hold');
    assert.ok(r.lap != null, `${id}: no lap completed`);
    assert.ok(r.spinT < 0.3, `${id}: the car spun for ${r.spinT.toFixed(1)} s`);
    assert.ok(r.scrubT < 0.3, `${id}: front tyres ploughing for ${r.scrubT.toFixed(1)} s`);
    assert.ok(r.maxBeta < 15, `${id}: slide of ${r.maxBeta.toFixed(1)} deg at speed`);
    info.push(`${id} ${fmt(r)}`);
  }
  return info.join(' | ');
});

test('default aids in the wet on intermediates: still catchable', () => {
  const r = drive('spa', 'tap', { weather: { rain: 0.4, wet: 0.45 }, compound: 'I' });
  assert.ok(r.lap != null, 'no lap completed');
  assert.equal(r.spinT, 0, 'the car spun in the wet');
  assert.ok(r.maxBeta < 15, `slide of ${r.maxBeta.toFixed(1)} deg at speed`);
  return `spa ${fmt(r)}`;
});

test('aids on High: a beginner holding the keys flat gets a valid lap with no wall contact', () => {
  const info = [];
  for (const id of ['silverstone', 'monaco']) {
    const r = drive(id, 'flat', { assists: { steering: 2, braking: 2 } });
    assert.ok(r.lap != null && r.valid, `${id}: no valid lap`);
    assert.equal(r.hits, 0, `${id}: ${r.hits} wall contacts`);
    assert.equal(r.spinT, 0, `${id}: the car spun`);
    assert.ok(r.offT < 0.5, `${id}: off the track for ${r.offT.toFixed(1)} s`);
    info.push(`${id} ${fmt(r)}`);
  }
  return info.join(' | ');
});

console.log(out.join('\n'));
console.log(`ALL ${out.length} KEYBOARD PLAYABILITY CHECKS PASSED`);
