// Loja de demonstração (SaaS): criação, dados de exemplo e recriação diária às 04:00 de São Paulo.
import bcrypt from 'bcryptjs';
import { SAAS, DEMO_APELIDO } from './modo.js';
import { central, lojaPorApelido, validarApelido } from './central.js';
import { criarBancoLoja, usarLoja, senhaTemp } from './lojas.js';
import { bancoAtual } from './db.js';
import { r2, r3, addDias, HttpError } from './util.js';

const HORA_RECRIACAO = 4;
const FUSO = 'America/Sao_Paulo';

// Apelido da demo inválido ou reservado (ex.: www, painel): recusa a partida com uma mensagem clara.
if (SAAS && DEMO_APELIDO) {
  try {
    validarApelido(DEMO_APELIDO);
  } catch (e) {
    throw new Error(`DEMO_APELIDO inválido ("${DEMO_APELIDO}"): ${e.message}`);
  }
}

/** Acima deste tamanho de banco a demo só aceita leituras até a próxima recriação (protege o disco das lojas reais). */
const LIMITE_DEMO_BYTES = 50 * 1024 * 1024;
let limiteDemo = LIMITE_DEMO_BYTES;
/** Só para testes: troca o limite (sem argumento, volta ao padrão). */
export const _definirLimiteDemoParaTeste = (bytes = LIMITE_DEMO_BYTES) => {
  limiteDemo = bytes;
};

/** A loja é a de demonstração? */
export const ehDemo = (loja) => !!DEMO_APELIDO && String(loja?.apelido ?? '').toLowerCase() === DEMO_APELIDO;

const NA_DEMO = 'Indisponível na demonstração';
const BLOQUEADAS = [
  [['POST'], /^\/api\/auth\/senha$/],
  [['POST', 'PUT', 'DELETE'], /^\/api\/usuarios(\/.*)?$/],
  [['PUT'], /^\/api\/config$/],
  [['POST'], /^\/api\/backup\/agora$/],
  [['GET'], /^\/api\/backup$/],
  [['POST'], /^\/api\/vendas\/[^/]+\/nfce(\/(cancelar|consultar))?$/],
  [['POST'], /^\/api\/fiscal\/xml\/buscar$/],
];

/** Middleware: na loja demo, recusa as rotas que mexeriam em acesso, configuração, backup ou fiscal. */
export function bloquearNaDemo(req, _res, next) {
  if (req.painel || !ehDemo(req.loja)) return next();
  const p = req.path.toLowerCase().replace(/(.)\/+$/, '$1'); // as rotas do Express não diferenciam maiúsculas
  if (BLOQUEADAS.some(([metodos, re]) => metodos.includes(req.method) && re.test(p))) return next(new HttpError(403, NA_DEMO));
  // Demo cheia: só leituras e o login (que grava quase nada) até a recriação.
  const livre = req.method === 'GET' || req.method === 'HEAD' || (req.method === 'POST' && p === '/api/auth/login');
  if (!livre && tamanhoBanco() > limiteDemo) return next(new HttpError(403, NA_DEMO));
  next();
}

/** Tamanho do banco da requisição em bytes (PRAGMAs, sem ler o arquivo). Sem banco no contexto: 0. */
function tamanhoBanco() {
  let conn;
  try {
    conn = bancoAtual();
  } catch {
    return 0;
  }
  return conn.pragma('page_count', { simple: true }) * conn.pragma('page_size', { simple: true });
}

/** Cria a loja demo (central + banco + dados) se ainda não existir. */
export function garantirDemo() {
  if (!DEMO_APELIDO) throw new Error('DEMO_APELIDO não definida');
  const existente = lojaPorApelido(DEMO_APELIDO);
  if (existente) return { id: existente.id, criada: false };
  const id = Number(
    central()
      .prepare("INSERT INTO lojas (apelido, nome, status, criada_em) VALUES (?, 'Loja de Demonstração', 'ativa', ?)")
      .run(DEMO_APELIDO, new Date().toISOString()).lastInsertRowid
  );
  criarBancoLoja(id, { empresa: { empresa_nome: 'Mercadinho Exemplo LTDA', empresa_fantasia: 'Mercadinho Exemplo' }, admin: { nome: 'Administrador', login: 'admin' } });
  // Banco recém-criado por nós: recebe a marca antes da primeira recriação.
  const uso = usarLoja(id);
  try {
    uso.conn.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('demo_loja', '1')").run();
  } finally {
    uso.liberar();
  }
  recriarLojaDemo(id);
  central().prepare('UPDATE lojas SET admin_usuario_id = ? WHERE id = ?').run(ID_ADMIN, id);
  return { id, criada: true };
}

