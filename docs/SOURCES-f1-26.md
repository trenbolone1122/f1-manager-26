# F1 26 data sources

Owner: data_researcher. Covers `js/data/season.js`. State of play: 21 November 2026, after Round 20 (Sao Paulo), Las Vegas qualifying complete, race not yet run.

Legend: **V** verified against the listed source. **O** observed by eye in the listed photographs. **E** estimate or derived value, method stated.

## 1. Teams

| Field | Status | Source |
|---|---|---|
| Entry names, base, chassis, power unit, team principal, UI colour (`color`) | V | https://www.formula1.com/en/teams and the team pages under it, for example https://www.formula1.com/en/teams/ferrari |
| Audi principal: Wheatley left 20 Mar 2026, Binotto in charge | V | https://www.formula1.com/en/latest/article/audi-announce-team-boss-wheatley-to-abandon-with-immediate-effect.1WqcMA6UUNOuruqoQcPb3Q |
| Cadillac principal: Budkowski replaced Lowdon 12 Aug 2026 | V | https://www.reuters.com/sports/formula1/budkowski-replaces-lowdon-cadillac-f1-team-principal-2026-08-12 |
| Alpine has no formal team principal (Briatore Executive Advisor, Nielsen Managing Director) | V | https://bbc.com/sport/formula1/articles/c1412k74mzlo and https://www.formula1.com/en/teams/alpine |
| Cadillac base | V | formula1.com lists Silverstone. The seed said Fishers, United States. |
| `livery` colours, `areas`, notes, sponsor positions | O | Side-on race photographs from the 2026 Austrian Grand Prix on Wikimedia Commons (CC BY-SA 4.0, Lukas Raich), named `FIA F1 Austria 2026 Nr. <number> <Driver> (1 to 4).jpg`, for example https://commons.wikimedia.org/wiki/File:FIA_F1_Austria_2026_Nr._44_Hamilton_(3).jpg . Hex values are pixel samples from those photographs, rounded toward the brand colour. |
| `livery.finish` | O / V | Photographs, plus https://en.wikipedia.org/wiki/Aston_Martin_AMR26 (satin finish, stored as matte) and https://racer.com/2026/01/20/audi-unveils-its-formula-1-colors-for-2026 |
| Cadillac symmetric white livery from Austria onward (launch livery was asymmetric) | V | https://en.wikipedia.org/wiki/Cadillac_MAC-26 |
| `sponsors` | O / V | Marks legible on the Austria photographs. Ferrari, Mercedes, Red Bull and Williams lists cross-checked with https://en.wikipedia.org/wiki/Formula_One_sponsorship_liveries . Order is by size on the car, judged by eye. |
| `perf.qualiGapPct`, `perf.qualiGapLast6Pct` | V (derived) | Median deficit of each team's faster car to the fastest car in the same qualifying segment, Rounds 1 to 20, computed from the qualifying tables on the Wikipedia race pages listed in section 3. |
| `perf.pace` | E | 100 minus 16.7 times (0.6 season gap + 0.4 last six rounds gap). One pace point is 0.06 % of lap time, which matches the conversion in `js/ui/fallback-career.js`. Racing Bulls got a 0.2 % race-trim credit because the team is a clear fifth on points. |
| `perf.mechDnf`, `perf.reliability` | V (derived) | Mechanical retirements and non-starts counted from the race classification tables on the Wikipedia race pages, out of 40 car starts. Reliability = 100 x (1 - count / 40). Counts for Aston Martin (19) and Cadillac (13) are approximate because some retirements have no stated cause. |
| `perf.power`, `perf.aero`, `perf.tyreWear` | E | Power grouped by power unit supplier, aero is the residual, tyreWear from average places gained between grid and finish. No direct measurement. |

Launch and livery articles used for colour names and background:

