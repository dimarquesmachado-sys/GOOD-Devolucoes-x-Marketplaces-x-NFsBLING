'use strict';
// 26/12/2026 — O LIMITE DE SENHAS ERRADAS (lib/login-freio.js), uma peca so pras tres empresas. O caso, provado antes do conserto com o
// server.js de verdade: atras do Cloudflare e do proxy do Render o endereco lido era o do PROXY — um robo com 30 senhas erradas trancava o
// login de todo mundo, e quem trocava de proxy a cada tentativa nunca era barrado.
//   A) a peca, com o relogio na mao;  B) o server.js de verdade, as tres empresas, com os cabecalhos do Render.
const { criar, ipDoCliente, TETO } = require('../lib/login-freio');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
const http = require('http');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const MIN = 60 * 1000;

// ── A ──
{
  let t = 1e12; const reg = new Map(), f = criar({ agora: () => t, registros: reg });
  for (let i = 0; i < 7; i++) f.errou('1.1.1.1', 'Ana');
  ok(f.espera('1.1.1.1', 'ana') === 0, '  7 erros: ainda pode'); f.errou('1.1.1.1', 'ANA');
  ok(f.espera('1.1.1.1', 'Ana') === 300, '⚠️ o 8o erro da mesma conta no mesmo endereco: 5 minutos (maiuscula nao escapa)');
  ok(f.espera('2.2.2.2', 'Ana') === 0 && f.espera('1.1.1.1', 'Bia') === 0, '⚠️ a mesma pessoa em outro lugar, e outra pessoa no mesmo lugar, seguem entrando');
  t += 5 * MIN + 1; ok(f.espera('1.1.1.1', 'Ana') === 0, '  castigo cumprido: pode'); f.errou('1.1.1.1', 'Ana');
  ok(f.espera('1.1.1.1', 'Ana') === 300, '⚠️ outro erro na mesma janela bloqueia de novo na hora');
  t += 11 * MIN; ok(f.espera('1.1.1.1', 'Ana') === 0, '  passou a janela: conta de novo do zero'); f.errou('1.1.1.1', 'Ana'); ok(f.espera('1.1.1.1', 'Ana') === 0, '  e um erro so nao bloqueia');
  for (let i = 0; i < 30; i++) f.errou('3.3.3.3', null);
  ok(f.espera('3.3.3.3', 'Bia') === 300 && f.espera('4.4.4.4', 'Bia') === 0, '⚠️ 30 nomes inventados: barra AQUELE endereco, e so ele');
  for (let i = 0; i < 30; i++) f.errou('5.5.5.' + i, 'Caio');
  ok(f.espera('9.9.9.9', 'Caio') === 300 && f.espera('9.9.9.9', 'Bia') === 0, '⚠️ 30 erros na mesma conta, um de cada endereco: a conta espera (as outras nao)');
  t += 5 * MIN + 1; f.acertou('9.9.9.9', 'Caio'); f.errou('9.9.9.9', 'Caio'); ok(f.espera('9.9.9.9', 'Caio') === 0, '  acertou: a contagem da conta zera');
}
{ // a lista cheia nao fecha o login nem solta quem esta de castigo
  let t = 1e12; const reg = new Map(), f = criar({ agora: () => t, registros: reg, teto: 50 });
  for (let i = 0; i < 8; i++) f.errou('7.7.7.7', 'Ana');
  for (let i = 0; i < 500; i++) f.errou('10.0.' + (i >> 8) + '.' + (i & 255), null);
  ok(reg.size <= 50, '⚠️ 500 enderecos com nome inventado: a lista nao passa do teto (' + reg.size + ')');
  ok(f.espera('7.7.7.7', 'Ana') === 300, '⚠️ e quem estava de castigo continua de castigo'); ok(f.espera('8.8.8.8', 'Bia') === 0, '⚠️ e quem nunca errou entra (antes, lista cheia fechava o login)');
  ok(TETO >= 1000, '  o teto de producao tem folga');
}
{ // de quem e a tentativa
  const de = (headers, ip) => ipDoCliente({ headers, ip });
  ok(de({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '1.2.3.4' }, '10.0.0.1') === '203.0.113.9', '⚠️ vale o endereco que o Cloudflare poe, nao o X-Forwarded-For de quem pede');
  ok(de({ 'x-forwarded-for': '1.2.3.4' }, '10.0.0.1') === '10.0.0.1' && de({ 'cf-connecting-ip': 'lixo"><b>' }, '10.0.0.1') === '10.0.0.1', '  sem ele (ou torto), o req.ip de sempre');
  ok(de({ 'cf-connecting-ip': '2001:db8::1' }, 'x') === '2001:db8::1', '  IPv6 tambem');
}

