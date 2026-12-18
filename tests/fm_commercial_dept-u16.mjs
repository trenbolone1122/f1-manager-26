// Commercial department, update 16 (fm_commercial_dept): partner fees follow the market and the team. The fee index (an
// estimate: 9 percent a year to 2030, 6 after), the team's form (the last two seasons and the one in progress), what a
// renewal starts from (what the partner pays today), outside bids against the team's fair value, and the load step that quotes
// unanswered talks again. Signed deals, rival deals and placed logos never move.
// Run: NODE_PATH=/home/user/node_modules node tests/fm_commercial_dept-u16.mjs
// dev/fixtures/fm_commercial_dept-u16-user.json is a copy of a real save from the released game (Aston Martin, June 2028,
// fourth with a win after finishing 11th and 7th). dev/ does not ship; the parts that need it are skipped without it.
import fs from 'node:fs';
import { G, S, C, ok, done, newGame, run, toSeason, toPhase } from './fm_commercial_dept-helpers.mjs';
import * as MK from '../js/mgr/commercial/market.js';
import { brandIndex } from '../js/mgr/commercial/model.js';

const $ = (n) => `$${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)}M`;
const section = (t) => console.log(`\n${t}`);
const FX = new URL('../dev/fixtures/', import.meta.url);
const rawOf = (name) => { try { return fs.readFileSync(new URL(`fm_commercial_dept-${name}.json`, FX), 'utf8'); } catch (e) { return null; } };
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const strip = (t) => t.replace(/"updated":\d+/g, '');
/** The terms a partner opens a renewal with at the level it holds, and what stands behind them. */
function renewalAsk(s, d) {
  const me = s.teamId, ren = C.renewalCtx(s, d), st = MK.standing(s, me, d.brand, { renewal: ren });
  if (!st.open) return null;
  const ask = MK.openingAsk(s, me, d.brand, st, { tier: C.tierRank(d.tier) >= C.tierRank(st.maxTier) ? d.tier : null, renewal: ren });
  const v = MK.valuation(s, me, d.brand, ask.offer, { renewal: ren });
  return { open: ask.offer.value, W: ask.W, tier: ask.offer.tier, today: ren.value, basis: v.basis, keep: v.keep };
}
/** What every brand that would be title partner opens with. */
function titleBids(s) {
  const me = s.teamId, index = brandIndex(s), out = {};
  for (const p of MK.prospects(s, me)) {
    if (!p.open || p.maxTier !== 'title') continue;
    const st = MK.standing(s, me, p.brand, { index }), ask = MK.openingAsk(s, me, p.brand, st, { index });
    if (ask.offer.tier !== 'title') continue;
    const v = MK.valuation(s, me, p.brand, ask.offer, { index });
    out[p.brand] = { open: ask.offer.value, W: ask.W, start: ask.offer.start, basis: v.basis };
  }
  return out;
}

section('The fee index');
{
  const g = C.growthIndex;
  ok(C.GROWTH.rate === 0.09 && C.GROWTH.until === 2030 && C.GROWTH.later === 0.06, 'fees grow 9 percent a year to 2030 and 6 percent a year after (an estimate)');
  ok(g(2026) === 1 && g(2025) === 1 && near(g(2027), 1.09) && near(g(2028), 1.09 ** 2) && near(g(2030), 1.09 ** 4) && near(g(2031), 1.09 ** 4 * 1.06) && near(g(2036), 1.09 ** 4 * 1.06 ** 6),
    `the index compounds from 2026: ${[2026, 2027, 2028, 2029, 2030, 2031, 2036].map(y => `${y} ${g(y).toFixed(3)}`).join(', ')}`);
  const s = newGame();
  const ids = Object.keys(s.teams);
  ok(ids.every(id => near(MK.marketValue(s, id, 'title', 2029) / MK.marketValue(s, id, 'title', 2026), g(2029), 1e-6)), 'the going rate of every team carries the index');
  // each brand's budget also drifts a little from season to season, so the index shows in the middle of the field
  const ratios = Object.values(C.brandById).filter(x => x.budget > 0).map(x => C.brandBudget(s, x.id, 2029) / C.brandBudget(s, x.id, 2026)).sort((a, b) => a - b), mid = ratios[Math.floor(ratios.length / 2)];
  ok(ratios.length > 100 && Math.abs(mid / g(2029) - 1) < 0.05, `brand ceilings carry the same index: the median of ${ratios.length} budgets grows ${((mid - 1) * 100).toFixed(1)} percent from 2026 to 2029, the index ${((g(2029) - 1) * 100).toFixed(1)}`);
}

section('Day one is the released game');
{
  const s = newGame({ teamId: 'astonmartin', seed: 5 });
  ok(s.commercial.rev === 8, 'a new career is at revision 8');
  ok(Object.keys(s.teams).every(id => MK.teamForm(s, id) === null), 'no team has form before a race is run');
  ok(Object.keys(s.teams).every(id => near(C.teamChange(s, id, 'title', 2026), 1)), 'so no fee moves with the team on day one');
  const st = Object.keys(s.teams).map(id => [id, MK.stature(s, id)]).sort((a, b) => b[1] - a[1]);
  ok(st.every(([, v]) => v > 0 && v < 1) && st[0][1] > st[st.length - 1][1] + 0.3, `stature on day one: ${st.map(([id, v]) => `${id} ${v.toFixed(2)}`).join(', ')}`);
  ok(C.SLOT_IDS_U16.length === 5 && Object.keys(s.teams).every(id => C.SLOT_IDS_U16.every(k => s.teams[id].livery.slots[k] === null)), 'the five onboard positions of update 16 are empty on every team');
}

