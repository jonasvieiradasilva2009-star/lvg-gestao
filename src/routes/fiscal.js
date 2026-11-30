// Rotas da NFC-e: emitir, consultar, cancelar e imprimir o DANFE de uma venda.
import { db } from '../db.js';
import { exigir } from '../auth.js';
import { h, int, texto, HttpError } from '../util.js';
import { emitirNfce, consultarNfce, cancelarNfce, danfeNfce } from '../fiscal.js';

/** O operador só mexe na NFC-e das próprias vendas, a menos que veja as vendas de todos. */
function vendaPermitida(req) {
  const id = int(req.params.id, 'Venda', { min: 1 });
  const v = db.prepare('SELECT usuario_id FROM vendas WHERE id = ?').get(id);
  if (!v) throw new HttpError(404, 'Venda não encontrada');
  if (v.usuario_id !== req.usuario.id && !req.pode('vendas.todos')) throw new HttpError(403, 'Você só pode emitir NFC-e das suas próprias vendas');
  return id;
}

export function rotasFiscal(r) {
  r.post(
    '/vendas/:id/nfce',
    exigir('pdv', 'vendas'),
    h(async (req, res) => {
      const id = vendaPermitida(req);
      const n = await emitirNfce(id, { cpfCnpj: texto(req.body?.cpf_cnpj, 'CPF/CNPJ', { max: 20 }), nome: texto(req.body?.nome, 'Nome', { max: 60 }) }, req.usuario.id);
      res.status(n.status === 'autorizado' ? 201 : 200).json(n);
    })
  );

  r.post(
    '/vendas/:id/nfce/consultar',
    exigir('pdv', 'vendas'),
    h(async (req, res) => res.json(await consultarNfce(vendaPermitida(req))))
  );

  r.post(
    '/vendas/:id/nfce/cancelar',
    exigir('vendas.cancelar'),
    h(async (req, res) => res.json(await cancelarNfce(vendaPermitida(req), req.body?.justificativa)))
  );

  r.get(
    '/vendas/:id/nfce/danfe',
    exigir('pdv', 'vendas'),
    h(async (req, res) => {
      const html = await danfeNfce(vendaPermitida(req));
      res.type('html').send(html);
    })
  );
}
