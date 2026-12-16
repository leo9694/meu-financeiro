$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
npm run test
if ($LASTEXITCODE) { throw 'Falha nos testes unitários ou de integração.' }
npm run build
if ($LASTEXITCODE) { throw 'Falha na compilação.' }
npx playwright install chromium
if ($LASTEXITCODE) { throw 'Falha ao instalar o navegador de teste.' }
npm run test:e2e
if ($LASTEXITCODE) { throw 'Falha nos testes ponta a ponta.' }
