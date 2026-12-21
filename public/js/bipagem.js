// ============================================================
// bipagem.js - validacao EAN no modal de APROVAR
// v3.17.0 - suporte a botao DEVOLUCAO PARCIAL
// ============================================================
// Estado e funcoes da bipagem obrigatoria EAN antes de aprovar inclusao no estoque

// Estado da bipagem (compartilhado com triagem.js)
let bipagemEstado = {
  itensEsperados: [],   // [{titulo, sku, ean, quantidade, bipados: 0}]
  totalEsperado: 0,
  totalBipado: 0,
  tentativasErro: 0,    // conta erros consecutivos
  forcado: false,
  observacao: null,
};

async function buscarEansFaltantes() {
  // Busca EAN no Bling pra cada item sem EAN, paralelamente
  const promises = bipagemEstado.itensEsperados.map(async (it, idx) => {
    if (it.ean && it.ean !== '-') return; // ja tem
    if (!it.sku || it.sku === '-') return; // sem SKU nao tem como buscar

    try {
      const r = await fetch(`${window.APP_BASE || ''}/api/produto/ean-por-sku/${encodeURIComponent(it.sku)}`);
      const d = await r.json();
      if (d.ok && d.encontrado && d.produto?.gtin) {
        it.ean = String(d.produto.gtin).trim();
        console.log(`[BIPAGEM] EAN achado pra ${it.sku}: ${it.ean}`);
      }
    } catch (e) {
      console.warn(`[BIPAGEM] Erro busca EAN ${it.sku}:`, e);
    }
  });

  await Promise.all(promises);

  const aviso = document.getElementById('bipagemAviso');
  const conteudo = document.getElementById('bipagemConteudo');

  // Re-checa se TODOS estao com EAN agora
  const todosComEan = bipagemEstado.itensEsperados.every(it => it.ean && it.ean !== '-');

  if (todosComEan) {
    // Atualiza UI dos itens (mostra EAN agora)
    bipagemEstado.itensEsperados.forEach((it, idx) => {
      const el = document.getElementById(`bipItem${idx}`);
      if (el && el.parentElement) {
        const span = el.parentElement;
        // Adiciona EAN no texto se nao tiver
        if (it.ean && !span.innerHTML.includes('EAN')) {
          span.innerHTML = span.innerHTML.replace(
            ` · <strong id="bipItem${idx}">`,
            ` · EAN <strong>${it.ean}</strong> · <strong id="bipItem${idx}">`
          );
        }
      }
    });

    aviso.style.display = 'none';
    conteudo.style.display = 'block';
    ativarBipagem();
  } else {
    // Continua sem EAN - libera confirmar SEM bipagem (com aviso)
    const semEan = bipagemEstado.itensEsperados.filter(it => !it.ean || it.ean === '-');
    const skusSemEan = semEan.map(it => it.sku).join(', ');

    aviso.style.display = 'block';
    aviso.style.background = '#fff3e0';
    aviso.style.border = '1px solid #ffc107';
    aviso.style.color = '#5d4037';
    aviso.innerHTML = `⚠️ Produto(s) sem EAN no Bling: <strong>${escapeHtml(skusSemEan)}</strong><br>
      <span style="font-size:11px;opacity:0.8;">Bipagem desabilitada - confira o produto visualmente.</span>`;
    conteudo.style.display = 'none';

    document.getElementById('btnConfirmarAprovar').disabled = false;
    document.getElementById('btnConfirmarAprovar').style.opacity = '1';
    document.getElementById('btnConfirmarAprovar').style.cursor = 'pointer';
  }
}

