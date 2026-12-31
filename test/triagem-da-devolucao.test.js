'use strict';
// 22/12/2026 — O QUE A TRIAGEM DECIDIU DA NF DE DEVOLUÇÃO (lib/triagem-da-devolucao.js) — auditoria do Codex A308.
// O dono: "tb tem q dizer se um produto defeito vai ser guardado numa posição onde seja de Defeitos tb … Pra nao misturar
// com produto bom". O WMS (Mover) pergunta a este serviço, pelo id da NF de devolução no Bling, quantas peças de cada
// produto a triagem aprovou (boas) e quantas voltaram com problema (defeito). 31/12: o divergente vai pro GERAL (boas), com a marca
// de TROCADA — o dono: "no A GUARDAR, refletisse os produtos que de fato vieram divergentes".
//
// O que este teste protege (executando a rota DE PRODUÇÃO com um Supabase de mentira, e a tabela de cada empresa):
//   1. sem a chave (ou com a errada), 403 — e o banco nem é consultado; empresa desconhecida e ids inválidos, 400;
//   2. os 3 caminhos da triagem: aprovado → boas; problema → defeito; divergente → boas, trocadas — nos dois vocabulários (GOOD: `tipo`;
//      fábrica: `status`, e o concluído com a fila guardada no `tipo`);
//   3. a dividida (dois cards da mesma nota) soma: 2 boas + 1 com defeito do mesmo produto;
//   4. a ESTORNADA SEM RETORNO não vira peça boa (sem_chegada); o card excluído não conta; a nota sem card não vem;
//   5. card antigo concluído sem a fila guardada e sem prova: indefinido — nunca "boa" no chute; com prova: defeito;
//   6. a resposta só tem produto e quantidade (nada de cliente/pedido);
//   7. banco fora do ar, erro do banco ou erro numa página: 500 — nunca "sem triagem".
// Roda com: node test/triagem-da-devolucao.test.js
const TD = require('../lib/triagem-da-devolucao');
const { obterEmpresa } = require('../lib/empresas');
const marcadores = require('../lib/marcadores-estornada');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const igual = (a, b, o) => ok(JSON.stringify(a) === JSON.stringify(b), o + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' — veio ' + JSON.stringify(a)));

const CHAVE = 'chave-do-servico-de-teste-0123456789';
// o Supabase de mentira: select().in().order().range() — pagina de verdade (a rota lê todas as páginas)
function banco(linhas, { erroNaPagina = 0 } = {}) {
  const cx = { pedidos: [], paginas: 0 };
  cx.cliente = { from(tabela) { return { select(colunas) { return { in(coluna, ids) { const filtradas = linhas.filter((l) => ids.includes(String(l.nf_devolucao_id_bling)));
    cx.pedidos.push({ tabela, colunas, coluna, ids });
    const q = { order() { return q; }, range: async (a, b) => { cx.paginas++; return cx.paginas === erroNaPagina ? { data: null, error: { message: 'caiu' } } : { data: filtradas.slice(a, b + 1), error: null }; } };
    return q; } }; } }; } };
  return cx;
}
async function chamar(rota, corpo, chave) {
  const res = { st: 200, o: null, status(c) { this.st = c; return this; }, json(o) { this.o = o; return this; } };
  await rota({ headers: chave === undefined ? {} : { 'x-admin-key': chave }, body: corpo }, res);
  return res;
}
const item = (sku, boas, defeito, indefinido, sem) => ({ sku, boas: boas || 0, defeito: defeito || 0, indefinido: indefinido || 0, sem_chegada: sem || 0 });

