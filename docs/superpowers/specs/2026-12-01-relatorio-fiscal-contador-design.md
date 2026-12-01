# Relatório fiscal para o contador: design

Data: 2026-12-01. Versão alvo: 2.1.0.

## Intenção

O cliente (dono da loja) precisa entregar ao contador, e através dele ao fisco, as informações das notas fiscais do período. Hoje o sistema emite NFC-e pela Focus NFe e importa NF-e de compra, mas não há uma tela que reúna essas notas por situação, nem como exportar os XMLs. O sistema também descarta o XML da nota de compra depois de importá-lo.

Sucesso: o dono escolhe um período (normalmente o mês anterior), vê quantas notas estão Autorizadas, Canceladas e Pendentes, e baixa **uma planilha e um zip com os XMLs**, prontos para mandar ao contador.

## Decisões do usuário

- Escopo: **NFC-e de venda + NF-e de compra (entrada)**. Emissão de NF-e de venda (modelo 55) fica para um projeto separado.
- Exportação: **planilha + XMLs**.
- Armazenamento: **guardar cada XML no banco de dados** assim que a nota muda de situação (abordagem A), para que os XMLs entrem no backup automático e não dependam da Focus.

## Abordagens consideradas

- **A) Guardar o XML no banco ao autorizar/cancelar/importar, com busca na Focus para os que faltarem (escolhida).** Entra no backup, exportação rápida, independe da Focus no momento da exportação. Custo: ~5–10 KB por nota no banco.
- B) Baixar tudo da Focus só na hora de exportar. Mais simples, mas lento, falha com a Focus fora do ar e deixa os XMLs fora do backup (a lei exige guarda de 5 anos).
- Descartadas: XMLs como arquivos soltos numa pasta (ficariam fora do backup); só links da Focus na planilha (não serve ao contador).

## Objetivos

1. Guardar o XML da NFC-e autorizada, o XML do evento de cancelamento e o XML da NF-e de compra no banco da loja.
2. Tela "Fiscal" com período, resumo por situação, lista de notas e exportação.
3. Exportar planilha CSV e pacote .zip (planilha + XMLs organizados por pasta).
4. Buscar na Focus os XMLs que faltam (notas emitidas antes desta versão ou cujo download falhou).

## Não objetivos

- Emitir NF-e de venda (modelo 55).
- Inutilização de numeração, SPED, Sintegra, livros fiscais, apuração de impostos.
- Enviar o pacote por e-mail ao contador.
- Recuperar XMLs de notas de compra importadas antes desta versão (o arquivo não foi guardado; essas aparecem só na planilha, marcadas "XML não guardado").
- Notas de homologação (teste): ficam fora do relatório.

## Anti-objetivos

- A emissão/cancelamento da NFC-e **nunca** pode falhar ou ficar lenta por causa do download do XML. O download é "melhor esforço": se falhar, a nota segue autorizada normalmente e o XML fica marcado como faltante.
- A exportação não pode depender da Focus estar no ar (usa o que está guardado).

## Situações (só ambiente de produção)

O relatório lista **notas, não vendas**: uma linha por tentativa de NFC-e que virou documento fiscal. *(Minha decisão, após a revisão: o sistema permite emitir de novo depois de cancelar, então uma venda pode ter uma nota cancelada e outra autorizada; as duas precisam ir ao contador.)*

| Situação no relatório | Quais tentativas entram |
|---|---|
| Autorizada | toda tentativa com status `autorizado` |
| Cancelada | toda tentativa com status `cancelado` |
| Denegada | toda tentativa com status `denegado` (só aparece se existir) |
| Pendente | só a **última** tentativa da venda, quando o status dela é `enviando`, `processando_autorizacao`, `sem_resposta`, `erro` ou outro não listado acima |

Tentativas antigas com `erro` que foram superadas por outra tentativa não aparecem (nunca viraram documento fiscal).

**Vendas sem nota**: vendas `CONCLUIDA` no período sem nenhuma NFC-e de produção `autorizado` e cuja última tentativa não está Pendente (inclui venda sem tentativa nenhuma e venda cuja única nota foi cancelada). Aparecem à parte, para o dono emitir ou justificar.

Datas do período (o `fim` inclui o dia inteiro; comparação por `substr(data,1,10)`):
- NFC-e: data da tentativa (`nfce.criada_em`), que é a data de emissão. A situação mostrada é a **atual, no momento da exportação**: uma nota de novembro cancelada em dezembro aparece como cancelada no relatório de novembro, com a data do cancelamento. O LEIA-ME registra a data/hora da exportação. *(Minha decisão: é o comportamento usual de sistemas de PDV; o contador reexporta o mês se precisar.)*
- Vendas sem nota: data da venda.
- NF-e de compra: data de emissão da nota (`notas_entrada.emissao`). *(Minha decisão: é a data que aparece no XML e no DANFE; o contador ajusta se escriturar pela entrada.)*

## Dados

Nova tabela (no banco de cada loja, criada na migração idempotente de `src/db.js`):

```sql
CREATE TABLE IF NOT EXISTS xml_fiscal (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('nfce','nfce_cancelamento','nfe_entrada')),
  ref_id INTEGER NOT NULL,      -- nfce.id ou notas_entrada.id
  chave TEXT,
  xml TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE (tipo, ref_id)
);
```

Tabela separada (e não coluna em `nfce`) para não pesar os `SELECT *` usados na emissão. Nova coluna `nfce.caminho_xml_cancelamento TEXT`.

