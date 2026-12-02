# LVG Sistemas PDV

Ponto de venda com gestão comercial que roda no navegador (computador, tablet ou celular). Vários usuários podem usar ao mesmo tempo, e cada perfil tem o seu nível de acesso.

**Módulos:** painel, PDV (frente de caixa), caixa, vendas, produtos e categorias, estoque, clientes, fornecedores, financeiro (contas a pagar e a receber), relatórios, usuários e configurações.

A especificação completa está em [PDV-WEB-CRIACAO.md](PDV-WEB-CRIACAO.md).

## Instalação no Windows (instalador .exe)

1. Dê dois cliques em **`LVG-Sistemas-PDV-Instalador-<versão>.exe`**. O Node.js já vem dentro do instalador, e não é preciso ter internet.
   - Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**. O aviso aparece porque o instalador não tem assinatura digital.
2. Escolha se quer o atalho na área de trabalho e se o sistema deve **iniciar junto com o Windows**. Marque essa opção no computador principal da loja.
3. Abra pelo atalho **LVG Sistemas PDV**. Ele liga o sistema sem janela e abre o navegador em `http://localhost:3000`. Entre com **admin / admin123**.
   - No aviso do Firewall, clique em **Permitir acesso** para usar em outros aparelhos da rede.

Onde ficam as coisas:
- **Programa:** `C:\Program Files\LVG Sistemas PDV`.
- **Dados, backups e o registro `servidor.log`:** `C:\ProgramData\LVG Sistemas PDV`. Essa pasta continua lá ao atualizar ou desinstalar.
- **Atalhos no menu Iniciar:** "Parar o LVG Sistemas PDV" e "Pasta de dados e backups".

Para atualizar, rode o instalador da versão nova por cima. Ele para o sistema, troca os arquivos e mantém os dados.

**Gerar o instalador** (para quem desenvolve):
1. Instale o Inno Setup 6: `winget install JRSoftware.InnoSetup`.
2. Rode `npm install`.
3. Rode `powershell -ExecutionPolicy Bypass -File instalador\gerar-instalador.ps1`.

O `.exe` sai em `instalador\saida\`.

## Instalação no Windows (sem instalador)

1. Instale o **Node.js LTS (22 ou mais novo)**: https://nodejs.org/pt
2. Extraia a pasta do sistema. Use "Extrair tudo"; não rode de dentro do zip.
3. Dê dois cliques em **`iniciar.bat`**.
   - Na primeira vez ele instala o sistema, o que leva alguns minutos.
   - Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.
   - No aviso do Firewall, clique em **Permitir acesso**. Isso é necessário para usar em outros aparelhos da rede.
4. O navegador abre em `http://localhost:3000`. Entre com **admin / admin123**. O sistema pede uma senha nova no primeiro acesso.
5. **Não feche a janela preta** enquanto estiver usando o sistema.

**Em outros computadores ou celulares da mesma rede**, acesse `http://IP-DO-COMPUTADOR:3000`, por exemplo `http://192.168.0.10:3000`. A janela do iniciar.bat mostra o endereço certo.

## macOS e Linux

```bash
./iniciar.sh
```

## Publicar na internet (HTTPS)

Siga o guia **[PUBLICAR-ONLINE.md](PUBLICAR-ONLINE.md)**: o sistema continua no computador da loja e o Cloudflare Tunnel dá um endereço seguro como `https://pdv.seudominio.com.br`, sem abrir portas no roteador. A pasta `publicar` tem os scripts para o sistema iniciar sozinho com o Windows e para conferir se está tudo no ar.

No primeiro acesso, o sistema **obriga a trocar a senha padrão** `admin123`.

## Pelo terminal (qualquer sistema)

```bash
npm install
npm start
```

- `npm run dev` reinicia o servidor a cada alteração no código.
- `npm test` roda os testes de integração da API.

## Docker

```bash
docker build -t pdv-web .
docker run -d --name pdv -p 3000:3000 -v pdv-dados:/app/data pdv-web
```

## Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `HOST` | `0.0.0.0` | Interface de rede |
| `DATA_DIR` | `./data` | Pasta do banco (`pdv.db`) e do segredo JWT |
| `TRUST_PROXY` | `loopback` | Quem é proxy confiável para ler o IP real do cliente (`X-Forwarded-For`). Aceita `loopback`, um número de proxies ou uma lista de CIDRs separada por vírgula. Atrás do Docker ou de outro proxy, ajuste para o IP real valer no bloqueio de tentativas de login |
| `JWT_SECRET` | gerado e salvo em `data/.jwt_secret` | Segredo dos tokens de login |
| `SEED_DEMO` | `1` | Use `0` para começar sem os dados de demonstração |

## Atalhos do PDV

