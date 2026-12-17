'use strict';
require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
// b818 (V-32) — A BIPAGEM DA DEVOLUCAO COM O EAN TROCADO NO BLING DEPOIS DA VENDA.
//
// O dono, depois do KJDD-E-076-GOLD da GOOD (o produto chegou com o EAN novo, 7898680307983; o Bling tinha o velho,
// 7898680302803 — ja corrigido): "O EAN tem q conversar la com o Bling... Bling x WMS x Checkout Offline e ate o
// devolucoes". A bipagem do APROVAR confere o codigo com o EAN da NF da VENDA (o de quando foi vendida): a caixa que volta
// com o EAN de agora dava "bipagem errada" (e, na 2a, o "forcar com observacao").
//
// Com o public/js/bipagem.js de PRODUCAO (o mesmo das 3 empresas — JS_COMPARTILHADOS), num contexto com o documento e o
// fetch de mentira:
//   - o codigo de barras que nao confere com nenhum item que falta pergunta ao Bling o EAN de agora de cada item que falta
//     (/api/produto/ean-por-sku/<SKU>, sem o ?ean=1), uma vez por item; o de agora vale JUNTO com o da NF (a caixa antiga
//     continua valendo); o erro (e a conta dele) so depois da pergunta;
//   - o Bling com outro EAN (o erro, mostrando o de agora), sem o produto (conclusivo), sem resposta / ok:false / 500 (nao
//     sei: pergunta de novo no proximo); a grafia do SKU da NF; o SKU repetido pergunta uma vez; achou no 1o, confere o resto (A307) e o
//     resto; o item ja todo bipado nao entra; o que nao e codigo de barras (o erro na hora); o bipe enquanto pergunta; outra
//     triagem no meio.
//
// Roda com: node test/bipagem-ean-bling.test.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');
const NOVO = '7898680307983', VELHO = '7898680302803';
const folga = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

const els = {};
const el = (id) => els[id] || (els[id] = { id, style: {}, value: '', textContent: '', innerHTML: '', disabled: false, focus() {}, querySelectorAll() { return []; }, remove() {} });
const sons = [], pedidos = [];
let responde = () => null;
const cx = {
  document: { getElementById: el },
  window: { APP_BASE: '/amb' },
  console: { log() {}, warn() {} },
  setTimeout: () => 0,
  beepOk: () => sons.push(true), beepErro: () => sons.push(false),
  fetch: async (u) => { pedidos.push(u); const r = await responde(u); if (r instanceof Error) throw r; if (r && r.http500) return { json: async () => ({ ok: false, error: 'Bling 500' }) }; return { json: async () => r }; },
  confirmarAprovar() {}, alert() {},
  escapeHtml: (t) => String(t == null ? '' : t),   // 17/12 (A307): a pergunta "qual voltou" (o de verdade e o helpers.js)
};
vm.createContext(cx);
vm.runInContext(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'bipagem.js'), 'utf8'), cx);

const triagem = (...itens) => {
  vm.runInContext('bipagemEstado = ' + JSON.stringify({ itensEsperados: itens.map((it) => Object.assign({ titulo: 'x', quantidade: 1, bipados: 0 }, it)), totalEsperado: itens.reduce((s, it) => s + (it.quantidade || 1), 0), totalBipado: 0, tentativasErro: 0, forcado: false, observacao: null }), cx);
  sons.length = 0; pedidos.length = 0; el('bipagemErro').style.display = 'none';
  return () => vm.runInContext('bipagemEstado', cx);
};
const bipa = async (c) => { cx.processarBipagem(c); await folga(); };
const achou = (sku, gtin) => ({ ok: true, encontrado: true, sku, produto: { id: 1, nome: 'x', codigo: sku, gtin } });

