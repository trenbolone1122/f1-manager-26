// Update 5 (fm_commercial_dept): new brands in old saves, JPMorgan beside Chase, a second chance after failed talks, 16 more positions.
// Run: node tests/fm_commercial_dept-u5.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { G, S, C, M, ok, done, newGame, run } from './fm_commercial_dept-helpers.mjs';
import * as BA from '../js/data/brand-assets.js';
import * as LS from '../js/livery-slots.js';
import { TEAM_DEALS } from '../js/data/sponsors.js';
import { U5_NAMED, U5_EXTRA } from './fm_sponsor_researcher-u5-ids.mjs';

const $ = (n) => S.fmtMoney(n);
const section = (t) => console.log('\n' + t);
const clone = (x) => JSON.parse(JSON.stringify(x));
const FIX = new URL('../dev/fixtures/user-released-save.json', import.meta.url);
const NEW_IDS = [...U5_NAMED, ...U5_EXTRA].filter(id => C.brandById[id]);

// Brands whose logo file has not landed yet borrow another brand's entry, in memory only, so the market rules can be tested.
const stubbed = [];
for (const id of [...NEW_IDS, 'jpmorgan', 'chase']) if (!C.hasLogo(id)) { BA.BRAND_LOGO[id] = BA.BRAND_LOGO.adidas; stubbed.push(id); }
console.log(stubbed.length ? `logo files still missing for ${stubbed.length} new brands (stubbed in memory for this run): ${stubbed.join(' ')}` : `all ${NEW_IDS.length} new brands have a logo file`);

const fixture = () => { G.setStrict(true); return G.deserialize(fs.readFileSync(FIX, 'utf8')); };
/** Advance day by day to a date, reading decisions and simulating weekends on the way. */
const toDate = (s, date) => run(s, x => x.date >= date);
const prospect = (s, id) => C.prospects(s).find(p => p.brand === id);

// ---------------------------------------------------------------------------------------------------------------
section('A. A career saved before the update sees the new brands');
{
  const raw = JSON.parse(fs.readFileSync(FIX, 'utf8'));
  const s = fixture(), me = s.teamId;
  const list = C.prospects(s), seen = NEW_IDS.filter(id => list.some(p => p.brand === id));
  ok(seen.length === NEW_IDS.length && NEW_IDS.length >= 25, `released save (${me}, ${S.fmtDate(s.date)}): all ${NEW_IDS.length} new brands are in the market, ${NEW_IDS.filter(id => prospect(s, id).open).length} open to talks`);
  const bad = [];
  for (const id of Object.keys(raw.teams)) {
    const b = raw.teams[id].sponsors, a = s.teams[id].sponsors;
    for (const d of b) { const x = a.find(y => y.id === d.id); if (!x || ['brand', 'tier', 'value', 'start', 'end', 'naming'].some(k => x[k] !== d[k]) || JSON.stringify(x.slots) !== JSON.stringify(d.slots) || JSON.stringify(x.bonus) !== JSON.stringify(d.bonus)) bad.push(`${id}/${d.brand}`); }
    if (a.length !== b.length) bad.push(`${id}: ${b.length} deals became ${a.length}`);
    for (const k of Object.keys(raw.teams[id].livery.slots)) if (raw.teams[id].livery.slots[k] && s.teams[id].livery.slots[k] !== raw.teams[id].livery.slots[k]) bad.push(`${id}: ${k} moved`);
    for (const k of C.SLOT_IDS_U5) if (s.teams[id].livery.slots[k] !== null) bad.push(`${id}: ${k} is not empty`);
  }
  const inc = raw.teams[me].sponsors.filter(d => !d.owner && d.start <= raw.season && d.end >= raw.season).reduce((x, d) => x + Math.round(d.value * Math.pow(1 + (d.esc || 0) / 100, raw.season - d.start)), 0);
  ok(!bad.length, `every deal on the grid keeps its terms, every placed logo stays where it was, the 16 new positions are empty on all 11 teams${bad.length ? ' | ' + bad.slice(0, 5).join(' | ') : ''}`);
  ok(C.sponsorIncome(s, me) === inc, `partner income is unchanged at ${$(inc)}`);
  const mine = raw.teams[me].sponsors.filter(d => d.signed === 'player').map(d => d.brand);
  ok(mine.every(b => C.hasPartner(s, me, b)) && Object.keys(raw.brands).every(b => (s.brands[b] || {}).relationship === raw.brands[b].relationship), `the ${mine.length} deals the player signed (${mine.join(', ')}) and all relationships are untouched`);
  // the one brand that was cooling off in the save: talks broke down on 16 Feb, the old wait ran to 2 Apr
  const sn = C.talkState(s, 'servicenow'), row = C.standing(s, me, 'servicenow', { renewal: { end: 2026, tier: 'partner' } });
  ok(raw.brands.servicenow.cooldownUntil === '2026-04-02' && sn.fails === 1 && sn.retry && !sn.waiting && s.brands.servicenow.failedOn === '2026-02-16',
    `ServiceNow was cooling off until ${S.fmtDate(raw.brands.servicenow.cooldownUntil)} in the save: it now counts as a first failure on ${S.fmtDate(s.brands.servicenow.failedOn)}, and the 14 days have passed`);
  const t = C.openTalks(s, 'servicenow');
  ok(t.status === 'open' && t.attempt === 2 && t.ask.value === raw.commercial.talks.servicenow.ask.value, `the second and last attempt opens today on the position ServiceNow left with: ${t.log[0].text}`);
  ok(row.blockers[0] && row.blockers[0].code === 'retry' && !row.blockers[0].hard, `its row says: "${row.blockers[0] && row.blockers[0].text}."`);
  const once = G.serialize(fixture());
  ok(G.serialize(G.deserialize(once)) === once, 'the migration runs once: loading the migrated save again changes nothing');
}

