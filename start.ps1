$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$DistIndex = Join-Path $Root 'frontend\dist\index.html'
$FrontendDir = Join-Path $Root 'frontend'
$BackendDir = Join-Path $Root 'backend'
$PythonExe = Join-Path $BackendDir '.venv\Scripts\python.exe'
$Url = 'http://127.0.0.1:8765'

if (-not (Test-Path $DistIndex)) {
    Write-Host '[LightShop] Building frontend...'
    Push-Location $FrontendDir
    npm run build
    Pop-Location
}

function Test-Backend {
    try {
        $r = Invoke-WebRequest -Uri "$Url/api/health" -UseBasicParsing -TimeoutSec 1
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

if (-not (Test-Backend)) {
    Write-Host "[LightShop] Starting local server at $Url ..."
    Start-Process -FilePath $PythonExe `
        -ArgumentList '-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8765' `
        -WorkingDirectory $BackendDir `
        -WindowStyle Minimized
}

Write-Host '[LightShop] Waiting for server...'
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    if (Test-Backend) {
        $ready = $true
        break
    }
    Start-Sleep -Milliseconds 300
}

if (-not $ready) {
    Write-Error 'Local server did not respond on port 8765.'
    exit 1
}

$chromeCandidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$edgeCandidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)

$browser = ($chromeCandidates + $edgeCandidates) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if ($browser) {
    Start-Process -FilePath $browser -ArgumentList "--app=$Url", '--start-maximized'
} else {
    Start-Process $Url
}

