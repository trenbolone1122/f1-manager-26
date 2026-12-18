# F1 26 audio credits

All audio ships as MP3 data embedded as base64 text in `pack-menu.js`, `pack-drive.js` and `pack-results.js`.
Every sound effect is a recording released under Creative Commons 0. The music is Creative Commons Attribution 4.0.
Nothing here is taken from Formula 1 broadcasts, the official F1 theme, or any game.

## Music (Creative Commons Attribution 4.0)

Licence: https://creativecommons.org/licenses/by/4.0/ . Each track was shortened; the two loops were cut to a seamless section and level-matched.

| Used as | Track | Author | Source | Changes |
| --- | --- | --- | --- | --- |
| Menu theme (`mus_menu`, 55.7 s loop) | "Black Vortex" | Kevin MacLeod (incompetech.com) | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300037 | section 56.6 s to 112.3 s, loop crossfade, level |
| Results loop (`mus_results`, 48.0 s loop) | "Inspired" | Kevin MacLeod (incompetech.com) | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Inspired.mp3 | section 29.0 s to 77.0 s, loop crossfade, level |
| Podium cue (`mus_podium`, plays once) | "Take a Chance" | Kevin MacLeod (incompetech.com) | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Take%20a%20Chance.mp3 | from 19.6 s to the end, fades, level |

Attribution text requested by the author:

- "Black Vortex" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0. https://creativecommons.org/licenses/by/4.0/
- "Inspired" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0. https://creativecommons.org/licenses/by/4.0/
- "Take a Chance" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0. https://creativecommons.org/licenses/by/4.0/

## Recordings (Creative Commons 0, public domain dedication)

Licence: https://creativecommons.org/publicdomain/zero/1.0/ . No attribution is required; listed for traceability.
The source files and a machine-readable list are in `assets-src/audio/` (`raw/`, `sources.json`); `tools/audio-pack-build.py` cuts, levels and encodes them into the packs.

