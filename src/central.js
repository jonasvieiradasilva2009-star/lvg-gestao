// Banco central do SaaS: cadastro de lojas, operadores do painel e trilha de eventos.
import Database from 'better-sqlite3';
import path from 'node:path';
import { DATA_DIR } from './modo.js';
import { HttpError } from './util.js';

const SQL_CENTRAL = `
CREATE TABLE IF NOT EXISTS lojas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apelido TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nome TEXT NOT NULL,
  cnpj TEXT,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','suspensa')),
  admin_usuario_id INTEGER,
  criada_em TEXT NOT NULL,
  ultimo_acesso TEXT,
  observacao TEXT
);
CREATE TABLE IF NOT EXISTS operadores (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1,
  trocar_senha INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  senha_alterada_em TEXT
);
CREATE TABLE IF NOT EXISTS eventos_painel (
  id INTEGER PRIMARY KEY,
  operador_id INTEGER REFERENCES operadores(id),
  loja_id INTEGER REFERENCES lojas(id),
  acao TEXT NOT NULL,
  detalhe TEXT,
  data TEXT NOT NULL
);
`;

let conexao = null;

/** Banco central, aberto sob demanda em DATA_DIR/central.db. */
export function central() {
  if (!conexao) {
    conexao = new Database(path.join(DATA_DIR, 'central.db'));
    conexao.pragma('journal_mode = WAL');
    conexao.pragma('foreign_keys = ON');
    conexao.pragma('busy_timeout = 5000');
    conexao.exec(SQL_CENTRAL);
    // Migração: central.db criado antes da coluna senha_alterada_em.
    if (!conexao.prepare('PRAGMA table_info(operadores)').all().some((c) => c.name === 'senha_alterada_em'))
      conexao.exec('ALTER TABLE operadores ADD COLUMN senha_alterada_em TEXT');
  }
  return conexao;
}

/** Fecha o banco central (testes). */
export function fecharCentral() {
  conexao?.close();
  conexao = null;
}

const RESERVADOS = new Set(['painel', 'www', 'api', 'admin', 'app', 'static', 'mail']);

/** Normaliza (minúsculas) e valida o apelido usado como subdomínio da loja. */
export function validarApelido(apelido) {
  const a = String(apelido ?? '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/.test(a)) {
    throw new HttpError(400, 'Endereço inválido: use de 3 a 30 letras minúsculas, números ou hífen');
  }
  if (RESERVADOS.has(a)) throw new HttpError(400, 'Este endereço é reservado');
  return a;
}

export const lojaPorApelido = (apelido) => central().prepare('SELECT * FROM lojas WHERE apelido = ?').get(String(apelido ?? '')) ?? null;
export const lojaPorId = (id) => central().prepare('SELECT * FROM lojas WHERE id = ?').get(id) ?? null;
export const listarLojas = () => central().prepare('SELECT * FROM lojas ORDER BY nome COLLATE NOCASE').all();

export function registrarEvento(operadorId, lojaId, acao, detalhe = '') {
  central()
    .prepare('INSERT INTO eventos_painel (operador_id, loja_id, acao, detalhe, data) VALUES (?,?,?,?,?)')
    .run(operadorId ?? null, lojaId ?? null, acao, detalhe, new Date().toISOString());
}

const ultimoToque = new Map();

/** Grava o último acesso da loja, no máximo uma vez por minuto. */
/** Cópia consistente do banco central (usa a API de backup do SQLite). */
export const copiarCentral = (destino) => central().backup(destino);

export function tocarAcesso(lojaId) {
  const agoraMs = Date.now();
  if (agoraMs - (ultimoToque.get(lojaId) ?? 0) < 60_000) return;
  ultimoToque.set(lojaId, agoraMs);
  central().prepare('UPDATE lojas SET ultimo_acesso = ? WHERE id = ?').run(new Date(agoraMs).toISOString(), lojaId);
}
