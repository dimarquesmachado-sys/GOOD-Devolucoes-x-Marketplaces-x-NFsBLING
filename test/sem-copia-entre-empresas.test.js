require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
// Roda com: node test/sem-copia-entre-empresas.test.js
//
// [stated 04/09] "tá tudo em lib? se conectar mais outra empresa, já ta
// tudo no esquema?"
//
// Não estava. Medi os módulos duplicados entre GOOD e AMB:
//
//   ml-buscas      100% iguais  ← cópia byte a byte, unificado no b238
//   nf-pessoa       72%
//   defeitos-ciclo  71%
//   render-tokens   46%
//   magalu          24%
//   nf-nomes        20%
//   ml / ml-returns 15%
//   bling           11%
//
// A AMB importava só 2 arquivos da /lib compartilhada. Na prática é uma
// cópia paralela — e todo conserto vira dois consertos (a dívida que já
// apareceu várias vezes: "a AMB ficou pra trás").
//
// Este teste não conserta o passado; ele IMPEDE PIORAR:
//   - o que já foi unificado não pode voltar a ser copiado
//   - módulo NOVO nasce em /lib, não em cópia nos dois lados

const fs = require('fs');
const path = require('path');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const RAIZ = path.join(__dirname, '..');
const LIB = path.join(RAIZ, 'lib');
const LIB_AMB = path.join(RAIZ, 'amb-devolucoes', 'lib-AMB');

// ── o que já foi unificado NÃO pode voltar a ter cópia ───────────────
{
  const unificados = ['ml-buscas', 'ritmo-bling', 'nf-pessoa', 'render-tokens', 'defeitos-ciclo'];   // cresce a cada unificação
  for (const nome of unificados) {
    const naLib = fs.existsSync(path.join(LIB, nome + '.js'));
    const copias = fs.readdirSync(LIB_AMB)
      .filter((f) => f === nome + '.js' || f === nome + '-AMB.js');
    ok(naLib, nome + ': existe em /lib');
    ok(copias.length === 0,
       '  e NAO tem copia na AMB' + (copias.length ? ' (VOLTOU: ' + copias.join(', ') + ')' : ''));
  }
}

// ── e a AMB usa mesmo a versão comum, não uma cópia escondida ────────
{
  const app = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'app-AMB.js'), 'utf8');
  ok(/require\('\.\.\/lib\/ml-buscas'\)/.test(app),
     'app-AMB importa `ml-buscas` da /lib comum');
  ok(/require\('\.\.\/lib\/defeitos-ciclo'\)/.test(app),
     'app-AMB importa `defeitos-ciclo` da /lib comum');
  const semComentarios = app.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  ok(!/require\([^)]*defeitos-ciclo-AMB/.test(semComentarios),
     'app-AMB não volta a importar a cópia do ciclo de defeitos');
  // ⚠️ b445 (Codex, P1) - `ritmo-bling` SAIU da lista de "AMB importa": o
  // proprio import era o bug. `lib/ritmo-bling.js` e o portao SINGLETON da
  // GOOD, com a conta cravada em 'good' — a AMB/Girassol importava ele so
  // pra pedir vez na cota de OUTRA empresa (identificar-AMB.js, com
  // `semRitmo` pra nao contar 2x). O conserto nao foi trazer uma copia:
  // foi parar de usar o modulo errado. Quem cobre a AMB agora e
  // `lib/ritmo-por-empresa.js` (fila POR EMPRESA, tambem em /lib — nasceu
  // compartilhada, sem copia em lib-AMB, como a regra pede) — ver o bloco
  // "AMB usa o ritmo POR EMPRESA" no test/ritmo-por-empresa.test.js.
  //
  // O bloco de cima (linha 37) continua garantindo que `ritmo-bling`
  // segue existindo em /lib e sem copia em lib-AMB — so a AMB PRECISAR
  // dele e que deixou de ser verdade.
}

