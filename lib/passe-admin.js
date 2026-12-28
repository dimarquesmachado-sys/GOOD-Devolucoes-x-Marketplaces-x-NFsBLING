'use strict';
/* 27/12/2026 — O LOGIN ÚNICO DO ADMIN. O dono: "não tem como ser 1 único login não, pra usar tudo, pra não precisar fazer login ao acessar o
   devoluções, depois d novo pra acessar o dashboard etc". O Mover, o Devoluções e a Expedição são três endereços, e dentro do Mover e do
   Devoluções cada empresa tem a sessão dela: o cookie de um não chega no outro. O que atravessa é um PASSE:
     1. o botão abre  <sistema onde a pessoa está>/entrar-em?para=<a tela de destino>;
     2. se quem está ali é ADMIN com a sessão aberta, este servidor assina um passe (o nome, de onde, pra onde) e o navegador o entrega ao
        destino por POST — nunca no endereço, que fica no histórico e no log;
     3. o destino (<sistema>/passe) confere a assinatura e PROCURA A PESSOA NA LISTA DELE; só então abre a sessão, igual à do login.

   ⚠️ PERMISSÃO. O dono: "muito cuidado com as permissões, essa é a parte mais importante … Admin acessa tudo, funcionários são limitados":
     · só admin ganha passe; o funcionário que tocar no mesmo botão cai no login de sempre;
     · o passe NÃO diz "é admin": quem decide é a lista de admins do DESTINO. Admin de uma empresa não vira nada na outra;
     · vale 60 segundos, uma vez só, pra UM sistema, e só no dia em que saiu (a sessão que acaba à meia-noite não se estica por ele);
     · a chave de admin (?k=) não é uma pessoa: não ganha passe.
   Sem a variável LOGIN_UNICO_CHAVE (a mesma nos três serviços, 24 letras ou mais), ou com qualquer coisa errada, a tela abre no login de
   sempre: o login antigo é a reserva, ninguém fica trancado pra fora.
   O mesmo arquivo mora no Mover, no Devoluções e na Expedição: mudou num, muda nos três. */
const crypto = require('crypto');

const NOME_ENV = 'LOGIN_UNICO_CHAVE', VALE_MS = 60 * 1000, FOLGA_MS = 30 * 1000;   /* a folga: o relógio de um servidor adiantado do outro */
const MOVER = 'https://mover-pedidos-aguardando-x-atendido.onrender.com', DEVOLUCOES = 'https://good-devolucoes-x-marketplaces-x-nfsbling.onrender.com';
/* os sistemas que têm login próprio: o id, onde fica, e o começo do caminho dele. Empresa nova = uma linha por sistema */
const SISTEMAS = [
  { id: 'mover-girassol', host: MOVER, prefixo: '/girassol-backup-offline', inicio: '/girassol-backup-offline/painel' },
  { id: 'mover-good', host: MOVER, prefixo: '/good-checkout-offline', inicio: '/good-checkout-offline/painel' },
  { id: 'mover-ambtotal', host: MOVER, prefixo: '/amb-checkout-offline', inicio: '/amb-checkout-offline/painel' },
  { id: 'devolucoes-girassol', host: DEVOLUCOES, prefixo: '/girassol', inicio: '/girassol/' },
  { id: 'devolucoes-ambtotal', host: DEVOLUCOES, prefixo: '/amb', inicio: '/amb/' },
  { id: 'devolucoes-good', host: DEVOLUCOES, prefixo: '', inicio: '/' },
  { id: 'expedicao-girassol', host: 'https://checkout-coleta-transportadora-status.onrender.com', prefixo: '', inicio: '/' },
];
const sistema = (id) => SISTEMAS.find((s) => s.id === id) || null;
const dentroDe = (s, caminho) => !s.prefixo || caminho === s.prefixo || caminho.startsWith(s.prefixo + '/');

/* o caminho (com a busca) dentro do sistema, sem a chave de admin que uma tela tenha posto no link; o que sai dele vira a tela inicial */
function caminhoLimpo(s, texto) {
  let u; try { u = new URL(String(texto || ''), s.host); } catch (e) { return s.inicio; }
  if (u.origin !== s.host || !dentroDe(s, u.pathname) || u.pathname.startsWith('//') || /\/(passe|entrar-em)\/?$/.test(u.pathname)) return s.inicio;
  u.searchParams.delete('k');
  return u.pathname + u.search;
}
/* o endereço pedido → { s, ir } | null (não é um sistema nosso: nunca se manda ninguém pra fora) */
function destinoDe(texto) {
  let u; try { u = new URL(String(texto || '')); } catch (e) { return null; }
  if (u.username || u.password) return null;
  const s = SISTEMAS.filter((x) => x.host === u.origin && dentroDe(x, u.pathname)).sort((a, b) => b.prefixo.length - a.prefixo.length)[0];
  return s ? { s, ir: caminhoLimpo(s, u.href) } : null;
}

const _dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

