// Commercial department, update 11 (fm_commercial_dept): something to sell at every renewal. The partner board has a headline row
// and a standard row with a price each, sixteen new positions, a renewal that starts from what the partner pays today and keeps its
// level, limits per level that the player can see, and a migration that moves nothing the player placed.
// Run: NODE_PATH=/home/user/node_modules node tests/fm_commercial_dept-u11.mjs      (about a minute)
// The careers in dev/fixtures/fm_commercial_dept-u*.json are copies of real saves from the released game. dev/ does not ship; a
// part that needs one says so and is skipped when the file is not there.
import fs from 'node:fs';
import { G, C, ok, done, newGame, run } from './fm_commercial_dept-helpers.mjs';
import * as LS from '../js/livery-slots.js';
import * as MK from '../js/mgr/commercial/market.js';

const $ = (n) => `$${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)}M`;
const section = (t) => console.log(`\n${t}`);
const FX = new URL('../dev/fixtures/', import.meta.url);
const rawOf = (name) => { try { return fs.readFileSync(new URL(`fm_commercial_dept-${name}.json`, FX), 'utf8'); } catch (e) { return null; } };
const clone = (s) => G.deserialize(G.serialize(s));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NEW = LS.SLOT_IDS_U11.filter(id => C.slotById[id].cls !== 'board');           // the positions added in this update
const OLD = C.SLOT_IDS.filter(id => !LS.SLOT_IDS_U11.includes(id) && !LS.SLOT_IDS_U16.includes(id) && !LS.SLOT_IDS_U17.includes(id));                // everything the released build knew
const noBoard = (d) => { const { board, ...rest } = d; return rest; };
/** Deals of the player's team that run out this season and have no successor signed. */
const ending = (s) => s.teams[s.teamId].sponsors.filter(d => !d.owner && !d.leaving && d.end === s.season && !s.teams[s.teamId].sponsors.some(x => x.brand === d.brand && x.start > d.end));
/** True when a position is free for the brand to be promised: empty, its own, or carried by a partner that leaves. */
const freeFor = (s, brand, id) => { const m = C.slotMap(s, s.teamId)[id]; return !m.brand || m.brand === brand || m.leaving; };

section('The tables');
{
  ok(C.TIER_CAPACITY.title === 1 && C.TIER_CAPACITY.principal === 10 && C.TIER_CAPACITY.partner === 40 && C.TIER_CAPACITY.supplier === 24, 'capacities: 1 title, 10 principal, 40 official, 24 suppliers');
  ok(C.BOARD.top.places === 8 && C.BOARD.row.places === 52 && C.BOARD.top.price === 0.40 && C.BOARD.row.price === 0.25 && same(C.BOARD_ROWS, ['top', 'row'])
    && LS.BOARD_PLACES.boardTop === C.BOARD.top.places && LS.BOARD_PLACES.boardRow === C.BOARD.row.places, 'the partner board: 8 headline places at 40 percent, 52 standard places at 25 percent, as the drawing has them');
  ok(C.visPrice('associate', 'top') === 0.40 && C.visPrice('associate', 'row') === 0.25 && C.visPrice('car') === 1 && C.visPrice('wear') === 0.75 && C.visPrice('paddock') === 0.5
    && Math.abs(C.visPrice('car', 'top') - 1.03) < 1e-9 && Math.abs(C.visPrice('car', 'row') - 1.01) < 1e-9, 'price points: car 100, wear 75, garage 50, headline row 40, standard row 25; a row on top of a position adds 3 or 1 percent');
  ok(NEW.length === 16 && OLD.length === 73 && NEW.every(id => C.slotById[id] && C.slotVis(id) && C.SLOT_GROUPS.some(g => g.id === C.slotGroup(id))),
    `sixteen new positions, each in a group and a class: ${NEW.map(id => C.slotById[id].label).join(', ')}`);
  ok(same(C.SLOT_GROUPS.map(g => g.id), ['car', 'helmet', 'suit', 'teamwear', 'garage', 'pitwall', 'paddock']) && ['garage', 'pitwall', 'paddock'].every(g => C.SLOT_GROUPS.find(x => x.id === g).vis === 'paddock'),
    'seven groups: the garage, the pit wall and the paddock are groups of their own, all in the garage and paddock class');
  ok(C.KEEP_MAX === 1.15, 'a better package lifts a renewal by 15 percent at most through the keep rule');
}

