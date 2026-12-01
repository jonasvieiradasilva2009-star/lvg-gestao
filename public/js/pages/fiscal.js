// Fiscal (contador): notas do período, XMLs guardados, planilha e pacote para o contador.
import { api, esc, brl, dataBR, tabela, on, qs, baixarArquivo, camposPeriodo, estado, toast, erroToast } from '../core.js';

const p2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
/** Primeiro e último dia do mês anterior. */
function mesAnterior() {
  const h = new Date();
  return [ymd(new Date(h.getFullYear(), h.getMonth() - 1, 1)), ymd(new Date(h.getFullYear(), h.getMonth(), 0))];
}

const SELO = { Autorizada: 'ok', Cancelada: 'danger', Denegada: 'danger', Pendente: 'warn' };
const xmlMarca = (tem) => (tem ? '<span style="color:var(--ok)" title="XML guardado">✓</span>' : '<span class="muted" title="XML não guardado">—</span>');
const kpi = (rotulo, r, cls = '') => `<div class="card kpi ${cls}"><span class="rotulo">${esc(rotulo)}</span><span class="valor">${r.qtd}</span><span class="sub">${brl(r.valor)}</span></div>`;
const chave = (l) => (l.chave ? `<span style="font-size:12px;word-break:break-all">${esc(l.chave)}</span>` : '—');

const COLUNAS = {
  vendas: [
    { titulo: 'Data', render: (l) => dataBR(l.data) },
    { titulo: 'Número', render: (l) => (l.numero ? `${esc(l.numero)}${l.serie ? ' / ' + esc(l.serie) : ''}` : '—') },
    { titulo: 'Venda', render: (l) => `#${esc(l.venda_id)}` },
    { titulo: 'Valor', classe: 'num', render: (l) => brl(l.valor) },
    {
      titulo: 'Situação',
      render: (l) => `<span class="badge ${SELO[l.situacao] || ''}">${esc(l.situacao)}</span>${l.situacao === 'Pendente' && l.mensagem ? `<div class="muted" style="font-size:12px">${esc(l.mensagem)}</div>` : ''}`,
    },
    { titulo: 'Chave de acesso', render: chave },
    { titulo: 'XML', classe: 'num', render: (l) => (['Autorizada', 'Cancelada', 'Denegada'].includes(l.situacao) ? xmlMarca(l.tem_xml) : '') },
  ],
  sem_nota: [
    { titulo: 'Data', render: (l) => dataBR(l.data) },
    { titulo: 'Venda', render: (l) => `#${esc(l.venda_id)}` },
    { titulo: 'Valor', classe: 'num', render: (l) => brl(l.valor) },
    { titulo: 'Operador', campo: 'operador' },
  ],
  entradas: [
    { titulo: 'Emissão', render: (l) => dataBR(l.emissao) },
    { titulo: 'Número', render: (l) => `${esc(l.numero)}${l.serie ? ' / ' + esc(l.serie) : ''}` },
    { titulo: 'Fornecedor', render: (l) => `${esc(l.fornecedor || '—')}${l.cnpj ? `<div class="muted" style="font-size:12px">${esc(l.cnpj)}</div>` : ''}` },
    { titulo: 'Valor', classe: 'num', render: (l) => brl(l.valor) },
    { titulo: 'Chave de acesso', render: chave },
    { titulo: 'XML', classe: 'num', render: (l) => xmlMarca(l.tem_xml) },
  ],
};
const ABAS = [
  ['vendas', 'Vendas (NFC-e)'],
  ['sem_nota', 'Vendas sem nota'],
  ['entradas', 'Notas de compra'],
];
const VAZIO = {
  vendas: 'Nenhuma NFC-e no período.',
  sem_nota: 'Todas as vendas do período têm nota.',
  entradas: 'Nenhuma nota de compra no período.',
};

