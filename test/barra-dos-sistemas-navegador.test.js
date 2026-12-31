'use strict';
// 31/12/2026 — o dono: "percebi q o Devolucoes nao ta no padrao de menu, pra ir pros outros servicos, dashboard, WMS, etc,
// pra ficar padrao, tanto celular, qto desktop, ajusta pfavor todas empresas".
// A barra dos sistemas e UMA (o nav.js do Mover-Pedidos, a mesma do Checkout, do Dashboard, do WMS e do DRE). O Painel Admin
// do Devolucoes ja a carregava; as telas de BIPE e de DEFEITOS, nao. Elas sao abertas tambem pelo estoquista, entao a barra
// vem com `data-so-admin`: so aparece quando a sessao e de admin.
//
// No navegador de verdade, com o server.js de producao, no ENDERECO de producao (o nav.js decide a empresa e os botoes pelo
// endereco da tela; aqui o endereco publico e servido pelo servidor local), nas 3 empresas, no celular e no notebook:
//   - admin: a barra aparece, com os sistemas da empresa da tela e o Devolucoes aceso;
//   - estoquista: nao aparece;
//   - nada passa da largura da tela.
// O nav.js vem do repositorio do Mover-Pedidos ao lado (NAV_JS=/caminho troca); sem ele, o teste avisa e nao reprova.
// Roda com: node test/barra-dos-sistemas-navegador.test.js   (PRINTS=/caminho grava as telas)
const fs = require('fs');
const path = require('path');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const RAIZ = path.join(__dirname, '..');
const HOST = 'https://good-devolucoes-x-marketplaces-x-nfsbling.onrender.com';
const NAV_URL = 'https://mover-pedidos-aguardando-x-atendido.onrender.com/comum/nav.js';
const EMPRESAS = [{ nome: 'GOOD', rota: '', bipe: 'public/index.html', defeitos: 'public/defeitos.html', auth: 'public/js/auth.js', prefixoMover: '/good-checkout-offline' },
  { nome: 'AMB', rota: '/amb', prefixo: 'AMB_', bipe: 'amb-devolucoes/public-AMB/index-AMB.html', defeitos: 'amb-devolucoes/public-AMB/defeitos-AMB.html', auth: 'amb-devolucoes/public-AMB/js-AMB/auth.js', prefixoMover: '/amb-checkout-offline' },
  { nome: 'Girassol', rota: '/girassol', prefixo: 'GIRASSOL_', prefixoMover: '/girassol-backup-offline' }];

