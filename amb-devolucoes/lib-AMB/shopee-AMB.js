// ============================================================
// amb-devolucoes/lib-AMB/shopee-AMB.js         (AMB Devol. b53)
// ------------------------------------------------------------
// Devolucoes da SHOPEE via o proxy interno do shopee-nf-sync —
// la vivem os tokens saudaveis das lojas; aqui so consultamos.
// Porta fiel do lib/shopee-proxy.js da GOOD, trocando a loja.
//
// A AMB usa as MESMAS SHOPEE_PROXY_URL e SHOPEE_PROXY_KEY da
// GOOD (mesmo servico do Render, vars sem prefixo) e muda so a
// LOJA no caminho: /amb/interno/devolucoes. Se o shopee-nf-sync
// nao tiver a loja 'amb' cadastrada, a rota de diagnostico
// /amb/shopee/teste mostra o erro exato.
// ============================================================

// ⚠️ b362 - O SHOPEE VIRA FABRICA (3 de 13).
//
// Era instancia unica do processo: o cache de devolucoes e o estado da
// chegada eram compartilhados. Duas empresas e uma veria o pedido da outra.
//
// 📌 ENVOLVO SEM REINDENTAR, como nos anteriores.
//
// ⚠️ SO `AMB_SHOPEE_LOJA` E POR EMPRESA. `SHOPEE_PROXY_URL` e
// `SHOPEE_PROXY_KEY` sao do SERVICO (o mesmo proxy atende as 3 lojas, por
// isso o repo do proxy e multi-loja) — parametrizar essas duas seria
// inventar uma separacao que nao existe e quebraria o proxy.
//
// ⚠️ E ha 4 timers aqui: como no magalu, quem os liga e o app, UMA vez.
// 29/10 — devolucao da Shopee que NAO vai chegar nada (regra unica, a GOOD usa a mesma em lib/shopee-proxy.js):
// so reembolso, ou com retorno mas nunca postada (sem rastreio, transporte nao iniciado e o prazo de postar vencido
// ha mais de 2 dias). Na duvida (campo ausente), devolve false: continua 'em transito'.
function naoVemNada(d) {
  if (!d) return false;
  if (d.return_solution === 1) return true;
  const semRastreio = !d.tracking_number;
  // o transporte so e conhecido quando o shopee-sync consultou o detalhe; null/ausente = nao sei -> nao classifica
  const rls = d.reverse_logistics_status;
  const naoIniciou = rls != null && (rls === '' || /NOT_STARTED/i.test(String(rls))) && !d.logistics_status;
  const prazo = Number(d.return_ship_due_date) || 0;
  return d.return_solution === 0 && semRastreio && naoIniciou && prazo > 0 && (Date.now() / 1000) > prazo + 2 * 86400;
}

