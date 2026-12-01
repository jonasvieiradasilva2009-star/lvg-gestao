; LVG Sistemas PDV: script do Inno Setup. Gere com instalador\gerar-instalador.ps1.
#ifndef Versao
  #define Versao "0.0.0"
#endif
#ifndef Preparo
  #define Preparo "saida\preparo"
#endif
#define Nome "LVG Sistemas PDV"
#define Tarefa "LVG Sistemas PDV"

[Setup]
AppId={{6B0E3C7A-3F2D-4E51-9A3B-1C5D7E2F4A60}
AppName={#Nome}
AppVersion={#Versao}
AppVerName={#Nome} {#Versao}
AppPublisher=LVG Sistemas
DefaultDirName={autopf}\{#Nome}
DefaultGroupName={#Nome}
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=saida
OutputBaseFilename=LVG-Sistemas-PDV-Instalador-{#Versao}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#Nome}
CloseApplications=no

[Languages]
Name: "ptbr"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "atalho"; Description: "Criar atalho na área de trabalho"
Name: "iniciar"; Description: "Iniciar o sistema junto com o Windows (recomendado no computador principal da loja)"

[Dirs]
Name: "{commonappdata}\{#Nome}"; Permissions: users-modify; Flags: uninsneveruninstall

[Files]
Source: "{#Preparo}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#Nome}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\abrir.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\icone.ico"
Name: "{group}\Parar o {#Nome}"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\parar.ps1"""; WorkingDir: "{app}"
Name: "{group}\Pasta de dados e backups"; Filename: "{commonappdata}\{#Nome}"
Name: "{autodesktop}\{#Nome}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\abrir.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\icone.ico"; Tasks: atalho

[Run]
Filename: "{sys}\schtasks.exe"; Parameters: "/Create /TN ""{#Tarefa}"" /TR ""\""{app}\servidor.cmd\"""" /SC ONSTART /RU SYSTEM /RL HIGHEST /F"; Flags: runhidden; Tasks: iniciar; StatusMsg: "Configurando o início com o Windows..."
Filename: "{sys}\schtasks.exe"; Parameters: "/Run /TN ""{#Tarefa}"""; Flags: runhidden; Tasks: iniciar
Filename: "{sys}\wscript.exe"; Parameters: """{app}\abrir.vbs"""; Description: "Abrir o {#Nome} agora"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\schtasks.exe"; Parameters: "/End /TN ""{#Tarefa}"""; Flags: runhidden; RunOnceId: "FimTarefa"
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /TN ""{#Tarefa}"" /F"; Flags: runhidden; RunOnceId: "ApagaTarefa"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\parar.ps1"" -Silencioso"; Flags: runhidden; RunOnceId: "ParaServidor"

[Code]
// Antes de copiar os arquivos, para o servidor de uma instalação anterior (senão os arquivos ficam presos).
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Codigo: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/End /TN "{#Tarefa}"', '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  if FileExists(ExpandConstant('{app}\parar.ps1')) then
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\parar.ps1') + '" -Silencioso',
      '', SW_HIDE, ewWaitUntilTerminated, Codigo);
end;
