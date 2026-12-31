'use strict';
// O GERAR NF PROCURA A NOTA JA EMITIDA COM UMA DATA, NAS 3 EMPRESAS (31/12/2026).
// O dono mandou o print do modal na GOOD: "Nao consegui confirmar se ja existe NF de entrada. sem data da venda pra abrir a janela".
// A busca que evita a 2a nota da mesma volta precisa de uma data pra comecar; o botao lia `nf_data` (que nao existe em tabela
// nenhuma) e `criado_em` (que a GOOD nao tem: la e `created_at`, e a da venda, `nf_data_emissao`). Na GOOD ela nunca rodava.
//
// No Chromium, com o painel que o server.js entrega, nas 3 empresas, com o card no formato da tabela de cada uma:
//   1. aprovado e problema: a busca vai com data; na GOOD, a da venda (sem ela, vai sem data e o servidor
//      diz que nao sabe — a da triagem deixaria de fora a nota emitida antes); na AMB e na Girassol, a de sempre;
//   2. o card com a data de origem marcada segue com a dela.
// Roda com: node test/modal-data-da-venda-navegador.test.js
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [
  { nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html', criado: 'created_at', quer: { 901: '2026-12-14', 902: '2026-12-14', 903: null } },
  { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_', criado: 'criado_em', quer: { 901: '2026-12-30', 902: '2026-12-30', 903: '2026-12-30' } },
  { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_', criado: 'criado_em', quer: { 901: '2026-12-30', 902: '2026-12-30', 903: '2026-12-30' } },
];
const card = (id, e, extra) => Object.assign({ id, tipo: 'aprovado', status: 'aprovado', [e.criado]: '2026-12-30T18:39:00Z', nf_data_emissao: '2026-12-14', produto_titulo: 'Luminaria ' + id, produto_sku: 'LUM1', produto_qtd: 1,
  marketplace: 'ml', order_id: '20000444444' + id, nf_numero: '000' + id, nf_id_bling: '9' + id, nf_serie: '1', nf_chave: '3526082754845600014755001' + String(id).padStart(9, '0') + '1158076413', buyer_nome: 'Cliente De Teste', shipment_id: 'BR' + id, problema_fotos: [] }, extra);

(async () => {
  const env = { USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let nav = null;
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    nav = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const LISTA = { ok: true, divergentes: [], problemas: [card(902, e, { tipo: 'problema', status: 'problema', problema_descricao: '[Reportado por Lucas] riscado' })],
        aprovadas: [card(901, e), card(903, e, { nf_data_emissao: null }), card(904, e, { data_origem: '2026-11-02' })] };
      const page = await (await nav.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), buscas = [];
      const json = (route, corpo) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
      await page.route('**/api/admin/devolucoes', (r) => json(r, LISTA));
      await page.route('**/api/depositos*', (r) => json(r, { ok: true, depositos: [{ id: 'G1', descricao: 'Geral', padrao: true }, { id: 'D1', descricao: 'DEFEITOS' }] }));
      await page.route('**/api/admin/nf-devolucao?*', (r) => { buscas.push(new URL(r.request().url()).searchParams.get('desde')); return json(r, { ok: true, achou: false }); });
      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-901', { timeout: 10000 });
      const desde = async (id) => {
        const foi = page.waitForRequest(/\/api\/admin\/nf-devolucao\?/, { timeout: 8000 });
        await page.click('#card-' + id + ' button[onclick^="abrirModalGerarDevolucao("]'); await foi; await page.waitForTimeout(100);
        await page.evaluate(() => fecharModalGerarDevolucao());
        return buscas[buscas.length - 1];
      };
      for (const [id, qual] of [[901, 'aprovado'], [902, 'problema'], [903, 'aprovado sem a data da venda']]) { const d = await desde(id); ok(d === e.quer[id], '⚠️ ' + qual + ': a busca da nota ja emitida vai com ' + (e.quer[id] ? 'a data' : 'nenhuma data') + ' (' + d + ')'); }
      ok((await desde(904)) === '2026-11-02', '  a data de origem marcada continua valendo primeiro');
      await page.context().close();
    }
  } catch (err) { ok(false, 'o teste estourou: ' + ((err && err.stack) || err)); }
  finally { if (nav) await nav.close().catch(() => {}); await s.matar(); }
  console.log(falhas === 0 ? '\n✅ o Gerar NF procura a nota ja emitida com uma data, nas 3 empresas' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
