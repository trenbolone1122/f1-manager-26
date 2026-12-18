// Dev tool (one-shot): expands JUNIORS in js/data/world.js with the rows in fm_people_researcher-rows.mjs and
// applies the verified corrections to existing entries. The output is plain static data in world.js.
// Usage: node dev/fm_people_researcher-gen.mjs   (refuses to run twice)
import { readFileSync, writeFileSync } from 'node:fs';
import { SECTIONS, SENIOR } from './fm_people_researcher-rows.mjs';

const WORLD = new URL('../js/data/world.js', import.meta.url);
let src = readFileSync(WORLD, 'utf8');
if (src.includes("J('olivieri'")) { console.error('already applied'); process.exit(1); }

const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const clamp = (n) => Math.max(1, Math.min(99, n));
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

// Sub-ratings: overall plus a style offset [pace, racecraft, consistency, tyre] and a small per-driver nudge.
const STYLE = { '': [1, 0, -1, -1], p: [2, 0, -3, -2], c: [0, 0, 2, 1], r: [0, 2, -1, 0], v: [-1, 1, 1, 2], t: [0, 0, 1, 2] };
function subs(id, o, born, style) {
  const off = [...STYLE[style || '']];
  const young = Number(born.slice(0, 4)) >= 2005;
  if (young && !style) off[2] -= 1;
  const h = hash(id); const up = h % 4; const down = (up + 1 + ((h >> 3) % 3)) % 4;
  off[up] += 1; off[down] -= 1;
  return [o, ...off.map((d) => clamp(o + d))];
}

function line(series, defSrc, r) {
  const [id, first, last, code, cc, born, team, academy, o, pot, sl, res, note, extraRaw, style] = r;
  if (/TEAM_/.test(team)) throw new Error(`${id}: unresolved team`);
  const extra = extraRaw && /source:/.test(extraRaw) ? extraRaw : [extraRaw, `source: ${defSrc}`].filter(Boolean).join(', ');
  return `  J(${q(id)}, ${q(first)}, ${q(last)}, ${q(code)}, ${q(cc)}, ${q(born)}, ${q(series)}, ${q(team)}, ${academy ? q(academy) : 'null'}, [${subs(id, o, born, style).join(', ')}], ${pot}, ${sl}, ${res ? q(res) : 'null'},\n`
    + `    ${q(note)}, { ${extra} }),\n`;
}
const block = (s) => (s.title ? `\n  // ----- ${s.title} -----\n` : '') + s.rows.map((r) => line(s.series, s.src, r)).join('');
const byKey = Object.fromEntries([...SECTIONS, ...SENIOR].map((s) => [s.key, s]));

function insertBefore(marker, text) {
  const i = src.indexOf(marker); if (i < 0) throw new Error(`marker not found: ${marker}`);
  src = src.slice(0, i) + text + src.slice(i);
}

// ---- corrections to existing entries (two-line chunks keyed by id) ----
function patch(id, ...pairs) {
  const start = src.indexOf(`  J('${id}',`); if (start < 0) throw new Error(`no entry ${id}`);
  const end = src.indexOf('\n', src.indexOf('\n', start) + 1) + 1;
  let chunk = src.slice(start, end);
  for (let i = 0; i < pairs.length; i += 2) {
    if (!chunk.includes(pairs[i])) throw new Error(`${id}: cannot find ${pairs[i]}`);
    chunk = chunk.replace(pairs[i], pairs[i + 1]);
  }
  src = src.slice(0, start) + chunk + src.slice(end);
}
const res = (id, r) => patch(id, ', null,\n', `, ${q(r)},\n`);

