'use strict';
// lib/nf-devolucao-cabe.js — ESTA NF DE DEVOLUCAO COBRE ESTE CARD? (02/01/2027 — auditoria do GPT, 5.2 item 3)
//
// O caso: vendeu 5, ja voltou 1 (com nota), chegam mais 3. O Bling so gera pelo app a PRIMEIRA devolucao de cada venda; na segunda a extensao
// recusa ("ja possui devolucao"), e o painel entende "a nota existe, o card ficou orfao": procura a nota que cita a venda, acha a da PRIMEIRA
// devolucao, liga e conclui. As 3 pecas que chegaram ficavam sem nota nenhuma, com o card dado como resolvido.
//
// A mesma nota em varios cards da mesma venda continua valendo quando ela COBRE todos (a triagem dividida em boa e defeito, duas caixas com uma nota
// so). Quem decide e a conta das PECAS: as da nota × as dos outros cards que ja estao nela + as deste.
//
//   conferir({ card, nota, outros, daVenda? }) → { cabe: true, exata } | { cabe: false, motivo, outros: [ids], venda, naNota, antes, agora, sobra }
//     card, outros, daVenda  as linhas da tabela (outros = cards ja ligados a ESTA nota; daVenda = todos os da mesma venda, so pra conta do que sobra)
//     nota    o detalhe do Bling ({ itens: [{ codigo, quantidade }] })
//     exata   a conta fecha certinho (com mais de uma nota que serve, e a preferida)
//     motivo  'faltam_pecas' | 'outro_produto' | 'nao_sei' (outro card ja usa a nota, ela nao e a da venda inteira e falta quantidade pra conta)
//   null = nao sei, nunca zero. Sem outro card na nota e sem como contar: cabe, como era.
//   explicar(resultado, numero) → o texto pro dono
const { marcadoExcluido } = require('./defeito-excluido');
const marcadoresEstornada = require('./marcadores-estornada');

const txt = (v) => String(v == null ? '' : v).trim();
const skuDe = (v) => txt(v).toUpperCase();
const PARTE = /-PARTE\d+$/;   // o volume 2 em diante do mesmo produto (docs/PRODUTO-VOLUMES.md): nao e outra peca
const milesimos = (n) => Math.round(n * 1000) / 1000;

/* soma uma lista de itens; linha sem quantidade = nao sei */
function somar(lista, campoSku, camposQtd) {
  if (!Array.isArray(lista) || !lista.length) return null;
  let total = 0;
  for (const i of lista) {
    if (!i || typeof i !== 'object') return null;
    if (PARTE.test(skuDe(i[campoSku]))) continue;
    const q = Number(camposQtd.map((c) => i[c]).find((v) => v != null && v !== ''));
    if (!Number.isFinite(q) || q <= 0) return null;
    total += q;
  }
  return total > 0 ? milesimos(total) : null;
}
const ehDivergente = (d) => [d.tipo, d.status].some((v) => txt(v).toLowerCase() === 'divergente');
const pecasDaNota = (nota) => somar(nota && nota.itens, 'codigo', ['quantidade']);
const pecasDaVenda = (d) => somar(d && d.nf_itens, 'sku', ['quantidade', 'qtd']);
/* quantas pecas voltaram neste card. Sem a lista do bipe, o `produto_qtd` e o da VENDA (A306), nao o que voltou: so vale na venda de uma peca */
function pecasDoCard(d) {
  const lista = somar(d.itens_devolvidos, 'sku', ['qtd']);
  if (lista !== null) return lista;
  return pecasDaVenda(d) === 1 ? 1 : null;
}
/* o mesmo pacote triado de novo ("Triar mesmo assim"): nao sao pecas a mais. Os dois cards da triagem DIVIDIDA tem o mesmo pacote e somam */
function mesmaCaixa(a, b) {
  const g = txt(a.grupo_triagem);
  if (g && g === txt(b.grupo_triagem)) return false;
  return ['tracking', 'shipment_id'].some((c) => txt(a[c]) && txt(a[c]).toUpperCase() === txt(b[c]).toUpperCase());
}
/* conta como peca que ja voltou: nao e o proprio, nao foi excluido, nao e a estornada sem retorno (a nota dela e a das pecas que chegam depois) */
const contaParaOCard = (card) => (d) => d && String(d.id) !== String(card.id) && !marcadoExcluido(d)
  && !txt(d.problema_descricao).includes(marcadoresEstornada.TAG) && !mesmaCaixa(card, d);
