// Pit brand atlas: the partner logos a team carries in the pit lane, drawn once per race view into one texture.
// Owner: fm_graphics_engineer.
//
// buildPitBrandAtlas({ teams, slots, surfaces, signs, quality, aniso }) -> Promise<{ tex, uv(i, name), has(i, name), brand(i, name), dispose() }>
//   teams     the season teams of the pit boxes, in box order (box i belongs to teams[i])
//   slots     per team the resolved partner positions (js/livery-slots.js resolveSlots): the PIT_SLOTS below
//   surfaces  per team the colour each logo sits on: { crewSuit, crewHelmet, pitGantry, garage, garageBar, pitWall, ... } as '#rrggbb';
//             optional garageInk (lettering of the team name) and paint (js/scenery/teamlook.js teamPaint: logo, short)
//   signs     the sign atlas of the circuit (js/scenery/signs.js): the team marks are copied from it as cell 'mark'
// A cell is filled edge to edge with its surface colour, so a patch of it disappears into the cloth, the helmet shell or
// the panel it sits on. The logo keeps its own aspect and a clear margin; the variant comes from brandLogo() for that
// surface, with a backing plate when brandLogo asks for one. A brand without artwork is set in type. An empty position
// has no cell: has() is false and the scene stays plain there.
import * as THREE from 'three';
import { brandLogo, surfaceKind } from '../data/brand-assets.js';
import { loadImage, TEAM_LOGO_WHITE_PNG } from '../data/assets.js';
import { brandById } from '../data/sponsors.js';
import { canvas } from './textures.js';
import { drawWeb, teamBoardLogo } from './teamlook.js';

import { PIT_SLOTS, CELL, MONO, cellAspect, BOARD, boardBands } from './pitlayout.js';
export { PIT_SLOTS, cellAspect, BOARD, boardBands };
const FONT = '"Helvetica Neue", Arial, sans-serif';
const lumHex = hex => { const v = parseInt(String(hex).slice(1, 7), 16); return (0.299 * (v >> 16 & 255) + 0.587 * (v >> 8 & 255) + 0.114 * (v & 255)) / 255; };
const inkOn = hex => (surfaceKind(hex).mono === 'white' ? '#ffffff' : '#111111');
const nameOf = id => (brandById[id] && brandById[id].name) || String(id || '');

function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r); g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}
// the logo, centred in a box, never stretched; a plate behind it when the colour artwork needs one on this surface
function drawLogo(g, img, info, cx, cy, mw, mh) {
  const ar = img.width / img.height;
  // a compact badge reads smaller than a wordmark of the same height: it may stand a little taller
  let h = mh, w = h * ar;
  if (w > mw) { w = mw; h = w / ar; }
  if (info && info.plate) {
    let pad = Math.max(2, h * 0.2);
    const k = Math.min(1, mw / (w + 2 * pad), mh / (h + 2 * pad));
    w *= k; h *= k; pad *= k;
    g.fillStyle = info.plate; rrect(g, cx - w / 2 - pad, cy - h / 2 - pad, w + 2 * pad, h + 2 * pad, pad * 0.55); g.fill();
  }
  g.drawImage(img, cx - w / 2, cy - h / 2, w, h);
}
// a brand without artwork: its name in type, in the single colour that reads on the surface
function drawName(g, name, cx, cy, mw, mh, ink) {
  let fs = mh * 0.78; g.font = `700 ${fs}px ${FONT}`;
  const m = g.measureText(name).width;
  if (m > mw) { fs *= mw / m; g.font = `700 ${fs}px ${FONT}`; }
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, cx, cy + fs * 0.04);
}

