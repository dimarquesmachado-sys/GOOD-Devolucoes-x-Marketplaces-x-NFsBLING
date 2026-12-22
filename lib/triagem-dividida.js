'use strict';
/* ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
   A DEVOLUÇÃO COM PEÇAS BOAS E COM DEFEITO, NA MESMA TRIAGEM (Norte do Codex 13/12 · passo 06 — GOOD, AMB, Girassol)

   O caso: voltam 3 peças e 1 tem defeito. O estoquista fazia "⚠️ Problema" com "Qtd c/ defeito = 1" e as 2 boas ficavam
   sem registro — pra NF sair certa eram DUAS triagens (repetindo a busca): uma vira a NF de entrada no depósito de
   DEFEITO, a outra no GERAL. O dono (13/12): "O q daria é pra ficar na mm tela e perguntar pro estoquista isso. E
   aproveitar a pesquisa ja feita."

   Agora o modal do Problema pergunta, POR PRODUTO, quantas das que voltaram estão BOAS (nada vem marcado como boa) e o
   servidor grava os DOIS registros numa chamada só, com a busca já feita:
     - "problema": só as peças com defeito (itens_devolvidos e defeito_qtd delas), com as fotos e o "onde vai guardar";
     - "aprovado": só as boas (itens_devolvidos delas), sem exigir fotos.
   Ligados pela coluna `grupo_triagem` (a mesma chave nos dois — sql/2026-12-13-grupo-triagem.sql). Cada item leva a
   condição: "bom" | "defeito". Os dois ou nenhum (UM insert com as duas linhas), e a resposta perdida não duplica: a
   tela manda a mesma chave no reenvio e o servidor devolve o que já gravou.

   Esta peça é a regra, igual pras 3 empresas; as rotas (server.js na GOOD, lib-AMB/compat-AMB.js na fábrica) gravam
   cada uma na sua tabela, do seu jeito.
     dividirItens(itens) → { ok, defeito, boas, qtdDefeito, qtdBoas } | { ok:false, status, erro }
     montarPar(dados, div) → { problema, aprovado } — os dados da triagem de cada um (o resto da busca vem igual)
     montarGrupo(dados, div) → { problemas: [{ dados, div }], aprovado } — (17/12, A302) UMA ficha por produto com defeito
     descricaoDasBoas(usuario, div, forcar) → o texto do card das boas
     chaveDoGrupo(valor) → a chave conferida, ou null
     colunaDoGrupoFalta(erro) → a tabela ainda não tem a coluna (o SQL não rodou)
     umaVezPorChave() → a porta: dois envios com a mesma chave AO MESMO TEMPO recebem a mesma resposta
     sondaDaColuna(consultar) → "a divisão está disponível?" (a tela pergunta antes de oferecer)
   ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

const COLUNA = 'grupo_triagem';
const falha = (erro) => ({ ok: false, status: 400, erro });
const soma = (lista) => lista.reduce((s, x) => s + x.qtd, 0);
function preco(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function dividirItens(itens) {
  if (!Array.isArray(itens) || !itens.length) return falha('a bipagem nao diz o que voltou: sem a lista nao da pra separar as boas — use o Problema de sempre');
  const defeito = [], boas = [];
  for (let i = 0; i < itens.length; i++) {
    const x = itens[i];
    if (!x || typeof x !== 'object') return falha('item ' + (i + 1) + ' da lista invalido');
    const qtd = Number(x.qtd), b = Number(x.boas === undefined || x.boas === null || x.boas === '' ? 0 : x.boas);
    const nome = x.sku || x.titulo || ('item ' + (i + 1));
    if (!Number.isInteger(qtd) || qtd < 1) return falha(nome + ': a quantidade que voltou e invalida');
    if (!Number.isInteger(b) || b < 0 || b > qtd) return falha(nome + ': as boas tem que ser um numero de 0 a ' + qtd);
    const base = { sku: x.sku || null, titulo: x.titulo || null };
    if (qtd - b > 0) defeito.push({ ...base, qtd: qtd - b, valor_unit: preco(x.valor_unit), condicao: 'defeito' });
    if (b > 0) boas.push({ ...base, qtd: b, valor_unit: preco(x.valor_unit), condicao: 'bom' });
  }
  if (!boas.length) return falha('nenhuma peca boa: e o Problema de sempre');
  if (!defeito.length) return falha('todas as pecas estao boas: use o ✅ Incluir estoque');
  return { ok: true, defeito, boas, qtdDefeito: soma(defeito), qtdBoas: soma(boas) };
}

// o rotulo de cada registro e o 1o item dele (como a triagem de sempre faz com o 1o bipado); o preco da linha e o do
// item — o da busca so quando e o mesmo produto (nunca o preco de outro)
function linhaDos(itens, qtd, dados) {
  const p = itens[0];
  const mesmo = String(p.sku || '') !== '' && String(p.sku) === String(dados.produto_sku || '');
  return {
    produto_sku: p.sku || null,
    produto_titulo: p.titulo || (mesmo ? dados.produto_titulo || null : null),
    produto_qtd: qtd,
    produto_valor_unit: p.valor_unit !== null ? p.valor_unit : (mesmo ? preco(dados.produto_valor_unit) : null),
    itens_devolvidos: itens,
  };
}

function montarPar(dados, div) {
  const d = dados || {};
  const problema = Object.assign({}, d, linhaDos(div.defeito, div.qtdDefeito, d), { defeito_qtd: div.qtdDefeito });
  const aprovado = Object.assign({}, d, linhaDos(div.boas, div.qtdBoas, d), {
    fotos: [], problema_fotos: null, sem_fotos: false, localizacao: null, defeito_qtd: null, descricao: null, problema_descricao: null,
  });
  return { problema, aprovado };
}

// 17/12/2026 (auditoria do Codex A302: "Dois produtos com defeito viram uma ficha e uma etiqueta do primeiro SKU"; o dono:
// "Uma ficha por produto"): o lado do DEFEITO vira UM registro por produto com defeito — cada um com o SKU, a quantidade e a
// lista dele (A com uma boa e uma defeituosa + B com uma defeituosa = ficha A×1, ficha B×1, e o card das boas A×1). Antes
// era um registro so com o SKU do primeiro e o total (A×2). Todos no mesmo `grupo_triagem`: a devolucao continua UMA (o
// relatorio conta o grupo como uma; cada card gera a NF dele, como o par sempre gerou).
//   → { problemas: [{ dados, div }], aprovado } — `div` de cada problema e o pedaco dele (qtdDefeito do produto; as boas
//     e quantas outras fichas o grupo tem, pra descricao)
function montarGrupo(dados, div) {
  const d = dados || {};
  const n = div.defeito.length;
  const problemas = div.defeito.map((item) => {
    const daFicha = { qtdDefeito: item.qtd, qtdBoas: div.qtdBoas, outrasFichas: n - 1 };
    return { dados: Object.assign({}, d, linhaDos([item], item.qtd, d), { defeito_qtd: item.qtd }), div: daFicha };
  });
  const aprovado = Object.assign({}, d, linhaDos(div.boas, div.qtdBoas, d), {
    fotos: [], problema_fotos: null, sem_fotos: false, localizacao: null, defeito_qtd: null, descricao: null, problema_descricao: null,
  });
  return { problemas, aprovado };
}

function descricaoDasBoas(usuario, div, forcar) {
  return (forcar ? '[RE-BIPE] ' : '') + 'Aprovado por ' + usuario + ' [bipagem OK] [DIVIDIDA: ' + div.qtdBoas + ' boa(s) aqui; '
    + div.qtdDefeito + ' com defeito no card de problema]';
}

// o card do defeito tambem carrega a marca: o painel so libera "emitir direto" quando a NF volta INTEIRA, e a dividida
// nunca volta inteira num card so (sem a lista da NF enriquecida, a marca e o unico sinal de parcial)
function descricaoDoDefeito(base, div) {
  const outras = Number(div.outrasFichas) > 0 ? '; mais ' + div.outrasFichas + ' ficha(s) de defeito deste pacote' : '';   // (A302)
  return (String(base || '').trim() + ' [DIVIDIDA: ' + div.qtdDefeito + ' com defeito aqui; ' + div.qtdBoas + ' boa(s) no card aprovado' + outras + ']').trim();
}

// ═══ 22/12/2026 — auditoria do Codex A304: "A resposta perdida pode duplicar a divisao ou confirmar uma divisao diferente" ═══
// A mesma chave de novo devolvia "ja gravado" bastando existir UMA linha com ela — sem olhar o conteudo nem se o grupo
// estava inteiro: com as quantidades alteradas confirmava o par antigo; depois de uma parte excluida seguia positivo; e
// na fabrica, que achava as partes pelo `status`, bastava CONCLUIR os cards pro reenvio devolver os ids vazios com ok.
// Agora cada parte e reconhecida pelo que ela E — a condicao e os itens gravados nela (itens_devolvidos), que nao mudam
// quando o card e concluido — e o reenvio so e "o mesmo" se o conteudo bate e o grupo esta completo.
//   assinatura de uma parte: 'defeito:SKU×2' · 'bom:SKU-A×1+SKU-B×3'
const ehNumero = (v) => /^\d+$/.test(String(v));
const ordemDeId = (a, b) => (ehNumero(a) && ehNumero(b) ? Number(a) - Number(b) : String(a).localeCompare(String(b)));
const assinar = (cond, itens) => cond + ':' + itens.map((x) => String(x.sku || x.titulo || '?') + '×' + (Number(x.qtd) || 0)).sort().join('+');
function assinaturasDaDivisao(div) {
  return div.defeito.map((item) => assinar('defeito', [item])).concat([assinar('bom', div.boas)]).sort();   // (A302) uma ficha por produto com defeito
}
function assinaturaDaLinha(linha) {
  let itens = linha && linha.itens_devolvidos;
  if (typeof itens === 'string') { try { itens = JSON.parse(itens); } catch (e) { itens = null; } }
  if (!Array.isArray(itens) || !itens.length) return null;
  const cond = itens[0] && itens[0].condicao;
  if ((cond !== 'defeito' && cond !== 'bom') || itens.some((x) => !x || x.condicao !== cond)) return null;
  return assinar(cond, itens);
}
/**
 * O que ja esta gravado com esta chave × o que o reenvio esta pedindo.
 *   linhas     = os registros do grupo (id, itens_devolvidos e as marcas de exclusao)
 *   ehExcluida = (linha) => o registro foi excluido (nao conta como parte viva)
 * → { situacao: 'identico' | 'incompleto' | 'divergente', problemas: [linha], aprovado: linha|null, gravado: [assinatura], pedido: [assinatura] }
 */