| Tecla | Ação |
|---|---|
| **F2** | Buscar produto |
| **F3** | Informar cliente |
| **F6** | Desconto e acréscimo |
| **F9** | Cancelar a venda |
| **F10** | Finalizar |
| **Alt+1 a 5** | Na tela de pagamento: Dinheiro, Crédito, Débito, PIX, Crediário |

Para lançar uma quantidade junto com o código, use o multiplicador: `3*7891000315507`.

## NFC-e (nota fiscal ao consumidor)

O sistema emite NFC-e pela **Focus NFe**. Antes de usar, é preciso (uma vez, fora do sistema):

1. Inscrição estadual ativa e **credenciamento para NFC-e na SEFAZ** do estado.
2. Gerar o **CSC** no portal da SEFAZ.
3. Criar a conta na **Focus NFe** e cadastrar a empresa: certificado digital **A1**, CSC e regime tributário.
4. Em **Configurações → NFC-e**, colar os **tokens** de homologação e de produção, escolher o ambiente e ligar a emissão.
5. Preencher o **NCM** de cada produto (no cadastro ou pela entrada de XML).

**Teste primeiro em homologação** (notas sem valor fiscal) e só depois mude para produção.

No dia a dia: ao concluir a venda, clique em **Emitir NFC-e** (ou **F4**), informe o CPF se o cliente pedir e imprima o DANFE. Em **Vendas**, cada venda mostra a situação da nota, com os botões emitir, consultar, imprimir e cancelar. O cancelamento só é aceito até 30 minutos após a emissão.

Se a internet cair durante a emissão, use **Consultar na SEFAZ** antes de tentar de novo: a nota pode ter sido autorizada.

## Operador de caixa e liberação do gerente

O operador de caixa acessa só o **PDV** e o **Caixa**. Os outros módulos aparecem no menu com um cadeado.

- **Acesso fixo:** em **Usuários**, edite o operador e marque os **acessos extras** que ele pode usar (ex.: Vendas, Clientes, Estoque).
- **Liberação na hora:** quando o operador tenta abrir um módulo bloqueado ou fazer algo sem permissão (cancelar venda, salvar produto, desconto acima do limite), o sistema pede o **login e a senha de um gerente**. A liberação vale para aquela tela e para uma única gravação, e fica registrada em **Usuários → Liberações recentes**.

## Relatório fiscal para o contador

Em **Fiscal (contador)** (menu Gestão, para quem tem acesso a Relatórios), escolha o período (ao abrir, já vem o mês anterior completo) e clique em **Gerar**. Só entram notas de **produção**; as de teste (homologação) ficam de fora.

O que cada situação quer dizer:

- **Autorizada:** a nota foi aceita pela SEFAZ.
- **Cancelada:** a nota foi cancelada depois de autorizada.
- **Denegada:** a SEFAZ recusou a nota por um problema cadastral e ela não vale.
- **Pendente:** a última tentativa de emitir a nota ainda não terminou, deu erro ou ficou sem resposta. Confira em Vendas.
- **Vendas sem nota:** vendas concluídas no período sem nenhuma NFC-e autorizada (e sem tentativa pendente).
- **Notas de compra:** as NF-e de fornecedor que você importou em Estoque, pela data de emissão.

Dois botões geram os arquivos:

- **Exportar planilha (CSV):** uma linha por nota, venda sem nota e nota de compra, para abrir no Excel. A chave de acesso aparece como `NFe<chave>` para o Excel não arredondar o número.
- **Baixar pacote do contador (.zip):** a planilha, um `LEIA-ME.txt` com o resumo do período e os XMLs organizados em pastas (`nfce/autorizadas`, `nfce/canceladas`, `nfce/denegadas` e `nfe-compras`).

O sistema guarda o XML de cada nota quando ela é emitida. Se aparecer o aviso amarelo "XMLs ainda não estão guardados", clique em **Buscar na Focus**: o sistema baixa os que faltam (aparece "Baixados X…" e a tela recarrega no fim). Se alguns não puderem ser baixados naquele momento, tente de novo mais tarde. O botão só aparece com a NFC-e ligada em Configurações.

Notas de compra importadas **antes** desta versão não têm o XML guardado e aparecem com "—". Elas continuam na planilha, mas o XML delas não vai no pacote (uma nota já importada não pode ser importada de novo); peça os arquivos ao fornecedor se o contador precisar. As notas importadas daqui em diante guardam o XML. O período máximo é de 1 ano.

## Entrada de mercadoria pelo XML da nota (NF-e)

Em **Estoque → Entrada por XML** (ou **Produtos → Importar XML**), escolha o arquivo `.xml` que o fornecedor enviou. O sistema mostra **um produto por vez**:

