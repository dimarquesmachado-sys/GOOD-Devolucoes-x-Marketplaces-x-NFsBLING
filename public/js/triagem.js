// ============================================================
// triagem.js - fluxos APROVAR e PROBLEMA (orquestracao)
// v3.17.0 - novo fluxo DEVOLUCAO PARCIAL (dentro do APROVAR)
// ============================================================
// Inclui: abrir/fechar modais, montar payload, confirmar aprovar,
//         enviar problema, mostrar sucesso, fluxo parcial

function fecharModal(id) {
  document.getElementById(id).classList.remove('show');
}

// b808 (V-23): LIMPAR A TELA DEPOIS DE GRAVAR — so se ninguem seguiu adiante. Gravou, a tela mostra o sucesso e se
// limpa sozinha `ms` depois (cartao some, campo esvazia, cursor volta pro leitor). So que essa limpeza rodava mesmo
// quando o estoquista ja tinha bipado a PROXIMA devolucao: medido, busca 0,3 s e 1,5 s depois do sucesso -> o cartao
// da venda NOVA sumia e ele tinha de bipar de novo. Agora ela so roda se a tela ainda e a da triagem gravada:
// nenhuma busca nova (`_buscaSeq`, do busca.js — sobe a cada busca e quando o cartao do pacote MELI abre) e nenhum
// codigo novo sendo digitado no campo.
function limparTelaDepoisDeGravar(ms) {
  const geracao = () => (typeof _buscaSeq === 'number' ? _buscaSeq : 0);
  const tela = geracao();
  const codigo = inputCodigo.value;
  setTimeout(() => {
    if (geracao() !== tela || inputCodigo.value !== codigo) return;   // ja seguiu adiante: esta tela nao e mais a minha
    divResultado.classList.remove('show');
    inputCodigo.value = '';
    inputCodigo.focus();
  }, ms);
}

// ================ TRIAGEM - APROVAR COM BIPAGEM ================
function abrirModalAprovar() {
  esquecerTriagemPausada();
  if (!ultimaBusca) return;
  const order = ultimaBusca.order || {};
  const nf = ultimaBusca.nf || {};
  const itensBling = Array.isArray(nf.itens) && nf.itens.length > 0 ? nf.itens : null;
  const itensML = Array.isArray(order.order_items) ? order.order_items : [];

  // Reset estado bipagem
  bipagemEstado = {
    itensEsperados: [],
    totalEsperado: 0,
    totalBipado: 0,
    tentativasErro: 0,
    forcado: false,
    observacao: null,
    busca: ultimaBusca,   // 13/12 (passo 06): de QUAL pacote e esta bipagem (ver montarPayloadTriagem)
  };

  // v3.17.0 - reseta flag de fluxo parcial
  window._fluxoParcial = false;

  let itensHtml = '';
  if (itensBling) {
    itensBling.forEach((it, i) => {
      const qtd = Number(it.quantidade) || itensML[i]?.quantity || 1;
      const sku = it.sku || itensML[i]?.item?.seller_sku || '-';
      const ean = it.ean || '-';
      bipagemEstado.itensEsperados.push({
        titulo: it.titulo || '-',
        sku, ean, quantidade: qtd, bipados: 0,
        valor: Number.isFinite(Number(it.valor)) && it.valor !== null && it.valor !== '' ? Number(it.valor) : null,   // b721 (P1-08): preco unitario DESTE item na NF
      });
      bipagemEstado.totalEsperado += qtd;
      itensHtml += `<div style="padding:6px 0;border-bottom:1px solid #eee;" data-item-idx="${i}">
        <button onclick="imprimirEtiquetaItemBipagem(${i})" style="float:right; background:#5e35b1; color:#fff; border:none; border-radius:6px; padding:6px 10px; font-size:14px; cursor:pointer; margin-left:8px;" title="Imprime a etiqueta 4x2,5 (EAN) na Zebra">🏷️</button>
        <strong>${escapeHtml(it.titulo || '-')}</strong><br>
        <span style="font-size:12px;color:#666;">
          SKU <strong>${escapeHtml(sku)}</strong>
          ${ean !== '-' ? ` · EAN <strong>${escapeHtml(ean)}</strong>` : ''}
          · <strong id="bipItem${i}">0/${qtd}</strong>
        </span>
      </div>`;
    });
  } else {
    itensML.forEach((it, i) => {
      const qtd = Number(it.quantity) || 1;
      bipagemEstado.itensEsperados.push({
        titulo: it.item?.title || '-',
        sku: it.item?.seller_sku || '-',
        ean: '-',
        quantidade: qtd, bipados: 0,
        valor: Number.isFinite(Number(it.unit_price)) && it.unit_price !== null ? Number(it.unit_price) : null,   // b721: preco DESTE order_item
      });
      bipagemEstado.totalEsperado += qtd;
      itensHtml += `<div style="padding:6px 0;border-bottom:1px solid #eee;" data-item-idx="${i}">
        <button onclick="imprimirEtiquetaItemBipagem(${i})" style="float:right; background:#5e35b1; color:#fff; border:none; border-radius:6px; padding:6px 10px; font-size:14px; cursor:pointer; margin-left:8px;" title="Imprime a etiqueta 4x2,5 (EAN) na Zebra">🏷️</button>
        <strong>${escapeHtml(it.item?.title || '-')}</strong><br>
        <span style="font-size:12px;color:#666;">
          SKU <strong>${escapeHtml(it.item?.seller_sku || '-')}</strong>
          · <strong id="bipItem${i}">0/${qtd}</strong>
        </span>
      </div>`;
    });
  }

  document.getElementById('modalAprovarDetalhes').innerHTML = itensHtml || '<em>Nenhum item encontrado</em>';

  // Verifica se TEM EAN cadastrado em todos os itens
  const todosComEan = bipagemEstado.itensEsperados.every(it => it.ean && it.ean !== '-');
  const aviso = document.getElementById('bipagemAviso');
  const conteudo = document.getElementById('bipagemConteudo');

  if (!todosComEan) {
    // Tenta buscar EAN no Bling pelo SKU em background antes de desistir
    aviso.style.display = 'block';
    aviso.style.background = '#fff3e0';
    aviso.style.border = '1px solid #ffc107';
    aviso.style.color = '#5d4037';
    aviso.innerHTML = `<div style="font-size:16px;margin-bottom:6px;">🔍 Buscando EAN do produto no Bling...</div>
      <div style="font-size:11px;opacity:0.7;">Aguarde alguns segundos</div>`;
    conteudo.style.display = 'none';

    document.getElementById('btnConfirmarAprovar').disabled = true;
    document.getElementById('btnConfirmarAprovar').style.opacity = '0.5';
    document.getElementById('btnConfirmarAprovar').style.cursor = 'not-allowed';

    // Mostra modal e busca EAN em paralelo
    document.getElementById('modalAprovar').classList.add('show');
    buscarEansFaltantes();
    return;
  }

  // Tem EAN em todos - libera bipagem
  aviso.style.display = 'none';
  conteudo.style.display = 'block';
  ativarBipagem();
  document.getElementById('modalAprovar').classList.add('show');
}