function ativarBipagem() {
  // Reset área bipagem ao estado inicial
  document.getElementById('bipagemContador').textContent = `0 / ${bipagemEstado.totalEsperado}`;
  document.getElementById('bipagemContador').style.color = '#2e7d32';
  document.getElementById('bipagemInput').value = '';
  document.getElementById('bipagemErro').style.display = 'none';
  const qualVelho = document.getElementById('bipagemQual'); if (qualVelho) qualVelho.remove();   // 17/12 (A307): a pergunta de outra triagem
  const volVelho = document.getElementById('bipagemVolumes'); if (volVelho) volVelho.remove();   // 21/12: o aviso de caixas de outra triagem
  document.getElementById('bipagemForcar').style.display = 'none';
  document.getElementById('bipagemObservacao').value = '';
  document.getElementById('btnConfirmarAprovar').disabled = true;
  document.getElementById('btnConfirmarAprovar').style.opacity = '0.5';
  document.getElementById('btnConfirmarAprovar').style.cursor = 'not-allowed';

  // v3.17.0: esconde botao parcial no inicio (so aparece apos 1a bipagem)
  atualizarBotaoParcial();

  // Listener de bipagem - scanner manda Enter no fim
  const inp = document.getElementById('bipagemInput');
  inp.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      processarBipagem(inp.value.trim());
      inp.value = '';
    }
  };
  // Foca pra estoquista bipar direto
  setTimeout(() => inp.focus(), 200);

  carregarVolumesDaBipagem();
}

// ═══ PRODUTO EM MAIS DE UM VOLUME (21/12/2026 — docs/PRODUTO-VOLUMES.md) ═══
// O GH1T vem em 2 caixas com o mesmo EAN: o volume 1 e o EAN (ou o SKU), do 2o em diante o codigo e `SKU-parteN`. Uma unidade
// so conta quando TODAS as caixas dela foram bipadas: a 1a caixa mostra "📦 caixa 1 de 2" e espera a outra. Quantos volumes cada
// produto tem vem do Mover-Pedidos (GET /api/produto/volumes, a ponte). Sem a resposta ("nao sei"), a bipagem segue como sempre
// (uma leitura por unidade) e AVISA — nunca conta como se soubesse que e 1 volume.
// Enquanto a pergunta esta no ar, o bipe espera por ela (a 1a caixa nao pode contar a unidade inteira).
function carregarVolumesDaBipagem() {
  const estado = bipagemEstado;
  const skus = [];
  for (const it of estado.itensEsperados) { const s = String(it.sku || '').trim(); if (s && s !== '-' && skus.indexOf(s) === -1) skus.push(s); }
  if (!skus.length) return null;
  const pergunta = (async () => {
    let d = null;
    try {
      const r = await fetch(`${window.APP_BASE || ''}/api/produto/volumes?skus=${encodeURIComponent(skus.join(','))}`);
      d = await r.json();
    } catch (e) { d = null; }
    if (bipagemEstado !== estado) return;   // outra triagem comecou: a resposta nao e desta
    estado.volumesCarregando = null;
    if (!d || d.ok !== true || !d.volumes || typeof d.volumes !== 'object') { estado.volumesNaoSei = true; avisoVolumes('⚠ Não consegui saber se algum produto vem em mais de uma caixa — confira as caixas na mão.'); return; }
    const semNumero = [];
    estado.itensEsperados.forEach((it, idx) => {
      const sku = String(it.sku || '').trim();
      const n = d.volumes[sku];
      if (Number.isInteger(n) && n >= 2 && n <= 9) { it.volumes = n; it.partes = []; atualizarLinhaItem(idx); }
      else if (!(Number.isInteger(n) && n === 1) && sku && sku !== '-' && semNumero.indexOf(sku) === -1) semNumero.push(sku);   // (Codex #687) sem numero = nao sei
    });
    const multi = estado.itensEsperados.filter(it => it.volumes >= 2);
    const partes = [];
    if (multi.length) partes.push('📦 ' + multi.map(it => (it.sku || '-') + ' vem em ' + it.volumes + ' caixas').join(' · ') + ' — bipe o EAN e a etiqueta de cada caixa (SKU-parte2…).');
    if (semNumero.length) { estado.volumesNaoSei = true; partes.push('⚠ Não consegui saber se ' + semNumero.join(', ') + ' vem em mais de uma caixa — confira as caixas na mão.'); }
    if (partes.length) avisoVolumes(partes.join(' '));
  })();
  estado.volumesCarregando = pergunta;
  return pergunta;
}

function avisoVolumes(texto) {
  let box = document.getElementById('bipagemVolumes');
  const contador = document.getElementById('bipagemContador');
  if (!box) {
    if (!contador || !contador.parentNode) return;
    box = document.createElement('div');
    box.id = 'bipagemVolumes';
    box.style.cssText = 'margin-top:6px;background:#e3f2fd;border:1px solid #90caf9;border-radius:6px;padding:5px 8px;font-size:12px;color:#0d47a1;';
    contador.parentNode.insertBefore(box, contador.nextSibling);
  }
  box.textContent = texto;
}

