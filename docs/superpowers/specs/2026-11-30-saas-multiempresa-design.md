# PDV Web 2.0: base do SaaS (multiempresa)

**Data:** 30/11/2026 · **Situação:** aguardando aprovação

## 1. Intenção

O dono do projeto está começando a vender o PDV Web para outras lojas. Os primeiros clientes são poucos e o sistema é pequeno, mas deve crescer sem precisar ser refeito. Esta etapa cria a **base do SaaS**: várias lojas usando o mesmo servidor, cada uma com seus dados, usuários e configurações. O dono do sistema administra as lojas num painel próprio.

A instalação atual, no PC da loja e funcionando sem internet, **continua existindo**. Os dois modos usam o mesmo código.

## 2. Objetivos

1. **Modo SaaS** (`MODO=saas`): um servidor atende várias lojas e cada loja tem o próprio arquivo de banco.
2. **Modo local** (padrão, sem `MODO` ou `MODO=local`): continua exatamente como a versão 1.4. Usa o mesmo `data/pdv.db`, a mesma tela e os mesmos scripts. Uma instalação existente atualiza sem nenhuma ação manual.
3. Cada loja é acessada pelo **próprio endereço**: `<apelido>.<SAAS_DOMINIO>`, por exemplo `mercadinho.seusistema.com.br`.
4. **Painel do dono** em `painel.<SAAS_DOMINIO>`:
   - criar loja;
   - listar lojas;
   - suspender e reativar loja;
   - gerar uma nova senha temporária para o admin da loja;
   - baixar uma cópia do banco da loja.
5. Isolamento entre lojas **garantido pela estrutura**, e não por filtros em cada consulta. Um token de uma loja nunca funciona em outra.

## 3. Fora desta etapa (não fazer agora)

- A loja se cadastrar sozinha: decidido que só o dono cria lojas por enquanto.
- Cobrança, planos e limites.
- E-mail de qualquer tipo: convite, "esqueci minha senha", avisos.
- Backup fora do servidor (S3/R2) e roteiro de instalação do servidor de produção. Será a próxima etapa.
- NFC-e por cliente via API de revenda: cada loja continua colando os próprios tokens da Focus em Configurações, como hoje.
- Modo offline do caixa.
- Entrar na conta de uma loja como suporte.
- Relatórios que somam várias lojas.
- Uma loja com várias filiais.
- Importar o banco de uma instalação local para o SaaS: ainda não há clientes, então as lojas do SaaS começam do zero.

## 4. O que seria fracasso mesmo funcionando

- Qualquer forma de uma loja ver ou alterar dados de outra: token, liberação do gerente, backup, cache, consulta preparada presa ao banco errado.
- Uma instalação local da 1.4 quebrar ou perder dados ao atualizar.
- Uma loja no SaaS conseguir gravar arquivos em caminhos do servidor. Hoje isso é possível pela **pasta de backup** em Configurações.
- Ter que revisar cada consulta SQL do sistema para colocar "filtro de loja".

## 5. Restrições

- Node 22+, Express 5, better-sqlite3 (síncrono), JWT e front-end sem framework. A pilha atual se mantém.
- Os testes atuais (13) continuam passando, rodando no modo local.
- Sem novas dependências, salvo justificativa forte. `AsyncLocalStorage` é nativo do Node.
- Português em toda mensagem ao usuário.

## 6. Abordagens consideradas

| | Abordagem | Resultado |
|---|---|---|
| **A** | **Um arquivo SQLite por loja**, mais um banco central | **Escolhida.** Não muda as consultas atuais, isola as lojas pela estrutura e mantém o modo local intacto. Backup e exclusão são por arquivo. Custos: as migrações rodam em cada arquivo e relatórios de várias lojas exigem abrir um banco por vez. Serve até centenas ou poucos milhares de lojas. |
| B | Banco único com `loja_id` em todas as tabelas | Descartada. Exige revisar centenas de consultas, e uma consulta esquecida vaza dados entre lojas. |
| C | PostgreSQL | Descartada por agora. Exige reescrever o acesso ao banco, que passaria a ser assíncrono, e obrigaria o modo local a ter um PostgreSQL. Pode vir depois, partindo da A. |

O dono escolheu a **A**.

## 7. Desenho

### 7.1 Arquivos e bancos

```
data/
  pdv.db                 ← modo local (inalterado)
  .jwt_secret            ← os dois modos
  central.db             ← só no SaaS
  lojas/<id>/pdv.db      ← só no SaaS, um por loja (pasta pelo id numérico, que nunca muda)
  lojas/<id>/backups/    ← backups automáticos da loja
```

