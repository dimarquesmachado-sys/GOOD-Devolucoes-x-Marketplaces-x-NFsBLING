'use strict';
// Roda com: node test/relatorio-dia-sao-paulo.test.js
// 13/12/2026 — parecer do Codex de 13/12 (Norte do Mover-Pedidos, passo 09 · 6.2): o relatorio de devolucoes filtrava o
// periodo pela meia-noite de UTC (21h de Brasilia) — a triagem das 22h do dia 11 entrava no dia 12, e a das 22h do dia 12
// ficava de fora. Conferido no codigo antes do conserto (lib/rotas-relatorios.js: `gte(coluna, data_inicio)` cru e o fim
// em `new Date(data_fim) + 1 dia`.toISOString()).
// Prova com a PECA DE PRODUCAO (a rota registrada num app falso, as duas colunas de data das empresas), a peca do dia de
// Sao Paulo e a funcao da tela que preenche as datas (recortada do arquivo de producao, com o relogio as 22h30 de Brasilia).
const fs = require('fs');
const path = require('path');
const registrar = require('../lib/rotas-relatorios');
const DIA = require('../lib/dia-sao-paulo');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

function fake() {
  const chamadas = [];
  const q = new Proxy({}, {
    get(_, prop) {
      if (prop === 'then') return (res) => res({ data: [], error: null });
      return (...a) => { chamadas.push([prop, ...a]); return q; };
    },
  });
  return { sb: { from: () => q }, chamadas };
}
function sobe(extra) {
  const { sb, chamadas } = fake();
  const handlers = {};
  const app = { get: (rota, _mw, h) => { handlers[rota] = h; }, post() {}, put() {}, delete() {}, patch() {} };
  registrar(app, { supabase: sb, requerAdmin: (q, s, n) => n(), tabelas: { devolucoes: 'd', tags: 't', devolucaoTags: 'dt' }, buscarProdutos: null, ...extra });
  const roda = async (query) => {
    let corpo = null; let status = 200;
    const res = { status(s) { status = s; return this; }, json(b) { corpo = b; return this; } };
    await handlers['/api/admin/relatorios/devolucoes']({ query }, res);
    return { status, corpo };
  };
  return { roda, chamadas };
}

(async () => {
  /* a peca do dia */
  ok(DIA.inicioDoDiaSP('2026-12-12') === '2026-12-12T03:00:00.000Z', 'a meia-noite de Sao Paulo do dia 12 e 03h de UTC');
  ok(DIA.diaSeguinte('2026-12-31') === '2027-01-01' && DIA.inicioDoDiaSP(DIA.diaSeguinte('2026-12-31')) === '2027-01-01T03:00:00.000Z', 'a virada do ano');
  ok(DIA.diaSP(Date.parse('2026-12-13T01:30:00Z')) === '2026-12-12', '01h30 de UTC do dia 13 ainda e o dia 12 em Sao Paulo');
  ok(!DIA.diaValido('2026-02-30') && !DIA.diaValido('12/12/2026') && !DIA.diaValido('2026-12-12T00:00') && DIA.diaValido('2026-02-28'), 'so dia de verdade no formato AAAA-MM-DD');
  ok(DIA.inicioDoDiaSP('lixo') === null, 'dia invalido nao vira instante');

  /* a rota, nas duas colunas de data (GOOD: created_at; AMB/Girassol: criado_em) */
  for (const [nome, extra, col] of [['GOOD', {}, 'created_at'], ['AMB', { colunaData: 'criado_em', tipoNoStatus: true }, 'criado_em']]) {
    const s = sobe(extra);
    const r = await s.roda({ data_inicio: '2026-12-12', data_fim: '2026-12-12' });
    const gte = s.chamadas.find((c) => c[0] === 'gte' && c[1] === col), lt = s.chamadas.find((c) => c[0] === 'lt' && c[1] === col);
    ok(r.status === 200 && gte && gte[2] === '2026-12-12T03:00:00.000Z', nome + ': o dia 12 comeca a meia-noite de Sao Paulo → ' + JSON.stringify(gte));
    ok(lt && lt[2] === '2026-12-13T03:00:00.000Z', nome + ': o dia 12 vai ate a meia-noite de Sao Paulo do dia 13 → ' + JSON.stringify(lt));
    /* o caso do parecer, pelos instantes que o banco compara */
    const dentro = (iso) => Date.parse(iso) >= Date.parse(gte[2]) && Date.parse(iso) < Date.parse(lt[2]);
    ok(!dentro('2026-12-12T01:00:00Z'), nome + ': a triagem das 22h do dia 11 (Brasilia) NAO entra no dia 12');
    ok(dentro('2026-12-13T01:00:00Z'), nome + ': a triagem das 22h do dia 12 (Brasilia) entra no dia 12');
    ok(dentro('2026-12-12T03:00:00Z') && !dentro('2026-12-13T03:00:00Z'), nome + ': meia-noite do dia 12 dentro, do dia 13 fora');
    /* so o inicio, so o fim */
    const s2 = sobe(extra);
    await s2.roda({ data_inicio: '2026-11-01' });
    ok(s2.chamadas.some((c) => c[0] === 'gte' && c[2] === '2026-11-01T03:00:00.000Z') && !s2.chamadas.some((c) => c[0] === 'lt' && c[1] === col), nome + ': so o inicio');
    const s3 = sobe(extra);
    await s3.roda({ data_fim: '2026-11-30' });
    ok(s3.chamadas.some((c) => c[0] === 'lt' && c[2] === '2026-12-01T03:00:00.000Z') && !s3.chamadas.some((c) => c[0] === 'gte' && c[1] === col), nome + ': so o fim');
    /* data que nao e dia: recusada, sem ir ao banco */
    for (const q of [{ data_inicio: '12/12/2026' }, { data_fim: '2026-02-30' }]) {
      const s4 = sobe(extra);
      const r4 = await s4.roda(q);
      ok(r4.status === 400 && r4.corpo && r4.corpo.ok === false && /AAAA-MM-DD/.test(r4.corpo.erro) && s4.chamadas.length === 0, nome + ': data invalida recusada → ' + JSON.stringify(q));
    }
  }

  /* a tela: as datas padrao sao as do dia de Sao Paulo (o relogio as 22h30 de Brasilia do dia 12 = 01h30 de UTC do dia 13) */
  {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'relatorios.js'), 'utf8');
    const i0 = js.indexOf('function setarDatasPadrao() {'), i1 = js.indexOf('// CARREGAR DADOS', i0);
    ok(i0 >= 0 && i1 > i0, 'achei a funcao das datas padrao na tela');
    const els = { dataInicio: { value: '' }, dataFim: { value: '' } };
    const DateFalso = class extends Date { static now() { return Date.parse('2026-12-13T01:30:00Z'); } };
    new Function('document', 'Date', js.slice(i0, i1) + '\nsetarDatasPadrao();')({ getElementById: (id) => els[id] }, DateFalso);
    ok(els.dataFim.value === '2026-12-12', 'a tela: o "hoje" das 22h30 de Brasilia e o dia 12 → ' + els.dataFim.value);
    ok(els.dataInicio.value === '2026-11-13', 'a tela: os ultimos 30 dias (30 datas, com hoje) contam do dia de Sao Paulo → ' + els.dataInicio.value);
  }

  console.log(falhas ? '\n' + falhas + ' falha(s)' : '\nok — relatorio de devolucoes: o periodo e o dia de Sao Paulo (GOOD e AMB/Girassol); data invalida recusada; a tela preenche o dia de Sao Paulo');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