function atualizarLinhaItem(idx) {
  const it = bipagemEstado.itensEsperados[idx];
  const el = document.getElementById(`bipItem${idx}`);
  if (!it || !el) return;
  el.textContent = `${it.bipados}/${it.quantidade}` + (it.volumes >= 2 ? ` · 📦 caixa ${(it.partes || []).length}/${it.volumes}` : '');
}

// o volume que o codigo e: 1 = o EAN/SKU do item; N = `SKU-parteN` (N ate o numero de volumes do item); 0 = nao e deste item
function volumeDoCodigo(it, codUpper, codDigitos) {
  const eanDig = String(it.ean || '').replace(/\D/g, '');
  if (eanDig && codDigitos.length >= 8 && eanDig === codDigitos) return 1;
  // b818 (V-32): o EAN de AGORA no Bling (trocado depois da venda) vale junto com o da NF — eanTalvezTrocadoNaBipagem
  const agoraDig = String(it.eanAgora || '').replace(/\D/g, '');
  if (agoraDig && codDigitos.length >= 8 && agoraDig === codDigitos) return 1;
  const sku = String(it.sku || '').trim().toUpperCase();
  if (sku && sku !== '-' && sku === codUpper) return 1;
  const m = /^(.+)-PARTE([2-9])$/.exec(codUpper);
  if (m && sku && sku !== '-' && m[1] === sku && it.volumes >= Number(m[2])) return Number(m[2]);
  return 0;
}

// v3.17.0 - mostra/esconde botao DEVOLUCAO PARCIAL conforme progresso
// REGRA: aparece apenas quando bipou >= 1 E < total esperado
function atualizarBotaoParcial() {
  const btn = document.getElementById('btnDevolucaoParcial');
  if (!btn) return;

  const bipados = bipagemEstado.totalBipado;
  const total = bipagemEstado.totalEsperado;

  if (bipados >= 1 && bipados < total) {
    btn.style.display = 'flex';
  } else {
    btn.style.display = 'none';
  }
}

function processarBipagem(codigo, jaNoBling) {
  if (!codigo) return;
  let pendente = null;

  // v3.19.1 - matching tolerante: EAN comparado DIGITO a DIGITO (imune a
  // sujeira invisivel de leitor) OU SKU exato (cobre etiqueta de produto
  // 4x2,5 que sai com SKU quando o item nao tem EAN, e caixas com SKU).
  const cod = String(codigo).trim();
  const codDigitos = cod.replace(/\D/g, '');
  const codUpper = cod.toUpperCase();
  // 17/12 (auditoria do Codex A307): TODOS os itens que faltam e casam com o codigo — nao o primeiro. Dois produtos da
  // venda com o mesmo EAN: o bipe nao diz qual voltou, entao a tela PERGUNTA (antes contava sempre o 1o da nota).
  if (bipagemEstado.escolhaPendente) { beepErro(); mostrarQualProduto(bipagemEstado.escolhaPendente); return; }
  // 21/12 (volumes): a pergunta de quantas caixas cada produto tem ainda no ar — o bipe espera por ela
  if (bipagemEstado.volumesCarregando) { const estado = bipagemEstado; return estado.volumesCarregando.then(() => { if (bipagemEstado === estado) return processarBipagem(codigo, jaNoBling); }); }
  const candidatos = bipagemEstado.itensEsperados.filter(it => it.bipados < it.quantidade && volumeDoCodigo(it, codUpper, codDigitos) > 0);
  // um por produto (o mesmo SKU em duas linhas da nota e o mesmo produto: conta no 1o com saldo, como sempre)
  const porProduto = [];
  const vistos = new Set();
  for (const it of candidatos) {
    const chave = String(it.sku || '').trim().toUpperCase() || ('#' + bipagemEstado.itensEsperados.indexOf(it));
    if (!vistos.has(chave)) { vistos.add(chave); porProduto.push(it); }
  }
  if (porProduto.length > 1) {
    bipagemEstado.escolhaPendente = { codigo: cod, itens: porProduto, volumes: porProduto.map(it => volumeDoCodigo(it, codUpper, codDigitos)) };
    beepErro();
    mostrarQualProduto(bipagemEstado.escolhaPendente);
    return;
  }
  const itemMatch = porProduto[0] || null;

  if (itemMatch) {
    contarBipe(itemMatch, volumeDoCodigo(itemMatch, codUpper, codDigitos));
  } else if (!jaNoBling && (pendente = eanTalvezTrocadoNaBipagem(codigo, codDigitos))) {
    // b818 (V-32): o EAN pode ter sido trocado no Bling depois da venda — pergunta o de agora; o erro (e a conta dele) só depois
    return pendente;   // a Promise: quem precisa do resultado final (a câmera) espera por ela
  } else {
    mostrarBipeErrado(codigo);
  }
}

