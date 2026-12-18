# Lewis Hamilton 2026 Ferrari helmet: Perplexity placement notes

Written by asset_curator for car_modeler (js/helmet.js). Everything below is read off the official Bell Racing product
photography of the 2026 season helmet (Bell HP77, 1:2 "exact replica" made by Bell for Ferrari), cross-checked against written
descriptions of the race-worn helmets.

## The Perplexity logo on the crown

- What it is: the stacked (vertical) Perplexity logo, symbol on top and the lowercase wordmark "perplexity" underneath, both on one centred axis.
  It is the current official identity (heavy symbol with square ends, PPLX Sans Medium wordmark with the straight "y" and the "ty" ligature),
  not the older thin wordmark in `perplexity-wordmark-paperwhite.svg`.
- Color: solid black / Off Black (`#121516`), one color, no turquoise, no outline, no box. It sits directly on the matte yellow shell.
- Position: dead centre of the crown, on the left-right midline, inside the red pinstripe "teardrop" outline that frames the top of the shell.
  The symbol sits at or just ahead of the apex, the wordmark just behind it. It is the only mark inside that teardrop.
- Orientation: the top of the logo points to the FRONT of the helmet (towards the visor). It reads upright for a camera above and behind
  the driver (T-cam / onboard), and upright in a top-down view with the visor at the top of the picture.
- Size (measured on the top view): the wordmark spans about 39 % of the shell's maximum width (roughly 95 to 100 mm on a real helmet about 250 mm wide).
  The symbol is about 31 % as wide as the wordmark (symbol width 0.31 x wordmark width, symbol height about 1.1 x its width),
  centred above it, with a gap of about 0.06 x wordmark width between symbol and wordmark. Whole stack is roughly 1.7 : 1 (w : h) as seen from above.
- Note: on the helmet the wordmark is larger relative to the symbol than in the brand hub's vertical lockup file (there the symbol is 0.40 x wordmark width).
  To match the real helmet, compose it from the two official files, do not redraw anything:
  `perplexity-mark-offblack` (symbol) centred over `perplexity-wordmark-offblack`, using the proportions above.
  The ready-made `perplexity-lockup-vertical-offblack` is the acceptable simpler alternative.

