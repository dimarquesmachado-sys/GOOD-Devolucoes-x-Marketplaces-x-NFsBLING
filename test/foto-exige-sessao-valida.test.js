'use strict';
// 21/12/2026 — CHECK DE SEGURANCA: A FOTO DO PRODUTO EXIGE SESSAO VALIDA, NAO UM COOKIE QUALQUER.
//
// A rota da GOOD `/api/produto/imagem/:id` (lib/rotas-admin-good-extra.js) dava por logado quem mandasse um cookie
// `sessao` com QUALQUER texto (`!!req.cookies.sessao`). Sem senha nenhuma, quem soubesse o endereco fazia o servidor ir
// ao Bling (ate 4 chamadas por pedido, na mesma cota da bipagem) e punha codigo inventado na fila prioritaria das fotos.
// Medido no server.js de verdade antes do conserto: cookie forjado -> 200 e "bling recusou a listagem".
//
//   A. a peca: cookie que existe mas NAO vale -> 401, sem tocar no Bling nem na fila; sessao que vale -> passa; sem o
//      validador injetado a rota FECHA (so o admin entra);
//   B. o server.js de verdade: cookie forjado -> 401; login de verdade (estoquista) -> entra; depois de SAIR, o mesmo
//      cookie nao entra mais (a rota usa a conferencia do requerLogin: assinatura, validade, revogacao);
//   C. de carona no mesmo check: a resposta nao anuncia `X-Powered-By` e leva `Strict-Transport-Security`, na raiz e
//      nas empresas da fabrica.
// Marcador estavel: [FOTO-SESSAO-VALIDA]. Roda com: node test/foto-exige-sessao-valida.test.js
const path = require('path');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
const R = path.join(__dirname, '..');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

function montarPeca(extra) {
  const rotas = []; const idas = { bling: 0, fila: 0 };
  const app = { get: (p, ...f) => rotas.push({ p, h: f[f.length - 1] }), post() {}, put() {}, delete() {}, use() {} };
  require(path.join(R, 'lib', 'rotas-admin-good-extra.js'))(app, Object.assign({
    chamarBling: async () => { idas.bling++; return { ok: false }; }, sleep: async () => {}, requerAdmin: (a, b, n) => n(), adminOk: () => false,
    fotoDoIndice: () => null, indiceTemProduto: () => false, anotarFotoPedida: () => { idas.fila++; },
  }, extra || {}));
  const h = rotas.find((x) => x.p === '/api/produto/imagem/:id').h;
  const chamar = (req) => new Promise((res) => { let st = 200; h(Object.assign({ query: {}, params: { id: 'SKU-X' }, cookies: {} }, req), { status(s) { st = s; return this; }, json(o) { res({ st, o }); } }); });
  return { chamar, idas };
}

