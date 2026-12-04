$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot/.."
$android = Join-Path $root 'apps/mobile/iSaveCloudApp/android'
if (!(Test-Path "$android/gradlew.bat")) { throw "Missing Gradle wrapper: $android" }
Push-Location $android
try {
  & .\gradlew.bat --no-daemon clean assembleDebug
  if ($LASTEXITCODE -ne 0) { throw "Android build failed: $LASTEXITCODE" }
  Write-Host 'Android debug APK built. Physical-device tests are still required.'
} finally { Pop-Location }
