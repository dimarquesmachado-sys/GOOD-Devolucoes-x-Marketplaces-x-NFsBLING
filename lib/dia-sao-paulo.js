'use strict';
// 13/12/2026 — o DIA COMERCIAL e o de Sao Paulo (o do galpao, Taboao da Serra). Parecer do Codex de 13/12 (Norte do
// Mover-Pedidos, passo 09 · 6.2): o relatorio de devolucoes filtrava o periodo pela meia-noite de UTC — 21h de Brasilia.
// A triagem das 22h do dia 11 entrava no dia 12, e a das 22h do dia 12 ficava de fora do dia 12.
// O Brasil nao tem horario de verao desde 2019 (o dia de Sao Paulo tem 24 h); mesmo assim a meia-noite e calculada pelo
// relogio de Sao Paulo, nao por um "-03:00" escrito aqui.
const FUSO = 'America/Sao_Paulo';
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function partes(ms) {
  const p = {};
  for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}
// o dia (AAAA-MM-DD) de Sao Paulo neste instante
function diaSP(ms) { const p = partes(ms); return p.year + '-' + p.month + '-' + p.day; }
// o mesmo dia como a pessoa le (DD/MM/AAAA) — pro texto que o servidor grava ou imprime
function diaBR(ms) { return diaSP(ms).split('-').reverse().join('/'); }
// um dia de verdade no formato AAAA-MM-DD ('2026-02-30', '12/12/2026' e lixo: nao)
function diaValido(dia) {
  const s = String(dia == null ? '' : dia);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}
// o instante (ISO, em UTC) da meia-noite de Sao Paulo que ABRE este dia | null (dia invalido)
function inicioDoDiaSP(dia) {
  if (!diaValido(dia)) return null;
  const t = Date.parse(dia + 'T00:00:00Z');
  const p = partes(t);
  const relogioMenosUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;   /* Sao Paulo: -3 h */
  return new Date(t - relogioMenosUtc).toISOString();
}
// o dia seguinte (AAAA-MM-DD)
function diaSeguinte(dia) { return new Date(Date.parse(dia + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10); }

module.exports = { FUSO, diaSP, diaBR, diaValido, inicioDoDiaSP, diaSeguinte };
