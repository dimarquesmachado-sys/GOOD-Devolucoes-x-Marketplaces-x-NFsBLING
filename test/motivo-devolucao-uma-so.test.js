'use strict';
// Codex A350 (24/12/2026) — a classificacao do motivo da devolucao e UMA so (lib/motivo-devolucao.js) nas tres empresas.
// Eram tres copias (server.js, admin-helpers-AMB.js, ml-motivo-AMB.js). Este teste:
//   1. fixa o resultado das regras, entrada por entrada (os valores sao os de antes da unificacao);
//   2. passa as mesmas entradas pelos consumidores REAIS da fabrica e exige a mesma resposta e a mesma soma por tipo;
//   3. impede que uma copia volte (varre os .js de producao).
// Roda com: node test/motivo-devolucao-uma-so.test.js
require('./_fonte-fabrica');   // o app-AMB.js e lido junto dos pedacos dele (regra do fabrica-fonte-unica)
const fs = require('fs');
const path = require('path');
const RAIZ = path.join(__dirname, '..');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const { classificarMotivoDevolucao } = require('../lib/motivo-devolucao');

const FRAUDE = 'fraud_risk_detected';
// [nome, order, shipment, tipo, reclamacao_id, risco_fraude, bloqueado_pelo_ml]
const CASOS = [
  ['cancelamento por envio nao entregue', { cancel_detail: { code: 'shipment_not_delivered' } }, null, 'nao_entregue', null, false, false],
  ['cancelamento do grupo shipment', { cancel_detail: { group: 'shipment' } }, null, 'nao_entregue', null, false, false],
  ['envio not_delivered', {}, { status: 'not_delivered' }, 'nao_entregue', null, false, false],
  ['envio devolvido (substatus returned)', {}, { status: 'shipped', substatus: 'returned' }, 'nao_entregue', null, false, false],
  ['tag not_delivered', { tags: ['not_delivered'] }, null, 'nao_entregue', null, false, false],
  ['tag not_delivered JUNTO com delivered: foi entregue', { tags: ['not_delivered', 'delivered'] }, { status: 'delivered' }, 'devolucao_simples', null, false, undefined],
  ['nao entregue com fraude: foi o ML que bloqueou, sem alerta', { tags: [FRAUDE] }, { status: 'not_delivered' }, 'nao_entregue', null, false, true],
  ['nao entregue E com reclamacao: vale o nao entregue', { mediations: [{ id: 9 }] }, { status: 'not_delivered' }, 'nao_entregue', null, false, false],
  ['reclamacao', { mediations: [{ id: 501 }, { id: 502 }] }, { status: 'delivered' }, 'reclamacao', '501', false, undefined],
  ['reclamacao com fraude: alerta', { tags: [FRAUDE], mediations: [{ id: 7 }] }, { status: 'delivered' }, 'reclamacao', '7', true, undefined],
  ['cancelamento do grupo mediations sem a reclamacao na lista', { cancel_detail: { group: 'mediations' }, mediations: [] }, null, 'reclamacao', null, false, undefined],
  ['sem motivo nenhum', {}, null, 'devolucao_simples', null, false, undefined],
  ['sem motivo, com fraude: alerta', { tags: [FRAUDE] }, { status: 'delivered' }, 'devolucao_simples', null, true, undefined],
  ['mediations torto (nao e lista)', { mediations: 'x' }, {}, 'devolucao_simples', null, false, undefined],
];
const TITULO = { nao_entregue: '🚫 O cliente NUNCA recebeu este produto', reclamacao: '⚠️ O cliente ABRIU RECLAMAÇÃO', devolucao_simples: '📦 Devolução sem reclamação registrada' };
const soma = (f) => { const s = {}; for (const c of CASOS) { const t = f(c[1], c[2]).tipo; s[t] = (s[t] || 0) + 1; } return JSON.stringify(s); };

// 1. as regras
ok(classificarMotivoDevolucao(null, { status: 'not_delivered' }) === null, 'sem o pedido, sem motivo (null — nao inventa)');
for (const [nome, order, ship, tipo, recl, risco, bloq] of CASOS) {
  const m = classificarMotivoDevolucao(order, ship);
  ok(m.tipo === tipo && m.titulo === TITULO[tipo] && m.reclamacao_id === recl && m.risco_fraude === risco && m.bloqueado_pelo_ml === bloq && !!m.detalhe && /^#[0-9a-f]{6}$/.test(m.cor), nome + ' → ' + tipo + ' (' + JSON.stringify([m.tipo, m.reclamacao_id, m.risco_fraude, m.bloqueado_pelo_ml]) + ')');
}
ok(/bloqueou este envio/.test(classificarMotivoDevolucao({ tags: [FRAUDE] }, { status: 'not_delivered' }).detalhe) && /recusa, endereço/.test(classificarMotivoDevolucao({}, { status: 'not_delivered' }).detalhe), '  o texto do nao entregue diz se foi o ML que bloqueou');

// 2. os consumidores da fabrica, montados como a producao monta
const nada = async () => ({ ok: false });
const doBipe = require('../amb-devolucoes/lib-AMB/admin-helpers-AMB')({ chamarBling: nada, chamarML: nada, buscarNFePorId: nada, buscarPedidoPorId: nada, sleep: nada, rotulo: 'TESTE' }).classificarMotivoDevolucao;
const doCard = require('../amb-devolucoes/lib-AMB/ml-motivo-AMB').criar({ PREFIXO_ENV: 'AMB_', clienteMl: { chamarML: nada } }).classificar;
const iguais = (f) => CASOS.every((c) => JSON.stringify(f(c[1], c[2])) === JSON.stringify(classificarMotivoDevolucao(c[1], c[2])));
ok(iguais(doBipe) && soma(doBipe) === soma(classificarMotivoDevolucao), '⚠️ A350: o bipe da AMB/Girassol da a mesma resposta e a mesma soma por tipo (' + soma(doBipe) + ')');
ok(iguais(doCard) && soma(doCard) === soma(classificarMotivoDevolucao), '⚠️ A350: o motivo no card da fabrica tambem');
ok(doBipe === classificarMotivoDevolucao && doCard === classificarMotivoDevolucao, '⚠️ e e a MESMA funcao, nao outra igual');

// 3. nenhuma copia de volta (o server.js sobe o app no require: aqui se le o fonte)
const lista = (dir) => fs.readdirSync(path.join(RAIZ, dir)).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f));
const producao = ['server.js', 'amb-devolucoes/app-AMB.js'].concat(lista('lib'), lista('amb-devolucoes/lib-AMB'));
const comRegra = producao.filter((f) => fs.readFileSync(path.join(RAIZ, f), 'utf8').includes("'shipment_not_delivered'"));
ok(comRegra.join(',') === path.join('lib', 'motivo-devolucao.js'), '⚠️ A350: a regra mora num arquivo so (' + comRegra.join(', ') + ')');
const SRV = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
ok(/const \{ classificarMotivoDevolucao \} = require\('\.\/lib\/motivo-devolucao'\);/.test(SRV) && /= classificarMotivoDevolucao\(order, shipment\)/.test(SRV), '  a GOOD importa a peca e o bipe dela a chama');

console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
