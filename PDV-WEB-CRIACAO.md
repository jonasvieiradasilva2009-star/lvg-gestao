# LVG Sistemas PDV: documento de criação e retomada do projeto

> **Para que serve este arquivo:** reúne tudo o que é preciso para entender, recriar ou continuar o desenvolvimento do sistema LVG Sistemas PDV.
> Para retomar com o Claude, envie este arquivo junto com o `pdv-web.zip` (o código-fonte) e diga o que quer fazer a seguir.
> O ambiente em nuvem da conversa original é temporário. **Guarde este `.md` e o `.zip` no seu computador.**

**Data de criação:** 27/11/2026
**Novidades da 2.2:** loja de demonstração no modo SaaS (`DEMO_APELIDO`, recriada todo dia às 4h, login à vista, faixa com WhatsApp, rotas sensíveis bloqueadas, domínio raiz redireciona para a demo) e hospedagem em VPS com Docker Compose e Cloudflare Tunnel (`HOSPEDAR-VPS.md`).
**Novidades da 2.1:** tela **Fiscal (contador)** (menu Gestão, permissão `relatorios`): notas do período (NFC-e de produção por situação, vendas sem nota e NF-e de compra), planilha CSV e pacote .zip com os XMLs para o contador; o sistema passa a guardar o XML das notas na tabela `xml_fiscal` e tem o botão "Buscar na Focus" para baixar os que faltam. Ver seção 4.9.1.
**Situação:** versão 2.2 pronta e testada (01/12/2026): a **loja de demonstração** pública do modo SaaS e a **hospedagem em VPS** (Docker Compose + Cloudflare Tunnel) foram somadas à 2.1 (relatório fiscal para o contador) e à base do **modo SaaS (várias lojas)** da 2.0; todos os testes automatizados passam. A 1.4 (modo local, uma loja) segue como o padrão e não mudou. **A NFC-e ainda não foi testada contra a Focus NFe de verdade**: falta o teste em homologação com a conta da loja.
**Novidades da 2.0:** modo SaaS opcional (`MODO=saas`): uma loja por subdomínio (`apelido.seudominio.com.br`), cada uma com banco, usuários e backups próprios; banco central (`central.db`) com lojas, operadores e registro de ações; painel do dono em `painel.seudominio.com.br` (criar, suspender e reativar lojas, nova senha do administrador, baixar backup); loja suspensa ou inexistente não abre; limite de bancos abertos ao mesmo tempo (`LOJAS_ABERTAS`); script `npm run painel:operador` para criar o primeiro operador.
**Novidades da 1.1:** backup automático diário e importação de produtos por planilha (Excel ou CSV).
**Novidades da 1.4:** pronto para publicar na internet com HTTPS pelo Cloudflare Tunnel (guia `PUBLICAR-ONLINE.md`), troca obrigatória da senha padrão, cabeçalhos de segurança (CSP, HSTS) e início automático com o Windows.
**Novidades da 1.3:** emissão de NFC-e pela Focus NFe (MEI, Rondônia), por escolha do operador.
**Novidades da 1.2:** operador de caixa só com PDV e Caixa, acessos extras por usuário e liberação na hora pela senha do gerente; entrada de mercadoria pelo XML da NF-e, item a item; prévia de imposto, lucro líquido e markup no cadastro de produtos.

---

## 1. Objetivo

Sistema de **PDV (ponto de venda) completo com módulos de gestão comercial**, acessado pelo navegador (computador, tablet ou celular) e multiusuário, com controle de acesso por perfil.

---

## 2. Tecnologia

| Camada | Escolha |
|---|---|
| Servidor | Node.js **22 ou mais novo** + Express 5 |
| Banco de dados | SQLite com `better-sqlite3` 13 (exige Node 22+) |
| Autenticação | JWT (12 h) + senhas com `bcryptjs` |
| Frontend | SPA em JavaScript puro com módulos ES, sem etapa de build e sem framework |
| Estilo | CSS próprio, responsivo, com modo escuro automático |
| Testes | `node --test` (testes de integração da API) |

Dependências (`package.json`): `express`, `better-sqlite3`, `bcryptjs`, `jsonwebtoken`.

Scripts: `npm start` (produção), `npm run dev` (reinicia ao salvar), `npm test`, `npm run painel:operador` (cria operador do painel, modo SaaS).

---

## 3. Estrutura de pastas

