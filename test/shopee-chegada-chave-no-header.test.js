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
  /* 28/12/2026 (Codex A272): a venda com duas devolucoes — cada card pergunta pela dele, e guarda a resposta dele */
  { const st = global.setTimeout; global.setTimeout = (fn, ms, ...a) => st(fn, ms === 500 ? 0 : ms, ...a);
    const agora = Math.floor(Date.now() / 1000), dev = (return_sn, x) => Object.assign({ return_sn, order_sn: 'V1', status: 'ACCEPTED', logistics_status: '', tracking_number: 'BR' + return_sn, create_time: agora - 5 * 86400 }, x);
    const lista = [dev('R1'), dev('R2'), dev(null, { order_sn: 'V9', tracking_number: 'BR9' })];
    global.fetch = async (url) => { const u = new URL(String(url)); pedidos.push({ url: String(url) });
      if (/interno\/devolucoes/.test(u.pathname)) return { ok: true, status: 200, json: async () => ({ ok: true, devolucoes: lista }) };
      const rs = u.searchParams.get('return_sn');
      if (u.searchParams.get('order_sn') === 'V1' && !rs) return { ok: false, status: 409, json: async () => ({ ok: false, ambigua: true, erro: 'a venda tem 2 devolucoes' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, chegou_no_estoque: rs === 'R2', chegou_em: rs === 'R2' ? '2026-12-20T12:00:00.000Z' : null }) }; };
    pedidos.length = 0; const s = criar({ PREFIXO_ENV: 'AMB_' });
    await s.resumoEspreita(); await new Promise((r) => st(r, 60));
    const perg = pedidos.map((p) => new URL(p.url)).filter((u) => /\/devolucao$/.test(u.pathname)).map((u) => u.searchParams.get('order_sn') + '/' + u.searchParams.get('return_sn')).sort();
    ok(JSON.stringify(perg) === '["V1/R1","V1/R2","V9/null"]', '⚠️ A272: uma pergunta por devolucao, com o numero dela: ' + perg);
    const r = await s.resumoEspreita();
    ok(r.entregues.map((c) => c.return_sn).join() === 'R2' && r.entregues[0].data_precisa === true && r.em_transito.map((c) => c.return_sn).join() === 'R1,', '⚠️ A272: so a R2 chegou; a R1 segue a caminho (antes, por venda, uma pela outra) — ' + JSON.stringify([r.entregues.length, r.em_transito.length]));
    global.setTimeout = st; }
  global.fetch = fetchOriginal;
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
