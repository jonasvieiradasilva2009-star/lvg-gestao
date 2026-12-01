// Testes da NFC-e com um servidor que imita a API da Focus NFe (nenhuma nota real é emitida).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { iniciarFocus } from './focus-simulada.js';

const { url: focusUrl, simul, TOKEN, fechar: fecharFocus } = await iniciarFocus();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-nfce-'));
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '1';
process.env.FOCUS_URL_HOMOLOGACAO = focusUrl;
process.env.FOCUS_URL_PRODUCAO = focusUrl;
process.env.FOCUS_TIMEOUT_MS = '3000';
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
  return { status: res.status, body: tipo.includes('json') ? await res.json() : await res.text() };
}
const ok = async (p) => {
  const r = await p;
  assert.ok([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const erro = async (p, status, trecho) => {
  const r = await p;
  assert.equal(r.status, status, JSON.stringify(r.body));
  if (trecho) assert.match(r.body.erro, trecho);
  return r.body;
};
const login = async (l, s) => (await ok(chamar('POST', '/auth/login', { login: l, senha: s }))).token;
const prod = (cod) => db.prepare('SELECT * FROM produtos WHERE codigo=?').get(cod);
const vender = (corpo, token = admin) => ok(chamar('POST', '/vendas', corpo, token));

test('configuração da NFC-e: token não vaza e validações', async () => {
  admin = await login('admin', 'admin123');
  await ok(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'Admin-2026!' }, admin));
  const r = await erro(chamar('POST', '/vendas/1/nfce', {}, admin), 404);
  await erro(chamar('PUT', '/config', { nfce_ambiente: 'teste' }, admin), 400, /Ambiente/);
  await erro(chamar('PUT', '/config', { nfce_cfop_padrao: '6102' }, admin), 400, /CFOP/);
  await erro(chamar('PUT', '/config', { nfce_csosn_padrao: '00' }, admin), 400, /CSOSN/);
  const cfg = await ok(chamar('PUT', '/config', { empresa_cnpj: '12.345.678/0001-90', nfce_habilitada: true, nfce_ambiente: 'homologacao', nfce_token_homologacao: TOKEN }, admin));
  assert.equal(cfg.nfce_token_homologacao, undefined);
  assert.equal(cfg.nfce_token_homologacao_definido, true);
  assert.equal(cfg.nfce_token_producao_definido, false);
  // Campo vazio mantém o token.
  await ok(chamar('PUT', '/config', { nfce_token_homologacao: '' }, admin));
  assert.equal(db.prepare("SELECT valor FROM config WHERE chave='nfce_token_homologacao'").get().valor, TOKEN);
  // Dados fiscais do produto.
  const r1 = prod('0001');
  await erro(chamar('PUT', `/produtos/${r1.id}`, { ...r1, csosn: '999' }, admin), 400, /CSOSN/);
  await erro(chamar('PUT', `/produtos/${r1.id}`, { ...r1, cfop: '6102' }, admin), 400, /CFOP/);
  const p = await ok(chamar('PUT', `/produtos/${r1.id}`, { ...r1, ncm: '2202.10.00', csosn: '500', origem: '0' }, admin));
  assert.deepEqual([p.ncm, p.csosn, p.cfop], ['22021000', '500', null]);
  void r;
});

test('emissão: falta de NCM, montagem da nota, troco, PIX, CPF, rateio do desconto e DANFE', async () => {
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 100 }, admin));
  const refri = prod('0001'); // 9,99 - CSOSN 500, NCM ok
  const banana = prod('0011'); // 6,99/KG - sem NCM, sem EAN
  const venda = await vender({
    cliente_id: null,
    desconto: 2,
    acrescimo: 0.5,
    itens: [
      { produto_id: refri.id, quantidade: 3, desconto: 1 },
      { produto_id: banana.id, quantidade: 1.5 },
    ],
    pagamentos: [
      { forma: 'PIX', valor: 10 },
      { forma: 'DINHEIRO', valor: 50 },
    ],
  });
  // 29,97 - 1 + 10,49 = 39,46 - 2 + 0,5 = 37,96 ; troco 22,04
  assert.equal(venda.total, 37.96);

  const semNcm = await erro(chamar('POST', `/vendas/${venda.id}/nfce`, {}, admin), 400, /NCM.*0011/);
  assert.deepEqual(semNcm.produtos_sem_ncm, [banana.id]);
  db.prepare("UPDATE produtos SET ncm='08039000' WHERE id=?").run(banana.id);

  const n = await ok(chamar('POST', `/vendas/${venda.id}/nfce`, { cpf_cnpj: '123.456.789-09' }, admin));
  assert.equal(n.status, 'autorizado');
  assert.equal(n.numero, '101');
  assert.equal(n.chave.length, 44);
  const nota = simul.ultimo;
  assert.equal(nota.cnpj_emitente, '12345678000190');
  assert.match(nota.data_emissao, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  assert.equal(nota.cpf_destinatario, '12345678909');
  assert.match(nota.items[0].descricao, /HOMOLOGACAO/);
  assert.deepEqual([nota.items[0].icms_situacao_tributaria, nota.items[0].cfop], ['500', '5405']);
  assert.deepEqual([nota.items[1].icms_situacao_tributaria, nota.items[1].cfop, nota.items[1].codigo_barras_comercial], ['102', '5102', 'SEM GTIN']);
  assert.equal(nota.items[0].codigo_barras_comercial, refri.codigo_barras);
  assert.deepEqual(
    nota.formas_pagamento.map((p) => [p.forma_pagamento, p.valor_pagamento]),
    [
      ['17', 10],
      ['01', 27.96],
    ]
  );
  const desc = nota.items.reduce((s, i) => s + (i.valor_desconto || 0), 0);
  assert.equal(Math.round(desc * 100) / 100, 3);

  // A venda mostra a nota; não emite duas vezes.
  const v = await ok(chamar('GET', `/vendas/${venda.id}`, undefined, admin));
  assert.equal(v.nfce.status, 'autorizado');
  await erro(chamar('POST', `/vendas/${venda.id}/nfce`, {}, admin), 400, /já tem NFC-e autorizada/);
  const lista = await ok(chamar('GET', '/vendas?nfce=autorizado', undefined, admin));
  assert.deepEqual(lista.map((x) => [x.id, x.nfce_numero]), [[venda.id, '101']]);

  // DANFE: proxy com <base> apontando para a Focus.
  const danfe = await chamar('GET', `/vendas/${venda.id}/nfce/danfe`, undefined, admin);
  assert.equal(danfe.status, 200);
  assert.match(danfe.body, /<base href="http:\/\/127\.0\.0\.1:\d+\/">/);
  assert.match(danfe.body, /DANFE NFC-e/);

  // Cancelar: venda com NFC-e autorizada não cancela; NFC-e cancela com justificativa.
  await erro(chamar('POST', `/vendas/${venda.id}/cancelar`, { motivo: 'teste' }, admin), 400, /Cancele a NFC-e primeiro/);
  await erro(chamar('POST', `/vendas/${venda.id}/nfce/cancelar`, { justificativa: 'curta' }, admin), 400, /15 e 255/);
  const c = await ok(chamar('POST', `/vendas/${venda.id}/nfce/cancelar`, { justificativa: 'Cliente desistiu da compra no caixa' }, admin));
  assert.equal(c.status, 'cancelado');
  await ok(chamar('POST', `/vendas/${venda.id}/cancelar`, { motivo: 'Cliente desistiu' }, admin));
});

