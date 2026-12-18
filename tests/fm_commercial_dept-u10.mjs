// Commercial department, update 10 (fm_commercial_dept): open partner positions and what fills them, and the look and the name
// a title partner brings (Gucci Racing at Alpine from 2027).
// Run: NODE_PATH=/home/user/node_modules node tests/fm_commercial_dept-u10.mjs      (about 40 seconds)
// The careers in dev/fixtures/fm_commercial_dept-u*.json are copies of real saves from the released game. dev/ does not ship; a
// part that needs one says so and is skipped when the file is not there.
import fs from 'node:fs';
import { G, C, ok, done, newGame, run } from './fm_commercial_dept-helpers.mjs';
import * as LS from '../js/livery-slots.js';

const $ = (n) => `$${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)}M`;
const section = (t) => console.log(`\n${t}`);
const FX = new URL('../dev/fixtures/', import.meta.url);
const rawOf = (name) => { try { return fs.readFileSync(new URL(`fm_commercial_dept-${name}.json`, FX), 'utf8'); } catch (e) { return null; } };
const clone = (s) => G.deserialize(G.serialize(s));
const openIds = (o) => Object.values(o.slots).filter(r => r.state === 'open').map(r => r.id);
const emptyIds = (o) => Object.values(o.slots).filter(r => r.state !== 'filled').map(r => r.id);

/** What every reading of the open positions has to hold, whatever the career. */
function sound(s, o, tag) {
  const open = openIds(o);
  ok(o.total === open.length && o.areas.reduce((a, x) => a + x.open, 0) === o.total && o.areas.every(a => a.open === a.slots.length && a.slots.every(id => o.slots[id].state === 'open' && C.slotGroup(id) === a.id)),
    `${tag}: ${o.total} open, and the count by area adds up (${o.areas.map(a => `${a.id} ${a.open}`).join(', ')})`);
  ok(open.every(id => o.slots[id].action && o.slots[id].text) && Object.values(o.slots).every(r => r.state === 'open' || r.action == null),
    `${tag}: every open position says what fills it and carries an action; nothing else does`);
  // nothing is shown as open that cannot be filled: each action is carried out on a copy of the career
  let bad = [];
  for (const id of open) {
    const r = o.slots[id];
    if (r.action === 'place') { const c = clone(s); const x = C.assignSlot(c, id, r.place[0]); if (!x.ok || c.teams[c.teamId].livery.slots[id] !== r.place[0]) bad.push(`${id} place ${r.place[0]}`); }
    else if (r.action === 'market') { if (!(r.market > 0)) bad.push(`${id} market 0`); }
    else if (r.action === 'extra') { if (!(r.extra > 0)) bad.push(`${id} extra 0`); }
    else bad.push(`${id} ${r.action}`);
  }
  ok(!bad.length, `${tag}: each open position can be filled the way it says${bad.length ? ' (' + bad.slice(0, 4).join('; ') + ')' : ''}`);
  for (const a of o.areas) if (a.place) bad.push(o.slots[a.place.slot].state === 'open' && o.slots[a.place.slot].place.includes(a.place.brand) ? null : a.id);
  ok(!bad.filter(Boolean).length, `${tag}: an area that offers to place a waiting partner names an open position it fits`);
}
/** Opens talks for one open position the way the screen does and signs at the brand's own opening terms. */
function signFor(s, slot) {
  const rows = C.marketFor(s, s.teamId, [slot]);
  for (const p of rows.slice(0, 12)) {
    const pk = C.packageWith(s, s.teamId, p.brand, slot); if (!pk) continue;
    const t = C.openTalks(s, p.brand); if (!t || t.status !== 'open') continue;
    const offer = { ...t.ask, tier: pk.tier, start: pk.start, years: pk.years, slots: pk.slots.slice(), naming: false };
    const band = C.assess(s, t, offer).band; offer.value = Math.max(50e3, Math.round(band[0] * 0.8 / 50e3) * 50e3);
    let r = C.propose(s, t, offer);
    for (let i = 0; i < 3 && r.status === 'counter'; i++) r = C.propose(s, t, r.counter);
    if (r.status !== 'accepted') { C.closeTalks(s, p.brand); continue; }
    const d = C.sign(s, t); if (d) return { deal: d, row: p, pk };
  }
  return null;
}

