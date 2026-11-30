// Produtos e categorias.
import { api, esc, brl, num, qtd, parseNum, r2, modal, formModal, tabela, on, pode, toast, confirmar, exportarCSV, debounce, qs, icone, acessivel, estado, previaPreco } from '../core.js';
import { importarProdutosModal } from './importar.js';
import { entradaXmlModal } from './entrada-xml.js';

const UNIDADES = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC'];
export const CSOSN_OPCOES = [
  ['102', '102 - Tributada pelo Simples sem crédito'],
  ['103', '103 - Isenção do ICMS por faixa de receita'],
  ['300', '300 - Imune'],
  ['400', '400 - Não tributada pelo Simples'],
  ['500', '500 - ICMS já cobrado por substituição (ST)'],
  ['101', '101 - Tributada com permissão de crédito'],
  ['201', '201 - Com crédito e cobrança de ICMS-ST'],
  ['202', '202 - Sem crédito e com cobrança de ICMS-ST'],
  ['203', '203 - Isenção por faixa e cobrança de ICMS-ST'],
  ['900', '900 - Outros'],
];
export const ORIGEM_OPCOES = [
  ['0', '0 - Nacional'],
  ['1', '1 - Estrangeira, importação direta'],
  ['2', '2 - Estrangeira, adquirida no mercado interno'],
  ['3', '3 - Nacional, conteúdo importado > 40% e ≤ 70%'],
  ['4', '4 - Nacional, processos produtivos básicos'],
  ['5', '5 - Nacional, conteúdo importado ≤ 40%'],
  ['6', '6 - Estrangeira, importação direta sem similar'],
  ['7', '7 - Estrangeira, mercado interno sem similar'],
  ['8', '8 - Nacional, conteúdo importado > 70%'],
];

