'use strict';
// 25/12/2026 — ESTE PEDIDO PASSOU NA TRIAGEM? (lib/triagem-do-pedido.js). O dono, das vendas canceladas no Magalu:
// "ver tb se passaram na triagem do devoluções". O DRE (Mover) pergunta pelo numero do pedido, nao pela NF de devolucao.
// Executa a rota DE PRODUCAO com um Supabase de mentira. Protege:
//   1. a chave (403 sem consultar o banco), a empresa e as listas (400);  2. cada empresa le a tabela dela;
//   3. acha pelo pedido do marketplace OU pelo do Bling, sem repetir o card;  4. o caminho, a estornada sem retorno, o
//   excluido e o card antigo;  5. nada de cliente, produto ou valor;  6. falha do banco: 500, nunca "sem triagem".
// Roda com: node test/triagem-do-pedido.test.js
const http = require('http'), express = require('express');
const TP = require('../lib/triagem-do-pedido');
const { obterEmpresa } = require('../lib/empresas');
const marcadores = require('../lib/marcadores-estornada');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const igual = (a, b, o) => ok(JSON.stringify(a) === JSON.stringify(b), o + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' — veio ' + JSON.stringify(a)));
const CHAVE = 'chave-do-servico-de-teste-0123456789';

function banco(linhas, erroNaPagina = 0) {
  const cx = { pedidos: [], paginas: 0 };
  cx.cliente = { from: (tabela) => ({ select: (colunas) => ({ in(coluna, valores) {
    cx.pedidos.push({ tabela, colunas, coluna, valores });
    const l = linhas.filter((x) => valores.includes(String(x[coluna])));
    const q = { order: () => q, range: async (a, b) => (++cx.paginas === erroNaPagina ? { data: null, error: { message: 'caiu ' + CHAVE } } : { data: l.slice(a, b + 1), error: null }) };
    return q;
  } }) }) };
  return cx;
}
async function chamar(cx, corpo, chave, extra) {
  const res = { st: 200, o: null, status(c) { this.st = c; return this; }, json(o) { this.o = o; return this; } };
  await TP.criarRota(Object.assign({ supabase: () => cx.cliente, adminKey: () => CHAVE, obterEmpresa }, extra))({ headers: chave === undefined ? {} : { 'x-admin-key': chave }, body: corpo }, res);
  return res;
}
const card = (pedido, pedido_bling, caminho, sem_chegada, nf_devolucao) => ({ pedido, pedido_bling, caminho, sem_chegada: !!sem_chegada, nf_devolucao: nf_devolucao || null });

