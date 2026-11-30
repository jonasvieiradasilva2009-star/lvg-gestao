// Utilidades do frontend: API, modais, formulários, tabelas, toast, CSV e formatação.

export const estado = { loja: null, token: null, usuario: null, permissoes: [], modulos: {}, config: {}, liberacoes: {} };

// ---------- Permissões e liberação pelo gerente ----------
const liberacaoValida = (perm) => {
  const l = estado.liberacoes[perm];
  return l && l.ate > Date.now() ? l : null;
};
/** Tem a permissão (pelo perfil, extra ou liberada agora por um gerente). */
export const pode = (perm) => estado.permissoes.includes(perm) || !!liberacaoValida(perm);
/** Pode, ou pode pedir a liberação de um gerente (para mostrar o botão). */
export const acessivel = (perm) => pode(perm) || perm in estado.modulos;
export const limparLiberacoes = () => (estado.liberacoes = {});
const tokensLiberacao = () =>
  Object.values(estado.liberacoes)
    .filter((l) => l.ate > Date.now())
    .map((l) => l.token)
    .join(',');

/** Pede login e senha de um gerente para liberar `perm`. Retorna true se liberado. */
export async function pedirLiberacao(perm, motivo = '') {
  const nome = estado.modulos[perm] || perm;
  const r = await formModal({
    titulo: 'Liberação do gerente',
    tamanho: 'sm',
    campos: [
      { nome: 'login', rotulo: 'Login do gerente', obrigatorio: true, attrs: 'autocomplete="off" autocapitalize="none" autofocus' },
      { nome: 'senha', rotulo: 'Senha', tipo: 'password', obrigatorio: true, attrs: 'autocomplete="off"' },
    ],
    extra: `<p class="muted mt" style="margin-bottom:0">${motivo ? esc(motivo) + '<br>' : ''}Precisa de liberação: <b>${esc(nome)}</b>. Um gerente ou administrador deve digitar o login e a senha dele.</p>`,
    textoSalvar: 'Liberar',
    salvar: (d) => api('POST', '/auth/liberar', { ...d, permissao: perm }, { semLiberacao: true }),
  });
  if (!r?.token) return false;
  estado.liberacoes[perm] = { token: r.token, ate: Date.now() + (r.expira_em - 10) * 1000, supervisor: r.supervisor };
  toast(`Liberado por ${r.supervisor}.`, 'ok');
  return true;
}

// ---------- Escape e formatação ----------
const MAPA_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => MAPA_ESC[c]);

const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (v) => fmtBRL.format(Number(v) || 0);
export const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
export const qtd = (v, un) => {
  const n = Number(v) || 0;
  const casas = un && un !== 'UN' && !Number.isInteger(n) ? 3 : 0;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: 3 });
};
export const pct = (v) => num(v, 1) + '%';
export const dataBR = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
export const dataHoraBR = (s) => (s ? `${dataBR(s)} ${s.slice(11, 16)}` : '');
export const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
/** Converte "1.234,56" ou "1234.56" em número. */
export function parseNum(s) {
  if (typeof s === 'number') return s;
  let t = String(s ?? '').trim().replace(/\s|R\$/g, '');
  if (!t) return NaN;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return Number(t);
}
const p2 = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hoje = () => ymd(new Date());
export const inicioMes = () => hoje().slice(0, 8) + '01';
export const addDias = (s, n) => {
  const d = new Date(s + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return ymd(d);
};

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

// ---------- API ----------
export async function api(metodo, rota, corpo, opts = {}) {
  const lib = tokensLiberacao();
  const res = await fetch('/api' + rota, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      ...(estado.token ? { Authorization: 'Bearer ' + estado.token } : {}),
      ...(lib ? { 'X-Liberacao': lib } : {}),
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  let dados = null;
  try {
    dados = await res.json();
  } catch {
    /* resposta sem corpo */
  }
  if (!res.ok) {
    if (res.status === 401 && rota !== '/auth/login') window.dispatchEvent(new CustomEvent('sessao-expirada'));
    // Falta permissão que um gerente pode liberar: pede a senha e repete a operação uma vez.
    if (res.status === 403 && dados?.liberavel && !opts.semLiberacao) {
      delete estado.liberacoes[dados.permissao];
      if (await pedirLiberacao(dados.permissao, dados.erro)) return api(metodo, rota, corpo, { ...opts, semLiberacao: true });
      throw new Error('Operação não liberada');
    }
    if (res.status === 403 && dados?.loja_suspensa) {
      window.dispatchEvent(new CustomEvent('loja-suspensa'));
      throw Object.assign(new Error(dados.erro || 'Esta loja está suspensa. Fale com o suporte.'), { suspensa: true });
    }
    throw new Error(dados?.erro || `Erro ${res.status}`);
  }
  return dados;
}
api.get = (r, o) => api('GET', r, undefined, o);
api.post = (r, c, o) => api('POST', r, c ?? {}, o);
api.put = (r, c, o) => api('PUT', r, c ?? {}, o);
api.del = (r, o) => api('DELETE', r, undefined, o);

export const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? '?' + s : '';
};

/** Baixa um arquivo autenticado (ex.: backup). */
export async function baixarArquivo(rota, nomePadrao) {
  const res = await fetch('/api' + rota, { headers: { Authorization: 'Bearer ' + estado.token } });
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      msg = (await res.json()).erro || msg;
    } catch {}
    throw new Error(msg);
  }
  const nome = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || nomePadrao;
  salvarBlob(await res.blob(), nome);
}
function salvarBlob(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- Toast ----------
export function toast(msg, tipo = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + tipo;
  el.textContent = msg;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), tipo === 'erro' ? 5500 : 3200);
}
export const erroToast = (e) => toast(e?.message || String(e), 'erro');

