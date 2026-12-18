// Commercial department, update 12 (fm_commercial_dept): a twelfth team. Which brands would be its title partner and what they
// pay, the commercial side of the entry (title deal, starting partners, positions, livery record), fees for the months before
// the entry, and a grid of 12 through two full seasons. A career that never founds a team keeps the tables it had with 11.
// Run: NODE_PATH=/home/user/node_modules node tests/fm_commercial_dept-u12.mjs      (about a minute)
// dev/fixtures/fm_commercial_dept-u11-user.json is a copy of a real save from the released game. dev/ does not ship; the part
// that needs it says so and is skipped when the file is not there.
import fs from 'node:fs';
import { G, S, C, ok, done, newGame, run } from './fm_commercial_dept-helpers.mjs';
import { isSeries } from '../js/mgr/commercial/data.js';

const $ = (n) => `$${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)}M`;
const section = (t) => console.log(`\n${t}`);
const FX = new URL('../dev/fixtures/', import.meta.url);
const rawOf = (name) => { try { return fs.readFileSync(new URL(`fm_commercial_dept-${name}.json`, FX), 'utf8'); } catch (e) { return null; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const strip = (t) => t.replace(/"updated":\d+/g, '');
const roundTrip = (s) => { const t = G.serialize(s); return strip(G.serialize(G.deserialize(t))) === strip(t); };
const ID = 'team12';
const active = (s, id = ID, season = s.season) => s.teams[id].sponsors.filter(d => !d.owner && C.isActive(d, season));
const count = (list) => { const n = { title: 0, principal: 0, partner: 0, supplier: 0 }; for (const d of list) n[d.tier]++; return n; };
const formFor = (s, o, extra = {}) => ({ name: 'Apex Grand Prix', short: 'Apex', code: 'APX', engine: o.engines.find(e => e.ok).id, title: o.titles.find(x => x.ok).brand,
  livery: { mode: 'auto', follow: 'title' }, manage: false, ...extra });
/** Every guaranteed position of every running deal of a team carries that partner's logo. */
const allPlaced = (s, id, season) => active(s, id, season).every(d => (d.slots || []).every(sl => s.teams[id].livery.slots[sl] === d.brand));
const crown = (s) => { const ham = Object.keys(s.teams).find(t => (s.teams[t].drivers || []).includes('hamilton')); if (!ham) return null;
  return C.personalMarks(s, ham).some(m => m.driver === 'hamilton' && m.brand === 'perplexity' && m.slot === 'helmetTop') && ((C.teamVisual(s, ham).livery.personal || {}).hamilton || {}).helmetTop === 'perplexity'; };

section('A career with 11 teams keeps its tables');
{
  const s = newGame();
  ok(S.teamIds(s).length === 11 && !s.commercial.arrears && !s.customTeams?.length, 'a new career has 11 teams, no founded team and no fees in arrears');
  // the position a team is expected to finish in, as the released build computed it for 11 teams
  ok(S.teamIds(s).every(id => Math.abs(C.expectedPos(s, id) - (1 + (100 - s.teams[id].form.prestige) / 8.8)) < 1e-9), 'expected finishing positions are the 11 team figures, team by team');
  const before = JSON.stringify(s);
  const list = C.entryTitles(s, s.season), again = C.entryTitles(s, s.season);
  ok(JSON.stringify(s) === before, 'asking which brands would back a new team changes nothing in the career');
  ok(same(list, again), 'asked twice on the same day, the list is the same');
  const o = G.teamEntryOptions(s), pv = G.previewTeam(s, formFor(s, o));
  ok(pv.ok && JSON.stringify(s) === before && S.teamIds(s).length === 11, 'a preview of the entry leaves the career as it was');
}

section('Title partners for a new team');
{
  const s = newGame(), season = s.season, list = C.entryTitles(s, season);
  const yes = list.filter(x => x.ok), no = list.filter(x => !x.ok);
  console.log(`  ${yes.length} would sign, ${no.length} listed with a reason. Fees ${$(Math.min(...yes.map(x => x.fee)))} to ${$(Math.max(...yes.map(x => x.fee)))} a year.`);
  console.log(`  first five: ${yes.slice(0, 5).map(x => `${x.name} ${$(x.fee)} for ${x.years} years`).join(', ')}`);
  ok(yes.length >= 40, `at least 40 brands would be title partner (${yes.length})`);
  ok(list.findIndex(x => !x.ok) === -1 || list.findIndex(x => !x.ok) === yes.length, 'the brands that would sign come first');
  ok(list.every(x => x.brand && C.brandById[x.brand] && x.name === C.brandName(x.brand) && C.hasLogo(x.brand)), 'every row is a real brand of the game with a logo');
  ok(yes.every(x => x.fee >= 1e6 && Number.isInteger(x.fee) && x.years >= 2 && x.years <= 5 && x.sector && !x.reason), 'a brand that would sign has a whole dollar fee, a term of 2 to 5 years and a sector');
  ok(no.every(x => x.reason && !/[!\u2014]/.test(x.reason) && x.fee >= 1e6 && x.years >= 2), 'a brand that would not sign says why, in plain words, next to what it would pay if it were free');
  const lo = Math.min(...yes.map(x => x.fee)), hi = Math.max(...yes.map(x => x.fee));
  const haas = active(s, 'haas').find(d => d.tier === 'title'), top = Math.max(...S.teamIds(s).map(id => (active(s, id).find(d => d.tier === 'title') || { value: 0 }).value));
  ok(lo >= 8e6 && hi <= top, `fees sit in the range of the grid: ${$(lo)} to ${$(hi)}, the largest title fee of a real team is ${$(top)}${haas ? `, Haas ${$(haas.value)}` : ''}`);
  // nobody that is tied to another team, owns one, or may not advertise
  // (series partners and kit suppliers may back several teams, as everywhere in the game)
  const idx = new Map(); for (const id of S.teamIds(s)) for (const d of s.teams[id].sponsors) if (d.end >= season && !C.isMultiTeam(d.brand) && !isSeries(d.brand)) idx.set(d.brand, id);
  ok(yes.every(x => !idx.has(x.brand)), 'no brand in the list is under contract with a team for that season');
  ok(yes.filter(x => isSeries(x.brand) || C.isMultiTeam(x.brand)).every(x => !S.teamIds(s).some(id => s.teams[id].sponsors.some(d => d.brand === x.brand && d.end >= season && C.tierRank(d.tier) <= 1))), 'a series partner in the list is nowhere a title or principal partner');
  ok(yes.every(x => !/tobacco|nicotine/i.test(x.sector)), 'no tobacco or nicotine brand is offered');
  ok(new Set(list.map(x => x.brand)).size === list.length, 'each brand is listed once');
  ok(same(G.teamEntryOptions(s).titles, list), 'the list the builder shows is this list');
}

section('The entry, before the first race of the career');
{
  const s = newGame({ seed: 7 }), o = G.teamEntryOptions(s), form = formFor(s, o, { title: o.titles.filter(x => x.ok)[1].brand });
  const row = o.titles.find(x => x.brand === form.title), others = JSON.stringify(Object.fromEntries(Object.keys(s.teams).map(id => [id, [s.teams[id].sponsors, s.teams[id].livery]])));
  const r = G.foundTeam(s, form);
  ok(r.ok && S.teamIds(s).length === 12 && !!s.teams[ID], 'the team is founded and the grid has 12 teams');
  const t = s.teams[ID], season = t.since, list = active(s, ID, season), title = list.find(d => d.tier === 'title');
  ok(title && title.brand === form.title && title.value === row.fee && title.end - title.start + 1 === row.years && title.start === season, `the title deal is the one in the list: ${C.brandName(form.title)}, ${$(row.fee)} a year for ${row.years} years`);
  ok(title.naming === false && t.name === 'Apex Grand Prix' && C.teamName(s, ID).name === 'Apex Grand Prix', 'the name the founder typed stands: the title partner has no naming rights');
  ok(['sidepod', 'engineCover', 'rearWing', 'suitChest'].every(sl => title.slots.includes(sl) && t.livery.slots[sl] === title.brand), 'the title partner is on the sidepod, the engine cover, the rear wing and the chest of the race suit');
  ok(title.board === 'top' && C.boardRows(s, ID).top.some(x => x.brand === title.brand && x.paid), 'and heads the partner board, in the headline row');
  ok(same(count(list), C.ENTRY_START), `it opens with ${list.length} partners: ${list.map(d => C.brandName(d.brand)).join(', ')}`);
  ok(same(s.commercial.base[ID], C.ENTRY_BASE), 'its commercial team builds towards 1 title, 2 principal, 6 official partners and 2 suppliers');
  ok(allPlaced(s, ID, season) && C.SLOT_IDS.every(sl => sl in t.livery.slots), 'every guaranteed position carries its partner, and the livery record knows every position');
  ok(list.every(d => C.brandById[d.brand] && C.hasLogo(d.brand)) && new Set(list.map(d => d.brand)).size === list.length, 'every partner is a real brand with a logo, none twice');
  ok(t.livery.design && t.livery.design !== 'real' && C.designs(s, ID).every(d => d.id !== 'real') && C.designs(s, ID).some(d => d.id === t.livery.design), 'the car wears one of the generic designs: a founded team has no 2026 race livery to choose');
  const inc = C.sponsorIncome(s, ID, season), least = Math.min(...S.teamIds(s).filter(id => id !== ID).map(id => C.sponsorIncome(s, id, season)));
  ok(inc > 25e6 && inc < least, `partner income ${$(inc)} a year, below the smallest real team (${$(least)})`);
  ok(!s.commercial.arrears || !s.commercial.arrears[ID], 'entered before the first monthly payment of the year: no fees are owed for earlier months');
  ok(same(JSON.parse(others), Object.fromEntries(Object.keys(s.teams).filter(id => id !== ID).map(id => [id, [s.teams[id].sponsors, s.teams[id].livery]]))), 'no other team lost a partner or a position to the entry');
  ok(C.entryTitles(s, season).find(x => x.brand === form.title) === undefined || C.entryTitles(s, season).find(x => x.brand === form.title).fee === row.fee, 'asked again after the entry, the brand quotes the same fee');
  ok(crown(s) === true, "Hamilton's helmet crown is Perplexity");
  ok(roundTrip(s), 'the career saves and loads unchanged');
  // the new team is a team like any other for the department
  const lim = C.levelLimits(s, ID, season), op = C.openPositions(s, ID, {});
  ok(lim.find(x => x.id === 'principal').limit === C.TIER_CAPACITY.principal && op.total > 40 && op.board.row.free === C.BOARD.row.places && op.board.top.free < C.BOARD.top.places, `limits and open positions answer for it: ${op.total} positions open, ${op.board.top.free} of 8 headline and ${op.board.row.free} of 52 standard places free`);
  ok(C.expectedPos(s, ID) > 11 && C.expectedPos(s, ID) <= 12 && S.teamIds(s).every(id => C.expectedPos(s, id) >= 1 && C.expectedPos(s, id) <= 12), 'expected finishing positions cover a grid of 12');
  ok(C.stature(s, ID) >= 0 && C.stature(s, ID) < Math.min(...S.teamIds(s).filter(id => id !== ID).map(id => C.stature(s, id))), 'a team that has not raced has the least pull on brands');
}

section('The entry with the year under way (a copy of a real career, 5 March 2027)');
{
  const raw = rawOf('u11-user');
  if (!raw) console.log('  skipped: dev/fixtures/fm_commercial_dept-u11-user.json is not here');
  else {
    const s = G.deserialize(raw), me = s.teamId, mine = JSON.stringify([s.teams[me].sponsors, s.teams[me].livery, s.teams[me].finance.cash]);
    const o = G.teamEntryOptions(s), form = formFor(s, o, { manage: true }), row = o.titles.find(x => x.brand === form.title);
    console.log(`  ${s.date}, ${s.phase}: ${o.titles.filter(x => x.ok).length} brands would sign, best ${row.name} at ${$(row.fee)} for ${row.years} years`);
    const blocked = o.titles.filter(x => !x.ok).slice(0, 3); if (blocked.length) console.log(`  not available: ${blocked.map(x => `${x.name} (${x.reason})`).join(' ')}`);
    ok(o.titles.filter(x => x.ok).every(x => !s.teams[me].sponsors.some(d => d.brand === x.brand && d.end >= o.season && !C.isMultiTeam(x.brand) && !isSeries(x.brand))), "none of the player's own partners is offered to the new team");
    const r = G.foundTeam(s, form);
    ok(r.ok && s.teamId === ID && same(JSON.parse(mine), [s.teams[me].sponsors, s.teams[me].livery, s.teams[me].finance.cash]), "the player moves to the new team; the partners, positions and cash of the team left behind are untouched");
    const t = s.teams[ID], inc = C.sponsorIncome(s, ID, t.since), a = (s.commercial.arrears || {})[ID];
    ok(a && a.season === 2027 && a.label === 'Partner fees, January to March 2027' && a.amount > 0 && Math.abs(a.amount - inc * 3 / 12) <= 12, `the three monthly payments of 2027 that were made before the entry are owed: ${a ? $(a.amount) : 'none'} of ${$(inc)} a year`);
    ok(roundTrip(s), 'the career saves and loads unchanged with fees in arrears');
    const paid0 = t.finance.season.income.sponsors || 0;
    run(s, x => x.date >= '2027-04-02', { auto: true });
    const got = (s.teams[ID].finance.season.income.sponsors || 0) - paid0, line = s.teams[ID].finance.ledger.find(l => l.label === a.label);
    ok(!(s.commercial.arrears || {})[ID] && line && line.amount === a.amount, `they arrive with the April payment as one line: ${line ? `${line.label}, ${$(line.amount)}` : 'missing'}`);
    const incNow = C.sponsorIncome(s, ID);                 // the player's commercial team (on autopilot here) signs more partners in March
    ok(got >= a.amount + inc / 12 - 12 && got <= a.amount + incNow / 12 + 12, `by 2 April the team has been paid ${$(got)}: the arrears and one month (${$(inc / 12)} at the entry, ${$(incNow / 12)} with the partners signed since)`);
    run(s, x => x.season === 2027 && x.phase === 'offseason', { auto: true });
    const year = s.teams[ID].finance.season.income.sponsors || 0;
    ok(year >= inc * 0.99, `over the whole of 2027 it is paid ${$(year)}, the full ${$(inc)} of its opening partners or more`);
    ok(crown(s) !== false, "Hamilton's helmet crown is Perplexity");
  }
}

section('Twelve teams, two full seasons, the new team run by the game');
{
  const s = newGame({ seed: 7 }), o = G.teamEntryOptions(s);
  ok(G.foundTeam(s, formFor(s, o)).ok, 'founded in the first pre-season');
  const first = s.season, inc0 = C.sponsorIncome(s, ID, first);
  let bad = '', months = 0;
  const check = (x) => { if (x.teams[ID] && S.onGrid(x, ID)) { if (!active(x).some(d => d.tier === 'title')) bad = bad || `${x.date}: no title partner`; if (!allPlaced(x, ID, x.season) && x.phase !== 'offseason') bad = bad || `${x.date}: a guaranteed position is empty`; } };
  run(s, x => { check(x); return x.season >= first + 2 && x.phase === 'season'; }, { auto: true });
  ok(!bad, `the new team has a title partner and every guaranteed position filled on every day checked${bad ? ` (${bad})` : ''}`);
  ok(S.teamIds(s).length === 12 && s.season === first + 2, `two seasons run with no error: it is ${s.date}`);
  const now = active(s), n = count(now), inc = C.sponsorIncome(s, ID);
  console.log(`  partner income ${$(inc0)} at the entry, ${$(inc)} in ${s.season}: ${now.map(d => `${C.brandName(d.brand)} ${$(d.value)}`).join(', ')}`);
  ok(n.title === 1 && n.principal >= 1 && now.length >= 8 && now.length <= 11, `its commercial team has grown to ${now.length} partners (${n.principal} principal, ${n.partner} official, ${n.supplier} suppliers)`);
  ok(inc > inc0 && inc < 90e6, `income grew from ${$(inc0)} to ${$(inc)} and stays that of a small team`);
  ok(S.teamIds(s).every(id => active(s, id).length > 0 && C.sponsorIncome(s, id) > 0), 'every team on the grid has partners and an income');
  const hist = s.teams[ID].finance.history || [];
  ok(hist.length < 1 || hist.every(h => !h.income || (h.income.sponsors || 0) > 0), 'the new team was paid by its partners in every season on record');
  ok(!(s.commercial.arrears || {})[ID], 'no fees are left in arrears');
  ok(S.teamIds(s).every(id => C.expectedPos(s, id) >= 1 && C.expectedPos(s, id) <= 12), 'expected finishing positions stay inside the grid of 12');
  ok(crown(s) !== false, "Hamilton's helmet crown is Perplexity");
  ok(roundTrip(s), 'the career saves and loads unchanged');
}

section('Twelve teams, two full seasons, the new team run by the player (founded in the off-season)');
{
  const s = newGame({ seed: 7 });
  run(s, x => x.phase === 'offseason', { auto: true });
  const o = G.teamEntryOptions(s), form = formFor(s, o, { manage: true }), row = o.titles.find(x => x.brand === form.title);
  ok(o.season === s.season + 1, `in the off-season the entry is for ${o.season}`);
  const r = G.foundTeam(s, form);
  ok(r.ok && s.teamId === ID, 'the player founds the team and runs it');
  const t = s.teams[ID], title = t.sponsors.find(d => d.tier === 'title');
  ok(title && title.value === row.fee && title.start === o.season && !(s.commercial.arrears || {})[ID], `the title deal starts in ${o.season} at the listed ${$(row.fee)}, with nothing in arrears`);
  ok(C.sponsorIncome(s, ID, s.season) === 0 && C.sponsorIncome(s, ID, o.season) > 25e6, 'no partner pays for the season it did not race, all pay from the first');
  // the screens' queries answer for the player's new team
  const can = C.canRename(s), op = C.openPositions(s, ID, { market: true });
  ok(!can.ok && /without naming rights/.test(can.reason) && new RegExp(`from ${title.end + 1}`).test(can.reason) && !/[!\u2014]/.test(can.reason), `the team name tab says where the name stands: "${can.reason}"`);
  ok(C.layoutOpen(s) && C.designs(s).length >= 2 && C.setDesign(s, C.designs(s).find(d => d.id !== t.livery.design).id).ok && !C.setDesign(s, 'real').ok, 'the player can change the design in the off-season, and cannot choose a 2026 race livery');
  ok(C.setColors(s, { base: '#101820', secondary: '#F2F2F2', accent: '#FF5A00' }).ok && C.teamVisual(s, ID).livery.colors.base === '#101820' && C.teamVisual(s, ID).name === 'Apex Grand Prix', 'and repaint the car in three colours');
  ok(op.total > 40 && C.prospects(s).filter(x => x.open).length >= 40 && C.portfolio(s).length >= 6, `${op.total} positions are open to sell, ${C.prospects(s).filter(x => x.open).length} brands are in the market, ${C.portfolio(s).length} deals are in the portfolio`);
  // a deal the player makes at the new team
  const cand = C.prospects(s).filter(x => x.open && x.tier === 'partner')[0];
  if (cand) { const talk = C.openTalks(s, cand.brand), ans = C.propose(s, talk, { ...talk.ask });
    ok(talk.teamId === ID && ans.status === 'accepted', `${C.brandName(cand.brand)} sits down with the new team and accepts its own opening terms (${$(talk.ask.value)} a year)`);
    const d = C.sign(s, talk);
    ok(d && d.ok !== false && s.teams[ID].sponsors.some(x => x.brand === cand.brand && x.signed === 'player'), 'and the deal is signed by the player'); }
  const first = o.season;
  run(s, x => x.season >= first + 2 && x.phase === 'season', { auto: true });
  const now = active(s), inc = C.sponsorIncome(s, ID);
  ok(S.teamIds(s).length === 12 && s.season === first + 2, `two seasons run with no error: it is ${s.date}`);
  ok(now.some(d => d.tier === 'title') && now.length >= 6 && inc > 25e6, `in ${s.season} the player's team has ${now.length} partners paying ${$(inc)} a year`);
  ok(allPlaced(s, ID, s.season), 'every guaranteed position carries its partner');
  ok(roundTrip(s), 'the career saves and loads unchanged');
}

section('The name, when a founded team sells it');
{
  const s = newGame({ seed: 7 }), o = G.teamEntryOptions(s);
  G.foundTeam(s, formFor(s, o, { manage: true }));
  const title = s.teams[ID].sponsors.find(d => d.tier === 'title'), brand = C.brandName(title.brand);
  title.naming = true;                                   // the title partner buys the name
  const names = C.nameSuggestions(s), can = C.canRename(s);
  ok(can.ok && names[0] === `${brand} Apex Grand Prix` && names.every(n => n.includes(brand)), `the suggested names carry the partner and the founder's name: ${names.join(', ')}`);
  const rn = C.renameTeam(s, { name: names[0], short: 'Apex' });
  ok(rn.ok && C.teamName(s, ID).name === `${brand} Apex Grand Prix`, 'the team can take that name');
  ok(!C.renameTeam(s, { name: 'Apex Grand Prix', short: 'Apex' }).ok, 'and cannot drop the partner from it while the partner pays for the name');
  ok(roundTrip(s), 'the career saves and loads unchanged');
}

done();