Files (all official, unmodified, from https://www.perplexity.ai/hub/brand):

| Use | SVG | PNG (1024 px long side, transparent) | Ink box inside the file (x, y, w, h as fractions) |
|---|---|---|---|
| Symbol, black | `assets/brand/perplexity-mark-offblack.svg` | `perplexity-mark-offblack.png` | 0.1938, 0.1861, 0.6108, 0.6273 |
| Wordmark, black | `assets/brand/perplexity-wordmark-offblack.svg` | `perplexity-wordmark-offblack.png` | 0.1450, 0.3080, 0.7192, 0.3853 |
| Vertical lockup, black | `assets/brand/perplexity-lockup-vertical-offblack.svg` | `perplexity-lockup-vertical-offblack.png` | 0.1436, 0.1798, 0.7129, 0.6404 |
| Horizontal lockup, black | `assets/brand/perplexity-lockup-horizontal-offblack.svg` | `perplexity-lockup-horizontal-offblack.png` | 0, 0, 1, 1 |

The official files carry clear space around the artwork; use the ink box to place them tightly. Off White (`#FAF8F5`) versions of all four exist
with the same names ending `-offwhite` (for dark special-edition helmets and for UI). The same data is exported from `js/data/assets.js` as `PPLX` and `PPLX_INK`.

## Everything else visible from above (visor at the top of the picture)

- Ferrari shield (Scudetto: yellow shield, black prancing horse, "S F", Italian tricolore band along its top edge) on the forehead, centred,
  just above the visor strip. It is upright when seen from the front, so from above its "S F" end points to the visor.
- Red pinstripes: two angular "lightning" strokes run back from either side of the shield and join into the teardrop outline around the crown.
- UniCredit on both upper sides, running front to rear just outside the teardrop: red roundel (white "1" swoosh) at the front end, then
  "UniCredit" in black with a white keyline. Bitdefender in plain black directly below (outboard of) UniCredit on both sides.
- #44: NOT on the crown in 2026. Two small "44"s in yellow with a red outline sit on the upper sides at the rear, right behind the UniCredit logos
  (left and right of the Perplexity logo, well outboard and to the rear).
- HP roundel (blue disc `#4671CF`-ish, white "hp") centred on the rear spoiler lip, directly behind the Perplexity logo on the same midline,
  about 15 % of shell width in diameter. In the Bell photos it is rotated 180 degrees relative to the Perplexity logo (its top points to the rear).
- Nothing else is on the crown. Front to rear on the midline: visor strip (HP roundel), Ferrari shield, Perplexity stack, HP roundel, then BingX on the back.

## Rest of the helmet (for the full paint)

- Shell: matte yellow (2026 switched to a matte finish). Sampled colors: crown `#FCF246`, side `#FEF22A`, fading to a warmer gold `#E1B345` on the rear
  slope and in soft bands along the pinstripes. Pinstripes and accents are Ferrari red, sampled `#CA1B32`. Black rubber trim along the bottom edge.
- Sides: UniCredit (large) over Bitdefender, "44" behind; three swept red-outlined panels stepping down the side, each carrying small red-outlined
  five-point stars (seven in total, one per title: 3, 3 and 1). Red anodised visor pivots and HANS posts.
- Visor strip: white, blue HP roundel in the centre, "RICHARD MILLE" in black on a yellow section each side, Ray-Ban script by the pivot. Visor is a red/gold iridium mirror.
- Chin: Shell pecten with "V-Power" (driver's right of centre as worn; left of picture from the front), VistaJet below it.
- Rear, top to bottom: HP roundel, "BingX" (black), "HAM" in yellow block capitals with a black outline inside a red-outlined panel,
  "PERONI / NASTRO AZZURRO / 0.0%" in black, Bell Helmets oval sticker (white oval, red "BELL") at the base.

## Sources

- Bell Racing, "Lewis Hamilton 2026 F1 Season, Bell Mini Helmet 1:2 Scale" (official product photos incl. top view):
  https://www.bellcollectibles.com/p/lewis-hamilton-br-2026-f1-season/
  - top view: https://www.bellcollectibles.com/wp-content/uploads/2026/05/LEWIS-HAMILTON-2026-Mini-7.webp
  - rear: https://www.bellcollectibles.com/wp-content/uploads/2026/05/LEWIS-HAMILTON-2026-Mini-6.webp
  - front: https://www.bellcollectibles.com/wp-content/uploads/2026/05/LEWIS-HAMILTON-2026-Mini-4.webp
  - left 3/4: https://www.bellcollectibles.com/wp-content/uploads/2026/05/LEWIS-HAMILTON-2026-Mini-1.webp
- Race-worn confirmation that the Perplexity logo and name sit in the middle of the top with HP further back on the crown (Singapore 2026 helmet, Ferrari photos):
  https://123helmets.com/product/lewis-hamilton-2026-singapore-gp-f1-replica-helmet/
- "perplexity logo and wordmark on top", HP at the top front (Austin 2026 helmet): https://123helmets.com/f1-helmets/lewis-hamilton-space-helmet-2026-united-states-gp-austin/
- Perplexity branding on the top of the helmet since Imola 2025: https://www.planetf1.com/news/lewis-hamilton-ferrari-update-perplexity-helmet
- Perplexity x Lewis Hamilton announcement: https://www.perplexity.ai/hub/blog/perplexity-x-lewis-hamilton
- Official Perplexity logo files: https://www.perplexity.ai/hub/brand
  (zip: https://frontend-cdn.perplexity.ai/_agi_assets/marketing/hub/brand/downloads/2026-11-19/perplexity-all-logos.zip)
