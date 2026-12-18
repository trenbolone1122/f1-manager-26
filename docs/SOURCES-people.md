# Sources for js/data/world.js (people data)

Researched 21 to 27 November 2026 by fm_people_researcher. Baseline for teams, principals and drivers is `js/data/season.js` (researched 21 November 2026).

What is fact and what is estimate:

- Names, roles, teams, driver pairings, nationalities, birth dates, series, series teams, championship positions and academy memberships come from the sources below.
- Ratings and potential are our own judgement from track record and 2026 results. They are game values, not published figures.
- Staff and driver salaries and contract end years are estimates unless a source below states them. Every such record carries `est: true`.
- `bornEst: true` marks a birth where only an approximate year could be established (45 staff, mostly race engineers and department heads without a public biography, and 3 juniors).
- Super licence flags are reasoned (40 points over three seasons, or a former Formula 1 race driver). They are not an official FIA list.
- Moves for 2027 mentioned in notes come from the announcements linked below or from the lead sentence of the driver's Wikipedia page as read on 26 November 2026.

## Team staff (principal, technical head, aerodynamics head, sporting director)

- Senior personnel of all eleven teams: https://www.pitdebrief.com/post/f1-2026-team-chassis-name-drivers-numbers-officials-more/
- Technical directors by team: https://www.racecar-engineering.com/articles/f1/who-is-the-technical-director-of-each-formula-1-team/
- Staff directory and salary guide (basis for salary estimates): https://f1salaries.com/staff/
- Staff directory: https://paddockcv.com/series/f1/
- Team principals for 2026: https://www.formula1.com/en/latest/article/who-are-the-2026-team-principals.2Jrw5LEJbEoX2gM5OtFL8K
- Red Bull season guide: https://www.redbullracing.com/int-en/f1-season-guide-2026
- Red Bull, Stephen Knowles: https://www.redbullracing.com/int-en/team/stephen-knowles and https://en.wikipedia.org/wiki/Stephen_Knowles
- Racing Bulls, Dan Fallows: https://www.formula1.com/en/latest/article/dan-fallows-to-make-f1-return-as-racing-bulls-new-technical-director.3SGiHOhEOdyPOjcWiZ7ZvI
- Racing Bulls car and designers: https://en.wikipedia.org/wiki/Racing_Bulls_VCARB_03 and https://en.wikipedia.org/wiki/Guru_Johl
- Williams car and designers: https://expokinetic.com/cars/williams-fw48
- Alpine, Mike Elliott as chief technical officer (September 2026): https://www.bbc.co.uk/sport/formula1/articles/ckeq8vj28149o
- Cadillac, Budkowski replaces Lowdon (August 2026): https://apnews.com/article/cadillac-lowdon-budkowski-f1-team-principal-574e027ed014e662f5307bd34b4b262e
- Cadillac technical appointments, Eric Blandin: https://www.cadillacf1team.com/news/cadillac-formula-1-team-strengthens-technical-leadership-with-senior-appointments and https://en.wikipedia.org/wiki/Eric_Blandin
- Cadillac, Marc Hynes: https://www.cadillacf1team.com/news/cadillac-formula-1-r-team-appoints-marc-hynes-as-chief-racing-officer
- McLaren, Will Courtenay: https://www.formula1.com/en/latest/article/former-red-bull-strategy-chief-courtenay-starts-work-at-mclaren.2sjLYvNLN3McpkfjP0Vn8U
- Cadillac race engineer John Howard: https://www.planetf1.com/news/f1-daniel-ricciardo-cadillac-update

Where a team has no person with the exact title, the closest real role is used and the `title` field shows the real job title (for example Alpine racing director Dave Greenwood and Cadillac chief racing officer Marc Hynes as sporting directors, Red Bull acting head of sporting Stephen Knowles, McLaren chief designer Rob Marshall as technical head).

## Race engineers and driver pairings

- https://www.motorsportmagazine.com/articles/single-seaters/f1/who-are-all-the-f1-race-engineers-in-2026/
- https://racingnews365.com/meet-the-2026-f1-race-engineers
- https://f1delta.com/engineers/
- https://www.motorsportive.com/news/the-2026-f1-grid-meet-the-race-engineers-behind-every-driver-2632223329
- Hamilton and Carlo Santi: https://www.planetf1.com/news/lewis-hamilton-ferrari-race-engineer-carlo-santi-role-boost , https://www.crash.net/f1/news/1099267/1/future-lewis-hamiltons-f1-race-engineer-carlo-santi-confirmed-ferrari , https://www.formula1.com/en/latest/article/hamilton-to-get-new-race-engineer-for-2026-season-as-adami-moves-to-ferrari.1WVOwZfz9mnJ1XKjmgz8Yu
- Verstappen and Gianpiero Lambiase: https://www.formula1.com/en/latest/article/max-verstappens-race-engineer-gianpiero-lambiase-to-leave-red-bull-in-2028.5QVkhqOu9rWXJGMEyPFD81.5QVkhqOu9rWXJGMEyPFD81

