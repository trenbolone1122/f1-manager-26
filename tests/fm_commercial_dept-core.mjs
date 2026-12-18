// Commercial department: set-up, money, market, negotiation, placement, naming (fm_commercial_dept).
// Run: node tests/fm_commercial_dept-core.mjs
import { G, S, C, M, ok, done, newGame, run, toPhase } from './fm_commercial_dept-helpers.mjs';
import { TEAM_DEALS, FUTURE_DEALS, BRANDS } from '../js/data/sponsors.js';

const $ = S.fmtMoney;
const section = (t) => console.log('\n' + t);
const json = (x) => JSON.stringify(x);

// ---------------------------------------------------------------------------------------------------------------
section('New game: the real 2026 deals');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const ids = Object.keys(s.teams);
  ok(ids.length === 11, '11 teams');
  let bad = 0, total = 0;
  for (const id of ids) {
    const t = s.teams[id], real = (TEAM_DEALS[id] || []).filter(d => d.end >= 2026 && !d.owner).reduce((a, d) => a + d.value, 0);
    const inc = C.sponsorIncome(s, id); total += inc;
    if (Math.abs(inc - real) > 1) bad++;
    if (!t.livery || typeof t.livery.rev !== 'number' || !t.livery.slots) bad++;
    for (const d of t.sponsors) if (!Number.isInteger(d.value) || !C.TIERS.includes(d.tier) || !C.brandById[d.brand] || d.signed !== 'real') bad++;
    for (const b of Object.values(t.livery.slots)) if (b && !t.sponsors.some(d => d.brand === b)) bad++;
  }
  ok(bad === 0, `every team's income equals its real 2026 deals, deals are well formed, every logo on a car belongs to a partner (grid total ${$(total)})`);
  ok(C.sponsorIncome(s, 'ferrari') > 3 * C.sponsorIncome(s, 'haas'), `Ferrari ${$(C.sponsorIncome(s, 'ferrari'))} against Haas ${$(C.sponsorIncome(s, 'haas'))}`);
  ok(C.teamName(s, 'williams').name === 'Atlassian Williams F1 Team', 'real team names at the start');
  const g = s.teams.alpine.sponsors.find(d => d.brand === 'gucci'), bwt = s.teams.alpine.sponsors.find(d => d.brand === 'bwt');
  ok(g && g.start === 2027 && g.tier === 'title' && g.naming && bwt.leaving && g.slots.includes('sidepod'), 'Gucci is signed as Alpine title partner from 2027 and takes over the BWT positions');
  ok(C.sponsorIncome(s, 'alpine', 2026) === C.sponsorIncome(s, 'alpine') && !C.isActive(g, 2026), 'a deal that starts in 2027 pays nothing in 2026');
  ok(json(JSON.parse(json(s))) === json(s), 'state is plain JSON');
  ok(json(s.commercial).length < 4000, 'commercial bookkeeping is small');
}

// ---------------------------------------------------------------------------------------------------------------
section('Monthly fees and performance bonuses');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const year = C.sponsorIncome(s, 'williams');
  run(s, st => st.date >= '2026-04-02', {});
  const led = s.teams.williams.finance.ledger.filter(e => e.cat === 'sponsors');
  const fees = led.filter(e => /Partner fees/.test(e.label));
  ok(fees.length === 2 && fees.every(e => Math.abs(e.amount - year / 12) < 2), `two monthly payments of ${$(year / 12)} (March and April)`);
  ok(!s.teams.williams.finance.ledger.some(e => /Partner servicing/.test(e.label)), 'no servicing cost on the deals the team started with');
  // the core books January and February of the first season into the season totals (finance.season.pre): take them off
  const fpre = ((s.teams.ferrari.finance.season.pre || {}).income || {}).sponsors || 0;
  const fi = (s.teams.ferrari.finance.season.income.sponsors || 0) - fpre, fy = C.sponsorIncome(s, 'ferrari');
  ok(fi >= fy / 6 - 2 && fi < fy / 6 * 1.2, `rival teams are paid the same way (Ferrari ${$(fi)} in two months)`);
  const sat = s.teams.williams.sponsors.filter(d => !d.owner).map(d => d.satisfaction);
  ok(sat.every(x => x >= 0 && x <= 100) && new Set(sat).size > 3, 'satisfaction moves with results, within 0 to 100');
}

// ---------------------------------------------------------------------------------------------------------------
section('The market');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const mv = (t, tier) => C.marketValue(s, t, tier);
  ok(mv('ferrari', 'title') > 2.5 * mv('haas', 'title'), `a title deal: Ferrari ${$(mv('ferrari', 'title'))}, Williams ${$(mv('williams', 'title'))}, Haas ${$(mv('haas', 'title'))}`);
  ok(mv('ferrari', 'title') > mv('ferrari', 'principal') && mv('ferrari', 'principal') > mv('ferrari', 'partner') && mv('ferrari', 'partner') > mv('ferrari', 'supplier'), 'tiers are priced in order');
  const pr = C.prospects(s);
  const open = pr.filter(p => p.open);
  ok(pr.length > 100 && open.length >= 20, `${pr.length} brands with clean logos in the market, ${open.length} free to talk`);
  ok(open.every(p => p.estValue[0] > 0 && p.estValue[1] > p.estValue[0] && p.reasons), 'every open prospect has an estimated range and reasons');
  ok(pr.filter(p => !p.open).every(p => p.hard.length > 0), 'every closed prospect says why');
  ok(!pr.some(p => s.teams.williams.sponsors.some(d => d.brand === p.brand && d.end >= s.season)), 'current partners are not listed as prospects');
  const hp = C.standing(s, 'williams', 'hp');
  ok(!hp.open && /Ferrari/.test(hp.blockers[0].text), `one team at a time: HP is "${hp.blockers[0].text}"`);
  const autos = ['bmw', 'porsche', 'toyota', 'hyundai'].filter(b => C.brandById[b] && C.hasLogo(b));
  ok(autos.length >= 3 && autos.every(b => C.standing(s, 'williams', b).open), `car makers outside the sport can talk to an independent team: ${autos.join(', ')}`);
  ok(autos.every(b => !C.standing(s, 'ferrari', b).open), 'a car maker team will not carry a rival marque');
  const tob = BRANDS.find(b => C.restriction(b.id) === 'nicotine' && C.hasLogo(b.id));
  if (tob) { const st = C.standing(s, 'williams', tob.id); ok(st.maxTier !== 'title' || !st.open, `${tob.name} cannot be a title partner`); }
  const before = json(s);
  C.prospects(s); C.forecast(s); C.portfolio(s); C.canRename(s); C.slotMap(s);
  ok(json(s) === before, 'queries do not change the state');
}