patch('stenshorne', "'2006-01-29'", "'2006-02-02'");
patch('van-hoepen', "'2005-10-06'", "'2005-09-06'");
patch('inthraphuvasak', "'2005-11-22'", "'2005-11-14'");
patch('bennett', "'2003'", "'2003-09-15'", 'British driver in his second F2 season.', 'British-Irish driver who moved from Van Amersfoort to Trident.');
patch('fittipaldi-jr', "'2007-03-13'", "'2007-03-07'");
patch('boya', "'2004-04-22'", "'2004-04-13'");
patch('shields', "'2005'", "'2005-03-07'");
patch('beganovic', 'Ferrari Driver Academy member since 2020 with Ferrari practice outings in 2025.', 'Ferrari Driver Academy member since 2020 with Ferrari practice outings in 2025. Graduates from the academy at the end of 2026.');
patch('nael', "'2007'", "'2007-06-22'", "'Campos Racing', null", "'Campos Racing', 'redbull'", 'French F3 race winner in his second season.', 'French Red Bull junior and F3 race winner. Steps up to F2 with Campos for 2027.');
patch('clerot', "'2007'", "'2007-01-22'");
patch('rivera', "'2008'", "'2008-12-01'");
patch('badoer', "'2006-08-31'", "'2006-09-15'", 'Former McLaren junior.', 'Former McLaren junior. Moves up to F2 with Rodin for 2027.');
patch('yamakoshi', "'2006'", "'2006-10-13'");
patch('stromsted', "'2007'", "'2007-07-29'", 'Danish F3 race winner as a rookie in 2025.', 'Danish F3 race winner as a rookie in 2025. Moves up to F2 with Invicta for 2027.');
patch('taponen', 'Finnish Ferrari Driver Academy member and karting world champion.', 'Finnish Ferrari Driver Academy member and karting world champion. Moves up to F2 with ART for 2027.');
patch('del-pino', "'2007'", "'2006-06-20'");
patch('gladysz', "'2008'", "'2008-04-28'");
patch('colnaghi', "'2008'", "'2008-07-26'");
patch('nakamura', "'2006'", "'2006-02-01'");
patch('giusti', "'2006'", "'2006-09-10'");
patch('deligny', "'2008'", "'2008-04-17'");
patch('wharton', "'2006'", "'2006-07-08'", 'Australian former Ferrari junior and 2023 Formula 4 UAE champion.', 'Australian former Ferrari junior and 2023 Formula 4 UAE champion. Moves up to F2 with Trident for 2027.');
patch('de-palo', "'2007'", "'2007-11-08'");
patch('mclaughlin', "'2008'", "'2007-10-29'");
patch('lacorte', "'2007'", "'2007-06-01'", "'DAMS Lucas Oil', 'alpine'", "'DAMS Lucas Oil', null", ', null,\n', ", 'P19 in F3',\n",
  'Alpine Academy driver. Stood in at Prema for the Lusail F2 round.', 'Won his first F3 race at Monza after leaving the Alpine Academy to race independently. Steps up to F2 with Prema for 2027.',
  'source: SRC.academies', "source: 'https://formulascout.com/lacorte-reunites-with-prema-for-debut-formula-2-season-in-2027/141209'");
patch('tsuboi', "'1995-05-31'", "'1995-05-21'"); res('tsuboi', 'P10 in Super Formula');

patch('vesti', "'none', 'Mercedes reserve driver'", "'IMSA', 'Cadillac Whelen'", 'Mercedes third driver since 2024.', 'Mercedes third driver since 2024. Races the IMSA endurance rounds for Cadillac.'); res('vesti', 'P15 in IMSA');
patch('fittipaldi', "'none', 'Cadillac development driver'", "'IMSA', 'Pratt Miller Motorsports'", 'Cadillac development driver.', 'Cadillac development driver who races LMP2 prototypes in IMSA.');
patch('verschoor', "'none', 'McLaren development driver'", "'other', 'Duqueine Team'", 'McLaren development driver.', 'McLaren development driver, now racing LMP2 in the European Le Mans Series.');
patch('sargeant', "'none', 'Ford Racing sports car programme'", "'WEC', 'Proton Competition'", 'Now in sports cars ahead of Ford\\\'s 2027 Hypercar entry.', 'Raced a Ford GT3 car in WEC in 2026 and has a seat in Ford\\\'s Hypercar for 2027.');
patch('ilott', "'IndyCar', 'Prema Racing'", "'IMSA', 'Wright Motorsports'", 'former Ferrari and Alfa Romeo reserve.', 'former Ferrari and Alfa Romeo reserve. Racing a Porsche in the IMSA GT class after Prema left IndyCar.');
patch('shwartzman', "'IndyCar', 'Prema Racing'", "'Formula E', 'Lola Yamaha ABT'", 'as a rookie.', 'as a rookie. Signed by Lola for the 2026-27 Formula E season.', 'starts: 0 }', "starts: 0, source: 'https://racingnews365.com/former-ferrari-f1-hopeful-completes-demanding-lola-formula-e-switch' }");
patch('aitken', "'none', 'Cadillac sports car programme'", "'IMSA', 'Cadillac Whelen'", 'Cadillac factory driver in IMSA and at Le Mans.', 'Won the 2026 IMSA title for Cadillac and finished seventh in WEC with Cadillac Jota.'); res('aitken', 'P1 in IMSA');
patch('buemi', 'four WEC titles', 'five WEC titles including 2026'); res('buemi', 'P1 in WEC');
res('kobayashi', 'P2 in WEC'); res('magnussen', 'P3 in WEC'); res('giovinazzi', 'P8 in WEC'); res('martins', 'P13 in WEC');
patch('pourchaire', 'alongside his Peugeot Hypercar drive.', 'alongside his Peugeot Hypercar drive. Joins Opel in Formula E for 2026-27.'); res('pourchaire', 'P18 in WEC');
res('vandoorne', 'P24 in WEC');
patch('wehrlein', 'Formula E champion in 2024.', 'Formula E champion in 2024 and 2026.'); res('wehrlein', 'P1 in Formula E');
res('rowland', 'P4 in Formula E'); res('cassidy', 'P8 in Formula E'); res('drugovich', 'P14 in Formula E');
patch('de-vries', 'Also a Toyota WEC driver.', 'Also a Toyota WEC driver, second in the 2026 standings.'); res('de-vries', 'P7 in Formula E');
patch('palou', 'Four IndyCar titles in five years', 'Five IndyCar titles in six years'); res('palou', 'P1 in IndyCar');
patch('kirkwood', '82, false, null', '82, true, null', 'a multiple IndyCar race winner.', 'IndyCar runner-up in 2026.'); res('kirkwood', 'P2 in IndyCar');
patch('lundgaard', 'rebuilt his career in IndyCar.', 'rebuilt his career in IndyCar. Third in 2026 with Arrow McLaren.'); res('lundgaard', 'P3 in IndyCar');
res('oward', 'P4 in IndyCar'); res('armstrong', 'P14 in IndyCar');
patch('hauger', 'Won the 2025 Indy NXT title at the first attempt.', 'Won the 2025 Indy NXT title at the first attempt. Moves to A. J. Foyt Racing for 2027.'); res('hauger', 'P22 in IndyCar');
patch('schumacher', 'then a switch to IndyCar for 2026.', 'then a switch to IndyCar for 2026. Moves to Meyer Shank Racing for 2027.'); res('schumacher', 'P23 in IndyCar');
res('iwasa', 'P2 in Super Formula'); res('browning', 'P13 in Super Formula');

