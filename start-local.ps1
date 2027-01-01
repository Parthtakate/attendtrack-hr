# Starts the local AttendTrack stack: PostgreSQL, then the API in watch mode.
# Usage: powershell -ExecutionPolicy Bypass -File .\start-local.ps1
$dev = "$env:USERPROFILE\dev"
$env:Path = "$dev\node-v20.20.2-win-x64;$dev\postgresql-17\bin;$env:Path"

pg_isready -h 127.0.0.1 -p 5432 | Out-Null
if ($LASTEXITCODE -ne 0) {
    pg_ctl -D "$dev\pgdata" -l "$dev\pgdata\server.log" -w start
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL did not start. See $dev\pgdata\server.log" }
}

Write-Host "API:     http://localhost:3000/api/v1/health"
Write-Host "Swagger: http://localhost:3000/api/docs"
Set-Location "$PSScriptRoot\backend"
npm run start:dev
