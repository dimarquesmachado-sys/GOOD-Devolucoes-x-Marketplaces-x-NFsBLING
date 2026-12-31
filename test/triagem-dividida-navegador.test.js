'use strict';
// 13/12 (Norte do Codex · passo 06) — A TELA: peças boas e com defeito na MESMA triagem, com o Chromium de verdade e o
// server.js (3 empresas; o modal do Problema e o public/js/triagem.js sao um so).
//
//   - o estoquista bipou as 3 que voltaram (no ✅) e abriu o ⚠️: o modal pergunta, por produto, "Das 3 que voltaram,
//     quantas estao BOAS?" — nada vem marcado (0); o "Qtd c/ defeito" vira a conta (3, e 1 depois de dizer 2 boas);
//   - com boas: UMA chamada, /api/triagem/dividida, com a lista (boas por item), a chave do grupo e o defeito;
//   - a conexao caiu: o reenvio vai com a MESMA chave (o servidor devolve o que ja gravou);
//   - 0 boas: o Problema de sempre (/api/triagem/problema), sem chave; todas boas: recusa ANTES da camera;
//   - dois produtos (A: 2 boas, B: 1 com defeito): cada um com a sua resposta;
//   - (17/12, A302) dois produtos com defeito: uma etiqueta por produto, uma depois da outra;
//   - o servidor diz que a divisao nao esta ligada (sem a coluna): avisa, sem os campos; e se a resposta do envio disser
//     isso, volta pro Problema de sempre;
//   - a bipagem de OUTRO pacote nao vale: aprovou o pacote A e foi direto no ⚠️ do B — nada de "boas" do A (e o
//     Problema do B nao grava a lista nem o SKU do A, como gravava);
//   - sem bipagem deste pacote e venda com mais de uma peca: uma linha diz como separar.
// O passo das FOTOS (camera) fica de fora: o teste entra onde a camera entrega (enviarProblema).
// Roda com: node test/triagem-dividida-navegador.test.js   (CAPTURA_DIVIDIDA=<pasta> salva o modal em 320/360/412 px)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const EAN_A = '7891234567895', EAN_B = '7890000000017';
const CAPTURA = process.env.CAPTURA_DIVIDIDA || '';
const FOTOS = (tag) => Array.from({ length: 6 }, (_, i) => 'https://exemplo.invalid/' + tag + '-' + (i + 1) + '.jpg');

