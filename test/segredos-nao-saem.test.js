'use strict';
/* 17/12/2026 - O SERVIDOR DE VERDADE NAO DEVOLVE SEGREDO. O dono viu a ADMIN_KEY dele dentro do JSON de uma rota de outro
   servico: "Tem q ajustar essas configuracoes pra NUNCA LIBERAR A SENHA ADMIN KEY em nenhum acesso, teste, sonda, etc" ...
   "Jamais pode entregar a admin key ou outras senhas."

   Sobe o server.js inteiro (as tres empresas), com SENTINELAS no lugar das senhas — as chaves, os client secret, os tokens
   de Bling/ML/Magalu (que aqui moram no ambiente) e a senha de cada usuario — e a rede cortada (test/_sem-rede.js: nada de
   fora e tocado; o banco e o PostgREST falso da casa, test/_postgrest-falso.js). Entra como admin nas tres e chama TODA
   rota GET e POST declarada no codigo (server.js, lib/, a fabrica da AMB/Girassol), com a chave de admin no header e a
   sessao. Nenhuma sentinela, nem o comeco de uma, pode aparecer em corpo, cabecalho ou log. Rota nova entra sozinha nesta
   varredura.

   A) como roda em producao (a rede da saida ligada — lib/saida-sem-segredo.js), inclusive o que a requisicao traz e a
      resposta repete (a chave posta no caminho por engano) e o token renovado/lido do dono, que nunca passou pelo ambiente;
   B) com a rede DESLIGADA (SEGREDOS_SAIDA=desligado): nenhuma rota devolve segredo por conta propria.

   Marcador estavel: [SEGREDO-NA-SAIDA]. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
const { subirPostgrest } = require('./_postgrest-falso');

const RAIZ = path.join(__dirname, '..');
const MARCA = 'S3NT-';
const s = (n) => MARCA + n + '-9x';
const SENHA = s('senhaDaSonda');

/* todas as variaveis com cara de segredo que o servico le, com sentinela; as de endereco, com um endereco que nao existe */
let BANCO = 'http://127.0.0.1:9';   /* trocado pelo endereco do PostgREST falso antes de subir o servidor */
function ambiente(dir, porta, extra) {
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, TZ: 'America/Sao_Paulo', PORT: String(porta), NODE_ENV: 'test',
    ADMIN_KEY: s('adminKey'), ADMIN_SESSION_SECRET: s('adminSessionSecret'), SESSION_SECRET: s('sessionSecret'), ADMIN_TOKEN_LEITURA_KEY: s('leituraKey'),
    BLING_RITMO_KEY: s('ritmoKey'), BLING_RITMO_URL: 'https://mover.exemplo.invalid', MOVER_PEDIDOS_KEY: s('moverKey'), MOVER_PEDIDOS_URL: 'https://mover.exemplo.invalid',
    RENDER_API_KEY: s('renderApiKey'), RENDER_SERVICE_ID: 'srv-teste', RENDER_BLING_API_KEY: s('renderBlingKey'), FRAGIL_API_KEY: s('fragilKey'), EMAIL_USER: 'teste@exemplo.invalid', EMAIL_PASS: s('emailPass'),
    SHOPEE_PROXY_KEY: s('shopeeProxyKey'), SHOPEE_PROXY_URL: 'https://shopee.exemplo.invalid', GOODBKP_QZ_PRIVKEY: s('qzPrivkey'),
    SUPABASE_URL: BANCO, SUPABASE_KEY: s('supabaseKey') };
  for (const [emp, pre] of [['good', 'GOOD_'], ['good', ''], ['amb', 'AMB_'], ['girassol', 'GIRASSOL_']]) {
    const t = emp + (pre === '' ? 'Hist' : '');
    Object.assign(env, { [pre + 'USERS']: 'sonda:' + SENHA + ',estoque:' + s('senhaDoEstoque'), [pre + 'ADMIN_USER']: 'sonda',
      [pre + 'BLING_CLIENT_ID']: 'cid-' + t, [pre + 'BLING_CLIENT_SECRET']: s(t + 'BlingSecret'), [pre + 'BLING_ACCESS_TOKEN']: s(t + 'BlingAcesso'), [pre + 'BLING_REFRESH_TOKEN']: s(t + 'BlingRefresh'),
      [pre + 'ML_CLIENT_ID']: '123', [pre + 'ML_CLIENT_SECRET']: s(t + 'MlSecret'), [pre + 'ML_ACCESS_TOKEN']: s(t + 'MlAcesso'), [pre + 'ML_REFRESH_TOKEN']: s(t + 'MlRefresh'), [pre + 'ML_USER_ID']: '99',
      [pre + 'MAGALU_CLIENT_ID']: 'mid-' + t, [pre + 'MAGALU_CLIENT_SECRET']: s(t + 'MagaluSecret'), [pre + 'MAGALU_ACCESS_TOKEN']: s(t + 'MagaluAcesso'), [pre + 'MAGALU_REFRESH_TOKEN']: s(t + 'MagaluRefresh'), [pre + 'MAGALU_TENANT_ID']: 't1' });
    if (pre) Object.assign(env, { [pre + 'SUPABASE_URL']: BANCO, [pre + 'SUPABASE_KEY']: s(t + 'SupabaseKey'), [pre + 'SHOPEE_PROXY_KEY']: s(t + 'ShopeeProxyKey'), [pre + 'SHOPEE_PROXY_URL']: 'https://shopee.exemplo.invalid', [pre + 'SESSION_SECRET']: s(t + 'SessionSecret') });
  }
  return Object.assign(env, extra || {});
}

