'use strict';
// lib/nf-devolucao-cabe.js — ESTA NF DE DEVOLUCAO COBRE ESTE CARD? (02/01/2027 — auditoria do GPT, 5.2 item 3)
//
// O caso: vendeu 5, ja voltou 1 (com nota), chegam mais 3. O Bling so gera pelo app a PRIMEIRA devolucao de cada venda; na segunda a extensao
// recusa ("ja possui devolucao"), e o painel entende "a nota existe, o card ficou orfao": procura a nota que cita a venda, acha a da PRIMEIRA
// devolucao, liga e conclui. As 3 pecas que chegaram ficavam sem nota nenhuma, com o card dado como resolvido.
//
// A mesma nota em varios cards da mesma venda continua valendo quando ela COBRE todos (a triagem dividida em boa e defeito, duas caixas com uma nota
// so). Quem decide e a conta das PECAS, produto por produto: as da nota × as dos outros cards que ja estao nela + as deste.
//
//   conferir({ card, nota, outros, daVenda? }) → { cabe: true, exata } | { cabe: false, motivo, mesmo_pacote?, falta: [{ sku, pecas }], outros: [ids], venda, naNota, antes, agora, sobra }
//     card, outros, daVenda  as linhas da tabela (outros = cards ja ligados a ESTA nota; daVenda = todos os da mesma venda, so pra conta do que sobra)
//     nota    o detalhe do Bling ({ itens: [{ codigo, quantidade }] })
//     exata   a conta fecha certinho (com mais de uma nota que serve, e a preferida)
//     motivo  'faltam_pecas' | 'outro_produto' | 'nao_sei' (outro card ja usa a nota, ela nao e a da venda inteira e falta quantidade pra conta)
//   null = nao sei, nunca zero. Sem outro card na nota e sem como contar: cabe, como era.
//   explicar(resultado, numero) → o texto pro dono
const { marcadoExcluido } = require('./defeito-excluido');
const marcadoresEstornada = require('./marcadores-estornada');

const txt = (v) => String(v == null ? '' : v).trim();
const PARTE = /-PARTE\d+$/;   // o volume 2 em diante do mesmo produto (docs/PRODUTO-VOLUMES.md)
const skuDe = (v) => txt(v).toUpperCase();
const milesimos = (n) => Math.round(n * 1000) / 1000;
const total = (m) => milesimos([...m.values()].reduce((t, q) => t + q, 0));
const somaEm = (m, sku, q) => m.set(sku, milesimos((m.get(sku) || 0) + q));

/* lista de itens → Map(sku → pecas); linha sem quantidade = nao sei (null) */
function contar(lista, campoSku, camposQtd, pula) {
  if (!Array.isArray(lista)) return null;
  const m = new Map();
  for (const i of lista) {
    if (!i || typeof i !== 'object') return null;
    const sku = skuDe(i[campoSku]);
    if (pula && pula(sku)) continue;
    const q = Number(camposQtd.map((c) => i[c]).find((v) => v != null && v !== ''));
    if (!Number.isFinite(q) || q <= 0) return null;
    somaEm(m, sku, q);
  }
  return m.size ? m : null;
}
const ehDivergente = (d) => [d.tipo, d.status].some((v) => txt(v).toLowerCase() === 'divergente');
const pecasDaNota = (nota) => contar(nota && nota.itens, 'codigo', ['quantidade']);
const pecasDaVenda = (d) => contar(d && d.nf_itens, 'sku', ['quantidade', 'qtd']);
/* o que voltou neste card, pelos produtos da VENDA. Sem a lista do bipe, o `produto_qtd` e o da venda (A306), nao o que voltou: so vale na venda de uma
   peca. O divergente trouxe outro produto no lugar: nao da pra dizer qual da venda ele e ('' = so o total) */