const venda = (codigo, itens) => ({
  ok: true, encontrado: true, codigo,
  order: { id: '20000' + codigo, date_created: '2026-12-10T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 150 }],
    order_items: itens.map((it) => ({ item: { id: 'MLB' + it.sku, title: it.titulo, seller_sku: it.sku }, quantity: it.quantidade, unit_price: it.valor })) },
  shipment: { id: codigo, shipping_items: itens.map((it) => ({ id: 'MLB' + it.sku, description: it.titulo, quantity: it.quantidade })) },
  nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens },
  claim: null, avisos: [], tentativas: [],
});
const VENDAS = {
  '48300000001': [{ titulo: 'Abajur Esfera Vidro Fosco Base Madeira', sku: 'ABJ-ESF-01', ean: EAN_A, quantidade: 3, valor: 50 }],
  '48300000002': [{ titulo: 'Luminaria Pendente Aramada', sku: 'LUM-PEN-07', ean: EAN_B, quantidade: 3, valor: 80 }],
  '48300000003': [{ titulo: 'Abajur Esfera Vidro Fosco Base Madeira', sku: 'ABJ-ESF-01', ean: EAN_A, quantidade: 2, valor: 50 },
                  { titulo: 'Luminaria Pendente Aramada', sku: 'LUM-PEN-07', ean: EAN_B, quantidade: 1, valor: 80 }],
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
      const ctx = await navegador.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAPTURA ? 2 : 1 });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/devolucao/identificar/**', (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '').replace(/\D/g, '');
        return json(route, 200, venda(codigo, VENDAS[codigo] || VENDAS['48300000001']));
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
      await page.route('**/api/defeitos/**', (route) => json(route, 200, { ok: true, unidades: [], itens: [] }));
      // o servidor de teste nao tem banco: o "ligado?" e as gravacoes respondem o que o teste mandar, e guardam o que chegou
      const cfg = { disponivel: true, dividida: [], problema: [] };
      const enviados = { dividida: [], problema: [] };
      await page.route('**/api/triagem/dividida/disponivel', (route) => json(route, 200, cfg.disponivel ? { ok: true, disponivel: true } : { ok: true, disponivel: false, motivo: 'falta a coluna grupo_triagem' }));
      for (const k of ['dividida', 'problema']) {
        await page.route('**/api/triagem/' + k, (route) => {
          enviados[k].push(JSON.parse(route.request().postData() || '{}'));
          const r = cfg[k].shift();
          if (r === 'cair') return route.abort('connectionreset');
          return json(route, r ? r.status : 200, r ? r.corpo : { ok: true, id: 1, registro: { id: 1 } });
        });
      }

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });

      const fecharTudo = () => page.evaluate(() => {
        document.querySelectorAll('.modal-bg.show').forEach((m) => m.classList.remove('show'));
        const n = document.getElementById('popupEtqNao'); if (n) n.click();
      });
      const buscar = async (codigo) => {
        await fecharTudo();
        await page.fill('#codigo', codigo); await page.press('#codigo', 'Enter');
        await page.waitForFunction((c) => window.ultimaBusca && String((window.ultimaBusca.shipment || {}).id) === c || (typeof ultimaBusca !== 'undefined' && ultimaBusca && String((ultimaBusca.shipment || {}).id) === c), codigo, { timeout: 8000 });
        await page.waitForSelector('.triagem-btn-aprovar', { state: 'visible', timeout: 8000 });
      };
      const bipar = async (eans) => {
        await page.click('.triagem-btn-aprovar');
        await page.waitForFunction(() => document.getElementById('modalAprovar').classList.contains('show'), null, { timeout: 8000 }); await page.waitForFunction(() => typeof bipagemEstado === 'undefined' || !bipagemEstado.volumesCarregando, null, { timeout: 8000 });
        await page.waitForSelector('#bipagemInput', { state: 'visible', timeout: 8000 });
        for (const ean of eans) { await page.fill('#bipagemInput', ean); await page.press('#bipagemInput', 'Enter'); await page.waitForTimeout(120); }
        await page.evaluate(() => fecharModal('modalAprovar'));   // viu o defeito: fecha o ✅ e vai no ⚠️
      };
      const abrirProblema = async () => {
        await page.click('.triagem-btn-problema');
        await page.waitForFunction(() => document.getElementById('modalProblema').classList.contains('show'), null, { timeout: 8000 });
        await page.waitForTimeout(300);   // a pergunta ao servidor ("a divisao esta ligada?")
      };
      const estado = () => page.evaluate(() => ({
        bloco: (document.getElementById('problemaDivisao') || {}).innerText || '',
        visivel: (document.getElementById('problemaDivisao') || { style: {} }).style.display !== 'none',
        campos: document.querySelectorAll('#problemaDivisao .div-boas').length,
        qtd: document.getElementById('problemaQtd').value, qtdSoLeitura: document.getElementById('problemaQtd').readOnly,
        chave: window._divisao && window._divisao.chave,
      }));
      const enviar = (fotosTag) => page.evaluate((fotos) => {
        window.fotosUploadadas = fotos.map((url) => ({ url }));
        document.getElementById('problemaDescricao').value = 'globo trincado';
        document.getElementById('problemaLocal').value = 'DEF-B2';
        return enviarProblema();
      }, FOTOS(fotosTag));
      const boas = (i, n) => page.fill('#divBoas' + i, String(n));

      // ── 1. a bipagem de OUTRO pacote nao vale ──
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await buscar('48300000002');           // outro pacote, sem bipar
      await abrirProblema();
      let st = await estado();
      ok(st.campos === 0 && /Bipe as peças em ✅ INCLUIR ESTOQUE antes/.test(st.bloco),
        '⚠️ bipou o pacote A e foi direto no ⚠️ do B: nada de "boas" do A — so a dica de como separar (venda do B tem 3) (' + st.bloco.replace(/\s+/g, ' ').slice(0, 120) + ')');
      await enviar('b');
      let pb = enviados.problema[enviados.problema.length - 1] || {};
      ok(enviados.dividida.length === 0 && pb.itens_devolvidos === null && pb.produto_sku === 'LUM-PEN-07',
        '⚠️ e o Problema do B NAO grava a lista nem o SKU do A (lista: ' + JSON.stringify(pb.itens_devolvidos) + ', sku: ' + pb.produto_sku + ')');

      // ── 2. 3 voltaram (bipadas), 2 boas ──
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await abrirProblema();
      st = await estado();
      ok(st.visivel && st.campos === 1 && /Das 3 que voltaram, quantas estão BOAS\?/.test(st.bloco) && st.qtd === '3' && st.qtdSoLeitura,
        '⚠️ bipou as 3 e abriu o ⚠️: pergunta "Das 3 que voltaram, quantas estão BOAS?" — 0 marcadas, "Qtd c/ defeito" = 3 (a conta, so leitura)');
      if (CAPTURA) {
        await boas(0, 2);
        for (const w of [320, 360, 412]) {
          await page.setViewportSize({ width: w, height: 760 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: CAPTURA + '/divisao-' + e.nome.toLowerCase() + '-' + w + '.png' });
        }
        await page.setViewportSize({ width: 412, height: 915 });
      }
      await boas(0, 2);
      st = await estado();
      ok(st.qtd === '1' && /2 boa\(s\) pro estoque/.test(st.bloco) && /1 com defeito/.test(st.bloco), '  disse 2 boas: "Qtd c/ defeito" vira 1, e o resumo diz pra onde vai cada uma');
      const chave1 = st.chave;
      cfg.dividida.push('cair');   // a conexao cai no 1o envio
      await enviar('par');
      await page.waitForTimeout(200);
      await enviar('par');           // o estoquista manda de novo
      const [d1, d2] = enviados.dividida.slice(-2);
      ok(enviados.dividida.length === 2 && d1 && d1.grupo_triagem === chave1 && /^[0-9a-f-]{36}$/.test(chave1 || '')
        && JSON.stringify(d1.itens_devolvidos.map((x) => [x.sku, x.qtd, x.boas])) === JSON.stringify([['ABJ-ESF-01', 3, 2]]) && d1.defeito_qtd === 1 && d1.fotos.length === 6 && d1.localizacao === 'DEF-B2',
        '⚠️ com boas: UMA chamada pro /api/triagem/dividida, com a lista (3 voltaram, 2 boas), a chave do grupo, o defeito (1), as fotos e o local');
      ok(d2 && d2.grupo_triagem === chave1, '⚠️ a conexao caiu e ele mandou de novo: a MESMA chave (o servidor devolve o que ja gravou, nao grava 2 vezes)');
      ok(enviados.problema.length === 1, '  e o /problema nao foi chamado');

      // ── 3. 0 boas: o Problema de sempre ──
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await abrirProblema();
      const nProb = enviados.problema.length, nDiv = enviados.dividida.length;
      // 31/12: sem resposta nao e zero — o envio para (o campo nao vem mais com 0 pronto)
      await enviar('zero');
      await page.waitForTimeout(150);
      ok(enviados.problema.length === nProb && enviados.dividida.length === nDiv, '⚠️ 31/12: sem responder quantas voltaram boas, NADA e enviado (era: ia tudo como defeito)');
      await boas(0, 0);
      await enviar('zero');
      pb = enviados.problema[enviados.problema.length - 1] || {};
      ok(enviados.problema.length === nProb + 1 && enviados.dividida.length === nDiv && !pb.grupo_triagem && pb.defeito_qtd === 3
        && JSON.stringify(pb.itens_devolvidos.map((x) => [x.sku, x.qtd])) === JSON.stringify([['ABJ-ESF-01', 3]]),
        '⚠️ 0 boas: vai pro /api/triagem/problema de sempre, sem chave de grupo, com as 3 com defeito');

      // ── 4. todas boas: recusa ANTES da camera — menos no "Consegui consertar" (segue como sempre) ──
      await page.evaluate(() => { window.__camera = 0; window.abrirCamera = () => { window.__camera++; }; });   // a camera de verdade fica de fora
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await abrirProblema();
      await boas(0, 3);
      await page.click('#btnProblemaAcao');
      await page.waitForTimeout(200);
      const toastTxt = await page.evaluate(() => (document.getElementById('toast') || document.querySelector('.toast') || {}).innerText || '');
      ok(await page.evaluate(() => window.__camera) === 0 && /INCLUIR ESTOQUE/.test(toastTxt), '  todas boas: nao abre a camera — "use ✅ INCLUIR ESTOQUE" (' + toastTxt.slice(0, 80) + ')');
      await page.evaluate(() => { const c = document.getElementById('chkConsertei'); c.checked = true; });
      await page.click('#btnProblemaAcao');
      await page.waitForTimeout(200);
      ok(await page.evaluate(() => window.__camera) === 1, '⚠️ todas boas mas "Consegui consertar" marcado: abre a camera, o conserto segue como sempre (Codex #671)');
      await page.evaluate(() => { const c = document.getElementById('chkConsertei'); c.checked = false; });

      // ── 5. dois produtos: A 2 boas, B 1 com defeito ──
      await buscar('48300000003');
      await bipar([EAN_A, EAN_A, EAN_B]);
      await abrirProblema();
      st = await estado();
      ok(st.campos === 2 && /Das 2 que voltaram/.test(st.bloco) && /Das 1 que voltaram/.test(st.bloco), '  dois produtos bipados: uma pergunta pra cada');
      // 31/12 (o dono: a lampada boa indo pro deposito de defeito junto com a luminaria quebrada) — nada vem respondido,
      // e responder um produto so nao basta: o envio diz de qual falta
      const camposDe = () => page.evaluate(() => [...document.querySelectorAll('#problemaDivisao .div-boas')].map((el) => el.value));
      ok(JSON.stringify(await camposDe()) === JSON.stringify(['', '']) && /Responda de cada produto/.test(st.bloco), '⚠️ 31/12: os campos abrem VAZIOS (sem o 0 pronto) e o quadro manda responder de cada produto');
      await boas(0, 2);
      const nAntes = enviados.dividida.length + enviados.problema.length;
      await enviar('falta');
      await page.waitForTimeout(150);
      const faltaTxt = await page.evaluate(() => ((document.getElementById('divResumo') || {}).textContent || '') + ' | ' + ((document.getElementById('toast') || document.querySelector('.toast') || {}).innerText || ''));
      ok(enviados.dividida.length + enviados.problema.length === nAntes && /Falta responder: LUM-PEN-07/.test(faltaTxt),
        '⚠️ 31/12: respondeu so o 1o produto: nada e enviado e a tela diz de qual falta (' + faltaTxt.replace(/\s+/g, ' ').slice(0, 110) + ')');
      if (CAPTURA) for (const w of [320, 360, 412]) { await page.setViewportSize({ width: w, height: 760 }); await page.waitForTimeout(150); await page.screenshot({ path: CAPTURA + '/divisao-falta-' + e.nome.toLowerCase() + '-' + w + '.png' }); }
      if (CAPTURA) await page.setViewportSize({ width: 412, height: 915 });
      // o atalho do celular: "Está boa" no produto de 1 peca escreve a resposta; "Com defeito" tambem
      await page.click('#problemaDivisao .div-atalho >> nth=3');
      ok(JSON.stringify(await camposDe()) === JSON.stringify(['2', '1']), '  o botao "✅ Está boa" do 2o produto responde por ele (1)');
      await page.click('#problemaDivisao .div-atalho >> nth=2');
      ok(JSON.stringify(await camposDe()) === JSON.stringify(['2', '0']), '  e o "⚠️ Com defeito" responde 0');
      await page.evaluate(() => { window.__etq = null; window.abrirPopupEtiquetaDefeito = (etq, depois) => { window.__etq = etq; if (depois) depois(); }; });
      await enviar('dois');
      const d3 = enviados.dividida[enviados.dividida.length - 1] || {};
      ok(JSON.stringify((d3.itens_devolvidos || []).map((x) => [x.sku, x.qtd, x.boas])) === JSON.stringify([['ABJ-ESF-01', 2, 2], ['LUM-PEN-07', 1, 0]]) && d3.defeito_qtd === 1,
        '⚠️ dois produtos: A 2 de 2 boas, B 0 de 1 — cada um com a sua resposta, defeito 1');
      const etq = await page.evaluate(() => window.__etq) || {};
      ok(etq.sku === 'LUM-PEN-07' && etq.ean === EAN_B && etq.qtd === 1, '⚠️ a etiqueta do defeito e a do B, com o EAN do B (nao o do 1o item da NF) — ' + JSON.stringify({ sku: etq.sku, ean: etq.ean, qtd: etq.qtd }));
      ok(!etq.ficha, '  um produto so com defeito: uma etiqueta, sem "produto 1 de N"');

      // ── 5b. (17/12, Codex A302; o dono: "Uma ficha por produto") A 1 boa de 2, B 0 de 1: DUAS etiquetas, uma por produto ──
      await buscar('48300000003');
      await bipar([EAN_A, EAN_A, EAN_B]);
      await abrirProblema();
      await boas(0, 1); await boas(1, 0);
      await page.evaluate(() => { window.__etqs = []; window.abrirPopupEtiquetaDefeito = (etq, depois) => { window.__etqs.push(etq); if (depois) depois(); }; });
      await enviar('dois com defeito');
      const etqs = (await page.evaluate(() => window.__etqs)) || [];
      const vEtq = JSON.stringify(etqs.map((x) => [x.sku, x.ean, x.qtd, x.ficha]));
      ok(vEtq === JSON.stringify([['ABJ-ESF-01', EAN_A, 1, '1 de 2'], ['LUM-PEN-07', EAN_B, 1, '2 de 2']]),
        '⚠️ dois produtos com defeito: DUAS etiquetas, uma depois da outra — cada uma com o SKU, o EAN e a quantidade DELA — ' + vEtq);

      // ── 6. a divisao nao esta ligada (sem a coluna no banco) ──
      cfg.disponivel = false;
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await abrirProblema();
      st = await estado();
      ok(st.campos === 0 && /ainda não está disponível/.test(st.bloco) && !st.qtdSoLeitura, '⚠️ divisao desligada: avisa, sem os campos, e o "Qtd c/ defeito" volta a ser digitado');
      cfg.disponivel = true;
      // ... e se o servidor so descobrir no envio
      await buscar('48300000001');
      await bipar([EAN_A, EAN_A, EAN_A]);
      await abrirProblema();
      await boas(0, 1);
      cfg.dividida.push({ status: 503, corpo: { ok: false, sem_coluna: true, erro: 'falta o SQL' } });
      const nP = enviados.problema.length;
      await enviar('semcol');
      st = await estado();
      ok(st.campos === 0 && /nada foi gravado/.test(st.bloco), '  o envio voltou "sem a coluna": avisa que nada foi gravado e tira os campos');
      await enviar('semcol');
      ok(enviados.problema.length === nP + 1, '  e o envio seguinte vai pelo Problema de sempre');

      ok(errosJs.length === 0, '  sem erro de JS' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
