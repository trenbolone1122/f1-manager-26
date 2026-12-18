// Dev tool: fetch lead sections for driver pages (50 titles per request, slow), extract birth date, birth place and nationality.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
const UA = { 'User-Agent': 'f1-manager-26-data-check/1.0 (research script; low rate)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outF = new URL('./fm_people_researcher-dob.json', import.meta.url);
const out = existsSync(outF) ? JSON.parse(readFileSync(outF, 'utf8')) : {};
const cands = JSON.parse(readFileSync(new URL('./fm_people_researcher-cands.json', import.meta.url), 'utf8'));
const extraF = new URL('./fm_people_researcher-extra.txt', import.meta.url);
const extra = existsSync(extraF) ? readFileSync(extraF, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : [];
const titles = [...new Set([...Object.values(cands).filter((c) => c.link).map((c) => c.link.trim()), ...extra])].filter((t) => !(t in out));
console.log('to fetch', titles.length);
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function dob(w) {
  let m = w.match(/\{\{\s*(?:birth date and age|birth date|bda|birth-date and age|birth based on age as of date)[^}]*?\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/i);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  m = w.match(/born\s+(?:on\s+)?(\d{1,2})\s+([A-Z][a-z]+)\s+(\d{4})/); if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  m = w.match(/born\s+(?:on\s+)?([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/); if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  m = w.match(/birth_date\s*=\s*[^\n]*?(\d{4})/); if (m) return m[1];
  m = w.match(/born\s+(?:in\s+)?(\d{4})/); if (m) return m[1];
  return null;
}
for (let i = 0; i < titles.length; i += 40) {
  const batch = titles.slice(i, i + 40);
  let ok = false;
  for (let a = 0; a < 6 && !ok; a++) {
    const u = 'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&format=json&formatversion=2&redirects=1&titles=' + encodeURIComponent(batch.join('|'));
    const r = await fetch(u, { headers: UA }); const t = await r.text();
    if (!t.startsWith('{')) { console.log('rate, waiting'); await sleep(20000 * (a + 1)); continue; }
    const j = JSON.parse(t); const back = {};
    for (const n of j.query.normalized || []) back[n.to] = n.from;
    for (const n of j.query.redirects || []) back[n.to] = back[n.from] || n.from;
    for (const p of j.query.pages || []) {
      const key = back[p.title] || p.title; const w = p.revisions?.[0]?.slots?.main?.content || '';
      const nat = (w.match(/\|\s*nationality\s*=\s*([^\n]+)/i) || [])[1] || '';
      const bp = (w.match(/\|\s*birth_place\s*=\s*([^\n]+)/i) || [])[1] || '';
      const lead = w.replace(/\{\{[^{}]*\}\}/g, '').replace(/\{\{[^{}]*\}\}/g, '').replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, '').split('\n').filter((l) => /'''/.test(l))[0] || '';
      out[key] = { title: p.title, missing: !!p.missing, born: dob(w), nat: nat.replace(/[\[\]{}]/g, '').slice(0, 60), bp: bp.replace(/[\[\]{}]/g, '').slice(0, 70), lead: lead.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').slice(0, 420) };
    }
    for (const b of batch) if (!(b in out)) out[b] = { missing: true };
    ok = true; writeFileSync(outF, JSON.stringify(out, null, 1)); console.log('batch', i, batch.length);
  }
  await sleep(6000);
}
const miss = Object.entries(out).filter(([k, v]) => v.missing || !v.born || v.born.length < 10).map(([k, v]) => k + (v.missing ? ' (missing)' : ' ' + v.born));
console.log('done', Object.keys(out).length, 'no full dob:', miss.length, miss.join('; '));
