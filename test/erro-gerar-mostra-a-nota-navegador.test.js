'use strict';
// A JANELA "ERRO AO GERAR" MOSTRA O QUE A BUSCA ACHOU — O PORQUE E O NUMERO DA NOTA (b814, V-29).
// Painel de verdade no Chromium, com o server.js, nas 3 empresas. Este teste nao le o fonte do painel: abre a pagina.
//
// Dono, 01/12 (GOOD): clicou "Gerar NF" num card e o Bling recusou — "Esta NF ja possui devolucao efetuada no Bling".
// O painel entao procura a nota pra ligar ao card (rota vincular-devolucao-existente); a busca nao ligou, e a janela de
// erro escondeu o que ela respondeu: "nem mostra o numero da NF". A nota existia, PENDENTE no Bling.
//
// Aqui a extensao do Bling e simulada (a que recusa com "ja possui devolucao") e a resposta da busca tambem, no formato
// que a rota manda. A janela tem que mostrar:
//   1. o porque que a busca deu, e cada nota DESTA cliente que ela olhou: numero, data, link pro Bling e por que nao ligou
//      (sem XML no Bling = "valide/transmita e gere de novo"; XML de outra venda = "e de outra venda");
//   2. o servidor fora do ar: diz que nao conseguiu consultar (antes: silencio);
//   3. nome de cliente vira texto, nunca HTML;
//   4. o que ja funcionava continua: a busca que liga mostra "Devolucao vinculada"; erro que nao e "ja possui" nao ganha
//      o bloco da busca; o botao "Ja emiti no Bling" segue la.
// Roda com: node test/erro-gerar-mostra-a-nota-navegador.test.js     (CAPTURA_ERRO_GERAR=<pasta> salva as capturas)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [
  { nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html' },
  { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_' },
];
const CAPTURA = process.env.CAPTURA_ERRO_GERAR || '';
const CARD = {
  id: 701, tipo: 'aprovado', status: 'aprovado', criado_em: '2026-11-26T20:35:00Z', usuario: 'Fulano', bipagem_ok: true,
  produto_titulo: 'Luminaria de teste', produto_sku: 'LUM-TESTE', produto_qtd: 1, produto_valor_unit: 39.9,
  marketplace: 'shopee', order_id: '2610190TESTE01', nf_numero: '000701', nf_id_bling: '9701', nf_serie: '1',
  nf_chave: '35261132461988000182550010000007011000000017', buyer_nome: 'Cliente Teste da Silva', shipment_id: 'BR000000000001E', fotos: [],
};
const LISTA = { ok: true, aprovadas: [CARD], problemas: [], divergentes: [] };
const RECUSA = 'Esta NF ja possui devolucao efetuada no Bling. Nada foi criado (protecao anti-duplicata).';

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
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      const busca = { modo: 'resposta', status: 503, corpo: null, chamadas: 0 };
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      await page.route('**/api/admin/devolucoes', (route) => json(route, 200, LISTA));
      await page.route('**/api/depositos*', (route) => json(route, 200, { ok: true, depositos: [{ id: 'G1', descricao: 'Geral', padrao: true }, { id: 'D1', descricao: 'DEFEITOS' }] }));
      await page.route('**/api/admin/resolver-id-nf*', (route) => json(route, 200, { ok: true, empresa: e.rota.slice(1) || 'good', idBling: '9701', idLoja: null }));
      await page.route('**/api/admin/deposito-da-nf/*', (route) => json(route, 200, { ok: true, gravado: true }));   // 01/01/2027 (GW02): a escolha, antes da NF
      await page.route('**/api/admin/vincular-devolucao-existente/**', (route) => {
        busca.chamadas++;
        return busca.modo === 'cair' ? route.abort('connectionrefused') : json(route, busca.status, busca.corpo);
      });
      // entra como admin e abre o painel
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-701', { timeout: 10000 });
      // a extensao do Bling (simulada): instalada, e recusa gerar como o Bling recusou no caso do dono
      const extensao = (erro) => page.evaluate((msg) => {
        window.idsFiscaisOk = function () { return true; };
        window.verificarBridgeInstalada = async function () { return true; };
        window.chamarBlingViaBridge = async function () { throw new Error(msg); };
      }, erro);

      // gera pelo card e devolve o que a janela mostrou
      const gerar = async () => {
        await page.click('#card-701 button[onclick^="abrirModalGerarDevolucao("]');
        await page.waitForFunction(() => { const b = document.getElementById('btnGerarRascunho'); return !!b && !b.disabled; }, null, { timeout: 8000 });
        await page.click('#btnGerarRascunho');
        await page.waitForFunction(() => /Erro ao gerar|Devolução vinculada|Segunda devolução/.test((document.getElementById('modalGerarConteudo') || {}).innerText || ''), null, { timeout: 10000 });
        return page.evaluate(() => {
          const m = document.getElementById('modalGerarConteudo');
          return { texto: m.innerText.replace(/\s+/g, ' '), links: Array.from(m.querySelectorAll('a')).map((a) => a.getAttribute('href')),
            tagsItalico: m.querySelectorAll('i').length, temJaEmiti: !!Array.from(m.querySelectorAll('button')).find((b) => /Já emiti no Bling/.test(b.textContent)) };
        });
      };
      const fechar = () => page.evaluate(() => fecharModalGerarDevolucao());

      // 1) o caso do dono: a nota da cliente esta no Bling sem XML (pendente) — a janela diz qual e o que fazer
      await extensao(RECUSA);
      busca.status = 503;
      busca.corpo = { ok: false, erro: 'busca INCOMPLETA — 1 de 1 candidata(s) nao deu pra conferir; nada vinculado — tente de novo (continua de onde parou)', candidatas: 1,
        parecidas: [{ numero: '099001', id: '27000000001', contato: 'Cliente Teste da Silva', data: '2026-11-30', conferencia: 'sem_xml_no_bling' }] };
      let j = await gerar();
      ok(busca.chamadas === 1, '  a recusa "ja possui devolucao" fez o painel procurar a nota (1 chamada)');
      ok(/O que o app procurou: busca INCOMPLETA/.test(j.texto), '⚠️ V-29 a janela mostra o que a busca respondeu (antes: escondia): "' + j.texto.slice(0, 160) + '…"');
      ok(/nº 099001/.test(j.texto) && /30\/11\/2026/.test(j.texto) && /Cliente Teste da Silva/.test(j.texto), '⚠️ V-29 mostra o NUMERO da nota da cliente, com a data');
      ok(j.links.includes('https://www.bling.com.br/notas.entrada.php#edit/27000000001'), '⚠️ V-29 e o link pra abrir a nota no Bling (' + j.links.join(' | ') + ')');
      ok(/ainda não tem o XML dela/.test(j.texto) && /valide\/transmita no Bling e clique em 🧾 Gerar NF de novo/.test(j.texto), '⚠️ V-29 nota sem XML (pendente): diz pra validar no Bling e gerar de novo');
      ok(j.temJaEmiti, '  o botão "Já emiti no Bling — marcar como concluído" continua lá');
      if (CAPTURA) await page.screenshot({ path: require('path').join(CAPTURA, 'v29-' + e.nome.toLowerCase() + '-pendente.png') });
      await fechar();

      // 1b) a nota da cliente e de OUTRA venda (o XML nao cita esta) — e o nome vira texto, nunca HTML
      busca.status = 404;
      busca.corpo = { ok: false, erro: 'nenhuma NF de devolucao emitida desde 2026-11-25 referencia a NF de venda deste card (2 conferida(s)) — nada vinculado', candidatas: 2,
        parecidas: [{ numero: '099002', id: '27000000002', contato: '<i>Cliente</i> Teste', data: '2026-11-28', conferencia: 'xml_nao_cita_esta_venda' }] };
      j = await gerar();
      ok(/nº 099002/.test(j.texto) && /é de outra venda/.test(j.texto), '⚠️ V-29 nota de outra venda: diz que e de outra venda');
      ok(j.tagsItalico === 0 && /<i>Cliente<\/i> Teste/.test(j.texto), '  nome do cliente entra como TEXTO, nunca como HTML');
      await fechar();

      // 2) o servidor nao respondeu a busca: a janela diz (antes: silencio)
      busca.modo = 'cair';
      j = await gerar();
      ok(/não consegui consultar o servidor/.test(j.texto), '⚠️ V-29 busca sem resposta do servidor: a janela diz que nao conseguiu consultar');
      await fechar();
      busca.modo = 'resposta';

      // 4) o que ja funcionava: a busca que liga mostra "Devolucao vinculada" com o numero
      busca.status = 200; busca.corpo = { ok: true, nf_devolucao_numero: '099003', nf_devolucao_id_bling: '27000000003', candidatas: 1, prova: 'xml' };
      j = await gerar();
      ok(/Devolução vinculada/.test(j.texto) && /nº 099003/.test(j.texto) && !/O que o app procurou/.test(j.texto), '  a busca que liga: "Devolução vinculada! nº 099003", como antes');
      await page.evaluate(() => fecharModalGerarDevolucao());

      // 4a) 02/01/2027 (GPT 5.2 item 3): a nota que existe e da PRIMEIRA devolucao da venda — nao liga, nao oferece "ja emiti", e cabe no celular
      busca.status = 409;
      busca.corpo = { ok: false, segunda_devolucao: true, motivo: 'faltam_pecas', nota: { id: '27000000004', numero: '099004' }, erro: 'Esta venda já tem a NF de devolução 099004, mas ela não cobre este card: ela devolveu 1 peça, já é do card #690, e neste card voltaram 3 peças. A venda foi de 5 peças; contando este card, ainda podem voltar 1 peça. NÃO liguei nem concluí o card. <i>x</i>' };
      const noCelular = page.viewportSize();
      for (const larg of [320, 412, noCelular.width]) {
        await page.setViewportSize({ width: larg, height: 800 });
        j = await gerar();
        const vaza = await page.evaluate(() => { const m = document.getElementById('modalGerarConteudo'); return m.scrollWidth > m.clientWidth + 1; });
        ok(/Segunda devolução desta venda/.test(j.texto) && /devolveu 1 peça/.test(j.texto) && !j.temJaEmiti && !/Possíveis causas|nota cobre este card/.test(j.texto) && j.tagsItalico === 0 && !vaza, '⚠️ [5.2-3] ' + larg + ' px: a janela explica, sem "já emiti", texto nunca vira HTML, nada vaza');
        ok(j.links.join() === 'https://www.bling.com.br/notas.entrada.php#edit/27000000004', '  com o link da nota que existe');
        if (CAPTURA) await page.screenshot({ path: require('path').join(CAPTURA, 'segunda-' + e.nome.toLowerCase() + '-' + larg + '.png') });
        await fechar();
      }
      busca.corpo = Object.assign({}, busca.corpo, { motivo: 'nao_sei' });
      j = await gerar(); ok(/A nota cobre este card também: concluir/.test(j.texto), '  sem contagem pra saber: a pessoa confere no Bling e pode concluir'); await fechar();

      // 4b) erro que NAO e "ja possui devolucao": nenhuma busca, nenhum bloco da busca
      const antes = busca.chamadas;
      await extensao('Bling fora do ar');
      j = await gerar();
      ok(busca.chamadas === antes && !/O que o app procurou/.test(j.texto) && /Bling fora do ar/.test(j.texto), '  outro erro: nao procura nota e nao mostra o bloco da busca');
      await fechar();

      ok(errosJs.length === 0, '  nenhum erro de JS na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    ok(false, 'o teste estourou: ' + ((err && err.stack) || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar();
  }
  console.log(falhas === 0 ? '\n✅ a janela de erro mostra o que a busca achou' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
