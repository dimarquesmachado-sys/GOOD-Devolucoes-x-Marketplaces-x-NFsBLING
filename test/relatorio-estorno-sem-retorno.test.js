'use strict';
// A317 (auditoria do Codex, 14/12/2026) — O ESTORNO SEM RETORNO NAO E DEVOLUCAO RECEBIDA.
//
// O card das estornadas sem retorno nasce "aprovado" so pra viabilizar o rascunho da nota (lib/marcadores-estornada.js):
// ninguem bipou, a mercadoria pode nem ter voltado. O relatorio contava esse card como devolucao aprovada e somava as
// pecas e o valor: com 3 unidades triadas, registrar um estorno de 1 levava o total pra 4 e as aprovadas de 0 pra 1.
//
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao): 3 unidades triadas com
// problema + 1 estorno sem retorno de 1 unidade (a descricao montada pela peca de PRODUCAO).
// Roda com: node test/relatorio-estorno-sem-retorno.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
const marcadores = require('../lib/marcadores-estornada');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
const lit = (v) => (v == null ? 'null' : "'" + String(v).replace(/'/g, "''") + "'");

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao', data: 'created_at', linha: (t) => ({ tipo: t, status: 'pendente' }) },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb', data: 'criado_em', linha: (t) => ({ tipo: 'devolucao', status: t }) },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', data: 'criado_em', linha: (t) => ({ tipo: 'devolucao', status: t }) },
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

    for (const [i, e] of EMPRESAS.entries()) {
      console.log('\n── ' + e.nome);
      const T = 'devolucoes' + e.sufixo, P = 'PROD-' + e.nome.toUpperCase(), Q = 'OUTRO-' + e.nome.toUpperCase();
      const ins = (n, tipo, sku, qtd, preco, descricao) => { const l = e.linha(tipo); pg.sql(`insert into public.${T} (tipo, status, shipment_id, order_id, produto_sku, produto_titulo, produto_qtd, produto_valor_unit, problema_descricao, marketplace, ${e.data}) values (`
        + [lit(l.tipo), lit(l.status), lit('63' + i + '000000' + n), lit('33000' + i + '00000' + n), lit(sku), lit('Produto ' + sku), qtd, preco, lit(descricao), lit('ml'), lit('2026-12-1' + n + 'T12:00:00Z')].join(', ') + ')'); };
      const rl = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const dono = ((rl.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
      const rel = async (qs) => json(await s.pedir(e.rota + '/api/admin/relatorios/devolucoes' + (qs || ''), { cookie: dono })) || {};
      const resumo = (j) => { const c = j.cards || {}; return JSON.stringify({ total: c.total, aprovado: c.totalAprovado, problema: c.totalProblema, unidades: c.totalUnidades, valor: c.valorTotal, estornos: c.estornosSemRetorno, linhas: (j.devolucoes || []).length }); };

      ins(1, 'problema', P, 3, 10, '[Reportado por Fulano] riscado');
      const antes = await rel();
      ok(antes.cards.total === 1 && antes.cards.totalUnidades === 3 && antes.cards.totalAprovado === 0 && antes.cards.valorTotal === 30 && antes.cards.estornosSemRetorno.registros === 0,
        '  3 unidades triadas (com problema): 1 devolucao, 3 unidades, R$ 30, nenhum estorno — ' + resumo(antes));

      // o estorno sem retorno de 1 unidade: o card que o painel cria, com a descricao da peca de producao
      ins(2, 'aprovado', Q, 1, 50, marcadores.montarDescricao({ entrada_estoque: false, marketplace: 'ml', chave_caso: 'caso-' + i }));
      const dep = await rel(), c = dep.cards || {};
      ok(c.totalUnidades === 3 && c.total === 1, '⚠️ A317 ' + e.nome + ': continuam 3 unidades recebidas em 1 devolucao (ia pra 4 unidades e 2 devolucoes) — ' + resumo(dep));
      ok(c.totalAprovado === 0 && c.totalProblema === 1 && c.percentualProblema === 100, '⚠️ A317 ' + e.nome + ': as aprovadas seguem em ZERO (o estorno contava como 1 aprovada) — ' + c.totalAprovado);
      ok(c.valorTotal === 30 && c.totalSKUsUnicos === 1, '⚠️ A317 ' + e.nome + ': o valor devolvido e os SKUs nao levam o estorno (R$ ' + c.valorTotal + ', ' + c.totalSKUsUnicos + ' SKU)');
      ok(c.estornosSemRetorno && c.estornosSemRetorno.registros === 1 && c.estornosSemRetorno.unidades === 1 && c.estornosSemRetorno.valor === 50, '⚠️ A317 ' + e.nome + ': o estorno aparece no indicador PROPRIO: 1 registro, 1 unidade, R$ 50 — ' + JSON.stringify(c.estornosSemRetorno));
      ok((dep.devolucoes || []).length === 1 && c.registros === 1 && !(dep.devolucoes || []).some((d) => d.produto_sku === Q) && !(dep.rankingSKUs || []).some((x) => x.sku === Q), '⚠️ A317 ' + e.nome + ': e nao entra na lista nem no ranking de produtos');
      ok(((dep.porMarketplace || []).reduce((t, x) => t + x.total, 0)) === 1 && ((dep.porFuncionario || []).reduce((t, x) => t + x.total, 0)) === 1, '  nem no "por canal" e no "por funcionario"');

      // os filtros valem pro indicador tambem
      const ap = (await rel('?tipo=aprovado')).cards;
      ok(ap.total === 0 && ap.totalAprovado === 0 && ap.estornosSemRetorno.registros === 1, '⚠️ A317 ' + e.nome + ' filtro "aprovadas": nenhuma devolucao aprovada; o estorno segue so no indicador — ' + JSON.stringify({ total: ap.total, aprovado: ap.totalAprovado, estornos: ap.estornosSemRetorno }));
      const pr = (await rel('?tipo=problema')).cards;
      ok(pr.total === 1 && pr.estornosSemRetorno.registros === 0, '  filtro "problemas": a devolucao de verdade, e nenhum estorno');
      const sk = (await rel('?produto_sku=' + encodeURIComponent(P))).cards;
      ok(sk.totalUnidades === 3 && sk.estornosSemRetorno.registros === 0, '  filtro pelo produto triado: 3 unidades, e o estorno (de outro produto) fora do indicador');
      const fora = (await rel('?data_inicio=2026-12-11&data_fim=2026-12-11')).cards;
      ok(fora.total === 1 && fora.estornosSemRetorno.registros === 0, '  periodo sem o dia do estorno: o indicador zera');

      // a fila fiscal (o painel) nao muda: o card do estorno continua la, pra gerar o rascunho
      const fila = json(await s.pedir(e.rota + '/api/admin/devolucoes', { cookie: dono })) || {};
      const cardEst = (fila.aprovadas || []).find((d) => d.produto_sku === Q);
      ok(cardEst && cardEst.so_rascunho === true, '⚠️ A317 ' + e.nome + ': a fila fiscal preserva o card do estorno (so rascunho), como antes');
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
  console.log(falhas === 0 ? '\n✅ o estorno sem retorno fica num indicador proprio, fora das devolucoes recebidas' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
