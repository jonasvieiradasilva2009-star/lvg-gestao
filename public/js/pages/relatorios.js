// Relatórios: todos exportam CSV e imprimem.
import { api, esc, brl, num, qtd, pct, dataBR, tabela, on, pode, exportarCSV, camposPeriodo, qs, nomeForma, estado, hoje } from '../core.js';

const somaCol = (campo, fmt = brl) => (l) => fmt(l.reduce((s, x) => s + (x[campo] || 0), 0));
const periodoFmt = (p) => (p.length === 7 ? p.split('-').reverse().join('/') : dataBR(p));

const RELATORIOS = [
  {
    id: 'vendas',
    titulo: 'Vendas por período',
    agrupar: true,
    colunas: (d) => [
      { titulo: d.agrupar === 'mes' ? 'Mês' : 'Dia', render: (l) => periodoFmt(l.periodo), csv: (l) => periodoFmt(l.periodo), total: () => 'Total' },
      { titulo: 'Vendas', classe: 'num', campo: 'qtd', total: () => d.totais.qtd },
      { titulo: 'Bruto', classe: 'num', campo: 'bruto', render: (l) => brl(l.bruto), total: () => brl(d.totais.bruto) },
      { titulo: 'Descontos', classe: 'num', campo: 'descontos', render: (l) => brl(l.descontos), total: () => brl(d.totais.descontos) },
      { titulo: 'Faturamento', classe: 'num', campo: 'faturamento', render: (l) => `<b>${brl(l.faturamento)}</b>`, total: () => brl(d.totais.faturamento) },
      { titulo: 'Custo', classe: 'num', campo: 'custo', render: (l) => brl(l.custo), total: () => brl(d.totais.custo) },
      { titulo: 'Lucro', classe: 'num', campo: 'lucro', render: (l) => brl(l.lucro), total: () => brl(d.totais.lucro) },
      { titulo: 'Margem', classe: 'num', campo: 'margem', render: (l) => pct(l.margem), total: () => pct(d.totais.margem) },
      { titulo: 'Ticket médio', classe: 'num', campo: 'ticket', render: (l) => brl(l.ticket), total: () => brl(d.totais.ticket) },
    ],
    resumo: (d) => `Vendas canceladas no período: <b>${d.canceladas.qtd}</b> (${brl(d.canceladas.total)})`,
  },
  {
    id: 'produtos',
    titulo: 'Produtos mais vendidos',
    colunas: () => [
      { titulo: '#', render: (_l, i) => i + 1, csv: (_l, i) => i + 1 },
      { titulo: 'Código', campo: 'codigo' },
      { titulo: 'Produto', campo: 'produto' },
      { titulo: 'Categoria', campo: 'categoria' },
      { titulo: 'Quantidade', classe: 'num', campo: 'qtd', render: (l) => `${qtd(l.qtd, l.unidade)} ${esc(l.unidade)}` },
      { titulo: 'Faturamento', classe: 'num', campo: 'faturamento', render: (l) => `<b>${brl(l.faturamento)}</b>`, total: somaCol('faturamento') },
      { titulo: 'Custo', classe: 'num', campo: 'custo', render: (l) => brl(l.custo), total: somaCol('custo') },
      { titulo: 'Lucro', classe: 'num', campo: 'lucro', render: (l) => brl(l.lucro), total: somaCol('lucro') },
      { titulo: 'Margem', classe: 'num', campo: 'margem', render: (l) => pct(l.margem) },
    ],
  },
  {
    id: 'categorias',
    titulo: 'Vendas por categoria',
    colunas: () => [
      { titulo: 'Categoria', campo: 'categoria' },
      { titulo: 'Quantidade', classe: 'num', campo: 'qtd', render: (l) => qtd(l.qtd, 'KG') },
      { titulo: 'Faturamento', classe: 'num', campo: 'faturamento', render: (l) => `<b>${brl(l.faturamento)}</b>`, total: somaCol('faturamento') },
      { titulo: 'Participação', classe: 'num', campo: 'participacao', render: (l) => pct(l.participacao) },
      { titulo: 'Custo', classe: 'num', campo: 'custo', render: (l) => brl(l.custo), total: somaCol('custo') },
      { titulo: 'Lucro', classe: 'num', campo: 'lucro', render: (l) => brl(l.lucro), total: somaCol('lucro') },
      { titulo: 'Margem', classe: 'num', campo: 'margem', render: (l) => pct(l.margem) },
    ],
  },
  {
    id: 'pagamentos',
    titulo: 'Formas de pagamento',
    colunas: () => [
      { titulo: 'Forma', render: (l) => esc(nomeForma(l.forma)), csv: (l) => nomeForma(l.forma) },
      { titulo: 'Vendas', classe: 'num', campo: 'qtd' },
      { titulo: 'Valor', classe: 'num', campo: 'total', render: (l) => `<b>${brl(l.total)}</b>`, total: somaCol('total') },
      { titulo: 'Participação', classe: 'num', campo: 'participacao', render: (l) => pct(l.participacao) },
    ],
    resumo: () => 'O valor em dinheiro já está descontado do troco.',
  },
  {
    id: 'operadores',
    titulo: 'Vendas por operador',
    colunas: () => [
      { titulo: 'Operador', campo: 'operador' },
      { titulo: 'Vendas', classe: 'num', campo: 'qtd', total: somaCol('qtd', String) },
      { titulo: 'Total', classe: 'num', campo: 'total', render: (l) => `<b>${brl(l.total)}</b>`, total: somaCol('total') },
      { titulo: 'Ticket médio', classe: 'num', campo: 'ticket', render: (l) => brl(l.ticket) },
      { titulo: 'Descontos gerais', classe: 'num', campo: 'descontos', render: (l) => brl(l.descontos) },
      { titulo: 'Canceladas', classe: 'num', campo: 'canceladas' },
    ],
  },
  {
    id: 'estoque',
    titulo: 'Posição de estoque',
    semPeriodo: true,
    colunas: (d) => [
      { titulo: 'Código', campo: 'codigo' },
      { titulo: 'Produto', campo: 'nome', render: (l) => `${esc(l.nome)}${l.abaixo_minimo ? ' <span class="badge warn">abaixo do mínimo</span>' : ''}` },
      { titulo: 'Categoria', campo: 'categoria' },
      { titulo: 'Estoque', classe: 'num', campo: 'estoque', render: (l) => `${qtd(l.estoque, l.unidade)} ${esc(l.unidade)}` },
      { titulo: 'Mínimo', classe: 'num', campo: 'estoque_minimo', render: (l) => qtd(l.estoque_minimo, l.unidade) },
      { titulo: 'Custo un.', classe: 'num', campo: 'preco_custo', render: (l) => num(l.preco_custo) },
      { titulo: 'Preço un.', classe: 'num', campo: 'preco_venda', render: (l) => num(l.preco_venda) },
      { titulo: 'Valor (custo)', classe: 'num', campo: 'valor_custo', render: (l) => brl(l.valor_custo), total: () => brl(d.totais.valor_custo) },
      { titulo: 'Valor (venda)', classe: 'num', campo: 'valor_venda', render: (l) => brl(l.valor_venda), total: () => brl(d.totais.valor_venda) },
    ],
    resumo: (d) => `${d.totais.itens} produtos ativos · <b>${d.totais.abaixo_minimo}</b> abaixo do mínimo · estoque a preço de custo <b>${brl(d.totais.valor_custo)}</b> e a preço de venda <b>${brl(d.totais.valor_venda)}</b>`,
  },
  {
    id: 'fluxo',
    titulo: 'Fluxo de caixa',
    perm: 'financeiro',
    colunas: (d) => [
      { titulo: 'Data', render: (l) => dataBR(l.data), csv: (l) => dataBR(l.data), total: () => 'Total' },
      { titulo: 'Vendas', classe: 'num', campo: 'vendas', render: (l) => brl(l.vendas), total: () => brl(d.totais.vendas) },
      { titulo: 'Recebimentos', classe: 'num', campo: 'recebimentos', render: (l) => brl(l.recebimentos), total: () => brl(d.totais.recebimentos) },
      { titulo: 'Entradas', classe: 'num', campo: 'entradas', render: (l) => `<span style="color:var(--ok)">${brl(l.entradas)}</span>`, total: () => brl(d.totais.entradas) },
      { titulo: 'Saídas', classe: 'num', campo: 'saidas', render: (l) => `<span style="color:var(--danger)">${brl(l.saidas)}</span>`, total: () => brl(d.totais.saidas) },
      { titulo: 'Saldo do dia', classe: 'num', campo: 'saldo', render: (l) => brl(l.saldo), total: () => brl(d.totais.saldo) },
      { titulo: 'Acumulado', classe: 'num', campo: 'acumulado', render: (l) => `<b>${brl(l.acumulado)}</b>` },
    ],
    resumo: () => 'Entradas = vendas fora do crediário (sem o troco) + recebimentos de contas. Saídas = pagamentos de contas.',
  },
];

