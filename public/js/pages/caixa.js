// Caixa: abertura, sangria, suprimento, fechamento e histórico.
import { api, esc, brl, dataHoraBR, toast, modal, formModal, tabela, on, nomeForma, badgeStatus, camposPeriodo, addDias, hoje, qs } from '../core.js';
import { fechamentoCaixaHtml, cupomPreview, imprimir } from '../cupom.js';

export async function abrirCaixaModal() {
  return formModal({
    titulo: 'Abrir caixa',
    tamanho: 'sm',
    campos: [{ nome: 'valor_inicial', rotulo: 'Valor inicial em dinheiro (fundo de troco)', tipo: 'money', padrao: 0, attrs: 'autofocus' }],
    textoSalvar: 'Abrir caixa',
    salvar: async (d) => {
      const c = await api.post('/caixa/abrir', { valor_inicial: d.valor_inicial ?? 0 });
      toast('Caixa aberto.', 'ok');
      return c;
    },
  });
}

const linha = (a, b, forte) => `<div class="linha-total ${forte ? 'forte' : ''}"><span>${a}</span><span>${b}</span></div>`;

function resumoHtml(c) {
  const r = c.resumo;
  return `<div class="grid grid-3">
    <div>
      <h3>Vendas</h3>
      ${linha('Concluídas', r.vendas_qtd)}
      ${linha('Total vendido', brl(r.vendas_total))}
      ${linha('Canceladas', `${r.canceladas_qtd} (${brl(r.canceladas_total)})`)}
    </div>
    <div>
      <h3>Recebimentos</h3>
      ${Object.entries(r.pagamentos).map(([f, v]) => linha(esc(nomeForma(f)), brl(v))).join('')}
    </div>
    <div>
      <h3>Dinheiro em caixa</h3>
      ${linha('Valor inicial', brl(c.valor_inicial))}
      ${linha('(+) Dinheiro recebido', brl(r.pagamentos.DINHEIRO))}
      ${linha('(−) Troco', brl(r.troco))}
      ${linha('(+) Suprimentos', brl(r.suprimentos))}
      ${linha('(−) Sangrias', brl(r.sangrias))}
      ${linha('(=) Esperado', `<b>${brl(c.status === 'FECHADO' ? c.valor_esperado : r.dinheiro_esperado)}</b>`, true)}
      ${c.status === 'FECHADO' ? linha('Contado', brl(c.valor_informado)) + linha('Diferença', `<b style="color:${c.diferenca < 0 ? 'var(--danger)' : c.diferenca > 0 ? 'var(--warn)' : 'var(--ok)'}">${brl(c.diferenca)}</b>`) : ''}
    </div>
  </div>
  ${
    r.movimentos.length
      ? `<h3 class="mt">Movimentações</h3>${tabela(
          [
            { titulo: 'Hora', render: (m) => dataHoraBR(m.data) },
            { titulo: 'Tipo', render: (m) => `<span class="badge ${m.tipo === 'SANGRIA' ? 'warn' : 'info'}">${m.tipo === 'SANGRIA' ? 'Sangria' : 'Suprimento'}</span>` },
            { titulo: 'Motivo', campo: 'motivo' },
            { titulo: 'Usuário', campo: 'usuario' },
            { titulo: 'Valor', classe: 'num', render: (m) => brl(m.valor) },
          ],
          r.movimentos
        )}`
      : ''
  }`;
}

export async function verCaixa(id) {
  const c = await api.get('/caixas/' + id);
  await modal({
    titulo: `Caixa nº ${c.id} · ${c.usuario}`,
    tamanho: 'lg',
    corpo: `<p class="muted">Abertura: ${dataHoraBR(c.abertura)}${c.fechamento ? ` · Fechamento: ${dataHoraBR(c.fechamento)}` : ''} · ${badgeStatus(c.status)}</p>${resumoHtml(c)}${c.observacao ? `<p class="mt"><b>Observação:</b> ${esc(c.observacao)}</p>` : ''}`,
    botoes: [
      { texto: 'Imprimir', acao: () => (imprimir(fechamentoCaixaHtml(c), `Caixa ${c.id}`), false) },
      { texto: 'Fechar', classe: 'btn-primary', valor: null },
    ],
  });
}

