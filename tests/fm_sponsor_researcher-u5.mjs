// Update 5 (28 Nov): the brands the user asked for, more of the same kind, JPMorgan and Chase, Rivian.
// Run: NODE_PATH=/home/user/node_modules node tests/fm_sponsor_researcher-u5.mjs
// Part 1 reads the data only. Part 2 reads the market for a released save and two new careers (the commercial code is
// fm_commercial_dept's; this file only reads it). A brand without a logo file is not offered by the game, so a missing
// logo is a failure here: the eleven named brands must have one, an extra without one must leave js/data/sponsors.js.
import fs from 'node:fs';
import { BRANDS, SECTORS, TEAM_DEALS, FUTURE_DEALS, brandById, sectorById } from '../js/data/sponsors.js';
import { ENGINES } from '../js/data/paddock.js';
import * as BA from '../js/data/brand-assets.js';
import * as G from '../js/mgr/game.js';
import * as C from '../js/mgr/commercial.js';
import { U5_NAMED, U5_EXTRA } from './fm_sponsor_researcher-u5-ids.mjs';

let failed = 0, passed = 0;
const ok = (cond, msg) => { if (cond) passed++; else { failed++; console.log('  FAIL ' + msg); } };
const U5 = [...U5_NAMED, ...U5_EXTRA];
const M = (n) => '$' + (n / 1e6).toFixed(1) + 'M';

