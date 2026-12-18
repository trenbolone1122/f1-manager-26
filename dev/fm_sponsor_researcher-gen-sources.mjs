// Writes docs/SOURCES-sponsors.md from js/data/sponsors.js plus the research notes below.
// Run from the project root: node dev/fm_sponsor_researcher-gen-sources.mjs
import fs from 'node:fs';
import { BRANDS, TEAM_DEALS, FUTURE_DEALS, SECTORS, SERIES_PARTNERS, TIER_GUIDE, brandById, brandTeams } from '../js/data/sponsors.js';
import { TEAMS } from '../js/data/season.js';
import { U5_SOURCES, U5_CHANGED, DEFENCE_NOTE } from './fm_sponsor_researcher-u5-brands.mjs';
import { U5_NAMED, U5_EXTRA } from '../tests/fm_sponsor_researcher-u5-ids.mjs';

const money = (v) => '$' + (v / 1e6).toFixed(v % 1e6 ? 1 : 0) + 'M';
const link = (u) => `<${u}>`;
const big = (v) => '$' + (v / 1e9).toFixed(2) + 'B';
const TEAM_NAME = Object.fromEntries(TEAMS.map(t => [t.id, t.name || t.id]));

const NOTES = {
  mclaren: {
    pages: ['https://www.mclaren.com/racing/partners/', 'https://f1salaries.com/sponsors/mclaren/'],
    used: [
      ['Mastercard naming deal, about $100M a season, to the mid 2030s (The Athletic)', 'https://www.nytimes.com/athletic/6578523/2025/08/27/mclaren-mastercard-f1-title-sponsor/'],
      ['Google extension', 'https://www.mclaren.com/racing/formula-1/2025/mclaren-racing-announces-partnership-extension-with-google/'],
      ['BAT (Velo) multi-year extension', 'https://www.bat.com/media/press-releases/_2024/april/bat-mclaren-racing-announce-multi-year-partnership-extension'],
      ['OKX renewal', 'https://www.okx.com/en-us/learn/mclaren-partnership-renewal'],
      ['DP World extension', 'https://sportindustry.co.uk/news-categories/news/mclaren-and-dp-world-extend-partnership'],
      ['Allwyn', 'https://www.allwyn.com/news/allwyn-becomes-an-official-partner-of-the-mc-laren-formula-1-team'],
      ['PUMA team kit', 'https://www.mclaren.com/racing/partners/puma/mclaren-racing-and-puma-multi-year-team-kit-apparel-partnership/'],
      ['Etihad Airways', 'https://www.etihad.com/en/news/mclaren-racing-announces-etihad-airways-as-an-official-partner'],
      ['T-Mobile', 'https://www.mclaren.com/racing/partners/t-mobile/mclaren-racing-and-t-mobile-announce-united-states-focused-partnership-with-the-mclaren-formula-1-team/'],
    ],
  },
  ferrari: {
    pages: ['https://www.ferrari.com/en-EN/formula1/partners', 'https://f1salaries.com/sponsors/ferrari/'],
    used: [
      ['HP title partnership', 'https://www.hp.com/us-en/newsroom/press-kits/2024/scuderia-ferrari-hp.html'],
      ['Shell renewal from 2026', 'https://www.ferrari.com/en-EN/corporate/articles/ferrari-and-shell-renew-their-partnership'],
      ['UniCredit', 'https://www.unicreditgroup.eu/en/press-media/press-releases/2025/january/unicredit-presents-the-brand-new-partnership-with-ferrari-bound-.html'],
      ['UniCredit, reported terms', 'https://www.blackbookmotorsport.com/news/ferrari-unicredit-sponsorship-2025-f1/'],
      ['IBM', 'https://www.ferrari.com/en-EN/formula1/articles/scuderia-ferrari-hp-announces-a-multi-year-agreement-with-ibm-as-a-premium-partner'],
      ['CEVA Logistics', 'https://www.ferrari.com/en-EN/formula1/articles/scuderia-ferrari-hp-extends-partnership-with-ceva-logistics-which-becomes-a-premium-partner'],
      ['Chivas Regal', 'https://www.ferrari.com/en-EN/formula1/articles/scuderia-ferrari-hp-announces-a-multi-year-partnership-with-chivas-regal-as-official-team-partner'],
      ['Philip Morris International (ZYN)', 'https://www.pmi.com/media-center/press-releases/press-details?newsId=29431'],
      ['Rakuten from 2027', 'https://www.ferrari.com/en-EN/formula1/articles/scuderia-ferrari-hp-rakuten-partnership'],
      ['Rakuten from 2027 (Rakuten)', 'https://global.rakuten.com/corp/news/press/2026/0917_02.html'],
    ],
  },
  redbull: {
    pages: ['https://www.redbullracing.com/int-en/partners', 'https://f1salaries.com/sponsors/red-bull/'],
    used: [
      ['Oracle title extension, February 2026', 'https://www.oracle.com/news/announcement/oracle-red-bull-racing-extends-title-partnership-with-oracle-2026-02-26/'],
      ['Oracle, original deal reported at $300M over five years (Reuters)', 'https://www.reuters.com/sports/formula1/driven-by-data-oracle-red-bull-extend-f1-title-partnership-2026-02-26/'],
      ['Visa renewal across both Red Bull teams', 'https://investor.visa.com/news/news-details/2026/Visa-Renews-Partnership-Across-Red-Bull-Formula-One-Teams/default.aspx'],
      ['Visa renewal (AP)', 'https://apnews.com/article/f1-visa-cash-app-racing-bulls-red-bull-5d5052c5dbf99c3ad0f4a2144b951937'],
      ['Indeed', 'https://www.redbullracing.com/int-en/oracle-red-bull-racing-and-indeed-announce-new-partnership'],
      ['Gate', 'https://www.redbullracing.com/int-en/oracle-red-bull-racing-and-gate-io-announce-multi-year-partnership'],
      ['AT&T', 'https://www.redbullracing.com/int-en/att'],
      ['TAG Heuer', 'https://www.redbullracing.com/int-en/orbr-tag-heuer-full-speed'],
      ['Unconfirmed report that adidas replaces Castore from 2027 (not used in the data)', 'https://www.planetf1.com/news/red-bull-adidas-f1-2027-deal-merchandise'],
    ],
  },
  mercedes: {
    pages: ['https://www.mercedesamgf1.com/partners', 'https://f1salaries.com/sponsors/mercedes/'],
    used: [
      ['PETRONAS renewal from 2026', 'https://www.petronas.com/media/media-releases/racing-future-mercedes-amgf1-and-petronas-power-towards-two-decades'],
      ['Microsoft, about $60M a year', 'https://www.blackbookmotorsport.com/news/mercedes-f1-microsoft-ai-tech-sponsorship-january-2026/'],
      ['adidas, $30M a year', 'https://www.johnwallstreet.com/p/mercedes-amg-petronas-30mm-year-adidas-partnership-shows-winning-not-everything'],
      ['INEOS', 'https://f1salaries.com/sponsors/ineos/'],
      ['PepsiCo from 2026', 'https://www.pepsico.com/newsroom/press-releases/2025/pepsico-announces-landmark-global-partnership-with-mercedes-amg-petronas-f1-team-for-2026'],
    ],
  },
  astonmartin: {
    pages: ['https://www.astonmartinf1.com/en-GB/partners', 'https://f1salaries.com/sponsors/aston-martin/', 'https://rtrsports.com/en/blog/aston-martin-f1-sponsorship'],
    used: [
      ['Aramco, five-year sole title deal from 2024', 'https://www.aramco.com/en/news-media/news/2023/aramco-extends-successful-partnership-with-aston-martin-formula-one'],
      ['Maaden', 'https://www.astonmartinf1.com/en-GB/news/announcement/aston-martin-aramco-elevates-partnership-with-maaden'],
      ['Cognizant', 'https://news.cognizant.com/2026-04-30-Cognizant-Named-Aston-Martin-Aramco-Formula-One-TM-Team-Global-AI-Services-Partner'],
      ['CoreWeave', 'https://www.coreweave.com/news/aston-martin-aramco-announces-coreweave-as-official-ai-cloud-computing-partner'],
      ['Coinbase', 'https://www.blackbookmotorsport.com/news/aston-martin-f1-maaden-principal-partner-coinbase-cryptocurrency-february-2025'],
      ['Breitling', 'https://www.astonmartin.com/en-us/our-world/news/2026/2/5/aston-martin-and-breitling-ignite-a-shared-legacy'],
      ['Celsius', 'https://www.motorsport.com/f1/news/aston-martin-signs-multi-year-deal-with-former-ferrari-partner-celsius/10793253/'],
    ],
  },
  williams: {
    pages: ['https://www.williamsf1.com/partners', 'https://f1salaries.com/sponsors/williams/'],
    used: [
      ['Atlassian title partnership', 'https://www.businesswire.com/news/home/20250211077629/en/Williams-and-Atlassian-Announce-Title-Partnership-to-Form-Atlassian-Williams-Racing'],
      ['Atlassian, up to $35M a year', 'https://www.blackbookmotorsport.com/news/williams-atlassian-f1-title-partnership-james-vowles-interview-february-2025/'],
      ['Barclays', 'https://home.barclays/news/press-releases/20260/02/barclays-announces-sponsorship-of-atlassian-williams-f1-team/'],
      ['Komatsu renewal', 'https://www.komatsu.com/en-us/newsroom/2026/komatsu-and-atlassian-williams-f1-team-renew-global-partnership'],
      ['Anthropic (Claude)', 'https://www.globenewswire.com/news-release/2026/02/02/3230247/0/en/anthropic-and-atlassian-williams-f1-team-announce-multi-year-partnership-naming-claude-the-team-s-official-thinking-partner.html'],
      ['BNY', 'https://www.bny.com/corporate/global/en/about-us/newsroom/press-release/bny-joins-atlassian-williams-f1-team-as-official-institutional-banking-partner-130459.html'],
      ['Kraken renewal', 'https://www.businesswire.com/news/home/20260127331046/en/Atlassian-Williams-F1-Team-and-Kraken-Renew-Long-Term-Fan-First-Partnership'],
      ['Duracell', 'https://www.williamsf1.com/articles/662c335b-8c5a-4d7f-9e08-28bca583e8dd/duracell-williams-racing-2025-and-beyond'],
      ['Zoox', 'https://www.williamsf1.com/partners/zoox-v2'],
    ],
  },
  audi: {
    pages: ['https://www.audif1.com/en/partners', 'https://f1salaries.com/sponsors/audi/'],
    used: [
      ['Revolut title partnership', 'https://www.revolut.com/en-US/news/revolut_becomes_title_partner_of_the_future_audi_f1_team/'],
      ['Visit Qatar', 'https://www.qatartourism.com/en/news-and-media/press-releases/visit-qatar-announces-principal-partnership-with-the-future-audi'],
      ['bp', 'https://www.audi.com/en/media-releases/audi-and-bp-team-up-with-strategic-partnership-for-formula-1-16103'],
      ['Castrol', 'https://www.castrol.com/en/global/corporate/about-castrol/newsroom/castrol-to-power-the-audi-revolut-f1-team-through-the-new-era.html'],
      ['Nexo, four-year deal', 'https://www.coindesk.com/business/2026/01/16/nexo-becomes-audi-revolut-f1-team-sponsor-in-4-year-deal'],
    ],
  },
  alpine: {
    pages: ['https://www.alpinef1.com/partners', 'https://f1salaries.com/sponsors/alpine/'],
    used: [
      ['Gucci title partnership from 2027', 'https://www.alpinef1.com/news/gucci-enters-formula-one-with-alpine-becoming-its-title-partner'],
      ['Gucci (Reuters)', 'https://www.reuters.com/sports/gucci-will-partner-with-alpine-formula-one-team-starting-2027-gucci-says-2026-05-27/'],
      ['Mercado Libre renewal', 'https://www.alpinef1.com/news/mercado-libre-renews-as-team-partner'],
      ['Boeing', 'https://www.alpinef1.com/partners/team-partner-boeing'],
    ],
  },
  haas: {
    pages: ['https://www.haasf1team.com/partners', 'https://f1salaries.com/sponsors/haas/'],
    used: [
      ['Toyota Gazoo Racing title partnership from 2026', 'https://haasf1team.com/news/toyota-gazoo-racing-set-title-partnership-haas-f1-team-2026'],
    ],
  },
  racingbulls: {
    pages: ['https://www.visacashapprb.com/int-en/partners', 'https://f1salaries.com/sponsors/racing-bulls/'],
    used: [
      ['Naming package reported at $30M to $35M a year (ESPN)', 'https://www.espn.com/racing/story/_/id/39465138/name-f1-all-money'],
      ['Cash App, more than $20M a year (Sports Business Journal)', 'https://www.sportsbusinessjournal.com/Articles/2024/01/24/visa-cash-app-sponsor-red-bull-f1-b-team/'],
      ['Visa renewal through 2030', 'https://investor.visa.com/news/news-details/2026/Visa-Renews-Partnership-Across-Red-Bull-Formula-One-Teams/default.aspx'],
      ['HUGO', 'https://group.hugoboss.com/en/newsroom/news/news-detail/hugo-partners-with-visa-cash-app-rb-formula-onetm-team-bringing-its-authentic-style-to-motorsports-fans'],
      ['Yugo', 'https://yugo.com/en-us/vcarb'],
    ],
  },
  cadillac: {
    pages: ['https://www.cadillacf1team.com/partners', 'https://f1salaries.com/sponsors/cadillac/'],
    used: [
      ['TWG AI', 'https://www.businesswire.com/news/home/20260204298262/en/TWG-AI-Joins-the-Cadillac-Formula-1-Team-as-Primary-and-Exclusive-AI-Partner'],
      ['Tommy Hilfiger', 'https://www.cadillacf1team.com/news/tommy-hilfiger-joins-cadillac-formula-1-r-team-as-official-apparel-partner'],
      ['Jim Beam', 'https://www.cadillacf1team.com/news/jim-beam-and-the-cadillac-formula-1-r-team-announce-global-partnership'],
      ['Claro, Telcel and Infinitum', 'https://www.cadillacf1team.com/news/cadillac-formula-1-r-team-welcomes-telcel-infinitum-and-claro-brands'],
      ['Rate card reported by Sports Business Journal, as carried by Motorsport.com', 'https://www.motorsport.com/f1/news/jim-beam-joins-cadillac-f1-in-multi-year-2026-partnership-deal/10760267/'],
    ],
  },
};