| Used as | Recording | Author | Source | Changes |
| --- | --- | --- | --- | --- |
| Engine on load (`eon_0`, `eon_1`), off load (`eoff_0`, `eoff_1`), other cars (`opp_lo`, `opp_hi`) | "The Dyno Sessions: 190E": takes 19_2500, 20_6500, 21_2500, 21_6500, three microphones each (D6, 4062, Distant) | Chippy569 | https://freesound.org/s/162508/ to https://freesound.org/s/162513/ and https://freesound.org/s/162517/ to https://freesound.org/s/162522/ | microphones mixed, filtered, cut to a loop; played faster in the game to follow the revs |
| Gear shifts (`shift_up_a/b`, `shift_dn_a/b`) | "S07-08 Car gear shift lever.wav" | craigsmith | https://freesound.org/s/675264/ | four single clunks, high-passed |
| Tyre squeal (`squeal` loop) | "Chrysler LHS tire squeal 04 (04-25-2009).wav" | audible-edge | https://freesound.org/s/71739/ | 5 s section, high-passed, looped |
| Tyre scrub (`scrub` loop) | "G39-21-Tire Squeals.wav" | craigsmith | https://freesound.org/s/438638/ | 3 s section, level evened out, looped |
| Kerb (`kerb` loop) | "TRANSPORTATION CAR PASS BY 01.wav" | sengjinn | https://freesound.org/s/176215/ | 2.2 s on the strips, level evened out, looped |
| Kerb strike, suspension and tyre thuds (`kerb_hit`, `thud_a/b/c`) | "tire_thump.wav" | ChemiCatz | https://freesound.org/s/267921/ | single hits |
| Grass (`grass` loop) | "Car rolling on cobblestone.wav" | orlandorizo | https://freesound.org/s/591078/ | 6 s section, low-passed, looped |
| Gravel (`gravel` loop) | "Tires on Gravel Road 1" | OBXJohn | https://freesound.org/s/251661/ | 6 s section, looped |
| Floor strike and wall hits (`bottom`, `scrape_hit_a/b/c`) | "Scraping metal 004.wav" | shpira | https://freesound.org/s/656203/ | short bursts, high-passed |
| Sliding along a wall (`scrape` loop) | "Scraping Plastic-Metal Chair over Concrete in Large Basement.aif" | RutgerMuller | https://freesound.org/s/104348/ | 5 s section, high-passed, looped |
| Wind (`wind` loop) | "Car Strong Wind Noise.mp3" | FunWithSound | https://freesound.org/s/439242/ | 8 s section, high-passed, looped |
| Road noise (`road` loop) | "Car driving in highway with muffled wind on front window open, recorded from the inside in 29 Palms" | felix.blume | https://freesound.org/s/685078/ | 6 s section, low-passed, looped |
| Rain (`rain` loop) | "Heavy rain outside window" | FrostCP | https://freesound.org/s/587000/ | 8 s section, high-passed, looped |
| Spray (`spray` loop) | "Passing Car (Wet road)" | Breviceps | https://freesound.org/s/462862/ | 2.2 s of the pass, level evened out, looped |
| Thunder (`thunder_a`) | "Thunder Clap OWB KY 441x16.wav" | Dave Welsh | https://freesound.org/s/194364/ | one clap, faded |
| Thunder (`thunder_b`) | "Thunder Clap" | kangaroovindaloo | https://freesound.org/s/585077/ | one clap, faded |
| Thunder (`thunder_c`) | "Distant Thunder Clap_Gentle.wav" | mikala_oidua | https://freesound.org/s/347562/ | one clap, faded |
| Puddle splashes (`splash_a/b/c`) | "water_splash_10shots.wav" | vibe_crc | https://freesound.org/s/50623/ | three single splashes |
| Collision (`thump_a`, `thump_b`) | "S36-08 Car crash metal sweetener.wav" | craigsmith | https://freesound.org/s/675469/ | two single hits |
| Jacks and air lines (`air`) | "Slips air release v2" | mcpable | https://freesound.org/s/131933/ | 1.2 s cut |
| Grandstand murmur (`crowd_bed` loop) | "Stadium Crowd" | stomachache | https://freesound.org/s/274516/ | 4 s section without the whistle, looped |
| Start lights (`light`, `lights_out`) | "Setting Electronic Timer 1 Beep" | Rudmer_Rotteveel | https://freesound.org/s/536422/ | one beep, repeated and lowered in pitch |
| Active aero flaps (`aero_open`, `aero_close`) | "Servo motor" | Burningmonkey | https://freesound.org/s/322021/ | two sweeps, high-passed |
| Wheel guns (`wheelgun_a`, `wheelgun_b`) | "Impact wrench - Ingersoll Rand 5040t - Start 4" | ldezem | https://freesound.org/s/386320/ | two cuts, pitched up 1.22x, trimmed |
| Carbon crunch (`crunch_a`) | "Breaking Plastic Hollow Crunching Crackling Break Snap - Fast & Hard w Tail" | ChristopherJngs | https://freesound.org/s/868269/ | trimmed, filtered |
| Carbon crunch (`crunch_b`) | "Breaking Plastic Hollow Crunching Crackling Break Snap - Slow & Hard" | ChristopherJngs | https://freesound.org/s/868274/ | trimmed, filtered |
| Crowd (`crowd_big_a`) | "Crowd Cheer" | FoolBoyMedia | https://freesound.org/s/397434/ | trimmed, faded, low-passed |
| Crowd (`crowd_big_b`) | "MLB Crowd Cheer - 09032022.wav" | tylermyers1992 | https://freesound.org/s/649156/ | trimmed, faded, low-passed |
| Crowd (`crowd_small_a`) | "applause cheer ext medium crowd enthusiastic whistling for outdoor show nice if take out close claps.flac" | kyles | https://freesound.org/s/455659/ | trimmed, faded |
| Crowd (`crowd_small_b`) | "applause cheer medium crowd ext close outdoor festival performance.flac" | kyles | https://freesound.org/s/629852/ | trimmed, faded |
| Messages and chimes (`fastest_lap`, `chequered`, `penalty`, `radio`, `radio_req`, `radio_no`, `radio_ok`, `overtake_on`, `pit_limiter`), menu confirm (`ui_confirm`) | "Interface Sounds": confirmation_001 to 004, error_006, select_005, maximize_002, toggle_001, question_003, back_002 | Kenney (kenney.nl) | https://opengameart.org/content/interface-sounds | trimmed, level |
| Menu click and move (`ui_click`, `ui_move`) | "51 UI sound effects (buttons, switches and clicks)": switch10, rollover2 | Kenney (kenney.nl) | https://opengameart.org/content/51-ui-sound-effects-buttons-switches-and-clicks | trimmed, level |

## What is computed rather than recorded

No sound source is synthesised. The game shapes the recordings as it plays them: playback speed (engine revs, kerb and wind with road speed), volume, stereo position, low-pass filters for distance and camera, a short volume cut of the engine on upshifts and on the limiter, and an echo for tunnels and the pit wall whose impulse response is generated when the game starts.

The engine is a four-cylinder touring car engine recorded on a dynamometer and played faster to reach racing revs. It is a real engine, but it is not a recording of a Formula 1 power unit.
