// Validates tools/deploy-exclude.txt against runtime load traces (out/perf_engineer/*trace*.json).
// Fails loudly (exit 1) if any runtime trace requested a path that deploy-exclude.txt would drop.
// Also exports pure logic helpers for unit testing.
import fs from 'node:fs';
import path from 'node:path';

export function parseExcludeList(text) {
  const rules = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const norm = line.replace(/^\/+/, '');
    if (norm.endsWith('/**')) {
      rules.push({ raw: line, kind: 'prefix', value: norm.slice(0, -2) });
    } else if (norm.endsWith('/')) {
      rules.push({ raw: line, kind: 'prefix', value: norm });
    } else {
      rules.push({ raw: line, kind: 'exact', value: norm });
    }
  }
  return rules;
}

export function isPathExcluded(relPath, rules) {
  const norm = String(relPath || '').replace(/^\/+/, '');
  for (const r of rules) {
    if (r.kind === 'prefix' && norm.startsWith(r.value)) return r.raw;
    if (r.kind === 'exact' && norm === r.value) return r.raw;
  }
  return null;
}

export function extractRequestedPathsFromTrace(traceObj) {
  const paths = new Set();
  if (!traceObj || typeof traceObj !== 'object') return [];
  const add = (item) => {
    if (!item) return;
    const p = typeof item === 'string' ? item : item.path;
    if (p) paths.add(String(p).replace(/^\/+/, ''));
  };
  if (Array.isArray(traceObj.requestedAssets)) {
    for (const item of traceObj.requestedAssets) add(item);
  }
  if (Array.isArray(traceObj.allRequestedPaths)) {
    for (const item of traceObj.allRequestedPaths) add(item);
  }
  if (traceObj.runs && typeof traceObj.runs === 'object') {
    for (const run of Object.values(traceObj.runs)) {
      if (run && Array.isArray(run.paths)) for (const p of run.paths) add(p);
      if (run && run.stages && typeof run.stages === 'object') {
        for (const st of Object.values(run.stages)) {
          if (st && Array.isArray(st.paths)) for (const p of st.paths) add(p);
        }
      }
    }
  }
  return Array.from(paths).sort();
}

export function findExcludedTraceHits(requestedPaths, rules) {
  const hits = [];
  for (const p of requestedPaths) {
    const matchedRule = isPathExcluded(p, rules);
    if (matchedRule) hits.push({ path: p, rule: matchedRule });
  }
  return hits;
}

// CLI entry point
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const args = process.argv.slice(2);
  const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const excludeFile = path.resolve(arg('exclude', path.join(ROOT, 'tools/deploy-exclude.txt')));
  const traceDir = path.resolve(arg('trace-dir', path.join(ROOT, 'out/perf_engineer')));
  const explicitTrace = arg('trace', '');

  if (!fs.existsSync(excludeFile)) {
    console.error(`[deploy-check] ERROR: exclude list not found: ${excludeFile}`);
    process.exit(1);
  }
  const rules = parseExcludeList(fs.readFileSync(excludeFile, 'utf8'));

  const traceFiles = [];
  if (explicitTrace) {
    traceFiles.push(path.resolve(explicitTrace));
  } else if (fs.existsSync(traceDir)) {
    for (const f of fs.readdirSync(traceDir)) {
      if (f.endsWith('.json') && /trace/i.test(f)) traceFiles.push(path.join(traceDir, f));
    }
  }

  if (traceFiles.length === 0) {
    console.warn(`[deploy-check] WARN: no runtime trace JSON found under ${traceDir}; skipping trace cross-check.`);
    process.exit(0);
  }

  let totalViolations = 0;
  for (const tf of traceFiles) {
    const data = JSON.parse(fs.readFileSync(tf, 'utf8'));
    const requested = extractRequestedPathsFromTrace(data);
    if (requested.length === 0) {
      totalViolations++;
      console.error(`[deploy-check] FAIL: ${path.relative(ROOT, tf)} yielded 0 traced URLs (check trace schema).`);
      continue;
    }
    const hits = findExcludedTraceHits(requested, rules);
    if (hits.length > 0) {
      totalViolations += hits.length;
      console.error(`[deploy-check] FAIL: ${path.relative(ROOT, tf)} requested ${hits.length} file(s) excluded by ${path.basename(excludeFile)}:`);
      for (const h of hits) console.error(`  - ${h.path}  (matched rule: ${h.rule})`);
    } else {
      console.log(`[deploy-check] OK: ${path.relative(ROOT, tf)} (${requested.length} traced URLs, 0 conflicts with ${rules.length} exclude rules)`);
    }
  }

  if (totalViolations > 0) {
    console.error(`[deploy-check] ABORTING deploy build: remove offending paths from tools/deploy-exclude.txt or fix the code requesting them.`);
    process.exit(1);
  }
}
