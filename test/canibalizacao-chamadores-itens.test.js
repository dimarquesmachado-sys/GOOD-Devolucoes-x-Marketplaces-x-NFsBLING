'use strict';
// 22/12/2026 — Codex A292 (revisao do PR #692): defeitosDoSku da fabrica passou a responder `itens` (sem `unidades`).
// Os chamadores da AMB/Girassol (triagem-api-AMB › /api/triagem/registrar) liam `outras.unidades.length` e estouravam
// DEPOIS de gravar a triagem. Aqui o handler DE VERDADE roda com a resposta nova. Marcador: [CANIBAL-ITENS].
// Roda com: node test/canibalizacao-chamadores-itens.test.js
const fs = require('fs');
const path = require('path');
const registrar = require('../amb-devolucoes/lib-AMB/triagem-api-AMB');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

function montar(itens) {
  const rotas = {};
  const router = { get() {}, post(p, ...h) { rotas[p] = h[h.length - 1]; }, use() {} };
  const deps = {};
  for (const n of registrar.DEPS) deps[n] = {};
  deps.VERSAO = 'x';
  deps.auth = { requerLogin: (q, s, n) => n() };
  deps.emailAMB = { avisarProblema() {}, ligado: () => false };
  deps.db = {
    registrarTriagem: async () => ({ ok: true, registro: { id: 9 } }),
    defeitosDoSku: async () => ({ ok: true, itens }),
  };
  registrar(router, deps);
  return rotas['/api/triagem/registrar'];
}
async function chamar(h) {
  let out = null;
  const res = { status() { return res; }, json(b) { out = b; return res; } };
  await h({ body: { order_id: 'P1', status: 'problema', produto_sku: 'LIXA-80' }, usuario: 'esto' }, res);
  return out;
}

(async () => {
  const doador = { id: 1, sku: 'LIXA-80', local: 'DEF-01', qtd: 2, origem: 'devolucao', defeito: 'motor', pecas_retiradas: [] };
  let r = await chamar(montar([doador, Object.assign({}, doador, { id: 2, local: 'DEF-02' })]));
  ok(r && r.ok === true, '[CANIBAL-ITENS] registrar responde ok com a consulta nova (sem estourar)');
  ok(r.canibalizacao && r.canibalizacao.outras_unidades === 2, '  conta os doadores guardados: ' + JSON.stringify(r.canibalizacao));
  ok(r.canibalizacao && r.canibalizacao.locais.join() === 'DEF-01,DEF-02', '  os locais saem do campo `local`');
  r = await chamar(montar([]));
  ok(r && r.ok === true && r.canibalizacao === null, '  lista vazia: ok e sem canibalizacao (antes estourava)');

  const raiz = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB');
  const fontes = ['compat-AMB.js', 'triagem-api-AMB.js'].map((f) => fs.readFileSync(path.join(raiz, f), 'utf8'));
  ok(fontes.every((s) => !/outras\.unidades/.test(s)), '  nenhum chamador da AMB le mais `outras.unidades`');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
