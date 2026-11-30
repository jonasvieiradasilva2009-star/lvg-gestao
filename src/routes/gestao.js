// Financeiro, painel (dashboard) e relatórios.
import { db, sa } from '../db.js';
import { exigir } from '../auth.js';
import { h, falha, HttpError, num, int, idOpc, texto, umDe, r2, r3, hoje, addDias, addMeses, data, periodo, inicioMes } from '../util.js';

const idParam = (req) => int(req.params.id, 'ID', { min: 1 });
const FORMAS_BAIXA = ['DINHEIRO', 'CREDITO', 'DEBITO', 'PIX', 'BOLETO', 'TRANSFERENCIA', 'OUTRO'];

function obterConta(id) {
  const c = db.prepare('SELECT * FROM contas WHERE id=?').get(id);
  if (!c) throw new HttpError(404, 'Conta não encontrada');
  return c;
}

function lerConta(b) {
  const c = {
    descricao: texto(b.descricao, 'Descrição', { obrigatorio: true, max: 200 }),
    categoria: texto(b.categoria, 'Categoria', { max: 60 }) || null,
    valor: r2(num(b.valor, 'Valor', { min: 0.01 })),
    vencimento: data(b.vencimento, 'Vencimento'),
    cliente_id: idOpc(b.cliente_id, 'Cliente'),
    fornecedor_id: idOpc(b.fornecedor_id, 'Fornecedor'),
    observacao: texto(b.observacao, 'Observação', { max: 500 }) || null,
  };
  if (c.cliente_id && !db.prepare('SELECT 1 FROM clientes WHERE id=?').get(c.cliente_id)) falha('Cliente não encontrado');
  if (c.fornecedor_id && !db.prepare('SELECT 1 FROM fornecedores WHERE id=?').get(c.fornecedor_id)) falha('Fornecedor não encontrado');
  return c;
}

// Faturamento de cada item rateando desconto geral e acréscimo da venda.
const FAT_ITEM = '(i.total * CASE WHEN v.subtotal > 0 THEN v.total / v.subtotal ELSE 0 END)';
const CUSTO_ITEM = '(i.quantidade * i.custo_unit)';
const periodoSql = (alias = 'v') => `${alias}.data >= ? AND ${alias}.data < ?`;
const argsPeriodo = ({ ini, fim }) => [ini, addDias(fim, 1)];
const margem = (lucro, fat) => (fat > 0 ? r2((lucro / fat) * 100) : 0);

