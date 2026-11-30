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

const A = abrirBanco(path.join(tmp, 'a.db'));
const B = abrirBanco(path.join(tmp, 'b.db'));
after(() => {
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
