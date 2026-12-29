'use strict';
require('./_fonte-fabrica');   // a fabrica (app-AMB.js) e o painel com os modulos de volta no lugar
// 29/12/2026 — A DATA E A HORA DAS TELAS SAO AS DE SAO PAULO, EM QUALQUER APARELHO (o resto do R19, revisao do Codex de 14/12).
// O relatorio ja era assim (Codex A316). O painel, a triagem, os recados e as telas de defeito mostravam a hora do relogio de quem
// abria, ou cortavam o dia direto do horario de UTC: o que foi feito em 12/12 as 22h saia como 13/12. E o painel filtrava pela
// meia-noite do aparelho, com o "hoje" do dia de UTC (depois das 21h, amanha).
//   A) regra fixa no codigo: nenhuma tela (nem o servidor) escreve data ou hora sem dizer o fuso;
//   B) o server.js de producao, as 3 empresas, Chromium com o aparelho em Toquio e em Los Angeles e o relogio em 12/12 22h30 de Brasilia.
// A data que o servidor GRAVA na ficha do defeito: test/defeitos-servidor-unico.test.js.
// Precisa do Chromium do Playwright. Roda com: node test/hora-sao-paulo-navegador.test.js
const fs = require('fs'), path = require('path');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');

// ── A) a regra no codigo ──
(function regra() {
  const arquivos = ['server.js', 'amb-devolucoes/app-AMB.js'];
  const andar = (d) => { for (const f of fs.readdirSync(path.join(RAIZ, d))) { const p = d + '/' + f; if (fs.statSync(path.join(RAIZ, p)).isDirectory()) andar(p); else if (/\.(js|html)$/.test(f)) arquivos.push(p); } };
  andar('public'); andar('amb-devolucoes/public-AMB'); andar('amb-devolucoes/lib-AMB'); andar('lib');
  // o dia cortado do texto so serve pra data que ja vem escrita sem fuso (a da nota, do Bling): num instante do banco ele e o dia de UTC
  const DATA_ESCRITA = /String\((c\.dataEmissao|nf\.dataEmissao|idx\.nf_mais_antiga)\)$/;
  let vistas = 0; const ruins = [];
  for (const f of arquivos) {
    const s = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    const linhaDe = (i) => f + ':' + s.slice(0, i).split('\n').length;
    for (const m of s.matchAll(/\.toLocale(Date|Time)?String\(([^)]*)\)/g)) {
      if (!m[1] && /minimumFractionDigits|maximumFractionDigits|style: 'currency'/.test(m[2])) continue;   // numero, nao data
      vistas++; if (!/timeZone/.test(m[2])) ruins.push(linhaDe(m.index) + '  ' + m[0].slice(0, 90));
    }
    for (const m of s.matchAll(/String\([^()]*\)\.slice\(0, 10\)\.split\('-'\)\.reverse\(\)/g)) {
      vistas++; if (!DATA_ESCRITA.test(m[0].slice(0, m[0].indexOf(').slice') + 1))) ruins.push(linhaDe(m.index) + '  ' + m[0].slice(0, 90));
    }
  }
  ok(vistas >= 18, '  a regra enxerga as datas escritas (' + vistas + ')');
  ok(ruins.length === 0, '⚠️ nenhuma data ou hora sem o fuso de Sao Paulo' + (ruins.length ? ':\n        ' + ruins.join('\n        ') : ''));
})();

// a etiqueta de defeito (sem data dada) imprime o dia de Sao Paulo
(function etiqueta() {
  const agora = Date.now; Date.now = () => Date.parse('2026-12-13T01:30:00Z');
  try { ok(/12\/12\/2026/.test(require('../amb-devolucoes/lib-AMB/impressao-AMB').criar({ NOME_EMPRESA: 'Teste' }).zplDefeito({ sku: 'S1' })), '⚠️ a etiqueta de defeito das 22h30 de 12/12 sai com 12/12/2026'); }
  finally { Date.now = agora; }
})();

