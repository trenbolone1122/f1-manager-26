#!/usr/bin/env bash
# Builds the static runtime deploy folder (/home/user/workspace/f1m-deploy) with only what the game
# loads at run time: no dev, tests, tools, docs, md files, source art, out, node_modules, or server.
# Excludes provably unreachable assets listed in tools/deploy-exclude.txt and fails loudly if any
# runtime load trace under out/perf_engineer/*trace*.json requested an excluded file.
#
# Usage: bash tools/build_dist.sh [--out /path/to/deploy] [--skip-trace-check]
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${DEPLOY_OUT:-$(cd "$SRC/.." && pwd)/f1m-deploy}"
EXCLUDE_FILE="$SRC/tools/deploy-exclude.txt"
SKIP_TRACE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --skip-trace-check) SKIP_TRACE=1; shift ;;
    --fallback-max-dim) FALLBACK_MAX_DIM="$2"; shift 2 ;;
    *) echo "Usage: $0 [--out DIR] [--skip-trace-check] [--fallback-max-dim PX]" >&2; exit 2 ;;
  esac
done

# Guard: never write to legacy f1-deploy directory
if [ "$(basename "$OUT")" = "f1-deploy" ]; then
  echo "Refusing to write to legacy f1-deploy folder; use /home/user/workspace/f1m-deploy." >&2
  exit 2
fi

# 1. Fail loudly if any runtime trace requested a file excluded by tools/deploy-exclude.txt
if [ "$SKIP_TRACE" -eq 0 ]; then
  node "$SRC/tools/check_deploy_exclude.mjs" --exclude "$EXCLUDE_FILE" --trace-dir "$SRC/out/perf_engineer"
fi

# 2. Build rsync exclude list from tools/deploy-exclude.txt (stripping comments & blanks, anchoring at /)
TMP_EXCL="$(mktemp)"
trap 'rm -f "$TMP_EXCL"' EXIT
{
  echo '*.md'
  echo '.DS_Store'
  echo 'Thumbs.db'
  echo '*.bak'
  echo '*.tmp'
  if [ -f "$EXCLUDE_FILE" ]; then
    awk '
      { sub(/#.*/, ""); gsub(/^[[:space:]]+|[[:space:]]+$/, ""); }
      length($0) > 0 { sub(/^\/+/, ""); print "/" $0; }
    ' "$EXCLUDE_FILE"
  fi
} > "$TMP_EXCL"

# 3. Copy ONLY runtime roots into $OUT (no dev, tests, tools, docs, assets-src, out, node_modules, server)
mkdir -p "$OUT"
rsync -a --delete --delete-excluded \
  --exclude-from="$TMP_EXCL" \
  "$SRC/index.html" \
  "$SRC/drive.html" \
  "$SRC/css" \
  "$SRC/js" \
  "$SRC/assets" \
  "$OUT/"

# 3b. Replace full-res PNG/JPG fallbacks for the 42 KTX2-covered maps with compact 512px fallbacks
#     (keeps ?ktx2=0 and non-KTX2 fallback paths functional without doubling texture deploy weight)
FALLBACK_DIM="${FALLBACK_MAX_DIM:-512}"
if [ "$FALLBACK_DIM" -gt 0 ]; then
  python3 "$SRC/tools/downscale_deploy_fallbacks.py" --src "$SRC" --out "$OUT" --max-dim "$FALLBACK_DIM"
fi

# 3c. Hosting single-file limit: files of about 10 MB and above fail to load on the published site, so they ship as
#     parts joined by js/drive/perf/loaders.js. Parts must be current; originals served as parts are left out.
node "$SRC/tools/split_large_assets.mjs" --check
node "$SRC/tools/enforce_file_limit.mjs" "$OUT"

# 4. Print a detailed runtime deploy size report
node -e '
const fs = require("fs");
const path = require("path");
const root = process.argv[1];
const cats = new Map();
let totalBytes = 0, totalFiles = 0;

function catOf(rel) {
  if (rel.startsWith("js/vendor/")) return "js/vendor";
  if (rel.startsWith("js/")) return "js";
  if (rel.startsWith("css/") || rel.endsWith(".html")) return "html+css";
  if (rel.startsWith("assets/models/")) return "assets/models";
  if (rel.startsWith("assets/textures/")) return "assets/textures";
  if (rel.startsWith("assets/logos/")) return "assets/logos";
  if (rel.startsWith("assets/portraits/")) return "assets/portraits";
  if (rel.startsWith("assets/")) return "assets/other";
  return "other";
}

function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs);
    else if (ent.isFile()) {
      const sz = fs.statSync(abs).size;
      const rel = path.relative(root, abs).replace(/\\/g, "/");
      const c = catOf(rel);
      const cur = cats.get(c) || { bytes: 0, files: 0 };
      cur.bytes += sz; cur.files += 1;
      cats.set(c, cur);
      totalBytes += sz; totalFiles += 1;
    }
  }
}
walk(root);

const mb = (b) => (b / 1048576).toFixed(2).padStart(7) + " MiB";
console.log("");
console.log("=== Deploy Size Report: " + root + " ===");
const sorted = Array.from(cats.entries()).sort((a, b) => b[1].bytes - a[1].bytes);
for (const [k, v] of sorted) {
  console.log("  " + k.padEnd(20) + mb(v.bytes) + "  (" + String(v.files).padStart(4) + " files)");
}
console.log("  ---------------------------------------------");
console.log("  " + "TOTAL".padEnd(20) + mb(totalBytes) + "  (" + String(totalFiles).padStart(4) + " files, " + (totalBytes / 1048576 / 500 * 100).toFixed(1) + "% of 500 MiB limit)");
' "$OUT"

# 5. Cache busting. The host serves HTML with no-store but scripts and stylesheets with a one-hour cache, and modules
#    that are imported on demand are not refetched by a hard refresh. Each build therefore gets its own module
#    directory and stylesheet query, so a publish takes effect on the next page load for every player.
if [ "${CACHE_BUST:-1}" != "0" ]; then
  BID=$( (cd "$OUT" && find js css assets/models/parts/steering_wheel.glb assets/models/parts/mechanic_* assets/textures/controls/wheel_print* -type f -print0 | sort -z | xargs -0 sha1sum | sha1sum | cut -c1-10) )
  mv "$OUT/js" "$OUT/js-$BID"
  for h in "$OUT"/*.html; do
    sed -i -e "s#\./js/#./js-$BID/#g" -e "s#\(\./css/[A-Za-z0-9_-]*\.css\)\"#\1?v=$BID\"#g" "$h"
  done
  sed -i "s#url: 'js/drive/#url: 'js-$BID/drive/#g" "$OUT/js-$BID/drive/perf/loaders.js"
  if grep -R -n -E "['\"\`](\./)?js/[a-z]" "$OUT"/*.html "$OUT/js-$BID/drive/perf/loaders.js" | grep -v "^\s*//" ; then
    echo "cache busting left a reference to the unversioned module directory" >&2; exit 1
  fi
  echo "  build id $BID (modules in js-$BID/)"
fi
