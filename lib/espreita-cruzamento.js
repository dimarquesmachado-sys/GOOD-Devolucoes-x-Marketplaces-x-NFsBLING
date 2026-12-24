'use strict';
// lib/espreita-cruzamento.js — o cruzamento da espreita: as 3 listas do cache viram UM Map por NF (numero+serie).
//
// Saiu do server.js em 24/12/2026 (Codex A349), SEM EDICAO: o teste levava uma COPIA da funcao e continuava verde mesmo
// com o servidor ignorando as NFs em transito. Puro: so recebe o cache e devolve o Map — nao le banco, rede nem relogio.
//
// b278.2 (Codex) - fonte UNICA do cruzamento da espreita.
//
// `/health`, a rota autenticada `/api/espreita/casa-nf/:nf` e o cruzamento
// real da busca por nome tinham CADA UM sua propria copia desta logica —
// e elas divergiam: o /health contava NF duplicada (mesma NF em duas
// listas) mais de uma vez, e a rota de consulta nao sabia dizer o estado
// de quem veio de `nunca_bipadas`/`em_transito` (so o cruzamento real
// marcava `_estado` nas copias que usava). Uma unica funcao, um unico
// Map por NF normalizada (numero+serie, sem zeros a esquerda) — os tres
// lugares agora enxergam exatamente o mesmo cruzamento.
function montarCruzamentoEspreita(cache) {
  const c = cache || {};
  const bruto = []
    .concat((Array.isArray(c.entregues_recentes) ? c.entregues_recentes : [])
      .map((e) => ({ ...e, _estado: 'entregue' })))
    .concat((Array.isArray(c.nunca_bipadas) ? c.nunca_bipadas : [])
      .map((e) => ({ ...e, _estado: 'entregue' })))
    .concat((Array.isArray(c.em_transito) ? c.em_transito : [])
      .map((e) => ({ ...e, _estado: 'em_transito' })))
    .filter((e) => !e.baixado);
  const chaveNF = (nf, serie) => String(nf || '').replace(/^0+/, '')
    + '/' + (String(serie || '').replace(/^0+/, '') || '1');
  const porNF = new Map();
  for (const e of bruto) {
    const n = String(e.nf || '').replace(/^0+/, '');
    if (!n) continue;
    const k = chaveNF(n, e.nf_serie || e.serie);
    // entregue tem prioridade sobre em transito, se a mesma NF aparecer nos dois
    if (!porNF.has(k) || e._estado === 'entregue') porNF.set(k, e);
  }
  return { porNF, chaveNF };
}

module.exports = { montarCruzamentoEspreita };
