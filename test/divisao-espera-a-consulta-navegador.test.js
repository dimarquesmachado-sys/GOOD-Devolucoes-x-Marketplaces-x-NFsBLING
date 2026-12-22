'use strict';
// 22/12/2026 — auditoria do Codex A305: "A DISPONIBILIDADE DA DIVISAO CHEGA DEPOIS DO ENVIO".
// Com 3 pecas bipadas, o modal do Problema pergunta ao servidor se da pra separar as boas; ate a resposta chegar a divisao
// fica inativa. Quem enviava nesse intervalo gravava o Problema comum com as 3 pecas e 1 de defeito — as 2 boas ficavam
// sem condicao nenhuma. A tela de verdade (Chromium + server.js, as 3 empresas; o public/js/triagem.js e um so):
//   · consulta ainda no ar → o envio ESPERA; chegou "da pra separar" → nao envia, mostra a pergunta das boas;
//   · consulta que falha (rede) ou nao volta a tempo → pergunta: OK = tudo como problema (o de sempre, escolhido) ·
//     Cancelar = tenta de novo (nova consulta);
//   · "nao esta ligada" (sem a coluna) e pacote de uma peca so: o Problema de sempre, sem pergunta.
// Marcador estavel: [ESPERA-A305]. Roda com: node test/divisao-espera-a-consulta-navegador.test.js
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
const EAN_A = '7891234567895';
const venda = (codigo, qtd) => {
  const itens = [{ titulo: 'Abajur Esfera Vidro Fosco Base Madeira', sku: 'ABJ-ESF-01', ean: EAN_A, quantidade: qtd, valor: 50 }];
  return { ok: true, encontrado: true, codigo,
    order: { id: '20000' + codigo, date_created: '2026-12-10T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 150 }],
      order_items: itens.map((it) => ({ item: { id: 'MLB' + it.sku, title: it.titulo, seller_sku: it.sku }, quantity: it.quantidade, unit_price: it.valor })) },
    shipment: { id: codigo, shipping_items: itens.map((it) => ({ id: 'MLB' + it.sku, description: it.titulo, quantity: it.quantidade })) },
    nf: { numero: '9' + codigo.slice(-4), idBling: 123, itens }, claim: null, avisos: [], tentativas: [] };
};
const QTD = { '48500000001': 3, '48500000009': 1 };