const out = [];
const P = (...l) => out.push(...l);

P('# Sources: sponsors', '',
  'Covers `js/data/sponsors.js` (TEAM_DEALS, FUTURE_DEALS, BRANDS, SECTORS, SERIES_PARTNERS, TIER_GUIDE). Owner: fm_sponsor_researcher.',
  'Research closed on 27 November 2026; the update 5 brands were researched on 28 November 2026. This file is generated by `dev/fm_sponsor_researcher-gen-sources.mjs`; the tables below are printed from the data, so they cannot drift from it.', '',
  '## How to read the numbers', '',
  '- Sponsorship contracts in Formula 1 are private. Almost no team or brand publishes a fee. A value marked **reported** is a figure a named publication printed; it is still not a figure the parties confirmed. Everything else is marked **est** and is an estimate made here.',
  '- Values are annual cash-equivalent dollars for the 2026 season. Reports in pounds or euros were converted at the rate of the report date.',
  '- Where two reports disagree, the data uses the most recent one and the `reported` field in the data records the other. The main disagreements: HP at Ferrari ($100M against about $60M), Aramco at Aston Martin ($75M against $30M), Mastercard at McLaren ($90M against about $100M).',
  '- Start years are the first season of the current relationship. End years marked **announced** come from the announcement. All other end years are estimates, spread over 2026 to 2030 so that each team has renewals every winter. The word "multi-year" in a press release was read as two to three seasons.',
  '- Tier (`title`, `principal`, `partner`, `supplier`) is the game tier, set by money and placement. The Designation column is the title the team itself gives the partner.',
  '- Owner and works brands (Red Bull, Mercedes-AMG, Audi, Alpine, Haas Automation, Cadillac, and the works engine partners Honda and Ford) carry value $0 here. Their money is in `TEAM_PROFILE.ownerFunding` in `js/data/paddock.js`, so nothing is counted twice.',
  '- Car and kit placements (`slots`) are not researched here. They are copied from `realPlacements()` in `js/livery-slots.js`, which fm_livery_artist built from 2026 car photographs (see `docs/SOURCES-f1-26.md`). `tests/fm_sponsor_researcher-check.mjs` fails if the two disagree.', '',
  '## Estimate method', '',
  'For a deal with no reported figure, the value was set in this order:', '',
  '1. A figure reported for an earlier term of the same deal, carried forward and still marked est (Shell at Ferrari, Velo and OKX at McLaren, Duracell at Williams, the Visa and Cash App package at Racing Bulls).',
  '2. The f1salaries.com estimate table for that team, used as a cross-check and not as a source of fact.',
  '3. Tier, placement size on the 2026 car, and the nearest comparable deal on a team of similar standing.',
  '4. The only published rate card: Cadillac pitched a title at $55M to $70M a year on a five-year term, up to five premium partners at $20M to $30M, eight official partners at $3M to $15M, and technical suppliers at $500,000 (Sports Business Journal, carried by Motorsport.com).', '',
  'Ranges used for the sanity check (`TIER_GUIDE`):', '',
  '| Tier | Low | Typical | High |', '|---|---|---|---|',
  ...Object.entries(TIER_GUIDE).map(([k, g]) => `| ${k} | ${money(g.min)} | ${money(g.typical)} | ${money(g.max)} |`), '',
  'Cash App sits below the title range on purpose: it is the second name in a shared title.', '');

