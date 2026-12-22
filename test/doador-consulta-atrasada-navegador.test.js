'use strict';
// 22/12/2026 — auditoria do Codex de 12/2026, A293: "Uma consulta atrasada pode substituir o doador do pacote atual".
// Abrir o Problema no pacote A e logo depois no B: se a consulta dos defeitos de A (/api/defeitos/por-sku) terminasse
// por ultimo, ela reescrevia as opcoes de doador do B — e o "Consertei" mandava o doador de OUTRO produto.
//
// Na TELA, com o Chromium de verdade e o server.js (PostgREST falso atras), nas 3 empresas (o mesmo public/js/triagem.js):
//   1. a resposta de A, segurada ate depois da de B, NAO troca as opcoes, a lista nem a selecao do B — e o
//      "Consertei" do B envia o doador do B;
//   2. B sem defeito nenhum + A atrasada: o quadro do B segue fechado e sem opcao de doador;
//   3. a resposta que chega com o modal ja fechado nao mexe em nada; reabrindo o MESMO pacote, a consulta nova vale;
//   4. controle: sem atraso, as opcoes do pacote aparecem.
// Precisa do Chromium do Playwright. Roda com: node test/doador-consulta-atrasada-navegador.test.js
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const igual = (a, b, o) => ok(JSON.stringify(a) === JSON.stringify(b), o + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' — veio ' + JSON.stringify(a)));
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '' },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_' },
];
const payload = (codigo) => ({
  ok: true, encontrado: true, codigo,
  order: { id: codigo, date_created: '2026-11-10T10:00:00Z', buyer: { nickname: 'CLIENTE' + codigo }, payments: [{ transaction_amount: 10 }],
    order_items: [{ item: { id: 'MLB' + codigo, title: 'Produto ' + codigo, seller_sku: 'SKU-' + codigo }, quantity: 1, unit_price: 10 }] },
  shipment: { id: 'SHIP' + codigo, shipping_items: [{ id: 'MLB' + codigo, description: 'Produto ' + codigo, quantity: 1 }] },
  nf: { numero: '1' + codigo.replace(/\D/g, ''), itens: [{ titulo: 'Produto ' + codigo, sku: 'SKU-' + codigo, ean: '-', quantidade: 1 }] },
  claim: null, avisos: [], tentativas: [],
});
const DEFEITOS = {   // o que cada SKU tem em defeito
  'SKU-AAA1': [{ id: 'doador-de-A', local: 'DEF-A1', qtd: 1, origem: 'devolucao', defeito: 'tampa de A' }, { id: 'doador-de-A-2', local: 'DEF-A2', qtd: 1, origem: 'estoque', defeito: 'pe de A' }],
  'SKU-BBB2': [{ id: 'doador-de-B', local: 'DEF-B9', qtd: 1, origem: 'devolucao', defeito: 'vidro de B' }],
  'SKU-CCC3': [],
};

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  for (const e of EMPRESAS) for (const t of ['devolucoes', 'recados', 'sku_depara', 'defeito_pedidos', 'pecas_retiradas']) pg.tabela(t + e.sufixo);
  const env = {
    SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good',
    USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
  };
  for (const e of EMPRESAS.slice(1)) {
    env[e.prefixo + 'SUPABASE_URL'] = pg.url; env[e.prefixo + 'SUPABASE_KEY'] = 'k-' + e.nome.toLowerCase();
    env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono';
    env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789';
  }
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
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String(err && err.message || err)));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      await page.route('**/api/devolucao/identificar/**', async (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '');
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload(codigo)) });
      });
      // a consulta dos defeitos: a do SKU em `segurar` so responde quando soltam
      let segurar = null, soltar = null; const consultas = [];
      await page.route('**/api/defeitos/por-sku**', async (route) => {
        const sku = new URL(route.request().url()).searchParams.get('sku');
        consultas.push(sku);
        const responder = () => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, itens: DEFEITOS[sku] || [] }) }).catch(() => {});
        if (sku === segurar) { segurar = null; await new Promise((r) => { soltar = r; }); }
        await responder();
      });
      const enviados = [];
      await page.route('**/api/triagem/consertado', async (route) => {
        enviados.push(JSON.parse(route.request().postData() || '{}'));
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      });
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/me/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForFunction(() => typeof window.__ehAdmin === 'boolean', null, { timeout: 8000 });
      const bipar = async (codigo) => {
        await page.fill('#codigo', codigo); await page.press('#codigo', 'Enter');
        await page.waitForFunction((c) => new RegExp('Produto ' + c).test(document.getElementById('resultado').textContent), codigo, { timeout: 8000 });
        await page.evaluate(() => abrirModalProblema());
      };
      const fechar = () => page.evaluate(() => document.getElementById('modalProblema').classList.remove('show'));
      const estado = () => page.evaluate(() => ({
        opcoes: Array.from(document.getElementById('conDoador').options).map((o) => o.value), escolhido: document.getElementById('conDoador').value,
        lista: document.getElementById('jaTenhoLista').textContent.replace(/\s+/g, ' ').trim(), aberto: getComputedStyle(document.getElementById('jaTenhoDefeito')).display !== 'none',
        guardados: (window._defeitosMesmoSku || []).map((x) => x.id) }));
      const chegou = (n) => page.waitForFunction((k) => document.getElementById('conDoador').options.length === k, n, { timeout: 8000 });
      const pausa = () => page.waitForTimeout(250);

      // 4. controle: sem atraso, as opcoes do pacote aparecem
      await bipar('AAA1'); await chegou(2);
      let st = await estado();
      igual([st.opcoes, st.aberto, st.guardados], [['doador-de-A', 'doador-de-A-2'], true, ['doador-de-A', 'doador-de-A-2']], 'controle: sem atraso, o quadro abre com os doadores do pacote');
      await fechar();

      // 1. A atrasada chega DEPOIS da de B
      segurar = 'SKU-AAA1';
      await bipar('AAA1');
      await page.waitForFunction(() => true); ok(typeof soltar === 'function' || (await pausa(), typeof soltar === 'function'), '  a consulta de A ficou esperando');
      st = await estado();
      igual([st.opcoes, st.guardados], [[], []], '⚠️ abrir o Problema limpa o doador do pacote anterior (nao fica opcao velha no seletor)');
      await fechar();
      await bipar('BBB2'); await chegou(1);
      st = await estado();
      igual([st.opcoes, st.escolhido], [['doador-de-B'], 'doador-de-B'], '  o B abriu com o doador dele');
      soltar(); soltar = null; await pausa();
      st = await estado();
      igual([st.opcoes, st.escolhido, st.guardados, st.aberto], [['doador-de-B'], 'doador-de-B', ['doador-de-B'], true], '⚠️ a resposta atrasada de A NAO troca as opcoes nem a selecao do B');
      ok(/DEF-B9/.test(st.lista) && !/DEF-A1|DEF-A2/.test(st.lista), '⚠️ nem a lista do que ja existe em defeito (' + st.lista.slice(0, 60) + ')');
      // ... e o "Consertei" do B envia o doador do B
      await page.fill('#problemaDescricao', 'troquei o vidro'); await page.fill('#problemaLocal', 'DEF-B9');
      await page.check('#chkConsertei'); await page.fill('#conPeca', 'vidro');
      await page.check('#chkSemFotos');
      await page.click('#btnProblemaAcao');
      await page.waitForFunction(() => true); for (let i = 0; i < 20 && !enviados.length; i++) await pausa();
      igual(enviados.map((x) => [x.produto_sku, x.doador_id, x.peca]), [['SKU-BBB2', 'doador-de-B', 'vidro']], '⚠️ o "Consertei" do B envia o doador do B');
      await fechar();

      // 2. B sem defeito + A atrasada: o quadro do B segue fechado e sem doador
      segurar = 'SKU-AAA1';
      await bipar('AAA1'); await pausa(); await fechar();
      await bipar('CCC3'); await pausa();
      soltar(); soltar = null; await pausa();
      st = await estado();
      igual([st.opcoes, st.guardados, st.aberto, st.lista], [[], [], false, ''], '⚠️ pacote SEM defeito + resposta atrasada de A: o quadro segue fechado, sem opcao de doador');
      await fechar();

      // 3. a resposta que chega com o modal fechado nao mexe em nada; reabrir o MESMO pacote: a consulta nova vale
      segurar = 'SKU-AAA1';
      await bipar('AAA1'); await pausa(); await fechar();
      soltar(); soltar = null; await pausa();
      st = await estado();
      igual([st.opcoes, st.guardados, st.aberto], [[], [], false], '⚠️ a resposta que chega com o modal fechado nao mexe em nada');
      segurar = 'SKU-AAA1';
      await page.evaluate(() => abrirModalProblema()); await pausa();           // 1a abertura (fica esperando)
      const primeira = soltar; soltar = null;
      await fechar(); await page.evaluate(() => abrirModalProblema()); await chegou(2);   // 2a abertura do MESMO pacote: responde na hora
      await page.evaluate(() => { document.getElementById('conDoador').value = 'doador-de-A-2'; });   // (o estoquista escolhe o 2o doador)
      primeira(); await pausa();
      st = await estado();
      igual([st.opcoes, st.escolhido], [['doador-de-A', 'doador-de-A-2'], 'doador-de-A-2'], '⚠️ a consulta vencida do MESMO pacote nao desfaz a escolha do estoquista');
      ok(errosJs.length === 0, '  sem erro de JS' + (errosJs.length ? ': ' + errosJs.slice(0, 3).join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    ok(false, 'o teste estourou: ' + (err && err.stack || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar(); await pg.parar();
  }
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S)' : '\n=== tudo certo');
  process.exit(falhas ? 1 : 0);
})();
