'use strict';
// b780 — pedido do dono (21/11, AMB): bipou a etiqueta de RETIRADA do Full e a lista "vem pelo RETIRO" trouxe 23
// pecas SO com o numero do pedido ("como sei agora qual e?!"), e sem data nenhuma. Ele pediu: "titulo, produto, sku,
// qtdade, data, se tiver nome cliente, pack id, order id, tracking — o que tiver coloca la". E perguntou se o numero da
// etiqueta (codigo de barras / Ref. ID) nao resolveria.
//
// Executa o modulo de PRODUCAO (amb-devolucoes/lib-AMB/ml-returns-AMB.js, a fabrica das 3 empresas) com um cliente ML
// falso e a peca lib/retiro-bipe.js (a linha da lista, usada pelas duas rotas /api/espreita/retiro):
//   1. a peca que o CD mandou pro vendedor sai com produto (titulo/SKU/qtd), cliente, apelido, NF, pack, rastreio,
//      datas (devolucao aberta, retirada reservada, saiu do CD) e a condicao em portugues ('saleable' → 'vendável');
//   2. os numeros das operacoes de RETIRADA ficam guardados; o codigo bipado que aparece ali (igualdade exata) marca a
//      peca — de qualquer operacao WITHDRAWAL_*; numero de OUTRA operacao (entrada no Full) nao casa; pedaco nao casa;
//   3. quando a linha do tempo nao vem, a lista diz POR QUE (anuncio respondeu 403 → motivo), em vez de sumir calada.
// ⚠️ O formato das operacoes do ML aqui e INVENTADO de proposito (external_references): ninguem mediu ainda onde o
// numero da etiqueta aparece — por isso o codigo procura em QUALQUER campo das operacoes de retirada, e a lista
// devolve os campos achados (a 1a etiqueta real mostra onde esta).
// Roda com: node test/retiro-lista-completa.test.js
const path = require('path');
const { itemDoRetiro, casaComEtiqueta, condicaoML } = require('../lib/retiro-bipe');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const PED_A = '2000018239001602', PED_B = '2000019243159482', PED_C = '2000019060853696';
// Codex #632: D e do MESMO anuncio de A (inventario INVA); E: operacoes respondem 429; F: operacoes OK sem retirada
const PED_D = '2000018338961088', PED_E = '2000018499724320', PED_F = '2000018551005224';
// b785: G — as operacoes respondem 400 (conclusivo) com a mensagem do ML
const PED_G = '2000018475557724';
let opsE429 = true;   // depois vira 200: prova que o 429 e consultado de novo em ~30 min
const dia = (n) => new Date(Date.now() - n * 864e5).toISOString();
const chamadas = [];
// b785: a fila da revisao do CD e UMA consulta por vez, com pausa — medido aqui (inicio de cada /reviews e quantas em voo)
const inicioDasRevisoes = []; let revisoesEmVoo = 0, maxRevisoesEmVoo = 0;
// 19/12 (auditoria do Codex, A327): a SEGUNDA LEITURA da lista cai, de proposito, NO MEIO da revisao de F (556) — chamada
// daqui de dentro, sem relogio: nao depende da velocidade da maquina. Antes do conserto, F voltava pra fila e era buscada 2x.
let segundaLeitura = null, leuDuranteF = 0;
const ml = {
  userId: () => '1',
  chamarML: async (url) => {
    chamadas.push(url);
    if (/\/reviews$/.test(url)) {
      inicioDasRevisoes.push({ ret: (url.match(/returns\/(\d+)\/reviews/) || [])[1], t: Date.now() }); revisoesEmVoo++; maxRevisoesEmVoo = Math.max(maxRevisoesEmVoo, revisoesEmVoo);
      if (/\/556\/reviews$/.test(url) && segundaLeitura && !leuDuranteF) { leuDuranteF++; segundaLeitura(); }
      await new Promise((ok2) => setTimeout(ok2, 15));
      revisoesEmVoo--;
    }
    if (url.includes('/claims/search')) {
      if (!/status=closed/.test(url)) return { ok: true, data: { data: [] } };
      return { ok: true, data: { data: [
        { id: 71, resource: 'order', resource_id: PED_A, status: 'closed', stage: 'claim', date_created: dia(50) },
        { id: 72, resource: 'order', resource_id: PED_B, status: 'closed', stage: 'claim', date_created: dia(20) },
        { id: 73, resource: 'order', resource_id: PED_C, status: 'closed', stage: 'claim', date_created: dia(30) },
        { id: 74, resource: 'order', resource_id: PED_D, status: 'closed', stage: 'claim', date_created: dia(52) },
        { id: 75, resource: 'order', resource_id: PED_E, status: 'closed', stage: 'claim', date_created: dia(25) },
        { id: 76, resource: 'order', resource_id: PED_F, status: 'closed', stage: 'claim', date_created: dia(26) },
        { id: 77, resource: 'order', resource_id: PED_G, status: 'closed', stage: 'claim', date_created: dia(62) },
      ] } };
    }
    const mRet = /\/post-purchase\/v2\/claims\/(\d+)\/returns/.exec(url);
    if (mRet) {
      const k = { 71: ['551', PED_A, 'MLB111', 'TRKA1', 49], 72: ['552', PED_B, 'MLB222', 'TRKB2', 19], 73: ['553', PED_C, 'MLB333', 'TRKC3', 29],
        74: ['554', PED_D, 'MLB444', 'TRKD4', 51], 75: ['555', PED_E, 'MLB555', 'TRKE5', 24], 76: ['556', PED_F, 'MLB666', 'TRKF6', 25], 77: ['557', PED_G, 'MLB777', 'TRKG7', 62] }[mRet[1]];
      return { ok: true, data: {
        id: k[0], date_created: dia(k[4]),
        orders: [{ order_id: k[1], item_id: k[2] }],
        shipments: [{ tracking_number: k[3], shipment_id: 500 + Number(mRet[1]), status: 'delivered', destination: { name: 'warehouse' } }],
      } };
    }
    if (/\/post-purchase\/v1\/returns\/55[1-7]\/reviews/.test(url)) {
      const a = url.includes('/551/');
      return { ok: true, data: { reviews: [{ resource_reviews: [{ product_destination: 'seller', product_condition: a ? 'saleable' : 'unsaleable', reason_id: 'damaged' }] }] } };
    }
    if (url.startsWith('/items/MLB111')) return { ok: true, data: { inventory_id: 'INVA', seller_id: 1 } };
    if (url.startsWith('/items/MLB222')) return { ok: false, status: 403, error: { blocked_by: 'PolicyAgent' } };
    if (url.startsWith('/items/MLB333')) return { ok: true, data: { inventory_id: 'INVC', seller_id: 1 } };
    if (url.startsWith('/items/MLB444')) return { ok: true, data: { inventory_id: 'INVA', seller_id: 1 } };   // mesmo anuncio de A
    if (url.startsWith('/items/MLB555')) return { ok: true, data: { inventory_id: 'INVE', seller_id: 1 } };
    if (url.startsWith('/items/MLB666')) return { ok: true, data: { inventory_id: 'INVF', seller_id: 1 } };
    if (url.startsWith('/items/MLB777')) return { ok: true, data: { inventory_id: 'INVG', seller_id: 1 } };
    if (url.startsWith('/stock/fulfillment/operations/search') && url.includes('inventory_id=INVG')) return { ok: false, status: 400, error: { message: 'date_from out of range', error: 'bad_request' } };
    if (url.startsWith('/stock/fulfillment/operations/search') && url.includes('inventory_id=INVE')) {
      if (opsE429) return { ok: false, status: 429, error: 'too_many_requests' };
      return { ok: true, data: { results: [{ id: 900020, type: 'WITHDRAWAL_DELIVERY', date_created: dia(3), detail: { shipment: 49999999999 } }] } };
    }
    if (url.startsWith('/stock/fulfillment/operations/search') && url.includes('inventory_id=INVF')) {
      return { ok: true, data: { results: [{ id: 900009, type: 'INBOUND_RECEPTION', date_created: dia(10), external_references: [{ type: 'inbound_id', value: '66666666' }] }] } };
    }
    if (url.startsWith('/stock/fulfillment/operations/search') && url.includes('inventory_id=INVC')) throw new Error('socket hang up');
    if (url.startsWith('/stock/fulfillment/operations/search') && url.includes('inventory_id=INVA')) {
      return { ok: true, data: { results: [
        { id: 900001, type: 'INBOUND_RECEPTION', date_created: dia(200), external_references: [{ type: 'inbound_id', value: '77777777' }] },
        { id: 900002, type: 'WITHDRAWAL_RESERVATION', date_created: dia(55 - 8), external_references: [{ type: 'withdrawal_id', value: '48126024340' }] },
        { id: 900003, type: 'WITHDRAWAL_DELIVERY', date_created: dia(55 - 13), detail: { shipment: 48133297953 } },
      ] } };
    }
    const mOrd = /^\/orders\/(\d+)$/.exec(url);
    if (mOrd) {
      const a = mOrd[1] === PED_A;
      return { ok: true, data: {
        buyer: { nickname: a ? 'JOAOSILVA77' : 'MARIAB', first_name: a ? 'Joao' : 'Maria', last_name: a ? 'Silva' : 'Borges' },
        total_amount: 199.9, pack_id: a ? 2000009999000001 : null, shipping: { id: a ? 41000000001 : 41000000002 },
        order_items: [{ item: { title: a ? 'Cavalete Automotivo 3 Toneladas Par' : 'Macaco Jacare 2T', seller_sku: a ? 'CAV-3T' : 'MAC-2T' }, quantity: a ? 2 : 1 }],
      } };
    }
    if (url.includes('/invoice_data')) {
      const a = url.includes('41000000001');
      return { ok: true, data: { fiscal_key: a ? '35261012345678000199550010000123451000123456' : '35261012345678000199550020000654321000654321' } };
    }
    return { ok: false, status: 404 };
  },
};

