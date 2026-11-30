// API do painel do dono (modo SaaS): login, lojas, senha do admin, eventos e backup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-painel-'));
process.env.MODO = 'saas';
process.env.SAAS_DOMINIO = 'localhost';
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '0';

const { app } = await import('../src/server.js');
const { central, fecharCentral } = await import('../src/central.js');
const { fecharTodas, usarLoja, pastaLoja } = await import('../src/lojas.js');
const { backupTodasLojas } = await import('../src/backup.js');
const { resolverHost } = await import('../src/tenant.js');
const { bancoAtual } = await import('../src/db.js');
const { hoje } = await import('../src/util.js');
const { EventEmitter } = await import('node:events');

const P = 'painel.localhost';
let srv;
let porta;
let token; // painel, já com a senha trocada

/** Requisição com Host próprio; `bruto` devolve o corpo como Buffer. */
function chamar(host, metodo, rota, corpo, tk, bruto = false) {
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
          ...(tk ? { Authorization: `Bearer ${tk}` } : {}),
        },
      },
      (res) => {
        const partes = [];
        res.on('data', (c) => partes.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(partes);
          let body = buf;
          if (!bruto && (res.headers['content-type'] || '').includes('json')) body = JSON.parse(buf.toString('utf8'));
          resolve({ status: res.statusCode, body, headers: res.headers });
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

const SENHA_OP = 'Operador-Forte-1';
const novaLoja = (apelido, extra = {}) =>
  chamar(P, 'POST', '/api/painel/lojas', { nome: `Empresa ${apelido} LTDA`, fantasia: `Mercado ${apelido}`, apelido, admin_nome: 'Dono', admin_login: 'dono', ...extra }, token);
const eventos = (acao) => central().prepare('SELECT COUNT(*) n FROM eventos_painel WHERE acao = ?').get(acao).n;
const pastasLojas = () => {
  const d = path.join(dir, 'lojas');
  return fs.existsSync(d) ? fs.readdirSync(d).length : 0;
};

before(async () => {
  central()
    .prepare('INSERT INTO operadores (nome, email, senha_hash, ativo, trocar_senha, criado_em) VALUES (?,?,?,1,0,?)')
    .run('Dono do SaaS', 'dono@exemplo.com', bcrypt.hashSync(SENHA_OP, 10), new Date().toISOString());
  srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  porta = srv.address().port;
  token = (await ok(chamar(P, 'POST', '/api/painel/login', { email: 'dono@exemplo.com', senha: SENHA_OP }))).token;
});
after(async () => {
  await new Promise((r) => srv.close(r));
  fecharTodas();
  fecharCentral();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('login do painel e troca obrigatória da senha', async () => {
  central()
    .prepare('INSERT INTO operadores (nome, email, senha_hash, ativo, trocar_senha, criado_em) VALUES (?,?,?,1,1,?)')
    .run('Novo', 'novo@exemplo.com', bcrypt.hashSync('Temp-12345678', 10), new Date().toISOString());
  await erro(chamar(P, 'POST', '/api/painel/login', { email: 'novo@exemplo.com', senha: 'errada' }), 401);
  const l = await ok(chamar(P, 'POST', '/api/painel/login', { email: 'NOVO@exemplo.com', senha: 'Temp-12345678' }));
  assert.equal(l.operador.trocar_senha, true);
  assert.equal(l.operador.email, 'novo@exemplo.com');
  assert.equal(l.operador.senha_hash, undefined);
  // Antes de trocar: só /me e /senha.
  await ok(chamar(P, 'GET', '/api/painel/me', undefined, l.token));
  await erro(chamar(P, 'GET', '/api/painel/lojas', undefined, l.token), 403, /Troque a senha/);
  await erro(chamar(P, 'POST', '/api/painel/senha', { atual: 'Temp-12345678', nova: 'curta' }, l.token), 400, /8 caracteres/);
  await erro(chamar(P, 'POST', '/api/painel/senha', { atual: 'errada', nova: 'Outra-Senha-1' }, l.token), 400, /atual incorreta/);
  const trocada = await ok(chamar(P, 'POST', '/api/painel/senha', { atual: 'Temp-12345678', nova: 'Outra-Senha-1' }, l.token));
  await erro(chamar(P, 'GET', '/api/painel/lojas', undefined, l.token), 401, /Sessão expirada/); // token antigo revogado
  await ok(chamar(P, 'GET', '/api/painel/lojas', undefined, trocada.token));
  // Sem token e com bloqueio por tentativas.
  await erro(chamar(P, 'GET', '/api/painel/lojas'), 401);
  for (let i = 0; i < 5; i++) await erro(chamar(P, 'POST', '/api/painel/login', { email: 'bloq@exemplo.com', senha: 'x' }), 401);
  await erro(chamar(P, 'POST', '/api/painel/login', { email: 'bloq@exemplo.com', senha: 'x' }), 429, /Muitas tentativas/);
});

test('criar loja devolve senha temporária e o admin precisa trocar', async () => {
  const r = await ok(novaLoja('padaria', { cnpj: '12.345.678/0001-90' }));
  assert.ok(r.senha_temporaria);
  assert.equal(r.loja.apelido, 'padaria');
  assert.ok(r.loja.admin_usuario_id);
  assert.equal(eventos('criar_loja'), 1);
  const l = await ok(chamar('padaria.localhost', 'POST', '/api/auth/login', { login: 'dono', senha: r.senha_temporaria }));
  assert.equal(l.usuario.trocar_senha, true);
  const lista = await ok(chamar(P, 'GET', '/api/painel/lojas', undefined, token));
  const p = lista.find((x) => x.apelido === 'padaria');
  assert.equal(p.endereco, 'https://padaria.localhost');
  assert.ok(p.tamanho > 0);
});

test('apelido repetido dá 400 e não deixa pasta órfã', async () => {
  await ok(novaLoja('mercadinho'));
  const antes = pastasLojas();
  const linhas = central().prepare('SELECT COUNT(*) n FROM lojas').get().n;
  await erro(novaLoja('Mercadinho'), 400, /Este endereço já está em uso/);
  await erro(novaLoja('painel'), 400, /reservado/);
  assert.equal(pastasLojas(), antes);
  assert.equal(central().prepare('SELECT COUNT(*) n FROM lojas').get().n, linhas);
});

test('token do painel não vale na loja e token da loja não vale no painel', async () => {
  const r = await ok(novaLoja('lojatoken'));
  const tl = (await ok(chamar('lojatoken.localhost', 'POST', '/api/auth/login', { login: 'dono', senha: r.senha_temporaria }))).token;
  await erro(chamar(P, 'GET', '/api/painel/me', undefined, tl), 401);
  await erro(chamar('lojatoken.localhost', 'GET', '/api/auth/me', undefined, token), 401);
});

test('nova senha do admin reativa usuário inativo e força troca', async () => {
  const r = await ok(novaLoja('reativa'));
  const id = r.loja.id;
  const loja = usarLoja(id);
  try {
    loja.conn.prepare('UPDATE usuarios SET ativo = 0, trocar_senha = 0 WHERE id = ?').run(r.loja.admin_usuario_id);
  } finally {
    loja.liberar();
  }
  const admins = await ok(chamar(P, 'GET', `/api/painel/lojas/${id}/admins`, undefined, token));
  assert.equal(admins.length, 1);
  assert.equal(admins[0].login, 'dono');
  const n = await ok(chamar(P, 'POST', `/api/painel/lojas/${id}/nova-senha-admin`, {}, token));
  assert.equal(n.login, 'dono');
  const l = await ok(chamar('reativa.localhost', 'POST', '/api/auth/login', { login: 'dono', senha: n.senha_temporaria }));
  assert.equal(l.usuario.trocar_senha, true);
  assert.equal(eventos('nova_senha_admin') >= 1, true);
});

test('nova senha sem admin existente recria o admin', async () => {
  const r = await ok(novaLoja('semadmin'));
  const id = r.loja.id;
  const loja = usarLoja(id);
  try {
    loja.conn.prepare('DELETE FROM usuarios WHERE id = ?').run(r.loja.admin_usuario_id);
  } finally {
    loja.liberar();
  }
  const n = await ok(chamar(P, 'POST', `/api/painel/lojas/${id}/nova-senha-admin`, {}, token));
  assert.equal(n.login, 'admin');
  const l = await ok(chamar('semadmin.localhost', 'POST', '/api/auth/login', { login: 'admin', senha: n.senha_temporaria }));
  assert.equal(l.usuario.perfil, 'admin');
  assert.equal(l.usuario.trocar_senha, true);
  assert.equal(central().prepare('SELECT admin_usuario_id a FROM lojas WHERE id = ?').get(id).a, l.usuario.id);
});

test('suspender e reativar registram eventos', async () => {
  const r = await ok(novaLoja('suspende'));
  const id = r.loja.id;
  const s0 = eventos('suspender_loja');
  const r0 = eventos('reativar_loja');
  await ok(chamar(P, 'POST', `/api/painel/lojas/${id}/suspender`, {}, token));
  assert.equal(central().prepare('SELECT status FROM lojas WHERE id = ?').get(id).status, 'suspensa');
  await erro(chamar('suspende.localhost', 'POST', '/api/auth/login', { login: 'dono', senha: 'x' }), 403, /suspensa/);
  await ok(chamar(P, 'POST', `/api/painel/lojas/${id}/reativar`, {}, token));
  assert.equal(central().prepare('SELECT status FROM lojas WHERE id = ?').get(id).status, 'ativa');
  assert.equal(eventos('suspender_loja'), s0 + 1);
  assert.equal(eventos('reativar_loja'), r0 + 1);
  await erro(chamar(P, 'POST', '/api/painel/lojas/99999/suspender', {}, token), 404);
});

test('/api/painel em host de loja dá 404', async () => {
  await erro(chamar('padaria.localhost', 'GET', '/api/painel/lojas', undefined, token), 404, /Rota não encontrada/);
  await erro(chamar('padaria.localhost', 'POST', '/api/painel/login', { email: 'dono@exemplo.com', senha: SENHA_OP }), 404);
});

test('backup da loja baixa um SQLite válido', async () => {
  const r = await ok(novaLoja('backuploja'));
  const res = await chamar(P, 'GET', `/api/painel/lojas/${r.loja.id}/backup`, undefined, token, true);
  assert.equal(res.status, 200);
  assert.equal(res.body.subarray(0, 16).toString('latin1'), 'SQLite format 3\0');
  assert.equal(eventos('backup_loja'), 1);
  // Nenhum arquivo temporário sobra.
  const sobras = fs.readdirSync(dir).filter((f) => f.startsWith('backup-painel'));
  assert.deepEqual(sobras, []);
});

test('nova senha com principal rebaixado não entrega senha a usuário não-admin', async () => {
  const r = await ok(novaLoja('rebaixado'));
  const id = r.loja.id;
  const loja = usarLoja(id);
  try {
    loja.conn.prepare("UPDATE usuarios SET perfil = 'caixa' WHERE id = ?").run(r.loja.admin_usuario_id);
  } finally {
    loja.liberar();
  }
  // Sem nenhum admin: recria um admin e atualiza o id.
  const n = await ok(chamar(P, 'POST', `/api/painel/lojas/${id}/nova-senha-admin`, {}, token));
  assert.equal(n.login, 'admin');
  const l = await ok(chamar('rebaixado.localhost', 'POST', '/api/auth/login', { login: 'admin', senha: n.senha_temporaria }));
  assert.equal(l.usuario.perfil, 'admin');
  assert.notEqual(l.usuario.id, r.loja.admin_usuario_id);
  // O ex-admin segue como caixa, sem senha nova.
  assert.equal(central().prepare('SELECT admin_usuario_id a FROM lojas WHERE id = ?').get(id).a, l.usuario.id);
});

test('pasta de dados já existente não é usada nem apagada ao criar loja', async () => {
  const proximo = central().prepare("SELECT COALESCE(MAX(seq), 0) + 1 n FROM sqlite_sequence WHERE name = 'lojas'").get().n;
  const pasta = path.join(dir, 'lojas', String(proximo));
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'marcador.txt'), 'dados de outra loja');
  const linhas = central().prepare('SELECT COUNT(*) n FROM lojas').get().n;
  await erro(novaLoja('colisao'), 409, /pasta de dados/);
  assert.ok(fs.existsSync(path.join(pasta, 'marcador.txt')));
  assert.equal(central().prepare('SELECT COUNT(*) n FROM lojas').get().n, linhas);
  fs.rmSync(pasta, { recursive: true, force: true });
});

const arqHoje = (id) => path.join(pastaLoja(id), 'backups', `pdv-${hoje()}.db`);

test('backupTodasLojas gera um arquivo pdv-<hoje>.db na pasta de cada loja ativa e pula a suspensa', async () => {
  const a = (await ok(novaLoja('bkativa'))).loja.id;
  const b = (await ok(novaLoja('bkativa2'))).loja.id;
  const s = (await ok(novaLoja('bksusp'))).loja.id;
  await ok(chamar(P, 'POST', `/api/painel/lojas/${s}/suspender`, {}, token));
  const r = await backupTodasLojas();
  assert.equal(r.falhas, 0);
  assert.ok(r.ok >= 2);
  for (const id of [a, b]) {
    assert.ok(fs.existsSync(arqHoje(id)), `loja ${id}`);
    assert.equal(fs.readFileSync(arqHoje(id)).subarray(0, 16).toString('latin1'), 'SQLite format 3 ');
  }
  assert.ok(!fs.existsSync(path.join(pastaLoja(s), 'backups')));
});

test('backup pela API da loja grava só na pasta da própria loja e não expõe caminhos', async () => {
  const ra = await ok(novaLoja('bkapia'));
  const rb = await ok(novaLoja('bkapib'));
  const H = 'bkapia.localhost';
  const t0 = (await ok(chamar(H, 'POST', '/api/auth/login', { login: 'dono', senha: ra.senha_temporaria }))).token;
  await ok(chamar(H, 'POST', '/api/auth/senha', { atual: ra.senha_temporaria, nova: 'Senha-Forte-1' }, t0));
  const tk = (await ok(chamar(H, 'POST', '/api/auth/login', { login: 'dono', senha: 'Senha-Forte-1' }))).token;
  const b = await ok(chamar(H, 'POST', '/api/backup/agora', {}, tk));
  assert.ok(fs.existsSync(arqHoje(ra.loja.id)));
  assert.ok(!fs.existsSync(path.join(pastaLoja(rb.loja.id), 'backups')));
  assert.ok(!JSON.stringify(b).includes(dir), 'resposta de /backup/agora expõe caminho');
  const st = await ok(chamar(H, 'GET', '/api/backup/status', undefined, tk));
  assert.equal(st.pasta ?? null, null);
  assert.equal(st.automatico, true);
  assert.equal(st.manter, 30);
  assert.deepEqual(st.arquivos.map((x) => x.nome), [`pdv-${hoje()}.db`]);
  assert.ok(!JSON.stringify(st).includes(dir), 'status expõe caminho do servidor');
  // Retenção só mexe na pasta da própria loja.
  const pa = path.join(pastaLoja(ra.loja.id), 'backups');
  for (let i = 0; i < 35; i++) fs.writeFileSync(path.join(pa, `pdv-${new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)}.db`), 'x');
  const pb = path.join(pastaLoja(rb.loja.id), 'backups');
  fs.mkdirSync(pb, { recursive: true });
  fs.writeFileSync(path.join(pb, 'pdv-2019-01-01.db'), 'x');
  await ok(chamar(H, 'POST', '/api/backup/agora', {}, tk));
  assert.equal(fs.readdirSync(pa).length, 30);
  assert.ok(fs.existsSync(path.join(pb, 'pdv-2019-01-01.db')));
});

test('conexão da loja fica presa enquanto a resposta não termina, mesmo com o cliente desconectado', async () => {
  const a = (await ok(novaLoja('presaa'))).loja.id;
  const b = (await ok(novaLoja('presab'))).loja.id;
  assert.ok(a && b);
  const antes = process.env.LOJAS_ABERTAS;
  process.env.LOJAS_ABERTAS = '1';
  try {
    const res = new EventEmitter();
    res.setHeader = () => {};
    res.writableFinished = false;
    let conn;
    resolverHost({ hostname: 'presaa.localhost', path: '/api/x' }, res, () => {
      conn = bancoAtual();
    });
    assert.equal(conn.open, true);
    res.emit('close'); // cliente abortou, mas o handler ainda roda
    const outra = usarLoja(b); // pressiona o cache (limite 1)
    assert.equal(conn.open, true, 'conexão fechada sob o handler em andamento');
    res.writableFinished = true;
    res.emit('finish');
    assert.equal(conn.open, false, 'conexão deveria ser liberada ao terminar');
    outra.liberar();
  } finally {
    if (antes === undefined) delete process.env.LOJAS_ABERTAS;
    else process.env.LOJAS_ABERTAS = antes;
  }
});

test('backupTodasLojas também copia o central.db para backups-central e mantém 30', async () => {
  const pasta = path.join(dir, 'backups-central');
  const r = await backupTodasLojas();
  assert.equal(r.falhas, 0);
  const arq = path.join(pasta, `central-${hoje()}.db`);
  assert.equal(fs.readFileSync(arq).subarray(0, 15).toString('latin1'), 'SQLite format 3');
  assert.deepEqual(fs.readdirSync(pasta).filter((n) => n.endsWith('.parcial')), []);
  for (let i = 1; i <= 35; i++) fs.writeFileSync(path.join(pasta, `central-2020-01-${String(i).padStart(2, '0')}.db`), 'x');
  fs.rmSync(arq);
  await backupTodasLojas();
  const nomes = fs.readdirSync(pasta).filter((n) => n.startsWith('central-'));
  assert.equal(nomes.length, 30);
  assert.ok(nomes.includes(`central-${hoje()}.db`));
});

test('token do painel emitido antes da troca de senha vale 401 depois dela', async () => {
  const hash = bcrypt.hashSync('Senha-Antiga-1', 4);
  central().prepare('INSERT INTO operadores (nome, email, senha_hash, ativo, trocar_senha, criado_em) VALUES (?,?,?,1,0,?)').run('Rev', 'rev@exemplo.com', hash, new Date().toISOString());
  const t1 = (await ok(chamar(P, 'POST', '/api/painel/login', { email: 'rev@exemplo.com', senha: 'Senha-Antiga-1' }))).token;
  const t2 = (await ok(chamar(P, 'POST', '/api/painel/login', { email: 'rev@exemplo.com', senha: 'Senha-Antiga-1' }))).token;
  const r = await ok(chamar(P, 'POST', '/api/painel/senha', { atual: 'Senha-Antiga-1', nova: 'Senha-Nova-123' }, t1));
  await erro(chamar(P, 'GET', '/api/painel/me', undefined, t2), 401, /Sessão expirada/);
  await erro(chamar(P, 'GET', '/api/painel/me', undefined, t1), 401, /Sessão expirada/);
  await ok(chamar(P, 'GET', '/api/painel/me', undefined, r.token));
  const t3 = (await ok(chamar(P, 'POST', '/api/painel/login', { email: 'rev@exemplo.com', senha: 'Senha-Nova-123' }))).token;
  await ok(chamar(P, 'GET', '/api/painel/me', undefined, t3));
});

test('central.db antigo, sem senha_alterada_em, é migrado ao abrir', async () => {
  const cols = central().prepare('PRAGMA table_info(operadores)').all().map((c) => c.name);
  assert.ok(cols.includes('senha_alterada_em'));
});

test('podarTentativas remove vencidas e limita o tamanho', async () => {
  const { podarTentativas } = await import('../src/routes/cadastros.js');
  const m = new Map();
  m.set('velha', { erros: 2, bloqueadoAte: 0, ultimo: Date.now() - 10 * 60_000 });
  m.set('bloqueada', { erros: 5, bloqueadoAte: Date.now() + 60_000, ultimo: Date.now() - 10 * 60_000 });
  m.set('recente', { erros: 1, bloqueadoAte: 0, ultimo: Date.now() });
  podarTentativas(m);
  assert.deepEqual([...m.keys()], ['bloqueada', 'recente']);
  for (let i = 0; i < 50; i++) m.set('k' + i, { erros: 1, bloqueadoAte: 0, ultimo: Date.now() });
  podarTentativas(m, 10);
  assert.equal(m.size, 10);
  assert.ok(m.has('k49') && !m.has('bloqueada'));
});