## Staff free agents (22)

Each record has its own `source` and a `status` line saying where the person is in late 2026. Four people from the first draft were removed on 27 November because sources show them employed by a Formula 1 team: Dave Redding (Williams team manager), Bob Bell (Aston Martin), Mariano Alperin (McLaren) and Ben Agathangelou (listed at Haas).

- Christian Horner: https://www.gpfans.com/en/f1-news/1085131/christian-horner-f1-takes-new-job-oakley-capital/
- Graeme Lowdon: https://apnews.com/article/cadillac-lowdon-budkowski-f1-team-principal-574e027ed014e662f5307bd34b4b262e
- Otmar Szafnauer: https://en.wikipedia.org/wiki/Otmar_Szafnauer
- Andreas Seidl: https://en.wikipedia.org/wiki/Andreas_Seidl
- Eric Boullier: https://en.wikipedia.org/wiki/%C3%89ric_Boullier
- Oliver Oakes: https://en.wikipedia.org/wiki/Oliver_Oakes and https://www.formula1.com/en/latest/article/alpine-share-more-information-over-oakes-departure-as-team-boss-after.4MkqhJpPqTkYwSrqKy4Ixc
- Jody Egginton: https://en.wikipedia.org/wiki/Jody_Egginton
- Aldo Costa: https://en.wikipedia.org/wiki/Aldo_Costa
- Paddy Lowe: https://en.wikipedia.org/wiki/Paddy_Lowe
- Jan Monchaux: https://en.wikipedia.org/wiki/Jan_Monchaux
- Francois-Xavier Demaison: https://motorsport.hyundai.com/about-us/who-we-are/francois-xavier-demaison and https://en.wikipedia.org/wiki/Fran%C3%A7ois-Xavier_Demaison_(engineer)
- Jon Tomlinson: https://en.wikipedia.org/wiki/Jon_Tomlinson and the Cadillac appointments release above
- Dirk de Beer: https://en.wikipedia.org/wiki/Dirk_de_Beer and https://www.formula1.com/en/latest/article/alpine-technical-leads-harman-and-de-beer-depart-team-following-a-period-of.3ucS1GxcT0lidnipzcOxVI
- John Iley: https://en.wikipedia.org/wiki/John_Iley and https://www.ileydesign.com/index.php?id=10
- Nikolas Tombazis: https://en.wikipedia.org/wiki/Nikolas_Tombazis
- Rob Smedley: https://en.wikipedia.org/wiki/Rob_Smedley
- Julien Simon-Chautemps: https://en.wikipedia.org/wiki/Julien_Simon-Chautemps and https://jsc7engineering.com/about
- Mark Slade: https://en.wikipedia.org/wiki/Mark_Slade_(engineer)
- Riccardo Adami: https://www.formula1.com/en/latest/article/hamilton-to-get-new-race-engineer-for-2026-season-as-adami-moves-to-ferrari.1WVOwZfz9mnJ1XKjmgz8Yu
- Jonathan Wheatley: https://www.gpblog.com/en/exclusive-news/aston-martin-set-to-appoint-jonathan-wheatley-in-early-january
- Beat Zehnder: https://www.formula1.com/en/latest/article/sauber-veteran-zehnder-to-leave-audi-at-end-of-2026.4a26d2DMBeYhGUkbdd8xCN
- Sam Michael: https://en.wikipedia.org/wiki/Sam_Michael

Several of these people hold jobs outside Formula 1 teams (FIA, Dallara, Hyundai, WRC Promoter, Van Amersfoort Racing, Red Bull Advanced Technologies). They are in the pool because a team could plausibly hire them, and their `status` says where they are now.

## Driver contracts (race and reserve drivers in season.js)

- Contract lengths: https://www.the-race.com/formula-1/f1-driver-contracts-when-do-they-expire/ , https://racingnews365.com/f1-2026-how-long-is-each-drivers-contract , https://www.planetf1.com/news/f1-2026-driver-contract-statuses
- Confirmed 2027 line-ups: https://racingnews365.com/complete-f1-2027-confirmed-driver-line-ups
- Salary estimates: https://racingnews365.com/f1-drivers-salaries-2026 and https://www.formulaonesalaries.com/
- Rafael Camara to Haas: https://apnews.com/article/rafael-camara-haas-f1-f2fbef04937fa066638141ccba6e6536

