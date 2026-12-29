$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$env:NEXT_TELEMETRY_DISABLED = '1'
if (-not (Test-Path -LiteralPath '.venv/Scripts/python.exe')) {
    python -m venv .venv
    if ($LASTEXITCODE) { throw 'Python 3.14 is required.' }
}
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
& $python -m pip install -r requirements.txt
if ($LASTEXITCODE) { throw 'Could not install Python packages.' }
npm.cmd ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Could not install Node packages.' }
npm.cmd run build
if ($LASTEXITCODE) { throw 'Web build failed.' }
Write-Output 'Open http://127.0.0.1:8766 in your browser.'
& $python -m uvicorn server.main:app --host 127.0.0.1 --port 8766