function criar(cfgEmpresa) {
  const { PREFIXO_SEM_EMPRESA } = require('../../lib/empresas');   // b662 - nunca ler as envs da AMB por fallback
  // ⚠️ b400 - a etiqueta do log diz QUAL EMPRESA.
  //
  // Era `[AMB/...]` fixo: o Render junta o log das duas no MESMO lugar,
  // e um erro da Girassol apareceria como AMB.
  //
  // 📌 CONST dentro da fábrica, nunca `let` no módulo — foi o erro que
  // cometi no b396: a 2ª empresa sobrescrevia a etiqueta da 1ª.
  const _TAG = String((cfgEmpresa && cfgEmpresa.PREFIXO_ENV) || PREFIXO_SEM_EMPRESA)
    .replace(/_$/, '');
const _PREFIXO = String((cfgEmpresa && cfgEmpresa.PREFIXO_ENV) || PREFIXO_SEM_EMPRESA);
'use strict';
const { SEM_EMPRESA } = require('../../lib/empresas');   // b661 - nunca cair na AMB
const { criarPrazo, PrazoEstourado } = require('../../lib/prazo-total');   // b743 (V-07): prazo TOTAL do bipe na Shopee
const indisp = require('../../lib/shopee-indisponivel');   // 23/12 (Codex A267): a consulta que falhou nao e "nao e Shopee"
const PRAZO_BIPE_MS = Number(process.env.SHOPEE_BIPE_PRAZO_MS) > 0 ? Number(process.env.SHOPEE_BIPE_PRAZO_MS) : 20000;

const URL_PROXY = (process.env.SHOPEE_PROXY_URL || '').replace(/\/+$/, '');
const KEY_PROXY = process.env.SHOPEE_PROXY_KEY || '';
// ⚠️ apontamento do Codex no PR #325 (P1): o `|| 'amb'` cravado aqui e
// exatamente o tipo de fallback que este PR diz ter removido — sem a env
// por empresa, a 2a empresa consultaria a loja da AMB no proxy, achando que
// e a dela. O fallback agora usa a CHAVE DE DADOS da propria ficha (a mesma
// que o `config-da-empresa.js` ja usa pra `shopee.loja`), que bate com 'amb'
// hoje e passa a ser 'girassol' quando ela subir.
const LOJA = process.env[_PREFIXO + 'SHOPEE_LOJA']
  || (cfgEmpresa && cfgEmpresa.EMPRESA) || SEM_EMPRESA;   // b661: sem empresa = loja invalida no proxy, nao a da AMB

const cfg = {
  url: URL_PROXY, loja: LOJA,
  get ativo() { return !!(URL_PROXY && KEY_PROXY); },
};

// ⚠️ b349 - gaveta do Shopee: SHP.cache de devolucoes + estado da chegada.
//
// ⚠️ O `cfg` fica FORA de proposito: ele e INTERFACE PUBLICA (esta no
// `module.exports` e quem chama le `shopee.cfg`). Renomear quebraria os
// chamadores — e o que eu preciso isolar e o ESTADO, nao a fachada.
// ⚠️ b355 - PASSO 3: fabrica do estado deste modulo.
//
// cache de devolucoes + estado da chegada.
//
// Mesma tecnica das fatias 1 e 2: a gaveta continua existindo com o
// mesmo nome, mas NASCE de uma funcao — entao o passo 3 cria uma por
// empresa em vez de uma por processo. Comportamento identico hoje.
function criarEstadoShopee() {
  return {
    shp: {
  cache: { ts: 0, dados: [] },
  chegada: new Map(),
  chegadaRodando: false,
  chegadaErro: null,
},
  };
}

// ⚠️ a instancia de hoje VEM da fabrica — sem duas fontes do mesmo estado
const _EST = criarEstadoShopee();
const SHP = _EST.shp;
// (SHP.cache -> SHP.cache — b349)

// b743: `prazo` (opcional) e o relogio unico do bipe — sem ele (pre-aquecimento, espreita) vale o fetch de sempre
async function buscarDevolucoesProxy(forcar, prazo) {
  if (!cfg.ativo) return null;                     // integracao desligada
  const idade = Date.now() - SHP.cache.ts;
  if (!forcar && SHP.cache.ts > 0 && idade < 5 * 60 * 1000) return SHP.cache.dados;

  const url = `${URL_PROXY}/${LOJA}/interno/devolucoes${forcar ? '?refresh=1' : ''}`;
  const r = prazo ? await prazo.fetch(url, { headers: { 'x-internal-key': KEY_PROXY } }, forcar ? 'refresh' : 'lista')
                  : await fetch(url, { headers: { 'x-internal-key': KEY_PROXY } });
  const d = prazo ? await prazo.json(r, forcar ? 'refresh' : 'lista') : await r.json().catch(() => null);
  if (!d || !d.ok) {
    throw new Error(`proxy shopee (loja ${LOJA}): ` + (d && d.erro ? d.erro : 'HTTP ' + r.status));
  }
  SHP.cache = { ts: Date.now(), dados: d.devolucoes || [], faltou: indisp.faltouNaLista(d) };
  return SHP.cache.dados;
}

// ============================================================
// b50 - FASE 3: DATA REAL DE SHP.chegada NO ESTOQUE (API oficial)
// ------------------------------------------------------------
// O status da devolucao NAO diz quando (nem se) a mercadoria
// chegou aqui. Quem sabe isso e o rastreio REVERSO da Shopee,
// exposto pela rota /:loja/devolucao?order_sn= do shopee-nf-sync
// (mesmo servico do proxy — reusa SHOPEE_PROXY_URL/KEY).
// Retorna { chegou_no_estoque, chegou_em }.
//
// Padrao igual ao das datas de entrega do ML: SHP.cache em memoria,
// fila em background (a rota e LENTA — varre janelas de 15 dias),
// e o card mostra o estimado ate a data real chegar.
// ============================================================
// (SHP.chegada -> SHP.chegada — b349)
// (SHP.chegadaRodando -> SHP.chegadaRodando — b349)
// (SHP.chegadaErro -> SHP.chegadaErro — b349)

/* 28/12/2026 (Codex A272, o outro lado do Shopee #53): a venda pode ter DUAS devolucoes, e o servico passou a recusar a pergunta que nao diz qual
   (409 "ambigua"). O card sabe o numero da devolucao dele: vai junto, e a resposta fica guardada por DEVOLUCAO — por venda, a chegada de uma
   aparecia no card da outra. */
const chaveDaChegada = (returnSn, orderSn) => String(returnSn || orderSn || '');
async function consultarChegada(orderSn, returnSn) {
  // 17/12/2026: a chave ia TAMBEM na URL (`&k=`), alem do header. URL vai pra mensagem de erro de rede, log de proxy e
  // historico; o servico aceita o header nesta rota (x-internal-key). Fica so o header.
  const url = `${URL_PROXY}/${LOJA}/devolucao?order_sn=${encodeURIComponent(orderSn)}` + (returnSn ? `&return_sn=${encodeURIComponent(returnSn)}` : '');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);          // a rota varre 15d por vez
  try {
    const r = await fetch(url, {
      headers: { 'x-internal-key': KEY_PROXY },             // a chave vai so aqui (17/12)
      signal: ctrl.signal,
    });
    const d = await r.json().catch(() => null);
    const raiz = (d && d.devolucao) || d || {};
    return {
      http: r.status,
      chegou: raiz.chegou_no_estoque === true,
      quando: raiz.chegou_em || null,
      erro: (d && d.ok === false) ? (d.erro || 'resposta ok:false') : null,
    };
  } finally { clearTimeout(t); }
}