// ---------------------------------------------------------------------------------------------------------------
section('Negotiation walk-through (Williams, pre-season 2026)');
let walk;
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const p = C.prospects(s).find(x => x.open && x.maxTier === 'principal' && !x.blockers.length && x.brand === 'perplexity') || C.prospects(s).find(x => x.open && x.maxTier === 'principal');
  const name = C.brandName(p.brand), inc0 = C.sponsorIncome(s, 'williams'), rev0 = s.teams.williams.livery.rev;
  const t = C.openTalks(s, p.brand);
  ok(t.status === 'open' && t.ask.tier === 'principal' && t.ask.slots.length >= 1, `${name} (interest ${p.interest}) opens at ${$(t.ask.value)} a year for ${t.ask.years} years with ${t.ask.slots.join(' and ')}`);
  ok(C.talksWith(s, p.brand) === t && C.openTalks(s, p.brand) === t, 'talks are kept in the save and reopen where they were');
  const W = C.valuation(s, 'williams', p.brand, t.ask).W;
  const a0 = C.assess(s, t, t.ask);
  ok(a0.band[0] < W && a0.band[1] > W * 0.9 && a0.verdict === 'fair' || a0.verdict === 'low', `the commercial team reads the limit between ${$(a0.band[0])} and ${$(a0.band[1])} (the hidden walk-away is ${$(W)})`);
  // an offer that cannot be tabled does not use a round
  const inv = C.propose(s, t, { ...t.ask, bonus: { win: t.ask.value } });
  ok(inv.status === 'rejected' && inv.invalid && t.round === 0, `an impossible term is refused before it is sent: "${inv.reason}"`);
  // round 1: ask well above the limit, with a win bonus and an escalator
  const greedy = { ...t.ask, value: Math.round(W * 1.3 / 1e5) * 1e5, bonus: { win: 300e3, podium: 100e3, points: 0, constructors: { 5: 1e6 } }, esc: 3 };
  const a1 = C.assess(s, t, greedy);
  ok(a1.verdict === 'high' && a1.levers.some(l => l.key === 'bonus') && a1.bonusExpected > 0, `live feedback on ${$(greedy.value)}: verdict "${a1.verdict}", bonuses expected to pay ${$(a1.bonusExpected)} a year`);
  const r1 = C.propose(s, t, greedy);
  ok(r1.status === 'counter' && r1.counter.value < greedy.value && r1.roundsLeft === 2, `round 1: ${r1.reason}`);
  // round 2: split the difference
  const mid = { ...r1.counter, value: Math.round((greedy.value + r1.counter.value) / 2 / 1e5) * 1e5 };
  const r2 = C.propose(s, t, mid);
  ok(r2.status === 'counter' && r2.counter.value >= r1.counter.value && r2.roundsLeft === 1, `round 2 at ${$(mid.value)}: ${r2.reason}`);
  // round 3: take the brand's final position
  const r3 = C.propose(s, t, r2.counter);
  ok(r3.status === 'accepted', `round 3 at ${$(r2.counter.value)}: ${r3.reason}`);
  const d = C.sign(s, t);
  ok(d && d.brand === p.brand && d.value === r2.counter.value && d.signed === 'player' && d.esc === 3 && d.bonus.win === 300e3, `signed: ${$(d.value)} a year, ${d.start} to ${d.end}, 3% escalator, win bonus ${$(d.bonus.win)}`);
  ok(d.slots.every(id => s.teams.williams.livery.slots[id] === p.brand) && s.teams.williams.livery.rev > rev0, `logo placed on ${d.slots.join(', ')} and the livery revision moved (${rev0} to ${s.teams.williams.livery.rev})`);
  ok(C.sponsorIncome(s, 'williams') === inc0 + d.value, `partner income ${$(inc0)} to ${$(C.sponsorIncome(s, 'williams'))}`);
  ok(C.feeIn(d, d.start + 1) === Math.round(d.value * 1.03), 'the escalator lifts the second year');
  ok(!C.talksWith(s, p.brand) && C.openTalks(s, p.brand).status === 'blocked', 'the talks are closed and the brand is now a partner');
  ok(C.teamVisual(s, 'williams').livery.slots[d.slots[0]] === p.brand, 'teamVisual carries the new logo for the 3D car');
  const st2 = C.standing(s, 'ferrari', p.brand);
  if (C.isMultiTeam(p.brand)) ok(st2.open && !st2.withTeam, `${C.brandName(p.brand)} partners with as many teams as it likes: still open to Ferrari`);
  else ok(!st2.open, 'the brand is now off the market for other teams');
  run(s, st => st.date >= '2026-04-02', {});
  ok(s.teams.williams.finance.ledger.some(e => /Partner servicing/.test(e.label) && e.cat === 'commercial' && e.amount < 0), 'servicing costs are charged on the new deal');
  walk = { name, ask: t.ask.value, W, greedy: greedy.value, c1: r1.counter.value, mid: mid.value, c2: r2.counter.value, deal: d };
}

