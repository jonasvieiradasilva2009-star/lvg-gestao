// Clientes e fornecedores.
import { api, esc, brl, dataBR, dataHoraBR, modal, formModal, tabela, on, pode, toast, confirmar, exportarCSV, debounce, qs, icone, badgeStatus, hoje, acessivel } from '../core.js';
import { abrirVenda } from './vendas.js';

const CONFIG = {
  clientes: {
    rota: '/clientes',
    singular: 'cliente',
    permEditar: 'clientes.editar',
    campos: () => [
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true },
      { nome: 'cpf_cnpj', rotulo: 'CPF/CNPJ', largura: 'w6' },
      { nome: 'telefone', rotulo: 'Telefone', largura: 'w6', tipo: 'tel' },
      { nome: 'email', rotulo: 'E-mail', tipo: 'email' },
      { nome: 'endereco', rotulo: 'Endereço' },
      { nome: 'limite_credito', rotulo: 'Limite de crédito (crediário)', tipo: 'money', largura: 'w6' },
      { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea' },
    ],
    colunas: [
      { titulo: 'Nome', render: (c) => `<b>${esc(c.nome)}</b>${c.cpf_cnpj ? `<br><small>${esc(c.cpf_cnpj)}</small>` : ''}` },
      { titulo: 'Contato', render: (c) => esc([c.telefone, c.email].filter(Boolean).join(' · ')) },
      { titulo: 'Limite', classe: 'num', render: (c) => brl(c.limite_credito) },
      { titulo: 'Saldo devedor', classe: 'num', render: (c) => (c.saldo_devedor ? `<span class="badge warn">${brl(c.saldo_devedor)}</span>` : brl(0)) },
    ],
    csv: [
      { titulo: 'Nome', campo: 'nome' },
      { titulo: 'CPF/CNPJ', campo: 'cpf_cnpj' },
      { titulo: 'Telefone', campo: 'telefone' },
      { titulo: 'E-mail', campo: 'email' },
      { titulo: 'Endereço', campo: 'endereco' },
      { titulo: 'Limite de crédito', campo: 'limite_credito' },
      { titulo: 'Saldo devedor', campo: 'saldo_devedor' },
      { titulo: 'Observação', campo: 'observacao' },
    ],
  },
  fornecedores: {
    rota: '/fornecedores',
    singular: 'fornecedor',
    permEditar: 'fornecedores',
    campos: () => [
      { nome: 'nome', rotulo: 'Razão social / nome', obrigatorio: true },
      { nome: 'cnpj', rotulo: 'CNPJ', largura: 'w6' },
      { nome: 'contato', rotulo: 'Pessoa de contato', largura: 'w6' },
      { nome: 'telefone', rotulo: 'Telefone', largura: 'w6', tipo: 'tel' },
      { nome: 'email', rotulo: 'E-mail', largura: 'w6', tipo: 'email' },
      { nome: 'endereco', rotulo: 'Endereço' },
    ],
    colunas: [
      { titulo: 'Nome', render: (f) => `<b>${esc(f.nome)}</b>${f.cnpj ? `<br><small>${esc(f.cnpj)}</small>` : ''}` },
      { titulo: 'Contato', campo: 'contato' },
      { titulo: 'Telefone', campo: 'telefone' },
      { titulo: 'E-mail', campo: 'email' },
    ],
    csv: [
      { titulo: 'Nome', campo: 'nome' },
      { titulo: 'CNPJ', campo: 'cnpj' },
      { titulo: 'Contato', campo: 'contato' },
      { titulo: 'Telefone', campo: 'telefone' },
      { titulo: 'E-mail', campo: 'email' },
      { titulo: 'Endereço', campo: 'endereco' },
    ],
  },
};

