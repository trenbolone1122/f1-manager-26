// Probe for update 5: how the new brands look in the player's market. Run: node dev/fm_sponsor_researcher-u5-probe.mjs
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as C from '../js/mgr/commercial.js';
import { brandById } from '../js/data/sponsors.js';
import * as BA from '../js/data/brand-assets.js';
import { U5_NAMED, U5_EXTRA } from '../tests/fm_sponsor_researcher-u5-ids.mjs';

const ids = [...U5_NAMED, ...U5_EXTRA, 'jpmorgan', 'chase', 'rivian', 'gucci'];
// --stub: brands whose logo file has not landed yet borrow another brand's entry, in memory only, so the market logic can be read early
const STUB = process.argv.includes('--stub');
const stubbed = [];
if (STUB) for (const id of ids) if (!BA.hasBrandLogo(id)) { BA.BRAND_LOGO[id] = BA.BRAND_LOGO.adidas; stubbed.push(id); }
console.log(STUB ? `stubbed logos (in memory only): ${stubbed.join(' ') || 'none'}` : 'real logos only');
const M = (n) => '$' + (n / 1e6).toFixed(1) + 'M';
function show(label, state) {
  const all = C.prospects(state, state.teamId);
  const pos = new Map(all.map((p, i) => [p.brand, i]));
  console.log(`\n== ${label}: team ${state.teamId}, ${state.date}, ${all.length} prospects, ${all.filter(p => p.open).length} open`);
  for (const id of ids) {
    const p = all[pos.get(id)];
    if (!p) { console.log(`  ${id.padEnd(20)} NOT LISTED (logo: ${BA.hasBrandLogo ? !!BA.hasBrandLogo(id) : 'n/a'})`); continue; }
    console.log(`  ${id.padEnd(20)} #${String(pos.get(id) + 1).padStart(3)} int ${String(p.interest).padStart(3)} ${p.open ? 'open ' : 'SHUT '} max ${String(p.maxTier).padEnd(9)} opens ${String(p.tier).padEnd(9)} ${String(p.vis || '').padEnd(9)} ${M(p.estValue[0])} to ${M(p.estValue[1])}  ${p.blockers.join(' | ')}`);
  }
}
G.setStrict && G.setStrict(true);
const fix = G.deserialize(fs.readFileSync(new URL('./fixtures/user-released-save.json', import.meta.url), 'utf8'));
show('released user save', fix);
for (const t of (process.argv.slice(2).find(a => !a.startsWith('--')) || 'williams,haas').split(',')) show('new career', G.newGame({ teamId: t, seed: 11 }));
process.exit(0);