// benchmarks
const totals = Object.fromEntries(Object.entries(TEAM_DEALS).map(([t, l]) => [t, l.reduce((a, d) => a + d.value, 0)]));
const grid = Object.values(totals).reduce((a, b) => a + b, 0);
const nDeals = Object.values(TEAM_DEALS).flat().length;
P('## Team totals against published benchmarks', '',
  `The data lists ${nDeals} deals worth ${big(grid)} a year across the grid, owner brands excluded.`, '',
  '| Team | Deals | Total | Reported or stated | Estimated |', '|---|---|---|---|---|',
  ...TEAMS.map(t => { const l = TEAM_DEALS[t.id]; const s = l.filter(d => !d.est).reduce((a, d) => a + d.value, 0); return `| ${TEAM_NAME[t.id]} | ${l.length} | ${money(totals[t.id])} | ${money(s)} | ${money(totals[t.id] - s)} |`; }), '',
  'Benchmarks:', '',
  `- SponsorUnited put 2025 team sponsorship at $2.54B across 382 deals and 358 brands, with Mercedes highest at $558M, technology worth $769M, financial services $456M and apparel $219M. ${link('https://www.sponsorunited.com/insights/formula-1-sponsorship-intelligence-report-2025-26')} and ${link('https://www.the-race.com/formula-1/f1-sponsorship-two-and-a-half-billion-2025-nfl-gap-slashed/')}`,
  `- 2025 team revenues as compiled by BlackBook Motorsport: Mercedes $835.3M (sponsorship and licensing above 415M pounds), Ferrari $926M (Sportico estimate), McLaren $776.1M, Red Bull $690.4M, Aston Martin $454.0M, Alpine $379.2M, Williams $321.8M, Racing Bulls $309.2M, Sauber $290M, Haas $259M. ${link('https://www.blackbookmotorsport.com/features/f1-team-financial-performance-mercedes-ferrari-red-bull-mclaren/')}`,
  `- Forbes team valuations and revenue estimates, 2025 and 2026. ${link('https://www.forbes.com/sites/brettknight/2025/11/20/formula-1s-most-valuable-teams-2025/')} and ${link('https://www.forbes.com/sites/brettknight/2026/11/20/most-valuable-formula-1-teams-2026-valuations-rev-up-in-new-era-of-profitability/')}`,
  `- 2025 prize money estimates. ${link('https://www.grandprix247.com/formula-1-news/how-does-formula-1-make-money-full-breakdown-of-revenue-at-the-highest-level-of-motorsport')}`,
  `- Title deal league table, March 2026. ${link('https://racingnews365.com/biggest-f1-team-sponsors-red-bull-top-mega-f1-rich-list-ahead-of-ferrari')}`, '',
  `Why the grid total here (${big(grid)}) is below the SponsorUnited figure: this file lists ${nDeals} of the larger deals and not every small supplier, it leaves out owner and parent-company money, and it counts cash-equivalent fees where SponsorUnited values the full media and rights package. The gap is widest at Mercedes, where the team's own accounts imply more sponsorship income than the listed deals add up to. Treat the Mercedes total as conservative.`, '');

