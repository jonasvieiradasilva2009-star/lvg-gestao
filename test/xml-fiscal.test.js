// XMLs da NFC-e guardados no banco e busca dos que faltam (Focus NFe simulada, ambiente de produção).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { iniciarFocus } from './focus-simulada.js';

const { url: focusUrl, notas, simul, TOKEN, fechar: fecharFocus } = await iniciarFocus();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-xml-'));
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '1';
process.env.FOCUS_URL_HOMOLOGACAO = focusUrl;
process.env.FOCUS_URL_PRODUCAO = focusUrl;
process.env.FOCUS_TIMEOUT_MS = '3000';
process.env.FOCUS_XML_TIMEOUT_MS = '2000';
const { app } = await import('../src/server.js');
const { db } = await import('../src/db.js');
const { buscarXmlsFaltantes, xmlFaltando } = await import('../src/fiscal.js');

let srv;
let base;
let admin;
before(async () => {
  srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => {
  srv.close();
  fecharFocus();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function chamar(metodo, rota, corpo, token) {
  const res = await fetch(base + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: res.status, body: await res.json() };
}
const ok = async (p) => {
  const r = await p;
  assert.ok([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const prod = (cod) => db.prepare('SELECT * FROM produtos WHERE codigo=?').get(cod);
const xmlDe = (tipo, id) => db.prepare('SELECT xml FROM xml_fiscal WHERE tipo=? AND ref_id=?').get(tipo, id);
const chaveDe = (numero) => '1126' + String(numero).padStart(40, '0'); // mesma chave que a Focus simulada põe no XML
const PERIODO = { ini: '2000-01-01', fim: '2999-12-31' };

async function vendaNova() {
  const sab = prod('0010');
  return ok(chamar('POST', '/vendas', { itens: [{ produto_id: sab.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 2.79 }] }, admin));
}

let nota1; // linha de nfce emitida e depois cancelada
let nota2; // emitida com o download do XML falhando

test('emitir guarda o XML da nota', async () => {
  const r = await chamar('POST', '/auth/login', { login: 'admin', senha: 'admin123' });
  admin = r.body.token;
  await ok(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'Admin-2026!' }, admin));
  await ok(
    chamar(
      'PUT',
      '/config',
      { empresa_cnpj: '12.345.678/0001-90', nfce_habilitada: true, nfce_ambiente: 'producao', nfce_token_producao: TOKEN },
      admin
    )
  );
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 100 }, admin));
  db.prepare("UPDATE produtos SET ncm='34011190' WHERE codigo='0010'").run();

  const v = await vendaNova();
  const n = await ok(chamar('POST', `/vendas/${v.id}/nfce`, {}, admin));
  assert.equal(n.status, 'autorizado');
  nota1 = db.prepare('SELECT * FROM nfce WHERE venda_id=?').get(v.id);
  assert.equal(nota1.ambiente, 'producao');
  assert.match(xmlDe('nfce', nota1.id).xml, /<x>101<\/x>/);
  assert.equal(nota1.xml_falhou_em, null);
});

test('cancelar guarda o XML do cancelamento', async () => {
  await ok(chamar('POST', `/vendas/${nota1.venda_id}/nfce/cancelar`, { justificativa: 'Cliente desistiu da compra no caixa' }, admin));
  const n = db.prepare('SELECT * FROM nfce WHERE id=?').get(nota1.id);
  assert.equal(n.caminho_xml_cancelamento, '/arquivos/101-can.xml');
  assert.match(xmlDe('nfce_cancelamento', nota1.id).xml, /101-can/);
  assert.deepEqual(xmlFaltando(PERIODO.ini, PERIODO.fim), { nota: [], cancelamento: [] });
});

test('falha no download não afeta a emissão', async () => {
  simul.xmlFalha = true;
  const antes = console.error;
  console.error = () => {};
  const v = await vendaNova();
  const r = await chamar('POST', `/vendas/${v.id}/nfce`, {}, admin).finally(() => (console.error = antes));
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'autorizado');
  nota2 = db.prepare('SELECT * FROM nfce WHERE venda_id=?').get(v.id);
  assert.equal(xmlDe('nfce', nota2.id), undefined);
  assert.notEqual(nota2.xml_falhou_em, null);
  assert.deepEqual(xmlFaltando(PERIODO.ini, PERIODO.fim), { nota: [nota2.id], cancelamento: [] });
});

test('buscar faltantes completa e respeita a pausa de 10 min', async () => {
  const pausada = await buscarXmlsFaltantes(PERIODO);
  assert.equal(pausada.baixados, 0);
  assert.equal(pausada.restantes, 0);

  db.prepare("UPDATE nfce SET xml_falhou_em = '2000-01-01 00:00:00' WHERE id=?").run(nota2.id);
  simul.xmlFalha = false;
  assert.deepEqual(await buscarXmlsFaltantes(PERIODO), { baixados: 1, falhas: 0, restantes: 0 });
  assert.match(xmlDe('nfce', nota2.id).xml, /<x>102<\/x>/);
  assert.equal(db.prepare('SELECT xml_falhou_em FROM nfce WHERE id=?').get(nota2.id).xml_falhou_em, null);
});

