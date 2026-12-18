// Run with node tests/commercial-renewals.mjs. All careers and save round trips stay in memory.
import assert from 'node:assert/strict';
import { newGame, G, C, run, toSeason } from './fm_commercial_dept-helpers.mjs';

const me = 'astonmartin';
const reload = s => G.deserialize(G.serialize(s));
const deals = s => s.teams[me].sponsors;
const titles = (s, year) => deals(s).filter(d => !d.owner && d.tier === 'title' && C.isActive(d, year));
const car = s => C.teamVisual(s, me).livery;
const fresh = () => {
  const s = newGame({ teamId: me, seed: 11 });
  deals(s).find(d => d.brand === 'aramco').end = s.season;
  return s;
};
const accept = (s, brand, opts) => {
  const t = C.openTalks(s, brand, opts);
  assert.equal(t.status, 'open', t.reason);
  const r = C.propose(s, t, t.ask);
  assert.equal(r.status, 'accepted', r.reason);
  return t;
};
function checkLayout(s) {
  const year = C.layoutSeason(s), v = car(s);
  const active = deals(s).filter(d => d.owner || C.isActive(d, year));
  const brands = new Set(active.map(d => d.brand));
  assert.equal(brands.size, active.length, 'never two deals for the same brand and year');
  assert.deepEqual(new Set(v.partners), brands);
  for (const b of [...Object.values(v.slots), ...v.board]) if (b) assert.ok(brands.has(b), b);
  for (const d of active) if (!d.owner) for (const id of d.slots || []) {
    assert.equal(v.slots[id], d.brand, `${year} ${id} belongs to ${d.brand}`);
  }
  const fees = active.reduce((sum, d) => sum + (d.owner ? 0 : C.feeIn(d, year)), 0);
  assert.equal(C.sponsorIncome(s, me, year), fees);
  assert.equal(C.forecast(s)[year - s.season].total, fees);
}

// A new placement is unsold both when starting and when loading an existing career.
{
  const slot = 'sidepodShoulder', s = fresh();
  assert.deepEqual(C.SLOT_IDS_U17, [slot]);
  for (const t of Object.values(s.teams)) {
    assert.equal(t.livery.slots[slot], null);
    delete t.livery.slots[slot];
  }
  const g = reload(s);
  for (const t of Object.values(g.teams)) assert.equal(t.livery.slots[slot], null);
  assert.equal(C.openPositions(g, me).slots[slot].state, 'open');
  const row = C.marketFor(g, me, [slot]).find(x => x.start === g.season);
  const pkg = C.packageWith(g, me, row.brand, slot);
  const t = C.openTalks(g, row.brand), offer = { ...t.ask, ...pkg, slots: [slot] };
  offer.value = C.assess(g, t, offer).band[0];
  assert.equal(C.propose(g, t, offer).status, 'accepted');
  const signed = C.sign(g, t);
  assert.equal(signed.start, g.season);
  assert.equal(C.slotMap(reload(g))[slot].brand, row.brand);
  assert.equal(C.slotMap(g)[slot].locked, true);
  console.log('New and legacy sidepod position: initially open, contracted and retained on reload.');
}

// Comparing is read-only. Every proposal is actionable at the quoted fee, for the same title year.
{
  const s = fresh(), before = G.serialize(s);
  const ti = C.titleInterest(s), outside = C.titleMarket(s);
  assert.ok(ti.incumbent.opens > ti.incumbent.today);
  assert.ok(ti.list.length > 0 && outside.length >= 2);
  assert.ok(outside.every(x => !deals(s).some(d => d.brand === x.brand)));
  assert.equal(G.serialize(s), before);
  for (const x of [ti.incumbent, ...ti.list, ...outside]) {
    const g = structuredClone(s), t = accept(g, x.brand, { title: true });
    assert.deepEqual(t.ask, x.offer);
    assert.equal(t.ask.start, 2027);
    assert.equal(t.ask.tier, 'title');
    assert.equal(titles(g, 2027).length, 0);
    const d = C.sign(g, t);
    assert.equal(d.signedOn, g.date);
    assert.equal(d.value, x.opens);
    assert.equal(d.end, 2026 + x.years);
    assert.deepEqual(titles(g, 2027), [d]);
    assert.equal(C.sign(g, t), null, 'replay cannot sign twice');
    assert.deepEqual(C.titleMarket(g), []);
    assert.equal(titles(g, 2026)[0].brand, 'aramco');
    if (x.deal) assert.equal(C.dealOf(g, me, x.brand, 2026).end, 2026);
  }
  const current = accept(s, ti.incumbent.brand, { title: true });
  const g = reload(s);
  assert.equal(C.sign(g, current), null, 'a pre-reload term sheet cannot sign in a reloaded save');
  assert.ok(C.sign(g, C.talksWith(g, current.brand)));
  assert.equal(C.renewals(g).some(x => x.brand === current.brand), false);
  console.log('Incumbent, partners and new bidders: matching prices, terms, signatures and promotion dates.');
}

