// Relatório fiscal para o contador: situações, CSV e pacote .zip (Focus NFe simulada, ambiente de produção).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { iniciarFocus } from './focus-simulada.js';

const { url: focusUrl, simul, TOKEN, fechar: fecharFocus } = await iniciarFocus();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-relfiscal-'));
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '1';
process.env.FOCUS_URL_HOMOLOGACAO = focusUrl;
process.env.FOCUS_URL_PRODUCAO = focusUrl;
process.env.FOCUS_TIMEOUT_MS = '3000';
process.env.FOCUS_XML_TIMEOUT_MS = '2000';
const { app } = await import('../src/server.js');
const { db } = await import('../src/db.js');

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
  const tipo = res.headers.get('content-type') || '';
  const bruto = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    headers: res.headers,
    buf: bruto,
    body: tipo.includes('json') ? JSON.parse(bruto.toString()) : bruto.toString('utf8'),
  };
}
const ok = async (p) => {
  const r = await p;
  assert.ok([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
};
const erro = async (p, status, re) => {
  const r = await p;
  assert.equal(r.status, status, JSON.stringify(r.body));
  if (re) assert.match(r.body.erro || '', re);
  return r;
};
const prod = (cod) => db.prepare('SELECT * FROM produtos WHERE codigo=?').get(cod);
const dia = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv');
const INI = dia(-100);
const FIM = dia(1);
const PERIODO = `?ini=${INI}&fim=${FIM}`;
const nfceDe = (vendaId) => db.prepare('SELECT * FROM nfce WHERE venda_id=? ORDER BY id').all(vendaId);

async function vendaNova() {
  const sab = prod('0010');
  return (await ok(chamar('POST', '/vendas', { itens: [{ produto_id: sab.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 2.79 }] }, admin))).body;
}
const emitir = (v) => chamar('POST', `/vendas/${v.id}/nfce`, {}, admin);
const cancelar = (v) => ok(chamar('POST', `/vendas/${v.id}/nfce/cancelar`, { justificativa: 'Cliente desistiu da compra no caixa' }, admin));

const V = {}; // vendas do cenário
const CH_COMPRA = '35261112345678000190550010000099011000099011';
const CH_COMPRA_SEM = '35261112345678000190550010000099021000099021';

function notaCompra(chave, extra = {}) {
  return {
    chave,
    numero: chave.slice(25, 34).replace(/^0+/, ''),
    serie: '1',
    emissao: dia(0) + "T10:00:00-03:00",
    valor_total: 25,
    fornecedor: { cnpj: '12.345.678/0001-90', nome: 'Distribuidora Exemplo LTDA' },
    itens: [{ acao: 'vincular', produto_id: prod('0010').id, quantidade: 1, fator: 1, custo_total: 25 }],
    contas: [],
    ...extra,
  };
}

test('monta o cenário fiscal', async () => {
  const r = await chamar('POST', '/auth/login', { login: 'admin', senha: 'admin123' });
  admin = r.body.token;
  await ok(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'Admin-2026!' }, admin));
  const cfg = { empresa_cnpj: '12.345.678/0001-90', nfce_habilitada: true, nfce_token_producao: TOKEN, nfce_token_homologacao: TOKEN };
  await ok(chamar('PUT', '/config', { ...cfg, nfce_ambiente: 'producao' }, admin));
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 100 }, admin));
  db.prepare("UPDATE produtos SET ncm='34011190' WHERE codigo='0010'").run();

  V.A = await vendaNova();
  assert.equal((await ok(emitir(V.A))).body.status, 'autorizado');

  V.B = await vendaNova();
  await ok(emitir(V.B));
  await cancelar(V.B);
  assert.equal((await ok(emitir(V.B))).body.status, 'autorizado');

  V.C = await vendaNova();
  simul.cair = true;
  await emitir(V.C); // autoriza, mas a resposta se perde
  simul.cair = false;
  assert.equal(nfceDe(V.C.id).at(-1).status, 'sem_resposta');

  V.D = await vendaNova();

  V.E = await vendaNova();
  await ok(emitir(V.E));
  await cancelar(V.E);

  V.F = await vendaNova();
  await ok(chamar('PUT', '/config', { ...cfg, nfce_ambiente: 'homologacao' }, admin));
  await ok(emitir(V.F));
  await ok(chamar('PUT', '/config', { ...cfg, nfce_ambiente: 'producao' }, admin));
  assert.equal(nfceDe(V.F.id)[0].ambiente, 'homologacao');

  const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${CH_COMPRA}"/></NFe></nfeProc>`;
  await ok(chamar('POST', '/nfe/importar', notaCompra(CH_COMPRA, { xml }), admin));
  await ok(chamar('POST', '/nfe/importar', notaCompra(CH_COMPRA_SEM), admin));
});

