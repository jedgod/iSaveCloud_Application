#!/usr/bin/env bash
# Encrypted logical PostgreSQL backup. Not a substitute for managed point-in-time recovery or a Redis high-availability plan.
# Requires: pg_dump, age, sha256sum. Keep the age IDENTITY (private key) off this host; only the RECIPIENT (public key) is needed here.
set -Eeuo pipefail
umask 077

# The mdm tables use FORCE ROW LEVEL SECURITY, so the application role cannot read them without a tenant context, and pg_dump as that
# role fails. Do NOT work around that with `pg_dump --enable-row-security`: with no tenant set it would produce a backup with silently
# EMPTY tables. Use a dedicated, read-only backup role that has BYPASSRLS (or a superuser), supplied separately from the app's DATABASE_URL.
: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL is required (a dedicated read-only role with BYPASSRLS; not the application DATABASE_URL)}"
: "${BACKUP_ENCRYPTION_RECIPIENT:?BACKUP_ENCRYPTION_RECIPIENT is required}"
: "${BACKUP_DIR:=/var/backups/isavecloud-mdm}"
: "${BACKUP_RETENTION_DAYS:=30}"

command -v pg_dump >/dev/null 2>&1 || { echo "pg_dump is required" >&2; exit 1; }
command -v psql >/dev/null 2>&1 || { echo "psql is required (used to check the backup role can read past row-level security)" >&2; exit 1; }
command -v age >/dev/null 2>&1 || { echo "age is required" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "sha256sum is required" >&2; exit 1; }

# Preflight: refuse to produce a backup the role cannot read completely.
CAN_BYPASS="$(psql "$BACKUP_DATABASE_URL" --no-psqlrc -Atc "SELECT (rolsuper OR rolbypassrls) FROM pg_roles WHERE rolname = current_user")"
if [ "$CAN_BYPASS" != "t" ]; then
  echo "The backup role cannot bypass row-level security, so its backup would be incomplete or fail. Use a role with BYPASSRLS (or a superuser)." >&2
  exit 1
fi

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

pg_dump --dbname="$BACKUP_DATABASE_URL" --format=custom --no-owner --no-acl --file="$RAW_FILE"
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
