'use strict';
// 25/12/2026 — A FOTO SO COM LOGIN, NO CHROMIUM DE VERDADE, com o server.js de producao e as 3 empresas. O deposito esta FECHADO (qualquer
// pedido ao endereco do Supabase e recusado e contado). O estoquista, no celular: tira a foto e ve a miniatura; abre a ficha da peca com
// defeito e ve a foto; toca nela e o zoom abre. Tudo aparece de verdade (a imagem carrega) e nada bate no endereco publico.
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [{ nome: 'GOOD', rota: '', sufixo: '' }, { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_' }];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const objetos = {}, pg = await subirPostgrest({ tabelas: {}, objetos });
  for (const e of EMPRESAS) {
    const c = (e.nome + '/ana@x/1.png').toLowerCase(); objetos['fotos-problema/' + c] = { tipo: 'image/png', bytes: PNG };
    pg.tabela('devolucoes' + e.sufixo).push({ id: 100, tipo: 'defeito_estoque', status: 'problema', produto_sku: 'SKU', problema_fotos: [`${pg.url}/storage/v1/object/public/fotos-problema/${c}`] });
  }
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono', [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 }); let nav = null;
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo);
    nav = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    for (const e of EMPRESAS) {
      const ctx = await nav.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, permissions: ['camera'] }), page = await ctx.newPage(); const publicos = [];
      await page.route(/\/storage\/v1\/object\//, (r) => { publicos.push(r.request().url()); return r.abort(); });
      /* em producao o endereco gravado e https; o banco de mentira e http */
      await page.route('**/api/defeitos/ficha/*', async (r) => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()).split(pg.url).join('https://sldnteste.supabase.co') }); });
      await page.route('**/api/triagem/upload-foto', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, url: 'https://sldnteste.supabase.co/storage/v1/object/public/fotos-problema/x/1.jpg' }) }));
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      const carregou = (sel) => page.waitForFunction((q) => { const i = document.querySelector(q); return i && i.complete && i.naturalWidth > 0; }, sel, { timeout: 8000 }).then(() => true, () => false);
      await page.evaluate(() => { abrirModalProblema(); return abrirCamera(); });
      await page.waitForFunction(() => { const v = document.getElementById('cameraVideo'); return v && v.videoWidth >= 100; }, null, { timeout: 8000 });
      await page.evaluate(() => capturarFoto()); await page.waitForFunction(() => (window.fotosUploadadas || []).some((f) => f.url), null, { timeout: 8000 });
      ok(await carregou('#cameraThumbs img[alt="foto 1"]'), '⚠️ ' + e.nome + ': a miniatura da foto que subiu aparece na camera');
      await page.evaluate(() => { fecharCamera(true); return abrirFichaDefeito(100); });
      ok(await carregou('img[data-foto-defeito]'), '⚠️ ' + e.nome + ': a foto aparece na ficha do estoquista (' + await page.evaluate(() => (document.querySelector('img[data-foto-defeito]') || {}).src) + ')');
      await page.evaluate(() => document.querySelector('img[data-foto-defeito]').click());
      ok(await carregou('#zoomProdutoImg'), '  ' + e.nome + ': o zoom abre');
      ok(publicos.length === 0, '⚠️ ' + e.nome + ': nada pedido ao endereco publico (' + publicos.length + ')');
      if (process.env.PRINT) await page.screenshot({ path: process.env.PRINT + e.nome + '.png' });
      await ctx.close();
    }
  } catch (err) { falhas++; console.log('FALHA ' + (err && err.stack || err)); }
  if (nav) await nav.close(); s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