```
pdv-web/
├── iniciar.bat            Instalador/iniciador de 2 cliques (Windows)
├── iniciar.sh             Instalador/iniciador (macOS/Linux)
├── Dockerfile             Imagem Docker (node:22-bookworm-slim)
├── docker-compose.yml     VPS: serviço pdv (modo SaaS, volume dados) + cloudflared (Cloudflare Tunnel)
├── .env.exemplo           Modelo do .env do VPS (SAAS_DOMINIO, DEMO_APELIDO, DEMO_WHATSAPP, TUNNEL_TOKEN); o .env real não vai para o git
├── HOSPEDAR-VPS.md        Passo a passo para hospedar em um VPS com a loja de demonstração
├── README.md              Manual de uso e instalação
├── PUBLICAR-ONLINE.md     Passo a passo para publicar com HTTPS (Cloudflare Tunnel)
├── publicar/              ligar-com-o-windows.bat/.ps1 (tarefa agendada que inicia o servidor com o Windows e reinicia se cair),
│                          desligar-com-o-windows.bat, verificar.ps1 (sistema, tarefa, túnel e endereço público),
│                          atualizar-vps.sh (git pull, docker compose up --build e verificação de saúde no VPS)
├── PDV-WEB-CRIACAO.md     Este documento
├── package.json
├── src/
│   ├── server.js          Express, cabeçalhos de segurança, rotas, tratamento de erros
│   ├── db.js              Criação do esquema SQLite, dados iniciais, função sa() de busca sem acento
│   ├── auth.js            JWT, segredo persistido, tabela de permissões por perfil
│   ├── util.js            HttpError, wrapper h(), validações, datas (addDias/addMeses)
│   ├── backup.js          Backup automático diário, limite de cópias, situação (no SaaS: por loja, em lojas/<id>/backups)
│   ├── modo.js            MODO (local ou saas), SAAS_DOMINIO e DATA_DIR
│   ├── central.js         Banco central do SaaS (central.db): lojas, operadores do painel, registro de ações
│   ├── lojas.js           Pasta e banco de cada loja, cache de bancos abertos (LOJAS_ABERTAS), criação, senha temporária
│   ├── tenant.js          Descobre a loja pelo host (apelido.dominio ou painel.dominio) e liga o banco da requisição
│   ├── fiscal.js          NFC-e: montagem da nota, emissão, consulta, cancelamento e DANFE (Focus NFe)
│   ├── relatorio-fiscal.js  Relatório fiscal do contador: classificação das notas, CSV e pacote zip
│   ├── routes/fiscal.js   Rotas da NFC-e por venda e do relatório fiscal (/fiscal/...)
│   └── routes/compras.js  Entrada por XML da NF-e (análise e importação)
│   └── routes/
│       ├── cadastros.js   Login, usuários, configurações, backup, categorias, produtos, clientes, fornecedores
│       ├── operacoes.js   Estoque, caixa e vendas
│       ├── gestao.js      Financeiro, painel (dashboard) e relatórios
│       └── painel.js      API do painel do dono (SaaS): login, lojas, suspender/reativar, admins, backup
├── public/
│   ├── index.html
│   ├── painel/            Painel do dono (SaaS): index.html e painel.js (só no host painel.<domínio>)
│   ├── css/style.css
│   └── js/
│       ├── core.js        api(), modal(), formHtml()/lerForm(), tabela(), toast, CSV, formatação BRL/datas
│       ├── app.js         Roteador por hash (#/pagina), menu lateral filtrado por permissão, login
│       ├── cupom.js       HTML do comprovante (80 mm) e impressão
│       ├── planilha.js    Leitura de CSV e Excel .xlsx no navegador (sem bibliotecas)
│       ├── nfe.js         Leitura do XML da NF-e no navegador e custo real de cada item
│       ├── nfce-ui.js     Emitir, consultar, cancelar e imprimir a NFC-e
│       └── pages/         dashboard, pdv, caixa, vendas, produtos, estoque, pessoas (clientes+fornecedores),
│                          financeiro, relatorios, fiscal (contador), usuarios, config, importar (planilha), entrada-xml (assistente da NF-e)
├── scripts/
│   └── painel-operador.js Cria um operador do painel (senha temporária mostrada uma vez)
├── test/api.test.js       Testes de integração da API
├── test/nfce.test.js      Testes da NFC-e com uma Focus NFe simulada
├── test/xml-fiscal.test.js, test/relatorio-fiscal.test.js   Guarda dos XMLs e relatório fiscal do contador
├── test/db.test.js        Testes do esquema e do banco por loja
├── test/saas.test.js      Testes do modo SaaS: isolamento por subdomínio, loja suspensa, token de outra loja
├── test/painel.test.js    Testes da API do painel do dono
└── data/                  (criada na execução) pdv.db + .jwt_secret. No SaaS: central.db + lojas/<id>/{pdv.db,backups/}
```

---

## 4. Módulos e funcionalidades

### 4.1 Painel
- Vendas do dia e do mês (quantidade, total, ticket médio).
- Lucro bruto do mês e margem.
- Gráfico de barras dos últimos 30 dias.
- Top 5 produtos do mês, formas de pagamento do mês e produtos com estoque baixo.
- Cards financeiros: a receber e a pagar vencidos, e os que vencem nos próximos 7 dias.
- O operador de caixa só acessa o painel se tiver o acesso extra; nesse caso vê apenas as próprias vendas, sem os dados gerenciais.

### 4.2 PDV (frente de caixa)
- Exige caixa aberto. Se estiver fechado, oferece o botão "Abrir caixa".
- Busca por **código de barras, código interno ou nome**, sem diferenciar acentos nem maiúsculas.
- Multiplicador de quantidade: `3*7891000315507`.
- Lista de sugestões navegável com as setas; Enter adiciona o item.
- Carrinho com quantidade editável, desconto por item e botão de remover.
- Produto vendido por unidade (UN) só aceita quantidade inteira; KG, L etc. aceitam fração.
- Desconto geral (em R$ ou %) e acréscimo. Desconto acima do limite do caixa pede a **senha de um gerente** na hora (ou o acesso extra "Dar desconto acima do limite").
- Cliente opcional, com busca e cadastro rápido.
- **Pagamento misto:** Dinheiro, Cartão de crédito, Cartão de débito, PIX e Crediário (1 a 12 parcelas). Só o dinheiro pode gerar troco.
- Ao finalizar, mostra o troco em destaque e o comprovante, com botão para imprimir.
- O carrinho fica salvo no `localStorage` (por usuário), então sobrevive a um F5.
- Atalhos: **F2** buscar · **F3** cliente · **F6** desconto · **F9** cancelar venda · **F10** finalizar. Na tela de pagamento, **Alt+1 a 5** escolhe a forma de pagamento.

### 4.2.1 NFC-e (nota fiscal de consumidor eletrônica)
- **Emissor:** Focus NFe (API v2). Certificado A1, CSC e regime tributário (MEI, CRT 4) ficam cadastrados no painel da Focus; o sistema envia só os dados de cada nota, autenticando com o token da empresa (HTTP Basic, token como usuário).
- **Quando:** por escolha do operador. Ao concluir a venda aparece **Emitir NFC-e (F4)**; também dá para emitir depois em Vendas. Pede CPF/CNPJ na nota (opcional; vem preenchido com o do cliente da venda).
- **Montagem** (`src/fiscal.js`):
  - Itens com NCM (obrigatório; sem NCM a emissão é bloqueada e lista os produtos), CSOSN, CFOP, origem e EAN (ou "SEM GTIN"). Campos vazios no produto usam os padrões da configuração; CSOSN 500 usa CFOP 5405.
  - Desconto do item + rateio do desconto geral em `valor_desconto`; acréscimo rateado em `valor_outras_despesas`. A diferença de arredondamento vai para o maior item.
  - Pagamentos: Dinheiro 01, Crédito 03, Débito 04, Crediário 05 (crédito loja), PIX 17. O dinheiro vai pelo valor líquido (pago − troco), então a soma dos pagamentos é igual ao total da nota.
  - `data_emissao` com o fuso do computador (Rondônia: −04:00). Em homologação, a descrição do 1º item é a exigida pela SEFAZ ("NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL").
