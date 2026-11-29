param(
    [int]$MetroPort = 8081,
    [int]$ApiPort = 4111
)

$ErrorActionPreference = 'Stop'

$adbCommand = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCommand) {
    throw 'adb is not available on PATH.'
}
$adb = $adbCommand.Source

& $adb start-server | Out-Null
$deviceLines = @(& $adb devices -l | Select-String -Pattern '^\S+\s+device(?:\s|$)')
if ($deviceLines.Count -eq 0) {
    throw 'No authorized Android devices are connected. Accept the USB debugging prompt, then retry.'
}

foreach ($line in $deviceLines) {
    $deviceId = ($line.ToString() -split '\s+')[0]
    foreach ($port in @($MetroPort, $ApiPort)) {
        & $adb -s $deviceId reverse "tcp:$port" "tcp:$port" | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Could not forward tcp:$port on device $deviceId."
        }
    }

    $reverseRules = @(& $adb -s $deviceId reverse --list)
    foreach ($port in @($MetroPort, $ApiPort)) {
        if (-not ($reverseRules | Where-Object { $_ -match "tcp:$port\s+tcp:$port\s*$" })) {
            throw "Forward tcp:$port was not active on device $deviceId."
        }
    }

    Write-Host "Ready: $deviceId (Metro $MetroPort, API $ApiPort)"
}