/** Recria a loja demo (pelo apelido em DEMO_APELIDO). */
export function recriarDemo() {
  const loja = DEMO_APELIDO ? lojaPorApelido(DEMO_APELIDO) : null;
  if (!loja) throw new Error('Loja de demonstração não encontrada');
  recriarLojaDemo(loja.id);
}

/**
 * Apaga e semeia de novo o banco da loja `id`, numa única transação na conexão aberta.
 * Recusa um banco com usuários e sem a marca `demo_loja` (nunca apaga uma loja real).
 */
export function recriarLojaDemo(id) {
  const uso = usarLoja(id);
  try {
    const conn = uso.conn;
    const marca = conn.prepare("SELECT valor FROM config WHERE chave = 'demo_loja'").get()?.valor;
    if (marca !== '1' && conn.prepare('SELECT COUNT(*) n FROM usuarios').get().n > 0)
      throw new Error(`Loja ${id} sem a marca demo_loja: recriação recusada`);

    // Hash fora da transação (bcrypt é lento); as senhas da demo são públicas, a do admin não é mostrada.
    const senhas = { demo: bcrypt.hashSync('demo', 10), caixa: bcrypt.hashSync('caixa', 10), admin: bcrypt.hashSync(senhaTemp(), 10) };
    const tabelas = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('config', 'sqlite_sequence') AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((t) => t.name);

    // Âncora dos dados de exemplo (hora local, como agora()): tomada depois do bcrypt, logo antes da transação.
    const momento = new Date();
    // PRAGMA foreign_keys não muda dentro de transação: desliga antes e religa no finally.
    conn.pragma('foreign_keys = OFF');
    try {
      conn.transaction(() => {
        for (const t of tabelas) conn.prepare(`DELETE FROM "${t}"`).run();
        if (conn.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) conn.prepare('DELETE FROM sqlite_sequence').run();
        const cfg = conn.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)');
        cfg.run('empresa_nome', 'Mercadinho Exemplo LTDA');
        cfg.run('empresa_fantasia', 'Mercadinho Exemplo');
        cfg.run('empresa_endereco', 'Rua do Exemplo, 100 - Centro - São Paulo/SP');
        cfg.run('demo_loja', '1');
        cfg.run('demo_recriada_em', momento.toISOString());
        semear(conn, senhas, momento);
      })();
      // Devolve ao disco o espaço do que o visitante gravou (DELETE não encolhe o arquivo) e esvazia o WAL.
      conn.exec('VACUUM');
      conn.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      conn.pragma('foreign_keys = ON');
    }
  } finally {
    uso.liberar();
  }
}

// ---------- Dados de exemplo ----------
// Ids fixos: um token emitido antes da recriação continua apontando para o mesmo usuário.
const ID_ADMIN = 1;
const ID_DEMO = 2;
const ID_CAIXA = 3;

