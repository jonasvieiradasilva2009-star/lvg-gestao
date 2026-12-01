# Loja de demonstração e hospedagem em VPS: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma loja de demonstração pública (`demo.<domínio>`), com login à vista, travas e recriação diária. O domínio raiz redireciona para ela. O sistema roda num VPS com Docker e Cloudflare Tunnel.

**Architecture:**
- Novo módulo `src/demo.js` cuida da loja demo do modo SaaS, ativada pela variável `DEMO_APELIDO`:
  - cria a loja na partida;
  - apaga e semeia de novo os dados **dentro da conexão já aberta**, numa transação;
  - agenda a recriação das 4h.
- Um middleware no `server.js` bloqueia as rotas proibidas quando `req.loja` é a demo.
- O `resolverHost` redireciona o domínio raiz e o `www`.
- O front lê `GET /api/loja` (que passa a dizer se é demo) para mostrar o quadro de login e a faixa.
- A hospedagem é `docker-compose.yml` + `cloudflared`, com guia e script.

**Tech Stack:** Node 22+ ESM, Express 5, better-sqlite3, JS puro no front, `node:test`, Docker Compose, Cloudflare Tunnel.

**Spec:** `docs/superpowers/specs/2026-12-01-demo-e-hospedagem-vps-design.md`

## Global Constraints

- Variáveis de ambiente:
  - `DEMO_APELIDO`: apelido da loja demo, ex.: `demo`;
  - `DEMO_WHATSAPP`: só dígitos, com DDI, ex.: `5511999999999`.

  As duas ficam em `src/modo.js`. Sem `DEMO_APELIDO`, ou fora do modo SaaS, **nada muda**.
- Usuários da demo:
  - `demo` / `demo`, perfil `gerente`;
  - `caixa` / `caixa`, perfil `caixa`;
  - `admin`, perfil `admin`, com senha aleatória (`senhaTemp()`) que não é mostrada.

  Todos com `trocar_senha = 0`.
- Bloqueio: resposta **403** com `{ erro: 'Indisponível na demonstração' }`.
- Rotas bloqueadas na demo (comparar com `req.method` e `req.path.toLowerCase()`, já que as rotas do Express não diferenciam maiúsculas):
  - `POST /api/auth/senha`;
  - `POST`, `PUT` e `DELETE` em `/api/usuarios` e `/api/usuarios/*`;
  - `PUT /api/config`;
  - `POST /api/backup/agora` e `GET /api/backup`;
  - `POST /api/vendas/:id/nfce`, `/api/vendas/:id/nfce/cancelar` e `/api/vendas/:id/nfce/consultar`;
  - `POST /api/fiscal/xml/buscar`.
- Painel: `suspender`, `reativar`, `nova-senha-admin` e `backup` da loja demo respondem 403 com `{ erro: 'A loja de demonstração é gerenciada automaticamente' }`.
- Recriação diária às **04:00 de America/Sao_Paulo**, calculada com `Intl.DateTimeFormat`, sem depender do TZ do contêiner. Também na partida, se a demo ainda não existir.
- Marca de segurança: o banco da demo tem `config.demo_loja = '1'`. `recriarDemo()` **recusa** apagar uma loja cujo banco não tenha essa marca. O erro é registrado no log e a loja não é tocada.
- Redirecionamento: host igual a `SAAS_DOMINIO` ou `www.` + `SAAS_DOMINIO` → **302** para `${req.protocol}://${DEMO_APELIDO}.${SAAS_DOMINIO}${req.originalUrl}`. Só acontece quando `DEMO_APELIDO` existe; sem ela, continua o 404 atual.
- Texto da faixa: "Loja de demonstração: os dados voltam ao início todo dia. Gostou? Fale com a gente". O link é `https://wa.me/<DEMO_WHATSAPP>`. Sem `DEMO_WHATSAPP`, a frase fica sem o "Fale com a gente".
- Versão **2.2.0** (`package.json` e `package-lock.json`).
- O token do túnel fica só em `.env` no servidor. Existe `.env.exemplo` no git, e `.env` está no `.gitignore`.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No PowerShell 5.1, use `git commit -F <arquivo>`.

## Review Focus

1. Um visitante no meio de uma venda quando a demo é recriada às 4h. A recriação roda numa transação única. Depois dela, o token antigo continua válido, porque os usuários são recriados com os mesmos ids, ou cai de volta no login com 401. Nunca pode aparecer um erro 500.
2. Caminho com maiúsculas, ex.: `POST /API/Usuarios`, precisa ser bloqueado igual.
3. `DEMO_APELIDO` apontando para uma loja real (sem a marca `demo_loja`): a loja nunca é apagada.
4. Uma loja normal não sofre nenhum bloqueio nem ganha a faixa.
5. O domínio raiz com `DEMO_APELIDO` definida redireciona. Um subdomínio de dois níveis (`a.b.<domínio>`) continua 404.

