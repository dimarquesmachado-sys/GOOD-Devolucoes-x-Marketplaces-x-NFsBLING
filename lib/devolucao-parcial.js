// ============================================================
// lib/devolucao-parcial.js
// ------------------------------------------------------------
// Agrupa as triagens que pertencem ao MESMO pedido, pra que o admin
// saiba se ainda falta caixa antes de emitir a NF de devolucao.
//
// ------------------------------------------------------------
// O CASO QUE PEDIU ISTO (29/08)
//
// O TikTok abre UMA solicitacao de devolucao por ITEM da nota, cada
// uma com seu proprio rastreio — ou seja, o mesmo pedido volta em
// VARIAS CAIXAS, em dias diferentes.
//
// Medido no pedido 585110624384091852 da Girassol: nota com duas
// linhas de R$ 59,90 (total R$ 114,80 com desconto), duas solicitacoes
// de R$ 57,40, dois rastreios, entregues em 31/07 e 03/08.
//
// Na bancada isso ja esta resolvido (o bipe mostra "pacote 1 de 2" e
// manda nao marcar divergencia). O que falta e do lado do ADMIN:
//
//   [stated] "faz tipo um merge, ou deixa o card tipo 1o Devolucao
//    triada / AGUARDADO 2a devolucao"
//   [stated] "As 2 sendo devolvidas e triadas, mudar a condicao do
//    card, e saberei q posso emitir a NF"
//
// Sem isso, ele emite a nota vendo so a primeira caixa — e a segunda
// chega depois, sem lugar no fluxo.
//
// ------------------------------------------------------------
// O QUE ESTE MODULO NAO FAZ
//
// Nao decide nada e nao emite nota. So OLHA as triagens ja gravadas,
// junta as do mesmo pedido e diz em que pe esta cada grupo. Quem
// emite continua sendo ele, no fluxo de sempre.
// ============================================================

