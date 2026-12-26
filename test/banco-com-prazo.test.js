'use strict';
// 26/12/2026 — O BANCO PARADO TEM PRAZO (lib/banco-com-prazo.js). O caso, provado antes do conserto com o server.js de verdade: com o banco
// aceitando a chamada e nao respondendo, aprovar, o estoque de defeitos e a conferencia de triagem seguiam esperando depois de 60 s (o Node
// so desiste em 5 minutos, por chamada).
//   A) o cliente de verdade do Supabase com a peca, prazos curtos;  B) todo cliente do banco no codigo usa a peca;
//   C) o server.js de verdade, nas tres empresas, com o banco parado.
const http = require('http'); const fs = require('fs'); const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { criar, PRAZOS } = require('../lib/banco-com-prazo');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');

(async () => {
  // ── A ──
  let modo = 'parado'; const pedidos = [];
  const srv = http.createServer((q, r) => {
    pedidos.push(q.method + ' ' + q.url.split('?')[0]); q.resume();
    if (modo === 'parado') return;
    if (modo === 'metade') { r.writeHead(200, { 'content-type': 'application/json' }); r.write('[{"id":1},'); return; }   // o cabecalho chega, o resto nao
    r.writeHead(200, { 'content-type': 'application/json' }); r.end('[{"id":1}]');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port, cli = createClient(url, 'k', { auth: { persistSession: false }, global: { fetch: criar({ prazos: { ler: 300, gravar: 500, arquivo: 900 } }) } });
  const medir = async (f) => { const t = Date.now(), n = pedidos.length; const r = await f(); return { r, ms: Date.now() - t, idas: pedidos.length - n }; };
  { const m = await medir(() => cli.from('x').select('*'));
    ok(m.r.error && /O banco de dados: não respondeu em .* tente de novo/.test(m.r.error.message) && m.ms >= 280 && m.ms < 1500 && m.idas === 1, '⚠️ ler do banco parado: erro no prazo, com a frase, e UMA ida só (' + JSON.stringify({ ms: m.ms, idas: m.idas, erro: m.r.error && m.r.error.message }) + ')'); }
  { const m = await medir(() => cli.from('x').insert([{ a: 1 }]).select());
    ok(m.r.error && /NÃO SEI se gravou/.test(m.r.error.message) && m.ms >= 480 && m.ms < 1700 && m.idas === 1, '⚠️ gravar no banco parado: diz que NÃO SABE se gravou, e não repete a gravação (' + JSON.stringify({ ms: m.ms, idas: m.idas }) + ')'); }
  { const m = await medir(() => cli.storage.from('fotos').upload('a/b.jpg', Buffer.from('x')));
    ok(!!m.r.error && m.ms >= 880 && m.ms < 2100, '  a foto tem o prazo dela, maior (' + m.ms + ' ms)'); }
  modo = 'metade';
  { const m = await medir(() => cli.from('x').select('*')); ok(!!m.r.error && m.ms < 1500, '⚠️ o cabeçalho chega e o resto não: também vence (' + m.ms + ' ms)'); }
  modo = 'bom';
  { const m = await medir(() => cli.from('x').select('*')); ok(!m.r.error && m.r.data.length === 1, '  banco bom: responde como sempre'); }
  { const c = new AbortController(); c.abort(); modo = 'parado'; const m = await medir(() => cli.from('x').select('*').abortSignal(c.signal)); ok(!!m.r.error && m.ms < 250, '  quem cancela por conta própria continua podendo (' + m.ms + ' ms)'); }
  srv.closeAllConnections(); srv.close();
  ok(PRAZOS.ler >= 15000 && PRAZOS.gravar >= PRAZOS.ler && PRAZOS.arquivo >= PRAZOS.gravar && PRAZOS.arquivo <= 90000, '  os prazos de produção têm folga e não passam de 90 s (' + JSON.stringify(PRAZOS) + ')');

  // ── B ──
  const arquivos = ['server.js']; const andar = (d) => { for (const it of fs.readdirSync(path.join(RAIZ, d), { withFileTypes: true })) { if (it.isDirectory()) { if (!/^(public|node_modules)/.test(it.name)) andar(d + '/' + it.name); } else if (/\.js$/.test(it.name)) arquivos.push(d + '/' + it.name); } };
  andar('lib'); andar('amb-devolucoes');
  let usos = 0; const sem = [];
  for (const f of arquivos) for (const m of fs.readFileSync(path.join(RAIZ, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n').matchAll(/[^.\w]createClient\(([\s\S]*?)\);?\n/g)) { usos++; if (!/banco-com-prazo/.test(m[1])) sem.push(f); }
  ok(usos >= 2 && sem.length === 0, '⚠️ todo cliente do banco no servidor usa o prazo (' + usos + ' usos' + (sem.length ? '; SEM: ' + sem.join(', ') : '') + ')');

  // ── C ──
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const p of ['AMB_', 'GIRASSOL_']) Object.assign(env, { [p + 'SUPABASE_URL']: pg.url, [p + 'SUPABASE_KEY']: 'k', [p + 'USERS']: 'esto:s1,dono:s2', [p + 'ADMIN_USER']: 'dono', [p + 'SESSION_SECRET']: 'segredo-da-' + p.toLowerCase() + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 });
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    const ck = {}; for (const e of ['', '/amb', '/girassol']) { const l = await s.pedir(e + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } }); ck[e] = [].concat(l.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; '); }
    pg.ganchos.interceptar = () => new Promise(() => {});
    await Promise.all(['', '/amb', '/girassol'].map(async (e) => {
      const t = Date.now(), r = await s.pedir(e + '/api/defeitos', { cookie: ck[e], timeoutMs: 70000 }), seg = (Date.now() - t) / 1000;
      ok(/"ok":false/.test(r.corpo) && /não respondeu/.test(r.corpo) && seg < 65, '⚠️ ' + (e || 'GOOD') + ': o estoque de defeitos com o banco parado diz que o banco não respondeu (' + r.status + ' em ' + seg.toFixed(1) + ' s)');
    }));
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  s.matar(); await Promise.race([pg.parar(), new Promise((r) => setTimeout(r, 2000))]);
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
