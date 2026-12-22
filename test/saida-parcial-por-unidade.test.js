'use strict';
// 22/12/2026 — auditoria do Codex A290: "RECUPERAR PARTE DE UMA FICHA ENCERRA TODAS AS UNIDADES DELA".
// Ficha com 3 pecas defeituosas, 1 recuperada: o pedido registrava 1, mas a autorizacao trocava o estado da ficha INTEIRA
// e as abas classificavam pelo id da ficha — as outras 2 saiam do saldo ativo sem ninguem ter decidido nada sobre elas.
//
// O teste da ficha, nas TRES empresas, pelas rotas de producao (lib/defeitos-ciclo.js):
//   1. autorizar 1 de 3 e recarregar as abas: a ficha segue em Com Defeito (2 pecas) E aparece em Recuperados (1 peca);
//      a linha dela nao e fechada; a ficha aberta continua "com defeito" (os botoes ficam) e diz o saldo;
//   2. descartar as 2 que sobraram: ai sim a ficha fecha — some de Com Defeito, e esta em Recuperados (1) e Descartados (2);
//   3. o que ja era assim continua: a ficha de 1 peca fecha na 1a autorizacao; o tipo explicito da linha vence o pedido
//      divergente; a ficha fechada ANTES deste conserto (tipo terminal, ou a marca de status da GOOD) nao volta sozinha.
// Marcador estavel: [PARCIAL-A290]. Roda com: node test/saida-parcial-por-unidade.test.js
const { criarBanco, criarEmpresa } = require('./defeitos-servidor-unico.test');
const { reparticao, saidasPorFicha } = require('../lib/defeitos-unidades');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const bling = () => async (url, opcoes) => {
  if (url.includes('/produtos?codigo=')) return { ok: true, data: { data: [{ id: 707, codigo: 'SKU-BOA' }] } };
  if (url.endsWith('/produtos/707')) return { ok: true, data: { data: { estoque: { precoCusto: 10 } } } };
  if (url.endsWith('/estoques')) return { ok: true, data: { data: { id: 11 } } };
  throw new Error('rota Bling inesperada: ' + url + ' ' + JSON.stringify(opcoes || {}));
};
const aba = async (e, estado) => {
  const r = await e.pedir('GET', '/api/defeitos/lista', { query: estado ? { estado } : {} });
  return { status: r.statusCode, contagem: r.body.contagem, itens: r.body.itens || [], de: (id) => (r.body.itens || []).find((x) => x.id === id) || null };
};
const cont = (c) => [c.defeito, c.recuperado, c.descartado, c.excluido].join('/');

