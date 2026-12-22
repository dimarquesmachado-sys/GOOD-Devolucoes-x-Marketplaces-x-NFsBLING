'use strict';
// ============================================================
// lib/retirada-do-doador.js — DE ONDE SAIU A PECA: a retirada do doador gravada UMA vez, com o resultado conferido
// ------------------------------------------------------------
// Auditoria do Codex de 14/12, A291: "O conserto pode terminar sem registrar de onde veio a peca". A retirada do doador
// era gravada DEPOIS do pedido/conserto, com o resultado ignorado — o supabase-js nao lanca, devolve `{ error }`, e o
// `try/catch` em volta deixava passar tambem a excecao. O conserto respondia "ok" e a ficha do doador seguia dizendo
// que a peca ja retirada continuava la.
//
// Esta peca grava a retirada de forma que REPETIR nao duplica: a identidade e (doador, peca, destino). Com ela, quem
// chama pode gravar ANTES do conserto, ou tentar de novo depois (o reenvio, a decisao do admin), sem medo da 2a linha.
//   anotarRetirada(dbc, tabela, { defeitoId, peca, usadaEm, quem }) → { ok: true, ja: boolean } | { ok: false, erro }
// Nunca lanca. Sem destino (`usadaEm`) nao ha como reconhecer a repeticao: grava direto e diz `ja: false`.
// ============================================================

async function anotarRetirada(dbc, tabela, o) {
  const defeitoId = o && o.defeitoId;
  const peca = String((o && o.peca) || '').trim();
  const usadaEm = String((o && o.usadaEm) || '').trim();
  if (!dbc) return { ok: false, erro: 'banco nao configurado' };
  if (defeitoId == null || defeitoId === '' || !peca) return { ok: false, erro: 'retirada sem o doador ou sem a peca' };
  try {
    if (usadaEm) {
      const ja = await dbc.from(tabela).select('id').eq('defeito_id', defeitoId).eq('peca', peca).eq('usada_em', usadaEm).limit(1);
      if (ja.error) return { ok: false, erro: ja.error.message };
      if ((ja.data || []).length) return { ok: true, ja: true };
    }
    const ins = await dbc.from(tabela).insert([{ defeito_id: defeitoId, peca, usada_em: usadaEm || null, quem: (o && o.quem) || null }]).select('id').limit(1);
    // 23505 = o indice unico (sql/2026-12-22-retirada-do-doador-unica.sql) barrou a 2a gravacao simultanea: a retirada JA esta la
    if (ins.error) {
      if (usadaEm && String(ins.error.code || '') === '23505') return { ok: true, ja: true };
      return { ok: false, erro: ins.error.message };
    }
    return { ok: true, ja: false };
  } catch (e) {
    return { ok: false, erro: String((e && e.message) || e) };
  }
}

module.exports = { anotarRetirada };