section('Day one');
{
  const HEAD = { mclaren: 303.8, ferrari: 328.0, redbull: 236.5, mercedes: 336.0, astonmartin: 199.0, williams: 148.1, audi: 161.6, alpine: 94.6, haas: 61.3, racingbulls: 93.5, cadillac: 66.3 };
  const s = newGame({ teamId: 'williams', seed: 11 });
  const rows = Object.keys(HEAD).map(id => ({ id, now: C.sponsorIncome(s, id) / 1e6, was: HEAD[id] }));
  const worst = rows.reduce((a, r) => Math.max(a, Math.abs(r.now / r.was - 1)), 0);
  ok(rows.every(r => Math.abs(r.now / r.was - 1) <= 0.03), `partner income per team within 3 percent of the released build (largest difference ${(worst * 100).toFixed(2)} percent): ${rows.map(r => `${r.id} ${r.now.toFixed(1)}`).join(', ')}`);
  ok(s.commercial.rev === 8, 'a new career is at revision 8');
  const ids = Object.keys(s.teams);
  ok(ids.every(t => LS.SLOT_IDS_U11.every(id => !s.teams[t].livery.slots[id])), 'no team starts with a logo on a new position: they are there to be sold');
  let bad = [];
  for (const t of ids) {
    const r = C.boardRows(s, t); const names = [...r.top, ...r.row].map(x => x.brand);
    if (new Set(names).size !== names.length) bad.push(`${t} repeats a name`);
    if (r.top.length > 8 || r.row.length > 52) bad.push(`${t} overfull`);
    if (names.some(b => C.restriction(b) === 'nicotine')) bad.push(`${t} lists a nicotine brand`);
    for (const d of s.teams[t].sponsors) if (!d.owner && C.isAssociate(d) && C.isActive(d, s.season)) {
      const row = C.boardOf(d);
      if (C.restriction(d.brand) === 'nicotine' ? row : row !== 'row') bad.push(`${t} ${d.brand} row ${row}`);
      else if (row && !names.includes(d.brand)) bad.push(`${t} ${d.brand} paid and not shown`);
    }
    if (r.top.some(x => x.paid && C.boardOf(C.dealOf(s, t, x.brand, s.season)) !== 'top')) bad.push(`${t} marks a spare place as paid`);
  }
  ok(!bad.length, `every team: partners without a position are in the standard row, each name once, nicotine brands on no board${bad.length ? ' (' + bad.slice(0, 4).join('; ') + ')' : ''}`);
  const lim = C.levelLimits(s, s.teamId, s.season);
  ok(same(lim.map(l => l.id), ['title', 'principal', 'partner', 'supplier', 'boardTop', 'boardRow']) && lim.every(l => l.taken <= l.limit && l.open === Math.max(0, l.limit - l.taken) && l.label),
    `limits by level: ${lim.map(l => `${l.label} ${l.taken} of ${l.limit}`).join(', ')}`);
  ok(same(clone(s), s) && G.serialize(clone(s)) === G.serialize(s), 'a career saved by this build loads unchanged');
}