async function confirmarAprovar() {
  const geracao = _buscaSeq;   // 26/12: a devolucao que esta na tela agora (ver recadoNaRecusa)
  if (!ultimaBusca) return;
  const btn = document.getElementById('btnConfirmarAprovar');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-mini"></span>Salvando...';

  try {
    // Se ainda nao tem idBling salvo, busca automaticamente em background
    // pra Diego ter botao "Abrir NF no Bling" funcionando direto
    const order = ultimaBusca.order || {};
    const nf = ultimaBusca.nf || {};
    if (order.id && nf.numero && !nf.idBling) {
      // v4.59 - TETO DE 4s. Esta busca no Bling e conveniencia (deixa o
      // "Abrir NF no Bling" pronto no card); o servidor refaz o mesmo
      // trabalho em segundo plano depois de gravar. Antes ela nao tinha
      // limite: somada as duas consultas do servidor, era o "Salvando..."
      // que travava a bancada. Passou de 4s, salva assim mesmo.
      btn.innerHTML = '<span class="spinner-mini"></span>Localizando NF no Bling...';
      try {
        const params = new URLSearchParams();
        if (order.date_created) params.set('data', order.date_created);
        params.set('numeroNF', nf.numero);
        const url = `/api/nf/buscar-links-bling/${encodeURIComponent(order.id)}?${params.toString()}`;
        const d = await Promise.race([
          fetch(url).then((r) => r.json()),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (d && d.ok && d.nf) {
          ultimaBusca.nf = { ...nf, ...d.nf };
        }
      } catch (e) {
        // sem stress, segue mesmo sem idBling
      }
      btn.innerHTML = '<span class="spinner-mini"></span>Salvando...';
    }

    const payload = montarPayloadTriagem();
    if (window._forcarTriagem) payload.forcar = true;

    // Inclui flags de bipagem se foi forcado
    if (bipagemEstado.forcado && bipagemEstado.observacao) {
      payload.bipagem_forcada = true;
      payload.bipagem_observacao = bipagemEstado.observacao;
    }

    const r = await fetch((window.APP_BASE || '') + '/api/triagem/aprovar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (d && d.ok && d.aviso) toast('⚠️ ' + d.aviso, 'warn');   // b520: salvo, mas com pendencia — avisa
    if (d.ok) {
      avisarFotosPendentes(d, payload.fotos);   // b823
      fecharModal('modalAprovar');
      mostrarSucesso('✅ Incluido no estoque!', 'Diego ja foi avisado. Quando for emitir, basta clicar em "Abrir NF no Bling" no painel.');
      // b524 - AUDITORIA (Codex, b520): o sucesso trocava o aviso na hora; com pendencia, o aviso fica
      if (!d.aviso) toast('Aprovacao registrada!', 'ok');
      limparTelaDepoisDeGravar(2500);
    } else if (r.status === 422 && d.sem_origem) {
      // b459 - sem pedido/rastreio/NF: o estoquista bipou o codigo de barras
      // do PRODUTO. Um toast some antes de ler; isto fica ate ele fechar.
      // b461 (Codex): restaura o botao (ficava "Salvando..." travado) e devolve
      // o foco ao campo de bipagem — o alert manda bipar o rastreio, e o
      // leitor digita onde o foco estiver.
      fecharModal('modalAprovar');
      btn.disabled = false;
      btn.innerHTML = '✅ Confirmar';
      alert('⚠️ NAO DA PRA APROVAR\n\n' + d.erro);
      if (typeof inputCodigo !== 'undefined' && inputCodigo) { inputCodigo.value = ''; inputCodigo.focus(); }
    } else if (recadoNaRecusa(d, geracao, () => document.getElementById('modalAprovar').classList.add('show'))) {   // 26/12: recado que o bipe nao trouxe
      btn.disabled = false;
      btn.innerHTML = '✅ Confirmar';
    } else if (r.status === 409 && d.erro === 'duplicata') {
      fecharModal('modalAprovar');
      toast('Esta devolucao ja foi triada antes!', 'err');
      if (ultimaBusca?.shipment?.id) verificarTriagemExistente(ultimaBusca.shipment.id);
    } else {
      toast('Erro: ' + (d.erro || 'falha'), 'err');
      btn.disabled = false;
      btn.innerHTML = '✅ Confirmar';
    }
  } catch (err) {
    toast('Erro de conexao', 'err');
    btn.disabled = false;
    btn.innerHTML = '✅ Confirmar';
  } finally {
    // b807 (V-22): "Salvando..." so enquanto o servidor nao respondeu. O texto so voltava no ERRO: quando dava certo
    // (ou "ja foi triada") a janela fechava com o botao escrito "Salvando..." e a triagem SEGUINTE, sem recarregar a
    // pagina, ja abria assim — nada sendo salvo, a tela esperando o clique e o estoquista esperando a tela.
    // (Ligar/desligar este botao continua com a bipagem, a cada abertura da janela.)
    btn.innerHTML = '✅ Confirmar';
  }
}

function montarPayloadTriagem() {
  const order = ultimaBusca.order || {};
  const shipment = ultimaBusca.shipment || {};
  const itemOrder = order.order_items?.[0];
  const buyer = order.buyer || {};
  const nf = ultimaBusca.nf || {};

  const buyerNome = buyer.first_name
    ? `${buyer.first_name} ${buyer.last_name || ''}`.trim()
    : null;

  // v4.77 - O ITEM QUE REALMENTE VOLTOU, nao o primeiro da nota.
  //
  // Ate aqui eu gravava SEMPRE `nf.itens[0].sku` e a quantidade SOMADA de
  // todos os itens. Numa nota com varios produtos isso descreve o pedido,
  // nao a devolucao.
  //
  // Caso real que revelou (GOOD, NF 076466, cliente Antonio): dois SKUs na
  // mesma nota — KJDDE-693-8 e KJDDE-693-6, 2 unidades cada. Ficava gravado
  // "KJDDE-693-8, qtd 4", seja qual for o item que o Lucas triou.
  //
  // Isso contamina QUALQUER consumidor do dado: o card de estornadas nao
  // consegue casar por item, e qualquer conta de devolucao por produto sai
  // errada.
  //
  // O CONSERTO NAO E ADIVINHAR: o estoquista JA BIPA cada item, e
  // `bipagemEstado.itensEsperados[].bipados` guarda o que ele conferiu de
  // cada um. Uso isso.
  // 13/12 (Norte do Codex · passo 06): a bipagem so vale pro pacote em que foi feita. Ela so era zerada ao abrir o ✅
  // de OUTRO pacote — quem aprovava um pacote e ia direto no ⚠️ Problema do seguinte gravava a lista (e o SKU) do
  // anterior. A divisao boas/defeito le esta lista: com a de outro pacote, mandaria pro estoque peca que nem voltou.
  const daBusca = !!bipagemEstado && bipagemEstado.busca === ultimaBusca;
  const esperados = daBusca && Array.isArray(bipagemEstado.itensEsperados) ? bipagemEstado.itensEsperados : [];
  const bipadosDeVerdade = esperados.filter((i) => (Number(i.bipados) || 0) > 0);

  // um item bipado: e ele, com a quantidade que ele contou
  // varios: o primeiro bipado manda no rotulo, e a qtd soma so os bipados
  // nenhum (bipagem pulada/forcada): cai no comportamento antigo, que e o
  //   que da pra afirmar sem o dado
  const itemBipado = bipadosDeVerdade.length > 0 ? bipadosDeVerdade[0] : null;
  const itemBling = itemBipado
    || ((Array.isArray(nf.itens) && nf.itens.length > 0) ? nf.itens[0] : null);

  const tituloProduto = itemBling?.titulo || itemOrder?.item?.title || null;
  const skuProduto = itemBling?.sku || itemOrder?.item?.seller_sku || null;

  const qtdTotal = bipadosDeVerdade.length > 0
    ? bipadosDeVerdade.reduce((s, i) => s + (Number(i.bipados) || 0), 0)
    : ((Array.isArray(nf.itens) && nf.itens.length > 0)
      ? nf.itens.reduce((s, i) => s + (Number(i.quantidade) || 0), 0)
      : (itemOrder?.quantity || null));

  // quando a nota tem varios itens e nem todos voltaram, registro a lista
  // completa do que foi bipado — pro admin ver sem depender do rotulo
  // b721 (P1-08, auditoria do Codex) - cada item leva o SEU preco unitario (valor_unit, da NF ou do order_item): e por
  // ele que o relatorio financeiro agrega, em vez de multiplicar a quantidade total pelo preco de um produto so
  const itensDevolvidos = bipadosDeVerdade.length > 0
    ? bipadosDeVerdade.map((i) => ({ sku: i.sku || null, titulo: i.titulo || null, qtd: Number(i.bipados) || 0, valor_unit: Number.isFinite(Number(i.valor)) && i.valor !== null ? Number(i.valor) : null }))
    : null;

  // b462 (achado do Codex, 01/10): a busca SABE o marketplace (shopee, tiktok,
  // magalu, ml) mas o payload nao mandava — a AMB gravava marketplace: null
  // sempre, e a GOOD nem tinha o campo no insert. O card nascia sem origem
  // mesmo com a busca certa. Deduzo do `metodo` so quando ele nomeia um
  // marketplace (numero_nf / chave_danfe NAO sao marketplace — ficam null; e
  // order.id NAO prova ML: na busca por NF ele vem do numeroPedidoLoja do
  // Bling, que tambem e de Magalu/Amazon). Os metodos de ML sao os que o
  // servidor realmente devolve (server.js, metodoUsado).
  const mapaMetodo = { shopee_return: 'shopee', magalu_devolucao: 'magalu', tiktok_devolucao: 'tiktok',
    correios_reverso_ml: 'ml', shipment_id: 'ml', pack_id: 'ml', order_id: 'ml' };
  const marketplaceTriagem = ultimaBusca.marketplace
    || mapaMetodo[ultimaBusca.metodo]
    || null;

  return {
    marketplace: marketplaceTriagem,
    shipment_id: shipment.id,
    magalu_protocolo: (ultimaBusca && ultimaBusca.magalu && ultimaBusca.magalu.protocolo) || window._magaluProtocolo || null, // v3.28
    order_id: order.id,
    pack_id: order.pack_id,
    buyer_id: buyer.id,
    buyer_nome: buyerNome,
    buyer_nickname: buyer.nickname || null,
    produto_titulo: tituloProduto,
    produto_mlb: itemOrder?.item?.id,
    produto_sku: skuProduto,
    produto_qtd: qtdTotal,
    // v4.77 - a lista do que REALMENTE voltou, quando a bipagem registrou.
    // O `produto_sku` continua sendo o rotulo principal (a tela usa), mas
    // agora quem precisa de precisao tem onde olhar.
    itens_devolvidos: itensDevolvidos,
    // b721 (P1-08) - o preco e do item que VOLTOU (o 1o bipado, ou o 1o da NF), nao do 1o order_item do ML — numa nota
    // com varios produtos eles divergem, e o 1o do pedido pode nem ter voltado
    produto_valor_unit: (itemBling && Number.isFinite(Number(itemBling.valor)) && itemBling.valor !== null) ? Number(itemBling.valor) : (itemOrder?.unit_price ?? null),
    nf_numero: nf.numero,
    nf_serie: nf.serie,
    nf_chave: nf.chaveAcesso,
    nf_valor: nf.valor,
    nf_data_emissao: nf.dataEmissao,
    nf_id_bling: nf.idBling,
    nf_link_danfe: nf.linkDanfe || nf.linkConsulta,
  };
}

function mostrarSucesso(titulo, mensagem) {
  const el = document.getElementById('triagemSucesso');
  if (!el) return;
  el.innerHTML = `
    <div class="triagem-sucesso">
      <h3>${escapeHtml(titulo)}</h3>
      <p>${escapeHtml(mensagem)}</p>
    </div>
  `;
  // Remove os botoes de triagem
  const botoes = document.querySelector('.triagem-botoes');
  if (botoes) botoes.style.display = 'none';
}

// ================ FOTOS QUE FICARAM PENDENTES (b823) ================
// b823 (V-35, Codex 08/12): na AMB/Girassol o servidor grava a linha e DEPOIS liga as fotos. Quando essa segunda parte
// falha, a resposta vem com `pendentes: ['problema_fotos']` (e o `aviso`) — e a tela anunciava "+ 3 fotos" e limpava a
// selecao: as fotos (ja no Storage) ficavam soltas e ninguem sabia. Agora fica um aviso que NAO some com a limpeza da
// tela, com o botao que liga de novo as MESMAS fotos ao registro ja criado (POST /api/triagem/:id/fotos).
function fotosFicaramPendentes(d) {
  return !!(d && d.ok && Array.isArray(d.pendentes) && d.pendentes.indexOf('problema_fotos') !== -1 &&
    d.registro && d.registro.id != null);
}

// o aviso fica preso embaixo da tela: o fim da pagina ganha o espaco dele, pra os botoes da triagem seguinte nao
// ficarem escondidos atras
function espacoDoAvisoDeFotos() {
  const caixa = document.getElementById('fotosPendentes');
  const altura = caixa && caixa.children.length ? caixa.offsetHeight + 16 : 0;
  document.body.style.paddingBottom = altura ? altura + 'px' : '';
}

function avisarFotosPendentes(d, fotos) {
  const lista = (Array.isArray(fotos) ? fotos : []).filter(Boolean);
  if (!fotosFicaramPendentes(d) || !lista.length) return false;
  const id = String(d.registro.id);
  let caixa = document.getElementById('fotosPendentes');
  if (!caixa) {
    caixa = document.createElement('div');
    caixa.id = 'fotosPendentes';
    caixa.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:9000;display:flex;flex-direction:column;gap:6px;';
    document.body.appendChild(caixa);
  }
  const item = document.createElement('div');
  item.className = 'fotos-pendentes-item';
  item.setAttribute('data-registro', id);
  item.style.cssText = 'background:#fff4e5;border:2px solid #e8590c;border-radius:10px;padding:10px 12px;font-size:14px;line-height:1.35;color:#5c2b00;box-shadow:0 2px 8px rgba(0,0,0,.2);';
  const titulo = (d.registro.produto_titulo || d.registro.produto_sku || '').toString();
  item.innerHTML =
    '<div><b>⚠️ A devolução foi salva, mas as ' + lista.length + ' fotos NÃO ficaram ligadas a ela.</b></div>' +
    (titulo ? '<div style="margin-top:2px;opacity:.85;">' + escapeHtml(titulo) + '</div>' : '') +
    '<div class="fotos-pendentes-msg" style="margin-top:4px;"></div>' +
    '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">' +
      '<button type="button" class="fotos-pendentes-anexar" style="flex:1;min-width:150px;padding:10px;border:0;border-radius:8px;background:#e8590c;color:#fff;font-weight:700;font-size:15px;">📎 Anexar as fotos</button>' +
      '<button type="button" class="fotos-pendentes-fechar" style="padding:10px 14px;border:1px solid #e8590c;border-radius:8px;background:#fff;color:#5c2b00;">Fechar</button>' +
    '</div>';
  caixa.appendChild(item);
  const msg = item.querySelector('.fotos-pendentes-msg');
  const btn = item.querySelector('.fotos-pendentes-anexar');
  const tirar = () => { item.remove(); espacoDoAvisoDeFotos(); };
  item.querySelector('.fotos-pendentes-fechar').onclick = tirar;
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Anexando...';
    msg.textContent = '';
    try {
      const r = await fetch(`${window.APP_BASE || ''}/api/triagem/${encodeURIComponent(id)}/fotos`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fotos: lista }),
      });
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (r.ok && j && j.ok) {
        item.style.background = '#e9f7ef'; item.style.borderColor = '#2b8a3e'; item.style.color = '#1b4d2b';
        item.innerHTML = '<b>✅ Fotos anexadas à devolução.</b>';
        espacoDoAvisoDeFotos();
        setTimeout(tirar, 4000);
        return;
      }
      msg.textContent = 'Não anexou: ' + ((j && j.erro) || ('erro ' + r.status)) + '. Tente de novo.';
    } catch (e) {
      msg.textContent = 'Sem conexão com o servidor. Tente de novo.';
    }
    btn.disabled = false;
    btn.textContent = '📎 Anexar as fotos';
    espacoDoAvisoDeFotos();
  };
  espacoDoAvisoDeFotos();
  return true;
}

