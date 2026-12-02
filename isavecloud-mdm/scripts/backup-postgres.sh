#!/usr/bin/env bash
# Encrypted logical PostgreSQL backup. Not a substitute for managed point-in-time recovery or a Redis high-availability plan.
# Requires: pg_dump, age, sha256sum. Keep the age IDENTITY (private key) off this host; only the RECIPIENT (public key) is needed here.
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_RECIPIENT:?BACKUP_ENCRYPTION_RECIPIENT is required}"
: "${BACKUP_DIR:=/var/backups/isavecloud-mdm}"
: "${BACKUP_RETENTION_DAYS:=30}"

command -v pg_dump >/dev/null 2>&1 || { echo "pg_dump is required" >&2; exit 1; }
command -v age >/dev/null 2>&1 || { echo "age is required" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "sha256sum is required" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RAW_FILE="$BACKUP_DIR/mdm-$TIMESTAMP.dump"
ENCRYPTED_FILE="$RAW_FILE.age"
CHECKSUM_FILE="$ENCRYPTED_FILE.sha256"

# The plaintext dump must never outlive this script, even on failure.
cleanup() { rm -f "$RAW_FILE"; }
trap cleanup EXIT

echo "Starting PostgreSQL backup: $TIMESTAMP"

pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-acl --file="$RAW_FILE"
test -s "$RAW_FILE"

age --encrypt --recipient "$BACKUP_ENCRYPTION_RECIPIENT" --output "$ENCRYPTED_FILE" "$RAW_FILE"
test -s "$ENCRYPTED_FILE"

( cd "$BACKUP_DIR" && sha256sum "$(basename "$ENCRYPTED_FILE")" > "$(basename "$CHECKSUM_FILE")" )
chmod 600 "$ENCRYPTED_FILE" "$CHECKSUM_FILE"
echo "Backup created: $ENCRYPTED_FILE"

# Retention applies to backups in this directory only. Copy them off-site separately; local retention is not durability.
find "$BACKUP_DIR" -type f -name 'mdm-*.dump.age' -mtime "+$BACKUP_RETENTION_DAYS" -delete
find "$BACKUP_DIR" -type f -name 'mdm-*.dump.age.sha256' -mtime "+$BACKUP_RETENTION_DAYS" -delete

echo "Backup completed successfully"