async function historicoCliente(id) {
  const c = await api.get('/clientes/' + id);
  const r = await modal({
    titulo: c.nome,
    tamanho: 'lg',
    corpo: `
      <div class="grid grid-3 mb">
        <div class="card kpi"><span class="rotulo">Limite de crédito</span><span class="valor">${brl(c.limite_credito)}</span></div>
        <div class="card kpi ${c.saldo_devedor ? 'alerta' : ''}"><span class="rotulo">Saldo devedor</span><span class="valor">${brl(c.saldo_devedor)}</span></div>
        <div class="card kpi"><span class="rotulo">Crédito disponível</span><span class="valor">${brl(Math.max(c.limite_credito - c.saldo_devedor, 0))}</span></div>
      </div>
      <p class="muted">${esc([c.cpf_cnpj, c.telefone, c.email, c.endereco].filter(Boolean).join(' · '))}</p>
      ${c.observacao ? `<p>${esc(c.observacao)}</p>` : ''}
      <h3>Compras</h3>
      <div data-vendas>${tabela(
        [
          { titulo: 'Nº', campo: 'id' },
          { titulo: 'Data', render: (v) => dataHoraBR(v.data) },
          { titulo: 'Operador', campo: 'operador' },
          { titulo: 'Total', classe: 'num', render: (v) => brl(v.total) },
          { titulo: 'Status', render: (v) => badgeStatus(v.status) },
        ],
        c.vendas,
        { id: (v) => v.id, linhaClasse: () => 'clicavel', vazio: 'Nenhuma compra.' }
      )}</div>
      <h3 class="mt">Crediário</h3>
      ${tabela(
        [
          { titulo: 'Descrição', campo: 'descricao' },
          { titulo: 'Vencimento', render: (p) => dataBR(p.vencimento) },
          { titulo: 'Valor', classe: 'num', render: (p) => brl(p.valor) },
          { titulo: 'Pagamento', render: (p) => (p.data_pagamento ? `${dataBR(p.data_pagamento)} · ${brl(p.valor_pago)}` : '') },
          { titulo: 'Status', render: (p) => badgeStatus(p.status === 'ABERTA' && p.vencimento < hoje() ? 'VENCIDA' : p.status) },
        ],
        c.parcelas,
        { vazio: 'Nenhuma parcela.' }
      )}`,
    aoAbrir: (ctx) =>
      on(ctx.body, 'click', '[data-vendas] tr[data-id]', (_e, tr) => {
        ctx.fechar('venda:' + tr.dataset.id);
      }),
  });
  if (typeof r === 'string' && r.startsWith('venda:')) {
    await abrirVenda(r.slice(6));
    return historicoCliente(id);
  }
}

export default async function (el, { rota }) {
  const cfg = CONFIG[rota];
  const editar = acessivel(cfg.permEditar);
  el.innerHTML = `
    <form class="toolbar" data-filtro>
      <div class="field"><label>Buscar</label><input type="search" name="q" placeholder="${rota === 'clientes' ? 'Nome, CPF/CNPJ ou telefone' : 'Nome ou CNPJ'}"></div>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar CSV</button>
      ${editar ? `<button type="button" class="btn btn-primary" data-novo>${icone('mais')} Novo ${cfg.singular}</button>` : ''}
    </form>
    <div data-lista></div>`;
  const form = el.querySelector('[data-filtro]');
  let linhas = [];

  async function carregar() {
    linhas = await api.get(cfg.rota + qs({ q: form.q.value.trim() }));
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        ...cfg.colunas,
        {
          titulo: '',
          classe: 'right',
          render: () =>
            `<div class="acoes">${rota === 'clientes' ? `<button class="btn btn-ghost btn-sm" data-hist title="Histórico">${icone('olho')} Histórico</button>` : ''}${
              editar
                ? `<button class="btn btn-ghost btn-icon btn-sm" data-editar title="Editar" aria-label="Editar">${icone('editar')}</button><button class="btn btn-ghost btn-icon btn-sm" data-excluir title="Excluir" aria-label="Excluir">${icone('lixo')}</button>`
                : ''
            }</div>`,
        },
      ],
      linhas,
      { id: (x) => x.id, vazio: `Nenhum ${cfg.singular} encontrado.` }
    );
  }

  async function editarRegistro(x = null) {
    const r = await formModal({
      titulo: x ? `Editar ${cfg.singular}` : `Novo ${cfg.singular}`,
      campos: cfg.campos(),
      valores: x || {},
      salvar: (d) => (x ? api.put(`${cfg.rota}/${x.id}`, d) : api.post(cfg.rota, d)),
    });
    if (r) {
      toast(x ? 'Cadastro atualizado.' : 'Cadastro criado.', 'ok');
      carregar();
    }
  }

  const lista = el.querySelector('[data-lista]');
  const achar = (b) => linhas.find((x) => x.id === Number(b.closest('tr').dataset.id));
  on(lista, 'click', '[data-editar]', (_e, b) => editarRegistro(achar(b)));
  on(lista, 'click', '[data-hist]', async (_e, b) => {
    await historicoCliente(achar(b).id);
    carregar();
  });
  on(lista, 'click', '[data-excluir]', async (_e, b) => {
    const x = achar(b);
    if (!(await confirmar(`Excluir "${esc(x.nome)}"?`, { perigo: true, texto: 'Excluir' }))) return;
    try {
      await api.del(`${cfg.rota}/${x.id}`);
      toast('Excluído.', 'ok');
      carregar();
    } catch (e) {
      toast(e.message, 'erro');
    }
  });
  el.querySelector('[data-novo]')?.addEventListener('click', () => editarRegistro());
  form.onsubmit = (e) => {
    e.preventDefault();
    carregar();
  };
  form.q.addEventListener('input', debounce(carregar, 300));
  el.querySelector('[data-csv]').onclick = () => exportarCSV(rota, cfg.csv, linhas);
  await carregar();
}
