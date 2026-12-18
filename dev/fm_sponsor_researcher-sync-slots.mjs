// Rewrites the slots array of every d(...) row in TEAM_DEALS (js/data/sponsors.js) so that it
// matches realPlacements(teamId) in js/livery-slots.js. The livery file is the source of truth
// for which brand holds which position; this keeps the deal rows in step with it.
// Usage: node dev/fm_sponsor_researcher-sync-slots.mjs [--dry]
import { readFileSync, writeFileSync } from 'node:fs';
import { realPlacements, SLOT_IDS } from '../js/livery-slots.js';

const file = new URL('../js/data/sponsors.js', import.meta.url);
const lines = readFileSync(file, 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith('export const TEAM_DEALS'));
const end = lines.findIndex((l, i) => i > start && l === '};');
let team = null, changed = 0;
const missing = [];
const want = {};
for (let i = start + 1; i < end; i++) {
  const t = lines[i].match(/^  ([a-z0-9]+): \[$/);
  if (t) {
    team = t[1];
    want[team] = {};
    for (const [slot, brand] of realPlacements(team)) (want[team][brand] ||= []).push(slot);
    continue;
  }
  const m = lines[i].match(/^(\s+(?:d|own)\('([a-z0-9]+)',.*?, )\[([^\]]*)\](.*)$/);
  if (!m || !team) continue;
  const [, head, brand, , tail] = m;
  const slots = (want[team][brand] || []).slice().sort((a, b) => SLOT_IDS.indexOf(a) - SLOT_IDS.indexOf(b));
  delete want[team][brand];
  const next = `${head}[${slots.map((s) => `'${s}'`).join(', ')}]${tail}`;
  if (next !== lines[i]) { lines[i] = next; changed++; }
}
for (const [t, rest] of Object.entries(want)) for (const b of Object.keys(rest)) missing.push(`${t}: ${b} holds ${rest[b].join(',')} in the livery file but has no deal row`);
if (missing.length) { console.log(missing.join('\n')); process.exit(1); }
if (!process.argv.includes('--dry')) writeFileSync(file, lines.join('\n'));
console.log(`${changed} deal rows ${process.argv.includes('--dry') ? 'would change' : 'changed'}`);
process.exit(0);
