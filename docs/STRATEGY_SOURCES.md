# Race strategy: data and sources

The strategy screen, the in-race pit wall and the AI drivers all read `js/data/strategy.js`. This file lists where every entry comes from and what is an estimate. It is generated from the data file by `node dev/f1_strategy_engineer-docs.mjs`.

## What the data is

- **Compounds.** The Pirelli nomination for the race: which C-number was the Hard, the Medium and the Soft. The game calls them H, M and S.
- **Plans.** Strategies Pirelli predicted before the race, or that the field ran, with one real lap range per stop. `pirelli` is the pre-race prediction, `race` is what was run, `briefing` is the pre-race expectation published by f1-strategy.com from Pirelli and Formula 1 material. `rule` marks laps that follow from a stint-length limit for a race that has not been run yet (Lusail 2026).
- **Races.** What happened: the winner, the compounds and the laps of the stops that counted.
- **Pit lane time loss, undercut, Safety Car likelihood, tyre notes.** As published. Where no figure was published the field is marked `estimated: true` in the data and "estimated" below and on the strategy screen.
- The 2026 season is used where the race has been run. 2025 is the reference for the others and for context.

## How the game uses it

- Real lap numbers are scaled to the length of your race (lap x your laps / real laps). The best lap inside the scaled window is chosen with the plan model in `js/strategy.js` (`planLapCost`): the tyre figures of `tyreModel` in `js/sim.js`, followed through each lap at the wear of the car you drive, with the steep loss of grip the driven car has once a tyre is past its life.
- **Wear factor.** The game has one Soft, one Medium and one Hard for every circuit. So that the real plans work on them, each circuit has a wear multiplier between 0.3 and 1.6, found by scanning for the value at which the main real plan lasts on its tyres, is as close as possible to the quickest plan, and has the right number of stops at every race length. Sepang is set by hand to 1.05, because no value lets the briefing plan (14 laps on Softs, then two sets of Hards) be the quickest. It applies to races driven with a strategy. Sprints, no-stop short races and simulated races are unchanged. The values are in the table below.
- **Tyres must last.** Plans are rated for the wear of the car you drive (wear scale x circuit x your driver, plus 6% in hand). A plan is only offered, to you and to the AI, if no stint runs more than 0.3 of a lap past the life of its tyres. A real window is widened by up to two laps if that is what it takes. A real plan that still does not fit at your distance is left out. The game tyre model's own plans use at most 93% of the life of each set, so a messy lap or two does not ask for one more stop.
- **Recommended plan.** The quickest plan whose tyres last. A real plan is preferred if it is within max(1.5 s, 7% of the laps in seconds) of the quickest, and the real favourite is preferred among real plans within max(1.5 s, 4% of the laps). If the game tyre model finds something quicker than that, or no real plan lasts, its plan is added, labelled "Game tyre model, not a real plan", and recommended. Times shown on the other cards are against the recommended plan.
- **Eased wear.** Where even the best plan with the allowed number of stops (one in a short race, two otherwise) would not last, as in a five-lap race at a two-stop circuit, wear is eased until it does, and the screen says so.
- **In the race.** The pit wall measures the wear of your tyres every lap. If they will not reach the planned lap, or the flag, it brings the stop forward or adds one, and tells you once.
- **Short races.** Below 24% of the real distance the screen offers the real stop plans, with the normal two-compound rule for you and the field, and a "No stop" option that keeps the short-race rules (eased wear, nobody has to stop).
- **Sprints.** No mandatory stop. The options are the three compounds to the flag.
- **AI drivers.** Each takes one of the same real plans, the main one most often, with the stop lap spread across the real window. Where the game tyre model plan is clearly quicker than every real plan at your distance (a five-lap race at a two-stop circuit, for one), the AI may take that plan as well, so the field does not make stops that cost more than they give.
- **Not modelled.** There is no Safety Car on track, so the Safety Car likelihood is information only and the pit wall does not react to one. The pit wall reacts to tyre wear, to a close rival stopping (where the undercut is not weak) and to traffic at the pit exit.

## Known conflicts between sources

- **Spa 2026.** Pirelli reports the winner finishing on the Hard, f1-strategy.com on the Soft. The data follows Pirelli.
- **Zandvoort.** Pirelli lists C2, C3, C4. f1-strategy.com lists C1, C2, C3. The data follows Pirelli.
- **Monza 2026.** The Virtual Safety Car is on lap 28 in one report and lap 29 in Pirelli's.
- **Barcelona 2026.** Hamilton's second stop is on lap 27 in the official pit stop summary and on f1-strategy.com, and on lap 28 (his out-lap) in several race reports. The data follows the pit stop summary: laps 11, 27 and 41.
- **Monaco 2026.** The late Safety Car is on lap 50 in Pirelli's report and laps 58 to 60 on f1-strategy.com.

## Compound nominations (all circuits)

- https://press.pirelli.com/complete-f1-tyre-range-for-the-first-three-grands-prix-of-2026/
- https://press.pirelli.com/the-softest-trio-for-the-challenges-of-miami-and-montreal/
- https://press.pirelli.com/the-tyre-compound-selections-for-monte-carlo-and-barcelona/
- https://press.pirelli.com/the-full-pirelli-range-for-spielberg-and-silverstone
- https://press.pirelli.com/the-compounds-selected-for-belgium-and-hungary/
- https://press.pirelli.com/tyre-compounds-selected-for-zandvoort-monza-and-madrid/
- https://press.pirelli.com/tyre-compound-selections-for-baku-sepang-and-singapore/
- https://press.pirelli.com/the-compound-selection-for-austin-mexico-city-and-so-paulo/
- https://press.pirelli.com/tyre-compounds-selected-for-the-final-three-races-of-the-season/
- https://press.pirelli.com/the-range-of-compounds-for-the-2026-season-has-been-set/

