# UI kit usage (fm_shell_builder)

Files: `js/ui/kit.js` (components), `css/app.css` (styles, on `css/tokens.css`), `js/ui/shell.js` (frame), `dev/screen.html` (harness).
Live showcase of every component: `http://localhost:8801/dev/screen.html?screen=kit&nogl=1` (source: `dev/shell-kitdemo.js`).

## Harness

```
http://localhost:8801/dev/screen.html?screen=<id>&team=<teamId>&fixture=<name>&nogl=1
```

- `screen`: the id you gave `registerScreen`. Your file must be `js/ui/screens/<id>.js` (the shell imports the contract list and skips missing files).
- `team`: player's team (default `ferrari`). `fixture`: `dev/fixtures/<name>.json` instead of a fresh game. `bg`: manager background.
- `nogl=1`: no 3D showroom (use the `dom` lock). Without it the showroom renders (use your `gl` lock).
- Any other query key lands in `ctx.params` (`&id=...`).
- State comes from `game.newGame` when `js/mgr/game.js` exists, otherwise a small contract-shaped state on which your department's `init(state)` has run.
- After load: `window.__ready === true`, `window.__state`, `window.__shell` (`__shell.nav(id, params)`, `__shell.refresh()`).

Screenshot helper (any agent may copy it): `node /tmp/fm-shell/shot.js <url> <out.png> [w] [h] [waitMs]` inside your flock.

## A screen

```js
// js/ui/screens/drivers.js
import { h, ui, registerScreen, fmtMoney } from '../kit.js';
import { someQuery } from '../../mgr/people.js';

registerScreen({
  id: 'drivers', title: 'Drivers', group: 'people', order: 1,
  icon: 'users',                              // optional: Lucide name, see js/ui/kit-icons.js. The shell has defaults for contract ids.
  badge: (state) => 2,                        // optional: number or string shown in the nav
  hidden: (state) => false,                   // optional
  render(root, ctx) {
    const { state } = ctx;
    root.append(ui.page({ title: 'Drivers', sub: 'One line of context.', actions: [ui.btn('Scout', { kind: 'primary' })] },
      ui.grid({ cols: 2 }, ui.card({ title: 'Race drivers' }, '...'), ui.card({ title: 'Reserve' }, '...'))));
    return () => { /* optional cleanup: timers, listeners */ };
  },
});
```

`render` is called again on `ctx.refresh()` (scroll position kept). Build the DOM from `ctx.state` each time; keep view state (active tab, selected row) in module variables or `ctx.params`.

After you mutate state through your department functions: `ctx.changed()` (top bar, badges, autosave) then `ctx.refresh()`.

## ctx

| member | use |
| --- | --- |
| `ctx.state` | the game state |
| `ctx.params` | params passed to `nav` |
| `ctx.nav(id, params?)` | go to a screen |
| `ctx.refresh()` | re-render this screen |
| `ctx.changed()` | state was mutated: refresh chrome, autosave |
| `ctx.toast(text, kind?)` | kind: `'info' 'pos' 'neg' 'warn'` |
| `ctx.modal({ kicker, title, body, actions: [{ label, kind, onClick(close) }], wide })` | returns `close()`. An action closes the modal unless `onClick` returns `false`. `body` is a node, an array or a string |
| `ctx.ask({ title, text, yes, no, danger })` | `Promise<boolean>`, the in-page confirm |
| `ctx.showroom.show({ team: TeamVisual, driver?, view })` / `.hide()` | live 3D car behind the page. While shown, the page background is transparent and cards turn to glass. The shell hides it when you navigate away. `ctx.showroom.available` is false with `nogl=1` |

## h

```js
h('div.card.big#id', { class: ['a', cond && 'b'], style: { '--tc': '#f00', width: '40px' }, dataset: { id: 1 }, onClick: fn, title: 'x', attrs: { 'aria-label': 'x' } }, child, [more], 'text', null)
```

Classes and id may ride on the tag. Props are optional. Falsy children are skipped. SVG tags work (`h('svg', { viewBox }, h('path', { d }))`).
Helpers: `mount(el, ...children)` replaces content, `clear(el)`.

