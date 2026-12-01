// Testes de integração da API. Usam um banco temporário com os dados de demonstração.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-test-'));
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = '1';
const { app } = await import('../src/server.js');
const { db } = await import('../src/db.js');

let srv;
let base;
before(async () => {
  srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => {
  srv.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function chamar(metodo, rota, corpo, token, extras = {}) {
  const res = await fetch(base + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extras },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const tipo = res.headers.get('content-type') || '';
  return { status: res.status, body: tipo.includes('json') ? await res.json() : await res.arrayBuffer() };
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
async function login(l, s) {
  return (await ok(chamar('POST', '/auth/login', { login: l, senha: s }))).token;
}
const produtoPorCodigo = (cod) => db.prepare('SELECT * FROM produtos WHERE codigo=?').get(cod);

let admin;

test('login, rotas protegidas e limite de tentativas', async () => {
  await erro(chamar('GET', '/produtos'), 401);
  await erro(chamar('GET', '/produtos', undefined, 'token-invalido'), 401);
  await erro(chamar('POST', '/auth/login', { login: 'admin', senha: 'errada' }), 401);
  const r = await ok(chamar('POST', '/auth/login', { login: 'admin', senha: 'admin123' }));
  assert.equal(r.usuario.perfil, 'admin');
  assert.ok(r.permissoes.includes('config'));
  admin = r.token;
  const me = await ok(chamar('GET', '/auth/me', undefined, admin));
  assert.equal(me.usuario.login, 'admin');

  // Senha padrão: só deixa trocar a senha antes de usar o sistema.
  assert.equal(r.usuario.trocar_senha, true);
  const bloq = await erro(chamar('GET', '/produtos', undefined, admin), 403, /Troque a senha/);
  assert.equal(bloq.trocar_senha, true);
  await ok(chamar('GET', '/config', undefined, admin));
  await erro(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'curta' }, admin), 400, /8 caracteres/);
  await erro(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'admin123' }, admin), 400);
  await ok(chamar('POST', '/auth/senha', { atual: 'admin123', nova: 'Admin-2026!' }, admin));
  assert.equal((await ok(chamar('GET', '/auth/me', undefined, admin))).usuario.trocar_senha, false);
  await ok(chamar('GET', '/produtos', undefined, admin));
  await erro(chamar('POST', '/auth/login', { login: 'admin', senha: 'admin123' }), 401);

  // Rota de saúde pública e cabeçalhos de segurança; HSTS só quando chega por HTTPS (proxy).
  const saude = await fetch(base + '/saude');
  assert.equal((await saude.json()).ok, true);
  assert.match(saude.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(saude.headers.get('strict-transport-security'), null);
  const viaHttps = await fetch(base + '/saude', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(viaHttps.headers.get('strict-transport-security'), 'max-age=31536000');

  for (let i = 0; i < 5; i++) await chamar('POST', '/auth/login', { login: 'naoexiste', senha: 'x' });
  await erro(chamar('POST', '/auth/login', { login: 'naoexiste', senha: 'x' }), 429);

  const backup = await chamar('GET', '/backup', undefined, admin);
  assert.equal(backup.status, 200);
  assert.ok(backup.body.byteLength > 1000);
});

test('venda com troco, sangria, suprimento, cancelamento e fechamento com diferença', async () => {
  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: 1, quantidade: 1 }], pagamentos: [{ forma: 'DINHEIRO', valor: 100 }] }, admin), 400, /Abra o caixa/);
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 100 }, admin));
  await erro(chamar('POST', '/caixa/abrir', { valor_inicial: 50 }, admin), 400, /já tem um caixa/);

  const refri = produtoPorCodigo('0001'); // 9,99
  const banana = produtoPorCodigo('0011'); // 6,99/KG
  const venda = await ok(
    chamar(
      'POST',
      '/vendas',
      {
        itens: [
          { produto_id: refri.id, quantidade: 2, preco_unit: 0.01 }, // preço do cliente é ignorado
          { produto_id: banana.id, quantidade: 1.5 },
          { produto_id: refri.id, quantidade: 1 },
        ],
        pagamentos: [{ forma: 'DINHEIRO', valor: 50 }],
      },
      admin
    )
  );
  // 3 x 9,99 = 29,97 + 1,5 x 6,99 = 10,485 -> 10,49 ; total 40,46
  assert.equal(venda.total, 40.46);
  assert.equal(venda.troco, 9.54);
  assert.equal(produtoPorCodigo('0001').estoque, refri.estoque - 3);
  assert.equal(produtoPorCodigo('0011').estoque, banana.estoque - 1.5);

  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: refri.id, quantidade: 1.5 }], pagamentos: [{ forma: 'DINHEIRO', valor: 50 }] }, admin), 400, /inteira/);
  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: refri.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 20 }] }, admin), 400, /troco/);
  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: refri.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 5 }] }, admin), 400, /insuficiente/);
  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: refri.id, quantidade: 9999 }], pagamentos: [{ forma: 'PIX', valor: 99999 }] }, admin), 400, /Estoque insuficiente/);

  // Pagamento misto: 9,99 = 5 PIX + 10 dinheiro -> troco 5,01
  const v2 = await ok(chamar('POST', '/vendas', { itens: [{ produto_id: refri.id, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 5 }, { forma: 'DINHEIRO', valor: 10 }] }, admin));
  assert.equal(v2.troco, 5.01);

  await ok(chamar('POST', '/caixa/movimento', { tipo: 'SUPRIMENTO', valor: 20, motivo: 'Troco extra' }, admin));
  await erro(chamar('POST', '/caixa/movimento', { tipo: 'SANGRIA', valor: 10000 }, admin), 400, /Sangria maior/);
  await ok(chamar('POST', '/caixa/movimento', { tipo: 'SANGRIA', valor: 30, motivo: 'Depósito' }, admin));

  // Cancela a primeira venda: estoque volta.
  await erro(chamar('POST', `/vendas/${venda.id}/cancelar`, {}, admin), 400, /Motivo/);
  const canc = await ok(chamar('POST', `/vendas/${venda.id}/cancelar`, { motivo: 'Cliente desistiu' }, admin));
  assert.equal(canc.status, 'CANCELADA');
  assert.equal(produtoPorCodigo('0001').estoque, refri.estoque - 1);
  assert.equal(produtoPorCodigo('0011').estoque, banana.estoque);
  await erro(chamar('POST', `/vendas/${venda.id}/cancelar`, { motivo: 'de novo' }, admin), 400, /já está cancelada/);

  const atual = await ok(chamar('GET', '/caixa/atual', undefined, admin));
  // 100 inicial + 10 dinheiro - 5,01 troco + 20 suprimento - 30 sangria = 94,99
  assert.equal(atual.resumo.dinheiro_esperado, 94.99);
  assert.equal(atual.resumo.vendas_qtd, 1);
  assert.equal(atual.resumo.canceladas_qtd, 1);

  const fech = await ok(chamar('POST', '/caixa/fechar', { valor_informado: 90 }, admin));
  assert.equal(fech.status, 'FECHADO');
  assert.equal(fech.valor_esperado, 94.99);
  assert.equal(fech.diferenca, -4.99);
  assert.equal((await ok(chamar('GET', '/caixa/atual', undefined, admin))), null);
});

