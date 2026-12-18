#!/usr/bin/env bash
# Deploy or update the F1 Manager 26 Cloudflare Worker (f1manager-saves) and its additive D1 schema.
# Uses the Cloudflare REST API via `pplx credentials run "$CF_CRED_HANDLE" -- curl ...`.
# Never drops or rewrites existing D1 rows, and refuses any resource name outside `f1manager-saves*`.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORKER_SRC="${ROOT}/server/worker/worker.mjs"
SCHEMA_SQL="${ROOT}/server/worker/schema.sql"

: "${CF_CRED_HANDLE:?Set CF_CRED_HANDLE to the api.cloudflare.com credential handle}"
CF_ACCOUNT_ID="${CF_ACCOUNT_ID:?Set CF_ACCOUNT_ID}"
CF_WORKER_NAME="${CF_WORKER_NAME:-f1manager-saves}"
CF_D1_NAME="${CF_D1_NAME:-f1manager-saves}"
CF_D1_ID="${CF_D1_ID:?Set CF_D1_ID}"
CF_R2_BUCKET="${CF_R2_BUCKET:-f1manager-saves}"
CF_ALLOWED_ORIGINS="${CF_ALLOWED_ORIGINS:?Set CF_ALLOWED_ORIGINS}"
CF_COMPAT_DATE="${CF_COMPAT_DATE:-2026-11-01}"

case "$CF_WORKER_NAME" in f1manager-saves*) ;; *) echo "Refusing worker name: $CF_WORKER_NAME" >&2; exit 1 ;; esac
case "$CF_D1_NAME" in f1manager-saves*) ;; *) echo "Refusing D1 name: $CF_D1_NAME" >&2; exit 1 ;; esac
case "$CF_R2_BUCKET" in f1manager-saves*) ;; *) echo "Refusing R2 bucket: $CF_R2_BUCKET" >&2; exit 1 ;; esac

node --check "$WORKER_SRC"

cf_api() {
  pplx credentials run "$CF_CRED_HANDLE" -- curl -sS "$@"
}

echo "1/4 Checking D1 schema (additive CREATE IF NOT EXISTS only)..."
python3 - "$SCHEMA_SQL" <<'PY' | while IFS= read -r stmt; do
import sys
raw = open(sys.argv[1], "r", encoding="utf-8").read()
lines = [ln for ln in raw.splitlines() if not ln.strip().startswith("--")]
for part in "\n".join(lines).split(";"):
    s = " ".join(part.split())
    if s:
        print(s)
PY
  payload="$(python3 -c 'import sys,json; print(json.dumps({"sql": sys.argv[1]}))' "$stmt")"
  cf_api -X POST "https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/d1/database/${CF_D1_ID}/query" \
    -H "Content-Type: application/json" \
    --data "$payload" | python3 -c '
import sys, json
d = json.load(sys.stdin)
if not d.get("success"):
    sys.stderr.write("D1 schema error: " + json.dumps(d.get("errors")) + "\n")
    sys.exit(1)
'
done
echo "    D1 schema OK."

echo "2/4 Uploading Worker module ${CF_WORKER_NAME}..."
METADATA="$(python3 - "$CF_D1_ID" "$CF_R2_BUCKET" "$CF_ALLOWED_ORIGINS" "$CF_COMPAT_DATE" <<'PY'
import sys, json
d1_id, r2_bucket, allowed_origins, compat = sys.argv[1:5]
print(json.dumps({
    "main_module": "worker.mjs",
    "compatibility_date": compat,
    "bindings": [
        {"type": "d1", "name": "DB", "id": d1_id},
        {"type": "r2_bucket", "name": "BLOBS", "bucket_name": r2_bucket},
        {"type": "plain_text", "name": "ALLOWED_ORIGINS", "text": allowed_origins},
    ],
}))
PY
)"

cf_api -X PUT "https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/scripts/${CF_WORKER_NAME}" \
  -F "metadata=${METADATA};type=application/json" \
  -F "worker.mjs=@${WORKER_SRC};type=application/javascript+module" | python3 -c '
import sys, json
d = json.load(sys.stdin)
if not d.get("success"):
    sys.stderr.write("Worker upload error: " + json.dumps(d.get("errors")) + "\n")
    sys.exit(1)
r = d.get("result") or {}
print("    Uploaded id=" + str(r.get("id")) + " etag=" + str(r.get("etag"))[:12])
'

echo "3/4 Enabling workers.dev subdomain route..."
cf_api -X POST "https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/scripts/${CF_WORKER_NAME}/subdomain" \
  -H "Content-Type: application/json" \
  --data '{"enabled":true}' | python3 -c '
import sys, json
d = json.load(sys.stdin)
if not d.get("success"):
    sys.stderr.write("Subdomain enable error: " + json.dumps(d.get("errors")) + "\n")
    sys.exit(1)
r = d.get("result") or {}
print("    Subdomain enabled=" + str(r.get("enabled")))
'

SUBDOMAIN="$(cf_api "https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/subdomain" | python3 -c 'import sys,json; d=json.load(sys.stdin); print((d.get("result") or {}).get("subdomain",""))')"
URL="${CF_WORKER_URL:?Set CF_WORKER_URL}"

echo "4/4 Verifying ${URL}/api/health ..."
curl -fsS "${URL}/api/health"
echo ""
echo "Deployed: ${URL}"
