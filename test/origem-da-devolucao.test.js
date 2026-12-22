'use strict';
// 21/12/2026 — DE ONDE VEIO A NF DE DEVOLUÇÃO (lib/origem-da-devolucao.js).
// O dono, no 🚚 A guardar do WMS: "colocar o nome do cliente, alguma informação da origem tipo marketplace ...
// NF de venda original, número do pedido". O Mover pergunta a este serviço pelo id da NF de devolução no Bling.
//
// O que este teste protege (executando a rota DE PRODUÇÃO com um Supabase de mentira):
//   1. sem a chave do serviço (ou com a errada), 403 — e o banco nem é consultado;
//   2. cada empresa lê a tabela DELA (do lib/empresas de produção); a desconhecida é 400;
//   3. ids inválidos são 400 antes do banco;
//   4. a resposta traz só os campos combinados (nada de documento/id do comprador), uma linha por origem
//      diferente, o campo que falta como null e o canal corrigido pelo número do pedido;
//   5. banco fora do ar / erro do banco: 500 — nunca "sem origem".
//
// Roda com: node test/origem-da-devolucao.test.js

const fs = require('fs');
const path = require('path');
const OD = require('../lib/origem-da-devolucao');
const { obterEmpresa } = require('../lib/empresas');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const igual = (a, b, o) => ok(JSON.stringify(a) === JSON.stringify(b), o + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' — veio ' + JSON.stringify(a)));

const CHAVE = 'chave-do-servico-de-teste-0123456789';
function banco(linhas, erro) {
  const cx = { pedidos: [] };
  cx.cliente = { from(tabela) { return { select(colunas) { return { in: async (coluna, ids) => { cx.pedidos.push({ tabela, colunas, coluna, ids });
    return erro ? { data: null, error: { message: 'caiu' } } : { data: linhas.filter((l) => ids.includes(String(l.nf_devolucao_id_bling))), error: null }; } }; } }; } };
  return cx;
}
async function chamar(rota, corpo, chave) {
  const res = { st: 200, o: null, status(c) { this.st = c; return this; }, json(o) { this.o = o; return this; } };
  await rota({ headers: chave === undefined ? {} : { 'x-admin-key': chave }, body: corpo }, res);
  return res;
}

