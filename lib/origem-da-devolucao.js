'use strict';
// ============================================================
// lib/origem-da-devolucao.js — DE ONDE VEIO A NF DE DEVOLUÇÃO (21/12/2026)
// ------------------------------------------------------------
// O dono, olhando o 🚚 A guardar do WMS (Mover-Pedidos), onde a NF de
// devolução aparece pro estoquista guardar a peça: "o q dá pra fazer de clicar
// em cima pra ver algum dado extra, seria se der, colocar o nome do cliente,
// alguma informação da origem tipo marketplace, se MLivre, Magalu, algo assim,
// NF de venda original, número do pedido, coisa do tipo."
//
// Quem sabe isso é o Devoluções: a triagem que gerou a NF guarda o
// `nf_devolucao_id_bling` (o id da NF de devolução no Bling — o MESMO id que o
// WMS tem da nota de entrada) junto do canal, do pedido, da NF de venda e do
// comprador. Esta peça responde, pra uma empresa e uma lista de ids de NF de
// devolução, a origem de cada uma.
//
// Rota (do SERVIÇO, não de uma empresa — como a ponte do checkout):
//   POST /api/interno/origem-da-devolucao   cabeçalho x-admin-key: ADMIN_KEY
//        corpo { empresa: 'good'|'ambtotal'|'girassol', ids: ['123', ...] }
//     → 200 { ok: true, origens: { '<id>': [{ marketplace, pedido, pedido_bling,
//             nf_venda, nf_venda_serie, cliente }] } }
//        (o id sem triagem não vem; a NF de várias triagens traz uma linha por
//        origem diferente; campo que a triagem não tem vem null — nunca inventado)
//     → 403 sem a chave · 400 empresa desconhecida / ids inválidos · 500 banco
//
// ⚠️ Devolve o NOME DO COMPRADOR, a pedido do dono, só pra quem tem a chave do
// serviço (o Mover, que mostra na tela do galpão com a sessão dele). Nada além
// do nome: sem documento, endereço, telefone ou id do comprador.
// ============================================================

const crypto = require('crypto');
const { corrigirMarketplaceExibido } = require('./marketplace-exibido');

const MAX_IDS = 50;
const COLUNAS = 'nf_devolucao_id_bling, marketplace, order_id, pedido_bling_numero, nf_numero, nf_serie, buyer_nome';

const texto = (v, n) => { const s = v == null ? '' : String(v).trim(); return s ? s.slice(0, n) : null; };

function chaveConfere(recebida, esperada) {
  const a = Buffer.from(String(recebida == null ? '' : recebida)), b = Buffer.from(String(esperada || ''));
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* os ids pedidos → a lista limpa, ou null (inválida: não é lista, vazia, grande demais, ou com algo que não é id do Bling) */
function idsValidos(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS) return null;
  const l = ids.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : ''));
  return l.every((x) => /^\d{1,20}$/.test(x)) ? [...new Set(l)] : null;
}

/* as linhas da triagem → { id: [origem, ...] } (uma por origem diferente) */
function agrupar(linhas) {
  const origens = {};
  for (const bruta of Array.isArray(linhas) ? linhas : []) {
    const id = texto(bruta && bruta.nf_devolucao_id_bling, 20);
    if (!id) continue;
    const d = corrigirMarketplaceExibido(bruta);
    const o = { marketplace: texto(d.marketplace, 30), pedido: texto(d.order_id, 60), pedido_bling: texto(d.pedido_bling_numero, 30),
      nf_venda: texto(d.nf_numero, 20), nf_venda_serie: texto(d.nf_serie, 5), cliente: texto(d.buyer_nome, 120) };
    const lista = origens[id] || (origens[id] = []);
    if (!lista.some((x) => JSON.stringify(x) === JSON.stringify(o))) lista.push(o);
  }
  return origens;
}

/* a rota. deps: { supabase: () => cliente|null, adminKey: () => string, obterEmpresa: (chave) => ficha (estoura na desconhecida) } */
function criarRota(deps) {
  return async function origemDaDevolucao(req, res) {
    try {
      if (!chaveConfere(req.headers && req.headers['x-admin-key'], deps.adminKey())) return res.status(403).json({ ok: false });
      const b = req.body || {};
      let tabela = null;
      try { const e = deps.obterEmpresa(typeof b.empresa === 'string' ? b.empresa : ''); tabela = e && e.tabelas && e.tabelas.devolucoes; } catch (e) { tabela = null; }
      if (!tabela) return res.status(400).json({ ok: false, erro: 'empresa desconhecida' });
      const ids = idsValidos(b.ids);
      if (!ids) return res.status(400).json({ ok: false, erro: 'ids: de 1 a ' + MAX_IDS + ' ids de NF (so numeros)' });
      const supabase = deps.supabase();
      if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
      const { data, error } = await supabase.from(tabela).select(COLUNAS).in('nf_devolucao_id_bling', ids);
      if (error || !Array.isArray(data)) return res.status(500).json({ ok: false, erro: 'nao consegui ler as triagens' });
      return res.json({ ok: true, origens: agrupar(data) });
    } catch (e) {
      return res.status(500).json({ ok: false, erro: 'nao consegui ler as triagens' });
    }
  };
}

module.exports = { criarRota, agrupar, idsValidos, chaveConfere, MAX_IDS, COLUNAS };
