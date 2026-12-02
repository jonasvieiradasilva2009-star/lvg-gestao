# LVG Sistemas PDV: atualiza o servidor (Oracle Cloud) com a versao do main deste computador.
#
# O que faz:
#   1. Confere se esta no main, sem alteracoes pendentes e igual ao GitHub.
#   2. Empacota o codigo (git archive) e envia por scp.
#   3. No servidor: copia de seguranca dos dados, instala a versao nova ao lado da atual,
#      troca as pastas, reinicia o servico e confere a saude. Se falhar, volta a versao anterior.
#
# Uso (PowerShell, na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File publicar\atualizar-oracle.ps1
# Opcoes: -Servidor 1.2.3.4 -Chave C:\caminho\chave.key -Usuario ubuntu -Dominio exemplo.com.br -Demo demo
param(
  [string]$Servidor = '129.148.46.12',
  [string]$Usuario = 'ubuntu',
  [string]$Chave = "$env:USERPROFILE\Downloads\ssh-key-2026-12-01.key",
  [string]$Dominio = 'lvgsistemas.com.br',
  [string]$Demo = 'demo',
  [switch]$SemConferirGit
)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot -Parent
Set-Location $raiz

function Escrever-Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Parar($texto) { Write-Host "`n[ERRO] $texto" -ForegroundColor Red; exit 1 }

if (-not (Test-Path $Chave)) { Parar "Chave SSH nao encontrada: $Chave (use -Chave)" }
$ssh = @('-i', $Chave, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20')
$destino = "$Usuario@$Servidor"

Escrever-Passo 'Conferindo o codigo local'
$versao = (Get-Content package.json -Raw | ConvertFrom-Json).version
$commit = (git rev-parse --short HEAD).Trim()
if (-not $SemConferirGit) {
  if ((git rev-parse --abbrev-ref HEAD).Trim() -ne 'main') { Parar 'Voce nao esta no branch main.' }
  if (git status --porcelain) { Parar 'Ha alteracoes nao salvas (commit) no projeto. Faca o commit antes de atualizar.' }
  git fetch origin main --quiet 2>$null
  if ($LASTEXITCODE -eq 0 -and (git rev-list --count 'HEAD..origin/main').Trim() -ne '0') { Parar 'O GitHub tem commits que nao estao aqui. Rode git pull antes.' }
}
Write-Host "  Versao $versao (commit $commit)"

Escrever-Passo 'Empacotando e enviando'
$pacote = Join-Path $env:TEMP "lvg-pdv-$commit.tar"
git archive --format=tar -o $pacote HEAD src public scripts package.json package-lock.json
if ($LASTEXITCODE -ne 0) { Parar 'Falha no git archive.' }

# Script que roda no servidor (gravado sem BOM e com quebras de linha Unix).
$remoto = @'
set -euo pipefail
VERSAO="$1"; HOST_DEMO="$2"
APP=/opt/lvg-pdv; NOVA=/opt/lvg-pdv-nova; ANTERIOR=/opt/lvg-pdv-anterior
DADOS=/var/lib/lvg-pdv; COPIAS=/var/backups/lvg-pdv
export PATH=/opt/node22/bin:$PATH

saude() {
  curl -fsS -m 5 -H "Host: $HOST_DEMO" http://127.0.0.1:3000/api/saude
}

echo "  Copia de seguranca dos dados"
sudo mkdir -p "$COPIAS"
sudo tar -czf "$COPIAS/dados-$(date +%Y%m%d-%H%M%S).tar.gz" -C "$DADOS" .
sudo chmod 600 "$COPIAS"/*.tar.gz
ls -1t "$COPIAS"/dados-*.tar.gz | tail -n +11 | xargs -r sudo rm -f   # guarda as 10 mais recentes

echo "  Instalando a versao $VERSAO ao lado da atual"
sudo rm -rf "$NOVA"; sudo mkdir -p "$NOVA"
sudo tar -xf /tmp/lvg-pdv.tar -C "$NOVA"
rm -f /tmp/lvg-pdv.tar
cd "$NOVA"
sudo env PATH="$PATH" npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
sudo chown -R root:root "$NOVA"
sudo -u lvgpdv node -e "require('$NOVA/node_modules/better-sqlite3')(':memory:')" >/dev/null

echo "  Trocando as pastas e reiniciando"
printf '[Service]\nEnvironment=npm_package_version=%s\n' "$VERSAO" | sudo tee /etc/systemd/system/lvg-pdv.service.d/versao.conf >/dev/null
sudo systemctl daemon-reload
sudo rm -rf "$ANTERIOR"
sudo mv "$APP" "$ANTERIOR"
sudo mv "$NOVA" "$APP"
sudo systemctl restart lvg-pdv

for i in $(seq 1 30); do
  if R=$(saude 2>/dev/null) && echo "$R" | grep -q "\"versao\":\"$VERSAO\""; then
    echo "  No ar: $R"
    exit 0
  fi
  sleep 1
done

echo "  [ERRO] O sistema nao respondeu com a versao nova. Voltando a versao anterior..."
sudo journalctl -u lvg-pdv -n 15 --no-pager || true
sudo rm -rf "$NOVA"; sudo mv "$APP" "$NOVA"; sudo mv "$ANTERIOR" "$APP"
sudo systemctl restart lvg-pdv
sleep 3
saude && echo "  Versao anterior restaurada."
exit 1
'@
$arqRemoto = Join-Path $env:TEMP 'lvg-atualizar-remoto.sh'
[IO.File]::WriteAllText($arqRemoto, $remoto.Replace("`r", ''), (New-Object Text.UTF8Encoding $false))

scp @ssh $pacote "${destino}:/tmp/lvg-pdv.tar"
if ($LASTEXITCODE -ne 0) { Parar 'Falha ao enviar o pacote (scp).' }
scp @ssh $arqRemoto "${destino}:/tmp/lvg-atualizar.sh"
if ($LASTEXITCODE -ne 0) { Parar 'Falha ao enviar o script (scp).' }
Remove-Item $pacote, $arqRemoto -ErrorAction SilentlyContinue

Escrever-Passo 'Atualizando o servidor'
ssh @ssh $destino "bash /tmp/lvg-atualizar.sh '$versao' '$Demo.$Dominio'; s=`$?; rm -f /tmp/lvg-atualizar.sh; exit `$s"
if ($LASTEXITCODE -ne 0) { Parar 'A atualizacao falhou no servidor (a versao anterior foi restaurada). Veja as mensagens acima.' }

Escrever-Passo 'Conferindo pela internet'
try {
  $r = Invoke-RestMethod "https://$Demo.$Dominio/api/saude" -TimeoutSec 20
  Write-Host "  https://$Demo.$Dominio -> versao $($r.versao)" -ForegroundColor Green
} catch {
  Write-Host "  Aviso: nao consegui abrir https://$Demo.$Dominio daqui ($($_.Exception.Message)). No servidor esta no ar." -ForegroundColor Yellow
}
Write-Host "`nPronto: servidor atualizado para a versao $versao." -ForegroundColor Green
