// Leitura de planilhas no navegador, sem bibliotecas: CSV (; , ou tab) e Excel .xlsx.

/** Lê um arquivo e devolve as linhas como arrays de células. */
export async function lerPlanilha(arquivo) {
  const nome = arquivo.name.toLowerCase();
  const buf = await arquivo.arrayBuffer();
  if (nome.endsWith('.xlsx') || nome.endsWith('.xlsm')) return lerXlsx(buf);
  if (nome.endsWith('.xls')) throw new Error('Arquivos .xls (Excel antigo) não são aceitos. No Excel, use "Salvar como" e escolha "Pasta de Trabalho do Excel (.xlsx)" ou "CSV".');
  return lerCsv(decodificar(buf));
}

function decodificar(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    // CSV salvo pelo Excel em português costuma vir em Windows-1252.
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export function lerCsv(txt) {
  const primeira = txt.split(/\r?\n/, 1)[0] || '';
  const conta = (c) => primeira.split(c).length - 1;
  const sep = [';', '\t', ','].reduce((m, c) => (conta(c) > conta(m) ? c : m), ';');
  const linhas = [];
  let linha = [];
  let cel = '';
  let aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (aspas) {
      if (ch === '"' && txt[i + 1] === '"') {
        cel += '"';
        i++;
      } else if (ch === '"') aspas = false;
      else cel += ch;
    } else if (ch === '"' && cel === '') aspas = true;
    else if (ch === sep) {
      linha.push(cel);
      cel = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && txt[i + 1] === '\n') i++;
      linha.push(cel);
      linhas.push(linha);
      linha = [];
      cel = '';
    } else cel += ch;
  }
  if (cel !== '' || linha.length) {
    linha.push(cel);
    linhas.push(linha);
  }
  return linhas.filter((l) => l.some((c) => String(c).trim() !== ''));
}

// ---------- XLSX: zip + XML ----------
async function abrirZip(buf) {
  const dv = new DataView(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Arquivo Excel inválido ou corrompido');
  const total = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const arquivos = {};
  for (let i = 0; i < total; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamanho = dv.getUint32(p + 20, true);
    const nLen = dv.getUint16(p + 28, true);
    const eLen = dv.getUint16(p + 30, true);
    const cLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    arquivos[dec.decode(new Uint8Array(buf, p + 46, nLen))] = { metodo, tamanho, local };
    p += 46 + nLen + eLen + cLen;
  }
  return async (nome) => {
    const a = arquivos[nome];
    if (!a) return null;
    const ini = a.local + 30 + dv.getUint16(a.local + 26, true) + dv.getUint16(a.local + 28, true);
    const dados = new Uint8Array(buf, ini, a.tamanho);
    if (a.metodo === 0) return dec.decode(dados);
    if (a.metodo !== 8) throw new Error('Compressão do arquivo Excel não suportada');
    const fluxo = new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(fluxo).text();
  };
}

const xml = (txt) => new DOMParser().parseFromString(txt, 'application/xml');
const tags = (no, nome) => [...no.getElementsByTagNameNS('*', nome)];
const colunaIndice = (ref) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function lerXlsx(buf) {
  const ler = await abrirZip(buf);
  // Primeira aba da pasta de trabalho.
  let caminho = 'xl/worksheets/sheet1.xml';
  const wb = await ler('xl/workbook.xml');
  const rels = await ler('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const aba = tags(xml(wb), 'sheet')[0];
    const rid = aba?.getAttribute('r:id') || aba?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const rel = tags(xml(rels), 'Relationship').find((r) => r.getAttribute('Id') === rid);
    if (rel) {
      const alvo = rel.getAttribute('Target');
      caminho = alvo.startsWith('/') ? alvo.slice(1) : 'xl/' + alvo.replace(/^\.\//, '');
    }
  }
  const sstTxt = await ler('xl/sharedStrings.xml');
  const compartilhadas = sstTxt ? tags(xml(sstTxt), 'si').map((si) => tags(si, 't').map((t) => t.textContent).join('')) : [];
  const folhaTxt = await ler(caminho);
  if (!folhaTxt) throw new Error('Não encontrei a primeira aba da planilha');
  const linhas = [];
  for (const row of tags(xml(folhaTxt), 'row')) {
    const linha = [];
    let proxima = 0;
    for (const c of tags(row, 'c')) {
      const ref = c.getAttribute('r');
      const idx = ref ? colunaIndice(ref) : proxima;
      proxima = idx + 1;
      const tipo = c.getAttribute('t');
      const v = tags(c, 'v')[0]?.textContent;
      let valor = '';
      if (tipo === 's') valor = compartilhadas[Number(v)] ?? '';
      else if (tipo === 'inlineStr') valor = tags(c, 't').map((t) => t.textContent).join('');
      else if (tipo === 'b') valor = v === '1' ? 'Sim' : 'Não';
      else if (tipo === 'str' || tipo === 'e') valor = v ?? '';
      else if (v !== undefined && v !== '') valor = Number(v);
      linha[idx] = valor;
    }
    linhas.push(Array.from(linha, (x) => x ?? ''));
  }
  return linhas.filter((l) => l.some((c) => String(c).trim() !== ''));
}
