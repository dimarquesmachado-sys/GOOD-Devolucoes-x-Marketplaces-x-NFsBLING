'use strict';
/* 26/12/2026 - SO ENTRA, E SO CONTINUA, QUEM ESTA NA LISTA. O dono: "quem me garante q o mesmo erro de acesso não ta no dashboard, no
   checkout, no devolucoes etc?!". O server.js de verdade, nas tres empresas: nome de fora da lista nao entra, seja qual for; quem saiu da
   lista (<PREFIXO>USERS) perde a sessao na hora; quem deixou de ser o admin perde o de admin; os outros continuam. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { subirPostgrest } = require('./_postgrest-falso');
const RAIZ = path.join(__dirname, '..');
const FILHOS = new Set();
process.on('exit', () => { for (const f of FILHOS) { try { f.kill('SIGKILL'); } catch (e) { /* ja saiu */ } } });

async function subir(dir, banco, usuarios, admin) {
  const porta = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, TZ: 'America/Sao_Paulo', PORT: String(porta), NODE_ENV: 'test', ADMIN_KEY: 'chave-de-teste-da-sessao',
    ADMIN_SESSION_SECRET: 'segredo-de-teste-raiz-0001', SESSION_SECRET: 'segredo-de-teste-raiz-0001', SUPABASE_URL: banco, SUPABASE_KEY: 'k' };
  for (const pre of ['GOOD_', '', 'AMB_', 'GIRASSOL_']) Object.assign(env, { [pre + 'USERS']: usuarios, [pre + 'ADMIN_USER']: admin }, pre ? { [pre + 'SESSION_SECRET']: 'segredo-de-teste-' + pre + '0002', [pre + 'SUPABASE_URL']: banco, [pre + 'SUPABASE_KEY']: 'k' } : {});
  const p = spawn(process.execPath, ['-r', path.join(__dirname, '_sem-rede.js'), 'server.js'], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
  FILHOS.add(p); let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  const url = 'http://127.0.0.1:' + porta; let no = false;
  for (let i = 0; i < 160 && !no; i++) { await new Promise((ok) => setTimeout(ok, 250)); try { no = (await fetch(url + '/health')).status === 200; } catch (e) { /* subindo */ } }
  assert.ok(no, 'o servidor nao subiu:\n' + log.slice(-1500));
  return { url, parar: () => new Promise((ok) => { p.on('exit', () => { FILHOS.delete(p); ok(); }); p.kill('SIGKILL'); }) };
}
(async () => {
  const pg = await subirPostgrest({ tabelas: {} }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sessao-saiu-'));
  let srv = await subir(dir, pg.url, 'Diego:s1,Lucas:s2,Bia:s3', 'Diego');
  const entrar = async (pre, usuario, senha) => { const r = await fetch(srv.url + pre + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, senha }) }); return { st: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  const eu = async (pre, cookie) => (await (await fetch(srv.url + pre + '/api/auth/me', { headers: { cookie } })).json());
  const PRES = ['', '/amb', '/girassol'], C = {};
  for (const pre of PRES) {
    C[pre] = {};
    for (const [n, s] of [['Diego', 's1'], ['Lucas', 's2'], ['Bia', 's3']]) { const r = await entrar(pre, n, s); assert.ok(r.st === 200 && r.cookie, pre + ' ' + n + ' entra: ' + r.st); C[pre][n] = r.cookie; }
    for (const n of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'fulano']) { const r = await entrar(pre, n, String(({})[n])); assert.ok(r.st === 401 && !r.cookie, pre + ' ' + n + ' nao entra: ' + r.st); }
    assert.deepStrictEqual([(await eu(pre, C[pre].Diego)).tipo, (await eu(pre, C[pre].Lucas)).tipo], ['admin', 'estoquista']);
  }
  await srv.parar();
  /* o Lucas saiu da lista e o admin agora e a Bia (o Render reinicia o servico ao trocar a variavel) */
  srv = await subir(dir, pg.url, 'Diego:s1,Bia:s3', 'Bia');
  for (const pre of PRES) {
    assert.strictEqual((await eu(pre, C[pre].Lucas)).ok, false, (pre || '/') + ': quem saiu da lista perde a sessao na hora');
    assert.strictEqual((await eu(pre, C[pre].Diego)).ok, false, (pre || '/') + ': quem deixou de ser o admin perde a sessao de admin');
    assert.strictEqual((await eu(pre, C[pre].Bia)).ok, true, (pre || '/') + ': quem continua na lista segue logado');
    const d = await entrar(pre, 'Diego', 's1'); assert.strictEqual((await eu(pre, d.cookie)).tipo, 'estoquista', (pre || '/') + ': entrando de novo, com o que ele e hoje');
  }
  await srv.parar();
  /* ficou sem admin nenhum (a variavel vazia): a sessao de admin tambem cai (Codex #737); a de estoquista segue */
  srv = await subir(dir, pg.url, 'Diego:s1,Lucas:s2', '');
  for (const pre of PRES) {
    assert.strictEqual((await eu(pre, C[pre].Diego)).ok, false, (pre || '/') + ': sem admin configurado, a sessao de admin cai');
    assert.strictEqual((await eu(pre, C[pre].Lucas)).ok, true, (pre || '/') + ': o estoquista segue');
  }
  await srv.parar(); fs.rmSync(dir, { recursive: true, force: true });
  console.log('ok - so entra e so continua quem esta na lista, nas tres empresas');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
