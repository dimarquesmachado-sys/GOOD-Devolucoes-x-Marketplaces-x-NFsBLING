'use strict';
// 17/12/2026 (auditoria do Codex A309; revisao do #675) — A FILA QUE O BANCO NAO ENTREGOU, NO PAINEL DE VERDADE.
// Chromium + server.js, na AMB e na Girassol (a GOOD le as filas numa consulta so — erro la e erro inteiro). Este teste
// nao le o fonte do painel: abre a pagina e responde a rota /api/admin/devolucoes como o servidor responde.
//   1. carga com uma fila na lista guardada (Problemas) e outra sem dados (Divergentes): o aviso diz as duas, o contador
//      da fila sem dados mostra "?" (nunca "0") e o total do canto fica SUSPENSO (nao "N registros");
//   2. o atualizarUmCard (fechar o modal da NF, a ponte) com as filas de volta: o aviso SAI, o "?" vira o numero e o
//      total volta;
//   3. o atualizarUmCard com uma fila falhando: o aviso APARECE (antes so a carga inteira avisava) e o total suspende.
// Roda com: node test/painel-filas-incompletas-navegador.test.js
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [
  { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_' },
];
const CARD = (id, tipo) => ({
  id, tipo, status: tipo, criado_em: new Date().toISOString(), usuario: 'Fulano', bipagem_ok: true,
  produto_titulo: 'Produto ' + id, produto_sku: 'SKU-' + id, produto_qtd: 1, produto_valor_unit: 10,
  marketplace: 'shopee', order_id: 'PED' + id, nf_numero: '00' + id, nf_serie: '1', buyer_nome: 'Cliente ' + id, shipment_id: 'BR' + id, fotos: [],
});
const DEZ_MIN = () => new Date(Date.now() - 600000).toISOString();
const INCOMPLETA = () => ({ ok: true, aprovadas: [CARD(801, 'aprovado'), CARD(802, 'aprovado')], problemas: [CARD(803, 'problema')], divergentes: [], total: null,
  filas_incompletas: [{ fila: 'problema', erro: 'timeout', desde: DEZ_MIN() }, { fila: 'divergente', erro: 'timeout', desde: null }] });
const COMPLETA = () => ({ ok: true, aprovadas: [CARD(801, 'aprovado'), CARD(802, 'aprovado')], problemas: [CARD(803, 'problema')], divergentes: [CARD(804, 'divergente')], total: 4, filas_incompletas: [] });

(async () => {
  const env = {
    USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
  };
  for (const e of EMPRESAS) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      let resposta = INCOMPLETA();
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      await page.route('**/api/admin/devolucoes', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resposta) }));
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-801', { timeout: 10000 });
      const tela = () => page.evaluate(() => {
        const t = (id) => ((document.getElementById(id) || {}).textContent || '').trim();
        return { aviso: t('avisoFilasIncompletas'), temAviso: !!document.getElementById('avisoFilasIncompletas'),
          ap: t('countAprovadas'), pr: t('countProblemas'), dv: t('countDivergentes'), info: t('resultadoInfo') };
      });

      // 1. a carga com duas filas falhando
      let v = await tela();
      ok(v.temAviso && /Problemas<?\/?b?>?:? ?mostrando a lista de/.test(v.aviso.replace(/\s+/g, ' ')) && /Divergentes: SEM DADOS/.test(v.aviso), '⚠️ a carga: o aviso diz a fila guardada e a sem dados — "' + v.aviso.slice(0, 140) + '"');
      ok(v.dv === '?' && v.pr === '1' && v.ap === '2', '⚠️ o contador da fila sem dados mostra "?", nunca "0" (aprovadas ' + v.ap + ', problemas ' + v.pr + ', divergentes ' + v.dv + ')');
      ok(/total suspenso/.test(v.info) && !/\d+ registros/.test(v.info), '⚠️ o total do canto fica suspenso, nao "3 registros" (' + v.info + ')');

      // 2. atualizarUmCard com as filas de volta: o aviso sai, o total volta
      resposta = COMPLETA();
      await page.evaluate(() => atualizarUmCard(801));
      await page.waitForFunction(() => !document.getElementById('avisoFilasIncompletas'), null, { timeout: 8000 }).catch(() => {});
      v = await tela();
      ok(!v.temAviso, '⚠️ atualizarUmCard com as filas de volta: o aviso SAI');
      await page.evaluate(() => renderizar());
      v = await tela();
      ok(v.dv === '1' && /^4 (de 4 )?registros/.test(v.info), '  e o contador e o total voltam (divergentes ' + v.dv + ', "' + v.info + '")');

      // 3. atualizarUmCard com uma fila falhando: o aviso aparece
      resposta = INCOMPLETA();
      await page.evaluate(() => atualizarUmCard(801));
      await page.waitForSelector('#avisoFilasIncompletas', { timeout: 8000 }).catch(() => {});
      v = await tela();
      ok(v.temAviso && /Divergentes: SEM DADOS/.test(v.aviso), '⚠️ atualizarUmCard com a fila falhando: o aviso APARECE (antes so a carga inteira avisava)');
      await page.evaluate(() => renderizar());
      v = await tela();
      ok(v.dv === '?' && /total suspenso/.test(v.info), '  e o contador e o total suspendem de novo (' + v.dv + ', "' + v.info + '")');

      ok(errosJs.length === 0, '  sem erro de JavaScript na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (navegador) await navegador.close();
    if (s && s.matar) await s.matar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