// ---------- Ícones ----------
const ICONES = {
  painel: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  pdv: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.4a1 1 0 0 0 1 .8h9.7a1 1 0 0 0 1-.8L21 7H6"/>',
  caixa: '<rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10h20M6 15h4"/>',
  vendas: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h6"/>',
  produtos: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  estoque: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 12 10 5 10-5M2 17l10 5 10-5"/>',
  clientes: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 9M22 21a7 7 0 0 0-4-6.3"/>',
  fornecedores: '<path d="M1 4h14v12H1zM15 9h4l3 3v4h-7z"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="18.5" cy="18.5" r="2"/>',
  financeiro: '<path d="M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  relatorios: '<path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/>',
  usuarios: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  config: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  sair: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  mais: '<path d="M12 5v14M5 12h14"/>',
  lixo: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
  editar: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  imprimir: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  baixar: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  olho: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  fechar: '<path d="M18 6 6 18M6 6l12 12"/>',
  cadeado: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  chave: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
};
export const icone = (nome) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[nome] || ''}</svg>`;

// ---------- Modal ----------
/**
 * Abre um modal. botoes: [{ texto, classe, valor, acao(ctx) }].
 * Se `acao` existir e não retornar false, o modal fecha com o retorno dela.
 * Retorna uma Promise com o valor do botão (ou null ao fechar).
 */
export function modal({ titulo, corpo = '', botoes = [{ texto: 'Fechar', valor: null }], tamanho = '', aoAbrir, fecharFora = true }) {
  return new Promise((resolve) => {
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.innerHTML = `
      <div class="modal ${tamanho}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
        <div class="modal-head"><h2>${esc(titulo)}</h2><button type="button" class="btn btn-ghost btn-icon" data-fechar aria-label="Fechar">${icone('fechar')}</button></div>
        <div class="modal-body">${corpo}</div>
        ${botoes.length ? `<div class="modal-foot">${botoes.map((b, i) => `<button type="button" class="btn ${b.classe || ''}" data-i="${i}">${b.texto}</button>`).join('')}</div>` : ''}
      </div>`;
    const anterior = document.activeElement;
    let fechado = false;
    const fechar = (valor = null) => {
      if (fechado) return;
      fechado = true;
      document.removeEventListener('keydown', teclas, true);
      fundo.remove();
      anterior?.focus?.();
      resolve(valor);
    };
    const ctx = { el: fundo.querySelector('.modal'), body: fundo.querySelector('.modal-body'), fechar };
    const teclas = (e) => {
      if (e.key === 'Escape' && fundo.isConnected && fundo === document.querySelector('.modal-fundo:last-of-type')) {
        e.preventDefault();
        e.stopPropagation();
        fechar(null);
      }
    };
    document.addEventListener('keydown', teclas, true);
    fundo.addEventListener('mousedown', (e) => {
      if (e.target === fundo && fecharFora) fechar(null);
    });
    fundo.querySelector('[data-fechar]').onclick = () => fechar(null);
    fundo.querySelectorAll('.modal-foot [data-i]').forEach((btn) => {
      btn.onclick = async () => {
        const b = botoes[Number(btn.dataset.i)];
        if (!b.acao) return fechar(b.valor ?? null);
        btn.disabled = true;
        try {
          const r = await b.acao(ctx);
          if (r !== false) fechar(r === undefined ? true : r);
        } catch (e) {
          erroToast(e);
        } finally {
          btn.disabled = false;
        }
      };
    });
    // Enter em um formulário aciona o botão principal.
    fundo.querySelectorAll('form:not([data-proprio])').forEach((f) =>
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        fundo.querySelector('.modal-foot .btn-primary')?.click();
      })
    );
    document.body.append(fundo);
    aoAbrir?.(ctx);
    const foco = fundo.querySelector('[autofocus]') || fundo.querySelector('.modal-body input:not([type=hidden]):not([readonly]), .modal-body select, .modal-body textarea');
    (foco || fundo.querySelector('.modal-foot .btn-primary') || fundo.querySelector('[data-fechar]'))?.focus();
  });
}

export const confirmar = (mensagem, { titulo = 'Confirmar', texto = 'Confirmar', perigo = false } = {}) =>
  modal({
    titulo,
    tamanho: 'sm',
    corpo: `<p style="margin:0">${mensagem}</p>`,
    botoes: [
      { texto: 'Cancelar', valor: false },
      { texto, classe: perigo ? 'btn-danger' : 'btn-primary', valor: true },
    ],
  }).then(Boolean);

/** Modal com formulário. `salvar(dados)` pode lançar erro para manter o modal aberto. */
export function formModal({ titulo, campos, valores = {}, salvar, textoSalvar = 'Salvar', tamanho = '', aoAbrir, extra = '' }) {
  return modal({
    titulo,
    tamanho,
    corpo: `<form novalidate>${formHtml(campos, valores)}<button type="submit" hidden></button></form>${extra}`,
    aoAbrir,
    botoes: [
      { texto: 'Cancelar', valor: null },
      {
        texto: textoSalvar,
        classe: 'btn-primary',
        acao: async (ctx) => {
          const dados = lerForm(ctx.el.querySelector('form'), campos);
          const r = await salvar(dados, ctx);
          return r === undefined ? dados : r;
        },
      },
    ],
  });
}

// ---------- Formulários ----------
/**
 * campos: [{ nome, rotulo, tipo, opcoes:[[valor, texto]], obrigatorio, largura:'w6'|'w4'|'w3'|'w8', ajuda, attrs, placeholder }]
 * tipos: text, number, money, date, select, textarea, checkbox, password, email, hidden, html
 */
export function formHtml(campos, v = {}) {
  return `<div class="form-grid">${campos
    .map((c) => {
      if (c.tipo === 'html') return `<div class="field ${c.largura || ''}">${c.html}</div>`;
      const id = 'f_' + c.nome + '_' + Math.random().toString(36).slice(2, 7);
      const val = v[c.nome] ?? c.padrao ?? '';
      const req = c.obrigatorio ? ' required' : '';
      const attrs = (c.attrs || '') + req + (c.placeholder ? ` placeholder="${esc(c.placeholder)}"` : '');
      const rot = esc(c.rotulo || '') + (c.obrigatorio ? ' *' : '');
      if (c.tipo === 'hidden') return `<input type="hidden" name="${c.nome}" value="${esc(val)}">`;
      if (c.tipo === 'checkbox')
        return `<div class="field ${c.largura || ''}"><label class="check"><input type="checkbox" name="${c.nome}" ${val && val !== '0' ? 'checked' : ''} ${attrs}> ${esc(c.rotulo)}</label>${c.ajuda ? `<span class="ajuda">${esc(c.ajuda)}</span>` : ''}</div>`;
      let input;
      if (c.tipo === 'select')
        input = `<select id="${id}" name="${c.nome}" ${attrs}>${(c.opcoes || [])
          .map(([ov, ot]) => `<option value="${esc(ov)}" ${String(ov) === String(val) ? 'selected' : ''}>${esc(ot)}</option>`)
          .join('')}</select>`;
      else if (c.tipo === 'textarea') input = `<textarea id="${id}" name="${c.nome}" ${attrs}>${esc(val)}</textarea>`;
      else if (c.tipo === 'money' || c.tipo === 'number') {
        const mostra = val === '' || val === null ? '' : c.tipo === 'money' ? num(val, 2) : String(val).replace('.', ',');
        input = `<input id="${id}" name="${c.nome}" inputmode="decimal" autocomplete="off" value="${esc(mostra)}" ${attrs}>`;
      } else input = `<input id="${id}" type="${c.tipo || 'text'}" name="${c.nome}" value="${esc(val)}" ${attrs}>`;
      return `<div class="field ${c.largura || ''}"><label for="${id}">${rot}</label>${input}${c.ajuda ? `<span class="ajuda">${esc(c.ajuda)}</span>` : ''}</div>`;
    })
    .join('')}</div>`;
}

/** Lê os valores do formulário; money/number viram número (ou null se vazios). */
export function lerForm(form, campos = []) {
  const tipos = Object.fromEntries(campos.map((c) => [c.nome, c]));
  const out = {};
  for (const el of form.querySelectorAll('[name]')) {
    const c = tipos[el.name];
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (c && (c.tipo === 'money' || c.tipo === 'number')) {
      const n = parseNum(el.value);
      if (el.value.trim() && Number.isNaN(n)) throw new Error(`${c.rotulo}: número inválido`);
      out[el.name] = el.value.trim() ? n : null;
    } else out[el.name] = el.value.trim();
    if (c?.obrigatorio && (out[el.name] === '' || out[el.name] === null)) {
      el.focus();
      throw new Error(`${c.rotulo} é obrigatório`);
    }
  }
  return out;
}

// ---------- Tabelas ----------
/**
 * colunas: [{ titulo, campo, render(row), classe, total(linhas) }]
 * opts: { vazio, linhaClasse(row), id(row), rodape: true }
 */
export function tabela(colunas, linhas, opts = {}) {
  const cel = (c, r) => (c.render ? c.render(r) : esc(r[c.campo]));
  const temRodape = colunas.some((c) => c.total);
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr>${colunas.map((c) => `<th class="${c.classe || ''}">${esc(c.titulo)}</th>`).join('')}</tr></thead>
    <tbody>${
      linhas.length
        ? linhas
            .map(
              (r) =>
                `<tr class="${opts.linhaClasse ? opts.linhaClasse(r) : ''}" ${opts.id ? `data-id="${esc(opts.id(r))}"` : ''}>${colunas
                  .map((c) => `<td class="${c.classe || ''}">${cel(c, r)}</td>`)
                  .join('')}</tr>`
            )
            .join('')
        : `<tr><td class="vazio" colspan="${colunas.length}">${esc(opts.vazio || 'Nenhum registro encontrado.')}</td></tr>`
    }</tbody>
    ${temRodape && linhas.length ? `<tfoot><tr>${colunas.map((c) => `<td class="${c.classe || ''}">${c.total ? c.total(linhas) : ''}</td>`).join('')}</tr></tfoot>` : ''}
  </table></div>`;
}