// 1) o fonte: nenhuma tela que o estoquista abre tem a TAG da barra (uma tag esperando o outro servico atrasaria o `load`,
//    que e quando a tela confere a sessao — Codex #754); quem pede o arquivo e o login de admin
for (const e of EMPRESAS.filter((x) => x.bipe)) {
  for (const arq of [e.bipe, e.defeitos]) {
    const html = fs.readFileSync(path.join(RAIZ, arq), 'utf8');
    ok(!/<script[^>]*comum\/nav\.js/.test(html), '⚠️ ' + arq + ': sem <script src> da barra (nada na tela espera o Mover-Pedidos pra carregar)');
  }
  const auth = fs.readFileSync(path.join(RAIZ, e.auth), 'utf8');
  ok(/window\.__ehAdmin = \(d\.tipo === 'admin'\);[\s\S]{0,220}if \(window\.__ehAdmin\) mostrarBarraDosSistemas\(\);/.test(auth) && auth.includes("s.src = '" + NAV_URL + "'") && /s\.async = true/.test(auth), '⚠️ ' + e.auth + ': so o login de admin pede a barra, e solta (async)');
  const def = fs.readFileSync(path.join(RAIZ, e.defeitos), 'utf8');
  ok(/window\.addEventListener\('load'[\s\S]{0,400}eu\.tipo === 'admin'[\s\S]{0,300}comum\/nav\.js/.test(def), '⚠️ ' + e.defeitos + ': so depois do load, e so pro admin, pede a barra');
}

(async () => {
  const navJs = process.env.NAV_JS || path.join(RAIZ, '..', 'mover-pedidos-aguardando-x-atendido', 'public', 'comum', 'nav.js');
  if (!fs.existsSync(navJs)) {
    console.log('aviso o nav.js do Mover-Pedidos nao esta em ' + navJs + ' — a parte do navegador nao rodou (NAV_JS=/caminho)');
    console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
    process.exit(falhas ? 1 : 0);
  }
  const env = {
    USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
  };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, '⚠️ o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    const abrir = async (largura, celular, travarBarra) => {
      const pedidosNav = [];
      const ctx = await navegador.newContext({ viewport: { width: largura, height: 900 }, isMobile: !!celular, hasTouch: !!celular });
      // o endereco publico do Devolucoes, servido pelo servidor local; o nav.js, do repositorio do Mover; o resto de fora, nada
      await ctx.route('**/*', async (route) => {
        const u = route.request().url();
        if (u === NAV_URL) { pedidosNav.push(u); if (travarBarra) return new Promise(() => {});   /* o Mover-Pedidos que nao responde */
          return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(navJs, 'utf8') }); }
        if (u.startsWith(HOST + '/')) {
          try { const resp = await route.fetch({ url: 'http://127.0.0.1:' + s.porta + u.slice(HOST.length), maxRedirects: 0 }); return route.fulfill({ response: resp }); } catch (e) { return route.abort(); }
        }
        return route.abort();
      });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      return { ctx, page, errosJs, pedidosNav };
    };
    const entrar = async (page, e, usuario, senha) => {
      await page.goto(HOST + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', usuario); await page.fill('#loginPass', senha);
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { state: 'visible', timeout: 8000 });
      await page.waitForTimeout(400);
    };
    const medida = (page) => page.evaluate(() => { const b = document.getElementById('nav-paineis'); const r = b ? b.getBoundingClientRect() : null;
      return { tem: !!b, papel: b ? b.getAttribute('data-papel') : null, larg: document.documentElement.clientWidth, rolagem: document.documentElement.scrollWidth, direita: r ? Math.round(r.right) : 0, altura: r ? Math.round(r.height) : 0,
        links: b ? Array.from(b.querySelectorAll('a')).map((a) => a.getAttribute('href')) : [], aceso: b ? Array.from(b.querySelectorAll('.np-aqui')).map((x) => x.textContent.trim()) : [] }; });

    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      // ADMIN, no celular e no notebook
      for (const [largura, celular] of [[360, true], [412, true], [1280, false]]) {
        const t = await abrir(largura, celular);
        await entrar(t.page, e, 'dono', 's2');
        await t.page.waitForSelector('#nav-paineis', { state: 'attached', timeout: 8000 }).catch(() => {});
        const m = await medida(t.page);
        ok(m.tem && m.papel === 'admin', '⚠️ ' + largura + ' px, admin: a barra dos sistemas aparece na tela de bipe');
        const destinos = m.links.map((h) => { try { return decodeURIComponent(String(h)); } catch (x) { return String(h); } });
        ok(destinos.some((h) => h.includes(e.prefixoMover + '/painel')) && destinos.some((h) => h.includes(e.prefixoMover + '/dashboard')), '  ' + largura + ' px: com o Checkout e o Dashboard da ' + e.nome + (destinos.length && !destinos.some((h) => h.includes(e.prefixoMover)) ? ' — ' + destinos.slice(0, 3).join(' | ') : ''));
        ok(m.aceso.some((x) => /Devolu/.test(x)), '  ' + largura + ' px: o Devoluções fica aceso (é onde a pessoa está): ' + JSON.stringify(m.aceso));
        ok(m.rolagem <= m.larg + 1 && m.direita <= m.larg + 1, '⚠️ ' + largura + ' px: nada passa da largura da tela (tela ' + m.larg + ', pagina ' + m.rolagem + ', barra ate ' + m.direita + ', altura ' + m.altura + ')');
        if (process.env.PRINTS && e.nome === 'GOOD') await t.page.screenshot({ path: process.env.PRINTS + '/barra-bipe-' + largura + '.png' });
        if (largura === 1280) {
          await t.page.goto(HOST + e.rota + (e.rota ? '/defeitos-AMB.html' : '/defeitos.html'), { waitUntil: 'load' }).catch(() => {});
          await t.page.waitForSelector('#nav-paineis', { state: 'attached', timeout: 8000 }).catch(() => {});
          const d = await medida(t.page);
          ok(d.tem && d.papel === 'admin', '⚠️ admin: a barra aparece tambem na tela de Defeitos (' + t.page.url().replace(HOST, '') + ')');
        }
        ok(t.errosJs.length === 0, '  ' + largura + ' px: sem erro de JavaScript' + (t.errosJs.length ? ': ' + t.errosJs.join(' | ') : ''));
        await t.ctx.close();
      }
      // ESTOQUISTA: nao ve
      {
        const t = await abrir(412, true);
        await entrar(t.page, e, 'esto', 's1');
        await t.page.waitForTimeout(600);
        const m = await medida(t.page);
        ok(!m.tem && t.pedidosNav.length === 0, '⚠️ estoquista: a barra dos sistemas NAO aparece na tela de bipe, e o arquivo dela nem e pedido (' + t.pedidosNav.length + ')');
        await t.page.goto(HOST + e.rota + (e.rota ? '/defeitos-AMB.html' : '/defeitos.html'), { waitUntil: 'load' }).catch(() => {});
        await t.page.waitForTimeout(600);
        ok(!(await medida(t.page)).tem && t.pedidosNav.length === 0, '⚠️ estoquista: nem na tela de Defeitos');
        await t.ctx.close();
      }
      // (Codex #754) O MOVER-PEDIDOS NAO RESPONDE: a tela de bipe abre, o admin entra e bipa; so a barra nao vem
      {
        const t = await abrir(412, true, true);
        let entrou = true;
        try { await entrar(t.page, e, 'dono', 's2'); } catch (x) { entrou = false; }
        ok(entrou && await t.page.isVisible('#codigo'), '⚠️ com o Mover-Pedidos sem responder: o login e a tela de bipe funcionam (ninguem fica esperando a barra)');
        ok(t.pedidosNav.length === 1 && !(await medida(t.page)).tem, '  a barra foi pedida (admin) e so ela nao veio');
        await t.ctx.close();
      }
    }
  } catch (e) {
    ok(false, 'excecao: ' + (e && e.stack || e));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    s.matar();
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
