// Roda com: node test/cruzamento-espreita-fonte-unica.test.js
//
// 3 apontamentos do Codex no PR #225 (postados no instante do merge,
// sobre o codigo que ele mesmo tinha acabado de revisar no P1 anterior):
//
//   1. `/health` contava a mesma NF mais de uma vez quando ela aparecia em
//      duas listas do cache (`nunca_bipadas` + `em_transito`), inflando
//      `nfs_no_cruzamento_qtd` acima do que o cruzamento real usa.
//   2. `/api/espreita/casa-nf/:nf` respondia `onde: "?"` pra quem casava
//      via `nunca_bipadas`/`em_transito`, porque lia `_estado` de um campo
//      que so existe nas copias temporarias do cruzamento real — nao no
//      cache cru que a rota concatenava.
//   3. A mesma rota respondia `ok:true, casou:false` quando `ESP_CACHE`
//      ainda nao existia (90s apos boot, ou build que falhou) —
//      indistinguivel de "essa NF nao esta la", quando nenhuma lista foi
//      de fato consultada.
//
// O conserto: extrair `montarCruzamentoEspreita()` como fonte UNICA —
// `/health`, a rota autenticada e o cruzamento real da busca por nome
// passam a usar o MESMO Map deduplicado por NF normalizada.

const fs = require('fs');
const path = require('path');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const RAIZ = path.join(__dirname, '..');
const SRV = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const { montarCruzamentoEspreita } = require('../lib/espreita-cruzamento');

// ── 1) a logica em si: NF repetida entre listas conta UMA vez ───────
{
  // Codex A349 (24/12): aqui morava uma COPIA da funcao, e o teste ficava verde com o servidor quebrado (ignorar as NFs em
  // transito no server.js passava). Agora e a funcao de producao, a mesma que o server.js importa.
  // a NF 076687 aparece em `nunca_bipadas` E em `em_transito` (dado sujo
  // real: o cache pode ter a mesma devolucao em dois estados). A CONTAGEM
  // UNICA do cruzamento tem que ser 2 (076687 + 133832), nao 3.
  const cache = {
    nunca_bipadas: [{ nf: '076687', nf_serie: '1', dias: 6 }],
    em_transito: [
      { nf: '076687', nf_serie: '1', dias_em_transito: 1 },
      { nf: '133832', nf_serie: '1', dias_em_transito: 4 },
    ],
  };
  const { porNF } = montarCruzamentoEspreita(cache);
  ok(porNF.size === 2, 'NF repetida entre listas conta UMA vez no cruzamento (2 NFs unicas, nao 3)');
  ok(porNF.get('76687/1')._estado === 'entregue',
     '  ⚠️ e entregue tem prioridade sobre em transito quando a mesma NF aparece nas duas');

  // 2) estado correto pra quem casa via nunca_bipadas/em_transito (nao "?")
  const soEmTransito = montarCruzamentoEspreita({ em_transito: [{ nf: '999', nf_serie: '1' }] });
  ok(soEmTransito.porNF.get('999/1')._estado === 'em_transito',
     'quem casa via `em_transito` sai com _estado correto (nao "?")');
  const soNuncaBipada = montarCruzamentoEspreita({ nunca_bipadas: [{ nf: '888', nf_serie: '1' }] });
  ok(soNuncaBipada.porNF.get('888/1')._estado === 'entregue',
     'quem casa via `nunca_bipadas` tambem (idem)');
}