/** Dispara em background a consulta da chegada real dos cards Shopee. */
function dispararChegadas(cards) {
  if (!cfg.ativo || SHP.chegadaRodando) return;
  const porChave = new Map();
  for (const c of cards || []) if (c && c.pedido) { const k = chaveDaChegada(c.return_sn, c.pedido); if (!porChave.has(k)) porChave.set(k, c); }
  const fila = [...porChave.keys()]
    .filter(k => {
      const e = SHP.chegada.get(k);
      if (!e) return true;
      if (e.v) return false;                                  // ja tem data real: permanente
      if (e.chegou === false) return (Date.now() - (e.ts || 0)) > 30 * 60000;  // reconfere depois
      return (e.tent || 0) < 4;                               // erro: tenta de novo
    })
    .slice(0, 15);                                            // rota lenta: poucos por rodada
  if (!fila.length) return;
  SHP.chegadaRodando = true;
  (async () => {
    for (const k of fila) {
      const antes = SHP.chegada.get(k) || { tent: 0 }, card = porChave.get(k);
      try {
        const r = await consultarChegada(card.pedido, card.return_sn);
        SHP.chegada.set(k, {
          v: r.chegou ? r.quando : null,
          chegou: r.chegou,
          tent: (antes.tent || 0) + 1,
          http: r.http, ts: Date.now(),
        });
        if (r.erro) SHP.chegadaErro = `HTTP ${r.http}: ${r.erro}`;
        else if (r.http >= 400) SHP.chegadaErro = `HTTP ${r.http}`;
        else SHP.chegadaErro = null;
      } catch (e) {
        SHP.chegada.set(k, { v: null, chegou: null, tent: (antes.tent || 0) + 1,
          http: 'exc', ts: Date.now() });
        SHP.chegadaErro = 'excecao: ' + String(e.message || e).slice(0, 60);
      }
      await new Promise(r => setTimeout(r, 500));
    }
    const comData = [...SHP.chegada.values()].filter(e => e.v).length;
    console.log(`[${_TAG}/SHOPEE] chegada real: ${comData} com data / ${SHP.chegada.size} consultadas`);
  })().catch(() => {}).finally(() => { SHP.chegadaRodando = false; });
}

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Acha a devolucao Shopee pelo que o estoquista bipar: tracking
 * SPX (BR...), return_sn ou order_sn. Mesmas 3 comparacoes da
 * GOOD: normalizado, so-digitos e token BR embutido.
 */