section('Negotiation: walking away, three rounds, cooling off');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const list = C.prospects(s).filter(x => x.open && x.maxTier === 'principal');
  const a = list[0].brand, b = list[1].brand, c = list[2].brand;
  let t = C.openTalks(s, a);
  let W = C.valuation(s, 'williams', a, t.ask).W;
  const r = C.propose(s, t, { ...t.ask, value: Math.round(W * 1.9) });
  ok(r.status === 'walked' && C.openTalks(s, a).status === 'blocked', `far above the limit: ${r.reason}`);
  const cd = s.brands[a].cooldownUntil;
  ok(cd && S.daysBetween(s.date, cd) === C.RETRY_DAYS && C.relationship(s, a) === 0 && C.talkState(s, a).fails === 1, `first failure: a ${C.RETRY_DAYS} day wait until ${cd}, relationship ${C.relationship(s, a)} (${r.next})`);
  t = C.openTalks(s, b); W = C.valuation(s, 'williams', b, t.ask).W;
  const hi = { ...t.ask, value: Math.round(W * 1.25 / 1e5) * 1e5 };
  const x1 = C.propose(s, t, hi), x2 = C.propose(s, t, { ...hi, value: hi.value - 1e5 }), x3 = C.propose(s, t, { ...hi, value: hi.value - 2e5 });
  ok(x1.status === 'counter' && x2.status === 'counter' && x3.status === 'walked' && C.MAX_ROUNDS === 3, `three proposals above the limit end the talks: ${x3.reason}`);
  ok(x2.counter.value > x1.counter.value && x2.counter.value <= W, 'the counter-offer moves toward the limit but never past it');
  t = C.openTalks(s, c); W = C.valuation(s, 'williams', c, t.ask).W;
  const low = C.propose(s, t, { ...t.ask, value: Math.round(W * 0.7 / 1e5) * 1e5 });
  ok(low.status === 'accepted', 'an offer under the limit is taken at once');
  const short = C.valuation(s, 'williams', c, { ...t.ask, years: 1 }).W, bare = C.valuation(s, 'williams', c, { ...t.ask, slots: t.ask.slots.slice(0, 1) }).W;
  ok(short < W && bare < W, `terms move the limit: ${$(W)} as asked, ${$(short)} for one year, ${$(bare)} with one placement`);
  const withBonus = C.valuation(s, 'williams', c, { ...t.ask, bonus: { win: 0, podium: 0, points: 50e3, constructors: {} } }).W;
  ok(withBonus < W, 'bonuses are priced in: the guaranteed fee the brand accepts drops');
  C.closeTalks(s, t);
  ok(!C.talksWith(s, c), 'talks can be closed');
  // the same package is worth far more at the front of the grid
  const f = newGame({ teamId: 'ferrari', seed: 3 }), h = newGame({ teamId: 'haas', seed: 3 });
  const pick = (st) => C.prospects(st).filter(x => x.open && x.maxTier === 'principal').map(x => C.valuation(st, st.teamId, x.brand, C.openTalks(st, x.brand).ask).W).sort((p, q) => q - p)[3];
  const wf = pick(f), wh = pick(h);
  ok(wf > 1.8 * wh, `a principal deal: ${$(wf)} at Ferrari, ${$(wh)} at Haas`);
}

// ---------------------------------------------------------------------------------------------------------------
section('Placement');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const map = C.slotMap(s);
  ok(Object.keys(map).length === C.SLOT_IDS.length && C.SLOT_IDS.every(id => 'brand' in map[id] && 'locked' in map[id]), `slotMap covers ${C.SLOT_IDS.length} positions`);
  const lockedId = C.SLOT_IDS.find(id => map[id].brand && map[id].locked && !map[id].owner);
  const looseId = C.SLOT_IDS.find(id => map[id].brand && !map[id].locked);
  const emptyId = C.SLOT_IDS.find(id => !map[id].brand && C.slotById[id].cls === 'minor');
  const sup = s.teams.williams.sponsors.find(d => d.tier === 'supplier' || d.tier === 'partner');
  const r0 = C.assignSlot(s, lockedId, sup.brand);
  ok(!r0.ok && /guaranteed/.test(r0.reason), `a contract position is protected: "${r0.reason}"`);
  const prime = C.SLOT_IDS.find(id => C.slotById[id].cls === 'prime');
  const placeable = (d) => !d.owner && !C.isAssociate(d) && C.isActive(d, s.season);
  const small = s.teams.williams.sponsors.find(d => d.tier === 'supplier' && placeable(d)) || s.teams.williams.sponsors.filter(placeable).sort((a, b) => C.tierRank(b.tier) - C.tierRank(a.tier))[0];
  const cleared = C.assignSlot(s, looseId, null);
  ok(cleared.ok && C.slotMap(s)[looseId].brand === null, 'pre-season: a position without a guarantee can be cleared');
  if (!C.slotMap(s)[prime].locked && C.tierRank(small.tier) >= 2) { const rp = C.assignSlot(s, prime, small.brand); ok(!rp.ok, `tier rules: "${rp.reason}"`); }
  const rev = s.teams.williams.livery.rev;
  const now = C.slotMap(s);
  const fits = (id) => id && !now[id].locked && now[id].brand !== small.brand && !C.slotRule(s, 'williams', id, small);
  const target = (fits(emptyId) && emptyId) || C.SLOT_IDS.find(id => !now[id].brand && fits(id)) || C.SLOT_IDS.find(fits) || looseId;
  const put = C.assignSlot(s, target, small.brand);
  ok(put.ok && s.teams.williams.livery.slots[target] === small.brand && s.teams.williams.livery.rev === rev + 1, `${C.brandName(small.brand)} placed on ${C.slotById[target].label}, livery revision bumped`);
  ok(!C.assignSlot(s, target, 'hp').ok, 'only partners of the team can be placed');
  toPhase(s, 'season');
  const m2 = C.slotMap(s), busy = C.SLOT_IDS.find(id => m2[id].brand && !m2[id].locked), free = C.SLOT_IDS.find(id => !m2[id].brand);
  if (busy) { const r = C.assignSlot(s, busy, null); ok(!r.ok && /season/.test(r.reason), `in season a taken position stays: "${r.reason}"`); }
  if (free) { const cand = s.teams.williams.sponsors.filter(d => !d.owner && C.isActive(d, s.season)).find(d => !C.slotRule(s, 'williams', free, d)); if (cand) ok(C.assignSlot(s, free, cand.brand).ok, 'in season an empty position can be filled'); }
  ok(!C.setColors(s, { base: '#101010', secondary: '#FFFFFF', accent: '#00A0FF' }).ok, 'no repaint during the season');
  const o = newGame({ teamId: 'williams', seed: 3 });
  const rv = o.teams.williams.livery.rev;
  ok(C.setColors(o, { base: '#101010', secondary: '#ffffff', accent: '#00a0ff' }).ok && o.teams.williams.livery.colors.accent === '#00A0FF' && o.teams.williams.livery.rev === rv + 1 && C.teamVisual(o, 'williams').livery.colors.base === '#101010', 'pre-season: new colours reach teamVisual');
  ok(C.setColors(o, null).ok && o.teams.williams.livery.colors === null, 'and can be reset to the real ones');
}