- **Situações** (tabela `nfce`, uma linha por tentativa, referência única `pdv-CNPJ-venda-tentativa`): autorizado, erro_autorizacao (rejeitada pela SEFAZ), erro (recusada pela Focus antes da SEFAZ, ex.: token inválido), sem_resposta (caiu a conexão), cancelado.
- **Sem resposta:** a nota pode ter sido autorizada. O sistema bloqueia nova emissão até o usuário clicar em **Consultar na SEFAZ**, que atualiza a situação pela referência (evita nota em duplicidade).
- **Cancelamento:** justificativa de 15 a 255 caracteres, até 30 minutos após a emissão (regra da SEFAZ), com a permissão vendas.cancelar (ou liberação do gerente). Venda com NFC-e autorizada só pode ser cancelada depois de cancelar a NFC-e.
- **DANFE NFC-e:** o servidor baixa o HTML do DANFE da Focus (com QR Code) e o navegador imprime.
- O operador de caixa emite NFC-e só das próprias vendas.
- **Contingência offline:** é feita pela Focus NFe quando habilitada no painel dela; a nota volta marcada como emitida em contingência.

### 4.3 Caixa
- Abertura com valor inicial (fundo de troco).
- **Sangria** (não pode passar do dinheiro em caixa) e **suprimento**.
- Resumo: vendas, canceladas, recebimentos por forma de pagamento, movimentações e **dinheiro esperado**.
- Dinheiro esperado = inicial + dinheiro recebido − troco + suprimentos − sangrias.
- Fechamento: informa o valor contado e o sistema grava o esperado e a diferença.
- Histórico de caixas com detalhes e impressão.

### 4.4 Vendas
- Filtros por número, período e status. Exporta CSV.
- Visualização do comprovante e reimpressão.
- **Cancelamento** (gerente ou admin) com motivo obrigatório: devolve o estoque e cancela as parcelas de crediário em aberto.
- Se alguma parcela já foi recebida, o cancelamento é bloqueado até que ela seja estornada.

### 4.5 Produtos e categorias
- Campos: código interno (gerado automaticamente se ficar vazio), código de barras, nome, categoria, unidade (UN, KG, G, L, ML, M, CX, PC), custo, preço de venda, estoque mínimo e ativo.
- Markup sobre o custo e preço de venda são calculados um a partir do outro no formulário.
- Campos fiscais: **NCM** (8 dígitos), **alíquota de imposto** própria (vazia = padrão da loja) e, para a NFC-e, **CSOSN**, **CFOP** e **origem** (vazios = padrão da configuração).
- **Prévia de imposto e lucro** enquanto cadastra: preço − custo − imposto estimado na venda = lucro líquido por unidade, com margem líquida e markup (em vermelho quando dá prejuízo).
- Estoque inicial no cadastro gera uma movimentação de entrada.
- Excluir um produto que já tem vendas apenas o **inativa**.
- Filtros: busca, categoria, ativos/inativos e estoque baixo. Exporta CSV.
- **Importação por planilha** (Excel `.xlsx` ou CSV com `;`, `,` ou tab, em UTF-8 ou Windows-1252), lida no navegador sem bibliotecas (`public/js/planilha.js`):
  - Reconhece os títulos das colunas por sinônimos, sem acento nem maiúsculas (ex.: "Descrição", "Grupo", "Unid.", "Qtd", "EAN").
  - Localiza o produto existente pelo código interno e, se não houver, pelo código de barras. Opção de atualizar ou ignorar os existentes.
  - Produto novo exige nome e preço de venda; sem código, o sistema gera. Célula vazia mantém o valor atual.
  - Estoque informado vira ENTRADA (produto novo) ou AJUSTE (existente), com motivo "Importação de planilha". Categorias novas são criadas.
  - Unidades por sinônimo (und, kilo, litro, peça…). Recusa código de barras em notação científica e códigos repetidos na planilha.
  - Primeiro faz uma **simulação** (nada é gravado) e mostra novos, atualizados, ignorados e erros por linha. Só depois importa as linhas válidas. Até 5.000 linhas por vez.
  - Botão "Baixar modelo (CSV)".

### 4.6 Estoque
- **Entrada por XML da NF-e** (botão em Estoque e em Produtos), revisando produto por produto:
  - O XML é lido no navegador (`public/js/nfe.js`): emitente, itens, impostos e duplicatas.
  - **Custo real do item** = produtos − desconto + frete + seguro + outras despesas + IPI + ICMS-ST (+ FCP-ST), dividido pela quantidade de entrada.
  - Cada item é **vinculado** a um produto (pelo vínculo já aprendido com aquele fornecedor, ou pelo código de barras), **cadastrado como novo** ou **ignorado**.
  - **Fator de conversão** (ex.: caixa com 12 → entra 12 UN); sugerido automaticamente quando a unidade tributável difere da comercial.
  - Em cada item o usuário ajusta descrição, categoria (criada se não existir), unidade de venda, markup ↔ preço de venda e alíquota, vendo a **prévia de imposto e lucro**.
  - Na revisão final: fornecedor (cadastrado automaticamente pelo CNPJ se for novo), resumo com margem líquida de cada item e opção de lançar as duplicatas em contas a pagar (ou uma conta única com vencimento escolhido).
  - Tudo em uma transação: entrada no estoque (motivo "NF-e número/série"), custo e preço atualizados, vínculo código do fornecedor → produto (com o fator) para as próximas notas, contas a pagar e registro da nota.
  - A mesma nota (chave de acesso) não pode ser importada duas vezes.
- **Entrada:** quantidade, custo unitário, fornecedor, opção de atualizar o custo do produto e opção de **gerar conta a pagar** (vencimento padrão de 30 dias).
- **Saída:** perda, avaria ou uso interno.
- **Ajuste:** o valor informado passa a ser o novo saldo (inventário).
- Histórico de todas as movimentações (ENTRADA, SAÍDA, AJUSTE, VENDA, CANCELAMENTO) com o saldo após cada uma.

