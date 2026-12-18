// About and sources (fm_shell_builder): what is real, what is estimated, what the game makes up as it goes, and who made the assets.
import { h, ui, registerScreen, TEAMS, DRIVERS, driverInfo } from '../kit.js';
import { PHOTO_CREDITS } from '../credits-data.js';
import { roundNotes } from '../parts.js';

let tab = 'real';
const link = (label, href) => h('a.ext', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
const list = (items) => h('ul.about-list', items.map((x) => h('li', x)));
const block = (title, items) => h('div.about-block', h('h3.section-title', title), list(items));

function real() {
  return h('div.about-cols',
    block('Teams and people', [
      `The ${TEAMS.length} teams of the 2026 season with their real names, bases, owners, chassis and power units.`,
      `The ${TEAMS.length * 2} race drivers of 2026 with their numbers and nationalities. Career totals (starts, wins, podiums, poles, titles) are the real figures to the end of 2025. The career starts on 16 February 2026 and everything after that is yours to decide.`,
      'Chief executives, team principals, technical directors, race engineers and other senior staff are the people in those jobs in 2026.',
      'Reserve drivers and the junior field come from the 2026 Formula 2, Formula 3 and academy rosters.',
    ]),
    block('Rules and calendar', [
      'The 2026 calendar, circuit layouts and race distances.',
      ...roundNotes().map((r) => `Round ${r.round} is the ${r.name}, as it was in 2026. ${r.note}`),
      'The cost cap ($215M for 2026), what counts toward it, and the sliding scale of wind tunnel and CFD time by championship position, as published by the FIA.',
      'Points, sprint weekends, tyre rules and the customer power unit price cap.',
    ]),
    block('Partners and logos', [
      'Every sponsor on every car in 2026, in the place it sits on the real car, read from race photographs.',
      'Every brand you can sign is a real company. Logos are the real artwork from the brand owner or Wikimedia Commons. None was redrawn.',
      'Team logos are the official 2026 marks.',
    ]),
    block('Race strategy', [
      'Tyre compounds, stop windows, pit lane time loss and Safety Car likelihood come from Pirelli previews and race reports for each circuit.',
      'Rain chances follow the usual climate of each venue in its race month.',
    ]));
}
function estimated() {
  return h('div.stack',
    ui.note('Every dollar figure in the game is an estimate unless a regulation publishes it. Team budgets, sponsor fees, salaries, prize money and facility costs are private in Formula 1; ours are built from press reports and scaled to fit published totals.', 'info'),
    h('div.about-cols',
      block('Estimated from public reporting', [
        'Sponsorship values and contract end dates. A handful of fees have been reported by named publications; the rest are our estimates by tier and placement.',
        'Team budgets, owner funding and starting cash.',
        'Prize money by position. The Concorde Agreement is confidential.',
        'Driver and staff salaries and contract lengths where the team has not announced them.',
        'Facility levels and upgrade costs, based on what each team has said about its factory, wind tunnel and simulator.',
      ]),
      block('Our own ratings', [
        'Driver and staff ratings, potential and wet weather skill are our judgement from results and qualifying records.',
        'Car performance at the start of the career follows the 2026 qualifying gaps between teams.',
        'Power unit strength by maker follows the first FIA performance review of 2026.',
      ]),
      block('Made up by the simulation', [
        'Everything after 16 February 2026: results, development, transfers, sponsor decisions, board verdicts and the weather on the day.',
        'Sponsor offers and what a brand asks for. A real brand in the game has not agreed to anything.',
        'Young drivers who appear in later seasons once the real junior field has graduated.',
      ])));
}
function credits() {
  const photos = PHOTO_CREDITS.map(([id, author, lic, src]) => ({ id, name: driverInfo(id).name || id, author, lic, src }));
  return h('div.stack',
    h('div.about-cols',
      block('Logos and flags', [
        ['Team logos: the official 2026 marks served by Formula 1. Owners: the teams and Formula One Licensing B.V.'],
        ['Sponsor and series marks: brand owners and ', link('Wikimedia Commons', 'https://commons.wikimedia.org/'), '. Trademarks of their owners.'],
        ['Flags: ', link('lipis/flag-icons', 'https://github.com/lipis/flag-icons'), ', MIT licence.'],
        ['Perplexity logos: the ', link('Perplexity brand hub', 'https://www.perplexity.ai/hub/brand'), '.'],
      ]),
      block('Images and sound', [
        'Factory, headquarters and facility images were generated for this game. They do not show a real building.',
        ['Music: "Black Vortex", "Inspired" and "Take a Chance" by Kevin MacLeod (', link('incompetech.com', 'https://incompetech.com/'), '), ', link('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'), '.'],
        ['Sound effects: recordings from ', link('Freesound', 'https://freesound.org/'), ' and interface sounds by ', link('Kenney', 'https://kenney.nl/'), ', all under CC0.'],
      ]),
      block('Software and type', [
        [link('Three.js', 'https://threejs.org/'), ' 0.160, MIT licence.'],
        ['Icons: ', link('Lucide', 'https://lucide.dev/'), ', ISC licence.'],
        ['Type: Saira Condensed and Titillium Web, SIL Open Font Licence, from ', link('Google Fonts', 'https://fonts.google.com/'), '.'],
      ]),
      block('Data', [
        ['Regulations: ', link('FIA', 'https://www.fia.com/regulation/category/110'), '. Teams, drivers and calendar: ', link('formula1.com', 'https://www.formula1.com/'), '.'],
        ['Strategy: ', link('Pirelli', 'https://press.pirelli.com/'), ' previews and race reports.'],
        ['Results and records before 2026: ', link('Wikipedia', 'https://en.wikipedia.org/wiki/Formula_One'), ' race pages.'],
        'The full source list for every table ships with the game in the docs folder.',
      ])),
    ui.card({ title: 'Driver photographs', sub: 'Wikimedia Commons, cropped to 4:5. CC BY-SA images remain under the same licence.', pad: false },
      ui.table({ dense: true, maxHeight: 360, rows: photos, columns: [
        { key: 'name', label: 'Driver', render: (r) => r.name },
        { key: 'author', label: 'Photographer' },
        { key: 'lic', label: 'Licence', hide: 'sm' },
        { key: 'src', label: 'Source', render: (r) => link('Commons', r.src) },
      ] })));
}

registerScreen({
  id: 'about', title: 'About and sources', group: 'team', order: 10, icon: 'info',
  render(root, ctx) {
    const { state: st } = ctx;
    if (ctx.params && ctx.params.tab) tab = ctx.params.tab;
    root.append(ui.page({ title: 'About and sources', sub: 'A Formula 1 team management game set in the real 2026 season.', back: st ? null : { label: 'Title', onClick: () => ctx.nav('title') } },
      h('div.about-hero', ui.photo({ src: './assets/img/facilities/hq.jpg', ratio: '4 / 1', alt: '' }),
        h('div.about-hero-in', h('b', 'F1 Manager 26'), h('span', 'You run the team. The grid, the rules and the partners are the real ones. What happens next is up to you.'))),
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [
        { id: 'real', label: 'What is real', render: real },
        { id: 'est', label: 'What is estimated', render: estimated },
        { id: 'credits', label: 'Credits', render: credits },
      ] }),
      h('p.about-legal', 'Unofficial fan project. Not associated with Formula 1, the FIA, any team, driver or sponsor. Team, driver, sponsor and series names and logos are trademarks of their owners and are used for identification only.')));
    if (!st) ctx.showroom.show({ teamId: 'ferrari', view: 'car' });
  },
});
