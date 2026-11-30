import { api, esc, brl, num, qtd, pct, dataBR, nomeForma, pode } from '../core.js';

const kpi = (rotulo, valor, sub = '', classe = '') =>
  `<div class="card kpi ${classe}"><span class="rotulo">${esc(rotulo)}</span><span class="valor">${valor}</span><span class="sub">${sub}</span></div>`;

export default async function (el) {
  const d = await api.get('/dashboard');
  const max = Math.max(...d.grafico.map((g) => g.total), 1);
  const barras = d.grafico
    .map((g) => `<div class="b ${g.total ? '' : 'zero'}" style="height:${Math.max((g.total / max) * 100, 1.5)}%" title="${dataBR(g.dia)}: ${brl(g.total)} (${g.qtd} venda${g.qtd === 1 ? '' : 's'})"></div>`)
    .join('');

  let html = `<div class="grid grid-4">
    ${kpi('Vendas hoje', brl(d.hoje.total), `${d.hoje.qtd} venda${d.hoje.qtd === 1 ? '' : 's'} · ticket ${brl(d.hoje.ticket)}`)}
    ${kpi('Vendas no mês', brl(d.mes.total), `${d.mes.qtd} venda${d.mes.qtd === 1 ? '' : 's'} · ticket ${brl(d.mes.ticket)}`)}
    ${
      d.gerencial
        ? kpi('Lucro bruto no mês', brl(d.lucro_mes), `margem ${pct(d.margem_mes)}`, d.lucro_mes >= 0 ? 'bom' : 'alerta') +
          kpi('Estoque baixo', String(d.estoque_baixo.length), 'produtos no mínimo ou abaixo', d.estoque_baixo.length ? 'alerta' : '')
        : kpi('Ticket médio do mês', brl(d.mes.ticket), 'apenas as suas vendas') +
          `<div class="card kpi"><span class="rotulo">Atalho</span><a class="btn btn-primary mt" href="#/pdv">Ir para o PDV</a></div>`
    }
  </div>`;

  if (d.financeiro) {
    const f = d.financeiro;
    html += `<div class="grid grid-4 mt">
      ${kpi('A receber vencido', brl(f.receber.vencido.total), `${f.receber.vencido.qtd} conta(s)`, f.receber.vencido.qtd ? 'alerta' : '')}
      ${kpi('A receber em 7 dias', brl(f.receber.hoje.total + f.receber.proximos7.total), `${f.receber.hoje.qtd + f.receber.proximos7.qtd} conta(s), incluindo hoje`)}
      ${kpi('A pagar vencido', brl(f.pagar.vencido.total), `${f.pagar.vencido.qtd} conta(s)`, f.pagar.vencido.qtd ? 'alerta' : '')}
      ${kpi('A pagar em 7 dias', brl(f.pagar.hoje.total + f.pagar.proximos7.total), `${f.pagar.hoje.qtd + f.pagar.proximos7.qtd} conta(s), incluindo hoje`)}
    </div>`;
  }

  html += `<div class="card mt"><div class="card-head"><h3>Vendas dos últimos 30 dias${d.gerencial ? '' : ' (suas)'}</h3><span class="muted">${brl(d.grafico.reduce((s, g) => s + g.total, 0))}</span></div>
    <div class="barras">${barras}</div>
    <div class="barras-eixo"><span>${dataBR(d.grafico[0].dia)}</span><span>${dataBR(d.grafico[14].dia)}</span><span>${dataBR(d.grafico.at(-1).dia)}</span></div></div>`;

  if (d.gerencial) {
    const totPag = d.pagamentos_mes.reduce((s, p) => s + p.total, 0) || 1;
    html += `<div class="grid grid-3 mt">
      <div class="card"><h3>Top 5 produtos do mês</h3>${
        d.top_produtos.length
          ? `<ul class="lista-simples">${d.top_produtos.map((p) => `<li><span>${esc(p.descricao)}<br><small>${qtd(p.qtd)} vendidos</small></span><span class="num">${brl(p.total)}</span></li>`).join('')}</ul>`
          : '<p class="muted">Sem vendas no mês.</p>'
      }</div>
      <div class="card"><h3>Formas de pagamento do mês</h3>${
        d.pagamentos_mes.length
          ? `<ul class="lista-simples">${d.pagamentos_mes
              .map((p) => `<li style="display:block"><div style="display:flex;justify-content:space-between"><span>${esc(nomeForma(p.forma))}</span><span class="num">${brl(p.total)}</span></div><div class="barra-h"><span style="width:${(p.total / totPag) * 100}%"></span></div></li>`)
              .join('')}</ul>`
          : '<p class="muted">Sem vendas no mês.</p>'
      }</div>
      <div class="card"><div class="card-head"><h3>Estoque baixo</h3>${pode('produtos') ? '<a href="#/produtos?estoque_baixo=1" class="btn btn-sm">Ver todos</a>' : ''}</div>${
        d.estoque_baixo.length
          ? `<ul class="lista-simples">${d.estoque_baixo.map((p) => `<li><span>${esc(p.nome)}<br><small>mínimo ${qtd(p.estoque_minimo, p.unidade)} ${esc(p.unidade)}</small></span><span class="num badge ${p.estoque <= 0 ? 'danger' : 'warn'}">${qtd(p.estoque, p.unidade)} ${esc(p.unidade)}</span></li>`).join('')}</ul>`
          : '<p class="muted">Nenhum produto abaixo do mínimo.</p>'
      }</div>
    </div>`;
  }
  el.innerHTML = html;
}
