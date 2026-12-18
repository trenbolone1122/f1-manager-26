// Update 7 (fm_commercial_dept): one position, one promise for the whole term of a deal. A works engine agreement and an ordinary
// partner can no longer be promised the same position for the same year, on a rival team or on the player's.
// Run: node tests/fm_commercial_dept-u7.mjs
import { G, S, C, ok, done, newGame } from './fm_commercial_dept-helpers.mjs';

const section = (t) => console.log('\n' + t);
const label = (id) => C.slotById[id].label;
/** Positions promised to two different partners for the same year at one team. */
const doubles = (s, teamId) => {
  const ds = s.teams[teamId].sponsors.filter(d => !d.owner && d.end >= s.season), out = [];
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) if (ds[i].brand !== ds[j].brand && ds[i].start <= ds[j].end && ds[j].start <= ds[i].end)
    for (const id of ds[i].slots || []) if ((ds[j].slots || []).includes(id)) out.push(id);
  return out;
};
const deal = (id, brand, tier, start, end, slots, extra = {}) => ({ id, brand, tier, value: tier === 'principal' ? 9e6 : 4e6, start, end, slots, naming: false,
  bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'ai', satisfaction: 62, est: false, vis: C.visOfSlots(slots) || 'car', ...extra });
const freeBrand = (s, teamId, n = 0) => Object.values(C.brandById).filter(b => C.hasLogo(b.id) && !Object.keys(s.teams).some(t => s.teams[t].sponsors.some(d => d.brand === b.id)) && C.standing(s, teamId, b.id).open)[n].id;

// ---------------------------------------------------------------------------------------------------------------
section('A. A rival team: an engine maker signed for a later year keeps its position');
{
  const s = newGame({ teamId: 'williams', seed: 11 });
  const r = C.offerNaming(s, { teamId: 'haas', brand: 'porsche', source: 'engine', value: 8e6, years: 5, start: 2027 });
  const w = s.teams.haas.sponsors.find(d => d.id === r.dealId), X = w.slots[0];
  ok(r.ok && w.start === 2027 && !!X, `Porsche signs as engine partner of Haas for ${w.start} to ${w.end} and is promised the ${label(X).toLowerCase()}`);
  const b = freeBrand(s, 'haas');
  const one = C.freeSlots(s, 'haas', b, 'partner', 2026), two = C.freeSlots(s, 'haas', b, 'partner', 2026, 2027);
  ok(one.includes(X) && !two.includes(X), `${C.brandName(b)} can be promised it for 2026 alone, and not for a term that runs into 2027`);
  ok(!C.packageFor(s, 'haas', b, 'partner', 2026, { end: 2028 }).includes(X) && !C.packageFor(s, 'haas', b, 'principal', 2026, { end: 2028 }).includes(X), 'no package for 2026 to 2028 holds it at any level');
  // the rival's commercial staff sign for the open places: whatever they sign, nothing is promised twice
  let n = 0; for (let i = 0; i < 6; i++) n += C.fillVacancies(s, 'haas', 8).length;
  for (const d of s.teams.haas.sponsors.filter(x => !x.owner && x.signed === 'real' && x.end === 2026).slice(0, 6)) d.end = 2025;      // open some places
  s.teams.haas.sponsors = s.teams.haas.sponsors.filter(d => d.end >= 2026 || d.owner);
  for (let i = 0; i < 6; i++) n += C.fillVacancies(s, 'haas', 8).length;
  ok(n > 0 && doubles(s, 'haas').length === 0, `Haas signs ${n} new partners and no position is promised to two of them (${s.teams.haas.sponsors.filter(d => d.signed === 'ai' && d.end >= 2027 && (d.slots || []).length).length} of its deals run into 2027 with a position)`);
  const back = G.deserialize(G.serialize(s));
  ok(JSON.stringify([back.teams.haas.sponsors, back.teams.haas.livery]) === JSON.stringify([s.teams.haas.sponsors, s.teams.haas.livery]), 'saved and loaded, Haas has the same deals and the same car');
}

