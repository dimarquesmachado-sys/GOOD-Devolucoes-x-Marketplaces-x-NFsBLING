'use strict';
// A BUSCA DA NF POR NUMERO E A NOTA DE NUMERACAO FORA DE ORDEM (30/12/2026).
//
// GOOD: duas notas de novembro, autorizadas, e o bipe pelo numero dizia "NF nao localizada no Bling".
// O raio-x (/api/debug/nf-numero) mostrou: o filtro ?numero= do Bling voltou vazio, e na busca por data um dia tinha a
// serie 1 indo de um numero antigo ate a numeracao atual — UMA nota de numero antigo emitida naquele dia. O minimo do dia
// caiu, o cerco concluiu "o numero procurado cabe neste dia" e a busca olhou so em volta dele, longe das notas.
//
// Este teste roda a funcao de PRODUCAO com um Bling de mentira no mesmo formato: uma faixa continua por dia, uma nota
// solta de numero antigo no meio do caminho, e o filtro ?numero= vazio.

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

(async () => {
  const criar = require('../lib/nf-pessoa');
  const DIA = 864e5, HOJE = Math.floor(Date.now() / DIA) * DIA, dia = (atras) => new Date(HOJE - atras * DIA).toISOString().slice(0, 10);

  // serie 1: de 60 a 21 dias atras, 20 notas por dia, numeracao subindo com a data (60 dias atras comeca em 80000)
  function mundo(extra) {
    const notas = []; let id = 1;
    for (let atras = 60; atras >= 21; atras--) for (let i = 0; i < 20; i++) notas.push({ id: id++, numero: String(80000 + (60 - atras) * 20 + i).padStart(6, '0'), serie: 1, dataEmissao: dia(atras) + ' 10:00:00' });
    for (const x of extra || []) notas.push(Object.assign({ id: id++, serie: 1 }, x));
    const idas = [];
    const chamarBling = async (url) => {
      idas.push(url);
      const q = new URL(url).searchParams;
      if (q.get('numero')) return { ok: true, status: 200, data: { data: [] } };   // como no raio-x: o filtro do Bling voltou vazio
      const de = q.get('dataEmissaoInicial'), ate = q.get('dataEmissaoFinal');
      const lista = notas.filter((n) => n.dataEmissao.slice(0, 10) >= de && n.dataEmissao.slice(0, 10) <= ate).sort((a, b) => (a.dataEmissao < b.dataEmissao ? 1 : -1));
      const pg = Number(q.get('pagina')) || 1;
      return { ok: true, status: 200, data: { data: lista.slice((pg - 1) * 100, pg * 100) } };
    };
    return { nfp: criar({ chamarBling, sleep: () => Promise.resolve() }), notas, idas };
  }
  const numeroDe = (atras, i) => 80000 + (60 - atras) * 20 + i;

  // ── 1) sem nota solta: acha (a busca por data funciona)
  {
    const m = mundo(), alvo = numeroDe(46, 7);
    const r = await m.nfp.buscarNFsPorNumero(String(alvo), null, { mesesAtras: 4 });
    ok(Array.isArray(r) && r.length === 1 && Number(r[0].numero) === alvo && r[0].serie === '1', '  numeracao em ordem: acha a nota pelo numero');
  }
  // ── 2) O CASO: uma nota de numero antigo (12345) num dia MAIS NOVO que o da nota procurada
  {
    const trace = [];
    const m = mundo([{ numero: '012345', dataEmissao: dia(35) + ' 11:00:00' }]), alvo = numeroDe(46, 7);
    const r = await m.nfp.buscarNFsPorNumero(String(alvo), null, { mesesAtras: 4, trace });
    ok(Array.isArray(r) && r.length === 1 && Number(r[0].numero) === alvo, '⚠️ uma nota de numero antigo no caminho NAO desvia a busca: a nota procurada e achada');
    const alvoNoDia = m.notas.find((n) => Number(n.numero) === alvo);
    ok(r.length === 1 && String(r[0].id) === String(alvoNoDia.id), '  e e a nota certa (o id dela)');
    const doDia = trace.find((t) => t.passo === 'sonda-dia' && t.dia === dia(35));
    ok(!doDia || (doDia.porSerie['1'].min > 12345 && doDia.porSerie['1'].fora_da_faixa === 1), '  o raio-x do dia mostra a faixa principal e diz que ha 1 nota fora dela');
  }
  // ── 3) a nota solta no MESMO dia da procurada, e varias soltas: continua achando
  {
    const m = mundo([{ numero: '012345', dataEmissao: dia(46) + ' 11:00:00' }, { numero: '000512', dataEmissao: dia(40) + ' 11:00:00' }, { numero: '030001', dataEmissao: dia(28) + ' 11:00:00' }]), alvo = numeroDe(46, 0);
    const r = await m.nfp.buscarNFsPorNumero(String(alvo), null, { mesesAtras: 4 });
    ok(Array.isArray(r) && r.length === 1 && Number(r[0].numero) === alvo, '  varias notas soltas, uma no proprio dia: acha');
  }
  // ── 4) numero que nao existe continua "nao existe" ([]), com ou sem nota solta
  {
    const m = mundo([{ numero: '012345', dataEmissao: dia(35) + ' 11:00:00' }]);
    const r = await m.nfp.buscarNFsPorNumero('79000', null, { mesesAtras: 4 });
    ok(Array.isArray(r) && r.length === 0, '  numero abaixo de tudo que ha na janela -> [] (nao inventa nota)');
    const r2 = await m.nfp.buscarNFsPorNumero('99999', null, { mesesAtras: 4 });
    ok(Array.isArray(r2) && r2.length === 0, '  numero acima do teto da serie -> []');
  }
  // ── 5) dia com uma nota de verdade e uma solta (empate): vale a de numeracao mais alta
  {
    const m = mundo([{ numero: '012345', dataEmissao: dia(15) + ' 11:00:00' }, { numero: String(numeroDe(21, 19) + 1), dataEmissao: dia(15) + ' 12:00:00' }]), alvo = numeroDe(30, 3);
    const r = await m.nfp.buscarNFsPorNumero(String(alvo), null, { mesesAtras: 4 });
    ok(Array.isArray(r) && r.length === 1 && Number(r[0].numero) === alvo, '  o dia mais recente com 1 nota de verdade e 1 solta nao derruba o teto da serie');
  }

  // ── 6) (Codex, #752) a nota PROCURADA e a de numeracao fora de ordem: se ela apareceu num dia sondado, e achada
  {
    const m = mundo([{ numero: '012345', dataEmissao: dia(35) + ' 11:00:00' }]);
    const solta = m.notas.find((n) => n.numero === '012345');
    const r = await m.nfp.buscarNFsPorNumero('12345', null, { mesesAtras: 4 });
    ok(Array.isArray(r) && r.length === 1 && r[0].id === String(solta.id) && r[0].serie === '1', '⚠️ a nota procurada e a solta, num dia que a busca sondou: achada (' + JSON.stringify(r) + ')');
    const r2 = await m.nfp.buscarNFsPorNumero('12345', '2', { mesesAtras: 4 });
    ok(Array.isArray(r2) && r2.length === 0, '  pedida com OUTRA serie: nao devolve a da serie 1');
    // a solta num dia da ANCORA (hoje): sai uma vez so, sem bissecao
    const m3 = mundo([{ numero: '012345', dataEmissao: dia(0) + ' 11:00:00' }]);
    const r3 = await m3.nfp.buscarNFsPorNumero('12345', null, { mesesAtras: 4 });
    ok(Array.isArray(r3) && r3.length === 1 && Number(r3[0].numero) === 12345, '  a solta num dia da ancora: achada uma vez so (' + r3.length + ')');
  }

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTUDO OK');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
