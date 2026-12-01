# LVG Sistemas PDV: para o servidor que roda com o Node desta instalacao.
param([switch]$Silencioso)
$node = Join-Path $PSScriptRoot 'node\node.exe'
$parados = 0
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $node) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $parados++ }
if (-not $Silencioso) {
  Add-Type -AssemblyName System.Windows.Forms
  $msg = if ($parados) { 'O LVG Sistemas PDV foi parado.' } else { 'O LVG Sistemas PDV nao estava ligado.' }
  [System.Windows.Forms.MessageBox]::Show($msg, 'LVG Sistemas PDV') | Out-Null
}