// ---- new SRC keys ----
const W = 'https://en.wikipedia.org/wiki/';
const NEWSRC = {
  freca: `${W}2026_Formula_Regional_European_Championship`, gb3: `${W}2026_GB3_Championship`, eurocup3: `${W}2026_Eurocup-3_season`,
  f4: `${W}2026_Italian_F4_Championship`, f4it: `${W}2026_Italian_F4_Championship`, f4gb: `${W}2026_F4_British_Championship`, f4es: `${W}2026_F4_Spanish_Championship`,
  f4fr: 'https://www.ffsaacademy.org/2026/10/11/bouzar-crowned-french-f4-champion-ahead-of-tsuchihashi-winner-of-race-3/?lang=en',
  f4us: 'https://www.f4uschampionship.com/', uae4: 'https://www.formulamideast.com/2026f4',
  karting: 'https://www.vroomkart.com/news/46904/hoogendoorn-and-venant-crowned-fia-karting-world-champions',
  fda: 'https://www.ferrari.com/en-EN/fda/articles/scuderia-fda-2027-programmes-confirmed',
  mercedesJr: 'https://www.mercedesamgf1.com/news/introducing-our-2026-junior-driver-line-up',
  williamsAcademy: `${W}Williams_F1_Team_Driver_Academy`,
  indynxt: `${W}2026_Indy_NXT`, sfl: `${W}2026_Super_Formula_Lights`, euroformula: `${W}2026_Euroformula_Open_Championship`, f1academy: `${W}2026_F1_Academy_season`,
  superformula: `${W}2026_Super_Formula_Championship`, indycar: `${W}2026_IndyCar_Series`, wec: `${W}2026_FIA_World_Endurance_Championship`,
  formulae: `${W}2025%E2%80%9326_Formula_E_World_Championship`, imsa: `${W}2026_IMSA_SportsCar_Championship`, nascar: `${W}2026_NASCAR_Cup_Series`,
  exf1: `${W}Daniil_Kvyat`,
};
insertBefore("  academies: 'https://gridandformula.co.uk/drivers/f1-academies/',\n};", '');
src = src.replace("  academies: 'https://gridandformula.co.uk/drivers/f1-academies/',\n};",
  "  academies: 'https://gridandformula.co.uk/drivers/f1-academies/',\n" + Object.entries(NEWSRC).map(([k, v]) => `  ${k}: ${q(v)},\n`).join('') + '};');

// ---- insert the new rows ----
insertBefore('\n  // ----- Formula 3, 2026', block(byKey.f2x));
insertBefore('\n  // ----- Team reserves and test drivers', block(byKey.f3x) + ['freca', 'gb3', 'eurocup3', 'f4', 'karting', 'other'].map((k) => block(byKey[k])).join(''));
{
  const bg = src.indexOf('// BACKGROUNDS: the five manager backgrounds'); if (bg < 0) throw new Error('no BACKGROUNDS marker');
  const close = src.lastIndexOf('\n];', bg) + 1;
  src = src.slice(0, close) + ['superformula', 'indycar', 'formulae', 'wec', 'imsa', 'crossover'].map((k) => block(byKey[k])).join('') + src.slice(close);
}

src = src.replace('// JUNIORS: the 2026 F2 grid, leading F3 drivers, academy members, team reserves, experienced free agents',
  '// JUNIORS: the real driver pool outside the Formula 1 race seats. Full 2026 F2 and F3 grids, the leading drivers of\n'
  + '// Formula Regional, GB3, Eurocup-3 and the main F4 championships, karting graduates, academy members, team reserves,\n'
  + '// former Formula 1 drivers and the leading drivers of IndyCar, Super Formula, WEC, Formula E and IMSA.\n'
  + "// result2026 is 'P<n> in <label>'; the label is a display string (for example 'Italian F4', 'Indy NXT').\n"
  + '// freeAgent: true marks experienced drivers who could take a race seat now. reserve: teamId marks a team reserve.');
writeFileSync(WORLD, src);
console.log('written', src.split('\n').length, 'lines');