/**
 * b53 - INSUCESSO DE ENTREGA: quando a entrega falha, a Shopee CANCELA o
 * pedido e reembolsa SEM criar devolucao — entao o pacote chega no galpao
 * com etiqueta "SPX Insucesso" e o bipe nao achava nada (get_return_list
 * nao traz esses).
 * O servico shopee-nf-sync ja resolve isso e nao estava sendo usado:
 *   ?pedido=ORDER_SN  -> get_order_detail, devolve se estiver CANCELLED
 *   ?tracking=BR...   -> indice tracking->pedido dos cancelados (pre-aquecido)
 * Os dois devolvem no MESMO formato dos itens da lista, entao o card trata igual.
 */
// b746 (Codex #608): `vias` limita as consultas — `['tracking']` e o indice pre-aquecido (barato, vai ANTES do
// refresh); `['pedido']` e o get_order_detail (pode travar: fica DEPOIS do refresh, como na GOOD). Sem `vias`, as duas.
async function consultarPedidoCancelado(codigo, prazo, vias = ['tracking', 'pedido'], anot = null) {
  if (!cfg.ativo) return null;
  const cod = String(codigo || '').trim();
  if (!cod) return null;
  // etiqueta de insucesso traz o BR do rastreio; codigo alfanumerico curto e order_sn
  const ehTracking = /^[A-Z]{2}[A-Z0-9]{8,}$/i.test(cod.replace(/[^A-Za-z0-9]/g, ''));
  const ordem = ehTracking ? ['tracking', 'pedido'] : ['pedido', 'tracking'];
  const tentativas = ordem.filter((v) => vias.includes(v)).map((v) => `${v}=${encodeURIComponent(cod)}`);
  for (const qs of tentativas) {
    try {
      const r = prazo ? await prazo.fetch(`${URL_PROXY}/${LOJA}/interno/devolucoes?${qs}`, { headers: { 'x-internal-key': KEY_PROXY } }, 'pedido-cancelado:' + qs.split('=')[0])
                      : await fetch(`${URL_PROXY}/${LOJA}/interno/devolucoes?${qs}`, { headers: { 'x-internal-key': KEY_PROXY } });
      const d = prazo ? await prazo.json(r, 'pedido-cancelado') : await r.json().catch(() => null);
      // 23/12 (Codex A267): a consulta que o servico recusou (erro, ok:false, corpo ilegivel) fica ANOTADA com a etapa
      const fD = indisp.falhaDaConsulta(r, d); if (fD && anot) anot.falhou(qs.split('=')[0] === 'tracking' ? 'indice-tracking' : 'pedido-cancelado', fD);
      if (d && d.ok && d.encontrado && d.devolucao) {
        console.log(`[${_TAG}/SHOPEE] insucesso/cancelado achado via ${qs.split('=')[0]}: ${d.devolucao.order_sn}`);
        return d.devolucao;
      }
    } catch (e) { if (e instanceof PrazoEstourado) throw e; if (anot) anot.falhou(qs.split('=')[0] === 'tracking' ? 'indice-tracking' : 'pedido-cancelado', (e && e.message) || e); /* tenta a proxima via */ }
  }
  return null;
}