function criar(o) {
  const op = o || {}, relogio = op.agora || Date.now, usados = new Map();
  const chave = () => { const k = String((op.chave ? op.chave() : process.env[NOME_ENV]) || '').trim(); return k.length >= 24 ? k : null; };
  const assinar = (k, corpo) => crypto.createHmac('sha256', k).update('passe-admin.v1.' + corpo).digest();

  /* → o passe (texto) | null (sem a chave, ou sem nome, ou sistema que não existe) */
  function emitir({ de, para, nome, ir }) {
    const k = chave(), s = sistema(para);
    if (!k || !s || !sistema(de) || de === para || typeof nome !== 'string' || !nome.trim()) return null;
    const corpo = Buffer.from(JSON.stringify({ n: nome.trim(), d: de, p: para, i: caminhoLimpo(s, ir), t: relogio(), j: crypto.randomBytes(16).toString('base64url') })).toString('base64url');
    return corpo + '.' + assinar(k, corpo).toString('base64url');
  }
  /* no destino `para` → { ok, nome, de, ir } | { ok:false, motivo }. O nome ainda NÃO vale nada: quem chama procura na lista dele */
  function conferir(passe, para) {
    const k = chave(), s = sistema(para), nao = (motivo) => ({ ok: false, motivo });
    if (!k) return nao('sem a variável ' + NOME_ENV);
    const partes = typeof passe === 'string' && passe.length <= 4096 ? passe.split('.') : [];
    if (partes.length !== 2 || !partes[0] || !partes[1]) return nao('sem passe');
    const veio = Buffer.from(partes[1], 'base64url'), certa = assinar(k, partes[0]);
    if (veio.length !== certa.length || !crypto.timingSafeEqual(veio, certa)) return nao('assinatura que não confere (a ' + NOME_ENV + ' é a mesma nos dois serviços?)');
    let d; try { d = JSON.parse(Buffer.from(partes[0], 'base64url').toString()); } catch (e) { return nao('passe ilegível'); }
    const t = relogio();
    if (!s || !d || d.p !== para) return nao('passe de outro sistema');
    if (!sistema(d.d) || typeof d.n !== 'string' || !d.n || typeof d.j !== 'string' || !d.j) return nao('passe incompleto');
    if (typeof d.t !== 'number' || t > d.t + VALE_MS || d.t > t + FOLGA_MS) return nao('passe vencido');
    if (_dia.format(new Date(d.t)) !== _dia.format(new Date(t))) return nao('passe de ontem');
    for (const [j, fim] of usados) if (t > fim) usados.delete(j);
    if (usados.has(d.j)) return nao('passe já usado');
    usados.set(d.j, d.t + VALE_MS + FOLGA_MS);
    return { ok: true, nome: d.n, de: d.d, ir: caminhoLimpo(s, d.i) };
  }

  /* GET …/entrar-em — `admin`: o nome de quem é ADMIN aqui com a sessão aberta, ou null (o funcionário, quem não entrou, a chave) */
  function ida(res, { de, para, admin }) {
    const alvo = destinoDe(para), aqui = sistema(de);
    const vai = (url) => { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(); };
    if (!alvo) return vai(aqui.inicio);
    const passe = admin ? emitir({ de, para: alvo.s.id, nome: admin, ir: alvo.ir }) : null;
    if (!passe) return vai(alvo.s.host + alvo.ir);
    const nonce = crypto.randomBytes(16).toString('base64');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; form-action " + alvo.s.host + "; frame-ancestors 'none'; base-uri 'none'" });
    res.end('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Abrindo…</title></head><body>'
      + '<form method="post" action="' + escHtml(alvo.s.host + alvo.s.prefixo + '/passe') + '"><input type="hidden" name="passe" value="' + escHtml(passe) + '"><button>Abrir</button></form>'
      + '<script nonce="' + nonce + '">document.forms[0].submit()</script></body></html>');
  }
  /* o destino abriu a sessão (ou não): pra tela pedida */
  function chegou(res, caminho) { res.writeHead(303, { Location: caminho, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(); }
  return { emitir, conferir, ida, chegou, ligado: () => !!chave() };
}

/* o passe que veio no POST do formulário (o corpo já lido pelo servidor, ou lido aqui: até 8 KB) → texto ('' = não veio) */
function passeDoCorpo(req) {
  if (req.body && typeof req.body === 'object' && typeof req.body.passe === 'string') return Promise.resolve(req.body.passe);
  if (req.readableEnded || req.complete && !req.readableLength) return Promise.resolve('');
  return new Promise((ok) => {
    const partes = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n <= 8192) partes.push(c); });
    req.on('end', () => ok(n <= 8192 ? new URLSearchParams(Buffer.concat(partes).toString('utf8')).get('passe') || '' : ''));
    req.on('error', () => ok('')); req.on('aborted', () => ok(''));
  });
}
/* o nome do passe na lista do destino → o nome como está escrito lá | null. Dois nomes que só mudam na maiúscula: null (na dúvida, o login) */
function nomeNaLista(nomes, nome) {
  const k = String(nome || '').trim().toLowerCase(), iguais = [...new Set(nomes)].filter((n) => String(n).trim().toLowerCase() === k);
  return k && iguais.length === 1 ? iguais[0] : null;
}

module.exports = { criar, SISTEMAS, sistema, destinoDe, caminhoLimpo, passeDoCorpo, nomeNaLista, NOME_ENV, VALE_MS };
