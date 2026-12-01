# Relatório fiscal para o contador: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guardar os XMLs fiscais no banco da loja e criar a tela "Fiscal (contador)", que lista NFC-e por situação, vendas sem nota e NF-e de compra, e exporta planilha CSV e pacote .zip com os XMLs.

**Architecture:** Nova tabela `xml_fiscal` no banco de cada loja. `src/fiscal.js` passa a baixar e guardar XMLs (melhor esforço, tempo limite curto) ao autorizar/cancelar, e ganha uma busca de faltantes. Um módulo novo `src/relatorio-fiscal.js` monta o relatório e o CSV, e `src/routes/fiscal.js` expõe as rotas. O zip usa `fflate`. A tela nova é `public/js/pages/fiscal.js`.

**Tech Stack:** Node 24 ESM, Express 5, better-sqlite3, node:test, fflate (nova dependência).

**Spec:** `docs/superpowers/specs/2026-12-01-relatorio-fiscal-contador-design.md`

## Global Constraints

- Só notas de **produção** (`nfce.ambiente = 'producao'`) entram no relatório.
- Situações: Autorizada = toda tentativa `autorizado`; Cancelada = toda tentativa `cancelado`; Denegada = toda tentativa `denegado`; Pendente = só a última tentativa de produção da venda, quando o status dela não é nenhum dos três.
- Vendas sem nota: `vendas.status = 'CONCLUIDA'` no período, sem nenhuma NFC-e de produção `autorizado`, e cuja última tentativa de produção (se houver) não é Pendente.
- Período: `ini` e `fim` no formato `AAAA-MM-DD`, ambos inclusivos, comparados com `substr(<data>,1,10)`. NFC-e por `nfce.criada_em`; vendas sem nota por `vendas.data`; NF-e de compra por `COALESCE(notas_entrada.emissao, substr(notas_entrada.data,1,10))`. `ini > fim` → 400 "Período inválido". Período maior que 366 dias → 400 "Período máximo de 1 ano".
- Download de XML na emissão/consulta/cancelamento: tempo limite **8000 ms** (env `FOCUS_XML_TIMEOUT_MS` sobrescreve, para testes), qualquer falha é engolida e vai só para `console.error`; a resposta ao usuário não muda.
- Busca de faltantes: até **25** notas por chamada, **4** downloads simultâneos; nota que falhou é pulada por **10 minutos** (`nfce.xml_falhou_em`).
- Todas as rotas novas exigem a permissão `relatorios`.
- XML de compra: máximo **1 MB** (1_048_576 caracteres) e precisa conter `Id="NFe<chave>"`; senão 400 "O XML enviado não corresponde à nota". Ausente → importa sem XML.
- CSV: separador `;`, vírgula decimal, BOM UTF-8, `\r\n`.
- Nomes no zip: `notas-<ini>-a-<fim>.csv`, `nfce/autorizadas/<chave>-nfce.xml`, `nfce/canceladas/<chave>-nfce.xml`, `nfce/canceladas/<chave>-cancelamento.xml`, `nfce/denegadas/<chave>-nfce.xml`, `nfe-compras/<chave>-nfe.xml`, `LEIA-ME.txt`. Nome do download: `contador-<ini>-a-<fim>.zip`.
- Versão `2.1.0` em `package.json` (e no `package-lock.json`); funciona igual em modo local e SaaS.
- Textos de interface em português, sem jargão técnico.

## Review Focus

1. **Falha ao baixar o XML na emissão** → a NFC-e continua autorizada e a resposta é a mesma; o XML fica faltante. Teste na Tarefa 1.
2. **Venda com NFC-e cancelada e depois reemitida** → duas linhas (Cancelada e Autorizada), venda fora de "sem nota". Teste na Tarefa 3.
3. **Notas de homologação** nunca aparecem no relatório nem no zip. Teste na Tarefa 3.
4. **Nota emitida às 23:59 do dia `fim`** entra no período. Teste na Tarefa 3.
5. **Período sem nenhuma nota** → relatório vazio e zip válido só com CSV (cabeçalho) e LEIA-ME. Teste na Tarefa 3.

