'use strict';
// 30/12/2026 — o dono (GOOD): bipando o Ref. ID da etiqueta do Mercado Livre, a busca achava o envio e a nota fiscal dele,
// mas nao o pedido: a tela parava no aviso "Nao foi possivel obter detalhes da venda no ML", sem produto e sem triagem.
// Digitando o numero da nota que aparecia ali, a venda vinha inteira. "pq acha a nota fiscal do ref id, e ja nao pesquisa
// automaticamente e mostra ja a venda?"
//
// Agora a busca segue pela CHAVE da nota (lib/venda-pela-nota.js), nas duas rotas (server.js da GOOD e a fabrica
// identificar-AMB.js da AMB/Girassol). Aqui: a peca de PRODUCAO executada com um Bling de mentira, e a ligacao nas rotas.
// Roda com: node test/venda-pela-nota.test.js
const fs = require('fs');
const path = require('path');
const { entreMarcadores } = require('./_recorte');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const { vendaPelaNota } = require('../lib/venda-pela-nota');
const CHAVE = '35261000000000000000550010000123451000000017';   // serie 1, numero 12345 (ficticia)
const notaBling = (extra) => Object.assign({
  id: 777, numero: '012345', serie: '1', chaveAcesso: CHAVE, valorNota: 39.8, dataEmissao: '2026-10-21 12:05:00',
  linkDanfe: 'https://exemplo.invalid/danfe', linkPDF: 'https://exemplo.invalid/pdf', xml: 'https://exemplo.invalid/xml',
  numeroPedidoLoja: '2000000000000001', situacao: 5, contato: { nome: 'Cliente De Teste' },
  itens: [{ descricao: 'Produto de teste', codigo: 'SKU-T', gtin: '7890000000017', quantidade: 2, valor: 19.9, unidade: 'UN', produto: { id: 55 } }],
}, extra || {});
const doMl = { fonte: 'ml', numero: '12345', serie: '1', chaveAcesso: CHAVE, valor: 39.8, peso: 70, linkConsulta: 'x' };

