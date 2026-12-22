require('./_fonte-painel');   // fatia 0 (docs/MODULARIZACAO.md): le o painel com os modulos js-AMB/painel-*.js embutidos
// Roda com: node test/devolucao-parcial.test.js
//
// O TikTok abre UMA solicitacao de devolucao por ITEM da nota, cada uma com
// seu rastreio — o mesmo pedido volta em VARIAS CAIXAS, em dias diferentes.
//
// Medido no pedido 585110624384091852 da Girassol: nota com duas linhas de
// R$ 59,90 (total R$ 114,80), duas solicitacoes de R$ 57,40, dois rastreios,
// entregues em 31/07 e 03/08.
//
// Na bancada isso ja esta resolvido. Este modulo e o lado do ADMIN:
//   "faz tipo um merge, ou deixa o card tipo 1o Devolucao triada /
//    AGUARDADO 2a devolucao"
//   "As 2 sendo devolvidas e triadas, mudar a condicao do card, e saberei
//    q posso emitir a NF"

const dp = require('../lib/devolucao-parcial');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

// ── a chave e o PEDIDO, nao o envio ──────────────────────────────────
{
  ok(dp.chaveDoGrupo({ order_id: '585110624384091852' }) === '585110624384091852',
     'agrupa pelo PEDIDO');
  ok(dp.chaveDoGrupo({ order_id: '5851-1062/4384091852' }) === '585110624384091852',
     '  ignorando separadores');
  ok(dp.chaveDoGrupo({ shipment_id: '47501559178' }) === null,
     'SEM pedido nao agrupa — envio nao serve, e justamente o que MUDA entre as caixas');
  ok(dp.chaveDoGrupo(null) === null, 'nulo nao quebra');
}

// ── quantas caixas esperar, vindo da captura ─────────────────────────
{
  const capturadas = [
    { pedido: '585110624384091852', tipo_tiktok: 'RETURN_AND_REFUND', status: 'RETURN_OR_REFUND_REQUEST_COMPLETE' },
    { pedido: '585110624384091852', tipo_tiktok: 'RETURN_AND_REFUND', status: 'RETURN_OR_REFUND_REQUEST_COMPLETE' },
    // reembolso puro NAO vira caixa (metade das devolucoes do TikTok)
    { pedido: '585514776487560610', tipo_tiktok: 'REFUND', status: 'RETURN_OR_REFUND_REQUEST_COMPLETE' },
    // cancelada tambem nao
    { pedido: '585431760714434388', tipo_tiktok: 'RETURN_AND_REFUND', status: 'RETURN_OR_REFUND_REQUEST_CANCEL' },
  ];
  const mapa = dp.esperadoDeCapturadas(capturadas);
  ok(mapa['585110624384091852'] === 2, 'o pedido das duas caixas espera 2');
  ok(mapa['585514776487560610'] === undefined,
     'reembolso PURO nao entra: nunca vira caixa');
  ok(mapa['585431760714434388'] === undefined, 'cancelada tambem nao');
}

// ── o estado do grupo ────────────────────────────────────────────────
{
  const esperado = { '585110624384091852': 2 };

  // so a primeira caixa triada
  const uma = dp.agrupar(
    [{ id: 1, order_id: '585110624384091852', created_at: '2026-07-31T12:00:00Z' }],
    esperado);
  ok(uma.length === 1 && uma[0].vieram === 1 && uma[0].esperadas === 2,
     'com 1 de 2 triadas: sabe que vieram 1 e esperam 2');
  ok(uma[0].completo === false, '  e NAO esta completo');
  ok(uma[0].faltam === 1, '  falta 1 pacote');
  ok(/aguardando 1 pacote/.test(uma[0].rotulo), '  com rotulo dizendo isso: ' + uma[0].rotulo);

  // as duas triadas
  const duas = dp.agrupar([
    { id: 1, order_id: '585110624384091852', created_at: '2026-07-31T12:00:00Z' },
    { id: 2, order_id: '585110624384091852', created_at: '2026-08-03T13:00:00Z' },
  ], esperado);
  ok(duas[0].completo === true, 'com as 2 triadas: COMPLETO');
  ok(duas[0].faltam === 0, '  nada faltando');
  ok(/pode emitir a NF/.test(duas[0].rotulo), '  e o rotulo libera a emissao');
}

// ── na duvida, NAO libera ────────────────────────────────────────────
{
  // pedido que nao esta na captura: nao sei quantas esperar
  const semInfo = dp.agrupar(
    [{ id: 9, order_id: '999888777', created_at: '2026-08-01T10:00:00Z' }], {});
  ok(semInfo[0].esperadas === null, 'pedido fora da captura: esperado desconhecido');
  ok(semInfo[0].completo === false,
     '  e NAO se declara completo — emitir cedo e pior que esperar');
  ok(semInfo[0].parcial === false, '  triagem unica sem info nao vira "parcial"');
}

