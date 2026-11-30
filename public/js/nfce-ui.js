// Telas da NFC-e: emitir, consultar, cancelar e imprimir o DANFE.
import { api, esc, estado, modal, formModal, toast, acessivel, dataHoraBR } from './core.js';
import { imprimirDocumento } from './cupom.js';

export const nfceAtiva = () => estado.config.nfce_habilitada === '1';
const homologacao = () => estado.config.nfce_ambiente !== 'producao';

const STATUS = {
  autorizado: ['Autorizada', 'ok'],
  cancelado: ['Cancelada', 'danger'],
  erro_autorizacao: ['Rejeitada', 'danger'],
  denegado: ['Denegada', 'danger'],
  erro: ['Não enviada', 'warn'],
  sem_resposta: ['Sem resposta', 'warn'],
  processando_autorizacao: ['Processando', 'info'],
  enviando: ['Enviando', 'info'],
};
export function badgeNfce(status, numero) {
  if (!status) return '<span class="muted">—</span>';
  const [t, c] = STATUS[status] || [status, ''];
  return `<span class="badge ${c}">${esc(t)}${status === 'autorizado' && numero ? ` nº ${esc(numero)}` : ''}</span>`;
}

/** Baixa o DANFE pelo servidor (que busca na Focus NFe) e imprime. */
export async function imprimirDanfe(vendaId) {
  const res = await fetch(`/api/vendas/${vendaId}/nfce/danfe`, { headers: { Authorization: 'Bearer ' + estado.token } });
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      msg = (await res.json()).erro || msg;
    } catch {}
    throw new Error(msg);
  }
  imprimirDocumento(await res.text());
}

function mostrarResultado(n, vendaId) {
  const ok = n.status === 'autorizado';
  return modal({
    titulo: ok ? `NFC-e nº ${n.numero} autorizada` : 'NFC-e não autorizada',
    tamanho: 'sm',
    corpo: ok
      ? `<div class="troco-grande" style="margin-bottom:8px"><div>AUTORIZADA</div><div class="valor" style="font-size:26px">nº ${esc(n.numero)} · série ${esc(n.serie || '')}</div></div>
         <p class="muted" style="word-break:break-all;margin:0">Chave ${esc(n.chave || '')}${n.contingencia ? '<br><b>Emitida em contingência offline</b>: será transmitida quando a SEFAZ voltar.' : ''}</p>
         ${homologacao() ? '<p class="aviso warn mt" style="margin-bottom:0">Ambiente de homologação: nota de teste, sem valor fiscal.</p>' : ''}`
      : `<div class="aviso danger" style="margin:0">${esc(n.mensagem || 'Erro desconhecido')}</div>
         <p class="muted mt" style="margin-bottom:0">A venda continua salva. Corrija o problema e emita de novo em Vendas.</p>`,
    botoes: ok
      ? [
          { texto: 'Fechar', valor: null },
          {
            texto: 'Imprimir DANFE',
            classe: 'btn-primary',
            acao: async () => {
              await imprimirDanfe(vendaId);
              return true;
            },
          },
        ]
      : [{ texto: 'OK', classe: 'btn-primary', valor: null }],
  });
}

/** Pergunta CPF/CNPJ (opcional) e emite a NFC-e da venda. Retorna a nota ou null. */
export async function emitirNfceModal(venda) {
  const n = await formModal({
    titulo: `Emitir NFC-e da venda nº ${venda.id}`,
    tamanho: 'sm',
    campos: [
      { nome: 'cpf_cnpj', rotulo: 'CPF ou CNPJ na nota (opcional)', attrs: 'inputmode="numeric" autocomplete="off" autofocus', placeholder: 'Deixe em branco se o cliente não pediu' },
    ],
    valores: { cpf_cnpj: venda.cliente_doc || '' },
    extra: homologacao() ? '<p class="aviso warn mt" style="margin-bottom:0">Ambiente de homologação: a nota sai sem valor fiscal.</p>' : '',
    textoSalvar: 'Emitir',
    salvar: async (d) => {
      const doc = d.cpf_cnpj.replace(/\D/g, '');
      if (doc && doc.length !== 11 && doc.length !== 14) throw new Error('CPF deve ter 11 dígitos e CNPJ 14');
      return api.post(`/vendas/${venda.id}/nfce`, { cpf_cnpj: doc, nome: venda.cliente || '' });
    },
  });
  if (!n) return null;
  await mostrarResultado(n, venda.id);
  return n;
}

