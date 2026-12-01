// Roteador por hash (#/pagina), menu lateral filtrado por permissão e login.
import { estado, pode, acessivel, limparLiberacoes, pedirLiberacao, api, esc, icone, toast, erroToast, formModal } from './core.js';

const PAGINAS = [
  { rota: 'dashboard', titulo: 'Painel', icone: 'painel', perm: 'dashboard', grupo: 'Vendas' },
  { rota: 'pdv', titulo: 'PDV', icone: 'pdv', perm: 'pdv', grupo: 'Vendas' },
  { rota: 'caixa', titulo: 'Caixa', icone: 'caixa', perm: 'caixa', grupo: 'Vendas' },
  { rota: 'vendas', titulo: 'Vendas', icone: 'vendas', perm: 'vendas', grupo: 'Vendas' },
  { rota: 'produtos', titulo: 'Produtos', icone: 'produtos', perm: 'produtos', grupo: 'Cadastros' },
  { rota: 'estoque', titulo: 'Estoque', icone: 'estoque', perm: 'estoque', grupo: 'Cadastros' },
  { rota: 'clientes', titulo: 'Clientes', icone: 'clientes', perm: 'clientes', grupo: 'Cadastros', modulo: 'pessoas' },
  { rota: 'fornecedores', titulo: 'Fornecedores', icone: 'fornecedores', perm: 'fornecedores', grupo: 'Cadastros', modulo: 'pessoas' },
  { rota: 'financeiro', titulo: 'Financeiro', icone: 'financeiro', perm: 'financeiro', grupo: 'Gestão' },
  { rota: 'relatorios', titulo: 'Relatórios', icone: 'relatorios', perm: 'relatorios', grupo: 'Gestão' },
  { rota: 'fiscal', titulo: 'Fiscal (contador)', icone: 'relatorios', perm: 'relatorios', grupo: 'Gestão' },
  { rota: 'usuarios', titulo: 'Usuários', icone: 'usuarios', perm: 'usuarios', grupo: 'Sistema' },
  { rota: 'config', titulo: 'Configurações', icone: 'config', perm: 'config', grupo: 'Sistema' },
];

const raiz = document.getElementById('app');
let limparPagina = null;

// ---------- Sessão ----------
function salvarSessao(dados) {
  estado.token = dados.token ?? estado.token;
  estado.usuario = dados.usuario;
  estado.permissoes = dados.permissoes;
  estado.modulos = dados.modulos || {};
  limparLiberacoes();
  try {
    localStorage.setItem('pdv_token', estado.token);
  } catch {}
}
function sair() {
  estado.token = null;
  estado.usuario = null;
  estado.permissoes = [];
  try {
    localStorage.removeItem('pdv_token');
  } catch {}
  telaLogin();
}
window.addEventListener('sessao-expirada', () => {
  if (estado.token) {
    toast('Sua sessão expirou. Entre novamente.', 'erro');
    sair();
  }
});

function telaSuspensa() {
  if (limparPagina) limparPagina();
  limparPagina = null;
  estado.token = null;
  raiz.innerHTML = `
    <div class="login-wrap"><div class="card login">
      <div class="brand"><div class="brand-logo">${icone('cadeado')}</div><div>LVG Sistemas PDV<small>Loja indisponível</small></div></div>
      <p style="margin:0">Esta loja está suspensa. Fale com o suporte.</p>
    </div></div>`;
}
window.addEventListener('loja-suspensa', telaSuspensa);

async function iniciar() {
  try {
    estado.loja = await api.get('/loja');
  } catch (e) {
    if (e.suspensa) return;
  }
  let token = null;
  try {
    token = localStorage.getItem('pdv_token');
  } catch {}
  if (token) {
    estado.token = token;
    try {
      salvarSessao(await api.get('/auth/me'));
      return entrar();
    } catch {
      estado.token = null;
    }
  }
  telaLogin();
}

