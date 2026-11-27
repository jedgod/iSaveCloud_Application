#!/bin/sh
# Read-only LUKS posture collector. Requires approved privileges to inspect mappings.
# Never prints key material or passphrases.
set -eu
if command -v lsblk >/dev/null 2>&1; then
  output="$(lsblk -rno TYPE,FSTYPE,MOUNTPOINT 2>/dev/null || true)"
  if printf '%s' "$output" | grep -q 'crypt'; then state="ENABLED"; else state="UNKNOWN"; fi
else
  state="UNKNOWN"
fi
printf '{"state":"%s","mechanism":"LUKS_DM_CRYPT","volumeId":"system-storage","collectedAt":"%s"}\n' \
  "$state" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
[ "$state" = "UNKNOWN" ] && exit 2