### 4.7 Clientes e fornecedores
- Cliente: nome, CPF/CNPJ, telefone, e-mail, endereço, **limite de crédito** e observação. A lista mostra o saldo devedor e há histórico de compras e de crediário.
- Fornecedor: nome, CNPJ, contato, telefone, e-mail e endereço.

### 4.8 Financeiro
- Contas a **receber** e a **pagar**: descrição, categoria, valor, vencimento, cliente/fornecedor e observação.
- **Parcelamento** mensal automático; a última parcela absorve o arredondamento.
- Baixa com valor pago (permite juros ou desconto), data e forma de pagamento.
- Estorno de baixa e cancelamento de conta.
- Cards de resumo: em aberto, vencido, vence hoje e próximos 7 dias.
- O crediário do PDV gera automaticamente as contas a receber.

### 4.9 Relatórios (todos exportam CSV e imprimem)
1. Vendas por período, agrupadas por dia ou mês: faturamento, descontos, custo, lucro, margem e ticket médio, mais o total de canceladas.
2. Produtos mais vendidos, com quantidade, faturamento, lucro e margem.
3. Vendas por categoria.
4. Formas de pagamento.
5. Vendas por operador.
6. Posição de estoque, com valor a preço de custo e de venda e itens abaixo do mínimo.
7. Fluxo de caixa (só para quem tem acesso ao financeiro):
   - Entradas = vendas que não foram no crediário, já descontado o troco, mais os recebimentos.
   - Saídas = pagamentos.
   - Mostra também o saldo acumulado.

### 4.9.1 Fiscal (contador), versão 2.1
- **Tela** `public/js/pages/fiscal.js` (rota `#/fiscal`, menu Gestão, permissão `relatorios`). Período padrão = mês anterior completo. Cartões: Autorizadas, Canceladas, Pendentes, Vendas sem nota, Notas de compra (e Denegadas só se houver). Abas: Vendas (NFC-e, com filtro por situação), Vendas sem nota e Notas de compra. Botões: Exportar planilha (CSV) e Baixar pacote do contador (.zip).
- **Regras:** só NFC-e de produção; Autorizada/Cancelada/Denegada = toda tentativa com esse status; Pendente = só a última tentativa da venda; vendas sem nota = concluídas sem NFC-e autorizada e sem tentativa pendente. Período `AAAA-MM-DD` inclusivo, máximo de 366 dias.
- **XMLs:** guardados em `xml_fiscal` na emissão, consulta e cancelamento da NFC-e (tempo limite de 8 s, falha só vai para o log) e na importação da NF-e de compra (até 1 MB, precisa conter `Id="NFe<chave>"`). Quando faltam, o aviso amarelo mostra **Buscar na Focus** (só com a NFC-e ligada): até 25 notas por chamada, 4 downloads simultâneos, nota que falhou é pulada por 10 minutos (`nfce.xml_falhou_em`); a tela repete a chamada enquanto houver progresso. Notas de compra importadas antes da 2.1 ficam sem XML.
- **CSV:** separador `;`, vírgula decimal, BOM UTF-8, `\r\n`. **Zip** (`fflate`): `notas-<ini>-a-<fim>.csv`, `nfce/autorizadas|canceladas|denegadas/<chave>-nfce.xml`, `nfce/canceladas/<chave>-cancelamento.xml`, `nfe-compras/<chave>-nfe.xml` e `LEIA-ME.txt`. Código em `src/relatorio-fiscal.js`.

### 4.10 Usuários e configurações
- Cadastro de usuários com perfil, ativação e troca de senha.
- Um usuário não pode excluir a si mesmo nem remover o próprio acesso de administrador.
- Excluir um usuário que já tem movimentações apenas o inativa.
- Qualquer usuário pode trocar a própria senha.
- Configurações:
  - Dados da empresa (saem no comprovante) e mensagem de rodapé.
  - **Desconto máximo do operador de caixa (%)**.
  - **Permitir estoque negativo**.
  - **NFC-e**: ligar/desligar, ambiente (homologação ou produção, com confirmação ao ir para produção), tokens da Focus NFe (nunca voltam para o navegador; campo vazio mantém o atual) e CSOSN, CFOP e origem padrão. Lista do que precisa estar pronto antes (credenciamento na SEFAZ-RO, CSC, certificado A1 na Focus).
  - **Imposto sobre vendas (%)**: alíquota média do regime (ex.: Simples Nacional), usada na prévia de lucro. **Markup padrão (%)** para sugerir preço de produtos novos.
  - **Backup**:
    - **Automático diário** (`src/backup.js`): 15 s após iniciar e a cada 30 min, verifica se já existe a cópia de hoje; se não, grava `pdv-AAAA-MM-DD.db` na pasta configurada (padrão `data/backups`). Grava em arquivo temporário e renomeia, então uma pasta sincronizada (OneDrive, Google Drive) nunca recebe arquivo pela metade.
    - Guarda as últimas N cópias (padrão 30) e apaga as mais antigas. Outros arquivos da pasta não são tocados.
    - Tela mostra último backup, erro (se houver), pasta e lista de cópias, com botões "Fazer backup agora" e "Baixar uma cópia", e instruções de restauração.
    - Só o admin vê e altera as opções de backup; elas não aparecem no `GET /config` para os outros perfis.

---

## 5. Perfis e permissões

| Permissão | Caixa | Gerente | Admin |
|---|:-:|:-:|:-:|
| pdv, caixa (o PDV também busca clientes e faz cadastro rápido) | ✔ | ✔ | ✔ |
| dashboard, vendas, vendas.todos, vendas.cancelar, desconto.acima_limite, produtos, produtos.editar, estoque, clientes, clientes.editar, fornecedores, financeiro, relatorios | extra ou liberação | ✔ | ✔ |
| usuarios, config, backup | | | ✔ |

A permissão é verificada **no servidor** (`exigir('perm')`) e o menu do frontend segue as mesmas regras.