// ---------- CSV ----------
/** Exporta CSV com ";" e BOM (abre direto no Excel em português). colunas: [{ titulo, valor(row) | campo }] */
export function exportarCSV(nome, colunas, linhas) {
  const celula = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    const s = String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const txt = [colunas.map((c) => celula(c.titulo)).join(';'), ...linhas.map((r) => colunas.map((c) => celula(c.valor ? c.valor(r) : r[c.campo])).join(';'))].join('\r\n');
  salvarBlob(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }), `${nome}-${hoje()}.csv`);
}

// ---------- Diversos ----------
export const badgeStatus = (s) => {
  const mapa = { CONCLUIDA: 'ok', PAGA: 'ok', ABERTO: 'info', ABERTA: 'info', FECHADO: '', CANCELADA: 'danger', VENCIDA: 'warn' };
  const texto = { CONCLUIDA: 'Concluída', PAGA: 'Paga', ABERTO: 'Aberto', ABERTA: 'Em aberto', FECHADO: 'Fechado', CANCELADA: 'Cancelada', VENCIDA: 'Vencida' };
  return `<span class="badge ${mapa[s] ?? ''}">${esc(texto[s] || s)}</span>`;
};
export const FORMAS_PAG = { DINHEIRO: 'Dinheiro', CREDITO: 'Cartão de crédito', DEBITO: 'Cartão de débito', PIX: 'PIX', CREDIARIO: 'Crediário', BOLETO: 'Boleto', TRANSFERENCIA: 'Transferência', OUTRO: 'Outro' };
export const nomeForma = (f) => FORMAS_PAG[f] || f;

