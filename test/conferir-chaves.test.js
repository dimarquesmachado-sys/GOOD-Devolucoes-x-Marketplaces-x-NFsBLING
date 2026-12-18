'use strict';
// Roda com: node test/conferir-chaves.test.js
//
// 18/12/2026 - AS CHAVES QUE ESTE SERVICO GUARDA DOS OUTROS AINDA BATEM? (lib/conferir-chaves.js → /api/admin/conferir-chaves)
// O dono, depois de trocar a ADMIN_KEY que vazou e as chaves entre os quatro servicos do Render: "bom eu acho q troquei
// tudo, não faço ideia" … "checar" … "se alguma env var tem q mudar".
//
// Sobe um Mover-Pedidos e um servico da Shopee de mentira, com o MESMO contrato dos de verdade, e exercita a peca de
// producao; depois sobe o server.js de verdade e chama a rota. Prova: cada variavel cai no estado certo; resposta torta,
// demora e rede fora sao "nao consegui conferir" — nunca "recusada"; a chave nao segue redirecionamento nem sai na
// resposta; e a rota so abre pro admin.
const http = require('http');
const { criar: criarDeVerdade, origemValida } = require('../lib/conferir-chaves');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const MOVER_ADMIN = 'adminDoMover-000001', SH_INTERNA = 'internaDaShopee-0002', SH_ADMIN = 'adminDaShopee-00003';
const visto = { mover: [], shopee: [], outro: [] };
let modo = 'normal';
const servidor = (t) => new Promise((okS) => { const s = http.createServer(t); s.listen(0, '127.0.0.1', () => okS(s)); });