// ── anotar: campos NOVOS, sem mexer no que a tela ja usa ─────────────
{
  const triagens = [
    { id: 1, order_id: '585110624384091852', tipo: 'aprovado', produto_sku: 'KIT65', created_at: '2026-07-31T12:00:00Z' },
    { id: 2, order_id: '585110624384091852', tipo: 'aprovado', produto_sku: 'KIT9', created_at: '2026-08-03T13:00:00Z' },
    { id: 3, order_id: '111222333', tipo: 'aprovado', produto_sku: 'XYZ', created_at: '2026-08-05T09:00:00Z' },
  ];
  const anotadas = dp.anotar(triagens, { '585110624384091852': 2 });

  ok(anotadas.length === 3, 'devolve a MESMA quantidade de triagens');
  ok(anotadas[0].tipo === 'aprovado' && anotadas[0].produto_sku === 'KIT65',
     '  com os campos originais intactos (a tela ja os consome)');

  ok(anotadas[0].parcial && anotadas[0].parcial.esta === 1,
     'a 1a caixa sabe que e a numero 1');
  ok(anotadas[1].parcial && anotadas[1].parcial.esta === 2, '  e a 2a que e a numero 2');
  ok(anotadas[0].parcial.completo === true, '  as duas chegaram: completo');
  ok(anotadas[0].parcial.irmas.indexOf(2) !== -1, '  e cada uma conhece a irma');

  ok(!anotadas[2].parcial, 'triagem de pedido normal NAO ganha o campo (nao polui a tela)');
}

// ── ordem de chegada, nao de id ──────────────────────────────────────
{
  // a caixa gravada com id MENOR pode ter chegado depois
  const fora = dp.anotar([
    { id: 50, order_id: 'P1', created_at: '2026-08-10T10:00:00Z' },
    { id: 10, order_id: 'P1', created_at: '2026-08-01T10:00:00Z' },
  ], { P1: 2 });
  const a10 = fora.find((x) => x.id === 10);
  ok(a10.parcial.esta === 1, 'a ordem e por DATA de chegada, nao por id');
}

