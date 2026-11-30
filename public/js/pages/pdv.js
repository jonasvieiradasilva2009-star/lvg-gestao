// PDV (frente de caixa).
import { api, esc, brl, num, qtd, parseNum, r2, toast, erroToast, modal, formModal, escolher, debounce, on, estado, nomeForma, confirmar, pode } from '../core.js';
import { cupomHtml, cupomPreview, imprimir } from '../cupom.js';
import { nfceAtiva, emitirNfceModal } from '../nfce-ui.js';
import { abrirCaixaModal } from './caixa.js';

const FORMAS = ['DINHEIRO', 'CREDITO', 'DEBITO', 'PIX', 'CREDIARIO'];
const chave = () => 'pdv_carrinho_' + estado.usuario.id;
const vazio = () => ({ itens: [], cliente: null, descTipo: 'R$', descValor: 0, acrescimo: 0 });

function carregar() {
  try {
    const c = JSON.parse(localStorage.getItem(chave()));
    if (c && Array.isArray(c.itens)) return { ...vazio(), ...c };
  } catch {}
  return vazio();
}
function salvar(c) {
  try {
    if (c.itens.length || c.cliente) localStorage.setItem(chave(), JSON.stringify(c));
    else localStorage.removeItem(chave());
  } catch {}
}

function totais(c) {
  const bruto = r2(c.itens.reduce((s, i) => s + r2(i.quantidade * i.preco), 0));
  const descItens = r2(c.itens.reduce((s, i) => s + (i.desconto || 0), 0));
  const subtotal = r2(bruto - descItens);
  const desconto = c.descTipo === '%' ? r2((subtotal * (c.descValor || 0)) / 100) : r2(c.descValor || 0);
  const total = r2(subtotal - desconto + (c.acrescimo || 0));
  return { bruto, descItens, subtotal, desconto, acrescimo: r2(c.acrescimo || 0), total };
}

