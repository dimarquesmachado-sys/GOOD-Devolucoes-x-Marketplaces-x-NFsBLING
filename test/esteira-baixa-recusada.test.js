'use strict';
// Codex A299 (auditoria de 14/12/2026) — a esteira de NF de devolucao dizia "concluidas automaticamente" mesmo quando o
// servidor RECUSAVA a baixa do card: o HTTP e o corpo do PUT /api/admin/concluir eram ignorados e ate a excecao era
// engolida. O card continuava na fila com o resumo dizendo que saiu.
// Aqui roda o rodarEsteira DE PRODUCAO (recortado do modulo do painel por dois marcadores) com a tela, a extensao e o
// servidor de mentira, e a rota de concluir DE PRODUCAO no banco de teste (o PostgREST de teste).
// Roda com: node test/esteira-baixa-recusada.test.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { entreMarcadores } = require('./_recorte');
const { subirPostgrest } = require('./_postgrest-falso');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');
const PG = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'js-AMB', 'painel-gerar-nf.js'), 'utf8');
const ESTEIRA = entreMarcadores(PG, 'async function rodarEsteira(secao) {', '// v3.22 - CONCLUIR EM LOTE');

// cards: [{ id, nfnum, gerar: 'emitida' | 'ja_existe' }]; concluir(id, vez) -> { status, corpo } | 'rede' | 'html'
async function rodar({ cards, concluir, secao = 'aprovadas', deposito = 'defeitos' }) {
  const log = { toasts: [], puts: [], gerou: [], vinculou: [], carregou: 0 };
  const vezes = {};
  const btn = { style: {}, textContent: '' };
  const ctx = {
    window: { APP_BASE: '/amb' }, console: { log() {}, warn() {} }, String, Math, Promise, Array, Object,
    setTimeout: (f) => { f(); return 0; },
    document: {
      getElementById: () => btn,
      querySelectorAll: () => cards.map((c) => ({ dataset: { id: String(c.id), nfid: 'n' + c.id, nfnum: String(c.nfnum), chave: '', full: '0', sorascunho: '0', secao } })),
    },
    rotuloEsteira: () => 'btnEsteira', faltasDoCard: () => [], pecasSemConferenciaDoCard: () => 0,
    verificarBridgeInstalada: async () => true, confirmarPainel: async () => true,
    depositoDaSecao: () => deposito, depositoNome: (d) => String(d).toUpperCase(), DEPOSITOS_AMB: { geral: 'geral' },
    toast: (m, t) => log.toasts.push({ m: String(m), t }), carregar: () => { log.carregou++; },
    gerarDevolucaoSilenciosa: async (id) => {
      log.gerou.push(String(id));
      const c = cards.find((x) => String(x.id) === String(id));
      if (c.gerar === 'ja_existe') throw new Error('NF ja possui devolucao');
      return { numero: '9' + c.nfnum, emitida: true, registro_falhou: false };
    },
    fetch: async (url, opts) => {
      url = String(url);
      if (url.includes('/vincular-devolucao-existente/')) { const id = url.split('/').pop(); log.vinculou.push(id); return { ok: true, status: 200, json: async () => ({ ok: true, nf_devolucao_numero: '8' + id }) }; }
      const id = url.split('/').pop();
      log.puts.push((opts && opts.method) + ' ' + url);
      vezes[id] = (vezes[id] || 0) + 1;
      const v = concluir(id, vezes[id]);
      if (v === 'rede') throw new Error('Failed to fetch');
      if (v === 'html') return { ok: false, status: 502, json: async () => { throw new Error('nao e json'); } };
      return { ok: v.status >= 200 && v.status < 300, status: v.status, json: async () => v.corpo };
    },
  };
  vm.createContext(ctx);
  vm.runInContext('let esteiraAtiva = false, esteiraSecao = null;\n' + ESTEIRA + '\nthis.rodarEsteira = rodarEsteira;', ctx);
  await ctx.rodarEsteira(secao);
  return Object.assign(log, { resumo: log.toasts[log.toasts.length - 1] || { m: '', t: '' }, vezes });
}
const SIM = { status: 200, corpo: { ok: true } };
const pedir = (porta, metodo, caminho) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho }, (resp) => {
    let b = ''; resp.on('data', (d) => { b += d; }); resp.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) {} res({ st: resp.statusCode, j }); });
  }); r.on('error', rej); r.end();
});

