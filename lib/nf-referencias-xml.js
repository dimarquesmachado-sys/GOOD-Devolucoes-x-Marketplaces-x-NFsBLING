'use strict';
// lib/nf-referencias-xml.js — as NF-e que um XML REFERENCIA (as tags <refNFe> do grupo NFref).
//
// 22/12/2026, auditoria do Codex A294 ("O FULL pode vincular automaticamente uma NF cujo XML indica outra venda"): a NF de
// devolucao diz, no proprio XML, de qual nota de venda ela e a devolucao. O Achar do Full so procurava a chave da NOSSA
// venda no texto; quando o XML citava OUTRA venda, nada acontecia — a nota seguia concorrendo pelos sinais fracos (mesmo
// SKU, mesmo valor) e podia ser ligada ao card errado. Lendo a referencia estruturada da pra RECUSAR a nota alheia.
//
//   chavesReferenciadas(xml) → ['3526…' (44 digitos), …] sem repeticao, na ordem em que aparecem; [] se nao ha nenhuma
function chavesReferenciadas(xml) {
  const vistas = new Set();
  const re = /<(?:[\w.-]+:)?refNFe(?:\s[^>]*)?>\s*(\d{44})\s*<\//g;
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) vistas.add(m[1]);
  return [...vistas];
}

module.exports = { chavesReferenciadas };
