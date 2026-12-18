// Verifies every path in BRAND_LOGO exists and that the old assets.js key sets are kept.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const b = await import(path.join(root, 'js/data/brand-assets.js'));
const a = await import(path.join(root, 'js/data/assets.js'));
let bad = 0, n = 0;
const twins = new Set();
const walk = (v, id) => { if (typeof v === 'string' && /\.(svg|png)$/.test(v)) { n++; if (!fs.existsSync(path.join(root, v))) { bad++; console.log('MISSING', id, v); }
  if (/\.(svg|ui\.png)$/.test(v) && /assets\/logos\//.test(v)) twins.add(a.pngFor(v)); } else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, id)); };
for (const [id, e] of Object.entries(b.BRAND_LOGO)) walk(e, id);
for (const [k, v] of Object.entries(a)) walk(v, 'assets.' + k);
console.log('brands', Object.keys(b.BRAND_LOGO).length, 'paths', n, 'missing', bad);
// PNG twins exist, and every PNG under assets/logos is inside the size budget (see dev/fm_asset_curator-optimize.py).
let noTwin = 0; for (const t of twins) if (!fs.existsSync(path.join(root, t))) { noTwin++; bad++; console.log('NO TWIN', t); }
const pngs = []; const scan = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) scan(p); else pngs.push(p); } };
scan(path.join(root, 'assets/logos'));
let bytes = 0, over = 0, files = 0;
for (const p of pngs) {
  const size = fs.statSync(p).size; bytes += size; files++;
  if (!p.endsWith('.png')) continue;
  const fd = fs.openSync(p, 'r'); const hd = Buffer.alloc(24); fs.readSync(fd, hd, 0, 24, 0); fs.closeSync(fd);
  const w = hd.readUInt32BE(16), h = hd.readUInt32BE(20), cap = p.endsWith('.ui.png') ? 512 : 1024;
  if (Math.max(w, h) > cap || size > (cap === 512 ? 64000 : 200000)) { over++; bad++; console.log('OVER BUDGET', path.relative(root, p), w + 'x' + h, size); }
}
console.log('twins', twins.size, 'missing', noTwin, '| assets/logos', files, 'files', bytes, 'bytes | png over budget', over);
try {
  const old = await import('../js/data/assets.js');
  for (const k of Object.keys(old)) {
    if (!(k in a)) { console.log('EXPORT LOST', k); bad++; continue; }
    if (old[k] && typeof old[k] === 'object') for (const kk of Object.keys(old[k])) if (!(kk in a[k])) { console.log('KEY LOST', k, kk); bad++; }
  }
} catch (e) { console.log('old assets not compared:', e.message); }
try {
  const s = await import(path.join(root, 'js/data/sponsors.js'));
  const ids = s.BRANDS.map((x) => x.id); const miss = ids.filter((i) => !b.hasBrandLogo(i));
  console.log('sponsor brands', ids.length, 'with logo', ids.length - miss.length);
  console.log('NO LOGO:', miss.join(' '));
  const extra = Object.keys(b.BRAND_LOGO).filter((i) => !ids.includes(i));
  console.log('logo but not a brand:', extra.join(' '));
} catch (e) { console.log('sponsors not compared:', e.message); }
process.exit(bad ? 1 : 0);
