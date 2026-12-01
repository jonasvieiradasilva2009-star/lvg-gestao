// Login, usuários, configurações, backup, categorias, produtos, clientes e fornecedores.
import bcrypt from 'bcryptjs';
import { db, sa, lerConfig, CONFIG_PADRAO } from '../db.js';
import { gerarToken, exigir, permissoesDe, extrasDe, gerarLiberacao, LIBERACAO_SEGUNDOS, MODULOS_EXTRAS } from '../auth.js';
import { h, falha, HttpError, num, int, idOpc, texto, umDe, r2, r3, agora, bool, validarNovaSenha } from '../util.js';
import { fazerBackup, listarBackups, pastaBackup, validarPasta } from '../backup.js';
import { MODO, SAAS, DEMO_WHATSAPP } from '../modo.js';
import { ehDemo } from '../demo.js';
import { tocarAcesso } from '../central.js';

/** CSOSN aceitos para Simples Nacional / MEI (CRT 1 e 4). */
export const CSOSN = ['101', '102', '103', '201', '202', '203', '300', '400', '500', '900'];
export const ORIGENS = ['0', '1', '2', '3', '4', '5', '6', '7', '8'];
export const UNIDADES = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC'];
const PERFIS = ['admin', 'gerente', 'caixa'];

function lerExtras(v) {
  if (v === undefined || v === null) return '[]';
  if (!Array.isArray(v)) falha('Permissões extras inválidas');
  for (const p of v) if (!(p in MODULOS_EXTRAS)) falha(`Permissão desconhecida: ${p}`);
  return JSON.stringify([...new Set(v)]);
}

const publicoUsuario = (u) => ({ id: u.id, nome: u.nome, login: u.login, perfil: u.perfil, trocar_senha: !!u.trocar_senha });

// ---------- Limite de tentativas de login ----------
const tentativas = new Map(); // chave -> { erros, bloqueadoAte }
const MAX_ERROS = 5;
const BLOQUEIO_MS = 5 * 60 * 1000;

/** Remove entradas vencidas e limita o tamanho do mapa (descarta as mais antigas). */
export function podarTentativas(mapa, max = 10000) {
  const t = Date.now();
  for (const [k, v] of mapa) if (v.bloqueadoAte <= t && t - (v.ultimo ?? 0) > BLOQUEIO_MS) mapa.delete(k);
  while (mapa.size > max) mapa.delete(mapa.keys().next().value);
}
export const marcar = (erros, bloqueadoAte) => ({ erros, bloqueadoAte, ultimo: Date.now() });

export function rotasPublicas(r) {
  // Usado pelo monitoramento (Cloudflare, scripts) para saber se o sistema está no ar.
  r.get('/saude', (_req, res) => res.json({ ok: true, versao: process.env.npm_package_version || null, hora: agora() }));

  // Nome da loja para a tela de login.
  r.get('/loja', (req, res) => {
    const cfg = lerConfig();
    // Só a loja demo ganha estes campos (faixa de demonstração na tela).
    const demo = ehDemo(req.loja) ? { demo: true, whatsapp: DEMO_WHATSAPP || null } : {};
    res.json({ nome: cfg.empresa_nome, fantasia: cfg.empresa_fantasia, modo: MODO, ...demo });
  });

  r.post(
    '/auth/login',
    h((req, res) => {
      const login = texto(req.body?.login, 'Login', { obrigatorio: true, max: 60 });
      const senha = String(req.body?.senha ?? '');
      if (!senha) falha('Senha é obrigatória');
      const chave = `${req.loja.id}|` + login.toLowerCase() + '|' + (req.ip || '');
      podarTentativas(tentativas);
      const t = tentativas.get(chave);
      if (t && t.bloqueadoAte > Date.now()) {
        const min = Math.ceil((t.bloqueadoAte - Date.now()) / 60000);
        throw new HttpError(429, `Muitas tentativas. Tente novamente em ${min} minuto(s).`);
      }
      const u = db.prepare('SELECT * FROM usuarios WHERE login = ?').get(login);
      if (!u || !bcrypt.compareSync(senha, u.senha_hash)) {
        const erros = (t && t.bloqueadoAte <= Date.now() && t.bloqueadoAte ? 0 : t?.erros || 0) + 1;
        tentativas.set(chave, marcar(erros, erros >= MAX_ERROS ? Date.now() + BLOQUEIO_MS : 0));
        throw new HttpError(401, 'Login ou senha inválidos');
      }
      if (!u.ativo) throw new HttpError(401, 'Usuário inativo');
      tentativas.delete(chave);
      if (SAAS) {
        try {
          tocarAcesso(req.loja.id);
        } catch (e) {
          console.error('  [ACESSO] falha ao registrar o último acesso:', e.message);
        }
      }
      res.json({ token: gerarToken(u, req.loja.id), usuario: publicoUsuario(u), permissoes: permissoesDe(u), modulos: MODULOS_EXTRAS });
    })
  );
}