section('Limits per level');
{
  const s = newGame({ teamId: 'astonmartin', seed: 5 }); const me = s.teamId;
  ok(C.levelLimit(s, me, 'principal', 3) === 10 && C.levelLimit(s, me, 'principal', 9) === 10 && C.levelLimit(s, me, 'principal', 10) === 11 && C.levelLimit(s, me, 'principal', 13) === 14,
    'the player: 10 principal partners, or one more than are signed when that is higher');
  ok(C.levelLimit(s, 'ferrari', 'principal', 12) === 10 && C.levelLimit(s, me, 'partner', 45) === 40 && C.levelLimit(s, me, 'supplier', 30) === 24, 'rival teams stay at 10, and the other levels do not grow');
  // fill the principal level by hand: official partners with a position step up
  const promo = s.teams[me].sponsors.filter(d => !d.owner && d.tier === 'partner' && !C.isAssociate(d) && C.isActive(d, s.season));
  let i = 0; while (C.levelTaken(s, me, 'principal', s.season) < 12 && i < promo.length) promo[i++].tier = 'principal';
  const n = C.levelTaken(s, me, 'principal', s.season);
  const p = C.levelLimits(s, me, s.season).find(l => l.id === 'principal');
  ok(n >= 10 && p.taken === n && p.limit === n + 1 && p.open === 1 && /One more place/.test(p.why || ''), `with ${n} principal partners signed the limit is ${p.limit}: one more place is open, and the screen is told why`);
  // a principal that renews keeps its level whatever the count
  const d = s.teams[me].sponsors.filter(x => !x.owner && x.tier === 'principal' && !x.naming && x.source !== 'engine').sort((a, b) => a.end - b.end)[0];
  d.end = s.season;
  const own = C.levelLimits(s, me, s.season + 1, { brandId: d.brand, renewal: C.renewalCtx(s, d) }).find(l => l.id === 'principal');
  ok(own.own && own.open >= 1 && /does not count/.test(own.why), `${C.brandName(d.brand)} renews as a principal partner: its own level is always open to it`);
  const t = C.openTalks(s, d.brand);
  ok(t.status === 'open' && t.kind === 'renewal' && t.ask.tier === 'principal' && !C.assess(s, t, t.ask).issues.length, `its renewal opens at principal level (${$(t.ask.value)} a year, ${t.ask.slots.map(x => C.slotById[x].label).join(', ')}) with nothing in the way`);
  const a = C.assess(s, t, t.ask);
  ok(Array.isArray(a.limits) && a.limits.find(l => l.id === 'principal').own && a.choices.length >= 1 && a.choices.some(c => c.current), 'the term sheet gets the limits and the choices with the read of the offer');
  const r = C.propose(s, t, t.ask);
  ok(r.status === 'accepted' && !!C.sign(s, t), 'proposed unchanged, the brand signs');
}

