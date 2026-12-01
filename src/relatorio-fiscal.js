// Relatório fiscal para o contador: notas do período, CSV e pacote .zip com os XMLs.
import { zipSync, strToU8 } from 'fflate';
import { db, st } from './db.js';
import { xmlFaltando } from './fiscal.js';
import { data, falha, r2, agora } from './util.js';

const SITUACAO = { autorizado: 'Autorizada', cancelado: 'Cancelada', denegado: 'Denegada' };
const FINAIS = "('autorizado','cancelado','denegado')";
const ULTIMA_PROD = "n.id = (SELECT MAX(m.id) FROM nfce m WHERE m.venda_id = n.venda_id AND m.ambiente = 'producao')";

/** Valida ?ini&fim (AAAA-MM-DD, inclusivos, no máximo 366 dias). */
export function periodoFiscal(ini, fim) {
  const i = data(ini, 'Data inicial');
  const f = data(fim, 'Data final');
  if (i > f) falha('Período inválido: a data inicial é maior que a final');
  const dias = (new Date(f + 'T00:00:00Z') - new Date(i + 'T00:00:00Z')) / 86400000 + 1;
  if (dias > 366) falha('Período máximo de 1 ano');
  return { ini: i, fim: f };
}

const soma = (lista) => ({ qtd: lista.length, valor: r2(lista.reduce((s, x) => s + x.valor, 0)) });

export function relatorioFiscal(ini, fim) {
  const notas = db
    .prepare(
      `SELECT n.id, n.venda_id, n.criada_em, n.numero, n.serie, n.chave, n.status, n.mensagem, n.cancelada_em,
              n.justificativa_cancelamento, v.total,
              EXISTS (SELECT 1 FROM xml_fiscal x WHERE x.tipo='nfce' AND x.ref_id=n.id) AS xml_nota,
              EXISTS (SELECT 1 FROM xml_fiscal x WHERE x.tipo='nfce_cancelamento' AND x.ref_id=n.id) AS xml_canc
         FROM nfce n JOIN vendas v ON v.id = n.venda_id
        WHERE n.ambiente = 'producao' AND substr(n.criada_em,1,10) BETWEEN ? AND ?
          AND (n.status IN ${FINAIS} OR ${ULTIMA_PROD})
        ORDER BY n.criada_em, n.id`
    )
    .all(ini, fim);
  const vendas = notas.map((n) => {
    const situacao = SITUACAO[n.status] || 'Pendente';
    return {
      nfce_id: n.id,
      venda_id: n.venda_id,
      data: n.criada_em,
      numero: n.numero,
      serie: n.serie,
      chave: n.chave,
      valor: r2(n.total),
      situacao,
      status: n.status,
      mensagem: n.mensagem,
      cancelada_em: n.cancelada_em,
      justificativa: n.justificativa_cancelamento,
      tem_xml: !!n.xml_nota && (situacao !== 'Cancelada' || !!n.xml_canc),
      // arquivos ainda não guardados (usado no LEIA-ME)
      faltam: [
        ...(SITUACAO[n.status] && !n.xml_nota ? ['nota'] : []),
        ...(n.status === 'cancelado' && !n.xml_canc ? ['cancelamento'] : []),
      ],
    };
  });

  const sem_nota = db
    .prepare(
      `SELECT v.id AS venda_id, v.data, v.total AS valor, COALESCE(u.nome, '') AS operador
         FROM vendas v LEFT JOIN usuarios u ON u.id = v.usuario_id
        WHERE v.status = 'CONCLUIDA' AND substr(v.data,1,10) BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM nfce n WHERE n.venda_id = v.id AND n.ambiente = 'producao' AND n.status = 'autorizado')
          AND NOT EXISTS (SELECT 1 FROM nfce n WHERE n.venda_id = v.id AND n.ambiente = 'producao' AND n.status NOT IN ${FINAIS} AND ${ULTIMA_PROD})
        ORDER BY v.data, v.id`
    )
    .all(ini, fim)
    .map((v) => ({ ...v, valor: r2(v.valor) }));

  const entradas = db
    .prepare(
      `SELECT e.id, e.numero, e.serie, e.chave, COALESCE(e.emissao, substr(e.data,1,10)) AS emissao,
              COALESCE(f.nome, '') AS fornecedor, COALESCE(f.cnpj, '') AS cnpj, e.valor_total AS valor,
              EXISTS (SELECT 1 FROM xml_fiscal x WHERE x.tipo='nfe_entrada' AND x.ref_id=e.id) AS tem_xml
         FROM notas_entrada e LEFT JOIN fornecedores f ON f.id = e.fornecedor_id
        WHERE COALESCE(e.emissao, substr(e.data,1,10)) BETWEEN ? AND ?
        ORDER BY emissao, e.id`
    )
    .all(ini, fim)
    .map((e) => ({ ...e, valor: r2(e.valor || 0), tem_xml: !!e.tem_xml }));

  const por = (s) => vendas.filter((v) => v.situacao === s);
  const falt = xmlFaltando(ini, fim);
  return {
    ini,
    fim,
    resumo: {
      autorizadas: soma(por('Autorizada')),
      canceladas: soma(por('Cancelada')),
      denegadas: soma(por('Denegada')),
      pendentes: soma(por('Pendente')),
      sem_nota: soma(sem_nota),
      entradas: soma(entradas),
    },
    vendas,
    sem_nota,
    entradas,
    xml_faltando: falt.nota.length + falt.cancelamento.length,
  };
}

