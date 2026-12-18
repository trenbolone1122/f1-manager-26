// F1 Manager 26, Update 14b: the twelfth team and its brands (core). Run: node tests/fm_core_engineer-u14.mjs
// Covers the ready-made names from the chosen maker and title partner, the brand a team is named after (identity), the title partner
// that a works team may do without, the engine through the car department's entry deal, the money plan of a works team, the code
// checks, and when the entry window opens next. The last test founds three teams on copies of the career in /tmp/cur2.json and plays
// each into its first season (skipped with a line when that file is not on this machine).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as CAR from '../js/mgr/car.js';
import * as PEOPLE from '../js/mgr/people.js';
import * as COMMERCIAL from '../js/mgr/commercial.js';
import * as LIVERY from '../js/livery-slots.js';
import { engineById } from '../js/data/paddock.js';
import { teamById, CUSTOM_TEAM_ID } from '../js/data/season.js';

G.setStrict(true);
const ID = CUSTOM_TEAM_ID; const SAVE = process.env.FM_SAVE || '/tmp/cur2.json';
let n = 0; let skipped = 0; const lines = [];
const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const skip = (name, why) => { skipped++; console.log(`--  ${name}: SKIPPED, ${why}`); };
const M = (x) => `$${(x / 1e6).toFixed(1)}M`;
const MODS = [CAR, PEOPLE, COMMERCIAL];
const fresh = (teamId = 'williams', seed = 11, name = 'Team Principal') => G.newGame({ manager: { name, cc: 'gb', background: 'engineer' }, teamId, seed });
const readAll = (st) => { for (const m of st.inbox) m.read = true; };
const manage = (st) => { for (const m of MODS) if (typeof m.autoManage === 'function') m.autoManage(st); };
const walk = (v, p, bad) => { if (typeof v === 'number' ? !Number.isFinite(v) : v === undefined || typeof v === 'function') bad.push(p); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], p + '.' + k, bad); return bad; };
const roundTrip = (st, where) => { const a = G.serialize(st); const b = G.serialize(G.deserialize(a)); assert.equal(b === a, true, `${where}: save and load changed the career`); G.bindTeams(st); return a; };
// Plays on with automatic decisions until `until(stop, state)` is true at a stop; every session is checked for the size of its grid.
function play(st, until) {
  for (let guard = 0; guard < 20000; guard++) {
    const r = G.advance(st, { maxDays: 7 }); manage(st);
    if (!r.stop) continue;
    if (until(r)) return r;
    if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(st, G.jobOffers(st)[0].teamId); readAll(st); }
    else if (r.stop === 'weekend') {
      const cars = S.teamIds(st).length * 2;
      for (const s of G.weekend(st).sessions) if (s.status !== 'done') { const res = G.simSession(st, s.id, { engine: 'fast' }); assert.equal(res.classification.length, cars, `${st.date} ${s.id}: one row for each of the ${cars} cars`); }
      G.finishWeekend(st); readAll(st);
    } else if (r.stop === 'seasonEnd') G.endSeason(st);
    else if (r.stop === 'newSeason') { G.startNextSeason(st); manage(st); }
  }
  throw new Error('the career did not reach the requested point');
}
const rows = (st) => G.teamEntryOptions(st).engines;
const worksRow = (st, id = null) => rows(st).find(e => e.ok && e.kind === 'works' && (!id || e.id === id));
const customerRow = (st) => rows(st).find(e => e.ok && e.kind === 'customer' && !e.first);
const titleFor = (st, engine, skipAuto = true) => G.teamEntryOptions(st, { engine }).titles.find(t => t.ok && /^[\p{L}\p{N} .&'-]+$/u.test(t.name) && !(skipAuto && COMMERCIAL.brandById[t.brand].auto));
const slotsOf = (st, brand) => Object.keys(st.teams[ID].livery.slots).filter(s => st.teams[ID].livery.slots[s] === brand);
const AUTO = { mode: 'auto' };

ok('the window says when it opens next', () => {
  const st = fresh();
  assert.deepEqual(G.teamEntry(st), { ok: true, reason: '', season: 2026, teams: 11, opens: null });
  play(st, (r) => r.stop === 'weekend'); for (const s of G.weekend(st).sessions) G.simSession(st, s.id, { engine: 'fast' }); G.finishWeekend(st);
  const e = G.teamEntry(st); const last = st.calendar[st.calendar.length - 1];
  assert.equal(e.ok, false);
  assert.deepEqual(e.opens, { season: 2027, afterRound: st.calendar.length, race: last.name, date: last.date });
  assert.match(e.opens.date, /^2026-\d\d-\d\d$/);
  assert.deepEqual(G.previewTeam(st, { name: 'Late Entry Racing' }).warnings, {}, 'a closed window still answers with the fields the screen reads');
});

ok('every maker is on the list: customers of the makers in Formula 1, works teams of the others', () => {
  const st = fresh(); const list = rows(st);
  assert.ok(list.length >= 14 && list.every(r => r.ok === true || (typeof r.reason === 'string' && r.reason.length > 10)), 'every row can be chosen or says why not');
  for (const id of ['porsche', 'toyota', 'bmw']) {
    const r = list.find(x => x.id === id);
    assert.ok(r && r.ok && r.kind === 'works' && r.fee === 0 && r.funding > 0 && r.projected && r.car, `${id} takes the new team as its works team`);
    assert.ok(r.projected.rating.lo < r.projected.rating.mid && r.projected.rating.mid < r.projected.rating.hi && r.rating === r.projected.rating.mid, `${id}: projected numbers with a range`);
  }
  const best = Math.max(...list.filter(r => r.ok && r.kind === 'customer' && !r.first).map(r => r.rating));
  for (const id of ['porsche', 'toyota']) assert.ok(list.find(x => x.id === id).rating < best - 3, `${id} is still well short of the best unit that races today`);
});

ok('ready-made names follow the chosen maker and title partner', () => {
  const st = fresh('williams', 11, 'Ada Lindqvist');
  const plain = G.teamEntryOptions(st);
  assert.ok(plain.ideas.length >= 4 && plain.ideas.every(i => i.from === 'manager' && i.brand === null), 'nothing chosen: the manager\'s own names');
  assert.deepEqual(plain.suggest.names, plain.ideas.map(i => i.name), 'the names of Update 12 are still there');
  assert.deepEqual(G.teamEntryOptions(st, null).ideas, plain.ideas); assert.deepEqual(G.teamEntryOptions(st, { engine: null, title: null }).ideas, plain.ideas);
  const brandIdeas = (pick) => G.teamEntryOptions(st, pick).ideas.filter(i => i.from !== 'manager');
  // a works team without a title partner
  for (const id of ['porsche', 'toyota', 'bmw']) {
    const E = engineById[id]; const list = brandIdeas({ engine: id, title: null }); const names = list.map(i => i.name);
    assert.ok(list.length >= 4 && list.length <= 6, `${id}: ${list.length} names`);
    assert.ok(names.includes(`${E.name} F1 Team`) && names.includes(`${E.name} Grand Prix`), `${id}: ${names.join(', ')}`);
    assert.ok(list.every(i => i.from === 'engine' && i.brand === E.brand && i.short === E.name && /^[A-Z]{3}$/.test(i.code)), `${id}: named after the maker`);
  }
  assert.ok(brandIdeas({ engine: 'toyota', title: null }).some(i => i.name === 'Toyota Gazoo Racing'), 'the name Toyota races under');
  // a works team with a title partner
  const t = titleFor(st, 'porsche'); const both = brandIdeas({ engine: 'porsche', title: t.brand });
  assert.ok(both.length >= 4 && both.length <= 6);
  assert.deepEqual(both.filter(i => i.from === 'both').map(i => [i.name, i.brand]), [[`Porsche ${t.name} F1 Team`, 'porsche']], 'the real pattern, maker first');
  assert.ok(both.some(i => i.name === `${t.name} Racing` && i.from === 'title' && i.brand === t.brand) && both.some(i => i.name === `${t.name} F1 Team`));
  assert.ok(both.some(i => i.name === 'Porsche F1 Team' && i.from === 'engine'));
  // a customer team: after its title partner only, never after the maker that sells it engines
  const c = customerRow(st); const ct = titleFor(st, c.id); const cust = brandIdeas({ engine: c.id, title: ct.brand });
  assert.ok(cust.length >= 4 && cust.length <= 6 && cust.every(i => i.from === 'title' && i.brand === ct.brand), cust.map(i => i.name).join(', '));
  assert.ok(cust.some(i => i.name === `${ct.name} Racing`) && cust.some(i => i.name === `${ct.name} F1 Team`) && cust.some(i => i.name === `${ct.name} Lindqvist Grand Prix`));
  assert.equal(brandIdeas({ engine: c.id, title: null }).length, 0);
  // every idea is a complete, valid choice, and the three letters are nobody else's
  const used = new Set(S.teamIds(st).map(id => G.suggestTeamCode(S.teamDef(st, id).short).code));
  for (const pick of [{ engine: 'porsche', title: null }, { engine: 'toyota', title: t.brand }, { engine: c.id, title: ct.brand }]) {
    for (const i of G.teamEntryOptions(st, pick).ideas) {
      assert.ok(!used.has(i.code), `${i.name}: ${i.code} is free`);
      const pv = G.previewTeam(st, { name: i.name, short: i.short, code: i.code, engine: pick.engine, title: pick.title, identity: i.brand, livery: AUTO });
      const need = !pick.title && pick.engine === c.id;
      assert.equal(pv.ok, !need, `${i.name}: ${pv.reason}`);
      assert.equal(pv.def.identity, i.brand, `${i.name}: carries ${i.brand}`);
      assert.equal(pv.def.name, i.name); assert.equal(pv.def.short, i.short); assert.equal(pv.def.code, i.code);
    }
  }
});

ok('no rival car maker in a team name, and none beside a works maker', () => {
  const st = fresh(); const c = customerRow(st); const ct = titleFor(st, c.id); const E = engineById[c.id];
  // typed names
  let pv = G.previewTeam(st, { name: 'Ferrari Grand Prix', short: 'Rosso', code: 'RSO', engine: c.id, title: ct.brand, livery: AUTO });
  assert.equal(pv.ok, false); assert.match(pv.errors.name, /^Ferrari has no part in this entry\./); assert.equal(pv.reason, pv.errors.name);
  pv = G.previewTeam(st, { name: `${E.name} Junior Team`, short: 'Junior', code: 'JNR', engine: c.id, title: ct.brand, livery: AUTO });
  assert.match(pv.errors.name || '', /has no part in this entry/, 'a customer does not carry the name of the maker that sells it engines');
  pv = G.previewTeam(st, { name: 'Toyota Racing', short: 'Toyota', code: 'TYT', engine: 'porsche', title: null, livery: AUTO });
  assert.match(pv.errors.name || '', /^Toyota has no part/, 'not on Porsche engines');
  pv = G.previewTeam(st, { name: 'Porsche Racing', short: 'Porsche', code: 'PRS', engine: 'porsche', title: null, livery: AUTO });
  assert.equal(pv.ok, true, pv.reason); assert.equal(pv.def.identity, 'porsche');
  // title partners of a works team
  const list = G.teamEntryOptions(st, { engine: 'porsche' }).titles; const open = G.teamEntryOptions(st).titles;
  const makers = open.filter(t => t.ok && COMMERCIAL.brandById[t.brand].auto);
  assert.ok(makers.length > 0, 'there are car makers among the title partners of this career');
  for (const m of makers) {
    const r = list.find(x => x.brand === m.brand); const sameGroup = COMMERCIAL.brandById[m.brand].group === COMMERCIAL.brandById.porsche.group && m.brand !== 'porsche';
    assert.equal(r.ok, sameGroup, `${m.name} beside Porsche`);
    if (!sameGroup) { assert.match(r.reason, /^Porsche /); assert.match(G.previewTeam(st, { name: 'Apex Grand Prix', engine: 'porsche', title: m.brand, livery: AUTO }).errors.title, /^Porsche /); }
  }
  assert.deepEqual(G.teamEntryOptions(st, { engine: c.id }).titles, open, 'a customer team chooses from the whole list');
  for (const i of G.teamEntryOptions(st, { engine: 'porsche', title: ct.brand }).ideas) assert.ok(!/Toyota|Ferrari|Mercedes|Honda|Audi|BMW/.test(i.name), i.name);
});

ok('the identity: the works maker or the title partner, and only while the name carries it', () => {
  const st = fresh(); const c = customerRow(st); const t = titleFor(st, 'porsche'); const base = { engine: 'porsche', title: t.brand, livery: AUTO };
  const id = (form) => { const pv = G.previewTeam(st, form); assert.equal(pv.ok, true, `${form.name}: ${pv.reason}`); assert.equal(pv.form.identity, pv.def.identity); assert.equal(pv.visual.identity, pv.def.identity); return pv.def.identity; };
  assert.equal(id({ ...base, name: 'Porsche F1 Team' }), 'porsche', 'typed, no identity sent: the name decides');
  assert.equal(id({ ...base, name: `porsche ${t.name} f1 team` }), 'porsche', 'both in the name: the maker');
  assert.equal(id({ ...base, name: `Porsche ${t.name} F1 Team`, identity: t.brand }), t.brand, 'both in the name and the form says the title partner');
  assert.equal(id({ ...base, name: `${t.name} Racing` }), t.brand);
  assert.equal(id({ ...base, name: 'Apex Grand Prix' }), null);
  assert.equal(id({ ...base, name: 'Porsche F1 Team', identity: null }), null, 'null: the founder does not want it');
  assert.equal(id({ ...base, name: 'Apex Grand Prix', identity: 'porsche' }), null, 'a name that no longer carries the brand');
  assert.equal(id({ ...base, name: 'Porscheville Racing' }), null, 'whole words only');
  let pv = G.previewTeam(st, { ...base, name: 'Apex Grand Prix', identity: 'rolex' });
  assert.equal(pv.ok, false); assert.match(pv.errors.identity, /named after the maker whose works team it is, or after its title partner/);
  pv = G.previewTeam(st, { name: 'Apex Grand Prix', engine: c.id, title: t.brand, identity: engineById[c.id].brand, livery: AUTO });
  assert.ok(pv.errors.identity, 'the maker of a customer supply is not an identity');
  // the title partner is a choice for a works team, and still needed by a customer
  assert.equal(G.previewTeam(st, { name: 'Porsche F1 Team', engine: 'porsche', title: null, livery: AUTO }).ok, true);
  assert.equal(G.previewTeam(st, { name: 'Apex Grand Prix', engine: 'porsche', title: null, livery: AUTO }).ok, true, 'also under a name of its own');
  assert.equal(G.previewTeam(st, { name: 'Apex Grand Prix', engine: c.id, title: null, livery: AUTO }).errors.title, 'Choose a title partner.');
});

ok('colours and positions follow the brand the team is named after', () => {
  const st = fresh(); const t = titleFor(st, 'porsche'); const prime = LIVERY.identitySlots('title'); const second = LIVERY.identitySlots('second');
  const hex = (l) => [l.base, l.secondary, l.accent];
  // named after the maker, no title partner: the maker's colours and the title partner's positions
  let pv = G.previewTeam(st, { name: 'Porsche F1 Team', engine: 'porsche', title: null, livery: AUTO });
  let want = LIVERY.autoLivery({ name: 'Porsche F1 Team', engine: 'porsche', title: null, follow: 'engine', brand: 'porsche' });
  assert.deepEqual(hex(pv.def.livery), hex(want.colors)); assert.equal(pv.def.livery.design, want.design); assert.equal(pv.form.livery.follow, 'engine');
  for (const s of prime) assert.equal(pv.visual.livery.slots[s], 'porsche', `no title partner: Porsche on ${s}`);
  assert.deepEqual(pv.visual.livery.partners, ['porsche']);
  // with a title partner: it keeps its positions, the maker takes the next set, the colours stay the maker's
  pv = G.previewTeam(st, { name: `Porsche ${t.name} F1 Team`, engine: 'porsche', title: t.brand, livery: AUTO });
  assert.deepEqual(hex(pv.def.livery), hex(want.colors));
  for (const s of ['sidepod', 'engineCover', 'rearWing', 'suitChest']) assert.equal(pv.visual.livery.slots[s], t.brand, `the title partner on ${s}`);
  for (const s of second) assert.equal(pv.visual.livery.slots[s], 'porsche', `Porsche on ${s}`);
  // named after the title partner: as before this update, in its colours
  pv = G.previewTeam(st, { name: `${t.name} Racing`, engine: 'porsche', title: t.brand, livery: AUTO });
  want = LIVERY.autoLivery({ name: `${t.name} Racing`, engine: 'porsche', title: t.brand, follow: 'title', brand: t.brand });
  assert.deepEqual(hex(pv.def.livery), hex(want.colors)); assert.equal(pv.form.livery.follow, 'title');
  assert.ok(!Object.values(pv.visual.livery.slots).includes('porsche'));
  // the founder can have the livery follow the other brand, or paint it
  pv = G.previewTeam(st, { name: `Porsche ${t.name} F1 Team`, engine: 'porsche', title: t.brand, livery: { mode: 'auto', follow: 'title' } });
  want = LIVERY.autoLivery({ name: `Porsche ${t.name} F1 Team`, engine: 'porsche', title: t.brand, follow: 'title', brand: null });
  assert.equal(pv.def.identity, 'porsche'); assert.deepEqual(hex(pv.def.livery), hex(want.colors));
  const own = { mode: 'own', design: G.teamEntryOptions(st).designs[0].id, colors: { base: '#102030', secondary: '#405060', accent: '#708090' }, finish: 'matte' };
  pv = G.previewTeam(st, { name: 'Porsche F1 Team', engine: 'porsche', title: null, livery: own });
  assert.equal(pv.ok, true); assert.equal(pv.def.identity, 'porsche'); assert.deepEqual(hex(pv.def.livery), ['#102030', '#405060', '#708090']);
  // a team with a name of its own is painted as before
  pv = G.previewTeam(st, { name: 'Apex Grand Prix', engine: 'porsche', title: t.brand, livery: AUTO });
  want = LIVERY.autoLivery({ name: 'Apex Grand Prix', engine: 'porsche', title: t.brand, follow: 'title' });
  assert.deepEqual(hex(pv.def.livery), hex(want.colors));
});

ok('the three letters: another team\'s stop the entry, a driver\'s only warn', () => {
  const st = fresh(); const c = customerRow(st); const t = titleFor(st, c.id); const form = { name: 'Apex Grand Prix', engine: c.id, title: t.brand, livery: AUTO };
  let pv = G.previewTeam(st, { ...form, code: 'FER' });
  assert.equal(pv.ok, false); assert.equal(pv.errors.code, 'FER would be read as Ferrari. Choose another code.');
  pv = G.previewTeam(st, { ...form, code: 'mcl' }); assert.match(pv.errors.code, /^MCL would be read as McLaren\./);
  pv = G.previewTeam(st, { ...form, code: 'NOR' });
  assert.equal(pv.ok, true, pv.reason); assert.equal(pv.warnings.code, 'NOR is also Lando Norris on the timing screen. Another code avoids a mix-up.'); assert.ok(pv.money, 'a warning does not hold the money plan back');
  pv = G.previewTeam(st, { ...form, code: 'APX' }); assert.equal(pv.ok, true); assert.deepEqual(pv.warnings, {});
  for (const x of [pv.errors, pv.warnings]) for (const s of Object.values(x)) assert.ok(!/[\u2014!]/.test(s));
});

// One entry from the form to the first race: what the preview said is what is booked, the maker is in Formula 1, the grid has 24 cars.
function enter(st, form, label, { toRace = true } = {}) {
  const season = G.teamEntry(st).season; const row = rows(st).find(r => r.id === form.engine); const works = row.kind === 'works';
  const cash = Object.fromEntries(S.teamIds(st).map(id => [id, S.cash(st, id)])); const before = G.serialize(st);
  const pv = G.previewTeam(st, form);
  assert.equal(pv.ok, true, `${label}: ${pv.reason}`); assert.equal(G.serialize(st), before, `${label}: the preview leaves the career alone`); assert.equal(teamById[ID], undefined);
  const r = G.foundTeam(st, form);
  assert.equal(r.ok, true, `${label}: ${r.reason}`); assert.deepEqual(r.money, pv.money, `${label}: the money shown is the money booked`);
  const t = st.teams[ID]; const def = st.customTeams[0]; const m = r.money; const eg = CAR.engineOf(st, ID);
  assert.equal(def.identity, pv.def.identity); assert.equal(teamById[ID], def);
  assert.equal(t.engine.supplier, form.engine, `${label}: the maker chosen`); assert.equal(!!t.engine.works, works);
  assert.equal(m.engineFee, works ? 0 : row.fee); assert.equal(m.worksFunding, works ? row.funding : 0); assert.equal(eg.fee, m.engineFee); assert.equal(eg.funding, m.worksFunding);
  assert.ok(works ? row.funding >= 50e6 : row.fee > 10e6, `${label}: the row's money`);
  assert.equal(m.openingCash, S.cash(st, ID)); assert.equal(m.titleFee, form.title ? t.sponsors.find(d => d.tier === 'title' && d.brand === form.title).value : 0);
  assert.equal(m.capped, Math.round(t.finance.plan.overheads + t.finance.plan.ops * st.calendar.length + t.finance.plan.dev)); assert.ok(m.capped < m.costCap && m.capped <= m.budget);
  // the owners hold back half of what the maker pays; the plan still covers the budget, and the note says so
  const cut = works ? Math.round(row.funding / 2 / 1e5) * 1e5 : 0;
  assert.equal(m.ownersLess, cut, `${label}: the owners put in half of the works funding less`); assert.equal(t.finance.plan.worksCut, cut || undefined); assert.equal(m.ownerFunding, t.finance.plan.funding);
  if (works) assert.ok(m.ownerFunding + m.worksFunding + m.prize + m.sponsors >= m.budget, `${label}: the first season is funded`);
  assert.match(m.note, /^The new team pays for everything from its own account\. Nothing is taken from [^.]+\./);
  if (works) assert.equal(m.note.endsWith(` ${eg.name} supplies the power unit at no charge and funds ${S.fmtMoney(row.funding)} a year, so the owners put in ${S.fmtMoney(cut)} less.`), true, `${label}: ${m.note}`);
  else assert.match(m.note, /Nothing is taken from [^.]+\.$/);
  for (const id of Object.keys(cash)) assert.equal(S.cash(st, id), cash[id], `${label}: ${id} pays nothing`);
  // the brand on the car
  const title = form.title ? t.sponsors.find(d => d.tier === 'title' && d.brand === form.title) : null;
  if (form.title) { assert.ok(title, `${label}: the title deal`); for (const s of ['sidepod', 'engineCover', 'rearWing']) assert.equal(t.livery.slots[s], form.title, `${label}: the title partner on ${s}`); }
  const maker = works && def.identity === engineById[form.engine].brand ? def.identity : null;
  const deal = t.sponsors.find(d => d.source === 'engine') || null;
  if (maker) {
    assert.ok(deal && deal.brand === maker && deal.value === 0 && deal.naming === true && deal.start === season && deal.end === t.engine.end, `${label}: the maker's agreement runs with the works deal and carries no money`);
    assert.equal(deal.tier, form.title ? 'principal' : 'title');
    const want = LIVERY.identitySlots(form.title ? 'second' : 'title');
    for (const s of want) assert.equal(t.livery.slots[s], maker, `${label}: ${maker} on ${s}`);
    assert.deepEqual(deal.slots, want); assert.deepEqual(slotsOf(st, maker).sort(), want.slice().sort(), `${label}: and nowhere else`);
  } else assert.equal(deal, null, `${label}: no agreement for a maker the team is not named after`);
  // every partner with a position in its deal has its logo placed, and no position is promised twice
  const seen = new Map();
  for (const d of t.sponsors) for (const s of d.slots || []) { assert.ok(!seen.has(s), `${label}: ${s} promised to ${seen.get(s)} and ${d.brand}`); seen.set(s, d.brand); assert.equal(t.livery.slots[s], d.brand, `${label}: ${d.brand} holds ${s}`); }
  assert.ok(!st.inbox.some(x => /wants its name on the team|joins as engine partner|takes naming rights/.test(x.title)), `${label}: no second headline for the maker`);
  assert.deepEqual(walk(st, 'state', []), [], `${label}: plain JSON`);
  roundTrip(st, `${label}, the day of the entry`);
  const meta = G.saveMeta(st);
  if (form.manage) { assert.equal(st.teamId, ID); assert.equal(meta.identity, def.identity || undefined); assert.equal(meta.custom, true); } else assert.equal(meta.identity, undefined);
  lines.push(`${label}: ${def.name} (${def.short}, ${def.code}), identity ${def.identity || 'none'}, engine ${eg.name} ${works ? `works, ${M(m.worksFunding)} a year` : `customer, ${M(m.engineFee)} a year`}, title ${form.title || 'none'}${title ? ` ${M(title.value)}` : ''}, owners ${M(m.ownerFunding)}, partners ${M(m.sponsors)}, budget ${M(m.budget)}, colours ${def.livery.base} ${def.livery.secondary} ${def.livery.accent} ${def.livery.design}, drivers ${G.lineup(st, ID).join(' and ')}`);
  if (!toRace) return { pv, r };
  // into the first season
  play(st, (x) => x.stop === 'weekend' && st.season === season);
  assert.equal(st.season, season); assert.equal(S.teamIds(st).length, 12);
  const e = st.engines[form.engine]; assert.equal(e.status, 'supplier', `${label}: ${form.engine} races in ${season}`);
  assert.ok(CAR.engineList(st).find(x => x.id === form.engine).teams.includes(ID));
  const grid = S.teamIds(st).flatMap(id => G.lineup(st, id)); assert.equal(new Set(grid).size, 24, `${label}: 24 drivers`);
  const res = {}; for (const s of G.weekend(st).sessions) { res[s.id] = G.simSession(st, s.id, { engine: 'fast' }); assert.equal(res[s.id].classification.length, 24, `${label}: ${s.id} with 24 cars`); }
  G.finishWeekend(st); readAll(st);
  assert.deepEqual(walk(st, 'state', []), [], `${label}: plain JSON after round 1`);
  for (const id of S.teamIds(st)) { const p = G.teamPerf(st, id); for (const k of ['pace', 'reliability', 'power']) assert.ok(Number.isFinite(p[k]) && p[k] > 30 && p[k] <= 100.5, `${label}: ${id} ${k} ${p[k]}`); }
  assert.equal(G.standings(st).constructors.length, 12); assert.equal(G.standings(st).drivers.filter(d => d.teamId === ID).length, 2);
  assert.equal(st.customTeams[0].identity, def.identity, `${label}: the identity is there after the turn of the year`);
  const inc = st.teams[ID].finance.season.income || {}; const cost = st.teams[ID].finance.season.costs || {};
  assert.equal(st.teams[ID].finance.plan.worksCut, cut || undefined, `${label}: the owners still hold their half back in ${season}`);
  if (works) { const k = (inc.engine || 0) / (row.funding / 12); assert.ok(k > 0.99 && Math.abs(k - Math.round(k)) < 0.01, `${label}: works funding is paid by the month (${M(inc.engine || 0)} so far)`); assert.ok(!(cost.engine > 0), `${label}: no supply fee`); }
  else { assert.ok(cost.engine > 0, `${label}: the supply fee is paid monthly`); assert.ok(!(inc.engine > 0)); }
  roundTrip(st, `${label}, after round 1 of ${season}`);
  const tb = G.standings(st).constructors.find(x => x.id === ID); const pace = G.teamPerf(st, ID).pace; const rank = S.teamIds(st).slice().sort((a, b) => G.teamPerf(st, b).pace - G.teamPerf(st, a).pace).indexOf(ID) + 1;
  const q = res.quali || Object.values(res).find(x => x.classification.some(c => c.q1 != null)); const qp = q ? G.lineup(st, ID).map(d => q.classification.findIndex(c => c.driverId === d || c.id === d) + 1) : [];
  lines.push(`  ${label}, ${st.date} after round 1 of ${season}: 24 cars, ${eg.name} ${e.status}, engine rating ${CAR.engineOf(st, ID).rating}, pace ${pace.toFixed(1)} (rank ${rank} of 12), qualified ${qp.join(' and ') || '?'}, P${tb.pos} ${tb.points} pts, cash ${M(S.cash(st, ID))}, engine income ${M(inc.engine || 0)}, engine cost ${M(cost.engine || 0)}`);
  return { pv, r };
}

ok('a works team entered in pre-season, named after its maker, run by the founder', () => {
  const st = fresh();
  enter(st, { name: 'Toyota Gazoo Racing', short: 'Toyota', code: 'TGR', engine: 'toyota', title: null, identity: 'toyota', livery: AUTO, manage: true }, 'pre-season 2026, Toyota works, no title partner');
});
ok('a works team with a name of its own carries no maker badge, and a customer named after its title partner is as before', () => {
  let st = fresh();
  enter(st, { name: 'Apex Grand Prix', engine: 'bmw', title: null, livery: AUTO, manage: false }, 'pre-season 2026, BMW works, own name', { toRace: false });
  assert.equal(st.customTeams[0].identity, null);
  st = fresh(); const c = customerRow(st); const t = titleFor(st, c.id);
  enter(st, { name: `${t.name} Racing`, engine: c.id, title: t.brand, livery: AUTO, manage: false }, `pre-season 2026, ${c.name} customer named after ${t.name}`, { toRace: false });
  assert.equal(st.customTeams[0].identity, t.brand);
});

ok('the identity goes when the brand has left the team', () => {
  const st = fresh(); const c = customerRow(st); const t = titleFor(st, c.id);
  enter(st, { name: `${t.name} Racing`, engine: c.id, title: t.brand, livery: AUTO, manage: false }, 'upkeep', { toRace: false }); lines.pop();
  const d = st.teams[ID].sponsors.find(x => x.tier === 'title'); d.end = st.season; d.leaving = true;          // the partner does not renew
  play(st, (x) => x.stop === 'newSeason'); assert.equal(st.customTeams[0].identity, t.brand, 'still there in its last season');
  G.startNextSeason(st);
  assert.equal(st.customTeams[0].identity, null, 'gone with the partner'); assert.equal(teamById[ID].identity, null);
  roundTrip(st, 'after the identity was dropped');
});

ok('the team colour of a brand avoids the colours of this career\'s grid', () => {
  const st = fresh(); const gap = (c, id) => LIVERY.colourGap(c, st.teams[id].color || teamById[id].color);
  const form = { name: 'Porsche F1 Team', engine: 'porsche', title: null, identity: 'porsche', livery: AUTO, manage: true };
  const a = G.previewTeam(st, form); assert.equal(a.ok, true, a.reason);
  for (const id of S.teamIds(st)) assert.ok(gap(a.def.color, id) >= LIVERY.COLOUR_CLEAR, `${a.def.color} is clear of ${id}`);
  // a team of this career that carries a gold look: the crest's gold is no longer free, so the colour is not the gold
  st.teams.alpine.color = '#C8A064';
  const b = G.previewTeam(st, form); assert.equal(b.ok, true, b.reason);
  assert.notEqual(b.def.color, a.def.color); assert.ok(gap(b.def.color, 'alpine') >= LIVERY.COLOUR_CLEAR, `${b.def.color} is clear of the gold Alpine`);
  assert.deepEqual(b.def.livery.colors, a.def.livery.colors, 'the paint is the same either way');
  lines.push(`team colour of Porsche F1 Team: ${a.def.color} on the 2026 grid, ${b.def.color} beside a gold Alpine`);
});

ok('the owners hold back half of the works funding, and pay their full share again when the maker stops paying', () => {
  for (const manage of [true, false]) {
    // the same entry as a customer and as a works team: the same budget, the owners' part smaller by the cut
    let st = fresh(); const w = worksRow(st, 'porsche'); const cut = Math.round(w.funding / 2 / 1e5) * 1e5;
    const pv = G.previewTeam(st, { name: 'Porsche F1 Team', engine: 'porsche', title: null, livery: AUTO, manage });
    assert.equal(pv.ok, true, pv.reason); assert.equal(pv.money.ownersLess, cut); assert.equal(pv.money.worksFunding, w.funding);
    const c = customerRow(st); const t = titleFor(st, c.id);
    const pc = G.previewTeam(st, { name: 'Apex Grand Prix', engine: c.id, title: t.brand, livery: AUTO, manage });
    assert.equal(pc.ok, true, pc.reason); assert.equal(pc.money.ownersLess, 0); assert.equal(pc.money.budget, pv.money.budget, 'one budget for a new team, whoever pays');
    enter(st, { name: 'Porsche F1 Team', engine: 'porsche', title: null, livery: AUTO, manage }, 'the cut', { toRace: false }); lines.pop();
    const first = st.teams[ID].finance.plan; assert.equal(first.worksCut, cut);
    play(st, (x) => x.stop === 'newSeason');
    const text = G.serialize(st);
    const a = G.deserialize(text); G.startNextSeason(a); const pa = a.teams[ID].finance.plan;
    assert.ok(pa.worksCut >= cut && pa.worksCut <= cut * 1.1, `the cut stays while ${w.name} pays (${M(pa.worksCut)})`);
    const b = G.deserialize(text); b.teams[ID].engine.funding = 0; G.startNextSeason(b); const pb = b.teams[ID].finance.plan;    // the maker's money ends
    assert.equal(pb.worksCut, undefined, 'no cut without the money'); assert.equal(pb.budget, pa.budget, 'the budget is the same either way');
    assert.ok(pa.funding > 0, 'the owners still pay in'); assert.ok(Math.abs(pb.funding - pa.funding - pa.worksCut) <= 2e5, `the owners pay ${M(pb.funding)} again, ${M(pa.funding)} beside the maker`);
    roundTrip(b, 'after the cut ended'); G.bindTeams(st);
    lines.push(`owners and a works maker (${manage ? 'player' : 'rival'}): Porsche funds ${M(w.funding)}, owners ${M(pv.money.ownerFunding)} at the entry (cut ${M(cut)}), next season ${M(pa.funding)} with the maker and ${M(pb.funding)} without`);
  }
});

if (!existsSync(SAVE)) skip('three entries on the career in ' + SAVE, 'the file is not on this machine');
else ok('three entries on the career in ' + SAVE + ', each played into its first season', () => {
  const text = readFileSync(SAVE, 'utf8'); const raw = JSON.parse(text); const body = raw.state ? JSON.stringify(raw.state) : text;
  const load = () => { const st = G.deserialize(body); G.bindTeams(st); return st; };
  {
    const st = load(); const a = G.serialize(st); assert.equal(G.serialize(G.deserialize(a)), a, 'the save loads the same twice'); G.bindTeams(st);
    const can = G.teamEntry(st); assert.equal(can.ok, true, can.reason);
    const list = rows(st); lines.push(`${SAVE}: ${st.date}, ${st.phase}, ${st.teamId}, entry for ${can.season}; engines ${list.map(r => `${r.name} ${r.rating}${r.projected ? ` (${r.projected.rating.lo} to ${r.projected.rating.hi})` : ''} ${r.ok ? r.kind + (r.tag ? ', ' + r.tag : '') : 'blocked'}`).join('; ')}`);
    assert.ok(list.every(r => r.ok), 'every maker can be chosen in this career');
    const gm = list.find(r => r.id === 'gm'); assert.ok(gm.kind === 'customer' && gm.fee > 0, 'General Motors sells to a customer from its first season');
  }
  let st = load();
  enter(st, { name: 'Porsche F1 Team', short: 'Porsche', code: 'POR', engine: 'porsche', title: null, identity: 'porsche', livery: AUTO, manage: true }, 'Porsche works team, no title partner, run by the player');
  st = load(); const t = titleFor(st, 'toyota');
  const idea = G.teamEntryOptions(st, { engine: 'toyota', title: t.brand }).ideas.find(i => i.from === 'both');
  enter(st, { name: idea.name, short: idea.short, code: idea.code, engine: 'toyota', title: t.brand, identity: idea.brand, livery: AUTO, manage: false }, `Toyota works team with ${t.name} as title partner, run by the game`);
  st = load(); const mt = titleFor(st, 'mercedes');
  const mi = G.teamEntryOptions(st, { engine: 'mercedes', title: mt.brand }).ideas.find(i => i.from === 'title');
  enter(st, { name: mi.name, short: mi.short, code: mi.code, engine: 'mercedes', title: mt.brand, identity: mi.brand, livery: AUTO, manage: true }, `Mercedes customer team named after ${mt.name}, run by the player`);
});

console.log('\nThe entries in these runs:');
for (const l of lines) console.log('  ' + l);
console.log(`\n${n} tests passed${skipped ? `, ${skipped} skipped` : ''}`);
