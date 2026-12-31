'use strict';
// 31/12/2026 — a geral que o dono pediu ("pra nao ter erro e parar estoque igual parou hoje por conta de errinhos").
// A tela de bipe carregava tres bibliotecas do jsDelivr no meio da pagina (impressao, leitura de texto, QR) e so conferia o
// login no `load`. Com o jsDelivr lento ou fora do ar, o navegador ficava parado na primeira delas: o app.js nem rodava,
// a tela de login nao aparecia e NINGUEM bipava — por causa de um site que nao e nosso.
// Agora as tres carregam soltas (async) e o login e conferido assim que a pagina esta montada.
//
// No navegador de verdade, com o server.js de producao, nas 3 empresas, com o jsDelivr que NUNCA responde:
//   - a tela de login aparece; o estoquista entra; a busca funciona e mostra o resultado;
//   - nenhum erro de JavaScript (quem usa as bibliotecas confere se elas chegaram).
// Roda com: node test/bipe-nao-espera-cdn-navegador.test.js
const fs = require('fs');
const path = require('path');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const RAIZ = path.join(__dirname, '..');
const EMPRESAS = [{ nome: 'GOOD', rota: '', tela: 'public/index.html' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_', tela: 'amb-devolucoes/public-AMB/index-AMB.html' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];

// 1) o fonte: toda biblioteca de fora da tela de bipe e async, e o login nao espera o `load`
for (const e of EMPRESAS.filter((x) => x.tela)) {
  const html = fs.readFileSync(path.join(RAIZ, e.tela), 'utf8');
  const deFora = html.match(/<script[^>]*src="https?:\/\/[^>]*>/g) || [];
  ok(deFora.length >= 3 && deFora.every((t) => /\sasync[\s>]/.test(t)), '⚠️ ' + e.tela + ': os ' + deFora.length + ' <script> de fora sao async (nenhum segura a pagina)');
}
const app = fs.readFileSync(path.join(RAIZ, 'public/js/app.js'), 'utf8');
ok(!/addEventListener\('load', checarSessao\)/.test(app) && /addEventListener\('DOMContentLoaded', checarSessao\)/.test(app) && /else checarSessao\(\);/.test(app), '⚠️ app.js: o login e conferido com a pagina montada, nao no `load`');

(async () => {
  const env = {
    USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
  };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const ctx = await navegador.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      let pendurados = 0;
      // TUDO que e de fora fica pendurado pra sempre (o site que nao responde)
      await page.route((u) => !/^http:\/\/127\.0\.0\.1[:/]/.test(String(u)), () => { pendurados++; return new Promise(() => {}); });
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/devolucao/identificar/**', (route) => json(route, 200, { ok: true, encontrado: true, metodo: 'shipment_id', eh_devolucao: true,
        order: { id: '2000000000000001', date_created: '2026-12-20T08:00:00Z', buyer: { nickname: 'CLIENTE' }, order_items: [{ item: { id: 'MLB1', title: 'Produto de teste', seller_sku: 'SKU-T' }, quantity: 1, unit_price: 10 }] },
        shipment: { id: 48300000009 }, nf: { numero: '12345', serie: '1', idBling: 1, itens: [{ titulo: 'Produto de teste', sku: 'SKU-T', ean: '7890000000017', quantidade: 1, valor: 10 }] }, claim: null, avisos: [], tentativas: [] }));
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      await page.route('**/api/produto/volumes**', (route) => json(route, 200, { ok: true, volumes: {} }));

      // a pagina nunca chega ao `load` (as bibliotecas ficam penduradas): so espera o HTML
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'commit' });
      let login = true; try { await page.waitForSelector('#loginUser', { state: 'visible', timeout: 8000 }); } catch (x) { login = false; }
      ok(login, '⚠️ com o jsDelivr sem responder: a tela de login aparece (' + pendurados + ' pedidos de fora pendurados)');
      let entrou = false;
      if (login) {
        await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
        try { await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url()), { timeout: 8000 }), page.click('#btnLogin')]); await page.waitForSelector('#codigo', { state: 'visible', timeout: 8000 }); entrou = true; } catch (x) { entrou = false; }
      }
      ok(entrou, '⚠️ o estoquista entra e ve o campo de bipe');
      let achou = false;
      if (entrou) {
        await page.fill('#codigo', '48300000009');
        try { await Promise.all([page.waitForResponse((r) => /\/api\/devolucao\/identificar\//.test(r.url()), { timeout: 8000 }), page.press('#codigo', 'Enter')]); await page.waitForSelector('#resultado .secao-triagem', { state: 'visible', timeout: 8000 }); achou = true; } catch (x) { achou = false; }
      }
      ok(achou, '⚠️ a busca funciona e a triagem aparece');
      // (Codex #755) a biblioteca do QZ que ainda nao chegou nao vira "esta maquina nao tem QZ" pra sempre
      if (entrou) {
        const qz1 = await page.evaluate(async () => ({ antes: await temQZLocal(), guardado: _qzLocalStatus }));
        const qz2 = await page.evaluate(async () => { window.qz = { websocket: { isActive: () => true } }; return temQZLocal(); });
        ok(qz1.antes === false && qz1.guardado === null && qz2 === true, '⚠️ impressao: sem a biblioteca do QZ responde "ainda nao" SEM guardar; quando ela chega, a estacao e achada (' + JSON.stringify(qz1) + ' → ' + qz2 + ')');
        await page.evaluate(() => { delete window.qz; });
      }
      ok(pendurados >= 3, '  (as 3 bibliotecas de fora foram pedidas e ficaram sem resposta: ' + pendurados + ')');
      ok(errosJs.length === 0, '  sem erro de JavaScript na tela' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (e) {
    ok(false, 'excecao: ' + (e && e.stack || e));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    s.matar();
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
