// Comprovante de venda (80 mm) e impressão via iframe.
import { esc, brl, qtd, num, dataHoraBR, dataBR, nomeForma, estado } from './core.js';

const CSS_CUPOM = `
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 12px/1.35 "Courier New", ui-monospace, monospace; color: #000; background: #fff; }
  .cupom { width: 74mm; max-width: 100%; margin: 0 auto; }
  .c { text-align: center; } .r { text-align: right; } .b { font-weight: bold; }
  .sep { border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 1px 0; }
  .grande { font-size: 15px; font-weight: bold; }
  h1 { font-size: 14px; margin: 0 0 2px; }
  .canc { border: 2px solid #000; padding: 4px; text-align: center; font-weight: bold; margin: 6px 0; }
`;

function cabecalho(cfg) {
  return `<div class="c">
    <h1>${esc(cfg.empresa_fantasia || cfg.empresa_nome || '')}</h1>
    ${cfg.empresa_fantasia && cfg.empresa_nome ? `<div>${esc(cfg.empresa_nome)}</div>` : ''}
    ${cfg.empresa_cnpj ? `<div>CNPJ: ${esc(cfg.empresa_cnpj)}</div>` : ''}
    ${cfg.empresa_endereco ? `<div>${esc(cfg.empresa_endereco)}</div>` : ''}
    ${cfg.empresa_telefone ? `<div>Tel: ${esc(cfg.empresa_telefone)}</div>` : ''}
  </div><div class="sep"></div>`;
}

export function cupomHtml(v, cfg = estado.config) {
  const descItens = v.itens.reduce((s, i) => s + i.desconto, 0);
  const pagoDinheiro = v.pagamentos.filter((p) => p.forma === 'DINHEIRO').reduce((s, p) => s + p.valor, 0);
  return `<div class="cupom">
    ${cabecalho(cfg)}
    <div class="c b">COMPROVANTE DE VENDA</div>
    <div class="c">Sem valor fiscal</div>
    <div class="sep"></div>
    <div>Venda nº ${v.id}<span style="float:right">${dataHoraBR(v.data)}</span></div>
    <div>Operador: ${esc(v.operador)}</div>
    ${v.cliente ? `<div>Cliente: ${esc(v.cliente)}${v.cliente_doc ? ` (${esc(v.cliente_doc)})` : ''}</div>` : ''}
    ${v.status === 'CANCELADA' ? `<div class="canc">VENDA CANCELADA<br>${dataHoraBR(v.cancelado_em)}<br>${esc(v.motivo_cancelamento || '')}</div>` : ''}
    <div class="sep"></div>
    <table>
      ${v.itens
        .map(
          (i, k) => `<tr><td colspan="2">${k + 1}. ${esc(i.codigo)} ${esc(i.descricao)}</td></tr>
          <tr><td>&nbsp;&nbsp;${qtd(i.quantidade, i.unidade)} ${esc(i.unidade)} x ${num(i.preco_unit)}${i.desconto ? ` (-${num(i.desconto)})` : ''}</td><td class="r">${num(i.total)}</td></tr>`
        )
        .join('')}
    </table>
    <div class="sep"></div>
    <table>
      <tr><td>Itens</td><td class="r">${v.itens.length}</td></tr>
      <tr><td>Subtotal</td><td class="r">${brl(v.subtotal + descItens)}</td></tr>
      ${descItens + v.desconto > 0 ? `<tr><td>Descontos</td><td class="r">-${brl(descItens + v.desconto)}</td></tr>` : ''}
      ${v.acrescimo > 0 ? `<tr><td>Acréscimo</td><td class="r">+${brl(v.acrescimo)}</td></tr>` : ''}
      <tr class="grande"><td>TOTAL</td><td class="r">${brl(v.total)}</td></tr>
    </table>
    <div class="sep"></div>
    <table>
      ${v.pagamentos.map((p) => `<tr><td>${esc(nomeForma(p.forma))}</td><td class="r">${brl(p.valor)}</td></tr>`).join('')}
      ${pagoDinheiro > 0 || v.troco > 0 ? `<tr class="b"><td>Troco</td><td class="r">${brl(v.troco)}</td></tr>` : ''}
    </table>
    ${
      v.parcelas?.length
        ? `<div class="sep"></div><div class="b">Crediário</div><table>${v.parcelas
            .map((p, k) => `<tr><td>Parcela ${k + 1}/${v.parcelas.length} - venc. ${dataBR(p.vencimento)}</td><td class="r">${brl(p.valor)}</td></tr>`)
            .join('')}</table><br><div class="c">______________________________<br>Assinatura do cliente</div>`
        : ''
    }
    <div class="sep"></div>
    <div class="c">${esc(cfg.cupom_rodape || '')}</div>
  </div>`;
}