**Acessos extras (por usuário):** em Usuários, o admin marca para cada operador de caixa os módulos que ele pode usar (coluna `usuarios.permissoes_extras`, JSON). Algumas permissões trazem as que a tela precisa: estoque → produtos e fornecedores; financeiro → clientes e fornecedores; produtos.editar → produtos; clientes.editar → clientes; vendas.todos/vendas.cancelar → vendas.

**Liberação pelo gerente (na hora):** módulos sem acesso aparecem no menu com cadeado. Ao abrir um deles, ou ao tentar uma ação sem permissão (ex.: cancelar venda, salvar produto, desconto acima do limite), o servidor responde 403 com `{permissao, liberavel: true}` e o sistema pede login e senha de um gerente ou administrador (`POST /auth/liberar`). A liberação:
- é um token assinado separado do login, válido por 10 minutos e só para aquele usuário;
- vale para consultas (GET) enquanto o usuário estiver naquela tela, e para **uma única gravação**, consumida só se a operação der certo;
- é apagada ao trocar de tela;
- fica registrada na tabela `liberacoes` (quem pediu, quem liberou, o quê e quando), exibida em Usuários.
O próprio usuário não pode se liberar, e usuários, configurações e backup nunca são liberáveis.

---

## 6. Banco de dados (SQLite)

| Tabela | Campos principais |
|---|---|
| `usuarios` | id, nome, login (único), senha_hash, perfil (admin/gerente/caixa), ativo, criado_em |
| `config` | chave, valor |
| `categorias` | id, nome (único) |
| `produtos` | id, codigo (único), codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo |
| `clientes` | id, nome, cpf_cnpj, telefone, email, endereco, limite_credito, observacao |
| `fornecedores` | id, nome, cnpj, contato, telefone, email, endereco |
| `estoque_mov` | id, produto_id, tipo (ENTRADA/SAIDA/AJUSTE/VENDA/CANCELAMENTO), quantidade (±), saldo_apos, custo_unit, motivo, fornecedor_id, venda_id, usuario_id, data |
| `caixas` | id, usuario_id, abertura, fechamento, valor_inicial, valor_informado, valor_esperado, diferenca, status (ABERTO/FECHADO), observacao |
| `caixa_mov` | id, caixa_id, tipo (SANGRIA/SUPRIMENTO), valor, motivo, usuario_id, data |
| `vendas` | id, caixa_id, usuario_id, cliente_id, data, subtotal, desconto, acrescimo, total, valor_pago, troco, status (CONCLUIDA/CANCELADA), cancelado_em, cancelado_por, motivo_cancelamento |
| `venda_itens` | id, venda_id, produto_id, descricao, quantidade, preco_unit, **custo_unit** (custo do momento da venda), desconto, total |
| `venda_pagamentos` | id, venda_id, forma (DINHEIRO/CREDITO/DEBITO/PIX/CREDIARIO), valor |
| `produto_fornecedor` | fornecedor_id, codigo_fornecedor, produto_id, fator (vínculo aprendido na entrada por XML) |
| `notas_entrada` | id, chave (única), numero, serie, emissao, fornecedor_id, valor_total, usuario_id, data |
| `liberacoes` | id, usuario_id, supervisor_id, permissao, data |
| `nfce` | id, venda_id, ref (única), ambiente, status, status_sefaz, mensagem, numero, serie, chave, qrcode_url, url_consulta, caminho_danfe, caminho_xml, caminho_xml_cancelamento, xml_falhou_em, contingencia, cpf_cnpj_destinatario, usuario_id, criada_em, atualizada_em, cancelada_em, justificativa_cancelamento |
| `xml_fiscal` | id, tipo (`nfce`/`nfce_cancelamento`/`nfe_entrada`), ref_id (id da `nfce` ou da `notas_entrada`), chave, xml, criado_em; único por (tipo, ref_id). A tabela `nfce` ganhou `xml_falhou_em` (última falha ao baixar o XML) |
| `contas` | id, tipo (PAGAR/RECEBER), descricao, categoria, valor, vencimento, data_pagamento, valor_pago, forma_pagamento, status (ABERTA/PAGA/CANCELADA), cliente_id, fornecedor_id, venda_id, observacao |

Configurações padrão: `empresa_nome`, `empresa_fantasia`, `empresa_cnpj`, `empresa_endereco`, `empresa_telefone`, `cupom_rodape`, `permitir_estoque_negativo` = `0`, `desconto_max_caixa` = `10`, `backup_auto` = `1`, `backup_pasta` = vazio (usa `data/backups`), `backup_manter` = `30`. Situação do backup: `backup_ultimo` e `backup_erro`.

Dados de demonstração (desligue com `SEED_DEMO=0`): 5 categorias, 12 produtos, 1 cliente e 1 fornecedor.

Usuário inicial: **admin / admin123**.

---

## 7. Regras de negócio, todas validadas no servidor

1. Só é possível vender com **caixa aberto** pelo próprio usuário (um caixa aberto por usuário).
2. O preço vem sempre do cadastro do produto; o cliente do navegador não define o preço.
3. A venda é gravada em uma **transação única**: itens, baixa de estoque, movimentações, pagamentos e contas do crediário.
4. O estoque é conferido por produto, somando as linhas repetidas, exceto quando "permitir estoque negativo" está ligado.
5. **Desconto do operador de caixa:** a soma dos descontos de item e geral, em relação ao valor bruto, não pode passar de `desconto_max_caixa`%.
6. O total pago precisa ser maior ou igual ao total da venda, e o **troco não pode passar do valor pago em dinheiro**.
7. **Crediário:** exige cliente, e saldo devedor + valor da venda precisa ser menor ou igual ao limite de crédito. Gera N parcelas mensais.
8. O cancelamento devolve o estoque e cancela as parcelas em aberto. É bloqueado se houver parcela já recebida.
9. A sangria não pode ser maior que o dinheiro esperado em caixa.
10. Valores em R$ são arredondados para 2 casas (`r2`).

---

## 8. API (prefixo `/api`, autenticação `Authorization: Bearer <token>`)