All salaries are estimates (`est: true`). Contract end years not stated by a team carry `endEst: true`.

## Reserve and test drivers

- https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U
- https://www.pitdebrief.com/post/a-complete-overview-of-all-the-2026-reserve-and-development-drivers-for-every-f1-team/

## Formula 2 (22 drivers, full grid)

- Standings: https://www.fia.com/events/formula-2-championship/season-2026/standings
- Season page: https://en.wikipedia.org/wiki/2026_Formula_2_Championship
- Lusail entry list: https://www.fia.com/system/files/decision-document/2026_lusail_event_-_f2_lusail_entry_list.pdf
- Alex Dunne and Alpine: https://www.formula1.com/en/latest/article/alex-dunne-joins-the-alpine-academy-ahead-of-2026-formula-2-season.FHmZJIVV4R8owV3KEGSxa

## Formula 3 (33 drivers, full grid and replacements)

- Standings: https://www.fia.com/events/fia-formula-3-championship/season-2026/2026-standings
- Season page: https://en.wikipedia.org/wiki/2026_FIA_Formula_3_Championship
- Ugo Ugochukwu title: https://www.motorsport.com/fia-f3/news/former-mclaren-f1-junior-ugo-ugochukwu-wins-formula-3-title/10855292/
- Nicola Lacorte: https://formulascout.com/lacorte-reunites-with-prema-for-debut-formula-2-season-in-2027/141209 and https://www.pitdebrief.com/post/lacorte-sees-big-progression-as-dams-builds-momentum-for-2026-f3-campaign/

## Formula Regional, GB3 and Eurocup-3

- Formula Regional European Championship (19): https://en.wikipedia.org/wiki/2026_Formula_Regional_European_Championship
- GB3 (8): https://en.wikipedia.org/wiki/2026_GB3_Championship
- Eurocup-3 (11): https://en.wikipedia.org/wiki/2026_Eurocup-3_season
- Formula Regional Middle East Trophy: https://en.wikipedia.org/wiki/2026_Formula_Regional_Middle_East_Trophy
- Formula Regional Oceania Trophy: https://en.wikipedia.org/wiki/2026_Formula_Regional_Oceania_Trophy
- Macau Grand Prix: https://en.wikipedia.org/wiki/2026_Macau_Grand_Prix

## Formula 4 (26)

- Italian F4: https://en.wikipedia.org/wiki/2026_Italian_F4_Championship
- E4: https://en.wikipedia.org/wiki/2026_E4_Championship
- British F4: https://en.wikipedia.org/wiki/2026_F4_British_Championship
- Spanish F4: https://en.wikipedia.org/wiki/2026_F4_Spanish_Championship
- French F4: https://www.ffsaacademy.org/2026/10/11/bouzar-crowned-french-f4-champion-ahead-of-tsuchihashi-winner-of-race-3/?lang=en and https://www.driverdb.com/drivers/guillaume-bouzar
- UAE4: https://www.formulamideast.com/2026f4 and https://en.wikipedia.org/wiki/2026_UAE4_Series
- US F4: https://www.f4uschampionship.com/ and https://en.wikipedia.org/wiki/2026_Formula_4_United_States_Championship

## Karting graduates (9)

- World championship: https://www.vroomkart.com/news/46904/hoogendoorn-and-venant-crowned-fia-karting-world-champions
- Dries Hoogendoorn: https://formulascout.com/williams-junior-hoogendoorn-wins-world-championship-in-senior-karting/140970
- European championship: https://en.wikipedia.org/wiki/2026_Karting_European_Championship
- Year overview: https://en.wikipedia.org/wiki/2026_in_international_kart_racing
- Bosco Arias: https://www.pitdebrief.com/post/bosco-arias-joins-drivex-for-2027-spanish-f4-championship-debut/

## Team academies