(async () => {
  const rotaCom = (cx, extra) => TD.criarRota(Object.assign({ supabase: () => cx.cliente, adminKey: () => CHAVE, obterEmpresa }, extra));

  // ── 1. a porta
  {
    const cx = banco([{ id: 1, nf_devolucao_id_bling: '111', tipo: 'aprovado', produto_sku: 'A', produto_qtd: 1 }]);
    const rota = rotaCom(cx);
    for (const [ch, qual] of [[undefined, 'sem a chave'], ['errada', 'chave errada'], [CHAVE + 'x', 'chave com um caractere a mais'], ['', 'chave vazia']]) {
      const r = await chamar(rota, { empresa: 'good', ids: ['111'] }, ch);
      ok(r.st === 403 && !r.o.triagens, '⚠️ ' + qual + ': 403');
    }
    ok(cx.pedidos.length === 0, '⚠️ sem a chave o banco nem e consultado');
    ok((await chamar(TD.criarRota({ supabase: () => cx.cliente, adminKey: () => '', obterEmpresa }), { empresa: 'good', ids: ['111'] }, '')).st === 403, '⚠️ servico sem ADMIN_KEY configurada: 403 (chave vazia nao abre)');
    ok((await chamar(rota, { empresa: 'nao-existe', ids: ['111'] }, CHAVE)).st === 400, '  empresa desconhecida: 400');
    for (const ids of [undefined, [], 'x', ['12a'], [{}], Array.from({ length: 51 }, (_, i) => String(i + 1))]) {
      ok((await chamar(rota, { empresa: 'good', ids }, CHAVE)).st === 400, '  ids invalidos (' + String(JSON.stringify(ids)).slice(0, 30) + '): 400');
    }
    ok(cx.pedidos.length === 0, '  e nada disso chegou ao banco');
    for (const emp of ['good', 'ambtotal', 'girassol']) {
      const c2 = banco([]); await chamar(rotaCom(c2), { empresa: emp, ids: ['111'] }, CHAVE);
      ok(c2.pedidos.length === 1 && c2.pedidos[0].tabela === obterEmpresa(emp).tabelas.devolucoes && c2.pedidos[0].coluna === 'nf_devolucao_id_bling', '⚠️ ' + emp + ' le a tabela DELA (' + c2.pedidos[0].tabela + ')');
    }
  }

  // ── 2 a 5. a composição
  {
    const LINHAS = [
      // GOOD: o caminho mora no tipo
      { id: 1, nf_devolucao_id_bling: '100', tipo: 'aprovado', status: 'pendente', produto_sku: 'LUM1', produto_qtd: 2, itens_devolvidos: [{ sku: 'LUM1', qtd: 2 }] },
      { id: 2, nf_devolucao_id_bling: '101', tipo: 'problema', status: 'concluido', produto_sku: 'LUM1', produto_qtd: 1, defeito_qtd: 1, itens_devolvidos: [{ sku: 'LUM1', qtd: 1 }] },
      { id: 3, nf_devolucao_id_bling: '102', tipo: 'divergente', status: 'pendente', produto_sku: 'G12-B-G9', produto_titulo: 'Globo G9', produto_qtd: 2,
        problema_descricao: '[DIVERGENTE por Diego] NF tinha SKU GLOBO12-BRANCO-2X, mas voltou SKU G12-B-G9 (Globo G9)' },
      // fabrica: aberto no status; concluido com a fila guardada no tipo
      { id: 4, nf_devolucao_id_bling: '200', tipo: 'devolucao', status: 'aprovado', produto_sku: 'ABJ', produto_qtd: 3, itens_devolvidos: [{ sku: 'ABJ', qtd: 3 }] },
      { id: 5, nf_devolucao_id_bling: '201', tipo: 'devolucao', status: 'problema', produto_sku: 'ABJ', produto_qtd: 1 },
      { id: 6, nf_devolucao_id_bling: '202', tipo: 'devolucao', status: 'divergente', produto_sku: 'ABJ', produto_qtd: 1 },
      { id: 18, nf_devolucao_id_bling: '204', tipo: 'divergente', status: 'concluido', produto_sku: 'ABJ', produto_titulo: 'Abajur', produto_qtd: null },
      // a mesma nota em duas caixas: uma certa e uma trocada
      { id: 19, nf_devolucao_id_bling: '205', tipo: 'aprovado', produto_sku: 'ABJ', produto_titulo: 'Abajur', produto_qtd: 1 },
      { id: 20, nf_devolucao_id_bling: '205', tipo: 'divergente', produto_sku: 'LUM9', produto_titulo: 'Luminaria', produto_qtd: 1 },
      { id: 21, nf_devolucao_id_bling: '205', tipo: 'divergente', produto_sku: 'abj', produto_titulo: 'Abajur', produto_qtd: 1 },
      { id: 7, nf_devolucao_id_bling: '203', tipo: 'problema', status: 'concluido', produto_sku: 'ABJ', produto_qtd: 1 },
      // a dividida: 2 boas + 1 com defeito, a MESMA nota; e um 2o produto so nas boas
      { id: 8, nf_devolucao_id_bling: '300', tipo: 'aprovado', grupo_triagem: 'g1', produto_sku: 'KIT', produto_qtd: 3, itens_devolvidos: [{ sku: 'KIT', qtd: 2, condicao: 'bom' }, { sku: 'cabo', qtd: 1, condicao: 'bom' }] },
      { id: 9, nf_devolucao_id_bling: '300', tipo: 'problema', grupo_triagem: 'g1', produto_sku: 'KIT', produto_qtd: 1, defeito_qtd: 1, itens_devolvidos: [{ sku: 'kit', qtd: 1, condicao: 'defeito' }] },
      // estornada sem retorno: tem card (na fila das aprovadas) e tem nota — nao chegou nada
      { id: 10, nf_devolucao_id_bling: '400', tipo: 'aprovado', produto_sku: 'LUM2', produto_qtd: 2, problema_descricao: marcadores.montarDescricao({ entrada_estoque: true, marketplace: 'ml' }) },
      { id: 22, nf_devolucao_id_bling: '401', tipo: 'divergente', produto_sku: 'LUM2', produto_titulo: 'Luminaria', produto_qtd: 1, problema_descricao: marcadores.montarDescricao({ entrada_estoque: true, marketplace: 'ml' }) },
      // excluido do ciclo: nao conta
      { id: 11, nf_devolucao_id_bling: '500', tipo: 'problema', produto_sku: 'LUM3', produto_qtd: 1, estado_atual: '[REGISTRO EXCLUIDO em 20/12] duplicado' },
      { id: 12, nf_devolucao_id_bling: '500', tipo: 'aprovado', produto_sku: 'LUM3', produto_qtd: 1 },
      // concluido ANTIGO da fabrica (tipo generico, status concluido): sem prova = indefinido; com prova = defeito
      { id: 13, nf_devolucao_id_bling: '600', tipo: 'devolucao', status: 'concluido', produto_sku: 'VELHO', produto_qtd: 2 },
      { id: 14, nf_devolucao_id_bling: '601', tipo: 'devolucao', status: 'concluido', produto_sku: 'VELHO', produto_qtd: 1, localizacao: 'DEF-A1' },
      // card antigo sem a lista e sem quantidade: a linha, 1 peca (o legado)
      { id: 15, nf_devolucao_id_bling: '700', tipo: 'aprovado', produto_sku: 'ANTIGO', produto_qtd: null },
      // aprovado com um item marcado defeito (nao deveria existir): o item nao vira boa
      { id: 16, nf_devolucao_id_bling: '800', tipo: 'aprovado', produto_sku: 'X', produto_qtd: 2, itens_devolvidos: [{ sku: 'X', qtd: 1, condicao: 'defeito' }, { sku: 'X', qtd: 1 }] },
      // card com dado pessoal na linha: nao pode sair
      { id: 17, nf_devolucao_id_bling: '900', tipo: 'aprovado', produto_sku: 'P', produto_qtd: 1, buyer_nome: 'Fulana de Tal', order_id: '2000012345678901', produto_valor_unit: 99 },
    ];
    const ids = ['100', '101', '102', '200', '201', '202', '203', '204', '205', '300', '400', '401', '500', '600', '601', '700', '800', '900', '999'];
    const cx = banco(LINHAS);
    const r = await chamar(rotaCom(cx), { empresa: 'good', ids }, CHAVE);
    const t = (r.o && r.o.triagens) || {};
    ok(r.st === 200 && r.o.ok === true, '  a rota respondeu 200');
    igual(t['100'], { registros: 1, itens: [item('LUM1', 2, 0)] }, '⚠️ GOOD aprovado: 2 BOAS');
    igual(t['101'], { registros: 1, itens: [item('LUM1', 0, 1)] }, '⚠️ GOOD problema (ja concluido): 1 com DEFEITO — concluir nao vira "boa"');
    const trocada = (o, n, titulo) => Object.assign(o, { trocadas: n }, titulo ? { titulo } : {});
    igual(t['102'], { registros: 1, itens: [trocada(item('G12-B-G9', 2, 0), 2, 'Globo G9')] }, '⚠️ GOOD divergente: o produto que VOLTOU, 2 boas (GERAL), marcado como trocado e com o nome dele');
    igual(t['200'], { registros: 1, itens: [item('ABJ', 3, 0)] }, '⚠️ fabrica aprovado (no status): 3 BOAS');
    igual(t['201'], { registros: 1, itens: [item('ABJ', 0, 1)] }, '⚠️ fabrica problema (no status): DEFEITO');
    igual(t['202'], { registros: 1, itens: [trocada(item('ABJ', 1, 0), 1)] }, '⚠️ fabrica divergente (no status): boa e trocada (sem titulo no card, nao inventa)');
    igual(t['204'], { registros: 1, itens: [trocada(item('ABJ', 1, 0), 1, 'Abajur')] }, '⚠️ fabrica divergente ja concluido (a fila guardada no tipo): boa e trocada');
    igual(t['205'], { registros: 3, itens: [trocada(item('ABJ', 2, 0), 1, 'Abajur'), trocada(item('LUM9', 1, 0), 1, 'Luminaria')] }, '⚠️ caixa certa e caixas trocadas na mesma nota: cada produto diz quantas vieram trocadas');
    igual(t['203'], { registros: 1, itens: [item('ABJ', 0, 1)] }, '⚠️ fabrica problema concluido (a fila guardada no tipo): DEFEITO');
    igual(t['300'], { registros: 2, itens: [item('KIT', 2, 1), item('cabo', 1, 0)] }, '⚠️ a DIVIDIDA soma os dois cards da nota: KIT 2 boas + 1 com defeito (o SKU casa sem ligar pra maiuscula), cabo 1 boa');
    igual(t['400'], { registros: 1, itens: [item('LUM2', 0, 0, 0, 2)] }, '⚠️ ESTORNADA SEM RETORNO: nao e peca boa pra guardar (sem_chegada 2, boas 0)');
    igual(t['401'], { registros: 1, itens: [item('LUM2', 0, 0, 0, 1)] }, '  nem marcada como divergente: o que nao chegou nao e peca trocada');
    igual(t['500'], { registros: 1, itens: [item('LUM3', 1, 0)] }, '⚠️ o card EXCLUIDO do ciclo nao conta (so o aprovado: 1 boa)');
    igual(t['600'], { registros: 1, itens: [item('VELHO', 0, 0, 2)] }, '⚠️ concluido antigo sem a fila e sem prova: INDEFINIDO — nunca "boa" no chute');
    igual(t['601'], { registros: 1, itens: [item('VELHO', 0, 1)] }, '⚠️ concluido antigo com a prova do problema (o local de guarda): DEFEITO');
    igual(t['700'], { registros: 1, itens: [item('ANTIGO', 1, 0)] }, '  card antigo sem a lista e sem quantidade: a linha, 1 peca');
    igual(t['800'], { registros: 1, itens: [item('X', 1, 1)] }, '⚠️ item marcado "defeito" dentro de um aprovado nao vira boa');
    ok(!('999' in t), '⚠️ a nota SEM card nao vem na resposta (o WMS sabe: ninguem triou)');
    const cru = JSON.stringify(r.o);
    ok(!/Fulana|2000012345678901|99\b|buyer|order_id|valor/.test(cru), '⚠️ a resposta so tem produto e quantidade — nada de cliente, pedido ou valor');
    ok(!/DIVERGENTE por|NF tinha SKU/.test(cru), '  nem o texto da triagem (que leva o nome de quem triou)');
    ok(/(^|, )produto_titulo(,|$)/.test(cx.pedidos[0].colunas), '  o titulo do que voltou e pedido ao banco (o WMS mostra o nome dele)');
    ok(cx.pedidos[0].colunas === TD.COLUNAS + ', nf_devolucao_deposito' && !/buyer|order_id|valor/.test(cx.pedidos[0].colunas), '  e nem pede essas colunas ao banco (31/12: + o deposito em que a nota entrou)');
  }

  // ── muitas linhas: le TODAS as paginas
  {
    const muitas = Array.from({ length: 2300 }, (_, i) => ({ id: i + 1, nf_devolucao_id_bling: '100', tipo: 'aprovado', produto_sku: 'A', produto_qtd: 1 }));
    const cx = banco(muitas);
    const r = await chamar(rotaCom(cx), { empresa: 'good', ids: ['100'] }, CHAVE);
    ok(r.st === 200 && r.o.triagens['100'].registros === 2300 && r.o.triagens['100'].itens[0].boas === 2300, '⚠️ 2.300 cards da mesma nota: soma todos (nao so a 1a pagina de 1.000): ' + (r.o.triagens && r.o.triagens['100'] && r.o.triagens['100'].registros));
  }

  // ── 7. as falhas
  {
    const l = [{ id: 1, nf_devolucao_id_bling: '100', tipo: 'aprovado', produto_sku: 'A', produto_qtd: 1 }];
    const r1 = await chamar(rotaCom(banco(l, { erroNaPagina: 1 })), { empresa: 'good', ids: ['100'] }, CHAVE);
    ok(r1.st === 500 && r1.o.ok === false && !r1.o.triagens, '⚠️ o banco respondeu erro: 500 — nunca "sem triagem"');
    const muitas = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, nf_devolucao_id_bling: '100', tipo: 'aprovado', produto_sku: 'A', produto_qtd: 1 }));
    const r2 = await chamar(rotaCom(banco(muitas, { erroNaPagina: 2 })), { empresa: 'good', ids: ['100'] }, CHAVE);
    ok(r2.st === 500 && !r2.o.triagens, '⚠️ erro na 2a pagina: 500 — nao responde com as 1.000 primeiras');
    const r3 = await chamar(TD.criarRota({ supabase: () => null, adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['100'] }, CHAVE);
    ok(r3.st === 500 && !r3.o.triagens, '  sem banco configurado: 500');
    const r4 = await chamar(TD.criarRota({ supabase: () => { throw new Error('boom com segredo ' + CHAVE); }, adminKey: () => CHAVE, obterEmpresa }), { empresa: 'good', ids: ['100'] }, CHAVE);
    ok(r4.st === 500 && !JSON.stringify(r4.o).includes(CHAVE), '⚠️ excecao: 500 sem repetir o erro cru (a chave nao sai)');
  }

  // ── a rota esta ligada no servidor, do lado da outra interna
  {
    const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
    ok(/app\.post\('\/api\/interno\/triagem-da-devolucao', express\.json\(\{ limit: '50kb' \}\), require\('\.\/lib\/triagem-da-devolucao'\)\.criarRota\(/.test(srv), '  server.js monta POST /api/interno/triagem-da-devolucao com a peca de producao');
  }

  console.log(falhas === 0 ? '\n✅ o WMS fica sabendo o que a triagem decidiu de cada nota de devolucao' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