## Circuits

| Circuit | Data year | H / M / S | Pit loss | Undercut | Safety Car | Wear factor |
|---|---|---|---|---|---|---|
| Australian Grand Prix (`albert-park`) | 2026 | C3 / C4 / C5 | 23.3 s | medium (estimated) | high | 0.75 |
| Chinese Grand Prix (`shanghai`) | 2026 | C2 / C3 / C4 | 23.7 s | medium (estimated) | medium (estimated) | 0.65 |
| Japanese Grand Prix (`suzuka`) | 2026 | C1 / C2 / C3 | 23.8 s | strong | medium | 0.7 |
| Miami Grand Prix (`miami`) | 2026 | C3 / C4 / C5 | 19.6 s | strong | medium (estimated) | 0.7 |
| Canadian Grand Prix (`montreal`) | 2026 | C3 / C4 / C5 | 20.5 s | medium (estimated) | high (estimated) | 0.5 |
| Monaco Grand Prix (`monaco`) | 2026 | C3 / C4 / C5 | 22.5 s | medium | high (estimated) | 0.7 |
| Barcelona-Catalunya Grand Prix (`barcelona`) | 2026 | C2 / C3 / C4 | 23 s | strong | low (estimated) | 0.9 |
| Austrian Grand Prix (`red-bull-ring`) | 2026 | C3 / C4 / C5 | 20 s (estimated) | strong | medium (estimated) | 1.05 |
| British Grand Prix (`silverstone`) | 2026 | C1 / C2 / C3 | 20 s | weak | medium (estimated) | 0.55 |
| Belgian Grand Prix (`spa`) | 2026 | C2 / C3 / C4 | 22.8 s | medium | medium (estimated) | 0.85 |
| Hungarian Grand Prix (`hungaroring`) | 2026 | C3 / C4 / C5 | 22.7 s | weak | low (estimated) | 1 |
| Dutch Grand Prix (`zandvoort`) | 2026 | C2 / C3 / C4 | 20 s (estimated) | medium (estimated) | medium (estimated) | 0.7 |
| Italian Grand Prix (`monza`) | 2026 | C3 / C4 / C5 | 23 s (estimated) | weak (estimated) | medium (estimated) | 0.75 |
| Spanish Grand Prix (`madring`) | 2026 | C2 / C3 / C4 | 24.2 s | medium (estimated) | medium (estimated) | 0.75 |
| Azerbaijan Grand Prix (`baku`) | 2026 | C3 / C4 / C5 | 25.8 s | weak | high (estimated) | 0.75 |
| Bahrain Grand Prix in Malaysia (`sepang`) | 2026 | C2 / C3 / C4 | 23.7 s | strong (estimated) | medium (estimated) | 1.05 |
| Singapore Grand Prix (`marina-bay`) | 2026 | C3 / C4 / C5 | 24.4 s | weak (estimated) | high | 0.3 |
| United States Grand Prix (`cota`) | 2026 | C2 / C3 / C4 | 21.2 s | medium (estimated) | medium (estimated) | 0.4 |
| Mexico City Grand Prix (`mexico-city`) | 2026 | C3 / C4 / C5 | 24.5 s | weak | medium (estimated) | 0.3 |
| Sao Paulo Grand Prix (`interlagos`) | 2026 | C3 / C4 / C5 | 21.8 s | strong | high | 0.5 |
| Las Vegas Grand Prix (`las-vegas`) | 2026 | C3 / C4 / C5 | 21 s (estimated) | weak (estimated) | high (estimated) | 0.75 |
| Qatar Grand Prix (`lusail`) | 2026 | C1 / C2 / C3 | 26 s (estimated) | medium (estimated) | high | 1 |
| Abu Dhabi Grand Prix (`yas-marina`) | 2025 | C3 / C4 / C5 | 21.5 s (estimated) | medium (estimated) | low (estimated) | 1 |
| Bahrain Grand Prix (`sakhir`) | 2025 | C1 / C2 / C3 | 21 s (estimated) | strong | medium (estimated) | 1.2 |
| Saudi Arabian Grand Prix (`jeddah`) | 2025 | C3 / C4 / C5 | 20 s (estimated) | medium (estimated) | high (estimated) | 1 |

### Australian Grand Prix (`albert-park`)

Low degradation makes one stop the quick way. In 2026 the Hard ran 46 laps and nine drivers stopped once, seven twice. Real distance 58 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 20 to 26 (pirelli). Pirelli's quickest plan. George Russell won on Medium then Hard in 2026.
- Soft, Hard, stop on laps 15 to 21 (pirelli). More grip off the line, then an early stop and a long Hard stint.
- Medium, Hard, Medium, stops on laps 14 to 20 and 38 to 44 (pirelli, window estimated). The attacking two-stop. Lando Norris and six others stopped twice in 2026.

