// Importação de produtos por planilha (CSV ou Excel .xlsx).
import { api, esc, brl, qtd, parseNum, modal, tabela, toast, exportarCSV, on } from '../core.js';
import { lerPlanilha } from '../planilha.js';

// Nomes de coluna aceitos (comparados sem acento, espaço ou pontuação).
const COLUNAS = {
  codigo: ['codigo', 'cod', 'codigointerno', 'sku', 'referencia', 'ref'],
  codigo_barras: ['codigodebarras', 'codigobarras', 'barras', 'ean', 'ean13', 'gtin', 'codbarras'],
  nome: ['nome', 'descricao', 'produto', 'nomedoproduto', 'descricaodoproduto'],
  categoria: ['categoria', 'grupo', 'departamento', 'secao'],
  unidade: ['unidade', 'un', 'und', 'unid', 'unidadedemedida'],
  preco_custo: ['custo', 'precodecusto', 'precocusto', 'valordecusto', 'custounitario'],
  preco_venda: ['precodevenda', 'precovenda', 'preco', 'valordevenda', 'venda', 'valor', 'precounitario'],
  estoque: ['estoque', 'quantidade', 'qtd', 'qtde', 'saldo', 'estoqueatual'],
  estoque_minimo: ['estoqueminimo', 'minimo', 'estmin', 'qtdminima'],
  ativo: ['ativo', 'situacao'],
};
const ROTULOS = { codigo: 'Código', codigo_barras: 'Código de barras', nome: 'Nome', categoria: 'Categoria', unidade: 'Unidade', preco_custo: 'Custo', preco_venda: 'Preço de venda', estoque: 'Estoque', estoque_minimo: 'Estoque mínimo', ativo: 'Ativo' };
const NUMERICOS = ['preco_custo', 'preco_venda', 'estoque', 'estoque_minimo'];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ACOES = { criar: ['Novo', 'ok'], atualizar: ['Atualizar', 'info'], ignorar: ['Já existe', ''], erro: ['Erro', 'danger'] };

function mapear(linhas) {
  const cab = linhas[0].map(norm);
  const mapa = {};
  const usadas = new Set();
  for (const [campo, nomes] of Object.entries(COLUNAS)) {
    const i = cab.findIndex((c, k) => !usadas.has(k) && nomes.includes(c));
    if (i >= 0) {
      mapa[campo] = i;
      usadas.add(i);
    }
  }
  const ignoradas = linhas[0].filter((_c, k) => !usadas.has(k) && String(_c).trim());
  if (!('nome' in mapa) && !('codigo' in mapa) && !('codigo_barras' in mapa))
    throw new Error('Não encontrei as colunas da planilha. A primeira linha precisa ter os títulos, como Nome, Código de barras e Preço de venda. Baixe o modelo para ver o formato.');
  const produtos = linhas.slice(1).map((l, k) => {
    const p = { linha: k + 2 };
    for (const [campo, i] of Object.entries(mapa)) {
      let v = l[i];
      if (typeof v === 'string') v = v.trim();
      if (NUMERICOS.includes(campo) && v !== '' && typeof v !== 'number') {
        const n = parseNum(v);
        if (!Number.isNaN(n)) v = n;
      }
      if ((campo === 'codigo' || campo === 'codigo_barras') && typeof v === 'number') v = Number.isInteger(v) ? String(v) : String(v);
      p[campo] = v;
    }
    return p;
  });
  return { mapa, ignoradas, produtos };
}

function baixarModelo() {
  exportarCSV(
    'modelo-produtos',
    Object.values(ROTULOS).map((t, i) => ({ titulo: t, valor: (r) => r[i] })),
    [
      ['', '7891234567895', 'Arroz Branco 5kg', 'Mercearia', 'UN', 19.5, 27.9, 30, 10, 'Sim'],
      ['', '', 'Tomate', 'Hortifrúti', 'KG', 4.5, 8.99, 12.5, 5, 'Sim'],
    ]
  );
}

