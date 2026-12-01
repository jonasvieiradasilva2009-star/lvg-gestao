// Focus NFe simulada para os testes (nenhuma nota real é emitida).
import http from 'node:http';

export const TOKEN = 'tok-homolog';

export async function iniciarFocus() {
  const notas = new Map();
  const simul = { cair: false, ultimo: null, numero: 100, xmlFalha: false, xmlHtml: false, atrasoXmlMs: 0 };
  const servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => (corpo += c));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://x');
      const json = (status, d) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(d));
      };
      if (url.pathname.startsWith('/notas_fiscais_consumidor/')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end('<html><head><title>DANFE</title></head><body>DANFE NFC-e <img src="/img/qr.png"></body></html>');
      }
      if (url.pathname.startsWith('/arquivos/')) {
        if (simul.atrasoXmlMs) await new Promise((r) => setTimeout(r, simul.atrasoXmlMs));
        if (simul.xmlHtml) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          return res.end('<html>erro</html>');
        }
        if (simul.xmlFalha) {
          res.writeHead(500);
          return res.end('erro');
        }
        const x = url.pathname.slice('/arquivos/'.length).replace(/\.xml$/, '');
        const chave = '1126' + String(parseInt(x, 10)).padStart(40, '0'); // a mesma chave que a autorização devolve
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return res.end(`<?xml version="1.0"?><nfeProc><infNFe Id="NFe${chave}"/><x>${x}</x></nfeProc>`);
      }
      if (req.headers.authorization !== 'Basic ' + Buffer.from(TOKEN + ':').toString('base64')) {
        res.writeHead(401, { 'Content-Type': 'text/html' });
        return res.end('HTTP Basic: Access denied.');
      }
      const ref = decodeURIComponent(url.pathname.split('/')[3] || url.searchParams.get('ref') || '');
      if (req.method === 'POST' && url.pathname === '/v2/nfce') {
        const n = JSON.parse(corpo);
        simul.ultimo = n;
        const itens = n.items.reduce((s, i) => s + i.valor_bruto - (i.valor_desconto || 0) + (i.valor_outras_despesas || 0), 0);
        const pago = n.formas_pagamento.reduce((s, p) => s + p.valor_pagamento, 0);
        if (Math.abs(itens - pago) > 0.005) return json(422, { codigo: 'erro_validacao', mensagem: 'Valor dos pagamentos difere do total', erros: [{ campo: 'formas_pagamento', mensagem: `${pago} != ${itens}` }] });
        let d;
        if (n.items.some((i) => i.codigo_ncm === '99999999')) d = { status: 'erro_autorizacao', status_sefaz: '778', mensagem_sefaz: 'Rejeição: Informado NCM inexistente' };
        else {
          const numero = String(++simul.numero);
          d = {
            status: 'autorizado',
            status_sefaz: '100',
            mensagem_sefaz: 'Autorizado o uso da NF-e',
            chave_nfe: 'NFe1126' + numero.padStart(40, '0'),
            numero,
            serie: '1',
            caminho_danfe: `/notas_fiscais_consumidor/NFe${numero}.html`,
            caminho_xml_nota_fiscal: `/arquivos/${numero}.xml`,
            qrcode_url: 'https://sefaz.ro.gov.br/qr?p=' + numero,
            url_consulta_nf: 'https://sefaz.ro.gov.br/consulta',
          };
        }
        notas.set(ref, { ...d, ref });
        if (simul.cair) return req.socket.destroy(); // autoriza, mas a resposta se perde
        return json(d.status === 'autorizado' ? 201 : 200, { ...d, ref });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/v2/nfce/')) {
        return notas.has(ref) ? json(200, notas.get(ref)) : json(404, { codigo: 'nfce_nao_encontrada', mensagem: 'Nota fiscal não encontrada' });
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/v2/nfce/')) {
        const n = notas.get(ref);
        if (!n) return json(404, { codigo: 'nfce_nao_encontrada' });
        const j = JSON.parse(corpo || '{}').justificativa || '';
        if (j.length < 15) return json(400, { codigo: 'requisicao_invalida', mensagem: 'Parâmetro "justificativa" deve ter entre 15 e 255 caracteres' });
        n.status = 'cancelado';
        n.caminho_xml_cancelamento = `/arquivos/${n.numero}-can.xml`;
        return json(200, { status: 'cancelado', status_sefaz: '135', mensagem_sefaz: 'Evento registrado e vinculado a NF-e', caminho_xml_cancelamento: n.caminho_xml_cancelamento });
      }
      json(404, { codigo: 'nao_encontrado' });
    });
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${servidor.address().port}`, notas, simul, TOKEN, fechar: () => servidor.close() };
}
