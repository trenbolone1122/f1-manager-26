// One-off patch from v1 to v2 of js/data/sponsors.js. Kept for the record; not part of the game.
import fs from 'node:fs';
const P = 'js/data/sponsors.js';
let s = fs.readFileSync(P, 'utf8');
const block = fs.readFileSync('dev/fm_sponsor_researcher-src/deals.block.js', 'utf8');

// 1. deals block
const a = s.indexOf('// d(brand, tier, value in $M');
const z = s.indexOf('const SERIES = new Set(SERIES_PARTNERS);');
if (a < 0 || z < 0) throw new Error('markers');
s = s.slice(0, a) + block + '\n' + s.slice(z);

// 2. series partners
s = s.replace(/export const SERIES_PARTNERS = \[[\s\S]*?\];/, `export const SERIES_PARTNERS = [
  // Global partners
  'aramco', 'aws', 'dhl', 'heineken', 'lenovo', 'louisvuitton', 'moet', 'tagheuer', 'msccruises', 'pirelli', 'qatarairways', 'salesforce',
  // Official partners, providers and suppliers
  'allwyn', 'americanexpress', 'barilla', 'cryptocom', 'globant', 'liquimoly', 'marsh', 'nestle', 'paramountplus', 'pepsi', 'pwc',
  'santander', 'standardchartered', 'puma', 'flexjet', 'betway', 'fanduel',
];`);

