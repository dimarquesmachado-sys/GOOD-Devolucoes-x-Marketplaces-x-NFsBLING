/* b516 - TELA DE BIPE UNICA (unificacao multiempresa, 03/10). Era uma copia por empresa (GOOD em public/js,
   AMB/Girassol em public-AMB/js-AMB) com 212 linhas diferentes. Esta e a versao da AMB/Girassol (que ja resolvia
   tudo por empresa: APP_BASE, APP_EMPRESA, APP_PASTA_CHECKOUT, cor da marca) + o que so a GOOD tinha (aviso JA
   TRIADA, #425). Servida a TODAS: a GOOD carrega daqui; a AMB/Girassol, por JS_COMPARTILHADOS (app-AMB.js).
   A GOOD declara os dados dela no index.html antes deste arquivo. Ajuste aqui vale pras tres e pras proximas. */
// ============================================================
// busca.js - busca pela etiqueta, render do resultado completo
// v3.18.0 - 3o botao PRODUTO DIVERGENTE
// ============================================================
// Inclui: buscar, buscarLinksBling, renderizar, renderizarErro,
//         verificarTriagemExistente, renderizarBotoesTriagem,
//         renderizarTriagemDuplicata, forcarReTriagem

let ultimaBusca = null; // dados completos da ultima busca