section('Open positions: a fresh career');
{
  const s = newGame({ teamId: 'astonmartin', seed: 7 }); const before = G.serialize(s);
  const t0 = Date.now(); const o = C.openPositions(s); const ms = Date.now() - t0;
  ok(G.serialize(s) === before, `reading the open positions changes nothing in the career (${ms} ms)`);
  ok(o.total > 20 && o.season === 2026 && Object.keys(o.slots).length === C.SLOT_IDS.filter(id => C.slotById[id].cls !== 'board').length, `day one at Aston Martin: ${o.total} of ${Object.keys(o.slots).length} positions are open for ${o.season}`);
  sound(s, o, 'fresh career');
  const slot = o.areas.find(a => a.id === 'helmet').slots[0];
  const m = C.marketFor(s, s.teamId, [slot]);
  ok(G.serialize(s) === before && m.length > 20 && m.every(p => p.open && p.slot === slot && p.slots.includes(slot)) && m.every((p, i) => !i || m[i - 1].estValue[1] >= p.estValue[1]),
    `${m.length} brands would sign with the ${C.slotById[slot].label.toLowerCase()} in the package, best fee first (${m.slice(0, 3).map(p => `${C.brandName(p.brand)} up to ${$(p.estValue[1])}`).join(', ')})`);
  const pk = C.packageWith(s, s.teamId, m[0].brand, slot);
  ok(pk && pk.slots.includes(slot) && pk.value === 0 && pk.start === m[0].start && C.TIER_CLASSES[pk.tier].includes(C.slotById[slot].cls), `the term sheet opens with it: ${pk.tier}, ${pk.years} years from ${pk.start}, positions ${pk.slots.join(', ')}`);
  ok(C.packageWith(s, s.teamId, m[0].brand, Object.keys(o.slots).find(id => o.slots[id].state === 'filled' && o.slots[id].brand && !o.slots[id].leaving)) === null, 'a position that is taken is never put in a package');
  const got = signFor(s, slot);
  const o2 = C.openPositions(s);
  ok(got && got.deal.slots.includes(slot) && s.teams.astonmartin.livery.slots[slot] === got.deal.brand && o2.slots[slot].state === 'filled' && o2.total < o.total,
    got ? `${C.brandName(got.deal.brand)} signs for ${$(got.deal.value)} a year: its logo is on the ${C.slotById[slot].label.toLowerCase()} and ${o2.total} positions are still open` : 'no brand signed for the position');
  const all = C.marketFor(s, s.teamId, o2.areas.flatMap(a => a.slots));
  ok(all.length >= m.length - 1 && all.every(p => o2.slots[p.slot] && o2.slots[p.slot].state === 'open') && new Set(all.map(p => p.brand)).size === all.length, `the market for every open position lists each brand once, each with an open position (${all.length} brands)`);
}

