// Unit test for optional env.energyMode ('overtake' | 'balanced' | 'harvest') in drive physics.
import assert from 'node:assert/strict';
import { createDrivetrainState, stepDrivetrainLogic, updateErsEnergy } from '../js/drive/physics/drivetrain.js';
import { createWorld } from '../js/drive/world.js';

let passed = 0;
function ok(msg) { passed++; console.log(`  PASS  ${msg}`); }

// --- 1. Pure drivetrain unit test: balanced vs overtake vs harvest ---
{
  const runTick = (mode, overtake = false, ers0 = 0.25) => {
    const ds = createDrivetrainState();
    ds.ers = ers0;
    ds.gear = 6;
    stepDrivetrainLogic(ds, 1 / 120, {
      u: 65, speed: 65, throttle: 1, brake: 0, omegaRear: 180,
      gearsAssist: true, gearUp: false, gearDown: false,
      overtake, overtakeArmed: true, energyMode: mode,
      launchHold: false, noReverse: false, limiterSpeed: 0,
    });
    return ds;
  };

  const dDefault = runTick(undefined);
  const dBal = runTick('balanced');
  const dOv = runTick('overtake');
  const dHarv = runTick('harvest');
  const dHarvManual = runTick('harvest', true);

  assert.equal(dDefault.deploy, dBal.deploy, 'undefined energyMode matches balanced exactly');
  assert.equal(dDefault.overtakeActive, dBal.overtakeActive, 'undefined overtakeActive matches balanced');
  assert.ok(dOv.overtakeActive === true && dOv.deploy > dBal.deploy,
    `overtake mode deploys more than balanced (${dOv.deploy.toFixed(3)} vs ${dBal.deploy.toFixed(3)})`);
  assert.equal(dHarv.deploy, 0, 'harvest mode suppresses automatic MGU-K deploy');
  assert.equal(dHarv.overtakeActive, false, 'harvest mode keeps overtakeActive false without button');
  assert.ok(dHarvManual.overtakeActive === true && dHarvManual.deploy > 0.5,
    'manual overtake button still overrides harvest mode');

  // Verify harvest mode regens faster under braking + high-speed super-clipping
  const bHarv = createDrivetrainState(); bHarv.ers = 0.40;
  const bBal = createDrivetrainState(); bBal.ers = 0.40;
  for (let i = 0; i < 120; i++) {
    updateErsEnergy(bHarv, 1 / 120, { deployW: 0, harvestW: 220000, overtakeArmed: false, energyMode: 'harvest', throttle: 0, speed: 60 });
    updateErsEnergy(bBal, 1 / 120, { deployW: 0, harvestW: 220000, overtakeArmed: false, energyMode: 'balanced', throttle: 0, speed: 60 });
  }
  assert.ok(bHarv.ers > bBal.ers + 0.01, `harvest mode regens faster than balanced (${bHarv.ers.toFixed(3)} vs ${bBal.ers.toFixed(3)})`);
  ok(`drivetrain modes verified (bal=${dBal.deploy.toFixed(2)}, ov=${dOv.deploy.toFixed(2)}, harv=${dHarv.deploy.toFixed(2)}, regen=${bHarv.ers.toFixed(3)}>${bBal.ers.toFixed(3)})`);
}

// --- 2. Full createDriveCar step integration with env.energyMode ---
{
  const runCar = (energyMode, overtakeArmed) => {
    const w = createWorld({ circuitId: 'spa', numCars: 1, mode: 'race', difficulty: 'pro' });
    w.body.place(1850, 0, 58, 0);
    // Run 6 seconds at full throttle straight down Kemmel straight
    for (let i = 0; i < 360; i++) {
      w.body.step(1 / 60, { steer: 0, throttle: 1, brake: 0 }, { energyMode, overtakeArmed });
    }
    return { ers: w.body.ers, speed: w.body.speed, deploy: w.body.deploy, overtakeActive: w.body.overtakeActive };
  };

  // Free air (overtakeArmed = false): harvest builds/holds ERS and is slowest; overtake drains fastest and reaches highest speed once ERS dips below 0.45
  const hFree = runCar('harvest', false);
  const bFree = runCar('balanced', false);
  const oFree = runCar('overtake', false);
  assert.ok(hFree.ers > bFree.ers && bFree.ers > oFree.ers,
    `free-air ERS ordering harvest > balanced > overtake (${hFree.ers.toFixed(3)} > ${bFree.ers.toFixed(3)} > ${oFree.ers.toFixed(3)})`);
  assert.ok(oFree.speed >= bFree.speed && bFree.speed > hFree.speed + 2.0,
    `free-air speed ordering overtake >= balanced > harvest (${(oFree.speed * 3.6).toFixed(1)}, ${(bFree.speed * 3.6).toFixed(1)}, ${(hFree.speed * 3.6).toFixed(1)} km/h)`);

  // Armed within 1s (overtakeArmed = true): overtake mode unlocks extended high-speed taper (> balanced speed)
  const bArmed = runCar('balanced', true);
  const oArmed = runCar('overtake', true);
  assert.ok(oArmed.speed > bArmed.speed + 1.0,
    `armed overtake reaches higher top speed than balanced (${(oArmed.speed * 3.6).toFixed(1)} vs ${(bArmed.speed * 3.6).toFixed(1)} km/h)`);
  assert.equal(oArmed.overtakeActive, true, 'overtake mode sets overtakeActive true');
  assert.equal(hFree.overtakeActive, false, 'harvest mode keeps overtakeActive false');
  ok(`physics integration verified: harv=${(hFree.speed * 3.6).toFixed(1)}km/h(ers=${hFree.ers.toFixed(2)}), bal=${(bFree.speed * 3.6).toFixed(1)}km/h(ers=${bFree.ers.toFixed(2)}), ov=${(oFree.speed * 3.6).toFixed(1)}km/h(ers=${oFree.ers.toFixed(2)}), ovArmed=${(oArmed.speed * 3.6).toFixed(1)}km/h`);
}

console.log(`\nALL ${passed} ENERGY-MODE CHECKS PASSED.`);
