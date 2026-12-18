# Layout audit report

Built by `dev/layout-audit.mjs` on 2026-11-29 06:43 UTC. Sizes on disk: 21 of 21. States checked: 3398.

Each line is one defect, with the sizes where it shows and one marked screenshot (the box drawn on the shot is the element named). Plain screenshots of every state are in `dev/shots/audit/<w>x<h>/<state>.png`. Names starting `mid-` are the mid-season fixture and `off-` the winter fixture (both Ferrari); the screens and tabs are day one of an Aston Martin career and the dialogs are opened in the user's own released career (`dev/fixtures/user-released-save.json`, Aston Martin, 9 March 2026), the case in the user's shots.

What each type means: **HSCROLL** the page scrolls sideways. **CUT** cut by a clipping ancestor or the viewport and cannot be scrolled into view. **UNREACHABLE** wholly outside its box or the viewport. **ESCAPE** hangs outside its card, pill or button. **OVERLAP** two things that are not parent and child drawn on top of each other. **COVERED** under a fixed or sticky bar at the end of the scroll. **TRUNC-NAME** an ellipsis on a primary name. **CLIPTEXT** clipped with no ellipsis. **WRAP-NUM** a number wrapped away from its unit or label, or a short value on two lines. **BROKEN-WORD** a word broken in the middle. **SQUEEZED** text wrapped into a column a few letters wide. **TOUCH** a touch target under 40 px (sizes up to 1180 wide).

## Totals

| Owner | HSCROLL | CUT | UNREACHABLE | ESCAPE | OVERLAP | COVERED | TRUNC-NAME | CLIPTEXT | WRAP-NUM | BROKEN-WORD | SQUEEZED | TOUCH | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fm_shell_builder | 0 | 0 | 0 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| fm_people_dept | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| fm_car_dept | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| fm_commercial_dept | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| fm_race_hud_builder | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| fm_graphics_engineer | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Counts are per size and state, so one defect seen at ten sizes counts ten times. Total: 3.

| Size | States | Findings | Notes (ellipsis elsewhere) |
|---|---:|---:|---:|
| 320x568 | 178 | 0 | 41 |
| 375x667 | 179 | 0 | 37 |
| 375x812 | 179 | 0 | 38 |
| 430x932 | 179 | 0 | 38 |
| 568x320 | 159 | 0 | 38 |
| 667x375 | 159 | 0 | 37 |
| 740x360 | 159 | 0 | 30 |
| 812x375 | 159 | 0 | 29 |
| 932x430 | 159 | 0 | 23 |
| 768x1024 | 157 | 0 | 28 |
| 820x1180 | 157 | 0 | 44 |
| 869x554 | 159 | 0 | 58 |
| 900x600 | 159 | 0 | 39 |
| 960x540 | 159 | 0 | 37 |
| 1024x768 | 157 | 0 | 38 |
| 1087x689 | 157 | 1 | 39 |
| 1180x820 | 157 | 0 | 38 |
| 1280x720 | 157 | 0 | 38 |
| 1280x800 | 157 | 0 | 38 |
| 1440x900 | 157 | 2 | 38 |
| 1920x1080 | 155 | 0 | 37 |

## fm_shell_builder

### hub

- **OVERLAP** `div.hub-count > div.hub-count-n > b.num` "18" with `div.hub-count > div.hub-count-n > span "days to the weekend"`: 46x4px shared. In: hub, mid-hub. Sizes: 1440x900. Shot: `dev/shots/audit/1440x900/hub.m1.png`

### seasonend

- **OVERLAP** `div.se-verdict > div.board-grade > b` "B" with `div.se-verdict > div.board-grade > span "Grade"`: 27x4px shared. In: seasonend.tab3. Sizes: 1087x689. Shot: `dev/shots/audit/1087x689/seasonend.tab3.m1.png`

<details><summary>Other text cut with an ellipsis (25, allowed by the contract unless it is a primary name; listed for a look)</summary>