// ---------------------------------------------------------------------------------------------------------------
section('B. The player: the term sheet looks at every year of the term');
{
  const s = newGame({ teamId: 'williams', seed: 11 }), me = 'williams';
  const first = freeBrand(s, me, 0), second = freeBrand(s, me, 1);
  const X = C.freeSlots(s, me, first, 'partner', 2027).find(id => !s.teams[me].livery.slots[id] && C.slotVis(id) === 'wear');
  s.teams[me].sponsors.push(deal('t-first', first, 'partner', 2027, 2028, [X], { signed: 'player' }));
  const t = C.openTalks(s, second);
  const long = C.assess(s, t, { ...t.ask, tier: 'partner', start: 2026, years: 3, slots: [X], naming: false });
  const want = `Promised to another partner in a later year: ${label(X)} (${C.brandName(first)} from 2027). Shorten the term or choose another position.`;
  ok(long.issues.includes(want) && !long.free.includes(X), `a three-year deal from 2026 cannot be promised the ${label(X).toLowerCase()}: "${long.issues.find(x => /later year/.test(x))}"`);
  ok(!/[\u2014!]/.test(want), 'the message has no em dash and no exclamation point');
  const short = C.assess(s, t, { ...t.ask, tier: 'partner', start: 2026, years: 1, slots: [X], naming: false });
  ok(!short.issues.some(x => /Promised|Not available/.test(x)) && short.free.includes(X), 'a one-year deal for 2026 can have it');
  const r = C.propose(s, t, { ...t.ask, tier: 'partner', start: 2026, years: 3, slots: [X], naming: false, value: long.band[0] });
  ok(r.invalid && t.round === 0 && doubles(s, me).length === 0, `proposing it anyway is refused without using up a round (${r.reason})`);
  const ask = C.openTalks(s, freeBrand(s, me, 2)).ask;
  ok(!ask.slots.includes(X) || ask.start + ask.years - 1 < 2027, 'no brand opens with a package that holds it into 2027');
}

// ---------------------------------------------------------------------------------------------------------------
section('C. The player signs a works engine deal: nothing that is placed moves');
{
  const s = newGame({ teamId: 'williams', seed: 11 }), me = 'williams', lv = s.teams[me].livery.slots;
  const order = ['engineCover', 'sidepod', 'rearWing', 'engineCoverRear', 'airbox', 'chassis', 'nose', 'halo', 'cockpit', 'noseSide', 'rwEndplate'];
  const partners = s.teams[me].sponsors.filter(d => !d.owner && d.end >= 2028).map(d => d.brand);
  // the player has put partners without a guarantee on every position the engine maker usually asks for
  let k = 0; for (const id of order) if (!lv[id]) lv[id] = partners[k++ % partners.length];
  const before = JSON.stringify(lv), was = { ...lv };
  const r = C.offerNaming(s, { teamId: me, brand: 'bmw', source: 'engine', value: 58e6, years: 5, start: 2027 });
  const w = s.teams[me].sponsors.find(d => d.id === r.dealId);
  const moved = C.SLOT_IDS.filter(id => was[id] && lv[id] !== was[id]);
  ok(r.ok && moved.length === 0, `BMW joins from 2027 and all ${Object.values(was).filter(Boolean).length} placed logos are where they were`);
  ok(w.slots.length === 1 && !was[w.slots[0]] && C.slotVis(w.slots[0]) === 'car', `the BMW badge is promised an empty position on the car instead: ${label(w.slots[0]).toLowerCase()}`);
  ok(doubles(s, me).length === 0, 'and no position is promised twice');

  const f = newGame({ teamId: 'williams', seed: 11 }), fl = f.teams[me].livery.slots;
  const fp = f.teams[me].sponsors.filter(d => !d.owner && d.end >= 2028).map(d => d.brand);
  k = 0; for (const id of C.SLOT_IDS) if (!fl[id] && C.slotVis(id) === 'car') fl[id] = fp[k++ % fp.length];      // a car with no empty position at all
  const full = JSON.stringify(fl);
  const rf = C.offerNaming(f, { teamId: me, brand: 'bmw', source: 'engine', value: 58e6, years: 5, start: 2027 });
  const wf = f.teams[me].sponsors.find(d => d.id === rf.dealId), msg = f.inbox.find(m => /BMW/.test(m.title));
  ok(rf.ok && JSON.stringify(fl) === full && wf.slots.length === 0, 'with every car position in use the deal is signed, nothing moves and the badge waits');
  ok(!!msg && /waits for a free position on the car, to be placed on the Livery screen/.test(msg.body) && !/[\u2014!]/.test(msg.body), `the player is told: "${msg && msg.body.slice(msg.body.indexOf('and the BMW'))}"`);
  ok(C.placements(f, me).filter(p => p.brand === 'bmw').every(p => p.entitled <= p.exposure), 'BMW is not counted as owed exposure while it waits');
  const back = G.deserialize(G.serialize(f));
  ok(JSON.stringify([back.teams[me].sponsors, back.teams[me].livery]) === JSON.stringify([f.teams[me].sponsors, f.teams[me].livery]), 'loading that save does not place the badge behind the player\'s back');
  // a rival team still makes room for its engine maker
  const g = newGame({ teamId: 'williams', seed: 11 }), gl = g.teams.haas.livery.slots;
  const rg = C.offerNaming(g, { teamId: 'haas', brand: 'porsche', source: 'engine', value: 8e6, years: 5, start: 2027 });
  ok(rg.ok && g.teams.haas.sponsors.find(d => d.id === rg.dealId).slots.length >= 1 && !!gl, 'a rival team gives its engine maker a position as before');
}

