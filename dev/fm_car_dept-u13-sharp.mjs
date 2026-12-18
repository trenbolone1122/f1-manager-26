// Update 13 (fm_car_dept): a well run team. Dev only. A car policy for dev/fm_car_dept-run.mjs that plays the car department the
// way a careful player would: the best value project in every design slot, the chassis developed every year, the factory built up
// as fast as the money allows. Staff and money stay with the routine managers of the other departments.
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
const FAC = ['windTunnel', 'design', 'simulator', 'factory', 'dyno'];
export function sharp(state) {
  const id = state.teamId; const t = state.teams[id]; const car = t.car; if (!car) return;
  // facilities: one at a time, the cheapest way to more development first
  if (t.facilities && !Object.values(t.facilities).some(f => f.project)) {
    const o = FAC.map(f => ({ f, q: C.facilityQuote(state, id, f, 'upgrade') })).filter(x => x.q.ok && S.cash(state, id) > x.q.cost + 12e6).sort((a, b) => t.facilities[a.f].level - t.facilities[b.f].level)[0];
    if (o) C.startFacilityProject(state, id, o.f, 'upgrade');
  }
  if (state.phase !== 'season') return;
  const prog = S.seasonProgress(state); const over = S.roundsLeft(state) === 0;
  const left = () => S.devBudgetLeft(state, id) - 150000 * S.roundsLeft(state);
  // the chassis: every year, a new concept for new rules or when the chassis is well off the best
  if (!over && prog >= 0.1 && !(car.next.chassis && car.next.chassis.kind) && !car.projects.some(p => p.kind === 'chassis')) {
    const g = C.chassisGrid(state).by[id]; const reset = state.regs && state.regs.next === state.season + 1;
    const focus = reset || g.gap >= 8 ? 'concept' : 'evolution';
    const f = C.chassisForecast(state, id, { kind: 'chassis', focus });
    if (f.ok && f.cost < left() * 0.6) C.startProject(state, id, { kind: 'chassis', focus });
  }
  for (let i = 0; i < 4; i++) {
    const slots = C.designSlots(state, id); const used = car.projects.filter(p => p.stage === 'design').length; if (used >= slots) break;
    const kind = over || prog > 0.4 ? 'research' : 'upgrade'; const atr = C.atrStatus(state, id); let best = null;
    for (const pid of C.DEV_PARTS) { const P = C.partById[pid];
      for (const F of P.focus) {
        const testing = !P.test ? null : atr.runsLeft >= C.TESTING.standard.runs * P.test ? 'standard' : 'light';
        const f = C.forecast(state, id, { kind, part: pid, focus: F.id, intensity: 'normal', testing });
        if (!f.ok || f.cost > left()) continue;
        const v = (f.car.pace + 0.25 * f.car.tyreWear) / f.cost; if (!best || v > best.v) best = { v, spec: { kind, part: pid, focus: F.id, intensity: 'normal', testing } };
      } }
    if (!best || !C.startProject(state, id, best.spec).ok) break;
  }
}
