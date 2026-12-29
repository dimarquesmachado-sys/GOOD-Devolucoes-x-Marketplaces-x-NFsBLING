// ════════════════════════════════════════════════════════════════════════
//  Ciclo de defeitos compartilhado — modelo e dependencias por empresa
//  ------------------------------------------------------------------
//  O CICLO DA PECA COM DEFEITO, do jeito que o Diego descreveu:
//
//   1. chega quebrada  -> ja existe: vira linha em devolucoes com
//      tipo='defeito_estoque' (ou status='problema'), com SKU, localizacao,
//      laudo e AS 6 FOTOS da triagem (coluna problema_fotos, na MESMA linha)
//   2. ao longo do tempo -> COMENTARIOS ("tirei a cupula", "sem lampada")
//   3. canibalizacao     -> PECAS RETIRADAS (ja existia a tabela; aqui a
//      gente passa a exigir DE ONDE saiu cada peca)
//   4. o estoquista PEDE (montei uma boa / quero descartar)
//   5. o admin AUTORIZA e lanca no estoque, ou autoriza o descarte
//   6. o estoquista VE o resultado na tela dele e executa
//
//  Regra dura combinada: no pedido 'recuperado' e OBRIGATORIO informar os
//  doadores (de qual defeito saiu qual peca). E as duas sucatas CONTINUAM
//  existindo - nenhuma some quando vira uma boa.
// ════════════════════════════════════════════════════════════════════════

'use strict';

const { marcadoExcluido, MARCA_EXCLUIDO } = require('./defeito-excluido');
const { saidasPorFicha, reparticao } = require('./defeitos-unidades');   // 22/12 (A290): a conta por UNIDADE da ficha
const { lerTudo } = require('./ler-tudo');   // b728 (V-01) - o PostgREST corta em 1000 sem avisar
const { diaBR } = require('./dia-sao-paulo');   // 29/12 (R19) - a data gravada na ficha e a de Sao Paulo, nao a do relogio do servidor
const { anotarRetirada } = require('./retirada-do-doador');   // A291 - a retirada do doador, uma vez, com o resultado conferido