export function rotasGestao(r) {
  // ================= FINANCEIRO =================
  r.get(
    '/contas',
    exigir('financeiro'),
    h((req, res) => {
      const q = req.query;
      const w = [];
      const a = [];
      if (q.tipo) {
        w.push('k.tipo = ?');
        a.push(umDe(q.tipo, 'Tipo', ['PAGAR', 'RECEBER']));
      }
      if (q.status) {
        const st = umDe(q.status, 'Status', ['ABERTA', 'PAGA', 'CANCELADA', 'VENCIDA']);
        if (st === 'VENCIDA') {
          w.push("k.status = 'ABERTA' AND k.vencimento < ?");
          a.push(hoje());
        } else {
          w.push('k.status = ?');
          a.push(st);
        }
      }
      if (q.ini) {
        w.push('k.vencimento >= ?');
        a.push(data(q.ini, 'Data inicial'));
      }
      if (q.fim) {
        w.push('k.vencimento <= ?');
        a.push(data(q.fim, 'Data final'));
      }
      if (q.q) {
        w.push('(sa(k.descricao) LIKE ?1x OR sa(c.nome) LIKE ?1x OR sa(f.nome) LIKE ?1x)'.replaceAll('?1x', '?'));
        const t = `%${sa(q.q)}%`;
        a.push(t, t, t);
      }
      if (q.cliente_id) {
        w.push('k.cliente_id = ?');
        a.push(int(q.cliente_id, 'Cliente'));
      }
      if (q.fornecedor_id) {
        w.push('k.fornecedor_id = ?');
        a.push(int(q.fornecedor_id, 'Fornecedor'));
      }
      res.json(
        db
          .prepare(
            `SELECT k.*, c.nome cliente, f.nome fornecedor FROM contas k
             LEFT JOIN clientes c ON c.id=k.cliente_id LEFT JOIN fornecedores f ON f.id=k.fornecedor_id
             ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY k.vencimento, k.id LIMIT 2000`
          )
          .all(...a)
      );
    })
  );

  r.get(
    '/contas/resumo',
    exigir('financeiro'),
    h((_req, res) => res.json(resumoContas()))
  );

  r.post(
    '/contas',
    exigir('financeiro'),
    h((req, res) => {
      const b = req.body || {};
      const tipo = umDe(b.tipo, 'Tipo', ['PAGAR', 'RECEBER']);
      const c = lerConta(b);
      const n = int(b.parcelas ?? 1, 'Parcelas', { min: 1, max: 120 });
      const base = r2(c.valor / n);
      const ids = db.transaction(() => {
        const out = [];
        const ins = db.prepare(
          'INSERT INTO contas (tipo, descricao, categoria, valor, vencimento, cliente_id, fornecedor_id, observacao) VALUES (?,?,?,?,?,?,?,?)'
        );
        for (let k = 1; k <= n; k++) {
          const valor = k === n ? r2(c.valor - base * (n - 1)) : base;
          const desc = n > 1 ? `${c.descricao} (${k}/${n})` : c.descricao;
          out.push(ins.run(tipo, desc, c.categoria, valor, addMeses(c.vencimento, k - 1), c.cliente_id, c.fornecedor_id, c.observacao).lastInsertRowid);
        }
        return out;
      })();
      res.status(201).json({ ids });
    })
  );

  r.put(
    '/contas/:id',
    exigir('financeiro'),
    h((req, res) => {
      const id = idParam(req);
      const atual = obterConta(id);
      if (atual.status !== 'ABERTA') falha('Só é possível editar contas em aberto');
      if (atual.venda_id) falha('Parcelas de crediário são geradas pela venda e não podem ser editadas');
      const c = lerConta(req.body || {});
      db.prepare('UPDATE contas SET descricao=?, categoria=?, valor=?, vencimento=?, cliente_id=?, fornecedor_id=?, observacao=? WHERE id=?').run(
        c.descricao, c.categoria, c.valor, c.vencimento, c.cliente_id, c.fornecedor_id, c.observacao, id
      );
      res.json(obterConta(id));
    })
  );

  r.post(
    '/contas/:id/baixar',
    exigir('financeiro'),
    h((req, res) => {
      const id = idParam(req);
      const c = obterConta(id);
      if (c.status !== 'ABERTA') falha('Esta conta não está em aberto');
      const b = req.body || {};
      const valor = r2(num(b.valor_pago, 'Valor pago', { min: 0.01, obrigatorio: false, padrao: c.valor }));
      const dt = data(b.data_pagamento, 'Data de pagamento', { obrigatorio: false }) || hoje();
      const forma = b.forma_pagamento ? umDe(String(b.forma_pagamento).toUpperCase(), 'Forma de pagamento', FORMAS_BAIXA) : 'DINHEIRO';
      db.prepare("UPDATE contas SET status='PAGA', valor_pago=?, data_pagamento=?, forma_pagamento=? WHERE id=?").run(valor, dt, forma, id);
      res.json(obterConta(id));
    })
  );

  r.post(
    '/contas/:id/estornar',
    exigir('financeiro'),
    h((req, res) => {
      const id = idParam(req);
      const c = obterConta(id);
      if (c.status !== 'PAGA') falha('Só é possível estornar contas pagas');
      db.prepare("UPDATE contas SET status='ABERTA', valor_pago=NULL, data_pagamento=NULL, forma_pagamento=NULL WHERE id=?").run(id);
      res.json(obterConta(id));
    })
  );

  r.post(
    '/contas/:id/cancelar',
    exigir('financeiro'),
    h((req, res) => {
      const id = idParam(req);
      const c = obterConta(id);
      if (c.status !== 'ABERTA') falha('Só é possível cancelar contas em aberto');
      db.prepare("UPDATE contas SET status='CANCELADA' WHERE id=?").run(id);
      res.json(obterConta(id));
    })
  );

  // ================= PAINEL =================
  r.get(
    '/dashboard',
    exigir('dashboard'),
    h((req, res) => {
      const gerencial = req.pode('relatorios');
      const filtroU = gerencial ? '' : ' AND v.usuario_id = ' + Number(req.usuario.id);
      const hj = hoje();
      const im = inicioMes();
      const amanha = addDias(hj, 1);
      const stTot = db.prepare(
        `SELECT COUNT(*) qtd, COALESCE(SUM(total),0) total FROM vendas v WHERE v.status='CONCLUIDA' AND v.data >= ? AND v.data < ?${filtroU}`
      );
      const ind = (ini) => {
        const t = stTot.get(ini, amanha);
        return { qtd: t.qtd, total: r2(t.total), ticket: t.qtd ? r2(t.total / t.qtd) : 0 };
      };
      const out = { gerencial, hoje: ind(hj), mes: ind(im) };

      const ini30 = addDias(hj, -29);
      const dias = db
        .prepare(
          `SELECT substr(v.data,1,10) dia, COUNT(*) qtd, SUM(total) total FROM vendas v
           WHERE v.status='CONCLUIDA' AND v.data >= ? AND v.data < ?${filtroU} GROUP BY dia`
        )
        .all(ini30, amanha);
      const mapa = Object.fromEntries(dias.map((d) => [d.dia, d]));
      out.grafico = [];
      for (let d = ini30; d <= hj; d = addDias(d, 1)) out.grafico.push({ dia: d, qtd: mapa[d]?.qtd || 0, total: r2(mapa[d]?.total || 0) });

      if (gerencial) {
        const custo = db
          .prepare(`SELECT COALESCE(SUM(${CUSTO_ITEM}),0) c FROM venda_itens i JOIN vendas v ON v.id=i.venda_id WHERE v.status='CONCLUIDA' AND v.data >= ? AND v.data < ?`)
          .get(im, amanha).c;
        const lucro = r2(out.mes.total - custo);
        out.lucro_mes = lucro;
        out.margem_mes = margem(lucro, out.mes.total);
        out.top_produtos = db
          .prepare(
            `SELECT i.produto_id, i.descricao, SUM(i.quantidade) qtd, SUM(${FAT_ITEM}) total FROM venda_itens i JOIN vendas v ON v.id=i.venda_id
             WHERE v.status='CONCLUIDA' AND v.data >= ? AND v.data < ? GROUP BY i.produto_id ORDER BY total DESC LIMIT 5`
          )
          .all(im, amanha)
          .map((p) => ({ ...p, qtd: r3(p.qtd), total: r2(p.total) }));
        out.pagamentos_mes = pagamentosPeriodo(im, hj);
        out.estoque_baixo = db
          .prepare('SELECT id, codigo, nome, unidade, estoque, estoque_minimo FROM produtos WHERE ativo=1 AND estoque <= estoque_minimo ORDER BY (estoque - estoque_minimo) LIMIT 10')
          .all();
      }
      if (req.pode('financeiro')) out.financeiro = resumoContas();
      res.json(out);
    })
  );

  // ================= RELATÓRIOS =================
  r.get(
    '/relatorios/vendas',
    exigir('relatorios'),
    h((req, res) => {
      const p = periodo(req.query);
      const agrupar = req.query.agrupar === 'mes' ? 'mes' : 'dia';
      const chave = agrupar === 'mes' ? 'substr(v.data,1,7)' : 'substr(v.data,1,10)';
      const vendas = db
        .prepare(
          `SELECT ${chave} periodo, COUNT(*) qtd, SUM(v.subtotal) subtotal, SUM(v.desconto) desconto_geral, SUM(v.acrescimo) acrescimo, SUM(v.total) faturamento,
             SUM((SELECT COALESCE(SUM(desconto),0) FROM venda_itens WHERE venda_id=v.id)) desconto_itens,
             SUM((SELECT COALESCE(SUM(quantidade*custo_unit),0) FROM venda_itens WHERE venda_id=v.id)) custo
           FROM vendas v WHERE v.status='CONCLUIDA' AND ${periodoSql()} GROUP BY periodo ORDER BY periodo`
        )
        .all(...argsPeriodo(p));
      const linhas = vendas.map((l) => {
        const faturamento = r2(l.faturamento);
        const custo = r2(l.custo);
        const lucro = r2(faturamento - custo);
        return {
          periodo: l.periodo,
          qtd: l.qtd,
          bruto: r2(l.subtotal + l.desconto_itens),
          descontos: r2(l.desconto_itens + l.desconto_geral),
          acrescimos: r2(l.acrescimo),
          faturamento,
          custo,
          lucro,
          margem: margem(lucro, faturamento),
          ticket: l.qtd ? r2(faturamento / l.qtd) : 0,
        };
      });
      const soma = (k) => r2(linhas.reduce((s, l) => s + l[k], 0));
      const qtd = linhas.reduce((s, l) => s + l.qtd, 0);
      const totais = { qtd, bruto: soma('bruto'), descontos: soma('descontos'), acrescimos: soma('acrescimos'), faturamento: soma('faturamento'), custo: soma('custo'), lucro: soma('lucro') };
      totais.margem = margem(totais.lucro, totais.faturamento);
      totais.ticket = qtd ? r2(totais.faturamento / qtd) : 0;
      const canc = db.prepare(`SELECT COUNT(*) qtd, COALESCE(SUM(total),0) total FROM vendas v WHERE v.status='CANCELADA' AND ${periodoSql()}`).get(...argsPeriodo(p));
      res.json({ ...p, agrupar, linhas, totais, canceladas: { qtd: canc.qtd, total: r2(canc.total) } });
    })
  );

  r.get(
    '/relatorios/produtos',
    exigir('relatorios'),
    h((req, res) => {
      const p = periodo(req.query);
      const linhas = db
        .prepare(
          `SELECT i.produto_id, pr.codigo, i.descricao produto, pr.unidade, c.nome categoria, SUM(i.quantidade) qtd, SUM(${FAT_ITEM}) faturamento, SUM(${CUSTO_ITEM}) custo
           FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos pr ON pr.id=i.produto_id LEFT JOIN categorias c ON c.id=pr.categoria_id
           WHERE v.status='CONCLUIDA' AND ${periodoSql()} GROUP BY i.produto_id ORDER BY faturamento DESC`
        )
        .all(...argsPeriodo(p))
        .map((l) => {
          const faturamento = r2(l.faturamento);
          const custo = r2(l.custo);
          return { ...l, qtd: r3(l.qtd), faturamento, custo, lucro: r2(faturamento - custo), margem: margem(faturamento - custo, faturamento) };
        });
      res.json({ ...p, linhas });
    })
  );

  r.get(
    '/relatorios/categorias',
    exigir('relatorios'),
    h((req, res) => {
      const p = periodo(req.query);
      const linhas = db
        .prepare(
          `SELECT COALESCE(c.nome, 'Sem categoria') categoria, SUM(i.quantidade) qtd, SUM(${FAT_ITEM}) faturamento, SUM(${CUSTO_ITEM}) custo
           FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos pr ON pr.id=i.produto_id LEFT JOIN categorias c ON c.id=pr.categoria_id
           WHERE v.status='CONCLUIDA' AND ${periodoSql()} GROUP BY c.id ORDER BY faturamento DESC`
        )
        .all(...argsPeriodo(p));
      const total = linhas.reduce((s, l) => s + l.faturamento, 0);
      res.json({
        ...p,
        linhas: linhas.map((l) => {
          const faturamento = r2(l.faturamento);
          const custo = r2(l.custo);
          return { ...l, qtd: r3(l.qtd), faturamento, custo, lucro: r2(faturamento - custo), margem: margem(faturamento - custo, faturamento), participacao: total ? r2((l.faturamento / total) * 100) : 0 };
        }),
      });
    })
  );

  r.get(
    '/relatorios/pagamentos',
    exigir('relatorios'),
    h((req, res) => {
      const p = periodo(req.query);
      res.json({ ...p, linhas: pagamentosPeriodo(p.ini, p.fim) });
    })
  );

  r.get(
    '/relatorios/operadores',
    exigir('relatorios'),
    h((req, res) => {
      const p = periodo(req.query);
      const linhas = db
        .prepare(
          `SELECT u.id usuario_id, u.nome operador,
             SUM(v.status='CONCLUIDA') qtd, COALESCE(SUM(CASE WHEN v.status='CONCLUIDA' THEN v.total END),0) total,
             SUM(v.status='CANCELADA') canceladas, COALESCE(SUM(CASE WHEN v.status='CONCLUIDA' THEN v.desconto END),0) descontos
           FROM vendas v JOIN usuarios u ON u.id=v.usuario_id WHERE ${periodoSql()} GROUP BY u.id ORDER BY total DESC`
        )
        .all(...argsPeriodo(p))
        .map((l) => ({ ...l, total: r2(l.total), descontos: r2(l.descontos), ticket: l.qtd ? r2(l.total / l.qtd) : 0 }));
      res.json({ ...p, linhas });
    })
  );

  r.get(
    '/relatorios/estoque',
    exigir('relatorios'),
    h((req, res) => {
      const linhas = db
        .prepare(
          `SELECT p.id, p.codigo, p.nome, c.nome categoria, p.unidade, p.estoque, p.estoque_minimo, p.preco_custo, p.preco_venda
           FROM produtos p LEFT JOIN categorias c ON c.id=p.categoria_id WHERE p.ativo=1 ORDER BY p.nome`
        )
        .all()
        .map((l) => ({
          ...l,
          valor_custo: r2(Math.max(l.estoque, 0) * l.preco_custo),
          valor_venda: r2(Math.max(l.estoque, 0) * l.preco_venda),
          abaixo_minimo: l.estoque <= l.estoque_minimo,
        }));
      const totais = {
        itens: linhas.length,
        valor_custo: r2(linhas.reduce((s, l) => s + l.valor_custo, 0)),
        valor_venda: r2(linhas.reduce((s, l) => s + l.valor_venda, 0)),
        abaixo_minimo: linhas.filter((l) => l.abaixo_minimo).length,
      };
      res.json({ linhas, totais });
    })
  );

  r.get(
    '/relatorios/fluxo',
    exigir('financeiro'),
    h((req, res) => {
      const p = periodo(req.query);
      const dias = {};
      const dia = (d) => (dias[d] ??= { data: d, vendas: 0, recebimentos: 0, pagamentos: 0 });
      // Vendas fora do crediário, já descontado o troco.
      for (const l of db
        .prepare(
          `SELECT substr(v.data,1,10) d, SUM(pg.valor) valor FROM venda_pagamentos pg JOIN vendas v ON v.id=pg.venda_id
           WHERE v.status='CONCLUIDA' AND pg.forma <> 'CREDIARIO' AND ${periodoSql()} GROUP BY d`
        )
        .all(...argsPeriodo(p)))
        dia(l.d).vendas += l.valor;
      for (const l of db
        .prepare(`SELECT substr(v.data,1,10) d, SUM(v.troco) troco FROM vendas v WHERE v.status='CONCLUIDA' AND ${periodoSql()} GROUP BY d`)
        .all(...argsPeriodo(p)))
        dia(l.d).vendas -= l.troco;
      for (const l of db
        .prepare("SELECT data_pagamento d, tipo, SUM(valor_pago) valor FROM contas WHERE status='PAGA' AND data_pagamento >= ? AND data_pagamento <= ? GROUP BY d, tipo")
        .all(p.ini, p.fim))
        dia(l.d)[l.tipo === 'RECEBER' ? 'recebimentos' : 'pagamentos'] += l.valor;

      let acumulado = 0;
      const linhas = Object.values(dias)
        .sort((a, b) => a.data.localeCompare(b.data))
        .map((l) => {
          const entradas = r2(l.vendas + l.recebimentos);
          const saidas = r2(l.pagamentos);
          const saldo = r2(entradas - saidas);
          acumulado = r2(acumulado + saldo);
          return { data: l.data, vendas: r2(l.vendas), recebimentos: r2(l.recebimentos), entradas, saidas, saldo, acumulado };
        });
      const soma = (k) => r2(linhas.reduce((s, l) => s + l[k], 0));
      res.json({ ...p, linhas, totais: { vendas: soma('vendas'), recebimentos: soma('recebimentos'), entradas: soma('entradas'), saidas: soma('saidas'), saldo: soma('saldo') } });
    })
  );
}