section('What a renewal is worth: the keep rule');
{
  const s = newGame({ teamId: 'astonmartin', seed: 5 }); const me = s.teamId;
  const pos = s.teams[me].sponsors.find(d => !d.owner && d.tier === 'partner' && !C.isAssociate(d) && d.source !== 'engine' && C.slotsOf(s, me, d.brand).length);
  const asc = s.teams[me].sponsors.find(d => !d.owner && C.isAssociate(d) && C.boardOf(d) === 'row');
  for (const d of [pos, asc]) d.end = s.season;
  const val = (d, o, sat) => { d.satisfaction = sat; const rc = C.renewalCtx(s, d); return MK.valuation(s, me, d.brand, C.cleanOffer(s, o, d.brand), { renewal: rc }); };
  const base = (d) => ({ tier: d.tier, years: MK.valuation(s, me, d.brand, C.cleanOffer(s, { tier: d.tier, years: 2, slots: [], start: s.season + 1 }, d.brand)).pref, start: s.season + 1, value: d.value, slots: C.slotsOf(s, me, d.brand), board: C.boardOf(d) });
  const model0 = (d, x) => { const rc = { ...C.renewalCtx(s, d), value: 0 }; return MK.valuation(s, me, d.brand, C.cleanOffer(s, x, d.brand), { renewal: rc }).total; };
  for (const d of [pos, asc]) {
    const o = base(d); const fee = C.feeIn(d, d.end);
    const hi = val(d, o, 100), mid = val(d, o, 55), lo = val(d, o, 20);
    // update 16: a satisfied partner (55 and above) keeps all of its fee, a delighted one adds up to 6 percent, an unhappy one keeps 70 percent
    ok(hi.keep && Math.abs(hi.keep.share - C.moodShare(100)) < 1e-9 && hi.keep.share > 1 && hi.keep.share <= 1.06 + 1e-9 && Math.abs(lo.keep.share - 0.7) < 1e-9 && Math.abs(mid.keep.share - 1) < 1e-9
      && Math.abs(C.moodShare(40) - (0.7 + 0.3 * (40 - 30) / 25)) < 1e-9,
      `${C.brandName(d.brand)} (${$(fee)} today): the share of the fee it keeps runs from 70 percent when unhappy to all of it when satisfied (${Math.round(mid.keep.share * 100)} percent at 55, ${Math.round(hi.keep.share * 100)} at 100)`);
    const lift = hi.keep.growth * hi.keep.form;                      // the market and the team have moved since the fee was set
    ok(lift >= 1 && hi.total >= fee * 0.999 && hi.total <= Math.max(model0(d, o), fee * lift * hi.keep.share * C.KEEP_MAX) + 1 && lo.total >= fee * 0.7 * 0.999 && lo.total <= hi.total && mid.total >= fee * 0.999,
      `the same package at the same level: ${$(lo.total)} unhappy, ${$(mid.total)} satisfied, ${$(hi.total)} delighted (market and form since the fee was set: ${lift.toFixed(3)})`);
  }
  // a better package lifts the fee, by 15 percent at most through this path
  const o = base(asc); const fee = C.feeIn(asc, asc.end);
  const row = val(asc, o, 80), top = val(asc, { ...o, board: 'top' }, 80);
  const free = C.cleanSlots(s, me, asc.brand, asc.tier, s.season + 1, s.season + o.years);
  const car = free.find(id => C.slotVis(id) === 'car'); const withCar = car ? val(asc, { ...o, slots: [car], board: null }, 80) : null;
  ok(top.total > row.total && top.keep.cls <= C.KEEP_MAX + 1e-9, `the headline row is worth more to ${C.brandName(asc.brand)} than the standard row: ${$(row.total)} to ${$(top.total)}`);
  const model = (x) => { const rc = { ...C.renewalCtx(s, asc), value: 0 }; return MK.valuation(s, me, asc.brand, C.cleanOffer(s, x, asc.brand), { renewal: rc }).total; };
  ok([{ ...o, board: 'top' }, car ? { ...o, slots: [car], board: null } : null].filter(Boolean).every(x => { const v = val(asc, x, 100); return v.total <= Math.max(model(x), fee * v.keep.growth * v.keep.form * v.keep.share * C.KEEP_MAX) + 1; }),
    `no package pays more than the larger of what it is worth on its own and 115 percent of what the same package would pay${withCar ? ` (${C.slotById[car].label}: ${$(withCar.total)})` : ''}`);
  // nothing to farm: a worse package never pays more than a better one
  const down = val(pos, { ...base(pos), slots: [], board: 'row' }, 80), keep = val(pos, base(pos), 80);
  ok(down.total < keep.total, `giving up its position costs ${C.brandName(pos.brand)} fee: ${$(keep.total)} with it, ${$(down.total)} in the standard row`);
}

