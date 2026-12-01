// Servidor HTTP: Express, segurança, rotas da API e arquivos estáticos.
import express from 'express';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import './db.js';
import { autenticar } from './auth.js';
import { HttpError } from './util.js';
import { rotasPublicas, rotasCadastros } from './routes/cadastros.js';
import { rotasOperacoes } from './routes/operacoes.js';
import { rotasGestao } from './routes/gestao.js';
import { rotasCompras } from './routes/compras.js';
import { rotasFiscal } from './routes/fiscal.js';
import { iniciarBackupAutomatico } from './backup.js';
import { iniciarDemo, bloquearNaDemo } from './demo.js';
import { rotasPainel } from './routes/painel.js';
import { resolverHost } from './tenant.js';
import { SAAS, DATA_DIR } from './modo.js';
import fs from 'node:fs';

/** SaaS: apaga temporários de download de backup do painel deixados por uma queda do servidor. */
function limparTmpPainel() {
  const pasta = path.join(DATA_DIR, 'tmp-painel');
  try {
    for (const n of fs.readdirSync(pasta)) fs.rmSync(path.join(pasta, n), { force: true });
  } catch {
    /* pasta ainda não existe */
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const app = express();
app.disable('x-powered-by');
// TRUST_PROXY: 'loopback' (padrão), número de proxies ou lista de CIDRs, como o Express aceita.
const TRUST_PROXY = (process.env.TRUST_PROXY ?? '').trim() || 'loopback';
app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY === 'true' ? true : TRUST_PROXY === 'false' ? false : TRUST_PROXY.includes(',') ? TRUST_PROXY.split(',').map((x) => x.trim()) : TRUST_PROXY);

// Política de conteúdo: só carrega código do próprio sistema. Imagens e estilos https são
// permitidos por causa do DANFE NFC-e, que vem do servidor da Focus NFe.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: https:",
  "font-src 'self' data: https:",
  "connect-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'self' https:",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Atrás do Cloudflare (HTTPS), o navegador passa a exigir HTTPS neste endereço.
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

const api = express.Router();
api.use(express.json({ limit: '5mb' }));
rotasPublicas(api);
api.use(autenticar);
rotasCadastros(api);
rotasOperacoes(api);
rotasGestao(api);
rotasCompras(api);
rotasFiscal(api);
api.use((_req, _res, next) => next(new HttpError(404, 'Rota não encontrada')));

const semCache = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};
const rotaInexistente = (_req, _res, next) => next(new HttpError(404, 'Rota não encontrada'));

// Painel do dono (host painel.<domínio>): nunca usa banco de loja.
const apiPainel = express.Router();
apiPainel.use(express.json({ limit: '1mb' }));
rotasPainel(apiPainel);
apiPainel.use(rotaInexistente);
const painel = express.Router();
painel.use('/api/painel', semCache, apiPainel);
painel.use('/api', semCache, rotaInexistente);
// O painel reaproveita só o CSS e o core.js da loja; o resto de public/js não é servido neste host.
painel.use('/css', express.static(path.join(__dirname, '..', 'public', 'css')));
painel.get('/js/core.js', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'js', 'core.js')));
painel.use(express.static(path.join(__dirname, '..', 'public', 'painel'), { index: 'index.html' }));
painel.use((_req, _res, next) => next(new HttpError(404, 'Página não encontrada')));

// Loja pelo endereço: define req.loja (ou req.painel) e o banco da requisição.
app.use(resolverHost);
// Travas da demo antes da autenticação, de propósito: a demo é pública e responde 403 mesmo sem token.
app.use(bloquearNaDemo);
app.use((req, res, next) => (req.painel ? painel(req, res, next) : next()));

app.use('/api/painel', semCache, rotaInexistente);
app.use('/api', semCache, api);

app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

// Tratamento de erros: sempre { erro: "mensagem" }.
app.use((err, _req, res, _next) => {
  let status = err.status || err.statusCode || 500;
  let erro = err.message || 'Erro interno';
  if (err.type === 'entity.parse.failed') {
    status = 400;
    erro = 'JSON inválido';
  } else if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    status = 400;
    erro = 'Já existe um registro com este valor (' + (err.message.split(': ')[1] || 'campo único') + ')';
  } else if (String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
    status = 400;
    erro = 'Operação inválida: registro relacionado inexistente ou em uso';
  } else if (status >= 500 && !(err instanceof HttpError)) {
    console.error(err);
    erro = 'Erro interno no servidor';
  }
  res.status(status).json({ erro, ...(status < 500 && err.extra ? err.extra : {}) });
});

const ehPrincipal = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ehPrincipal) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  const srv = app.listen(PORT, HOST, () => {
    console.log('');
    console.log('  LVG Sistemas PDV rodando!');
    console.log(`  Neste computador:  http://localhost:${PORT}`);
    for (const lista of Object.values(os.networkInterfaces())) {
      for (const i of lista || []) {
        if (i.family === 'IPv4' && !i.internal) console.log(`  Na rede:           http://${i.address}:${PORT}`);
      }
    }
    console.log('  Não feche esta janela enquanto estiver usando o sistema.');
    console.log('');
    if (SAAS) limparTmpPainel();
    iniciarBackupAutomatico();
    if (SAAS) iniciarDemo();
  });
  srv.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`\n  A porta ${PORT} já está em uso. Feche a outra janela do sistema ou use outra porta (PORT=3001).\n`);
    else console.error(e);
    process.exit(1);
  });
}