(async () => {
  // ═══ 1. tudo certo: como sempre ═══
  {
    const r = await rodar({ cards: [{ id: 1, nfnum: 100, gerar: 'emitida' }, { id: 2, nfnum: 200, gerar: 'ja_existe' }], concluir: () => SIM });
    ok(r.puts.length === 2 && r.puts.every((p) => /^PUT \/amb\/api\/admin\/concluir\/[12]$/.test(p)), '  baixa aceita: um PUT por card, na area da empresa (' + r.puts.join(', ') + ')');
    ok(/✅ 1 emitida\(s\) · 🔗 1 vinculada\(s\)/.test(r.resumo.m) && / — concluídas automaticamente ✅ \(estoque: DEFEITOS\)/.test(r.resumo.m) && r.resumo.t === 'ok' && !/NÃO foram concluídos/.test(r.resumo.m),
      '  baixa aceita: o resumo de sempre, verde — ' + r.resumo.m);
  }
  // ═══ 2. o servidor recusa a baixa (HTTP 500): a NF saiu, o card NAO foi concluido — e o resumo diz ═══
  {
    const r = await rodar({ cards: [{ id: 1, nfnum: 100, gerar: 'emitida' }, { id: 2, nfnum: 200, gerar: 'emitida' }],
      concluir: (id) => (id === '2' ? { status: 500, corpo: { ok: false, erro: 'banco fora do ar' } } : SIM) });
    ok(/✅ 2 emitida\(s\)/.test(r.resumo.m) && /1 card\(s\) com a NF pronta NÃO foram concluídos \(devoluções 9200\)/.test(r.resumo.m) && /banco fora do ar/.test(r.resumo.m) && /Continuam na fila/.test(r.resumo.m),
      '⚠️ A299: baixa recusada com HTTP 500 — o resumo diz QUAL devolucao ficou sem concluir e o motivo do servidor — ' + r.resumo.m);
    ok(r.resumo.t === 'err' && / — 1 concluída\(s\) automaticamente/.test(r.resumo.m), '⚠️ A299: o aviso sai em vermelho e so UMA aparece como concluida (antes: "concluidas automaticamente" pras duas)');
    ok(r.gerou.join() === '1,2' && r.vezes['2'] === 2 && r.vezes['1'] === 1, '⚠️ A299: repete SO a baixa pendente, uma vez — a NF nao e gerada de novo (gerou ' + r.gerou.join() + '; PUTs do 2: ' + r.vezes['2'] + ')');
    ok(r.carregou === 1, '  a lista e recarregada no fim (o card recusado reaparece na fila)');
  }
  // ═══ 3. 200 com { ok:false }, corpo que nao e JSON e rede caida: nenhum conta como concluido ═══
  for (const [nome, v, motivo] of [['200 com ok:false', { status: 200, corpo: { ok: false, erro: 'o card mudou' } }, /o card mudou/], ['409', { status: 409, corpo: { ok: false, erro: 'o card mudou enquanto eu concluia' } }, /o card mudou enquanto/],
    ['corpo que nao e JSON (502)', 'html', /HTTP 502/], ['rede caida', 'rede', /Failed to fetch/], ['2xx sem ok:true', { status: 200, corpo: {} }, /HTTP 200/], ['500 com ok:true no corpo', { status: 500, corpo: { ok: true } }, /HTTP 500/]]) {
    const r = await rodar({ cards: [{ id: 7, nfnum: 700, gerar: 'emitida' }], concluir: () => v });
    ok(/1 card\(s\) com a NF pronta NÃO foram concluídos/.test(r.resumo.m) && motivo.test(r.resumo.m) && !/automaticamente ✅/.test(r.resumo.m) && r.resumo.t === 'err',
      '⚠️ A299: ' + nome + ' NAO e conclusao — ' + r.resumo.m.slice(0, 200));
  }
  // ═══ 3b. 409 = a fila do card mudou sob outro admin: NAO repete (a repeticao concluiria sem reconsiderar secao/deposito) ═══
  {
    const r = await rodar({ cards: [{ id: 8, nfnum: 800, gerar: 'emitida' }],
      concluir: (id, vez) => (vez === 1 ? { status: 409, corpo: { ok: false, erro: 'o card mudou enquanto eu concluia' } } : SIM) });
    ok(r.vezes['8'] === 1 && /NÃO foram concluídos/.test(r.resumo.m) && r.resumo.t === 'err',
      '⚠️ Codex #714: 409 fica pendente pra revisao manual, sem segundo PUT (PUTs: ' + r.vezes['8'] + ')');
  }
  // ═══ 4. a baixa falha na hora e passa na repeticao: concluido, sem aviso ═══
  {
    const r = await rodar({ cards: [{ id: 3, nfnum: 300, gerar: 'ja_existe' }], concluir: (id, vez) => (vez === 1 ? 'rede' : SIM) });
    ok(r.vezes['3'] === 2 && / — concluídas automaticamente ✅/.test(r.resumo.m) && !/NÃO foram concluídos/.test(r.resumo.m) && r.resumo.t === 'ok' && r.vinculou.join() === '3',
      '⚠️ A299: a baixa que falhou e passou na repeticao conta como concluida (vinculou uma vez so) — ' + r.resumo.m);
  }
  // ═══ 5. produto com problema no deposito Geral: card fica aberto de proposito — nenhuma baixa e pedida ═══
  {
    const r = await rodar({ cards: [{ id: 4, nfnum: 400, gerar: 'emitida' }], concluir: () => SIM, secao: 'problemas', deposito: 'geral' });
    ok(r.puts.length === 0 && /cancele o lançamento de estoque no Bling das devoluções 9400/.test(r.resumo.m) && !/NÃO foram concluídos/.test(r.resumo.m), '  problema + deposito Geral: como sempre, sem baixa e com o lembrete de estoque');
  }

  // ═══ 6. a rota de producao: "ok" so com uma linha gravada ═══
  {
    const registrarAdmin = require('../amb-devolucoes/lib-AMB/rotas-admin-AMB.js');
    const T = 'amb_devolucoes';
    const pg = await subirPostgrest({ tabelas: { [T]: [{ id: 1, tipo: 'devolucao', status: 'aprovado' }, { id: 2, tipo: 'devolucao', status: 'concluido' }] } });
    const sb = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false } });
    const app = express(); app.use(express.json());
    
    registrarAdmin(app, { supabase: sb, tabelaDevolucoes: T, requerAdmin: (q, s, n) => n(), adminOk: () => true, sleep: async () => {}, triagemNoTipo: false });
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const porta = srv.address().port;
      const a = await pedir(porta, 'PUT', '/api/admin/concluir/999');
      ok(a.st === 404 && a.j && a.j.ok === false && a.j.ausente === true && pg.tabela(T).length === 2, '⚠️ A299: card que nao existe = 404 ok:false (antes: ok:true sem gravar nada) — ' + a.st + ' ' + JSON.stringify(a.j));
      const b = await pedir(porta, 'PUT', '/api/admin/concluir/1');
      ok(b.st === 200 && b.j.ok === true && pg.tabela(T).find((x) => x.id === 1).status === 'concluido', '  card que existe: conclui como sempre');
      const c = await pedir(porta, 'PUT', '/api/admin/concluir/2');
      ok(c.st === 200 && c.j.ok === true, '  o que ja estava concluido: ok como sempre (uma linha gravada)');
    } finally { srv.close(); await pg.parar(); }
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHA excecao', e); process.exit(1); });
