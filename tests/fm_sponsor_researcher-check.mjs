// Consistency check for js/data/sponsors.js. Run from the project root: node tests/fm_sponsor_researcher-check.mjs
import fs from 'node:fs';
import { BRANDS, TEAM_DEALS, FUTURE_DEALS, SECTORS, SERIES_PARTNERS, TIER_GUIDE, brandById, sectorById, brandTeams } from '../js/data/sponsors.js';
import { TEAMS } from '../js/data/season.js';
import { SLOT_IDS, realPlacements } from '../js/livery-slots.js';

const errs = [], warns = [];
const E = (m) => errs.push(m), W = (m) => warns.push(m);
const norm = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const TEAM_IDS = TEAMS.map(t => t.id);

// ---- sectors
const secIds = new Set(SECTORS.map(s => s.id));
if (secIds.size !== SECTORS.length) E('duplicate sector id');
for (const s of SECTORS) if (typeof s.exclusive !== 'boolean' || !s.name) E(`sector ${s.id} shape`);

// ---- brands
const seen = new Set();
for (const b of BRANDS) {
  if (seen.has(b.id)) E(`duplicate brand id ${b.id}`); seen.add(b.id);
  if (!/^[a-z0-9]+$/.test(b.id)) E(`brand id ${b.id} not a slug`);
  if (!secIds.has(b.sector)) E(`brand ${b.id} unknown sector ${b.sector}`);
  if (!/^[a-z]{2}$/.test(b.cc)) E(`brand ${b.id} cc ${b.cc}`);
  if (![1, 2, 3, 4, 5].includes(b.tier)) E(`brand ${b.id} tier`);
  if (!/^#[0-9A-F]{6}$/i.test(b.color)) E(`brand ${b.id} color ${b.color}`);
  if (!Number.isInteger(b.budget) || b.budget < 1e6 || b.budget > 250e6) E(`brand ${b.id} budget ${b.budget}`);
  if (!(b.appetite >= 0 && b.appetite <= 100)) E(`brand ${b.id} appetite`);
  if (!Array.isArray(b.fit) || !b.fit.length) E(`brand ${b.id} fit`);
  if (!b.basis || /[\u2014\u2013!]/.test(b.basis) || !/\.$/.test(b.basis)) E(`brand ${b.id} basis copy: ${b.basis}`);
  if (b.basis && b.basis.length > 130) W(`brand ${b.id} basis is ${b.basis.length} chars`);
  if (!(b.inF1 === null || b.inF1 === 'series' || (Array.isArray(b.inF1) && b.inF1.every(t => TEAM_IDS.includes(t))))) E(`brand ${b.id} inF1`);
  if (b.engine && !b.auto) E(`brand ${b.id} engine without auto`);
}
if (BRANDS.length < 150) E(`only ${BRANDS.length} brands`);
const free = BRANDS.filter(b => b.inF1 === null && !brandTeams(b.id).length);
if (free.length < 60) E(`only ${free.length} brands outside F1`);
for (const id of SERIES_PARTNERS) if (!brandById[id]) E(`series partner ${id} not in BRANDS`);
if (!brandById.perplexity) E('perplexity missing');
if (brandTeams('perplexity').length) E('perplexity must not hold a team deal');
if (/\$|\d+ ?(m|million)/i.test(brandById.perplexity?.basis || '')) E('perplexity basis carries a figure');

// engine ids agreed with fm_team_researcher
const ENGINE_OF = { mercedesbenz: 'mercedes', ferrari: 'ferrari', ford: 'redbullford', honda: 'honda', audi: 'audi', cadillac: 'gm', toyota: 'toyota', porsche: 'porsche', bmw: 'bmw', hyundai: 'hyundai', renault: 'renault', lamborghini: 'lamborghini', byd: 'byd', rivian: 'rivian' };
for (const [id, eng] of Object.entries(ENGINE_OF)) if (!brandById[id] || brandById[id].engine !== eng) E(`brand ${id} should carry engine ${eng}, has ${brandById[id]?.engine}`);
for (const b of BRANDS) if (b.engine && ENGINE_OF[b.id] !== b.engine) E(`brand ${b.id} has unexpected engine ${b.engine}`);
try {
  const pad = await import('../js/data/paddock.js');
  if (pad.ENGINES) for (const e of pad.ENGINES) if (e.brand && (!brandById[e.brand] || brandById[e.brand].engine !== e.id)) E(`paddock engine ${e.id} brand ${e.brand} mismatch`);
} catch (e) { W('paddock.js not importable: ' + e.message); }

// seed ids
const seed = fs.readFileSync(new URL('../docs/brand-seed.md', import.meta.url), 'utf8');
const seedIds = new Set(seed.split('\n').filter(l => l && !l.startsWith('#') && /^[a-z0-9 ]+$/.test(l.trim())).flatMap(l => l.trim().split(/\s+/)));
const UNUSED_OK = new Set(['anthropic', 'birraperoni', 'chrome', 'google', 'hrc', 'exxonmobil']);
for (const id of seedIds) if (!brandById[id] && !UNUSED_OK.has(id)) E(`seed id ${id} not used`);

// ---- deals
const TARGET = { mclaren: [270, 340], ferrari: [290, 360], redbull: [210, 280], mercedes: [300, 370], astonmartin: [170, 230], williams: [125, 175], audi: [135, 185], alpine: [75, 120], haas: [45, 80], racingbulls: [75, 115], cadillac: [50, 90] };
const totals = {};
for (const t of TEAM_IDS) {
  const list = TEAM_DEALS[t];
  if (!list) { E(`no deals for ${t}`); continue; }
  if (list.length < 12 || list.length > 30) E(`${t} has ${list.length} deals`);
  const titles = list.filter(d => d.tier === 'title' && !d.coTitle && !d.owner);
  if (titles.length > 1) E(`${t} has ${titles.length} title deals`);
  const brands = new Set(), slotOwner = {};
  let total = 0;
  for (const d of list) {
    const tag = `${t}/${d.brand}`;
    if (!brandById[d.brand]) { E(`${tag} brand not in BRANDS`); continue; }
    if (brands.has(d.brand)) E(`${tag} listed twice`); brands.add(d.brand);
    if (!TIER_GUIDE[d.tier]) E(`${tag} tier ${d.tier}`);
    if (!Number.isInteger(d.value)) E(`${tag} value not integer`);
    if (typeof d.naming !== 'boolean') E(`${tag} naming`);
    if (typeof d.est !== 'boolean') E(`${tag} est`);
    if (!d.est && !d.reported) E(`${tag} est false without reported`);
    if (!/^https:\/\//.test(d.source || '')) E(`${tag} source`);
    if (!d.role || /[\u2014\u2013!]/.test(d.role)) E(`${tag} role`);
    if (d.owner) {
      if (d.value !== 0) E(`${tag} owner deal must be value 0`);
    } else {
      const g = TIER_GUIDE[d.tier];
      if (g && !d.coTitle && (d.value < g.min || d.value > g.max)) E(`${tag} ${d.tier} value $${d.value / 1e6}M outside ${g.min / 1e6} to ${g.max / 1e6}`);
      if (d.coTitle && (d.value < 15e6 || d.value > 40e6)) E(`${tag} coTitle value`);
      if (!(d.start >= 1947 && d.start <= 2026)) E(`${tag} start ${d.start}`);
      if (!(d.end >= 2026 && d.end <= 2030)) E(`${tag} end ${d.end}`);
      total += d.value;
    }
    if (d.naming && !(d.tier === 'title' || d.owner)) E(`${tag} naming without title tier`);
    for (const s of d.slots) {
      if (!SLOT_IDS.includes(s)) E(`${tag} unknown slot ${s}`);
      if (slotOwner[s]) E(`${t} slot ${s} held by ${slotOwner[s]} and ${d.brand}`);
      slotOwner[s] = d.brand;
    }
  }
  // slots agree exactly with the livery artist's real placements
  const real = Object.fromEntries(realPlacements(t));
  for (const [s, bId] of Object.entries(real)) if (slotOwner[s] !== bId) E(`${t} slot ${s}: livery says ${bId}, deals say ${slotOwner[s] || 'nobody'}`);
  for (const [s, bId] of Object.entries(slotOwner)) if (real[s] !== bId) E(`${t} slot ${s}: deals say ${bId}, livery says ${real[s] || 'nobody'}`);
  // renewals every off-season
  const ends = {};
  for (const d of list) if (!d.owner) ends[d.end] = (ends[d.end] || 0) + 1;
  for (const y of [2026, 2027, 2028]) if (!ends[y]) E(`${t} has nothing expiring in ${y}`);
  if (!ends[2029] && !ends[2030]) E(`${t} has nothing expiring after 2028`);
  // every sponsor named in season.js is covered
  const names = new Set(list.map(d => norm(brandById[d.brand]?.name || '')));
  const ALIAS = { boss: 'hugoboss', hugo: 'hugo', ineos: 'ineos', snapdragon: 'snapdragon', enilive: 'eni', heineken00: 'heineken', peroninastroazzurro00: 'peroni', estrellagalicia00: 'estrellagalicia', hmoserandcie: 'hmoser', dxc: 'dxc', puma: 'puma', hardrock: 'hardrock', haasautomation: 'haasautomation', redbull: 'redbull' };
  for (const n of TEAMS.find(x => x.id === t).sponsors) {
    const k = norm(n);
    const ok = names.has(k) || brands.has(k) || brands.has(ALIAS[k]) || [...names].some(x => x.startsWith(k) || k.startsWith(x)) || [...brands].some(x => k.startsWith(x));
    if (!ok) E(`${t}: season.js sponsor "${n}" has no deal`);
  }
  totals[t] = total;
  const [lo, hi] = TARGET[t];
  if (total < lo * 1e6 || total > hi * 1e6) E(`${t} total $${(total / 1e6).toFixed(1)}M outside ${lo} to ${hi}`);
}
for (const t of Object.keys(TEAM_DEALS)) if (!TEAM_IDS.includes(t)) E(`unknown team ${t}`);
for (const [t, list] of Object.entries(FUTURE_DEALS)) {
  if (!TEAM_IDS.includes(t)) E(`future: unknown team ${t}`);
  for (const d of list) {
    if (!brandById[d.brand]) E(`future ${t}/${d.brand} not in BRANDS`);
    if (!(d.start > 2026)) E(`future ${t}/${d.brand} start`);
    if (d.replaces && !TEAM_DEALS[t].some(x => x.brand === d.replaces && x.end === d.start - 1)) E(`future ${t}/${d.brand} replaces ${d.replaces} but that deal does not end in ${d.start - 1}`);
  }
}

// ---- report
const grid = Object.values(totals).reduce((a, b) => a + b, 0);
console.log(`brands ${BRANDS.length} | outside F1 ${free.length} | sectors ${SECTORS.length} | series partners ${SERIES_PARTNERS.length}`);
for (const t of TEAM_IDS) {
  const list = TEAM_DEALS[t], pay = list.filter(d => !d.owner);
  const by = (k) => pay.filter(d => d.tier === k).length;
  const ends = [2026, 2027, 2028, 2029, 2030].map(y => pay.filter(d => d.end === y).length).join('/');
  console.log(`${t.padEnd(12)} ${String(list.length).padStart(2)} deals  $${(totals[t] / 1e6).toFixed(1).padStart(6)}M  title ${by('title')} principal ${by('principal')} partner ${by('partner')} supplier ${by('supplier')}  ends 26..30 ${ends}  stated ${pay.filter(d => !d.est).length}`);
}
console.log(`grid total $${(grid / 1e6).toFixed(0)}M (SponsorUnited counted $2.54B of team sponsorship in 2025, at rate-card value and including owner brands)`);
for (const w of warns) console.log('warn: ' + w);
if (errs.length) { console.log(`\n${errs.length} errors`); for (const e of errs) console.log('  ' + e); process.exit(1); }
console.log('\nOK');