export default async function (el) {
  const [ini, fim] = mesAnterior();
  let aba = 'vendas';
  let situacao = '';
  let dados = null;
  let periodo = { ini, fim };
  let buscando = false;
  let aviso = ''; // mensagem fixa do aviso amarelo após uma busca com sobras

  el.innerHTML = `
    <form class="toolbar" data-filtro>
      ${camposPeriodo(ini, fim)}
      <button class="btn btn-primary">Gerar</button>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar planilha (CSV)</button>
      <button type="button" class="btn" data-zip>Baixar pacote do contador (.zip)</button>
    </form>
    <div data-saida></div>`;
  const form = el.querySelector('[data-filtro]');
  const saida = el.querySelector('[data-saida]');
  const lerPeriodo = () => {
    const f = Object.fromEntries(new FormData(form));
    return { ini: f.ini, fim: f.fim };
  };

  function desenhar() {
    const d = dados;
    const r = d.resumo;
    const lista = d[aba].filter((l) => aba !== 'vendas' || !situacao || l.situacao === situacao);
    const podeBuscar = estado.config.nfce_habilitada === '1' || estado.config.nfce_habilitada === true;
    const n = d.xml_faltando;
    saida.innerHTML = `
      <p class="muted" style="margin-top:0">${esc(estado.config.empresa_fantasia || '')} · ${dataBR(d.ini)} a ${dataBR(d.fim)}</p>
      <div class="grid grid-3">
        ${kpi('Autorizadas', r.autorizadas, 'bom')}
        ${kpi('Canceladas', r.canceladas)}
        ${kpi('Pendentes', r.pendentes, r.pendentes.qtd ? 'alerta' : '')}
        ${r.denegadas.qtd > 0 ? kpi('Denegadas', r.denegadas, 'alerta') : ''}
        ${kpi('Vendas sem nota', r.sem_nota, r.sem_nota.qtd ? 'alerta' : '')}
        ${kpi('Notas de compra', r.entradas)}
      </div>
      ${
        n > 0
          ? `<div class="aviso warn mt"><span data-msg>${esc(aviso || `${n} ${n === 1 ? 'XML ainda não está guardado' : 'XMLs ainda não estão guardados'} no sistema.`)}</span>
              ${podeBuscar ? ' <button type="button" class="btn btn-sm" data-buscar>Buscar na Focus</button>' : ''}</div>`
          : ''
      }
      <div class="abas mt">${ABAS.map(([id, t]) => `<button type="button" data-aba="${id}" class="${id === aba ? 'ativo' : ''}">${esc(t)} (${d[id].length})</button>`).join('')}</div>
      ${
        aba === 'vendas'
          ? `<div class="field" style="max-width:220px;margin-bottom:12px"><label>Situação</label><select data-situacao>
              <option value="">Todas</option>${['Autorizada', 'Cancelada', 'Denegada', 'Pendente'].map((s) => `<option ${s === situacao ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`
          : ''
      }
      <div class="card">${tabela(COLUNAS[aba], lista, { vazio: VAZIO[aba] })}</div>`;
  }

  async function gerar(pedido = lerPeriodo()) {
    saida.innerHTML = '<p class="muted">Gerando...</p>';
    try {
      dados = await api.get('/fiscal/notas' + qs(pedido));
      periodo = pedido; // só vale depois de um Gerar bem-sucedido: é o que a busca e a exportação usam
      desenhar();
    } catch (e) {
      dados = null;
      saida.innerHTML = `<div class="aviso danger">${esc(e.message)}</div>`;
    }
  }

  async function buscarNaFocus() {
    if (buscando) return;
    buscando = true;
    const btn = el.querySelector('[data-buscar]');
    const msg = el.querySelector('[data-msg]');
    if (btn) btn.disabled = true;
    let baixados = 0;
    let falhas = 0;
    try {
      for (;;) {
        const r = await api.post('/fiscal/xml/buscar', periodo);
        baixados += r.baixados;
        falhas += r.falhas;
        if (msg) msg.textContent = `Baixados ${baixados}${falhas ? ` (${falhas} com falha)` : ''}…`;
        if (r.restantes <= 0 || r.baixados <= 0) break;
      }
    } catch (e) {
      erroToast(e);
    }
    // Recarrega sempre (também após erro no meio): mostra o que já foi guardado e limpa o texto de progresso.
    aviso = '';
    await gerar(periodo);
    const n = dados?.xml_faltando || 0;
    if (n > 0) {
      aviso = `${n} ${n === 1 ? 'não pôde ser baixado' : 'não puderam ser baixados'} agora; tente mais tarde.`;
      desenhar();
    }
    if (baixados > 0) toast(`${baixados} XML${baixados === 1 ? ' baixado' : 's baixados'}.`, 'ok');
    buscando = false;
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    aviso = '';
    gerar();
  };
  on(el, 'click', '[data-aba]', (_e, b) => {
    aba = b.dataset.aba;
    if (dados) desenhar();
  });
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-situacao]')) {
      situacao = e.target.value;
      desenhar();
    }
  });
  on(el, 'click', '[data-buscar]', buscarNaFocus);
  // A exportação usa o período do último Gerar, não o que está digitado agora; sem relatório gerado, gera primeiro.
  const exportar = async (rota, nome) => {
    if (!dados) await gerar();
    if (!dados) return;
    await baixarArquivo(rota + qs(periodo), nome);
  };
  el.querySelector('[data-csv]').onclick = () => exportar('/fiscal/notas.csv', 'notas.csv').catch(erroToast);
  el.querySelector('[data-zip]').onclick = () => exportar('/fiscal/exportar.zip', 'contador.zip').catch(erroToast);
  await gerar();
}