// ---------- Login ----------
function telaLogin() {
  if (limparPagina) limparPagina();
  limparPagina = null;
  raiz.innerHTML = `
    <div class="login-wrap"><div class="card login">
      <div class="brand"><div class="brand-logo">${icone('pdv')}</div><div>${esc(estado.loja?.fantasia || estado.loja?.nome || 'LVG Sistemas PDV')}<small>Ponto de venda e gestão comercial</small></div></div>
      ${
        estado.loja?.demo
          ? `<div class="demo-quadro">
        <strong>Loja de demonstração</strong>
        <div>Gerente: <code>demo</code> / <code>demo</code></div>
        <div>Caixa: <code>caixa</code> / <code>caixa</code></div>
        <button class="btn btn-primary" type="button" data-demo-entrar>Entrar na demonstração</button>
      </div>`
          : ''
      }
      <form>
        <div class="field"><label for="lg">Login</label><input id="lg" name="login" autocomplete="username" required autofocus></div>
        <div class="field"><label for="sn">Senha</label><input id="sn" name="senha" type="password" autocomplete="current-password" required></div>
        <button class="btn btn-primary btn-lg" type="submit">Entrar</button>
        <p class="muted" data-msg style="margin:0;min-height:1.4em"></p>
      </form>
    </div></div>`;
  const form = raiz.querySelector('form');
  form.login.focus();
  raiz.querySelector('[data-demo-entrar]')?.addEventListener('click', () => {
    form.login.value = 'demo';
    form.senha.value = 'demo';
    form.requestSubmit();
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    form.querySelector('[data-msg]').textContent = '';
    try {
      salvarSessao(await api.post('/auth/login', { login: form.login.value.trim(), senha: form.senha.value }));
      if (!location.hash || location.hash === '#/') location.hash = '#/' + (pode('pdv') && estado.usuario.perfil === 'caixa' ? 'pdv' : 'dashboard');
      entrar();
    } catch (err) {
      const msg = form.querySelector('[data-msg]');
      msg.textContent = err.message;
      msg.style.color = 'var(--danger)';
      form.senha.select();
    } finally {
      btn.disabled = false;
    }
  };
}

// ---------- Layout ----------
/** Faixa da loja de demonstração: fica no fluxo da coluna principal, sem cobrir o menu nem o PDV. */
function faixaDemo() {
  const zap = String(estado.loja?.whatsapp || '').replace(/\D/g, '');
  const aviso = 'Loja de demonstração: os dados voltam ao início todo dia.';
  const gostou = zap ? ` Gostou? <a href="https://wa.me/${zap}" target="_blank" rel="noopener">Fale com a gente</a>` : '';
  return `<div class="faixa-demo" role="status">${aviso}${gostou}</div>`;
}

async function montarLayout() {
  try {
    estado.config = await api.get('/config');
  } catch {}
  // Módulos sem permissão, mas que um gerente pode liberar, aparecem com cadeado.
  const visiveis = PAGINAS.filter((p) => acessivel(p.perm));
  let grupo = '';
  const menu = visiveis
    .map((p) => {
      const sep = p.grupo !== grupo ? `<li class="menu-sep">${esc((grupo = p.grupo))}</li>` : '';
      const travado = !pode(p.perm);
      return `${sep}<li><a href="#/${p.rota}" data-rota="${p.rota}" class="${travado ? 'travado' : ''}" ${travado ? 'title="Precisa de liberação do gerente"' : ''}>${icone(p.icone)}<span>${esc(p.titulo)}</span>${travado ? `<span class="cadeado">${icone('cadeado')}</span>` : ''}</a></li>`;
    })
    .join('');
  const u = estado.usuario;
  const perfis = { admin: 'Administrador', gerente: 'Gerente', caixa: 'Operador de caixa' };
  const demo = !!estado.loja?.demo;
  raiz.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand"><div class="brand-logo">${icone('pdv')}</div><div>LVG Sistemas PDV<small>${esc(estado.config.empresa_fantasia || '')}</small></div></div>
        <ul class="menu">${menu}</ul>
        <div class="sidebar-foot">${esc(u.nome)}<br><span style="opacity:.7">${perfis[u.perfil]}</span></div>
      </aside>
      <div class="backdrop-menu" data-fechar-menu></div>
      <div class="main">
        ${demo ? `<div class="topo-fixo">${faixaDemo()}` : ''}
        <header class="topbar">
          <button class="btn btn-ghost btn-icon btn-menu" data-abrir-menu aria-label="Abrir menu">${icone('menu')}</button>
          <h1 data-titulo></h1>
          <div class="usuario">
            <div class="avatar" aria-hidden="true">${esc(u.nome.trim()[0]?.toUpperCase() || '?')}</div>
            <span class="nome">${esc(u.nome)}</span>
            <button class="btn btn-ghost btn-icon" data-senha title="Trocar minha senha" aria-label="Trocar minha senha">${icone('chave')}</button>
            <button class="btn btn-ghost btn-icon" data-sair title="Sair" aria-label="Sair">${icone('sair')}</button>
          </div>
        </header>
        ${demo ? '</div>' : ''}
        <main class="page" data-pagina></main>
      </div>
    </div>`;
  const layout = raiz.querySelector('.layout');
  raiz.querySelector('[data-abrir-menu]').onclick = () => layout.classList.add('menu-aberto');
  raiz.querySelector('[data-fechar-menu]').onclick = () => layout.classList.remove('menu-aberto');
  raiz.querySelector('[data-sair]').onclick = sair;
  raiz.querySelector('[data-senha]').onclick = trocarSenha;
  rotear();
}

/** Depois do login: se a senha ainda é a padrão, obriga a troca antes de abrir o sistema. */
function entrar() {
  if (estado.usuario?.trocar_senha) return telaTrocaSenha();
  montarLayout();
}

function telaTrocaSenha() {
  if (limparPagina) limparPagina();
  limparPagina = null;
  raiz.innerHTML = `
    <div class="login-wrap"><div class="card login">
      <div class="brand"><div class="brand-logo">${icone('chave')}</div><div>Crie uma senha nova<small>Primeiro acesso de ${esc(estado.usuario.nome)}</small></div></div>
      <p class="muted" style="margin-top:0">A senha padrão (admin123) é pública. Antes de usar o sistema, principalmente pela internet, troque por uma senha só sua.</p>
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
  form.atual.focus();
  raiz.querySelector('[data-sair]').onclick = sair;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = form.querySelector('[data-msg]');
    msg.textContent = '';
    if (form.nova.value !== form.conf.value) return (msg.textContent = 'A confirmação não confere com a nova senha.');
    try {
      await api.post('/auth/senha', { atual: form.atual.value, nova: form.nova.value });
      salvarSessao(await api.get('/auth/me'));
      toast('Senha trocada.', 'ok');
      montarLayout();
    } catch (err) {
      msg.textContent = err.message;
    }
  };
}