(async () => {
  const LINHAS = [
    { nf_devolucao_id_bling: '111', marketplace: 'ml', order_id: '2000012345678901', pedido_bling_numero: '5521', nf_numero: '082001', nf_serie: '1', buyer_nome: '  Maria da Silva  ', buyer_id: '999', nf_chave: 'X' },
    { nf_devolucao_id_bling: '111', marketplace: 'ml', order_id: '2000012345678901', pedido_bling_numero: '5521', nf_numero: '082001', nf_serie: '1', buyer_nome: 'Maria da Silva' },
    { nf_devolucao_id_bling: '111', marketplace: 'shopee', order_id: '2612AAA', pedido_bling_numero: '', nf_numero: '082002', nf_serie: null, buyer_nome: 'João' },
    { nf_devolucao_id_bling: '222', marketplace: 'mercadolivre', order_id: '702-1234567-1234567', pedido_bling_numero: null, nf_numero: null, nf_serie: null, buyer_nome: null },
    { nf_devolucao_id_bling: null, marketplace: 'ml', order_id: '1' },
  ];
  let b = banco(LINHAS);
  const rota = OD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa });

  // 1. a chave
  for (const [chave, nome] of [[undefined, 'sem a chave'], ['', 'chave vazia'], ['errada', 'chave errada'], [CHAVE + 'x', 'chave com sobra'], [CHAVE.slice(0, -1), 'chave cortada']]) {
    const r = await chamar(rota, { empresa: 'good', ids: ['111'] }, chave);
    igual([r.st, r.o], [403, { ok: false }], nome + ': 403');
  }
  ok(b.pedidos.length === 0, 'sem a chave, o banco nem é consultado');
  const semChaveNoServico = OD.criarRota({ supabase: () => b.cliente, adminKey: () => '', obterEmpresa });
  igual([(await chamar(semChaveNoServico, { empresa: 'good', ids: ['111'] }, '')).st, b.pedidos.length], [403, 0], 'o serviço sem ADMIN_KEY não abre pra chave vazia');

  // 2. a tabela de cada empresa
  for (const emp of ['good', 'ambtotal', 'girassol']) {
    b = banco(LINHAS);
    const r = await chamar(OD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa }), { empresa: emp, ids: ['111'] }, CHAVE);
    igual([r.st, b.pedidos.map((p) => [p.tabela, p.coluna, p.colunas])], [200, [[obterEmpresa(emp).tabelas.devolucoes, 'nf_devolucao_id_bling', OD.COLUNAS]]], emp + ': lê a tabela dela, pelo id da NF de devolução');
  }
  igual(['good', 'ambtotal', 'girassol'].map((e) => obterEmpresa(e).tabelas.devolucoes), ['devolucoes', 'devolucoes_amb', 'devolucoes_girassol'], 'as três tabelas são diferentes');
  b = banco(LINHAS);
  const rota2 = OD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa });
  for (const emp of ['outra', '', null, undefined, 7, { a: 1 }]) {
    const r = await chamar(rota2, { empresa: emp, ids: ['111'] }, CHAVE);
    igual([r.st, r.o], [400, { ok: false, erro: 'empresa desconhecida' }], 'empresa ' + JSON.stringify(emp) + ': 400');
  }

  // 3. os ids
  for (const ids of [undefined, null, '111', [], ['12a'], ['111', ''], [null], [{ a: 1 }], ['1 or 1=1'], Array.from({ length: OD.MAX_IDS + 1 }, (_, i) => String(i + 1))]) {
    const r = await chamar(rota2, { empresa: 'good', ids }, CHAVE);
    igual([r.st, r.o && r.o.ok], [400, false], 'ids ' + String(JSON.stringify(ids)).slice(0, 40) + ': 400');
  }
  ok(b.pedidos.length === 0, 'empresa ou ids inválidos: o banco nem é consultado');
  igual((await chamar(rota2, null, CHAVE)).st, 400, 'sem corpo: 400');

  // 4. a resposta
  let r = await chamar(rota2, { empresa: 'good', ids: ['111', 222, '333', '111'] }, CHAVE);
  igual(b.pedidos[0].ids, ['111', '222', '333'], 'os ids vão limpos e sem repetição');
  igual([r.st, r.o], [200, { ok: true, origens: {
    111: [{ marketplace: 'ml', pedido: '2000012345678901', pedido_bling: '5521', nf_venda: '082001', nf_venda_serie: '1', cliente: 'Maria da Silva' },
      { marketplace: 'shopee', pedido: '2612AAA', pedido_bling: null, nf_venda: '082002', nf_venda_serie: null, cliente: 'João' }],
    222: [{ marketplace: 'amazon', pedido: '702-1234567-1234567', pedido_bling: null, nf_venda: null, nf_venda_serie: null, cliente: null }] } }],
    'uma linha por origem diferente (a repetida não dobra); o que falta é null; o canal antigo "mercadolivre" com pedido da Amazon sai corrigido; o id sem triagem (333) não vem');
  ok(!/buyer_id|999|nf_chave/.test(JSON.stringify(r.o)), 'nada além do combinado (sem id do comprador, sem chave da NF)');
  ok(!/buyer_id|documento|cpf|endereco|telefone/i.test(OD.COLUNAS), 'as colunas pedidas ao banco não incluem documento, endereço, telefone nem id do comprador');
  r = await chamar(rota2, { empresa: 'good', ids: ['999'] }, CHAVE);
  igual([r.st, r.o], [200, { ok: true, origens: {} }], 'nenhuma triagem: lista vazia (não é erro)');

  // 5. o banco que não responde
  r = await chamar(OD.criarRota({ supabase: () => null, adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['111'] }, CHAVE);
  igual([r.st, r.o], [500, { ok: false, erro: 'Supabase nao configurado' }], 'sem Supabase: 500');
  r = await chamar(OD.criarRota({ supabase: () => banco(LINHAS, true).cliente, adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['111'] }, CHAVE);
  igual([r.st, r.o], [500, { ok: false, erro: 'nao consegui ler as triagens' }], 'erro do banco: 500 (nunca "sem origem"), sem repetir a mensagem do banco');
  r = await chamar(OD.criarRota({ supabase: () => ({ from() { throw new Error('boom'); } }), adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['111'] }, CHAVE);
  igual(r.st, 500, 'o cliente que estoura: 500');
  r = await chamar(OD.criarRota({ supabase: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: null, error: null }) }) }) }), adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['111'] }, CHAVE);
  igual(r.st, 500, 'resposta sem lista: 500');

  // a rota está ligada no servidor, dentro do espaço do serviço (/api/interno), com a peça de produção
  const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  ok(SRV.includes("app.post('/api/interno/origem-da-devolucao', express.json({ limit: '50kb' }), require('./lib/origem-da-devolucao').criarRota({"), 'o server.js liga a rota em /api/interno com a peça de produção');
  ok(SRV.includes("supabase: () => supabase, adminKey: () => ADMIN_KEY, obterEmpresa: (chave) => require('./lib/empresas').obterEmpresa(chave),"), 'com o Supabase, a ADMIN_KEY e as empresas do serviço');

  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S)' : '\n=== tudo certo');
  process.exit(falhas ? 1 : 0);
})();