- https://www.mercedesamgf1.com/news/mercedes-amg-f1-2026-challenger-w17-revealed
- https://www.ferrari.com/en-US/formula1/articles/ferrari-unveils-the-sf-26
- https://www.formula1.com/en/latest/article/first-look-red-bull-unveil-striking-new-livery-for-2026-f1-season.61MNwo6zMoxUtOAjS8JH0S
- https://www.mclaren.com/racing/formula-1/2026/mclaren-racing-reveal-livery-for-the-mclaren-mastercard-formula-1-teams-2026-challenger/
- https://www.redbull.com/us-en/visa-cash-app-racing-bulls-2026-f1-livery-launch
- https://www.autox.com/motorsport-news/f1-haas-unveils-2026-f1-car-livery-as-toyota-joins-the-team-122731/
- https://racer.com/2026/01/20/audi-unveils-its-formula-1-colors-for-2026
- https://www.williamsf1.com/articles/5363520c-1e22-4d62-a568-7f1c7b6ff529/atlassian-williams-f1-team-reveals-bold-new-racing-livery-for-2026
- https://global.honda/en/F1/machine/2026_AMR26/
- https://www.nytimes.com/athletic/7066305/2026/02/24/ranking-formula-1-livery-for-2026/
- https://www.the-race.com/formula-1/ranking-2026-f1-liveries-worst-to-best/
- https://www.magnetomagazine.com/articles/formula-1-2026-mclaren-f1s-peter-stevens-reviews-livery-hits-and-misses/
- https://www.pitdebrief.com/post/all-the-special-liveries-for-the-2026-f1-season/ (one-off liveries, not used in the game)
- Car pages: https://en.wikipedia.org/wiki/Mercedes_W17 , https://en.wikipedia.org/wiki/McLaren_MCL40 , https://en.wikipedia.org/wiki/Williams_FW48 , https://en.wikipedia.org/wiki/Racing_Bulls_VCARB_03

## 2. Drivers

| Field | Status | Source |
|---|---|---|
| Names, numbers, codes, nationality, date of birth, `stats` (titles, wins, podiums, poles, Grands Prix entered) | V | Driver pages on https://www.formula1.com/en/drivers , for example https://www.formula1.com/en/drivers/lewis-hamilton , read after Round 20. `stats.starts` is the "Grands Prix entered" figure. |
| Stand-ins and rounds: Lawson at Red Bull and Tsunoda (22) at Racing Bulls in Rounds 12 to 14, Hirakawa (50) at Haas in Round 19, Camara (51) at Haas in Rounds 20 and 21 | V | https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship , https://en.wikipedia.org/wiki/2026_Mexico_City_Grand_Prix , https://en.wikipedia.org/wiki/2026_S%C3%A3o_Paulo_Grand_Prix |
| Hirakawa date of birth, Camara permanent number 50 for 2027 | V | https://en.wikipedia.org/wiki/Ry%C5%8D_Hirakawa , https://en.wikipedia.org/wiki/Rafael_C%C3%A2mara |
| Tsunoda `stats.starts` 114 | E | 111 through 2025 plus three 2026 races. |
| `rating` | E | Judgement. Inputs: 2026 qualifying head-to-heads and points from the race pages, average places gained on Sundays (tyre), career record. |
| `helmet` colours and notes, 22 regular drivers and Hirakawa | O / V | Austria photographs (same Commons series), https://www.total-motorsport.com/f1-driver-helmet-designs-australian-gp-2026/ , https://sports.yahoo.com/articles/2026-formula-1-spotters-guide-130122339.html , https://123helmets.com/grand-prix-recaps/f1-rookie-helmets-2026/ . Hex values are approximate. |
| `helmet` for Tsunoda and Camara | E | No source found. Flagged `estimated: true`. |

Hamilton helmet (yellow, red line work, Perplexity on the crown):

- Race photograph, side view: https://commons.wikimedia.org/wiki/File:FIA_F1_Austria_2026_Nr._44_Hamilton_(3).jpg (confirms yellow shell, red pinstripes, UniCredit above Bitdefender, yellow 44 with red outline at the upper rear of the side, stars, Ferrari shield at the front)
- https://www.bellcollectibles.com/p/lewis-hamilton-br-2026-f1-season/
- https://123helmets.com/product/lewis-hamilton-2026-singapore-gp-f1-replica-helmet/
- https://123helmets.com/f1-helmets/lewis-hamilton-space-helmet-2026-united-states-gp-austin/
- https://123helmets.com/f1-helmets/hamilton-2004-yellow-helmet-silverstone-2026/
- https://jaysbrickblog.com/reviews/review-lego-43022-scuderia-ferrari-hp-lewis-hamilton-helmet/
- https://www.poleposition.nl/de/12-lewis-hamilton-scuderia-ferrari-hp-2026-seizoen.html
- https://rtrsports.com/en/blog/formula-1-helmet-sponsor-maximizing-brand-visibility/
- Placement guide by asset_curator, from the Bell product photographs: `assets/brand/HAMILTON_HELMET.md`
- Open point: the chin mark. The Bell replica photographs show Shell V-Power, one replica listing shows ZYN. Not confirmed from a race photograph.

