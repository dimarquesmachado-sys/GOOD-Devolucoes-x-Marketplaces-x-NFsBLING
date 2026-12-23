'use strict';
// A313 (auditoria do Codex, 14/12/2026) — A TABELA E A PLANILHA DO RELATORIO MOSTRAM A DEVOLUCAO PRODUTO A PRODUTO.
// A pagina de verdade (public/admin/relatorios.html) no Chromium, com o server.js, nas 3 empresas. A resposta do
// relatorio e simulada no formato que o servidor manda (o servidor e coberto por test/relatorio-filtro-por-item.test.js);
// a biblioteca da planilha (CDN) e trocada por uma que guarda as linhas que a pagina mandou gravar.
//
// Antes: a linha com ALFA 1 + BETA 1 saia "ALFA · 2" na tabela e na planilha — o total no primeiro produto.
// Roda com: node test/relatorio-por-produto-navegador.test.js     (CAPTURA_REL=<pasta> salva as capturas de tela)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const CAPTURA = process.env.CAPTURA_REL || '';

const EMPRESAS = [
  { nome: 'GOOD', rota: '' },
  { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' },
];
const linha = (id, extra) => Object.assign({ id, created_at: '2026-12-1' + id + 'T15:00:00Z', tipo: 'aprovado', produto_sku: 'ALFA-001', produto_titulo: 'Luminaria de mesa articulada preta', produto_qtd: 1,
  produto_valor_unit: 10, funcionario: 'Fulano', marketplace: 'ml', nf_numero: '10' + id, buyer_nome: 'Cliente De Teste', order_id: '20000333' + id, tags: [], valor_devolvido: 10, valor_aproximado: false, itens_sem_preco: 0 }, extra);
const RESPOSTA = { ok: true,
  cards: { total: 3, registros: 4, totalAprovado: 1, totalProblema: 2, valorTotal: 62, percentualProblema: 67, totalSKUsUnicos: 4, totalUnidades: 6, valorAproximadoDevolucoes: 0, valorItensDesconhecidos: 1, estornosSemRetorno: { registros: 2, unidades: 3, valor: 80 } },
  rankingSKUs: [], rankingProblemas: [], porFuncionario: [], porMarketplace: [],
  devolucoes: [
    // dois produtos na mesma linha (o caso da auditoria)
    linha(1, { tipo: 'problema', produto_qtd: 2, valor_devolvido: 40, itens_relatorio: [{ sku: 'ALFA-001', titulo: 'Luminaria de mesa articulada preta', qtd: 1, valor_unit: 10 }, { sku: 'BETA-002', titulo: 'Cupula de vidro fosco 15 cm', qtd: 1, valor_unit: 30 }] }),
    // a dividida: duas linhas da MESMA devolucao
    linha(2, { grupo_triagem: 'grp-teste-0001', produto_sku: 'GAMA-003', valor_devolvido: 14, itens_relatorio: [{ sku: 'GAMA-003', titulo: 'Abajur', qtd: 2, valor_unit: 7 }], produto_qtd: 2 }),
    linha(3, { grupo_triagem: 'grp-teste-0001', tipo: 'problema', produto_sku: 'GAMA-003', valor_devolvido: 7, itens_relatorio: [{ sku: 'GAMA-003', titulo: 'Abajur', qtd: 1, valor_unit: 7 }] }),
    // um item sem preco: conta na quantidade, nao no valor
    linha(4, { produto_sku: 'DELTA-004', valor_devolvido: 1, itens_sem_preco: 1, produto_qtd: 2, itens_relatorio: [{ sku: 'DELTA-004', titulo: 'Fio', qtd: 1, valor_unit: 1 }, { sku: 'EPSILON-005', titulo: 'Bocal', qtd: 1, valor_unit: null }] }),
  ] };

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
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: CAPTURA ? 2 : 1 });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
      await page.route('https://cdn.sheetjs.com/**', (r) => r.abort());
      // a planilha de mentira: guarda o que a pagina mandou gravar
      await page.addInitScript(() => { window.__planilha = {}; window.XLSX = { utils: { json_to_sheet: (l) => ({ linhas: l }), book_new: () => ({ abas: {} }), book_append_sheet: (wb, ws, nome) => { wb.abas[nome] = ws.linhas; } }, writeFile: (wb) => { window.__planilha = wb.abas; } }; });
      let resposta = RESPOSTA;
      await page.route('**/api/admin/relatorios/devolucoes*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resposta) }));
      await page.route('**/api/admin/tags*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, tags: [] }) }));
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/admin/relatorios.html', { waitUntil: 'networkidle' });
      await page.waitForSelector('table.devolucoes tbody tr', { timeout: 10000 });

      const tabela = await page.evaluate(() => {
        const cab = Array.from(document.querySelectorAll('table.devolucoes thead th')).map((th) => th.textContent.trim());
        const col = (nome) => cab.indexOf(nome);
        const linhas = Array.from(document.querySelectorAll('table.devolucoes tbody tr')).map((tr) => { const td = tr.querySelectorAll('td'); return { sku: td[col('SKU')].innerText.replace(/\s+/g, ' ').trim(), produto: td[col('Produto')].innerText.replace(/\s+/g, ' ').trim(), qtde: td[col('Qtde')].innerText.trim() }; });
        return { linhas, titulo: document.getElementById('tabelaTitulo').textContent, pe: document.querySelector('table.devolucoes tfoot').innerText.replace(/\s+/g, ' ') };
      });
      const dois = tabela.linhas.find((l) => /ALFA-001/.test(l.sku)) || {};
      ok(/ALFA-001 ×1/.test(dois.sku) && /BETA-002 ×1/.test(dois.sku) && dois.qtde === '2', '⚠️ A313 ' + e.nome + ' tabela: a linha de dois produtos mostra os DOIS, cada um com a sua quantidade (mostrava "ALFA · 2"): "' + dois.sku + '" · ' + dois.qtde);
      ok(/Luminaria/.test(dois.produto) && /Cupula de vidro/.test(dois.produto), '⚠️ A313 ' + e.nome + ' tabela: e o nome dos dois produtos: "' + dois.produto + '"');
      const um = tabela.linhas.filter((l) => /^GAMA-003$/.test(l.sku));
      ok(um.length === 2 && um.map((l) => l.qtde).sort().join() === '1,2', '  linha de um produto so: o SKU sem o "×" (como era) — ' + JSON.stringify(um));
      ok(/Devoluções \(3\)/.test(tabela.titulo) && /4 linhas/.test(tabela.titulo), '  o titulo: 3 devolucoes · 4 linhas ("' + tabela.titulo + '")');
      ok(/\b7\b/.test(tabela.pe), '  o rodape soma as 7 unidades das linhas: "' + tabela.pe.slice(0, 80) + '"');
      if (CAPTURA) { await page.locator('#tabelaTitulo').scrollIntoViewIfNeeded(); await page.screenshot({ path: require('path').join(CAPTURA, 'a313-' + e.nome.toLowerCase() + '-notebook.png') }); }

      // (A317) o estorno sem retorno: indicador proprio, so quando ha algum
      const est = await page.evaluate(() => { const c = document.getElementById('cardEstornosCaixa'); return { visivel: !!c && !c.hidden && c.getBoundingClientRect().height > 0, texto: c ? c.innerText.replace(/\s+/g, ' ').trim() : '', dica: c ? c.title : '', total: document.getElementById('cardTotal').textContent }; });
      ok(est.visivel && /estornos sem retorno/i.test(est.texto) && /\b2\b/.test(est.texto) && /3 unidade/.test(est.dica) && est.total === '3', '⚠️ A317 ' + e.nome + ': o card "Estornos sem retorno" mostra 2 (e diz as 3 unidades) — fora das 3 devolucoes: "' + est.texto + '" · ' + est.dica);
      if (CAPTURA && e.nome === 'AMB') { await page.setViewportSize({ width: 360, height: 760 }); await page.evaluate(() => window.scrollTo(0, 0)); await page.locator('#cards').scrollIntoViewIfNeeded(); await page.screenshot({ path: require('path').join(CAPTURA, 'a317-celular-360.png') }); await page.setViewportSize({ width: 1280, height: 900 }); }

      // a planilha: uma linha por produto, com o codigo da devolucao
      await page.evaluate(() => exportarExcel());
      const abas = await page.evaluate(() => window.__planilha);
      const plan = (abas && abas['Devoluções']) || [];
      const skus = plan.map((l) => l.SKU + '×' + l.Qtde);
      ok(plan.length === 6 && ['ALFA-001×1', 'BETA-002×1', 'GAMA-003×2', 'GAMA-003×1', 'DELTA-004×1', 'EPSILON-005×1'].every((k) => skus.includes(k)), '⚠️ A313 ' + e.nome + ' planilha: UMA linha por produto que voltou (6), cada uma com a sua quantidade — o total ia no 1o SKU: ' + skus.join(', '));
      const beta = plan.find((l) => l.SKU === 'BETA-002') || {}, alfa = plan.find((l) => l.SKU === 'ALFA-001') || {};
      ok(beta['Valor unit.'] === 30 && beta['Valor total'] === 30 && alfa['Valor total'] === 10 && beta.Produto === 'Cupula de vidro fosco 15 cm', '⚠️ A313 ' + e.nome + ' planilha: o BETA com o preco e o nome DELE (R$ 30), o ALFA com R$ 10');
      ok(alfa['Devolução'] && alfa['Devolução'] === beta['Devolução'], '⚠️ A313 ' + e.nome + ' planilha: os dois produtos da mesma devolucao levam o mesmo codigo (' + alfa['Devolução'] + ')');
      const gama = plan.filter((l) => l.SKU === 'GAMA-003');
      ok(gama.length === 2 && gama[0]['Devolução'] === 'grp-teste-0001' && gama[1]['Devolução'] === 'grp-teste-0001', '⚠️ A313 ' + e.nome + ' planilha: as duas partes da dividida levam o codigo do grupo');
      const semPreco = plan.find((l) => l.SKU === 'EPSILON-005') || {};
      ok(semPreco['Valor unit.'] === '' && semPreco['Valor total'] === '', '⚠️ A313 ' + e.nome + ' planilha: item sem preco fica em branco (nunca o preco de outro produto, nunca zero)');
      const soma = plan.reduce((t, l) => t + (Number(l['Valor total']) || 0), 0);
      ok(Math.abs(soma - 62) < 0.005, '⚠️ A313 ' + e.nome + ' planilha: a soma do "Valor total" bate com o card (R$ 62): ' + soma);

      // celular: so a captura (a pagina ja rolava de lado no celular antes desta mudanca — a tabela nao tem caixa propria;
      // fica anotado fora deste PR). Aqui a celula de dois produtos quebra em duas linhas dentro da coluna dela.
      if (CAPTURA && e.nome === 'AMB') {
        for (const larg of [320, 360, 412]) {
          await page.setViewportSize({ width: larg, height: 760 });
          await page.locator('#tabelaTitulo').scrollIntoViewIfNeeded();
          await page.screenshot({ path: require('path').join(CAPTURA, 'a313-celular-' + larg + '.png') });
        }
      }
      // sem estorno no periodo (e a resposta antiga, sem o campo): o card nao aparece
      // (cada caso parte do card VISIVEL: a tela que quebrasse no meio deixaria o card de antes na tela)
      for (const [cards, qual] of [[Object.assign({}, RESPOSTA.cards, { estornosSemRetorno: undefined }), 'resposta sem o campo'], [Object.assign({}, RESPOSTA.cards, { estornosSemRetorno: { registros: 0, unidades: 0, valor: 0 } }), 'nenhum estorno']]) {
        resposta = RESPOSTA;
        await Promise.all([page.waitForResponse((r) => /relatorios\/devolucoes/.test(r.url())), page.evaluate(() => carregar())]);
        await page.waitForFunction(() => document.getElementById('cardEstornosCaixa').hidden === false, null, { timeout: 5000 });
        resposta = Object.assign({}, RESPOSTA, { cards });
        await Promise.all([page.waitForResponse((r) => /relatorios\/devolucoes/.test(r.url())), page.evaluate(() => carregar())]);
        await page.evaluate(() => new Promise((r) => setTimeout(r, 150)));
        ok(await page.evaluate(() => document.getElementById('cardEstornosCaixa').hidden === true), '⚠️ A317 ' + e.nome + ': ' + qual + ' — o card de estornos some');
      }
      ok(errosJs.length === 0, '  nenhum erro de JS na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    ok(false, 'o teste estourou: ' + ((err && err.stack) || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar();
  }
  console.log(falhas === 0 ? '\n✅ a tabela e a planilha mostram a devolucao produto a produto' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