export function fechamentoCaixaHtml(c, cfg = estado.config) {
  const r = c.resumo;
  const linha = (a, b) => `<tr><td>${a}</td><td class="r">${b}</td></tr>`;
  return `<div class="cupom">
    ${cabecalho(cfg)}
    <div class="c b">${c.status === 'FECHADO' ? 'FECHAMENTO' : 'RESUMO'} DE CAIXA nº ${c.id}</div>
    <div class="sep"></div>
    <div>Operador: ${esc(c.usuario)}</div>
    <div>Abertura: ${dataHoraBR(c.abertura)}</div>
    ${c.fechamento ? `<div>Fechamento: ${dataHoraBR(c.fechamento)}</div>` : ''}
    <div class="sep"></div>
    <table>
      ${linha('Vendas concluídas', r.vendas_qtd)}
      ${linha('Total vendido', brl(r.vendas_total))}
      ${linha('Canceladas', `${r.canceladas_qtd} (${brl(r.canceladas_total)})`)}
    </table>
    <div class="sep"></div><div class="b">Recebimentos</div>
    <table>${Object.entries(r.pagamentos).map(([f, v]) => linha(nomeForma(f), brl(v))).join('')}</table>
    <div class="sep"></div><div class="b">Dinheiro</div>
    <table>
      ${linha('Valor inicial', brl(c.valor_inicial))}
      ${linha('(+) Recebido em dinheiro', brl(r.pagamentos.DINHEIRO))}
      ${linha('(-) Troco', brl(r.troco))}
      ${linha('(+) Suprimentos', brl(r.suprimentos))}
      ${linha('(-) Sangrias', brl(r.sangrias))}
      <tr class="b"><td>(=) Esperado</td><td class="r">${brl(c.valor_esperado ?? r.dinheiro_esperado)}</td></tr>
      ${c.status === 'FECHADO' ? linha('Contado', brl(c.valor_informado)) + `<tr class="b"><td>Diferença</td><td class="r">${brl(c.diferenca)}</td></tr>` : ''}
    </table>
    ${r.movimentos.length ? `<div class="sep"></div><div class="b">Movimentações</div><table>${r.movimentos.map((m) => linha(`${dataHoraBR(m.data).slice(11)} ${m.tipo}${m.motivo ? ' - ' + esc(m.motivo) : ''}`, brl(m.valor))).join('')}</table>` : ''}
    ${c.observacao ? `<div class="sep"></div><div>Obs.: ${esc(c.observacao)}</div>` : ''}
    <br><div class="c">______________________________<br>Assinatura do operador</div>
  </div>`;
}

/** Imprime um HTML em um iframe oculto. */
export function imprimir(html, titulo = 'Comprovante') {
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(fr);
  const doc = fr.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS_CUPOM}</style></head><body>${html}</body></html>`);
  doc.close();
  setTimeout(() => {
    fr.contentWindow.focus();
    fr.contentWindow.print();
    setTimeout(() => fr.remove(), 1500);
  }, 150);
}

/** Imprime um documento HTML completo (ex.: DANFE NFC-e vindo da Focus NFe). */
export function imprimirDocumento(html) {
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(fr);
  const doc = fr.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  // Espera as imagens (QR Code) carregarem antes de imprimir.
  const imprimirJa = () => {
    fr.contentWindow.focus();
    fr.contentWindow.print();
    setTimeout(() => fr.remove(), 2000);
  };
  const imgs = [...doc.images].filter((i) => !i.complete);
  if (!imgs.length) return setTimeout(imprimirJa, 200);
  let faltam = imgs.length;
  const pronto = () => --faltam <= 0 && imprimirJa();
  imgs.forEach((i) => i.addEventListener('load', pronto) || i.addEventListener('error', pronto));
  setTimeout(() => faltam > 0 && ((faltam = 0), imprimirJa()), 4000);
}

/** Pré-visualização do comprovante dentro do app. */
export const cupomPreview = (html) =>
  `<iframe class="cupom-frame" title="Comprovante" srcdoc="${esc(
    `<!doctype html><html><head><meta charset="utf-8"><style>${CSS_CUPOM} body{padding:8px}</style></head><body>${html}</body></html>`
  )}"></iframe>`;
