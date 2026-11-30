// Estoque, caixa e vendas.
import { db, st, lerConfig } from '../db.js';
import { exigir, usarLiberacao, erroPermissao } from '../auth.js';
import { h, falha, HttpError, num, int, idOpc, texto, umDe, r2, r3, agora, hoje, addDias, addMeses, data, bool } from '../util.js';
import { saldoDevedor } from './cadastros.js';
import { ultimaNfce } from '../fiscal.js';

export const FORMAS = ['DINHEIRO', 'CREDITO', 'DEBITO', 'PIX', 'CREDIARIO'];
const idParam = (req) => int(req.params.id, 'ID', { min: 1 });
const permiteNegativo = () => lerConfig().permitir_estoque_negativo === '1';

function exigeInteiro(produto, qtd) {
  if (produto.unidade === 'UN' && !Number.isInteger(qtd)) falha(`"${produto.nome}" é vendido por unidade e aceita apenas quantidade inteira`);
}

// ---------- Caixa ----------
const stCaixaAberto = () => st("SELECT * FROM caixas WHERE usuario_id = ? AND status = 'ABERTO'");

/** Resumo de um caixa: vendas, pagamentos, movimentações e dinheiro esperado. */
export function resumoCaixa(caixa) {
  const vendas = db
    .prepare("SELECT COUNT(*) qtd, COALESCE(SUM(total),0) total, COALESCE(SUM(troco),0) troco FROM vendas WHERE caixa_id=? AND status='CONCLUIDA'")
    .get(caixa.id);
  const canceladas = db.prepare("SELECT COUNT(*) qtd, COALESCE(SUM(total),0) total FROM vendas WHERE caixa_id=? AND status='CANCELADA'").get(caixa.id);
  const pagamentos = db
    .prepare(
      `SELECT p.forma, COALESCE(SUM(p.valor),0) valor FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id
       WHERE v.caixa_id=? AND v.status='CONCLUIDA' GROUP BY p.forma`
    )
    .all(caixa.id);
  const formas = Object.fromEntries(FORMAS.map((f) => [f, 0]));
  for (const p of pagamentos) formas[p.forma] = r2(p.valor);
  const movimentos = db
    .prepare('SELECT m.*, u.nome usuario FROM caixa_mov m JOIN usuarios u ON u.id=m.usuario_id WHERE caixa_id=? ORDER BY m.id')
    .all(caixa.id);
  const suprimentos = r2(movimentos.filter((m) => m.tipo === 'SUPRIMENTO').reduce((s, m) => s + m.valor, 0));
  const sangrias = r2(movimentos.filter((m) => m.tipo === 'SANGRIA').reduce((s, m) => s + m.valor, 0));
  const dinheiro_esperado = r2(caixa.valor_inicial + formas.DINHEIRO - vendas.troco + suprimentos - sangrias);
  return {
    vendas_qtd: vendas.qtd,
    vendas_total: r2(vendas.total),
    canceladas_qtd: canceladas.qtd,
    canceladas_total: r2(canceladas.total),
    pagamentos: formas,
    troco: r2(vendas.troco),
    suprimentos,
    sangrias,
    movimentos,
    dinheiro_esperado,
  };
}

function caixaCompleto(id) {
  const c = db.prepare('SELECT c.*, u.nome usuario FROM caixas c JOIN usuarios u ON u.id=c.usuario_id WHERE c.id=?').get(id);
  if (!c) throw new HttpError(404, 'Caixa não encontrado');
  return { ...c, resumo: resumoCaixa(c) };
}

// ---------- Venda completa (para comprovante) ----------
export function vendaCompleta(id) {
  const v = db
    .prepare(
      `SELECT v.*, u.nome operador, c.nome cliente, c.cpf_cnpj cliente_doc, cp.nome cancelado_por_nome
       FROM vendas v JOIN usuarios u ON u.id=v.usuario_id LEFT JOIN clientes c ON c.id=v.cliente_id
       LEFT JOIN usuarios cp ON cp.id=v.cancelado_por WHERE v.id=?`
    )
    .get(id);
  if (!v) throw new HttpError(404, 'Venda não encontrada');
  v.itens = db.prepare('SELECT i.*, p.codigo, p.unidade FROM venda_itens i JOIN produtos p ON p.id=i.produto_id WHERE venda_id=? ORDER BY i.id').all(id);
  v.pagamentos = db.prepare('SELECT forma, valor FROM venda_pagamentos WHERE venda_id=? ORDER BY id').all(id);
  v.nfce = ultimaNfce(id);
  v.parcelas = db.prepare("SELECT id, descricao, valor, vencimento, status FROM contas WHERE venda_id=? AND tipo='RECEBER' ORDER BY vencimento").all(id);
  return v;
}

