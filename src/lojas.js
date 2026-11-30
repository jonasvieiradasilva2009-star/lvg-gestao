// Bancos das lojas (um arquivo por loja) e cache de conexões abertas.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { abrirBanco } from './db.js';
import { DATA_DIR } from './modo.js';
import { HttpError, agora } from './util.js';

const limite = () => Number(process.env.LOJAS_ABERTAS) || 50;

/** Pasta de dados da loja. */
export const pastaLoja = (id) => path.join(DATA_DIR, 'lojas', String(id));
const arquivoLoja = (id) => path.join(pastaLoja(id), 'pdv.db');

// id -> { conn, uso, ultimo }
const cache = new Map();
let relogio = 0;

/** Senha temporária de 12 caracteres alfanuméricos. */
export function senhaTemp() {
  let s = '';
  while (s.length < 12) s += crypto.randomBytes(12).toString('base64url').replace(/[-_]/g, '');
  return s.slice(0, 12);
}

/** Cria a pasta e o banco da loja, com o administrador inicial (troca de senha obrigatória). */
export function criarBancoLoja(id, { empresa, admin }) {
  // Nunca reaproveita uma pasta existente: poderia ser de outra loja (id reutilizado).
  if (fs.existsSync(pastaLoja(id))) throw new HttpError(409, 'Já existe uma pasta de dados para esta loja');
  fs.mkdirSync(pastaLoja(id), { recursive: true });
  const conn = abrirBanco(arquivoLoja(id), { seed: false, empresa });
  try {
    const senhaTemporaria = senhaTemp();
    const usuarioId = conn
      .prepare('INSERT INTO usuarios (nome, login, senha_hash, perfil, ativo, criado_em, trocar_senha) VALUES (?,?,?,?,1,?,1)')
      .run(admin.nome, admin.login, bcrypt.hashSync(senhaTemporaria, 10), 'admin', agora()).lastInsertRowid;
    return { usuarioId: Number(usuarioId), senhaTemporaria };
  } finally {
    conn.close();
  }
}

function entrada(id) {
  let e = cache.get(id);
  if (!e) {
    if (!fs.existsSync(arquivoLoja(id))) throw new HttpError(503, 'Banco da loja indisponível');
    e = { conn: abrirBanco(arquivoLoja(id), { seed: false }), uso: 0, ultimo: 0 };
    cache.set(id, e);
  }
  e.ultimo = ++relogio;
  return e;
}

/** Fecha as menos usadas (com uso 0) enquanto o cache passar do limite. */
function enxugar() {
  while (cache.size > limite()) {
    let alvo = null;
    for (const [id, e] of cache) if (e.uso === 0 && (!alvo || e.ultimo < alvo[1].ultimo)) alvo = [id, e];
    if (!alvo) return;
    alvo[1].conn.close();
    cache.delete(alvo[0]);
  }
}

/** Conexão da loja (do cache). Nunca cria o arquivo. */
export function bancoDaLoja(id) {
  const e = entrada(id);
  enxugar();
  return e.conn;
}

/** Marca a loja em uso até `liberar()`; uma loja em uso não é fechada pelo cache. */
export function usarLoja(id) {
  const e = entrada(id);
  e.uso++;
  enxugar();
  let liberada = false;
  return {
    conn: e.conn,
    liberar() {
      if (liberada) return;
      liberada = true;
      e.uso--;
      enxugar();
    },
  };
}

/** Fecha todas as conexões (testes). */
export function fecharTodas() {
  for (const e of cache.values()) e.conn.close();
  cache.clear();
}
