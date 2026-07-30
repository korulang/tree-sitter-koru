#!/usr/bin/env bash
# Parse every Koru file in the koru repo and report how much of it this grammar
# actually understands.
#
# The number that matters is CLEAN FILES — files that parse with zero ERROR and
# zero MISSING nodes. A grammar that "mostly works" still paints a file wrong at
# exactly the construct it failed on, so a partial parse is not a partial win.
#
#   ./scripts/corpus-check.sh            # summary
#   ./scripts/corpus-check.sh --failures # summary + every failing file
set -uo pipefail

KORU_ROOT="${KORU_ROOT:-$HOME/src/koru}"
SHOW_FAILURES=0
[[ "${1:-}" == "--failures" ]] && SHOW_FAILURES=1

if [[ ! -d "$KORU_ROOT" ]]; then
  echo "koru repo not found at $KORU_ROOT — set KORU_ROOT" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

# A MUST_ERROR test holds a program koruc is REQUIRED to refuse. Its input is
# often not well-formed Koru at all, so a parse failure there is the corpus
# working as intended, not a gap in this grammar. The marker is a file named
# MUST_ERROR sitting in the test directory.
mapfile -t FILES < <(
  find "$KORU_ROOT/tests/regression" "$KORU_ROOT/koru_std" \
       \( -name '*.k' -o -name '*.kz' \) 2>/dev/null \
  | while read -r f; do
      [[ -e "$(dirname "$f")/MUST_ERROR" ]] || echo "$f"
    done | sort
)

EXCLUDED=$(find "$KORU_ROOT/tests/regression" -name 'MUST_ERROR' 2>/dev/null | wc -l | tr -d ' ')

if [[ ${#FILES[@]} -eq 0 ]]; then
  echo "no corpus files found under $KORU_ROOT" >&2
  exit 1
fi

# `tree-sitter parse --quiet` prints one line per file that fails to parse
# cleanly, and nothing for a clean file. Exit status is nonzero if any failed.
REPORT="$(tree-sitter parse --quiet --paths /dev/stdin <<<"$(printf '%s\n' "${FILES[@]}")" 2>&1)"

TOTAL=${#FILES[@]}
FAILED=$(grep -c . <<<"$REPORT" || true)
[[ -z "$REPORT" ]] && FAILED=0
CLEAN=$((TOTAL - FAILED))
PCT=$(awk -v c="$CLEAN" -v t="$TOTAL" 'BEGIN { printf "%.1f", (t ? 100*c/t : 0) }')

echo "corpus:   $KORU_ROOT"
echo "clean:    $CLEAN / $TOTAL  (${PCT}%)"
echo "failed:   $FAILED"
echo "excluded: $EXCLUDED MUST_ERROR tests (illegal by construction)"

if [[ $SHOW_FAILURES -eq 1 && $FAILED -gt 0 ]]; then
  echo
  echo "=== failing files ==="
  sed "s|$KORU_ROOT/||" <<<"$REPORT"
fi

[[ $FAILED -eq 0 ]]