export function rotasOperacoes(r) {
  // ================= ESTOQUE =================
  r.get(
    '/estoque/movimentos',
    exigir('estoque'),
    h((req, res) => {
      const q = req.query;
      const w = [];
      const a = [];
      if (q.produto_id) {
        w.push('m.produto_id = ?');
        a.push(int(q.produto_id, 'Produto'));
      }
      if (q.tipo) {
        w.push('m.tipo = ?');
        a.push(umDe(q.tipo, 'Tipo', ['ENTRADA', 'SAIDA', 'AJUSTE', 'VENDA', 'CANCELAMENTO']));
      }
      if (q.ini) {
        w.push('m.data >= ?');
        a.push(data(q.ini, 'Data inicial'));
      }
      if (q.fim) {
        w.push('m.data < ?');
        a.push(addDias(data(q.fim, 'Data final'), 1));
      }
      res.json(
        db
          .prepare(
            `SELECT m.*, p.nome produto, p.codigo, p.unidade, u.nome usuario, f.nome fornecedor FROM estoque_mov m
             JOIN produtos p ON p.id=m.produto_id LEFT JOIN usuarios u ON u.id=m.usuario_id LEFT JOIN fornecedores f ON f.id=m.fornecedor_id
             ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.id DESC LIMIT 1000`
          )
          .all(...a)
      );
    })
  );

  r.post(
    '/estoque/movimento',
    exigir('estoque'),
    h((req, res) => {
      const b = req.body || {};
      const tipo = umDe(String(b.tipo || '').toUpperCase(), 'Tipo', ['ENTRADA', 'SAIDA', 'AJUSTE']);
      const produtoId = int(b.produto_id, 'Produto', { min: 1 });
      const motivo = texto(b.motivo, 'Motivo', { max: 200 });
      const out = db.transaction(() => {
        const p = db.prepare('SELECT * FROM produtos WHERE id=?').get(produtoId);
        if (!p) throw new HttpError(404, 'Produto não encontrado');
        const qtd = r3(num(b.quantidade, 'Quantidade', { min: 0 }));
        exigeInteiro(p, qtd);
        let delta;
        let custo = null;
        let fornecedorId = null;
        let contaId = null;
        if (tipo === 'AJUSTE') {
          delta = r3(qtd - p.estoque);
        } else {
          if (qtd <= 0) falha('Quantidade deve ser maior que zero');
          delta = tipo === 'ENTRADA' ? qtd : -qtd;
        }
        const saldo = r3(p.estoque + delta);
        if (tipo === 'SAIDA' && saldo < 0 && !permiteNegativo()) falha(`Estoque insuficiente de "${p.nome}" (saldo atual: ${p.estoque})`);
        if (tipo === 'SAIDA' && !motivo) falha('Informe o motivo da saída (perda, avaria, uso interno...)');
        if (tipo === 'ENTRADA') {
          custo = r2(num(b.custo_unit, 'Custo unitário', { min: 0, obrigatorio: false, padrao: p.preco_custo }));
          fornecedorId = idOpc(b.fornecedor_id, 'Fornecedor');
          if (fornecedorId && !db.prepare('SELECT 1 FROM fornecedores WHERE id=?').get(fornecedorId)) falha('Fornecedor não encontrado');
          if (bool(b.atualizar_custo)) db.prepare('UPDATE produtos SET preco_custo=? WHERE id=?').run(custo, p.id);
          if (bool(b.gerar_conta)) {
            const valor = r2(qtd * custo);
            if (valor <= 0) falha('Para gerar conta a pagar, informe o custo unitário');
            const venc = data(b.vencimento, 'Vencimento', { obrigatorio: false }) || addDias(hoje(), 30);
            contaId = db
              .prepare("INSERT INTO contas (tipo, descricao, categoria, valor, vencimento, fornecedor_id, observacao) VALUES ('PAGAR', ?, 'Compra de mercadoria', ?, ?, ?, ?)")
              .run(`Entrada de estoque: ${p.nome} (${qtd} ${p.unidade})`, valor, venc, fornecedorId, motivo || null).lastInsertRowid;
          }
        }
        db.prepare('UPDATE produtos SET estoque=? WHERE id=?').run(saldo, p.id);
        const id = db
          .prepare('INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, fornecedor_id, usuario_id, data) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(p.id, tipo, delta, saldo, custo, motivo || null, fornecedorId, req.usuario.id, agora()).lastInsertRowid;
        return { id, saldo, conta_id: contaId };
      })();
      res.status(201).json(out);
    })
  );

  // ================= CAIXA =================
  r.get('/caixa/atual', exigir('caixa'), (req, res) => {
    const c = stCaixaAberto().get(req.usuario.id);
    res.json(c ? caixaCompleto(c.id) : null);
  });

  r.post(
    '/caixa/abrir',
    exigir('caixa'),
    h((req, res) => {
      const valor = r2(num(req.body?.valor_inicial, 'Valor inicial', { min: 0, obrigatorio: false }));
      const id = db.transaction(() => {
        if (stCaixaAberto().get(req.usuario.id)) falha('Você já tem um caixa aberto');
        return db.prepare("INSERT INTO caixas (usuario_id, abertura, valor_inicial, status) VALUES (?, ?, ?, 'ABERTO')").run(req.usuario.id, agora(), valor)
          .lastInsertRowid;
      })();
      res.status(201).json(caixaCompleto(id));
    })
  );

  r.post(
    '/caixa/movimento',
    exigir('caixa'),
    h((req, res) => {
      const tipo = umDe(String(req.body?.tipo || '').toUpperCase(), 'Tipo', ['SANGRIA', 'SUPRIMENTO']);
      const valor = r2(num(req.body?.valor, 'Valor', { min: 0.01 }));
      const motivo = texto(req.body?.motivo, 'Motivo', { max: 200 });
      db.transaction(() => {
        const c = stCaixaAberto().get(req.usuario.id);
        if (!c) falha('Nenhum caixa aberto');
        if (tipo === 'SANGRIA') {
          const esperado = resumoCaixa(c).dinheiro_esperado;
          if (valor > esperado) falha(`Sangria maior que o dinheiro em caixa (R$ ${esperado.toFixed(2).replace('.', ',')})`);
        }
        db.prepare('INSERT INTO caixa_mov (caixa_id, tipo, valor, motivo, usuario_id, data) VALUES (?,?,?,?,?,?)').run(c.id, tipo, valor, motivo || null, req.usuario.id, agora());
      })();
      res.status(201).json(caixaCompleto(stCaixaAberto().get(req.usuario.id).id));
    })
  );

  r.post(
    '/caixa/fechar',
    exigir('caixa'),
    h((req, res) => {
      const informado = r2(num(req.body?.valor_informado, 'Valor contado', { min: 0 }));
      const obs = texto(req.body?.observacao, 'Observação', { max: 500 });
      const id = db.transaction(() => {
        const c = stCaixaAberto().get(req.usuario.id);
        if (!c) falha('Nenhum caixa aberto');
        const esperado = resumoCaixa(c).dinheiro_esperado;
        db.prepare("UPDATE caixas SET status='FECHADO', fechamento=?, valor_informado=?, valor_esperado=?, diferenca=?, observacao=? WHERE id=?").run(
          agora(), informado, esperado, r2(informado - esperado), obs || null, c.id
        );
        return c.id;
      })();
      res.json(caixaCompleto(id));
    })
  );

  r.get(
    '/caixas',
    exigir('caixa'),
    h((req, res) => {
      const w = [];
      const a = [];
      if (!req.pode('vendas.todos')) {
        w.push('c.usuario_id = ?');
        a.push(req.usuario.id);
      }
      if (req.query.ini) {
        w.push('c.abertura >= ?');
        a.push(data(req.query.ini, 'Data inicial'));
      }
      if (req.query.fim) {
        w.push('c.abertura < ?');
        a.push(addDias(data(req.query.fim, 'Data final'), 1));
      }
      const rows = db
        .prepare(
          `SELECT c.*, u.nome usuario,
             (SELECT COUNT(*) FROM vendas v WHERE v.caixa_id=c.id AND v.status='CONCLUIDA') vendas_qtd,
             (SELECT COALESCE(SUM(total),0) FROM vendas v WHERE v.caixa_id=c.id AND v.status='CONCLUIDA') vendas_total
           FROM caixas c JOIN usuarios u ON u.id=c.usuario_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY c.id DESC LIMIT 500`
        )
        .all(...a);
      res.json(rows);
    })
  );

  r.get(
    '/caixas/:id',
    exigir('caixa'),
    h((req, res) => {
      const c = caixaCompleto(idParam(req));
      if (!req.pode('vendas.todos') && c.usuario_id !== req.usuario.id) throw new HttpError(403, 'Você só pode ver os seus próprios caixas');
      res.json(c);
    })
  );

  // ================= VENDAS =================
  r.post(
    '/vendas',
    exigir('pdv'),
    h((req, res) => {
      const b = req.body || {};
      const itensIn = Array.isArray(b.itens) ? b.itens : [];
      const pagsIn = Array.isArray(b.pagamentos) ? b.pagamentos : [];
      if (!itensIn.length) falha('A venda não tem itens');
      if (itensIn.length > 500) falha('Itens demais em uma única venda');
      if (!pagsIn.length) falha('Informe a forma de pagamento');
      const cfg = lerConfig();

      const vendaId = db.transaction(() => {
        const caixa = stCaixaAberto().get(req.usuario.id);
        if (!caixa) falha('Abra o caixa antes de vender');

        const clienteId = idOpc(b.cliente_id, 'Cliente');
        const cliente = clienteId ? db.prepare('SELECT * FROM clientes WHERE id=?').get(clienteId) : null;
        if (clienteId && !cliente) falha('Cliente não encontrado');

        // Itens: o preço sempre vem do cadastro.
        const stProd = db.prepare('SELECT * FROM produtos WHERE id=?');
        const qtdPorProduto = new Map();
        let bruto = 0;
        let descItens = 0;
        const itens = itensIn.map((it, i) => {
          const p = stProd.get(int(it?.produto_id, `Produto do item ${i + 1}`, { min: 1 }));
          if (!p) falha(`Produto do item ${i + 1} não encontrado`);
          if (!p.ativo) falha(`"${p.nome}" está inativo`);
          const qtd = r3(num(it.quantidade, `Quantidade de "${p.nome}"`, { min: 0.001 }));
          exigeInteiro(p, qtd);
          const valorBruto = r2(qtd * p.preco_venda);
          const desc = r2(num(it.desconto, `Desconto de "${p.nome}"`, { min: 0, obrigatorio: false }));
          if (desc > valorBruto) falha(`Desconto de "${p.nome}" maior que o valor do item`);
          bruto += valorBruto;
          descItens += desc;
          qtdPorProduto.set(p.id, { p, qtd: r3((qtdPorProduto.get(p.id)?.qtd || 0) + qtd) });
          return { p, qtd, desc, total: r2(valorBruto - desc) };
        });
        bruto = r2(bruto);
        descItens = r2(descItens);

        if (cfg.permitir_estoque_negativo !== '1') {
          for (const { p, qtd } of qtdPorProduto.values())
            if (qtd > p.estoque) falha(`Estoque insuficiente de "${p.nome}" (disponível: ${p.estoque} ${p.unidade})`);
        }

        const subtotal = r2(itens.reduce((s, i) => s + i.total, 0));
        const desconto = r2(num(b.desconto, 'Desconto', { min: 0, obrigatorio: false }));
        const acrescimo = r2(num(b.acrescimo, 'Acréscimo', { min: 0, obrigatorio: false }));
        if (desconto > subtotal) falha('Desconto maior que o subtotal');
        const total = r2(subtotal - desconto + acrescimo);
        if (total <= 0) falha('O total da venda deve ser maior que zero');

        // Limite de desconto: quem não tem a permissão precisa da liberação de um gerente.
        if (!req.permissoes.includes('desconto.acima_limite') && bruto > 0) {
          const max = Number(cfg.desconto_max_caixa) || 0;
          const pct = ((descItens + desconto) / bruto) * 100;
          if (pct > max + 1e-9 && !usarLiberacao(req, res, 'desconto.acima_limite'))
            throw erroPermissao('desconto.acima_limite', `Desconto de ${pct.toFixed(2).replace('.', ',')}% acima do permitido (${max}%). Peça a liberação de um gerente.`);
        }

        // Pagamentos
        let pago = 0;
        let dinheiro = 0;
        let crediario = null;
        const pags = pagsIn.map((pg, i) => {
          const forma = umDe(String(pg?.forma || '').toUpperCase(), `Forma de pagamento ${i + 1}`, FORMAS);
          const valor = r2(num(pg.valor, `Valor do pagamento ${i + 1}`, { min: 0.01 }));
          pago += valor;
          if (forma === 'DINHEIRO') dinheiro += valor;
          if (forma === 'CREDIARIO') {
            if (crediario) falha('Informe o crediário em um único pagamento');
            crediario = { valor, parcelas: int(pg.parcelas ?? 1, 'Parcelas', { min: 1, max: 12 }) };
          }
          return { forma, valor };
        });
        pago = r2(pago);
        dinheiro = r2(dinheiro);
        if (pago < total) falha(`Pagamento insuficiente: faltam R$ ${(total - pago).toFixed(2).replace('.', ',')}`);
        const troco = r2(pago - total);
        if (troco > dinheiro) falha('O troco não pode ser maior que o valor pago em dinheiro');

        if (crediario) {
          if (!cliente) falha('Venda no crediário exige um cliente');
          const saldo = saldoDevedor(cliente.id);
          if (r2(saldo + crediario.valor) > cliente.limite_credito)
            falha(
              `Limite de crédito insuficiente. Limite: R$ ${cliente.limite_credito.toFixed(2).replace('.', ',')}, em aberto: R$ ${saldo.toFixed(2).replace('.', ',')}`
            );
        }

        const dt = agora();
        const id = db
          .prepare(
            "INSERT INTO vendas (caixa_id, usuario_id, cliente_id, data, subtotal, desconto, acrescimo, total, valor_pago, troco, status) VALUES (?,?,?,?,?,?,?,?,?,?,'CONCLUIDA')"
          )
          .run(caixa.id, req.usuario.id, clienteId, dt, subtotal, desconto, acrescimo, total, pago, troco).lastInsertRowid;

        const insItem = db.prepare(
          'INSERT INTO venda_itens (venda_id, produto_id, descricao, quantidade, preco_unit, custo_unit, desconto, total) VALUES (?,?,?,?,?,?,?,?)'
        );
        for (const i of itens) insItem.run(id, i.p.id, i.p.nome, i.qtd, i.p.preco_venda, i.p.preco_custo, i.desc, i.total);

        const upEst = db.prepare('UPDATE produtos SET estoque = ? WHERE id = ?');
        const insMov = db.prepare(
          "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, venda_id, usuario_id, data) VALUES (?, 'VENDA', ?, ?, ?, ?, ?, ?, ?)"
        );
        for (const { p, qtd } of qtdPorProduto.values()) {
          const saldo = r3(stProd.get(p.id).estoque - qtd);
          upEst.run(saldo, p.id);
          insMov.run(p.id, -qtd, saldo, p.preco_custo, `Venda #${id}`, id, req.usuario.id, dt);
        }

        const insPag = db.prepare('INSERT INTO venda_pagamentos (venda_id, forma, valor) VALUES (?,?,?)');
        for (const pg of pags) insPag.run(id, pg.forma, pg.valor);

        if (crediario) {
          const n = crediario.parcelas;
          const base = r2(crediario.valor / n);
          const insConta = db.prepare(
            "INSERT INTO contas (tipo, descricao, categoria, valor, vencimento, cliente_id, venda_id) VALUES ('RECEBER', ?, 'Crediário', ?, ?, ?, ?)"
          );
          for (let k = 1; k <= n; k++) {
            const valor = k === n ? r2(crediario.valor - base * (n - 1)) : base;
            insConta.run(`Venda #${id} - parcela ${k}/${n}`, valor, addMeses(hoje(), k), cliente.id, id);
          }
        }
        return id;
      })();
      res.status(201).json(vendaCompleta(vendaId));
    })
  );

  r.get(
    '/vendas',
    exigir('vendas'),
    h((req, res) => {
      const q = req.query;
      const w = [];
      const a = [];
      if (!req.pode('vendas.todos')) {
        w.push('v.usuario_id = ?');
        a.push(req.usuario.id);
      } else if (q.usuario_id) {
        w.push('v.usuario_id = ?');
        a.push(int(q.usuario_id, 'Operador'));
      }
      if (q.id) {
        w.push('v.id = ?');
        a.push(int(q.id, 'Número da venda'));
      }
      if (q.ini) {
        w.push('v.data >= ?');
        a.push(data(q.ini, 'Data inicial'));
      }
      if (q.fim) {
        w.push('v.data < ?');
        a.push(addDias(data(q.fim, 'Data final'), 1));
      }
      if (q.status) {
        w.push('v.status = ?');
        a.push(umDe(q.status, 'Status', ['CONCLUIDA', 'CANCELADA']));
      }
      if (q.cliente_id) {
        w.push('v.cliente_id = ?');
        a.push(int(q.cliente_id, 'Cliente'));
      }
      if (q.nfce === 'sem') w.push("v.status='CONCLUIDA' AND NOT EXISTS(SELECT 1 FROM nfce n WHERE n.venda_id=v.id AND n.status='autorizado')");
      else if (q.nfce === 'autorizado') w.push("EXISTS(SELECT 1 FROM nfce n WHERE n.venda_id=v.id AND n.status='autorizado')");
      if (q.caixa_id) {
        w.push('v.caixa_id = ?');
        a.push(int(q.caixa_id, 'Caixa'));
      }
      res.json(
        db
          .prepare(
            `SELECT v.*, u.nome operador, c.nome cliente,
               (SELECT GROUP_CONCAT(forma, ', ') FROM (SELECT DISTINCT forma FROM venda_pagamentos WHERE venda_id=v.id)) formas,
               (SELECT COUNT(*) FROM venda_itens WHERE venda_id=v.id) itens_qtd,
               (SELECT n.status FROM nfce n WHERE n.venda_id=v.id ORDER BY n.id DESC LIMIT 1) nfce_status,
               (SELECT n.numero FROM nfce n WHERE n.venda_id=v.id ORDER BY n.id DESC LIMIT 1) nfce_numero
             FROM vendas v JOIN usuarios u ON u.id=v.usuario_id LEFT JOIN clientes c ON c.id=v.cliente_id
             ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY v.id DESC LIMIT 1000`
          )
          .all(...a)
      );
    })
  );

  r.get(
    '/vendas/:id',
    exigir('vendas'),
    h((req, res) => {
      const v = vendaCompleta(idParam(req));
      if (!req.pode('vendas.todos') && v.usuario_id !== req.usuario.id) throw new HttpError(403, 'Você só pode ver as suas próprias vendas');
      res.json(v);
    })
  );

  r.post(
    '/vendas/:id/cancelar',
    exigir('vendas.cancelar'),
    h((req, res) => {
      const id = idParam(req);
      const motivo = texto(req.body?.motivo, 'Motivo', { obrigatorio: true, max: 300 });
      db.transaction(() => {
        const v = db.prepare('SELECT * FROM vendas WHERE id=?').get(id);
        if (!v) throw new HttpError(404, 'Venda não encontrada');
        if (v.status !== 'CONCLUIDA') falha('Esta venda já está cancelada');
        if (ultimaNfce(id)?.status === 'autorizado') falha('Esta venda tem NFC-e autorizada. Cancele a NFC-e primeiro (até 30 minutos após a emissão).');
        if (db.prepare("SELECT 1 FROM contas WHERE venda_id=? AND status='PAGA' LIMIT 1").get(id))
          falha('Há parcela do crediário já recebida. Estorne o recebimento no Financeiro antes de cancelar a venda.');
        const dt = agora();
        const itens = db.prepare('SELECT produto_id, SUM(quantidade) qtd FROM venda_itens WHERE venda_id=? GROUP BY produto_id').all(id);
        for (const it of itens) {
          const p = db.prepare('SELECT estoque, preco_custo FROM produtos WHERE id=?').get(it.produto_id);
          const saldo = r3(p.estoque + it.qtd);
          db.prepare('UPDATE produtos SET estoque=? WHERE id=?').run(saldo, it.produto_id);
          db.prepare(
            "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, venda_id, usuario_id, data) VALUES (?, 'CANCELAMENTO', ?, ?, ?, ?, ?, ?, ?)"
          ).run(it.produto_id, r3(it.qtd), saldo, p.preco_custo, `Cancelamento da venda #${id}`, id, req.usuario.id, dt);
        }
        db.prepare("UPDATE contas SET status='CANCELADA', observacao=? WHERE venda_id=? AND status='ABERTA'").run(`Venda #${id} cancelada`, id);
        db.prepare("UPDATE vendas SET status='CANCELADA', cancelado_em=?, cancelado_por=?, motivo_cancelamento=? WHERE id=?").run(dt, req.usuario.id, motivo, id);
      })();
      res.json(vendaCompleta(id));
    })
  );
}
