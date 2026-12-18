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
const { criar, origemValida } = require('../lib/conferir-chaves');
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
  const de = (r, v) => r.itens.find((i) => i.variavel === v);
  const semChave = (r) => { const t = JSON.stringify(r); return [MOVER_ADMIN, SH_INTERNA, SH_ADMIN, 'chaveVelhaQueVazou-99'].every((v) => !t.includes(v)); };

  // ── 1) cada variavel no estado certo ──
  let r = await criar({ env: { MOVER_PEDIDOS_URL: U(mover) + '/', MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(shopee), SHOPEE_PROXY_KEY: SH_INTERNA,
    AMB_SHOPEE_PROXY_KEY: SH_ADMIN, GIRASSOL_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99', SHOPEE_PROXY_KEY_ANTIGA: 'naoEntra-777777', SHOPEE_LOJA_KEY: 'good' } }).conferir();
  ok(de(r, 'MOVER_PEDIDOS_KEY').estado === 'ok', 'MOVER_PEDIDOS_KEY igual a ADMIN_KEY do Mover: ok');
  ok(de(r, 'SHOPEE_PROXY_KEY').estado === 'ok', 'SHOPEE_PROXY_KEY igual a INTERNAL_KEY da Shopee: ok');
  ok(de(r, 'AMB_SHOPEE_PROXY_KEY').estado === 'recusada' && /igual a ADMIN_KEY de la, mas .* so aceitam a INTERNAL_KEY/.test(de(r, 'AMB_SHOPEE_PROXY_KEY').o_que_fazer), 'igual a ADMIN_KEY da Shopee NAO serve aqui (as rotas de devolucao so aceitam a INTERNAL_KEY)');
  ok(de(r, 'GIRASSOL_SHOPEE_PROXY_KEY').estado === 'recusada' && /INTERNAL_KEY do servico 127\.0\.0\.1 .* cole em GIRASSOL_SHOPEE_PROXY_KEY neste servico \(good-devolucoes/.test(de(r, 'GIRASSOL_SHOPEE_PROXY_KEY').o_que_fazer), 'chave velha: recusada, dizendo de onde copiar e onde colar');
  ok(r.itens.length === 4 && !de(r, 'SHOPEE_PROXY_KEY_ANTIGA') && !de(r, 'SHOPEE_LOJA_KEY'), 'so entra variavel que TERMINA em SHOPEE_PROXY_KEY');
  ok(r.ok === true && r.tudo_certo === false && r.resumo === 'TROCAR: AMB_SHOPEE_PROXY_KEY, GIRASSOL_SHOPEE_PROXY_KEY — veja "o_que_fazer" de cada uma.', 'o resumo diz o que trocar, pelo nome: ' + r.resumo);
  ok(semChave(r) && r.itens.every((i) => Object.keys(i).sort().join() === 'destino,estado,o_que_fazer,servico,variavel,variavel_la'), 'a resposta so tem nomes e texto — nenhum valor de chave');
  ok(visto.mover.join() === 'GET /diagnostico/fluxos' && visto.shopee.length === 3 && visto.shopee.every((x) => x === 'GET /interno/ping'), 'so as rotas baratas de leitura, e a chave do Mover so no header (nada na URL)');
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
  // endereco e chave sao escolhidos SEPARADOS por quem usa: cada chave contra cada endereco
  r = await criar({ env: Object.assign({}, certo, { AMB_SHOPEE_PROXY_URL: U(outro) + '/outra' }) }).conferir();
  ok(r.itens.filter((i) => i.variavel === 'SHOPEE_PROXY_KEY').length === 2 && visto.outro.length === 1 && /^\/outra\/interno\/ping/.test(visto.outro[0]), 'a chave de todas tambem e conferida no endereco proprio de uma empresa');
  r = await criar({ env: Object.assign({}, certo, { SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99', AMB_SHOPEE_PROXY_URL: U(shopee) + '/', GOOD_SHOPEE_PROXY_URL: 'http://127.0.0.1:' + shopee.address().port }) }).conferir();
  ok(r.itens.filter((i) => i.variavel === 'SHOPEE_PROXY_KEY').length === 1 && r.resumo === 'TROCAR: SHOPEE_PROXY_KEY — veja "o_que_fazer" de cada uma.', 'o mesmo endereco escrito de tres jeitos e um so');
  visto.outro.length = 0;
  // so o par que a producao usa: a empresa com endereco E chave proprios nunca manda a chave dela pro endereco de todas
  r = await criar({ env: Object.assign({}, certo, { AMB_SHOPEE_PROXY_URL: U(outro), AMB_SHOPEE_PROXY_KEY: 'chaveSoDaAmb-00000007' }) }).conferir();
  ok(r.itens.filter((i) => /SHOPEE_PROXY_KEY$/.test(i.variavel)).length === 2 && de(r, 'SHOPEE_PROXY_KEY').estado === 'ok' && de(r, 'AMB_SHOPEE_PROXY_KEY').estado === 'ok' && visto.outro.length === 1 && r.tudo_certo === true,
    'cada par no endereco dele (a chave da AMB nao e perguntada ao endereco de todas, onde seria recusada)');
  visto.outro.length = 0;
  // a variavel da empresa preenchida SO com espaco e a que a producao escolhe (envDaEmpresa: so '' e ausente): nao cai na de todas
  r = await criar({ env: Object.assign({}, certo, { AMB_SHOPEE_PROXY_KEY: '   ', MOVER_PEDIDOS_KEY: '  ' }) }).conferir();
  ok(de(r, 'AMB_SHOPEE_PROXY_KEY').estado === 'tem_espaco' && de(r, 'SHOPEE_PROXY_KEY').estado === 'ok' && de(r, 'MOVER_PEDIDOS_KEY').estado === 'tem_espaco' && r.tudo_certo === false, 'so espaco nao e "sem a variavel"');
  // as regras vem do produtor (lib/empresas.js); empresa nova entra por la — aqui, uma de mentira
  r = await criar({ regrasShopee: [{ chave: ['NOVA_SHOPEE_PROXY_KEY', 'SHOPEE_PROXY_KEY'], url: ['NOVA_SHOPEE_PROXY_URL', 'SHOPEE_PROXY_URL'] }], env: Object.assign({}, certo, { NOVA_SHOPEE_PROXY_KEY: 'chaveVelhaQueVazou-99' }) }).conferir();
  ok(de(r, 'NOVA_SHOPEE_PROXY_KEY').estado === 'recusada' && !de(r, 'SHOPEE_PROXY_KEY'), 'regras de fora valem');
  // so a chave da empresa: quem le SO a de todas (lib/shopee-proxy.js) esta desligado — fica dito, uma vez
  r = await criar({ env: { MOVER_PEDIDOS_URL: U(mover), MOVER_PEDIDOS_KEY: MOVER_ADMIN, SHOPEE_PROXY_URL: U(shopee), AMB_SHOPEE_PROXY_KEY: SH_INTERNA } }).conferir();
  ok(de(r, 'AMB_SHOPEE_PROXY_KEY').estado === 'ok' && r.itens.filter((i) => i.variavel === 'SHOPEE_PROXY_KEY' && i.estado === 'nao_configurada').length === 1 && r.tudo_certo === false && r.resumo === 'Nao configurada (nao conferida): SHOPEE_PROXY_KEY.', 'peca sem chave nenhuma nao some atras da chave de outra');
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

  for (const s of [mover, shopee, outro]) { if (s.closeAllConnections) s.closeAllConnections(); s.close(); }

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