test('rejeição da SEFAZ, erro de validação, queda de conexão e consulta', async () => {
  const sab = prod('0010');
  db.prepare("UPDATE produtos SET ncm='99999999' WHERE id=?").run(sab.id);
  const v = await vender({ itens: [{ produto_id: sab.id, quantidade: 2 }], pagamentos: [{ forma: 'DEBITO', valor: 5.58 }] });
  const rej = await ok(chamar('POST', `/vendas/${v.id}/nfce`, {}, admin));
  assert.equal(rej.status, 'erro_autorizacao');
  assert.match(rej.mensagem, /NCM inexistente/);
  const semNota = await ok(chamar('GET', '/vendas?nfce=sem', undefined, admin));
  assert.ok(semNota.some((x) => x.id === v.id && x.nfce_status === 'erro_autorizacao'));

  // Corrigido o NCM, emite de novo (nova referência).
  db.prepare("UPDATE produtos SET ncm='34011190' WHERE id=?").run(sab.id);
  simul.cair = true;
  await erro(chamar('POST', `/vendas/${v.id}/nfce`, {}, admin), 502, /Consultar/);
  simul.cair = false;
  const pend = await ok(chamar('GET', `/vendas/${v.id}`, undefined, admin));
  assert.equal(pend.nfce.status, 'sem_resposta');
  await erro(chamar('POST', `/vendas/${v.id}/nfce`, {}, admin), 400, /Consultar/);
  const cons = await ok(chamar('POST', `/vendas/${v.id}/nfce/consultar`, {}, admin));
  assert.equal(cons.status, 'autorizado', 'a nota tinha sido autorizada apesar da queda');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM nfce WHERE venda_id=?').get(v.id).n, 2);

  // Token errado: erro claro, nada enviado à SEFAZ.
  await ok(chamar('PUT', '/config', { nfce_token_homologacao: 'errado' }, admin));
  const v2 = await vender({ itens: [{ produto_id: sab.id, quantidade: 1 }], pagamentos: [{ forma: 'DINHEIRO', valor: 10 }] });
  const e = await ok(chamar('POST', `/vendas/${v2.id}/nfce`, {}, admin));
  assert.equal(e.status, 'erro');
  assert.match(e.mensagem, /Token/);
  await ok(chamar('PUT', '/config', { nfce_token_homologacao: TOKEN }, admin));
  const ok2 = await ok(chamar('POST', `/vendas/${v2.id}/nfce`, {}, admin));
  assert.equal(ok2.status, 'autorizado');
  assert.deepEqual(simul.ultimo.formas_pagamento, [{ forma_pagamento: '01', valor_pagamento: 2.79 }]);

  // Desligada: não emite.
  await ok(chamar('PUT', '/config', { nfce_habilitada: false }, admin));
  const v3 = await vender({ itens: [{ produto_id: sab.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 2.79 }] });
  await erro(chamar('POST', `/vendas/${v3.id}/nfce`, {}, admin), 400, /desligada/);
  await ok(chamar('PUT', '/config', { nfce_habilitada: true }, admin));
});

test('operador de caixa emite NFC-e das próprias vendas, não das de outros', async () => {
  await ok(chamar('POST', '/usuarios', { nome: 'Op', login: 'opn', senha: 'opn12345', perfil: 'caixa' }, admin));
  const op = await login('opn', 'opn12345');
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 0 }, op));
  const sab = prod('0010');
  const v = await vender({ itens: [{ produto_id: sab.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 2.79 }] }, op);
  const n = await ok(chamar('POST', `/vendas/${v.id}/nfce`, { cpf_cnpj: '' }, op));
  assert.equal(n.status, 'autorizado');
  const outra = db.prepare('SELECT id FROM vendas WHERE usuario_id <> ? ORDER BY id DESC LIMIT 1').get(v.usuario_id);
  await erro(chamar('POST', `/vendas/${outra.id}/nfce`, {}, op), 403, /próprias vendas/);
  // Cancelar NFC-e exige permissão (liberável pelo gerente).
  const r = await erro(chamar('POST', `/vendas/${v.id}/nfce/cancelar`, { justificativa: 'Erro de digitação no caixa' }, op), 403);
  assert.equal(r.liberavel, true);
});
