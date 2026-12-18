# Driver ties, seat turnover and release fees

Research for the affiliated driver market. State of the world: 28 November 2026 (real 2026 season, announced 2027 moves). Ids are the ones in `js/data/season.js` (DRIVERS, TEAMS) and `js/data/world.js` (JUNIORS). Every line carries a source. "Reported" means press reports, not a statement by a team.

Compiled by fm_people_researcher. Helper scripts: `dev/fm_people_researcher-seasons.mjs` (Wikipedia driver change sections, saved in `dev/fm_people_researcher-wiki/season_<year>_changes.txt`) and `dev/fm_people_researcher-ties.mjs` (programme membership lines from Wikipedia driver articles).

## 1. Who is tied to whom

Kinds used here and in `TIES`:

| kind | meaning |
|--|--|
| `loan` | Under contract to, or controlled by, the tied team while racing for another team |
| `academy` | Current member of the tied team's junior programme, without that team's race seat |
| `graduate` | Came through the tied team's programme and now races for it. The tie predates the seat |
| `reserve` | Reserve, third, test or development driver |
| `management` | The tied team manages his career |
| `manufacturer` | Tie through a car maker that partners the team (Toyota and Haas, Honda and Aston Martin) |
| `customer` | Shared through a power unit customer deal |

`until: null` means current. A year in `until` means the tie has ended.

### 1a. Live ties to a team other than the one he races for

These are the real cases the feature models today.