// b743 (V-07): a sequencia inteira (lista → refresh → pedido cancelado) corre num PRAZO TOTAL (SHOPEE_BIPE_PRAZO_MS,
// 20s). Estourou = resultado DEGRADADO { degradado: true, motivo, etapa } — "a Shopee nao respondeu a tempo" e
// diferente de "nao e Shopee", e a tela precisa saber qual dos dois foi.
async function acharDevolucao(codigo, opcoes = {}) {
  const prazo = criarPrazo(opcoes.prazoMs || PRAZO_BIPE_MS);
  try {
    return await _acharDevolucao(codigo, prazo);
  } catch (e) {
    if (!(e instanceof PrazoEstourado)) throw e;
    console.warn(`[${_TAG}/SHOPEE] bipe ${codigo}: ${e.message} - resultado degradado`);
    return { hit: null, qtd: SHP.cache.ts ? SHP.cache.dados.length : 0, usouRefresh: e.etapa === 'refresh',
             degradado: true, etapa: e.etapa, motivo: 'Shopee nao respondeu a tempo (' + e.message + ')', decorridoMs: e.decorridoMs };
  }
}
async function _acharDevolucao(codigo, prazo) {
  const vazio = { hit: null, qtd: -1, usouRefresh: false };
  const alvo = norm(codigo);
  if (!alvo || alvo.length < 6) return vazio;
  const alvoDig = String(codigo).replace(/\D/g, '');
  const mTok = String(codigo).toUpperCase().match(/BR[A-Z0-9]{9,}/);
  const alvoTok = mTok ? mTok[0] : null;

  let lista = await buscarDevolucoesProxy(false, prazo);
  if (lista === null) return vazio;

  const casa = (d) => [d.tracking_number, d.return_sn, d.order_sn].some(v => {
    if (!v) return false;
    const n = norm(v);
    if (n === alvo) return true;
    if (alvoDig.length >= 8 && String(v).replace(/\D/g, '') === alvoDig) return true;
    if (alvoTok && n.includes(alvoTok)) return true;
    return false;
  });

  let hit = lista.find(casa) || null;
  let usouRefresh = false;
  const anot = indisp.criarAnotador();   // (A267) as consultas que falharam neste bipe

  // b743: token BR... que nao casou na lista pode ser INSUCESSO (nunca esta na lista de returns). Consulta o
  // indice ANTES do refresh de 30-40s — senao o prazo total estoura no refresh e o pacote nunca e achado
  // (mesma ordem da GOOD, v3.48). b746 (Codex #608): SO o indice de tracking vem antes — o `?pedido=`
  // (get_order_detail) pode travar e comeria o prazo de um refresh que acharia a devolucao recem-criada.
  let jaConsultouTracking = false;
  if (!hit && alvoTok) {
    jaConsultouTracking = true;
    const cancelado = await consultarPedidoCancelado(codigo, prazo, ['tracking'], anot);
    if (cancelado) return { hit: cancelado, qtd: (lista || []).length, usouRefresh, viaPedidoCancelado: true };
  }

  // Nao achou na SHP.cache: forca uma leitura fresca antes de desistir —
  // a devolucao pode ter nascido nos ultimos minutos.
  if (!hit) {
    try {
      lista = await buscarDevolucoesProxy(true, prazo);
      usouRefresh = true;
      hit = lista.find(casa) || null;
    } catch (e) { if (e instanceof PrazoEstourado) throw e; anot.falhou('refresh', (e && e.message) || e); /* fica com a SHP.cache (A267: anotado) */ }
  }

  // b53 - ULTIMA VIA: nao esta na lista de devolucoes SOLICITADAS. Pode ser
  // INSUCESSO DE ENTREGA (Shopee cancela o pedido, nao abre devolucao) —
  // pergunta direto pra Shopee pelo tracking da etiqueta ou pelo order_sn.
  if (!hit) {
    const cancelado = await consultarPedidoCancelado(codigo, prazo, jaConsultouTracking ? ['pedido'] : ['tracking', 'pedido'], anot);
    if (cancelado) return { hit: cancelado, qtd: (lista || []).length, usouRefresh, viaPedidoCancelado: true };
  }
  // b263 - os campos novos da Shopee (validos a partir de 17/08/2026) viajam
  // junto do hit: `is_partial_quantity_return` (volta so parte da quantidade)
  // e `is_refund_amount_adjusted` (reembolso menor que o maximo). Enquanto a
  // Shopee nao os enviar, ficam `undefined` e o card nao mostra nada — nao
  // inventamos aviso a partir de dado ausente.
  if (!hit && SHP.cache.faltou) anot.falhou('lista', SHP.cache.faltou);   // (28/12, A271) nao achei, mas nao li tudo
  return anot.aplicar({ hit, qtd: (lista || []).length, usouRefresh }, prazo.decorrido());
}

