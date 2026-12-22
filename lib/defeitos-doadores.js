'use strict';
// ============================================================
// lib/defeitos-doadores.js — "JA TENHO ESTE SKU EM DEFEITO?": quem pode DOAR peca, num formato so (22/12/2026)
// ------------------------------------------------------------
// Auditoria do Codex de 14/12, A292: "A consulta de doadores nunca preenche o bloco de conserto na AMB e na Girassol".
// A tela (public/js/triagem.js › consultarDefeitosMesmoSku — a MESMA nas tres empresas) le `itens` com `local`, `qtd`,
// `defeito`, `origem` e `pecas_retiradas`. A GOOD (server.js) respondia assim; a fabrica respondia `unidades` com as
// colunas cruas do banco — a tela nao achava `itens` e escondia o bloco, mesmo com doador guardado. E o filtro da
// fabrica ainda incluia a triagem PENDENTE (status 'problema'): so trocar o nome da lista passaria a oferecer como
// doadora uma peca que ainda nem tem a NF de devolucao.
//
// Aqui fica a regra UNICA de quem e doador DISPONIVEL e o formato da resposta:
//   - esta guardado em defeito: lancado direto no estoque de defeitos (tipo 'defeito_estoque') OU problema ja
//     CONCLUIDO (a devolucao so conta depois da NF — a regra da GOOD desde a v3.99);
//   - nao foi excluido (os tres formatos de lib/defeito-excluido.js);
//   - nao saiu do ciclo: nem pelo tipo da linha (recuperado/descartado) nem por PEDIDO ja autorizado/concluido
//     (o historico de antes de o tipo ser marcado) — a mesma classificacao de lib/defeitos-ciclo.js › situacaoDe.
// Sem conseguir ler os pedidos, NAO devolve lista: oferecer como doadora uma peca ja recuperada manda o estoquista
// buscar na prateleira o que nao esta la (o mesmo cuidado do listarDefeitos da fabrica, b278.16).
// ============================================================
const { marcadoExcluido } = require('./defeito-excluido');

/** a linha esta GUARDADA em defeito (nao e triagem pendente) e continua no ciclo? */
function guardadoEmDefeito(linha) {
  if (!linha || marcadoExcluido(linha)) return false;
  if (linha.tipo === 'recuperado' || linha.tipo === 'descartado') return false;
  return linha.tipo === 'defeito_estoque' || linha.status === 'concluido';
}

/** dos ids dados, os que ja sairam do ciclo por PEDIDO autorizado/concluido. Lanca se o banco recusar. */
async function resolvidosPorPedido(dbc, tabelaPedidos, ids) {
  const fora = new Set();
  const lista = (ids || []).filter((x) => x != null);
  if (!lista.length) return fora;
  const r = await dbc.from(tabelaPedidos).select('defeito_id').in('status', ['autorizado', 'concluido']).in('defeito_id', lista);
  if (r.error) throw new Error(r.error.message);
  for (const p of (r.data || [])) if (p.defeito_id != null) fora.add(String(p.defeito_id));
  return fora;
}

/** as pecas ja retiradas de cada doador (complemento: sem a tabela, segue sem o historico) */
async function pecasPorDoador(dbc, tabelaPecas, ids) {
  const por = {};
  if (!ids || !ids.length) return por;
  try {
    const r = await dbc.from(tabelaPecas).select('defeito_id, peca, quem, criado_em, usada_em').in('defeito_id', ids);
    for (const p of ((r && r.data) || [])) (por[p.defeito_id] = por[p.defeito_id] || []).push(p);
  } catch (e) { /* tabela pode nao existir ainda */ }
  return por;
}

const limparDefeito = (t) => String(t || '')
  .replace(/^\[RE-BIPE\]\s*/, '')
  .replace(/^\[Reportado por [^\]]+\]\s*/, '')
  .replace(/^\[LANCADO MANUAL por [^\]]+\]\s*/, '');

/** uma linha do banco no formato que a tela le */
function comoItem(d, pecas, ehDeEstoque) {
  return {
    id: d.id,
    produto: d.produto_titulo || null,
    sku: d.produto_sku || null,
    local: d.localizacao || null,
    qtd: d.defeito_qtd || 1,
    origem: ehDeEstoque(d) ? 'estoque' : 'devolucao',
    defeito: limparDefeito(d.problema_descricao),
    pecas_retiradas: (pecas || []).map((p) => ({ peca: p.peca, quem: p.quem, quando: p.criado_em, usada_em: p.usada_em })),
  };
}

/**
 * Das linhas do mesmo SKU (ja lidas pela empresa, com a consulta dela), os doadores DISPONIVEIS no formato da tela.
 * @param {{ dbc, linhas: object[], tabelaPedidos: string, tabelaPecas: string, ehDeEstoque?: (linha) => boolean }} o
 * @returns {Promise<object[]>} itens — lanca se nao conseguir conferir os pedidos
 */
async function doadoresDisponiveis(o) {
  const guardados = (o.linhas || []).filter(guardadoEmDefeito);
  if (!guardados.length) return [];
  const fora = await resolvidosPorPedido(o.dbc, o.tabelaPedidos, guardados.map((d) => d.id));
  const livres = guardados.filter((d) => !fora.has(String(d.id)));
  if (!livres.length) return [];
  const pecas = await pecasPorDoador(o.dbc, o.tabelaPecas, livres.map((d) => d.id));
  const ehDeEstoque = typeof o.ehDeEstoque === 'function' ? o.ehDeEstoque : (d) => d.tipo === 'defeito_estoque';
  return livres.map((d) => comoItem(d, pecas[d.id], ehDeEstoque));
}

module.exports = { doadoresDisponiveis, guardadoEmDefeito };