// ---------------------------------------------------------------------------------------------------------------
section('Rename walk-through (Cadillac signs a title partner)');
let ren;
{
  const s = newGame({ teamId: 'cadillac', seed: 3 });
  const c0 = C.canRename(s);
  ok(!c0.ok && c0.threshold > 10e6, `no title partner yet: "${c0.reason}"`);
  ok(!C.renameTeam(s, { name: 'Cadillac Racing', short: 'Cadillac' }).ok, 'renaming is refused without a naming deal');
  const cands = C.prospects(s).filter(x => x.open && x.maxTier === 'title');
  ok(cands.length > 0, `${cands.length} brands could fund a title deal at Cadillac`);
  // the keenest brand whose opening terms pay for the name (a smaller budget opens for the title without it: covered below)
  const p = cands.find(x => { const k = C.openTalks(JSON.parse(JSON.stringify(s)), x.brand); return k && k.ask && k.ask.naming; }), name = C.brandName(p.brand);
  const t = C.openTalks(s, p.brand);
  ok(t.ask.tier === 'title' && t.ask.naming && t.ask.slots.some(id => C.slotById[id].cls === 'prime'), `${name} asks for the title with naming rights at ${$(t.ask.value)} a year, ${t.ask.years} years, on ${t.ask.slots.join(', ')}`);
  const noName = C.valuation(s, 'cadillac', p.brand, { ...t.ask, naming: false }).W, withName = C.valuation(s, 'cadillac', p.brand, t.ask).W;
  ok(noName < withName * 0.9, `naming rights are worth money: ${$(withName)} with, ${$(noName)} without`);
  const r = C.propose(s, t, t.ask), d = r.status === 'accepted' ? C.sign(s, t) : null;
  ok(d && d.naming && d.tier === 'title', `title deal signed at ${$(d.value)} a year to ${d.end}`);
  const c1 = C.canRename(s);
  ok(d.value >= c1.threshold, `the name is not sold below its price: ${$(d.value)} against a floor of ${$(c1.threshold)}`);
  ok(c1.ok, `a deal signed with naming rights unlocks the name: ${c1.ok ? c1.must.join(', ') : c1.reason}`);
  {
    // every title brand: opening terms either pay for the name or leave it out, and a proposal with the name below its price is refused
    const s2 = newGame({ teamId: 'cadillac', seed: 3 }); let withName = 0, without = 0, wrong = 0, refused = null;
    for (const x of C.prospects(s2).filter(q => q.open && q.maxTier === 'title')) {
      const t2 = C.openTalks(s2, x.brand); if (t2.status !== 'open' || t2.ask.tier !== 'title') continue;
      const floor = C.renameThreshold(s2, 'cadillac', t2.ask.start);
      if (t2.ask.naming) { withName++; if (t2.ask.value < floor) wrong++; } else without++;
      if (!refused) { const a = C.assess(s2, t2, { ...t2.ask, naming: true, value: floor - 1e6 }); refused = a.issues.find(i => /Naming rights/.test(i)) || 'none'; if (a.namingFloor !== floor) wrong++; }
    }
    ok(wrong === 0 && withName > 0, `${withName} title brands open with the name at or above its price, ${without} open without it`);
    ok(/start at/.test(refused), `below the price the proposal is refused: "${refused}"`);
  }
  if (c1.ok) {
    const bad = C.renameTeam(s, { name: 'Cadillac Racing Team', short: 'Cadillac' });
    ok(!bad.ok, `the partner's name must be in it: "${bad.reason}"`);
    const dup = C.renameTeam(s, { name: `${name} Ferrari`, short: 'Ferrari' });
    ok(!dup.ok, `another team's name is refused: "${dup.reason}"`);
    const newName = c1.suggestions[0], rev = s.teams.cadillac.livery.rev;
    const okr = C.renameTeam(s, { name: newName, short: 'Cadillac' });
    ok(okr.ok && okr.effective === 'now' && s.teams.cadillac.name === newName && C.teamName(s, 'cadillac').name === newName && C.teamVisual(s, 'cadillac').name === newName && s.teams.cadillac.livery.rev > rev, `pre-season: the team is now "${newName}" at once`);
    ok(s.inbox.some(m => m.title.includes(newName)), 'the change is announced in the paddock news');
    // mid-season the change waits for the next season
    toPhase(s, 'season');
    const later = C.renameTeam(s, { name: `Team ${name} Cadillac`, short: 'Cadillac' });
    ok(later.ok && later.effective === 'nextSeason' && s.teams.cadillac.name === newName && s.commercial.pendingName, `in season a new name waits for ${later.season}`);
    ok(C.cancelPendingName(s).ok && !s.commercial.pendingName, 'and can be withdrawn');
    ren = { name, fee: d.value, threshold: c1.threshold, newName, suggestions: c1.suggestions };
  }
}