| Método e rota | Permissão | Descrição |
|---|---|---|
| `GET /saude` | pública | `{ok, versao, hora}` para monitoramento. No SaaS, só responde no host de uma loja ativa |
| `GET /loja` | pública | Dados públicos da loja do endereço (nome para a tela de login) |
| `POST /auth/login` | pública | `{login, senha}` → `{token, usuario, permissoes, modulos}`. Bloqueia por 5 min após 5 erros. |
| `POST /auth/liberar` | logado | `{login, senha, permissao}` de um gerente → `{token, supervisor, expira_em}`. O token vai no cabeçalho `X-Liberacao` |
| `GET /liberacoes` | usuarios | Últimas 100 liberações |
| `POST /nfe/analisar` | estoque | `{chave, cnpj, itens:[{cProd, cEAN, cEANTrib}]}` → nota já importada?, fornecedor e produto sugerido de cada item |
| `POST /nfe/importar` | estoque (+ produtos.editar para itens novos) | Nota, fornecedor, itens (`acao` novo/vincular/ignorar, fator, custo_total, preço, alíquota) e contas |
| `GET /nfe` | estoque | Notas importadas |
| `GET /auth/me` · `POST /auth/senha` | logado | Dados do usuário / trocar senha `{atual, nova}` |
| `GET /config` · `PUT /config` | logado / config | Configurações |
| `GET /backup` | backup | Download do banco |
| `GET /backup/status` · `POST /backup/agora` | backup | Situação e lista de cópias · faz o backup do dia agora |
| `GET/POST/PUT/DELETE /usuarios[/:id]` | usuarios | CRUD |
| `GET/POST/PUT/DELETE /categorias[/:id]` | produtos / produtos.editar | CRUD |
| `GET /produtos?q&categoria_id&ativo&estoque_baixo` | produtos | Lista |
| `POST /produtos/importar` | produtos.editar | `{produtos:[{linha, codigo, codigo_barras, nome, categoria, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo}], atualizar, simular}` → `{criados, atualizados, ignorados, erros, categorias_novas, linhas:[{linha, acao, erro}]}` |
| `GET /produtos/busca?termo=` | pdv | Busca do PDV: código exato primeiro, depois nome |
| `GET/POST/PUT/DELETE /produtos[/:id]` | produtos / produtos.editar | CRUD |
| `GET/POST/PUT/DELETE /clientes[/:id]?q` | clientes / clientes.editar | CRUD + `saldo_devedor` |
| `GET/POST/PUT/DELETE /fornecedores[/:id]?q` | fornecedores | CRUD |
| `GET /estoque/movimentos?produto_id&tipo&ini&fim` | estoque | Histórico |
| `POST /estoque/movimento` | estoque | `{produto_id, tipo, quantidade, custo_unit, fornecedor_id, atualizar_custo, gerar_conta, vencimento, motivo}` |
| `GET /caixa/atual` | caixa | Caixa aberto com resumo, ou `null` |
| `POST /caixa/abrir` · `/caixa/movimento` · `/caixa/fechar` | caixa | `{valor_inicial}` · `{tipo, valor, motivo}` · `{valor_informado, observacao}` |
| `GET /caixas?ini&fim` · `GET /caixas/:id` | caixa | Histórico e detalhe |
| `POST /vendas` | pdv | `{cliente_id, desconto, acrescimo, itens:[{produto_id, quantidade, desconto}], pagamentos:[{forma, valor, parcelas}]}` |
| `GET /vendas?ini&fim&status&id&cliente_id&usuario_id` · `GET /vendas/:id` | vendas | Lista e detalhe (o caixa vê só as próprias) |
| `POST /vendas/:id/cancelar` | vendas.cancelar | `{motivo}` |
| `GET /contas?tipo&status(ABERTA/PAGA/CANCELADA/VENCIDA)&ini&fim&q&cliente_id&fornecedor_id` | financeiro | Lista |
| `GET /contas/resumo` | financeiro | Totais |
| `POST /contas` (com `parcelas`) · `PUT /contas/:id` | financeiro | Criar e editar (só em aberto) |
| `POST /contas/:id/baixar` · `/estornar` · `/cancelar` | financeiro | `{valor_pago, data_pagamento, forma_pagamento}` |
| `POST /vendas/:id/nfce` | pdv ou vendas | `{cpf_cnpj, nome}` → situação da NFC-e (só as próprias vendas, salvo vendas.todos) |
| `POST /vendas/:id/nfce/consultar` | pdv ou vendas | Atualiza a situação pela Focus NFe |
| `POST /vendas/:id/nfce/cancelar` | vendas.cancelar | `{justificativa}` |
| `GET /vendas/:id/nfce/danfe` | pdv ou vendas | HTML do DANFE NFC-e |
| `GET /dashboard` | dashboard | Indicadores |
| `GET /relatorios/vendas?ini&fim&agrupar=dia\|mes` | relatorios | |
| `GET /relatorios/produtos` · `/categorias` · `/pagamentos` · `/operadores` · `/estoque` | relatorios | |
| `GET /relatorios/fluxo` | financeiro | |
| `GET /fiscal/notas?ini&fim` | relatorios | `{ini, fim, resumo, vendas, sem_nota, entradas, xml_faltando}` (400 "Período inválido" / "Período máximo de 1 ano") |
| `GET /fiscal/notas.csv?ini&fim` | relatorios | Planilha do período (download) |
| `GET /fiscal/exportar.zip?ini&fim` | relatorios | Pacote do contador: planilha, XMLs e LEIA-ME (download) |
| `POST /fiscal/xml/buscar` | relatorios | `{ini, fim}` → `{baixados, falhas, restantes}`; baixa da Focus os XMLs que faltam (400 se a NFC-e não está configurada) |

**API do painel do dono (somente SaaS, host `painel.<domínio>`, prefixo `/api/painel`, token com `aud: 'painel'`):**

| Método e rota | Descrição |
|---|---|
| `POST /login` | `{email, senha}` → token do operador. Limite de tentativas |
| `GET /me` | Dados do operador |
| `POST /senha` | Trocar a senha `{atual, nova}`. Obrigatória no primeiro acesso: até lá só `/me` e `/senha` funcionam |
| `GET /lojas` | Lista de lojas com o endereço de cada uma |
| `POST /lojas` | Cria a loja: `{nome, fantasia, cnpj, apelido, admin_nome, admin_login}` → loja e senha temporária do administrador |
| `POST /lojas/:id/suspender` · `/reativar` | Muda a situação da loja |
| `GET /lojas/:id/admins` | Administradores da loja |
| `POST /lojas/:id/nova-senha-admin` | Gera nova senha temporária do administrador (troca obrigatória) |
| `GET /lojas/:id/backup` | Baixa uma cópia do banco da loja |

