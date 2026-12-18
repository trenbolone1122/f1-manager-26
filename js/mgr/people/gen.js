// People department: newcomers for long careers (fm_people_dept). Pure logic.
// The real juniors and staff from world.js come first. When a year's intake of real people runs short, the game adds
// generated newcomers so that a 25-season career never runs out of talent. Generated people carry gen: true, their names
// are built from common first names and surnames of their country, and any combination that matches a real driver or
// staff member in the data files (or a well-known racing name) is thrown away.
import { DRIVERS, JUNIORS, STAFF, S, STREAM, clamp, r1 } from './base.js';

// [country code, weight, first names, surnames]. Surnames of well-known racing families are left out on purpose.
const POOL = [
  ['gb', 14, 'Oliver Harry Thomas Callum Freddie Archie Ethan Joshua Reece Toby Elliot Finley Rory Kieran', 'Whitfield Ashworth Hartley Pemberton Lockwood Fairbairn Holloway Marlow Kendrick Thackeray Draycott Redfern Calloway Winslow Radford Hales'],
  ['it', 9, 'Matteo Lorenzo Riccardo Tommaso Edoardo Davide Niccolo Alessio Simone Filippo Pietro Jacopo Samuele Giulio', 'Bellandi Coletti Martinelli Ferraresi Montanari Guidotti Salvadori Benedetti Carbonari Pellegrini Zanetti Fontanesi Morandi Castellani Lombardi Valentini'],
  ['fr', 9, 'Hugo Mathis Clement Baptiste Maxime Antoine Lucas Theo Romain Julien Adrien Quentin Nathan Bastien', 'Marchand Delacroix Fontaine Lemoine Barbier Chevalier Rousselot Devereux Mercier Lacombe Perrault Vasseron Giraudet Blanchard Tessier Aubert'],
  ['de', 7, 'Jonas Lukas Finn Moritz Niklas Jannik Felix Paul Tim Leon Julian Erik Fabian Malte', 'Brandt Hoffmeister Lindner Kessler Albrecht Reinhardt Vogel Schreiber Lorenz Baumann Kruger Seidel Engelhardt Wenzel Ackermann Thiele'],
  ['br', 7, 'Thiago Rafael Caio Enzo Gustavo Murilo Henrique Vitor Lucas Bruno Davi Leonardo Matheus Arthur', 'Carvalho Monteiro Azevedo Figueiredo Teixeira Cardoso Nogueira Bragança Siqueira Vasconcelos Pacheco Rezende Tavares Medeiros Queiroz Bastos'],
  ['us', 7, 'Tyler Mason Carter Hunter Logan Cole Brandon Jackson Wyatt Chase Dylan Connor Blake Austin', 'Whitaker Callahan Brennan Holbrook Maddox Prescott Langford Sheridan Garrison Thornton Mercer Hayward Kendall Ramsey Beckett Stanton'],
  ['es', 6, 'Alvaro Pablo Sergio Hugo Daniel Adrian Mario Javier Diego Ruben Ivan Marcos Iker Gonzalo', 'Navarro Cabrera Vidal Aguirre Castillo Ibarra Montero Paredes Calderon Salcedo Bermejo Carrasco Requena Villalba Ortuno Espinosa'],
  ['jp', 6, 'Haruto Sota Riku Kaito Yuto Ren Takumi Daiki Shun Kenta Hayato Ryota Kazuki Sho', 'Kobori Nishimoto Hasegawa Fujimori Okabe Takeda Shimizu Morikawa Uchida Noguchi Kanzaki Aoyama Sugimoto Hirano Matsuda Onishi'],
  ['nl', 5, 'Daan Sem Luuk Thijs Jesse Ruben Bram Niels Stijn Lars Koen Jelle Tim Sven', 'Hendriksen Brouwer Vermeer Dekker Smeets Hoekstra Kuipers Verbeek Postma Jacobs Bosman Willems Maas Peeters Gerritsen Mulder'],
  ['au', 4, 'Lachlan Cooper Riley Mitchell Jayden Flynn Angus Hamish Declan Zane Bailey Harrison Kai Nate', 'Hargreaves Callaghan Sutherland Dunstan Fitzroy Marsden Tindall Whitlam Corrigan Blackwood Lindsay Maitland Pascoe Rowland Stirling Gallagher'],
  ['mx', 3, 'Santiago Emilio Mateo Diego Andres Rodrigo Leonardo Patricio Sebastian Ricardo Fernando Mauricio', 'Villarreal Zamora Arriaga Cisneros Benitez Quintero Olvera Solis Trejo Escobedo Mendiola Barrera Lozano Carrillo'],
  ['ar', 3, 'Tomas Joaquin Facundo Bautista Lautaro Agustin Ignacio Nicolas Valentin Santino Ramiro Gonzalo', 'Ferreyra Maldonado Cabral Quiroga Arrieta Peralta Bustos Vallejo Ledesma Cordero Ponce Acosta Medina Roldan'],
  ['ca', 3, 'Liam Noah Owen Nathan Tristan Gabriel Samuel Felix Xavier Alexis Ryan Cole', 'Tremblay Gagnon Fraser Lachance Beaulieu Macleod Pelletier Sinclair Bouchard Desrosiers Lavoie Chartrand Fortier Mackay'],
  ['cn', 3, 'Haoran Zihan Yichen Junjie Mingyu Tianyu Weijie Jiahao Zeyu Bowen Yuhang Chenxi', 'Liang Zheng Shao Gong Pan Xiong Qian Kong Duan Cui Meng Yuan Hou Lei'],
  ['fi', 3, 'Eetu Aleksi Niko Juho Ville Lauri Joonas Elias Onni Veeti Roope Miro', 'Lehtonen Korhonen Nieminen Heikkinen Laaksonen Rantanen Karjalainen Toivonen Saarinen Koskinen Ahonen Jokinen Peltonen Lindholm'],
  ['se', 2, 'Elias Oscar Hugo Axel Viktor Isak Melvin Ludvig Albin Edvin Nils Arvid', 'Lindqvist Bergstrom Sandberg Holmgren Nordin Ekstrom Sjoberg Hedlund Akesson Wallin Engstrom Lundgren Dahlberg Sundqvist'],
  ['dk', 2, 'Mikkel Rasmus Emil Mads Jonas Oliver Tobias Magnus Malthe Anton Sebastian Noah', 'Skovgaard Thomsen Kjeldsen Mortensen Ravn Lauridsen Bundgaard Krogh Overgaard Holst Bruun Damgaard Vestergaard Friis'],
  ['pl', 2, 'Jakub Kacper Mateusz Szymon Filip Bartosz Wojciech Igor Dawid Marcel Oskar Antoni', 'Wisniewski Kowalczyk Zielinski Kaczmarek Piotrowski Grabowski Pawlak Michalski Nowicki Adamczyk Sikora Walczak Baran Rutkowski'],
  ['be', 2, 'Louis Arthur Jules Victor Noah Lucas Mathis Senne Lars Wout Thibault Robin', 'Claes Peeters Maes Willems Goossens Wouters Hermans Lemmens Dubois Lambert Renard Michiels Aerts Pauwels'],
  ['ch', 2, 'Noah Luca Leon Nico Jan Fabio Livio Elia Simon Joel Marco Robin', 'Brunner Gerber Baumgartner Steiner Keller Frei Zimmermann Schmid Graf Wyss Roth Hofer Ammann Sutter'],
  ['at', 2, 'Lukas Tobias Jakob David Elias Florian Maximilian Paul Simon Fabian Julian Matthias', 'Gruber Pichler Steiner Moser Hofer Leitner Eder Fuchs Aigner Reiter Brandstatter Haas Egger Lang'],
  ['in', 2, 'Arjun Rohan Aarav Kabir Vihaan Ishaan Aditya Dhruv Reyansh Karan Yash Nikhil', 'Mehra Bhatia Kulkarni Deshmukh Rao Saxena Chopra Malhotra Sethi Nair Bose Kapadia Reddy Joshi'],
  ['kr', 1, 'Minjun Seojun Dohyun Jiho Hajun Yejun Junseo Siwoo Jihoon Hyunwoo', 'Kwon Hwang Ahn Song Yoo Hong Jeon Ko Moon Yang Son Bae Baek Heo'],
  ['pt', 1, 'Tiago Diogo Goncalo Rodrigo Afonso Duarte Martim Salvador Vasco Miguel', 'Figueira Marques Antunes Cordeiro Simoes Pinheiro Esteves Valente Matias Barros Neves Paiva Moreira Brandao'],
  ['nz', 1, 'Liam Hunter Cooper Blake Mason Jordan Caleb Ryder Luca Beau', 'Whitcombe Harcourt Tapsell Rutherford McAllister Fairweather Dalziel Kingsley Aldridge Paterson Lockhart Gillespie'],
  ['ie', 1, 'Conor Cian Oisin Darragh Fionn Sean Rian Eoin Tadhg Cillian', 'Brennan Gallagher Kavanagh Hennessy Mulcahy Rafferty Donnelly Flanagan Tierney Costello Lyons Maguire'],
  ['th', 1, 'Krit Nattapong Thanakorn Pongsakorn Chayanon Phuwin Anucha Kittipat', 'Srisawat Wongsakul Chaiyaporn Thongchai Rattanakorn Suwannarat Boonmee Phromma'],
  ['ae', 1, 'Rashid Hamdan Khalifa Saif Mansour Zayed Sultan Omar', 'Al Mansoori Al Suwaidi Al Hammadi Al Marri Al Shamsi Al Ketbi Al Nuaimi Al Zaabi'],
  ['co', 1, 'Juan Camilo Santiago Samuel Nicolas Esteban Mateo Felipe', 'Restrepo Cardenas Ospina Londono Arango Velasquez Giraldo Zuluaga Bedoya Marin'],
].map(([cc, w, f, l]) => ({ cc, w, first: f.split(' '), last: cc === 'ae' ? l.match(/Al \w+/g) : l.split(' ') }));

