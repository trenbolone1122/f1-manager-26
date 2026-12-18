// Track map with every car, drawn from the real circuit centre line (fm_race_hud_builder).
import { circuitById } from '../../circuits/index.js';
import { el, inkOn } from './util.js';

export function createMap(dir, config, { onFocus } = {}) {
  const root = el('div', 'rc-map rc-pe');
  const canvas = el('canvas'); root.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let circuit = null, base = null, W = 0, H = 0, dpr = 1, fit = null, focusId = null, lastSnap = null, disposed = false, hits = [];
  const colors = new Map();
  const teamColor = (id) => { let c = colors.get(id); if (!c) { c = dir.team(id).color; colors.set(id, c); } return c; };

  const entry = circuitById[config.circuitId];
  if (entry) entry.load().then((c) => { if (disposed) return; circuit = c; layout(); if (lastSnap) draw(lastSnap); }).catch(() => {});

  function layout() {
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return false;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w !== W || h !== H || canvas.width !== Math.round(w * dpr)) { W = w; H = h; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); base = null; }
    if (!circuit || base) return true;
    const n = circuit.n, P = circuit.pts;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) { const x = P[i * 3], z = P[i * 3 + 2]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    const bw = maxX - minX, bh = maxZ - minZ, pad = Math.max(12, Math.min(W, H) * 0.09);
    // turn the layout a quarter when that fills the box better
    const rot = (bw / bh > 1) !== (W / H > 1) && Math.abs(Math.log((bw / bh) / (W / H))) > 0.5;
    const tw = rot ? bh : bw, th = rot ? bw : bh;
    const sc = Math.min((W - 2 * pad) / tw, (H - 2 * pad) / th);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    fit = { sc, rot, cx, cz, ox: W / 2, oy: H / 2 };
    base = document.createElement('canvas'); base.width = canvas.width; base.height = canvas.height;
    const b = base.getContext('2d'); b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const line = (from, to, off) => {
      b.beginPath();
      const cnt = ((to - from) % n + n) % n || n;
      for (let k = 0; k <= cnt; k++) { const p = pointAt(((from + k) % n) * circuit.ds, off); if (k === 0) b.moveTo(p.x, p.y); else b.lineTo(p.x, p.y); }
    };
    b.lineJoin = 'round'; b.lineCap = 'round';
    const lw = Math.max(3, Math.min(5.5, Math.min(W, H) / 46));
    line(0, 0, 0); b.closePath(); b.strokeStyle = 'rgba(0,0,0,0.6)'; b.lineWidth = lw + 4; b.stroke();
    if (circuit.pit) {
      const side = circuit.pit.side === 'L' ? 1 : -1; const i0 = Math.round(circuit.pit.entryS / circuit.ds), i1 = Math.round(circuit.pit.exitS / circuit.ds);
      line(i0, i1, side * (lw + 2.5)); b.strokeStyle = 'rgba(200,200,210,0.75)'; b.lineWidth = 1.5; b.stroke();
    }
    line(0, 0, 0); b.closePath(); b.strokeStyle = '#eceef3'; b.lineWidth = lw; b.stroke();
    // sector marks and the start line
    const tick = (s, color, len) => { const p = pointAt(s, 0); b.beginPath(); b.moveTo(p.x - p.nx * len, p.y - p.ny * len); b.lineTo(p.x + p.nx * len, p.y + p.ny * len); b.strokeStyle = color; b.lineWidth = 2.5; b.stroke(); };
    if (circuit.sectors) for (const s of circuit.sectors) tick(s, 'rgba(255,255,255,0.55)', lw + 2);
    tick(0, '#e10600', lw + 4);
    return true;
  }
  // screen point for a track distance; off = pixels to the driver's left
  const _p = { x: 0, y: 0, nx: 0, ny: 0 };
  function pointAt(s, off) {
    const n = circuit.n, P = circuit.pts, L = n * circuit.ds;
    s = ((s % L) + L) % L; const u = s / circuit.ds; let i = Math.floor(u); if (i >= n) i = n - 1; const j = (i + 1) % n, f = u - i;
    const x = P[i * 3] + (P[j * 3] - P[i * 3]) * f, z = P[i * 3 + 2] + (P[j * 3 + 2] - P[i * 3 + 2]) * f;
    let tx = P[j * 3] - P[i * 3], tz = P[j * 3 + 2] - P[i * 3 + 2]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    let sx = (x - fit.cx) * fit.sc, sy = (z - fit.cz) * fit.sc, lx = tz, ly = -tx;      // left of travel on a north-up map
    if (fit.rot) { const a = sx; sx = -sy; sy = a; const b2 = lx; lx = -ly; ly = b2; }
    _p.x = fit.ox + sx + lx * off; _p.y = fit.oy + sy + ly * off; _p.nx = lx; _p.ny = ly;
    return _p;
  }

  function draw(snap) {
    lastSnap = snap;
    if (!layout() || !circuit) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cars = snap.cars; const big = Math.min(W, H) > 200; const r = big ? 5 : 4;
    const side = circuit.pit && circuit.pit.side === 'L' ? 1 : -1; const pitOff = Math.max(3, Math.min(5.5, Math.min(W, H) / 46)) + 2.5;
    hits.length = 0;
    if (snap.sc && snap.sc.s != null && snap.sc.out !== false && snap.sc.type !== 'vsc') {
      const p = pointAt(snap.sc.s, 0); ctx.beginPath(); ctx.arc(p.x, p.y, r + 1, 0, 6.2832); ctx.fillStyle = '#ffd400'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#0b0b0f'; ctx.stroke();
      ctx.fillStyle = '#0b0b0f'; ctx.font = `700 ${big ? 8 : 7}px Titillium Web, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('SC', p.x, p.y + 0.5);
    }
    const tags = [];
    for (let pass = 0; pass < 2; pass++) for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i]; if (c.out || !!c.isPlayer !== (pass === 1)) continue;
      if (c.q && (c.q.state === 'garage' || c.q.eliminated)) continue;
      const p = pointAt(c.s, c.inPit ? side * pitOff : 0); const col = teamColor(c.teamId);
      const x = p.x, y = p.y; const rr = c.isPlayer ? r + 2 : r;
      if (focusId === c.driverId) { ctx.beginPath(); ctx.arc(x, y, rr + 4, 0, 6.2832); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.2832); ctx.fillStyle = col; ctx.globalAlpha = c.inPit ? 0.7 : 1; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = c.isPlayer ? 2 : 1; ctx.strokeStyle = c.isPlayer ? '#fff' : 'rgba(0,0,0,0.75)'; ctx.stroke();
      hits.push({ id: c.driverId, x, y });
      if (c.isPlayer) {
        const code = dir.driver(c.driverId).code; ctx.font = `700 ${big ? 11 : 10}px Titillium Web, sans-serif`; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(code).width + 8; const right = x + rr + 5 + tw < W;
        // keep the two tags apart when the cars run together: try the other side, then stack
        const hit = (bx, by) => tags.some((t) => bx < t.x + t.w + 2 && bx + tw + 2 > t.x && Math.abs(by - t.y) < 16);
        let bx = right ? x + rr + 4 : x - rr - 4 - tw, by = y;
        if (hit(bx, by)) { const alt = right ? x - rr - 4 - tw : x + rr + 4; if (alt >= 0 && alt + tw <= W && !hit(alt, by)) bx = alt; else by = y + (y + 26 < H ? 17 : -17); }
        tags.push({ x: bx, y: by, w: tw });
        ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(bx, by - 7.5, tw, 15, 3); ctx.fill();
        ctx.fillStyle = inkOn(col); ctx.textAlign = 'left'; ctx.fillText(code, bx + 4, by + 0.5);
      }
    }
  }
  const click = (e) => {
    const b = canvas.getBoundingClientRect(); const x = e.clientX - b.left, y = e.clientY - b.top; let best = null, bd = 18 * 18;
    for (const h of hits) { const d = (h.x - x) * (h.x - x) + (h.y - y) * (h.y - y); if (d < bd) { bd = d; best = h; } }
    if (best && onFocus) onFocus(best.id);
  };
  canvas.addEventListener('click', click);
  return { el: root, update: draw, setFocus(id) { focusId = id; }, resize() { base = base && root.clientWidth === W && root.clientHeight === H ? base : null; if (lastSnap) draw(lastSnap); },
    dispose() { disposed = true; canvas.removeEventListener('click', click); } };
}
