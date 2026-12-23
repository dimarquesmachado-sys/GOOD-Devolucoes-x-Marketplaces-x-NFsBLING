'use strict';
// Codex A316 (auditoria de 14/12/2026) — A TELA E A PLANILHA DO RELATORIO MOSTRAVAM O DIA DO APARELHO, NAO O DE SAO PAULO.
// O filtro e o "hoje" do relatorio ja eram o dia de Sao Paulo; a tabela e o Excel formatavam no fuso de quem abria:
// a triagem de 12/12 as 22h30 de Brasilia aparecia em 13/12 num aparelho em UTC, e a data fiscal sem hora
// ("2026-12-12", lida como meia-noite UTC) recuava pra 11/12 em Sao Paulo.
// Aqui as funcoes DE PRODUCAO (recortadas de public/admin/relatorios.js por dois marcadores) rodam em processos com o
// relogio do aparelho em fusos diferentes (TZ) — todos tem que mostrar as mesmas datas.
// Roda com: node test/relatorio-datas-fuso-comercial.test.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { entreMarcadores } = require('./_recorte');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const ARQ = path.join(__dirname, '..', 'public', 'admin', 'relatorios.js');
const JS = fs.readFileSync(ARQ, 'utf8');

const CASOS = {
  triagem_22h30: '2026-12-13T01:30:00+00:00',      // 12/12 as 22h30 de Brasilia (como o banco devolve)
  triagem_z: '2026-12-13T01:30:00.123Z',
  triagem_com_fuso_sp: '2026-12-12T22:30:00-03:00',
  meio_dia: '2026-12-12T15:00:00+00:00',           // 12/12 12h00 de Brasilia
  virada_do_ano: '2027-01-01T02:30:00Z',           // 31/12/2026 23h30 de Brasilia
  meia_noite_e_15: '2026-12-12T03:15:00Z',         // 12/12 00h15 de Brasilia
  nf_so_data: '2026-12-12',                        // data civil: o dia escrito
  nf_data_hora: '2026-12-12 00:30:00',             // data civil com hora (formato do Bling)
  nf_data_hora_t: '2026-12-12T23:45:10',
  vazio: '', nulo: null, lixo: 'nao e data',
};

// o filho roda as funcoes de producao no fuso pedido e devolve o que a tela e a planilha mostrariam
function noFuso(tz) {
  const filho = `
    const fs = require('fs');
    const { entreMarcadores } = require(${JSON.stringify(path.join(__dirname, '_recorte'))});
    const js = fs.readFileSync(${JSON.stringify(ARQ)}, 'utf8');
    const trecho = entreMarcadores(js, 'const FUSO_COMERCIAL =', 'function escapeHtml(str) {');
    const f = new Function(trecho + '; return { fmtData, fmtDataCurta, fmtHora };')();
    const casos = ${JSON.stringify(CASOS)};
    const saida = { tzDoAparelho: Intl.DateTimeFormat().resolvedOptions().timeZone, deslocamento: new Date('2026-12-12T12:00:00Z').getTimezoneOffset() };
    for (const k of Object.keys(casos)) saida[k] = { tela: f.fmtData(casos[k]), dia: f.fmtDataCurta(casos[k]), hora: f.fmtHora(casos[k]) };
    process.stdout.write(JSON.stringify(saida));`;
  return JSON.parse(execFileSync(process.execPath, ['-e', filho], { env: Object.assign({}, process.env, { TZ: tz }), encoding: 'utf8' }));
}

const FUSOS = ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo', 'America/Los_Angeles'];
const r = Object.fromEntries(FUSOS.map((tz) => [tz, noFuso(tz)]));
ok(r.UTC.deslocamento === 0 && r['America/Sao_Paulo'].deslocamento === 180 && r['Asia/Tokyo'].deslocamento === -540, '  os processos rodaram mesmo em fusos diferentes (UTC 0, Sao Paulo +180, Toquio -540)');