---

### Task 1: módulo da demo (criar, semear, recriar e agendar)

**Files:**
- Modify: `src/modo.js`, para exportar `DEMO_APELIDO` (minúsculas, aparado, `''` se ausente) e `DEMO_WHATSAPP` (só dígitos).
- Create: `src/demo.js`
- Modify: `src/server.js`, para chamar `iniciarDemo()` na partida, junto de `iniciarBackupAutomatico()`, só se `SAAS`.
- Test: `test/demo.test.js` (novo). No topo, ANTES de importar o servidor, define:
  - `MODO=saas`;
  - `SAAS_DOMINIO=localhost`;
  - `DATA_DIR` temporário;
  - `SEED_DEMO=0`;
  - `DEMO_APELIDO=demo`;
  - `DEMO_WHATSAPP=5511999999999`.

  Reaproveita o padrão do `chamar()` de `test/saas.test.js`.

**Interfaces:**
- Consumes:
  - `central()`, `lojaPorApelido(apelido)` de `src/central.js`;
  - `criarBancoLoja`, `usarLoja`, `pastaLoja`, `senhaTemp` de `src/lojas.js`;
  - `comBanco` de `src/db.js`.
- Produces (em `src/demo.js`):
  - `ehDemo(loja): boolean`: verdadeiro quando `DEMO_APELIDO` existe e `loja?.apelido` é igual a ela, sem diferenciar maiúsculas.
  - `garantirDemo(): { id, criada: boolean }`: se a loja não existe no central, insere com nome "Loja de Demonstração", cria o banco com `criarBancoLoja` e chama `recriarDemo`. Se existe, só devolve o id.
  - `recriarDemo(): void`:
    - abre com `usarLoja(id)` (liberando no `finally`);
    - confere a marca `demo_loja`. Se o banco tiver usuários e não tiver a marca, lança erro;
    - numa única transação: apaga todas as tabelas de dados (todas as de `sqlite_master` do tipo `table`, menos `config` e `sqlite_sequence`), na ordem filhos → pais ou com `PRAGMA foreign_keys` desligado fora da transação, e zera `sqlite_sequence`;
    - grava `config`: empresa fictícia "Mercadinho Exemplo", `demo_loja='1'` e `demo_recriada_em` (ISO);
    - semeia de novo.
  - `iniciarDemo(): void`: chama `garantirDemo()` (erros vão para o log, sem derrubar o servidor). A cada 10 minutos, recria se a hora atual em São Paulo for ≥ 04:00 e a data de `demo_recriada_em` em São Paulo for anterior a hoje. Usa `.unref()` nos timers.
  - `proximaRecriacao(agora: Date, ultima: string|null): boolean`: função pura exportada para teste. Diz se é hora de recriar.

- [ ] **Step 1: Escrever os testes em `test/demo.test.js`**
  - `garantirDemo cria a loja demo com os usuários demo, caixa e admin`: login `demo`/`demo` no host `demo.localhost` devolve 200 e `usuario.trocar_senha === false`. O mesmo para `caixa`/`caixa`. Login `admin`/`admin123` devolve 401.
  - `a demo vem com dados`: com o token do demo, `GET /api/produtos` tem ≥ 25 itens, `GET /api/clientes` tem ≥ 3 e `GET /api/dashboard` mostra vendas no período (≥ 20 vendas nos últimos 30 dias).
  - `recriarDemo apaga o que o visitante fez`: cria um produto "Produto do visitante" via API. Depois de `recriarDemo()`, ele não existe mais, e a contagem de produtos volta à original.
  - `o token continua válido depois de recriar`: depois de `recriarDemo()`, o mesmo token em `GET /api/auth/me` devolve 200.
  - `recriarDemo recusa loja sem a marca`: cria uma loja real `real1` com `criarBancoLoja`. Com o apelido trocado à força para a demo (ou chamando a função interna com o id dela), espera um erro, e o banco da `real1` mantém o admin.
  - `proximaRecriacao`:
    - 03:59 em São Paulo com a última de ontem → false;
    - 04:00 com a última de ontem → true;
    - 10:00 com a última de hoje às 04:01 → false;
    - `null` → true.

