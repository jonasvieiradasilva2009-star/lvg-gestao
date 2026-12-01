// Painel do dono: entra com e-mail e senha, cria e administra as lojas. Roda só no host painel.<domínio>.
import { esc, icone, toast, erroToast, modal, confirmar, formModal, tabela, dataBR } from '/js/core.js';

const CHAVE_TOKEN = 'painel_token'; // separado do token das lojas (pdv_token)
const raiz = document.getElementById('app');
const REGEX_APELIDO = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/;
let token = null;
let operador = null;

// ---------- API ----------
async function chamar(metodo, rota, corpo, { blob = false } = {}) {
  const res = await fetch('/api/painel' + rota, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  if (res.ok && blob) return res;
  let dados = null;
  try {
    dados = await res.json();
  } catch {
    /* sem corpo */
  }
  if (!res.ok) {
    if (res.status === 401 && rota !== '/login') {
      sair();
      throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'), { sessao: true });
    }
    if (res.status === 403 && dados?.trocar_senha && operador) {
      operador.trocar_senha = true;
      telaTroca();
      throw Object.assign(new Error(dados.erro), { sessao: true });
    }
    throw Object.assign(new Error(dados?.erro || `Erro ${res.status}`), { dados });
  }
  return dados;
}
const api = {
  get: (r) => chamar('GET', r),
  post: (r, c) => chamar('POST', r, c ?? {}),
};

// ---------- Sessão ----------
function guardarToken(t) {
  token = t;
  try {
    if (t) localStorage.setItem(CHAVE_TOKEN, t);
    else localStorage.removeItem(CHAVE_TOKEN);
  } catch {}
}
function sair() {
  guardarToken(null);
  operador = null;
  telaLogin();
}
const seguir = () => (operador.trocar_senha ? telaTroca() : telaLojas());

async function iniciar() {
  try {
    token = localStorage.getItem(CHAVE_TOKEN);
  } catch {}
  if (token) {
    try {
      operador = (await api.get('/me')).operador;
      return seguir();
    } catch {
      token = null;
    }
  }
  telaLogin();
}

// ---------- Telas de entrada ----------
function telaLogin() {
  raiz.innerHTML = `
    <div class="login-wrap"><div class="card login">
      <div class="brand"><div class="brand-logo">${icone('pdv')}</div><div>LVG Sistemas PDV<small>Painel do dono</small></div></div>
      <form>
        <div class="field"><label for="em">E-mail</label><input id="em" name="email" type="email" autocomplete="username" required autofocus></div>
        <div class="field"><label for="sn">Senha</label><input id="sn" name="senha" type="password" autocomplete="current-password" required></div>
        <button class="btn btn-primary btn-lg" type="submit">Entrar</button>
        <p data-msg style="margin:0;min-height:1.4em;color:var(--danger)"></p>
      </form>
    </div></div>`;
  const form = raiz.querySelector('form');
  const msg = form.querySelector('[data-msg]');
  form.email.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    msg.textContent = '';
    try {
      const r = await api.post('/login', { email: form.email.value.trim(), senha: form.senha.value });
      guardarToken(r.token);
      operador = r.operador;
      seguir();
    } catch (err) {
      msg.textContent = err.message;
      form.senha.select();
    } finally {
      btn.disabled = false;
    }
  };
}

function telaTroca() {
  raiz.innerHTML = `
    <div class="login-wrap"><div class="card login">
      <div class="brand"><div class="brand-logo">${icone('chave')}</div><div>Crie uma senha nova<small>Primeiro acesso de ${esc(operador.nome)}</small></div></div>
      <p class="muted" style="margin-top:0">A senha que você recebeu é temporária. Troque por uma senha só sua para usar o painel.</p>
      <form>
        <div class="field"><label for="ts1">Senha atual</label><input id="ts1" name="atual" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="ts2">Nova senha</label><input id="ts2" name="nova" type="password" autocomplete="new-password" required minlength="8"><span class="ajuda">Mínimo de 8 caracteres. Misture letras, números e símbolos.</span></div>
        <div class="field"><label for="ts3">Repita a nova senha</label><input id="ts3" name="conf" type="password" autocomplete="new-password" required></div>
        <button class="btn btn-primary btn-lg" type="submit">Salvar e entrar</button>
        <button class="btn btn-ghost" type="button" data-sair>Sair</button>
        <p data-msg style="margin:0;min-height:1.4em;color:var(--danger)"></p>
      </form>
    </div></div>`;
  const form = raiz.querySelector('form');
  const msg = form.querySelector('[data-msg]');
  form.atual.focus();
  raiz.querySelector('[data-sair]').onclick = sair;
  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (form.nova.value !== form.conf.value) return (msg.textContent = 'As senhas novas não são iguais.');
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.post('/senha', { atual: form.atual.value, nova: form.nova.value });
      if (r?.token) guardarToken(r.token);
      operador.trocar_senha = false;
      toast('Senha alterada.', 'ok');
      telaLojas();
    } catch (err) {
      if (!err.sessao) msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}

