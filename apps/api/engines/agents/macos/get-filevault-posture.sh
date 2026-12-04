#!/bin/sh
# Read-only FileVault posture collector. Does not change encryption or expose recovery keys.
set -eu
status="$(fdesetup status 2>/dev/null || true)"
case "$status" in
  *"FileVault is On"*) state="ENABLED" ;;
  *"FileVault is Off"*) state="DISABLED" ;;
  *) state="UNKNOWN" ;;
esac
printf '{"state":"%s","mechanism":"FILEVAULT","volumeId":"startup-volume","collectedAt":"%s"}\n' \
  "$state" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
[ "$state" = "UNKNOWN" ] && exit 2