// ================ TRIAGEM - PROBLEMA ================
function abrirModalProblema() {
  esquecerTriagemPausada();
  // Reset estado
  window.fotosUploadadas = [];
  window._fluxoParcial = false; // v3.17.0 - garante fluxo problema (nao parcial)
  document.getElementById('problemaDescricao').value = '';
  if (document.getElementById('problemaLocal')) document.getElementById('problemaLocal').value = '';
  if (document.getElementById('problemaQtd')) document.getElementById('problemaQtd').value = '1';
  // v3.99 - reset do bloco de canibalizacao
  var box = document.getElementById('jaTenhoDefeito');
  if (box) { box.style.display = 'none'; document.getElementById('jaTenhoLista').innerHTML = ''; }
  var chk = document.getElementById('chkConsertei');
  if (chk) { chk.checked = false; }
  var bc = document.getElementById('boxConserto');
  if (bc) bc.style.display = 'none';
  if (document.getElementById('conPeca')) document.getElementById('conPeca').value = '';
  // 22/12 (auditoria A293) - o doador do pacote ANTERIOR nao fica no seletor: cada abertura comeca sem opcoes, e a
  // consulta de uma abertura anterior (que ainda pode chegar) deixa de valer - ver consultarDefeitosMesmoSku
  if (document.getElementById('conDoador')) document.getElementById('conDoador').innerHTML = '';
  window._defeitosConsulta = (window._defeitosConsulta || 0) + 1;
  window._defeitosMesmoSku = [];
  // b778 - "Sem fotos" (so admin): desmarcado a cada abertura; a caixa so aparece pra sessao de admin
  var semF = document.getElementById('chkSemFotos');
  if (semF) semF.checked = false;
  var boxSemF = document.getElementById('boxSemFotos');
  if (boxSemF) boxSemF.style.display = window.__ehAdmin ? 'block' : 'none';
  toggleSemFotos();

  document.getElementById('modalProblema').classList.add('show');
  consultarDefeitosMesmoSku();
  prepararDivisao();   // 13/12 (passo 06): voltou mais de uma peca? pergunta quantas estao BOAS
}

// b778 (pedido do dono 21/11) - o ADMIN pode reportar problema SEM as 6 fotos. So vale com a sessao de admin
// (window.__ehAdmin, vindo do /api/auth/me) e o servidor confere de novo: estoquista que mandar sem_fotos leva 403.
function semFotosMarcado() {
  var c = document.getElementById('chkSemFotos');
  return !!(window.__ehAdmin && c && c.checked);
}
function toggleSemFotos() {
  var b = document.getElementById('btnProblemaAcao');
  if (!b) return;
  if (!b.dataset.rotuloCamera) b.dataset.rotuloCamera = b.textContent.trim();
  b.textContent = semFotosMarcado() ? '📤 Enviar sem fotos' : b.dataset.rotuloCamera;
}
// o botao do modal: com "Sem fotos" marcado (admin) envia direto; senao abre a camera, como sempre
async function acaoProblema() {
  const consertando = !!(document.getElementById('chkConsertei') || {}).checked;   // "consegui consertar" segue o fluxo proprio (/consertado), sem a divisao
  if (!consertando && !(await divisaoRespondida())) return;   // 22/12 (A305): a pergunta "da pra separar as boas?" ainda nao voltou
  const esc = consertando ? null : divisaoEscolhida();   // 13/12 (passo 06): confere as boas ANTES das fotos
  if (esc && esc.erro) { toast(esc.erro, 'err'); return; }
  if (semFotosMarcado()) return enviarProblema();   // vai com as fotos que ja tiver subido (0 a 5), sem exigir 6
  return abrirCamera();
}

// 22/12/2026 (auditoria do Codex A305: "A disponibilidade da divisao chega depois do envio"). Com mais de uma peca bipada,
// o modal pergunta ao servidor se da pra separar as boas — e ate a resposta chegar a divisao fica INATIVA. Quem enviava
// nesse intervalo gravava o Problema comum com as 3 pecas e 1 de defeito: as 2 boas ficavam sem condicao nenhuma.
// Agora o envio ESPERA a resposta (ate 8 s, avisando). Chegou e da pra separar → para e mostra a pergunta das boas.
// Nao chegou, ou a consulta falhou → nao decide sozinho: pergunta se vai TUDO como problema (o fluxo de sempre, escolhido)
// ou tenta de novo. Sem a coluna no banco (a resposta "nao disponivel") segue o Problema de sempre, como ja era.
//   → true = pode seguir com o envio · false = parou (o estoquista responde a pergunta das boas, ou vai tentar de novo)
var DIVISAO_ESPERA_MS = 8000;   // (var: o teste do navegador encurta a espera)
async function divisaoRespondida() {
  const est = window._divisao;
  if (!est || !est.consulta || est.consulta === 'respondida') return true;
  if (est.semDividir) return true;   // ja escolheu, nesta abertura, mandar tudo como problema
  if (est.consulta === 'pendente') {
    toast('Conferindo se dá pra separar as peças boas…', 'warn');
    await new Promise((r) => { est.pronta.then(r, r); setTimeout(r, DIVISAO_ESPERA_MS); });   // o que vier primeiro: a resposta ou o prazo
    if (window._divisao !== est) return false;   // o modal foi aberto de novo enquanto esperava: este clique nao vale mais
    const modal = document.getElementById('modalProblema');
    if (modal && !modal.classList.contains('show')) return false;   // cancelou o modal enquanto esperava: o clique nao vale mais (nao abre camera nem envia)
    if (est.consulta === 'respondida') {
      if (!est.ativa) return true;   // o servidor disse que a divisao nao esta ligada: o Problema de sempre
      // a pergunta das boas apareceu DEPOIS do clique: ele ainda nao a viu — para aqui, sem enviar
      toast('Dá pra separar: diga quantas voltaram BOAS (0 se nenhuma) e envie de novo.', 'warn');
      return false;
    }
  }
  // nao respondeu a tempo, ou falhou: a escolha e do estoquista, nao do acaso
  if (confirm('Não consegui conferir agora se dá pra separar as peças BOAS deste pacote.\n\nOK = enviar TUDO como problema (sem separar as boas)\nCancelar = tentar de novo')) {
    est.semDividir = true;
    // "TUDO como problema" = o total bipado: a quantidade com defeito acompanha (senao iria 3 voltaram e 1 de defeito)
    let totalBipado = 0;
    try { totalBipado = (montarPayloadTriagem().itens_devolvidos || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0); } catch (e) { totalBipado = 0; }
    const qtdEl = document.getElementById('problemaQtd');
    if (qtdEl && totalBipado > 0) qtdEl.value = String(totalBipado);
    return true;
  }
  prepararDivisao();   // tenta de novo (nova consulta, a mesma tela)
  return false;
}

