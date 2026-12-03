$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$mobilePath = Join-Path $repoRoot "apps/mobile/iSaveCloudApp"
$metroPort = 8081
$apiPort = 4111

$wifiAddress = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
    Where-Object { $_.OperationalStatus -eq [System.Net.NetworkInformation.OperationalStatus]::Up } |
    ForEach-Object {
        $adapter = $_
        $adapter.GetIPProperties().UnicastAddresses |
            Where-Object {
                $_.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and
                $_.Address.ToString() -notlike '127.*' -and
                $_.Address.ToString() -notlike '169.254.*'
            } |
            ForEach-Object {
                [PSCustomObject]@{
                    InterfaceAlias = $adapter.Name
                    IsWiFi = ($adapter.NetworkInterfaceType -eq [System.Net.NetworkInformation.NetworkInterfaceType]::Wireless80211 -or $adapter.Name -match 'Wi-?Fi')
                    IPAddress = $_.Address.ToString()
                }
            }
    } |
    Sort-Object @{Expression = { if ($_.IsWiFi) { 0 } else { 1 } }}, IPAddress |
    Select-Object -First 1 -ExpandProperty IPAddress

if (-not $wifiAddress) {
    throw "No active Wi-Fi IPv4 address found. Connect this computer to the same Wi-Fi as the phone."
}
if (-not (Test-Path $mobilePath)) {
    throw "Mobile app path not found: $mobilePath"
}

$env:EXPO_NO_METRO_WORKSPACE_ROOT = "1"
$env:EXPO_PUBLIC_API_PORT = [string]$apiPort
$env:EXPO_PUBLIC_API_BASE_URL = "http://${wifiAddress}:${apiPort}/api"

Write-Host "iSaveCloud LAN development"
Write-Host "Computer Wi-Fi address: $wifiAddress"
Write-Host "Metro: http://${wifiAddress}:${metroPort}"
Write-Host "API:   $($env:EXPO_PUBLIC_API_BASE_URL)"
Write-Host "Keep the API server running on port $apiPort. Connect the phone to this same Wi-Fi and open the QR code with the installed iSaveCloud development build."
Write-Host "If Windows Firewall prompts, allow Node.js on Private networks."

Set-Location $mobilePath
& npx.cmd expo start --lan --dev-client --port $metroPort --clear
if ($LASTEXITCODE -ne 0) {
    throw "Expo LAN server exited with code $LASTEXITCODE"
}
