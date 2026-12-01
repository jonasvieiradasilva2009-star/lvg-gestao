# Instalador .exe para Windows: design

Data: 2026-12-01. Versão do sistema: 2.1.0. Aprovado pelo usuário em 2026-12-01.

## Intenção

Instalar o LVG Sistemas PDV no computador da loja com um único arquivo, sem baixar o Node.js nem ter internet na hora de instalar.

## Abordagens

- **Inno Setup com o Node embutido (escolhida).** Ferramenta gratuita e madura, com telas em português, tarefas opcionais e desinstalador. O Node 24.22.1 x64 e as dependências já compiladas desta máquina vão dentro do instalador.
- Executável único (Node SEA ou pkg): não carrega bem o módulo nativo `better-sqlite3` e não cria atalhos nem desinstalador.
- Instalador que baixa o Node na hora: depende de internet e do site do Node no momento da instalação.

## Desenho

- Arquivo gerado: `LVG-Sistemas-PDV-Instalador-<versão>.exe`, para Windows 64 bits, sem assinatura digital. O Windows mostra o aviso do SmartScreen.
- Programa em `C:\Program Files\LVG Sistemas PDV` (com `node\node.exe` e `node_modules`).
- Dados em `C:\ProgramData\LVG Sistemas PDV` (`DATA_DIR`), com permissão de gravação para os usuários. A pasta não é apagada ao desinstalar nem ao atualizar.
- Atalho "LVG Sistemas PDV" (menu Iniciar e, opcionalmente, na área de trabalho):
  - se o servidor não estiver rodando na porta 3000, liga o servidor em segundo plano, sem janela;
  - depois abre o navegador.
- Atalho "Parar o LVG Sistemas PDV" no menu Iniciar.
- Tarefa opcional "Iniciar com o Windows": cria a tarefa agendada `LVG Sistemas PDV`, a mesma de `publicar/ligar-com-o-windows.ps1`. Ela roda como SYSTEM na inicialização.
- Ao atualizar ou desinstalar, o servidor e a tarefa são parados antes de mexer nos arquivos. A desinstalação também remove a tarefa.
- O log do servidor vai para `servidor.log` na pasta de dados.
- O código do servidor não muda: ele já lê `DATA_DIR` e `PORT`.

## Passos

1. Criar em `instalador/`:
   - `lvg-pdv.iss`;
   - `servidor.cmd`, que define `DATA_DIR` e roda o Node embutido;
   - `abrir.ps1` e `abrir.vbs`, que fazem o atalho funcionar sem janela;
   - `parar.ps1`;
   - `gerar-instalador.ps1`, que monta a pasta de preparo e roda o compilador do Inno Setup.
2. Gerar o `.exe`, instalar nesta máquina, abrir pelo atalho, conferir o login e desinstalar.
3. Documentar no README. Ignorar `instalador/saida/` no git.
