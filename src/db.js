// Banco SQLite: esquema, configurações padrão e dados iniciais.
// Cada loja tem a sua conexão; `db` resolve a conexão do contexto atual (AsyncLocalStorage).
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { agora } from './util.js';
import { SAAS, DATA_DIR } from './modo.js';

export { DATA_DIR };

/** Texto sem acentos e em minúsculas, para buscas. Também registrado no SQLite como sa(). */
export function sa(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const SQL_ESQUEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,
  perfil TEXT NOT NULL CHECK (perfil IN ('admin','gerente','caixa')),
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT
);
CREATE TABLE IF NOT EXISTS categorias (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  codigo_barras TEXT,
  nome TEXT NOT NULL,
  categoria_id INTEGER REFERENCES categorias(id),
  unidade TEXT NOT NULL DEFAULT 'UN',
  preco_custo REAL NOT NULL DEFAULT 0,
  preco_venda REAL NOT NULL DEFAULT 0,
  estoque REAL NOT NULL DEFAULT 0,
  estoque_minimo REAL NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_produtos_barras ON produtos(codigo_barras);
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  cpf_cnpj TEXT,
  telefone TEXT,
  email TEXT,
  endereco TEXT,
  limite_credito REAL NOT NULL DEFAULT 0,
  observacao TEXT
);
CREATE TABLE IF NOT EXISTS fornecedores (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  cnpj TEXT,
  contato TEXT,
  telefone TEXT,
  email TEXT,
  endereco TEXT
);
CREATE TABLE IF NOT EXISTS caixas (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  abertura TEXT NOT NULL,
  fechamento TEXT,
  valor_inicial REAL NOT NULL DEFAULT 0,
  valor_informado REAL,
  valor_esperado REAL,
  diferenca REAL,
  status TEXT NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','FECHADO')),
  observacao TEXT
);
CREATE INDEX IF NOT EXISTS ix_caixas_usuario ON caixas(usuario_id, status);
CREATE TABLE IF NOT EXISTS caixa_mov (
  id INTEGER PRIMARY KEY,
  caixa_id INTEGER NOT NULL REFERENCES caixas(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('SANGRIA','SUPRIMENTO')),
  valor REAL NOT NULL,
  motivo TEXT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vendas (
  id INTEGER PRIMARY KEY,
  caixa_id INTEGER NOT NULL REFERENCES caixas(id),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  cliente_id INTEGER REFERENCES clientes(id),
  data TEXT NOT NULL,
  subtotal REAL NOT NULL,
  desconto REAL NOT NULL DEFAULT 0,
  acrescimo REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  valor_pago REAL NOT NULL,
  troco REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CONCLUIDA' CHECK (status IN ('CONCLUIDA','CANCELADA')),
  cancelado_em TEXT,
  cancelado_por INTEGER REFERENCES usuarios(id),
  motivo_cancelamento TEXT
);
CREATE INDEX IF NOT EXISTS ix_vendas_data ON vendas(data);
CREATE INDEX IF NOT EXISTS ix_vendas_caixa ON vendas(caixa_id);
CREATE TABLE IF NOT EXISTS venda_itens (
  id INTEGER PRIMARY KEY,
  venda_id INTEGER NOT NULL REFERENCES vendas(id),
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  descricao TEXT NOT NULL,
  quantidade REAL NOT NULL,
  preco_unit REAL NOT NULL,
  custo_unit REAL NOT NULL DEFAULT 0,
  desconto REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_itens_venda ON venda_itens(venda_id);
CREATE INDEX IF NOT EXISTS ix_itens_produto ON venda_itens(produto_id);
CREATE TABLE IF NOT EXISTS venda_pagamentos (
  id INTEGER PRIMARY KEY,
  venda_id INTEGER NOT NULL REFERENCES vendas(id),
  forma TEXT NOT NULL CHECK (forma IN ('DINHEIRO','CREDITO','DEBITO','PIX','CREDIARIO')),
  valor REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_pag_venda ON venda_pagamentos(venda_id);
CREATE TABLE IF NOT EXISTS estoque_mov (
  id INTEGER PRIMARY KEY,
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA','SAIDA','AJUSTE','VENDA','CANCELAMENTO')),
  quantidade REAL NOT NULL,
  saldo_apos REAL NOT NULL,
  custo_unit REAL,
  motivo TEXT,
  fornecedor_id INTEGER REFERENCES fornecedores(id),
  venda_id INTEGER REFERENCES vendas(id),
  usuario_id INTEGER REFERENCES usuarios(id),
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_estmov_produto ON estoque_mov(produto_id);
CREATE INDEX IF NOT EXISTS ix_estmov_data ON estoque_mov(data);
CREATE TABLE IF NOT EXISTS contas (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('PAGAR','RECEBER')),
  descricao TEXT NOT NULL,
  categoria TEXT,
  valor REAL NOT NULL,
  vencimento TEXT NOT NULL,
  data_pagamento TEXT,
  valor_pago REAL,
  forma_pagamento TEXT,
  status TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status IN ('ABERTA','PAGA','CANCELADA')),
  cliente_id INTEGER REFERENCES clientes(id),
  fornecedor_id INTEGER REFERENCES fornecedores(id),
  venda_id INTEGER REFERENCES vendas(id),
  observacao TEXT
);
CREATE INDEX IF NOT EXISTS ix_contas_venc ON contas(tipo, status, vencimento);
CREATE INDEX IF NOT EXISTS ix_contas_cliente ON contas(cliente_id);
CREATE INDEX IF NOT EXISTS ix_contas_venda ON contas(venda_id);
-- Código do produto no fornecedor -> produto da loja (aprendido na entrada por XML).
CREATE TABLE IF NOT EXISTS produto_fornecedor (
  fornecedor_id INTEGER NOT NULL REFERENCES fornecedores(id),
  codigo_fornecedor TEXT NOT NULL,
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  fator REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (fornecedor_id, codigo_fornecedor)
);
CREATE TABLE IF NOT EXISTS notas_entrada (
  id INTEGER PRIMARY KEY,
  chave TEXT NOT NULL UNIQUE,
  numero TEXT,
  serie TEXT,
  emissao TEXT,
  fornecedor_id INTEGER REFERENCES fornecedores(id),
  valor_total REAL,
  usuario_id INTEGER REFERENCES usuarios(id),
  data TEXT NOT NULL
);
-- Registro de cada liberação dada por um gerente a outro usuário.
CREATE TABLE IF NOT EXISTS liberacoes (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  supervisor_id INTEGER NOT NULL REFERENCES usuarios(id),
  permissao TEXT NOT NULL,
  data TEXT NOT NULL
);
`;

// NFC-e: uma linha por tentativa de emissão (a mais recente é a que vale para a venda).
const SQL_NFCE = `
CREATE TABLE IF NOT EXISTS nfce (
  id INTEGER PRIMARY KEY,
  venda_id INTEGER NOT NULL REFERENCES vendas(id),
  ref TEXT NOT NULL UNIQUE,
  ambiente TEXT NOT NULL,
  status TEXT NOT NULL,
  status_sefaz TEXT,
  mensagem TEXT,
  numero TEXT,
  serie TEXT,
  chave TEXT,
  qrcode_url TEXT,
  url_consulta TEXT,
  caminho_danfe TEXT,
  caminho_xml TEXT,
  contingencia INTEGER NOT NULL DEFAULT 0,
  cpf_cnpj_destinatario TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  criada_em TEXT NOT NULL,
  atualizada_em TEXT,
  cancelada_em TEXT,
  justificativa_cancelamento TEXT
);
CREATE INDEX IF NOT EXISTS ix_nfce_venda ON nfce(venda_id);

-- XMLs fiscais guardados no banco (NFC-e autorizada/cancelada/denegada e NF-e de compra).
CREATE TABLE IF NOT EXISTS xml_fiscal (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('nfce','nfce_cancelamento','nfe_entrada')),
  ref_id INTEGER NOT NULL,
  chave TEXT,
  xml TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE (tipo, ref_id)
);
`;

export const CONFIG_PADRAO = {
  empresa_nome: 'Minha Empresa LTDA',
  empresa_fantasia: 'Minha Loja',
  empresa_cnpj: '',
  empresa_endereco: '',
  empresa_telefone: '',
  cupom_rodape: 'Obrigado pela preferência! Volte sempre.',
  permitir_estoque_negativo: '0',
  desconto_max_caixa: '10',
  backup_auto: '1',
  backup_pasta: '',
  backup_manter: '30',
  imposto_venda_pct: '0',
  markup_padrao: '50',
  nfce_habilitada: '0',
  nfce_ambiente: 'homologacao',
  nfce_token_homologacao: '',
  nfce_token_producao: '',
  nfce_csosn_padrao: '102',
  nfce_cfop_padrao: '5102',
  nfce_origem_padrao: '0',
};

/** Abre (e cria/atualiza) o banco de uma loja. Com `seed`, cria o admin e os dados de demonstração. */
export function abrirBanco(arquivo, { seed = true, empresa = null } = {}) {
  const db = new Database(arquivo);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.function('sa', { deterministic: true }, (s) => (s === null ? null : sa(s)));

  db.exec(SQL_ESQUEMA);

  // Migrações de colunas (bancos criados na versão 1.0/1.1).
  const colunas = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!colunas('usuarios').includes('permissoes_extras')) db.exec("ALTER TABLE usuarios ADD COLUMN permissoes_extras TEXT NOT NULL DEFAULT '[]'");
  if (!colunas('usuarios').includes('trocar_senha')) {
    db.exec('ALTER TABLE usuarios ADD COLUMN trocar_senha INTEGER NOT NULL DEFAULT 0');
    // Banco antigo com a senha padrão do admin: exige a troca no próximo acesso.
    const adm = db.prepare("SELECT id, senha_hash FROM usuarios WHERE login = 'admin'").get();
    if (adm && bcrypt.compareSync('admin123', adm.senha_hash)) db.prepare('UPDATE usuarios SET trocar_senha = 1 WHERE id = ?').run(adm.id);
  }
  if (!colunas('produtos').includes('ncm')) db.exec('ALTER TABLE produtos ADD COLUMN ncm TEXT');
  if (!colunas('produtos').includes('aliquota_imposto')) db.exec('ALTER TABLE produtos ADD COLUMN aliquota_imposto REAL');
  // Dados fiscais por produto (vazios = padrão da configuração da NFC-e).
  for (const c of ['csosn', 'cfop', 'origem']) if (!colunas('produtos').includes(c)) db.exec(`ALTER TABLE produtos ADD COLUMN ${c} TEXT`);

  db.exec(SQL_NFCE);
  if (!colunas('nfce').includes('caminho_xml_cancelamento')) db.exec('ALTER TABLE nfce ADD COLUMN caminho_xml_cancelamento TEXT');
  if (!colunas('nfce').includes('xml_falhou_em')) db.exec('ALTER TABLE nfce ADD COLUMN xml_falhou_em TEXT');

  const insConfig = db.prepare('INSERT OR IGNORE INTO config (chave, valor) VALUES (?, ?)');
  for (const [k, v] of Object.entries(CONFIG_PADRAO)) insConfig.run(k, v);
  if (empresa) {
    const upd = db.prepare('UPDATE config SET valor = ? WHERE chave = ?');
    for (const k of ['empresa_nome', 'empresa_fantasia', 'empresa_cnpj']) if (empresa[k] !== undefined) upd.run(empresa[k], k);
  }

  // Usuário inicial e dados de demonstração (apenas em banco vazio).
  if (seed && db.prepare('SELECT COUNT(*) n FROM usuarios').get().n === 0) {
    const semear = db.transaction(() => {
      const adminId = db
        .prepare("INSERT INTO usuarios (nome, login, senha_hash, perfil, ativo, criado_em, trocar_senha) VALUES (?,?,?,?,1,?,1)")
        .run('Administrador', 'admin', bcrypt.hashSync('admin123', 10), 'admin', agora()).lastInsertRowid;
  
      if (process.env.SEED_DEMO === '0') return;
  
      const cats = ['Bebidas', 'Mercearia', 'Limpeza', 'Higiene', 'Hortifrúti'];
      const catId = {};
      for (const c of cats) catId[c] = db.prepare('INSERT INTO categorias (nome) VALUES (?)').run(c).lastInsertRowid;
  
      const produtos = [
        ['0001', '7894900011517', 'Refrigerante Cola 2L', 'Bebidas', 'UN', 6.2, 9.99, 48, 12],
        ['0002', '7894900530001', 'Água Mineral 500ml', 'Bebidas', 'UN', 0.9, 2.5, 120, 24],
        ['0003', '7891000315507', 'Suco de Uva Integral 1L', 'Bebidas', 'UN', 7.5, 12.9, 20, 6],
        ['0004', '7896006716112', 'Arroz Branco Tipo 1 5kg', 'Mercearia', 'UN', 19.5, 27.9, 30, 10],
        ['0005', '7896102000016', 'Feijão Carioca 1kg', 'Mercearia', 'UN', 5.8, 8.49, 40, 10],
        ['0006', '7891910000197', 'Açúcar Refinado 1kg', 'Mercearia', 'UN', 3.6, 5.29, 35, 10],
        ['0007', '7896005800027', 'Café Torrado e Moído 500g', 'Mercearia', 'UN', 14.0, 21.9, 25, 8],
        ['0008', '7891024134702', 'Detergente Líquido 500ml', 'Limpeza', 'UN', 1.7, 2.99, 60, 12],
        ['0009', '7896098900208', 'Sabão em Pó 1kg', 'Limpeza', 'UN', 9.9, 15.9, 4, 6],
        ['0010', '7891150064010', 'Sabonete 85g', 'Higiene', 'UN', 1.4, 2.79, 80, 20],
        ['0011', '', 'Banana Prata', 'Hortifrúti', 'KG', 3.2, 6.99, 25.5, 5],
        ['0012', '', 'Tomate Italiano', 'Hortifrúti', 'KG', 4.5, 8.99, 3, 5],
      ];
      const insP = db.prepare(
        'INSERT INTO produtos (codigo, codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo) VALUES (?,?,?,?,?,?,?,?,?,1)'
      );
      const insMov = db.prepare(
        "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, usuario_id, data) VALUES (?, 'ENTRADA', ?, ?, ?, 'Estoque inicial', ?, ?)"
      );
      for (const [cod, barras, nome, cat, un, custo, venda, est, min] of produtos) {
        const id = insP.run(cod, barras || null, nome, catId[cat], un, custo, venda, est, min).lastInsertRowid;
        insMov.run(id, est, est, custo, adminId, agora());
      }
      db.prepare(
        'INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, limite_credito, observacao) VALUES (?,?,?,?,?,?,?)'
      ).run('Maria da Silva', '123.456.789-09', '(11) 98888-7777', 'maria@exemplo.com', 'Rua das Flores, 100', 500, 'Cliente de demonstração');
      db.prepare('INSERT INTO fornecedores (nome, cnpj, contato, telefone, email, endereco) VALUES (?,?,?,?,?,?)').run(
        'Distribuidora Exemplo LTDA', '12.345.678/0001-90', 'João', '(11) 3333-4444', 'vendas@distribuidora.com', 'Av. Central, 500'
      );
    });
    semear();
  }
  return db;
}

// ---------- Contexto: qual banco cada operação usa ----------
const ctx = new AsyncLocalStorage();
let bancoLocal = null;

/** Roda `fn` usando a conexão `conn` (e o id da loja) como banco atual. */
export const comBanco = (conn, fn, lojaId = 0) => ctx.run({ conn, lojaId }, fn);

/** Id da loja do contexto (0 no modo local). */
export const lojaAtual = () => ctx.getStore()?.lojaId ?? 0;

/** Conexão do contexto. Sem contexto: banco local (modo local) ou erro (SaaS). */
export function bancoAtual() {
  const c = ctx.getStore();
  if (c) return c.conn;
  if (SAAS) throw new Error('Banco da loja não definido nesta operação');
  return (bancoLocal ??= abrirBanco(path.join(DATA_DIR, 'pdv.db')));
}

export const db = new Proxy(
  {},
  {
    get(_, prop) {
      const conn = bancoAtual();
      const v = conn[prop];
      return typeof v === 'function' ? v.bind(conn) : v;
    },
  }
);

// Cache de consultas preparadas por conexão.
const cacheSt = new WeakMap();
export function st(sql) {
  const conn = bancoAtual();
  let m = cacheSt.get(conn);
  if (!m) cacheSt.set(conn, (m = new Map()));
  let s = m.get(sql);
  if (!s) m.set(sql, (s = conn.prepare(sql)));
  return s;
}

export function lerConfig() {
  const cfg = { ...CONFIG_PADRAO };
  for (const { chave, valor } of bancoAtual().prepare('SELECT chave, valor FROM config').all()) cfg[chave] = valor;
  return cfg;
}
