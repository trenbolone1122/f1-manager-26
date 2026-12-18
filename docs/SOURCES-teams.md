# F1 Manager 26: team, rules, engine and facility sources

Data file: `js/data/paddock.js` (owner: fm_team_researcher). State of knowledge: 27 November 2026. The game starts on 16 February 2026, so team profiles describe each team as it stood going into the 2026 season. Later events (the 2025 cost cap findings, the 2030 engine framework, the 2026 results) are recorded as rules and context, not as opening conditions.

All money is integer US dollars. Team finances, prize money, facility costs and every prospect score are estimates and carry `est: true`. The values that come straight from a published regulation or FIA document are listed as "published" below.

Check: `node tests/fm_team_researcher-paddock.mjs`.

## RULES_FIN

| Field | Value | Status | Source |
|---|---|---|---|
| costCap 2026 | $215M for up to 24 races, plus $1.8M per extra race, indexed | published | [FIA Financial Regulations, Section D](https://api.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_d_financial_regulations_-_f1_teams_iss_04_-_2025-12-10_0.pdf), [Formula 1 explainer](https://www.formula1.com/en/latest/article/explained-what-is-the-f1-cost-cap-and-why-has-it-gone-up.2tYtDIe5SbE5utjThctBT3) |
| costCap 2027 | $215M, same base figure. No separate 2027 number has been published; the real figure will differ only by indexation | published base, indexation not modelled | same |
| capExclusions, capped, capex | Driver pay, the three highest paid staff, marketing, travel, property, HR, finance and legal, power unit supply and the rest. From 2026 the separate capital expenditure limit is gone and equipment counts through depreciation | published, wording simplified for display | Section D above, [Paddock Intel](https://www.paddockintel.com/f1-cost-cap-what-is-included-and-excluded/), [The Race](https://www.the-race.com/formula-1/formula1-cost-cap-fix-f1-williams-2027-2028/) |
| capBreach.precedents | Red Bull 2021: 1.6 percent over, $7M fine, 10 percent aero testing cut for 12 months. Williams 2025: 627,000 pounds over (0.48 percent), fine not published, 1.5 percent aero testing cut for 12 months. Alpine 2025: procedural breach, fine not published | published | [FIA summary, Red Bull](https://www.fia.com/sites/default/files/rbr_public_summary_aba_-_article_6.32_1.pdf), [Formula 1 on Williams and Alpine](https://www.formula1.com/en/latest/article/fia-confirm-williams-minor-overspend-breach-in-2025-cost-cap-review.12rGorQ1pzc6aH0LX2WdLZ), [Autosport](https://www.autosport.com/f1/news/williams-breaches-2025-f1-cost-cap-reveals-penalty/10877744/), [Reuters](https://www.reuters.com/sports/formula1/alpine-williams-breached-f1-cost-cap-rules-2025-2026-11-25/) |
| capBreach.minorFinePerPct, minorAtrCutPerPct | $4.4M and 6 points per percent over | estimate scaled from the cases above | same |
| atr.baseline | 320 runs, 80 wind-on hours, 400 occupancy hours, 2,000 CFD items, 6 MAUh per period; six periods a year | published | [FIA Operational Regulations, Section F](https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_f_operational_-_iss_07_-_2026-04-28.pdf) |
| atr.pct, newTeamPct | 70 percent for 1st, rising 5 points a place to 115 percent for 10th. 11th and a new team: 115 percent | published | Section F above, [RacingNews365](https://racingnews365.com/f1-2026-teams-wind-tunnel-time), [GPblog](https://www.gpblog.com/en/news/2026-wind-tunnel-allocation-time-who-gets-to-spend-more-hours), [The Race](https://www.the-race.com/formula-1/the-aero-restrictions-each-f1-team-will-face-in-2026/) |
| atr.h1_2026 | Coefficient of each team for January to June 2026, from the final 2025 order | published | same |
| prize.* | Share by position, pool size, 2025 payouts, historic and Ferrari columns | estimate. The Concorde Agreement is confidential; figures are press estimates | [PlanetF1](https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils), [RacingNews365](https://racingnews365.com/f1-prize-money-reveals-huge-multi-million-increases-in-2025), [Motorsport Week](https://www.motorsportweek.com/2025/12/18/how-much-prize-money-will-each-f1-team-receive-from-2025/), [The Race](https://www.the-race.com/formula-1/f1-2025-prize-money-split-revealed-mclaren-only-fourth.md), [Autosport on the Ferrari payment](https://www.autosport.com/f1/news/ferrari-set-to-keep-bonus-payment-in-new-f1-concorde-agreement-but-now-capped/10613538/), [Autosport on the Concorde Agreement](https://www.autosport.com/f1/news/spotlights-shift-to-fia-as-f1-teams-agree-to-partial-concorde-agreement/10703805/) |
| entryFee | 2026: $703,330 base, $7,030 a point, $8,438 a point for the champion. paid2026 per team from 2025 points | published | [PlanetF1](https://www.planetf1.com/news/mclaren-entry-fee-sky-rockets-for-f1-2026) |
| entryFee.antiDilution | $450M paid by Cadillac to the existing teams | reported | PlanetF1 above, [Autoweek](https://www.autoweek.com/racing/formula-1/a65256334/how-cadillac-f1-team-is-ramping-up-for-2026-entry-into-formula-1/) |
| superLicence | 11,842 euros base plus 2,392 euros a point | published in euros, dollar value estimated | [F1i](https://f1i.com/news/557081-norris-beats-max-again-this-time-on-f1s-costliest-bill.html) |
| puSupplyPrice | Customer supply capped at 22M euros in 2026 and 20.75M euros from 2027, indexed. Dollar values use 1.0822 dollars per euro | published in euros, dollar value estimated | [FIA General Provisions, Section A, Appendix A7](https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_a_general_provisions_-_iss_02_-_2026-02-27.pdf), [Flag and Clock](https://flagandclock.com/articles/2026-f1-v8-2030-agreement-in-principle-pu-governance-agreement-runs-to-2030/) |
| puCostCap | $190M for power unit makers, $148.5M for a new entrant before it races | published | [FIA Financial Regulations for PU Manufacturers, Section E](https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_e_financial_-_pu_manufacturers_-_iss_06_-_2026-06-25.pdf) |
| aduo | Catch-up mechanism. First 2026 review: Mercedes 2 to 4 percent behind the best engine (one extra upgrade in 2026 and in 2027); Audi, Ferrari and Honda more than 4 percent behind (two each). Second review: nothing more granted. Red Bull Ford is not named, so it is taken as the reference | published; relief amounts as reported | [FIA results](https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026), [Formula 1 explainer](https://www.formula1.com/en/latest/article/explained-what-is-f1s-aduo-engine-upgrade-system-and-how-will-it-work.2A67N47ntcdQbKhHOd7GdD) |
| future2030 | 2.1 litre turbo V8 with 200 kW electric power; two teams per maker; customer price about $18M; maker cost cap $190M in 2030 falling $7.5M a year to $160M in 2034; General Motors about $170M at first; current engines frozen from 2028 | reported framework, awaiting a World Motor Sport Council vote in December 2026 | [FIA](https://www.fia.com/news/v8-future-unanimous-agreement-reached-fias-2030-formula-1-power-unit-framework), [Motorsport.com](https://www.motorsport.com/f1/news/f1-set-to-reduce-customer-teams-as-key-2030-details-emerge/10877055/), [RacingNews365](https://racingnews365.com/f1-set-for-another-major-change-over-2030-engine-regulations), [BBC](https://bbc.com/sport/formula1/articles/cvj6l7nk611jo) |
| rookieFP1 | Four first practice sessions a team each season (two per car) for a driver with no more than two Grand Prix starts | published | [RacingNews365](https://racingnews365.com/every-fp1-rookie-driver-in-the-2026-f1-season), [The Race](https://www.the-race.com/formula-1/every-rookie-to-drive-in-fp1-in-f1-2026/) |

### Estimated prize money by position

Paid in the season after the result. `byPosition2025` is what the ten 2025 teams receive during 2026. `byPosition` is the eleven-team scale from 2027. Ferrari, Mercedes, Red Bull, McLaren and Williams receive fixed extra columns on top (`historic`, `heritage`).

| Position | 2025 result, paid 2026 | 2026 result onward, paid 2027 |
|---|---|---|
| 1 | $158M | $156M |
| 2 | $148M | $146M |
| 3 | $138M | $137M |
| 4 | $128M | $127M |
| 5 | $118M | $118M |
| 6 | $108M | $108M |
| 7 | $98M | $99M |
| 8 | $88M | $89M |
| 9 | $78M | $80M |
| 10 | $68M | $70M |
| 11 | n/a | $60M |

Fixed columns: ferrari $63M, mercedes $101M, redbull $68M, mclaren $17M, williams $4M; Ferrari team payment $63M.

## TEAM_PROFILE

How the numbers were built:

- **constructors2025, points2025**: real final 2025 standings (the same points the FIA used for the 2026 entry fees, [PlanetF1](https://www.planetf1.com/news/mclaren-entry-fee-sky-rockets-for-f1-2026)). Cadillac did not race in 2025.
- **prize2025**: the position payment for 2025 plus the team's fixed columns. Estimate.
- **budget**: estimated total 2026 spend of the chassis team, with driver pay and marketing inside and the power unit programme of works teams outside. Sized against the Forbes 2025 revenue estimates ([The Race](https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/), [Forbes](https://forbes.com/sites/brettknight/2026/11/20/most-valuable-formula-1-teams-2026-valuations-rev-up-in-new-era-of-profitability)), the $215M cost cap and, for Williams, its filed 2025 accounts. Estimate.
- **ownerFunding**: what the owner or works parent adds each year so that prize money plus sponsor income (`js/data/sponsors.js`) plus ownerFunding comes close to budget. It includes the value of owner brands that sponsors.js lists at zero (Red Bull, Ford, Mercedes-AMG, Honda, Audi, Alpine, Haas Automation, Cadillac). Estimate.
- **cash0**: opening cash for the game, about 9 to 15 percent of budget. Game value, estimate.
- **staffCount**: chassis-side headcount from the team-by-team table at [FormulaWeb Magazine](https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years). Ferrari, Audi, Racing Bulls, Cadillac and Haas are rounded figures there ("1,000+", "about 900" and so on).
- **facilities**: level 1 to 5 where 3 is the grid average, each with the real basis shown in the game. Pit crew levels follow the final 2025 DHL Fastest Pit Stop Award table ([DHL](https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025), [Sky Sports](https://www.skysports.com/f1/fastest-pit-stop)): Ferrari 559, McLaren 410, Red Bull 362, Racing Bulls 353, Mercedes 253, Sauber 195, Alpine 99, Williams 84, Aston Martin 53, Haas 53. Academy levels follow the size and record of each junior programme ([Feeder Series](https://feederseries.net/2026/03/02/how-does-f1-driver-academy-support-shift-as-drivers-rise-on-the-ladder/), [Wikipedia list](https://en.wikipedia.org/wiki/Driver_development_program)).
- **expectation**: the constructors' position a realistic board would ask for before the 2026 season, from the 2025 result, the resources above and the pre-season form guide. Game value.

| Team | 2025 pos | Budget | Owner funding | Prize paid 2026 | Cash | Staff | Board target | Owner |
|---|---|---|---|---|---|---|---|---|
| McLaren | 1 | $490M | $10M | $175M | $65M | 1246 | 2 | Mumtalakat (Bahrain) and CYVN Holdings (Abu Dhabi) |
| Ferrari | 4 | $590M | $10M | $254M | $70M | 1050 | 2 | Ferrari N.V. |
| Red Bull | 3 | $520M | $80M | $206M | $60M | 1100 | 3 | Red Bull GmbH |
| Mercedes | 2 | $590M | $10M | $249M | $70M | 1348 | 1 | Mercedes-Benz, INEOS and Toto Wolff, a third each |
| Aston Martin | 7 | $590M | $295M | $98M | $70M | 996 | 5 | Lawrence Stroll consortium |
| Williams | 5 | $340M | $70M | $122M | $40M | 1151 | 5 | Dorilton Capital |
| Audi | 9 | $420M | $180M | $78M | $60M | 900 | 8 | Audi AG, with the Qatar Investment Authority as minority shareholder |
| Alpine | 10 | $300M | $140M | $68M | $30M | 979 | 7 | Renault Group, with a 24 percent investor group |
| Haas | 8 | $215M | $65M | $88M | $20M | 400 | 8 | Gene Haas |
| Racing Bulls | 6 | $300M | $95M | $108M | $28M | 800 | 6 | Red Bull GmbH |
| Cadillac | new | $400M | $335M | $0M | $60M | 600 | 10 | TWG Motorsports and General Motors |

Aston Martin's budget, owner funding and opening cash are a game rule set at the user's request (level with the biggest budget on the grid), not an estimate of the real figures. $140M of the owner funding is an investment allowance (`invest`) that the player decides on; the estimate it replaced was $450M, $155M and $60M.

All money in this table is an estimate.

### McLaren

Double champions of 2025. Pays its way on prize money and a deep partner roster, so the owners add little cash.

| Facility | Level | Basis |
|---|---|---|
| Factory | 5 | McLaren Technology Centre, Woking, with in-house composites and machining. |
| Design office | 5 | The technical group under Rob Marshall and Peter Prodromou that won the 2024 and 2025 titles. |
| Wind tunnel | 5 | New in-house tunnel at Woking, running since October 2023 after years of renting Toyota's in Cologne. |
| Simulator | 5 | New driver-in-loop simulator from the same 2023 infrastructure programme. |
| Dyno and test rigs | 3 | Customer of Mercedes: gearbox and chassis rigs only, no power unit benches. |
| Pit crew training | 5 | Holds the pit stop world record, 1.80 s in Qatar 2023. Second in the 2025 pit stop award. |
| Driver academy | 4 | McLaren Driver Development Programme, relaunched in 2023 and led by Alessandro Alunni Bravi, with more than ten drivers. |
| Hospitality | 5 | McLaren Technology Centre client suites and the Team Hub paddock unit. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.planetf1.com/news/mclaren-entry-fee-sky-rockets-for-f1-2026
- https://www.mclaren.com/racing/formula-1/2023/inside-mclarens-state-of-the-art-new-wind-tunnel/
- https://www.mclaren.com/racing/formula-1/2026/how-our-driver-development-programme-has-levelled-up/
- https://www.guinnessworldrecords.com/world-records/108666-fastest-formula-one-pit-stop

### Ferrari

The best paid team in F1 thanks to its long-standing team payment. Prize money and partners cover almost all of the budget.

| Facility | Level | Basis |
|---|---|---|
| Factory | 5 | Gestione Sportiva at Maranello: chassis, power unit and gearbox under one roof, with Fiorano next door. |
| Design office | 5 | Technical office under Loic Serra. |
| Wind tunnel | 4 | Maranello tunnel from 1998, refitted with a new rolling road in 2024. |
| Simulator | 5 | New-generation simulator building opened at Maranello in 2021. |
| Dyno and test rigs | 5 | Full power unit and transmission test benches in house. |
| Pit crew training | 5 | Won the 2025 pit stop award by a wide margin. |
| Driver academy | 5 | Ferrari Driver Academy, which produced Leclerc and Bearman. |
| Hospitality | 5 | Maranello, Fiorano and the largest paddock hospitality programme in the sport. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.autosport.com/f1/news/ferrari-set-to-keep-bonus-payment-in-new-f1-concorde-agreement-but-now-capped/10613538/

### Red Bull

First season as its own power unit maker, with Ford. Red Bull GmbH funds the team as marketing.

| Facility | Level | Basis |
|---|---|---|
| Factory | 5 | Milton Keynes technology campus. |
| Design office | 5 | Technical office under Pierre Wache. |
| Wind tunnel | 3 | Still in the Bedford tunnel, a converted aircraft tunnel about 70 years old. Its replacement at Milton Keynes is still being built. |
| Simulator | 4 | Driver-in-loop simulator at Milton Keynes. Correlation was a stated weakness in 2024 and 2025. |
| Dyno and test rigs | 5 | Red Bull Powertrains, built from 2021 with new test benches for the Red Bull Ford power unit. |
| Pit crew training | 5 | Won the pit stop award seven years running to 2024. Third in 2025. |
| Driver academy | 5 | Red Bull Junior Team, the most productive academy in F1. |
| Hospitality | 5 | The Energy Station paddock building and the MK-7 events centre. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.motorsport.com/f1/news/red-bull-reveals-when-its-long-awaited-new-f1-wind-tunnel-will-be-operational/10869820/
- https://www.autosport.com/f1/news/when-red-bull-expects-to-start-using-its-long-awaited-new-f1-wind-tunnel/10870214/

### Mercedes

Pre-season favourite for the new rules. Runs at a profit, so shareholder funding is small.

| Facility | Level | Basis |
|---|---|---|
| Factory | 5 | Brackley campus, part-way through a 70 million pound redevelopment. |
| Design office | 5 | Technical office under James Allison. |
| Wind tunnel | 4 | Brackley tunnel from 2006, upgraded in 2012. Older than McLaren's and Aston Martin's but well correlated. |
| Simulator | 5 | Driver-in-loop simulator at Brackley. |
| Dyno and test rigs | 5 | Mercedes AMG High Performance Powertrains at Brixworth, the benchmark engine maker of the hybrid era. |
| Pit crew training | 4 | Fifth in the 2025 pit stop award, with reliable mid-two-second stops. |
| Driver academy | 5 | Junior programme that brought through Russell and Antonelli. |
| Hospitality | 5 | Brackley and one of the largest partner programmes in the paddock. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.mercedesamgf1.com/news/our-future-campus-vision
- https://www.mercedesamgf1.com/news/introducing-our-2026-junior-driver-line-up

### Aston Martin

The newest factory in F1 and a works Honda deal. The owners have invested heavily and expect a climb.

| Facility | Level | Basis |
|---|---|---|
| Factory | 5 | AMR Technology Campus at Silverstone: three new buildings, 37,000 square metres, about 200 million pounds. |
| Design office | 4 | Large technical group in a new building, led by Adrian Newey since March 2025. |
| Wind tunnel | 5 | New tunnel in the campus, running since spring 2025. |
| Simulator | 2 | Newey said in 2025 that the simulator was not correlating and could take two years to fix. |
| Dyno and test rigs | 4 | Works Honda partner with the Sakura benches, and now its own in-house gearbox. |
| Pit crew training | 2 | Joint last in the 2025 pit stop award. |
| Driver academy | 2 | Small driver academy, started in 2021. |
| Hospitality | 4 | New campus client areas and paddock unit. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://racingnews365.com/aston-martin-reduce-financial-loss-as-huge-f1-expansion-complete
- https://www.the-race.com/formula-1/inside-the-f1-factory-that-wooed-newey/
- https://www.the-race.com/formula-1/newey-exposes-key-aston-martin-weakness-that-may-take-two-years-to-fix/
- https://www.formula1.com/en/latest/article/exclusive-newey-on-improving-aston-martins-weak-tools-being-a-maverick-and.6nLB9FR36K357N4Gc5qMeR

### Williams

Fifth in 2025, its best result since 2017. Still catching up on tools and buildings, and still loss-making.

| Facility | Level | Basis |
|---|---|---|
| Factory | 3 | Grove, being rebuilt by Dorilton after years of missed investment. |
| Design office | 3 | Technical office under Pat Fry, rebuilt since 2023. |
| Wind tunnel | 4 | Grove tunnel from 2004, good enough that rivals rented it. The older second tunnel closed in 2025. |
| Simulator | 4 | New driver-in-loop simulator at Grove, signed off at the end of 2025. |
| Dyno and test rigs | 2 | New rigs and test beds are part of the Grove rebuild. Power unit and gearbox come from Mercedes. |
| Pit crew training | 3 | Eighth in the 2025 pit stop award. |
| Driver academy | 4 | Williams Driver Academy, which brought through Colapinto. |
| Hospitality | 3 | Grove conference centre and heritage collection. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.gpfans.com/en/f1-news/1091139/williams-f1-financial-results-2025-companies-house-analysis/
- https://www.planetf1.com/news/williams-2026-record-result-investment-rebuild
- https://www.williamsf1.com/articles/cc0334c1-062d-4661-991b-20c68ac0b7de/james-vowles-we-know-what-it-takes
- https://www.straitstimes.com/sport/from-struggle-to-speed-williams-f1-aims-to-win-races-become-profitable-by-2028

### Audi

The old Sauber team, bought outright by Audi. Its own power unit is brand new.

| Facility | Level | Basis |
|---|---|---|
| Factory | 3 | Hinwil, with a new campus under construction in the town, plus the Bicester technical centre opened in England in 2025. |
| Design office | 3 | Technical office under James Key, growing fast. |
| Wind tunnel | 4 | Hinwil tunnel from 2004, modernised for Audi. |
| Simulator | 2 | Old Sauber simulator. Its replacement is on order but needs a new building at Hinwil. |
| Dyno and test rigs | 5 | Audi Formula Racing at Neuburg an der Donau, with 22 test benches for the whole power unit. |
| Pit crew training | 3 | Sixth in the 2025 pit stop award as Sauber. |
| Driver academy | 2 | Audi Driver Development Programme, only just launched. |
| Hospitality | 4 | Audi brand experience and a new paddock unit. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://feederseries.net/2026/03/02/how-does-f1-driver-academy-support-shift-as-drivers-rise-on-the-ladder/
- https://www.formula1.com/en/latest/article/audi-reveals-new-formula-1-campus-plans-in-hinwil-to-help-attract-and-retain-world-class-talent.1FhTq3mnnSu3ol5Er4wXt8
- https://www.autosport.com/f1/news/audi-hinwil-facilities-need-expansion-to-fit-new-f1-simulator/10791449/
- https://www.the-race.com/formula-1/audi-reveals-plans-for-new-f1-team-base/

### Alpine

Last in 2025. Gave up its works engine for a customer deal to save money.

| Facility | Level | Basis |
|---|---|---|
| Factory | 4 | Enstone, a title-winning factory with steady upgrades. |
| Design office | 3 | Technical office under David Sanchez. |
| Wind tunnel | 3 | Enstone tunnel from 1998, updated since. |
| Simulator | 4 | Dynisma driver-in-loop simulator installed at Enstone in 2025. |
| Dyno and test rigs | 2 | Renault ended its F1 engine at Viry-Chatillon. Now a customer of Mercedes for power unit and gearbox. |
| Pit crew training | 3 | Seventh in the 2025 pit stop award. |
| Driver academy | 4 | Alpine Academy, with several drivers in Formula 2. |
| Hospitality | 3 | Enstone and a mid-size paddock unit. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.dynisma.com/news/bwt-alpine-formula-one-team-installs-dynisma-simulator-technology
- https://racingnews365.com/renault-agrees-sale-of-former-f1-engine-headquarters

### Haas

The smallest team, built on bought-in parts. Toyota is title partner and technical partner.

| Facility | Level | Basis |
|---|---|---|
| Factory | 2 | Small base at Banbury. Dallara builds the chassis in Italy. |
| Design office | 2 | Design office at Maranello, the smallest on the grid. |
| Wind tunnel | 3 | Rents Ferrari's tunnel at Maranello. |
| Simulator | 2 | Used Ferrari's simulator at Maranello. Its first own simulator, at Banbury through Toyota, is being installed. |
| Dyno and test rigs | 2 | Buys power unit, gearbox and suspension from Ferrari. |
| Pit crew training | 2 | Joint last in the 2025 pit stop award. |
| Driver academy | 2 | TGR Haas Driver Development Program, run with Toyota. |
| Hospitality | 2 | Smallest paddock unit. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.motorsportweek.com/2026/01/19/haas-reveals-major-toyota-update-that-cuts-significant-ferrari-tie/
- https://www.the-race.com/formula-1/toyotas-real-intentions-for-the-haas-f1-team/

### Racing Bulls

Red Bull's second team. Buys as many parts from Red Bull as the rules allow.

| Facility | Level | Basis |
|---|---|---|
| Factory | 3 | Faenza, with about 500 staff. |
| Design office | 3 | Technical office under Tim Goss. The aero group moved into a new building on Red Bull's Milton Keynes campus in January 2025. |
| Wind tunnel | 3 | Shares Red Bull's Bedford tunnel. |
| Simulator | 3 | Simulator at Milton Keynes. |
| Dyno and test rigs | 3 | Takes power unit, gearbox and rear suspension from Red Bull. |
| Pit crew training | 4 | Fourth in the 2025 pit stop award, ahead of Mercedes. |
| Driver academy | 4 | The proving ground for the Red Bull Junior Team. |
| Hospitality | 3 | Shares the Red Bull Energy Station. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils
- https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/
- https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025
- https://www.motorsportweek.com/2025/01/02/racing-bulls-moves-into-game-changing-new-aero-facility-on-red-bull-campus/

### Cadillac

A brand new team with no prize money from last season. The owners carry almost the whole budget.

| Facility | Level | Basis |
|---|---|---|
| Factory | 2 | Six buildings at Silverstone in use. Headquarters at Fishers, Indiana, under construction. |
| Design office | 3 | Technical office under Nick Chester and Pat Symonds, hired from across the grid. |
| Wind tunnel | 3 | Sole long-term use of Toyota's tunnel in Cologne, a flight away from the factory. |
| Simulator | 3 | General Motors driver-in-loop simulators at Charlotte. Its own simulator at Fishers is still to come. |
| Dyno and test rigs | 2 | Customer of Ferrari. The General Motors power unit plant in North Carolina is under construction. |
| Pit crew training | 2 | New crew with no race experience together. |
| Driver academy | 1 | No junior programme yet. Colton Herta is test driver while racing in Formula 2. |
| Hospitality | 3 | New paddock unit and General Motors guest programme. |

Sources:

- https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years
- https://feederseries.net/2026/03/02/how-does-f1-driver-academy-support-shift-as-drivers-rise-on-the-ladder/
- https://www.autosport.com/f1/news/how-cadillac-is-building-its-plane-while-flying-in-it-in-f1/10845456/
- https://au.motorsport.com/f1/news/enter-the-simulation-how-gm-tech-accelerated-cadillacs-f1-entry/10822108/
- https://www.the-race.com/formula-1/nine-things-weve-learned-about-cadillac-f1-teams-progress/
- https://www.autosport.com/f1/news/cadillac-to-run-f1-2026-operation-from-silverstone-while-us-base-under-construction/10760237/
- https://www.sportico.com/valuations/teams/2026/f1-team-values-ferrari-mercedes-1234958153/

## ENGINES

- **perf.power** of each current supplier equals `TEAMS[works team].perf.power` in `js/data/season.js`, so the two files cannot disagree. Energy, reliability and drivability are estimates that follow how each unit ran in 2026 (Mercedes the reference, Honda hit by vibration and battery failures).
- **customerFee** for current suppliers is the FIA price cap in dollars. For prospects it is a game estimate below the cap, since a newcomer would have to price in to win a customer.
- **capacity** is the most teams the maker would supply. The rules allow four without FIA approval; new makers (Red Bull Ford, Audi) cannot be forced to take customers; from 2030 the planned limit is two.
- **contracts** are the announced end years of customer deals ([F1 Salaries overview](https://f1salaries.com/articles/f1-engine-suppliers/)).
- **prospect.readiness and prospect.worksFunding** are estimates. Readiness follows whether the company has a hybrid racing engine programme, test benches and people today. Works funding is sized against what Audi, Honda and Ford are understood to put into their teams.
- **prospect.interest is a game assumption (update 5, 28 November 2026, the game owner's decision).** Every maker that is not in F1 as a power unit maker is assumed to want a way in, so Toyota, Porsche, BMW, Hyundai, BYD, Renault, Lamborghini and Rivian all carry 85 to 95, and the game keeps it there through a career. This is not what most of them say in real life: the real position of each company is recorded in its section below and in the `notes` field of the data. Before update 5 the scores followed those statements (Toyota 50, Porsche 30, BMW 15, Hyundai 40, BYD 35, Renault 8, Lamborghini 8). The text shown in the game (`prospect.basis`) keeps to each maker's real history and capability and no longer quotes the refusals, because it sits next to the assumed interest.

| Engine | Status | Teams | Power | Energy | Reliability | Drivability | Fee | Capacity | Interest | Readiness | Works funding |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Mercedes | supplier | mercedes, mclaren, williams, alpine | 97 | 95 | 93 | 94 | $23.8M | 4 |  |  |  |
| Ferrari | supplier | ferrari, haas, cadillac | 93 | 92 | 93 | 90 | $23.8M | 3 |  |  |  |
| Red Bull Ford | supplier | redbull, racingbulls | 92 | 93 | 90 | 91 | $23.8M | 3 |  |  |  |
| Honda | supplier | astonmartin | 76 | 78 | 55 | 72 | $23.8M | 2 |  |  |  |
| Audi | supplier | audi | 86 | 84 | 85 | 80 | $23.8M | 2 |  |  |  |
| Cadillac (GM) | prospect | none | 86 | 85 | 80 | 82 | $23.8M | 2 | 100 | 55 | $120M |
| Toyota | prospect | none | 88 | 90 | 88 | 86 | $22M | 2 | 92 (assumed) | 58 | $110M |
| Porsche | prospect | none | 89 | 88 | 86 | 86 | $22M | 2 | 90 (assumed) | 50 | $120M |
| BMW | prospect | none | 87 | 87 | 87 | 85 | $22M | 2 | 86 (assumed) | 40 | $115M |
| Hyundai | prospect | none | 84 | 85 | 84 | 82 | $21M | 2 | 92 (assumed) | 25 | $100M |
| BYD | prospect | none | 80 | 90 | 78 | 78 | $21M | 1 | 90 (assumed) | 10 | $130M |
| Renault | prospect | none | 86 | 84 | 82 | 84 | $21M | 2 | 85 (assumed) | 40 | $70M |
| Lamborghini | prospect | none | 85 | 82 | 80 | 82 | $21M | 1 | 86 (assumed) | 20 | $60M |
| Rivian | prospect | none | 79 | 89 | 76 | 79 | $21M | 1 | 90 (assumed) | 12 | $90M |

### Mercedes

The benchmark power unit. Supplies four teams, the most the rules allow without FIA approval.

Sources:

- https://f1salaries.com/articles/f1-engine-suppliers/
- https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026
- https://www.motorsport.com/f1/news/f1-set-to-reduce-customer-teams-as-key-2030-details-emerge/10877055/

### Ferrari

Supplies Haas, and Cadillac until the General Motors unit is ready.

Sources:

- https://f1salaries.com/articles/f1-engine-suppliers/
- https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026

### Red Bull Ford

Red Bull's first own power unit, with Ford on the electrical side. As a new maker it cannot be forced to take customers.

Sources:

- https://f1salaries.com/articles/f1-engine-suppliers/

### Honda

Exclusive works partner of Aston Martin. Its new unit started well behind: severe vibration, battery failures and a power deficit.

Sources:

- https://f1salaries.com/articles/f1-engine-suppliers/
- https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026
- https://racingnews365.com/honda-announce-major-f1-shake-up-amid-miserable-first-aston-martin-season
- https://racingnews365.com/f1-boss-at-wits-end-over-chronic-reliability-issues-which-have-wrecked-season

### Audi

A new power unit maker with no customer yet. F1 would like it to take one.

Sources:

- https://f1salaries.com/articles/f1-engine-suppliers/
- https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026
- https://www.motorsport.com/f1/news/f1-set-to-reduce-customer-teams-as-key-2030-details-emerge/10877055/

### Cadillac (General Motors)

General Motors and TWG formed GM Performance Power Units in 2025 to build Cadillac's own engine. It is building its plant near Charlotte.

Approved by the FIA as a supplier from 2029. Cadillac plans the debut for 2030, with the next set of engine rules.

Sources:

- https://api.fia.com/news/fia-approves-gm-performance-power-units-official-power-unit-supplier
- https://www.motorsport.com/f1/news/cadillac-confirms-gm-will-introduce-its-own-f1-power-unit-a-year-later-than-initially-planned/10875798/
- https://grandepremio.com/en/f1/cadillac-reveals-opening-date-for-us-built-f1-engine-factory-as-gm-accelerates-2029-plans/
- https://www.motorsport.com/f1/news/f1-set-to-reduce-customer-teams-as-key-2030-details-emerge/10877055/

### Toyota

Left F1 in 2009. Technical partner of Haas since 2024 and now its title partner. It has a wind tunnel in Cologne and a hybrid Le Mans programme, the closest thing outside F1 to a current power unit.

Real position: Toyota says it has no plan for an engine or a works team. The interest of 92 is a game assumption.

Sources:

- https://www.autosport.com/f1/news/toyota-insists-no-plan-for-f1-engine-or-works-team-return/10662083
- https://www.the-race.com/formula-1/toyotas-real-intentions-for-the-haas-f1-team/

### Porsche

Agreed to buy half of Red Bull's F1 business for 2026, then saw the deal collapse in September 2022. Talks with other teams led nowhere. It wanted in badly enough to sign once.

Real position: the project was shelved and the Volkswagen Group's place is held by Audi. The interest of 90 is a game assumption.

Sources:

- https://www.autosport.com/f1/news/porsche-puts-f1-entry-on-hold-as-mclaren-idea-also-leads-nowhere/10449483

### BMW

Won races with Williams and its own BMW Sauber team, then left in 2009. Its racing today is in sportscars, with a hybrid prototype in the World Endurance Championship and IMSA.

Real position: BMW has said more than once that it is not interested and that sportscar racing suits it better. The interest of 86 is a game assumption.

Sources:

- https://www.motorsport.com/f1/news/bmw-explains-why-its-not-interested-in-f1-entry-wec-and-imsa-are-better-for-us/10850004/

### Hyundai

Never raced in F1. Its Genesis brand weighed F1 before it chose Le Mans prototypes, and its motorsport boss Cyril Abiteboul once ran the Renault F1 team. An engine of its own would start from a clean sheet.

Real position: Abiteboul has played the F1 rumours down and says an F1 engine is years away. The interest of 92 is a game assumption; the low readiness is not.

Sources:

- https://www.motorsport.com/wec/news/why-genesis-evaluated-f1-programme-but-chose-wec/10679437/
- https://www.grandprix.com/news/abiteboul-plays-down-wild-hyundai-to-f1-rumours.html

### BYD

The FIA president has said that BYD told him it wants a team of its own in Formula 1. It builds its own batteries and electric motors, but has no racing engine programme.

Real position: BYD has spoken of its own team, not of buying one or of a works partnership, and has made no formal entry. Its interest in a works partnership (90) is a game assumption.

Sources:

- https://www.the-race.com/formula-1/byd-has-to-make-serious-offer-to-become-f1s-12th-team/
- https://electrek.co/2026/11/10/byd-geely-fia-talks-12th-f1-team/

### Renault

Twelve constructors' titles as an engine maker. Stopped its F1 engine at the end of 2025 and agreed to sell the Viry-Chatillon works to Dumarey Group. It still owns the Alpine team.

Real position: its chief executive has ruled out a return as an engine maker. The interest of 85 is a game assumption.

Sources:

- https://www.reuters.com/sports/formula1/alpine-building-foundations-f1-success-says-renault-boss-2026-07-07/
- https://www.grandprix.com/news/alpine-rules-out-renault-engine-return.html
- https://racingnews365.com/renault-agrees-sale-of-former-f1-engine-headquarters
- https://newmobility.news/en/2026/10/23/belgian-dumarey-buys-renaults-f1-engine-legacy-aims-for-2029-comeback/

### Lamborghini

Supplied V12 engines to Larrousse, Lotus, Ligier and Minardi from 1989 to 1993. Part of the Volkswagen Group, whose place in F1 is held by Audi.

Real position: its chief executive says F1 is not in its plans. The interest of 86 is a game assumption.

Sources:

- https://www.topgear.com/car-news/formula-one/lamborghini-isnt-interested-entering-formula-one

### Rivian

Added in update 5 at the game owner's request. Has never built a combustion engine or raced in a circuit series. It designs its own electric drive units, battery packs and vehicle software, and holds the production truck record at Pikes Peak.

What is real:

- Based in Irvine, California, founded in 2009, builds its vehicles in Normal, Illinois ([Wikipedia](https://en.wikipedia.org/wiki/Rivian)).
- Designs and builds its Enduro drive unit in house, motor, gearbox and inverter included ([Autoweek](https://www.autoweek.com/news/a44950242/rivian-dual-motor-powertrain-drive-review/)).
- Its electrical architecture and software are the basis of a joint venture with the Volkswagen Group worth up to $5.8 billion ([Volkswagen Group](https://www.volkswagen-group.com/en/press-releases/faster-leaner-more-efficient-rivian-and-volkswagen-group-announce-the-launch-of-their-joint-venture-18828)).
- Its only competition record is on a hill: a Rivian test engineer set the production truck record at Pikes Peak in an R1T in 2023 and beat it in 2024 ([Rivian](https://rivian.com/stories/r1t-pikes-peak-race)).

What is a game assumption (all of it flagged `est: true`):

- Rivian has said nothing about Formula 1. Its interest (90) follows the update 5 rule that every maker outside the sport wants in.
- Readiness 12: no combustion engine, no racing department, no F1 test benches. Only BYD (10) starts lower. In the game this gives the widest spread of first-season outcomes.
- Projected first unit: power 79, energy recovery 89, reliability 76, drivability 79. The pattern follows BYD (80, 90, 78, 78): strong on the electrical half of the power unit, weak on the engine and on reliability.
- Works funding $90M a year: below Hyundai ($100M) and BYD ($130M), because Rivian is a smaller company that lost $3.6 billion in 2025 (figure from the Wikipedia page above).
- Capacity 1: it would build for its works team only.

Sources:

- https://rivian.com/stories/r1t-pikes-peak-race
- https://www.autoweek.com/news/a44950242/rivian-dual-motor-powertrain-drive-review/
- https://www.volkswagen-group.com/en/press-releases/faster-leaner-more-efficient-rivian-and-volkswagen-group-announce-the-launch-of-their-joint-venture-18828
- https://en.wikipedia.org/wiki/Rivian

### Considered and left out

- **Volkswagen and Bentley**: no defensible F1 link. The Volkswagen Group's place is taken by Audi, and Bentley has never had an F1 programme. Not in the list.
- **Geely**: named with BYD by the FIA president as having held talks, with nothing more on the record ([The Race](https://www.the-race.com/formula-1/byd-has-to-make-serious-offer-to-become-f1s-12th-team/)). Not in the list.
- **Dumarey Group**: buying Renault's Viry-Chatillon engine works and has spoken of supplying an F1 team around 2029 or 2030, but has no programme ([New Mobility News](https://newmobility.news/en/2026/10/23/belgian-dumarey-buys-renaults-f1-engine-legacy-aims-for-2029-comeback/)). Mentioned under Renault only.
- **Lamborghini, BMW and Renault** are kept because the brief asked for them or they have a real F1 engine history. Their interest scores were low until update 5 to reflect what their management says; they are now high by the game assumption described at the top of this section.

## FACILITIES

The catalogue is a game model. Costs and build times are estimates set to real scale from these anchors:

- Aston Martin's Silverstone campus: about 200 million pounds for three buildings and a wind tunnel, built from 2021 to 2025 ([The Race](https://www.the-race.com/formula-1/inside-the-f1-factory-that-wooed-newey/), [RacingNews365](https://racingnews365.com/aston-martin-reduce-financial-loss-as-huge-f1-expansion-complete)).
- New wind tunnels: McLaren's took from 2019 to October 2023 ([McLaren](https://www.mclaren.com/racing/formula-1/2023/inside-mclarens-state-of-the-art-new-wind-tunnel/)); Red Bull's is due online during 2027 ([Motorsport.com](https://www.motorsport.com/f1/news/red-bull-reveals-when-its-long-awaited-new-f1-wind-tunnel-will-be-operational/10869820/)).
- Simulators: Williams' new driver-in-loop simulator, reported at 15 to 20 million pounds ([Williams](https://www.williamsf1.com/articles/cc0334c1-062d-4661-991b-20c68ac0b7de/james-vowles-we-know-what-it-takes), [The Straits Times](https://www.straitstimes.com/sport/from-struggle-to-speed-williams-f1-aims-to-win-races-become-profitable-by-2028)); Alpine's Dynisma installation ([Dynisma](https://www.dynisma.com/news/bwt-alpine-formula-one-team-installs-dynisma-simulator-technology)).
- Factory programmes: Williams' $41M Grove redevelopment ([PlanetF1](https://www.planetf1.com/news/williams-2026-record-result-investment-rebuild)) and 37.4 million pounds of capital spending in 2025 ([GPFans](https://www.gpfans.com/en/f1-news/1091139/williams-f1-financial-results-2025-companies-house-analysis/)); Mercedes' 70 million pound Brackley campus ([Mercedes](https://www.mercedesamgf1.com/news/our-future-campus-vision)); Audi's Hinwil campus, opening in stages from 2026 to 2030 ([Formula 1](https://www.formula1.com/en/latest/article/audi-reveals-new-formula-1-campus-plans-in-hinwil-to-help-attract-and-retain-world-class-talent.1FhTq3mnnSu3ol5Er4wXt8)).

`cost` is the price of the step up to that level. `upkeep` is the yearly running cost at that level. `capShare` is the share of the build cost that counts against the cost cap: equipment counts through depreciation, land and buildings do not, and the academy and hospitality are outside the cap altogether. `mult` is the suggested multiplier for each effect at that level (level 3 is 1.00).

| Facility | Effects | Cost by level | Build days by level | Upkeep by level | Cap share |
|---|---|---|---|---|---|
| Factory | buildSpeed, reliability | $18M, $22M, $32M, $45M, $60M | 150, 180, 270, 365, 540 | $4M, $6M, $9M, $12M, $16M | 15 percent |
| Design office | designSpeed, aeroGain | $8M, $10M, $15M, $22M, $32M | 60, 90, 120, 180, 240 | $3M, $4M, $6M, $8M, $11M | 20 percent |
| Wind tunnel | aeroGain, correlation | $15M, $18M, $28M, $42M, $65M | 150, 180, 270, 365, 600 | $3M, $4M, $6M, $8M, $10M | 20 percent |
| Simulator | setup, correlation, driverDev | $6M, $8M, $12M, $18M, $26M | 60, 90, 150, 210, 300 | $1.5M, $2M, $3M, $4M, $5.5M | 20 percent |
| Dyno and test rigs | reliability, buildSpeed | $9M, $12M, $18M, $28M, $40M | 90, 120, 180, 240, 330 | $2M, $3M, $4.5M, $6M, $8M | 20 percent |
| Pit crew training | pitStop | $2M, $3M, $5M, $8M, $12M | 30, 45, 60, 90, 120 | $0.5M, $0.8M, $1.2M, $1.8M, $2.5M | 20 percent |
| Driver academy | driverDev, scouting | $4M, $6M, $10M, $15M, $22M | 45, 60, 90, 120, 180 | $2M, $4M, $7M, $11M, $16M | 0 percent |
| Hospitality | sponsorAppeal | $6M, $8M, $14M, $22M, $35M | 60, 90, 120, 180, 240 | $2M, $3M, $5M, $8M, $12M | 0 percent |

## Known gaps

- No 2027 cost cap figure has been published beyond the indexed $215M base.
- Prize money is confidential. The table reproduces the press estimates for 2025 and scales the pool by 5 percent a year.
- The FIA did not publish the Williams and Alpine fines for 2025.
- Team budgets, owner funding and cash are estimates. Only Williams' accounts were checked line by line.
- Simulator, design office and hospitality levels rest on fewer hard facts than the factory, wind tunnel and pit crew levels.
