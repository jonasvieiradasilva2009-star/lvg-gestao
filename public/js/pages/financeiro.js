// Financeiro: contas a receber e a pagar.
import { api, esc, brl, dataBR, hoje, formModal, tabela, on, toast, confirmar, exportarCSV, debounce, qs, icone, badgeStatus, nomeForma } from '../core.js';

const FORMAS = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO', 'BOLETO', 'TRANSFERENCIA', 'OUTRO'];

export default async function (el, { params }) {
  let tipo = params.get('tipo') === 'PAGAR' ? 'PAGAR' : 'RECEBER';
  const [clientes, fornecedores] = await Promise.all([api.get('/clientes'), api.get('/fornecedores')]);
  el.innerHTML = `
    <div class="abas"><button data-tipo="RECEBER">Contas a receber</button><button data-tipo="PAGAR">Contas a pagar</button></div>
    <div class="grid grid-4 mb" data-resumo></div>
    <form class="toolbar" data-filtro>
      <div class="field"><label>Situação</label><select name="status">
        <option value="ABERTA">Em aberto</option><option value="VENCIDA">Vencidas</option><option value="PAGA">Pagas</option><option value="CANCELADA">Canceladas</option><option value="">Todas</option>
      </select></div>
      <div class="field"><label>Vencimento de</label><input type="date" name="ini"></div>
      <div class="field"><label>até</label><input type="date" name="fim"></div>
      <div class="field"><label>Buscar</label><input type="search" name="q" placeholder="Descrição, cliente ou fornecedor"></div>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar CSV</button>
      <button type="button" class="btn btn-primary" data-nova>${icone('mais')} Nova conta</button>
    </form>
    <div data-lista></div>`;
  const form = el.querySelector('[data-filtro]');
  let linhas = [];

  const kpi = (rotulo, v, classe = '') => `<div class="card kpi ${classe}"><span class="rotulo">${rotulo}</span><span class="valor">${brl(v.total)}</span><span class="sub">${v.qtd} conta(s)</span></div>`;

  async function carregar() {
    el.querySelectorAll('[data-tipo]').forEach((b) => b.classList.toggle('ativo', b.dataset.tipo === tipo));
    const [res, lista] = await Promise.all([api.get('/contas/resumo'), api.get('/contas' + qs({ ...Object.fromEntries(new FormData(form)), tipo }))]);
    linhas = lista;
    const r = res[tipo.toLowerCase()];
    el.querySelector('[data-resumo]').innerHTML = kpi('Em aberto', r.aberto) + kpi('Vencido', r.vencido, r.vencido.qtd ? 'alerta' : '') + kpi('Vence hoje', r.hoje) + kpi('Próximos 7 dias', r.proximos7);
    const hj = hoje();
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        { titulo: 'Vencimento', render: (c) => `<span class="nowrap">${dataBR(c.vencimento)}</span>` },
        { titulo: 'Descrição', render: (c) => `${esc(c.descricao)}${c.categoria ? `<br><small>${esc(c.categoria)}</small>` : ''}` },
        { titulo: tipo === 'RECEBER' ? 'Cliente' : 'Fornecedor', render: (c) => esc((tipo === 'RECEBER' ? c.cliente : c.fornecedor) || '—') },
        { titulo: 'Valor', classe: 'num', render: (c) => brl(c.valor), total: (l) => brl(l.reduce((s, c) => s + c.valor, 0)) },
        { titulo: 'Pago', classe: 'num', render: (c) => (c.status === 'PAGA' ? `${brl(c.valor_pago)}<br><small>${dataBR(c.data_pagamento)} · ${esc(nomeForma(c.forma_pagamento))}</small>` : '') },
        { titulo: 'Status', render: (c) => badgeStatus(c.status === 'ABERTA' && c.vencimento < hj ? 'VENCIDA' : c.status) },
        {
          titulo: '',
          classe: 'right',
          render: (c) =>
            `<div class="acoes">${
              c.status === 'ABERTA'
                ? `<button class="btn btn-sm btn-primary" data-baixar>${tipo === 'RECEBER' ? 'Receber' : 'Pagar'}</button>${c.venda_id ? '' : `<button class="btn btn-ghost btn-icon btn-sm" data-editar title="Editar" aria-label="Editar">${icone('editar')}</button>`}<button class="btn btn-ghost btn-sm" data-cancelar>Cancelar</button>`
                : c.status === 'PAGA'
                  ? '<button class="btn btn-ghost btn-sm" data-estornar>Estornar</button>'
                  : ''
            }</div>`,
        },
      ],
      linhas,
      { id: (c) => c.id, linhaClasse: (c) => (c.status === 'CANCELADA' ? 'inativo' : ''), vazio: 'Nenhuma conta encontrada.' }
    );
  }

  const campos = (nova) => [
    { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true },
    { nome: 'categoria', rotulo: 'Categoria', largura: 'w6', placeholder: tipo === 'PAGAR' ? 'Ex.: Aluguel, Energia' : 'Ex.: Serviços' },
    tipo === 'RECEBER'
      ? { nome: 'cliente_id', rotulo: 'Cliente', tipo: 'select', largura: 'w6', opcoes: [['', 'Nenhum'], ...clientes.map((c) => [c.id, c.nome])] }
      : { nome: 'fornecedor_id', rotulo: 'Fornecedor', tipo: 'select', largura: 'w6', opcoes: [['', 'Nenhum'], ...fornecedores.map((f) => [f.id, f.nome])] },
    { nome: 'valor', rotulo: nova ? 'Valor total' : 'Valor', tipo: 'money', obrigatorio: true, largura: nova ? 'w4' : 'w6' },
    { nome: 'vencimento', rotulo: nova ? '1º vencimento' : 'Vencimento', tipo: 'date', obrigatorio: true, largura: nova ? 'w4' : 'w6', padrao: hoje() },
    ...(nova ? [{ nome: 'parcelas', rotulo: 'Parcelas (mensais)', tipo: 'number', largura: 'w4', padrao: 1 }] : []),
    { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea' },
  ];

  async function editarConta(c = null) {
    const r = await formModal({
      titulo: c ? 'Editar conta' : tipo === 'RECEBER' ? 'Nova conta a receber' : 'Nova conta a pagar',
      campos: campos(!c),
      valores: c || {},
      extra: c ? '' : '<p class="muted mt">Com mais de uma parcela, o valor é dividido igualmente e a última parcela absorve o arredondamento.</p>',
      salvar: (d) => (c ? api.put('/contas/' + c.id, d) : api.post('/contas', { ...d, tipo })),
    });
    if (r) {
      toast(c ? 'Conta atualizada.' : 'Conta lançada.', 'ok');
      carregar();
    }
  }

  const lista = el.querySelector('[data-lista]');
  const achar = (b) => linhas.find((c) => c.id === Number(b.closest('tr').dataset.id));
  on(lista, 'click', '[data-editar]', (_e, b) => editarConta(achar(b)));
  on(lista, 'click', '[data-baixar]', async (_e, b) => {
    const c = achar(b);
    const r = await formModal({
      titulo: `${tipo === 'RECEBER' ? 'Receber' : 'Pagar'}: ${c.descricao}`,
      tamanho: 'sm',
      campos: [
        { nome: 'valor_pago', rotulo: 'Valor pago', tipo: 'money', obrigatorio: true, padrao: c.valor, ajuda: 'Pode ser diferente do valor original (juros ou desconto).' },
        { nome: 'data_pagamento', rotulo: 'Data do pagamento', tipo: 'date', obrigatorio: true, padrao: hoje() },
        { nome: 'forma_pagamento', rotulo: 'Forma de pagamento', tipo: 'select', opcoes: FORMAS.map((f) => [f, nomeForma(f)]) },
      ],
      extra: `<p class="muted mt">Valor da conta: ${brl(c.valor)} · vencimento ${dataBR(c.vencimento)}</p>`,
      textoSalvar: 'Confirmar baixa',
      salvar: (d) => api.post(`/contas/${c.id}/baixar`, d),
    });
    if (r) {
      toast('Baixa registrada.', 'ok');
      carregar();
    }
  });
  on(lista, 'click', '[data-estornar]', async (_e, b) => {
    const c = achar(b);
    if (!(await confirmar(`Estornar o pagamento de "${esc(c.descricao)}"? A conta volta a ficar em aberto.`, { texto: 'Estornar' }))) return;
    try {
      await api.post(`/contas/${c.id}/estornar`);
      toast('Baixa estornada.', 'ok');
      carregar();
    } catch (e) {
      toast(e.message, 'erro');
    }
  });
  on(lista, 'click', '[data-cancelar]', async (_e, b) => {
    const c = achar(b);
    if (!(await confirmar(`Cancelar a conta "${esc(c.descricao)}"?`, { texto: 'Cancelar conta', perigo: true }))) return;
    try {
      await api.post(`/contas/${c.id}/cancelar`);
      toast('Conta cancelada.', 'ok');
      carregar();
    } catch (e) {
      toast(e.message, 'erro');
    }
  });
  on(el, 'click', '[data-tipo]', (_e, b) => {
    tipo = b.dataset.tipo;
    carregar();
  });
  el.querySelector('[data-nova]').onclick = () => editarConta();
  form.onsubmit = (e) => {
    e.preventDefault();
    carregar();
  };
  form.addEventListener('change', (e) => e.target.name !== 'q' && carregar());
  form.q.addEventListener('input', debounce(carregar, 300));
  el.querySelector('[data-csv]').onclick = () =>
    exportarCSV(
      tipo === 'RECEBER' ? 'contas-a-receber' : 'contas-a-pagar',
      [
        { titulo: 'Vencimento', valor: (c) => dataBR(c.vencimento) },
        { titulo: 'Descrição', campo: 'descricao' },
        { titulo: 'Categoria', campo: 'categoria' },
        { titulo: tipo === 'RECEBER' ? 'Cliente' : 'Fornecedor', valor: (c) => (tipo === 'RECEBER' ? c.cliente : c.fornecedor) },
        { titulo: 'Valor', campo: 'valor' },
        { titulo: 'Status', campo: 'status' },
        { titulo: 'Data pagamento', valor: (c) => dataBR(c.data_pagamento) },
        { titulo: 'Valor pago', campo: 'valor_pago' },
        { titulo: 'Forma', valor: (c) => (c.forma_pagamento ? nomeForma(c.forma_pagamento) : '') },
        { titulo: 'Observação', campo: 'observacao' },
      ],
      linhas
    );
  await carregar();
}