// ── B ──
const EMPRESAS = [{ nome: 'GOOD', rota: '' }, { nome: 'AMB', rota: '/amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_' }];
(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'Esto:s1,Dono:s2', ADMIN_USER: 'Dono', GOOD_USERS: 'Esto:s1,Dono:s2', GOOD_ADMIN_USER: 'Dono', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'Esto:s1,Dono:s2', [e.prefixo + 'ADMIN_USER']: 'Dono', [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 });
  // como chega no Render: o cliente, a borda do Cloudflare e o proxy da casa (os dois ultimos, iguais pra todos)
  const entrar = (rota, ip, usuario, senha, extra) => new Promise((r) => {
    const b = JSON.stringify({ usuario, senha });
    const q = http.request({ host: '127.0.0.1', port: s.porta, path: rota + '/api/auth/login', method: 'POST', headers: Object.assign({ 'content-type': 'application/json', 'content-length': Buffer.byteLength(b), 'cf-connecting-ip': ip, 'x-forwarded-for': ip + ', 172.70.1.1, 10.1.1.1' }, extra) }, (x) => { let c = ''; x.on('data', (d) => { c += d; }); x.on('end', () => r({ st: x.statusCode, c })); });
    q.on('error', () => r({ st: 0, c: '' })); q.end(b);
  });
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    for (const e of EMPRESAS) {
      let n = 0; while (n < 60 && (await entrar(e.rota, '203.0.113.66', 'robo' + n, 'x')).st !== 429) n++;
      ok(n === 30, '  ' + e.nome + ': o robo de nomes inventados para na 31a (' + n + ')');
      const f = await entrar(e.rota, '198.51.100.7', 'esto', 's1');
      ok(f.st === 200, '⚠️ ' + e.nome + ': o funcionario, em outro endereco, entra com a senha certa enquanto o robo esta barrado (' + f.st + ' ' + f.c.slice(0, 70) + ')');
      ok((await entrar(e.rota, '203.0.113.66', 'esto', 's1')).st === 429, '  ' + e.nome + ': e o endereco do robo segue barrado, mesmo acertando');
      let k = 0; while (k < 80 && (await entrar(e.rota, '192.0.2.' + (k + 1), 'dono', 'errada' + k)).st !== 429) k++;
      ok(k === 30, '⚠️ ' + e.nome + ': trocando de endereco a cada tentativa, a mesma conta aguenta 30 erros e para (' + k + ')');
      ok((await entrar(e.rota, '198.51.100.8', 'esto', 's1')).st === 200, '  ' + e.nome + ': as outras contas seguem entrando');
    }
    const h = await s.pedir('/health');
    ok(h.status === 200 && !/nf_por_venda_amostra/.test(h.corpo) && /"indice_nomes":\{/.test(h.corpo), '⚠️ o /health publico nao mostra a amostra de vendas e notas (e segue com as contagens)');
    const contou = () => pg.pedidos.filter((p) => p.tabela === 'devolucoes' && p.metodo === 'HEAD').length;
    pg.pedidos.length = 0; let fora = true;   // o banco lento e, na 1a rajada, com erro: o erro nao e guardado
    pg.ganchos.interceptar = async (p) => { if (p.tabela !== 'devolucoes' || p.metodo !== 'HEAD') return null; await new Promise((z) => setTimeout(z, 300)); return fora ? { status: 500, corpo: { message: 'fora' } } : null; };
    const rajada = () => Promise.all(Array.from({ length: 30 }, () => s.pedir('/api/keepalive')));
    const ruins = await rajada(), n1 = contou(); fora = false;
    const boas = await rajada(), n2 = contou(), depois = await rajada(); pg.ganchos.interceptar = null;
    ok(ruins.every((x) => x.status === 500) && n1 === 1, '⚠️ /api/keepalive: 30 chamadas juntas com o banco fora = UMA ida, e todas dizem que falhou (' + n1 + ')');
    ok(boas.every((x) => x.status === 200) && n2 === 2 && depois.every((x) => x.status === 200) && contou() === 2, '⚠️ /api/keepalive: 60 chamadas em rajada com o banco lento = UMA ida, e o erro de antes nao ficou guardado (' + (contou() - n1) + ')');
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
