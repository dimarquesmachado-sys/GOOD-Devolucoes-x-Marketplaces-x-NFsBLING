'use strict';
// 26/12/2026 — A CHAVE DO MOVER VAI NO CABECALHO, NUNCA NO ENDERECO (check do Devolucoes pedido pelo dono). `chamarMoverPedidos` e o caminho
// de TODA consulta ao Mover: devolucoes do TikTok, cancelados do Magalu, produto pelo codigo de barras e volumes. Ele punha a ADMIN_KEY de la
// no ?k=, e endereco fica em log de proxy. Aqui, pelas funcoes de producao, contra um Mover de mentira que so aceita o cabecalho:
//   1. cada consulta, nas tres empresas: a chave chega no cabecalho e NAO aparece no endereco, nem em `k` nem em lugar nenhum;
//   2. o Mover que recusa, cai ou redireciona pra outro endereco: o erro diz o que foi, sem a chave, e o outro endereco nao a recebe;
//   3. nenhum arquivo do servidor poe a MOVER_PEDIDOS_KEY no endereco.
const http = require('http'); const fs = require('fs'); const path = require('path');
const CHAVE = 'chave-de-teste-do-mover-0987654321';
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');

(async () => {
  const vistos = [], fora = []; let modo = 'bom';
  const outro = http.createServer((q, r) => { fora.push(q.headers['x-admin-key'] || null); r.end('{}'); }); await new Promise((r) => outro.listen(0, '127.0.0.1', r));
  const mover = http.createServer((q, r) => {
    vistos.push({ url: q.url, chave: q.headers['x-admin-key'] || null });
    const json = (st, o) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (modo === 'muda') { r.writeHead(302, { location: 'http://localhost:' + outro.address().port + '/outro' }); return r.end(); }
    if (modo === 'recusa' || q.headers['x-admin-key'] !== CHAVE) return json(404, { error: 'not found' });
    const u = new URL(q.url, 'http://x'), loja = u.searchParams.get('loja') || undefined;
    if (/produto-volumes$/.test(u.pathname)) return json(200, { ok: true, volumes: { KC6: 2 } });
    if (/buscar-produto$/.test(u.pathname)) return json(200, u.searchParams.get('q') ? { ok: true, produto: { id: 1, codigo: 'KC6', nome: 'P', gtin: '7891234567895' }, id: 1, sku: 'KC6', nome: 'P', ean: '7891234567895' } : { ok: false, erro: 'busca vazia' });
    return json(200, { ok: true, loja, empresa: u.searchParams.get('empresa'), registros: [], itens: [], eventos: [], cancelados: [] });
  });
  await new Promise((r) => mover.listen(0, '127.0.0.1', r));
  process.env.MOVER_PEDIDOS_URL = 'http://127.0.0.1:' + mover.address().port; process.env.MOVER_PEDIDOS_KEY = CHAVE;
  const ponte = require('../lib/tiktok-ponte'), ean = require('../lib/produto-por-ean-ponte'), vol = require('../lib/produto-volumes-ponte'), mgl = require('../lib/magalu-cancelados');
  const caminho = (v) => v.url.split('?')[0];

  // ── 1 ──
  for (const e of ['good', 'ambtotal', 'girassol']) {
    vistos.length = 0;
    const r = { cru: await ponte.sondaDevolucoes(e, { coletar: '1' }), eventos: await ponte.eventosDevolucoes(e, {}), ean: await ean.produtoPorEanNoMoverPedidos(e, '7891234567895'), ping: await ean.pingPonte(e), volumes: await vol.volumesNoMoverPedidos(e, ['KC6']), magalu: await mgl.buscar(e, {}) };
    const rotas = [...new Set(vistos.map(caminho))];
    ok(rotas.length >= 6 && vistos.every((v) => v.chave === CHAVE), '⚠️ ' + e + ': as ' + rotas.length + ' consultas chegam com a chave no cabecalho (' + rotas.join(' ') + ')');
    ok(vistos.every((v) => !v.url.includes(CHAVE) && !new URL(v.url, 'http://x').searchParams.has('k')), '⚠️ ' + e + ': a chave nao aparece em endereco nenhum');
    ok(r.volumes && JSON.stringify(r.volumes).includes('KC6') && !/not found|guard/.test(JSON.stringify(r)), '  ' + e + ': e as respostas voltam boas');
  }

  // ── 2 ──
  modo = 'recusa'; const recusou = await ponte.chamarMoverPedidos('/tiktok/devolucoes-cru', { loja: 'amb' });
  ok(recusou.ok === false && recusou.http === 404 && /MOVER_PEDIDOS_KEY/.test(recusou.erro) && !JSON.stringify(recusou).includes(CHAVE), '⚠️ o Mover recusou: o erro diz qual variavel conferir, sem a chave');
  modo = 'muda'; const mudou = await ponte.chamarMoverPedidos('/tiktok/devolucoes-cru', { loja: 'amb' });
  ok(fora.length === 1 && fora[0] === null && !JSON.stringify(mudou).includes(CHAVE), '⚠️ redirecionado pra outro endereco: a chave nao vai junto (' + JSON.stringify(fora.map((x) => (x ? 'FOI' : 'nao foi'))) + ')');
  mover.closeAllConnections(); mover.close(); outro.closeAllConnections(); outro.close(); await new Promise((r) => setTimeout(r, 100));
  const caiu = await ponte.chamarMoverPedidos('/tiktok/devolucoes-cru', { loja: 'amb' });
  ok(caiu.ok === false && caiu.http === 0 && /falha ao chamar o Mover-Pedidos/.test(caiu.erro) && !JSON.stringify(caiu).includes(CHAVE), '  o Mover fora do ar: diz que falhou, sem a chave');

  // ── 3 ──
  const ruins = []; const olhar = (f) => { const t = fs.readFileSync(path.join(RAIZ, f), 'utf8'); if (!/MOVER_PEDIDOS_KEY|configPonte/.test(t)) return; t.split('\n').forEach((l, i) => { if (/searchParams\.set\('k'|[?&]k=['"`]? ?(\+|\$\{)/.test(l) && !/SHOPEE|\/interno\/ping/.test(l)) ruins.push(f + ':' + (i + 1)); }); };
  const andar = (d) => { for (const it of fs.readdirSync(path.join(RAIZ, d), { withFileTypes: true })) { if (it.isDirectory()) { if (!/^(public|node_modules)/.test(it.name)) andar(d + '/' + it.name); } else if (/\.js$/.test(it.name)) olhar(d + '/' + it.name); } };
  olhar('server.js'); andar('lib'); andar('amb-devolucoes');
  ok(ruins.length === 0, '⚠️ nenhum arquivo do servidor poe a chave do Mover no endereco' + (ruins.length ? ': ' + ruins.join(', ') : ''));
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA ' + (e.stack || e)); process.exit(1); });
