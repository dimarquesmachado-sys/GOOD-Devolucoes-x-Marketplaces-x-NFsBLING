'use strict';
require('./_fonte-painel');   // le o painel com os modulos js-AMB/painel-*.js embutidos
// 17/12/2026 — auditoria do Codex A309 ("O painel da fabrica mostra fila vazia quando o Supabase falha"), item V3. A rota de
// producao da compat (AMB e Girassol) com banco falso em que cada uma das 3 filas pode falhar:
//   · uma fila que falha fica identificada (filas_incompletas, com o erro), o total consolidado e suspenso (null) — nunca
//     "sucesso com total menor";
//   · ela mostra a ULTIMA lista boa dela com a hora (desde); sem lista guardada, "sem dados" (desde null);
//   · as 3 falhando sem nada guardado: 503, nunca "0";
//   · voltou: o aviso some e o total volta; a lista guardada e por empresa.
const path = require('path'); const fs = require('fs');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

function montar(chaveDados) {
  const rotas = {}; const reg = (m) => (p, ...f) => { rotas[m + ' ' + p] = f[f.length - 1]; };
  const router = { get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete'), patch: reg('patch'), use() {} };
  const estado = { filas: {}, falha: {} };
  const db = {
    listarFila: async ({ status }) => (estado.falha[status] ? { ok: false, erro: 'timeout em ' + status } : { ok: true, registros: estado.filas[status] || [] }),
    tabelas: { devolucoes: 'devolucoes_x' }, conectar: () => null,
  };
  const mult = () => ({ single: () => (q, r, n) => n(), array: () => (q, r, n) => n(), fields: () => (q, r, n) => n() });
  mult.memoryStorage = () => ({});
  require(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'compat-AMB.js')).criar({ PREFIXO_ENV: 'AMB_' }).montar(router, {
    auth: { requerLogin: (q, r, n) => n(), requerAdmin: (q, r, n) => n() }, db, bling: {}, cfg: {}, multer: mult, versao: 't', chaveDados, espreitaMontada: () => null });
  const h = rotas['get /api/admin/devolucoes'];
  const chamar = () => new Promise((res) => { let st = 200; h({ query: {} }, { status(s) { st = s; return this; }, json: (j) => res({ status: st, json: j }) }); });
  return { estado, chamar };
}

(async () => {
  for (const emp of ['ambtotal', 'girassol']) {
    console.log('── ' + emp);
    const a = montar(emp);
    const reg = (id, tipo) => ({ id, order_id: 'P-' + id, tipo, created_at: '2026-12-01T10:00:00Z' });
    a.estado.filas = { aprovado: [reg(1, 'aprovado'), reg(2, 'aprovado')], problema: [reg(3, 'problema')], divergente: [] };
    let r = await a.chamar();
    ok(r.status === 200 && r.json.ok && r.json.total === 3 && r.json.filas_incompletas.length === 0, 'tudo lido: total 3, sem filas incompletas');
    /* so a leitura de problemas falha */
    a.estado.falha = { problema: true };
    r = await a.chamar();
    const inc = r.json.filas_incompletas || [];
    ok(r.status === 200 && r.json.total === null && inc.length === 1 && inc[0].fila === 'problema' && /timeout/.test(inc[0].erro), 'A309: a fila que falhou fica identificada e o total e suspenso (null), nao "2"');
    ok(r.json.problemas.length === 1 && r.json.problemas[0].id === 3 && typeof inc[0].desde === 'string', 'A309: ela mostra a ULTIMA lista boa, com a hora');
    ok(r.json.aprovadas.length === 2, 'as outras filas saem normais');
    /* empresa nova sem lista guardada: "sem dados" */
    const b = montar(emp + '-nova');
    b.estado.filas = { aprovado: [reg(9, 'aprovado')] }; b.estado.falha = { divergente: true };
    r = await b.chamar();
    const incB = r.json.filas_incompletas || [];
    ok(r.json.total === null && incB.length === 1 && incB[0].desde === null && r.json.divergentes.length === 0, 'A309: sem lista guardada: vazia, mas DITA como sem dados (desde null) e sem total');
    /* as 3 falham sem nada guardado: 503 */
    const c = montar(emp + '-zero');
    c.estado.falha = { aprovado: true, problema: true, divergente: true };
    r = await c.chamar();
    ok(r.status === 503 && r.json.ok === false && (r.json.filas_incompletas || []).length === 3, 'A309: as 3 falhando sem nada guardado: 503, nunca "0"');
    /* com tudo guardado, as 3 falhando: mostra as guardadas, sem total */
    a.estado.falha = { aprovado: true, problema: true, divergente: true };
    r = await a.chamar();
    ok(r.status === 200 && r.json.total === null && r.json.aprovadas.length === 2 && r.json.filas_incompletas.length === 3, 'as 3 falhando com listas guardadas: mostra as de antes, sem total');
    /* voltou */
    a.estado.falha = {};
    r = await a.chamar();
    ok(r.json.total === 3 && r.json.filas_incompletas.length === 0, 'voltou: o total volta e o aviso some');
  }
  /* a tela avisa */
  const tela = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'public-AMB', 'painel-AMB.html'), 'utf8');
  ok(/function avisarFilasIncompletas\(d\)/.test(tela) && /autoCarregarItens\(\);[^\n]*\n\s*avisarFilasIncompletas\(dados\);/.test(tela), 'o painel mostra o aviso das filas incompletas ao fim de todo renderizar()');
  ok(/dados = d;[^\n]*\n\s*avisarFilasIncompletas\(d\);/.test(tela), 'Codex #675: atualizarUmCard tambem atualiza o aviso');
  ok(/dados\.filas_incompletas\.length\) \{[^}]*total indisponivel/.test(tela), 'Codex #675: com fila incompleta o resultadoInfo nao mostra a soma parcial como total');
  ok(/SEM DADOS \(a lista abaixo esta vazia por falha, nao por falta de devolucao\)/.test(tela), 'e diz quando a lista vazia e falha');
  console.log(falhas === 0 ? '\n=== TODOS OS CASOS PASSARAM' : '\n=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (estourou): ' + (e && e.stack || e)); process.exit(1); });