// ev2 - o codigo passou pelo CHECKOUT OFFLINE? (etiqueta anexada / NF)
// A resposta do bipe fica em window._ultimaRespostaBipe; este bloco
// aparece em TODOS os caminhos de render (achado, serie, nome, nada).
function blocoEventosCheckout() {
  var data = window._ultimaRespostaBipe;
  if (!data || !Array.isArray(data.eventos_checkout) || !data.eventos_checkout.length) return '';
  var evs = data.eventos_checkout.map(function (e) {
    var quando = '';
    try { quando = e.criado_em ? new Date(e.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; } catch (x) {}
    var tipoLegivel = e.tipo === 'nf_anexada' ? '🧾 NF anexada' : '📎 Etiqueta anexada';
    var ped = (e.extra && e.extra.pedido) ? ' · pedido <code>' + escapeHtml(String(e.extra.pedido)) + '</code>' : '';
    return '<div style="padding:2px 0;">' + tipoLegivel + ' · <code>' + escapeHtml(e.codigo || '') + '</code>' + ped
      + (e.quem ? ' · por ' + escapeHtml(e.quem) : '') + (quando ? ' · ' + quando : '') + '</div>';
  }).join('');
  return '<div style="margin-top:10px;background:#eef3fb;border:1px solid #c9d8f0;border-radius:8px;padding:8px 10px;font-size:12.5px;color:#1c3a63;">'
    + '<div style="margin-bottom:3px;"><b>📦 Registro do checkout offline</b></div>' + evs + '</div>';
}

// b717 (P2-01, auditoria do Codex 15/11) - CADA BUSCA TEM NUMERO; SO A MAIS RECENTE PINTA A TELA. O scanner e o Enter
// disparam buscas em sequencia; se a de A demorava e a de B voltava antes, a resposta de A chegava DEPOIS e pintava por
// cima: campo com B, resultado de A, e `ultimaBusca`/`_ultimaRespostaBipe` (o payload que a triagem grava) de A. Agora
// a resposta so entra se ainda for a busca corrente; a atrasada e descartada inteira (tela, payload e loading).
let _buscaSeq = 0;

async function buscar() {
  const codigo = inputCodigo.value.trim();
  if (!codigo) { toast('Digite ou bipe um codigo', 'err'); return; }
  window._ultimoCodigoBusca = codigo;   // 29/10: a tela decide se sugere o retiro do ML (nao pra codigo da Shopee)
  const minhaBusca = ++_buscaSeq;
  const souACorrente = () => minhaBusca === _buscaSeq;

  divResultado.classList.remove('show');
  divResultado.innerHTML = '';
  divLoading.classList.add('show');
  btnBuscar.disabled = true;

  try {
    const resp = await fetch(`${window.APP_BASE || ''}/api/devolucao/identificar/${encodeURIComponent(codigo)}?_=${Date.now()}`, { cache: 'no-store' } /* b232.1: o Cache-Control do servidor nao invalida o que JA esta no cache — a URL precisa ser nova. O dono viu isso: a mesma URL devolvia resposta velha, e com ?x=1 vinha a certa */);
    // b478: HTML onde devia vir JSON = o servidor nao respondeu (Render reiniciando
    // no deploy -> 502/503, ou pagina de erro). O dono viu "Unexpected token '<',
    // <!DOCTYPE ... is not valid JSON" logo apos um deploy e nao tinha como saber.
    // Agora o aviso diz o que foi e o que fazer, com o status HTTP.
    if (!souACorrente()) return;   // b717: outra busca comecou enquanto esta esperava — descarta
    const tipo = String(resp.headers.get('content-type') || '');
    if (!/json/i.test(tipo)) {
      const reiniciando = resp.status === 502 || resp.status === 503 || resp.status === 504;
      renderizarErro((reiniciando
        ? '\u23f3 O servidor estava REINICIANDO (deploy) e ainda nao respondeu'
        : '\u26a0\ufe0f O servidor respondeu uma pagina, nao dados')
        + ' (HTTP ' + resp.status + '). Espere 30 segundos e bipe de novo.');
      return;
    }
    const data = await resp.json();
    if (!souACorrente()) return;   // b717: idem — o json() tambem e assincrono
    window._ultimaRespostaBipe = data;   // ev2 - pro bloco do checkout
    ultimaBusca = data;
    renderizar(data, resp.ok);
  } catch (err) {
    if (!souACorrente()) return;   // b717: erro de uma busca antiga nao apaga o resultado da nova
    renderizarErro('Erro de conexao: ' + err.message + ' — confira a internet e bipe de novo.');
  } finally {
    if (souACorrente()) {   // b717: o loading e o botao sao da busca corrente — a antiga nao os libera
      divLoading.classList.remove('show');
      btnBuscar.disabled = false;
      // v3.14.8: select() da foco e abre teclado virtual no celular - so faz em desktop
      if (!('ontouchstart' in window)) inputCodigo.select();
    }
  }
}

// ================ BUSCA SOB DEMANDA BLING ================
async function buscarLinksBling(orderId, dataVenda, numeroNF) {
  const btn = document.getElementById('btnBlingDemanda');
  if (!btn) return;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-mini"></span>Buscando no Bling...';

  try {
    const params = new URLSearchParams();
    if (dataVenda) params.set('data', dataVenda);
    if (numeroNF) params.set('numeroNF', numeroNF);
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    // b506 (auditoria multiempresa): com o prefixo DESTA empresa — sem ele caia na rota da GOOD
    const url = `${window.APP_BASE || ''}/api/nf/buscar-links-bling/${encodeURIComponent(orderId)}${queryStr}`;
    const resp = await fetch(url);
    const data = await resp.json();

    const containerBotoes = document.getElementById('botoesNF');
    if (!containerBotoes) return;

    if (data.ok && data.nf) {
      // Atualiza nf na busca atual pra triagem usar
      if (ultimaBusca) ultimaBusca.nf = { ...(ultimaBusca.nf || {}), ...data.nf };
      let novosBotoes = '';
      if (linkSeguro(data.nf.linkDanfe)) novosBotoes += `<a href="${linkSeguro(data.nf.linkDanfe)}" target="_blank" class="btn-action">📄 DANFE Bling</a>`;
      if (linkSeguro(data.nf.linkPdf)) novosBotoes += `<a href="${linkSeguro(data.nf.linkPdf)}" target="_blank" class="btn-action">📥 Baixar PDF</a>`;
      if (linkSeguro(data.nf.linkXml)) novosBotoes += `<a href="${linkSeguro(data.nf.linkXml)}" target="_blank" class="btn-action">📋 XML</a>`;
      if (data.nf.idBling) novosBotoes += `<a href="https://www.bling.com.br/notas.fiscais.php#edit/${encodeURIComponent(data.nf.idBling)}" target="_blank" class="btn-action azul">🔗 Editar no Bling</a>`;

      const badgeFonte = document.querySelector('.badge-fonte-ml, .badge-fonte-bling');
      if (badgeFonte) {
        badgeFonte.className = 'badge badge-fonte-bling';
        badgeFonte.textContent = 'via Bling + ML';
      }

      btn.outerHTML = novosBotoes;
    } else {
      btn.disabled = false;
      btn.style.background = '#b00020';
      btn.innerHTML = '⚠️ Nao localizado no Bling';
      setTimeout(() => {
        btn.style.background = '';
        btn.innerHTML = '🔍 Tentar Bling de novo';
        btn.disabled = false;
      }, 3000);
    }
  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = '⚠️ Erro de conexao';
  }
}

// ================ RENDER ================
function renderizar(data, ok) {
  if (!ok || !data.encontrado) {
    // v3.51 - MESMO NUMERO em series diferentes (a casa emite serie 1=normal,
    // 2=ML FULL, outras p/ Magalu/Amazon FULL). Nunca escolhemos por ele:
    // mostra as NFs lado a lado pra bater com o que esta na caixa.
    if (data.ambiguidade_nf?.opcoes?.length) {
      renderizarEscolhaSerie(data.ambiguidade_nf);
      return;
    }
    // v3.30 - candidatos por NOME (etiqueta Correios Amazon etc): lista
    // clicavel; o clique dispara a busca pela NF (fluxo que ja existe).
    if (data.candidatos_nome && data.candidatos_nome.length > 0) {
      renderizarCandidatosNome(data.erro, data.candidatos_nome);
      return;
    }
    renderizarErro(data.erro || 'Codigo nao encontrado', data.tentativas);
    // 29/10: a retirada do Full e do ML — nao sugerir pra codigo que e claramente da Shopee (pedido ou rastreio SPX)
    const _cod = String(window._ultimoCodigoBusca || '').trim();
    const _ehShopee = /^\d{6}(?=[A-Z0-9]{8}$)[A-Z0-9]*[A-Z][A-Z0-9]*$/i.test(_cod) || /^BR\d{11,}[A-Z]$/i.test(_cod);
    if (!_ehShopee) sugerirRefId(data);   // b789: etiqueta do ML sem cliente ("pacote MELI") — o numero que acha e o Ref. ID
    if (!_ehShopee) sugerirRetiro();   // b504
    mostrarCapturadas(data.capturadas);   // b523
    return;
  }

  const order = data.order || {};
  const shipment = data.shipment || {};
  const claim = data.claim || {};
  const nf = data.nf || null;

  const itemOrder = order.order_items?.[0];
  const itemShip = shipment.shipping_items?.[0];
  const buyer = order.buyer || {};
  const payment = order.payments?.[0] || {};

  // Itens: prioriza Bling (titulo limpo + EAN), fallback pro ML
  const itensBling = Array.isArray(nf?.itens) && nf.itens.length > 0 ? nf.itens : null;
  const itensML = Array.isArray(order.order_items) ? order.order_items : [];

  // Monta lista unificada de itens pra render
  let itensRender = [];
  if (itensBling) {
    // Usa Bling como fonte principal
    itensRender = itensBling.map((it, i) => ({
      titulo: it.titulo || '-',
      sku: it.sku || itensML[i]?.item?.seller_sku || '-',
      ean: it.ean || '-',
      // b235 (review do Codex) - o id do produto tem que SOBREVIVER a
      // remontagem do item aqui; sem isso o `?produtoId=` nunca era enviado
      // e a parte 1 nao servia pra nada.
      produto_id: (it.produto_id || it.produtoId || (it.produto && it.produto.id)) || null,
      quantidade: Number(it.quantidade) || itensML[i]?.quantity || 1,
      valor: it.valor || itensML[i]?.unit_price,
      mlb: itensML[i]?.item?.id || null,
      fonte: 'bling',
    }));
  } else if (itensML.length > 0) {
    // Fallback ML
    itensRender = itensML.map(it => ({
      titulo: it.item?.title || '-',
      sku: it.item?.seller_sku || '-',
      ean: '-',
      quantidade: it.quantity || 1,
      valor: it.unit_price,
      mlb: it.item?.id || null,
      fonte: 'ml',
    }));
  } else if (itemShip) {
    // Fallback super basico
    itensRender = [{
      titulo: itemShip.description || '-',
      sku: '-', ean: '-',
      quantidade: itemShip.quantity || 1,
      valor: null,
      mlb: itemShip.id || null,
      fonte: 'shipment',
    }];
  }

  // Totais agregados
  const qtdTotal = itensRender.reduce((s, i) => s + (Number(i.quantidade) || 0), 0);
  const valorTotal = order?.total_amount;
  const variacao = itemOrder?.item?.variation_attributes?.length
    ? itemOrder.item.variation_attributes.map(v => `${v.name}: ${v.value_name}`).join(' | ')
    : null;

  const buyerNome = buyer.first_name
    ? `${buyer.first_name} ${buyer.last_name || ''}`.trim()
    : '-';
  const buyerNick = buyer.nickname || '-';
  const buyerId = buyer.id || '-';

  const ehDevolucao = data.eh_devolucao;

  // v3.32 - RECADOS: aviso que o Diego prendeu a essa venda/NF. Aparece em
  // destaque no topo e exige ciencia do estoquista (fica registrado quem leu).
  // v3.35 - POR QUE ESTE PRODUTO VOLTOU (declarado ANTES do uso: na v3.34
  // a const ficava 25 linhas depois do if e quebrava com "Cannot access
  // '_mot' before initialization")
  const _mot = data.motivo_devolucao || null;

  let html = '<div class="card">';
  if (_mot) {
    const _ctx = _mot.contexto || {};
    html += '<div style="border-left:6px solid ' + _mot.cor + ';background:#fafafa;border-radius:10px;padding:11px 13px;margin-bottom:12px;">'
      + '<div style="font-size:15px;font-weight:800;color:' + _mot.cor + ';">' + escapeHtml(_mot.titulo) + '</div>'
      + '<div style="font-size:13px;color:#444;margin-top:3px;">' + escapeHtml(_mot.detalhe) + '</div>';
    if (_ctx.pontos && _ctx.pontos.length) {
      html += '<div style="font-size:12px;color:#555;margin-top:6px;background:#fff;border-radius:6px;padding:6px 8px;">'
        + '<b>O que o Mercado Livre informou:</b><br>'
        + _ctx.pontos.map(function (p) { return '• ' + escapeHtml(p); }).join('<br>')
        + '</div>';
    }
    if (_ctx.pacote_consolidado) {
      html += '<div style="margin-top:6px;background:#e3f2fd;border:1px solid #90caf9;border-radius:6px;padding:6px 8px;font-size:12px;color:#0d47a1;font-weight:700;">📦 ATENÇÃO: o Mercado Livre juntou MAIS DE UMA devolução neste mesmo pacote — confira se veio mais de um produto na caixa.</div>';
    }
    if (_mot.reclamacao_id) {
      html += '<div style="font-size:11px;color:#777;margin-top:3px;">Reclamação nº ' + escapeHtml(_mot.reclamacao_id) + '</div>';
    }
    if (_mot.risco_fraude) {
      html += '<div style="margin-top:6px;background:#c62828;color:#fff;border-radius:6px;padding:5px 8px;font-size:12px;font-weight:700;">⚠️ O Mercado Livre marcou irregularidade neste pedido — confira o produto com atenção</div>';
    }
    html += '</div>';
  }
  window._recadosPendentes = (data.recados || []).filter(rc => !rc.ciente_em).map(rc => rc.id);

  for (const rc of (data.recados || [])) html += htmlDoRecado(rc);

  // BADGES TOPO — b85: viram uma linha flex pra o botao do marketplace
  // caber no canto direito, em vez de ocupar uma linha so pra ele.
  html += '<div class="linha-selos">';
  html += ehDevolucao
    ? '<span class="badge badge-devolucao">📦 DEVOLUCAO</span>'
    : '<span class="badge badge-info">📦 ENVIO</span>';
  html += `<span class="badge badge-info">Metodo: ${escapeHtml(data.metodo || '-')}</span>`;
  // v3.28 - rotulo do marketplace conforme o metodo (era fixo "ML")
  const nomeMkt = data.magalu ? 'Magalu'
    : (data.tiktok || String(data.metodo || '').includes('tiktok')) ? 'TikTok'
    : (data.shopee || String(data.metodo || '').includes('shopee')) ? 'Shopee'
    : (String(data.metodo || '').includes('nf') || String(data.metodo || '').includes('chave')) ? (data.magalu ? 'Magalu' : 'Nota Fiscal')
    : 'Mercado Livre';
  if (order && order.id) html += `<span class="badge badge-sucesso">✅ Pedido ${nomeMkt === 'Nota Fiscal' ? '' : nomeMkt}</span>`;
  if (nf) {
    html += '<span class="badge badge-nfe">🧾 NF-e</span>';
    html += `<span class="badge badge-fonte-ml">via ${nomeMkt}</span>`;
  }

  // ── TIKTOK (v4.66): o retrato que o painel deles ja mostrava ────────
  //
  // O dono conferiu a tela do TikTok e apontou que e a mais completa
  // entre os marketplaces — rastreio, transportadora, trajeto, armazem.
  // Quase tudo ja vinha na coleta e nao aparecia aqui.
  //
  // O aviso de "NAO vem pacote" vem PRIMEIRO e em vermelho: metade das
  // devolucoes do TikTok e reembolso puro, e o estoquista precisa saber
  // disso antes de qualquer outra coisa.
  if (data.tiktok) {
    const tk = data.tiktok;
    html += '<div style="margin-top:10px;padding:10px;border-radius:8px;background:#f7f7f9;border:1px solid #ddd">';

    if (tk.vai_chegar === false) {
      html += '<div style="padding:8px;border-radius:6px;background:#ffebee;border:2px solid #c62828;'
        + 'color:#b71c1c;font-weight:700;margin-bottom:8px">'
        + '🚫 SEM DEVOLUÇÃO FÍSICA — nenhum pacote vai chegar por esta solicitação'
        + (tk.motivo_texto ? '<div style="font-weight:400;margin-top:4px">Motivo: ' + escapeHtml(String(tk.motivo_texto)) + '</div>' : '')
        + '</div>';
    } else if (tk.vai_chegar === null) {
      html += '<div style="padding:8px;border-radius:6px;background:#fff8e1;border:2px solid #f9a825;'
        + 'color:#e65100;font-weight:600;margin-bottom:8px">'
        + '⏳ Solicitação ainda EM ABERTO — pode virar devolução com retorno ou só reembolso</div>';
    }

    if (tk.combinada) {
      html += '<div style="padding:8px;border-radius:6px;background:#e8eaf6;border:2px solid #3949ab;'
        + 'color:#1a237e;font-weight:700;margin-bottom:8px">'
        + '📦📦 DEVOLUÇÃO COMBINADA — esta caixa pode ter MAIS DE UM PEDIDO</div>';
    }

    // ── O RECADO DO CLIENTE (v4.66) ────────────────────────────────
    //
    // Ideia do dono: "é tipo o recado anotação que eu faço no ADMIN pra
    // outros pedidos de outros marketplaces, só q o TIKTOK dando de
    // graça, sem trabalho manual pra mim".
    //
    // O TikTok pede pro cliente escrever o que houve, e esse texto vem na
    // coleta (return_reason_text, 99 de 99). "Produto muito pequeno,
    // diferente do que foi mostrado" diz ao estoquista o que procurar na
    // caixa — muito mais util que o motivo generico.
    //
    // Estilo igual ao recado do admin, pra ser lido do mesmo jeito.
    if (tk.motivo_texto) {
      html += '<div style="border:3px solid #1565c0;background:#e3f2fd;border-radius:10px;'
        + 'padding:12px;margin-bottom:10px">'
        + '<div style="font-weight:800;color:#0d47a1;margin-bottom:4px">💬 O QUE O CLIENTE DISSE</div>'
        + '<div style="font-size:15px;color:#0d47a1">' + escapeHtml(String(tk.motivo_texto)) + '</div>'
        + '</div>';
    }

    // b180 (Codex): TUDO que vem do TikTok passa por escapeHtml. O texto e
    // escrito pelo CLIENTE — se ele mandar HTML na reclamacao, executaria
    // aqui dentro do painel do admin. Vale pros campos tecnicos tambem:
    // nome de transportadora e endereco de armazem vem de fora.
    const linha = (rot, val) => val
      ? '<div style="margin:3px 0"><b>' + rot + ':</b> ' + escapeHtml(String(val)) + '</div>' : '';
    html += linha('Transportadora', tk.transportadora);
    html += linha('Rastreio da devolução', tk.rastreio);
    html += linha('Como o cliente devolveu', tk.metodo_devolucao);
    html += linha('Armazém de destino', tk.armazem_destino);
    html += linha('Motivo', tk.motivo);   // o texto do cliente ja apareceu acima
    html += linha('Valor do reembolso', tk.valor != null ? ('R$ ' + Number(tk.valor).toFixed(2)) : null);

    // ── PACOTE PARCIAL (v4.66) ──────────────────────────────────────
    //
    // O TikTok abre UMA solicitacao por item da nota, cada uma com seu
    // rastreio — ou seja, VARIAS CAIXAS do mesmo pedido. Sem este aviso o
    // estoquista abre a primeira, ve metade dos itens da nota e marca
    // DIVERGENCIA, quando na verdade esta tudo certo e a outra vem depois.
    //
    // Pedido dele: "se ele souber que é 1 pacote de 2, e q é parcial,
    // orientando pra ele triar só 5 unidades dessa vez, aí perfeito".
    if (tk.pacotes && tk.pacotes.length > 1) {
      const qual = tk.pacotes.findIndex((p) => p.esta) + 1;
      html += '<div style="border:3px solid #ef6c00;background:#fff3e0;border-radius:10px;'
        + 'padding:12px;margin:10px 0">'
        + '<div style="font-weight:800;color:#e65100;font-size:16px;margin-bottom:6px">'
        + '📦 ENTREGA PARCIAL — pacote ' + (qual || '?') + ' de ' + tk.pacotes.length + '</div>'
        + '<div style="color:#e65100;margin-bottom:8px">Este pedido volta em '
        + tk.pacotes.length + ' caixas separadas. <b>Confira só o que vem NESTA</b> — '
        + 'o resto chega em outra entrega, não marque divergência.</div>';

      tk.pacotes.forEach((p, i) => {
        const dest = p.esta;
        html += '<div style="margin:6px 0;padding:8px;border-radius:6px;'
          + 'background:' + (dest ? '#fff' : '#fafafa') + ';'
          + 'border:' + (dest ? '2px solid #ef6c00' : '1px solid #ddd') + '">'
          + '<b>' + (dest ? '👉 ESTA CAIXA' : 'Caixa ' + (i + 1)) + '</b>'
          + (p.rastreio ? ' · <code>' + escapeHtml(String(p.rastreio)) + '</code>' : '')
          + (p.status ? ' · ' + escapeHtml(String(p.status)) : '');
        if (p.itens && p.itens.length) {
          html += '<ul style="margin:4px 0 0 18px">';
          p.itens.forEach((it) => {
            html += '<li>' + (it.qtd != null ? escapeHtml(String(it.qtd)) + '× ' : '')
              + (it.sku ? '<code>' + escapeHtml(String(it.sku)) + '</code> ' : '')
              + escapeHtml(String(it.nome || '')) + '</li>';
          });
          html += '</ul>';
        }
        html += '</div>';
      });
      html += '</div>';
    } else if (tk.itens && tk.itens.length) {
      // caixa unica: a lista simples de sempre
      html += '<div style="margin-top:8px"><b>Itens que deveriam vir nesta devolução:</b><ul style="margin:4px 0 0 18px">';
      tk.itens.forEach((it) => {
        html += '<li>' + (it.qtd != null ? escapeHtml(String(it.qtd)) + '× ' : '')
          + (it.sku ? '<code>' + escapeHtml(String(it.sku)) + '</code> ' : '')
          + escapeHtml(String(it.nome || '')) + '</li>';
      });
      html += '</ul></div>';
    }

    // devolucao encadeada: o cliente abriu, cancelou, abriu de novo
    if (tk.anterior_id || tk.proxima_id) {
      html += '<div style="margin-top:6px;font-size:13px;color:#666">'
        + '🔗 Faz parte de uma sequência de solicitações do mesmo pedido</div>';
    }

    // ── RECORRER A NOTA DA LOJA (SPS) — SO O ADMIN (v4.xx) ──────────────
    // O admin pode contestar no TikTok quando a devolucao/avaliacao ruim NAO
    // foi culpa da loja (erro da transportadora, review que nao bate com o
    // produto), pra nao perder nota (SPS). NAO HA API pra isso: o recurso e na
    // mao, no Seller Center (Central de recursos), e o TikTok nao deixa linkar
    // o recurso DAQUELE pedido. Entao o botao abre a Central de recursos; a
    // seta "Abrir pedido na TikTok" (abaixo) abre o pedido pra ver o caso. A
    // janela do recurso e curta e so o painel do TikTok sabe se esta aberta,
    // por isso NAO ha contagem — so a data e o aviso de recorrer logo.
    if (window.__ehAdmin) {
      let dataDev = '';
      try { dataDev = tk.criado_em ? new Date(tk.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' }) : ''; } catch (e) {}
      html += '<div style="margin-top:10px;padding:10px;border-radius:8px;background:#fff3e0;border:1px solid #ef6c00">'
        + '<div style="font-weight:700;color:#e65100;margin-bottom:4px">⚖️ Recurso da nota da loja (SPS)</div>'
        + '<div style="font-size:13px;color:#7a4a10;margin-bottom:8px">'
        + (dataDev ? 'Devolução de <b>' + escapeHtml(dataDev) + '</b>. ' : '')
        + 'Se não foi culpa da loja, recorra logo — a janela é curta.</div>'
        + '<a class="selo-mkt" href="https://seller-br.tiktok.com/health-center/experience-score/appeal-center" target="_blank" rel="noopener">⚖️ Recorrer no TikTok (Central de recursos)</a>'
        + '</div>';
    }

    html += '</div>';
  }

  // b75 - BOTAO PRA ABRIR O PEDIDO NO MARKETPLACE.
  // O backend manda data.link_marketplace pronto (na Shopee ele passa
  // pelo de-para que resolve o order_sn no id interno). Se nao vier,
  // monta pelo canal identificado — assim vale pro ML e pro Magalu.
  (function () {
    let alvo = data.link_marketplace || null;
    // TikTok (v4.xx): cai DENTRO do pedido no Seller Center. O numero do
    // pedido vem na coleta do TikTok (data.tiktok.pedido), nem sempre em
    // order.id — por isso fora do if de baixo. O render passa por linkSeguro.
    if (!alvo && data.tiktok && data.tiktok.pedido) {
      alvo = { nome: 'TikTok', url: 'https://seller-br.tiktok.com/order/detail?order_no=' + encodeURIComponent(String(data.tiktok.pedido)) + '&shop_region=BR' };
    }
    if (!alvo && order && order.id) {
      const m = String(data.metodo || '').toLowerCase();
      if (data.magalu || m.includes('magalu')) {
        // Codex (revisão do PR #370, P2) - faltava o host do Mover-Pedidos
        // (igual ao Shopee, abaixo): a URL relativa abria /magalu/ir/... NESTE
        // servidor de Devoluções, que não tem essa rota -> 404.
        alvo = { nome: 'Magalu', url: 'https://mover-pedidos-aguardando-x-atendido.onrender.com/magalu/ir/' + (window.APP_EMPRESA || 'amb') + '?n=' + encodeURIComponent(String(order.id).replace(/\D/g, '')) };
      } else if (data.shopee || m.includes('shopee')) {
        alvo = { nome: 'Shopee', url: 'https://mover-pedidos-aguardando-x-atendido.onrender.com/' + (window.APP_PASTA_CHECKOUT || 'amb-checkout-offline') + '/ir-shopee?sn=' + encodeURIComponent(order.id) };
      } else if (/^\d{10,}$/.test(String(order.id))) {
        alvo = { nome: 'Mercado Livre', url: 'https://www.mercadolivre.com.br/vendas/' + encodeURIComponent(order.id) + '/detalhe' };
      }
    }
    if (alvo && linkSeguro(alvo.url)) {
      html += `<a class="selo-mkt" href="${linkSeguro(alvo.url)}" target="_blank" rel="noopener"
        >🔗 Abrir pedido na ${escapeHtml(alvo.nome)}</a>`;
    }
  })();
  html += '</div>';

  // b263 (aviso da Shopee de 17/08/2026) - as APIs de devolucao passaram a
  // dizer quando volta SO PARTE da quantidade (`is_partial_quantity_return`)
  // e quando o reembolso foi menor que o maximo (`is_refund_amount_adjusted`).
  // Isso muda o trabalho do galpao: hoje o estoquista so descobre que voltou
  // 1 de 3 abrindo a caixa. O aviso vem ANTES, no topo do card.
  (function () {
    var sh = data.shopee || null;
    if (!sh) return;
    var parcial = sh.is_partial_quantity_return === true;
    var ajustado = sh.is_refund_amount_adjusted === true;
    if (!parcial && !ajustado) return;
    html += '<div style="background:#FFF3E0;border:2px solid #E65100;border-radius:9px;'
      + 'padding:11px 13px;margin:10px 0;">'
      + (parcial ? '<div style="font-size:16px;font-weight:800;color:#E65100;">📦 Devolução PARCIAL — não volta tudo</div>'
          + '<div style="font-size:13.5px;color:#7a4a10;margin-top:3px;">O comprador está devolvendo apenas parte das unidades. '
          + 'Confira a quantidade na caixa antes de lançar o estoque.</div>' : '')
      + (ajustado ? '<div style="font-size:' + (parcial ? '13px' : '15px') + ';font-weight:' + (parcial ? '600' : '800')
          + ';color:#E65100;margin-top:' + (parcial ? '7px' : '0') + ';">💰 Reembolso menor que o valor máximo</div>'
          + '<div style="font-size:13px;color:#7a4a10;">A Shopee devolveu ao comprador menos que o total do pedido.</div>' : '')
      + '</div>';
  })();

  // b80 - a barra amarela gigante saiu: a quantidade agora vive
  // dentro do card do produto, em cima do titulo (sem repetir).

  // CARDS DOS PRODUTOS (Bling = titulo limpo + EAN, ML = fallback)
  if (itensRender.length > 0) {
    if (itensRender.length > 1) {
      html += `<div class="multi-aviso">⚠️ Devolucao com ${itensRender.length} produtos diferentes - confira cada um abaixo</div>`;
    }
  }
  // 30/12/2026 - o estilo abaixo tambem desenha o cartao da NOTA FISCAL e a TRIAGEM. Ele so saia quando havia produto
  // pra mostrar: sem produto, a nota vinha com tudo colado numa linha so e passando da tela (o dono: "olha o escrito
  // tudo colado e passando da tela"). Agora sai sempre.
  html += `<style>
    .dvi{display:grid;grid-template-columns:150px minmax(0,1fr);grid-template-areas:"f q" "f t" "f c";gap:7px 16px;align-items:center;}
    .dvi-f{grid-area:f;width:150px;height:150px;border-radius:10px;object-fit:contain;background:#fff;border:1px solid #e4dcf1;display:flex;align-items:center;justify-content:center;font-size:34px;}
    .dvi-q{grid-area:q;justify-self:start;display:inline-flex;align-items:baseline;gap:8px;
      background:#FAC775;color:#412402;font-weight:700;padding:7px 14px;border-radius:8px;
      font-size:14px;letter-spacing:.3px;}
    .dvi-q b{font-size:22px;font-weight:700;}
    .dvi-t{grid-area:t;font-size:15.5px;line-height:1.35;}
    .dvi-c{grid-area:c;display:flex;flex-wrap:wrap;gap:7px;}
    .dvi-cod{display:flex;align-items:center;gap:8px;border-radius:7px;padding:6px 11px;font-size:13.5px;}
    .dvi-cod b{font-size:10.5px;font-weight:500;letter-spacing:.4px;}
    .dvi-cod span{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;}
    .dvi-sku{background:#E6F1FB;color:#0C447C;} .dvi-sku span{color:#042C53;}
    .dvi-ean{background:#EEEDFE;color:#3C3489;} .dvi-ean span{color:#26215C;}
    @media (max-width:600px){
      .dvi{grid-template-columns:minmax(0,1fr);grid-template-areas:"q" "f" "t" "c";text-align:center;gap:9px 0;}
      .dvi-q{justify-self:stretch;justify-content:center;padding:9px 10px;font-size:13.5px;}
      .dvi-q b{font-size:20px;}
      .dvi-f{justify-self:center;}
      .dvi-t{font-size:14px;}
      .dvi-c{flex-direction:column;gap:5px;}
      .dvi-cod{justify-content:center;}
      .dvi-cod span{font-size:15px;}
    }
    .linha-selos{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-bottom:10px;}
    .selo-mkt{margin-left:auto;background:var(--marca);color:var(--sobre-marca);text-decoration:none;padding:8px 14px;border-radius:9px;font-weight:700;font-size:13px;white-space:nowrap;}
    @media (max-width:600px){.selo-mkt{margin-left:0;flex:1 1 100%;text-align:center;}}
    .triagem-botoes{grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:9px!important;}
    .triagem-btn{padding:14px 8px!important;font-size:13px!important;line-height:1.25!important;}
    .triagem-btn-icon{font-size:22px!important;}
    @media (max-width:600px){.triagem-botoes{grid-template-columns:1fr!important;} .triagem-btn{padding:16px 10px!important;font-size:15px!important;}}
    .nfl{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;}
    .nfl-tit{font-size:12px;font-weight:700;color:#1b5e20;letter-spacing:.4px;flex:0 0 auto;}
    .nfl-n{font-size:20px;font-weight:700;color:#1b5e20;}
    .nfl-s{font-size:12.5px;color:#0F6E56;background:#E1F5EE;border-radius:6px;padding:2px 9px;}
    .nfl-v{font-size:15px;font-weight:700;}
    .nfc-v{flex:1;min-width:0;background:#fff;border:1px solid #ddd;border-radius:6px;padding:5px 9px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;overflow-x:auto;white-space:nowrap;}
    .nfl-b{flex:0 0 auto;padding:5px 10px;font-size:12.5px;}
    .nfl-btns{display:flex;gap:6px;flex:0 0 auto;margin-left:auto;}
    .nfk{display:flex;align-items:center;gap:8px;margin-top:8px;}
    .nfk-l{font-size:10px;color:#5F5E5A;letter-spacing:.4px;flex:0 0 auto;}
    @media (max-width:600px){
      .nfl{gap:5px 10px;}
      .nfl-tit{flex:1 1 100%;}
      .nfl-btns{flex:1 1 100%;margin-left:0;}
      .nfl-btns .btn-action{flex:1;}
      .nfk{flex-wrap:wrap;background:#f3f7f3;border-radius:8px;padding:8px 9px;}
      .nfk-l{flex:1 1 100%;}
      .nfc-v{flex:1 1 100%;white-space:normal;word-break:break-all;font-size:12px;line-height:1.45;border:none;background:none;padding:0;overflow:visible;}
    }
  </style>`;
  if (itensRender.length > 0) {
    html += '<div class="itens-lista">';
    // b78 - FOTO DO PRODUTO no card do item. Fica a ESQUERDA, do lado do
    // 2x/titulo/SKU/EAN, pra o estoquista bater o olho e conferir com a
    // caixa sem procurar em outro canto. A imagem entra depois (a busca
    // nao espera por ela) - ver buscarFotosItens() abaixo.
    itensRender.forEach((it, _i) => {
      html += `<div class="item-card dvi">
        <div class="dvi-f" id="fotoitem-${_i}">\u{1F4E6}</div>
        <div class="dvi-q">${qtdPorExtenso(it.quantidade)}</div>
        <div class="dvi-t">${escapeHtml(it.titulo)}</div>
        <div class="dvi-c">
          ${it.sku && it.sku !== '-' ? `<div class="dvi-cod dvi-sku"><b>SKU</b><span>${escapeHtml(it.sku)}</span></div>` : ''}
          ${it.ean && it.ean !== '-' ? `<div class="dvi-cod dvi-ean"><b>EAN</b><span>${escapeHtml(it.ean)}</span></div>` : ''}
        </div>
      </div>`;
    });
    html += '</div>';
  }

  // AVISOS
  if (data.avisos?.length) {
    data.avisos.forEach(a => {
      // b74 - aviso de SUCESSO nao pode ter cara de alerta. "NF achada"
      // aparecia com ⚠️ igual a um erro. Agora o que deu certo vem em
      // verde com ✅; o que e problema segue amarelo com ⚠️.
      const ehBoa = /^(nf_via_|nf_achada|ok_)/.test(String(a.tipo || ''));
      html += ehBoa
        ? `<div style="margin-top:10px;background:#e8f5e9;border:1px solid #a5d6a7;border-radius:8px;padding:9px 11px;font-size:13px;color:#1b5e20;">✅ ${escapeHtml(a.mensagem)}</div>`
        : `<div class="aviso-box" style="margin-top:10px;">⚠️ ${escapeHtml(a.mensagem)}</div>`;
    });
  }

  // ====== GRID 2 COLUNAS ======
  html += '<div class="grid-desktop" style="margin-top:14px;">';

  // ============ NF (LARGURA TOTAL) ============
  if (nf) {
    html += '<div class="secao-nf">';
    html += '<div class="nfl">';
    html += '<span class="nfl-tit">\u{1F9FE} NOTA FISCAL</span>';
    html += `<span class="nfl-n">NF ${escapeHtml(nf.numero || '-')}</span>`;
    html += `<span class="nfl-s">serie ${escapeHtml(nf.serie || '-')}</span>`;
    html += `<span>${dataFmt(nf.dataEmissao)}</span>`;
    html += `<span class="nfl-v">${moeda(nf.valor)}</span>`;
    if (nf.peso) { html += `<span>${escapeHtml(nf.peso)}g</span>`; }

    html += '<span id="botoesNF" class="nfl-btns">';
    if (order.id) {
      html += `<button id="btnBlingDemanda" class="btn-action cinza" onclick="buscarLinksBling('${jsArg(order.id)}', '${jsArg(order.date_created || '')}', '${jsArg(nf.numero || '')}')">🔍 Links Bling</button>`;
    }
    html += '</span>';
    html += '</div>';
    if (nf.chaveAcesso) {
      html += '<div class="nfk"><span class="nfk-l">CHAVE</span>'
        + `<span class="nfc-v" id="nfChave">${escapeHtml(nf.chaveAcesso)}</span>`
        + `<button class="btn-action cinza nfl-b" onclick="copiarChaveNF(this)" title="copiar a chave">\u{1F4CB}</button></div>`;
    }
    html += '</div>';
  } else if (order.id) {
    html += '<div class="secao-nf">';
    html += '<div class="secao-nf-titulo">🧾 Nota Fiscal</div>';
    html += `<p style="margin: 10px 0;">⚠️ NF-e nao localizada${data.magalu ? ' (pedido Magalu ' + escapeHtml(String(data.magalu.protocolo || '')) + ')' : ' via ' + nomeMkt}.</p>`;
    html += '<div id="botoesNF">';
    html += `<button id="btnBlingDemanda" class="btn-action" onclick="buscarLinksBling('${jsArg(order.id)}', '${jsArg(order.date_created || '')}', '')">🔍 Buscar no Bling (~5s)</button>`;
    html += '</div>';
    html += '</div>';
  }

  // ============ TRIAGEM (NOVA Fase 3) ============
  if (order.id) {
    html += `
      <div class="secao-triagem">
        <div class="secao-triagem-titulo">🎯 Triagem</div>
        <div id="triagemConteudo">
          <div style="text-align:center;padding:14px;color:#888;font-size:13px;">
            <div class="spinner" style="width:20px;height:20px;display:inline-block;"></div>
            <p style="margin-top:6px;">Verificando se ja foi triada...</p>
          </div>
        </div>
        <div id="triagemSucesso"></div>
      </div>
    `;
  }

  // ============ DETALHES EXTRAS (valor total, variacao) ============
  if (valorTotal || variacao) {
    html += '<div class="bloco">';
    html += '<div class="secao-titulo">Detalhes do pedido</div>';
    html += '<div class="item-grid">';
    if (valorTotal) {
      html += `<div><div class="label">Valor total</div><div class="valor"><strong>${moeda(valorTotal)}</strong></div></div>`;
    }
    if (variacao) {
      html += `<div style="grid-column: 1/-1;"><div class="label">Variacao</div><div class="valor">${escapeHtml(variacao)}</div></div>`;
    }
    html += '</div>';
    html += '</div>';
  }

  // ============ COMPRADOR ============
  html += '<div class="bloco">';
  html += '<div class="secao-titulo">Comprador</div>';
  html += '<div class="item-grid">';
  html += `<div><div class="label">Nome</div><div class="valor">${escapeHtml(buyerNome)}</div></div>`;
  // b670 - Nickname, ID do comprador, data da venda, status da venda e do pagamento
  // sao dados do PEDIDO DO MERCADO LIVRE. Em pedido de outro canal (Amazon, NF so
  // pelo numero...) eles nao existem e a tela mostrava cinco "-" em fila, com cara
  // de dado faltando. Linha so aparece quando ha valor.
  if (buyerNick !== '-') html += `<div><div class="label">Nickname</div><div class="valor">${escapeHtml(buyerNick)}</div></div>`;
  if (buyerId !== '-') html += `<div><div class="label">ID</div><div class="valor">${buyerId}</div></div>`;
  if (order.date_created) html += `<div><div class="label">Data da venda</div><div class="valor">${dataFmt(order.date_created)}</div></div>`;
  html += '</div>';
  html += '</div>';

  // ============ PEDIDO ============
  // b670 - sem numero de pedido nem status (NF achada so pelo numero, sem pedido
  // na loja), o bloco inteiro some em vez de mostrar "Pedido -".
  if (order.id || order.status || payment.status) {
    html += '<div class="bloco">';
    html += '<div class="secao-titulo">Pedido</div>';
    html += '<div class="item-grid">';
    // b74 - o rotulo era fixo "Order ID (ML)" e aparecia assim tambem em
    // pedido Shopee/Magalu. Agora segue o canal identificado.
    // b669 - o canal vem da resposta (`canal_pedido`, detector da casa no servidor):
    // 702-2868620-1873028 e Amazon, nao "Order ID (ML)". Sem canal, o rotulo e so
    // "Pedido" — nunca mais assume Mercado Livre. Pack ID so existe no ML: aparece
    // quando ha.
    const _NOMES_CANAL = { ml: 'Mercado Livre', shopee: 'Shopee', magalu: 'Magalu', amazon: 'Amazon', tiktok: 'TikTok Shop' };
    const _canal = data.magalu ? 'magalu'
      : (data.shopee || String(data.metodo || '').includes('shopee')) ? 'shopee'
      : (data.canal_pedido && _NOMES_CANAL[data.canal_pedido]) ? data.canal_pedido
      : null;
    const _rotuloPedido = _canal ? 'Pedido ' + _NOMES_CANAL[_canal] : 'Pedido';
    html += `<div><div class="label">${_rotuloPedido}</div><div class="valor">${escapeHtml(order.id || '-')}</div></div>`;
    if (order.pack_id) html += `<div><div class="label">Pack ID</div><div class="valor">${escapeHtml(order.pack_id)}</div></div>`;
    if (order.status) html += `<div><div class="label">Status venda</div><div class="valor">${escapeHtml(traduzirStatus(order.status))}</div></div>`;
    if (payment.status || payment.transaction_amount_refunded) html += `<div><div class="label">Status pagamento</div><div class="valor">${escapeHtml(traduzirPagamento(payment.status))}${payment.transaction_amount_refunded ? ' (estornado: ' + moeda(payment.transaction_amount_refunded) + ')' : ''}</div></div>`;
    html += '</div>';
    html += '</div>';
  }
  // ============ ENVIO ============
  if (shipment.id) {
    html += '<div class="bloco">';
    html += '<div class="secao-titulo">Envio / Devolucao</div>';
    html += '<div class="item-grid">';
    html += `<div><div class="label">Shipment ID</div><div class="valor">${escapeHtml(shipment.id)}</div></div>`;
    html += `<div><div class="label">Status envio</div><div class="valor">${escapeHtml(traduzirStatusEnvio(shipment.status))}</div></div>`;
    html += `<div><div class="label">Tipo</div><div class="valor">${escapeHtml(shipment.type || 'forward')}</div></div>`;
    html += `<div><div class="label">Custo do envio</div><div class="valor">${moeda(shipment.base_cost)}</div></div>`;
    if (shipment.tags?.length) {
      html += `<div style="grid-column: 1/-1;"><div class="label">Tags ML</div><div class="valor">${escapeHtml(shipment.tags.join(', '))}</div></div>`;
    }
    html += '</div>';
    html += '</div>';
  }

  // ============ TIMELINE ============
  if (shipment.status_history) {
    const sh = shipment.status_history;
    html += '<div class="secao-timeline">';
    html += '<div class="secao-titulo">📍 Linha do tempo</div>';
    html += '<ul class="timeline">';
    if (sh.date_handling) html += `<li>Preparado <span class="timeline-data">${dataFmt(sh.date_handling)}</span></li>`;
    if (sh.date_ready_to_ship) html += `<li>Etiqueta gerada <span class="timeline-data">${dataFmt(sh.date_ready_to_ship)}</span></li>`;
    if (sh.date_shipped) html += `<li>Enviado <span class="timeline-data">${dataFmt(sh.date_shipped)}</span></li>`;
    if (sh.date_delivered) html += `<li><strong>Entregue ${ehDevolucao ? 'no galpao' : 'ao comprador'}</strong> <span class="timeline-data">${dataFmt(sh.date_delivered)}</span></li>`;
    html += '</ul>';
    html += '</div>';
  }

  html += '</div>'; // fim grid-desktop

  // DEBUG
  html += '<details><summary>🔧 Tentativas e diagnostico</summary>';
  // b89 - quanto a busca demorou e onde. A rota faz varias chamadas de
  // rede em sequencia; com isso na tela da pra ver qual etapa pesa.
  if (data._ms) {
    const seg = (data._ms / 1000).toFixed(1);
    html += `<div style="font-size:12.5px;color:#555;margin:6px 0;">`
      + `⏱️ a busca levou <b>${seg}s</b>`;
    if (Array.isArray(data._marcos) && data._marcos.length) {
      html += ' &mdash; ' + data._marcos.map(function (m) {
        return escapeHtml(m.fase) + ' ' + (m.ms / 1000).toFixed(1) + 's';
      }).join(' · ');
    }
    html += '</div>';
  }
  html += '<ul class="tentativas-list">';
  data.tentativas.forEach(t => {
    const icone = t.ok ? '✅' : '❌';
    html += `<li>${icone} <strong>${escapeHtml(t.tipo)}</strong>: <code>${escapeHtml(String(t.codigo))}</code> → status ${escapeHtml(t.status || '?')}`;
    if (t.tem_fiscal_key !== undefined) html += ` <em>(fiscal_key: ${t.tem_fiscal_key ? 'SIM' : 'NAO'})</em>`;
    if (t.encontradas !== undefined) html += ` <em>(${t.encontradas} encontradas)</em>`;
    if (t.claims_encontradas !== undefined) html += ` <em>(${t.claims_encontradas} claims)</em>`;
    html += '</li>';
  });
  html += '</ul></details>';

  html += '</div>';

  divResultado.innerHTML = html + blocoEventosCheckout();   // ev2
  divResultado.classList.add('show');
  avisoRefIdDaFoto(String(window._ultimoCodigoBusca || '').trim(), data);   // b789: achou por um Ref. ID LIDO DA FOTO? mostra o numero lido pra conferir
  buscarFotosItens(itensRender);   // b78 - fotos dos itens (nao bloqueia)

  // Apos render, verifica triagem existente (nao bloqueia o render).
  // v3.21 - vendas de OUTROS marketplaces (Magalu, Amazon...) identificadas
  // pela chave da DANFE NAO tem shipment (conceito do ML). Antes, o if
  // abaixo era falso e a rodinha "Verificando..." girava pra sempre.
  // Agora: usa a chave da NF como identificador alternativo; e se nao houver
  // nada, ao menos renderiza os botoes (nunca deixa rodinha eterna).
  // v3.27 - o campo no JSON e "chaveAcesso" (nao "chave") - por isso a
  // verificacao de "ja triada" nunca rodava pra vendas sem shipment
  // (Magalu, DANFE, numero da NF): idParaTriagem ficava null e os botoes
  // apareciam direto, sem checar duplicata.
  // v3.28 - a MESMA devolucao pode ter sido triada por outro identificador
  // (ex: Diego triou pela chave da NF; o QR chega com o protocolo). Passamos
  // os DOIS pro status, que busca por OR - reconhece por qualquer porta.
  // b166.4 (Codex): o NUMERO DA NF entra na cascata do principal. Buscando
  // pelo numero, a nota pode voltar SEM chaveAcesso — e ai, sem shipment e
  // sem protocolo Magalu, o idPrincipal ficava null e a verificacao nem era
  // chamada. Resultado: registro gravado por nf_numero passava sem banner,
  // que e justamente o que este PR veio impedir. Fica por ultimo pra nao
  // roubar a vez de identificador mais especifico.
  const idPrincipal = shipment.id || nf?.chaveAcesso || nf?.chave
    || data.magalu?.protocolo || nf?.numero || null;
  // b166.1 (Codex): TODAS as portas pelas quais aquele pacote pode ter sido
  // gravado antes. Antes ia so o protocolo Magalu como alternativo, entao
  // registro salvo pelo numero da NF ou pelo rastreio dos Correios passava
  // batido e dava pra triar de novo sem aviso.
  const idAlternativo = [
    data.magalu?.protocolo,
    shipment.id,
    nf?.chaveAcesso, nf?.chave,
    nf?.numero,                       // o numero da NF, sem os 44 digitos
    data.pack?.id,
    // b166.2 (Codex): o RASTREIO da remessa reversa. Numa etiqueta dos
    // Correios (AD/AP...BR) o backend guarda o codigo bipado em
    // data.ml_return.tracking — nao em shipment.tracking. Sem esta linha, o
    // registro gravado so pelo tracking continuava sem ser achado, que era
    // exatamente o caso que o filtro novo veio cobrir.
    data.ml_return?.tracking, data.return?.tracking,
    shipment.tracking, data.tracking,
    // b167 - O PEDIDO VOLTA A ENTRAR SEMPRE.
    //
    // Eu tinha tirado o pedido achando que evitava falso positivo: os dados
    // mostravam o pedido 2000017367190752 com DOIS shipments, e eu li isso
    // como "dois envios legitimos". Com as duas etiquetas na mao (29/08), a
    // premissa caiu: uma e a NOSSA POSTAGEM (envio 47501559178) e a outra e
    // a que o ML deu pro cliente DEVOLVER (47528658744). Mesma venda, ida e
    // volta — e por isso deu pra triar duas vezes.
    //
    // O identificador estavel de uma venda nao e o envio, que muda; e a NF
    // (uma por venda, em qualquer marketplace) e o PACK, que e o mesmo nas
    // duas etiquetas. O pedido idem. Entao vai tudo.
    data.order?.id,
  ];
  window._magaluProtocolo = data.magalu?.protocolo || null; // p/ triagem gravar
  if (idPrincipal) {
    verificarTriagemExistente(idPrincipal, idAlternativo);
  } else {
    renderizarBotoesTriagem();
  }
}

// ================ VERIFICAR TRIAGEM EXISTENTE ================
/**
 * b78 - Busca a foto de cada item DEPOIS que o resultado ja apareceu.
 * A identificacao nao pode esperar por imagem. O servidor resolve pelo
 * SKU (ou pelo id do produto) e cacheia, entao bipar o mesmo produto de
 * novo ja vem instantaneo. Uma de cada vez com pausa: sao chamadas ao
 * Bling. Se nao vier foto, o 📦 fica e nada quebra.
 */
let _passeFotosItens = 0;
let _abortarFotosItens = null;
async function buscarFotosItens(itens) {
  // b590.1 (Codex #473) - cada render abre um passe novo e o antigo para: os ids fotoitem-N se repetem entre pacotes,
  // e o passe do pacote A (itens 5+) nao pode pintar a foto dele no cartao do pacote B.
  const meuPasse = ++_passeFotosItens;
  // b771 (V-08, sessao longa — medido no Chromium: 25 buscas deixavam 39 pedidos de foto PENDENTES e ~125 nos de DOM
  // retidos por busca). O passe antigo so "parava" depois que a resposta chegava; enquanto o Bling demorava, o fetch
  // ficava na fila do navegador (6 por host) e a funcao segurava o cartao antigo inteiro pelo `alvo`. Agora o passe
  // novo ABORTA o anterior, e o alvo e procurado DEPOIS da resposta — nada do pacote anterior fica vivo.
  if (_abortarFotosItens) { try { _abortarFotosItens.abort(); } catch (e) { /* ja abortado */ } }
  const controle = (typeof AbortController === 'function') ? new AbortController() : null;
  _abortarFotosItens = controle;
  if (!Array.isArray(itens) || !itens.length) return;
  // b590 - dono, 08/10 (Girassol, NF 127729 — kit de 6 itens): so os 4 primeiros pediam foto, e o prato e o pino (5o e
  // 6o) ficavam no 📦. Agora TODOS os itens (dono: 'pq so 12?' — nao havia motivo forte): uma foto por vez, como antes,
  // e o servidor guarda em cache (o mesmo produto nao consulta o Bling de novo).
  for (let i = 0; i < itens.length; i++) {
    if (meuPasse !== _passeFotosItens) return;
    const it = itens[i];
    // b235 - item com vinculo mas SEM codigo: o id vira a chave, senao a
    // busca era descartada aqui mesmo, com o identificador confiavel em mao.
    const pidItem = (it && (it.produto_id || it.produtoId)) ? String(it.produto_id || it.produtoId).replace(/\D/g, '') : '';
    const chave = (it && (it.sku || it.id)) || (pidItem || null);
    if (!chave || chave === '-') {
      if (!pidItem) continue;
    }
    if (!document.getElementById('fotoitem-' + i)) continue;
    try {
      // b225 - manda tambem o EAN que a tela ja mostra: quando o SKU do
      // anuncio nao casa com o codigo do Bling, e por ele que a foto vem.
      // b233 - o id do produto vindo do item da NF e o caminho que nao erra:
      // e o vinculo que o Bling gravou na emissao. Vai na frente do SKU.
      const pid = pidItem;
      const r = await fetch((window.APP_BASE || '') + '/api/produto/imagem/' + encodeURIComponent(chave || pidItem)
        + (pid ? '?produtoId=' + encodeURIComponent(pid) : ''), Object.assign({ credentials: 'same-origin' }, controle ? { signal: controle.signal } : {}));
      const d = await r.json();
      if (meuPasse !== _passeFotosItens) return;
      const alvo = document.getElementById('fotoitem-' + i);   // b771: procurado DEPOIS da resposta, no cartao corrente
      if (!alvo) continue;
      if (d && d.ok && !d.imagem && d.motivo) console.info('[FOTO]', chave, '→', d.motivo);
      if (d && d.ok && d.imagem) {
        alvo.outerHTML = '<img class="dvi-f" src="' + escapeHtml(d.imagem) + '" alt=""'
          + ' onclick="abrirZoomProduto(this.src)" onerror="this.style.display=\'none\'"'
          + ' style="cursor:zoom-in;">';
      }
    } catch (e) { /* sem foto nao atrapalha a triagem */ }
    await new Promise(r2 => setTimeout(r2, 150));
  }
}

/**
 * Quantidade por extenso, como na nota fiscal: "2 (DUAS) UNIDADES".
 * Ate 20 escreve a palavra; acima disso so o numero (o galpao nunca
 * recebe devolucao com 30 pecas do mesmo item, e "TRINTA E TRES" na
 * tela nao ajuda ninguem).
 */
function qtdPorExtenso(n) {
  var q = Number(n) || 0;
  var nomes = ['ZERO', 'UMA', 'DUAS', 'TRES', 'QUATRO', 'CINCO', 'SEIS', 'SETE', 'OITO',
    'NOVE', 'DEZ', 'ONZE', 'DOZE', 'TREZE', 'QUATORZE', 'QUINZE', 'DEZESSEIS',
    'DEZESSETE', 'DEZOITO', 'DEZENOVE', 'VINTE'];
  var palavra = nomes[q] ? ' (' + nomes[q] + ')' : '';
  // o numero sai em <b> pra ficar maior dentro da pastilha amarela
  return '<b>' + q + '</b><span>' + palavra.trim()
    + (q === 1 ? ' UNIDADE VOLTANDO' : ' UNIDADES VOLTANDO') + '</span>';
}

/** Copia a chave da NF (antes so dava pra selecionar na mao). */
function copiarChaveNF(btn) {
  var el = document.getElementById('nfChave');
  if (!el) return;
  var txt = el.textContent.trim();
  try { navigator.clipboard.writeText(txt); } catch (e) {
    var t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t);
    t.select(); try { document.execCommand('copy'); } catch (e2) {} document.body.removeChild(t);
  }
  var antes = btn.innerHTML; btn.innerHTML = '\u2705';
  setTimeout(function () { btn.innerHTML = antes; }, 1200);
}

async function verificarTriagemExistente(shipmentId, idAlternativo) {
  window._forcarTriagem = false; // reset ao bipar nova etiqueta
  const cont = document.getElementById('triagemConteudo');
  if (!cont) return;

  try {
    // b166.1 (Codex): manda TODOS os identificadores que existirem, nao so
    // dois. A consulta do servidor procura por shipment, pedido, tracking,
    // numero da NF e chave — mas so acha o que a gente MANDA. Um registro
    // gravado so pelo numero da NF nao era achado, porque o front mandava a
    // chave de 44 digitos; o filtro nf_numero.eq.<chave> nunca casava.
    const extras = (Array.isArray(idAlternativo) ? idAlternativo : [idAlternativo])
      .map((x) => String(x == null ? '' : x).trim())
      .filter((x) => x && x !== String(shipmentId));
    const vistos = {};
    const unicos = extras.filter((x) => (vistos[x] ? false : (vistos[x] = true)));
    const extra = unicos.length
      ? '?' + unicos.map((x) => 'tambem=' + encodeURIComponent(x)).join('&')
      : '';
    const r = await fetch((window.APP_BASE || '') + '/api/triagem/status/' + encodeURIComponent(shipmentId) + extra);
    const d = await r.json();
    if (!d.ok) {
      renderizarBotoesTriagem();
      return;
    }
    const registros = d.registros || [];
    if (registros.length === 0) {
      renderizarBotoesTriagem();
      return;
    }
    renderizarTriagemDuplicata(registros[0]);
  } catch (err) {
    renderizarBotoesTriagem();
  }
}

function renderizarBotoesTriagem() {
  const cont = document.getElementById('triagemConteudo');
  if (!cont) return;
// b223/b224 (review do Codex) - PRECISA ser global: o `onclick` inline e
// avaliado no escopo da window, e a funcao estava presa dentro de
// renderizarBotoesTriagem — clicar dava ReferenceError e o atalho, que
// existe justamente pro celular, nunca rolava a tela.
window.irProRecado = function () {
  const id = (window._recadosPendentes || [])[0];
  const el = id ? document.getElementById('recado-' + id) : document.querySelector('[id^="recado-"]');
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let n = 0;
  const piscar = setInterval(() => {
    el.style.boxShadow = (n % 2 === 0) ? '0 0 0 6px rgba(198,40,40,.35)' : 'none';
    if (++n > 5) { clearInterval(piscar); el.style.boxShadow = 'none'; }
  }, 220);
  // b224 - guarda o handle: se a busca re-renderizar o card no meio, o
  // intervalo antigo ficava mexendo num elemento que ja saiu da tela.
  if (window._piscaRecado) clearInterval(window._piscaRecado);
  window._piscaRecado = piscar;
};

  // v3.33 - TRAVA: recado sem ciencia bloqueia a triagem. O estoquista tem
  // que ler e clicar "OK, ciente" antes de incluir no estoque/reportar.
  if ((window._recadosPendentes || []).length > 0) {
    cont.innerHTML = '<div style="border:3px solid #c62828;background:#fff3e0;border-radius:10px;padding:16px;text-align:center;">'
      + '<div style="font-size:19px;font-weight:800;color:#c62828;">🔒 Triagem bloqueada</div>'
      // b223 - o caminho pra destravar tem que saltar: fonte maior, o botao
      // desenhado do mesmo jeito que ele vai ver la em cima, e um atalho que
      // rola a tela ate o recado (em celular ele fica fora da area visivel).
      + '<div style="font-size:16px;margin-top:8px;line-height:1.5;">Leia o <b>RECADO</b> no topo da tela e clique em</div>'
      + '<div style="display:inline-block;background:#2e7d32;color:#fff;border-radius:8px;padding:9px 18px;'
      + 'font-size:16px;font-weight:800;margin:9px 0 4px;">✓ OK, ciente</div>'
      + '<div style="font-size:16px;">para liberar os botões.</div>'
      + '<button type="button" onclick="irProRecado()" style="margin-top:11px;background:#c62828;color:#fff;'
      + 'border:none;border-radius:9px;padding:11px 20px;font-size:15px;font-weight:800;cursor:pointer;">'
      + '⬆️ Ir para o recado</button>'
      + '</div>';
    return;
  }
  // v3.18.0 - 3 botoes: APROVAR (verde), PROBLEMA (vermelho), DIVERGENTE (roxo)
  cont.innerHTML = `
    ${triagemPausada() ? `<button type="button" id="continuarTriagem" onclick="continuarTriagemPausada()" style="display:block;width:100%;margin-bottom:12px;background:#1565c0;color:#fff;border:none;border-radius:10px;padding:13px 14px;font-size:15px;font-weight:800;cursor:pointer;">↩️ Continuar de onde parou<br><span style="font-size:12.5px;font-weight:600;">a triagem já estava pronta — as fotos ficaram</span></button>` : ''}
    <div class="triagem-instrucao">
      Confere o produto, abre o pacote e escolhe abaixo:
    </div>
    <div class="triagem-botoes">
      <button class="triagem-btn triagem-btn-aprovar" onclick="abrirModalAprovar()">
        <span class="triagem-btn-icon">✅</span>
        INCLUIR<br>ESTOQUE
      </button>
      <button class="triagem-btn triagem-btn-problema" onclick="abrirModalProblema()">
        <span class="triagem-btn-icon">⚠️</span>
        REPORTAR<br>PROBLEMA
      </button>
      <button class="triagem-btn triagem-btn-divergente" onclick="abrirModalDivergente()"
              style="background:linear-gradient(135deg, var(--marca), var(--escuro)); color:white;">
        <span class="triagem-btn-icon">🔄</span>
        PRODUTO<br>DIVERGENTE
      </button>
    </div>
    <div style="font-size:11px; color:#666; margin-top:8px; text-align:center; line-height:1.5;">
      💡 <strong>Divergente</strong> = produto que voltou é diferente do que estava na NF
      (ex: enviamos o errado pelo cliente)
    </div>
  `;
}

function renderizarTriagemDuplicata(reg) {
  const cont = document.getElementById('triagemConteudo');
  if (!cont) return;

  // v3.18.0 - inclui 'divergente' no label
  let tipoLabel;
  if (reg.tipo === 'aprovado') {
    tipoLabel = '✅ APROVADA (incluida no estoque)';
  } else if (reg.tipo === 'problema') {
    tipoLabel = '⚠️ COM PROBLEMA';
  } else if (reg.tipo === 'divergente') {
    tipoLabel = '🔄 PRODUTO DIVERGENTE';
  } else {
    tipoLabel = reg.tipo || '?';
  }

  const statusLabel = reg.status === 'concluido'
    ? '<span style="background:#999;color:white;padding:3px 10px;border-radius:10px;font-size:11px;font-weight:700;">✅ CONCLUIDA POR DIEGO</span>'
    : '<span style="background:#f57c00;color:white;padding:3px 10px;border-radius:10px;font-size:11px;font-weight:700;">⏳ AGUARDANDO DIEGO</span>';

  const data = new Date(reg.created_at).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
  });

  // b166.2 (Codex): o nome vem do CAMPO, nao mais so da descricao.
  //
  // A extracao por texto usava \w+, que nao aceita espaco nem acento: um
  // "Joao Silva" ou "Joao" com til viravam "Por ?" mesmo com o nome
  // gravado. E em triagem aprovada comum a descricao vem vazia, entao nao
  // havia texto nenhum de onde extrair.
  //
  // A coluna `funcionario` sempre teve o nome. A leitura da descricao fica
  // de reserva, pros registros antigos que so tem o texto.
  let triadoPor = String(reg.funcionario || '').trim();
  if (!triadoPor) {
    const desc = reg.problema_descricao || '';
    // [^\]] e o que muda: pega o nome inteiro ate o fecha-colchete,
    // espacos e acentos inclusos
    const m1 = desc.match(/Aprovado por\s+([^\[\]\n]+?)\s*(?:\[|$)/i);
    const m2 = desc.match(/\[Reportado por\s+([^\]]+)\]/i);
    const m3 = desc.match(/\[DIVERGENTE por\s+([^\]]+)\]/i);
    if (m2) triadoPor = m2[1].trim();
    else if (m3) triadoPor = m3[1].trim();
    else if (m1) triadoPor = m1[1].trim();
  }
  if (!triadoPor) triadoPor = '?';

  // b166 - VERMELHO e com ACENTO (pedido do dono, 29/08). Era laranja e sem
  // acento; num galpao corrido, laranja passa por "aviso" e nao por "pare".
  cont.innerHTML = `
    <div style="background:#ffebee;border:3px solid #c62828;border-radius:10px;padding:16px;text-align:center;">
      <div style="font-size:36px;margin-bottom:6px;">⛔</div>
      <div style="font-size:17px;font-weight:800;color:#b71c1c;margin-bottom:6px;">
        ESTA DEVOLUÇÃO JÁ FOI TRIADA
      </div>
      <div style="font-size:13.5px;color:#4e342e;line-height:1.6;">
        <strong>${escapeHtml(tipoLabel)}</strong><br>
        Por <strong>${escapeHtml(triadoPor)}</strong> em <strong>${escapeHtml(data)}</strong><br>
        ${statusLabel}
      </div>
      <div style="margin-top:12px;padding-top:12px;border-top:1px solid #ef9a9a;font-size:12.5px;color:#4e342e;">
        ${reg.status === 'concluido'
          ? 'Já foi resolvida. <strong>Não precisa fazer nada.</strong>'
          : 'O Diego já foi avisado. <strong>Aguarde retorno.</strong>'}
      </div>

      <!-- b166 - o aviso de re-triagem virou BANNER, nao popup. O confirm()
           some com um Enter distraido; o banner fica na tela e obriga a ler
           antes de achar o botao. -->
      <div id="avisoReTriagem" style="display:none;margin-top:14px;background:#b71c1c;color:#fff;border-radius:8px;padding:12px 14px;text-align:left;">
        <div style="font-size:14px;font-weight:800;margin-bottom:4px;">⛔ ATENÇÃO — vai criar um SEGUNDO registro</div>
        <div style="font-size:12.5px;line-height:1.55;">
          Este pacote já foi triado. Triar de novo <strong>não corrige</strong> a triagem anterior:
          cria outra, e o Diego vai ver as duas na hora de emitir a NF.<br>
          <strong>Só continue se a primeira foi engano.</strong>
        </div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-action" style="background:#fff;color:#b71c1c;font-weight:800;font-size:12px;padding:8px 14px;"
            onclick="forcarReTriagem()">Sim, triar mesmo assim</button>
          <button class="btn-action" style="background:rgba(255,255,255,0.18);color:#fff;font-size:12px;padding:8px 14px;"
            onclick="document.getElementById('avisoReTriagem').style.display='none';document.getElementById('btnAbrirReTriagem').style.display='';">
            Cancelar</button>
        </div>
      </div>

      <button id="btnAbrirReTriagem" class="btn-action cinza" style="margin-top:12px;font-size:11px;padding:6px 12px;"
        onclick="this.style.display='none';document.getElementById('avisoReTriagem').style.display='block';">
        🔄 Triar mesmo assim (só se foi engano)
      </button>
    </div>
  `;
}