export default async function (el, { params }) {
  const editar = acessivel('produtos.editar');
  let categorias = await api.get('/categorias');
  el.innerHTML = `
    <form class="toolbar" data-filtro>
      <div class="field"><label>Buscar</label><input type="search" name="q" placeholder="Nome, código ou código de barras"></div>
      <div class="field"><label>Categoria</label><select name="categoria_id"></select></div>
      <div class="field"><label>Situação</label><select name="ativo"><option value="1">Ativos</option><option value="0">Inativos</option><option value="">Todos</option></select></div>
      <label class="check"><input type="checkbox" name="estoque_baixo" ${params.get('estoque_baixo') ? 'checked' : ''}> Estoque baixo</label>
      <span class="spacer"></span>
      <button type="button" class="btn" data-csv>Exportar CSV</button>
      ${editar ? `<button type="button" class="btn" data-importar>Importar planilha</button><button type="button" class="btn" data-xml>Importar XML (NF-e)</button><button type="button" class="btn" data-cats>Categorias</button><button type="button" class="btn btn-primary" data-novo>${icone('mais')} Novo produto</button>` : ''}
    </form>
    <div data-lista></div>`;
  const form = el.querySelector('[data-filtro]');
  const preencherCats = () => {
    const atual = form.categoria_id.value;
    form.categoria_id.innerHTML = `<option value="">Todas</option>${categorias.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}`;
    form.categoria_id.value = atual;
  };
  preencherCats();
  let linhas = [];

  async function carregar() {
    const f = Object.fromEntries(new FormData(form));
    f.estoque_baixo = form.estoque_baixo.checked ? 1 : '';
    linhas = await api.get('/produtos' + qs(f));
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        { titulo: 'Código', render: (p) => `<span class="mono">${esc(p.codigo)}</span>${p.codigo_barras ? `<br><small class="mono">${esc(p.codigo_barras)}</small>` : ''}` },
        { titulo: 'Nome', render: (p) => `${esc(p.nome)}${p.ativo ? '' : ' <span class="badge">Inativo</span>'}` },
        { titulo: 'Categoria', render: (p) => esc(p.categoria || '—') },
        { titulo: 'Un.', campo: 'unidade' },
        ...(editar ? [{ titulo: 'Custo', classe: 'num', render: (p) => num(p.preco_custo) }] : []),
        { titulo: 'Preço', classe: 'num', render: (p) => `<b>${num(p.preco_venda)}</b>` },
        {
          titulo: 'Estoque',
          classe: 'num',
          render: (p) => `<span class="${p.estoque <= p.estoque_minimo ? `badge ${p.estoque <= 0 ? 'danger' : 'warn'}` : ''}">${qtd(p.estoque, p.unidade)}</span>`,
        },
        ...(editar
          ? [
              {
                titulo: '',
                classe: 'right',
                render: () =>
                  `<div class="acoes"><button class="btn btn-ghost btn-icon btn-sm" data-editar title="Editar" aria-label="Editar">${icone('editar')}</button><button class="btn btn-ghost btn-icon btn-sm" data-excluir title="Excluir" aria-label="Excluir">${icone('lixo')}</button></div>`,
              },
            ]
          : []),
      ],
      linhas,
      { id: (p) => p.id, linhaClasse: (p) => (p.ativo ? '' : 'inativo'), vazio: 'Nenhum produto encontrado.' }
    );
  }

  async function formProduto(p = null) {
    const novo = !p;
    const campos = [
      { nome: 'codigo', rotulo: 'Código interno', largura: 'w4', placeholder: novo ? 'Automático' : '' },
      { nome: 'codigo_barras', rotulo: 'Código de barras (EAN)', largura: 'w8', attrs: 'inputmode="numeric"' },
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, attrs: 'maxlength="120"' },
      { nome: 'categoria_id', rotulo: 'Categoria', tipo: 'select', largura: 'w8', opcoes: [['', 'Sem categoria'], ...categorias.map((c) => [c.id, c.nome])] },
      { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', largura: 'w4', opcoes: UNIDADES.map((u) => [u, u]) },
      { nome: 'preco_custo', rotulo: 'Preço de custo', tipo: 'money', largura: 'w4' },
      { nome: 'margem', rotulo: 'Markup sobre o custo (%)', tipo: 'number', largura: 'w4' },
      { nome: 'preco_venda', rotulo: 'Preço de venda', tipo: 'money', largura: 'w4', obrigatorio: true },
      { nome: 'ncm', rotulo: 'NCM', largura: 'w4', attrs: 'inputmode="numeric" maxlength="10"', placeholder: '8 dígitos' },
      {
        nome: 'aliquota_imposto',
        rotulo: 'Alíquota de imposto (%)',
        tipo: 'number',
        largura: 'w4',
        placeholder: `Padrão: ${String(Number(estado.config.imposto_venda_pct) || 0).replace('.', ',')}%`,
        ajuda: 'Vazio usa a alíquota padrão da loja',
      },
      {
        nome: 'csosn',
        rotulo: 'CSOSN (NFC-e)',
        tipo: 'select',
        largura: 'w4',
        opcoes: [['', `Padrão da loja (${estado.config.nfce_csosn_padrao || '102'})`], ...CSOSN_OPCOES],
      },
      { nome: 'cfop', rotulo: 'CFOP (NFC-e)', largura: 'w4', attrs: 'inputmode="numeric" maxlength="4"', placeholder: 'Automático', ajuda: 'Vazio: 5405 para CSOSN 500, senão o padrão' },
      { nome: 'origem', rotulo: 'Origem da mercadoria', tipo: 'select', largura: 'w4', opcoes: [['', 'Padrão da loja'], ...ORIGEM_OPCOES] },
      { tipo: 'html', largura: 'w4', html: '' },
      ...(novo ? [{ nome: 'estoque_inicial', rotulo: 'Estoque inicial', tipo: 'number', largura: 'w6' }] : []),
      { nome: 'estoque_minimo', rotulo: 'Estoque mínimo', tipo: 'number', largura: novo ? 'w6' : 'w8' },
      { nome: 'ativo', rotulo: 'Produto ativo', tipo: 'checkbox', largura: novo ? '' : 'w4' },
    ];
    const valores = p
      ? { ...p, margem: p.preco_custo > 0 ? num(((p.preco_venda - p.preco_custo) / p.preco_custo) * 100, 2) : '' }
      : { unidade: 'UN', ativo: true, margem: num(Number(estado.config.markup_padrao) || 0, 2) };
    const r = await formModal({
      titulo: novo ? 'Novo produto' : `Editar produto ${p.codigo}`,
      tamanho: 'lg',
      campos,
      valores,
      extra: `<div class="mt"><b>Prévia de imposto e lucro</b><div class="mt" style="margin-top:6px" data-previa></div></div>${
        novo ? '' : `<p class="muted mt">Estoque atual: ${qtd(p.estoque, p.unidade)} ${esc(p.unidade)}. Para alterar o estoque, use a tela Estoque.</p>`
      }`,
      aoAbrir: (ctx) => {
        const f = ctx.el.querySelector('form');
        const v = (n) => parseNum(f[n].value);
        const previa = () => {
          const aliq = f.aliquota_imposto.value.trim() ? v('aliquota_imposto') : null;
          ctx.el.querySelector('[data-previa]').innerHTML = previaPreco({ custo: v('preco_custo') || 0, preco: v('preco_venda') || 0, aliquota: aliq });
        };
        const pelaMargem = () => {
          if (v('preco_custo') > 0 && f.margem.value.trim() && !Number.isNaN(v('margem'))) f.preco_venda.value = num(r2(v('preco_custo') * (1 + v('margem') / 100)));
          previa();
        };
        const peloPreco = () => {
          if (v('preco_custo') > 0 && v('preco_venda') >= 0) f.margem.value = num(((v('preco_venda') - v('preco_custo')) / v('preco_custo')) * 100, 2);
          previa();
        };
        f.margem.addEventListener('input', pelaMargem);
        f.preco_venda.addEventListener('input', peloPreco);
        f.preco_custo.addEventListener('input', () => (f.margem.value.trim() ? pelaMargem() : peloPreco()));
        f.aliquota_imposto.addEventListener('input', previa);
        previa();
        if (!novo) f.nome.focus();
      },
      salvar: (d) => {
        delete d.margem;
        return novo ? api.post('/produtos', d) : api.put('/produtos/' + p.id, d);
      },
    });
    if (r) {
      toast(novo ? `Produto ${r.codigo} cadastrado.` : 'Produto atualizado.', 'ok');
      carregar();
    }
  }

  async function gerirCategorias() {
    const desenhar = (ctx) => {
      ctx.body.innerHTML = `
        <form class="toolbar" data-nova data-proprio><input name="nome" placeholder="Nova categoria" class="grow" required><button class="btn btn-primary">Adicionar</button></form>
        ${tabela(
          [
            { titulo: 'Categoria', campo: 'nome' },
            { titulo: 'Produtos', classe: 'num', campo: 'produtos' },
            {
              titulo: '',
              classe: 'right',
              render: () => `<div class="acoes"><button class="btn btn-ghost btn-sm" data-ren>Renomear</button><button class="btn btn-ghost btn-sm" data-del>Excluir</button></div>`,
            },
          ],
          categorias,
          { id: (c) => c.id, vazio: 'Nenhuma categoria.' }
        )}`;
      ctx.body.querySelector('[data-nova]').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api.post('/categorias', { nome: e.target.nome.value });
          categorias = await api.get('/categorias');
          desenhar(ctx);
          ctx.body.querySelector('[data-nova] input').focus();
        } catch (err) {
          toast(err.message, 'erro');
        }
      };
    };
    await modal({
      titulo: 'Categorias',
      aoAbrir: (ctx) => {
        desenhar(ctx);
        on(ctx.body, 'click', '[data-ren]', async (_e, b) => {
          const c = categorias.find((x) => x.id === Number(b.closest('tr').dataset.id));
          const r = await formModal({ titulo: 'Renomear categoria', tamanho: 'sm', campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true }], valores: c, salvar: (d) => api.put('/categorias/' + c.id, d) });
          if (r) {
            categorias = await api.get('/categorias');
            desenhar(ctx);
          }
        });
        on(ctx.body, 'click', '[data-del]', async (_e, b) => {
          const c = categorias.find((x) => x.id === Number(b.closest('tr').dataset.id));
          if (!(await confirmar(`Excluir a categoria "${esc(c.nome)}"? ${c.produtos ? `Os ${c.produtos} produto(s) ficarão sem categoria.` : ''}`, { perigo: true, texto: 'Excluir' }))) return;
          try {
            await api.del('/categorias/' + c.id);
            categorias = await api.get('/categorias');
            desenhar(ctx);
          } catch (err) {
            toast(err.message, 'erro');
          }
        });
      },
    });
    preencherCats();
    carregar();
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    carregar();
  };
  form.q.addEventListener('input', debounce(carregar, 300));
  form.addEventListener('change', (e) => e.target.name !== 'q' && carregar());
  el.querySelector('[data-novo]')?.addEventListener('click', () => formProduto());
  el.querySelector('[data-cats]')?.addEventListener('click', gerirCategorias);
  el.querySelector('[data-xml]')?.addEventListener('click', async () => {
    if (await entradaXmlModal()) {
      categorias = await api.get('/categorias');
      preencherCats();
      carregar();
    }
  });
  el.querySelector('[data-importar]')?.addEventListener('click', async () => {
    if (await importarProdutosModal()) {
      categorias = await api.get('/categorias');
      preencherCats();
      carregar();
    }
  });
  const lista = el.querySelector('[data-lista]');
  on(lista, 'click', '[data-editar]', (_e, b) => formProduto(linhas.find((p) => p.id === Number(b.closest('tr').dataset.id))));
  on(lista, 'click', '[data-excluir]', async (_e, b) => {
    const p = linhas.find((x) => x.id === Number(b.closest('tr').dataset.id));
    if (!(await confirmar(`Excluir o produto "${esc(p.nome)}"? Se ele já tiver vendas, será apenas inativado.`, { perigo: true, texto: 'Excluir' }))) return;
    try {
      const r = await api.del('/produtos/' + p.id);
      toast(r.inativado ? 'O produto tem vendas e foi inativado.' : 'Produto excluído.', 'ok');
      carregar();
    } catch (err) {
      toast(err.message, 'erro');
    }
  });
  el.querySelector('[data-csv]').onclick = () =>
    exportarCSV(
      'produtos',
      [
        { titulo: 'Código', campo: 'codigo' },
        { titulo: 'Código de barras', campo: 'codigo_barras' },
        { titulo: 'Nome', campo: 'nome' },
        { titulo: 'Categoria', campo: 'categoria' },
        { titulo: 'Unidade', campo: 'unidade' },
        ...(editar ? [{ titulo: 'Custo', campo: 'preco_custo' }] : []),
        { titulo: 'Preço de venda', campo: 'preco_venda' },
        { titulo: 'Estoque', campo: 'estoque' },
        { titulo: 'Estoque mínimo', campo: 'estoque_minimo' },
        { titulo: 'Ativo', valor: (p) => (p.ativo ? 'Sim' : 'Não') },
      ],
      linhas
    );
  await carregar();
}
