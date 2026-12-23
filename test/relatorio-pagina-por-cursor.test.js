'use strict';
// Codex A314 (auditoria de 14/12/2026) — UM NOVO REGISTRO ENTRE PAGINAS REPETIA QUANTIDADE E VALOR NO RELATORIO.
// O relatorio lia por POSICAO (range). Uma devolucao triada entre duas paginas entrava no topo e empurrava as demais: a
// ultima linha da pagina 1 voltava como a primeira da pagina 2 — as pecas e o valor dela eram somados duas vezes.
// Aqui: (1) o leitor de PRODUCAO (lib/ler-tudo.js › lerTudoPorCursor) num PostgREST de teste que filtra e ordena de
// verdade — insercao no meio, exclusao no meio, datas iguais, erro, teto; (2) o relatorio de PRODUCAO
// (lib/rotas-relatorios.js) das duas formas de tabela (GOOD: created_at; fabrica: criado_em), com a insercao no meio.
// Roda com: node test/relatorio-pagina-por-cursor.test.js
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { lerTudoPorCursor } = require('../lib/ler-tudo');
const { depoisDe } = require('../lib/fila-inteira');
const registrarRelatorios = require('../lib/rotas-relatorios');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const pedir = (porta, caminho) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: porta, path: caminho }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res({ st: r.statusCode, j: JSON.parse(b) }); } catch (e) { res({ st: r.statusCode, j: null }); } }); }).on('error', rej);
});
const T = 'tab';
const linha = (id, quando, extra) => Object.assign({ id, created_at: quando, tipo: 'aprovado', status: 'aprovado', marketplace: 'ml', shipment_id: 'S' + id, order_id: 'P' + id, produto_sku: 'SKU' + id, produto_qtd: 1, produto_valor_unit: 10 }, extra || {});
const QUATRO = () => [linha(4, '2026-12-04T10:00:00+00:00'), linha(3, '2026-12-03T10:00:00+00:00'), linha(2, '2026-12-02T10:00:00+00:00'), linha(1, '2026-12-01T10:00:00+00:00')];