function forcarReTriagem() {
  window._forcarTriagem = true;
  renderizarBotoesTriagem();
  toast('Modo re-triagem ativado', 'ok');
}

// v3.51 - Escolha de SERIE: o mesmo numero existe em mais de uma serie.
// Mostra o essencial de cada NF (serie, data, valor, cliente, produto) pro
// estoquista bater com o pacote e clicar na certa. Clicar re-busca pela
// CHAVE da NF escolhida, que e inequivoca.
function renderizarEscolhaSerie(amb) {
  const opcoes = amb.opcoes || [];
  let html = '<div class="card">';
  html += '<div class="erro-box" style="background:#fff8e7;border-color:#f57c00;color:#8a5200;">';
  html += '<strong>⚠️ Existem ' + opcoes.length + ' notas com o numero ' + escapeHtml(String(amb.numero)) + '</strong>';
  html += '<div style="margin-top:6px;font-size:13px;">A empresa emite em varias series (1 = venda normal, 2 = ML FULL, e outras para Magalu/Amazon FULL). Confira o produto e o cliente na caixa e escolha a nota certa:</div>';
  html += '</div>';

  opcoes.forEach((o) => {
    const data = dataFmt(o.dataEmissao).slice(0, 10);   // a data da nota como esta escrita (so o dia)
    const valor = (o.valor != null) ? ('R$ ' + Number(o.valor).toFixed(2).replace('.', ',')) : '-';
    html += '<div class="item" style="margin-top:12px;border-left-color:#f57c00;">';
    html += '<div style="font-weight:700;font-size:15px;">NF ' + escapeHtml(String(o.numero)) + ' · <span style="color:#f57c00;">SERIE ' + escapeHtml(String(o.serie)) + '</span></div>';
    if (o.produto) html += '<div style="margin-top:6px;font-size:13px;">📦 ' + escapeHtml(o.produto) + '</div>';
    if (o.sku) html += '<div style="font-size:12px;color:#666;">SKU ' + escapeHtml(o.sku) + '</div>';
    html += '<div style="margin-top:6px;font-size:12px;color:#666;">👤 ' + escapeHtml(o.cliente || '-') + ' &nbsp;·&nbsp; 📅 ' + data + ' &nbsp;·&nbsp; 💰 ' + valor + '</div>';
    if (o.numeroPedidoLoja) html += '<div style="font-size:12px;color:#666;">Pedido loja: ' + escapeHtml(String(o.numeroPedidoLoja)) + '</div>';
    if (o.chave) {
      html += '<button class="btn btn-verde" style="margin-top:10px;" onclick="escolherNFSerie(\'' + jsArg(o.chave) + '\')">✅ E esta (serie ' + escapeHtml(String(o.serie)) + ')</button>';
    }
    html += '</div>';
  });

  html += '<div style="margin-top:14px;font-size:12px;color:#666;">💡 Se preferir, bipe a <b>chave da DANFE</b> (44 digitos) — ela ja identifica a serie sozinha.</div>';
  html += '</div>';
  divResultado.innerHTML = html + blocoEventosCheckout();   // ev2
  divResultado.classList.add('show');
}

