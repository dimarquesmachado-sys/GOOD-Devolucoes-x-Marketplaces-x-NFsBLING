// ════════════════════════════════════════════════════════════════════
//  amb-devolucoes · lib/admin-helpers  (AMB Devol. b71)
//  Os ajudantes que o modulo de rotas do painel pede. Desde o b703 as
//  buscas de NF/pedido no Bling sao a peca unica lib/bling-buscas.js
//  (a GOOD usa a mesma); aqui ficam so o motivo da devolucao do ML e a
//  NF do envio, recebendo por injecao o chamarBling/chamarML/sleep.
// ════════════════════════════════════════════════════════════════════
'use strict';

module.exports = function criar({ chamarBling, chamarML, buscarNFePorId, buscarPedidoPorId, sleep, rotulo }) {
  // b703: `buscarPedidoPorId` (formato CRU, como o `buscarNFePorId`) e o que a fase 2 da blindada usa — antes ela
  // chamava o Bling direto porque a funcao nao existia aqui (b203.3)
  if (typeof buscarPedidoPorId !== 'function') throw new Error('admin-helpers: faltou injetar buscarPedidoPorId');

/** A NF que o ML guarda pro envio (invoice_data). */
async function buscarNFnoML(shipmentId) {
  return chamarML(`https://api.mercadolibre.com/shipments/${shipmentId}/invoice_data?siteId=MLB`);
}

// ── b71: os 2 que a rota identificar da GOOD tambem pede ──

const { classificarMotivoDevolucao } = require('../../lib/motivo-devolucao');   // Codex A350: a mesma da GOOD

// b703 - AS BUSCAS DE NF SAIRAM DAQUI: viraram a peca unica lib/bling-buscas.js (a GOOD usa a mesma). O que a fabrica
// ganhou: `opcoes.fundo` descendo pra fila do Bling, a busca por order_id em fatias (b197) e a de pedido por numeroLoja.
// O que levou pra la: o `parar()` da blindada e a NF viva mais recente (b172).
const buscas = require('../../lib/bling-buscas')({ chamarBling, buscarNFePorId, buscarPedidoPorId, sleep, rotulo });

return { buscarNFnoML, classificarMotivoDevolucao, ...buscas };
};
