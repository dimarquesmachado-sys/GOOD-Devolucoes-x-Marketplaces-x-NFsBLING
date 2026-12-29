// 14/10 - FICHA DE DEFEITOS UNICA (Girassol, AMB e as proximas): juncao das duas copias pelo ancestral comum (05/08).
// ════════════════════════════════════════════════════════════════════════
//  defeitos-ficha.js  (AMB Devol. b97)
//  ------------------------------------------------------------------
//  A TELA do ciclo do estoque de defeitos. Um arquivo so, carregado tanto
//  pela TRIAGEM quanto pelo PAINEL ADMIN - por isso ele monta o proprio
//  HTML e nao depende de nada estar na pagina.
//
//  Abre SEMPRE por cima (card), nunca leva ninguem pra outra pagina:
//    abrirBuscaDefeitos()   busca por SKU, EAN, localizacao ou produto
//    abrirFichaDefeito(id)  a ficha: fotos, historico, pecas, pedidos
//    abrirFilaPedidos()     a fila do galpao (autorizar / recusar)
//
//  A regra do Diego esta na tela tambem: pra "montei uma boa" o estoquista
//  E OBRIGADO a escolher de quais pecas tirou e escrever o que tirou de
//  cada uma - o botao so libera quando isso estiver preenchido.
// ════════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  // b513 - era so '/amb': na Girassol (e em qualquer CNPJ novo) a ficha do defeito chamava a raiz = API da GOOD.
  // Agora usa a base da empresa que o base-amb.js ja resolveu (carregado antes nas telas).
  var BASE = (typeof window.APP_BASE === 'string') ? window.APP_BASE : ('/' + (String(location.pathname || '').toLowerCase().split('/')[1] || '')).replace(/^\/$/, '');
  var euSouAdmin = false;
  var selecionados = {};        // defeito_id -> peca retirada (montar uma boa)
  // b115 - a ficha aberta fica AQUI. Antes eu mandava o texto atual dentro
  // do onclick com JSON.stringify: ele gera aspas DUPLAS e o atributo HTML
  // tambem usa aspas duplas, entao o atributo quebrava e o clique no lapis
  // nao chamava nada. Agora o botao passa so o id e a funcao le daqui.
  var fichaAberta = null;
  // v4.9x (review do Codex) - o id do card cuja ficha esta expandida INLINE
  // agora, e o botao daquele card. So UMA por vez: o estado da ficha
  // (fichaAberta, e ids como edLaudo/blocoHist dentro do html dela) e
  // GLOBAL, entao abrir uma segunda sem fechar a primeira faz as duas
  // compartilharem ids duplicados na pagina e a edicao de uma vazar pra
  // outra.
  var fichaInlineId = null;
  var _geracaoFicha = 0;   // Codex #493: so a ULTIMA ficha pedida pinta a tela e vira a fichaAberta
  var fichaBotaoAtual = null;
  // b127 - a prateleira que esta sendo olhada: com defeito, recuperados ou
  // descartados. Sem isso a peca ja resolvida ficava no meio das outras e
  // o estoquista nao sabia em qual mexer.
  var abaAtual = 'defeito';
  // b123 - PILHA DE NAVEGACAO. Cada clique trocava a tela inteira e o unico
  // jeito de voltar era fechar e abrir de novo. Aqui guardamos por onde ele
  // passou: busca -> ficha -> outra ficha (seguindo "foi para a peca #4"),
  // e a seta desfaz passo a passo.
  var atual = null;
  var pilha = [];
  // b289 (relato dele: "quando eu entro dentro do defeito de 1 produto tipo
  // 📍 DEFEITOS PEÇA #2, eu nao consigo voltar, so tem opcao de fechar") -
  // a seta só aparecia com pilha cheia, e quem chega na ficha por um LINK
  // DIRETO (o "→ foi para a PEÇA #4", o botão da triagem, a fila de
  // solicitações) tinha a pilha vazia e ficava sem saída a não ser fechar
  // tudo. Guardando o último termo buscado, sempre há pra onde voltar.
  var ultimoTermoBusca = null;
  var naRaizBusca = false;   // b291 - estou na busca (raiz) agora?

  // b209 (review do Codex) - a ficha so se recarrega se ELA ainda for a
  // tela aberta: se a requisicao demora e o operador fecha o card ou volta,
  // o refresh reabria a ficha antiga por cima do que ele estava fazendo.
  function fichaAindaAberta(id) {
    return !!(atual && atual.tipo === 'ficha' && String(atual.arg) === String(id));
  }

  // v4.88 (review do Codex) - a ficha so se recarrega se ELA ainda for a
  // tela aberta: se a requisicao demora e o operador fecha o card ou volta,
  // o refresh reabria a ficha antiga por cima do que ele estava fazendo.
  // v4.9x - com a ficha expandida INLINE, `atual` nem sempre aponta pra ela
  // (a expansao no card nao empilha navegacao - a tela de baixo continua
  // sendo a busca). Quando ha uma expandida, e ELA quem decide.
  function fichaAindaAberta(id) {
    if (fichaInlineId != null) return String(fichaInlineId) === String(id);
    return !!(atual && atual.tipo === 'ficha' && String(atual.arg) === String(id));
  }

  function registrar(tipo, arg, voltando) {
    if (voltando) { atual = { tipo: tipo, arg: arg }; return; }
    if (atual) pilha.push(atual);
    atual = { tipo: tipo, arg: arg };
  }

  window.voltarDefeitos = function () {
    var v = pilha.pop();
    // b289 - sem histórico, volta pra busca que originou a visita (ou pra
    // busca vazia): melhor do que a seta não fazer nada
    if (!v) {
      if (ultimoTermoBusca !== null) { abrirBuscaDefeitos(ultimoTermoBusca, true); return; }
      return;
    }
    // b291 (review do Codex) - a entrada 'busca' da pilha foi registrada com
    // `arg` UNDEFINED (todo mundo chama `abrirBuscaDefeitos()` sem termo),
    // entao voltar por ela reabria a busca VAZIA e perdia o que ele digitou.
    // O termo real e o capturado na propria busca.
    if (v.tipo === 'busca') abrirBuscaDefeitos((v.arg === undefined || v.arg === null) ? ultimoTermoBusca : v.arg, true);
    else if (v.tipo === 'ficha') abrirFichaDefeito(v.arg, true);
    else if (v.tipo === 'fila') abrirFilaPedidos(true, v.arg === true);   // b190 - volta pra ABA em que ele estava
  };

  // b117 - aviso escrito NA TELA, no lugar de pop-up
  function avisoEm(id, txt, cor) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = txt || '';
    el.style.color = cor || '#8C1D18';
  }

  // b124 - primeira letra maiuscula no que aparece na tela. O estoquista
  // digita "teste 1" e fica "Teste 1" - sem mexer no que esta gravado.
  function capitalizar(t) {
    var x = String(t == null ? '' : t).trim();
    return x ? x.charAt(0).toUpperCase() + x.slice(1) : x;
  }

  // b706 (P1-01) - o que vai no src: pelo proxy da empresa quando o painel tem `srcFoto`; fora dele, so https
  // 25/12 - na tela do estoquista a foto sai por /api/foto (com o login dele), nao mais pelo endereco publico do Supabase
  function srcSeguro(url) {
    var u = String(url || '');
    if (typeof window.srcFoto === 'function') return window.srcFoto(u);
    var m = /^https:\/\/[^/]+\/storage\/v1\/object\/public\/fotos-problema\/(.+)$/.exec(u);
    if (m) return (window.APP_BASE || '') + '/api/foto/' + m[1].split('/').map(function (s) { try { s = decodeURIComponent(s); } catch (e) { /* como veio */ } return encodeURIComponent(s); }).join('/');
    return /^https:\/\//.test(u) ? u : '';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 26/12/2026 (check do Devolucoes) - texto dentro de onclick="f('...')": o navegador DESFAZ o &#39; antes de rodar o codigo,
  // entao `esc` nao protege ali. A mesma regra do jsArg do painel e da triagem.
  function argJs(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')
      .replace(/</g, '\\x3C').replace(/\r?\n/g, ' ');
  }
  function dataBr(v) {
    if (!v) return '-';
    try { return new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }); }
    catch (e) { return String(v); }
  }
  // b161 - relanca a entrada de estoque de um pedido (botao da ficha)
  window.relancarEstoque = async function (pedidoId, btn, forcar, correcao) {
    if (btn) { btn.disabled = true; btn.textContent = 'Lançando…'; }
    try {
      var corpoL = typeof forcar === 'string' ? { forcar: forcar } : {};
      if (correcao && correcao.sku) corpoL.sku = correcao.sku;   // Codex #583: SKU corrigido pelo admin
      var r = await api('/api/defeitos/pedido/' + encodeURIComponent(pedidoId) + '/lancar-estoque',
        { method: 'POST', body: JSON.stringify(corpoL) });
      // b713 (P1-03) - o servidor marcou "em andamento" (ou a chamada anterior ficou sem resposta): so relanca se o
      // humano conferiu no Bling que NAO entrou — e a confirmacao leva a MARCA EXATA que ele viu (Codex #584): o
      // servidor so passa se o pedido ainda estiver com essa marca (dois admins: so um passa)
      if (r && r.ok === false && r.incerto && typeof forcar !== 'string' && r.estoque_operacao) {
        if (btn) { btn.disabled = false; btn.textContent = '🔄 Lançar estoque no Bling'; }
        if (confirm('⚠️ ' + (r.erro || 'ja ha um lancamento em andamento deste pedido') + '\n\nVoce CONFERIU no Bling que a entrada NAO existe? Clique OK pra lançar mesmo assim.')) {
          return window.relancarEstoque(pedidoId, btn, String(r.estoque_operacao));
        }
        return;
      }
      if (r && r.ok) {
        alert('✅ Entrada lançada no Bling!' + (r.ja_lancado ? ' (já estava lançada)' : '')
          + (r.link ? '\n\nConfira: ' + r.link : ''));
        if (r.defeito_id && typeof abrirFichaDefeito === 'function') abrirFichaDefeito(r.defeito_id);
      } else if (r && r.corrigivel && r.sku_tentado) {
        // Codex #583 - recusa DEFINITIVA (nada entrou): SKU errado ou EAN que aponta pra varios produtos. Aqui e o
        // unico lugar pra informar o SKU certo — a autorizacao nao se repete (maquina de estados).
        if (btn) { btn.disabled = false; btn.textContent = '🔄 Lançar estoque no Bling'; }
        var dica = (r.candidatos && r.candidatos.length) ? '\n\nCandidatos no Bling: ' + r.candidatos.map(function (c) { return c.codigo + (c.nome ? ' (' + c.nome + ')' : ''); }).join(', ') : '';
        var novo = prompt('❌ O Bling não aceitou "' + r.sku_tentado + '":\n' + (r.erro || '') + dica + '\n\nDigite o SKU CERTO pra lançar a entrada (ou cancele):', r.sku_tentado);
        // Codex #583: a recusa definitiva ja CONSUMIU a marca (o servidor zerou estoque_operacao); mandar o `forcar`
        // antigo de novo daria 409 "marca mudou" e a correcao nunca chegaria ao Bling. Se houver operacao nova em
        // andamento, o servidor devolve o 409 incerto e o fluxo acima pede a conferencia de novo.
        if (novo && novo.trim() && novo.trim() !== r.sku_tentado) return window.relancarEstoque(pedidoId, btn, undefined, { sku: novo.trim() });
      } else {
        alert('❌ O Bling recusou de novo:\n\n' + ((r && r.erro) || 'erro desconhecido')
          + '\n\nSe for limite de requisições, espere 1 minuto e clique de novo.');
        if (btn) { btn.disabled = false; btn.textContent = '🔄 Lançar estoque no Bling'; }
      }
    } catch (e) {
      alert('Erro de conexão: ' + e.message);
      if (btn) { btn.disabled = false; btn.textContent = '🔄 Lançar estoque no Bling'; }
    }
  };

  // b166 - excluir o registro inteiro (so admin; motivo obrigatorio)
  // b168 - desfaz a exclusao (so admin)
  // b206 - restaurar tambem sem popup: e reversivel, entao age direto e
  // avisa dentro da propria ficha.
  window.restaurarRegistro = async function (id) {
    // b208 (review do Codex) - mesma trava do excluir: sem o confirm, dois
    // cliques disparavam dois restauros e gravavam historico duplicado.
    if (window._restaurandoDefeito) return;
    window._restaurandoDefeito = true;
    var cx = document.getElementById('edExcluir');
    if (cx) cx.innerHTML = '<div style="font-size:12.5px;color:#555;margin-top:8px;">restaurando…</div>';
    try {
      var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/restaurar', { method: 'POST', body: '{}' });
      if (r && r.ok) {
        if (typeof abrirFichaDefeito === 'function') abrirFichaDefeito(id);
      } else if (cx) {
        cx.innerHTML = '<div style="background:#FBEAE8;border:1px solid #8C1D18;border-radius:8px;padding:8px 11px;'
          + 'font-size:12.5px;color:#8C1D18;margin-top:8px;">' + esc((r && r.erro) || 'não consegui restaurar') + '</div>';
      }
    } catch (e) {
      if (cx) cx.innerHTML = '<div style="font-size:12.5px;color:#8C1D18;margin-top:8px;">erro de conexão: ' + esc(e.message) + '</div>';
    } finally {
      window._restaurandoDefeito = false;
    }
  };

  // b206 (pedido do Diego: "abriu um pop up bem zuadinho") - o excluir
  // deixou de usar prompt/alert do navegador: abre um bloco DENTRO da ficha,
  // com o campo do motivo, e o resultado aparece ali mesmo.
  window.excluirRegistro = function (id) {
    var cx = document.getElementById('edExcluir');
    if (!cx) return;
    cx.innerHTML = '<div style="background:#FBEAE8;border:1.5px solid #8C1D18;border-radius:10px;padding:11px 12px;margin-top:8px;text-align:left;">'
      + '<div style="font-size:13px;color:#8C1D18;font-weight:700;margin-bottom:3px;">🚫 Excluir este registro</div>'
      + '<div style="font-size:12px;color:#7a3b34;margin-bottom:8px;">Ele sai das listas e passa a ficar na aba <b>🚫 Excluídos</b>, de onde dá pra restaurar. Nada é apagado.</div>'
      + '<input id="mtvExcluir" placeholder="por que está excluindo? (mínimo 5 letras)" '
      + 'style="width:100%;box-sizing:border-box;height:36px;font-size:13px;padding:0 10px;border:1.5px solid #8C1D18;border-radius:8px;outline:none;margin-bottom:8px;">'
      + '<div style="display:flex;gap:7px;justify-content:flex-end;">'
      + '<button type="button" onclick="document.getElementById(\'edExcluir\').innerHTML=\'\'" '
      + 'style="border:1px solid #ccc;background:#fff;color:#555;border-radius:8px;padding:8px 14px;cursor:pointer;">Cancelar</button>'
      + '<button type="button" onclick="confirmarExclusao(\'' + esc(id) + '\')" '
      + 'style="border:none;background:#8C1D18;color:#fff;border-radius:8px;padding:8px 16px;font-weight:700;cursor:pointer;">Excluir</button>'
      + '</div><div id="msgExcluir" style="font-size:12px;margin-top:7px;"></div></div>';
    var campo = document.getElementById('mtvExcluir');
    if (campo) campo.focus();
  };

  window.confirmarExclusao = async function (id) {
    var campo = document.getElementById('mtvExcluir');
    var msg = document.getElementById('msgExcluir');
    var motivo = String((campo && campo.value) || '').trim();
    if (motivo.length < 5) {
      if (msg) msg.innerHTML = '<span style="color:#8C1D18;">escreva o motivo (mínimo 5 letras).</span>';
      if (campo) campo.focus();
      return;
    }
    // b207 (review do Codex) - duplo clique disparava DUAS exclusoes: as duas
    // liam o registro antes de virar 'defeito_excluido' e gravavam historico
    // duplicado. Agora a segunda chamada nao passa daqui.
    if (window._excluindoDefeito) return;
    window._excluindoDefeito = true;
    var btns = document.querySelectorAll('#edExcluir button');
    for (var b = 0; b < btns.length; b++) { btns[b].disabled = true; btns[b].style.opacity = '.55'; }
    if (msg) msg.innerHTML = '<span style="color:#555;">excluindo…</span>';
    try {
      var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/excluir',
        { method: 'POST', body: JSON.stringify({ motivo: motivo }) });
      if (r && r.ok) {
        // b314 - ⚠️ FICA NA MESMA ABA. Nao joga pros Excluidos.
        //
        // [stated 13/09] "o melhor era só excluir sumir o card e manter na
        // tela dos defeitos, e não jogar a gente pro card dos excluídos. se
        // excluí, quero tirar da frente. me deixa na mesma tela."
        //
        // O `abaAtual = excluido` levava pra outra aba — e quem esta limpando
        // varios registros perde o lugar a cada exclusao, e tem que voltar e
        // rolar de novo.
        //
        // 📌 O card some sozinho: a lista recarrega e o filtro da b310 esconde
        // quem tem a marca. Nao preciso remover na mao.
        //
        // revisao Codex #270 (P1) - `abrirBuscaDefeitos()` sem termo
        // RECONSTROI o modal inteiro: zera o campo #defBusca (perde a busca
        // digitada), empilha uma entrada nova de navegacao e some com a
        // rolagem — o mesmo "perder o lugar" que este ponto quer evitar,
        // so que pela busca em vez da aba. Quando a ficha esta expandida
        // INLINE (excluir de dentro da lista, o caso comum de "limpar
        // varios"), chamo buscarDefeitos() direto: so re-renderiza #defLista
        // com o MESMO termo e aba, sem tocar no resto da tela. Fora da
        // lista (ficha em tela cheia, ex: veio de "foi para a peça #4") nao
        // ha lista pra atualizar - ai sim volta pra busca.
        var _eraInline = fichaInlineId != null && String(fichaInlineId) === String(id);
        if (_eraInline && typeof buscarDefeitos === 'function') buscarDefeitos();
        else if (typeof abrirBuscaDefeitos === 'function') abrirBuscaDefeitos();
      } else if (msg) {
        msg.innerHTML = '<span style="color:#8C1D18;">' + esc((r && r.erro) || 'não consegui excluir') + '</span>';
      }
    } catch (e) {
      if (msg) msg.innerHTML = '<span style="color:#8C1D18;">erro de conexão: ' + esc(e.message) + '</span>';
    } finally {
      window._excluindoDefeito = false;   // b207 - libera pra tentar de novo
      var bts = document.querySelectorAll('#edExcluir button');
      for (var k = 0; k < bts.length; k++) { bts[k].disabled = false; bts[k].style.opacity = ''; }
    }
  };

  async function api(caminho, opcoes) {
    var r = await fetch(BASE + caminho, Object.assign({
      credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    }, opcoes || {}));
    return r.json();
  }

  // ── a janela (uma so, reaproveitada) ───────────────────────────────
  function caixa() {
    var d = document.getElementById('caixaDefeitos');
    if (d) return d;
    // b309 - ⚠️ O ESTILO DO CARD ABERTO, injetado uma vez.
    //
    // [stated 13/09] "A borda pode ser um pouco mais forte e evidente que a
    // dos demais cards, mas sem ficar exagerada."
    //
    // Fica no <style> e nao em concatenacao de string: assim eu ligo e
    // desligo trocando UMA classe, sem remontar a lista — e sem risco de
    // errar aspas no meio do HTML (o que ja derrubou a lista 2x hoje).
    if (!document.getElementById('estiloCardDefeito')) {
      var st = document.createElement('style');
      st.id = 'estiloCardDefeito';
      st.textContent = '.cardDefeito{transition:border-color .15s,box-shadow .15s;}'
        + '.cardDefeito.aberto{'
        // borda inteira, no mesmo vermelho da lateral (que ja e a cor de
        // defeito na tela) — evidente sem virar alarme
        + 'border:2px solid #9E1A1A !important;'
        + 'border-left:5px solid #9E1A1A !important;'
        // a sombra suave separa do fundo branco quando ha varios cards
        + 'box-shadow:0 2px 10px rgba(158,26,26,.18);'
        + '}';
      document.head.appendChild(st);
    }

    d = document.createElement('div');
    d.id = 'caixaDefeitos';
    d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2000;'
      + 'display:none;align-items:center;justify-content:center;padding:12px;';
    d.innerHTML = '<div id="caixaDefeitosCorpo" style="background:#fff;border-radius:14px;'
      + 'width:100%;max-width:1000px;max-height:92vh;overflow:auto;box-shadow:0 12px 40px rgba(0,0,0,.3);"></div>';
    d.addEventListener('click', function (e) { if (e.target === d) fechar(); });
    document.body.appendChild(d);
    return d;
  }
  // b301 - ⚠️ `abrir()` aceita um DESTINO alternativo.
  //
  // [stated 11/09] "quando eu clico pra abrir um defeito, ele avanca o card
  // e sai da tela com todos defeitos (...) tem como (...) so abrir embaixo?"
  //
  // Antes ele sempre trocava a caixa INTEIRA, e o voltar recarregava a
  // lista geral — perdendo a busca digitada e a rolagem. Quem esta triando
  // 10 pecas refaz o caminho 10 vezes.
  //
  // Com um `destino` apontado, o MESMO html da ficha vai pro container
  // dentro do card. ⚠️ Reaproveito a montagem existente em vez de escrever
  // uma segunda: dois HTMLs da mesma coisa garante que um fique pra tras.
  //
  // v4.9x (review do Codex) - o destino ERA uma variavel global zerada no
  // `finally` do primeiro carregamento (`expandirFichaNoCard`). Qualquer
  // recarga POSTERIOR da mesma ficha (retirar peca, corrigir laudo, excluir
  // comentario) achava o destino ja nulo e caia no modal de tela cheia,
  // desfazendo a expansao que acabara de abrir. Agora quem chama `abrir`
  // decide o destino NA HORA (`abrirFichaDefeito` calcula a partir de
  // `fichaInlineId`, que so muda quando o card e explicitamente
  // aberto/fechado) — sem depender de uma variavel que uma chamada anterior
  // podia ter zerado.
  function abrir(html, destino) {
    if (destino) {
      const alvo = document.getElementById(destino);
      if (alvo) {
        alvo.innerHTML = '<div style="border-top:1px solid #eee;margin-top:10px;'
          + 'padding-top:10px;">' + html + '</div>';
        return;
      }
    }
    var d = caixa();
    document.getElementById('caixaDefeitosCorpo').innerHTML = html;
    d.style.display = 'flex';
  }
  function fechar() {
    var d = document.getElementById('caixaDefeitos');
    if (d) d.style.display = 'none';
    selecionados = {};
    pilha = [];
    atual = null;
    fichaInlineId = null;
    fichaBotaoAtual = null;
    // b323 (Codex, P2) - ⚠️ FECHAR NAO CANCELAVA A VARREDURA DE FOTOS.
    //
    // `fechar()` so escondia a caixa; nao tocava em `_fotoToken` nem tirava
    // os cards do DOM. A varredura de `buscarFotosDefeitos` (mais abaixo)
    // continuava pedindo foto por ate 12 rodadas de uma lista que o dono ja
    // fechou. Incrementar aqui usa o MESMO mecanismo de cancelamento que ja
    // existe pra "outra busca comecou" — a rodada em andamento desiste na
    // proxima checagem.
    _fotoToken++;
  }
  window.fecharCaixaDefeitos = fechar;

  // b115 - subtitulo em negrito, escuro e com uma linha embaixo: antes era
  // cinza claro e sumia no meio do conteudo.
  function SUB(txt) {
    return '<div style="font-size:12px;font-weight:800;color:#3a3a44;letter-spacing:.6px;'
      + 'margin:16px 0 7px;padding-bottom:4px;border-bottom:2px solid #eee;">' + txt + '</div>';
  }

  function topo(titulo, extra) {
    return '<div style="position:sticky;top:0;background:var(--marca);color:var(--sobre-marca);padding:12px 16px;'
      + 'display:flex;align-items:center;gap:10px;z-index:2;">'
      // b289 - a seta aparece quando há histórico OU quando dá pra voltar
      // pra uma busca; e agora diz "Voltar" por extenso, porque só a flecha
      // não é óbvia pra quem está no galpão
      + ((pilha.length || (!naRaizBusca && ultimoTermoBusca !== null))
          ? '<button onclick="voltarDefeitos()" title="voltar" style="background:rgba(255,255,255,.2);color:#fff;'
            + 'border:none;border-radius:8px;padding:6px 12px;cursor:pointer;font-size:14px;font-weight:700;">&larr; Voltar</button>'
          : '')
      + '<b style="font-size:16px;flex:1;">' + titulo + '</b>'
      + (extra || '')
      + '<button onclick="fecharCaixaDefeitos()" style="background:rgba(255,255,255,.2);color:#fff;'
      + 'border:none;border-radius:8px;padding:6px 12px;cursor:pointer;">✕ Fechar</button></div>';
  }

  // b289 - DETALHE INLINE. Abre embaixo do card, sem trocar a vista nem
  // piscar a tela. Mostra o essencial pra decidir (foto, defeito, histórico
  // e as peças tiradas); as AÇÕES continuam na ficha completa, que é onde
  // elas sempre estiveram — e o botão pra ela fica aqui dentro.
  // b290 (review do Codex) - visualizador que funciona nas DUAS telas
  window.verFotoDefeito = function (url) {
    if (typeof window.abrirZoomProduto === 'function') return window.abrirZoomProduto(srcSeguro(url));
    if (typeof window.abrirFoto === 'function') return window.abrirFoto(url);
    // b706 (P1-01) - so abre endereco https: `window.open('javascript:…')` executaria o que estiver gravado
    var u = srcSeguro(url); if (u) window.open(u, '_blank', 'noopener');
  };
  // b706 (P1-01, auditoria do Codex) - A FOTO E DADO. As miniaturas saiam com um onclick chamando
  // verFotoDefeito('<url escapada em HTML>'): o parser HTML DESFAZ o escape antes de entregar ao JS, entao uma
  // URL com aspa simples fechava a string e o resto virava codigo. Agora a URL vai em `data-foto-defeito`
  // e o clique e por delegacao — nenhum JS montado como texto.
  document.addEventListener('click', function (ev) {
    var img = ev.target && ev.target.closest ? ev.target.closest('img[data-foto-defeito]') : null;
    if (!img) return;
    ev.stopPropagation();
    window.verFotoDefeito(img.getAttribute('data-foto-defeito'));
  });

  // b290 (review do Codex) - um TOKEN por abertura: fechar e reabrir rapido
  // disparava duas buscas pro mesmo lugar, e a PRIMEIRA (mais lenta, as vezes
  // um erro) repintava por cima do resultado bom da segunda.
  var tokenDetalhe = {};

  window.alternarDetalheDefeito = async function (id) {
    var cx = document.getElementById('detdef-' + id);
    if (!cx) return;
    if (cx.style.display !== 'none') { cx.style.display = 'none'; cx.innerHTML = ''; tokenDetalhe[id] = (tokenDetalhe[id] || 0) + 1; return; }
    var meu = tokenDetalhe[id] = (tokenDetalhe[id] || 0) + 1;
    cx.style.display = '';
    cx.innerHTML = '<div style="border:1px solid #e4dcf1;border-top:none;border-radius:0 0 9px 9px;'
      + 'padding:10px 12px;font-size:12.5px;color:#888;">carregando…</div>';
    var d;
    try { d = await api('/api/defeitos/ficha/' + encodeURIComponent(id)); }
    catch (e) { d = { ok: false, erro: 'falha de conexao' }; }
    if (meu !== tokenDetalhe[id]) return;                        // b290 - chegou tarde
    if (!cx.parentNode || cx.style.display === 'none') return;   // fechou enquanto carregava
    if (!d || !d.ok) {
      cx.innerHTML = '<div style="border:1px solid #e4dcf1;border-top:none;border-radius:0 0 9px 9px;'
        + 'padding:10px 12px;font-size:12.5px;color:#8C1D18;">' + esc((d && d.erro) || 'não consegui abrir') + '</div>';
      return;
    }
    var it = d.item || {}, fotos = d.fotos || [], com = d.comentarios || [], pec = d.pecas_retiradas || [];
    var linha = function (t, v) {
      return '<div style="font-size:12.5px;margin-top:3px;"><span style="color:#777;">' + t + ':</span> ' + v + '</div>';
    };
    cx.innerHTML = '<div style="border:1px solid #e4dcf1;border-top:none;border-radius:0 0 9px 9px;'
      + 'background:#faf9fd;padding:12px;">'
      + (fotos.length
          ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:9px;">'
            + fotos.slice(0, 6).map(function (f) {
                // b290 (review do Codex) - `abrirZoomProduto` so existe no index;
                // no painel ha `abrirFoto`. Sem cobrir os dois, o clique
                // mostrava cursor de zoom e nao fazia nada. Ultimo recurso:
                // abrir a imagem numa aba.
                // b291 (review do Codex) - no painel o bucket pode ser PRIVADO e
                // todas as fotos passam por `srcFoto()`; sem isso a miniatura
                // vinha quebrada so aqui.
                var uf = srcSeguro(f.url || f);
                return '<img src="' + esc(uf) + '" style="width:74px;height:74px;object-fit:cover;'
                  + 'border-radius:8px;border:1px solid #e4dcf1;cursor:zoom-in;" '
                  + 'data-foto-defeito="' + esc(f.url || f) + '">';
              }).join('') + '</div>'
          : '')
      + linha('Situação', esc(it.situacao || 'com defeito'))
      + linha('Quantidade', esc(it.quantidade || 1) + ' peça(s)')
      + (it.criado_em ? linha('Registrado em', esc(new Date(it.criado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }))) : '')
      // b290 (review do Codex) - o servidor manda `item.quem` (defeitos-ciclo-AMB);
      // `funcionario` nunca existiu, entao a linha jamais aparecia
      + (it.quem ? linha('Por', esc(it.quem)) : '')
      + (com.length
          ? '<div style="margin-top:9px;font-size:12px;font-weight:800;color:#3a3a44;">HISTÓRICO (' + com.length + ')</div>'
            + com.slice(-3).map(function (c) {
                return '<div style="font-size:12.5px;color:#444;border-left:2px solid #d6cff0;padding-left:8px;margin-top:5px;">'
                  + esc(capitalizar(String(c.texto || ''))) + '</div>';
              }).join('')
            + (com.length > 3 ? '<div style="font-size:11.5px;color:#888;margin-top:4px;">…e mais ' + (com.length - 3) + ' na ficha</div>' : '')
          : '')
      + (pec.length ? '<div style="margin-top:9px;font-size:12.5px;color:#555;">🔩 ' + pec.length + ' peça(s) já retirada(s) desta</div>' : '')
      + '<div style="margin-top:11px;display:flex;gap:7px;flex-wrap:wrap;">'
      + '<button type="button" onclick="event.stopPropagation();abrirFichaDefeito(\'' + esc(id) + '\')" '
      + 'style="background:var(--marca);color:var(--sobre-marca);border:none;border-radius:8px;padding:8px 14px;font-size:12.5px;'
      + 'font-weight:700;cursor:pointer;">📂 Abrir ficha completa (ações)</button>'
      + '<button type="button" onclick="event.stopPropagation();alternarDetalheDefeito(\'' + esc(id) + '\')" '
      + 'style="background:#fff;color:#777;border:1px solid #ccc;border-radius:8px;padding:8px 14px;'
      + 'font-size:12.5px;cursor:pointer;">fechar detalhe</button>'
      + '</div></div>';
  };

  // ── 1) BUSCA ───────────────────────────────────────────────────────
  window.abrirBuscaDefeitos = function (termo, voltando) {
    registrar('busca', termo, voltando);
    // b290 - quem tem o termo e a busca em si (ver buscarDefeitos); aqui so
    // registramos que a busca e um destino valido
    if (termo !== undefined && termo !== null) ultimoTermoBusca = termo;
    // b291 (review do Codex) - a BUSCA e a raiz da navegacao: estando nela com
    // a pilha vazia, o Voltar nao teria destino (reabriria ela mesma). Marca a
    // vista atual pra o cabecalho esconder o botao nesse caso.
    naRaizBusca = true;
    // b128 - abriu, entao ele ja viu: o aviso do botao zera
    if (typeof window.marcarDefeitosVistos === 'function') window.marcarDefeitosVistos();
    abrir(topo('🔧 Estoque de Defeitos',
      euSouAdmin ? '<button onclick="abrirFilaPedidos()" style="background:rgba(255,255,255,.2);color:#fff;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;">📥 Solicitações</button>' : '')
      + '<div style="padding:14px;">'
      + '<div style="display:flex;gap:7px;margin-bottom:12px;">'
      // Codex #493: id proprio — o index-AMB.html ja tem um #defBusca (o do Lancar defeito)
      + '<input id="defBuscaLista" placeholder="SKU, EAN, localização, produto ou o número da peça (ex: peça 4)"'
      + ' style="flex:1;height:42px;font-size:14px;padding:0 12px;border:1px solid #ddd;border-radius:9px;">'
      + '<button onclick="buscarDefeitos()" style="background:var(--marca);color:var(--sobre-marca);border:none;border-radius:9px;padding:0 18px;font-weight:700;cursor:pointer;">Buscar</button>'
      + '</div>'
      // b208 (review do Codex) - AS ABAS NUNCA APARECIAM: `pintarAbas` procura
      // por #defAbas e o elemento nao existia em lugar nenhum do HTML. Era
      // isso que o Diego via como "não achei a abinha dos excluídos" — nao
      // era a aba errada, era a barra inteira faltando.
      + '<div id="defAbas" style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:12px;"></div>'
      + '<div id="defLista"><div style="color:#888;font-size:13px;">Digite e busque, ou veja os últimos abaixo.</div></div></div>');
    var i = document.getElementById('defBuscaLista');
    if (i) {
      i.value = termo || '';
      i.addEventListener('keydown', function (e) { if (e.key === 'Enter') buscarDefeitos(); });
      i.focus();
    }
    buscarDefeitos();
  };

  window.buscarDefeitos = async function () {
    var el = document.getElementById('defLista');
    if (!el) return;
    var q = (document.getElementById('defBuscaLista') || {}).value || '';
    // b290 (review do Codex) - o termo REAL mora aqui. Todos os pontos do
    // repo chamam `abrirBuscaDefeitos()` SEM argumento, entao guardar o
    // parametro daquela funcao nunca dava um destino utilizavel e o botao
    // Voltar continuava sumido — a correcao da b289 nao chegava a valer.
    ultimoTermoBusca = q;
    // b209 (review do Codex) - com as abas visiveis da pra trocar de aba
    // antes da resposta anterior chegar; sem o token, a resposta LENTA da
    // aba antiga repintava por cima (aba Excluídos acesa mostrando peças
    // com defeito).
    var meuToken = (window._buscaDefToken = (window._buscaDefToken || 0) + 1);
    var minhaAba = abaAtual;
    // v4.9x (review do Codex) - a lista vai ser REFEITA: qualquer ficha
    // expandida inline pertence a um card que esta prestes a sumir. Sem
    // isso, `fichaInlineId` continuava apontando pro id antigo e o PROXIMO
    // clique em "Abrir dados da peça" (num card novo, fechado) achava que
    // ja havia uma aberta e se comportava como se fosse fechar/repintar.
    fichaInlineId = null;
    fichaBotaoAtual = null;
    _geracaoFicha++;   // Codex #493: ficha ainda carregando num card que vai sumir nao pinta mais nada
    el.innerHTML = '<div style="color:#888;font-size:13px;">procurando...</div>';
    try {
      var d = await api('/api/defeitos/lista?q=' + encodeURIComponent(q.trim())
        + '&estado=' + encodeURIComponent(minhaAba));
      if (meuToken !== window._buscaDefToken) return;   // b209 - chegou tarde
      var itens = d.itens || [];
      pintarAbas(d.contagem || {});
      // b303 - ⚠️ (apontamento do Codex #260) PRECISA VIVER AQUI FORA.
      //
      // Estava declarado com `var` DENTRO do `if (!d.ok || !itens.length)`
      // logo abaixo. `var` e funcao-scoped, entao o nome existia no resto da
      // funcao (inclusive no ramo "achou resultado", b302) — mas so GANHAVA
      // VALOR quando aquele if executava. Como os dois ramos sao mutuamente
      // exclusivos (o if termina em `return`), no ramo "achou resultado"
      // `termoBusca` ficava `undefined` pra sempre: `podeLancarOutra`
      // (b302) nunca era verdadeiro, e o botao "Lançar OUTRA peça" —
      // construido EXATAMENTE pro caso "SKU com resultado" — nunca aparecia.
      // O proprio caso que motivou o b302 nao era resolvido por ele.
      var termoBusca = String(q || '').trim();
      if (!d.ok || !itens.length) {
        // b283 - ⚠️ "NADA ENCONTRADO" NAO PODE SER BECO SEM SAIDA.
        //
        // CASO REAL (11/09): o dono foi LANCAR um defeito do SKU LV-ASH-4.
        // Buscou aqui, leu "nada encontrado" — que estava CERTO, nao ha
        // defeito desse SKU — e o caminho morria. Ele teria que fechar,
        // abrir "Lancar Defeito" e digitar o SKU de novo.
        //
        // A tela SABIA o SKU e nao oferecia nada. Quem busca um SKU sem
        // defeito quase sempre quer lancar um.
        // b288 - ⚠️ O BOTAO SO NASCE ONDE O LANCADOR EXISTE.
        //
        // Apontamento do Codex no #238: este arquivo e carregado tanto pela
        // TRIAGEM (index.html, que declara e expoe `window.abrirModalDefeito`)
        // quanto pelo PAINEL ADMIN (painel-devolucoes.html, que NAO tem essa
        // funcao nem o modal). Antes o botao "➕ Lançar defeito" aparecia nas
        // duas telas e, no painel admin, o clique SEMPRE ca[i]a no catch —
        // um CTA morto por design.
        //
        // Confiro a disponibilidade AQUI, antes de montar o HTML, e so
        // ofereco o botao onde ele de fato funciona. Isso bate com o
        // proprio proposito do arquivo (comentario do topo): "monta o
        // proprio HTML e nao depende de nada estar na pagina".
        var lancadorDisponivel = termoBusca && !d.erro
          && typeof window.abrirModalDefeito === 'function';

        // b288 - ⚠️ NO PAINEL, O BOTAO LEVA PRA TRIAGEM EM VEZ DE SUMIR.
        //
        // CASO REAL (11/09): o dono buscou LV-ASH-4 e o botao SUMIU. Estava
        // certo — ele estava no `painel-devolucoes.html`, que nao tem o
        // modal de lançamento. Mas sumir nao o ajuda: ele quer lançar o
        // defeito, e a tela sabe o SKU.
        //
        // ⚠️ E EU PASSEI 5 RODADAS assumindo que ele estava na TRIAGEM, sem
        // perguntar de qual tela. A URL estava no print desde o comeco.
        //
        // Aqui o botao vira LINK pra triagem, levando o SKU na querystring.
        // Caminho mais longo que o modal, mas e um caminho — e o dono nao
        // fica sem saida.
        var semLancadorAqui = termoBusca && !d.erro && !lancadorDisponivel;
        // b285 - ⚠️ UMA FRASE SO, E QUE NAO PARECA FALHA.
        //
        // [stated] "ta dizendo nao encontrado o SKU, erro ai seu d novo"
        //
        // A tela dizia "nada encontrado." e LOGO ABAIXO "Esse SKU ainda nao
        // tem defeito registrado" — duas frases pro mesmo fato, e a
        // primeira soa como BUSCA QUEBRADA. O dono leu como erro meu.
        //
        // Agora: com termo buscado, a frase diz o que de fato aconteceu
        // (esse SKU nao tem defeito) em vez do generico "nada encontrado".
        // Sem termo, ou com erro, mantem o texto neutro.
        el.innerHTML = (d.erro
            ? '<div style="color:#b00;font-size:13px;">⚠️ a busca falhou ('
              + esc(d.erro) + ') — tente de novo.</div>'
            : (String(q || '').trim()
              ? '<div style="color:#555;font-size:14px;">Nenhum defeito registrado para '
                + '<b>' + esc(String(q).trim()) + '</b>.</div>'
              : '<div style="color:#888;font-size:13px;">nada encontrado.</div>'))
          + (lancadorDisponivel
            ? '<div style="margin-top:10px;">'
              + '<button class="btn" id="btnLancarDoVazio" style="padding:10px 14px;">'
              + '➕ Lançar defeito para <b>' + esc(termoBusca) + '</b></button>'
              + '<div style="font-size:12px;color:#888;margin-top:6px;">'
              + 'Abre o lançamento já com esse SKU.</div></div>'
            : '')
          + (semLancadorAqui
            ? '<div style="margin-top:10px;">'
              + '<a class="btn" style="padding:10px 14px; display:inline-block;'
              + ' text-decoration:none;" href="/index.html?lancarDefeito='
              + encodeURIComponent(termoBusca) + '">'
              + '➕ Lançar defeito para <b>' + esc(termoBusca) + '</b></a>'
              + '<div style="font-size:12px;color:#888;margin-top:6px;">'
              + 'Abre a tela de Triagem, que é onde o lançamento acontece.</div></div>'
            : '');

        // b286 - ⚠️ EVENTO LIGADO NO CODIGO, NAO `onclick` EM TEXTO.
        //
        // O botao anterior montava o codigo dentro de `onclick="..."`. O
        // HTML saia certo (testei o gerado com `new Function`), mas o dono
        // clicava, o card sumia e o modal nao abria — TRES vezes seguidas,
        // inclusive depois de Ctrl+F5 com a mensagem nova ja na tela.
        //
        // Com `onclick` em texto, qualquer erro dentro da funcao vira um
        // silencio: a caixa ja fechou e nao sobra nada na tela. Ligando
        // aqui eu ENXERGO o erro e mostro pro dono, em vez de ele ficar
        // olhando tela vazia e me avisar de novo.
        //
        // ⚠️ E ABRO O MODAL ANTES DE FECHAR A CAIXA: na ordem anterior, se
        // o modal falhasse, a caixa ja estava fechada. Assim, se algo der
        // errado, ele continua vendo a lista de onde veio.
        if (lancadorDisponivel) {
          const btn = document.getElementById('btnLancarDoVazio');
          // b287 - ⚠️ POR `window.`, PORQUE ESTE ARQUIVO E UMA IIFE.
          //
          // Este arquivo inteiro vive dentro de `(function () { ... })()`
          // (linha 18), e `abrirModalDefeito` mora num `<script>` inline do
          // index.html. `window.abrirModalDefeito` alcanca de qualquer
          // escopo — e por isso que o `fecharCaixaDefeitos` funcionava: ele
          // e exposto com `window.fecharCaixaDefeitos = fechar`.
          if (btn) btn.onclick = function () {
            try {
              // b288 - o `if` acima ja garantiu que o lancador existe nesta
              // tela; o `typeof` aqui e so pra nao chamar algo que sumiu
              // do window entre o render e o clique.
              const abrir = window.abrirModalDefeito;
              if (typeof abrir !== 'function') {
                throw new Error('a tela de lançamento não está disponível agora');
              }
              abrir(termoBusca);
              // so fecha DEPOIS que o modal abriu
              if (typeof window.fecharCaixaDefeitos === 'function') window.fecharCaixaDefeitos();
            } catch (err) {
              // ⚠️ o erro vai pra TELA, nao so pro console: o dono estava
              // vendo tela vazia e tendo que me avisar
              btn.insertAdjacentHTML('afterend',
                '<div style="margin-top:8px;color:#b00;font-size:13px;">'
                + '⚠️ nao consegui abrir o lançamento: ' + esc(err.message)
                + '<br>Usa o botao "➕ Lançar Defeito" no topo da tela.</div>');
              console.error('[DEFEITOS] abrir lancamento falhou:', err);
            }
          };
        }
        return;
      }
      var aviso = d.via_ean
        ? '<div style="background:#E6F1FB;color:#0C447C;border-radius:8px;padding:8px 11px;font-size:12.5px;margin-bottom:8px;">'
          + 'EAN ' + esc(d.via_ean.ean) + ' &rarr; SKU <b>' + esc(d.via_ean.sku) + '</b></div>'
        : '';
      // b110 - cada linha ganha a FOTO do produto (igual no "lancar
      // defeito") e mostra o DEFEITO sempre: quando nao ha descricao, diz
      // isso em vez de deixar um espaco vazio - que era o que fazia
      // parecer que o sistema tinha perdido a informacao.
      el.innerHTML = aviso + itens.map(function (it, i) {
        var sku = it.sku || '-';
        var laudo = String(it.laudo || '').trim();
        var selo = it.situacao === 'recuperado'
          ? '<span style="background:#E1F5EE;color:#0F6E56;border-radius:5px;padding:2px 8px;font-size:11.5px;font-weight:700;">RECUPERADA</span>'
          : (it.situacao === 'descartado'
              ? '<span style="background:#eee;color:#555;border-radius:5px;padding:2px 8px;font-size:11.5px;font-weight:700;">DESCARTADA</span>'
              : '');
        // v4.9x (review do Codex) - o onclick que abre a ficha envolvia o
        // CARD INTEIRO, inclusive a area onde a ficha expande. Sem parar a
        // propagacao, qualquer clique dentro da ficha aberta (focar um
        // campo, um botao de acao) borbulhava ate aqui e reabria a ficha
        // cheia por cima, descartando o contexto que a expansao inline
        // existe pra preservar. Agora o onclick fica so na linha
        // foto+resumo (o que de fato deve abrir a ficha); a area da ficha
        // expandida vive FORA dela, como irma, entao clique nela nunca
        // borbulha pra este onclick.
        // b309 - ⚠️ O CARD ABERTO GANHA BORDA INTEIRA.
        //
        // [stated 13/09] "quero que todo o card correspondente fique
        // destacado com uma borda ao redor do retângulo inteiro, e não apenas
        // com o destaque na lateral esquerda (...) Isso vai facilitar bastante
        // a leitura quando houver vários produtos na mesma tela."
        //
        // Com a ficha expandindo DENTRO do card, sem isso nao da pra saber a
        // qual produto pertencem as informacoes abaixo — ainda mais com varios
        // defeitos na tela.
        //
        // A classe `cardDefeito` e o id deixam o destaque ser ligado/desligado
        // sem remontar a lista. O estilo forte vive no <style> (b309), pra nao
        // ficar costurado em concatenacao de string.
        return '<div class="cardDefeito" id="card-' + esc(it.id) + '" '
          + 'style="border:1px solid #eee;border-left:4px solid #9E1A1A;border-radius:9px;padding:10px 12px;'
          + 'margin-bottom:7px;">'
          // b308 - ⚠️ UM CAMINHO SO: o clique no card TAMBEM expande.
          //
          // [stated 13/09] "tá rolando esses 2 modos de entrar, um qdo
          // clico em abrir detalhes, e outro qdo clico fora, mas ainda em
          // cima do defeito, que muda a tela do card (...) o ideal é eu
          // clicar pra abrir detalhes, já ver e resolver tudo ali"
          //
          // O clique no card chamava `abrirFichaDefeito`, que TROCA a tela
          // — e so nela aparecia o botao de excluir. Entao havia duas
          // fichas diferentes pro mesmo defeito, com botoes diferentes, e o
          // dono caia numa ou na outra sem saber por que.
          + '<div onclick="expandirFichaNoCard(\'' + esc(it.id) + '\')" '
          + 'style="cursor:pointer;display:flex;gap:12px;align-items:flex-start;">'
          + '<div id="fotodef-' + i + '" data-sku="' + esc(sku) + '" '
          + 'style="width:84px;height:84px;flex:0 0 auto;border-radius:9px;background:#f2f2f7;'
          + 'border:1px solid #e4dcf1;display:flex;align-items:center;justify-content:center;font-size:26px;color:#bbb;">📦</div>'
          + '<div style="flex:1;min-width:0;">'
          + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">'
          + '<b style="font-size:13.5px;">📍 ' + esc(it.localizacao || 'sem local') + '</b>'
          + '<span style="background:#3C3489;color:#fff;border-radius:6px;padding:3px 10px;font-size:13px;font-weight:800;letter-spacing:.3px;">PEÇA #' + esc(it.id) + '</span>'
          + '<code style="background:#f2f2f7;border-radius:5px;padding:1px 7px;font-size:12px;">' + esc(sku) + '</code>'
          + selo
          + '<span style="margin-left:auto;background:#FBEAE8;color:#8C1D18;border-radius:11px;padding:1px 9px;font-size:11.5px;">'
          + esc(it.quantidade || 1) + ' peça(s)</span></div>'
          + '<div style="font-size:13px;margin-top:4px;font-weight:600;">' + esc(it.titulo || '') + '</div>'
          + (laudo
              ? '<div style="font-size:12.5px;color:#8C1D18;background:#FBEAE8;border-radius:7px;padding:5px 9px;margin-top:6px;">🔧 ' + esc(capitalizar(laudo)) + '</div>'
              : '<div style="font-size:12px;color:#999;margin-top:6px;font-style:italic;">Sem descrição do defeito '
              + '<a href="#" onclick="event.preventDefault();event.stopPropagation();escreverLaudoDireto(' + JSON.stringify(String(it.id)).replace(/"/g, '&quot;') + ')" '
              + 'style="color:#1565c0;font-weight:700;font-style:normal;text-decoration:none;">✏️ escrever a descrição</a></div>')
          + (it.tem_fotos ? '<div style="font-size:11.5px;color:#777;margin-top:4px;">📷 ' + it.tem_fotos + ' foto(s)</div>' : '')
          // b211 (pedido do Diego: "a pessoa tem q ter bola de cristal pra saber
          // q pode clicar. tudo q puder clicar, faz um botão") - o card inteiro
          // ja abria a ficha, mas nada dizia isso. Agora tem BOTAO explicito;
          // o clique no card continua funcionando pra quem ja conhece.
          + '<div style="margin-top:8px;">'
          + '<button type="button" onclick="event.stopPropagation();expandirFichaNoCard(\'' + esc(it.id) + '\', this)" '
          + 'style="background:var(--marca);color:var(--sobre-marca);border:none;border-radius:8px;padding:8px 15px;'
          + 'font-size:13px;font-weight:700;cursor:pointer;">📂 Abrir dados da peça</button></div>'
          + '</div>'
          + '</div>'
          // b301 - ⚠️ a ficha abre AQUI, embaixo do card.
          //
          // [stated 11/09] "quando eu clico pra abrir um defeito, ele avanca
          // o card e sai da tela com todos defeitos (...) tem como ao inves
          // de avancar pra um tipo de outro card, so abrir embaixo?"
          //
          // Antes a ficha SUBSTITUIA a lista inteira, e o voltar trazia de
          // volta a lista GERAL — perdendo a busca e a rolagem. Agora ela
          // expande no proprio card: o estoquista nao perde o contexto.
          //
          // v4.9x (review do Codex) - dois bugs aqui: (1) o id era montado
          // com `+ esc(x.id) +` DENTRO de uma string de aspas simples — isso
          // nao concatena nada, vira o texto LITERAL `id="ficha-" +
          // esc(x.id) + ""` no HTML, entao nenhum elemento tinha o id que
          // `expandirFichaNoCard` procura. (2) `x` nao existe neste escopo
          // (o parametro do map e `it`) — na triagem, onde nao ha `x`
          // global nenhum, isso jogava um ReferenceError que o catch de
          // fora pegava e trocava a lista inteira por "erro ao buscar".
          // (3) este container vivia DENTRO da linha `display:flex` de
          // foto+resumo; expandido, ele entrava na mesma fileira horizontal
          // em vez de abrir embaixo. Agora ele e irmao dessa linha, dentro
          // do card (que nao e mais flex), abrindo abaixo em largura cheia.
          + '<div class="fichaNoCard" id="ficha-' + esc(it.id) + '" style="display:none;"></div>'
          + '</div>';
      }).join('');

      // b302 - ⚠️ LANÇAR OUTRA PECA DO MESMO SKU, MESMO COM RESULTADO.
      //
      // [stated 11/09] "esse eu inseri o defeito aquela hora, salvou tudo
      // OK! (...) eu tenho outro produto desse no estoque LV-ASH-4 e tenho q
      // adicionar uma segunda peça com defeito. Nao aparece o botao"
      //
      // ⚠️ O BOTAO SO EXISTIA NO CAMINHO DO VAZIO. Mas ter um defeito
      // registrado NAO IMPEDE ter outro — sao PECAS FISICAS diferentes, e no
      // galpao isso e comum: chega uma segunda unidade quebrada do mesmo
      // produto.
      //
      // O jeito antigo obrigava a fechar a caixa, abrir "Lançar Defeito" no
      // topo e digitar o SKU de novo — que e exatamente o atalho que a gente
      // veio construir.
      //
      // 📌 Uso `window.abrirModalDefeito` porque este arquivo e uma IIFE (a
      // licao da b287), e so mostro onde o modal EXISTE (a b287.1: no painel
      // admin nao existe).
      //
      // b303 - ⚠️ (apontamento do Codex #260) `termoBusca` NAO E SEMPRE UM
      // SKU. `/api/defeitos/lista` (lib/defeitos-ciclo.js) tambem acha por
      // numero da peca ("peça 4"), NF ou localizacao — nesses casos o termo
      // digitado nao existe como SKU, e `/api/produtos/buscar` (que o modal
      // usa pra procurar o produto) so busca por SKU/EAN/nome. Passar o
      // termo bruto podia abrir o modal buscando algo que nao e produto
      // nenhum. Uso o SKU DE FATO retornado nos itens, e so ofereco o atalho
      // quando todos os itens achados sao do MESMO SKU — com termo ambiguo
      // (varios SKUs na lista) nao da pra saber qual e "a mesma peça".
      var skusAchados = itens.reduce(function (acc, it) {
        if (it.sku && acc.indexOf(it.sku) === -1) acc.push(it.sku);
        return acc;
      }, []);
      var skuLancarOutra = skusAchados.length === 1 ? skusAchados[0] : null;
      var podeLancarOutra = skuLancarOutra
        && typeof window.abrirModalDefeito === 'function';
      if (podeLancarOutra) {
        el.innerHTML += '<div style="margin-top:14px;padding-top:12px;'
          + 'border-top:1px solid #eee;">'
          + '<button type="button" id="btnLancarOutra" class="btn" '
          + 'style="padding:10px 14px;">'
          + '➕ Lançar OUTRA peça de <b>' + esc(skuLancarOutra) + '</b></button>'
          + '<div style="font-size:12px;color:#888;margin-top:6px;">'
          + 'Chegou mais uma unidade com defeito? Cada peça é um registro.'
          + '</div></div>';
        var btnOutra = document.getElementById('btnLancarOutra');
        if (btnOutra) btnOutra.onclick = function () {
          try {
            window.abrirModalDefeito(skuLancarOutra);
            // b303 - ⚠️ (apontamento do Codex #260) SO FECHA A CAIXA DEPOIS
            // DE ABRIR O MODAL, E POR ISSO PRECISA FECHAR. `#caixaDefeitos`
            // (esta busca) tem z-index 2000 de proposito, pra ficar por cima
            // de tudo enquanto o dono busca; `#modalDefeito` tem z-index
            // 1000. Sem fechar a caixa, o modal abre por TRAS dela — visualmente
            // identico a nao ter feito nada. Mesma ordem do btnLancarDoVazio
            // (b286, linhas acima): abre primeiro, fecha so se abriu.
            if (typeof window.fecharCaixaDefeitos === 'function') window.fecharCaixaDefeitos();
          } catch (err) {
            // ⚠️ o erro vai pra TELA: o dono ficou 3 rodadas olhando tela
            // vazia quando isto falhou silenciosamente (b286)
            btnOutra.insertAdjacentHTML('afterend',
              '<div style="margin-top:8px;color:#b00;font-size:13px;">'
              + '⚠️ nao consegui abrir: ' + esc(err.message) + '</div>');
            console.error('[DEFEITOS] lançar outra falhou:', err);
          }
        };
      }
      buscarFotosDefeitos(itens, el);
    } catch (e) {
      el.innerHTML = '<div style="color:#c62828;font-size:13px;">erro ao buscar</div>';
    }
  };

  /**
   * b110 - Busca a foto de cada linha DEPOIS que a lista ja apareceu. A
   * rota /api/produto/imagem aceita o SKU e cacheia no servidor, entao a
   * segunda consulta do mesmo produto e instantanea. Uma de cada vez com
   * pausa: sao chamadas ao Bling.
   */
  // ⚠️ b321.1: numera cada varredura de fotos, pra uma nova cancelar a
  // anterior (o dono fecha a caixa ou busca outra coisa no meio)
  var _fotoToken = 0;
  // Codex #493: a busca de fotos fica a da AMB (12 por vez) — a rota de foto da Girassol/AMB nao tem o modo 'sem Bling'
  // da GOOD, e a versao da GOOD consultaria ate 60 SKUs no Bling de uma vez
// 14/10 - DUAS ESTRATEGIAS DE FOTO, escolhidas pela pagina (a ficha e a mesma nas 3 empresas):
  //  - window.FOTO_SEM_BLING = true (GOOD): a rota de foto tem o modo 'sem Bling' e um indice com worker — a tela pede
  //    sem gastar cota e espera o worker (a versao que a GOOD sempre usou);
  //  - sem a marca (Girassol/AMB): a rota delas nao tem esse modo — 12 por rodada, com o Bling (Codex #493).
  function buscarFotosDefeitos(itens, listaEl) {
    return window.FOTO_SEM_BLING ? buscarFotosDefeitosSemBling(itens, listaEl) : buscarFotosDefeitosComBling(itens, listaEl);
  }
  async function buscarFotosDefeitosComBling(itens) {
    for (var i = 0; i < itens.length && i < 12; i++) {
      var cx = document.getElementById('fotodef-' + i);
      if (!cx || !cx.dataset.sku || cx.dataset.sku === '-') continue;
      try {
        var d = await api('/api/produto/imagem/' + encodeURIComponent(cx.dataset.sku));
        if (d && d.ok && d.imagem) {
          cx.outerHTML = '<img src="' + esc(d.imagem) + '" alt="" '
            + 'onclick="event.stopPropagation();window.open(this.src,\'_blank\')" '
            + 'onerror="this.style.display=\'none\'" '
            + 'style="width:84px;height:84px;flex:0 0 auto;border-radius:9px;object-fit:contain;'
            + 'background:#fff;border:1px solid #e4dcf1;cursor:zoom-in;">';
        }
      } catch (e) { /* sem foto nao atrapalha */ }
      await new Promise(function (r) { setTimeout(r, 140); });
    }
  }

  async function buscarFotosDefeitosSemBling(itens, listaEl) {
    // b320 - ⚠️ O TETO DE 12 DEIXAVA 34 CARDS SEM PEDIR FOTO.
    //
    // [stated 13/09] "ainda sem imagens", com ~70% dos cards no
    // placeholder. A lista tem 46 pecas e este laco parava no 12o — os
    // outros 34 NUNCA chamavam a rota.
    //
    // 📌 E FOI O QUE ME ENGANOU O DIA TODO: os primeiros cards tinham foto
    // (ja estavam no cache do servidor), entao parecia que a busca
    // funcionava e o problema era o indice ou o Bling. Eu media o indice,
    // media a rota — os dois certos — e nao olhava o LACO da tela.
    //
    // ⚠️ O teto existia porque cada foto era uma chamada ao BLING. Agora
    // a rota resolve pelo INDICE LOCAL (b315), que nao gasta cota: da pra
    // pedir todas. Mantenho um teto alto so pra nao disparar centenas de
    // requisicoes de uma vez numa lista gigante.
    var TETO_FOTOS = 60;
    // revisao Codex #278 (P1): quando o item NAO esta no indice (frio ou
    // sem `imagem`), a rota cai num fallback ao Bling com ate 4 chamadas
    // SEM limite. Isso valia pro teto antigo de 12; abrir pra 60 sem
    // limite podia gastar ~5x mais cota, disputando com a bipagem.
    // Mantenho o orcamento de Bling nos primeiros 12 (igual antes) e peco
    // `semBling=1` pro resto - eles so ganham foto se ja estiver no indice.
    // b321 - ⚠️ UMA CONSULTA POR CARD ERA UMA CORRIDA.
    //
    // [stated 13/09] "algumas ainda sem aparecer" — depois de eu ter
    // consertado o indice, o teto de 12 e a rota.
    //
    // ⚠️ DIAGNOSTICO DO CODEX, e ele achou o que me faltava: a tela pedia a
    // foto UMA VEZ. Se o indice ainda nao tinha aquele produto, a rota
    // avisava o worker — mas a resposta VAZIA ficava no card PRA SEMPRE.
    // A foto chegava 2s depois e ninguem voltava pra buscar.
    //
    // Agora faz RODADAS: volta nos placeholders que faltam ate todos terem
    // foto ou acabarem as tentativas. Todas com `semBling` — a rota so
    // prioriza o worker serial, sem abrir chamada ao Bling por card.
    // ⚠️ b321.1 (Codex, P2) - AS RODADAS PARAM SE A TELA FECHAR.
    //
    // Sao 12 rodadas x ate 60 cards. Se o dono fechar o modal ou fizer
    // outra busca no meio, isto continuaria pedindo foto de uma lista que
    // nao esta mais na tela — gastando requisicao e, pior, podendo pintar
    // foto em card de OUTRA busca.
    //
    // Cada chamada do buscarFotosDefeitos ganha um numero; se outro comecar
    // (ou a caixa fechar), o antigo desiste na proxima volta.
    _fotoToken++;
    var meuToken = _fotoToken;
    var MAX_RODADAS = 12;
    for (var rodada = 0; rodada < MAX_RODADAS; rodada++) {
      // ⚠️ desisto se outra busca comecou ou a caixa fechou
      if (meuToken !== _fotoToken) return;
      // ⚠️ b323 (Codex #280, P1) - O SENTINELA ERA UM PLACEHOLDER QUE SOME
      // AO DAR CERTO.
      //
      // O conserto anterior (b322) checava `fotodef-0` e `fotodef-1` pra
      // saber se a lista ainda esta na tela. Mas quando a foto CHEGA,
      // `cx.outerHTML` troca o placeholder por um `<img>` sem esse id — os
      // dois primeiros cards com foto faziam este `if` dar verdadeiro (os
      // dois sumiram) e abortar a varredura na 2a rodada, mesmo com o card
      // 3 em diante ainda esperando foto.
      //
      // Uso `listaEl` (o `#defLista` desta busca) como sentinela: ele so
      // sai do DOM quando a lista inteira e substituida (nova busca,
      // ficha em tela cheia por cima) — nao quando UM card ganha foto.
      // `fechar()` agora incrementa `_fotoToken` (b323, P2) pra cobrir o
      // caso de o dono so fechar a caixa sem iniciar outra busca, ja que
      // `listaEl` continua no DOM (so escondido) nesse caso.
      if (!document.body.contains(listaEl)) return;
      var faltando = 0;
      for (var i = 0; i < itens.length && i < TETO_FOTOS; i++) {
        // ⚠️ b321.3 (Codex, P2) - CONFERE DENTRO DA RODADA TAMBEM.
        //
        // A checagem so no inicio de cada rodada nao basta: se o dono fechar
        // a caixa no MEIO, esta rodada ainda faria ate 60 pedidos seriais —
        // e podia pintar foto em card de outra busca.
        if (meuToken !== _fotoToken) return;
        var cx = document.getElementById('fotodef-' + i);
        if (!cx || !cx.dataset.sku || cx.dataset.sku === '-') continue;
        faltando++;
        try {
          // ⚠️ b323 - OS PRIMEIROS VOLTAM A PODER USAR O BLING.
          //
          // [stated 13/09] "nenhuma imagem d novo".
          //
          // O dado que fechou: a MESMA chave responde
          //   sem `semBling`  -> {"imagem":"https://lh3...","via":"indice"}
          //   com `semBling`  -> {"imagem":null}
          //
          // A primeira veio do CACHE do servidor (populado quando o dono
          // abriu a URL na mao). O indice em si NAO tem esse produto agora.
          //
          // ⚠️ E EU TINHA POSTO `semBling` EM TODOS OS CARDS. Com o indice
          // frio — que e o estado logo apos cada deploy, e fizemos dezenas
          // hoje — isso da ZERO foto. Antes, os 12 primeiros iam ao Bling e
          // apareciam.
          //
          // 📌 Volto ao orcamento que sempre existiu: os 12 primeiros podem
          // usar o Bling (e o que populam fica no cache, valendo pra todos
          // dali em diante); do 13o em diante, `semBling`. As rodadas
          // continuam pegando o que o worker for produzindo.
          var semBling = (rodada > 0 || i >= 12) ? '?semBling=1' : '';
          var d = await api('/api/produto/imagem/'
            + encodeURIComponent(cx.dataset.sku) + semBling);
          if (d && d.ok && d.imagem) {
            cx.outerHTML = '<img src="' + esc(d.imagem) + '" alt="" '
              + 'onclick="event.stopPropagation();window.open(this.src,\'_blank\')" '
              + 'onerror="this.style.display=\'none\'" '
              + 'style="width:84px;height:84px;flex:0 0 auto;border-radius:9px;object-fit:contain;'
              + 'background:#fff;border:1px solid #e4dcf1;cursor:zoom-in;">';
          }
          // ⚠️ b321.2: o servidor diz quando NAO ADIANTA insistir — o
          // produto esta no indice, o detalhe dele ja foi buscado, e nao
          // tem imagem propria (variacao orfa, cujo pai nao esta no
          // indice). Marco o card pra pular nas proximas rodadas.
          if (d && d.definitivo && cx && cx.dataset) cx.dataset.sku = '-';
        } catch (e) { /* sem foto nao atrapalha */ }
        await new Promise(function (r) { setTimeout(r, 40); });
      }
      // ⚠️ para quando todos tem foto (o placeholder sumiu do DOM) ou
      // quando as tentativas acabam — nao fica girando pra sempre
      if (!faltando || rodada === MAX_RODADAS - 1) break;
      await new Promise(function (r) { setTimeout(r, 700); });
    }
  }

  /** b127 - as tres prateleiras, com quantas pecas ha em cada. */
  function pintarAbas(cont) {
    var el = document.getElementById('defAbas');
    if (!el) return;
    var lista = [
      { id: 'defeito',    nome: '🔧 Com Defeito',  cor: '#9E1A1A' },
      { id: 'recuperado', nome: '✅ Recuperados',   cor: '#116B4E' },
      { id: 'descartado', nome: '🗑️ Descartados',  cor: '#555' },
      { id: 'excluido',   nome: '🚫 Excluídos',    cor: '#8C1D18' },   // b168
    ];
    el.innerHTML = lista.map(function (a) {
      var ativa = abaAtual === a.id;
      var n = cont[a.id] || 0;
      return '<button type="button" onclick="trocarAba(\'' + a.id + '\')" '
        + 'style="border:1px solid ' + (ativa ? a.cor : '#ddd') + ';background:' + (ativa ? a.cor : '#fff')
        + ';color:' + (ativa ? '#fff' : '#555') + ';border-radius:9px;padding:8px 14px;font-size:13.5px;'
        + 'font-weight:' + (ativa ? '800' : '500') + ';cursor:pointer;">'
        + a.nome + ' <span style="opacity:.8;">(' + n + ')</span></button>';
    }).join('');
  }

  window.trocarAba = function (id) {
    abaAtual = id;
    buscarDefeitos();
  };

  // ── 2) FICHA ───────────────────────────────────────────────────────
  /** b118 - HTML do historico, montado a partir da ficha em memoria. */
  function htmlHistorico() {
    if (!fichaAberta) return '';
    var it = fichaAberta.item, com = fichaAberta.comentarios || [];
    return '<div style="border-left:2px solid #eee;padding-left:12px;margin-bottom:10px;">'
      + '<div style="margin-bottom:9px;"><div style="font-size:13.5px;' + (it.laudo ? 'color:#8C1D18;font-weight:600;' : 'color:#999;font-style:italic;') + '">'
      // b207 (review do Codex) - com zero anotacoes, a ENTRADA e a linha mais
      // recente: ganha o numero cheio e o selo, como qualquer outra ultima.
      + '<span style="display:inline-block;min-width:20px;text-align:center;border-radius:6px;font-size:11.5px;'
      + 'font-weight:800;margin-right:6px;padding:1px 5px;'
      + (com.length === 0 ? 'background:var(--marca);color:var(--sobre-marca);' : 'background:#EEEDFE;color:#3C3489;') + '">1</span>'
      + esc(capitalizar(it.laudo) || 'Sem descrição do defeito')
      + (com.length === 0 ? ' <span style="font-size:10.5px;color:var(--marca-texto);background:#EEEDFE;border-radius:5px;padding:1px 6px;">mais recente</span>' : '')
      + ' <a href="#" onclick="event.preventDefault();editarLaudo()" '
      + 'style="font-size:11.5px;color:var(--marca-texto);text-decoration:none;">✏️ Corrigir</a>'
      // b119 - a descricao do defeito tambem ganha o 🗑️. Ela so tinha o
      // lapis, e apagar dependia de abrir, limpar o texto e salvar - coisa
      // que ninguem adivinha, ainda mais com o comentario logo abaixo
      // mostrando um 🗑️ do lado. Agora as duas linhas se comportam igual.
      // b166 - o 🗑️ da descricao de entrada SAIU (decisao do Diego): peca
      // sem defeito descrito e o cenario a evitar. Errou o registro? O
      // admin exclui o REGISTRO INTEIRO (botao no rodape da ficha).
      + '</div>'
      + '<div id="edLaudo"></div>'
      + '<div style="font-size:11.5px;color:#888;">' + esc(it.quem || '-') + ' · ' + dataBr(it.criado_em) + ' · entrada</div></div>'
      + com.map(function (c, iC) {
          // b206 (pedido do Diego) - cada anotacao ganha o NUMERO na frente,
          // em ordem de acontecimento: 1 e a entrada, 2 em diante sao as
          // anotacoes. A ULTIMA (mais recente) vem com o numero cheio e o
          // selo "mais recente", pra bater o olho e saber onde parou.
          var num = iC + 2;
          var ultima = iC === com.length - 1;
          var selo = '<span style="display:inline-block;min-width:20px;text-align:center;'
            + 'border-radius:6px;font-size:11.5px;font-weight:800;margin-right:6px;padding:1px 5px;'
            + (ultima ? 'background:var(--marca);color:var(--sobre-marca);' : 'background:#EEEDFE;color:#3C3489;') + '">'
            + num + '</span>';
          return '<div style="margin-bottom:9px;"><div style="font-size:13.5px;">' + selo + esc(capitalizar(c.texto))
            + (ultima ? ' <span style="font-size:10.5px;color:var(--marca-texto);background:#EEEDFE;border-radius:5px;padding:1px 6px;">mais recente</span>' : '')
            + ' <a href="#" onclick="event.preventDefault();editarComentario(\'' + esc(c.id) + '\')" '
            + 'style="font-size:11.5px;color:var(--marca-texto);text-decoration:none;">✏️</a>'
            + ' <a href="#" onclick="event.preventDefault();excluirComentario(\'' + esc(c.id) + '\')" '
            + 'style="font-size:11.5px;color:#8C1D18;text-decoration:none;">🗑️</a>'
            + '<div id="edCom' + esc(c.id) + '"></div></div>'
            + '<div style="font-size:11.5px;color:#888;">' + esc(c.quem || '-') + ' · ' + dataBr(c.criado_em) + '</div></div>';
        }).join('')
      + '</div>'
      + '<div style="display:flex;gap:7px;margin-bottom:4px;">'
      + '<input id="defCom" placeholder="escrever no histórico desta peça..." '
      // b121 - borda azul SEMPRE, nao so no clique: assim se enxerga que
      // ali da pra escrever, sem precisar descobrir clicando
      + 'style="flex:1;height:38px;font-size:13px;padding:0 10px;border:2px solid var(--marca-claro);border-radius:8px;outline:none;">'
      + '<button onclick="comentarDefeito(\'' + esc(it.id) + '\')" style="border:1px solid var(--marca);background:var(--marca);'
      + 'color:#fff;border-radius:8px;padding:0 16px;height:38px;cursor:pointer;font-weight:600;">Adicionar</button></div>'
      + '<div id="msgCom" style="font-size:12px;color:#8C1D18;margin-bottom:12px;"></div>';
  }

  /** b120 - o que SAIU e o que ENTROU, com a direcao visivel. */
  function htmlPecas() {
    var saiu = (fichaAberta && fichaAberta.pecas_retiradas) || [];
    var entrou = (fichaAberta && fichaAberta.pecas_recebidas) || [];
    if (!saiu.length && !entrou.length) {
      return '<div style="font-size:12.5px;color:#999;margin-bottom:6px;">nada saiu nem entrou ainda.</div>';
    }
    var h = '';
    h += saiu.map(function (p) {
      return '<div style="background:#FBEAE8;border-left:3px solid #9E1A1A;border-radius:0 8px 8px 0;padding:8px 11px;font-size:13px;margin-bottom:5px;">'
        + '<b style="color:#8C1D18;">SAIU</b> ' + esc(capitalizar(p.peca))
        + (p.destino_defeito_id
            ? ' <a href="#" onclick="event.preventDefault();abrirFichaDefeito(\'' + esc(p.destino_defeito_id) + '\')" '
              + 'style="color:var(--marca-texto);font-size:11.5px;">→ foi para a PEÇA #' + esc(p.destino_defeito_id) + '</a>'
            : (p.usada_em ? ' <span style="color:#777;font-size:11.5px;">→ ' + esc(p.usada_em) + '</span>' : ''))
        + ' <span style="color:#999;font-size:11.5px;">· ' + esc(p.quem || '-') + ' · ' + dataBr(p.criado_em) + '</span></div>';
    }).join('');
    h += entrou.map(function (p) {
      return '<div style="background:#E1F5EE;border-left:3px solid #116B4E;border-radius:0 8px 8px 0;padding:8px 11px;font-size:13px;margin-bottom:5px;">'
        + '<b style="color:#0F6E56;">ENTROU</b> ' + esc(capitalizar(p.peca))
        + ' <a href="#" onclick="event.preventDefault();abrirFichaDefeito(\'' + esc(p.defeito_id) + '\')" '
        + 'style="color:var(--marca-texto);font-size:11.5px;">← veio da PEÇA #' + esc(p.defeito_id) + '</a>'
        + ' <span style="color:#999;font-size:11.5px;">· ' + esc(p.quem || '-') + ' · ' + dataBr(p.criado_em) + '</span></div>';
    }).join('');
    return h;
  }

  /** b120 - a frase do estado: a escrita por voce, ou a calculada. */
  function htmlEstado() {
    if (!fichaAberta) return '';
    var proprio = fichaAberta.estado_atual;
    var txt = capitalizar(proprio || fichaAberta.estado_sugerido || 'sem informação do estado');
    return '<div style="background:#FEF6E7;border-left:4px solid #EF9F27;border-radius:0 9px 9px 0;'
      + 'padding:10px 13px;margin:10px 0 4px;">'
      + '<div style="font-size:10.5px;color:#854F0B;letter-spacing:.5px;font-weight:800;margin-bottom:3px;">COMO ESTÁ AGORA</div>'
      + '<div style="font-size:14px;font-weight:600;color:#412402;">' + esc(txt)
      + ' <a href="#" onclick="event.preventDefault();editarEstado()" style="font-size:11.5px;color:var(--marca-texto);text-decoration:none;font-weight:400;">✏️ Ajustar</a>'
      + (proprio
          ? ' <a href="#" onclick="event.preventDefault();limparEstado()" style="font-size:11.5px;color:#8C1D18;text-decoration:none;font-weight:400;">🗑️</a>'
          : '')
      + '</div>'
      + (proprio ? '' : '<div style="font-size:11px;color:#8a6d00;margin-top:3px;">calculado pelas movimentações</div>')
      + '<div id="edEstado"></div></div>';
  }

  function pintaEstado() {
    var el = document.getElementById('blocoEstado');
    if (el) el.innerHTML = htmlEstado();
  }

  /** Redesenha SO o pedaco que mudou - sem recarregar a ficha. */
  function pintaHistorico() {
    var el = document.getElementById('blocoHist');
    if (el) el.innerHTML = htmlHistorico();
  }
  function pintaPecas() {
    var el = document.getElementById('blocoPecas');
    if (el) el.innerHTML = htmlPecas();
  }

  // b301 - ⚠️ A FICHA EXPANDE NO CARD, SEM TROCAR DE TELA.
  //
  // [stated 11/09] "quando eu clico pra abrir um defeito, ele avanca o card
  // e sai da tela com todos defeitos (...) quando eu clico pra voltar (...)
  // ele volta pra pagina geral de defeitos. isso atrapalha"
  //
  // O `abrirFichaDefeito` substitui a caixa INTEIRA, e o voltar recarrega a
  // lista geral — perdendo a busca digitada e a rolagem. Quem esta triando
  // 10 pecas refaz o caminho 10 vezes.
  //
  // Aqui a ficha vira conteudo do proprio card: abre embaixo, fecha no
  // mesmo botao, e a lista continua atras.
  //
  // 📌 O `abrirFichaDefeito` CONTINUA existindo — outros pontos chamam ele
  // (busca por NF, retorno de acao) e la trocar de tela faz sentido.
  // v4.9x (review do Codex) - fecha a ficha inline que porventura ja
  // estivesse aberta em OUTRO card. `fichaAberta`, e ids como edLaudo e
  // blocoHist dentro do html dela, sao globais: com duas expandidas ao
  // mesmo tempo, os dois cards tem elementos com o MESMO id e agir num
  // (corrigir laudo, por exemplo) podia gravar no card errado.
  function fecharFichaInline() {
    if (fichaInlineId == null) return;
    _geracaoFicha++;   // Codex #493: fechar o card enquanto carrega — a resposta tardia nao reabre nada
    var antigo =document.getElementById('ficha-' + fichaInlineId);
    if (antigo) { antigo.style.display = 'none'; antigo.innerHTML = ''; }
    if (fichaBotaoAtual) fichaBotaoAtual.textContent = '📂 Abrir dados da peça';
    fichaInlineId = null;
    fichaBotaoAtual = null;
  }

  // b309 - ⚠️ LIGA O DESTAQUE NO CARD ABERTO, DESLIGA NOS OUTROS.
  //
  // [stated 13/09] "O destaque deve permanecer enquanto aquele item estiver
  // aberto/selecionado, para deixar visualmente claro qual produto está
  // sendo tratado e a qual item pertencem as informações exibidas abaixo."
  //
  // Uma funcao so pros dois lados: abrir marca, fechar limpa. Varro TODOS
  // os cards em vez de guardar qual estava aberto — assim nao sobra
  // destaque orfao se a lista for remontada no meio.
  //
  // v4.9x (review do Codex) - tudo escopado a `#caixaDefeitos`: o painel de
  // devolucoes usa esse MESMO `card-<id>` pra linhas da tabela `devolucoes`,
  // que pode estar atras do modal de defeitos. Um `getElementById` solto
  // (ou um `querySelectorAll('.cardDefeito')` sem escopo, se a classe algum
  // dia colidir tambem) arriscava marcar/procurar no elemento errado.
  function marcarCardAberto(id) {
    var caixa = document.getElementById('caixaDefeitos');
    if (!caixa) return;
    var todos = caixa.querySelectorAll('.cardDefeito');
    var alvoId = id != null ? 'card-' + id : null;
    for (var i = 0; i < todos.length; i++) {
      todos[i].classList.toggle('aberto', alvoId != null && todos[i].id === alvoId);
    }
  }

  window.expandirFichaNoCard = async function (id, botao) {
    const alvo = document.getElementById('ficha-' + id);
    if (!alvo) {
      // v4.9x - a lista pode ter sido refeita (nova busca, troca de aba)
      // entre o render e o clique: o id antigo nao aponta mais pra nada.
      fichaInlineId = null;
      marcarCardAberto(null);   // b309
      fichaBotaoAtual = null;
      // ⚠️ sem o destino, caio no comportamento antigo em vez de nao fazer
      // nada — melhor trocar de tela do que o botao morrer
      return window.abrirFichaDefeito(id);
    }
    if (fichaInlineId != null && String(fichaInlineId) === String(id)) {
      fecharFichaInline();
      marcarCardAberto(null);   // b309
      return;
    }
    // v4.9x - so uma ficha inline aberta por vez (ver comentario acima)
    fecharFichaInline();
    alvo.style.display = 'block';
    alvo.innerHTML = '<div style="padding:12px;color:#888;font-size:13px;">carregando…</div>';
    if (botao) botao.textContent = '📂 Fechar dados da peça';
    // v4.9x - marca ESTA como a inline aberta ANTES de chamar
    // `abrirFichaDefeito`: e essa marca (nao mais uma variavel zerada no
    // fim da carga) que faz toda recarga futura da mesma ficha (retirar
    // peca, corrigir laudo, excluir comentario) continuar caindo aqui
    // dentro, em vez de virar modal de tela cheia.
    fichaInlineId = id;
    marcarCardAberto(id);   // b309
    fichaBotaoAtual = botao || null;
    await window.abrirFichaDefeito(id);
  };

  window.abrirFichaDefeito = async function (id, voltando) {
    // v4.9x (review do Codex) - INLINE e decidido por `fichaInlineId`, nao
    // pelo parametro `voltando`. `expandirFichaNoCard` marca `fichaInlineId`
    // ANTES de chamar esta funcao, e cada recarga futura (retirar peca,
    // corrigir laudo, excluir comentario) chama de novo com o MESMO id —
    // entao a comparacao continua valendo em toda recarga, sem depender de
    // uma variavel que uma carga anterior podia ja ter zerado.
    var inline = fichaInlineId != null && String(fichaInlineId) === String(id);
    var destino = inline ? ('ficha-' + id) : null;
    // v4.9x - quando inline, a tela de baixo continua sendo a BUSCA: o
    // card so expandiu, nao navegou. Registrar aqui fazia `atual` apontar
    // pra esta ficha, entao um "foi para a peça #4" clicado depois empurrava
    // ESTA (e nao a busca) pra pilha — o Voltar do modal de tela cheia
    // devolvia a ficha do card antigo em vez da lista de onde ele veio.
    if (!inline) registrar('ficha', id, voltando);
    if (!inline) naRaizBusca = false;   // b291 (AMB): saiu da raiz da busca
    abrir(inline ? '<div style="padding:16px;color:#888;">um instante</div>'
      : (topo('carregando ficha...') + '<div style="padding:16px;color:#888;">um instante</div>'), destino);
    var minhaVez = ++_geracaoFicha;   // Codex #493: abrir A e logo B — a resposta atrasada de A nao pode vencer
    var d;
    try { d = await api('/api/defeitos/ficha/' + encodeURIComponent(id)); }
    catch (e) { d = { ok: false, erro: 'falha de conexao' }; }
    if (minhaVez !== _geracaoFicha) return;   // outra ficha foi aberta enquanto esta carregava
    if (!d || !d.ok) {
      abrir((inline ? '' : topo('🔧 Ficha')) + '<div style="padding:16px;color:#c62828;">'
        + esc((d && d.erro) || 'não consegui abrir') + '</div>', destino);
      return;
    }
    fichaAberta = d;
    var it = d.item, fotos = d.fotos || [], com = d.comentarios || [],
        pec = d.pecas_retiradas || [], ped = d.pedidos || [];

    // b121 - o numero da peca no titulo: e ele que voce ve no "foi para a
    // peca #4" e no dropdown, entao precisa estar visivel aqui tambem
    // v4.9x (review do Codex) - inline o cabecalho some: ele trazia um
    // "✕ Fechar" que chamava `fecharCaixaDefeitos()` (zerava pilha/atual/
    // selecionados de navegacao do MODAL, que nem esta aberto aqui) sem
    // fechar visualmente a ficha expandida — o botao "📂 Fechar dados da
    // peça" do proprio card ja cobre essa acao.
    var html = (inline ? '' : topo('📍 ' + esc(it.localizacao || 'sem local') + ' &nbsp;<span style="opacity:.75;font-weight:400;">PEÇA #' + esc(it.id) + '</span>'))
      + '<div style="padding:14px;">'
      + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">'
      + '<code style="background:#f2f2f7;border-radius:5px;padding:2px 8px;font-size:13px;">' + esc(it.sku || '-') + '</code>'
      + '<span style="background:#FBEAE8;color:#8C1D18;border-radius:11px;padding:2px 10px;font-size:12px;">'
      + esc(it.quantidade) + ' peça(s)</span>'
      + '<span style="color:#888;font-size:12px;">NF ' + esc(it.nf_numero || '-') + ' · ' + esc(it.quem || '-') + ' · ' + dataBr(it.criado_em) + '</span></div>'
      + '<div style="font-size:15px;font-weight:600;margin-bottom:12px;">' + esc(it.titulo || '') + '</div>';

    // fotos
    // b115 - sem foto, a secao inteira SOME (nao adianta anunciar ausencia)
    if (fotos.length) {
      html += SUB('FOTOS (' + fotos.length + ')')
        + '<div style="display:flex;gap:7px;overflow-x:auto;padding-bottom:6px;margin-bottom:14px;">'
        + fotos.map(function (f) {
            return '<img src="' + esc(srcSeguro(f)) + '" alt="" data-foto-defeito="' + esc(f) + '" '
              + 'style="width:96px;height:96px;flex:0 0 auto;object-fit:contain;background:#fff;border-radius:9px;'
              + 'border:1px solid #e4dcf1;cursor:zoom-in;">';
          }).join('') + '</div>';
    }

    // historico
    // b118 - o historico mora num bloco proprio que se redesenha sozinho.
    // Antes qualquer salvar/apagar recarregava a FICHA INTEIRA do servidor
    // e o card piscava.
    // b120 - COMO ESTA AGORA vem antes de tudo: e o que voce le pra decidir
    // se aproveita a peca. A descricao de entrada continua no historico,
    // como historia de como ela chegou.
    html += '<div id="blocoEstado">' + htmlEstado() + '</div>';

    html += SUB('HISTÓRICO DA PEÇA') + '<div id="blocoHist">' + htmlHistorico() + '</div>'
    html += SUB('PEÇAS RETIRADAS DESTA') + '<div id="blocoPecas">' + htmlPecas() + '</div>';

    // pedidos ja feitos
    if (ped.length) {
      html += SUB('PEDIDOS DESTA PEÇA')
        + ped.map(function (p) { return linhaPedido(p, false); }).join('');
    }

    // b126 - PECA FECHADA: recuperada (liberada pelo admin) ou descartada.
    // Aqui o estoquista nao tem mais nada a fazer - e pior, NAO DEVE
    // mexer. Os tres botoes somem e entra o aviso no lugar.
    // b127 - usa a situacao derivada (inclui as pecas autorizadas antes de
    // eu marcar o tipo na linha)
    var fechada = it.situacao === 'recuperado' || it.situacao === 'descartado' || it.situacao === 'excluido';   // b166
    if (fechada) {
      var recup = it.situacao === 'recuperado';
      html += '<div style="border-top:1px solid #eee;margin-top:16px;padding-top:14px;">'
        + '<div style="background:' + (recup ? '#E1F5EE' : '#FBEAE8') + ';border-left:5px solid '
        + (recup ? '#116B4E' : '#9E1A1A') + ';border-radius:0 10px 10px 0;padding:14px 16px;">'
        + '<div style="font-size:16px;font-weight:800;color:' + (recup ? '#0F6E56' : '#8C1D18') + ';">'
        + (recup ? '✅ PEÇA RECUPERADA — LIBERADA' : (it.situacao === 'excluido' ? '🚫 REGISTRO EXCLUÍDO' : '🗑️ DESCARTE AUTORIZADO')) + '</div>'
        // b168 - o admin pode DESFAZER a exclusao
        + (it.situacao === 'excluido' && euSouAdmin
            ? '<div style="margin-top:8px;"><button type="button" onclick="restaurarRegistro(\'' + esc(it.id) + '\')"'
              + ' style="background:var(--marca);color:var(--sobre-marca);border:none;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer;">↩️ Restaurar registro (admin)</button>'
              // b207 (review do Codex) - o aviso do restaurar precisa de um
              // lugar pra aparecer: neste ramo (registro ja fechado) o
              // #edExcluir nao existia, entao erro de rede ficava MUDO e o
              // botao parecia morto.
              + '<div id="edExcluir"></div></div>'
            : '')
        + '<div style="font-size:14px;margin-top:5px;color:#333;">'
        + (recup
            ? 'O admin já viu e liberou. Guarde a peça boa no armazém — não precisa mais mexer neste registro.'
            : 'O admin autorizou. Pode jogar fora.')
        + '</div></div></div>';
      abrir(html, destino);
      return;
    }

    // acoes do estoquista
    // b112 - TRES caminhos, e nao dois. O mais comum e este primeiro:
    // tirei uma peca (um parafuso, a cupula) e a peca CONTINUA quebrada.
    // Antes so havia "montei uma boa" e "descarte" - nenhum dos dois
    // servia pra isso, e a retirada acabava nao sendo registrada.
    html += '<div style="border-top:1px solid #eee;margin-top:16px;padding-top:12px;display:flex;gap:8px;flex-wrap:wrap;">'
      + '<button onclick="retirarPeca(\'' + esc(it.id) + '\')" '
      + 'style="flex:1;min-width:150px;background:#854F0B;color:#fff;border:none;border-radius:9px;padding:13px;font-weight:700;cursor:pointer;">🔧 Peça Retirada</button>'
      + '<button onclick="abrirMontarBoa(\'' + esc(it.id) + '\',\'' + argJs(it.sku || '') + '\')" '
      + 'style="flex:1;min-width:150px;background:#116B4E;color:#fff;border:none;border-radius:9px;padding:13px;font-weight:700;cursor:pointer;">✅ Montei Uma Boa</button>'
      + '<button onclick="pedirDescarte(\'' + esc(it.id) + '\',\'' + argJs(it.sku || '') + '\')" '
      + 'style="flex:1;min-width:150px;background:#9E1A1A;color:#fff;border:none;border-radius:9px;padding:13px;font-weight:700;cursor:pointer;">🗑️ Pedir Descarte</button>'
      + '</div>'
      // b166 - EXCLUIR REGISTRO (so admin, motivo obrigatorio). Soft
      // delete: o registro some das listas mas o historico fica.
      + (euSouAdmin
          ? '<div style="margin-top:10px;text-align:right;">'
            + '<a href="#" onclick="event.preventDefault();excluirRegistro(\'' + esc(it.id) + '\')" '
            + 'style="font-size:12px;color:#8C1D18;">🚫 Excluir este registro (admin)</a>'
            + '<div id="edExcluir"></div></div>'
          : '')
      + '<div style="display:none;">'
      + '</div>'
      + '<div id="edRetirada"></div><div id="edDescarte"></div>'
      + '</div>';
    abrir(html, destino);
  };

  /**
   * b112 - Retirada avulsa: o estoquista tirou uma peca pra usar em outro
   * conserto, mas ESTA continua com defeito. Registra em pecas_retiradas
   * e escreve no historico - sem virar pedido nenhum, porque nao ha nada
   * pra o admin autorizar.
   */
  window.retirarPeca = async function (id) {
    // b120 - pergunta PARA ONDE a peca foi: mesmo lancamento, dois lados.
    // A lista traz as outras pecas do mesmo SKU, que e o caso real.
    var destinos = [];
    try {
      var d = await api('/api/defeitos/lista?q=' + encodeURIComponent((fichaAberta && fichaAberta.item.sku) || ''));
      destinos = (d.itens || []).filter(function (x) { return String(x.id) !== String(id); });
    } catch (e) {}
    var sel = document.getElementById('edRetirada');
    if (sel) sel.innerHTML = '';
    caixaEdicao('edRetirada', '', async function (txt, aviso) {
      if (txt.length < 2) { aviso('escreva o que foi retirado'); return; }
      var alvo = document.getElementById('destinoPeca');
      var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/peca-retirada', {
        method: 'POST',
        body: JSON.stringify({
          peca: txt,
          destino_defeito_id: (alvo && alvo.value) || null,
        }),
      });
      if (!r.ok) { aviso(r.erro || 'não consegui registrar'); return; }
      if (r.registro) (fichaAberta.pecas_retiradas = fichaAberta.pecas_retiradas || []).push(r.registro);
      pintaPecas();
      // b208 - a retirada de peca tambem grava comentario de auditoria: recarrega
      if (fichaAindaAberta(fichaAberta.item.id) && typeof abrirFichaDefeito === 'function') { abrirFichaDefeito(fichaAberta.item.id, true); return; }
      pintaHistorico();
      pintaEstado();
    });
    // o seletor de destino entra dentro da caixinha que acabou de abrir
    var cx = document.getElementById('edRetirada');
    if (cx && destinos.length) {
      cx.querySelector('div').insertAdjacentHTML('beforeend',
        '<div style="margin-top:7px;font-size:12.5px;color:#555;">Foi para qual peça? '
        + '<select id="destinoPeca" style="margin-left:6px;padding:5px 8px;border:1px solid #ddd;border-radius:7px;font-size:12.5px;">'
        + '<option value="">— não foi pra outra peça —</option>'
        + destinos.map(function (x) {
            // b121 - com varias pecas iguais o dropdown ficava impossivel de
            // ler. Cada uma ja tem numero proprio (o id): mostro ele na
            // frente, com o local, a data e o defeito - que e o que
            // distingue duas luminarias iguais na prateleira.
            var quando = x.criado_em ? new Date(x.criado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
            var laudoCurto = String(x.laudo || '').slice(0, 34);
            return '<option value="' + esc(x.id) + '">PEÇA #' + esc(x.id)
              + ' · 📍 ' + esc(x.localizacao || '-')
              + (quando ? ' · ' + quando : '')
              + (laudoCurto ? ' · ' + esc(laudoCurto) : '')
              + '</option>';
          }).join('')
        + '</select></div>');
    }
  };

  window.comentarDefeito = async function (id) {
    var el = document.getElementById('defCom');
    var texto = (el && el.value || '').trim();
    if (texto.length < 2) { avisoEm('msgCom', 'escreva o comentário'); return; }
    var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/comentario',
      { method: 'POST', body: JSON.stringify({ texto: texto }) });
    if (!r.ok) { avisoEm('msgCom', r.erro || 'não consegui salvar'); return; }
    if (r.comentario) (fichaAberta.comentarios = fichaAberta.comentarios || []).push(r.comentario);
    pintaHistorico();
  };

  /**
   * b114 - CORRIGIR o que ja foi escrito. Antes so dava pra acrescentar:
   * um defeito digitado errado na entrada ficava errado pra sempre. A
   * correcao fica registrada no historico, entao nao se perde o rastro.
   */
  /**
   * b116 - EDICAO NO PROPRIO CARD, sem pop-up do navegador (regra do
   * Diego). O texto vira uma caixa ali mesmo, com Salvar e Cancelar - e,
   * no caso do comentario, tambem Excluir.
   */
  function caixaEdicao(idCaixa, valor, onSalvar, onExcluir) {
    var alvo = document.getElementById(idCaixa);
    if (!alvo) return;
    if (alvo.innerHTML) { alvo.innerHTML = ''; return; }   // clicou de novo: fecha
    alvo.innerHTML =
      '<div style="margin:6px 0 4px;">'
      + '<textarea id="' + idCaixa + 'Txt" style="width:100%;box-sizing:border-box;min-height:58px;'
      + 'padding:8px 10px;border:1px solid #CECBF6;border-radius:8px;font-size:13.5px;font-family:inherit;"></textarea>'
      + '<div style="display:flex;gap:6px;margin-top:6px;">'
      + '<button type="button" onclick="' + idCaixa + 'Salvar()" style="background:#116B4E;color:#fff;border:none;'
      + 'border-radius:8px;padding:7px 14px;font-weight:600;cursor:pointer;font-size:12.5px;">Salvar</button>'
      + '<button type="button" onclick="document.getElementById(\'' + idCaixa + '\').innerHTML=\'\'" '
      + 'style="background:#eee;color:#444;border:none;border-radius:8px;padding:7px 14px;cursor:pointer;font-size:12.5px;">Cancelar</button>'
      + (onExcluir ? '<button type="button" onclick="' + idCaixa + 'Excluir()" style="margin-left:auto;background:#9E1A1A;'
          + 'color:#fff;border:none;border-radius:8px;padding:7px 14px;cursor:pointer;font-size:12.5px;">Excluir</button>' : '')
      + '</div>'
      + '<div id="' + idCaixa + 'Msg" style="font-size:12px;color:#8C1D18;margin-top:5px;"></div>'
      + '</div>';
    document.getElementById(idCaixa + 'Txt').value = valor || '';
    document.getElementById(idCaixa + 'Txt').focus();
    window[idCaixa + 'Salvar'] = function () {
      onSalvar(document.getElementById(idCaixa + 'Txt').value.trim(), function (erro) {
        var m = document.getElementById(idCaixa + 'Msg');
        if (m) m.textContent = erro || '';
      });
    };
    if (onExcluir) window[idCaixa + 'Excluir'] = onExcluir;
  }

  // b549 - dono, 05/10 ('tem que editar no estoque defeitos'): peca sem descricao (ex.: #113, triada antes do texto
  // do problema ser gravado) — escrever direto da lista: abre a ficha e ja abre a caixa de edicao da descricao.
  window.escreverLaudoDireto = async function (id) {
    // review do Codex: com outro card expandido inline, `fichaInlineId` ficava no card antigo e o salvar nao
    // recarregava a ficha (comentario de auditoria/numeracao velhos). Fecha o inline antes de abrir em tela cheia.
    fecharFichaInline();
    marcarCardAberto(null);
    try { await window.abrirFichaDefeito(id); } catch (e) { return; }
    // se a ficha nao carregou, `fichaAberta` ainda e a da peca anterior: nao abrir a edicao dela por engano
    if (!fichaAberta || !fichaAberta.item || String(fichaAberta.item.id) !== String(id)) return;
    if (typeof window.editarLaudo === 'function') window.editarLaudo();
  };

  window.editarLaudo = function () {
    if (!fichaAberta || !fichaAberta.item) return;
    var id = fichaAberta.item.id;
    // b117 - salvar VAZIO apaga a descricao (antes eu exigia 3 letras e
    // por isso nao havia como limpar um texto escrito errado)
    caixaEdicao('edLaudo', fichaAberta.item.laudo || '', async function (txt, aviso) {
      var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/laudo', {
        method: 'PUT', body: JSON.stringify({ texto: txt }),
      });
      if (!r.ok) { aviso(r.erro || 'não consegui salvar'); return; }
      fichaAberta.item.laudo = txt || null;
      if (r.registro) fichaAberta.item.laudo = r.registro.problema_descricao || null;
      // b208 (review do Codex) - corrigir o laudo INSERE um comentario de
      // auditoria ("Corrigiu…") no servidor; repintar com o array velho
      // deixava a numeracao e o selo "mais recente" apontando pra linha
      // errada. Recarrega (sem empilhar navegacao).
      if (fichaAindaAberta(id) && typeof abrirFichaDefeito === 'function') { abrirFichaDefeito(id, true); return; }
      pintaHistorico();
    });
  };

  window.editarEstado = function () {
    if (!fichaAberta || !fichaAberta.item) return;
    var id = fichaAberta.item.id;
    caixaEdicao('edEstado', fichaAberta.estado_atual || fichaAberta.estado_sugerido || '', async function (txt, aviso) {
      var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/estado', {
        method: 'PUT', body: JSON.stringify({ texto: txt }),
      });
      if (!r.ok) { aviso(r.erro || 'não consegui salvar'); return; }
      fichaAberta.estado_atual = txt || null;
      pintaEstado();
    });
  };

  window.limparEstado = async function () {
    if (!fichaAberta || !fichaAberta.item) return;
    var r = await api('/api/defeitos/' + encodeURIComponent(fichaAberta.item.id) + '/estado', {
      method: 'PUT', body: JSON.stringify({ texto: '' }),
    });
    if (!r.ok) return;
    fichaAberta.estado_atual = null;
    pintaEstado();
  };

  window.apagarLaudo = async function () {
    if (!fichaAberta || !fichaAberta.item) return;
    var id = fichaAberta.item.id;
    var r = await api('/api/defeitos/' + encodeURIComponent(id) + '/laudo', {
      method: 'PUT', body: JSON.stringify({ texto: '' }),
    });
    if (!r.ok) { avisoEm('msgCom', r.erro || 'não consegui apagar'); return; }
    fichaAberta.item.laudo = null;
    // recarrega os comentarios pra aparecer o registro "apagou a descricao"
    try {
      var d = await api('/api/defeitos/ficha/' + encodeURIComponent(id));
      if (d && d.ok) fichaAberta.comentarios = d.comentarios || [];
    } catch (e) {}
    pintaHistorico();
  };

  window.editarComentario = function (cid) {
    if (!fichaAberta || !fichaAberta.item) return;
    var id = fichaAberta.item.id;
    var atual = (fichaAberta.comentarios || []).find(function (c) { return String(c.id) === String(cid); });
    caixaEdicao('edCom' + cid, (atual && atual.texto) || '', async function (txt, aviso) {
      if (!txt) { excluirComentario(cid); return; }   // vazio = apagar
      var r = await api('/api/defeitos/comentario/' + encodeURIComponent(cid), {
        method: 'PUT', body: JSON.stringify({ texto: txt }),
      });
      if (!r.ok) { aviso(r.erro || 'não consegui salvar'); return; }
      var alvo = (fichaAberta.comentarios || []).find(function (c) { return String(c.id) === String(cid); });
      if (alvo) alvo.texto = (r.comentario && r.comentario.texto) || txt;
      pintaHistorico();
    }, function () { excluirComentario(cid); });
  };

  window.excluirComentario = async function (cid) {
    if (!fichaAberta || !fichaAberta.item) return;
    // sem confirm: o proprio historico registra a exclusao, entao da pra
    // desfazer sabendo o que havia
    var id = fichaAberta.item.id;
    var r = await api('/api/defeitos/comentario/' + encodeURIComponent(cid), { method: 'DELETE' });
    if (!r.ok) { avisoEm('msgCom', r.erro || 'não consegui apagar'); return; }
    // b207 (review do Codex) - RECARREGA do servidor: apagar gera um RASTRO
    // novo, e so tirar a linha da memoria fazia a numeracao e o selo "mais
    // recente" apontarem pra anotacao errada ate reabrir a ficha.
    // b208 - `voltando: true` pra a recarga NAO empilhar: sem isso, cada
    // anotacao apagada criava um passo fantasma no Voltar.
    if (fichaAindaAberta(id) && typeof abrirFichaDefeito === 'function') { abrirFichaDefeito(id, true); return; }
    fichaAberta.comentarios = (fichaAberta.comentarios || [])
      .filter(function (c) { return String(c.id) !== String(cid); });
    pintaHistorico();
  };

  // ── 3) MONTEI UMA BOA (com doadores obrigatorios) ──────────────────
  window.abrirMontarBoa = async function (id, sku) {
    selecionados = {};
    var d = await api('/api/defeitos/lista?q=' + encodeURIComponent(sku || ''));
    var itens = (d.itens || []).filter(function (x) { return String(x.id) !== String(id); });
    var html = topo('🔧 Montei uma boa')
      + '<div style="padding:14px;">'
      + '<div style="background:#FEF6E7;border-left:3px solid #EF9F27;border-radius:0 8px 8px 0;padding:12px 14px;font-size:14.5px;line-height:1.45;margin-bottom:14px;">'
      + 'Marque <b>de quais peças você tirou partes</b> e escreva o que tirou de cada uma. '
      + 'Sem isso não dá pra enviar — é o que deixa registrado de onde saiu cada parte.</div>'
      + '<div style="font-size:12.5px;color:#666;letter-spacing:.4px;font-weight:700;margin-bottom:6px;">A PEÇA QUE VOCÊ MONTOU</div>'
      + '<div style="display:flex;gap:7px;margin-bottom:14px;">'
      + '<input id="boaSku" value="' + esc(sku || '') + '" placeholder="SKU do produto bom" style="flex:1;height:44px;padding:0 12px;border:1px solid #ddd;border-radius:8px;font-size:15px;">'
      + '<input id="boaQtd" type="number" min="1" value="1" style="width:76px;height:38px;padding:0 10px;border:1px solid #ddd;border-radius:8px;font-size:13px;">'
      + '</div>'
      // b129 - conserto simples: nem sempre ele canibaliza outra peca
      + '<label style="display:flex;gap:9px;align-items:center;background:#E6F1FB;border:1px solid #b8d4ef;'
      + 'border-radius:9px;padding:11px 13px;margin-bottom:14px;cursor:pointer;font-size:14px;">'
      + '<input type="checkbox" id="soConserto" onchange="alternarSoConserto()" style="width:18px;height:18px;">'
      + '<span>Foi <b>só conserto</b> — não peguei peça de nenhuma outra</span></label>'
      + '<div id="blocoDoadores">'
      + '<div style="font-size:12.5px;color:#666;letter-spacing:.4px;font-weight:700;margin-bottom:6px;">DE ONDE VIERAM AS PARTES</div>';
    html += itens.length
      ? itens.map(function (x) {
          return '<div style="border:1px solid #eee;border-radius:9px;padding:9px 11px;margin-bottom:6px;">'
            + '<label style="display:flex;gap:8px;align-items:center;cursor:pointer;">'
            + '<input type="checkbox" onchange="marcarDoador(this,\'' + esc(x.id) + '\')">'
            + '<span style="font-size:14.5px;"><b>📍 ' + esc(x.localizacao || '-') + '</b> '
            + '<span style="background:#3C3489;color:#fff;border-radius:6px;padding:2px 9px;font-size:12px;font-weight:800;">PEÇA #' + esc(x.id) + '</span> · '
            + esc(x.titulo || '')
            + (x.laudo ? ' <span style="color:#8C1D18;font-size:11.5px;">(' + esc(String(x.laudo).slice(0, 40)) + ')</span>' : '')
            + '</span></label>'
            + '<input id="peca_' + esc(x.id) + '" placeholder="o que você tirou desta? (ex: cúpula, base)" '
            + 'oninput="marcarPeca(\'' + esc(x.id) + '\',this.value)" '
            + 'style="width:100%;height:42px;margin-top:8px;padding:0 12px;border:2px solid var(--marca-claro);border-radius:8px;font-size:14px;display:none;"></div>';
        }).join('')
      : '<div style="font-size:12.5px;color:#999;">nenhuma outra peça com esse SKU no estoque de defeitos.</div>';
    html += '</div>'
      + '<textarea id="boaObs" placeholder="observação (opcional)" style="width:100%;margin-top:12px;padding:9px;border:1px solid #ddd;border-radius:8px;font-size:13px;min-height:56px;"></textarea>'
      + '<div id="msgBoa" style="font-size:12.5px;color:#8C1D18;margin-top:8px;"></div>'
      + '<button onclick="enviarPedidoBoa(\'' + esc(id) + '\')" style="width:100%;margin-top:8px;background:#116B4E;color:#fff;border:none;border-radius:9px;padding:14px;font-weight:700;font-size:15px;cursor:pointer;">Enviar Pro Admin Lançar No Estoque</button>'
      + '</div>';
    abrir(html);
  };

  window.alternarSoConserto = function () {
    var c = document.getElementById('soConserto');
    var bloco = document.getElementById('blocoDoadores');
    if (bloco) bloco.style.display = (c && c.checked) ? 'none' : '';
    if (c && c.checked) selecionados = {};
  };

  window.marcarDoador = function (chk, id) {
    var campo = document.getElementById('peca_' + id);
    if (campo) campo.style.display = chk.checked ? '' : 'none';
    if (chk.checked) selecionados[id] = (campo && campo.value || '').trim();
    else delete selecionados[id];
  };
  window.marcarPeca = function (id, v) {
    if (selecionados[id] !== undefined) selecionados[id] = String(v || '').trim();
  };

  // 16/12/2026 (auditoria do Codex A289): cada envio do formulario leva uma IDENTIDADE (`solicitacao`); o reenvio do mesmo
  // formulario (duplo clique, rede que caiu) manda a mesma e o servidor devolve o MESMO pedido. Ela so troca depois que o
  // servidor confirmou (ou recusou de vez) — e e por peca.
  var solicitacoes = {};
  function solicitacaoDe(chave) {
    if (!solicitacoes[chave]) {
      var a = '';
      try { var b = new Uint8Array(12); (window.crypto || window.msCrypto).getRandomValues(b); for (var i = 0; i < b.length; i++) a += ('0' + b[i].toString(16)).slice(-2); }
      catch (e) { a = Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2); }
      solicitacoes[chave] = 's' + a.slice(0, 40);
    }
    return solicitacoes[chave];
  }
  function encerrarSolicitacao(chave) { delete solicitacoes[chave]; }
  window.enviarPedidoBoa = async function (id) {
    var doadores = Object.keys(selecionados).map(function (k) {
      return { defeito_id: k, peca: selecionados[k] };
    });
    var c = document.getElementById('soConserto');
    var soConserto = !!(c && c.checked);
    if (!soConserto) {
      if (!doadores.length) { avisoEm('msgBoa', 'Marque de quais peças você tirou as partes — ou marque "foi só conserto".'); return; }
      var vazio = doadores.filter(function (d) { return !d.peca; });
      if (vazio.length) { avisoEm('msgBoa', 'Escreva o que você tirou de cada peça marcada.'); return; }
    }
    var r = await api('/api/defeitos/pedido', {
      method: 'POST',
      body: JSON.stringify({
        solicitacao: solicitacaoDe('boa:' + id),
        tipo: 'recuperado', defeito_id: id,
        sku: (document.getElementById('boaSku') || {}).value || '',
        titulo: (fichaAberta && fichaAberta.item && fichaAberta.item.titulo) || null,
        localizacao: (fichaAberta && fichaAberta.item && fichaAberta.item.localizacao) || null,
        quantidade: (document.getElementById('boaQtd') || {}).value || 1,
        observacao: (document.getElementById('boaObs') || {}).value || '',
        doadores: soConserto ? [] : doadores,
        sem_doadores: soConserto,
      }),
    });
    if (!r.ok) { avisoEm('msgBoa', r.erro || 'não consegui enviar'); return; }
    encerrarSolicitacao('boa:' + id);
    avisoEm('msgBoa', r.repetido ? 'Esse pedido já tinha sido enviado — é o mesmo.' : 'Pedido enviado — o admin vai lançar no estoque.', '#116B4E');
    setTimeout(function () { abrirFichaDefeito(id); }, 900);
  };

  window.pedirDescarte = function (id, sku) {
    caixaEdicao('edDescarte', '', async function (txt, aviso) {
      if (txt.length < 3) { aviso('escreva por que ela não serve mais'); return; }
      var r = await api('/api/defeitos/pedido', {
        method: 'POST',
        body: JSON.stringify({
        solicitacao: solicitacaoDe('descarte:' + id),
        tipo: 'descarte', defeito_id: id, sku: sku, observacao: txt,
        titulo: (fichaAberta && fichaAberta.item && fichaAberta.item.titulo) || null,
        localizacao: (fichaAberta && fichaAberta.item && fichaAberta.item.localizacao) || null,
      }),
      });
      if (!r.ok) { aviso(r.erro || 'não consegui enviar'); return; }
      encerrarSolicitacao('descarte:' + id);
      abrirFichaDefeito(id);
    });
  };

  // ── 4) FILA DE PEDIDOS ─────────────────────────────────────────────
  // b190 - `daAbaArquivadas` vem de QUEM renderizou, nao do estado
  // global: com duas requisicoes em voo, o global ja era o do clique novo.
  function linhaPedido(p, comAcoes, daAbaArquivadas) {
    // b191 (pedido do Diego) - a COR do card conta a historia do estoque:
    //   VERDE  = recuperada que JA entrou no estoque do Bling
    //   AMBAR  = recuperada que ainda NAO teve lancamento (e o que sobra pra fazer)
    //   VERMELHO = descarte (nao envolve entrada de estoque)
    // b192 (review do Codex) - lancamento AUTOMATICO e MANUAL contam:
    // quando a entrada automatica falha, a propria tela manda lancar a mao
    // no Bling e concluir; sem isso o card ficaria ambar pra sempre,
    // aparecendo como trabalho que ainda falta.
    // b193 (review do Codex) - NAO INVENTAR LANCAMENTO. O "Marcar Como
    // Feito" so troca o status: nao prova entrada no Bling. E solicitacao
    // RECUSADA nao e trabalho pendente. Ficaram 4 estados honestos:
    //   VERDE   estoque_produto_id -> entrada confirmada no Bling
    //   AMBAR   ainda esperando lancamento (pendente/autorizado)
    //   CINZA   fechada sem confirmacao (concluida a mao) ou recusada
    //   VERMELHO descarte
    var estoqueAuto = p.tipo === 'recuperado' && !!p.estoque_produto_id;
    var fechadaSemProva = p.tipo === 'recuperado' && !p.estoque_produto_id
      && (p.status === 'concluido' || p.status === 'recusado');
    var faltaLancar = p.tipo === 'recuperado' && !p.estoque_produto_id && !fechadaSemProva;
    var jaNoEstoque = estoqueAuto;
    var cor = p.tipo === 'descarte' ? '#9E1A1A'
      : estoqueAuto ? '#0F6E56'
      : fechadaSemProva ? '#6B6B6B'
      : '#B26A00';
    var fundoTopo = p.tipo === 'descarte' ? '#FDF7F7'
      : estoqueAuto ? '#F3FBF7'
      : fechadaSemProva ? '#F6F6F6'
      : '#FFFBF0';
    var selo = p.tipo === 'descarte'
      ? '<span style="background:#FBEAE8;color:#8C1D18;border-radius:6px;padding:2px 8px;font-size:11.5px;">DESCARTE</span>'
      : '<span style="background:#E1F5EE;color:#0F6E56;border-radius:6px;padding:2px 8px;font-size:11.5px;">RECUPERADA</span>';
    var estado = {
      pendente: '<span style="color:#8a6d00;">aguardando o admin</span>',
      autorizado: '<span style="color:#0F6E56;">autorizado — pode executar</span>',
      recusado: '<span style="color:#8C1D18;">recusado</span>',
      concluido: '<span style="color:#555;">concluído</span>',
    }[p.status] || esc(p.status);

    // b131 - o NUMERO DA PECA em faixa azul no topo do pedido. Sem isso a
    // fila virava uma lista de SKUs iguais e nao dava pra saber de qual
    // luminaria era cada pedido.
    // b191 - CONTORNO INTEIRO na cor (antes so a lateral esquerda era
    // colorida e a parte de baixo ficava aberta, sem fechar o card)
    var h = '<div style="border:2px solid ' + cor + ';border-radius:10px;overflow:hidden;margin-bottom:8px;">'
      + (p.defeito_id
          // b211 - o banner ja abria a ficha, mas parecia so um titulo. Agora
          // o "abrir ficha" e um BOTAO de verdade, com cara de clicavel.
          ? '<div style="background:#3C3489;color:#fff;padding:8px 12px;font-size:15px;font-weight:800;'
            + 'letter-spacing:.4px;display:flex;align-items:center;gap:10px;">PEÇA #' + esc(p.defeito_id)
            + '<button type="button" onclick="abrirFichaDefeito(\'' + esc(p.defeito_id) + '\')" '
            + 'style="margin-left:auto;background:#fff;color:#3C3489;border:none;border-radius:7px;'
            + 'padding:5px 12px;font-size:12.5px;font-weight:800;cursor:pointer;">📂 Abrir dados</button></div>'
          : '')
      + '<div style="padding:11px;background:' + fundoTopo + ';">'
      + '<div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-bottom:5px;">' + selo
      + '<b style="font-size:13.5px;">' + esc(p.sku || '-') + '</b>'
      + '<span style="color:#888;font-size:11.5px;">' + esc(p.quem_pediu || '-') + ' · ' + dataBr(p.criado_em) + '</span>'
      + '<span style="margin-left:auto;font-size:12px;">' + estado + '</span>'
      // b194 (pedido do Diego) - o botao passa a se CHAMAR "Arquivar",
      // com a pastinha ao lado do nome (antes era so o icone solto, que
      // nao dizia o que fazia sem passar o mouse).
      + ((comAcoes && euSouAdmin)
          ? (daAbaArquivadas
              ? '<button type="button" title="Devolver esta solicitação para a fila" onclick="arquivarPedido(' + p.id + ',false,true)" '
                + 'style="border:1px solid #cfc7ea;background:#f4f1fb;color:#3C3489;border-radius:7px;'
                + 'padding:4px 10px;font-size:12px;font-weight:700;cursor:pointer;line-height:1.4;white-space:nowrap;">'
                + 'Desarquivar ↩️</button>'
              : '<button type="button" title="Já tratei — arquivar esta solicitação" onclick="arquivarPedido(' + p.id + ',true,false)" '
                + 'style="border:1px solid #ddd;background:#fff;color:#666;border-radius:7px;'
                + 'padding:4px 10px;font-size:12px;cursor:pointer;line-height:1.4;white-space:nowrap;">'
                + 'Arquivar 🗂️</button>')
          : '')
      + '</div>'
      + (p.titulo
          ? '<div style="font-size:14px;font-weight:600;margin:2px 0 6px;">' + esc(p.titulo) + '</div>'
          : '')
      + (p.localizacao ? '<div style="font-size:12px;color:#777;margin-bottom:5px;">📍 ' + esc(p.localizacao) + '</div>' : '')
      // b192 (review do Codex) - quem nao distingue as cores precisa LER que houve lancamento.
      // b724 (Codex #583) - a PROVA e estoque_produto_id (confirmacao do Bling), nunca `estoque_qtd`: desde o b724 a
      // reserva grava a quantidade TENTADA antes do Bling responder — relancamento recusado ou incerto deixa
      // estoque_qtd preenchido sem entrada nenhuma. Sem quantidade, mostra sem ela.
      + (estoqueAuto
          ? '<div style="background:#e9f7ef;border:1.5px solid #0F6E56;border-radius:9px;padding:8px 12px;margin:4px 0 7px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">'
            + '<b style="color:#0F6E56;font-size:14px;letter-spacing:.3px;">'
            + ('📦 LANÇADO EM ESTOQUE' + (p.estoque_qtd ? ' · ' + esc(p.estoque_qtd) + ' un.' : ''))
            + '</b>'
            + (p.estoque_produto_id
                ? '<a href="https://www.bling.com.br/estoque.php?buscaid=' + esc(p.estoque_produto_id)
                  + '" target="_blank" style="color:var(--marca-texto);font-weight:600;font-size:12.5px;">conferir no Bling ↗</a>'
                : '')
            + '</div>'
          : '')
      // b192 - o AMBAR tambem se explica por escrito
      // b193 - o AMBAR so aparece quando a entrada AINDA E ESPERADA
      + (faltaLancar
          ? '<div style="background:#FFF8E7;border:1.5px solid #B26A00;border-radius:9px;padding:7px 11px;margin:4px 0 7px;'
            + 'font-size:12.5px;color:#8a5200;font-weight:600;">⏳ AINDA SEM LANÇAMENTO NO ESTOQUE</div>'
          : '')
      // b193 - fechada SEM registro de entrada: diz exatamente isso, sem
      // afirmar que houve lancamento (o "Marcar Como Feito" nao prova nada)
      + (fechadaSemProva
          ? '<div style="background:#F1F1F1;border:1.5px solid #9A9A9A;border-radius:9px;padding:7px 11px;margin:4px 0 7px;'
            + 'font-size:12.5px;color:#555;font-weight:600;">'
            + (p.status === 'recusado'
                ? '🚫 RECUSADA — nenhuma entrada de estoque prevista'
                : '✔️ FECHADA sem registro de entrada automática — confira no Bling se precisa lançar')
            + '</div>'
          : '')
      + (p.observacao ? '<div style="font-size:12.5px;color:#555;margin-bottom:6px;">' + esc(p.observacao) + '</div>' : '')
      // b161 - a entrada automatica falhou? botao de relancar (so faz
      // sentido pra RECUPERADA ja autorizada e ainda sem o id do produto)
      + ((p.tipo === 'recuperado' && (p.status === 'autorizado' || p.status === 'concluido') && !p.estoque_produto_id)
          ? '<div style="margin:4px 0 6px;"><button type="button" onclick="relancarEstoque(\'' + esc(p.id) + '\', this)"'
            + ' style="background:#0F6E56;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer;">'
            + '🔄 Lançar estoque no Bling</button>'
            + ' <span style="font-size:11.5px;color:#a05a00;">a entrada automática não entrou — clique pra tentar de novo</span></div>'
          : '');

    var doa = Array.isArray(p.doadores) ? p.doadores : [];
    if (doa.length) {
      h += '<div style="font-size:12px;color:#666;margin-bottom:6px;">tirou: '
        + doa.map(function (d) { return esc(d.peca) + ' (PEÇA #' + esc(d.defeito_id) + ')'; }).join(' · ') + '</div>';
    }
    // b135 - so o ADMIN ve os botoes de decidir. O servidor ja recusava
    // (403 em autorizar/recusar), mas mostrar um botao que nao funciona e
    // pior do que nao mostrar: o estoquista clicaria achando que resolveu.
    if (comAcoes && p.status === 'pendente' && !euSouAdmin) {
      h += '<div style="font-size:12.5px;color:#8a6d00;background:#FEF6E7;border-radius:7px;'
        + 'padding:7px 10px;">⏳ Aguardando o admin liberar.</div>';
    }
    if (comAcoes && p.status === 'pendente' && euSouAdmin) {
      h += '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">';
      if (p.tipo === 'recuperado') {
        // b164 - desde a b162 o botao LANCA DE VERDADE no Bling (entrada no
        // deposito Geral, com o custo do cadastro) e o pedido ja se
        // conclui sozinho. O texto do botao agora diz a verdade.
        h += '<div style="width:100%;font-size:11.5px;color:#777;margin-bottom:5px;">'
          + 'Quantas unidades boas saíram desta peça — vão entrar no depósito <b>Geral</b> do Bling:</div>'
          + '<input id="q_' + p.id + '" type="number" min="1" value="' + esc(p.quantidade || 1) + '" style="width:64px;height:34px;padding:0 8px;border:1px solid #ddd;border-radius:8px;">'
          + '<button onclick="decidirPedido(' + p.id + ',\'autorizar\')" style="flex:1;background:#116B4E;color:#fff;border:none;border-radius:8px;padding:9px;cursor:pointer;font-weight:600;">📦 Lançar Estoque no Bling</button>';
      } else {
        h += '<button onclick="decidirPedido(' + p.id + ',\'autorizar\')" style="flex:1;background:#9E1A1A;color:#fff;border:none;border-radius:8px;padding:9px;cursor:pointer;font-weight:600;">Autorizar Descarte</button>';
      }
      h += '<button onclick="decidirPedido(' + p.id + ',\'recusar\')" style="border:1px solid #ddd;background:#fff;border-radius:8px;padding:9px 14px;cursor:pointer;">Recusar</button></div>';
    }
    // b164 - recuperada COM estoque lancado nao precisa de "Marcar Como
    // Feito": o lancamento JA e a conclusao (o backend agora fecha
    // sozinho; esta condicao cobre tambem os pedidos antigos).
    if (comAcoes && p.status === 'autorizado' && !(p.tipo === 'recuperado' && p.estoque_produto_id)) {
      h += '<button onclick="decidirPedido(' + p.id + ',\'concluir\')" style="width:100%;margin-top:4px;border:1px solid #ddd;background:#fff;border-radius:8px;padding:9px;cursor:pointer;">Marcar Como Feito</button>';
    }
    // b191 - o botao saiu daqui: virou um botao PEQUENO no canto do
    // cabecalho do card (a faixa de largura total ocupava meia tela)
    return h + '</div></div>';
  }

  // b189 (pedido do Diego) - a fila ganhou DUAS ABAS: o que ainda esta na
  // frente dele e o que ele ja tratou. "Tirar da frente" nao apaga nem muda
  // status - so arquiva, e a outra aba devolve pra fila quando ele quiser.
  window.abrirFilaPedidos = async function (voltando, verArquivadas) {
    var arq = !!verArquivadas;
    window._filaArquivadas = arq;
    // b190 (review do Codex) - a aba vai na pilha de navegacao: abrir
    // uma peca a partir de "Ja tratadas" e voltar caia sempre em "Na fila".
    registrar('fila', arq, voltando);
    // b190 - resposta ATRASADA nao pinta a tela: trocar de aba antes de
    // a anterior chegar desenhava a lista velha com botoes da aba errada.
    var meuToken = (window._filaToken = (window._filaToken || 0) + 1);
    abrir(topo('📥 Solicitações do Galpão') + '<div style="padding:16px;color:#888;">carregando...</div>');
    var d = await api('/api/defeitos/pedidos' + (arq ? '?arquivados=1' : ''));
    if (meuToken !== window._filaToken) return;      // b190 - chegou tarde, ignora
    var lista = (d && d.pedidos) || [];
    var aba = function (rotulo, ativo, alvo) {
      return '<button type="button" onclick="abrirFilaPedidos(false,' + (alvo ? 'true' : 'false') + ')" '
        + 'style="border:none;border-radius:8px;padding:9px 14px;font-weight:700;font-size:13px;cursor:pointer;margin-right:7px;'
        + (ativo ? 'background:#3C3489;color:#fff;' : 'background:#eee;color:#555;') + '">' + rotulo + '</button>';
    };
    var vazio = arq
      ? 'nada arquivado ainda — o que você arquivar aparece aqui.'
      : 'nenhuma solicitação na fila. 🎉';
    var html = topo('📥 Solicitações do Galpão')
      + '<div style="padding:14px;">'
      + '<div id="filaAviso"></div>'
      + '<div style="margin-bottom:11px;">'
        + aba('⏳ Na fila', !arq, false)
        + aba('🗂️ Arquivadas', arq, true)   // b194 - era "Já tratadas"
      + '</div>'
      + (lista.length ? lista.map(function (p) { return linhaPedido(p, true, arq); }).join('')
                      : '<div style="color:#888;font-size:13px;">' + vazio + '</div>')
      + '</div>';
    abrir(html);
  };

  // b189 - tira da frente (ou devolve pra fila). SEM POPUP: o aviso de erro
  // aparece numa faixa dentro do proprio card, e a lista se recarrega.
  window.arquivarPedido = async function (id, arquivar, daAba) {
    var aviso = document.getElementById('filaAviso');
    try {
      var r = await api('/api/defeitos/pedido/' + id + '/arquivar', {
        method: 'POST', body: JSON.stringify({ arquivar: !!arquivar }),
      });
      if (r && r.ok) { abrirFilaPedidos(false, !!daAba); return; }   // b190
      if (aviso) {
        aviso.innerHTML = '<div style="background:#fff8e1;border:1px solid #ffe082;border-radius:8px;'
          + 'padding:9px 11px;font-size:12.5px;color:#7a5c00;margin-bottom:10px;">⚠ '
          + esc((r && r.erro) || 'não consegui') + '</div>';
      }
    } catch (e) {
      if (aviso) {
        aviso.innerHTML = '<div style="background:#fdecea;border:1px solid #f5c6c3;border-radius:8px;'
          + 'padding:9px 11px;font-size:12.5px;color:#8C1D18;margin-bottom:10px;">Erro de conexão.</div>';
      }
    }
  };

  window.decidirPedido = async function (id, acao) {
    var q = document.getElementById('q_' + id);
    var r = await api('/api/defeitos/pedido/' + id + '/decidir', {
      method: 'POST',
      body: JSON.stringify({ acao: acao, quantidade: q ? q.value : undefined }),
    });
    if (!r.ok) { alert(r.erro || 'não consegui'); return; }

    // b133 - o lancamento no Bling pode falhar sem invalidar a liberacao.
    // Aviso na hora, com o link pra conferir - ou pra lancar a mao.
    var est = r.pedido && r.pedido.estoque_bling;
    if (est) {
      if (est.ok) {
        alert('Liberado e lançado no Bling: ' + est.quantidade + ' un. no depósito Geral'
          + (est.custo ? ' · custo R$ ' + Number(est.custo).toFixed(2).replace('.', ',') + ' por unidade' : ' (SEM custo no cadastro do produto)')
          + '.'
          // b713 (Codex #584) - lancou, mas a confirmacao nao gravou no pedido: avisa (o pedido fica "em andamento")
          + (est.aviso ? '\n\n⚠️ ' + est.aviso : ''));
        // b164 - NAO abre mais a aba do Bling sozinho (pedido do Diego):
        // o link "conferir a entrada" fica no card, clica quem quiser.
      } else if (est.incerto) {
        // b713 (Codex #584, P1) - INCERTO nao e recusa: o Bling pode TER lancado e a resposta se perdeu. Mandar
        // "lance a mao" aqui dobraria o estoque. O pedido ficou marcado "em andamento"; so relanca depois de conferir.
        alert('Peça liberada, mas o Bling NÃO CONFIRMOU o lançamento:\n' + (est.erro || '')
          + '\n\n⚠️ NÃO lance à mão ainda: a entrada PODE já existir. Confira o estoque do produto no Bling.'
          + '\n• Se NÃO entrou: use "Lançar estoque no Bling" na ficha e confirme.'
          + '\n• Se entrou: está tudo certo; o pedido fica marcado "em andamento" até alguém confirmar.');
      } else {
        alert('Peça liberada, MAS o Bling não aceitou o lançamento:\n' + (est.erro || '')
          + '\n\nUse "Lançar estoque no Bling" na ficha: lá dá pra corrigir o SKU. Ficou anotado no histórico da peça.');
      }
    }
    abrirFilaPedidos();
  };

  // descobre se quem esta logado e admin (pra mostrar a fila)
  (async function () {
    try {
      var m = await api('/api/auth/me');
      euSouAdmin = !!(m && (m.tipo === 'admin' || m.admin));
    } catch (e) {}
  })();
})();
