// Configurações: empresa, comprovante, regras de venda e backup.
import { api, esc, formHtml, lerForm, toast, erroToast, estado, baixarArquivo, tabela, dataHoraBR } from '../core.js';
import { CSOSN_OPCOES, ORIGEM_OPCOES } from './produtos.js';

const CAMPOS = [
  { nome: 'empresa_nome', rotulo: 'Razão social', largura: 'w6' },
  { nome: 'empresa_fantasia', rotulo: 'Nome fantasia', largura: 'w6' },
  { nome: 'empresa_cnpj', rotulo: 'CNPJ', largura: 'w4' },
  { nome: 'empresa_telefone', rotulo: 'Telefone', largura: 'w4' },
  { nome: 'empresa_endereco', rotulo: 'Endereço', largura: 'w4' },
  { nome: 'cupom_rodape', rotulo: 'Mensagem de rodapé do comprovante', tipo: 'textarea' },
];
const REGRAS = [
  { nome: 'desconto_max_caixa', rotulo: 'Desconto máximo do operador de caixa (%)', tipo: 'number', largura: 'w6', ajuda: 'Soma dos descontos de item e geral em relação ao valor bruto da venda.' },
  { nome: 'permitir_estoque_negativo', rotulo: 'Permitir vender sem estoque (estoque negativo)', tipo: 'checkbox', largura: 'w6' },
  {
    nome: 'imposto_venda_pct',
    rotulo: 'Imposto sobre vendas (%)',
    tipo: 'number',
    largura: 'w6',
    ajuda: 'Alíquota média que a loja paga sobre o faturamento (ex.: Simples Nacional, veja o seu DAS). Usada na prévia de lucro dos produtos; cada produto pode ter a sua.',
  },
  { nome: 'markup_padrao', rotulo: 'Markup padrão para produtos novos (%)', tipo: 'number', largura: 'w6', ajuda: 'Sugestão de preço no cadastro e na entrada por XML.' },
];
const BACKUP = [
  { nome: 'backup_auto', rotulo: 'Fazer backup automático todos os dias', tipo: 'checkbox' },
  {
    nome: 'backup_pasta',
    rotulo: 'Pasta de backup',
    largura: 'w8',
    placeholder: 'Vazio = pasta data\\backups do sistema',
    ajuda: 'Use uma pasta do OneDrive ou do Google Drive (ex.: C:\\Users\\Loja\\OneDrive\\Backup PDV) para ter a cópia fora deste computador.',
  },
  { nome: 'backup_manter', rotulo: 'Guardar as últimas (cópias)', tipo: 'number', largura: 'w4', ajuda: 'Uma cópia por dia; as mais antigas são apagadas.' },
];
const NFCE = (cfg) => [
  { nome: 'nfce_habilitada', rotulo: 'Emitir NFC-e pelo sistema', tipo: 'checkbox', largura: 'w6' },
  {
    nome: 'nfce_ambiente',
    rotulo: 'Ambiente',
    tipo: 'select',
    largura: 'w6',
    opcoes: [
      ['homologacao', 'Homologação (testes, sem valor fiscal)'],
      ['producao', 'Produção (notas valendo)'],
    ],
  },
  {
    nome: 'nfce_token_homologacao',
    rotulo: 'Token de homologação da Focus NFe',
    tipo: 'password',
    largura: 'w6',
    placeholder: cfg.nfce_token_homologacao_definido ? '•••••• definido (deixe vazio para manter)' : 'Cole aqui o token de homologação',
    attrs: 'autocomplete="off"',
  },
  {
    nome: 'nfce_token_producao',
    rotulo: 'Token de produção da Focus NFe',
    tipo: 'password',
    largura: 'w6',
    placeholder: cfg.nfce_token_producao_definido ? '•••••• definido (deixe vazio para manter)' : 'Cole aqui o token de produção',
    attrs: 'autocomplete="off"',
  },
  { nome: 'nfce_csosn_padrao', rotulo: 'CSOSN padrão dos produtos', tipo: 'select', largura: 'w4', opcoes: CSOSN_OPCOES },
  { nome: 'nfce_cfop_padrao', rotulo: 'CFOP padrão', largura: 'w4', attrs: 'inputmode="numeric" maxlength="4"', ajuda: 'Produtos com CSOSN 500 usam 5405' },
  { nome: 'nfce_origem_padrao', rotulo: 'Origem padrão', tipo: 'select', largura: 'w4', opcoes: ORIGEM_OPCOES },
];
const tamanho = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.ceil(b / 1024)} KB`);

export default async function (el) {
  const cfg = await api.get('/config');
  const saas = estado.loja?.modo === 'saas'; // no SaaS a pasta e as opções de backup são do servidor
  el.innerHTML = `
    <form data-form>
      <div class="card"><h3>Dados da empresa</h3><p class="muted">Aparecem no comprovante de venda.</p>${formHtml(CAMPOS, cfg)}</div>
      <div class="card"><h3>Regras de venda</h3>${formHtml(REGRAS, { ...cfg, permitir_estoque_negativo: cfg.permitir_estoque_negativo === '1' })}</div>
      <div class="toolbar mt"><span class="spacer"></span><button class="btn btn-primary btn-lg">Salvar configurações</button></div>
    </form>
    <div class="card mt">
      <div class="card-head"><h3>NFC-e (nota fiscal ao consumidor)</h3><span class="badge ${cfg.nfce_habilitada === '1' ? (cfg.nfce_ambiente === 'producao' ? 'ok' : 'warn') : ''}">${
        cfg.nfce_habilitada === '1' ? (cfg.nfce_ambiente === 'producao' ? 'Ligada · produção' : 'Ligada · homologação') : 'Desligada'
      }</span></div>
      ${(cfg.empresa_cnpj || '').replace(/\D/g, '').length !== 14 ? '<div class="aviso warn">Preencha o CNPJ da empresa em Dados da empresa (acima) antes de emitir.</div>' : ''}
      <details class="mb"><summary><b>O que precisa estar pronto antes</b> (feito uma vez, fora do sistema)</summary>
        <ol class="muted">
          <li>Inscrição estadual ativa e <b>credenciamento para NFC-e na SEFAZ-RO</b>.</li>
          <li><b>CSC</b> (código de segurança do contribuinte) gerado no portal da SEFAZ-RO.</li>
          <li>Conta na <b>Focus NFe</b> com a empresa cadastrada: certificado digital <b>A1</b> (e-CNPJ) e a senha dele, o CSC e o regime tributário <b>MEI</b>.</li>
          <li>Copie os <b>tokens</b> de homologação e de produção do painel da Focus NFe para os campos abaixo.</li>
          <li>Preencha o <b>NCM</b> de cada produto (no cadastro ou pela entrada de XML).</li>
          <li>Teste em <b>homologação</b> e só então mude para produção.</li>
        </ol>
      </details>
      <form data-form-nfce>${formHtml(NFCE(cfg), { ...cfg, nfce_habilitada: cfg.nfce_habilitada === '1' })}
        <div class="toolbar mt" style="margin-bottom:0"><span class="spacer"></span><button class="btn">Salvar NFC-e</button></div>
      </form>
    </div>
    <div class="card mt">
      <div class="card-head"><h3>Backup</h3><div class="acoes"><button class="btn btn-primary" data-agora>Fazer backup agora</button><button class="btn" data-baixar>Baixar uma cópia</button></div></div>
      <div data-status></div>
      ${saas ? '' : `<form data-form-backup class="mt">${formHtml(BACKUP, { ...cfg, backup_auto: cfg.backup_auto === '1' })}
        <div class="toolbar mt" style="margin-bottom:0"><span class="spacer"></span><button class="btn">Salvar opções de backup</button></div>
      </form>`}
      <div data-arquivos class="mt"></div>
      ${saas ? '' : `<details class="mt"><summary><b>Como restaurar um backup</b></summary>
        <ol class="muted">
          <li>Feche a janela preta do sistema (ou pare o servidor).</li>
          <li>Na pasta do sistema, abra <code>data</code> e renomeie o <code>pdv.db</code> atual para <code>pdv-antigo.db</code>. Apague também <code>pdv.db-wal</code> e <code>pdv.db-shm</code>, se existirem.</li>
          <li>Copie o arquivo de backup escolhido (ex.: <code>pdv-2026-11-27.db</code>) para a pasta <code>data</code> e renomeie-o para <code>pdv.db</code>.</li>
          <li>Inicie o sistema de novo com o <code>iniciar.bat</code>.</li>
        </ol>
      </details>`}
    </div>`;

  async function status() {
    try {
      const s = await api.get('/backup/status');
      el.querySelector('[data-status]').innerHTML = `
        ${s.erro ? `<div class="aviso danger">Último erro de backup: ${esc(s.erro)}</div>` : ''}
        ${!s.automatico && !saas ? '<div class="aviso warn">O backup automático está desligado.</div>' : ''}
        <div class="grid ${saas ? '' : 'grid-2'}">
          <div class="kpi"><span class="rotulo">Último backup</span><span class="valor" style="font-size:18px">${s.ultimo ? dataHoraBR(s.ultimo) : 'Nunca'}</span></div>
          ${saas ? '' : `<div class="kpi"><span class="rotulo">Pasta</span><span class="mono" style="word-break:break-all">${esc(s.pasta)}</span></div>`}
        </div>`;
      el.querySelector('[data-arquivos]').innerHTML = tabela(
        [
          { titulo: 'Cópia', render: (a) => `<span class="mono">${esc(a.nome)}</span>` },
          { titulo: 'Gravada em', render: (a) => esc(new Date(a.modificado).toLocaleString('pt-BR')) },
          { titulo: 'Tamanho', classe: 'num', render: (a) => tamanho(a.tamanho) },
        ],
        s.arquivos,
        { vazio: 'Nenhuma cópia nesta pasta ainda.' }
      );
    } catch (e) {
      erroToast(e);
    }
  }

  const form = el.querySelector('[data-form]');
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      estado.config = await api.put('/config', lerForm(form, [...CAMPOS, ...REGRAS]));
      toast('Configurações salvas.', 'ok');
    } catch (err) {
      erroToast(err);
    }
  };
  const formN = el.querySelector('[data-form-nfce]');
  formN.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const d = lerForm(formN, NFCE(cfg));
      if (d.nfce_ambiente === 'producao' && d.nfce_habilitada && cfg.nfce_ambiente !== 'producao') {
        const { confirmar } = await import('../core.js');
        if (!(await confirmar('Em <b>produção</b> as NFC-e têm valor fiscal e são enviadas de verdade à SEFAZ. Já testou em homologação?', { titulo: 'Mudar para produção', texto: 'Sim, mudar' }))) return;
      }
      estado.config = await api.put('/config', d);
      Object.assign(cfg, estado.config);
      for (const amb of ['homologacao', 'producao']) {
        const campo = formN['nfce_token_' + amb];
        campo.value = '';
        if (cfg[`nfce_token_${amb}_definido`]) campo.placeholder = '•••••• definido (deixe vazio para manter)';
      }
      toast('Configuração da NFC-e salva.', 'ok');
    } catch (err) {
      erroToast(err);
    }
  };
  const formB = el.querySelector('[data-form-backup]'); // não existe no SaaS (o backup é gerido pelo servidor)
  if (formB) formB.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const d = lerForm(formB, BACKUP);
      if (d.backup_manter === null) d.backup_manter = 30;
      await api.put('/config', d);
      toast('Opções de backup salvas.', 'ok');
      status();
    } catch (err) {
      erroToast(err);
    }
  };
  el.querySelector('[data-agora]').onclick = async (e) => {
    e.target.disabled = true;
    try {
      const r = await api.post('/backup/agora');
      toast(`Backup salvo (${tamanho(r.tamanho)}).`, 'ok');
    } catch (err) {
      erroToast(err);
    } finally {
      e.target.disabled = false;
      status();
    }
  };
  el.querySelector('[data-baixar]').onclick = async (e) => {
    e.target.disabled = true;
    try {
      await baixarArquivo('/backup', 'pdv-backup.db');
    } catch (err) {
      erroToast(err);
    } finally {
      e.target.disabled = false;
    }
  };
  await status();
}
