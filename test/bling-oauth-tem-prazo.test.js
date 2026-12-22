'use strict';
// 22/12/2026 — CHECK DE FALHAS: A RENOVACAO DO TOKEN DO BLING DA GOOD TEM PRAZO.
//
// lib/bling.js chamava o /oauth/token do Bling (renovar o token e trocar o code) SEM prazo. O axios nao tem prazo de
// fabrica: se o Bling aceita a conexao e nao responde, a chamada fica pendurada pra sempre. E a renovacao roda dentro do
// lock (lib/token-preventiva › guardarRenovacao): enquanto a primeira nao termina, TODA renovacao seguinte espera a
// mesma promessa — o token vencido nunca mais era renovado ate o servico reiniciar. A fabrica (AMB/Girassol) ja tinha
// 20 s nessas duas chamadas; a GOOD tinha ficado pra tras.
//
// Aqui o modulo DE PRODUCAO roda com um axios falso que se comporta como o de verdade diante de um servidor mudo:
// com `timeout` ele desiste (ECONNABORTED); sem `timeout` ele nunca responde.
//   - renovar: volta `false` dentro do prazo, e a renovacao SEGUINTE nao fica presa na primeira;
//   - trocar o code (reconexao): rejeita dentro do prazo, em vez de pendurar a tela do /bling/setup.
// Marcador estavel: [BLING-OAUTH-PRAZO]. Roda com: node test/bling-oauth-tem-prazo.test.js
const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

Object.assign(process.env, { NODE_ENV: 'test', BLING_CLIENT_ID: 'cid-teste', BLING_CLIENT_SECRET: 'segredo-de-teste', BLING_ACCESS_TOKEN: 'acesso-de-teste',
  BLING_REFRESH_TOKEN: 'refresh-de-teste', TOKEN_POLITICA_GOOD_BLING: 'local' });
for (const k of ['GOOD_BLING_CLIENT_ID', 'GOOD_BLING_CLIENT_SECRET', 'GOOD_BLING_ACCESS_TOKEN', 'GOOD_BLING_REFRESH_TOKEN', 'RENDER_API_KEY', 'RENDER_SERVICE_ID']) delete process.env[k];

// o axios falso: um servidor que aceita a conexao e nao responde
const chamadas = [];
const mudo = (url, opcoes) => new Promise((resolve, reject) => {
  const t = opcoes && opcoes.timeout;
  chamadas.push({ url: String(url), timeout: t });
  if (Number.isFinite(t) && t > 0) setTimeout(() => reject(Object.assign(new Error('timeout of ' + t + 'ms exceeded'), { code: 'ECONNABORTED' })), 30);
  /* sem prazo: nunca responde — e o que o axios de verdade faz */
});
const falso = Object.assign((cfg) => mudo(cfg && cfg.url, cfg), {
  post: (url, corpo, opcoes) => mudo(url, opcoes), get: (url, opcoes) => mudo(url, opcoes), put: (url, corpo, opcoes) => mudo(url, opcoes),
  patch: (url, corpo, opcoes) => mudo(url, opcoes), delete: (url, opcoes) => mudo(url, opcoes), request: (cfg) => mudo(cfg && cfg.url, cfg),
});
falso.default = falso; falso.create = () => falso; falso.isAxiosError = () => true;
const idAxios = require.resolve('axios');
require.cache[idAxios] = { id: idAxios, filename: idAxios, loaded: true, exports: falso, children: [], paths: [] };

const bling = require(path.join(__dirname, '..', 'lib', 'bling.js'));
const ate = (p, ms) => Promise.race([p.then((v) => ({ fim: 'respondeu', v }), (e) => ({ fim: 'rejeitou', e })), new Promise((r) => setTimeout(() => r({ fim: 'PENDURADO' }), ms))]);

(async () => {
  const noOauth = () => chamadas.filter((c) => /\/oauth\/token$/.test(c.url));

  const r1 = await ate(bling.renovarTokenBling(), 3000);
  ok(r1.fim === 'respondeu' && r1.v === false, '[BLING-OAUTH-PRAZO] Bling mudo: a renovacao desiste e devolve false (veio: ' + r1.fim + (r1.fim === 'respondeu' ? ' ' + r1.v : '') + ')');
  ok(noOauth().length === 1, '  a chamada foi mesmo ao /oauth/token (' + noOauth().length + ')');
  const t1 = noOauth()[0] && noOauth()[0].timeout;
  ok(Number.isFinite(t1) && t1 >= 5000 && t1 <= 30000, '  com prazo entre 5 e 30 s — o da fabrica e 20 s (veio ' + t1 + ')');

  const r2 = await ate(bling.renovarTokenBling(), 3000);
  ok(r2.fim === 'respondeu' && noOauth().length === 2, '[BLING-OAUTH-PRAZO] a renovacao SEGUINTE nao fica presa na primeira (o lock soltou): ' + r2.fim + ', ' + noOauth().length + ' chamada(s)');

  const r3 = await ate(bling.trocarCodePorTokenBling('code-de-teste'), 3000);
  ok(r3.fim === 'rejeitou' && /timeout/.test(String(r3.e && r3.e.message)), '[BLING-OAUTH-PRAZO] trocar o code (reconexao) rejeita dentro do prazo, nao pendura: ' + r3.fim);
  const t3 = noOauth()[2] && noOauth()[2].timeout;
  ok(Number.isFinite(t3) && t3 >= 5000 && t3 <= 30000, '  tambem com prazo (veio ' + t3 + ')');

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
