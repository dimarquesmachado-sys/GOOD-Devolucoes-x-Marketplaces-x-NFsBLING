'use strict';
// b823 (V-35) — FOTOS QUE FICARAM PENDENTES, com o Chromium de verdade e o server.js (3 empresas; a tela de triagem —
// public/js/triagem.js — e uma so).
//
// O caso (analise do Codex pedida pelo dono, 08/12): na AMB/Girassol o servidor grava a devolucao e DEPOIS liga as
// fotos. Simulando a falha dessa segunda parte, a resposta veio com `pendentes: ['problema_fotos']` e o aviso "Registro
// salvo, mas NAO gravou: fotos" — e a tela anunciou "+ 3 fotos", limpou a selecao e seguiu. As fotos (ja no Storage)
// ficavam soltas, e ninguem sabia.
//
// Aqui, nas 3 empresas:
//   1. DIVERGENTE com as fotos pendentes: a frase de sucesso NAO diz "+ 3 fotos"; aparece o aviso com o botao; o aviso
//      sobrevive a limpeza da tela; o botao manda as MESMAS 3 fotos pro registro criado (POST /api/triagem/:id/fotos);
//      se falhar, diz o porque e deixa tentar de novo; quando da certo, diz "Fotos anexadas" e some;
//   2. DIVERGENTE normal (fotos ligadas): "+ 3 fotos", sem aviso — como antes;
//   3. PARCIAL, PROBLEMA e CONSERTEI com as fotos pendentes: o mesmo aviso, com as fotos de cada fluxo;
//   4. a rota de verdade nas 3 empresas: 400 sem foto e pra foto que nao veio do upload deste servidor, 401 sem login
//      (o juntar sem repetir e o 404 estao no test/postgrest-real-triagem, com o banco de verdade).
// O passo das FOTOS (camera) fica de fora: o teste entra onde a camera entrega.
// Roda com: node test/fotos-pendentes-navegador.test.js     (CAPTURA_PENDENTES=<pasta> salva capturas em 320/360/412 px)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const EAN = '7891234567895';
const CAPTURA = process.env.CAPTURA_PENDENTES || '';
const FOTOS = (n, tag) => Array.from({ length: n }, (_, i) => 'https://exemplo.invalid/' + tag + '-' + (i + 1) + '.jpg');
const PENDENTE = (id) => ({ ok: true, registro: { id, produto_titulo: 'Outro produto de nome comprido pra ver a quebra de linha no celular' },
  pendentes: ['problema_fotos'], aviso: 'Registro salvo, mas NAO gravou: fotos — confira no painel.' });