- [ ] **Step 2: Rodar e ver falhar.** `node --test test/demo.test.js`. Esperado: falha por `src/demo.js` inexistente.
- [ ] **Step 3: Implementar `src/modo.js` e `src/demo.js` e ligar `iniciarDemo()` no `server.js`.**

  Dados de exemplo:
  - cerca de 30 produtos de mercadinho com código de barras, custo, preço, estoque e categoria;
  - 3 clientes e 2 fornecedores;
  - 1 caixa FECHADO por dia, nos últimos 30 dias, do usuário `caixa`;
  - de 1 a 4 vendas `CONCLUIDA` por dia, com itens e pagamentos variados (DINHEIRO, PIX, DEBITO, CREDITO), datas no formato que `agora()` usa e estoque coerente.

  Use uma sequência fixa, sem `Math.random`, para os números serem iguais a cada recriação. As vendas são datadas em relação ao dia da recriação.
- [ ] **Step 4: Rodar `node --test test/demo.test.js` e depois `npm test`.** Esperado: tudo passa, e os 81 testes antigos continuam passando.
- [ ] **Step 5: Commit** `feat: loja de demonstração (criação, dados de exemplo e recriação diária)`.

### Task 2: travas da demo, `/api/loja` e redirecionamento do domínio raiz

**Files:**
- Modify:
  - `src/server.js`: middleware `bloquearNaDemo` logo depois de `app.use(resolverHost)`, antes de `/api`;
  - `src/tenant.js`: redirecionamento do domínio raiz e do `www`, antes do 404 de "Endereço inválido";
  - `src/routes/cadastros.js` (`GET /loja`);
  - `src/routes/painel.js`.
- Test: `test/demo.test.js` (acrescentar).

**Interfaces:**
- Consumes: `ehDemo`, da Task 1.
- Produces:
  - `GET /api/loja` passa a incluir `demo: true` e `whatsapp: '<dígitos>'|null`. Só na demo, nada disso aparece nas outras lojas.
  - `bloquearNaDemo(req, res, next)`, exportado de `src/demo.js`.

- [ ] **Step 1: Testes**
  - `trava`: com o token `demo`, cada rota da lista de Global Constraints devolve 403 `Indisponível na demonstração`. Inclua `POST /API/Usuarios`, em maiúsculas.
  - `liberado`: na demo, `POST /api/produtos`, `POST /api/caixa/abrir` e `POST /api/vendas` funcionam, ou seja, uma venda completa passa.
  - `loja normal`: na `real1`, `PUT /api/config` com o admin não devolve 403 por causa da demo, e `GET /api/loja` não tem `demo`.
  - `/api/loja` da demo traz `demo: true` e `whatsapp: '5511999999999'`.
  - `redirecionamento`:
    - Host `localhost` em `GET /produtos?x=1` → 302 com `Location: http://demo.localhost/produtos?x=1`;
    - Host `www.localhost` → 302;
    - Host `a.b.localhost` → 404.
  - `painel`: depois de criar um operador como em `test/painel.test.js`, as ações suspender, reativar, nova-senha-admin e backup na loja demo devolvem 403.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** O redirecionamento usa `res.redirect(302, url)`. Como `req.protocol` respeita o `TRUST_PROXY`, atrás do Cloudflare ele vira `https`.
- [ ] **Step 4: `npm test`.** Esperado: tudo passa.
- [ ] **Step 5: Commit** `feat: travas da demonstração e redirecionamento do domínio raiz`.

### Task 3: tela de login e faixa da demo

**Files:**
- Modify:
  - `public/js/app.js`: `telaLogin()` e o shell depois do login;
  - `public/css/style.css`.

**Interfaces:**
- Consumes: `estado.loja.demo` e `estado.loja.whatsapp`, de `GET /api/loja`, que já é lido em `app.js`.

- [ ] **Step 1: Na `telaLogin()`, quando `estado.loja.demo`:**
  - mostrar um quadro acima do formulário: "Loja de demonstração", "Gerente: demo / demo", "Caixa: caixa / caixa";
  - mostrar um botão "Entrar na demonstração", que preenche `demo`/`demo` e envia o formulário.
- [ ] **Step 2: Depois do login, quando `estado.loja.demo`:**
  - mostrar a faixa fixa no topo, com o texto exato de Global Constraints;
  - o link para o WhatsApp abre em nova aba (`target="_blank" rel="noopener"`);
  - a faixa não pode cobrir o menu nem o PDV (use espaço reservado no layout, não `position: fixed` por cima);
  - no celular (375 px), sem rolagem horizontal.
- [ ] **Step 3: Conferir no navegador** com o servidor de teste:
  - `MODO=saas`, `SAAS_DOMINIO=localhost`, `DEMO_APELIDO=demo` e `DATA_DIR` temporário;
  - `http://demo.localhost:<porta>`: o quadro aparece e o botão entra;
  - a faixa aparece e uma venda no PDV funciona;
  - Configurações → salvar mostra o aviso "Indisponível na demonstração";
  - sem erros no console;
  - em 375 px, sem rolagem horizontal;
  - uma loja normal não mostra quadro nem faixa.