section('Selling the partner board');
{
  const s = newGame({ teamId: 'astonmartin', seed: 5 }); const me = s.teamId;
  const asc = s.teams[me].sponsors.filter(d => !d.owner && C.isAssociate(d) && C.boardOf(d) === 'row').sort((a, b) => b.value - a.value)[0];
  asc.end = s.season; asc.satisfaction = 70;
  const before = C.boardFree(s, me, s.season + 1);
  const t = C.openTalks(s, asc.brand);
  const a = C.assess(s, t, t.ask);
  const top = a.choices.find(c => c.kind === 'top'), rowC = a.choices.find(c => c.kind === 'row');
  ok(t.status === 'open' && top && top.free && rowC && rowC.current && rowC.had && top.band[1] > rowC.band[1] && a.choices.some(c => c.kind === 'slot' && c.free),
    `${C.brandName(asc.brand)} renews (${$(C.feeIn(asc, asc.end))} today): it opens at ${$(t.ask.value)} for the standard row, and the headline row (up to ${$(top.band[1])}) and a position nobody holds are on the sheet`);
  ok(t.ask.slots.every(id => freeFor(s, asc.brand, id)), 'its opening terms ask for nothing another partner has');
  const o = { ...t.ask, slots: [], board: 'top' }; const r0 = C.assess(s, t, o);
  o.value = Math.floor(t.ask.value * r0.band[0] / a.band[0] / 1e4) * 1e4;
  ok(!r0.issues.length && r0.board === 'top' && Math.abs(r0.price - 0.40) < 1e-9 && o.value > t.ask.value, `the headline row on the sheet: price point 40 percent, the fee at the same place against the estimate is ${$(o.value)}`);
  const r = C.propose(s, t, o); const deal = r.status === 'accepted' ? C.sign(s, t) : null;
  ok(deal && deal.board === 'top' && C.boardOf(deal) === 'top' && deal.value === o.value && !(deal.slots || []).length, `proposed and signed: ${C.brandName(asc.brand)} pays ${$(deal ? deal.value : 0)} a year for a headline place from ${deal ? deal.start : '?'}`);
  const after = C.boardFree(s, me, s.season + 1);
  ok(after.top === before.top - 1 && after.row === before.row, `one headline place fewer is free in ${s.season + 1} (${after.top} of 8), and the standard row is as it was (${after.row} of 52 free)`);
  ok(Math.abs(C.servicingRate(deal) - C.BOARD.top.servicing) < 1e-9 && Math.abs(C.pricePoint(deal) - 0.40) < 1e-9, 'a headline place costs 1.5 percent of the fee to look after');
  // the headline row sells out at eight
  const q = clone(s); let sold = 0;
  for (const d of q.teams[me].sponsors) if (!d.owner && C.isAssociate(d) && C.isActive(d, q.season + 1) && C.boardOf(d) === 'row' && C.boardFree(q, me, q.season + 1).top > 0) { d.board = 'top'; sold++; }
  for (const d of q.teams[me].sponsors) if (!d.owner && !C.isAssociate(d) && !d.board && C.isActive(d, q.season + 1) && C.restriction(d.brand) !== 'nicotine' && C.tierRank(d.tier) >= 1 && d.tier !== 'title' && C.boardFree(q, me, q.season + 1).top > 0) { d.board = 'top'; sold++; }
  const full = C.boardFree(q, me, q.season + 1).top === 0;
  const other = q.teams[me].sponsors.find(d => !d.owner && d.brand !== asc.brand && C.isAssociate(d) && C.boardOf(d) === 'row' && d.end >= q.season);
  if (full && other) {
    other.end = q.season; const t2 = C.openTalks(q, other.brand); const a2 = C.assess(q, t2, { ...t2.ask, slots: [], board: 'top' });
    const c2 = C.assess(q, t2, t2.ask).choices.find(c => c.kind === 'top');
    ok(a2.issues.length > 0 && c2 && !c2.free && c2.why, `with all 8 headline places sold the row is closed to ${C.brandName(other.brand)}: ${a2.issues[0]}`);
  } else ok(full, `the headline row can be filled (${sold} sold by hand)`);
  const rows = C.boardRows(q, me);
  ok(rows.top.length <= 8 && rows.row.length <= 52 && new Set([...rows.top, ...rows.row].map(x => x.brand)).size === rows.top.length + rows.row.length, 'the board never shows more than 8 and 52 names, each once');
}