Races:
- 2026: George Russell won on Medium, Hard, stopping on lap 12. Stopped under the lap 12 Virtual Safety Car and ran 46 laps on the Hard. Leclerc stopped on lap 25, Hamilton on lap 28. Nine one-stoppers, seven two-stoppers, two three-stoppers.
- 2025 (wet): Lando Norris won. Wet race run mostly on Intermediates.

Estimated: undercut strength, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-australian-gp.html
- https://press.pirelli.com/russell-wins-the-australian-gp-after-a-spectacular-opening-phase/
- https://press.pirelli.com/melbourne-writes-the-first-chapter-of-the-new-f1-season/
- https://press.pirelli.com/complete-f1-tyre-range-for-the-first-three-grands-prix-of-2026/

### Chinese Grand Prix (`shanghai`)

A one-stop race with a long final stint on the Hard. Ten drivers ran more than 45 laps on one set in 2026. Real distance 56 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 17 to 23 (pirelli). Pirelli's quickest plan. The whole top seven ran Medium then Hard in 2026.
- Soft, Hard, stop on laps 15 to 21 (pirelli). Soft for the start, then an earlier stop for the Hard.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 10. Stopped under the lap 10 Safety Car and ran 46 laps on the Hard.
- 2025: Oscar Piastri won on Medium, Hard. One stop for most. The podium finishers stopped on laps 14 and 15.

Sprint: 19 laps, most started on the Medium. Pirelli named the Medium the most likely Sprint tyre here in 2025, and every driver started on it.

Estimated: undercut strength, Safety Car likelihood.

Sources:
- https://f1-strategy.com/aftermath/2026-chinese-gp.html
- https://press.pirelli.com/kimi-antonelli-claims-his-first-grand-prix-victory/
- https://press.pirelli.com/the-first-sprint-of-the-season-in-shanghai/
- https://press.pirelli.com/tagfeed/en/tags/2025__chinese__grand__prix
- https://press.pirelli.com/complete-f1-tyre-range-for-the-first-three-grands-prix-of-2026/

### Japanese Grand Prix (`suzuka`)

High loads but durable tyres: one stop, Medium to Hard, around lap 20. Nearly the whole field did it in 2025 and 2026. Real distance 53 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 15 to 21 (pirelli). Pirelli's quickest plan. 21 of 22 cars started on Medium in 2026.
- Soft, Hard, stop on laps 13 to 19 (pirelli). Almost as quick on paper, with a better launch.
- Medium, Soft, stop on laps 31 to 35 (race, window estimated). A long first stint, then Softs. Sainz and Lawson ran Mediums to lap 33 in 2025.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 22. Stopped under the lap 22 Safety Car. Norris, Leclerc and Piastri had stopped on laps 16 to 18.
- 2025: Max Verstappen won on Medium, Hard. The podium finishers all changed Medium for Hard around lap 20.

Estimated: some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-japanese-gp.html
- https://press.pirelli.com/second-consecutive-grand-prix-victory-for-antonelli/
- https://press.pirelli.com/the-suzuka-challenge-with-the-hardest-trio-in-the-range/
- https://press.pirelli.com/tagfeed/en/tags/2025__japanese__grand__prix
- https://press.pirelli.com/complete-f1-tyre-range-for-the-first-three-grands-prix-of-2026/

### Miami Grand Prix (`miami`)

One stop is quickest and two stops cost about 10 seconds. The stop comes just before half distance. Real distance 57 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 22 to 28 (pirelli). Pirelli's quickest plan. Kimi Antonelli won with a stop on lap 26.
- Soft, Hard, stop on laps 16 to 22 (pirelli). A valid alternative: Soft start and an earlier stop.
- Medium, Soft, stop on laps 32 to 38 (pirelli). A long first stint, then Softs for the run to the flag.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 26. Norris stopped on lap 27 and Piastri on lap 28. Almost every strategy was a one-stop.
- 2025: A straightforward one-stop on Medium and Hard with the stop around half distance.

Sprint: 19 laps, most started on the Medium. Most of the field ran the 2026 Sprint on Mediums.

Estimated: Safety Car likelihood.

Sources:
- https://f1-strategy.com/aftermath/2026-miami-gp.html
- https://press.pirelli.com/antonelli-wins-again-in-miami-three-consecutive-victories-for-the-italian/
- https://press.pirelli.com/tagfeed/en/tags/2026__miami__grand__prix
- https://press.pirelli.com/tagfeed/en/tags/2025__miami__grand__prix
- https://press.pirelli.com/the-softest-trio-for-the-challenges-of-miami-and-montreal/

### Canadian Grand Prix (`montreal`)

Pirelli expected one stop, Medium to Hard. The 2026 winner instead ran the Soft for 31 laps and changed under a Virtual Safety Car. Real distance 70 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 21 to 27 (pirelli). Pirelli's quickest plan before the 2026 race.
- Soft, Medium, stop on laps 28 to 33 (race, window estimated). What won in 2026: Kimi Antonelli ran 31 laps on the Soft, then Mediums.
- Soft, Hard, stop on laps 17 to 23 (pirelli). Soft for the start, then the Hard to the flag.
- Hard, Medium, stop on laps 38 to 44 (pirelli). A late stop that gambles on a Safety Car.

Races:
- 2026: Kimi Antonelli won on Soft, Medium, stopping on lap 31. Damp at the start. The first four finishers all started on Softs and stopped under the lap 31 Virtual Safety Car.
- 2025: George Russell won. Two stops on Medium and Hard were quickest, with the softer 2025 range.