// ── 19/12 (auditoria do Codex, A301): UMA CAIXA DIVIDIDA E UMA CAIXA ──
//
// "Uma caixa dividida e anunciada como duas caixas recebidas." A triagem DIVIDIDA (pecas boas e com defeito no mesmo
// pacote) grava varios registros da MESMA caixa, ligados por `grupo_triagem`. A conta era por registro: num pedido que
// espera 2 caixas, a 1a — dividida — ja dava "Todas as 2 caixas chegaram — pode emitir a NF", com a 2a a caminho.
{
  const PED = '585110624384091852', esperado = { [PED]: 2 };
  const defeito = { id: 11, order_id: PED, tipo: 'problema', grupo_triagem: 'G-1', created_at: '2026-12-10T12:00:00Z' };
  const boas    = { id: 12, order_id: PED, tipo: 'aprovado', grupo_triagem: 'G-1', created_at: '2026-12-10T12:00:00Z' };

  // O CASO DA FICHA: os dois cartoes de UMA caixa, duas caixas esperadas
  const g = dp.agrupar([defeito, boas], esperado)[0];
  ok(g.vieram === 1 && g.esperadas === 2 && g.completo === false && g.faltam === 1,
     '⚠️ A301: a caixa dividida (2 cartoes, mesmo grupo) e UMA caixa — 1 de 2, NAO completo: ' + JSON.stringify([g.vieram, g.completo, g.faltam]));
  ok(g.rotulo === '1 de 2 caixas triadas — aguardando 1 pacote(s)', '  e o rotulo manda esperar: ' + g.rotulo);
  ok(!/pode emitir/.test(g.rotulo), '  nunca "pode emitir a NF" com uma caixa so');
  let an = dp.anotar([defeito, boas], esperado);
  ok(an[0].parcial.esta === 1 && an[1].parcial.esta === 1,
     '⚠️ A301: os dois cartoes da mesma caixa levam o MESMO numero (CAIXA 1/2 nos dois): ' + an.map((x) => x.parcial.esta));
  ok(an[0].parcial.completo === false && an[1].parcial.faltam === 1 && an[0].parcial.vieram === 1, '  e os dois dizem que falta 1');
  ok(an[0].parcial.irmas.join() === '12' && an[1].parcial.irmas.join() === '11', '  cada cartao continua conhecendo o outro (pra destacar juntos)');

  // so a SEGUNDA CAIXA FISICA completa a entrega
  const segunda = { id: 20, order_id: PED, tipo: 'aprovado', created_at: '2026-12-12T09:00:00Z' };
  const g2 = dp.agrupar([defeito, boas, segunda], esperado)[0];
  ok(g2.vieram === 2 && g2.completo === true && g2.faltam === 0 && /Todas as 2 caixas chegaram/.test(g2.rotulo),
     '⚠️ A301: a 2a caixa fisica chegou — agora sim completo: ' + g2.rotulo);
  an = dp.anotar([segunda, boas, defeito], esperado);
  ok(an.find((x) => x.id === 11).parcial.esta === 1 && an.find((x) => x.id === 12).parcial.esta === 1 && an.find((x) => x.id === 20).parcial.esta === 2,
     '  a dividida e a caixa 1 (nos dois cartoes), a outra e a caixa 2');

  // a 2a caixa TAMBEM dividida: duas caixas, quatro cartoes
  const d2a = { id: 21, order_id: PED, tipo: 'problema', grupo_triagem: 'G-2', created_at: '2026-12-12T09:00:00Z' };
  const d2b = { id: 22, order_id: PED, tipo: 'aprovado', grupo_triagem: 'G-2', created_at: '2026-12-12T09:00:01Z' };
  const g3 = dp.agrupar([defeito, boas, d2a, d2b], esperado)[0];
  ok(g3.vieram === 2 && g3.completo === true, '  duas caixas divididas (4 cartoes) = 2 caixas, nao 4');
  an = dp.anotar([defeito, boas, d2a, d2b], esperado);
  ok(an.map((x) => x.parcial.esta).join() === '1,1,2,2', '  numeradas por caixa: ' + an.map((x) => x.parcial.esta));

  // a dividida com um "problema" POR PRODUTO (A302): 3 cartoes, uma caixa
  const tres = [defeito, { id: 13, order_id: PED, tipo: 'problema', grupo_triagem: 'G-1', created_at: '2026-12-10T12:00:00Z' }, boas];
  ok(dp.agrupar(tres, esperado)[0].vieram === 1 && dp.agrupar(tres, esperado)[0].completo === false, '  3 cartoes da mesma caixa (um defeito por produto) continuam 1 caixa');

  // a ordem e a de chegada DA CAIXA (a hora do 1o registro dela), nao a do registro
  an = dp.anotar([{ id: 30, order_id: 'P9', created_at: '2026-12-01T10:00:00Z' },
                  { id: 31, order_id: 'P9', grupo_triagem: 'G-9', created_at: '2026-12-05T10:00:00Z' },
                  { id: 32, order_id: 'P9', grupo_triagem: 'G-9', created_at: '2026-11-30T08:00:00Z' }], { P9: 2 });
  ok(an.find((x) => x.id === 30).parcial.esta === 2 && an.find((x) => x.id === 31).parcial.esta === 1 && an.find((x) => x.id === 32).parcial.esta === 1,
     '  a caixa cujo 1o registro e mais antigo e a numero 1: ' + an.map((x) => x.id + '=' + x.parcial.esta));

  // caixa dividida SOZINHA (o pedido espera 1, ou a captura nao diz): nao e entrega em varias caixas — sem selo, sem "2 triagens"
  ok(dp.agrupar([defeito, boas], { [PED]: 1 })[0].parcial === false && dp.agrupar([defeito, boas], { [PED]: 1 })[0].completo === true,
     '⚠️ A301: dividida num pedido de 1 caixa — completa e SEM virar "varias caixas"');
  const soz = dp.agrupar([defeito, boas], {})[0];
  ok(soz.parcial === false && soz.rotulo === null && soz.vieram === 1, '  fora da captura: uma caixa, sem o "2 triagens deste pedido": ' + JSON.stringify([soz.parcial, soz.rotulo]));
  ok(dp.anotar([defeito, boas], {}).every((x) => !x.parcial), '  e os cartoes nao ganham o selo de caixa');

  // SEM o grupo (triagem de sempre, ou o banco ainda sem a coluna): cada registro e uma caixa, como antes
  for (const vazio of [undefined, null, '', '   ']) {
    const r = dp.agrupar([{ id: 1, order_id: PED, grupo_triagem: vazio, created_at: 'a' }, { id: 2, order_id: PED, grupo_triagem: vazio, created_at: 'b' }], esperado)[0];
    ok(r.vieram === 2 && r.completo === true, '  grupo ' + JSON.stringify(vazio) + ': 2 registros = 2 caixas (o de sempre)');
  }
  // grupos DIFERENTES sao caixas diferentes; o mesmo grupo com espaco em volta e o mesmo
  ok(dp.agrupar([{ id: 1, order_id: PED, grupo_triagem: 'A' }, { id: 2, order_id: PED, grupo_triagem: 'B' }], esperado)[0].vieram === 2, '  grupos diferentes = caixas diferentes');
  ok(dp.agrupar([{ id: 1, order_id: PED, grupo_triagem: 'A' }, { id: 2, order_id: PED, grupo_triagem: ' A ' }], esperado)[0].vieram === 1, '  o mesmo grupo (com espaco) = a mesma caixa');
  // o registro sintetico (estornada sem retorno) continua fora da conta, com ou sem grupo
  ok(dp.agrupar([defeito, boas, { id: 40, order_id: PED, problema_descricao: 'x [ESTORNADA SEM RETORNO]', created_at: 'z' }], esperado)[0].vieram === 1, '  e o registro sintetico continua nao contando');
  ok(dp.caixaDe({ id: 7 }) === 'r:7' && dp.caixaDe({ id: 7, grupo_triagem: 'G' }) === 'g:G' && dp.caixaDe({}, 3) === 'r:i3', '  a identidade da caixa: o grupo, ou o proprio registro');
}

