// Copies three r160 (module build + the addons the game imports, with everything they import) into js/vendor/three.
// Layout: three.module.js and addons/ directly under js/vendor/three. No folder may be called build or dist: the hosting
// upload leaves such folders out, and the page then has no three.js at all.
import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(); const SRC = path.join(ROOT, 'node_modules/three'); const OUT = path.join(ROOT, 'js/vendor/three');
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (p.includes(path.join('js', 'vendor'))) continue; walk(p, out); } else if (/\.(js|mjs)$/.test(e.name)) out.push(p); } return out; };
const IMPORT_RE = /(?:import|export)\s*(?:[^'"()]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const specs = (src) => { const o = new Set(); let m; IMPORT_RE.lastIndex = 0; while ((m = IMPORT_RE.exec(src))) o.add(m[1] || m[2]); return o; };
const want = new Set(); const dyn = [];
for (const f of walk(path.join(ROOT, 'js'))) {
  const src = fs.readFileSync(f, 'utf8');
  for (const s of specs(src)) if (s.startsWith('three/addons/')) want.add(s.slice('three/addons/'.length));
  if (/three\/addons\/[^'"`]*\$\{|['"`]three\/addons\/['"`]\s*\+/.test(src)) dyn.push(path.relative(ROOT, f));
}
const queue = [...want]; const seen = new Set(); const bare = new Set();
while (queue.length) {
  const rel = queue.pop(); if (seen.has(rel)) continue; seen.add(rel);
  const abs = path.join(SRC, 'examples/jsm', rel); if (!fs.existsSync(abs)) throw new Error('missing addon ' + rel);
  for (const s of specs(fs.readFileSync(abs, 'utf8'))) {
    if (s.startsWith('.')) queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), s)));
    else if (s !== 'three') bare.add(`${rel} -> ${s}`);
  }
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(SRC, 'build/three.module.js'), path.join(OUT, 'three.module.js'));
fs.copyFileSync(path.join(SRC, 'LICENSE'), path.join(OUT, 'LICENSE'));
for (const rel of seen) { const to = path.join(OUT, 'addons', rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(SRC, 'examples/jsm', rel), to); }
console.log(JSON.stringify({ direct: [...want].sort(), copied: [...seen].sort(), bare: [...bare], dynamicSpecifiers: dyn }, null, 1));
