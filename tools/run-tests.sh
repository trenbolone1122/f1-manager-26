#!/usr/bin/env bash
# Run all Node tests under tests/*.mjs, 4 at a time.
# Prints only failures (with log excerpt) and a final summary count.
# Environment-skipped tests:
#   - Browser tests (Playwright / Chromium)
#   - Historical fixture tests when neither the original nor the imported base exists
# Env overrides: JOBS (default 4), TIMEOUT (default 600s), TAIL_LINES (default 20).
# Optional args: specific test files to run (default: all tests/*.mjs).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

JOBS="${JOBS:-4}"
TIMEOUT="${TIMEOUT:-900}"
TAIL_LINES="${TAIL_LINES:-20}"

TMP_RUN="$(mktemp -d "${TMPDIR:-/tmp}/fm-run-tests.XXXXXX")"
trap 'rm -rf "$TMP_RUN"' EXIT

# Collect test list (args if given, otherwise all tests/*.mjs sorted).
TESTS=()
if [[ $# -gt 0 ]]; then
  for arg in "$@"; do
    TESTS+=("$arg")
  done
else
  while IFS= read -r f; do
    TESTS+=("$f")
  done < <(find tests -maxdepth 1 -name '*.mjs' | LC_ALL=C sort)
fi

if [[ ${#TESTS[@]} -eq 0 ]]; then
  echo "0 passed, 0 failed, 0 environment-skipped (0 total) in 0s"
  exit 0
fi

# Tests that hard-require a specific historical commit from the upstream manager repo.
missing_git_rev() {
  local t="$1"
  local rev=""
  case "$(basename "$t")" in
    fm_asset_curator-u14.mjs) rev="f3a7d36"; imported="cc1b661" ;;
    fm_car_dept-u12.mjs)      rev="9b65cf3"; imported="2eb4ce3" ;;
    *) return 1 ;;
  esac
  if git -C "$ROOT" cat-file -e "${rev}^{commit}" 2>/dev/null ||
     git -C "$ROOT" cat-file -e "${imported}^{commit}" 2>/dev/null; then
    return 1
  fi
  return 0
}

T_START=$(date +%s)

# Separate runnable Node tests from environment-skipped tests.
NODE_TESTS=()
SKIP_BROWSER=0
SKIP_GIT=0
for t in "${TESTS[@]}"; do
  base="$(basename "$t")"
  if [[ ! -f "$t" ]]; then
    printf 'FAIL 127 0\n' > "$TMP_RUN/$base.status"
    printf 'File not found: %s\n' "$t" > "$TMP_RUN/$base.log"
    continue
  fi
  if grep -qE "require\(['\"]playwright|from ['\"]playwright|chromium\.launch" "$t"; then
    SKIP_BROWSER=$((SKIP_BROWSER + 1))
    printf 'SKIP_BROWSER 0 0\n' > "$TMP_RUN/$base.status"
  elif missing_git_rev "$t"; then
    SKIP_GIT=$((SKIP_GIT + 1))
    printf 'SKIP_GIT 0 0\n' > "$TMP_RUN/$base.status"
  else
    NODE_TESTS+=("$t")
  fi
done

run_one() {
  local t="$1"
  local base
  base="$(basename "$t")"
  local log="$TMP_RUN/$base.log"
  local st="$TMP_RUN/$base.status"
  local t0 t1 rc
  t0=$(date +%s)
  if timeout -k 10 "$TIMEOUT" node "$t" > "$log" 2>&1; then
    rc=0
  else
    rc=$?
  fi
  t1=$(date +%s)
  if [[ $rc -eq 0 ]]; then
    printf 'PASS 0 %d\n' $((t1 - t0)) > "$st"
  else
    printf 'FAIL %d %d\n' "$rc" $((t1 - t0)) > "$st"
  fi
}

export -f run_one
export TMP_RUN TIMEOUT

if [[ ${#NODE_TESTS[@]} -gt 0 ]]; then
  printf '%s\0' "${NODE_TESTS[@]}" | xargs -0 -n 1 -P "$JOBS" bash -c 'run_one "$1"' _
fi

PASS_COUNT=0
FAIL_COUNT=0
for t in "${TESTS[@]}"; do
  base="$(basename "$t")"
  st="$TMP_RUN/$base.status"
  log="$TMP_RUN/$base.log"
  if [[ ! -f "$st" ]]; then
    FAIL_COUNT=$((FAIL_COUNT + 1))
    echo "FAIL(no-status) $t"
    continue
  fi
  read -r kind rc dur < "$st"
  case "$kind" in
    PASS)
      PASS_COUNT=$((PASS_COUNT + 1))
      ;;
    SKIP_BROWSER|SKIP_GIT)
      ;;
    *)
      FAIL_COUNT=$((FAIL_COUNT + 1))
      if [[ "$rc" == "124" ]]; then
        echo "FAIL(timeout:${TIMEOUT}s) $t (${dur}s)"
      else
        echo "FAIL($rc) $t (${dur}s)"
      fi
      if [[ -s "$log" ]]; then
        lines=$(wc -l < "$log")
        if [[ "$lines" -le "$TAIL_LINES" ]]; then
          sed 's/^/  | /' "$log"
        else
          head -n 8 "$log" | sed 's/^/  | /'
          echo "  | ... ($((lines - 20)) lines omitted) ..."
          tail -n 12 "$log" | sed 's/^/  | /'
        fi
      fi
      ;;
  esac
done

T_END=$(date +%s)
TOTAL=${#TESTS[@]}
SKIP_ENV=$((SKIP_BROWSER + SKIP_GIT))
echo "$PASS_COUNT passed, $FAIL_COUNT failed, $SKIP_ENV environment ($SKIP_BROWSER browser, $SKIP_GIT missing-git) ($TOTAL total) in $((T_END - T_START))s"
[[ $FAIL_COUNT -eq 0 ]]