export default async function (el) {
  let caixa = await api.get('/caixa/atual');
  if (!caixa) {
    el.innerHTML = `<div class="card pdv-vazio" style="max-width:520px;margin:40px auto">
      <h2>O caixa está fechado</h2><p>Para vender, abra o caixa informando o valor inicial (fundo de troco).</p>
      <button class="btn btn-primary btn-lg" data-abrir>Abrir caixa</button></div>`;
    el.querySelector('[data-abrir]').onclick = async () => {
      if (await abrirCaixaModal()) location.reload();
    };
    el.querySelector('[data-abrir]').focus();
    return;
  }

  let c = carregar();
  let sugestoes = [];
  let sel = 0;
  let ocupado = false;

  el.innerHTML = `
    <div class="pdv">
      <div class="card">
        <div class="pdv-busca">
          <input type="search" data-busca placeholder="Código de barras, código ou nome do produto  (ex.: 3*7891000315507)" autocomplete="off" aria-label="Buscar produto">
          <div class="sugestoes hidden" data-sug></div>
        </div>
        <div class="mt" data-carrinho></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Venda</h3><span class="badge info">Caixa nº ${caixa.id}</span></div>
        <div data-cliente></div>
        <div class="mt" data-totais></div>
        <button class="btn btn-primary btn-lg btn-block mt" data-finalizar>Finalizar <kbd>F10</kbd></button>
        <div class="grid grid-2 mt" style="gap:8px">
          <button class="btn" data-desconto>Desconto <kbd>F6</kbd></button>
          <button class="btn" data-cancelar>Cancelar <kbd>F9</kbd></button>
        </div>
        <div class="atalhos"><span><kbd>F2</kbd> buscar</span><span><kbd>F3</kbd> cliente</span><span><kbd>F6</kbd> desconto</span><span><kbd>F9</kbd> cancelar</span><span><kbd>F10</kbd> finalizar</span></div>
      </div>
    </div>`;

  const inp = el.querySelector('[data-busca]');
  const boxSug = el.querySelector('[data-sug]');
  const boxCar = el.querySelector('[data-carrinho]');

  function desenhar() {
    salvar(c);
    const t = totais(c);
    boxCar.innerHTML = c.itens.length
      ? `<div class="tbl-wrap carrinho"><table class="tbl"><thead><tr><th>#</th><th>Produto</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Desc. R$</th><th class="num">Total</th><th></th></tr></thead><tbody>
        ${c.itens
          .map(
            (i, k) => `<tr data-k="${k}">
            <td class="muted">${k + 1}</td>
            <td><div class="item-nome">${esc(i.nome)}</div><small>${esc(i.codigo)} · ${esc(i.unidade)}</small></td>
            <td class="num"><input data-campo="quantidade" inputmode="decimal" value="${esc(qtd(i.quantidade, i.unidade))}" aria-label="Quantidade"></td>
            <td class="num">${num(i.preco)}</td>
            <td class="num"><input data-campo="desconto" inputmode="decimal" value="${i.desconto ? num(i.desconto) : ''}" placeholder="0,00" aria-label="Desconto do item"></td>
            <td class="num"><b>${num(r2(i.quantidade * i.preco) - (i.desconto || 0))}</b></td>
            <td><button class="btn btn-ghost btn-icon btn-sm" data-remover title="Remover item" aria-label="Remover item">✕</button></td></tr>`
          )
          .join('')}</tbody></table></div>`
      : `<div class="pdv-vazio"><h3>Nenhum item na venda</h3><p>Passe o leitor de código de barras ou digite o nome do produto.</p></div>`;

    el.querySelector('[data-cliente]').innerHTML = c.cliente
      ? `<div class="linha-total"><span>Cliente: <b>${esc(c.cliente.nome)}</b></span><span><button class="btn btn-sm" data-cli>Trocar <kbd>F3</kbd></button> <button class="btn btn-sm btn-ghost" data-tirar-cli aria-label="Remover cliente">✕</button></span></div>`
      : `<button class="btn btn-block" data-cli>Informar cliente <kbd>F3</kbd></button>`;

    el.querySelector('[data-totais]').innerHTML = `
      <div class="linha-total"><span>Itens</span><span>${c.itens.length}</span></div>
      <div class="linha-total"><span>Subtotal</span><span>${brl(t.bruto)}</span></div>
      ${t.descItens ? `<div class="linha-total"><span>Desconto nos itens</span><span>-${brl(t.descItens)}</span></div>` : ''}
      ${t.desconto ? `<div class="linha-total"><span>Desconto geral${c.descTipo === '%' ? ` (${num(c.descValor, 2)}%)` : ''}</span><span>-${brl(t.desconto)}</span></div>` : ''}
      ${t.acrescimo ? `<div class="linha-total"><span>Acréscimo</span><span>+${brl(t.acrescimo)}</span></div>` : ''}
      <div class="linha-total forte"><span>TOTAL</span><span></span></div>
      <div class="pdv-total">${brl(t.total)}</div>`;
    el.querySelector('[data-finalizar]').disabled = !c.itens.length;
  }

  // ---------- Busca ----------
  function fecharSug() {
    sugestoes = [];
    boxSug.classList.add('hidden');
  }
  function desenharSug() {
    if (!sugestoes.length) return fecharSug();
    boxSug.innerHTML = sugestoes
      .map(
        (p, i) => `<div data-i="${i}" class="${i === sel ? 'sel' : ''}"><span><span class="nome">${esc(p.nome)}</span><br><small>${esc(p.codigo)}${p.codigo_barras ? ' · ' + esc(p.codigo_barras) : ''} · estoque ${qtd(p.estoque, p.unidade)} ${esc(p.unidade)}</small></span><b class="num">${brl(p.preco_venda)}</b></div>`
      )
      .join('');
    boxSug.classList.remove('hidden');
    boxSug.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }
  function separar(valor) {
    const m = /^(\d+(?:[.,]\d+)?)\s*\*\s*(.+)$/.exec(valor.trim());
    return m ? { mult: parseNum(m[1]), termo: m[2].trim() } : { mult: null, termo: valor.trim() };
  }
  const sugerir = debounce(async () => {
    const { termo } = separar(inp.value);
    if (termo.length < 2) return fecharSug();
    try {
      const r = await api.get('/produtos/busca?termo=' + encodeURIComponent(termo));
      if (separar(inp.value).termo !== termo) return;
      sugestoes = r;
      sel = 0;
      desenharSug();
    } catch (e) {
      erroToast(e);
    }
  }, 250);

  function adicionar(p, mult) {
    let q = mult ?? 1;
    if (!(q > 0)) return toast('Quantidade inválida', 'erro');
    if (p.unidade === 'UN' && !Number.isInteger(q)) return toast(`"${p.nome}" é vendido por unidade: use quantidade inteira`, 'erro');
    const ex = c.itens.find((i) => i.produto_id === p.id && !i.desconto);
    if (ex) ex.quantidade = Math.round((ex.quantidade + q) * 1000) / 1000;
    else c.itens.push({ produto_id: p.id, codigo: p.codigo, nome: p.nome, unidade: p.unidade, preco: p.preco_venda, quantidade: q, desconto: 0 });
    const total = c.itens.filter((i) => i.produto_id === p.id).reduce((s, i) => s + i.quantidade, 0);
    if (total > p.estoque && estado.config.permitir_estoque_negativo !== '1') toast(`Atenção: estoque de "${p.nome}" é ${qtd(p.estoque, p.unidade)} ${p.unidade}`, 'erro');
    inp.value = '';
    fecharSug();
    desenhar();
    inp.focus();
  }

  async function confirmarBusca() {
    const { mult, termo } = separar(inp.value);
    if (!termo) return;
    if (!boxSug.classList.contains('hidden') && sugestoes[sel]) return adicionar(sugestoes[sel], mult);
    try {
      const r = await api.get('/produtos/busca?termo=' + encodeURIComponent(termo));
      const exato = r.find((p) => p.codigo_barras === termo || p.codigo === termo);
      if (exato) return adicionar(exato, mult);
      if (r.length === 1) return adicionar(r[0], mult);
      if (!r.length) {
        toast(`Produto não encontrado: ${termo}`, 'erro');
        inp.select();
        return;
      }
      sugestoes = r;
      sel = 0;
      desenharSug();
    } catch (e) {
      erroToast(e);
    }
  }

  inp.addEventListener('input', sugerir);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && sugestoes.length) { sel = (sel + 1) % sugestoes.length; desenharSug(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && sugestoes.length) { sel = (sel - 1 + sugestoes.length) % sugestoes.length; desenharSug(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); confirmarBusca(); }
    else if (e.key === 'Escape') fecharSug();
  });
  on(boxSug, 'mousedown', '[data-i]', (e, it) => {
    e.preventDefault();
    adicionar(sugestoes[Number(it.dataset.i)], separar(inp.value).mult);
  });
  inp.addEventListener('blur', () => setTimeout(fecharSug, 150));

  // ---------- Carrinho ----------
  on(boxCar, 'change', 'input[data-campo]', (_e, input) => {
    const k = Number(input.closest('tr').dataset.k);
    const it = c.itens[k];
    const v = parseNum(input.value || '0');
    if (input.dataset.campo === 'quantidade') {
      if (!(v > 0)) toast('Quantidade deve ser maior que zero', 'erro');
      else if (it.unidade === 'UN' && !Number.isInteger(v)) toast('Produto vendido por unidade: use quantidade inteira', 'erro');
      else it.quantidade = Math.round(v * 1000) / 1000;
    } else {
      const max = r2(it.quantidade * it.preco);
      if (!(v >= 0)) toast('Desconto inválido', 'erro');
      else if (v > max) toast('Desconto maior que o valor do item', 'erro');
      else it.desconto = r2(v);
    }
    desenhar();
  });
  on(boxCar, 'keydown', 'input[data-campo]', (e, input) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
      inp.focus();
    }
  });
  on(boxCar, 'click', '[data-remover]', (_e, b) => {
    c.itens.splice(Number(b.closest('tr').dataset.k), 1);
    desenhar();
    inp.focus();
  });

  // ---------- Cliente ----------
  async function escolherCliente() {
    const cli = await escolher({
      titulo: 'Cliente da venda',
      buscar: (q) => api.get('/clientes?q=' + encodeURIComponent(q)),
      render: (x) => `<span><span class="nome">${esc(x.nome)}</span><br><small>${esc(x.cpf_cnpj || '')} ${esc(x.telefone || '')}</small></span><small class="num">limite ${brl(x.limite_credito)}<br>em aberto ${brl(x.saldo_devedor)}</small>`,
      novo: true
        ? () =>
            formModal({
              titulo: 'Cadastro rápido de cliente',
              campos: [
                { nome: 'nome', rotulo: 'Nome', obrigatorio: true },
                { nome: 'cpf_cnpj', rotulo: 'CPF/CNPJ', largura: 'w6' },
                { nome: 'telefone', rotulo: 'Telefone', largura: 'w6' },
                ...(pode('vendas.todos') ? [{ nome: 'limite_credito', rotulo: 'Limite de crédito', tipo: 'money', largura: 'w6' }] : []),
              ],
              salvar: (d) => api.post('/clientes', d),
            })
        : null,
    });
    if (cli) {
      c.cliente = { id: cli.id, nome: cli.nome };
      desenhar();
    }
    inp.focus();
  }
  on(el, 'click', '[data-cli]', escolherCliente);
  on(el, 'click', '[data-tirar-cli]', () => {
    c.cliente = null;
    desenhar();
  });

  // ---------- Desconto ----------
  async function descontoGeral() {
    if (!c.itens.length) return;
    const r = await formModal({
      titulo: 'Desconto e acréscimo',
      tamanho: 'sm',
      campos: [
        { nome: 'descTipo', rotulo: 'Tipo de desconto', tipo: 'select', opcoes: [['R$', 'Em reais (R$)'], ['%', 'Percentual (%)']], largura: 'w6' },
        { nome: 'descValor', rotulo: 'Desconto', tipo: 'number', largura: 'w6', attrs: 'autofocus' },
        { nome: 'acrescimo', rotulo: 'Acréscimo (R$)', tipo: 'money' },
      ],
      valores: { descTipo: c.descTipo, descValor: c.descValor || '', acrescimo: c.acrescimo || '' },
      textoSalvar: 'Aplicar',
      extra: estado.usuario.perfil === 'caixa' ? `<p class="muted mt">Desconto máximo permitido para o operador de caixa: ${esc(estado.config.desconto_max_caixa)}%.</p>` : '',
      salvar: (d) => {
        const v = d.descValor ?? 0;
        if (v < 0 || (d.descTipo === '%' && v > 100)) throw new Error('Desconto inválido');
        const prov = { ...c, descTipo: d.descTipo, descValor: v, acrescimo: d.acrescimo ?? 0 };
        if (prov.acrescimo < 0) throw new Error('Acréscimo inválido');
        const t = totais(prov);
        if (t.desconto > t.subtotal) throw new Error('Desconto maior que o subtotal');
        Object.assign(c, { descTipo: prov.descTipo, descValor: prov.descValor, acrescimo: prov.acrescimo });
      },
    });
    if (r) desenhar();
    inp.focus();
  }
  el.querySelector('[data-desconto]').onclick = descontoGeral;

  // ---------- Cancelar ----------
  async function cancelarVenda() {
    if (!c.itens.length && !c.cliente) return;
    if (await confirmar('Cancelar a venda atual e limpar todos os itens?', { titulo: 'Cancelar venda', texto: 'Sim, cancelar', perigo: true })) {
      c = vazio();
      desenhar();
    }
    inp.focus();
  }
  el.querySelector('[data-cancelar]').onclick = cancelarVenda;

  // ---------- Pagamento ----------
  async function finalizar() {
    if (!c.itens.length || ocupado) return;
    const t = totais(c);
    const pags = [];
    let forma = 'DINHEIRO';
    const venda = await new Promise((resolve) => {
      modal({
        titulo: 'Pagamento',
        tamanho: 'lg',
        fecharFora: false,
        corpo: `
          <div class="grid grid-2">
            <div>
              <div class="formas">${FORMAS.map((f, i) => `<button type="button" class="btn" data-forma="${f}">${esc(nomeForma(f))}<kbd>Alt+${i + 1}</kbd></button>`).join('')}</div>
              <form data-form-pag data-proprio class="form-grid">
                <div class="field w8"><label for="pg_valor">Valor</label><input id="pg_valor" name="valor" inputmode="decimal" autocomplete="off" style="font-size:20px;min-height:46px"></div>
                <div class="field w4 hidden" data-parc><label for="pg_parc">Parcelas</label><select id="pg_parc" name="parcelas">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}x</option>`).join('')}</select></div>
                <div class="field"><button class="btn btn-block" type="submit">Adicionar pagamento <kbd>Enter</kbd></button></div>
              </form>
              <div class="mt" data-lista-pag></div>
            </div>
            <div>
              <div class="linha-total"><span>Total da venda</span><b>${brl(t.total)}</b></div>
              <div class="linha-total"><span>Pago</span><span data-pago></span></div>
              <div class="linha-total forte"><span data-rot-rest>Falta</span><span data-rest></span></div>
              <div class="troco-grande mt hidden" data-troco><div>TROCO</div><div class="valor"></div></div>
              ${c.cliente ? `<p class="muted">Cliente: ${esc(c.cliente.nome)}</p>` : '<p class="muted">Sem cliente informado (necessário para crediário).</p>'}
            </div>
          </div>`,
        botoes: [
          { texto: 'Voltar', valor: null },
          {
            texto: 'Confirmar venda <kbd>F10</kbd>',
            classe: 'btn-primary btn-lg',
            acao: async () => {
              const pago = r2(pags.reduce((s, p) => s + p.valor, 0));
              if (pago < t.total) throw new Error('O valor pago é menor que o total');
              ocupado = true;
              try {
                const v = await api.post('/vendas', {
                  cliente_id: c.cliente?.id || null,
                  desconto: t.desconto,
                  acrescimo: t.acrescimo,
                  itens: c.itens.map((i) => ({ produto_id: i.produto_id, quantidade: i.quantidade, desconto: i.desconto || 0 })),
                  pagamentos: pags,
                });
                resolve(v);
                return v;
              } finally {
                ocupado = false;
              }
            },
          },
        ],
        aoAbrir: (ctx) => {
          const m = ctx.el;
          const form = m.querySelector('[data-form-pag]');
          const valor = form.valor;
          const btnConf = m.querySelector('.modal-foot .btn-primary');
          const atualizar = () => {
            const pago = r2(pags.reduce((s, p) => s + p.valor, 0));
            const rest = r2(t.total - pago);
            m.querySelectorAll('[data-forma]').forEach((b) => b.classList.toggle('ativo', b.dataset.forma === forma));
            m.querySelector('[data-parc]').classList.toggle('hidden', forma !== 'CREDIARIO');
            m.querySelector('[data-pago]').textContent = brl(pago);
            m.querySelector('[data-rest]').textContent = brl(Math.max(rest, 0));
            const tr = m.querySelector('[data-troco]');
            tr.classList.toggle('hidden', rest >= 0 || !pags.length);
            tr.querySelector('.valor').textContent = brl(-rest);
            m.querySelector('[data-rot-rest]').textContent = rest > 0 ? 'Falta' : 'Falta (quitado)';
            m.querySelector('[data-lista-pag]').innerHTML = pags.length
              ? `<ul class="lista-simples">${pags
                  .map((p, i) => `<li><span>${esc(nomeForma(p.forma))}${p.parcelas > 1 ? ` (${p.parcelas}x)` : ''}</span><span>${brl(p.valor)} <button type="button" class="btn btn-ghost btn-sm" data-tirar="${i}" aria-label="Remover pagamento">✕</button></span></li>`)
                  .join('')}</ul>`
              : '<p class="muted">Escolha a forma, confira o valor e pressione Enter. Pode combinar várias formas.</p>';
            btnConf.disabled = rest > 0;
            if (rest > 0) valor.value = num(rest);
            else valor.value = '';
          };
          const escolherForma = (f) => {
            forma = f;
            atualizar();
            valor.focus();
            valor.select();
          };
          m.querySelectorAll('[data-forma]').forEach((b) => (b.onclick = () => escolherForma(b.dataset.forma)));
          on(m, 'click', '[data-tirar]', (_e, b) => {
            pags.splice(Number(b.dataset.tirar), 1);
            atualizar();
            valor.focus();
          });
          form.onsubmit = (e) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            const pago = r2(pags.reduce((s, p) => s + p.valor, 0));
            const rest = r2(t.total - pago);
            if (!valor.value.trim() && rest <= 0) return btnConf.click();
            const v = r2(parseNum(valor.value));
            if (!(v > 0)) return toast('Informe um valor válido', 'erro');
            if (forma !== 'DINHEIRO' && v > rest + 0.001) return toast('Só o pagamento em dinheiro pode gerar troco', 'erro');
            if (forma === 'CREDIARIO' && !c.cliente) return toast('Crediário exige um cliente. Feche e informe o cliente (F3).', 'erro');
            if (forma === 'CREDIARIO' && pags.some((p) => p.forma === 'CREDIARIO')) return toast('O crediário já foi adicionado', 'erro');
            const p = { forma, valor: v };
            if (forma === 'CREDIARIO') p.parcelas = Number(form.parcelas.value);
            pags.push(p);
            atualizar();
            if (r2(t.total - r2(pags.reduce((s, x) => s + x.valor, 0))) <= 0) btnConf.focus();
            else valor.focus();
          };
          m.addEventListener('keydown', (e) => {
            if (e.altKey && /^[1-5]$/.test(e.key)) {
              e.preventDefault();
              escolherForma(FORMAS[Number(e.key) - 1]);
            } else if (e.key === 'F10') {
              e.preventDefault();
              if (!btnConf.disabled) btnConf.click();
            }
          });
          atualizar();
          setTimeout(() => {
            valor.focus();
            valor.select();
          });
        },
      }).then((r) => {
        if (!r) resolve(null);
      });
    });
    if (!venda) return inp.focus();

    c = vazio();
    desenhar();
    await modal({
      titulo: `Venda nº ${venda.id} concluída`,
      corpo: `${venda.troco > 0 ? `<div class="troco-grande"><div>TROCO</div><div class="valor">${brl(venda.troco)}</div></div>` : ''}${cupomPreview(cupomHtml(venda))}`,
      botoes: [
        ...(nfceAtiva() ? [{ texto: 'Emitir NFC-e <kbd>F4</kbd>', classe: 'btn-emitir-nfce', acao: async () => !!(await emitirNfceModal(venda)) }] : []),
        { texto: 'Imprimir comprovante', acao: () => (imprimir(cupomHtml(venda)), false) },
        { texto: 'Nova venda <kbd>Enter</kbd>', classe: 'btn-primary', valor: true },
      ],
      aoAbrir: (ctx) =>
        ctx.el.addEventListener('keydown', (e) => {
          if (e.key === 'F4') {
            e.preventDefault();
            ctx.el.querySelector('.btn-emitir-nfce')?.click();
          }
        }),
    });
    inp.focus();
  }
  el.querySelector('[data-finalizar]').onclick = finalizar;

  // ---------- Atalhos ----------
  const teclas = (e) => {
    if (document.querySelector('.modal-fundo')) return;
    const mapa = { F2: () => inp.focus(), F3: escolherCliente, F6: descontoGeral, F9: cancelarVenda, F10: finalizar };
    if (mapa[e.key]) {
      e.preventDefault();
      mapa[e.key]();
    }
  };
  document.addEventListener('keydown', teclas);

  desenhar();
  inp.focus();
  return () => document.removeEventListener('keydown', teclas);
}
