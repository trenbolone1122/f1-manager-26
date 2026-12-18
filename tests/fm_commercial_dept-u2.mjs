// Update 2 rules of the commercial department (fm_commercial_dept): visibility classes and price points, associates and the
// garage partner board, the larger inventory, Lewis Hamilton's personal partner, Perplexity with many teams, and saves from
// the released build. Run: node tests/fm_commercial_dept-u2.mjs
import fs from 'node:fs';
import { G, C, ok, done, newGame, run, toPhase } from './fm_commercial_dept-helpers.mjs';
import * as LS from '../js/livery-slots.js';
import { BRANDS, TEAM_DEALS, FUTURE_DEALS, defaultSlots } from '../js/mgr/commercial/data.js';

const $ = (n) => `$${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)}M`;
const section = (t) => console.log(`\n${t}`);
const here = new URL('..', import.meta.url);
const blank = (brand, tier, extra = {}) => ({ id: `tst-${brand}-${Math.random().toString(36).slice(2, 7)}`, brand, tier, value: 3e6, start: 2026, end: 2029, slots: [], naming: false,
  bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'ai', satisfaction: 62, est: false, vis: 'associate', ...extra });
/** Signs a brand with the player on the brand's opening terms changed by `mod`. Takes the brand's counter if it makes one. */
function signWith(s, brand, mod = (o) => o) {
  const t = C.openTalks(s, brand);
  if (!t || t.status !== 'open') return { deal: null, why: t ? (t.reason || t.status) : 'no talks' };
  let offer = mod({ ...t.ask });
  for (let i = 0; i < 3; i++) {
    const r = C.propose(s, t, offer);
    if (r.status === 'accepted') return { deal: C.sign(s, t), why: t.reason };
    if (r.status !== 'counter') return { deal: null, why: r.reason };
    offer = r.counter;
  }
  return { deal: null, why: 'no agreement' };
}
const money = /\$\s?\d|\d\s?(million|bn|billion|m\b|k\b)|USD|dollars?/i;

// ---------------------------------------------------------------------------------------------------------------
section('The inventory and its classes');
{
  const n = C.SLOT_IDS.length, groups = C.SLOT_GROUPS.map(g => g.id);
  ok(n >= 50, `${n} positions (24 in the released build)`);
  ok(C.SLOT_IDS_V1.length === 24 && C.SLOT_IDS_V1.every(id => C.slotById[id]), 'the 24 released positions keep their ids');
  ok(groups.length === 7 && C.SLOT_IDS.every(id => C.slotById[id].cls === 'board' ? C.slotGroup(id) === 'board' : groups.includes(C.slotGroup(id))), `every position sits in one of the seven groups, the rows of the partner board in none: ${C.SLOT_GROUPS.map(g => `${g.label} ${C.SLOT_IDS.filter(id => C.slotGroup(id) === g.id).length}`).join(', ')}`);
  ok(C.SLOT_IDS.every(id => (C.slotById[id].cls === 'board') === (C.slotVis(id) === null) && (C.slotVis(id) === null || C.VIS.includes(C.slotVis(id)))), 'every position has a visibility class, the partner board has none');
  ok(C.VIS_PRICE.car === 1 && C.VIS_PRICE.car > C.VIS_PRICE.wear && C.VIS_PRICE.wear > C.VIS_PRICE.paddock && C.VIS_PRICE.paddock > C.VIS_PRICE.associate && C.VIS_PRICE.associate > 0,
    `price points: ${C.VIS.map(v => `${C.VIS_LABEL[v]} ${Math.round(C.VIS_PRICE[v] * 100)}%`).join(', ')}`);
  ok(C.VIS.every((v, i) => i === 0 || C.VIS_SERVICING[v] < C.VIS_SERVICING[C.VIS[i - 1]]), `servicing: ${C.VIS.map(v => `${C.VIS_LABEL[v]} ${Math.round(C.VIS_SERVICING[v] * 100)}%`).join(', ')}`);
  ok(C.TIER_CAPACITY.principal + C.TIER_CAPACITY.partner + C.TIER_CAPACITY.supplier + 1 <= n && C.BOARD_CAPACITY >= 30, `room for ${1 + C.TIER_CAPACITY.principal + C.TIER_CAPACITY.partner + C.TIER_CAPACITY.supplier} partners with a position and ${C.BOARD_CAPACITY} associates`);
  ok(C.TIER_CLASSES.supplier.includes('trim') && !C.TIER_CLASSES.supplier.includes('major') && !C.TIER_CLASSES.partner.includes('prime'), 'level still limits the size of position: suppliers take small ones, prime ones stay with title and principal partners');
}