## Components (`ui.*`)

```js
ui.page({ kicker, title, sub, actions, back: { label, onClick }, wide }, ...children)
ui.card({ title, sub, actions, pad: false /* flush, for tables */, tone: 'team' | 'red' | 'raised', foot, onClick }, ...children)
ui.grid({ cols: 2 | 3 | 4 | '2-1' | '1-2' | '3-2' | 'auto', min: 260 }, ...children)      // one column on phones
ui.section('Heading', ...children)

ui.stat({ label: 'Cash', value: fmtMoney(124.6e6), sub: 'this month', delta: '+$3.2M', size: 'lg', tone: 'pos' })
ui.kv([['Base', 'Maranello'], ['Ends', ui.date('2027-12-31')]])

ui.table({
  columns: [
    { key: 'pos', label: 'Pos', width: 52, render: (row, i) => ui.pos(row.pos) },
    { key: 'team', label: 'Team', render: (row) => ui.teamBadge(row.team, { name: 'short' }), sort: (row) => row.name, sortFirst: 'asc' },
    { key: 'salary', label: 'Salary', num: true, sort: true, render: (row) => ui.money(row.salary), hide: 'sm' },
  ],
  rows, sortBy: 'salary', onRow: (row) => ..., rowClass: (row) => row.mine && 'is-player', empty: 'No drivers.', dense: true, maxHeight: 420,
})
ui.tabs({ tabs: [{ id: 'race', label: 'Race drivers', badge: 2, render: () => node }, ...], active, onChange })   // owns its panel when tabs have render
ui.tabs({ tabs: [{ id, label }], active, onChange, kind: 'pill' })                                                  // bar only

ui.btn('Sign', { kind: 'primary' | 'secondary' | 'ghost' | 'danger' | 'team' | 'light', size: 'sm' | 'md' | 'lg', icon: 'check', iconRight: 'arrow-right', onClick, disabled, title, block })
ui.bar({ value: 176.6, max: 215, label: 'Spent', right: '$177M', marker: 200, tone: 'warn' })
ui.bar({ max: 100, segments: [{ value: 40, color: '#...', label: 'Design' }, { value: 25, color: '#...' }] })
ui.rating(87, { size: 'sm' | 'md' | 'lg', label: 'Aero', delta: +2 })       // 0..100 chip, colour by band
ui.pill('Expiring', 'warn')                                                // neutral pos neg warn info team red light
ui.money(24e6, { sign: true, tone: true })   ui.date('2026-03-08', { short: true, weekday: true })
ui.tyre('S')   ui.pos(1)   ui.icon('wrench', { size: 18 })

ui.logo('hp', { h: 24, on: 'dark' | 'light' | '#hex', plate: true })       // the real file; brandLogo() in brand-assets.js picks the variant that reads on that surface. No file: the brand name as text
ui.teamBadge('ferrari', { size: 'sm' | 'md' | 'lg' | 'xl', name: 'short' | 'full' | 'auto' (full on desktop, short on phones; use it in tables), sub })   // logo of the team's current identity, live (renamed) team name
ui.teamLogo('alpine', { size })                              // the logo alone. Both follow state.teams[id].logo (a key such as 'alpine-gucci'), look, color, color2
ui.teamBadge(meta.teamId, { size: 'lg', record: savedTeam(meta) })   // a career that is not loaded (title screen, saves list): drawn from its saves-list line
ui.teamChip('ferrari')                                                     // colour bar + short name for dense rows
ui.flag('it', { size: 18 })
ui.avatar('Frédéric Vasseur', '#E8002D', { size: 36, photo })              // initials, or a photo URL
ui.driver('hamilton', { size: 36 /* px */, sub: 'Race driver', photo: true, team: true, code: false })   // licensed portrait when one exists, team colour ring
ui.photo({ src: './assets/img/facilities/windTunnel.jpg', label: 'Wind tunnel', ratio: '16 / 9' })   // gradient when the file is missing
ui.person({ name, sub, meta, cc: 'it', color, photo, rating: 83, badge, size: 44 })   // head of a person card: portrait | name (wraps, never cut) | rating in its own column
ui.actions(btnA, btnB)  /  ui.actions({ align: 'end' | 'between' | 'stretch' }, btnA, btnB)   // a button row that wraps inside its card (class .actions)

ui.input({ label, value, placeholder, onInput, onChange, onEnter, type: 'text' | 'number', maxlength, hint })
ui.select({ label, options: [{ value, label }], value, onChange })
ui.segmented({ label, options: [{ value, label, sub }], value, onChange, block })
ui.slider({ label, min, max, step, value, onInput, onChange, format: (v) => `$${v}M`, hint })
ui.toggle({ label, value, onChange, hint })

ui.empty({ title, text, action: ui.btn(...), icon })
ui.note('Timelines are compressed.', 'info' | 'warn' | 'neg' | 'pos')
ui.timeline([{ date: '2026-03-02', title, text, done, now }])
ui.steps(['Terms', 'Placement', 'Sign'], activeIndex)
ui.tooltip(el, 'Why this is disabled')

ui.chart.line({ labels: ['R1', 'R2'], series: [{ name, color, values: [..] }], height: 180, format })
ui.chart.bars({ items: [{ label, value, color }], format })               // horizontal
ui.chart.columns({ items: [{ label, value }], height: 160, format })      // vertical, negatives in red
ui.chart.spark([3, 5, 4, 7], { color: '#e10600', w: 120, h: 32 })
```