// teams
P('## TEAM_DEALS', '');
for (const t of TEAMS) {
  const n = NOTES[t.id], list = TEAM_DEALS[t.id];
  P(`### ${TEAM_NAME[t.id]}`, '',
    `Roster: ${n.pages.map(link).join(' and ')}`, '',
    `${list.length} deals, ${money(totals[t.id])} a year excluding owner brands.`, '',
    '| Brand | Designation | Tier | Value | Term | Basis | Source |', '|---|---|---|---|---|---|---|');
  for (const d of list) {
    const b = brandById[d.brand];
    const val = d.owner ? 'owner funding' : money(d.value);
    const term = d.owner ? `${d.start} on` : `${d.start} to ${d.end}${d.termPublic ? ' (announced)' : ''}`;
    const basis = d.owner ? 'owner' : d.est ? 'est' : 'reported';
    P(`| ${b.name} | ${d.role.replace(/\|/g, '/')} | ${d.tier}${d.coTitle ? ' (shared)' : ''} | ${val} | ${term} | ${basis} | ${link(d.source)} |`);
  }
  const rep = list.filter(d => d.reported);
  if (rep.length) { P('', 'What was reported:', ''); for (const d of rep) P(`- ${brandById[d.brand].name}: ${d.reported}`); }
  P('', 'Announcements and reports used:', '');
  for (const [label, u] of n.used) P(`- ${label}: ${link(u)}`);
  P('');
}