// A legacy January extension cannot displace a booked title. One-year signatures and
// the two genuine shared title contracts keep their original fees, terms and slots.
{
  const s = fresh(), holder = titles(s, 2026)[0];
  const booked = { ...holder, id: 'booked', brand: 'santander', signed: 'player', start: 2026, end: 2028, value: 60e6 };
  const ghost = { ...holder, id: 'old-roll', signed: 'player', rate: 'real', start: 2026, end: 2026 };
  s.teams[me].sponsors = [...deals(s).filter(d => d !== holder), booked, ghost];
  const g = reload(s);
  assert.deepEqual(titles(g, 2026).map(d => d.id), [booked.id]);
  assert.equal(car(g).slots.sidepod, booked.brand);
  assert.ok(!car(g).partners.includes(ghost.brand));
  assert.deepEqual(deals(reload(g)), deals(g));
  const shared = newGame({ teamId: 'racingbulls', seed: 11 });
  const original = shared.teams.racingbulls.sponsors;
  assert.ok(original.some(d => d.coTitle));
  assert.deepEqual(reload(shared).teams.racingbulls.sponsors, original);
  const single = fresh(), d = titles(single, 2026)[0];
  d.start = d.end; d.signed = 'player';
  assert.deepEqual(titles(reload(single), 2026), [d]);
  const december = fresh();
  december.phase = 'offseason'; december.date = '2026-12-24';
  const loaded = reload(december);
  assert.equal(loaded.teams[me].livery.slots.sidepod, 'aramco', 'remember last year’s placement');
  assert.equal(C.slotMap(loaded).sidepod.brand, null);
  assert.equal(car(loaded).slots.sidepod, null);
  assert.deepEqual(C.slotsOf(loaded, me, 'aramco'), []);
  assert.ok(C.renewalCtx(loaded, titles(loaded, 2026)[0]).held.includes('sidepod'));
  console.log('Legacy overlap repaired once, shared titles and unrelated one-year terms unchanged.');
}

// A booking several years out still excludes competing title rights for those years.
{
  const s = fresh(), [first, other] = C.titleMarket(s);
  deals(s).push({ ...titles(s, 2026)[0], id: 'reserved', brand: other.brand, start: 2028, end: 2029, slots: ['engineCover'] });
  const t = C.openTalks(s, first.brand, { title: true });
  assert.equal(t.ask.years, 1);
  assert.ok(C.assess(s, t, { ...t.ask, years: 3 }).issues.some(i => i.includes('holds the title in 2028')));
  const old = accept(s, 'aramco', { title: true });
  deals(s).find(d => d.brand === 'aramco').leaving = true;
  assert.equal(C.sign(s, old), null, 'a departed partner cannot sign previously agreed terms');
  assert.equal(titles(s, 2027).length, 0);
}

// Hold budget, package and market year constant, then move only the constructor results.
{
  function renewal(pos) {
    const s = fresh();
    s.season = 2028; s.phase = 'preseason'; s.round = 0;
    deals(s).find(d => d.brand === 'aramco').end = s.season;
    s.history = [5, pos].map((finish, i) => {
      const teams = Object.keys(s.teams).filter(id => id !== me);
      teams.splice(finish - 1, 0, me);
      return { season: 2026 + i, table: { constructors: teams.map((id, j) => ({ id, pos: j + 1, points: 0 })) } };
    });
    return C.titleInterest(s).incumbent;
  }
  const strong = renewal(1), middle = renewal(6), weak = renewal(11);
  assert.ok(strong.opens > middle.opens && middle.opens > weak.opens);
  assert.ok(strong.opens > strong.today && weak.opens < weak.today);
  console.log('Same title renewal, first / sixth / last:', strong.opens, middle.opens, weak.opens);
}

// Two real calendar rollovers, including one handover and one unsigned year. No commercial autopilot.
{
  let s = fresh();
  const old = accept(s, 'aramco', { title: true }), [bid] = C.titleMarket(s);
  const t = C.openTalks(s, bid.brand, { title: true });
  const o = { ...t.ask, years: 1, naming: false };
  o.value = C.assess(s, t, o).band[0];
  assert.equal(C.propose(s, t, o).status, 'accepted');
  assert.equal(titles(s, 2027).length, 0);
  const d = C.sign(s, t);
  assert.equal(C.talksWith(s, 'aramco'), null);
  assert.equal(C.sign(s, old), null, 'no competing signature after the award');
  assert.equal(car(s).slots.sidepod, 'aramco');
  assert.equal(car(s).partners.includes(d.brand), false);
  assert.equal(C.forecast(s)[1].byTier.title, d.value);
  assert.ok(run(s, g => g.phase === 'offseason'));
  assert.equal(s.teamId, me);
  assert.equal(C.layoutSeason(s), 2027);
  assert.equal(car(s).slots.sidepod, d.brand);
  assert.equal(car(s).partners.includes('aramco'), false);
  assert.equal(C.placements(s).some(p => p.brand === 'aramco'), false);
  checkLayout(s);
  const willing = C.renewals(s).filter(x => !x.leaving && x.source !== 'engine' && x.satisfaction >= 30 && x.brand !== 'aramco');
  assert.ok(willing.length >= 2);
  const pending = accept(s, willing[0].brand);
  const confirmed = C.sign(s, accept(s, willing[1].brand));
  assert.ok(confirmed);
  s = reload(s);
  assert.equal(C.talksWith(s, pending.brand).status, 'accepted');
  assert.equal(C.dealOf(s, me, pending.brand, 2027), null);
  assert.ok(toSeason(s, 2027));
  assert.equal(C.talksWith(s, pending.brand), null);
  assert.equal(C.dealOf(s, me, confirmed.brand, 2027).id, confirmed.id);
  assert.equal(C.dealOf(s, me, pending.brand, 2027), null);
  assert.equal(C.dealOf(s, me, 'aramco', 2027), null);
  assert.equal(titles(s, 2027)[0].id, d.id);
  assert.equal(C.titleSeat(s).open, true);
  checkLayout(s);
  s = reload(s);
  assert.ok(toSeason(s, 2028));
  assert.equal(s.teamId, me);
  assert.equal(titles(s, 2028).length, 0);
  assert.equal(C.forecast(s)[0].byTier.title, 0);
  assert.equal(car(s).partners.includes(d.brand), false);
  checkLayout(reload(s));
  console.log('2026 to 2028: only signed terms carry over; forecasts, guarantees, board and logos agree.');
}