(async () => {
  // ── a peca pura ──
  ok(condicaoML('saleable') === 'vendável' && condicaoML('unsaleable') === 'inservível' && condicaoML('outra') === 'outra' && condicaoML(null) === null,
    '  condicao do ML em portugues; valor desconhecido sai como veio (nunca some)');

  // ── a fabrica de producao, com o ML falso ──
  const mod = require(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'ml-returns-AMB.js'));
  const r = mod.criar({ clienteMl: ml, ml: { janelaDias: 120 }, PREFIXO_ENV: 'AMB_', pausaApos429Ms: 1600 });   // em producao 5 s
  await r.construirIndice();
  segundaLeitura = () => r.resumoEspreita();
  r.resumoEspreita();   // dispara a consulta da revisao do CD (fila, uma por vez, com pausa)
  let lista = [];
  for (let t = 0; t < 40; t++) {
    await new Promise((ok2) => setTimeout(ok2, 250));
    const base = r.resumoEspreita() || {};
    lista = (base.em_transito || []).filter((x) => x && x.vem_pelo_retiro);
    const prontas = lista.filter((x) => x.retiro && x.retiro.linha_do_tempo && (x.itens || []).length);
    if (prontas.length === 7) break;
  }
  ok(lista.length === 7, '  as 7 pecas que o CD mandou pro vendedor estao no retiro (' + lista.length + ')');
  const A = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_A) || {}, '48133297953');
  const B = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_B) || {}, '48133297953');
  console.log('     linha A: ' + JSON.stringify(A).slice(0, 600));

  // 0. a fila: uma por vez, com pausa (cota do ML)
  // intervalo ate a consulta SEGUINTE, por devolucao (555 = a que levou 429 nas operacoes)
  const intervalos = inicioDasRevisoes.slice(0, -1).map((x, i) => ({ ret: x.ret, ms: inicioDasRevisoes[i + 1].t - x.t }));
  const normais = intervalos.filter((x) => x.ret !== '555').map((x) => x.ms);
  const depoisDo429 = (intervalos.find((x) => x.ret === '555') || {}).ms;
  ok(inicioDasRevisoes.length === 7 && maxRevisoesEmVoo === 1, '⚠️ a revisao do CD e consultada UMA por vez (' + inicioDasRevisoes.length + ' consultas, no maximo ' + maxRevisoesEmVoo + ' em voo)');
  ok(leuDuranteF === 1, '  (A327) a segunda leitura da lista aconteceu DURANTE a revisao de F');
  ok(normais.length >= 5 && Math.min(...normais) >= 650 && Math.max(...normais) < 1500, '  com pausa entre uma e outra (' + Math.min(...normais) + '–' + Math.max(...normais) + ' ms; a pausa e 700)');
  ok(depoisDo429 == null || depoisDo429 >= 1550, '⚠️ b785: depois de um 429 a fila espera MAIS antes da proxima consulta (' + depoisDo429 + ' ms; o teste configura 1600, producao 5 s)');
  ok(depoisDo429 != null, '  (a devolucao do 429 nao foi a ultima da fila — o intervalo depois dela foi medido)');

  // 1. tudo que o sistema tem do pedido
  ok(A.produtos.length === 1 && A.produtos[0].titulo === 'Cavalete Automotivo 3 Toneladas Par' && A.produtos[0].sku === 'CAV-3T' && A.produtos[0].qtd === 2,
    '⚠️ produto: titulo, SKU e quantidade');
  ok(A.cliente === 'Joao Silva' && A.apelido === 'JOAOSILVA77', '⚠️ cliente e apelido do ML');
  ok(A.nf_numero === '12345' && A.nf_serie === '1', '  NF da venda (numero e serie da chave)');
  ok(String(A.pack_id) === '2000009999000001' && String(A.pedido) === PED_A && A.tracking === 'TRKA1', '  pedido, pack e rastreio');
  ok(!!A.devolucao_em && !!A.reservada_em && !!A.saiu_cd_em, '⚠️ datas: devolucao aberta, retirada reservada e saiu do CD');
  ok(A.condicao === 'vendável' && A.embalagem_danificada === true, '  condicao do ML em portugues ("saleable" aparecia cru na tela)');
  ok(A.linha_do_tempo && A.linha_do_tempo.anuncio_http === 200 && A.linha_do_tempo.operacoes_http === 200 && A.linha_do_tempo.operacoes === 3,
    '  linha do tempo: anuncio e operacoes responderam (3 operacoes)');

  // 2. o numero da etiqueta
  ok(!!A.casa_etiqueta && A.casa_etiqueta.nivel === 'anuncio' && /WITHDRAWAL_DELIVERY/.test(A.casa_etiqueta.via),
    '⚠️ o codigo de barras bipado aparece na retirada do anuncio de A → marcado, nivel ANUNCIO (prova o produto, nao o pedido) (' + JSON.stringify(A.casa_etiqueta) + ')');
  ok(!!casaComEtiqueta(A, '48126024340'), '⚠️ o Ref. ID tambem casa (outra operacao de retirada, outro campo)');
  ok(!casaComEtiqueta(A, '77777777'), '  numero de OUTRA operacao (entrada no Full) NAO casa');
  ok(!casaComEtiqueta(A, '4813329795') && !casaComEtiqueta(A, '481332979530') && !!casaComEtiqueta(A, ' 48133297953 '), '  pedaco ou numero maior NAO casa (so igualdade exata); espaco em volta e ignorado');
  ok(JSON.stringify(casaComEtiqueta(A, PED_A)) === '{"nivel":"pedido","via":"pedido"}' && casaComEtiqueta(A, 'TRKA1') === null && casaComEtiqueta(A, '2000009999000001').nivel === 'pedido',
    '  numero do pedido ou do pack → nivel PEDIDO (rastreio com letra nao vira numero)');
  ok(B.casa_etiqueta === null, '  a outra peca nao e marcada');

  // 3. sem linha do tempo, a lista diz por que
  ok(B.linha_do_tempo && B.linha_do_tempo.anuncio_http === 403 && /falta a permissao "Publicação e sincronização"/.test(B.linha_do_tempo.motivo || ''),
    '⚠️ anuncio negado pelo PolicyAgent (403) → a lista diz qual permissao falta, em vez de ficar sem data calada (' + JSON.stringify(B.linha_do_tempo) + ')');
  ok(B.condicao === 'inservível' && B.produtos[0] && B.produtos[0].sku === 'MAC-2T' && !B.saiu_cd_em, '  e o resto da linha vem igual (produto, condicao), so sem as datas do CD');
  ok(!chamadas.some((u) => u.startsWith('/stock/fulfillment/operations/search') && u.includes('INVB')), '  sem inventory, nao consulta operacoes');
  const C = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_C) || {}, '48133297953');
  ok(C.pedido === PED_C && C.linha_do_tempo && /^erro: socket hang up/.test(C.linha_do_tempo.motivo || '') && C.casa_etiqueta === null,
    '⚠️ a consulta das operacoes ESTOURA → a peca continua no retiro, com o motivo, sem casar nada (' + JSON.stringify(C.linha_do_tempo) + ')');
  // Codex #632 (P2): dois pedidos do MESMO anuncio trazem as mesmas retiradas → os dois casam, mas so no nivel ANUNCIO
  const D = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_D) || {}, '48133297953');
  ok(D.casa_etiqueta && D.casa_etiqueta.nivel === 'anuncio' && A.casa_etiqueta.nivel === 'anuncio' && D.inventario === 'INVA' && A.inventario === 'INVA',
    '⚠️ Codex #632: pedido D, do mesmo anuncio (INVA), casa com a mesma retirada — e por isso o casamento e nivel ANUNCIO, nunca "e deste pedido"');
  // Codex #632 (P2): falha das operacoes nao vira lista vazia calada
  const E = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_E) || {}, '48133297953');
  ok(E.linha_do_tempo && E.linha_do_tempo.operacoes_http === 429 && E.linha_do_tempo.operacoes === null && /nao responderam \(HTTP 429\) — nova tentativa em ~30 min/.test(E.linha_do_tempo.motivo || '') && E.linha_do_tempo.tentar_de_novo === true && !E.saiu_cd_em,
    '⚠️ Codex #632: operacoes com 429 → motivo na linha (nao "0 operacoes" calado) (' + JSON.stringify(E.linha_do_tempo) + ')');
  const F = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_F) || {}, '66666666');
  ok(F.linha_do_tempo && F.linha_do_tempo.operacoes === 1 && /ainda nao registrou a retirada/.test(F.linha_do_tempo.motivo || '') && F.casa_etiqueta === null,
    '  operacoes OK sem nenhuma retirada → motivo "ainda nao registrou"; numero de entrada no Full nao casa (' + JSON.stringify(F.linha_do_tempo) + ')');
  ok(A.linha_do_tempo.motivo === null && B.linha_do_tempo.motivo && C.linha_do_tempo.motivo, '  toda linha SEM data do CD tem motivo; a que tem data nao tem');
  // b785: 400 e CONCLUSIVO — diz a mensagem do ML e nao volta a consultar em 30 min
  const G = itemDoRetiro(lista.find((x) => String(x.pedido) === PED_G) || {}, '');
  ok(G.linha_do_tempo && /recusaram a consulta \(HTTP 400: .*date_from out of range/.test(G.linha_do_tempo.motivo || '') && G.linha_do_tempo.tentar_de_novo === false,
    '⚠️ b785: 400 → a linha diz o que o ML respondeu (nao so o numero), e nao e passageiro (' + JSON.stringify(G.linha_do_tempo) + ')');
  ok(C.linha_do_tempo.tentar_de_novo === true && /nova tentativa em ~30 min/.test(C.linha_do_tempo.motivo || ''), '  excecao tambem e passageira (~30 min)');

  // b785: passados 31 min, SO as passageiras (429 e excecao) sao consultadas de novo; a 429 agora responde e ganha data
  const conta = (inv) => chamadas.filter((u) => u.startsWith('/stock/fulfillment/operations/search') && u.includes('inventory_id=' + inv)).length;
  const antes = { A: conta('INVA'), E: conta('INVE'), G: conta('INVG'), F: conta('INVF') };
  opsE429 = false;
  const agoraReal = Date.now; const pulo = 31 * 60e3;
  Date.now = () => agoraReal() + pulo;
  try {
    r.resumoEspreita();
    let E2 = null;
    for (let t = 0; t < 40; t++) {
      await new Promise((ok2) => setTimeout(ok2, 250));
      const x = ((r.resumoEspreita() || {}).em_transito || []).find((y) => String(y.pedido) === PED_E);
      E2 = x ? itemDoRetiro(x, '') : null;
      if (E2 && E2.saiu_cd_em) break;
    }
    ok(E2 && E2.saiu_cd_em && E2.linha_do_tempo.motivo === null && E2.linha_do_tempo.tentar_de_novo === false,
      '⚠️ b785: a peca do 429 foi consultada de novo depois de ~30 min e ganhou a data (' + JSON.stringify(E2 && E2.linha_do_tempo) + ')');
    ok(conta('INVE') === antes.E + 1, '  a 429 consultou as operacoes de novo (1 vez)');
    ok(conta('INVA') === antes.A && conta('INVG') === antes.G && conta('INVF') === antes.F,
      '  as conclusivas (ok, 400, sem retirada) NAO foram consultadas de novo em 31 min (A ' + antes.A + '→' + conta('INVA') + ', G ' + antes.G + '→' + conta('INVG') + ', F ' + antes.F + '→' + conta('INVF') + ')');
    // A327: a leitura que caiu no meio da revisao de F nao a pos de novo na fila — do comeco ao fim, F foi buscada UMA vez
    await new Promise((ok2) => setTimeout(ok2, 900));   // (a fila teria tempo de buscar de novo: a pausa entre consultas e 700 ms)
    const revisoesDeF = inicioDasRevisoes.filter((x) => x.ret === '556').length;
    ok(revisoesDeF === 1 && conta('INVF') === 1,
      '⚠️ A327: F — lida de novo DURANTE a propria revisao — foi buscada UMA vez (revisoes ' + revisoesDeF + ', operacoes do Full ' + conta('INVF') + ')');
    ok(inicioDasRevisoes.filter((x) => x.ret === '555').length === 2, '  a passageira (E, 429) foi refeita uma vez (' + inicioDasRevisoes.filter((x) => x.ret === '555').length + ' revisoes)');
    ok(maxRevisoesEmVoo === 1, '  e o maximo de revisoes ao mesmo tempo continua UM (' + maxRevisoesEmVoo + ')');
  } finally { Date.now = agoraReal; }

  // ── A327, o caminho da FALHA: a busca que ESTOURA tambem segura a reclamacao ate publicar o erro ──
  // Outra empresa (outra instancia da fabrica: a fila e POR EMPRESA), uma reclamacao so. A consulta da revisao (so a fila
  // a faz) le a lista de novo, duas vezes, e depois estoura. Antes: a reclamacao voltava pra fila durante a busca e era
  // consultada de novo logo depois da falha. Agora: uma consulta; o erro vale ~30 min; passados 31, UMA nova tentativa.
  {
    let nRev = 0, r2 = null, falhar = true;
    const ml2 = { userId: () => '2', chamarML: async (url) => {
      if (url.includes('/claims/search')) {
        if (!/status=closed/.test(url)) return { ok: true, data: { data: [] } };
        return { ok: true, data: { data: [{ id: 71, resource: 'order', resource_id: PED_A, status: 'closed', stage: 'claim', date_created: dia(50) }] } };
      }
      if (/\/post-purchase\/v1\/returns\/551\/reviews$/.test(url)) {
        nRev++;
        if (falhar) { r2.resumoEspreita(); r2.resumoEspreita(); throw new Error('rede caiu'); }
        return { ok: true, data: { reviews: [{ resource_reviews: [{ product_destination: 'buyer', product_condition: 'saleable' }] }] } };
      }
      return ml.chamarML(url);
    } };
    r2 = mod.criar({ clienteMl: ml2, ml: { janelaDias: 120 }, PREFIXO_ENV: 'GIRASSOL_', pausaApos429Ms: 0 });
    await r2.construirIndice();
    const antesR1 = inicioDasRevisoes.length;
    r2.resumoEspreita();
    await new Promise((ok2) => setTimeout(ok2, 1000));
    ok(nRev === 1, '⚠️ A327 (falha): a busca que estourou — com a lista lida 2x no meio — foi feita UMA vez (' + nRev + ')');
    r2.resumoEspreita();
    await new Promise((ok2) => setTimeout(ok2, 900));
    ok(nRev === 1, '  o erro vale ~30 min: ler a lista de novo logo depois nao busca outra vez (' + nRev + ')');
    falhar = false;
    const real = Date.now; Date.now = () => real() + 31 * 60e3;
    try {
      r2.resumoEspreita();
      await new Promise((ok2) => setTimeout(ok2, 1000));
      r2.resumoEspreita();
      await new Promise((ok2) => setTimeout(ok2, 900));
      ok(nRev === 2, '  passados 31 min, UMA nova tentativa — e a resposta que veio vale: nao busca de novo (' + nRev + ')');
    } finally { Date.now = real; }
    ok(inicioDasRevisoes.length === antesR1 && maxRevisoesEmVoo === 1, '  e a fila da outra empresa nao foi mexida por esta (' + (inicioDasRevisoes.length - antesR1) + ' revisoes a mais)');
  }

  console.log('');
  console.log(falhas === 0 ? '=== todos passaram' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