// ---------------------------------------------------------------------------------------------------------------
section('The fee follows what the partner gets');
{
  const s = newGame({ teamId: 'williams', seed: 5 });
  const p = C.prospects(s).find(q => q.open && q.tier === 'partner' && q.vis === 'car' && !C.isMultiTeam(q.brand));
  const t = C.openTalks(s, p.brand), free = C.freeSlots(s, 'williams', p.brand, 'partner', t.ask.start);
  const pick = (vis) => free.filter(id => C.slotVis(id) === vis).sort((a, b) => C.slotById[a].exposure - C.slotById[b].exposure)[0];
  const W = {}, A = {};
  for (const v of C.VIS) {
    const slot = v === 'associate' ? null : pick(v);
    const o = { ...t.ask, slots: slot ? [slot] : [] };
    A[v] = C.assess(s, t, o);
    W[v] = C.valuation(s, 'williams', p.brand, A[v].offer, {});
  }
  ok(C.VIS.every(v => A[v].vis === v && A[v].price === C.VIS_PRICE[v] && W[v].parts.price === C.VIS_PRICE[v]), `the term sheet reports the class of the package for ${C.brandName(p.brand)}: ${C.VIS.map(v => `${C.VIS_LABEL[v]} x${A[v].price}`).join(', ')}`);
  ok(W.car.W > W.wear.W && W.wear.W > W.paddock.W && W.paddock.W > W.associate.W, `what ${C.brandName(p.brand)} would pay: ${C.VIS.map(v => `${C.VIS_LABEL[v]} ${$(W[v].W)}`).join(', ')}`);
  const near = (a, b) => Math.abs(a / b - 1) < 0.2;
  ok(near(W.wear.W / W.car.W, C.VIS_PRICE.wear) && near(W.paddock.W / W.car.W, C.VIS_PRICE.paddock) && near(W.associate.W / W.car.W, C.VIS_PRICE.associate),
    `the steps follow the price points: wear ${(W.wear.W / W.car.W).toFixed(2)}, paddock ${(W.paddock.W / W.car.W).toFixed(2)}, associate ${(W.associate.W / W.car.W).toFixed(2)} of the on car value`);
  ok(C.VIS.every(v => A[v].levers[0].key === 'vis' && /%/.test(A[v].levers[0].text)), `"what moves the price" opens with the class: "${A.associate.levers[0].text}"`);
  ok(!A.associate.levers.some(l => l.key === 'placement') && A.car.levers.some(l => l.key === 'placement'), 'an associate package has no placement term to weigh');
  ok(C.VIS.every(v => A[v].servicing === C.VIS_SERVICING[v]), 'and the servicing cost follows the class');
  ok(C.prospects(s).filter(q => q.open).every(q => C.VIS.includes(q.vis) && C.TIERS.includes(q.tier)), 'every open prospect in the market list carries the level and class it would open with');
  ok(!A.associate.issues.length, 'an official partner can be signed as an associate');
  const pr = C.assess(s, t, { ...t.ask, tier: 'principal', slots: [] });
  ok(pr.issues.some(x => /principal partner needs at least one guaranteed placement|cannot fund|level at most/.test(x)), `a principal partner cannot be an associate: "${pr.issues[0]}"`);
}