/** Liga eventos por delegação: on(el, 'click', '[data-acao=x]', fn). */
export function on(raiz, evento, seletor, fn) {
  raiz.addEventListener(evento, (e) => {
    const alvo = e.target.closest(seletor);
    if (alvo && raiz.contains(alvo)) fn(e, alvo);
  });
}

/** Alíquota efetiva: a do produto ou, se vazia, a padrão da loja. */
export const aliquotaEfetiva = (aliqProduto) =>
  aliqProduto === null || aliqProduto === undefined || aliqProduto === '' || Number.isNaN(Number(aliqProduto)) ? Number(estado.config.imposto_venda_pct) || 0 : Number(aliqProduto);

/** Prévia de preço: imposto estimado na venda, lucro líquido e margem real. */
export function previaPreco({ custo, preco, aliquota }) {
  custo = Number(custo) || 0;
  preco = Number(preco) || 0;
  const aliq = aliquotaEfetiva(aliquota);
  const imposto = r2((preco * aliq) / 100);
  const lucro = r2(preco - custo - imposto);
  const margem = preco > 0 ? (lucro / preco) * 100 : 0;
  const markup = custo > 0 ? ((preco - custo) / custo) * 100 : 0;
  const cls = lucro < 0 ? 'ruim' : 'bom';
  return `<div class="previa">
    <div class="linha-total"><span>Preço de venda</span><b>${brl(preco)}</b></div>
    <div class="linha-total"><span>(−) Custo</span><span>${brl(custo)}</span></div>
    <div class="linha-total"><span>(−) Imposto estimado na venda (${num(aliq, 2)}%)</span><span>${brl(imposto)}</span></div>
    <div class="linha-total forte"><span>(=) Lucro líquido por unidade</span><span class="${cls}">${brl(lucro)}</span></div>
    <div class="linha-total"><span>Margem líquida · Markup</span><span><b class="${cls}">${num(margem, 1)}%</b> · ${num(markup, 1)}%</span></div>
    ${aliq === 0 ? '<small class="muted">Sem alíquota configurada: defina o imposto sobre vendas em Configurações.</small>' : ''}
  </div>`;
}