section('The careers in the user\'s hands');
const SAVES = ['u11-user', 'u10-user', 'u10-alpine-2027', 'u10-alpine-off', 'u9-user', 'u6-user'];
for (const name of SAVES) {
  const raw = rawOf(name);
  if (!raw) { console.log(`  skip ${name}: dev/fixtures is not here`); continue; }
  const was = JSON.parse(raw); const w = was.state || was; const me = w.teamId;
  const s = G.deserialize(raw);
  ok(s.commercial.rev === 8, `${name}: loads at revision 8 (${s.date}, ${me})`);
  // nothing placed moves, at any team
  let moved = [];
  for (const t of Object.keys(w.teams)) {
    const a = (w.teams[t].livery || {}).slots || {}, b = s.teams[t].livery.slots;
    for (const id of OLD) if (C.slotById[id].cls !== 'board' && id in a && (a[id] || null) !== (b[id] || null)) moved.push(`${t} ${id}: ${a[id]} to ${b[id]}`);
    for (const id of NEW) if (b[id] && !(a[id] === b[id])) moved.push(`${t} ${id} filled with ${b[id]}`);
  }
  ok(!moved.length, `${name}: no logo moved at any team, and the new positions are empty${moved.length ? ' (' + moved.slice(0, 4).join('; ') + ')' : ''}`);
  const dealsWas = w.teams[me].sponsors, dealsNow = s.teams[me].sponsors;
  // a save of the released build (revision 6) keeps every field of every deal; an older one went through the earlier migrations too, which keep fee, level and term
  const rev = (w.commercial || {}).rev || 0; const terms = (d) => [d.id, d.brand, d.tier, d.value, d.start, d.end, !!d.naming];
  ok(dealsWas.length === dealsNow.length && dealsWas.every((d, i) => (rev >= 6 ? same(noBoard({ ...d }), noBoard({ ...dealsNow[i] })) : same(terms(d), terms(dealsNow[i])))),
    `${name}: the ${dealsNow.length} deals of the team are as they were (saved at revision ${rev}: ${rev >= 6 ? 'every field' : 'brand, level, fee and term'})`);
  ok(s.teams[me].finance.cash === w.teams[me].finance.cash && s.date === w.date && s.phase === w.phase, `${name}: cash, date and phase untouched`);
  const again = G.serialize(G.deserialize(G.serialize(s)));
  ok(again === G.serialize(s), `${name}: saved by this build and loaded again, it is unchanged`);
  const note = JSON.stringify(s.inbox || s.messages || s);
  ok(!/Gucci Alpine Formula One Team/.test(note) && !/owed a position/.test(note), `${name}: no note names a team that never raced, and none says a partner is owed a position`);
  // Hamilton's own helmet partner
  const ham = Object.keys(s.teams).find(t => (s.teams[t].drivers || []).includes('hamilton'));
  if (ham) {
    const marks = C.personalMarks(s, ham).filter(m => m.driver === 'hamilton');
    const pv = (C.teamVisual(s, ham).livery.personal || {}).hamilton || {};
    ok(marks.some(m => m.brand === 'perplexity' && m.slot === 'helmetTop') && pv.helmetTop === 'perplexity', `${name}: Hamilton's helmet crown is Perplexity, on the list of marks and on the helmet that is drawn`);
  }
  // every renewal has something sensible to ask for
  const out = [];
  let bad = [];
  for (const d of ending(s)) {
    const c = clone(s); const t = C.openTalks(c, d.brand); const fee = C.feeIn(d, d.end);
    if (t.status !== 'open') { out.push(`${C.brandName(d.brand)} ${t.status}`); continue; }
    const a = C.assess(c, t, t.ask);
    const taken = t.ask.slots.filter(id => !freeFor(c, d.brand, id));
    if (taken.length) bad.push(`${d.brand} asks for ${taken.join(',')}`);
    if (a.issues.length) bad.push(`${d.brand}: ${a.issues[0]}`);
    if (C.tierRank(t.ask.tier) > C.tierRank(d.tier) && C.tierRank(a.maxTier) <= C.tierRank(d.tier)) bad.push(`${d.brand} drops to ${t.ask.tier}`);
    if (!a.choices.some(c2 => c2.current)) bad.push(`${d.brand}: no current choice`);
    if (!a.choices.some(c2 => c2.free && !c2.current)) bad.push(`${d.brand}: nothing else to offer`);
    // through the keep rule a renewal never pays more than 115 percent of today: above that only what the package is worth on its own counts
    const own = MK.valuation(c, me, d.brand, t.ask, { renewal: { ...C.renewalCtx(c, d), value: 0 } }).total;
    if (t.ask.value > Math.max(own, fee * C.KEEP_MAX) + 1) bad.push(`${d.brand} opens above its limit`);
    out.push(`${C.brandName(d.brand)} ${$(fee)} > ${$(t.ask.value)} ${t.ask.tier}${t.ask.slots.length ? ' ' + t.ask.slots.join('+') : ''}${t.ask.board ? ' board ' + t.ask.board : ''}`);
  }
  ok(!bad.length, `${name}: ${out.length} renewals. Each keeps its level, asks for nothing another partner has, and has another choice on the sheet${bad.length ? ' (' + bad.slice(0, 5).join('; ') + ')' : ''}`);
  if (out.length) console.log('       ' + out.join('\n       '));
  const lim = C.levelLimits(s, me, s.season);
  ok(lim.every(l => l.taken <= l.limit), `${name}: within every limit (${lim.map(l => `${l.taken}/${l.limit}`).join(' ')})`);
  const op = C.openPositions(s, me, { market: false });
  const named = Object.values(op.slots).filter(r => r.action === 'place');
  ok(new Set(named.map(r => r.place[0])).size === named.length && op.areas.filter(a => a.place).length <= named.length && op.board && op.board.top.places === 8 && op.board.row.places === 52,
    `${name}: a partner that waits is put forward for one position, not for every open one (${named.map(r => `${r.place[0]} on ${r.id}`).join(', ') || 'nobody waits'})`);
}