function conferirGravado(linhas, div, ehExcluida) {
  const vivas = (linhas || []).filter((l) => !(typeof ehExcluida === 'function' && ehExcluida(l)));
  const partes = vivas.map((l) => ({ linha: l, sig: assinaturaDaLinha(l) }));
  const gravado = partes.map((x) => x.sig || 'desconhecida').sort();
  const pedido = assinaturasDaDivisao(div);
  const resto = pedido.slice(); let cabe = true;
  for (const g of gravado) { const i = resto.indexOf(g); if (i < 0) { cabe = false; break; } resto.splice(i, 1); }
  const situacao = !cabe ? 'divergente' : (resto.length ? 'incompleto' : 'identico');
  const porId = (a, b) => ordemDeId(a.id, b.id);
  return { situacao, gravado, pedido,
    problemas: partes.filter((x) => x.sig && x.sig.indexOf('defeito:') === 0).map((x) => x.linha).sort(porId),
    aprovado: (partes.find((x) => x.sig && x.sig.indexOf('bom:') === 0) || {}).linha || null };
}
/** A resposta do reenvio que NAO e o mesmo (409): o que dizer ao estoquista, com os cards pra conferir. */
function recusaDoReenvio(conf, linhas) {
  const ids = (linhas || []).map((l) => '#' + l.id).join(', ');
  if (conf.situacao === 'incompleto') {
    return { ok: false, grupo_incompleto: true,
      erro: 'esta divisao ja foi gravada antes, mas hoje falta uma parte dela (gravado agora: ' + (conf.gravado.join(' · ') || 'nada') + ') — NAO gravei de novo. Confira os cards ' + ids + ' no painel; se for pra triar de novo, feche e abra o Problema outra vez.' };
  }
  return { ok: false, grupo_divergente: true,
    erro: 'esta divisao ja foi gravada com OUTRAS quantidades (gravado: ' + conf.gravado.join(' · ') + '; agora: ' + conf.pedido.join(' · ') + ') — NADA foi alterado. Confira os cards ' + ids + ' no painel; se for pra triar de novo, feche e abra o Problema outra vez.' };
}
/**
 * DOIS PROCESSOS, A MESMA CHAVE (A304): os dois consultam "ja tem?" antes de qualquer um gravar e os dois inserem — a
 * porta `umaVezPorChave` so vale dentro de um processo. Depois de gravar, quem nao foi o primeiro se retira: do grupo
 * fica o conjunto de MENOR id; o outro apaga as proprias linhas e responde com as do primeiro.
 *   meus  = as linhas que ESTE envio acabou de gravar · todas = tudo o que ha no banco com a chave
 * → { perdi: boolean, deles: [linha] }
 */