(async () => {
  // ═══ a conta pura ═══
  {
    const s = saidasPorFicha([
      { defeito_id: 1, tipo: 'recuperado', status: 'concluido', quantidade: 1 },
      { defeito_id: 1, tipo: 'descarte', status: 'autorizado', quantidade: 5, estoque_qtd: 2 },
      { defeito_id: 1, tipo: 'descarte', status: 'pendente', quantidade: 9 },
      { defeito_id: 1, tipo: 'descarte', status: 'recusado', quantidade: 9 },
      { defeito_id: null, tipo: 'recuperado', status: 'concluido', quantidade: 4 },
    ]);
    ok(JSON.stringify(s) === JSON.stringify({ 1: { recuperado: 1, descartado: 2, ultimo: 'descartado' } }),
      'a soma das saidas: so autorizado/concluido, pela quantidade efetiva (a corrigida vale): ' + JSON.stringify(s));
    const r = reparticao({ defeito_qtd: 4, tipo: 'problema' }, s[1]);
    ok(r.total === 4 && r.defeito === 1 && r.recuperado === 1 && r.descartado === 2 && r.principal === 'defeito', '  4 pecas, 1 recuperada e 2 descartadas: 1 segue com defeito');
    ok(reparticao({ produto_qtd: 3 }, null).defeito === 3 && reparticao({}, null).total === 1, '  o total: defeito_qtd, senao produto_qtd, senao 1');
  }

  for (const chave of ['good', 'ambtotal', 'girassol']) {
    console.log('\n── ' + chave);
    try {
      const e = criarEmpresa(chave, criarBanco(), { deposito: '8100', chamarBling: bling() });
      const ficha = e.item(1, { defeito_qtd: 3 });
      const antes = { tipo: ficha.tipo, status: ficha.status };
      const decidir = (id, corpo) => e.pedir('POST', '/api/defeitos/pedido/:id/decidir', { params: { id: String(id) }, papel: 'admin', body: corpo || { acao: 'autorizar' } });

      // 1. uma de tres
      const p1 = await e.pedir('POST', '/api/defeitos/pedido', { body: { tipo: 'recuperado', defeito_id: 1, sku: 'SKU-BOA', quantidade: 1, so_conserto: true } });
      const d1 = await decidir(p1.body.pedido.id);
      ok(d1.statusCode === 200 && d1.body.ok === true, 'autorizar a recuperacao de 1 das 3 pecas (' + d1.statusCode + ')');
      ok(ficha.tipo === antes.tipo && ficha.status === antes.status && !/RECUPERADA|DESCARTE/.test(ficha.estado_atual || ''),
        '[PARCIAL-A290] a linha da ficha NAO e fechada (era: a ficha inteira virava "recuperada"): tipo=' + ficha.tipo + ' status=' + ficha.status + ' estado=' + ficha.estado_atual);
      let def = await aba(e, 'defeito'), rec = await aba(e, 'recuperado'), des = await aba(e, 'descartado');
      ok(def.de(1) && def.de(1).quantidade === 2 && def.de(1).situacao === 'defeito',
        '[PARCIAL-A290] recarregando: a ficha segue em Com Defeito, com as 2 que sobraram: ' + JSON.stringify(def.de(1) && { q: def.de(1).quantidade, s: def.de(1).situacao }));
      ok(rec.de(1) && rec.de(1).quantidade === 1 && rec.de(1).situacao === 'recuperado',
        '[PARCIAL-A290] e aparece em Recuperados, com a 1 recuperada: ' + JSON.stringify(rec.de(1) && { q: rec.de(1).quantidade, s: rec.de(1).situacao }));
      ok(!des.de(1), '  em Descartados, nada');
      ok(cont(def.contagem) === '1/1/0/0' && cont(rec.contagem) === '1/1/0/0' && cont(des.contagem) === '1/1/0/0',
        '[PARCIAL-A290] a contagem das abas bate com as listas, em qualquer aba aberta: ' + cont(def.contagem));
      ok(JSON.stringify(def.de(1).saldo) === JSON.stringify({ total: 3, defeito: 2, recuperado: 1, descartado: 0 }), '  o item leva o saldo inteiro: ' + JSON.stringify(def.de(1).saldo));
      const todos = await aba(e, 'todos');
      ok(todos.de(1) && todos.de(1).quantidade === 3 && todos.de(1).situacao === 'defeito', '  em "todos": o total da ficha (3) e a situacao principal (defeito)');
      const busca = await e.pedir('GET', '/api/defeitos/lista', { query: { q: chave + '-sku', estado: 'recuperado' } });
      ok(busca.body.itens.length === 1 && cont(busca.body.contagem) === '1/1/0/0', '  com termo de busca, o mesmo: ' + cont(busca.body.contagem));
      let f = await e.pedir('GET', '/api/defeitos/ficha/:id', { params: { id: '1' } });
      ok(f.body.item.situacao === 'defeito' && JSON.stringify(f.body.item.saldo) === JSON.stringify({ total: 3, defeito: 2, recuperado: 1, descartado: 0 }),
        '[PARCIAL-A290] a ficha aberta continua "com defeito" (os botoes ficam) e diz o saldo: ' + f.body.item.situacao + ' ' + JSON.stringify(f.body.item.saldo));

      // o saldo segue valendo: 3 nao cabem mais, 2 cabem
      const demais = await e.pedir('POST', '/api/defeitos/pedido', { body: { tipo: 'descarte', defeito_id: 1, quantidade: 3 } });
      ok(demais.statusCode === 409, '  pedir o descarte de 3 nao cabe mais (409): ' + demais.statusCode);

      // 2. descarte das demais
      const p2 = await e.pedir('POST', '/api/defeitos/pedido', { body: { tipo: 'descarte', defeito_id: 1, quantidade: 2 } });
      const d2 = await decidir(p2.body.pedido.id);
      ok(p2.statusCode === 200 && d2.statusCode === 200, 'descartar as 2 que sobraram (' + p2.statusCode + ', ' + d2.statusCode + ')');
      ok((chave === 'good' ? ficha.status === 'delivered' : ficha.tipo === 'descartado') && /DESCARTE AUTORIZADO/.test(ficha.estado_atual || ''),
        '[PARCIAL-A290] agora sim a ficha e FECHADA (todas as unidades sairam): tipo=' + ficha.tipo + ' status=' + ficha.status);
      def = await aba(e, 'defeito'); rec = await aba(e, 'recuperado'); des = await aba(e, 'descartado');
      ok(!def.de(1) && def.itens.length === 0, '[PARCIAL-A290] sai de Com Defeito');
      ok(rec.de(1) && rec.de(1).quantidade === 1 && rec.de(1).situacao === 'recuperado', '[PARCIAL-A290] a 1 recuperada continua em Recuperados: ' + JSON.stringify(rec.de(1) && rec.de(1).quantidade));
      ok(des.de(1) && des.de(1).quantidade === 2 && des.de(1).situacao === 'descartado', '[PARCIAL-A290] e as 2 estao em Descartados: ' + JSON.stringify(des.de(1) && des.de(1).quantidade));
      ok(cont(def.contagem) === '0/1/1/0' && cont(des.contagem) === '0/1/1/0', '[PARCIAL-A290] contagem: 0 com defeito, 1 ficha em cada aba terminal: ' + cont(def.contagem));
      f = await e.pedir('GET', '/api/defeitos/ficha/:id', { params: { id: '1' } });
      ok(f.body.item.situacao !== 'defeito' && f.body.item.saldo.defeito === 0, '  a ficha aberta: fechada (' + f.body.item.situacao + ')');

      // 3. o que ja era assim continua
      const e2 = criarEmpresa(chave, criarBanco(), { deposito: '8100', chamarBling: bling() });
      const uma = e2.item(1, { defeito_qtd: 1 });
      const q1 = await e2.pedir('POST', '/api/defeitos/pedido', { body: { tipo: 'recuperado', defeito_id: 1, sku: 'SKU-BOA', quantidade: 1, so_conserto: true } });
      await e2.pedir('POST', '/api/defeitos/pedido/:id/decidir', { params: { id: String(q1.body.pedido.id) }, papel: 'admin', body: { acao: 'autorizar' } });
      ok((chave === 'good' ? uma.status === 'delivered' : uma.tipo === 'recuperado') && /RECUPERADA/.test(uma.estado_atual || ''), 'a ficha de 1 peca fecha na 1a autorizacao, como sempre');
      const u = await aba(e2, 'defeito');
      ok(u.itens.length === 0 && cont(u.contagem) === '0/1/0/0', '  e vai inteira pra Recuperados: ' + cont(u.contagem));

      // fichas fechadas ANTES deste conserto (a de 3 com 1 pedida): nao voltam sozinhas pra prateleira
      const e3 = criarEmpresa(chave);
      e3.item(1, { defeito_qtd: 3, tipo: 'recuperado' });
      e3.banco.tabelas[e3.n.ped].push({ id: 1, defeito_id: 1, tipo: 'recuperado', status: 'concluido', quantidade: 1 });
      e3.item(2, { defeito_qtd: 3, tipo: 'recuperado' });
      e3.banco.tabelas[e3.n.ped].push({ id: 2, defeito_id: 2, tipo: 'descarte', status: 'autorizado', quantidade: 1 });
      if (chave === 'good') {
        e3.item(3, { defeito_qtd: 3, tipo: 'problema', status: 'delivered' });
        e3.banco.tabelas[e3.n.ped].push({ id: 3, defeito_id: 3, tipo: 'recuperado', status: 'concluido', quantidade: 1 });
      }
      const a3 = await aba(e3, 'defeito'), r3 = await aba(e3, 'recuperado'), x3 = await aba(e3, 'descartado');
      ok(a3.itens.length === 0, 'ficha ja fechada inteira antes (tipo terminal na linha): nao volta pra Com Defeito');
      ok(r3.de(1) && r3.de(1).quantidade === 3, '  segue inteira em Recuperados (3): ' + JSON.stringify(r3.de(1) && r3.de(1).quantidade));
      ok(r3.de(2) && r3.de(2).quantidade === 3 && !x3.de(2), '  e o tipo explicito da linha vence o pedido divergente (recuperado, nao descartado)');
      if (chave === 'good') ok(r3.de(3) && r3.de(3).quantidade === 3, '  GOOD: a fechada pela marca de status (delivered) tambem segue inteira em Recuperados');
      ok(cont(a3.contagem) === (chave === 'good' ? '0/3/0/0' : '0/2/0/0'), '  contagem: ' + cont(a3.contagem));
    } catch (err) { ok(false, 'excecao: ' + (err && err.stack)); }
  }

  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})();
