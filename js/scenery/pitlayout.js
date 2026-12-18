// Pit lane layout: which partner positions the pit lane draws, the size of their atlas cells, and how the names of the
// partner board are laid out on the garage wall. No imports, so tests and the 2D scenes can read it. Owner: fm_graphics_engineer.

export const PIT_SLOTS = ['crewSuit', 'crewHelmet', 'pitGantry', 'garage', 'pitWall',
  // update 11: more places in the garage and on the pit wall stand
  'garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets', 'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard'];
// cell size in pixels at full scale, and the share of the cell the logo may take (width, height)
export const CELL = {
  crewSuit: { w: 304, h: 112, mw: 0.86, mh: 0.66 },
  crewHelmet: { w: 200, h: 80, mw: 0.84, mh: 0.62 },
  pitGantry: { w: 528, h: 110, mw: 0.8, mh: 0.55 },
  pitWall: { w: 480, h: 100, mw: 0.78, mh: 0.55 },
  garage: { w: 928, h: 205 },
  mark: { w: 272, h: 60 },
  garageHeader: { w: 480, h: 108, mw: 0.8, mh: 0.56 },
  garageWallLeft: { w: 448, h: 100, mw: 0.8, mh: 0.56 },
  garageWallRight: { w: 448, h: 100, mw: 0.8, mh: 0.56 },
  garageFloor: { w: 440, h: 130, mw: 0.84, mh: 0.6 },
  garageCabinets: { w: 240, h: 64, mw: 0.84, mh: 0.62 },
  tyreBlankets: { w: 200, h: 64, mw: 0.88, mh: 0.66 },
  pitWallCanopy: { w: 480, h: 100, mw: 0.78, mh: 0.55 },
  pitWallScreens: { w: 256, h: 56, mw: 0.86, mh: 0.64 },
  pitWallSide: { w: 208, h: 130, mw: 0.82, mh: 0.6 },
  pitBoard: { w: 240, h: 80, mw: 0.86, mh: 0.64 },
};
// small prints that are single colour unless the surface is white or silver
export const MONO = new Set(['crewSuit', 'crewHelmet', 'tyreBlankets', 'pitWallScreens']);
export const cellAspect = name => CELL[name].w / CELL[name].h;

// ------------------------------------------------------------------------------------------------ the partner board
// The partner board on the back wall of a garage (update 11): a headline row of up to 8 large names and up to 52 standard
// names on two lines of 26, across the full width of the wall. Sizes in metres; the board hangs with its top edge at
// BOARD.y1 and is only as tall as the rows that hold a name.
// A garage has two car bays and a camera sees one of them. While a row is no more than half full (4 headline names, 13
// on a standard line) every name of it hangs in both bays, grouped over the team board of each car; a fuller row runs
// once across the whole wall.
export const BOARD = { width: 16.4, y1: 3.62, top: 0.54, line: 0.22, gap: 0.02, maxTop: 8, maxRow: 52, perLine: 26 };
const idsOf = (list, max) => { const out = []; for (const b of Array.isArray(list) ? list : []) if (b && typeof b === 'string' && !out.includes(b)) out.push(b); return out.slice(0, max); };
/**
 * boardBands(rows) -> { names, logos, height, bands: [{ kind: 'top' | 'row', y0, y1, ids, both, at: [{ id, x, w }] }] }
 * rows = { top: [brand ids], row: [brand ids] } (teamVisual.livery.boardRows). y in metres below the top edge of the
 * board. at: where each logo hangs: x the centre in metres from the left end of the wall as read, w the width it may
 * take. both: the row hangs in each bay (its names appear twice in at). More than 13 standard names fill two lines.
 */
export function boardBands(rows) {
  const top = idsOf(rows && rows.top, BOARD.maxTop), row = idsOf(rows && rows.row, BOARD.maxRow).filter(b => !top.includes(b));
  const bands = []; let y = 0, logos = 0;
  const add = (kind, h, ids, both) => {
    if (!ids.length) return;
    if (bands.length) y += BOARD.gap;
    const W = BOARD.width, n = ids.length, full = kind === 'top' ? BOARD.maxTop : BOARD.perLine, at = [];
    if (both) { const p = W / full; for (const c of [W / 4, W * 3 / 4]) ids.forEach((id, j) => at.push({ id, x: c + (j - (n - 1) / 2) * p, w: p })); }
    else ids.forEach((id, j) => at.push({ id, x: (j + 0.5) * W / n, w: W / n }));
    bands.push({ kind, y0: y, y1: y + h, ids, both, at }); y += h; logos += at.length;
  };
  add('top', BOARD.top, top, top.length <= BOARD.maxTop / 2);
  const half = BOARD.perLine / 2, both = row.length <= 2 * half;
  if (row.length > half) { const n = Math.ceil(row.length / 2); add('row', BOARD.line, row.slice(0, n), both); add('row', BOARD.line, row.slice(n), both); }
  else add('row', BOARD.line, row, true);
  return { names: top.length + row.length, logos, height: y, bands };
}
