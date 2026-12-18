// Deploy-folder guard for the hosting single-file limit (see tools/split_large_assets.mjs).
// Removes originals that are served as parts, checks every part, and fails if any file is still above the limit.
// Usage: node tools/enforce_file_limit.mjs <deploy dir>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const out = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(out)) { console.error('usage: enforce_file_limit.mjs <deploy dir>'); process.exit(2); }
const MAX_BYTES = 9 * 1024 * 1024;
const { CHUNKED_MANIFEST, chunkPartSuffix } = await import(pathToFileURL(path.join(out, 'js/drive/perf/chunked-manifest.js')).href);
let bad = 0, dropped = 0;
for (const [rel, entry] of CHUNKED_MANIFEST) {
  entry.parts.forEach((size, i) => {
    const p = path.join(out, rel + chunkPartSuffix(i));
    if (!fs.existsSync(p) || fs.statSync(p).size !== size) { console.error(`[file-limit] missing or wrong part ${rel}${chunkPartSuffix(i)}`); bad++; }
  });
  const orig = path.join(out, rel);
  if (fs.existsSync(orig)) { fs.unlinkSync(orig); dropped++; }
}
(function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs);
    else if (fs.statSync(abs).size > MAX_BYTES) { console.error(`[file-limit] ${path.relative(out, abs)} is ${fs.statSync(abs).size} bytes, above ${MAX_BYTES}`); bad++; }
  }
})(out);
if (bad) process.exit(1);
console.log(`[file-limit] OK: ${CHUNKED_MANIFEST.size} file(s) served as parts, ${dropped} original(s) left out, no file above ${(MAX_BYTES / 1048576).toFixed(0)} MiB`);
