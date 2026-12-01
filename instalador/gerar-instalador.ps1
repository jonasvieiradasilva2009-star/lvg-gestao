# LVG Sistemas PDV: gera o instalador .exe para Windows 64 bits.
# Requisitos nesta maquina: Node.js 64 bits (o mesmo que roda os testes), node_modules instalado e Inno Setup 6.
# Uso: powershell -ExecutionPolicy Bypass -File instalador\gerar-instalador.ps1
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot -Parent
Set-Location $raiz

$versao = (Get-Content package.json -Raw | ConvertFrom-Json).version
$node = (Get-Command node).Source
if ((& $node -p 'process.arch') -ne 'x64') { throw 'O Node desta maquina precisa ser de 64 bits (x64).' }
if (-not (Test-Path 'node_modules\better-sqlite3\prebuilds\win32-x64.node') -and -not (Test-Path 'node_modules\better-sqlite3\build\Release\better_sqlite3.node')) {
  throw 'Rode npm install antes: falta o better-sqlite3 para Windows x64.'
}
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 nao encontrado. Instale com: winget install JRSoftware.InnoSetup' }

$preparo = Join-Path $PSScriptRoot 'saida\preparo'
if (Test-Path $preparo) { Remove-Item $preparo -Recurse -Force }
New-Item -ItemType Directory -Force $preparo | Out-Null

# Arquivos do sistema: so o que esta no git (sem testes, docs internos, dados ou segredos).
$zip = Join-Path $PSScriptRoot 'saida\fonte.zip'
git archive --format=zip -o $zip HEAD src public package.json package-lock.json README.md
Expand-Archive $zip -DestinationPath $preparo -Force
Remove-Item $zip

# Dependencias ja compiladas para este Node (sem os fontes do SQLite, que nao sao usados em tempo de execucao).
$fora = 'node_modules\better-sqlite3\deps', 'node_modules\better-sqlite3\src', 'node_modules\better-sqlite3\build\Release\obj' |
  Where-Object { Test-Path $_ } | ForEach-Object { (Resolve-Path $_).Path }
# Binarios de outros sistemas tambem ficam de fora (so roda em Windows x64).
robocopy node_modules (Join-Path $preparo 'node_modules') /E /NFL /NDL /NJH /NJS /NP /XD @fora /XF darwin-*.node linux*.node win32-arm64.node | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar node_modules (robocopy $LASTEXITCODE)" }

New-Item -ItemType Directory -Force (Join-Path $preparo 'node') | Out-Null
Copy-Item $node (Join-Path $preparo 'node\node.exe')
foreach ($f in 'servidor.cmd', 'abrir.ps1', 'abrir.vbs', 'parar.ps1', 'icone.ico') { Copy-Item (Join-Path $PSScriptRoot $f) $preparo }

& $iscc "/DVersao=$versao" "/DPreparo=$preparo" (Join-Path $PSScriptRoot 'lvg-pdv.iss')
if ($LASTEXITCODE -ne 0) { throw "O Inno Setup falhou (codigo $LASTEXITCODE)" }
$exe = Join-Path $PSScriptRoot "saida\LVG-Sistemas-PDV-Instalador-$versao.exe"
Write-Host ("Instalador gerado: {0} ({1:N0} MB)" -f $exe, ((Get-Item $exe).Length / 1MB))