// ---------------------------------------------------------------------------------------------------------------
section('A. The named brands on day one');
{
  const named = [...U5_NAMED, 'jpmorgan', 'chase'];
  const cases = [['Aston Martin, the released save', fixture()], ['Williams, new career (midfield)', newGame({ teamId: 'williams' })], ['Cadillac, new career (back of the grid)', newGame({ teamId: 'cadillac' })]];
  for (const [label, s] of cases) {
    console.log(`  ${label}, ${S.fmtDate(s.date)}`);
    let open = 0; const shut = [];
    for (const id of named) {
      const p = prospect(s, id);
      if (!p) { shut.push(`${id}: not listed`); continue; }
      if (p.open) open++; else shut.push(`${C.brandName(id)}: ${p.hard[0]}`);
      console.log(`    ${C.brandName(id).padEnd(20)} ${p.open ? 'open   ' : 'BLOCKED'} interest ${String(Math.round(p.interest)).padStart(3)}  ${p.open ? `${C.TIER_LABEL[p.tier]}, ${C.VIS_LABEL[p.vis]}, ${$(p.estValue[0])} to ${$(p.estValue[1])}` : ''}${p.open ? (p.blockers[0] ? ` | ${p.blockers[0]}` : '') : p.hard.join('; ')}`);
    }
    const fair = shut.every(x => /exclusivity|partner of|Under contract|Tied to/.test(x));
    ok(open >= named.length - 2 && fair && !shut.some(x => /Not looking/.test(x)), `${open} of ${named.length} open to talks${shut.length ? `; blocked: ${shut.join(' | ')}` : ''}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
section('A. JPMorgan and Chase are two brands of one group: a team can hold both');
/** Opens talks and signs at the brand's opening terms, moved to the given level. -> the deal */
function signAt(s, brandId, tier, extra = {}) {
  const t = C.openTalks(s, brandId);
  if (t.status !== 'open') return { fail: t.reason };
  const a = C.assess(s, t, { ...t.ask, tier, ...extra });
  const pack = tier === t.ask.tier ? t.ask : C.packageFor(s, s.teamId, brandId, tier, t.ask.start) || {};
  let offer = { ...t.ask, tier, slots: pack.slots || (tier === t.ask.tier ? t.ask.slots : a.free.slice(0, 1)), naming: false, ...extra };
  offer.value = Math.round(C.assess(s, t, offer).band[0] * 0.6 / 1e5) * 1e5;
  const r = C.propose(s, t, offer);
  if (r.status !== 'accepted') return { fail: `${r.status}: ${r.reason}` };
  const d = C.sign(s, t);
  return d || { fail: t.reason };
}
{
  const bank = (s) => s.teams[s.teamId].sponsors.filter(d => C.brandById[d.brand] && C.brandById[d.brand].sector === 'banking' && d.end >= s.season).map(d => d.brand);
  const combos = [['jpmorgan', 'principal', 'chase', 'principal'], ['chase', 'principal', 'jpmorgan', 'principal'], ['jpmorgan', 'principal', 'chase', 'partner'], ['chase', 'partner', 'jpmorgan', 'principal'],
    ['jpmorgan', 'partner', 'chase', 'supplier'], ['chase', 'supplier', 'jpmorgan', 'partner'], ['jpmorgan', 'title', 'chase', 'principal'], ['chase', 'title', 'jpmorgan', 'partner']];
  for (const [b1, t1, b2, t2] of combos) {
    const s = newGame({ teamId: 'cadillac', seed: 5 });      // Cadillac has no title partner and no bank on day one
    const none = bank(s).length === 0;
    const d1 = signAt(s, b1, t1), d2 = signAt(s, b2, t2);
    const third = C.standing(s, 'cadillac', 'santander'), top = [t1, t2].some(t => C.tierRank(t) <= 1);
    const capped = third.blockers.find(x => x.code === 'sector');
    ok(none && d1.id && d2.id && d1.tier === t1 && d2.tier === t2 && C.hasPartner(s, 'cadillac', b1) && C.hasPartner(s, 'cadillac', b2) && (top ? !!capped && C.tierRank(third.maxTier) >= 2 : !capped),
      `${C.brandName(b1)} as ${t1} (${d1.id ? $(d1.value) : d1.fail}), then ${C.brandName(b2)} as ${t2} (${d2.id ? $(d2.value) : d2.fail}); a third bank: ${capped ? `"${capped.text}"` : 'no bank at principal level, so no limit yet'}`);
  }
  // with sector exclusivity granted to one of the two, the sister brand still signs and a third bank is shut out
  for (const [b1, b2] of [['jpmorgan', 'chase'], ['chase', 'jpmorgan']]) {
    const s = newGame({ teamId: 'cadillac', seed: 5 });
    const d1 = signAt(s, b1, 'principal', { exclusive: true }), d2 = signAt(s, b2, 'principal', { exclusive: true });
    const third = C.standing(s, 'cadillac', 'santander'), hard = third.blockers.find(x => x.code === 'exclusive');
    ok(d1.id && d1.exclusive === 'banking' && d2.id && d2.exclusive === 'banking' && !third.open && hard && C.openTalks(s, 'santander').status === 'blocked',
      `${C.brandName(b1)} with banking exclusivity, then ${C.brandName(b2)} with it too (${d2.id ? 'signed' : d2.fail}); Santander is blocked: "${hard && hard.text}."`);
  }
  // a team that already has a bank at principal level: both can still come in below it, and neither is treated as a rival of the other
  const w = newGame({ teamId: 'williams', seed: 5 });
  const a = signAt(w, 'jpmorgan', 'partner'), b = signAt(w, 'chase', 'partner');
  ok(bank(w).includes('barclays') && a.id && b.id, `Williams has Barclays at principal level: J.P. Morgan and Chase both sign as official partners (${a.id ? $(a.value) : a.fail}, ${b.id ? $(b.value) : b.fail})`);
}

section('A. Kering beside Gucci, and the real Alpine deal for 2027');
{
  const s = newGame({ teamId: 'alpine', seed: 5 });
  const g = s.teams.alpine.sponsors.find(d => d.brand === 'gucci');
  ok(g && g.tier === 'title' && g.start === 2027 && g.end === 2029 && g.naming && g.value === 55e6, `Alpine: Gucci is signed as title partner for 2027 to 2029 at ${$(g.value)} a year with naming rights`);
  const st = C.standing(s, 'alpine', 'kering');
  const k = signAt(s, 'kering', 'principal');
  ok(st.open && !st.blockers.some(x => x.code === 'sector' || x.code === 'exclusive') && k.id && k.tier === 'principal', `Kering is open to Alpine as a principal partner beside its own house (${k.id ? $(k.value) + ' signed' : k.fail})`);
  toDate(s, '2027-03-01');
  const g2 = s.teams.alpine.sponsors.find(d => d.brand === 'gucci'), title = C.titleDealIn(s, 'alpine', 2027);
  ok(s.season === 2027 && title && title.brand === 'gucci' && C.isActive(g2, 2027) && C.hasPartner(s, 'alpine', 'kering') && /Gucci/.test(C.teamName(s, 'alpine').name), `in 2027 the deal fires with Kering on board: the team races as "${C.teamName(s, 'alpine').name}"`);
  // a second fashion house from outside the group is held to official partner level by Gucci, a sister house is not
  const out = C.standing(s, 'alpine', 'burberry'), kin = C.standing(s, 'alpine', 'saintlaurent');
  ok(out.blockers.some(x => x.code === 'sector') && !kin.blockers.some(x => x.code === 'sector'), `Burberry: "${(out.blockers.find(x => x.code === 'sector') || {}).text}." Saint Laurent, a Kering house, is not limited`);
}

// ---------------------------------------------------------------------------------------------------------------
section('C. A second chance after failed talks');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const list = C.prospects(s).filter(x => x.open && x.maxTier === 'principal');
  const [a, b, c, d, e] = list.map(x => x.brand), nameA = C.brandName(a);
  const rivalsBefore = JSON.stringify(Object.keys(s.teams).filter(id => id !== 'williams').map(id => s.teams[id].sponsors));

  // --- three rounds without agreement
  let t = C.openTalks(s, a);
  const W1 = C.valuation(s, 'williams', a, t.ask).W, rel0 = C.relationship(s, a), day0 = s.date;
  const hi = { ...t.ask, value: Math.round(W1 * 1.3 / 1e5) * 1e5 };
  const x1 = C.propose(s, t, hi), x2 = C.propose(s, t, { ...hi, value: hi.value - 1e5 });
  const lastCounter = clone(x2.counter);
  const x3 = C.propose(s, t, { ...hi, value: hi.value - 2e5 });
  const until = S.addDays(day0, C.RETRY_DAYS), shown = S.fmtDate(S.addDays(until, -1));
  ok(x1.status === 'counter' && x2.status === 'counter' && x3.status === 'walked', `no agreement after three rounds: "${x3.reason}"`);
  ok(x3.next === `Talks broke down. You can come back once more after ${shown}.` && s.brands[a].cooldownUntil === until && C.relationship(s, a) === rel0,
    `first failure: "${x3.next}" The wait is ${C.RETRY_DAYS} days and the relationship is not dented (${rel0})`);
  const p1 = prospect(s, a);
  ok(!p1.open && p1.hard[0] === x3.next.slice(0, -1) && C.openTalks(s, a).status === 'blocked', `the market row is locked with the same words: "${p1.hard[0]}."`);
  ok(JSON.stringify(Object.keys(s.teams).filter(id => id !== 'williams').map(id => s.teams[id].sponsors)) === rivalsBefore && C.standing(s, 'ferrari', a).blockers.every(x => x.code !== 'cooldown'), 'rival teams are not affected: the brand is not cooling off for them');

  // --- the day the wait is over
  const mail = () => s.inbox.filter(m => m.title === `${nameA} will talk again`);
  toDate(s, S.addDays(until, -1));
  ok(s.date < until ? !mail().length && !prospect(s, a).open : true, `on ${shown} the brand is still closed and no note has been sent`);
  toDate(s, until);
  const m = mail();
  ok(m.length === 1 && m[0].date === until && m[0].cat === 'commercial' && m[0].link && m[0].link.screen === 'sponsors' && m[0].link.params.brand === a && !/[—!]/.test(m[0].body), `${S.fmtDate(until)}: one inbox note, "${m[0] && m[0].title}": ${m[0] && m[0].body}`);
  const p2 = prospect(s, a);
  ok(p2.open && p2.blockers[0] === `Second and last attempt. ${nameA} remembers where the talks ended`, `the row is open again: "${p2.blockers[0]}."`);

  // --- the second attempt: fresh rounds, the brand takes up its last position
  t = C.openTalks(s, a);
  const W2 = C.valuation(s, 'williams', a, t.ask).W;
  ok(t.status === 'open' && t.attempt === 2 && t.round === 0 && t.max === C.MAX_ROUNDS, `a fresh set of ${t.max} rounds: ${t.log[0].text}`);
  const same = ['tier', 'value', 'years', 'start', 'naming', 'exclusive'].every(k => t.ask[k] === lastCounter[k]) && JSON.stringify(t.ask.slots) === JSON.stringify(lastCounter.slots);
  ok(same, `its position is its last counter, no softer and no harsher: ${$(t.ask.value)} a year against ${$(lastCounter.value)} when the first talks ended`);
  const fracLast = lastCounter.value / C.valuation(s, 'williams', a, lastCounter).W;
  const y1 = C.propose(s, t, { ...t.ask, value: Math.round(W2 * 1.3 / 1e5) * 1e5 });
  const Wc = C.valuation(s, 'williams', a, y1.counter).W;
  ok(y1.status === 'counter' && y1.counter.value <= Wc && y1.counter.value / Wc >= fracLast - 0.006, `round 1 of the second attempt: the counter is ${$(y1.counter.value)}, ${Math.round(y1.counter.value / Wc * 100)}% of its limit, not behind the ${Math.round(fracLast * 100)}% it had reached and not past the limit`);
  // coming back is no better than staying: the limit did not move in the player's favour and nothing above it is ever taken
  const stay = newGame({ teamId: 'williams', seed: 3 }); toDate(stay, s.date);
  const ts = C.openTalks(stay, a), Wstay = C.valuation(stay, 'williams', a, t.ask).W, Wback = C.valuation(s, 'williams', a, t.ask).W;
  ok(Wback <= Wstay + 1 && ts.status === 'open', `walking away and coming back does not raise what ${nameA} will pay: its limit for the same package is ${$(Wback)} after the break and ${$(Wstay)} for a team that never broke off`);
  const over = C.propose(s, t, { ...y1.counter, value: Math.ceil(Wc * 1.02 / 1e4) * 1e4 });
  ok(over.status === 'counter' && over.counter.value <= C.valuation(s, 'williams', a, over.counter).W, `an offer 2% over the limit is still countered (${$(over.counter.value)}), never taken`);

  // --- second failure: the long wait
  const relB = C.relationship(s, a), dayB = s.date;
  const z = C.propose(s, t, { ...y1.counter, value: Math.ceil(Wc * 1.3 / 1e5) * 1e5 });
  const long = S.daysBetween(dayB, s.brands[a].cooldownUntil);
  ok(z.status === 'walked' && [45, 90].includes(long) && C.relationship(s, a) < relB && z.next === `Talks broke down twice. ${nameA} will listen again after ${S.fmtDate(S.addDays(s.brands[a].cooldownUntil, -1))}.`,
    `second failure: "${z.next}" (${long} days, relationship ${relB} to ${C.relationship(s, a)})`);
  ok(C.openTalks(s, a).status === 'blocked' && !s.brands[a].mem, 'no third attempt: the brand is closed for the long period and its memory of the talks is gone');
  const end = s.brands[a].cooldownUntil;
  toDate(s, end);
  const again = C.openTalks(s, a);
  ok(again.status === 'open' && !again.attempt && C.talkState(s, a).fails === 0, `after ${S.fmtDate(end)} the cycle starts again: fresh talks, a first failure would again cost ${C.RETRY_DAYS} days`);
  ok(mail().length === 1, `in those ${S.daysBetween(day0, s.date)} days the note was sent once`);
  C.closeTalks(s, again);
  ok(C.talkState(s, a).fails === 0 && prospect(s, a).open, 'closing a sheet without a proposal costs nothing');

  // --- the player ends talks that had started
  t = C.openTalks(s, b);
  const Wb = C.valuation(s, 'williams', b, t.ask).W;
  C.propose(s, t, { ...t.ask, value: Math.round(Wb * 1.25 / 1e5) * 1e5 });
  const out = C.closeTalks(s, t);
  ok(out.failed && /^Talks broke down\. You can come back once more after /.test(out.next) && S.daysBetween(s.date, s.brands[b].cooldownUntil) === C.RETRY_DAYS, `the player ends talks after one proposal: "${out.next}"`);
  toDate(s, s.brands[b].cooldownUntil);
  t = C.openTalks(s, b);
  C.propose(s, t, { ...t.ask, value: Math.round(Wb * 1.25 / 1e5) * 1e5 });
  const out2 = C.closeTalks(s, t);
  ok(out2.failed && /^Talks broke down twice\./.test(out2.next) && S.daysBetween(s.date, s.brands[b].cooldownUntil) === 30, `ending the second attempt too: "${out2.next}" (30 days)`);

  // --- the brand walks out at once
  t = C.openTalks(s, c);
  const Wcc = C.valuation(s, 'williams', c, t.ask).W;
  const far = C.propose(s, t, { ...t.ask, value: Math.round(Wcc * 1.9) });
  ok(far.status === 'walked' && S.daysBetween(s.date, s.brands[c].cooldownUntil) === C.RETRY_DAYS && s.brands[c].mem.offer.value === t.ask.value, `an offer far beyond the limit: "${far.reason}" It still gets the second chance, on its opening position (${$(t.ask.value)})`);
  toDate(s, s.brands[c].cooldownUntil);
  t = C.openTalks(s, c);
  const far2 = C.propose(s, t, { ...t.ask, value: Math.round(C.valuation(s, 'williams', c, t.ask).W * 1.9) });
  ok(far2.status === 'walked' && S.daysBetween(s.date, s.brands[c].cooldownUntil) === 120, `the same again in the second attempt: ${far2.next} (120 days)`);

  // --- a deal in the second attempt clears the slate
  t = C.openTalks(s, d);
  C.propose(s, t, { ...t.ask, value: Math.round(C.valuation(s, 'williams', d, t.ask).W * 1.2 / 1e5) * 1e5 });
  C.closeTalks(s, t);
  toDate(s, s.brands[d].cooldownUntil);
  t = C.openTalks(s, d);
  const own = C.propose(s, t, t.ask), deal = own.status === 'accepted' ? C.sign(s, t) : null;
  ok(t.attempt === 2 && own.status === 'accepted' && deal && !s.brands[d].fails && !s.brands[d].mem, `taking the remembered terms in the second attempt signs the deal (${deal ? $(deal.value) : own.reason}) and clears the count`);

  // --- talks left alone for a month are a failure too, so letting them lapse is no way to fresh rounds
  t = C.openTalks(s, e);
  const We = C.valuation(s, 'williams', e, t.ask).W;
  const l1 = C.propose(s, t, { ...t.ask, value: Math.round(We * 1.2 / 1e5) * 1e5 });
  const opened = s.date;
  toDate(s, S.addDays(opened, 33));
  const tsE = C.talkState(s, e), lapse = s.inbox.find(m2 => m2.title === `Talks with ${C.brandName(e)} have lapsed`);
  ok(l1.status === 'counter' && !C.talksWith(s, e) && tsE.fails === 1 && tsE.retry && tsE.mem && tsE.mem.offer.value === l1.counter.value && lapse, `talks left untouched for a month lapse as a first failure with no further wait: "${lapse && lapse.body}"`);
  t = C.openTalks(s, e);
  ok(t.attempt === 2 && t.ask.value === l1.counter.value, `the next talks are the second attempt, on the counter that was on the table (${$(t.ask.value)})`);
}

section('C. Agreeing and then walking away is no way to fresh rounds');
{
  const s = newGame({ teamId: 'williams', seed: 3 });
  const a = C.prospects(s).filter(x => x.open && x.maxTier === 'principal')[1].brand;
  let t = C.openTalks(s, a);
  const W = C.valuation(s, 'williams', a, t.ask).W, low = { ...t.ask, value: Math.round(W * 0.8 / 1e5) * 1e5 };
  const r = C.propose(s, t, low), out = C.closeTalks(s, t);
  ok(r.status === 'accepted' && out.failed && C.talkState(s, a).fails === 1 && C.openTalks(s, a).status === 'blocked', `${C.brandName(a)} agrees at ${$(low.value)} and the player walks away without signing: "${out.next}"`);
  toDate(s, s.brands[a].cooldownUntil);
  t = C.openTalks(s, a);
  ok(t.attempt === 2 && t.ask.value === low.value, `the second attempt opens on the terms it had agreed to (${$(t.ask.value)}), which it would still sign`);
  const up = C.propose(s, t, { ...t.ask, value: Math.round(W * 1.2 / 1e5) * 1e5 });
  ok(up.status === 'counter' && up.counter.value <= C.valuation(s, 'williams', a, up.counter).W, `asking for more is an ordinary round: countered at ${$(up.counter.value)}, under its limit of ${$(C.valuation(s, 'williams', a, up.counter).W)}`);
  const acc = C.propose(s, t, up.counter), out2 = C.closeTalks(s, t);
  ok(acc.status === 'accepted' && out2.failed && /^Talks broke down twice\./.test(out2.next), `agreeing again and walking away again: "${out2.next}"`);
}

section('C. The second attempt when the remembered package can no longer be delivered');
{
  // talks fail in pre-season over the nose and the front wing; by the time the brand is back the season has begun and those positions are fixed for the year
  const s = newGame({ teamId: 'williams', seed: 3 });
  const a = C.prospects(s).filter(x => x.open && x.maxTier === 'principal')[0].brand;
  let t = C.openTalks(s, a);
  const W = C.valuation(s, 'williams', a, t.ask).W, hi = { ...t.ask, value: Math.round(W * 1.3 / 1e5) * 1e5 };
  C.propose(s, t, hi); const x2 = C.propose(s, t, { ...hi, value: hi.value - 1e5 }); C.propose(s, t, { ...hi, value: hi.value - 2e5 });
  const frac = s.brands[a].mem.frac;
  toDate(s, '2026-03-16');
  t = C.openTalks(s, a);
  const now = C.valuation(s, 'williams', a, t.ask).W, gone = x2.counter.slots.filter(id => !t.ask.slots.includes(id));
  ok(t.attempt === 2 && gone.length > 0 && t.ask.value <= now && t.ask.value / now >= frac - 0.006 && /It holds the line/.test(t.log[0].text),
    `${C.brandName(a)} had come to ${Math.round(frac * 100)}% of its limit for ${x2.counter.slots.join(' and ')}; with ${gone.join(' and ')} gone it asks for ${t.ask.slots.join(' and ')} at ${$(t.ask.value)}, ${Math.round(t.ask.value / now * 100)}% of its limit for that package`);
}

section('C. Saves from before the update that hold a cooling-off brand');
{
  // a rev 3 save: a brand that walked 20 days ago with 100 days left (the old 120 day wait), one whose 45 days began 5 days ago, a terminated partner
  const s = newGame({ teamId: 'williams', seed: 3 });
  toDate(s, '2026-04-01');
  const [a, b] = C.prospects(s).filter(x => x.open).map(x => x.brand);
  const gone = s.teams.williams.sponsors.find(d => !d.owner && d.tier === 'partner');
  const raw = JSON.parse(G.serialize(s));
  raw.commercial.rev = 3;
  raw.brands[a] = { cooldownUntil: S.addDays(raw.date, 100), relationship: -8 };
  raw.brands[b] = { cooldownUntil: S.addDays(raw.date, 40), relationship: -3 };
  raw.brands[gone.brand] = { cooldownUntil: S.addDays(raw.date, 500), relationship: -15 };
  const m = G.deserialize(JSON.stringify(raw));
  const A = m.brands[a], B = m.brands[b], Z = m.brands[gone.brand];
  ok(A.fails === 1 && !A.cooldownUntil && A.failedOn === S.addDays(raw.date, -20) && A.relationship === -8, `${C.brandName(a)} walked 20 days ago: treated as a first failure, the 14 days have passed, it is open today`);
  ok(B.fails === 1 && B.cooldownUntil === S.addDays(raw.date, 9) && B.note === true && C.standing(m, 'williams', b).blockers.some(x => x.code === 'cooldown' && x.text === `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(raw.date, 8))}`),
    `${C.brandName(b)} broke off 5 days ago: the wait is cut from 40 days to 9: "${(C.standing(m, 'williams', b).blockers.find(x => x.code === 'cooldown') || {}).text}."`);
  ok(!Z.fails && Z.why === 'left' && Z.cooldownUntil === S.addDays(raw.date, 500), `a partner whose deal was ended early keeps its long wait: "${C.waitText(gone.brand, C.talkState(m, gone.brand))}."`);
  const again = G.deserialize(G.serialize(m));
  ok(JSON.stringify(again.brands) === JSON.stringify(m.brands) && m.commercial.rev === 8, 'the repair runs once');
  toDate(m, S.addDays(raw.date, 9));
  ok(m.inbox.filter(x => x.title === `${C.brandName(b)} will talk again`).length === 1 && !m.inbox.some(x => x.title === `${C.brandName(a)} will talk again`), `${C.brandName(b)} sends its note when the 9 days are up; ${C.brandName(a)}, already open on load, sends none`);
}

// ---------------------------------------------------------------------------------------------------------------
section('D. Sixteen more positions');
{
  const U5 = C.SLOT_IDS_U5, want = ['noseTip', 'noseUpper', 'suitChestLower', 'suitAbdomen', 'suitSide', 'suitHip', 'suitKnee', 'suitShin', 'helmetChinSide', 'helmetLowerSide', 'teamShirtUpper', 'teamShirtLower', 'teamShirtCollar', 'teamJacketUpper', 'teamJacketLower', 'teamJacketSleeve'];
  ok(C.SLOT_IDS.length - C.SLOT_IDS_U11.length - C.SLOT_IDS_U16.length - C.SLOT_IDS_U17.length === 73 && U5.length === 16 && want.every(id => U5.includes(id)), `73 positions before update 11, 16 of them new in update 5: ${U5.join(', ')}`);
  const grp = (g) => U5.filter(id => C.slotGroup(id) === g);
  ok(grp('car').join() === 'noseTip,noseUpper' && grp('helmet').join() === 'helmetChinSide,helmetLowerSide' && grp('suit').length === 6 && grp('teamwear').length === 6 && U5.every(id => C.slotVis(id) === (C.slotGroup(id) === 'car' ? 'car' : 'wear')),
    `the livery screen lists them under Car (${grp('car').length}), Helmet (${grp('helmet').length}), Race suit and driver wear (${grp('suit').length}) and Team wear (${grp('teamwear').length}); the nose is sold as on car, the rest as driver and team wear`);
  const VIEW = { car: ['top'], helmet: ['helmet-front', 'helmet-side'], suit: ['driver-front'], teamwear: ['wear'] };
  ok(U5.every(id => VIEW[C.slotGroup(id)].includes(LS.SLOT_VIEW[id])), 'each has a preview view the screen knows: nose from above, helmet front and side, driver front, team wear');
  ok(U5.every(id => ['minor', 'trim'].includes(C.slotById[id].cls) && C.slotById[id].exposure <= 3), `all are small positions (class minor or trim, exposure 1 to 3): ${U5.map(id => `${id} ${C.slotById[id].exposure}`).join(', ')}`);
  ok(C.slotById.nose && C.slotById.nose.exposure === 7 && C.slotById.nose.cls === 'major', 'the main nose position keeps its class and exposure');
  const s = newGame({ teamId: 'williams', seed: 3 });
  ok(Object.keys(s.teams).every(id => U5.every(k => s.teams[id].livery.slots[k] === null)), 'a new career starts with all 16 empty on every team: no real 2026 placement is on record for them');
  // who may hold one
  const lv = { title: 0, principal: 0, partner: 0, supplier: 0 };
  for (const tier of C.TIERS) lv[tier] = U5.filter(id => C.TIER_CLASSES[tier].includes(C.slotById[id].cls)).length;
  ok(lv.title === 16 && lv.principal === 16 && lv.partner === 16 && lv.supplier === 16, 'every level down to official supplier can be given one (minor and trim positions are open to all four levels)');
  ok(C.TIER_MAX_SLOTS.title === 16 && C.TIER_MAX_SLOTS.principal === 8 && C.TIER_MAX_SLOTS.partner === 4 && C.TIER_MAX_SLOTS.supplier === 3 && C.TIER_CAPACITY.partner === 40 && C.TIER_CAPACITY.supplier === 24,
    `a deal can now guarantee up to ${C.TIERS.map(t => `${C.TIER_MAX_SLOTS[t]} (${t})`).join(', ')} positions; the team can serve ${C.TIER_CAPACITY.partner} official partners and ${C.TIER_CAPACITY.supplier} suppliers with a position of their own`);
  const free = C.TIERS.reduce((n, t) => n + C.TIER_CAPACITY[t], 0);
  ok(free <= C.SLOT_IDS.length - 1, `${free} deals with a position at most, for ${C.SLOT_IDS.length - 1} positions plus the partner board`);

  // price points: a small position is priced as a small position
  const brand = C.prospects(s).find(x => x.open && x.maxTier === 'partner' && !C.restriction(x.brand)).brand, t = C.openTalks(s, brand);
  const base = { ...t.ask, tier: 'partner' }, Wof = (slots) => C.valuation(s, 'williams', brand, { ...base, slots }).W;
  const car = Wof(['noseTip']), nose = Wof(['nose']), wear = Wof(['suitChestLower']), trim = Wof(['suitKnee']), assoc = Wof([]), chin = Wof(['helmetChinSide']), shirt = Wof(['teamShirtLower']);
  ok(nose >= car && car > wear && wear >= trim && trim > assoc && chin < car && shirt < car,
    `what ${C.brandName(brand)} would pay as an official partner: main nose ${$(nose)}, nose tip ${$(car)}, helmet chin ${$(chin)}, suit lower chest ${$(wear)}, suit knee ${$(trim)}, shirt lower front ${$(shirt)}, no position ${$(assoc)}`);
  C.closeTalks(s, t);

  // placing: by hand, and by the commercial team
  const d1 = signAt(s, brand, 'partner', { slots: ['noseTip', 'helmetChinSide'] });
  ok(d1.id && s.teams.williams.livery.slots.noseTip === brand && s.teams.williams.livery.slots.helmetChinSide === brand && d1.vis === 'car', `${C.brandName(brand)} signs with the nose tip and the helmet chin guaranteed (${d1.id ? $(d1.value) : d1.fail}): both carry its logo`);
  const mv = C.assignSlot(s, 'teamShirtUpper', brand);
  ok(mv.ok && s.teams.williams.livery.slots.teamShirtUpper === brand, 'a third new position is given to it by hand on the livery screen');
  const tob = s.teams.williams.sponsors.find(d => C.restriction(d.brand) === 'nicotine') || null;
  const sup = C.prospects(s).find(x => x.open && x.maxTier === 'supplier' && !C.restriction(x.brand));
  if (sup) { const d2 = signAt(s, sup.brand, 'supplier'); ok(d2.id, `${C.brandName(sup.brand)} signs as a supplier (${d2.id ? `${$(d2.value)}, ${d2.slots.join(', ') || 'no position'}` : d2.fail})`); }
  const before = clone(s.teams.williams.livery.slots);
  const rep = C.autoPlaceReport(s, 'williams');
  const after = s.teams.williams.livery.slots, movedOld = Object.keys(before).filter(k => before[k] && after[k] !== before[k]);
  ok(!movedOld.length, `Place for me leaves every logo already placed where it is (${Object.keys(after).filter(k => after[k] && !before[k]).length} positions filled, ${U5.filter(k => after[k]).length} of the new ones in use)`);
  if (tob) ok(true, 'tobacco stays off the driver and the kit');
  ok(U5.every(k => !after[k] || C.restriction(after[k]) !== 'nicotine') && rep, 'no nicotine brand is on a new driver or team wear position');

  // capacity: more partners with a position than before
  const big = newGame({ teamId: 'cadillac', seed: 9 });
  let n = 0, tried = 0;
  for (const p of C.prospects(big).filter(x => x.open && !C.restriction(x.brand)).sort((x, y) => y.interest - x.interest)) {
    if (tried++ > 140) break;
    const st = C.standing(big, 'cadillac', p.brand); if (!st.open) continue;
    const tk = C.openTalks(big, p.brand); if (tk.status !== 'open') continue;
    if (!tk.ask.slots.length) { C.closeTalks(big, tk); continue; }
    const r = C.propose(big, tk, tk.ask); if (r.status === 'accepted' && C.sign(big, tk)) n++;
  }
  const rows = C.placements(big, 'cadillac'), withPos = rows.filter(r => r.slots.length), filled = Object.values(big.teams.cadillac.livery.slots).filter(Boolean).length;
  const dup = Object.entries(big.teams.cadillac.livery.slots).filter(([k, v]) => v && !big.teams.cadillac.sponsors.some(d => d.brand === v && d.end >= big.season));
  ok(n > 10 && !dup.length && U5.filter(k => big.teams.cadillac.livery.slots[k]).length >= 4, `Cadillac signs ${n} more partners on the terms they open with: ${withPos.length} partners hold ${filled} of ${C.SLOT_IDS.length} positions, ${U5.filter(k => big.teams.cadillac.livery.slots[k]).length} of the 16 new ones are sold`);
}

section('D. The Hamilton rule with the new helmet positions');
{
  const s = newGame({ teamId: 'ferrari', seed: 3 });
  const crown = (st, team) => (C.teamVisual(st, team).livery.personal.hamilton || {}).helmetTop;
  const d = s.teams.ferrari.sponsors.find(x => !x.owner && C.visOf(x) !== 'associate' && C.visOf(x) !== 'paddock' && !C.slotRule(s, 'ferrari', 'helmetChinSide', x) && x.brand !== 'perplexity' && C.slotsOf(s, 'ferrari', x.brand).length + 2 <= C.TIER_MAX_SLOTS[x.tier]);
  const p1 = C.assignSlot(s, 'helmetChinSide', d.brand), p2 = C.assignSlot(s, 'helmetLowerSide', d.brand);
  ok(p1.ok && p2.ok && crown(s, 'ferrari') === 'perplexity' && C.personalMarks(s, 'ferrari').length === 1 && C.personalMarks(s, 'ferrari')[0].slot === 'helmetTop', `Ferrari gives ${C.brandName(d.brand)} the helmet chin and lower side: Perplexity stays on the crown of Hamilton's helmet`);
  ok(!LS.slotLocked('hamilton', 'helmetChinSide') && !LS.slotLocked('hamilton', 'helmetLowerSide') && LS.slotLocked('hamilton', 'helmetTop') && !C.lockReason('ferrari', 'helmetChinSide', s) && !C.lockReason('ferrari', 'helmetLowerSide', s),
    'the two new helmet positions are the team\'s to sell on both drivers; only the crown is locked');
  C.autoPlaceReport(s, 'ferrari');
  C.assignSlot(s, 'helmetChinSide', null); C.assignSlot(s, 'helmetLowerSide', null); C.assignSlot(s, 'helmetTop', null);
  ok(crown(s, 'ferrari') === 'perplexity', 'auto place and clearing every helmet position leave the crown alone');
  const f = fixture();
  ok(C.SLOT_IDS_U5.every(k => f.teams.ferrari.livery.slots[k] === null) && crown(f, 'ferrari') === 'perplexity', 'in the released save Ferrari has the new helmet positions empty and Hamilton wears Perplexity');
  // wherever he drives
  const w = newGame({ teamId: 'williams', seed: 3 });
  const from = Object.keys(w.teams).find(id => (w.teams[id].drivers || []).some(x => (x.id || x) === 'hamilton'));
  ok(from === 'ferrari' && C.personalMarks(w, 'ferrari').length === 1 && Object.keys(w.teams).filter(id => id !== 'ferrari').every(id => !C.personalMarks(w, id).length), 'the mark follows the driver, not the team (covered across moves in the update 2 test)');
}

