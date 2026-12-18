// Records dev/fixtures/race-snapshots.json: { config, frames: [RaceSnapshot...], result } from the real model (fm_race_engineer).
// Frames are one per second of race time around the grid, the lights, lap 1, the player's pit stops, a safety car and the finish, one every 20 s elsewhere.
//   node dev/fm_race_engineer-fixture.mjs
import { writeFileSync } from 'node:fs';
import { createRace, config } from '../tests/fm_race_engineer-helpers.mjs';
const cfg = config({ type: 'race', circuitId: 'monza', laps: 8, seed: 3 });
const race = createRace(cfg), R = race.R, frames = [];
const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
let next = 0, called = false, hot = 0;
while (!race.done && R.t < 3000) {
  race.step(0.1);
  if (!called && R.lap >= 3 && R.leader && R.leader.s > 2500) { called = true; R.deploySC('Safety car deployed: debris on the track'); }
  const busy = R.t < 32 || R.cars.some(c => c.isPlayer && c.inPit) || (R.sc && R.t - R.sc.tOut < 12) || (R.chequered && R.t - R.tCheq < 10) || (R.flag === 'green' && called && hot-- > 0);
  if (R.scIn) hot = 80;
  if (R.t >= next) { frames.push(JSON.parse(JSON.stringify(race.snapshot(), round))); next = R.t + (busy ? 1 : 20) - 1e-6; }
}
frames.push(JSON.parse(JSON.stringify(race.snapshot(), round)));
const { container, ...plain } = cfg;
const out = JSON.stringify({ config: plain, frames, result: race.result() }, round);
writeFileSync(new URL('./fixtures/race-snapshots.json', import.meta.url), out);
console.log(`${frames.length} frames, ${(out.length / 1024).toFixed(0)} KB, race time ${R.t.toFixed(0)} s, phases ${[...new Set(frames.map(f => f.phase))].join(', ')}, safety car frames ${frames.filter(f => f.sc).length}, player in pit frames ${frames.filter(f => f.cars.some(c => c.isPlayer && c.inPit)).length}`);
