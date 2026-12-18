// Files above the hosting single-file limit ship as parts and are joined by js/drive/perf/loaders.js.
// Checks: parts on disk are current, the joined bytes are identical to the original file (sha256), part URLs keep
// query strings, short or missing parts are reported as a download error, and no hosted GLB is above the limit unsplit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { register } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('three/addons/')) return nextResolve('three/examples/jsm/' + specifier.slice('three/addons/'.length), context);
  return nextResolve(specifier, context);
}`));
const loaders = await import('../js/drive/perf/loaders.js');
const { CHUNKED_MANIFEST, chunkPartSuffix } = await import('../js/drive/perf/chunked-manifest.js');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };

test('parts and manifest on disk are current', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/split_large_assets.mjs'), '--check'], { stdio: 'pipe' });
});

test('both driver bodies are served as parts', () => {
  assert.ok(CHUNKED_MANIFEST.has('assets/models/parts/driver_body.glb'));
  assert.ok(CHUNKED_MANIFEST.has('assets/models/parts/driver_body.opt.glb'));
  assert.ok(loaders.chunkedEntryFor(loaders.DRIVER_BODY_URL));
  assert.equal(loaders.chunkedEntryFor('http://x/assets/models/parts/car_body.glb'), null);
});

test('joined parts are byte-identical to the original files', () => {
  for (const [rel, entry] of CHUNKED_MANIFEST) {
    const orig = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(orig.length, entry.size);
    assert.equal(sha(orig), entry.sha256);
    const parts = entry.parts.map((_, i) => { const b = fs.readFileSync(path.join(ROOT, rel + chunkPartSuffix(i))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); });
    for (const p of parts) assert.ok(p.byteLength <= 4 * 1024 * 1024, 'part above 4 MiB');
    const joined = Buffer.from(loaders.joinChunkParts(parts, entry, rel));
    assert.equal(joined.length, orig.length);
    assert.equal(sha(joined), entry.sha256);
    assert.ok(joined.equals(orig));
  }
});

test('the untouched driver body keeps its recorded hash', () => {
  assert.equal(CHUNKED_MANIFEST.get('assets/models/parts/driver_body.glb').sha256, 'bda6547c616f357aad4a69ca2004fc74c23dcc90dbb2bde56f2b614bb309b537');
});

test('part URLs keep query string and order', () => {
  const entry = CHUNKED_MANIFEST.get('assets/models/parts/driver_body.opt.glb');
  const urls = loaders.chunkPartUrls('http://h/assets/models/parts/driver_body.opt.glb?v=3', entry);
  assert.equal(urls.length, entry.parts.length);
  assert.equal(urls[0], 'http://h/assets/models/parts/driver_body.opt.glb.p00.bin?v=3');
  assert.equal(urls[urls.length - 1], `http://h/assets/models/parts/driver_body.opt.glb.p${String(entry.parts.length - 1).padStart(2, '0')}.bin?v=3`);
});

test('short, missing or extra parts are a download error', () => {
  const entry = { size: 10, parts: [6, 4] };
  const a = new Uint8Array(6).buffer, b = new Uint8Array(4).buffer;
  assert.equal(loaders.joinChunkParts([a, b], entry, 'k').byteLength, 10);
  assert.throws(() => loaders.joinChunkParts([a], entry, 'k'), /Asset download failed: k/);
  assert.throws(() => loaders.joinChunkParts([a, new Uint8Array(3).buffer], entry, 'k'), /Asset download failed: k/);
  assert.throws(() => loaders.joinChunkParts([a, null], entry, 'k'), /Asset download failed: k/);
});

test('no hosted model is above the limit without parts', () => {
  const LIMIT = 8 * 1024 * 1024;
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (/\.glb$/i.test(ent.name) && fs.statSync(abs).size > LIMIT) {
        const rel = path.relative(ROOT, abs).split(path.sep).join('/');
        assert.ok(CHUNKED_MANIFEST.has(rel), `${rel} is above the limit and has no parts`);
      }
    }
  })(path.join(ROOT, 'assets'));
});

console.log(`${n} passed`);