section('Form moves the stature: the last two seasons and the one in progress');
{
  const s = newGame({ teamId: 'astonmartin', seed: 5 }); const me = s.teamId;
  const ids = Object.keys(s.teams), table = (order) => order.map((id, i) => ({ id, name: s.teams[id].name, pos: i + 1, points: Math.round(600 * Math.pow(0.72, i)), wins: i === 0 ? 14 : i === 1 ? 6 : i === 2 ? 3 : i === 3 ? 1 : 0 }));
  const others = ids.filter(id => id !== me);
  const at = (pos) => { const o = [...others]; o.splice(pos - 1, 0, me); return o; };
  const base = MK.stature(s, me);
  const hist = (rows) => { const t = JSON.parse(JSON.stringify(s)); t.season = 2026 + rows.length; t.history = rows.map((pos, i) => ({ season: 2026 + i, table: { constructors: table(at(pos)) } })); t.phase = 'preseason'; t.round = 0; return t; };
  const up = hist([11, 7, 4]), down = hist([4, 7, 11]), flat = hist([7, 7, 7]);
  const f = MK.teamForm(up, me);
  ok(f && f.last.pos === 4 && f.prev.pos === 7 && f.now === null && f.trust > 0.7 && f.trust <= 0.8, `form reads the two finished seasons before this one (7th then 4th: score ${f.score.toFixed(2)}, weight ${f.trust.toFixed(2)})`);
  ok(MK.teamForm(up, me).score > MK.teamForm(flat, me).score && MK.teamForm(flat, me).score > MK.teamForm(down, me).score, 'a team that climbed scores above one that stood still, and that above one that fell');
  // prestige is the slow half: leave it where it was so only the results move
  const su = MK.stature(up, me), sd = MK.stature(down, me);
  ok(su > sd + 0.1, `stature after 11th, 7th, 4th: ${su.toFixed(3)}; after 4th, 7th, 11th: ${sd.toFixed(3)} (day one ${base.toFixed(3)})`);
  ok(MK.marketValue(up, me, 'title', 2029) > MK.marketValue(down, me, 'title', 2029) * 1.15, `the going rate for the title follows: ${$(MK.marketValue(up, me, 'title', 2029))} against ${$(MK.marketValue(down, me, 'title', 2029))}`);
  ok(C.teamChange(up, me, 'title', 2027) > 1 && C.teamChange(down, me, 'title', 2027) < 1 && near(C.teamChange(up, me, 'title', up.season), 1),
    `a fee set in 2027 moves with the team since then: ${C.teamChange(up, me, 'title', 2027).toFixed(3)} for the climber, ${C.teamChange(down, me, 'title', 2027).toFixed(3)} for the faller`);
  // a renewal on the way down: the fee can fall, and the reason is in the numbers
  const d = down.teams[me].sponsors.find(x => x.tier === 'title' && !x.owner);
  if (d) {
    d.end = down.season; d.satisfaction = 70;
    const r = renewalAsk(down, d);
    ok(r && r.basis.kind === 'renewal' && r.basis.form < 1 && r.basis.growth > 1, `${C.brandName(d.brand)} at a team that fell from 4th to 11th: growth ${r.basis.growth.toFixed(3)}, form ${r.basis.form.toFixed(3)}, opens ${$(r.open)} against ${$(r.today)} today`);
  }
}

section('What a renewal starts from');
{
  ok(C.moodShare(55) === 1 && C.moodShare(70) === 1 && near(C.moodShare(100), 1.06) && near(C.moodShare(30), 0.7) && C.moodShare(0) === 0.7 && C.moodShare(null) === 1,
    'a satisfied partner keeps its whole fee, a delighted one adds up to 6 percent, an unhappy one keeps 70 percent');
  const s = newGame({ teamId: 'astonmartin', seed: 5 }); const me = s.teamId;
  for (const d of s.teams[me].sponsors) if (!d.owner && d.source !== 'engine') { d.end = s.season; d.satisfaction = 70; }
  const rows = s.teams[me].sponsors.filter(d => !d.owner && d.end === s.season).map(d => ({ d, r: renewalAsk(s, d) })).filter(x => x.r && x.r.tier === x.d.tier);
  const below = rows.filter(x => x.r.open < x.r.today - 1);
  ok(rows.length >= 10 && !below.length, `day one, ${rows.length} satisfied partners renewing at the level they hold: none opens below what it pays today${below.length ? ' | ' + below.map(x => `${x.d.brand} ${$(x.r.open)} < ${$(x.r.today)}`).join(', ') : ''}`);
  ok(rows.every(x => x.r.W >= x.r.today * 1.089 || x.r.basis.by === 'ceiling'), 'each will go to today plus a year of market growth or more, unless its ceiling is in the way');
  const t = rows.find(x => x.d.tier === 'title');
  ok(t && t.r.basis.kind === 'renewal' && t.r.basis.today === t.r.today && near(t.r.basis.growth, 1.09) && near(t.r.basis.form, 1) && t.r.basis.ceiling > 0 && ['today', 'market', 'ceiling'].includes(t.r.basis.by),
    `the talks view gets the parts: ${C.brandName(t.d.brand)} pays ${$(t.r.basis.today)} today, market growth ${t.r.basis.growth.toFixed(3)}, team form ${t.r.basis.form.toFixed(3)}, ceiling ${$(t.r.basis.ceiling)}`);
  // an unhappy partner pays less, and the placement of a contract that names three positions is not marked down for the ten more it holds
  const d = t.d; d.satisfaction = 30; const low = renewalAsk(s, d); d.satisfaction = 70;
  ok(low && low.W < t.r.W * 0.9 && near(low.basis.mood, 0.7) && low.W >= low.basis.market - 1, `unhappy, ${C.brandName(d.brand)} goes to ${$(low.W)} instead of ${$(t.r.W)}: 70 percent of the fee moved forward, or what the open market pays if that is more`);
  const ctx = C.renewalCtx(s, d), held = C.slotsOf(s, me, d.brand);
  ok(d.slots.length < held.length && near(t.r.keep.place, 1), `${C.brandName(d.brand)} holds ${held.length} positions, its contract names ${d.slots.length}: offering those ${d.slots.length} again costs nothing (placement factor ${t.r.keep.place.toFixed(2)})`);
  ok(ctx.from === Math.max(2026, d.start) && ctx.first === C.feeIn(d, ctx.from), 'the fee is moved forward from the season it was set');
}