test('relatorio classifica por situação', async () => {
  const rel = (await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body;
  const v = rel.vendas;
  assert.deepEqual(
    v.map((x) => [x.venda_id, x.situacao]),
    [
      [V.A.id, 'Autorizada'],
      [V.B.id, 'Cancelada'],
      [V.B.id, 'Autorizada'],
      [V.C.id, 'Pendente'],
      [V.E.id, 'Cancelada'],
    ]
  );
  assert.ok(!v.some((x) => x.venda_id === V.F.id));
  // F só tem nota de homologação: pela regra (nenhuma NFC-e de produção autorizada) também fica sem nota.
  assert.deepEqual(rel.sem_nota.map((x) => x.venda_id), [V.D.id, V.E.id, V.F.id]);
  assert.ok(rel.sem_nota[0].operador);
  assert.equal(rel.entradas.length, 2);
  assert.deepEqual(rel.entradas.map((e) => e.tem_xml).sort(), [false, true]);
  assert.equal(rel.entradas[0].fornecedor, 'Distribuidora Exemplo LTDA');
  assert.equal(rel.entradas[0].cnpj, '12.345.678/0001-90');

  assert.equal(v[0].tem_xml, true);
  assert.equal(v[1].tem_xml, true);
  assert.equal(v[3].tem_xml, false); // pendente: nada para guardar
  assert.equal(v[1].justificativa, 'Cliente desistiu da compra no caixa');
  assert.ok(v[1].cancelada_em);
  assert.equal(v[0].valor, 2.79);

  assert.deepEqual(rel.resumo, {
    autorizadas: { qtd: 2, valor: 5.58 },
    canceladas: { qtd: 2, valor: 5.58 },
    denegadas: { qtd: 0, valor: 0 },
    pendentes: { qtd: 1, valor: 2.79 },
    sem_nota: { qtd: 3, valor: 8.37 },
    entradas: { qtd: 2, valor: 50 },
  });
  assert.equal(rel.xml_faltando, 0);
  assert.equal(rel.ini, INI);
});

test('limites do período', async () => {
  const n = nfceDe(V.A.id)[0];
  db.prepare("UPDATE nfce SET criada_em = '2026-03-10 23:59:59' WHERE id = ?").run(n.id);
  const com = (await ok(chamar('GET', '/fiscal/notas?ini=2026-03-10&fim=2026-03-10', undefined, admin))).body;
  assert.deepEqual(com.vendas.map((x) => x.nfce_id), [n.id]);
  const sem = (await ok(chamar('GET', '/fiscal/notas?ini=2026-03-01&fim=2026-03-09', undefined, admin))).body;
  assert.equal(sem.vendas.length, 0);
  db.prepare('UPDATE nfce SET criada_em = ? WHERE id = ?').run(n.criada_em, n.id);
});

test('período inválido', async () => {
  await erro(chamar('GET', '/fiscal/notas?ini=2026-05-02&fim=2026-05-01', undefined, admin), 400, /Período inválido/);
  await erro(chamar('GET', '/fiscal/notas?ini=2025-01-01&fim=2026-02-05', undefined, admin), 400, /1 ano/);
  await erro(chamar('GET', '/fiscal/notas.csv?ini=2026-05-02&fim=2026-05-01', undefined, admin), 400, /Período inválido/);
  await erro(chamar('GET', '/fiscal/exportar.zip?ini=abc&fim=2026-05-01', undefined, admin), 400);
});

test('permissão', async () => {
  await ok(chamar('POST', '/usuarios', { nome: 'Op', login: 'opr', senha: 'opr12345', perfil: 'caixa' }, admin));
  const op = (await ok(chamar('POST', '/auth/login', { login: 'opr', senha: 'opr12345' }))).body.token;
  for (const [m, rota] of [['GET', '/fiscal/notas'], ['GET', '/fiscal/notas.csv'], ['GET', '/fiscal/exportar.zip'], ['POST', '/fiscal/xml/buscar']]) {
    await erro(chamar(m, rota + PERIODO, m === 'POST' ? { ini: '2026-01-01', fim: '2026-01-31' } : undefined, op), 403);
  }
});

test('csv', async () => {
  const rel = (await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body;
  const r = await ok(chamar('GET', '/fiscal/notas.csv' + PERIODO, undefined, admin));
  assert.equal(r.headers.get('content-disposition'), `attachment; filename="notas-${INI}-a-${FIM}.csv"`);
  assert.ok(r.body.startsWith('﻿'));
  const linhas = r.body.slice(1).split('\r\n');
  assert.equal(linhas.pop(), '');
  assert.equal(
    linhas[0],
    'Tipo;Situação;Número;Série;Chave;Data;Valor;Venda nº;Fornecedor;CNPJ fornecedor;Cancelada em;Justificativa;Mensagem;XML guardado'
  );
  assert.equal(linhas.length - 1, rel.vendas.length + rel.sem_nota.length + rel.entradas.length);
  assert.ok(linhas.slice(1).every((l) => l.split(';').length === 14));
  const a = linhas.find((l) => l.startsWith('NFC-e;Autorizada'));
  assert.match(a, /;2,79;/);
  assert.ok(a.endsWith(';Sim'));
  assert.ok(linhas.some((l) => l.startsWith('Venda sem nota;')));
  assert.ok(linhas.some((l) => l.startsWith('NF-e compra;') && l.endsWith(';Não')));
  // A chave sai como NFe<chave> para o Excel não arredondar o número; sem chave, a coluna fica vazia.
  const chA = rel.vendas.find((x) => x.venda_id === V.A.id).chave;
  assert.equal(a.split(';')[4], `NFe${chA}`);
  assert.equal(linhas.find((l) => l.startsWith('NF-e compra;') && l.includes(CH_COMPRA)).split(';')[4], `NFe${CH_COMPRA}`);
  assert.equal(linhas.find((l) => l.startsWith('Venda sem nota;')).split(';')[4], '');
});

test('zip', async () => {
  const rel = (await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body;
  const r = await ok(chamar('GET', '/fiscal/exportar.zip' + PERIODO, undefined, admin));
  assert.equal(r.headers.get('content-type'), 'application/zip');
  assert.equal(r.headers.get('content-disposition'), `attachment; filename="contador-${INI}-a-${FIM}.zip"`);
  const z = unzipSync(new Uint8Array(r.buf));
  const nomes = Object.keys(z);
  const chA = rel.vendas.find((x) => x.venda_id === V.A.id).chave;
  const [b1, b2] = rel.vendas.filter((x) => x.venda_id === V.B.id);
  assert.ok(nomes.includes(`notas-${INI}-a-${FIM}.csv`));
  assert.ok(nomes.includes('LEIA-ME.txt'));
  assert.ok(nomes.includes(`nfce/autorizadas/${chA}-nfce.xml`));
  assert.ok(nomes.includes(`nfce/autorizadas/${b2.chave}-nfce.xml`));
  assert.ok(nomes.includes(`nfce/canceladas/${b1.chave}-nfce.xml`));
  assert.ok(nomes.includes(`nfce/canceladas/${b1.chave}-cancelamento.xml`));
  assert.ok(nomes.includes(`nfe-compras/${CH_COMPRA}-nfe.xml`));
  assert.ok(!nomes.includes(`nfe-compras/${CH_COMPRA_SEM}-nfe.xml`));
  assert.match(strFromU8(z[`nfce/autorizadas/${chA}-nfce.xml`]), /<nfeProc>/);
  const chF = nfceDe(V.F.id)[0].chave;
  assert.ok(chF && !nomes.some((n) => n.includes(chF)), 'homologação fora do pacote');
  const leia = strFromU8(z['LEIA-ME.txt']);
  assert.match(leia, new RegExp(`venda ${V.D.id}\\b`, 'i'));
  assert.match(leia, new RegExp(CH_COMPRA_SEM));
  assert.ok(leia.includes(INI));
  assert.ok(leia.endsWith('\r\n'), 'LEIA-ME termina com quebra de linha');
  assert.ok(!leia.includes('Buscar XMLs que faltam'));
});

test('período vazio', async () => {
  const rel = (await ok(chamar('GET', '/fiscal/notas?ini=1999-01-01&fim=1999-01-31', undefined, admin))).body;
  assert.deepEqual([rel.vendas, rel.sem_nota, rel.entradas, rel.xml_faltando], [[], [], [], 0]);
  const r = await ok(chamar('GET', '/fiscal/exportar.zip?ini=1999-01-01&fim=1999-01-31', undefined, admin));
  const z = unzipSync(new Uint8Array(r.buf));
  assert.deepEqual(Object.keys(z).sort(), ['LEIA-ME.txt', 'notas-1999-01-01-a-1999-01-31.csv']);
  assert.equal(strFromU8(z['notas-1999-01-01-a-1999-01-31.csv']).split('\r\n').filter(Boolean).length, 1);
});

test('buscar via rota', async () => {
  const n = nfceDe(V.A.id)[0];
  db.prepare("DELETE FROM xml_fiscal WHERE tipo='nfce' AND ref_id=?").run(n.id);
  assert.equal((await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body.xml_faltando, 1);
  const r = (await ok(chamar('POST', '/fiscal/xml/buscar', { ini: INI, fim: FIM }, admin))).body;
  assert.equal(r.restantes, 0);
  assert.equal(r.baixados, 1);
  assert.equal((await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body.xml_faltando, 0);
  await erro(chamar('POST', '/fiscal/xml/buscar', { ini: '2026-02-01', fim: '2026-01-01' }, admin), 400, /Período inválido/);
});

test('buscar sem NFC-e configurada devolve 400', async () => {
  await ok(chamar('PUT', '/config', { nfce_habilitada: false }, admin));
  await erro(chamar('POST', '/fiscal/xml/buscar', { ini: INI, fim: FIM }, admin), 400);
});

// Insere uma tentativa de NFC-e direto no banco; devolve o id.
let seq = 0;
function tentativa(vendaId, status, extra = {}) {
  const r = db
    .prepare(`INSERT INTO nfce (venda_id, ref, ambiente, status, numero, serie, chave, criada_em) VALUES (?,?,?,?,?,?,?,?)`)
    .run(vendaId, `teste-extra-${++seq}`, 'producao', status, extra.numero ?? null, '1', extra.chave ?? null, extra.criada_em ?? `${dia(0)} 10:00:0${seq % 10}`);
  return Number(r.lastInsertRowid);
}
function limpar(vendaId) {
  db.prepare("DELETE FROM xml_fiscal WHERE tipo LIKE 'nfce%' AND ref_id IN (SELECT id FROM nfce WHERE venda_id = ?)").run(vendaId);
  db.prepare('DELETE FROM nfce WHERE venda_id = ?').run(vendaId);
}

test('tentativa superada não aparece como pendente nem como venda sem nota', async () => {
  const v = await vendaNova();
  try {
    tentativa(v.id, 'sem_resposta');
    tentativa(v.id, 'erro_autorizacao');
    const ok1 = tentativa(v.id, 'autorizado', { numero: '900', chave: '9'.repeat(44) });
    const rel = (await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body;
    const linhas = rel.vendas.filter((x) => x.venda_id === v.id);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0].situacao, 'Autorizada');
    assert.equal(linhas[0].nfce_id, ok1);
    assert.ok(!rel.sem_nota.some((x) => x.venda_id === v.id));
  } finally {
    limpar(v.id);
  }
});

test('nota denegada entra no relatório e no zip', async () => {
  const v = await vendaNova();
  const chave = '8'.repeat(44);
  try {
    const id = tentativa(v.id, 'denegado', { numero: '901', chave });
    db.prepare("INSERT INTO xml_fiscal (tipo, ref_id, chave, xml, criado_em) VALUES ('nfce', ?, ?, '<nfeProc>denegada</nfeProc>', ?)").run(id, chave, agoraTexto());
    const rel = (await ok(chamar('GET', '/fiscal/notas' + PERIODO, undefined, admin))).body;
    const linha = rel.vendas.find((x) => x.venda_id === v.id);
    assert.equal(linha.situacao, 'Denegada');
    assert.equal(linha.tem_xml, true);
    assert.deepEqual([rel.resumo.denegadas.qtd, rel.resumo.denegadas.valor], [1, 2.79]);
    const r = await ok(chamar('GET', '/fiscal/exportar.zip' + PERIODO, undefined, admin));
    const z = unzipSync(new Uint8Array(r.buf));
    assert.match(strFromU8(z[`nfce/denegadas/${chave}-nfce.xml`]), /denegada/);
  } finally {
    limpar(v.id);
  }
});
const agoraTexto = () => `${dia(0)} 12:00:00`;

test('limite de 366 dias', async () => {
  const ate = (n) => new Date(Date.UTC(2026, 0, 1) + (n - 1) * 86400000).toISOString().slice(0, 10);
  // 2026-01-01 + 365 dias = 2027-01-01: 366 dias contando os dois extremos.
  await ok(chamar('GET', `/fiscal/notas?ini=2026-01-01&fim=${ate(366)}`, undefined, admin));
  await erro(chamar('GET', `/fiscal/notas?ini=2026-01-01&fim=${ate(367)}`, undefined, admin), 400, /1 ano/);
});

test('csv: texto que parece fórmula ganha apóstrofo; números negativos não', async () => {
  const chave = '35261112345678000190550010000099031000099031';
  const nome = '=HYPERLINK("http://x";"clique")';
  await ok(chamar('POST', '/nfe/importar', notaCompra(chave, { fornecedor: { cnpj: '98.765.432/0001-10', nome } }), admin));
  const r = await ok(chamar('GET', '/fiscal/notas.csv' + PERIODO, undefined, admin));
  assert.ok(r.body.includes(`;"'=HYPERLINK(""http://x"";""clique"")";`), 'fórmula neutralizada');
  assert.ok(!r.body.includes(';=HYPERLINK'));
  const { csvFiscal } = await import('../src/relatorio-fiscal.js');
  const csv = csvFiscal({ vendas: [], sem_nota: [{ data: '2026-01-01', valor: -5, venda_id: 1 }], entradas: [] });
  assert.ok(csv.includes(';-5,00;'), 'valor negativo intacto');
});

test('zip: nome do arquivo seguro, sem pular XML e sem sobrescrever repetidos', async () => {
  const v = await vendaNova();
  const xmlNota = () => db.prepare("INSERT INTO xml_fiscal (tipo, ref_id, chave, xml, criado_em) VALUES ('nfce', ?, ?, ?, ?)");
  try {
    const ruim = tentativa(v.id, 'autorizado', { numero: '910', chave: '../x' });
    xmlNota().run(ruim, '../x', '<nfeProc>traversal</nfeProc>', agoraTexto());
    const v2 = await vendaNova();
    const dupA = tentativa(v2.id, 'autorizado', { numero: '911', chave: '7'.repeat(44) });
    xmlNota().run(dupA, '7'.repeat(44), '<nfeProc>dupA</nfeProc>', agoraTexto());
    const v3 = await vendaNova();
    const dupB = tentativa(v3.id, 'autorizado', { numero: '912', chave: '7'.repeat(44) });
    xmlNota().run(dupB, '7'.repeat(44), '<nfeProc>dupB</nfeProc>', agoraTexto());
    try {
      const r = await ok(chamar('GET', '/fiscal/exportar.zip' + PERIODO, undefined, admin));
      const z = unzipSync(new Uint8Array(r.buf));
      const nomes = Object.keys(z);
      assert.ok(nomes.every((n) => !n.includes('..') && !n.startsWith('/')), nomes.join(','));
      assert.match(strFromU8(z[`nfce/autorizadas/nfce-${ruim}.xml`]), /traversal/);
      assert.match(strFromU8(z[`nfce/autorizadas/${'7'.repeat(44)}-nfce.xml`]), /dupA/);
      assert.match(strFromU8(z[`nfce/autorizadas/${'7'.repeat(44)}-nfce-${dupB}.xml`]), /dupB/);
    } finally {
      limpar(v2.id);
      limpar(v3.id);
    }
  } finally {
    limpar(v.id);
  }
});