test('crediário: limite, parcelas e bloqueio de cancelamento com parcela recebida', async () => {
  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 0 }, admin));
  const cli = await ok(chamar('POST', '/clientes', { nome: 'Cliente Crediário', limite_credito: 100 }, admin));
  const arroz = produtoPorCodigo('0004'); // 27,90

  await erro(chamar('POST', '/vendas', { itens: [{ produto_id: arroz.id, quantidade: 1 }], pagamentos: [{ forma: 'CREDIARIO', valor: 27.9 }] }, admin), 400, /exige um cliente/);
  await erro(
    chamar('POST', '/vendas', { cliente_id: cli.id, itens: [{ produto_id: arroz.id, quantidade: 4 }], pagamentos: [{ forma: 'CREDIARIO', valor: 111.6, parcelas: 2 }] }, admin),
    400,
    /Limite de crédito/
  );

  const v = await ok(
    chamar('POST', '/vendas', { cliente_id: cli.id, itens: [{ produto_id: arroz.id, quantidade: 1 }, { produto_id: produtoPorCodigo('0005').id, quantidade: 1 }], pagamentos: [{ forma: 'CREDIARIO', valor: 36.39, parcelas: 3 }] }, admin)
  );
  assert.equal(v.total, 36.39);
  assert.equal(v.parcelas.length, 3);
  assert.deepEqual(v.parcelas.map((p) => p.valor), [12.13, 12.13, 12.13]);
  const c = await ok(chamar('GET', `/clientes/${cli.id}`, undefined, admin));
  assert.equal(c.saldo_devedor, 36.39);

  // Arredondamento: 10,00 em 3 = 3,33 + 3,33 + 3,34
  const v2 = await ok(
    chamar('POST', '/vendas', { cliente_id: cli.id, itens: [{ produto_id: arroz.id, quantidade: 1 }], desconto: 17.9, pagamentos: [{ forma: 'CREDIARIO', valor: 10, parcelas: 3 }] }, admin)
  );
  assert.deepEqual(v2.parcelas.map((p) => p.valor), [3.33, 3.33, 3.34]);

  // Recebe uma parcela -> cancelamento bloqueado; estorna -> cancela e as parcelas em aberto são canceladas.
  const p1 = v.parcelas[0].id;
  await ok(chamar('POST', `/contas/${p1}/baixar`, { valor_pago: 12.13, forma_pagamento: 'PIX' }, admin));
  await erro(chamar('POST', `/vendas/${v.id}/cancelar`, { motivo: 'teste' }, admin), 400, /Estorne/);
  await ok(chamar('POST', `/contas/${p1}/estornar`, {}, admin));
  await ok(chamar('POST', `/vendas/${v.id}/cancelar`, { motivo: 'teste' }, admin));
  const parcelas = db.prepare('SELECT status FROM contas WHERE venda_id=?').all(v.id);
  assert.ok(parcelas.every((p) => p.status === 'CANCELADA'));
  assert.equal((await ok(chamar('GET', `/clientes/${cli.id}`, undefined, admin))).saldo_devedor, 10);
  await ok(chamar('POST', '/caixa/fechar', { valor_informado: 0 }, admin));
});

