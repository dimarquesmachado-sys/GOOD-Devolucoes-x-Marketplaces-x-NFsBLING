require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
// b562 - COPIA do teste da GOOD rodando SOBRE a copia unica do indice: as regras 'GOOD:' valem para ela.
// Roda com: node test/busca-nome-teto.test.js
//
// ⚠️ RECLAMAÇÃO REAL DO DONO (10/09): buscou "charles" e passou de 3
// minutos olhando a tela. *"não posso esperar infinito pra 1 simples
// busca"*.
//
// A CONTA, medida: teto de 80 páginas × 400ms de pausa = 32s só de espera,
// mais o tempo de resposta do Bling por página (no /health: 422ms típico,
// 1481ms no pior). Dá 66s no melhor caso e 150s no pior — e isso SEM
// nenhum 429. Com retry (2+4+6s por página) explode.
//
// A busca fria varria até 8.000 notas antes de responder qualquer coisa.

const fs = require('fs');
const path = require('path');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const RAIZ = path.join(__dirname, '..');
// ⚠️ as DUAS empresas — a AMB tinha o mesmo `await` sem teto na linha 366,
// e conferir o outro lado antes de subir e regra da casa.
const MODULOS = [
  ['amb-devolucoes/lib-AMB/nf-nomes-AMB.js', 'GOOD'],
  ['amb-devolucoes/lib-AMB/nf-nomes-AMB.js', 'AMB'],
];
const semComent = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const lerCodigo = (p) => semComent(fs.readFileSync(path.join(RAIZ, p), 'utf8'));
const codigo = lerCodigo('amb-devolucoes/lib-AMB/nf-nomes-AMB.js');   // b565: a GOOD usa a copia unica desde o #458