## 3. Calendar and results

| Field | Status | Source |
|---|---|---|
| Official event titles, dates, sprint weekends | V | https://www.formula1.com/en/racing/2026 |
| Lap counts, pole sitter and time, winner, podium, sprint winner, sprint laps | V | https://www.formula1.com/en/results/2026/races and the Wikipedia race pages below |
| Bahrain Grand Prix held at Sepang, Saudi Arabian Grand Prix cancelled | V | https://en.wikipedia.org/wiki/2026_Bahrain_Grand_Prix_in_Malaysia , https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship |
| Canada ran 68 of 70 laps, Sepang 55 of 56, Singapore sprint 20 of 21 | V | Race pages |
| Monaco third place (Hadjar, after the International Court of Appeal decision of 3 Sep 2026) | V | https://en.wikipedia.org/wiki/2026_Monaco_Grand_Prix , https://api.fia.com/sites/default/files/documents/ica-2026-06-07-08-09-2026-09-03-ica_decision_en-web_0.pdf |
| Sao Paulo pole 1:27.470 set in the wet, race fastest lap 1:12.689 | V | https://en.wikipedia.org/wiki/2026_S%C3%A3o_Paulo_Grand_Prix |
| Las Vegas qualifying (Verstappen on pole with 1:34.151, Antonelli fastest with 1:33.893 and a five place penalty) | V | https://en.wikipedia.org/wiki/2026_Las_Vegas_Grand_Prix |

`pole` is the driver who started first. `laps` is the scheduled distance. `real.lapsRun` appears only when a race ran short.

Race pages:

- https://en.wikipedia.org/wiki/2026_Australian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Chinese_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Japanese_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Miami_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Canadian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Monaco_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Barcelona-Catalunya_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Austrian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_British_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Belgian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Hungarian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Dutch_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Italian_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Spanish_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Azerbaijan_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Bahrain_Grand_Prix_in_Malaysia
- https://en.wikipedia.org/wiki/2026_Singapore_Grand_Prix
- https://en.wikipedia.org/wiki/2026_United_States_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Mexico_City_Grand_Prix
- https://en.wikipedia.org/wiki/2026_S%C3%A3o_Paulo_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Las_Vegas_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Qatar_Grand_Prix
- https://en.wikipedia.org/wiki/2026_Abu_Dhabi_Grand_Prix

## 4. Standings after Round 20

| Field | Status | Source |
|---|---|---|
| Drivers points | V | https://www.formula1.com/en/results/2026/drivers |
| Constructors points | V | https://www.formula1.com/en/results/2026/team |

The official tables give Leclerc 249 and Lawson 89. Some outlets print 251 and 87. Checks run on the file: drivers and constructors both total 2236, and every team total equals the sum of the points its drivers scored for it (Red Bull 415 = Verstappen 279 + Hadjar 122 + 14 scored by Lawson in Rounds 12 to 14).

## 5. Rules