// [nome, categoria, unidade, custo, venda, estoque inicial, mínimo]
const PRODUTOS = [
  ['Refrigerante Cola 2L', 'Bebidas', 'UN', 6.2, 9.99, 90, 12],
  ['Refrigerante Guaraná 2L', 'Bebidas', 'UN', 5.6, 8.99, 80, 12],
  ['Água Mineral 500ml', 'Bebidas', 'UN', 0.9, 2.5, 150, 24],
  ['Suco de Uva Integral 1L', 'Bebidas', 'UN', 7.5, 12.9, 40, 6],
  ['Cerveja Lata 350ml', 'Bebidas', 'UN', 2.9, 4.79, 160, 24],
  ['Arroz Branco Tipo 1 5kg', 'Mercearia', 'UN', 19.5, 27.9, 50, 10],
  ['Feijão Carioca 1kg', 'Mercearia', 'UN', 5.8, 8.49, 60, 10],
  ['Açúcar Refinado 1kg', 'Mercearia', 'UN', 3.6, 5.29, 50, 10],
  ['Café Torrado e Moído 500g', 'Mercearia', 'UN', 14.0, 21.9, 45, 8],
  ['Óleo de Soja 900ml', 'Mercearia', 'UN', 5.9, 8.79, 50, 10],
  ['Macarrão Espaguete 500g', 'Mercearia', 'UN', 3.1, 4.99, 70, 12],
  ['Farinha de Trigo 1kg', 'Mercearia', 'UN', 3.9, 5.99, 12, 8],
  ['Molho de Tomate 340g', 'Mercearia', 'UN', 1.8, 2.99, 80, 12],
  ['Leite Integral 1L', 'Laticínios', 'UN', 3.9, 5.49, 120, 24],
  ['Manteiga 200g', 'Laticínios', 'UN', 8.5, 12.9, 30, 6],
  ['Iogurte Natural 170g', 'Laticínios', 'UN', 1.9, 3.49, 50, 10],
  ['Queijo Muçarela Fatiado 150g', 'Laticínios', 'UN', 7.2, 10.9, 35, 6],
  ['Pão de Forma 500g', 'Padaria', 'UN', 5.5, 8.99, 40, 8],
  ['Biscoito Recheado 130g', 'Padaria', 'UN', 1.7, 2.99, 90, 12],
  ['Bolo Pronto de Chocolate 300g', 'Padaria', 'UN', 6.0, 9.9, 10, 4],
  ['Detergente Líquido 500ml', 'Limpeza', 'UN', 1.7, 2.99, 80, 12],
  ['Sabão em Pó 1kg', 'Limpeza', 'UN', 9.9, 15.9, 14, 6],
  ['Água Sanitária 1L', 'Limpeza', 'UN', 2.4, 4.29, 50, 10],
  ['Esponja de Louça (3 un.)', 'Limpeza', 'UN', 2.2, 3.99, 45, 8],
  ['Sabonete 85g', 'Higiene', 'UN', 1.4, 2.79, 100, 20],
  ['Papel Higiênico (4 rolos)', 'Higiene', 'UN', 4.8, 7.49, 60, 12],
  ['Creme Dental 90g', 'Higiene', 'UN', 2.6, 4.49, 60, 12],
  ['Banana Prata', 'Hortifrúti', 'KG', 3.2, 6.99, 60, 5],
  ['Tomate Italiano', 'Hortifrúti', 'KG', 4.5, 8.99, 20, 5],
  ['Batata Inglesa', 'Hortifrúti', 'KG', 3.0, 5.99, 50, 5],
];

const CLIENTES = [
  ['Maria da Silva', '123.456.789-09', '(11) 98888-7777', 'maria@exemplo.com', 'Rua das Flores, 100', 500],
  ['José Santos', '987.654.321-00', '(11) 97777-6666', 'jose@exemplo.com', 'Av. Brasil, 2500', 300],
  ['Padaria Pão Quente ME', '11.222.333/0001-81', '(11) 3222-1111', 'compras@paoquente.com', 'Rua do Comércio, 45', 1000],
];
const FORNECEDORES = [
  ['Distribuidora Exemplo LTDA', '12.345.678/0001-90', 'João', '(11) 3333-4444', 'vendas@distribuidora.com', 'Av. Central, 500'],
  ['Hortifrúti Bom Preço LTDA', '23.456.789/0001-01', 'Ana', '(11) 3444-5555', 'pedidos@bompreco.com', 'Ceasa, Box 12'],
];
const FORMAS = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO'];
const DIAS = 30;

/** Sequência pseudoaleatória fixa (mulberry32): os mesmos números a cada recriação. */
function sequencia(semente) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Código de barras EAN-13 fictício (prefixo 789) com dígito verificador válido. */
function ean13(n) {
  const base = '7891000' + String(n).padStart(5, '0');
  const soma = [...base].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return base + ((10 - (soma % 10)) % 10);
}

const p2 = (n) => String(n).padStart(2, '0');
/** Segundos desde a meia-noite -> 'HH:MM:SS'. */
const hms = (s) => `${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`;
/** Dia local 'YYYY-MM-DD' (o mesmo critério de hoje() e agora()). */
const diaLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/**
 * Usuários, cadastros e vendas relativos a `momento` (a recriação): um caixa FECHADO por dia nos 30 dias
 * anteriores e outro no próprio dia, com vendas entre 00:05 e 5 minutos antes de `momento` (nunca no futuro).
 */