// ── ⚠️ o teto de espera é do ESTOQUISTA, não do índice ──────────────
{
  ok(/Promise\.race\(/.test(codigo),
     'a busca fria NAO espera o indice inteiro (Promise.race com teto)');
  ok(/NF_NOMES_TETO_BUSCA_MS/.test(codigo),
     '  e o teto e ajustavel por env (sem deploy)');

  const m = /NF_NOMES_TETO_BUSCA_MS \|\| (\d+)/.exec(codigo);
  ok(!!m && Number(m[1]) <= 20000,
     '  ⚠️ e o padrao e curto (' + (m ? m[1] : '?') + 'ms) — ninguem espera olhando a tela');
}

// ── ⚠️ e o PARCIAL é publicado, senão o teto devolveria vazio ───────
//
// A publicação era atômica no fim: bom desenho, mas uma busca que espera
// 12s e desiste receberia um índice VAZIO. O teto sozinho não resolveria
// nada — é a dupla que funciona.
{
  ok(/pg % 10 === 0/.test(codigo),
     'o indice parcial e publicado durante a varredura');
  ok(/IDX\.parcialAte = pg/.test(codigo),
     '  marcado como parcial');

  // ⚠️ e `ts` NÃO é carimbado no parcial: o índice está usável mas não
  // completo, e a próxima busca deve continuar reconstruindo.
  const iParcial = codigo.indexOf('pg % 10 === 0');
  const bloco = codigo.slice(iParcial, iParcial + 400);
  ok(!/IDX\.ts = /.test(bloco),
     '  ⚠️ mas NAO carimba `ts` (senao pareceria completo e pararia de reconstruir)');
}

// ── e o estado do índice fica VISÍVEL ───────────────────────────────
//
// ⚠️ Não estava exposto em lugar nenhum — e é ele que decide se a busca
// responde na hora ou leva minutos. "A busca está lenta" não tinha como
// ser diagnosticado sem ler código.
{
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  ok(/indice_nomes: \(\(\) =>/.test(srv), 'o /health mostra o estado do indice');
  ok(/nfNomes\.statusIndice\(\)/.test(srv), '  usando o statusIndice que ja existia');
}

// ── ⚠️ P1: o parcial NAO substitui um indice completo ───────────────
//
// Minha 1a versao publicava sempre — e numa reconstrucao QUENTE isso
// trocava os mapas completos de 120 dias pelas primeiras paginas, com o
// `ts` antigo mantido. As buscas passariam a NAO ACHAR notas que hoje
// acham: eu pioraria o caso que funciona.
{
  ok(/const primeiraMontagem = !IDX\.ts/.test(codigo),
     '⚠️ o parcial so e publicado na PRIMEIRA montagem');
  // b277: publica a cada 3 paginas na 1a montagem (era so na 3 e depois de
  // 10 em 10). Com o passe curto em 10 paginas, aquele vao era longo.
  ok(/primeiraMontagem && \(pg % 3 === 0/.test(codigo),
     '  e publica a cada 3 paginas na 1a montagem (checkpoint cedo e frequente)');
}

// ── ⚠️ P1: a construcao em andamento e REUSADA ──────────────────────
//
// Depois do timeout o `ts` fica zero de propósito, e isso fazia CADA busca
// seguinte começar OUTRA varredura de 80 páginas. O estoquista que não acha
// e busca de novo — comportamento natural — dobrava o tráfego do Bling.
{
  ok(/IDX\.emConstrucao/.test(codigo),
     '⚠️ a construcao em andamento e guardada e REUSADA');
  ok(/if \(!IDX\.emConstrucao\)/.test(codigo),
     '  quem chega no meio espera a mesma, nao abre a sua');
}

// ── ⚠️ P1: quem chama sabe que o indice esta parcial ────────────────
//
// Sem isto, "nao achei" (definitivo) e "ainda nao varri essa pagina"
// (temporario) chegam iguais na tela — e o estoquista desiste de uma
// devolucao que EXISTE.
{
  ok(/parcial_ate_pagina/.test(codigo), 'o statusIndice expoe o parcial');
  ok(/indiceParcial/.test(codigo), '  e a busca marca isso no retorno');
}

// ── ⚠️ P2: o build orfao vira cancelavel ────────────────────────────
//
// Ele nasce com `deFundo = false` (ninguem tinha indice pra servir), e isso
// esta certo ENQUANTO o estoquista espera. Depois do timeout ninguem espera
// mais — e sem reclassificar, um SIGTERM nao cancelaria a varredura orfa.
{
  ok(/IDX\.viroufundo = true/.test(codigo),
     '⚠️ apos o timeout, o build e reclassificado como de fundo');
  ok(/deFundo \|\| IDX\.viroufundo/.test(codigo),
     '  e as pausas consultam isso (senao a drenagem nao cancela)');
}

// ── ⚠️ e a AMB tem o mesmo teto ─────────────────────────────────────
{
  for (const [arq, nome] of MODULOS) {
    const c = lerCodigo(arq);
    ok(/Promise\.race\(/.test(c), nome + ': a busca fria tem teto de espera');
    ok(/pg % 3 === 0 \|\| pg % 10 === 0/.test(c) || /pg === 3 \|\| pg % 10 === 0/.test(c),
       '  e publica o parcial durante a varredura');
    ok(/primeiraMontagem/.test(c), '  ⚠️ so na 1a montagem (nao substitui indice completo)');
    ok(/IDX\.emConstrucao/.test(c), '  e reusa a construcao em andamento');
    ok(/viroufundo/.test(c), '  e o build orfao vira cancelavel');
  }
}

// ── ⚠️ P2 (auditoria): o `chamarBling` tambem precisa saber que virou
// fundo, nao so o `pausar` ──────────────────────────────────────────
//
// A b268.1 corrigiu a CANCELABILIDADE (drenagem.pausar considera
// `viroufundo`) mas nao a PRIORIDADE: o build orfao continuava se
// anunciando como INTERATIVO pro portao de ritmo do Bling
// (`chamarBling(url, { fundo: deFundo })`), furando a fila de trafego
// real mesmo com ninguem mais esperando por ele.
{
  ok(/fundo: deFundo \|\| IDX\.viroufundo/.test(codigo),
     'GOOD: chamarBling tambem reclassifica a prioridade apos o timeout');
}

// ── ⚠️ P1 (auditoria): quem CONSOME a busca (server.js / app-AMB.js)
// tambem precisa saber que o indice esta parcial ────────────────────
//
// A b268.1 deixou `indiceParcial`/`parcial_ate_pagina` visiveis DENTRO
// do modulo (statusIndice/buscarPorNome), mas as rotas que de fato
// respondem ao estoquista (identificar da GOOD e da AMB) nunca liam
// esses campos -- um nome cuja NF esta numa pagina ainda nao lida
// continuava virando 404 comum, indistinguivel de 'nao existe'.
{
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  // b275: o campo agora cobre VAZIO tambem (`rN.montando`), nao so parcial
  ok(/indice_incompleto: !!\(rN\.montando \|\| rN\.indiceParcial\)/.test(srv),
     'GOOD: a rota repassa o indice_incompleto (vazio OU parcial)');
  ok(/indice_nomes_vazio/.test(srv),
     '  ⚠️ e distingue VAZIO de parcial (a espera e diferente)');

  // ── ⚠️ e o aviso aparece TAMBEM quando a busca ACHA ──────────────
  //
  // O aviso só existia no caminho de 404. O dono buscou "charles" com o
  // índice a meio caminho, recebeu 2 NFs — e existem 5. Sem aviso, a lista
  // PARECE completa.
  //
  // ⚠️ É pior que o caso anterior: "não achei nada" ao menos faz duvidar;
  // "achei 2" faz escolher entre os 2, ou concluir que a devolução da caixa
  // não está no sistema. A resposta parcial se disfarça de completa.
  {
    const i = srv.indexOf('Confere com a CAIXA e escolhe abaixo');
    const bloco = srv.slice(i, i + 900);
    ok(/rN\.montando \|\| rN\.indiceParcial/.test(bloco),
       '⚠️ a resposta de SUCESSO tambem avisa se o indice esta incompleto');
    ok(/pode haver MAIS NFs/.test(bloco),
       '  dizendo que pode haver mais (a lista nao e definitiva)');
  }
  ok(/notaIndiceParcial/.test(srv),
     '  e avisa o estoquista no texto do erro (nao so no JSON cru)');

  const amb = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'app-AMB.js'), 'utf8');
  ok(/indice_incompleto: porNome\.parcial_ate_pagina/.test(amb),
     'AMB: a rota de identificar (triagem) repassa o indice_incompleto');

  const ambLib = lerCodigo('amb-devolucoes/lib-AMB/nf-nomes-AMB.js');
  ok(/generica: total > 50,[\s\S]{0,300}parcial_ate_pagina: IDX\.parcialAte/.test(ambLib),
     'AMB: o buscarPorNome() tambem marca o retorno como parcial (a GOOD porta indiceParcial pro retorno; a 1a rodada do porte pra AMB parou so no statusIndice)');

  // ── ⚠️ auditoria do #228: a rota de IDENTIFICAR da AMB (a que o
  // estoquista realmente bipa) tambem precisa do aviso no caminho de ACHOU,
  // nao so o /api/triagem/identificar medido acima. O Codex apontou que
  // `identificar-AMB.js:946-948` ainda devolvia a mensagem sem qualificar.
  const ambIdentificar = fs.readFileSync(
    path.join(RAIZ, 'amb-devolucoes', 'lib-AMB', 'identificar-AMB.js'), 'utf8');
  {
    const i = ambIdentificar.indexOf('Confere com a CAIXA e escolhe abaixo');
    const bloco = ambIdentificar.slice(i, i + 700);
    ok(/rN\.parcial_ate_pagina/.test(bloco),
       'AMB: a rota de identificar (bipe) tambem avisa indice parcial no caminho de ACHOU');
    ok(/pode haver MAIS NFs/.test(bloco),
       '  dizendo que pode haver mais (a lista nao e definitiva)');
  }
}

// ── ⚠️ P1 (auditoria): o passe CURTO do boot (maxPaginas) nao pode se
// anunciar como indice COMPLETO ─────────────────────────────────────
//
// O Codex apontou que o passe curto do boot (`preAquecer({ maxPaginas: 10
// })`, server.js) esgota o teto de paginas com a ultima ainda CHEIA — sem
// bater na data de corte nem no fim dos dados — e o `construirIndice`
// carimbava isso como "completo" (zerava `parcialAte`, carimbava `ts`). O
// aviso de indice parcial que este PR criou ficaria mudo bem no passe que
// MENOS cobre (~17 dos 120 dias).
{
  ok(/parouPorTeto/.test(codigo),   // b565: nomes da copia unica (mesmo comportamento: b562)
     'GOOD: o build rastreia quando foi o TETO de paginas que parou, nao a data/fim dos dados');
  ok(/paginasLidas = pg; ultimaCheia = lista\.length >= 100 \|\| !ultimaFatia\(\);/.test(codigo) && /const parouPorTeto = !parouPorData && ultimaCheia && paginasLidas >= maxPaginas && !fimNoTeto;/.test(codigo),
     '  ⚠️ so quando ainda havia o que ler (pagina CHEIA, ou fatia de data mais antiga por ler)');

  const iCompleto = codigo.indexOf('const parouPorTeto = ');
  const blocoCompleto = codigo.slice(iCompleto, iCompleto + 1200);
  ok(/parouPorTeto[\s\S]*IDX\.parcialAte = paginasLidas/.test(blocoCompleto),
     '  e quando limitou por teto, o indice continua marcado como PARCIAL (nao completo)');
}

// ── ⚠️ auditoria do #228: a AMB nunca LIMPAVA o `parcialAte` ────────
//
// Ao conferir o outro lado (regra da casa) antes de subir o aviso pra AMB,
// achei que o `construirIndiceInterno` da AMB publica o parcial nos
// checkpoints mas nunca tinha o espelho da GOOD (b268: "agora esta
// COMPLETO") — uma vez publicado UM checkpoint, `parcialAte` ficava
// travado pra sempre, e o aviso novo (acima) nunca desligaria depois do
// indice completar.
{
  const ambLib = lerCodigo('amb-devolucoes/lib-AMB/nf-nomes-AMB.js');
  const i = ambLib.indexOf('IDX.ts = (falhouGeral || cancelado)');
  const bloco = ambLib.slice(i, i + 300);
  ok(/IDX\.parcialAte = null/.test(bloco),
     'AMB: o indice completo agora LIMPA o parcialAte (antes ficava travado pra sempre)');
}

// ── ⚠️ e o passe curto cobre DIAS SUFICIENTES ───────────────────────
//
// Eu escrevi "3 paginas cobrem ~15 dias" estimando ~1.900 NFs em 120 dias.
// O /health MEDIU 6.844 — 3,5x mais. Então 3 páginas cobriam 5 dias, e as
// NFs que o dono buscava (03/09, 30/08, 18/08) ficavam todas de fora.
//
// Este teste guarda o NÚMERO, não a conta: se alguém reduzir o passe curto,
// a cobertura encolhe junto e a busca volta a não achar nomes de 10 dias
// atrás.
{
  const srv2 = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  const m = /NF_NOMES_PASSE_CURTO \|\| (\d+)/.exec(srv2);
  ok(!!m, 'o passe curto e ajustavel por env');
  const pgs = m ? Number(m[1]) : 0;
  ok(pgs >= 9,
     '⚠️ e cobre ao menos ~15 dias (' + pgs + ' paginas; medido: ~57 NFs/dia)');
}

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