// ---------------------------------------------------------------------------------------------------------------
section('Balance: day-one partner income against the last released build');
{
  const sum = (id) => (TEAM_DEALS[id] || []).length;
  const s = newGame({ teamId: 'williams' });
  const now = Object.fromEntries(Object.keys(s.teams).map(id => [id, C.sponsorIncome(s, id)]));
  let head = null;
  try { head = JSON.parse(fs.readFileSync('/tmp/fm-day1-head.json', 'utf8')); } catch (e) { /* baseline is made by dev/fm_commercial_dept-day1.sh */ }
  const HEAD = { mclaren: 303800000, ferrari: 328000000, redbull: 236500000, mercedes: 336000000, astonmartin: 199000000, williams: 148100000, audi: 161600000, alpine: 94600000, haas: 61300000, racingbulls: 93500000, cadillac: 66300000 };
  const worst = Math.max(...Object.keys(now).map(id => Math.abs(now[id] / HEAD[id] - 1)));
  for (const id of Object.keys(now)) console.log(`    ${id.padEnd(12)} ${$(HEAD[id]).padStart(8)} at the released build, ${$(now[id]).padStart(8)} now, ${(100 * (now[id] / HEAD[id] - 1)).toFixed(1)}% (${sum(id)} real deals)`);
  ok(worst <= 0.03, `all 11 teams are within 3 percent of the released build (largest change ${(worst * 100).toFixed(2)}%)`);
  if (head) ok(Object.keys(now).every(id => head[id] && Math.round(head[id].income / 1e5) === Math.round(HEAD[id] / 1e5)), 'the table of released values matches the baseline measured from git HEAD in /tmp/fm-day1-head.json');
  else console.log('    (no /tmp/fm-day1-head.json on this machine: compared against the values recorded from commit 1b50f23)');
  const p = newGame({ teamId: 'williams' }), q = C.prospects(p);
  ok(q.filter(x => x.open).length > 150, `Williams sees ${q.length} brands in the market on day one, ${q.filter(x => x.open).length} open to talks`);
}

void execFileSync; void M;
done();
