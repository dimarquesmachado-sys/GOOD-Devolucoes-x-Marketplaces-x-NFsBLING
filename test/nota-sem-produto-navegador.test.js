'use strict';
// 30/12/2026 — o dono (GOOD), bipando o Ref. ID de uma etiqueta do Mercado Livre: a busca achou o envio e a nota, mas nao
// o pedido, e o cartao da nota veio "todo zoado": "olha o escrito tudo colado e passando da tela".
// O estilo do cartao da NOTA FISCAL (e da triagem) so saia junto com a lista de produtos (public/js/busca.js): sem
// produto, a nota vinha numa linha so, sem espaco entre os campos, e a chave de 44 digitos empurrava a tela pro lado.
// Agora o estilo sai sempre. A MESMA tela das 3 empresas, no navegador de verdade, com o server.js de producao:
//   - nota SEM produto e SEM pedido (o caso): o cartao tem os campos separados e nada passa da largura da tela;
//   - nota COM pedido e produto (o que a busca passa a devolver seguindo pela nota): produto e triagem aparecem.
// Roda com: node test/nota-sem-produto-navegador.test.js   (PRINTS=/caminho grava as telas em 320/360/412 px)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const CHAVE = '35261000000000000000550010000123451000000017';   // ficticia
const NF_ML = { fonte: 'ml', numero: '12345', serie: '1', chaveAcesso: CHAVE, valor: 39.8, dataEmissao: '2026-10-21T12:05:00Z', peso: 70 };
const ITEM = { titulo: 'Garra de Luminária Plástica de Teste Com Nome Comprido Pra Caber', sku: 'SKU-DE-TESTE-COMPRIDO-01', ean: '7890000000017', quantidade: 2, valor: 19.9 };
// o caso do dono: envio e nota, sem pedido
const SEM_PEDIDO = { ok: true, encontrado: true, metodo: 'shipment_id', eh_devolucao: false, shipment: { id: 48300000001, status: 'not_delivered', type: 'forward' }, order: null,
  nf: NF_ML, pack: null, claim: null, return: null, tentativas: [], avisos: [{ tipo: 'sem_order', mensagem: 'Nao foi possivel obter detalhes da venda no ML' }] };
// o que a busca devolve agora, seguindo pela nota
const PELA_NOTA = Object.assign({}, SEM_PEDIDO, {
  order: { id: '2000000000000001', pack_id: null, buyer: { id: null, first_name: 'Cliente De Teste', last_name: '', nickname: null }, order_items: [{ unit_price: 19.9, quantity: null, item: { id: null, title: null, seller_sku: null } }] },
  nf: Object.assign({}, NF_ML, { fonte: 'bling', idBling: 777, numeroPedidoLoja: '2000000000000001', itens: [ITEM] }),
  avisos: [{ tipo: 'nf_via_envio', mensagem: 'Venda localizada pela NF 12345 (serie 1) deste envio' }],
});
const RESPOSTA = { 48300000001: SEM_PEDIDO, 48300000002: PELA_NOTA };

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
      page.on('dialog', (d) => d.accept());
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/devolucao/identificar/**', (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '').replace(/\D/g, '');
        return json(route, 200, RESPOSTA[codigo] || SEM_PEDIDO);
      });
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      await page.route('**/api/nf/buscar-links-bling/**', (route) => json(route, 200, { ok: false }));
      await page.route('**/api/produto/volumes**', (route) => json(route, 200, { ok: true, volumes: {} }));

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      const abrir = async (codigo) => {
        await page.evaluate(() => { const r = document.getElementById('resultado'); r.classList.remove('show'); r.innerHTML = ''; });
        await page.fill('#codigo', codigo);
        await Promise.all([page.waitForResponse((r) => /\/api\/devolucao\/identificar\//.test(r.url())), page.press('#codigo', 'Enter')]);
        await page.waitForSelector('#resultado .secao-nf', { state: 'visible', timeout: 8000 });
      };
      // mede o cartao da nota: o que passa da tela e se os campos estao separados
      const medir = () => page.evaluate(() => {
        const larg = document.documentElement.clientWidth;
        const caixa = (el) => { const r = el.getBoundingClientRect(); return { e: Math.round(r.left), d: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; };
        const nf = document.querySelector('#resultado .secao-nf');
        const filhos = Array.from(document.querySelectorAll('#resultado .nfl > span')).filter((x) => x.textContent.trim());
        let encostados = 0;
        for (let i = 1; i < filhos.length; i++) { const a = caixa(filhos[i - 1]), b = caixa(filhos[i]); if (Math.abs(a.t - b.t) < 4 && b.e - a.d < 4) encostados++; }
        const chave = document.getElementById('nfChave');
        return { larg, rolagem: document.documentElement.scrollWidth, nfDireita: caixa(nf).d, chaveDireita: chave ? caixa(chave).d : 0, encostados, campos: filhos.length,
          flex: getComputedStyle(document.querySelector('#resultado .nfl')).display };
      });

      // 1) O CASO: nota sem produto e sem pedido
      await abrir('48300000001');
      for (const w of [320, 360, 412]) {
        await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(120);
        const m = await medir();
        ok(m.flex === 'flex' && m.campos >= 4 && m.encostados === 0, '⚠️ ' + w + ' px, nota sem produto: os campos da nota saem separados (' + m.encostados + ' colados de ' + m.campos + ')');
        ok(m.rolagem <= m.larg + 1 && m.nfDireita <= m.larg + 1 && m.chaveDireita <= m.larg + 1, '⚠️ ' + w + ' px: nada passa da largura da tela (tela ' + m.larg + ', pagina ' + m.rolagem + ', nota ate ' + m.nfDireita + ', chave ate ' + m.chaveDireita + ')');
        if (process.env.PRINTS && e.nome === 'GOOD') await page.screenshot({ path: process.env.PRINTS + '/nota-sem-produto-' + w + '.png', fullPage: true });
      }
      await page.setViewportSize({ width: 412, height: 915 });
      ok(await page.locator('#resultado .aviso-box', { hasText: 'Nao foi possivel obter detalhes da venda' }).count() === 1, '  o aviso de "sem venda" continua quando o pedido nao veio');
      ok(await page.locator('#resultado .secao-triagem').count() === 0, '  e sem pedido nao ha triagem');

      // 2) seguindo pela nota: o produto e a triagem aparecem
      await abrir('48300000002');
      await page.waitForSelector('#resultado .secao-triagem', { state: 'visible', timeout: 8000 });
      ok(await page.locator('#resultado .itens-lista', { hasText: 'SKU-DE-TESTE-COMPRIDO-01' }).count() === 1, '⚠️ pela nota: o produto da nota aparece (SKU e EAN)');
      ok(await page.locator('#resultado .secao-triagem').count() === 1, '⚠️ pela nota: a triagem aparece');
      ok(await page.locator('#resultado', { hasText: 'Venda localizada pela NF 12345' }).count() === 1 && await page.locator('#resultado .aviso-box', { hasText: 'Nao foi possivel obter detalhes' }).count() === 0, '  com o aviso verde de onde veio, e sem o aviso de "sem venda"');
      for (const w of [320, 360, 412]) {
        await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(120);
        const m = await medir();
        ok(m.rolagem <= m.larg + 1 && m.encostados === 0, '  ' + w + ' px, com produto: nada passa da tela e a nota segue separada');
        if (process.env.PRINTS && e.nome === 'GOOD') await page.screenshot({ path: process.env.PRINTS + '/nota-com-venda-' + w + '.png', fullPage: true });
      }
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
