'use strict';
// ============================================================
// lib/triagem-da-devolucao.js — O QUE A TRIAGEM DECIDIU DA NF DE DEVOLUÇÃO (22/12/2026)
// ------------------------------------------------------------
// Auditoria do Codex de 14/12, A308 ("O contrato de guarda ainda não permite reconciliar … destinos e quantidade
// recebida") e, no Mover, A001 ("Uma devolução entra no estoque bom antes de comprovar a chegada e a triagem").
//
// O 🚚 A guardar do WMS (Mover-Pedidos) lista a NF de devolução pro estoquista guardar a peça. Hoje ele só conhece a
// NOTA: quem guarda é que diz se a peça voltou com defeito — se não disser, a peça com defeito entra em posição boa,
// de onde a separação tira pra vender. O dono, 22/12: "tb tem q dizer se um produto defeito vai ser guardado numa
// posição onde seja de Defeitos tb … Pra nao misturar com produto bom".
//
// Quem sabe o que voltou e em que estado é a TRIAGEM. Esta peça responde, pra uma empresa e uma lista de ids de NF de
// devolução (o `nf_devolucao_id_bling` do card — o MESMO id que o WMS tem da nota de entrada), a composição triada:
// de cada produto, quantas peças BOAS (vão pra posição boa) e quantas com DEFEITO (só área de defeito).
//
// A triagem tem 3 caminhos, e cada um tem um destino físico:
//   ✅ aprovado   → boas
//   ⚠️ problema   → defeito
//   🔄 divergente → boas, com a marca de TROCADA (o dono, 31/12: "pra produto divergente, define depósito devolução GERAL"; até
//                   aqui, defeito). A nota de devolução sai com o produto X da VENDA — é ele que o Bling baixou — e quem chegou
//                   foi o Y: "no WMS, no A GUARDAR, refletisse os produtos que de fato vieram divergentes". O item do Y leva
//                   `trocadas` (quantas das peças vieram no lugar do que a nota diz) e o `titulo` dele: o WMS troca o X pelo Y.
// A devolução DIVIDIDA são dois cards da mesma nota (as boas num aprovado, as com defeito num problema): somam aqui.
//
// Rota (do SERVIÇO, como a /api/interno/origem-da-devolucao):
//   POST /api/interno/triagem-da-devolucao   cabeçalho x-admin-key: ADMIN_KEY
//        corpo { empresa: 'good'|'ambtotal'|'girassol', ids: ['123', ...] }
//     → 200 { ok: true, triagens: { '<id>': { registros, itens: [{ sku, boas, defeito, indefinido, sem_chegada, trocadas?, titulo? }] } } }
//        · o id SEM triagem não vem (o WMS sabe: ninguém triou esta nota);
//        · `indefinido`: peças de um card cujo caminho não dá pra afirmar (card antigo concluído sem a fila guardada e
//          sem prova de problema) — número errado é pior que ausente: não chuto "boa";
//        · `sem_chegada`: a ESTORNADA SEM RETORNO (o card das estornadas — lib/marcadores-estornada.js): tem card e tem
//          nota, mas ninguém bipou e a mercadoria pode nem ter voltado. Não é peça boa pra guardar: zero tarefa física;
//        · o `sku` é o que a triagem gravou no item que voltou (o da venda); card antigo sem a lista: o SKU da linha.
//     → 403 sem a chave · 400 empresa desconhecida / ids inválidos · 500 banco (nunca "sem triagem" no lugar do erro)
//
// Só produto e quantidade: nada de cliente, pedido ou valor.
// ============================================================

const { chaveConfere, idsValidos, MAX_IDS } = require('./origem-da-devolucao');
const { marcadoExcluido } = require('./defeito-excluido');
const { desfechoDoConcluido } = require('./rotas-relatorios');
const { lerTudo } = require('./ler-tudo');
const marcadoresEstornada = require('./marcadores-estornada');
const nfDeposito = require('./nf-devolucao-deposito');   // 31/12: em que deposito a nota entrou

const COLUNAS = 'id, nf_devolucao_id_bling, tipo, status, estado_atual, produto_sku, produto_titulo, produto_qtd, defeito_qtd, localizacao, itens_devolvidos, problema_descricao';
const CAMINHOS = ['aprovado', 'problema', 'divergente'];

/* o caminho da triagem deste card: 'aprovado' | 'problema' | 'divergente' | null (não dá pra afirmar).
   GOOD: mora no `tipo`. Fábrica (AMB/Girassol): no `status` enquanto o card está aberto; concluído, no `tipo` (desde 19/12,
   A303) — o concluído de antes só com a prova que a triagem do problema deixou (desfechoDoConcluido). */
function caminhoDoCard(d) {
  const tipo = String((d && d.tipo) || '').toLowerCase(), status = String((d && d.status) || '').toLowerCase();
  if (CAMINHOS.includes(tipo)) return tipo;
  if (CAMINHOS.includes(status)) return status;
  return desfechoDoConcluido(d) || null;
}

const qtdValida = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

