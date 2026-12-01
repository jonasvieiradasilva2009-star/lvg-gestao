// Emissão de NFC-e pela Focus NFe (API v2): montagem da nota a partir da venda,
// emissão, consulta e cancelamento. O certificado A1, o CSC e o regime (MEI = CRT 4)
// ficam cadastrados no painel da Focus NFe; aqui vão só os dados de cada nota.
import { db, st, lerConfig } from './db.js';
import { HttpError, agora, r2 } from './util.js';

const URLS = {
  homologacao: process.env.FOCUS_URL_HOMOLOGACAO || 'https://homologacao.focusnfe.com.br',
  producao: process.env.FOCUS_URL_PRODUCAO || 'https://api.focusnfe.com.br',
};
const TIMEOUT_MS = Number(process.env.FOCUS_TIMEOUT_MS) || 40_000;
const XML_TIMEOUT_MS = Number(process.env.FOCUS_XML_TIMEOUT_MS) || 8000;

// Códigos de forma de pagamento da NFC-e (tPag). PIX = 17 (código oficial da SEFAZ).
const FORMA_NFCE = { DINHEIRO: '01', CREDITO: '03', DEBITO: '04', CREDIARIO: '05', PIX: '17' };
const TEXTO_HOMOLOGACAO = 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';

const digitos = (s) => String(s ?? '').replace(/\D/g, '');

