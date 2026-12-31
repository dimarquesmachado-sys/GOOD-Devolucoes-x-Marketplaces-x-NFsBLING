'use strict';
// 31/12 — Girassol, pedido da Shopee de 1 unidade devolvido em 1 caixa: o card dizia 'CAIXA 1/7 — aguardando 6
// pacote(s)'. O comprador abriu a devolucao varias vezes; a Shopee negou ou ele cancelou cada uma, ate a ultima ser
// aprovada e voltar. A captura guarda cada solicitacao com o ULTIMO status em que a viu viva (a espreita tira a
// cancelada da lista, entao ninguem grava 'cancelada'): so o visto_por_ultimo para de andar.
// Roda a peca de PRODUCAO (lib/devolucao-parcial), com o formato das linhas que as duas consultas do painel trazem.
// Os numeros sao inventados (mesmo formato dos da Shopee).
const { esperadoDeCapturadas, anotar } = require('../lib/devolucao-parcial');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const dia = (d, h) => new Date(Date.UTC(2026, 11, d, h || 12)).toISOString();   // dezembro/2026
const emAnalise = (pedido, sn, visto) => ({ pedido, marketplace: 'shopee', rastreio: sn, return_sn: sn, status: 'REQUESTED', visto_por_ultimo: visto, produto_qtd: 1 });
const comRastreio = (pedido, sn, br, visto) => ({ pedido, marketplace: 'shopee', rastreio: br, return_sn: sn, status: 'ACCEPTED / LOGISTICS_PICKUP_DONE', visto_por_ultimo: visto, produto_qtd: 1 });

// 1) o caso do dono: 6 solicitacoes vistas so em analise (cada uma parou de ser listada num dia) + a que voltou de verdade
const P = '2610080AAAAAAA';
const caso = [
  emAnalise(P, '261111000000AA1', dia(1)), emAnalise(P, '261117000000AA2', dia(2)), emAnalise(P, '261125000000AA3', dia(3)),
  emAnalise(P, '261129000000AA4', dia(4)), emAnalise(P, '261130000000AA5', dia(5)), emAnalise(P, '261201000000AA6', dia(6)),
  emAnalise(P, '261213000000AA7', dia(14)),                              // a ultima, ainda em analise...
  comRastreio(P, '261213000000AA7', 'BR261100000000A', dia(26)),          // ...e depois com o rastreio (outra linha, a mesma devolucao)
];
let m = esperadoDeCapturadas(caso);
ok(m[P] === 1, '⚠️ caso real: 6 solicitacoes encerradas sem rastreio + 1 que voltou = 1 caixa (era 7) — veio ' + m[P]);
// o card: com 1 caixa esperada e 1 triada, nao ha selo de "aguardando outra caixa"
const triagem = [{ id: 10, order_id: P, created_at: dia(31) }];
const card = anotar(triagem, m)[0];
ok(!card.parcial, '⚠️ o card desse pedido sai SEM "CAIXA 1/7 — aguardando outra caixa"');
// a ordem das linhas nao muda a conta
ok(esperadoDeCapturadas(caso.slice().reverse())[P] === 1, '  a mesma conta com as linhas na ordem inversa');

// 2) duas solicitacoes VIVAS (as duas vistas na mesma captura) continuam 2 caixas
m = esperadoDeCapturadas([emAnalise('P2', '261210000000BB1', dia(20)), comRastreio('P2', '261211000000BB2', 'BR261200000000B', dia(20))]);
ok(m.P2 === 2, '⚠️ controle: uma em analise e outra viajando, vistas na mesma captura = 2 caixas — veio ' + m.P2);
m = esperadoDeCapturadas([emAnalise('P2B', '261210000000BB3', dia(20)), emAnalise('P2B', '261211000000BB4', dia(20))]);
ok(m.P2B === 2, '  duas em analise vistas na mesma captura = 2 caixas');

// 3) dentro da folga (a captura de uma hora nao trouxe uma delas) nao descarta
m = esperadoDeCapturadas([emAnalise('P3', '261210000000CC1', dia(20, 6)), comRastreio('P3', '261211000000CC2', 'BR261300000000C', dia(20, 20))]);
ok(m.P3 === 2, '⚠️ parada ha menos de 24 h das irmas: continua contando (2) — veio ' + m.P3);
m = esperadoDeCapturadas([emAnalise('P3B', '261210000000CC3', dia(19, 19)), comRastreio('P3B', '261211000000CC4', 'BR261300000000D', dia(20, 20))]);
ok(m.P3B === 1, '  parada ha mais de 24 h: sai da conta (1)');

