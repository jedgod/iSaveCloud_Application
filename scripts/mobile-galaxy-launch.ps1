$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptDir
$mobilePath = Join-Path $repoRoot "apps/mobile/iSaveCloudApp"
$metroPort = 8081
$apiPort = 4101

function Write-Step {
    param([string]$Message)
    Write-Host "[iSaveCloud mobile] $Message"
}

function Stop-StaleMetroProcesses {
    Write-Step "Stopping stale Expo/Metro processes"
    $targets = Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -and
        $_.Name -match "node|npm|npx|expo" -and
        ($_.CommandLine -match "expo start|react-native start|metro" -or $_.CommandLine -match [regex]::Escape($mobilePath))
    }

    foreach ($proc in $targets) {
        try {
            Stop-Process -Id $proc.ProcessId -Force -ErrorAction Stop
            Write-Step "Stopped PID $($proc.ProcessId)"
        }
        catch {
            Write-Step "Skipped PID $($proc.ProcessId): $($_.Exception.Message)"
        }
    }
}

function Clear-MetroPort {
    Write-Step "Ensuring port $metroPort is free"
    $owners = Get-NetTCPConnection -State Listen -LocalPort $metroPort -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique

    if (-not $owners) {
        Write-Step "Port $metroPort is already free"
        return
    }

    foreach ($ownerId in $owners) {
        try {
            Stop-Process -Id $ownerId -Force -ErrorAction Stop
            Write-Step "Stopped process on port $metroPort (PID $ownerId)"
        }
        catch {
            Write-Step "Could not stop PID ${ownerId}: $($_.Exception.Message)"
        }
    }
}

function Cleanup-StaleReactNativeCache {
    $cacheDirs = Get-ChildItem -Path (Join-Path $mobilePath "node_modules") -Filter ".react-native-*" -Directory -ErrorAction SilentlyContinue
    if (-not $cacheDirs) {
        return
    }

    Write-Step "Removing stale .react-native-* cache directories"
    foreach ($cacheDir in $cacheDirs) {
        try {
            Remove-Item -Path $cacheDir.FullName -Recurse -Force -ErrorAction Stop
            Write-Step "Removed $($cacheDir.Name)"
        }
        catch {
            Write-Step "Could not remove $($cacheDir.Name): $($_.Exception.Message)"
        }
    }
}

function Setup-AdbReverse {
    $adbPath = $null
    $adbCmd = Get-Command adb -ErrorAction SilentlyContinue
    if ($adbCmd) {
        $adbPath = $adbCmd.Source
    }

    if (-not $adbPath) {
        $candidates = @()
        if ($env:ANDROID_HOME) {
            $candidates += Join-Path $env:ANDROID_HOME "platform-tools/adb.exe"
        }
        if ($env:ANDROID_SDK_ROOT) {
            $candidates += Join-Path $env:ANDROID_SDK_ROOT "platform-tools/adb.exe"
        }
        if ($env:LOCALAPPDATA) {
            $candidates += Join-Path $env:LOCALAPPDATA "Android/Sdk/platform-tools/adb.exe"
        }
        $candidates = $candidates | Where-Object { Test-Path $_ }

        if ($candidates.Count -gt 0) {
            $adbPath = $candidates[0]
        }
    }

    if (-not $adbPath) {
        Write-Step "adb not found in PATH. Skipping device reverse."
        return
    }

    Write-Step "Applying adb reverse for Metro tcp:$metroPort and API tcp:$apiPort"
    & $adbPath start-server | Out-Null
    $deviceLine = (& $adbPath devices) | Select-String -Pattern "\sdevice$" | Select-Object -First 1
    if (-not $deviceLine) {
        Write-Step "No connected device detected; Metro will still start."
        return
    }

    $deviceId = ($deviceLine.ToString() -split "\s+")[0]
    & $adbPath -s $deviceId reverse "tcp:$metroPort" "tcp:$metroPort" | Out-Null
    & $adbPath -s $deviceId reverse "tcp:$apiPort" "tcp:$apiPort" | Out-Null
    Write-Step "adb reverse applied on device $deviceId"
}

if (-not (Test-Path $mobilePath)) {
    throw "Mobile app path not found: $mobilePath"
}

Stop-StaleMetroProcesses
Clear-MetroPort
Cleanup-StaleReactNativeCache
Setup-AdbReverse

Write-Step "Starting Expo Metro on port $metroPort"
Set-Location $mobilePath
$env:EXPO_NO_METRO_WORKSPACE_ROOT = "1"
& npx expo start --port $metroPort --clear
$exitCode = $LASTEXITCODE

if ($null -ne $exitCode -and $exitCode -ne 0) {
    if ($exitCode -lt 0) {
        Write-Step "Expo process ended with code $exitCode (often caused by external terminal cleanup)."
        exit 0
    }

    throw "Expo start exited with code $exitCode"
}