- All academies: https://gridandformula.co.uk/drivers/f1-academies/
- Ferrari Driver Academy: https://www.ferrari.com/en-EN/fda/articles/scuderia-fda-2027-programmes-confirmed and https://en.wikipedia.org/wiki/Ferrari_Driver_Academy
- Mercedes juniors: https://www.mercedesamgf1.com/news/introducing-our-2026-junior-driver-line-up and https://en.wikipedia.org/wiki/Mercedes_Junior_Programme
- Williams academy: https://en.wikipedia.org/wiki/Williams_F1_Team_Driver_Academy
- McLaren, Christian Costoya: https://www.mclaren.com/racing/team/christian-costoya/ and https://premaracing.com/en/driver/64-christian-costoya
- Alpine academy review: https://feederseries.net/2025/12/18/alpine-academy-2025-driver-by-driver-review/

## Other junior series (series value `other`)

- Indy NXT: https://en.wikipedia.org/wiki/2026_Indy_NXT
- Super Formula Lights: https://en.wikipedia.org/wiki/2026_Super_Formula_Lights
- Euroformula Open: https://en.wikipedia.org/wiki/2026_Euroformula_Open_Championship
- F1 Academy: https://en.wikipedia.org/wiki/2026_F1_Academy_season

## Senior series (experienced drivers, `freeAgent: true`)

- Super Formula (12): https://en.wikipedia.org/wiki/2026_Super_Formula_Championship
- IndyCar (20): https://en.wikipedia.org/wiki/2026_IndyCar_Series
- World Endurance Championship, Hypercar (20): https://en.wikipedia.org/wiki/2026_FIA_World_Endurance_Championship
- Formula E (17): https://en.wikipedia.org/wiki/2025%E2%80%9326_Formula_E_World_Championship
- IMSA, GTP and others (13): https://en.wikipedia.org/wiki/2026_IMSA_SportsCar_Championship
- NASCAR Cup crossover drivers: https://en.wikipedia.org/wiki/2026_NASCAR_Cup_Series
- Robert Shwartzman: https://racingnews365.com/former-ferrari-f1-hopeful-completes-demanding-lola-formula-e-switch
- Former Formula 1 drivers: https://en.wikipedia.org/wiki/Daniel_Ricciardo and https://en.wikipedia.org/wiki/Daniil_Kvyat

## Career totals at the end of 2025 (CAREER_2025)

Real Formula 1 career totals after the 2025 Abu Dhabi Grand Prix: starts, entries, wins, podiums, poles, fastest laps, titles and career points. Nothing is estimated or derived by guesswork.

- Active drivers: Wikipedia Template:F1stat, revision of 8 February 2026, which states it was updated for the 2025 Abu Dhabi Grand Prix: https://en.wikipedia.org/w/index.php?title=Template:F1stat&oldid=1337252234
- Former drivers, titles and the full table: Wikipedia List of Formula One drivers, revision of 25 February 2026, accurate as of the 2025 Abu Dhabi Grand Prix: https://en.wikipedia.org/w/index.php?title=List_of_Formula_One_drivers&oldid=1340438493
- Both revisions are saved in `dev/fm_people_researcher-wiki/` and parsed by `dev/fm_people_researcher-career.mjs`.
- Cross-check: for all 25 drivers, the `season.js` totals after Round 20 of 2026 minus the 2026 wins and podiums in `season.js` CALENDAR equal these figures exactly. The test repeats this check.
- Lindblad, Camara and Hirakawa had not started a Grand Prix before 2026 and are zero. Camara and Hirakawa do not appear in the list of drivers at that date.
- `starts` counts races started and `entries` counts Grands Prix entered, as Wikipedia defines them. The formula1.com figure used in `season.js` sits between the two for some drivers.
- One open point in `season.js`: Russell shows 13 poles after Round 20, while 7 at the end of 2025 plus his 5 poles in CALENDAR gives 12.

## Birth dates and nationalities

Each driver's own English Wikipedia page (https://en.wikipedia.org/wiki/ followed by the driver's name), read between 25 and 27 November 2026. `cc` is the flag the driver races under, which can differ from the country of birth.

## Chief executives and team principals (Update 15, researched 29 November 2026)

