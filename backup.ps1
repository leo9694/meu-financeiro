$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
npm run backup
if ($LASTEXITCODE) { throw 'Falha no backup.' }