// ================ 13/12 (Norte do Codex · passo 06) - AS PECAS BOAS NA MESMA TRIAGEM ================
// Voltam 3, 1 com defeito: o estoquista fazia "⚠️ Problema" com "Qtd c/ defeito = 1" e as 2 boas ficavam sem registro
// (pra NF sair certa eram 2 triagens, repetindo a busca). O dono (13/12): "O q daria é pra ficar na mm tela e perguntar
// pro estoquista isso. E aproveitar a pesquisa ja feita."
// Com a bipagem dizendo o que voltou (itens_devolvidos), o modal pergunta POR PRODUTO quantas estao BOAS — nada vem
// marcado: a peca so vai pro estoque de venda quando ele diz. Com 0 boas e o Problema de sempre, sem mudar nada; com
// boas, UMA chamada (/api/triagem/dividida) grava o "problema" (o defeito, com fotos e local) e o "aprovado" (as boas),
// ligados. O "Qtd c/ defeito" vira a conta (voltaram − boas). A chave do grupo nasce ao abrir o modal e vai igual no
// reenvio (a resposta perdida nao grava de novo). Sem a coluna no banco (o SQL nao rodou), avisa e fica o Problema de sempre.
window._divisao = { chave: null, ativa: false, itens: [] };
function novaChaveDoGrupo() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return 'g' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}
async function prepararDivisao() {
  const box = document.getElementById('problemaDivisao');
  const qtd = document.getElementById('problemaQtd');
  // (A305) `consulta`: null = nao ha o que perguntar (uma peca, ou sem bipagem) · 'pendente' · 'respondida' · 'falhou'
  const estado = { chave: novaChaveDoGrupo(), ativa: false, itens: [], consulta: null, pronta: null, semDividir: false };
  window._divisao = estado;
  if (qtd) { qtd.readOnly = false; qtd.style.background = '#fff'; }
  if (!box) return;
  box.style.display = 'none'; box.innerHTML = '';
  let itens = null;
  try { itens = montarPayloadTriagem().itens_devolvidos; } catch (e) { itens = null; }
  const total = (itens || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0);
  if (!itens) {
    // sem a bipagem deste pacote nao da pra saber o que voltou (a NF nao e o que voltou — docs/ITENS-DEVOLVIDOS.md):
    // fica o Problema de sempre; se a venda tem mais de uma peca, diz como separar
    const nf = (ultimaBusca && ultimaBusca.nf) || {}, ord = (ultimaBusca && ultimaBusca.order) || {};
    const naVenda = Array.isArray(nf.itens) && nf.itens.length
      ? nf.itens.reduce((s, i) => s + (Number(i.quantidade) || 0), 0)
      : (Array.isArray(ord.order_items) ? ord.order_items.reduce((s, i) => s + (Number(i.quantity) || 0), 0) : 0);
    if (naVenda >= 2) {
      box.innerHTML = '<div style="font-size:12px;color:#33691e;">✂️ Voltou peça BOA junto? Bipe as peças em ✅ INCLUIR ESTOQUE antes e volte aqui: dá pra separar.</div>';
      box.style.display = 'block';
    }
    return;
  }
  if (total < 2) return;   // uma peca so: o Problema de sempre
  let disp = null;
  estado.consulta = 'pendente';
  let avisarPronta = null;
  estado.pronta = new Promise((r) => { avisarPronta = r; });
  try {
    const r = await fetch((window.APP_BASE || '') + '/api/triagem/dividida/disponivel', { credentials: 'same-origin' });
    disp = await r.json();
  } catch (e) { disp = null; }
  // (A305) "nao sei" != "nao da": so a resposta do servidor (ok, com o sim ou o nao) encerra a pergunta; rede caida,
  // resposta quebrada ou o "nao deu pra conferir agora" deixam a consulta como FALHOU — o envio pergunta antes de seguir
  const respondeu = !!(disp && disp.ok === true && (disp.disponivel === true || /coluna/i.test(String(disp.motivo || ''))));
  estado.consulta = respondeu ? 'respondida' : 'falhou';
  if (window._divisao !== estado) { avisarPronta(); return; }   // o modal ja foi aberto de novo (outra triagem): esta resposta nao vale
  if (!respondeu) {
    box.innerHTML = '<div style="font-size:12px;color:#5d4037;background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:6px 8px;">'
      + '⚠️ Não consegui conferir se dá pra separar as peças boas. Ao enviar, você escolhe: tentar de novo ou mandar tudo como problema.</div>';
    box.style.display = 'block';
    avisarPronta();
    return;
  }
  if (!disp || !disp.disponivel) {
    box.innerHTML = '<div style="font-size:12px;color:#5d4037;background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:6px 8px;">'
      + 'ℹ️ Separar as peças boas ainda não está disponível — este registro vai inteiro como problema.</div>';
    box.style.display = 'block';
    avisarPronta();
    return;
  }
  estado.ativa = true;
  estado.itens = itens.map((x) => ({ sku: x.sku || null, titulo: x.titulo || null, qtd: Number(x.qtd) || 0, valor_unit: x.valor_unit === undefined ? null : x.valor_unit }));
  let h = '<div style="border:1px solid #c5e1a5;background:#f1f8e9;border-radius:8px;padding:6px 8px;">'
    // 31/12 (o dono: "Lâmpadas em especial, quando tem devoluções com luminárias, o funcionário tá lançando ela como problema …
    // perguntar e exigir o funcionário dizer se ela está boa ou não"): o campo vinha com 0 pronto — quem nao respondia mandava a
    // peca BOA pro deposito de defeito junto com a quebrada. Agora NADA vem respondido: cada produto tem que ser respondido (0 vale,
    // mas tem que ser dito), e o envio para enquanto faltar um. Os dois botoes sao o atalho do celular.
    + '<div style="font-size:12px;font-weight:700;color:#33691e;">✂️ Responda de <u>cada produto</u>: quantas voltaram BOAS? A boa vai pro estoque, sem fotos.</div>';
  estado.itens.forEach((it, i) => {
    h += '<div style="border-top:1px solid #dcedc8;margin-top:4px;padding-top:4px;font-size:12px;">'
      + '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><b>' + escapeHtml(it.sku || '(sem SKU)') + '</b>'
      + (it.titulo ? ' · ' + escapeHtml(it.titulo) : '') + '</div>'
      + '<div style="display:flex;align-items:center;gap:6px;">'
      + '<span style="flex:1;">Das <b>' + it.qtd + '</b> que voltaram, quantas estão <b>BOAS</b>?</span>'
      + '<input type="number" id="divBoas' + i + '" class="div-boas" value="" placeholder="?" min="0" max="' + it.qtd + '" inputmode="numeric" oninput="atualizarDivisao()"'
      + ' style="width:56px;box-sizing:border-box;padding:4px 6px;border:2px solid #e65100;border-radius:6px;font-size:16px;text-align:center;">'
      + '</div>'
      + '<div style="display:flex;gap:6px;margin-top:3px;">'
      + '<button type="button" class="div-atalho" data-i="' + i + '" data-todas="0" onclick="responderDivisao(this)" style="flex:1;padding:5px 4px;border:1px solid #ef9a9a;background:#ffebee;color:#b71c1c;border-radius:6px;font-size:12px;font-weight:700;">⚠️ ' + (it.qtd === 1 ? 'Com defeito' : 'Nenhuma boa') + '</button>'
      + '<button type="button" class="div-atalho" data-i="' + i + '" data-todas="1" onclick="responderDivisao(this)" style="flex:1;padding:5px 4px;border:1px solid #a5d6a7;background:#e8f5e9;color:#1b5e20;border-radius:6px;font-size:12px;font-weight:700;">✅ ' + (it.qtd === 1 ? 'Está boa' : 'Todas boas') + '</button>'
      + '</div></div>';
  });
  h += '<div id="divResumo" style="font-size:12px;color:#33691e;margin-top:4px;"></div></div>';
  box.innerHTML = h;
  box.style.display = 'block';
  if (qtd) { qtd.readOnly = true; qtd.style.background = '#f5f5f5'; }
  atualizarDivisao();
  avisarPronta();
}
// o que o estoquista escolheu: null (sem divisao) | { erro } | { boas, defeito, itens: [{..., boas}] }
function divisaoEscolhida() {
  const est = window._divisao;
  if (!est || !est.ativa) return null;
  const itens = [];
  let boas = 0, defeito = 0;
  for (let i = 0; i < est.itens.length; i++) {
    const it = est.itens[i];
    const el = document.getElementById('divBoas' + i);
    const txt = el ? String(el.value).trim() : '';
    // 31/12: sem resposta NAO e zero — o envio para e diz de qual produto falta dizer
    if (txt === '') return { falta: true, erro: 'Falta responder: ' + (it.sku || 'item ' + (i + 1)) + ' — quantas voltaram BOAS? (0 se nenhuma)' };
    const b = Number(txt);
    if (!Number.isInteger(b) || b < 0 || b > it.qtd) return { erro: (it.sku || 'item ' + (i + 1)) + ': as boas tem que ser de 0 a ' + it.qtd };
    itens.push(Object.assign({}, it, { boas: b }));
    boas += b; defeito += it.qtd - b;
  }
  if (defeito === 0) return { erro: 'Se todas estão boas, não é problema: use ✅ INCLUIR ESTOQUE' };
  return { boas, defeito, itens };
}
// 31/12: os botoes de atalho de cada produto (nenhuma boa / todas boas) — escrevem a resposta no campo dele
// (o botao so diz QUAL produto e se sao todas ou nenhuma: a quantidade vem do estado, nunca de texto dentro do onclick)
function responderDivisao(botao) {
  const i = Number(botao && botao.dataset ? botao.dataset.i : NaN);
  const est = window._divisao, it = est && est.itens ? est.itens[i] : null;
  const el = document.getElementById('divBoas' + i);
  if (!it || !el) return;
  const n = botao.dataset.todas === '1' ? it.qtd : 0;
  el.value = String(n);
  atualizarDivisao();
}
function atualizarDivisao() {
  const esc = divisaoEscolhida();
  const resumo = document.getElementById('divResumo');
  const qtd = document.getElementById('problemaQtd');
  if (!esc) return;
  // 31/12: o campo respondido perde a borda de "falta". Sem todas as respostas, o "Qtd c/ defeito" fica no total que voltou
  // (como era com o 0 pronto): o "Consegui consertar" nao passa pela divisao e le esse numero
  const est = window._divisao;
  ((est && est.itens) || []).forEach((it, i) => {
    const el = document.getElementById('divBoas' + i);
    if (el) el.style.border = String(el.value).trim() === '' ? '2px solid #e65100' : '1px solid #aed581';
  });
  if (esc.falta && qtd) qtd.value = String(((est && est.itens) || []).reduce((t, it) => t + (Number(it.qtd) || 0), 0));
  if (esc.erro) { if (resumo) { resumo.style.color = '#c62828'; resumo.textContent = '⚠️ ' + esc.erro; } return; }
  if (qtd) qtd.value = String(esc.defeito);
  if (resumo) {
    resumo.style.color = '#33691e';
    resumo.textContent = esc.boas
      ? '→ ' + esc.boas + ' boa(s) pro estoque · ' + esc.defeito + ' com defeito'
      : '→ todas com defeito (' + esc.defeito + ')';
  }
}

