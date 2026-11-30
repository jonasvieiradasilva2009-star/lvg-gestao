// Vendas: lista, comprovante, reimpressão e cancelamento.
import { api, esc, brl, qtd, num, dataHoraBR, dataBR, modal, formModal, tabela, on, pode, badgeStatus, nomeForma, camposPeriodo, exportarCSV, toast, qs, acessivel } from '../core.js';
import { cupomHtml, cupomPreview, imprimir } from '../cupom.js';
import { nfceAtiva, badgeNfce, painelNfceHtml, acaoNfce } from '../nfce-ui.js';

/** Abre o detalhe de uma venda. Retorna true se ela foi cancelada. */
export async function abrirVenda(id) {
  const v = await api.get('/vendas/' + id);
  const podeCancelar = acessivel('vendas.cancelar') && v.status === 'CONCLUIDA';
  const detalhes = `
    <div class="grid grid-2">
      <div>
        <p style="margin-top:0">${badgeStatus(v.status)} <span class="muted">${dataHoraBR(v.data)} · Operador: ${esc(v.operador)}${v.cliente ? ` · Cliente: ${esc(v.cliente)}` : ''}</span></p>
        ${v.status === 'CANCELADA' ? `<div class="aviso danger">Cancelada em ${dataHoraBR(v.cancelado_em)} por ${esc(v.cancelado_por_nome || '')}: ${esc(v.motivo_cancelamento || '')}</div>` : ''}
        ${tabela(
          [
            { titulo: 'Produto', render: (i) => `${esc(i.descricao)}<br><small>${esc(i.codigo)}</small>` },
            { titulo: 'Qtd', classe: 'num', render: (i) => `${qtd(i.quantidade, i.unidade)} ${esc(i.unidade)}` },
            { titulo: 'Preço', classe: 'num', render: (i) => num(i.preco_unit) },
            { titulo: 'Desc.', classe: 'num', render: (i) => (i.desconto ? num(i.desconto) : '') },
            { titulo: 'Total', classe: 'num', render: (i) => num(i.total) },
          ],
          v.itens
        )}
        <div class="mt">
          ${v.desconto ? `<div class="linha-total"><span>Desconto geral</span><span>-${brl(v.desconto)}</span></div>` : ''}
          ${v.acrescimo ? `<div class="linha-total"><span>Acréscimo</span><span>+${brl(v.acrescimo)}</span></div>` : ''}
          <div class="linha-total forte"><span>Total</span><span>${brl(v.total)}</span></div>
          ${v.pagamentos.map((p) => `<div class="linha-total"><span>${esc(nomeForma(p.forma))}</span><span>${brl(p.valor)}</span></div>`).join('')}
          ${v.troco ? `<div class="linha-total"><span>Troco</span><span>${brl(v.troco)}</span></div>` : ''}
        </div>
        ${painelNfceHtml(v)}
        ${
          v.parcelas.length
            ? `<h3 class="mt">Parcelas do crediário</h3>${tabela(
                [
                  { titulo: 'Descrição', campo: 'descricao' },
                  { titulo: 'Vencimento', render: (p) => dataBR(p.vencimento) },
                  { titulo: 'Valor', classe: 'num', render: (p) => brl(p.valor) },
                  { titulo: 'Status', render: (p) => badgeStatus(p.status) },
                ],
                v.parcelas
              )}`
            : ''
        }
      </div>
      <div>${cupomPreview(cupomHtml(v))}</div>
    </div>`;
  const r = await modal({
    titulo: `Venda nº ${v.id}`,
    tamanho: 'lg',
    corpo: detalhes,
    botoes: [
      ...(podeCancelar ? [{ texto: 'Cancelar venda', classe: 'btn-danger', valor: 'cancelar' }] : []),
      { texto: 'Imprimir comprovante', acao: () => (imprimir(cupomHtml(v), `Venda ${v.id}`), false) },
      { texto: 'Fechar', classe: 'btn-primary', valor: null },
    ],
    aoAbrir: (ctx) =>
      on(ctx.body, 'click', '[data-nfce]', async (_e, b) => {
        b.disabled = true;
        try {
          if (await acaoNfce(b.dataset.nfce, v)) ctx.fechar('nfce');
        } catch (e) {
          toast(e.message, 'erro');
        } finally {
          b.disabled = false;
        }
      }),
  });
  // Algo mudou na NFC-e: reabre a venda atualizada e avisa a lista para recarregar.
  if (r === 'nfce') {
    await abrirVenda(id);
    return true;
  }
  if (r !== 'cancelar') return false;
  const ok = await formModal({
    titulo: `Cancelar venda nº ${v.id}`,
    tamanho: 'sm',
    campos: [{ nome: 'motivo', rotulo: 'Motivo do cancelamento', tipo: 'textarea', obrigatorio: true, attrs: 'autofocus' }],
    extra: '<p class="muted mt">O estoque dos itens será devolvido e as parcelas de crediário em aberto serão canceladas.</p>',
    textoSalvar: 'Confirmar cancelamento',
    salvar: (d) => api.post(`/vendas/${v.id}/cancelar`, d),
  });
  if (ok) toast(`Venda nº ${v.id} cancelada.`, 'ok');
  return Boolean(ok);
}

