// node tests/engine-sound.mjs
// Real sound-pack decodes and short, in-memory stereo renders. No browser or device.
import assert from 'node:assert/strict';
import { OfflineAudioContext } from 'node-web-audio-api';
import pack from '../assets/audio/pack-drive.js';
import { audio, createBroadcastSound } from '../js/audio.js';
import { bodyEngineRpm, createDriveAudio } from '../js/drive/audio/index.js';
import { createBroadcastField } from '../js/drive/audio/broadcast.js';
import { raceGearRpm, RPM_IDLE, RPM_SPAN } from '../js/drive/audio/engine.js';
import { decodeSamplePack } from '../js/drive/audio/sample-pack.js';
import { OpponentMatcher } from '../js/drive/audio/spatial.js';
import { createDrivetrainState } from '../js/drive/physics/drivetrain.js';

const gearTop = createDrivetrainState().gearTop;
const redline = RPM_IDLE + RPM_SPAN;
assert.equal(bodyEngineRpm({ rpm: 1, speed: 90 }), redline);
assert.equal(bodyEngineRpm({ rpmRaw: 9682, rpm: 0.7 }), 9682);
for (const v of [60 / 3.6, 80 / 3.6]) {
  const pit = raceGearRpm(v, true, false);
  assert.equal(bodyEngineRpm({ speed: v, gear: pit.gear }, { active: true, inLimiter: true }), pit.rpm);
}
for (let i = 0; i < 7; i++) {
  const g = i + 1, v = gearTop[i];
  const before = raceGearRpm(v * 0.96, false, false, g);
  const after = raceGearRpm(v * 0.965, false, false, g);
  assert.equal(before.gear, g);
  assert.equal(after.gear, g + 1);
  assert.ok(after.rpm < before.rpm && after.rpm > 8000);
  assert.equal(raceGearRpm(v * 0.95, false, false, g + 1).gear, g + 1);
  assert.equal(raceGearRpm(v * 0.77, false, false, g + 1).gear, g);
}

const rpm = 11000, speed = gearTop[5] * rpm / redline;
const car = (id, x) => ({ id, x, y: 0, z: -12, h: Math.PI / 2, v: speed, vx: speed, vz: 0, throttle: 1 });
const camera = { position: { x: 0, y: 2, z: 0 }, matrixWorld: { elements: [1, 0, 0] } };
const shot = { type: 'onboard', onboard: true, kind: 'cockpit' };
const race = { phase: 'racing', events: [], cars: [] };
const focus = car('focus', -45);
const opts = { speed: 1, camera, shot, focus };
const cars = [focus, ...[22, -12, 15, 36, 4].map((dx, i) => car('r' + i, focus.x + dx))];
const field = createBroadcastField(cars);
field.update(race, opts);
assert.equal(field.near.length, 4);
assert.equal(field.focus.doppler, 1);
assert.ok(field.near.every(a => a.doppler === 1 && a.id !== focus.id));
assert.equal(field.near[0].id, 'r4');
const full = field.focus.rpmRaw;
focus.throttle = 0;
focus.vx *= 16;
field.update(race, { ...opts, speed: 16 });
assert.equal(field.focus.rpmRaw, full, 'lifting changes load, not the gear ratio');
assert.equal(field.focus.doppler, 1);
assert.ok(field.focus.suppressShift && field.focus.level < 1);
focus.throttle = 1;
field.update(race, { ...opts, shot: { type: 'chase' } });
assert.equal(field.focus.doppler, 1);
const chase = field.focus.level;
field.update(race, { ...opts, shot: { type: 'heli' }, cut: true });
assert.ok(field.focus.level < chase && field.focus.suppressShift);
field.update({ phase: 'grid', lights: 5 }, opts);
assert.ok(field.focus.rpmRaw > 8500);
focus.v = 0; focus.inPit = true; focus.pitPhase = 'stop'; focus.pit = { dur: 2.4, t: 1 };
field.update(race, opts);
assert.equal(field.focus.rpmRaw, 4850);
assert.ok(!field.focus.limiter);
focus.pit.t = 2.35;
field.update(race, opts);
assert.ok(field.focus.rpmRaw > 6700);
focus.out = true;
assert.equal(field.update(race, opts).focus, null);
Object.assign(focus, car('focus', -45), { out: false, inPit: false, pitPhase: null });

const matcher = new OpponentMatcher(2);
matcher.updateFromWorld(focus, cars.slice(1, 3));
const ids = matcher.slotId.slice();
assert.notEqual(ids[0], ids[1]);
cars[1].x = focus.x + 1;
matcher.updateFromWorld(focus, cars.slice(1, 3));
assert.deepEqual(matcher.slotId, ids, 'identity survives changes in distance order');

