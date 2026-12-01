# LVG Sistemas PDV: faz o sistema iniciar sozinho junto com o Windows (sem janela preta)
# e reiniciar se cair. Rode pelo "ligar-com-o-windows.bat" (pede permissão de administrador).
# Para desfazer: "desligar-com-o-windows.bat".
param([switch]$Remover)

$ErrorActionPreference = 'Stop'
$nomeTarefa = 'LVG Sistemas PDV'
$nomeAntigo = 'PDV Web'  # nome da tarefa antes da troca de marca
$pasta = Split-Path -Parent $PSScriptRoot

function Pausar { Write-Host ''; Read-Host 'Pressione Enter para fechar' | Out-Null }

try {
  if ($Remover) {
    $existentes = @($nomeTarefa, $nomeAntigo) | Where-Object { Get-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue }
    if ($existentes) {
      foreach ($t in $existentes) {
        Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $t -Confirm:$false
      }
      Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -like '*src\server.js*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
      Write-Host '  O LVG Sistemas PDV não inicia mais com o Windows e foi desligado.' -ForegroundColor Green
    } else {
      Write-Host '  O LVG Sistemas PDV não estava configurado para iniciar com o Windows.'
    }
    Pausar
    exit 0
  }

  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { throw 'O Node.js não está instalado. Instale a versão LTS em https://nodejs.org/pt e rode de novo.' }
  $versao = [int]((& $node -p 'process.versions.node.split(".")[0]'))
  if ($versao -lt 22) { throw "O Node.js instalado é a versão $versao. O LVG Sistemas PDV precisa da 22 ou mais nova." }

  if (-not (Test-Path (Join-Path $pasta 'node_modules\better-sqlite3'))) {
    Write-Host '  Instalando o sistema (primeira vez)...'
    Push-Location $pasta
    try { & npm install --omit=dev } finally { Pop-Location }
  }
  New-Item -ItemType Directory -Force (Join-Path $pasta 'data') | Out-Null

  # Se o sistema já estiver aberto pela janela preta, avisa: os dois não podem usar a mesma porta.
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host '  Atenção: já existe algo usando a porta 3000 (talvez a janela do iniciar.bat).' -ForegroundColor Yellow
    Write-Host '  Feche essa janela antes de continuar.' -ForegroundColor Yellow
    Read-Host '  Depois de fechar, pressione Enter' | Out-Null
  }

  # O servidor roda pelo cmd para gravar as mensagens em data\servidor.log.
  $comando = "/c `"`"$node`" src\server.js >> data\servidor.log 2>&1`""
  $acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $comando -WorkingDirectory $pasta
  $gatilho = New-ScheduledTaskTrigger -AtStartup
  $opcoes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  # Remove a tarefa com o nome antigo, se existir, para o sistema não iniciar duas vezes.
  if (Get-ScheduledTask -TaskName $nomeAntigo -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $nomeAntigo -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $nomeAntigo -Confirm:$false
  }
  $conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $nomeTarefa -Action $acao -Trigger $gatilho -Settings $opcoes -Principal $conta `
    -Description 'Servidor do LVG Sistemas PDV (inicia com o Windows)' -Force | Out-Null
  Start-ScheduledTask -TaskName $nomeTarefa

  Write-Host '  Aguardando o sistema iniciar...'
  $ok = $false
  foreach ($i in 1..20) {
    Start-Sleep -Seconds 1
    try {
      $r = Invoke-RestMethod -Uri 'http://localhost:3000/api/saude' -TimeoutSec 2
      if ($r.ok) { $ok = $true; break }
    } catch {}
  }
  if ($ok) {
    Write-Host ''
    Write-Host '  Pronto! O LVG Sistemas PDV está rodando e vai iniciar sozinho sempre que o computador ligar.' -ForegroundColor Green
    Write-Host '  Neste computador: http://localhost:3000'
    Write-Host '  Mensagens do servidor: data\servidor.log'
  } else {
    Write-Host '  A tarefa foi criada, mas o sistema não respondeu. Veja data\servidor.log.' -ForegroundColor Yellow
  }
} catch {
  Write-Host ''
  Write-Host "  [ERRO] $($_.Exception.Message)" -ForegroundColor Red
}
Pausar