---

### Task 1 (Tarefa 1): Guardar XMLs da NFC-e e buscar faltantes

**Files:**
- Create: `test/focus-simulada.js` (o servidor simulado da Focus, extraído de `test/nfce.test.js`)
- Modify: `test/nfce.test.js` (importar o simulador do arquivo novo; comportamento dos testes existentes não muda)
- Modify: `src/db.js` (tabela `xml_fiscal`, colunas `nfce.caminho_xml_cancelamento` e `nfce.xml_falhou_em`)
- Modify: `src/fiscal.js`
- Create: `test/xml-fiscal.test.js`

**Interfaces:**
- Produces (em `src/fiscal.js`):
  - `guardarXmlNfce(nfceId: number): Promise<void>` — baixa o que faltar (XML da nota se `autorizado`/`cancelado`/`denegado`; XML de cancelamento se `cancelado`) e grava em `xml_fiscal`. Nunca lança. Em falha grava `nfce.xml_falhou_em = agora()`; em sucesso total zera.
  - `buscarXmlsFaltantes({ ini, fim }): Promise<{ baixados: number, falhas: number, restantes: number }>` — para notas de produção do período sem XML (excluindo `xml_falhou_em` de menos de 10 min), primeiro consulta `GET /v2/nfce/<ref>` para preencher `caminho_xml` e `caminho_xml_cancelamento`, depois chama `guardarXmlNfce`. Processa no máximo 25, 4 em paralelo.
  - `xmlFaltando(ini, fim): { nota: number[], cancelamento: number[] }` — ids de `nfce` de produção do período sem o XML correspondente (usado pela Tarefa 3).
- Produces (em `src/db.js`): tabela `xml_fiscal (id, tipo CHECK IN ('nfce','nfce_cancelamento','nfe_entrada'), ref_id, chave, xml TEXT NOT NULL, criado_em, UNIQUE(tipo, ref_id))`.
- Produces (em `test/focus-simulada.js`): `iniciarFocus(): Promise<{ url, notas: Map, simul, TOKEN, fechar() }>`; `simul.xmlFalha` (boolean) faz `/arquivos/*` responder 500; o `DELETE` devolve `caminho_xml_cancelamento: '/arquivos/<numero>-can.xml'` e grava esse caminho na nota (o `GET` passa a devolvê-lo); `/arquivos/<x>.xml` responde `<?xml version="1.0"?><nfeProc><x>${x}</x></nfeProc>` (sem exigir autenticação).

- [ ] **Step 1: Extrair o simulador** para `test/focus-simulada.js` e fazer `test/nfce.test.js` usá-lo. Rodar `node --test test/nfce.test.js`: todos passam como antes.

- [ ] **Step 2: Escrever `test/xml-fiscal.test.js`** (configura NFC-e em **produção** com `FOCUS_URL_PRODUCAO` = simulador e `nfce_token_producao` = `TOKEN`; `FOCUS_XML_TIMEOUT_MS='2000'`):
  - `emitir guarda o XML da nota`: após emitir, `SELECT xml FROM xml_fiscal WHERE tipo='nfce' AND ref_id=<nfce.id>` contém `<x>101</x>`.
  - `cancelar guarda o XML do cancelamento`: após cancelar, existe linha `nfce_cancelamento` com `-can`, e `nfce.caminho_xml_cancelamento` preenchido.
  - `falha no download não afeta a emissão`: com `simul.xmlFalha = true`, a emissão responde 201 com `status: 'autorizado'`; não há linha em `xml_fiscal`; `xml_falhou_em` não é nulo.
  - `buscar faltantes completa e respeita a pausa de 10 min`: com a nota acima, `buscarXmlsFaltantes` logo em seguida (falhou há < 10 min) → `{ baixados: 0, restantes: 0 }`; depois de `UPDATE nfce SET xml_falhou_em = '2000-01-01 00:00:00'` e `simul.xmlFalha = false` → `{ baixados: 1, falhas: 0, restantes: 0 }`.
  - `buscar obtém o caminho do cancelamento pela consulta`: nota cancelada com `caminho_xml_cancelamento` apagado no banco e sem linha `nfce_cancelamento` → após a busca, a linha existe.
  - `mais de 25 faltantes`: com 27 notas faltando (crie direto no banco com refs conhecidas do simulador), a primeira chamada devolve `baixados: 25, restantes: 2`.

