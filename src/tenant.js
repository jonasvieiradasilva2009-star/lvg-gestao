// Loja pelo endereço: no SaaS, o Host define a loja (subdomínio) e o banco da requisição.
import { comBanco, bancoAtual } from './db.js';
import { SAAS, SAAS_DOMINIO, DEMO_APELIDO } from './modo.js';
import { lojaPorApelido } from './central.js';
import { usarLoja } from './lojas.js';
import { HttpError } from './util.js';

const LIMITE_ABORTO_MS = 2 * 60_000;
const SUFIXO = '.' + SAAS_DOMINIO;

/** Host em minúsculas e sem a porta. */
function hostDe(req) {
  const h = String(req.hostname || '').toLowerCase();
  if (h.startsWith('[')) return h;
  const i = h.indexOf(':');
  return i === -1 ? h : h.slice(0, i);
}

/**
 * Define `req.loja` (ou `req.painel`) e roda o resto da requisição com o banco da loja.
 * O contexto (AsyncLocalStorage) acompanha os `await` das rotas até a resposta.
 */
export function resolverHost(req, res, next) {
  if (!SAAS) {
    req.loja = { id: 0 };
    return comBanco(bancoAtual(), next, 0);
  }
  const host = hostDe(req);
  // Domínio raiz (ou www): leva para a loja de demonstração, se houver.
  if (DEMO_APELIDO && (host === SAAS_DOMINIO || host === 'www.' + SAAS_DOMINIO))
    return res.redirect(302, `${req.protocol}://${DEMO_APELIDO}.${SAAS_DOMINIO}${req.originalUrl}`);
  const apelido = host.endsWith(SUFIXO) ? host.slice(0, -SUFIXO.length) : '';
  if (!apelido || apelido.includes('.')) return next(new HttpError(404, 'Endereço inválido'));
  if (apelido === 'painel') {
    req.painel = true;
    return next();
  }
  const loja = lojaPorApelido(apelido);
  if (!loja) return next(new HttpError(404, 'Loja não encontrada'));
  req.loja = loja;
  // Loja suspensa: a API recusa tudo (inclusive o login); a tela continua sendo servida para mostrar o aviso.
  // Sem banco no contexto: se alguma rota escapar da checagem, ela falha em vez de usar a loja.
  if (loja.status !== 'ativa') {
    const p = req.path.toLowerCase(); // as rotas do Express não diferenciam maiúsculas
    if (p === '/api' || p.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      return next(new HttpError(403, 'Esta loja está suspensa. Fale com o suporte.', { loja_suspensa: true }));
    }
    return next();
  }
  const uso = usarLoja(loja.id);
  // Cliente que aborta (close sem finish) não pode soltar a conexão sob um handler ainda em andamento
  // (ex.: chamada à NFC-e): espera o finish ou, no máximo, 2 minutos.
  res.once('finish', uso.liberar);
  res.once('close', () => {
    if (res.writableFinished) return uso.liberar();
    const t = setTimeout(uso.liberar, LIMITE_ABORTO_MS);
    t.unref();
    res.once('finish', () => clearTimeout(t));
  });
  comBanco(uso.conn, next, loja.id);
}
