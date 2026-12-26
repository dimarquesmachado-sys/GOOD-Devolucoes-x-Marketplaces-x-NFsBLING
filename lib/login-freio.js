'use strict';
// ═══════════════════════════════════════════════════════════════════
//  lib/login-freio.js — O LIMITE DE SENHAS ERRADAS NO LOGIN, uma peca so pras tres empresas (26/12/2026)
//
//  O dono pediu o check completo: "se alguem consegue atacar de fora e invadir". Havia duas copias deste freio (server.js e app-AMB.js)
//  com o mesmo furo: "de quem e" a tentativa saia do `req.ip`, que com um salto confiavel e o ULTIMO endereco do X-Forwarded-For. Atras
//  do Cloudflare e do proxy do Render esse e o endereco DO PROXY, igual pra todo mundo. Provado com o server.js de verdade:
//   · um robo com 30 senhas erradas TRANCAVA o login de todos, inclusive de quem digitava a senha certa (429 por 5 min, repetivel);
//   · e quem chega por proxies diferentes a cada tentativa nunca somava: 120 senhas erradas no mesmo nome, sem parar.
//
//  Agora o endereco e o que o Cloudflare do Render poe (CF-Connecting-IP / True-Client-IP: quem pede nao forja — a mesma regra do
//  Mover-Pedidos, lib/checkout/login-tentativas, e da Expedicao); sem eles, o `req.ip` de antes. E sao tres contagens em 10 minutos:
//   1) a conta + o endereco     8 erros → 5 min;
//   2) o endereco              30 erros → 5 min (quem experimenta varios nomes);
//   3) a conta, de QUALQUER lugar  30 erros → 5 min (quem troca de endereco a cada tentativa).
//  So conta por NOME que existe: nome inventado nao enche a lista. Lista cheia: sai o registro mais velho sem castigo (quem esta de
//  castigo nunca e despejado) — antes, encher a lista fechava o login de quem ainda nao tinha registro.
//
//  criar({ registros?: Map, agora?, teto? }) → { espera(ip, conta) → segundos (0 = pode), errou(ip, conta), acertou(ip, conta) }
//    conta: a conta CADASTRADA (ou null quando o nome nao existe). `registros`: o Map da empresa (o freio de uma nao trava a outra).
// ═══════════════════════════════════════════════════════════════════
const net = require('net');

const POR_CONTA_E_ENDERECO = 8, POR_ENDERECO = 30, POR_CONTA = 30;
const JANELA_MS = 10 * 60 * 1000, CASTIGO_MS = 5 * 60 * 1000, TETO = 5000;

/** O endereco de quem pede. So aceita endereco IP de verdade (cabecalho torto nao vira chave). */
function ipDoCliente(req) {
  const h = (req && req.headers) || {};
  const um = (v) => { const s = String(Array.isArray(v) ? v[0] : v || '').split(',')[0].trim(); return net.isIP(s) ? s : ''; };
  return um(h['cf-connecting-ip']) || um(h['true-client-ip']) || String((req && (req.ip || (req.socket && req.socket.remoteAddress))) || '?').slice(0, 45);
}

function criar(o) {
  const op = o || {};
  const reg = op.registros || new Map(), agora = op.agora || Date.now, teto = op.teto || TETO;
  const nome = (c) => String(c == null ? '' : c).trim().toLowerCase().slice(0, 60);
  const chaves = (ip, conta) => [['c:' + ip, POR_ENDERECO]].concat(conta == null ? [] : [['u:' + nome(conta) + '|' + ip, POR_CONTA_E_ENDERECO], ['n:' + nome(conta), POR_CONTA]]);
  const venceu = (r, t) => t - r.desde > JANELA_MS && !(r.ate && t < r.ate);

  function espera(ip, conta) {
    const t = agora(); let falta = 0;
    for (const [k] of chaves(ip, conta)) {
      const r = reg.get(k); if (!r) continue;
      if (venceu(r, t)) { reg.delete(k); continue; }
      if (r.ate && t < r.ate) falta = Math.max(falta, Math.ceil((r.ate - t) / 1000));   // o castigo cumprido nao zera a contagem: o proximo erro na mesma janela volta a bloquear
    }
    return falta;
  }
  function errou(ip, conta) {
    const t = agora();
    for (const [k, limite] of chaves(ip, conta)) {
      let r = reg.get(k);
      if (!r || venceu(r, t)) { if (!r && reg.size >= teto) abrirEspaco(t); r = { n: 0, desde: t, ate: 0 }; }
      r.n += 1;
      if (r.n >= limite) r.ate = t + CASTIGO_MS;
      reg.set(k, r);
    }
  }
  function abrirEspaco(t) {
    for (const [k, r] of reg) if (venceu(r, t)) reg.delete(k);
    if (reg.size < teto) return;
    for (const [k, r] of reg) { if (reg.size < teto) return; if (!(r.ate && t < r.ate)) reg.delete(k); }   // o Map guarda a ordem de chegada: sai o mais velho
    if (reg.size >= teto) reg.delete(reg.keys().next().value);   // so castigos (milhares de enderecos barrados ao mesmo tempo): sai o mais velho
  }
  /** acertou: zera a conta; o endereco segue contando (senao um acerto no meio zeraria a varredura de nomes) */
  function acertou(ip, conta) { reg.delete('u:' + nome(conta) + '|' + ip); reg.delete('n:' + nome(conta)); }

  return { espera, errou, acertou };
}

module.exports = { criar, ipDoCliente, POR_CONTA_E_ENDERECO, POR_ENDERECO, POR_CONTA, JANELA_MS, CASTIGO_MS, TETO };
