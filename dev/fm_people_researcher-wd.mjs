// Looks up birth dates and citizenship on Wikidata for names in world.js. Dev tool only.
import * as W from '../js/data/world.js';
const UA = { 'User-Agent': 'f1-manager-26-data-check/1.0 (research script)' };
const strip = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
async function j(url) { for (let i = 0; i < 3; i++) { try { const r = await fetch(url, { headers: UA }); if (r.ok) return await r.json(); } catch (e) {} await new Promise((r) => setTimeout(r, 800)); } return null; }
const KW = /(driver|engineer|motorsport|formula|racing|principal|aerodynamic|executive|businessman|manager|designer)/i;
async function look(name) {
  const s = await j(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(name)}&language=en&limit=5&format=json`);
  const hits = (s?.search || []).filter((h) => KW.test(h.description || ''));
  if (!hits.length) return null;
  const q = hits[0].id;
  const e = await j(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${q}&props=claims&format=json`);
  const c = e?.entities?.[q]?.claims || {};
  const dob = c.P569?.[0]?.mainsnak?.datavalue?.value; const prec = dob?.precision;
  const cq = (c.P27 || []).map((x) => x.mainsnak?.datavalue?.value?.id).filter(Boolean);
  return { q, desc: hits[0].description, dob: dob ? dob.time.slice(1, prec >= 11 ? 11 : 5) : null, cit: cq };
}
const people = [...W.STAFF.map((s) => ({ id: s.id, name: s.name, born: s.born, cc: s.cc })), ...W.JUNIORS.map((x) => ({ id: x.id, name: `${x.first} ${x.last}`, born: x.born, cc: x.cc }))];
const out = [];
for (let i = 0; i < people.length; i += 6) {
  const batch = people.slice(i, i + 6);
  const res = await Promise.all(batch.map((p) => look(p.name).then((r) => r || look(strip(p.name)))));
  batch.forEach((p, k) => out.push({ ...p, wd: res[k] }));
}
for (const p of out) {
  const w = p.wd; const flag = !w ? 'NOTFOUND' : !w.dob ? 'NODOB' : w.dob === p.born ? 'same' : 'DIFF';
  console.log([flag, p.id, p.born, w?.dob || '', (w?.cit || []).join('+'), p.cc, (w?.desc || '').slice(0, 50)].join(' | '));
}
