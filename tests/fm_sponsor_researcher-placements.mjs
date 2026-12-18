// Checks docs/placements-2026.md: every row uses a new Update 2 slot id that exists in
// js/livery-slots.js, a brand id that exists in BRANDS and is one of that team's deals,
// never Pirelli, and never puts a team brand on Ferrari's helmet crown.
import { readFileSync } from 'node:fs';
import { BRANDS, TEAM_DEALS } from '../js/data/sponsors.js';
import { SLOT_IDS, SLOT_IDS_V1 } from '../js/livery-slots.js';

const md = readFileSync(new URL('../docs/placements-2026.md', import.meta.url), 'utf8');
const errs = [];
const E = (m) => errs.push(m);
const block = md.match(/```json\n([\s\S]*?)\n```/);
if (!block) E('no JSON block in docs/placements-2026.md');
const data = block ? JSON.parse(block[1]) : {};
const brandIds = new Set(BRANDS.map((b) => b.id));
const oldSlots = new Set(SLOT_IDS_V1);
let rows = 0;
for (const team of Object.keys(TEAM_DEALS)) {
  const t = data[team];
  if (!t) { E(`${team}: missing from the table`); continue; }
  const deals = new Set(TEAM_DEALS[team].map((d) => d.brand));
  for (const [slot, brand] of Object.entries(t)) {
    if (slot.startsWith('__')) {
      for (const b of brand) if (!deals.has(b)) E(`${team} ${slot}: ${b} is not a deal of this team`);
      continue;
    }
    rows++;
    if (!SLOT_IDS.includes(slot)) E(`${team}: unknown slot ${slot}`);
    if (oldSlots.has(slot)) E(`${team}: ${slot} is not a new position`);
    if (!brandIds.has(brand)) E(`${team} ${slot}: unknown brand ${brand}`);
    if (!deals.has(brand)) E(`${team} ${slot}: ${brand} is not a deal of this team`);
    if (brand === 'pirelli') E(`${team} ${slot}: Pirelli is reserved`);
    if (brand === 'perplexity') E(`${team} ${slot}: Perplexity is never a team position here`);
    if (!md.includes(`| \`${slot}\` | \`${brand}\` |`)) E(`${team} ${slot}: JSON row has no table row`);
  }
  if (!new RegExp(`## .* \\(\`${team}\`\\)[\\s\\S]*?Sources:\\n- .*https://`).test(md)) E(`${team}: no source URL`);
}
if (data.ferrari && data.ferrari.helmetTop) E('ferrari helmetTop must stay blank (Hamilton crown is personal, Leclerc crown not read)');
if (/\u2014|\u2013/.test(md)) E('dash characters in the doc');
if (/[a-z]!(\s|$)/m.test(md)) E('exclamation point in the doc');
if (errs.length) { console.log(errs.join('\n')); console.log(`FAIL ${errs.length}`); process.exit(1); }
console.log(`placements rows ${rows}, teams ${Object.keys(data).length}`);
console.log('OK');
process.exit(0);