Os erros sempre voltam como `{ "erro": "mensagem" }`, com status 400, 401, 403, 404 ou 429.

---

## 9. Segurança implementada
- Senhas com bcrypt e JWT assinado com segredo aleatório salvo em `data/.jwt_secret` (ou na variável `JWT_SECRET`).
- Todas as consultas SQL usam parâmetros; os nomes de tabela e coluna vêm de listas fixas.
- Escape de HTML em toda saída do frontend (`esc()`).
- Limite de tentativas de login.
- Cabeçalhos `nosniff`, `X-Frame-Options` e `Referrer-Policy`.
- O usuário é revalidado a cada requisição; um usuário inativado perde o acesso imediatamente.
- **Publicação:** HTTPS pelo **Cloudflare Tunnel** com o sistema no PC da loja, sem abrir portas no roteador (ver `PUBLICAR-ONLINE.md`). `trust proxy` = loopback: o IP real do cliente vem do `X-Forwarded-For` só quando a conexão chega do próprio computador (o cloudflared).
- **Senha padrão:** o admin criado com `admin123` (e bancos antigos que ainda a usam) fica com `trocar_senha = 1`. Até trocar, a API só aceita `GET /auth/me`, `POST /auth/senha` e `GET /config` (403 `{trocar_senha: true}`), e a tela de troca aparece no lugar do sistema. A nova senha precisa ter 8 caracteres ou mais, ser diferente da atual e não estar na lista de senhas óbvias.
- **Cabeçalhos:** Content-Security-Policy (código só do próprio sistema; imagens e estilos https liberados para o DANFE), Permissions-Policy, X-Frame-Options, nosniff, Referrer-Policy e **HSTS** quando a requisição chega por HTTPS.
- **Monitoramento:** `GET /api/saude` (pública) → `{ok, versao, hora}`.
- **SaaS, isolamento entre lojas:** cada loja tem banco próprio e é escolhida pelo subdomínio. O token de login leva o campo `loja` e só vale no host da própria loja; token de outra loja (ou sem `loja`) é recusado. Loja suspensa ou inexistente não abre.
- **SaaS, painel do dono:** o token do painel tem `aud: 'painel'` e não serve nas lojas (nem o contrário); o host do painel nunca usa banco de loja e serve só o CSS e o `core.js` da loja. Operador novo ou com senha redefinida precisa trocar a senha antes de qualquer outra coisa.
- **SaaS, backup:** a pasta de backup não é configurável (rejeitada com "gerenciada pelo provedor"); cada loja é copiada para `lojas/<id>/backups`. As opções `backup_*` não aparecem em `GET /config`.

---

## 10. Como instalar e rodar

**Windows (mais fácil):**
1. Instale o Node.js **LTS (22 ou mais novo)** em https://nodejs.org/pt.
2. Extraia o `pdv-web.zip`; use "Extrair tudo", não rode de dentro do zip.
3. Dê dois cliques em **`iniciar.bat`**.
   - Na primeira vez ele instala o sistema.
   - Se aparecer "O Windows protegeu o computador", clique em Mais informações e depois em Executar assim mesmo.
   - No aviso do Firewall, clique em Permitir acesso.
4. O navegador abre em `http://localhost:3000`. Entre com **admin / admin123** e troque a senha.
5. **Não feche a janela preta** enquanto estiver usando o sistema.

**Outros computadores ou celulares da mesma rede:** acesse `http://IP-DO-COMPUTADOR:3000`, por exemplo `http://192.168.0.10:3000`.

**Terminal (qualquer sistema operacional):**
```bash
npm install
```
```bash
npm start
```

**Docker:**
```bash
docker build -t pdv-web .
```
```bash
docker run -d --name pdv -p 3000:3000 -v pdv-dados:/app/data pdv-web
```

**Variáveis de ambiente:**
- `PORT` (padrão 3000) e `HOST` (padrão 0.0.0.0).
- `DATA_DIR` (padrão ./data).
- `TRUST_PROXY` (padrão `loopback`): quem é proxy confiável para o `X-Forwarded-For`. Aceita `loopback`, um número ou uma lista de CIDRs. Atrás do Docker ou de outro proxy, defina-o para que o IP real do cliente seja usado no bloqueio de tentativas de login.
- `JWT_SECRET`.
- `SEED_DEMO` (0 para começar sem dados de demonstração).
- `DEMO_APELIDO` (opcional, só no SaaS): apelido da loja de demonstração (ex.: `demo`), recriada todo dia às 4h de America/Sao_Paulo. `DEMO_WHATSAPP` (opcional): só dígitos com DDI, usada no link da faixa da demo. Rotas sensíveis respondem 403 na demo e o domínio raiz e `www.` redirecionam para ela.
- `MODO` (`local` por padrão; `saas` liga o modo de várias lojas). No SaaS, `SAAS_DOMINIO` (ex.: `seudominio.com.br`) é obrigatória e `LOJAS_ABERTAS` (padrão 50) limita os bancos abertos ao mesmo tempo.

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` / `HOST` | 3000 / 0.0.0.0 | Porta e interface |
| `DATA_DIR` | ./data | Pasta de dados |
| `TRUST_PROXY` | loopback | Proxy confiável (`loopback`, número ou CIDRs); atrás do Docker/outro proxy, ajuste para o IP real valer no bloqueio de login |
| `JWT_SECRET` | gerado | Segredo dos tokens |
| `SEED_DEMO` | 1 | 0 = sem dados de demonstração |
| `MODO` | local | `saas` = várias lojas por subdomínio |
| `SAAS_DOMINIO` | (obrigatória no SaaS) | Domínio base das lojas |
| `LOJAS_ABERTAS` | 50 | Bancos de loja abertos ao mesmo tempo |
| `DEMO_APELIDO` | (vazia) | Apelido da loja de demonstração (SaaS) |
| `DEMO_WHATSAPP` | (vazia) | WhatsApp da faixa da demo (dígitos com DDI) |

**Hospedagem em VPS:** `docker-compose.yml` (pdv + cloudflared, `TRUST_PROXY=172.16.0.0/12`, sem portas publicadas) e `HOSPEDAR-VPS.md`; atualização com `bash publicar/atualizar-vps.sh`.

**Modo SaaS (resumo; passo a passo no README):** DNS curinga `*.seudominio.com.br` no Cloudflare; `MODO=saas SAAS_DOMINIO=seudominio.com.br npm start`; `npm run painel:operador -- --email ... --nome "..."`; criar lojas em `painel.<domínio>`. Teste local: `SAAS_DOMINIO=localhost` e `http://painel.localhost:3000`.