**Banco central (`central.db`):**
- `lojas`: id, apelido (único, minúsculas, `a-z0-9-`, de 3 a 30 caracteres), nome, cnpj, status (`ativa`/`suspensa`), criada_em, ultimo_acesso, observacao.
- `operadores`: os usuários do painel do dono, com id, nome, email, senha_hash, ativo e criado_em.
- `eventos_painel`: registro de quem fez o quê no painel. Guarda id, operador_id, loja_id, acao e data.

**Apelidos reservados:** `painel`, `www`, `api`, `admin`, `app`, `static`, `mail`.

### 7.2 Banco da requisição (o coração da mudança)

- `src/db.js` deixa de abrir um banco na carga do módulo. Passa a exportar `abrirBanco(caminho, { seed })`, que:
  - abre o arquivo;
  - aplica os pragmas e registra `sa()`;
  - cria as tabelas, roda as migrações e grava as configurações padrão;
  - faz o seed, que é o mesmo de hoje.
- O `db` exportado vira um **objeto intermediário** (Proxy) que entrega a conexão da requisição atual, guardada em `AsyncLocalStorage`. Assim as centenas de `db.prepare(...)` dentro das rotas **continuam iguais**.
- Usar `db` fora de uma requisição, sem loja definida, **lança erro** no modo SaaS e nunca cai num banco "padrão". No modo local, o contexto é sempre o banco único.
- Hoje existem 5 consultas preparadas quando o módulo carrega: `auth.js` `stUsuario`, `backup.js` `salvarStatus`, `fiscal.js` `stUltima`, `operacoes.js` `stCaixaAberto` e `db.js` `insConfig`. Elas passam a ser preparadas na hora, com um cache por conexão (`WeakMap<Database, Map<sql, Statement>>`), pela função auxiliar `st(sql)`.
- Conexões abertas ficam num cache com limite (sugestão: 50) e as menos usadas são fechadas.
- O `await` dentro das rotas (NFC-e, backup) mantém o contexto, porque o `AsyncLocalStorage` acompanha a requisição.

### 7.3 Descobrir a loja (modo SaaS)

- Um middleware antes de `/api` e dos arquivos estáticos lê o `Host`:
  - `<apelido>.<SAAS_DOMINIO>`: busca a loja no banco central. Se não existir, responde 404 "Loja não encontrada". Se estiver suspensa, responde 403 `{erro, loja_suspensa: true}` em toda a API, inclusive no login.
  - `painel.<SAAS_DOMINIO>`: vai para o painel do dono (7.5).
  - Qualquer outro host: página simples "Endereço inválido".
- `SAAS_DOMINIO` é obrigatório no modo SaaS. Para desenvolver, `SAAS_DOMINIO=localhost` funciona com `mercadinho.localhost:3000` e `painel.localhost:3000`, que os navegadores já resolvem para o próprio computador.
- `ultimo_acesso` da loja é atualizado no login, com gravação no máximo uma vez por minuto por loja.

### 7.4 Login e tokens

- O login continua **por usuário e senha dentro da loja**. Caixas costumam não ter e-mail, e o endereço já identifica a loja.
- O JWT de login e o de liberação do gerente passam a levar `loja: <id>`. Na verificação, `autenticar` compara com a loja do endereço e, se for diferente, responde **401**.
- O segredo JWT continua único, em `data/.jwt_secret`. A loja dentro do token é o que impede o uso cruzado.
- Os contadores de tentativas de login e de liberações usadas passam a incluir a loja na chave.
- No modo local, o token leva `loja: 0` e nada mais muda.
- `GET /api/loja` (pública) devolve `{nome, fantasia, modo}` para a tela de login mostrar o nome da loja.

### 7.5 Painel do dono

- **Front-end separado:** `public/painel/` com `index.html` e `painel.js`. É servido só no host `painel.*` e reaproveita o CSS e o `core.js` quando fizer sentido.
- **API:** `/api/painel/*`, com um JWT próprio (`aud: 'painel'`), recusado nas rotas das lojas e vice-versa.
- **Primeiro operador:** `npm run painel:operador -- --email x --nome y` cria o operador e mostra uma senha temporária no terminal. A troca é obrigatória no primeiro acesso, como já acontece no admin.
- **Telas:**
  - **Lojas:** tabela com nome, apelido/endereço, CNPJ, situação, criada em, último acesso e tamanho do banco. Botões: abrir endereço, suspender/reativar, nova senha do admin e baixar cópia.
  - **Nova loja:** nome, nome fantasia, CNPJ (opcional), apelido (sugerido a partir do nome e validado na hora) e nome/login do administrador. Ao salvar:
    - cria o banco da loja sem dados de demonstração e com a configuração da empresa preenchida;
    - cria o admin com uma **senha temporária mostrada uma única vez** e a troca obrigatória;
    - registra o evento.
  - **Nova senha do admin:** gera outra senha temporária para o admin da loja (`trocar_senha = 1`), mostrada uma vez.