(async () => {
  const env = { USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, 'o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const ctx = await navegador.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      const dialogos = []; let responderDialogo = 'aceitar';
      page.on('dialog', (d) => { dialogos.push(d.message()); return responderDialogo === 'aceitar' ? d.accept() : d.dismiss(); });
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/devolucao/identificar/**', (route) => {
        const codigo = decodeURIComponent(new URL(route.request().url()).pathname.split('/api/devolucao/identificar/')[1] || '').replace(/\D/g, '');
        return json(route, 200, venda(codigo, QTD[codigo] || 3));
      });
      await page.route('**/api/espreita/retiro**', (route) => json(route, 200, { ok: true, itens: [] }));
      await page.route('**/api/triagem/status/**', (route) => json(route, 200, { ok: true, registros: [] }));
      await page.route('**/api/produto/imagem/**', (route) => json(route, 404, { ok: false }));
      await page.route('**/api/produto/volumes**', (route) => {
        const skus = String(new URL(route.request().url()).searchParams.get('skus') || '').split(',').filter(Boolean);
        return json(route, 200, { ok: true, volumes: Object.fromEntries(skus.map((k) => [k, 1])) });
      });
      await page.route('**/api/nf/buscar-links-bling/**', (route) => json(route, 200, { ok: false }));
      await page.route('**/api/defeitos/**', (route) => json(route, 200, { ok: true, itens: [] }));
      // a consulta "da pra separar?": 'segurar' (so responde quando o teste soltar) | 'sim' | 'coluna' | 'cair' | 'transitorio'
      const disp = { modo: 'sim', pedidos: 0, soltar: null };
      await page.route('**/api/triagem/dividida/disponivel', async (route) => {
        disp.pedidos++;
        if (disp.modo === 'cair') return route.abort('connectionreset');
        if (disp.modo === 'coluna') return json(route, 200, { ok: true, disponivel: false, motivo: 'falta a coluna grupo_triagem — rode o sql' });
        if (disp.modo === 'transitorio') return json(route, 200, { ok: true, disponivel: false, motivo: 'nao deu pra conferir agora: statement timeout' });
        if (disp.modo === 'segurar' || disp.modo === 'segurar-coluna') {
          const coluna = disp.modo === 'segurar-coluna';
          await new Promise((r) => { disp.soltar = r; });
          if (coluna) return json(route, 200, { ok: true, disponivel: false, motivo: 'falta a coluna grupo_triagem — rode o sql' });
        }
        return json(route, 200, { ok: true, disponivel: true });
      });
      const enviados = { dividida: [], problema: [] };
      for (const k of ['dividida', 'problema']) await page.route('**/api/triagem/' + k, (route) => { enviados[k].push(JSON.parse(route.request().postData() || '{}')); return json(route, 200, { ok: true, id: 1, registro: { id: 1 }, problema: { id: 1 }, problemas: [{ id: 1 }], aprovado: { id: 2 } }); });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      const fecharTudo = () => page.evaluate(() => { document.querySelectorAll('.modal-bg.show').forEach((m) => m.classList.remove('show')); const n = document.getElementById('popupEtqNao'); if (n) n.click(); });
      const prepararPacote = async (codigo, bipes) => {
        await fecharTudo();
        await page.fill('#codigo', codigo); await page.press('#codigo', 'Enter');
        await page.waitForFunction((c) => typeof ultimaBusca !== 'undefined' && ultimaBusca && String((ultimaBusca.shipment || {}).id) === c, codigo, { timeout: 8000 });
        await page.waitForSelector('.triagem-btn-aprovar', { state: 'visible', timeout: 8000 });
        await page.click('.triagem-btn-aprovar');
        await page.waitForFunction(() => document.getElementById('modalAprovar').classList.contains('show'), null, { timeout: 8000 });
        await page.waitForFunction(() => typeof bipagemEstado === 'undefined' || !bipagemEstado.volumesCarregando, null, { timeout: 8000 });
        await page.waitForSelector('#bipagemInput', { state: 'visible', timeout: 8000 });
        for (let i = 0; i < bipes; i++) { await page.fill('#bipagemInput', EAN_A); await page.press('#bipagemInput', 'Enter'); await page.waitForTimeout(120); }
        await page.evaluate(() => fecharModal('modalAprovar'));
        await page.click('.triagem-btn-problema');
        await page.waitForFunction(() => document.getElementById('modalProblema').classList.contains('show'), null, { timeout: 8000 });
      };
      // o envio (onde a camera entrega): devolve na hora uma marca; `terminou` diz quando o enviarProblema voltou
      const enviar = () => page.evaluate(() => {
        window.fotosUploadadas = Array.from({ length: 6 }, (_, i) => ({ url: 'https://exemplo.invalid/f' + i + '.jpg' }));
        document.getElementById('problemaDescricao').value = 'globo trincado';
        document.getElementById('problemaLocal').value = 'DEF-B2';
        window.__envioTerminou = false;
        enviarProblema().then(() => { window.__envioTerminou = true; }, () => { window.__envioTerminou = true; });
      });
      const terminou = () => page.waitForFunction(() => window.__envioTerminou === true, null, { timeout: 12000 });
      const campos = () => page.evaluate(() => document.querySelectorAll('#problemaDivisao .div-boas').length);
      const total = () => enviados.problema.length + enviados.dividida.length;

      // ── 1. o teste da ficha: 3 bipadas, a consulta ainda no ar, envia na hora ──
      disp.modo = 'segurar';
      await prepararPacote('48500000001', 3);
      await enviar();
      await page.waitForTimeout(700);
      ok(total() === 0 && (await page.evaluate(() => window.__envioTerminou)) === false, '[ESPERA-A305] ' + e.nome + ': com a consulta no ar o envio ESPERA — nada foi pro servidor (ia o Problema comum com as 3 pecas)');
      disp.soltar();
      await terminou();
      ok(total() === 0 && (await campos()) === 1, '[ESPERA-A305] ' + e.nome + ': a resposta chegou ("da pra separar"): NAO envia — a pergunta das boas aparece pra ele responder');
      await page.fill('#divBoas0', '2');
      await enviar(); await terminou();
      const d1 = enviados.dividida[enviados.dividida.length - 1] || {};
      ok(enviados.dividida.length === 1 && enviados.problema.length === 0 && d1.itens_devolvidos && d1.itens_devolvidos[0].boas === 2 && dialogos.length === 0, '[ESPERA-A305] ' + e.nome + ': disse 2 boas e enviou: vai a DIVIDIDA (2 boas, 1 com defeito), sem pergunta extra');

      // ── 2. a consulta cai (rede): a escolha e dele ──
      disp.modo = 'cair'; responderDialogo = 'recusar';
      await prepararPacote('48500000001', 3);
      await page.waitForFunction(() => window._divisao && window._divisao.consulta === 'falhou', null, { timeout: 8000 });
      const aviso = await page.evaluate(() => (document.getElementById('problemaDivisao') || {}).innerText || '');
      ok(/Não consegui conferir/.test(aviso) && /tentar de novo ou mandar tudo como problema/.test(aviso), '  o modal ja avisa que nao conseguiu conferir (e o que vai acontecer ao enviar)');
      if (process.env.CAPTURA_ESPERA) for (const w of [320, 360, 412]) { await page.setViewportSize({ width: w, height: 760 }); await page.waitForTimeout(150); await page.screenshot({ path: process.env.CAPTURA_ESPERA + '/espera-' + e.nome.toLowerCase() + '-' + w + '.png' }); }
      if (process.env.CAPTURA_ESPERA) await page.setViewportSize({ width: 412, height: 915 });
      const antes = total(), pedidosAntes = disp.pedidos;
      disp.modo = 'sim';
      await enviar(); await terminou();
      ok(dialogos.length === 1 && /separar as peças BOAS/.test(dialogos[0]) && /tentar de novo/.test(dialogos[0]) && total() === antes, '[ESPERA-A305] ' + e.nome + ': consulta falhou — pergunta antes de enviar; Cancelar = NAO envia');
      await page.waitForFunction(() => window._divisao && window._divisao.consulta === 'respondida' && window._divisao.ativa, null, { timeout: 8000 });
      ok(disp.pedidos === pedidosAntes + 1 && (await campos()) === 1, '[ESPERA-A305] ' + e.nome + ': e TENTA DE NOVO — nova consulta, e agora a pergunta das boas aparece');
      disp.modo = 'cair'; responderDialogo = 'aceitar';
      await prepararPacote('48500000001', 3);
      await page.waitForFunction(() => window._divisao && window._divisao.consulta === 'falhou', null, { timeout: 8000 });
      await enviar(); await terminou();
      const p2 = enviados.problema[enviados.problema.length - 1] || {};
      ok(dialogos.length === 2 && enviados.problema.length === 1 && !p2.grupo_triagem, '[ESPERA-A305] ' + e.nome + ': OK na pergunta = tudo como problema (o fluxo de sempre, ESCOLHIDO): vai pela rota comum');

      // ── 3. "nao deu pra conferir agora" do servidor tambem e falha (nao e "nao esta ligada") ──
      disp.modo = 'transitorio'; responderDialogo = 'recusar';
      await prepararPacote('48500000001', 3);
      await page.waitForFunction(() => window._divisao && window._divisao.consulta === 'falhou', null, { timeout: 8000 });
      const antes3 = total(); await enviar(); await terminou();
      ok(dialogos.length === 3 && total() === antes3, e.nome + ': o servidor respondeu "nao deu pra conferir agora": tambem pergunta, nao envia calado');

      // ── 4. a consulta nao volta a tempo ──
      disp.modo = 'segurar'; responderDialogo = 'aceitar';
      await prepararPacote('48500000001', 3);
      await page.evaluate(() => { DIVISAO_ESPERA_MS = 300; });
      const antes4 = enviados.problema.length;
      await enviar(); await terminou();
      ok(dialogos.length === 4 && enviados.problema.length === antes4 + 1, '[ESPERA-A305] ' + e.nome + ': a consulta nao voltou no prazo — pergunta; OK = envia tudo como problema');
      if (disp.soltar) disp.soltar();
      await page.evaluate(() => { DIVISAO_ESPERA_MS = 8000; });

      // ── 4b. cancelou o modal enquanto esperava: a acao nao retoma (nem camera, nem envio) ──
      disp.modo = 'segurar-coluna';
      await prepararPacote('48500000001', 3);
      const antes4b = total();
      await page.evaluate(() => {
        window.__camAbriu = 0; window.abrirCamera = () => { window.__camAbriu++; };
        window.__acaoTerminou = false;
        acaoProblema().then(() => { window.__acaoTerminou = true; }, () => { window.__acaoTerminou = true; });
      });
      await page.waitForTimeout(300);
      await page.evaluate(() => fecharModal('modalProblema'));
      disp.soltar();
      await page.waitForFunction(() => window.__acaoTerminou === true, null, { timeout: 12000 });
      ok((await page.evaluate(() => window.__camAbriu)) === 0 && total() === antes4b, '[ESPERA-A305] ' + e.nome + ': cancelou o modal enquanto esperava — a acao NAO retoma (camera nao abre, nada enviado)');

      // ── 5. o que nao muda ──
      disp.modo = 'coluna';
      await prepararPacote('48500000001', 3);
      await page.waitForFunction(() => window._divisao && window._divisao.consulta === 'respondida', null, { timeout: 8000 });
      const antes5 = enviados.problema.length; await enviar(); await terminou();
      ok(dialogos.length === 4 && enviados.problema.length === antes5 + 1, e.nome + ': "a divisao nao esta ligada" (sem a coluna): o Problema de sempre, sem pergunta');
      // a consulta no ar e a resposta que chega e "nao esta ligada": o envio que esperava SEGUE pelo Problema de sempre
      disp.modo = 'segurar-coluna';
      await prepararPacote('48500000001', 3);
      const antes5b = enviados.problema.length; await enviar(); await page.waitForTimeout(400);
      ok(enviados.problema.length === antes5b, '  (a consulta no ar: esperando)');
      disp.soltar(); await terminou();
      ok(dialogos.length === 4 && enviados.problema.length === antes5b + 1, e.nome + ': esperou e a resposta foi "nao esta ligada": segue o Problema de sempre, sem pergunta e sem travar');
      disp.modo = 'segurar'; const pedidos6 = disp.pedidos;
      await prepararPacote('48500000009', 1);
      const antes6 = enviados.problema.length; await enviar(); await terminou();
      ok(dialogos.length === 4 && enviados.problema.length === antes6 + 1 && disp.pedidos === pedidos6, e.nome + ': pacote de UMA peca: nao ha o que perguntar — envia direto, sem consulta');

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