// 17/12 (Codex A307): o codigo serve pra mais de um produto da nota — o estoquista toca no que voltou. Enquanto nao escolhe,
// o proximo bipe nao conta (repete a pergunta): contar sem saber e o erro que a auditoria achou.
function mostrarQualProduto(escolha) {
  const erro = document.getElementById('bipagemErro');
  let box = document.getElementById('bipagemQual');
  if (!box) {
    box = document.createElement('div');
    box.id = 'bipagemQual';
    box.style.cssText = 'margin-top:10px;background:#fff8e1;border:1px solid #ffb300;border-radius:8px;padding:8px 10px;font-size:13px;color:#5d4037;';
    if (erro && erro.parentNode) erro.parentNode.insertBefore(box, erro); else return;
  }
  if (erro) erro.style.display = 'none';
  box.innerHTML = '<b>Esse código serve pra ' + escolha.itens.length + ' produtos da nota.</b> Qual voltou? <span style="opacity:.8;">(' + escapeHtml(escolha.codigo) + ')</span>'
    + '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">'
    + escolha.itens.map(function (it, i) {
      return '<button type="button" data-qual="' + i + '" style="background:#fff;color:#3e2723;border:1px solid #ffb300;border-radius:6px;padding:5px 8px;font-size:12.5px;font-weight:400;width:auto;cursor:pointer;text-align:left;">'
        + '<b>' + escapeHtml(it.sku || '-') + '</b> ' + escapeHtml(String(it.titulo || '').slice(0, 40)) + ' <span style="opacity:.7;">(' + it.bipados + '/' + it.quantidade + ')</span></button>';
    }).join('') + '</div>';
  box.querySelectorAll('button[data-qual]').forEach(function (b) {
    b.onclick = function () {
      const qual = Number(b.getAttribute('data-qual'));
      const it = escolha.itens[qual];
      if (bipagemEstado.escolhaPendente !== escolha) return;
      bipagemEstado.escolhaPendente = null;
      box.remove();
      if (it && it.bipados < it.quantidade) contarBipe(it, (escolha.volumes && escolha.volumes[qual]) || 1);
      const inp = document.getElementById('bipagemInput');
      if (inp) inp.focus();
    };
  });
}