section("The user's career: Aston Martin, June 2028");
const raw = rawOf('u16-user');
if (!raw) console.log('  skip (dev/fixtures/fm_commercial_dept-u16-user.json not here)');
else {
  const before = JSON.parse(raw), s = G.deserialize(raw), me = s.teamId;
  const pos = (season) => { const h = s.history.find(x => x.season === season); return h.table.constructors.find(r => r.id === me).pos; };
  ok(before.commercial.rev === 7 && s.commercial.rev === 8 && me === 'astonmartin', `saved ${before.date} at revision 7, loads at revision 8`);
  const f = MK.teamForm(s, me);
  ok(pos(2026) === 11 && pos(2027) === 7 && f.now.pos === 4 && f.now.wins === 1 && f.score > 0.5 && MK.stature(s, me) > MK.stature(s, me, { at: 2027 }) + 0.15,
    `11th in 2026, 7th in 2027, 4th with a win after ${s.round} rounds: stature ${MK.stature(s, me, { at: 2027 }).toFixed(3)} at the start of 2027, ${MK.stature(s, me).toFixed(3)} now`);
  // The old January rollover appended two unsigned board deals after an exclusive
  // hardware booking. Only those two conflict. Every signed deal stays as saved.
  const book = before.teams[me].sponsors, exclusive = book.find(d => d.brand === 'nvidia');
  const rolls = book.filter(d => d.brand === 'arm' || d.brand === 'xerox');
  ok(exclusive && exclusive.exclusive === 'hardware' && exclusive.start === 2028 && exclusive.end === 2031 &&
    rolls.length === 2 && new Set(rolls.map(d => d.brand)).size === 2 && rolls.every(d =>
      book.indexOf(d) > book.indexOf(exclusive) && d.signed === 'player' && !d.signedOn && d.rate === 'real' &&
      d.start === before.season && d.end === d.start && d.board === 'row' && C.brandById[d.brand].sector === exclusive.exclusive),
    'the save has exactly two old one-year board rollovers in the sector already promised to Nvidia');
  const moved = [];
  for (const id of Object.keys(before.teams)) {
    const expected = id === me ? book.filter(d => !rolls.includes(d)) : before.teams[id].sponsors;
    if (JSON.stringify(expected) !== JSON.stringify(s.teams[id].sponsors)) moved.push(`${id} deals`);
    for (const k of Object.keys(before.teams[id].livery.slots)) if ((before.teams[id].livery.slots[k] || null) !== (s.teams[id].livery.slots[k] || null)) moved.push(`${id} ${k}`);
    for (const k of [...C.SLOT_IDS_U16, ...C.SLOT_IDS_U17]) if (s.teams[id].livery.slots[k] !== null) moved.push(`${id} ${k} filled`);
  }
  ok(!moved.length, `only the Arm and Xerox rollovers are removed, all other deals and logos stay as saved, new positions are empty${moved.length ? ' | ' + moved.slice(0, 5).join(', ') : ''}`);
  if (exclusive) {
    const free = JSON.parse(raw);
    free.teams[me].sponsors.find(d => d.id === exclusive.id).exclusive = null;
    const loaded = G.deserialize(JSON.stringify(free));
    ok(Object.keys(free.teams).every(id => JSON.stringify(free.teams[id].sponsors) === JSON.stringify(loaded.teams[id].sponsors)),
      'without the exclusive clause the entire grid keeps all deals, including both one-year rollovers');
  }
  ok(before.rng.seed === s.rng.seed && JSON.stringify(before.rng.n) === JSON.stringify(s.rng.n), 'the load draws no random number');
  // the talks he has not answered
  const was = before.commercial.talks.aramco, t = s.commercial.talks.aramco;
  ok(was && was.round === 0 && was.ask.value === 52750000 && t.round === 0 && t.status === 'open' && t.ask.value >= 80e6 && t.ask.value <= 95e6 && t.log.length === 1 && t.log[0].value === t.ask.value
    && JSON.stringify({ ...was.ask, value: 0 }) === JSON.stringify({ ...t.ask, value: 0 }),
    `Aramco had opened at ${$(was.ask.value)} and he had not answered: it now opens at ${$(t.ask.value)} a year, the other terms as they were`);
  const notes = s.inbox.filter(m => m.title === 'Partner fees follow the market');
  ok(notes.length === 1 && notes[0].from === 'Commercial director' && !/[—!]/.test(notes[0].body) && notes[0].link.screen === 'sponsors' && notes[0].link.params.brand === 'aramco' && !notes[0].decision && !/\$\d/.test(notes[0].title),
    `one inbox note: ${notes[0] && notes[0].body}`);
  const once = G.serialize(s), twice = G.deserialize(once);
  ok(strip(G.serialize(twice)) === strip(once) && twice.inbox.filter(m => m.title === 'Partner fees follow the market').length === 1, 'a second load changes nothing and adds no note');
  // can be pushed higher in talks
  {
    const u = G.deserialize(raw), tk = u.commercial.talks.aramco, a0 = C.assess(u, tk, tk.ask);
    ok(a0.basis && a0.basis.kind === 'renewal' && a0.basis.today === 75e6 && near(a0.basis.growth, 1.09 ** 3, 1e-6) && a0.basis.form > 1.05 && a0.basis.ceiling > 150e6 && a0.levers.some(l => l.key === 'renewal' && /pays \$75M a year today/.test(l.text) && /29\.5%/.test(l.text) && /estimate/.test(l.text)),
      `the sheet says where the number comes from: pays ${$(a0.basis.today)}, market growth +${((a0.basis.growth - 1) * 100).toFixed(1)}% (estimate), team form +${((a0.basis.form - 1) * 100).toFixed(1)}%, ceiling ${$(a0.basis.ceiling)}`);
    const want = { ...tk.ask, value: 100e6 }, r = C.propose(u, tk, want);
    ok(r.status === 'accepted' && a0.band[1] > 100e6, `pushed in talks: Aramco accepts ${$(want.value)} a year (our estimate of its limit: ${$(a0.band[0])} to ${$(a0.band[1])})`);
    const signed = C.sign(u, tk);
    ok(!!signed && u.teams[me].sponsors.some(d => d.brand === 'aramco' && d.start === 2029 && d.value === 100e6), 'and signs it from 2029');
  }
  // the principal partners open above what they pay
  const ren = (brand) => renewalAsk(s, s.teams[me].sponsors.find(d => d.brand === brand && d.end === s.season && !d.owner));
  const cog = ren('cognizant'), amex = ren('americanexpress');
  ok(cog && cog.tier === 'principal' && cog.today === 15e6 && cog.open > cog.today * 1.1, `Cognizant pays ${$(cog.today)} and opens at ${$(cog.open)} as principal partner (limit ${$(cog.W)})`);
  ok(amex && amex.tier === 'principal' && amex.open > amex.today * 1.1, `American Express pays ${$(amex.today)} today (${$(12.4e6)} when signed) and opens at ${$(amex.open)} (limit ${$(amex.W)})`);
  const all = s.teams[me].sponsors.filter(d => !d.owner && d.end === s.season).map(d => ({ d, r: renewalAsk(s, d) })).filter(x => x.r && x.r.tier === x.d.tier);
  // BOSS signed for a place on the car and was never given one; while the update 16 positions are held back it can only ask for a name on the board
  const noPlace = all.filter(x => x.r.basis.pkg < 0.6).map(x => x.d.brand);
  const under = all.filter(x => x.r.open < x.r.today - 1 && !noPlace.includes(x.d.brand));
  ok(all.length >= 15 && !under.length && noPlace.length <= 1, `${all.length} partners up for renewal at the level they hold: none that keeps its package opens below what it pays today${noPlace.length ? ` (${noPlace.join(', ')} has no position to renew on)` : ''}${under.length ? ' | ' + under.map(x => `${x.d.brand} ${$(x.r.open)} < ${$(x.r.today)}`).join(', ') : ''}`);
  // outside bids for the title
  const bids = titleBids(s), list = Object.entries(bids).sort((a, b) => b[1].open - a[1].open), big = list.filter(([, b]) => b.open >= 60e6);
  ok(big.length >= 3, `${list.length} other brands would be title partner from 2029, ${big.length} open at $60M or more: ${list.slice(0, 6).map(([id, b]) => `${C.brandName(id)} ${$(b.open)}`).join(', ')}`);
  ok(list.every(([, b]) => b.basis.kind === 'new' && near(b.basis.growth, 1.09 ** 3, 1e-6) && b.basis.form > 1.05 && b.open <= b.W + 1 && b.W <= b.basis.ceiling + 1),
    `each is measured against the going rate for the team (${$(list[0][1].basis.fair)} for a title package in 2029), which carries the index (+${((list[0][1].basis.growth - 1) * 100).toFixed(1)}%) and the form (+${((list[0][1].basis.form - 1) * 100).toFixed(1)}%)`);
  // the same brands at the start of 2026, with the title coming free a year later
  const then = G.newGame({ teamId: me, seed: before.rng.seed }); then.teams[me].sponsors.find(d => d.brand === 'aramco').end = 2026;
  const old = titleBids(then), both = list.filter(([id]) => old[id]), up = both.filter(([id, b]) => b.open > old[id].open * 1.1);
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  ok(both.length >= 10 && up.length >= both.length * 0.8 && med(both.map(([, b]) => b.open)) > med(both.map(([id]) => old[id].open)) * 1.15,
    `against the start of 2026: ${up.length} of ${both.length} brands bid over 10 percent more now (median ${$(med(both.map(([id]) => old[id].open)))} then, ${$(med(both.map(([, b]) => b.open)))} now; top ${$(Math.max(...both.map(([id]) => old[id].open)))} then, ${$(big[0][1].open)} now)`);
  // Hamilton's crown
  const ham = Object.keys(s.teams).find(t => (s.teams[t].drivers || []).includes('hamilton'));
  ok(!ham || C.personalMarks(s, ham).some(m => m.driver === 'hamilton' && m.brand === 'perplexity' && m.slot === 'helmetTop'), `Hamilton${ham ? ` (${ham})` : ' is not on the grid; when he is, he'} carries Perplexity on the crown`);
}