section('The open renewal talk in the user\'s career');
{
  const raw = rawOf('u11-user');
  if (!raw) console.log('  skip: dev/fixtures is not here');
  else {
    const w = JSON.parse(raw); const was = (w.state || w).commercial.talks.maaden;
    const s = G.deserialize(raw); const me = s.teamId; const t = C.talksWith(s, 'maaden'); const d = C.dealOf(s, me, 'maaden', s.season);
    ok(was && was.ask.tier === 'partner' && was.ask.slots.includes('airbox') && was.last === null && was.round === 0, `as saved: Ma'aden asked to become an official partner at ${$(was.ask.value)} on the airbox, which CoreWeave holds`);
    ok(t && t.status === 'open' && t.id === was.id && t.opened === was.opened && t.round === 0 && t.max === was.max && t.dealId === was.dealId, 'on load the talk is the same talk: same id, same day, no proposal used');
    ok(t.ask.tier === 'principal' && !t.ask.slots.includes('airbox') && t.ask.slots.length && t.ask.slots.every(id => freeFor(s, 'maaden', id)) && t.ask.start === s.season + 1,
      `its ask is now at principal level, for ${t.ask.slots.map(id => C.slotById[id].label).join(', ')} from ${t.ask.start}: nothing another partner has`);
    const fee = C.feeIn(d, d.end);
    ok(t.ask.value >= fee * 0.6 && t.ask.value <= fee * C.KEEP_MAX && t.ask.value > was.ask.value * 2, `the fee starts from what it pays: ${$(t.ask.value)} a year against ${$(fee)} today (the old ask was ${$(was.ask.value)})`);
    ok(!C.assess(s, t, t.ask).issues.length && s.teams[me].livery.slots.airbox === 'coreweave', 'the ask can be proposed as it stands, and CoreWeave keeps the airbox');
    ok(t.log.length === 1 && /principal/.test(t.log[0].text) && !/—|!/.test(t.log[0].text), `the record of the talk says so: ${t.log[0].text}`);
    // a talk where the player has already answered stays as it is
    const w2 = JSON.parse(raw); const st2 = w2.state || w2; const tk = st2.commercial.talks.maaden;
    tk.last = { ...tk.ask, value: 6e6 }; tk.round = 1; tk.counter = { ...tk.ask, value: 5.6e6 };
    tk.log.push({ round: 1, by: 'team', value: 6e6, text: 'The team proposes $6M a year.' }, { round: 1, by: 'brand', value: 5.6e6, text: 'Ma\'aden counters at $5.6M a year.' });
    const s2 = G.deserialize(JSON.stringify(w2)); const t2 = C.talksWith(s2, 'maaden');
    const strip = (o) => (o ? noBoard(o) : o);
    ok(t2.round === 1 && same(strip(t2.ask), strip(tk.ask)) && same(strip(t2.last), strip(tk.last)) && same(strip(t2.counter), strip(tk.counter)) && t2.log.length === 3, 'a talk the player has already answered is left as it stands');
    const own = C.slotsOf(s2, s2.teamId, 'maaden');
    const next = { ...t2.counter, tier: 'principal', slots: own.slice(0, 1), board: 'top', value: 12e6 };
    const a2 = C.assess(s2, t2, next);
    ok(!a2.issues.length && a2.choices.some(c => c.kind === 'slot' && c.free) && a2.limits.find(l => l.id === 'principal').own, 'and the next proposal in it can use the new choices: its own level, its own position, a board row, a new position');
  }
}

