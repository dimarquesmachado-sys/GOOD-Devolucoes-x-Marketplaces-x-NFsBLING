'use strict';
// 26/12/2026 — NINGUEM DERRUBA O SERVICO MANDANDO CORPO GIGANTE (lib/corpo-limitado.js). Antes, sem login nenhum: 40 envios de 11 MB ao mesmo
// tempo levaram a memoria de 181 pra 922 MB, e um JSON com milhoes de niveis prendeu o servidor. O server.js de verdade, com o banco falso.
const http = require('http'), zlib = require('zlib'), express = require('express');
const { criar } = require('../lib/corpo-limitado');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const enviar = (porta, corpo, headers, caminho) => new Promise((r) => {
  const q = http.request({ host: '127.0.0.1', port: porta, path: caminho || '/x', method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, corpo ? { 'content-length': corpo.length } : {}, headers || {}) }, (x) => { let c = ''; x.on('data', (d) => { c += d; }); x.on('end', () => r({ st: x.statusCode, c })); });
  q.on('error', () => r({ st: 0, c: '' })); q.end(corpo || undefined);
});
const json = (bytes) => Buffer.from('{"a":"' + 'x'.repeat(bytes - 8) + '"}');

(async () => {
  // ── a peca, com limites pequenos ──
  const app = express(), corpo = criar(express, { limite: 10000, grande: 1000, teto: 25000 }); app.use(corpo);
  let seguram = []; app.post('/x', (req, res) => res.json({ ok: true, veio: req.body && req.body.a ? req.body.a.length : null }));
  app.use((err, req, res, next) => { void next; res.status(err.status || 500).json({ ok: false, erro: err.type || 'erro' }); });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }), porta = srv.address().port;
  ok((await enviar(porta, json(500))).c === '{"ok":true,"veio":492}', '  corpo normal: chega inteiro'); ok((await enviar(porta, json(9000))).st === 200, '  corpo grande dentro do limite: chega');
  ok((await enviar(porta, json(10001))).st === 413, '⚠️ maior que o limite: 413'); ok((await enviar(porta, null)).st === 200, '  sem corpo: segue');
  ok((await enviar(porta, zlib.gzipSync(json(9000)), { 'content-encoding': 'gzip' })).st === 415, '⚠️ comprimido: recusado (poucos bytes que viram muitos)');
  ok((await enviar(porta, Buffer.from('{torto'))).st === 400, '  JSON torto: 400');
  // tres envios de 9000 parados no meio ocupam 18000 + 9000 > 25000: o terceiro ja nao entra; os pequenos entram; solta quando acabam
  const lento = () => new Promise((r) => { const q = http.request({ host: '127.0.0.1', port: porta, path: '/x', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 9000 } }, (x) => { x.resume(); x.on('end', () => r(x.statusCode)); }); q.on('error', () => r(0)); q.write('{"a":"'); seguram.push(q); });
  const l1 = lento(), l2 = lento(); await new Promise((r) => setTimeout(r, 150));
  ok(corpo.emLeitura() === 18000, '  dois grandes em leitura: contados (' + corpo.emLeitura() + ')');
  ok((await enviar(porta, json(9000))).st === 503, '⚠️ o grande que passaria do teto: 503, sem ler'); ok((await enviar(porta, json(900))).st === 200, '⚠️ e o corpo normal continua entrando');
  ok((await enviar(porta, null, { 'transfer-encoding': 'chunked' })).st !== 0 && corpo.emLeitura() === 18000, '  sem tamanho anunciado: conta como o maior e solta');
  seguram[0].end('x'.repeat(8992) + '"}'); ok(await l1 === 200, '  o que estava no meio termina'); seguram[1].destroy(); await l2; await new Promise((r) => setTimeout(r, 150));
  ok(corpo.emLeitura() === 0, '⚠️ terminou, ou foi embora no meio: a conta zera (' + corpo.emLeitura() + ')'); ok((await enviar(porta, json(9000))).st === 200, '  e o grande volta a entrar');
  srv.close(); srv.closeAllConnections();

  // ── o servico de verdade ──
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1', GOOD_USERS: 'esto:s1', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    AMB_SUPABASE_URL: pg.url, AMB_SUPABASE_KEY: 'k', AMB_USERS: 'esto:s1', AMB_SESSION_SECRET: 'segredo-da-amb-so-pra-teste-0123456789' };
  const s = await subir({ env, tetoMs: 45000 });
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    const mem = async () => JSON.parse((await s.pedir('/amb/status', { timeoutMs: 20000 })).corpo).memoria_mb;
    const antes = await mem(), gigante = json(11e6);
    const v = await Promise.all(Array.from({ length: 40 }, (_, i) => enviar(s.porta, gigante, null, i % 2 ? '/amb/api/triagem/aprovar' : '/api/triagem/aprovar')));
    const depois = await mem();
    ok(v.every((x) => x.st === 413 || x.st === 0), '⚠️ 40 envios de 11 MB sem login: recusados (' + [...new Set(v.map((x) => x.st))].join(', ') + ')');
    ok(depois - antes < 150, '⚠️ e a memoria nao dispara: ' + antes + ' → ' + depois + ' MB (antes do conserto: 181 → 922)');
    // 02/01/2027 (auditoria do GPT GQ1) - o JSON com milhoes de niveis. Aqui se cobrava "menos de 1.500 ms", e a maquina ocupada reprovava PR bom (2.095 ms
    // com a bateria inteira, 446 a 742 sozinho). O que protege e o TAMANHO: o JSON fundo de verdade e recusado sem ler, e o maior que ainda passa nao pode
    // deixar o servico preso. Isso se cobra; a demora so e mostrada. O prazo e pra "nunca respondeu", nao pra "demorou".
    const niveis = (n) => Buffer.from('['.repeat(n) + ']'.repeat(n)), prazo = (p) => Promise.race([p, new Promise((r) => { const t = setTimeout(() => r({ st: 'nunca respondeu' }), 60000); t.unref(); })]);
    const f1 = await prazo(enviar(s.porta, niveis(5500000), null, '/x')); ok(f1.st === 413 || f1.st === 0, '⚠️ JSON com 5,5 milhoes de niveis (11 MB): recusado pelo tamanho, sem ler (' + f1.st + ')');
    const t = Date.now(), f2 = await prazo(enviar(s.porta, niveis(900000), null, '/x')), ms = Date.now() - t;
    ok(typeof f2.st === 'number' && (await prazo(s.pedir('/health', { timeoutMs: 60000 }))).status === 200, '⚠️ o mais fundo que cabe no limite (900 mil niveis): o servico respondeu e continua de pe (' + f2.st + '; levou ' + ms + ' ms, so pra saber)');
    const r = await enviar(s.porta, Buffer.from(JSON.stringify({ usuario: 'esto', senha: 's1' })), null, '/amb/api/auth/login'); ok(r.st === 200, '  o login normal segue funcionando');
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