section('Open positions: the careers from the released game');
{
  const u6 = rawOf('u6-user'), u9 = rawOf('u9-user'), u10 = rawOf('u10-user'), fresh = rawOf('u10-fresh');
  if (!u6 || !u9 || !u10 || !fresh) console.log('  skip (dev/fixtures/fm_commercial_dept-u*.json not here)');
  else {
    const a = G.deserialize(u6), oa = C.openPositions(a);
    sound(a, oa, `${a.date}`);
    const held = Object.values(oa.slots).filter(r => r.state === 'held');
    // update 11 added positions that are empty in every older career: the counts of the released build are for the positions it had
    const NEW = [...C.SLOT_IDS_U11, ...C.SLOT_IDS_U16, ...C.SLOT_IDS_U17].filter(id => C.slotById[id].cls !== 'board'), old = (ids) => ids.filter(id => !NEW.includes(id));
    ok(old(emptyIds(oa)).length === 11 && oa.total === 9 + NEW.length && NEW.every(id => oa.slots[id].state === 'open') && held.length === 2 && held.every(r => r.heldFor && r.heldFor.from === 2027 && r.action === null && /2027/.test(r.text)),
      `29 Jun 2026: 11 of the released positions are empty, 9 are open, 2 are promised and say so; the ${NEW.length} positions of updates 11 and 16 are all open (${held.map(r => `${r.id}: ${r.text}`).join(' | ')})`);
    ok(held.map(r => r.heldFor.brand).sort().join() === 'burberry,servicenow', 'the two promised positions wait for Burberry and ServiceNow');
    const b = G.deserialize(u9), ob = C.openPositions(b);
    sound(b, ob, `${b.date}`);
    ok(old(openIds(ob)).sort().join() === 'helmetLowerSide,teamJacketUpper' && ob.season === 2027, `7 Dec 2026, laying out the 2027 car: ${old(openIds(ob)).join(' and ')} are open, with the ${NEW.length} new positions`);
    const c = G.deserialize(u10), oc = C.openPositions(c), at = G.serialize(c);
    sound(c, oc, `${c.date}`);
    const boss = oc.waiting.find(w => w.brand === 'boss');
    ok(old(openIds(oc)).length === 0 && oc.total === NEW.length && boss && !boss.owed && boss.fits.length > 0 && boss.fits.every(id => NEW.includes(id)),
      `1 Jan 2027: every released position is taken; BOSS, which waited with no position it could take, now fits ${boss ? boss.fits.length : 0} of the ${NEW.length} new ones`);
    const offered = oc.areas.filter(x => x.place);
    ok(offered.length === 1 && offered[0].place.brand === 'boss' && Object.values(oc.slots).filter(r => r.action === 'place').length === 1 && oc.slots[offered[0].place.slot].action === 'place',
      `BOSS is put forward once, for the ${offered[0] ? C.slotById[offered[0].place.slot].label.toLowerCase() : '?'}; the other open positions go to the market or to a current partner`);
    ok(C.marketFor(c, c.teamId, []).length === 0 && G.serialize(c) === at, 'with no position asked for the market for open positions is empty, and nothing was changed');
    // the waiting partner is the one tap
    const d = clone(c), area = offered[0];
    if (area) {
      const r = C.assignSlot(d, area.place.slot, area.place.brand), oe = C.openPositions(d);
      ok(r.ok && d.teams[d.teamId].livery.slots[area.place.slot] === 'boss' && oe.total === NEW.length - 1 && !oe.waiting.some(w => w.brand === 'boss') && oe.areas.every(x => !x.place), 'one tap places BOSS: nobody waits and no area offers it again');
    }
    // a partner signed for an open position in the user's career, mid season
    const e = G.deserialize(u6), inc = C.sponsorIncome(e, e.teamId), got = signFor(e, 'helmetLowerSide');
    ok(got && got.deal.slots.includes('helmetLowerSide') && ['car', 'wear'].includes(C.visOf(got.deal)) && C.openPositions(e).total < 9 + NEW.length && C.sponsorIncome(e, e.teamId) >= inc,
      got ? `29 Jun 2026: ${C.brandName(got.deal.brand)} signs for the helmet lower side at ${$(got.deal.value)} a year from ${got.deal.start}, class ${C.visOf(got.deal)}; ${C.openPositions(e).total} positions are left` : 'no brand signed for the helmet lower side');
    const f = G.deserialize(fresh), of = C.openPositions(f);
    sound(f, of, `fresh career of ${f.date}`);
    ok(of.total === 39 + NEW.length, `the career started on the released build: ${of.total} open (${of.areas.map(x => `${x.id} ${x.open}`).join(', ')})`);
  }
}