/** Totais por forma de pagamento; o dinheiro já vem sem o troco. */
function pagamentosPeriodo(ini, fim) {
  const args = argsPeriodo({ ini, fim });
  const linhas = db
    .prepare(
      `SELECT pg.forma, COUNT(DISTINCT pg.venda_id) qtd, SUM(pg.valor) total FROM venda_pagamentos pg JOIN vendas v ON v.id=pg.venda_id
       WHERE v.status='CONCLUIDA' AND ${periodoSql()} GROUP BY pg.forma ORDER BY total DESC`
    )
    .all(...args);
  const troco = db.prepare(`SELECT COALESCE(SUM(troco),0) t FROM vendas v WHERE v.status='CONCLUIDA' AND ${periodoSql()}`).get(...args).t;
  const out = linhas.map((l) => ({ ...l, total: r2(l.forma === 'DINHEIRO' ? l.total - troco : l.total) }));
  const soma = out.reduce((s, l) => s + l.total, 0);
  return out.map((l) => ({ ...l, participacao: soma ? r2((l.total / soma) * 100) : 0 }));
}

function resumoContas() {
  const hj = hoje();
  const em7 = addDias(hj, 7);
  const out = {};
  for (const tipo of ['RECEBER', 'PAGAR']) {
    const q = (cond, ...a) => {
      const r = db.prepare(`SELECT COUNT(*) qtd, COALESCE(SUM(valor),0) total FROM contas WHERE tipo=? AND status='ABERTA' ${cond}`).get(tipo, ...a);
      return { qtd: r.qtd, total: r2(r.total) };
    };
    out[tipo.toLowerCase()] = {
      aberto: q(''),
      vencido: q('AND vencimento < ?', hj),
      hoje: q('AND vencimento = ?', hj),
      proximos7: q('AND vencimento > ? AND vencimento <= ?', hj, em7),
    };
  }
  return out;
}