(async () => {
  // ── 1 e 2. a porta e a tabela
  {
    const cx = banco([]), bom = { empresa: 'good', pedidos: ['1500000000000001'] };
    for (const ch of [undefined, '', 'errada', CHAVE + 'x']) ok((await chamar(cx, bom, ch)).st === 403, '⚠️ chave ' + JSON.stringify(ch) + ': 403');
    ok((await chamar(cx, bom, '', { adminKey: () => '' })).st === 403, '⚠️ servico sem chave configurada: 403');
    for (const c of [{ pedidos: ['1500'] }, { empresa: 'x', pedidos: ['1500'] }, { empresa: 'good' }, { empresa: 'good', pedidos: [], pedidos_bling: [] }, { empresa: 'good', pedidos: 'x' }, { empresa: 'good', pedidos: ['a,b)c'] }, { empresa: 'good', pedidos: [{}] },
      { empresa: 'good', pedidos: ['1500'], pedidos_bling: ['12a'] }, { empresa: 'good', pedidos: Array.from({ length: 201 }, (_, i) => String(1500 + i)) }, null]) ok((await chamar(cx, c, CHAVE)).st === 400, '  ' + String(JSON.stringify(c)).slice(0, 60) + ': 400');
    ok(cx.pedidos.length === 0, '⚠️ nada disso chegou ao banco');
    for (const emp of ['good', 'ambtotal', 'girassol']) { const c = banco([]); await chamar(c, Object.assign({}, bom, { empresa: emp }), CHAVE); igual(c.pedidos.map((p) => [p.tabela, p.coluna]), [[obterEmpresa(emp).tabelas.devolucoes, 'order_id']], '⚠️ ' + emp + ' le a tabela dela'); }
  }
  // ── 3 a 5. os cards
  {
    const cx = banco([
      { id: 1, order_id: '1500000000000001', pedido_bling_numero: '9001', tipo: 'aprovado', nf_devolucao_numero: 131176, buyer_nome: 'Fulana', produto_sku: 'LUM1', produto_valor_unit: 77 },
      { id: 2, order_id: 'LU-1500000000000002', pedido_bling_numero: null, tipo: 'devolucao', status: 'problema' },
      { id: 3, order_id: null, pedido_bling_numero: '9003', tipo: 'aprovado', problema_descricao: marcadores.montarDescricao({ entrada_estoque: false, marketplace: 'magalu' }) },
      { id: 4, order_id: '1500000000000004', tipo: 'devolucao', status: 'concluido' },
      { id: 5, order_id: '1500000000000005', tipo: 'problema', estado_atual: '[REGISTRO EXCLUIDO em 20/12] duplicado' },
      { id: 6, order_id: '1500000000000099', tipo: 'aprovado' },
    ]);
    const r = await chamar(cx, { empresa: 'good', pedidos: ['1500000000000001', 'LU-1500000000000001', '1500000000000002', 'LU-1500000000000002', '1500000000000004', '1500000000000005', '1500000000000008'], pedidos_bling: ['9001', 9003] }, CHAVE);
    igual(r.o, { ok: true, cards: [card('1500000000000001', '9001', 'aprovado', false, '131176'), card('LU-1500000000000002', null, 'problema'), card('1500000000000004', null, null), card(null, '9003', 'aprovado', true)] },
      '⚠️ pelo pedido ou pelo Bling, um card uma vez so; excluido e pedido sem card nao vem; o concluido antigo sem prova e null; a estornada sem retorno diz que nao chegou');
    ok(!/Fulana|LUM1|77/.test(JSON.stringify(r.o)) && !/buyer|sku|valor/.test(TP.COLUNAS), '⚠️ nada de cliente, produto ou valor — nem pedido ao banco');
    const m = banco(Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, order_id: '1500000000000001', tipo: 'aprovado' })));
    ok((await chamar(m, { empresa: 'good', pedidos: ['1500000000000001'] }, CHAVE)).o.cards.length === 1500, '  le todas as paginas');
  }
  // ── 6. as falhas
  {
    const l = [{ id: 1, order_id: '1500000000000001', pedido_bling_numero: '9001', tipo: 'aprovado' }], b = { empresa: 'good', pedidos: ['1500000000000001'], pedidos_bling: ['9001'] };
    for (const [cx, extra, o] of [[banco(l, 1), {}, 'o banco caiu'], [banco(l, 2), {}, 'caiu na 2a consulta (a do Bling)'], [banco(l), { supabase: () => null }, 'sem banco']]) {
      const r = await chamar(cx, b, CHAVE, extra); ok(r.st === 500 && !r.o.cards && !JSON.stringify(r.o).includes(CHAVE), '⚠️ ' + o + ': 500, nunca "sem triagem", e sem o erro cru');
    }
  }
  // ── a rota no servidor: a linha DO server.js, num express de verdade
  {
    const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8'), linha = /app\.post\('\/api\/interno\/triagem-do-pedido'[\s\S]*?\n\}\)\);/.exec(srv);
    ok(!!linha, '  server.js monta a rota');
    const app = express(), cx = banco([{ id: 1, order_id: '1500000000000001', tipo: 'aprovado' }]);
    if (linha) new Function('app', 'express', 'require', 'supabase', 'ADMIN_KEY', linha[0])(app, express, (n) => require(n.replace('./lib/', '../lib/')), cx.cliente, CHAVE);
    const s = await new Promise((k) => { const x = app.listen(0, '127.0.0.1', () => k(x)); });
    const r = await fetch('http://127.0.0.1:' + s.address().port + '/api/interno/triagem-do-pedido', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-key': CHAVE }, body: JSON.stringify({ empresa: 'girassol', pedidos: ['1500000000000001'] }) });
    igual([r.status, r.status === 200 ? await r.json() : null], [200, { ok: true, cards: [card('1500000000000001', null, 'aprovado')] }], '⚠️ por HTTP, com a linha do server.js');
    s.close();
  }
  console.log(falhas === 0 ? '\n✅ o DRE fica sabendo se o pedido cancelado passou na triagem' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