// Names that must never be generated: everyone in the data files, plus surnames with a racing history that a common-name pool could hit.
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const REAL = new Set();
for (const d of DRIVERS) REAL.add(norm(`${d.first} ${d.last}`));
for (const j of JUNIORS) REAL.add(norm(`${j.first} ${j.last}`));
for (const s of STAFF) REAL.add(norm(s.name));
const REAL_SURNAMES = new Set([...DRIVERS.map((d) => norm(d.last)), ...JUNIORS.map((j) => norm(j.last)), ...STAFF.map((s) => norm(String(s.name).split(' ').slice(-1)[0])),
  'schumacher', 'senna', 'prost', 'lauda', 'hunt', 'mansell', 'hill', 'button', 'rosberg', 'vettel', 'raikkonen', 'hakkinen', 'webber', 'ricciardo', 'massa', 'barrichello', 'piquet', 'fittipaldi',
  'villeneuve', 'montoya', 'kubica', 'magnussen', 'grosjean', 'kvyat', 'ericsson', 'vandoorne', 'de vries', 'schumacher', 'zhou', 'sargeant', 'latifi', 'mazepin', 'giovinazzi', 'wolff', 'horner', 'brawn',
  'newey', 'todt', 'dennis', 'williams', 'haas', 'andretti', 'penske', 'ganassi', 'brundle', 'coulthard', 'herbert', 'irvine', 'alesi', 'berger', 'trulli', 'fisichella', 'heidfeld', 'glock', 'sutil', 'kovalainen',
  'petrov', 'maldonado', 'bianchi', 'gutierrez', 'nasr', 'wehrlein', 'palmer', 'hartley', 'sirotkin', 'aitken', 'fittipaldi', 'doohan', 'drugovich', 'pourchaire', 'vesti', 'martins', 'hadjar', 'steiner', 'lambert']);