function contarBipe(itemMatch, volume) {
  // 21/12 (volumes): o produto em N caixas — a unidade so conta com as N; cada caixa uma vez
  if (itemMatch.volumes >= 2) {
    const idxV = bipagemEstado.itensEsperados.indexOf(itemMatch);
    const v = volume || 1;
    itemMatch.partes = itemMatch.partes || [];
    if (itemMatch.partes.indexOf(v) !== -1) {
      beepErro();
      bipagemEstado.ultimaCaixa = { aceita: false, texto: 'Caixa ' + v + ' de ' + itemMatch.volumes + ' já bipada — bipe a OUTRA' };   // (Codex #687) pra camera
      avisoVolumes('⚠ A caixa ' + v + ' de ' + itemMatch.volumes + ' do ' + (itemMatch.sku || '-') + ' já foi bipada — bipe a OUTRA caixa' + (v === 1 ? ' (SKU-parte2…)' : '') + '.');
      return;
    }
    itemMatch.partes.push(v);
    if (itemMatch.partes.length < itemMatch.volumes) {
      beepOk();
      bipagemEstado.ultimaCaixa = { aceita: true, texto: '📦 Caixa ' + itemMatch.partes.length + ' de ' + itemMatch.volumes + ' — bipe a outra caixa' };   // (Codex #687) pra camera
      const faltam = [];
      for (let k = 1; k <= itemMatch.volumes; k++) if (itemMatch.partes.indexOf(k) === -1) faltam.push(k === 1 ? 'o EAN' : itemMatch.sku + '-parte' + k);
      avisoVolumes('📦 ' + (itemMatch.sku || '-') + ': caixa ' + itemMatch.partes.length + ' de ' + itemMatch.volumes + ' — falta ' + faltam.join(', ') + '.');
      atualizarLinhaItem(idxV);
      document.getElementById('bipagemErro').style.display = 'none';
      // (Codex #687) so veio uma caixa de um produto de varias: sem saida, o estoquista ficava preso. Libera o "finalizar com observacao"
      // (nao conta a unidade como completa — o totalBipado nao mexe).
      document.getElementById('bipagemForcar').style.display = 'block';
      const tit = document.getElementById('bipagemForcarTitulo');
      if (tit) tit.textContent = '⚠️ Só voltou parte das caixas? Você pode finalizar com observação';
      atualizarBotaoForcar();
      return;
    }
    itemMatch.partes = [];   // a unidade completa: a proxima comeca do zero
    avisoVolumes('✅ ' + (itemMatch.sku || '-') + ': as ' + itemMatch.volumes + ' caixas bipadas — 1 unidade contada.');
  }
  {
    // ✅ BIPAGEM CORRETA
    itemMatch.bipados++;
    bipagemEstado.totalBipado++;
    bipagemEstado.tentativasErro = 0; // reseta erros
    beepOk();

    // Atualiza contador geral
    document.getElementById('bipagemContador').textContent =
      `${bipagemEstado.totalBipado} / ${bipagemEstado.totalEsperado}`;

    // Atualiza contador por item
    const idx = bipagemEstado.itensEsperados.indexOf(itemMatch);
    atualizarLinhaItem(idx);

    // Esconde erro se estava aparecendo
    document.getElementById('bipagemErro').style.display = 'none';

    // Completou tudo?
    if (bipagemEstado.totalBipado >= bipagemEstado.totalEsperado) {
      document.getElementById('bipagemContador').textContent = `✅ ${bipagemEstado.totalEsperado} / ${bipagemEstado.totalEsperado}`;
      document.getElementById('btnConfirmarAprovar').disabled = false;
      document.getElementById('btnConfirmarAprovar').style.opacity = '1';
      document.getElementById('btnConfirmarAprovar').style.cursor = 'pointer';
    }

    // v3.17.0: atualiza botao parcial (aparece se 1 <= bipado < total)
    atualizarBotaoParcial();
  }
}

function mostrarBipeErrado(codigo) {
  {
    // ❌ BIPAGEM ERRADA
    bipagemEstado.tentativasErro++;
    beepErro();

    // Pega EAN(s)/SKU(s) esperados pra mostrar
    const eansEsperados = bipagemEstado.itensEsperados
      .filter(it => it.bipados < it.quantidade)
      .map(it => {
        const partes = [];
        if (it.ean && it.ean !== '-') partes.push(it.ean);
        if (it.eanAgora && it.eanAgora !== String(it.ean || '').replace(/\D/g, '')) partes.push(it.eanAgora + ' (Bling agora)');   // b818 (V-32)
        if (it.sku && it.sku !== '-') partes.push('SKU ' + it.sku);
        return partes.join(' / ') || '-';
      })
      .join('  ou  ');

    document.getElementById('bipagemEsperado').textContent = eansEsperados;
    document.getElementById('bipagemRecebido').textContent = codigo;
    document.getElementById('bipagemErro').style.display = 'block';

    // 2a tentativa errada - libera "forcar com observacao"
    if (bipagemEstado.tentativasErro >= 2) {
      document.getElementById('bipagemForcar').style.display = 'block';
      const tit = document.getElementById('bipagemForcarTitulo');
      if (tit) tit.textContent = '⚠️ 2 erros de bipagem - você pode finalizar com observação';
      atualizarBotaoForcar();
    }
  }
}

