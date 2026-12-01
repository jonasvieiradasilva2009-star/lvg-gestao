// Assistente de entrada por XML da NF-e: o usuário revisa produto por produto
// (descrição, preço, markup, alíquota) vendo a prévia de imposto e lucro, e depois confirma a entrada.
import { api, esc, brl, num, qtd, parseNum, r2, modal, toast, escolher, previaPreco, estado, dataBR, addDias, hoje, on } from '../core.js';
import { lerNFe, unidadeVenda, fatorSugerido } from '../nfe.js';

const UNIDADES = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC'];
const ORIGEM = {
  vinculo: ['Já vinculado a este fornecedor', 'ok'],
  ean: ['Encontrado pelo código de barras', 'info'],
  null: ['Produto novo', 'warn'],
};

/** Abre o assistente. Retorna o resumo da importação ou null. */
export function entradaXmlModal() {
  let nota = null;
  let xmlBruto = '';
  let itens = []; // estado de cada item
  let passo = -1; // -1 = escolher arquivo; 0..n-1 = itens; n = resumo
  let fornecedorExistente = null;
  let categorias = [];
  let resultado = null;
  const markupPadrao = Number(estado.config.markup_padrao) || 50;

  const custoUnit = (s) => {
    const entrada = s.it.qCom * (Number(s.fator) || 0);
    return entrada > 0 ? s.it.custoTotal / entrada : 0;
  };
  const entradaQtd = (s) => Math.round(s.it.qCom * (Number(s.fator) || 0) * 1000) / 1000;

  function prepararItens(analise) {
    itens = nota.itens.map((it, k) => {
      const a = analise.itens[k] || {};
      const p = a.produto;
      const fator = a.fator ?? fatorSugerido(it);
      const s = {
        it,
        acao: p ? 'vincular' : 'novo',
        origem: a.origem ?? null,
        produto: p || null,
        nome: p ? p.nome : it.xProd,
        codigo_barras: (fator > 1 ? it.cEANTrib || it.cEAN : it.cEAN || it.cEANTrib) || '',
        categoria: p?.categoria || '',
        unidade: p ? p.unidade : unidadeVenda(fator > 1 ? it.uTrib : it.uCom),
        fator,
        aliquota: p?.aliquota_imposto ?? '',
        atualizar_custo: true,
      };
      s.preco = p ? p.preco_venda : r2(custoUnit(s) * (1 + markupPadrao / 100));
      return s;
    });
  }

  function validar(s) {
    if (s.acao === 'ignorar') return;
    if (s.acao === 'vincular' && !s.produto) throw new Error('Escolha o produto a vincular, ou mude para "Cadastrar novo".');
    if (!String(s.nome).trim()) throw new Error('Informe a descrição do produto.');
    if (!(Number(s.fator) > 0)) throw new Error('O fator de conversão deve ser maior que zero.');
    if (!(Number(s.preco) > 0)) throw new Error('Informe o preço de venda.');
    const un = s.acao === 'vincular' ? s.produto.unidade : s.unidade;
    if (un === 'UN' && !Number.isInteger(entradaQtd(s)))
      throw new Error(`A entrada daria ${num(entradaQtd(s), 3)} unidades. Produto vendido por unidade precisa de quantidade inteira: confira o fator.`);
  }

  return modal({
    titulo: 'Entrada por XML da NF-e',
    tamanho: 'lg',
    fecharFora: false,
    botoes: [],
    corpo: '<div data-assistente></div>',
    aoAbrir: (ctx) => {
      const box = ctx.el.querySelector('[data-assistente]');

      // ---------- Passo: arquivo ----------
      function telaArquivo(msg = '') {
        box.innerHTML = `
          <p style="margin-top:0">Escolha o arquivo <b>.xml</b> da nota de compra (o fornecedor envia por e-mail junto com o DANFE).
          Você vai revisar cada produto: descrição, preço de venda, markup e imposto, e no fim confirmar a entrada no estoque.</p>
          <input type="file" accept=".xml,text/xml,application/xml" data-xml aria-label="Arquivo XML da NF-e">
          ${msg ? `<div class="aviso danger mt">${msg}</div>` : ''}
          <div class="toolbar mt" style="margin-bottom:0"><span class="spacer"></span><button class="btn" data-sair>Cancelar</button></div>`;
        box.querySelector('[data-sair]').onclick = () => ctx.fechar(null);
        box.querySelector('[data-xml]').addEventListener('change', async (e) => {
          const arq = e.target.files[0];
          if (!arq) return;
          try {
            xmlBruto = await arq.text();
            nota = lerNFe(xmlBruto);
            box.innerHTML = '<p class="muted">Conferindo os produtos da nota...</p>';
            const [analise, cats] = await Promise.all([
              api.post('/nfe/analisar', { chave: nota.chave, cnpj: nota.emitente.cnpj, itens: nota.itens.map((i) => ({ cProd: i.cProd, cEAN: i.cEAN, cEANTrib: i.cEANTrib })) }),
              api.get('/categorias'),
            ]);
            categorias = cats;
            if (analise.importada) return telaArquivo(`Esta nota (nº ${esc(nota.numero)}) já foi importada em ${esc(dataBR(analise.importada.data))}${analise.importada.usuario ? ` por ${esc(analise.importada.usuario)}` : ''}.`);
            fornecedorExistente = analise.fornecedor;
            prepararItens(analise);
            passo = 0;
            desenhar();
          } catch (err) {
            telaArquivo(esc(err.message));
          }
        });
      }

      // ---------- Passo: item ----------
      function telaItem() {
        const s = itens[passo];
        const it = s.it;
        const n = itens.length;
        const [origemTxt, origemCls] = ORIGEM[s.origem];
        const p = s.produto;
        const linhaCusto = [
          `Produtos ${brl(it.vProd)}`,
          it.vDesc && `− desconto ${brl(it.vDesc)}`,
          it.vFrete && `+ frete ${brl(it.vFrete)}`,
          it.vSeg && `+ seguro ${brl(it.vSeg)}`,
          it.vOutro && `+ outras ${brl(it.vOutro)}`,
          it.vIPI && `+ IPI ${brl(it.vIPI)}`,
          it.vST && `+ ICMS-ST ${brl(it.vST)}`,
        ]
          .filter(Boolean)
          .join(' ');
        box.innerHTML = `
          <div class="passos"><span style="width:${((passo + 1) / (n + 1)) * 100}%"></span></div>
          <div class="card-head" style="margin-bottom:6px"><h3>Item ${passo + 1} de ${n}</h3><span class="badge ${origemCls}">${origemTxt}</span></div>
          <div class="previa" style="margin-bottom:12px">
            <div><b>${esc(it.xProd)}</b></div>
            <small class="muted">Cód. fornecedor ${esc(it.cProd)}${it.cEAN ? ` · EAN ${esc(it.cEAN)}` : ''}${it.NCM ? ` · NCM ${esc(it.NCM)}` : ''}${it.CFOP ? ` · CFOP ${esc(it.CFOP)}` : ''}</small>
            <div class="mt" style="margin-top:6px">${num(it.qCom, it.qCom % 1 ? 3 : 0)} ${esc(it.uCom)} × ${brl(it.vUnCom)} · <span class="muted">${linhaCusto}</span> = <b>custo total ${brl(it.custoTotal)}</b></div>
          </div>
          <div class="acao-item">
            <button class="btn ${s.acao === 'novo' ? 'ativo' : ''}" data-acao="novo">Cadastrar novo</button>
            <button class="btn ${s.acao === 'vincular' ? 'ativo' : ''}" data-acao="vincular">Vincular a produto existente</button>
            <button class="btn ${s.acao === 'ignorar' ? 'ativo' : ''}" data-acao="ignorar">Não dar entrada</button>
          </div>
          ${
            s.acao === 'ignorar'
              ? '<p class="muted">Este item não entra no estoque nem cria produto.</p>'
              : `
            ${
              s.acao === 'vincular'
                ? `<div class="linha-total" style="margin-bottom:8px"><span>${p ? `<b>${esc(p.codigo)} · ${esc(p.nome)}</b><br><small class="muted">estoque ${qtd(p.estoque, p.unidade)} ${esc(p.unidade)} · custo atual ${brl(p.preco_custo)} · preço atual ${brl(p.preco_venda)}</small>` : '<span class="muted">Nenhum produto escolhido.</span>'}</span><button class="btn btn-sm" data-trocar>${p ? 'Trocar produto' : 'Escolher produto'}</button></div>`
                : ''
            }
            <form class="form-grid" data-form-item data-proprio>
              <div class="field w8"><label>Descrição na loja *</label><input name="nome" value="${esc(s.nome)}" maxlength="120"></div>
              <div class="field w4"><label>Código de barras</label><input name="codigo_barras" value="${esc(s.acao === 'vincular' ? p?.codigo_barras || '' : s.codigo_barras)}" inputmode="numeric" ${s.acao === 'vincular' ? 'readonly' : ''}></div>
              <div class="field w4"><label>Categoria</label><input name="categoria" list="lista-cats" value="${esc(s.categoria)}" placeholder="Opcional"></div>
              <div class="field w4"><label>Unidade de venda</label><select name="unidade" ${s.acao === 'vincular' ? 'disabled' : ''}>${UNIDADES.map((u) => `<option ${u === (s.acao === 'vincular' ? p?.unidade : s.unidade) ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
              <div class="field w4"><label>Unidades de venda por ${esc(it.uCom || 'item')}</label><input name="fator" inputmode="decimal" value="${esc(String(s.fator).replace('.', ','))}"><span class="ajuda">Ex.: caixa com 12 → 12</span></div>
              <div class="field"><div class="linha-total" style="padding:0"><span>Entrada no estoque: <b data-entrada></b></span><span>Custo por unidade: <b data-custo></b>${s.acao === 'vincular' && p ? ` <small class="muted">(atual ${brl(p.preco_custo)})</small>` : ''}</span></div></div>
              <div class="field w4"><label>Markup sobre o custo (%)</label><input name="markup" inputmode="decimal"></div>
              <div class="field w4"><label>Preço de venda *</label><input name="preco" inputmode="decimal" value="${num(s.preco)}"></div>
              <div class="field w4"><label>Alíquota de imposto (%)</label><input name="aliquota" inputmode="decimal" value="${s.aliquota === '' || s.aliquota === null ? '' : esc(String(s.aliquota).replace('.', ','))}" placeholder="Padrão: ${esc(String(Number(estado.config.imposto_venda_pct) || 0).replace('.', ','))}%"></div>
              ${s.acao === 'vincular' ? `<div class="field"><label class="check"><input type="checkbox" name="atualizar_custo" ${s.atualizar_custo ? 'checked' : ''}> Atualizar o custo do produto com o desta nota</label></div>` : ''}
            </form>
            <datalist id="lista-cats">${categorias.map((c) => `<option value="${esc(c.nome)}">`).join('')}</datalist>
            <div class="mt" data-previa></div>`
          }
          <div class="toolbar mt" style="margin-bottom:0">
            <button class="btn" data-ant ${passo === 0 ? 'disabled' : ''}>← Anterior</button>
            <span class="spacer"></span>
            <button class="btn btn-ghost" data-sair>Cancelar</button>
            <button class="btn btn-primary" data-prox>${passo === n - 1 ? 'Revisar e concluir →' : 'Próximo →'}</button>
          </div>`;

        const form = box.querySelector('[data-form-item]');
        const atualizar = (origem) => {
          if (!form) return;
          const cu = custoUnit(s);
          const un = s.acao === 'vincular' ? p?.unidade || 'UN' : s.unidade;
          box.querySelector('[data-entrada]').textContent = `${qtd(entradaQtd(s), un === 'UN' ? 'UN' : 'KG')} ${un}`;
          box.querySelector('[data-custo]').textContent = brl(cu);
          if (origem === 'markup') {
            const m = parseNum(form.markup.value);
            if (!Number.isNaN(m)) {
              s.preco = r2(cu * (1 + m / 100));
              form.preco.value = num(s.preco);
            }
          } else {
            form.markup.value = cu > 0 ? num(((s.preco - cu) / cu) * 100, 1) : '';
          }
          box.querySelector('[data-previa]').innerHTML = previaPreco({ custo: cu, preco: s.preco, aliquota: s.aliquota === '' ? null : s.aliquota });
        };
        if (form) {
          form.addEventListener('submit', (e) => e.preventDefault());
          form.addEventListener('input', (e) => {
            const c = e.target.name;
            if (c === 'nome' || c === 'codigo_barras' || c === 'categoria') s[c] = e.target.value;
            if (c === 'fator') {
              s.fator = parseNum(e.target.value) || 0;
              // Produto novo mantém o markup; produto existente mantém o preço.
              if (s.acao === 'novo' && form.markup.value) return atualizar('markup');
            }
            if (c === 'preco') s.preco = r2(parseNum(e.target.value) || 0);
            if (c === 'aliquota') s.aliquota = e.target.value.trim() === '' ? '' : parseNum(e.target.value);
            atualizar(c === 'markup' ? 'markup' : 'outro');
          });
          form.addEventListener('change', (e) => {
            if (e.target.name === 'unidade') {
              s.unidade = e.target.value;
              atualizar('outro');
            }
            if (e.target.name === 'atualizar_custo') s.atualizar_custo = e.target.checked;
          });
          atualizar('outro');
        }
        box.querySelectorAll('[data-acao]').forEach(
          (b) =>
            (b.onclick = async () => {
              s.acao = b.dataset.acao;
              if (s.acao === 'vincular' && !s.produto) await trocarProduto(s);
              else if (s.acao === 'novo') {
                s.nome = s.nome || it.xProd;
              }
              desenhar();
            })
        );
        box.querySelector('[data-trocar]')?.addEventListener('click', async () => {
          await trocarProduto(s);
          desenhar();
        });
        box.querySelector('[data-ant]').onclick = () => {
          passo--;
          desenhar();
        };
        box.querySelector('[data-sair]').onclick = () => ctx.fechar(null);
        box.querySelector('[data-prox]').onclick = () => {
          try {
            validar(s);
            passo++;
            desenhar();
          } catch (e) {
            toast(e.message, 'erro');
          }
        };
        (form?.nome || box.querySelector('[data-prox]')).focus();
      }

      async function trocarProduto(s) {
        const p = await escolher({
          titulo: 'Vincular a qual produto?',
          buscar: (q) => api.get('/produtos?ativo=1&q=' + encodeURIComponent(q || s.it.xProd.split(' ')[0])).then((l) => l.slice(0, 50)),
          render: (x) => `<span><span class="nome">${esc(x.nome)}</span><br><small>${esc(x.codigo)}${x.codigo_barras ? ' · ' + esc(x.codigo_barras) : ''}</small></span><small class="num">${brl(x.preco_venda)}<br>${qtd(x.estoque, x.unidade)} ${esc(x.unidade)}</small>`,
        });
        if (!p) {
          if (!s.produto) s.acao = 'novo';
          return;
        }
        s.produto = p;
        s.acao = 'vincular';
        s.origem = s.origem ?? null;
        s.nome = p.nome;
        s.categoria = p.categoria || '';
        s.preco = p.preco_venda;
        s.aliquota = p.aliquota_imposto ?? '';
      }

      // ---------- Passo: resumo ----------
      function telaResumo() {
        const ativos = itens.filter((s) => s.acao !== 'ignorar');
        const dups = nota.duplicatas.filter((d) => d.valor > 0);
        const e = nota.emitente;
        box.innerHTML = `
          <div class="passos"><span style="width:100%"></span></div>
          <h3>Revisar e concluir</h3>
          <div class="grid grid-2">
            <div class="previa"><b>${esc(e.nome)}</b><br><small class="muted">CNPJ ${esc(e.cnpj)}</small><br>
              ${fornecedorExistente ? '<span class="badge ok">Fornecedor já cadastrado</span>' : '<span class="badge warn">Fornecedor será cadastrado</span>'}</div>
            <div class="previa">NF-e nº <b>${esc(nota.numero)}</b>${nota.serie ? ` série ${esc(nota.serie)}` : ''} · emitida em ${esc(dataBR(nota.emissao))}<br>
              Valor total da nota: <b>${brl(nota.total)}</b><br>
              <small class="muted">${itens.filter((s) => s.acao === 'novo').length} novo(s) · ${itens.filter((s) => s.acao === 'vincular').length} vinculado(s) · ${itens.filter((s) => s.acao === 'ignorar').length} sem entrada</small></div>
          </div>
          <div class="tbl-wrap mt"><table class="tbl"><thead><tr><th>#</th><th>Produto</th><th>Ação</th><th class="num">Entrada</th><th class="num">Custo un.</th><th class="num">Preço</th><th class="num">Margem líq.</th></tr></thead><tbody>
            ${itens
              .map((s, k) => {
                if (s.acao === 'ignorar') return `<tr class="inativo clicavel" data-ir="${k}"><td>${k + 1}</td><td>${esc(s.it.xProd)}</td><td>Sem entrada</td><td></td><td></td><td></td><td></td></tr>`;
                const cu = custoUnit(s);
                const aliq = s.aliquota === '' || s.aliquota === null ? Number(estado.config.imposto_venda_pct) || 0 : Number(s.aliquota);
                const lucro = s.preco - cu - (s.preco * aliq) / 100;
                const m = s.preco > 0 ? (lucro / s.preco) * 100 : 0;
                const un = s.acao === 'vincular' ? s.produto.unidade : s.unidade;
                return `<tr class="clicavel" data-ir="${k}"><td>${k + 1}</td><td>${esc(s.nome)}</td><td>${s.acao === 'novo' ? '<span class="badge warn">Novo</span>' : '<span class="badge info">Vinculado</span>'}</td>
                  <td class="num">${qtd(entradaQtd(s), un === 'UN' ? 'UN' : 'KG')} ${esc(un)}</td><td class="num">${num(cu)}</td><td class="num">${num(s.preco)}</td>
                  <td class="num" style="color:${m < 0 ? 'var(--danger)' : 'inherit'}">${num(m, 1)}%</td></tr>`;
              })
              .join('')}
          </tbody></table></div>
          <p class="muted" style="margin:6px 0 0">Clique em um item para voltar e ajustar.</p>
          <div class="mt">
            ${
              dups.length
                ? `<label class="check"><input type="checkbox" data-contas checked> Lançar ${dups.length} parcela(s) em contas a pagar: ${dups.map((d) => `${esc(dataBR(d.vencimento))} ${brl(d.valor)}`).join(' · ')}</label>`
                : `<label class="check"><input type="checkbox" data-contas> Lançar conta a pagar de ${brl(nota.total)} com vencimento em</label>
                   <input type="date" data-venc value="${addDias(hoje(), 30)}" style="max-width:180px">`
            }
          </div>
          <div class="toolbar mt" style="margin-bottom:0">
            <button class="btn" data-ant>← Voltar</button>
            <span class="spacer"></span>
            <button class="btn btn-ghost" data-sair>Cancelar</button>
            <button class="btn btn-primary btn-lg" data-confirmar ${ativos.length ? '' : 'disabled'}>Confirmar entrada</button>
          </div>`;
        on(box, 'click', '[data-ir]', (_e, tr) => {
          passo = Number(tr.dataset.ir);
          desenhar();
        });
        box.querySelector('[data-ant]').onclick = () => {
          passo = itens.length - 1;
          desenhar();
        };
        box.querySelector('[data-sair]').onclick = () => ctx.fechar(null);
        const btn = box.querySelector('[data-confirmar]');
        btn.focus();
        btn.onclick = async () => {
          for (const [k, s] of itens.entries()) {
            try {
              validar(s);
            } catch (e) {
              passo = k;
              desenhar();
              return toast(e.message, 'erro');
            }
          }
          const lancar = box.querySelector('[data-contas]').checked;
          const contas = !lancar ? [] : dups.length ? dups : [{ numero: '001', vencimento: box.querySelector('[data-venc]').value, valor: nota.total }];
          btn.disabled = true;
          try {
            resultado = await api.post('/nfe/importar', {
              xml: xmlBruto,
              chave: nota.chave,
              numero: nota.numero,
              serie: nota.serie,
              emissao: nota.emissao,
              valor_total: nota.total,
              fornecedor: e,
              contas,
              itens: itens.map((s) => ({
                acao: s.acao,
                produto_id: s.produto?.id,
                codigo_fornecedor: s.it.cProd,
                descricao_nota: s.it.xProd,
                nome: s.nome,
                codigo_barras: s.codigo_barras,
                categoria: s.categoria,
                unidade: s.unidade,
                ncm: s.it.NCM,
                quantidade: s.it.qCom,
                fator: Number(s.fator),
                custo_total: s.it.custoTotal,
                preco_venda: s.preco,
                aliquota_imposto: s.aliquota === '' ? null : s.aliquota,
                atualizar_custo: s.atualizar_custo,
              })),
            });
            ctx.fechar(resultado);
          } catch (err) {
            toast(err.message, 'erro');
            btn.disabled = false;
          }
        };
      }

      function desenhar() {
        if (passo < 0) return telaArquivo();
        if (passo >= itens.length) return telaResumo();
        telaItem();
      }
      desenhar();
    },
  }).then((r) => {
    if (r && typeof r === 'object' && 'criados' in r) {
      toast(`Nota lançada: ${r.criados} produto(s) novo(s), ${r.vinculados} atualizado(s)${r.contas ? `, ${r.contas} conta(s) a pagar` : ''}.`, 'ok');
      return r;
    }
    return null;
  });
}