function semear(conn, senhas, momento) {
  const rnd = sequencia(20261201);
  const int = (n) => Math.floor(rnd() * n);
  const diaHoje = diaLocal(momento);
  const criado = `${addDias(diaHoje, -DIAS - 1)} 08:00:00`;

  const insU = conn.prepare(
    'INSERT INTO usuarios (id, nome, login, senha_hash, perfil, ativo, criado_em, trocar_senha) VALUES (?,?,?,?,?,1,?,0)'
  );
  insU.run(ID_ADMIN, 'Administrador', 'admin', senhas.admin, 'admin', criado);
  insU.run(ID_DEMO, 'Visitante Demo', 'demo', senhas.demo, 'gerente', criado);
  insU.run(ID_CAIXA, 'Operador de Caixa', 'caixa', senhas.caixa, 'caixa', criado);

  const catId = {};
  const insCat = conn.prepare('INSERT INTO categorias (nome) VALUES (?)');
  for (const c of [...new Set(PRODUTOS.map((p) => p[1]))]) catId[c] = Number(insCat.run(c).lastInsertRowid);

  const insFor = conn.prepare('INSERT INTO fornecedores (nome, cnpj, contato, telefone, email, endereco) VALUES (?,?,?,?,?,?)');
  const fornecedores = FORNECEDORES.map((f) => Number(insFor.run(...f).lastInsertRowid));
  const insCli = conn.prepare('INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, limite_credito) VALUES (?,?,?,?,?,?)');
  const clientes = CLIENTES.map((c) => Number(insCli.run(...c).lastInsertRowid));

  const insP = conn.prepare(
    'INSERT INTO produtos (codigo, codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo) VALUES (?,?,?,?,?,?,?,?,?,1)'
  );
  const insEnt = conn.prepare(
    "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, fornecedor_id, usuario_id, data) VALUES (?, 'ENTRADA', ?, ?, ?, 'Estoque inicial', ?, ?, ?)"
  );
  const produtos = PRODUTOS.map(([nome, cat, un, custo, venda, est, min], i) => {
    // Hortifrúti é pesado na balança: sem código de barras.
    const barras = un === 'KG' ? null : ean13(i + 1);
    const id = Number(insP.run(String(i + 1).padStart(4, '0'), barras, nome, catId[cat], un, custo, venda, est, min).lastInsertRowid);
    insEnt.run(id, est, est, custo, cat === 'Hortifrúti' ? fornecedores[1] : fornecedores[0], ID_DEMO, criado);
    return { id, nome, un, custo, venda, estoque: est };
  });

  const insCaixa = conn.prepare(
    "INSERT INTO caixas (usuario_id, abertura, fechamento, valor_inicial, valor_informado, valor_esperado, diferenca, status) VALUES (?,?,?,?,?,?,0,'FECHADO')"
  );
  const insVenda = conn.prepare(
    "INSERT INTO vendas (caixa_id, usuario_id, cliente_id, data, subtotal, desconto, acrescimo, total, valor_pago, troco, status) VALUES (?,?,?,?,?,0,0,?,?,?,'CONCLUIDA')"
  );
  const insItem = conn.prepare(
    'INSERT INTO venda_itens (venda_id, produto_id, descricao, quantidade, preco_unit, custo_unit, desconto, total) VALUES (?,?,?,?,?,?,0,?)'
  );
  const insMov = conn.prepare(
    "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, venda_id, usuario_id, data) VALUES (?, 'VENDA', ?, ?, ?, ?, ?, ?, ?)"
  );
  const insPag = conn.prepare('INSERT INTO venda_pagamentos (venda_id, forma, valor) VALUES (?,?,?)');
  const upEst = conn.prepare('UPDATE produtos SET estoque = ? WHERE id = ?');
  const upCaixa = conn.prepare('UPDATE caixas SET valor_informado = ?, valor_esperado = ? WHERE id = ?');
  const VALOR_INICIAL = 100;

  /** Um caixa FECHADO do usuário `caixa` no `dia`, com uma venda em cada horário (segundos, em ordem). */
  const diaDeVendas = (dia, abertura, fechamento, horarios) => {
    const caixaId = Number(
      insCaixa.run(ID_CAIXA, `${dia} ${hms(abertura)}`, `${dia} ${hms(fechamento)}`, VALOR_INICIAL, VALOR_INICIAL, VALOR_INICIAL).lastInsertRowid
    );
    let dinheiro = 0;
    for (const seg of horarios) {
      const data = `${dia} ${hms(seg)}`;
      const itens = [];
      for (let k = 1 + int(4); k > 0; k--) {
        const p = produtos[int(produtos.length)];
        if (itens.some((i) => i.p === p)) continue;
        const qtd = p.un === 'KG' ? r3((1 + int(8)) * 0.25) : 1 + int(3);
        if (p.estoque < qtd) continue;
        itens.push({ p, qtd, total: r2(qtd * p.venda) });
      }
      // Sorteados sem estoque: leva 1 unidade do primeiro produto que tiver (toda venda tem item).
      if (!itens.length) {
        const p = produtos.find((x) => x.estoque >= 1);
        if (!p) continue;
        itens.push({ p, qtd: 1, total: r2(p.venda) });
      }
      const total = r2(itens.reduce((s, i) => s + i.total, 0));
      const forma = FORMAS[int(FORMAS.length)];
      const pago = forma === 'DINHEIRO' ? Math.ceil(total / 10) * 10 : total;
      const troco = r2(pago - total);
      if (forma === 'DINHEIRO') dinheiro = r2(dinheiro + pago - troco);
      const cliente = int(5) === 0 ? clientes[int(clientes.length)] : null;
      const vendaId = Number(insVenda.run(caixaId, ID_CAIXA, cliente, data, total, total, pago, troco).lastInsertRowid);
      for (const { p, qtd, total: t } of itens) {
        insItem.run(vendaId, p.id, p.nome, qtd, p.venda, p.custo, t);
        p.estoque = r3(p.estoque - qtd);
        upEst.run(p.estoque, p.id);
        insMov.run(p.id, -qtd, p.estoque, p.custo, `Venda #${vendaId}`, vendaId, ID_CAIXA, data);
      }
      insPag.run(vendaId, forma, pago);
    }
    const esperado = r2(VALOR_INICIAL + dinheiro);
    upCaixa.run(esperado, esperado, caixaId);
  };

  // Dias anteriores: caixa das 08:00 às 18:30, de 1 a 4 vendas entre 08:30 e 17:59.
  for (let d = DIAS; d >= 1; d--) {
    const horarios = Array.from({ length: 1 + int(4) }, () => (510 + int(570)) * 60).sort((a, b) => a - b);
    diaDeVendas(addDias(diaHoje, -d), 8 * 3600, 18 * 3600 + 1800, horarios);
  }

  // Hoje (o painel abre com vendas do dia e do mês): de 2 a 4 vendas entre 00:05 e 5 minutos antes da
  // recriação. Logo depois da meia-noite a janela vira 00:00 até agora; nunca fica no futuro.
  const agoraSeg = momento.getHours() * 3600 + momento.getMinutes() * 60 + momento.getSeconds();
  let ini = 300;
  let fim = agoraSeg - 300;
  if (fim < ini + 60) [ini, fim] = [0, agoraSeg];
  const horarios = Array.from({ length: 2 + int(3) }, () => ini + int(fim - ini + 1)).sort((a, b) => a - b);
  diaDeVendas(diaHoje, ini, Math.min(agoraSeg, horarios.at(-1) + 60), horarios);
}

