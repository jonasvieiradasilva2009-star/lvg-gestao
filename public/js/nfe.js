// Leitura do XML da NF-e (modelo 55/65) no navegador.

const filhos = (no, nome) => (no ? [...no.getElementsByTagNameNS('*', nome)] : []);
const um = (no, nome) => filhos(no, nome)[0] || null;
const txt = (no, nome) => (um(no, nome)?.textContent || '').trim();
const numero = (no, nome) => Number(txt(no, nome)) || 0;
const semGtin = (e) => (/^\d{8,14}$/.test(e) ? e : '');

/** Converte o texto do XML em { chave, numero, serie, emissao, emitente, itens, duplicatas, total }. */
export function lerNFe(texto) {
  const doc = new DOMParser().parseFromString(texto, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('O arquivo não é um XML válido.');
  const inf = um(doc, 'infNFe');
  if (!inf) throw new Error('Este XML não é de uma NF-e. Use o arquivo .xml da nota que o fornecedor enviou.');
  const chave = ((inf.getAttribute('Id') || '').replace(/^NFe/, '') || txt(doc, 'chNFe')).replace(/\D/g, '');
  const ide = um(inf, 'ide');
  const emit = um(inf, 'emit');
  const end = um(emit, 'enderEmit');
  const itens = filhos(inf, 'det').map((det) => {
    const p = um(det, 'prod');
    const imp = um(det, 'imposto');
    const icms = um(imp, 'ICMS');
    const item = {
      n: Number(det.getAttribute('nItem')) || 0,
      cProd: txt(p, 'cProd'),
      cEAN: semGtin(txt(p, 'cEAN')),
      cEANTrib: semGtin(txt(p, 'cEANTrib')),
      xProd: txt(p, 'xProd'),
      NCM: txt(p, 'NCM'),
      CFOP: txt(p, 'CFOP'),
      uCom: txt(p, 'uCom').toUpperCase(),
      qCom: numero(p, 'qCom'),
      vUnCom: numero(p, 'vUnCom'),
      uTrib: txt(p, 'uTrib').toUpperCase(),
      qTrib: numero(p, 'qTrib'),
      vProd: numero(p, 'vProd'),
      vFrete: numero(p, 'vFrete'),
      vSeg: numero(p, 'vSeg'),
      vDesc: numero(p, 'vDesc'),
      vOutro: numero(p, 'vOutro'),
      vIPI: numero(um(imp, 'IPI'), 'vIPI'),
      vST: numero(icms, 'vICMSST') + numero(icms, 'vFCPST'),
    };
    // Custo real do item: produto - desconto + frete + seguro + outras + IPI + ST.
    item.custoTotal = Math.round((item.vProd - item.vDesc + item.vFrete + item.vSeg + item.vOutro + item.vIPI + item.vST) * 100) / 100;
    return item;
  });
  if (!itens.length) throw new Error('A nota não tem itens.');
  const tot = um(inf, 'ICMSTot');
  return {
    chave,
    modelo: txt(ide, 'mod'),
    numero: txt(ide, 'nNF'),
    serie: txt(ide, 'serie'),
    emissao: (txt(ide, 'dhEmi') || txt(ide, 'dEmi')).slice(0, 10),
    emitente: {
      cnpj: txt(emit, 'CNPJ') || txt(emit, 'CPF'),
      nome: txt(emit, 'xNome'),
      fantasia: txt(emit, 'xFant'),
      telefone: txt(end, 'fone'),
      endereco: [txt(end, 'xLgr'), txt(end, 'nro'), txt(end, 'xBairro'), [txt(end, 'xMun'), txt(end, 'UF')].filter(Boolean).join('/')].filter(Boolean).join(', '),
    },
    itens,
    duplicatas: filhos(um(inf, 'cobr'), 'dup').map((d) => ({ numero: txt(d, 'nDup'), vencimento: txt(d, 'dVenc'), valor: numero(d, 'vDup') })),
    total: numero(tot, 'vNF'),
    totais: { produtos: numero(tot, 'vProd'), frete: numero(tot, 'vFrete'), desconto: numero(tot, 'vDesc'), ipi: numero(tot, 'vIPI'), st: numero(tot, 'vST') },
  };
}

const UNIDADES = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC'];
const SINONIMOS = { UND: 'UN', UNID: 'UN', UNIDADE: 'UN', U: 'UN', PCT: 'UN', FD: 'UN', KGS: 'KG', LT: 'L', LTS: 'L', MT: 'M', PCA: 'PC', PECA: 'PC', GR: 'G' };
export function unidadeVenda(u) {
  const x = String(u || '').toUpperCase().replace(/[^A-Z]/g, '');
  const y = SINONIMOS[x] || x;
  return UNIDADES.includes(y) && y !== 'CX' ? y : 'UN';
}

/** Sugestão de fator: quando a unidade comercial é caixa/fardo e a tributável é unidade. */
export function fatorSugerido(it) {
  if (it.uTrib && it.uCom && it.uTrib !== it.uCom && it.qCom > 0 && it.qTrib > it.qCom) {
    const f = it.qTrib / it.qCom;
    if (Math.abs(f - Math.round(f)) < 1e-6) return Math.round(f);
  }
  return 1;
}
