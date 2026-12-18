// How a team is painted in the race scene: garage walls, team boards, pit box paint, pit lane furniture and crew kit.
// One place decides it, from the team visual of the session (teams[id] of createRaceView) with the season data as the
// fallback. A team that carries a look (js/livery-slots.js TEAM_LOOKS, for example Alpine as Gucci Racing) takes the
// look's colours, logo and web stripe; the player's own repaint (visual.livery.colors) wins over both.
// Pure and Node safe. Owner: fm_graphics_engineer.
import { TEAMS, teamById } from '../data/season.js';
import * as SLOTS from '../livery-slots.js';
import * as ASSETS from '../data/assets.js';

const isHex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const pick = (...v) => v.find(isHex) || null;
const SEASON = TEAMS.slice(0, 11), isSeason = id => SEASON.some(t => t.id === id);
/** Pit boxes of the lane: the eleven season teams, and one more for a team founded in the career. */
export const MAX_BOXES = 12;

/**
 * The teams of a session in pit box order: the season teams, then a team founded in a career (an id in `teams` that
 * the season data does not list, for example 'team12'). teams = { [teamId]: TeamVisual } or nothing. With no founded
 * team this is the season list, so the pit lane is the one it always was.
 *   -> [{ id, name, short, code, color, color2, founded }]
 */
export function sceneTeams(teams) {
  const list = SEASON.slice();
  if (teams && typeof teams === 'object') for (const id of Object.keys(teams)) {
    if (list.length >= MAX_BOXES) break;
    if (!id || isSeason(id)) continue;
    const v = teams[id] && typeof teams[id] === 'object' ? teams[id] : {}, d = teamById[id] || {};
    const name = String(v.name || d.name || v.short || d.short || id);
    list.push({ ...d, ...v, id, name, short: String(v.short || d.short || name), code: String(v.code || d.code || name.slice(0, 3)).toUpperCase(),
      color: pick(v.color, d.color, '#888888'), color2: pick(v.color2, d.color2, '#ffffff'), founded: true });
  }
  return list;
}
/** Box of a team in the lane: its place in the season list; any other team stands in the twelfth box (index 11). Same rule as js/race/tracks.js boxIndexOf. */
export const boxIndexOf = teamId => { const i = SEASON.findIndex(t => t.id === teamId); return i < 0 ? SEASON.length : i; };

/**
 * teamPaint(teamId, visual) ->
 *   { id, short, look, own, logo, main, second, box, ink, web, crew }
 * main / second: the two colours of the team's surfaces (walls, board background and bar, gantry, pit wall stand)
 * box: the paint of the pit box on the lane; ink: lettering colour on the team board, null = black or white by contrast
 * web: [a, b, c] three equal stripes or null; crew: { suit, band, helmet, stripe } or null (derive from main / second)
 * own: true when the colours come from the player's repaint
 */
export function teamPaint(teamId, visual) {
  const base = TEAMS.find(t => t.id === teamId) || teamById[teamId] || {}, v = visual || {};
  const colors = (v.livery && v.livery.colors) || null, own = !!(colors && isHex(colors.base));
  let look = null;
  if (!own) { try { look = SLOTS.lookOf ? SLOTS.lookOf(v, teamId) : null; } catch (e) { look = null; } }
  const lv = (look && look.livery) || {};
  const main = pick(own && colors.base, lv.base, v.color, base.color, '#888888');
  const second = pick(colors && !look && colors.secondary, look && look.color, v.color2, base.color2, '#ffffff');
  const web = look && Array.isArray(look.web) && look.web.length === 3 && look.web.every(isHex) ? look.web.slice() : null;
  return {
    id: teamId, short: v.short || base.short || v.name || base.name || '', look, own,
    // a founded team has no logo file: its badge is drawn from its definition (js/livery-slots.js teamBadge)
    founded: !isSeason(teamId), def: isSeason(teamId) ? null : { ...base, ...v, id: teamId },
    logo: v.logo || (look && look.logo) || teamId,
    main, second,
    box: pick(own && colors.base, look && look.color, v.color, base.color, '#ffffff'),
    ink: look ? pick(look.color) : null,
    web, crew: (look && look.crew) || null,
  };
}

/** The paint of every team of the session in box order (sceneTeams). teams = { [teamId]: TeamVisual } or nothing. */
export function teamPaints(teams) {
  return sceneTeams(teams).map(t => teamPaint(t.id, teams && teams[t.id]));
}

/**
 * The team logo for a board in the scene. A look's own mark is drawn for dark surfaces (gold on black), so it comes
 * from the dark table; every other team uses its single colour white mark as before. -> url or null
 */
export function teamBoardLogo(paint) {
  const W = ASSETS.TEAM_LOGO_WHITE_PNG || {}, D = ASSETS.TEAM_LOGO_PNG || {};
  if (paint.founded && !W[paint.logo] && !D[paint.logo]) {
    try { const b = typeof SLOTS.teamBadge === 'function' ? SLOTS.teamBadge(paint.def || { id: paint.id }) : null; return typeof b === 'string' && b ? b : null; } catch (e) { return null; }
  }
  if (paint.look && paint.logo !== paint.id) return D[paint.logo] || W[paint.logo] || W[paint.id] || null;
  return W[paint.logo] || W[paint.id] || null;
}

/**
 * Paints a web stripe (three equal bands running along x) into a 2D canvas rectangle, with a hairline in `edge` on
 * the two long sides when given.
 */
export function drawWeb(g, web, x, y, w, h, edge = null) {
  const e = edge ? Math.max(1, Math.round(h * 0.09)) : 0, bh = (h - 2 * e) / 3;
  if (edge) { g.fillStyle = edge; g.fillRect(x, y, w, h); }
  web.forEach((c, k) => { g.fillStyle = c; g.fillRect(x, y + e + bh * k - (k ? 0.5 : 0), w, bh + (k < 2 ? 1 : 0)); });
}