function quemGravouPrimeiro(meus, todas) {
  const meusIds = new Set((meus || []).map((l) => String(l.id)));
  const deles = (todas || []).filter((l) => !meusIds.has(String(l.id)));
  if (!deles.length) return { perdi: false, deles: [] };
  // "primeiro" = quem COMECOU a gravar antes (a data de criacao da linha — a hora em que o insert comecou; as linhas de um
  // envio tem a mesma) e, no empate, o menor id. (PR #700) So o id nao serve: na GOOD ele e um uuid ao acaso, e o processo
  // que gravou DEPOIS podia sair "primeiro" — o outro ja tinha respondido sem ve-lo e ficavam as quatro linhas. Quem grava
  // depois sempre enxerga quem gravou antes; com a data, e ele que recua. (O caso que sobra — comecar depois e terminar
  // antes — so o indice do banco fecha: sql/2026-12-22-grupo-triagem-boas-unica.sql.)
  const quando = (l) => String(l.created_at || l.criado_em || '');
  const ordem = (a, b) => (quando(a) < quando(b) ? -1 : (quando(a) > quando(b) ? 1 : ordemDeId(a.id, b.id)));
  const primeiraDe = (lista) => lista.slice().sort(ordem)[0];
  // (PR #700, P2) com 3+ envios `deles` junta lotes inteiros; devolve UM lote COMPLETO: o do envio que veio primeiro. As linhas
  // de um envio tem a mesma data (e um insert so), entao o lote e o grupo dessa data — com as assinaturas repetidas (duas
  // fichas de defeito do mesmo SKU e qtd) como estao. Sem data nas linhas, so resta separar uma por assinatura.
  const ordenadas = deles.slice().sort(ordem);
  let umLote;
  if (quando(ordenadas[0])) {
    umLote = ordenadas.filter((l) => quando(l) === quando(ordenadas[0]));
  } else {
    const vistas = new Set(); umLote = [];
    for (const l of ordenadas) {
      const sig = assinaturaDaLinha(l);
      if (sig) { if (vistas.has(sig)) continue; vistas.add(sig); }
      umLote.push(l);
    }
  }
  return { perdi: ordem(primeiraDe(deles), primeiraDe(meus)) < 0, deles: umLote };
}
/** O insert do grupo bateu no indice unico do card das BOAS (sql/2026-12-22-grupo-triagem-boas-unica.sql): outro envio gravou antes.
 *  (PR #700) O indice e so do card das boas — toda divisao tem exatamente um. Um indice por parte (condicao + SKU) barrava a
 *  divisao legitima com o MESMO SKU em duas linhas da nota (duas fichas de defeito do mesmo produto). */