// 3. basis and field fixes
const setBasis = (id, basis) => {
  const re = new RegExp(`(\\n  b\\('${id}', [^\\n]*?\\], )'(?:[^'\\\\\\n]|\\\\.)*'`);
  if (!re.test(s)) throw new Error('basis ' + id);
  s = s.replace(re, (m, pre) => pre + "'" + basis.replace(/'/g, "\\'") + "'");
};
const rep = (from, to) => { if (!s.includes(from)) throw new Error('rep ' + from); s = s.replace(from, to); };
setBasis('salesforce', 'Global partner of Formula 1 since 2022 and a team partner of Racing Bulls.');
setBasis('att', 'Innovation partner of Red Bull Racing since 2011, providing its global network.');
setBasis('tmobile', 'United States partner of McLaren since 2025 and of the Las Vegas Grand Prix.');
setBasis('schneider', 'Energy management group and McLaren partner.');
setBasis('breitling', 'Official watch partner of Aston Martin and its F1 team from 2026.');
setBasis('gucci', 'Kering fashion house. Signed in May 2026 to become title partner of Alpine from 2027.');
setBasis('tiktok', 'Aston Martin partner since 2022.');
setBasis('lego', 'Licensed partner of Formula 1 and a McLaren partner.');
setBasis('etihad', 'Official partner of McLaren from 2026 and title partner of the Abu Dhabi Grand Prix.');
setBasis('pepsi', 'Official partner of Formula 1 and, from 2026, team partner of Mercedes with Gatorade, Sting and Doritos.');
setBasis('betway', 'Official betting operator of Formula 1 and a Williams partner.');
setBasis('qatarairways', 'Global airline partner of Formula 1 since 2023 and commercial airline partner of Alpine.');
setBasis('valvoline', 'Lubricant partner of Aston Martin and a team partner of Alpine. Its global business is owned by Aramco.');
setBasis('mastercard', 'Naming partner of McLaren from 2026, reported at $90M to $100M a year.');
setBasis('cadillac', 'General Motors brand behind the eleventh team. Runs Ferrari power until its own GM unit arrives at the end of the decade.');
setBasis('volkswagen', 'The group is in F1 through Audi and has no plan for a second brand.');
setBasis('bentley', 'Le Mans winner with no F1 history. Part of the Volkswagen group.');
setBasis('sanpellegrino', 'Italian mineral water and Ferrari team partner.');
setBasis('zyn', 'Philip Morris pouch brand. PMI has backed Ferrari since the 1970s and expanded the deal in 2025.');
setBasis('ruckus', 'CommScope networking brand, official connectivity partner of Haas.');
setBasis('twgai', 'AI arm of TWG Global, the group behind the Cadillac team, and its primary partner.');
setBasis('yugo', 'Student housing operator and official partner of Racing Bulls.');
setBasis('indeed', 'Official recruitment partner of Red Bull Racing from 2026.');
setBasis('msccruises', 'Global partner of Formula 1 and premium partner of Alpine.');
setBasis('allwyn', 'Lottery operator, official partner of McLaren since 2024 and of Formula 1 from 2026.');
setBasis('oracle', 'Title partner of Red Bull Racing since 2022, extended in February 2026. The largest team deal on the grid.');
setBasis('atlassian', 'Title partner of Williams since 2025, the largest deal in the team\'s history.');
setBasis('visa', 'Title partner of Racing Bulls and partner of Red Bull Racing since 2024, renewed through 2030.');
rep(`{ auto: true, engine: 'volkswagen', group: 'vwgroup' }`, `{ auto: true, group: 'vwgroup' }`);
rep(`{ auto: true, engine: 'bentley', group: 'vwgroup' }`, `{ auto: true, group: 'vwgroup' }`);
rep(`b('revolut', 'Revolut', 'fintech', 'gb', 2, '#191C1F', 70,`, `b('revolut', 'Revolut', 'fintech', 'gb', 2, '#191C1F', 95,`);
rep(`  { id: 'services', name: 'Professional services', exclusive: false },`, `  { id: 'services', name: 'Professional services', exclusive: false },\n  { id: 'property', name: 'Property and real estate', exclusive: false },`);

// 4. new brands
const add = `
  // ---------- Added in v2: partners found on the 2026 rosters, series partners, announced arrivals
  b('ferrari', 'Ferrari', 'automotive', 'it', 1, '#DC0000', 60, 0, ['automotive', 'europe', 'italy', 'luxury', 'works', 'heritage'], 'Races its own team and supplies power units to Haas and Cadillac. Does not sponsor rivals.', { auto: true, engine: 'ferrari' }),
  b('velo', 'Velo', 'nicotine', 'gb', 2, '#0E2A5C', 45, 82, ['consumer', 'uk', 'europe', 'lifestyle'], 'Nicotine pouch brand of British American Tobacco, McLaren principal partner since 2019.', { group: 'bat' }),
  b('fxpro', 'FxPro', 'trading', 'cy', 4, '#E8112D', 10, 70, ['finance', 'europe', 'uk'], 'Online broker and McLaren partner.'),
  b('airwallex', 'Airwallex', 'fintech', 'sg', 3, '#612FFF', 15, 72, ['finance', 'tech', 'australia', 'asia', 'b2b'], 'Business payments platform and McLaren partner since 2024.'),
  b('deloitte', 'Deloitte', 'services', 'gb', 1, '#86BC25', 25, 60, ['b2b', 'uk', 'us', 'data'], 'Professional services firm and McLaren partner.'),
  b('castore', 'Castore', 'fashion', 'gb', 3, '#1A1A1A', 25, 85, ['fashion', 'uk', 'performance'], 'British sportswear maker. Kit partner of Red Bull, Alpine and Haas.'),
  b('gate', 'Gate', 'crypto', 'ky', 3, '#2354E6', 15, 72, ['finance', 'tech', 'asia', 'youth'], 'Exclusive crypto exchange partner of Red Bull Racing since 2025.'),
  b('damac', 'DAMAC Properties', 'property', 'ae', 3, '#B4975A', 12, 60, ['luxury', 'mideast', 'premium'], 'Dubai developer and Red Bull partner from 2026.'),
  b('synopsys', 'Synopsys', 'tech', 'us', 2, '#5A2A82', 12, 55, ['tech', 'us', 'b2b', 'engineering'], 'Chip design software group and Red Bull innovation partner.'),
  b('pepejeans', 'Pepe Jeans', 'fashion', 'es', 4, '#1A1A1A', 8, 62, ['fashion', 'europe', 'spain', 'youth'], 'Fashion partner of Red Bull Racing.'),
  b('yeti', 'YETI', 'consumer', 'us', 3, '#002B45', 8, 55, ['consumer', 'us', 'lifestyle'], 'Outdoor gear brand and Red Bull partner.'),
  b('mauijim', 'Maui Jim', 'fashion', 'us', 4, '#00263A', 6, 55, ['fashion', 'us', 'lifestyle'], 'Sunglasses partner of Red Bull Racing.', { group: 'kering' }),
  b('newera', 'New Era', 'fashion', 'us', 3, '#1A1A1A', 8, 80, ['fashion', 'us', 'youth'], 'Headwear supplier to several teams.'),
  b('dmgmori', 'DMG MORI', 'industrial', 'de', 3, '#1A1A1A', 5, 60, ['industrial', 'germany', 'japan', 'engineering', 'b2b'], 'Machine tool maker and long-time Red Bull technical partner.'),
  b('chivas', 'Chivas Regal', 'spirits', 'gb', 2, '#6E1A2B', 20, 72, ['consumer', 'uk', 'premium', 'luxury'], 'Pernod Ricard whisky, official team partner of Ferrari since 2025.', { group: 'pernodricard' }),
  b('whoop', 'WHOOP', 'health', 'us', 3, '#1A1A1A', 12, 65, ['tech', 'us', 'performance', 'lifestyle'], 'Wearables maker and Ferrari team partner.'),
  b('bingx', 'BingX', 'crypto', 'sg', 3, '#2A54FF', 15, 70, ['finance', 'tech', 'asia'], 'Crypto exchange and Ferrari partner since 2025.'),
  b('vantage', 'Vantage Markets', 'trading', 'au', 4, '#034854', 12, 70, ['finance', 'australia', 'asia'], 'Trading platform and official partner of Ferrari.'),
  b('aon', 'Aon', 'insurance', 'gb', 1, '#EB0017', 20, 55, ['finance', 'uk', 'us', 'b2b'], 'Risk and insurance broker. Ferrari team partner, formerly on the Manchester United shirt.'),
  b('technogym', 'Technogym', 'health', 'it', 3, '#FFD100', 6, 55, ['consumer', 'europe', 'italy', 'performance'], 'Italian fitness equipment maker and Ferrari partner.'),
  b('manpowergroup', 'ManpowerGroup', 'services', 'us', 2, '#386097', 8, 55, ['b2b', 'us', 'europe'], 'Staffing group and Ferrari partner.'),
  b('marinabaysands', 'Marina Bay Sands', 'travel', 'sg', 3, '#8C734B', 8, 55, ['travel', 'asia', 'luxury', 'premium'], 'Singapore resort and Ferrari partner.'),
  b('skf', 'SKF', 'components', 'se', 2, '#0F58D6', 5, 70, ['industrial', 'europe', 'engineering', 'b2b'], 'Bearing maker and Ferrari technical supplier since 1947.'),
  b('celsius', 'Celsius', 'softdrinks', 'us', 2, '#F26522', 20, 72, ['consumer', 'us', 'youth', 'performance'], 'Energy drink. Moved from Ferrari to Aston Martin for 2026.'),
  b('cognition', 'Cognition', 'ai', 'us', 3, '#1A1A1A', 10, 68, ['ai', 'tech', 'us', 'b2b'], 'AI software engineering company and Aston Martin partner from 2026.'),
  b('jcb', 'JCB', 'industrial', 'gb', 2, '#FCB026', 12, 62, ['industrial', 'uk', 'engineering', 'b2b'], 'British digger maker and Aston Martin partner.'),
  b('netapp', 'NetApp', 'tech', 'us', 2, '#0067C5', 12, 62, ['tech', 'us', 'b2b', 'data'], 'Data infrastructure partner of Aston Martin.'),
  b('oakley', 'Oakley', 'fashion', 'us', 2, '#1A1A1A', 12, 60, ['fashion', 'us', 'performance', 'youth'], 'Eyewear partner of Aston Martin.', { group: 'essilorluxottica' }),
  b('xerox', 'Xerox', 'hardware', 'us', 2, '#D92231', 8, 50, ['tech', 'us', 'b2b'], 'Aston Martin partner.'),
  b('ukg', 'UKG', 'tech', 'us', 2, '#005151', 10, 55, ['tech', 'us', 'b2b'], 'Workforce software group and Aston Martin partner from 2026.'),
  b('atlasair', 'Atlas Air', 'logistics', 'us', 3, '#003A70', 8, 55, ['logistics', 'us', 'b2b'], 'Cargo airline and Aston Martin partner.'),
  b('bny', 'BNY', 'banking', 'us', 1, '#0B3D4C', 25, 68, ['finance', 'us', 'b2b'], 'Official institutional banking partner of Williams from 2026.'),
  b('vastdata', 'VAST Data', 'tech', 'us', 3, '#1FD9FE', 12, 65, ['tech', 'ai', 'us', 'b2b', 'data'], 'AI data platform and Williams partner.'),
  b('zoox', 'Zoox', 'tech', 'us', 3, '#00B5AD', 10, 55, ['tech', 'mobility', 'us'], 'Amazon robotaxi company and Williams partner.', { group: 'amazon' }),
  b('girardperregaux', 'Girard-Perregaux', 'watches', 'ch', 4, '#1A1A1A', 6, 60, ['luxury', 'europe', 'premium', 'heritage'], 'Swiss watchmaker. Moved from Aston Martin to Williams.'),
  b('nuveen', 'Nuveen', 'investment', 'us', 2, '#00A29B', 8, 50, ['finance', 'us', 'b2b'], 'Asset manager and Williams partner.'),
  b('sparco', 'Sparco', 'components', 'it', 4, '#003DA5', 3, 80, ['automotive', 'europe', 'italy', 'performance'], 'Racewear and seat maker, supplier to Williams and Red Bull.'),
  b('mercadolibre', 'Mercado Libre', 'retail', 'ar', 1, '#FFE600', 35, 78, ['retail', 'tech', 'latam', 'consumer'], 'Latin American e-commerce group. Backs Franco Colapinto and renewed with Alpine in March 2026.'),
  b('arcticwolf', 'Arctic Wolf', 'cybersecurity', 'us', 3, '#0F4C81', 8, 60, ['tech', 'us', 'b2b'], 'Security operations company and Alpine team partner.'),
  b('boeing', 'Boeing', 'industrial', 'us', 1, '#0033A1', 15, 35, ['industrial', 'us', 'engineering', 'b2b'], 'Its research arm is a team partner of Alpine.'),
  b('catonetworks', 'Cato Networks', 'cybersecurity', 'il', 3, '#1AAB5C', 8, 60, ['tech', 'b2b'], 'Network security company and Alpine team partner.'),
  b('atkinsrealis', 'AtkinsRealis', 'services', 'ca', 2, '#0A2C4D', 6, 50, ['engineering', 'canada', 'b2b'], 'Engineering services group and Alpine team partner.'),
  b('viagogo', 'viagogo', 'retail', 'ch', 3, '#6FB229', 8, 55, ['consumer', 'europe', 'media'], 'Ticket marketplace and Alpine team partner.'),
  b('mgmrewards', 'MGM Rewards', 'travel', 'us', 2, '#B4975A', 12, 60, ['travel', 'us', 'consumer', 'premium'], 'MGM Resorts loyalty scheme and Haas partner.'),
  b('taittinger', 'Champagne Taittinger', 'spirits', 'fr', 3, '#B8975A', 5, 55, ['luxury', 'europe', 'france', 'premium'], 'Champagne house and Haas partner.'),
  b('barilla', 'Barilla', 'consumer', 'it', 2, '#C8102E', 15, 70, ['consumer', 'europe', 'italy', 'mass'], 'Official pasta partner of Formula 1 and a Racing Bulls team partner.'),
  b('dynatrace', 'Dynatrace', 'tech', 'us', 2, '#1496FF', 10, 60, ['tech', 'ai', 'us', 'b2b', 'data'], 'Observability software company and Racing Bulls partner.'),
  b('randstad', 'Randstad', 'services', 'nl', 2, '#2175D9', 10, 62, ['b2b', 'europe', 'netherlands'], 'Staffing group, with the Faenza team since its AlphaTauri years.'),
  b('airtasker', 'Airtasker', 'tech', 'au', 4, '#0A65FF', 5, 55, ['tech', 'australia', 'consumer'], 'Australian tasks marketplace and Racing Bulls partner.'),
  b('neft', 'NEFT Vodka', 'spirits', 'at', 4, '#1A1A1A', 4, 60, ['consumer', 'europe', 'premium'], 'Austrian vodka and Racing Bulls partner.'),
  b('nouryon', 'Nouryon', 'materials', 'nl', 3, '#0033A0', 5, 50, ['industrial', 'europe', 'netherlands', 'b2b'], 'Specialty chemicals company and Racing Bulls partner.'),
  b('xmtrading', 'XMTrading', 'trading', 'sc', 4, '#E5132B', 8, 60, ['finance', 'asia', 'japan'], 'Online broker and Racing Bulls partner.'),
  b('globant', 'Globant', 'itservices', 'ar', 3, '#BFD732', 15, 75, ['tech', 'latam', 'b2b', 'ai'], 'Official partner of Formula 1.'),
  b('liquimoly', 'LIQUI MOLY', 'energy', 'de', 3, '#004B9B', 20, 85, ['automotive', 'europe', 'germany', 'engineering'], 'Official partner of Formula 1 with heavy trackside signage.'),
  b('paramountplus', 'Paramount+', 'media', 'us', 1, '#0064FF', 30, 65, ['media', 'us', 'consumer'], 'Official partner of Formula 1.'),
  b('pwc', 'PwC', 'services', 'gb', 1, '#FD5108', 20, 60, ['b2b', 'uk', 'us', 'data'], 'Official partner of Formula 1.'),
  b('marsh', 'Marsh', 'insurance', 'us', 1, '#002C77', 20, 60, ['finance', 'us', 'b2b'], 'Official partner of Formula 1.'),
  b('fanduel', 'FanDuel', 'betting', 'us', 2, '#1493FF', 20, 62, ['consumer', 'us'], 'Official betting operator of Formula 1 in the United States.'),
  b('flexjet', 'Flexjet', 'airline', 'us', 3, '#A6192E', 10, 65, ['travel', 'us', 'luxury', 'premium'], 'Official private aviation supplier of Formula 1.'),
  b('rakuten', 'Rakuten', 'retail', 'jp', 1, '#BF0000', 40, 72, ['retail', 'tech', 'japan', 'asia', 'consumer'], 'Signed in September 2026 to join Ferrari as a team partner from 2027.'),
];
`;
const endBrands = s.indexOf("\n];\n\n// d(brand, tier");
if (endBrands < 0) throw new Error('endBrands');
s = s.slice(0, endBrands) + add.replace(/\n\];\n$/, '') + s.slice(endBrands);

// 5. header
rep(`//   TEAM_DEALS  { [teamId]: [{ brand, tier, value, start, end, slots, naming, est, source, owner?, reported?, termPublic?, role? }] }`,
`//   TEAM_DEALS  { [teamId]: [{ brand, tier, value, start, end, slots, naming, est, role, source, owner?, reported?, termPublic?, coTitle?, related? }] }
//   FUTURE_DEALS  same shape, deals already announced that start after 2026 (Gucci at Alpine, Rakuten at Ferrari)`);
rep(`//   deal.role     the real designation, e.g. 'Official AI Partner'`,
`//   deal.role     the designation the team uses, e.g. 'Official AI partner'. deal.tier is the game tier.
//   deal.reported what the press reported about value or term, in one line. est: false only when the value is that figure.
//   deal.termPublic  true when the end year was announced
//   deal.coTitle  second brand in a shared team name (Cash App)
//   deal.related  the brand belongs to the team's ownership group (TWG AI)`);
fs.writeFileSync(P, s);
console.log('patched');
