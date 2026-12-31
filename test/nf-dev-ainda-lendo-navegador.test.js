'use strict';
// 31/12/2026 — o indice de NF de devolucao passou a ler 180 dias (lib/nf-dev-leitura.js). A 1a leitura demora, e a rota
// responde em ate 25 s dizendo que ainda esta lendo. O painel tem que DIZER isso — e nao "0 pedidos com NF de devolucao",
// que e o que sairia de um indice ainda vazio. Painel de verdade no Chromium, com o server.js, nas 3 empresas, tambem
// na largura do celular.
// Roda com: node test/nf-dev-ainda-lendo-navegador.test.js   (PRINTS=/caminho grava a tela)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [{ nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html' }, { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_' }];
const LENDO = { ok: true, total: 0, pedidos: {}, sem_pedido: [], naturezas_ignoradas: {}, cache_ok: false, idade_ms: 0, montando: true,
  leitura: { carregado: true, completo: false, notas_guardadas: 140, total_na_lista: 512, lidas_do_bling_agora: 40, vindas_do_guardado: 100, guardado_em: 1 } };
const PRONTO = { ok: true, total: 2, pedidos: { 'P1': { nf: '9001' }, 'P2': { nf: '9002' } }, sem_pedido: [], naturezas_ignoradas: {}, cache_ok: true, idade_ms: 1000, montando: false, leitura: {} };

(async () => {
  const env = { USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      let resposta = LENDO;
      await page.route((u) => !/^http:\/\/127\.0\.0\.1[:/]/.test(String(u)), (route) => route.abort());
      await page.route('**/api/admin/devolucoes', (route) => json(route, 200, { ok: true, aprovadas: [], problemas: [], divergentes: [] }));
      await page.route('**/api/admin/indice-nf-devolucao*', (route) => json(route, 200, resposta));
      await page.route('**/api/admin/espreita*', (route) => json(route, 200, { ok: true, em_transito: [], nunca_bipadas: [], entregues: [] }));
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof window.carregarNFsDevolucao === 'function' && !!document.getElementById('nfDevMsg'), null, { timeout: 10000 });
      const carregar = async () => { await page.evaluate(() => carregarNFsDevolucao()); await page.waitForTimeout(300); return page.evaluate(() => document.getElementById('nfDevMsg').innerText.replace(/\s+/g, ' ')); };

      let txt = await carregar();
      ok(/Ainda lendo as notas de devolução no Bling: 140 de 512 notas/.test(txt), '⚠️ indice ainda sendo lido: o painel diz quantas notas ja foram lidas — "' + txt.slice(0, 90) + '…"');
      ok(/continua sozinha, mesmo se o sistema reiniciar/.test(txt) && /daqui a 1 minuto/.test(txt), '⚠️ e diz que continua sozinho e quando tentar de novo');
      ok(!/pedidos com NF de devolução no Bling/.test(txt), '⚠️ e NAO diz "0 pedidos com NF de devolucao" (seria ler indice vazio como resposta)');
      // no celular: o aviso quebra linha dentro da tela
      await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(150);
      const m = await page.evaluate(() => { const el = document.getElementById('nfDevMsg'); el.scrollIntoView(); const r = el.getBoundingClientRect(); return { d: Math.round(r.right), larg: document.documentElement.clientWidth }; });
      ok(m.d <= m.larg + 1, '  360 px: o aviso cabe na largura da tela (vai ate ' + m.d + ' de ' + m.larg + ')');
      if (process.env.PRINTS && e.nome === 'GOOD') await page.screenshot({ path: process.env.PRINTS + '/nf-dev-ainda-lendo-360.png' });
      await page.setViewportSize({ width: 1280, height: 900 });
      // pronto: o texto de sempre
      resposta = PRONTO;
      txt = await carregar();
      ok(/2 pedidos com NF de devolução no Bling/.test(txt), '  indice pronto: a mensagem de sempre ("2 pedidos com NF de devolução no Bling")');
      ok(errosJs.length === 0, '  sem erro de JavaScript' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (e) { ok(false, 'excecao: ' + (e && e.stack || e)); }
  finally { if (navegador) await navegador.close().catch(() => {}); s.matar(); }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
