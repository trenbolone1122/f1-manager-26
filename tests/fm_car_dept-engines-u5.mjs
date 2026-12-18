// fm_car_dept: update 5. Rivian, makers outside Formula 1 that want in, old saves, and the second chance after failed talks.
//   node tests/fm_car_dept-engines-u5.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import * as ENG from '../js/mgr/car/engine.js';
import { ENGINES, engineById } from '../js/data/paddock.js';
import { brandById } from '../js/data/sponsors.js';
import { TEAMS } from '../js/data/season.js';

const fresh = (teamId = 'williams', seed = 11) => G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed });
const clone = (x) => JSON.parse(JSON.stringify(x));
const days = (state, n) => { for (let i = 0; i < n; i++) { const r = G.advance(state, { maxDays: 1 }); if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); i--; } else if (r.stop === 'decision') { for (const m of state.inbox) m.read = true; i--; } } };
const teams = TEAMS.map(t => t.id);
const OUTSIDE = ['toyota', 'porsche', 'bmw', 'hyundai', 'byd', 'renault', 'lamborghini', 'rivian'];
const GOOD = new Set(['Keen', 'Ready to sign', 'Interested']);
const noLowMood = (state, where) => {
  for (const id of OUTSIDE) for (const t of teams) {
    const v = C.pitchView(state, t, id);
    assert.ok(GOOD.has(v.mood), `${where}: ${id} for ${t} is ${v.mood} (score ${v.score})`);
    assert.ok(!v.blockers.some(b => /not looking at Formula 1/.test(b)), `${where}: ${id} for ${t} shows the old appetite blocker`);
    const ap = v.factors.find(f => f.key === 'appetite'); assert.ok(ap.pts >= 24 && ap.pts <= 30, `${where}: ${id} appetite ${ap.pts}`);
  }
};
// three offers the maker cannot take: far too much money, a short term, no name
const greedy = (state, id, engine, k) => { const d = C.defaultOffer(state, engine); return { years: 3, naming: 'none', support: 0, funding: Math.round(d.funding * (1.6 + 0.1 * k) / 1e6) * 1e6 }; };
const failTalks = (state, id, engine) => { let r; let lastCounter = null; for (let k = 0; k < 3; k++) { r = C.proposeWorks(state, id, engine, greedy(state, id, engine, k)); if (r.status === 'counter') lastCounter = r.counter; else break; } return { r, lastCounter }; };