section('Talks that were answered, and saves with nothing to quote');
{
  // a renewal he has already answered keeps the brand's position
  if (raw) {
    const j = JSON.parse(raw); j.commercial.talks.aramco.round = 1; j.commercial.talks.aramco.proposal = { ...j.commercial.talks.aramco.ask, value: 60e6 };
    const s = G.deserialize(JSON.stringify(j));
    ok(s.commercial.talks.aramco.ask.value === 52750000 && s.inbox.filter(m => m.title === 'Partner fees follow the market').length === 1, 'talks he has answered are left as they stand; the note still explains the change');
  }
  for (const name of ['u11-user', 'u12-user', 'u10-user']) {
    const r = rawOf(name); if (!r) { console.log(`  skip ${name}`); continue; }
    const b = JSON.parse(r), s = G.deserialize(r), ids = Object.keys(b.teams);
    const same = ids.every(id => JSON.stringify(b.teams[id].sponsors.map(d => [d.id, d.value, d.start, d.end, d.tier])) === JSON.stringify(s.teams[id].sponsors.filter(d => b.teams[id].sponsors.some(x => x.id === d.id)).map(d => [d.id, d.value, d.start, d.end, d.tier])));
    const once = G.serialize(s);
    ok(s.commercial.rev === 8 && same && JSON.stringify(b.rng.n) === JSON.stringify(s.rng.n) && strip(G.serialize(G.deserialize(once))) === strip(once) && s.inbox.filter(m => m.title === 'Partner fees follow the market').length === 1,
      `${name} (${b.date}, revision ${b.commercial.rev}): loads at revision 8, fees and terms of every deal as saved, no random draw, one note, a second load is a no-op`);
  }
}

