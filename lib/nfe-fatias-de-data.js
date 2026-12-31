'use strict';
// AS FATIAS DE DATA pra listar notas do Bling alem do ultimo mes.
//
// 30-31/12/2026 — a lista de notas do Bling (`/nfe`) pedida SEM data so devolve os ultimos ~30 dias, de saida (tipo=1) e de
// entrada (tipo=0): o indice de nomes dizia "completo" com 30 dias numa janela de 120 (a busca por nome nao achava venda de
// novembro), e o indice das notas de devolucao da GOOD, pedido com 15 paginas, voltou com a nota mais antiga de 30 dias
// atras. Pedida COM data, o Bling entrega as antigas. Entao quem precisa de mais de um mes pede em FATIAS, da mais nova
// pra mais velha, ate o corte (o desenho de `lib/bling-buscas.js` b197.4 e do indice de nomes, #752).
//
// Cuidados que a peca ja carrega:
//  - o Bling cola a HORA DE AGORA na data do filtro (v3.55): a 1a fatia termina AMANHA e cada fatia repete um dia da
//    vizinha — QUEM USA tira a nota repetida pelo id;
//  - fatia vazia ou curta NAO e o fim da lista: passa pra fatia anterior. O fim e a fatia que alcanca o corte.
//
//   const f = fatiasDeData({ dias: 180 });
//   for (...) { const filtro = f.filtro(), pagina = f.pagina();  → `/nfe?limite=100&pagina=${pagina}&tipo=0${filtro}`
//               ...   if (!f.avancar(lista.length)) break; }
const DIA = 864e5;

function fatiasDeData({ dias, diasFatia = 20, agora = Date.now(), porPagina = 100, de = null } = {}) {
  const d = Number(dias);
  if (!(d > 0)) throw new Error('fatiasDeData: `dias` tem que ser maior que zero');
  const corte = agora - d * DIA;
  let fim = agora + DIA, pagina = 1;
  // `de` = o ponto() de uma leitura anterior (com o MESMO `agora`): continua de onde ela parou
  if (de && Number(de.fim) > 0 && Number(de.pagina) >= 1) { fim = Number(de.fim); pagina = Math.floor(Number(de.pagina)); }
  const ini = () => fim - (diasFatia + 1) * DIA;
  const dia = (t) => new Date(t).toISOString().slice(0, 10);
  return {
    corte,
    filtro: () => `&dataEmissaoInicial=${dia(ini())}&dataEmissaoFinal=${dia(fim)}`,
    pagina: () => pagina,
    ultimaFatia: () => ini() <= corte,
    ponto: () => ({ fim, pagina }),   // onde esta leitura esta (pra outra continuar daqui)
    // depois de ler uma pagina com `n` notas: true = ainda ha o que ler (outra pagina da fatia, ou uma fatia mais antiga)
    avancar(n) {
      if (Number(n) >= porPagina) { pagina++; return true; }
      if (ini() <= corte) return false;
      fim -= diasFatia * DIA; pagina = 1;
      return true;
    },
  };
}

module.exports = { fatiasDeData };