module.exports = function registrarCicloDefeitos(app, deps) {
  const { supabase, requerLogin, chamarBling, adminOk, DEPOSITO_GERAL,
          modelo, resolverSku, rotulo, tamanhoDaPagina } = deps;   // tamanhoDaPagina: so os testes (teto pequeno)
  // Sem modelo implicito: esquecer a ficha nao pode selecionar o banco ou
  // o deposito de outra empresa. O cliente pode nascer depois do registro
  // de rotas; o getter continua sendo o da instancia que montou este ciclo.
  if (!modelo || !modelo.tabelas) throw new Error('defeitos-ciclo: falta modelo da empresa');
  for (const campo of ['devolucoes', 'pecasRetiradas']) {
    if (!/^[a-z][a-z0-9_]*$/.test(String(modelo.tabelas[campo] || ''))) {
      throw new Error('defeitos-ciclo: falta tabela ' + campo + ' da empresa');
    }
  }
  if (!['created_at', 'criado_em'].includes(modelo.colunaData)
      || !modelo.ativos || !['marca', 'tipo'].includes(modelo.exclusao)
      || !modelo.tipoRestauradoPadrao) {
    throw new Error('defeitos-ciclo: modelo de dados incompleto');
  }
  if (typeof requerLogin !== 'function') throw new Error('defeitos-ciclo: falta requerLogin da empresa');
  const T_DEV = modelo.tabelas.devolucoes;
  const T_PEC = modelo.tabelas.pecasRetiradas;
  // Mesmo sufixo que o provisionador SQL, nunca chaveDados/alias da loja.
  if (!/^devolucoes(?:_|$)/.test(T_DEV)) throw new Error('defeitos-ciclo: tabela devolucoes sem sufixo reconhecido');
  const sufixo = T_DEV.slice('devolucoes'.length);
  const T_COM = 'defeito_comentarios' + sufixo;
  const T_PED = 'defeito_pedidos' + sufixo;
  const COLUNA_DATA = modelo.colunaData;
  const cli = () => typeof supabase === 'function' ? supabase() : supabase;
  const tag = rotulo || 'DEFEITOS';
  const corpo = (req) => (req.body && req.body.dados) || req.body || {};

  function erroSemBanco(res) {
    return res.status(503).json({ ok: false, erro: 'Supabase nao configurado' });
  }

  // b715 (P2-02, auditoria do Codex 15/11) - QUANTIDADE E UM INTEIRO DE 1 A 1000 (unidades). Ate o b714 zero, negativo
  // e NaN viravam 1 em silencio e Infinity passava direto pro Bling. Ausente (undefined/null/'') = 1, como sempre foi;
  // informado e invalido = 400 ANTES de qualquer escrita. 1000 e teto de seguranca: nenhum lote de recuperacao de
  // defeito chega perto; acima disso e erro de digitacao, nao estoque.
  const QUANTIDADE_MAXIMA = 1000;
  function lerQuantidade(v) {
    if (v === undefined || v === null || v === '') return { ok: true, valor: 1 };
    // Codex #586 (P2): so numero ou texto. Objeto/lista/booleano no JSON (`{"toString": null}`) fazia String(v) estourar
    // FORA do try da rota — rejeicao sem resposta. Tipo errado e 400 como qualquer outra quantidade invalida.
    if (typeof v !== 'number' && typeof v !== 'string') {
      return { ok: false, erro: 'quantidade invalida (tipo ' + (Array.isArray(v) ? 'lista' : typeof v) + '): informe um numero inteiro de 1 a ' + QUANTIDADE_MAXIMA + ' unidades' };
    }
    const n = typeof v === 'number' ? v : Number(v.trim().replace(',', '.'));
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > QUANTIDADE_MAXIMA) {
      return { ok: false, erro: 'quantidade invalida (' + String(v).slice(0, 20) + '): informe um numero inteiro de 1 a ' + QUANTIDADE_MAXIMA + ' unidades' };
    }
    return { ok: true, valor: n };
  }

  /**
   * b133 - ENTRADA DE ESTOQUE NO BLING, no deposito GERAL.
   * A peca foi consertada: volta a ser vendavel, entao vai pro Geral e
   * fica a venda de novo. Antes o botao so registrava a liberacao e o
   * Diego lancava a mao.
   *
   * O endpoint /estoques quer o ID do produto (nao o codigo), entao
   * primeiro resolvo o SKU -> id. Se qualquer passo falhar, a LIBERACAO
   * NAO E DESFEITA: a peca ja saiu do galpao, e travar isso por um erro
   * de API deixaria o estoquista parado. O erro volta escrito pra ele
   * lancar a mao e saber que precisa.
   */
  async function entradaNoEstoque({ sku, quantidade, observacao }) {
    if (typeof chamarBling !== 'function') return { ok: false, naoAplicou: true, erro: 'Bling nao disponivel' };
    // b715 (P2-02) - a quantidade que vai pro Bling e conferida AQUI tambem (pedido antigo gravado antes da validacao,
    // ou caminho que nao passou pela rota): fora de 1..1000 inteiro, nao movimenta
    const qtdOk = lerQuantidade(quantidade);
    if (!qtdOk.ok) return { ok: false, naoAplicou: true, erro: qtdOk.erro };
    quantidade = qtdOk.valor;
    // O Geral vem da ficha da instancia. Configuracao ausente nunca pode
    // movimentar estoque no deposito padrao de outra empresa.
    const deposito = DEPOSITO_GERAL;
    if (!(Number(deposito) > 0) || !Number.isFinite(Number(deposito))) {
      return { ok: false, naoAplicou: true, erro: 'deposito Geral nao configurado nesta empresa' };
    }
    try {
      // ═══════════════════════════════════════════════════════════════
      // v4.60 (= b160 da AMB) - RESOLUCAO BLINDADA + URL COMPLETA.
      // (1) o chamarBling da GOOD e axios SEM baseURL: caminho relativo
      //     ("/produtos?...") NUNCA funcionou aqui - virou URL cheia;
      // (2) sem o fallback lista[0] cego: casamento EXATO por codigo,
      //     senao de-para por EAN (?gtin=), senao erro claro.
      // ═══════════════════════════════════════════════════════════════
      // 16/12/2026 (auditoria do Codex A288: "Falha na busca de SKU numerico desvia a recuperacao para outro produto"): ERRO
      // de busca nao e "nao achei". Antes a falha virava lista vazia e a recuperacao seguia pro EAN — e caia noutro produto.
      // Agora a busca que falhou (ou veio cheia demais pra ter certeza) INTERROMPE sem mover saldo: a pendencia fica, relanca depois.
      const LIM_BUSCA = 100;
      const INCERTA = 'INCERTA';
      const buscaExata = async (cod) => {
        const r = await chamarBling('https://api.bling.com.br/Api/v3/produtos?codigo=' + encodeURIComponent(cod) + '&limite=' + LIM_BUSCA);
        if (!r || !r.ok || !r.data || !Array.isArray(r.data.data)) return INCERTA;
        const l = r.data.data;
        const achou = l.find(x => String(x.codigo || '').toUpperCase() === String(cod).toUpperCase()) || null;
        if (!achou && l.length >= LIM_BUSCA) return INCERTA;   // (lista cheia: o exato pode estar na proxima pagina)
        return achou;
      };
      const inconclusiva = (oque) => ({ ok: false, naoAplicou: true, inconclusivo: true,
        erro: 'nao deu pra confirmar o produto ' + sku + ' no Bling (' + oque + ') — nada foi lancado; tente de novo' });
      // b714 (P1-05, auditoria do Codex 15/11) - A ORDEM E: codigo EXATO → de-para (SKU renomeado, tabela sku_depara da
      // empresa) → EAN, e o EAN SO serve quando aponta pra UM produto. CLAUDE.md §5: EAN nao identifica produto neste
      // catalogo (componentes e kits compartilham); ate o b713 o fallback pegava `lG.find(x => x.codigo)` — o PRIMEIRO —
      // e a entrada ia pro id errado. Ambiguidade INTERROMPE e diz os candidatos; nunca escolhe.
      let prod = await buscaExata(sku);
      if (prod === INCERTA) return inconclusiva('a busca pelo codigo falhou');
      let skuDepara = null;
      if (!prod && typeof resolverSku === 'function') {
        try {
          const dp = await resolverSku(sku);
          if (dp && dp.trocado && dp.sku && String(dp.sku) !== String(sku)) { skuDepara = String(dp.sku); prod = await buscaExata(skuDepara); }
        } catch (e) { /* de-para e ajuda; sem ele segue pro EAN */ }
        if (prod === INCERTA) return inconclusiva('a busca pelo SKU do de-para falhou');
      }
      if (!prod && /^\d{12,14}$/.test(String(sku))) {
        const rG = await chamarBling('https://api.bling.com.br/Api/v3/produtos?gtin=' + encodeURIComponent(sku) + '&limite=' + LIM_BUSCA);
        if (!rG || !rG.ok || !rG.data || !Array.isArray(rG.data.data)) return inconclusiva('a busca pelo EAN falhou');
        if (rG.data.data.length >= LIM_BUSCA) return inconclusiva('a busca pelo EAN veio cheia demais');
        const lG = rG.data.data.filter(x => x && x.id && x.codigo);
        const ids = [...new Set(lG.map(x => String(x.id)))];
        if (ids.length > 1) {
          return { ok: false, naoAplicou: true, ambiguo: true,
            candidatos: lG.map(x => ({ id: x.id, codigo: x.codigo, nome: x.nome || null })),
            erro: 'EAN ' + sku + ' aponta pra ' + ids.length + ' produtos no Bling (' + lG.map(x => x.codigo).join(', ') + ') — nao escolho sozinho; informe o SKU certo' };
        }
        if (ids.length === 1) {
          // (A288) o EAN so vale com o CADASTRO do candidato dizendo esse EAN (o filtro do Bling nao basta); detalhe
          // indisponivel = inconclusivo
          const rD = await chamarBling('https://api.bling.com.br/Api/v3/produtos/' + encodeURIComponent(lG[0].id));
          const det = rD && rD.ok && rD.data && rD.data.data;
          if (!det) return inconclusiva('o cadastro do produto achado pelo EAN nao respondeu');
          const gtins = [det.gtin, det.gtinEmbalagem, det.ean].filter(Boolean).map(g => String(g).replace(/\D/g, '').replace(/^0+/, ''));
          if (gtins.indexOf(String(sku).replace(/^0+/, '')) === -1) {
            return { ok: false, naoAplicou: true, erro: 'o produto que o Bling achou pelo EAN ' + sku + ' (' + lG[0].codigo + ') tem outro EAN no cadastro — nao lanco; informe o SKU certo' };
          }
          prod = det.id ? det : lG[0];
        }
      }
      if (!prod || !prod.id) return { ok: false, naoAplicou: true, erro: 'produto ' + sku + (skuDepara ? ' (de-para: ' + skuDepara + ')' : '') + ' nao encontrado no Bling (nem por codigo, nem por de-para, nem por EAN unico)' };

      // ═══════════════════════════════════════════════════════════════
      // v4.58 - ENTRADA COM O CUSTO. Lancar sem custo faz a peca entrar
      // valendo zero e distorce a margem depois. O custo vem do proprio
      // cadastro do produto - o Bling guarda ele em lugares diferentes
      // conforme como o produto foi cadastrado, entao leio todos.
      // ═══════════════════════════════════════════════════════════════
      let custo = null;
      try {
        const rDet = await chamarBling(`https://api.bling.com.br/Api/v3/produtos/${prod.id}`);
        const det = (rDet.ok && rDet.data && rDet.data.data) || null;
        // v4.60 (= b163 da AMB) - mais cantos onde o Bling guarda o custo
        const candidatos = det ? [
          det.precoCusto,
          det.estoque && det.estoque.precoCusto,
          det.custo,
          det.precos && det.precos.custo,
          det.precos && det.precos.precoCusto,
          det.custos && det.custos.custo,
          det.custos && det.custos.precoCusto,
          det.fornecedor && det.fornecedor.precoCusto,
          det.fornecedores && det.fornecedores[0] && det.fornecedores[0].precoCusto,
          det.precoCompra,
        ] : [];
        for (const c of candidatos) {
          const n = Number(c);
          if (Number.isFinite(n) && n > 0) { custo = n; break; }
        }
      } catch (e) { /* sem custo o lancamento ainda vale */ }

      const corpoEstoque = {
        produto: { id: prod.id },
        deposito: { id: Number(deposito) },
        operacao: 'E',                       // E = entrada
        quantidade: Number(quantidade) || 1,
        observacoes: String(observacao || 'Peca recuperada do estoque de defeitos').slice(0, 200),
      };
      // v4.60 (= b163 da AMB) - o custo vai em TODOS os nomes plausiveis
      // (o Bling ignora os que nao conhece): precoUnitario e o do
      // lancamento avulso; preco de compra E de custo ficam preenchidos.
      if (custo != null) {
        corpoEstoque.precoUnitario = custo;
        corpoEstoque.custo = custo;
        corpoEstoque.preco = custo;
      }

      // ═══════════════════════════════════════════════════════════════
      // v4.60 (= b161+b162 da AMB) - TRES consertos de uma vez:
      // (1) URL COMPLETA (o relativo '/estoques' nunca funcionou aqui);
      // (2) o corpo vai em DATA - o chamarBling e axios e IGNORA 'body'
      //     (na AMB isso fazia o POST sair vazio: HTTP 400 "Nenhum dado
      //     foi inserido no body da requisicao");
      // (3) re-tentativa propria quando o Bling recusa por LIMITE (429):
      //     3 tentativas com esperas de 3s e 6s.
      // ═══════════════════════════════════════════════════════════════
      let r = null;
      for (let tent = 1; tent <= 3; tent++) {
        r = await chamarBling('https://api.bling.com.br/Api/v3/estoques', {
          method: 'POST',
          data: corpoEstoque,
        });
        if (r.ok) break;
        // 16/12/2026 (auditoria do Codex A287: "Uma falha incerta repete a entrada de estoque como se fosse limite de cota"):
        // repete SO na recusa comprovada por cota (HTTP 429: o Bling nao aplicou). Antes qualquer texto com "requisi" (ex.: 503
        // "Falha na requisicao") repetia — e o 2o sucesso escondia a duvida do 1o: duas entradas. Incerto = um envio so.
        const ehLimite = Number(r.status) === 429;
        if (!ehLimite || tent === 3) break;
        console.log('[' + tag + '] estoque 429 - tentativa ' + tent + ', aguardando ' + (tent * 3) + 's');
        await new Promise(s => setTimeout(s, tent * 3000));
      }
      if (!r.ok) {
        // b713 (P1-03) - o Bling NAO aplicou (4xx, menos 408) ou e INCERTO (timeout, 5xx, sem status: a entrada pode
        // ter sido lancada e a resposta se perdeu). Quem chama decide o que fazer com a reserva por este campo.
        const stB = Number(r.status) || 0;
        const naoAplicou = stB >= 400 && stB < 500 && stB !== 408;
        // v4.60 (= b160 da AMB) - o MOTIVO REAL do Bling vai no erro (na
        // falha o chamarBling devolve o corpo em r.error)
        let motivo = '';
        try {
          const d = r.error || r.data || {};
          motivo = (d.error && (d.error.description || d.error.message))
            || (d.error && d.error.fields && d.error.fields[0] && (d.error.fields[0].msg || d.error.fields[0].message))
            || (typeof d === 'string' ? d : JSON.stringify(d));
        } catch (e) { motivo = ''; }
        motivo = String(motivo || '').slice(0, 300);
        return {
          ok: false,
          naoAplicou,
          erro: (naoAplicou ? 'Bling recusou o lancamento (HTTP ' + r.status + ')' : 'o Bling nao confirmou o lancamento (' + (stB ? 'HTTP ' + stB : 'sem resposta') + ') — ele PODE ter lancado')
            + (motivo ? ': ' + motivo : ''),
          detalhe: r.error || r.data || null,
        };
      }
      return {
        ok: true,
        produto_id: prod.id,
        deposito,
        custo: custo,
        quantidade: Number(quantidade) || 1,
        // b134 - URLs confirmadas pelo Diego:
        //   produto (edicao) : produtos.php#edit/{id}
        //   estoque do produto: estoque.php?buscaid={id}   <- e o que interessa
        link: 'https://www.bling.com.br/estoque.php?buscaid=' + prod.id,
        link_produto: 'https://www.bling.com.br/produtos.php#edit/' + prod.id,
      };
    } catch (e) {
      // excecao no meio: nao sei se o POST saiu — INCERTO (naoAplicou: false)
      return { ok: false, naoAplicou: false, erro: String(e.message || e) };
    }
  }

  // b713 (P1-03, auditoria do Codex 15/11) - O MARCADOR DURAVEL DA ENTRADA DE ESTOQUE (defeito_pedidos*.estoque_operacao),
  // mesmo desenho do FULL (sql/2026-10-02-estoque-lancado.sql): 'LANCANDO <marca>' = reserva/incerto, 'LANCADO <marca>' =
  // confirmado, null = livre. Sem a coluna as rotas se RECUSAM a mexer no estoque (503 com o SQL) — sem rastro duravel nao
  // ha como impedir que repeticao, duplo clique ou resposta perdida dobrem o estoque.
  const SQL_ESTOQUE_OPERACAO = 'alter table public.' + T_PED + ' add column if not exists estoque_operacao text;';
  const faltaColunaOperacao = (err) => /estoque_operacao/.test(String((err && err.message) || err || '')) && /column|schema cache|does not exist/i.test(String((err && err.message) || err || ''));
  const novaMarca = () => 'LANCANDO ' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // 16/12/2026 (auditoria do Codex A289: "Duas solicitacoes para a mesma recuperacao podem gerar duas entradas") —
  // sql/2026-12-16-defeito-pedidos-solicitacao.sql:
  //   · `solicitacao`: a identidade que a tela manda em cada envio do formulario; o reenvio (duplo clique, rede) traz a mesma
  //     e recebe o MESMO pedido (indice unico) — antes nascia um pedido novo a cada envio;
  //   · o SALDO da ficha: as unidades da peca (defeito_qtd, senao produto_qtd, senao 1 — o mesmo da tela) limitam a soma
  //     dos pedidos (na criacao) e a soma das AUTORIZACOES (na decisao). A decisao roda numa janela exclusiva por peca: a
  //     marca 'LANCANDO …'/'DECIDINDO …' em estoque_operacao tem indice unico parcial por defeito_id, entao duas
  //     autorizacoes da mesma peca (recuperacao + recuperacao, ou + descarte) nao passam juntas.
  const SQL_SOLICITACAO = 'rode no Supabase o sql/2026-12-16-defeito-pedidos-solicitacao.sql (coluna solicitacao e os indices unicos de ' + T_PED + ')';
  const faltaColunaSolicitacao = (err) => /solicitacao/.test(String((err && err.message) || err || '')) && /column|schema cache|does not exist/i.test(String((err && err.message) || err || ''));
  const violouUnico = (err) => String((err && err.code) || '') === '23505' || /duplicate key|unique/i.test(String((err && err.message) || ''));
  const lerSolicitacao = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null);
  const marcaDecisao = () => 'DECIDINDO ' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  // (PR #673 acerto, Codex) a idade de uma marca LANCANDO/DECIDINDO (ms; null = nao da pra dizer). Uma marca num pedido AINDA
  // PENDENTE e so a janela da decisao (o Bling so e chamado depois da transicao pra autorizado): passada a janela de 2 min,
  // quem a deixou ja respondeu (ou caiu) — a proxima decisao pode retoma-la com seguranca (troca condicionada a marca velha).
  const JANELA_MARCA_MS = 2 * 60 * 1000;
  const idadeDaMarca = (m) => {
    const x = /^(?:LANCANDO|DECIDINDO) ([0-9a-z]+)$/.exec(String(m || ''));
    if (!x || x[1].length <= 4) return null;
    const t = parseInt(x[1].slice(0, -4), 36);
    return Number.isFinite(t) && t > 0 ? Date.now() - t : null;
  };
  const STATUS_OCUPA = ['pendente', 'autorizado', 'concluido'];
  // → { total, usado } — as unidades da peca e quantas os pedidos dela ja ocupam (`status`: quais contam; `exceto`: o proprio)
  async function saldoDaFicha(dbc, defeitoId, status, exceto) {
    const f = await dbc.from(T_DEV).select('id, defeito_qtd, produto_qtd').eq('id', defeitoId).limit(1);
    if (f.error) throw new Error(f.error.message);
    const ficha = (f.data || [])[0];
    if (!ficha) return null;
    const total = Number(ficha.defeito_qtd) > 0 ? Number(ficha.defeito_qtd) : (Number(ficha.produto_qtd) > 0 ? Number(ficha.produto_qtd) : 1);
    const p = await dbc.from(T_PED).select('id, quantidade, estoque_qtd, status').eq('defeito_id', defeitoId).in('status', status);
    if (p.error) throw new Error(p.error.message);
    // (PR #673, Codex) a quantidade EFETIVA: a corrigida (estoque_qtd — o relancamento e as autorizacoes antigas so gravavam
    // ali) vale sobre a do pedido
    const efetiva = (x) => (Number(x.estoque_qtd) > 0 ? Number(x.estoque_qtd) : (Number(x.quantidade) || 1));
    const usado = (p.data || []).filter(x => String(x.id) !== String(exceto)).reduce((s, x) => s + efetiva(x), 0);
    return { total, usado };
  }

  /**
   * Fecha a reserva depois da chamada ao Bling. Devolve o que gravar no pedido e o texto do rastro.
   *   confirmou  → estoque_produto_id + 'LANCADO <marca>' + concluido
   *   nao aplicou → marcador volta a null (pode tentar de novo)
   *   incerto    → marcador FICA (o relancamento recusa ate alguem conferir no Bling)
   */
  async function fecharReservaDeEstoque(dbc, idPedido, marca, est, extras) {
    if (est.ok && est.produto_id) {
      const r = await dbc.from(T_PED).update(Object.assign({}, extras || {}, {
        estoque_produto_id: est.produto_id, status: 'concluido', estoque_operacao: 'LANCADO ' + marca.slice('LANCANDO '.length),
      })).eq('id', idPedido).eq('estoque_operacao', marca).select('id');
      // o Bling JA lancou: se este update falhar, a reserva LANCANDO fica no pedido e barra o relancamento (incerto)
      return { gravou: !r.error && Array.isArray(r.data) && r.data.length > 0, erro: r.error ? String(r.error.message || r.error) : null };
    }
    if (est.naoAplicou === true) {
      const r = await dbc.from(T_PED).update({ estoque_operacao: null }).eq('id', idPedido).eq('estoque_operacao', marca);
      return { gravou: !r.error, liberou: !r.error, erro: r.error ? String(r.error.message || r.error) : null };
    }
    return { gravou: true, incerto: true };   // deixa a marca: ninguem relanca ate conferir
  }

  /**
   * b120 - COMO A PECA ESTA AGORA, em uma frase.
   * A descricao do defeito conta como ela CHEGOU; esta frase conta como
   * ela ESTA - que e o que interessa a quem abre a ficha meses depois pra
   * decidir se aproveita. Monta sozinha (entrada + o que saiu + o que
   * entrou) e o usuario pode sobrescrever com as palavras dele.
   */
  function montarEstado(item, saiu, entrou) {
    const partes = [];
    if (item.problema_descricao) partes.push(String(item.problema_descricao).trim());
    const nomes = (lista) => Array.from(new Set(
      (lista || []).map(p => String(p.peca || '').trim()).filter(Boolean)));
    const fora = nomes(saiu);
    const dentro = nomes(entrou);
    if (fora.length) partes.push('sem ' + fora.join(', ') + ' (retirada' + (fora.length > 1 ? 's' : '') + ')');
    if (dentro.length) partes.push('recebeu ' + dentro.join(', ') + ' de outra peca');
    return partes.join(' \u00b7 ') || null;
  }

  /** Normaliza a lista de fotos: a coluna as vezes vem string JSON. */
  function fotosDe(reg) {
    const f = reg && reg.problema_fotos;
    if (!f) return [];
    if (Array.isArray(f)) return f.filter(Boolean);
    if (typeof f === 'string') {
      try { const j = JSON.parse(f); return Array.isArray(j) ? j.filter(Boolean) : [f]; }
      catch (e) { return [f]; }
    }
    return [];
  }

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/defeitos/lista?q=
  // A rota /api/defeitos que ja existia devolve os defeitos AGRUPADOS por
  // local+SKU (campo `grupos`) e SEM id — serve pra "o que tem na
  // prateleira X", mas nao pra abrir a ficha de uma peca. Esta aqui
  // devolve as LINHAS, com id.
  // Busca por SKU, localizacao, produto ou NF; e se o termo for um EAN
  // (12 a 14 digitos), resolve o EAN no Bling pra achar o SKU e busca
  // por ele — que e como o Diego procura na pratica.
  // ─────────────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────
  // v4.62 (= b166 da AMB) - POST /api/defeitos/:id/excluir
  // (so ADMIN, motivo OBRIGATORIO). Soft delete: o tipo vira
  // 'defeito_excluido', a linha some das listas, o historico fica.
  // Nada e deletado do banco. Com pedido PENDENTE, recusa.
  // ─────────────────────────────────────────────────────────────────────
  // v4.63 - POST /api/defeitos/:id/restaurar  (so ADMIN)
  // Desfaz a exclusao: volta o tipo pro que era (tipo_anterior; fallback
  // por status pros excluidos antes desta build), limpa o estado_atual
  // (o calculo automatico reassume) e registra no historico.
  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/:id/restaurar', requerLogin, async (req, res) => {
    const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
    if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin pode restaurar' });
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    try {
      const rI = await dbc.from(T_DEV).select('id, tipo, tipo_anterior, status, estado_atual').eq('id', req.params.id).limit(1).then(r => r).catch(() => ({ data: null, error: { message: 'erro' } }));
      let item = (rI.data || [])[0] || null;
      if (!item && rI.error) {
        const r2 = await dbc.from(T_DEV).select('id, tipo, status, estado_atual').eq('id', req.params.id).limit(1);
        item = (r2.data || [])[0] || null;
      }
      if (!item) return res.status(404).json({ ok: false, erro: 'registro nao encontrado' });
      // b305 (revisao Codex #264) - a exclusao pode ter ficado marcada so
      // pelo `status` em vez do `tipo` (ver /excluir logo abaixo): quando a
      // tabela recusa gravar `tipo: 'defeito_excluido'` (lista fechada), o
      // /excluir grava `status: 'cancelled'` mantendo `tipo: 'problema'`.
      // O /restaurar precisa reconhecer os dois formatos — antes so olhava
      // o `tipo`, e uma exclusao-por-status nunca seria restaurada (o botao
      // dizia "nao esta excluido" pro proprio registro que a caixa
      // Excluidos mostra).
      const excluidoPorTipo = item.tipo === 'defeito_excluido';
      const excluidoPorStatus = item.tipo === 'problema' && String(item.status) === 'cancelled';
      // b311 (revisao Codex #269, P1) - TERCEIRO formato (b310): quando nem
      // `tipo` nem `status` aceitam gravar, o /excluir marca SO o
      // `estado_atual` — tipo e status ficam intocados, exatamente como
      // estavam antes da exclusao. Sem reconhecer isto aqui, o botao
      // Restaurar respondia 400 "nao esta excluido" pro proprio registro
      // que a aba Excluidos mostra.
      const excluidoPorMarca = !excluidoPorTipo && !excluidoPorStatus
        && MARCA_EXCLUIDO.test(String(item.estado_atual || ''));
      if (!excluidoPorTipo && !excluidoPorStatus && !excluidoPorMarca) {
        return res.status(400).json({ ok: false, erro: 'este registro nao esta excluido' });
      }

      let rU;
      if (excluidoPorStatus) {
        // o tipo nunca chegou a mudar (a gravacao foi recusada pelo check)
        // - restaurar e so devolver o status e limpar o aviso de exclusao.
        rU = await dbc.from(T_DEV).update({ status: 'concluido', estado_atual: null }).eq('id', req.params.id);
      } else if (excluidoPorMarca) {
        // idem: nem tipo nem status mudaram de verdade (ver comentario
        // acima) - mexer neles aqui e que INVENTARIA uma mudanca que nunca
        // aconteceu (ex.: um defeito_estoque marcado so pela estado_atual
        // viraria 'problema' de graca, pela logica de adivinhacao do bloco
        // de baixo, feita pra um cenario onde o tipo REALMENTE tinha virado
        // 'defeito_excluido'). Aqui basta apagar a marca.
        rU = await dbc.from(T_DEV).update({ estado_atual: null }).eq('id', req.params.id);
      } else {
        // Sem a coluna tipo_anterior, o fallback tinha que adivinhar se a
        // linha era devolucao de venda ou defeito de estoque manual (pelo
        // shipment_id sintetico `DEF-...`) pra saber se devolvia 'problema'
        // ou 'defeito_estoque'.
        //
        // b298 (revisao Codex #252) - a adivinhacao morreu: o PR #252 provou
        // que a tabela NUNCA aceitou `tipo: 'defeito_estoque'` (violates
        // check constraint "devolucoes_tipo_check") e trocou a GRAVACAO do
        // defeito manual pra `tipo: 'problema'`. 'problema' e hoje o UNICO
        // tipo que a tabela aceita de volta tambem — devolver
        // 'defeito_estoque' aqui levaria o mesmo 500 do banco, e o item
        // ficaria excluido pra sempre porque o /restaurar nunca teria
        // sucesso. A distincao devolucao-de-venda vs. defeito-de-estoque
        // continua existindo, so que agora fora do `tipo`: quem le a linha
        // (ex.: server.js, ehDefeitoDeEstoqueManual) olha o shipment_id
        // sintetico direto, que o soft delete/restore nunca apaga.
        const tipoVolta = item.tipo_anterior !== undefined && item.tipo_anterior !== null
          ? item.tipo_anterior
          : (String(item.status || '') === 'problema' ? null : modelo.tipoRestauradoPadrao);
        const camposR = { tipo: tipoVolta, estado_atual: null };
        rU = await dbc.from(T_DEV).update({ ...camposR, tipo_anterior: null }).eq('id', req.params.id);
        if (rU.error) rU = await dbc.from(T_DEV).update(camposR).eq('id', req.params.id);
      }
      if (rU.error) throw new Error(rU.error.message);
      try {
        await dbc.from(T_COM).insert([{
          defeito_id: req.params.id,
          texto: '↩️ Registro RESTAURADO (a exclusao foi desfeita)',
          quem: req.usuario,
        }]);
      } catch (e) {}
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/:id/excluir', requerLogin, async (req, res) => {
    const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
    if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin pode excluir um registro' });
    const b = corpo(req);
    const motivo = String(b.motivo || '').trim();
    if (motivo.length < 5) {
      return res.status(400).json({ ok: false, erro: 'o motivo da exclusao e obrigatorio (minimo 5 letras)' });
    }
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    try {
      const rI = await dbc.from(T_DEV).select('id, tipo, status, estado_atual, produto_sku').eq('id', req.params.id).limit(1);
      const item = (rI.data || [])[0] || null;
      if (!item) return res.status(404).json({ ok: false, erro: 'registro nao encontrado' });
      // b312 (revisao Codex #269, P2) - esta trava so olhava `tipo`. Um
      // registro excluido pelo fallback do estado_atual (b310) preserva o
      // tipo original, entao um RETRY (resposta perdida, duplo clique) nao
      // batia aqui, executava a exclusao de novo e sobrescrevia o motivo/
      // quem-excluiu original, alem de duplicar a entrada no historico.
      if (marcadoExcluido(item)) return res.json({ ok: true, ja_excluido: true });
      const rP = await dbc.from(T_PED).select('id').eq('defeito_id', req.params.id).eq('status', 'pendente').limit(1);
      if ((rP.data || []).length) {
        return res.status(400).json({ ok: false, erro: 'ha um pedido PENDENTE desta peca - decida ele antes de excluir' });
      }
      const quando = diaBR(Date.now());
      // v4.63 - guarda o tipo ANTERIOR pro botao RESTAURAR poder voltar
      // exatamente ao que era. Tolerante: se a coluna tipo_anterior ainda
      // nao existir no Supabase, grava sem ela (o restaurar usa fallback).
      const camposExc = {
        tipo: 'defeito_excluido',
        tipo_anterior: item.tipo || null,
        estado_atual: '🗑️ REGISTRO EXCLUIDO por ' + req.usuario + ' em ' + quando + ' — motivo: ' + motivo.slice(0, 300),
      };
      // A tabela raiz nao aceita tipo de exclusao: grave a marca direto,
      // sem experimentar valores de check. As tabelas com tipo preservam
      // tipo_anterior para restaurar exatamente o registro original.
      if (modelo.exclusao === 'marca') {
        delete camposExc.tipo;
        delete camposExc.tipo_anterior;
      }
      let rU = await dbc.from(T_DEV).update(camposExc).eq('id', req.params.id);
      if (rU.error && modelo.exclusao === 'tipo') {
        delete camposExc.tipo_anterior;
        rU = await dbc.from(T_DEV).update(camposExc).eq('id', req.params.id);
      }
      // b305 (revisao Codex #264) - ⚠️ o TIPO pode nao passar no check da
      // tabela. CASO REAL (13/09): o dono clicou "Excluir este registro" e
      // levou "new row violates check constraint devolucoes_tipo_check" —
      // `defeito_excluido` nao esta na lista fechada de `tipo`, igual
      // `defeito_estoque` ja tinha pegado antes (b298). O codigo LE esse
      // valor em varios lugares, mas a tabela nunca aceitou GRAVAR.
      //
      // Fallback: marca so pelo `status` ('cancelled'). A aba Excluidos, a
      // situacaoDe() (mais abaixo) e o /restaurar (acima) tambem reconhecem
      // esse formato, entao o soft delete continua reversivel.
      //
      // 📌 O certo e a tabela aceitar os tipos do ciclo — migracao em
      // producao, anotada. Isto e o que da pra fazer sem derrubar o dono.
      if (rU.error && /check constraint/.test(String(rU.error.message || ''))) {
        rU = await dbc.from(T_DEV).update({
          // ⚠️ b310 - SO O `estado_atual`, QUE E TEXTO LIVRE.
          //
          // [stated 13/09] tres erros seguidos de check, e todos meus:
          //   defeito_excluido (tipo)  -> tipo_check recusou
          //   cancelled (status)       -> status_check recusou
          //   pendente (status)        -> status_check recusou
          //
          // ⚠️ EU ESTAVA ADIVINHANDO valores de lista fechada, um por vez, e
          // cada tentativa custou uma rodada do dono. Parei.
          //
          // O `estado_atual` NAO tem check — e texto. Escrevo a marca la, e a
          // LISTA passa a filtrar por ela. Sem depender de nenhum valor que eu
          // nao consiga verificar daqui.
          estado_atual: camposExc.estado_atual,
        }).eq('id', req.params.id);
        if (!rU.error) {
          console.log('[' + tag + '] excluido via marca (o tipo nao passa no check)');
        }
      }
      if (rU.error) throw new Error(rU.error.message);
      try {
        await dbc.from(T_COM).insert([{
          defeito_id: req.params.id,
          texto: 'Registro EXCLUIDO do estoque de defeitos — motivo: ' + motivo.slice(0, 300),
          quem: req.usuario,
        }]);
      } catch (e) {}
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  app.get('/api/defeitos/lista', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    let q = String(req.query.q || '').trim();
    if (q && typeof resolverSku === 'function') {
      try {
        const dp = await resolverSku(q);
        if (dp && dp.trocado && dp.sku) q = String(dp.sku);
      } catch (e) { /* mantem o termo digitado se o de-para falhar */ }
    }

    // seg4.2 (apontamento do Codex) - o LIMITE tem que vir DEPOIS do filtro
    // de aba, nao antes. Como estava, o .limit(300) cortava o conjunto
    // COMBINADO (ativos + recuperados + descartados + excluidos) e so
    // entao o estado era aplicado em JS: com historico grande, defeito
    // ativo antigo sumia da aba "Com Defeito" e as abas terminais vinham
    // furadas. Agora a condicao da aba entra na propria consulta.
    // Traduz a ABA em condicao de banco. O caso "recuperado/descartado
    // por PEDIDO" (historico antigo, quando o tipo da linha ainda nao era
    // marcado) nao da pra expressar em SQL sem join — por isso esses ids
    // entram por id.in. Se forem muitos, a lista e omitida e a consulta
    // volta a ser ampla: melhor trazer demais e filtrar em JS do que
    // montar uma URL gigante e quebrar a busca inteira.
    const ATIVOS = modelo.ativos;
    const TERMINAIS = 'tipo.eq.recuperado,tipo.eq.descartado';
    // b305 (revisao Codex #264) - a exclusao tambem pode estar marcada so
    // pelo status (ver /excluir), quando `tipo: 'defeito_excluido'` nao
    // passa no check da tabela. A consulta precisa achar os dois formatos,
    // senao a exclusao-por-status some da aba assim que a tela navega pra
    // ela.
    // b311 (revisao Codex #269, P1) - falta o TERCEIRO formato: quando nem
    // `tipo` nem `status` aceitam gravar (ver b310, fallback em /excluir), a
    // unica marca e o `estado_atual`. Sem entrar aqui NO OR, essas linhas
    // ficam de fora de `cond` e a aba Excluidos nunca as acha - mesmo que o
    // filtro de baixo (linha ~530) tente empurra-las pra ca, ele e um AND
    // com este `cond`, e um `problema/concluido` comum nao bate em nenhuma
    // das duas condicoes acima.
    const EXCLUIDOS = "tipo.eq.defeito_excluido,and(tipo.eq.problema,status.eq.cancelled),estado_atual.ilike.%REGISTRO EXCLUIDO%";
    const TUDO = ATIVOS + ',' + TERMINAIS + ',' + EXCLUIDOS;
    const MAX_IDS_NA_URL = 150;

    // seg4.3 (Codex): na aba "Com Defeito" nao basta pedir os ATIVOS — as
    // pecas ja recuperadas/descartadas POR PEDIDO (historico antigo, cujo
    // tipo da linha nunca foi marcado) continuam casando com ATIVOS. Elas
    // entravam no resultado, ocupavam vaga dentro do .limit(300) e so eram
    // removidas no pos-filtro em JS — empurrando defeito ativo ANTIGO pra
    // fora do limite, que e exatamente o sumico que este PR quer evitar.
    // Agora esses ids saem na propria consulta.
    // 22/12/2026 (A290) - `porPedido[id]` deixou de ser UMA situacao e virou a reparticao das unidades da ficha
    // ({ defeito, recuperado, descartado } — lib/defeitos-unidades.js). Sai da aba Com Defeito so a ficha SEM unidade com
    // defeito; e a ficha entra na aba Recuperados/Descartados se tem ao menos UMA unidade la.
    const idsSemDefeito = (porPedido) => Object.keys(porPedido || {}).filter((id) => !(porPedido[id].defeito > 0));
    const idsCom = (porPedido, situacao) => Object.keys(porPedido || {}).filter((id) => porPedido[id][situacao] > 0);
    function idsForaDoEstado(estado, porPedido) {
      if (estado !== 'defeito') return [];
      const ids = idsSemDefeito(porPedido);
      return ids.length && ids.length <= MAX_IDS_NA_URL ? ids : [];
    }

    // seg4.4 (Codex) - quando os ids terminais passam do limiar da URL, a
    // exclusao nao entra na consulta e eles voltam a ocupar vaga dentro do
    // limite, empurrando defeito ativo antigo pra fora — o mesmo sumico,
    // so que a partir de 150 pecas resolvidas em vez de 300.
    //
    // Nesse caso o limite CRESCE pelo tanto que sera descartado depois, pra
    // que sobrem 300 linhas uteis. Teto de 1000 pra nao pedir a tabela
    // inteira.
    function limiteDaConsulta(estado, porPedido, paraContagem = false) {
      const base = 300;
      if (estado !== 'defeito' && !paraContagem) return base;
      const ids = idsSemDefeito(porPedido).length;
      if (!ids || ids <= MAX_IDS_NA_URL) return base;   // a exclusao entra na consulta
      return Math.min(base + ids, 1000);
    }

    function condicoesDoEstado(estado, porPedido) {
      const idsDe = (situacao) => idsCom(porPedido, situacao);

      if (estado === 'excluido') return EXCLUIDOS;

      if (estado === 'recuperado' || estado === 'descartado') {
        const ids = idsDe(estado);
        const base = 'tipo.eq.' + estado;
        if (!ids.length) return base;
        if (ids.length > MAX_IDS_NA_URL) return TUDO;   // volta ao amplo
        return base + ',id.in.(' + ids.join(',') + ')';
      }

      if (estado === 'defeito') return ATIVOS;   // os terminais saem por idsFora()

      return TUDO;   // 'todos'
    }

    // b725 (P2-03, auditoria do Codex 15/11) - a consulta da aba e montada UMA vez aqui, pra tela e pros lotes.
    // 22/12/2026 (A290) - `tambem`: ids que entram na aba terminal PELO PEDIDO mesmo com o outro tipo terminal na linha
    // (a ficha de 3 com 1 recuperada e 2 descartadas tem unidade nas duas abas; a linha so guarda um tipo).
    function montarConsulta(cond, estado, fora, tambem) {
      let sel = dbc.from(T_DEV)
        // seg3 - A COLUNA DE DATA DA GOOD CHAMA created_at, NAO criado_em.
        // Este modulo foi portado da AMB, onde a tabela devolucoes_amb usa
        // criado_em. Aqui a tabela e a `devolucoes` ANTIGA da GOOD, que usa
        // created_at (server.js:2094, 2142, 2352 ja usam assim). Resultado:
        // a busca do Estoque de Defeitos morria com
        // "column devolucoes.criado_em does not exist" e a tela dizia
        // apenas "nada encontrado" — parecia produto inexistente.
        // A saida da API segue chamando o campo de `criado_em`, que e o que
        // o painel le (public/js/*.js): muda a ORIGEM, nao o contrato.
        // b311 (revisao Codex #269, P1) - `estado_atual` entra no SELECT: sem
        // ele, situacaoDe() (mais abaixo) nunca ve a marca de exclusao-so-
        // por-estado_atual (b310), porque o campo simplesmente nao chega no
        // JS - o filtro de banco (linha ~530) ate acerta quem sai da lista,
        // mas a classificacao em JS ficava cega pro mesmo dado.
        .select('id, produto_sku, produto_titulo, localizacao, defeito_qtd, produto_qtd, problema_descricao, problema_fotos, tipo, status, estado_atual, funcionario, nf_numero, ' + COLUNA_DATA)
        // v4.63 - a aba EXCLUIDOS existe: a query INCLUI os excluidos e a
        // situacaoDe manda cada um pra aba certa (as outras abas os escondem)
        // seg4 - NA GOOD, "problema" e TIPO, nao STATUS.
        // Este filtro tambem veio da AMB, onde a triagem grava
        // status:'problema' (compat-AMB.js:1109). Na GOOD o registro nasce
        // com tipo:'problema' e status:'pendente' (server.js:2403-2404), e
        // todo o resto do server ja filtra assim -- .in('tipo', ['problema',
        // 'defeito_estoque']) nas linhas 2827 e 4238.
        //
        // Efeito: depois de consertar a coluna de data (seg3), a busca
        // rodava mas voltava SEMPRE vazia -- inclusive com 9 problemas
        // reportados visiveis na tela do painel.
        //
        // A REGRA DE NEGOCIO (v3.98, server.js:4249-4256): defeito vindo de
        // DEVOLUCAO so existe de verdade aqui DEPOIS da NF emitida e
        // concluida — antes disso a peca ainda nao foi pro deposito
        // DEFEITO, foi pro GERAL, que volta pra venda. Por isso
        // tipo='problema' entra so com status='concluido': liberar as
        // pendentes deixaria retirar peca, recuperar ou descartar antes
        // de o fluxo fiscal terminar (apontamento P1 do Codex).
        //
        // recuperado/descartado entram porque, ao AUTORIZAR o pedido,
        // este modulo troca o tipo da linha (linhas ~1037-1046). Sem eles
        // a peca sumiria das abas Recuperados/Descartados no refresh
        // seguinte, em vez de ficar no historico.
        //
        // status.eq.problema (molde da AMB) NAO entra: la a triagem grava
        // status='problema' sem passar por esta regra de conclusao, e
        // aceitar isso na GOOD abriria excecao justamente na trava fiscal.
        .or(cond);   // v4.62 - registro excluido some da lista
      // AND com o .or() acima: tira os ja resolvidos por pedido ANTES do limite
      if (fora.length) sel = sel.not('id', 'in', '(' + fora.join(',') + ')');
      // No modelo por status, uma recuperada pode conservar 'problema'.
      // Os tipos terminais prevalecem no classificador e devem sair tambem
      // da consulta/count, sem perder os problemas cujo tipo e NULL.
      if (estado === 'defeito') {
        sel = sel.or('tipo.is.null,and(tipo.neq.recuperado,tipo.neq.descartado,tipo.neq.defeito_excluido)');
      } else if (estado === 'recuperado' || estado === 'descartado') {
        sel = sel.or('tipo.is.null,and(tipo.neq.recuperado,tipo.neq.descartado),tipo.eq.' + estado
          + ((tambem || []).length ? ',id.in.(' + tambem.join(',') + ')' : ''));
      }

      // b310/b311 - ⚠️ QUEM TEM MARCA DE EXCLUIDO SAI DAS LISTAS ATIVAS E
      // TERMINAIS (senao um `problema/concluido` marcado so no estado_atual
      // continua batendo em ATIVOS normalmente e aparece como se nada
      // tivesse acontecido).
      //
      // A exclusao nao consegue mudar `tipo` nem `status`: as duas colunas
      // tem lista fechada e nenhum valor de exclusao passa no check —
      // tentei tres, e cada um custou uma rodada do dono. Entao ela escreve
      // a marca no `estado_atual`, que e TEXTO LIVRE, e o filtro mora aqui.
      //
      // ⚠️ revisao Codex #269 (P1): `.not('estado_atual','ilike',...)`
      // SOZINHO some com quem tem estado_atual NULL — em SQL, `NOT (NULL
      // ILIKE x)` da NULL, e PostgREST trata NULL como falso. Quase toda
      // linha ATIVA nao tem marca nenhuma (nunca foi excluida), entao esse
      // filtro sozinho esvaziava as proprias abas ativas. O OR com is.null
      // cobre quem nunca teve a coluna tocada.
      //
      // ⚠️ e revisao Codex #269 (P2): SO nas abas ativas/terminais de
      // verdade. Na aba Excluidos a marca ja entra pelo `cond` (EXCLUIDOS,
      // acima) — repetir o filtro aqui excluiria excluidos ANTIGOS que
      // nunca tiveram estado_atual escrito (so tipo='defeito_excluido').
      // E em "todos" o pedido e mesmo trazer TUDO, exclusao inclusa.
      if (estado !== 'excluido' && estado !== 'todos') {
        sel = sel.or('estado_atual.is.null,estado_atual.not.ilike.%REGISTRO EXCLUIDO%');
        // Pedidos antigos tambem podem apontar para registros excluidos
        // por tipo/status. A exclusao prevalece sobre o pedido, como na
        // situacaoDe; filtre ANTES do limite e do count exato.
        sel = sel.or('tipo.is.null,tipo.neq.defeito_excluido');
        sel = sel.or('tipo.is.null,tipo.neq.problema,status.is.null,status.neq.cancelled');
      }
      // Codex #593: desempate por id — com datas iguais, paginas por offset podiam repetir/pular linhas
      return sel.order(COLUNA_DATA, { ascending: false }).order('id', { ascending: false });
    }

    // b725 (P2-03) - QUANDO OS IDS RESOLVIDOS POR PEDIDO PASSAM DE 150, A LISTA NAO VOLTA MAIS AO "AMPLO".
    // Ate o b724, acima de MAX_IDS_NA_URL a aba Recuperados/Descartados trocava `tipo.eq.X,id.in.(...)` por TUDO
    // (ATIVOS+TERMINAIS+EXCLUIDOS) e filtrava em JS: peca resolvida POR PEDIDO cuja linha nao casa com TUDO (ex.:
    // problema/delivered do historico antigo) sumia da lista — e continuava na contagem, que conta por id em lotes.
    // E a aba Com Defeito so esticava o limite ate 1000. Agora:
    //   - Recuperados/Descartados: consulta por tipo + os ids em LOTES de 150 (a mesma regra da contagem), unidos
    //     e ordenados por data; a URL nunca passa do teto;
    //   - Com Defeito: ATIVOS paginados (range) descartando em JS os resolvidos por pedido, ate juntar 300 uteis.
    // Teste: test/defeitos-servidor-unico.test.js (149/150/151/400 ids, formatos legados).
    const LINHAS_DA_TELA = 300;
    const PAGINAS_MAX = 10;
    async function rodar(sel) {
      const r = await sel;
      if (r.error) throw new Error(r.error.message);
      return r.data || [];
    }
    const ordenarPorData = (linhas) => [...linhas].sort((a, b) => String(b[COLUNA_DATA] || '').localeCompare(String(a[COLUNA_DATA] || '')) || (Number(b.id) - Number(a.id)));
    // b124 - buscar pelo NUMERO DA PECA, que e como ele identifica a peca na prateleira (a etiqueta imprime
    // "PECA #4"). Aceita "peca 4", "peça 4", "#4" e "4" solto. Codex #593: o termo entra DENTRO dos lotes e das
    // paginas (senao a pagina para em 300 linhas sem olhar o termo, e a peca que esta na 350a some da busca).
    function casaTermo(termo) {
      if (!termo) return () => true;
      const b = termo.toLowerCase();
      const m = b.match(/^(?:pe[cç]a\s*)?#?\s*(\d{1,9})$/);
      const numero = m ? m[1] : null;
      return (x) =>
        (numero && String(x.id) === numero) ||
        String(x.produto_sku || '').toLowerCase().includes(b) ||
        String(x.localizacao || '').toLowerCase().includes(b) ||
        String(x.produto_titulo || '').toLowerCase().includes(b) ||
        String(x.nf_numero || '').toLowerCase().includes(b);
    }
    async function buscarTerminalPorLotes(estado, ids, casa, limite) {
      const vistos = new Map();
      for (const x of await rodar(montarConsulta('tipo.eq.' + estado, estado, []).limit(limite))) if (casa(x)) vistos.set(String(x.id), x);
      for (let i = 0; i < ids.length; i += MAX_IDS_NA_URL) {
        const lote = ids.slice(i, i + MAX_IDS_NA_URL);
        for (const x of await rodar(montarConsulta('id.in.(' + lote.join(',') + ')', estado, [], lote))) if (casa(x)) vistos.set(String(x.id), x);
      }
      return ordenarPorData([...vistos.values()]).slice(0, limite);
    }
    async function buscarAtivosPaginado(porPedido, casa, limite) {
      const uteis = []; const vistos = new Set();
      for (let pag = 0; pag < PAGINAS_MAX && uteis.length < limite; pag++) {
        const pagina = await rodar(montarConsulta(ATIVOS, 'defeito', []).range(pag * LINHAS_DA_TELA, (pag + 1) * LINHAS_DA_TELA - 1));
        for (const x of pagina) {
          if (vistos.has(String(x.id)) || (porPedido[x.id] && !(porPedido[x.id].defeito > 0)) || !casa(x)) continue;
          vistos.add(String(x.id)); uteis.push(x);
        }
        if (pagina.length < LINHAS_DA_TELA) break;
      }
      return uteis.slice(0, limite);
    }

    async function buscar(termo, estado, porPedido, paraContagem = false) {
      const idsDoEstado = estado === 'defeito' ? idsSemDefeito(porPedido)
        : (estado === 'recuperado' || estado === 'descartado') ? idsCom(porPedido, estado)
        : [];
      const casa = casaTermo(termo);
      // Codex #593: a contagem com termo conserva o orcamento maior de sempre (ate 1000, contado sobre TODOS os ids
      // resolvidos por pedido, como limiteDaConsulta — nao so os do estado pedido); a tela fica em 300
      const limite = paraContagem ? Math.min(LINHAS_DA_TELA + Object.keys(porPedido || {}).length, 1000) : LINHAS_DA_TELA;
      let linhas;
      if (idsDoEstado.length > MAX_IDS_NA_URL && estado !== 'defeito') {
        linhas = await buscarTerminalPorLotes(estado, idsDoEstado, casa, limite);
      } else if (idsDoEstado.length > MAX_IDS_NA_URL) {
        linhas = await buscarAtivosPaginado(porPedido, casa, limite);
      } else {
        linhas = await rodar(montarConsulta(condicoesDoEstado(estado, porPedido), estado, idsForaDoEstado(estado, porPedido),
          estado === 'defeito' ? [] : idsDoEstado)
          .limit(limiteDaConsulta(estado, porPedido, paraContagem)));
        if (termo) linhas = linhas.filter(casa);
      }
      return linhas;
    }

    try {
      // seg4.2 - isto vinha DEPOIS da busca. Precisa vir antes: e o que
      // permite a condicao da aba entrar na consulta, e nao so no JS
      // depois do limite.
      const porPedido = {};
      const saidas = {};
      const repDe = (x) => reparticao(x, saidas[x.id], { statusFechado: modelo.statusDecisaoFallback });
      try {
        // b728 (V-01, Codex 15/11) - pagina a pagina (lib/ler-tudo.js): o PostgREST cortava em 1000 com error: null,
        // e a 1001a peca recuperada voltava pra aba Com Defeito. Erro em qualquer pagina = mapa vazio (como antes),
        // nunca parcial.
        const pedidos = await lerTudo(() => dbc.from(T_PED)
          .select('defeito_id, tipo, status, quantidade, estoque_qtd')
          .in('status', ['autorizado', 'concluido'])
          .order('id', { ascending: true }), { tamanho: tamanhoDaPagina || 1000 });
        // 22/12/2026 (A290) - a ficha tem UNIDADES: o pedido tira so a quantidade dele. Pra saber, ANTES da consulta da aba,
        // quais fichas nao tem mais unidade com defeito, leio o total de cada ficha que tem pedido (lotes de ids).
        Object.assign(saidas, saidasPorFicha(pedidos));
        const idsComPedido = Object.keys(saidas);
        const LOTE_FICHAS = Math.min(MAX_IDS_NA_URL, tamanhoDaPagina || 1000);   // nunca mais ids que o teto de linhas da resposta
        for (let i = 0; i < idsComPedido.length; i += LOTE_FICHAS) {
          const rF = await dbc.from(T_DEV).select('id, defeito_qtd, produto_qtd, tipo, status').in('id', idsComPedido.slice(i, i + LOTE_FICHAS));
          if (rF.error) throw new Error(rF.error.message);
          for (const f of rF.data || []) porPedido[f.id] = repDe(f);
        }
      } catch (e) {
        for (const k of Object.keys(porPedido)) delete porPedido[k];
        for (const k of Object.keys(saidas)) delete saidas[k];   /* sem os pedidos, vale so o tipo da linha */
      }

      // b312 (revisao Codex #269, P2) - os tres formatos de exclusao (tipo,
      // status ou so a marca no estado_atual - ver b310/b311 acima) moram
      // agora em marcadoExcluido() (lib/defeito-excluido.js), a MESMA
      // funcao que o /excluir, o /estado e a ficha usam. Antes cada lugar
      // testava a marca com seu proprio regex - este aqui era
      // case-sensitive enquanto o filtro de banco (linha ~570) usa ILIKE;
      // uma marca gravada com case diferente do usual passava pelo SQL mas
      // continuava classificada como ativa aqui, e sumia so da aba
      // Excluidos.
      // 22/12/2026 (A290) - a ficha pode estar em MAIS DE UMA aba (1 recuperada, 2 ainda com defeito): `naAba` pergunta
      // pela aba; `situacaoDe` segue sendo a situacao principal (ha unidade com defeito → 'defeito').
      const naAba = (x, aba) => {
        if (marcadoExcluido(x)) return aba === 'excluido';
        return aba !== 'excluido' && repDe(x)[aba] > 0;
      };
      const situacaoDe = (x) => (marcadoExcluido(x) ? 'excluido' : repDe(x).principal);

      // Sem termo, a contagem nao usa a lista limitada da tela. Pedidos
      // antigos entram em lotes pequenos de ids, sem alargar a condicao
      // para TUDO nem construir URL gigante. Exclusao e tipo terminal
      // prevalecem sobre o pedido, como no classificador situacaoDe().
      async function contarAba(termo, estado, porPedido) {
        if (termo) {
          // A busca textual ainda e filtrada em JS, com teto de 1000.
          // Preserve o orcamento maior da contagem legada quando ha muitas
          // pecas por pedido; somente a contagem sem termo e exata.
          const linhas = await buscar(termo, estado, porPedido, true);
          return linhas.filter(x => naAba(x, estado)).length;
        }
        const novaContagem = () => dbc.from(T_DEV).select('id', { count: 'exact', head: true });
        const semExcluidos = (sel) => sel
          .or('estado_atual.is.null,estado_atual.not.ilike.%REGISTRO EXCLUIDO%')
          .or('tipo.is.null,tipo.neq.defeito_excluido')
          .or('tipo.is.null,tipo.neq.problema,status.is.null,status.neq.cancelled');
        const semTipoTerminal = (sel) => sel
          .or('tipo.is.null,and(tipo.neq.recuperado,tipo.neq.descartado)');
        const totalDaConsulta = async (sel) => {
          const r = await sel;
          if (r.error) throw new Error(r.error.message);
          return r.count || 0;
        };
        const contarIds = async (ids, montarConsulta) => {
          let total = 0;
          for (let i = 0; i < ids.length; i += MAX_IDS_NA_URL) {
            const lote = ids.slice(i, i + MAX_IDS_NA_URL);
            total += await totalDaConsulta(montarConsulta().in('id', lote));
          }
          return total;
        };

        if (estado === 'excluido') {
          return totalDaConsulta(novaContagem().or(EXCLUIDOS));
        }
        if (estado === 'defeito') {
          const ativos = () => semTipoTerminal(semExcluidos(novaContagem().or(ATIVOS)));
          const total = await totalDaConsulta(ativos());
          const resolvidos = await contarIds(idsSemDefeito(porPedido), ativos);
          return Math.max(0, total - resolvidos);
        }
        // Tipos terminais explicitos e linhas resolvidas apenas por pedido
        // sao conjuntos disjuntos: conte ambos sem duplicar a mesma peca.
        const totalPorTipo = await totalDaConsulta(semExcluidos(novaContagem().eq('tipo', estado)));
        // (A290) quem ja tem o tipo DESTA aba foi contado acima; a ficha com unidade nesta aba pelo pedido entra mesmo
        // que a linha guarde o OUTRO tipo terminal (1 recuperada + 2 descartadas)
        const ids = idsCom(porPedido, estado);
        const totalPorPedido = await contarIds(ids,
          () => semExcluidos(novaContagem()).or('tipo.is.null,tipo.neq.' + estado));
        return totalPorTipo + totalPorPedido;
      }

      const estado = String(req.query.estado || 'defeito').trim();

      let linhas = await buscar(q, estado, porPedido);
      let viaEan = null;
      let termoContagem = q;   // v4.88

      // ═══════════════════════════════════════════════════════════════
      // b127 - EM QUE PRATELEIRA CADA PECA ESTA: ainda com defeito,
      // recuperada ou descartada. O tipo da linha diz isso nas novas,
      // mas as pecas autorizadas ANTES desse controle nao tem o tipo
      // marcado - entao eu tambem olho os PEDIDOS ja autorizados. Assim
      // o historico antigo aparece na aba certa em vez de sumir.
      // ═══════════════════════════════════════════════════════════════
      // o pos-filtro continua: ele resolve o caso "linha ativa que TEM
      // pedido autorizado" (historico antigo), que a condicao de banco
      // sozinha nao separa.
      if (estado !== 'todos') {
        linhas = linhas.filter(x => naAba(x, estado));
      }

      // nada achado e o termo parece EAN: resolve no Bling e tenta pelo SKU
      if (!linhas.length && /^\d{12,14}$/.test(q) && typeof chamarBling === 'function') {
        try {
          const rB = await chamarBling(`https://api.bling.com.br/Api/v3/produtos?gtin=${encodeURIComponent(q)}&limite=3`);  // v4.60 - URL completa (o relativo nunca funcionou)
          const prod = (rB.ok && rB.data && rB.data.data && rB.data.data[0]) || null;
          if (prod && prod.codigo) {
            viaEan = { ean: q, sku: prod.codigo, nome: prod.nome || null };
            linhas = await buscar(String(prod.codigo).toLowerCase(), estado, porPedido);
            // v4.88 (review do Codex) - o caminho do EAN trocava a lista
            // SEM reaplicar a aba escolhida: com as abas finalmente visiveis,
            // a aba "Recuperados" podia mostrar peca com defeito. E a
            // contagem continuava sendo calculada pelo EAN (que nao acha
            // nada), deixando (0) em todas.
            if (estado !== 'todos') linhas = linhas.filter(x => naAba(x, estado));
            termoContagem = String(prod.codigo).toLowerCase();
          }
        } catch (e) { /* segue sem o de-para */ }
      }

      // contagem de cada aba, pra tela mostrar quantas tem em cada uma
      // v4.88 - conta pelo termo que REALMENTE achou (o SKU, quando
      // veio de EAN), senao as abas mostram (0) mesmo com itens na tela
      // seg4.4 (Codex) - conta ABA POR ABA (nao mais pelo total combinado)
      // b314 - a aba Excluidos tambem entra no laco agora: antes ela ficava
      // de fora e o botao sempre mostrava (0), mesmo com registros la —
      // "já excluí 2, e mostra 0" (relato de 13/09). A contagem em si vem de
      // contarAba() (acima), que evita o limite de linhas da tela.
      const contagem = { defeito: 0, recuperado: 0, descartado: 0, excluido: 0 };
      for (const aba of ['defeito', 'recuperado', 'descartado', 'excluido']) {
        contagem[aba] = await contarAba(termoContagem, aba, porPedido);
      }

      res.json({
        ok: true,
        via_ean: viaEan,
        contagem,
        itens: linhas.map(x => {
          // (A290) numa aba, a quantidade e a situacao sao as DAQUELA aba (2 com defeito aqui, 1 em Recuperados);
          // em "todos", o total da ficha e a situacao principal. `saldo` leva a reparticao inteira.
          const rp = repDe(x); const exc = marcadoExcluido(x);
          const daAba = !exc && ['defeito', 'recuperado', 'descartado'].includes(estado) && rp[estado] > 0;
          return {
            id: x.id,
            sku: x.produto_sku,
            titulo: x.produto_titulo,
            localizacao: x.localizacao,
            quantidade: daAba ? rp[estado] : (x.defeito_qtd || x.produto_qtd || 1),
            laudo: x.problema_descricao,
            nf_numero: x.nf_numero,
            quem: x.funcionario,
            criado_em: x[COLUNA_DATA],
            tem_fotos: fotosDe(x).length,
            situacao: daAba ? estado : situacaoDe(x),
            saldo: { total: rp.total, defeito: rp.defeito, recuperado: rp.recuperado, descartado: rp.descartado },
          };
        }),
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/defeitos/ficha/:id
  // Tudo de uma peca numa chamada so: dados, FOTOS, historico (comentarios),
  // pecas retiradas e os pedidos que ela ja teve. E o que a tela abre no
  // card, sem tirar ninguem da triagem.
  // ─────────────────────────────────────────────────────────────────────
  app.get('/api/defeitos/ficha/:id', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const id = String(req.params.id || '').trim();
    try {
      const rItem = await dbc.from(T_DEV)
        .select('*').eq('id', id).limit(1);
      if (rItem.error) throw new Error(rItem.error.message);
      const item = (rItem.data || [])[0];
      if (!item) return res.status(404).json({ ok: false, erro: 'peca nao encontrada' });

      // b120 - a ficha tambem le o que ENTROU nesta peca (o outro lado da
      // movimentacao). Antes so existia o lado de quem perdeu a peca.
      const [rCom, rPec, rPed, rEnt] = await Promise.all([
        dbc.from(T_COM).select('*').eq('defeito_id', id).order('criado_em', { ascending: true }),
        dbc.from(T_PEC).select('*').eq('defeito_id', id).order('criado_em', { ascending: true }),
        dbc.from(T_PED).select('*').eq('defeito_id', id).order('criado_em', { ascending: false }),
        dbc.from(T_PEC).select('*').eq('destino_defeito_id', id).order('criado_em', { ascending: true }),
      ]);

      // (os pedidos vem do mais novo pro mais velho; a conta quer a ordem em que nasceram)
      const repFicha = reparticao(item, saidasPorFicha([...(rPed.data || [])].reverse())[item.id], { statusFechado: modelo.statusDecisaoFallback });
      res.json({
        ok: true,
        item: {
          id: item.id,
          sku: item.produto_sku,
          titulo: item.produto_titulo,
          localizacao: item.localizacao,
          quantidade: item.defeito_qtd || item.produto_qtd || 1,
          laudo: item.problema_descricao,
          nf_numero: item.nf_numero,
          quem: item.funcionario,
          criado_em: item[COLUNA_DATA],
          status: item.status,
          tipo: item.tipo,               // b126 - recuperado / descartado / defeito_estoque
          // b312 (revisao Codex #269, P1) - so olhava tipo==='defeito_excluido':
          // um registro excluido pelo fallback do estado_atual (b310) chegava
          // aqui como se estivesse ativo, escondendo o botao Restaurar (so-
          // admin) e liberando as acoes de retirar peca/pedido - a mesma
          // exclusao que a lista (situacaoDe) ja reconhecia.
          // 22/12/2026 (A290) - a mesma conta por unidade da lista: enquanto houver unidade com defeito, a ficha NAO esta
          // fechada (os botoes continuam). `saldo` diz quantas estao em cada prateleira.
          situacao: marcadoExcluido(item) ? 'excluido' : repFicha.principal,
          saldo: { total: repFicha.total, defeito: repFicha.defeito, recuperado: repFicha.recuperado, descartado: repFicha.descartado },
        },
        fotos: fotosDe(item),
        comentarios: rCom.data || [],
        pecas_retiradas: rPec.data || [],
        pecas_recebidas: rEnt.data || [],
        pedidos: rPed.data || [],
        estado_atual: item.estado_atual || null,
        estado_sugerido: montarEstado(item, rPec.data || [], rEnt.data || []),
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/defeitos/:id/comentario     { texto }
  // O historico da peca. Nao edita o que ja foi escrito: acrescenta - assim
  // fica o rastro de quem mexeu e quando, que e o ponto do Diego.
  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/:id/comentario', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const texto = String(corpo(req).texto || '').trim();
    if (texto.length < 2) return res.status(400).json({ ok: false, erro: 'escreva o comentario' });
    try {
      const r = await dbc.from(T_COM).insert([{
        defeito_id: req.params.id, texto, quem: req.usuario,
      }]).select().limit(1);
      if (r.error) throw new Error(r.error.message);
      res.json({ ok: true, comentario: (r.data || [])[0] || null });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // b114 - CORRIGIR O QUE JA FOI ESCRITO
  // Ate agora so dava pra ACRESCENTAR no historico. Se o defeito foi
  // digitado errado na entrada, ficava errado pra sempre. Estas duas
  // rotas deixam corrigir — e o historico registra que houve correcao,
  // pra ninguem achar que o texto sempre foi aquele.
  // ─────────────────────────────────────────────────────────────────────
  app.put('/api/defeitos/:id/laudo', requerLogin, async (req, res) => {
    // b117 - VAZIO APAGA. Antes eu exigia 3 letras, entao nao havia como
    // limpar uma descricao escrita errado - so trocar por outra. Agora
    // salvar vazio apaga o texto, e o historico registra que foi apagado.
    const texto = String(corpo(req).texto || '').trim();
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    let r;
    try {
      const up = await dbc.from(T_DEV)
        .update({ problema_descricao: texto || null }).eq('id', req.params.id).select();   // b782 (T-02): sem .limit — PostgREST 12 recusa UPDATE com limit sem order (PGRST109); o filtro por id ja e unico
      if (up.error) throw new Error(up.error.message);
      if (!(up.data || []).length) return res.status(404).json({ ok: false, erro: 'triagem nao encontrada' });
      r = { ok: true, registro: (up.data || [])[0] || null };
    } catch (e) { return res.status(500).json({ ok: false, erro: String(e.message || e) }); }
    try {
      await cli().from(T_COM).insert([{
        defeito_id: req.params.id,
        texto: texto
          ? 'Corrigiu a descricao do defeito para: ' + texto
          : 'Apagou a descricao do defeito',
        quem: req.usuario,
      }]);
    } catch (e) { /* a correcao principal ja foi */ }
    res.json(r);
  });

  app.put('/api/defeitos/comentario/:cid', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const texto = String(corpo(req).texto || '').trim();
    if (texto.length < 2) return res.status(400).json({ ok: false, erro: 'escreva o comentario' });
    try {
      // v4.86 (review do Codex) - o rastro tambem nao pode ser EDITADO.
      // Proteger so o DELETE por um prefixo MUTAVEL era furado: bastava
      // editar o rastro pra tirar o marcador e entao apaga-lo, e a boneca
      // russa voltava. Agora as duas portas usam o mesmo criterio.
      const atual = await dbc.from(T_COM).select('*').eq('id', req.params.cid).limit(1);
      if (atual.error) throw new Error(atual.error.message);   // 26/12: sem saber se e o rastro, nao edito
      const linha = (atual.data || [])[0] || null;
      if (linha && String(linha.texto || '').trim().indexOf('(apagou uma anotacao') === 0) {
        return res.status(400).json({
          ok: false,
          erro: 'este é o registro de que alguém apagou uma anotação — ele não pode ser editado nem apagado',
        });
      }
      const r = await dbc.from(T_COM)
        .update({ texto: texto + '  (editado por ' + req.usuario + ')' })
        .eq('id', req.params.cid).not('texto', 'like', '(apagou uma anotacao%').select();   // b782 (T-02): sem .limit — PostgREST 12 recusa UPDATE com limit sem order (PGRST109); o filtro por id ja e unico
      if (r.error) throw new Error(r.error.message);
      if (!(r.data || []).length) return res.status(409).json({ ok: false, erro: 'esta anotação foi apagada — abra a ficha de novo' });   // 26/12: dizia ok sem ter gravado nada
      res.json({ ok: true, comentario: (r.data || [])[0] || null });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // b116 - EXCLUIR um comentario. Corrigir nao basta: as vezes a anotacao
  // nao devia existir. Some da lista, mas fica o rastro de que alguem
  // apagou - senao o historico deixa de ser confiavel.
  app.delete('/api/defeitos/comentario/:cid', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    try {
      const antes = await dbc.from(T_COM).select('*').eq('id', req.params.cid).limit(1);
      if (antes.error) throw new Error(antes.error.message);   // sem saber o que e, nao apago (o rastro nao teria o que dizer)
      const alvo = (antes.data || [])[0] || null;
      // v4.85 (bug que o Diego viu: "apagou uma anotacao" aninhado
      // varias vezes) - o RASTRO de exclusao nao pode ser apagado: apagar o
      // rastro gerava outro rastro citando o anterior, e o historico virava
      // uma boneca russa — '(apagou uma anotacao: "(apagou uma anotacao: ...
      if (alvo && String(alvo.texto || '').trim().indexOf('(apagou uma anotacao') === 0) {
        return res.status(400).json({
          ok: false,
          erro: 'este é o registro de que alguém apagou uma anotação — ele fica no histórico de propósito',
        });
      }
      // 26/12/2026: a anotacao VIRA o rastro, numa gravacao so (Codex #741). Eram duas (apagar e depois anotar, com o erro ignorado): a
      // anotacao podia sumir sem ninguem saber que existiu, ou ficar la com um rastro dizendo que foi apagada.
      if (alvo) {
        const r = await dbc.from(T_COM).update({
          // v4.85 - texto do rastro sem aspas aninhadas
          texto: '(apagou uma anotacao: ' + String(alvo.texto || '').replace(/["\n]/g, ' ').trim().slice(0, 60) + ')',
          quem: req.usuario, criado_em: new Date().toISOString(),
        }).eq('id', req.params.cid).not('texto', 'like', '(apagou uma anotacao%');   // dois apagando juntos: o 2o nao mexe no rastro do 1o
        if (r.error) throw new Error(r.error.message);
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/defeitos/:id/peca-retirada  { peca, usada_em }
  // Registra o que saiu desta peca (e, se ja souber, pra onde foi).
  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/:id/peca-retirada', requerLogin, async (req, res) => {
    const b = corpo(req);
    const peca = String(b.peca || '').trim();
    if (!peca) return res.status(400).json({ ok: false, erro: 'diga qual peca foi retirada' });
    // b120 - UM lancamento, DOIS lados: quem perdeu a peca e quem recebeu.
    // Sem o destino, a peca que ganhou a parte nunca ficava sabendo.
    const destino = b.destino_defeito_id || null;
    // a GOOD nao tem o helper registrarPecaRetirada: insere direto
    let r;
    try {
      // 26/12/2026: o destino vai no MESMO insert. Era um update depois, com o erro ignorado: o banco recusava e a resposta dizia que o
      // destino estava gravado — a peca que recebeu nunca ficava sabendo (o supabase-js devolve o erro, nao lanca)
      const linha = { defeito_id: req.params.id, peca, usada_em: b.usada_em || null, quem: req.usuario };
      const ins = await cli().from(T_PEC).insert([destino ? Object.assign({ destino_defeito_id: destino }, linha) : linha]).select().limit(1);
      if (ins.error) throw new Error(ins.error.message);
      r = { ok: true, registro: (ins.data || [])[0] || null };
    } catch (e) {
      return res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
    if (destino && r.registro) {
      try {
        await cli().from(T_COM).insert([{
          defeito_id: destino,
          texto: 'Recebeu a peca "' + peca + '" da peca #' + req.params.id,
          quem: req.usuario,
        }]);
      } catch (e) { /* o registro principal ja foi */ }
    }
    // o historico registra junto, pra quem ler a ficha entender sem cruzar tabela
    try {
      await cli().from(T_COM).insert([{
        defeito_id: req.params.id,
        texto: 'Retirou a peca: ' + peca + (b.usada_em ? ' (usada em ' + b.usada_em + ')' : ''),
        quem: req.usuario,
      }]);
    } catch (e) { /* o registro principal ja foi */ }
    res.json(r);
  });

  // ─────────────────────────────────────────────────────────────────────
  // 22/12/2026 (auditoria do Codex A291: "O conserto pode terminar sem registrar de onde veio a peca") — as retiradas que
  // o pedido DECLARA (a coluna `doadores` e a pendencia duravel: fica no pedido), gravadas uma vez cada: a identidade e
  // (doador, peca, 'pedido #N (SKU)') — o mesmo texto de sempre, entao a retirada ja gravada por um pedido antigo conta.
  // Devolve os doadores que NAO deu pra anotar ([] = tudo anotado). Chamado na criacao, no reenvio e antes da decisao.
  // (funcao declarada: as rotas abaixo a alcancam)
  async function retiradasDoPedido(dbc, pedido, quem) {
    const faltam = [];
    if (!pedido || pedido.id == null) return faltam;
    const lista = Array.isArray(pedido.doadores) ? pedido.doadores : [];
    const destino = 'pedido #' + pedido.id + (pedido.sku ? ' (' + pedido.sku + ')' : '');
    for (const d of lista) {
      const peca = String((d && d.peca) || '').trim();
      if (!d || d.defeito_id == null || d.defeito_id === '' || !peca) continue;   // (o pedido "so conserto" nao declara doador)
      const r = await anotarRetirada(dbc, T_PEC, { defeitoId: d.defeito_id, peca, usadaEm: destino, quem });
      if (!r.ok) { faltam.push({ defeito_id: d.defeito_id, peca, erro: r.erro }); continue; }
      if (r.ja) continue;   // ja estava: nem a retirada nem o comentario se repetem
      try {
        await dbc.from(T_COM).insert([{ defeito_id: d.defeito_id, texto: 'Peca retirada para montar uma boa: ' + peca, quem }]);
      } catch (e) { /* o comentario e complemento: a retirada ja esta gravada */ }
    }
    return faltam;
  }

  // POST /api/defeitos/pedido
  //   { tipo:'recuperado'|'descarte', defeito_id, sku, titulo, localizacao,
  //     quantidade, observacao, doadores:[{defeito_id, peca}] }
  //
  // REGRA DURA: em 'recuperado' os DOADORES sao obrigatorios, cada um com a
  // peca informada. E o que amarra de onde saiu o que. Ao criar o pedido, a
  // retirada ja fica registrada em cada doador - senao a informacao se
  // perderia esperando o admin.
  // ─────────────────────────────────────────────────────────────────────
  // b120 - o ESTADO ATUAL e editavel a vontade: e o campo que muda o tempo
  // todo, ao contrario da descricao de entrada, que e historia.
  app.put('/api/defeitos/:id/estado', requerLogin, async (req, res) => {
    const texto = String(corpo(req).texto || '').trim();
    let r;
    try {
      // b311 (revisao Codex #269, P1) - ⚠️ ESTA E A UNICA TRAVA DA EXCLUSAO
      // QUANDO A MARCA E O ESTADO_ATUAL (b310): sem o tipo/status mudados,
      // nada mais no banco impede um usuario logado comum de reescrever
      // (ou simplesmente APAGAR) este campo por aqui e reativar sozinho um
      // registro que so o admin pode excluir/restaurar. Antes desta trava,
      // limpar o texto aqui tinha o MESMO efeito pratico do botao
      // Restaurar, sem passar pela checagem de admin nem pelo /restaurar.
      //
      // b312 (revisao Codex #269, P2) - ⚠️ a trava virou um SELECT separado
      // do UPDATE: entre os dois, um admin podia gravar a marca de exclusao
      // e este UPDATE (que ja tinha passado no cheque) sobrescrevia ela sem
      // saber que tinha acabado de chegar - as duas chamadas terminavam OK,
      // mas a exclusao "desaparecia". Agora a MESMA condicao entra no WHERE
      // do UPDATE: e atomico, o banco so grava se a linha nao estiver
      // marcada NO MOMENTO da gravacao. O `is.null` cobre quem nunca teve a
      // coluna tocada (senao `NOT (NULL ILIKE x)` vira NULL/falso e a
      // condicao nunca bate - mesmo cuidado do filtro de lista, linha ~570).
      const up = await cli().from(T_DEV)
        .update({ estado_atual: texto || null }).eq('id', req.params.id)
        .or('estado_atual.is.null,estado_atual.not.ilike.%REGISTRO EXCLUIDO%')
        .select();   // b782 (T-02): sem .limit — PostgREST 12 recusa UPDATE com limit sem order (PGRST109); o filtro por id ja e unico
      if (up.error) throw new Error(up.error.message);
      const registro = (up.data || [])[0] || null;
      if (!registro) {
        const existe = await cli().from(T_DEV).select('id').eq('id', req.params.id).limit(1);
        if (!(existe.data || []).length) {
          return res.status(404).json({ ok: false, erro: 'registro nao encontrado' });
        }
        return res.status(400).json({
          ok: false,
          erro: 'este registro esta excluido - peca a um admin pra RESTAURAR antes de editar o estado',
        });
      }
      r = { ok: true, registro };
    } catch (e) { return res.status(500).json({ ok: false, erro: String(e.message || e) }); }
    try {
      await cli().from(T_COM).insert([{
        defeito_id: req.params.id,
        texto: texto ? 'Atualizou o estado: ' + texto : 'Limpou o estado (volta a ser calculado)',
        quem: req.usuario,
      }]);
    } catch (e) {}
    res.json(r);
  });

  app.post('/api/defeitos/pedido', requerLogin, async (req, res) => {
    const b = corpo(req);
    const tipo = b.tipo === 'descarte' ? 'descarte' : 'recuperado';
    const doadores = Array.isArray(b.doadores) ? b.doadores : [];
    // a REGRA vem antes do banco: assim o estoquista recebe o aviso certo
    // ("diga de onde tirou") em vez de um erro de infraestrutura.

    // b129 - NEM TODO CONSERTO CANIBALIZA. As vezes o estoquista resolve
    // com uma chave de fenda, sem tirar peca de ninguem. Nesse caso ele
    // marca "foi so conserto" e a exigencia dos doadores nao se aplica -
    // a regra continua valendo pra quando ele DIZ que pegou peca.
    const soConserto = b.sem_doadores === true || b.so_conserto === true;
    if (tipo === 'recuperado' && !soConserto) {
      if (!doadores.length) {
        return res.status(400).json({
          ok: false,
          erro: 'informe de quais pecas com defeito voce tirou as partes',
        });
      }
      const semPeca = doadores.filter(d => !d || !String(d.peca || '').trim());
      if (semPeca.length) {
        return res.status(400).json({
          ok: false,
          erro: 'diga o que foi retirado de cada peca (ex: cupula, base, lampada)',
        });
      }
    }

    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const qtd = lerQuantidade(b.quantidade);   // b715 (P2-02): invalida = 400 antes de gravar
    if (!qtd.ok) return res.status(400).json({ ok: false, erro: qtd.erro });
    // (A289) a identidade deste envio: o reenvio devolve o mesmo pedido
    const solicitacao = lerSolicitacao(b.solicitacao);
    if (!solicitacao) return res.status(400).json({ ok: false, erro: 'o pedido veio sem a identificacao do envio — atualize a pagina e envie de novo' });
    const oMesmo = async () => {
      const ja = await dbc.from(T_PED).select('*').eq('solicitacao', solicitacao).limit(1);
      if (ja.error) return { erro: ja.error };
      return { pedido: (ja.data || [])[0] || null };
    };
    // (PR #673 acerto, Codex) o pedido passa do saldo da peca pela regra da criacao (os pedidos em ordem de id)? → { fora, total, antes }
    // (null = nao deu pra conferir). Quem passa e esta intocado (pendente, sem decisao) e apagado pela criacao.
    const conferirPosicao = async (p) => {
      if (!p || !p.defeito_id) return { fora: false };
      const dep = await dbc.from(T_PED).select('id, quantidade, estoque_qtd, status').eq('defeito_id', p.defeito_id).in('status', STATUS_OCUPA);
      const f = await saldoDaFicha(dbc, p.defeito_id, STATUS_OCUPA, p.id).catch(() => null);
      if (dep.error || !f) return null;
      const efet = (x) => (Number(x.estoque_qtd) > 0 ? Number(x.estoque_qtd) : (Number(x.quantidade) || 1));
      const antes = (dep.data || []).filter(x => Number(x.id) < Number(p.id)).reduce((sm, x) => sm + efet(x), 0);
      return { fora: antes + efet(p) > f.total, total: f.total, antes };
    };
    // (PR #673 acerto, Codex) o REENVIO so recebe "e o mesmo pedido" se esse pedido vai ficar: o que passou do saldo e ainda esta
    // intocado vai ser apagado pela criacao — o reenvio recebe o 409 dela, nunca um "ok" de um pedido que some
    const responderOMesmo = async (p) => {
      if (p.status === 'pendente' && !p.estoque_operacao) {
        const pos = await conferirPosicao(p);
        if (pos && pos.fora) return res.status(409).json({ ok: false, saldo: { total: pos.total, usado: pos.antes }, erro: 'a peca #' + p.defeito_id + ' tem ' + pos.total + ' unidade(s) e outro pedido a ocupou — este envio nao coube' });
      }
      // (A291) o reenvio fecha a retirada que o primeiro envio nao conseguiu gravar — sem repetir a que ja esta la
      const pend = await retiradasDoPedido(dbc, p, req.usuario);
      return res.json(Object.assign({ ok: true, pedido: p, repetido: true }, pend.length ? { retiradas_pendentes: pend } : {}));
    };
    try {
      const ant = await oMesmo();
      if (ant.erro && faltaColunaSolicitacao(ant.erro)) return res.status(503).json({ ok: false, falta_coluna: true, erro: 'nao criei o pedido: ' + SQL_SOLICITACAO });
      if (ant.erro) throw new Error(ant.erro.message);
      if (ant.pedido) return responderOMesmo(ant.pedido);
      // (A289) o saldo da peca: os pedidos dela (pendentes, autorizados, concluidos) nao passam das unidades
      if (b.defeito_id) {
        const sd = await saldoDaFicha(dbc, b.defeito_id, STATUS_OCUPA);
        if (!sd) return res.status(404).json({ ok: false, erro: 'peca #' + b.defeito_id + ' nao encontrada' });
        if (sd.usado + qtd.valor > sd.total) {
          const ja2 = await oMesmo();   // (PR #673, Codex) o mesmo envio, ao mesmo tempo, ja gravou: e ele, nao "nao cabe"
          if (ja2.pedido) return responderOMesmo(ja2.pedido);
          return res.status(409).json({ ok: false, saldo: sd, erro: 'a peca #' + b.defeito_id + ' tem ' + sd.total + ' unidade(s) e ' + sd.usado + ' ja estao em pedidos — nao cabem mais ' + qtd.valor });
        }
      }
      const r = await dbc.from(T_PED).insert([{
        solicitacao,
        tipo,
        defeito_id: b.defeito_id || null,
        sku: b.sku || null,
        titulo: b.titulo || null,
        localizacao: b.localizacao || null,
        quantidade: qtd.valor,
        observacao: (soConserto
          ? '[conserto simples, sem peca de outra] ' + (b.observacao || '')
          : (b.observacao || null)),
        doadores,
        quem_pediu: req.usuario,
        status: 'pendente',
      }]).select().limit(1);
      if (r.error && faltaColunaSolicitacao(r.error)) return res.status(503).json({ ok: false, falta_coluna: true, erro: 'nao criei o pedido: ' + SQL_SOLICITACAO });
      if (r.error && violouUnico(r.error)) {
        const ja = await oMesmo();   // (A289) o mesmo envio chegou duas vezes ao mesmo tempo: o outro gravou
        if (ja.pedido) return responderOMesmo(ja.pedido);
      }
      if (r.error) throw new Error(r.error.message);
      const pedido = (r.data || [])[0] || null;
      // (PR #673, Codex) DEPOIS de gravar, o saldo de novo: dois envios DIFERENTES ao mesmo tempo pela ultima unidade passam os
      // dois pela conferencia de cima. A regra e a mesma pros dois: os pedidos da peca em ordem de id, e quem passa das
      // unidades e o de id maior — ele se apaga (ou, se nem isso, fica recusado) e responde 409. Nunca sobra pedido acima do saldo.
      let pedidoFinal = pedido, decisaoEmAndamento = false;
      if (pedido && b.defeito_id) {
        const pos = await conferirPosicao(pedido);
        if (pos && pos.fora) {
          // (PR #673, Codex) so apaga o pedido AINDA intocado (pendente, sem decisao comecada): se um admin ja o pegou nesse
          // meio, a decisao dele confere o saldo na janela da peca — e este pedido fica (ele e quem ocupa a unidade agora)
          let ficou = null;
          const apaga = await dbc.from(T_PED).delete().eq('id', pedido.id).eq('status', 'pendente').is('estoque_operacao', null).select('id');
          if (apaga.error) {
            const rec = await dbc.from(T_PED).update({ status: 'recusado', obs_admin: 'passou do saldo da peca (criado junto com outro pedido)' }).eq('id', pedido.id).eq('status', 'pendente').is('estoque_operacao', null).select('*');
            if (rec.error) throw new Error(rec.error.message);
            if (!(rec.data || []).length) ficou = true;
          } else if (!(apaga.data || []).length) ficou = true;
          if (ficou) {
            const agora = await dbc.from(T_PED).select('*').eq('id', pedido.id).limit(1);
            const pa = (agora.data || [])[0];
            if (pa && (pa.status !== 'pendente' || pa.estoque_operacao)) { pedidoFinal = pa; decisaoEmAndamento = true; }   // (segue pros doadores)
            else ficou = false;
          }
          if (!ficou) return res.status(409).json({ ok: false, saldo: { total: pos.total, usado: pos.antes }, erro: 'a peca #' + b.defeito_id + ' tem ' + pos.total + ' unidade(s) e outro pedido acabou de ocupa-la — nao cabem mais ' + qtd.valor });
        }
      }

      // registra a retirada em cada doador, agora, com o pedido como destino. (A291) O resultado e CONFERIDO: o doador que
      // o banco recusou vai em `retiradas_pendentes` — o pedido fica (um doador nao derruba o pedido), e a pendencia fecha
      // no reenvio ou na decisao do admin (retiradasDoPedido).
      const pendentes = await retiradasDoPedido(dbc, pedidoFinal || pedido, req.usuario);

      // (PR #673 acerto, Codex) o pedido que um admin ja decidiu no meio da conferencia fica — e os doadores dele foram anotados acima
      const extra = pendentes.length ? { retiradas_pendentes: pendentes } : {};
      res.json(Object.assign(decisaoEmAndamento ? { ok: true, pedido: pedidoFinal, decisao_em_andamento: true } : { ok: true, pedido }, extra));
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/defeitos/pedidos?status=pendente
  // A fila do galpao. O estoquista tambem le (pra ver o que foi autorizado),
  // por isso nao exige admin - so DECIDIR exige.
  // ─────────────────────────────────────────────────────────────────────
  app.get('/api/defeitos/pedidos', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    try {
      let q = dbc.from(T_PED).select('*').order('criado_em', { ascending: false }).limit(200);
      const st = String(req.query.status || '').trim();
      if (st) q = q.eq('status', st);
      // v4.74 (review do Codex) - o filtro de arquivadas entra NA CONSULTA,
      // antes do limit(200): filtrando so depois, com a tabela grande, o
      // banco cortava as 200 mais recentes e solicitacoes antigas ainda na
      // fila sumiam da tela e do contador. Se a coluna ainda nao existir,
      // a consulta falha e a gente refaz sem o filtro (nada quebra).
      const modo = String(req.query.arquivados || '').trim();   // ''|'1'|'todos'
      let r;
      if (modo !== 'todos') {
        const qF = modo === '1' ? q.not('arquivado_em', 'is', null) : q.is('arquivado_em', null);
        r = await qF;
        if (r.error && /arquivado_em|column/i.test(String(r.error.message || ''))) {
          r = await dbc.from(T_PED).select('*').order('criado_em', { ascending: false }).limit(200);
          if (!r.error && modo === '1') r = { data: [], error: null };   // sem coluna, nada foi arquivado
        }
      } else {
        r = await q;
      }
      if (r.error) throw new Error(r.error.message);
      // v4.73 - a fila principal mostra so o que NAO foi arquivado; a aba
      // "ja tratadas" pede ?arquivados=1. O filtro e em JS de proposito:
      // se a coluna ainda nao existir no banco, `arquivado_em` vem
      // undefined e tudo continua aparecendo como antes (nada quebra).
      // v4.74 - `?arquivados=todos` NAO filtra: e o que o AVISO DO ESTOQUISTA
      // usa. Sem isso, o admin decidir e "tirar da frente" antes do proximo
      // poll fazia o estoquista NUNCA saber que podia executar.
      const lista = r.data || [];

      // b132 - junta o TITULO e o LOCAL da peca em cada pedido. A fila
      // mostrava so o SKU, e com varias luminarias iguais isso nao
      // identificava nada. Busco pelos defeito_id de uma vez so - e assim
      // os pedidos ANTIGOS (gravados sem titulo) tambem passam a mostrar.
      const ids = Array.from(new Set(lista.map(p => p.defeito_id).filter(Boolean)));
      if (ids.length) {
        try {
          const rt = await dbc.from(T_DEV)
            .select('id, produto_titulo, localizacao, produto_sku').in('id', ids);
          const porId = {};
          for (const x of (rt.data || [])) porId[x.id] = x;
          for (const p of lista) {
            const info = porId[p.defeito_id];
            if (!info) continue;
            p.titulo = p.titulo || info.produto_titulo || null;
            p.localizacao = p.localizacao || info.localizacao || null;
            p.sku = p.sku || info.produto_sku || null;
          }
        } catch (e) { /* sem o titulo a fila ainda funciona */ }
      }

      res.json({
        ok: true,
        pedidos: lista,
        pendentes: lista.filter(p => p.status === 'pendente').length,
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/defeitos/pedido/:id/decidir   { acao, obs, sku, quantidade }
  //   acao: 'autorizar' | 'recusar' | 'concluir'
  // So ADMIN decide. 'concluir' e o estoquista dizendo que executou (jogou
  // fora / guardou a boa) - por isso aceita login comum nessa acao.
  // ─────────────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────
  // v4.60 (= b163 da AMB) - GET /api/defeitos/produto-raiox/:id (ADMIN)
  // JSON cru do GET /produtos/{id} - pra constatar onde o custo mora.
  // ─────────────────────────────────────────────────────────────────────
  app.get('/api/defeitos/produto-raiox/:id', requerLogin, async (req, res) => {
    const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
    if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin' });
    if (typeof chamarBling !== 'function') return res.status(500).json({ ok: false, erro: 'Bling nao disponivel' });
    try {
      const r = await chamarBling('https://api.bling.com.br/Api/v3/produtos/' + encodeURIComponent(req.params.id));
      res.json({ ok: !!r.ok, http: r.status, cru: r.ok ? r.data : (r.error || r.data) });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // v4.60 (= b161 da AMB) - POST /api/defeitos/pedido/:id/lancar-estoque
  // (ADMIN) Relanca a entrada de uma RECUPERADA autorizada cuja entrada
  // automatica falhou. E o botao da ficha.
  // ─────────────────────────────────────────────────────────────────────
  // v4.73 - ARQUIVAR SOLICITACAO ("tirar da frente").
  // Pedido do Diego: depois de tratar, ele quer a solicitacao FORA da fila
  // principal, do mesmo jeito que faz com os pedidos triados — mas sem
  // perder nada: a aba "Ja tratadas" mostra as arquivadas e devolve
  // qualquer uma pra fila. Nao apaga, nao muda status: so tira da frente.
  // Colunas (SQL a parte): arquivado_em timestamptz, arquivado_por text.
  // Tolerante: sem as colunas, responde o erro claro em vez de estourar.
  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/pedido/:id/arquivar', requerLogin, async (req, res) => {
    const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
    if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin arquiva solicitacoes' });
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const arquivar = corpo(req).arquivar !== false;   // padrao: tirar da frente
    try {
      const campos = arquivar
        ? { arquivado_em: new Date().toISOString(), arquivado_por: req.usuario }
        : { arquivado_em: null, arquivado_por: null };
      const r = await dbc.from(T_PED).update(campos).eq('id', req.params.id);
      if (r.error) {
        const msg = String(r.error.message || '');
        if (/arquivado_em|arquivado_por|column/i.test(msg)) {
          return res.status(400).json({
            ok: false,
            erro: 'falta rodar o SQL das colunas arquivado_em/arquivado_por nesta tabela',
            sql_faltando: true,
          });
        }
        throw new Error(msg);
      }
      res.json({ ok: true, arquivado: arquivar });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  app.post('/api/defeitos/pedido/:id/lancar-estoque', requerLogin, async (req, res) => {
    const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
    if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin pode lancar estoque' });
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    try {
      const rP = await dbc.from(T_PED).select('*').eq('id', req.params.id).limit(1);
      const pedido = (rP.data || [])[0] || null;
      if (!pedido) return res.status(404).json({ ok: false, erro: 'pedido nao encontrado' });
      if (pedido.tipo !== 'recuperado') return res.status(400).json({ ok: false, erro: 'so peca RECUPERADA tem entrada de estoque' });
      if (!['autorizado', 'concluido'].includes(String(pedido.status || ''))) {
        return res.status(400).json({ ok: false, erro: 'o pedido ainda nao foi autorizado' });
      }
      if (pedido.estoque_produto_id) {
        return res.json({ ok: true, ja_lancado: true, defeito_id: pedido.defeito_id,
          link: 'https://www.bling.com.br/estoque.php?buscaid=' + pedido.estoque_produto_id });
      }
      // b713 (P1-03, auditoria do Codex) - RELANCAR respeita o marcador: 'LANCANDO …' no pedido = alguem esta lancando
      // agora, ou a chamada ficou sem resposta (incerto). Sem `forcar` nao mexe. A reserva vem ANTES do Bling.
      //
      // Codex #584 (P1): `forcar` carrega a MARCA EXATA que o humano conferiu no Bling (a que veio no 409), e o
      // compare-and-swap e contra ELA — nao contra o que o pedido tem agora. Com `forcar: true` o 2o admin relia a
      // marca NOVA (a reserva do 1o, ainda esperando o Bling) e passava por cima: duas entradas. Marca mudou = 409.
      const forcar = corpo(req).forcar;
      if (pedido.estoque_operacao && typeof forcar !== 'string') {
        return res.status(409).json({ ok: false, incerto: true, estoque_operacao: pedido.estoque_operacao,
          erro: 'ja ha um lancamento de estoque em andamento (ou sem resposta) deste pedido — confira o estoque no Bling; se nao lancou, relance com "forcar" igual a esta marca' });
      }
      if (typeof forcar === 'string' && forcar !== (pedido.estoque_operacao || '')) {
        return res.status(409).json({ ok: false, incerto: true, estoque_operacao: pedido.estoque_operacao || null,
          erro: 'a marca mudou desde que voce conferiu (outro lancamento comecou ou terminou) — atualize a pagina e confira de novo' });
      }
      // Codex #583 - CORRIGIR O QUE VAI PRO BLING. A autorizacao ja virou `autorizado` (a maquina de estados nao deixa
      // autorizar de novo, e esta certo), mas a entrada pode ter sido RECUSADA de vez por SKU errado ou EAN ambiguo
      // ("informe o SKU certo") — e ate aqui nao havia onde informar. O relancamento aceita `sku` e `quantidade`
      // corrigidos, sob as MESMAS guardas de sempre: nada lancado ainda (estoque_produto_id vazio, checado acima) e
      // nenhuma operacao em andamento/incerta sem a marca conferida (checado acima). O que foi lancado de fato fica
      // gravado em estoque_sku/estoque_qtd, como ja era.
      const bodyL = corpo(req);
      let skuLancar = pedido.estoque_sku || pedido.sku;
      let qtdLancar = pedido.estoque_qtd ?? pedido.quantidade;
      if (bodyL.sku !== undefined && bodyL.sku !== null && bodyL.sku !== '') {
        if (typeof bodyL.sku !== 'string' || !bodyL.sku.trim() || bodyL.sku.trim().length > 80) return res.status(400).json({ ok: false, erro: 'sku corrigido invalido' });
        skuLancar = bodyL.sku.trim();
      }
      if (bodyL.quantidade !== undefined && bodyL.quantidade !== null && bodyL.quantidade !== '') {
        const qC = lerQuantidade(bodyL.quantidade);
        if (!qC.ok) return res.status(400).json({ ok: false, erro: qC.erro });
        qtdLancar = qC.valor;
      }
      const marca = novaMarca();
      // Codex #583 (2a rodada): o que vai ser tentado (SKU/quantidade, corrigidos ou nao) e gravado JUNTO da reserva.
      // Se a chamada ao Bling ficar incerta, o relancamento forcado (que so manda `forcar`) le estoque_sku/estoque_qtd
      // e repete a MESMA tentativa — antes caia de volta nos valores originais do pedido.
      let qRes = dbc.from(T_PED).update({ estoque_operacao: marca, estoque_sku: skuLancar, estoque_qtd: qtdLancar }).eq('id', req.params.id);
      qRes = pedido.estoque_operacao ? qRes.eq('estoque_operacao', pedido.estoque_operacao) : qRes.is('estoque_operacao', null);
      const rRes = await qRes.select('id');
      if (rRes.error && faltaColunaOperacao(rRes.error)) {
        return res.status(503).json({ ok: false, falta_coluna: true, sql: SQL_ESTOQUE_OPERACAO,
          erro: 'nao lancei: a tabela ' + T_PED + ' ainda nao tem onde registrar o lancamento (sem isso um 2o clique dobraria o estoque). Rode no Supabase: ' + SQL_ESTOQUE_OPERACAO });
      }
      if (rRes.error) throw new Error(rRes.error.message);
      if (!rRes.data || !rRes.data.length) {
        return res.status(409).json({ ok: false, erro: 'outro lancamento deste pedido comecou agora mesmo — atualize a pagina' });
      }
      const est = await entradaNoEstoque({
        sku: skuLancar,
        quantidade: qtdLancar,   // b715: sem `|| 1` — zero gravado e invalido, nao "um"; quem decide e a guarda de entradaNoEstoque
        observacao: 'Peca #' + pedido.defeito_id + ' recuperada - relancamento por ' + req.usuario,
      });
      const fim = await fecharReservaDeEstoque(dbc, req.params.id, marca, est, {
        estoque_sku: skuLancar,
        estoque_qtd: qtdLancar,
        estoque_em: new Date().toISOString(),
      });
      try {
        await dbc.from(T_COM).insert([{
          defeito_id: pedido.defeito_id,
          texto: est.ok
            ? 'Entrada no Bling (relancada): ' + est.quantidade + ' un. no deposito Geral'
              + (est.custo != null ? ' · custo R$ ' + Number(est.custo).toFixed(2).replace('.', ',') : ' · SEM custo (nao achei no cadastro)')
            : (est.naoAplicou === true ? 'Relancamento tambem falhou (' + est.erro + ')' : 'Relancamento INCERTO: ' + est.erro + ' — confira o estoque no Bling'),
          quem: req.usuario,
        }]);
      } catch (e) {}
      if (!est.ok && est.naoAplicou !== true) {
        return res.status(502).json({ ok: false, incerto: true, erro: est.erro + ' — o pedido ficou marcado "em andamento" pra nao dobrar', defeito_id: pedido.defeito_id });
      }
      res.json({ ok: !!est.ok, erro: est.ok ? null : est.erro, defeito_id: pedido.defeito_id,
        link: est.ok ? est.link : null, quantidade: est.quantidade || null,
        // Codex #583 - recusa DEFINITIVA (nada entrou): a tela pode oferecer a correcao do SKU/quantidade
        sku_tentado: est.ok ? undefined : skuLancar, corrigivel: est.ok ? undefined : true, candidatos: est.candidatos || undefined,
        aviso: est.ok && !fim.gravou ? 'lancou no Bling, mas nao consegui gravar a confirmacao no pedido — ficou marcado "em andamento"' : undefined });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  app.post('/api/defeitos/pedido/:id/decidir', requerLogin, async (req, res) => {
    const dbc = cli();
    if (!dbc) return erroSemBanco(res);
    const b = corpo(req);
    const acao = String(b.acao || '').trim();
    if (!['autorizar', 'recusar', 'concluir'].includes(acao)) {
      return res.status(400).json({ ok: false, erro: 'acao invalida' });
    }
    // autorizar/recusar e decisao do dono: exige admin
    if (acao !== 'concluir') {
      const ehAdmin = req.tipoUsuario === 'admin' || (typeof adminOk === 'function' && adminOk(req));
      if (!ehAdmin) return res.status(403).json({ ok: false, erro: 'so o admin autoriza ou recusa' });
    }
    // b712 (P1-04, auditoria do Codex 15/11) - A MAQUINA DE ESTADOS MORA NO SERVIDOR. Ate o b711 so o botao da tela
    // respeitava a ordem: a API deixava o estoquista mandar `concluir` num pedido PENDENTE (200, status concluido, a peca
    // sumia da fila sem o admin decidir) e deixava o admin AUTORIZAR DE NOVO um pedido ja autorizado/concluido — e cada
    // autorizacao de recuperada lanca entrada no Bling (a 1a metade do P1-03: estoque em dobro). Agora o update e
    // CONDICIONAL ao estado anterior (`in('status', DE[acao])`): se nenhuma linha mudou, nada mais acontece — nem Bling,
    // nem marcacao da peca, nem comentario — e a resposta diz de onde pra onde nao da.
    // (A291) ANTES de decidir, as retiradas que o pedido declara ficam gravadas: a peca saiu do doador quando o pedido foi
    // feito, autorize ou recuse. Sem conseguir anotar, a decisao NAO anda (nada muda, nem Bling) — tente de novo.
    if (acao !== 'concluir') {
      const lido = await dbc.from(T_PED).select('*').eq('id', req.params.id).limit(1);
      if (lido.error) return res.status(503).json({ ok: false, erro: 'nao consegui ler o pedido para conferir as retiradas — nada foi decidido, tente de novo' });
      const ped = (lido.data || [])[0];
      if (ped && ped.status === 'pendente') {
        const pend = await retiradasDoPedido(dbc, ped, ped.quem_pediu || req.usuario);
        if (pend.length) {
          return res.status(503).json({ ok: false, retiradas_pendentes: pend,
            erro: 'nao consegui anotar de qual peca com defeito saiu a parte (' + pend.map((x) => '#' + x.defeito_id + ': ' + x.peca).join(', ') + ') — nada foi decidido, tente de novo' });
        }
      }
    }
    const PARA = { autorizar: 'autorizado', recusar: 'recusado', concluir: 'concluido' };
    const DE = { autorizar: ['pendente'], recusar: ['pendente'], concluir: ['autorizado'] };
    const qtd = lerQuantidade(b.quantidade);   // b715 (P2-02): invalida = 400 antes de qualquer escrita
    if (!qtd.ok) return res.status(400).json({ ok: false, erro: qtd.erro });
    let descarteEmAndamento = null;   // (A289) a marca da janela do descarte, pra largar ate num erro
    try {
      const campos = {
        status: PARA[acao],
        quem_decidiu: req.usuario,
        decidido_em: new Date().toISOString(),
      };
      if (b.obs) campos.obs_admin = String(b.obs);
      // (PR #673 acerto, Codex) recusar um pedido pendente solta a marca da janela que ficou nele — senao a peca seguia travada
      // pro proximo pedido. A decisao que ainda estiver rodando perde a transicao (o pedido ja nao e pendente) e nao faz nada.
      if (acao === 'recusar') campos.estoque_operacao = null;
      // 16/12/2026 (auditoria do Codex A286: "A quantidade corrigida pelo administrador e ignorada ao recuperar uma peca"): a
      // quantidade que o admin CONFIRMOU vale sozinha — antes so era gravada junto de um SKU corrigido, e a entrada no Bling
      // levava a do pedido. Ela vai no pedido (estoque_qtd e quantidade), no historico e no unico POST de estoque.
      const qtdInformada = !(b.quantidade === undefined || b.quantidade === null || b.quantidade === '');
      if (acao === 'autorizar' && (b.sku || qtdInformada)) {
        if (b.sku) campos.estoque_sku = String(b.sku);
        if (qtdInformada) { campos.estoque_qtd = qtd.valor; campos.quantidade = qtd.valor; }   // (sem quantidade: a do pedido)
        campos.estoque_em = new Date().toISOString();
      }
      // b713 (P1-03) - autorizar uma RECUPERADA move estoque no Bling: a RESERVA (estoque_operacao = 'LANCANDO …') vem
      // ANTES da transicao — so quem reservou muda pendente→autorizado, e so ele lanca.
      // (A289, PR #673 — Codex) EM TRES TEMPOS, pra uma decisao recusada nunca ficar "autorizada":
      //   1. a JANELA: so a marca (LANCANDO na recuperada, DECIDINDO no descarte) no pedido ainda pendente e livre — o indice
      //      unico parcial por defeito_id deixa uma so por peca (a outra decisao da mesma peca: 409);
      //   2. o SALDO da peca, com o pedido ainda pendente: nao cabe → a marca sai e responde 409 (se nem a marca sair, 503 —
      //      o pedido continua PENDENTE e marcado: ninguem conclui nem lanca por ele);
      //   3. a TRANSICAO, condicionada a marca: a recuperada fica com ela (o Bling vem depois); o descarte a larga junto.
      let marcaReserva = null, marcaDescarte = null, pedidoAntes = null;
      if (acao === 'autorizar') {
        // Codex #584 (P2): `select('*')`, nunca nomear a coluna aqui — antes do SQL rodar, nomear `estoque_operacao` no
        // select derrubava TODA autorizacao (500), inclusive descarte; sem a coluna, o campo so vem undefined (= livre)
        // e quem acusa a falta e o update da recuperada, com o 503 e o SQL.
        const antes = await dbc.from(T_PED).select('*').eq('id', req.params.id).limit(1);
        if (antes.error) throw new Error(antes.error.message);
        const pAntes = (antes.data || [])[0];
        pedidoAntes = pAntes || null;
        // (PR #673 acerto) a marca VELHA num pedido ainda pendente (a decisao anterior nao conseguiu solta-la): retoma
        if (pAntes && pAntes.status === 'pendente' && pAntes.estoque_operacao && /^(LANCANDO|DECIDINDO) /.test(pAntes.estoque_operacao)) {
          const idade = idadeDaMarca(pAntes.estoque_operacao);
          if (idade != null && idade > JANELA_MARCA_MS) {
            const solta = await dbc.from(T_PED).update({ estoque_operacao: null }).eq('id', req.params.id).eq('status', 'pendente').eq('estoque_operacao', pAntes.estoque_operacao).select('id');
            if (!solta.error && (solta.data || []).length) pAntes.estoque_operacao = null;
          }
        }
        if (pAntes && pAntes.status === 'pendente' && pAntes.tipo === 'recuperado') {
          if (pAntes.estoque_operacao) {
            return res.status(409).json({ ok: false, incerto: true, erro: 'ja ha um lancamento de estoque em andamento (ou sem resposta) deste pedido — confira no Bling antes de decidir de novo', estoque_operacao: pAntes.estoque_operacao });
          }
          marcaReserva = novaMarca();
        } else if (pAntes && pAntes.status === 'pendente' && pAntes.defeito_id) {
          marcaDescarte = marcaDecisao();
        }
        const marca = marcaReserva || marcaDescarte;
        if (marca) {
          // 1. a janela
          const rl = await dbc.from(T_PED).update({ estoque_operacao: marca }).eq('id', req.params.id).eq('status', 'pendente').is('estoque_operacao', null).select('id');
          if (rl.error && violouUnico(rl.error)) {
            return res.status(409).json({ ok: false, ocupada: true, erro: 'outra decisao da peca #' + pAntes.defeito_id + ' esta em andamento (ou um lancamento dela ficou sem resposta do Bling) — confira e tente de novo' });
          }
          if (rl.error && faltaColunaOperacao(rl.error)) {
            if (marcaReserva) {
              return res.status(503).json({ ok: false, falta_coluna: true, sql: SQL_ESTOQUE_OPERACAO,
                erro: 'nao autorizei: a tabela ' + T_PED + ' ainda nao tem onde registrar o lancamento de estoque (sem isso uma repeticao dobraria o estoque). Rode no Supabase: ' + SQL_ESTOQUE_OPERACAO });
            }
            marcaDescarte = null;   // (Codex #584: o descarte nao depende da coluna) banco sem ela: decide como antes, sem a janela
          } else if (rl.error) throw new Error(rl.error.message);
          else if (!(rl.data || []).length) {
            return res.status(409).json({ ok: false, ocupada: true, erro: 'o pedido #' + req.params.id + ' mudou ou ja esta numa decisao em andamento — atualize a pagina' });
          } else {
            descarteEmAndamento = marca;   // (ate a transicao: um erro no meio solta a marca)
            // 2. o saldo da peca (as outras autorizadas/concluidas + esta) — com o pedido ainda pendente
            if (pAntes.defeito_id) {
              let sd = null;
              try { sd = await saldoDaFicha(dbc, pAntes.defeito_id, ['autorizado', 'concluido'], pAntes.id); }
              catch (e) { sd = { erro: String(e.message || e) }; }
              const esta = campos.quantidade || Number(pAntes.quantidade) || 1;
              if (!sd || sd.erro || sd.usado + esta > sd.total) {
                const solta = await dbc.from(T_PED).update({ estoque_operacao: null }).eq('id', req.params.id).eq('estoque_operacao', marca).select('id');
                descarteEmAndamento = null;
                if (solta.error || !(solta.data || []).length) {
                  return res.status(503).json({ ok: false, erro: 'nao autorizei (o saldo da peca #' + pAntes.defeito_id + ' nao comporta) e nao consegui soltar a marca do pedido — ele continua PENDENTE e travado; tente de novo' });
                }
                return res.status(409).json({ ok: false, saldo: sd && !sd.erro ? sd : undefined,
                  erro: !sd ? 'a peca #' + pAntes.defeito_id + ' nao foi encontrada — nao autorizei'
                    : sd.erro ? 'nao consegui conferir o saldo da peca #' + pAntes.defeito_id + ' (' + sd.erro + ') — nao autorizei; tente de novo'
                    : 'a peca #' + pAntes.defeito_id + ' tem ' + sd.total + ' unidade(s) e ' + sd.usado + ' ja foram autorizadas — esta (' + esta + ') nao cabe; nao autorizei' });
              }
            }
          }
        }
        // 3. a transicao: a recuperada mantem a marca (o Bling vem depois); o descarte a larga junto
        if (marcaReserva) campos.estoque_operacao = marcaReserva;
        if (marcaDescarte) campos.estoque_operacao = null;
      }
      let qT = dbc.from(T_PED).update(campos).eq('id', req.params.id).in('status', DE[acao]);
      if (marcaReserva || marcaDescarte) qT = qT.eq('estoque_operacao', marcaReserva || marcaDescarte);
      let r = await qT.select();   // b782 (T-02): sem .limit — PostgREST 12 recusa UPDATE com limit sem order (PGRST109); o filtro por id ja e unico
      if (r.error && acao === 'recusar' && faltaColunaOperacao(r.error)) {   // (banco sem a coluna: recusa como antes)
        delete campos.estoque_operacao;
        r = await dbc.from(T_PED).update(campos).eq('id', req.params.id).in('status', DE[acao]).select();
      }
      if (r.error) throw new Error(r.error.message);
      const pedido = (r.data || [])[0] || null;
      if (pedido) descarteEmAndamento = null;
      if (!pedido && descarteEmAndamento) {
        // (PR #673, Codex) a transicao perdeu (outro admin recusou no meio): a marca desta decisao sai — senao a peca ficava travada
        try { await dbc.from(T_PED).update({ estoque_operacao: null }).eq('id', req.params.id).eq('estoque_operacao', descarteEmAndamento); } catch (e) {}
        descarteEmAndamento = null;
      }
      if (!pedido) {
        // nada mudou: ou o pedido nao existe, ou nao estava no estado que esta acao exige
        const atual = await dbc.from(T_PED).select('id, status').eq('id', req.params.id).limit(1);
        if (atual.error) throw new Error(atual.error.message);
        const linha = (atual.data || [])[0];
        if (!linha) return res.status(404).json({ ok: false, erro: 'pedido nao encontrado' });
        return res.status(409).json({
          ok: false,
          erro: `nao da pra ${acao} um pedido ${linha.status}: ${acao} exige ${DE[acao].join(' ou ')}`,
          de: linha.status, para: PARA[acao], acao,
        });
      }

      // ═══════════════════════════════════════════════════════════════
      // b126 - AUTORIZOU: a peca SAI da vista do estoquista.
      // O combinado com o Diego: depois que ele autoriza, o estoquista
      // nao espera mais nada - ja guarda a peca boa no armazem (ou joga
      // fora, no descarte) e nao deve mais mexer naquele registro.
      // Marco o tipo, que e o que a lista usa pra esconder, e escrevo o
      // estado em caixa alta pra quem abrir a ficha entender na hora.
      // ═══════════════════════════════════════════════════════════════
      // b133 - autorizou uma RECUPERADA: lanca a entrada no Bling
      if (pedido && acao === 'autorizar' && pedido.tipo === 'recuperado' && marcaReserva) {
        const est = await entradaNoEstoque({
          sku: campos.estoque_sku || pedido.sku,
          quantidade: campos.estoque_qtd ?? pedido.quantidade,   // b715: sem `|| 1`
          observacao: 'Peca #' + pedido.defeito_id + ' recuperada - liberada por ' + req.usuario,
        });
        pedido.estoque_bling = est;
        // b713 (P1-03) - fecha a reserva conforme o que o Bling disse (confirmou / nao aplicou / incerto)
        const fim = await fecharReservaDeEstoque(dbc, req.params.id, marcaReserva, est);
        if (est.ok && est.produto_id) {
          pedido.estoque_produto_id = est.produto_id;
          pedido.status = 'concluido';   // v4.60 (= b164 da AMB) - lancou = CONCLUIU, sem "Feito"
          if (!fim.gravou) pedido.estoque_bling = Object.assign({}, est, { aviso: 'lancou no Bling, mas nao consegui gravar a confirmacao no pedido (' + (fim.erro || 'sem detalhe') + ') — o pedido ficou marcado "em andamento" pra ninguem lancar de novo' });
        } else if (est.naoAplicou !== true) {
          pedido.estoque_bling = Object.assign({}, est, { incerto: true, aviso: 'o pedido ficou marcado "em andamento": confira no Bling antes de relancar' });
        }
        pedido.estoque_operacao = est.ok ? 'LANCADO' : (est.naoAplicou === true && fim.liberou ? null : marcaReserva);
        try {
          await dbc.from(T_COM).insert([{
            defeito_id: pedido.defeito_id,
            texto: est.ok
              ? 'Entrada no Bling: ' + est.quantidade + ' un. no deposito Geral'
                + (est.custo != null ? ' · custo R$ ' + Number(est.custo).toFixed(2).replace('.', ',') : ' · SEM custo (nao achei no cadastro)')
              : (est.naoAplicou === true
                ? (est.inconclusivo ? 'Nada lancado no Bling: ' + est.erro + ' (relance pelo botao)' : 'NAO consegui lancar no Bling (' + est.erro + ') - lance a mao')
                : 'INCERTO: ' + est.erro + ' — confira o estoque no Bling antes de relancar'),
            quem: req.usuario,
          }]);
        } catch (e) {}
      }

      // 22/12/2026 (auditoria do Codex A290: "Recuperar parte de uma ficha encerra todas as unidades dela") - a ficha so e
      // FECHADA quando as saidas autorizadas somam todas as unidades dela. Com 3 pecas e 1 recuperada, as outras 2 seguem
      // com defeito: a linha nao muda (as abas e a ficha fazem a conta por unidade — lib/defeitos-unidades.js). Se a conta
      // nao puder ser lida, NAO fecho: fechar no escuro e o que escondia unidade; as abas seguem certas pelos pedidos.
      let fechaFicha = false;
      if (pedido && pedido.defeito_id && acao === 'autorizar') {
        try {
          const sdF = await saldoDaFicha(dbc, pedido.defeito_id, ['autorizado', 'concluido']);
          fechaFicha = !sdF || sdF.usado >= sdF.total;
        } catch (e) { console.log('[DEFEITOS] nao li o saldo da peca #' + pedido.defeito_id + ' — a ficha nao foi fechada: ' + String(e.message || e)); }
      }
      if (pedido && pedido.defeito_id && acao === 'autorizar' && fechaFicha) {
        const quando = diaBR(Date.now());
        const recuperada = pedido.tipo === 'recuperado';
        try {
          // b305 - ⚠️ `recuperado`/`descartado` TAMBEM nao passam no check.
          //
          // Mesma familia do `defeito_excluido`: o codigo LE esses tipos, a
          // tabela nao aceita GRAVAR. Aqui o efeito seria pior — o admin
          // autoriza a peca, o update falha calado (o catch abaixo engole), e
          // a peca fica ATIVA pra sempre: o galpao ve como pendente algo que
          // ja foi decidido.
          //
          // Entao tento o tipo e, se o check recusar, marco pelo `status`.
          //
          // b305 (revisao Codex #264) - ⚠️ NAO pode ser `status: 'concluido'`:
          // a peca ativa ja ESTA com status='concluido' (e o par que
          // /api/defeitos e /api/defeitos/por-sku tratam como disponivel
          // pra canibalizacao — server.js:3774/5514). Gravar o mesmo valor
          // de novo e NO-OP: a peca autorizada continuava aparecendo pro
          // estoquista como se ainda estivesse la, liberada pra retirar
          // peca de novo. Uso 'delivered' (sentinela livre da lista fechada,
          // sem outro uso na tabela `devolucoes`) pra sair de fato do par
          // que essas rotas conferem. A aba certa (recuperado/descartado)
          // continua vindo do pedido (porPedido, abaixo), que nao depende
          // do tipo/status desta linha — so precisa deixar de contar como
          // ATIVA/liberada.
          let rDec = await cli().from(T_DEV).update({
            tipo: recuperada ? 'recuperado' : 'descartado',
            estado_atual: recuperada
              ? 'RECUPERADA - liberada por ' + req.usuario + ' em ' + quando + '. Guarde no armazem; nao mexer mais.'
              : 'DESCARTE AUTORIZADO por ' + req.usuario + ' em ' + quando + '. Pode jogar fora.',
          }).eq('id', pedido.defeito_id);
          if (rDec.error && modelo.statusDecisaoFallback && /check constraint/.test(String(rDec.error.message || ''))) {
            await cli().from(T_DEV).update({
              status: modelo.statusDecisaoFallback,
              estado_atual: recuperada
                ? 'RECUPERADA - liberada por ' + req.usuario + ' em ' + quando
                : 'DESCARTE AUTORIZADO por ' + req.usuario + ' em ' + quando,
            }).eq('id', pedido.defeito_id);
            console.log('[DEFEITOS] decisao gravada via status (o tipo nao passa no check)');
          }
        } catch (e) { /* a decisao principal ja foi */ }
      }

      // deixa o rastro na ficha da peca
      if (pedido && pedido.defeito_id) {
        try {
          await dbc.from(T_COM).insert([{
            defeito_id: pedido.defeito_id,
            texto: 'Pedido #' + pedido.id + ' (' + pedido.tipo + ') -> ' + campos.status
              + (campos.estoque_qtd ? ' - lancado ' + campos.estoque_qtd + ' no estoque' : ''),
            quem: req.usuario,
          }]);
        } catch (e) { /* nao impede a decisao */ }
      }
      res.json({ ok: true, pedido });
    } catch (e) {
      if (descarteEmAndamento) { try { await dbc.from(T_PED).update({ estoque_operacao: null }).eq('id', req.params.id).eq('estoque_operacao', descarteEmAndamento); } catch (e2) {} }
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });
};
