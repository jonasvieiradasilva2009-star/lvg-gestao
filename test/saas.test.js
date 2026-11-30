// Modo SaaS: loja pelo endereço (Host), tokens presos à loja e isolamento entre lojas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-saas-'));
process.env.MODO = 'saas';
process.env.SAAS_DOMINIO = 'localhost';
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '0';

const { app } = await import('../src/server.js');
const { central, fecharCentral } = await import('../src/central.js');
const { criarBancoLoja, fecharTodas } = await import('../src/lojas.js');

let srv;
let porta;
const lojas = {};

function criarLoja(apelido, nome, fantasia) {
  const id = Number(
    central().prepare("INSERT INTO lojas (apelido, nome, status, criada_em) VALUES (?, ?, 'ativa', ?)").run(apelido, nome, new Date().toISOString()).lastInsertRowid
  );
  const { usuarioId, senhaTemporaria } = criarBancoLoja(id, {
    empresa: { empresa_nome: nome, empresa_fantasia: fantasia },
    admin: { nome: 'Administrador', login: 'admin' },
  });
  central().prepare('UPDATE lojas SET admin_usuario_id = ? WHERE id = ?').run(usuarioId, id);
  return { id, senhaTemporaria };
}

/** Requisição com Host próprio (o fetch não deixa trocar o Host). */
function chamar(host, metodo, rota, corpo, token, extras = {}) {
  const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: porta,
        method: metodo,
        path: rota,
        headers: {
          Host: host,
          ...(dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...extras,
        },
      },
      (res) => {
        const partes = [];
        res.on('data', (c) => partes.push(c));
        res.on('end', () => {
          const texto = Buffer.concat(partes).toString('utf8');
          let body = texto;
          if ((res.headers['content-type'] || '').includes('json')) body = JSON.parse(texto);
          resolve({ status: res.statusCode, body });
        });
      }
    );
    req.on('error', reject);
    if (dados) req.write(dados);
    req.end();
  });
}
const ok = async (p, esperado = [200, 201]) => {
  const r = await p;
  assert.ok([].concat(esperado).includes(r.status), `status ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const erro = async (p, status, trecho) => {
  const r = await p;
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.ok(r.body.erro, 'resposta sem campo erro');
  if (trecho) assert.match(r.body.erro, trecho);
  return r.body;
};
const login = async (host, l, s) => (await ok(chamar(host, 'POST', '/api/auth/login', { login: l, senha: s }))).token;

const A = 'loja-a.localhost';
const B = 'loja-b.localhost';
let adminA;
let adminB;

before(async () => {
  lojas.a = criarLoja('loja-a', 'Empresa A LTDA', 'Mercado A');
  lojas.b = criarLoja('loja-b', 'Empresa B LTDA', 'Mercado B');
  srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  porta = srv.address().port;
  for (const [host, l] of [[A, lojas.a], [B, lojas.b]]) {
    const t = await login(host, 'admin', l.senhaTemporaria);
    await ok(chamar(host, 'POST', '/api/auth/senha', { atual: l.senhaTemporaria, nova: 'Senha-Forte-1' }, t));
    if (host === A) adminA = t;
    else adminB = t;
  }
});
after(async () => {
  await new Promise((r) => srv.close(r));
  fecharTodas();
  fecharCentral();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cada loja só vê os próprios produtos', async () => {
  await ok(chamar(A, 'POST', '/api/produtos', { codigo: 'SO-A', nome: 'Só da loja A', preco_venda: 5 }, adminA));
  const naA = await ok(chamar(A, 'GET', '/api/produtos?q=SO-A', undefined, adminA));
  assert.equal(naA.length, 1);
  const naB = await ok(chamar(B, 'GET', '/api/produtos?q=SO-A', undefined, adminB));
  assert.deepEqual(naB, []);
});

test('token da loja A no endereço da loja B dá 401', async () => {
  await erro(chamar(B, 'GET', '/api/auth/me', undefined, adminA), 401, /Sessão inválida para esta loja/);
  await erro(chamar(B, 'GET', '/api/produtos', undefined, adminA), 401, /Sessão inválida para esta loja/);
  // O mesmo token continua valendo na própria loja.
  await ok(chamar(A, 'GET', '/api/auth/me', undefined, adminA));
});

test('liberação do gerente da loja A não vale na loja B', async () => {
  // Mesmos ids nas duas lojas: caixa = 2, gerente = 3 na A; caixa = 2 na B.
  await ok(chamar(A, 'POST', '/api/usuarios', { nome: 'Caixa A', login: 'caixa', perfil: 'caixa', senha: 'caixa123' }, adminA));
  await ok(chamar(A, 'POST', '/api/usuarios', { nome: 'Gerente A', login: 'gerente', perfil: 'gerente', senha: 'gerente123' }, adminA));
  await ok(chamar(B, 'POST', '/api/usuarios', { nome: 'Caixa B', login: 'caixa', perfil: 'caixa', senha: 'caixa123' }, adminB));
  const caixaA = await login(A, 'caixa', 'caixa123');
  const caixaB = await login(B, 'caixa', 'caixa123');
  const lib = await ok(chamar(A, 'POST', '/api/auth/liberar', { login: 'gerente', senha: 'gerente123', permissao: 'produtos.editar' }, caixaA));

  const prod = { codigo: 'LIB-1', nome: 'Liberado', preco_venda: 1 };
  await erro(chamar(B, 'POST', '/api/produtos', prod, caixaB, { 'X-Liberacao': lib.token }), 403);
  // Na loja A a mesma liberação funciona (ainda não foi usada).
  await ok(chamar(A, 'POST', '/api/produtos', prod, caixaA, { 'X-Liberacao': lib.token }));
});

test('loja suspensa recebe 403 no login e na API e volta ao reativar', async () => {
  central().prepare("UPDATE lojas SET status = 'suspensa' WHERE id = ?").run(lojas.b.id);
  try {
    const r1 = await erro(chamar(B, 'POST', '/api/auth/login', { login: 'admin', senha: 'Senha-Forte-1' }), 403, /suspensa/);
    assert.equal(r1.loja_suspensa, true);
    const r2 = await erro(chamar(B, 'GET', '/api/produtos', undefined, adminB), 403, /Fale com o suporte/);
    assert.equal(r2.loja_suspensa, true);
    // Rotas do Express não diferenciam maiúsculas: /API também é bloqueado.
    const r3 = await erro(chamar(B, 'POST', '/API/auth/login', { login: 'admin', senha: 'Senha-Forte-1' }), 403, /suspensa/);
    assert.equal(r3.loja_suspensa, true);
    // A tela continua sendo servida para mostrar o aviso.
    assert.equal((await chamar(B, 'GET', '/')).status, 200);
    // A outra loja segue normal.
    await ok(chamar(A, 'GET', '/api/produtos', undefined, adminA));
  } finally {
    central().prepare("UPDATE lojas SET status = 'ativa' WHERE id = ?").run(lojas.b.id);
  }
  await ok(chamar(B, 'GET', '/api/produtos', undefined, adminB));
  await ok(chamar(B, 'POST', '/api/auth/login', { login: 'admin', senha: 'Senha-Forte-1' }));
});

test('apelido inexistente dá 404', async () => {
  await erro(chamar('nada.localhost', 'GET', '/api/loja'), 404, /Loja não encontrada/);
  await erro(chamar('outro-dominio.com', 'GET', '/api/loja'), 404, /Endereço inválido/);
  await erro(chamar('localhost', 'GET', '/api/loja'), 404, /Endereço inválido/);
  await erro(chamar('x.loja-a.localhost', 'GET', '/api/loja'), 404, /Endereço inválido/);
});

test('host com porta e maiúsculas funciona', async () => {
  const r = await ok(chamar('LOJA-A.localhost:1234', 'GET', '/api/loja'));
  assert.deepEqual(r, { nome: 'Empresa A LTDA', fantasia: 'Mercado A', modo: 'saas' });
});

test('duas requisições concorrentes de lojas diferentes não se misturam', async () => {
  const pedidos = Array.from({ length: 20 }, (_, i) => (i % 2 ? B : A));
  const respostas = await Promise.all(pedidos.map((h) => ok(chamar(h, 'GET', '/api/loja'))));
  respostas.forEach((r, i) => assert.equal(r.fantasia, pedidos[i] === A ? 'Mercado A' : 'Mercado B'));
});

test('no SaaS, PUT /config com backup_pasta, backup_auto ou backup_manter dá 400', async () => {
  for (const corpo of [{ backup_pasta: dir }, { backup_auto: false }, { backup_manter: 5 }]) {
    await erro(chamar(A, 'PUT', '/api/config', corpo, adminA), 400, /gerenciada pelo provedor/);
  }
  const cfg = await ok(chamar(A, 'PUT', '/api/config', { empresa_telefone: '(11) 1111-1111' }, adminA));
  assert.equal(cfg.empresa_telefone, '(11) 1111-1111');
});

test('GET /config no SaaS não devolve chaves backup_', async () => {
  const cfg = await ok(chamar(A, 'GET', '/api/config', undefined, adminA));
  assert.ok(cfg.empresa_nome);
  assert.deepEqual(Object.keys(cfg).filter((k) => k.startsWith('backup_')), []);
});

test('painel: /api/painel só existe no host do painel e o painel não usa banco de loja', async () => {
  await erro(chamar(A, 'GET', '/api/painel/lojas', undefined, adminA), 404, /Rota não encontrada/);
  await erro(chamar('painel.localhost', 'GET', '/api/painel/lojas'), 401, /Não autenticado/);
  await erro(chamar('painel.localhost', 'GET', '/api/painel/nada'), 401);
  await erro(chamar('painel.localhost', 'GET', '/api/produtos', undefined, adminA), 404);
});

test('token do painel e token sem loja não valem nas lojas', async () => {
  const { default: jwt } = await import('jsonwebtoken');
  const segredo = fs.readFileSync(path.join(dir, '.jwt_secret'), 'utf8').trim();
  const painel = jwt.sign({ sub: 1, aud: 'painel' }, segredo, { expiresIn: '1h' });
  await erro(chamar(A, 'GET', '/api/auth/me', undefined, painel), 401);
  const painelComLoja = jwt.sign({ sub: 1, aud: 'painel', loja: lojas.a.id }, segredo, { expiresIn: '1h' });
  await erro(chamar(A, 'GET', '/api/auth/me', undefined, painelComLoja), 401);
  const semLoja = jwt.sign({ sub: 1 }, segredo, { expiresIn: '1h' });
  await erro(chamar(A, 'GET', '/api/auth/me', undefined, semLoja), 401, /Sessão inválida para esta loja/);
});

test('cada loja só vê as próprias vendas', async () => {
  await ok(chamar(A, 'POST', '/api/caixa/abrir', { valor_inicial: 50 }, adminA));
  const prod = await ok(chamar(A, 'POST', '/api/produtos', { codigo: 'VEND-A', nome: 'Produto venda A', preco_venda: 7, estoque: 10 }, adminA));
  const v = await ok(chamar(A, 'POST', '/api/vendas', { itens: [{ produto_id: prod.id, quantidade: 1 }], pagamentos: [{ forma: 'DINHEIRO', valor: 7 }] }, adminA));
  const naA = await ok(chamar(A, 'GET', '/api/vendas', undefined, adminA));
  assert.ok(naA.some((x) => x.id === v.id));
  const naB = await ok(chamar(B, 'GET', '/api/vendas', undefined, adminB));
  assert.deepEqual(naB, []);
  const caixaB = await ok(chamar(B, 'GET', '/api/caixa/atual', undefined, adminB));
  assert.equal(caixaB, null);
});
