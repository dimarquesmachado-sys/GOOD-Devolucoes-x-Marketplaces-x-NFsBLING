// ============================================================
// public/admin/relatorios.js
// ------------------------------------------------------------
// Frontend do relatorio. Usa fetch direto pros endpoints.
// ============================================================

// b651 - a MESMA pagina roda na GOOD (raiz) e nas instancias /amb e
// /girassol: a base da API sai do caminho da propria pagina.
// '' na GOOD; '/amb' e '/girassol' nas instancias.
const BASE_API = location.pathname.replace(/\/admin\/relatorios\.html.*$/i, '');

// Estado global
let dadosAtual = null;   // ultima resposta de /api/admin/relatorios/devolucoes
let tagsCache = [];      // todas as tags
let devolucaoSelecionadaId = null; // pro modal de aplicar tags

// ============================================================
// HELPERS
// ============================================================

function fmtMoeda(v) {
  if (v === null || v === undefined || isNaN(v)) return 'R$ 0,00';
  return Number(v).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

// Codex A316 (23/12/2026 — "A planilha pode exibir dia diferente do intervalo de Sao Paulo"): o filtro do relatorio e o
// "hoje" sao o dia de SAO PAULO, mas a tabela e o Excel formatavam no fuso do APARELHO — a triagem de 12/12 as 22h30 de
// Brasilia aparecia como 13/12 num aparelho em UTC, e a data fiscal sem hora ("2026-12-12", lida como meia-noite UTC)
// recuava pra 11/12 em Sao Paulo. Agora:
//   - INSTANTE (tem fuso: "…Z" ou "…-03:00", como o `created_at` do banco) → mostrado no fuso comercial, Sao Paulo;
//   - DATA CIVIL (sem fuso: "2026-12-12" ou "2026-12-12 10:30:00", como a data da nota no Bling) → o dia e a hora
//     ESCRITOS, sem conversao de instante.
// Qualquer aparelho, em qualquer fuso, mostra a mesma data.
const FUSO_COMERCIAL = 'America/Sao_Paulo';
const DATA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/;

function partesDaData(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const s = String(valor).trim();
  const m = DATA_CIVIL.exec(s);
  if (m) return { dia: m[3] + '/' + m[2] + '/' + m[1], hora: m[4] ? m[4] + ':' + m[5] : '' };
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return {
    dia: d.toLocaleDateString('pt-BR', { timeZone: FUSO_COMERCIAL, day: '2-digit', month: '2-digit', year: 'numeric' }),
    hora: d.toLocaleTimeString('pt-BR', { timeZone: FUSO_COMERCIAL, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),   // h23: meia-noite e 00:15, nunca 24:15
  };
}

function fmtData(iso) {
  const p = partesDaData(iso);
  if (!p) return '—';
  return p.hora ? p.dia + ' ' + p.hora : p.dia;
}

function fmtDataCurta(iso) {
  const p = partesDaData(iso);
  return p ? p.dia : '—';
}

function fmtHora(iso) {
  const p = partesDaData(iso);
  return p ? p.hora : '';
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// 26/12/2026 (check do Devolucoes) - as mesmas regras da triagem (public/js/helpers.js): texto dentro de onclick="f('...')" e
// link gravado no registro (so http/https)
function jsArg(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')
    .replace(/</g, '\\x3C').replace(/\r?\n/g, ' ');
}
function linkSeguro(u) {
  const s = String(u == null ? '' : u).trim();
  return /^https?:\/\//i.test(s) ? escapeHtml(s) : '';
}

function setarDatasPadrao() {
  // Default: ultimos 30 dias, contando hoje (29/12, R19: comecava 30 dias ANTES de hoje — 31 datas)
  // 13/12 (Norte 09 · 6.2): o "hoje" e o de Sao Paulo — o toISOString dava o dia de UTC (das 21h a meia-noite, amanha)
  const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const hoje = diaSP(Date.now());
  document.getElementById('dataInicio').value = new Date(Date.parse(hoje + 'T12:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
  document.getElementById('dataFim').value = hoje;
}

// ============================================================
// CARREGAR DADOS
// ============================================================

async function carregar() {
  const params = new URLSearchParams();
  const dataInicio = document.getElementById('dataInicio').value;
  const dataFim = document.getElementById('dataFim').value;
  const tipo = document.getElementById('tipo').value;
  const produtoSku = document.getElementById('produtoSku').value.trim();
  const funcionario = document.getElementById('funcionario').value;
  const tagId = document.getElementById('tagId').value;

  if (dataInicio) params.set('data_inicio', dataInicio);
  if (dataFim) params.set('data_fim', dataFim);
  if (tipo && tipo !== 'todos') params.set('tipo', tipo);
  if (produtoSku) params.set('produto_sku', produtoSku);
  if (funcionario) params.set('funcionario', funcionario);
  if (tagId) params.set('tag_id', tagId);

  document.getElementById('tabelaWrap').innerHTML = '<div class="loading">Carregando...</div>';

  try {
    const r = await fetch(BASE_API + '/api/admin/relatorios/devolucoes?' + params.toString(), {
      credentials: 'include',
    });
    const d = await r.json();

    if (!d.ok) {
      document.getElementById('tabelaWrap').innerHTML = '<div class="loading" style="color:#b00020;">Erro: ' + escapeHtml(d.erro || 'desconhecido') + '</div>';
      return;
    }

    dadosAtual = d;
    renderizarCards(d.cards);
    renderizarRankings(d.rankingSKUs, d.rankingProblemas);
    renderizarFuncionarios(d.porFuncionario);
    renderizarTabela(d.devolucoes);
  } catch (err) {
    console.error('[carregar] erro:', err);
    document.getElementById('tabelaWrap').innerHTML = '<div class="loading" style="color:#b00020;">Erro ao carregar: ' + escapeHtml(err.message) + '</div>';
  }
}

function renderizarCards(c) {
  document.getElementById('cardTotal').textContent = c.total;
  document.getElementById('cardAprovadas').textContent = c.totalAprovado;
  document.getElementById('cardProblemas').textContent = c.totalProblema;
  document.getElementById('cardPctProblema').textContent = c.percentualProblema + '%';
  document.getElementById('cardSKUsUnicos').textContent = c.totalSKUsUnicos || 0;
  document.getElementById('cardUnidades').textContent = c.totalUnidades || 0;
  document.getElementById('cardValor').textContent = fmtMoeda(c.valorTotal);
  // b721 (P1-08): o valor e por item que voltou; quando parte dele e aproximada (triagem antiga, sem a lista do que
  // voltou) ou desconhecida (item sem preco), o card DIZ — em vez de fingir precisao
  const elValor = document.getElementById('cardValor');
  const avisos = [];
  if (c.valorAproximadoDevolucoes > 0) avisos.push(c.valorAproximadoDevolucoes + ' devolução(ões) antiga(s) com valor aproximado (sem a lista do que voltou)');
  if (c.valorItensDesconhecidos > 0) avisos.push(c.valorItensDesconhecidos + ' item(ns) sem preço, fora da soma');
  elValor.title = avisos.join(' · ');
  if (avisos.length) elValor.textContent += ' ≈';
  // (A317) o estorno sem retorno (reembolso sem a peca voltar) nao conta nas devolucoes recebidas: indicador proprio,
  // so quando ha algum no periodo
  const est = c.estornosSemRetorno || { registros: 0, unidades: 0 };
  const caixa = document.getElementById('cardEstornosCaixa');
  if (caixa) {
    caixa.hidden = !(est.registros > 0);
    document.getElementById('cardEstornos').textContent = est.registros;
    caixa.title = est.registros > 0 ? est.unidades + ' unidade(s) reembolsada(s) sem a peça voltar — fora das devoluções, das unidades e do valor acima' : '';
  }
}

function renderizarRankings(skus, problemas) {
  const elSku = document.getElementById('rankingSKUs');
  if (!skus || skus.length === 0) {
    elSku.innerHTML = '<div class="empty-state">Sem dados no período</div>';
  } else {
    elSku.innerHTML = montarTabelaRanking(skus, 'qtde_total', 'num_devolucoes', 'status');
  }

  const elProb = document.getElementById('rankingProblemas');
  if (!problemas || problemas.length === 0) {
    elProb.innerHTML = '<div class="empty-state">Nenhum problema reportado no período</div>';
  } else {
    elProb.innerHTML = montarTabelaRanking(problemas, 'qtde_problema', 'num_devolucoes_problema', 'status_problema', 'problema');
  }
}

// v3.16.1 - monta a tabela de ranking com colunas extras
function montarTabelaRanking(lista, qtdeKey, devKey, statusKey, modo) {
  const isProblema = modo === 'problema';
  let html = '<table class="ranking">';
  html += '<thead><tr>';
  html += '<th></th>'; // posicao
  html += '<th>SKU / Produto</th>';
  html += '<th class="num" title="Soma de unidades devolvidas">Unid.</th>';
  html += '<th class="num" title="Quantas etiquetas foram bipadas (devoluções distintas)">Devoluç.</th>';
  html += '</tr></thead><tbody>';

  for (let i = 0; i < lista.length; i++) {
    const s = lista[i];
    const posCls = i === 0 ? 'top1' : i === 1 ? 'top2' : i === 2 ? 'top3' : '';
    const qtde = s[qtdeKey];
    const numDev = s[devKey];

    html += '<tr>';
    html += `<td class="pos ${posCls}">${i + 1}</td>`;
    html += `<td class="sku-col">
      <div class="sku-nome">${escapeHtml(s.sku)}</div>
      <div class="produto-nome">${escapeHtml(s.titulo || '')}</div>
    </td>`;
    html += `<td class="num ${isProblema ? 'num-problema' : ''}">${qtde}</td>`;
    html += `<td class="num">${numDev}</td>`;
    html += '</tr>';
  }

  html += '</tbody></table>';
  return html;
}

function renderizarFuncionarios(lista) {
  const sel = document.getElementById('funcionario');
  const valorAtual = sel.value;
  // Mantém a opção "Todos" + adiciona os outros
  const opts = ['<option value="">Todos</option>'];
  (lista || []).forEach(f => {
    if (f.nome === '(nao identificado)') return;
    opts.push(`<option value="${escapeHtml(f.nome)}">${escapeHtml(f.nome)} (${f.total})</option>`);
  });
  sel.innerHTML = opts.join('');
  sel.value = valorAtual; // Mantém seleção
}

// v3.16.1 - Estado da ordenação (persistente entre re-renders)
// Padrao: maiores quantidades primeiro
let ordenacaoAtual = { col: 'produto_qtd', dir: 'desc' };

// b721 (Codex #591) - o valor de cada devolucao vem do servidor, somado POR ITEM que voltou (o mesmo numero dos cards
// e do ranking). Ate o b720 a tabela e o Excel refaziam produto_valor_unit × produto_qtd — A R$10 + B R$100 dava R$20.
function valorDaDevolucao(d) {
  const v = Number(d && d.valor_devolvido);
  return Number.isFinite(v) ? v : 0;
}

// 22/12/2026 (auditoria do Codex A313) - A COMPOSICAO DA LINHA, PRODUTO A PRODUTO. A tabela e a planilha mostravam so o
// 1o produto (produto_sku) com a quantidade SOMADA de todos: A 1 + B 1 saia "A · 2". O servidor manda `itens_relatorio`
// (cada produto que voltou, com o SKU atual, a quantidade e o preco — ja so os que casam com o filtro de produto).
// Resposta antiga (sem o campo): a linha como era.
function itensDaLinha(d) {
  if (d && Array.isArray(d.itens_relatorio) && d.itens_relatorio.length) return d.itens_relatorio;
  return [{ sku: (d && d.produto_sku) || '', titulo: (d && d.produto_titulo) || '', qtd: Number((d && d.produto_qtd) || 1), valor_unit: null }];
}
function qtdDaLinha(d) {
  return itensDaLinha(d).reduce((t, it) => t + (Number(it.qtd) || 0), 0);
}
// a devolucao a que a linha pertence: as duas partes da dividida (boas + com defeito) levam o mesmo codigo
function codigoDaDevolucao(d) {
  return d && d.grupo_triagem ? String(d.grupo_triagem) : String((d && d.id) || '');
}

function ordenarLista(lista, col, dir) {
  const mult = dir === 'asc' ? 1 : -1;
  return [...lista].sort((a, b) => {
    let va, vb;
    switch (col) {
      case 'created_at':
        va = new Date(a.created_at || 0).getTime();
        vb = new Date(b.created_at || 0).getTime();
        break;
      case 'tipo':
        va = a.tipo || '';
        vb = b.tipo || '';
        break;
      case 'produto_sku':
        va = String(itensDaLinha(a)[0].sku || '').toLowerCase();
        vb = String(itensDaLinha(b)[0].sku || '').toLowerCase();
        break;
      case 'produto_qtd':
        va = qtdDaLinha(a);
        vb = qtdDaLinha(b);
        break;
      case 'valor_total':
        va = valorDaDevolucao(a);
        vb = valorDaDevolucao(b);
        break;
      case 'nf_numero':
        // NF é número, mas pode vir como string. Tenta converter.
        va = Number(a.nf_numero) || a.nf_numero || '';
        vb = Number(b.nf_numero) || b.nf_numero || '';
        break;
      case 'buyer_nome':
        va = (a.buyer_nome || '').toLowerCase();
        vb = (b.buyer_nome || '').toLowerCase();
        break;
      case 'funcionario':
        va = (a.funcionario || '').toLowerCase();
        vb = (b.funcionario || '').toLowerCase();
        break;
      case 'tags':
        // Ordena pela 1a tag (alfabetica). Sem tag vai pro fim.
        va = (a.tags && a.tags.length > 0) ? (a.tags[0].nome || '').toLowerCase() : 'zzzz_sem_tag';
        vb = (b.tags && b.tags.length > 0) ? (b.tags[0].nome || '').toLowerCase() : 'zzzz_sem_tag';
        break;
      default:
        return 0;
    }
    if (va < vb) return -1 * mult;
    if (va > vb) return 1 * mult;
    return 0;
  });
}

function ordenarPor(col) {
  if (ordenacaoAtual.col === col) {
    // Mesma coluna: alterna direção
    ordenacaoAtual.dir = ordenacaoAtual.dir === 'asc' ? 'desc' : 'asc';
  } else {
    // Nova coluna: começa desc pra numéricos, asc pra texto
    const colsNumericas = ['created_at', 'produto_qtd', 'valor_total', 'nf_numero'];
    ordenacaoAtual.col = col;
    ordenacaoAtual.dir = colsNumericas.includes(col) ? 'desc' : 'asc';
  }
  if (dadosAtual && dadosAtual.devolucoes) {
    renderizarTabela(dadosAtual.devolucoes);
  }
}

function renderizarTabela(devolucoes) {
  const wrap = document.getElementById('tabelaWrap');
  // (A312) a devolucao dividida na triagem (boas + com defeito) e UMA devolucao em dois registros: o titulo contava 2
  const nDevolucoes = new Set(devolucoes.map((d) => (d.grupo_triagem ? 'g:' + d.grupo_triagem : 'id:' + d.id))).size;
  document.getElementById('tabelaTitulo').textContent = `📋 Devoluções (${nDevolucoes})` + (nDevolucoes !== devolucoes.length ? ` · ${devolucoes.length} linhas` : '');

  if (devolucoes.length === 0) {
    wrap.innerHTML = '<div class="empty-state">Nenhuma devolução encontrada com esses filtros.</div>';
    return;
  }

  // Aplica ordenação atual
  const lista = ordenarLista(devolucoes, ordenacaoAtual.col, ordenacaoAtual.dir);

  // Helper pra classes de ordenação
  const sortCls = (col) => {
    if (ordenacaoAtual.col !== col) return 'sortable';
    return 'sortable sort-' + ordenacaoAtual.dir;
  };

  let html = '<table class="devolucoes"><thead><tr>';
  html += `<th class="${sortCls('created_at')}" onclick="ordenarPor('created_at')" title="Clique pra ordenar por data">Data</th>`;
  html += `<th class="${sortCls('tipo')}" onclick="ordenarPor('tipo')" title="Clique pra agrupar por tipo">Tipo</th>`;
  html += `<th class="${sortCls('produto_sku')}" onclick="ordenarPor('produto_sku')" title="Clique pra ordenar A-Z / Z-A">SKU</th>`;
  html += '<th>Produto</th>';
  html += `<th class="${sortCls('produto_qtd')}" onclick="ordenarPor('produto_qtd')" title="Clique pra ordenar por qtde">Qtde</th>`;
  html += `<th class="${sortCls('valor_total')}" onclick="ordenarPor('valor_total')" title="Clique pra ordenar por valor">Valor</th>`;
  html += `<th class="${sortCls('nf_numero')}" onclick="ordenarPor('nf_numero')" title="Clique pra ordenar por NF">NF</th>`;
  html += `<th class="${sortCls('buyer_nome')}" onclick="ordenarPor('buyer_nome')" title="Clique pra ordenar por comprador A-Z / Z-A">Comprador</th>`;
  html += '<th>Pedido ML</th>';
  html += '<th>Pedido Bling</th>';
  html += `<th class="${sortCls('funcionario')}" onclick="ordenarPor('funcionario')" title="Clique pra agrupar por funcionário">Funcionário</th>`;
  html += `<th class="${sortCls('tags')}" onclick="ordenarPor('tags')" title="Clique pra agrupar por tag (1a tag)">Tags</th>`;
  html += '</tr></thead><tbody>';

  // v3.16.1 - acumula totais
  let totalQtde = 0;
  let totalValor = 0;

  for (const d of lista) {
    const tagsHtml = (d.tags || []).map(t =>
      `<span class="tag" style="background:${escapeHtml(t.cor)};">${escapeHtml(t.nome)}</span>`
    ).join('');

    const itens = itensDaLinha(d);
    const qtde = qtdDaLinha(d);
    const valor = valorDaDevolucao(d);
    totalQtde += qtde;
    totalValor += valor;

    html += '<tr>';
    html += `<td>${fmtData(d.created_at)}</td>`;
    html += `<td><span class="tipo-badge tipo-${escapeHtml(d.tipo)}">${escapeHtml(d.tipo)}</span></td>`;
    // (A313) um produto por linha da celula; com mais de um, a quantidade de cada um ao lado do SKU
    html += `<td>${itens.map((it) => `<strong>${escapeHtml(it.sku || '—')}</strong>${itens.length > 1 ? ` <small>×${it.qtd}</small>` : ''}`).join('<br>')}</td>`;
    html += `<td class="produto-celula">${itens.map((it) => escapeHtml(it.titulo || '—')).join('<br>')}</td>`;
    html += `<td>${qtde}</td>`;
    html += `<td${d.valor_aproximado ? ' title="Valor aproximado: triagem antiga, sem o preço de cada item que voltou"' : ''}>${fmtMoeda(valor)}${d.valor_aproximado ? ' ≈' : ''}${d.itens_sem_preco > 0 ? ' <small title="' + d.itens_sem_preco + ' item(ns) sem preço, fora da soma">(+' + d.itens_sem_preco + ' s/ preço)</small>' : ''}</td>`;
    html += `<td>${linkSeguro(d.nf_link_danfe) ? `<a href="${linkSeguro(d.nf_link_danfe)}" target="_blank">${escapeHtml(d.nf_numero || '?')}</a>` : escapeHtml(d.nf_numero || '—')}</td>`;
    html += `<td>${escapeHtml(d.buyer_nome || '—')}${d.buyer_nickname ? `<br><small style="color:#666;">${escapeHtml(d.buyer_nickname)}</small>` : ''}</td>`;
    html += `<td>${escapeHtml(d.order_id || '—')}</td>`;
    html += `<td>${escapeHtml(d.pedido_bling_numero || '—')}</td>`;
    html += `<td>${escapeHtml(d.funcionario || '—')}</td>`;
    html += `<td>${tagsHtml}<br><button class="btn-tags" onclick="abrirAplicarTags('${d.id}')">+ Tags</button></td>`;
    html += '</tr>';
  }

  html += '</tbody>';
  // v3.16.1 - linha de totais
  html += '<tfoot><tr>';
  html += `<td colspan="4" style="text-align:right;">TOTAIS (${lista.length} registros):</td>`;
  html += `<td>${totalQtde}</td>`;
  html += `<td>${fmtMoeda(totalValor)}</td>`;
  html += '<td colspan="6"></td>';
  html += '</tr></tfoot>';
  html += '</table>';
  wrap.innerHTML = html;
}

// ============================================================
// TAGS - GERENCIAR
// ============================================================

async function carregarTags() {
  try {
    const r = await fetch(BASE_API + '/api/admin/tags', { credentials: 'include' });
    const d = await r.json();
    if (d.ok) {
      tagsCache = d.tags || [];
      // Atualiza dropdown de filtro
      const sel = document.getElementById('tagId');
      const valorAtual = sel.value;
      const opts = ['<option value="">Todas</option>'];
      tagsCache.forEach(t => {
        opts.push(`<option value="${t.id}">${escapeHtml(t.nome)}</option>`);
      });
      sel.innerHTML = opts.join('');
      sel.value = valorAtual;
    }
  } catch (e) {
    console.error('[carregarTags] erro:', e);
  }
}

function renderizarListaTags() {
  const wrap = document.getElementById('modalGerenciarLista');
  if (tagsCache.length === 0) {
    wrap.innerHTML = '<div class="empty-state">Nenhuma tag cadastrada ainda.</div>';
    return;
  }
  wrap.innerHTML = tagsCache.map(t => `
    <div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #f0f0f0;">
      <span class="tag" style="background:${escapeHtml(t.cor)};">${escapeHtml(t.nome)}</span>
      <span style="flex:1;font-size:12px;color:#666;">${escapeHtml(t.cor)}</span>
      <button class="btn danger" onclick="excluirTag('${t.id}', '${jsArg(t.nome)}')">Excluir</button>
    </div>
  `).join('');
}

async function adicionarTag() {
  const nome = document.getElementById('novoTagNome').value.trim();
  const cor = document.getElementById('novoTagCor').value;
  if (!nome) {
    alert('Digite um nome');
    return;
  }
  try {
    const r = await fetch(BASE_API + '/api/admin/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ nome, cor }),
    });
    const d = await r.json();
    if (!d.ok) {
      alert('Erro: ' + (d.erro || 'desconhecido'));
      return;
    }
    document.getElementById('novoTagNome').value = '';
    await carregarTags();
    renderizarListaTags();
  } catch (e) {
    alert('Erro: ' + e.message);
  }
}

async function excluirTag(id, nome) {
  if (!confirm(`Excluir a tag "${nome}"?\n\nIsso removerá ela de todas as devoluções marcadas.`)) return;
  try {
    const r = await fetch(BASE_API + '/api/admin/tags/' + id, {
      method: 'DELETE',
      credentials: 'include',
    });
    const d = await r.json();
    if (!d.ok) {
      alert('Erro: ' + (d.erro || 'desconhecido'));
      return;
    }
    await carregarTags();
    renderizarListaTags();
  } catch (e) {
    alert('Erro: ' + e.message);
  }
}

// ============================================================
// TAGS - APLICAR NUMA DEVOLUCAO
// ============================================================

function abrirAplicarTags(devolucaoId) {
  if (tagsCache.length === 0) {
    alert('Você ainda não cadastrou nenhuma tag.\n\nClique em "🏷️ Gerenciar Tags" pra criar.');
    return;
  }

  devolucaoSelecionadaId = devolucaoId;
  const dev = (dadosAtual.devolucoes || []).find(d => d.id === devolucaoId);
  if (!dev) return;

  document.getElementById('modalAplicarInfo').innerHTML =
    `<strong>${escapeHtml(dev.produto_sku || '?')}</strong> · NF ${escapeHtml(dev.nf_numero || '?')} · ${escapeHtml(dev.buyer_nome || '?')}`;

  const tagsAtuais = new Set((dev.tags || []).map(t => t.id));

  const html = tagsCache.map(t => {
    const sel = tagsAtuais.has(t.id) ? 'selected' : '';
    return `<span class="tag-pickable ${sel}" data-id="${t.id}" style="background:${escapeHtml(t.cor)};">${escapeHtml(t.nome)}</span>`;
  }).join('');

  document.getElementById('modalAplicarLista').innerHTML = html;

  // Click pra alternar seleção
  document.querySelectorAll('#modalAplicarLista .tag-pickable').forEach(el => {
    el.addEventListener('click', () => el.classList.toggle('selected'));
  });

  document.getElementById('modalAplicarTags').classList.add('show');
}

async function salvarTagsAplicadas() {
  const selecionadas = [...document.querySelectorAll('#modalAplicarLista .tag-pickable.selected')]
    .map(el => el.dataset.id);

  try {
    const r = await fetch(BASE_API + '/api/admin/devolucao/' + devolucaoSelecionadaId + '/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ tag_ids: selecionadas }),
    });
    const d = await r.json();
    if (!d.ok) {
      alert('Erro: ' + (d.erro || 'desconhecido'));
      await carregar();   // b726 (P2-04): o servidor pode ter aplicado parte (as novas entraram, as antigas ficaram) — mostra o que esta la de fato
      return;
    }
    document.getElementById('modalAplicarTags').classList.remove('show');
    await carregar(); // recarrega lista pra mostrar tags novas
  } catch (e) {
    alert('Erro: ' + e.message);
  }
}

// ============================================================
// EXPORTAR EXCEL
// ============================================================

function exportarExcel() {
  if (!dadosAtual || !dadosAtual.devolucoes || dadosAtual.devolucoes.length === 0) {
    alert('Nada pra exportar com esses filtros');
    return;
  }

  // v3.16.1 - exporta na ordem atual
  const listaOrdenada = ordenarLista(dadosAtual.devolucoes, ordenacaoAtual.col, ordenacaoAtual.dir);

  // (A313) UMA LINHA POR PRODUTO que voltou, com o codigo da devolucao: a planilha punha o total no 1o SKU. A soma da
  // coluna "Valor total" bate com os cards e com o ranking (item sem preco fica em branco, nunca com o preco de outro).
  const linhas = [];
  for (const d of listaOrdenada) {
    const itens = itensDaLinha(d);
    const umSo = itens.length === 1;
    for (const it of itens) {
      const preco = (it.valor_unit === null || it.valor_unit === undefined) ? null : Number(it.valor_unit);
      linhas.push({
        'Devolução': codigoDaDevolucao(d),
        'Data': fmtDataCurta(d.created_at),
        'Hora': fmtHora(d.created_at),   // A316: a hora de Sao Paulo, nao a do aparelho
        'Tipo': d.tipo,
        'SKU': it.sku || '',
        'Produto': it.titulo || '',
        'Qtde': Number(it.qtd) || 0,
        'Valor unit.': preco === null ? (umSo && !Array.isArray(d.itens_relatorio) ? Number(d.produto_valor_unit || 0) : '') : preco,
        'Valor total': preco === null ? (Array.isArray(d.itens_relatorio) ? '' : valorDaDevolucao(d)) : Number((preco * (Number(it.qtd) || 0)).toFixed(2)),
        'Valor aproximado': d.valor_aproximado ? 'sim' : '',
        'NF número': d.nf_numero || '',
        'NF data': fmtDataCurta(d.nf_data_emissao),
        'Comprador': d.buyer_nome || '',
        'Apelido ML': d.buyer_nickname || '',
        'Pedido ML': d.order_id || '',
        'Pack ML': d.pack_id || '',
        'Pedido Bling': d.pedido_bling_numero || '',
        'Funcionário': d.funcionario || '',
        'Tags': (d.tags || []).map(t => t.nome).join(', '),
        'Descrição/Problema': d.problema_descricao || '',
        'Marketplace': d.marketplace || 'nao_identificado',   // A315: sem canal nao e Mercado Livre por presuncao
      });
    }
  }

  const ws = XLSX.utils.json_to_sheet(linhas);

  // Formata colunas com largura
  ws['!cols'] = [
    { wch: 22 }, // Devolução (o codigo: as partes da dividida levam o mesmo)
    { wch: 11 }, // Data
    { wch: 6 },  // Hora
    { wch: 10 }, // Tipo
    { wch: 18 }, // SKU
    { wch: 50 }, // Produto
    { wch: 6 },  // Qtde
    { wch: 12 }, // Valor unit
    { wch: 12 }, // Valor total
    { wch: 10 }, // NF número
    { wch: 11 }, // NF data
    { wch: 25 }, // Comprador
    { wch: 18 }, // Apelido
    { wch: 18 }, // Pedido ML
    { wch: 18 }, // Pack ML
    { wch: 12 }, // Pedido Bling
    { wch: 12 }, // Funcionário
    { wch: 30 }, // Tags
    { wch: 50 }, // Descrição
    { wch: 14 }, // Marketplace
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Devoluções');

  // Aba 2: Ranking SKUs (v3.16.1: com colunas novas)
  if (dadosAtual.rankingSKUs && dadosAtual.rankingSKUs.length > 0) {
    const linhasSku = dadosAtual.rankingSKUs.map((s, i) => ({
      'Posição': i + 1,
      'SKU': s.sku,
      'Produto': s.titulo || '',
      'Unidades total': s.qtde_total,
      'Nº devoluções': s.num_devolucoes,
      'Qtde aprovado': s.qtde_aprovado,
      'Qtde problema': s.qtde_problema,
      'Valor total devolvido': Number(s.valor_total || 0),
    }));
    const wsSku = XLSX.utils.json_to_sheet(linhasSku);
    wsSku['!cols'] = [{ wch: 8 }, { wch: 18 }, { wch: 50 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsSku, 'Ranking SKUs');
  }

  // Aba 3: Ranking Problemas
  if (dadosAtual.rankingProblemas && dadosAtual.rankingProblemas.length > 0) {
    const linhasProb = dadosAtual.rankingProblemas.map((s, i) => ({
      'Posição': i + 1,
      'SKU': s.sku,
      'Produto': s.titulo || '',
      'Unidades com problema': s.qtde_problema,
      'Nº devoluções com problema': s.num_devolucoes_problema,
    }));
    const wsProb = XLSX.utils.json_to_sheet(linhasProb);
    wsProb['!cols'] = [{ wch: 8 }, { wch: 18 }, { wch: 50 }, { wch: 18 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, wsProb, 'Ranking Problemas');
  }

  // Nome do arquivo
  const dataInicio = document.getElementById('dataInicio').value || 'inicio';
  const dataFim = document.getElementById('dataFim').value || 'fim';
  const filename = `devolucoes_${dataInicio}_a_${dataFim}.xlsx`;

  XLSX.writeFile(wb, filename);
}

// ============================================================
// EVENTS
// ============================================================

document.addEventListener('DOMContentLoaded', async () => {
  setarDatasPadrao();
  await carregarTags();

  document.getElementById('btnFiltrar').addEventListener('click', carregar);
  document.getElementById('btnLimpar').addEventListener('click', () => {
    setarDatasPadrao();
    document.getElementById('tipo').value = 'todos';
    document.getElementById('produtoSku').value = '';
    document.getElementById('funcionario').value = '';
    document.getElementById('tagId').value = '';
    carregar();
  });

  document.getElementById('btnExportar').addEventListener('click', exportarExcel);

  // Modal aplicar tags
  document.getElementById('modalAplicarCancelar').addEventListener('click', () => {
    document.getElementById('modalAplicarTags').classList.remove('show');
  });
  document.getElementById('modalAplicarSalvar').addEventListener('click', salvarTagsAplicadas);

  // Modal gerenciar tags
  document.getElementById('btnGerenciarTags').addEventListener('click', () => {
    renderizarListaTags();
    document.getElementById('modalGerenciarTags').classList.add('show');
  });
  document.getElementById('modalGerenciarFechar').addEventListener('click', () => {
    document.getElementById('modalGerenciarTags').classList.remove('show');
  });
  document.getElementById('btnAdicionarTag').addEventListener('click', adicionarTag);
  document.getElementById('novoTagNome').addEventListener('keydown', e => {
    if (e.key === 'Enter') adicionarTag();
  });

  // Carga inicial
  await carregar();
});

// Expor pra HTML inline (botões da tabela)
window.abrirAplicarTags = abrirAplicarTags;
window.excluirTag = excluirTag;
window.ordenarPor = ordenarPor;
