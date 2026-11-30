// Usuários: cadastro, perfil, ativação e troca de senha.
import { api, esc, dataHoraBR, formModal, tabela, on, toast, confirmar, estado, icone } from '../core.js';

const PERFIS = [
  ['caixa', 'Operador de caixa'],
  ['gerente', 'Gerente'],
  ['admin', 'Administrador'],
];
const nomePerfil = (p) => PERFIS.find((x) => x[0] === p)?.[1] || p;

export default async function (el) {
  el.innerHTML = `
    <div class="toolbar"><span class="spacer"></span><button class="btn btn-primary" data-novo>${icone('mais')} Novo usuário</button></div>
    <div data-lista></div>
    <div class="card mt"><h3>Perfis de acesso</h3>
      <ul class="lista-simples">
        <li><b>Operador de caixa</b><span class="muted">PDV e Caixa. Outros módulos: acessos extras marcados no usuário ou liberação na hora pela senha de um gerente</span></li>
        <li><b>Gerente</b><span class="muted">Tudo do caixa + vendas de todos, cancelamento, produtos, estoque, fornecedores, financeiro e relatórios</span></li>
        <li><b>Administrador</b><span class="muted">Tudo do gerente + usuários, configurações e backup</span></li>
      </ul></div>
    <div class="card mt"><h3>Liberações recentes pelo gerente</h3><div data-libs></div></div>`;
  api.get('/liberacoes').then((l) => {
    el.querySelector('[data-libs]').innerHTML = tabela(
      [
        { titulo: 'Data', render: (x) => dataHoraBR(x.data) },
        { titulo: 'Usuário', campo: 'usuario' },
        { titulo: 'Liberado', campo: 'permissao_nome' },
        { titulo: 'Liberado por', campo: 'supervisor' },
      ],
      l,
      { vazio: 'Nenhuma liberação ainda.' }
    );
  });
  let linhas = [];

  async function carregar() {
    linhas = await api.get('/usuarios');
    el.querySelector('[data-lista]').innerHTML = tabela(
      [
        { titulo: 'Nome', render: (u) => `<b>${esc(u.nome)}</b>${u.id === estado.usuario.id ? ' <span class="badge info">você</span>' : ''}` },
        { titulo: 'Login', render: (u) => `<span class="mono">${esc(u.login)}</span>` },
        {
          titulo: 'Perfil',
          render: (u) =>
            esc(nomePerfil(u.perfil)) +
            (u.perfil === 'caixa' && u.permissoes_extras.length ? `<br><small>+ ${esc(u.permissoes_extras.map((p) => estado.modulos[p] || p).join(', '))}</small>` : ''),
        },
        { titulo: 'Situação', render: (u) => (u.ativo ? '<span class="badge ok">Ativo</span>' : '<span class="badge">Inativo</span>') },
        { titulo: 'Criado em', render: (u) => dataHoraBR(u.criado_em) },
        {
          titulo: '',
          classe: 'right',
          render: (u) =>
            `<div class="acoes"><button class="btn btn-ghost btn-icon btn-sm" data-editar title="Editar" aria-label="Editar">${icone('editar')}</button>${
              u.id === estado.usuario.id ? '' : `<button class="btn btn-ghost btn-icon btn-sm" data-excluir title="Excluir" aria-label="Excluir">${icone('lixo')}</button>`
            }</div>`,
        },
      ],
      linhas,
      { id: (u) => u.id, linhaClasse: (u) => (u.ativo ? '' : 'inativo') }
    );
  }

  async function editar(u = null) {
    const extras = Object.entries(estado.modulos);
    const marcados = new Set(u?.permissoes_extras || []);
    const r = await formModal({
      titulo: u ? `Editar usuário ${u.login}` : 'Novo usuário',
      tamanho: 'lg',
      campos: [
        { nome: 'nome', rotulo: 'Nome', obrigatorio: true },
        { nome: 'login', rotulo: 'Login', obrigatorio: true, largura: 'w6', attrs: 'autocomplete="off" autocapitalize="none"' },
        { nome: 'perfil', rotulo: 'Perfil', tipo: 'select', largura: 'w6', opcoes: PERFIS },
        { nome: 'senha', rotulo: u ? 'Nova senha (deixe em branco para manter)' : 'Senha', tipo: 'password', obrigatorio: !u, ajuda: 'Mínimo de 6 caracteres', attrs: 'autocomplete="new-password"' },
        { nome: 'ativo', rotulo: 'Usuário ativo', tipo: 'checkbox' },
        {
          tipo: 'html',
          html: `<div data-extras><h3 style="margin:8px 0 2px">Acessos extras</h3>
            <p class="muted" style="margin:0 0 8px">O operador de caixa acessa só o PDV e o Caixa. Marque o que mais ele pode usar sem pedir a senha do gerente.</p>
            <div class="checks">${extras
              .map(([p, nome]) => `<label class="check"><input type="checkbox" data-extra="${esc(p)}" ${marcados.has(p) ? 'checked' : ''}> ${esc(nome)}</label>`)
              .join('')}</div></div>
            <p class="muted hidden" data-extras-aviso>Gerentes e administradores já têm acesso a todos os módulos de gestão.</p>`,
        },
      ],
      valores: u ? { ...u, ativo: !!u.ativo } : { perfil: 'caixa', ativo: true },
      aoAbrir: (ctx) => {
        const sel = ctx.el.querySelector('[name=perfil]');
        const ajustar = () => {
          const caixa = sel.value === 'caixa';
          ctx.el.querySelector('[data-extras]').classList.toggle('hidden', !caixa);
          ctx.el.querySelector('[data-extras-aviso]').classList.toggle('hidden', caixa);
        };
        sel.addEventListener('change', ajustar);
        ajustar();
      },
      salvar: (d, ctx) => {
        if (!d.senha) delete d.senha;
        d.permissoes_extras = d.perfil === 'caixa' ? [...ctx.el.querySelectorAll('[data-extra]:checked')].map((c) => c.dataset.extra) : [];
        return u ? api.put('/usuarios/' + u.id, d) : api.post('/usuarios', d);
      },
    });
    if (r) {
      toast(u ? 'Usuário atualizado.' : 'Usuário criado.', 'ok');
      carregar();
    }
  }

  const lista = el.querySelector('[data-lista]');
  const achar = (b) => linhas.find((u) => u.id === Number(b.closest('tr').dataset.id));
  on(lista, 'click', '[data-editar]', (_e, b) => editar(achar(b)));
  on(lista, 'click', '[data-excluir]', async (_e, b) => {
    const u = achar(b);
    if (!(await confirmar(`Excluir o usuário "${esc(u.nome)}"? Se ele já tiver movimentações, será apenas inativado.`, { perigo: true, texto: 'Excluir' }))) return;
    try {
      const r = await api.del('/usuarios/' + u.id);
      toast(r.inativado ? 'O usuário tem movimentações e foi inativado.' : 'Usuário excluído.', 'ok');
      carregar();
    } catch (e) {
      toast(e.message, 'erro');
    }
  });
  el.querySelector('[data-novo]').onclick = () => editar();
  await carregar();
}
