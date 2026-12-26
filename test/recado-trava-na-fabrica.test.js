'use strict';
// 26/12/2026 — O RECADO DO ADMIN CHEGA NO ESTOQUISTA E TRAVA A TRIAGEM, nas tres empresas (auditoria do Devolucoes pedida pelo dono).
// Provado antes do conserto, com o server.js de verdade: na AMB e na Girassol (1) o recado feito como "6158" nao aparecia na nota "006158",
// nem "br123-x" no rastreio "BR123X" (a busca era letra por letra; a GOOD normaliza), e (2) a trava so existia na TELA, com o que veio no
// bipe — o recado escrito com o pacote ja aberto na mesa era ignorado e a triagem gravava.
//   A) o numero (lib/identificador-recado);  B) as rotas de triagem das tres;  C) a tela, no Chromium: o recado que o bipe nao trouxe
//   aparece no topo quando o servidor recusa, os botoes travam, e depois do "OK, ciente" a mesma triagem grava.
const { normId, variantesId, recadosDosNumeros } = require('../lib/identificador-recado');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const { chromium } = require('playwright');

// ── A ──
{
  ok(normId(' br-123.x ') === 'BR123X' && normId('--') === null && normId(null) === null, '  normaliza: maiusculo, so letra e numero');
  ok(variantesId('006158').includes('6158') && variantesId('6158').includes('006158') && variantesId('0').length >= 1 && variantesId('').length === 0, '⚠️ a NF com e sem os zeros da frente');
  const L = [{ id: 1, identificador: '6158' }, { id: 2, identificador: 'br123-x' }, { id: 3, chave: '2000001' }, { id: 4, identificador: null }, null];
  const ids = (...n) => recadosDosNumeros(L, n).map((r) => r.id).join();
  ok(ids('006158') === '1' && ids('BR123X') === '2' && ids(2000001) === '3', '⚠️ casa escrito de outro jeito (NF, rastreio, pedido)');
  ok(ids('61580') === '' && ids('16158') === '' && ids(null, '', undefined) === '' && recadosDosNumeros(null, ['1']).length === 0, '⚠️ numero parecido nao casa; sem numero, nada');
}