(async () => {
  const pg = await subirPostgrest({ tabelas: { [T]: [] } });
  const sb = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false } });
  const semear = (linhas) => { pg.tabela(T).length = 0; pg.tabela(T).push(...linhas); };
  // a cada leitura de pagina (GET na tabela), `mexe(n)` roda ANTES da n-esima consulta ser respondida
  const aoLer = (mexe) => { let n = 0; pg.ganchos.interceptar = async ({ metodo, tabela }) => { if (metodo === 'GET' && tabela === T) { n++; if (mexe) mexe(n); } return null; }; return () => n; };
  const montarDesc = (cursor) => depoisDe(sb.from(T).select('*').order('created_at', { ascending: false }).order('id', { ascending: false }), cursor, 'created_at');
  try {
    // ═══ 1. o leitor ═══
    semear(QUATRO()); let leituras = aoLer(null);
    let r = await lerTudoPorCursor(montarDesc, { tamanho: 2 });
    ok(r.map((x) => x.id).join() === '4,3,2,1' && leituras() === 3, '  4 linhas, pagina de 2: le 2+2 e para na pagina vazia (' + r.map((x) => x.id).join() + '; ' + leituras() + ' consultas)');

    semear(QUATRO()); aoLer((n) => { if (n === 2) pg.tabela(T).push(linha(5, '2026-12-05T10:00:00+00:00')); });
    r = await lerTudoPorCursor(montarDesc, { tamanho: 2 });
    ok(r.map((x) => x.id).join() === '4,3,2,1', '⚠️ A314: registro NOVO no topo entre a pagina 1 e a 2 — cada linha sai UMA vez (por posicao vinha 4,3,3,2 e depois 1): ' + r.map((x) => x.id).join());

    semear(QUATRO()); aoLer((n) => { if (n === 2) { const t = pg.tabela(T); t.splice(t.findIndex((x) => x.id === 4), 1); } });
    r = await lerTudoPorCursor(montarDesc, { tamanho: 2 });
    ok(r.map((x) => x.id).join() === '4,3,2,1', '⚠️ A314: linha da pagina ja lida APAGADA no meio — a seguinte nao e pulada (por posicao sumia a 2): ' + r.map((x) => x.id).join());

    const MESMA = '2026-12-10T10:00:00+00:00';
    semear([5, 4, 3, 2, 1].map((id) => linha(id, MESMA))); aoLer((n) => { if (n === 2) pg.tabela(T).push(linha(6, MESMA)); });
    r = await lerTudoPorCursor(montarDesc, { tamanho: 2 });
    ok(r.map((x) => x.id).join() === '5,4,3,2,1', '⚠️ A314: cinco linhas da MESMA data (so o id desempata) e uma nova no meio — cada uma sai uma vez: ' + r.map((x) => x.id).join());

    // por id crescente (as partes das devolucoes divididas)
    semear([linha(1, MESMA), linha(2, MESMA), linha(3, MESMA), linha(5, MESMA)]); aoLer((n) => { if (n === 2) { const t = pg.tabela(T); t.splice(t.findIndex((x) => x.id === 1), 1); } });
    r = await lerTudoPorCursor((c) => { const q = sb.from(T).select('*').order('id', { ascending: true }); return c ? q.gt('id', c.id) : q; }, { tamanho: 2, campoData: null });
    ok(r.map((x) => x.id).join() === '1,2,3,5', '  por id crescente, linha apagada no meio: nenhuma pulada (' + r.map((x) => x.id).join() + ')');

    // quem monta ESQUECE o corte: pagina cheia repetida = erro, nunca laco nem lista cortada
    semear(QUATRO()); aoLer(null);
    let erro = null;
    try { await lerTudoPorCursor(() => sb.from(T).select('*').order('created_at', { ascending: false }).order('id', { ascending: false }), { tamanho: 2 }); } catch (e) { erro = e; }
    ok(erro && /repetiu a pagina inteira/.test(erro.message), '⚠️ o corte nao aplicado (pagina cheia repetida) ESTOURA: ' + (erro && erro.message));
    // erro do banco na 2a pagina: lancado, com o erro dele
    semear(QUATRO()); { let n = 0; pg.ganchos.interceptar = async ({ metodo, tabela }) => ((metodo === 'GET' && tabela === T && ++n === 2) ? { status: 500, corpo: { message: 'banco fora na pagina 2' } } : null); }
    erro = null; try { await lerTudoPorCursor(montarDesc, { tamanho: 2 }); } catch (e) { erro = e; }
    ok(erro && /banco fora na pagina 2/.test(erro.message) && erro.pagina === 1 && erro.causa, '⚠️ erro na 2a pagina ESTOURA com a mensagem do banco (nunca devolve parcial)');
    semear(QUATRO()); aoLer(null);
    erro = null; try { await lerTudoPorCursor(montarDesc, { tamanho: 2, maximo: 3 }); } catch (e) { erro = e; }
    ok(erro && /passou de 3/.test(erro.message), '  teto de seguranca estoura em vez de ler sem fim');
    // pagina CHEIA cuja ultima linha nao tem data: nao ha de onde continuar
    semear([linha(2, '2026-12-02T10:00:00+00:00'), linha(1, null)]); aoLer(null);
    erro = null; try { await lerTudoPorCursor(() => sb.from(T).select('*').order('id', { ascending: false }), { tamanho: 2 }); } catch (e) { erro = e; }
    ok(erro && /linha sem created_at\/id/.test(erro.message), '  pagina cheia com a ultima linha sem data: erro dito');
    semear([linha(1, null)]); aoLer(null);
    r = await lerTudoPorCursor(() => sb.from(T).select('*'), { tamanho: 2 });
    ok(r.length === 1, '  pagina curta sem data: coube tudo numa pagina, devolve');
    // banco que devolve TUDO de uma vez e ignora o corte (os dubles simples dos outros testes): pagina curta repetida = acabou
    semear(QUATRO()); aoLer(null);
    r = await lerTudoPorCursor(() => sb.from(T).select('*').order('id', { ascending: false }), { tamanho: 10 });
    ok(r.map((x) => x.id).join() === '4,3,2,1', '  pagina curta repetida (o corte ignorado, mas ja veio tudo): devolve cada linha uma vez');
    erro = null; try { await lerTudoPorCursor(null); } catch (e) { erro = e; }
    ok(erro instanceof TypeError, '  montar que nao e funcao: TypeError');

    // ═══ 2. o relatorio de producao, nas duas formas de tabela ═══
    for (const forma of [{ nome: 'GOOD (created_at)', colunaData: 'created_at' }, { nome: 'fabrica (criado_em)', colunaData: 'criado_em' }]) {
      const base = () => QUATRO().map((l) => { const x = Object.assign({}, l, { [forma.colunaData]: l.created_at, produto_qtd: l.id, produto_valor_unit: 10 }); if (forma.colunaData !== 'created_at') delete x.created_at; return x; });
      const app = express();
      registrarRelatorios(app, { supabase: sb, requerAdmin: (q, s, n) => n(), tabelas: { devolucoes: T, tags: 't', devolucaoTags: 'dt' }, buscarProdutos: null, colunaData: forma.colunaData, tamanhoDaPagina: 2 });
      const srv = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
      try {
        const url = '/api/admin/relatorios/devolucoes?data_inicio=2026-11-01&data_fim=2026-12-31';
        semear(base()); aoLer(null);
        const calmo = (await pedir(srv.address().port, url)).j;
        ok(calmo && calmo.ok && calmo.cards.total === 4 && calmo.cards.valorTotal === 100, '  ' + forma.nome + ': sem ninguem mexendo — 4 devolucoes, R$ 100 (' + (calmo && calmo.cards && (calmo.cards.total + ' / ' + calmo.cards.valorTotal)) + ')');
        // uma devolucao nova (dentro do periodo) entra entre a pagina 1 e a 2
        semear(base()); aoLer((n) => { if (n === 2) pg.tabela(T).push(Object.assign(linha(9, null), { created_at: undefined, [forma.colunaData]: '2026-12-05T10:00:00+00:00', produto_qtd: 7, produto_valor_unit: 10 })); });
        const j = (await pedir(srv.address().port, url)).j;
        const ids = ((j && j.devolucoes) || []).map((d) => d.id).sort().join();
        ok(j && j.ok && j.cards.total === 4 && j.cards.valorTotal === 100 && ids === '1,2,3,4',
          '⚠️ A314 ' + forma.nome + ': devolucao nova entre duas paginas — o relatorio NAO soma linha em dobro (4 devolucoes, R$ 100; por posicao a 3 entrava duas vezes: R$ 130): ' + (j && j.cards && (j.cards.total + ' / R$ ' + j.cards.valorTotal)) + ' ids ' + ids);
        // as partes de uma devolucao DIVIDIDA (grupo_triagem) tambem sao lidas pelo cursor: 3 partes, pagina de 2
        semear(base().slice(0, 3).map((l, i) => Object.assign(l, { grupo_triagem: 'g1', tipo: i === 2 ? 'problema' : 'aprovado', status: i === 2 ? 'problema' : 'aprovado' }))); aoLer(null);
        const g = (await pedir(srv.address().port, url)).j;
        ok(g && g.ok === true && g.cards.total === 1 && g.cards.totalProblema === 1, '⚠️ A314 ' + forma.nome + ': as 3 partes de uma devolucao dividida sao lidas ate o fim (pagina de 2) — 1 devolucao, com problema: ' + JSON.stringify(g && g.cards && { total: g.cards.total, prob: g.cards.totalProblema }) + (g && g.erro ? ' ' + g.erro : ''));
      } finally { srv.close(); }
    }
  } finally { pg.ganchos.interceptar = null; await pg.parar(); }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (o teste estourou): ' + ((e && e.stack) || e)); process.exit(1); });
