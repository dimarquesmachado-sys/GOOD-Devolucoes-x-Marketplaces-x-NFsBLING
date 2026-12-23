// ============================================================
// lib/rotas-relatorios.js
// ------------------------------------------------------------
// Rotas do dashboard de relatorios. Use:
//   const registrarRotasRelatorios = require('./lib/rotas-relatorios');
//   registrarRotasRelatorios(app, {
//     supabase,            // cliente Supabase DA EMPRESA
//     requerAdmin,         // middleware de admin DA EMPRESA
//     tabelas: { devolucoes, tags, devolucaoTags },   // nomes DA EMPRESA
//     buscarProdutos,      // busca textual da empresa, ou null explicito
//     resolverSku,         // b721: de-para de SKU DA EMPRESA (sku -> {sku}), opcional
//   });
//
// b650 - PECA MULTIEMPRESA. Ate o b649 este modulo era da GOOD: lia
// 'devolucoes', 'tags' e 'devolucao_tags' cravados e buscava produto no
// indice da GOOD. Agora TUDO que e da empresa entra por parametro, pra AMB
// e Girassol ganharem o mesmo relatorio registrando no router delas (que ja
// poe o prefixo /amb e /girassol nas rotas). Sem default silencioso: tabela
// errada aqui e relatorio contando a devolucao de OUTRA empresa.
// ============================================================

const { marcadoExcluido } = require('./defeito-excluido');
const { marketplaceNoRelatorio, filtroMarketplaceRelatorio, ROTULO_SEM_CANAL_RELATORIO } = require('./marketplace-exibido');
const { lerTudoPorCursor } = require('./ler-tudo');   // A314: pelo cursor (data + id), nao por posicao
const { depoisDe } = require('./fila-inteira');
const marcadoresEstornada = require('./marcadores-estornada');   // 22/12 (A317): o card da estornada sem retorno nao e recebimento   // b728 (V-01) - o PostgREST corta em 1000 sem avisar
const { inicioDoDiaSP, diaSeguinte, diaValido } = require('./dia-sao-paulo');   // 13/12 (Norte 09 · 6.2) - o periodo e o do dia de Sao Paulo

/* 19/12 (auditoria do Codex, A303) - O DESFECHO DO CONCLUIDO DE ANTES, SO O QUE TEM PROVA.
   Na fabrica (AMB/Girassol) a fila do card morava so no `status`; concluir trocava o `status` e o registro ficava com tipo
   generico e status 'concluido' — o "problema" concluido deixava de contar como problema. Daqui pra frente a conclusao
   guarda a fila no `tipo` (rotas-admin: /api/admin/concluir). Pro que JA estava concluido, o dono decidiu (19/12): "Só no
   relatório" — o relatorio le a prova que a triagem do problema deixou gravada, sem regravar nada no banco (e sem trazer
   peca antiga de volta pra lista de Defeitos):
     · `defeito_qtd` > 0 ou `localizacao` preenchida — so o modal do PROBLEMA manda ("quantas com defeito" e "onde vai
       guardar"); o do aprovado nao;
     · um item de `itens_devolvidos` com `condicao: 'defeito'` (a triagem dividida).
   Sem prova, nao afirma nada (devolve null e o registro segue como 'concluido', como era): numero errado e pior que ausente. */
function desfechoDoConcluido(d) {
  if (!d || String(d.status || '') !== 'concluido') return null;
  if (Number(d.defeito_qtd) > 0) return 'problema';
  if (String(d.localizacao == null ? '' : d.localizacao).trim()) return 'problema';
  if (Array.isArray(d.itens_devolvidos) && d.itens_devolvidos.some((it) => it && String(it.condicao || '').toLowerCase() === 'defeito')) return 'problema';
  return null;
}

