'use strict';
// ============================================================
// lib/triagem-do-pedido.js — ESTE PEDIDO PASSOU NA TRIAGEM? (25/12/2026)
// ------------------------------------------------------------
// O dono, sobre as vendas que o Magalu cancelou (o DRE, no Mover-Pedidos, confere se a nota de cada uma foi cancelada,
// devolvida ou ainda vale): "ver tb se passaram na triagem do devoluções".
//
// A lib/triagem-da-devolucao.js responde pela NF de DEVOLUÇÃO; aqui a pergunta é antes dela existir: pelo número do
// pedido no marketplace (`order_id`) ou no Bling (`pedido_bling_numero`).
//
// Rota (do SERVIÇO, como as outras /api/interno):
//   POST /api/interno/triagem-do-pedido   cabeçalho x-admin-key: ADMIN_KEY
//        corpo { empresa: 'good'|'ambtotal'|'girassol', pedidos: ['1507…', 'LU-1507…', …], pedidos_bling: ['96229', …] }
//        (até 200 de cada; pelo menos um; quem pergunta manda todos os jeitos de escrever o mesmo pedido)
//     → 200 { ok: true, cards: [{ pedido, pedido_bling, caminho, sem_chegada, nf_devolucao }] }
//        · um por card da triagem; pedido sem card não vem (ninguém triou);
//        · `caminho`: 'aprovado' | 'problema' | 'divergente' | null (card antigo: não dá pra afirmar);
//        · `sem_chegada`: a estornada sem retorno — tem card, mas ninguém bipou a peça;
//        · `nf_devolucao`: o número da NF de devolução, quando o card já gerou, senão null.
//     → 403 sem a chave · 400 empresa desconhecida / lista inválida · 500 banco (nunca "sem triagem" no lugar do erro)
//
// Só número de pedido e de nota: nada de cliente, produto ou valor.
// ============================================================

const { chaveConfere } = require('./origem-da-devolucao');
const { marcadoExcluido } = require('./defeito-excluido');
const { caminhoDoCard } = require('./triagem-da-devolucao');
const { lerTudo } = require('./ler-tudo');
const marcadoresEstornada = require('./marcadores-estornada');

const MAX = 200;
const COLUNAS = 'id, order_id, pedido_bling_numero, nf_devolucao_numero, tipo, status, estado_atual, defeito_qtd, localizacao, itens_devolvidos, problema_descricao';
const texto = (v, n) => { const s = v == null ? '' : String(v).trim(); return s ? s.slice(0, n) : null; };

/* a lista que veio → limpa; [] quando não veio; null quando é inválida */
function lista(v, formato) {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX) return null;
  const l = v.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : ''));
  return l.every((x) => formato.test(x)) ? [...new Set(l)] : null;
}

function resumir(linhas) {
  return linhas.filter((d) => d && !marcadoExcluido(d)).map((d) => ({
    pedido: texto(d.order_id, 60), pedido_bling: texto(d.pedido_bling_numero, 30), caminho: caminhoDoCard(d),
    sem_chegada: marcadoresEstornada.ler(d.problema_descricao).veio_do_card === true, nf_devolucao: texto(d.nf_devolucao_numero, 20),
  }));
}

/* a rota. deps: { supabase: () => cliente|null, adminKey: () => string, obterEmpresa: (chave) => ficha (estoura na desconhecida) } */
function criarRota(deps) {
  return async function triagemDoPedido(req, res) {
    try {
      if (!chaveConfere(req.headers && req.headers['x-admin-key'], deps.adminKey())) return res.status(403).json({ ok: false });
      const b = req.body || {};
      let tabela = null;
      try { const e = deps.obterEmpresa(typeof b.empresa === 'string' ? b.empresa : ''); tabela = e && e.tabelas && e.tabelas.devolucoes; } catch (e) { tabela = null; }
      if (!tabela) return res.status(400).json({ ok: false, erro: 'empresa desconhecida' });
      const pedidos = lista(b.pedidos, /^[A-Za-z0-9-]{4,60}$/), bling = lista(b.pedidos_bling, /^\d{1,20}$/);
      if (!pedidos || !bling || !(pedidos.length + bling.length)) return res.status(400).json({ ok: false, erro: 'pedidos e pedidos_bling: listas de ate ' + MAX + ' numeros, pelo menos um' });
      const supabase = deps.supabase();
      if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
      const porId = new Map();
      for (const [coluna, valores] of [['order_id', pedidos], ['pedido_bling_numero', bling]]) {
        if (!valores.length) continue;
        for (const d of await lerTudo(() => supabase.from(tabela).select(COLUNAS).in(coluna, valores).order('id', { ascending: true }))) porId.set(String(d.id), d);
      }
      return res.json({ ok: true, cards: resumir([...porId.values()]) });
    } catch (e) {
      return res.status(500).json({ ok: false, erro: 'nao consegui ler as triagens' });
    }
  };
}

module.exports = { criarRota, resumir, COLUNAS, MAX };