section('Thin positions: not for a title or principal partner by the game itself');
{
  ok(C.SLOT_IDS_U16.length === 5 && C.SLOT_IDS_U16.every(id => C.SLOT_HOLD.has(id)) && C.SLOT_HOLD.size === 5
    && C.SLOT_IDS_U16.every(id => C.slotHeld(id, 'title') && C.slotHeld(id, 'principal') && !C.slotHeld(id, 'partner') && !C.slotHeld(id, 'supplier')) && !C.slotHeld('sidepod', 'title'),
    `the five update 16 positions are kept out of title and principal packages, and open to official partners and suppliers (${[...C.SLOT_HOLD].join(', ')})`);
  if (raw) {
    const s = G.deserialize(raw), me = s.teamId, index = brandIndex(s);
    let n = 0, low = 0; const hit = [];
    const look = (brand, a) => { n++; const thin = a.offer.slots.some(id => C.SLOT_HOLD.has(id)); if (thin && (a.offer.tier === 'title' || a.offer.tier === 'principal')) hit.push(brand); if (thin && C.tierRank(a.offer.tier) >= 2) low++; };
    for (const p of MK.prospects(s, me)) { if (!p.open) continue; look(p.brand, MK.openingAsk(s, me, p.brand, MK.standing(s, me, p.brand, { index }), { index })); }
    for (const d of C.renewals(s)) { const ren = C.renewalCtx(s, d), st = MK.standing(s, me, d.brand, { renewal: ren }); if (!st.open) continue; look(d.brand, MK.openingAsk(s, me, d.brand, st, { renewal: ren })); }
    ok(n > 100 && !hit.length && low > 0, `no title or principal bidder opens with a thin position (${n} opening packages on his save${hit.length ? `, thin in: ${hit.join(', ')}` : ''}); ${low} official partners and suppliers ask for one`);
    for (const tier of ['title', 'principal']) for (const b of ['aws', 'santander']) { const p = MK.askPackage(s, me, b, tier, s.season + 1); if (p.slots.some(id => C.SLOT_HOLD.has(id))) hit.push(`${b} ${tier}`); }
    ok(!hit.length, 'asked at title or principal level, a package never holds one');
    // a partner that waits for a position (BOSS on his save) gets one of them from auto place; a title or principal partner never does
    const c = JSON.parse(JSON.stringify(s)), plan = C.autoPlaceReport(c, me), tierOf = (b) => (C.dealOf(c, me, b, C.layoutSeason(c)) || {}).tier;
    const thin = plan.placed.filter(x => C.SLOT_HOLD.has(x.slot));
    ok(thin.length >= 1 && thin.every(x => C.tierRank(tierOf(x.brand)) >= 2), `auto place: ${thin.map(x => `${C.brandName(x.brand)} on ${C.slotById[x.slot].label.toLowerCase()}`).join(', ')}; none of them a title or principal partner`);
    const boss = C.renewals(s).find(x => x.brand === 'boss');
    if (boss) { const ren = C.renewalCtx(s, boss), a = MK.openingAsk(s, me, 'boss', MK.standing(s, me, 'boss', { renewal: ren }), { tier: boss.tier, renewal: ren });
      ok(a.offer.slots.some(id => C.SLOT_HOLD.has(id)) && a.offer.value >= 0.9 * C.feeIn(boss, boss.end), `BOSS, waiting for a position, renews on the ${a.offer.slots.map(id => C.slotById[id].label.toLowerCase()).join(', ')} at ${$(a.offer.value)} (pays ${$(C.feeIn(boss, boss.end))})`); }
    // by hand they are on sale: free for a new partner and open on the Partners screen
    const free = MK.freeSlots(s, me, 'aws', 'partner', s.season + 1);
    ok(C.SLOT_IDS_U16.filter(id => C.slotById[id].cls !== 'trim').every(id => free.includes(id)), 'by hand they can be offered: free for a new official partner next season');
    // a partner whose contract names one keeps it at renewal
    const d = C.renewals(s).find(x => x.tier === 'partner' && MK.standing(s, me, x.brand, { renewal: C.renewalCtx(s, x) }).open);
    if (d) { d.slots = ['haloFront']; s.teams[me].livery.slots.haloFront = d.brand; const ren = C.renewalCtx(s, d), a = MK.openingAsk(s, me, d.brand, MK.standing(s, me, d.brand, { renewal: ren }), { tier: d.tier, renewal: ren });
      ok(a.offer.slots.includes('haloFront'), `a partner the player put there renews on it (${C.brandName(d.brand)})`); }
    // rival cars: loading the save puts nothing on them, and auto place never gives one to a title or principal partner
    const t = G.deserialize(raw);
    const rivals = Object.keys(t.teams).filter(id => id !== t.teamId);
    const empty = rivals.every(id => C.SLOT_IDS_U16.every(x => !((t.teams[id].livery || {}).slots || {})[x]));
    for (const id of rivals) C.autoPlace(t, id);
    const big = rivals.flatMap(id => C.SLOT_IDS_U16.map(x => [id, t.teams[id].livery.slots[x]]).filter(([, b]) => b).filter(([tid, b]) => C.tierRank((C.dealOf(t, tid, b, C.layoutSeason(t)) || {}).tier || 'title') < 2));
    ok(empty && !big.length, 'rival cars: empty on load, and auto place gives none of them to a title or principal partner');
  }
}