| Driver | Races for | Tied team | Kind | Since | Detail | Source |
|--|--|--|--|--|--|--|
| bearman | haas | ferrari | loan | 2022 | Ferrari Driver Academy member since 2022, on loan to Haas since 2025. Signed a one-year Haas deal for 2027 on 26 Nov 2026 after his management asked Ferrari for assurances about a Ferrari seat or freedom to join a stronger team. Says his academy status "just continues" | [BBC](https://www.bbc.com/sport/formula1/articles/cqx2wxyk7343o), [Crash.net](https://www.crash.net/f1/news/1110925/1/ollie-bearman-opens-about-unnerving-haas-renewal-and-ferrari-f1-dream), [NewsOnF1](https://www.newsonf1.com/2026/11/bearman-finally-signs-keeps-ferrari-door-open/) |
| camara | haas (2027, raced from Sao Paulo 2026) | ferrari | academy | 2022 | Ferrari Driver Academy member. Multi-year Haas race deal from 2027, announced 15 Oct 2026. Ferrari's own release dates his entry to 2021, Formula1.com and Wikipedia to 2022 | [Ferrari](https://www.ferrari.com/en-EN/media-centre/articles/rafael-camara-to-join-haas-f1-team-in-2027), [Formula1.com](https://www.formula1.com/en/latest/article/ferrari-junior-rafael-camara-promoted-to-f1-with-haas-for-2027.1RSxvnFaLu8Hd3JD2ppFsz) |
| lawson | racingbulls | redbull | loan | 2019 | Red Bull Junior Team since 2019, contracted inside the Red Bull group, placed at the sister team. Extended for 2027 on 12 Nov 2026. A reported "affiliation clause" lets Red Bull restrict a move to a rival (report, not confirmed) | [Wikipedia](https://en.wikipedia.org/wiki/Liam_Lawson), [Formula1.com](https://www.formula1.com/en/latest/article/lawson-and-lindblad-to-remain-at-racing-bulls-for-2027-as-team-confirm-unchanged-line-up.1vwKafZKAx8zw2Tb4B8fPx), [F1 Oversteer via Yardbarker](https://www.yardbarker.com/formula_one/articles/liam_lawsons_hands_could_be_tied_in_2027_f1_driver_market_by_red_bull_affiliation_clause/s1_17881_44568920) |
| lindblad | racingbulls | redbull | loan | 2021 | Red Bull Junior Team since 2021, promoted to the sister team for 2026, extended for 2027 | [Red Bull](https://www.redbull.com/us-en/athlete/arvid-lindblad), [Formula1.com](https://www.formula1.com/en/latest/article/lawson-and-lindblad-to-remain-at-racing-bulls-for-2027-as-team-confirm-unchanged-line-up.1vwKafZKAx8zw2Tb4B8fPx) |
| colapinto | alpine | williams | loan | 2025 | Williams called the January 2025 move a "multi-year arrangement". ESPN (27 Aug 2026) still describes him as on loan from Williams, and Alpine's 2027 announcement did not say whether the loan was extended or he joined outright. Treat as a loan with unknown end | [Williams](https://www.williamsf1.com/articles/3ba95e4e-343d-4636-868a-6af8c4a1474e/williams-racing-enters-into-agreement-with-alpine-for-franco-colapinto), [ESPN](https://www.espn.in/f1/story/_/id/49740685/franco-colapinto-signs-new-contract-stay-alpine-2027-formula-1) |
| ocon | haas (dropped after Mexico City 2026, no 2027 seat) | mercedes | management | 2015 | Mercedes Junior Team from 2015 and Mercedes has managed his career since. Wolff still spoke of Mercedes managing him in Nov 2026. His Renault and Alpine contracts gave Mercedes no recall right, so this is a soft tie | [Motorsport Week](https://www.motorsportweek.com/2026/11/07/toto-wolff-fred-vasseur-esteban-ocon-claim/), [Racer](https://racer.com/2024/02/08/ocon-confirms-ongoing-mercedes-links-ahead-of-2025-vacancy), [Motorsport.com](https://www.motorsport.com/f1/news/renault-ocon-mercedes-ties-management/4524485/) |
| hirakawa | haas (reserve) | haas | manufacturer | 2025 | Toyota factory WEC driver, Haas reserve since 2025 under the Toyota Gazoo Racing partnership (technical partner from Oct 2024, title partner from 2026). Raced for Haas in Mexico City 2026 | [Haas](https://www.haasf1team.com/partners/toyota-gazoo-racing), [Formula1.com](https://www.formula1.com/en/latest/article/hirakawa-to-replace-ocon-at-haas-for-remainder-of-mexico-city-grand-prix-weekend.2cl5jN0g3rZ2pIYQvc00xM) |
| tsunoda | redbull and racingbulls (reserve) | astonmartin | manufacturer | n/a | Honda protege. Honda became Aston Martin's works partner in 2026 and said in Jan 2026 it still counts him as a Honda driver, with no contract signed at that point. Honda is reported to be lobbying Aston Martin for him (report) | [Motorsport.com](https://www.motorsport.com/f1/news/yuki-tsunoda-sign-2026-honda-contract-red-bull-ford-role/10789702/), [The Motion Report](https://themotionreport.com/news/yuki-tsunoda-2027-f1-seat/) |
| vesti | mercedes (reserve) | alpine | customer | 2026 | Mercedes third driver, lent to power unit customer Alpine as reserve for the last three races of 2026 | [Formula1.com](https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B) |

### 1b. Race drivers whose tie is to their own team and predates the seat

| Driver | Team | Kind | Since | Detail | Source |
|--|--|--|--|--|--|
| verstappen | redbull | graduate | 2014 | Red Bull Junior Team, Toro Rosso 2015, called up in May 2016 | [Wikipedia](https://en.wikipedia.org/wiki/Max_Verstappen) |
| hadjar | redbull | graduate | 2022 | Red Bull Junior Team since 2022, Racing Bulls 2025, called up for 2026, extended for 2027 on 23 Sep 2026 | [Wikipedia](https://en.wikipedia.org/wiki/Isack_Hadjar), [Red Bull](https://www.redbullracing.com/int-en/oracle-red-bull-racing-2027-driver-lineup) |
| russell | mercedes | graduate | 2017 | Mercedes Junior Team since 2017, placed at customer Williams 2019 to 2021, called up for 2022 | [Wikipedia](https://en.wikipedia.org/wiki/George_Russell_(racing_driver)), [Formula1.com](https://www.formula1.com/en/latest/article/williams-sign-mercedes-junior-russell-on-multi-year-deal.20FsNkLv60MCmc0IGUkEc4) |
| antonelli | mercedes | graduate | 2019 | Mercedes Junior Team since 2019, promoted straight to the works seat in 2025, under contract for 2027 | [Wikipedia](https://en.wikipedia.org/wiki/Kimi_Antonelli), [Grandprix.com](https://www.grandprix.com/news/antonelli-has-2027-mercedes-deal-as-wolff-promises-appropriate-reward.html) |
| leclerc | ferrari | graduate | 2016 | Ferrari Driver Academy from March 2016, placed at customer Sauber in 2018, called up for 2019 | [Wikipedia](https://en.wikipedia.org/wiki/Ferrari_Driver_Academy) |
| norris | mclaren | graduate | 2017 | McLaren young driver programme since 2017, race seat from 2019 | [Wikipedia](https://en.wikipedia.org/wiki/Lando_Norris) |

### 1c. Ended ties (no claim on the driver today)

| Driver | Former team | Kind | From | Until | Detail | Source |
|--|--|--|--|--|--|--|
| tsunoda | redbull | reserve | 2019 | 2026 | Red Bull Junior Team from 2019, raced 2021 to 2025, reserve for both Red Bull teams in 2026. Tsolov takes the reserve role in 2027 and nothing is announced for Tsunoda | [Formula1.com](https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U), [Red Bull](https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027) |
| albon | redbull | graduate | 2019 | 2022 | Junior 2008 to 2012, re-signed 2019, reserve 2021. Released to Williams for 2022 with Red Bull keeping "future options". Fully independent under his next Williams deal | [Motorsport.com](https://www.motorsport.com/f1/news/red-bull-not-ruling-out-williams-f1-partnership-after-albon-move/6664744/), [The Race](https://www.the-race.com/formula-1/albon-independent-from-red-bull-under-new-williams-deal/) |
| sainz | redbull | graduate | 2010 | 2018 | Junior from 2010, Toro Rosso 2015 to 2017, lent to Renault from Oct 2017 to the end of 2018, then not renewed | [Wikipedia](https://en.wikipedia.org/wiki/Carlos_Sainz_Jr.), [Motorsport.com](https://www.motorsport.com/f1/news/strange-to-be-on-loan-like-a-footballer-sainz-1020926/1399343/) |
| gasly | redbull | graduate | 2014 | 2022 | Junior from 2014. Alpine bought him out of his 2023 AlphaTauri contract | [Wikipedia](https://en.wikipedia.org/wiki/Pierre_Gasly), [GPblog](https://www.gpblog.com/en/news/that-s-how-much-million-alpine-paid-to-loosen-gasly-from-red-bull.html) |
| piastri | alpine | academy | 2020 | 2022 | Alpine Academy 2020 to 2022. The Contract Recognition Board ruled on 2 Sep 2022 that his only valid contract was with McLaren | [Wikipedia](https://en.wikipedia.org/wiki/Oscar_Piastri), [FIA](https://www.fia.com/news/decision-contract-recognition-board-02092022) |
| bortoleto | mclaren | academy | 2023 | 2024 | McLaren Driver Development Programme 2023 to 2024, released without a fee to join Sauber. Managed by Fernando Alonso's agency, which is not a team tie | [PlanetF1](https://www.planetf1.com/news/mclaren-statement-gabriel-bortoleto-contract-release-sauber-audi), [PlanetF1](https://www.planetf1.com/news/sauber-reveal-surprise-cost-gabriel-bortoleto-mclaren) |
| colapinto | williams | academy | 2023 | 2024 | Williams Driver Academy 2023 to 2024 (the loan above is what remains) | [Wikipedia](https://en.wikipedia.org/wiki/Franco_Colapinto) |
| bottas | mercedes | reserve | 2025 | 2025 | Raced for Mercedes 2017 to 2021, reserve in 2025. Cadillac kept him for 2027 ahead of Herta | [Wikipedia](https://en.wikipedia.org/wiki/Valtteri_Bottas), [AP](https://apnews.com/article/cadillac-bottas-herta-f1-formula-1-e2b3da387507928cba30fac8549ce853) |
| perez | ferrari | academy | 2010 | 2012 | Ferrari Driver Academy 2010 to 2012. No tie to Red Bull after his contract was ended by mutual agreement at the end of 2024 | [Wikipedia](https://en.wikipedia.org/wiki/Sergio_P%C3%A9rez) |
| doohan | alpine | academy | 2022 | 2025 | Alpine Academy from 2022, seven starts, released at the end of 2025 | [The Independent](https://www.the-independent.com/f1/jack-doohan-haas-f1-drivers-2026-season-b2912838.html) |
| aron | alpine | reserve | 2025 | 2026 | Alpine reserve 2025 and 2026, released by mutual agreement on 20 Nov 2026, reportedly for Formula E | [Formula1.com](https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B) |
| drugovich | astonmartin | reserve | 2022 | 2025 | Aston Martin reserve 2022 to 2025, released to race for Andretti in Formula E | [Reuters](https://www.reuters.com/sports/formula1/aston-martin-f1-reserve-drugovich-joins-andretti-formula-e-team-2025-09-24/) |
| dunne | mclaren | academy | n/a | 2025 | Left the McLaren programme in Oct 2025 | [Alpine](https://www.alpinef1.com/news/dunne-joins-alpine-academy), [BBC](https://www.bbc.com/sport/formula1/articles/c99jn828vpeo) |
| zhou | ferrari | reserve | 2025 | 2025 | Ferrari reserve in 2025 (academy 2014 to 2018), left for Cadillac | [Scuderia Fans](https://scuderiafans.com/who-are-the-f1-reserve-drivers-for-2026-ferrari-red-bull-and-cadillac-confirm-key-roles/), [Wikipedia](https://en.wikipedia.org/wiki/Zhou_Guanyu) |
| palou | mclaren | reserve | 2023 | 2023 | McLaren test and reserve driver in 2023, then broke his McLaren contracts. The High Court ordered him to pay more than $12M for the IndyCar losses and dismissed McLaren's F1 claims. No F1 tie today | [AP](https://apnews.com/8ad1dc70d9a48f5cbfc1aa3f9d7c0afd) |

No live tie to another team found for hamilton, alonso, hulkenberg or stroll. Stroll was in the Ferrari Driver Academy from 2010 before he joined Williams, and is the son of the Aston Martin owner ([Wikipedia](https://en.wikipedia.org/wiki/Lance_Stroll)).

### 1d. Reserves and juniors with a live tie

| Driver | Team | Kind | Since | Detail | Source |
|--|--|--|--|--|--|
| giovinazzi | ferrari | reserve | 2017 | Ferrari reserve, with Ferrari in WEC | [Formula1.com](https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U) |
| beganovic | ferrari | academy | 2020 | Ferrari Driver Academy, F2 with DAMS | [Ferrari](https://www.ferrari.com/en-EN/fda/articles/dino-beganovic-dams-f2-2026) |
| vesti | mercedes | reserve | 2024 | Third driver for 2026. Pitched for the 2027 Cadillac seat and missed out | [Formula1.com](https://www.formula1.com/en/latest/article/vesti-extremely-excited-to-be-confirmed-as-mercedes-third-driver-in-2026.1q5AA1zbPICreufDAmhkJx), [The Race](https://www.the-race.com/formula-1/mercedes-f1-driver-fred-vesti-punchy-pitch-2027-cadillac-seat/) |
| pourchaire | mercedes | reserve | 2026 | Development driver from Feb 2026. Former Sauber Academy | [Formula1.com](https://www.formula1.com/en/latest/article/2023-f2-champion-pourchaire-joins-mercedes-as-development-driver.1WxFPvuePjNwWnRs7td1jY) |
| durksen | mercedes | reserve | 2026 | Development driver | [FIA Formula 2](https://www.fiaformula2.com/en/latest/article/theo-pourchaire-joins-mercedes-formula-1-team-as-a-development-driver.1zoHZ74YTRB6JpbQ2BHmEe) |
| fornaroli | mclaren | reserve | 2025 | Joined the development programme in Dec 2025, reserve for 2026 | [McLaren](https://www.mclaren.com/racing/team/leonardo-fornaroli/) |
| oward | mclaren | reserve | 2024 | Reserve alongside his Arrow McLaren IndyCar seat | [McLaren](https://www.mclaren.com/racing/formula-1/2026/reserve-drivers-and-driver-development-programme-line-up/) |
| verschoor | mclaren | academy | 2025 | Joined the development programme in Dec 2025 | [McLaren](https://www.mclaren.com/racing/formula-1/2025/mclaren-racing-driver-development-programme-additions/) |
| tsolov | redbull | academy | 2025 | Red Bull Junior Team since 2025 (Alpine Academy 2022 to 2024). Reserve for both Red Bull teams in 2027 | [Red Bull](https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027), [Wikipedia](https://en.wikipedia.org/wiki/Nikola_Tsolov) |
| iwasa | redbull | reserve | 2021 | Red Bull junior for five years and Racing Bulls reserve in 2026. Also a Honda driver, so the Honda and Aston Martin note for Tsunoda applies | [Formula1.com](https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U) |
| dunne | alpine | academy | 2026 | Alpine Academy for 2026, F2 with Rodin | [Alpine](https://www.alpinef1.com/news/dunne-joins-alpine-academy) |
| maini | alpine | reserve | 2025 | Alpine Academy and reserve | [Alpine](https://www.alpinef1.com/drivers/kush-maini) |
| crawford | astonmartin | reserve | 2024 | Aston Martin development programme after leaving Red Bull at the end of 2023, third driver for 2026 | [Formula1.com](https://www.formula1.com/en/latest/article/aston-martin-confirm-jak-crawford-as-third-driver-for-2026.6lKQ2RLV6ZCzWARgTrZQML), [Wikipedia](https://en.wikipedia.org/wiki/Jak_Crawford) |
| vandoorne | astonmartin | reserve | n/a | Simulator, test and reserve driver, retained for 2026 | [Motorsport.com](https://www.motorsport.com/f1/news/aston-martin-retains-stoffel-vandoorne-as-simulator-test-and-reserve-driver-for-2026/10793200/) |
| browning | williams | reserve | 2023 | Williams Driver Academy since 2023, reserve for 2026 while racing in Super Formula | [Formula1.com](https://www.formula1.com/en/latest/article/williams-confirm-browning-as-reserve-driver-for-2026-f1-season.6qyk1ZpS8qVgkXMkPQc4Ue), [Wikipedia](https://en.wikipedia.org/wiki/Luke_Browning) |
| martins | williams | reserve | 2026 | Williams academy graduate, test and development driver for 2026. Former Alpine Academy and races Alpine's WEC car | [Formula1.com](https://www.formula1.com/en/latest/article/williams-confirm-f2-race-winner-martins-as-test-and-development-driver-for.2XVoPJ94H8rU17UlIIxpfZ) |
| doohan | haas | reserve | 2026 | Haas reserve from Feb 2026 | [Formula1.com](https://www.formula1.com/en/latest/article/former-alpine-driver-doohan-joins-haas-as-reserve-for-2026-f1-campaign.5ww858LJJmD7tixdIjgo8K) |
| miyata | haas | manufacturer | n/a | Toyota junior (TGR Driver Challenge Program) racing F2 for Hitech TGR. Tied to Haas only through Toyota | [Formula Scout](https://formulascout.com/miyata-moves-to-hitech-for-third-year-in-f2-as-toyota-closens-haas-ties/136645) |
| herta | cadillac | reserve | 2026 | Test and development driver. Earned his superlicence at Sao Paulo 2026. Cadillac kept Bottas for 2027, so 2028 is his next chance | [Motorsport.com](https://www.motorsport.com/f1/news/colton-herta-qualifies-for-f1-superlicence-as-valtteri-bottas-remains-bullish-on-2027-seat/10872177/), [AP](https://apnews.com/article/cadillac-bottas-herta-f1-formula-1-e2b3da387507928cba30fac8549ce853) |
| zhou | cadillac | reserve | 2026 | Reserve from Jan 2026 | [Formula1.com](https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U) |
| fittipaldi | cadillac | reserve | 2025 | Development and simulator driver from Oct 2025 | [Formula1.com](https://www.formula1.com/en/latest/article/pietro-fittipaldi-joins-cadillac-as-development-driver.7d1SDf5nW9TVeY0ZPPNEce) |

Every other `academy` value in `JUNIORS` (F3 and below) was sourced on 27 Nov and is unchanged.

### 1e. Where the existing data is wrong or out of date

| Where | Now | Should be | Source |
|--|--|--|--|
| `JUNIORS` aron | `academy: 'alpine'`, `reserve: 'alpine'`, seriesTeam "Alpine test and reserve driver" | No tie. Released 20 Nov 2026, free agent | [Formula1.com](https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B) |
| `JUNIORS` miyata | `academy: 'haas'` | Haas has no academy. He is a Toyota junior, so the tie is `manufacturer` through Toyota | [Formula Scout](https://formulascout.com/miyata-moves-to-hitech-for-third-year-in-f2-as-toyota-closens-haas-ties/136645) |
| `JUNIORS` tsolov | academy only | Also the Red Bull and Racing Bulls reserve for 2027 | [Red Bull](https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027) |
| `JUNIORS` vesti | `reserve: 'mercedes'` | Add: shared with Alpine as reserve for the last three races of 2026 | [Formula1.com](https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B) |
| `DRIVER_CONTRACTS` bearman | end 2027, note "Confirmed at Haas for 2027" | Correct, and now sourced: one-year deal for 2027, on loan from Ferrari | [Crash.net](https://www.crash.net/f1/news/1110925/1/ollie-bearman-opens-about-unnerving-haas-renewal-and-ferrari-f1-dream) |
| `DRIVER_CONTRACTS` bottas | note "talk it could end a year early" | Cadillac confirmed him for 2027 in Nov 2026 | [AP](https://apnews.com/article/cadillac-bottas-herta-f1-formula-1-e2b3da387507928cba30fac8549ce853) |
| `DRIVER_CONTRACTS` tsunoda | "Nothing announced for 2027" | Still true. Add that Tsolov has his reserve role for 2027 | [Red Bull](https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027) |
| `DRIVER_CONTRACTS` colapinto | no loan mention | Add: on loan from Williams since 2025, status for 2027 not published | [ESPN](https://www.espn.in/f1/story/_/id/49740685/franco-colapinto-signs-new-contract-stay-alpine-2027-formula-1) |
| `DRIVER_CONTRACTS` lawson, lindblad | Racing Bulls contracts | Add: the contract sits inside the Red Bull group, which decides both teams' line-ups | [Formula1.com](https://www.formula1.com/en/latest/article/lawson-and-lindblad-to-remain-at-racing-bulls-for-2027-as-team-confirm-unchanged-line-up.1vwKafZKAx8zw2Tb4B8fPx) |

I have not edited `js/data/world.js`. Say the word and I will apply the four `JUNIORS` and contract note changes.

## 2. How often race seats change hands

Method: for each winter, compare the line-up at the last race of one season with the first race of the next (Wikipedia season articles, sections "Driver changes" and "Mid-season changes"). A seat counts once, by who took it.

- (a) rookie or returnee taking a free seat
- (b) driver moving between teams with his contract over or ended by his old team
- (c) driver leaving a running contract for another team (buyout, release or exit clause)
- (d) call-up by a parent team from its sister or customer team

| Winter | Seats | Changed | (a) | (b) | (c) | (d) | Who | Source |
|--|--|--|--|--|--|--|--|--|
| 2015-16 | 22 | 6 | 5 | 1 | 0 | 0 | a: Magnussen, Palmer, Gutierrez, Wehrlein, Haryanto. b: Grosjean | [2016](https://en.wikipedia.org/wiki/2016_Formula_One_World_Championship) |
| 2016-17 | 20 | 7 | 2 | 3 | 2 | 0 | a: Stroll, Vandoorne. b: Ocon, Magnussen, Wehrlein. c: Bottas (bought out of Williams), Hulkenberg (released by Force India) | [2017](https://en.wikipedia.org/wiki/2017_Formula_One_World_Championship) |
| 2017-18 | 20 | 2 | 2 | 0 | 0 | 0 | a: Leclerc, Sirotkin | [2018](https://en.wikipedia.org/wiki/2018_Formula_One_World_Championship) |
| 2018-19 | 20 | 12 | 6 | 4 | 0 | 2 | a: Norris, Giovinazzi, Kvyat, Albon, Russell, Kubica. b: Ricciardo, Sainz, Raikkonen, Stroll. d: Leclerc (Sauber to Ferrari), Gasly (Toro Rosso to Red Bull) | [2019](https://en.wikipedia.org/wiki/2019_Formula_One_World_Championship) |
| 2019-20 | 20 | 2 | 2 | 0 | 0 | 0 | a: Ocon, Latifi | [2020](https://en.wikipedia.org/wiki/2020_Formula_One_World_Championship) |
| 2020-21 | 20 | 8 | 4 | 4 | 0 | 0 | a: Alonso, Tsunoda, Schumacher, Mazepin. b: Sainz, Ricciardo, Vettel, Perez (dropped by Racing Point with a contract to 2022) | [2021](https://en.wikipedia.org/wiki/2021_Formula_One_World_Championship) |
| 2021-22 | 20 | 5 | 3 | 1 | 0 | 1 | a: Albon, Zhou, Magnussen. b: Bottas. d: Russell (Williams to Mercedes) | [2022](https://en.wikipedia.org/wiki/2022_Formula_One_World_Championship) |
| 2022-23 | 20 | 6 | 4 | 1 | 1 | 0 | a: Piastri, de Vries, Sargeant, Hulkenberg. b: Alonso. c: Gasly (bought out of AlphaTauri) | [2023](https://en.wikipedia.org/wiki/2023_Formula_One_World_Championship) |
| 2023-24 | 20 | 0 | 0 | 0 | 0 | 0 | None, a first in championship history | [2024](https://en.wikipedia.org/wiki/2024_Formula_One_World_Championship) |
| 2024-25 | 20 | 9 | 4 | 3 | 1 | 1 | a: Antonelli, Bearman, Hadjar, Bortoleto. b: Sainz, Hulkenberg, Ocon. c: Hamilton (exit clause). d: Lawson (Racing Bulls to Red Bull) | [2025](https://en.wikipedia.org/wiki/2025_Formula_One_World_Championship) |
| 2025-26 | 22 | 4 | 3 | 0 | 0 | 1 | a: Lindblad, Perez, Bottas. d: Hadjar (Racing Bulls to Red Bull) | [2026](https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship) |
| Total | 224 | 61 | 35 | 17 | 4 | 5 | | |
| Average per winter | | 5.5 | 3.2 | 1.5 | 0.4 | 0.5 | | |
| Range | | 0 to 12 | 0 to 6 | 0 to 4 | 0 to 2 | 0 to 2 | | |
| Share of changes | | 100% | 57% | 28% | 7% | 8% | | |
| Chance per seat per winter | | 27% | 16% | 7.6% | 1.8% | 2.2% | | |

Notes on the examples in the brief: Ricciardo left Red Bull at the end of his contract in 2018 and Alonso left Alpine at the end of his in 2022, so both are (b). Sainz moved at the end of a contract in 2019, 2021 and 2025. The four real (c) cases in the window are Bottas and Hulkenberg (2017), Gasly (2023) and Hamilton (2025). Winter 2026-27 as announced: no seat changes against the end of 2026, because Camara already took Ocon's seat in Sao Paulo.

Of the 35 seats in (a), 11 went to a junior of another team placed at its customer or sister team (Wehrlein 2016, Leclerc 2018, Giovinazzi, Russell, Albon and Kvyat 2019, Tsunoda and Schumacher 2021, Bearman and Hadjar 2025, Lindblad 2026). That is one per winter, twice as common as a call-up.

### Mid-season

Lasting changes only. One-off stand-ins are counted separately.

| Season | Lasting seat changes | Of which parent call-up | Detail | Stand-in drivers |
|--|--|--|--|--|
| 2016 | 3 | 1 | Verstappen up to Red Bull and Kvyat down, Ocon for Haryanto at Manor | 1 (Vandoorne) |
| 2017 | 3 | 0 | Gasly for Kvyat, Sainz lent to Renault for Palmer, Hartley for Sainz | 3 (Giovinazzi, Button, di Resta) |
| 2018 | 0 | 0 | | 0 |
| 2019 | 2 | 1 | Albon up to Red Bull and Gasly down | 0 |
| 2020 | 0 | 0 | | 4 (Hulkenberg, Fittipaldi, Russell at Mercedes, Aitken) |
| 2021 | 0 | 0 | | 1 (Kubica) |
| 2022 | 0 | 0 | | 2 (Hulkenberg, de Vries) |
| 2023 | 1 | 0 | Ricciardo for de Vries | 1 (Lawson) |
| 2024 | 3 | 0 | Colapinto for Sargeant, Lawson for Ricciardo, Doohan for Ocon at the last race | 1 (Bearman, three events) |
| 2025 | 3 | 1 | Tsunoda up to Red Bull and Lawson down, Colapinto for Doohan | 0 |
| 2026 | 1 | 0 | Camara for Ocon from Sao Paulo | 3 (Lawson at Red Bull and Tsunoda at Racing Bulls for three races, Hirakawa) |
| Average | 1.5 | 0.3 | Range 0 to 3 | 1.5, range 0 to 4 |

Sources: the same season articles.

What this says for the game:

- Parent call-ups that stuck: 8 in 11 years (5 in winter, 3 in season), so about 0.7 a year across the whole grid. Six of the eight were Red Bull taking a driver from its sister team. Ferrari did it once (Leclerc) and Mercedes once (Russell), each after one to three seasons at the customer team.
- Two of the eight were reversed within the same season by swapping the two drivers back (Gasly 2019, Lawson 2025). Kvyat's 2016 demotion reversed a 2015 call-up in the same way. Albon and Tsunoda lost the Red Bull seat within two seasons.
- A contracted driver leaving for a rival is the rarest move: 4 in 224 seat-winters, about once every three years, and only one involved a top team's star (Hamilton, through a clause he negotiated).
- A parent team also borrows from its customer or sister team for a single race (Russell 2020, Lawson 2026).

## 3. Money

| Move | Kind | Reported amount | Status | Source |
|--|--|--|--|--|
| Bottas, Williams to Mercedes, Jan 2017 | Buyout of a running contract | About $10M (Wikipedia), about GBP 10M per Autosport | Reported | [Wikipedia](https://en.wikipedia.org/wiki/2017_Formula_One_World_Championship), [Carscoops citing Autosport](https://www.carscoops.com/2017/10/mercedes-reportedly-paid-williams-13/) |
| Hulkenberg, Force India to Renault, 2017 | Release from a running contract | Not disclosed | Confirmed release, no figure | [Autosport](https://www.autosport.com/f1/news/force-india-grants-nico-hulkenberg-release-to-join-renault-f1-team-5032005/5032005/) |
| Sainz, Toro Rosso to Renault, Oct 2017 to 2018 | Loan | No cash. Part of the Toro Rosso, Renault and Honda engine deal. Red Bull could recall him | Confirmed | [Wikipedia](https://en.wikipedia.org/wiki/2018_Formula_One_World_Championship), [Autosport](https://www.autosport.com/f1/news/red-bull-wants-to-keep-verstappen-and-ricciardo-until-end-of-2020-4994082/4994082/) |
| Gasly, AlphaTauri to Alpine, 2023 | Buyout of the final contract year | About $10M (EUR 10M) | Reported by Sky | [GPblog](https://www.gpblog.com/en/news/that-s-how-much-million-alpine-paid-to-loosen-gasly-from-red-bull.html) |
| Hamilton, Mercedes to Ferrari, 2025 | Exit clause | No fee. He activated a release option in his contract | Confirmed by Mercedes | [The Race](https://www.the-race.com/formula-1/mercedes-lewis-hamilton-f1-exit-official) |
| Colapinto, Williams to Alpine, 2025 | Multi-year loan | Terms not published. Williams was reported to want about EUR 20M when Red Bull asked in Nov 2024 | Reported asking price only | [PlanetF1](https://www.planetf1.com/news/sauber-reveal-surprise-cost-gabriel-bortoleto-mclaren), [Williams](https://www.williamsf1.com/articles/3ba95e4e-343d-4636-868a-6af8c4a1474e/williams-racing-enters-into-agreement-with-alpine-for-franco-colapinto) |
| Bortoleto, McLaren programme to Sauber, 2025 | Release of a junior | Nothing. McLaren asked for no fee | Stated by Binotto | [PlanetF1](https://www.planetf1.com/news/sauber-reveal-surprise-cost-gabriel-bortoleto-mclaren) |
| Piastri, Alpine to McLaren, 2023 | Disputed junior | No fee. Alpine was ordered to pay about GBP 530k in costs | CRB ruling, costs reported | [FIA](https://www.fia.com/news/decision-contract-recognition-board-02092022), [BlackBook Motorsport](https://www.blackbookmotorsport.com/news/alpine-mclaren-f1-crb-oscar-piastri-zak-brown-mark-webber/) |
| Ocon into Manor, mid 2016 | Parent paying for a junior's seat | The seat cost $2M. Mercedes put in $1M and Fred Vasseur the rest | Stated by Wolff | [Motorsport Week](https://www.motorsportweek.com/2026/11/07/toto-wolff-fred-vasseur-esteban-ocon-claim/) |
| Verstappen exit clause | Team buying out a driver's clause | EUR 8M offered | Reported by Sport Bild | [Yahoo Sports](https://sports.yahoo.com/articles/red-bull-offered-multi-million-135200756.html) |
| Ricciardo and McLaren, 2022 | Team ending a contract a year early | $18M to $21M paid to the driver | Reported | [Sports Illustrated](https://www.si.com/onsi/f1/news/f1-news-daniel-ricciardo-received-18million-from-mclaren-as-compensation-jd22), [The SportsRush](https://thesportsrush.com/f1-news-mclaren-pays-out-21-million-as-daniel-ricciardo-leaves-the-team-at-the-end-of-2022-season/) |
| Perez and Red Bull, 2024 | Team ending a contract two years early | Up to $16M paid to the driver | Reported | [Sports Illustrated](https://www.si.com/onsi/f1/rumours/f1-rumor-sergio-perez-set-to-receive-huge-multi-million-fee-for-red-bull-replacement-01jerfwybqtm) |
| Palou and McLaren | Driver breaking a signed contract | More than $12M in damages, all for IndyCar losses | High Court ruling | [AP](https://apnews.com/8ad1dc70d9a48f5cbfc1aa3f9d7c0afd) |

Suggested bands for the game. These are my estimate from the cases above, not reported figures:

| Case | Fee to the releasing team |
|--|--|
| Parent team calling up its own loaned or academy driver | $0. The parent already holds the contract. The customer team may get a replacement driver or an engine bill credit, as with Sainz in 2017 |
| Junior or reserve released by his programme | $0 to $3M |
| Midfield race driver with one year left | $8M to $15M, roughly 1 to 2 times salary |
| Race winner or young star with several years left | $20M and up, and the team may simply refuse |
| Champion-level driver | Only through an exit clause he already holds. No real buyout in the last eleven years |
| Team ending a contract early | Pays the driver the remaining salary, $15M to $21M in the two real cases |

## 4. JS-ready list

`driver` is a `season.js` driver id or a `world.js` JUNIORS id. `team` is a `season.js` team id. Years are numbers, `null` means unknown (`since`) or current (`until`).

```js
export const TIES = [
  // live ties to a team other than the one he races for
  { driver: 'bearman', team: 'ferrari', kind: 'loan', since: 2022, until: null, note: 'Ferrari Driver Academy member on loan to Haas since 2025. One-year Haas deal for 2027.', source: 'https://www.crash.net/f1/news/1110925/1/ollie-bearman-opens-about-unnerving-haas-renewal-and-ferrari-f1-dream' },
  { driver: 'camara', team: 'ferrari', kind: 'academy', since: 2022, until: null, note: 'Ferrari Driver Academy member. Multi-year Haas race deal from 2027.', source: 'https://www.ferrari.com/en-EN/media-centre/articles/rafael-camara-to-join-haas-f1-team-in-2027' },
  { driver: 'lawson', team: 'redbull', kind: 'loan', since: 2019, until: null, note: 'Red Bull junior since 2019, placed at the sister team. Extended for 2027.', source: 'https://www.formula1.com/en/latest/article/lawson-and-lindblad-to-remain-at-racing-bulls-for-2027-as-team-confirm-unchanged-line-up.1vwKafZKAx8zw2Tb4B8fPx' },
  { driver: 'lindblad', team: 'redbull', kind: 'loan', since: 2021, until: null, note: 'Red Bull junior since 2021, placed at the sister team. Extended for 2027.', source: 'https://www.redbull.com/us-en/athlete/arvid-lindblad' },
  { driver: 'colapinto', team: 'williams', kind: 'loan', since: 2025, until: null, note: 'On loan from Williams since 2025. Whether the loan runs into 2027 is not published.', source: 'https://www.espn.in/f1/story/_/id/49740685/franco-colapinto-signs-new-contract-stay-alpine-2027-formula-1' },
  { driver: 'ocon', team: 'mercedes', kind: 'management', since: 2015, until: null, note: 'Career managed by Mercedes since his junior years. No recall right.', source: 'https://www.motorsportweek.com/2026/11/07/toto-wolff-fred-vasseur-esteban-ocon-claim/' },
  { driver: 'hirakawa', team: 'haas', kind: 'manufacturer', since: 2025, until: null, note: 'Toyota factory driver, Haas reserve under the Toyota Gazoo Racing partnership.', source: 'https://www.haasf1team.com/partners/toyota-gazoo-racing' },
  { driver: 'tsunoda', team: 'astonmartin', kind: 'manufacturer', since: null, until: null, note: 'Honda protege. Honda is Aston Martin\'s works partner from 2026. Soft tie, no contract confirmed.', source: 'https://www.motorsport.com/f1/news/yuki-tsunoda-sign-2026-honda-contract-red-bull-ford-role/10789702/' },
  { driver: 'vesti', team: 'alpine', kind: 'customer', since: 2026, until: 2026, note: 'Mercedes third driver lent to customer Alpine as reserve for the last three races of 2026.', source: 'https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B' },

  // own team, tie predates the seat
  { driver: 'verstappen', team: 'redbull', kind: 'graduate', since: 2014, until: null, note: 'Red Bull junior, called up from Toro Rosso in May 2016.', source: 'https://en.wikipedia.org/wiki/Max_Verstappen' },
  { driver: 'hadjar', team: 'redbull', kind: 'graduate', since: 2022, until: null, note: 'Red Bull junior since 2022, called up from Racing Bulls for 2026.', source: 'https://en.wikipedia.org/wiki/Isack_Hadjar' },
  { driver: 'russell', team: 'mercedes', kind: 'graduate', since: 2017, until: null, note: 'Mercedes junior since 2017, called up from customer Williams for 2022.', source: 'https://en.wikipedia.org/wiki/George_Russell_(racing_driver)' },
  { driver: 'antonelli', team: 'mercedes', kind: 'graduate', since: 2019, until: null, note: 'Mercedes junior since 2019, promoted straight to the works seat in 2025.', source: 'https://en.wikipedia.org/wiki/Kimi_Antonelli' },
  { driver: 'leclerc', team: 'ferrari', kind: 'graduate', since: 2016, until: null, note: 'Ferrari Driver Academy from 2016, called up from customer Sauber for 2019.', source: 'https://en.wikipedia.org/wiki/Ferrari_Driver_Academy' },
  { driver: 'norris', team: 'mclaren', kind: 'graduate', since: 2017, until: null, note: 'McLaren young driver programme since 2017.', source: 'https://en.wikipedia.org/wiki/Lando_Norris' },

  // ended ties
  { driver: 'tsunoda', team: 'redbull', kind: 'reserve', since: 2019, until: 2026, note: 'Red Bull junior from 2019, raced 2021 to 2025, reserve in 2026. Tsolov has the role for 2027.', source: 'https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027' },
  { driver: 'albon', team: 'redbull', kind: 'graduate', since: 2019, until: 2022, note: 'Released to Williams for 2022, fully independent under his next Williams deal.', source: 'https://www.the-race.com/formula-1/albon-independent-from-red-bull-under-new-williams-deal/' },
  { driver: 'sainz', team: 'redbull', kind: 'graduate', since: 2010, until: 2018, note: 'Red Bull junior, lent to Renault for 2018, then not renewed.', source: 'https://www.motorsport.com/f1/news/strange-to-be-on-loan-like-a-footballer-sainz-1020926/1399343/' },
  { driver: 'gasly', team: 'redbull', kind: 'graduate', since: 2014, until: 2022, note: 'Bought out of his 2023 AlphaTauri contract by Alpine for a reported $10M.', source: 'https://www.gpblog.com/en/news/that-s-how-much-million-alpine-paid-to-loosen-gasly-from-red-bull.html' },
  { driver: 'piastri', team: 'alpine', kind: 'academy', since: 2020, until: 2022, note: 'Alpine Academy 2020 to 2022. Contract Recognition Board ruled for McLaren.', source: 'https://www.fia.com/news/decision-contract-recognition-board-02092022' },
  { driver: 'bortoleto', team: 'mclaren', kind: 'academy', since: 2023, until: 2024, note: 'McLaren programme 2023 to 2024, released without a fee.', source: 'https://www.planetf1.com/news/mclaren-statement-gabriel-bortoleto-contract-release-sauber-audi' },
  { driver: 'colapinto', team: 'williams', kind: 'academy', since: 2023, until: 2024, note: 'Williams Driver Academy 2023 to 2024.', source: 'https://en.wikipedia.org/wiki/Franco_Colapinto' },
  { driver: 'bottas', team: 'mercedes', kind: 'reserve', since: 2025, until: 2025, note: 'Raced for Mercedes 2017 to 2021, reserve in 2025.', source: 'https://en.wikipedia.org/wiki/Valtteri_Bottas' },
  { driver: 'perez', team: 'ferrari', kind: 'academy', since: 2010, until: 2012, note: 'Ferrari Driver Academy 2010 to 2012.', source: 'https://en.wikipedia.org/wiki/Sergio_P%C3%A9rez' },
  { driver: 'doohan', team: 'alpine', kind: 'academy', since: 2022, until: 2025, note: 'Alpine Academy and race driver, released at the end of 2025.', source: 'https://www.the-independent.com/f1/jack-doohan-haas-f1-drivers-2026-season-b2912838.html' },
  { driver: 'aron', team: 'alpine', kind: 'reserve', since: 2025, until: 2026, note: 'Released by mutual agreement on 20 Nov 2026.', source: 'https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B' },
  { driver: 'drugovich', team: 'astonmartin', kind: 'reserve', since: 2022, until: 2025, note: 'Released to race for Andretti in Formula E.', source: 'https://www.reuters.com/sports/formula1/aston-martin-f1-reserve-drugovich-joins-andretti-formula-e-team-2025-09-24/' },
  { driver: 'dunne', team: 'mclaren', kind: 'academy', since: null, until: 2025, note: 'Left the McLaren programme in Oct 2025.', source: 'https://www.bbc.com/sport/formula1/articles/c99jn828vpeo' },
  { driver: 'zhou', team: 'ferrari', kind: 'reserve', since: 2025, until: 2025, note: 'Ferrari reserve in 2025, left for Cadillac.', source: 'https://scuderiafans.com/who-are-the-f1-reserve-drivers-for-2026-ferrari-red-bull-and-cadillac-confirm-key-roles/' },
  { driver: 'palou', team: 'mclaren', kind: 'reserve', since: 2023, until: 2023, note: 'McLaren test driver in 2023, then broke his contracts. Ordered to pay more than $12M.', source: 'https://apnews.com/8ad1dc70d9a48f5cbfc1aa3f9d7c0afd' },

  // reserves and juniors with a live tie
  { driver: 'giovinazzi', team: 'ferrari', kind: 'reserve', since: 2017, until: null, note: 'Ferrari reserve and WEC driver.', source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'beganovic', team: 'ferrari', kind: 'academy', since: 2020, until: null, note: 'Ferrari Driver Academy, F2 with DAMS.', source: 'https://www.ferrari.com/en-EN/fda/articles/dino-beganovic-dams-f2-2026' },
  { driver: 'vesti', team: 'mercedes', kind: 'reserve', since: 2024, until: null, note: 'Mercedes third driver for 2026.', source: 'https://www.formula1.com/en/latest/article/vesti-extremely-excited-to-be-confirmed-as-mercedes-third-driver-in-2026.1q5AA1zbPICreufDAmhkJx' },
  { driver: 'pourchaire', team: 'mercedes', kind: 'reserve', since: 2026, until: null, note: 'Mercedes development driver.', source: 'https://www.formula1.com/en/latest/article/2023-f2-champion-pourchaire-joins-mercedes-as-development-driver.1WxFPvuePjNwWnRs7td1jY' },
  { driver: 'durksen', team: 'mercedes', kind: 'reserve', since: 2026, until: null, note: 'Mercedes development driver.', source: 'https://www.fiaformula2.com/en/latest/article/theo-pourchaire-joins-mercedes-formula-1-team-as-a-development-driver.1zoHZ74YTRB6JpbQ2BHmEe' },
  { driver: 'fornaroli', team: 'mclaren', kind: 'reserve', since: 2025, until: null, note: 'McLaren development programme and reserve.', source: 'https://www.mclaren.com/racing/team/leonardo-fornaroli/' },
  { driver: 'oward', team: 'mclaren', kind: 'reserve', since: 2024, until: null, note: 'McLaren reserve alongside IndyCar.', source: 'https://www.mclaren.com/racing/formula-1/2026/reserve-drivers-and-driver-development-programme-line-up/' },
  { driver: 'verschoor', team: 'mclaren', kind: 'academy', since: 2025, until: null, note: 'McLaren development programme.', source: 'https://www.mclaren.com/racing/formula-1/2025/mclaren-racing-driver-development-programme-additions/' },
  { driver: 'tsolov', team: 'redbull', kind: 'academy', since: 2025, until: null, note: 'Red Bull junior. Reserve for both Red Bull teams in 2027.', source: 'https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027' },
  { driver: 'iwasa', team: 'redbull', kind: 'reserve', since: 2021, until: null, note: 'Red Bull junior and Racing Bulls reserve. Also a Honda driver.', source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'dunne', team: 'alpine', kind: 'academy', since: 2026, until: null, note: 'Alpine Academy.', source: 'https://www.alpinef1.com/news/dunne-joins-alpine-academy' },
  { driver: 'maini', team: 'alpine', kind: 'reserve', since: 2025, until: null, note: 'Alpine Academy and reserve.', source: 'https://www.alpinef1.com/drivers/kush-maini' },
  { driver: 'crawford', team: 'astonmartin', kind: 'reserve', since: 2024, until: null, note: 'Aston Martin third driver for 2026.', source: 'https://www.formula1.com/en/latest/article/aston-martin-confirm-jak-crawford-as-third-driver-for-2026.6lKQ2RLV6ZCzWARgTrZQML' },
  { driver: 'vandoorne', team: 'astonmartin', kind: 'reserve', since: null, until: null, note: 'Simulator, test and reserve driver.', source: 'https://www.motorsport.com/f1/news/aston-martin-retains-stoffel-vandoorne-as-simulator-test-and-reserve-driver-for-2026/10793200/' },
  { driver: 'browning', team: 'williams', kind: 'reserve', since: 2023, until: null, note: 'Williams Driver Academy and reserve.', source: 'https://www.formula1.com/en/latest/article/williams-confirm-browning-as-reserve-driver-for-2026-f1-season.6qyk1ZpS8qVgkXMkPQc4Ue' },
  { driver: 'martins', team: 'williams', kind: 'reserve', since: 2026, until: null, note: 'Williams test and development driver.', source: 'https://www.formula1.com/en/latest/article/williams-confirm-f2-race-winner-martins-as-test-and-development-driver-for.2XVoPJ94H8rU17UlIIxpfZ' },
  { driver: 'doohan', team: 'haas', kind: 'reserve', since: 2026, until: null, note: 'Haas reserve.', source: 'https://www.formula1.com/en/latest/article/former-alpine-driver-doohan-joins-haas-as-reserve-for-2026-f1-campaign.5ww858LJJmD7tixdIjgo8K' },
  { driver: 'miyata', team: 'haas', kind: 'manufacturer', since: null, until: null, note: 'Toyota junior. Tied to Haas only through Toyota.', source: 'https://formulascout.com/miyata-moves-to-hitech-for-third-year-in-f2-as-toyota-closens-haas-ties/136645' },
  { driver: 'herta', team: 'cadillac', kind: 'reserve', since: 2026, until: null, note: 'Cadillac test and development driver with a superlicence.', source: 'https://www.motorsport.com/f1/news/colton-herta-qualifies-for-f1-superlicence-as-valtteri-bottas-remains-bullish-on-2027-seat/10872177/' },
  { driver: 'zhou', team: 'cadillac', kind: 'reserve', since: 2026, until: null, note: 'Cadillac reserve.', source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'fittipaldi', team: 'cadillac', kind: 'reserve', since: 2025, until: null, note: 'Cadillac development and simulator driver.', source: 'https://www.formula1.com/en/latest/article/pietro-fittipaldi-joins-cadillac-as-development-driver.7d1SDf5nW9TVeY0ZPPNEce' },
];
```

## 5. Gaps

- No contract is public. Whether Ferrari can recall Bearman at will, the length of Colapinto's loan and Lawson's "affiliation clause" are press reports.
- `since` is `null` where I found no sourced year (Tsunoda and Honda, Vandoorne, Miyata).
- Classes (a) to (d) need a judgement in a few cases, noted in the table (Perez 2021, Stroll 2019, Ocon 2017).
- Winters before 2015-16 are not covered.
