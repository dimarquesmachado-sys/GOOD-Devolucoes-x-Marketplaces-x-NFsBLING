'use strict';
require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
// 02/01/2027 — auditoria do GPT, GX3: "SEM SABER A EMPRESA, A TELA MANDA A NF DE DEVOLUÇÃO PRA AMBTOTAL".
// O painel e um so pras tres empresas; quem diz qual e a empresa e o base-amb.js, preenchido pelo servidor. Sem ele, os dois
// caminhos da geracao (o botao do card e o lote) pediam a nota pra AMBTotal. Agora a empresa da TELA e a da SESSAO (que o
// servidor diz ao localizar a nota) tem que concordar; senao nenhuma mensagem sai pra extensao.
// O codigo DE PRODUCAO: painel-bridge.js e painel-gerar-nf.js com a janela falsa, e a rota resolver-id-nf com o Bling falso.
const fs = require('fs'), path = require('path');
const RAIZ = path.join(__dirname, '..'), JS = path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'js-AMB');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const BRIDGE = fs.readFileSync(path.join(JS, 'painel-bridge.js'), 'utf8'), GERAR = fs.readFileSync(path.join(JS, 'painel-gerar-nf.js'), 'utf8');
const BASE = fs.readFileSync(path.join(JS, 'base-amb.js'), 'utf8');
const CRIAR = 'GOOD_BRIDGE_CRIAR_DEVOLUCAO';

// a tela: a janela falsa com a extensao instalada; guarda o que foi pedido a ela
function tela(empresa) {
  const ouvintes = [], pedidos = [];
  const w = { APP_BASE: '', addEventListener: (t, f) => { if (t === 'message') ouvintes.push(f); }, removeEventListener: (t, f) => { const i = ouvintes.indexOf(f); if (i >= 0) ouvintes.splice(i, 1); } };
  if (empresa !== undefined) w.APP_EMPRESA = empresa;
  w.postMessage = (m) => { if (m.tipo !== CRIAR) return; pedidos.push(m.payload); setTimeout(() => ouvintes.slice().forEach((f) => f({ source: w, data: { tipo: 'GOOD_BRIDGE_RESPOSTA', requisicaoId: m.requisicaoId, ok: true, resultado: { idNotaDevolucao: '77', numero: '900' } } })), 0); };
  return { w, pedidos };
}
const calado = { log() {}, warn() {}, error() {} };
async function pelaPonte(empresa, payload) {
  const { w, pedidos } = tela(empresa);
  const chamar = new Function('window', 'console', BRIDGE + '\nreturn chamarBlingViaBridge;')(w, calado);
  let erro = null; try { await chamar(payload); } catch (e) { erro = e.message; }
  return { pedidos, erro };
}
// o lote inteiro: gerarDevolucaoSilenciosa de producao, com o servidor falso
async function peloLote(empresa, resolver) {
  const { w, pedidos } = tela(empresa), urls = [];
  const fetchFalso = async (u, o) => { urls.push(String(u)); const c = /resolver-id-nf/.test(u) ? resolver : { ok: true }; const r = { ok: true, status: 200, json: async () => c, clone: () => r }; void o; return r; };
  const corta = (nome) => { const i = GERAR.indexOf('    async function ' + nome + '('); const f = GERAR.indexOf('\n    }\n', i); if (i < 0 || f < 0) throw new Error('nao achei ' + nome); return GERAR.slice(i, f + 7); };
  const gerar = new Function('window', 'console', 'fetch', 'DEPOSITOS_AMB', 'gravarDepositoEscolhido', 'registrarNFNoCard', 'nomeDoDepositoEscolhido', 'textoDepositoPendente',
    BRIDGE + '\n' + corta('gerarDevolucaoSilenciosa') + '\nreturn gerarDevolucaoSilenciosa;')(w, calado, fetchFalso, { geral: '1' }, async () => {}, async () => ({ registrou: true }), () => 'Geral', () => '');
  let erro = null; try { await gerar('10', '9001', '637', '1', 'C'.repeat(3)); } catch (e) { erro = e.message; }
  return { pedidos, erro, urls };
}
// a ficha que chega na tela: o base-amb.js de producao, com os marcadores trocados (ou nao) como o servidor troca
function fichaNaTela(base, empresa) {
  let js = BASE; if (base !== null) js = js.replace('"%%APP_BASE%%"', JSON.stringify(base)).replace('"%%APP_EMPRESA%%"', JSON.stringify(empresa)).replace('"%%PASTA_CHECKOUT%%"', '"x"');
  const w = { fetch: async () => ({}), location: { pathname: (base || '') + '/painel', origin: 'http://x' }, addEventListener() {} };
  new Function('window', 'document', 'location', 'fetch', 'localStorage', 'console', 'XMLHttpRequest', js)(w, { addEventListener() {}, querySelectorAll: () => [], documentElement: {} }, w.location, w.fetch, { getItem: () => null, setItem() {} }, calado, class { open() {} });
  return w.APP_EMPRESA;
}
const CH = (serie, n) => '3526082754845600014755' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
function rota(chaveDados, detalhe) {
  const ARQ = path.join(RAIZ, 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js'), h = {}, nada = async () => ({ ok: false });
  const app = { get: (p, ...f) => { h[p] = f[f.length - 1]; }, post() {}, put() {}, delete() {}, patch() {}, use() {} };
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, { supabase: { from: () => ({}) }, requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: nada, chamarML: nada, buscarNFnoML: nada, buscarNFBlindada: nada, mapItensNF: () => [],
    tabelaDevolucoes: 'devolucoes', chaveDados, listarDepositos: nada, resolverIdNFPorChave: async () => null, buscarNFnoBlingPorNumero: nada, buscarNFePorId: async () => detalhe });
  return (query) => new Promise((ok2) => { const res = { _s: 200, status(s) { this._s = s; return this; }, json(c) { ok2({ status: this._s, c }); } }; h['/api/admin/resolver-id-nf']({ query }, res); });
}