section('A team on the way up is priced ahead of its average');
{
  const d1 = newGame({ teamId: 'astonmartin', seed: 5 });
  ok(Object.keys(d1.teams).every(id => MK.teamForm(d1, id) === null && MK.stature(d1, id) === MK.stature(d1, id, { climb: false })), 'day one: no team has form yet, so nothing changes');
  if (raw) {
    const s = G.deserialize(raw), me = s.teamId, f = MK.teamForm(s, me);
    ok(f.climb > 0.15 && f.climb <= MK.CLIMB.most && near(f.score, Math.min(1, f.steady + f.climb)) && f.rise > 0.2, `his team (11th, 7th, now 4th) is ${f.rise.toFixed(3)} above its reputation and its other seasons: the climb adds ${f.climb.toFixed(3)} to a form of ${f.steady.toFixed(3)}`);
    const flat = Object.keys(s.teams).filter(id => id !== me && MK.teamForm(s, id));
    ok(flat.length >= 10 && flat.every(id => { const x = MK.teamForm(s, id); return x.climb === 0 && x.score === x.steady && MK.stature(s, id) === MK.stature(s, id, { climb: false }); }),
      `the other ${flat.length} teams hold their place, fall, or are only coming back to where they stood (Williams, 10th, 9th, now 7th): they gain nothing from it`);
    // down a year and back up is not a climb: a team that was 7th, fell to 11th and is 7th again is worth no more than one that stayed 7th
    {
      const mk = (poses) => { const t = G.deserialize(raw); const hs = t.history.filter(h => h.season >= t.season - 2 && h.season < t.season).sort((a, b) => a.season - b.season);
        hs.forEach((h, i) => { const rows = h.table.constructors, mine = rows.find(r => r.id === me), other = rows.find(r => r.pos === poses[i]);
          if (other && other !== mine) { const keep = { pos: mine.pos, points: mine.points, wins: mine.wins, podiums: mine.podiums }; for (const k of Object.keys(keep)) { mine[k] = other[k]; other[k] = keep[k]; } } });
        t.phase = 'preseason'; return t; };
      const yo = mk([11, 7]), st = mk([7, 7]), fy = MK.teamForm(yo, me, { live: false }), fs2 = MK.teamForm(st, me, { live: false });
      ok(fy && fs2 && fy.climb < 0.03 && fs2.climb === 0 && fy.score <= fs2.score + 0.03, `down to 11th and back to 7th is not a climb (form ${fy.score.toFixed(3)} against ${fs2.score.toFixed(3)} for a steady 7th)`);
    }
    const fair = MK.marketValue(s, me, 'title', 2029), bids = Object.values(titleBids(s)).sort((a, b) => b.open - a.open);
    ok(fair >= 88e6 && fair <= 92e6, `fair value of the title package for 2029: ${$(fair)}`);
    ok(bids[2].open >= 80e6 && bids.filter(b => b.open >= 70e6).length >= 6 && bids[0].W >= 95e6 && bids[0].W <= 105e6,
      `outside title bids: the top three open at ${bids.slice(0, 3).map(b => $(b.open)).join(', ')}, ${bids.filter(b => b.open >= 70e6).length} at $70M or more, the highest limit is ${$(bids[0].W)}`);
    const ar = renewalAsk(s, s.teams[me].sponsors.find(d => d.brand === 'aramco' && d.end === s.season));
    ok(ar.open >= 90e6 && ar.open <= 95e6 && ar.W >= 104e6 && ar.W <= 110e6, `Aramco opens at ${$(ar.open)} (limit ${$(ar.W)}): its own fee moves with what the team has shown (${((ar.basis.form - 1) * 100).toFixed(1)}%), and it pays the open-market value when that is higher`);
    ok(near(ar.basis.form, MK.teamChange(s, me, 'title', 2026)) && MK.teamChange(s, me, 'title', 2026, { climb: true }) > ar.basis.form + 0.1, 'the premium for the climb is in the going rate, not in the renewal\'s own fee');
  }
}

