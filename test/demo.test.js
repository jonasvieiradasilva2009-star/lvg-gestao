// Loja de demonstração: criação, dados de exemplo, recriação diária e marca de segurança.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-demo-'));
process.env.MODO = 'saas';
process.env.SAAS_DOMINIO = 'localhost';
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '0';
process.env.DEMO_APELIDO = 'demo';
process.env.DEMO_WHATSAPP = '5511999999999';

const { app } = await import('../src/server.js');
const { central, fecharCentral } = await import('../src/central.js');
const { criarBancoLoja, usarLoja, fecharTodas } = await import('../src/lojas.js');
const { garantirDemo, recriarDemo, recriarLojaDemo, proximaRecriacao, ehDemo } = await import('../src/demo.js');

let srv;
let porta;

/** Requisição com Host próprio (o fetch não deixa trocar o Host). */
function chamar(host, metodo, rota, corpo, token) {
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

const D = 'demo.localhost';
let demoId;

before(async () => {
  srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  porta = srv.address().port;
});
after(async () => {
  await new Promise((r) => srv.close(r));
  fecharTodas();
  fecharCentral();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('garantirDemo cria a loja demo com os usuários demo, caixa e admin', async () => {
  const r = garantirDemo();
  assert.equal(r.criada, true);
  demoId = r.id;
  assert.deepEqual(garantirDemo(), { id: demoId, criada: false });
  assert.equal(central().prepare('SELECT nome FROM lojas WHERE id = ?').get(demoId).nome, 'Loja de Demonstração');
  assert.equal(ehDemo({ apelido: 'DEMO' }), true);
  assert.equal(ehDemo({ apelido: 'outra' }), false);
  assert.equal(ehDemo(null), false);

  for (const l of ['demo', 'caixa']) {
    const b = await ok(chamar(D, 'POST', '/api/auth/login', { login: l, senha: l }));
    assert.equal(b.usuario.trocar_senha, false);
  }
  const adm = await chamar(D, 'POST', '/api/auth/login', { login: 'admin', senha: 'admin123' });
  assert.equal(adm.status, 401);
});

test('a demo vem com dados', async () => {
  const t = (await ok(chamar(D, 'POST', '/api/auth/login', { login: 'demo', senha: 'demo' }))).token;
  assert.ok((await ok(chamar(D, 'GET', '/api/produtos', undefined, t))).length >= 25);
  assert.ok((await ok(chamar(D, 'GET', '/api/clientes', undefined, t))).length >= 3);
  const dash = await ok(chamar(D, 'GET', '/api/dashboard', undefined, t));
  assert.ok(dash.grafico.reduce((s, d) => s + d.qtd, 0) >= 20);

  // Estoque coerente: nenhum negativo e o saldo bate com as movimentações.
  const uso = usarLoja(demoId);
  try {
    const c = uso.conn;
    assert.equal(c.prepare('SELECT COUNT(*) n FROM produtos WHERE estoque < 0').get().n, 0);
    const divergentes = c
      .prepare('SELECT COUNT(*) n FROM produtos p WHERE abs(p.estoque - (SELECT COALESCE(SUM(quantidade),0) FROM estoque_mov m WHERE m.produto_id = p.id)) > 0.0001')
      .get().n;
    assert.equal(divergentes, 0);
    assert.equal(c.prepare("SELECT COUNT(*) n FROM caixas WHERE status <> 'FECHADO'").get().n, 0);
    assert.deepEqual(c.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(c.prepare("SELECT valor FROM config WHERE chave = 'demo_loja'").get().valor, '1');
    assert.equal(c.prepare("SELECT valor FROM config WHERE chave = 'empresa_fantasia'").get().valor, 'Mercadinho Exemplo');
  } finally {
    uso.liberar();
  }
});

test('recriarDemo apaga o que o visitante fez', async () => {
  const t = (await ok(chamar(D, 'POST', '/api/auth/login', { login: 'demo', senha: 'demo' }))).token;
  const antes = (await ok(chamar(D, 'GET', '/api/produtos', undefined, t))).length;
  await ok(chamar(D, 'POST', '/api/produtos', { codigo: 'VIS-1', nome: 'Produto do visitante', preco_venda: 5 }, t));
  assert.equal((await ok(chamar(D, 'GET', '/api/produtos', undefined, t))).length, antes + 1);
  recriarDemo();
  const depois = await ok(chamar(D, 'GET', '/api/produtos', undefined, t));
  assert.equal(depois.length, antes);
  assert.ok(!depois.some((p) => p.nome === 'Produto do visitante'));
});

test('depois de recriar, o painel mostra vendas de hoje e do mês', async () => {
  recriarDemo();
  const t = (await ok(chamar(D, 'POST', '/api/auth/login', { login: 'demo', senha: 'demo' }))).token;
  const dash = await ok(chamar(D, 'GET', '/api/dashboard', undefined, t));
  assert.ok(dash.hoje.qtd >= 2 && dash.hoje.total > 0, JSON.stringify(dash.hoje));
  assert.ok(dash.mes.total > 0, JSON.stringify(dash.mes));

  // As vendas de hoje nunca ficam no futuro e o caixa do dia fecha depois da última venda.
  const uso = usarLoja(demoId);
  try {
    const c = uso.conn;
    const p2 = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const agoraLocal = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    assert.ok(c.prepare('SELECT MAX(data) m FROM vendas').get().m <= agoraLocal);
    assert.equal(c.prepare("SELECT COUNT(*) n FROM caixas WHERE status <> 'FECHADO'").get().n, 0);
    const foraDoCaixa = c
      .prepare('SELECT COUNT(*) n FROM vendas v JOIN caixas x ON x.id = v.caixa_id WHERE v.data < x.abertura OR v.data > x.fechamento')
      .get().n;
    assert.equal(foraDoCaixa, 0);
    assert.deepEqual(c.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    uso.liberar();
  }
});

test('o token continua válido depois de recriar', async () => {
  const t = (await ok(chamar(D, 'POST', '/api/auth/login', { login: 'demo', senha: 'demo' }))).token;
  recriarDemo();
  await ok(chamar(D, 'GET', '/api/auth/me', undefined, t));
});

test('recriarDemo recusa loja sem a marca', () => {
  const id = Number(
    central().prepare("INSERT INTO lojas (apelido, nome, status, criada_em) VALUES ('real1', 'Loja Real', 'ativa', ?)").run(new Date().toISOString()).lastInsertRowid
  );
  criarBancoLoja(id, { empresa: { empresa_nome: 'Loja Real LTDA' }, admin: { nome: 'Administrador', login: 'admin' } });
  assert.throws(() => recriarLojaDemo(id), /demo_loja/);
  const uso = usarLoja(id);
  try {
    assert.ok(uso.conn.prepare("SELECT 1 FROM usuarios WHERE login = 'admin'").get());
  } finally {
    uso.liberar();
  }
});

test('proximaRecriacao', () => {
  // São Paulo = UTC-3.
  const ontem = '2026-11-30T12:00:00.000Z';
  assert.equal(proximaRecriacao(new Date('2026-12-01T06:59:00Z'), ontem), false); // 03:59
  assert.equal(proximaRecriacao(new Date('2026-12-01T07:00:00Z'), ontem), true); // 04:00
  assert.equal(proximaRecriacao(new Date('2026-12-01T13:00:00Z'), '2026-12-01T07:01:00.000Z'), false); // 10:00, última hoje 04:01
  assert.equal(proximaRecriacao(new Date('2026-12-01T13:00:00Z'), null), true);
  // 04:30 em SP; a última foi às 23:00 de ontem em SP (já hoje em UTC): conta como ontem.
  assert.equal(proximaRecriacao(new Date('2026-12-02T07:30:00Z'), '2026-12-02T02:00:00.000Z'), true);
});

// ---------- Travas da demo, /api/loja e redirecionamento ----------
const tokenDe = async (host, login, senha) => (await ok(chamar(host, 'POST', '/api/auth/login', { login, senha }))).token;
const MSG_DEMO = 'Indisponível na demonstração';

test('trava: as rotas bloqueadas respondem 403 na demo', async () => {
  const t = await tokenDe(D, 'demo', 'demo');
  const rotas = [
    ['POST', '/api/auth/senha'],
    ['POST', '/api/usuarios'],
    ['POST', '/API/Usuarios'],
    ['PUT', '/api/usuarios/2'],
    ['DELETE', '/api/usuarios/2'],
    ['PUT', '/api/config'],
    ['POST', '/api/backup/agora'],
    ['GET', '/api/backup'],
    ['POST', '/api/vendas/1/nfce'],
    ['POST', '/api/vendas/1/nfce/cancelar'],
    ['POST', '/api/vendas/1/nfce/consultar'],
    ['POST', '/api/fiscal/xml/buscar'],
  ];
  for (const [m, rota] of rotas) {
    const r = await chamar(D, m, rota, m === 'GET' || m === 'DELETE' ? undefined : {}, t);
    assert.equal(r.status, 403, `${m} ${rota}`);
    assert.equal(r.body.erro, MSG_DEMO, `${m} ${rota}`);
  }
});

test('liberado: produto, abertura de caixa e uma venda completa passam na demo', async () => {
  const t = await tokenDe(D, 'demo', 'demo');
  const p = await ok(chamar(D, 'POST', '/api/produtos', { codigo: 'LIB-1', nome: 'Produto liberado', preco_venda: 7, estoque: 10 }, t));
  await ok(chamar(D, 'POST', '/api/caixa/abrir', { valor_inicial: 50 }, t));
  await ok(chamar(D, 'POST', '/api/vendas', { itens: [{ produto_id: p.id, quantidade: 1 }], pagamentos: [{ forma: 'DINHEIRO', valor: 7 }] }, t));
});

test('loja normal: sem trava da demo e sem demo em /api/loja', async () => {
  const real = central().prepare("SELECT id FROM lojas WHERE apelido = 'real1'").get();
  const uso = usarLoja(real.id);
  try {
    uso.conn.prepare("UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE login = 'admin'").run(bcrypt.hashSync('Real-Forte-1', 10));
  } finally {
    uso.liberar();
  }
  const R = 'real1.localhost';
  const t = await tokenDe(R, 'admin', 'Real-Forte-1');
  const r = await chamar(R, 'PUT', '/api/config', { empresa_fantasia: 'Loja Real' }, t);
  assert.notEqual(r.status, 403, JSON.stringify(r.body));
  const loja = await ok(chamar(R, 'GET', '/api/loja'));
  assert.ok(!('demo' in loja) && !('whatsapp' in loja));
});

test('/api/loja da demo traz demo e whatsapp', async () => {
  const loja = await ok(chamar(D, 'GET', '/api/loja'));
  assert.equal(loja.demo, true);
  assert.equal(loja.whatsapp, '5511999999999');
});

test('redirecionamento do domínio raiz para a demo', async () => {
  const r = await fetchSemSeguir('localhost', '/produtos?x=1');
  assert.equal(r.status, 302);
  assert.equal(r.location, 'http://demo.localhost/produtos?x=1');
  assert.equal((await fetchSemSeguir('www.localhost', '/')).status, 302);
  const aninhado = await chamar('a.b.localhost', 'GET', '/api/saude');
  assert.equal(aninhado.status, 404);
});

/** GET sem seguir redirecionamento, devolvendo o Location. */
function fetchSemSeguir(host, rota) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: porta, path: rota, headers: { Host: host } }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
      })
      .on('error', reject);
  });
}