// v3.99 - mostra ao estoquista o que ja existe em defeito deste SKU, com
// localizacao e as pecas que ja foram retiradas de cada unidade.
async function consultarDefeitosMesmoSku() {
  var sku = null;
  try {
    var p = (typeof montarPayloadTriagem === 'function') ? montarPayloadTriagem() : null;
    sku = p && p.produto_sku ? p.produto_sku : null;
  } catch (e) { sku = null; }
  if (!sku) return;
  // 22/12 (auditoria do Codex de 12/2026, A293) - A RESPOSTA ATRASADA NAO TROCA O DOADOR DO PACOTE ATUAL. Abrir o
  // Problema no pacote A e logo depois no B: se a consulta de A chegasse por ultimo, ela reescrevia as opcoes de
  // doador do B - e o "Consertei" mandava um doador de OUTRO produto. A resposta so vale se ainda e a consulta
  // desta abertura, com o modal aberto e o MESMO SKU selecionado; a vencida nao mexe em nada.
  var minha = window._defeitosConsulta;
  var aindaVale = function () {
    if (window._defeitosConsulta !== minha) return false;
    var m = document.getElementById('modalProblema');
    if (!m || !m.classList.contains('show')) return false;
    try {
      var pa = (typeof montarPayloadTriagem === 'function') ? montarPayloadTriagem() : null;
      return !!(pa && pa.produto_sku === sku);
    } catch (e) { return false; }
  };
  try {
    var r = await fetch((window.APP_BASE || '') + '/api/defeitos/por-sku?sku=' + encodeURIComponent(sku), { credentials: 'same-origin' });
    var d = await r.json();
    if (!aindaVale()) return;
    if (!d.ok || !d.itens || d.itens.length === 0) return;
    window._defeitosMesmoSku = d.itens;
    var esc = function (t) {
      return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    };
    var h = '';
    var opts = '';
    for (var i = 0; i < d.itens.length; i++) {
      var it = d.itens[i];
      h += '<div style="background:#fff;border-radius:8px;padding:8px 10px;margin-bottom:5px;font-size:12px;">'
        + '<b>📍 ' + esc(it.local || '(sem local)') + '</b> · ×' + (it.qtd || 1)
        + ' <span style="background:' + (it.origem === 'estoque' ? '#455a64' : '#c62828') + ';color:#fff;padding:1px 6px;border-radius:8px;font-size:10px;">' + (it.origem === 'estoque' ? 'ESTOQUE' : 'DEVOLUÇÃO') + '</span>'
        + '<br><span style="color:#c62828;">🔧 ' + esc(it.defeito || '-') + '</span>';
      if (it.pecas_retiradas && it.pecas_retiradas.length) {
        h += '<br><span style="color:#e65100;font-size:11px;">⚠️ já saiu daqui: '
          + it.pecas_retiradas.map(function (p) { return esc(p.peca); }).join(', ') + '</span>';
      }
      h += '</div>';
      opts += '<option value="' + it.id + '">' + esc(it.local || 's/ local') + ' — ' + esc((it.defeito || '').slice(0, 40)) + '</option>';
    }
    document.getElementById('jaTenhoLista').innerHTML = h;
    document.getElementById('conDoador').innerHTML = opts;
    document.getElementById('jaTenhoDefeito').style.display = '';
  } catch (e) { /* opcional: se falhar, o fluxo normal segue */ }
}

function toggleConserto() {
  var on = document.getElementById('chkConsertei').checked;
  document.getElementById('boxConserto').style.display = on ? '' : 'none';
}

// o EAN da etiqueta e o do SKU da peca etiquetada (nunca o do 1o item da NF); sem item com esse SKU, sem EAN
function eanDoSku(sku) {
  const itens = (ultimaBusca && ultimaBusca.nf && Array.isArray(ultimaBusca.nf.itens)) ? ultimaBusca.nf.itens : [];
  if (!itens.length) return null;
  if (!sku) return itens[0].ean || null;   // sem SKU escolhido: o de sempre
  const k = String(sku).trim().toUpperCase();
  const it = itens.find((x) => String(x.sku || x.codigo || '').trim().toUpperCase() === k);
  return it && it.ean ? it.ean : null;
}

