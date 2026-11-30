// Banco por contexto: abrirBanco, comBanco, Proxy db e cache st().
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-db-'));
process.env.MODO = 'saas';
process.env.SAAS_DOMINIO = 'localhost';
process.env.DATA_DIR = tmp;
process.env.SEED_DEMO = '0';

const { abrirBanco, comBanco, db, st, lojaAtual } = await import('../src/db.js');

const { central, validarApelido, fecharCentral } = await import('../src/central.js');
const { pastaLoja, bancoDaLoja, criarBancoLoja, usarLoja, fecharTodas } = await import('../src/lojas.js');

const A = abrirBanco(path.join(tmp, 'a.db'));
const B = abrirBanco(path.join(tmp, 'b.db'));
after(() => {
  fecharTodas();
  fecharCentral();
  A.close();
  B.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const ins = "INSERT INTO produtos (codigo, nome) VALUES ('X1', 'Teste')";

test('abrirBanco em dois arquivos dá bancos isolados', () => {
  A.exec(ins);
  const n = (c) => c.prepare("SELECT COUNT(*) n FROM produtos WHERE codigo='X1'").get().n;
  assert.equal(n(A), 1);
  assert.equal(n(B), 0);
});

test('comBanco troca o db do Proxy', () => {
  A.prepare("UPDATE config SET valor='Loja A' WHERE chave='empresa_fantasia'").run();
  B.prepare("UPDATE config SET valor='Loja B' WHERE chave='empresa_fantasia'").run();
  const ler = () => db.prepare('SELECT valor FROM config WHERE chave=?').get('empresa_fantasia').valor;
  assert.equal(comBanco(A, ler, 1), 'Loja A');
  assert.equal(comBanco(B, ler, 2), 'Loja B');
  assert.equal(comBanco(B, () => lojaAtual(), 7), 7);
});

test('st guarda um Statement por conexão', () => {
  const sql = 'SELECT 1 x';
  const a1 = comBanco(A, () => st(sql));
  const a2 = comBanco(A, () => st(sql));
  const b1 = comBanco(B, () => st(sql));
  assert.equal(a1, a2);
  assert.notEqual(a1, b1);
});

test('no SaaS, db fora de contexto lança erro', () => {
  assert.throws(() => db.prepare('SELECT 1'), /Banco da loja não definido/);
});

test('abrirBanco com seed:false não cria usuários', () => {
  const E = abrirBanco(path.join(tmp, 'e.db'), { seed: false });
  assert.equal(E.prepare('SELECT COUNT(*) n FROM usuarios').get().n, 0);
  E.close();
});

test('abrirBanco com empresa grava na config', () => {
  const C = abrirBanco(path.join(tmp, 'c.db'), { seed: false, empresa: { empresa_nome: 'N', empresa_fantasia: 'F', empresa_cnpj: '1' } });
  assert.equal(C.prepare("SELECT valor FROM config WHERE chave='empresa_fantasia'").get().valor, 'F');
  C.close();
});

test('abrirBanco num banco existente preserva os dados', () => {
  const arq = path.join(tmp, 'd.db');
  let d = abrirBanco(arq);
  const adm = d.prepare("SELECT id, trocar_senha FROM usuarios WHERE login='admin'").get();
  d.prepare("INSERT INTO caixas (usuario_id, abertura) VALUES (?, 'x')").run(adm.id);
  d.prepare("INSERT INTO vendas (caixa_id, usuario_id, data, subtotal, total, valor_pago) VALUES (1, ?, 'x', 5, 5, 5)").run(adm.id);
  d.close();
  d = abrirBanco(arq);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM vendas').get().n, 1);
  assert.equal(d.prepare("SELECT trocar_senha t FROM usuarios WHERE login='admin'").get().t, adm.trocar_senha);
  d.close();
});

// ---------- Banco central e cache de lojas ----------
const emp = { empresa_nome: 'N', empresa_fantasia: 'F', empresa_cnpj: '' };

test('validarApelido aceita "padaria-sol" e recusa "ab", "-x-", "Painel", "a_b"', () => {
  assert.equal(validarApelido('padaria-sol'), 'padaria-sol');
  assert.equal(validarApelido('Padaria-Sol'), 'padaria-sol');
  for (const ruim of ['ab', '-x-', 'a_b']) assert.throws(() => validarApelido(ruim), /Endereço inválido/);
  for (const r of ['painel', 'www', 'api', 'admin', 'app', 'static', 'mail']) assert.throws(() => validarApelido(r), /reservado/);
  assert.equal(validarApelido('demo'), 'demo');
  assert.equal(validarApelido('teste'), 'teste');
  assert.throws(() => validarApelido('Painel'), /reservado/);
});

test('criarBancoLoja cria admin com trocar_senha=1 e sem produtos', () => {
  const { usuarioId, senhaTemporaria } = criarBancoLoja(101, { empresa: emp, admin: { nome: 'Dono', login: 'dono' } });
  assert.match(senhaTemporaria, /^[A-Za-z0-9]{12}$/);
  const conn = bancoDaLoja(101);
  const u = conn.prepare('SELECT * FROM usuarios WHERE id = ?').get(usuarioId);
  assert.equal(u.login, 'dono');
  assert.equal(u.perfil, 'admin');
  assert.equal(u.trocar_senha, 1);
  assert.equal(conn.prepare('SELECT COUNT(*) n FROM produtos').get().n, 0);
  fecharTodas();
});

test('bancoDaLoja de loja sem arquivo dá 503 e não cria o arquivo', () => {
  assert.throws(() => bancoDaLoja(999), (e) => e.status === 503 && /indisponível/.test(e.message));
  assert.equal(fs.existsSync(path.join(pastaLoja(999), 'pdv.db')), false);
  assert.equal(fs.existsSync(pastaLoja(999)), false);
});

test('cache fecha a loja menos usada, mas não uma em uso', () => {
  process.env.LOJAS_ABERTAS = '2';
  for (const id of [201, 202, 203]) criarBancoLoja(id, { empresa: emp, admin: { nome: 'A', login: 'a' } });
  fecharTodas();
  const u1 = usarLoja(201); // fica em uso
  const u2 = usarLoja(202);
  u2.liberar();
  const u3 = usarLoja(203);
  u3.liberar();
  assert.equal(u1.conn.open, true);
  assert.equal(u2.conn.open, false);
  assert.equal(u3.conn.open, true);
  u1.liberar();
  fecharTodas();
  delete process.env.LOJAS_ABERTAS;
});

test('apelido duplicado é recusado pelo banco central', () => {
  const ins = () => central().prepare("INSERT INTO lojas (apelido, nome, status, criada_em) VALUES ('Dup', 'Loja', 'ativa', 'x')").run();
  ins();
  assert.throws(ins, (e) => e.code === 'SQLITE_CONSTRAINT_UNIQUE');
});

test('criarBancoLoja recusa pasta já existente e não a altera', () => {
  const pasta = pastaLoja(301);
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'marcador.txt'), 'x');
  assert.throws(() => criarBancoLoja(301, { empresa: emp, admin: { nome: 'A', login: 'a' } }), /Já existe uma pasta/);
  assert.deepEqual(fs.readdirSync(pasta), ['marcador.txt']);
});