(async () => {
  // 1) o caso: chave do ML -> nota no Bling -> nota com itens + pedido
  {
    const idas = [];
    const r = await vendaPelaNota(doMl, {
      resolverIdNFPorChave: async (n, c) => { idas.push(['resolver', n, c]); return 777; },
      buscarNFePorId: async (id) => { idas.push(['nota', id]); return { ok: true, data: { data: notaBling() } }; },
    });
    ok(r && r.nf && r.nf.fonte === 'bling' && r.nf.idBling === 777 && r.nf.itens.length === 1, '⚠️ a nota volta do Bling, com os itens');
    ok(r && r.nf.itens[0].sku === 'SKU-T' && r.nf.itens[0].ean === '7890000000017' && r.nf.itens[0].quantidade === 2 && r.nf.itens[0].produto_id === 55, '  item com SKU, EAN, quantidade e o id do produto no Bling');
    ok(r && r.order && r.order.id === '2000000000000001' && r.order.buyer.first_name === 'Cliente De Teste', '⚠️ e o pedido sai da nota (numero do pedido na loja e o cliente)');
    ok(idas[0][0] === 'resolver' && idas[0][1] === '12345' && idas[0][2] === CHAVE, '  o numero procurado e o que esta DENTRO da chave');
    ok(r && r.order.so_da_nota === true, '⚠️ (Codex #753) o pedido vem marcado como montado so pela nota');
  }
  // 2) o Bling nao respondeu / nao achou: null (quem chamou fica com o que tinha)
  {
    const dep = (resolver, nota) => ({ resolverIdNFPorChave: resolver, buscarNFePorId: nota });
    ok(await vendaPelaNota(doMl, dep(async () => null, async () => ({ ok: true, data: { data: notaBling() } }))) === null, '⚠️ nota nao achada no Bling -> null (nao inventa pedido)');
    ok(await vendaPelaNota(doMl, dep(async () => { throw new Error('429'); }, async () => ({ ok: false }))) === null, '  o Bling falhou na procura -> null');
    ok(await vendaPelaNota(doMl, dep(async () => 777, async () => ({ ok: false, status: 429 }))) === null, '  o Bling falhou ao abrir a nota -> null');
    ok(await vendaPelaNota(doMl, dep(async () => 777, async () => { throw new Error('rede'); })) === null, '  excecao ao abrir a nota -> null');
  }
  // 3) a nota que voltou e de OUTRA chave: nao vira venda de outro cliente
  {
    const outra = '35261000000000000000550010000999991000000019';
    const r = await vendaPelaNota(doMl, { resolverIdNFPorChave: async () => 777, buscarNFePorId: async () => ({ ok: true, data: { data: notaBling({ chaveAcesso: outra }) } }) });
    ok(r === null, '⚠️ a nota do Bling tem outra chave -> null');
    const semChave = await vendaPelaNota(doMl, { resolverIdNFPorChave: async () => 777, buscarNFePorId: async () => ({ ok: true, data: { data: notaBling({ chaveAcesso: '' }) } }) });
    ok(semChave === null, '⚠️ (Codex #753) a nota do Bling veio SEM chave: nao esta provado que e a deste envio -> null');
  }
  // 4) nota sem numero de pedido na loja: a nota melhora (itens), mas nao ha pedido
  {
    const r = await vendaPelaNota(doMl, { resolverIdNFPorChave: async () => 777, buscarNFePorId: async () => ({ ok: true, data: { data: notaBling({ numeroPedidoLoja: '' }) } }) });
    ok(r && r.nf.itens.length === 1 && r.order === null, '  nota sem numero do pedido: volta a nota com itens e pedido null');
  }
  // 5) sem chave de 44 digitos nem chama o Bling; com o id do Bling ja sabido, nao procura de novo
  {
    let chamou = 0;
    const dep = { resolverIdNFPorChave: async () => { chamou++; return 777; }, buscarNFePorId: async () => { chamou++; return { ok: true, data: { data: notaBling() } }; } };
    ok(await vendaPelaNota({ numero: '12345', chaveAcesso: '123' }, dep) === null && await vendaPelaNota(null, dep) === null && chamou === 0, '  sem chave valida: null, sem chamar o Bling');
    const r = await vendaPelaNota(Object.assign({}, doMl, { idBling: 777 }), dep);
    ok(r && r.order && chamou === 1, '  com o id do Bling ja conhecido: uma chamada so (abre a nota)');
  }

  // 6) a ligacao nas DUAS rotas: so quando ha nota e NAO ha pedido, antes do aviso "sem_order", e sem trocar o que ja veio
  for (const [nome, arq] of [['GOOD (server.js)', 'server.js'], ['AMB/Girassol (identificar-AMB.js)', path.join('amb-devolucoes', 'lib-AMB', 'identificar-AMB.js')]]) {
    const src = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    ok(/require\('[./]+lib\/venda-pela-nota'\)/.test(src), nome + ': importa a peca');
    let bloco = '';
    try { bloco = entreMarcadores(src, 'if (!order && nfData && nfData.chaveAcesso) {', "tipo: 'sem_order',"); } catch (e) { bloco = ''; }
    ok(/await vendaPelaNota\(nfData, \{ resolverIdNFPorChave, buscarNFePorId \}\)/.test(bloco), '⚠️ ' + nome + ': sem pedido e com a chave da nota, segue pela nota ANTES do aviso de "sem venda"');
    ok(/if \(pelaNota\.order\) \{\s*order = pelaNota\.order;/.test(bloco) && /nfData = Object\.assign\(\{\}, nfData, pelaNota\.nf\)/.test(bloco), '  ' + nome + ': o pedido e a nota achados entram no resultado');
    ok(/let mot = null;\n\s*if \(!\(order && order\.so_da_nota\)\) mot = classificarMotivoDevolucao\(order, shipment\);/.test(src) && (src.match(/classificarMotivoDevolucao\(order, shipment\)/g) || []).length === 1, '⚠️ (Codex #753) ' + nome + ': pedido so da nota NAO passa pela classificacao do motivo (nao ha dado de reclamacao)');
    ok(/\n  if \(!order\) \{\n\s*resultado\.avisos\.push\(\{\n\s*$/.test(bloco), '  ' + nome + ': se a nota nao trouxe o pedido, o aviso continua');
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
