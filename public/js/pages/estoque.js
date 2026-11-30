// Estoque: entrada, saída, ajuste e histórico de movimentações.
import { api, esc, brl, num, qtd, dataHoraBR, formModal, tabela, toast, escolher, exportarCSV, camposPeriodo, addDias, hoje, qs, on } from '../core.js';
import { entradaXmlModal } from './entrada-xml.js';

const TIPOS = { ENTRADA: ['Entrada', 'ok'], SAIDA: ['Saída', 'warn'], AJUSTE: ['Ajuste', 'info'], VENDA: ['Venda', ''], CANCELAMENTO: ['Cancelamento', 'danger'] };

export default async function (el) {
  const fornecedores = await api.get('/fornecedores');
  let produtoFiltro = null;
  el.innerHTML = `
    <div class="toolbar">
      <button class="btn btn-primary" data-mov="ENTRADA">+ Entrada</button>
      <button class="btn" data-mov="SAIDA">− Saída</button>
      <button class="btn" data-mov="AJUSTE">Ajuste (inventário)</button>
      <span class="spacer"></span>
      <button class="btn btn-primary" data-xml>Entrada por XML (NF-e)</button>
    </div>
    <div class="card">
      <div class="card-head"><h3>Histórico de movimentações</h3></div>
      <form class="toolbar" data-filtro>
        <div class="field"><label>Produto</label><button type="button" class="btn" data-prod>Todos os produtos</button></div>
        <div class="field"><label>Tipo</label><select name="tipo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, [t]]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
        ${camposPeriodo(addDias(hoje(), -30), hoje())}
        <button class="btn btn-primary">Filtrar</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-csv>Exportar CSV</button>
      </form>
      <div data-lista></div>
    </div>`;
  const form = el.querySelector('[data-filtro]');
  let linhas = [];

  const buscarProduto = (titulo) =>
    escolher({
      titulo,
      buscar: (q) => api.get('/produtos' + qs({ q, ativo: 1 })).then((l) => l.slice(0, 50)),
      render: (p) => `<span><span class="nome">${esc(p.nome)}</span><br><small>${esc(p.codigo)}${p.codigo_barras ? ' · ' + esc(p.codigo_barras) : ''}</small></span><small class="num">estoque<br><b>${qtd(p.estoque, p.unidade)} ${esc(p.unidade)}</b></small>`,
    });

  async function carregar() {
    const f = Object.fromEntries(new FormData(form));
    if (produtoFiltro) f.produto_id = produtoFiltro.id;
    linhas = await api.get('/estoque/movimentos' + qs(f));
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        { titulo: 'Data', render: (m) => dataHoraBR(m.data) },
        { titulo: 'Produto', render: (m) => `${esc(m.produto)}<br><small>${esc(m.codigo)}</small>` },
        { titulo: 'Tipo', render: (m) => `<span class="badge ${TIPOS[m.tipo][1]}">${TIPOS[m.tipo][0]}</span>` },
        { titulo: 'Quantidade', classe: 'num', render: (m) => `<span style="color:${m.quantidade < 0 ? 'var(--danger)' : 'var(--ok)'}">${m.quantidade > 0 ? '+' : ''}${qtd(m.quantidade, m.unidade)}</span>` },
        { titulo: 'Saldo após', classe: 'num', render: (m) => qtd(m.saldo_apos, m.unidade) },
        { titulo: 'Custo un.', classe: 'num', render: (m) => (m.custo_unit != null && m.tipo === 'ENTRADA' ? num(m.custo_unit) : '') },
        { titulo: 'Motivo / fornecedor', render: (m) => esc([m.motivo, m.fornecedor].filter(Boolean).join(' · ')) },
        { titulo: 'Usuário', campo: 'usuario' },
      ],
      linhas,
      { vazio: 'Nenhuma movimentação no período.' }
    );
  }

  async function movimentar(tipo) {
    const p = await buscarProduto(tipo === 'ENTRADA' ? 'Entrada: escolha o produto' : tipo === 'SAIDA' ? 'Saída: escolha o produto' : 'Ajuste: escolha o produto');
    if (!p) return;
    const campos =
      tipo === 'ENTRADA'
        ? [
            { nome: 'quantidade', rotulo: `Quantidade (${p.unidade})`, tipo: 'number', obrigatorio: true, largura: 'w6', attrs: 'autofocus' },
            { nome: 'custo_unit', rotulo: 'Custo unitário', tipo: 'money', largura: 'w6', padrao: p.preco_custo },
            { nome: 'fornecedor_id', rotulo: 'Fornecedor', tipo: 'select', opcoes: [['', 'Nenhum'], ...fornecedores.map((f) => [f.id, f.nome])] },
            { nome: 'atualizar_custo', rotulo: 'Atualizar o preço de custo do produto', tipo: 'checkbox', padrao: true },
            { nome: 'gerar_conta', rotulo: 'Gerar conta a pagar', tipo: 'checkbox' },
            { nome: 'vencimento', rotulo: 'Vencimento da conta', tipo: 'date', padrao: addDias(hoje(), 30), largura: 'w6' },
            { nome: 'motivo', rotulo: 'Observação (nota fiscal, etc.)', largura: 'w6' },
          ]
        : tipo === 'SAIDA'
          ? [
              { nome: 'quantidade', rotulo: `Quantidade (${p.unidade})`, tipo: 'number', obrigatorio: true, largura: 'w6', attrs: 'autofocus' },
              { nome: 'motivo_tipo', rotulo: 'Motivo', tipo: 'select', largura: 'w6', opcoes: [['Perda', 'Perda'], ['Avaria', 'Avaria'], ['Uso interno', 'Uso interno'], ['Vencimento', 'Vencimento'], ['Outro', 'Outro']] },
              { nome: 'motivo', rotulo: 'Detalhes' },
            ]
          : [
              { nome: 'quantidade', rotulo: `Novo saldo em estoque (${p.unidade})`, tipo: 'number', obrigatorio: true, attrs: 'autofocus', ajuda: 'O valor informado passa a ser o saldo do produto.' },
              { nome: 'motivo', rotulo: 'Motivo', padrao: 'Inventário' },
            ];
    const r = await formModal({
      titulo: `${TIPOS[tipo][0]} · ${p.nome}`,
      campos,
      extra: `<p class="muted mt">Saldo atual: <b>${qtd(p.estoque, p.unidade)} ${esc(p.unidade)}</b> · Custo atual: ${brl(p.preco_custo)}</p>`,
      salvar: (d) => {
        if (tipo === 'SAIDA') d.motivo = [d.motivo_tipo, d.motivo].filter(Boolean).join(': ');
        delete d.motivo_tipo;
        return api.post('/estoque/movimento', { ...d, tipo, produto_id: p.id });
      },
    });
    if (r) {
      toast(`Movimentação registrada. Novo saldo: ${qtd(r.saldo, p.unidade)} ${p.unidade}${r.conta_id ? ' · conta a pagar gerada' : ''}.`, 'ok');
      carregar();
    }
  }

  on(el, 'click', '[data-mov]', (_e, b) => movimentar(b.dataset.mov));
  el.querySelector('[data-xml]').onclick = async () => {
    if (await entradaXmlModal()) carregar();
  };
  el.querySelector('[data-prod]').onclick = async (e) => {
    const p = await buscarProduto('Filtrar por produto');
    produtoFiltro = p;
    e.target.textContent = p ? p.nome : 'Todos os produtos';
    carregar();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    carregar();
  };
  el.querySelector('[data-csv]').onclick = () =>
    exportarCSV(
      'movimentacoes-estoque',
      [
        { titulo: 'Data', valor: (m) => dataHoraBR(m.data) },
        { titulo: 'Código', campo: 'codigo' },
        { titulo: 'Produto', campo: 'produto' },
        { titulo: 'Tipo', campo: 'tipo' },
        { titulo: 'Quantidade', campo: 'quantidade' },
        { titulo: 'Saldo após', campo: 'saldo_apos' },
        { titulo: 'Custo unitário', campo: 'custo_unit' },
        { titulo: 'Motivo', campo: 'motivo' },
        { titulo: 'Fornecedor', campo: 'fornecedor' },
        { titulo: 'Usuário', campo: 'usuario' },
      ],
      linhas
    );
  await carregar();
}