// Escolheu uma serie: re-busca pela chave (inequivoca) e segue o fluxo normal
function escolherNFSerie(chave) {
  inputCodigo.value = chave;
  buscar();
}

// v3.30 - lista de candidatos achados pelo NOME do remetente
function renderizarCandidatosNome(mensagem, candidatos) {
  // v3.30.1 - padrao da casa: divResultado + classList.add('show')
  // (sem o 'show' o CSS esconde a area - era o "nada acontece na tela")
  let html = '<div class="card" style="border-left: 4px solid #f57c00;">';
  html += '<h3 style="margin-top:0;">👤 ' + escapeHtml(mensagem || 'Candidatos pelo nome') + '</h3>';
  html += '<div style="display:flex; flex-direction:column; gap:8px;">';
  for (const c of candidatos) {
    const dt = c.dataEmissao ? String(c.dataEmissao).slice(0, 10).split('-').reverse().join('/') : '-';
    const vl = (c.valor != null) ? ('R$ ' + Number(c.valor).toFixed(2).replace('.', ',')) : '-';
    // b478: manda SEMPRE numero/serie no clique — o #398 (b473) so mudou o
    // busca.js da GOOD; este arquivo e SEPARADO e ficou pra tras. Sem a serie,
    // o atalho do indice (b474, que EXIGE serie) nunca valia aqui e o clique no
    // candidato continuava pela varredura do Bling (30s medidos pelo dono).
    const alvo = c.serie ? (c.numero + '/' + c.serie) : c.numero;
    // b226 - o candidato que esta NA ESPREITA ganha estrela, borda e o
    // produto. [stated] "se ele tem q triar um mouse, e tem 5 maristelas na
    // relação da busca, e 1 maristela é uma bola de basquete, com certeza
    // ele já sabe q aquele da relação não é o mouse."
    const naEsp = !!c.na_espreita;
    // b233 - [stated] "se tiver a venda no espreita, deixa ela mais
    // destacada. E a cor preta com o azul, tá péssima, deixa branco o nome
    // dos produtos."
    //
    // O card comum e AZUL (classe .btn), e eu escrevia os itens em #333 —
    // preto no azul, ilegivel. Nos comuns o texto vai BRANCO; no estrelado,
    // que tem fundo claro, fica escuro (que ai contrasta).
    // b514 - MARCA "JA TRIADA" (porte da GOOD, b282): o servidor desta empresa agora informa (identificar-AMB).
    const jaTri = !!c.ja_triada;
    const quandoTri = c.triada_em ? new Date(c.triada_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '';
    const avisoTriada = jaTri
      ? '<div style="margin-top:6px; padding:6px 8px; border-radius:6px; background:#fff3cd; color:#663c00; font-weight:700; font-size:13px;">'
        + '⚠️ JÁ TRIADA' + (c.triada_por ? ' por ' + escapeHtml(String(c.triada_por)) : '') + (quandoTri ? ' · ' + escapeHtml(quandoTri) : '')
        + '<div style="font-weight:400; font-size:12px; margin-top:2px;">Confere antes de triar de novo — pode gerar entrada e NF duplicadas.</div></div>'
      : '';

    const estilo = naEsp
      ? 'text-align:left; padding:16px 18px; border:4px solid #f9a825; background:#fffde7; color:#333;'
        + ' box-shadow:0 4px 16px rgba(249,168,37,.55); transform:scale(1.02); margin:10px 0;'
      : 'text-align:left; padding:10px 12px;';
    let itens = '';
    // b227: os itens aparecem em TODOS os candidatos que os tem, nao so nos
    // da espreita — e o que deixa o estoquista descartar sem abrir nada
    if (Array.isArray(c.itens) && c.itens.length) {
      itens = '<div style="margin-top:6px; font-size:13px; color:' + (naEsp ? '#5d4037' : '#ffffff') + ';">'
        + c.itens.slice(0, 3).map((it) => '📦 <b>' + escapeHtml(String(it.qtd)) + '×</b> '
            + escapeHtml(it.descricao || it.sku || '?')).join('<br>')
        + (c.itens.length > 3 ? '<br>… +' + (c.itens.length - 3) : '')
        + '</div>';
    } else if (naEsp && c.produto) {
      itens = '<div style="margin-top:6px; font-size:13px; color:#5d4037;">📦 ' + escapeHtml(c.produto) + '</div>';
    }
    html += '<button class="btn" style="' + estilo + '" onclick="document.getElementById(\'codigo\').value=\'' + jsArg(alvo) + '\'; buscar();">'
      + (naEsp ? '<span style="font-size:18px;">⭐</span> ' : '')
      + '<b>' + escapeHtml(c.nome) + '</b>'
      // b229 (Codex): ENTREGUE e EM TRANSITO sao estados diferentes — antes
      // tudo virava "entregue ha Nd", e o estoquista via como ja chegado um
      // pacote que ainda estava no correio
      + (naEsp ? ' <span style="font-size:11px; background:' + (c.espreita_estado === 'entregue' ? '#f9a825' : '#90caf9')
          + '; color:#333; padding:2px 8px; border-radius:10px; font-weight:700;">'
          + (c.espreita_estado === 'entregue'
              ? '📬 ENTREGUE' + (c.espreita_dias != null ? ' há ' + escapeHtml(String(c.espreita_dias)) + 'd' : '')
              : '🚚 A CAMINHO' + (c.espreita_dias != null ? ' · ' + escapeHtml(String(c.espreita_dias)) + 'd em trânsito' : ''))
          + '</span>' : '')
      + '<br>🧾 NF ' + escapeHtml(c.numero) + (c.serie ? ' (série ' + escapeHtml(c.serie) + ')' : '') + ' · ' + dt + ' · ' + vl
      // b235: os "mais antigos" vem de meses atras — o Correios reverso leva
      // meses, entao a caixa na mao pode ser de maio
      + (c._antigo ? ' <span style="font-size:11px; background:#616161; color:#fff; padding:2px 7px; border-radius:10px;">📅 mais antiga</span>' : '')
      + (naEsp && c.tracking ? ' · 📮 ' + escapeHtml(c.tracking) : '')
      + itens
      + avisoTriada   // b514: o que o estoquista le antes de clicar
      + '</button>';
  }
  html += '</div>';
  html += '<p style="font-size:12px; color:#888; margin-bottom:0;">⚠️ Confere o produto da CAIXA antes de escolher — nomes podem se repetir.</p>';
  html += '</div>';
  divResultado.innerHTML = html + blocoEventosCheckout();   // ev2
  divResultado.classList.add('show');
}

/** o cartao de um recado do admin (o do topo do bipe; e o mesmo quando o servidor recusa a triagem por um recado que o bipe nao trouxe) */
function htmlDoRecado(rc) {
  const lido = !!rc.ciente_em;
  return '<div id="recado-' + rc.id + '" style="border:3px solid ' + (lido ? '#9e9e9e' : '#c62828') + ';background:' + (lido ? '#fafafa' : '#fff3e0') + ';border-radius:10px;padding:12px;margin-bottom:12px;">'
    // b226 (pedido do Diego) - cores invertidas: o TITULO fica no vinho
    // (#7f1d1d) e o texto do recado no vermelho mais claro (#c62828).
    + '<div style="font-size:15px;font-weight:800;color:' + (lido ? '#616161' : '#7f1d1d') + ';">📣 RECADO SOBRE ESSA DEVOLUÇÃO</div>'
    // b223 (pedido do Diego) - o texto do recado E a instrucao: ele estava
    // do mesmo tamanho do resto da tela e passava batido. Agora vem
    // grande, em negrito e com fundo proprio, pra o estoquista ler antes
    // de encostar na caixa.
    + '<div style="font-size:' + (lido ? '16px' : '21px') + ';font-weight:' + (lido ? '600' : '800') + ';'
    + 'line-height:1.35;margin:10px 0;white-space:pre-wrap;color:' + (lido ? '#444' : '#c62828') + ';'
    + (lido ? '' : 'background:#fff;border:2px solid #f0b4ae;border-radius:9px;padding:11px 13px;')
    + '" id="recado-texto-' + rc.id + '">' + escapeHtml(rc.texto) + '</div>'
    + (lido
        ? '<div style="font-size:12px;color:#666;">✅ ciente por ' + escapeHtml(rc.ciente_por || '-') + ' em ' + (rc.ciente_em ? new Date(rc.ciente_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '-') + '</div>'
        : '<button onclick="recadoCiente(' + rc.id + ', this)" style="background:#2e7d32;color:#fff;border:none;border-radius:8px;padding:10px 18px;font-size:14px;font-weight:800;cursor:pointer;">✓ OK, ciente</button>')
    + '</div>';
}

/** 26/12/2026: o servidor recusou a triagem porque ha recado sem o "OK, ciente" que o BIPE NAO TROUXE — o admin escreveu com o pacote ja
 *  aberto na mesa, ou o recado e preso ao numero da NF, que so foi achado depois. Bipar de novo nem sempre o traria: o cartao aparece aqui
 *  mesmo, no topo, e os botoes ficam travados ate o OK (a mesma trava de sempre).
 *    geracao   — a `_buscaSeq` de quando a triagem saiu: se ja foi bipada OUTRA devolucao, o recado nao entra na tela dela (Codex #740);
 *    continuar — reabre a triagem que ja estava pronta (produto, quantidade e fotos): depois do OK aparece o botao pra seguir dela.
 *  true = era recado, e ja foi tratado. */
function recadoNaRecusa(d, geracao, continuar) {
  const lista = (d && d.recado_pendente && Array.isArray(d.recados)) ? d.recados.filter(rc => rc && rc.id != null && !rc.ciente_em) : [];
  if (!lista.length) return false;
  if (geracao !== _buscaSeq) {
    toast('A devolução ANTERIOR não foi gravada: tem recado sobre ela. Bipe ela de novo pra ler.', 'err');
    return true;
  }
  const card = divResultado && divResultado.querySelector('.card');
  if (!card) return false;
  document.querySelectorAll('.modal-bg.show').forEach(m => m.classList.remove('show'));
  for (const rc of lista.slice().reverse()) {
    const velho = document.getElementById('recado-' + rc.id);   // o cartao ja lido volta a pedir o OK (o admin editou o recado)
    if (velho) velho.remove();
    card.insertAdjacentHTML('afterbegin', htmlDoRecado(rc));
  }
  window._recadosPendentes = lista.map(rc => rc.id);
  window._triagemPausada = { geracao, continuar };
  renderizarBotoesTriagem();
  window.irProRecado();
  toast('Tem RECADO sobre esta devolução: leia e clique em "OK, ciente" pra liberar', 'err');
  return true;
}
/** a triagem que parou por causa do recado, se ainda e a desta tela */
function triagemPausada() {
  const p = window._triagemPausada;
  return p && p.geracao === _buscaSeq && typeof p.continuar === 'function' ? p : null;
}
function continuarTriagemPausada() { const p = triagemPausada(); if (p) p.continuar(); }
/** comecou outra triagem do zero (os botoes de sempre): a que estava pronta deixa de valer */
function esquecerTriagemPausada() {
  window._triagemPausada = null;
  const b = document.getElementById('continuarTriagem'); if (b) b.remove();
}

// v3.32 - ciencia do recado (registra quem leu e quando)
async function recadoCiente(id, btn) {
  btn.disabled = true;
  btn.textContent = 'salvando...';
  try {
    const r = await fetch((window.APP_BASE || '') + '/api/recado/' + id + '/ciente', { method: 'POST' });
    const d = await r.json();
    if (!d.ok) { btn.disabled = false; btn.textContent = '✓ OK, ciente'; alert('Falhou: ' + (d.erro || '')); return; }
    window._recadosPendentes = (window._recadosPendentes || []).filter(x => x !== id);
    if ((window._recadosPendentes || []).length === 0) renderizarBotoesTriagem(); // libera a triagem
    // b224 (review do Codex) - o texto tambem sai do estado "grita": sem
    // isto ele continuava 21px/800 vermelho depois do "OK, ciente", e so
    // voltava ao normal na proxima busca.
    const txt = document.getElementById('recado-texto-' + id);
    if (txt) {
      txt.style.fontSize = '16px';
      txt.style.fontWeight = '600';
      txt.style.color = '#444';
      txt.style.background = 'none';
      txt.style.border = 'none';
      txt.style.padding = '0';
    }
    const box = document.getElementById('recado-' + id);
    if (box) {
      box.style.borderColor = '#9e9e9e';
      box.style.background = '#fafafa';
      btn.outerHTML = '<div style="font-size:12px;color:#666;">✅ ciente por ' + escapeHtml(d.usuario || '-') + ' agora</div>';
    }
  } catch (e) { btn.disabled = false; btn.textContent = '✓ OK, ciente'; }
}

function renderizarErro(mensagem, tentativas, avisos) {
  let html = '<div class="card"><div class="erro-box"><strong>❌ ' + escapeHtml(mensagem) + '</strong></div>';
  // b743 (V-07): uma integracao que NAO RESPONDEU A TEMPO (degradada) e diferente de "nao achei" — o estoquista
  // precisa saber que vale bipar de novo em vez de concluir que o pacote nao e daquele marketplace
  const degradadas = (tentativas || []).filter(t => t && t.degradado);
  if (degradadas.length) {
    html += '<div class="erro-box" style="margin-top:10px;background:#fff7e6;border-color:#f0a020;"><strong>⏱️ Resposta incompleta:</strong> '
      + degradadas.map(t => (t.indisponivel && t.erro) ? escapeHtml(t.erro) : (escapeHtml(t.tipo) + ' nao respondeu a tempo')).join('; ')   // 23/12 (A267): a indisponibilidade diz a etapa e o motivo
      + '. O codigo pode SIM ser desse marketplace — bipe de novo em instantes.</div>';
  }
  if (tentativas?.length) {
    html += '<div class="secao-titulo" style="margin-top:14px;">Tentativas</div><ul class="tentativas-list">';
    tentativas.forEach(t => {
      html += `<li>${escapeHtml(t.tipo)}: <code>${escapeHtml(String(t.codigo))}</code> → status ${escapeHtml(t.status)}${t.degradado ? (t.indisponivel ? ' ⚠️ (consulta indisponivel)' : ' ⏱️ (sem resposta a tempo)') : ''}</li>`;
    });
    html += '</ul>';
  }
  html += '</div>';
  divResultado.innerHTML = html + blocoEventosCheckout();   // ev2
  divResultado.classList.add('show');
}

// b789 - "PACOTE MELI": ETIQUETA DE VOLTA DO MERCADO LIVRE SEM NOME DE CLIENTE (venda que NAO FOI ENTREGUE e voltou).
// Caso da AMB (21/11): o remetente e "MELI #0", o destinatario e a propria empresa, e nao ha cliente nem NF. O codigo de
// barras e o QR dessa etiqueta sao o envio DE VOLTA: o ML responde 404 e nem o app dele acha a venda por esse numero.
// O numero que acha e o "Ref. ID" impresso no alto dela (o envio ORIGINAL) — digitado na busca, a venda aparece (medido
// pelo dono). So que o estoquista nao tinha como saber: a tela mandava "bipe o codigo de barras" ou "digite o Pack ID",
// e essa etiqueta nem Pack ID tem.
//  - quando o ML diz que o envio bipado NAO EXISTE (404), a tela explica e ja oferece o campo do Ref. ID (teclado numerico);
//  - o botao "📦 pacote MELI" (pedido do dono: "um botao pra clicar e marcar que e pacote MELI") abre o mesmo cartao sem
//    precisar bipar antes;
//  - e a foto: o colar-imagem.js le o Ref. ID impresso na etiqueta e busca sozinho.
function cartaoRefId() {
  return '<div class="card" id="cartaoRefId" style="border:2px solid #1565c0;margin-top:10px;">'
    + '<div style="font-weight:700;color:#0d47a1;margin-bottom:6px;">📦 Pacote MELI — etiqueta do Mercado Livre SEM nome de cliente?</div>'
    + '<div style="font-size:13.5px;color:#1c3a63;line-height:1.45;">É uma venda que <b>não foi entregue</b> e voltou: o remetente é <b>MELI</b> e o destinatário é a sua empresa. '
    + 'O código de barras e o QR dessa etiqueta <b>não acham a venda</b>. O número que acha é o <b>Ref. ID</b>, impresso no alto dela, embaixo do endereço do MELI.</div>'
    + '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">'
    + '<input type="text" id="inputRefId" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="Ref. ID (só números)" '
    + 'style="flex:1 1 150px;min-width:0;padding:11px;border:1px solid #90caf9;border-radius:8px;font-size:16px;" '
    + 'oninput="desenharNaoEntregues()" onkeydown="if(event.key===\'Enter\'){event.preventDefault();buscarPeloRefId();}">'
    + '<button type="button" id="btnBuscarRefId" onclick="buscarPeloRefId()" style="flex:0 0 auto;padding:11px 14px;background:#1565c0;color:#fff;border:none;border-radius:8px;font-weight:700;font-size:14px;cursor:pointer;">Buscar pelo Ref. ID</button>'
    + '</div>'
    + (typeof window.lerRefIdDaFoto === 'function'
      ? '<button type="button" id="btnFotoRefId" onclick="lerRefIdDaFoto()" style="margin-top:8px;width:100%;padding:10px;background:transparent;color:#0d47a1;border:1px solid #90caf9;border-radius:8px;font-size:13.5px;cursor:pointer;">📷 Ou mande a foto da etiqueta — eu leio o Ref. ID</button>'
      : '')
    + '<div id="statusRefId" style="display:none;margin-top:8px;font-size:12.5px;color:#0d47a1;"></div>'
    + '<div id="listaNaoEntregues" style="margin-top:10px;"></div>'   // b796: carregarNaoEntregues() preenche
    + '</div>';
}

// b796 - A LISTA DAS VENDAS NAO ENTREGUES, DENTRO DO CARTAO DO PACOTE MELI.
// O Ref. ID da etiqueta e o numero do envio de uma venda que o ML deu como nao entregue — e o servidor sabe listar
// essas vendas (lib/pacote-meli-nao-entregues.js; medido em producao pela sonda: 36 na AMB). Com a lista na tela o
// estoquista acha o Ref. ID da etiqueta e TOCA, em vez de digitar os 11 numeros; digitando so o FIM do numero (a
// etiqueta imprime o fim em negrito) a lista encolhe ate sobrar a venda. E o numero lido da FOTO e conferido contra
// ela (colar-imagem.js, `refIdNaListaDosNaoEntregues`).
// A lista e uma AJUDA: se ela nao vier, a tela DIZ que nao veio (nao some calada) e o campo do Ref. ID funciona igual.
// ⚠️ O cartao tambem aparece SOZINHO, quando o ML responde 404 pro codigo bipado — e nessa hora a etiqueta pode ser a de
// RETIRADA do Full, cuja lista (sugerirRetiro, b504) vem logo abaixo do cartao. Entao ali a lista comeca FECHADA (uma
// linha, que abre no toque ou ao digitar): 30 vendas nao podem empurrar a lista do retiro pra fora da tela. Pelo botao
// "📦 pacote MELI" (o estoquista disse o que tem na mao) ela ja vem aberta.
let _naoEntregues = null;   // a ultima lista que o servidor entregou: { itens, total_no_ml, cortada, triagem_conferida }
let _naoEntreguesAberta = false;
let _naoEntreguesPedido = 0;
const NAO_ENTREGUES_NA_TELA = 30;

async function carregarNaoEntregues() {
  // Cada cartao novo faz um pedido novo, e so a resposta do pedido MAIS NOVO mexe na tela e na lista guardada: a de um
  // cartao que ja saiu da tela (outra busca, outro bipe) chega e nao encontra onde entrar.
  const pedido = ++_naoEntreguesPedido;
  const caixa = document.getElementById('listaNaoEntregues');
  if (!caixa) return;
  const naoVeio = (motivo) => {
    _naoEntregues = null;   // a lista de antes nao fica valendo (nem na tela, nem pra conferir a foto) depois de um pedido que falhou
    const c = document.getElementById('listaNaoEntregues');
    if (!c) return;
    c.innerHTML = '<div id="naoEntreguesFalhou" style="font-size:12.5px;color:#8a4b00;background:#fff7e6;border:1px solid #f0c36d;border-radius:8px;padding:8px 10px;">'
      + '⚠️ Não consegui carregar a lista das vendas não entregues' + (motivo ? ' — ' + escapeHtml(String(motivo).slice(0, 160)) : '')
      + '. O campo do Ref. ID aqui em cima funciona do mesmo jeito.</div>';
  };
  if (_naoEntregues) desenharNaoEntregues();   // a de antes aparece na hora; a nova troca quando chegar
  else caixa.innerHTML = '<div style="font-size:12.5px;color:#5b6b7f;">Carregando as vendas não entregues…</div>';
  let d = null;
  try {
    const r = await fetch((window.APP_BASE || '') + '/api/pacote-meli/nao-entregues');
    d = await r.json();
  } catch (e) { d = null; }
  if (pedido !== _naoEntreguesPedido) return;
  if (!d || d.ok !== true || !Array.isArray(d.itens)) { naoVeio(d && d.erro); return; }
  _naoEntregues = d;
  desenharNaoEntregues();
}

function desenharNaoEntregues() {
  const caixa = document.getElementById('listaNaoEntregues');
  const d = _naoEntregues;
  if (!caixa || !d || !Array.isArray(d.itens)) return;
  const campo = document.getElementById('inputRefId');
  const digitado = String((campo && campo.value) || '').replace(/\D/g, '');
  const validos = d.itens.filter((it) => it && /^\d{9,13}$/.test(String(it.ref_id)));
  const esperando = validos.filter((it) => !it.ja_triado);
  // sem nada digitado: as que ESPERAM triagem. Digitando: as que tem esses numeros no Ref. ID — inclusive a ja triada,
  // pra tela dizer que ela ja foi (em vez de "nao achei").
  const linhas = digitado ? validos.filter((it) => String(it.ref_id).indexOf(digitado) !== -1) : esperando;
  const dm = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(String(iso))) ? String(iso).slice(8, 10) + '/' + String(iso).slice(5, 7) : '';
  if (!digitado && !_naoEntreguesAberta && esperando.length) {
    caixa.innerHTML = '<button type="button" id="btnVerNaoEntregues" onclick="abrirNaoEntregues()" style="width:100%;padding:10px;background:#e3f2fd;color:#0d47a1;border:1px solid #90caf9;border-radius:8px;font-size:13.5px;font-weight:700;cursor:pointer;">'
      + (esperando.length === 1 ? '📋 Ver a venda não entregue ainda não triada (1)' : '📋 Ver as vendas não entregues ainda não triadas (' + esperando.length + ')') + '</button>';
    return;
  }
  let html = '<div id="naoEntreguesTitulo" style="font-weight:700;color:#0d47a1;font-size:13.5px;margin-bottom:4px;">';
  if (digitado) {
    html += linhas.length ? '📋 Vendas não entregues com “' + escapeHtml(digitado) + '” no Ref. ID — toque na da etiqueta:'
      : 'Nenhuma venda não entregue com “' + escapeHtml(digitado) + '” no Ref. ID — confira o número na etiqueta. O botão Buscar procura do mesmo jeito.';
  } else {
    // "ainda nao triadas", e nao "esperando": o ML diz que a venda nao foi entregue — nao diz se a caixa vai voltar
    html += esperando.length ? '📋 Vendas não entregues ainda não triadas (' + esperando.length + ') — ache o Ref. ID da etiqueta e toque, ou digite o fim dele aqui em cima pra encurtar a lista:'
      : validos.length === 1 ? 'A única venda não entregue que o Mercado Livre lista já foi triada.'
        : validos.length ? 'As ' + validos.length + ' vendas não entregues que o Mercado Livre lista já foram triadas.'
          : 'O Mercado Livre não lista nenhuma venda não entregue desta conta.';
  }
  html += '</div>';
  linhas.slice(0, NAO_ENTREGUES_NA_TELA).forEach((it) => {
    const prods = Array.isArray(it.produtos) ? it.produtos : [];
    const linhaProd = prods.length
      ? prods.map((p) => '<b>' + escapeHtml(String(p.qtd || 1)) + '× ' + escapeHtml(String(p.titulo || '(sem título)')) + '</b>' + (p.sku ? ' <span style="color:#555;">· SKU ' + escapeHtml(String(p.sku)) + '</span>' : '')).join('<br>')
      : '<i>o Mercado Livre não mandou o produto desta venda — toque pra abrir</i>';
    const pedidos = Array.isArray(it.pedidos) ? it.pedidos : [];
    // b798 (dono, 21/11: "deixar o símbolo de já triada algo similar à outra comunicação") — a ja triada tem a cara do
    // aviso "ESTA DEVOLUÇÃO JÁ FOI TRIADA" (renderizarTriagemDuplicata): ⛔ e o vermelho de "pare", na linha dela.
    // Era "· ✔ já triada" cinza no fim da linha do Ref. ID (no celular quebrava no meio: "✔ já / triada").
    html += '<div data-ref-id="' + escapeHtml(String(it.ref_id)) + '" style="padding:8px 10px;margin:5px 0;' + (it.ja_triado ? 'background:#ffebee;border:2px solid #c62828;' : 'background:#e3f2fd;') + 'border-radius:8px;cursor:pointer;" onclick="buscarPedidoRetiro(\'' + jsArg(it.ref_id) + '\')">'
      + (it.ja_triado ? '<div data-marca="ja-triada" style="font-size:13px;font-weight:800;color:#b71c1c;margin-bottom:2px;">⛔ JÁ TRIADA</div>' : '')
      + '<div style="color:' + (it.ja_triado ? '#4e342e' : '#0d47a1') + ';">Ref. ID <b style="font-family:ui-monospace,monospace;font-size:16px;letter-spacing:.5px;">' + escapeHtml(String(it.ref_id)) + '</b>'
      + (dm(it.data) ? ' <span style="font-size:12px;">· venda de ' + dm(it.data) + '</span>' : '') + '</div>'
      + '<div style="font-size:13px;margin-top:2px;">📦 ' + linhaProd + '</div>'
      + (pedidos.length ? '<div style="font-size:12px;color:' + (it.ja_triado ? '#4e342e' : '#1c3a63') + ';margin-top:2px;">Pedido ' + pedidos.map((p) => escapeHtml(String(p))).join(' + ') + '</div>' : '')
      + '</div>';
  });
  const notas = [];
  if (linhas.length > NAO_ENTREGUES_NA_TELA) notas.push('… e mais ' + (linhas.length - NAO_ENTREGUES_NA_TELA) + ' — digite o fim do Ref. ID aqui em cima pra achar.');
  if (d.cortada) notas.push('O Mercado Livre tem ' + (d.total_no_ml != null ? escapeHtml(String(d.total_no_ml)) + ' ' : 'mais ') + 'vendas não entregues; aqui estão as ' + validos.length + ' mais recentes. A que não estiver na lista continua sendo achada pelo Ref. ID digitado.');
  if (d.triagem_conferida === false) notas.push('⚠️ Não consegui conferir quais já foram triadas — a lista pode trazer venda já triada.');
  if (notas.length) html += '<div id="naoEntreguesNotas" style="font-size:12px;color:#5b6b7f;margin-top:4px;line-height:1.4;">' + notas.join('<br>') + '</div>';
  caixa.innerHTML = html;
}

function abrirNaoEntregues() { _naoEntreguesAberta = true; desenharNaoEntregues(); }

// o numero e o envio de uma venda NAO ENTREGUE desta empresa (triada ou nao)? — o leitor de imagem pergunta isto
function refIdNaListaDosNaoEntregues(numero) {
  const d = _naoEntregues;
  return !!(d && Array.isArray(d.itens) && d.itens.some((it) => it && String(it.ref_id) === String(numero)));
}

// O "nao encontrado" so oferece o Ref. ID quando o ML RESPONDEU que aquele envio nao existe (404). Recusa (403), limite
// (429) e falta de resposta nao sao "nao existe" — sao "nao sei", e ali o conselho e outro (esta na mensagem do erro).
function sugerirRefId(data) {
  try {
    const tent = Array.isArray(data && data.tentativas) ? data.tentativas : [];
    const envio = tent.find((t) => t && t.tipo === 'shipment_id');
    if (!envio || envio.status !== 404 || !divResultado) return;
    divResultado.insertAdjacentHTML('beforeend', cartaoRefId());
    _naoEntreguesAberta = false; carregarNaoEntregues();   // b796: aqui a lista vem fechada (a do retiro vem logo abaixo)
    // a busca que falhou veio de uma FOTO? entao o Ref. ID esta nela: o leitor de imagem le e busca sozinho
    if (typeof window.tentarRefIdDaEtiqueta === 'function') window.tentarRefIdDaEtiqueta(String(window._ultimoCodigoBusca || ''), String((data && data.codigo_limpo) || ''));
  } catch (e) { /* sugestao extra: falhar aqui nao muda o erro que ja esta na tela */ }
}

// O Ref. ID LIDO DA FOTO pode ter um digito trocado (e leitura de texto; e numero de envio nao tem digito verificador) —
// e um numero vizinho pode ser OUTRA venda da mesma conta. Entao, quando a busca por um numero que o leitor tirou da
// foto ACHA uma venda, a tela mostra o numero lido, grande, pra bater com o impresso na etiqueta antes de triar.
// `window._refIdsLidosDaFoto` = os candidatos da ultima leitura (colar-imagem.js). Vale ate achar; digitado nao avisa.
function avisoRefIdDaFoto(codigo, data) {
  try {
    const lidos = window._refIdsLidosDaFoto;
    if (!data || !data.encontrado || !Array.isArray(lidos) || lidos.indexOf(String(codigo)) === -1 || !divResultado) return;
    window._refIdsLidosDaFoto = null;
    divResultado.insertAdjacentHTML('afterbegin', '<div id="avisoRefIdLido" style="margin-bottom:10px;padding:10px 12px;background:#e3f2fd;border:2px solid #1565c0;border-radius:10px;color:#0d47a1;font-size:13.5px;line-height:1.45;">'
      + '🔎 Esta venda foi achada pelo Ref. ID <b>lido da foto</b>: <b style="font-family:ui-monospace,monospace;font-size:17px;letter-spacing:1px;">' + escapeHtml(String(codigo)) + '</b>'
      + '<br>Confira com o <b>Ref. ID impresso na etiqueta</b> antes de triar — o leitor pode trocar um número.</div>');
  } catch (e) { /* aviso extra: falhar aqui nao muda o resultado que ja esta na tela */ }
}

// o botao "📦 pacote MELI": abre o cartao sem bipar
function abrirPacoteMeli() {
  ++_buscaSeq;   // P2-01: a resposta (e a lista do retiro) de um bipe anterior nao entra nesta tela
  divLoading.classList.remove('show');
  btnBuscar.disabled = false;
  divResultado.innerHTML = cartaoRefId();
  divResultado.classList.add('show');
  _naoEntreguesAberta = true; carregarNaoEntregues();   // b796: ele disse que e pacote MELI — a lista ja vem aberta
  const campo = document.getElementById('inputRefId');
  if (campo) campo.focus();
}

function buscarPeloRefId() {
  const campo = document.getElementById('inputRefId');
  const ref = String((campo && campo.value) || '').replace(/\D/g, '');
  // o numero de um envio do ML: a rota de busca so tenta o envio com 10 a 13 digitos (hoje sao 11)
  if (ref.length < 10 || ref.length > 13) {
    toast('O Ref. ID tem 11 números — confira na etiqueta', 'err');
    if (campo) campo.focus();
    return;
  }
  inputCodigo.value = ref;
  buscar();
}

// b504 - bipe da ETIQUETA DE RETIRADA do Full: o codigo dela nao existe na API do ML. Quando o bipe nao acha
// nada e ha pecas "vem pelo RETIRO", mostra essas pra escolher — um toque busca pelo numero do pedido.
async function sugerirRetiro() {
  try {
    // b780: manda o codigo bipado — o servidor marca a peca cuja retirada tem esse numero (codigo de barras ou Ref. ID)
    const codigo = String(window._ultimoCodigoBusca || '').trim();
    const minha = _buscaSeq;   // P2-01: resposta de um bipe antigo nao entra na tela do bipe seguinte
    const r = await fetch((window.APP_BASE || '') + '/api/espreita/retiro?codigo=' + encodeURIComponent(codigo));
    const d = await r.json();
    if (minha !== _buscaSeq) return;
    const itens = (d && d.ok && Array.isArray(d.itens)) ? d.itens : [];
    if (!itens.length || !divResultado) return;
    // b780 (pedido do dono 21/11: 23 pecas so com o numero do pedido — "como sei agora qual e?!"): a etiqueta da
    // retirada nao traz cliente nem produto, entao cada linha mostra TUDO que o sistema tem do pedido — produto
    // (titulo, SKU, qtd), cliente, NF, pedido/pack, rastreio e as datas (saiu do CD / retirada reservada / devolucao
    // aberta) — pra bater com a caixa e com a data da etiqueta. As que casam com o numero da etiqueta vem primeiro, em
    // verde; o resto, mais recente primeiro.
    // ⚠️ Codex #632: casar por numero de RETIRADA prova o PRODUTO (anuncio), nao o pedido — dois pedidos do mesmo
    // anuncio trazem a mesma retirada. Entao a tela so diz "e deste pedido" quando bate o pedido/pack/rastreio; pela
    // retirada, diz que e o mesmo produto e manda conferir (e conta quantos pedidos dividem essa retirada).
    const dm = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(String(iso))) ? String(iso).slice(8, 10) + '/' + String(iso).slice(5, 7) : '';
    const quando = (it) => String(it.saiu_cd_em || it.reservada_em || it.devolucao_em || '');
    const peso = (it) => (it.casa_etiqueta ? (it.casa_etiqueta.nivel === 'pedido' ? 2 : 1) : 0);
    const ordem = itens.slice().sort((a, b) => peso(b) - peso(a) || quando(b).localeCompare(quando(a)));
    const doPedido = ordem.filter((it) => peso(it) === 2).length;
    const doAnuncio = ordem.filter((it) => peso(it) === 1).length;
    let html = '<div class="card" style="border:2px solid #6a1b9a;margin-top:10px;"><div style="font-weight:700;color:#6a1b9a;margin-bottom:6px;">🔁 Pode ser uma etiqueta de RETIRADA do Full — '
      + (doPedido ? 'o número desta etiqueta é do pedido em verde. Confira o produto e toque nele:'
        : doAnuncio ? 'o número desta etiqueta está numa retirada do MESMO PRODUTO ' + (doAnuncio > 1 ? 'destes ' + doAnuncio + ' pedidos' : 'deste pedido') + ' (em verde) — confira cliente e data antes de tocar:'
        : 'confira o PRODUTO com a caixa e toque no certo (mais recentes primeiro):') + '</div>';
    ordem.forEach((it) => {
      const prods = Array.isArray(it.produtos) ? it.produtos : [];
      const linhaProd = prods.length
        ? prods.map((p) => '<b>' + escapeHtml(String(p.qtd || 1)) + '× ' + escapeHtml(String(p.titulo || '(sem título)')) + '</b>' + (p.sku ? ' <span style="color:#555;">· SKU ' + escapeHtml(String(p.sku)) + '</span>' : '')).join('<br>')
        : '<i>produto ainda não carregado — toque pra abrir o pedido</i>';
      const linhas = [
        [it.cliente, it.apelido ? '(' + it.apelido + ')' : ''].filter(Boolean).join(' '),
        it.nf_numero ? 'NF ' + it.nf_numero + (it.nf_serie ? '-' + it.nf_serie : '') : '',
        'Pedido ' + (it.pedido || '?') + (it.pack_id && String(it.pack_id) !== String(it.pedido) ? ' · Pack ' + it.pack_id : ''),
        it.tracking ? 'Rastreio ' + it.tracking : '',
        [it.saiu_cd_em ? 'saiu do CD ' + dm(it.saiu_cd_em) : (it.reservada_em ? 'retirada reservada ' + dm(it.reservada_em) : ''),
          it.devolucao_em ? 'devolução aberta ' + dm(it.devolucao_em) : ''].filter(Boolean).join(' · '),
        // sem data do CD, diz por que (permissao do app, nao e Full...) — o dono decide o que fazer
        (!it.saiu_cd_em && !it.reservada_em && it.linha_do_tempo && it.linha_do_tempo.motivo) ? 'sem data do CD: ' + it.linha_do_tempo.motivo : '',
        it.condicao ? 'ML: ' + it.condicao + (it.embalagem_danificada ? ' (embalagem danificada)' : '') : '',
      ].filter(Boolean);
      const verde = peso(it) > 0;
      const selo = peso(it) === 2 ? '✅ O número desta etiqueta é deste pedido'
        : peso(it) === 1 ? '🟢 O número desta etiqueta está numa retirada do Full deste PRODUTO' + (doAnuncio > 1 ? ' — ' + doAnuncio + ' pedidos com a mesma retirada: confira cliente e data' : ' — confira o produto') : '';
      html += '<div data-retiro-pedido="' + escapeHtml(String(it.pedido || '')) + '" style="padding:7px 9px;margin:5px 0;background:' + (verde ? '#e8f5e9;border:2px solid #2e7d32' : '#f3e5f5') + ';border-radius:8px;cursor:pointer;" onclick="buscarPedidoRetiro(\'' + jsArg(it.pedido || '') + '\')">' +
        (selo ? '<div style="font-weight:700;color:#2e7d32;margin-bottom:3px;">' + escapeHtml(selo) + '</div>' : '') +
        '📦 ' + linhaProd +
        '<div style="font-size:12px;color:#4a148c;margin-top:3px;">' + linhas.map((l) => escapeHtml(l)).join('<br>') + '</div></div>';
    });
    divResultado.insertAdjacentHTML('beforeend', html + '</div>');
  } catch (e) { /* sugestao extra: falhar aqui nao muda o erro que ja esta na tela */ }
}
function buscarPedidoRetiro(pedido) {
  if (!pedido) return;
  inputCodigo.value = String(pedido);
  buscar();
}