- [ ] **Step 3: Rodar** `node --test test/xml-fiscal.test.js` — FALHA (funções não existem).

- [ ] **Step 4: Implementar** em `src/db.js` (migração idempotente, no mesmo estilo dos `ALTER TABLE` existentes) e em `src/fiscal.js`. Chamar `await guardarXmlNfce(id)` ao fim de `emitirNfce` e `consultarNfce` quando o status for `autorizado`, e em `cancelarNfce` depois de gravar `caminho_xml_cancelamento` da resposta. Reaproveitar a lógica de URL de `danfeNfce` (caminho relativo → base do ambiente da nota) e o token por ambiente como em `consultarNfce` (extrair um helper `cfgDaNota(n)`).

- [ ] **Step 5: Rodar** `npm test` — todos passam.

- [ ] **Step 6: Commit** `feat: guarda XMLs da NFC-e no banco e busca os faltantes na Focus`.

### Task 2 (Tarefa 2): Guardar o XML da NF-e de compra

**Files:**
- Modify: `src/routes/compras.js` (rota `POST /nfe/importar`)
- Modify: `public/js/pages/entrada-xml.js` (guardar o texto lido em `arq.text()` e enviar como `xml` no `api.post('/nfe/importar', …)`)
- Modify: `test/api.test.js`

**Interfaces:**
- Consumes: tabela `xml_fiscal` (Tarefa 1).
- Produces: linha `xml_fiscal` com `tipo='nfe_entrada'`, `ref_id = notas_entrada.id`, `chave` = chave da nota.

- [ ] **Step 1: Testes em `test/api.test.js`** (junto ao teste de importação existente):
  - importar com `xml: '<nfeProc><infNFe Id="NFe' + chave + '"></infNFe></nfeProc>'` grava `xml_fiscal` `nfe_entrada` com esse texto e `ref_id = r.nota_id`.
  - `xml` com outra chave → 400 `/não corresponde à nota/` e nada é importado (estoque inalterado).
  - `xml` com mais de 1_048_576 caracteres → 400 `/não corresponde à nota|grande/`.
  - sem `xml` → importa normalmente e não há linha `nfe_entrada`.
- [ ] **Step 2:** Rodar `node --test test/api.test.js` — FALHA.
- [ ] **Step 3: Implementar.** Validar o XML antes da transação; inserir em `xml_fiscal` dentro da transação, logo após o `INSERT INTO notas_entrada`. No cliente, enviar o texto bruto do arquivo.
- [ ] **Step 4:** `npm test` — passa.
- [ ] **Step 5: Commit** `feat: guarda o XML da NF-e de compra ao importar`.

### Task 3 (Tarefa 3): Relatório, CSV e pacote .zip

**Files:**
- Create: `src/relatorio-fiscal.js`
- Modify: `src/routes/fiscal.js`
- Modify: `package.json`, `package-lock.json` (`npm install fflate`)
- Create: `test/relatorio-fiscal.test.js`

