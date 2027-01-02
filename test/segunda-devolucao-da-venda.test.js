'use strict';
// 02/01/2027 — auditoria do GPT, 5.2 item 3: vendeu 5, ja voltou 1, chegam 3 (2 boas e 1 com defeito), sobra 1. A extensao recusa a segunda devolucao
// da mesma venda ("ja possui devolucao") e o painel ia atras da nota que existe: achava a da PRIMEIRA, ligava e concluia o card das 3 pecas.
// A conta (lib/nf-devolucao-cabe.js) e as duas rotas DE PRODUCAO (vincular-devolucao-existente e full-vincular), com Bling, XML e banco falsos.
const path = require('path');
process.env.ADMIN_KEY = process.env.ADMIN_KEY || 'chave-de-teste';
const { conferir, explicar } = require('../lib/nf-devolucao-cabe');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const chave = (serie, n) => '3526092754845600014755' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
const VENDA = [{ sku: 'X', quantidade: 5 }];
const card = (id, qtd, mais) => Object.assign({ id, nf_chave: chave(1, 500), nf_numero: '500', nf_itens: VENDA, itens_devolvidos: qtd ? [{ sku: 'X', qtd }] : null, tipo: 'devolucao', status: 'aprovado', criado_em: '2027-01-05T10:00:00Z', buyer_nome: 'Cliente Teste', shipment_id: 'P' + id }, mais || {});
const nota = (q, sku) => ({ itens: [{ codigo: sku || 'X', quantidade: q }] });
const c = (o) => conferir(Object.assign({ outros: [] }, o));