function pecasDoCard(d, venda) {
  /* a caixa 2 de um produto de N volumes nao e outra peca — so quando a venda (ou, sem ela, a lista) tem o produto e nao tem este codigo: existe SKU de
     verdade que termina em -parteN (Codex #770) */
  const lista = Array.isArray(d.itens_devolvidos) ? d.itens_devolvidos.map((i) => skuDe(i && i.sku)) : [], tem = (k) => (venda ? venda.has(k) : lista.includes(k));
  const ehVolume = (sku) => PARTE.test(sku) && tem(sku.replace(PARTE, '')) && !(venda && venda.has(sku));
  const m = contar(d.itens_devolvidos, 'sku', ['qtd'], ehVolume);
  if (!m) return venda && total(venda) === 1 ? new Map(venda) : null;
  return ehDivergente(d) ? new Map([['', total(m)]]) : m;
}

/* O PACOTE. Os cards da triagem DIVIDIDA (mesmo grupo) somam sempre. O mesmo pacote triado de novo ("Triar mesmo assim") nao sao pecas a mais, mas nada no
   card PROVA isso: o `shipment_id` pode ser o envio de ida ou a chave da venda, iguais em duas devolucoes de verdade, e a GOOD nao guarda o rastreio da
   volta (Codex #770). Por isso a conta soma tudo; `juntando` refaz como se fosse o mesmo pacote, so pra saber se e essa a duvida */
const doPacote = (d) => ['tracking', 'shipment_id'].map((c) => txt(d[c]).toUpperCase()).filter(Boolean);
const parecemOMesmo = (a, b) => doPacote(a).some((p) => doPacote(b).includes(p));
const grupoDe = (d) => txt(d.grupo_triagem) || 'card ' + d.id;
function somarCards(lista, venda, juntando) {
  const soma = new Map(), entra = (ms) => { for (const m of ms) for (const [sku, q] of m) somaEm(soma, sku, q); };
  if (!juntando) { const ms = lista.map((d) => pecasDoCard(d, venda)); if (!ms.every(Boolean)) return null; entra(ms); return soma; }
  const pacotes = [];
  for (const d of lista) {
    const juntos = pacotes.filter((p) => p.some((x) => grupoDe(x) === grupoDe(d) || parecemOMesmo(x, d)));
    for (const p of juntos) pacotes.splice(pacotes.indexOf(p), 1);
    pacotes.push([].concat(...juntos, d));
  }
  const quando = (d) => txt(d.created_at || d.criado_em);
  for (const p of pacotes) {   // de cada pacote, a triagem mais nova (so se chega aqui com todas contadas)
    const triagens = new Map();
    for (const d of p) triagens.set(grupoDe(d), (triagens.get(grupoDe(d)) || []).concat(d));
    const contadas = [...triagens.values()].map((t) => ({ em: t.map(quando).sort().pop(), pecas: t.map((d) => pecasDoCard(d, venda)) })).sort((a, b) => b.em.localeCompare(a.em));
    entra(contadas[0].pecas);
  }
  return soma;
}
/* conta como peca que ja voltou: nao e o proprio, nao foi excluido, nao e a estornada sem retorno (a nota dela e a
   das pecas que chegam depois) */
const contaParaOCard = (card) => (d) => d && String(d.id) !== String(card.id) && !marcadoExcluido(d)
  && !txt(d.problema_descricao).includes(marcadoresEstornada.TAG);
/* card de OUTRA venda na mesma nota e engano, nao divisao: quem recusa e o cardDeOutraVendaComANF, com a mensagem dele */
const chave = (d) => txt(d && d.nf_chave).replace(/\D/g, '');
const deOutraVenda = (a, b) => chave(a).length === 44 && chave(b).length === 44 && chave(a) !== chave(b);

