'use strict';
// lib/nf-devolucao-entre-cards.js — A MESMA NF DE DEVOLUCAO EM MAIS DE UM CARD.
//
// 22/12/2026, auditoria do Codex A297 ("A mesma NF pode comandar dois lancamentos de estoque em cartoes irmaos"). Uma
// devolucao dividida vira dois cards (o que voltou bom e o que voltou com problema) e a NF de devolucao e UMA — os dois
// cards apontam pra ela, e isso esta certo. O que nao pode:
//   · LANCAR O ESTOQUE DUAS VEZES: o lancamento do Bling e da NOTA INTEIRA (POST /nfe/{id}/lancar-estoque). A trava era
//     por card; com a mesma nota nos dois, cada card mandava o seu POST e o estoque entrava em dobro.
//   · ligar a mesma NF a cards de VENDAS DIFERENTES: ai nao e divisao, e engano — e o estoque de uma venda entraria pela
//     nota da outra.
// As consultas sao por empresa (a tabela) e pelo id da nota no Bling.
const digitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');

/** Outros cards da mesma NF que ja lancaram (ou estao lancando) o estoque. → { ok, cards:[{id, estoque_lancado_em, estoque_deposito}] } | { ok:false, erro } */
async function outrosCardsQueLancaram(dbc, tabela, idCard, idNF) {
  try {
    const r = await dbc.from(tabela).select('id, estoque_lancado_em, estoque_deposito')
      .eq('nf_devolucao_id_bling', String(idNF)).neq('id', idCard).not('estoque_lancado_em', 'is', null).limit(5);
    if (r.error) return { ok: false, erro: r.error.message };
    return { ok: true, cards: r.data || [] };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
}

/** Outro card com a mesma NF de devolucao mas de OUTRA venda (a chave da NF de venda, 44 digitos, e diferente). → { ok, card|null } | { ok:false, erro } */
async function cardDeOutraVendaComANF(dbc, tabela, idCard, idNF, chaveVendaDoCard) {
  const minha = digitos(chaveVendaDoCard);
  if (minha.length !== 44) return { ok: true, card: null };   // sem a chave da venda nao ha como comparar
  try {
    const r = await dbc.from(tabela).select('id, nf_chave, nf_numero').eq('nf_devolucao_id_bling', String(idNF)).neq('id', idCard).limit(20);
    if (r.error) return { ok: false, erro: r.error.message };
    const outro = (r.data || []).find((c) => digitos(c.nf_chave).length === 44 && digitos(c.nf_chave) !== minha) || null;
    return { ok: true, card: outro };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
}

/** Os cards que ja estao nesta NF de devolucao e os da mesma venda, inteiros, pra conta das pecas (lib/nf-devolucao-cabe.js). → { ok, daNota, daVenda } | { ok:false, erro } */
async function cardsDaNotaEDaVenda(dbc, tabela, idCard, idNF, chaveVendaDoCard) {
  try {
    const le = async (coluna, valor) => { const r = await dbc.from(tabela).select('*').eq(coluna, String(valor)).neq('id', idCard).limit(50); if (r.error) throw new Error(r.error.message); return r.data || []; };
    return { ok: true, daNota: await le('nf_devolucao_id_bling', idNF), daVenda: digitos(chaveVendaDoCard).length === 44 ? await le('nf_chave', digitos(chaveVendaDoCard)) : null };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
}

module.exports = { outrosCardsQueLancaram, cardDeOutraVendaComANF, cardsDaNotaEDaVenda };