test('buscar obtém o caminho do cancelamento pela consulta', async () => {
  db.prepare('UPDATE nfce SET caminho_xml_cancelamento = NULL WHERE id=?').run(nota1.id);
  db.prepare("DELETE FROM xml_fiscal WHERE tipo='nfce_cancelamento' AND ref_id=?").run(nota1.id);
  assert.deepEqual(xmlFaltando(PERIODO.ini, PERIODO.fim), { nota: [], cancelamento: [nota1.id] });
  const r = await buscarXmlsFaltantes(PERIODO);
  assert.equal(r.baixados, 1);
  assert.equal(r.restantes, 0);
  assert.match(xmlDe('nfce_cancelamento', nota1.id).xml, /-can/);
});

test('mais de 25 faltantes: processa 25 por chamada', async () => {
  const venda = nota1.venda_id;
  const ins = db.prepare(
    "INSERT INTO nfce (venda_id, ref, ambiente, status, numero, chave, criada_em) VALUES (?,?,'producao','autorizado',?,?,'2026-11-30 10:00:00')"
  );
  for (let i = 0; i < 27; i++) {
    const numero = String(500 + i);
    const ref = `lote-${i}`;
    ins.run(venda, ref, numero, chaveDe(numero));
    notas.set(ref, { status: 'autorizado', numero, ref, caminho_xml_nota_fiscal: `/arquivos/${numero}.xml` });
  }
  assert.equal(xmlFaltando(PERIODO.ini, PERIODO.fim).nota.length, 27);
  const a = await buscarXmlsFaltantes(PERIODO);
  assert.deepEqual(a, { baixados: 25, falhas: 0, restantes: 2 });
  const b = await buscarXmlsFaltantes(PERIODO);
  assert.deepEqual(b, { baixados: 2, falhas: 0, restantes: 0 });
});

/** Põe n notas autorizadas sem XML no período (a Focus simulada conhece cada uma). */
function notasSemXml(prefixo, base, n) {
  const ins = db.prepare("INSERT INTO nfce (venda_id, ref, ambiente, status, numero, chave, criada_em) VALUES (?,?,'producao','autorizado',?,?,'2026-11-30 10:00:00')");
  for (let i = 0; i < n; i++) {
    const numero = String(base + i);
    const ref = `${prefixo}-${i}`;
    ins.run(nota1.venda_id, ref, numero, chaveDe(numero));
    notas.set(ref, { status: 'autorizado', numero, ref, caminho_xml_nota_fiscal: `/arquivos/${numero}.xml` });
  }
}
async function recuperar() {
  simul.xmlHtml = false;
  simul.xmlFalha = false;
  simul.atrasoXmlMs = 0;
  delete process.env.FOCUS_BUSCA_ORCAMENTO_MS;
  db.prepare("UPDATE nfce SET xml_falhou_em = '2000-01-01 00:00:00' WHERE xml_falhou_em IS NOT NULL").run();
  await buscarXmlsFaltantes(PERIODO);
  assert.deepEqual(xmlFaltando(PERIODO.ini, PERIODO.fim), { nota: [], cancelamento: [] });
}

test('resposta 200 que não é XML da nota não é guardada', async () => {
  const antes = console.error;
  console.error = () => {};
  try {
    simul.xmlHtml = true;
    const v = await vendaNova();
    const r = await chamar('POST', `/vendas/${v.id}/nfce`, {}, admin);
    assert.equal(r.status, 201);
    const n = db.prepare('SELECT * FROM nfce WHERE venda_id=?').get(v.id);
    assert.equal(xmlDe('nfce', n.id), undefined);
    assert.notEqual(n.xml_falhou_em, null);
  } finally {
    console.error = antes;
  }
  await recuperar();
});

test('o orçamento de tempo interrompe a busca e as notas não tomadas contam em restantes', async () => {
  const antes = console.error;
  console.error = () => {};
  try {
    notasSemXml('orc', 700, 10);
    simul.atrasoXmlMs = 300;
    process.env.FOCUS_BUSCA_ORCAMENTO_MS = '100';
    const r = await buscarXmlsFaltantes(PERIODO);
    assert.ok(r.restantes > 0, JSON.stringify(r));
    assert.ok(r.baixados + r.falhas < 10, JSON.stringify(r));
    assert.equal(r.restantes, 10 - r.baixados - r.falhas);
  } finally {
    console.error = antes;
  }
  await recuperar();
});

test('download pendurado: a emissão volta autorizada dentro do limite e marca a falha', async () => {
  const antes = console.error;
  console.error = () => {};
  try {
    simul.atrasoXmlMs = 2600; // acima de FOCUS_XML_TIMEOUT_MS (2000)
    const v = await vendaNova();
    const t0 = Date.now();
    const r = await chamar('POST', `/vendas/${v.id}/nfce`, {}, admin);
    assert.ok(Date.now() - t0 < 3 * 2000, 'demorou demais: ' + (Date.now() - t0));
    assert.equal(r.status, 201);
    assert.equal(r.body.status, 'autorizado');
    const n = db.prepare('SELECT * FROM nfce WHERE venda_id=?').get(v.id);
    assert.notEqual(n.xml_falhou_em, null);
    assert.equal(xmlDe('nfce', n.id), undefined);
  } finally {
    console.error = antes;
  }
  await recuperar();
});