// b523 - AUDITORIA (Codex, 04/10): quando nada acha, o servidor consulta a CAPTURA PERSISTENTE (o que a espreita
// guardou antes) e devolve o que casou. Mostra aqui; um toque busca pela NF (ou pelo pedido) no fluxo normal —
// a NF existe no Bling mesmo que o marketplace tenha parado de listar a devolucao.
function mostrarCapturadas(lista) {
  try {
    if (!Array.isArray(lista) || !lista.length || !divResultado) return;
    let html = '<div class="card" style="border:2px solid #00695c;margin-top:10px;"><div style="font-weight:700;color:#00695c;margin-bottom:6px;">📦 Achei no que foi GUARDADO antes (o marketplace pode ter parado de listar):</div>';
    lista.forEach((c) => {
      // So vira toque quando ha NF guardada: buscar o PEDIDO repetiria a consulta que acabou de falhar e
      // devolveria este mesmo card (Codex #432). Sem NF, o card so informa.
      const alvo = c.nf_numero || '';
      html += '<div style="padding:7px 9px;margin:5px 0;background:#e0f2f1;border-radius:8px;' + (alvo ? 'cursor:pointer;" onclick="buscarPedidoRetiro(\'' + jsArg(alvo) + '\')"' : '"') + '>'
        + escapeHtml(String(c.marketplace || '').toUpperCase()) + ' · Pedido <b>' + escapeHtml(String(c.pedido || '-')) + '</b>'
        + (c.nf_numero ? ' · NF <b>' + escapeHtml(String(c.nf_numero)) + '</b>' : '')
        + (c.cliente_nome ? ' · ' + escapeHtml(String(c.cliente_nome)) : '')
        + (alvo ? '' : ' <i>(sem NF guardada — busque pela NF)</i>') + '</div>';
    });
    divResultado.insertAdjacentHTML('beforeend', html + '</div>');
  } catch (e) { /* sugestao extra: falhar aqui nao muda o erro que ja esta na tela */ }
}
