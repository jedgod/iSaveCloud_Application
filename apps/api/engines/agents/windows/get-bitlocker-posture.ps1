# Read-only posture collector. Run under an approved, signed endpoint agent.
# Does not enable/disable encryption or export recovery keys.
$ErrorActionPreference = "Stop"
try {
  $volumes = Get-BitLockerVolume | Select-Object MountPoint, VolumeStatus, ProtectionStatus, EncryptionMethod
  $system = $volumes | Where-Object { $_.MountPoint -eq $env:SystemDrive }
  if (-not $system) { throw "System volume posture unavailable" }
  $state = if ($system.ProtectionStatus -eq "On" -and $system.VolumeStatus -eq "FullyEncrypted") { "ENABLED" } else { "DISABLED" }
  [pscustomobject]@{
    state = $state
    mechanism = "BITLOCKER"
    volumeId = $system.MountPoint
    collectedAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
} catch {
  [pscustomobject]@{ state = "UNKNOWN"; mechanism = "BITLOCKER"; volumeId = $env:SystemDrive; collectedAt = (Get-Date).ToUniversalTime().ToString("o") } | ConvertTo-Json -Compress
  exit 2
}