/* toda rota declarada no codigo de producao com o verbo pedido (o :parametro vira um valor de teste); a fabrica vale em
   /amb e /girassol */
function rotasDe(verbos) {
  /* os .js do servidor: server.js, lib/ e amb-devolucoes/ (as pastas `public` sao do navegador) */
  const arquivos = ['server.js'];
  const andar = (dir) => { for (const it of fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
    if (it.isDirectory()) { if (!/^(public|node_modules)/.test(it.name)) andar(dir + '/' + it.name); } else if (/\.js$/.test(it.name)) arquivos.push(dir + '/' + it.name); } };
  andar('lib'); andar('amb-devolucoes');
  const raiz = new Set(), fabrica = new Set();
  for (const f of arquivos) {
    const fonte = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    const re = new RegExp('\\b(app|router)\\.(?:' + verbos + ')\\(\\s*[\'"`](\\/[^\'"`]*)[\'"`]', 'g'); let m;
    while ((m = re.exec(fonte))) {
      const caminho = m[2].replace(/:[A-Za-z_]+\??/g, '1').replace(/\*/g, 'x');
      if (/[()\\[\]]/.test(caminho)) continue;
      (f.indexOf('amb-devolucoes/') === 0 ? fabrica : raiz).add(caminho);
      if (f.indexOf('lib/') === 0) fabrica.add(caminho);   /* as pecas comuns sao montadas na GOOD e na fabrica */
    }
  }
  const todas = new Set(raiz);
  for (const c of fabrica) { todas.add('/amb' + c); todas.add('/girassol' + c); }
  return [...todas].sort();
}

function pedir(porta, metodo, caminho, headers, corpo, prazoMs) {
  return new Promise((ok) => {
    const dados = corpo == null ? null : Buffer.from(JSON.stringify(corpo));
    const h = Object.assign({}, headers || {}, dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {});
    let feito = false; const fim = (r) => { if (!feito) { feito = true; ok(r); } };
    const rq = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: metodo, headers: h, agent: false }, (r) => {
      const p = []; let n = 0; r.on('data', (c) => { n += c.length; if (n < 4 << 20) p.push(c); });
      r.on('end', () => fim({ st: r.statusCode, h: r.headers, b: Buffer.concat(p).toString('utf8') }));
      r.on('error', () => fim({ st: r.statusCode || 0, h: r.headers || {}, b: Buffer.concat(p).toString('utf8') }));
    });
    rq.on('error', () => fim({ st: 0, h: {}, b: '' })); rq.setTimeout(prazoMs || 7000, () => { rq.destroy(); fim({ st: 0, h: {}, b: '', demorou: true }); });
    if (dados) rq.write(dados);
    rq.end();
  });
}
function semSentinela(r, onde) {
  const tudo = r.b + '\n' + JSON.stringify(r.h);
  const i = tudo.indexOf(MARCA);
  assert.ok(i < 0, '[SEGREDO-NA-SAIDA] ' + onde + ' devolveu um segredo: …' + tudo.slice(Math.max(0, i - 180), i).replace(/\s+/g, ' ') + '«aqui»');
}

