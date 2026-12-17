'use strict';
// 13/12 (Norte do Codex · passo 06) — a regra da triagem dividida (lib/triagem-dividida.js), sem servidor:
//   - dividir: cada item vira a parte com DEFEITO (voltaram − boas) e a parte BOA (boas), cada uma com a condicao;
//     0 boas e "todas boas" NAO sao divisao (o Problema e o Incluir estoque de sempre); boas fora de 0..voltaram, nao;
//   - o par: cada registro so com o que e dele (lista, quantidade, rotulo, preco do PROPRIO item); as boas sem fotos,
//     sem local, sem qtd de defeito;
//   - a chave do grupo; a coluna que falta; a porta (dois envios com a mesma chave ao mesmo tempo = UMA gravacao);
//   - a sonda: "sim" fica guardado, "falta a coluna" por um tempo, erro de rede nao guarda (nao sei != nao existe).
// O app inteiro, no banco de verdade, nas 3 empresas: test/triagem-dividida.test.js. Roda com: node test/triagem-dividida-lib.test.js
const TD = require('../lib/triagem-dividida');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const J = JSON.stringify;

(async () => {
  // ── dividir ──
  const d1 = TD.dividirItens([{ sku: 'A', titulo: 'Abajur', qtd: 3, valor_unit: 50, boas: 2 }]);
  ok(d1.ok && J(d1.defeito) === J([{ sku: 'A', titulo: 'Abajur', qtd: 1, valor_unit: 50, condicao: 'defeito' }])
    && J(d1.boas) === J([{ sku: 'A', titulo: 'Abajur', qtd: 2, valor_unit: 50, condicao: 'bom' }]) && d1.qtdDefeito === 1 && d1.qtdBoas === 2,
    '⚠️ 3 voltaram, 2 boas: 1 com defeito + 2 boas, cada parte com a condicao — ' + J(d1));
  const d2 = TD.dividirItens([{ sku: 'A', qtd: 2, valor_unit: 10, boas: 2 }, { sku: 'B', qtd: 1, valor_unit: 99, boas: 0 }]);
  ok(d2.ok && J(d2.defeito.map((x) => x.sku + 'x' + x.qtd)) === J(['Bx1']) && J(d2.boas.map((x) => x.sku + 'x' + x.qtd)) === J(['Ax2']),
    '⚠️ dois produtos (A: 2 boas; B: 1 com defeito): cada parte so com o que e dela');
  ok(!TD.dividirItens([{ sku: 'A', qtd: 3, boas: 0 }]).ok && /Problema de sempre/.test(TD.dividirItens([{ sku: 'A', qtd: 3 }]).erro), '  0 boas (ou boas em branco): nao e divisao — e o Problema de sempre');
  ok(/Incluir estoque/.test(TD.dividirItens([{ sku: 'A', qtd: 2, boas: 2 }]).erro), '  todas boas: nao e divisao — e o Incluir estoque');
  ok(!TD.dividirItens([{ sku: 'A', qtd: 2, boas: 3 }]).ok && !TD.dividirItens([{ sku: 'A', qtd: 2, boas: -1 }]).ok && !TD.dividirItens([{ sku: 'A', qtd: 2, boas: 1.5 }]).ok
    && !TD.dividirItens([{ sku: 'A', qtd: 0, boas: 0 }]).ok && !TD.dividirItens([]).ok && !TD.dividirItens(null).ok,
    '  boas fora de 0..voltaram, quantidade invalida, lista vazia: recusado (400), nada vira chute');
  ok(TD.dividirItens([{ sku: 'A', qtd: 2, boas: 1, valor_unit: null }]).defeito[0].valor_unit === null, '  item sem preco continua sem preco (nunca o de outro)');

  // ── o par ──
  const dados = { shipment_id: 'S1', order_id: 'P1', nf_numero: '123', produto_sku: 'A', produto_titulo: 'Abajur da busca', produto_valor_unit: 77,
    itens_devolvidos: [], fotos: ['f1', 'f2'], localizacao: 'DEF-1', defeito_qtd: 9, descricao: 'trincado', sem_fotos: true };
  const par = TD.montarPar(dados, d2);
  ok(par.problema.shipment_id === 'S1' && par.aprovado.shipment_id === 'S1' && par.aprovado.nf_numero === '123' && par.problema.order_id === 'P1',
    '⚠️ os dois com a busca ja feita (mesmo pedido, mesma NF de origem)');
  ok(par.problema.produto_sku === 'B' && par.problema.produto_qtd === 1 && par.problema.defeito_qtd === 1 && par.problema.produto_valor_unit === 99
    && J(par.problema.itens_devolvidos.map((x) => x.condicao)) === J(['defeito']) && par.problema.localizacao === 'DEF-1' && par.problema.fotos.length === 2,
    '⚠️ problema: so o defeito (B×1, defeito_qtd 1, preco do B), com as fotos e o local');
  ok(par.aprovado.produto_sku === 'A' && par.aprovado.produto_qtd === 2 && par.aprovado.defeito_qtd === null && par.aprovado.localizacao === null
    && par.aprovado.fotos.length === 0 && par.aprovado.sem_fotos === false && J(par.aprovado.itens_devolvidos.map((x) => x.condicao)) === J(['bom']) && par.aprovado.produto_valor_unit === 10,
    '⚠️ aprovado: so as boas (A×2, preco do A), sem fotos, sem local, sem qtd de defeito');
  const p3 = TD.montarPar(dados, TD.dividirItens([{ sku: 'A', qtd: 3, boas: 1, valor_unit: null }]));
  const p4 = TD.montarPar(dados, TD.dividirItens([{ sku: 'Z', qtd: 3, boas: 1, valor_unit: null }]));
  ok(p3.problema.produto_valor_unit === 77 && p3.problema.produto_titulo === 'Abajur da busca' && p4.problema.produto_valor_unit === null && p4.problema.produto_titulo === null,
    '  sem preco no item: o da busca SO quando e o mesmo produto (o Z nao herda o preco nem o nome do A)');
  ok(/^Aprovado por esto \[bipagem OK\] \[DIVIDIDA: 2 boa\(s\) aqui; 1 com defeito no card de problema\]$/.test(TD.descricaoDasBoas('esto', d2, false))
    && /^\[RE-BIPE\] Aprovado por/.test(TD.descricaoDasBoas('esto', d2, true)), '  o card das boas diz que e metade de uma triagem (e o "por" continua lido pela tela)');

  // ── chave, coluna, porta ──
  ok(TD.chaveDoGrupo('a1b2c3d4-e5f6-4789-9abc-def012345678') && !TD.chaveDoGrupo('') && !TD.chaveDoGrupo('curta') && !TD.chaveDoGrupo('x'.repeat(65)) && !TD.chaveDoGrupo("a'; drop"),
    '  a chave do grupo: so letras, numeros, - e _ (8 a 64)');
  ok(TD.colunaDoGrupoFalta({ message: "Could not find the 'grupo_triagem' column of 'devolucoes' in the schema cache" }) && TD.colunaDoGrupoFalta('column devolucoes.grupo_triagem does not exist')
    && !TD.colunaDoGrupoFalta({ message: 'fetch failed' }) && !TD.colunaDoGrupoFalta(null), '  reconhece a coluna que falta (e so ela)');
  const porta = TD.umaVezPorChave();
  let gravou = 0;
  const lento = () => new Promise((r) => setTimeout(() => { gravou++; r({ status: 200, n: gravou }); }, 50));
  const [x, y] = await Promise.all([porta('K1', lento), porta('K1', lento)]);
  const z = await porta('K1', lento);
  ok(gravou === 2 && x === y && x.n === 1 && z.n === 2, '⚠️ dois envios da MESMA chave ao mesmo tempo: UMA gravacao, a mesma resposta pros dois (o seguinte roda de novo — e la dentro o banco diz "ja gravado")');

  // ── a sonda ──
  let consultas = 0, resposta = { error: { message: 'column devolucoes.grupo_triagem does not exist' } };
  const sonda = TD.sondaDaColuna(async () => { consultas++; return resposta; }, 40);
  const s1 = await sonda(), s2 = await sonda();
  ok(s1.disponivel === false && /sql\/2026-12-13-grupo-triagem\.sql/.test(s1.motivo) && consultas === 1 && s2.disponivel === false, '  sem a coluna: indisponivel, diz o SQL que falta, e guarda a resposta por um tempo');
  await new Promise((r) => setTimeout(r, 60));
  resposta = { error: null };
  const s3 = await sonda(); const s4 = await sonda();
  ok(s3.disponivel === true && s4.disponivel === true && consultas === 2, '  rodou o SQL: passado o tempo, disponivel — e o "sim" fica guardado');
  let n2 = 0;
  const sondaRede = TD.sondaDaColuna(async () => { n2++; throw new Error('fetch failed'); }, 60000);
  const r1 = await sondaRede(), r2 = await sondaRede();
  ok(r1.disponivel === false && /nao deu pra conferir/.test(r1.motivo) && n2 === 2 && r2.disponivel === false, '  erro de rede: indisponivel AGORA, mas nao guarda o "nao" (nao sei != nao existe)');

  const divP = TD.dividirItens([{ sku: 'A', qtd: 3, boas: 2 }]);
  const dd = TD.descricaoDoDefeito('[Reportado por ana] riscado', divP);
  ok(dd.indexOf('[Reportado por ana]') === 0 && /\[DIVIDIDA: 1 com defeito aqui; 2 boa\(s\)/.test(dd), '  o card do defeito leva a marca da dividida (o painel trava o "emitir direto" por ela)');

  // ── (17/12, Codex A302; o dono: "Uma ficha por produto") o grupo: UMA ficha por produto com defeito ──
  const dG = TD.dividirItens([{ sku: 'A', titulo: 'Luminaria', qtd: 2, valor_unit: 30, boas: 1 }, { sku: 'B', titulo: 'Abajur', qtd: 1, valor_unit: 80, boas: 0 }]);
  const g = TD.montarGrupo(dados, dG);
  ok(g.problemas.length === 2 && J(g.problemas.map((x) => [x.dados.produto_sku, x.dados.produto_qtd, x.dados.defeito_qtd, x.dados.produto_valor_unit, x.dados.itens_devolvidos.map((i) => i.sku + 'x' + i.qtd)]))
    === J([['A', 1, 1, 30, ['Ax1']], ['B', 1, 1, 80, ['Bx1']]]) && g.problemas.every((x) => x.dados.localizacao === 'DEF-1' && x.dados.fotos.length === 2),
    '⚠️ dois produtos com defeito: duas fichas (A×1, B×1), cada uma com o SKU, o preco e a lista DELA, com as fotos e o local');
  ok(g.aprovado.produto_sku === 'A' && g.aprovado.produto_qtd === 1 && g.aprovado.defeito_qtd === null && g.aprovado.fotos.length === 0, '  as boas: so A×1, sem fotos nem qtd de defeito');
  ok(/mais 1 ficha/.test(TD.descricaoDoDefeito('x', g.problemas[0].div)) && !/ficha/.test(TD.descricaoDoDefeito('x', TD.montarGrupo(dados, d2).problemas[0].div)),
    '  a ficha diz que o pacote tem outra — e a unica nao diz nada a mais');
  ok(J(TD.montarGrupo(dados, d2).problemas[0].dados) === J(Object.assign({}, par.problema, { defeito_qtd: 1 })), '  um produto so com defeito: a mesma ficha que o par montava');

  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
