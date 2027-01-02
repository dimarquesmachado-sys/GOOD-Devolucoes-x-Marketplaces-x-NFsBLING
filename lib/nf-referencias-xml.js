'use strict';
// lib/nf-referencias-xml.js — DE QUAL NOTA DE VENDA um XML de NF-e e a devolucao (as tags <refNFe> do grupo NFref). UM leitor so.
//
// 22/12/2026, auditoria do Codex A294 ("O FULL pode vincular automaticamente uma NF cujo XML indica outra venda"): a NF de
// devolucao diz, no proprio XML, de qual nota de venda ela e a devolucao. O Achar do Full so procurava a chave da NOSSA
// venda no texto; quando o XML citava OUTRA venda, nada acontecia — a nota seguia concorrendo pelos sinais fracos (mesmo
// SKU, mesmo valor) e podia ser ligada ao card errado. Lendo a referencia estruturada da pra RECUSAR a nota alheia.
//
// 02/01/2027, auditoria do GPT GX1 ("Dois leitores da referência à venda original divergem"): eram TRES, e so este aceitava a tag com prefixo
// (`<nf:refNFe>`) ou com `xmlns` nela. Nos outros dois (vincular-com-prova e o indice das notas de entrada) "nao achei" virava "nao e" — e o
// reconferir-vinculo DESFAZ vinculo com essa resposta. Agora todos leem por aqui, e as quatro respostas sao diferentes:
//   'cita'           uma das referencias e a venda perguntada
//   'outra'          cita venda(s), todas lidas, e nenhuma e a perguntada — a unica que prova "nao e"
//   'sem_referencia' a nota esta inteira e nao cita nenhuma: nao prova nem que e, nem que nao e
//   'ilegivel'       cortada, pagina de erro, referencia que nao deu pra ler (ou so a mascarada, <refNFeSig>): tentar de novo
//
//   lerReferencias(xml) → { legivel, chaves: ['3526…', …] sem repeticao, na ordem, emitente: CNPJ | null }
//   conferirVenda(xml, chave) → { resposta, chaves, emitente }
//   chavesReferenciadas(xml) → so as chaves ([] se nao ha nenhuma)
// A chave tem 44 digitos; com o CNPJ alfanumerico ela passa a ter letras, e continua sendo uma referencia lida.
const P = '(?:[\\w.-]+:)?';
const ABRE = new RegExp('<' + P + 'refNFe(?:\\s[^>]*)?>', 'g');
const INTEIRA = new RegExp('<' + P + 'refNFe(?:\\s[^>]*)?>\\s*([0-9A-Z]{44})\\s*<\\/' + P + 'refNFe\\s*>', 'g');
const MASCARADA = new RegExp('<' + P + 'refNFeSig[\\s>]');
const COMECO = new RegExp('<' + P + 'infNFe[\\s>]'), FIM = new RegExp('<\\/' + P + 'NFe\\s*>');
const EMITENTE = new RegExp('<' + P + 'emit(?:\\s[^>]*)?>[\\s\\S]*?<' + P + 'CNPJ(?:\\s[^>]*)?>\\s*([0-9A-Z]{14})\\s*<\\/');

function lerReferencias(xml) {
  const txt = String(xml == null ? '' : xml).replace(/<!--[\s\S]*?-->/g, '');
  const todas = [...txt.matchAll(INTEIRA)].map((m) => m[1]);
  const legivel = COMECO.test(txt) && FIM.test(txt) && todas.length === [...txt.matchAll(ABRE)].length && !MASCARADA.test(txt);
  return { legivel, chaves: [...new Set(todas)], emitente: (EMITENTE.exec(txt) || [])[1] || null };
}
function conferirVenda(xml, chave) {
  const r = lerReferencias(xml), alvo = String(chave == null ? '' : chave);
  const resposta = !r.legivel || alvo.length !== 44 ? 'ilegivel' : r.chaves.includes(alvo) ? 'cita' : r.chaves.length ? 'outra' : 'sem_referencia';
  return { resposta, chaves: r.chaves, emitente: r.emitente };
}
const chavesReferenciadas = (xml) => lerReferencias(xml).chaves;

module.exports = { chavesReferenciadas, lerReferencias, conferirVenda };