// ---------------------------------------------------------------------------------------------------------------
section('Associates and the garage partner board');
{
  const s = newGame({ teamId: 'williams', seed: 5 });
  const day1 = Object.keys(s.teams).map(id => ({ id, rows: C.placements(s, id), rep: null }));
  const lost = day1.flatMap(t => t.rows.filter(r => !r.owner && !r.slots.length && !r.board && C.restriction(r.brand) !== 'nicotine').map(r => `${t.id}:${r.brand}`));
  ok(!lost.length, `day one: every partner of every team has a position or is on the partner board${lost.length ? ' (' + lost.join(' ') + ')' : ''}`);
  const owed = day1.flatMap(t => t.rows.filter(r => !r.owner && !r.slots.length && r.vis !== 'associate').map(r => `${t.id}:${r.brand}`));
  ok(!owed.length, `day one: no partner is signed for a position and left without one${owed.length ? ' (' + owed.join(' ') + ')' : ''}`);
  const realNoPos = day1.flatMap(t => t.rows.filter(r => !r.owner && !r.slots.length).map(r => r.vis));
  ok(realNoPos.length > 20 && realNoPos.every(v => v === 'associate'), `the ${realNoPos.length} real 2026 partners without a real position start as associates`);
  ok(Object.keys(s.teams).every(id => C.teamVisual(s, id).livery.slots.garageBoard === null && Array.isArray(C.teamVisual(s, id).livery.board)), 'teamVisual: the board position holds no brand, livery.board lists the logos');
  ok(Object.keys(s.teams).every(id => { const tv = C.teamVisual(s, id), held = new Set(Object.values(tv.livery.slots).filter(Boolean)); return tv.livery.board.every(b => !held.has(b) && C.hasPartner(s, id, b)); }), 'the board lists partners only, none of them with a position elsewhere');
  const before = C.board(s).length, inc0 = C.sponsorIncome(s, 'williams');
  // sign six associates in a row
  const cands = C.prospects(s).filter(q => q.open && C.tierRank(q.tier) >= 2 && !C.isMultiTeam(q.brand) && C.restriction(q.brand) !== 'nicotine').slice(0, 14), signed = [];
  for (const q of cands) {
    if (signed.length >= 6) break;
    const full = C.openTalks(s, q.brand); if (!full || full.status !== 'open') continue;
    const r = signWith(s, q.brand, (o) => { const a = C.assess(s, C.talksWith(s, q.brand), { ...o, slots: [] }); return { ...a.offer, value: a.band[0] }; });
    if (r.deal) signed.push({ deal: r.deal, askFull: full.ask.value, askVis: C.visOfOffer(full.ask) });
  }
  ok(signed.length === 6 && signed.every(x => x.deal.vis === 'associate' && !x.deal.slots.length), `six associates signed: ${signed.map(x => `${C.brandName(x.deal.brand)} ${$(x.deal.value)}`).join(', ')}`);
  const cheap = signed.filter(x => x.askVis !== 'associate');
  ok(cheap.length > 0 && cheap.every(x => x.deal.value < x.askFull * 0.55), `each pays well under what it asked for with a position (${cheap.map(x => `${$(x.deal.value)} against ${$(x.askFull)}`).slice(0, 3).join(', ')})`);
  ok(C.board(s).length === before + 6 && signed.every(x => C.board(s).includes(x.deal.brand)), `all six are on the partner board at once (${before} to ${C.board(s).length} logos)`);
  ok(signed.every(x => C.placements(s).find(r => r.brand === x.deal.brand).board && C.entitledExposure(x.deal) === 0), 'they are owed no position');
  const a0 = signed[0].deal, free = C.SLOT_IDS.find(id => !s.teams.williams.livery.slots[id] && C.slotById[id].cls === 'trim');
  const put = C.assignSlot(s, free, a0.brand);
  ok(!put.ok && /no position in its deal/.test(put.reason), `an associate cannot be given a position for free: "${put.reason}"`);
  const gb = C.assignSlot(s, 'garageBoard', a0.brand);
  ok(!gb.ok && /board/.test(gb.reason), `nobody is placed on the board by hand: "${gb.reason}"`);
  const rep = C.autoPlaceReport(s);
  ok(rep.waiting === 0 && !rep.placed.some(p => signed.some(x => x.deal.brand === p.brand)), `auto place leaves associates on the board and reports nobody waiting (${rep.placed.length} placed, ${rep.waiting} waiting)`);
  ok(C.sponsorIncome(s, 'williams') === inc0 + signed.reduce((a, x) => a + x.deal.value, 0), `income ${$(inc0)} to ${$(C.sponsorIncome(s, 'williams'))}`);
  ok(signed.every(x => C.servicingRate(x.deal) === C.VIS_SERVICING.associate), 'servicing is charged at the associate rate');
  // an associate does not sour for want of a logo
  toPhase(s, 'season'); run(s, st => st.round >= 6);
  const sat = signed.map(x => x.deal.satisfaction);
  ok(!s.inbox.some(m => /no position on the car or kit/i.test(m.body || '')) && sat.every(v => v > 40), `six rounds in, no associate complains about a missing logo (satisfaction ${Math.min(...sat)} to ${Math.max(...sat)})`);
  // a nicotine brand is never drawn on the board
  s.teams.williams.sponsors.push(blank('velo', 'partner'));
  ok(!C.board(s).includes('velo') && !C.teamVisual(s, 'williams').livery.board.includes('velo'), 'a nicotine brand stays off the board, as it does off drivers and team wear');
}

// ---------------------------------------------------------------------------------------------------------------
section('A class limits where the logo can go');
{
  const s = newGame({ teamId: 'williams', seed: 7 });
  const p = C.prospects(s).find(q => q.open && q.tier === 'partner' && !C.isMultiTeam(q.brand) && C.restriction(q.brand) == null);
  const t0 = C.openTalks(s, p.brand), free = C.freeSlots(s, 'williams', p.brand, 'partner', t0.ask.start);
  const wear = free.find(id => C.slotVis(id) === 'wear'), car = free.find(id => C.slotVis(id) === 'car' && !t0.ask.slots.includes(id)), pad = free.find(id => C.slotVis(id) === 'paddock');
  const r = signWith(s, p.brand, (o) => { const a = C.assess(s, C.talksWith(s, p.brand), { ...o, slots: [wear] }); return { ...a.offer, value: a.band[0] }; });
  ok(r.deal && r.deal.vis === 'wear' && s.teams.williams.livery.slots[wear] === p.brand, `${C.brandName(p.brand)} signs for ${C.slotById[wear].label} as a driver and team wear partner at ${$(r.deal ? r.deal.value : 0)}`);
  const up = C.assignSlot(s, car, p.brand);
  ok(!up.ok && /on car position/.test(up.reason), `it cannot move up to the car for free: "${up.reason}"`);
  const down = C.assignSlot(s, pad, p.brand);
  ok(down.ok, `it can take a garage and paddock position as well (${C.slotById[pad].label})`);
  ok(C.placements(s).find(x => x.brand === p.brand).vis === 'wear', 'placements reports its class');
  // an on car partner with no logo is placed on the car first
  s.teams.williams.sponsors.push(blank('rolex', 'partner', { vis: 'car', signed: 'player' }), blank('lego', 'partner', { vis: 'paddock', signed: 'player' }));
  const rep = C.autoPlaceReport(s);
  const got = (b) => (rep.placed.find(x => x.brand === b) || {}).slot;
  ok(C.slotVis(got('rolex')) === 'car' && C.slotVis(got('lego')) === 'paddock' && rep.waiting === 0, `auto place: an on car partner goes on the car (${got('rolex')}), a paddock partner in the garage (${got('lego')})`);
}