(async () => {
  // o caso do dono: a NF da venda com o EAN velho, a caixa com o novo
  let est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO, quantidade: 2 });
  responde = () => achou('KJDD-E-076-GOLD', NOVO);
  await bipa(NOVO);
  ok(JSON.stringify(pedidos) === JSON.stringify(['/amb/api/produto/ean-por-sku/KJDD-E-076-GOLD']), '  pergunta ao Bling o EAN de agora, pelo SKU (sem o ?ean=1), no endereco da empresa: ' + pedidos[0]);
  ok(est().itensEsperados[0].bipados === 1 && est().totalBipado === 1 && est().tentativasErro === 0 && sons.join() === 'true', '  o de agora vale a peca, sem contar erro');
  await bipa(NOVO);
  ok(pedidos.length === 1 && est().itensEsperados[0].bipados === 2, '  o 2o bipe ja confere, sem perguntar de novo');
  // a caixa antiga (o EAN da NF) continua valendo
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO, quantidade: 2 });
  await bipa(NOVO); await bipa(VELHO);
  ok(est().itensEsperados[0].bipados === 2 && pedidos.length === 1, '  o EAN da NF (a caixa antiga) continua valendo');
  // o que ja confere: sem perguntar
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  await bipa(VELHO); await bipa('kjdd-e-076-gold');
  ok(pedidos.length === 0 && est().itensEsperados[0].bipados === 1, '  o EAN da NF confere sem perguntar');
  // o Bling com OUTRO EAN: o erro (conta 1), mostrando o de agora; nao pergunta de novo
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  responde = () => achou('KJDD-E-076-GOLD', '7890000000035');
  await bipa(NOVO);
  ok(est().tentativasErro === 1 && el('bipagemErro').style.display === 'block' && el('bipagemEsperado').textContent === VELHO + ' / 7890000000035 (Bling agora) / SKU KJDD-E-076-GOLD' && sons.join() === 'false',
    '  outro EAN no Bling: o erro, com o de agora no esperado (' + el('bipagemEsperado').textContent + ')');
  await bipa(NOVO);
  ok(pedidos.length === 1 && est().tentativasErro === 2, '  o 2o erro: sem perguntar de novo (conta o erro)');
  await bipa('7890000000035');
  ok(est().itensEsperados[0].bipados === 1, '  o de agora vale');
  // o Bling nao tem o SKU (conclusivo): o erro, e nao pergunta de novo
  est = triagem({ sku: 'RENOMEADO', ean: VELHO });
  responde = () => ({ ok: true, encontrado: false, sku: 'RENOMEADO', motivo: 'o Bling nao tem produto com o codigo exato RENOMEADO' });
  await bipa(NOVO); await bipa(NOVO);
  ok(pedidos.length === 1 && est().tentativasErro === 2, '  o Bling sem o SKU: o erro, uma pergunta so');
  // nao deu pra saber: o erro, e o proximo pergunta de novo
  for (const [ruim, oq] of [[() => new Error('rede'), 'sem rede'], [() => ({ http500: true }), 'o servidor com erro'], [() => ({ ok: false, erro: 'falha no Bling' }), 'ok:false'], [() => null, 'sem corpo'], [() => ({ ok: true }), 'sem o encontrado']]) {
    est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
    responde = ruim;
    await bipa(NOVO);
    const errou = est().tentativasErro === 1 && est().itensEsperados[0].bipados === 0 && !est().itensEsperados[0].eanConferido;
    responde = () => achou('KJDD-E-076-GOLD', NOVO);
    await bipa(NOVO);
    ok(errou && pedidos.length === 2 && est().itensEsperados[0].bipados === 1, '  ' + oq + ': o erro, e o proximo pergunta de novo');
  }
  // a grafia do SKU da NF; o SKU repetido (sem diferenca de caixa) pergunta uma vez; ate achar de quem e
  est = triagem({ sku: '10-AE-8F-125mm-g60', ean: '7890000000011' }, { sku: 'B-2', ean: '7890000000028' }, { sku: 'b-2', ean: '7890000000028' });
  responde = (u) => (/g60/.test(u) ? achou('10-AE-8F-125mm-g60', '7890000000059') : achou('B-2', NOVO));
  await bipa(NOVO);
  ok(JSON.stringify(pedidos.map((u) => u.split('/').pop())) === JSON.stringify(['10-AE-8F-125mm-g60', 'B-2']) && est().itensEsperados.map((it) => it.eanAgora).join() === '7890000000059,' + NOVO + ',' + NOVO &&
    est().itensEsperados[1].bipados === 1, '  a grafia da NF; o SKU repetido pergunta uma vez; o de agora em todos do SKU');
  // 17/12 (Codex A307): achou no 1o, pergunta o resto mesmo assim (o outro pode ter o MESMO EAN de agora); so ele casou: conta nele
  est = triagem({ sku: 'A-1', ean: '7890000000011' }, { sku: 'B-2', ean: '7890000000028' });
  responde = (u) => (/A-1/.test(u) ? achou('A-1', NOVO) : achou('B-2', '7890000000066'));
  await bipa(NOVO);
  ok(pedidos.length === 2 && est().itensEsperados[0].bipados === 1 && est().itensEsperados[1].bipados === 0, '  A307: achou no 1o, confere o resto — so o A casou, conta no A');
  // os dois com o MESMO EAN de agora: nao conta em nenhum, pergunta qual voltou
  est = triagem({ sku: 'A-1', ean: '7890000000011' }, { sku: 'B-2', ean: '7890000000028' });
  responde = (u) => (/A-1/.test(u) ? achou('A-1', NOVO) : achou('B-2', NOVO));
  await bipa(NOVO);
  ok(pedidos.length === 2 && est().totalBipado === 0 && est().escolhaPendente && est().escolhaPendente.itens.map((x) => x.sku).join() === 'A-1,B-2',
    '⚠️ A307: os dois com o mesmo EAN de agora — nao conta no 1o, pergunta qual voltou');
  // o item ja todo bipado nao entra; sem nada que falte perguntar: o erro na hora
  est = triagem({ sku: 'A-1', ean: '7890000000011' }, { sku: 'B-2', ean: '7890000000028' });
  est().itensEsperados[0].bipados = 1;
  responde = () => achou('B-2', '7890000000028');
  await bipa(NOVO);
  ok(JSON.stringify(pedidos.map((u) => u.split('/').pop())) === '["B-2"]', '  o item ja todo bipado nao entra');
  await bipa(NOVO);
  ok(pedidos.length === 1 && est().tentativasErro === 2, '  tudo ja perguntado: o erro na hora');
  // sem SKU (o item da venda sem SKU) e o que nao e codigo de barras: o erro na hora
  est = triagem({ sku: '-', ean: VELHO });
  await bipa(NOVO); await bipa('XYZ-9'); await bipa('1234567');
  ok(pedidos.length === 0 && est().tentativasErro === 3, '  sem SKU, ou sem codigo de barras: o erro na hora, sem perguntar');
  est = triagem({ sku: 'A-1', ean: VELHO });
  await bipa('XYZ-9'); await bipa('1234567'); await bipa('123456789012345');
  ok(pedidos.length === 0 && est().tentativasErro === 3, '  com SKU, mas o que nao e codigo de barras (de 8 a 14 digitos): o erro na hora, sem perguntar');
  // o bipe que chega enquanto pergunta: nao pergunta de novo nem conta erro
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO, quantidade: 2 });
  let solta; responde = () => new Promise((r) => { solta = () => r(achou('KJDD-E-076-GOLD', NOVO)); });
  cx.processarBipagem(NOVO); await folga(); cx.processarBipagem(NOVO); await folga();
  ok(pedidos.length === 1 && est().tentativasErro === 0 && sons.join() === 'false', '  enquanto pergunta: o bipe de novo nao pergunta nem conta erro');
  solta(); await folga();
  ok(est().itensEsperados[0].bipados === 1, '  a resposta vale o 1o bipe');
  // outra triagem no meio: a resposta nao e dela
  const velha = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO })();
  cx.processarBipagem(NOVO); await folga();
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  solta(); await folga();
  ok(velha.itensEsperados[0].bipados === 0 && !velha.itensEsperados[0].eanAgora && est().itensEsperados[0].bipados === 0 && !est().itensEsperados[0].eanAgora && sons.length === 0, '  outra triagem no meio: a resposta nao mexe em nenhuma');
  cx.processarBipagem(NOVO); await folga();
  ok(pedidos.length === 1, '  e a nova pergunta (a de antes nao travou)');

  // b819 (Codex #663): a Promise de processarBipagem so resolve depois da resposta do Bling (a camera espera por ela)
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  responde = () => achou('KJDD-E-076-GOLD', NOVO);
  const prom = cx.processarBipagem(NOVO);
  ok(prom && typeof prom.then === 'function' && est().totalBipado === 0, '  b819: perguntando ao Bling, processarBipagem devolve a Promise (ainda sem a peca)');
  await prom;
  ok(est().totalBipado === 1, '  b819: ao resolver a Promise, a peca ja esta contada (a camera julga depois)');
  ok(cx.processarBipagem(VELHO) === undefined, '  b819: o que confere na hora nao devolve Promise');
  // b819: a resposta sem EAN (o detalhe do produto pode ter falhado) nao e conclusiva: pergunta de novo
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  responde = () => achou('KJDD-E-076-GOLD', null);
  await bipa(NOVO);
  ok(est().tentativasErro === 1 && !est().itensEsperados[0].eanConferido, '  b819: achou sem gtin: o erro, mas nao marca como conferido');
  responde = () => achou('KJDD-E-076-GOLD', NOVO);
  await bipa(NOVO);
  ok(pedidos.length === 2 && est().itensEsperados[0].bipados === 1, '  b819: achou sem gtin: o proximo bipe pergunta de novo e o Bling recuperado vale');
  // b819: pergunta pendente de uma triagem abandonada nao trava a leitura da nova
  triagem({ sku: 'OLD-1', ean: VELHO });
  let soltaVelha; responde = () => new Promise((r) => { soltaVelha = () => r(achou('OLD-1', NOVO)); });
  cx.processarBipagem(NOVO); await folga();
  est = triagem({ sku: 'NEW-1', ean: VELHO });
  responde = () => achou('NEW-1', NOVO);
  await bipa(NOVO);
  ok(pedidos.length === 1 && /NEW-1/.test(pedidos[0]) && est().itensEsperados[0].bipados === 1, '  b819: a triagem nova pergunta e conta mesmo com a pergunta da antiga pendente');
  soltaVelha(); await folga();
  ok(est().totalBipado === 1, '  b819: a resposta da antiga depois nao mexe na nova');

  // b819 (Codex #663): a CAMERA (o scanner.js de producao) espera a pergunta ao Bling antes de dizer se conferiu — e fecha no ultimo
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'scanner.js'), 'utf8'), cx);
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO, quantidade: 2 });
  responde = () => achou('KJDD-E-076-GOLD', NOVO);
  await cx.processarLeituraBipagem(NOVO);
  ok(est().totalBipado === 1 && el('scannerStatus').textContent === '✅ 1/2 - bipe o proximo', '  a camera: o EAN de agora conferido no Bling e um acerto (' + el('scannerStatus').textContent + ')');
  await cx.processarLeituraBipagem(NOVO);
  ok(est().totalBipado === 2 && el('scannerStatus').textContent === '✅ Completo! 2/2', '  a camera: o ultimo completa (' + el('scannerStatus').textContent + ')');
  est = triagem({ sku: 'KJDD-E-076-GOLD', ean: VELHO });
  responde = () => achou('KJDD-E-076-GOLD', '7890000000035');
  await cx.processarLeituraBipagem(NOVO);
  ok(est().totalBipado === 0 && el('scannerStatus').textContent === '⚠️ EAN nao confere com o esperado', '  a camera: o Bling com outro EAN, nao confere');

  // as 3 empresas usam este arquivo, com o ?v= novo
  const goodHtml = fs.readFileSync(path.join(RAIZ, 'public', 'index.html'), 'utf8'), ambHtml = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'index-AMB.html'), 'utf8');
  // 11/12: o ?v= e AUTOMATICO — no fonte e `auto`, e quem serve a pagina poe a marca do arquivo (test/versao-automatica-servida)
  ok(goodHtml.includes('<script src="js/bipagem.js?v=auto"></script>') && ambHtml.includes('<script src="js-AMB/bipagem.js?v=auto"></script>'), '  o ?v= da bipagem na GOOD e na fabrica (AMB e Girassol)');
  ok(/'bipagem\.js'/.test(fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'app-AMB.js'), 'utf8')), '  a fabrica entrega a bipagem da GOOD (JS_COMPARTILHADOS)');

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