section('A current partner steps up to the title');
const raw7 = rawOf('u16-user7');
if (!raw7) console.log('  skip (dev/fixtures/fm_commercial_dept-u16-user7.json not here)');
else {
  const load = () => G.deserialize(raw7);
  const box = (s) => (Array.isArray(s.inbox) ? s.inbox : (s.inbox.items || []));
  const logos = (s, brand) => Object.entries(s.teams[s.teamId].livery.slots).filter(([, v]) => v === brand).map(([k]) => k).sort();
  const dealsOf = (s, brand) => s.teams[s.teamId].sponsors.filter(d => d.brand === brand && !d.owner);
  {
    const s = load(), me = s.teamId, was = strip(G.serialize(s));
    const seat = C.titleSeat(s), ti = C.titleInterest(s), keen = ti.list.filter(x => x.wants);
    ok(seat.open && seat.season === 2029 && seat.holder.brand === 'aramco' && ti.incumbent && ti.incumbent.brand === 'aramco' && ti.incumbent.opens >= 90e6,
      `the title place is open for 2029: Aramco's deal ends in 2028 and its renewal opens at ${$(ti.incumbent.opens)}`);
    ok(keen.length >= 1 && keen.length <= C.TITLE_WISH.most && keen.every(x => x.opens >= 0.8 * MK.marketValue(s, me, 'title', 2029)) && ti.list.length > keen.length,
      `${keen.map(x => `${C.brandName(x.brand)} (${$(x.opens)})`).join(', ')} want the title by themselves; ${ti.list.length - keen.length} more partners can be offered it`);
    ok(ti.list.every(x => x.tier !== 'title' && x.deal && C.isActive(x.deal, s.season) && C.titleOffer(s, x.brand).ok), 'every name on the list is a partner of the team below title level that can take it');
    const no = ['celsius', 'puma', 'cognition'].map(b => C.titleOffer(s, b));
    ok(no.every(r => !r.ok && r.reason && !/undefined/.test(r.reason)), `a partner that cannot take it says why: ${no.map(r => r.reason).join(' / ')}`);
    ok(strip(G.serialize(s)) === was, 'reading the list changes nothing in the save');
  }
  {
    // a partner whose deal still runs (Santander, to 2029)
    const s = load(), me = s.teamId, t0 = s.teams[me];
    const old = dealsOf(s, 'santander')[0], oldEnd = old.end, oldLogos = logos(s, 'santander'), cash = t0.finance.cash;
    const ar0 = C.openTalks(s, 'aramco'), ap = C.openTalks(s, 'apple', { title: true });
    const t = C.openTalks(s, 'santander', { title: true }), a = C.assess(s, t, t.ask);
    ok(t.status === 'open' && t.kind === 'renewal' && t.step && t.step.tier === 'title' && t.step.from === 'principal' && t.step.runs === oldEnd && t.ask.tier === 'title' && t.ask.start === 2029 && !a.issues.length,
      `Santander (principal partner, ${$(old.value)} a year to ${oldEnd}) opens at ${$(t.ask.value)} a year for the title from 2029, ${t.ask.years} years, positions ${t.ask.slots.join(', ')}`);
    ok(a.only && a.only.tier === 'title' && C.assess(s, t, { ...t.ask, tier: 'principal' }).issues.length > 0 && a.basis.kind === 'new' && a.basis.step && a.basis.step.tier === 'principal',
      'while its deal runs only the title is on the table, and the fee is the going rate for the title, not its old fee moved on');
    ok(!t.ask.slots.some(id => C.SLOT_HOLD.has(id)), 'the title package does not lead on a position that is held back');
    ok(C.openTalks(s, 'santander') === t && ar0.status === 'open' && ar0.ask.tier === 'title' && ap.status === 'open' && ap.step, 'the talks are kept like any others, next to the holder\'s renewal and another partner\'s bid');
    ok(C.propose(s, t, t.ask).status === 'accepted', 'its own opening terms are accepted');
    const d = C.sign(s, t), mine = dealsOf(s, 'santander'), gave = [...((d && d.frees) || [])];
    ok(d && d.tier === 'title' && d.start === 2029 && mine.length === 2 && old.end === 2028 && old.cut === oldEnd && t0.finance.cash === cash,
      `signed: title partner ${d.start} to ${d.end}; the principal deal now ends with 2028, and nothing was paid for that`);
    ok(JSON.stringify(logos(s, 'santander')) === JSON.stringify(oldLogos) && (d.frees || []).length > 0 && d.frees.every(id => oldLogos.includes(id) && !d.slots.includes(id)),
      `the 2028 car is untouched; from 2029 it gives up ${d.frees.join(', ')}`);
    const seat = C.titleSeat(s), notes = box(s).filter(m => m.date === s.date).map(m => m.title);
    ok(!seat.open && seat.next === d && !C.titleInterest(s).list.length && !C.titleOffer(s, 'apple').ok && !s.commercial.talks.apple && !s.commercial.talks.aramco,
      'the title place for 2029 is taken: the other bids and the holder\'s title talks are over');
    ok(notes.some(x => /promotes Santander to title partner from 2029/.test(x)) && notes.some(x => /Aramco loses the title to Santander from 2029/.test(x)) && notes.some(x => /Naming rights/.test(x)),
      'the paddock hears of the promotion, the holder is told, and the team name can follow');
    const ar = dealsOf(s, 'aramco')[0], out = C.renewalOutlook(s, ar), t2 = C.openTalks(s, 'aramco');
    ok(!ar.leaving && out.stance !== 'leaving' && /principal partner/.test(out.text) && t2.status === 'open' && t2.ask.tier === 'principal' && t2.ask.slots.length === 2
      && C.assess(s, t2, { ...t2.ask, tier: 'title' }).issues.length > 0,
      `Aramco is open to staying as principal partner: it opens at ${$(t2.ask.value)} a year with ${t2.ask.slots.join(' and ')}, and the title is closed to it`);
    const saved = G.serialize(s), again = G.deserialize(saved);
    ok(strip(G.serialize(again)) === strip(saved), 'saved and loaded, the career is unchanged');
    // on to 2029
    toSeason(s, 2029);
    const now = dealsOf(s, 'santander'), lv = logos(s, 'santander');
    ok(s.season === 2029 && now.length === 1 && now[0].tier === 'title' && !now[0].frees && d.slots.every(id => lv.includes(id)) && gave.length > 0 && !gave.some(id => lv.includes(id)),
      `2029: Santander is the title partner on ${lv.join(', ')}; the positions it gave up carry no Santander logo`);
    ok(C.personalMarks(s, me).some(m => m.driver === 'hamilton' && m.slot === 'helmetTop' && m.brand === 'perplexity'), 'Lewis Hamilton still carries Perplexity on the crown of his helmet');
  }
  {
    // a partner in its last year (American Express) and a rival of the holder's sector (TotalEnergies)
    const s = load(), t = C.openTalks(s, 'americanexpress', { title: true }), a = C.assess(s, t, t.ask);
    ok(t.status === 'open' && t.step && t.step.runs === 2028 && t.ask.tier === 'title' && !a.only && !C.assess(s, t, { ...t.ask, tier: 'principal', naming: false }).issues.some(x => /Only the title/.test(x)),
      `American Express, in its last year, opens at ${$(t.ask.value)} for the title; a renewal at its own level stays possible`);
    const s2 = load(), t2 = C.openTalks(s2, 'totalenergies', { title: true });
    C.propose(s2, t2, t2.ask); const d2 = C.sign(s2, t2), ar = dealsOf(s2, 'aramco')[0];
    const note = box(s2).find(m => /Aramco will leave at the end of 2028/.test(m.title));
    ok(d2 && d2.tier === 'title' && ar.leaving === true && note && /fuel/.test(note.body) && C.renewalOutlook(s2, ar).stance === 'leaving' && C.openTalks(s2, 'aramco').status === 'blocked',
      'TotalEnergies takes the title: Aramco cannot stay as a principal partner in the same sector, leaves, and the player is told why');
  }
  {
    // partners say so themselves: one inbox note, on a day in play, never on load
    const s = load(), has = (x) => box(x).filter(m => /the title for 2029/.test(m.title)).length;
    ok(has(s) === 0 && has(G.deserialize(G.serialize(s))) === 0 && s.commercial.titleNote == null, 'loading the save sends no note');
    run(s, x => has(x) > 0 || x.date > '2028-08-15');
    const first = has(s), day = s.date;
    run(s, x => x.date > '2028-09-20');
    ok(first === 1 && has(s) === 1 && s.commercial.titleNote === 2029, `one note on ${day}: ${box(s).find(m => /the title for 2029/.test(m.title)).title}`);
  }
}

