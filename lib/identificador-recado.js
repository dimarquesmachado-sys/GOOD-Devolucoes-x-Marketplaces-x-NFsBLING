'use strict';
// ═══════════════════════════════════════════════════════════════════
//  lib/identificador-recado.js — O NUMERO DO RECADO CASA COM O DO BIPE, mesmo escrito de outro jeito (26/12/2026)
//
//  O recado do admin e preso a um numero (venda, pack, rastreio, NF, chave) e aparece — e trava a triagem — quando o estoquista bipa a
//  devolucao. A GOOD comparava sem maiuscula, traco nem zero a esquerda (server.js, variantesId); a AMB e a Girassol, letra por letra: o
//  recado feito como "6158" nunca aparecia na nota "006158", nem "br123-x" no rastreio "BR123X". O estoquista triava sem ver.
//  A mesma regra pras tres: normaliza os dois lados.
// ═══════════════════════════════════════════════════════════════════

/** maiusculo e so letra/numero; vazio = null */
function normId(v) {
  const s = String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s || null;
}
/** as formas do mesmo numero: como e, sem os zeros a esquerda e com 6 digitos (a NF do Bling) */
function variantesId(v) {
  const n = normId(v);
  if (!n) return [];
  const out = [n];
  if (/^\d+$/.test(n)) {
    const semZeros = n.replace(/^0+/, '');
    if (semZeros && semZeros !== n) out.push(semZeros);
    if (n.length < 9) out.push(n.padStart(6, '0'));
  }
  return out;
}
/** os recados presos a algum destes numeros */
function recadosDosNumeros(recados, numeros) {
  const alvo = new Set();
  for (const x of (Array.isArray(numeros) ? numeros : [numeros])) for (const v of variantesId(x)) alvo.add(v);
  if (!alvo.size) return [];
  return (recados || []).filter((r) => r && variantesId(r.identificador || r.chave).some((v) => alvo.has(v)));
}

module.exports = { normId, variantesId, recadosDosNumeros };