export async function buildPitBrandAtlas({ teams, slots, surfaces, signs = null, quality = 'med', aniso = 4 }) {
  let k = quality === 'low' ? 0.5 : quality === 'med' ? 0.75 : 1;
  const W = quality === 'low' ? 1024 : quality === 'med' ? 1536 : 2048, GUT = Math.max(6, Math.round(14 * k)), MAXH = W * 2;
  const load = async url => { if (!url) return null; try { return await loadImage(url); } catch (e) { return null; } };
  // what goes where
  const items = [];
  teams.forEach((t, i) => {
    const sl = slots[i] || {}, sf = surfaces[i] || {};
    for (const name of PIT_SLOTS) {
      const brand = sl[name];
      if (!brand || (name === 'garage' && brand === t.id)) continue;       // the team's own name is already on its board
      const surface = sf[name] || '#15151e';
      // small prints on cloth and on a helmet shell are single colour unless the surface is white or silver
      const opts = MONO.has(name) && surfaceKind(surface).kind !== 'light' ? { prefer: 'mono' } : {};
      let info = null; try { info = brandLogo(brand, surface, opts); } catch (e) { info = null; }
      items.push({ i, name, brand, surface, info, img: null, team: t, bar: sf.garageBar, teamInk: sf.garageInk || null, paint: sf.paint || null });
    }
    if (signs && signs.has('team:' + t.id)) items.push({ i, name: 'mark', team: t });
  });
  const teamImg = {};
  await Promise.all([
    ...items.filter(it => it.info).map(async it => { it.img = await load(it.info.png || it.info.url); }),
    ...teams.filter((t, i) => items.some(it => it.i === i && it.name === 'garage')).map(async t => { const p = (surfaces[teams.indexOf(t)] || {}).paint; teamImg[t.id] = await load(p ? teamBoardLogo(p) : (TEAM_LOGO_WHITE_PNG || {})[t.id]); }),
  ]);
  // shelf packing, tallest first. With every position of every team sold the cells are drawn a little smaller, so the
  // texture never grows past twice its width
  const order = items.slice().sort((a, b) => CELL[b.name].h - CELL[a.name].h || CELL[b.name].w - CELL[a.name].w);
  let H = 64;
  for (let pass = 0; pass < 6; pass++) {
    for (const it of items) { it.w = Math.round(CELL[it.name].w * k); it.h = Math.round(CELL[it.name].h * k); }
    let x = GUT, y = GUT, rowH = 0;
    for (const it of order) {
      if (x + it.w + GUT > W) { x = GUT; y += rowH + GUT; rowH = 0; }
      it.x = x; it.y = y; x += it.w + GUT; rowH = Math.max(rowH, it.h);
    }
    H = Math.max(64, Math.ceil((y + rowH + GUT) / 4) * 4);
    if (H <= MAXH) break;
    k *= Math.max(0.7, Math.sqrt(MAXH / H) * 0.97);
  }
  const c = canvas(W, H), g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.fillStyle = '#777'; g.fillRect(0, 0, W, H);
  const half = GUT / 2;
  for (const it of items) {
    const { x: X, y: Y, w, h } = it;
    if (it.name === 'mark') {
      // the team mark of the garage boards, copied with its own background
      const r = signs.uv('team:' + it.team.id), sw = signs.canvas.width, sh = signs.canvas.height;
      const sx = r[0] * sw, sy = (1 - r[3]) * sh, sW = (r[2] - r[0]) * sw, sH = (r[3] - r[1]) * sh;
      g.drawImage(signs.canvas, sx, sy, sW, sH, X - half, Y - half, w + GUT, h + GUT);
      g.drawImage(signs.canvas, sx, sy, sW, sH, X, Y, w, h);
      continue;
    }
    g.fillStyle = it.surface; g.fillRect(X - half, Y - half, w + GUT, h + GUT);
    const ink = inkOn(it.surface);
    if (it.name === 'garage') {
      // the board on the garage wall: the team on the left, a hairline, the garage partner on the right
      // This plate covers the team sign. Carry its striped hem forward,
      // leaving the sponsor and team lockups centred above it.
      const web = it.paint?.web;
      const bar = it.bar || ink, bh = Math.round(h * (web ? 0.16 : 0.1)), cy = Y + (h - bh) * 0.5;
      g.fillStyle = bar; g.fillRect(X - half, Y + h - bh, w + GUT, bh + half);
      if (web) drawWeb(g, web, X - half, Y + h - bh, w + GUT, bh, bar);
      const img = teamImg[it.team.id], name = String((it.paint && it.paint.short) || it.team.short || it.team.name || '').toUpperCase();
      const zoneW = w * 0.43, gap = w * 0.022;
      let ih = h * 0.5, iw = img ? ih * img.width / img.height : 0;
      if (iw > w * 0.17) { iw = w * 0.17; ih = iw * img.height / img.width; }
      let fs = h * 0.3; g.font = `700 ${fs}px ${FONT}`;
      let tw = g.measureText(name).width; const maxT = zoneW - iw - (img ? gap : 0);
      if (tw > maxT) { fs *= maxT / tw; g.font = `700 ${fs}px ${FONT}`; tw = maxT; }
      const total = iw + (img ? gap : 0) + tw, x0 = X + w * 0.04 + (zoneW - total) / 2;
      if (img) g.drawImage(img, x0, cy - ih / 2, iw, ih);
      g.fillStyle = it.teamInk || (lumHex(it.surface) > 0.62 ? '#111111' : '#ffffff'); g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(name, x0 + iw + (img ? gap : 0), cy + fs * 0.04);
      g.globalAlpha = 0.3; g.fillStyle = ink; g.fillRect(Math.round(X + w * 0.505), Math.round(cy - h * 0.25), Math.max(1, Math.round(2 * k)), Math.round(h * 0.5)); g.globalAlpha = 1;
      const cx = X + w * 0.755, mw = w * 0.4, mh = h * 0.52;
      if (it.img) drawLogo(g, it.img, it.info, cx, cy, mw, mh); else drawName(g, nameOf(it.brand), cx, cy, mw, mh * 0.7, ink);
      continue;
    }
    const cell = CELL[it.name], mw = w * cell.mw, mh = h * cell.mh;
    if (it.img) drawLogo(g, it.img, it.info, X + w / 2, Y + h / 2, mw, mh); else drawName(g, nameOf(it.brand), X + w / 2, Y + h / 2, mw, mh * 0.8, ink);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  const map = new Map(items.map(it => [it.i + ':' + it.name, it])), pad = 1;
  return {
    tex, canvas: c, width: W, height: H, cells: items.length,
    has: (i, name) => map.has(i + ':' + name),
    brand: (i, name) => { const it = map.get(i + ':' + name); return it ? it.brand || null : null; },
    // [u0, v0, u1, v1], v up; null when the team has nothing in that position
    uv: (i, name) => { const r = map.get(i + ':' + name); return r ? [(r.x + pad) / W, 1 - (r.y + r.h - pad) / H, (r.x + r.w - pad) / W, 1 - (r.y + pad) / H] : null; },
    dispose() { tex.dispose(); },
  };
}

// ------------------------------------------------------------------------------------------------ the partner board
// The partner board on the back wall of a garage (update 11): a headline row of up to 8 large names and up to 52 standard
// names on two lines of 26, across the full width of the wall. Sizes in metres; the board hangs with its top edge at
// BOARD.y1 and is only as tall as the rows that hold a name.
/**
 * buildBoardAtlas({ teams, rows, surfaces, hero, quality, aniso }) -> { tex, pieces(i), names(i), height(i), drawn, ready, dispose() }
 *   rows      per team { top, row } (brand ids)          surfaces  per team { board, bar } as '#rrggbb'
 *   hero      Set of team indices drawn at twice the resolution (the player's team)
 *   pieces(i) -> [{ f0, f1, y0, y1, uv }]: the part of the wall width (0..1, left to right as read) and of the board
 *             height (metres below its top edge) a rectangle of the texture covers
 * The texture exists at once with the plain boards; the logos are loaded and drawn afterwards (ready resolves then).
 * On the light tier the other teams show their headline row only.
 */
export function buildBoardAtlas({ teams, rows, surfaces, hero = new Set(), quality = 'med', aniso = 4 }) {
  const low = quality === 'low', W = low ? 1024 : quality === 'med' ? 1536 : 2048, GUT = low ? 6 : 10;
  const plans = teams.map((t, i) => {
    const L = boardBands(rows[i]); if (!L.names) return null;
    const isHero = hero.has(i), bands = low && !isHero ? L.bands.filter(b => b.kind === 'top') : L.bands;
    if (!bands.length) return null;
    const y0 = bands[0].y0, y1 = bands[bands.length - 1].y1, n = isHero ? 2 : 1, s = (W - 2 * GUT) / (BOARD.width / n);
    const sf = surfaces[i] || {};
    return { i, names: L.names, bands, y0, y1, s, surface: sf.board || '#15151e', bar: sf.bar || '#ffffff', pieces: Array.from({ length: n }, (_, k) => ({ m0: BOARD.width * k / n, m1: BOARD.width * (k + 1) / n, w: W - 2 * GUT, h: Math.max(4, Math.round((y1 - y0) * s)) })) };
  });
  let y = GUT;
  for (const p of plans) if (p) for (const pc of p.pieces) { pc.x = GUT; pc.y = y; y += pc.h + GUT; }
  const H = Math.max(16, Math.ceil(y / 4) * 4);
  const c = canvas(W, H), g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.fillStyle = '#777'; g.fillRect(0, 0, W, H);
  const half = GUT / 2;
  // every logo of a board: where it sits, and the artwork for that surface
  const jobs = [];
  for (const p of plans) {
    if (!p) continue;
    for (const b of p.bands) {
      const top = b.kind === 'top';
      for (const a of b.at) {
        let info = null; try { info = brandLogo(a.id, p.surface, top ? {} : { prefer: 'mono' }); } catch (e) { info = null; }
        jobs.push({ p, b, brand: a.id, info, img: null, cx: a.x, mw: top ? Math.min(a.w * 0.78, 1.6) : Math.min(a.w * 0.8, 0.52), mh: top ? 0.36 : 0.15 });
      }
    }
  }
  const paint = () => {
    for (const p of plans) {
      if (!p) continue;
      for (const pc of p.pieces) {
        g.fillStyle = p.surface; g.fillRect(pc.x - half, pc.y - half, pc.w + GUT, pc.h + GUT);
        // a hairline in the team's second colour under the headline row
        const t = p.bands[0];
        if (t.kind === 'top' && p.bands.length > 1) { g.fillStyle = p.bar; g.fillRect(pc.x - half, pc.y + (t.y1 - p.y0) * p.s, pc.w + GUT, Math.max(1, BOARD.gap * p.s)); }
      }
    }
    const ink = hex => inkOn(hex);
    for (const j of jobs) {
      const p = j.p, cy = ((j.b.y0 + j.b.y1) / 2 - p.y0) * p.s;
      for (const pc of p.pieces) {
        if (j.cx + j.mw / 2 < pc.m0 || j.cx - j.mw / 2 > pc.m1) continue;
        g.save(); g.beginPath(); g.rect(pc.x - half, pc.y - half, pc.w + GUT, pc.h + GUT); g.clip();
        const X = pc.x + (j.cx - pc.m0) * p.s, Y = pc.y + cy;
        if (j.img) drawLogo(g, j.img, j.info, X, Y, j.mw * p.s, j.mh * p.s); else if (j.done) drawName(g, nameOf(j.brand), X, Y, j.mw * p.s, j.mh * p.s * 0.8, ink(p.surface));
        g.restore();
      }
    }
  };
  paint();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  const out = {
    tex, canvas: c, width: W, height: H, drawn: false, logos: jobs.length,
    names: i => (plans[i] ? plans[i].names : 0),
    pieces: i => {
      const p = plans[i]; if (!p) return [];
      return p.pieces.map(pc => ({ f0: pc.m0 / BOARD.width, f1: pc.m1 / BOARD.width, y0: p.y0, y1: p.y1, uv: [(pc.x + 1) / W, 1 - (pc.y + pc.h - 1) / H, (pc.x + pc.w - 1) / W, 1 - (pc.y + 1) / H] }));
    },
    dispose() { out.gone = true; tex.dispose(); },
  };
  const load = async j => { if (j.info) { try { j.img = await loadImage(j.info.png || j.info.url); } catch (e) { j.img = null; } } j.done = true; };
  // the player's board first, then the others: two uploads of the texture at most
  out.ready = (async () => {
    const first = jobs.filter(j => hero.has(j.p.i)), rest = jobs.filter(j => !hero.has(j.p.i));
    for (const group of [first, rest]) {
      if (!group.length) continue;
      await Promise.all(group.map(load));
      if (out.gone) return out;
      paint(); tex.needsUpdate = true;
    }
    out.drawn = true;
    return out;
  })();
  return out;
}