P('## FUTURE_DEALS', '',
  'Deals already announced that begin after 2026. They are not active in the first season.', '',
  '| Team | Brand | Designation | Tier | Value | Term | Basis | Source |', '|---|---|---|---|---|---|---|---|');
for (const [t, list] of Object.entries(FUTURE_DEALS)) for (const d of list)
  P(`| ${TEAM_NAME[t]} | ${brandById[d.brand].name} | ${d.role} | ${d.tier} | ${money(d.value)} | ${d.start} to ${d.end}${d.termPublic ? ' (announced as at least three years)' : ''} | ${d.est ? 'est' : 'reported'} | ${link(d.source)} |`);
P('', '- Gucci: ' + FUTURE_DEALS.alpine[0].reported + ' ' + link('https://www.reuters.com/sports/gucci-will-partner-with-alpine-formula-one-team-starting-2027-gucci-says-2026-05-27/'),
  '- Rakuten: announced by Ferrari and Rakuten in September 2026 with no fee. The value is an estimate. ' + link('https://global.rakuten.com/corp/news/press/2026/0917_02.html'), '');

// series
P('## SERIES_PARTNERS', '',
  `The championship's own partners in 2026, from the official list ${link('https://www.formula1.com/en/information/formula-1-partners.2shz7bIVhGgS3ovP69N3Rs')} and the overview at ${link('https://rtrsports.com/en/blog/formula-1-sponsors-and-partners/')}. LVMH is a global partner through Louis Vuitton, Moet and Chandon and TAG Heuer.`, '',
  SERIES_PARTNERS.map(id => brandById[id].name).join(', ') + '.', '',
  'No fee is attached to any series partnership in the data.', '');