// ---------- 1. data
console.log('1. data');
ok(U5_NAMED.length === 11, 'eleven named brands');
ok(new Set(BRANDS.map(b => b.id)).size === BRANDS.length, 'brand ids are unique');
ok(new Set(BRANDS.map(b => b.name.toLowerCase())).size === BRANDS.length, 'brand names are unique');
const inDeals = new Set([...Object.values(TEAM_DEALS), ...Object.values(FUTURE_DEALS)].flat().map(d => d.brand));
const FIT_WORDS = new Set(BRANDS.filter(b => !U5.includes(b.id)).flatMap(b => b.fit));
for (const id of U5) {
  const b = brandById[id];
  ok(!!b, `${id} exists`); if (!b) continue;
  ok(!!sectorById[b.sector], `${id} sector ${b.sector} is known`);
  ok(Number.isInteger(b.tier) && b.tier >= 1 && b.tier <= 5, `${id} tier`);
  ok(/^[a-z]{2}$/.test(b.cc), `${id} country code`);
  ok(/^#[0-9A-F]{6}$/.test(b.color), `${id} colour ${b.color}`);
  ok(Number.isInteger(b.budget) && b.budget >= 3e6 && b.budget <= 80e6, `${id} budget ${M(b.budget)} is in the range for a brand with no F1 deal`);
  ok(b.appetite >= 50 && b.appetite <= 80, `${id} appetite ${b.appetite}: keen enough to sign, below the brands already in the sport`);
  ok(b.inF1 === null && !inDeals.has(id), `${id} holds no team or series deal in the data`);
  ok(!b.auto && !b.engine, `${id} is not a car maker`);
  ok(b.fit.length >= 3 && b.fit.every(f => FIT_WORDS.has(f)), `${id} fit words are ones the game already scores: ${b.fit.filter(f => !FIT_WORDS.has(f)).join(' ')}`);
  ok(b.basis.length <= 130 && /\.$/.test(b.basis) && !/[\u2013\u2014!]/.test(b.basis), `${id} basis text (${b.basis.length} chars)`);
  ok(!/\$\s?\d/.test(b.basis) || id === 'helsing', `${id} basis carries no money figure`);
}
// sector
const def = sectorById.defence;
ok(def && def.exclusive === false && !def.restricted, 'sector defence exists, not exclusive, no market restriction');
ok(['anduril', 'valarian', 'helsing', 'shieldai', 'baesystems'].every(id => !brandById[id] || brandById[id].sector === 'defence'), 'defence brands sit in the defence sector');
ok(SECTORS.filter(s => s.id === 'defence').length === 1, 'defence listed once');
// groups: brands of one company share one id
const GROUPS = {
  kering: ['kering', 'gucci', 'saintlaurent', 'mauijim'], jpmorganchase: ['jpmorgan', 'chase'], richemont: ['iwc', 'cartier', 'jaegerlecoultre', 'vacheronconstantin'],
  lvmh: ['zenith', 'tagheuer', 'hublot', 'louisvuitton'], capitalone: ['capitalone', 'brex'], seiko: ['grandseiko'], fastretailing: ['theory'],
};
for (const [g, ids] of Object.entries(GROUPS)) for (const id of ids) if (brandById[id]) ok(brandById[id].group === g, `${id} is in group ${g} (has ${brandById[id].group})`);
for (const id of ['patekphilippe', 'audemarspiguet', 'chopard', 'hermes', 'on', 'anduril', 'valarian', 'paloaltonetworks', 'ramp', 'juliusbaer', 'pictet', 'burberry'])
  if (brandById[id]) ok(!brandById[id].group, `${id} is independent: no group`);
// JPMorgan and Chase: two brands of one company
const jpm = brandById.jpmorgan, chase = brandById.chase;
ok(jpm && chase && jpm.id !== chase.id && jpm.name !== chase.name, 'J.P. Morgan and Chase are two brands');
ok(jpm.group === 'jpmorganchase' && chase.group === 'jpmorganchase' && jpm.sector === chase.sector, 'one company, one sector: the same-group rule keeps them from blocking each other');
ok(jpm.appetite >= 60 && chase.appetite >= 60 && !inDeals.has('jpmorgan') && !inDeals.has('chase'), 'both are keen prospects with no team deal');
// Gucci and Kering
const gucciDeal = (FUTURE_DEALS.alpine || []).find(d => d.brand === 'gucci');
ok(gucciDeal && gucciDeal.tier === 'title' && gucciDeal.start === 2027, 'the real Gucci title deal with Alpine from 2027 is untouched');
ok(brandById.gucci.budget >= gucciDeal.value, `Gucci budget ${M(brandById.gucci.budget)} covers its real title deal ${M(gucciDeal.value)}`);
// Rivian
const riv = brandById.rivian, rivEngine = ENGINES.find(e => e.id === 'rivian');
ok(riv.auto === true && riv.sector === 'automotive' && riv.engine === 'rivian', 'Rivian is a car maker tied to engine rivian');
ok(riv.appetite >= 85 && riv.budget >= 50e6 && riv.tier <= 2, `Rivian is a keen prospect: appetite ${riv.appetite}, budget ${M(riv.budget)}`);
ok(!rivEngine || rivEngine.brand === 'rivian', 'paddock engine rivian points at brand rivian');
if (!rivEngine) console.log('  note: paddock.js has no engine rivian yet (fm_car_dept)');

// ---------- 2. logos and market
console.log('2. logos and market');
const noLogo = U5.filter(id => brandById[id] && !BA.hasBrandLogo(id));
ok(!noLogo.some(id => U5_NAMED.includes(id)), `every named brand has a logo file. Missing: ${noLogo.filter(id => U5_NAMED.includes(id)).join(' ')}`);
ok(!noLogo.some(id => U5_EXTRA.includes(id)), `every extra has a logo file (an extra without one must be removed). Missing: ${noLogo.filter(id => U5_EXTRA.includes(id)).join(' ')}`);
// FM_U5_STUB=1 lends the missing ones another brand's entry, in memory only, to read the market before the files land
if (process.env.FM_U5_STUB) { for (const id of noLogo) BA.BRAND_LOGO[id] = BA.BRAND_LOGO.adidas; console.log(`  STUB logos in memory for: ${noLogo.join(' ') || 'none'}`); }
const live = U5.filter(id => brandById[id] && BA.hasBrandLogo(id));

G.setStrict(true);
const TIER_RANK = { title: 0, principal: 1, partner: 2, supplier: 3 };
// exclusivity that is real and expected: these may be shut at this team, for this reason only
const MAY_SHUT = { astonmartin: { adyen: /payments exclusivity/ } };
function market(label, state) {
  const all = C.prospects(state, state.teamId), by = new Map(all.map(p => [p.brand, p]));
  let open = 0;
  for (const id of live) {
    const p = by.get(id);
    ok(!!p, `${label}: ${id} is in the prospect list`); if (!p) continue;
    const allow = (MAY_SHUT[state.teamId] || {})[id];
    if (!p.open && allow) { ok(p.blockers.some(t => allow.test(t)), `${label}: ${id} is shut only by ${allow}: ${p.blockers.join(' | ')}`); continue; }
    ok(p.open, `${label}: ${id} is open to talks: ${p.blockers.join(' | ')}`);
    ok(p.interest >= 25, `${label}: ${id} interest ${p.interest}`);
    ok(TIER_RANK[p.tier] <= 2, `${label}: ${id} opens at official partner level or above (${p.tier})`);
    ok(p.estValue[0] >= 1e6 && p.estValue[1] <= 40e6 && p.estValue[0] <= brandById[id].budget, `${label}: ${id} estimate ${M(p.estValue[0])} to ${M(p.estValue[1])} fits its budget ${M(brandById[id].budget)}`);
    if (p.open) open++;
  }
  console.log(`  ${label}: ${open} of ${live.length} new brands open to talks, ${all.length} prospects in all`);
  return by;
}
// a career saved by the released build, before these brands existed
const raw = fs.readFileSync(new URL('../dev/fixtures/user-released-save.json', import.meta.url), 'utf8');
ok(U5.every(id => !JSON.parse(raw).brands[id]), 'the released save knows nothing of the new brands');
const old = G.deserialize(raw);
ok(old.teamId === 'astonmartin', 'released save is the Aston Martin career');
const byOld = market('released save, Aston Martin', old);
const rOld = byOld.get('rivian');
ok(rOld && !rOld.open && rOld.blockers.some(t => /car maker/.test(t)), 'Aston Martin, a car maker, cannot sign Rivian (the existing rival marque rule)');
for (const id of ['jpmorgan', 'chase']) ok(byOld.get(id) && byOld.get(id).open && byOld.get(id).tier === 'principal', `released save: ${id} is open at principal level`);
// the save round-trips with the new brands in play
const again = G.deserialize(G.serialize(old));
ok(C.prospects(again, again.teamId).length === byOld.size, 'the migrated save writes and loads again with the same market');

const wil = G.newGame({ teamId: 'williams', seed: 11 });
const byWil = market('new career, Williams', wil);
ok(byWil.get('rivian') && byWil.get('rivian').open && byWil.get('rivian').tier === 'principal', 'Williams can talk to Rivian at principal level');
market('new career, Haas', G.newGame({ teamId: 'haas', seed: 11 }));

// Kering next to the real Gucci deal
const alp = G.newGame({ teamId: 'alpine', seed: 11 });
const gd = alp.teams.alpine.sponsors.find(d => d.brand === 'gucci');
ok(gd && gd.tier === 'title' && gd.start === 2027, 'Alpine career: the Gucci title deal for 2027 is signed and waiting');
if (BA.hasBrandLogo('kering')) {
  const st = C.standing(alp, 'alpine', 'kering');
  ok(st.open && !st.blockers.some(x => x.hard), `Alpine can talk to Kering while Gucci holds the title: ${st.blockers.map(x => x.text).join(' | ')}`);
  ok(TIER_RANK[st.maxTier] <= 1, `Kering can go to principal level at Alpine beside its own house (${st.maxTier})`);
  const el = C.standing(wil, 'williams', 'kering');
  ok(el.open, 'Kering the group is free to talk to another team: only the brand Gucci is under contract with Alpine');
}
ok(C.standing(wil, 'williams', 'gucci').blockers.some(x => x.hard && /Alpine/.test(x.text)), 'Gucci itself stays tied to Alpine');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