(async () => {
  // ── A. a peca ──
  {
    const p = montarPeca({ sessaoValida: () => false });
    const r = await p.chamar({ cookies: { sessao: 'qualquer-coisa' } });
    ok(r.st === 401 && r.o.erro === 'faca login', '[FOTO-SESSAO-VALIDA] cookie que EXISTE mas nao vale: 401 (era 200) — veio ' + r.st);
    ok(p.idas.bling === 0 && p.idas.fila === 0, '  e nao foi ao Bling nem mexeu na fila das fotos (bling ' + p.idas.bling + ', fila ' + p.idas.fila + ')');
    const r2 = await p.chamar({ cookies: { sessao: 'qualquer-coisa' }, query: { semBling: '1' } });
    ok(r2.st === 401 && p.idas.fila === 0, '  nem com semBling=1 (que punha o codigo na fila prioritaria)');
  }
  {
    const p = montarPeca({ sessaoValida: (req) => req.cookies.sessao === 'a-que-vale' });
    const r = await p.chamar({ cookies: { sessao: 'a-que-vale' }, query: { semBling: '1' } });
    ok(r.st === 200 && r.o.ok === true && r.o.via === 'sem_indice_sem_bling', '[FOTO-SESSAO-VALIDA] sessao que VALE passa como antes: ' + JSON.stringify(r.o).slice(0, 90));
    const r2 = await p.chamar({ cookies: { sessao: 'outra' }, query: { semBling: '1' } });
    ok(r2.st === 401, '  e a mesma peca recusa o cookie que o validador nao reconhece');
  }
  {
    const p = montarPeca({});   // sem o validador: fecha (nao volta a confiar na existencia do cookie)
    const r = await p.chamar({ cookies: { sessao: 'qualquer-coisa' } });
    ok(r.st === 401, '[FOTO-SESSAO-VALIDA] sem o validador injetado a rota FECHA: ' + r.st);
    const padm = montarPeca({ adminOk: () => true });
    const ra = await padm.chamar({ query: { semBling: '1' } });
    ok(ra.st === 200, '  o admin (chave ou sessao de admin) continua entrando');
    const pobj = montarPeca({ sessaoValida: () => 'sim' });
    ok((await pobj.chamar({ cookies: { sessao: 'x' } })).st === 401, '  so `true` do validador abre (resposta torta nao vira login)');
  }

  // ── B e C. o server.js de verdade ──
  const pg = await subirPostgrest({ tabelas: {} });
  const env = {
    SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good',
    USERS: 'esto:s1,dono:s2', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1,dono:s2', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    AMB_SUPABASE_URL: pg.url, AMB_SUPABASE_KEY: 'k-amb', AMB_USERS: 'esto:s1,dono:s2', AMB_ADMIN_USER: 'dono', AMB_SESSION_SECRET: 'segredo-da-amb-so-pra-teste-0123456789',
  };
  const s = await subir({ env, tetoMs: 45000 });
  try {
    ok(s.subiu, 'o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    const rota = '/api/produto/imagem/SKU-QUE-NAO-EXISTE';
    const semNada = await s.pedir(rota);
    ok(semNada.status === 401, '[FOTO-SESSAO-VALIDA] servidor: sem cookie, 401 (' + semNada.status + ')');
    for (const forjado of ['sessao=qualquer-coisa', 'sessao=x.y', 'sessao=j%3A%7B%22a%22%3A1%7D', 'sessao=eyJ1IjoiZG9ubyIsInQiOiJhZG1pbiJ9.assinatura-inventada']) {
      const r = await s.pedir(rota, { cookie: forjado });
      ok(r.status === 401 && !/bling/i.test(r.corpo), '[FOTO-SESSAO-VALIDA] servidor: cookie FORJADO (' + forjado.slice(0, 28) + '…) nao entra: ' + r.status + ' ' + r.corpo.slice(0, 80));
    }
    const login = await s.pedir('/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
    const cookie = ((login.headers['set-cookie'] || []).find((x) => x.startsWith('sessao=')) || '').split(';')[0];
    ok(login.status === 200 && cookie, 'o estoquista entra pelo login de verdade');
    const comSessao = await s.pedir(rota + '?semBling=1', { cookie });
    ok(comSessao.status === 200 && /sem_indice_sem_bling/.test(comSessao.corpo), '[FOTO-SESSAO-VALIDA] servidor: a sessao de verdade (estoquista) entra como antes: ' + comSessao.status + ' ' + comSessao.corpo.slice(0, 90));
    const sair = await s.pedir('/api/auth/logout', { metodo: 'POST', cookie, corpo: {} });
    const depois = await s.pedir(rota + '?semBling=1', { cookie });
    ok(sair.status === 200 && depois.status === 401, '[FOTO-SESSAO-VALIDA] servidor: depois de SAIR, o mesmo cookie nao entra mais (' + depois.status + ')');

    // C. cabecalhos, na raiz e na fabrica
    for (const caminho of ['/', '/health', '/amb/status', rota]) {
      const r = await s.pedir(caminho);
      ok(r.headers['x-powered-by'] === undefined, '[CABECALHOS] ' + caminho + ': nao anuncia X-Powered-By (' + r.headers['x-powered-by'] + ')');
      ok(/^max-age=\d{7,}$/.test(String(r.headers['strict-transport-security'] || '')), '[CABECALHOS] ' + caminho + ': leva Strict-Transport-Security (' + r.headers['strict-transport-security'] + ')');
    }
  } catch (e) {
    ok(false, 'excecao: ' + (e && e.message));
  } finally {
    s.matar();
    await pg.parar().catch(() => {});
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
