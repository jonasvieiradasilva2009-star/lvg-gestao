// Entrada de mercadoria pelo XML da NF-e de compra.
// O navegador lê o XML e envia os dados já estruturados; aqui tudo é validado e gravado numa transação.
import { db, sa } from '../db.js';
import { exigir, usarLiberacao, erroPermissao } from '../auth.js';
import { h, falha, HttpError, num, int, texto, r2, r3, agora, data } from '../util.js';
import { lerProduto, proximoCodigo } from './cadastros.js';

const digitos = (s) => String(s ?? '').replace(/\D/g, '');
const fmtDoc = (d) =>
  d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d;
const SQL_DOC = "replace(replace(replace(replace(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','')";
const fornecedorPorDoc = (doc) => (doc ? db.prepare(`SELECT * FROM fornecedores WHERE ${SQL_DOC} = ?`).get(doc) : null);
const SQL_PROD = 'SELECT p.*, c.nome categoria FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id';
const eanValido = (e) => {
  const d = digitos(e);
  return d && d === String(e).trim() && d.length >= 8 ? d : '';
};

export function rotasCompras(r) {
  /** Confere a nota antes do assistente: já importada? fornecedor conhecido? cada item já tem produto? */
  r.post(
    '/nfe/analisar',
    exigir('estoque'),
    h((req, res) => {
      const b = req.body || {};
      const chave = digitos(b.chave);
      const doc = digitos(b.cnpj);
      const itens = Array.isArray(b.itens) ? b.itens.slice(0, 990) : [];
      const nota = chave
        ? db.prepare('SELECT n.data, u.nome usuario FROM notas_entrada n LEFT JOIN usuarios u ON u.id = n.usuario_id WHERE chave = ?').get(chave)
        : null;
      const forn = fornecedorPorDoc(doc);
      const stVinc = db.prepare(`SELECT pf.fator, p.* FROM produto_fornecedor pf JOIN (${SQL_PROD}) p ON p.id = pf.produto_id WHERE pf.fornecedor_id = ? AND pf.codigo_fornecedor = ?`);
      const stEan = db.prepare(`${SQL_PROD} WHERE p.codigo_barras = ?`);
      res.json({
        importada: nota || null,
        fornecedor: forn || null,
        itens: itens.map((it) => {
          if (forn && it?.cProd) {
            const v = stVinc.get(forn.id, String(it.cProd));
            if (v) {
              const { fator, ...produto } = v;
              return { produto, fator, origem: 'vinculo' };
            }
          }
          for (const e of [eanValido(it?.cEANTrib), eanValido(it?.cEAN)]) {
            if (!e) continue;
            const p = stEan.get(e);
            if (p) return { produto: p, fator: null, origem: 'ean' };
          }
          return { produto: null, fator: null, origem: null };
        }),
      });
    })
  );

  r.post(
    '/nfe/importar',
    exigir('estoque'),
    h((req, res) => {
      const b = req.body || {};
      const chave = digitos(b.chave);
      if (chave.length !== 44) falha('Chave de acesso da nota inválida');
      const numero = texto(b.numero, 'Número da nota', { obrigatorio: true, max: 20 });
      const serie = texto(b.serie, 'Série', { max: 5 });
      const emissao = b.emissao ? data(String(b.emissao).slice(0, 10), 'Emissão') : null;
      const valorTotal = r2(num(b.valor_total, 'Valor total da nota', { min: 0, obrigatorio: false }));
      const f = b.fornecedor || {};
      const doc = digitos(f.cnpj);
      if (doc.length !== 14 && doc.length !== 11) falha('CNPJ/CPF do fornecedor inválido');
      const nomeForn = texto(f.nome, 'Nome do fornecedor', { obrigatorio: true, max: 120 });
      const itens = Array.isArray(b.itens) ? b.itens : [];
      if (!itens.length) falha('A nota não tem itens');
      if (itens.length > 990) falha('Itens demais na nota');
      const contas = Array.isArray(b.contas) ? b.contas : [];

      // XML original da nota (opcional): guardado para o contador. Precisa ser da mesma chave.
      const xml = typeof b.xml === 'string' && b.xml.trim() ? b.xml : null;
      // O Id do infNFe pode vir com aspas simples ou duplas; alguns XMLs só trazem a chave em <chNFe>.
      const xmlConfere = (x) => new RegExp(`\\bId\\s*=\\s*["']NFe${chave}["']`).test(x) || x.includes(`<chNFe>${chave}</chNFe>`);
      if (xml && (xml.length > 1_048_576 || !xmlConfere(xml))) falha('O XML enviado não corresponde à nota');

      // Cadastrar produto novo exige produtos.editar (ou liberação do gerente).
      if (itens.some((i) => i?.acao === 'novo') && !req.permissoes.includes('produtos.editar') && !usarLiberacao(req, res, 'produtos.editar'))
        throw erroPermissao('produtos.editar', 'Cadastrar produtos novos precisa de permissão. Peça a liberação de um gerente.');

      const out = db.transaction(() => {
        if (db.prepare('SELECT 1 FROM notas_entrada WHERE chave = ?').get(chave)) falha('Esta nota já foi importada');
        let forn = fornecedorPorDoc(doc);
        const fornNovo = !forn;
        if (!forn) {
          const id = db
            .prepare('INSERT INTO fornecedores (nome, cnpj, contato, telefone, email, endereco) VALUES (?,?,?,?,?,?)')
            .run(nomeForn, fmtDoc(doc), texto(f.fantasia, 'Nome fantasia', { max: 80 }), texto(f.telefone, 'Telefone', { max: 40 }), texto(f.email, 'E-mail', { max: 120 }), texto(f.endereco, 'Endereço', { max: 250 }))
            .lastInsertRowid;
          forn = db.prepare('SELECT * FROM fornecedores WHERE id = ?').get(id);
        }
        const cats = new Map(db.prepare('SELECT id, nome FROM categorias').all().map((c) => [sa(c.nome).trim(), c.id]));
        const resumo = { criados: 0, vinculados: 0, ignorados: 0, contas: 0, fornecedor_id: forn.id, fornecedor_novo: fornNovo };
        const dt = agora();

        itens.forEach((it, k) => {
          const n = k + 1;
          const erroItem = (e) => {
            throw new HttpError(400, `Item ${n} (${String(it?.descricao_nota || it?.nome || '').slice(0, 40)}): ${e.message}`);
          };
          try {
            const acao = String(it?.acao || '');
            if (acao === 'ignorar') return void resumo.ignorados++;
            if (acao !== 'novo' && acao !== 'vincular') falha('Escolha cadastrar, vincular ou não dar entrada');
            const qtdNota = num(it.quantidade, 'Quantidade', { min: 0.0001 });
            const fator = num(it.fator ?? 1, 'Fator de conversão', { min: 0.0001, max: 100000 });
            const entrada = r3(qtdNota * fator);
            const custoTotal = num(it.custo_total, 'Custo total do item', { min: 0 });
            const custoUnit = r2(custoTotal / entrada);
            const codForn = texto(it.codigo_fornecedor, 'Código do fornecedor', { max: 60 });

            let categoria_id = null;
            const nomeCat = texto(it.categoria, 'Categoria', { max: 60 });
            if (nomeCat) {
              categoria_id = cats.get(sa(nomeCat).trim());
              if (!categoria_id) {
                categoria_id = db.prepare('INSERT INTO categorias (nome) VALUES (?)').run(nomeCat).lastInsertRowid;
                cats.set(sa(nomeCat).trim(), categoria_id);
              }
            }

            let produtoId;
            let saldoAntes;
            if (acao === 'novo') {
              const p = lerProduto({
                codigo: '',
                codigo_barras: eanValido(it.codigo_barras) || texto(it.codigo_barras, 'Código de barras', { max: 30 }),
                nome: it.nome,
                categoria_id,
                unidade: String(it.unidade || 'UN').toUpperCase(),
                preco_custo: custoUnit,
                preco_venda: it.preco_venda,
                estoque_minimo: it.estoque_minimo ?? 0,
                ncm: it.ncm,
                aliquota_imposto: it.aliquota_imposto,
              });
              if (p.unidade === 'UN' && !Number.isInteger(entrada)) falha(`a quantidade de entrada (${entrada}) precisa ser inteira para produto em UN; confira o fator`);
              if (p.codigo_barras && db.prepare('SELECT 1 FROM produtos WHERE codigo_barras = ?').get(p.codigo_barras))
                falha(`o código de barras ${p.codigo_barras} já pertence a outro produto; use "vincular"`);
              p.codigo = proximoCodigo();
              produtoId = db
                .prepare('INSERT INTO produtos (codigo, codigo_barras, nome, categoria_id, unidade, preco_custo, preco_venda, estoque, estoque_minimo, ativo, ncm, aliquota_imposto) VALUES (?,?,?,?,?,?,?,0,?,1,?,?)')
                .run(p.codigo, p.codigo_barras, p.nome, p.categoria_id, p.unidade, p.preco_custo, p.preco_venda, p.estoque_minimo, p.ncm, p.aliquota_imposto).lastInsertRowid;
              saldoAntes = 0;
              resumo.criados++;
            } else {
              produtoId = int(it.produto_id, 'Produto vinculado', { min: 1 });
              const ex = db.prepare('SELECT * FROM produtos WHERE id = ?').get(produtoId);
              if (!ex) falha('produto vinculado não encontrado');
              if (ex.unidade === 'UN' && !Number.isInteger(entrada)) falha(`a quantidade de entrada (${entrada}) precisa ser inteira para produto em UN; confira o fator`);
              const p = lerProduto({
                ...ex,
                nome: it.nome || ex.nome,
                categoria_id: categoria_id ?? ex.categoria_id,
                preco_custo: it.atualizar_custo === false ? ex.preco_custo : custoUnit,
                preco_venda: it.preco_venda ?? ex.preco_venda,
                ncm: it.ncm || ex.ncm,
                aliquota_imposto: it.aliquota_imposto === undefined ? ex.aliquota_imposto : it.aliquota_imposto,
                ativo: 1,
              });
              db.prepare('UPDATE produtos SET nome=?, categoria_id=?, preco_custo=?, preco_venda=?, ncm=?, aliquota_imposto=?, ativo=1 WHERE id=?').run(
                p.nome, p.categoria_id, p.preco_custo, p.preco_venda, p.ncm, p.aliquota_imposto, produtoId
              );
              saldoAntes = ex.estoque;
              resumo.vinculados++;
            }

            const saldo = r3(saldoAntes + entrada);
            db.prepare('UPDATE produtos SET estoque = ? WHERE id = ?').run(saldo, produtoId);
            db.prepare(
              "INSERT INTO estoque_mov (produto_id, tipo, quantidade, saldo_apos, custo_unit, motivo, fornecedor_id, usuario_id, data) VALUES (?, 'ENTRADA', ?, ?, ?, ?, ?, ?, ?)"
            ).run(produtoId, entrada, saldo, custoUnit, `NF-e ${numero}${serie ? '/' + serie : ''}`, forn.id, req.usuario.id, dt);
            if (codForn)
              db.prepare(
                'INSERT INTO produto_fornecedor (fornecedor_id, codigo_fornecedor, produto_id, fator) VALUES (?,?,?,?) ON CONFLICT(fornecedor_id, codigo_fornecedor) DO UPDATE SET produto_id = excluded.produto_id, fator = excluded.fator'
              ).run(forn.id, codForn, produtoId, fator);
          } catch (e) {
            if (e instanceof HttpError && !e.message.startsWith('Item ')) erroItem(e);
            throw e;
          }
        });

        const insConta = db.prepare(
          "INSERT INTO contas (tipo, descricao, categoria, valor, vencimento, fornecedor_id, observacao) VALUES ('PAGAR', ?, 'Compra de mercadoria', ?, ?, ?, ?)"
        );
        contas.forEach((c, k) => {
          const valor = r2(num(c?.valor, `Valor da parcela ${k + 1}`, { min: 0.01 }));
          const venc = data(c?.vencimento, `Vencimento da parcela ${k + 1}`);
          const nDup = texto(c?.numero, 'Número da duplicata', { max: 20 }) || String(k + 1).padStart(3, '0');
          insConta.run(`NF-e ${numero} - parcela ${nDup}${contas.length > 1 ? ` (${k + 1}/${contas.length})` : ''} - ${nomeForn}`, valor, venc, forn.id, `Chave ${chave}`);
          resumo.contas++;
        });

        resumo.nota_id = db
          .prepare('INSERT INTO notas_entrada (chave, numero, serie, emissao, fornecedor_id, valor_total, usuario_id, data) VALUES (?,?,?,?,?,?,?,?)')
          .run(chave, numero, serie, emissao, forn.id, valorTotal, req.usuario.id, dt).lastInsertRowid;
        if (xml)
          db.prepare("INSERT INTO xml_fiscal (tipo, ref_id, chave, xml, criado_em) VALUES ('nfe_entrada', ?, ?, ?, ?)").run(resumo.nota_id, chave, xml, agora());
        return resumo;
      })();
      res.status(201).json(out);
    })
  );

  r.get('/nfe', exigir('estoque'), (_req, res) =>
    res.json(
      db
        .prepare(
          'SELECT n.*, f.nome fornecedor, u.nome usuario FROM notas_entrada n LEFT JOIN fornecedores f ON f.id = n.fornecedor_id LEFT JOIN usuarios u ON u.id = n.usuario_id ORDER BY n.id DESC LIMIT 200'
        )
        .all()
    )
  );
}

