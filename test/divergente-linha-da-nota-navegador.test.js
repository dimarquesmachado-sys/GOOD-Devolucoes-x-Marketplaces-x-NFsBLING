'use strict';
// Codex A319 (auditoria de 14/12/2026) — A DIVERGENCIA DE UMA NOTA COM VARIOS PRODUTOS APONTAVA SEMPRE PRA 1a LINHA.
// A nota vende A (R$ 10) e B (R$ 100); o cliente recebeu C no lugar de B. A tela marcava A como "esperado" e gravava o
// preco de A — que o relatorio atribuia a C.
// Agora (public/js/triagem.js, a MESMA tela das 3 empresas, no navegador de verdade com o server.js de producao):
//   - nota com mais de um produto: nada vem marcado; o estoquista escolhe a linha trocada (ou "Nao sei dizer qual");
//   - sem escolher, o bipe do produto que voltou nao anda (nem consulta o Bling);
//   - o registro leva o SKU esperado da linha escolhida e o PRECO DELA; "nao sei" ou linha sem preco = valor desconhecido
//     (nulo), nunca o do 1o item; nota de um produto so: como sempre.
// Roda com: node test/divergente-linha-da-nota-navegador.test.js   (PRINTS=/caminho grava as telas em 320/360/412 px)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const A = { titulo: 'Luminária Arandela 30,5cm Barra LED Dourada 3000K', sku: 'KJBD-148-GOLD', ean: '7891000000017', quantidade: 1, valor: 10 };
const B = { titulo: 'Luminária de Chão Piso Arco Base Mármore 801s Preta', sku: 'SKUMF801S-PRETO', ean: '7891000000024', quantidade: 2, valor: 100 };
const SEM_PRECO = { titulo: 'Brinde sem preço na nota', sku: 'BRINDE-01', ean: '7891000000031', quantidade: 1, valor: null };
const venda = (codigo, itens) => ({
  ok: true, encontrado: true, codigo,
  order: { id: '20000' + codigo, date_created: '2026-11-20T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 210 }],
    order_items: itens.map((it) => ({ item: { id: 'MLB' + codigo, title: it.titulo, seller_sku: it.sku }, quantity: it.quantidade, unit_price: 55 })) },
  shipment: { id: codigo, shipping_items: itens.map((it) => ({ id: 'MLB' + codigo, description: it.titulo, quantity: it.quantidade })) },
  nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens },
  claim: null, avisos: [], tentativas: [],
});
const NOTAS = { 48200000001: [A, B], 48200000002: [A, B], 48200000003: [A, B, SEM_PRECO], 48200000004: [B], 48200000005: [A, B] };
const C = { id: 31, codigo: 'OUTRO-C', nome: 'Produto C que voltou no lugar', gtin: '7890000000031' };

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
        return json(route, 200, venda(codigo, NOTAS[codigo] || [A]));
      });
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      await page.route('**/api/nf/buscar-links-bling/**', (route) => json(route, 200, { ok: false }));
      await page.route('**/api/produto/volumes**', (route) => json(route, 200, { ok: true, volumes: {} }));
      const consultas = [];
      await page.route('**/api/produto/ean-por-sku/**', (route) => {
        const cod = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/produto/ean-por-sku/')[1] || '');
        consultas.push(cod);
        return json(route, 200, cod.toUpperCase() === 'OUTRO-C' ? { ok: true, encontrado: true, sku: cod, produto: C } : { ok: true, encontrado: false, sku: cod });
      });
      const gravados = [];
      await page.route('**/api/triagem/divergente', (route) => { gravados.push(JSON.parse(route.request().postData() || '{}')); return json(route, 200, { ok: true, id: gravados.length }); });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });

      const abrir = async (codigo) => {
        await page.evaluate(() => { const r = document.getElementById('resultado'); r.classList.remove('show'); r.innerHTML = ''; ['modalDivergente', 'modalConfirmacaoDivergente'].forEach((m) => document.getElementById(m).classList.remove('show')); });
        await page.fill('#codigo', codigo);
        await Promise.all([page.waitForResponse((r) => /\/api\/devolucao\/identificar\//.test(r.url())), page.press('#codigo', 'Enter')]);
        await page.waitForSelector('.triagem-btn-divergente', { state: 'visible', timeout: 8000 });
        await page.click('.triagem-btn-divergente');
        await page.waitForFunction(() => document.getElementById('modalDivergente').classList.contains('show'), null, { timeout: 8000 });
      };
      const bipar = async (cod, espera) => {
        await page.fill('#divergenteEAN', cod); await page.press('#divergenteEAN', 'Enter');
        if (espera !== false) await page.waitForFunction(() => !document.getElementById('btnContinuarDivergente').disabled, null, { timeout: 8000 });
        else await page.waitForTimeout(350);
      };
      const registrar = async () => {
        const antes = gravados.length;
        await page.evaluate((fotos) => { fecharModal('modalDivergente'); window._fluxoDivergente = true; abrirConfirmacaoDivergente(fotos); }, ['https://exemplo.invalid/1.jpg', 'https://exemplo.invalid/2.jpg', 'https://exemplo.invalid/3.jpg']);
        await page.waitForFunction(() => document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
        const confirmacao = await page.evaluate(() => document.getElementById('confirmacaoDivEsperado').innerText.replace(/\s+/g, ' ').trim());
        await page.click('#btnEncerrarDivergente');
        await page.waitForFunction((n) => !document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), antes, { timeout: 8000 });
        return { enviado: gravados[gravados.length - 1], confirmacao, novo: gravados.length === antes + 1 };
      };
      const tela = () => page.evaluate(() => ({
        marcados: [...document.querySelectorAll('input[name="divergenteLinha"]')].filter((x) => x.checked).length,
        opcoes: [...document.querySelectorAll('input[name="divergenteLinha"]')].map((x) => x.value).join(),
        texto: document.getElementById('divergenteEsperadoInfo').innerText.replace(/\s+/g, ' ').trim(),
        esperado: divergenteEstado.produtoEsperado,
      }));

      // 1. A e B na nota: nada marcado, e o bipe nao anda sem escolher
      await abrir('48200000001');
      let t = await tela();
      ok(t.opcoes === '0,1,-1' && t.marcados === 0 && t.esperado === null && /A nota tem 2 produtos\. Qual deles veio trocado\?/.test(t.texto) && /KJBD-148-GOLD/.test(t.texto) && /SKUMF801S-PRETO/.test(t.texto) && /Não sei dizer qual/.test(t.texto),
        '⚠️ A319 ' + e.nome + ': nota com 2 produtos — a tela lista os dois e o "Não sei dizer qual", SEM marcar nenhum (antes: o 1o era o esperado) — ' + t.texto.slice(0, 90));
      if (process.env.PRINTS && e.nome === 'GOOD') {
        for (const w of [320, 360, 412]) { await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(150); await page.screenshot({ path: process.env.PRINTS + '/divergente-linha-' + w + '.png' }); }
        await page.setViewportSize({ width: 412, height: 915 });
      }
      consultas.length = 0;
      await bipar('OUTRO-C', false);
      ok(consultas.length === 0 && (await page.evaluate(() => document.getElementById('btnContinuarDivergente').disabled)) === true && (await page.evaluate(() => divergenteEstado.produtoCorreto)) === null,
        '⚠️ A319 ' + e.nome + ': sem dizer qual veio trocado, o bipe do que voltou NAO anda (nem consulta o Bling)');
      // escolhe B (a 2a linha): esperado B, preco de B
      await page.check('input[name="divergenteLinha"][value="1"]');
      t = await tela();
      ok(t.esperado && t.esperado.sku === 'SKUMF801S-PRETO' && t.esperado.valorDaVenda === 100, '  escolheu a 2a linha: o esperado e o B, com o preco dele (' + JSON.stringify(t.esperado && { sku: t.esperado.sku, valor: t.esperado.valorDaVenda }) + ')');
      await bipar('OUTRO-C');
      let r = await registrar();
      ok(r.novo && r.enviado.produto_sku_esperado === 'SKUMF801S-PRETO' && r.enviado.produto_correto_sku === 'OUTRO-C' && r.enviado.produto_valor_unit === 100 && /SKUMF801S-PRETO/.test(r.confirmacao),
        '⚠️ A319 ' + e.nome + ': C no lugar de B — o registro diz "esperado B", leva o PRECO DE B (R$ 100) e a confirmacao mostra o B (antes: esperado A e R$ 10) — ' + JSON.stringify({ esperado: r.enviado.produto_sku_esperado, voltou: r.enviado.produto_correto_sku, valor: r.enviado.produto_valor_unit }));

      // 2. "Nao sei dizer qual": esperado desconhecido e valor desconhecido (nulo)
      await abrir('48200000002');
      await page.check('input[name="divergenteLinha"][value="-1"]');
      await bipar('OUTRO-C');
      r = await registrar();
      ok(r.novo && r.enviado.produto_sku_esperado === '?' && r.enviado.produto_valor_unit === null && r.enviado.produto_correto_sku === 'OUTRO-C' && r.enviado.produto_qtd === 1,
        '⚠️ A319 ' + e.nome + ': "Não sei dizer qual" — esperado desconhecido, valor DESCONHECIDO (nulo, nunca o do 1o item) e a quantidade preservada — ' + JSON.stringify({ esperado: r.enviado.produto_sku_esperado, valor: r.enviado.produto_valor_unit, qtd: r.enviado.produto_qtd }));

      // 3. linha escolhida sem preco na nota: valor desconhecido
      await abrir('48200000003');
      await page.check('input[name="divergenteLinha"][value="2"]');
      await bipar('OUTRO-C');
      r = await registrar();
      ok(r.novo && r.enviado.produto_sku_esperado === 'BRINDE-01' && r.enviado.produto_valor_unit === null, '⚠️ A319 ' + e.nome + ': linha sem preco na nota — valor desconhecido (' + JSON.stringify(r.enviado.produto_valor_unit) + '), nao o de outra linha');

      // 4. trocar de ideia depois de bipar: vale a ultima escolha
      await abrir('48200000005');
      await page.check('input[name="divergenteLinha"][value="1"]');
      await bipar('OUTRO-C');
      await page.check('input[name="divergenteLinha"][value="0"]');
      r = await registrar();
      ok(r.novo && r.enviado.produto_sku_esperado === 'KJBD-148-GOLD' && r.enviado.produto_valor_unit === 10, '  mudou a escolha depois de bipar: vale a ultima (A, R$ 10)');

      // 5. nota de UM produto: como sempre (sem pergunta, esperado e preco dele)
      await abrir('48200000004');
      t = await tela();
      ok(t.opcoes === '' && t.esperado && t.esperado.sku === 'SKUMF801S-PRETO' && /SKUMF801S-PRETO/.test(t.texto), '  nota de um produto so: sem pergunta, o esperado e ele');
      await bipar('OUTRO-C');
      r = await registrar();
      ok(r.novo && r.enviado.produto_sku_esperado === 'SKUMF801S-PRETO' && r.enviado.produto_valor_unit === 100, '  …e o registro leva o preco dele, como antes (' + r.enviado.produto_valor_unit + ')');
      ok(errosJs.length === 0, '  nenhum erro de JavaScript na tela' + (errosJs.length ? ': ' + errosJs.slice(0, 2).join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    s.matar();
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