// ── módulo NOVO nasce compartilhado ──────────────────────────────────
//
// A regra do dono desde 17/08: "peça nova = código ÚNICO em /lib com a
// empresa como PARÂMETRO". Se aparecer um par novo (X.js na lib e X-AMB.js
// na AMB) que não está na lista de dívida conhecida, é regressão.
//
// 18/12/2026 (auditoria do Codex, A339) — a lista de "divida conhecida" tinha VINTE nomes, mas so DOIS pares ainda existem
// (bling e ml). Os outros 18 eram tolerancia velha: recriar `lib/shopee.js` ao lado de `lib-AMB/shopee-AMB.js` (ou qualquer
// copia ja unificada) passava pelo filtro em silencio. Agora a lista e o INVENTARIO de hoje, cada par com o porque, e o teste
// cobra os dois lados: par novo fora da lista = copia nova; par da lista que sumiu = a tolerancia sai junto.
{
  const PARES_TOLERADOS = {
    bling: 'DIVIDA: o cliente do Bling ainda e copia (lib/bling.js x lib-AMB/bling-AMB.js) — a ultima que sobrou '
      + '(docs/ESTADO-MULTILOJA.md); sai desta lista quando for unificado',
    ml: 'ADAPTADOR, nao copia: lib/ml.js so embrulha a peca unica lib-AMB/ml-AMB.js (b702)',
  };
  // a regra, separada dos arquivos: os nomes de /lib e de lib-AMB entram, os pares problematicos saem
  function conferirPares(arquivosLib, arquivosLibAmb, tolerados) {
    const naLib = new Set(arquivosLib.filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)));
    const pares = new Set();
    for (const f of arquivosLibAmb) {
      if (!f.endsWith('.js')) continue;
      const base = f.replace(/-AMB\.js$/, '').replace(/\.js$/, '');
      if (naLib.has(base)) pares.add(base);
    }
    return {
      novas: [...pares].filter((b) => !Object.prototype.hasOwnProperty.call(tolerados, b)),
      sumiram: Object.keys(tolerados).filter((b) => !pares.has(b)),
    };
  }

  const hoje = conferirPares(fs.readdirSync(LIB), fs.readdirSync(LIB_AMB), PARES_TOLERADOS);
  ok(hoje.novas.length === 0,
     'nenhuma copia NOVA entre GOOD e AMB'
     + (hoje.novas.length ? ' (peca nova deve nascer em /lib: ' + hoje.novas.join(', ') + ')' : ''));
  ok(hoje.sumiram.length === 0,
     '⚠️ toda tolerancia da lista ainda corresponde a um par de verdade'
     + (hoje.sumiram.length ? ' (o par ' + hoje.sumiram.join(', ') + ' sumiu — tire da lista, senao uma copia nova com esse nome passa calada)' : ''));
  // o adaptador tolerado continua sendo adaptador: importa a peca unica e nao a reescreve
  const mlGood = fs.readFileSync(path.join(LIB, 'ml.js'), 'utf8');
  ok(/require\('\.\.\/amb-devolucoes\/lib-AMB\/ml-AMB'\)/.test(mlGood) && mlGood.split('\n').length < 120,
     '  lib/ml.js segue ADAPTADOR (importa a peca unica e e pequeno) — virou copia de novo? entao sai da tolerancia');

  // a regra, com as listas simuladas (o caso do Codex): recriar a copia da Shopee e rejeitado; o adaptador historico passa
  const libSim = ['bling.js', 'ml.js', 'shopee.js', 'empresas.js'];
  const ambSim = ['bling-AMB.js', 'ml-AMB.js', 'shopee-AMB.js', 'app.js'];
  const sim = conferirPares(libSim, ambSim, PARES_TOLERADOS);
  ok(sim.novas.length === 1 && sim.novas[0] === 'shopee',
     '⚠️ recriar lib/shopee.js ao lado de shopee-AMB.js e REJEITADO (antes passava pela tolerancia velha)');
  ok(!sim.novas.includes('ml') && !sim.novas.includes('bling'), '  e os pares do inventario (o adaptador e a divida) passam');
  ok(conferirPares(['ml.js'], ['ml-AMB.js'], PARES_TOLERADOS).sumiram.join() === 'bling',
     '  e o par da lista que deixou de existir e cobrado');
}

// ── b241.1: UNIFICAR NAO PODE PERDER FUNCIONALIDADE ─────────────────
//
// Ao unificar o `render-tokens` eu adotei a versao da AMB (que tinha uma
// trava a mais) e PERDI a fila unica, que so existia na da GOOD. Escrevi no
// commit que "a fila continua existindo" — e nao existia. Unificacao tem
// dois lados, e eu conferi so um.
//
// Estas sao as protecoes que o modulo comum PRECISA ter, cada uma vinda de
// um lado. Se um proximo merge derrubar qualquer uma, o teste acusa.
{
  const rt = fs.readFileSync(path.join(RAIZ, 'lib', 'render-tokens.js'), 'utf8');
  const protecoes = [
    // ⚠️ procurar so o NOME nao serve: ele aparece em 3 linhas, entao
    // apagar a declaracao deixava o teste verde (testei). A checagem e
    // sobre o COMPORTAMENTO: declarada, encadeada e reatribuida.
    ['fila unica declarada (GOOD)', /let filaRenderGlobal = Promise\.resolve\(\)/,
     'sem ela, duas rotacoes simultaneas se sobrescrevem'],
    ['  e a gravacao entra nela', /filaRenderGlobal\.then\(/,
     'declarar sem usar nao serializa nada'],
    ['  e a fila avanca', /filaRenderGlobal = minhaVez/,
     'sem reatribuir, a 3a chamada nao espera a 2a'],
    ['aborta lista minuscula (GOOD)', /length < 5/,
     'paginacao falha nao pode virar PUT que zera o ambiente'],
    ['aborta encolhimento (veio da AMB)', /maiorListaVista/,
     'o piso de 5 nao protege contra lista com "quase tudo"'],
    ['pagina o GET (os dois)', /limit=100|cursor/,
     'sem paginar, o PUT apaga o que ficou de fora'],
  ];
  for (const [nome, re, porque] of protecoes) {
    ok(re.test(rt), 'render-tokens tem: ' + nome + (re.test(rt) ? '' : ' — ' + porque));
  }
  // e nao pode carregar a si mesmo
  ok(!/require\('\.\.\/\.\.\/lib\/render-tokens'\)/.test(rt),
     '  e nao tenta se carregar por require (ponte da epoca da copia)');
}

// ── b806 (V-21): a fabrica mora em UM lugar so — amb-devolucoes/ ─────
// Ate o b805 havia uma pasta `lib-AMB/` na RAIZ com 6 copias velhas de modulos da fabrica (o magalu com 211 linhas,
// contra 794 do de verdade). Nenhum codigo carregava e a verifica nem olhava — mas quem procurava um texto achava o
// arquivo errado (a copia ainda dizia "Magalu da AMB", que o V-17 tirou do de verdade).
{
  const fora = [];
  const andar = (dir, rel) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.name === 'node_modules' || d.name === '.git') continue;
      const r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) { if (r !== 'amb-devolucoes') andar(path.join(dir, d.name), r); }
      else if (/-AMB\.js$/.test(d.name)) fora.push(r);
    }
  };
  andar(RAIZ, '');
  ok(fora.length === 0, '⚠️ todo modulo *-AMB.js mora em amb-devolucoes/ — nenhuma copia solta em outra pasta' + (fora.length ? ' — fora: ' + fora.sort().join(', ') : ''));
}

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