| Fact | Status | Source |
|---|---|---|
| Qualifying with 22 cars: Q1 18, Q2 15, Q3 13 minutes, six eliminated in Q1 and in Q2, seven minute breaks. Q3 was 12 minutes in early drafts and many previews still print 12 | V | FIA Sporting Regulations Issue 09: https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_b_sporting_-_iss_09_-_2026-10-01.pdf , https://f1i.com/news/559931-fia-confirms-minor-change-to-2026-qualifying-format.html |
| Sprint Qualifying 12, 10 and 8 minutes, six out in SQ1 and in SQ2 | V | https://www.formula1.com/en/latest/article/the-beginners-guide-to-the-f1-sprint.55yJBEiF7vYkZEwSV9lZJ9.html |
| Sprint weekends, sprint points 8 to 1, no fastest lap point | V | https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship , https://www.formula1.com/en/racing/2026 |
| Sprint distance 100 km | V (derived) | Sprint lap counts on the race pages (19, 19, 23, 17, 24, 21) |
| Overtake Mode: within one second at the detection point (nominally the final corner), extra 0.5 MJ, usable on the following lap. Boost button. Straight Mode and Corner Mode | V | https://www.formula1.com/en/latest/article/f1-2026-regulations-explained-the-key-terms-for-formula-1s-new-for-2026-rules.3T5BU6TC9quGcIpGzoWkY0.3T5BU6TC9quGcIpGzoWkY0 , https://www.mclaren.com/racing/formula-1/2026/introducing-new-f1-terminology/ |
| Engine about 400 kW, MGU-K 350 kW, roughly 50/50, no MGU-H, minimum weight 768 kg, wheelbase 3400 mm, width 1900 mm | V | https://www.formula1.com/en/latest/article/from-smaller-cars-to-a-bigger-budget-cap-12-rule-changes-you-need-to-know-about-in.56uUTFhB0z5j3iZfhC0rGP.56uUTFhB0z5j3iZfhC0rGP , https://www.fia.com/news/new-era-competition-fia-showcases-future-focused-formula-1-regulations-2026-and-beyond |
| Miami changes: qualifying recharge limit 8 MJ to 7 MJ, super clipping 250 kW to 350 kW | V | https://www.formula1.com/en/latest/article/refinements-to-2026-f1-regulations-agreed-by-all-stakeholders.1xA0TRau0DvyId6R7oZjFv.1xA0TRau0DvyId6R7oZjFv.html |
| Cost cap 215 million US dollars | V | https://www.formula1.com/en/latest/article/explained-what-is-the-f1-cost-cap-and-why-has-it-gone-up.2tYtDIe5SbE5utjThctBT3.2tYtDIe5SbE5utjThctBT3 |
| Five dry compounds C1 to C5, three per event, 13 dry sets, 5 intermediate, 2 wet, two different dry compounds in a dry race | V | https://www.formula1.com/en/latest/article/the-beginners-guide-to-formula-1-tyres.61SvF0Kfg29UR2SPhakDqd , https://press.pirelli.com/the-range-of-compounds-for-the-2026-season-has-been-set/ |
| Two-compound rule: disqualification if broken, waived on wet tyres, not applied in Sprints | V (secondary sources) | https://f1-strategy.com/trivia-dack.html , https://f1thedata.com/rules |
| Pit lane limit 80 km/h, 60 km/h at Monaco, five seconds for speeding in a race | V | https://www.formula1.com/en/latest/article/explained-why-are-there-pit-lane-speed-limits-in-f1-and-how-are-they-measured.jc4jiWVsfbRhb62QomSf0 , https://api.fia.com/sites/default/files/documents/ica-2026-06-07-08-09-2026-09-03-ica_decision_en-web_0.pdf |
| Other 60 km/h pit lanes | Not confirmed | Secondary sources disagree (Melbourne, Zandvoort and Singapore are each named by one outlet). Only Monaco is stored. |
| Track limits: three strikes, black and white flag, five seconds on the fourth, ten on the fifth | V | https://www.fia.com/sites/default/files/2026_f1_driving_standards_guidelines.pdf , https://api.fia.com/sites/default/files/2026_f1_penalty_guidelines.pdf , https://www.crash.net/f1/news/1107526/1/no-kimi-antonelli-track-limits-penalty-leaves-more-questions-answers |
| Active aero disabled at Monaco | V | https://en.wikipedia.org/wiki/2026_Monaco_Grand_Prix (cites the formula1.com explainer of 4 June 2026) |
| `monaco.mandatoryTwoStops: false` | Not re-verified | Taken from earlier research notes. No source re-checked in the final pass. |
| `powerUnit.iceKW` 400, `totalKW` 750, `electricShare` 0.47 | E | Rounded from the "about 400 kW engine, 350 kW electric" description. |

## 6. 2027 moves

| Fact | Status | Source |
|---|---|---|
| Camara to a Haas race seat for 2027, replacing Ocon (announced 15 Oct 2026) | V | https://apnews.com/article/rafael-camara-haas-f1-f2fbef04937fa066638141ccba6e6536 |
| All other race seats unchanged (`GRID_2027`) | V | https://racingnews365.com/complete-f1-2027-confirmed-driver-line-ups , https://themotionreport.com/news/f1-2027-grid-who-drives-for-whom-at-every-team/ |
| Racing Bulls keep Lawson and Lindblad | V | https://www.skysports.com/f1/news/13610206/racing-bulls-confirm-liam-lawson-and-arvid-lindblad-as-2027-formula-1-driver-line-up |
| Further 2027 confirmations (Bottas, Bearman) | V | http://www.bbc.com/sport/formula1/articles/ck054q3g5jnpo , https://www.bbc.com/sport/formula1/articles/c804w7nxr61zo |
| Ocon has no announced 2027 seat | V (absence) | Not listed on any 2027 line-up above as of 21 Nov 2026. |