function conferir(o) {
  const r = calcular(o, false);
  if (r.cabe || r.motivo === 'nao_sei') return r;
  // nao cabe somando tudo, mas caberia se algum fosse o mesmo pacote triado de novo: quem sabe e a pessoa
  return calcular(o, true).cabe ? Object.assign(r, { motivo: 'nao_sei', mesmo_pacote: true, sobra: null }) : r;
}
function calcular({ card, nota, outros, daVenda }, juntando) {
  const jaNela = (outros || []).filter((d) => contaParaOCard(card)(d) && !deOutraVenda(card, d) && !(juntando && grupoDe(card) !== grupoDe(d) && parecemOMesmo(card, d)));
  const venda = [card, ...jaNela, ...(daVenda || [])].map(pecasDaVenda).find(Boolean) || null;   // a lista da venda pode estar so no card irmao
  const naNota = pecasDaNota(nota), agora = pecasDoCard(card, venda), antes = somarCards(jaNela, venda, juntando);
  const voltouAntes = daVenda && !juntando ? somarCards(daVenda.filter(contaParaOCard(card)), venda) : null;
  /* por PRODUTO quando os nomes sao os da venda nos tres lados; com nome que ela nao conhece (SKU renomeado no Bling, divergente), so pelo total */
  const daVendaSo = (m) => !!(venda && m) && [...m.keys()].every((k) => venda.has(k)), porProduto = [naNota, agora, antes].every(daVendaSo);
  const so = (m) => (m && !porProduto ? new Map([['', total(m)]]) : m), de = (m, k) => m.get(k) || 0;
  const N = so(naNota), A = so(agora), J = so(antes), n = (m) => (m ? total(m) : null);
  const nao = (motivo, falta) => ({ cabe: false, motivo, falta: falta || [], outros: jaNela.map((d) => String(d.id)), venda: n(venda), naNota: n(naNota), antes: n(antes), agora: n(agora),
    sobra: venda && agora && voltouAntes ? Math.max(0, milesimos(total(venda) - total(agora) - Math.max(total(voltouAntes), n(naNota) || 0))) : null });
  const inteira = naNota && venda && (daVendaSo(naNota) ? [...venda].every(([k, q]) => de(naNota, k) >= q) : total(naNota) >= total(venda));
  if (inteira) return { cabe: true, exata: true };   // a nota devolveu a venda inteira: cobre todo card dela
  if (N && A && J) {
    const usadas = (k) => milesimos(de(J, k) + de(A, k));
    const falta = [...A.keys()].filter((k) => usadas(k) > de(N, k)).map((k) => ({ sku: k, pecas: milesimos(usadas(k) - de(N, k)) }));
    if (falta.length) return nao([...A.keys()].every((k) => !N.has(k)) ? 'outro_produto' : 'faltam_pecas', porProduto && venda.size > 1 ? falta : []);
    return { cabe: true, exata: [...new Set([...N.keys(), ...A.keys(), ...J.keys()])].every((k) => usadas(k) === de(N, k)) };
  }
  return jaNela.length ? nao('nao_sei') : { cabe: true, exata: false };
}

const pecas = (n) => String(n).replace('.', ',') + (n === 1 ? ' peça' : ' peças');
function explicar(r, numero) {
  const quem = r.outros.length ? 'já é do card #' + r.outros.join(', #') : '';
  const porque = r.motivo === 'outro_produto' ? 'ela é de outro produto da mesma venda'
    : r.mesmo_pacote ? 'ela devolveu ' + pecas(r.naNota) + ', ' + quem + ', e não sei se este card é o mesmo pacote triado de novo ou outra devolução'
    : r.motivo === 'nao_sei' ? 'ela ' + quem + ', não é da venda inteira, e falta a contagem das peças pra eu saber se cobre este também'
      : 'ela devolveu ' + pecas(r.naNota) + (quem ? ', ' + quem : '') + ', e neste card voltaram ' + pecas(r.agora) + (r.falta.length ? ' (falta nela: ' + r.falta.map((f) => pecas(f.pecas) + ' de ' + f.sku).join(', ') + ')' : '');
  return 'Esta venda já tem a NF de devolução ' + (numero || '?') + ', mas ela não cobre este card: ' + porque + '.'
    + (r.sobra !== null && r.venda !== null ? ' A venda foi de ' + pecas(r.venda) + '; contando este card, ainda podem voltar ' + pecas(r.sobra) + '.' : '')
    + (r.mesmo_pacote ? ' NÃO liguei nem concluí o card. Se for o mesmo pacote, pode marcar o card como concluído; se for outra devolução,'
      : r.motivo === 'nao_sei' ? ' NÃO liguei nem concluí o card. Abra a nota no Bling e confira: se ela tem também as peças deste card, pode marcar o card como concluído; se não tem,' : ' NÃO liguei nem concluí o card.')
    + (r.motivo === 'nao_sei' ? ' faça' : ' Faça') + ' no Bling a nota de devolução só das peças deste card e clique em Gerar NF de novo: o app acha a nota nova e liga.';
}

module.exports = { conferir, explicar };