(async () => {
  let outro = null;
  /* o Mover: /diagnostico/fluxos — 404 sem a chave certa no header, 200 { ok:true } com ela */
  const mover = await servidor((req, res) => {
    visto.mover.push(req.method + ' ' + req.url);
    if (modo === 'deploy') { res.writeHead(502, { 'Content-Type': 'text/html' }); return res.end('<html>Bad Gateway</html>'); }
    if (modo === 'lento') return;
    if (req.url !== '/diagnostico/fluxos' || req.headers['x-admin-key'] !== MOVER_ADMIN) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true,"empresas":{}}');
  });
  /* o servico da Shopee: GET /interno/ping?k= */
  const shopee = await servidor((req, res) => {
    const u = new URL(req.url, 'http://x'); visto.shopee.push(req.method + ' ' + u.pathname);
    if (modo === 'deploy') { res.writeHead(502); return res.end('Bad Gateway'); }
    if (modo === 'redireciona') { res.writeHead(302, { Location: 'http://127.0.0.1:' + outro.address().port + '/pega' + u.search }); return res.end(); }
    if (u.pathname !== '/interno/ping') { res.writeHead(404); return res.end(); }
    const k = u.searchParams.get('k') || '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, bate_internal: k === SH_INTERNA, bate_admin: k === SH_ADMIN }));
  });
  outro = await servidor((req, res) => { visto.outro.push(req.url); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true,"bate_internal":true}'); });
  const U = (s) => 'http://127.0.0.1:' + s.address().port;
  /* o porteiro e a leitura de token do Mover (Mover-Pedidos › bling-ritmo.js e interno-token.js), com as MESMAS respostas de la:
     ?k= 400; sem a chave la 503; chave errada 404 { error:'not found' } / 401 { ok:false }; chave certa sem conta / sem
     empresa-integracao 400 { ok:false } */
  const RITMO = 'ritmoDoMover-0000004', LEITURA = 'leituraDoMover-000005';
  const visto2 = []; let modo2 = 'normal';
  const J = (res, st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const dedicado = await servidor((req, res) => {
    const u = new URL(req.url, 'http://x'); visto2.push(req.method + ' ' + req.url);
    if (modo2 === 'deploy') { res.writeHead(502); return res.end('Bad Gateway'); }
    if (modo2 === 'outro-servico') return J(res, 400, { erro: 'pedido ruim' });
    if (u.searchParams.get('k')) return J(res, 400, { ok: false, erro: 'credencial na URL nao e aceita' });
    if (u.pathname.indexOf('/bling-ritmo/') === 0) {
      if (modo2 === 'sem-chave-la') return J(res, 503, { ok: false, erro: 'porteiro desligado' });
      if (req.headers['x-ritmo-key'] !== RITMO) return J(res, 404, { error: 'not found', path: u.pathname });
      if (!u.searchParams.get('conta')) return J(res, 400, { ok: false, erro: 'conta fora do contrato' });
      return J(res, 200, { ok: true });
    }
    if (u.pathname.indexOf('/interno/token/') === 0) {
      if (modo2 === 'sem-chave-la') return J(res, 503, { ok: false, erro: 'rota desligada' });
      if (req.headers['x-token-leitura'] !== LEITURA) return J(res, 401, { ok: false, erro: 'chave de leitura invalida' });
      if (!/^\/interno\/token\/[^/]+\/[^/]+$/.test(u.pathname)) return J(res, 400, { ok: false, erro: 'use GET /interno/token/:empresa/:integracao' });
      return J(res, 200, { ok: true, access: 'TOKEN-VIVO-QUE-NAO-PODE-SER-LIDO' });
    }
    res.writeHead(404); res.end('not found');
  });
  /* os casos 1 a 5 sao os do Mover (ADMIN_KEY) e da Shopee: neles o porteiro esta configurado e batendo (num servidor a parte, pra
     nao entrar na conta do que o Mover de mentira viu) e o item dele sai da lista; a leitura de token nao e obrigatoria. As duas
     chaves dedicadas tem os casos delas (5b). */
  const criar = (o) => {
    const c = criarDeVerdade(Object.assign({ leituraObrigatoria: () => false }, o, { env: Object.assign({ BLING_RITMO_URL: U(dedicado), BLING_RITMO_KEY: RITMO }, o.env) }));
    return { conferir: async () => { const r = await c.conferir(); r.itens = r.itens.filter((i) => i.variavel !== 'BLING_RITMO_KEY'); return r; } };
  };
  const de = (r, v) => r.itens.find((i) => i.variavel === v);
  const semChave = (r) => { const t = JSON.stringify(r); return [MOVER_ADMIN, SH_INTERNA, SH_ADMIN, 'chaveVelhaQueVazou-99'].every((v) => !t.includes(v)); };

  // ── 1) cada variavel no estado certo ──
  let r = await criar({ env: { MOVER_PEDIDOS_URL: U(mover) + '/', MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(shopee), SHOPEE_PROXY_KEY: SH_ADMIN,
    AMB_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99', AMB_SHOPEE_PROXY_URL: U(outro), SHOPEE_PROXY_KEY_ANTIGA: 'naoEntra-777777', SHOPEE_LOJA_KEY: 'good' } }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'ok', 'MOVER_PEDIDOS_KEY igual a ADMIN_KEY do Mover: ok');
  ok(de(r, 'SHOPEE_PROXY_KEY').estado === 'recusada' && /igual a ADMIN_KEY de la, mas .* so aceitam a INTERNAL_KEY/.test(de(r, 'SHOPEE_PROXY_KEY').o_que_fazer), 'igual a ADMIN_KEY da Shopee NAO serve aqui (as rotas de devolucao so aceitam a INTERNAL_KEY)');
  ok(/INTERNAL_KEY do servico 127\.0\.0\.1 .* cole em SHOPEE_PROXY_KEY neste servico \(good-devolucoes/.test(de(r, 'SHOPEE_PROXY_KEY').o_que_fazer), 'recusada: diz de onde copiar e onde colar');
  ok(r.itens.length === 2 && !de(r, 'AMB_SHOPEE_PROXY_KEY') && !de(r, 'SHOPEE_PROXY_KEY_ANTIGA') && !de(r, 'SHOPEE_LOJA_KEY') && visto.outro.length === 0, 'Codex #679: chave com prefixo de empresa NAO e conferida nem recebe chamada — nenhum cliente da Shopee a le');
  ok(r.ok === true && r.tudo_certo === false && r.resumo === 'TROCAR: SHOPEE_PROXY_KEY — veja "o_que_fazer" de cada uma.', 'o resumo diz o que trocar, pelo nome: ' + r.resumo);
  ok(semChave(r) && r.itens.every((i) => Object.keys(i).sort().join() === 'destino,estado,o_que_fazer,servico,variavel,variavel_la'), 'a resposta so tem nomes e texto — nenhum valor de chave');
  ok(visto.mover.join() === 'GET /diagnostico/fluxos' && visto.shopee.length === 1 &&visto.shopee.every((x) => x === 'GET /interno/ping'), 'so as rotas baratas de leitura, e a chave do Mover so no header (nada na URL)');
  ok(Array.isArray(r.daqui_nao_da_pra_ver) && r.daqui_nao_da_pra_ver.some((t) => /diagnostico\/chaves/.test(t)), 'o que mora no outro servico fica dito, nao conferido');

  // ── 2) tudo certo / chave do Mover errada ──
  const certo = { MOVER_PEDIDOS_URL: U(mover), MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(shopee), SHOPEE_PROXY_KEY: SH_INTERNA };
  r = await criar({ env: certo }).conferir();
  ok(r.tudo_certo === true && r.itens.length === 2 && /estao batendo/.test(r.resumo), 'tudo batendo: tudo_certo');
  r = await criar({ env: Object.assign({}, certo, { MOVER_PEDIDOS_KEY: 'chaveVelhaQueVazou-99' }) }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'recusada' && /ADMIN_KEY do servico .* cole em MOVER_PEDIDOS_KEY/.test(de(r, 'MOVER_PEDIDOS_KEY').o_que_fazer) && semChave(r), 'MOVER_PEDIDOS_KEY velha: recusada (o 404 do guard de la)');

  // valor com espaco nas pontas: nao e "ok" (parte do codigo manda a variavel como esta), e nem pergunta ao destino
  const antesM = visto.mover.length, antesS = visto.shopee.length;
  r = await criar({ env: Object.assign({}, certo, { MOVER_PEDIDOS_KEY: ' ' + MOVER_ADMIN, SHOPEE_PROXY_KEY: SH_INTERNA + '\n' }) }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'tem_espaco' && de(r, 'SHOPEE_PROXY_KEY').estado === 'tem_espaco' && r.tudo_certo === false && r.resumo.indexOf('TROCAR: MOVER_PEDIDOS_KEY, SHOPEE_PROXY_KEY') === 0 && semChave(r), 'valor com espaco nas pontas: tem_espaco, e entra no TROCAR');
  ok(visto.mover.length === antesM && visto.shopee.length === antesS, 'com espaco nas pontas nem pergunta ao destino');
  // Codex #679: chave/endereco com prefixo de empresa (valido, velho ou so com espaco) nao e usado por cliente nenhum da Shopee:
  // nao e conferido, nao manda TROCAR, e o segredo de todas nao vai pra endereco que a producao nao usa
  r = await criar({ env: Object.assign({}, certo, { AMB_SHOPEE_PROXY_URL: U(outro), AMB_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99', GOOD_SHOPEE_PROXY_KEY: '   ', GOOD_SHOPEE_PROXY_URL: U(outro) + '/outra' }) }).conferir();
  ok(r.itens.length === 2 && !de(r, 'AMB_SHOPEE_PROXY_KEY') && !de(r, 'GOOD_SHOPEE_PROXY_KEY') && visto.outro.length === 0 && r.tudo_certo === true && /estao batendo/.test(r.resumo), 'prefixo de empresa nao entra: nem confere, nem manda a chave la');
  r = await criar({ env: Object.assign({}, certo, { MOVER_PEDIDOS_KEY: '  ' }) }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'tem_espaco' && de(r, 'SHOPEE_PROXY_KEY').estado === 'ok' && r.tudo_certo === false, 'so espaco nao e "sem a variavel"');
  // as regras vem do produtor (lib/empresas.js); empresa nova entra por la — aqui, uma de mentira
  r = await criar({ regrasShopee: [{ chave: ['NOVA_SHOPEE_PROXY_KEY', 'SHOPEE_PROXY_KEY'], url: ['NOVA_SHOPEE_PROXY_URL', 'SHOPEE_PROXY_URL'] }], env: Object.assign({}, certo, { NOVA_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99' }) }).conferir();
  ok(de(r, 'NOVA_SHOPEE_PROXY_KEY').estado === 'recusada' && !de(r, 'SHOPEE_PROXY_KEY'), 'regras de fora valem');
  // so a chave com prefixo: quem le SO a de todas (lib/shopee-proxy.js, shopee-AMB.js) esta desligado — fica dito
  r = await criar({ env: { MOVER_PEDIDOS_URL: U(mover), MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(shopee), AMB_SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(!de(r, 'AMB_SHOPEE_PROXY_KEY') && de(r, 'SHOPEE_PROXY_KEY').estado === 'nao_configurada' && r.tudo_certo === false && r.resumo === 'Nao configurada (nao conferida): SHOPEE_PROXY_KEY.', 'sem a chave de todas a Shopee esta desligada, mesmo havendo chave com prefixo');
  // variavel com cara de chave da Shopee que nenhuma empresa do contrato le: ninguem manda, ninguem confere
  r = await criar({ env: Object.assign({}, certo, { QUALQUER_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99' }) }).conferir();
  ok(!de(r, 'QUALQUER_SHOPEE_PROXY_KEY') && r.tudo_certo === true, 'so o que a producao le');

  // ── 3) NAO SEI nao e "recusada" ──
  modo = 'deploy';
  r = await criar({ env: certo }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'nao_consegui_conferir' && de(r, 'SHOPEE_PROXY_KEY').estado === 'nao_consegui_conferir' && /Nao troque nada/.test(de(r, 'MOVER_PEDIDOS_KEY').o_que_fazer), 'a pagina do Render durante o deploy (502) nao e chave recusada');
  ok(r.tudo_certo === false && /nao deu pra conferir agora/.test(r.resumo) && !/TROCAR/.test(r.resumo), 'sem resposta nao e "tudo certo", nem manda trocar');
  modo = 'lento';
  r = await Promise.race([criar({ env: { MOVER_PEDIDOS_URL: U(mover), MOVER_PEDIDOS_KEY: MOVER_ADMIN }, prazoMs: 300 }).conferir(), new Promise((o) => setTimeout(() => o(null), 4000))]);
  ok(r && de(r, 'MOVER_PEDIDOS_KEY').estado === 'nao_consegui_conferir' && /demorou/.test(de(r, 'MOVER_PEDIDOS_KEY').o_que_fazer), 'o servico que nao responde tem prazo');
  modo = 'normal';
  r = await criar({ env: { MOVER_PEDIDOS_URL: 'http://127.0.0.1:1', MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: 'http://127.0.0.1:1', SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(r.itens.every((i) => i.estado === 'nao_consegui_conferir' && /sem resposta \(rede\)/.test(i.o_que_fazer)) && semChave(r), 'rede fora: nao consegui conferir, e o motivo nao leva a URL');
  r = await criar({ env: { MOVER_PEDIDOS_URL: U(shopee), MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(mover), SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(de(r, 'SHOPEE_PROXY_KEY').estado === 'nao_consegui_conferir', 'outro servico naquele endereco (resposta que nao e o contrato do ping): nao sei');

  // ── 4) a chave nao segue redirecionamento, nem vai pra endereco torto ──
  modo = 'redireciona';
  r = await criar({ env: { SHOPEE_PROXY_URL: U(shopee), SHOPEE_PROXY_KEY: SH_INTERNA, MOVER_PEDIDOS_URL: U(mover), MOVER_PEDIDOS_KEY: MOVER_ADMIN } }).conferir();
  ok(de(r, 'SHOPEE_PROXY_KEY').estado === 'nao_consegui_conferir' && visto.outro.length === 0, 'a chave NAO vai atras do redirecionamento');
  modo = 'normal';
  ok(['http://exemplo.com', 'ftp://x.onrender.com', 'https://usuario:senha@x.onrender.com', 'nada', ''].every((t) => origemValida(t) === null) && origemValida(' https://x.onrender.com/base/ ') === 'https://x.onrender.com/base', 'so https (ou a propria maquina), sem usuario e senha no endereco');
  r = await criar({ env: { MOVER_PEDIDOS_URL: 'http://exemplo.com', MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: 'http://exemplo.com', SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(r.itens.length === 2 && r.itens.every((i) => i.estado === 'nao_configurada') && de(r, 'SHOPEE_PROXY_URL') && /nao e um https valido/.test(de(r, 'SHOPEE_PROXY_URL').o_que_fazer) && !de(r, 'SHOPEE_PROXY_KEY'), 'endereco sem https: fica dito, e a chave nao vai pra la');
  r = await criar({ env: { MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(r.itens.length === 2 && r.itens.every((i) => i.estado === 'nao_configurada') && de(r, 'SHOPEE_PROXY_URL'), 'chave sem endereco: nao configurada (quem usa nao tem endereco padrao — nada vai pra internet)');

  // ── 5) nada configurado: diz, nao inventa "ok" ──
  r = await criar({ env: { PATH: '/x' } }).conferir();
  ok(r.itens.length === 2 && r.itens.every((i) => i.estado === 'nao_configurada'), 'sem as variaveis: nao configurada (as duas)');
  ok(r.tudo_certo === false && r.resumo === 'Nao configurada (nao conferida): MOVER_PEDIDOS_KEY, SHOPEE_PROXY_KEY.', 'Codex #679: nada configurado nao e "tudo batendo": ' + r.resumo);
  r = await criar({ env: Object.assign({}, certo, { MOVER_PEDIDOS_URL: 'http://exemplo.com' }) }).conferir();
  ok(r.tudo_certo === false && de(r, 'SHOPEE_PROXY_KEY').estado === 'ok' && r.resumo === 'Nao configurada (nao conferida): MOVER_PEDIDOS_KEY.', 'uma ok e outra sem endereco valido: nao e tudo certo');

  // ── 5b) as duas chaves DEDICADAS que este servico guarda do Mover: BLING_RITMO_KEY e ADMIN_TOKEN_LEITURA_KEY ──
  const d = (r, v) => r.itens.filter((i) => i.variavel === v);
  const base = { BLING_RITMO_URL: U(dedicado) + '/', BLING_RITMO_KEY: RITMO, MOVER_PEDIDOS_URL: U(dedicado), ADMIN_TOKEN_LEITURA_KEY: LEITURA };
  const dois = async (env, extra) => { const r = await criarDeVerdade(Object.assign({ env, leituraObrigatoria: () => false }, extra || {})).conferir(); return { r, ri: d(r, 'BLING_RITMO_KEY')[0], le: d(r, 'ADMIN_TOKEN_LEITURA_KEY')[0] }; };
  visto2.length = 0;
  let x = await dois(base);
  ok(x.ri.estado === 'ok' && x.le.estado === 'ok' && d(x.r, 'BLING_RITMO_KEY').length === 1 && d(x.r, 'ADMIN_TOKEN_LEITURA_KEY').length === 1, 'BLING_RITMO_KEY e ADMIN_TOKEN_LEITURA_KEY iguais as do Mover: ok');
  ok(visto2.slice().sort().join() === 'GET /bling-ritmo/estado,GET /interno/token/conferencia', 'uma leitura de cada, chave so no header: sem conta (nao pede vez) e sem empresa/integracao (nenhum token e lido): ' + visto2.join());
  ok(!JSON.stringify(x.r).includes(RITMO) && !JSON.stringify(x.r).includes(LEITURA) && !JSON.stringify(x.r).includes('TOKEN-VIVO'), 'a resposta nao leva chave nem token');
  x = await dois(Object.assign({}, base, { BLING_RITMO_KEY: 'chaveVelhaQueVazou-99', ADMIN_TOKEN_LEITURA_KEY: 'chaveVelhaQueVazou-98' }));
  ok(x.ri.estado === 'recusada' && /cole em BLING_RITMO_KEY neste servico/.test(x.ri.o_que_fazer) && x.le.estado === 'recusada' && /cole em ADMIN_TOKEN_LEITURA_KEY neste servico/.test(x.le.o_que_fazer)
    && /TROCAR: .*BLING_RITMO_KEY, ADMIN_TOKEN_LEITURA_KEY/.test(x.r.resumo) && x.r.tudo_certo === false && !JSON.stringify(x.r).includes('chaveVelhaQueVazou'), 'chaves velhas: recusadas, com de onde copiar e onde colar');
  modo2 = 'sem-chave-la';
  x = await dois(base);
  ok(x.ri.estado === 'recusada' && /esta SEM a BLING_RITMO_KEY/.test(x.ri.o_que_fazer) && x.le.estado === 'recusada' && /esta SEM a ADMIN_TOKEN_LEITURA_KEY/.test(x.le.o_que_fazer), 'o Mover sem a chave: fica dito que e LA');
  for (const m of ['deploy', 'outro-servico']) {
    modo2 = m;
    x = await dois(base);
    ok(x.ri.estado === 'nao_consegui_conferir' && x.le.estado === 'nao_consegui_conferir' && !/TROCAR/.test(x.r.resumo) && /Nao troque nada/.test(x.ri.o_que_fazer), m + ': nao sei nao e "recusada" nem "ok"');
  }
  modo2 = 'normal';
  const antes2 = visto2.length;
  x = await dois(Object.assign({}, base, { BLING_RITMO_KEY: RITMO + ' ', ADMIN_TOKEN_LEITURA_KEY: '   ' }));
  ok(x.ri.estado === 'tem_espaco' && x.le.estado === 'tem_espaco' && visto2.length === antes2 && x.r.tudo_certo === false, 'espaco nas pontas (ou so espaco): tem_espaco, e nem pergunta');
  // sem as variaveis: o porteiro desligado fica dito; a leitura so e falta quando ha eixo de token em `remoto`
  x = await dois({ MOVER_PEDIDOS_URL: U(dedicado) });
  ok(x.ri.estado === 'nao_configurada' && !x.le && /Nao configurada \(nao conferida\): .*BLING_RITMO_KEY/.test(x.r.resumo) && visto2.length === antes2, 'sem BLING_RITMO_*: nao configurada; sem a de leitura e sem eixo remoto: nao entra');
  x = await dois({ BLING_RITMO_URL: U(dedicado) });
  ok(x.ri.estado === 'nao_configurada', 'endereco do porteiro sem a chave: nao configurada');
  x = await dois({ MOVER_PEDIDOS_URL: U(dedicado) }, { leituraObrigatoria: () => true });
  ok(x.le && x.le.estado === 'nao_configurada' && /eixo de token em `remoto`/.test(x.le.o_que_fazer) && x.r.tudo_certo === false, 'sem a de leitura e COM eixo remoto: nao configurada (nenhuma chamada do eixo sai)');
  x = await dois({ BLING_RITMO_URL: 'http://exemplo.com', BLING_RITMO_KEY: RITMO, MOVER_PEDIDOS_URL: 'http://exemplo.com', ADMIN_TOKEN_LEITURA_KEY: LEITURA });
  ok(x.ri.estado === 'nao_configurada' && x.le.estado === 'nao_configurada' && visto2.length === antes2, 'endereco sem https: nem pergunta');
  // a leitura sem MOVER_PEDIDOS_URL vai pro endereco de sempre, como em lib/token-leitor.js (aqui, um fetch de mentira ve pra onde foi)
  let foi = '';
  x = await dois({ ADMIN_TOKEN_LEITURA_KEY: LEITURA }, { fetch: async (u, o2) => { foi = u + ' ' + Object.keys((o2 && o2.headers) || {}).join(); return { status: 400, text: async () => '{"ok":false,"erro":"use GET"}' }; } });
  ok(x.le.estado === 'ok' && foi === 'https://mover-pedidos-aguardando-x-atendido.onrender.com/interno/token/conferencia x-token-leitura', 'sem MOVER_PEDIDOS_URL: o endereco de sempre, chave no header: ' + foi);
  modo = 'redireciona-nao'; visto.outro.length = 0;
  x = await dois(base, { fetch: async (u, o2) => { if (o2.redirect !== 'manual') visto.outro.push('seguiu'); return { status: 302, text: async () => '' }; } });
  ok(x.ri.estado === 'nao_consegui_conferir' && x.le.estado === 'nao_consegui_conferir' && visto.outro.length === 0, 'a chave nao segue redirecionamento');
  modo = 'normal';

  for (const s of [mover, shopee, outro, dedicado]) { if (s.closeAllConnections) s.closeAllConnections(); s.close(); }

  // ── 6) a rota, no server.js de verdade: so o admin abre, e a resposta e a da peca ──
  const pg = await subirPostgrest({ tabelas: {} });
  const s = await subir({ tetoMs: 45000, env: { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good',
    USERS: 'esto:s1:Estoquista GOOD,dono:s2:Dono GOOD', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Estoquista GOOD,dono:s2:Dono GOOD', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    MOVER_PEDIDOS_URL: 'http://127.0.0.1:1', MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: 'http://127.0.0.1:1', SHOPEE_PROXY_KEY: SH_INTERNA } });
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (s.subiu) {
      const cookieDe = async (usuario, senha) => { const l = await s.pedir('/api/auth/login', { metodo: 'POST', corpo: { usuario, senha } }); return [].concat((l.headers || {})['set-cookie'] || []).map((c) => c.split(';')[0]).join('; '); };
      let q = await s.pedir('/api/admin/conferir-chaves');
      ok(q.status === 401, 'sem login: 401 (' + q.status + ')');
      q = await s.pedir('/api/admin/conferir-chaves', { cookie: await cookieDe('esto', 's1') });
      ok(q.status === 401 || q.status === 403, 'estoquista: nao abre (' + q.status + ')');
      q = await s.pedir('/api/admin/conferir-chaves', { cookie: await cookieDe('dono', 's2') });
      let j = null; try { j = JSON.parse(q.corpo); } catch (e) { j = null; }
      ok(q.status === 200 && j && j.ok === true && j.itens.some((i) => i.variavel === 'MOVER_PEDIDOS_KEY') && j.itens.some((i) => i.variavel === 'SHOPEE_PROXY_KEY') && !q.corpo.includes(MOVER_ADMIN) && !q.corpo.includes(SH_INTERNA), 'admin: abre, com as variaveis pelo nome e sem o valor de nenhuma');
    }
  } finally { s.matar(); await pg.parar().catch(() => {}); }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU:', e && (e.stack || e.message)); process.exit(1); });
