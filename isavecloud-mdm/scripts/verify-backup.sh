#!/usr/bin/env bash
# Verifies a backup's checksum, decryption and PostgreSQL archive structure. This proves the file is readable, NOT that a restore works:
# run a real restore drill into an isolated database before calling recovery verified.
set -Eeuo pipefail
umask 077

: "${BACKUP_FILE:?BACKUP_FILE is required}"
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE is required}"

command -v age >/dev/null 2>&1 || { echo "age is required" >&2; exit 1; }
command -v pg_restore >/dev/null 2>&1 || { echo "pg_restore is required" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "sha256sum is required" >&2; exit 1; }

test -f "$BACKUP_FILE"
test -f "$AGE_IDENTITY_FILE"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"
test -f "$CHECKSUM_FILE"

( cd "$(dirname "$BACKUP_FILE")" && sha256sum --check "$(basename "$CHECKSUM_FILE")" )

TEMP_FILE="$(mktemp)"
trap 'rm -f "$TEMP_FILE"' EXIT

age --decrypt --identity "$AGE_IDENTITY_FILE" --output "$TEMP_FILE" "$BACKUP_FILE"
test -s "$TEMP_FILE"
pg_restore --list "$TEMP_FILE" >/dev/null

echo "Backup integrity and PostgreSQL archive structure verified."
