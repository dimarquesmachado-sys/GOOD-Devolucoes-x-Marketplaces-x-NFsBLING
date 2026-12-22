'use strict';
// 17/12/2026 (auditoria do Codex A307) — UM EAN QUE SERVE PRA DOIS PRODUTOS DA NOTA, NA TELA DE VERDADE.
// Chromium + server.js, nas 3 empresas (o bipagem.js e o mesmo). A venda tem dois produtos (A e B) com o MESMO codigo de
// barras e volta uma peca so. Antes o bipe contava sempre no 1o da nota (A), sem nada que dissesse que era o A.
//   1. o bipe do EAN compartilhado NAO conta em nenhum: a tela pergunta "qual voltou", com os dois SKUs;
//   2. enquanto nao escolhe, o proximo bipe nao conta (a pergunta continua);
//   3. tocou no B: conta no B (1/1), o A fica 0/1 — e a pergunta some;
//   4. a ordem da nota nao muda nada (B antes de A): pergunta igual;
//   5. o codigo que so um produto tem continua contando direto (o SKU exato, a caixa com SKU);
//   6. o mesmo SKU em duas linhas da nota e o mesmo produto: conta direto, sem perguntar.
// Roda com: node test/bipagem-ean-compartilhado-navegador.test.js     (CAPTURA_EAN=<pasta> salva a tela da pergunta)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const EAN = '7891234567895';
// a NF de cada venda (pelo fim do codigo buscado)
const NOTAS = {
  '1': [{ titulo: 'Luminaria preta', sku: 'LUM-A', ean: EAN, quantidade: 1 }, { titulo: 'Luminaria branca', sku: 'LUM-B', ean: EAN, quantidade: 1 }],
  '2': [{ titulo: 'Luminaria branca', sku: 'LUM-B', ean: EAN, quantidade: 1 }, { titulo: 'Luminaria preta', sku: 'LUM-A', ean: EAN, quantidade: 1 }],
  '3': [{ titulo: 'Luminaria preta', sku: 'LUM-A', ean: EAN, quantidade: 1 }, { titulo: 'Luminaria preta', sku: 'LUM-A', ean: EAN, quantidade: 1 }],
};
const venda = (codigo) => {
  const itens = NOTAS[codigo.slice(-1)];
  return {
    ok: true, encontrado: true, codigo,
    order: { id: '20000' + codigo, date_created: '2026-12-10T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 20 }],
      order_items: itens.map((it) => ({ item: { id: 'MLB' + it.sku, title: 'Venda ' + codigo, seller_sku: it.sku }, quantity: 1, unit_price: 10 })) },
    shipment: { id: codigo, shipping_items: [] },
    nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens },
    claim: null, avisos: [], tentativas: [],
  };
};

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
      const ctx = await navegador.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      await page.route('**/api/devolucao/identificar/**', (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '').replace(/\D/g, '');
        return json(route, 200, venda(codigo));
      });
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      // 21/12 (produto em mais de um volume): ao abrir o Aprovar a bipagem pergunta quantas caixas cada produto tem — aqui, 1 caixa
      // cada (o produto de sempre); e o bipe ESPERA essa resposta, entao o teste espera ela antes de bipar (ver `volumesProntos`)
      await page.route('**/api/produto/volumes**', (route) => {
        const skus = String(new URL(route.request().url()).searchParams.get('skus') || '').split(',').filter(Boolean);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, volumes: Object.fromEntries(skus.map((s) => [s, 1])) }) });
      });
      await page.route('**/api/nf/buscar-links-bling/**', (route) => json(route, 200, { ok: false }));
      await page.route('**/api/produto/ean-por-sku/**', (route) => json(route, 200, { ok: true, encontrado: false }));

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });

      const buscar = async (codigo) => {
        await page.evaluate(() => { const r = document.getElementById('resultado'); r.classList.remove('show'); r.innerHTML = ''; });
        await page.fill('#codigo', codigo);
        await Promise.all([page.waitForResponse((r) => /\/api\/devolucao\/identificar\//.test(r.url())), page.press('#codigo', 'Enter')]);
        await page.waitForSelector('.triagem-btn-aprovar', { state: 'visible', timeout: 8000 });
        await page.click('.triagem-btn-aprovar');
        await page.waitForFunction(() => document.getElementById('modalAprovar').classList.contains('show'), null, { timeout: 8000 }); await page.waitForFunction(() => typeof bipagemEstado === 'undefined' || !bipagemEstado.volumesCarregando, null, { timeout: 8000 });
      };
      const bipar = async (cod) => { await page.fill('#bipagemInput', cod); await page.press('#bipagemInput', 'Enter'); };
      const estado = () => page.evaluate(() => ({
        bip: bipagemEstado.itensEsperados.map((it) => it.sku + ':' + it.bipados),
        total: bipagemEstado.totalBipado,
        qual: (document.getElementById('bipagemQual') || {}).innerText || '',
        botoes: Array.from(document.querySelectorAll('#bipagemQual button')).map((b) => b.innerText.replace(/\s+/g, ' ').trim()),
        erroVisivel: document.getElementById('bipagemErro').style.display === 'block',
      }));
      const fechar = () => page.evaluate(() => { const m = document.getElementById('modalAprovar'); if (m) m.classList.remove('show'); });

      // 1-3. A antes de B na nota
      await buscar('48400000001');
      await bipar(EAN);
      let st = await estado();
      ok(st.total === 0 && /serve pra 2 produtos/.test(st.qual) && st.botoes.length === 2 && /LUM-A/.test(st.botoes[0]) && /LUM-B/.test(st.botoes[1]) && !st.erroVisivel,
        '⚠️ EAN de dois produtos: nao conta em nenhum, pergunta qual voltou — ' + JSON.stringify({ bip: st.bip, botoes: st.botoes }));
      if (process.env.CAPTURA_EAN) await page.screenshot({ path: require('path').join(process.env.CAPTURA_EAN, 'a307-' + e.nome.toLowerCase() + '.png') });
      await bipar(EAN);
      st = await estado();
      ok(st.total === 0 && /serve pra 2 produtos/.test(st.qual), '  enquanto nao escolhe, o proximo bipe nao conta (' + JSON.stringify(st.bip) + ')');
      await page.click('#bipagemQual button[data-qual="1"]');
      st = await estado();
      ok(JSON.stringify(st.bip) === JSON.stringify(['LUM-A:0', 'LUM-B:1']) && st.total === 1 && !st.qual, '⚠️ tocou no B: conta no B, o A fica 0 — e a pergunta some (' + JSON.stringify(st.bip) + ')');
      await bipar(EAN);
      st = await estado();
      ok(JSON.stringify(st.bip) === JSON.stringify(['LUM-A:1', 'LUM-B:1']) && !st.qual, '  o B ja completo: o 2o bipe so pode ser o A — conta direto (' + JSON.stringify(st.bip) + ')');
      await fechar();

      // 4. B antes de A: a ordem da nota nao escolhe
      await buscar('48400000002');
      await bipar(EAN);
      st = await estado();
      ok(st.total === 0 && st.botoes.length === 2 && /LUM-B/.test(st.botoes[0]), '⚠️ B antes de A na nota: pergunta igual, nao conta no 1o (' + JSON.stringify(st.bip) + ')');
      await page.click('#bipagemQual button[data-qual="1"]');
      st = await estado();
      ok(JSON.stringify(st.bip) === JSON.stringify(['LUM-B:0', 'LUM-A:1']), '  tocou no A: conta no A (' + JSON.stringify(st.bip) + ')');
      await fechar();

      // 5. o codigo que so um tem: o SKU exato conta direto
      await buscar('48400000001');
      await bipar('lum-b');
      st = await estado();
      ok(JSON.stringify(st.bip) === JSON.stringify(['LUM-A:0', 'LUM-B:1']) && !st.qual, '  o SKU exato (so um produto tem): conta direto, sem perguntar');
      await fechar();

      // 6. o mesmo SKU em duas linhas: e o mesmo produto
      await buscar('48400000003');
      await bipar(EAN);
      st = await estado();
      ok(st.total === 1 && !st.qual && st.bip[0] === 'LUM-A:1', '  o mesmo SKU em duas linhas da nota: conta direto, sem perguntar (' + JSON.stringify(st.bip) + ')');
      await fechar();

      ok(errosJs.length === 0, '  sem erro de JavaScript na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (navegador) await navegador.close();
    if (s && s.matar) await s.matar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