// ── 3) o resto do contrato, na funcao de producao ───────────────────
{
  const nfs = (cache) => Array.from(montarCruzamentoEspreita(cache).porNF.keys()).sort().join(',');
  ok(nfs({ entregues_recentes: [{ nf: '1' }], nunca_bipadas: [{ nf: '2' }], em_transito: [{ nf: '3' }] }) === '1/1,2/1,3/1', '⚠️ A349: as TRES listas entram — a NF que so esta em transito tambem');
  ok(montarCruzamentoEspreita({ entregues_recentes: [{ nf: '1' }] }).porNF.get('1/1')._estado === 'entregue', '  a entregue recente sai como entregue');
  ok(nfs({ entregues_recentes: [{ nf: '1', baixado: true }], nunca_bipadas: [{ nf: '2', baixado: true }], em_transito: [{ nf: '3', baixado: true }, { nf: '4' }] }) === '4/1', '  baixado fica de fora, em qualquer das tres');
  ok(nfs({ em_transito: [{ nf: '0055', nf_serie: '003' }, { nf: '55', serie: '1' }, { nf: '', nf_serie: '1' }, {}] }) === '55/1,55/3', '  a chave e numero+serie sem zeros (a mesma NF em series diferentes sao duas); sem NF nao entra');
  ok(montarCruzamentoEspreita({ entregues_recentes: [{ nf: '7' }], em_transito: [{ nf: '7' }] }).porNF.get('7/1')._estado === 'entregue', '  em transito nunca passa por cima da entregue');
  ok(montarCruzamentoEspreita({ entregues_recentes: [{ nf: '8', dias: 1 }], nunca_bipadas: [{ nf: '8', dias: 6 }] }).porNF.get('8/1').dias === 6, '  nas duas listas de entregues vale a da nunca bipada (a do alerta)');
  const { chaveNF } = montarCruzamentoEspreita({});
  ok(chaveNF('0076', null) === '76/1' && chaveNF('76', '02') === '76/2', '  chaveNF: sem serie assume 1, e tira os zeros dos dois');
  ok([null, undefined, {}, { em_transito: null, nunca_bipadas: 'x' }].every((c) => montarCruzamentoEspreita(c).porNF.size === 0), '  cache ausente ou torto = Map vazio, sem estourar');
  const original = { nf: '9' };
  montarCruzamentoEspreita({ em_transito: [original] });
  ok(!('_estado' in original), '  o cache original nao e alterado (o _estado vai numa copia)');
}

// ── server.js: uma SO funcao, usada nos 3 lugares ────────────────────
{
  ok(/const \{ montarCruzamentoEspreita \} = require\('\.\/lib\/espreita-cruzamento'\);/.test(SRV) && !/function montarCruzamentoEspreita/.test(SRV),
     'o server.js importa a funcao do lib/ e nao tem outra dele');
  ok((SRV.match(/montarCruzamentoEspreita\(/g) || []).length === 3, '  e a chama nos 3 lugares (o /health, a casa-nf e a busca por nome)');

  // /health: a contagem usa o Map deduplicado, nao concat+filter cru
  const iHealth = SRV.indexOf("app.get('/health'");
  // ⚠️ recorto ate o fim do handler contando chaves, nao por janela fixa:
  // o /health CRESCE a cada campo de diagnostico novo, e a janela de 4000
  // quebrou quando entrou o `fotos_do_indice`.
  //
  // Decima segunda vez hoje que janela fixa me da resposta errada — e a
  // pior parte e que o vermelho nao era bug, era o teste.
  let profH = 0;
  let fimH = iHealth;
  for (let k = SRV.indexOf('{', iHealth); k < SRV.length; k++) {
    if (SRV[k] === '{') profH++;
    else if (SRV[k] === '}') { profH--; if (profH === 0) { fimH = k; break; } }
  }
  const blocoHealth = SRV.slice(iHealth, fimH);
  ok(/montarCruzamentoEspreita\(c\)\.porNF\.size/.test(blocoHealth),
     '/health conta NF UNICA (Map deduplicado), nao concat cru');
  ok(!/nfs_no_cruzamento_qtd: \[\]/.test(blocoHealth),
     '  ⚠️ nao mais o concat+filter que contava duplicata');

  // /api/espreita/casa-nf/:nf: rejeita sem cache, usa a mesma funcao
  const iRota = SRV.indexOf("app.get('/api/espreita/casa-nf/:nf'");
  // ⚠️ recorto ate o FIM do handler contando chaves, nao por janela fixa.
// A janela de 2000 chars quebrou quando o handler cresceu (o `onde` foi
// parar em 2965) — e falharia de novo a cada comentario acrescentado.
// Janela fixa em teste ja deu numero errado 7x em 10/09.
let profR = 0;
let fimR = iRota;
for (let k = SRV.indexOf('{', iRota); k < SRV.length; k++) {
  if (SRV[k] === '{') profR++;
  else if (SRV[k] === '}') { profR--; if (profR === 0) { fimR = k; break; } }
}
const blocoRota = SRV.slice(iRota, fimR);
  ok(/if \(!ESP_CACHE\)/.test(blocoRota) && /res\.status\(503\)/.test(blocoRota),
     'casa-nf: sem cache montado responde 503/inconclusivo, nao "ok:true, casou:false"');
  ok(/montarCruzamentoEspreita\(ESP_CACHE\)/.test(blocoRota),
     '  e usa a mesma funcao do cruzamento real (nao uma 3a copia)');
  ok(/onde: \(casou && !noCru\) \? casou\._estado : null/.test(blocoRota),
     '  `onde` le o _estado marcado por quem monta a lista (nao um campo ausente)');
}

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