function trocarSenha() {
  formModal({
    titulo: 'Trocar minha senha',
    tamanho: 'sm',
    campos: [
      { nome: 'atual', rotulo: 'Senha atual', tipo: 'password', obrigatorio: true, attrs: 'autocomplete="current-password"' },
      { nome: 'nova', rotulo: 'Nova senha', tipo: 'password', obrigatorio: true, ajuda: 'Mínimo de 8 caracteres', attrs: 'autocomplete="new-password"' },
      { nome: 'conf', rotulo: 'Confirme a nova senha', tipo: 'password', obrigatorio: true, attrs: 'autocomplete="new-password"' },
    ],
    salvar: async (d) => {
      if (d.nova !== d.conf) throw new Error('A confirmação não confere com a nova senha');
      await api.post('/auth/senha', { atual: d.atual, nova: d.nova });
      toast('Senha alterada.', 'ok');
    },
  });
}

// ---------- Roteador ----------
async function rotear() {
  const antigo = raiz.querySelector('[data-pagina]');
  if (!antigo) return;
  // Contêiner novo a cada navegação: os eventos da página anterior não se acumulam.
  const pagEl = antigo.cloneNode(false);
  antigo.replaceWith(pagEl);
  const [rotaBruta, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  // Cada liberação vale só para a tela em que foi pedida.
  limparLiberacoes();
  let pag = PAGINAS.find((p) => p.rota === rotaBruta && acessivel(p.perm));
  if (!pag) {
    pag = PAGINAS.find((p) => pode(p.perm));
    if (location.hash !== '#/' + pag.rota) return void (location.hash = '#/' + pag.rota);
  }
  raiz.querySelectorAll('.menu a').forEach((a) => a.classList.toggle('ativo', a.dataset.rota === pag.rota));
  raiz.querySelector('.layout').classList.remove('menu-aberto');
  raiz.querySelector('[data-titulo]').textContent = pag.titulo;
  document.title = `${pag.titulo} · LVG Sistemas PDV`;
  if (limparPagina) {
    try {
      limparPagina();
    } catch {}
    limparPagina = null;
  }
  if (!pode(pag.perm)) {
    pagEl.innerHTML = `<div class="card pdv-vazio" style="max-width:520px;margin:40px auto">
      <div style="width:44px;height:44px;margin:0 auto 8px;color:var(--warn)">${icone('cadeado')}</div>
      <h2>${esc(pag.titulo)}: acesso bloqueado</h2>
      <p>Seu usuário não tem acesso a este módulo. Um gerente pode liberar agora, digitando a senha dele.</p>
      <button class="btn btn-primary btn-lg" data-liberar>Pedir liberação do gerente</button></div>`;
    const btn = pagEl.querySelector('[data-liberar]');
    btn.focus();
    btn.onclick = async () => {
      if (await pedirLiberacao(pag.perm)) carregarPagina(pag, pagEl, query);
    };
    return;
  }
  carregarPagina(pag, pagEl, query);
}

async function carregarPagina(pag, pagEl, query) {
  pagEl.innerHTML = '<p class="muted">Carregando...</p>';
  try {
    const mod = await import(`./pages/${pag.modulo || pag.rota}.js`);
    pagEl.innerHTML = '';
    const r = await mod.default(pagEl, { rota: pag.rota, params: new URLSearchParams(query) });
    if (typeof r === 'function') limparPagina = r;
  } catch (e) {
    console.error(e);
    pagEl.innerHTML = `<div class="aviso danger">Não foi possível carregar a página: ${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', () => estado.usuario && rotear());
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  erroToast(e.reason);
});

iniciar();