section('Works manufacturer naming (the car department calls offerNaming)');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const brand = ['bmw', 'porsche', 'toyota'].find(b => C.brandById[b]);
  const r = C.offerNaming(s, { teamId: 'williams', brand, source: 'engine', value: 12e6, years: 4 });
  const d = s.teams.williams.sponsors.find(x => x.id === r.dealId);
  ok(r.ok && d && d.naming && d.source === 'engine' && d.value === 12e6 && C.hasPartner(s, 'williams', brand), `${C.brandName(brand)} takes naming and branding rights at Williams: ${d.tier}, ${$(d.value)} a year to ${d.end}, badge on ${d.slots.join(', ') || 'no slot'}`);
  ok(C.offerNaming(s, { teamId: 'williams', brand, source: 'engine', value: 12e6, years: 4 }).dealId === r.dealId, 'asking twice gives the same deal');
  ok(d.slots.length === 1 && C.slotsOf(s, 'williams', brand).includes(d.slots[0]), `the works badge is on the car at once: ${d.slots[0]}`);
  const can = C.canRename(s);
  ok(can.ok && can.suggestions.some(n => n.includes(C.brandName(brand))), `the name is unlocked: ${can.suggestions.slice(0, 2).join(' / ')}`);
  ok(can.suggestions.length > 0 && can.suggestions.every(n => can.must.every(m => n.toLowerCase().includes(m.toLowerCase()))), `every suggested name carries ${can.must.join(' and ')}: ${can.suggestions.join(' / ')}`);
  const short = C.renameTeam(s, { name: `${C.brandName(brand)} Williams F1 Team`, short: 'Williams' });
  ok(can.must.length < 2 || (!short.ok && /must carry/.test(short.reason)), `a name without the title partner is refused: "${short.reason || 'n/a'}"`);
  const nm = can.suggestions.find(n => n.includes(C.brandName(brand)));
  ok(C.renameTeam(s, { name: nm, short: 'Williams' }).ok && s.teams.williams.name === nm, `renamed to "${nm}"`);
  ok(!C.standing(s, 'williams', brand === 'bmw' ? 'porsche' : 'bmw').open || C.standing(s, 'williams', brand === 'bmw' ? 'porsche' : 'bmw').maxTier !== 'title', 'another car maker cannot take the title next to it');
  C.endNaming(s, { teamId: 'williams', brand, source: 'engine' });
  ok(d.leaving && d.end === s.season, 'endNaming stops the deal at the end of the season');
  const f = newGame({ teamId: 'ferrari', seed: 3 });
  const rf = C.offerNaming(f, { teamId: 'ferrari', brand, source: 'engine', value: 5e6, years: 3 });
  const df = f.teams.ferrari.sponsors.find(x => x.id === rf.dealId);
  ok(rf.ok && df && !df.naming && rf.naming === false && f.teams.ferrari.name === 'Scuderia Ferrari HP', 'at a car maker team the engine partner gets a badge, not the name');
  const rr = C.offerNaming(s, { teamId: 'haas', brand: 'hyundai', source: 'engine', value: 8e6, years: 3 });
  ok(rr.ok && s.teams.haas.sponsors.some(x => x.id === rr.dealId), 'works for rival teams too');
}

