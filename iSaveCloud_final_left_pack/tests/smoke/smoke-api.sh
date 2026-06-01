#!/usr/bin/env bash
set -euo pipefail
API_URL=${API_URL:-http://localhost:4000}
curl -fsS "$API_URL/health" | grep -q ok
curl -fsS "$API_URL/health/ready" | grep -q ready
echo "Smoke tests passed"