test('painel: ações perigosas na loja demo respondem 403', async () => {
  central()
    .prepare('INSERT INTO operadores (nome, email, senha_hash, ativo, trocar_senha, criado_em) VALUES (?,?,?,1,0,?)')
    .run('Dono do SaaS', 'dono@exemplo.com', bcrypt.hashSync('Operador-Forte-1', 10), new Date().toISOString());
  const P = 'painel.localhost';
  const { token } = await ok(chamar(P, 'POST', '/api/painel/login', { email: 'dono@exemplo.com', senha: 'Operador-Forte-1' }));
  for (const [m, rota] of [
    ['POST', `/api/painel/lojas/${demoId}/suspender`],
    ['POST', `/api/painel/lojas/${demoId}/reativar`],
    ['POST', `/api/painel/lojas/${demoId}/nova-senha-admin`],
    ['GET', `/api/painel/lojas/${demoId}/backup`],
  ]) {
    const r = await chamar(P, m, rota, m === 'POST' ? {} : undefined, token);
    assert.equal(r.status, 403, `${m} ${rota}`);
    assert.equal(r.body.erro, 'A loja de demonstração é gerenciada automaticamente');
  }
  assert.equal(central().prepare('SELECT status FROM lojas WHERE id = ?').get(demoId).status, 'ativa');
});

