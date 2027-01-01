# Builds the signed release APK of the AttendTrack HR app (and with -Bundle also the .aab for Google Play).
# Usage: powershell -ExecutionPolicy Bypass -File .\build-release.ps1 -ApiBaseUrl https://api.example.com/api/v1 [-Bundle]
param(
    [string]$ApiBaseUrl = '',
    [switch]$Bundle
)
$ErrorActionPreference = 'Stop'

if (-not $ApiBaseUrl) { throw "Give the live server address: -ApiBaseUrl https://<your-api>/api/v1" }
if ($ApiBaseUrl -notmatch '^https://') { throw "ApiBaseUrl must start with https:// (got '$ApiBaseUrl'). The release app only talks to https servers." }

# Portable tools, same as run-app.ps1
$dev = "$env:USERPROFILE\dev"
$env:JAVA_HOME = "$dev\jdk-17"
$env:ANDROID_HOME = "$dev\android-sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$dev\flutter\bin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

$mobile = Join-Path $PSScriptRoot 'mobile'
if (-not (Test-Path (Join-Path $mobile 'android\key.properties'))) {
    throw "mobile\android\key.properties is missing. Copy it and upload-keystore.jks back from the key backup (docs\DEPLOYMENT.md, section 6.3)."
}

Push-Location $mobile
try {
    flutter build apk --release --dart-define=API_BASE_URL=$ApiBaseUrl
    if ($LASTEXITCODE -ne 0) { throw "flutter build apk failed (exit code $LASTEXITCODE)" }
    $outputs = @("$mobile\build\app\outputs\flutter-apk\app-release.apk")

    if ($Bundle) {
        flutter build appbundle --release --dart-define=API_BASE_URL=$ApiBaseUrl
        if ($LASTEXITCODE -ne 0) { throw "flutter build appbundle failed (exit code $LASTEXITCODE)" }
        $outputs += "$mobile\build\app\outputs\bundle\release\app-release.aab"
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "Built for $ApiBaseUrl :"
$outputs | ForEach-Object { Write-Host "  $_" }