section('Gucci Racing Alpine: the name and the look apply when Gucci is title partner with naming rights');
{
  const look = LS.TEAM_LOOKS.alpine.gucci, real = C.teamVisual(newGame({ teamId: 'williams', seed: 11 }), 'alpine');
  ok(C.titleName('alpine', 'gucci') === 'Gucci Racing' && C.titleName('williams', 'gucci') === 'Gucci' && C.titleName('alpine', 'bwt') === 'BWT', 'Gucci enters as Gucci Racing at Alpine, and under its own name anywhere else');
  const s = newGame({ teamId: 'williams', seed: 11 });
  ok(!('look' in s.teams.alpine) && !('logo' in s.teams.alpine) && s.teams.alpine.name === 'BWT Alpine Formula One Team' && C.teamVisual(s, 'alpine').look === null && C.teamVisual(s, 'alpine').logo === null && C.lookFor(s, 'alpine') === null,
    '2026: BWT Alpine Formula One Team in its real colours, teamVisual look and logo are null');
  ok(C.syncLooks(s) === false, 'bringing the looks in line changes nothing when nothing has changed');
  run(s, st => st.phase === 'offseason', { auto: true });
  ok(!s.teams.alpine.look && s.teams.alpine.name === 'BWT Alpine Formula One Team', `${s.date}, off-season 2026: still BWT Alpine`);
  run(s, st => st.season >= 2027, { auto: true });
  const a = s.teams.alpine, tv = C.teamVisual(s, 'alpine');
  ok(a.name === 'Gucci Racing Alpine Formula One Team' && a.short === 'Alpine' && a.origName === 'BWT Alpine Formula One Team', `${s.date}: the team is ${a.name} (short name ${a.short})`);
  ok(a.look === 'gucci' && a.logo === look.logo && a.color === look.color && a.color2 === look.color2 && a.livery.colors == null && a.livery.design == null, `state.teams.alpine carries look ${a.look}, logo ${a.logo}, color ${a.color}, color2 ${a.color2}`);
  ok(tv.look === 'gucci' && tv.logo === look.logo && tv.color === look.color && tv.color2 === look.color2 && LS.lookOf(tv) === look && LS.paintOf(tv) === 'look' && C.lookOf(tv) === look && C.paintOf(tv) === 'look',
    'teamVisual returns look, logo, color and color2, and the painter reads the look from it');
  ok(JSON.stringify(Object.keys(s.teams).filter(id => s.teams[id].look || s.teams[id].logo)) === '["alpine"]', 'no other team carries a look');
  const text = G.serialize(s);
  ok(G.serialize(G.deserialize(text)) === text, 'a career saved now loads unchanged');
  // Hamilton at Gucci Racing Alpine
  const h = clone(s);
  for (const id of Object.keys(h.teams)) { const t = h.teams[id]; t.drivers = t.drivers.map(d => (d === 'hamilton' ? '__seat' : d)); if (t.reserve === 'hamilton') t.reserve = null; }
  const out = h.teams.alpine.drivers[1];
  for (const id of Object.keys(h.teams)) h.teams[id].drivers = h.teams[id].drivers.map(d => (d === '__seat' ? out : d));
  h.teams.alpine.drivers[1] = 'hamilton'; h.drivers.hamilton.team = 'alpine';
  const hv = C.teamVisual(h, 'alpine');
  ok(hv.look === 'gucci' && (hv.livery.personal.hamilton || {}).helmetTop === 'perplexity' && C.personalMarks(h, 'alpine').some(m => m.driver === 'hamilton' && m.slot === 'helmetTop' && m.brand === 'perplexity')
    && h.teams.alpine.livery.slots.helmetTop !== 'perplexity' && JSON.stringify(h.teams.alpine.livery) === JSON.stringify(s.teams.alpine.livery),
    'Lewis Hamilton at Gucci Racing Alpine carries Perplexity on the crown of his helmet, as his own deal: the team\'s positions are not touched');
  // Gucci leaves
  for (const d of s.teams.alpine.sponsors) if (d.brand === 'gucci') { d.end = 2027; d.leaving = true; }
  run(s, st => st.season >= 2028, { auto: true });
  const b = s.teams.alpine, bv = C.teamVisual(s, 'alpine');
  ok(!('look' in b) && !('logo' in b) && b.color === real.color && b.color2 === real.color2 && bv.look === null && bv.logo === null && LS.paintOf(bv) === 'real' && !/gucci/i.test(b.name),
    `Gucci leaves after 2027: in 2028 the team is ${b.name}, back in its real colours ${b.color} and ${b.color2}, with its real logo`);
  ok(G.serialize(G.deserialize(G.serialize(s))) === G.serialize(s), 'and that career loads unchanged too');
}