// 4) solicitacao COM rastreio conta sempre, mesmo que a Shopee tenha parado de lista-la (a caixa viajou)
m = esperadoDeCapturadas([comRastreio('P4', '261201000000DD1', 'BR261400000000D', dia(5)), comRastreio('P4', '261210000000DD2', 'BR261400000000E', dia(25))]);
ok(m.P4 === 2, '⚠️ duas devolucoes com rastreio, uma delas parada ha 20 dias = 2 caixas — veio ' + m.P4);

// Codex #759: sem rastreio, mas a Shopee ja informou transporte iniciado — a caixa viajou, conta mesmo parada
m = esperadoDeCapturadas([
  { ...emAnalise('P4C', '261201000000DD3', dia(5)), status: 'ACCEPTED / LOGISTICS_PICKUP_DONE' },
  comRastreio('P4C', '261210000000DD4', 'BR261400000000F', dia(25)),
]);
ok(m.P4C === 2, '⚠️ Codex: sem rastreio mas com transporte iniciado, parada ha 20 dias = conta (2 caixas) — veio ' + m.P4C);
m = esperadoDeCapturadas([
  { ...emAnalise('P4D', '261201000000DD5', dia(5)), status: 'ACCEPTED / LOGISTICS_NOT_STARTED' },
  comRastreio('P4D', '261210000000DD6', 'BR261400000000G', dia(25)),
]);
ok(m.P4D === 1, '  transporte "nao iniciado" nao e prova de caixa: parada, sai da conta (1) — veio ' + m.P4D);
// 5) linha sem a data (antiga): nada muda
m = esperadoDeCapturadas([
  { pedido: 'P5', marketplace: 'shopee', rastreio: '261201000000EE1', return_sn: '261201000000EE1', status: 'REQUESTED' },
  comRastreio('P5', '261210000000EE2', 'BR261500000000E', dia(25)),
]);
ok(m.P5 === 2, '⚠️ sem visto_por_ultimo nao descarto (2) — veio ' + m.P5);

// 6) o pedido nunca fica com zero: so solicitacoes em analise, todas paradas — a vista por ultimo fica
m = esperadoDeCapturadas([emAnalise('P6', '261201000000FF1', dia(1)), emAnalise('P6', '261205000000FF2', dia(9))]);
ok(m.P6 === 1, '⚠️ so solicitacoes sem rastreio: fica a vista por ultimo (1, nunca 0) — veio ' + m.P6);
m = esperadoDeCapturadas([emAnalise('P6B', '261201000000FF3', dia(1))]);
ok(m.P6B === 1, '  uma solicitacao sozinha continua 1');

// 7) linha antiga da GOOD (sem return_sn; o numero da devolucao no lugar do rastreio) entra na mesma regra
m = esperadoDeCapturadas([
  { pedido: 'P7', marketplace: 'shopee', rastreio: '261201000000GG1', status: 'REQUESTED', visto_por_ultimo: dia(1) },
  { pedido: 'P7', marketplace: 'shopee', rastreio: '261205000000GG2', status: 'REQUESTED', visto_por_ultimo: dia(2) },
  { pedido: 'P7', marketplace: 'shopee', rastreio: 'BR261700000000G', status: 'ACCEPTED', visto_por_ultimo: dia(20) },
]);
ok(m.P7 === 1, '⚠️ GOOD, linhas sem return_sn: 2 numeros parados + 1 rastreio = 1 caixa — veio ' + m.P7);

// 8) o que ja valia continua: cancelada gravada como cancelada nao conta; a mesma devolucao em duas linhas e 1
m = esperadoDeCapturadas([{ ...emAnalise('P8', '261201000000HH1', dia(20)), status: 'CANCELLED' }, comRastreio('P8', '261210000000HH2', 'BR261800000000H', dia(20))]);
ok(m.P8 === 1, '  cancelada gravada como cancelada continua fora');
// 9) ML e TikTok nao entram nesta regra
m = esperadoDeCapturadas([
  { pedido: 'ML1', marketplace: 'ml', shipment: '48000000001', visto_por_ultimo: dia(1) }, { pedido: 'ML1', marketplace: 'ml', shipment: '48000000002', visto_por_ultimo: dia(20) },
  { pedido: '585000000000000001', marketplace: 'tiktok', rastreio: 'TT1', visto_por_ultimo: dia(1) }, { pedido: '585000000000000001', marketplace: 'tiktok', rastreio: 'TT2', visto_por_ultimo: dia(20) },
]);
ok(m.ML1 === 2 && m['585000000000000001'] === 2, '  ML e TikTok continuam como estavam (2 envios = 2 caixas)');

console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
