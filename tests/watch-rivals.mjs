// A pass is a change of order on the road, not just a row moving in the tower.
// --calendar runs a complete quarter-distance race on every supported track.
import assert from 'node:assert/strict';
import { config, createRace } from './fm_race_engineer-helpers.mjs';
import { CIRCUITS } from '../js/circuits/index.js';
import { H, SG } from '../js/race/model.js';
const extended = process.argv.includes('--calendar');
const cases = extended ? CIRCUITS.map((t,i)=>[t.id,i+1]) :
  [['monza',1],['silverstone',3],['monaco',2],['sakhir',7]];
let raceCount=0, total=0, rival=0, attempts=0, battles=0, clean=0;
for (const [circuitId,seed] of cases) {
  const race = createRace(config({circuitId, pct:25, seed, live:true, autoPlayer:false}));
  const R = race.R;
  const moves = new Map();
  const report = { circuitId, seed, attempts:0, overlap:0, clear:0, ai:0, late:0, repassed:0, pitExitFromDuel:0, minSide:10 };
  const passed = new Map();
  while(!race.done && race.t < 7200) {
    const flag=R.flag;
    race.step(H);
    for(const c of R.cars) {
      const was=moves.get(c), m=c.pass;
      if (was && m!==was.m) {
        const d=was.m.o;
        moves.delete(c);
        // Pulling off the racing line to enter the pits ends the duel even if
        // the pit-bound car momentarily moves ahead. It must NOT earn a pass.
        if (c.laneForPit || d.laneForPit || c.inPit || d.inPit) report.pitExitFromDuel++;
        else if (R.path.delta(d.s,c.s)>=SG && !c.out && !d.out && !d.finished && !c.finished) {
          assert.ok(was.overlap, circuitId+': a position changed without an overlap');
          assert.equal(flag,'green',circuitId+': pass under a neutralisation');
          report.clear++;
          if (!c.isPlayer && !d.isPlayer) report.ai++;
          if (c.lapsDone>=1) report.late++;
          const last=passed.get(d);
          if(last?.o===c && R.t-last.t<12) report.repassed++;
          passed.set(c,{o:d,t:R.t});
        }
      }
      if(!m?.contest)continue;
      if(!moves.has(c)){
        assert.ok(!c.inPit&&!m.o.inPit&&!m.o.isSC);
        moves.set(c,{m,overlap:false});
        report.attempts++;
      }
      const pair=moves.get(c);
      if(Math.abs(R.path.delta(c.s,m.o.s))<5.3) {
        const side=Math.abs(c.d-m.o.d);
        report.minSide=Math.min(side,report.minSide);
        assert.ok(side>=1.9,circuitId+': side contact at '+race.t+' s ('+side+' m)');
        if(!pair.overlap){pair.overlap=true;report.overlap++}
      }
    }
  }
  assert.ok(race.done&&race.result().completed,circuitId+': race did not finish');
  report.model=R.overtakes;
  console.log(JSON.stringify(report));
  assert.equal(R.overtakes,report.clear,circuitId+': passing count disagrees with track position');
  assert.ok(report.repassed<=1,circuitId+': rapid back-and-forth passes');
  attempts+=report.attempts; battles+=report.overlap; total+=report.clear;
  clean+=report.late; rival+=report.ai; raceCount++;
}
assert.ok(rival>0&&clean>0&&total<attempts);
console.log('Checks passed',JSON.stringify({raceCount,attempts,battles,total,rival,afterOpeningLap:clean}));
