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
//   anotarRetirada(dbc, tabela, { defeitoId, peca, usadaEm, quem, semIdentidade }) → { ok: true, ja: boolean } | { ok: false, erro }
// Nunca lanca. Sem destino (`usadaEm`) nao ha como reconhecer a repeticao: grava direto e diz `ja: false`.
// Duas gravacoes SIMULTANEAS da mesma identidade: fica uma so (a de menor id) — ver o trecho depois do insert.
// ============================================================

async function anotarRetirada(dbc, tabela, o) {
  const defeitoId = o && o.defeitoId;
  const peca = String((o && o.peca) || '').trim();
  const usadaEm = String((o && o.usadaEm) || '').trim();
  if (!dbc) return { ok: false, erro: 'banco nao configurado' };
  if (defeitoId == null || defeitoId === '' || !peca) return { ok: false, erro: 'retirada sem o doador ou sem a peca' };
  // `semIdentidade`: o destino e so o TEXTO (o conserto que veio sem a operacao da tela) — nao ha como reconhecer repeticao
  const comIdentidade = !!usadaEm && !(o && o.semIdentidade);
  try {
    if (comIdentidade) {
      const ja = await dbc.from(tabela).select('id').eq('defeito_id', defeitoId).eq('peca', peca).eq('usada_em', usadaEm).limit(1);
      if (ja.error) return { ok: false, erro: ja.error.message };
      if ((ja.data || []).length) return { ok: true, ja: true };
    }
    const ins = await dbc.from(tabela).insert([{ defeito_id: defeitoId, peca, usada_em: usadaEm || null, quem: (o && o.quem) || null }]).select('id').limit(1);
    if (ins.error) return { ok: false, erro: ins.error.message };
    // 22/12/2026 (Codex, PR #694: "Make withdrawal deduplication atomic") - A CORRIDA: o pedido e a decisao do admin (ou dois
    // reenvios) leem "nao tem" ao mesmo tempo e os dois gravam. Depois de gravar, confiro: da mesma identidade fica a de
    // MENOR id; quem gravou a outra a apaga e responde `ja` (nao deixa 2a linha nem 2o comentario). Sem mexer no banco:
    // um indice unico esbarraria nas retiradas antigas, que nao tinham identidade.
    const meu = ins.data && ins.data[0] && ins.data[0].id;
    if (comIdentidade && meu != null) {
      const prim = await dbc.from(tabela).select('id').eq('defeito_id', defeitoId).eq('peca', peca).eq('usada_em', usadaEm).order('id', { ascending: true }).limit(1);
      const menor = !prim.error && prim.data && prim.data[0] && prim.data[0].id;
      if (menor != null && menor !== false && String(menor) !== String(meu)) {
        const del = await dbc.from(tabela).delete().eq('id', meu);
        if (del.error) console.warn('[RETIRADA] gravei em dobro e nao consegui apagar a sobra #' + meu + ' de ' + tabela + ': ' + del.error.message);
        return { ok: true, ja: true };
      }
    }
    return { ok: true, ja: false };
  } catch (e) {
    return { ok: false, erro: String((e && e.message) || e) };
  }
}

module.exports = { anotarRetirada };
