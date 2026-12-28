'use strict';
// A267 (auditoria do Codex, 14/12/2026) — O LADO DO DEVOLUCOES: "Consulta recusada vira pedido inexistente".
//
// No bipe, o indice do rastreio (etiqueta de insucesso) e o pedido cancelado eram consultados com "fallback silencioso":
// o servico da Shopee respondendo erro (502 indisponivel, 401, ok:false, corpo ilegivel) ou a conexao caindo viravam
// "nao e Shopee". Agora a consulta que falhou fica anotada com a ETAPA, e o bipe que termina sem achar sai DEGRADADO e
// INDISPONIVEL, com o motivo — nas duas copias (GOOD: lib/shopee-proxy.js; fabrica: lib-AMB/shopee-AMB.js).
// Um proxy HTTP local faz o papel do servico da Shopee e responde o que o cenario mandar.
// Roda com: node test/shopee-consulta-indisponivel.test.js
require('./_fonte-fabrica');
const http = require('http');
const fs = require('fs'); const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

let cen = {};   // o cenario: { tracking, pedido, refresh } = [status, corpo] | 'derruba'
const pedidos = [];
const proxy = http.createServer((req, res) => {
  pedidos.push(req.url);
  const qual = /tracking=/.test(req.url) ? 'tracking' : /pedido=/.test(req.url) ? 'pedido' : /refresh=1/.test(req.url) ? 'refresh' : 'lista';
  const r = cen[qual];
  if (r === 'derruba') return req.socket.destroy();
  res.setHeader('content-type', 'application/json');
  if (r) { res.statusCode = r[0]; return res.end(typeof r[1] === 'string' ? r[1] : JSON.stringify(r[1])); }
  if (qual === 'tracking' || qual === 'pedido') return res.end(JSON.stringify({ ok: true, encontrado: false, motivo: 'conferido: nao tem' }));
  res.end(JSON.stringify({ ok: true, devolucoes: [{ order_sn: '250101ABCDEFG1', tracking_number: 'BR123456789XY', return_sn: '25010100ABCDEF' }] }));
});
const INDISP = (etapa) => [502, { ok: false, indisponivel: true, etapa, shopee_erro: 'error_auth', erro: 'Shopee ' + etapa + ': error_auth / Invalid access_token' }];
const ACHOU = [200, { ok: true, encontrado: true, devolucao: { order_sn: '250202INSUCES1' } }];