const sp = r['America/Sao_Paulo'];
// o que TEM que aparecer
ok(sp.triagem_22h30.tela === '12/12/2026 22:30' && sp.triagem_22h30.dia === '12/12/2026' && sp.triagem_22h30.hora === '22:30', '  triagem de 12/12 as 22h30 de Brasilia: "12/12/2026 22:30" (' + sp.triagem_22h30.tela + ')');
ok(r.UTC.triagem_22h30.dia === '12/12/2026' && r.UTC.triagem_22h30.hora === '22:30', '⚠️ A316: num aparelho em UTC a mesma triagem continua em 12/12 as 22:30 (antes: 13/12 01:30) — ' + r.UTC.triagem_22h30.tela);
ok(r['Asia/Tokyo'].triagem_22h30.tela === '12/12/2026 22:30', '⚠️ A316: num aparelho em Toquio tambem (' + r['Asia/Tokyo'].triagem_22h30.tela + ')');
ok(sp.triagem_z.tela === '12/12/2026 22:30' && sp.triagem_com_fuso_sp.tela === '12/12/2026 22:30' && sp.meio_dia.tela === '12/12/2026 12:00', '  o mesmo instante escrito com Z, com -03:00 e ao meio-dia');
ok(r.UTC.virada_do_ano.dia === '31/12/2026' && r.UTC.virada_do_ano.hora === '23:30', '⚠️ A316: 01/01/2027 02h30 UTC e 31/12/2026 23:30 no relatorio, em qualquer aparelho (' + r.UTC.virada_do_ano.tela + ')');
ok(r.UTC.meia_noite_e_15.tela === '12/12/2026 00:15', '  pouco depois da meia-noite de Brasilia: 00:15 do dia 12 (nunca 24:15 nem o dia anterior) — ' + r.UTC.meia_noite_e_15.tela);
ok(sp.nf_so_data.dia === '12/12/2026' && sp.nf_so_data.tela === '12/12/2026' && sp.nf_so_data.hora === '', '⚠️ A316: data fiscal sem hora ("2026-12-12") e o dia ESCRITO em Sao Paulo (antes: 11/12) — ' + sp.nf_so_data.dia);
ok(r['America/Los_Angeles'].nf_so_data.dia === '12/12/2026' && r['Asia/Tokyo'].nf_so_data.dia === '12/12/2026', '  …e em Los Angeles e Toquio');
ok(r.UTC.nf_data_hora.tela === '12/12/2026 00:30' && sp.nf_data_hora.tela === '12/12/2026 00:30' && r['Asia/Tokyo'].nf_data_hora_t.tela === '12/12/2026 23:45',
  '⚠️ A316: data da nota com hora e sem fuso (formato do Bling) sai como esta escrita, sem conversao (' + r.UTC.nf_data_hora.tela + ' / ' + r['Asia/Tokyo'].nf_data_hora_t.tela + ')');
ok(sp.vazio.tela === '—' && sp.nulo.dia === '—' && sp.lixo.tela === '—' && sp.lixo.hora === '' && sp.nulo.hora === '', '  vazio, nulo e texto que nao e data: "—" (nunca "Invalid Date")');
// e o aceite da ficha: todos os aparelhos mostram a MESMA coisa
for (const k of Object.keys(CASOS)) {
  const vistos = new Set(FUSOS.map((tz) => JSON.stringify(r[tz][k])));
  ok(vistos.size === 1, '⚠️ A316 ' + k + ': os 4 aparelhos mostram a mesma data e hora' + (vistos.size === 1 ? '' : ' — ' + [...vistos].join(' × ')));
}
// a tabela e a planilha usam as funcoes (ninguem mais formata no fuso do aparelho)
const semFuso = (JS.match(/toLocale(Date|Time)String\('pt-BR'(?![^)]*timeZone)/g) || []);
ok(semFuso.length === 0, '⚠️ nenhuma data do relatorio e formatada sem o fuso comercial (' + semFuso.length + ' encontradas)');
ok(/'Data': fmtDataCurta\(d\.created_at\)/.test(JS) && /'Hora': fmtHora\(d\.created_at\)/.test(JS) && /'NF data': fmtDataCurta\(d\.nf_data_emissao\)/.test(JS) && /fmtData\(d\.created_at\)/.test(JS),
  '  a tabela e a planilha (Data, Hora, NF data) passam pelas funcoes');

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