// b818 (V-32) — O EAN TROCADO NO BLING DEPOIS DA VENDA. O dono, depois do KJDD-E-076-GOLD da GOOD (o EAN corrigido no Bling: o
// produto chegou com o novo, o Bling ainda tinha o velho): "O EAN tem q conversar la com o Bling... Bling x WMS x Checkout
// Offline e até o devoluções". A bipagem confere com o EAN da NF da VENDA (o de quando foi vendida): a caixa que volta com o EAN
// de agora dava "bipagem errada". Agora o código de barras que não confere com nenhum item que falta: pergunta ao Bling o EAN DE
// AGORA de cada item que falta (pelo SKU — /api/produto/ean-por-sku no modo SKU: SKU é SKU), uma vez por item nesta bipagem; o
// de agora passa a valer JUNTO com o da NF (a caixa antiga, com o código de antes, continua valendo). Sem resposta do Bling,
// nada muda (o próximo código pergunta de novo). → true: a pergunta começou (ou já está em andamento) — sem o erro agora
// → a Promise da pergunta (resolve depois de reprocessar o código), ou false se não há o que perguntar. O "já perguntando" fica
// NO ESTADO da triagem (não global): fechar o modal no meio e abrir outra aprovação não trava as leituras da nova.
function eanTalvezTrocadoNaBipagem(codigo, codDigitos) {
  if (codDigitos.length < 8 || codDigitos.length > 14) return false;
  const estado = bipagemEstado;
  const falta = estado.itensEsperados.filter(it => it.bipados < it.quantidade && it.sku && it.sku !== '-' && !it.eanConferido);
  if (!falta.length) return false;
  if (estado.conferindoEan) { beepErro(); return estado.conferindoEan; }
  const pergunta = (async () => {
    try {
      const skus = new Map();   // um por SKU (sem diferença de caixa), perguntado com a grafia da NF
      for (const it of falta) { const s = String(it.sku).trim().toUpperCase(); if (!skus.has(s)) skus.set(s, String(it.sku).trim()); }
      for (const [s, grafia] of skus) {
        let d = null;
        try { const r = await fetch(`${window.APP_BASE || ''}/api/produto/ean-por-sku/${encodeURIComponent(grafia)}`); d = await r.json(); } catch (e) { d = null; }
        if (bipagemEstado !== estado) return;   // outra triagem começou: a resposta não é desta
        if (!d || d.ok !== true || typeof d.encontrado !== 'boolean') continue;   // não deu pra saber deste: pergunta de novo no próximo
        const agora = d.encontrado && d.produto ? String(d.produto.gtin || '').replace(/\D/g, '') : '';
        // sem EAN na resposta pode ser o detalhe do produto que falhou (a rota devolve ok mesmo assim): não marca, pergunta de novo
        if (d.encontrado && !agora) continue;
        for (const it of estado.itensEsperados) if (String(it.sku || '').trim().toUpperCase() === s) { it.eanConferido = true; it.eanAgora = agora || null; }
      }
    } finally { estado.conferindoEan = null; }
    if (bipagemEstado === estado) processarBipagem(codigo, true);
  })();
  estado.conferindoEan = pergunta;
  return pergunta;
}

function atualizarBotaoForcar() {
  const obs = document.getElementById('bipagemObservacao').value.trim();
  const contador = document.getElementById('bipagemObsContador');
  const btn = document.getElementById('btnForcar');

  contador.textContent = `${obs.length} / 20`;
  contador.style.color = obs.length >= 20 ? '#2e7d32' : '#999';

  if (obs.length >= 20) {
    btn.disabled = false;
    btn.style.opacity = '1';
    btn.style.cursor = 'pointer';
  } else {
    btn.disabled = true;
    btn.style.opacity = '0.5';
    btn.style.cursor = 'not-allowed';
  }
}

function finalizarComObservacao() {
  const obs = document.getElementById('bipagemObservacao').value.trim();
  if (obs.length < 20) {
    alert('A observacao precisa ter no minimo 20 caracteres.');
    return;
  }
  bipagemEstado.forcado = true;
  bipagemEstado.observacao = obs;
  // Pula direto pra confirmar
  confirmarAprovar();
}