const somarCards = (lista) => lista.reduce((t, d) => { const q = pecasDoCard(d); return t === null || q === null ? null : milesimos(t + q); }, 0);

/* a nota e so de OUTRO produto desta venda: cabe na conta, mas nao e a devolucao deste card */
function ehDeOutroProduto(card, nota) {
  if (ehDivergente(card) || !Array.isArray(card.itens_devolvidos) || !card.itens_devolvidos.length || !Array.isArray(card.nf_itens)) return false;
  const limpa = (s) => skuDe(s).replace(PARTE, '');
  const meus = new Set(card.itens_devolvidos.map((i) => limpa(i && i.sku)).filter(Boolean)), daVenda = new Set(card.nf_itens.map((i) => limpa(i && i.sku)).filter(Boolean));
  const daNota = (Array.isArray(nota && nota.itens) ? nota.itens : []).map((i) => limpa(i && i.codigo)).filter(Boolean);
  return meus.size > 0 && daNota.length > 0 && daNota.every((s) => daVenda.has(s) && !meus.has(s));
}

/* card de OUTRA venda na mesma nota e engano, nao divisao: quem recusa e o cardDeOutraVendaComANF, com a mensagem dele */
const chave = (d) => txt(d && d.nf_chave).replace(/\D/g, '');
const deOutraVenda = (a, b) => chave(a).length === 44 && chave(b).length === 44 && chave(a) !== chave(b);

function conferir({ card, nota, outros, daVenda }) {
  const jaNela = (outros || []).filter((d) => contaParaOCard(card)(d) && !deOutraVenda(card, d));
  const venda = [card, ...jaNela, ...(daVenda || [])].map(pecasDaVenda).find((v) => v !== null) || null;   // a lista da venda pode estar so no card irmao
  const naNota = pecasDaNota(nota), agora = pecasDoCard(card), antes = somarCards(jaNela);
  const voltouAntes = daVenda ? somarCards(daVenda.filter(contaParaOCard(card))) : null;
  const nao = (motivo) => ({ cabe: false, motivo, outros: jaNela.map((d) => String(d.id)), venda, naNota, antes, agora,
    sobra: venda !== null && agora !== null && voltouAntes !== null ? Math.max(0, milesimos(venda - agora - Math.max(voltouAntes, naNota || 0))) : null });
  if (ehDeOutroProduto(card, nota)) return nao('outro_produto');
  if (naNota !== null && venda !== null && naNota >= venda) return { cabe: true, exata: true };   // a nota devolveu a venda inteira: cobre todo card dela
  if (naNota !== null && agora !== null && antes !== null) { const usadas = milesimos(antes + agora); return usadas <= naNota ? { cabe: true, exata: usadas === naNota } : nao('faltam_pecas'); }
  return jaNela.length ? nao('nao_sei') : { cabe: true, exata: false };
}

const pecas = (n) => String(n).replace('.', ',') + (n === 1 ? ' peça' : ' peças');
function explicar(r, numero) {
  const quem = r.outros.length ? 'já é do card #' + r.outros.join(', #') : '';
  const porque = r.motivo === 'outro_produto' ? 'ela é de outro produto da mesma venda'
    : r.motivo === 'nao_sei' ? 'ela ' + quem + ', não é da venda inteira, e falta a contagem das peças pra eu saber se cobre este também'
      : 'ela devolveu ' + pecas(r.naNota) + (quem ? ', ' + quem : '') + ', e neste card voltaram ' + pecas(r.agora);
  return 'Esta venda já tem a NF de devolução ' + (numero || '?') + ', mas ela não cobre este card: ' + porque + '.'
    + (r.sobra !== null && r.venda !== null ? ' A venda foi de ' + pecas(r.venda) + '; contando este card, ainda podem voltar ' + pecas(r.sobra) + '.' : '')
    + (r.motivo === 'nao_sei' ? ' NÃO liguei nem concluí o card. Abra a nota no Bling e confira: se ela tem também as peças deste card, pode marcar o card como concluído; se não tem,' : ' NÃO liguei nem concluí o card.')
    + (r.motivo === 'nao_sei' ? ' faça' : ' Faça') + ' no Bling a nota de devolução só das peças deste card e clique em Gerar NF de novo: o app acha a nota nova e liga.';
}

module.exports = { conferir, explicar, pecasDoCard, pecasDaNota, pecasDaVenda };
