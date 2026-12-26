'use strict';
// b737 — P2-15: o helper de boot (test/_boot-real.js) NAO aceita processo quebrado. Prova com um "servidor" que morre
// de SyntaxError e outro que sobe mas nunca responde: os dois tem que sair como falha, com motivo.
// Roda com: node test/boot-real-detecta-morte.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'boot-mentira-'));   // fora do repositorio: outro teste pode estar copiando ele

(async () => {
  const quebrado = path.join(PASTA, 'quebrado.js');
  fs.writeFileSync(quebrado, "console.log('subindo'); this is not javascript ((\n");
  const a = await subir({ arquivo: quebrado, tetoMs: 10000 });
  ok(a.morreuCedo && !a.subiu && /MORREU antes de responder/.test(a.motivo), '⚠️ SyntaxError no boot = morte antecipada detectada em segundos, nao "passou" (motivo: ' + a.motivo + ')');
  ok(/SyntaxError/.test(a.log()), '  o fim do log traz o SyntaxError');

  const mudo = path.join(PASTA, 'mudo.js');
  fs.writeFileSync(mudo, "setInterval(() => {}, 1000);\n");   // vivo, mas sem porta
  const t0 = Date.now();
  const b = await subir({ arquivo: mudo, tetoMs: 1500 });
  b.matar();
  ok(!b.subiu && !b.morreuCedo && /nao respondeu 200/.test(b.motivo) && Date.now() - t0 < 6000, '  processo vivo que nunca responde: falha pelo teto, com motivo (' + b.motivo + ')');
  fs.rmSync(PASTA, { recursive: true, force: true });

  // b738 (Codex #603): resposta com headers e corpo truncado (conexao cai antes do fim) tem que resolver, nao ficar pendente
  const net = require('net');
  const { pedir } = require('./_boot-real');
  const srv = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => { c.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nabc'); c.end(); }); });
  await new Promise((r) => srv.listen(0, r));
  const t1 = Date.now();
  const trunc = await Promise.race([pedir(srv.address().port, '/health', { timeoutMs: 3000 }), new Promise((r) => setTimeout(() => r('PENDENTE'), 6000))]);
  srv.close();
  ok(trunc !== 'PENDENTE' && trunc.status === 0 && Date.now() - t1 < 5000, '⚠️ resposta truncada resolve como falha (status 0) em vez de ficar pendente');

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (o teste estourou): ' + (e && e.stack || e)); process.exit(1); });