export default async function (el, { params }) {
  const lista = RELATORIOS.filter((r) => !r.perm || pode(r.perm));
  let atual = lista.find((r) => r.id === params.get('r')) || lista[0];
  let dados = null;
  el.innerHTML = `
    <div class="abas">${lista.map((r) => `<button data-rel="${r.id}">${esc(r.titulo)}</button>`).join('')}</div>
    <form class="toolbar" data-filtro>
      <span data-periodo>${camposPeriodo()}</span>
      <div class="field" data-agrupar><label>Agrupar por</label><select name="agrupar"><option value="dia">Dia</option><option value="mes">Mês</option></select></div>
      <button class="btn btn-primary">Gerar</button>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar CSV</button>
      <button type="button" class="btn" data-imprimir>Imprimir</button>
    </form>
    <div data-saida></div>`;
  const form = el.querySelector('[data-filtro]');

  async function gerar() {
    el.querySelectorAll('[data-rel]').forEach((b) => b.classList.toggle('ativo', b.dataset.rel === atual.id));
    el.querySelector('[data-periodo]').classList.toggle('hidden', !!atual.semPeriodo);
    el.querySelector('[data-agrupar]').classList.toggle('hidden', !atual.agrupar);
    const saida = el.querySelector('[data-saida]');
    saida.innerHTML = '<p class="muted">Gerando...</p>';
    const f = Object.fromEntries(new FormData(form));
    dados = await api.get(`/relatorios/${atual.id}` + qs(atual.semPeriodo ? {} : { ini: f.ini, fim: f.fim, agrupar: atual.agrupar ? f.agrupar : '' }));
    const cols = atual.colunas(dados).map((c) => ({ ...c, render: c.render ? (l) => c.render(l, dados.linhas.indexOf(l)) : undefined }));
    saida.innerHTML = `<div class="card">
      <div class="card-head"><div><h2>${esc(atual.titulo)}</h2><span class="muted">${esc(estado.config.empresa_fantasia || '')}${atual.semPeriodo ? ` · posição em ${dataBR(hoje())}` : ` · ${dataBR(dados.ini)} a ${dataBR(dados.fim)}`}</span></div></div>
      ${atual.resumo ? `<p class="muted" style="margin-top:0">${atual.resumo(dados)}</p>` : ''}
      ${tabela(cols, dados.linhas, { vazio: 'Sem dados no período.' })}
    </div>`;
  }

  on(el, 'click', '[data-rel]', (_e, b) => {
    atual = lista.find((r) => r.id === b.dataset.rel);
    gerar();
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    gerar();
  };
  el.querySelector('[data-imprimir]').onclick = () => window.print();
  el.querySelector('[data-csv]').onclick = () => {
    if (!dados) return;
    const cols = atual.colunas(dados).map((c) => ({
      titulo: c.titulo,
      valor: (l) => (c.csv ? c.csv(l, dados.linhas.indexOf(l)) : l[c.campo]),
    }));
    exportarCSV('relatorio-' + atual.id, cols, dados.linhas);
  };
  await gerar();
}
