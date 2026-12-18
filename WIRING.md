# F1 Manager 26: wiring brief (read fully before editing)

Lead: `/root`. This file is the truth for who owns what during the wiring. `CONTRACT.md` (the original manager build contract) is still the truth for the manager's interfaces and platform rules. Read its sections "Platform constraints", "Race", "Race view" and "Race UI" before touching the race code.

## What we are shipping

One game: F1 Manager 26, a management game. The player runs a team and dictates strategy; races are simulated by the race model (`js/race/model.js`) and WATCHED in 3D. That is the default and the main experience.

1. Watch mode (default): every live session of the manager (race, sprint, qualifying) is drawn with the look of the drive build: road shader, sky and weather, floodlights, foliage, facades and landmarks, pit lane, the CAD car with LODs and liveries, the modelled driver, tyre look, spray and smoke, post and anti-aliasing, auto quality. Driven only by `RaceSnapshot`. Cars never touch in the race model, so crashes in watch mode are staged from sim events (car parked off line, damage look, smoke, safety car), not simulated.
2. Drive option (a setting, OFF by default): the player may drive one of his own cars himself in a session with the full drive physics (Rapier, four-wheel model, pit stops, real crashes). The result is written back into the career exactly like a simulated session result.
3. Cars and people shown on the manager screens (showroom behind the menus, livery screen, driver and staff screens, pit crew) must look as good as the drive build. The manager's team look (colours, real partner logos at the positions the commercial side sells) must appear on the new car.
4. Then: asset diet, e2e test of a career, preview, publish, recorded demo.

Requester's words (keep them in mind): "would be ideal to have the in race graphics and models of cars / people in the screens throughout the game look as good as you have built". The user: "default to sim and watching the cars go", "have an option to drive yourself regardless", "everything which is solid should be solid", "should never get nasty fps drops", "NICE AAA like controls. nothing low effort."

## The tree

- Live tree: `/home/user/workspace/f1-drive` (git; only the lead commits). Original manager source, read only, for comparing: `/home/user/workspace/f1-src/f1-manager-26-source`. Frozen last drive build, read only: `/home/user/workspace/f1-snap`.
- Manager: `index.html`, `js/main.js`, `js/mgr/**`, `js/ui/**`, `js/race/**`, `js/data/**`, `js/sim.js`, `js/strategy.js`, `js/cloud.js`, `server/api_server.py` (save server, port 8003).
- Drive build: `drive.html`, `js/drive/**`, `assets/models/**`, `assets/textures/**`, `js/vendor/rapier/**`.
- Shared by both already: `js/track.js`, `js/car.js`, `js/scenery/**`, `js/race/postfx.js`, `js/race/tracks.js`, `js/ai.js`, `js/physics.js`, `js/trackpath.js`, `js/circuits/**`. `js/drive/view.js` was built on the same modules as `js/race/view.js` and adds the look layers on top.
- Where our tree differs from the original manager source (ours kept, they carry the drive work): `js/ai.js`, `js/car.js`, `js/race/postfx.js`, `js/data/brand-assets.js`, `js/circuits/monza.js`, most of `js/scenery/**` and `js/scenery/places/**`. The original landmark files for baku, jeddah, las-vegas, marina-bay, monaco (plus `b-common.js`, `_example.js`), `js/camera.js` and `js/raceline.js` were added from the source and may not be wired.
- Tests: `tests/*.mjs` (98 manager tests from the source plus the drive tests). Baseline results: `out/base/tests.txt`. Fixture careers: `dev/fixtures/*.json`. Test hooks in a live session: `window.render_game_to_text()`, `window.advanceTime(ms)`, `window.__skipRender`, `window.__fm = { race, view, ui }`.

## Owners (only edit what you own; small targeted edits elsewhere only after telling the owner)

| Area | Owner |
|---|---|
| `js/race/view.js`, `js/race/director.js`, `js/camera.js`, `js/race/postfx.js`, `js/drive/view.js`, new shared stage code | `/root/race_view_engineer` |
| `js/race/session.js`, `js/race/weekend.js`, drive bridge (new), `drive.html`, `js/drive/main.js`, `js/drive/world.js`, the Drive setting in `js/ui/screens/{weekend,settings}.js` and `js/race/ui*.js` | `/root/drive_option_engineer` |
| `js/race/pitcrew.js`, `js/drive/pit.js`, pit lane kit | `/root/controls_modeler` |
| `js/livery.js`, `js/livery-slots.js`, `js/car.js`, `js/showroom.js`, `js/helmet.js`, `js/drive/look/livery*.js`, `js/drive/vehicle.js`, 3D parts of `js/ui/screens/livery.js` | `/root/livery_engineer` |
| `js/kit2d.js`, new figure stage (3D driver, suit, team wear, garage views on menus), the screen inventory | `/root/people_engineer` |
| `js/drive/cockpit/**`, `assets/models/parts/driver*.glb`, `assets/textures/driver/**` (gloves, driver) | `/root/driver_modeler` |
| `js/drive/perf/**`, asset compression, loaders, lazy loading, `tools/build_dist.sh` | `/root/perf_engineer` |
| `js/drive/physics/**`, crash side of `js/drive/fx.js` | `/root/physics_engineer` |
| e2e tests, `tools/e2e-*.mjs`, regression gate, GPU pod queue, demo recording | `/root/qa_engineer` |
| `js/drive/look/**` (not livery), sky, road, nature, props, audio | their existing owners (`look_engineer`, `sky_artist`, `road_engineer`, `nature_artist`, `prop_modeler`, `audio_engineer`), on call |
| `index.html`, `js/main.js`, `js/mgr/**`, `js/ui/**` (rest), `js/data/**`, `server/**`, `CONTRACT.md`, this file, git, preview, publish | `/root` |

