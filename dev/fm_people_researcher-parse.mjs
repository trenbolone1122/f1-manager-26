// Dev tool: parse standings and entries from saved Wikipedia wikitext. Usage: node parse.mjs <file.txt> [topN]
import { readFileSync } from 'node:fs';
export function parse(file) {
  const w = readFileSync(file, 'utf8');
  const lines = w.split('\n');
  const heads = lines.map((l, i) => ({ l, i })).filter((x) => /^==+[^=]/.test(x.l));
  const sect = (re, notRe) => {
    const h = heads.find((x) => re.test(x.l) && !(notRe && notRe.test(x.l))); if (!h) return null;
    const lvl = h.l.match(/^=+/)[0].length;
    const nxt = heads.find((x) => x.i > h.i && x.l.match(/^=+/)[0].length <= lvl);
    return lines.slice(h.i, nxt ? nxt.i : lines.length).join('\n');
  };
  const clean = (s) => s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/\{\{efn[\s\S]*?\}\}/g, '').replace(/<[^>]+>/g, '').replace(/'''?/g, '').trim();
  const nameOf = (cell) => {
    const m = cell.match(/\{\{\s*(?:flagicon|flag icon|flagdeco)\s*\|\s*([^}|]+)[^}]*\}\}\s*(.*)$/is); if (!m) return null;
    let rest = clean(m[2]); let link = null;
    const lm = rest.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    if (lm) { link = lm[1]; rest = lm[2] || lm[1]; }
    rest = rest.replace(/\s*\(.*?\)\s*$/, '').replace(/\{\{.*?\}\}/g, '').trim();
    return { nat: m[1].trim(), name: rest, link };
  };
  // standings
  const st = sect(/Drivers'?\s*(['’]\s*)?(Championship|standings|championship)/i, /Rookie|Teams|Women|Nations|Masters|Am\b/i) || sect(/Championship standings|Standings/i) || '';
  const rows = st.split(/\n\|-/);
  const standings = [];
  for (const r of rows) {
    const cells = r.split(/\n[!|]/).map((c) => c.trim()).filter(Boolean);
    const di = cells.findIndex((c) => /\{\{\s*(flagicon|flag icon|flagdeco)/i.test(c) && !/round\|/i.test(c) && !/<br/.test(c));
    if (di < 0) continue;
    const d = nameOf(cells[di]); if (!d || !d.name) continue;
    const posCell = clean(cells[0].split('|').pop() || '');
    const ptsCell = clean(cells[cells.length - 1].split('|').pop() || '');
    const pos = parseInt(posCell, 10);
    if (!pos && !/^(NC|–|—|-)$/.test(posCell)) continue;
    standings.push({ pos: pos || null, ...d, pts: ptsCell });
  }
  // entries
  const en = sect(/^==\s*(Entries|Teams and drivers|Entry list|Drivers and teams|Teams and driver|Entrants)/i) || '';
  const names = new Set(standings.map((s) => s.name));
  const teamOf = {}; const roundsOf = {}; let team = null;
  const elines = en.split('\n');
  for (let i = 0; i < elines.length; i++) {
    const l = elines[i];
    if (!/\{\{\s*(flagicon|flag icon|flagdeco)/i.test(l)) continue;
    const d = nameOf(l); if (!d) continue;
    if (names.has(d.name)) { if (!(d.name in teamOf)) teamOf[d.name] = team; else teamOf[d.name] = teamOf[d.name] === team ? team : teamOf[d.name] + ' / ' + team; }
    else if (/rowspan|\[\[/.test(l) && !/^\|\s*\d+\s*$/.test(l)) team = d.name;
  }
  for (const s of standings) s.team = teamOf[s.name] || null;
  return standings;
}
if (process.argv[2]) {
  const s = parse(process.argv[2]); const n = Number(process.argv[3] || 40);
  for (const x of s.slice(0, n)) console.log([x.pos, x.nat, x.name, x.link && x.link !== x.name ? '[' + x.link + ']' : (x.link ? '*' : ''), x.team, x.pts].join(' | '));
  console.log('total', s.length);
}