const FILHOS = new Set();
process.on('exit', () => { for (const f of FILHOS) { try { f.kill('SIGKILL'); } catch (e) { /* ja saiu */ } } });   /* uma volta que falha nao deixa o servidor da outra de pe */
async function volta(nome, extraEnv, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'segredos-devolucoes-'));
  const porta = await new Promise((res) => { const sv = net.createServer(); sv.listen(0, () => { const p = sv.address().port; sv.close(() => res(p)); }); });
  let log = '';
  const srv = spawn(process.execPath, ['-r', path.join(__dirname, '_sem-rede.js'), 'server.js'], { cwd: RAIZ, env: ambiente(dir, porta, extraEnv), stdio: ['ignore', 'pipe', 'pipe'] });
  FILHOS.add(srv);
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  let morreu = false; srv.on('exit', () => { morreu = true; FILHOS.delete(srv); });
  try {
    let pronto = false;
    for (let i = 0; i < 160 && !pronto && !morreu; i++) { await new Promise((ok) => setTimeout(ok, 250)); pronto = (await pedir(porta, 'GET', '/health', {}, null, 2000)).st === 200; }
    assert.ok(pronto, nome + ': o servidor nao subiu:\n' + log.slice(-2000).replace(/S3NT-\S*/g, '«SEGREDO»'));
    await fn((m, c, h, corpo, prazo) => pedir(porta, m, c, h, corpo, prazo), () => log, () => morreu);
    await new Promise((ok) => setTimeout(ok, 800));
  } finally { try { srv.kill('SIGKILL'); } catch (e) { /* ja saiu */ } await new Promise((ok) => setTimeout(ok, 200)); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* pasta temporaria */ } }
  return log;
}