/** Normaliza um identificador pra comparar: so letras e numeros. */
function limpo(v) {
  return String(v == null ? '' : v).replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/**
 * A chave que une as triagens irmas.
 *
 * O PEDIDO, e so ele. Nao uso shipment nem rastreio de proposito: eles
 * sao justamente o que MUDA entre as caixas (foi o que a gente mediu em
 * 29/08 com as duas etiquetas na mao — envio diferente, pedido igual).
 *
 * Sem pedido gravado nao da pra agrupar; a triagem fica sozinha, que e
 * o comportamento de hoje.
 */
function chaveDoGrupo(t) {
  if (!t) return null;
  const pedido = limpo(t.order_id || t.pedido);
  return pedido || null;
}

/**
 * A CAIXA de uma triagem (19/12, auditoria do Codex — A301: "uma caixa dividida e anunciada como duas caixas recebidas").
 *
 * A triagem DIVIDIDA (pecas boas e com defeito no mesmo pacote — lib/triagem-dividida.js) grava varios registros de UMA
 * chamada: o "aprovado" e um "problema" por produto, todos com a mesma chave em `grupo_triagem`. Sao UMA caixa
 * (docs/TRIAGEM-DUPLICADA.md: "os dois sao uma triagem"). A conta era por REGISTRO: uma caixa dividida, num pedido que
 * espera duas, dava "todas as 2 caixas chegaram — pode emitir a NF" com a segunda ainda a caminho.
 *
 * Registro sem `grupo_triagem` (a triagem de sempre, ou o banco ainda sem a coluna) e a propria caixa, como antes.
 */
function caixaDe(t, i) {
  const g = String((t && t.grupo_triagem) || '').trim();
  return g ? 'g:' + g : 'r:' + (t && t.id != null ? t.id : 'i' + i);
}
/** As caixas de um grupo, na ordem de chegada (a hora da caixa e a do 1o registro dela): [{ caixa, triagens }] */
function caixasDe(itens) {
  const mapa = new Map();
  (itens || []).forEach((t, i) => { const c = caixaDe(t, i); if (!mapa.has(c)) mapa.set(c, []); mapa.get(c).push(t); });
  const hora = (t) => String((t && (t.created_at || t.criado_em)) || '');
  const primeira = (ts) => ts.map(hora).sort()[0] || '';
  return [...mapa].map(([caixa, triagens]) => ({ caixa, triagens })).sort((a, b) => primeira(a.triagens).localeCompare(primeira(b.triagens)));
}

/**
 * Junta as triagens por pedido e diz o estado de cada grupo.
 *
 * `esperadoPorPedido` mapeia pedido -> quantas caixas o marketplace
 * disse que viriam. Vem da captura das devolucoes; quando o pedido nao
 * esta la, o grupo fica com esperado desconhecido e NAO se declara
 * completo — melhor ele conferir do que emitir cedo.
 */
function agrupar(triagens, esperadoPorPedido) {
  const esperado = esperadoPorPedido || {};
  const grupos = new Map();

  for (const t of (triagens || [])) {
    // b193.2 (Codex): registro SINTETICO nao conta como caixa recebida.
    //
    // O card de estornadas cria registros sem bipagem — ninguem conferiu
    // nada, e o produto pode nem ter voltado. Contando ele aqui, um pedido
    // que espera 2 caixas e teve 1 triada de verdade + 1 registro do card
    // apareceria como COMPLETO, e o dono emitiria a nota achando que tudo
    // chegou.
    //
    // O marcador vem do proprio registro, entao vale pros dois lados sem
    // precisar de campo novo.
    if (String(t && t.problema_descricao || '').includes('[ESTORNADA SEM RETORNO]')) continue;

    const chave = chaveDoGrupo(t);
    if (!chave) continue;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(t);
  }

  const saida = [];
  for (const [pedido, itens] of grupos) {
    // (A301) CAIXAS, nao registros: os registros da triagem dividida contam uma vez
    const caixas = caixasDe(itens);
    const quantasVieram = caixas.length;
    const quantasEsperadas = Number(esperado[pedido]) || null;

    // So considero COMPLETO quando sei quantas esperar E todas chegaram.
    // Desconhecido nao vira completo: emitir cedo e pior que esperar.
    const completo = quantasEsperadas != null && quantasVieram >= quantasEsperadas;
    const faltam = quantasEsperadas != null ? Math.max(0, quantasEsperadas - quantasVieram) : null;

    saida.push({
      pedido,
      triagens: itens,
      caixas,
      vieram: quantasVieram,
      esperadas: quantasEsperadas,
      faltam,
      completo,
      // uma triagem so, sem nada dizendo que ha mais: o caso normal
      parcial: quantasVieram > 1 || (quantasEsperadas != null && quantasEsperadas > 1),
      rotulo: quantasEsperadas != null
        ? (completo
            ? 'Todas as ' + quantasEsperadas + ' caixas chegaram — pode emitir a NF'
            : quantasVieram + ' de ' + quantasEsperadas + ' caixas triadas — aguardando '
              + (quantasEsperadas - quantasVieram) + ' pacote(s)')
        : (quantasVieram > 1
            ? quantasVieram + ' triagens deste pedido'
            : null),
    });
  }

  return saida;
}

/**
 * Anexa o estado do grupo em cada triagem, pra o painel exibir sem
 * precisar cruzar nada. Devolve a MESMA lista, com campos a mais.
 *
 * Feito assim de proposito: o painel ja consome a lista como esta hoje,
 * e mudar o formato quebraria a tela. Campo novo nao quebra nada.
 */
function anotar(triagens, esperadoPorPedido) {
  const grupos = agrupar(triagens, esperadoPorPedido);
  const porPedido = new Map(grupos.map((g) => [g.pedido, g]));

  return (triagens || []).map((t) => {
    const chave = chaveDoGrupo(t);
    const g = chave ? porPedido.get(chave) : null;
    if (!g || !g.parcial) return t;

    // qual das caixas esta e — ordem de chegada. (A301) Os registros da MESMA caixa (a triagem dividida) levam o MESMO
    // numero: sao dois cartoes de uma caixa so, nao a 1a e a 2a.
    const ordenadas = g.triagens.slice().sort((a, b) =>
      String(a.created_at || a.criado_em || '').localeCompare(String(b.created_at || b.criado_em || '')));
    const qual = g.caixas.findIndex((c) => c.triagens.some((x) => x.id === t.id)) + 1;

    return {
      ...t,
      parcial: {
        pedido: g.pedido,
        esta: qual || null,
        vieram: g.vieram,
        esperadas: g.esperadas,
        faltam: g.faltam,
        completo: g.completo,
        rotulo: g.rotulo,
        // ids das irmas, pro painel poder destacar juntas
        irmas: ordenadas.map((x) => x.id).filter((id) => id !== t.id),
      },
    };
  });
}

/**
 * Monta o mapa pedido -> quantas caixas esperar, a partir das devolucoes
 * capturadas do marketplace.
 *
 * So conta as ATIVAS: cancelada nao vira pacote. E so conta as que tem
 * retorno fisico — reembolso puro nunca gera caixa (metade das
 * devolucoes do TikTok, medido nas 99 da Girassol).
 */
function esperadoDeCapturadas(capturadas) {
  const mapa = {};
  for (const d of (capturadas || [])) {
    if (!d) continue;

    const status = String(d.status || '').toUpperCase();
    if (status.indexOf('CANCEL') !== -1) continue;

    // sem retorno fisico nao ha caixa
    const tipo = String(d.tipo_tiktok || d.tipo || '').toUpperCase();
    if (tipo === 'REFUND') continue;

    const pedido = limpo(d.pedido || d.order_id);
    if (!pedido) continue;
    // b282 - ⚠️ CONTA PACOTE FISICO, NAO REGISTRO.
    //
    // CASO REAL (11/09, pedido 2000018197293466 do Charles Alexandre): o
    // cliente comprou 1 unidade de 1 produto, devolveu em 1 caixa, e o
    // card disse "1 de 2 caixas triadas — aguardando 1 pacote(s)". O
    // estoquista foi orientado a ESPERAR uma caixa que nao existe, e a NF
    // de devolucao fica travada ate alguem perceber.
    //
    // A causa: `mapa[pedido] += 1` contava UM POR REGISTRO capturado. Se o
    // ML devolve 2 registros do MESMO pedido — duas claims, ou a mesma
    // claim vista por duas rotas da coleta — vira "2 caixas".
    //
    // ⚠️ O QUE IDENTIFICA UM PACOTE E O ENVIO (shipment/tracking), nao o
    // registro. Dois registros com o mesmo shipment sao O MESMO pacote.
    //
    // Sem shipment nem tracking, caio no antigo (conta o registro): melhor
    // errar pra mais numa devolucao que REALMENTE tem 2 caixas do que
    // somar pacotes inexistentes no caso comum.
    const envio = limpo(d.shipment_devolucao || d.shipment || d.shipment_id || d.rastreio || d.tracking || '');
    if (!mapa[pedido]) mapa[pedido] = { envios: new Set(), semEnvio: 0, porClaim: {}, shopeeSnRast: new Map(), shopeeRastreio: new Set(), shopeeSnVisto: new Map(), shopeeSnViajou: new Set(), shopeeVisto: 0, unidadesMl: 0 };
    // 29/10 - ⚠️ SHOPEE: A CAIXA E A DEVOLUCAO (return_sn), NAO O RASTREIO.
    //
    // CASO REAL (GOOD, pedido 260929A0A15CVV, dono 29/10): card 'CAIXA 1/2 — aguardando outra caixa' numa
    // devolucao de 1 unidade e 1 pacote. Mecanismo (lido no codigo): enquanto a devolucao esta em analise, sem
    // rastreio, a espreita usa o NUMERO DA DEVOLUCAO como rastreio; a captura grava pela chave do rastreio, e quando
    // o BR... aparece grava OUTRA linha da mesma devolucao. Dois 'envios', uma caixa — o mesmo erro da etiqueta
    // trocada do ML (14/10), mas a Shopee nao tem claim pra amarrar.
    // Regra: identidade = return_sn (da linha, ou o proprio 'rastreio' quando ele tem a cara de um: AAMMDD + 9).
    // Linha antiga com rastreio real e SEM return_sn (a GOOD nao gravava): conta no maximo tantas caixas quanto o
    // MAIOR dos dois conjuntos — nunca a soma (cada devolucao aparece uma vez como numero e uma vez como BR...).
    const snShopee = limpo(d.return_sn || (d.cru && d.cru.return_sn) || '');
    const pareceSn = (v) => /^\d{6}[0-9A-Z]{9}$/i.test(v);
    if (String(d.marketplace || '').toLowerCase() === 'shopee' || snShopee || pareceSn(envio)) {
      // Codex #508: na TRANSICAO (linha antiga sem return_sn + linha nova com ele) duas devolucoes de verdade nao podem
      // virar 1. Guardo, por devolucao, os rastreios REAIS dela; no fim (ver contagem): devolucoes com rastreio real
      // contam certas e 'cobrem' esses rastreios; as vistas so pelo numero e os rastreios antigos nao cobertos sao
      // provavelmente a mesma caixa vista dos dois lados -> conta o MAIOR dos dois, nunca a soma.
      const snRastreio = envio && pareceSn(envio) ? envio : '';
      const sn = snShopee || snRastreio;
      const rastReal = envio && !snRastreio ? envio : '';
      const mm = mapa[pedido];
      // 31/12: quando a captura viu esta linha pela ultima vez (ver a regra da solicitacao encerrada, na contagem)
      const vistoShopee = Date.parse(d.visto_por_ultimo || '') || 0;
      if (vistoShopee > mm.shopeeVisto) mm.shopeeVisto = vistoShopee;
      if (sn && vistoShopee > (mm.shopeeSnVisto.get(sn) || 0)) mm.shopeeSnVisto.set(sn, vistoShopee);
      // Codex #759: transporte que COMECOU e prova de caixa, mesmo sem o rastreio. As duas espreitas gravam o status como
      // 'devolucao / transporte' (ex.: 'ACCEPTED / LOGISTICS_PICKUP_DONE'); a 2a parte so vem quando a Shopee informou
      // o transporte. Qualquer coisa ali que nao seja 'nao iniciado' conta como caixa que viajou.
      const transporte = String(d.status || '').split(' / ').slice(1).join(' / ').trim();
      if (sn && transporte && !/NOT_STARTED/i.test(transporte)) mm.shopeeSnViajou.add(sn);
      if (sn) { const rs = mm.shopeeSnRast.get(sn) || new Set(); if (rastReal) rs.add(rastReal); mm.shopeeSnRast.set(sn, rs); }
      else if (rastReal) mm.shopeeRastreio.add(rastReal);
      else mm.semEnvio += 1;
      continue;
    }
    // 01/12 (b812) - ⚠️ ML: NUNCA MAIS CAIXAS DO QUE UNIDADES VENDIDAS.
    //
    // CASO REAL (Girassol, dono 30/11 — o 5o 'CAIXA 1/2' numa devolucao de 1 caixa): venda de 1 unidade, a MESMA claim
    // com duas etiquetas (uma MEL... vista por ultimo em ready_to_ship, outra shipped) e so 3 h entre as duas ultimas
    // vistas — dentro da folga de 6 h da regra de 14/10, que por isso nao descartou nenhuma. Cada furo desta familia
    // (registro repetido 11/09, etiqueta trocada 14/10, trecho do CD 31/10, este) foi uma forma nova de o ML mostrar o
    // MESMO pacote duas vezes, e cada conserto tapou so a forma da vez.
    // Regra que nao depende da forma: uma caixa leva pelo menos 1 unidade. A captura do ML grava em produto_qtd as
    // unidades DA VENDA (soma dos order_items: server.js e ml-returns-AMB), igual em toda linha do pedido — vale o maior.
    // So o ML: na Shopee e no TikTok produto_qtd e o que cada DEVOLUCAO cobre (2 solicitacoes de 1 unidade sao 2 caixas
    // de verdade). Sem a quantidade (linha antiga, venda nao lida) nao limita nada: na duvida, espera.
    const unidades = Number(d.produto_qtd);
    if (/^(ml|mercadolivre)$/.test(String(d.marketplace || '').trim().toLowerCase()) && Number.isInteger(unidades) && unidades > 0) {
      mapa[pedido].unidadesMl = Math.max(mapa[pedido].unidadesMl, unidades);
    }
    if (envio) mapa[pedido].envios.add(envio);
    else mapa[pedido].semEnvio += 1;
    // 14/10 - ⚠️ ETIQUETA TROCADA NAO E CAIXA NOVA.
    //
    // CASO REAL (Girassol, pedido 2000018478090602, dono 14/10): o card dizia
    // "CAIXA 1/2" numa devolucao de 1 pacote. A captura tinha 2 registros da
    // MESMA reclamacao do ML (claim 5581409961, mesmo produto, mesma NF): o ML
    // trocou a etiqueta de retorno no meio do caminho — a 1a (MEL...) ficou
    // parada em ready_to_ship e a 2a (E7SK...) foi a que viajou. Dois
    // rastreios, uma caixa.
    //
    // Regra: dentro da MESMA claim, o envio que ainda esta "pronto pra enviar"
    // e etiqueta SUBSTITUIDA quando (a) outro envio da claim ja saiu e (b) o
    // marketplace PAROU de devolve-lo — a captura nao o ve mais desde antes de
    // ver o que saiu. Codex (#489): so "outro ja saiu" nao basta — numa claim
    // com 2 caixas de verdade, a 1a pode sair antes da 2a; a 2a continua
    // aparecendo em toda captura, e por isso continua contando. No caso real,
    // a etiqueta velha sumiu 32 h antes (visto em 07/10 06h22 x 08/10 15h02).
    // Sem a data de "visto por ultimo", nao descarto (conta como antes).
    const claim = limpo(d.claim_id || (d.cru && d.cru.claim_id) || '');
    if (claim && envio) {
      const c = mapa[pedido].porClaim[claim] || (mapa[pedido].porClaim[claim] = {});
      const jaSaiu = !/^(|READY_TO_SHIP|PENDING|HANDLING|TO_BE_AGREED)$/.test(status);
      const visto = Date.parse(d.visto_por_ultimo || '') || 0;
      const e = c[envio] || (c[envio] = { saiu: false, visto: 0, cd: false });
      e.saiu = e.saiu || jaSaiu;
      if (visto > e.visto) e.visto = visto;
      // 31/10: trecho que foi pro CD DO ML (revisao) — ver a regra abaixo
      const marcaCd = (v) => v === true || String(v).toLowerCase() === 'true';
      e.cd = e.cd || marcaCd(d.no_cd_ml) || marcaCd(d.cru && d.cru.no_cd_ml);
    }
  }
  const FOLGA_MS = 6 * 60 * 60 * 1000;   // capturas rodam algumas vezes por dia: 6 h de folga antes de chamar de "sumiu"
  for (const v of Object.values(mapa)) {
    for (const envs of Object.values(v.porClaim)) {
      const lista = Object.entries(envs);
      if (lista.length < 2) continue;
      // 31/10 - ⚠️ ML COM REVISAO NO CD: a MESMA caixa viaja em DOIS envios na mesma claim.
      // CASO REAL (Girassol, pedido 2000018944533088, tosquiadeira, dono 31/10): card 'CAIXA 1/2 — aguardando outra
      // caixa' numa devolucao de 1 pacote. O ML levou do comprador pro CD dele (envio 48294903291 — 'Validamos que e o
      // produto correto') e do CD pro galpao (48361290766, o que o Ygor bipou). Os dois sairam, entao a trava da etiqueta
      // trocada (14/10, so descarta envio que NUNCA saiu) nao pegava. O trecho que foi pro CD DO ML (no_cd_ml na espreita)
      // nao e uma caixa vindo pro galpao: com outro envio na mesma claim que NAO e pro CD, ele sai da conta. Duas caixas
      // de verdade (nenhuma passando pelo CD) continuam 2; captura sem a marca nao muda nada.
      // Codex #517: as duas regras se atrapalhavam — uma etiqueta velha (nunca saiu) contava como 'outro envio' e fazia
      // a regra do CD descartar o trecho do CD; depois a regra de 14/10 descartava a etiqueta -> ZERO caixas numa
      // devolucao ativa. Ordem certa: (1) etiquetas SUPERADAS (14/10); (2) a regra do CD so olha o que sobrou;
      // (3) salvaguarda: nenhuma claim fica com zero caixa.
      const vistoDosQueSairam = Math.max(0, ...lista.filter(([, e]) => e.saiu).map(([, e]) => e.visto));
      const superada = new Set();
      if (vistoDosQueSairam) {
        for (const [envio, e] of lista) if (!e.saiu && e.visto && e.visto + FOLGA_MS < vistoDosQueSairam) superada.add(envio);
      }
      const vivas = lista.filter(([envio]) => !superada.has(envio));
      const fora = vivas.filter(([, e]) => !e.cd);
      const tirarCd = fora.length > 0 && fora.length < vivas.length;
      for (const [envio, e] of lista) if (superada.has(envio) || (tirarCd && e.cd)) v.envios.delete(envio);
      if (!lista.some(([envio]) => v.envios.has(envio))) {
        const maisRecente = lista.slice().sort((x, y) => (y[1].visto || 0) - (x[1].visto || 0))[0];
        if (maisRecente) v.envios.add(maisRecente[0]);
      }
    }
  }
  // ⚠️ converte pro formato que o resto espera (numero por pedido):
  // pacotes distintos = envios UNICOS + os que vieram sem envio nenhum
  const contagem = {};
  for (const [ped, v] of Object.entries(mapa)) {
    // 29/10: Shopee pela devolucao (Codex #508: certas + o MAIOR entre 'so pelo numero' e 'rastreio antigo nao coberto')
    // 31/12 - ⚠️ SHOPEE: SOLICITACAO QUE FOI ENCERRADA SEM NUNCA TER RASTREIO NAO E CAIXA.
    //
    // CASO REAL (Girassol, dono 31/12): 1 unidade vendida, 1 caixa devolvida, e o card dizia 'CAIXA 1/7 — aguardando 6
    // pacote(s)'. O comprador abriu a devolucao VARIAS vezes no mesmo pedido; a Shopee negou ou o comprador cancelou
    // cada uma, ate a ultima ser aprovada e voltar. Cada solicitacao tem o seu numero (return_sn), e a regra de 29/10
    // conta uma caixa por numero.
    // Por que o filtro de CANCELADA la em cima nao pegou: a captura grava o que esta na ESPREITA, e a espreita tira a
    // devolucao da lista assim que ela e cancelada ou encerrada. A linha fica no banco com o ULTIMO status em que foi
    // vista viva (em analise) e so o 'visto_por_ultimo' para de andar — ninguem nunca gravou 'cancelada' nela.
    // Regra: a solicitacao vista SO pelo numero (nunca teve rastreio: o comprador nunca postou nada) que a Shopee parou
    // de listar mais de 24 h antes de outra linha do MESMO pedido ser vista nao tem caixa vindo. Toda captura carimba a
    // lista inteira da loja com a mesma hora, entao solicitacao viva nunca fica pra tras das irmas.
    // O que NAO muda: solicitacao com rastreio OU com transporte ja iniciado (a caixa viajou) conta sempre, mesmo parada; duas em analise vistas na
    // mesma captura continuam 2; linha sem a data (antiga) conta como antes; a que marca a ultima vista nunca sai, entao
    // o pedido nunca fica com zero.
    const FOLGA_SHOPEE_MS = 24 * 60 * 60 * 1000;
    let certas = 0, soNumero = 0;
    const cobertos = new Set();
    for (const [sn, rs] of v.shopeeSnRast) {
      if (rs.size) { certas += 1; rs.forEach((t) => cobertos.add(t)); continue; }
      const visto = v.shopeeSnVisto.get(sn) || 0;
      if (visto && !v.shopeeSnViajou.has(sn) && visto + FOLGA_SHOPEE_MS < v.shopeeVisto) continue;   // encerrada sem rastreio nem transporte: nao vem caixa
      soNumero += 1;
    }
    const antigos = [...v.shopeeRastreio].filter((t) => !cobertos.has(t)).length;
    const caixas = v.envios.size + v.semEnvio + certas + Math.max(soNumero, antigos);
    contagem[ped] = v.unidadesMl > 0 ? Math.min(caixas, v.unidadesMl) : caixas;   // b812: ML nunca espera mais caixas que unidades vendidas
  }
  return contagem;
}

module.exports = { chaveDoGrupo, caixaDe, agrupar, anotar, esperadoDeCapturadas };