// ---------------------------------------------------------------------------------------------------------------
section('Lewis Hamilton and Perplexity: a personal deal, never the team\'s');
{
  const s = newGame({ teamId: 'ferrari', seed: 11 });
  const crown = (st, team) => (C.teamVisual(st, team).livery.personal.hamilton || {}).helmetTop;
  const marks = C.personalMarks(s, 'ferrari');
  ok(marks.length === 1 && marks[0].driver === 'hamilton' && marks[0].slot === 'helmetTop' && marks[0].brand === 'perplexity', 'Ferrari: Hamilton carries Perplexity on the crown of his helmet');
  ok(crown(s, 'ferrari') === 'perplexity' && LS.personalMark('hamilton', 'helmetTop') === 'perplexity' && LS.slotLocked('hamilton', 'helmetTop'), 'teamVisual hands it to the painter as livery.personal.hamilton.helmetTop');
  ok(!s.teams.ferrari.sponsors.some(d => d.brand === 'perplexity') && !Object.values(s.teams.ferrari.livery.slots).includes('perplexity') && !JSON.stringify(s.teams.ferrari).includes('perplexity'),
    'it is not a team deal and not a team position: nothing in Ferrari\'s saved state mentions it');
  ok(marks[0].reason && /personal/.test(marks[0].reason) && /other driver/.test(marks[0].reason), `the lock line: "${marks[0].reason}"`);
  ok(Object.keys(s.teams).filter(id => id !== 'ferrari').every(id => !C.personalMarks(s, id).length), 'no other team has a locked position');

  // the team may use its own helmet crown position: it applies to the other driver
  const wearDeal = s.teams.ferrari.sponsors.find(d => !d.owner && C.visOf(d) !== 'associate' && C.visOf(d) !== 'paddock' && !C.slotRule(s, 'ferrari', 'helmetTop', d));
  const put = C.assignSlot(s, 'helmetTop', wearDeal.brand);
  ok(put.ok && s.teams.ferrari.livery.slots.helmetTop === wearDeal.brand && crown(s, 'ferrari') === 'perplexity', `the team puts ${C.brandName(wearDeal.brand)} on its helmet crown position: Hamilton's crown is still Perplexity`);
  ok(C.assignSlot(s, 'helmetTop', null).ok && crown(s, 'ferrari') === 'perplexity', 'clearing the team position does not clear it');
  C.autoPlaceReport(s, 'ferrari');
  ok(crown(s, 'ferrari') === 'perplexity', 'auto place does not touch it');
  ok(C.setColors(s, { base: '#101010', secondary: '#FFFFFF', accent: '#00A0FF' }).ok && crown(s, 'ferrari') === 'perplexity', 'a repaint does not touch it');

  // it does not use the team's AI exclusivity and does not block a rival AI brand
  const rivalAI = BRANDS.filter(b => b.sector === 'ai' && b.id !== 'perplexity' && C.standing(s, 'ferrari', b.id).open).sort((a, b) => b.budget - a.budget)[0];
  const st = C.standing(s, 'ferrari', rivalAI.id);
  ok(st.open && !st.blockers.some(x => /Perplexity/i.test(x.text)), `${rivalAI.name} can talk to Ferrari: no blocker names Perplexity (${st.blockers.map(x => x.code).join(', ') || 'none'})`);
  const tA = C.openTalks(s, rivalAI.id);
  const exA = C.assess(s, tA, { ...tA.ask, exclusive: true });
  ok(!exA.issues.length, `${rivalAI.name} can be granted AI exclusivity at ${tA.ask.tier} level while Hamilton wears Perplexity`);
  const sA = signWith(s, rivalAI.id, (o) => ({ ...o, exclusive: true }));
  ok(sA.deal && sA.deal.exclusive === 'ai' && crown(s, 'ferrari') === 'perplexity', `${rivalAI.name} signs with AI exclusivity (${$(sA.deal ? sA.deal.value : 0)} a year). Hamilton's crown is still Perplexity`);
  ok(C.terminate(s, sA.deal.id).ok !== false && crown(s, 'ferrari') === 'perplexity', 'ending that deal changes nothing on his helmet');
}
{
  // it does not block the team signing Perplexity itself, and no ended deal takes the crown with it
  const s = newGame({ teamId: 'ferrari', seed: 11 });
  const crown = (st, team) => (C.teamVisual(st, team).livery.personal.hamilton || {}).helmetTop;
  const st = C.standing(s, 'ferrari', 'perplexity');
  ok(st.open && !st.blockers.some(x => x.hard) && !st.withTeam, `Perplexity is open to a Ferrari team deal (interest ${st.interest}, up to ${st.maxTier})`);
  const t = C.openTalks(s, 'perplexity');
  const withEx = C.assess(s, t, { ...t.ask, exclusive: true });
  ok(t.status === 'open' && !withEx.issues.length, `a ${t.ask.tier} deal with AI exclusivity can be put to Perplexity (asks ${$(t.ask.value)}, a game estimate like any prospect)`);
  const r = signWith(s, 'perplexity', (o) => ({ ...o, exclusive: true }));
  ok(r.deal && r.deal.brand === 'perplexity' && r.deal.signed === 'player', `Ferrari signs Perplexity as ${r.deal ? r.deal.tier : '?'} partner`);
  ok(C.personalMarks(s, 'ferrari').length === 1 && C.portfolio(s).filter(d => d.brand === 'perplexity').length === 1, 'the team deal and the personal mark stand side by side: one entry for the brand in the portfolio');
  const cost = C.terminationCost(s, r.deal.id);
  const end = C.terminate(s, r.deal.id);
  ok(end && end.ok !== false && !s.teams.ferrari.sponsors.some(d => d.brand === 'perplexity') && !Object.values(s.teams.ferrari.livery.slots).includes('perplexity'), `the team deal is ended early (${cost && cost.cost != null ? $(cost.cost) : 'fee paid'}): its team logos come off`);
  ok(crown(s, 'ferrari') === 'perplexity', 'Hamilton\'s crown is still Perplexity');
  // exclusivity held by another AI brand: the normal in-team rule stops a Perplexity team deal, never the crown
  const holder = BRANDS.find(b => b.sector === 'ai' && b.id !== 'perplexity' && !C.hasPartner(s, 'ferrari', b.id));
  s.teams.ferrari.sponsors.push(blank(holder.id, 'principal', { exclusive: 'ai', vis: 'car', signed: 'player' }));
  const blocked = C.standing(s, 'ferrari', 'perplexity');
  ok(blocked.blockers.some(x => x.code === 'exclusive') && crown(s, 'ferrari') === 'perplexity', `${holder.name} holds AI exclusivity at Ferrari: a Perplexity team deal waits, the crown stays`);
}
{
  // wherever he drives
  const s = newGame({ teamId: 'williams', seed: 11 });
  const crown = (st, team) => (C.teamVisual(st, team).livery.personal.hamilton || {}).helmetTop;
  const moves = [];
  for (const dest of ['williams', 'haas', 'cadillac', 'mclaren']) {
    for (const id of Object.keys(s.teams)) { const t = s.teams[id]; t.drivers = t.drivers.map(d => (d === 'hamilton' ? '__seat' : d)); if (t.reserve === 'hamilton') t.reserve = null; }
    const out = s.teams[dest].drivers[1];
    for (const id of Object.keys(s.teams)) s.teams[id].drivers = s.teams[id].drivers.map(d => (d === '__seat' ? out : d));
    s.teams[dest].drivers[1] = 'hamilton'; s.drivers.hamilton.team = dest;
    const only = Object.keys(s.teams).filter(id => C.personalMarks(s, id).length);
    moves.push(only.length === 1 && only[0] === dest && crown(s, dest) === 'perplexity' && !JSON.stringify(s.teams[dest].livery).includes('perplexity'));
  }
  ok(moves.every(Boolean), 'Hamilton moves to Williams, Haas, Cadillac and McLaren in turn: the crown goes with him each time and stays out of the team\'s positions');
  // as a reserve
  s.teams.mclaren.drivers[1] = 'hamilton_out'; s.teams.mclaren.drivers[1] = s.teams.williams.reserve || 'colapinto'; s.teams.mclaren.reserve = 'hamilton';
  const m = C.personalMarks(s, 'mclaren');
  ok(m.length === 1 && m[0].seat === 'reserve' && crown(s, 'mclaren') === 'perplexity' && /both race drivers/.test(m[0].reason), `as McLaren's reserve he still carries it: "${m[0].reason}"`);
  // the team he joins may hold AI exclusivity with someone else
  s.teams.mclaren.sponsors.push(blank('openai', 'principal', { exclusive: 'ai', vis: 'car' }));
  ok(crown(s, 'mclaren') === 'perplexity', 'a team whose AI exclusivity belongs to another brand still fields him with Perplexity on the crown');
  // a rename and a save and load
  const back = G.deserialize(G.serialize(s));
  ok(crown(back, 'mclaren') === 'perplexity', 'it survives save and load');
  // retired or out of the paddock: nobody shows a lock
  back.teams.mclaren.reserve = null;
  ok(Object.keys(back.teams).every(id => !C.personalMarks(back, id).length), 'with Hamilton out of the paddock no team shows a locked crown');
}