// brands
const inTeams = BRANDS.filter(b => brandTeams(b.id).length);
const seriesOnly = BRANDS.filter(b => b.inF1 === 'series' && !brandTeams(b.id).length);
const free = BRANDS.filter(b => b.inF1 === null);
P('## BRANDS', '',
  `${BRANDS.length} real brands: ${inTeams.length} with a team in 2026, ${seriesOnly.length} that are series partners only, and ${free.length} with no Formula 1 deal today.`, '',
  '- Names, ids and the list of candidate brands outside the sport start from `docs/brand-seed.md`. Seed ids are reused exactly. Six seed ids are not brands in this file because another id covers the same company: anthropic (claude), google and chrome (googlegemini), birraperoni (peroni), exxonmobil (mobil1 and mobil), hrc (honda).',
  '- `sector`, `cc` (country of headquarters) and `color` (main brand colour) are public facts taken from each company. Colours are approximations of the published brand colour and are only used for UI accents; logos come from fm_asset_curator.',
  '- `budget` (the most the brand would spend on motorsport in a year), `appetite` (0 to 100) and `tier` (1 global giant to 5 small) are estimates made here. Budget is anchored on what the brand pays in Formula 1 today, or on its largest known sports sponsorship if it is outside the sport. No brand publishes this figure. Read every budget as est.',
  '- `basis` is a one-line statement of the brand\'s real position: its current team, its history in the sport, or its biggest comparable sponsorship.',
  '- `auto: true` marks car makers that could also be engine partners. `engine` matches the engine ids in `js/data/paddock.js` (owned by fm_team_researcher).',
  '- `group` links brands of one company (for example mobil and mobil1, or bp and castrol) so that conflict checks treat them as one.',
  '- Perplexity is listed as a brand open to deals. Its logo is on Lewis Hamilton\'s helmet in reality. No value is attached to any real Perplexity agreement, and it holds no team deal in the data.', '',
  'Brands outside Formula 1 by sector:', '');
for (const s of SECTORS) {
  const l = free.filter(b => b.sector === s.id);
  if (l.length) P(`- ${s.name}: ${l.map(b => b.name).join(', ')}.`);
}
P('');

// update 5
{
  const row = (id) => { const b = brandById[id], x = U5_SOURCES[id]; return `| ${b.name} | ${sectorName[b.sector]} | ${b.cc.toUpperCase()} | ${x.owner} | ${b.tier} | ${money(b.budget)} | ${b.appetite} | ${b.basis} |`; };
  const sectorName = Object.fromEntries(SECTORS.map(s => [s.id, s.name]));
  const named = U5_NAMED.filter(id => brandById[id]), extra = U5_EXTRA.filter(id => brandById[id]);
  for (const id of [...named, ...extra]) if (!U5_SOURCES[id]) throw new Error('no update 5 source notes for ' + id);
  const head = ['| Brand | Sector | HQ | Owner | Tier | Budget | Appetite | Basis text in the game |', '|---|---|---|---|---|---|---|---|'];
  const notes = (ids, T) => ids.flatMap(id => { const x = T[id]; return [`- **${brandById[id].name}** (\`${id}\`). ${x.facts} ${x.est} Sources: ${x.src.map(([l, u]) => `${l} ${link(u)}`).join('; ')}`]; });
  P('## Update 5 brands (28 November 2026)', '',
    `The user asked for more brands of a certain kind and named eleven. This update adds those eleven and ${extra.length} more of the same kind: premium watches, luxury and fashion houses, performance footwear, defence technology, cybersecurity, fintech and spend management, payments and private banks.`, '',
    '- None of these brands holds a Formula 1 team deal in reality, and none is placed in any team\'s 2026 portfolio. Each is a prospect the player can approach.',
    '- `budget` and `appetite` are estimates made here, as for every brand. No budget is a reported figure. Appetite sits between 50 and 80: high enough that the brand will talk, below the brands already in the sport.',
    '- Where a brand has no sports sponsorship on record, the basis text in the game says so. That applies to Patek Philippe (which states it does not sponsor), Theory, Vacheron Constantin, Saint Laurent, ASICS in motorsport, Helsing and Pictet. Valarian has one sponsorship on record.',
    '- Ownership lines are general public record and are not linked one by one.',
    '- An extra ships only with a clean official logo from fm_asset_curator. The eleven named brands ship in any case. One extra was dropped for that reason: Moncler, for which no clean official logo file could be sourced.', '',
    '### Named by the user', '', ...head, ...named.map(row), '', ...notes(named, U5_SOURCES), '',
    '### More of the same kind', '', ...head, ...extra.map(row), '', ...notes(extra, U5_SOURCES), '',
    '### Rows that changed', '', ...notes(Object.keys(U5_CHANGED), U5_CHANGED), '',
    '### J.P. Morgan and Chase', '',
    'They are two brands of one company, JPMorganChase, and both sit in sector banking with `group: \'jpmorganchase\'`. Banking is an exclusive sector, but the rule skips brands of the same group, so one team can hold both at the same time. J.P. Morgan stands for the private bank and the investment bank, Chase for the consumer bank and its cards. Neither has a team deal in reality.', '',
    '### Kering and Gucci', '',
    'Kering, Gucci, Saint Laurent and Maui Jim share `group: \'kering\'`. The real Gucci title deal with Alpine from 2027 is unchanged. Because the group is shared, Kering can sit beside Gucci at Alpine; because contracts are held per brand, Kering the group brand is still free to talk to any other team.', '',
    '### New sector: defence and security technology', '',
    `Sector \`defence\` holds Anduril, Valarian, Helsing, Shield and BAE Systems. It is not exclusive and carries no market restriction: no race on the calendar limits defence advertising the way tobacco, alcohol or betting are limited. The risk is reputational, not regulatory. Borussia Dortmund ended its Rheinmetall sponsorship in 2026 after pressure from its supporters ${link(DEFENCE_NOTE[0][1])}. The game does not model that.`, '');
}

