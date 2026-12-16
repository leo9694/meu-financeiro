param([switch]$NaoAbrir)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path -LiteralPath 'dist/index.html')) { & (Join-Path $PSScriptRoot 'instalar.ps1') }
New-Item -ItemType Directory -Path '.run' -Force | Out-Null
$port = 3001
if (Test-Path -LiteralPath '.env') {
  $entry = Select-String -LiteralPath '.env' -Pattern '^PORT=(\d+)$' | Select-Object -Last 1
  if ($entry) { $port = [int]$entry.Matches[0].Groups[1].Value }
}
$url = "http://127.0.0.1:$port"
$server = $null
if (Test-Path -LiteralPath '.run/finance.pid') {
  $owner = (Get-Content -Raw -LiteralPath '.run/finance.pid').Trim()
  $server = Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction SilentlyContinue
  if (!$server -or !$server.CommandLine.Contains((Join-Path $PSScriptRoot 'server\index.ts'))) { $server = $null }
}
if (!$server) {
  $entrypoint = Join-Path $PSScriptRoot 'server\index.ts'
  $serverArgs = '--import tsx "' + $entrypoint + '"'
  $server = Start-Process -FilePath node -ArgumentList $serverArgs -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput '.run/server.log' -RedirectStandardError '.run/server-error.log'
  Set-Content -LiteralPath '.run/finance.pid' -Value $server.Id
}
$ready = $false
for ($attempt = 0; $attempt -lt 45; $attempt++) {
  try { $result = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2; if ($result.status -eq 'ok') { $ready = $true; break } }
  catch { Start-Sleep -Milliseconds 400 }
}
if (!$ready) { throw 'O servidor não iniciou. Consulte .run/server-error.log.' }
Write-Output $url
if (!$NaoAbrir) { Start-Process $url }