// ── a conta ──
let r = c({ card: card(2, 3), nota: nota(1), outros: [card(1, 1)], daVenda: [card(1, 1)] });
ok(!r.cabe && r.motivo === 'faltam_pecas' && r.sobra === 1 && r.antes === 1 && r.agora === 3, '⚠️ [5.2-3] o caso do parecer: a nota de 1 peca nao cobre as 3 que chegaram; sobra 1');
ok(/devolveu 1 peça, já é do card #1, e neste card voltaram 3 peças/.test(explicar(r, '900')) && /A venda foi de 5 peças; contando este card, ainda podem voltar 1 peça\./.test(explicar(r, '900')) && /NÃO liguei nem concluí/.test(explicar(r, '900')), '  e o texto diz isso');
r = c({ card: card(2, 3), nota: nota(1), daVenda: [] }); ok(!r.cabe && r.sobra === 1, '⚠️ [5.2-3] a 1a devolucao feita so no Bling, sem card: tambem nao cobre, e a conta do que sobra usa a nota');
ok(c({ card: card(2, 3), nota: nota(3), outros: [] }).exata === true, '  a nota certa (3 pecas): cabe, exata');
ok(c({ card: card(3, 1), nota: nota(3), outros: [card(2, 2)] }).exata === true, '  triagem dividida, 2 boas + 1 com defeito na mesma nota de 3: cabe');
ok(!c({ card: card(3, 1, { grupo_triagem: 'g', tracking: 'T' }), nota: nota(2), outros: [card(2, 2, { grupo_triagem: 'g', tracking: 'T' })] }).cabe, '⚠️ [5.2-3] dividida, mas a nota e so das 2 boas: a com defeito nao cabe');
ok(c({ card: card(3, 1), nota: nota(5), outros: [card(2, null)] }).cabe, '  a nota e da venda inteira: cobre todo card dela, mesmo sem contagem');
ok(c({ card: card(3, 1, { nf_itens: null }), nota: nota(5), outros: [card(2, null)] }).cabe, '  idem, com a lista da venda so no card irmao');
r = c({ card: card(3, 1), nota: nota(2), outros: [card(2, null)] }); ok(!r.cabe && r.motivo === 'nao_sei' && /pode marcar o card como concluído/.test(explicar(r, '900')), '⚠️ [5.2-3] o outro card sem contagem e a nota parcial: nao sei, nao liga calado');
ok(c({ card: card(3, null), nota: nota(2), outros: [] }).cabe && c({ card: card(3, 1), nota: {}, outros: [] }).cabe, '  sem outro card na nota e sem como contar: liga, como era');
ok(!c({ card: card(3, 1), nota: {}, outros: [card(2, 1)] }).cabe, '  a nota veio sem os itens e ja tem dono: nao sei');
const duvida = (x) => !x.cabe && x.motivo === 'nao_sei' && x.mesmo_pacote === true && x.sobra === null;
r = c({ card: card(2, 1, { shipment_id: chave(1, 500) }), nota: nota(1), outros: [card(1, 1, { shipment_id: chave(1, 500) })], daVenda: [] });
ok(duvida(r) && /não sei se este card é o mesmo pacote triado de novo ou outra devolução/.test(explicar(r, '9')) && /Se for o mesmo pacote, pode marcar o card como concluído; se for outra devolução, faça no Bling/.test(explicar(r, '9')), '⚠️ (Codex) o identificador igual pode ser o da VENDA: nao prova o mesmo pacote — pergunta, nao liga');
ok(!c({ card: card(2, 3, { shipment_id: 'I' }), nota: nota(1), outros: [card(1, 1, { shipment_id: 'I' })] }).mesmo_pacote, '  e nem sendo o mesmo caberia: a resposta e que nao cobre');
ok(c({ card: card(2, 1), nota: nota(1), outros: [card(1, 1, { problema_descricao: '[ESTORNADA SEM RETORNO] x' })] }).cabe, '  a estornada sem retorno: a nota dela e a da peca que chegou depois');
ok(c({ card: card(2, 1), nota: nota(1), outros: [card(1, 1, { tipo: 'defeito_excluido' })] }).cabe, '  registro excluido nao conta');
ok(c({ card: card(2, 1), nota: nota(1), outros: [card(1, 1, { nf_chave: chave(1, 999) })] }).cabe, '  card de outra venda: quem recusa e a regra A297');
ok(c({ card: card(2, null, { itens_devolvidos: [{ sku: 'X', qtd: 1 }, { sku: 'X-parte2', qtd: 1 }] }), nota: nota(1), outros: [] }).exata, '  produto de 2 volumes: uma peca so');
const AB = [{ sku: 'A', quantidade: 1 }, { sku: 'B', quantidade: 1 }], cB = card(2, null, { nf_itens: AB, itens_devolvidos: [{ sku: 'B', qtd: 1 }] });
r = c({ card: cB, nota: nota(1, 'A') }); ok(!r.cabe && r.motivo === 'outro_produto' && /outro produto da mesma venda/.test(explicar(r, '1')), '⚠️ [5.2-3] voltou B e a nota e so de A: nao cabe');
ok(c({ card: cB, nota: nota(1, 'NOVO-NOME') }).cabe, '  SKU renomeado no Bling nao vira "outro produto"');
ok(c({ card: Object.assign({}, cB, { status: 'divergente', itens_devolvidos: [{ sku: 'A', qtd: 1 }] }), nota: nota(1, 'B') }).cabe, '  divergente: o que chegou nao e o da nota mesmo');
ok(c({ card: card(2, null, { nf_itens: [{ sku: 'X', quantidade: 1 }] }), nota: nota(1), outros: [] }).exata, '  sem bipe, venda de 1 peca: e ela');
ok(c({ card: card(2, 0.1), nota: nota(0.3), outros: [card(1, 0.2)] }).exata, '  quantidade quebrada: sem erro de arredondamento');

// (Codex, PR #770) por produto, e cada pacote uma vez
const AB2 = [{ sku: 'A', quantidade: 2 }, { sku: 'B', quantidade: 2 }], itens = (...l) => ({ itens: l.map(([codigo, quantidade]) => ({ codigo, quantidade })) }), volta = (...l) => l.map(([sku, qtd]) => ({ sku, qtd }));
const cAB = (id, l, m) => card(id, null, Object.assign({ nf_itens: AB2, itens_devolvidos: volta(...l) }, m));
r = c({ card: cAB(2, [['A', 1], ['B', 1]]), nota: itens(['A', 2]) }); ok(!r.cabe && r.motivo === 'faltam_pecas' && /falta nela: 1 peça de B/.test(explicar(r, '1')), '⚠️ voltou A+B e a nota e A×2: o total bate, mas falta o B — nao cabe');
ok(c({ card: cAB(2, [['A', 1], ['B', 1]]), nota: itens(['A', 1], ['B', 2]) }).exata === false && c({ card: cAB(2, [['A', 1], ['B', 1]]), nota: itens(['A', 1], ['B', 1]) }).exata === true, '  A×1+B×2 cabe com sobra; A×1+B×1 fecha certinho');
ok(!c({ card: cAB(3, [['B', 1]]), nota: itens(['A', 1], ['B', 1]), outros: [cAB(2, [['B', 1]])] }).cabe && c({ card: cAB(3, [['A', 1]]), nota: itens(['A', 1], ['B', 1]), outros: [cAB(2, [['B', 1]])] }).exata, '⚠️ o outro card gasta o produto DELE, nao o total');
ok(!c({ card: cAB(3, [['A', 1]]), nota: itens(['A', 4]), outros: [cAB(2, [['A', 4]])] }).cabe, '  nota de 4 A nao e "a venda inteira" de 2 A + 2 B');
ok(c({ card: cAB(3, [['A', 1]]), nota: itens(['A-NOVO', 2]), outros: [cAB(2, [['A', 1]])] }).exata && !c({ card: cAB(3, [['A', 2]]), nota: itens(['A-NOVO', 2]), outros: [cAB(2, [['A', 1]])] }).cabe, '  SKU renomeado no Bling: confere pelo total');
ok(c({ card: cAB(3, [['Y', 1]], { status: 'divergente' }), nota: itens(['A', 1], ['B', 1]), outros: [cAB(2, [['B', 1]])] }).exata, '  divergente em venda de 2 produtos: so o total');
ok(c({ card: card(3, null, { status: 'divergente', itens_devolvidos: volta(['Y', 1]) }), nota: nota(1) }).exata, '  divergente em venda de 1 produto: conta como o da venda');
const pac = (id, q, t, m) => card(id, q, Object.assign({ tracking: t, shipment_id: null }, m));
ok(!c({ card: pac(3, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A'), pac(2, 1, 'A')] }).cabe && duvida(c({ card: pac(3, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A'), pac(2, 1, 'A')] })), '⚠️ o pacote ANTIGO que pode ter sido triado duas vezes: pergunta, nao manda fazer outra nota');
r = c({ card: pac(4, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A', { grupo_triagem: 'g' }), pac(2, 1, 'A', { grupo_triagem: 'g' })] }); ok(!r.cabe && !r.mesmo_pacote, '⚠️ mas a triagem DIVIDIDA do pacote antigo soma as duas partes');
r = c({ card: pac(4, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A'), pac(2, 1, 'A', { grupo_triagem: 'g', criado_em: '2027-01-06' }), pac(3, 1, 'A', { grupo_triagem: 'g', criado_em: '2027-01-06' })] }); ok(!r.cabe && !r.mesmo_pacote, '  retriado e dividido: vale a triagem mais nova (2 pecas)');
ok(duvida(c({ card: pac(4, 1, 'B'), nota: nota(2), outros: [pac(1, 2, 'A', { criado_em: '2027-01-02' }), pac(2, 1, 'A', { criado_em: '2027-01-06' })] })), '  entre as triagens do mesmo pacote: a mais nova');
ok(c({ card: pac(4, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A'), pac(2, 1, 'X', { shipment_id: 'S' }), pac(3, 1, 'A', { shipment_id: 'S' })] }).mesmo_pacote, '  rastreio de um e envio de outro: o mesmo pacote, em qualquer ordem');
ok(!c({ card: pac(4, 1, 'B'), nota: nota(2), outros: [pac(1, 1, 'A'), pac(2, 2, 'X', { shipment_id: 'S', criado_em: '2027-01-09' }), pac(3, 1, 'A', { shipment_id: 'S' })] }).mesmo_pacote, '  juntando os tres, vale a triagem mais nova de todas');
const KIT = [{ sku: 'A', quantidade: 1 }, { sku: 'KIT-parte2', quantidade: 1 }], K2 = [{ sku: 'KIT-parte2', quantidade: 4 }];
r = c({ card: card(2, null, { nf_itens: KIT, itens_devolvidos: volta(['A', 1], ['KIT-parte2', 1]) }), nota: itens(['A', 1]) }); ok(!r.cabe && /1 peça de KIT-PARTE2/.test(explicar(r, '1')), '⚠️ (Codex) SKU de verdade que termina em -parte2 e peca: a nota so de A nao e a venda inteira');
ok(c({ card: card(3, null, { nf_itens: K2, itens_devolvidos: volta(['KIT-parte2', 1]) }), nota: itens(['KIT-parte2', 2]), outros: [card(2, null, { nf_itens: K2, itens_devolvidos: volta(['KIT-parte2', 1]) })] }).exata, '⚠️ e dois cards dele dividem a nota de 2');
ok(c({ card: card(2, null, { nf_itens: null, itens_devolvidos: volta(['X', 1], ['X-parte2', 1]) }), nota: nota(1) }).exata && !c({ card: card(2, null, { nf_itens: null, itens_devolvidos: volta(['W', 1], ['X-parte2', 1]) }), nota: nota(1) }).cabe, '  sem a lista da venda: volume so quando o produto esta junto');
const OS2 = [{ sku: 'KIT', quantidade: 1 }, { sku: 'KIT-parte2', quantidade: 1 }];
ok(!c({ card: card(2, null, { nf_itens: OS2, itens_devolvidos: volta(['KIT', 1], ['KIT-parte2', 1]) }), nota: itens(['KIT', 1]) }).cabe, '⚠️ a venda com o KIT e o KIT-parte2 de verdade: os dois sao pecas');
r = c({ card: pac(2, 1, 'A', { grupo_triagem: 'g' }), nota: nota(1), outros: [pac(1, 1, 'A', { grupo_triagem: 'g' })] });
ok(!r.cabe && !r.mesmo_pacote, '⚠️ a triagem DIVIDIDA do proprio card soma sempre: nao e duvida de pacote repetido');

// ── as rotas ──
function montar({ reg, notas, cards, erroCards }) {
  const h = {}, app = { get: (p, ...f) => { h['GET ' + p] = f[f.length - 1]; }, post: (p, ...f) => { h['POST ' + p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} }, gravado = {};
  const sb = { from: () => { const f = {}; let todas = false; const q = { select(x) { todas = x === '*'; return q; }, eq(k, v) { f[k] = String(v); return q; }, neq(k, v) { f['!' + k] = String(v); return q; }, is() { return q; }, single: async () => ({ data: reg, error: null }),
    limit: async () => (erroCards && todas ? { data: null, error: { message: 'caiu' } } : { data: (cards || []).filter((x) => Object.entries(f).every(([k, v]) => (k[0] === '!' ? String(x[k.slice(1)]) !== v : String(x[k]) === v))), error: null }),
    update(o) { const u = { eq() { return u; }, select: async () => { Object.assign(gravado, o); return { data: [{ id: reg.id }], error: null }; }, then(ok2) { Object.assign(gravado, o); return Promise.resolve({ error: null }).then(ok2); } }; return u; } }; return q; }, storage: { from: () => ({}) } };
  const nada = async () => ({ ok: false });
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, { supabase: sb, requerAdmin: (q, s, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarML: nada, buscarNFnoML: nada, buscarNFBlindada: nada, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 't', naturezaDevolucaoDaEmpresa: '9', listarDepositos: nada,
    chamarBling: async (u) => ({ ok: true, data: { data: /pagina=1(&|$)/.test(u) ? notas.map(({ itens, xml, ...l }) => { void itens; void xml; return l; }) : [] } }), buscarNFePorId: async (id) => { const n = notas.find((x) => x.id === id); return n ? { ok: true, data: { data: { ...n, xml: 'x://' + id } } } : { ok: false, status: 404 }; } });
  return async (rota) => { const antes = global.fetch; global.fetch = async (u) => ({ ok: true, text: async () => notas.find((n) => 'x://' + n.id === u).xml });
    const s = await new Promise((ok2) => { const res = { _s: 200, status(x) { this._s = x; return this; }, json(k) { ok2({ status: this._s, k, gravado }); } }; h['POST ' + rota]({ params: { id: String(reg.id) }, body: {}, query: {} }, res); }); global.fetch = antes; return s; };
}
const XML = (ch) => '<NFe><infNFe><ide><NFref><refNFe>' + ch + '</refNFe></NFref></ide></infNFe></NFe>';
const nf = (id, n, q, dia, serie) => ({ id, numero: String(n), serie: String(serie || 1), chaveAcesso: chave(serie || 1, n), naturezaOperacao: { id: 9 }, contato: { nome: 'Cliente Teste' }, dataEmissao: '2027-01-' + dia, valorNota: 10, itens: [{ codigo: 'X', quantidade: q }], xml: XML(chave(serie || 1, 500)) });
const V = '/api/admin/vincular-devolucao-existente/:id', FULL = '/api/admin/full-vincular/:id';
(async () => {
  const velho = card(1, 1, { nf_devolucao_id_bling: 'N1', status: 'concluido' });
  let s = await montar({ reg: card(2, 3), notas: [nf('N1', 900, 1, '03')], cards: [velho] })(V);
  ok(s.status === 409 && s.k.segunda_devolucao === true && s.k.nota.numero === '900' && /ainda podem voltar 1 peça/.test(s.k.erro) && !('nf_devolucao_id_bling' in s.gravado), '⚠️ [5.2-3] vincular: a 2a devolucao NAO cai na nota da 1a (caia, e o card era concluido): ' + s.status);
  s = await montar({ reg: card(2, 3), notas: [nf('N1', 900, 1, '03'), nf('N2', 905, 3, '02')], cards: [velho] })(V);
  ok(s.status === 200 && s.gravado.nf_devolucao_numero === '905', '⚠️ [5.2-3] feita a nota das 3 no Bling: o app pula a da 1a e liga a certa (' + s.gravado.nf_devolucao_numero + ')');
  s = await montar({ reg: card(2, 1), notas: [nf('N3', 906, 3, '04'), nf('N1', 900, 1, '03')], cards: [] })(V);
  ok(s.status === 200 && s.gravado.nf_devolucao_numero === '900', '  duas que servem: fica a que fecha a conta certinho');
  s = await montar({ reg: card(2, 1), notas: [nf('N3', 906, 3, '04')], cards: [] })(V); ok(s.status === 200 && s.gravado.nf_devolucao_numero === '906', '  so a que cabe com sobra: liga');
  s = await montar({ reg: card(2, 3), notas: [nf('N2', 905, 3, '02')], cards: [], erroCards: true })(V); ok(s.status === 503 && !('nf_devolucao_id_bling' in s.gravado), '⚠️ banco fora na conta: 503, nada ligado');
  const f = (id, q, m) => card(id, q, Object.assign({ nf_chave: chave(2, 500), nf_serie: '2', nf_data_emissao: '2026-12-20T10:00:00Z', produto_sku: 'X', produto_valor_unit: 10, produto_qtd: 1 }, m));
  s = await montar({ reg: f(2, 3), notas: [nf('F1', 700, 1, '03', 2)], cards: [f(1, 1, { nf_devolucao_id_bling: 'F1' })] })(FULL);
  ok(s.status === 409 && s.k.segunda_devolucao === true && /é o marketplace que emite/.test(s.k.erro) && !/Faça no Bling/.test(s.k.erro) && !('nf_devolucao_id_bling' in s.gravado), '⚠️ [5.2-3] no FULL, idem: espera a nota que o marketplace vai emitir (' + s.status + ')');
  s = await montar({ reg: f(2, 1), notas: [nf('F1', 700, 1, '03', 2)], cards: [] })(FULL); ok(s.status === 200 && s.gravado.nf_devolucao_numero === '700', '  no FULL, a 1a devolucao liga como era (' + s.status + ')');
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ==='); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
