'use strict';
// 22/12/2026 — auditoria do Codex A296: "O GERADOR PERDE A CHAVE DA VENDA NO RECURSO A BUSCA POR NUMERO".
// Sem o id da NF no card e sem resultado pela chave, /api/admin/resolver-id-nf procurava por NUMERO sem passar a chave e
// ficava com a nota mais recente daquele numero. Duas series com o mesmo numero → o gerador recebia o id da venda ERRADA e
// o encaminhava a extensao (que emite a devolucao em cima dele).
// O teste da ficha: duas series com o mesmo numero, a mais recente de OUTRA venda; a 1a busca (pela chave) volta sem
// resultado; conferir qual id a rota entrega. Rota DE PRODUCAO, Bling falso. Marcador: [GERADOR-A296].
const path = require('path');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const chave = (serie, n) => '3526082754845600014755' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
const CH_CARD = chave(1, 637);

function rota({ candidatas, detalhes, pelaChave }) {
  const handlers = {}; const visto = { opcoes: null, detalhesLidos: [] };
  const app = { get: (p, ...f) => { handlers['GET ' + p] = f[f.length - 1]; }, post() {}, put() {}, delete() {}, patch() {}, use() {} };
  const deps = { supabase: { from: () => ({}) }, requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: async () => ({ ok: false }), chamarML: async () => ({ ok: false }),
    buscarNFnoML: async () => null, buscarNFBlindada: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_girassol', listarDepositos: async () => ({ ok: true, depositos: [] }),
    resolverIdNFPorChave: async () => pelaChave || null,
    buscarNFnoBlingPorNumero: async (numero, data, opcoes) => { visto.opcoes = opcoes; return candidatas.length ? { ok: true, match: candidatas[0], candidatas, totalScanned: candidatas.length } : { ok: true, match: null, totalScanned: 0 }; },
    buscarNFePorId: async (id) => { visto.detalhesLidos.push(String(id)); const d = (detalhes || {})[id]; return d === 'falha' ? { ok: false, status: 503 } : (d ? { ok: true, data: { data: d } } : { ok: false, status: 404 }); } };
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, deps);
  const pedir = (query) => new Promise((resolve) => {
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { resolve({ status: this._s, corpo: o, visto }); } };
    handlers['GET /api/admin/resolver-id-nf']({ query }, res);
  });
  return pedir;
}
// a mais recente primeiro, como a busca devolve
const outra = { id: 9003, numero: '637', serie: '3', chaveAcesso: chave(3, 637), dataEmissao: '2026-08-20', loja: { id: 77 } };
const certa = { id: 9001, numero: '637', serie: '1', chaveAcesso: CH_CARD, dataEmissao: '2026-05-10', loja: { id: 55 } };

(async () => {
  // o teste da ficha
  let r = await rota({ candidatas: [outra, certa] })({ numero: '637', chave: CH_CARD });
  ok(r.status === 200 && r.corpo.idBling === '9001' && r.corpo.idLoja === '55', '[GERADOR-A296] duas series com o numero 637, a mais recente de outra venda: a rota entrega a nota DA CHAVE do card (era a 9003, a mais recente): ' + r.status + ' ' + r.corpo.idBling);
  ok(r.visto.opcoes && r.visto.opcoes.chave === CH_CARD, '[GERADOR-A296] e a busca por numero recebe a chave (ela ja filtra a serie)');
  // so a nota da outra venda aparece: nada e entregue
  r = await rota({ candidatas: [outra] })({ numero: '637', chave: CH_CARD });
  ok(r.status === 409 && r.corpo.ok === false && !r.corpo.idBling && r.corpo.outra_nota === true && /nenhuma e a deste card/.test(r.corpo.erro), '[GERADOR-A296] so existe a 637 da OUTRA serie: 409, sem id — nenhum envio pra venda errada (' + r.status + ')');
  // a lista veio sem a chave: confere no detalhe
  const semChave = (nf) => Object.assign({}, nf, { chaveAcesso: undefined });
  r = await rota({ candidatas: [semChave(outra), semChave(certa)], detalhes: { 9003: outra, 9001: certa } })({ numero: '637', chave: CH_CARD });
  ok(r.status === 200 && r.corpo.idBling === '9001' && r.visto.detalhesLidos.join() === '9003,9001', '[GERADOR-A296] lista sem a chave: confere no detalhe e entrega a certa (' + r.corpo.idBling + ', leu ' + r.visto.detalhesLidos.join() + ')');
  r = await rota({ candidatas: [semChave(outra)], detalhes: { 9003: 'falha' } })({ numero: '637', chave: CH_CARD });
  ok(r.status === 503 && !r.corpo.idBling && /tente de novo/.test(r.corpo.erro), '[GERADOR-A296] detalhe que o Bling nao devolve: 503 "tente de novo" — nao afirma que e outra nota, nem entrega id (' + r.status + ')');
  // card sem chave
  r = await rota({ candidatas: [outra, certa] })({ numero: '637', chave: '' });
  ok(r.status === 409 && r.corpo.escolher === true && !r.corpo.idBling && r.corpo.candidatas.length === 2 && /serie 3/.test(r.corpo.erro) && /serie 1/.test(r.corpo.erro), '[GERADOR-A296] so o numero e duas notas possiveis: ninguem escolhe pelo dono (409, as duas listadas): ' + r.status);
  r = await rota({ candidatas: [certa] })({ numero: '637', chave: '' });
  ok(r.status === 200 && r.corpo.idBling === '9001', 'so o numero e UMA nota: segue, como era');
  // o que nao muda
  r = await rota({ candidatas: [] })({ numero: '637', chave: CH_CARD });
  ok(r.status === 404, 'numero que nao existe: 404, como era');
  r = await rota({ candidatas: [outra], pelaChave: '9001', detalhes: { 9001: certa } })({ numero: '637', chave: CH_CARD });
  ok(r.status === 200 && r.corpo.idBling === '9001' && r.visto.opcoes === null, 'achou pela chave: nem chega na busca por numero');
  r = await rota({ candidatas: [outra], detalhes: { 9001: certa } })({ id: '9001' });
  ok(r.status === 200 && r.corpo.idBling === '9001' && r.visto.opcoes === null, 'card com o id da NF (a escolha explicita): usa o id, sem busca');

  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
