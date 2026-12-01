# LVG Sistemas PDV: confere se o sistema está no ar, no computador e pelo endereço público.
# Uso: clique com o botão direito > "Executar com o PowerShell", ou:
#   powershell -ExecutionPolicy Bypass -File publicar\verificar.ps1 -Endereco pdv.seudominio.com.br
param([string]$Endereco = '')

function Testar($rotulo, $url) {
  try {
    $r = Invoke-RestMethod -Uri $url -TimeoutSec 10
    if ($r.ok) { Write-Host "  [OK]   $rotulo ($url) - versão $($r.versao)" -ForegroundColor Green; return }
    Write-Host "  [ERRO] $rotulo respondeu, mas não como esperado" -ForegroundColor Red
  } catch {
    Write-Host "  [ERRO] $rotulo ($url): $($_.Exception.Message)" -ForegroundColor Red
  }
}

Write-Host ''
Write-Host '  LVG Sistemas PDV - verificação'
Write-Host '  ---------------------'
Testar 'Neste computador' 'http://localhost:3000/api/saude'

$tarefa = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -in 'LVG Sistemas PDV', 'PDV Web' } | Select-Object -First 1
if ($tarefa) { Write-Host "  [OK]   Inicia com o Windows (tarefa: $($tarefa.State))" -ForegroundColor Green }
else { Write-Host '  [--]   Não inicia com o Windows (rode publicar\ligar-com-o-windows.bat)' -ForegroundColor Yellow }

$tunel = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($tunel) {
  $cor = if ($tunel.Status -eq 'Running') { 'Green' } else { 'Red' }
  Write-Host "  [$(if ($tunel.Status -eq 'Running') {'OK'} else {'ERRO'})] Cloudflare Tunnel: $($tunel.Status)" -ForegroundColor $cor
} else {
  Write-Host '  [--]   Cloudflare Tunnel não instalado neste computador' -ForegroundColor Yellow
}

if (-not $Endereco) { $Endereco = Read-Host '  Endereço público (ex.: pdv.seudominio.com.br, Enter para pular)' }
if ($Endereco) {
  $Endereco = $Endereco -replace '^https?://', '' -replace '/.*$', ''
  Testar 'Pela internet' "https://$Endereco/api/saude"
}
Write-Host ''
Read-Host '  Pressione Enter para fechar' | Out-Null