## What is shown where (decided by the lead, 1 Dec)

The procedural car of `js/car.js` is retired from view. It stays in the code only as the fallback when a model fails to load.

| Place | What is shown |
|---|---|
| Showroom behind title, hub, new game, new team, saves, about; car views of the livery screen (car, side, top, rear) | CAD car (GLB), LOD0 on desktop and LOD1 on the phone tier, with the team's live livery and partner logos, studio light, contact shadow |
| Showroom view `onboard` | CAD cockpit with the modelled driver: arms, new gloves, wheel |
| Showroom helmet views, helmets anywhere in 3D | The modelled driver's helmet with the manager's helmet designs (`js/helmet.js` painter) |
| Watched and driven sessions | CAD car with LODs, modelled driver, real cockpit onboard, team liveries |
| Pit lane and garages in sessions | Pit lane kit, 3D crews built from the driver model with the new gloves, team kit colours |
| Safety car, medical car | The existing manager models, re-dressed with the drive build's paint, glass, light and tyre materials so they do not look out of place |
| Driver, suit, helmet, team wear, kit and garage views of `js/kit2d.js` on the livery, new-team and any other screen | REQUIRED (user, 1 Dec: "if we show driver standing view anywhere in the menu ... show the driver with full liveries. everything."): rendered from our 3D models. Standing modelled driver in the team suit with partner logos at the sold positions, new gloves, boots, helmet design; team wear on a crew figure; garage from the pit lane kit with partner boards. Same function signatures and pick spots as today. Owner: `/root/people_engineer` |
| Driver and staff portraits, flags, logos | The real photos and artwork, unchanged |
| Development, facilities, engine screens | Their existing 2D diagrams, unchanged |

Loading rule that follows: the menus may load what the showroom needs (car and driver GLBs, their textures, the studio environment) and nothing of the race world (road, nature, props, pit lane, Rapier). Race-world assets load when a session opens.

## Delivery order (user, 1 Dec)

Finish the wiring, then a recorded end-to-end demo of 1 minute at 1080p60 from the pod, then the preview deploy of everything. Publishing happens later, on the user's word only. The pod stays up after we finish.

## Rules

1. The game must start at every moment. Before you save a file: `node --check` it. After a change: start the manager (`index.html`) and, if you touched drive code, the drive page, and confirm no console errors. Never leave the tree broken while you think.
2. Platform rules of `CONTRACT.md` hold: static ES modules, no bundler, three r160 through the importmap, relative paths only, none of the four browser-storage API names anywhere (comments included), no alert/confirm/prompt, no Pointer Lock, no Fullscreen API, no WebGPU, must work on a phone at 375 wide. Copy: plain, sentence case, no em dashes, no emojis, no exclamation points.
3. Everything is original work. Never write the name, URL or author of any other game, site or repo into any file of this project. No real person's private name in test data or placeholders.
4. Node tests that pass in `out/base/tests.txt` must keep passing. Add a test for what you build when it is pure logic.
5. No `git add/commit`, no deploy, no publish, no messages to people outside this agent team. No paid generation jobs without the lead's yes.
6. GPU pod: one shared machine. Use `tools/pod.sh push <you>`, `tools/pod.sh run <you> '<command>'`, `tools/pod.sh pull <you> <path>`. Browser jobs queue by themselves (three slots); do not build waiting loops, do not poll for slots, keep each job under 3 minutes, and never leave one running in the background. Frame-time numbers count only from a solo `tools/perf.mjs` run. Use the sandbox browser (software GL, slow) only for DOM and logic checks.
7. Performance is part of done: no shader links or asset loads mid-lap, no frame-time spikes at camera cuts, quality applies itself from the detected GPU.
8. Report to `/root` with `message_agent` at each milestone and when blocked, in at most 15 lines: what is implemented, what is rendered (paths of real in-engine frames under `out/<you>/`), what was player-tested, what is open. Say plainly what you did not verify.