Formatting and lookups (named exports): `fmtMoney(n, { sign })`, `fmtDate(iso, { short, weekday })`, `fmtLap(sec)`, `fmtGap(sec)`, `ordinal(n)`,
`teamInfo(teamId[, record])` (live name, short, color, color2, logo key or null, look or null), `teamLogoUrl(teamId, { on: 'dark' | 'light' | 'white', record, small })`, `savedTeam(saveMeta)`, `driverInfo(driverId)`, `teamOfDriver(driverId)`, `brandName(brandId)`, `hasLogo(brandId)`, `readable(hex)`, `inkOn(hex)`, `alpha(hex, a)`.

## Shared pieces (`js/ui/parts.js`)

Used by the shell screens; any screen may import them.

```js
import { circuitMap, circuitFactsBlock, forecastStrip, rainRisk, conditionsPill, resultsTable, gridView, objectiveRow, verdict, sessionName, shortGp, ago, saveLine, safe, CAR, PEOPLE, COMM } from '../parts.js';
circuitMap('silverstone', { sectors: true })     // SVG outline from js/circuits, sector colours optional
forecastStrip(config.weather)                    // eight blocks: bar height is the chance of rain, strength of colour the intensity
rainRisk(config.weather)                         // { pct, label, tone, summary }
conditionsPill(result)                           // Dry, Mixed conditions, Wet as recorded with the result
resultsTable(result, { limit })                  // classification of any session type
gridView(order)                                  // starting grid in two columns
objectiveRow(objective)                          // one board objective with its progress
verdict(review)                                  // [label, tone] for a board review or a season record ('Delighted' pos ... 'Dismissed' neg)
roundNote(entryOrId)                             // why a round runs away from home (round 16, Bahrain Grand Prix in Malaysia), from the note in js/data/season.js, or null
roundNotes()                                     // [{ round, name, note }] for every such round
safe(() => CAR.rating(state, teamId), null)      // CAR, PEOPLE, COMM are the department engines or null when a file is missing
```

Other named exports of the kit: `asset(path)` (a root-relative asset path that also works from `dev/`), `daysBetween(a, b)`, `clamp`, `TEAMS`, `DRIVERS`, `teamById`, `driverById`, `GROUPS`, `getScreen(id)`, `listScreens()`.

Shell (`ctx.shell`): `nav`, `refresh`, `changed`, `continue()` (the Continue button, returns the stop), `startNextSeason()`, `saveNow()`, `withSession(fn)` (full-screen container for a live session), `hooks.save.status()` and `hooks.save.now()`, `career` (`saves` facade, `begin(state)`, `create(opts)`, `quit()`).

## Layout classes