section('A season on');
{
  const s = newGame({ teamId: 'williams', seed: 11 });
  run(s, x => x.season >= 2027 && x.phase !== 'offseason', { auto: true });
  let bad = [];
  for (const t of Object.keys(s.teams)) {
    for (const y of [s.season, s.season + 1]) {
      for (const tier of ['principal', 'partner', 'supplier']) { const n = C.levelTaken(s, t, tier, y); if (n > C.levelLimit(s, t, tier, Math.max(0, n - 1))) bad.push(`${t} ${tier} ${y}: ${n}`); }
      const f = C.boardFree(s, t, y); if (f.top < 0 || f.row < 0) bad.push(`${t} board ${y}`);
    }
    const r = C.boardRows(s, t); const names = [...r.top, ...r.row].map(x => x.brand);
    if (new Set(names).size !== names.length || r.top.length > 8 || r.row.length > 52) bad.push(`${t} board names`);
    if (r.top.filter(x => x.paid).length > 8) bad.push(`${t} headline oversold`);
  }
  ok(!bad.length, `into ${s.season} with the commercial team on auto: every team within its limits and its board${bad.length ? ' (' + bad.slice(0, 5).join('; ') + ')' : ''}`);
  const soldNew = Object.keys(s.teams).reduce((a, t) => a + NEW.filter(id => s.teams[t].livery.slots[id]).length, 0);
  const tops = Object.keys(s.teams).reduce((a, t) => a + s.teams[t].sponsors.filter(d => !d.owner && C.isActive(d, s.season) && d.board === 'top').length, 0);
  console.log(`       ${soldNew} new positions carry a logo across the grid, ${tops} headline places are sold`);
  ok(G.serialize(clone(s)) === G.serialize(s), 'saved and loaded, the career is unchanged');
}

// ---- release candidate findings: a sheet opened for one open position sells that position only, and the fee sits in the estimate
{
  const s = newGame({ teamId: 'astonmartin', seed: 11 });
  const o = C.openPositions(s, s.teamId);
  const openIds = Object.keys(o.slots).filter(id => o.slots[id].state === 'open');
  let n = 0, one = 0, lvl = 0, inBand = 0, fair = 0;
  for (const slot of openIds) {
    for (const p of C.marketFor(s, s.teamId, [slot]).slice(0, 6)) {
      const pk = C.packageWith(s, s.teamId, p.brand, slot); if (!pk) continue;
      n++;
      if (pk.slots.length === 1 && pk.slots[0] === slot && !pk.board) one++;
      const cls = C.slotById[slot].cls;
      if (cls === 'prime' || cls === 'major' || C.tierRank(pk.tier) >= 2) lvl++;
      const t = C.openTalks(s, p.brand); if (!t || t.status !== 'open') { inBand++; fair++; continue; }
      const a0 = C.assess(s, t, { ...t.offer, ...pk });
      const a = C.assess(s, t, { ...t.offer, ...pk, value: a0.band[0] });
      if (a.offer.value >= a.band[0] && a.offer.value <= a.band[1]) inBand++;
      if (a.verdict === 'fair') fair++;
      C.closeTalks(s, t);
    }
  }
  ok(n > 0 && one === n, `${n} sheets opened for one open position each: every one holds that position and nothing else`);
  ok(lvl === n, 'a garage, pit wall or trim position opens at official partner level, never as a principal package');
  ok(inBand === n && fair === n, 'priced at the low end of the estimate, the fee is inside the band and the verdict is "fair"');
  const t = C.openTalks(s, C.marketFor(s, s.teamId, [openIds[0]])[0].brand);
  const a = C.assess(s, t, t.offer); const under = C.assess(s, t, { ...t.offer, value: Math.round(a.band[0] * 0.95) });
  ok(under.verdict === 'low', 'a fee under the low end of the estimate reads as "low", never as fair');
}

done();