Sprint: 23 laps, most started on the Soft. Pirelli tipped the Soft for the 2026 Sprint because it warms up best.

Estimated: undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-canadian-gp.html
- https://press.pirelli.com/antonelli-wins-the-canadian-grand-prix-hamilton-and-verstappen-on-the-podium/
- https://press.pirelli.com/the-first-sprint-in-montreal/
- https://press.pirelli.com/russell-wins-in-montreal-as-mercedes-rule-the-roost/
- https://press.pirelli.com/the-softest-trio-for-the-challenges-of-miami-and-montreal/

### Monaco Grand Prix (`monaco`)

Track position is everything. One stop, run long, and never give up a place in the pits. Real distance 78 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 33 to 39 (pirelli). Kimi Antonelli won from the lead with a stop on lap 37. Almost everyone started on Medium.
- Soft, Hard, stop on laps 29 to 35 (pirelli). Soft for the start and the run to the first corner, then the Hard.
- Soft, Medium, stop on laps 31 to 37 (pirelli). The softer pairing. Alonso ran 55 laps on one set of Softs in 2026.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 37. Hamilton stopped on lap 28, Russell on lap 31. The leaders took Softs under the late Safety Car and red flag.
- 2025: Lando Norris won on Medium, Hard, Hard. A one-off rule made at least two stops mandatory.

Estimated: Safety Car likelihood.

Sources:
- https://f1-strategy.com/aftermath/2026-monaco-gp.html
- https://press.pirelli.com/kimi-antonelli-wins-the-monaco-grand-prix/
- https://press.pirelli.com/tagfeed/en/tags/2026__monaco__grand__prix
- https://press.pirelli.com/tagfeed/en/tags/2025__monaco__grand__prix
- https://press.pirelli.com/the-tyre-compound-selections-for-monte-carlo-and-barcelona/

### Barcelona-Catalunya Grand Prix (`barcelona`)

A two-stop race at least. In 2026 the Hard lasted about 33 laps, the Medium 28 and the Soft 23. Real distance 66 laps, data from 2026.

Plans:
- Medium, Hard, Hard, stops on laps 12 to 16 and 35 to 39 (race). The main line in 2026. Russell and Norris finished second and third on it.
- Medium, Hard, Medium, stops on laps 12 to 16 and 35 to 39 (race). The same two stops with a Medium for the final stint.
- Soft, Medium, Hard, stops on laps 10 to 14 and 32 to 37 (pirelli, window estimated). Pirelli's alternative: Soft for the start, then Medium and Hard.
- Soft, Hard, Medium, Hard, stops on laps 10 to 12 and 26 to 28 and 40 to 42 (race). The three-stop that won in 2026: Lewis Hamilton stopped on laps 11, 27 and 41.

Races:
- 2026: Lewis Hamilton won on Soft, Hard, Medium, Hard, stopping on laps 11 and 27 and 41. The third stop came under a Virtual Safety Car. Russell stopped on laps 12 and 36, Norris on 13 and 35.
- 2025: Oscar Piastri won on Soft, Medium, Soft. Soft, Medium, Soft was quickest on paper with stops around laps 12 and 40. A late Safety Car added a stop for most.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-barcelona-gp.html
- https://www.formula1.com/en/results/2026/races/1287/spain/pit-stop-summary
- https://press.pirelli.com/tyre-strategy-delivers-hamiltons-first-win-in-red-0
- https://press.pirelli.com/and-thats-four-for-piastri/
- https://press.pirelli.com/tagfeed/en/tags/2025__spanish__grand__prix
- https://press.pirelli.com/the-tyre-compound-selections-for-monte-carlo-and-barcelona/

### Austrian Grand Prix (`red-bull-ring`)

Two stops. In the 2026 heat a one-stop was out of the question: 16 drivers stopped twice and three stopped three times. Real distance 71 laps, data from 2026.

Plans:
- Medium, Hard, Hard, stops on laps 18 to 24 and 41 to 45 (race, window estimated). The first four finishers in 2026 all ran Medium, Hard, Hard.
- Medium, Hard, Medium, stops on laps 18 to 24 and 41 to 45 (pirelli, window estimated). Pirelli's other two-stop. The 2025 podium finished on Mediums.

Races:
- 2026: George Russell won on Medium, Hard, Hard, stopping on laps 19 and 43. Verstappen stopped on lap 18, Piastri on 19, Norris on 21, Antonelli on 24. Twenty of 22 started on Mediums.
- 2025: Two stops were quickest. A one-stop was about seven seconds slower on paper.

Estimated: pit lane time loss, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-austrian-gp.html
- https://press.pirelli.com/george-russell-wins-in-austria-as-verstappen-celebrates-second-place-at-the-red-bull-ring/
- https://press.pirelli.com/red-bull-at-home-the-spielberg-weekend/
- https://press.pirelli.com/tagfeed/en/tags/2025__austrian__grand__prix
- https://press.pirelli.com/the-full-pirelli-range-for-spielberg-and-silverstone

### British Grand Prix (`silverstone`)