// update 16
{
  const U16 = [
    ['oracle', 130, 'Reported at $110M a year after the February 2026 extension (RacingNews365, March 2026). The 2022 deal was reported at $300M over five years by Reuters and at about $100M a year by the Associated Press. The old ceiling left 18 percent over the reported fee.', [['RacingNews365', 'https://racingnews365.com/biggest-f1-team-sponsors-red-bull-top-mega-f1-rich-list-ahead-of-ferrari'], ['Reuters, February 2026', 'https://www.reuters.com/sports/formula1/driven-by-data-oracle-red-bull-extend-f1-title-partnership-2026-02-26/']]],
    ['hp', 110, 'Reported at $100M a year (RacingNews365) and at about $90M (Will Buxton via PlanetF1, 2024). The old ceiling left 10 percent over the reported fee.', [['RacingNews365', 'https://racingnews365.com/biggest-f1-team-sponsors-red-bull-top-mega-f1-rich-list-ahead-of-ferrari'], ['CO Consulting summary of the reports', 'https://christopholivierconsulting.com/f1-sponsorship-cost/']]],
    ['petronas', 90, 'Reported at $80M a year (RacingNews365, 2026), up from $75M (Front Office Sports, 2022). The old ceiling left 12 percent over the reported fee.', [['RacingNews365', 'https://racingnews365.com/biggest-f1-team-sponsors-red-bull-top-mega-f1-rich-list-ahead-of-ferrari'], ['CO Consulting summary of the reports', 'https://christopholivierconsulting.com/f1-sponsorship-cost/']]],
    ['gucci', 60, 'The Alpine title deal from 2027 is reported at $50M to $60M a year plus bonuses (The Race, May 2026). The old ceiling sat at the top of the base range and left no room for the bonuses.', [['Reuters on the announcement, May 2026 (the fee range is the report by The Race carried in FUTURE_DEALS above)', 'https://www.reuters.com/sports/gucci-will-partner-with-alpine-formula-one-team-starting-2027-gucci-says-2026-05-27/']]],
  ];
  for (const [id] of U16) if (!brandById[id]) throw new Error('update 16 brand missing ' + id);
  const U16_OLD = JSON.parse(fs.readFileSync(new URL('./fm_sponsor_researcher-u16-ceilings.json', import.meta.url), 'utf8'));
  const U16_EST = [
    ['Technology', `The largest and fastest growing category: $769M of team sponsorship in 2025, up 40.8 percent (SponsorUnited estimate) ${link('https://www.the-race.com/formula-1/f1-sponsorship-two-and-a-half-billion-2025-nfl-gap-slashed/')}. Peers: Oracle $110M and HP $100M as title partners, Microsoft about $60M as a principal partner.`,
      ['googlegemini', 'aws', 'amazon', 'nvidia', 'openai', 'lenovo', 'salesforce', 'ibm', 'dell', 'cisco', 'sap', 'qualcomm', 'intel', 'amd']],
    ['Financial services', 'The second category: $456M in 2025 (SponsorUnited estimate, same report). Peers: Mastercard $90M to $100M and Revolut $75M as title partners.',
      ['americanexpress', 'jpmorgan', 'chase', 'santander', 'hsbc', 'barclays', 'citi', 'ubs', 'paypal', 'standardchartered']],
    ['Energy, state companies and telecoms', 'Peers: PETRONAS $80M and Aramco $75M as title partners, Shell $40M as a principal partner.',
      ['shell', 'adnoc', 'bp', 'totalenergies', 'maaden', 'stc', 'eand']],
    ['Consumer, luxury, travel and services', `Peers: LVMH is reported at about $100M a year for ten years as a global partner of the series ${link('https://www.reuters.com/business/lvmh-strikes-sponsorship-deal-with-formula-1-2024-10-02/')}, and Gucci at $50M to $60M a year plus bonuses as a title partner from 2027.`,
      ['louisvuitton', 'kering', 'emirates', 'qatarairways', 'cocacola', 'heineken', 'adidas', 'cognizant']],
  ];
  if (U16_EST.flatMap(x => x[2]).length !== Object.keys(U16_OLD).length) throw new Error('update 16 list length');
  P('## Update 16: budget ceilings against the market (29 November 2026)', '',
    'The user asked for partner money to track the real market. The 2026 fees in `TEAM_DEALS` were checked against the reported figures again and none changed. Four budget ceilings changed on sourced grounds, because each sat too close to the fee the brand is reported to pay today; a further 39 were raised as estimates and are listed after them. The rule applied: the ceiling of a title incumbent is at least 1.35 times its reported fee, which leaves room for one renewal on better terms. Every ceiling is still an estimate made here.', '',
    '| Brand | Old budget | New budget | Reported fee in the data |', '|---|---|---|---|',
    ...U16.map(([id, old]) => { const b = brandById[id]; const d = Object.values(TEAM_DEALS).flat().find(x => x.brand === id) || Object.values(FUTURE_DEALS || {}).flat().find(x => x.brand === id); return `| ${b.name} | ${money(old * 1e6)} | ${money(b.budget)} | ${d ? money(d.value) : 'none'} |`; }), '',
    ...U16.map(([id, , why, src]) => `- **${brandById[id].name}** (\`${id}\`). ${why} Sources: ${src.map(([l, u]) => `${l} ${link(u)}`).join('; ')}`), '',
    '### Ceilings raised as estimates', '',
    'The lead then asked for 39 more ceilings to be raised. None of these is a reported figure. Each new ceiling is an estimate made here, and so is each old one. The test used: a large company that is already in the sport, or is the direct peer of one that is, had a ceiling below what a smaller peer is reported to pay for a title today. The peer fees are the reported figures in the tables above. Fees in `TEAM_DEALS` did not change, and no team total was rescaled.', '',
    ...U16_EST.flatMap(([title, peers, ids]) => [`**${title}.** ${peers}`, '', '| Brand | Old budget | New budget | Pays a team today | Kind |', '|---|---|---|---|---|',
      ...ids.map(id => { const b = brandById[id], o = U16_OLD[id]; if (!b || !o || b.budget !== o[1] * 1e6) throw new Error('update 16 ceiling out of step: ' + id); const pay = Object.values(TEAM_DEALS).flat().filter(x => x.brand === id).reduce((n, x) => n + x.value, 0); return `| ${b.name} | ${money(o[0] * 1e6)} | ${money(b.budget)} | ${pay ? money(pay) : 'no team deal'} | Estimate |`; }), '']),
    'Market growth, used by the commercial model and not stored in this file:', '',
    `- Team sponsorship income: $2.04B in 2024 and $2.54B in 2025, up 22.1 percent, on 382 deals against 340 (SponsorUnited estimates). The average deal rose about 11 percent, from $6.0M to $6.6M; the rest of the growth is more deals. ${link('https://www.sponsorunited.com/insights/formula-1-sponsorship-intelligence-report-2025-26')} ${link('https://www.sportico.com/business/sponsorship/2025/f1-team-sponsor-deals-nfl-report-1234854316/')}`,
    `- Series plus teams: forecast above $3B in 2026, up 15 percent on 2025 and 66 percent on 2022, which is about 13.5 percent a year (Ampere Analysis). ${link('https://www.ampereanalysis.com/insight/f1-sponsorship-to-exceed-3bn-in-2026-as-ai-players-sign-eight-deals-in-six-months')} ${link('https://www.blackbookmotorsport.com/news/f1-sponsorship-spend-revenue-ampere-analysis-february-2026')}`,
    `- The series itself, from Liberty Media filings: about $435M in 2022 and $840M in 2025, about 24.5 percent a year. ${link('https://christopholivierconsulting.com/f1-sponsorship-cost/')}`,
    '- Working estimate for the fee on a like-for-like position: 8 to 10 percent a year. This is an estimate made here from the figures above, not a published index.', '');
}