function usedNames(state) {
  const u = new Set();
  for (const d of Object.values(state.drivers || {})) u.add(norm(`${d.first} ${d.last}`));
  for (const s of Object.values(state.staff || {})) u.add(norm(s.name));
  return u;
}
function pickCountry(state) {
  let total = 0; for (const p of POOL) total += p.w;
  let x = S.rand(state, STREAM) * total;
  for (const p of POOL) { x -= p.w; if (x < 0) return p; }
  return POOL[0];
}
export function makeName(state) {
  const used = usedNames(state);
  for (let i = 0; i < 60; i++) {
    const p = pickCountry(state);
    const last = p.last[Math.floor(S.rand(state, STREAM) * p.last.length)], first = p.first[Math.floor(S.rand(state, STREAM) * p.first.length)];
    const full = norm(`${first} ${last}`);
    if (REAL_SURNAMES.has(norm(last)) || REAL.has(full) || used.has(full)) continue;
    // one surname per career, so two generated drivers never share a three-letter code source
    let clash = false; for (const d of Object.values(state.drivers || {})) if (d.gen && norm(d.last) === norm(last)) { clash = true; break; }
    if (clash) continue;
    return { first, last, cc: p.cc };
  }
  const p = POOL[0];
  return { first: p.first[0], last: `${p.last[0]} ${Object.keys(state.drivers || {}).length}`, cc: p.cc };
}

const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const bornIn = (state, years) => `${state.season - years}-${String(1 + Math.floor(S.rand(state, STREAM) * 12)).padStart(2, '0')}-${String(1 + Math.floor(S.rand(state, STREAM) * 28)).padStart(2, '0')}`;

