'use strict';
// 21/12/2026 — O "PRODUTO ERRADO" (divergente) COM A ETIQUETA DA CAIXA (`SKU-parteN`, docs/PRODUTO-VOLUMES.md).
// A caixa 2 em diante do produto em mais de um volume tem a etiqueta `GH1T-parte2`. Bipada no divergente, ia pra busca como
// SKU, nao achava e era gravada como "(produto nao cadastrado no Bling)" com o codigo da etiqueta — um produto que nao existe.
// Agora (public/js/triagem.js, o mesmo das 3 empresas, no navegador de verdade com o server.js de producao):
//   - o codigo inteiro nao existe → procura o SKU de antes do `-parteN` e registra com ELE, dizendo "caixa N de M";
//   - a caixa maior que os volumes do produto (GH1T-parte3 de 2) nao vale: "nao encontrado", com o motivo;
//   - "nao sei" os volumes: aceita a caixa (so nao diz o "de N"); o SKU que TERMINA em -parteN de verdade continua sendo ele;
//   - a caixa do MESMO produto da NF: pergunta antes (como o codigo igual ao da NF).
// Roda com: node test/divergente-volumes-navegador.test.js
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const venda = (codigo, sku) => ({
  ok: true, encontrado: true, codigo,
  order: { id: '20000' + codigo, date_created: '2026-11-20T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 20 }],
    order_items: [{ item: { id: 'MLB' + codigo, title: 'Venda ' + codigo, seller_sku: sku }, quantity: 1, unit_price: 10 }] },
  shipment: { id: codigo, shipping_items: [{ id: 'MLB' + codigo, description: 'Venda ' + codigo, quantity: 1 }] },
  nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens: [{ titulo: 'Venda ' + codigo, sku, ean: '7891234567895', quantidade: 1 }] },
  claim: null, avisos: [], tentativas: [],
});
// o "Bling": GH1T (2 caixas), SOLTO (nao sei os volumes) e o SKU que termina em -parte2 de verdade
const PRODUTOS = { 'GH1T': { id: 11, codigo: 'GH1T', nome: 'Guincho', gtin: '7890000000011' }, 'SOLTO': { id: 12, codigo: 'SOLTO', nome: 'Solto', gtin: '' }, 'KIT-PARTE2': { id: 13, codigo: 'KIT-parte2', nome: 'Kit literal', gtin: '' },
  'KIT': { id: 14, codigo: 'KIT', nome: 'Outro produto (KIT)', gtin: '' }, 'PARECIDO': { id: 15, codigo: 'PARECIDO-X', nome: 'Parecido', gtin: '' } };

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
      let dialogos = [], aceitar = true;
      page.on('dialog', (d) => { dialogos.push(d.message()); return aceitar ? d.accept() : d.dismiss(); });
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      let skuDaNota = 'KC6';
      await page.route('**/api/devolucao/identificar/**', (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '').replace(/\D/g, '');
        return json(route, 200, venda(codigo, skuDaNota));
      });
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      await page.route('**/api/nf/buscar-links-bling/**', (route) => json(route, 200, { ok: false }));
      let volumes = { ok: true, volumes: { GH1T: 2, PARECIDO: 2 } };
      // (como o Mover-Pedidos responde: cada SKU na grafia PEDIDA, sem diferença de caixa)
      await page.route('**/api/produto/volumes**', (route) => {
        if (!volumes) return json(route, 502, { ok: false, nao_sei: true });
        const pedidosV = String(new URL(route.request().url()).searchParams.get('skus') || '').split(',').filter(Boolean);
        return json(route, 200, { ok: true, volumes: Object.fromEntries(pedidosV.map((x) => [x, volumes.volumes[x.toUpperCase()] || 1])) });
      });
      const pedidos = []; let falha = null;
      await page.route('**/api/produto/ean-por-sku/**', (route) => {
        const u = new URL(route.request().url());
        const cod = decodeURIComponent(u.pathname.split('/api/produto/ean-por-sku/')[1] || '');
        pedidos.push(cod + (u.searchParams.get('ean') === '1' ? '?ean=1' : ''));
        const p = PRODUTOS[cod.toUpperCase()];
        if (falha && falha.cod === cod.toUpperCase()) return json(route, falha.status, falha.corpo);
        return json(route, 200, p ? { ok: true, encontrado: true, sku: cod, produto: p } : { ok: true, encontrado: false, sku: cod });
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
        pedidos.length = 0; dialogos = [];
        await page.fill('#divergenteEAN', cod); await page.press('#divergenteEAN', 'Enter');
        if (espera !== false) await page.waitForFunction(() => !document.getElementById('btnContinuarDivergente').disabled, null, { timeout: 8000 });
        else await page.waitForTimeout(400);
        return page.evaluate(() => ({ info: document.getElementById('divergenteRecebidoInfo').innerText.replace(/\s+/g, ' ').trim(), correto: divergenteEstado.produtoCorreto, ligado: !document.getElementById('btnContinuarDivergente').disabled }));
      };

      // 1. a etiqueta da caixa 2 do GH1T: e o GH1T
      await abrir('48100000001');
      let r = await bipar('gh1t-parte2');
      ok(r.correto && r.correto.sku === 'GH1T' && r.correto.idBling === 11 && /caixa 2 de 2 — é o mesmo produto/.test(r.info) && /Guincho/.test(r.info),
        '⚠️ GH1T-parte2 no divergente: é o GH1T (id do Bling), com "caixa 2 de 2" — ' + JSON.stringify(r.correto));
      ok(JSON.stringify(pedidos) === JSON.stringify(['gh1t-parte2?ean=1', 'gh1t']), '  procura o código inteiro primeiro, depois o SKU de antes do -parteN (' + pedidos.join(' → ') + ')');
      await page.evaluate((fotos) => { fecharModal('modalDivergente'); window._fluxoDivergente = true; abrirConfirmacaoDivergente(fotos); }, ['https://exemplo.invalid/1.jpg', 'https://exemplo.invalid/2.jpg', 'https://exemplo.invalid/3.jpg']);
      await page.waitForFunction(() => document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
      await page.click('#btnEncerrarDivergente');
      await page.waitForFunction(() => !document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
      ok(gravados.length === 1 && gravados[0].produto_correto_sku === 'GH1T', '⚠️ grava com o SKU do produto, não com o código da etiqueta (' + (gravados[0] && gravados[0].produto_correto_sku) + ')');

      // 2. a caixa que nao existe
      await abrir('48100000002');
      r = await bipar('GH1T-parte3');
      ok(r.correto && r.correto.idBling === null && r.correto.sku === 'GH1T-parte3' && /não encontrado/.test(r.info) && /vem em 2 caixas — não existe a caixa 3/.test(r.info), '  GH1T-parte3 (o produto tem 2 caixas): não encontrado, com o motivo — ' + r.info.slice(0, 110));

      // 3. "nao sei" os volumes: aceita a caixa, sem o "de N"
      volumes = null;
      await abrir('48100000003');
      r = await bipar('SOLTO-parte2');
      ok(r.correto && r.correto.sku === 'SOLTO' && /caixa 2 — é o mesmo produto/.test(r.info) && !/caixa 2 de/.test(r.info), '  sem saber os volumes: a caixa vale (o produto é o SKU), sem dizer "de N"');
      volumes = { ok: true, volumes: { GH1T: 2, PARECIDO: 2 } };

      // 4. o SKU que TERMINA em -parte2 de verdade: e ele, sem procurar outro
      await abrir('48100000004');
      r = await bipar('KIT-parte2');
      ok(r.correto && r.correto.sku === 'KIT-parte2' && r.correto.idBling === 13 && !/caixa/.test(r.info) && pedidos.length === 1, '  o SKU que termina em -parte2 de verdade continua sendo ele (uma busca só)');

      // (Codex #688) a busca do codigo inteiro FALHOU (500 na GOOD, ok:false nas instancias): nao prova que nao existe — o SKU
      // `KIT-parte2` de verdade NAO vira o `KIT`
      for (const f of [{ status: 500, corpo: { ok: false, erro: 'Bling 500' } }, { status: 200, corpo: { ok: false, erro: 'falha no Bling' } }]) {
        falha = Object.assign({ cod: 'KIT-PARTE2' }, f);
        await abrir('48100000014');
        r = await bipar('KIT-parte2');
        ok(r.correto && r.correto.sku === 'KIT-parte2' && r.correto.idBling === null && pedidos.length === 1, '⚠️ Codex #688: a busca do código inteiro falhou (' + f.status + '): não troca pelo KIT — ' + JSON.stringify(r.correto));
      }
      // a busca do SKU de antes do -parteN falhou: fica o codigo bipado, com o aviso de buscar de novo
      falha = { cod: 'GH1T', status: 500, corpo: { ok: false, erro: 'Bling 500' } };
      await abrir('48100000015');
      r = await bipar('GH1T-parte2');
      ok(r.correto && r.correto.sku === 'GH1T-parte2' && r.correto.idBling === null && /Não consegui consultar o produto GH1T/.test(r.info), '  a busca do SKU de antes do -parteN falhou: avisa pra buscar de novo (não inventa)');
      falha = null;
      // o Bling devolve um PARECIDO pro SKU de antes do -parteN: nao e ele
      await abrir('48100000016');
      r = await bipar('PARECIDO-parte2');
      ok(r.correto && r.correto.sku === 'PARECIDO-parte2' && r.correto.idBling === null, '  o produto devolvido com OUTRO código (parecido) não vale');

      // 5. o que nao existe de jeito nenhum: como sempre
      await abrir('48100000005');
      r = await bipar('NADA-parte2');
      ok(r.correto && r.correto.idBling === null && r.correto.sku === 'NADA-parte2' && /não encontrado/.test(r.info), '  o SKU de antes do -parteN também não existe: "não encontrado", como sempre');

      // 6. a caixa do MESMO produto da NF: pergunta antes
      skuDaNota = 'GH1T';
      await abrir('48100000006');
      aceitar = false;
      r = await bipar('GH1T-parte2', false);
      ok(dialogos.length === 1 && /caixa 2 do MESMO produto da NF/.test(dialogos[0]) && !r.ligado && !r.correto, '⚠️ a caixa do MESMO produto da NF: pergunta (com a caixa já resolvida), e recusando não escolhe nada (' + (dialogos[0] || '').slice(0, 60) + ')');
      const botaoBusca = await page.$eval('#modalDivergente button[onclick="buscarProdutoDivergente()"]', (b) => ({ desligado: b.disabled, texto: b.innerText }));
      ok(!botaoBusca.desligado && /Buscar produto/.test(botaoBusca.texto), '  e o botão de buscar volta ligado depois da recusa');
      aceitar = true;
      r = await bipar('GH1T-parte2');
      ok(dialogos.length === 1 && r.correto && r.correto.sku === 'GH1T', '  confirmando, segue (o GH1T)');
      // (Codex #688) a nota tem o KIT e voltou o SKU `KIT-parte2` DE VERDADE (outro produto): sem pergunta nenhuma, e ele
      skuDaNota = 'KIT';
      await abrir('48100000007');
      aceitar = false;
      r = await bipar('KIT-parte2');
      ok(dialogos.length === 0 && r.correto && r.correto.sku === 'KIT-parte2' && r.correto.idBling === 13, '⚠️ Codex #688: nota do KIT, voltou o SKU KIT-parte2 de verdade — sem pergunta, é o outro produto');
      aceitar = true;
      skuDaNota = 'KC6';

      ok(errosJs.length === 0, '  sem erro de JavaScript na página' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    s.matar();
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