**Interfaces:**
- Consumes: `buscarXmlsFaltantes`, `xmlFaltando` (Tarefa 1); `xml_fiscal` com `nfe_entrada` (Tarefa 2).
- Produces (em `src/relatorio-fiscal.js`):
  - `relatorioFiscal(ini, fim)` → `{ ini, fim, resumo, vendas, sem_nota, entradas, xml_faltando }`
    - `resumo`: `{ autorizadas: {qtd, valor}, canceladas: {qtd, valor}, denegadas: {qtd, valor}, pendentes: {qtd, valor}, sem_nota: {qtd, valor}, entradas: {qtd, valor} }` (valor = soma, 2 casas).
    - `vendas[]`: `{ nfce_id, venda_id, data, numero, serie, chave, valor, situacao: 'Autorizada'|'Cancelada'|'Denegada'|'Pendente', status, mensagem, cancelada_em, justificativa, tem_xml: boolean }`, ordenado por `data, nfce_id`. `valor` = `vendas.total`.
    - `sem_nota[]`: `{ venda_id, data, valor, operador }`.
    - `entradas[]`: `{ id, numero, serie, chave, emissao, fornecedor, cnpj, valor, tem_xml }`.
    - `xml_faltando`: `xmlFaltando(...).nota.length + .cancelamento.length`.
  - `csvFiscal(rel): string` — colunas, nesta ordem: `Tipo; Situação; Número; Série; Chave; Data; Valor; Venda nº; Fornecedor; CNPJ fornecedor; Cancelada em; Justificativa; Mensagem; XML guardado`. Tipo: `NFC-e` (vendas), `Venda sem nota`, `NF-e compra`. `XML guardado`: `Sim`/`Não` (vazio para venda sem nota).
  - `zipFiscal(rel): Uint8Array` — com `fflate.zipSync`; conteúdo conforme Global Constraints. `LEIA-ME.txt` traz: período, data/hora da exportação, totais por situação, lista das pendentes (número/venda/status/mensagem), das vendas sem nota (venda/data/valor), dos XMLs que faltam (chave e qual arquivo) e das notas de compra sem XML.
- Produces (rotas, todas `exigir('relatorios')`):
  - `GET /fiscal/notas?ini&fim` → `relatorioFiscal`.
  - `GET /fiscal/notas.csv?ini&fim` → CSV, `Content-Disposition: attachment; filename="notas-<ini>-a-<fim>.csv"`.
  - `POST /fiscal/xml/buscar` `{ini, fim}` → `buscarXmlsFaltantes`. Se a NFC-e não estiver configurada, 400 com a mensagem já usada por `verificarConfig`.
  - `GET /fiscal/exportar.zip?ini&fim` → `application/zip`, `Content-Disposition: attachment; filename="contador-<ini>-a-<fim>.zip"`.

- [ ] **Step 1: Escrever `test/relatorio-fiscal.test.js`** (usa `test/focus-simulada.js`, NFC-e em produção). Cenário montado pela API e ajustes diretos no banco quando preciso:
  - venda A: autorizada; venda B: emitida, cancelada e reemitida (autorizada); venda C: última tentativa `sem_resposta` (use `simul.cair`); venda D: concluída sem tentativa; venda E: só nota cancelada; venda F: autorizada em **homologação** (troque o ambiente, emita, volte); nota de compra importada com XML; outra sem XML.
  - `relatorio classifica por situação`: `vendas` tem A(Autorizada), B(Cancelada), B(Autorizada), C(Pendente), E(Cancelada); nada de F; `sem_nota` = [D, E]; resumo bate com as listas.
  - `limites do período`: `UPDATE nfce SET criada_em = '<fim> 23:59:59'` numa nota → ela aparece com `fim`; não aparece com `fim` do dia anterior.
  - `período inválido`: `ini > fim` → 400 `/Período inválido/`; 400 dias → 400 `/1 ano/`.
  - `permissão`: usuário `caixa` → 403.
  - `csv`: começa com BOM, primeira linha é o cabeçalho exato acima, usa `;` e vírgula decimal, tem uma linha por item de `vendas` + `sem_nota` + `entradas`.
  - `zip`: com `fflate.unzipSync`, contém `notas-…csv`, `LEIA-ME.txt`, `nfce/autorizadas/<chaveA>-nfce.xml`, `nfce/canceladas/<chaveB1>-nfce.xml` e `-cancelamento.xml`, `nfe-compras/<chave>-nfe.xml`; nenhum arquivo da venda F; LEIA-ME cita a venda D e a nota de compra sem XML.
  - `período vazio`: zip válido com o CSV (só cabeçalho) e o LEIA-ME.
  - `buscar via rota`: apague uma linha `xml_fiscal` → `xml_faltando` = 1 → `POST /fiscal/xml/buscar` → `restantes: 0` e `xml_faltando` = 0.