P('## SECTORS', '',
  'Sector ids are a working taxonomy made for the game, modelled on the category rights teams sell (official bank, official crypto exchange, official timepiece and so on). `exclusive: true` means a team can hold only one brand of that sector at principal level or above, which mirrors normal category exclusivity. `restricted: true` marks categories with advertising limits at some races (beer, spirits, nicotine, betting).', '',
  '| Id | Name | Exclusive | Restricted | Brands |', '|---|---|---|---|---|',
  ...SECTORS.map(s => `| ${s.id} | ${s.name} | ${s.exclusive ? 'yes' : 'no'} | ${s.restricted ? 'yes' : 'no'} | ${BRANDS.filter(b => b.sector === s.id).length} |`), '',
  'The SponsorUnited report above is the reference for which categories carry the most money (technology, financial services, apparel).', '');

P('## Known gaps', '',
  '- No fee in this file is confirmed by a team or a brand. The figures marked reported are press reports.',
  '- End years are public for only a handful of deals: Visa at both Red Bull teams (2030), Aramco at Aston Martin (2028), Nexo at Audi (2029). Mastercard at McLaren runs past 2030 in reality and is capped at 2030 here.',
  '- Cadillac has published no fee and no term for any partner. One small deal is set to end in 2026 so that the team has a renewal in the first winter.',
  '- Rosters are the 2026 season rosters as checked in November 2026. Small regional and race-by-race partners are left out. JigSpace at Audi is one known omission.',
  '- Pirelli is the sole tyre supplier to the series and is not listed as a team deal.',
  '- bp and Castrol at Audi are one group agreement in reality; the data splits it into two deals so that each logo has its own placement.',
  '- Aston Martin team kit is made by PUMA; BOSS is the fashion partner.',
  '- The reported move of adidas to Red Bull from 2027 is unconfirmed and is not in the data.', '');

let text = out.join('\n');
if (/[\u2014\u2013]/.test(text)) throw new Error('dash in doc');
fs.writeFileSync('docs/SOURCES-sponsors.md', text);
console.log('wrote', text.length, 'chars,', out.length, 'lines');