let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [{ nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html', defeitos: '/defeitos.html' },
  { nome: 'AMB', rota: '/amb', painel: '/painel', defeitos: '/defeitos-AMB.html', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', painel: '/painel', defeitos: '/defeitos-AMB.html', prefixo: 'GIRASSOL_' }];
const AGORA = '2026-12-13T01:30:00Z';        // 12/12 as 22h30 de Brasilia
const CARDS = {
  1: '2026-12-13T01:00:00+00:00',            // 12/12 22h00 → e do dia 12
  2: '2026-12-12T02:30:00+00:00',            // 11/12 23h30 → NAO e do dia 12
  3: '2026-12-12T05:00:00+00:00',            // 12/12 02h00 → e do dia 12
};
const card = (id) => ({ id: Number(id), tipo: 'aprovado', status: 'aprovado', criado_em: CARDS[id], created_at: CARDS[id], usuario: 'Fulano', bipagem_ok: true, produto_titulo: 'Produto ' + id, produto_sku: 'SKU-' + id,
  produto_qtd: 1, produto_valor_unit: 10, marketplace: 'shopee', order_id: 'PED' + id, nf_numero: '00' + id, nf_serie: '1', buyer_nome: 'Cliente ' + id, shipment_id: 'BR' + id, fotos: [] });
const DEFEITOS = { ok: true, total_registros: 1, total_pecas: 1, itens: [{ id: 1, sku: 'SKU-D', produto: 'Peca', local: 'A1', qtd: 1, defeito: 'quebrado', quando: CARDS[1], pecas_retiradas: [{ peca: 'cabo', quem: 'Lucas', quando: CARDS[2] }] }] };
const RECADO = { id: 9, chave: 'PED1', identificador: 'PED1', texto: 'olhar a caixa', criado_por: 'dono', criado_em: CARDS[1], ativo: true };
const SERIES = { ok: true, encontrado: false, ambiguidade_nf: { numero: '123', opcoes: [{ id: 1, numero: '123', serie: '1', dataEmissao: '2026-12-12', chaveAcesso: '3'.repeat(44) }, { id: 2, numero: '123', serie: '2', dataEmissao: '2026-12-10 00:30:00', chaveAcesso: '4'.repeat(44) }] }, tentativas: [], avisos: [] };
const ACHADO = { ok: true, encontrado: true, codigo: '1', metodo: 'x', eh_devolucao: true, order: { id: '2000', date_created: '2026-12-12T21:00:00.000-04:00', status: 'paid', buyer: { nickname: 'n' }, payments: [], order_items: [{ item: { id: 'MLB1', title: 'Peca', seller_sku: 'S' }, quantity: 1, unit_price: 10 }] },
  shipment: { id: '1', status: 'delivered', type: 'return' }, nf: { numero: '55', serie: '1', dataEmissao: '2026-12-12' }, claim: null, avisos: [], tentativas: [], recados: [{ id: 7, texto: 'lido', ciente_por: 'Lucas', ciente_em: CARDS[1] }] };

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1,dono:s2', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1,dono:s2', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono', [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 }); let nav = null;
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    nav = await chromium.launch();
    for (const e of EMPRESAS) for (const fuso of ['Asia/Tokyo', 'America/Los_Angeles']) {
      const onde = e.nome + ' (aparelho em ' + fuso + ')'; console.log('\n── ' + onde);
      const ctx = await nav.newContext({ viewport: { width: 1300, height: 1000 }, timezoneId: fuso });
      await ctx.clock.setFixedTime(new Date(AGORA));
      await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());
      let bipe = SERIES;
      await ctx.route('**/api/devolucao/identificar/**', (r) => r.fulfill({ json: bipe }));
      await ctx.route('**/api/admin/devolucoes', (r) => r.fulfill({ json: { ok: true, aprovadas: Object.keys(CARDS).map(card), problemas: [], divergentes: [], total: 3, filas_incompletas: [] } }));
      await ctx.route('**/api/admin/recados*', (r) => r.fulfill({ json: { ok: true, recados: /resolvidos/.test(r.request().url()) ? [] : [RECADO] } }));
      await ctx.route('**/api/defeitos', (r) => r.fulfill({ json: DEFEITOS })); await ctx.route('**/api/admin/defeitos', (r) => r.fulfill({ json: DEFEITOS }));
      const p = await ctx.newPage(), erros = []; p.on('pageerror', (x) => erros.push(String(x))); p.on('dialog', (d) => d.dismiss().catch(() => {}));
      const base = 'http://127.0.0.1:' + s.porta + e.rota;
      await p.goto(base + '/', { waitUntil: 'load' }); await p.fill('#loginUser', 'dono'); await p.fill('#loginPass', 's2');
      await Promise.all([p.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), p.click('#btnLogin')]);
      const bipar = () => p.evaluate(async () => { document.getElementById('codigo').value = '123'; await buscar(); return document.getElementById('resultado').innerText; });
      const t1 = await bipar();
      ok(/12\/12\/2026/.test(t1) && /10\/12\/2026/.test(t1) && !/11\/12\/2026|09\/12\/2026/.test(t1), '⚠️ ' + onde + ' › triagem, a mesma NF em duas series: a data da nota e a escrita nela (' + (t1.match(/\d\d\/\d\d\/\d{4}/g) || []).join(' e ') + ')');
      bipe = ACHADO; const t2 = await bipar();
      ok(/12\/12\/2026,? 22:00/.test(t2), '⚠️ ' + onde + ' › triagem: a data da venda do ML (21h no fuso -4) sai as 22:00 de Brasilia');
      ok(/ciente por Lucas em 12\/12\/2026/.test(t2), '⚠️ ' + onde + ' › triagem: o "ciente" das 22h continua no dia 12');
      ok(!/11\/12\/2026|13\/12\/2026/.test(t2), '  ' + onde + ' › triagem: nada recuou nem adiantou um dia');

      await p.goto(base + e.painel, { waitUntil: 'load' }); await p.waitForSelector('#card-1', { timeout: 15000 });
      const painel = () => p.evaluate(() => ({ ini: document.getElementById('filtroDataIni').value, fim: document.getElementById('filtroDataFim').value, info: document.getElementById('resultadoInfo').textContent.trim(),
        cards: [...document.querySelectorAll('[id^="card-"]')].map((c) => c.id + ' ' + ((c.querySelector('.item-data') || {}).innerText || '')) }));
      const a = await painel();
      ok(a.fim === '2026-12-12' && a.ini === '2026-08-12', '⚠️ ' + onde + ' › painel: "hoje" as 22h30 de Brasilia e 12/12, e comeca 4 meses antes (' + a.ini + ' a ' + a.fim + ')');
      ok(a.cards.length === 3 && a.cards.some((c) => /^card-1 .*12\/12\/2026,? 22:00/.test(c)) && a.cards.some((c) => /^card-2 .*11\/12\/2026,? 23:30/.test(c)), '⚠️ ' + onde + ' › painel: o card diz a hora de Brasilia (' + a.cards.join(' | ') + ')');
      const filtrar = (i, f) => p.evaluate(([x, y]) => { document.getElementById('filtroDataIni').value = x; document.getElementById('filtroDataFim').value = y; renderizar(); }, [i, f]);
      await filtrar('2026-12-12', '2026-12-12'); const b = await painel();
      ok(b.cards.length === 2 && b.cards.every((c) => /^card-[13] /.test(c)), '⚠️ ' + onde + ' › painel: o filtro do dia 12 traz a das 22h e a das 2h, e nao a das 23h30 do dia 11 (' + b.cards.map((c) => c.split(' ')[0]).join(', ') + ')');
      await filtrar('', '2026-12-11'); const c = await painel();
      ok(c.cards.length === 1 && /^card-2 /.test(c.cards[0]), '  ' + onde + ' › painel: so o fim (ate 11/12)');
      await filtrar('', ''); const d = await painel();
      ok(d.info === '3 registros' && d.cards.length === 3, '⚠️ ' + onde + ' › painel sem filtro: "3 registros" — a fila inteira nao e "ultimos 30 dias" (' + d.info + ')');
      const rec = await p.evaluate(async () => { await carregarRecados(); return document.getElementById('listaRecados').textContent; });
      ok(/12\/12 22:00/.test(rec), '⚠️ ' + onde + ' › recados: criado em 12/12 22:00 (' + (rec.match(/🕐[^·]*/) || [''])[0].trim() + ')');

      for (const tela of [e.defeitos].concat(e.nome === 'GOOD' ? ['/admin/defeitos.html'] : [])) {
        await p.goto(base + tela, { waitUntil: 'load' }); await p.waitForSelector('.defeito', { timeout: 8000 });
        const t = await p.evaluate(() => document.querySelector('.grupo').textContent);
        ok(/12\/12\/2026/.test(t) && !/13\/12\/2026/.test(t) && (tela === '/admin/defeitos.html' || /Lucas · 11\/12\/2026/.test(t)), '⚠️ ' + onde + ' › ' + tela + ': o defeito das 22h e do dia 12, a peca tirada as 23h30 e do dia 11');
      }
      await p.goto(base + '/admin/relatorios.html', { waitUntil: 'load' });
      const rel = await p.evaluate(() => [document.getElementById('dataInicio').value, document.getElementById('dataFim').value]);
      ok(rel[1] === '2026-12-12' && (Date.parse(rel[1]) - Date.parse(rel[0])) / 864e5 + 1 === 30, '⚠️ ' + onde + ' › relatorio: "ultimos 30 dias" sao 30 datas, contando hoje (' + rel.join(' a ') + ')');
      ok(!erros.some((x) => /ReferenceError|SyntaxError|RangeError/.test(x)), '  ' + onde + ': nenhum erro de codigo nas telas' + (erros.length ? ' (' + erros.slice(0, 2).join(' ; ') + ')' : ''));
      await ctx.close();
    }
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  if (nav) await nav.close(); s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