/** Campos de período (ini/fim) padrão. */
export const camposPeriodo = (ini = inicioMes(), fim = hoje()) =>
  `<div class="field"><label>De</label><input type="date" name="ini" value="${ini}"></div><div class="field"><label>Até</label><input type="date" name="fim" value="${fim}"></div>`;

/** Seleção de item por busca em um modal simples (cliente, fornecedor, produto). */
export function escolher({ titulo, buscar, render, novo }) {
  return new Promise((resolve) => {
    let lista = [];
    let sel = 0;
    modal({
      titulo,
      corpo: `<input type="search" placeholder="Digite para buscar..." data-busca autocomplete="off"><div data-lista class="mt"></div>`,
      botoes: novo ? [{ texto: '+ Cadastrar novo', acao: async () => resolve(await novo()) }, { texto: 'Cancelar', valor: null }] : [{ texto: 'Cancelar', valor: null }],
      aoAbrir: (ctx) => {
        const inp = ctx.el.querySelector('[data-busca]');
        const box = ctx.el.querySelector('[data-lista]');
        const desenhar = () => {
          box.innerHTML = lista.length
            ? `<div class="sugestoes" style="position:static;box-shadow:none">${lista.map((x, i) => `<div data-i="${i}" class="${i === sel ? 'sel' : ''}">${render(x)}</div>`).join('')}</div>`
            : '<p class="muted">Nenhum resultado.</p>';
        };
        const carregar = debounce(async () => {
          try {
            lista = await buscar(inp.value.trim());
            sel = 0;
            desenhar();
          } catch (e) {
            erroToast(e);
          }
        }, 200);
        inp.addEventListener('input', carregar);
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, lista.length - 1); desenhar(); e.preventDefault(); }
          if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); desenhar(); e.preventDefault(); }
          if (e.key === 'Enter' && lista[sel]) { e.preventDefault(); resolve(lista[sel]); ctx.fechar(); }
        });
        on(box, 'click', '[data-i]', (_e, el) => {
          resolve(lista[Number(el.dataset.i)]);
          ctx.fechar();
        });
        carregar();
      },
    }).then(() => resolve(null));
  });
}