- [ ] **Step 4: `npm test`** (os testes não podem ter quebrado) e **commit** `feat: tela de login e faixa da loja de demonstração`.

### Task 4: hospedagem em VPS, guia e versão 2.2.0

**Files:**
- Create:
  - `docker-compose.yml`;
  - `.env.exemplo`;
  - `HOSPEDAR-VPS.md`;
  - `publicar/atualizar-vps.sh`.
- Modify:
  - `.gitignore` (acrescenta `.env`);
  - `.dockerignore` (confere se `data`, `.env`, `instalador` e `docs` estão fora);
  - `package.json` e `package-lock.json` (2.2.0);
  - `README.md` (seção "Loja de demonstração" e link para o guia);
  - `PDV-WEB-CRIACAO.md` (variáveis novas e estrutura).

**Interfaces:**
- Consumes: as variáveis das Tasks 1–2 e o `Dockerfile` existente.

- [ ] **Step 1: `docker-compose.yml`:**
  - serviço `pdv`:
    - `build: .`, `restart: unless-stopped`, volume nomeado `dados:/app/data`;
    - `environment`: `MODO=saas`, `SAAS_DOMINIO`, `DEMO_APELIDO` e `DEMO_WHATSAPP` vindos do `.env`;
    - `TRUST_PROXY=172.16.0.0/12` (rede do Docker);
    - sem `ports` publicadas;
    - healthcheck que chama `/api/saude` com `Host: ${DEMO_APELIDO}.${SAAS_DOMINIO}`, via `node -e` com `http.get`, porque não há curl na imagem slim.
  - serviço `cloudflared`:
    - imagem `cloudflare/cloudflared:2025.11.1` (versão fixa);
    - `command: tunnel --no-autoupdate run`;
    - `TUNNEL_TOKEN` vindo do `.env`;
    - `restart: unless-stopped`, `depends_on: pdv`.
- [ ] **Step 2: `.env.exemplo`** com `SAAS_DOMINIO=seudominio.com.br`, `DEMO_APELIDO=demo`, `DEMO_WHATSAPP=55DDDNUMERO` e `TUNNEL_TOKEN=cole-aqui`, além de um comentário dizendo que o `.env` real nunca vai para o git.
- [ ] **Step 3: `publicar/atualizar-vps.sh`** (bash, `set -euo pipefail`):
  1. `git pull --ff-only`;
  2. `docker compose up -d --build`;
  3. espera até 60 s o container `pdv` ficar `healthy`;
  4. mostra a versão de `/api/saude`.

  O script sai com código ≠ 0 se a saúde falhar.
- [ ] **Step 4: `HOSPEDAR-VPS.md`**, em português simples, no estilo do `PUBLICAR-ONLINE.md`, com os passos 1–9 do spec:
  1. Contratar o VPS: Ubuntu 24.04, 1 vCPU, 1–2 GB, com exemplos de provedores.
  2. Acessar por SSH e criar um usuário não-root.
  3. Instalar o Docker pelo script oficial `get.docker.com`.
  4. Baixar o código pelo GitHub privado, com uma deploy key: `ssh-keygen -t ed25519`, colar a chave pública em GitHub → Settings → Deploy keys (somente leitura) e `git clone git@github.com:...`. Se o repositório for público, esse passo é pulado.
  5. Colocar o domínio no Cloudflare.
  6. Criar o túnel tipo **Docker**, copiar só o token para o `.env` e criar os hostnames públicos `*.<domínio>`, `<domínio>` e `www.<domínio>` → `http://pdv:3000`. Explicar que o curinga precisa do registro DNS `*` apontando para o túnel.
  7. `cp .env.exemplo .env`, editar e `docker compose up -d --build`.
  8. Criar o operador com `docker compose exec pdv npm run painel:operador -- --email ... --nome ...`.
  9. Proteger `painel.<domínio>` com Cloudflare Access (só o e-mail da equipe).
  10. Atualizar com `bash publicar/atualizar-vps.sh`.
  11. Backups para fora: como baixar pelo painel e um exemplo de `rclone` para o Google Drive com `cron` diário, avisando que é opcional.
  12. Uma tabela de problemas comuns.

  O guia também explica como divulgar (`https://<domínio>` leva à demo) e como criar a loja de um cliente pelo painel.
- [ ] **Step 5: Atualizar a versão para 2.2.0, o README e o `PDV-WEB-CRIACAO.md`.** Depois, rodar `npm test` e `docker compose config`, se houver Docker na máquina. Se não houver, registrar que não foi validado.
- [ ] **Step 6: Commit** `feat: hospedagem em VPS (docker compose + Cloudflare Tunnel) e versão 2.2.0`.