// ---------- Agendamento ----------
const fmtSP = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });

/** Data (YYYY-MM-DD) e hora em São Paulo, sem depender do TZ do servidor. */
function emSaoPaulo(d) {
  const p = Object.fromEntries(fmtSP.formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}

/** É hora de recriar? Depois das 04:00 de São Paulo e se a última recriação foi num dia anterior. */
export function proximaRecriacao(agora, ultima) {
  if (!ultima) return true;
  const atual = emSaoPaulo(agora);
  return atual.hora >= HORA_RECRIACAO && emSaoPaulo(new Date(ultima)).dia < atual.dia;
}

/** Data da última recriação gravada no banco da demo. */
function ultimaRecriacao(id) {
  const uso = usarLoja(id);
  try {
    return uso.conn.prepare("SELECT valor FROM config WHERE chave = 'demo_recriada_em'").get()?.valor ?? null;
  } finally {
    uso.liberar();
  }
}

/** Na partida (SaaS com DEMO_APELIDO): garante a demo e agenda a recriação diária. Erros só vão para o log. */
export function iniciarDemo() {
  if (!SAAS || !DEMO_APELIDO) return;
  try {
    const { criada } = garantirDemo();
    if (criada) console.log(`  [DEMO] loja de demonstração "${DEMO_APELIDO}" criada`);
  } catch (e) {
    console.error('  [DEMO] falha ao criar a loja de demonstração:', e.message);
  }
  const verificar = () => {
    try {
      const loja = lojaPorApelido(DEMO_APELIDO);
      if (!loja || !proximaRecriacao(new Date(), ultimaRecriacao(loja.id))) return;
      recriarLojaDemo(loja.id);
      console.log('  [DEMO] loja de demonstração recriada');
    } catch (e) {
      console.error('  [DEMO] falha ao recriar a loja de demonstração:', e.message);
    }
  };
  setTimeout(verificar, 15_000).unref();
  setInterval(verificar, 10 * 60_000).unref();
}