/** Classifica a lista pra o painel "a espreita". */
async function resumoEspreita() {
  let lista = null;
  try { lista = await buscarDevolucoesProxy(false); }
  catch (e) { return { quente: false, erro: e.message, em_transito: [] }; }
  if (lista === null) return { quente: false, desligada: true, em_transito: [] };

  const dias = (v) => {
    if (!v) return null;
    const ms = /^\d{10}$/.test(String(v)) ? Number(v) * 1000 : Date.parse(v);
    return isFinite(ms) ? Math.floor((Date.now() - ms) / 864e5) : null;
  };
  // Status que significam "acabou" — lista construida na GOOD com
  // dados reais (o ACCEPTED sozinho NAO e final).
  const FIM = /DONE|CLOSED|CANCELLED|REFUND_PAID|SELLER_COMPENSAT/i;

  const emTransito = [], entregues = [];
  let encerradas = 0, soReembolso = 0, nuncaPostadas = 0;
  for (const d of lista) {
    const st = String(d.status || '');
    const lst = String(d.logistics_status || d.logistic_status || '');
    // b37 - DELIVERY_DONE = devolução ENTREGUE. Antes isso era
    // descartado como "encerrada" (mesma falha herdada da GOOD) —
    // mas entregue SEM bipe é exatamente o alerta do bloco vermelho.
    const entregouLst = /DELIVERY_DONE/i.test(lst);
    if (!entregouLst && FIM.test(st)) { encerradas++; continue; }
    // 29/10 (dono: 60 devolucoes 'ACCEPTED' de julho a setembro na espreita da Girassol) — com o shopee-sync #30 a
    // lista passou a trazer a SOLUCAO e os PRAZOS. Duas situacoes nao sao 'em transito' e nao vao chegar nada:
    //   so reembolso (return_solution 1): o comprador fica com o produto;
    //   nunca postada: com retorno, mas sem rastreio, transporte nao iniciado e o prazo pra postar ja venceu.
    // Entregue continua indo pro bloco 'chegou' (vem antes). Sem esses campos (shopee-sync antigo), nada muda.
    if (!entregouLst && naoVemNada(d)) { (d.return_solution === 1 ? soReembolso++ : nuncaPostadas++); continue; }
    // b17 - o proxy ja entrega motivo e itens; traduzimos o motivo
    // pra linguagem de galpao e passamos os itens adiante.
    const MOTIVO = { CHANGE_MIND: 'arrependimento', NOT_RECEIPT: 'não recebeu',
      DAMAGED: 'chegou danificado', DEFECTIVE: 'defeito', WRONG_ITEM: 'item errado',
      MISSING_PART: 'incompleto' };
    const card = {
      marketplace: 'shopee',
      pedido: d.order_sn || null,
      tracking: d.tracking_number || d.return_sn || null,
      return_sn: d.return_sn || null,
      status: [st, lst].filter(Boolean).join(' / ') || null,
      dias_em_transito: dias(d.create_time || d.data || d.created_at),
      desde: (() => {
        const t = d.create_time || d.data || d.created_at;
        if (!t) return null;
        const n = Number(t);
        const dt = new Date(Number.isFinite(n) && n > 1e9 && n < 1e12 ? n * 1000 : t);
        return isNaN(dt) ? null : dt.toISOString();
      })(),
      motivo_curto: MOTIVO[String(d.reason || '').toUpperCase()] || d.reason || null,
      itens: (d.itens || []).slice(0, 3).map(i => ({ titulo: i.nome || null, sku: i.sku || null, qtd: i.qtd || 1 })),
    };
    // b50 - CONSTATADO vence DEDUZIDO: se o rastreio reverso ja disse
    // que chegou (e quando), o card usa a DATA REAL e vai pro quadro
    // "chegou na sua matriz". Sem esse dado, mantem o comportamento
    // antigo (DELIVERY_DONE = entregue, data estimada da abertura).
    // Nunca REBAIXA um card por chegou:false — a janela de busca da
    // API e limitada e um falso negativo esconderia trabalho real.
    const _ch = SHP.chegada.get(chaveDaChegada(d.return_sn, d.order_sn));
    const _chegouReal = !!(_ch && _ch.chegou === true && _ch.v);
    if (_chegouReal) {
      entregues.push({ ...card, dias_desde: dias(_ch.v),
        data_precisa: true, entregue_em: _ch.v });
    } else if (entregouLst) {
      entregues.push({ ...card, dias_desde: card.dias_em_transito,
        data_precisa: false, entregue_em: null });
    } else {
      emTransito.push(card);
    }
  }
  entregues.sort((x, y) => (x.dias_desde ?? 9999) - (y.dias_desde ?? 9999));
  emTransito.sort((x, y) => (y.dias_em_transito || 0) - (x.dias_em_transito || 0));
  // b50 - busca a chegada real em background (entregues primeiro).
  // Na 1a passada o card sai estimado; nas seguintes ja vem com a data.
  dispararChegadas([...entregues, ...emTransito]);
  return { quente: true, em_transito: emTransito.slice(0, 60),
    // b521 - AUDITORIA (Codex, 04/10): o corte de 60 e da TELA; a captura persistente recebe TODAS (as mais novas
    // ficavam de fora quando havia mais de 60 a caminho — ordem: as mais antigas primeiro).
    em_transito_todas: emTransito,
    entregues: entregues.slice(0, 60), encerradas_indice: encerradas,
    so_reembolso: soReembolso, nunca_postadas: nuncaPostadas,
    chegadas: {
      consultadas: SHP.chegada.size,
      com_data: [...SHP.chegada.values()].filter(e => e.v).length,
      ainda_nao: [...SHP.chegada.values()].filter(e => e.chegou === false).length,
      erro: SHP.chegadaErro,
    } };
}

function preAquecer() {
  if (!cfg.ativo) {
    console.log(`[${_TAG}/SHOPEE] desligada - falta SHOPEE_PROXY_URL/KEY no servico`);
    return;
  }
  // 90s depois do boot (a GOOD usa 30s; aqui atrasamos pra nao
  // somar com o pre-aquecimento dela no mesmo instante) e depois
  // renova a cada 8 minutos.
  setTimeout(() => {
    buscarDevolucoesProxy(false)
      .then(l => console.log(`[${_TAG}/SHOPEE] cache pre-aquecida: ${(l || []).length} devolucoes (loja ${LOJA})`))
      .catch(e => console.warn(`[${_TAG}/SHOPEE] pre-aquecimento falhou:`, e.message));
  }, 90 * 1000).unref();
  setInterval(() => {
    buscarDevolucoesProxy(false).catch(() => { /* proxima rodada tenta */ });
  }, 8 * 60 * 1000).unref();
}


return { cfg, buscarDevolucoesProxy, acharDevolucao, resumoEspreita, preAquecer,
  consultarChegada, dispararChegadas, consultarPedidoCancelado };
}

// ⚠️ so a fabrica — sem instancia padrao, pra ninguem usar a velha sem notar
module.exports = { criar, naoVemNada };