const grupoJaGravadoPorOutro = (erro) => !!erro && String(erro.code || '') === '23505' && /grupo_boas/.test(String(erro.message || erro.details || erro.erro || ''));

function chaveDoGrupo(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/.test(s) ? s : null;
}

function colunaDoGrupoFalta(erro) {
  const m = String((erro && (erro.message || erro.erro || erro)) || '');
  return m.indexOf(COLUNA) !== -1 && /column|does not exist|schema cache|Could not find/i.test(m);
}

function umaVezPorChave() {
  const emVoo = new Map();
  return async function umaVez(chave, fn) {
    if (emVoo.has(chave)) return emVoo.get(chave);
    const p = Promise.resolve().then(fn);
    emVoo.set(chave, p);
    try { return await p; } finally { emVoo.delete(chave); }
  };
}

// a tela pergunta "da pra dividir?" antes de oferecer. Sim fica guardado; nao, so por um minuto (rodou o SQL, ja vale)
function sondaDaColuna(consultar, msNegativo) {
  let sim = false, naoAte = 0, motivo = null;
  const ttl = Number.isFinite(msNegativo) ? msNegativo : 60000;
  return async function disponivel() {
    if (sim) return { disponivel: true };
    if (Date.now() < naoAte) return { disponivel: false, motivo };
    let erro = null;
    try { const r = await consultar(); erro = r && r.error ? r.error : null; } catch (e) { erro = e; }
    if (!erro) { sim = true; return { disponivel: true }; }
    if (colunaDoGrupoFalta(erro)) {
      motivo = 'falta a coluna grupo_triagem — rode o sql/2026-12-13-grupo-triagem.sql';
      naoAte = Date.now() + ttl;
      return { disponivel: false, motivo };
    }
    // nao sei != nao existe: erro de rede/banco nao guarda o "nao" — a proxima pergunta tenta de novo
    return { disponivel: false, motivo: 'nao deu pra conferir agora: ' + String(erro.message || erro).slice(0, 120) };
  };
}

module.exports = { grupoJaGravadoPorOutro, conferirGravado, recusaDoReenvio, quemGravouPrimeiro, assinaturaDaLinha, COLUNA, dividirItens, montarPar, montarGrupo, descricaoDasBoas, descricaoDoDefeito, chaveDoGrupo, colunaDoGrupoFalta, umaVezPorChave, sondaDaColuna };