const venda = (codigo) => ({
  ok: true, encontrado: true, codigo,
  order: { id: '20000' + codigo, date_created: '2026-11-20T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 20 }],
    order_items: [{ item: { id: 'MLB' + codigo, title: 'Venda ' + codigo, seller_sku: 'KC6' }, quantity: 2, unit_price: 10 }] },
  shipment: { id: codigo, shipping_items: [{ id: 'MLB' + codigo, description: 'Venda ' + codigo, quantity: 2 }] },
  nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens: [{ titulo: 'Venda ' + codigo, sku: 'KC6', ean: EAN, quantidade: 2 }] },
  claim: null, avisos: [], tentativas: [],
});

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
      await page.route('**/api/defeitos/**', (route) => json(route, 200, { ok: true, unidades: [], itens: [] }));
      await page.route('**/api/produto/ean-por-sku/**', (route) => json(route, 200, { encontrado: true, produto: { id: 77, codigo: 'OUTRO-SKU', nome: 'Outro produto', gtin: '7890000000017' } }));

      // as rotas que GRAVAM respondem o que o teste mandar; a de anexar guarda o que recebeu
      const resp = { divergente: null, aprovar: null, problema: null, consertado: null, anexar: [] };
      const anexos = [];
      for (const k of ['divergente', 'aprovar', 'problema', 'consertado']) {
        await page.route('**/api/triagem/' + k, (route) => json(route, 200, resp[k] || { ok: true, id: 1 }));
      }
      await page.route(/\/api\/triagem\/[^/]+\/fotos$/, (route) => {
        anexos.push({ url: route.request().url(), corpo: JSON.parse(route.request().postData() || '{}') });
        const r = resp.anexar.shift() || { status: 200, corpo: { ok: true, fotos: 3 } };
        return json(route, r.status, r.corpo);
      });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });

      const buscar = async (codigo) => {
        await page.fill('#codigo', codigo); await page.press('#codigo', 'Enter');
        await page.waitForFunction((t) => document.getElementById('resultado').innerText.includes(t), 'Venda ' + codigo, { timeout: 8000 });
        await page.waitForSelector('.triagem-btn-aprovar', { state: 'visible', timeout: 8000 });
      };
      const sucesso = () => page.$eval('#triagemSucesso', (el) => el.innerText).catch(() => '');
      const avisos = () => page.$$eval('.fotos-pendentes-item', (els) => els.map((el) => ({ id: el.getAttribute('data-registro'), texto: el.innerText.replace(/\s+/g, ' ').trim() })));
      const divergente = async (codigo) => {
        await buscar(codigo);
        await page.click('.triagem-btn-divergente');
        await page.waitForFunction(() => document.getElementById('modalDivergente').classList.contains('show'), null, { timeout: 8000 });
        await page.fill('#divergenteEAN', '7890000000017'); await page.press('#divergenteEAN', 'Enter');
        await page.waitForFunction(() => !document.getElementById('btnContinuarDivergente').disabled, null, { timeout: 8000 });
        await page.evaluate((fotos) => { fecharModal('modalDivergente'); window._fluxoDivergente = true; abrirConfirmacaoDivergente(fotos); }, FOTOS(3, 'div'));
        await page.waitForFunction(() => document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
        await page.click('#btnEncerrarDivergente');
        await page.waitForFunction(() => !document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
      };

      // ── 2. divergente normal: "+ 3 fotos", sem aviso (como antes) ──
      await divergente('48200000001');
      ok(/\+ 3 fotos/.test(await sucesso()) && (await avisos()).length === 0, '  divergente com as fotos ligadas: "+ 3 fotos" e nenhum aviso (' + (await sucesso()).replace(/\s+/g, ' ').slice(0, 120) + ')');
      await page.waitForTimeout(3100);

      // ── 1. divergente com as fotos pendentes ──
      resp.divergente = PENDENTE(77);
      await divergente('48200000002');
      const suc = await sucesso();
      ok(!/\+ 3 fotos/.test(suc) && /NÃO ficaram ligadas/.test(suc), '⚠️ fotos pendentes: a frase de sucesso NAO anuncia "+ 3 fotos" (' + suc.replace(/\s+/g, ' ').slice(0, 160) + ')');
      let av = await avisos();
      ok(av.length === 1 && av[0].id === '77' && /3 fotos NÃO ficaram ligadas/.test(av[0].texto) && /Anexar as fotos/.test(av[0].texto),
        '⚠️ aparece o aviso com o botao de anexar de novo (' + JSON.stringify(av) + ')');
      if (CAPTURA) {
        for (const w of [320, 360, 412]) {
          await page.setViewportSize({ width: w, height: 760 });
          await page.screenshot({ path: require('path').join(CAPTURA, 'pendentes-' + e.nome.toLowerCase() + '-' + w + '.png') });
        }
        await page.setViewportSize({ width: 412, height: 915 });
      }
      await page.waitForTimeout(3300);   // a tela se limpa 2,8 s depois de gravar o divergente
      const limpa = await page.evaluate(() => !document.getElementById('resultado').classList.contains('show'));
      av = await avisos();
      ok(limpa && av.length === 1, '⚠️ a tela se limpou e o aviso CONTINUA la (' + JSON.stringify({ limpa, avisos: av.length }) + ')');
      const espaco = await page.evaluate(() => ({ fundo: parseInt(getComputedStyle(document.body).paddingBottom, 10) || 0, aviso: document.getElementById('fotosPendentes').offsetHeight }));
      ok(espaco.fundo >= espaco.aviso, '  o fim da pagina ganha o espaco do aviso (os botoes da triagem seguinte nao ficam escondidos atras) (' + JSON.stringify(espaco) + ')');
      // a 1a tentativa falha: diz o porque e deixa tentar de novo
      resp.anexar.push({ status: 502, corpo: { ok: false, erro: 'banco fora do ar' } });
      await page.click('.fotos-pendentes-anexar');
      await page.waitForFunction(() => /banco fora do ar/.test((document.querySelector('.fotos-pendentes-msg') || {}).innerText || ''), null, { timeout: 8000 });
      const btn = await page.$eval('.fotos-pendentes-anexar', (el) => ({ texto: el.innerText, desligado: el.disabled }));
      ok(anexos.length === 1 && /\/api\/triagem\/77\/fotos$/.test(anexos[0].url) && JSON.stringify(anexos[0].corpo.fotos) === JSON.stringify(FOTOS(3, 'div')),
        '⚠️ o botao manda as MESMAS 3 fotos pro registro 77 (' + JSON.stringify(anexos[0] && { url: anexos[0].url.replace(/^.*\/api/, '/api'), fotos: (anexos[0].corpo.fotos || []).length }) + ')');
      ok(/Anexar as fotos/.test(btn.texto) && !btn.desligado, '  falhou: mostra o motivo e o botao volta a funcionar (' + JSON.stringify(btn) + ')');
      // a 2a da certo
      await page.click('.fotos-pendentes-anexar');
      await page.waitForFunction(() => /Fotos anexadas/.test((document.querySelector('.fotos-pendentes-item') || {}).innerText || ''), null, { timeout: 8000 });
      ok(anexos.length === 2, '⚠️ tentou de novo e deu certo: "Fotos anexadas à devolução"');
      await page.waitForFunction(() => document.querySelectorAll('.fotos-pendentes-item').length === 0, null, { timeout: 8000 });
      ok((await page.evaluate(() => document.body.style.paddingBottom)) === '', '  e o aviso some sozinho depois, devolvendo o espaco');
      resp.divergente = null;

      // ── 3. parcial, problema e consertei com as fotos pendentes ──
      resp.aprovar = PENDENTE(88);
      await buscar('48200000003');
      await page.click('.triagem-btn-aprovar');
      await page.waitForFunction(() => document.getElementById('modalAprovar').classList.contains('show'), null, { timeout: 8000 }); await page.waitForFunction(() => typeof bipagemEstado === 'undefined' || !bipagemEstado.volumesCarregando, null, { timeout: 8000 });
      await page.fill('#bipagemInput', EAN); await page.press('#bipagemInput', 'Enter');
      await page.evaluate((fotos) => { fecharModal('modalAprovar'); window._fluxoParcial = true; abrirConfirmacaoParcial(fotos); }, FOTOS(6, 'parc'));
      await page.waitForFunction(() => document.getElementById('modalConfirmacaoParcial').classList.contains('show'), null, { timeout: 8000 });
      await page.click('#btnEncerrarParcial');
      await page.waitForFunction(() => !document.getElementById('modalConfirmacaoParcial').classList.contains('show'), null, { timeout: 8000 });
      av = await avisos();
      ok(av.length === 1 && av[0].id === '88' && /6 fotos NÃO/.test(av[0].texto), '⚠️ PARCIAL com as fotos pendentes: o aviso aparece (' + JSON.stringify(av) + ')');
      await page.click('.fotos-pendentes-anexar');
      await page.waitForFunction(() => /Fotos anexadas/.test((document.querySelector('.fotos-pendentes-item') || {}).innerText || ''), null, { timeout: 8000 });
      ok(JSON.stringify(anexos[anexos.length - 1].corpo.fotos) === JSON.stringify(FOTOS(6, 'parc')), '  e anexa as 6 fotos da parcial');
      resp.aprovar = null;
      await page.waitForFunction(() => document.querySelectorAll('.fotos-pendentes-item').length === 0, null, { timeout: 8000 });

      const problema = async (codigo, consertei) => {
        await buscar(codigo);
        await page.evaluate((args) => {
          window.fotosUploadadas = args.fotos.map((url) => ({ url }));
          document.getElementById('problemaDescricao').value = 'tampa amassada';
          if (document.getElementById('problemaLocal')) document.getElementById('problemaLocal').value = 'DEF-A3';
          const chk = document.getElementById('chkConsertei'); if (chk) chk.checked = !!args.consertei;
          if (args.consertei && document.getElementById('conPeca')) document.getElementById('conPeca').value = 'soquete';
          return enviarProblema();
        }, { fotos: FOTOS(6, consertei ? 'cons' : 'prob'), consertei });
      };
      resp.problema = PENDENTE(91);
      await problema('48200000004', false);
      await page.waitForFunction(() => document.querySelectorAll('.fotos-pendentes-item').length === 1, null, { timeout: 8000 }).catch(() => {});
      av = await avisos();
      ok(av.length === 1 && av[0].id === '91' && /6 fotos NÃO/.test(av[0].texto), '⚠️ PROBLEMA com as fotos pendentes: o aviso aparece (' + JSON.stringify(av) + ')');
      // no problema abre a janela da etiqueta do defeito por cima de tudo; o aviso fica embaixo dela e aparece ao fechar
      const temEtiqueta = await page.$('#popupEtqNao');
      if (temEtiqueta) await page.click('#popupEtqNao');
      ok((await avisos()).length === 1, '  fechou a janela da etiqueta: o aviso continua la (' + (temEtiqueta ? 'tinha etiqueta' : 'sem etiqueta') + ')');
      await page.click('.fotos-pendentes-fechar');
      ok((await avisos()).length === 0, '  o "Fechar" tira o aviso');
      await page.evaluate(() => { document.querySelectorAll('.modal.show').forEach((m) => m.classList.remove('show')); });
      resp.problema = null;

      resp.consertado = PENDENTE(92);
      await problema('48200000005', true);
      await page.waitForFunction(() => document.querySelectorAll('.fotos-pendentes-item').length === 1, null, { timeout: 8000 }).catch(() => {});
      av = await avisos();
      ok(av.length === 1 && av[0].id === '92', '⚠️ CONSERTEI com as fotos pendentes: o aviso aparece (' + JSON.stringify(av) + ')');
      await page.click('.fotos-pendentes-anexar');
      await page.waitForFunction(() => /Fotos anexadas/.test((document.querySelector('.fotos-pendentes-item') || {}).innerText || ''), null, { timeout: 8000 });
      ok(JSON.stringify(anexos[anexos.length - 1].corpo.fotos) === JSON.stringify(FOTOS(6, 'cons')), '  e anexa as 6 fotos do conserto');
      resp.consertado = null;

      ok(errosJs.length === 0, '  nenhum erro de JavaScript na pagina' + (errosJs.length ? ' — ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }

    // ── 4. a rota de verdade, nas 3 empresas: sem foto, foto de fora e sem login ──
    for (const e of EMPRESAS) {
      const login = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
      const ck = ((login.headers['set-cookie'] || []).find((x) => /^sessao(_amb|_girassol)?=/.test(x)) || '').split(';')[0];
      const semFoto = await s.pedir(e.rota + '/api/triagem/5/fotos', { metodo: 'POST', cookie: ck, corpo: { fotos: [] } });
      ok(semFoto.status === 400, '  ' + e.nome + ': sem foto → 400 (' + semFoto.status + ')');
      const fotoDeFora = await s.pedir(e.rota + '/api/triagem/5/fotos', { metodo: 'POST', cookie: ck, corpo: { fotos: ['https://site-de-fora.example/x.jpg'] } });
      ok(fotoDeFora.status === 400 && /referencia de foto invalida/.test(fotoDeFora.corpo), '  ' + e.nome + ': foto que nao veio do upload deste servidor → 400 (' + fotoDeFora.status + ')');
      const semLogin = await s.pedir(e.rota + '/api/triagem/5/fotos', { metodo: 'POST', corpo: { fotos: [] } });
      ok(semLogin.status === 401 || semLogin.status === 403, '  ' + e.nome + ': sem login → ' + semLogin.status);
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
