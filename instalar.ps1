$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
node -e "if (process.versions.node.split('.')[0]<24) process.exit(1)"
if ($LASTEXITCODE) { throw 'Instale Node.js 24.11 ou mais recente.' }
if (!(Test-Path -LiteralPath '.env')) { Copy-Item -LiteralPath '.env.example' -Destination '.env' }
npm ci
if ($LASTEXITCODE) { throw 'Falha ao instalar as dependências.' }
npm run db:migrate
if ($LASTEXITCODE) { throw 'Falha ao aplicar migrações.' }
npm run build
if ($LASTEXITCODE) { throw 'Falha na compilação.' }
