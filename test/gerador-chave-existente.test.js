'use strict';
// b529 — auditoria (Codex, b520): o gerador de empresa nova recusa uma chave que ja existe (mesmo com outro sufixo).
const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const { gerar } = require(path.join(__dirname, '..', 'scripts', 'nova-empresa.js'));
for (const chave of ['girassol', 'good', 'ambtotal']) {
  const r = gerar(chave, 'Teste da auditoria', 'sufteste');
  ok(r && r.ok === false && /JA EXISTE/.test((r.erros || []).join(' ')), '⚠️ chave existente "' + chave + '" com sufixo novo e RECUSADA');
}
// 18/12/2026 (auditoria do Codex, A329) — APELIDO de outra empresa tambem e nome ocupado. `amb`, `gimpo` e `gira` passavam
// (o gerador so olhava a chave) e o Mover-Pedidos, que le o mesmo contrato espelhado, recusa o arquivo inteiro no boot
// quando um apelido aponta pra duas empresas. A lista sai do contrato de verdade: apelido novo la entra aqui sozinho.
const fs = require('fs');
const contrato = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contrato-empresas.json'), 'utf8'));
const apelidos = [];
for (const [id, e] of Object.entries(contrato.empresas)) {
  for (const a of (e.aliases || [])) if (String(a).toLowerCase() !== id) apelidos.push(String(a).toLowerCase());
  const slug = String(e.slug_http || '').replace(/^\/+/, '').toLowerCase();
  if (slug && slug !== id && !apelidos.includes(slug)) apelidos.push(slug);
}
ok(['amb', 'gimpo', 'gira'].every((a) => apelidos.includes(a)), '  (o contrato tem os apelidos do caso: amb, gimpo, gira)');
for (const a of apelidos) {
  const r = gerar(a, 'Teste da auditoria', 'suf' + a.replace(/[^a-z0-9]/g, '').slice(0, 6));
  ok(r && r.ok === false && /JA EXISTE/.test((r.erros || []).join(' ')) && !r.ficha && !r.contrato,
    '⚠️ o apelido "' + a + '" de outra empresa e RECUSADO antes de gerar ficha, contrato ou SQL');
}
ok(gerar('AMB', 'Teste', 'sufamb2').ok === false, '  e em maiusculas tambem nao passa');

const nova = gerar('lojaquatro', 'Loja Quatro', 'lojaq');
ok(nova && nova.ok === true, '  uma chave realmente nova continua gerando a ficha');
// e a ficha aceita nao colide com apelido nenhum — a mesma regra que o Mover aplica ao contrato inteiro no boot
{
  const junto = Object.assign({}, contrato.empresas, JSON.parse(nova.contrato));
  const dono = new Map(); let colide = null;
  for (const [id, e] of Object.entries(junto)) {
    for (const a of new Set([id, ...(e.aliases || [])].map((x) => String(x).toLowerCase()))) {
      if (dono.has(a) && dono.get(a) !== id) colide = a + ' (' + dono.get(a) + ' e ' + id + ')';
      dono.set(a, id);
    }
  }
  ok(colide === null, '  o contrato com a empresa nova colada continua sem apelido repetido' + (colide ? ' — colide: ' + colide : ''));
}
console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