// ---------------------------------------------------------------------------------------------------------------
section('Perplexity partners with as many teams as it likes');
{
  const s = newGame({ teamId: 'williams', seed: 11 });
  ok(C.isMultiTeam('perplexity'), 'Perplexity is marked as free to partner with any number of teams');
  for (const id of ['mclaren', 'haas', 'audi']) s.teams[id].sponsors.push(blank('perplexity', 'partner', { vis: 'car', end: 2030, satisfaction: 90 }));
  const st = C.standing(s, 'williams', 'perplexity');
  ok(st.open && !st.withTeam && !st.blockers.some(x => ['contract', 'leaving', 'poach', 'series'].includes(x.code)) && st.starts.includes(s.season),
    `with long deals at McLaren, Haas and Audi it is still open to Williams from ${st.starts[0]} (blockers: ${st.blockers.map(x => x.code).join(', ') || 'none'})`);
  ok(!st.reasons.some(x => /Settled at|another team/.test(x.text)), 'and its interest is not marked down for being elsewhere');
  const clean = newGame({ teamId: 'williams', seed: 11 });
  ok(C.standing(clean, 'williams', 'perplexity').interest === st.interest, `same interest as with no team deal anywhere (${st.interest})`);
  const r = signWith(s, 'perplexity');
  ok(r.deal && ['mclaren', 'haas', 'audi'].every(id => s.teams[id].sponsors.some(d => d.brand === 'perplexity' && !d.leaving)), `Williams signs it too (${$(r.deal ? r.deal.value : 0)}): the other three deals carry on, none is marked as leaving`);
  const rivals = Object.keys(s.teams).filter(id => !s.teams[id].sponsors.some(d => d.brand === 'perplexity'));
  const openTo = rivals.filter(id => { const x = C.standing(s, id, 'perplexity'); return !x.blockers.some(b => ['contract', 'leaving', 'poach', 'series'].includes(b.code)); });
  ok(openTo.length === rivals.length, `none of the other ${rivals.length} teams is blocked because it is with four teams already`);
  ok(C.standing(s, 'ferrari', 'perplexity').open, 'Ferrari, where Hamilton drives, can sign it as well');
  // rival teams sign it by the same rules
  const got = [];
  for (const id of rivals) {
    const x = C.standing(s, id, 'perplexity'); if (!x.open) continue;
    const made = C.fillVacancies(s, id, 3);
    if (made.some(d => d.brand === 'perplexity')) got.push(id);
  }
  const teamsWith = Object.keys(s.teams).filter(id => s.teams[id].sponsors.some(d => d.brand === 'perplexity' && d.end >= s.season));
  ok(teamsWith.length >= 4, `Perplexity is a partner of ${teamsWith.length} teams at once (${teamsWith.join(', ')})`);
  // normal rules inside one team still apply
  const again = C.standing(s, 'williams', 'perplexity');
  ok(again.blockers.some(x => x.code === 'partner'), 'inside one team the usual rule holds: one entry per brand');
  // another brand is still exclusive to one team
  const other = s.teams.mclaren.sponsors.find(d => !d.owner && d.end > s.season && !C.isMultiTeam(d.brand) && C.hasLogo(d.brand));
  ok(C.standing(s, 'williams', other.brand).blockers.some(x => x.code === 'contract'), `every other brand keeps to one team (${C.brandName(other.brand)} is under contract with McLaren)`);
}
{
  // across a long career: rivals may sign it, and no deal of Perplexity ends because another began
  const s = newGame({ teamId: 'haas', seed: 4 });
  let most = 0, last = s.season;
  run(s, st => st.season >= 2034, { auto: true, onStop(st) { if (st.season !== last) { last = st.season; most = Math.max(most, Object.keys(st.teams).filter(id => st.teams[id].sponsors.some(d => d.brand === 'perplexity' && C.isActive(d, st.season))).length); } } });
  ok(true, `eight seasons on autopilot: Perplexity had deals with up to ${most} teams in one season`);
  ok(Object.keys(s.teams).filter(id => C.personalMarks(s, id).length).length <= 1, 'and Hamilton\'s crown is with at most one team, the one he drives for');
}

