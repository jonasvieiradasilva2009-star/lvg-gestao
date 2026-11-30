// Autenticação JWT, permissões por perfil, permissões extras por usuário e liberação pelo gerente.
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, st, DATA_DIR } from './db.js';
import { HttpError } from './util.js';
import { SAAS } from './modo.js';

function carregarSegredo() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const arq = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(arq)) {
    const s = fs.readFileSync(arq, 'utf8').trim();
    if (s) return s;
  }
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(arq, s, { mode: 0o600 });
  return s;
}
export const SEGREDO = carregarSegredo();

/** Permissões que o admin pode dar a um usuário ou que um gerente pode liberar na hora. */
export const MODULOS_EXTRAS = {
  dashboard: 'Painel',
  vendas: 'Vendas (consultar as próprias)',
  'vendas.todos': 'Ver vendas de todos os operadores',
  'vendas.cancelar': 'Cancelar vendas',
  'desconto.acima_limite': 'Dar desconto acima do limite',
  produtos: 'Produtos (consultar)',
  'produtos.editar': 'Cadastrar e editar produtos',
  estoque: 'Estoque e entrada de notas',
  clientes: 'Clientes (consultar)',
  'clientes.editar': 'Cadastrar e editar clientes',
  fornecedores: 'Fornecedores',
  financeiro: 'Financeiro',
  relatorios: 'Relatórios',
};
/** Uma permissão traz junto as que a tela dela precisa para funcionar. */
const INCLUI = {
  'vendas.todos': ['vendas'],
  'vendas.cancelar': ['vendas'],
  'produtos.editar': ['produtos'],
  'clientes.editar': ['clientes'],
  estoque: ['produtos', 'fornecedores'],
  financeiro: ['clientes', 'fornecedores'],
};
const expandir = (lista) => [...new Set(lista.flatMap((p) => [p, ...(INCLUI[p] || [])]))];

const CAIXA = ['pdv', 'caixa'];
const GERENTE = ['pdv', 'caixa', ...Object.keys(MODULOS_EXTRAS)];
export const PERMISSOES = {
  caixa: CAIXA,
  gerente: GERENTE,
  admin: [...GERENTE, 'usuarios', 'config', 'backup'],
};

export function extrasDe(u) {
  try {
    const l = JSON.parse(u?.permissoes_extras || '[]');
    return Array.isArray(l) ? l.filter((p) => p in MODULOS_EXTRAS) : [];
  } catch {
    return [];
  }
}
/** Permissões efetivas: as do perfil mais as extras dadas pelo admin. */
export const permissoesDe = (u) => expandir([...(PERMISSOES[u?.perfil] || []), ...extrasDe(u)]);
export const pode = (u, perm) => permissoesDe(u).includes(perm);

/** Token de sessão, preso à loja (0 no modo local). */
export function gerarToken(usuario, lojaId) {
  return jwt.sign({ sub: usuario.id, loja: lojaId }, SEGREDO, { expiresIn: '12h' });
}

/** Loja do token. Token antigo, sem `loja`, só vale no modo local (como loja 0). */
const lojaDoToken = (p) => p.loja ?? (SAAS ? null : 0);
/** O token é desta loja (e não é do painel do dono)? */
const daLoja = (req, p) => p.aud !== 'painel' && lojaDoToken(p) === req.loja?.id;

// ---------- Liberação pelo gerente ----------
const LIBERACAO_MIN = 10;
const usados = new Map(); // `${loja}|${jti}` -> expira (ms)
const chaveUso = (l) => `${lojaDoToken(l)}|${l.jti}`;

export function gerarLiberacao(usuarioId, supervisorId, perm, lojaId) {
  const jti = crypto.randomUUID();
  return jwt.sign({ lib: expandir([perm]), sub: usuarioId, sup: supervisorId, jti, loja: lojaId }, SEGREDO, { expiresIn: `${LIBERACAO_MIN}m` });
}
export const LIBERACAO_SEGUNDOS = LIBERACAO_MIN * 60;

function lerLiberacoes(req, usuarioId) {
  const bruto = String(req.headers['x-liberacao'] || '');
  if (!bruto) return [];
  const out = [];
  for (const t of bruto.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20)) {
    try {
      const p = jwt.verify(t, SEGREDO);
      if (Array.isArray(p.lib) && p.sub === usuarioId && daLoja(req, p)) out.push(p);
    } catch {
      /* liberação expirada ou inválida: ignorada */
    }
  }
  return out;
}

/**
 * Confere se a requisição tem uma liberação válida para `perm`.
 * Em leituras (GET) a liberação vale por 10 minutos; em gravações vale uma única vez
 * e só é consumida se a operação der certo.
 */
export function usarLiberacao(req, res, perm) {
  const agoraMs = Date.now();
  for (const [j, exp] of usados) if (exp < agoraMs) usados.delete(j);
  const l = (req.liberacoes || []).find((x) => x.lib.includes(perm) && (req.method === 'GET' || !usados.has(chaveUso(x))));
  if (!l) return false;
  if (req.method !== 'GET' && res) {
    usados.set(chaveUso(l), l.exp * 1000);
    res.once('finish', () => {
      if (res.statusCode >= 400) usados.delete(chaveUso(l));
    });
  }
  return true;
}

export const erroPermissao = (perm, msg = 'Você não tem permissão para esta operação') =>
  new HttpError(403, msg, { permissao: perm, permissao_nome: MODULOS_EXTRAS[perm] || perm, liberavel: perm in MODULOS_EXTRAS });

const stUsuario = () => st('SELECT id, nome, login, perfil, ativo, permissoes_extras, trocar_senha FROM usuarios WHERE id = ?');
// Enquanto a senha padrão não for trocada, só estas rotas funcionam.
const LIVRES_SEM_TROCA = new Set(['GET /auth/me', 'POST /auth/senha', 'GET /config']);

/** Valida o token e recarrega o usuário do banco a cada requisição. */
export function autenticar(req, _res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return next(new HttpError(401, 'Não autenticado'));
  let payload;
  try {
    payload = jwt.verify(m[1], SEGREDO);
  } catch {
    return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  }
  if (payload.lib) return next(new HttpError(401, 'Token inválido'));
  if (!daLoja(req, payload)) return next(new HttpError(401, 'Sessão inválida para esta loja'));
  const u = stUsuario().get(payload.sub);
  if (!u || !u.ativo) return next(new HttpError(401, 'Usuário inativo ou inexistente'));
  req.usuario = u;
  req.permissoes = permissoesDe(u);
  req.liberacoes = lerLiberacoes(req, u.id);
  req.pode = (perm) => req.permissoes.includes(perm) || req.liberacoes.some((l) => l.lib.includes(perm));
  if (u.trocar_senha && !LIVRES_SEM_TROCA.has(`${req.method} ${req.path}`))
    return next(new HttpError(403, 'Troque a senha padrão antes de usar o sistema', { trocar_senha: true }));
  next();
}

/** Exige uma das permissões (por perfil, extra ou liberada pelo gerente). */
export const exigir =
  (...perms) =>
  (req, res, next) => {
    if (!req.usuario) return next(new HttpError(401, 'Não autenticado'));
    if (perms.some((p) => req.permissoes.includes(p))) return next();
    if (perms.some((p) => usarLiberacao(req, res, p))) return next();
    next(erroPermissao(perms[0]));
  };
