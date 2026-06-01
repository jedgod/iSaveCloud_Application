#!/usr/bin/env bash
set -euo pipefail
OUT=${1:-audit-export.ndjson}
printf '{"type":"audit_export","createdAt":"%s"}\n' "$(date -u +%FT%TZ)" > "$OUT"
echo "Wrote $OUT"