// ---------- Lojas ----------
/** Endereço da loja no mesmo protocolo/porta do painel (em dev: http e porta); sem host painel.*, usa o da API. */
const enderecoLoja = (l) => (location.host.startsWith('painel.') ? `${location.protocol}//${l.apelido}.${location.host.replace(/^painel\./, '')}` : l.endereco);
const tamanho = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

const CAMPOS_LOJA = [
  { nome: 'nome', rotulo: 'Razão social', obrigatorio: true, largura: 'w6' },
  { nome: 'fantasia', rotulo: 'Nome fantasia', obrigatorio: true, largura: 'w6' },
  { nome: 'cnpj', rotulo: 'CNPJ (opcional)', largura: 'w6' },
  { nome: 'apelido', rotulo: 'Endereço da loja', obrigatorio: true, largura: 'w6', ajuda: 'Vira apelido.domínio. Letras minúsculas, números e hífen (3 a 30).', attrs: 'autocapitalize="none" spellcheck="false"' },
  { nome: 'admin_nome', rotulo: 'Nome do administrador', obrigatorio: true, largura: 'w6' },
  { nome: 'admin_login', rotulo: 'Login do administrador', obrigatorio: true, largura: 'w6', attrs: 'autocapitalize="none" spellcheck="false"' },
];

/** Sugestão de apelido: sem acento, minúsculas, espaços viram hífen. */
function sugerirApelido(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 30)
    .replace(/-+$/, '');
}

function ligarApelido({ el }) {
  const fantasia = el.querySelector('[name=fantasia]');
  const apelido = el.querySelector('[name=apelido]');
  let editado = false;
  apelido.addEventListener('input', () => (editado = true));
  fantasia.addEventListener('input', () => {
    if (!editado) apelido.value = sugerirApelido(fantasia.value);
  });
}

async function telaLojas() {
  raiz.innerHTML = `
    <div class="main">
      <header class="topbar">
        <h1>Painel do dono</h1>
        <div class="usuario">
          <span class="nome">${esc(operador.nome)}</span>
          <button class="btn btn-ghost btn-icon" data-sair title="Sair" aria-label="Sair">${icone('sair')}</button>
        </div>
      </header>
      <main class="page">
        <div class="toolbar"><h2 style="margin:0">Lojas</h2><span class="spacer"></span><button class="btn btn-primary" data-nova>${icone('mais')} Nova loja</button></div>
        <div class="card" data-lista>Carregando...</div>
      </main>
    </div>`;
  raiz.querySelector('[data-sair]').onclick = sair;
  raiz.querySelector('[data-nova]').onclick = () => novaLoja().catch((e) => !e.sessao && erroToast(e));
  const lista = raiz.querySelector('[data-lista]');
  let lojas = [];
  const desenhar = () => {
    lista.innerHTML = tabela(
      [
        { titulo: 'Loja', render: (l) => `<b>${esc(l.nome)}</b><br><span class="muted">${esc(enderecoLoja(l))}</span>` },
        { titulo: 'Situação', render: (l) => `<span class="badge ${l.status === 'ativa' ? 'ok' : 'danger'}">${l.status === 'ativa' ? 'Ativa' : 'Suspensa'}</span>` },
        { titulo: 'Criada em', render: (l) => dataBR(l.criada_em) },
        { titulo: 'Tamanho', classe: 'num', render: (l) => tamanho(l.tamanho) },
        {
          titulo: '',
          render: (l) => `<div class="acoes">
            <a class="btn btn-sm" href="${esc(enderecoLoja(l))}" target="_blank" rel="noopener">Abrir</a>
            <button class="btn btn-sm" data-acao="${l.status === 'ativa' ? 'suspender' : 'reativar'}" data-id="${l.id}">${l.status === 'ativa' ? 'Suspender' : 'Reativar'}</button>
            <button class="btn btn-sm" data-acao="senha" data-id="${l.id}">Nova senha</button>
            <button class="btn btn-sm" data-acao="backup" data-id="${l.id}">Baixar cópia</button>
          </div>`,
        },
      ],
      lojas,
      { vazio: 'Nenhuma loja ainda. Clique em "Nova loja".' }
    );
  };
  async function carregar() {
    try {
      lojas = await api.get('/lojas');
      desenhar();
    } catch (e) {
      if (!e.sessao) lista.textContent = e.message;
    }
  }
  lista.onclick = async (ev) => {
    const btn = ev.target.closest('[data-acao]');
    if (!btn) return;
    const loja = lojas.find((l) => l.id === Number(btn.dataset.id));
    const a = btn.dataset.acao;
    btn.disabled = true;
    try {
      if (a === 'suspender' || a === 'reativar') {
        if (await mudarStatus(loja, a)) await carregar();
      } else if (a === 'senha') await novaSenha(loja);
      else if (a === 'backup') await baixarCopia(loja);
    } catch (e) {
      if (!e.sessao) erroToast(e);
    } finally {
      btn.disabled = false;
    }
  };
  async function novaLoja() {
    let login = '';
    const r = await formModal({
      titulo: 'Nova loja',
      textoSalvar: 'Criar loja',
      campos: CAMPOS_LOJA,
      aoAbrir: ligarApelido,
      salvar: async (d) => {
        if (!REGEX_APELIDO.test(d.apelido)) throw new Error('Endereço inválido: use de 3 a 30 letras minúsculas, números ou hífen');
        login = d.admin_login;
        return api.post('/lojas', d);
      },
    });
    if (!r?.loja) return;
    await carregar();
    await mostrarSenha({
      titulo: 'Loja criada',
      texto: `Primeiro acesso de <b>${esc(r.loja.nome)}</b> em <b>${esc(enderecoLoja(r.loja))}</b>. A senha precisa ser trocada no primeiro login.`,
      login,
      senha: r.senha_temporaria,
    });
  }
  await carregar();
}