(async () => {
  // ── as tres empresas validas: a mensagem sai, com a empresa de sempre ──
  for (const e of ['good', 'girassol', 'amb']) {
    let r = await pelaPonte(e, { empresa: e, emitir: true }); ok(r.pedidos.length === 1 && r.pedidos[0].empresa === e && !r.erro, '[GX3] ' + e + ': o pedido sai com a empresa dela');
    r = await peloLote(e, { ok: true, empresa: e, idBling: '9001', idLoja: '5' }); ok(r.pedidos.length === 1 && r.pedidos[0].empresa === e && !r.erro, '[GX3] ' + e + ', pelo lote: idem');
    ok(/[?&]id=9001&chave=CCC/.test(r.urls[0]), '  e o servidor recebe a chave do card junto com o id, pra conferir');
  }
  // ── a tela sem a ficha ──
  for (const [nome, v] of [['vazia', ''], ['ausente', undefined], ['com o marcador cru', '%%APP_EMPRESA%%'], ['null', null]]) {
    let r = await pelaPonte(v, { empresa: 'good', emitir: true }); ok(r.pedidos.length === 0 && /não sabe de qual empresa/.test(r.erro || ''), '⚠️ [GX3] ficha ' + nome + ', pedindo good: NADA sai (o caso do GPT: saia como ambtotal)');
    r = await peloLote(v, { ok: true, empresa: 'good', idBling: '9001' }); ok(r.pedidos.length === 0 && /não sabe de qual empresa/.test(r.erro || ''), '⚠️ [GX3] ficha ' + nome + ', pelo lote: NADA sai');
  }
  // ── sessao trocada, duas empresas, rota antiga ──
  let r = await pelaPonte('girassol', { empresa: 'good', emitir: true }); ok(r.pedidos.length === 0 && /"girassol"/.test(r.erro) && /"good"/.test(r.erro), '⚠️ [GX3] a tela e da Girassol e o servidor respondeu pela GOOD: nada sai, e o aviso diz as duas');
  r = await peloLote('girassol', { ok: true, empresa: 'amb', idBling: '9001' }); ok(r.pedidos.length === 0 && /"amb"/.test(r.erro || ''), '⚠️ [GX3] idem pelo lote');
  for (const p of [{ emitir: true }, undefined, { empresa: null }]) { r = await pelaPonte('good', p); ok(r.pedidos.length === 0 && /não disse de qual empresa/.test(r.erro || ''), '⚠️ [GX3] o servidor nao disse a empresa (rota antiga): nada sai'); }
  r = await peloLote('good', { ok: true, idBling: '9001' }); ok(r.pedidos.length === 0, '⚠️ [GX3] idem pelo lote');
  // ── a ficha que chega na tela ──
  ok(fichaNaTela('', 'good') === 'good' && fichaNaTela('/girassol', 'girassol') === 'girassol' && fichaNaTela('/amb', 'amb') === 'amb', '  base-amb.js preenchido: as tres fichas');

  // ── o servidor diz a empresa, e confere a nota ──
  const boa = { ok: true, data: { data: { id: 9001, numero: '637', chaveAcesso: CH(1, 637), loja: { id: 55 } } } };
  let s = await rota('girassol', boa)({ id: '9001', chave: CH(1, 637) }); ok(s.status === 200 && s.c.empresa === 'girassol' && s.c.idBling === '9001' && s.c.idLoja === '55', '[GX3] o servidor responde a empresa da sessao (' + s.c.empresa + ')');
  s = await rota('good', boa)({ id: '9001', chave: CH(3, 637) }); ok(s.status === 409 && s.c.outra_nota === true && !s.c.idBling, '⚠️ [GX3] o id do card e de OUTRA venda (a chave nao bate): 409, sem id');
  s = await rota('good', { ok: false, status: 404 })({ id: '9001', chave: CH(1, 637) }); ok(s.status === 409 && s.c.nota_de_outra_conta === true && !s.c.idBling, '⚠️ [GX3] o Bling desta empresa diz que a nota nao existe: 409, sem id');
  s = await rota('good', { ok: false, status: 429 })({ id: '9001', chave: CH(1, 637) }); ok(s.status === 200 && s.c.idBling === '9001', '  o Bling ocupado (429) nao vira "nao existe": segue como era');
  s = await rota('good', boa)({ id: '9001', chave: '' }); ok(s.status === 200, '  card sem a chave: segue como era');
  s = await rota(undefined, boa)({ id: '9001' }); ok(s.c.empresa === null, '  sem a ficha no servidor: null, nunca um palpite (a tela recusa)');
  // as duas montagens de producao entregam a mesma chave que a tela usa
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8'), app = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'app-AMB.js'), 'utf8'), { obterEmpresa } = require('../lib/empresas');
  ok(/chaveDados: FICHA_GOOD\.chaveDados,/.test(srv) && obterEmpresa('good').chaveDados === 'good' && /APP_EMPRESA%%"', JSON\.stringify\('good'\)/.test(srv), '[GX3] GOOD: o servidor e a tela usam a mesma chave');
  ok(/registrarRotasAdminNF\(router, \{\n.*\n  chaveDados: CHAVE_DADOS,/.test(app) && /APP_EMPRESA%%"', JSON\.stringify\(CHAVE_DADOS\)/.test(app), '[GX3] AMBTotal, Girassol e as proximas: idem, da ficha');
  const resto = [BRIDGE, GERAR].join('\n').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'); ok(!/['"]ambtotal['"]/.test(resto.replace(/return \(e === 'amb'\) \? 'ambtotal' : e;/, '')), '⚠️ [GX3] nenhuma empresa escrita a mao sobrou nos dois arquivos');
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ==='); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
