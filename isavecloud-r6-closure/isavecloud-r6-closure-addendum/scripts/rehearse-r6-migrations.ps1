param([Parameter(Mandatory=$true)][string]$DatabaseUrl,[Parameter(Mandatory=$true)][string[]]$Migrations)
$ErrorActionPreference = 'Stop'
if ($DatabaseUrl -match '(?i)(prod|production)') { throw 'Refusing apparent production connection' }
if ($env:R6_DISPOSABLE_DB_CONFIRMED -ne 'YES') { throw 'Set R6_DISPOSABLE_DB_CONFIRMED=YES after verifying a disposable database' }
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) { throw 'psql is required' }
# Operator must independently verify database identity and least privilege; string checks are not sufficient.
foreach ($migration in $Migrations) {
 if (-not (Test-Path $migration)) { throw "Missing migration: $migration" }
 & psql $DatabaseUrl -v ON_ERROR_STOP=1 -1 -f $migration
 if ($LASTEXITCODE -ne 0) { throw "Migration failed: $migration" }
}
Write-Host 'Disposable rehearsal completed; no production authorization implied.'