test('permissões do operador de caixa, permissões extras e liberação pelo gerente', async () => {
  await ok(chamar('POST', '/usuarios', { nome: 'Operador', login: 'op1', senha: 'op12345', perfil: 'caixa' }, admin));
  await erro(chamar('POST', '/usuarios', { nome: 'Dup', login: 'op1', senha: 'op12345', perfil: 'caixa' }, admin), 400, /login/);
  await ok(chamar('POST', '/usuarios', { nome: 'Supervisora', login: 'sup1', senha: 'sup12345', perfil: 'gerente' }, admin));
  const op = await login('op1', 'op12345');
  const opId = db.prepare("SELECT id FROM usuarios WHERE login='op1'").get().id;

  // Por padrão o caixa só tem PDV e Caixa.
  const me = await ok(chamar('GET', '/auth/me', undefined, op));
  assert.deepEqual(me.permissoes.sort(), ['caixa', 'pdv']);
  for (const rota of ['/dashboard', '/vendas', '/produtos', '/usuarios', '/contas', '/relatorios/vendas', '/estoque/movimentos', '/fornecedores', '/backup']) {
    const r = await erro(chamar('GET', rota, undefined, op), 403);
    assert.equal(r.liberavel, !['/usuarios', '/backup'].includes(rota), rota);
  }
  await erro(chamar('PUT', '/config', { desconto_max_caixa: 50 }, op), 403);
  await erro(chamar('POST', '/produtos', { nome: 'X', preco_venda: 1 }, op), 403);
  // O PDV continua buscando produtos e clientes e faz cadastro rápido de cliente.
  await ok(chamar('GET', '/produtos/busca?termo=cafe', undefined, op));
  await ok(chamar('GET', '/clientes?q=maria', undefined, op));
  await ok(chamar('POST', '/clientes', { nome: 'Cliente do caixa' }, op));
  await erro(chamar('PUT', '/clientes/1', { nome: 'Alterado' }, op), 403);

  await ok(chamar('POST', '/caixa/abrir', { valor_inicial: 50 }, op));
  const cafe = produtoPorCodigo('0007'); // 21,90
  const vendaAcima = { itens: [{ produto_id: cafe.id, quantidade: 1, desconto: 1.2 }], desconto: 1, pagamentos: [{ forma: 'PIX', valor: 19.7 }] };
  // 10% de 21,90 = 2,19 -> 2,20 passa do limite e pede liberação.
  const neg = await erro(chamar('POST', '/vendas', vendaAcima, op), 403, /acima do permitido/);
  assert.equal(neg.permissao, 'desconto.acima_limite');
  assert.equal(neg.liberavel, true);
  const v = await ok(chamar('POST', '/vendas', { itens: [{ produto_id: cafe.id, quantidade: 1, desconto: 1.19 }], desconto: 1, pagamentos: [{ forma: 'PIX', valor: 19.71 }] }, op));
  assert.equal(v.total, 19.71);

  // Liberação: senha errada, o próprio usuário e permissão de admin são recusados; o gerente libera uma única vez.
  await erro(chamar('POST', '/auth/liberar', { login: 'sup1', senha: 'errada', permissao: 'desconto.acima_limite' }, op), 400, /inválidos/);
  await erro(chamar('POST', '/auth/liberar', { login: 'op1', senha: 'op12345', permissao: 'desconto.acima_limite' }, op), 400, /outro usuário/);
  await erro(chamar('POST', '/auth/liberar', { login: 'sup1', senha: 'sup12345', permissao: 'usuarios' }, op), 400, /não pode ser liberada/);
  const lib = await ok(chamar('POST', '/auth/liberar', { login: 'sup1', senha: 'sup12345', permissao: 'desconto.acima_limite' }, op));
  assert.equal(lib.supervisor, 'Supervisora');
  const comLib = { 'X-Liberacao': lib.token };
  // O token de liberação não serve como login.
  await erro(chamar('GET', '/caixa/atual', undefined, lib.token), 401);
  // Uma venda que falha por outro motivo não gasta a liberação.
  await erro(chamar('POST', '/vendas', { ...vendaAcima, pagamentos: [{ forma: 'PIX', valor: 1 }] }, op, comLib), 400, /insuficiente/);
  const vLib = await ok(chamar('POST', '/vendas', vendaAcima, op, comLib));
  assert.equal(vLib.total, 19.7);
  await erro(chamar('POST', '/vendas', vendaAcima, op, comLib), 403, /acima do permitido/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM liberacoes WHERE usuario_id=?').get(opId).n, 1);

  // Cancelar venda com liberação.
  await erro(chamar('POST', `/vendas/${v.id}/cancelar`, { motivo: 'x' }, op), 403);
  const libC = await ok(chamar('POST', '/auth/liberar', { login: 'sup1', senha: 'sup12345', permissao: 'vendas.cancelar' }, op));
  await ok(chamar('POST', `/vendas/${v.id}/cancelar`, { motivo: 'Erro de digitação' }, op, { 'X-Liberacao': libC.token }));
  // Liberação de módulo (leitura) vale por alguns minutos, várias vezes.
  const libV = await ok(chamar('POST', '/auth/liberar', { login: 'sup1', senha: 'sup12345', permissao: 'vendas' }, op));
  for (let i = 0; i < 3; i++) await ok(chamar('GET', '/vendas', undefined, op, { 'X-Liberacao': libV.token }));
  // A liberação dada a um usuário não vale para outro.
  const sup = await login('sup1', 'sup12345');
  await ok(chamar('PUT', '/usuarios/' + opId, { permissoes_extras: [] }, admin));
  const gerenteVe = await chamar('GET', '/usuarios', undefined, sup, { 'X-Liberacao': libV.token });
  assert.equal(gerenteVe.status, 403);
  const hist = await ok(chamar('GET', '/liberacoes', undefined, admin));
  assert.ok(hist.length >= 3 && hist[0].supervisor === 'Supervisora');

  // Permissões extras dadas pelo admin.
  await erro(chamar('PUT', `/usuarios/${opId}`, { permissoes_extras: ['usuarios'] }, admin), 400, /desconhecida/);
  await ok(chamar('PUT', `/usuarios/${opId}`, { permissoes_extras: ['vendas', 'dashboard', 'estoque'] }, admin));
  const me2 = await ok(chamar('GET', '/auth/me', undefined, op));
  for (const p of ['vendas', 'dashboard', 'estoque', 'produtos', 'fornecedores']) assert.ok(me2.permissoes.includes(p), p);
  const lista = await ok(chamar('GET', '/vendas', undefined, op));
  assert.ok(lista.length >= 1 && lista.every((x) => x.usuario_id === opId), 'o caixa vê só as próprias vendas');
  const outra = db.prepare('SELECT id FROM vendas WHERE usuario_id <> ? LIMIT 1').get(opId);
  await erro(chamar('GET', `/vendas/${outra.id}`, undefined, op), 403);
  const dash = await ok(chamar('GET', '/dashboard', undefined, op));
  assert.equal(dash.gerencial, false);
  assert.equal(dash.lucro_mes, undefined);
  assert.equal(dash.financeiro, undefined);
  await ok(chamar('GET', '/fornecedores', undefined, op));
  await erro(chamar('POST', '/produtos', { nome: 'X', preco_venda: 1 }, op), 403);

  // Admin não pode excluir a si mesmo nem perder o próprio acesso; usuário inativado perde o acesso.
  const meId = (await ok(chamar('GET', '/auth/me', undefined, admin))).usuario.id;
  await erro(chamar('DELETE', `/usuarios/${meId}`, undefined, admin), 400, /si mesmo/);
  await erro(chamar('PUT', `/usuarios/${meId}`, { perfil: 'gerente' }, admin), 400, /administrador/);
  await ok(chamar('POST', '/caixa/fechar', { valor_informado: 50 }, op));
  const del = await ok(chamar('DELETE', `/usuarios/${opId}`, undefined, admin));
  assert.equal(del.inativado, true);
  await erro(chamar('GET', '/caixa/atual', undefined, op), 401);
});

test('estoque, financeiro com parcelamento e todos os relatórios', async () => {
  const sabao = produtoPorCodigo('0009');
  const forn = db.prepare('SELECT id FROM fornecedores LIMIT 1').get().id;
  const ent = await ok(
    chamar('POST', '/estoque/movimento', { produto_id: sabao.id, tipo: 'ENTRADA', quantidade: 10, custo_unit: 10.5, fornecedor_id: forn, atualizar_custo: true, gerar_conta: true }, admin)
  );
  assert.equal(ent.saldo, sabao.estoque + 10);
  assert.ok(ent.conta_id);
  assert.equal(produtoPorCodigo('0009').preco_custo, 10.5);
  const conta = db.prepare('SELECT * FROM contas WHERE id=?').get(ent.conta_id);
  assert.equal(conta.valor, 105);
  assert.equal(conta.tipo, 'PAGAR');

  await erro(chamar('POST', '/estoque/movimento', { produto_id: sabao.id, tipo: 'SAIDA', quantidade: 9999, motivo: 'perda' }, admin), 400, /insuficiente/);
  await ok(chamar('POST', '/estoque/movimento', { produto_id: sabao.id, tipo: 'SAIDA', quantidade: 1, motivo: 'Avaria' }, admin));
  const aj = await ok(chamar('POST', '/estoque/movimento', { produto_id: sabao.id, tipo: 'AJUSTE', quantidade: 7, motivo: 'Inventário' }, admin));
  assert.equal(aj.saldo, 7);
  const movs = await ok(chamar('GET', `/estoque/movimentos?produto_id=${sabao.id}`, undefined, admin));
  assert.deepEqual(movs.slice(0, 3).map((m) => m.tipo), ['AJUSTE', 'SAIDA', 'ENTRADA']);

  // Produto: código automático, estoque inicial e inativação ao excluir com vendas.
  const novo = await ok(chamar('POST', '/produtos', { nome: 'Produto Novo Ação', preco_custo: 2, preco_venda: 5, unidade: 'UN', estoque_inicial: 3 }, admin));
  assert.match(novo.codigo, /^\d+$/);
  assert.equal(novo.estoque, 3);
  const busca = await ok(chamar('GET', '/produtos/busca?termo=acao', undefined, admin));
  assert.ok(busca.some((p) => p.id === novo.id));
  assert.equal((await ok(chamar('DELETE', `/produtos/${novo.id}`, undefined, admin))).excluido, true);
  assert.equal((await ok(chamar('DELETE', `/produtos/${produtoPorCodigo('0007').id}`, undefined, admin))).inativado, true);
  await ok(chamar('PUT', `/produtos/${produtoPorCodigo('0007').id}`, { ...produtoPorCodigo('0007'), ativo: true }, admin));

  // Financeiro: parcelamento com arredondamento na última.
  const { ids } = await ok(chamar('POST', '/contas', { tipo: 'PAGAR', descricao: 'Aluguel', valor: 100, vencimento: '2026-01-31', parcelas: 3 }, admin));
  const parc = ids.map((id) => db.prepare('SELECT valor, vencimento FROM contas WHERE id=?').get(id));
  assert.deepEqual(parc.map((p) => p.valor), [33.33, 33.33, 33.34]);
  assert.deepEqual(parc.map((p) => p.vencimento), ['2026-01-31', '2026-02-28', '2026-03-31']);
  const baixa = await ok(chamar('POST', `/contas/${ids[0]}/baixar`, { valor_pago: 35, data_pagamento: '2026-01-31', forma_pagamento: 'PIX' }, admin));
  assert.equal(baixa.status, 'PAGA');
  await erro(chamar('PUT', `/contas/${ids[0]}`, { descricao: 'x', valor: 1, vencimento: '2026-01-01' }, admin), 400, /em aberto/);
  await ok(chamar('POST', `/contas/${ids[2]}/cancelar`, {}, admin));
  const vencidas = await ok(chamar('GET', '/contas?tipo=PAGAR&status=VENCIDA', undefined, admin));
  assert.ok(vencidas.some((c) => c.id === ids[1]));
  const resumo = await ok(chamar('GET', '/contas/resumo', undefined, admin));
  assert.ok(resumo.pagar.vencido.total >= 33.33);

  // Relatórios.
  const ini = '2026-01-01';
  const fim = '2099-12-31';
  const rv = await ok(chamar('GET', `/relatorios/vendas?ini=${ini}&fim=${fim}&agrupar=mes`, undefined, admin));
  assert.ok(rv.totais.qtd >= 3);
  assert.ok(rv.canceladas.qtd >= 2);
  assert.equal(rv.totais.lucro, Math.round((rv.totais.faturamento - rv.totais.custo) * 100) / 100);
  for (const r of ['produtos', 'categorias', 'pagamentos', 'operadores']) {
    const out = await ok(chamar('GET', `/relatorios/${r}?ini=${ini}&fim=${fim}`, undefined, admin));
    assert.ok(Array.isArray(out.linhas) && out.linhas.length > 0, r);
  }
  const pg = await ok(chamar('GET', `/relatorios/pagamentos?ini=${ini}&fim=${fim}`, undefined, admin));
  const somaPg = Math.round(pg.linhas.reduce((s, l) => s + l.total, 0) * 100) / 100;
  assert.equal(somaPg, rv.totais.faturamento);
  const est = await ok(chamar('GET', '/relatorios/estoque', undefined, admin));
  assert.ok(est.totais.valor_venda > est.totais.valor_custo);
  const fluxo = await ok(chamar('GET', `/relatorios/fluxo?ini=${ini}&fim=${fim}`, undefined, admin));
  assert.equal(fluxo.totais.saidas, 35);
  assert.equal(fluxo.linhas.at(-1).acumulado, fluxo.totais.saldo);
  const dash = await ok(chamar('GET', '/dashboard', undefined, admin));
  assert.equal(dash.gerencial, true);
  assert.equal(dash.grafico.length, 30);
  assert.ok(dash.financeiro.pagar);
});

test('importação de produtos por planilha: simulação, criação, atualização e erros', async () => {
  const antes = db.prepare('SELECT COUNT(*) n FROM produtos').get().n;
  const refri = produtoPorCodigo('0001');
  const planilha = [
    { linha: 2, codigo: '', codigo_barras: '7890000000017', nome: 'Biscoito Recheado', categoria: 'Biscoitos', unidade: 'und', preco_custo: 2.1, preco_venda: 3.99, estoque: 24, estoque_minimo: 6 },
    { linha: 3, codigo: '0001', preco_venda: 10.49, estoque: 100 }, // atualiza só preço e estoque
    { linha: 4, codigo_barras: '7894900530001', categoria: 'bebidas' }, // localiza pelo EAN; categoria existente (sem acento/maiúsculas)
    { linha: 5, nome: 'Sem preço' },
    { linha: 6, codigo_barras: '7,89E+12', nome: 'Notação científica', preco_venda: 1 },
    { linha: 7, codigo_barras: '7890000000017', nome: 'Repetido', preco_venda: 1 },
    { linha: 8, nome: 'Feijão a granel', unidade: 'kilo', preco_venda: 7.5, estoque: 12.345 },
    { linha: 9, nome: 'Unidade fracionada', unidade: 'UN', preco_venda: 1, estoque: 1.5 },
    { linha: 10, nome: 'Unidade estranha', unidade: 'barril', preco_venda: 1 },
  ];

  const sim = await ok(chamar('POST', '/produtos/importar', { produtos: planilha, simular: true }, admin));
  assert.deepEqual([sim.criados, sim.atualizados, sim.erros], [2, 2, 5]);
  assert.equal(sim.categorias_novas, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM produtos').get().n, antes, 'a simulação não pode gravar');
  assert.equal(produtoPorCodigo('0001').preco_venda, refri.preco_venda);
  const erros = Object.fromEntries(sim.linhas.filter((l) => l.acao === 'erro').map((l) => [l.linha, l.erro]));
  assert.match(erros[5], /Preço de venda/);
  assert.match(erros[6], /notação científica/);
  assert.match(erros[7], /repetido/);
  assert.match(erros[9], /inteiro/);
  assert.match(erros[10], /Unidade/);

  const real = await ok(chamar('POST', '/produtos/importar', { produtos: planilha }, admin));
  assert.deepEqual([real.criados, real.atualizados, real.erros], [2, 2, 5]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM produtos').get().n, antes + 2);
  const bisc = db.prepare("SELECT p.*, c.nome cat FROM produtos p JOIN categorias c ON c.id=p.categoria_id WHERE codigo_barras='7890000000017'").get();
  assert.equal(bisc.unidade, 'UN');
  assert.equal(bisc.cat, 'Biscoitos');
  assert.equal(bisc.estoque, 24);
  assert.match(bisc.codigo, /^\d+$/);
  const r1 = produtoPorCodigo('0001');
  assert.equal(r1.preco_venda, 10.49);
  assert.equal(r1.nome, refri.nome, 'campo vazio mantém o valor atual');
  assert.equal(r1.estoque, 100);
  const ajuste = db.prepare("SELECT * FROM estoque_mov WHERE produto_id=? ORDER BY id DESC LIMIT 1").get(r1.id);
  assert.equal(ajuste.tipo, 'AJUSTE');
  assert.equal(ajuste.saldo_apos, 100);
  assert.equal(db.prepare("SELECT unidade, estoque FROM produtos WHERE nome='Feijão a granel'").get().estoque, 12.345);

  // Sem atualizar existentes: as linhas de produtos já cadastrados são ignoradas.
  const ign = await ok(chamar('POST', '/produtos/importar', { produtos: [{ codigo: '0001', preco_venda: 1 }], atualizar: false }, admin));
  assert.equal(ign.ignorados, 1);
  assert.equal(produtoPorCodigo('0001').preco_venda, 10.49);
  await erro(chamar('POST', '/produtos/importar', { produtos: [] }, admin), 400);
});

test('backup automático: pasta, cópia diária, limite de cópias e permissões', async () => {
  const pasta = path.join(dir, 'meus-backups');
  await erro(chamar('PUT', '/config', { backup_pasta: 'pasta-relativa' }, admin), 400, /caminho completo/);
  await ok(chamar('PUT', '/config', { backup_pasta: pasta, backup_manter: 2, backup_auto: true }, admin));
  // Cópias antigas: só as 2 mais recentes devem ficar.
  for (const d of ['2026-01-01', '2026-01-02', '2026-01-03']) fs.writeFileSync(path.join(pasta, `pdv-${d}.db`), 'x');
  fs.writeFileSync(path.join(pasta, 'outro-arquivo.txt'), 'não mexer');
  const b = await ok(chamar('POST', '/backup/agora', {}, admin));
  assert.ok(fs.existsSync(b.arquivo));
  assert.ok(b.tamanho > 1000);
  const st = await ok(chamar('GET', '/backup/status', undefined, admin));
  assert.equal(st.pasta, pasta);
  assert.equal(st.arquivos.length, 2);
  assert.equal(st.arquivos[0].nome, path.basename(b.arquivo));
  assert.ok(st.ultimo);
  assert.equal(st.erro, null);
  assert.ok(fs.existsSync(path.join(pasta, 'outro-arquivo.txt')));
  // A cópia é um banco SQLite válido.
  assert.equal(fs.readFileSync(b.arquivo).subarray(0, 15).toString(), 'SQLite format 3');

  // Gerente não acessa backup e não vê a pasta nas configurações.
  await ok(chamar('POST', '/usuarios', { nome: 'Gerente', login: 'ger1', senha: 'ger12345', perfil: 'gerente' }, admin));
  const ger = await login('ger1', 'ger12345');
  await erro(chamar('POST', '/backup/agora', {}, ger), 403);
  await erro(chamar('GET', '/backup/status', undefined, ger), 403);
  const cfg = await ok(chamar('GET', '/config', undefined, ger));
  assert.equal(cfg.backup_pasta, undefined);
  assert.ok(cfg.empresa_nome);
});

test('entrada por XML da NF-e: análise, vínculo, produto novo, fator, contas e nota repetida', async () => {
  const chave = '35261112345678000190550010000012341000012345';
  const refri = produtoPorCodigo('0001');
  const an = await ok(
    chamar('POST', '/nfe/analisar', { chave, cnpj: '12345678000190', itens: [{ cProd: 'A1', cEAN: '7894900011517' }, { cProd: 'B2', cEAN: 'SEM GTIN' }] }, admin)
  );
  assert.equal(an.importada, null);
  assert.equal(an.fornecedor.nome, 'Distribuidora Exemplo LTDA');
  assert.equal(an.itens[0].produto.id, refri.id);
  assert.equal(an.itens[0].origem, 'ean');
  assert.equal(an.itens[1].produto, null);

  const nota = {
    chave,
    numero: '1234',
    serie: '1',
    emissao: '2026-11-20T10:00:00-03:00',
    valor_total: 117.5,
    fornecedor: { cnpj: '12.345.678/0001-90', nome: 'Distribuidora Exemplo LTDA' },
    itens: [
      // 2 caixas com 6 unidades: entrada de 12 UN a R$ 6,00 cada.
      { acao: 'vincular', produto_id: refri.id, codigo_fornecedor: 'A1', quantidade: 2, fator: 6, custo_total: 72, preco_venda: 11.5 },
      { acao: 'novo', codigo_fornecedor: 'B2', nome: 'Suco de Laranja 1L', categoria: 'Sucos', unidade: 'UN', quantidade: 10, fator: 1, custo_total: 45.5, preco_venda: 7.99, ncm: '2009.12.00', aliquota_imposto: 4 },
      { acao: 'ignorar', codigo_fornecedor: 'C3', quantidade: 1, custo_total: 0 },
    ],
    contas: [
      { numero: '001', vencimento: '2026-12-20', valor: 58.75 },
      { numero: '002', vencimento: '2027-01-20', valor: 58.75 },
    ],
  };
  // Erro em um item desfaz tudo e informa qual item.
  const ruim = structuredClone(nota);
  ruim.itens[0].fator = 0.25; // 2 x 0,25 = 0,5 unidade: inválido para UN
  await erro(chamar('POST', '/nfe/importar', ruim, admin), 400, /Item 1.*inteira/);
  assert.equal(produtoPorCodigo('0001').estoque, refri.estoque);

  const r = await ok(chamar('POST', '/nfe/importar', nota, admin));
  assert.deepEqual([r.criados, r.vinculados, r.ignorados, r.contas, r.fornecedor_novo], [1, 1, 1, 2, false]);
  const r1 = produtoPorCodigo('0001');
  assert.equal(r1.estoque, refri.estoque + 12);
  assert.equal(r1.preco_custo, 6);
  assert.equal(r1.preco_venda, 11.5);
  const suco = db.prepare("SELECT p.*, c.nome cat FROM produtos p JOIN categorias c ON c.id=p.categoria_id WHERE p.nome='Suco de Laranja 1L'").get();
  assert.equal(suco.estoque, 10);
  assert.equal(suco.preco_custo, 4.55);
  assert.equal(suco.ncm, '20091200');
  assert.equal(suco.aliquota_imposto, 4);
  assert.equal(suco.cat, 'Sucos');
  const mov = db.prepare("SELECT * FROM estoque_mov WHERE produto_id=? ORDER BY id DESC LIMIT 1").get(r1.id);
  assert.equal(mov.motivo, 'NF-e 1234/1');
  assert.equal(mov.quantidade, 12);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM contas WHERE descricao LIKE 'NF-e 1234%' AND tipo='PAGAR'").get().n, 2);

  // Mesma nota de novo: recusada. Na próxima nota, o código do fornecedor já aponta para o produto, com o fator.
  await erro(chamar('POST', '/nfe/importar', nota, admin), 400, /já foi importada/);
  const an2 = await ok(chamar('POST', '/nfe/analisar', { chave, cnpj: '12345678000190', itens: [{ cProd: 'A1' }, { cProd: 'B2' }] }, admin));
  assert.ok(an2.importada);
  assert.deepEqual([an2.itens[0].origem, an2.itens[0].fator, an2.itens[1].produto.id], ['vinculo', 6, suco.id]);

  // Fornecedor desconhecido é cadastrado.
  const nota2 = { ...structuredClone(nota), chave: chave.slice(0, 43) + '9', fornecedor: { cnpj: '98765432000110', nome: 'Atacado Novo SA', telefone: '1133334444' }, contas: [] };
  nota2.itens = [{ acao: 'vincular', produto_id: suco.id, quantidade: 5, fator: 1, custo_total: 25 }];
  const r2b = await ok(chamar('POST', '/nfe/importar', nota2, admin));
  assert.equal(r2b.fornecedor_novo, true);
  assert.equal(db.prepare('SELECT cnpj FROM fornecedores WHERE id=?').get(r2b.fornecedor_id).cnpj, '98.765.432/0001-10');
  assert.equal(db.prepare('SELECT preco_venda FROM produtos WHERE id=?').get(suco.id).preco_venda, 7.99, 'sem preço informado mantém o atual');
  const lista = await ok(chamar('GET', '/nfe', undefined, admin));
  assert.equal(lista.length, 2);
});

test('entrada por XML da NF-e: guarda o XML original e valida contra a chave', async () => {
  const refri = produtoPorCodigo('0001');
  const montar = (chave) => ({
    chave,
    numero: '777',
    serie: '1',
    emissao: '2026-11-21T10:00:00-03:00',
    valor_total: 10,
    fornecedor: { cnpj: '12.345.678/0001-90', nome: 'Distribuidora Exemplo LTDA' },
    itens: [{ acao: 'vincular', produto_id: refri.id, quantidade: 1, fator: 1, custo_total: 10 }],
    contas: [],
  });
  const xmlDe = (chave) => '<nfeProc><infNFe Id="NFe' + chave + '"></infNFe></nfeProc>';
  const chA = '35261112345678000190550010000007771000000011';
  const chB = '35261112345678000190550010000007771000000022';
  const chC = '35261112345678000190550010000007771000000033';
  const chD = '35261112345678000190550010000007771000000044';

  const base = produtoPorCodigo('0001').estoque;
  const r = await ok(chamar('POST', '/nfe/importar', { ...montar(chA), xml: xmlDe(chA) }, admin));
  const lin = db.prepare("SELECT * FROM xml_fiscal WHERE tipo='nfe_entrada' AND ref_id=?").get(r.nota_id);
  assert.equal(lin.xml, xmlDe(chA));
  assert.equal(lin.chave, chA);
  assert.equal(produtoPorCodigo('0001').estoque, base + 1);

  // XML de outra nota: recusado e nada é importado.
  await erro(chamar('POST', '/nfe/importar', { ...montar(chB), xml: xmlDe(chA) }, admin), 400, /não corresponde à nota/);
  assert.equal(produtoPorCodigo('0001').estoque, base + 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notas_entrada WHERE chave=?').get(chB).n, 0);

  // XML grande demais.
  const grande = xmlDe(chC) + ' '.repeat(1_048_576);
  await erro(chamar('POST', '/nfe/importar', { ...montar(chC), xml: grande }, admin), 400, /não corresponde à nota|grande/);

  // Id com aspas simples, ou só <chNFe>, também confere; outra chave continua recusada.
  const chE = '35261112345678000190550010000007771000000055';
  const chF = '35261112345678000190550010000007771000000066';
  const aspasSimples = "<nfeProc><infNFe Id = 'NFe" + chE + "'></infNFe></nfeProc>";
  await ok(chamar('POST', '/nfe/importar', { ...montar(chE), xml: aspasSimples }, admin));
  const soChNFe = '<nfeProc><protNFe><infProt><chNFe>' + chF + '</chNFe></infProt></protNFe></nfeProc>';
  await ok(chamar('POST', '/nfe/importar', { ...montar(chF), xml: soChNFe }, admin));
  await erro(chamar('POST', '/nfe/importar', { ...montar('35261112345678000190550010000007771000000077'), xml: aspasSimples }, admin), 400, /não corresponde à nota/);

  // Sem XML: importa normalmente, sem linha em xml_fiscal.
  const r4 = await ok(chamar('POST', '/nfe/importar', montar(chD), admin));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM xml_fiscal WHERE tipo='nfe_entrada' AND ref_id=?").get(r4.nota_id).n, 0);
});

test('produto com NCM e alíquota de imposto própria; configuração de imposto e markup', async () => {
  await erro(chamar('POST', '/produtos', { nome: 'NCM ruim', preco_venda: 1, ncm: '123' }, admin), 400, /NCM/);
  const p = await ok(chamar('POST', '/produtos', { nome: 'Com imposto', preco_venda: 10, preco_custo: 5, ncm: '22021000', aliquota_imposto: 7.5 }, admin));
  assert.equal(p.aliquota_imposto, 7.5);
  const p2 = await ok(chamar('PUT', `/produtos/${p.id}`, { ...p, aliquota_imposto: '' }, admin));
  assert.equal(p2.aliquota_imposto, null);
  const cfg = await ok(chamar('PUT', '/config', { imposto_venda_pct: '6,5', markup_padrao: 80 }, admin));
  assert.equal(cfg.imposto_venda_pct, '6.5');
  assert.equal(cfg.markup_padrao, '80');
  await erro(chamar('PUT', '/config', { imposto_venda_pct: 150 }, admin), 400);
});