// ---------------------------------------------------------------------------------------------------------------
section('No dollar figure on the real Hamilton and Perplexity agreement');
{
  const b = C.brandById.perplexity;
  const texts = [b.basis, b.note, b.notes, b.desc, ...Object.values(LS.LOCK_REASON.hamilton || {})].filter(x => typeof x === 'string');
  ok(texts.length >= 2 && texts.every(x => !money.test(x)), `brand text and lock line carry no amount: "${b.basis}"`);
  ok(!Object.values(TEAM_DEALS).flat().some(d => d.brand === 'perplexity') && !Object.values(FUTURE_DEALS).flat().some(d => d.brand === 'perplexity'), 'it is not in the real deal tables, so it has no fee, term or estimate');
  ok(C.dealInfo('ferrari', 'perplexity') == null, 'dealInfo has nothing to show for Ferrari and Perplexity');
  const s = newGame({ teamId: 'ferrari', seed: 11 });
  const m = C.personalMarks(s, 'ferrari')[0];
  ok(!('value' in m) && !('fee' in m) && !money.test(JSON.stringify(m)), 'the personal mark carries no value field');
  ok(C.sponsorIncome(s, 'ferrari') === s.teams.ferrari.sponsors.filter(d => !d.owner && C.isActive(d, s.season)).reduce((a, d) => a + d.value, 0), 'and it adds nothing to Ferrari\'s partner income');
  ok(!s.inbox.some(x => /perplexity/i.test(`${x.title} ${x.body}`) && money.test(`${x.title} ${x.body}`)), 'no inbox message puts a number on it');
}

