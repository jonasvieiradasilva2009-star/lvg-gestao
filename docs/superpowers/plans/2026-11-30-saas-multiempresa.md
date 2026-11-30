# PDV Web 2.0: base do SaaS (multiempresa) – Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** permitir que o mesmo código atenda várias lojas, uma por subdomínio e cada uma com o próprio SQLite, e que o dono do SaaS as administre num painel. O modo local da 1.4 continua intacto.

**Arquitetura:**
- `src/db.js` deixa de abrir um banco fixo. Passa a exportar `abrirBanco()` e um `db` Proxy, que entrega a conexão da requisição atual guardada em `AsyncLocalStorage`.
- Um banco central (`data/central.db`) guarda lojas, operadores do painel e eventos.
- Um middleware lê o `Host`, abre o banco da loja (com um cache de conexões com limite) e roda a requisição dentro do contexto dela.
- Os tokens JWT levam `loja`.

**Pilha:** Node 22+ (ESM), Express 5, better-sqlite3 (síncrono), bcryptjs, jsonwebtoken, `node:async_hooks` e `node:test`. Nenhuma dependência nova.

**Projeto (spec):** `docs/superpowers/specs/2026-11-30-saas-multiempresa-design.md`. Leia junto com este plano.

## Restrições globais

- O modo vem de `MODO`: `saas`, ou `local` (padrão, também quando vazio ou com outro valor).
- `SAAS_DOMINIO` é obrigatório se `MODO=saas`. Sem ele o servidor não sobe, com a mensagem `Defina SAAS_DOMINIO (ex.: seudominio.com.br) para o modo SaaS`.
- Modo local:
  - usa o mesmo `data/pdv.db`;
  - os 13 testes atuais passam **sem alteração**;
  - um banco da 1.4 abre sem perda de dados.
- Modo SaaS, arquivos:
  - `data/central.db`;
  - `data/lojas/<id>/pdv.db`;
  - `data/lojas/<id>/backups/`.
- Apelido da loja: regex `^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$` (3 a 30 caracteres, sem hífen nas pontas). Reservados: `painel`, `www`, `api`, `admin`, `app`, `static`, `mail`.
- JWT:
  - de login: `{sub, loja}`, com `loja` = id da loja, ou `0` no modo local;
  - de liberação: `{lib, sub, sup, jti, loja}`;
  - do painel: `{sub, aud: 'painel'}`.
- Token sem `loja` só é aceito no modo local, e vale como `0`.
- Cache de conexões: no máximo 50 lojas abertas; a menos usada é fechada.
- No SaaS, o `PUT /config` recusa `backup_pasta`, `backup_auto` e `backup_manter` com 400 e a mensagem `Esta opção é gerenciada pelo provedor do sistema`. Nas lojas do SaaS, o backup automático fica sempre ligado e mantém 30 cópias.
- Toda mensagem ao usuário em português.
- Versão final: `2.0.0` no `package.json`.
- **O projeto não é um repositório git.** Os passos "Commit" viram "Ponto de controle": `npm test` tudo verde. Se o dono pedir, rode `git init` antes da Tarefa 1 e faça os commits.

## Pontos de atenção na revisão

Os itens abaixo não estão escritos no projeto, mas quebram o uso real se falharem. Cada um tem teste na tarefa indicada.