// ---------- Rivian ----------
{
  const R = engineById.rivian; assert.ok(R, 'rivian is in ENGINES');
  assert.equal(R.brand, 'rivian'); assert.equal(R.cc, 'US'); assert.equal(R.status, 'prospect'); assert.ok(brandById.rivian, 'brand rivian exists');
  assert.ok(R.prospect.readiness <= 15, 'no engine department: readiness is low'); assert.ok(R.prospect.interest >= 85 && R.prospect.interest <= 95);
  assert.ok(R.prospect.worksFunding >= 60e6 && R.prospect.worksFunding <= 130e6); assert.ok(R.perf.energy >= 85 && R.perf.power <= 82 && R.perf.reliability <= 80, 'strong electrical side, weak engine');
  assert.ok(/never built a combustion engine/.test(R.prospect.basis)); assert.ok(R.sources.length >= 3 && R.sources.every(u => /^https:\/\//.test(u)));
  const state = fresh(); const id = state.teamId;
  assert.equal(state.engines.rivian.status, 'prospect'); assert.equal(state.engines.rivian.interest, R.prospect.interest);
  const mk = C.engineMarket(state, id); const card = mk.prospects.find(p => p.id === 'rivian');
  assert.ok(card && card.pitch && card.pitch.canTalk, 'Rivian is on the market for Williams'); assert.equal(card.brand, 'rivian'); assert.ok(card.indicative > 0);
  const pj = card.pitch.projected; const toy = C.pitchView(state, id, 'toyota').projected;
  assert.ok(pj.rating.hi - pj.rating.lo > toy.rating.hi - toy.rating.lo, 'the first Rivian unit is a wider gamble than a Toyota');
  assert.ok(pj.rating.mid < toy.rating.mid, 'and is projected slower');
  // it can be signed and it races
  const st = clone(state); let r = C.proposeWorks(st, id, 'rivian', C.defaultOffer(st, 'rivian')); if (r.status === 'counter') r = C.proposeWorks(st, id, 'rivian', r.counter);
  assert.equal(r.status, 'accepted'); const sg = C.signWorks(st, id, 'rivian'); assert.ok(sg.ok, sg.reason); assert.equal(st.teams[id].engine.next.supplier, 'rivian');
  console.log(`Rivian for Williams: ${card.pitch.mood}, ${card.pitch.score} of ${card.pitch.need}, about $${card.indicative / 1e6}M a year, projected rating ${pj.rating.lo} to ${pj.rating.hi} (Toyota ${toy.rating.lo} to ${toy.rating.hi})`);
}

// ---------- every maker outside Formula 1 wants in ----------
{
  for (const id of OUTSIDE) { const P = engineById[id].prospect; assert.ok(P.interest >= 85 && P.interest <= 95, `${id} appetite ${P.interest}`); }
  assert.deepEqual(ENGINES.filter(E => E.prospect && !E.prospect.committed).map(E => E.id).sort(), [...OUTSIDE].sort());
  const state = fresh('haas', 26); noLowMood(state, 'new game');
  // a top team, a typical team and the weakest team on the default offer
  const row = (t) => OUTSIDE.map(id => C.pitchView(state, t, id));
  assert.ok(row('mclaren').every(v => v.mood === 'Keen'), 'a top team is courted');
  for (const t of ['astonmartin', 'williams']) assert.ok(row(t).every(v => v.mood === 'Keen' || v.mood === 'Ready to sign'), `${t}: a typical team gets a yes on the default offer`);
  const order = teams.map(t => ({ t, s: C.pitchView(state, t, 'rivian').baseScore })).sort((a, b) => a.s - b.s); const weakest = order[0].t;
  assert.ok(row(weakest).every(v => v.mood === 'Interested'), `${weakest}: the weakest team reads Interested`);
  console.log(`default offer, Rivian: ${order.map(o => `${o.t} ${C.pitchView(state, o.t, 'rivian').score} ${C.pitchView(state, o.t, 'rivian').mood}`).join(', ')}`);
  // the factor list still shows what the team brings, and deals are not automatic
  const weak = C.pitchView(state, weakest, 'rivian'); const top = C.pitchView(state, 'mclaren', 'rivian');
  assert.ok(weak.score < weak.need, 'the weakest team is short of a deal on the default offer'); assert.ok(top.baseScore - weak.baseScore > 25);
  for (const k of ['prestige', 'facilities', 'chassis']) assert.ok(top.factors.find(f => f.key === k).pts > weak.factors.find(f => f.key === k).pts, k);
  // an over-greedy ask is refused, and three of them end the talks
  for (const t of ['williams', 'mclaren']) {
    const st = fresh(t, 5); const d = C.defaultOffer(st, 'porsche');
    const r1 = C.proposeWorks(st, t, 'porsche', { ...d, funding: Math.round(d.funding * 1.6) });
    assert.equal(r1.status, 'counter', `${t}: 160 percent of the going rate is not accepted`); assert.ok(r1.counter.funding < d.funding * 1.6);
    const f = failTalks(fresh(t, 5), t, 'porsche'); assert.equal(f.r.status, 'walked', `${t}: three greedy offers end the talks`);
  }
  // appetite stays high through the years, and a maker that leaves comes back keen after one season out
  const st = fresh('haas', 3); let low = 100;
  for (let y = 0; y < 30; y++) { st.season += 1; st.date = `${st.season}-01-01`; ENG.engineNewSeason(st); for (const id of OUTSIDE) if (st.engines[id].status === 'prospect') low = Math.min(low, st.engines[id].interest); }
  assert.ok(low >= 80, `appetite fell to ${low} over 30 seasons`);
  const st2 = fresh('haas', 4); const e = st2.engines.toyota; e.status = 'supplier'; e.since = 2027; e.exit = st2.season; st2.season += 1; st2.date = `${st2.season}-01-01`;
  ENG.engineNewSeason(st2);
  assert.equal(e.status, 'prospect'); assert.ok(e.interest >= 80, `Toyota after leaving: ${e.interest}`); assert.equal(e.talks.until, `${st2.season + 1}-01-01`);
  const vv = C.pitchView(st2, 'haas', 'toyota'); assert.ok(!vv.canTalk && /has just left Formula 1\. It will listen again after 31 Dec/.test(vv.blockers[0]), vv.blockers[0]);
  st2.date = `${st2.season + 1}-01-01`; const back = C.pitchView(st2, 'haas', 'toyota'); assert.ok(back.canTalk && GOOD.has(back.mood), 'and it talks again a season later');
  // a maker with no prospect entry in the data (Honda) can be asked back too
  const st3 = fresh('williams', 4); const h = st3.engines.honda; h.exit = st3.season; st3.season += 1; st3.date = `${st3.season}-01-01`; ENG.engineNewSeason(st3);
  assert.equal(h.status, 'prospect'); st3.date = `${st3.season + 1}-01-01`; st3.season += 1;
  const hv = C.engineMarket(st3, 'williams').prospects.find(p => p.id === 'honda'); assert.ok(hv && hv.pitch && hv.pitch.canTalk && GOOD.has(hv.pitch.mood), 'Honda wants back in');
  // cancelling a signed works deal does not turn the maker cold
  const st4 = fresh('williams', 6); let r = C.proposeWorks(st4, 'williams', 'bmw', C.defaultOffer(st4, 'bmw')); if (r.status === 'counter') r = C.proposeWorks(st4, 'williams', 'bmw', r.counter);
  assert.equal(r.status, 'accepted'); assert.ok(C.signWorks(st4, 'williams', 'bmw').ok); const was = st4.engines.bmw.interest; st4.teams.williams.finance.cash += 200e6; { const cq = C.cancelNext(st4, 'williams'); assert.ok(cq.ok, cq.reason); }
  assert.equal(st4.engines.bmw.interest, was); const cv = C.pitchView(st4, 'williams', 'bmw'); assert.ok(!cv.canTalk && /shelved its entry/.test(cv.blockers[0]) && cv.wait.until === S.addDays(st4.date, C.LONG_WAIT_DAYS));
  console.log(`appetite: lowest over 30 seasons ${low}; Toyota after leaving ${e.interest}; Honda asked back: ${hv.pitch.mood}`);
}

// ---------- rule blockers stay ----------
{
  const state = fresh('ferrari', 2);
  for (const id of OUTSIDE) { const v = C.pitchView(state, 'ferrari', id); assert.ok(!v.canTalk && /Ferrari builds its own power unit/.test(v.blockers[0])); }
  assert.ok(/for the Cadillac team alone/.test(C.pitchView(state, 'williams', 'gm').blockers.join(' ')));
  state.engines.rivian.entry = { season: state.season + 1, team: 'haas', signed: state.date, support: 0 };
  assert.ok(/Rivian has signed with Haas/.test(C.pitchView(state, 'williams', 'rivian').blockers.join(' ')));
}

// ---------- second chance: first failure, 14 days, one more attempt ----------
{
  assert.equal(C.RETRY_DAYS, 14); assert.equal(C.LONG_WAIT_DAYS, 180);
  const state = fresh('williams', 21); const id = state.teamId; const t0 = state.date; const notes = () => state.inbox.filter(m => m.title === 'Rivian will talk again');
  const f1 = failTalks(state, id, 'rivian'); assert.equal(f1.r.status, 'walked'); assert.ok(f1.lastCounter, 'the maker countered before it walked');
  const tk = state.engines.rivian.talks;
  assert.equal(tk.fails, 1); assert.equal(tk.until, S.addDays(t0, 14)); assert.equal(tk.failedOn, t0); assert.equal(tk.round, 0);
  const text1 = `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(t0, 13))}.`;
  assert.equal(f1.r.reason, text1); let v = C.pitchView(state, id, 'rivian');
  assert.ok(!v.canTalk); assert.equal(v.blockers[0], text1); assert.equal(v.wait.kind, 'retry'); assert.equal(C.proposeWorks(state, id, 'rivian', C.defaultOffer(state, 'rivian')).status, 'blocked');
  assert.equal(C.engineMarket(state, id).prospects.find(p => p.id === 'rivian').pitch.blockers[0], text1, 'the market row says it');
  // other makers are not affected
  assert.ok(C.pitchView(state, id, 'toyota').canTalk);
  days(state, 13); assert.equal(state.date, S.addDays(t0, 13)); assert.ok(!C.pitchView(state, id, 'rivian').canTalk, 'still closed on the last blocked day'); assert.equal(notes().length, 0);
  days(state, 1); v = C.pitchView(state, id, 'rivian');
  assert.ok(v.canTalk && v.secondAttempt, 'open again after 14 days'); assert.equal(v.attemptNote, 'Second and last attempt. Rivian remembers where the talks ended.');
  assert.equal(notes().length, 1, 'one inbox note on the day'); const note = notes()[0];
  assert.equal(note.body, `Talks with Rivian broke down on ${S.fmtDate(t0)}. You can sit down once more. If these talks fail too, Rivian will not listen again for 26 weeks.`);
  assert.ok(note.link && note.link.screen === 'engine');
  days(state, 5); assert.equal(notes().length, 1, 'and only one');
  // fresh rounds, and the maker's last counter still stands: neither softer nor harsher
  assert.equal(v.round, 0); assert.equal(v.roundsLeft, 3); assert.deepEqual(v.counter, f1.lastCounter);
  { const st = clone(state); const r = C.proposeWorks(st, id, 'rivian', { ...f1.lastCounter }); assert.equal(r.status, 'accepted', 'meeting the remembered counter closes the deal'); assert.ok(C.signWorks(st, id, 'rivian').ok); }
  { const st = clone(state); const c = f1.lastCounter; const r = C.proposeWorks(st, id, 'rivian', { ...c, funding: c.funding + 15e6 }); assert.notEqual(r.status, 'accepted', 'asking for more than the remembered counter is not accepted'); }
  // ---------- second failure: the long wait ----------
  const t1 = state.date; const f2 = failTalks(state, id, 'rivian'); assert.equal(f2.r.status, 'walked');
  const tk2 = state.engines.rivian.talks; assert.equal(tk2.fails, 2); assert.equal(tk2.until, S.addDays(t1, 180)); assert.equal(tk2.counter, null);
  const text2 = `Talks broke down twice. Rivian will listen again after ${S.fmtDate(S.addDays(t1, 179))}.`;
  assert.equal(f2.r.reason, text2); v = C.pitchView(state, id, 'rivian'); assert.ok(!v.canTalk && !v.secondAttempt); assert.equal(v.blockers[0], text2); assert.equal(v.wait.kind, 'long');
  days(state, 20); assert.equal(notes().length, 1, 'no note for the long wait');
  // ---------- the cycle starts again ----------
  state.date = S.addDays(t1, 179); assert.ok(!C.pitchView(state, id, 'rivian').canTalk);
  state.date = S.addDays(t1, 180); v = C.pitchView(state, id, 'rivian');
  assert.ok(v.canTalk && !v.secondAttempt && !v.counter && v.roundsLeft === 3, 'after the long wait the talks open clean');
  const t2 = state.date; const f3 = failTalks(state, id, 'rivian'); assert.equal(f3.r.status, 'walked');
  assert.equal(state.engines.rivian.talks.fails, 1); assert.equal(state.engines.rivian.talks.until, S.addDays(t2, 14));
  assert.equal(f3.r.reason, `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(t2, 13))}.`);
  console.log(`second chance: "${text1}" > "${note.title}" > "${text2}" > cycle reset ok`);
}

// ---------- old saves ----------
{
  const raw = readFileSync(new URL('../dev/fixtures/user-released-save.json', import.meta.url), 'utf8'); const old = JSON.parse(raw);
  assert.ok(!old.engines.rivian && old.engines.toyota.interest === 50, 'the fixture is a save from before update 5');
  const state = G.deserialize(raw); const me = state.teamId;
  for (const id of OUTSIDE) { assert.ok(state.engines[id], `${id} exists after load`); assert.equal(state.engines[id].status, 'prospect'); assert.equal(state.engines[id].interest, engineById[id].prospect.interest); }
  assert.equal(state.regs.v, ENG.ENGINE_STATE_V); noLowMood(state, 'user save');
  for (const id of OUTSIDE) assert.ok(C.pitchView(state, me, id).canTalk, `${id} will talk to ${me}`);
  for (const t of teams) assert.deepEqual(state.teams[t].engine, old.teams[t].engine, `${t}: engine deal untouched`);
  for (const id of Object.keys(old.engines)) { const a = state.engines[id]; const b = old.engines[id]; { const { told, ...rest } = a; void told; assert.deepEqual({ ...rest, interest: 0 }, { ...b, interest: 0, perf: b.status === 'prospect' ? { ...engineById[id].perf } : b.perf }, `${id}: only the appetite changed (and, since update 14b, the numbers of a maker that has never raced)`); }   /* told: update 8, the note about Honda's 2027 unit */ if (b.status !== 'prospect' || id === 'gm') assert.equal(a.interest, b.interest); }
  assert.equal(state.date, old.date); assert.equal(state.regs.next, old.regs.next);
  console.log(`user save (${me}, ${state.date}): ${OUTSIDE.map(id => `${id} ${C.pitchView(state, me, id).score} ${C.pitchView(state, me, id).mood}`).join(', ')}`);
  // applied once: a second load changes nothing, and later changes to appetite are kept
  state.engines.renault.interest = 81; const again = G.deserialize(G.serialize(state));
  assert.equal(again.engines.renault.interest, 81); assert.deepEqual(again.engines, state.engines);

  // an older save with talks in every state
  const o = JSON.parse(raw); const today = o.date; const offer = { years: 5, funding: 100e6, naming: 'title', support: 0 };
  o.engines.toyota.talks = { team: me, round: 0, until: S.addDays(today, 100), last: { offer, status: 'walked', reason: 'Toyota has ended the talks for now.', counter: null }, agreed: null, counter: null };   // walked 80 days ago
  o.engines.porsche.talks = { team: me, round: 0, until: S.addDays(today, 115), last: { offer, status: 'rejected', reason: 'x', counter: null }, agreed: null, counter: null };                                 // refused 5 days ago
  o.engines.bmw.talks = { team: me, round: 1, until: null, last: { offer, status: 'counter', reason: 'BMW wants a lower contribution.', counter: { ...offer, funding: 90e6 } }, agreed: null, counter: { ...offer, funding: 90e6 } };   // talks open
  o.engines.hyundai.entry = { season: 2027, team: 'haas', signed: today, support: 0 };                                                                                                                             // signed with a rival
  o.teams.haas.engine.next = { supplier: 'hyundai', works: true, start: 2027, end: 2031, fee: 0, funding: 60e6, naming: 20e6, namingKind: 'title', support: 0, fit: null, signed: today };
  o.engines.byd.talks = { team: me, round: 0, until: S.addDays(today, -10), last: { offer, status: 'walked', reason: 'x', counter: null }, agreed: null, counter: null };                                          // an old wait that is over
  const keep = clone(o); const s2 = G.deserialize(JSON.stringify(o));
  const ty = s2.engines.toyota.talks; assert.equal(ty.fails, 1); assert.equal(ty.until, today, 'the 14 days have passed: open today'); assert.equal(ty.failedOn, S.addDays(today, -80));
  let v = C.pitchView(s2, me, 'toyota'); assert.ok(v.canTalk && v.secondAttempt);
  const po = s2.engines.porsche.talks; assert.equal(po.fails, 1); assert.equal(po.until, S.addDays(today, 9)); assert.equal(po.failedOn, S.addDays(today, -5));
  v = C.pitchView(s2, me, 'porsche'); assert.equal(v.blockers[0], `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(today, 8))}.`);
  assert.deepEqual(s2.engines.bmw.talks, keep.engines.bmw.talks, 'open talks are untouched'); assert.deepEqual(s2.engines.hyundai.entry, keep.engines.hyundai.entry); assert.deepEqual(s2.teams.haas.engine, keep.teams.haas.engine);
  assert.ok(/Hyundai has signed with Haas/.test(C.pitchView(s2, me, 'hyundai').blockers.join(' ')));
  v = C.pitchView(s2, me, 'byd'); assert.ok(v.canTalk && !v.secondAttempt, 'a wait that had already ended is a clean start');
  // the note for the cut wait arrives once, on its day
  const cnt = (re) => s2.inbox.filter(m => re.test(m.title)).length;
  days(s2, 1); assert.equal(cnt(/^Toyota will talk again$/), 1); assert.equal(cnt(/^Porsche will talk again$/), 0);
  days(s2, 9); assert.equal(cnt(/^Porsche will talk again$/), 1); assert.equal(cnt(/^Toyota will talk again$/), 1);
  // the other fixtures load and none shows a low mood
  for (const f of ['midseason', 'career-5', 'offseason', 'new-season', 'preseason']) { const s3 = G.deserialize(readFileSync(new URL(`../dev/fixtures/${f}.json`, import.meta.url), 'utf8')); noLowMood(s3, f); assert.ok(s3.engines.rivian); }
  console.log('old saves ok');
}
{ // rival makers do not join a team that carries another car maker in its name
  const s = fresh('williams');
  assert.equal(ENG.otherMakerInName(s, 'haas', engineById.bmw), true, 'Toyota is in the Haas name');
  assert.equal(ENG.otherMakerInName(s, 'haas', engineById.toyota), false, 'Toyota may join its own partner');
  assert.equal(ENG.otherMakerInName(s, 'alpine', engineById.lamborghini), true, 'Alpine is a Renault brand');
  assert.equal(ENG.otherMakerInName(s, 'alpine', engineById.renault), false);
  assert.equal(ENG.otherMakerInName(s, 'williams', engineById.rivian), false);
  console.log('rival naming rule ok');
}
console.log('ok');