// Codex (PR #694): A IDENTIDADE DESTE CONSERTO — a mesma no reenvio (a retirada do doador nao e anotada duas vezes),
// outra no proximo conserto. Ela e DO PACOTE em que nasceu (envio/NF/pedido + o item): quem desiste de um conserto que
// falhou e vai consertar OUTRO pacote recebe uma identidade nova — com a antiga, a retirada do 2o seria tomada por
// repeticao do 1o e nao seria anotada. Zerada quando o conserto e gravado (o proximo, mesmo do mesmo pacote, e outro).
function operacaoDoConserto(pc) {
  var de = [pc && pc.shipment_id, pc && pc.nf_chave, pc && pc.order_id, pc && pc.nf_numero, pc && pc.magalu_protocolo, pc && pc.produto_sku]
    .map(function (v) { return v == null ? '' : String(v); }).join('|');
  var o = window._operacaoConserto;
  if (!o || o.de !== de) o = window._operacaoConserto = { de: de, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
  return o.id;
}

async function enviarProblema() {
  const geracao = _buscaSeq;   // 26/12: a devolucao que esta na tela agora (ver recadoNaRecusa)
  const fotos = window.fotosUploadadas || [];
  const fotosOk = fotos.filter(f => !f.uploading && f.url).map(f => f.url);
  const semFotos = semFotosMarcado();   // b778: so admin
  if (!semFotos && fotosOk.length < 6) {
    toast(`Minimo 6 fotos obrigatorias (atual: ${fotosOk.length})`, 'err');
    return;
  }

  const descricao = document.getElementById('problemaDescricao').value.trim();

  // v4.09 - LOCALIZACAO OBRIGATORIA: sem ela o defeito nao entra na consulta
  // de localizacao (o filtro exige o campo preenchido) e a peca some do mapa.
  // Excecao: se o estoquista CONSERTOU, o produto vai pro estoque, nao pro
  // defeito - ai nao faz sentido pedir onde guardar.
  const chkConsertou = document.getElementById('chkConsertei');
  const consertou = !!(chkConsertou && chkConsertou.checked);
  const localInput = document.getElementById('problemaLocal');
  const localTxt = (localInput ? localInput.value : '').trim();
  if (!consertou && !localTxt) {
    toast('Informe ONDE VAI GUARDAR o produto com defeito', 'err');
    if (localInput) {
      localInput.style.borderColor = '#c62828';
      localInput.style.background = '#fff5f5';
      localInput.focus();
      localInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    return;
  }
  if (localInput) { localInput.style.borderColor = '#ccc'; localInput.style.background = '#fff'; }

  // Loading no botao captura (caso voltar) e toast geral
  toast('Enviando problema...', '');

  try {
    const localizacao = (document.getElementById('problemaLocal') ? document.getElementById('problemaLocal').value : '').trim();
    let defeitoQtd = Math.max(1, parseInt(document.getElementById('problemaQtd') ? document.getElementById('problemaQtd').value : '1', 10) || 1);
    const payload = montarPayloadTriagem();
    payload.descricao = descricao;
    payload.fotos = fotosOk;
    if (semFotos) payload.sem_fotos = true;
    payload.localizacao = localizacao || null;
    payload.defeito_qtd = defeitoQtd;
    if (window._forcarTriagem) payload.forcar = true;

    // v3.99 - se o estoquista consertou, o item NAO vira defeito: vai pra fila
    // de aprovadas (o Diego emite a NF incluindo em estoque) e a peca usada
    // fica registrada no item que doou.
    var chkC = document.getElementById('chkConsertei');
    if (chkC && chkC.checked) {
      var pc = montarPayloadTriagem();
      pc.descricao = descricao;
      pc.fotos = fotosOk;
      pc.peca = (document.getElementById('conPeca') || {}).value || '';
      pc.doador_id = (document.getElementById('conDoador') || {}).value || null;
      pc.operacao_id = operacaoDoConserto(pc);
      if (window._forcarTriagem) pc.forcar = true;
      var rc = await fetch((window.APP_BASE || '') + '/api/triagem/consertado', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pc),
      });
      var dc = await rc.json();
      if (!dc.ok) {
        if (rc.status === 422 && dc.sem_origem) {
          // b462 (Codex): o "Consertei" tambem passa pela trava de origem. A
          // instrucao e longa — alert (como no aprovar) e foco de volta no leitor.
          fecharModal('modalProblema');
          alert('⚠️ NAO DA PRA APROVAR\n\n' + dc.erro);
          if (typeof inputCodigo !== 'undefined' && inputCodigo) { inputCodigo.value = ''; inputCodigo.focus(); }
          return;
        }
        if (recadoNaRecusa(dc, geracao, enviarProblema)) return;   // 26/12: idem
        toast(dc.erro || 'falhou', 'err');
        return;
      }
      if (semFotos) fecharModal('modalProblema');   // b778: sem camera, o modal ainda esta aberto
      window._operacaoConserto = null;   // conserto gravado: o proximo e outra operacao
      toast('🔧 Consertado! Vai pro estoque.', 'ok');
      if (dc.aviso) toast('⚠️ ' + dc.aviso, 'warn');   // b823: salvo, mas com pendencia — avisa (como o aprovar)
      avisarFotosPendentes(dc, pc.fotos);   // b823
      window.fotosUploadadas = [];
      mostrarSucesso('🔧 Produto consertado!', 'Foi pra fila de aprovadas — o Diego emite a NF e inclui no estoque.');
      limparTelaDepoisDeGravar(2600);
      return;
    }

    // 13/12 (passo 06): com peca BOA, grava o par (problema + aprovado) numa chamada so; com 0 boas, o de sempre
    if (!(await divisaoRespondida())) return;   // 22/12 (A305): nao envia o Problema comum com a pergunta das boas ainda no ar
    // a espera pode ter ajustado a quantidade ("TUDO como problema"): o payload montado antes dela fica velho
    defeitoQtd = Math.max(1, parseInt(document.getElementById('problemaQtd') ? document.getElementById('problemaQtd').value : '1', 10) || 1);
    payload.defeito_qtd = defeitoQtd;
    const esc = divisaoEscolhida();
    if (esc && esc.erro) { toast(esc.erro, 'err'); return; }
    const dividida = !!(esc && esc.boas > 0);
    if (dividida) {
      payload.itens_devolvidos = esc.itens;
      payload.grupo_triagem = window._divisao.chave;   // a mesma no reenvio: a resposta perdida nao grava de novo
      payload.defeito_qtd = esc.defeito;
    }
    const r = await fetch((window.APP_BASE || '') + (dividida ? '/api/triagem/dividida' : '/api/triagem/problema'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (d.ok) {
      if (semFotos) fecharModal('modalProblema');   // b778: sem camera, o modal ainda esta aberto
      toast(dividida ? 'Problema enviado — e ' + esc.boas + ' boa(s) foram pro estoque!' : 'Problema enviado!', 'ok');
      if (d.aviso) toast('⚠️ ' + d.aviso, 'warn');   // b823: salvo, mas com pendencia — avisa (como o aprovar)
      avisarFotosPendentes(d, payload.fotos);   // b823
      window.fotosUploadadas = [];
      // 17/12 (Codex A302; o dono: "Uma ficha por produto"): dividida com 2 produtos com defeito = 2 fichas = 2 etiquetas,
      // cada uma com o SKU e a quantidade DELA (antes era uma so, do 1o SKU, com o total). Uma abre depois da outra.
      var defeitos = dividida ? esc.itens.filter(function (x) { return x.qtd - x.boas > 0; }) : [null];
      var etqs = defeitos.map(function (it, i) {
        return {
          nf: payload.nf_numero || null,
          sku: (it && it.sku) || payload.produto_sku || null,
          ean: eanDoSku((it && it.sku) || payload.produto_sku),
          produto: (it && it.titulo) || payload.produto_titulo || null,
          defeito: descricao || '(sem descricao)',
          qtd: it ? (it.qtd - it.boas) : defeitoQtd,
          local: localizacao || null,
          ficha: defeitos.length > 1 ? ((i + 1) + ' de ' + defeitos.length) : null
        };
      });
      var fecharELimpar = function () {
        divResultado.classList.remove('show');
        inputCodigo.value = '';
        inputCodigo.focus();
      };
      if (typeof abrirPopupEtiquetaDefeito === 'function') {
        var abrirDaVez = function (i) {
          abrirPopupEtiquetaDefeito(etqs[i], i + 1 < etqs.length ? function () { abrirDaVez(i + 1); } : fecharELimpar);
        };
        abrirDaVez(0);
      } else {
        mostrarSucesso('\u26a0\ufe0f Problema reportado!', 'Email enviado pra Diego. Aguarde retorno.');
        limparTelaDepoisDeGravar(2500);
      }
    } else if (recadoNaRecusa(d, geracao, enviarProblema)) {   // 26/12: idem
    } else if (r.status === 409 && d.erro === 'duplicata') {
      toast('Esta devolucao ja foi triada antes!', 'err');
      if (ultimaBusca?.shipment?.id) verificarTriagemExistente(ultimaBusca.shipment.id);
    } else if (dividida && d.sem_coluna) {
      // 13/12: o banco ainda nao tem a coluna do grupo — nada foi gravado. Volta pro Problema de sempre (as fotos ficam)
      window._divisao.ativa = false;
      var boxD = document.getElementById('problemaDivisao');
      if (boxD) boxD.innerHTML = '<div style="font-size:12px;color:#5d4037;background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:6px 8px;">'
        + 'ℹ️ Separar as peças boas ainda não está disponível — nada foi gravado. Envie de novo: vai inteiro como problema.</div>';
      var qtdD = document.getElementById('problemaQtd');
      if (qtdD) { qtdD.readOnly = false; qtdD.style.background = '#fff'; }
      toast('Separar as boas ainda não está ligado — nada foi gravado. Envie de novo como problema.', 'err');
    } else {
      toast('Erro: ' + (d.erro || 'falha'), 'err');
    }
  } catch (err) {
    toast('Erro de conexao', 'err');
  }
}

// ============================================================
// v3.18.0 - FLUXO PRODUTO DIVERGENTE (envio errado do estoque)
// ============================================================
// Cliente comprou A, estoque enviou B, cliente devolveu B.
// Estoquista bipa o EAN de B -> sistema busca no Bling -> registra com SKU correto.

// Estado global do fluxo divergente
let divergenteEstado = {
  produtoEsperado: null,  // {sku, titulo} - o que estava na NF
  produtoCorreto: null,   // {sku, titulo, idBling} - o que voltou de fato
  qtd: 1,
  fotos: [],
};

function abrirModalDivergente() {
  esquecerTriagemPausada();
  if (!ultimaBusca) return;

  // Reset estado
  divergenteEstado = {
    produtoEsperado: null,
    produtoCorreto: null,
    qtd: 1,
    fotos: [],
  };
  window._fluxoDivergente = false;
  window.fotosUploadadas = [];

  // Codex A319 (23/12/2026 — "A divergencia de uma nota com varios produtos aponta sempre para a primeira linha
  // esperada"): a nota vende A e B, o cliente recebeu C no lugar de B. O "esperado" era SEMPRE o 1o item da nota (A): a
  // descricao dizia "NF tinha SKU A" e o preco gravado era o de A, que o relatorio atribuia a C.
  // Agora, com MAIS DE UM produto na nota, o estoquista ESCOLHE qual veio trocado (ou diz que nao sabe) — nada e
  // marcado sozinho. O preco gravado e o da linha escolhida (a base de valor da venda); sem escolha confiavel, o valor
  // fica DESCONHECIDO (nulo), nunca o do primeiro item. Nota de um produto so: como sempre.
  const nf = ultimaBusca.nf || {};
  const linhasDaNota = (Array.isArray(nf.itens) ? nf.itens : []).filter((i) => i && typeof i === 'object');
  const itemML = ultimaBusca.order?.order_items?.[0];
  divergenteEstado.linhasDaNota = linhasDaNota;

  if (linhasDaNota.length > 1) {
    divergenteEstado.produtoEsperado = null;   // tem que escolher
    document.getElementById('divergenteEsperadoInfo').innerHTML =
      '<div style="font-size:12px; font-weight:700; color:#e65100; margin-bottom:4px;">A nota tem ' + linhasDaNota.length + ' produtos. Qual deles veio trocado?</div>'
      + linhasDaNota.map((it, i) => `
        <label style="display:flex; gap:6px; align-items:flex-start; padding:4px 0; font-size:12px; cursor:pointer;">
          <input type="radio" name="divergenteLinha" value="${i}" onchange="escolherEsperadoDivergente(${i})" style="margin-top:2px;">
          <span><strong>${escapeHtml(it.sku || '?')}</strong> · ${escapeHtml(it.titulo || '?')}${it.quantidade ? ' (' + escapeHtml(String(it.quantidade)) + ' un)' : ''}</span>
        </label>`).join('')
      + `<label style="display:flex; gap:6px; align-items:flex-start; padding:4px 0; font-size:12px; cursor:pointer; color:#666;">
          <input type="radio" name="divergenteLinha" value="-1" onchange="escolherEsperadoDivergente(-1)" style="margin-top:2px;">
          <span>Não sei dizer qual</span>
        </label>`;
  } else {
    const itemBling = linhasDaNota.length === 1 ? linhasDaNota[0] : null;
    divergenteEstado.produtoEsperado = {
      sku: itemBling?.sku || itemML?.item?.seller_sku || '?',
      titulo: itemBling?.titulo || itemML?.item?.title || '?',
      ean: itemBling?.ean || '?',
    };

    // Mostra info do esperado no modal
    document.getElementById('divergenteEsperadoInfo').innerHTML = `
      <strong>${escapeHtml(divergenteEstado.produtoEsperado.titulo)}</strong><br>
      <span style="font-size:11px; color:#666;">
        SKU <strong>${escapeHtml(divergenteEstado.produtoEsperado.sku)}</strong>
        ${divergenteEstado.produtoEsperado.ean !== '?' ? ` · EAN <strong>${escapeHtml(divergenteEstado.produtoEsperado.ean)}</strong>` : ''}
      </span>
    `;
  }

  // Reseta campos
  document.getElementById('divergenteEAN').value = '';
  document.getElementById('divergenteResultado').style.display = 'none';
  document.getElementById('divergenteRecebidoInfo').innerHTML = '—';
  document.getElementById('divergenteQtd').value = '1';
  document.getElementById('divergenteObs').value = '';
  document.getElementById('btnContinuarDivergente').disabled = true;
  document.getElementById('btnContinuarDivergente').style.opacity = '0.5';
  document.getElementById('btnContinuarDivergente').style.cursor = 'not-allowed';

  document.getElementById('modalDivergente').classList.add('show');
  setTimeout(() => document.getElementById('divergenteEAN').focus(), 200);
}

// A319: nota com mais de um produto — o estoquista diz qual linha veio trocada (i) ou que nao sabe (-1).
// `valorDaVenda` e o preco unitario DAQUELA linha da nota; `linhaEscolhida` diz que a escolha foi feita aqui.
function escolherEsperadoDivergente(i) {
  const linhas = Array.isArray(divergenteEstado.linhasDaNota) ? divergenteEstado.linhasDaNota : [];
  const it = (Number.isInteger(i) && i >= 0) ? linhas[i] : null;
  divergenteEstado.produtoEsperado = it
    ? { sku: it.sku || '?', titulo: it.titulo || '?', ean: it.ean || '?', linhaEscolhida: true,
      valorDaVenda: (it.valor !== null && it.valor !== undefined && it.valor !== '' && Number.isFinite(Number(it.valor))) ? Number(it.valor) : null }
    : { sku: '?', titulo: 'não identificado na triagem', ean: '?', linhaEscolhida: true, valorDaVenda: null };
}

// Busca produto no Bling pelo EAN ou SKU bipado
async function buscarProdutoDivergente() {
  const codigo = document.getElementById('divergenteEAN').value.trim();
  if (!codigo) {
    toast('Bipa o EAN ou digite o SKU', 'err');
    return;
  }
  if (!divergenteEstado.produtoEsperado) {   // A319: nota com varios produtos — primeiro diz qual veio trocado
    toast('Marque primeiro qual produto da nota veio trocado (ou "Não sei dizer qual")', 'err');
    return;
  }

  // 21/12 (produto em mais de um volume — docs/PRODUTO-VOLUMES.md): a etiqueta da caixa 2 em diante e `SKU-parteN`. E o MESMO
  // produto do SKU (nunca um item a mais nem "nao cadastrado"): se o codigo inteiro nao existir no Bling, procura o SKU de antes do
  // `-parteN` e registra com ELE. A caixa de numero maior que os volumes do produto nao vale (GH1T-parte3 de um produto de 2).
  const mParte = /^(.+)-parte([2-9])$/i.exec(codigo);
  const skuEsperado = String(divergenteEstado.produtoEsperado.sku || '').trim().toUpperCase();

  // Verifica se nao bipou o MESMO produto da NF (seria erro - se for igual nao eh divergente)
  if (divergenteEstado.produtoEsperado.ean === codigo || divergenteEstado.produtoEsperado.sku === codigo) {
    if (!confirm('Esse codigo é o MESMO da NF original. Tem certeza que é divergente? Se sim, continua.')) {
      return;
    }
  }

  const btn = document.querySelector('#modalDivergente button[onclick="buscarProdutoDivergente()"]');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-mini"></span>Buscando...';
  }

  try {
    // Tenta buscar pelo codigo como SKU primeiro (mais rapido)
    // b666 r2: `?ean=1` diz ao servidor que o codigo bipado e um CODIGO DE BARRAS (resolve pelo indice de EANs;
    // sem o flag, a mesma rota trata o codigo como SKU — e o que a bipagem usa)
    let r = await fetch(`${window.APP_BASE || ''}/api/produto/ean-por-sku/${encodeURIComponent(codigo)}?ean=1`);
    let d = await r.json();
    let produto = d.encontrado ? d.produto : null;

    // 21/12 (volumes): o codigo inteiro nao e produto e tem cara de etiqueta de caixa — o produto e o SKU de antes do `-parteN`
    // (Codex #688) so depois de o Bling dizer, de forma CONCLUSIVA, que o codigo inteiro nao existe (ok:true, encontrado:false) — a
    // busca que FALHOU nao prova nada: o SKU `KIT-parte2` de verdade nao pode virar o `KIT` por causa de um erro. E o produto do SKU
    // de antes do `-parteN` so vale com o codigo conferido (nunca o parecido); a busca dele que falha fica no codigo bipado, com aviso.
    let caixa = null;
    if (!produto && mParte && d && d.ok === true && d.encontrado === false && !d.ambiguo) {
      const base = mParte[1].trim();
      let db = null;
      try { db = await (await fetch(`${window.APP_BASE || ''}/api/produto/ean-por-sku/${encodeURIComponent(base)}`)).json(); } catch (e) { db = null; }
      if (!db || db.ok !== true || typeof db.encontrado !== 'boolean') {
        d = { motivo: 'Não consegui consultar o produto ' + base + ' no Bling agora — busque de novo.' };
      } else if (db.encontrado && db.produto && String(db.produto.codigo || '').trim().toUpperCase() === base.toUpperCase()) {
        // quantas caixas o produto tem (a mesma rota da bipagem); "nao sei" nao recusa a caixa — so nao diz o "de N"
        let nVol = null;
        try {
          const dv = await (await fetch(`${window.APP_BASE || ''}/api/produto/volumes?skus=${encodeURIComponent(base)}`)).json();
          const n = dv && dv.ok === true && dv.volumes ? dv.volumes[base] : null;
          if (Number.isInteger(n) && n >= 1) nVol = n;
        } catch (e) { nVol = null; }
        if (nVol !== null && Number(mParte[2]) > nVol) {
          d = { motivo: 'O produto ' + base + ' vem em ' + nVol + ' caixa' + (nVol > 1 ? 's' : '') + ' — não existe a caixa ' + mParte[2] + '.' };
        } else {
          // (Codex #688) a pergunta "e o MESMO produto da NF" so aqui, com a caixa RESOLVIDA (o codigo inteiro nao existe e o produto
          // e o do SKU de antes do `-parteN`): antes de procurar, o SKU `KIT-parte2` de verdade numa nota do `KIT` era barrado a toa
          if (skuEsperado && skuEsperado !== '?' && base.toUpperCase() === skuEsperado
            && !confirm('Esse codigo é a caixa ' + mParte[2] + ' do MESMO produto da NF original. Tem certeza que é divergente? Se sim, continua.')) {
            return;
          }
          produto = db.produto;
          caixa = { n: Number(mParte[2]), de: nVol };
        }
      }
    }

    // Se nao achou como SKU, tenta como EAN (precisa endpoint que busca por EAN)
    // Por ora, se nao achou pelo SKU direto, mostra mensagem
    if (!produto) {
      // Mostra resultado mesmo sem dados completos do Bling
      // (estoquista pode continuar registrando manualmente)
      document.getElementById('divergenteResultado').style.display = 'block';
      document.getElementById('divergenteResultado').style.background = '#fff8e1';
      document.getElementById('divergenteResultado').style.borderColor = '#f57c00';
      document.getElementById('divergenteRecebidoInfo').innerHTML = `
        <span style="color:#e65100;">⚠️ Produto não encontrado no Bling pelo código <strong>${escapeHtml(codigo)}</strong></span><br>
        ${d && d.motivo ? `<span style="font-size:11px; color:#8d4b00;">${escapeHtml(String(d.motivo))}</span><br>` : ''}
        <span style="font-size:11px; color:#666;">Vai ser registrado com o código bipado mesmo. Diego analisa depois.</span>
      `;
      divergenteEstado.produtoCorreto = {
        sku: codigo,
        titulo: '(produto não cadastrado no Bling)',
        idBling: null,
      };
    } else {
      // Achou! Mostra confirmacao
      document.getElementById('divergenteResultado').style.display = 'block';
      document.getElementById('divergenteResultado').style.background = '#e8f5e9';
      document.getElementById('divergenteResultado').style.borderColor = '#2e7d32';
      document.getElementById('divergenteRecebidoInfo').innerHTML = `
        <strong>${escapeHtml(produto.nome || '?')}</strong><br>
        <span style="font-size:11px; color:#666;">
          SKU <strong>${escapeHtml(produto.codigo || codigo)}</strong>
          ${produto.gtin ? ` · EAN <strong>${escapeHtml(produto.gtin)}</strong>` : ''}
          · ID Bling: <code>${escapeHtml(produto.id || '?')}</code>
        </span>
        ${caixa ? `<br><span style="font-size:11px; color:#0d47a1;">📦 Etiqueta da caixa ${caixa.n}${caixa.de ? ' de ' + caixa.de : ''} — é o mesmo produto (registra no SKU dele).</span>` : ''}
      `;
      divergenteEstado.produtoCorreto = {
        sku: produto.codigo || (caixa ? mParte[1].trim() : codigo),
        titulo: produto.nome || '(sem nome)',
        idBling: produto.id || null,
      };
    }

    // Libera botao continuar
    const btnCont = document.getElementById('btnContinuarDivergente');
    btnCont.disabled = false;
    btnCont.style.opacity = '1';
    btnCont.style.cursor = 'pointer';

  } catch (err) {
    toast('Erro: ' + err.message, 'err');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '🔍 Buscar produto no Bling';
    }
  }
}