Two posts per team. One person holds both at Ferrari, Red Bull, Mercedes, Williams, Audi and Haas.
- McLaren, Zak Brown, CEO of McLaren Racing to 2030: https://www.mclaren.com/racing/latest-news/2024/mclaren-racing-ceo-zak-brown-signs-new-long-term-contract/
- Zak Brown pay, 2025 accounts (base $10.84M reported, total $110.3M): https://www.grandprix.com/news/zak-brown-received-110-3-million-in-2025-mclaren-compensation.html
- Red Bull, Laurent Mekies, CEO and Team Principal to 2031: https://www.redbullracing.com/int-en/oracle-red-bull-racing-laurent-mekies-commit-to-future-through-2031
- Racing Bulls, Alan Permane (Team Principal and Co-CEO Sporting, to 2031) and Peter Bayer (Co-CEO Commercial): https://www.motorsportweek.com/2026/11/06/racing-bulls-alan-permane-extension/
- Peter Bayer profile: https://www.visacashapprb.com/int-en/team/vcarb-peter-bayer
- Audi, Mattia Binotto, CEO and Team Principal: https://contenthub.audif1.com/en/biographies/mattia-binotto-91
- Audi, Thomas Fuhr is CEO of the power unit company, not the team: https://www.audi.com/en/media-releases/thomas-fuhr-appointed-ceo-of-audi-formula-racing-18424
- Aston Martin, no CEO; Lawrence Stroll as Executive Chairman leads the business functions: https://www.astonmartinf1.com/api/news/announcement/aston-martin-aramco-announces-changes-to-leadership-structure
- Alpine, Flavio Briatore (Executive Adviser) and Steve Nielsen (Managing Director): https://www.alpinef1.com/news/steve-nielsen-announcement
- Steve Nielsen profile: https://www.alpinef1.com/members/steve-nielsen
- Cadillac, Dan Towriss, CEO of Cadillac Formula 1 Team: https://www.cadillacf1team.com/news/cadillac-formula-1-team-appoints-marcin-budkowski-as-new-team-principal
- Dan Towriss background (born July 1972): https://en.wikipedia.org/wiki/Dan_Towriss
- Ferrari, Frederic Vasseur, contract to the end of 2027; Benedetto Vigna is CEO of the company: https://www.formula1.com/en/latest/article/ferrari-hand-vasseur-new-multi-year-contract-to-continue-as-team-principal.5RIg7O4nudaiWncjPjjB7g
- Williams, James Vowles, Team Principal, no chief executive named: https://www.williamsf1.com/persons/james-vowles-v2
- Haas, Ayao Komatsu, Team Principal; Gene Haas is owner and chairman: https://www.formula1.com/en/teams/haas
- Pay bands used for the estimates: https://f1salaries.com/staff/ceos/

How it is stored: a `ceo` row holds the chief executive post and a `tp` row the team principal post. A team with no `ceo` row is led by its principal in both posts. New rows: Zak Brown, Peter Bayer, Dan Towriss (`owner: true`) and Steve Nielsen. Flavio Briatore moved from `tp` to `ceo`. Laurent Mekies and Alan Permane now end in 2031, and the titles of Permane and Mattia Binotto follow the sources above.

Game calls, not sourced:
- Alpine has no formal chief executive or team principal. Briatore (Executive Adviser, leads the team) is read as chief executive and Nielsen (Managing Director, runs it day to day and reports to him) as team principal.
- Aston Martin has no chief executive row. Lawrence Stroll is the owner and is not a member of staff in the game, so Adrian Newey leads in both posts.
- The three skill figures of every chief executive are estimates, and the overall weights commercial first (0.30 leadership, 0.45 commercial, 0.25 politics).
- A chief executive's commercial and politics ratings are shown but not used at rival teams.
- Pay of Bayer, Towriss and Nielsen and the contract ends of Bayer, Towriss and Nielsen are estimates. Brown's pay is the reported base salary without the incentive plan.
- Not modelled: the unconfirmed reports that Jonathan Wheatley joins Aston Martin in January 2027.

## Game calls, not sourced (Update 14)

- Marc Hynes, sporting director at Cadillac, is rated 85 overall (skills 82, 86, 88). This is the user's call, not a sourced figure.
- Lewis Hamilton does not lose ability with age before the end of the 2032 season and cannot retire before then. This is the user's call. Every other driver ages by the normal game rules.
- Adrian Newey's technical director figures (design 99, reliability 90, leadership 93, 95 overall, the best in the data) are game estimates, marked `est`. His title, Team Principal and Managing Technical Partner, is the one already in `world.js` from the team staff sources above.

## Known gaps

- Drivers left out because no birth date could be verified: Theo Palmer (British F4, second), Kota Tsuchihashi (French F4, second), the second and third placed US F4 drivers, and the OK-Junior world champion (Venant).
- Three juniors have a year-only birth date: Irazu (2007), Crisan (2012), Green (2013).
- Forty-five staff have an estimated birth year, mostly race engineers and department heads without a public biography.
- Contract end years for staff are not public and are all estimates.
- The Race reported on 28 October 2026 that Lawson, Lindblad, Antonelli and Bearman were not yet confirmed for 2027. `season.js` lists them in its 2027 grid. This was not changed here.
