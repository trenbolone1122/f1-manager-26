
## Designer's-eye review (fm_phone_tester, 28 Nov)

This part is written by hand after opening the screenshots. It covers what the automated checks cannot judge: alignment, spacing rhythm, hierarchy, dead space and anything that looks unfinished. Sizes reviewed by eye: 869x554, 932x430, 768x1024, 1024x768, 375x812, and also 667x375 and 1280x800.

### The five user screenshots, before and after (869x554)

Each file shows the user's shot on the left and the same screen today on the right.

| User shot | Defect | Today | Side by side |
|---|---|---|---|
| IMG_7026 livery | Team title wrapped one word per line, view bar over the title | Title on two lines, view bar under the picture, tabs whole | `dev/shots/fm_phone_tester-u3-869x554-before-after-livery.png` |
| IMG_7027 staff | Names wrapping under the rating badge, three cramped cards | Two cards a row, name whole on one line, rating to the right | `dev/shots/fm_phone_tester-u3-869x554-before-after-staff.png` |
| IMG_7028 engine | "$30M" segment cut by the card, logo block squeezed | Four segments whole inside the card, name and rating on one row | `dev/shots/fm_phone_tester-u3-869x554-before-after-engine.png` |
| IMG_7029 development | Develop button over the stat bars | Compact shell gives the content the full width; no button sits over a bar | `dev/shots/fm_phone_tester-u3-869x554-before-after-development.png` |
| IMG_7030 qualifying | Driver panels overlapping, Send out cut, weather over the second panel | Two panels side by side, both Send out buttons whole, weather on one line under the camera buttons | `dev/shots/fm_phone_tester-u3-869x554-before-after-qualifying.start.png` |

### What looks designed now

- 869x554, 932x430 and 667x375 use the compact shell: an icon rail with a Menu button in place of the wide sidebar, a one-row top bar, a one-line page header and a one-row figure strip. Content starts on the first screen instead of below a tall header.
- 768x1024 and 1024x768 show tidy two-column card grids; the top bar buttons are whole at 768 wide (earlier cut by 4 to 12 px).
- 375x812 keeps the phone shell (top bar, figure row, bottom tab bar); stat tiles sit two a row, bars and ratings line up, and the result sheets stack the podium cards.
- Race HUD: phone portrait uses tabs (Timing, driver 1, driver 2, Map); landscape and tablet sizes show the tower at the left, the map and camera buttons at the right and two driver panels along the bottom. Result sheets for qualifying, sprint and race fit at every priority size with the Continue button always in view.
- New career, title, saves, settings, board, records and the season-end review hold their layout at every priority size.

### Garage camera framing (3D view on)

One run with the 3D view at 869x554 (practice and qualifying, the user's IMG_7030 case): the car in the garage is framed in the free area between the timing tower and the right column, above the two driver panels, and the on-track camera keeps the car inside the same window. No panel hides the car. Shots: `dev/shots/fm_phone_tester-u3-869x554-gl-practice.start.png`, `dev/shots/fm_phone_tester-u3-869x554-gl-qualifying.start.png`, `dev/shots/fm_phone_tester-u3-869x554-gl-qualifying.running.png`. The owner's own shots at the other sizes (`dev/shots/fm_graphics_engineer-u3-<w>x<h>-garage-1.png` for 375x812, 667x375, 768x1024, 932x430, 1024x768, 1280x800) were opened and show the same framing; they were taken before the last HUD changes and were not re-shot here.

### Open notes, none of them breaks a contract rule

| Owner | Note | Where |
|---|---|---|
| fm_commercial_dept | FIXED by the owner (owner's report; source now uses the game's date format): the cooldown message after failed talks printed the raw date "2026-04-02". | `js/mgr/commercial/market.js` |
| fm_commercial_dept | FIXED and confirmed on a new shot: term sheet "ANNUAL FEE" label and its value now share one row above the slider. | `dev/shots/audit/932x430/sponsors.term-sheet.png` |
| fm_shell_builder | FIXED and confirmed on a new shot: the hub hero label "DAYS TO THE WEEKEND" was small and low in contrast over the photo on phone; now larger, near-white, with a text shadow. | `dev/shots/audit/375x812/mid-hub.png` |
| fm_shell_builder | FIXED and confirmed on new shots (320x568, 768x1024, 869x554): Weekend in progress showed Play and Sim twice; the session panel now carries a "Next up" pill and its date stays on one line. | `dev/shots/audit/768x1024/wk-weekend.png`, `dev/shots/audit/320x568/wk-weekend.png` |
| fm_shell_builder | In compact mode at short heights the rail shows the first eight entries and scrolls for the rest. The Menu drawer lists everything, so nothing is unreachable, but there is no visual hint that the rail scrolls. | `dev/shots/audit/932x430/hub.png` |
| fm_shell_builder | FIXED and confirmed by re-run at 820x1180: the off-season rail label "Season review" was 10 px wider than the rail and cut; it now reads "Review". | `dev/shots/audit/820x1180/off-drivers.renew.png` |
| fm_shell_builder | Reported fixed by the owner, not re-observed here (it showed once, by timing): a shell toast from the previous session could sit over the top of the HUD at 667x375; shell toasts are now removed when a live session opens. | 667x375, sprint start |
| fm_race_hud_builder | By design, as reported by the owner: the forecast card sits over the 3D picture at 667x375 during the grid phase; the open driver panel and the strategy editor scroll inside themselves at short heights; the radio line clamps at two lines. | 667x375, 568x320 |

### The three flags left in the tables above are not visible defects

Each was opened and judged by eye. All three are the same pattern: a large display numeral or letter with a line height under 1 whose text box (not its ink) reaches 4 px into the small label under it.

| Size | State | Flag | Why it stays |
|---|---|---|---|
| 1440x900 | hub, mid-hub | Countdown number and "days to the weekend" share 4 px | The ink does not touch (`dev/shots/audit/1440x900/hub.m1.png`). The owner has a one-line tidy ready (line height 1 on the number) but /root froze js/ and css/ before it went in. |
| 1087x689 | seasonend.tab3 | Grade letter and "Grade" share 4 px | Measured while the tile was half under the sticky tab strip; the tile is whole and clear in `dev/shots/audit/1087x689/seasonend.tab3.png`. |

### Fixed late in the round and confirmed by re-run

- fm_race_hud_builder, 320x568 wet race, Map tab: "Very wet track 69%" ran under the forecast bars. The weather card is now one column under 360 px. Re-run clean.
- fm_race_hud_builder, 568x320 qualifying: banner "Chequered flag: Q1 is over" was clipped 13 px. The message now wraps. Re-run clean.
- fm_race_hud_builder: new "Panels" button beside the weather line at mid sizes (folds both driver panels). Layout checked by re-run at 869x554, 900x600, 1024x768, 1087x689, 375x812 and 667x375: clean. The audit does not tap it, so the folded state itself is not audited.