section('Gucci Racing Alpine: careers saved before update 10');
{
  const u10 = rawOf('u10-user'), fresh = rawOf('u10-fresh'), u9 = rawOf('u9-user');
  if (!u10 || !fresh || !u9) console.log('  skip (dev/fixtures/fm_commercial_dept-u*.json not here)');
  else {
    const raw = JSON.parse(u10), s = G.deserialize(u10), a = s.teams.alpine, look = LS.TEAM_LOOKS.alpine.gucci;
    ok(raw.teams.alpine.name === 'Gucci Alpine Formula One Team' && raw.commercial.rev === 5 && !raw.teams.alpine.look, `the user's career, saved ${raw.date}: Alpine is "${raw.teams.alpine.name}" in blue and pink`);
    ok(a.name === 'Gucci Racing Alpine Formula One Team' && a.short === 'Alpine' && a.look === 'gucci' && a.logo === look.logo && a.color === look.color && a.color2 === look.color2 && s.commercial.rev === 8,
      `loaded: "${a.name}", look ${a.look}, logo ${a.logo}, ${a.color} and ${a.color2}, commercial rev ${s.commercial.rev}`);
    // update 11 adds the row of the partner board to a deal without a position, and positions that arrive empty: nothing else may differ
    const bare = (list) => list.map(d => { const x = { ...d }; delete x.board; return x; });
    const had = (id) => Object.fromEntries(Object.keys(raw.teams[id].livery.slots).map(k => [k, s.teams[id].livery.slots[k]]));
    const same = Object.keys(s.teams).every(id => JSON.stringify([bare(s.teams[id].sponsors), had(id), s.teams[id].finance.cash]) === JSON.stringify([raw.teams[id].sponsors, raw.teams[id].livery.slots, raw.teams[id].finance.cash])
      && Object.keys(s.teams[id].livery.slots).every(k => k in raw.teams[id].livery.slots || s.teams[id].livery.slots[k] === null));
    const others = Object.keys(s.teams).filter(id => id !== 'alpine').every(id => s.teams[id].name === raw.teams[id].name && s.teams[id].color === raw.teams[id].color && s.teams[id].color2 === raw.teams[id].color2 && !s.teams[id].look && !s.teams[id].logo);
    ok(same && others && s.teams.astonmartin.name === raw.teams.astonmartin.name, 'every deal, every placed logo and every balance is as it was saved, and no other team changed its name or colours');
    const once = G.serialize(s);
    ok(G.serialize(G.deserialize(once)) === once, 'saved by this build, it loads unchanged');
    for (const [tag, text] of [['fresh career', fresh], ['7 Dec 2026', u9]]) {
      const r = JSON.parse(text), t = G.deserialize(text);
      ok(JSON.stringify([t.teams.alpine.name, t.teams.alpine.short, t.teams.alpine.color, t.teams.alpine.color2, t.teams.alpine.livery.colors, t.teams.alpine.livery.design]) === JSON.stringify([r.teams.alpine.name, r.teams.alpine.short, r.teams.alpine.color, r.teams.alpine.color2, r.teams.alpine.livery.colors || null, r.teams.alpine.livery.design || null])
        && !('look' in t.teams.alpine) && !('logo' in t.teams.alpine) && t.commercial.rev === 8, `${tag} (${t.date}), Gucci not yet title partner: Alpine is untouched`);
    }
  }
  // the player's own Alpine: the game's name is brought up to date, a name the player typed is not
  const s = newGame({ teamId: 'alpine', seed: 7 });
  run(s, st => st.season >= 2027, { auto: true });
  ok(s.teams.alpine.name === 'Gucci Racing Alpine Formula One Team' && s.teams.alpine.look === 'gucci' && s.inbox.some(m => m.title === 'The team is now Gucci Racing Alpine Formula One Team'),
    'a player at Alpine: the entry becomes Gucci Racing Alpine Formula One Team on 1 Jan 2027 and the commercial director says so');
  const old = (name, note) => {
    const o = JSON.parse(G.serialize(s)); const t = o.teams.alpine;
    t.name = name; delete t.look; delete t.logo; t.color = '#00A1E8'; t.color2 = '#FF87BC'; o.commercial.rev = 5;
    for (const m of o.inbox) if (/^The team is now /.test(m.title)) m.title = note ? `The team is now ${name}` : 'A note about something else';
    return G.deserialize(JSON.stringify(o));
  };
  const auto = old('Gucci Alpine Formula One Team', true), typed = old('Gucci Alpine Formula One Team', false), own = old('Alpine Gucci Racing', false);
  ok(auto.teams.alpine.name === 'Gucci Racing Alpine Formula One Team' && auto.teams.alpine.look === 'gucci', 'saved before update 10 with the name the game chose: it becomes Gucci Racing Alpine Formula One Team');
  ok(typed.teams.alpine.name === 'Gucci Alpine Formula One Team' && typed.teams.alpine.look === 'gucci' && C.canRename(typed).suggestions[0] === 'Gucci Racing Alpine Formula One Team',
    'the same name typed by the player stays, the look still applies, and the real name is the first suggestion');
  ok(own.teams.alpine.name === 'Alpine Gucci Racing' && own.teams.alpine.look === 'gucci', 'any other name the player typed stays as well');
  // the design list and what is stored
  const p = clone(s), lv = p.teams.alpine.livery, paint = () => LS.paintOf(C.teamVisual(p, 'alpine'));
  ok(C.layoutOpen(p) && C.designs(p).map(d => d.id).join() === 'gucci,real,heritage,stealth' && C.designs(p)[0].label === 'Gucci Racing black and gold' && paint() === 'look', `pre-season 2027 at Alpine, designs on offer: ${C.designs(p).map(d => d.label).join(' | ')}`);
  ok(C.setDesign(p, 'real').ok && lv.design === 'real' && paint() === 'real', 'choosing the 2026 livery is stored as real and paints the 2026 Alpine');
  ok(C.setDesign(p, 'heritage').ok && lv.design === 'heritage' && paint() === 'heritage', 'a generic design is stored under its id');
  ok(C.setDesign(p, 'gucci').ok && lv.design === null && paint() === 'look', 'choosing the Gucci Racing design is stored as the default (null)');
  ok(!C.setDesign(p, 'nonsense').ok && lv.design === null, 'an unknown design is refused');
  ok(C.setColors(p, { base: '#102030', secondary: '#FFFFFF', accent: '#C8A064' }).ok && p.teams.alpine.look === 'gucci' && p.teams.alpine.livery.colors.base === '#102030', 'the player\'s own repaint is kept as it is while the look applies');
  const w = newGame({ teamId: 'williams', seed: 11 });
  ok(C.designs(w).map(d => d.id).join() === 'real,heritage,stealth' && !C.setDesign(w, 'gucci').ok && C.setDesign(w, 'real').ok && w.teams.williams.livery.design === null, 'a team without a look: the three designs as before, real stored as the default');
  // the player ends the Gucci deal
  const q = clone(s); q.teams.alpine.finance.cash = 500e6;
  const deal = q.teams.alpine.sponsors.find(d => d.brand === 'gucci' && d.naming);
  const cost = C.terminate(q, deal.id);
  ok(cost != null && !q.teams.alpine.look && !q.teams.alpine.logo && q.teams.alpine.color === '#00A1E8' && q.teams.alpine.color2 === '#FF87BC', `the player ends the Gucci deal (${$(cost || 0)}): the look goes with it at once`);
}

section('Day one: partner income per real team against the released build');
{
  // contracted fees for 2026 at HEAD bd2f074, in dollars rounded to $0.1M
  const HEAD = { mclaren: 303.8, ferrari: 328.0, redbull: 236.5, mercedes: 336.0, astonmartin: 199.0, williams: 148.1, audi: 161.6, alpine: 94.6, haas: 61.3, racingbulls: 93.5, cadillac: 66.3 };
  const s = newGame({ teamId: 'williams', seed: 11 });
  const rows = Object.keys(HEAD).map(id => ({ id, now: C.sponsorIncome(s, id) / 1e6, was: HEAD[id] }));
  const worst = rows.reduce((a, r) => Math.max(a, Math.abs(r.now / r.was - 1)), 0);
  ok(Object.keys(s.teams).length === 11 && rows.every(r => Math.abs(r.now / r.was - 1) <= 0.03), `11 teams, each within 3 percent (largest difference ${(worst * 100).toFixed(2)} percent): ${rows.map(r => `${r.id} ${r.now.toFixed(1)}`).join(', ')}`);
}

done();