- inbox, inbox.unread, inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Opening cash is $60M. Prize money of $98M for last". Sizes: all 21 sizes.
- inbox, inbox.unread, inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "You are Team Principal from today. Our objectives ". Sizes: 10 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 740x360, 812x375, 932x430, 768x1024.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "It works better than forecast. Car pace +0.37 (for". Sizes: 10 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 740x360, 812x375, 768x1024, 869x554.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Hamilton finished 2nd from 5th on the grid. Lecler". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "It delivers less than the tunnel promised. Car pac". Sizes: 17 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Hamilton finished 5th from 4th on the grid. Lecler". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "It does what the tunnel said it would. Car pace +0". Sizes: 17 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Leclerc finished 1st from 1st on the grid. Hamilto". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.paddock: `button.msg > span.msg-main > span.msg-snip` "Makers two percent or more down on the best power ". Sizes: 18 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 740x360, 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Hamilton finished 3rd from 3rd on the grid. Lecler". Sizes: 20 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 667x375, 740x360, 812x375, 768x1024, 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- mid-inbox, mid-inbox.team, inbox.message: `button.msg > span.msg-main > span.msg-snip` "It works better than forecast. Car pace +0.63 (for". Sizes: 16 sizes: 320x568, 375x667, 375x812, 430x932, 568x320, 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Apple has asked about a principal partner deal fro". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Hamilton finished 1st from 2nd on the grid. Lecler". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.team, inbox.message: `button.msg > span.msg-main > span.msg-snip` "Opening cash is $70M. Prize money of $254M for las". Sizes: all 21 sizes.
- mid-inbox, mid-inbox.team, inbox, inbox.team, inbox.message: `button.msg > span.msg-main > span.msg-snip` "You are Team Principal from today. Our objectives ". Sizes: all 21 sizes.
- inbox, inbox.unread, inbox.team, inbox.paddock: `article.msg-open > div.msg-body > p` "You are Team Principal from today. Our objectives ". Sizes: 820x1180.
- inbox.message: `button.msg > span.msg-main > span.msg-snip` "Alonso finished 18th from 19th on the grid. Stroll". Sizes: 11 sizes: 820x1180, 869x554, 900x600, 960x540, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900, 1920x1080.
- inbox, inbox.unread, inbox.paddock: `button.msg.unread > span.msg-main > span.msg-snip` "The grid has room for one more entry. A new team c". Sizes: 869x554.
- inbox, inbox.unread, inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Lewis Hamilton's contract with Ferrari runs to the". Sizes: 869x554.
- mid-inbox, mid-inbox.team: `button.msg > span.msg-main > span.msg-snip` "Upgrades, reliability work and research for next y". Sizes: 869x554.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Peter Bonnington ran Lewis Hamilton's car at Merce". Sizes: 869x554.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Every car on the grid has been re-rated so that th". Sizes: 869x554.
- mid-inbox, mid-inbox.unread, mid-inbox.team: `button.msg.unread > span.msg-main > span.msg-snip` "Honda's power unit for 2027 is a new design. On th". Sizes: 869x554.
- weekend: `div.wk-none > div.stack > p` "The weekend opens on Friday 6 Mar 2026, in 18 days". Sizes: 375x812, 568x320.
- mid-weekend: `ol.wk-plan > span.wk-plan-main > small` "A third of a race distance with no mandatory stop.". Sizes: 667x375, 1087x689.

</details>

## fm_people_dept

Clean.

## fm_car_dept

Clean.

## fm_commercial_dept

Clean.

<details><summary>Other text cut with an ellipsis (3, allowed by the contract unless it is a primary name; listed for a look)</summary>

- sponsors.renewal: `div.sponsors-ts-slots > button.sponsors-slot > small` "Team wear · TV · now Aramco". Sizes: 430x932, 667x375, 812x375, 820x1180, 869x554.
- sponsors.renewal: `div.sponsors-ts-slots > button.sponsors-slot > small` "Helmet · TV · now Aramco". Sizes: 820x1180.
- sponsors.renewal: `div.sponsors-ts-slots > button.sponsors-slot > small` "Garage · TV · now Aramco". Sizes: 820x1180.

</details>

## fm_race_hud_builder

Clean.

<details><summary>Other text cut with an ellipsis (2, allowed by the contract unless it is a primary name; listed for a look)</summary>

- qualifying.garage-car1, qualifying.garage-car2, qualifying.run-car1, qualifying.run-car2: `div.rc-q-send > div.rc-q-sets > span` "Intermediate". Sizes: 320x568.
- sprint.results: `div.rc-pn-body > div.rc-pn-radio.pop > span.tx` "Antonelli is 0.4 ahead. You have Overtake Mode if ". Sizes: 900x600, 1024x768, 1087x689, 1180x820, 1280x720, 1280x800, 1440x900.

</details>

## fm_graphics_engineer

The automated pass runs without the 3D view, so camera framing is not measured here. See the review notes.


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