- calcula o **custo real** (produtos + frete + IPI + ICMS-ST − desconto) por unidade;
- reconhece produtos já cadastrados pelo código de barras ou pelo código do fornecedor (aprendido nas notas anteriores);
- converte caixa em unidades (ex.: caixa com 12 → entra 12 UN);
- deixa você ajustar descrição, categoria, **markup**, **preço de venda** e **alíquota**, com a **prévia de imposto e lucro**;
- no final, cadastra o fornecedor se for novo, dá entrada no estoque e lança as **duplicatas em contas a pagar**.

A mesma nota não entra duas vezes.

## Prévia de imposto no cadastro

Em **Configurações → Regras de venda**, informe o **imposto sobre vendas (%)**, a alíquota média do seu regime (no Simples Nacional, veja o seu DAS). Ao cadastrar ou editar um produto, o sistema mostra quanto vai pagar de imposto por unidade, o lucro líquido e a margem real. Cada produto pode ter uma alíquota própria.

## Importar produtos de uma planilha

Em **Produtos → Importar planilha**, escolha um arquivo **Excel (.xlsx)** ou **CSV**. A primeira linha precisa ter os títulos das colunas (Nome, Código de barras, Preço de venda, Custo, Estoque, Categoria, Unidade...). O botão **Baixar modelo** mostra o formato.

O sistema primeiro confere a planilha e mostra o que vai acontecer em cada linha (novo, atualizar, erro). Nada é gravado até você clicar em **Importar**. Formate a coluna do código de barras como **Texto** no Excel, senão ele vira algo como `7,89E+12`.

## Backup

O sistema faz **uma cópia por dia automaticamente** enquanto estiver ligado e guarda as 30 mais recentes. Em **Configurações → Backup**:

- Escolha uma **pasta do OneDrive ou do Google Drive** (ex.: `C:\Users\Loja\OneDrive\Backup PDV`). Assim a cópia vai para a nuvem e sobrevive se o computador quebrar. Sem pasta escolhida, as cópias ficam em `data\backups`, no mesmo computador.
- Veja quando foi o último backup e se houve erro.
- Use **Fazer backup agora** ou **Baixar uma cópia** quando quiser.

**Para restaurar:** feche o sistema, renomeie `data\pdv.db` para `pdv-antigo.db` (apague também `pdv.db-wal` e `pdv.db-shm`, se existirem), copie a cópia escolhida para `data` com o nome `pdv.db` e inicie de novo.

## Cadastro de clientes

O roteiro da equipe para atender um cliente novo está em [CADASTRO-DE-CLIENTES.md](CADASTRO-DE-CLIENTES.md): as informações a pedir, o cadastro no painel ou a instalação na loja, e a mensagem de boas-vindas. Para atualizar o servidor Oracle, use `publicar\atualizar-oracle.ps1`.

## Modo SaaS (várias lojas)

É para quem quer **hospedar o sistema para várias lojas** no mesmo servidor. Cada loja ganha o seu endereço (`apelido.seudominio.com.br`), o seu próprio banco de dados e os seus próprios usuários, sem ver nada das outras. Um painel do dono (`painel.seudominio.com.br`) cria e controla as lojas.

**O modo local (uma loja só, no computador da loja) continua sendo o padrão e funciona exatamente como antes.** Nada muda para quem não ligar o modo SaaS.

### Variáveis

| Variável | Padrão | Uso |
|---|---|---|
| `MODO` | `local` | Use `saas` para ligar o modo de várias lojas |
| `SAAS_DOMINIO` | (obrigatória no SaaS) | Seu domínio, ex.: `seudominio.com.br` |
| `LOJAS_ABERTAS` | `50` | Quantas lojas ficam com o banco aberto ao mesmo tempo (opcional) |
| `PORT` | `3000` | Porta HTTP |
| `DATA_DIR` | `./data` | Pasta onde ficam todos os dados |
| `TRUST_PROXY` | `loopback` | Proxy confiável (`loopback`, número ou lista de CIDRs). Atrás do Docker ou de outro proxy, defina para que o IP real do cliente valha no bloqueio de tentativas de login |
| `DEMO_APELIDO` | (vazia) | Apelido da loja de demonstração, ex.: `demo`. Sem ela, não há demo (opcional) |
| `DEMO_WHATSAPP` | (vazia) | WhatsApp da faixa da demo, só dígitos com DDI, ex.: `5511999999999` (opcional) |

### Loja de demonstração

Com `DEMO_APELIDO` definida (ex.: `demo`), o sistema cria a loja `demo.seudominio.com.br` com dados de exemplo (produtos, clientes, vendas dos últimos 30 dias). Ela é **recriada todo dia às 4h (horário de Brasília)** e na partida, se ainda não existir.