// ---------- Limites da demo: disco, backup e apelido ----------
const { _definirLimiteDemoParaTeste } = await import('../src/demo.js');
const { backupTodasLojas } = await import('../src/backup.js');
const { pastaLoja } = await import('../src/lojas.js');

test('limite de tamanho: acima dele a demo recusa escritas, mas leituras e lojas normais seguem', async () => {
  const t = await tokenDe(D, 'demo', 'demo');
  const R = 'real1.localhost';
  const tr = await tokenDe(R, 'admin', 'Real-Forte-1');
  _definirLimiteDemoParaTeste(1); // qualquer banco passa de 1 byte
  try {
    const r = await chamar(D, 'POST', '/api/produtos', { codigo: 'CHEIO-1', nome: 'Não cabe', preco_venda: 1 }, t);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.erro, MSG_DEMO);
    await ok(chamar(D, 'GET', '/api/produtos', undefined, t));
    await ok(chamar(D, 'POST', '/api/auth/login', { login: 'demo', senha: 'demo' }));
    await ok(chamar(D, 'POST', '/API/Auth/Login/', { login: 'demo', senha: 'demo' }));
    await ok(chamar(R, 'POST', '/api/produtos', { codigo: 'REAL-1', nome: 'Produto real', preco_venda: 1 }, tr));
  } finally {
    _definirLimiteDemoParaTeste();
  }
  await ok(chamar(D, 'POST', '/api/produtos', { codigo: 'CABE-1', nome: 'Cabe de novo', preco_venda: 1 }, t));
});