function registrarRotasRelatorios(app, deps) {
  const { supabase, requerAdmin, tabelas, buscarProdutos, resolverSku, tamanhoDaPagina } = deps || {};   // tamanhoDaPagina: so os testes (teto pequeno)   // b721: resolverSku = de-para DA EMPRESA (opcional)
  // b652 (Codex #522) - o vocabulario da tabela e DA EMPRESA. GOOD: coluna de
  // data `created_at` e desfecho em `tipo` ('aprovado'/'problema'). AMB e
  // Girassol: `criado_em` e `tipo` sempre 'devolucao', desfecho em `status`
  // (mesma traducao do triagensDe da AMB). Default = GOOD; as outras declaram.
  // Coluna errada nao vira dado de outra empresa: o banco rejeita a consulta.
  const colunaData = (deps && deps.colunaData) || 'created_at';
  const tipoNoStatus = !!(deps && deps.tipoNoStatus);
  if (!/^[a-z_]+$/.test(colunaData)) {
    throw new Error('[rotas-relatorios] colunaData invalida: ' + colunaData);
  }
  // b650 - fail-fast: sem os nomes da empresa o registro DERRUBA, em vez de
  // cair em silencio na tabela da GOOD (o vazamento que o b379 matou).
  // ⚠️ `supabase` NAO e validado aqui de proposito: o boot de teste e o
  // verifica.js sobem o server SEM env (test/identificar-nf-responde.test.js
  // da require(server.js) pelado) — o registro aceita, como sempre aceitou,
  // e a falta aparece no USO da rota (try/catch -> 500), nunca no boot.
  for (const ch of ['devolucoes', 'tags', 'devolucaoTags']) {
    if (!tabelas || typeof tabelas[ch] !== 'string' || !tabelas[ch].trim()) {
      throw new Error('[rotas-relatorios] tabelas.' + ch + ' e obrigatoria - o nome da tabela DA EMPRESA (sem default: tabela errada = relatorio de outra empresa)');
    }
  }
  if (!deps || !('buscarProdutos' in deps)) {
    throw new Error('[rotas-relatorios] buscarProdutos e obrigatorio - a funcao de busca textual DA EMPRESA, ou null explicito quando ela nao tem');
  }
  const t = tabelas;

  // ============================================================
  // GET /api/admin/relatorios/devolucoes
  // Lista filtrada + agregacoes (rankings)
  // ============================================================
  app.get('/api/admin/relatorios/devolucoes', requerAdmin, async (req, res) => {
    try {
      // Filtros via query params
      const {
        data_inicio,
        data_fim,
        tipo,           // 'aprovado' | 'problema' | 'todos'
        produto_sku,    // SKU exato OU palavra parcial
        funcionario,
        tag_id,         // filtrar por uma tag
        marketplace,    // futuro
      } = req.query;

      // 13/12 (parecer do Codex de 13/12, Norte do Mover-Pedidos 09 · 6.2) - o periodo e o DIA DE SAO PAULO. Antes
      // `data_inicio` ia cru ('2026-12-12' = meia-noite de UTC = 21h do dia 11 em Brasilia) e o fim era a meia-noite
      // de UTC do dia seguinte ao ultimo (21h do ultimo dia): a triagem das 22h do dia 11 entrava no dia 12 e a das
      // 22h do dia 12 ficava de fora. Agora: da meia-noite de Sao Paulo do 1o dia ate a meia-noite de Sao Paulo do
      // dia seguinte ao ultimo. Data que nao e um dia AAAA-MM-DD e recusada (antes ia crua pro banco).
      for (const [nome, v] of [['data_inicio', data_inicio], ['data_fim', data_fim]]) {
        if (v && !diaValido(v)) return res.status(400).json({ ok: false, erro: nome + ' invalida: use AAAA-MM-DD' });
      }
      const desdeSP = data_inicio ? inicioDoDiaSP(data_inicio) : null;
      const ateSP = data_fim ? inicioDoDiaSP(diaSeguinte(data_fim)) : null;

      // Monta query base
      // b728 (V-01, Codex 15/11) - a consulta e MONTADA numa funcao e lida pagina a pagina (lib/ler-tudo.js):
      // sem isso o PostgREST devolvia so as 1000 primeiras linhas com error: null, e o relatorio somava menos.
      const montar = (cursor) => {
      let query = supabase
        .from(t.devolucoes)
        .select(`
          id,
          ${colunaData === 'created_at' ? 'created_at' : 'created_at:' + colunaData},
          shipment_id,
          order_id,
          pack_id,
          buyer_nome,
          buyer_nickname,
          pedido_bling_numero,
          produto_titulo,
          produto_mlb,
          produto_sku,
          produto_qtd,
          produto_valor_unit,
          nf_numero,
          nf_data_emissao,
          nf_link_danfe,
          tipo,
          status,
          estado_atual,
          funcionario,
          marketplace,
          problema_descricao,
          localizacao,
          defeito_qtd,
          itens_devolvidos,
          ${colunasDoGrupo}
          devolucao_tags:${t.devolucaoTags} ( tag_id, tags:${t.tags} ( id, nome, cor ) )
        `)
        .order(colunaData, { ascending: false })
        .order('id', { ascending: false })   // b728: desempate estavel; A314: a pagina seguinte comeca depois da ultima linha lida
        // revisao do Codex no #249: este relatorio e de
        // DEVOLUCAO DE VENDA (rankings por SKU, por marketplace, valor
        // vendido). Defeito de estoque e controle INTERNO sem venda por
        // tras (server.js:5141-5188) - sem este filtro ele inflava o
        // total, entrava no ranking de SKU problematico e, por nao ter
        // marketplace, era contado como venda perdida do Mercado Livre
        // (linha ~191 abaixo, onde marketplace ausente cai em
        // 'mercadolivre').
        //
        // b298 (revisao Codex #252) - `tipo: 'defeito_estoque'` NUNCA passou
        // no check da tabela (o PR #252 trocou o insert pra gravar
        // `tipo: 'problema'`, o unico valor aceito), entao este .neq() ja
        // nao exclui nada. O defeito de estoque manual agora se reconhece
        // pelo `shipment_id` sintetico (`DEF-<timestamp>-<aleatorio>`,
        // server.js:5221) - nenhuma devolucao de venda tem esse prefixo.
        .neq('tipo', 'defeito_estoque')
        //
        // b654 (Codex #522): `.not(like)` sozinho tambem rejeita NULL, e a
        // devolucao da AMB/Girassol por pedido Magalu/rastreio/NF grava
        // shipment_id NULL - so o prefixo DEF- pode sair.
        .or('shipment_id.is.null,shipment_id.not.like.DEF-%');

      // Aplica filtros
      if (desdeSP) {
        query = query.gte(colunaData, desdeSP);
      }
      if (ateSP) {
        // o dia final inteiro: ate (sem incluir) a meia-noite de Sao Paulo do dia seguinte
        query = query.lt(colunaData, ateSP);
      }
      if (tipo && tipo !== 'todos') {
        if (tipoNoStatus && (tipo === 'aprovado' || tipo === 'problema')) {
          // desfecho mora no `status` quando o tipo e 'devolucao' (valor so
          // aprovado/problema no .or: nada do usuario entra cru no filtro)
          // 19/12 (A303): o "problema" concluido ANTES de a conclusao guardar a fila ficou com tipo generico e status
          // 'concluido' — vem junto e o desfecho provado decide abaixo (`desfechoDoConcluido` + o filtro depois de traduzir).
          // Aqui e so o PRE-CORTE do banco: ele cobre tudo que a traducao abaixo pode chamar de `tipo` — o generico e
          // 'devolucao' OU vazio (registro antigo), os mesmos dois que ela trata; quem decide e o filtro depois de traduzir.
          const generico = (st) => `and(tipo.eq.devolucao,status.eq.${st}),and(tipo.is.null,status.eq.${st})`;
          query = query.or(`tipo.eq.${tipo},` + generico(tipo) + (tipo === 'problema' ? ',' + generico('concluido') : ''));
        } else {
          query = query.eq('tipo', tipo);
        }
      }
      // 22/12 (A313): o filtro de produto NAO vai mais ao banco — la so existe o SKU principal da linha, e a devolucao
      // com dois produtos (A e B) nunca era achada por B. Ele e aplicado abaixo, sobre os ITENS que voltaram.
      if (funcionario) {
        query = query.eq('funcionario', funcionario);
      }
      // b649: o filtro de marketplace NAO vai mais ao banco — ele e aplicado
      // abaixo, DEPOIS da correcao do canal. No banco, triagem antiga de
      // pedido Amazon/Magalu/TikTok esta como 'mercadolivre' e o ML tem dois
      // rotulos ('ml' e 'mercadolivre'): filtrar la devolveria o canal errado.

      // A314: a pagina seguinte = data menor, ou a mesma data com id menor (a coluna do BANCO; a linha vem como created_at)
      return depoisDe(query, cursor, colunaData);
      };

      // 13/12 (Norte do Codex · passo 06): `grupo_triagem` liga os dois registros da devolucao DIVIDIDA na triagem (as boas
      // e as com defeito, lib/triagem-dividida.js) — o relatorio a conta UMA vez. Sem a coluna (o SQL
      // sql/2026-12-13-grupo-triagem.sql ainda nao rodou) o relatorio nao cai: le sem ela, e cada registro conta como antes.
      let colunasDoGrupo = 'grupo_triagem,';
      let devolucoes;
      try {
        try {
          devolucoes = await lerTudoPorCursor(montar, { tamanho: tamanhoDaPagina || 1000, campoData: 'created_at' });
        } catch (error) {
          if (!require('./triagem-dividida').colunaDoGrupoFalta(error)) throw error;
          colunasDoGrupo = '';
          devolucoes = await lerTudoPorCursor(montar, { tamanho: tamanhoDaPagina || 1000, campoData: 'created_at' });
        }
      } catch (error) {
        console.error('[relatorios] erro Supabase:', error);
        return res.status(500).json({ ok: false, erro: error.message });
      }

      let listaFinal = devolucoes || [];
      // mesma regra do triagensDe da AMB: tipo 'devolucao' => desfecho = status (a GOOD ja grava o desfecho no `tipo`)
      const tipoTraduzido = (d) => (!tipoNoStatus ? d.tipo
        : (d.tipo && d.tipo !== 'devolucao' ? d.tipo : (desfechoDoConcluido(d) || d.status || 'aprovado')));
      if (tipoNoStatus) {
        listaFinal = listaFinal.map(d => ({
          ...d,
          tipo: tipoTraduzido(d),
        }));
        // o filtro de desfecho vale sobre o tipo JA traduzido (a consulta de "problema" traz os concluidos genericos junto)
        if (tipo === 'aprovado' || tipo === 'problema') listaFinal = listaFinal.filter(d => d.tipo === tipo);
      }

      // b312 (revisao Codex #269, P1) - registro excluido do ciclo de
      // defeitos (lib/defeitos-ciclo.js, /excluir) continuava contando
      // aqui: nenhum dos tres formatos de exclusao (tipo, status ou so a
      // marca no `estado_atual` - ver lib/defeito-excluido.js) era
      // filtrado, entao uma devolucao apagada por erro/duplicidade seguia
      // inflando totalProblema, o percentual de problema, as unidades
      // afetadas e o ranking de SKU problematico.
      listaFinal = listaFinal.filter(d => !marcadoExcluido(d));

      // b649 (31/10): o canal como a LISTA ja mostra desde o b648 — triagem
      // antiga com o padrao 'mercadolivre' e pedido de outro canal (Amazon
      // 702-..., Magalu 15..., TikTok 58...) conta no canal certo, e os dois
      // rotulos do ML ('ml' e 'mercadolivre') viram um so. Sem mexer no
      // banco. Vale para o "por marketplace" e para a planilha exportada.
      listaFinal = listaFinal.map(marketplaceNoRelatorio);
      const alvoMarketplace = filtroMarketplaceRelatorio(marketplace);
      if (alvoMarketplace) {
        listaFinal = listaFinal.filter(d => (d.marketplace || ROTULO_SEM_CANAL_RELATORIO) === alvoMarketplace);   // A315: sem canal nao e ML por presuncao
      }

      // Filtro de tag (post-query, porque relacao e N:N)
      if (tag_id) {
        listaFinal = listaFinal.filter(d =>
          (d.devolucao_tags || []).some(dt => dt.tag_id === tag_id)
        );
      }

      // Normaliza tags pra ficar mais facil no frontend
      listaFinal = listaFinal.map(d => ({
        ...d,
        tags: (d.devolucao_tags || []).map(dt => dt.tags).filter(Boolean),
        devolucao_tags: undefined,
      }));

      // b721 (P1-08, auditoria do Codex 15/11) - O VALOR E POR ITEM QUE VOLTOU. Ate o b720 era produto_qtd (soma de TUDO
      // que voltou) × produto_valor_unit (preco de UM produto, o 1o order_item), tudo no SKU principal: A 1×R$10 + B
      // 1×R$100 virava R$20 com A=2. A triagem grava `itens_devolvidos` desde a v4.77 (docs/ITENS-DEVOLVIDOS.md) e, a
      // partir do b721, com `valor_unit` do item da NF. Regras:
      //   - com itens_devolvidos validos: cada item conta sua qtd no seu SKU; valor = valor_unit × qtd; item SEM preco
      //     entra na quantidade e NAO no valor (nunca o preco de outro produto) e e contado em valorItensDesconhecidos;
      //   - um item so, sem preco no item, usa o preco da linha MAS como APROXIMADO (Codex #591): a triagem antiga
      //     gravava o preco do 1o order_item mesmo quando so o 2o produto voltou — nao da pra provar que descreve o item;
      //   - triagem antiga (sem a lista): o calculo legado, contado em valorAproximadoDevolucoes — nao da pra saber o
      //     que voltou, e o relatorio diz isso em vez de fingir precisao;
      //   - o SKU de cada item passa pelo de-para da empresa (Codex #591): a linha ja e gravada com o SKU atual, mas
      //     a lista guarda o SKU da venda — sem isso o produto renomeado racharia em dois no ranking.
      // Cada devolucao sai com `valor_devolvido` (soma do que tem preco) e `valor_aproximado`, pra tabela e Excel do
      // front usarem O MESMO numero dos cards (Codex #591), e `itens_sem_preco`.
      const SEM_SKU = '(sem SKU)';
      const skuAtualCache = new Map();
      async function resolverUmSku(bruto) {
        const chave = bruto.toUpperCase();
        if (skuAtualCache.has(chave)) return;
        let atual = bruto;
        try {
          const r = await resolverSku(bruto);
          const s = (r && typeof r === 'object') ? r.sku : r;
          if (typeof s === 'string' && s.trim()) atual = s.trim();
        } catch (e) { /* de-para fora do ar: fica o SKU da venda, nunca derruba o relatorio */ }
        skuAtualCache.set(chave, atual);
      }
      // Codex #592 (P2): os SKUs distintos do periodo sao resolvidos ANTES da agregacao, em lotes de 10 em paralelo —
      // um a um, em serie, um relatorio com centenas de SKUs fora do cache do de-para levaria dezenas de segundos.
      async function resolverSkusEmLote(lista) {
        if (typeof resolverSku !== 'function') return;
        const distintos = new Set();
        for (const d of lista) {
          const linha = String(d.produto_sku || '').trim(); if (linha) distintos.add(linha);
          for (const x of (Array.isArray(d.itens_devolvidos) ? d.itens_devolvidos : [])) {
            const sx = x && typeof x === 'object' ? String(x.sku || '').trim() : ''; if (sx) distintos.add(sx);
          }
        }
        const fila = [...distintos];
        for (let i = 0; i < fila.length; i += 10) await Promise.all(fila.slice(i, i + 10).map(resolverUmSku));
      }
      async function skuAtual(sku) {
        const bruto = String(sku || '').trim();
        if (!bruto) return SEM_SKU;
        if (typeof resolverSku !== 'function') return bruto;
        await resolverUmSku(bruto);   // ja resolvido no lote: so le o cache
        return skuAtualCache.get(bruto.toUpperCase());
      }
      function precoOuNulo(v) {
        if (v === undefined || v === null || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      }
      async function itensDaDevolucao(d) {
        const bruto = Array.isArray(d.itens_devolvidos) ? d.itens_devolvidos : [];
        const validos = bruto.filter((x) => x && typeof x === 'object' && Number.isFinite(Number(x.qtd)) && Number(x.qtd) > 0);
        const precoLinha = precoOuNulo(d.produto_valor_unit);
        if (validos.length) {
          let aproximado = false;
          const itens = [];
          for (const x of validos) {
            let valorUnit = precoOuNulo(x.valor_unit);
            if (valorUnit === null && validos.length === 1 && precoLinha !== null) { valorUnit = precoLinha; aproximado = true; }
            itens.push({ sku: await skuAtual(x.sku), sku_venda: String(x.sku || '').trim(), titulo: x.titulo || null, qtd: Number(x.qtd), valor_unit: valorUnit });
          }
          return { aproximado, itens };
        }
        return { aproximado: true, itens: [{ sku: await skuAtual(d.produto_sku), sku_venda: String(d.produto_sku || '').trim(), titulo: d.produto_titulo || null, qtd: Number(d.produto_qtd || 1), valor_unit: precoLinha }] };
      }


      // 22/12/2026 (auditoria do Codex A313: "Filtro por produto perde o segundo SKU e a planilha atribui o total ao
      // primeiro"): o ranking le os ITENS que voltaram e resolve o SKU renomeado; o filtro olhava so o SKU principal da
      // linha — a devolucao com A e B aparecia no ranking de B e sumia ao filtrar B. Agora o filtro e o MESMO olhar do
      // ranking: casa o que foi digitado (ou o SKU atual dele, se foi renomeado) com o SKU de cada item — o da venda ou
      // o atual — e fica SO com os itens que casam. Filtrar B conta as unidades e o valor de B, nao da devolucao inteira.
      // Cada registro sai com `itens_relatorio` (o que a tabela e a planilha mostram, produto a produto).
      await resolverSkusEmLote(listaFinal);
      const itensDoRegistro = new Map();
      {
        const termo = String(produto_sku || '').trim().toUpperCase();
        const termoAtual = termo ? String(await skuAtual(String(produto_sku).trim())).toUpperCase() : '';
        const casa = (it) => [it.sku, it.sku_venda].some((k) => { const u = String(k || '').toUpperCase(); return !!u && (u.includes(termo) || (termoAtual && u.includes(termoAtual))); });
        const fica = [];
        for (const d of listaFinal) {
          const r = await itensDaDevolucao(d);
          const itens = termo ? r.itens.filter(casa) : r.itens;
          if (termo && !itens.length) continue;
          itensDoRegistro.set(d, { aproximado: r.aproximado, itens });
          fica.push(d);
        }
        listaFinal = fica;
      }

      // 22/12/2026 (auditoria do Codex A317: "Estorno sem retorno aumenta a contagem de pecas aprovadas"): o card das
      // ESTORNADAS SEM RETORNO nasce "aprovado" so pra viabilizar o rascunho da nota (lib/marcadores-estornada.js) —
      // ninguem bipou, a mercadoria pode nem ter voltado. O relatorio e de RECEBIMENTO: contava esse card como devolucao
      // aprovada, somava as pecas e o valor. Agora ele sai das devolucoes/pecas/valor/rankings e vai pra um indicador
      // proprio (com os mesmos filtros). A fila fiscal (o painel) nao muda: o card continua la.
      const estornos = listaFinal.filter(d => marcadoresEstornada.ler(d.problema_descricao).veio_do_card === true);
      const estornosSemRetorno = { registros: estornos.length, unidades: 0, valor: 0 };
      for (const d of estornos) {
        for (const it of itensDoRegistro.get(d).itens) {
          estornosSemRetorno.unidades += it.qtd;
          if (it.valor_unit !== null) estornosSemRetorno.valor += it.valor_unit * it.qtd;
        }
      }
      estornosSemRetorno.valor = Number(estornosSemRetorno.valor.toFixed(2));
      if (estornos.length) listaFinal = listaFinal.filter(d => !estornos.includes(d));

      // ============================================================
      // AGREGACOES PRA OS CARDS E RANKINGS
      // ============================================================
      // 13/12 (passo 06): UMA devolucao = um registro, ou os dois registros do mesmo `grupo_triagem` (a triagem dividida:
      // as boas num "aprovado", as com defeito num "problema"). A dividida conta como devolucao COM problema (teve peca
      // com defeito); o "aprovado" e a devolucao toda boa. As pecas de cada parte seguem no seu tipo (qtde_aprovado,
      // qtde_problema), e o ranking de problema so ve as pecas com defeito.
      const chaveDaDevolucao = (d) => (d.grupo_triagem ? 'g:' + d.grupo_triagem : 'id:' + d.id);
      // 22/12/2026 (auditoria do Codex A312: "O relatorio reclassifica uma devolucao com defeito ao filtrar por
      // aprovadas"): o filtro (desfecho, produto, funcionario, canal, etiqueta, periodo) escolhe os REGISTROS — as pecas
      // que aparecem. A classificacao da DEVOLUCAO e do grupo inteiro: filtrando "aprovadas", a irma com defeito saia da
      // lista antes da conta e a devolucao dividida virava "toda aprovada". Agora as irmas que o filtro tirou sao lidas
      // so pra classificar (nao entram na lista, nas pecas nem no valor). Sem conseguir ler, erro: nao chuto a classe.
      const gruposNaLista = [...new Set(listaFinal.map(d => d.grupo_triagem).filter(Boolean))];
      const gruposComProblema = new Set();
      if (colunasDoGrupo && gruposNaLista.length) {
        try {
          for (let i = 0; i < gruposNaLista.length; i += 100) {
            const lote = gruposNaLista.slice(i, i + 100);
            const irmas = await lerTudoPorCursor((cursor) => {
              const q = supabase.from(t.devolucoes)
                .select('id, tipo, status, estado_atual, defeito_qtd, localizacao, itens_devolvidos, grupo_triagem')
                .in('grupo_triagem', lote).order('id', { ascending: true });
              return cursor ? q.gt('id', cursor.id) : q;   // A314: pelo id da ultima lida, nao por posicao
            }, { tamanho: tamanhoDaPagina || 1000, campoData: null });
            for (const x of irmas) {
              if (marcadoExcluido(x)) continue;
              if (tipoTraduzido(x) === 'problema') gruposComProblema.add('g:' + x.grupo_triagem);
            }
          }
        } catch (error) {
          console.error('[relatorios] erro lendo as partes das devolucoes divididas:', error);
          return res.status(500).json({ ok: false, erro: 'nao consegui ler as partes das devolucoes divididas (' + error.message + ') — tente de novo' });
        }
      }
      const comProblema = new Set(listaFinal.filter(d => d.tipo === 'problema' || gruposComProblema.has(chaveDaDevolucao(d))).map(chaveDaDevolucao));
      const total = new Set(listaFinal.map(chaveDaDevolucao)).size;
      const totalAprovado = new Set(listaFinal.filter(d => d.tipo === 'aprovado' && !comProblema.has(chaveDaDevolucao(d))).map(chaveDaDevolucao)).size;
      const totalProblema = comProblema.size;

      // Valor total (preco de venda) devolvido — por item
      let valorTotal = 0;
      let valorAproximadoDevolucoes = 0;   // triagens antigas (sem a lista do que voltou, ou com preco so da linha)
      let valorItensDesconhecidos = 0;     // itens sem preco: contam na quantidade, nao no valor

      // Ranking SKUs por qtde (top 10)
      // v3.16.1 - tambem conta numero de devolucoes DISTINTAS (cada bipagem = 1 devolucao)
      // pra distinguir caso isolado (1 cliente devolveu muito) de problema sistemico (varios clientes)
      const skuMap = new Map();
      // Codex #591: NF com duas linhas do mesmo SKU = 1 devolucao desse SKU, nao 2 — e (13/12) os dois registros da
      // triagem dividida sao a MESMA devolucao: a chave e a da devolucao, nao a do registro
      const skusContados = new Set();
      for (const d of listaFinal) {
        const { aproximado, itens } = itensDoRegistro.get(d);
        if (aproximado) valorAproximadoDevolucoes += 1;
        let valorDaDevolucao = 0;
        let semPrecoNaDevolucao = 0;
        const devolucao = chaveDaDevolucao(d);
        for (const it of itens) {
          const sku = it.sku;
          const atual = skuMap.get(sku) || {
            sku,
            titulo: it.titulo,
            qtde_total: 0,
            qtde_aprovado: 0,
            qtde_problema: 0,
            valor_total: 0,
            valor_desconhecido: false,   // b721: algum item deste SKU veio sem preco
            num_devolucoes: 0,           // v3.16.1: cada bipagem (id da devolucoes) = 1 devolucao
            num_devolucoes_aprovado: 0,
            num_devolucoes_problema: 0,
          };
          const q = it.qtd;
          if (it.valor_unit === null) { valorItensDesconhecidos += 1; semPrecoNaDevolucao += 1; atual.valor_desconhecido = true; }
          else { const v = it.valor_unit * q; valorTotal += v; valorDaDevolucao += v; atual.valor_total += v; }
          atual.qtde_total += q;
          if (d.tipo === 'aprovado') atual.qtde_aprovado += q;
          if (d.tipo === 'problema') atual.qtde_problema += q;
          if (!skusContados.has(devolucao + '|' + sku)) {
            skusContados.add(devolucao + '|' + sku);
            atual.num_devolucoes += 1;   // a mesma bipagem conta 1 em cada SKU que voltou nela
          }
          if (!skusContados.has(devolucao + '|' + sku + '|' + d.tipo)) {
            skusContados.add(devolucao + '|' + sku + '|' + d.tipo);
            if (d.tipo === 'aprovado') atual.num_devolucoes_aprovado += 1;
            if (d.tipo === 'problema') atual.num_devolucoes_problema += 1;
          }
          skuMap.set(sku, atual);
        }
        d.valor_devolvido = Number(valorDaDevolucao.toFixed(2));
        d.valor_aproximado = aproximado;
        d.itens_sem_preco = semPrecoNaDevolucao;
        // (A313) a composicao que a tabela e a planilha mostram: produto a produto, com o SKU atual
        d.itens_relatorio = itens.map((it) => ({ sku: it.sku, titulo: it.titulo, qtd: it.qtd, valor_unit: it.valor_unit }));
      }

      // v3.16.1: calcula qtde_media e status (sistemico/misto/isolado) pra cada SKU
      function classificarStatus(numDevolucoes) {
        if (numDevolucoes >= 6) return 'sistemico';   // 🔴 problema do produto
        if (numDevolucoes >= 3) return 'misto';        // 🟡 atencao
        return 'isolado';                              // 🟢 caso pontual
      }
      for (const item of skuMap.values()) {
        item.qtde_media = item.num_devolucoes > 0
          ? Number((item.qtde_total / item.num_devolucoes).toFixed(2))
          : 0;
        item.status = classificarStatus(item.num_devolucoes);
        // Status especifico pra ranking de problemas
        item.status_problema = classificarStatus(item.num_devolucoes_problema);
      }

      const rankingSKUs = [...skuMap.values()]
        .sort((a, b) => b.qtde_total - a.qtde_total)
        .slice(0, 10);

      const rankingProblemas = [...skuMap.values()]
        .filter(s => s.qtde_problema > 0)
        .sort((a, b) => b.qtde_problema - a.qtde_problema)
        .slice(0, 10);

      // Por funcionario
      const funcionariosMap = new Map();   // 13/12: nome -> devolucoes (a dividida conta uma vez)
      for (const d of listaFinal) {
        const f = d.funcionario || '(nao identificado)';
        funcionariosMap.set(f, (funcionariosMap.get(f) || new Set()).add(chaveDaDevolucao(d)));
      }
      const porFuncionario = [...funcionariosMap.entries()]
        .map(([nome, devs]) => ({ nome, total: devs.size }))
        .sort((a, b) => b.total - a.total);

      // Por marketplace
      const marketplacesMap = new Map();   // 13/12: canal -> devolucoes (a dividida conta uma vez)
      for (const d of listaFinal) {
        const m = d.marketplace || ROTULO_SEM_CANAL_RELATORIO;   // A315: quem continua sem evidencia tem categoria propria
        marketplacesMap.set(m, (marketplacesMap.get(m) || new Set()).add(chaveDaDevolucao(d)));
      }
      const porMarketplace = [...marketplacesMap.entries()]
        .map(([nome, devs]) => ({ nome, total: devs.size }))
        .sort((a, b) => b.total - a.total);

      res.json({
        ok: true,
        cards: {
          total,
          estornosSemRetorno,   // (A317) reembolso sem a peca voltar: indicador proprio, fora das devolucoes recebidas
          registros: listaFinal.length,   // (A312) a dividida e UMA devolucao em mais de um registro: a tabela diz os dois numeros
          totalAprovado,
          totalProblema,
          valorTotal: Number(valorTotal.toFixed(2)),
          valorAproximadoDevolucoes,   // b721: triagens antigas sem itens_devolvidos (valor calculado do jeito antigo)
          valorItensDesconhecidos,     // b721: itens que voltaram sem preco (contam na quantidade, nao no valor)
          percentualProblema: total > 0 ? Math.round((totalProblema / total) * 100) : 0,
          // v3.16.1 - cards extras
          totalSKUsUnicos: skuMap.size,                                                  // quantos SKUs diferentes
          totalUnidades: [...skuMap.values()].reduce((s, x) => s + x.qtde_total, 0),    // soma de todas qtdes
        },
        rankingSKUs,
        rankingProblemas,
        porFuncionario,
        porMarketplace,
        devolucoes: listaFinal,
      });
    } catch (e) {
      console.error('[/api/admin/relatorios/devolucoes] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  // ============================================================
  // GET /api/admin/produtos/buscar?q=globo
  // Proxy pra busca textual de produtos (autocomplete)
  // ============================================================
  app.get('/api/admin/produtos/buscar', requerAdmin, async (req, res) => {
    try {
      const termo = String(req.query.q || '').trim();
      if (termo.length < 2) {
        return res.json({ ok: true, resultados: [] });
      }
      if (!buscarProdutos) {
        // b650 - empresa sem indice de busca textual declara null: a rota
        // EXPLICA em vez de fingir resultado vazio (padrao semPeca da casa).
        return res.status(501).json({ ok: false, erro: 'busca de produtos indisponivel nesta empresa' });
      }
      const limite = Math.min(parseInt(req.query.limite, 10) || 20, 50);
      const resultados = await buscarProdutos(termo, limite);
      res.json({ ok: true, resultados });
    } catch (e) {
      console.error('[/api/admin/produtos/buscar] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  // ============================================================
  // TAGS - CRUD
  // ============================================================
  app.get('/api/admin/tags', requerAdmin, async (req, res) => {
    try {
      const { data, error } = await supabase
        .from(t.tags)
        .select('id, nome, cor, created_at')
        .order('nome', { ascending: true });

      if (error) {
        return res.status(500).json({ ok: false, erro: error.message });
      }
      res.json({ ok: true, tags: data || [] });
    } catch (e) {
      console.error('[/api/admin/tags GET] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  app.post('/api/admin/tags', requerAdmin, async (req, res) => {
    try {
      const { nome, cor } = req.body || {};
      if (!nome || typeof nome !== 'string') {
        return res.status(400).json({ ok: false, erro: 'Nome obrigatorio' });
      }
      const nomeLimpo = nome.trim();
      if (nomeLimpo.length < 2 || nomeLimpo.length > 50) {
        return res.status(400).json({ ok: false, erro: 'Nome deve ter 2-50 caracteres' });
      }

      const corHex = (typeof cor === 'string' && /^#[0-9a-f]{6}$/i.test(cor))
        ? cor
        : '#6c757d';

      const { data, error } = await supabase
        .from(t.tags)
        .insert([{ nome: nomeLimpo, cor: corHex }])
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ ok: false, erro: 'Ja existe tag com esse nome' });
        }
        return res.status(500).json({ ok: false, erro: error.message });
      }

      res.json({ ok: true, tag: data });
    } catch (e) {
      console.error('[/api/admin/tags POST] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  app.put('/api/admin/tags/:id', requerAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { nome, cor } = req.body || {};
      const update = {};
      if (nome) update.nome = String(nome).trim();
      if (cor && /^#[0-9a-f]{6}$/i.test(cor)) update.cor = cor;

      if (Object.keys(update).length === 0) {
        return res.status(400).json({ ok: false, erro: 'Nada pra atualizar' });
      }

      const { data, error } = await supabase
        .from(t.tags)
        .update(update)
        .eq('id', id)
        .select()
        .single();

      if (error) return res.status(500).json({ ok: false, erro: error.message });
      res.json({ ok: true, tag: data });
    } catch (e) {
      console.error('[/api/admin/tags PUT] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  app.delete('/api/admin/tags/:id', requerAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      // Cascade vai apagar de devolucao_tags automaticamente
      const { error } = await supabase
        .from(t.tags)
        .delete()
        .eq('id', id);

      if (error) return res.status(500).json({ ok: false, erro: error.message });
      res.json({ ok: true });
    } catch (e) {
      console.error('[/api/admin/tags DELETE] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  // ============================================================
  // Aplicar/remover tags numa devolucao
  // ============================================================
  // b727 (Codex #594) - dois admins na MESMA devolucao: os dois leem o mesmo retrato e cada um apaga o que o outro
  // queria manter ([A,B] + pedidos [A] e [B] = zero tags, os dois com ok). Sem transacao/RPC, serializa por devolucao
  // dentro do processo (fila de promises): o segundo so le DEPOIS que o primeiro terminou de escrever.
  const filaTags = new Map();
  const naFilaDaDevolucao = (chave, fn) => {
    const anterior = filaTags.get(chave) || Promise.resolve();
    const minha = anterior.then(fn, fn);
    const rabo = minha.catch(() => {});
    filaTags.set(chave, rabo);
    rabo.then(() => { if (filaTags.get(chave) === rabo) filaTags.delete(chave); });
    return minha;
  };

  app.post('/api/admin/devolucao/:id/tags', requerAdmin, (req, res) => naFilaDaDevolucao(String(req.params.id), async () => {
    try {
      const { id } = req.params;
      const { tag_ids } = req.body || {};
      if (!Array.isArray(tag_ids)) {
        return res.status(400).json({ ok: false, erro: 'tag_ids deve ser array' });
      }
      // b726 (P2-04, auditoria do Codex 15/11) - SEM "APAGA TUDO E REINSERE". Ate o b725 o DELETE rodava sem olhar
      // o erro (falhou = respondia ok com as tags antigas no lugar) e, se o INSERT seguinte falhasse, a devolucao
      // ficava SEM NENHUMA tag. Nao ha RPC/transacao aqui; o que da pra garantir sem DDL e a ORDEM que nunca perde:
      //   1. le o que esta aplicado hoje (erro = 500, nada muda);
      //   2. INSERE so o que falta (erro = 500; as antigas continuam la);
      //   3. so entao APAGA so o que saiu (erro = 500 dizendo que as novas entraram e as antigas ficaram).
      // Em nenhum passo a devolucao fica com menos tags do que o admin pediu. Resposta leva as tags aplicadas.
      const querAplicar = [...new Set(tag_ids.filter((x) => x !== null && x !== undefined && x !== '').map((x) => String(x)))];
      if (querAplicar.some((x) => x.length > 64)) return res.status(400).json({ ok: false, erro: 'tag_id invalido' });

      const atual = await supabase.from(t.devolucaoTags).select('tag_id').eq('devolucao_id', id);
      if (atual.error) return res.status(500).json({ ok: false, erro: 'nao li as tags atuais: ' + atual.error.message });
      const temHoje = [...new Set((atual.data || []).map((x) => String(x.tag_id)))];
      const entram = querAplicar.filter((x) => !temHoje.includes(x));
      const saem = temHoje.filter((x) => !querAplicar.includes(x));

      if (entram.length) {
        let ins = await supabase.from(t.devolucaoTags).insert(entram.map((tag_id) => ({ devolucao_id: id, tag_id })));
        // 23505 = alguma ja estava la (outro admin aplicou no meio). Codex #594: o Postgres desfaz o LOTE INTEIRO,
        // nao so a linha repetida — entao insere uma a uma, ignorando so a repetida; qualquer outro erro e 500.
        if (ins.error && ins.error.code === '23505') {
          ins = { error: null };
          for (const tag_id of entram) {
            const um = await supabase.from(t.devolucaoTags).insert([{ devolucao_id: id, tag_id }]);
            if (um.error && um.error.code !== '23505') { ins = um; break; }
          }
        }
        if (ins.error) {
          return res.status(500).json({ ok: false, erro: 'nao apliquei as tags novas: ' + ins.error.message + ' — as antigas continuam', tag_ids: temHoje });
        }
      }
      if (saem.length) {
        const del = await supabase.from(t.devolucaoTags).delete().eq('devolucao_id', id).in('tag_id', saem);
        if (del.error) {
          return res.status(500).json({ ok: false, erro: 'as tags novas entraram, mas nao consegui remover as antigas: ' + del.error.message, tag_ids: [...new Set([...temHoje, ...entram])] });
        }
      }

      res.json({ ok: true, tag_ids: querAplicar });
    } catch (e) {
      console.error('[/api/admin/devolucao/:id/tags] erro:', e);
      res.status(500).json({ ok: false, erro: e.message });
    }
  }));
}

module.exports = registrarRotasRelatorios;
module.exports.desfechoDoConcluido = desfechoDoConcluido;
