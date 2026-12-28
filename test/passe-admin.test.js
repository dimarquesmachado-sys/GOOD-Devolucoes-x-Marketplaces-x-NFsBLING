'use strict';
/* 27/12/2026 - O LOGIN UNICO DO ADMIN (lib/passe-admin.js), com o server.js de verdade e as tres empresas. O dono: "muito cuidado com as
   permissões … Admin acessa tudo, funcionários são limitados": so admin ganha passe, e o passe so abre onde a pessoa e admin na lista DE LA. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { subirPostgrest } = require('./_postgrest-falso');
const Passe = require('../lib/passe-admin');
const RAIZ = path.join(__dirname, '..'), CHAVE = 'uma-chave-comprida-so-do-teste-0001';
const FILHOS = new Set();
process.on('exit', () => { for (const f of FILHOS) { try { f.kill('SIGKILL'); } catch (e) { /* ja saiu */ } } });

(async () => {
  const pg = await subirPostgrest({ tabelas: {} }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'passe-admin-'));
  const porta = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, TZ: 'America/Sao_Paulo', PORT: String(porta), NODE_ENV: 'test', ADMIN_KEY: 'chave-de-teste-do-passe', LOGIN_UNICO_CHAVE: CHAVE,
    ADMIN_SESSION_SECRET: 'segredo-de-teste-raiz-0001', SESSION_SECRET: 'segredo-de-teste-raiz-0001', SUPABASE_URL: pg.url, SUPABASE_KEY: 'k',
    USERS: 'Diego:a,Lucas:b,Bia:c', ADMIN_USER: 'Diego', AMB_USERS: 'Diego:d,Bia:e', AMB_ADMIN_USER: 'Diego,Bia,Fantasma', GIRASSOL_USERS: 'Lucas:f,diego:g', GIRASSOL_ADMIN_USER: 'Diego' };
  for (const pre of ['AMB_', 'GIRASSOL_']) Object.assign(env, { [pre + 'SESSION_SECRET']: 'segredo-de-teste-' + pre + '0002', [pre + 'SUPABASE_URL']: pg.url, [pre + 'SUPABASE_KEY']: 'k' });
  const p = spawn(process.execPath, ['-r', path.join(__dirname, '_sem-rede.js'), 'server.js'], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
  FILHOS.add(p); let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  const url = 'http://127.0.0.1:' + porta; let no = false;
  for (let i = 0; i < 160 && !no; i++) { await new Promise((ok) => setTimeout(ok, 250)); try { no = (await fetch(url + '/health')).status === 200; } catch (e) { /* subindo */ } }
  assert.ok(no, 'o servidor nao subiu:\n' + log.slice(-1500));

  const deFora = Passe.criar({ chave: () => CHAVE });   // o Mover, que assina com a mesma chave
  const ID = { '': 'devolucoes-good', '/amb': 'devolucoes-ambtotal', '/girassol': 'devolucoes-girassol' };
  const entrega = async (pre, passe) => {
    const r = await fetch(url + pre + '/passe', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ passe }) });
    const ck = (r.headers.get('set-cookie') || '').split(';')[0];
    const eu = ck ? await (await fetch(url + pre + '/api/auth/me', { headers: { cookie: ck } })).json() : {};
    return { st: r.status, loc: r.headers.get('location'), ck, quem: eu.ok ? eu.usuario + '/' + eu.tipo : null };
  };
  // 1. quem entra vindo do Mover: so quem e admin NAQUELA empresa, com o nome como esta na lista dela
  const ESPERADO = { '': { Diego: 'Diego/admin', Lucas: null, Bia: null, Fantasma: null }, '/amb': { diego: 'Diego/admin', Bia: 'Bia/admin', Lucas: null, Fantasma: null }, '/girassol': { Diego: 'diego/admin', Lucas: null, Bia: null } };
  for (const pre of Object.keys(ESPERADO)) for (const nome of Object.keys(ESPERADO[pre])) {
    const passe = deFora.emitir({ de: 'mover-girassol', para: ID[pre], nome, ir: pre + '/painel' }), e = await entrega(pre, passe);
    assert.strictEqual(e.quem, ESPERADO[pre][nome], ID[pre] + ' ' + nome); assert.strictEqual(e.st, 303); assert.strictEqual(e.loc, pre + '/painel');
    assert.strictEqual((await entrega(pre, passe)).quem, null, 'o mesmo passe nao entra duas vezes');
  }
  assert.strictEqual((await entrega('/amb', deFora.emitir({ de: 'mover-girassol', para: 'devolucoes-good', nome: 'Diego', ir: '/' }))).quem, null, 'o passe da GOOD nao abre a AMB');
  assert.strictEqual((await entrega('', Passe.criar({ chave: () => 'outra-chave-comprida-do-teste-02' }).emitir({ de: 'mover-girassol', para: 'devolucoes-good', nome: 'Diego', ir: '/' }))).quem, null, 'assinado com outra chave');
  // 2. quem sai daqui: o admin leva o passe; o funcionario e quem nao entrou caem no endereco normal
  const entrar = async (pre, usuario, senha) => (await fetch(url + pre + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, senha }) })).headers.get('set-cookie').split(';')[0];
  const DASH = Passe.sistema('mover-good').host + '/good-checkout-offline/dashboard';
  const sair = async (pre, cookie) => { const r = await fetch(url + pre + '/entrar-em?para=' + encodeURIComponent(DASH), { redirect: 'manual', headers: cookie ? { cookie } : {} }); return { st: r.status, loc: r.headers.get('location'), csp: r.headers.get('content-security-policy') || '', html: await r.text() }; };
  for (const [pre, u, s] of [['', 'Diego', 'a'], ['/amb', 'Bia', 'e'], ['/girassol', 'diego', 'g']]) {
    const r = await sair(pre, await entrar(pre, u, s)); assert.strictEqual(r.st, 200); assert.ok(/script-src 'nonce-/.test(r.csp), 'a politica da pagina do passe vale no lugar da do servico');
    const c = deFora.conferir(/name="passe" value="([^"]+)"/.exec(r.html)[1], 'mover-good'); assert.ok(c.ok && c.nome === u && c.de === ID[pre] && c.ir === '/good-checkout-offline/dashboard', JSON.stringify(c)); }
  for (const [pre, ck] of [['', await entrar('', 'Lucas', 'b')], ['', ''], ['/girassol', await entrar('/girassol', 'Lucas', 'f')], ['/amb', await entrar('', 'Diego', 'a')]]) {
    const r = await sair(pre, ck); assert.strictEqual(r.st, 302, pre + ' sem passe'); assert.strictEqual(r.loc, DASH); }
  assert.ok(!log.includes(CHAVE));
  p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true });
  console.log('ok - o login unico do admin: so quem e admin aqui, com o passe certo');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
