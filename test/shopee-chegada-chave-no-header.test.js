// Roda com: node test/shopee-chegada-chave-no-header.test.js
//
// 17/12/2026 - A CHAVE DO PROXY DA SHOPEE NAO VAI NA URL. A consulta da chegada real (/:loja/devolucao?order_sn=) mandava
// a chave duas vezes: no header `x-internal-key` e na URL (`&k=`). URL vai pra mensagem de erro de rede, log de proxy e
// historico — e o dono: "Jamais pode entregar a admin key ou outras senhas." O servico aceita o header nessa rota; fica
// so ele. Vale pras empresas que usam a fabrica (AMB e Girassol).
'use strict';

const CHAVE = 'chave-do-proxy-Xy12345';
process.env.SHOPEE_PROXY_URL = 'http://proxy.teste';
process.env.SHOPEE_PROXY_KEY = CHAVE;
process.env.AMB_SHOPEE_LOJA = 'amb';
process.env.GIRASSOL_SHOPEE_LOJA = 'girassol';

const { criar } = require('../amb-devolucoes/lib-AMB/shopee-AMB');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const pedidos = [];
const fetchOriginal = global.fetch;
global.fetch = async (url, opcoes) => {
  pedidos.push({ url: String(url), headers: (opcoes && opcoes.headers) || {} });
  return { ok: true, status: 200, json: async () => ({ ok: true, devolucao: { chegou_no_estoque: true, chegou_em: '2026-12-10' } }) };
};

(async () => {
  for (const [prefixo, loja] of [['AMB_', 'amb'], ['GIRASSOL_', 'girassol']]) {
    pedidos.length = 0;
    const shopee = criar({ PREFIXO_ENV: prefixo });
    const r = await shopee.consultarChegada('SN 1&x');
    ok(pedidos.length === 1, prefixo + ' uma chamada ao proxy');
    const p = pedidos[0] || { url: '', headers: {} };
    ok(p.url === 'http://proxy.teste/' + loja + '/devolucao?order_sn=SN%201%26x', prefixo + ' a URL leva so a loja e o pedido: ' + p.url);
    ok(p.url.indexOf(CHAVE) < 0 && !/[?&]k=/.test(p.url), prefixo + ' a chave NAO vai na URL');
    ok(p.headers['x-internal-key'] === CHAVE, prefixo + ' a chave vai no header x-internal-key');
    ok(r && r.chegou === true && r.quando === '2026-12-10' && r.http === 200, prefixo + ' a resposta continua sendo lida igual');
  }
  global.fetch = fetchOriginal;
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