/* as linhas da triagem → { id: { registros, itens: [{ sku, boas, defeito, indefinido, sem_chegada, trocadas?, titulo? }] } } */
function compor(linhas) {
  const porNota = new Map();
  // 31/12/2026 (o dono: "Depósito DEFEITO é um, Depósito GERAL é o resto bom pra envio") — o DEPOSITO em que a nota entrou
  // (gravado ao gerar a NF: lib/nf-devolucao-deposito.js). Entrou num deposito de DEFEITO: toda peca da nota e defeito pro
  // WMS, qualquer que tenha sido o caminho da triagem (o card aprovado emitido em DEFEITOS era guardado em posicao de
  // venda). O deposito e da NOTA (Codex #763): dois cards podem dividir a mesma nota (lib/nf-devolucao-entre-cards.js) e o
  // lancamento de estoque e um so — basta UM deles dizer DEFEITOS pra nota inteira ser defeito. So aperta: o card
  // "problema" que entrou no Geral continua defeito. Sem o deposito gravado (nota antiga): vale o caminho, como antes. A
  // escolha DEFEITOS que nenhuma nota confirmou ainda tambem conta (GPT GW02: na duvida, separa).
  const notasEmDefeito = new Set();
  for (const d of Array.isArray(linhas) ? linhas : []) {
    const id = d && d.nf_devolucao_id_bling != null ? String(d.nf_devolucao_id_bling).trim() : '';
    if (/^\d{1,20}$/.test(id) && !marcadoExcluido(d) && nfDeposito.ehDefeito(d)) notasEmDefeito.add(id);
  }
  for (const d of Array.isArray(linhas) ? linhas : []) {
    const id = d && d.nf_devolucao_id_bling != null ? String(d.nf_devolucao_id_bling).trim() : '';
    if (!/^\d{1,20}$/.test(id) || marcadoExcluido(d)) continue;
    const nota = porNota.get(id) || { registros: 0, skus: new Map() };
    porNota.set(id, nota);
    nota.registros += 1;
    const caminho = caminhoDoCard(d);
    const semChegada = marcadoresEstornada.ler(d.problema_descricao).veio_do_card === true;   // estornada sem retorno: ninguem bipou
    const emDefeito = notasEmDefeito.has(id);   // 31/12: a nota entrou num deposito de defeito (ver acima)
    const somar = (skuBruto, qtd, condicao) => {
      const sku = String(skuBruto == null ? '' : skuBruto).trim();
      if (!qtd) return;
      const chave = sku.toUpperCase();
      const it = nota.skus.get(chave) || { sku: sku || null, boas: 0, defeito: 0, indefinido: 0, sem_chegada: 0 };
      // o card manda; o item da dividida confirma (boas no aprovado, defeito no problema). Caminho desconhecido: indefinido —
      // a marca do item sozinha não promove peça pra "boa".
      const destino = semChegada ? 'sem_chegada' : emDefeito ? 'defeito' : !caminho ? 'indefinido' : ((caminho === 'aprovado' || caminho === 'divergente') && condicao !== 'defeito' ? 'boas' : 'defeito');
      it[destino] += qtd;
      if (caminho === 'divergente' && !semChegada) {   // veio no lugar do produto da nota: o WMS precisa saber qual guardar
        it.trocadas = (it.trocadas || 0) + qtd;
        const titulo = String(d.produto_titulo == null ? '' : d.produto_titulo).trim().slice(0, 160);
        if (titulo && !it.titulo) it.titulo = titulo;
      }
      nota.skus.set(chave, it);
    };
    const itens = (Array.isArray(d.itens_devolvidos) ? d.itens_devolvidos : []).filter((x) => x && typeof x === 'object' && qtdValida(x.qtd));
    if (itens.length) for (const x of itens) somar(x.sku, qtdValida(x.qtd), String(x.condicao || '').toLowerCase());
    else somar(d.produto_sku, qtdValida(d.produto_qtd) || 1, '');   // card antigo, sem a lista: a linha (o legado `produto_qtd || 1`)
  }
  const triagens = {};
  for (const [id, nota] of porNota) triagens[id] = { registros: nota.registros, itens: [...nota.skus.values()] };
  return triagens;
}

/* a rota. deps: { supabase: () => cliente|null, adminKey: () => string, obterEmpresa: (chave) => ficha (estoura na desconhecida) } */
function criarRota(deps) {
  return async function triagemDaDevolucao(req, res) {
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
      // todas as paginas: uma nota com muitos cards cortada em 1.000 viraria composicao menor, com cara de completa
      // 31/12: com a coluna do deposito; sem ela no banco (o SQL ainda nao rodou), le como antes — a falta da coluna nao
      // pode virar "nao consegui ler" (o WMS pararia de guardar toda devolucao)
      const ler = (colunas) => lerTudo(() => supabase.from(tabela).select(colunas).in('nf_devolucao_id_bling', ids).order('id', { ascending: true }));
      let data;
      try { data = await ler(COLUNAS + ', ' + nfDeposito.COLUNA); }
      catch (e) { if (!nfDeposito.colunaFalta((e && e.causa) || e)) throw e; data = await ler(COLUNAS); }
      return res.json({ ok: true, triagens: compor(data) });
    } catch (e) {
      return res.status(500).json({ ok: false, erro: 'nao consegui ler as triagens' });
    }
  };
}

module.exports = { criarRota, compor, caminhoDoCard, COLUNAS };