/** Abre o assistente de importação. Retorna o resultado da importação ou null. */
export function importarProdutosModal() {
  let dados = null; // { mapa, ignoradas, produtos }
  let simulacao = null;
  return modal({
    titulo: 'Importar produtos de planilha',
    tamanho: 'lg',
    fecharFora: false,
    corpo: `
      <div data-passo1>
        <p style="margin-top:0">Aceita <b>Excel (.xlsx)</b> ou <b>CSV</b>. A primeira linha deve ter os títulos das colunas.
        Colunas reconhecidas: ${Object.values(ROTULOS).map(esc).join(', ')}.</p>
        <ul class="muted" style="padding-left:18px">
          <li>Produtos são localizados pelo <b>código interno</b> e, se não houver, pelo <b>código de barras</b>.</li>
          <li>Produto novo precisa de <b>Nome</b> e <b>Preço de venda</b>. Sem código, o sistema gera um.</li>
          <li>Em produtos existentes, célula vazia mantém o valor atual. A coluna Estoque passa a ser o saldo (gera um ajuste).</li>
          <li>Categorias que não existem são criadas.</li>
          <li>Na planilha, formate a coluna do código de barras como <b>Texto</b>, senão o Excel pode estragar o número (ex.: 7,89E+12).</li>
        </ul>
        <div class="toolbar">
          <input type="file" accept=".xlsx,.xlsm,.csv,.txt" data-arquivo aria-label="Arquivo da planilha" style="max-width:360px">
          <button type="button" class="btn" data-modelo>Baixar modelo (CSV)</button>
        </div>
        <label class="check"><input type="checkbox" data-atualizar checked> Atualizar os produtos que já existem</label>
      </div>
      <div data-previa class="mt"></div>`,
    botoes: [
      { texto: 'Cancelar', valor: null },
      {
        texto: 'Importar',
        classe: 'btn-primary',
        acao: async (ctx) => {
          if (!simulacao) throw new Error('Escolha a planilha primeiro');
          const validos = simulacao.criados + simulacao.atualizados;
          if (!validos) throw new Error('Nenhuma linha válida para importar');
          return api.post('/produtos/importar', { produtos: dados.produtos, atualizar: ctx.el.querySelector('[data-atualizar]').checked });
        },
      },
    ],
    aoAbrir: (ctx) => {
      const m = ctx.el;
      const previa = m.querySelector('[data-previa]');
      const btn = m.querySelector('.modal-foot .btn-primary');
      btn.disabled = true;
      let soErros = false;

      const desenhar = () => {
        const s = simulacao;
        const linhas = soErros ? s.linhas.filter((l) => l.acao === 'erro') : s.linhas;
        const porLinha = Object.fromEntries(dados.produtos.map((p) => [p.linha, p]));
        previa.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <span class="badge ok" style="font-size:14px">${s.criados} novo(s)</span>
            <span class="badge info" style="font-size:14px">${s.atualizados} a atualizar</span>
            ${s.ignorados ? `<span class="badge" style="font-size:14px">${s.ignorados} já existe(m), ignorado(s)</span>` : ''}
            <span class="badge ${s.erros ? 'danger' : ''}" style="font-size:14px">${s.erros} com erro</span>
          </div>
          <p class="muted">Colunas usadas: ${Object.keys(dados.mapa).map((k) => esc(ROTULOS[k])).join(', ')}${dados.ignoradas.length ? ` · ignoradas: ${dados.ignoradas.map(esc).join(', ')}` : ''}${s.categorias_novas ? ` · ${s.categorias_novas} categoria(s) nova(s)` : ''}</p>
          ${s.erros ? `<div class="aviso warn">As linhas com erro não serão importadas. Corrija a planilha e escolha o arquivo de novo, ou importe só as linhas válidas.</div>` : ''}
          <div class="toolbar"><label class="check"><input type="checkbox" data-so-erros ${soErros ? 'checked' : ''} ${s.erros ? '' : 'disabled'}> Mostrar só as linhas com erro</label></div>
          ${tabela(
            [
              { titulo: 'Linha', campo: 'linha' },
              { titulo: 'Situação', render: (l) => `<span class="badge ${ACOES[l.acao][1]}">${ACOES[l.acao][0]}</span>` },
              { titulo: 'Código', render: (l) => `<span class="mono">${esc(l.codigo || '(automático)')}</span>` },
              { titulo: 'Produto', render: (l) => esc(l.nome) + (l.erro ? `<br><small style="color:var(--danger)">${esc(l.erro)}</small>` : '') },
              { titulo: 'Preço', classe: 'num', render: (l) => (typeof porLinha[l.linha]?.preco_venda === 'number' ? brl(porLinha[l.linha].preco_venda) : esc(porLinha[l.linha]?.preco_venda ?? '')) },
              { titulo: 'Estoque', classe: 'num', render: (l) => (typeof porLinha[l.linha]?.estoque === 'number' ? qtd(porLinha[l.linha].estoque, 'KG') : esc(porLinha[l.linha]?.estoque ?? '')) },
            ],
            linhas.slice(0, 500),
            { vazio: 'Nenhuma linha.' }
          )}
          ${linhas.length > 500 ? `<p class="muted">Mostrando 500 de ${linhas.length} linhas.</p>` : ''}`;
        const validos = s.criados + s.atualizados;
        btn.disabled = !validos;
        btn.textContent = validos ? `Importar ${validos} produto${validos === 1 ? '' : 's'}` : 'Importar';
      };

      const simular = async () => {
        if (!dados) return;
        previa.innerHTML = '<p class="muted">Conferindo a planilha...</p>';
        btn.disabled = true;
        try {
          simulacao = await api.post('/produtos/importar', { produtos: dados.produtos, atualizar: m.querySelector('[data-atualizar]').checked, simular: true });
          desenhar();
        } catch (e) {
          simulacao = null;
          previa.innerHTML = `<div class="aviso danger">${esc(e.message)}</div>`;
        }
      };

      m.querySelector('[data-arquivo]').addEventListener('change', async (e) => {
        const arq = e.target.files[0];
        dados = null;
        simulacao = null;
        if (!arq) return (previa.innerHTML = '');
        try {
          const linhas = await lerPlanilha(arq);
          if (linhas.length < 2) throw new Error('A planilha está vazia ou só tem a linha de títulos.');
          if (linhas.length > 5001) throw new Error('A planilha tem mais de 5.000 produtos. Divida em arquivos menores.');
          dados = mapear(linhas);
          soErros = false;
          await simular();
        } catch (err) {
          previa.innerHTML = `<div class="aviso danger">${esc(err.message)}</div>`;
          btn.disabled = true;
        }
      });
      m.querySelector('[data-atualizar]').addEventListener('change', simular);
      m.querySelector('[data-modelo]').onclick = baixarModelo;
      on(previa, 'change', '[data-so-erros]', (_e, c) => {
        soErros = c.checked;
        desenhar();
      });
    },
  }).then((r) => {
    if (r && typeof r === 'object') {
      const partes = [`${r.criados} novo(s)`, `${r.atualizados} atualizado(s)`];
      if (r.erros) partes.push(`${r.erros} com erro, não importado(s)`);
      toast(`Importação concluída: ${partes.join(', ')}.`, 'ok');
      return r;
    }
    return null;
  });
}