section('Rival teams promote from within, and an ordinary renewal can step up a level');
{
  const s = newGame();
  let seen = 0, good = 0, tries = 0;
  for (const id of Object.keys(s.teams)) {
    if (id === s.teamId) continue;
    const t = s.teams[id], title = t.sponsors.find(d => d.tier === 'title' && !d.owner);
    const base = JSON.stringify({ sp: t.sponsors, lv: t.livery });
    if (title) t.sponsors = t.sponsors.filter(d => d !== title);
    const within = C.titleFromWithin(s, id, s.season), vacant = JSON.stringify({ sp: t.sponsors, lv: t.livery });
    for (let i = 0; i < 25 && within.length; i++) {
      const v = JSON.parse(vacant); t.sponsors = v.sp; t.livery = v.lv; tries++;
      const made = C.fillVacancies(s, id, 1, { tiers: ['title'] });
      if (!made.length || !within.some(x => x.id === made[0].brand)) continue;
      seen++;
      const d = made[0], mine = t.sponsors.filter(x => x.brand === d.brand && !x.owner), lv = Object.entries(t.livery.slots).filter(([, b]) => b === d.brand).map(([k]) => k);
      if (d.tier === 'title' && mine.length === 1 && mine[0] === d && d.slots.every(k => lv.includes(k)) && t.sponsors.filter(x => x.tier === 'title' && !x.owner && C.isActive(x, s.season)).length === 1) good++;
      break;
    }
    const b = JSON.parse(base); t.sponsors = b.sp; t.livery = b.lv;
  }
  ok(seen >= 2 && good === seen, `with the title vacant, ${seen} rival teams promoted one of their own partners (${tries} signings looked at): one deal per brand, one title partner, its logo on the title positions`);
  ok(C.titleFromWithin(s, s.teamId, s.season + 1).every(x => x.own && x.own.tier !== 'title' && x.st.maxTier === 'title'), 'only partners with the means for the title are in line');
  // the player's own renewal: a partner can go up one level when it has the means and there is room
  toPhase(s, 'offseason', { auto: false });
  const up = C.renewals(s).map(d => ({ d, t: C.openTalks(s, d.brand) })).filter(x => x.t.status === 'open').map(x => ({ ...x, a: C.assess(s, x.t, x.t.ask) }))
    .find(x => x.d.tier === 'partner' && x.a.maxTier !== 'partner' && C.tierRank(x.a.maxTier) < C.tierRank('partner') && x.a.room.principal[x.t.ask.start]);
  if (!up) ok(true, 'no official partner with the means for principal level is up for renewal in this career (nothing to check)');
  else {
    const o = { ...up.t.ask, tier: 'principal' }, a = C.assess(s, up.t, o);
    ok(!a.issues.some(x => /level|above/i.test(x)), `${C.brandName(up.d.brand)} (official partner, ${$(up.d.value)}) can be offered principal level in its renewal: its limit there is ${$(a.band[1])}`);
  }
}

done();