// Apos identificar produto, vai pra fotos (3 minimas)
function continuarDivergenteFotos() {
  if (!divergenteEstado.produtoCorreto) {
    toast('Bipe o produto que voltou primeiro', 'err');
    return;
  }

  // Salva qtd
  divergenteEstado.qtd = Math.max(1, parseInt(document.getElementById('divergenteQtd').value, 10) || 1);

  // Fecha modal e abre camera
  fecharModal('modalDivergente');
  window.fotosUploadadas = [];
  window._fluxoDivergente = true;

  // Reusa abertura de camera do fluxo parcial (sem modal de descricao)
  abrirCameraParaParcial();
}

// Chamado pelo finalizarFotos() em camera.js quando _fluxoDivergente=true
function abrirConfirmacaoDivergente(fotosOk) {
  window._fotosDivergente = fotosOk;

  document.getElementById('confirmacaoDivEsperado').innerHTML = `
    ${escapeHtml(divergenteEstado.produtoEsperado.titulo)}<br>
    <small style="color:#666;">SKU ${escapeHtml(divergenteEstado.produtoEsperado.sku)}</small>
  `;
  document.getElementById('confirmacaoDivRecebido').innerHTML = `
    ${escapeHtml(divergenteEstado.produtoCorreto.titulo)} (${divergenteEstado.qtd}x)<br>
    <small style="color:#666;">SKU ${escapeHtml(divergenteEstado.produtoCorreto.sku)}</small>
  `;
  document.getElementById('confirmacaoDivFotosCount').textContent = fotosOk.length;

  document.getElementById('modalConfirmacaoDivergente').classList.add('show');
}