One stop, Medium to Hard, close to half distance. Analysis of 2026 put the ideal stop even later, near lap 33. Real distance 52 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 24 to 30 (pirelli). Pirelli's quickest plan. Charles Leclerc won with a stop on lap 25.
- Medium, Soft, stop on laps 29 to 35 (pirelli). A long Medium stint, then Softs. Antonelli ran 35 laps on his Mediums.
- Soft, Hard, stop on laps 16 to 22 (pirelli, window estimated). Pirelli listed Soft then Hard as an alternative without a window.

Races:
- 2026: Charles Leclerc won on Medium, Hard, stopping on lap 25. The entire grid started on Mediums. A Safety Car on lap 48 gave the leaders a second stop for Softs.
- 2025 (wet): Wet and changeable, run mostly on Intermediates.

Sprint: 17 laps, most started on the Medium. The 2026 Sprint was run on Mediums by all but three drivers.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-british-gp.html
- https://press.pirelli.com/leclerc-paints-silverstone-red/
- https://press.pirelli.com/tagfeed/en/tags/2026__british__grand__prix
- https://press.pirelli.com/tagfeed/en/tags/2025__british__grand__prix
- https://press.pirelli.com/the-full-pirelli-range-for-spielberg-and-silverstone

### Belgian Grand Prix (`spa`)

One stop. Two stops were eight to ten seconds slower on paper in 2026. Real distance 44 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 17 to 23 (pirelli). Pirelli's quickest plan. The whole 2026 podium started on Mediums.
- Soft, Hard, stop on laps 14 to 20 (pirelli). Start on a new Soft and stop a few laps sooner.
- Soft, Hard, Medium, stops on laps 10 to 13 and 26 to 30 (pirelli, window estimated). Pirelli's two-stop, eight to ten seconds slower on paper.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 18. Stopped under the lap 18 Virtual Safety Car. Pirelli lists Hard for his second stint, f1-strategy.com lists Soft. Ferrari waited for the lap 20 Virtual Safety Car.
- 2025 (wet): Oscar Piastri won. Wet start on Intermediates, then one set of Mediums from lap 11 to the flag.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-belgian-gp.html
- https://press.pirelli.com/antonelli-wins-at-the-legendary-spa-francorchamps-circuit/
- https://press.pirelli.com/tagfeed/en/tags/2026__belgian__grand__prix
- https://press.pirelli.com/mclaren-one-two-in-the-belgian-grand-prix/
- https://press.pirelli.com/the-compounds-selected-for-belgium-and-hungary/

### Hungarian Grand Prix (`hungaroring`)

One stop and two stops are equal on paper. Twelve drivers stopped twice in 2026 and only two made a one-stop work. Real distance 70 laps, data from 2026.

Plans:
- Medium, Hard, Hard, stops on laps 16 to 22 and 40 to 46 (pirelli). Pirelli's two-stop. Lando Norris won from it in 2026 with stops on laps 17 and 39.
- Medium, Hard, stop on laps 26 to 32 (pirelli). Pirelli's one-stop, level with two stops on paper. Norris won this way in 2025.
- Medium, Hard, Soft, stops on laps 16 to 22 and 38 to 43 (pirelli, window estimated). Softs to finish, about ten seconds slower on paper. Verstappen ran his final 29 laps on them in 2026.

Races:
- 2026: Lando Norris won on Medium, Hard, Hard, Soft, stopping on laps 17 and 39 and 55. The third stop, for Softs, came under a Virtual Safety Car. Twelve two-stoppers, five three-stoppers, two one-stoppers.
- 2025: Lando Norris won on Medium, Hard. Norris won on one stop. Half the grid stopped once and the rest twice.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-hungarian-gp.html
- https://press.pirelli.com/norris-wins-in-hungary-with-a-late-charge-on-softs/
- https://press.pirelli.com/tagfeed/en/tags/2026__hungarian__grand__prix
- https://press.pirelli.com/200-up-for-mclaren-in-budapest/
- https://press.pirelli.com/the-compounds-selected-for-belgium-and-hungary/

### Dutch Grand Prix (`zandvoort`)

On paper a one-stop, Medium to Hard. In 2026 the wear forced more: sixty pit stops and about ten different strategies. Real distance 72 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 27 to 33 (pirelli). Pirelli's quickest plan before the 2026 race.
- Medium, Hard, Hard, stops on laps 19 to 23 and 40 to 47 (race). What the 2026 leaders ran: Norris and Antonelli took Hards on lap 21 and stopped again.
- Soft, Hard, stop on laps 22 to 28 (pirelli, window estimated). About a second slower on paper. Hamilton stretched his Softs to lap 25.

Races:
- 2026: Lando Norris won on Medium, Soft, Hard, Hard, stopping on laps 2 and 21 and 47. The first change was free under the lap 2 red flag. Antonelli stopped on laps 21 and 40.
- 2025: Oscar Piastri won. Fourteen started on Mediums. Late Safety Cars gave almost everyone a second stop.

Sprint: 24 laps, most started on the Medium. Pirelli expected both softer compounds to work in the first Zandvoort Sprint.

Estimated: pit lane time loss, undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-dutch-gp.html
- https://press.pirelli.com/sixty-pit-stops-in-norriss-winning-farewell-at-zandvoort/
- https://press.pirelli.com/in-the-netherlands-with-the-sprint-format/
- https://press.pirelli.com/tyre-compounds-selected-for-zandvoort-monza-and-madrid/

### Italian Grand Prix (`monza`)

