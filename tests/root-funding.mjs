// Owner funding figures and the one-time top-ups for older careers (game.js applyGrants). node tests/root-funding.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import { TEAM_PROFILE } from '../js/data/paddock.js';
import { BACKGROUNDS } from '../js/data/world.js';

const M = 1e6; let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const fresh = (teamId, background = 'engineer', seed = 5) => G.newGame({ manager: { name: 'Test', background }, teamId, seed });
const fin = (st, id = st.teamId) => st.teams[id].finance;
const reload = (st) => G.deserialize(G.serialize(st));

{
  assert.equal(BACKGROUNDS.find((b) => b.id === 'financier').effects.startingCash, 20 * M);
  for (const id of ['haas', 'ferrari', 'astonmartin']) {
    const a = fresh(id, 'engineer'), b = fresh(id, 'financier');
    assert.equal(fin(b).cash - fin(a).cash, 20 * M, `${id}: a financier starts with $20M more`);
    assert.deepEqual(b.grants, { financier20: true, amBudget: true, cap75: true, dev35: true });
  }
  ok('a financier brings $20M');
}
{
  const top = Math.max(...Object.values(TEAM_PROFILE).map((p) => p.budget));
  assert.equal(TEAM_PROFILE.astonmartin.budget, top); assert.equal(TEAM_PROFILE.astonmartin.cash0, TEAM_PROFILE.ferrari.cash0);
  const am = fresh('astonmartin'), fe = fresh('ferrari'), p = fin(am).plan;
  assert.equal(p.budget, fin(fe).plan.budget); assert.equal(fin(am).cash, fin(fe).cash);
  assert.equal(p.invest, 140 * M); assert.equal(p.funding, 295 * M);
  // the allowance is real money: income planned for the year is that much above the planned costs of running the team
  const rival = fin(fresh('haas'), 'astonmartin').plan;
  assert.ok(!rival.invest && rival.budget === p.budget && rival.funding === p.funding, 'a rival Aston Martin has the same budget and funding');
  // (a rival also pays a team principal, which the player's team does not: that is the rest of the difference)
  const gap = rival.central - p.central;
  assert.ok(gap > 100 * M && gap <= 140 * M && p.central < 190 * M, `the player keeps the allowance out of central costs (${S.fmtMoney(rival.central)} against ${S.fmtMoney(p.central)})`);
  assert.equal(S.capRoom(am, 'astonmartin'), S.capRoom(fe, 'ferrari'));
  ok(`Aston Martin: budget ${S.fmtMoney(p.budget)}, owner funding ${S.fmtMoney(p.funding)}, of which ${S.fmtMoney(p.invest)} is free to invest; the cost cap is unchanged`);
}
{
  // an older Aston Martin career, on 4 March 2026 (one funding payment made): the plan, the cash and the season totals catch up once
  const now = fresh('astonmartin', 'financier', 8);
  for (let i = 0; i < 60 && now.date < '2026-03-04'; i++) { for (const m of now.inbox) m.read = true; G.advance(now, { maxDays: 1 }); }
  assert.equal(now.date, '2026-03-04');
  const old = JSON.parse(G.serialize(now)); const f = old.teams.astonmartin.finance;
  old.grants = { cap75: true, dev35: true }; f.plan.budget -= 140 * M; f.plan.funding -= 140 * M; delete f.plan.invest;
  const pre = Math.round(140 * M * 2 / 12), paid = Math.round(140 * M / 12), was = 10 * M + paid + 15 * M;
  f.cash -= was; f.season.income.funding -= was + pre; f.season.pre.income.funding -= pre;
  const n0 = old.inbox.length;
  const back = G.deserialize(JSON.stringify(old)), g = fin(back);
  assert.equal(g.plan.budget, fin(now).plan.budget); assert.equal(g.plan.funding, fin(now).plan.funding); assert.equal(g.plan.invest, 140 * M);
  assert.ok(Math.abs(g.cash - fin(now).cash) <= 2, `cash ${g.cash} against ${fin(now).cash}`);
  assert.ok(Math.abs(g.season.income.funding - fin(now).season.income.funding) <= 2); assert.ok(Math.abs(g.season.pre.income.funding - fin(now).season.pre.income.funding) <= 2);
  assert.equal(back.inbox.length, n0 + 2);
  const fc = G.financeForecast(back); assert.equal(fc.incomeLeft.funding, Math.round(295 * M / 12 * 9));
  const again = reload(back); assert.equal(fin(again).cash, g.cash); assert.equal(again.inbox.length, n0 + 2); assert.equal(fin(again).plan.budget, g.plan.budget);
  ok(`an older Aston Martin career catches up once: ${S.fmtMoney(was)} paid in, budget ${S.fmtMoney(g.plan.budget)}`);
}
{
  // other careers: only a financier gets anything, and only once
  const a = JSON.parse(G.serialize(fresh('williams', 'engineer'))); a.grants = { cap75: true, dev35: true }; const a1 = G.deserialize(JSON.stringify(a));
  assert.equal(fin(a1).cash, a.teams.williams.finance.cash); assert.equal(a1.inbox.length, a.inbox.length);
  const b = JSON.parse(G.serialize(fresh('williams', 'financier'))); b.grants = { cap75: true, dev35: true }; const b1 = G.deserialize(JSON.stringify(b));
  assert.equal(fin(b1).cash - b.teams.williams.finance.cash, 15 * M); assert.equal(b1.inbox.length, b.inbox.length + 1);
  assert.equal(fin(reload(b1)).cash, fin(b1).cash);
  assert.deepEqual(fin(b1).plan, b.teams.williams.finance.plan);
  ok('other older careers: a financier gets the missing $15M once, nothing else moves');
}
console.log(`\nroot funding: ${n} groups passed`);