// ---------------------------------------------------------------------------------------------------------------
section('D. A real engine partner whose deal ends is owed what its logo holds');
for (const [player, team, brand] of [['astonmartin', 'astonmartin', 'honda'], ['williams', 'astonmartin', 'honda'], ['williams', 'redbull', 'ford']]) {
  const s = newGame({ teamId: player, seed: 21 });
  const d0 = s.teams[team].sponsors.find(d => d.brand === brand);
  if (!d0 || !d0.owner) { ok(false, `${C.brandName(brand)} is part of ${team}'s own branding on day one`); continue; }
  const lv = JSON.stringify(s.teams[team].livery.slots);
  C.endNaming(s, { teamId: team, brand, source: 'engine' });
  const row = C.placements(s, team).find(p => p.brand === brand), d = s.teams[team].sponsors.find(x => x.brand === brand);
  ok(!d.owner && d.leaving && d.end === s.season && row.entitled <= row.exposure && JSON.stringify(s.teams[team].livery.slots) === lv,
    `${C.brandName(brand)} leaves ${s.teams[team].short}${player === team ? ' (the player\'s team)' : ''} at the end of ${d.end}: owed ${row.entitled}, holds ${row.exposure}, no logo moved`);
}

// ---------------------------------------------------------------------------------------------------------------
section('E. A career saved before the fix is repaired once');
{
  const s = newGame({ teamId: 'williams', seed: 11 }), me = 'williams';
  const raw = JSON.parse(G.serialize(s));
  const empty = (team, vis, n) => C.SLOT_IDS.filter(id => !raw.teams[team].livery.slots[id] && C.slotVis(id) === vis && C.slotById[id].cls !== 'prime' && C.slotById[id].cls !== 'board').slice(0, n);
  // Haas: an engine maker from 2027 and a partner signed afterwards for 2026 to 2028 on the same position
  const [hx] = empty('haas', 'car', 1);
  raw.teams.haas.sponsors.push(deal('t-works', 'porsche', 'principal', 2027, 2031, [hx], { source: 'engine', floor: C.slotById[hx].exposure }), deal('t-late', 'evian', 'partner', 2026, 2028, [hx]));
  raw.teams.haas.livery.slots[hx] = 'evian';
  // the player's team: a partner from 2027 with three positions, then a principal partner from 2026 that was promised two of the same
  const [y1, y2, y3, y4] = empty(me, 'wear', 4);
  raw.teams[me].sponsors.push(deal('t-early', 'burberry', 'partner', 2027, 2028, [y1, y2, y3], { signed: 'player' }), deal('t-now', 'apple', 'principal', 2026, 2029, [y4, y1, y3], { signed: 'player' }));
  for (const id of [y4, y1, y3]) raw.teams[me].livery.slots[id] = 'apple';
  raw.commercial.rev = 4;
  const twice = JSON.parse(JSON.stringify(raw)); twice.commercial.rev = 5;
  const m = G.deserialize(JSON.stringify(raw));
  const get = (st, team, id) => st.teams[team].sponsors.find(d => d.id === id);
  ok(doubles(m, 'haas').length === 0 && get(m, 'haas', 't-works').slots.join() === hx && get(m, 'haas', 't-late').slots.length === 0,
    `Haas: Porsche keeps the ${label(hx).toLowerCase()} from 2027 and Evian's promise on it is withdrawn`);
  ok(doubles(m, me).length === 0 && get(m, me, 't-now').slots.join() === [y4, y1, y3].join() && get(m, me, 't-early').slots.join() === y2,
    `the player's team: the principal partner on the car now keeps its three positions, the partner that starts in 2027 keeps the ${label(y2).toLowerCase()}`);
  ok(JSON.stringify(m.teams[me].livery) === JSON.stringify(raw.teams[me].livery), 'no logo on the player\'s team is moved, added or removed, and the livery revision is the same');
  ok(get(m, me, 't-early').value === 4e6 && get(m, me, 't-now').value === 9e6 && C.sponsorIncome(m, me) === C.sponsorIncome(G.deserialize(G.serialize(s)), me) + 9e6, 'fees and terms are unchanged');
  ok(m.commercial.rev === 8 && G.serialize(G.deserialize(G.serialize(m))) === G.serialize(m), 'the save is marked as repaired and loading it again changes nothing');
  const t = G.deserialize(JSON.stringify(twice));
  ok(JSON.stringify(t.teams.haas.sponsors) === JSON.stringify(twice.teams.haas.sponsors) && JSON.stringify(t.teams[me].sponsors) === JSON.stringify(twice.teams[me].sponsors),
    'a save already marked as repaired is loaded exactly as it was written: the repair runs once');
  // the same save always gives the same answer
  ok(G.serialize(G.deserialize(JSON.stringify(raw))) === G.serialize(m), 'the repair gives the same result every time');
}
done();
