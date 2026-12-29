#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/lib-smoke.sh"

smoke_enter_root
smoke_require_tools bash find google-chrome wc

smoke_init_tmpdir frontend-screenshot-review

frontend_test_port="${VPSMAN_FRONTEND_TEST_PORT:-$(smoke_free_port)}"
review_dir="${VPSMAN_SCREENSHOT_REVIEW_DIR:-$ROOT_DIR/target/frontend-screenshot-review}"
rm -rf "$review_dir"
mkdir -p "$review_dir"

env CI=1 \
  VPSMAN_FRONTEND_SMOKE_ROOT="$ROOT_DIR" \
  VPSMAN_FRONTEND_TEST_PORT="$frontend_test_port" \
  VPSMAN_SCREENSHOT_REVIEW_DIR="$review_dir" \
  bash -ic 'cd "$VPSMAN_FRONTEND_SMOKE_ROOT/frontend" && npm run test:ui -- tests/console-quality.spec.ts'

screenshot_count="$(find "$review_dir" -type f -name '*.png' | wc -l)"
# Every view in light, dark and on a phone; the test itself fails on a view it could not judge.
if (( screenshot_count < 200 )); then
  echo "frontend screenshot review failed: expected every view three times, got $screenshot_count screenshots" >&2
  exit 1
fi

printf '{"frontend_screenshot_review":"ok","screenshot_count":%s,"artifact_dir":"%s"}\n' "$screenshot_count" "$review_dir"
