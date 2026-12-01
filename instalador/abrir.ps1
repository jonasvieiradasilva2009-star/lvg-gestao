# LVG Sistemas PDV: liga o servidor (se ainda nao estiver ligado) e abre o navegador.
$porta = 3000
function Test-Ligado { [bool](Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue) }

if (-not (Test-Ligado)) {
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"$PSScriptRoot\servidor.cmd`"" -WindowStyle Hidden
  foreach ($i in 1..30) {
    Start-Sleep -Milliseconds 500
    if (Test-Ligado) { break }
  }
  if (-not (Test-Ligado)) {
    Add-Type -AssemblyName System.Windows.Forms
    $log = Join-Path $env:ProgramData 'LVG Sistemas PDV\servidor.log'
    [System.Windows.Forms.MessageBox]::Show("O LVG Sistemas PDV nao conseguiu iniciar.`nVeja o arquivo de registro:`n$log", 'LVG Sistemas PDV', 'OK', 'Error') | Out-Null
    exit 1
  }
}
Start-Process "http://localhost:$porta"