- [ ] **Step 2:** `node --test test/relatorio-fiscal.test.js` — FALHA.
- [ ] **Step 3: `npm install fflate`** e implementar `src/relatorio-fiscal.js` + rotas. Validar período com `data()` de `src/util.js`.
- [ ] **Step 4:** `npm test` — passa.
- [ ] **Step 5: Commit** `feat: relatório fiscal com CSV e pacote zip para o contador`.

### Task 4 (Tarefa 4): Tela "Fiscal (contador)", versão e documentação

**Files:**
- Create: `public/js/pages/fiscal.js`
- Modify: `public/js/app.js` (menu: `{ rota: 'fiscal', titulo: 'Fiscal (contador)', icone: 'relatorios', perm: 'relatorios', grupo: 'Gestão' }` logo depois de Relatórios)
- Modify: `public/css/style.css` (só se precisar)
- Modify: `package.json`, `package-lock.json` (versão 2.1.0), `README.md`, `PDV-WEB-CRIACAO.md`

**Interfaces:**
- Consumes: rotas da Tarefa 3; helpers de `public/js/core.js` (`api`, `camposPeriodo`, `tabela`, `brl`, `dataBR`, `baixarArquivo`, `esc`, `qs`).

- [ ] **Step 1: Implementar a página:**
  - Período com padrão = mês anterior completo (primeiro e último dia).
  - Cartões: Autorizadas, Canceladas, Pendentes, Vendas sem nota, Notas de compra (qtd e valor); Denegadas só se `qtd > 0`.
  - Aviso amarelo quando `xml_faltando > 0`: "N XMLs ainda não estão guardados no sistema." + botão **Buscar na Focus** (só se a NFC-e estiver habilitada) que chama `POST /fiscal/xml/buscar` em laço enquanto `restantes > 0` e houver progresso, mostrando "Baixados X…", e recarrega no fim; se sobrarem falhas, diz "N não puderam ser baixados agora; tente mais tarde".
  - Abas: Vendas (NFC-e) com filtro por situação; Vendas sem nota; Notas de compra. Colunas da tabela iguais às do CSV que fazem sentido em tela; selo colorido por situação; "XML" com ✓/—.
  - Botões **Exportar planilha (CSV)** (`baixarArquivo('/fiscal/notas.csv?…')`) e **Baixar pacote do contador (.zip)** (`baixarArquivo('/fiscal/exportar.zip?…')`).
- [ ] **Step 2: Versão e docs.** `package.json` 2.1.0; README ganha seção "Relatório fiscal para o contador" (o que exporta, o que é cada situação, botão Buscar na Focus, notas de compra antigas sem XML); `PDV-WEB-CRIACAO.md` atualizado (versão, tabela `xml_fiscal`, rotas, tela).
- [ ] **Step 3:** `npm test` — passa.
- [ ] **Step 4: Conferir no navegador** (servidor de teste numa porta livre com `DATA_DIR` temporário e `SEED_DEMO=1`): a página abre sem erros no console, os cartões e as abas aparecem, CSV e zip baixam (verificar a resposta da rede 200 e o `content-type`), período inválido mostra a mensagem do servidor.
- [ ] **Step 5: Commit** `feat: tela Fiscal (contador) e versão 2.1.0`.