/** Data/hora local com fuso (ex.: 2026-11-28T10:15:00-04:00), como a SEFAZ exige. */
export function dataHoraComFuso(d = new Date()) {
  const p = (n) => String(Math.abs(Math.trunc(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

export function configNfce(cfg = lerConfig()) {
  const ambiente = cfg.nfce_ambiente === 'producao' ? 'producao' : 'homologacao';
  return {
    habilitada: cfg.nfce_habilitada === '1',
    ambiente,
    token: ambiente === 'producao' ? cfg.nfce_token_producao : cfg.nfce_token_homologacao,
    cnpj: digitos(cfg.empresa_cnpj),
    csosn: cfg.nfce_csosn_padrao || '102',
    cfop: cfg.nfce_cfop_padrao || '5102',
    origem: cfg.nfce_origem_padrao ?? '0',
    base: URLS[ambiente],
  };
}

/** Confere se dá para emitir e explica o que falta. */
export function verificarConfig(c) {
  const faltas = [];
  if (!c.habilitada) faltas.push('a emissão de NFC-e está desligada em Configurações');
  if (!c.token) faltas.push(`o token de ${c.ambiente === 'producao' ? 'produção' : 'homologação'} da Focus NFe não foi informado`);
  if (c.cnpj.length !== 14) faltas.push('o CNPJ da empresa não está preenchido em Configurações');
  if (faltas.length) throw new HttpError(400, 'Não é possível emitir a NFC-e: ' + faltas.join('; ') + '.');
}

/** Divide o desconto geral (e o acréscimo) da venda entre os itens, proporcional ao valor de cada um. */
function ratear(valor, bases) {
  const total = bases.reduce((s, b) => s + b, 0);
  const partes = bases.map((b) => (total > 0 ? r2((valor * b) / total) : 0));
  const dif = r2(valor - partes.reduce((s, p) => s + p, 0));
  if (dif && partes.length) {
    // A diferença de arredondamento vai para o maior item.
    const i = bases.indexOf(Math.max(...bases));
    partes[i] = r2(partes[i] + dif);
  }
  return partes;
}

/** Monta o JSON da NFC-e (formato Focus NFe) a partir de uma venda gravada. */
export function montarNFCe(vendaId, { cpfCnpj = '', nome = '' } = {}, c = configNfce()) {
  const v = db.prepare('SELECT * FROM vendas WHERE id = ?').get(vendaId);
  if (!v) throw new HttpError(404, 'Venda não encontrada');
  const itens = db
    .prepare(
      `SELECT i.*, p.codigo, p.codigo_barras, p.unidade, p.ncm, p.csosn, p.cfop, p.origem, p.nome produto_nome
       FROM venda_itens i JOIN produtos p ON p.id = i.produto_id WHERE i.venda_id = ? ORDER BY i.id`
    )
    .all(vendaId);
  const pags = db.prepare('SELECT forma, valor FROM venda_pagamentos WHERE venda_id = ? ORDER BY id').all(vendaId);

  const semNcm = itens.filter((i) => !/^\d{8}$/.test(i.ncm || ''));
  if (semNcm.length)
    throw new HttpError(400, `Informe o NCM no cadastro de: ${[...new Set(semNcm.map((i) => `${i.codigo} ${i.produto_nome}`))].join(', ')}.`, {
      produtos_sem_ncm: [...new Set(semNcm.map((i) => i.produto_id))],
    });

  const brutos = itens.map((i) => r2(i.quantidade * i.preco_unit));
  const descGeral = ratear(v.desconto, itens.map((i) => i.total));
  const acrescimo = ratear(v.acrescimo, itens.map((i) => i.total));

  const items = itens.map((i, k) => {
    const csosn = i.csosn || c.csosn;
    const ean = /^\d{8,14}$/.test(i.codigo_barras || '') ? i.codigo_barras : 'SEM GTIN';
    const desconto = r2(i.desconto + descGeral[k]);
    const item = {
      numero_item: String(k + 1),
      codigo_produto: i.codigo,
      descricao: (c.ambiente === 'homologacao' && k === 0 ? TEXTO_HOMOLOGACAO : i.descricao).slice(0, 120),
      codigo_ncm: i.ncm,
      cfop: i.cfop || (csosn === '500' ? '5405' : c.cfop),
      unidade_comercial: i.unidade,
      quantidade_comercial: i.quantidade,
      valor_unitario_comercial: i.preco_unit,
      unidade_tributavel: i.unidade,
      quantidade_tributavel: i.quantidade,
      valor_unitario_tributavel: i.preco_unit,
      valor_bruto: brutos[k],
      codigo_barras_comercial: ean,
      codigo_barras_tributavel: ean,
      icms_origem: i.origem ?? c.origem,
      icms_situacao_tributaria: csosn,
    };
    if (desconto > 0) item.valor_desconto = desconto;
    if (acrescimo[k] > 0) item.valor_outras_despesas = acrescimo[k];
    return item;
  });

  // Pagamentos: o dinheiro vai pelo valor líquido (pago - troco), assim a soma fecha com o total da nota.
  let troco = v.troco;
  const formas = [];
  for (const p of pags) {
    let valor = p.valor;
    if (p.forma === 'DINHEIRO' && troco > 0) {
      const tira = Math.min(troco, valor);
      valor = r2(valor - tira);
      troco = r2(troco - tira);
    }
    if (valor > 0) formas.push({ forma_pagamento: FORMA_NFCE[p.forma] || '99', valor_pagamento: valor });
  }

  const nota = {
    cnpj_emitente: c.cnpj,
    data_emissao: dataHoraComFuso(),
    natureza_operacao: 'VENDA AO CONSUMIDOR',
    presenca_comprador: '1',
    modalidade_frete: '9',
    local_destino: '1',
    items,
    formas_pagamento: formas,
    informacoes_adicionais_contribuinte: `Venda nº ${v.id}`,
  };
  const doc = digitos(cpfCnpj);
  if (doc) {
    if (doc.length === 11) nota.cpf_destinatario = doc;
    else if (doc.length === 14) nota.cnpj_destinatario = doc;
    else throw new HttpError(400, 'CPF/CNPJ do consumidor inválido');
    if (nome) nota.nome_destinatario = c.ambiente === 'homologacao' ? TEXTO_HOMOLOGACAO : String(nome).slice(0, 60);
    nota.indicador_inscricao_estadual_destinatario = '9';
  }
  return nota;
}

/** Configuração (ambiente, endereço e token) da Focus para uma nota já gravada: cada nota usa o ambiente em que foi emitida. */
function cfgDaNota(n) {
  const cfg = lerConfig();
  return {
    ...configNfce(cfg),
    ambiente: n.ambiente,
    base: URLS[n.ambiente],
    token: n.ambiente === 'producao' ? cfg.nfce_token_producao : cfg.nfce_token_homologacao,
  };
}

/** Chamada HTTP à Focus NFe. Lança HttpError com a mensagem da Focus em caso de erro de validação. */
async function focus(c, metodo, caminho, corpo, timeoutMs = TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(c.base + caminho, {
      method: metodo,
      headers: { Authorization: 'Basic ' + Buffer.from(c.token + ':').toString('base64'), 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const causa = e.name === 'TimeoutError' ? 'tempo esgotado' : e.cause?.code || e.cause?.message || e.message;
    const err = new HttpError(502, `Sem resposta da Focus NFe (${causa}). A nota pode ter sido autorizada: use "Consultar" antes de emitir de novo.`);
    err.semResposta = true;
    throw err;
  }
  const texto = await res.text();
  let dados = null;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = null;
  }
  return { http: res.status, dados, texto };
}

const msgErroFocus = (r) => {
  if (r.http === 401) return 'Token da Focus NFe inválido para este ambiente';
  const d = r.dados || {};
  const detalhes = Array.isArray(d.erros) ? d.erros.map((e) => [e.campo, e.mensagem].filter(Boolean).join(': ')).join('; ') : '';
  return [d.mensagem_sefaz || d.mensagem || `Erro ${r.http} na Focus NFe`, detalhes].filter(Boolean).join(' — ');
};

const stUltima = () => st('SELECT * FROM nfce WHERE venda_id = ? ORDER BY id DESC LIMIT 1');
export const ultimaNfce = (vendaId) => stUltima().get(vendaId) || null;

function gravarResposta(id, d, statusPadrao) {
  const status = d?.status || statusPadrao;
  db.prepare(
    `UPDATE nfce SET status=?, status_sefaz=COALESCE(?, status_sefaz), mensagem=?, numero=COALESCE(?, numero), serie=COALESCE(?, serie),
       chave=COALESCE(?, chave), qrcode_url=COALESCE(?, qrcode_url), url_consulta=COALESCE(?, url_consulta),
       caminho_danfe=COALESCE(?, caminho_danfe), caminho_xml=COALESCE(?, caminho_xml), caminho_xml_cancelamento=COALESCE(?, caminho_xml_cancelamento), contingencia=?, atualizada_em=? WHERE id=?`
  ).run(
    status,
    d?.status_sefaz ?? null,
    d?.mensagem_sefaz ?? d?.mensagem ?? null,
    d?.numero != null ? String(d.numero) : null,
    d?.serie != null ? String(d.serie) : null,
    d?.chave_nfe ? String(d.chave_nfe).replace(/^NFe/, '') : null,
    d?.qrcode_url ?? null,
    d?.url_consulta_nf ?? null,
    d?.caminho_danfe ?? null,
    d?.caminho_xml_nota_fiscal ?? null,
    d?.caminho_xml_cancelamento ?? null,
    d?.contingencia_offline ? 1 : 0,
    agora(),
    id
  );
  return db.prepare('SELECT * FROM nfce WHERE id = ?').get(id);
}

/** Emite a NFC-e de uma venda. Cada tentativa usa uma referência nova. */
export async function emitirNfce(vendaId, { cpfCnpj, nome } = {}, usuarioId) {
  const c = configNfce();
  verificarConfig(c);
  const v = db.prepare('SELECT status FROM vendas WHERE id = ?').get(vendaId);
  if (!v) throw new HttpError(404, 'Venda não encontrada');
  if (v.status !== 'CONCLUIDA') throw new HttpError(400, 'Só é possível emitir NFC-e de venda concluída');
  const ult = ultimaNfce(vendaId);
  if (ult?.status === 'autorizado') throw new HttpError(400, `Esta venda já tem NFC-e autorizada (nº ${ult.numero})`);
  if (ult && ['processando_autorizacao', 'sem_resposta'].includes(ult.status))
    throw new HttpError(400, 'A última tentativa ficou sem resposta. Use "Consultar" para saber se a nota foi autorizada antes de emitir de novo.');

  const nota = montarNFCe(vendaId, { cpfCnpj, nome }, c);
  const tentativa = db.prepare('SELECT COUNT(*) n FROM nfce WHERE venda_id = ?').get(vendaId).n + 1;
  const ref = `pdv-${c.cnpj}-${vendaId}-${tentativa}${c.ambiente === 'homologacao' ? '-h' : ''}`;
  const id = db
    .prepare('INSERT INTO nfce (venda_id, ref, ambiente, status, cpf_cnpj_destinatario, usuario_id, criada_em) VALUES (?,?,?,?,?,?,?)')
    .run(vendaId, ref, c.ambiente, 'enviando', nota.cpf_destinatario || nota.cnpj_destinatario || null, usuarioId, agora()).lastInsertRowid;

  let r;
  try {
    r = await focus(c, 'POST', `/v2/nfce?ref=${encodeURIComponent(ref)}`, nota);
  } catch (e) {
    if (e.semResposta) gravarResposta(id, { mensagem: e.message }, 'sem_resposta');
    throw e;
  }
  if (r.dados?.status) {
    const nota = gravarResposta(id, r.dados, r.dados.status);
    await guardarXmlNfce(id);
    return nota;
  }
  // Erro de validação ou de configuração na Focus (nota não foi enviada à SEFAZ).
  return gravarResposta(id, { mensagem: msgErroFocus(r) }, 'erro');
}

/** Atualiza a situação da última NFC-e da venda consultando a Focus NFe. */
export async function consultarNfce(vendaId) {
  const ult = ultimaNfce(vendaId);
  if (!ult) throw new HttpError(404, 'Esta venda ainda não tem NFC-e');
  const c = cfgDaNota(ult);
  const r = await focus(c, 'GET', `/v2/nfce/${encodeURIComponent(ult.ref)}`);
  if (r.http === 404) return gravarResposta(ult.id, { mensagem: 'Nota não encontrada na Focus NFe: não chegou a ser emitida. Pode emitir de novo.' }, 'erro');
  if (r.dados?.status) {
    const nota = gravarResposta(ult.id, r.dados, r.dados.status);
    await guardarXmlNfce(ult.id);
    return nota;
  }
  throw new HttpError(502, msgErroFocus(r));
}

/** Cancela a NFC-e autorizada da venda (a SEFAZ aceita até 30 minutos após a emissão). */
export async function cancelarNfce(vendaId, justificativa) {
  const j = String(justificativa || '').trim();
  if (j.length < 15 || j.length > 255) throw new HttpError(400, 'A justificativa do cancelamento deve ter entre 15 e 255 caracteres');
  const ult = ultimaNfce(vendaId);
  if (!ult || ult.status !== 'autorizado') throw new HttpError(400, 'Esta venda não tem NFC-e autorizada para cancelar');
  const c = cfgDaNota(ult);
  const r = await focus(c, 'DELETE', `/v2/nfce/${encodeURIComponent(ult.ref)}`, { justificativa: j });
  const d = r.dados || {};
  if (d.status === 'cancelado' || d.codigo === 'already_processed') {
    db.prepare("UPDATE nfce SET status='cancelado', cancelada_em=?, justificativa_cancelamento=?, mensagem=?, caminho_xml_cancelamento=COALESCE(?, caminho_xml_cancelamento), atualizada_em=? WHERE id=?").run(
      agora(),
      j,
      d.mensagem_sefaz || d.mensagem || 'Cancelamento homologado',
      d.caminho_xml_cancelamento ?? null,
      agora(),
      ult.id
    );
    await guardarXmlNfce(ult.id);
    return db.prepare('SELECT * FROM nfce WHERE id = ?').get(ult.id);
  }
  throw new HttpError(400, 'A SEFAZ não aceitou o cancelamento: ' + msgErroFocus(r));
}

// ---------- XMLs guardados no banco ----------
const PAUSA_XML = "(n.xml_falhou_em IS NULL OR n.xml_falhou_em < datetime('now','localtime','-10 minutes'))";
const SEM_XML_NOTA = "n.status IN ('autorizado','cancelado','denegado') AND NOT EXISTS (SELECT 1 FROM xml_fiscal x WHERE x.tipo='nfce' AND x.ref_id=n.id)";
const SEM_XML_CANC = "n.status = 'cancelado' AND NOT EXISTS (SELECT 1 FROM xml_fiscal x WHERE x.tipo='nfce_cancelamento' AND x.ref_id=n.id)";
const PERIODO_PROD = "n.ambiente = 'producao' AND substr(n.criada_em,1,10) BETWEEN ? AND ?";

/** Baixa o conteúdo de um arquivo da Focus (caminho relativo → base do ambiente da nota). */
async function baixarArquivo(c, caminho, chave) {
  const url = /^https?:/i.test(caminho) ? caminho : c.base + caminho;
  const res = await fetch(url, { signal: AbortSignal.timeout(XML_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  if (!xml.trim()) throw new Error('arquivo vazio');
  if (xml.length > 1_048_576) throw new Error('arquivo grande demais');
  if (!xml.replace(/^﻿/, '').trimStart().startsWith('<')) throw new Error('conteúdo não é XML');
  const ch = digitos(chave);
  if (ch.length !== 44 || !xml.includes(ch)) throw new Error('XML não corresponde à chave da nota');
  return xml;
}

/**
 * Baixa e guarda no banco o que faltar dos XMLs de uma NFC-e (nota e, se cancelada, cancelamento).
 * Nunca lança: a falha só é registrada (nfce.xml_falhou_em) para tentar de novo mais tarde.
 */
export async function guardarXmlNfce(nfceId) {
  try {
    const n = st('SELECT * FROM nfce WHERE id = ?').get(nfceId);
    if (!n || !['autorizado', 'cancelado', 'denegado'].includes(n.status)) return;
    const c = cfgDaNota(n);
    const tem = (tipo) => !!st('SELECT 1 FROM xml_fiscal WHERE tipo = ? AND ref_id = ?').get(tipo, nfceId);
    const alvos = [];
    if (!tem('nfce')) alvos.push(['nfce', n.caminho_xml]);
    if (n.status === 'cancelado' && !tem('nfce_cancelamento')) alvos.push(['nfce_cancelamento', n.caminho_xml_cancelamento]);
    let falhou = false;
    for (const [tipo, caminho] of alvos) {
      try {
        if (!caminho) throw new Error('caminho do XML ainda não informado pela Focus');
        const xml = await baixarArquivo(c, caminho, n.chave);
        st('INSERT OR IGNORE INTO xml_fiscal (tipo, ref_id, chave, xml, criado_em) VALUES (?,?,?,?,?)').run(tipo, nfceId, n.chave, xml, agora());
      } catch (e) {
        falhou = true;
        console.error(`XML ${tipo} da NFC-e ${nfceId} não baixado: ${e.message}`);
      }
    }
    if (falhou) st('UPDATE nfce SET xml_falhou_em = ? WHERE id = ?').run(agora(), nfceId);
    else if (n.xml_falhou_em) st('UPDATE nfce SET xml_falhou_em = NULL WHERE id = ?').run(nfceId);
  } catch (e) {
    console.error(`Falha ao guardar o XML da NFC-e ${nfceId}: ${e.message}`);
  }
}

/** Ids de NFC-e de produção do período que ainda não têm o XML da nota / do cancelamento guardado. */
export function xmlFaltando(ini, fim) {
  const ids = (cond) => db.prepare(`SELECT n.id FROM nfce n WHERE ${PERIODO_PROD} AND ${cond} ORDER BY n.id`).all(ini, fim).map((r) => r.id);
  return { nota: ids(SEM_XML_NOTA), cancelamento: ids(SEM_XML_CANC) };
}

/**
 * Completa os XMLs que faltam no período (até 25 notas por chamada, 4 ao mesmo tempo).
 * Os trabalhadores param de pegar notas novas após FOCUS_BUSCA_ORCAMENTO_MS (45 s), para ficar abaixo do limite de 100 s do proxy.
 */
export async function buscarXmlsFaltantes({ ini, fim }) {
  const inicio = Date.now();
  const orcamento = Number(process.env.FOCUS_BUSCA_ORCAMENTO_MS) || 45_000;
  const pendentes = () =>
    db
      .prepare(`SELECT n.* FROM nfce n WHERE ${PERIODO_PROD} AND ((${SEM_XML_NOTA}) OR (${SEM_XML_CANC})) AND ${PAUSA_XML} ORDER BY n.id`)
      .all(ini, fim);
  const faltou = (id) => {
    const { nota, cancelamento } = xmlFaltando(ini, fim);
    return nota.includes(id) || cancelamento.includes(id);
  };
  let baixados = 0;
  let falhas = 0;
  const processar = async (n) => {
    // Sem o caminho do XML (da nota ou do cancelamento), pergunta à Focus primeiro.
    if (!n.caminho_xml || (n.status === 'cancelado' && !n.caminho_xml_cancelamento)) {
      try {
        const r = await focus(cfgDaNota(n), 'GET', `/v2/nfce/${encodeURIComponent(n.ref)}`, undefined, XML_TIMEOUT_MS);
        if (r.dados?.status) gravarResposta(n.id, r.dados, r.dados.status);
      } catch (e) {
        console.error(`Consulta da NFC-e ${n.id} falhou: ${e.message}`);
      }
    }
    await guardarXmlNfce(n.id);
    if (faltou(n.id)) falhas++;
    else baixados++;
  };
  const fila = pendentes().slice(0, 25);
  await Promise.all(
    Array.from({ length: Math.min(4, fila.length) }, async () => {
      while (fila.length && Date.now() - inicio < orcamento) await processar(fila.shift());
    })
  );
  return { baixados, falhas, restantes: pendentes().length };
}

/** Baixa o DANFE NFC-e (HTML) da Focus para imprimir. */
export async function danfeNfce(vendaId) {
  const ult = ultimaNfce(vendaId);
  if (!ult?.caminho_danfe) throw new HttpError(404, 'DANFE não disponível para esta venda');
  const base = URLS[ult.ambiente];
  const url = /^https?:/i.test(ult.caminho_danfe) ? ult.caminho_danfe : base + ult.caminho_danfe;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new HttpError(502, 'Não foi possível baixar o DANFE da Focus NFe');
  }
  if (!res.ok) throw new HttpError(502, `A Focus NFe respondeu ${res.status} ao baixar o DANFE`);
  const html = await res.text();
  const origem = new URL(url).origin;
  // <base> para que imagens e estilos relativos do DANFE carreguem do servidor da Focus.
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}<base href="${origem}/">`) : `<base href="${origem}/">${html}`;
}
