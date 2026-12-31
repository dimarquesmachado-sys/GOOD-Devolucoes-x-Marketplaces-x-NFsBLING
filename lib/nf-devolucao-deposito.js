'use strict';
// lib/nf-devolucao-deposito.js — EM QUE DEPOSITO A NF DE DEVOLUCAO ENTROU (31/12/2026)
//
// O dono, 31/12: "as devoluções q a gte coloca pro depósito DEFEITOS, não tão refletindo no A GUARDAR … manda guardar em
// qqer lugar do galpão" · "Depósito DEFEITO é um, Depósito GERAL é o resto bom pra envio" · "é bom o A GUARDAR ler pra
// qual depósito q é".
//
// O deposito e escolhido no painel, na hora do "Gerar NF", e ia direto pra extensao (que lanca o estoque no Bling): o
// servidor nunca ficava sabendo. O WMS (Mover) so conhecia o caminho da triagem — um card APROVADO emitido no deposito
// DEFEITOS era tratado como peca boa, e o guardar aceitava posicao de venda.
//
// Aqui: o painel manda o NOME do deposito junto do registro da NF, e ele fica gravado no card (coluna nova
// `nf_devolucao_deposito` — sql/2026-12-31-nf-devolucao-deposito.sql). A triagem que responde ao WMS
// (lib/triagem-da-devolucao.js) le e trata como DEFEITO toda peca do card que entrou num deposito de defeito.
//
//   nomeLimpo(v)   → o nome como o Bling escreve (ate 60 letras) | null
//   classe(nome)   → 'defeito' (o nome fala em defeito) | 'bom' (qualquer outro deposito) | null (nao se sabe)
//   colunaFalta(e) → o erro do banco e "a coluna ainda nao existe" (o SQL nao rodou)
//   gravar(dbc, tabela, idCard, idBling, nome) → { gravado: true } | { gravado: false, motivo, ... }
//
// Regras do gravar:
//   · grava so no card que aponta pra ESTA nota (o id do Bling) e que ainda nao tem deposito: nunca troca o que ja esta;
//   · o card que ja tem OUTRO deposito gravado: nada muda, e a resposta diz qual (`ja_tem`) — quem lanca o estoque e a
//     extensao, uma vez; uma segunda escolha diferente e engano de tela, nao a verdade do Bling;
//   · sem a coluna (o SQL nao rodou): `coluna_falta` — o registro da NF, que vem antes, NAO e desfeito;
//   · sem nome: nada a gravar (o registro tardio da extensao nao sabe o deposito).
const COLUNA = 'nf_devolucao_deposito';
const so = (v) => (v == null ? '' : String(v).trim());

function nomeLimpo(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = so(v).replace(/\s+/g, ' ').slice(0, 60);
  return s || null;
}
function classe(nome) {
  const s = nomeLimpo(nome);
  if (!s) return null;
  return /defeito/i.test(s) ? 'defeito' : 'bom';
}
function colunaFalta(erro) {
  const m = String((erro && (erro.message || erro.details || erro.hint)) || erro || '');
  return m.indexOf(COLUNA) !== -1 && /does not exist|schema cache|could not find|nao existe/i.test(m);
}

async function gravar(dbc, tabela, idCard, idBling, nome) {
  const dep = nomeLimpo(nome), id = so(idCard), nota = so(idBling);
  if (!dep) return { gravado: false, motivo: 'sem_nome' };
  if (!dbc || !id || !nota) return { gravado: false, motivo: 'erro', erro: 'sem o banco, o card ou a nota' };
  try {
    const u = await dbc.from(tabela).update({ [COLUNA]: dep }).eq('id', id).eq('nf_devolucao_id_bling', nota).is(COLUNA, null).select('id');
    if (u.error) return colunaFalta(u.error) ? { gravado: false, motivo: 'coluna_falta' } : { gravado: false, motivo: 'erro', erro: String(u.error.message || u.error).slice(0, 200) };
    if ((u.data || []).length) return { gravado: true, deposito: dep };
    // zero linhas: o card ja tem deposito, aponta pra outra nota, ou sumiu — le e diz qual dos tres
    const r = await dbc.from(tabela).select('id, nf_devolucao_id_bling, ' + COLUNA).eq('id', id).limit(1);
    if (r.error) return { gravado: false, motivo: 'erro', erro: String(r.error.message || r.error).slice(0, 200) };
    const c = (r.data || [])[0];
    if (!c) return { gravado: false, motivo: 'erro', erro: 'o card nao existe mais' };
    if (so(c.nf_devolucao_id_bling) !== nota) return { gravado: false, motivo: 'erro', erro: 'o card aponta pra outra nota' };
    const tem = nomeLimpo(c[COLUNA]);
    if (tem && tem.toLowerCase() === dep.toLowerCase()) return { gravado: true, repetido: true, deposito: tem };
    return { gravado: false, motivo: 'ja_tem', ja_tem: tem };
  } catch (e) {
    return { gravado: false, motivo: 'erro', erro: String((e && e.message) || e).slice(0, 200) };
  }
}

module.exports = { COLUNA, nomeLimpo, classe, colunaFalta, gravar };
