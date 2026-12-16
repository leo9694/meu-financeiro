$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path -LiteralPath '.run/finance.pid')) { Write-Output 'Nenhum processo local registrado.'; exit }
$owner = (Get-Content -Raw -LiteralPath '.run/finance.pid').Trim()
if ($owner -match '^\d+$') {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction SilentlyContinue
  if ($process -and $process.Name -eq 'node.exe' -and $process.CommandLine.Contains((Join-Path $PSScriptRoot 'server\index.ts'))) {
    Stop-Process -Id ([int]$owner)
  }
}
Remove-Item -LiteralPath '.run/finance.pid'
Write-Output 'Meu Financeiro encerrado.'
