# Starts the Android emulator if needed and runs the Flutter app on it.
# Start the API first with .\start-local.ps1 in another terminal.
# Usage: powershell -ExecutionPolicy Bypass -File .\run-app.ps1
$dev = "$env:USERPROFILE\dev"
$env:JAVA_HOME = "$dev\jdk-17"
$env:ANDROID_HOME = "$dev\android-sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$dev\flutter\bin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

if (-not (adb devices | Select-String '^emulator-\d+\s+device')) {
    Start-Process "$env:ANDROID_HOME\emulator\emulator.exe" -ArgumentList '-avd', 'attendtrack', '-no-snapshot-save'
    Write-Host 'Waiting for the emulator to boot...'
    adb wait-for-device
    while ("$(adb shell getprop sys.boot_completed)".Trim() -ne '1') { Start-Sleep 2 }
}
Set-Location "$PSScriptRoot\mobile"
flutter run -d emulator-5554
