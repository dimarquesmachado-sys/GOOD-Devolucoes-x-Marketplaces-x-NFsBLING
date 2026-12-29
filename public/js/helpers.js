// ============================================================
// helpers.js - utilitarios usados por todos os modulos
// ============================================================
// (nao depende de nenhum outro modulo - carrega 1o)

// ================ TOAST ================
let toastTimeout;
function toast(msg, tipo = '') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show ' + (tipo || '');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => t.classList.remove('show'), 3000);
}

// ================ FORMATADORES ================
function moeda(v) {
  if (v == null) return '-';
  return 'R$ ' + Number(v).toFixed(2).replace('.', ',');
}

// 29/12/2026 (R19 da revisao de 14/12) - a hora e a de SAO PAULO em qualquer aparelho (era a do relogio de quem abria). A data
// da NOTA vem do Bling sem fuso ("2026-12-12" ou "2026-12-12 10:30:00"): sai como esta escrita — lida como instante, a que vem
// so com o dia recuava pra vespera. A mesma regra do relatorio (admin/relatorios.js, Codex A316).
function dataFmt(iso) {
  if (!iso) return '-';
  const escrita = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(String(iso).trim());
  if (escrita) return escrita[3] + '/' + escrita[2] + '/' + escrita[1] + (escrita[4] ? ', ' + escrita[4] : '');
  const quando = new Date(iso);
  return isNaN(quando) ? '-' : quando.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
// 26/12/2026 (check do Devolucoes) - TEXTO DE FORA DENTRO DE onclick="f('...')": o navegador DESFAZ o &#39; do escapeHtml antes
// de rodar o codigo, e o apostrofo fecha a string. A mesma regra do jsArg do painel (b308). E o link que vem num registro so
// vira <a> se for http(s): outro esquema (javascript:) = ''.
function jsArg(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')
    .replace(/</g, '\\x3C').replace(/\r?\n/g, ' ');
}
function linkSeguro(u) {
  const s = String(u == null ? '' : u).trim();
  return /^https?:\/\//i.test(s) ? escapeHtml(s) : '';
}

// ================ SONS DE FEEDBACK ================
function beepOk() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 1000; osc.type = 'sine';
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.start(); osc.stop(ctx.currentTime + 0.15);
  } catch(e) {}
}

function beepErro() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 250; osc.type = 'square';
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(); osc.stop(ctx.currentTime + 0.4);
  } catch(e) {}
}

// ================ TRADUTORES DE STATUS ML ================
function traduzirStatus(s) {
  return ({ paid:'✅ Paga', cancelled:'❌ Cancelada', pending:'⏳ Pendente', confirmed:'✅ Confirmada', invalid:'⚠️ Invalida' })[s] || s || '-';
}

function traduzirPagamento(s) {
  return ({ approved:'✅ Aprovado', refunded:'↩️ Estornado', cancelled:'❌ Cancelado', pending:'⏳ Pendente', rejected:'⚠️ Rejeitado' })[s] || s || '-';
}

function traduzirStatusEnvio(s) {
  return ({ delivered:'✅ Entregue', shipped:'🚚 Em transito', ready_to_ship:'📦 Pronto', pending:'⏳ Pendente', cancelled:'❌ Cancelado', not_delivered:'⚠️ Nao entregue' })[s] || s || '-';
}
