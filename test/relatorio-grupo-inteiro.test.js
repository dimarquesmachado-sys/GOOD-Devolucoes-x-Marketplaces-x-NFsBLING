'use strict';
// A312 (auditoria do Codex, 14/12/2026) — O RELATORIO CLASSIFICA A DEVOLUCAO PELO GRUPO INTEIRO, COM QUALQUER FILTRO.
//
// A devolucao dividida na triagem sao dois registros (as boas num "aprovado", as com defeito num "problema") ligados
// pelo grupo_triagem. Sem filtro ela conta UMA vez, com problema. Filtrando "aprovadas" a irma com defeito saia da
// lista ANTES da classificacao, e o mesmo grupo passava a contar como devolucao toda aprovada. O mesmo com qualquer
// filtro que pegue so uma parte (produto, etiqueta). E o titulo da tabela contava os dois registros como 2 devolucoes.
//
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao), gravando pelas rotas
// da triagem: uma dividida (A boa R$ 10 + B com defeito R$ 30 = o cenario de R$ 40), uma aprovada comum (R$ 5) e um
// problema comum.
// Roda com: node test/relatorio-grupo-inteiro.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao' },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb' },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol' },
];

(async () => {
  let pg = null, rest = null, s = null;
  try {
    pg = await subirPostgres();
    rest = await subirPostgrestReal(pg);
    const chave = rest.chave('service_role');
    const env = {
      SUPABASE_URL: rest.url, SUPABASE_KEY: chave, GOOD_SUPABASE_URL: rest.url, GOOD_SUPABASE_KEY: chave,
      USERS: 'esto:s1:Estoquista,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Estoquista,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
      SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    };
    for (const e of EMPRESAS.slice(1)) {
      env[e.prefixo + 'SUPABASE_URL'] = rest.url; env[e.prefixo + 'SUPABASE_KEY'] = chave;
      env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono';
      env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789';
    }
    s = await subir({ env, tetoMs: 60000 });
    ok(s.subiu, '⚠️ o server.js subiu falando com o PostgREST de verdade' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    const login = async (e, u, p) => {
      const r = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: u, senha: p } });
      return ((r.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
    };

    for (const [i, e] of EMPRESAS.entries()) {
      console.log('\n── ' + e.nome);
      const T = 'devolucoes' + e.sufixo;
      const esto = await login(e, 'esto', 's1'), dono = await login(e, 'dono', 's2');
      const A = 'SKU-A-' + e.nome, B = 'SKU-B-' + e.nome, C = 'SKU-C-' + e.nome, Dd = 'SKU-D-' + e.nome;
      const base = (n, sku) => ({ marketplace: 'mercadolivre', order_id: '3100' + i + '000000' + n, shipment_id: '61' + i + '0000000' + n, buyer_nome: 'Cliente Teste',
        produto_sku: sku, produto_titulo: 'Produto ' + sku, produto_qtd: 1, produto_valor_unit: 5, nf_numero: '88' + i + n, nf_serie: '1' });
      const G = 'grp-a312-' + e.nome.toLowerCase() + '-0001';
      const fotos = [1, 2, 3, 4, 5, 6].map((k) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/a312-' + e.nome + '-' + k + '.jpg');
      // a dividida: A 1 boa (R$ 10) + B 1 com defeito (R$ 30)
      const rd = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: Object.assign(base(1, A), {
        produto_qtd: 2, descricao: 'B veio trincado', localizacao: 'DEF-A1', fotos, grupo_triagem: G,
        itens_devolvidos: [{ sku: A, titulo: 'Produto A', qtd: 1, valor_unit: 10, boas: 1 }, { sku: B, titulo: 'Produto B', qtd: 1, valor_unit: 30, boas: 0 }] }) });
      ok(rd.status === 200 && (json(rd) || {}).ok === true, '  a dividida gravada pela rota (' + rd.status + ' ' + String(rd.corpo).slice(0, 160) + ')');
      // uma aprovada comum (C, R$ 5) e um problema comum (D)
      const ra = await s.pedir(e.rota + '/api/triagem/aprovar', { metodo: 'POST', cookie: esto, corpo: Object.assign(base(2, C), { fotos: [] }) });
      const rp = await s.pedir(e.rota + '/api/triagem/problema', { metodo: 'POST', cookie: dono, corpo: Object.assign(base(3, Dd), { descricao: 'quebrado', localizacao: 'DEF-1', defeito_qtd: 1, fotos: [], sem_fotos: true }) });
      ok(ra.status === 200 && rp.status === 200, '  a aprovada comum e o problema comum gravados (' + ra.status + ', ' + rp.status + ')');
      // a etiqueta so na parte BOA da dividida
      const idBoa = pg.sql(`select id from public.${T} where grupo_triagem = '${G}' and produto_sku = '${A}'`);
      const idTag = pg.sql(`insert into public.tags${e.sufixo} (nome, cor) values ('conferir-${i}', '#123456') returning id`).split('\n')[0].trim();
      pg.sql(`insert into public.devolucao_tags${e.sufixo} (devolucao_id, tag_id) values ('${idBoa}', '${idTag}')`);

      const rel = async (qs) => { const r = await s.pedir(e.rota + '/api/admin/relatorios/devolucoes' + (qs || ''), { cookie: dono }); return { status: r.status, j: json(r) || {} }; };
      const resumo = (j) => { const c = j.cards || {}; return JSON.stringify({ total: c.total, registros: c.registros, aprovado: c.totalAprovado, problema: c.totalProblema, valor: c.valorTotal, linhas: (j.devolucoes || []).length }); };

      const tudo = (await rel()).j, ct = tudo.cards || {};
      ok(tudo.ok === true && ct.total === 3 && ct.totalAprovado === 1 && ct.totalProblema === 2 && ct.registros === 4 && (tudo.devolucoes || []).length === 4,
        '  sem filtro: 3 devolucoes em 4 registros — 1 toda aprovada, 2 com problema — ' + resumo(tudo));

      const ap = (await rel('?tipo=aprovado')).j, ca = ap.cards || {};
      ok(ap.ok === true && (ap.devolucoes || []).length === 2 && ca.registros === 2 && ca.total === 2, '  filtro "aprovadas": 2 registros (a parte boa da dividida e a aprovada comum) — ' + resumo(ap));
      ok(ca.totalAprovado === 1, '⚠️ A312 ' + e.nome + ' filtro "aprovadas": so UMA devolucao toda aprovada — a dividida nao vira aprovada porque a irma com defeito saiu do filtro (dava 2): ' + ca.totalAprovado);
      ok(ca.totalProblema === 1 && ca.percentualProblema === 50, '⚠️ A312 ' + e.nome + ' filtro "aprovadas": a dividida segue classificada como devolucao com problema (' + ca.totalProblema + ', ' + ca.percentualProblema + '%)');
      ok(ca.valorTotal === 15 && ca.totalUnidades === 2, '⚠️ A312 ' + e.nome + ' as pecas e o valor sao so do que o filtro mostra: R$ 15 em 2 unidades (a irma lida pra classificar nao entra) — ' + ca.valorTotal + ' / ' + ca.totalUnidades);
      ok(!(ap.devolucoes || []).some((d) => d.produto_sku === B) && !(ap.rankingProblemas || []).some((x) => x.sku === B), '  a parte com defeito nao aparece na lista nem no ranking do filtro "aprovadas"');

      const pr = (await rel('?tipo=problema')).j, cp = pr.cards || {};
      ok(cp.total === 2 && cp.totalProblema === 2 && cp.totalAprovado === 0 && cp.registros === 2, '  filtro "problemas": 2 devolucoes com problema, nenhuma aprovada — ' + resumo(pr));

      const pa = (await rel('?produto_sku=' + encodeURIComponent(A))).j, cpa = pa.cards || {};
      ok(cpa.total === 1 && cpa.totalAprovado === 0 && cpa.totalProblema === 1 && cpa.valorTotal === 10, '⚠️ A312 ' + e.nome + ' filtro pelo produto da parte boa: 1 devolucao, com problema (nao "aprovada") — ' + resumo(pa));

      const tg = (await rel('?tag_id=' + encodeURIComponent(idTag))).j, ctg = tg.cards || {};
      ok((tg.devolucoes || []).length === 1 && ctg.total === 1 && ctg.totalAprovado === 0 && ctg.totalProblema === 1, '⚠️ A312 ' + e.nome + ' etiqueta so na parte boa: 1 devolucao, com problema — ' + resumo(tg));

      // a irma com defeito EXCLUIDA do ciclo: ai a devolucao e a parte boa mesmo
      const idDef = pg.sql(`select id from public.${T} where grupo_triagem = '${G}' and produto_sku = '${B}'`);
      const antes = pg.sql(`select coalesce(estado_atual, '') from public.${T} where id = '${idDef}'`);
      pg.sql(`update public.${T} set estado_atual = '[REGISTRO EXCLUIDO em 22/12 por dono] duplicado' where id = '${idDef}'`);   // a marca que o ciclo grava (lib/defeito-excluido.js)
      const ex = (await rel('?tipo=aprovado')).j.cards || {};
      ok(ex.totalAprovado === 2 && ex.totalProblema === 0, '⚠️ A312 ' + e.nome + ' irma com defeito EXCLUIDA do ciclo: nao classifica mais o grupo (2 aprovadas, 0 com problema) — ' + ex.totalAprovado + '/' + ex.totalProblema);
      pg.sql(`update public.${T} set estado_atual = ${antes ? "'" + antes.replace(/'/g, "''") + "'" : 'null'} where id = '${idDef}'`);
    }
    const errosBanco = rest.pedidos.filter((p) => p.status >= 400);
    ok(errosBanco.length === 0, '  nenhuma consulta recusada pelo PostgREST de verdade' + (errosBanco.length ? ': ' + errosBanco.slice(0, 3).map((p) => p.status + ' ' + p.caminho + ' ' + String(p.erro || '').slice(0, 100)).join(' | ') : ''));
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
    if (s && s.fimDoLog) console.log(s.fimDoLog());
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }

  // a leitura das irmas FALHA: o relatorio diz o erro — nao classifica no chute
  {
    const http = require('http'); const express = require('express');
    const registrarRelatorios = require('../lib/rotas-relatorios');
    const lista = [{ id: 1, created_at: '2026-12-01T10:00:00Z', tipo: 'aprovado', status: 'pendente', produto_sku: 'A', produto_qtd: 1, grupo_triagem: 'g1' }];
    const montar = (falha) => {
      const consulta = (sel) => { const q = new Proxy({}, { get(_, prop) {
        if (prop === 'then') return (res) => res(/^id, tipo, status, estado_atual/.test(sel) ? (falha ? { data: null, error: { message: 'timeout do banco' } } : { data: [{ id: 1, tipo: 'aprovado', grupo_triagem: 'g1' }, { id: 2, tipo: 'problema', status: 'pendente', grupo_triagem: 'g1' }], error: null }) : { data: lista.map((x) => ({ ...x })), error: null });
        return () => q; } }); return q; };
      return { from: () => ({ select: (sel) => consulta(String(sel).trim()) }) };
    };
    const pedirRel = (sb) => new Promise((resolve) => {
      const app = express();
      registrarRelatorios(app, { supabase: sb, requerAdmin: (q, r, n) => n(), tabelas: { devolucoes: 'd', tags: 't', devolucaoTags: 'dt' }, buscarProdutos: null });
      const srv = app.listen(0, '127.0.0.1', () => {
        http.get({ host: '127.0.0.1', port: srv.address().port, path: '/api/admin/relatorios/devolucoes?tipo=aprovado' }, (r) => {
          let c = ''; r.on('data', (x) => { c += x; }); r.on('end', () => { srv.close(); let j = null; try { j = JSON.parse(c); } catch (e) { /* */ } resolve({ status: r.statusCode, j: j || {} }); });
        });
      });
    });
    const bom = await pedirRel(montar(false));
    ok(bom.status === 200 && bom.j.cards && bom.j.cards.totalAprovado === 0 && bom.j.cards.totalProblema === 1, '  (banco falso) a irma com defeito lida: 0 aprovadas, 1 com problema');
    const ruim = await pedirRel(montar(true));
    ok(ruim.status === 500 && ruim.j.ok === false && /partes das devolucoes divididas/.test(ruim.j.erro || '') && !ruim.j.cards, '⚠️ A312 a leitura das irmas falhou: o relatorio responde o erro (500), nao "1 aprovada" no chute — ' + ruim.status + ' ' + (ruim.j.erro || ''));
  }

  // o titulo da tabela (public/admin/relatorios.js): devolucoes, e os registros quando sao mais
  {
    const fonte = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'relatorios.js'), 'utf8');
    const i = fonte.indexOf('function renderizarTabela('), f = fonte.indexOf("if (devolucoes.length === 0)", i);
    ok(i >= 0 && f > i, '  achei o comeco de renderizarTabela');
    const titulo = { textContent: '' };
    const ctx = { document: { getElementById: (id) => (id === 'tabelaTitulo' ? titulo : { innerHTML: '' }) } };
    vm.createContext(ctx);
    vm.runInContext(fonte.slice(i, f) + '}', ctx);
    ctx.renderizarTabela([{ id: 1, grupo_triagem: 'g1' }, { id: 2, grupo_triagem: 'g1' }, { id: 3 }]);
    ok(/Devoluções \(2\)/.test(titulo.textContent) && /3 linhas/.test(titulo.textContent), '⚠️ A312 o titulo da tabela: 2 devolucoes · 3 linhas (contava a dividida como 2 devolucoes): "' + titulo.textContent + '"');
    ctx.renderizarTabela([{ id: 1 }, { id: 3 }]);
    ok(/Devoluções \(2\)$/.test(titulo.textContent), '  sem dividida, o titulo segue como era: "' + titulo.textContent + '"');
  }
  console.log(falhas === 0 ? '\n✅ o relatorio classifica a devolucao pelo grupo inteiro' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