**Problemas comuns:**
- *"localhost não abre":* o sistema precisa estar rodando no seu computador, com a janela do iniciar.bat aberta.
- *Erro no `npm install`:* o Node.js instalado é anterior ao 22. Atualize e rode de novo.
- *Porta ocupada:* feche a outra janela do sistema ou rode com outra porta (`PORT=3001`).

---

## 11. Testes realizados
- `npm test`: **76 de 76 passando** (a 2.1 acrescentou `test/xml-fiscal.test.js` e `test/relatorio-fiscal.test.js`). Os testes novos da 2.0 estão em `test/db.test.js` (banco por loja), `test/saas.test.js` (isolamento por subdomínio, loja suspensa, token de outra loja, backup do provedor) e `test/painel.test.js` (login e troca de senha do operador, criar/suspender/reativar loja, nova senha do admin, backup). Os testes de `api.test.js` e `nfce.test.js` cobrem:
  - Login e rotas protegidas, troca obrigatória da senha padrão, rota de saúde, CSP e HSTS atrás de proxy HTTPS.
  - Venda com troco, sangria, suprimento, cancelamento e fechamento com diferença.
  - Limite e parcelas do crediário, e bloqueio de cancelamento com parcela recebida.
  - Permissões do operador de caixa e limite de desconto.
  - Estoque, financeiro com parcelamento e todos os relatórios.
  - Importação por planilha: simulação sem gravar, criação, atualização parcial, ajuste de estoque, categorias novas e erros por linha.
  - Backup: pasta inválida, cópia válida do SQLite, limite de cópias e bloqueio para quem não é admin.
  - Permissões do caixa, acessos extras e liberação pelo gerente (senha errada, autoliberação, uso único, token que não serve de login, histórico).
  - Entrada por XML: análise, vínculo pelo EAN e pelo código do fornecedor, fator, produto novo com NCM e alíquota, contas, erro que desfaz tudo e nota repetida.
  - NCM e alíquota por produto; configuração de imposto e markup.
  - NFC-e (`test/nfce.test.js`, com uma Focus NFe simulada que confere se pagamentos = total): token que não vaza, bloqueio sem NCM, montagem (CSOSN/CFOP, EAN, PIX, troco, CPF, rateio de desconto e acréscimo, fuso), nota repetida, filtro em Vendas, DANFE, cancelamento, rejeição, token errado, queda de conexão seguida de consulta, NFC-e desligada e operador emitindo só as próprias vendas.
- Testes no navegador:
  - Fluxo completo de venda no PDV.
  - Todas as telas sem erros de JavaScript.
  - Layout no celular sem rolagem horizontal.
- Instalação testada do zero a partir do zip.

---

## 12. Próximos passos sugeridos (ainda não feitos)
- [x] **NFC-e** pela Focus NFe (versão 1.3). Pendente: teste em homologação com a conta real da loja e passagem para produção.
- [ ] NF-e (modelo 55) para vendas a empresas; inutilização de numeração pelo sistema; envio do XML e do DANFE por e-mail ao cliente.
- [x] Publicação online com HTTPS (Cloudflare Tunnel, versão 1.4) e backup automático (versão 1.1).
- [ ] Integração com TEF/maquininha e PIX com QR Code dinâmico.
- [ ] Balança e etiquetas de peso (EAN-13 com prefixo 2).
- [ ] Comandas/mesas (restaurante), orçamentos/pré-venda, devolução e troca parcial.
- [x] Base multiempresa (SaaS): uma loja por subdomínio com banco próprio e painel do dono (versão 2.0).
- [ ] **SaaS, próximas etapas:** backup fora do servidor; cobrança e planos; cadastro feito pela própria loja; envio de e-mail (recuperar senha, avisos); servidor de produção (mais de um processo, monitoramento); modo offline.
- [ ] Filiais de uma mesma empresa com estoque separado e transferência entre elas.
- [x] Importação de produtos por planilha (versão 1.1).
- [x] Backup automático diário (versão 1.1).
- [x] Entrada de estoque por XML da nota do fornecedor (versão 1.2).
- [ ] Impressão direta em impressora térmica ESC/POS e abertura de gaveta.
- [x] Permissões configuráveis por usuário e liberação pelo gerente, com registro (versão 1.2).
- [ ] Log de auditoria geral (alterações de preço, exclusões etc.).

---

## 13. Prompt para retomar com o Claude

Copie e cole na conversa, anexando este arquivo e o `pdv-web.zip`:

> Estou retomando o projeto **LVG Sistemas PDV** (Node.js 22 + Express + SQLite + SPA em JS puro). Em anexo estão o documento `PDV-WEB-CRIACAO.md`, com a especificação completa, e o `pdv-web.zip`, com o código-fonte da versão 1.0. Extraia o zip, rode `npm install` e `npm test` para confirmar que está tudo funcionando, e então implemente: **[descreva aqui o que deseja, por exemplo: emissão de NFC-e, módulo de comandas, publicar online…]**. Mantenha o padrão do projeto: regras validadas no servidor, permissões por perfil, telas em `public/js/pages/` e testes em `test/api.test.js`.

Se o zip tiver sido perdido, use: *"Recrie o sistema LVG Sistemas PDV seguindo exatamente a especificação do arquivo PDV-WEB-CRIACAO.md em anexo."*