section('One brand, one entry; the off-season layout (desk tester report 2)');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  // an official partner deal first, then the same brand as works partner from next year
  toPhase(s, 'season');
  s.teams.williams.sponsors.push({ id: 'tst1', brand: 'bmw', tier: 'partner', value: 4e6, start: 2026, end: 2028, slots: [], naming: false, bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'player', satisfaction: 62, est: false });
  const r = C.offerNaming(s, { teamId: 'williams', brand: 'bmw', source: 'engine', value: 58e6, years: 5, start: 2027 });
  const w = s.teams.williams.sponsors.find(x => x.id === r.dealId), old = s.teams.williams.sponsors.find(x => x.id === 'tst1');
  ok(r.ok && old.end === 2026 && w.value === 62e6 && w.start === 2027, `the partner deal ends when the works deal starts and its fee moves over: ${$(w.value)} a year from 2027`);
  ok(w.slots.length === 1, `the works deal has a guaranteed badge position for 2027: ${w.slots.join(', ')}`);
  ok(C.placements(s).filter(p => p.brand === 'bmw').length === 1, 'placements lists the brand once in the season');
  ok(!C.renewals(s).some(d => d.brand === 'bmw'), 'the folded deal is not up for renewal');
  ok(s.inbox.some(m => /folded into this agreement/.test(m.body)), 'the inbox message says the partner deal is folded in');
  toPhase(s, 'offseason');
  ok(C.placements(s).filter(p => p.brand === 'bmw').length === 1 && C.portfolio(s).filter(d => d.brand === 'bmw' && C.isActive(d, 2027)).length === 1, 'and once in the off-season');
  ok(C.slotsOf(s, 'williams', 'bmw').includes(w.slots[0]), `when the layout opens the BMW badge is on the ${w.slots[0]}`);
  // partners that leave count as free positions for auto place
  const map = C.slotMap(s), leaving = C.SLOT_IDS.filter(id => map[id].leaving);
  const waitingBefore = C.placements(s).filter(p => C.dealOf(s, 'williams', p.brand, 2027) && p.vis !== 'associate' && !p.slots.length).length;
  const rep = C.autoPlaceReport(s, 'williams');
  const over = rep.placed.filter(p => p.replaced).length;
  ok(leaving.length === 0 || waitingBefore === 0 || over > 0, `auto place uses the positions of partners that leave: ${leaving.length} held by leavers, ${waitingBefore} waiting, ${rep.placed.length} placed (${over} over leavers), ${rep.waiting} still waiting`);
  ok(rep.placed.every(p => !p.replaced || !C.dealOf(s, 'williams', p.replaced, 2027)), 'it never bumps a partner that stays');
  // an older save with the doubled brand is repaired by migrate
  const m = newGame({ teamId: 'williams', seed: 3 });
  const mk = (id, tier, value, extra) => ({ id, brand: 'bmw', tier, value, start: 2026, end: 2029, slots: [], naming: false, bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'player', satisfaction: 62, est: false, ...extra });
  m.teams.williams.sponsors.push(mk('a1', 'partner', 4e6), mk('a2', 'principal', 58e6, { source: 'engine', naming: true }));
  m.commercial.rev = 4;        // the repair is for saves made before update 7 and runs once
  C.default.migrate(m);
  const left = m.teams.williams.sponsors.filter(x => x.brand === 'bmw');
  ok(left.length === 1 && left[0].value === 62e6 && left[0].slots.length === 1 && C.slotsOf(m, 'williams', 'bmw').length >= 1, `migrate folds a doubled brand into one deal with a badge (${left[0].slots.join(', ')})`);
  // a fresh career starts settled
  for (const id of ['ferrari', 'williams', 'mclaren', 'haas']) {
    const f = newGame({ teamId: id, seed: 5 });
    const owed = C.placements(f, id).filter(p => p.exposure < p.entitled);
    ok(owed.length === 0, `${id}: no partner is owed exposure on the real 2026 layout${owed.length ? ` (${owed.map(p => `${p.brand} ${p.exposure}/${p.entitled}`).join(', ')})` : ''}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
section('Renewals, exits and the rollover');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const exp0 = C.renewals(s);
  ok(exp0.length > 0 && exp0.every(d => d.end === 2026), `${exp0.length} Williams deals run out in 2026: ${exp0.slice(0, 5).map(d => C.brandName(d.brand)).join(', ')}`);
  const fc = C.forecast(s, 'williams', 4);
  ok(fc.length === 4 && fc[0].total === C.sponsorIncome(s, 'williams') && fc[1].total < fc[0].total && fc[0].expiring.length === exp0.length, `contracted income by year: ${fc.map(y => `${y.season} ${$(y.total)}`).join(', ')}`);
  run(s, st => st.phase === 'offseason', {});
  const dec = s.inbox.find(m => /Partner contracts ending/.test(m.title));
  ok(!!dec && dec.link && dec.link.screen === 'sponsors', `end of season message: "${dec && dec.body.slice(0, 150)}..."`);
  const list = C.renewals(s), willing = list.filter(d => !d.leaving), going = list.filter(d => d.leaving);
  ok(willing.length + going.length === list.length && list.length > 0, `${willing.length} open to renew, ${going.length} leaving`);
  ok(going.every(d => C.openTalks(s, d.brand).status === 'blocked'), 'a partner that has decided to leave will not talk');
  let renewed = null;
  if (willing.length) {
    const d = willing[0], t = C.openTalks(s, d.brand);
    ok(t.status === 'open' && t.kind === 'renewal' && t.ask.start === 2027, `${C.brandName(d.brand)} (satisfaction ${d.satisfaction}, ${C.renewalOutlook(s, d).stance}) asks ${$(t.ask.value)} against ${$(C.feeIn(d, 2026))} today`);
    const r = C.propose(s, t, t.ask); renewed = r.status === 'accepted' ? C.sign(s, t) : null;
    ok(renewed && renewed.start === 2027 && !C.renewals(s).some(x => x.brand === d.brand), 'renewal signed, starts in 2027');
  }
  // off-season: the layout for next year is open, a new deal starts next year
  ok(C.layoutOpen(s) && C.layoutSeason(s) === 2027, 'the 2027 layout is open in the off-season');
  const n = s.teams.williams.sponsors.length;
  run(s, st => st.season === 2027, {});
  const now = s.teams.williams.sponsors;
  ok(now.every(d => d.end >= 2027 || d.owner), 'expired deals are gone after the rollover');
  ok(going.every(d => !now.some(x => x.brand === d.brand)), 'partners that left are gone');
  const unsigned = willing.filter(d => !renewed || d.brand !== renewed.brand);
  ok(unsigned.every(d => !now.some(x => x.brand === d.brand)), `${unsigned.length} willing partners left unsigned expired without replacement`);
  ok(!renewed || now.filter(x => x.brand === renewed.brand).length === 1 && now.some(x => x.id === renewed.id), 'only the explicitly signed renewal survives the rollover');
  ok(Object.values(s.teams.williams.livery.slots).filter(Boolean).every(b => now.some(d => d.brand === b)), 'logos of partners that left are off the car');
  ok(/Gucci/.test(s.teams.alpine.name) && !s.teams.alpine.sponsors.some(d => d.brand === 'bwt'), `Alpine in 2027: ${s.teams.alpine.name}`);
  ok(!C.hasLogo('gucci') || s.teams.alpine.livery.slots.sidepod === 'gucci', 'and the Gucci logo is on the sidepod');
  ok(s.inbox.some(m => /Partner income for 2027/.test(m.title)), 'new season summary in the inbox');
  ok(s.teams.williams.name === 'Atlassian Williams F1 Team', 'the player team keeps its name');
}

// ---------------------------------------------------------------------------------------------------------------
section('Ending a deal early');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const d = s.teams.williams.sponsors.filter(x => !x.owner && x.end > 2026 && x.tier === 'partner')[0];
  const cost = C.terminationCost(s, d.id), cash = s.teams.williams.finance.cash;
  const paid = C.terminate(s, d.id);
  ok(paid === cost && cost > 0 && s.teams.williams.finance.cash === cash - cost && !C.hasPartner(s, 'williams', d.brand), `ending ${C.brandName(d.brand)} early costs ${$(cost)} (a quarter of the remaining fees)`);
  ok(!Object.values(s.teams.williams.livery.slots).includes(d.brand) && C.openTalks(s, d.brand).status === 'blocked', 'its logos come off and the brand will not talk for a while');
  const own = s.teams.haas.sponsors.find(x => x.owner);
  const h = newGame({ teamId: 'haas', seed: 3 });
  ok(C.terminate(h, h.teams.haas.sponsors.find(x => x.owner).id) === null && own, 'the owner\'s own branding cannot be ended');
}

// ---------------------------------------------------------------------------------------------------------------
section('autoManage, team change, migrate');
{
  const s = newGame({ teamId: 'haas', seed: 5 });
  const a = C.autoManage(s), snap = json(s), b = C.autoManage(s);
  ok(b.renewed === 0 && b.signed === 0 && b.placed === false && json(s) === snap, `autoManage does its work once (${json(a)}) and then nothing (${json(b)})`);
  for (const ph of ['season', 'offseason']) { toPhase(s, ph, { auto: true }); C.autoManage(s); const k = json(s); C.autoManage(s); ok(json(s) === k, `idempotent in the ${ph}`); }
  const t = C.openTalks(s, C.prospects(s).find(p => p.open).brand);
  ok(t.status === 'open', 'talks open');
  s.commercial.pendingName = { name: 'X', short: 'X', season: 2027 };
  C.default.onTeamChange(s, 'haas', 'williams');
  ok(Object.keys(s.commercial.talks).length === 0 && !s.commercial.pendingName, 'onTeamChange drops open talks and a pending rename');
  const o = newGame({ teamId: 'williams', seed: 3 });
  delete o.commercial.base; delete o.commercial.naming; delete o.teams.haas.livery.slots.sidepod; o.teams.haas.livery.slots.notASlot = 'hp';
  C.default.migrate(o);
  ok(o.commercial.base.haas && o.commercial.naming && 'sidepod' in o.teams.haas.livery.slots && !('notASlot' in o.teams.haas.livery.slots), 'migrate repairs an older save');
}

// ---------------------------------------------------------------------------------------------------------------
section('Opening terms can always be proposed');
{
  // during the season only empty positions can be promised: a brand must never open with terms the team cannot deliver
  for (const teamId of ['williams', 'ferrari', 'haas']) {
    const s = newGame({ teamId, seed: 3 });
    run(s, x => x.phase === 'season' && x.round >= 2);
    const open = C.prospects(s).filter(p => p.open);
    let bad = [], signed = 0, later = 0;
    // sign the first principal that can start this season, so the last free position goes
    for (const p of open.filter(q => q.maxTier === 'principal').slice(0, 6)) {
      const t = C.openTalks(s, p.brand); if (t.status !== 'open') continue;
      const a = C.assess(s, t, t.ask); if (a.issues.length) { bad.push(`${p.brand}: ${a.issues[0]}`); continue; }
      if (t.ask.start === s.season && !signed) { const r = C.propose(s, t, t.ask); if (r.status === 'accepted' && C.sign(s, t)) signed++; else bad.push(`${p.brand}: ${r.reason}`); }
    }
    // talks opened before that signing are drawn up again, and every other brand still opens with terms that stand
    for (const p of C.prospects(s).filter(q => q.open).slice(0, 60)) {
      const t = C.openTalks(s, p.brand); if (t.status !== 'open') continue;
      const a = C.assess(s, t, t.ask);
      if (a.issues.length) bad.push(`${p.brand}: ${a.issues[0]}`);
      if (t.ask.start > s.season) later++;
      if ((t.ask.tier === 'principal' || t.ask.tier === 'title') && !t.ask.slots.length) bad.push(`${p.brand}: ${t.ask.tier} without a placement`);
    }
    ok(!bad.length, `${teamId}, round ${s.round}: every opening position can be proposed as it stands (${later} brands ask to start in ${s.season + 1})${bad.length ? ' ' + bad.slice(0, 3).join(' | ') : ''}`);
    const pr = C.prospects(s).find(q => q.open && C.talksWith(s, q.brand) && C.talksWith(s, q.brand).ask.tier === 'principal' && C.talksWith(s, q.brand).ask.start > s.season);
    if (pr) {
      const t = C.talksWith(s, pr.brand), now = { ...t.ask, start: s.season, slots: [] };
      const a = C.assess(s, t, now);
      // with 57 positions the car is rarely full: the refusal is only due when nothing a principal partner may hold is free this year
      if (!C.freeSlots(s, teamId, pr.brand, 'principal', s.season).length) ok(a.issues.some(x => /No principal position on the car is free/.test(x)), `asking ${C.brandName(pr.brand)} to start at once on a full car: "${a.issues.find(x => /No principal/.test(x))}"`);
      else ok(a.issues.some(x => /needs at least one guaranteed placement|can only start/.test(x)), `asking ${C.brandName(pr.brand)} to start at once without a position: "${a.issues[0]}"`);
    }
  }
  const s = newGame({ teamId: 'williams', seed: 3 });
  const t = C.openTalks(s, 'perplexity'); C.propose(s, t, t.ask); const d = C.sign(s, t);
  ok(d && d.tier === 'principal' && d.exclusive === null, 'a principal deal does not carry full sector exclusivity unless it was negotiated');
  const other = C.prospects(s).find(p => p.brand !== 'perplexity' && C.brandById[p.brand].sector === C.brandById.perplexity.sector && p.open);
  if (other) ok(C.tierRank(other.maxTier) >= 2, `another ${C.sectorName(C.brandById.perplexity.sector).toLowerCase()} brand (${C.brandName(other.brand)}) can still join, at ${other.maxTier} level at most`);
}

// ---------------------------------------------------------------------------------------------------------------
console.log('\nPromises the car can keep (last fix round)');
{
  const s = newGame({ teamId: 'williams', seed: 5 });
  toPhase(s, 'season');
  const owedIn = (st, id) => C.placements(st, id).filter(p => p.next && p.entitled > p.exposure && !st.teams[id].sponsors.find(x => x.id === p.deal).owner);
  // a position held today by a partner without a guarantee, promised to a brand that starts next year
  const map = C.slotMap(s), free = C.freeSlots(s, 'williams', 'perplexity', 'principal', s.season + 1);
  const target = free.find(id => map[id].brand && !map[id].locked && !map[id].owner);
  ok(!!target, `next year a principal partner can be promised the ${C.slotById[target].label.toLowerCase()}, held today by ${C.brandName(map[target].brand)} without a guarantee`);
  const t = C.openTalks(s, 'perplexity'), offer = { ...t.ask, tier: 'principal', start: s.season + 1, slots: [target], naming: false };
  const r = C.propose(s, t, offer); const d1 = r.status === 'accepted' ? C.sign(s, t) : null;
  ok(d1 && d1.slots.includes(target), `Perplexity signs for ${s.season + 1} with that position guaranteed`);
  const again = C.freeSlots(s, 'williams', 'bmw', 'principal', s.season + 1);
  ok(!again.includes(target), 'the same position is no longer offered to the next brand for that year');
  const t2 = C.openTalks(s, 'bmw');
  if (t2.status === 'open') ok(C.assess(s, t2, { ...t2.ask, tier: 'principal', start: s.season + 1, slots: [target] }).issues.some(x => /Not available to guarantee/.test(x)), 'and a term sheet that asks for it is refused with the reason');
  // an old save with the same position promised twice is repaired on load, and nobody is left owed
  const dup = { ...JSON.parse(JSON.stringify(d1)), id: 'd-dup', brand: 'porsche', value: d1.value - 1e6 };
  s.teams.williams.sponsors.push(dup); s.commercial.rev = 1;
  const loaded = G.deserialize(G.serialize(s));
  const a = loaded.teams.williams.sponsors.find(d => d.id === d1.id), b = loaded.teams.williams.sponsors.find(d => d.id === 'd-dup');
  ok(a.slots.includes(target) && !b.slots.includes(target), `a save with that position promised twice loads with one promise: the larger deal keeps it, the other gets ${b.slots.length ? 'the ' + C.slotById[b.slots[0]].label.toLowerCase() : 'no guarantee'}`);
  ok(Object.keys(loaded.teams).every(id => owedIn(loaded, id).length === 0), 'after loading, no partner at any team is owed more than its contract names');
  ok(G.serialize(G.deserialize(G.serialize(loaded))) === G.serialize(loaded), 'loading that save a second time changes nothing');
  // a partner that signs for less exposure than its level usually gets is owed what it signed for
  const small = C.freeSlots(s, 'williams', 'rolex', 'principal', s.season + 1).filter(id => C.slotById[id].exposure < 4).pop();
  const t3 = C.openTalks(s, 'rolex');
  if (small && t3.status === 'open') {
    const r3 = C.propose(s, t3, { ...t3.ask, tier: 'principal', start: s.season + 1, slots: [small], naming: false, value: 1e6 });
    const d3 = r3.status === 'accepted' ? C.sign(s, t3) : null;
    ok(d3 && C.entitledExposure(d3) === C.slotById[small].exposure, `Rolex signs as principal partner for the ${C.slotById[small].label.toLowerCase()} alone and is owed its ${C.slotById[small].exposure}%, not the usual 4%`);
  }
  // five seasons on autopilot: the commercial staff never sell what the car does not have
  const f = newGame({ teamId: 'ferrari', seed: 11 }); let worst = 0, last = f.season, n = 0;
  run(f, st => st.season >= 2032, { auto: true, onStop(st) { if (st.season !== last) { last = st.season; n++; for (const id of Object.keys(st.teams)) worst = Math.max(worst, owedIn(st, id).length); } } });
  ok(n >= 5 && worst === 0, `Ferrari on autopilot for ${n} seasons: no team starts a season with a partner owed exposure (${C.placements(f, f.teamId).length} partners at the player's team in ${f.season}, ${C.placements(f, f.teamId).filter(p => !p.slots.length && p.vis !== 'associate').length} of them owed a position and without one, ${C.placements(f, f.teamId).filter(p => p.board).length} on the partner board)`);
}

if (walk) console.log(`\nNegotiation: ${walk.name} asked ${$(walk.ask)}, hidden limit ${$(walk.W)}. Offer ${$(walk.greedy)} -> counter ${$(walk.c1)}. Offer ${$(walk.mid)} -> final ${$(walk.c2)}. Signed at ${$(walk.deal.value)} for ${walk.deal.start} to ${walk.deal.end}.`);
if (ren) console.log(`Rename: ${ren.name} title deal at ${$(ren.fee)} against a threshold of ${$(ren.threshold)} -> "${ren.newName}". Other suggestions: ${ren.suggestions.slice(1).join(' / ')}.`);
done();