// ---------- Helpers de CRUD ----------
function obter(tabela, id, nome) {
  const row = db.prepare(`SELECT * FROM ${tabela} WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, `${nome} não encontrado(a)`);
  return row;
}
const idParam = (req) => int(req.params.id, 'ID', { min: 1 });

export function lerProduto(b) {
  const p = {
    codigo: texto(b.codigo, 'Código', { max: 30 }),
    codigo_barras: texto(b.codigo_barras, 'Código de barras', { max: 30 }) || null,
    nome: texto(b.nome, 'Nome', { obrigatorio: true, max: 120 }),
    categoria_id: idOpc(b.categoria_id, 'Categoria'),
    unidade: umDe(String(b.unidade || 'UN').toUpperCase(), 'Unidade', UNIDADES),
    preco_custo: r2(num(b.preco_custo, 'Preço de custo', { min: 0, obrigatorio: false })),
    preco_venda: r2(num(b.preco_venda, 'Preço de venda', { min: 0 })),
    estoque_minimo: r3(num(b.estoque_minimo, 'Estoque mínimo', { min: 0, obrigatorio: false })),
    ativo: b.ativo === undefined ? 1 : bool(b.ativo) ? 1 : 0,
    ncm: String(b.ncm ?? '').replace(/\D/g, '') || null,
    aliquota_imposto:
      b.aliquota_imposto === undefined || b.aliquota_imposto === null || b.aliquota_imposto === '' ? null : r2(num(b.aliquota_imposto, 'Alíquota de imposto', { min: 0, max: 100 })),
  };
  if (p.ncm && p.ncm.length !== 8) falha('NCM deve ter 8 dígitos');
  p.csosn = b.csosn === undefined || b.csosn === null || b.csosn === '' ? null : umDe(String(b.csosn), 'CSOSN', CSOSN);
  p.cfop = String(b.cfop ?? '').replace(/\D/g, '') || null;
  if (p.cfop && !/^5\d{3}$/.test(p.cfop)) falha('CFOP inválido (venda ao consumidor dentro do estado começa com 5, ex.: 5102)');
  p.origem = b.origem === undefined || b.origem === null || b.origem === '' ? null : umDe(String(b.origem), 'Origem', ORIGENS);
  if (p.categoria_id) obter('categorias', p.categoria_id, 'Categoria');
  return p;
}

export function proximoCodigo() {
  const n = db.prepare("SELECT MAX(CAST(codigo AS INTEGER)) m FROM produtos WHERE codigo GLOB '[0-9]*' AND codigo NOT GLOB '*[^0-9]*'").get().m || 0;
  return String(n + 1).padStart(4, '0');
}

// ---------- Importação de produtos por planilha ----------
const SINONIMOS_UNIDADE = { UND: 'UN', UNID: 'UN', UNIDADE: 'UN', U: 'UN', KILO: 'KG', QUILO: 'KG', KGS: 'KG', LT: 'L', LTS: 'L', LITRO: 'L', MT: 'M', METRO: 'M', CAIXA: 'CX', PECA: 'PC', PCA: 'PC', GR: 'G', GRAMA: 'G' };
const vazio = (v) => v === undefined || v === null || String(v).trim() === '';

function unidadeImport(v) {
  const u = sa(v).toUpperCase().replace(/[^A-Z]/g, '');
  const final = SINONIMOS_UNIDADE[u] || u;
  if (!UNIDADES.includes(final)) falha(`Unidade "${v}" inválida (use ${UNIDADES.join(', ')})`);
  return final;
}
function simNao(v) {
  const s = sa(v).trim();
  if (['1', 'sim', 's', 'true', 'ativo', 'x', 'yes', 'y'].includes(s)) return 1;
  if (['0', 'nao', 'n', 'false', 'inativo', 'no'].includes(s)) return 0;
  falha(`Valor "${v}" inválido para Ativo (use Sim ou Não)`);
}
const SIMULACAO = Symbol('simulacao');

/**
 * Cria ou atualiza produtos a partir de linhas de planilha.
 * O produto existente é localizado pelo código interno e, se não houver, pelo código de barras.
 * Campos vazios mantêm o valor atual. Estoque informado vira ENTRADA (novo) ou AJUSTE (existente).
 * Com simular=true nada é gravado: tudo roda numa transação desfeita no final.
 */
export function importarProdutos(lista, { atualizar = true, simular = false } = {}, usuarioId) {
  const res = { criados: 0, atualizados: 0, ignorados: 0, erros: 0, categorias_novas: 0, linhas: [] };
  const negativo = lerConfig().permitir_estoque_negativo === '1';
  const executar = db.transaction(() => {
    const cats = new Map(db.prepare('SELECT id, nome FROM categorias').all().map((c) => [sa(c.nome).trim(), c.id]));
    const vistos = new Map();
    const dt = agora();
    lista.forEach((bruto, i) => {
      const b = bruto && typeof bruto === 'object' ? bruto : {};
      const reg = { linha: Number(b.linha) || i + 2, codigo: String(b.codigo ?? ''), nome: String(b.nome ?? '') };
      res.linhas.push(reg);
      try {
        const cod = texto(b.codigo, 'Código', { max: 30 });
        const ean = texto(b.codigo_barras, 'Código de barras', { max: 30 });
        if (/^\d+([.,]\d+)?e\+?\d+$/i.test(ean)) falha('Código de barras em notação científica: formate a coluna como Texto no Excel e exporte de novo');
        for (const k of [cod && 'c:' + cod, ean && 'b:' + ean].filter(Boolean)) {
          if (vistos.has(k)) falha(`Código repetido na planilha (já aparece na linha ${vistos.get(k)})`);
          vistos.set(k, reg.linha);
        }
        let ex = cod ? db.prepare('SELECT * FROM produtos WHERE codigo = ?').get(cod) : null;
        if (!ex && ean) ex = db.prepare('SELECT * FROM produtos WHERE codigo_barras = ?').get(ean);
        if (ex && !atualizar) {
          reg.acao = 'ignorar';
          reg.codigo = ex.codigo;
          reg.nome = ex.nome;
          res.ignorados++;
          return;
        }
        if (!ex && vazio(b.nome)) falha('Nome é obrigatório para produto novo');
        if (!ex && vazio(b.preco_venda)) falha('Preço de venda é obrigatório para produto novo');

        let categoria_id = ex?.categoria_id ?? null;
        const nomeCat = texto(b.categoria, 'Categoria', { max: 60 });
        if (nomeCat) {
          categoria_id = cats.get(sa(nomeCat).trim());
          if (!categoria_id) {
            categoria_id = db.prepare('INSERT INTO categorias (nome) VALUES (?)').run(nomeCat).lastInsertRowid;
            cats.set(sa(nomeCat).trim(), categoria_id);
            res.categorias_novas++;
          }
        }
        const base = ex || {};
        const p = lerProduto({
          codigo: cod || base.codigo || '',
          codigo_barras: ean || base.codigo_barras || '',
          nome: vazio(b.nome) ? base.nome : b.nome,
          categoria_id,
          unidade: vazio(b.unidade) ? base.unidade || 'UN' : unidadeImport(b.unidade),
          preco_custo: vazio(b.preco_custo) ? base.preco_custo ?? 0 : b.preco_custo,
          preco_venda: vazio(b.preco_venda) ? base.preco_venda : b.preco_venda,
          estoque_minimo: vazio(b.estoque_minimo) ? base.estoque_minimo ?? 0 : b.estoque_minimo,
          ativo: vazio(b.ativo) ? (ex ? base.ativo : 1) : simNao(b.ativo),
        });
        const est = vazio(b.estoque) ? null : r3(num(b.estoque, 'Estoque', { min: negativo && ex ? -Infinity : 0 }));
        if (est !== null && p.unidade === 'UN' && !Number.isInteger(est)) falha('Produto em UN aceita apenas estoque inteiro');

        if (ex) {
          if (p.codigo !== ex.codigo && db.prepare('SELECT 1 FROM produtos WHERE codigo = ? AND id <> ?').get(p.codigo, ex.id))
            falha(`O código ${p.codigo} já pertence a outro produto`);
          if (p.codigo_barras && db.prepare('SELECT 1 FROM produtos WHERE codigo_barras = ? AND id <> ?').get(p.codigo_barras, ex.id))
            falha(`O código de barras ${p.codigo_barras} já pertence a outro produto`);
          db.prepare('UPDATE produtos SET codigo=?, codigo_barras=?, nome=?, categoria_id=?, unidade=?, preco_custo=?, preco_venda=?, estoque_minimo=?, ativo=? WHERE id=?').run(
            p.codigo, p.codigo_barras, p.nome, p.categoria_id, p.unidade, p.preco_custo, p.preco_venda, p.estoque_minimo, p.ativo, ex.id
          );
          if (est !== null && est !== ex.estoque) {
            db.prepare('UPDATE produtos SET estoque=? WHERE id=?').run(est, ex.id);
            db.prepare("INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, usuario_id, data) VALUES (?, 'AJUSTE', ?, ?, ?, 'Importação de planilha', ?, ?)").run(
              ex.id, r3(est - ex.estoque), est, p.preco_custo, usuarioId, dt
            );
          }
          reg.acao = 'atualizar';
          res.atualizados++;
        } else {
          if (!p.codigo) p.codigo = proximoCodigo();
          const id = db
            .prepare('INSERT INTO produtos (codigo, codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(p.codigo, p.codigo_barras, p.nome, p.categoria_id, p.unidade, p.preco_custo, p.preco_venda, est ?? 0, p.estoque_minimo, p.ativo).lastInsertRowid;
          if (est > 0)
            db.prepare("INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, usuario_id, data) VALUES (?, 'ENTRADA', ?, ?, ?, 'Importação de planilha', ?, ?)").run(
              id, est, est, p.preco_custo, usuarioId, dt
            );
          reg.acao = 'criar';
          res.criados++;
        }
        reg.codigo = p.codigo;
        reg.nome = p.nome;
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        reg.acao = 'erro';
        reg.erro = e.message;
        res.erros++;
      }
    });
    if (simular) throw SIMULACAO;
  });
  try {
    executar();
  } catch (e) {
    if (e !== SIMULACAO) throw e;
  }
  return res;
}

function lerPessoa(b, tipo) {
  const base = {
    nome: texto(b.nome, 'Nome', { obrigatorio: true, max: 120 }),
    telefone: texto(b.telefone, 'Telefone', { max: 40 }),
    email: texto(b.email, 'E-mail', { max: 120 }),
    endereco: texto(b.endereco, 'Endereço', { max: 250 }),
  };
  if (base.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(base.email)) falha('E-mail inválido');
  if (tipo === 'cliente') {
    return {
      ...base,
      cpf_cnpj: texto(b.cpf_cnpj, 'CPF/CNPJ', { max: 20 }),
      limite_credito: r2(num(b.limite_credito, 'Limite de crédito', { min: 0, obrigatorio: false })),
      observacao: texto(b.observacao, 'Observação', { max: 500 }),
    };
  }
  return { ...base, cnpj: texto(b.cnpj, 'CNPJ', { max: 20 }), contato: texto(b.contato, 'Contato', { max: 80 }) };
}

export const saldoDevedor = (clienteId) =>
  r2(db.prepare("SELECT COALESCE(SUM(valor),0) s FROM contas WHERE tipo='RECEBER' AND status='ABERTA' AND cliente_id = ?").get(clienteId).s);

export function rotasCadastros(r) {
  // ---------- Sessão ----------
  r.get('/auth/me', (req, res) => res.json({ usuario: publicoUsuario(req.usuario), permissoes: req.permissoes, modulos: MODULOS_EXTRAS }));

  // Um gerente (ou admin) libera, com a própria senha, uma permissão para o usuário logado.
  r.post(
    '/auth/liberar',
    h((req, res) => {
      const b = req.body || {};
      const perm = String(b.permissao || '');
      if (!(perm in MODULOS_EXTRAS)) falha('Esta operação não pode ser liberada');
      const login = texto(b.login, 'Login do gerente', { obrigatorio: true, max: 60 });
      const senha = String(b.senha ?? '');
      if (!senha) falha('Senha do gerente é obrigatória');
      const chave = `${req.loja.id}|lib|` + login.toLowerCase() + '|' + (req.ip || '');
      podarTentativas(tentativas);
      const t = tentativas.get(chave);
      if (t && t.bloqueadoAte > Date.now()) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.');
      const sup = db.prepare('SELECT * FROM usuarios WHERE login = ?').get(login);
      if (!sup || !sup.ativo || !bcrypt.compareSync(senha, sup.senha_hash)) {
        const erros = (t?.erros || 0) + 1;
        tentativas.set(chave, marcar(erros, erros >= MAX_ERROS ? Date.now() + BLOQUEIO_MS : 0));
        throw new HttpError(400, 'Login ou senha do gerente inválidos');
      }
      tentativas.delete(chave);
      if (sup.id === req.usuario.id) falha('A liberação precisa ser feita por outro usuário (gerente ou administrador)');
      if (!['gerente', 'admin'].includes(sup.perfil) || !permissoesDe(sup).includes(perm)) falha(`${sup.nome} não pode liberar esta operação`);
      db.prepare('INSERT INTO liberacoes (usuario_id, supervisor_id, permissao, data) VALUES (?,?,?,?)').run(req.usuario.id, sup.id, perm, agora());
      res.json({ token: gerarLiberacao(req.usuario.id, sup.id, perm, req.loja.id), permissao: perm, supervisor: sup.nome, expira_em: LIBERACAO_SEGUNDOS });
    })
  );

  r.get('/liberacoes', exigir('usuarios'), (_req, res) =>
    res.json(
      db
        .prepare(
          'SELECT l.*, u.nome usuario, s.nome supervisor FROM liberacoes l JOIN usuarios u ON u.id=l.usuario_id JOIN usuarios s ON s.id=l.supervisor_id ORDER BY l.id DESC LIMIT 100'
        )
        .all()
        .map((l) => ({ ...l, permissao_nome: MODULOS_EXTRAS[l.permissao] || l.permissao }))
    )
  );

  r.post(
    '/auth/senha',
    h((req, res) => {
      const atual = String(req.body?.atual ?? '');
      const nova = String(req.body?.nova ?? '');
      const u = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?').get(req.usuario.id);
      if (!bcrypt.compareSync(atual, u.senha_hash)) falha('Senha atual incorreta');
      validarNovaSenha(atual, nova);
      db.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE id = ?').run(bcrypt.hashSync(nova, 10), req.usuario.id);
      res.json({ ok: true });
    })
  );

  // ---------- Configurações ----------
  // Quem não administra o sistema não vê os dados de backup (caminho de pasta etc.).
  // Os tokens da Focus NFe nunca saem do servidor: só se informa se estão definidos.
  const configVisivel = (req) => {
    const cfg = lerConfig();
    for (const k of ['nfce_token_homologacao', 'nfce_token_producao']) {
      cfg[k + '_definido'] = !!cfg[k];
      delete cfg[k];
    }
    // No SaaS o backup é do provedor: a loja não vê nem altera estas chaves.
    if (SAAS || !req.pode('config')) for (const k of Object.keys(cfg)) if (k.startsWith('backup_')) delete cfg[k];
    return cfg;
  };
  const BACKUP_DO_PROVEDOR = ['backup_pasta', 'backup_auto', 'backup_manter'];
  r.get('/config', (req, res) => res.json(configVisivel(req)));

  r.put(
    '/config',
    exigir('config'),
    h((req, res) => {
      const b = req.body || {};
      if (SAAS && BACKUP_DO_PROVEDOR.some((k) => k in b)) falha('Esta opção é gerenciada pelo provedor do sistema');
      if (b.backup_pasta) validarPasta(texto(b.backup_pasta, 'Pasta de backup', { max: 300 }));
      const up = db.prepare('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');
      db.transaction(() => {
        for (const chave of Object.keys(CONFIG_PADRAO)) {
          if (!(chave in b)) continue;
          let v;
          if (chave === 'desconto_max_caixa') v = String(num(b[chave], 'Desconto máximo do caixa', { min: 0, max: 100 }));
          else if (chave === 'permitir_estoque_negativo' || chave === 'backup_auto') v = bool(b[chave]) ? '1' : '0';
          else if (chave === 'imposto_venda_pct') v = String(r2(num(b[chave], 'Imposto sobre vendas', { min: 0, max: 100 })));
          else if (chave === 'markup_padrao') v = String(r2(num(b[chave], 'Markup padrão', { min: 0, max: 10000 })));
          else if (chave === 'backup_manter') v = String(int(b[chave], 'Quantidade de cópias', { min: 1, max: 365 }));
          else if (chave === 'nfce_habilitada') v = bool(b[chave]) ? '1' : '0';
          else if (chave === 'nfce_ambiente') v = umDe(b[chave], 'Ambiente da NFC-e', ['homologacao', 'producao']);
          else if (chave === 'nfce_token_homologacao' || chave === 'nfce_token_producao') {
            // Campo vazio mantém o token atual.
            v = texto(b[chave], 'Token da Focus NFe', { max: 200 });
            if (!v) continue;
          } else if (chave === 'nfce_csosn_padrao') v = umDe(String(b[chave]), 'CSOSN padrão', CSOSN);
          else if (chave === 'nfce_cfop_padrao') {
            v = String(b[chave]).replace(/\D/g, '');
            if (!/^[5]\d{3}$/.test(v)) falha('CFOP padrão inválido (venda ao consumidor dentro do estado começa com 5, ex.: 5102)');
          } else if (chave === 'nfce_origem_padrao') v = umDe(String(b[chave]), 'Origem padrão', ORIGENS);
          else v = texto(b[chave], chave, { max: 300 });
          up.run(chave, v);
        }
      })();
      res.json(configVisivel(req));
    })
  );

  r.get('/backup/status', exigir('backup'), (_req, res) => {
    const cfg = lerConfig();
    let arquivos = [];
    let erroPasta = '';
    try {
      arquivos = listarBackups();
    } catch (e) {
      erroPasta = e.message;
    }
    res.json({
      // No SaaS o backup é obrigatório (30 cópias) e o caminho do servidor não é exposto.
      automatico: SAAS ? true : cfg.backup_auto === '1',
      pasta: SAAS ? null : pastaBackup(cfg),
      manter: SAAS ? 30 : Number(cfg.backup_manter) || 30,
      ultimo: cfg.backup_ultimo || null,
      erro: SAAS ? (cfg.backup_erro || erroPasta ? 'Falha no último backup. Fale com o suporte.' : null) : cfg.backup_erro || erroPasta || null,
      arquivos,
    });
  });

  r.post(
    '/backup/agora',
    exigir('backup'),
    h(async (_req, res) => res.json(await fazerBackup()))
  );

  r.get('/backup', exigir('backup'), (_req, res) => {
    const buf = db.serialize();
    const nome = `pdv-backup-${agora().replace(/[: ]/g, '-')}.db`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
    res.send(buf);
  });

  // ---------- Usuários ----------
  r.get('/usuarios', exigir('usuarios'), (_req, res) =>
    res.json(db.prepare('SELECT id, nome, login, perfil, ativo, criado_em, permissoes_extras FROM usuarios ORDER BY nome').all().map((u) => ({ ...u, permissoes_extras: extrasDe(u) })))
  );

  r.post(
    '/usuarios',
    exigir('usuarios'),
    h((req, res) => {
      const b = req.body || {};
      const nome = texto(b.nome, 'Nome', { obrigatorio: true, max: 80 });
      const login = texto(b.login, 'Login', { obrigatorio: true, max: 40 });
      if (!/^[\w.@-]+$/.test(login)) falha('Login deve ter apenas letras, números, ponto, hífen ou sublinhado');
      const perfil = umDe(b.perfil, 'Perfil', PERFIS);
      const senha = String(b.senha ?? '');
      if (senha.length < 6) falha('A senha deve ter pelo menos 6 caracteres');
      if (db.prepare('SELECT 1 FROM usuarios WHERE login = ?').get(login)) falha('Já existe um usuário com este login');
      const id = db
        .prepare('INSERT INTO usuarios (nome, login, senha_hash, perfil, ativo, criado_em, permissoes_extras) VALUES (?,?,?,?,?,?,?)')
        .run(nome, login, bcrypt.hashSync(senha, 10), perfil, b.ativo === undefined || bool(b.ativo) ? 1 : 0, agora(), lerExtras(b.permissoes_extras)).lastInsertRowid;
      res.status(201).json({ id });
    })
  );

  r.put(
    '/usuarios/:id',
    exigir('usuarios'),
    h((req, res) => {
      const id = idParam(req);
      const atual = obter('usuarios', id, 'Usuário');
      const b = req.body || {};
      const nome = b.nome !== undefined ? texto(b.nome, 'Nome', { obrigatorio: true, max: 80 }) : atual.nome;
      const login = b.login !== undefined ? texto(b.login, 'Login', { obrigatorio: true, max: 40 }) : atual.login;
      if (!/^[\w.@-]+$/.test(login)) falha('Login deve ter apenas letras, números, ponto, hífen ou sublinhado');
      const perfil = b.perfil !== undefined ? umDe(b.perfil, 'Perfil', PERFIS) : atual.perfil;
      const ativo = b.ativo !== undefined ? (bool(b.ativo) ? 1 : 0) : atual.ativo;
      if (id === req.usuario.id && (perfil !== 'admin' || !ativo)) falha('Você não pode remover o seu próprio acesso de administrador');
      if (db.prepare('SELECT 1 FROM usuarios WHERE login = ? AND id <> ?').get(login, id)) falha('Já existe um usuário com este login');
      const extras = b.permissoes_extras !== undefined ? lerExtras(b.permissoes_extras) : atual.permissoes_extras;
      db.prepare('UPDATE usuarios SET nome=?, login=?, perfil=?, ativo=?, permissoes_extras=? WHERE id=?').run(nome, login, perfil, ativo, extras, id);
      if (b.senha) {
        if (String(b.senha).length < 6) falha('A senha deve ter pelo menos 6 caracteres');
        db.prepare('UPDATE usuarios SET senha_hash=? WHERE id=?').run(bcrypt.hashSync(String(b.senha), 10), id);
      }
      res.json({ ok: true });
    })
  );

  r.delete(
    '/usuarios/:id',
    exigir('usuarios'),
    h((req, res) => {
      const id = idParam(req);
      obter('usuarios', id, 'Usuário');
      if (id === req.usuario.id) falha('Você não pode excluir a si mesmo');
      const usado = db
        .prepare(
          `SELECT EXISTS(SELECT 1 FROM vendas WHERE usuario_id=@id OR cancelado_por=@id)
              OR EXISTS(SELECT 1 FROM caixas WHERE usuario_id=@id)
              OR EXISTS(SELECT 1 FROM estoque_mov WHERE usuario_id=@id)
              OR EXISTS(SELECT 1 FROM caixa_mov WHERE usuario_id=@id) u`
        )
        .get({ id }).u;
      if (usado) {
        db.prepare('UPDATE usuarios SET ativo=0 WHERE id=?').run(id);
        return res.json({ inativado: true });
      }
      db.prepare('DELETE FROM usuarios WHERE id=?').run(id);
      res.json({ excluido: true });
    })
  );

  // ---------- Categorias ----------
  r.get('/categorias', exigir('produtos'), (_req, res) =>
    res.json(db.prepare('SELECT c.*, (SELECT COUNT(*) FROM produtos p WHERE p.categoria_id=c.id) produtos FROM categorias c ORDER BY nome').all())
  );
  r.post(
    '/categorias',
    exigir('produtos.editar'),
    h((req, res) => {
      const nome = texto(req.body?.nome, 'Nome', { obrigatorio: true, max: 60 });
      res.status(201).json({ id: db.prepare('INSERT INTO categorias (nome) VALUES (?)').run(nome).lastInsertRowid });
    })
  );
  r.put(
    '/categorias/:id',
    exigir('produtos.editar'),
    h((req, res) => {
      const id = idParam(req);
      obter('categorias', id, 'Categoria');
      db.prepare('UPDATE categorias SET nome=? WHERE id=?').run(texto(req.body?.nome, 'Nome', { obrigatorio: true, max: 60 }), id);
      res.json({ ok: true });
    })
  );
  r.delete(
    '/categorias/:id',
    exigir('produtos.editar'),
    h((req, res) => {
      const id = idParam(req);
      obter('categorias', id, 'Categoria');
      db.transaction(() => {
        db.prepare('UPDATE produtos SET categoria_id=NULL WHERE categoria_id=?').run(id);
        db.prepare('DELETE FROM categorias WHERE id=?').run(id);
      })();
      res.json({ excluido: true });
    })
  );

  // ---------- Produtos ----------
  const SQL_PROD = `SELECT p.*, c.nome categoria FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id`;

  r.get(
    '/produtos',
    exigir('produtos'),
    h((req, res) => {
      const w = [];
      const a = [];
      const q = req.query;
      if (q.q) {
        w.push('(sa(p.nome) LIKE ? OR p.codigo = ? OR p.codigo_barras = ?)');
        a.push(`%${sa(q.q)}%`, String(q.q), String(q.q));
      }
      if (q.categoria_id) {
        w.push('p.categoria_id = ?');
        a.push(int(q.categoria_id, 'Categoria'));
      }
      if (q.ativo === '1' || q.ativo === '0') {
        w.push('p.ativo = ?');
        a.push(Number(q.ativo));
      }
      if (bool(q.estoque_baixo)) w.push('p.estoque <= p.estoque_minimo');
      res.json(db.prepare(`${SQL_PROD} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.nome LIMIT 2000`).all(...a));
    })
  );

  r.get(
    '/produtos/busca',
    exigir('pdv'),
    h((req, res) => {
      const termo = String(req.query.termo || '').trim();
      if (!termo) return res.json([]);
      const exato = db.prepare(`${SQL_PROD} WHERE p.ativo=1 AND (p.codigo_barras = ? OR p.codigo = ?) ORDER BY (p.codigo_barras = ?) DESC`).all(termo, termo, termo);
      const ids = exato.map((p) => p.id);
      const porNome = db
        .prepare(`${SQL_PROD} WHERE p.ativo=1 AND (sa(p.nome) LIKE ? OR p.codigo LIKE ? OR p.codigo_barras LIKE ?) ORDER BY p.nome LIMIT 20`)
        .all(`%${sa(termo)}%`, `${termo}%`, `${termo}%`)
        .filter((p) => !ids.includes(p.id));
      res.json([...exato, ...porNome].slice(0, 20));
    })
  );

  r.get(
    '/produtos/:id',
    exigir('produtos'),
    h((req, res) => {
      const p = db.prepare(`${SQL_PROD} WHERE p.id = ?`).get(idParam(req));
      if (!p) throw new HttpError(404, 'Produto não encontrado');
      res.json(p);
    })
  );

  r.post(
    '/produtos',
    exigir('produtos.editar'),
    h((req, res) => {
      const p = lerProduto(req.body || {});
      const estoqueInicial = r3(num(req.body?.estoque_inicial ?? req.body?.estoque, 'Estoque inicial', { min: 0, obrigatorio: false }));
      if (p.unidade === 'UN' && !Number.isInteger(estoqueInicial)) falha('Produto em UN aceita apenas estoque inteiro');
      const id = db.transaction(() => {
        if (!p.codigo) p.codigo = proximoCodigo();
        if (db.prepare('SELECT 1 FROM produtos WHERE codigo = ?').get(p.codigo)) falha('Já existe um produto com este código');
        if (p.codigo_barras && db.prepare('SELECT 1 FROM produtos WHERE codigo_barras = ?').get(p.codigo_barras)) falha('Já existe um produto com este código de barras');
        const novo = db
          .prepare('INSERT INTO produtos (codigo, codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo, ncm, aliquota_imposto, csosn, cfop, origem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.codigo, p.codigo_barras, p.nome, p.categoria_id, p.unidade, p.preco_custo, p.preco_venda, estoqueInicial, p.estoque_minimo, p.ativo, p.ncm, p.aliquota_imposto, p.csosn, p.cfop, p.origem).lastInsertRowid;
        if (estoqueInicial > 0) {
          db.prepare("INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, usuario_id, data) VALUES (?, 'ENTRADA', ?, ?, ?, 'Estoque inicial', ?, ?)").run(
            novo, estoqueInicial, estoqueInicial, p.preco_custo, req.usuario.id, agora()
          );
        }
        return novo;
      })();
      res.status(201).json(db.prepare(`${SQL_PROD} WHERE p.id = ?`).get(id));
    })
  );

  r.post(
    '/produtos/importar',
    exigir('produtos.editar'),
    h((req, res) => {
      const lista = req.body?.produtos;
      if (!Array.isArray(lista) || !lista.length) falha('A planilha não tem linhas de produtos');
      if (lista.length > 5000) falha('Importe no máximo 5.000 produtos por vez');
      res.json(importarProdutos(lista, { atualizar: req.body.atualizar !== false, simular: bool(req.body.simular) }, req.usuario.id));
    })
  );

  r.put(
    '/produtos/:id',
    exigir('produtos.editar'),
    h((req, res) => {
      const id = idParam(req);
      const atual = obter('produtos', id, 'Produto');
      const p = lerProduto(req.body || {});
      if (!p.codigo) p.codigo = atual.codigo;
      if (db.prepare('SELECT 1 FROM produtos WHERE codigo = ? AND id <> ?').get(p.codigo, id)) falha('Já existe um produto com este código');
      if (p.codigo_barras && db.prepare('SELECT 1 FROM produtos WHERE codigo_barras = ? AND id <> ?').get(p.codigo_barras, id))
        falha('Já existe um produto com este código de barras');
      db.prepare('UPDATE produtos SET codigo=?, codigo_barras=?, nome=?, categoria_id=?, unidade=?, preco_custo=?, preco_venda=?, estoque_minimo=?, ativo=?, ncm=?, aliquota_imposto=?, csosn=?, cfop=?, origem=? WHERE id=?').run(
        p.codigo, p.codigo_barras, p.nome, p.categoria_id, p.unidade, p.preco_custo, p.preco_venda, p.estoque_minimo, p.ativo, p.ncm, p.aliquota_imposto, p.csosn, p.cfop, p.origem, id
      );
      res.json(db.prepare(`${SQL_PROD} WHERE p.id = ?`).get(id));
    })
  );

  r.delete(
    '/produtos/:id',
    exigir('produtos.editar'),
    h((req, res) => {
      const id = idParam(req);
      obter('produtos', id, 'Produto');
      if (db.prepare('SELECT 1 FROM venda_itens WHERE produto_id = ? LIMIT 1').get(id)) {
        db.prepare('UPDATE produtos SET ativo = 0 WHERE id = ?').run(id);
        return res.json({ inativado: true });
      }
      db.transaction(() => {
        db.prepare('DELETE FROM estoque_mov WHERE produto_id = ?').run(id);
        db.prepare('DELETE FROM produtos WHERE id = ?').run(id);
      })();
      res.json({ excluido: true });
    })
  );

  // ---------- Clientes ----------
  r.get(
    '/clientes',
    exigir('clientes', 'pdv'),
    h((req, res) => {
      const q = req.query.q ? String(req.query.q) : '';
      const sql = `SELECT c.*, COALESCE((SELECT SUM(valor) FROM contas k WHERE k.tipo='RECEBER' AND k.status='ABERTA' AND k.cliente_id=c.id),0) saldo_devedor
                   FROM clientes c ${q ? 'WHERE sa(c.nome) LIKE ? OR c.cpf_cnpj LIKE ? OR c.telefone LIKE ?' : ''} ORDER BY c.nome LIMIT 1000`;
      const rows = q ? db.prepare(sql).all(`%${sa(q)}%`, `%${q}%`, `%${q}%`) : db.prepare(sql).all();
      res.json(rows.map((c) => ({ ...c, saldo_devedor: r2(c.saldo_devedor) })));
    })
  );

  r.get(
    '/clientes/:id',
    exigir('clientes'),
    h((req, res) => {
      const id = idParam(req);
      const c = obter('clientes', id, 'Cliente');
      const vendas = db
        .prepare("SELECT v.id, v.data, v.total, v.status, u.nome operador FROM vendas v JOIN usuarios u ON u.id=v.usuario_id WHERE v.cliente_id=? ORDER BY v.id DESC LIMIT 100")
        .all(id);
      const parcelas = db
        .prepare("SELECT id, descricao, valor, vencimento, status, data_pagamento, valor_pago, venda_id FROM contas WHERE tipo='RECEBER' AND cliente_id=? ORDER BY vencimento DESC LIMIT 200")
        .all(id);
      res.json({ ...c, saldo_devedor: saldoDevedor(id), vendas, parcelas });
    })
  );

  r.post(
    '/clientes',
    exigir('clientes.editar', 'pdv'),
    h((req, res) => {
      const c = lerPessoa(req.body || {}, 'cliente');
      const id = db
        .prepare('INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, limite_credito, observacao) VALUES (?,?,?,?,?,?,?)')
        .run(c.nome, c.cpf_cnpj, c.telefone, c.email, c.endereco, c.limite_credito, c.observacao).lastInsertRowid;
      res.status(201).json(db.prepare('SELECT * FROM clientes WHERE id=?').get(id));
    })
  );

  r.put(
    '/clientes/:id',
    exigir('clientes.editar'),
    h((req, res) => {
      const id = idParam(req);
      obter('clientes', id, 'Cliente');
      const c = lerPessoa(req.body || {}, 'cliente');
      db.prepare('UPDATE clientes SET nome=?, cpf_cnpj=?, telefone=?, email=?, endereco=?, limite_credito=?, observacao=? WHERE id=?').run(
        c.nome, c.cpf_cnpj, c.telefone, c.email, c.endereco, c.limite_credito, c.observacao, id
      );
      res.json(db.prepare('SELECT * FROM clientes WHERE id=?').get(id));
    })
  );

  r.delete(
    '/clientes/:id',
    exigir('clientes.editar'),
    h((req, res) => {
      const id = idParam(req);
      obter('clientes', id, 'Cliente');
      if (db.prepare('SELECT EXISTS(SELECT 1 FROM vendas WHERE cliente_id=@id) OR EXISTS(SELECT 1 FROM contas WHERE cliente_id=@id) u').get({ id }).u)
        falha('Cliente possui vendas ou contas e não pode ser excluído');
      db.prepare('DELETE FROM clientes WHERE id=?').run(id);
      res.json({ excluido: true });
    })
  );

  // ---------- Fornecedores ----------
  r.get(
    '/fornecedores',
    exigir('fornecedores'),
    h((req, res) => {
      const q = req.query.q ? String(req.query.q) : '';
      const sql = `SELECT * FROM fornecedores ${q ? 'WHERE sa(nome) LIKE ? OR cnpj LIKE ?' : ''} ORDER BY nome LIMIT 1000`;
      res.json(q ? db.prepare(sql).all(`%${sa(q)}%`, `%${q}%`) : db.prepare(sql).all());
    })
  );
  r.get('/fornecedores/:id', exigir('fornecedores'), h((req, res) => res.json(obter('fornecedores', idParam(req), 'Fornecedor'))));
  r.post(
    '/fornecedores',
    exigir('fornecedores'),
    h((req, res) => {
      const f = lerPessoa(req.body || {}, 'fornecedor');
      const id = db
        .prepare('INSERT INTO fornecedores (nome, cnpj, contato, telefone, email, endereco) VALUES (?,?,?,?,?,?)')
        .run(f.nome, f.cnpj, f.contato, f.telefone, f.email, f.endereco).lastInsertRowid;
      res.status(201).json(db.prepare('SELECT * FROM fornecedores WHERE id=?').get(id));
    })
  );
  r.put(
    '/fornecedores/:id',
    exigir('fornecedores'),
    h((req, res) => {
      const id = idParam(req);
      obter('fornecedores', id, 'Fornecedor');
      const f = lerPessoa(req.body || {}, 'fornecedor');
      db.prepare('UPDATE fornecedores SET nome=?, cnpj=?, contato=?, telefone=?, email=?, endereco=? WHERE id=?').run(
        f.nome, f.cnpj, f.contato, f.telefone, f.email, f.endereco, id
      );
      res.json(db.prepare('SELECT * FROM fornecedores WHERE id=?').get(id));
    })
  );
  r.delete(
    '/fornecedores/:id',
    exigir('fornecedores'),
    h((req, res) => {
      const id = idParam(req);
      obter('fornecedores', id, 'Fornecedor');
      if (db.prepare('SELECT EXISTS(SELECT 1 FROM contas WHERE fornecedor_id=@id) OR EXISTS(SELECT 1 FROM estoque_mov WHERE fornecedor_id=@id) u').get({ id }).u)
        falha('Fornecedor possui movimentações e não pode ser excluído');
      db.prepare('DELETE FROM fornecedores WHERE id=?').run(id);
      res.json({ excluido: true });
    })
  );
}