/** Bloco da NFC-e no detalhe da venda, com os botões de ação. */
export function painelNfceHtml(v) {
  if (!nfceAtiva() && !v.nfce) return '';
  const n = v.nfce;
  const acoes = [];
  if (v.status === 'CONCLUIDA' && nfceAtiva() && (!n || ['erro', 'erro_autorizacao', 'cancelado', 'denegado'].includes(n.status)))
    acoes.push('<button class="btn btn-sm btn-primary" data-nfce="emitir">Emitir NFC-e</button>');
  if (n && ['sem_resposta', 'processando_autorizacao', 'enviando', 'autorizado'].includes(n.status)) acoes.push('<button class="btn btn-sm" data-nfce="consultar">Consultar na SEFAZ</button>');
  if (n?.status === 'autorizado') {
    acoes.push('<button class="btn btn-sm" data-nfce="danfe">Imprimir DANFE</button>');
    if (acessivel('vendas.cancelar')) acoes.push('<button class="btn btn-sm btn-danger" data-nfce="cancelar">Cancelar NFC-e</button>');
  }
  return `<div class="previa mt">
    <div class="linha-total" style="padding:0"><b>NFC-e</b><span>${badgeNfce(n?.status, n?.numero)}</span></div>
    ${
      n
        ? `<small class="muted" style="display:block;word-break:break-all">${n.chave ? `Chave ${esc(n.chave)}<br>` : ''}${n.mensagem ? esc(n.mensagem) + '<br>' : ''}${
            n.ambiente === 'homologacao' ? 'Homologação (teste) · ' : ''
          }${dataHoraBR(n.atualizada_em || n.criada_em)}${n.cpf_cnpj_destinatario ? ` · CPF/CNPJ ${esc(n.cpf_cnpj_destinatario)}` : ''}${
            n.justificativa_cancelamento ? `<br>Cancelada: ${esc(n.justificativa_cancelamento)}` : ''
          }</small>`
        : '<small class="muted">Nenhuma NFC-e emitida para esta venda.</small>'
    }
    ${acoes.length ? `<div class="acoes mt" style="justify-content:flex-start;flex-wrap:wrap;margin-top:8px">${acoes.join('')}</div>` : ''}
  </div>`;
}

/** Trata os cliques do painel. Retorna true se algo mudou. */
export async function acaoNfce(acao, v) {
  if (acao === 'emitir') return !!(await emitirNfceModal(v));
  if (acao === 'danfe') {
    await imprimirDanfe(v.id);
    return false;
  }
  if (acao === 'consultar') {
    const n = await api.post(`/vendas/${v.id}/nfce/consultar`);
    toast(`Situação na SEFAZ: ${(STATUS[n.status] || [n.status])[0]}${n.numero ? ` nº ${n.numero}` : ''}.`, n.status === 'autorizado' ? 'ok' : '');
    return true;
  }
  if (acao === 'cancelar') {
    const r = await formModal({
      titulo: `Cancelar NFC-e nº ${v.nfce.numero}`,
      tamanho: 'sm',
      campos: [{ nome: 'justificativa', rotulo: 'Justificativa (15 a 255 caracteres)', tipo: 'textarea', obrigatorio: true, attrs: 'maxlength="255" autofocus' }],
      extra: '<p class="muted mt" style="margin-bottom:0">A SEFAZ só aceita o cancelamento até 30 minutos depois da emissão. Depois de cancelar a NFC-e, cancele também a venda, se for o caso.</p>',
      textoSalvar: 'Cancelar NFC-e',
      salvar: (d) => {
        if (d.justificativa.length < 15) throw new Error('A justificativa precisa ter pelo menos 15 caracteres');
        return api.post(`/vendas/${v.id}/nfce/cancelar`, d);
      },
    });
    if (r) toast('NFC-e cancelada na SEFAZ.', 'ok');
    return !!r;
  }
  return false;
}