export default async function (el) {
  const todos = pode('vendas.todos');
  const usuarios = todos && pode('usuarios') ? await api.get('/usuarios') : [];
  el.innerHTML = `
    <form class="toolbar" data-filtro>
      <div class="field"><label>Nº da venda</label><input name="id" inputmode="numeric" style="width:110px"></div>
      ${camposPeriodo()}
      <div class="field"><label>Status</label><select name="status"><option value="">Todos</option><option value="CONCLUIDA">Concluídas</option><option value="CANCELADA">Canceladas</option></select></div>
      ${nfceAtiva() ? '<div class="field"><label>NFC-e</label><select name="nfce"><option value="">Todas</option><option value="sem">Sem NFC-e autorizada</option><option value="autorizado">Com NFC-e autorizada</option></select></div>' : ''}
      ${usuarios.length ? `<div class="field"><label>Operador</label><select name="usuario_id"><option value="">Todos</option>${usuarios.map((u) => `<option value="${u.id}">${esc(u.nome)}</option>`).join('')}</select></div>` : ''}
      <button class="btn btn-primary">Filtrar</button>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar CSV</button>
    </form>
    <div class="grid grid-3 mb" data-resumo></div>
    <div data-lista></div>`;
  const form = el.querySelector('[data-filtro]');
  let linhas = [];

  async function carregar() {
    const f = Object.fromEntries(new FormData(form));
    if (f.id) {
      f.ini = '';
      f.fim = '';
    }
    linhas = await api.get('/vendas' + qs(f));
    const conc = linhas.filter((v) => v.status === 'CONCLUIDA');
    const tot = conc.reduce((s, v) => s + v.total, 0);
    el.querySelector('[data-resumo]').innerHTML = `
      <div class="card kpi"><span class="rotulo">Vendas concluídas</span><span class="valor">${conc.length}</span></div>
      <div class="card kpi"><span class="rotulo">Total</span><span class="valor">${brl(tot)}</span></div>
      <div class="card kpi"><span class="rotulo">Ticket médio</span><span class="valor">${brl(conc.length ? tot / conc.length : 0)}</span></div>`;
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        { titulo: 'Nº', campo: 'id' },
        { titulo: 'Data', render: (v) => dataHoraBR(v.data) },
        { titulo: 'Cliente', render: (v) => esc(v.cliente || '—') },
        { titulo: 'Operador', campo: 'operador' },
        { titulo: 'Pagamento', render: (v) => esc((v.formas || '').split(', ').map(nomeForma).join(', ')) },
        { titulo: 'Itens', classe: 'num', campo: 'itens_qtd' },
        { titulo: 'Total', classe: 'num', render: (v) => brl(v.total) },
        { titulo: 'Status', render: (v) => badgeStatus(v.status) },
        ...(nfceAtiva() || linhas.some((v) => v.nfce_status) ? [{ titulo: 'NFC-e', render: (v) => badgeNfce(v.nfce_status, v.nfce_numero) }] : []),
      ],
      linhas,
      { id: (v) => v.id, linhaClasse: (v) => 'clicavel' + (v.status === 'CANCELADA' ? ' inativo' : ''), vazio: 'Nenhuma venda encontrada.' }
    );
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    carregar();
  };
  on(el.querySelector('[data-lista]'), 'click', 'tr[data-id]', async (_e, tr) => {
    if (await abrirVenda(tr.dataset.id)) carregar();
  });
  el.querySelector('[data-csv]').onclick = () =>
    exportarCSV(
      'vendas',
      [
        { titulo: 'Número', campo: 'id' },
        { titulo: 'Data', valor: (v) => dataHoraBR(v.data) },
        { titulo: 'Cliente', campo: 'cliente' },
        { titulo: 'Operador', campo: 'operador' },
        { titulo: 'Formas de pagamento', valor: (v) => (v.formas || '').split(', ').map(nomeForma).join(', ') },
        { titulo: 'Subtotal', campo: 'subtotal' },
        { titulo: 'Desconto', campo: 'desconto' },
        { titulo: 'Acréscimo', campo: 'acrescimo' },
        { titulo: 'Total', campo: 'total' },
        { titulo: 'Troco', campo: 'troco' },
        { titulo: 'Status', campo: 'status' },
        { titulo: 'Motivo cancelamento', campo: 'motivo_cancelamento' },
      ],
      linhas
    );
  await carregar();
}