const watch = new OfflineAudioContext(2, 48000 * 3.6, 48000);
const drive = new OfflineAudioContext(2, 44100, 44100);
assert.equal(audio.init({ context: watch, broadcast: true }), true);
assert.equal(await audio.preload('drive'), true);
assert.equal(decodeSamplePack(pack, drive), decodeSamplePack(pack, watch));
assert.equal(audio.debug().packs.menu, 'idle');
audio.setVolumes({ sfx: 0 });
const broadcast = createBroadcastSound({ cars: [focus] });
const update = patch => broadcast.update(1 / 60, race, { ...opts, ...patch });
focus.gear = 5; focus.rpm = 11900;
update();
focus.gear = 6; focus.rpm = rpm;
update({ cut: true });
assert.equal(audio.debug().focus.shifts, 0, 'no spurious gear sound on a camera cut');
focus.gear = 5; focus.rpm = 11900;
update({ speed: 16 });
assert.equal(audio.debug().focus.shifts, 0, 'no piled-up shifts in fast forward');
focus.gear = 6; focus.rpm = rpm;
update();
assert.equal(audio.debug().focus.shifts, 1);
assert.ok(audio.debug().engine);
const tv = { type: 'tv' };
const transitions = [
  [0.8, () => update({ speed: 16 })],
  [1.6, () => update({ shot: tv })],
  [2.2, () => { focus.x = 45; update({ shot: tv }); }],
  [2.8, () => update({ paused: true })],
  [3.1, () => update()],
];
const scheduled = transitions.map(([when, apply]) => watch.suspend(when).then(() => {
  apply(); return watch.resume();
}));
const [watched] = await Promise.all([watch.startRendering(), ...scheduled]);
broadcast.dispose();
assert.equal(audio.debug().engine, false);
assert.equal(audio.debug().trafficVoices, 0);
const player = createDriveAudio({ context: drive });
player.setVolumes({ sfx: 0 });
player.playerEngine({ rpm, speed, gear: 6, throttle: 1, camera: 'cockpit' });
assert.ok(await player.init());
await player._host.sync();
assert.ok(player._host.ready);
const driven = await drive.startRendering();
player.pause();
player.stopSession();
assert.equal(player.debug().paused, false);

function samples(buf, from, to, channel = 0) {
  return buf.getChannelData(channel).subarray(Math.round(from * buf.sampleRate), Math.round(to * buf.sampleRate));
}
function rms(data) {
  return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
}
function bankPitch(buf, start, end, channel = 0) {
  const data = samples(buf, start, end, channel);
  let peak = 0, hz = 0;
  for (let f = 200; f <= 370; f++) {
    const coef = 2 * Math.cos(2 * Math.PI * f / buf.sampleRate);
    let a = 0, b = 0;
    for (let i = 0; i < data.length; i++) {
      const next = data[i] + coef * a - b; b = a; a = next;
    }
    const energy = a * a + b * b - coef * a * b;
    if (energy > peak) { peak = energy; hz = f; }
  }
  return hz;
}
const bank = [bankPitch(driven, 0.3, 0.8), bankPitch(watched, 0.3, 0.8), bankPitch(watched, 1, 1.55)];
for (const hz of bank) assert.ok(Math.abs(hz - rpm / 40) < 4, 'bank pitch: ' + bank);
const pass = [bankPitch(watched, 1.8, 2.17), bankPitch(watched, 2.4, 2.77, 1)];
assert.ok(pass[0] > 315 && pass[1] < 250, 'fly-by pitch: ' + pass);
assert.ok(rms(samples(watched, 1.8, 2.17)) > 2 * rms(samples(watched, 1.8, 2.17, 1)));
assert.ok(rms(samples(watched, 2.4, 2.77, 1)) > 2 * rms(samples(watched, 2.4, 2.77)));
assert.ok(rms(samples(watched, 2.92, 3.08)) < 1e-5);
assert.ok(rms(samples(watched, 3.35, 3.57)) > 0.03);
const peaks = [driven, watched].map(buf => Math.max(...[0, 1].map(i =>
  buf.getChannelData(i).reduce((max, x) => Math.max(max, Math.abs(x)), 0))));
for (const peak of peaks) assert.ok(peak > 0.08 && peak < 1);
const levels = [driven, watched].map(buf => rms(samples(buf, 0.3, 0.8)));
assert.ok(Math.abs(20 * Math.log10(levels[0] / levels[1])) < 4, 'onboard level mismatch');
console.log('Engine sound checks passed', { bankHz: bank, passHz: pass, peaks, rms: levels });
