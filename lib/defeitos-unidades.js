'use strict';
// lib/defeitos-unidades.js — 22/12/2026, auditoria do Codex A290 ("Recuperar parte de uma ficha encerra todas as
// unidades dela").
//
// Uma ficha do Estoque de Defeitos pode ter MAIS DE UMA unidade (defeito_qtd). O pedido de recuperacao/descarte leva a
// quantidade dele — mas a autorizacao trocava o estado da ficha INTEIRA, e as abas classificavam pelo id da ficha: com 3
// pecas e 1 recuperada, as outras 2 saiam do saldo ativo sem ninguem ter decidido nada sobre elas.
//
// Aqui mora a conta POR UNIDADE, a mesma pra lista, pra ficha e pra decisao:
//   · o total da ficha: defeito_qtd, senao produto_qtd, senao 1 (o mesmo que a tela mostra);
//   · as saidas: a soma dos pedidos AUTORIZADOS/CONCLUIDOS, pela quantidade efetiva (a corrigida pelo admin vale sobre a
//     do pedido), separadas em recuperado e descartado;
//   · o resto continua COM DEFEITO — a nao ser que a ficha ja esteja fechada inteira (o tipo terminal na linha, ou a marca
//     de status das empresas em que o tipo nao passa no check): ai o resto fica onde a ficha foi fechada, como sempre foi
//     (o que foi fechado antes deste conserto nao volta sozinho pra prateleira — isso se confere com o dado na mao).
const TERMINAIS = ['recuperado', 'descartado'];

const totalDaFicha = (l) => (Number(l && l.defeito_qtd) > 0 ? Number(l.defeito_qtd)
  : (Number(l && l.produto_qtd) > 0 ? Number(l.produto_qtd) : 1));
const efetivaDoPedido = (p) => (Number(p && p.estoque_qtd) > 0 ? Number(p.estoque_qtd) : (Number(p && p.quantidade) || 1));
const situacaoDoPedido = (p) => (p && p.tipo === 'descarte' ? 'descartado' : 'recuperado');

/** pedidos (ja na ordem em que nasceram) → { [defeito_id]: { recuperado, descartado, ultimo } }. So conta autorizado/concluido. */
function saidasPorFicha(pedidos) {
  const m = {};
  for (const p of pedidos || []) {
    if (!p || !p.defeito_id || !['autorizado', 'concluido'].includes(p.status)) continue;
    const s = m[p.defeito_id] || (m[p.defeito_id] = { recuperado: 0, descartado: 0, ultimo: null });
    const sit = situacaoDoPedido(p);
    s[sit] += efetivaDoPedido(p);
    s.ultimo = sit;
  }
  return m;
}

/**
 * Quantas unidades da ficha estao em cada prateleira.
 *   linha  = { defeito_qtd, produto_qtd, tipo, status }
 *   saidas = a entrada dela em saidasPorFicha() (ou nada)
 *   opt.statusFechado = a marca de status de "ficha fechada" da empresa (modelo.statusDecisaoFallback), se houver
 * → { total, defeito, recuperado, descartado, principal }
 */
function reparticao(linha, saidas, opt) {
  const total = totalDaFicha(linha);
  const s = saidas || { recuperado: 0, descartado: 0, ultimo: null };
  const tipoTerminal = TERMINAIS.includes(linha && linha.tipo) ? linha.tipo : null;
  const r = { total, defeito: 0, recuperado: Number(s.recuperado) || 0, descartado: Number(s.descartado) || 0, principal: 'defeito' };
  // o tipo explicito da linha vence o pedido DIVERGENTE (ficha "recuperado" com so um pedido de descarte: e recuperada,
  // como sempre foi); os dois so convivem quando ha saida autorizada dos DOIS tipos (1 recuperada + 2 descartadas)
  if (tipoTerminal && !(r[tipoTerminal] > 0)) { r.recuperado = 0; r.descartado = 0; }
  const saiu = r.recuperado + r.descartado;
  const resto = Math.max(0, total - saiu);
  if (!saiu) {
    // sem pedido autorizado: vale o tipo da linha (o historico antigo), senao esta tudo com defeito
    if (tipoTerminal) r[tipoTerminal] = total; else r.defeito = total;
  } else if (resto > 0) {
    const statusFechado = opt && opt.statusFechado;
    const fechadaEm = tipoTerminal || (statusFechado && linha && linha.status === statusFechado ? (s.ultimo || 'recuperado') : null);
    if (fechadaEm) r[fechadaEm] += resto; else r.defeito = resto;
  }
  r.principal = r.defeito > 0 ? 'defeito'
    : (tipoTerminal || (r.recuperado > 0 && !r.descartado ? 'recuperado' : (r.descartado > 0 && !r.recuperado ? 'descartado' : (s.ultimo || 'recuperado'))));
  return r;
}

module.exports = { totalDaFicha, efetivaDoPedido, saidasPorFicha, reparticao };