1. **Consulta preparada presa à loja errada:** um `Statement` criado com a conexão da loja A e reaproveitado numa requisição da loja B. Esperado: o cache de `st()` é por conexão. Teste na Tarefa 1.
2. **`await` no meio da rota** (NFC-e, backup) com outra loja sendo atendida ao mesmo tempo. Esperado: depois do `await`, `db` continua sendo a loja da requisição. Teste na Tarefa 3, com duas requisições concorrentes.
3. **Host com porta ou maiúsculas** (`Mercadinho.Localhost:3000`). Esperado: ignorar a porta e comparar em minúsculas. Teste na Tarefa 3.
4. **Loja fechada pelo cache enquanto uma requisição dela está em andamento.** Esperado: a conexão só é fechada se não estiver em uso; o contador de uso é incrementado no início e decrementado no `finish`/`close` da resposta. Teste na Tarefa 2.
5. **Criar uma loja com apelido já usado, ou duas vezes seguidas por duplo clique.** Esperado: 400 `Este endereço já está em uso` e nenhuma pasta órfã criada. Teste na Tarefa 4.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/modo.js` (novo) | `MODO`, `SAAS`, `SAAS_DOMINIO`, `DATA_DIR`, validação na carga |
| `src/db.js` (alterado) | `abrirBanco`, `db` Proxy, `comBanco`, `st`, `sa`, `lerConfig`, `CONFIG_PADRAO`; esquema e migrações dentro de `abrirBanco` |
| `src/central.js` (novo) | banco central: lojas, operadores, eventos, `validarApelido` |
| `src/lojas.js` (novo) | cache de conexões, `bancoDaLoja(id)`, `criarBancoLoja(id, dados)` |
| `src/tenant.js` (novo) | middleware que lê o `Host` e define `req.loja`/`req.painel` e o contexto do banco |
| `src/auth.js` (alterado) | `loja` nos tokens, verificação de loja, chaves de tentativa com loja |
| `src/routes/painel.js` (novo) | API `/api/painel/*` |
| `src/backup.js` (alterado) | pasta por loja no SaaS; o automático percorre as lojas |
| `src/routes/cadastros.js` (alterado) | `/loja` pública, restrições de config no SaaS, chave de tentativas |
| `src/server.js` (alterado) | monta o middleware de loja, o painel e os estáticos por host |
| `scripts/painel-operador.js` (novo) | cria o operador do painel pelo terminal |
| `public/painel/index.html`, `public/painel/painel.js` (novos) | front do painel |
| `public/js/app.js`, `public/js/pages/config.js` (alterados) | nome da loja no login, mensagem de loja suspensa, backup oculto no SaaS |
| `test/db.test.js`, `test/saas.test.js`, `test/painel.test.js` (novos) | testes do SaaS (cada arquivo roda em processo próprio no `node --test`) |

---

### Task 1 (Tarefa 1): banco por contexto (`abrirBanco`, Proxy, `st`)

**Arquivos:**
- Criar: `src/modo.js`.
- Alterar: `src/db.js` (inteiro), `src/auth.js:120`, `src/backup.js:8`, `src/fiscal.js:179`, `src/routes/operacoes.js:17`, `src/routes/compras.js:12`.
- Testes: `test/db.test.js`.

**Interfaces:**
- Produz:
  - `modo.js`: `export const MODO: 'local'|'saas'`, `export const SAAS: boolean`, `export const SAAS_DOMINIO: string`, `export const DATA_DIR: string` (sai de `db.js`; `db.js` reexporta `DATA_DIR`).
  - `db.js`:
    - `abrirBanco(arquivo: string, { seed = true, empresa = null } = {}): Database` aplica pragmas, `sa()`, esquema, migrações e `CONFIG_PADRAO`. Com `seed`, cria o admin e os dados de demonstração conforme `SEED_DEMO`, como hoje. `empresa` é um objeto `{empresa_nome, empresa_fantasia, empresa_cnpj}` gravado na config.
    - `comBanco(conn: Database, fn: () => T, lojaId = 0): T` roda `fn` com `{conn, lojaId}` no `AsyncLocalStorage`.
    - `lojaAtual(): number`: o `lojaId` do contexto (`0` no modo local).
    - `bancoAtual(): Database`: a conexão do contexto. Sem contexto: no modo local devolve o banco local (aberto sob demanda em `DATA_DIR/pdv.db`); no SaaS lança `Error('Banco da loja não definido nesta operação')`.
    - `db`: Proxy cujo `get` repassa a `bancoAtual()` com `bind` nas funções.
    - `st(sql: string): Statement`: cache por conexão em `WeakMap<Database, Map<string, Statement>>`.
    - `lerConfig()` passa a usar `bancoAtual()`.
- As 5 consultas preparadas na carga do módulo viram funções que chamam `st(...)` (ex.: `const stUsuario = () => st('SELECT ...')`). O `fornecedorPorDoc` de `compras.js` já usa `db.prepare` dentro de uma função e não muda.

- [ ] **Passo 1: escrever os testes que falham** em `test/db.test.js` (definir `MODO=saas`, `SAAS_DOMINIO=localhost` e `DATA_DIR` temporário antes do `import`):
  - `abrirBanco em dois arquivos dá bancos isolados`: insere um produto `X1` em A; em B, `SELECT COUNT(*)` com `codigo='X1'` dá `0`.
  - `comBanco troca o db do Proxy`: `comBanco(A, () => db.prepare('SELECT valor FROM config WHERE chave=?').get('empresa_fantasia'))` é diferente do de B depois de configurar nomes diferentes.
  - `st guarda um Statement por conexão`: `comBanco(A, () => st(sql))` é diferente de `comBanco(B, () => st(sql))`, e duas chamadas em A dão o mesmo objeto.
  - `no SaaS, db fora de contexto lança erro`: `assert.throws(() => db.prepare('SELECT 1'), /Banco da loja não definido/)`.
  - `abrirBanco com seed:false não cria usuários`: `COUNT(*)` de usuários = `0`.
  - `abrirBanco num banco existente preserva os dados` (atualização da 1.4): abre, insere uma venda de teste e fecha; abre de novo e a venda continua lá, com `admin.trocar_senha` inalterado.
- [ ] **Passo 2:** rodar `node --test test/db.test.js` e conferir que FALHA (`abrirBanco` não existe).
- [ ] **Passo 3:** implementar `modo.js` e o novo `db.js`. Mover o esquema, as migrações, `insConfig` e o seed para dentro de `abrirBanco`, sem mudar o SQL. Trocar as 5 consultas da carga por `st()`.
- [ ] **Passo 4:** rodar `npm test` e conferir que passa: 13 testes antigos e os novos de `db.test.js`.
- [ ] **Passo 5 (ponto de controle):** `npm test` verde.

---

### Task 2 (Tarefa 2): banco central e cache de lojas

**Arquivos:**
- Criar: `src/central.js`, `src/lojas.js`.
- Testes: `test/db.test.js` (acrescentar).

**Interfaces:**
- Consome: `abrirBanco`, `DATA_DIR`, `SAAS` (Tarefa 1).
- Produz em `central.js`:
  - `central(): Database`, aberto sob demanda em `DATA_DIR/central.db`. Tabelas:
    - `lojas` (id, apelido UNIQUE COLLATE NOCASE, nome, cnpj, status CHECK `ativa`/`suspensa`, admin_usuario_id, criada_em, ultimo_acesso, observacao);
    - `operadores` (id, nome, email UNIQUE COLLATE NOCASE, senha_hash, ativo, trocar_senha, criado_em);
    - `eventos_painel` (id, operador_id, loja_id, acao, detalhe, data).
  - `validarApelido(apelido: string): string`: normaliza para minúsculas e lança `HttpError(400)` com `Endereço inválido: use de 3 a 30 letras minúsculas, números ou hífen` ou `Este endereço é reservado`.
  - `lojaPorApelido(apelido): Loja|null`, `lojaPorId(id): Loja|null`, `listarLojas(): Loja[]`.
  - `registrarEvento(operadorId, lojaId, acao, detalhe = '')`.
  - `tocarAcesso(lojaId)`: grava `ultimo_acesso` no máximo uma vez por minuto por loja (mapa em memória).
- Produz em `lojas.js`:
  - `pastaLoja(id): string` → `DATA_DIR/lojas/<id>`.
  - `bancoDaLoja(id): Database`: abre do cache, ou lança `HttpError(503, 'Banco da loja indisponível')` se o arquivo não existir. **Nunca cria.**
  - `criarBancoLoja(id, { empresa, admin: {nome, login} }): { usuarioId, senhaTemporaria }`:
    - cria a pasta;
    - abre com `seed: false`;
    - cria o admin com `trocar_senha = 1` e uma senha temporária (12 caracteres de `crypto.randomBytes`, base64url sem `-_`).
  - `usarLoja(id): { conn, liberar(): void }`: incrementa o uso. O cache (`Map` por id, no máximo `LOJAS_ABERTAS = 50`) fecha a menos usada **com uso 0** quando passa do limite.
  - `fecharTodas()`, para os testes.

- [ ] **Passo 1: escrever os testes que falham:**
  - `validarApelido aceita "padaria-sol" e recusa "ab", "-x-", "Painel", "a_b"`.
  - `criarBancoLoja cria admin com trocar_senha=1 e sem produtos`.
  - `bancoDaLoja de loja sem arquivo dá 503 e não cria o arquivo`: `fs.existsSync` continua `false`.
  - `cache fecha a loja menos usada, mas não uma em uso`: com `LOJAS_ABERTAS` sobrescrito para 2 via `process.env.LOJAS_ABERTAS`, abre 3 lojas, mantém a 1ª em uso (`usarLoja` sem `liberar`) e confere que `conn1.open === true` e que a 2ª foi fechada.
  - `apelido duplicado é recusado pelo banco central`: o segundo `INSERT` lança `SQLITE_CONSTRAINT_UNIQUE`.
- [ ] **Passo 2:** rodar `node --test test/db.test.js` e conferir que FALHA.
- [ ] **Passo 3:** implementar `central.js` e `lojas.js`.
- [ ] **Passo 4:** rodar `npm test` e conferir que PASSA.
- [ ] **Passo 5 (ponto de controle).**

---

### Task 3 (Tarefa 3): loja pelo endereço, tokens com loja e rotas das lojas no SaaS

**Arquivos:**
- Criar: `src/tenant.js`.
- Alterar:
  - `src/auth.js`: `gerarToken`, `gerarLiberacao`, `autenticar`, `lerLiberacoes`;
  - `src/routes/cadastros.js`: login, `/auth/liberar`, nova rota `GET /loja`, `PUT /config`, `configVisivel`;
  - `src/server.js`.
- Testes: `test/saas.test.js`.

**Interfaces:**
- Consome: `comBanco` (Tarefa 1); `lojaPorApelido`, `tocarAcesso` (Tarefa 2); `usarLoja` (Tarefa 2).
- Produz:
  - `tenant.js` → `resolverHost(req, res, next)`:
    - No modo local: `req.loja = { id: 0 }` e chama `comBanco(bancoLocal, next)`.
    - No SaaS, lê o host de `req.hostname`, em minúsculas e sem porta:
      - `painel.<dom>`: `req.painel = true` e chama `next()` sem banco de loja.
      - `<apelido>.<dom>`: busca a loja; se não existir, responde 404 `Loja não encontrada`. Se existir, `req.loja = loja`, chama `usarLoja`, libera no `finish`/`close` e roda `comBanco(conn, next, loja.id)`.
      - Qualquer outro host: 404 `Endereço inválido`.
    - Com `status = 'suspensa'`: rotas `/api/*` dão 403 `{erro: 'Esta loja está suspensa. Fale com o suporte.', loja_suspensa: true}`; os estáticos continuam servidos, para a tela mostrar a mensagem.
  - `auth.js`:
    - `gerarToken(usuario, lojaId)`;
    - `gerarLiberacao(usuarioId, supervisorId, perm, lojaId)`;
    - `autenticar` recusa com 401 `Sessão inválida para esta loja` quando `(payload.loja ?? (SAAS ? null : 0)) !== req.loja.id`. Também recusa token com `aud: 'painel'`.
  - `GET /api/loja` (pública): `{ nome: cfg.empresa_nome, fantasia: cfg.empresa_fantasia, modo: MODO }`.
  - As chaves de `tentativas` passam a começar com `${req.loja.id}|`.
  - No login bem-sucedido do SaaS: `tocarAcesso(req.loja.id)`.
  - `server.js`:
    - `app.use(resolverHost)` antes de `/api` e dos estáticos;
    - no host do painel, `/api/painel` vai para o router do painel (Tarefa 4) e os estáticos para `public/painel`;
    - nos hosts de loja, `/api/painel` dá 404.

- [ ] **Passo 1: escrever os testes que falham** em `test/saas.test.js`:
  - Preparação: `MODO=saas`, `SAAS_DOMINIO=localhost` e `DATA_DIR` temporário. Criar as lojas `loja-a` e `loja-b` direto por `central()` + `criarBancoLoja`.
  - Função auxiliar `chamar(host, metodo, rota, corpo, token, extras)` com `node:http.request` para `127.0.0.1:<porta>` e o cabeçalho `Host` (o `fetch` não permite trocar o `Host`). Login com a senha temporária e troca para `Senha-Forte-1`.
  - Testes:
    - `cada loja só vê os próprios produtos`: cria o produto `SO-A` na A; `GET /produtos?busca=SO-A` na B dá lista vazia.
    - `token da loja A no endereço da loja B dá 401` com `/Sessão inválida para esta loja/`.
    - `liberação do gerente da loja A não vale na loja B`: gera a liberação na A e manda `X-Liberacao` numa gravação da B como caixa → 403.
    - `loja suspensa recebe 403 no login e na API e volta ao reativar`: muda o status direto no central; `loja_suspensa === true`.
    - `apelido inexistente dá 404`: `Host: nada.localhost`.
    - `host com porta e maiúsculas funciona`: `Host: LOJA-A.localhost:1234` → `GET /api/loja` 200.
    - `duas requisições concorrentes de lojas diferentes não se misturam`: dispara em paralelo 20 `GET /api/loja` alternando A e B (nomes diferentes) e confere cada resposta.
    - `no SaaS, PUT /config com backup_pasta, backup_auto ou backup_manter dá 400` com `/gerenciada pelo provedor/`.
    - `GET /config no SaaS não devolve chaves backup_`.
- [ ] **Passo 2:** rodar `node --test test/saas.test.js` e conferir que FALHA.
- [ ] **Passo 3:** implementar `tenant.js`, as mudanças de `auth.js`, `cadastros.js` e `server.js`, e a restrição de config do SaaS.
- [ ] **Passo 4:** rodar `npm test` e conferir que PASSA: os 13 antigos no modo local continuam verdes.
- [ ] **Passo 5 (ponto de controle).**

---

### Task 4 (Tarefa 4): API do painel e script do primeiro operador

**Arquivos:**
- Criar: `src/routes/painel.js`, `scripts/painel-operador.js`.
- Alterar: `package.json` (script `"painel:operador": "node scripts/painel-operador.js"`), `src/server.js`.
- Testes: `test/painel.test.js`.

**Interfaces:**
- Consome: `central.js` e `lojas.js` (Tarefa 2), o middleware de host (Tarefa 3) e `SEGREDO`, que precisa ser exportado de `auth.js`.
- Produz:
  - Rotas em `/api/painel`, só no host `painel.*`:
    - `POST /login` `{email, senha}` → `{token, operador}`. Limite de 5 erros e bloqueio de 5 minutos, como no login das lojas. O token leva `aud: 'painel'` e dura 12h.
    - Middleware `autenticarPainel`: só aceita `aud: 'painel'` e operador ativo. Com `trocar_senha`, só libera `GET /me` e `POST /senha`, com a mesma regra de senha do `POST /auth/senha`.
    - `GET /me`.
    - `POST /senha`.
    - `GET /lojas` → lista com `tamanho` (bytes do `pdv.db`) e `endereco` (`https://<apelido>.<dom>`).
    - `POST /lojas` `{nome, fantasia, cnpj?, apelido, admin_nome, admin_login}` → `201 {loja, senha_temporaria}`.
      - Valida o apelido e insere na tabela central **antes** de criar a pasta, numa ordem que permite desfazer: se `criarBancoLoja` falhar, apaga a linha e a pasta.
      - Apelido repetido dá 400 `Este endereço já está em uso`.
      - Grava `admin_usuario_id` e registra o evento `criar_loja`.
    - `POST /lojas/:id/suspender` e `/reativar`: registram evento.
    - `POST /lojas/:id/nova-senha-admin` → `{login, senha_temporaria}`. Segue a regra do projeto, seção 9: usa `admin_usuario_id`, reativa, liga `trocar_senha`. Se o usuário não existir, usa o `usuario_id` enviado no corpo, que precisa ter perfil admin. Sem nenhum admin, cria `admin` e atualiza o id. Registra evento.
    - `GET /lojas/:id/admins` → usuários de perfil admin da loja, para a escolha acima.
    - `GET /lojas/:id/backup`: baixa uma cópia (`conn.backup` para arquivo temporário e `res.download`). Registra evento.
  - O script `painel-operador.js` recebe `--email` e `--nome`, cria o operador com uma senha temporária impressa no terminal e `trocar_senha = 1`. Se o e-mail já existir, imprime erro e sai com código 1.

- [ ] **Passo 1: escrever os testes que falham** em `test/painel.test.js` (mesma preparação do SaaS; o operador é criado direto pelo `central()`):
  - `login do painel e troca obrigatória da senha`.
  - `criar loja devolve senha temporária e o admin precisa trocar`: login em `<apelido>.localhost` → `usuario.trocar_senha === true`.
  - `apelido repetido dá 400 e não deixa pasta órfã`: conta as pastas em `DATA_DIR/lojas` antes e depois.
  - `token do painel não vale na loja e token da loja não vale no painel` (os dois 401).
  - `nova senha do admin reativa usuário inativo e força troca`.
  - `nova senha sem admin existente recria o admin`.
  - `suspender e reativar registram eventos`: `COUNT(*)` em `eventos_painel`.
  - `/api/painel em host de loja dá 404`.
  - `backup da loja baixa um SQLite válido`: os primeiros 16 bytes são `SQLite format 3\0`.
- [ ] **Passo 2:** rodar `node --test test/painel.test.js` e conferir que FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** rodar `npm test` e conferir que PASSA.
- [ ] **Passo 5 (ponto de controle).**

---

### Task 5 (Tarefa 5): backup automático por loja no SaaS

**Arquivos:**
- Alterar: `src/backup.js`, `src/server.js` (chamada de início).
- Testes: `test/painel.test.js` (acrescentar).

**Interfaces:**
- Consome: `listarLojas`, `usarLoja`, `pastaLoja`, `comBanco`.
- Produz:
  - `pastaBackup(cfg)`: no SaaS devolve `pastaLoja(id)/backups`, com o id vindo de `lojaAtual()` (Tarefa 1). No modo local, nada muda.
  - `fazerBackup({ manter })`: no SaaS, `manter` é sempre 30.
  - `backupTodasLojas(): Promise<{ok: number, falhas: number}>`: percorre as lojas ativas uma por vez, cada uma dentro do próprio `comBanco` e `usarLoja`/`liberar`, sem parar se uma falhar.
  - `iniciarBackupAutomatico()`: no SaaS usa `backupTodasLojas`, com os mesmos intervalos de hoje (15 s e 30 min).

- [ ] **Passo 1: escrever o teste que falha:** `backupTodasLojas gera um arquivo pdv-<hoje>.db na pasta de cada loja ativa e pula a suspensa`.
- [ ] **Passo 2:** rodar e conferir que FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** rodar `npm test` e conferir que PASSA.
- [ ] **Passo 5 (ponto de controle).**

---

### Task 6 (Tarefa 6): telas (login da loja, configurações e painel)

**Arquivos:**
- Alterar: `public/js/app.js` (`telaLogin`, linha 67; tratamento de `loja_suspensa`), `public/js/pages/config.js` (linhas 26–34 e 100).
- Criar: `public/painel/index.html`, `public/painel/painel.js`.

**Interfaces:**
- Consome: `GET /api/loja`, as respostas `loja_suspensa` e todas as rotas de `/api/painel` (Tarefas 3 e 4).
- Produz:
  - O login mostra `fantasia || nome` da loja como título.
  - Qualquer resposta com `loja_suspensa` troca a tela por `Esta loja está suspensa. Fale com o suporte.`.
  - Em Configurações, com `modo === 'saas'`, o cartão de backup mostra só o status e os botões "Fazer backup agora" e "Baixar uma cópia", sem os três campos.
  - Painel:
    - tela de login com troca obrigatória;
    - lista de lojas com os botões abrir, suspender/reativar, nova senha e baixar cópia;
    - formulário "Nova loja", com o apelido sugerido a partir do nome (sem acento, minúsculas, espaços viram hífen) e validado com a mesma regex;
    - modal que mostra a senha temporária **uma vez**, com botão copiar.
  - O painel reaproveita `css/style.css` (referência absoluta `/css/style.css`; o servidor precisa servir `public/css` também no host do painel). Respeita a CSP atual: sem script inline.

- [ ] **Passo 1:** subir um servidor de teste com `MODO=saas SAAS_DOMINIO=localhost DATA_DIR=<scratchpad>` e `PORT=3100`, e criar o operador com `npm run painel:operador`.
- [ ] **Passo 2:** implementar as telas.
- [ ] **Passo 3: verificar no navegador do app:**
  - `painel.localhost:3100`: entrar, trocar a senha, criar a loja `teste`, ver a senha temporária;
  - `teste.localhost:3100`: o login mostra o nome, a troca é obrigatória, uma venda funciona no PDV, Configurações não mostra a pasta de backup;
  - suspender a loja no painel faz `teste.localhost` mostrar a mensagem de loja suspensa;
  - o console não tem erros.
- [ ] **Passo 4:** rodar `npm test` e conferir que PASSA. Iniciar o modo local (`npm start`) e conferir que a tela de sempre funciona.
- [ ] **Passo 5 (ponto de controle).**

---

### Task 7 (Tarefa 7): documentação, versão e pacote

**Arquivos:**
- Alterar: `package.json` (`2.0.0`), `README.md` (nova seção "Modo SaaS"), `PDV-WEB-CRIACAO.md` (situação, novidades da 2.0, estrutura de pastas, tabela de rotas do painel, variáveis `MODO`, `SAAS_DOMINIO`, `LOJAS_ABERTAS`).
- Atualizar também o zip em Downloads com a md.

- [ ] **Passo 1:** escrever a seção "Modo SaaS" do README:
  - variáveis;
  - DNS curinga `*.dominio` no Cloudflare;
  - criar o operador;
  - criar a primeira loja;
  - aviso de que o backup fora do servidor ainda não existe.
- [ ] **Passo 2:** atualizar a especificação e a versão.
- [ ] **Passo 3:** rodar `npm test` e conferir que PASSA. Regenerar o zip.
- [ ] **Passo 4 (ponto de controle final).**