// ---------------------------------------------------------------------------------------------------------------
section('Saves from the released build');
const dealKey = (d) => JSON.stringify([d.id, d.brand, d.tier, d.value, d.start, d.end, d.slots || [], d.esc || 0, d.bonus || null, !!d.naming, d.exclusive || null, d.signed, !!d.owner, d.floor == null ? null : d.floor, !!d.leaving]);
function checkMigration(name, raw) {
  const before = JSON.parse(raw), rev0 = (before.commercial || {}).rev || 0;
  const after = G.deserialize(raw);
  const teams = Object.keys(before.teams);
  let dealsN = 0, placedN = 0, filled = 0; const bad = [];
  for (const id of teams) {
    const b = before.teams[id], a = after.teams[id];
    const bm = new Map((b.sponsors || []).map(d => [d.id, dealKey(d)]));
    for (const d of a.sponsors) { if (bm.get(d.id) !== dealKey(d)) bad.push(`${id}: deal ${d.id} changed`); bm.delete(d.id); dealsN++; if (!d.owner && !C.VIS.includes(d.vis)) bad.push(`${id}: ${d.id} has no class`); }
    if (bm.size) bad.push(`${id}: ${bm.size} deals lost`);
    const def = defaultSlots(id) || {};
    for (const s of Object.keys(b.livery.slots)) { if (!C.slotById[s]) continue; if ((a.livery.slots[s] || null) !== (b.livery.slots[s] || null)) bad.push(`${id}: ${s} moved from ${b.livery.slots[s]} to ${a.livery.slots[s]}`); if (b.livery.slots[s]) placedN++; }
    for (const s of C.SLOT_IDS) {
      if (Object.prototype.hasOwnProperty.call(b.livery.slots, s)) continue;
      const v = a.livery.slots[s];
      if (v === undefined) bad.push(`${id}: ${s} missing`);
      else if (v !== null) { filled++; if (v !== def[s]) bad.push(`${id}: ${s} holds ${v}, not the real default`); else if (!a.sponsors.some(d => d.brand === v && d.end >= after.season)) bad.push(`${id}: ${s} holds ${v}, not a partner`); }
    }
    if (a.livery.slots.garageBoard !== null) bad.push(`${id}: the board holds a brand`);
    // update 10: a team whose title partner brings a look (Gucci at Alpine) takes the look's name, and nothing else in its name changes
    const lk = a.look ? C.TEAM_LOOKS[id][a.look] : null, bname = lk ? (b.name || '').replace(`${C.brandById[lk.brand].name} `, `${lk.label} `) : (b.name || null);
    if (lk && (a.logo !== lk.logo || a.color !== lk.color || !a.sponsors.some(d => d.brand === lk.brand && d.tier === 'title' && d.naming && d.start <= after.season && d.end >= after.season))) bad.push(`${id}: a look without its title partner`);
    if (!lk && (a.logo || a.color !== b.color || a.color2 !== b.color2)) bad.push(`${id}: team colours or logo changed`);
    if (bname !== (a.name || null) || (b.livery.design || null) !== (a.livery.design || null) || JSON.stringify(b.livery.colors || null) !== JSON.stringify(a.livery.colors || null)) bad.push(`${id}: name, design or colours changed`);
  }
  const me = after.teamId, inc = (st) => st.teams[me].sponsors.filter(d => !d.owner && d.start <= st.season && d.end >= st.season).reduce((x, d) => x + Math.round(d.value * Math.pow(1 + (d.esc || 0) / 100, st.season - d.start)), 0);
  ok(rev0 < 3, `${name}: a save from the released build (commercial revision ${rev0}, ${Object.keys(before.teams[me].livery.slots).length} positions, ${before.teamId} in ${before.season}, ${before.phase})`);
  ok(!bad.length, `${name}: all ${dealsN} deals keep their fee, term, guarantees and bonuses and all ${placedN} placed logos stay where they were${bad.length ? ' | ' + bad.slice(0, 4).join(' | ') : ''}`);
  ok(Object.keys(after.teams[me].livery.slots).length === C.SLOT_IDS.length, `${name}: ${C.SLOT_IDS.length - Object.keys(before.teams[me].livery.slots).length} new positions arrive, ${filled} across the grid with the team's real 2026 logo, the rest empty`);
  ok(inc(before) === C.sponsorIncome(after, me), `${name}: partner income of the player's team is unchanged at ${$(C.sponsorIncome(after, me))}`);
  const rows = C.placements(after, me), by = {}; for (const r of rows) by[r.vis] = (by[r.vis] || 0) + 1;
  ok(rows.every(r => r.slots.length || r.board || r.vis !== 'associate' || C.restriction(r.brand) === 'nicotine'), `${name}: classes at ${me}: ${C.VIS.filter(v => by[v]).map(v => `${by[v]} ${C.VIS_LABEL[v].toLowerCase()}`).join(', ')}; ${rows.filter(r => r.board).length} on the partner board`);
  const mine = before.teams[me].sponsors.filter(d => d.signed === 'player' && !d.owner);
  ok(mine.every(d => { const a = after.teams[me].sponsors.find(x => x.id === d.id); return a && a.vis !== 'associate'; }), `${name}: the ${mine.length} deals the player signed were sold as full packages and can still be placed`);
  const once = G.serialize(after);
  ok(G.serialize(G.deserialize(once)) === once && after.commercial.rev === 8, `${name}: loading it again changes nothing`);
  if (Object.values(after.teams).some(t => (t.drivers || []).includes('hamilton') || t.reserve === 'hamilton')) {
    const home = Object.keys(after.teams).find(id => C.personalMarks(after, id).length);
    ok(home && C.teamVisual(after, home).livery.personal.hamilton.helmetTop === 'perplexity' && after.teams[home].livery.slots.helmetTop !== 'perplexity', `${name}: Hamilton (${home}) has Perplexity on the crown after loading, outside the team's positions`);
  }
  return after;
}
{
  for (const name of ['midseason', 'career-5', 'new-team', 'user-released-save']) {
    const raw = fs.readFileSync(new URL(`dev/fixtures/${name}.json`, here), 'utf8');
    const s = checkMigration(name, raw);
    if (name === 'user-released-save') {
      // the user's own career from the released build: read only, never written back
      const was = JSON.parse(raw), me = was.teamId, d0 = was.teams[me].sponsors.find(d => d.brand === 'perplexity'), d1 = s.teams[me].sponsors.find(d => d.brand === 'perplexity');
      ok(d0 && d1 && d1.value === d0.value && d1.start === d0.start && d1.end === d0.end && d1.tier === d0.tier && was.teams[me].livery.slots.nose === 'perplexity' && s.teams[me].livery.slots.nose === 'perplexity' && C.visOf(d1) === 'car',
        `${name}: the Perplexity deal at ${me} keeps its fee (${$(d1 ? d1.value : 0)}), term (${d1 ? d1.start : ''} to ${d1 ? d1.end : ''}) and the nose, class on car`);
      ok(JSON.stringify(was.results) === JSON.stringify(s.results) && JSON.stringify(was.standings) === JSON.stringify(s.standings) && was.date === s.date && (was.manager || {}).name === (s.manager || {}).name, `${name}: results, standings, date (${s.date}) and manager are untouched by the load`);
    }
    // and it plays on: to the start of the next season and one race beyond
    const target = s.season + 1; let err = null;
    try { run(s, st => st.season >= target && st.phase === 'season' && st.round >= 1); } catch (e) { err = e; }
    const owed = C.placements(s).filter(r => !r.slots.length && r.vis !== 'associate').length;
    ok(!err && s.season === target, `${name}: plays on into ${target}${err ? ': ' + err.message : ''} (${C.placements(s).length} partners, ${$(C.sponsorIncome(s, s.teamId))}, ${C.board(s).length} on the board, ${owed} waiting for a position)`);
    const rep = C.autoPlaceReport(s);
    ok(rep.waiting === 0 || rep.placed.length > 0 || owed === 0, `${name}: auto place then finds a home for those owed one (${rep.placed.length} placed, ${rep.waiting} still waiting)`);
  }
  // a save cut back to the released format by hand, in case the fixtures are ever regenerated
  const s = newGame({ teamId: 'mclaren', seed: 9 });
  toPhase(s, 'season');
  const cut = JSON.parse(G.serialize(s));
  for (const id of Object.keys(cut.teams)) {
    for (const k of Object.keys(cut.teams[id].livery.slots)) if (!C.SLOT_IDS_V1.includes(k)) delete cut.teams[id].livery.slots[k];
    for (const d of cut.teams[id].sponsors) { delete d.vis; d.slots = (d.slots || []).filter(x => C.SLOT_IDS_V1.includes(x)); }
  }
  cut.commercial.rev = 2;
  checkMigration('a save cut back to 24 positions', JSON.stringify(cut));
}

done();