async function mudarStatus(loja, acao) {
  const suspender = acao === 'suspender';
  const ok = await confirmar(
    suspender ? `Suspender <b>${esc(loja.nome)}</b>? Ninguém da loja consegue entrar até você reativar.` : `Reativar <b>${esc(loja.nome)}</b>?`,
    { titulo: suspender ? 'Suspender loja' : 'Reativar loja', texto: suspender ? 'Suspender' : 'Reativar', perigo: suspender }
  );
  if (!ok) return false;
  await api.post(`/lojas/${loja.id}/${acao}`);
  toast(suspender ? 'Loja suspensa.' : 'Loja reativada.', 'ok');
  return true;
}

async function novaSenha(loja) {
  const ok = await confirmar(`Gerar uma senha temporária para o administrador de <b>${esc(loja.nome)}</b>? A senha atual deixa de valer.`, { titulo: 'Nova senha do administrador', texto: 'Gerar senha' });
  if (!ok) return;
  let r;
  try {
    r = await api.post(`/lojas/${loja.id}/nova-senha-admin`);
  } catch (e) {
    if (!e.dados?.admins?.length) throw e;
    // O administrador principal não existe mais: o dono escolhe qual administrador recebe a senha.
    const escolhido = await escolherAdmin(e.dados.admins);
    if (escolhido == null) return;
    r = await api.post(`/lojas/${loja.id}/nova-senha-admin`, { usuario_id: escolhido });
  }
  await mostrarSenha({ titulo: 'Nova senha do administrador', texto: `Senha temporária de <b>${esc(loja.nome)}</b>. Ela precisa ser trocada no primeiro acesso.`, login: r.login, senha: r.senha_temporaria });
}

function escolherAdmin(admins) {
  return modal({
    titulo: 'Qual administrador?',
    corpo: `<p class="muted" style="margin-top:0">O administrador principal desta loja não existe mais. Escolha quem recebe a senha temporária.</p>
      <div class="field"><label for="adm">Administrador</label><select id="adm">${admins
        .map((a) => `<option value="${a.id}">${esc(a.nome)} (${esc(a.login)})${a.ativo ? '' : ' - inativo'}</option>`)
        .join('')}</select></div>`,
    tamanho: 'sm',
    botoes: [
      { texto: 'Cancelar', valor: null },
      { texto: 'Gerar senha', classe: 'btn-primary', acao: (ctx) => Number(ctx.el.querySelector('#adm').value) },
    ],
  });
}

async function baixarCopia(loja) {
  const res = await chamar('GET', `/lojas/${loja.id}/backup`, undefined, { blob: true });
  const nome = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || `pdv-${loja.apelido}.db`;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Cópia baixada.', 'ok');
}

/** Mostra a senha temporária uma única vez, com botão de copiar. */
function mostrarSenha({ titulo, texto, login, senha }) {
  return modal({
    titulo,
    tamanho: 'sm',
    fecharFora: false,
    corpo: `<p style="margin-top:0">${texto}</p>
      ${login ? `<div class="field"><label>Login do administrador</label><input class="mono" readonly value="${esc(login)}"></div>` : ''}
      <div class="field"><label for="senha-temp">Senha temporária</label>
        <div style="display:flex;gap:8px"><input id="senha-temp" class="mono" readonly value="${esc(senha)}"><button type="button" class="btn" data-copiar>Copiar</button></div>
        <span class="ajuda">Anote agora: esta senha não será mostrada de novo.</span></div>`,
    botoes: [{ texto: 'Fechar', classe: 'btn-primary', valor: true }],
    aoAbrir: ({ el }) => {
      const campo = el.querySelector('#senha-temp');
      campo.select();
      el.querySelector('[data-copiar]').onclick = async () => {
        try {
          await navigator.clipboard.writeText(senha);
          toast('Senha copiada.', 'ok');
        } catch {
          campo.focus();
          campo.select();
          toast('Selecionamos a senha: use Ctrl+C para copiar.');
        }
      };
    },
  });
}

iniciar();
