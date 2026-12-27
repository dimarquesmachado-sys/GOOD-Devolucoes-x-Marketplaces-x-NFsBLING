'use strict';
/* 27/12/2026 - A SENHA DA EQUIPE NUM LUGAR SO (EQUIPE_SENHAS, lib/senhas-da-equipe.js). O dono: "muito cuidado com as permissões, essa é a
   parte mais importante". O server.js de verdade, nas tres empresas: com a senha nova cada um entra so onde ja entrava, com o mesmo tipo
   (admin ou estoquista); a senha antiga nao abre mais nada; quem nao esta na lista da empresa continua fora. */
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
const S = require('../lib/senhas-da-equipe');

/* a peca: a entrada que nao da pra entender nao muda nada, e quem esta sem senha continua sem */
{ const env = { EQUIPE_SENHAS: 'Lucas:n:admin,Bia:meia,senha,Diego:nova', AMB_USERS: 'Diego:v,Lucas:v,Bia:v', GIRASSOL_USERS: 'Diego:', AMB_ADMIN_USER: 'Diego' }, t = [];
  S.aplicar(env, { log: (x) => t.push(x), warn: (x) => t.push(x) });
  assert.deepStrictEqual([env.AMB_USERS, env.GIRASSOL_USERS, env.AMB_ADMIN_USER], ['Diego:nova,Lucas:v,Bia:v', 'Diego:', 'Diego']);
  assert.ok(!/nova|meia/.test(t.join()), 'nenhuma senha no log');
  const e2 = { EQUIPE_SENHAS: 'Diego:nova', USERS: 'Diego::admin', AMB_USERS: 'Diego: :x' }; S.aplicar(e2, { log() {}, warn() {} });   /* sem senha pro login: continua nao entrando */
  assert.deepStrictEqual([e2.USERS, e2.AMB_USERS], ['Diego::admin', 'Diego: :x']);
  const e3 = { EQUIPE_SENHAS: 'Lucas:nova', USERS: 'Lucas:v1,lucas:v2' }; S.aplicar(e3, { log() {}, warn() {} }); assert.strictEqual(e3.USERS, 'Lucas:v1,lucas:v2', 'duas contas que so mudam na maiuscula: nenhuma muda (Codex #746)'); }

(async () => {
  const pg = await subirPostgrest({ tabelas: {} }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'senhas-equipe-'));
  const porta = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, TZ: 'America/Sao_Paulo', PORT: String(porta), NODE_ENV: 'test', ADMIN_KEY: 'chave-de-teste-das-senhas',
    ADMIN_SESSION_SECRET: 'segredo-de-teste-raiz-0001', SESSION_SECRET: 'segredo-de-teste-raiz-0001', SUPABASE_URL: pg.url, SUPABASE_KEY: 'k',
    USERS: 'Diego:velha,Lucas:velha', ADMIN_USER: 'Diego', AMB_USERS: 'Diego:velha,Bia:velha', AMB_ADMIN_USER: 'Diego,Bia', GIRASSOL_USERS: 'Lucas:velha,Diego:velha,Ygor:da-dele', GIRASSOL_ADMIN_USER: 'Diego',
    EQUIPE_SENHAS: 'Diego:nova-d,Lucas:nova-l,Bia:nova-b,Estranho:nova-e' };
  for (const pre of ['AMB_', 'GIRASSOL_']) Object.assign(env, { [pre + 'SESSION_SECRET']: 'segredo-de-teste-' + pre + '0002', [pre + 'SUPABASE_URL']: pg.url, [pre + 'SUPABASE_KEY']: 'k' });
  const p = spawn(process.execPath, ['-r', path.join(__dirname, '_sem-rede.js'), 'server.js'], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
  FILHOS.add(p); let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  const url = 'http://127.0.0.1:' + porta; let no = false;
  for (let i = 0; i < 160 && !no; i++) { await new Promise((ok) => setTimeout(ok, 250)); try { no = (await fetch(url + '/health')).status === 200; } catch (e) { /* subindo */ } }
  assert.ok(no, 'o servidor nao subiu:\n' + log.slice(-1500));
  const tipo = async (pre, usuario, senha) => {
    const r = await fetch(url + pre + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, senha }) });
    if (r.status !== 200) return null;
    return (await (await fetch(url + pre + '/api/auth/me', { headers: { cookie: (r.headers.get('set-cookie') || '').split(';')[0] } })).json()).tipo;
  };
  const ESPERADO = { '': { Diego: 'admin', Lucas: 'estoquista', Bia: null, Estranho: null }, '/amb': { Diego: 'admin', Lucas: null, Bia: 'admin', Estranho: null }, '/girassol': { Diego: 'admin', Lucas: 'estoquista', Bia: null, Estranho: null } };
  const NOVA = { Diego: 'nova-d', Lucas: 'nova-l', Bia: 'nova-b', Estranho: 'nova-e' };
  for (const pre of Object.keys(ESPERADO)) for (const n of Object.keys(NOVA)) assert.strictEqual(await tipo(pre, n, NOVA[n]), ESPERADO[pre][n], (pre || '/') + ' ' + n + ' com a senha nova');
  for (const [pre, n] of [['', 'Diego'], ['/amb', 'Bia'], ['/girassol', 'Lucas']]) assert.strictEqual(await tipo(pre, n, 'velha'), null, (pre || '/') + ' ' + n + ': a senha antiga nao abre mais');
  assert.strictEqual(await tipo('/girassol', 'Ygor', 'da-dele'), 'estoquista', 'quem nao esta em EQUIPE_SENHAS segue com a senha dele');
  assert.ok(/\[senhas\] EQUIPE_SENHAS/.test(log) && !/nova-[dlbe]\b/.test(log), 'o log diz que trocou, sem senha nenhuma');
  p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true });
  console.log('ok - a senha da equipe num lugar so: troca a senha, nao muda o acesso de ninguem');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