test('backupTodasLojas pula a demo e faz o das lojas normais', async () => {
  const real = central().prepare("SELECT id FROM lojas WHERE apelido = 'real1'").get();
  await backupTodasLojas();
  const arquivos = (id) => {
    const p = path.join(pastaLoja(id), 'backups');
    return fs.existsSync(p) ? fs.readdirSync(p).filter((n) => n.endsWith('.db')) : [];
  };
  assert.deepEqual(arquivos(demoId), []);
  assert.equal(arquivos(real.id).length, 1);
});

test('recriar a demo devolve o espaço (VACUUM): o banco não cresce a cada visita', () => {
  recriarDemo();
  const paginas = () => {
    const uso = usarLoja(demoId);
    try {
      return uso.conn.pragma('page_count', { simple: true });
    } finally {
      uso.liberar();
    }
  };
  const fresco = paginas();
  const uso = usarLoja(demoId);
  try {
    const ins = uso.conn.prepare('INSERT INTO clientes (nome, endereco) VALUES (?, ?)');
    uso.conn.transaction(() => {
      for (let i = 0; i < 3000; i++) ins.run(`Visitante ${i}`, 'x'.repeat(1000));
    })();
  } finally {
    uso.liberar();
  }
  assert.ok(paginas() > fresco + 500, 'o teste precisa inflar o banco');
  recriarDemo();
  assert.ok(paginas() <= fresco + 5, `page_count ${paginas()} contra ${fresco} do banco fresco`);
});

test('DEMO_APELIDO reservado ou inválido impede a partida', async () => {
  const { spawnSync } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const alvo = pathToFileURL(path.resolve('src/demo.js')).href;
  for (const apelido of ['www', 'painel', 'a_b']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(alvo)})`], {
      env: { ...process.env, MODO: 'saas', SAAS_DOMINIO: 'localhost', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-apelido-')), DEMO_APELIDO: apelido },
      encoding: 'utf8',
    });
    assert.notEqual(r.status, 0, apelido);
    assert.match(r.stderr, /DEMO_APELIDO/, apelido);
  }
});