- O login do painel tem o mesmo limite de tentativas do login das lojas.

### 7.6 Backup no modo SaaS

- O backup automático percorre **todas as lojas ativas**, uma por vez, e grava em `data/lojas/<id>/backups/`, mantendo as últimas 30.
- **A loja não escolhe pasta no SaaS.** O campo `backup_pasta` some da tela, o `PUT /config` o recusa e `validarPasta` nunca é chamada no SaaS. Isso fecha a gravação em caminhos do servidor.
- "Fazer backup agora" e "Baixar uma cópia" continuam funcionando, só com o banco da própria loja.

### 7.7 O que fica igual

Todas as telas e regras das lojas: PDV, caixa, vendas, produtos, XML, NFC-e, financeiro, relatórios, usuários, liberações e configurações (menos a pasta de backup no SaaS). No modo local também não mudam os scripts de `publicar/`, `iniciar.bat` nem o guia do Cloudflare.

## 8. Testes exigidos

- Os 13 testes atuais passam no modo local.
- **Novos testes no SaaS**, com duas lojas criadas pelo painel em `*.localhost`:
  - cada loja só vê os próprios produtos e vendas;
  - o token da loja A usado no endereço da loja B dá 401;
  - a liberação do gerente da loja A não vale na loja B;
  - uma loja suspensa recebe 403 no login e na API, e volta a funcionar ao reativar;
  - um apelido inexistente dá 404, e apelidos reservados ou inválidos são recusados;
  - o token do painel não vale nas lojas e o token da loja não vale no painel;
  - a senha temporária do admin força a troca;
  - no SaaS, `PUT /config` com `backup_pasta` é recusado;
  - o backup automático gera um arquivo por loja;
  - usar `db` fora de uma requisição, no SaaS, lança erro.
- **Atualização:** um `data/pdv.db` da 1.4 abre na 2.0 em modo local sem perda de dados.

## 9. Decisões tomadas por mim (o dono pode corrigir)

- Login continua por usuário dentro da loja, sem e-mail.
- Senha temporária mostrada no painel, no lugar de e-mail de convite.
- Endereço por subdomínio (`apelido.dominio`) e painel em `painel.dominio`.
- Pasta do banco da loja pelo id numérico, para o apelido poder mudar no futuro.
- Lojas novas no SaaS começam sem dados de demonstração.
- Versão **2.0.0**, porque muda a forma de rodar o servidor.
- **Admin principal da loja:** `lojas.admin_usuario_id` guarda o id do admin criado junto com a loja. "Nova senha do admin" age sobre esse usuário, mesmo que o login tenha mudado: gera uma senha temporária, liga `trocar_senha` e **reativa** o usuário se ele estiver inativo. Se o usuário tiver sido apagado, o painel lista os usuários de perfil admin para escolher; se não houver nenhum, recria um admin e atualiza o id. A loja nunca fica sem como entrar.
- **Nome e CNPJ:** os campos `nome`/`cnpj` em `lojas` são o rótulo do painel, preenchidos na criação e editáveis só no painel. A configuração da empresa no banco da loja (`empresa_*`) é preenchida na criação e depois é da loja. Os dois não se sincronizam. `GET /api/loja` lê a configuração da loja.
- **Um único processo Node** nesta etapa. As tentativas de login, as liberações usadas, o limite de gravação de `ultimo_acesso` e o cache de conexões ficam em memória. Rodar mais de um processo exige mover esses estados para o banco central, o que fica para quando for necessário.
- **Backup no SaaS é obrigatório:** `backup_auto` fica sempre ligado e `backup_manter` em 30. A loja não altera `backup_auto`, `backup_manter` nem `backup_pasta`, que o `PUT /config` recusa no SaaS e a tela esconde.
- **Banco de loja ausente:** se a pasta de uma loja cadastrada não tiver `pdv.db`, o servidor responde erro e **não** cria um banco novo com `admin/admin123`. Bancos só nascem pelo painel.
- **Tokens antigos sem `loja`:** valem como loja 0, só no modo local.

## 10. Deixado para quem implementar

- O formato exato do Proxy de `db` e do cache de conexões.
- Detalhes visuais do painel, seguindo o estilo atual.
- A organização dos novos arquivos (`src/lojas.js`, `src/routes/painel.js` ou nomes parecidos).
- A forma de iniciar os testes no SaaS (servidor em porta própria e `Host` enviado no cabeçalho).