const EMPRESAS = [
  { nome: 'GOOD', rota: '', suf: '', recado: (id, num, texto) => ({ id, chave: normId(num), texto, criado_por: 'Dono', criado_em: '2026-12-26T10:00:00Z', ciente_em: null, ativo: true }) },
  { nome: 'AMB', rota: '/amb', suf: '_amb', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', suf: '_girassol', prefixo: 'GIRASSOL_' },
];
const daFabrica = (id, num, texto) => ({ id, identificador: num, texto, criado_por: 'Dono', criado_em: '2026-12-26T10:00:00Z', ciente_em: null, resolvido: false });
const FOTOS = (n) => Array.from({ length: n }, (_, i) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/f' + i + '.jpg');
const EAN = '7891234567895';
const venda = (codigo) => ({ ok: true, encontrado: true, codigo, recados: [],
  order: { id: '20000' + codigo, date_created: '2026-11-20T08:17:00Z', buyer: { nickname: 'CLIENTE' }, payments: [{ transaction_amount: 20 }],
    order_items: [{ item: { id: 'MLB' + codigo, title: 'Venda ' + codigo, seller_sku: 'KC6' }, quantity: 1, unit_price: 10 }] },
  shipment: { id: codigo, shipping_items: [{ id: 'MLB' + codigo, description: 'Venda ' + codigo, quantity: 1 }] },
  nf: { numero: '009' + codigo.slice(-3), idBling: 123, itens: [{ titulo: 'Venda ' + codigo, sku: 'KC6', ean: EAN, quantidade: 1 }] }, claim: null, avisos: [], tentativas: [] });

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono',
    [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 });
  let nav = null;
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    nav = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const T = 'recados' + e.suf, D = 'devolucoes' + e.suf, novo = e.recado || daFabrica;
      const recados = () => pg.tabela(T), gravadas = () => pg.tabela(D).length;
      const l = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
      const cookie = [].concat(l.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
      const post = async (rota, corpo) => { const r = await s.pedir(e.rota + rota, { metodo: 'POST', cookie, corpo }); let j = {}; try { j = JSON.parse(r.corpo); } catch (x) { /* sem corpo */ } return { st: r.status, j }; };
      const base = { shipment_id: '48210000001', order_id: '2000048210000001', nf_numero: '006158', produto_sku: 'KC6', produto_titulo: 'P', produto_qtd: 1, itens_devolvidos: [{ sku: 'KC6', qtd: 1 }] };

      // ── B: cada rota de triagem ──
      recados().push(novo(501, '6158', 'nao reenviar: vidro trincado'));
      const ROTAS = [['aprovar', base], ['problema', { ...base, fotos: FOTOS(6), defeito: 'x', localizacao: 'A1' }], ['divergente', { ...base, fotos: FOTOS(3), produto_correto_sku: 'OUTRO' }],
        ['consertado', { ...base, fotos: FOTOS(6), operacao_id: 'op1', conserto: 'cola' }], ['dividida', { ...base, produto_qtd: 2, fotos: FOTOS(6), localizacao: 'A1', qtd_boas: 1, qtd_defeito: 1, defeito: 'x' }]];
      for (const [r, corpo] of ROTAS) {
        const n = gravadas(), a = await post('/api/triagem/' + r, corpo);
        ok(a.st === 409 && a.j.recado_pendente === true && (a.j.recados || []).length === 1 && a.j.recados[0].id === 501 && a.j.recados[0].texto === 'nao reenviar: vidro trincado' && gravadas() === n,
          '⚠️ ' + r + ': com recado sem ciencia (feito como "6158", a nota e "006158") nao grava, e a resposta traz o recado (' + a.st + ' ' + JSON.stringify(a.j).slice(0, 90) + ')');
      }
      { const n = gravadas(), a = await post('/api/triagem/aprovar', { ...base, shipment_id: '48210000002', order_id: '2', nf_numero: '006159' });
        ok(a.j.ok === true && gravadas() === n + 1, '⚠️ a devolucao vizinha (nota 006159) segue passando (' + a.st + ' ' + JSON.stringify(a.j).slice(0, 80) + ')'); }
      { recados().push(novo(504, '2000048210000001', 'o segundo')); const a = await post('/api/triagem/aprovar', base); await post('/api/recado/504/ciente', {});
        ok(a.st === 409 && (a.j.recados || []).map((r) => r.id).sort().join() === '501,504', '⚠️ dois recados (um na nota, outro no pedido): a recusa traz os dois (' + JSON.stringify((a.j.recados || []).map((r) => r.id)) + ')'); }
      { await post('/api/recado/501/ciente', {}); const n = gravadas(), a = await post('/api/triagem/aprovar', base);
        ok(!!recados()[0].ciente_em && a.j.ok === true && gravadas() === n + 1, '⚠️ depois do "OK, ciente" grava (' + a.st + ' ' + JSON.stringify(a.j).slice(0, 80) + ')'); }
      { recados().push(novo(502, '48210000003', 'x')); pg.ganchos.interceptar = (p) => (p.tabela === T ? { status: 500, corpo: { message: 'fora do ar' } } : null);
        const a = await post('/api/triagem/aprovar', { ...base, shipment_id: '48210000003', order_id: '3', nf_numero: '006160' }); pg.ganchos.interceptar = null;
        ok(a.j.ok === true, '  sem conseguir ler os recados o galpao nao para (a escolha da GOOD) (' + a.st + ')'); }

      // ── C: a tela ──
      const ctx = await nav.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
      const erros = []; page.on('pageerror', (x) => erros.push(String((x && x.message) || x)));
      const json = (rt, corpo, st) => rt.fulfill({ status: st || 200, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('https://cdn.jsdelivr.net/**', (rt) => rt.abort());
      await page.route('**/api/devolucao/identificar/**', (rt) => json(rt, venda(decodeURIComponent(new URL(rt.request().url()).pathname.split('/identificar/')[1] || '').replace(/\D/g, ''))));
      await page.route('**/api/espreita/retiro**', (rt) => json(rt, { ok: true, itens: [] }));
      await page.route('**/api/produto/imagem/**', (rt) => json(rt, { ok: false }, 404));
      await page.route('**/api/produto/volumes**', (rt) => json(rt, { ok: true, volumes: { KC6: 1 } }));
      await page.route('**/api/nf/buscar-links-bling/**', (rt) => json(rt, { ok: false }));
      await page.route('**/api/produto/ean-por-sku/**', (rt) => json(rt, { encontrado: true, produto: { id: 77, codigo: 'OUTRO-SKU', nome: 'Outro produto', gtin: '7890000000017' } }));
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'esto'); await page.fill('#loginPass', 's1');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.fill('#codigo', '48219999777'); await page.press('#codigo', 'Enter');
      await page.waitForSelector('.triagem-btn-divergente', { state: 'visible', timeout: 8000 });
      recados().push(novo(503, '9777', 'peca pra trocar com a de cima, me chama <img src=x onerror="window.__xss=1">'));   // o admin escreve com o pacote ja na mesa
      const enviar = async () => {
        await page.click('.triagem-btn-divergente');
        await page.waitForFunction(() => document.getElementById('modalDivergente').classList.contains('show'), null, { timeout: 8000 });
        await page.fill('#divergenteEAN', '7890000000017'); await page.press('#divergenteEAN', 'Enter');
        await page.waitForFunction(() => !document.getElementById('btnContinuarDivergente').disabled, null, { timeout: 8000 });
        await page.evaluate((f) => { fecharModal('modalDivergente'); window._fluxoDivergente = true; abrirConfirmacaoDivergente(f); }, FOTOS(3));
        const [resp] = await Promise.all([page.waitForResponse((r) => /\/api\/triagem\/divergente/.test(r.url())), page.click('#btnEncerrarDivergente')]);
        await page.waitForFunction(() => !document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
        return resp.status();
      };
      let n = gravadas(); const st = await enviar();
      const v = await page.evaluate(() => { const c = document.getElementById('recado-503'), r = c && c.getBoundingClientRect(); return { cartao: !!c, texto: c ? c.innerText : '', primeiro: c ? c.parentElement.firstElementChild === c : false,
        travada: /Triagem bloqueada/.test(document.getElementById('triagemConteudo').innerText), modais: document.querySelectorAll('.modal-bg.show').length, largura: r ? Math.round(r.right) : 0, xss: !!window.__xss }; });
      ok(st === 409 && gravadas() === n && v.cartao && /me chama/.test(v.texto) && v.primeiro && v.travada && v.modais === 0 && v.largura <= 412 && !v.xss,
        '⚠️ tela: o recado que o bipe nao trouxe aparece no topo, nada foi gravado e os botoes travaram (' + JSON.stringify({ st, ...v, texto: v.texto.length }) + ')');
      if (process.env.CAPTURA_RECADO) { await page.waitForTimeout(900); await page.screenshot({ path: process.env.CAPTURA_RECADO + '/recado-' + e.nome + '.png' }); }
      const ciente = (id) => Promise.all([page.waitForResponse((r) => r.url().includes('/api/recado/' + id + '/ciente')), page.click('#recado-' + id + ' button')]);
      await ciente(503); await page.waitForSelector('.triagem-btn-divergente', { state: 'visible', timeout: 8000 });
      if (process.env.CAPTURA_RECADO) { await page.locator('#continuarTriagem').scrollIntoViewIfNeeded(); await page.waitForTimeout(3500); await page.screenshot({ path: process.env.CAPTURA_RECADO + '/continuar-' + e.nome + '.png' }); }
      n = gravadas(); await page.click('#continuarTriagem');   // a triagem que ja estava pronta: sem bipar o produto nem fotografar de novo
      await page.waitForFunction(() => document.getElementById('modalConfirmacaoDivergente').classList.contains('show'), null, { timeout: 8000 });
      const [r2] = await Promise.all([page.waitForResponse((r) => /\/api\/triagem\/divergente/.test(r.url())), page.click('#btnEncerrarDivergente')]), mandou = JSON.parse(r2.request().postData());
      ok(r2.status() === 200 && gravadas() === n + 1 && mandou.fotos.length === 3 && mandou.produto_correto_sku === 'OUTRO-SKU' && erros.length === 0,
        '⚠️ tela: deu o "OK, ciente" e "Continuar de onde parou" grava a mesma triagem, com o produto e as 3 fotos (' + JSON.stringify({ st: r2.status(), gravou: gravadas() - n, fotos: mandou.fotos.length, erros }) + ')');

      // o PROBLEMA (a camera ja fechou o quadro): continua com as 6 fotos; e quem comeca do zero perde o botao
      const bipar = async (codigo) => { await page.waitForTimeout(3200); await page.fill('#codigo', codigo); await page.press('#codigo', 'Enter'); await page.waitForFunction((t) => document.getElementById('resultado').innerText.includes(t), 'Venda ' + codigo, { timeout: 8000 }); await page.waitForSelector('.triagem-btn-problema', { state: 'visible', timeout: 8000 }); };
      await bipar('48219999888'); recados().push(novo(505, '48219999888', 'segundo caso'));
      const problema = () => page.evaluate((f) => { abrirModalProblema(); document.getElementById('problemaDescricao').value = 'riscado'; document.getElementById('problemaLocal').value = 'A-01'; fecharModal('modalProblema'); window.fotosUploadadas = f.map((url) => ({ url })); return enviarProblema(); }, FOTOS(6));
      n = gravadas(); await problema(); await page.waitForSelector('#recado-505', { timeout: 8000 }); const parou = gravadas() === n; await ciente(505);
      await page.waitForSelector('#continuarTriagem', { state: 'visible', timeout: 8000 });
      const [r3] = await Promise.all([page.waitForResponse((r) => /\/api\/triagem\/(problema|dividida)/.test(r.url())), page.click('#continuarTriagem')]), m3 = JSON.parse(r3.request().postData());
      ok(parou && r3.status() === 200 && m3.fotos.length === 6 && m3.localizacao === 'A-01' && gravadas() === n + 1, '⚠️ tela: o problema também continua de onde parou, com as 6 fotos e o local (' + JSON.stringify({ parou, st: r3.status(), fotos: m3.fotos.length }) + ')');
      await page.reload({ waitUntil: 'load' }); await page.waitForSelector('#codigo', { state: 'visible', timeout: 8000 });

      // a resposta ATRASADA: a recusa da devolucao anterior chega com OUTRA na tela
      await bipar('48219999666'); recados().push(novo(506, '48219999666', 'recado da anterior'));
      let soltar; const espera = new Promise((r) => { soltar = r; });
      await page.route('**/api/triagem/divergente', async (rt) => { await espera; await rt.continue(); });
      const saiu = page.waitForResponse((r) => /\/api\/triagem\/divergente/.test(r.url()));
      await page.evaluate((f) => { divergenteEstado.produtoEsperado = { sku: 'KC6', titulo: 'P' }; divergenteEstado.produtoCorreto = { sku: 'OUTRO-SKU', titulo: 'O' }; divergenteEstado.qtd = 1; window._fotosDivergente = f; encerrarDivergente(); }, FOTOS(3));
      await page.waitForTimeout(300); await bipar('48219999555'); soltar(); await saiu; await page.waitForTimeout(400);
      const outra = await page.evaluate(() => ({ cartao: !!document.getElementById('recado-506'), travada: /Triagem bloqueada/.test(document.getElementById('triagemConteudo').innerText), botao: !!document.getElementById('continuarTriagem'), aviso: /ANTERIOR não foi gravada/.test(document.body.innerText) }));
      ok(!outra.cartao && !outra.travada && !outra.botao && outra.aviso, '⚠️ tela: a recusa atrasada da devolução anterior não mexe na que está na tela — só avisa que a anterior não foi gravada (' + JSON.stringify(outra) + ')');
      await page.unroute('**/api/triagem/divergente');

      // quem comeca do zero depois do OK perde o "continuar" (o que estava pronto foi trocado)
      recados().push(novo(507, '48219999555', 'terceiro')); await enviar(); await ciente(507); await page.waitForSelector('#continuarTriagem', { state: 'visible', timeout: 8000 });
      await page.click('.triagem-btn-divergente'); const sumiu = await page.evaluate(() => !document.getElementById('continuarTriagem') && triagemPausada() === null);
      ok(sumiu && erros.length === 0, '⚠️ tela: começou outra triagem do zero, o "Continuar de onde parou" sai (' + JSON.stringify({ sumiu, erros }) + ')');
      await ctx.close();
    }
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  if (nav) await nav.close(); s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
