'use strict';
// 26/12/2026 — O PAINEL ABRE LEVE (auditoria do Devolucoes pedida pelo dono: "otimizacao"). Medido com o server.js de verdade e 50 fichas de
// problema com 6 fotos: abrir o painel baixava as fotos de TODAS as fichas (300), cada uma passando pelo nosso servidor, com uma conferencia no
// banco e o arquivo inteiro; e a lista de recados da GOOD fazia uma consulta por recado, tres vezes.
//   A) as tres empresas, no Chromium: ao abrir so vem as fotos perto da tela; rolando, as outras chegam; "Baixar todas" segue com todas;
//   B) GOOD: a lista de recados em poucas idas ao banco, com o MESMO "resolvido" de antes, e com o banco recusando.
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
const { chromium } = require('playwright');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const EMPRESAS = [{ nome: 'GOOD', rota: '', suf: '', painel: '/painel-devolucoes.html' }, { nome: 'AMB', rota: '/amb', suf: '_amb', prefixo: 'AMB_', painel: '/painel' }, { nome: 'Girassol', rota: '/girassol', suf: '_girassol', prefixo: 'GIRASSOL_', painel: '/painel' }];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FICHAS = 50, POR_FICHA = 6;

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono',
    [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789' });
  const agora = Date.now();
  for (const e of EMPRESAS) for (let i = 0; i < FICHAS; i++) { const d = new Date(agora - i * 36e5).toISOString();
    pg.tabela('devolucoes' + e.suf).push({ id: i + 1, tipo: 'problema', status: 'problema', marketplace: 'mercadolivre', shipment_id: '4400000' + i, order_id: '20000' + i, nf_numero: String(1000 + i), nf_serie: '1', produto_sku: 'SKU-' + i, produto_titulo: 'Produto ' + i, produto_qtd: 1, problema_descricao: 'riscado',
      problema_fotos: Array.from({ length: POR_FICHA }, (_, k) => 'https://x.supabase.co/storage/v1/object/public/fotos-problema/t/' + i + '-' + k + '.jpg'), localizacao: 'A-01', funcionario: 'esto', created_at: d, criado_em: d }); }
  const s = await subir({ env, tetoMs: 45000 }); let nav = null;
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    nav = await chromium.launch(); const base = 'http://127.0.0.1:' + s.porta;
    for (const e of EMPRESAS) {
      const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage(), pedidas = new Set(), erros = [];
      page.on('pageerror', (x) => erros.push(String(x.message || x)));
      await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
      await page.route(/\/api\/admin\/foto\//, (r) => { pedidas.add(new URL(r.request().url()).pathname); return r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }); });
      for (const rota of ['/api/auth/login', '/api/admin/auth/login']) await page.request.post(base + e.rota + rota, { data: { usuario: 'dono', senha: 's2' } });
      // 31/12/2026 - o painel pede o indice de NF de devolucao ao abrir e REDESENHA a fila quando ele chega: o teste espera
      // essa resposta antes de mexer na tela (senao a foto que ele ia rolar e trocada por outra no meio do caminho)
      const indice = page.waitForResponse((r) => /\/api\/admin\/indice-nf-devolucao/.test(r.url()), { timeout: 12000 }).catch(() => null);
      await page.goto(base + e.rota + e.painel, { waitUntil: 'load' });
      await page.waitForFunction((n) => document.querySelectorAll('.fotos-mini img').length >= n, FICHAS * POR_FICHA, { timeout: 15000 });
      await indice;
      await page.waitForTimeout(1500);
      const abriu = pedidas.size, total = await page.evaluate(() => document.querySelectorAll('.fotos-mini img').length);
      ok(total >= FICHAS * POR_FICHA && abriu < total / 3, '⚠️ ' + e.nome + ': abrir o painel baixa so as fotos perto da tela (' + abriu + ' de ' + total + ')');
      const ultima = page.locator('.fotos-mini img').last(), visivel = await ultima.isVisible();
      if (!visivel) await page.evaluate(() => { for (let x = [...document.querySelectorAll('.fotos-mini img')].pop(); x && x !== document.body; x = x.parentElement) if (getComputedStyle(x).display === 'none') x.style.display = 'block'; });
      await ultima.scrollIntoViewIfNeeded(); await page.waitForFunction(() => { const i = [...document.querySelectorAll('.fotos-mini img')].pop(); return i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
      const veio = await ultima.evaluate((i) => i.complete && i.naturalWidth > 0), url = await page.evaluate(() => document.querySelector('.btn-baixar-fotos').parentElement.previousElementSibling.querySelectorAll('img[data-foto]').length);
      ok(veio && url === POR_FICHA && erros.length === 0, '⚠️ ' + e.nome + ': rolando ate a ultima ficha a foto dela aparece, e "Baixar todas" segue com as ' + POR_FICHA + ' (' + JSON.stringify({ veio, erros }) + ')');
      await ctx.close();
    }

    // ── B ──
    const chave = '35261200000000000000550010000000011000000017', D = pg.tabela('devolucoes'), R = pg.tabela('recados');
    D.push({ id: 901, status: 'concluido', shipment_id: '77001', order_id: '1', nf_numero: null }, { id: 902, status: 'problema', shipment_id: '77002', order_id: '77003', nf_numero: '55' }, { id: 903, status: 'aguardando', shipment_id: '77004', order_id: '2', nf_numero: ' ' }, { id: 904, status: 'concluido', shipment_id: null, order_id: '3', nf_chave: chave });
    const CASOS = [['77001', true], ['77003', true], ['77004', false], ['99999', false], [chave, true], ['0077001', true]];
    CASOS.forEach(([c], i) => R.push({ id: i + 1, chave: c, texto: 't', ativo: true, criado_em: new Date(agora - i * 1000).toISOString() }));
    for (let i = 0; i < 80; i++) R.push({ id: 100 + i, chave: '88' + (1000 + i), texto: 't', ativo: true, criado_em: new Date(agora - 1e6 - i * 1000).toISOString() });
    let ck = ''; for (const rota of ['/api/auth/login', '/api/admin/auth/login']) { const l = await s.pedir(rota, { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } }); ck += [].concat(l.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ') + '; '; }
    const lista = async () => { const n = pg.pedidos.filter((p) => p.tabela === 'devolucoes').length, r = await s.pedir('/api/admin/recados', { cookie: ck }); return { j: JSON.parse(r.corpo), idas: pg.pedidos.filter((p) => p.tabela === 'devolucoes').length - n }; };
    const a = await lista(), por = new Map((a.j.recados || []).map((r) => [r.chave, r.resolvido]));
    ok(CASOS.every(([c, certo]) => por.get(c) === certo), '⚠️ GOOD: o "resolvido" de cada recado e o de antes (triada, com nota, pela chave, com zeros na frente; sem nota e sem triagem nao) (' + JSON.stringify(CASOS.map(([c]) => por.get(c))) + ')');
    ok(a.j.recados.length === 86 && a.idas <= 8, '⚠️ GOOD: 86 recados em ' + a.idas + ' idas ao banco (eram 86)');
    pg.ganchos.interceptar = (p) => (p.tabela === 'devolucoes' ? { status: 500, corpo: { message: 'fora' } } : null);
    const b = await lista(); pg.ganchos.interceptar = null;
    ok(b.j.ok === true && b.j.recados.length === 86 && b.j.recados.every((r) => r.resolvido === false), '  banco recusando a conferencia: os recados aparecem, nenhum dado por resolvido');
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  if (nav) await nav.close(); s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