## Captura dos XMLs

- **NFC-e autorizada:** depois de `emitirNfce` ou `consultarNfce` gravar status `autorizado`, baixar `caminho_xml` da Focus e gravar em `xml_fiscal` (tipo `nfce`). O download é aguardado, mas com **tempo limite curto de 8 s** (não os 40 s das outras chamadas), e qualquer falha é engolida: só vai para o log, a resposta ao usuário é a mesma de antes. *(Minha decisão: disparar em segundo plano arriscaria usar a conexão da loja depois que a requisição terminou, no modo SaaS.)*
- **Cancelamento:** `cancelarNfce` passa a gravar `caminho_xml_cancelamento` da resposta da Focus e baixa esse XML (tipo `nfce_cancelamento`), com o mesmo tempo curto e melhor esforço. Se a resposta não trouxer o caminho (ex.: `already_processed`), fica faltando e é resolvido pela busca abaixo.
- **Busca de faltantes:** para cada nota autorizada/cancelada sem XML, consulta `GET /v2/nfce/<ref>` na Focus para obter `caminho_xml_nota_fiscal` e, se cancelada, `caminho_xml_cancelamento` (atualizando as colunas), e então baixa os arquivos. Notas canceladas antes da 2.1.0 também são cobertas assim. O que a Focus não devolver fica como falha, listado no LEIA-ME; a busca não fica em laço infinito (a tela para quando só sobram falhas).
- **Nota cancelada leva os dois XMLs:** o da autorização (`<chave>-nfce.xml`) e o do evento de cancelamento (`<chave>-cancelamento.xml`).
- **NF-e de compra:** a tela de entrada por XML passa a enviar o texto bruto do XML junto com os dados lidos. O servidor confere que o texto contém a chave enviada (`Id="NFe<chave>"`, tamanho máximo 1 MB) e grava (tipo `nfe_entrada`, `ref_id` = id da `notas_entrada` recém-inserida) na mesma transação da importação, depois da checagem de duplicidade que já existe. Se o XML não vier (cliente antigo), a importação segue sem ele.
- Downloads da Focus usam o mesmo tempo limite das outras chamadas e a URL base do ambiente da nota.

## API (todas exigem permissão `relatorios`)

- `GET /api/fiscal/notas?ini=AAAA-MM-DD&fim=AAAA-MM-DD` → `{ resumo, vendas: [...], sem_nota: [...], entradas: [...], xml_faltando: n }`
  - `resumo`: quantidade e valor por situação, vendas sem nota, notas de compra.
  - cada linha de venda: venda_id, data, número, série, chave, valor, situação, status original, mensagem, data/justificativa de cancelamento, `tem_xml`.
  - cada linha de entrada: número, série, chave, emissão, fornecedor, CNPJ do fornecedor, valor, `tem_xml`.
  - `xml_faltando`: notas autorizadas/canceladas do período sem XML guardado (inclui XML de cancelamento faltante).
- `POST /api/fiscal/xml/buscar` com `{ini, fim}` → busca na Focus **até 25** XMLs faltantes do período por chamada, 4 de cada vez; responde `{ baixados, falhas, restantes }`. A tela repete a chamada mostrando o progresso até `restantes = 0` ou só sobrarem falhas.
- `GET /api/fiscal/exportar.zip?ini=&fim=` → zip montado só com o que está guardado:
  - `notas-<ini>-a-<fim>.csv` (mesmo conteúdo da planilha)
  - `nfce/autorizadas/<chave>-nfce.xml`
  - `nfce/canceladas/<chave>-nfce.xml` e `<chave>-cancelamento.xml`
  - `nfe-compras/<chave>-nfe.xml`
  - `LEIA-ME.txt`: período, totais por situação, lista das notas pendentes, das vendas sem nota e dos XMLs que faltam.

Biblioteca de zip: **fflate** (sem dependências). O CSV usa `;`, vírgula decimal e BOM UTF-8, igual ao `exportarCSV` já existente.

## Tela

Nova entrada de menu "Fiscal (contador)" no grupo **Gestão** (logo abaixo de "Relatórios"), visível com a permissão `relatorios`. *(Minha decisão: os XMLs têm CPF/CNPJ de clientes; `relatorios` já é restrita a gerente/admin e a quem o admin der, o que basta.)*

- Período (padrão: mês anterior completo).
- Cartões: Autorizadas (qtd e valor), Canceladas, Pendentes, Vendas sem nota, Notas de compra.
- Aviso quando `xml_faltando > 0`: "N XMLs ainda não estão guardados" + botão **Buscar na Focus** com progresso.
- Abas: Vendas (NFC-e) com filtro por situação; Vendas sem nota; Notas de compra.
- Botões: **Exportar planilha (CSV)** e **Baixar pacote do contador (.zip)**.

## Restrições

- Funciona igual nos modos local e SaaS (no SaaS cada loja já tem seu banco; nada vai para o banco central).
- Sem NFC-e configurada/habilitada, a tela ainda funciona (mostra notas de compra e vendas; não oferece "Buscar na Focus").
- Versão 2.1.0; atualizar README e PDV-WEB-CRIACAO.md.
- Testes em `node:test`, com a Focus simulada como nos testes de NFC-e existentes (o simulador precisa ganhar o caminho e o arquivo do XML de cancelamento).

## Deixado para quem implementar

- Layout exato dos cartões e da tabela, reaproveitando os componentes da página de relatórios.
- Nome exato dos campos internos, desde que o contrato da API acima seja respeitado.