// Envio final pro backend
async function encerrarDivergente() {
  const geracao = _buscaSeq;   // 26/12: a devolucao que esta na tela agora (ver recadoNaRecusa)
  const btn = document.getElementById('btnEncerrarDivergente');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-mini"></span>Salvando...';

  try {
    const fotosOk = window._fotosDivergente || [];
    if (fotosOk.length < 3) {
      toast('Erro: precisa ter 3+ fotos', 'err');
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Registrar';
      return;
    }

    // Busca idBling da NF se ainda nao tem
    const order = ultimaBusca.order || {};
    const nf = ultimaBusca.nf || {};
    if (order.id && nf.numero && !nf.idBling) {
      try {
        const params = new URLSearchParams();
        if (order.date_created) params.set('data', order.date_created);
        params.set('numeroNF', nf.numero);
        const url = `/api/nf/buscar-links-bling/${encodeURIComponent(order.id)}?${params.toString()}`;
        // v4.59 - teto de 4s, igual ao fluxo de aprovar: esta busca e
        // conveniencia (deixa o botao "Abrir NF no Bling" pronto no card) e
        // nao pode segurar o registro. O servidor refaz em segundo plano.
        const d = await Promise.race([
          fetch(url).then((r) => r.json()),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (d && d.ok && d.nf) {
          ultimaBusca.nf = { ...nf, ...d.nf };
        }
      } catch (e) {}
    }

    // Monta payload baseado no triagem normal mas com SKU/titulo do produto que VOLTOU
    const payload = montarPayloadTriagem();

    // Sobrescreve com dados do produto correto (que voltou)
    payload.produto_sku_esperado = divergenteEstado.produtoEsperado.sku;
    // A319: nota com varios produtos — o preco e o da linha que o estoquista apontou (a base de valor da venda); "nao sei"
    // ou linha sem preco = valor DESCONHECIDO (nulo), nunca o do 1o item da nota. Nota de um produto so: fica o do payload.
    if (divergenteEstado.produtoEsperado.linhaEscolhida) payload.produto_valor_unit = divergenteEstado.produtoEsperado.valorDaVenda;
    payload.produto_correto_sku = divergenteEstado.produtoCorreto.sku;
    payload.produto_correto_titulo = divergenteEstado.produtoCorreto.titulo;
    payload.produto_qtd = divergenteEstado.qtd;
    payload.fotos = fotosOk;
    payload.observacao = document.getElementById('divergenteObs')?.value?.trim() || '';

    if (window._forcarTriagem) payload.forcar = true;

    const r = await fetch((window.APP_BASE || '') + '/api/triagem/divergente', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (d.ok) {
      fecharModal('modalConfirmacaoDivergente');
      // Reset flags
      window._fluxoDivergente = false;
      window._fotosDivergente = [];
      window.fotosUploadadas = [];
      // b823 (V-35): o "+ N fotos" so quando as fotos ficaram mesmo ligadas
      const fotosPend = avisarFotosPendentes(d, fotosOk);
      if (d.aviso) toast('⚠️ ' + d.aviso, 'warn');

      mostrarSucesso(
        '🔄 Produto Divergente registrado!',
        `Esperado: ${divergenteEstado.produtoEsperado.sku} · Voltou: ${divergenteEstado.produtoCorreto.sku} (${divergenteEstado.qtd} un)` +
          (fotosPend ? ' — as fotos NÃO ficaram ligadas (veja o aviso embaixo).' : ` + ${fotosOk.length} fotos. Diego vai analisar.`)
      );
      if (!d.aviso) toast('Divergente registrado!', 'ok');
      limparTelaDepoisDeGravar(2800);
    } else if (recadoNaRecusa(d, geracao, () => document.getElementById('modalConfirmacaoDivergente').classList.add('show'))) {   // 26/12: recado que o bipe nao trouxe
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Registrar';
    } else if (r.status === 409 && d.erro === 'duplicata') {
      fecharModal('modalConfirmacaoDivergente');
      toast('Esta devolucao ja foi triada antes!', 'err');
      if (ultimaBusca?.shipment?.id) verificarTriagemExistente(ultimaBusca.shipment.id);
    } else {
      toast('Erro: ' + (d.erro || 'falha'), 'err');
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Registrar';
    }
  } catch (err) {
    toast('Erro de conexao', 'err');
    btn.disabled = false;
    btn.innerHTML = '✅ Sim, Registrar';
  } finally {
    // b807 (V-22): idem o incluir no estoque — e aqui ninguem religa o botao na abertura seguinte: depois de UM
    // divergente registrado ele ficava "Salvando..." DESLIGADO, e o proximo so saia recarregando a pagina.
    btn.disabled = false;
    btn.innerHTML = '✅ Sim, Registrar';
  }
}

// Dispara quando estoquista bipou >=1 mas < total e clica botao laranja
// Fluxo: modalDecisao -> camera (6 fotos) -> modalConfirmacao -> POST /api/triagem/aprovar com eh_parcial=true

// Chamado pelo botao laranja no modal de aprovar
function iniciarFluxoParcial() {
  // Mostra contagem atual no modal de decisao
  document.getElementById('parcialBipados').textContent = bipagemEstado.totalBipado;
  document.getElementById('parcialTotal').textContent = bipagemEstado.totalEsperado;
  document.getElementById('modalDecisaoParcial').classList.add('show');
}

// Opcao 1: faltou bipar - fecha modal, volta pra bipagem normal
function parcialFaltouBipar() {
  fecharModal('modalDecisaoParcial');
  // Volta foco pro input de bipagem
  setTimeout(() => {
    const inp = document.getElementById('bipagemInput');
    if (inp) inp.focus();
  }, 200);
}

// Opcao 2: cliente devolveu parcial mesmo - segue pro fluxo de fotos
function parcialConfirmarParcial() {
  fecharModal('modalDecisaoParcial');
  fecharModal('modalAprovar');

  // Reset fotos e seta flag de fluxo parcial
  window.fotosUploadadas = [];
  window._fluxoParcial = true;

  // Abre camera direto (sem passar pelo modal de descricao do problema)
  abrirCameraParaParcial();
}

// Chamado pelo finalizarFotos() (camera.js) quando window._fluxoParcial=true
function abrirConfirmacaoParcial(fotosOk) {
  // Guarda fotos pra usar em encerrarParcial()
  window._fotosParcial = fotosOk;

  // Preenche dados de confirmacao
  document.getElementById('confirmacaoBipados').textContent = bipagemEstado.totalBipado;
  document.getElementById('confirmacaoTotal').textContent = bipagemEstado.totalEsperado;
  document.getElementById('confirmacaoFotosCount').textContent = fotosOk.length;
  document.getElementById('parcialObservacao').value = '';

  // Abre modal de confirmacao final
  document.getElementById('modalConfirmacaoParcial').classList.add('show');
}

// Envio final pro backend
async function encerrarParcial() {
  const geracao = _buscaSeq;   // 26/12: a devolucao que esta na tela agora (ver recadoNaRecusa)
  const btn = document.getElementById('btnEncerrarParcial');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-mini"></span>Enviando...';

  try {
    const fotosOk = window._fotosParcial || [];
    if (fotosOk.length < 6) {
      toast('Erro: precisa ter 6+ fotos', 'err');
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Encerrar';
      return;
    }

    // Se ainda nao tem idBling salvo, busca automaticamente
    const order = ultimaBusca.order || {};
    const nf = ultimaBusca.nf || {};
    if (order.id && nf.numero && !nf.idBling) {
      try {
        const params = new URLSearchParams();
        if (order.date_created) params.set('data', order.date_created);
        params.set('numeroNF', nf.numero);
        const url = `/api/nf/buscar-links-bling/${encodeURIComponent(order.id)}?${params.toString()}`;
        // v4.59 - teto de 4s, igual ao fluxo de aprovar: esta busca e
        // conveniencia (deixa o botao "Abrir NF no Bling" pronto no card) e
        // nao pode segurar o registro. O servidor refaz em segundo plano.
        const d = await Promise.race([
          fetch(url).then((r) => r.json()),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (d && d.ok && d.nf) {
          ultimaBusca.nf = { ...nf, ...d.nf };
        }
      } catch (e) {
        // segue sem
      }
    }

    // Monta payload base (igual ao APROVAR normal)
    const payload = montarPayloadTriagem();

    // Sobrescreve produto_qtd com a quantidade REALMENTE recebida (bipada)
    payload.produto_qtd = bipagemEstado.totalBipado;

    // Flags de devolucao parcial
    payload.eh_parcial = true;
    payload.produto_qtd_original = bipagemEstado.totalEsperado;
    payload.fotos_parcial = fotosOk;
    payload.observacao_parcial = document.getElementById('parcialObservacao').value.trim();

    if (window._forcarTriagem) payload.forcar = true;

    const r = await fetch((window.APP_BASE || '') + '/api/triagem/aprovar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (d && d.ok && d.aviso) toast('⚠️ ' + d.aviso, 'warn');   // b520: salvo, mas com pendencia — avisa
    if (d.ok) {
      fecharModal('modalConfirmacaoParcial');
      // Reset flags
      window._fluxoParcial = false;
      window._fotosParcial = [];
      window.fotosUploadadas = [];
      avisarFotosPendentes(d, fotosOk);   // b823

      mostrarSucesso(
        '📦 Devolução PARCIAL registrada!',
        (d.aviso ? '⚠️ ' + d.aviso + ' — ' : '') + `Documentação: ${bipagemEstado.totalBipado} de ${bipagemEstado.totalEsperado} unidades + ${fotosOk.length} fotos${d.aviso ? ' (nem tudo gravou — veja o aviso)' : ' salvas'}. Diego pode contestar com o marketplace se necessário.`
      );
      toast('Devolucao parcial registrada!', 'ok');
      limparTelaDepoisDeGravar(2800);
    } else if (r.status === 422 && d.sem_origem) {
      // b461 (Codex): a parcial posta no mesmo endpoint — mesmo tratamento.
      // b462 (Codex): fecha a confirmacao e tira o "Enviando..." — senao o
      // foco ia pro campo atras do modal e o operador ficava num dialogo velho.
      fecharModal('modalConfirmacaoParcial');
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Encerrar';
      alert('⚠️ NAO DA PRA APROVAR\n\n' + d.erro);
      if (typeof inputCodigo !== 'undefined' && inputCodigo) { inputCodigo.value = ''; inputCodigo.focus(); }
    } else if (recadoNaRecusa(d, geracao, () => document.getElementById('modalConfirmacaoParcial').classList.add('show'))) {   // 26/12: recado que o bipe nao trouxe
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Encerrar';
    } else if (r.status === 409 && d.erro === 'duplicata') {
      fecharModal('modalConfirmacaoParcial');
      toast('Esta devolucao ja foi triada antes!', 'err');
      if (ultimaBusca?.shipment?.id) verificarTriagemExistente(ultimaBusca.shipment.id);
    } else {
      toast('Erro: ' + (d.erro || 'falha'), 'err');
      btn.disabled = false;
      btn.innerHTML = '✅ Sim, Encerrar';
    }
  } catch (err) {
    toast('Erro de conexao', 'err');
    btn.disabled = false;
    btn.innerHTML = '✅ Sim, Encerrar';
  } finally {
    // b807 (V-22): idem — depois de UMA parcial registrada o botao ficava "Enviando..." DESLIGADO ate recarregar.
    btn.disabled = false;
    btn.innerHTML = '✅ Sim, Encerrar';
  }
}