`row`, `row-wrap`, `row-between`, `stack`, `stack-sm`, `stack-lg`, `grow`, `muted`, `dim`, `num` (display face, tabular figures), `tone-pos|neg|warn|info`, `al-right`, `hide-sm` (hidden while the content area is under 600 px), `hide-mid` (under 720 px), `hide-md` (under 900 px), `hide-lg` (hidden from 600 px), `actions` (wrapping button row), `tbadge-name wrap` / `drv-name wrap` (a name that wraps instead of an ellipsis), `stats-row` (a grid of `ui.stat`), `grid-stretch`.
Table row classes: `is-player` (the player's team or driver), `is-out`.
CSS variables: `--team` (player colour), `--team-r` (same, readable on dark), `--team-ink`, `--c-panel`, `--c-line`, `--c-pos`, `--c-neg`, `--c-warn`.

## Layout at any size (Update 3)

Shell modes, set on `<html data-shell>` by `js/ui/shell.js` (`shellMode()`, also `ctx.shell.mode`):

| mode | when | chrome | content width |
|---|---|---|---|
| `phone` | window under 700 px wide, upright | two-row top bar, bottom tabs, More sheet | the window |
| `compact` | 700 to 1199 px wide, and every short landscape window (`<html data-short>`: 500 px high or less) | slim icon rail (64 px, 60 px when short) with a Menu drawer, one-row top bar (56 px, 46 px when short) | window minus the rail |
| `full` | 1200 px and wider | labelled rail 212 px, top bar 60 px | window minus 212 px |

The content area `.main` is a size container named `content`; so is every dialog (`.modal`). Screens query it, not the window:

```css
@container content (max-width: 599px) { /* narrow: phones upright, 568x320 */ }
@container content (min-width: 600px) and (max-width: 899px) { /* medium: 667x375 (607), tablets upright (704, 756), 869x554 (805), 932x430 (872) */ }
@container content (min-width: 900px) { /* wide: 1024 (960) and up */ }
```

- Do not write `@media (max-width: ...)` for screen layout. Use the container, auto-fit grids (`repeat(auto-fit, minmax(min(100%, 220px), 1fr))`), `minmax(0, 1fr)` and wrapping flex rows. No fixed pixel column that can be wider than its parent.
- A component that should follow its own card gets its own container (`container-type: inline-size`, unnamed or your own name; never name it `content`).
- A container is the containing block for `position: fixed` children. Overlays go through `ui` modal or onto `document.body`.
- Heights: `100dvh`, never `100vh`. `html[data-short]` is the hook for trimming vertical space. Safe areas: `var(--safe-t)`, `--safe-b`, `--safe-l`, `--safe-r`.
- Kit grids: `.grid-2` two columns from 600 px; `.grid-3` two from 600, three from 900; `.grid-4` one under 480, two to 899, four from 900; `.grid-2-1`, `.grid-1-2`, `.grid-3-2` one column under 900. Page padding 24 / 16 / 12 px.
- What the kit guarantees: `ui.kv` drops a long value under its label as one block; `ui.segmented` wraps inside its card; card heads and feet wrap; `.btn`, `.pill`, `.rating`, `.pos` never shrink or get cut; `ui.person` keeps the rating off the name; dialogs are never taller than the window and their buttons stay in view.
- `.row` does not wrap. A row of two or more buttons is `ui.actions(...)`; any other row that can run out of room takes `.row-wrap`.
- Top bar: the shell measures it and steps down (official name to short name, save label, manager line, cap room, tighter spacing, date, two-line name) until it fits. The team name is never cut; cash, next race, the save button and Continue always stay.

## Rules

- Layout follows the space a screen has, never the window. See "Layout at any size" below. Buttons, tabs, segmented options and inputs are 44 px tall on every touch device and under 700 px. Keep wide data inside `ui.table` (it scrolls in its own box) and mark secondary columns `hide: 'sm'` or `hide: 'md'`. A text column that should wrap instead of widening the table takes `cls: 'wrap'`. A name column that should take the spare width and trim on narrow content (first name dropped, ellipsis) takes `cls: 'grow'`. `ui.tabs` scrolls sideways inside its own box with a fade on the cut edge.
- Copy: sentence case, no em dashes, no emojis, no exclamation points. Card titles are short nouns.
- Logos only through `ui.logo` and `ui.teamBadge`. Never draw a brand mark.
- Do not add global CSS. If you need styles the kit lacks, put a `<style>` in your screen under a class prefix of your screen id, or ask fm_shell_builder to add the component.

## Low windows (28 Nov, after the layout audit)

- Landscape windows up to 640 px high (869x554, 960x540): `ui.page` puts the kicker beside the title and hides `sub`; `.stats-row` values are 26 px.
- `html[data-short]` (height 500 or less, wider than tall): 24 px title, `.stats-row` is one tight row with 22 px values and no `stat-sub` (a sub that holds a `<b>` stays), page gaps are 12 px. A kicker with no room beside the title drops out whole. Do not put anything in `sub` that the player cannot find elsewhere on the screen.
- Toasts sit at the top of the screen while a dialog is open, so they never cover its buttons.
- `ui.steps` items are 44 px high on touch.
- Reduced motion: app.css sets transition-duration to 0s (never 1ms: any duration above zero makes every property change a transition and breaks code that measures after a class change).

## The twelfth team (Update 12)

- `bindState(state)` registers the definition in `state.customTeams` (id `team12`) so `teamById`, `teamInfo` and every badge answer for it, and unregisters it when the bound career has 11 teams. Never walk `TEAMS` for a career's grid: use `S.teamIds(state)`.
- A founded team has no logo file. `teamLogoUrl('team12')`, `ui.teamBadge('team12')` and `ui.teamLogo('team12')` give its badge: `teamBadge(record)` from js/livery-slots.js (SVG data URL, 96 x 64), drawn from the three letter code and the three paints of the entry (`def.livery.base / secondary / accent`), so it is the same badge as on the car, the kit and the garage. The plain plate with the code is only the fallback should the livery module fail. Pass `{ record: def }` for a definition that is not registered: the preview in the entry form, or a line of the saves list through `savedTeam(meta)`, which reads `custom`, `code`, `color`, `color2` and, when the line carries it, `badge` (the three paints as hex strings; without it the badge is drawn from `color` and `color2`).
- The Livery step of the entry form shows the six generic designs as `designThumb(designId, { base, secondary, accent })` pictures (160 x 64, repainted while a colour is dragged) and, for "Generate it", the result of `autoLivery` as core's `previewTeam` returns it (design, three paints, finish) for the brand the player chose to follow: team name, engine maker or title partner.
- `teamLogoUrl(id, { small: true })` and every `ui.teamBadge` below size `xl` use the file `<logo>-mark` when a look has one (Gucci Racing: `alpine-gucci-mark`).
- Screen `newteam` (js/ui/screens/newteam.js, no chrome, not in the navigation): open with `ctx.nav('newteam')`. When no entry can be made it says when the window opens: `teamEntryOpens(state, entry)` gives `{ season, year, afterRound, race, date }` (the game's `entry.opens` when it has one, else the last round of the calendar while a season runs; null when the entry is open, the grid is full or the reason is not the calendar) and `teamEntryOpensText(o, { long })` the sentence ("Entry opens after the last race of 2027", long: with the race, its date and how long the window stays open). The hub shows the short sentence as one quiet line (`.hub-entry-soon`) that opens the screen; the open card (`.hub-entry`) is unchanged. In the form: a code that reads as another team is refused (`previewTeam().errors.code`, or the screen's own check against `suggestTeamCode(short)` of each team), a code equal to a contracted driver's timing code and a team colour close to another team's (CIE76 under 17) are warnings (`previewTeam().warnings.code / .livery` when the game gives them, else the screen's own). Next always looks enabled; a step that is not complete shows the reason at the field and, on wide screens, beside the button. While a text field has the focus on a phone the preview folds to the badge row (`.nt-typing`) and the field is scrolled above the keyboard (visualViewport). The confirm step shows `money.capped` against the cap when the game gives it, and says which costs are outside the cap. A screen may set `action` in `registerScreen` for the label of an inbox link to it (default `Open <title>`).
- `careerLabelBefore(state)` before and `followCareerLabel(state, before)` after any move of the manager (founding a team he runs, a job change): the career name follows ("Team Principal, Dawg Grand Prix") while it still is the one the game wrote; a name the player typed stays.
- `gridView` in parts.js draws up to 26 slots (24 cars with a twelfth team). The qualifying text on the Race weekend screen follows the number of cars on the grid.

## A team named after a brand (Update 14b)

- A founded team whose name carries its works engine maker or its title partner has `def.identity` (a brand id; it lives on the definition only, so read it live from `teamById.team12.identity`). Its badge is that brand's real logo: `teamLogoUrl('team12')`, `ui.teamBadge('team12')` and `ui.teamLogo('team12')` return `teamBadge(def, { on })` of js/livery-slots.js, which is `identityBadge(def, { on, small: true })` (the compact mark where the brand has one, else the logo when it is no wider than 4:1) and otherwise the drawn badge in the brand's colours. At size `xl` (`small: false`) a wordmark up to 6:1 is allowed as well; pass `compact: true` to `ui.teamBadge` for an xl box that CSS shrinks (the builder preview does). Some marks are taller than wide (Porsche crest 0.75, Renault 0.76): `.tbadge-mark img` fits them inside the box, do not assume landscape.
- A record given to the kit (`{ record: def }`, `savedTeam(meta)`) carries its own identity. `savedTeam(meta)` reads `meta.identity` (the game writes it for a founded team the player runs). A record without an identity is drawn from its own colours even while a career with a brand team is bound.
- Screen `newteam`, order of steps: Engine, Title partner, Name, Livery, Who runs it, Confirm (`.nt-body[data-step]` = `engine | title | name | livery | run | confirm`). The options are re-read with `teamEntryOptions(state, { engine, title })` whenever one of the two changes.
- Engine step: two tabs (`.nt-step .seg-opt`, "Customer supply" and "Works team"). Cards `.nt-eng[data-engine][data-kind]` read `name, maker, brand, kind, tags, power, rating, projected, fee, funding, note, car, ok, reason` from the car department's rows. Tags are chips (`.nt-tag.tag-works | tag-fia | tag-first`). A first unit shows the middle of its projection with the range under it ("85 to 95").
- Title step: `.nt-brand-none` ("No title partner") when the engine is a works maker; rows that come back `ok: false` are shown off with the reason.
- Name step: `options.ideas` as tappable rows (`.nt-idea[data-idea][data-brand]`, brand ideas with the logo the badge would be) and chips for the manager's own ideas (`.nt-chip[data-idea]`). A tap fills name, short name, code and `form.identity` and redraws the preview at once. A typed name sets the identity when it carries the works maker or the title partner as a whole word, else clears it. `.nt-ident` says what the brand takes. The form sends `identity` (brand id or null); `errors.identity`, `errors.name`, `errors.code` and `warnings.code` from `previewTeam` show at the fields.
- Confirm: an Engine row for a works team, a customer supply, FIA approval and a first unit with its range; "None. <Maker> takes the title places" for a works team without a partner; an Identity row; works funding in the money (`money.worksFunding`, `money.engineFee` 0).

## The player's post (Update 15), from `js/ui/parts.js`

The player is always the chief executive. He is the team principal as well ('both'), or has one beside him ('ceo').

- `postOf(state)` -> `'both' | 'ceo'` (a career from before the posts reads as 'both').
- `postTitle(stateOrPost, { long })` -> `'CEO and team principal'` or `'CEO'`; `long: true` writes `'Chief executive'`.
- `principalOf(state, teamId)` -> the team's principal as the people module lists him (`{ id, name, cc, salary, ... }`), or `null` when the team has none or the principal is the player.
- `postChoice({ value, onChange(post), both, ceo, ceoOff, label = 'Your role' })` -> a radio group with the two options. `both` and `ceo` are the lines under each option; `ceoOff` disables the second and gives the reason. It keeps its own state, so the caller only stores the value. Selectors: `.post-choice`, `.post-opt[data-post="both"|"ceo"]`, `.post-opt.on`.

Used by the board screen (accepting a job: `G.acceptOffer(state, teamId, { post })`) and the twelfth team builder (`form.post` when `form.manage`).

## Track fit and the drivers step (Update 16)

Track fit, from `js/ui/parts.js`. The numbers are the car department's (`trackFit` / `trackFits` in `js/mgr/car.js`); the shell only shows them, always as an estimate.

- `trackFit(state, roundOrCircuitId, teamId?)` -> the fit or `null`; `trackFits(state, teamId?)` -> `{ [circuitId]: fit }` or `{}`. Both are safe when the function or the state is missing. The team defaults to the player's.
- `fitChip(fit)` -> the kit pill with the gauge icon reading Strong, Level or Weak (`.fit-chip`, `data-fit="strong|level|weak"`, the reason as its title), or `null`. There is no `ui.chip`; the chip is `ui.pill(label, tone, { icon: 'gauge' })`.
- `fitLine(fit, { onOpen })` -> one line for a card (`.fit-line`): the chip, the reason, and "Track fit estimate: 0.08 s a lap faster, 3rd of 12 on car pace". With `onOpen` it is a button with a chevron.
- Where it shows: every round of the calendar (`.cal-date .fit-chip`), the Circuit tab of the round dialog, and the weekend screen (the next round card, and above the sessions once a weekend is open). The line opens `fit.nav` (`ctx.nav(fit.nav.screen, fit.nav.params)`).
- The calendar date column widens when the chips are there: `.cal:has(.fit-chip) { --cal-date: 252px }`.

The Drivers step of the twelfth team builder (`js/ui/screens/newteam.js`, step id `drivers`, between `run` and `confirm`).

- Reads `G.teamEntryOptions(state, { engine, title, manage }).drivers` (or `people.entryDrivers(state, { works, manage, engine })`): `{ season, held, lengths, defaults: { race, reserve }, note, rows: [{ id, name, cc, age, overall, kind, from, ok, reason, race, raceNote, reserve, reserveNote, joins, joinNote, pay, reservePay }] }`.
- Sends `form.drivers`: `null` while the game decides (the default), or `{ race: [idA, idB], reserve: id | null, years: { [id]: n } }`. `years` is sent only when the player runs the team.
- Reads back `G.previewTeam(...).errors.drivers`, `.lineup` and `.lineupPay` for the confirmation.
- Selectors: `.nt-body[data-step="drivers"]`, `.nt-pick .seg-opt` (Let the game decide / Pick the drivers), `.nt-seat[data-seat="race|reserve"]` with `.nt-year[data-years]` and `.nt-seat-x`, `.nt-seats-sum`, `.nt-drv-tools .seg-opt` (Available / Not available), `.nt-drv-search input`, `.nt-drv[data-driver][data-role]` with the buttons "Race seat", "Reserve", "Remove", `[data-err="drivers"]`, and `[data-lineup]` in the Drivers row of the confirmation.
- A rival-run entry shows no pay and no length control: the rival team writes the contracts.

## Practice summary (Update 16, section 9)

- `toast(text, kind, { ms, sub })`: `sub` is one line or an array of lines under the message (`.toast-long`, `.toast-body b` and `small`). Without `sub` the toast is as before.
- `practiceFound(state, result, driverId)` (`js/ui/parts.js`) -> `{ driverId, bars: [{ id: 'setup'|'knowledge'|'tyreData', label: 'Setup'|'Track'|'Tyre data', value, pct, from, fromPct }], text, why, startText }` or `null`. It reads only what the practice result recorded: `result.prep[driverId]` (fallback `state.weekend.prep`) and `result.prepInfo[driverId] = { start, why: [phrases] }`. Nothing is taken from today's staff, so a practice run before this update shows bars and no reason.
- `practiceBlock(state, result, driverIds)` -> `.prep-found > .prep-car[data-driver]` with `.prep-bar[data-bar]` (class `split` when the start was recorded: the dimmer first part is where the car started) and `.prep-why`.
- The weekend screen shows the block at the top of the practice session's Results tab, and the toast after a practice (simulated or live) lists each car: "Ocon: Setup 35%, Track 45%, Tyre data 38%" and "Setup started at 21%: simulator level 2, new pairing, Jody Egginton 80".