- Usuários: `demo` / `demo` (gerente) e `caixa` / `caixa` (caixa). A tela de login mostra os dois e o botão **Entrar na demonstração**.
- Uma faixa no topo avisa que é demonstração e leva ao WhatsApp (`DEMO_WHATSAPP`).
- Ficam bloqueados (erro 403): trocar senha, usuários, configurações da empresa, backup, NFC-e e busca de XML na Focus.
- `seudominio.com.br` e `www.seudominio.com.br` redirecionam para a demo.
- O painel lista a demo, mas não deixa suspender, reativar, gerar senha ou baixar backup dela.

### Onde ficam os dados

```
data/
├── central.db            lojas, operadores do painel e registro de ações
└── lojas/
    └── <id da loja>/
        ├── pdv.db        banco da loja
        └── backups/      cópias diárias da loja
```

O `central.db` também tem cópia diária automática, em `data/backups-central/central-AAAA-MM-DD.db` (guarda as 30 mais recentes).

### Passo a passo

1. **DNS no Cloudflare:** crie **um único registro curinga** `*.seudominio.com.br` apontando para o servidor. O `painel.seudominio.com.br` já é coberto por ele. O certificado HTTPS para o curinga de primeiro nível (`*.seudominio.com.br`) está incluído no plano gratuito.
2. **Inicie o sistema** com as variáveis, por exemplo:
   ```bash
   MODO=saas SAAS_DOMINIO=seudominio.com.br npm start
   ```
   No Windows (PowerShell): `$env:MODO='saas'; $env:SAAS_DOMINIO='seudominio.com.br'; npm start`
3. **Crie o primeiro operador do painel:**
   ```bash
   npm run painel:operador -- --email voce@seudominio.com.br --nome "Seu nome"
   ```
   O comando mostra uma **senha temporária, uma única vez**. Anote. A troca da senha é obrigatória no primeiro acesso.
4. **Crie a primeira loja:** entre em `https://painel.seudominio.com.br`, faça login e use **Nova loja** (razão social, nome fantasia, CNPJ, apelido do endereço e nome e login do administrador). A loja fica disponível em `https://apelido.seudominio.com.br`. No painel você também pode **suspender** e **reativar** lojas, gerar **nova senha do administrador** da loja e **baixar o backup** dela.

### Proteja o painel com Cloudflare Access

O painel controla **todas** as lojas. Além da senha, proteja `painel.seudominio.com.br` com o **Cloudflare Access**: no Cloudflare, vá em **Zero Trust → Access → Applications**, adicione uma aplicação para `painel.seudominio.com.br` e crie uma política que permita **somente o seu e-mail**. O plano gratuito atende.

### Restaurar um backup (SaaS)

- **Uma loja:** pare o servidor, substitua `lojas/<id>/pdv.db` pela cópia escolhida (de `lojas/<id>/backups/`), apague `pdv.db-wal` e `pdv.db-shm` dessa pasta e inicie o servidor de novo.
- **Banco central:** o mesmo, com `central.db` e a cópia de `backups-central/`; apague `central.db-wal` e `central.db-shm`.

### Testar no seu computador

Sem DNS nem domínio: `localhost` e seus subdomínios abrem direto no navegador.

```bash
MODO=saas SAAS_DOMINIO=localhost npm start
```

- Painel: http://painel.localhost:3000
- Loja: `http://<apelido>.localhost:3000`

### Monitoramento

No SaaS, o `/api/saude` precisa ser chamado **no endereço de uma loja ativa** (ex.: `https://apelido.seudominio.com.br/api/saude`). No endereço do painel ele não existe.

### Avisos

- **Todos os backups (das lojas e do `central.db`) ficam no mesmo servidor.** Se o servidor se perder, os backups se perdem junto. O backup fora do servidor é a próxima etapa e ainda não existe. Até lá, **sincronize a pasta `DATA_DIR` para fora do servidor** (por exemplo com `rclone` para o Cloudflare R2 ou Google Drive) e/ou baixe cópias pelo painel.
- O servidor roda como **um único processo**; não rode duas cópias apontando para a mesma pasta de dados.
- No SaaS, a escolha de pasta de backup (OneDrive etc.) não existe: o backup é gerenciado pelo provedor.

### Hospedar em um VPS

Para colocar tudo no ar em um servidor próprio (Docker Compose + Cloudflare Tunnel, com a demonstração), siga o guia **[HOSPEDAR-VPS.md](HOSPEDAR-VPS.md)**.

## Segurança em produção

Para acessar pela internet, publique atrás de **HTTPS**, usando um proxy como Nginx, Caddy ou Cloudflare Tunnel. Também defina `JWT_SECRET`.

## Problemas comuns

- **"localhost não abre":** o sistema precisa estar rodando no computador, com a janela do iniciar.bat aberta.
- **Erro no `npm install`:** o Node.js instalado é anterior ao 22. Atualize e rode de novo.
- **Porta ocupada:** feche a outra janela do sistema ou rode em outra porta com `set PORT=3001` antes de iniciar.