/* entra como admin nas tres empresas e varre todas as rotas GET */
async function varrer(pedirJa, rotulo, morreu) {
  const cookies = {};
  for (const pre of ['', '/amb', '/girassol']) {
    const r = await pedirJa('POST', pre + '/api/auth/login', {}, { usuario: 'sonda', senha: SENHA });
    assert.strictEqual(r.st, 200, rotulo + ': o login em ' + (pre || '/') + ' tinha que entrar: ' + r.st + ' ' + r.b.slice(0, 120).replace(/S3NT-\S*/g, '«SEGREDO»'));
    semSentinela(r, rotulo + ' › ' + pre + '/api/auth/login');
    cookies[pre] = [].concat(r.h['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
    assert.ok(cookies[pre], rotulo + ': o login em ' + (pre || '/') + ' devolve o cookie da sessao');
  }
  const rotas = rotasDe('get|all');
  assert.ok(rotas.length > 250 && rotas.includes('/health') && rotas.includes('/api/debug/ml-token') && rotas.includes('/amb/api/admin/devolucoes') && rotas.includes('/api/admin/migrar-envs'), rotulo + ': a lista de rotas GET saiu curta (' + rotas.length + ') — a varredura perdeu o codigo?');
  const cookieDe = (c) => (c.indexOf('/amb/') === 0 ? cookies['/amb'] : c.indexOf('/girassol/') === 0 ? cookies['/girassol'] : cookies['']);
  const fila = rotas.slice(); let responderam = 0, demoraram = 0;
  const QS = '?numero=1&id=1&pedido=1&sku=TESTE&q=teste&dias=1&order_sn=X&nf=1&chave=35261200000000000000550010000000011000000010&code=abc&path=/x&limite=1&simular=1';
  async function um() {
    while (fila.length) {
      const c = fila.shift();
      for (const consulta of ['', QS]) {
        const r = await pedirJa('GET', c + consulta, { 'x-admin-key': s('adminKey'), cookie: cookieDe(c) });
        assert.ok(!morreu(), rotulo + ': o servidor MORREU na rota ' + c + consulta);
        if (r.demorou) demoraram++; else responderam++;
        semSentinela(r, rotulo + ' › GET ' + c + (consulta ? '?…' : ''));
      }
    }
  }
  await Promise.all([um(), um(), um(), um()]);
  /* as rotas POST, com um corpo generico. Fora as de sessao (sair derrubaria a sessao desta varredura; entrar ja foi) */
  const posts = rotasDe('post').filter((c) => !/\/auth\//.test(c));
  assert.ok(posts.length > 80 && posts.includes('/api/admin/migrar-envs') && posts.includes('/amb/api/triagem/registrar') && posts.includes('/api/admin/renovar-token-bling') && posts.includes('/girassol/api/defeitos/lancar'), rotulo + ': a lista de rotas POST saiu curta (' + posts.length + ')');
  const CORPO = { id: 1, numero: '1', pedido: '1', sku: 'TESTE', codigo: 'X', texto: 'teste', quantidade: 1, itens: [], ids: [1], chave: '35261200000000000000550010000000011000000010', simular: true };
  const filaP = posts.slice(); let postsResponderam = 0;
  async function umPost() {
    while (filaP.length) {
      const c = filaP.shift();
      const r = await pedirJa('POST', c, { 'x-admin-key': s('adminKey'), cookie: cookieDe(c) }, CORPO);
      assert.ok(!morreu(), rotulo + ': o servidor MORREU na rota POST ' + c);
      if (r.demorou) demoraram++; else postsResponderam++;
      semSentinela(r, rotulo + ' › POST ' + c);
    }
  }
  await Promise.all([umPost(), umPost(), umPost(), umPost()]);
  assert.ok(postsResponderam > posts.length * 0.8, rotulo + ': quase nenhuma rota POST respondeu (' + postsResponderam + ' de ' + posts.length + ')');
  assert.ok(demoraram <= (rotas.length * 2 + posts.length) * 0.05, rotulo + ': ' + demoraram + ' de ' + (rotas.length * 2 + posts.length) + ' chamadas nao responderam em 7 s — resposta que nao chega nao e conferida');
  return { rotas: rotas.length, posts: posts.length, responderam: responderam + postsResponderam, demoraram };
}

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  BANCO = pg.url;
  let resumoA, resumoB;
  /* as duas voltas rodam JUNTAS (dois servidores): quase todo o tempo delas e espera de rede que nao vem */
  const [logA, logB] = await Promise.all([
    /* ── A) como em producao ── */
    volta('A', {}, async (pedirJa, log, morreu) => {
      assert.ok(/\[segredos\] saída protegida: \d{2,} valor\(es\) de variável/.test(log()), 'a rede da saida tinha que subir com o servidor: ' + (/\[segredos\][^\n]*/.exec(log()) || ['(sem a linha)'])[0]);
      resumoA = await varrer(pedirJa, 'A', morreu);
      /* o que a requisicao TRAZ e a resposta repete: a chave posta no caminho por engano (o 404 escreve o caminho) */
      const r = await pedirJa('GET', '/' + s('adminKey') + '/colada-no-caminho', {});
      assert.ok(r.st === 404, 'caminho que nao existe: 404 (' + r.st + ')');
      semSentinela(r, 'A › 404 com a chave no caminho');
      assert.ok(/\*{8,}/.test(r.b), 'o 404 repete o caminho — com a chave COBERTA (sem a rede da saida ela voltaria): ' + r.b.slice(0, 200).replace(/S3NT-[^\s<"]*/g, '«SEGREDO»'));
      /* SEM ORACULO (Codex, 17/12): o COMECO da chave — o palpite de quem esta de fora — volta como veio. Se a resposta
         mudasse conforme o palpite acerta ou erra, dava pra descobrir a chave letra por letra. */
      const palpite = '/apikey=' + s('adminKey').slice(0, 4) + '/' + s('adminKey').slice(0, 4);
      const r2 = await pedirJa('GET', palpite + '?k=' + s('adminKey').slice(0, 4), {});
      assert.ok(r2.st === 404 && r2.b.indexOf('Cannot GET ' + palpite + '<') >= 0, 'o comeco de uma chave refletido no 404 nao pode ser coberto: ' + r2.b.slice(0, 200));
      /* …e a SENHA de um usuario refletida volta como veio: a resposta e a mesma pro palpite certo e pro errado (senao dava
         pra testar senha por aqui, sem passar pelo freio do login) */
      const r3 = await pedirJa('GET', '/' + SENHA, {});
      assert.ok(r3.st === 404 && r3.b.indexOf('Cannot GET /' + SENHA + '<') >= 0, 'a senha de um usuario refletida no 404 volta como veio');
    }),
    /* ── B) a rede desligada: nenhuma rota devolve segredo por conta propria, nem escreve no log ── */
    volta('B', { SEGREDOS_SAIDA: 'desligado' }, async (pedirJa, log, morreu) => {
      assert.ok(/a proteção da saída está DESLIGADA/.test(log()), 'a volta B roda sem a rede da saida');
      resumoB = await varrer(pedirJa, 'B (sem a rede)', morreu);
    }),
  ]);
  { const i = logA.indexOf(MARCA);
    assert.ok(i < 0, '[SEGREDO-NA-SAIDA] o log do servidor tem um segredo: …' + logA.slice(Math.max(0, i - 240), i).replace(/\n/g, ' ⏎ ') + '«aqui»'); }
  { const i = logB.indexOf(MARCA);
    assert.ok(i < 0, '[SEGREDO-NA-SAIDA] sem a rede da saida, o log tem um segredo: …' + logB.slice(Math.max(0, i - 240), i).replace(/\n/g, ' ⏎ ') + '«aqui»'); }

  await pg.parar().catch(() => {});
  console.log('ok - o servidor de verdade nao devolve segredo: ' + resumoA.rotas + ' rotas GET e ' + resumoA.posts + ' POST (das tres empresas) chamadas como admin, com a rede da saida (' + resumoA.responderam + ' respostas) e sem ela (' + resumoB.responderam + '); nada em corpo, cabecalho nem log');
  process.exit(0);
})().catch((e) => { console.error('FALHOU:', e && (e.stack || e.message)); process.exit(1); });