Very little wear, so one stop. Seven drivers ran 50 laps on one set of Hards in 2026. Real distance 53 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 24 to 30 (pirelli). Pirelli's quickest plan. Max Verstappen won this way in 2025.
- Medium, Soft, stop on laps 30 to 36 (pirelli). About two seconds slower: a long Medium stint, then Softs.
- Soft, Hard, stop on laps 19 to 25 (pirelli). Pirelli rated the Soft raceable: start on it, then Hards to the flag.

Races:
- 2026: Kimi Antonelli won on Hard, Medium, Medium, stopping on laps 3 and 28. From 19th. Changed to Mediums under the lap 3 red flag and again under the Virtual Safety Car on lap 28 (lap 29 in Pirelli's report).
- 2025: Max Verstappen won on Medium, Hard. Most started on Mediums and stopped once.

Estimated: pit lane time loss, undercut strength, Safety Car likelihood.

Sources:
- https://f1-strategy.com/aftermath/2026-italian-gp.html
- https://press.pirelli.com/italian-triumph-for-kimi-in-the-pirelli-grand-prix-at-monza/
- https://press.pirelli.com/pirelli-headlines-italian-grand-prix-weekend-at-monza/
- https://press.pirelli.com/tagfeed/en/tags/2026__italian__grand__prix
- https://press.pirelli.com/tyre-compounds-selected-for-zandvoort-monza-and-madrid/

### Spanish Grand Prix (`madring`)

A one-stop race on the Hard. The whole podium stopped once in the first Grand Prix here. Real distance 57 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 18 to 24 (pirelli). The expected plan. Kimi Antonelli won on Medium then Hard.
- Soft, Hard, stop on laps 14 to 20 (pirelli, window estimated). About two seconds slower on paper. Verstappen finished second on it.
- Medium, Hard, Hard, stops on laps 14 to 18 and 34 to 40 (pirelli, window estimated). Pirelli's two-stop if the wear stays high. Five drivers stopped twice.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 14. Stopped under the lap 14 Virtual Safety Car, as did Verstappen. Norris had just passed the pit entry.

Estimated: undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-spanish-gp.html
- https://press.pirelli.com/the-one-stop-strategy-rewards-antonelli-in-the-first-race-at-the-madring/
- https://press.pirelli.com/tagfeed/en/tags/2026__spanish__grand__prix
- https://press.pirelli.com/tyre-compounds-selected-for-zandvoort-monza-and-madrid/

### Azerbaijan Grand Prix (`baku`)

One stop on the two softer compounds, and wait for a Safety Car if you can. Real distance 51 laps, data from 2026.

Plans:
- Soft, Medium, stop on laps 16 to 19 (briefing). The expected plan for 2026: Soft, then a used Medium to the flag.
- Medium, Soft, stop on laps 28 to 33 (race, window estimated). The shape of the 2026 win: George Russell ran 31 laps on Mediums, then Softs. His second stop, for more Softs, came under the Safety Car.
- Medium, Hard, stop on laps 12 to 18 (pirelli, window estimated). Pirelli's option after an early neutralisation: a long second stint on the Hard.

Races:
- 2026: George Russell won on Medium, Soft, Soft, stopping on laps 31 and 36. Both stops under the Safety Car. Twelve started on Mediums and ten on Softs.
- 2025: Every driver stopped once. The softest tyre of that year's softer range was not used.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-azerbaijan-gp.html
- https://press.pirelli.com/russell-keeps-the-red-bulls-at-bay-and-conquers-baku-on-softs/
- https://press.pirelli.com/tagfeed/en/tags/2026__azerbaijan__grand__prix
- https://press.pirelli.com/tyre-compound-selections-for-baku-sepang-and-singapore/

### Bahrain Grand Prix in Malaysia (`sepang`)

In the dry a two-stop was expected. The 2026 race started wet, and on the cooler damp track the Soft became the tyre to have. Real distance 56 laps, data from 2026.

Plans:
- Soft, Hard, Hard, stops on laps 12 to 16 and 33 to 37 (briefing, window estimated). The expected dry plan for 2026: stops around laps 14 and 35.
- Soft, Medium, Soft, stops on laps 29 to 33 and 43 to 49 (race, window estimated). Lewis Hamilton's podium in 2026: 31 laps on Softs, then Mediums and Softs.

Races:
- 2026 (wet): Max Verstappen won on I, Soft, Soft, Soft, stopping on lap 9. Wet start on Intermediates, Softs from the lap 9 Safety Car. The top four finished on Softs.

Estimated: undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-bahrain-gp.html
- https://press.pirelli.com/sepang-debuts-the-intermediates-and-crowns-verstappen/
- https://press.pirelli.com/sepang-reopens-its-doors-to-formula-1-after-nine-years/
- https://press.pirelli.com/tyre-compound-selections-for-baku-sepang-and-singapore/

### Singapore Grand Prix (`marina-bay`)

A long pit lane and little wear: one stop, about ten seconds quicker than two. The Hard was not used in 2026. Real distance 62 laps, data from 2026.

Plans:
- Soft, Medium, stop on laps 26 to 32 (briefing, window estimated). What won in 2026: Max Verstappen ran 32 laps on Softs, then Mediums.
- Medium, Soft, stop on laps 32 to 36 (briefing, window estimated). Within a second of the Soft start on paper, with the stop around lap 34.
- Medium, Hard, stop on laps 24 to 30 (race, window estimated). The 2025 plan: fourteen started on Mediums and the Hard was the second tyre.

Races:
- 2026: Max Verstappen won on Soft, Medium, stopping on lap 32. Led every lap. Norris also stopped on lap 32. Leclerc and Antonelli took Softs under the lap 38 Virtual Safety Car.
- 2025: A one-stop for almost everyone. Only three drivers stopped twice.

Sprint: 21 laps, most started on the Soft (estimated). The 2026 Sprint was wet and run on Intermediates. In the dry the Soft was the best race tyre here.

Estimated: undercut strength, some pit windows, sprint tyre choice.

Sources:
- https://f1-strategy.com/aftermath/2026-singapore-gp.html
- https://press.pirelli.com/max-rules-in-singapore-en-plein-with-a-one-stop-strategy/
- https://press.pirelli.com/tagfeed/en/tags/2026__singapore__grand__prix
- https://press.pirelli.com/spotlight-on-singapore/
- https://press.pirelli.com/tyre-compound-selections-for-baku-sepang-and-singapore/

### United States Grand Prix (`cota`)

One stop. The field split almost evenly between one and two stops in 2026, and the winner ran Medium then Hard. Real distance 56 laps, data from 2026.

Plans:
- Medium, Hard, stop on laps 22 to 25 (race). What won in 2026: Kimi Antonelli stopped on lap 24 and ran 32 laps on the Hard.
- Soft, Medium, stop on laps 27 to 29 (briefing). The expected plan before the race. Thirteen drivers ran Medium and Soft in 2025.
- Soft, Medium, Soft, stops on laps 13 to 16 and 31 to 36 (pirelli, window estimated). Pirelli's two-stop if the wear is high. Verstappen stopped on laps 13 and 31 for third.

Races:
- 2026: Kimi Antonelli won on Medium, Hard, stopping on lap 24. Led all 56 laps. McLaren ran Hard stints of 40 and 41 laps.
- 2025: One stop for most on the softer two compounds. The Hard was not used.

Estimated: undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-united-states-gp.html
- https://press.pirelli.com/antonelli-hard-to-beat-in-austin/
- https://press.pirelli.com/tagfeed/en/tags/2026__united__states__grand__prix
- https://press.pirelli.com/the-compound-selection-for-austin-mexico-city-and-so-paulo/

### Mexico City Grand Prix (`mexico-city`)

One stop on Soft and Medium. Either can cover about half the race. Real distance 71 laps, data from 2026.

Plans:
- Soft, Medium, stop on laps 29 to 39 (briefing). The expected plan for 2026, with the stop around lap 34.
- Medium, Soft, stop on laps 27 to 36 (race). What won in 2026: Max Verstappen ran Mediums to lap 27, then Softs.
- Soft, Medium, Soft, stops on laps 22 to 26 and 47 to 51 (race, window estimated). The 2025 two-stop: stops from laps 22 and 47, finishing on Softs.

Races:
- 2026: Max Verstappen won on Medium, Soft, stopping on lap 27. One stop that counted, then a free change under the lap 45 red flag. Antonelli ran 43 laps on one set of Softs.
- 2025: Lando Norris won. The grid split between one and two stops. Twelve started on Softs.

Estimated: Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-mexico-city-gp.html
- https://press.pirelli.com/the-champions-podium-verstappen-wins-in-mexico-as-kimi-secures-the-title
- https://press.pirelli.com/mexico-new-asphalt-and-the-softest-compound-trio/
- https://press.pirelli.com/norris-delivers-mclaren-mexican-masterclass/
- https://press.pirelli.com/the-compound-selection-for-austin-mexico-city-and-so-paulo/

### Sao Paulo Grand Prix (`interlagos`)

A two-stop on Soft and Medium was expected in the dry. The 2026 race was wet at both ends. Real distance 71 laps, data from 2026.

Plans:
- Soft, Medium, Medium, stops on laps 20 to 24 and 44 to 48 (briefing, window estimated). The expected dry plan for 2026: stops around laps 22 and 46.
- Soft, Medium, Soft, stops on laps 20 to 24 and 44 to 48 (briefing, window estimated). About four seconds slower on paper, with Softs to finish.
- Soft, Medium, stop on laps 30 to 36 (race, window estimated). On the cool 2026 track Russell and Leclerc ran 45 laps on one set of Softs.

Races:
- 2026 (wet): Lando Norris won on I, Soft, Soft, I, stopping on laps 16 and 49 and 62. Wet start, dry from lap 17 to 57, rain again to the flag. No Safety Car.
- 2025: Two stops on Medium and Soft. The Hard saw little use.

Estimated: some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-sao-paulo-gp.html
- https://press.pirelli.com/from-pole-to-victory-norris-triumphs-in-so-paulo-on-intermediates/
- https://press.pirelli.com/the-compound-selection-for-austin-mexico-city-and-so-paulo/

### Las Vegas Grand Prix (`las-vegas`)

One stop on Soft and Medium. All but three drivers stopped once in 2026. Real distance 50 laps, data from 2026.

Plans:
- Soft, Medium, stop on laps 18 to 31 (briefing). What won in 2026: Max Verstappen and the whole podium ran Soft then Medium.
- Medium, Soft, stop on laps 24 to 32 (race, window estimated). The alternative: Antonelli, Lawson and Bearman started on Mediums.
- Medium, Hard, stop on laps 20 to 28 (race, window estimated). The 2025 plan: the podium started on Mediums and finished on Hards.

Races:
- 2026: Max Verstappen won on Soft, Medium, stopping on lap 19. Stopped under the lap 19 Safety Car. Eighteen of 21 started on Softs. The plan was lap 26.
- 2025: One stop, Medium then Hard.

Estimated: pit lane time loss, undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://f1-strategy.com/aftermath/2026-las-vegas-gp.html
- https://press.pirelli.com/verstappen-wins-overtaking-spectacle-on-the-strip/
- https://press.pirelli.com/the-night-time-challenge-of-las-vegas/
- https://press.pirelli.com/tyre-compounds-selected-for-the-final-three-races-of-the-season/

### Qatar Grand Prix (`lusail`)

A set may run no more than 27 laps in 2026, so everyone stops at least twice. The 2026 race has not been run yet. Real distance 57 laps, data from 2026.

Plans:
- Medium, Medium, Hard, stops on laps 17 to 22 and 36 to 41 (rule, window estimated). The 2025 podium ran Medium, Medium, Hard under the lap limit.
- Medium, Hard, Medium, stops on laps 17 to 22 and 36 to 41 (rule, window estimated). The same two stops with the Hard in the middle.
- Soft, Medium, Hard, stops on laps 13 to 18 and 34 to 40 (rule, window estimated). Soft for the start, then an early first stop.

Races:
- 2025: Max Verstappen won on Medium, Medium, Hard, stopping on laps 7 and 32. A 25-lap limit applied. Verstappen stopped under the lap 7 Safety Car. The second stops came by lap 32.

Estimated: pit lane time loss, undercut strength, some pit windows.

Sources:
- https://press.pirelli.com/in-qatar-with-the-hardest-tyre-compounds-in-the-range/
- https://press.pirelli.com/tyre-strategy-at-the-forefront-of-a-tactical-and-thrilling-race/
- https://press.pirelli.com/tyre-compounds-selected-for-the-final-three-races-of-the-season/

### Abu Dhabi Grand Prix (`yas-marina`)

One stop. The 2026 race has not been run yet, and the same compounds are nominated as in 2025. Real distance 58 laps, data from 2025.

Plans:
- Medium, Hard, stop on laps 20 to 26 (pirelli). Pirelli's first choice in 2025. Max Verstappen won with a stop on lap 24.
- Hard, Medium, stop on laps 39 to 45 (race). Run long on the Hard: Oscar Piastri finished second, stopping on lap 42.
- Hard, Soft, stop on laps 39 to 45 (pirelli). Pirelli's alternative: a long Hard stint, then Softs.
- Medium, Hard, Hard, stops on laps 15 to 19 and 38 to 42 (race, window estimated). Lando Norris took the 2025 title with two stops and two Hard stints.

Races:
- 2025: Max Verstappen won on Medium, Hard, stopping on lap 24. Most teams stopped once. Piastri ran Hard then Medium, Norris stopped twice.

Estimated: pit lane time loss, undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://press.pirelli.com/norris-chooses-a-different-tyre-strategy-to-seal-his-first-title/
- https://press.pirelli.com/strategy-to-the-fore-as-title-contenders-start-in-formation/
- https://press.pirelli.com/tyre-compounds-selected-for-the-final-three-races-of-the-season/

### Bahrain Grand Prix (`sakhir`)

Two stops were the only real choice in 2025. There was no race here in 2026. Real distance 57 laps, data from 2025.

Plans:
- Medium, Hard, Medium, stops on laps 14 to 20 and 34 to 40 (pirelli). Pirelli's quickest two-stop for 2025: two sets of Mediums and one of Hards.
- Soft, Medium, Hard, stops on laps 10 to 16 and 32 to 38 (pirelli, window estimated). Soft start with an early first stop. Fifteen drivers started on Softs.
- Medium, Hard, stop on laps 24 to 30 (pirelli, window estimated). The one-stop: slower on paper but not ruled out.

Races:
- 2025: Oscar Piastri won. Fifteen started on Softs. Mediums covered 46 percent of all laps.

Estimated: pit lane time loss, Safety Car likelihood, some pit windows.

Sources:
- https://press.pirelli.com/piastris-clean-sweep-in-mclarens-second-home-race/
- https://press.pirelli.com/piastri-takes-pole-on-a-hot-night-in-sakhir/
- https://press.pirelli.com/in-bahrain-with-prior-knowledge/
- https://press.pirelli.com/tagfeed/en/tags/2025__bahrain__grand__prix

### Saudi Arabian Grand Prix (`jeddah`)

One stop, Medium to Hard. There was no race here in 2026. Real distance 50 laps, data from 2025.

Plans:
- Medium, Hard, stop on laps 18 to 24 (race, window estimated). The 2025 plan: sixteen of twenty started on Mediums and stopped once.
- Medium, Hard, stop on laps 26 to 30 (race, window estimated). A long first stint: Charles Leclerc ran his Mediums to lap 29 for third.
- Hard, Medium, stop on laps 32 to 36 (race, window estimated). Lando Norris started on Hards and stopped on lap 34.

Races:
- 2025: Oscar Piastri won. Stops and windows matched the pre-race expectation of a one-stop.

Estimated: pit lane time loss, undercut strength, Safety Car likelihood, some pit windows.

Sources:
- https://press.pirelli.com/aussie-rules
- https://press.pirelli.com/2025-compounds-something-new-for-jeddah/