export default async function (el) {
  el.innerHTML = `<div data-atual></div>
    <div class="card mt">
      <div class="card-head"><h3>Histórico de caixas</h3></div>
      <form class="toolbar" data-filtro>${camposPeriodo(addDias(hoje(), -30), hoje())}<button class="btn">Filtrar</button></form>
      <div data-hist></div>
    </div>`;

  async function desenharAtual() {
    const box = el.querySelector('[data-atual]');
    const c = await api.get('/caixa/atual');
    if (!c) {
      box.innerHTML = `<div class="card"><div class="card-head"><h3>Seu caixa está fechado</h3><button class="btn btn-primary" data-abrir>Abrir caixa</button></div><p class="muted" style="margin:0">Abra o caixa para começar a vender.</p></div>`;
      box.querySelector('[data-abrir]').onclick = async () => {
        if (await abrirCaixaModal()) {
          await desenharAtual();
          carregarHist();
        }
      };
      return;
    }
    box.innerHTML = `<div class="card">
      <div class="card-head"><h3>Caixa nº ${c.id} aberto em ${dataHoraBR(c.abertura)}</h3>
        <div class="acoes" style="flex-wrap:wrap">
          <a class="btn" href="#/pdv">Ir para o PDV</a>
          <button class="btn" data-mov="SUPRIMENTO">Suprimento</button>
          <button class="btn" data-mov="SANGRIA">Sangria</button>
          <button class="btn" data-imp>Imprimir resumo</button>
          <button class="btn btn-danger" data-fechar>Fechar caixa</button>
        </div></div>
      ${resumoHtml(c)}</div>`;
    on(box, 'click', '[data-mov]', async (_e, b) => {
      const tipo = b.dataset.mov;
      const r = await formModal({
        titulo: tipo === 'SANGRIA' ? 'Sangria (retirada de dinheiro)' : 'Suprimento (entrada de dinheiro)',
        tamanho: 'sm',
        campos: [
          { nome: 'valor', rotulo: 'Valor', tipo: 'money', obrigatorio: true, attrs: 'autofocus' },
          { nome: 'motivo', rotulo: 'Motivo', placeholder: tipo === 'SANGRIA' ? 'Ex.: depósito bancário' : 'Ex.: reforço de troco' },
        ],
        extra: tipo === 'SANGRIA' ? `<p class="muted mt">Dinheiro esperado em caixa: <b>${brl(c.resumo.dinheiro_esperado)}</b></p>` : '',
        salvar: (d) => api.post('/caixa/movimento', { tipo, valor: d.valor, motivo: d.motivo }),
      });
      if (r) {
        toast(tipo === 'SANGRIA' ? 'Sangria registrada.' : 'Suprimento registrado.', 'ok');
        desenharAtual();
      }
    });
    box.querySelector('[data-imp]').onclick = () => imprimir(fechamentoCaixaHtml({ ...c, usuario: c.usuario }), `Caixa ${c.id}`);
    box.querySelector('[data-fechar]').onclick = async () => {
      const r = await formModal({
        titulo: 'Fechar caixa',
        tamanho: 'sm',
        campos: [
          { nome: 'valor_informado', rotulo: 'Dinheiro contado na gaveta', tipo: 'money', obrigatorio: true, attrs: 'autofocus' },
          { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea' },
        ],
        extra: `<p class="muted mt">Conte o dinheiro da gaveta e informe o valor. O sistema calcula a diferença em relação ao esperado.</p>`,
        textoSalvar: 'Fechar caixa',
        salvar: (d) => api.post('/caixa/fechar', d),
      });
      if (!r) return;
      await modal({
        titulo: `Caixa nº ${r.id} fechado`,
        corpo: `<div class="troco-grande" style="${r.diferenca < 0 ? 'background:var(--danger-soft);color:var(--danger)' : ''}"><div>DIFERENÇA</div><div class="valor">${brl(r.diferenca)}</div><div>Esperado ${brl(r.valor_esperado)} · Contado ${brl(r.valor_informado)}</div></div>${cupomPreview(fechamentoCaixaHtml(r))}`,
        botoes: [
          { texto: 'Imprimir', acao: () => (imprimir(fechamentoCaixaHtml(r), `Caixa ${r.id}`), false) },
          { texto: 'OK', classe: 'btn-primary', valor: true },
        ],
      });
      desenharAtual();
      carregarHist();
    };
  }

  const form = el.querySelector('[data-filtro]');
  async function carregarHist() {
    const lista = await api.get('/caixas' + qs({ ini: form.ini.value, fim: form.fim.value }));
    el.querySelector('[data-hist]').innerHTML = tabela(
      [
        { titulo: 'Nº', campo: 'id' },
        { titulo: 'Operador', campo: 'usuario' },
        { titulo: 'Abertura', render: (c) => dataHoraBR(c.abertura) },
        { titulo: 'Fechamento', render: (c) => dataHoraBR(c.fechamento) },
        { titulo: 'Vendas', classe: 'num', render: (c) => `${c.vendas_qtd} · ${brl(c.vendas_total)}` },
        { titulo: 'Diferença', classe: 'num', render: (c) => (c.diferenca === null ? '' : `<span style="color:${c.diferenca < 0 ? 'var(--danger)' : 'inherit'}">${brl(c.diferenca)}</span>`) },
        { titulo: 'Status', render: (c) => badgeStatus(c.status) },
      ],
      lista,
      { id: (c) => c.id, linhaClasse: () => 'clicavel', vazio: 'Nenhum caixa no período.' }
    );
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    carregarHist();
  };
  on(el.querySelector('[data-hist]'), 'click', 'tr[data-id]', (_e, tr) => verCaixa(tr.dataset.id));
  await desenharAtual();
  await carregarHist();
}