(async () => {
  // ── a regra (lib/shopee-indisponivel.js) ──
  const R = require('../lib/shopee-indisponivel');
  ok(R.falhaDaConsulta({ status: 200 }, { ok: true, encontrado: false }) === null, 'respondeu "conferi, nao tem": nao e falha');
  ok(/Invalid access_token/.test(R.falhaDaConsulta({ status: 502 }, { ok: false, erro: 'Shopee get_order_detail: error_auth / Invalid access_token' })), 'ok:false com erro: a falha leva o motivo do servico');
  ok(/HTTP 401/.test(R.falhaDaConsulta({ status: 401 }, { ok: false })) && /nao da pra ler.*HTTP 200/.test(R.falhaDaConsulta({ status: 200 }, null)), 'ok:false sem erro e corpo ilegivel: falha, com o HTTP');
  ok(/nao da pra ler/.test(R.falhaDaConsulta({ status: 200 }, {})), 'corpo sem o `ok`: nao vale como resposta');
  const a0 = R.criarAnotador(); a0.falhou('indice-tracking', 'x');
  ok(!a0.aplicar({ hit: { order_sn: '1' }, qtd: 1 }, 5).degradado, '⚠️ achou por outra via: a falha anotada NAO degrada o resultado');
  ok(!R.criarAnotador().aplicar({ hit: null, qtd: 1 }, 5).degradado, '  nao achou e nada falhou: "nao e Shopee" de verdade, sem degradar');
  ok(/nao respondeu a tempo \(3s, etapa refresh\)/.test(R.avisoDegradado({ degradado: true, etapa: 'refresh', decorridoMs: 3100 })), 'o aviso do prazo estourado continua o de sempre');
  ok(/^⚠️ Shopee indisponivel \(pedido-cancelado: x\) - o codigo pode SER da Shopee/.test(R.avisoDegradado({ degradado: true, indisponivel: true, motivo: 'Shopee indisponivel (pedido-cancelado: x)' })), 'o aviso da indisponibilidade diz a etapa e o motivo');

  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + proxy.address().port;
  process.env.SHOPEE_PROXY_URL = base; process.env.SHOPEE_PROXY_KEY = 'k'; process.env.SHOPEE_LOJA_KEY = 'good'; process.env.SHOPEE_BIPE_PRAZO_MS = '5000';
  const good = require('../lib/shopee-proxy');
  const amb = require('../amb-devolucoes/lib-AMB/shopee-AMB.js').criar({ PREFIXO_ENV: 'TESTE_SHP_', CHAVE_REGISTRO: 'teste', EMPRESA: 'teste', NOME_EMPRESA: 'Teste', SIGLA_EMPRESA: 'TST' });
  const BR = 'BR999999999ZZ', PEDIDO = '260623TX31XFMT';

  for (const [nome, mod] of [['GOOD', good], ['fabrica', amb]]) {
    if (!mod.cfg.ativo) { ok(false, nome + ': cfg.ativo'); continue; }
    // tudo responde "conferi, nao tem": nao e Shopee, sem degradar
    cen = {};
    let r = await mod.acharDevolucao(BR);
    ok(r.hit === null && !r.degradado && !r.indisponivel, nome + ': rastreio que a Shopee conferiu e nao tem → "nao achou", SEM degradar');
    r = await mod.acharDevolucao(PEDIDO);
    ok(r.hit === null && !r.degradado, nome + ': pedido que a Shopee conferiu e nao tem → "nao achou", SEM degradar');

    // o INDICE do rastreio recusado
    for (const [rot, resp] of [['502 indisponivel', INDISP('indice-tracking')], ['401 chave recusada', [401, { ok: false, erro: 'chave interna invalida' }]], ['200 com ok:false', [200, { ok: false }]], ['corpo que nao e JSON', [200, '<html>erro</html>']], ['conexao derrubada', 'derruba']]) {
      cen = { tracking: resp };
      r = await mod.acharDevolucao(BR);
      ok(r.hit === null && r.degradado === true && r.indisponivel === true && /indice-tracking/.test(r.etapa) && /^Shopee indisponivel \(indice-tracking: /.test(r.motivo) && typeof r.decorridoMs === 'number',
        '⚠️ A267 ' + nome + ': indice do rastreio com ' + rot + ' → INDISPONIVEL com a etapa (antes: "nao e Shopee") — ' + String(r.motivo).slice(0, 110));
    }
    cen = { tracking: INDISP('indice-tracking') };
    r = await mod.acharDevolucao(BR);
    ok(/error_auth \/ Invalid access_token/.test(r.motivo), '  ' + nome + ': o motivo que o servico da Shopee deu chega inteiro');

    // o PEDIDO cancelado recusado
    for (const [rot, resp] of [['502 indisponivel', INDISP('get_order_detail')], ['conexao derrubada', 'derruba'], ['corpo que nao e JSON', [500, 'Internal Server Error']]]) {
      cen = { pedido: resp };
      r = await mod.acharDevolucao(PEDIDO);
      ok(r.hit === null && r.degradado === true && r.indisponivel === true && /pedido-cancelado/.test(r.etapa),
        '⚠️ A267 ' + nome + ': pedido cancelado com ' + rot + ' → INDISPONIVEL com a etapa — ' + String(r.motivo).slice(0, 110));
    }

    // uma via falhou e a outra ACHOU: achou, sem degradar
    cen = { tracking: ACHOU };
    r = await mod.acharDevolucao(BR);
    ok(r.hit && r.hit.order_sn === '250202INSUCES1' && !r.degradado, nome + ': o indice achou → achou, sem degradar');
    cen = { pedido: ACHOU, tracking: INDISP('indice-tracking') };
    r = await mod.acharDevolucao(PEDIDO);
    ok(r.hit && r.hit.order_sn === '250202INSUCES1' && !r.degradado && !r.indisponivel, '⚠️ A267 ' + nome + ': uma via falhou e a outra ACHOU → achou, sem aviso de indisponivel');
    // esta na lista: nem consulta as outras vias, nada degrada
    cen = { tracking: INDISP('indice-tracking'), pedido: INDISP('get_order_detail') };
    r = await mod.acharDevolucao('BR123456789XY');
    ok(r.hit && r.hit.order_sn === '250101ABCDEFG1' && !r.degradado, nome + ': codigo que esta na lista → achou, as vias quebradas nao aparecem');
  }
  /* ── 28/12/2026 (Codex A271): a lista que o servico nao leu inteira ── */
  ok(R.faltouNaLista({ ok: true, devolucoes: [] }) === null && R.faltouNaLista({ incompleto: [] }) === null && R.faltouNaLista(null) === null && /nao veio inteira: teto \| x$/.test(R.faltouNaLista({ incompleto: ['teto', 'x'] })), 'a lista inteira (ou o servico antigo) nao tem falta; a cortada diz o motivo');
  for (const [nome, mod] of [['GOOD', good], ['fabrica', amb]]) {
    const L = (o) => [200, Object.assign({ ok: true, devolucoes: [{ order_sn: '250101ABCDEFG1', tracking_number: 'BR123456789XY', return_sn: '25010100ABCDEF' }] }, o)];
    cen = { refresh: L({ incompleto: ['error_server / x'] }) };
    let r = await mod.acharDevolucao(BR);
    ok(r.hit === null && r.degradado === true && r.indisponivel === true && r.etapa === 'lista' && /nao veio inteira: error_server/.test(r.motivo), '⚠️ A271 ' + nome + ': nao achou numa lista CORTADA → indisponivel, bipe de novo (antes: "nao e Shopee") — ' + r.motivo);
    r = await mod.acharDevolucao('BR123456789XY'); ok(r.hit && !r.degradado, '  ' + nome + ': achou no pedaco que veio → vale');
    cen = { refresh: L({ incompleto: ['x'] }), tracking: ACHOU }; r = await mod.acharDevolucao(BR); ok(r.hit && !r.degradado, '  ' + nome + ': achou pelo indice → vale');
    cen = { refresh: L({}) }; r = await mod.acharDevolucao(BR); ok(r.hit === null && !r.degradado, '  ' + nome + ': a releitura veio inteira → "nao achou" de verdade');
  }
  { cen = { refresh: [200, { ok: true, devolucoes: [], incompleto: ['x'] }] }; await good.acharDevolucao(BR); const r = await good.acharDevolucao('XPTO-77'); ok(r.hit === null && !r.degradado, '  GOOD: codigo sem cara de Shopee nao ganha o aviso'); }
  // so a fabrica engolia a falha do REFRESH ("fica com a cache"); na GOOD ela ja sobe como erro do bipe
  cen = { refresh: [502, { ok: false, erro: 'Shopee get_return_list: error_server' }] };
  let rf = await amb.acharDevolucao('BR999999999ZZ');
  ok(rf.hit === null && rf.indisponivel === true && /refresh/.test(rf.etapa) && /error_server/.test(rf.motivo), '⚠️ A267 fabrica: a releitura da lista que falhou fica anotada (antes: "fica com a cache", calada) — ' + String(rf.motivo).slice(0, 100));
  let subiu = null; try { await good.acharDevolucao('BR999999999ZZ'); } catch (e) { subiu = e.message; }
  ok(/error_server/.test(subiu || ''), '  GOOD: a releitura que falha continua subindo como erro do bipe (a rota mostra status 500): ' + subiu);

  // quem le o resultado: o aviso pelo modulo e a marca na tentativa, nas duas rotas de cada copia
  for (const [arq, req] of [['server.js', "require('./lib/shopee-indisponivel')"], ['amb-devolucoes/lib-AMB/identificar-AMB.js', "require('../../lib/shopee-indisponivel')"]]) {
    const src = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    ok(src.split(req + '.avisoDegradado(infoSPX)').length === 2 && src.split(req + '.avisoDegradado(infoShopee)').length === 2 && !/nao respondeu a tempo \(\$\{/.test(src), '⚠️ ' + arq + ': os dois avisos do bipe vem do modulo (sem o texto escrito a mao)');
    ok(/indisponivel: \(infoSPX && infoSPX\.indisponivel\) \? true : undefined/.test(src) && /indisponivel: infoShopee\.indisponivel \? true : undefined/.test(src), '  ' + arq + ': a tentativa leva a marca `indisponivel` pra tela');
  }
  const tela = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'busca.js'), 'utf8');
  ok(/\(t\.indisponivel && t\.erro\) \? escapeHtml\(t\.erro\)/.test(tela) && /consulta indisponivel/.test(tela), '⚠️ a tela do bipe mostra o motivo da indisponibilidade (e nao "nao respondeu a tempo")');

  proxy.close();
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
