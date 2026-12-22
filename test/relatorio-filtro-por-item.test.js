'use strict';
// A313 (auditoria do Codex, 14/12/2026) — O FILTRO DE PRODUTO OLHA OS ITENS QUE VOLTARAM, COMO O RANKING.
//
// O ranking le os itens e resolve o SKU renomeado; o filtro consultava so o SKU principal da linha. A devolucao com A e B
// aparecia no ranking de B e sumia ao filtrar B. E a tabela/planilha punham o total no 1o produto.
//
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao):
//   R1 problema: ALFA 1 × R$ 10 + BETA 1 × R$ 30 (o SKU da linha e ALFA)
//   R2 aprovado: itens com o SKU da VENDA (CANT, renomeado pra CNOV), 2 × R$ 7; a linha ja esta com CNOV
//   R3 aprovado ANTIGO (sem a lista de itens), linha ainda com CANT, 1 × R$ 7
//   R4 aprovado: DELTA 1 × R$ 5 (controle)
//   R5 aprovado ANTIGO (sem a lista), linha ja regravada com CNOV, 1 × R$ 7 — so o de-para liga o nome antigo a ela
// Roda com: node test/relatorio-filtro-por-item.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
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
    // os dados entram ANTES do servidor subir (o de-para fica em cache)
    for (const [i, e] of EMPRESAS.entries()) {
      const T = 'devolucoes' + e.sufixo, x = e.nome.toUpperCase();
      e.sku = { A: 'ALFA-' + x, B: 'BETA-' + x, CANT: 'CANT-' + x, CNOV: 'CNOV-' + x, D: 'DELTA-' + x };
      const ins = (n, tipo, sku, qtd, preco, itens) => { const l = e.linha(tipo); pg.sql(`insert into public.${T} (tipo, status, shipment_id, order_id, produto_sku, produto_titulo, produto_qtd, produto_valor_unit, itens_devolvidos, ${e.data}) values (`
        + [lit(l.tipo), lit(l.status), lit('62' + i + '000000' + n), lit('32000' + i + '00000' + n), lit(sku), lit('Produto ' + sku), qtd, preco, itens ? lit(JSON.stringify(itens)) + '::jsonb' : 'null', lit('2026-12-1' + n + 'T12:00:00Z')].join(', ') + ')'); };
      ins(1, 'problema', e.sku.A, 2, 10, [{ sku: e.sku.A, titulo: 'Alfa', qtd: 1, valor_unit: 10 }, { sku: e.sku.B, titulo: 'Beta', qtd: 1, valor_unit: 30 }]);
      ins(2, 'aprovado', e.sku.CNOV, 2, 7, [{ sku: e.sku.CANT, titulo: 'C', qtd: 2, valor_unit: 7 }]);
      ins(3, 'aprovado', e.sku.CANT, 1, 7, null);
      ins(4, 'aprovado', e.sku.D, 1, 5, [{ sku: e.sku.D, titulo: 'Delta', qtd: 1, valor_unit: 5 }]);
      ins(5, 'aprovado', e.sku.CNOV, 1, 7, null);
      pg.sql(`insert into public.sku_depara${e.sufixo} (sku_antigo, sku_atual) values (${lit(e.sku.CANT)}, ${lit(e.sku.CNOV)})`);
    }
    s = await subir({ env, tetoMs: 60000 });
    ok(s.subiu, '⚠️ o server.js subiu falando com o PostgREST de verdade' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');

    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const rl = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const dono = ((rl.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
      const rel = async (sku) => json(await s.pedir(e.rota + '/api/admin/relatorios/devolucoes' + (sku ? '?produto_sku=' + encodeURIComponent(sku) : ''), { cookie: dono })) || {};
      const resumo = (j) => { const c = j.cards || {}; return JSON.stringify({ linhas: (j.devolucoes || []).length, total: c.total, unidades: c.totalUnidades, valor: c.valorTotal, skus: (j.rankingSKUs || []).map((x) => x.sku + '×' + x.qtde_total) }); };
      // a soma financeira e UMA: cards = ranking = linhas
      const fecha = (j) => { const c = j.cards || {}; const rk = (j.rankingSKUs || []).reduce((t, x) => t + Number(x.valor_total || 0), 0); const ln = (j.devolucoes || []).reduce((t, d) => t + Number(d.valor_devolvido || 0), 0);
        const un = (j.devolucoes || []).reduce((t, d) => t + (d.itens_relatorio || []).reduce((a, it) => a + it.qtd, 0), 0);
        return Math.abs(rk - c.valorTotal) < 0.005 && Math.abs(ln - c.valorTotal) < 0.005 && un === c.totalUnidades; };
      const itens = (d) => (d.itens_relatorio || []).map((it) => it.sku + '×' + it.qtd + '@' + it.valor_unit).join(' + ');

      const tudo = await rel();
      ok(tudo.ok === true && (tudo.devolucoes || []).length === 5 && tudo.cards.valorTotal === 73 && tudo.cards.totalUnidades === 7 && fecha(tudo), '  sem filtro: 5 linhas, 7 unidades, R$ 73, e a soma fecha entre cards, ranking e linhas — ' + resumo(tudo));
      const r1 = (tudo.devolucoes || []).find((d) => d.produto_sku === e.sku.A) || {};
      ok(itens(r1) === e.sku.A + '×1@10 + ' + e.sku.B + '×1@30', '⚠️ A313 ' + e.nome + ': a linha com dois produtos sai com a composicao produto a produto (' + itens(r1) + ')');
      const r2 = (tudo.devolucoes || []).find((d) => d.produto_qtd === 2 && d.produto_sku === e.sku.CNOV) || {};
      ok(itens(r2) === e.sku.CNOV + '×2@7', '  o item gravado com o SKU da venda sai com o SKU atual (' + itens(r2) + ')');

      const b = await rel(e.sku.B);
      ok((b.devolucoes || []).length === 1 && b.cards.total === 1, '⚠️ A313 ' + e.nome + ': filtrar o 2o produto (BETA) acha a devolucao — devolvia zero: ' + resumo(b));
      ok(b.cards.totalUnidades === 1 && b.cards.valorTotal === 30 && itens((b.devolucoes || [])[0] || {}) === e.sku.B + '×1@30' && fecha(b), '⚠️ A313 ' + e.nome + ': e recupera UMA unidade dele, R$ 30 (nao a devolucao inteira) — ' + resumo(b));
      ok((b.rankingSKUs || []).length === 1 && b.rankingSKUs[0].sku === e.sku.B && (b.rankingProblemas || []).length === 1, '  o ranking do filtro so tem o BETA');

      const a = await rel(e.sku.A);
      ok((a.devolucoes || []).length === 1 && a.cards.totalUnidades === 1 && a.cards.valorTotal === 10 && fecha(a), '⚠️ A313 ' + e.nome + ': filtrar o 1o produto (ALFA) conta so ele: 1 unidade, R$ 10 (dava 2 unidades) — ' + resumo(a));

      for (const [termo, qual] of [[e.sku.CANT, 'o SKU ANTIGO'], [e.sku.CNOV, 'o SKU novo'], [e.sku.CNOV.toLowerCase().slice(0, 8), 'um pedaco do novo, em minuscula']]) {
        const c = await rel(termo);
        ok((c.devolucoes || []).length === 3 && c.cards.totalUnidades === 4 && c.cards.valorTotal === 28 && fecha(c) && (c.rankingSKUs || []).length === 1 && c.rankingSKUs[0].sku === e.sku.CNOV,
          '⚠️ A313 ' + e.nome + ': filtrar por ' + qual + ' (' + termo + ') acha as tres — gravada com o nome da venda, antiga e ja regravada —, 4 unidades, R$ 28, num SKU so — ' + resumo(c));
      }
      // um PEDACO do nome antigo: o de-para nao resolve pedaco — acha quem guarda o nome da venda (o item e a linha antiga)
      const ped = await rel(e.sku.CANT.slice(0, 7));
      ok((ped.devolucoes || []).length === 2 && ped.cards.totalUnidades === 3 && ped.cards.valorTotal === 21 && fecha(ped), '⚠️ A313 ' + e.nome + ': um pedaco do nome ANTIGO acha as que guardam o nome da venda (2 linhas, 3 unidades) — ' + resumo(ped));
      const nada = await rel('NAO-EXISTE-' + e.nome);
      ok(nada.ok === true && (nada.devolucoes || []).length === 0 && nada.cards.total === 0 && nada.cards.valorTotal === 0, '  produto que nao existe: zero linhas');
      const comum = await rel('-' + e.nome.toUpperCase());
      ok((comum.devolucoes || []).length === 5 && comum.cards.valorTotal === 73 && fecha(comum), '  termo que casa com todos: as 5 linhas inteiras, R$ 73');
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
  console.log(falhas === 0 ? '\n✅ o filtro de produto olha os itens que voltaram' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
