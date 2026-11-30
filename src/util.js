// Utilidades compartilhadas: erros HTTP, validações, valores e datas.

export class HttpError extends Error {
  constructor(status, mensagem, extra) {
    super(mensagem);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

/** Falha com 400 (ou outro status) e a mensagem informada. */
export function falha(mensagem, status = 400) {
  throw new HttpError(status, mensagem);
}

/** Envolve um handler (sync ou async) e encaminha erros ao Express. */
export const h = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) {
    next(e);
  }
};

/** Arredonda para 2 casas (valores em R$). */
export const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
/** Arredonda quantidades para 3 casas. */
export const r3 = (v) => Math.round((Number(v) + Number.EPSILON) * 1000) / 1000;

export function num(v, nome, { min = -Infinity, max = Infinity, obrigatorio = true, padrao = 0 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) falha(`${nome} é obrigatório`);
    return padrao;
  }
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(n)) falha(`${nome} inválido`);
  if (n < min) falha(`${nome} deve ser no mínimo ${min}`);
  if (n > max) falha(`${nome} deve ser no máximo ${max}`);
  return n;
}

export function int(v, nome, opts = {}) {
  const n = num(v, nome, opts);
  if (n !== null && !Number.isInteger(n)) falha(`${nome} deve ser inteiro`);
  return n;
}

/** ID opcional: retorna null quando vazio. */
export function idOpc(v, nome) {
  if (v === undefined || v === null || v === '') return null;
  return int(v, nome, { min: 1 });
}

export function texto(v, nome, { obrigatorio = false, max = 500 } = {}) {
  const s = v === undefined || v === null ? '' : String(v).trim();
  if (obrigatorio && !s) falha(`${nome} é obrigatório`);
  if (s.length > max) falha(`${nome} deve ter no máximo ${max} caracteres`);
  return s;
}

/** Regras da nova senha (troca pelo próprio usuário): tamanho, diferente da atual e não óbvia. */
export function validarNovaSenha(atual, nova) {
  if (nova.length < 8) falha('A nova senha deve ter pelo menos 8 caracteres');
  if (nova === atual) falha('A nova senha deve ser diferente da atual');
  if (['admin123', '12345678', 'password', 'senha123'].includes(nova.toLowerCase())) falha('Essa senha é fácil demais de adivinhar');
}

export function umDe(v, nome, lista) {
  if (!lista.includes(v)) falha(`${nome} inválido`);
  return v;
}

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
export function data(v, nome, { obrigatorio = true } = {}) {
  if (!v) {
    if (obrigatorio) falha(`${nome} é obrigatória`);
    return null;
  }
  const s = String(v).slice(0, 10);
  if (!RE_DATA.test(s) || Number.isNaN(new Date(s + 'T00:00:00').getTime())) falha(`${nome} inválida`);
  return s;
}

const p2 = (n) => String(n).padStart(2, '0');
const fmtData = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** Data/hora local no formato 'YYYY-MM-DD HH:MM:SS'. */
export function agora() {
  const d = new Date();
  return `${fmtData(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
export const hoje = () => fmtData(new Date());

export function addDias(ymd, n) {
  const d = new Date(ymd + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return fmtData(d);
}

/** Soma meses mantendo o dia; se o mês não tiver o dia, usa o último dia do mês. */
export function addMeses(ymd, n) {
  const [a, m, dia] = ymd.split('-').map(Number);
  const alvo = new Date(a, m - 1 + n, 1, 12);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(dia, ultimo));
  return fmtData(alvo);
}

export const inicioMes = () => hoje().slice(0, 8) + '01';

/** Período padrão (início do mês até hoje) a partir de ?ini&fim. */
export function periodo(q) {
  const ini = data(q.ini, 'Data inicial', { obrigatorio: false }) || inicioMes();
  const fim = data(q.fim, 'Data final', { obrigatorio: false }) || hoje();
  if (ini > fim) falha('A data inicial é maior que a final');
  return { ini, fim };
}

export const bool = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