// A new junior entering the ladder at 16 to 18. Potential is drawn so that a generation holds a few future race winners and now and then a great one.
export function makeJunior(state, { star = false, ready = false, entry = null } = {}) {
  const n = makeName(state);
  const years = ready ? 20 + Math.floor(S.rand(state, STREAM) * 3) : entry === 'F4' ? 15 + Math.floor(S.rand(state, STREAM) * 2) : entry ? 17 + Math.floor(S.rand(state, STREAM) * 2) : 16 + Math.floor(S.rand(state, STREAM) * 3);
  const u = S.rand(state, STREAM);
  let potential = star ? 91 + Math.floor(S.rand(state, STREAM) * 7) : u < 0.5 ? 70 + Math.floor(S.rand(state, STREAM) * 9) : u < 0.85 ? 79 + Math.floor(S.rand(state, STREAM) * 7) : u < 0.97 ? 86 + Math.floor(S.rand(state, STREAM) * 6) : 92 + Math.floor(S.rand(state, STREAM) * 6);
  const start = ready ? 72 + S.rand(state, STREAM) * 5 : clamp(50 + (years - 16) * 3 + (potential - 78) * 0.25 + S.randGauss(state, STREAM, 0, 2), 42, 68);
  if (ready) potential = Math.max(potential, Math.round(start) + 3);
  const sub = () => r1(clamp(start + S.randGauss(state, STREAM, 0, 1.6), 40, 95));
  let id = `g-${slug(n.last)}-${slug(n.first)}`; while (state.drivers[id]) id += 'x';
  const series = ready ? 'F2' : entry || (years >= 18 && S.rand(state, STREAM) < 0.5 ? 'F3' : 'FRECA');
  const rating = { overall: r1(start), pace: sub(), racecraft: sub(), consistency: sub(), tyre: sub() };
  rating.wet = r1(clamp(0.5 * rating.racecraft + 0.3 * rating.consistency + 0.2 * rating.pace + S.randGauss(state, STREAM, 0, 2.5), 40, 97));
  const d = { id, first: n.first, last: n.last, code: '', num: null, cc: n.cc, born: bornIn(state, years), team: null, role: 'free', rating, potential, morale: 62, contract: null, next: null,
    stats: { titles: 0, wins: 0, podiums: 0, poles: 0, starts: 0 }, series, seriesTeam: null, yrs: 0, sl: !!ready, slp: ready ? [0, 20, 22] : [0, 0, 0], res: [], rookie: true, gen: true };
  state.drivers[id] = d;
  return d;
}

// Role skills, as in world.js STAFF.
export const SKILLS = { td: ['design', 'reliability', 'leadership'], aero: ['downforce', 'efficiency', 'correlation'], re: ['setup', 'feedback', 'communication'], sd: ['pitStops', 'operations', 'regulations'], tp: ['leadership', 'commercial', 'politics'], ceo: ['leadership', 'commercial', 'politics'] };
const SALARY = { td: [1.2e6, 8e6], aero: [0.6e6, 3e6], re: [0.25e6, 0.9e6], sd: [0.4e6, 1.6e6], tp: [1.5e6, 10e6], ceo: [1.5e6, 10e6] };
export function staffSalary(role, overall) {
  const [lo, hi] = SALARY[role] || SALARY.re;
  const t = clamp((overall - 62) / 34, 0, 1);
  return Math.round((lo + (hi - lo) * t * t) / 25e3) * 25e3;
}
export function makeStaff(state, role, { level } = {}) {
  const n = makeName(state);
  const ov = level == null ? clamp(Math.round(S.randGauss(state, STREAM, 73, 6)), 62, 90) : level;
  const rating = { overall: ov };
  for (const k of SKILLS[role] || []) rating[k] = clamp(Math.round(ov + S.randGauss(state, STREAM, 0, 3)), 50, 97);
  let id = `gs-${slug(n.last)}-${slug(n.first)}`; while (state.staff[id]) id += 'x';
  const years = role === 're' ? 30 + Math.floor(S.rand(state, STREAM) * 12) : 36 + Math.floor(S.rand(state, STREAM) * 14);
  const s = { id, name: `${n.first} ${n.last}`, role, team: null, cc: n.cc, born: bornIn(state, years), rating, salary: staffSalary(role, ov), end: null, st: 'free', next: null, gen: true };
  state.staff[id] = s;
  return s;
}