// ---------- CSV ----------
const COLUNAS = ['Tipo', 'Situação', 'Número', 'Série', 'Chave', 'Data', 'Valor', 'Venda nº', 'Fornecedor', 'CNPJ fornecedor', 'Cancelada em', 'Justificativa', 'Mensagem', 'XML guardado'];
const dinheiro = (v) => (v == null ? '' : Number(v).toFixed(2).replace('.', ','));
const NUMERO = /^-?\d+(,\d+)?$/;
const celula = (v) => {
  let s = v == null ? '' : String(v);
  // Texto que o Excel leria como fórmula ganha um apóstrofo na frente (números, inclusive negativos, ficam como estão).
  if (typeof v === 'string' && /^[=+\-@]/.test(s) && !NUMERO.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const simNao = (b) => (b ? 'Sim' : 'Não');

export function csvFiscal(rel) {
  const linhas = [COLUNAS];
  for (const v of rel.vendas)
    linhas.push(['NFC-e', v.situacao, v.numero, v.serie, v.chave ? `NFe${v.chave}` : '', v.data, dinheiro(v.valor), v.venda_id, '', '', v.cancelada_em, v.justificativa, v.mensagem, simNao(v.tem_xml)]);
  for (const s of rel.sem_nota) linhas.push(['Venda sem nota', 'Sem nota', '', '', '', s.data, dinheiro(s.valor), s.venda_id, '', '', '', '', '', '']);
  for (const e of rel.entradas)
    linhas.push(['NF-e compra', 'Recebida', e.numero, e.serie, e.chave ? `NFe${e.chave}` : '', e.emissao, dinheiro(e.valor), '', e.fornecedor, e.cnpj, '', '', '', simNao(e.tem_xml)]);
  return '﻿' + linhas.map((l) => l.map(celula).join(';')).join('\r\n') + '\r\n';
}

// ---------- LEIA-ME e pacote ----------
function leiaMe(rel) {
  const r = rel.resumo;
  const tot = (nome, x) => `  ${nome}: ${x.qtd} (R$ ${dinheiro(x.valor)})`;
  const L = [
    'PACOTE FISCAL PARA O CONTADOR',
    `Período: ${rel.ini} a ${rel.fim}`,
    `Exportado em: ${agora()}`,
    '',
    'TOTAIS',
    tot('NFC-e autorizadas', r.autorizadas),
    tot('NFC-e canceladas', r.canceladas),
    tot('NFC-e denegadas', r.denegadas),
    tot('NFC-e pendentes', r.pendentes),
    tot('Vendas sem nota', r.sem_nota),
    tot('Notas de compra (NF-e)', r.entradas),
    '',
    'ARQUIVOS',
    `  notas-${rel.ini}-a-${rel.fim}.csv: lista de todas as notas e vendas do período (abre no Excel)`,
    '  nfce/autorizadas, nfce/canceladas, nfce/denegadas: XML das notas de venda',
    '  nfe-compras: XML das notas de compra',
    '',
  ];
  const secao = (titulo, itens) => {
    L.push(titulo);
    L.push(...(itens.length ? itens : ['Nenhuma.']).map((i) => '  ' + i));
    L.push('');
  };
  secao(
    'NFC-E PENDENTES (a situação ainda não foi confirmada)',
    rel.vendas.filter((v) => v.situacao === 'Pendente').map((v) => `Nº ${v.numero || '(sem número)'} - venda ${v.venda_id} - ${v.status}${v.mensagem ? ' - ' + v.mensagem : ''}`)
  );
  secao('VENDAS SEM NOTA', rel.sem_nota.map((s) => `Venda ${s.venda_id} - ${s.data} - R$ ${dinheiro(s.valor)}`));
  const faltam = [];
  for (const v of rel.vendas) {
    const id = v.chave || `venda ${v.venda_id}`;
    if (v.faltam.includes('nota')) faltam.push(`${id} - XML da nota (nfce/${v.situacao.toLowerCase()}s)`);
    if (v.faltam.includes('cancelamento')) faltam.push(`${id} - XML do cancelamento (nfce/canceladas)`);
  }
  secao('XMLS QUE FALTAM (use "Buscar na Focus" e exporte de novo)', faltam);
  secao(
    'NOTAS DE COMPRA SEM XML',
    rel.entradas.filter((e) => !e.tem_xml).map((e) => `Nº ${e.numero} - ${e.fornecedor} - ${e.chave}`)
  );
  return L.join('\r\n') + '\r\n';
}

const soDigitos = (c) => String(c ?? '').replace(/\D/g, '');

export function zipFiscal(rel) {
  // Um único SELECT por tipo, com todos os ids do relatório.
  const carregar = (tipo, ids) => {
    const m = new Map();
    for (const r of st('SELECT ref_id, xml FROM xml_fiscal WHERE tipo = ? AND ref_id IN (SELECT value FROM json_each(?))').all(tipo, JSON.stringify(ids))) m.set(r.ref_id, r.xml);
    return m;
  };
  const idsNfce = rel.vendas.map((v) => v.nfce_id);
  const nfce = carregar('nfce', idsNfce);
  const canc = carregar('nfce_cancelamento', idsNfce);
  const nfe = carregar('nfe_entrada', rel.entradas.map((e) => e.id));

  const arquivos = {
    [`notas-${rel.ini}-a-${rel.fim}.csv`]: strToU8(csvFiscal(rel)),
    'LEIA-ME.txt': strToU8(leiaMe(rel)),
  };
  // Nome seguro: só os 44 dígitos da chave; sem chave válida usa o id. Nome repetido ganha -<id>.
  const guardar = (pasta, chave, prefixo, id, sufixo, xml) => {
    const d = soDigitos(chave);
    const base = d.length === 44 ? `${d}-${sufixo}` : `${prefixo}-${id}${sufixo === 'nfce' || sufixo === 'nfe' ? '' : '-' + sufixo}`;
    const nomeDe = (b) => `${pasta}/${b}.xml`;
    let nome = nomeDe(base);
    if (nome in arquivos) nome = nomeDe(`${base}-${id}`);
    arquivos[nome] = strToU8(xml);
  };
  const pasta = { Autorizada: 'autorizadas', Cancelada: 'canceladas', Denegada: 'denegadas' };
  for (const v of rel.vendas) {
    if (!pasta[v.situacao]) continue;
    const nota = nfce.get(v.nfce_id);
    if (nota) guardar(`nfce/${pasta[v.situacao]}`, v.chave, 'nfce', v.nfce_id, 'nfce', nota);
    const can = v.situacao === 'Cancelada' && canc.get(v.nfce_id);
    if (can) guardar('nfce/canceladas', v.chave, 'nfce', v.nfce_id, 'cancelamento', can);
  }
  for (const e of rel.entradas) {
    const x = nfe.get(e.id);
    if (x) guardar('nfe-compras', e.chave, 'nfe', e.id, 'nfe', x);
  }
  return zipSync(arquivos, { level: 1 });
}