// ── (A301) as duas rotas entregam o registro INTEIRO (com o grupo) pra conta ──
{
  const fs = require('fs');
  const path = require('path');
  const { entreMarcadores } = require('./_recorte');
  const RAIZ = path.join(__dirname, '..');
  const rotaGood = entreMarcadores(fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8'), "app.get('/api/admin/devolucoes', requerAdmin", 'devParcial.anotar(data,');
  ok(/\.from\('devolucoes'\)\s*\.select\('\*'\)/.test(rotaGood), 'GOOD: a lista do admin le o registro inteiro (o `grupo_triagem` chega na conta das caixas)');
  const db = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'lib-AMB', 'supabase-AMB.js'), 'utf8');
  const fila = entreMarcadores(db, 'async function listarFila(', 'async function obterTriagem(');
  ok(/\.select\('\*'\)/.test(fila), 'fabrica (AMB/Girassol): a fila tambem le o registro inteiro');
  const compat = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'lib-AMB', 'compat-AMB.js'), 'utf8');
  const cruz = entreMarcadores(compat, 'const conc = [];', 'devParcial.anotar(todas,');
  ok(/\.select\('\*'\)\.eq\('status', 'concluido'\)/.test(cruz), '  e as irmas ja concluidas idem');
}

// ── esta ligado na rota e no painel? ────────────────────────────────
{
  const fs = require('fs');
  const path = require('path');
  const RAIZ = path.join(__dirname, '..');
  const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  const PAINEL = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'painel-AMB.html'), 'utf8');

  ok(/devParcial\.anotar\(data, devParcial\.esperadoDeCapturadas/.test(SERVER),
     'a rota do admin cruza as triagens com as devolucoes capturadas');
  ok(/from\('devolucoes_capturadas'\)/.test(SERVER),
     '  buscando quantas caixas o marketplace disse que viriam');
  ok(/catch \(e\) \{[\s\S]{0,200}cruzamento de entrega parcial falhou/.test(SERVER),
     '  e falha no cruzamento NAO derruba a listagem (volta a ser a de antes)');
  ok(/pedidos\.slice\(i, i \+ 200\)/.test(SERVER) && !/pedidos\.slice\(0, 300\)/.test(SERVER),
     '  em lotes de 200 (sem corte nos 300 primeiros pedidos), pra nao montar um IN gigante');

  ok(/const multi = d\.parcial \|\| null;/.test(PAINEL), 'o painel le o campo novo');
  ok(/CAIXA ' \+ \(multi\.esta/.test(PAINEL), '  e mostra "CAIXA 1/2" no titulo');
  ok(/AGUARDANDO OUTRA CAIXA/.test(PAINEL),
     '  com aviso laranja enquanto falta caixa');
  ok(/TODAS AS CAIXAS CHEGARAM/.test(PAINEL), '  e verde quando fecha');
  ok(/Espere todas<\/b> antes de emitir a NF/.test(PAINEL),
     '  dizendo explicitamente pra nao emitir a NF antes');
  ok(/escapeHtml\(multi\.rotulo/.test(PAINEL), '  e o texto passa por escapeHtml');

  // nao confundir com o "parcial" que ja existia
  ok(/const ehParcial = \(d\.problema_descricao/.test(PAINEL),
     'o ehParcial antigo (menos itens DENTRO da caixa) continua existindo');
  ok(PAINEL.indexOf('badgeParcial}${badgeMulti}') !== -1,
     '  e as duas badges convivem no titulo, sem se substituir');
}

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
