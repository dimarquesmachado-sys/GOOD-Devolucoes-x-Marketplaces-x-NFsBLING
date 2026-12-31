'use strict';
// 26/12/2026 — O TEXTO QUE VEM DE FORA NAO VIRA CODIGO NAS TELAS (check completo pedido pelo dono: "se alguem consegue atacar de fora e
// invadir"). O server.js de producao, as 3 empresas, o Chromium de verdade.
//
// O QUE FOI PROVADO antes do conserto: o ESTOQUISTA gravava uma triagem com o numero do pack (ou o id da NF) adulterado e o codigo rodava
// quando o ADMIN abria o painel, com a sessao dele; o link da DANFE aceitava `javascript:`; o card da Espreita usa como chave o RASTREIO
// que o marketplace manda (em alguns canais quem digita e o comprador) e ele ia cru pra tela. E dentro de onclick="f('...')" o
// `escapeHtml` nao protege: o navegador desfaz o &#39; antes de rodar — por isso um titulo com apostrofo ("caixa d'agua") tambem QUEBRAVA
// o botao Gerar NF nas filas Aprovadas e Problemas.
//
//   A) painel, relatorios e triagem com texto malicioso em todo campo que vem de fora (3 formatos): nada roda, nem ao abrir nem nos
//      botoes; nenhum link javascript:;
//   B) os mesmos botoes entregam o texto ORIGINAL (o titulo com apostrofo abre o Gerar NF; a chave da Espreita acha o proprio card);
//   C) regra fixa no codigo: dentro de onclick, texto so por jsArg/argJs — nunca escapeHtml nem o campo cru.
// Precisa do Chromium do Playwright. Roda com: node test/texto-de-fora-navegador.test.js
const fs = require('fs'), path = require('path');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');

// ── C) a regra no codigo das telas ──
(function regra() {
  const arquivos = [];
  const andar = (d) => { for (const f of fs.readdirSync(path.join(RAIZ, d))) { const p = d + '/' + f; if (fs.statSync(path.join(RAIZ, p)).isDirectory()) andar(p); else if (/\.(js|html)$/.test(f)) arquivos.push(p); } };
  andar('public'); andar('amb-devolucoes/public-AMB');
  // o que pode ir direto: indice do laco, id do nosso banco, sim/nao, numero, texto que so tem digito — e o que passou pela funcao certa
  const PODE = [/^(jsArg|argJs|Number|parseInt)\(/, /^(i|j|id|idx|idCaixa|idSeguro|nfSegura)$/, /^[A-Za-z_$]{1,12}\.(id|defeito_id|destino_defeito_id)$/, /^esc\((id|[A-Za-z_$]{1,12}\.(id|defeito_id|destino_defeito_id))\)$/,
    /^!!/, /^\([^)]*\? 'true' : 'false'\)$/, /^\([\w$.]+ \|\| 0\)$/, /^\([\w$.]+ != null \? Number\([\w$.]+\) : 'null'\)$/, /^String\([^)]*\)\.replace\(\/\[\^0-9\]\/g, ''\)$/, /^btoa\(/];
  let trechos = 0; const ruins = [];
  for (const f of arquivos) fs.readFileSync(path.join(RAIZ, f), 'utf8').split('\n').forEach((l, n) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
    const re = /\bon[a-z]+="((?:\$\{(?:[^{}]|\{[^{}]*\})*\}|'\s*\+(?:[^'"]|'(?:[^'\\]|\\.)*'(?!\s*\+)|"[^"]*")*\+\s*'|[^"])*?)"/g; let m;
    while ((m = re.exec(l))) for (const x of m[1].matchAll(/\$\{((?:[^{}]|\{[^{}]*\})*)\}|\\?'\s*'?\s*\+\s*((?:[A-Za-z_$!(][^+]*?(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*[^+]*?))\s*\+\s*'/g)) {
      const e = String(x[1] || x[2] || '').trim(); if (!e) continue; trechos++;
      if (!PODE.some((r) => r.test(e))) ruins.push(f + ':' + (n + 1) + '  ' + e.slice(0, 80));
    }
  });
  ok(trechos >= 60, '  a regra enxerga os botoes com texto montado (' + trechos + ' trechos)');
  ok(ruins.length === 0, '⚠️ dentro de onclick, texto de fora so por jsArg/argJs (escapeHtml ali NAO protege)' + (ruins.length ? ':\n        ' + ruins.join('\n        ') : ''));
})();

let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }
const EMPRESAS = [{ nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html', sufixo: '' }, { nome: 'AMB', rota: '/amb', painel: '/painel', sufixo: '_amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', painel: '/painel', sufixo: '_girassol', prefixo: 'GIRASSOL_' }];
const hoje = new Date().toISOString();
// os tres formatos: fecha o atributo e abre um elemento; fecha a string do onclick; a entidade ja pronta (o navegador a desfaz)
const FORMATOS = { html: (c) => c + '"><img src=x onerror="__x(\'' + c + '\')">', js: (c) => c + "');__x('" + c + "');('", ent: (c) => c + '&#39;);__x(&#39;' + c + '&#39;);(&#39;' };
function linha(id, M, extra) {
  return Object.assign({ id, shipment_id: M('envio'), order_id: M('pedido'), pack_id: M('pack'), tracking: M('rastreio'), buyer_nome: M('comprador'), buyer_nickname: M('apelido'), pedido_bling_numero: M('bling'),
    produto_titulo: M('titulo'), produto_sku: M('sku'), produto_mlb: M('mlb'), produto_qtd: 1, defeito_qtd: 1, localizacao: M('local'), problema_descricao: M('descricao'), funcionario: M('quem'), marketplace: 'ml',
    nf_numero: M('nf'), nf_serie: '1', nf_chave: '35261200000000000000550010001234561000000017', nf_id_bling: M('idnf'), nf_link_danfe: 'javascript:__x("danfe")', criado_em: hoje, created_at: hoje,
    nf_data_emissao: hoje, nf_valor: 10, nf_itens: [{ sku: M('isku'), titulo: M('ititulo'), descricao: M('idesc'), quantidade: 1, qtd: 1, valor_unit: 3 }], itens_devolvidos: [{ sku: M('dsku'), titulo: M('dtitulo'), qtd: 1 }] }, extra || {});
}
const FILAS = { '': [['aprovado', 'delivered'], ['problema', 'delivered'], ['divergente', 'delivered']], _amb: [['devolucao', 'aprovado'], ['devolucao', 'problema'], ['devolucao', 'divergente']] };
const espreita = (M) => ({ ok: true, quente: true, fontes: {}, atrasadas_30d: [], entregues: ['ml', 'magalu'].map((m) => cardEsp(M, m, 'e')), em_transito: ['ml', 'shopee', 'magalu', 'tiktok'].map((m) => cardEsp(M, m, 't')) });
function cardEsp(M, m, k) { return { marketplace: m, pedido: M('ped' + k), tracking: M('trk' + m + k), chave_nota: M('trk' + m + k), pack_id: M('pk'), cliente: M('cli'), produto: M('prod'), sku: M('esku'), nf: M('enf'), status: M('est'), logistica: M('log'), ticket: m === 'magalu' && k === 'e' ? M('tk') : null, comentario: M('com'), dias_em_transito: 40, dias_desde: 6, valor: 10, itens: [{ titulo: M('eit'), sku: M('eisku'), qtd: 1 }] }; }
const bipe = (M) => ({ ok: true, encontrado: true, codigo: M('codigo'), metodo: M('metodo'), eh_devolucao: true, order: { id: M('oid'), date_created: M('odata'), pack_id: M('opack'), status: M('ostatus'), buyer: { nickname: M('onick') }, payments: [{ status: M('pstatus'), transaction_amount: 10 }],
  order_items: [{ item: { id: 'MLB1', title: M('otit'), seller_sku: M('osku') }, quantity: 1, unit_price: 10 }] }, shipment: { id: M('sid'), status: M('sstatus'), type: M('stipo') }, nf: { numero: M('bnf'), serie: '1', peso: M('peso'), chaveAcesso: M('bchave'), itens: [{ titulo: M('bit'), sku: M('bisku'), ean: M('bean'), quantidade: 1 }] },
  link_marketplace: { nome: M('lnome'), url: 'javascript:__x("link")' }, recados: [{ id: 9, texto: M('recado'), ciente_por: M('cp'), ciente_em: hoje }], claim: null, avisos: [], tentativas: [{ tipo: M('ttipo'), codigo: M('tcod'), status: M('tst') }] });

/* na pagina: o que rodou sozinho + cada on* da tela executado numa caixa de areia (so o __x conta) + os links javascript: */
const varrer = () => {
  const achou = window.__rodou.slice(); window.__rodou = [];
  const mudo = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : mudo()), apply: () => mudo(), set: () => true });
  for (const el of document.querySelectorAll('*')) for (const a of el.attributes) {
    if (/^on/.test(a.name)) {
      const px = new Proxy({}, { has: () => true, get: (t, k) => (k === Symbol.unscopables ? undefined : k === '__x' ? (q) => achou.push('botao: ' + q) : mudo()), set: () => true });
      try { new Function('px', 'with(px){' + a.value + '\n}')(px); } catch (e) { if (/SyntaxError/.test(String(e))) achou.push('botao QUEBRADO: ' + a.value.slice(0, 90)); }
    }
    if ((a.name === 'href' || a.name === 'src') && /^\s*javascript:/i.test(a.value) && !/^\s*javascript:(void\(0\);?|;)?\s*$/i.test(a.value)) achou.push('link: ' + a.value.slice(0, 40));
  }
  return [...new Set(achou)];
};

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1,dono:s2', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1,dono:s2', GOOD_ADMIN_USER: 'dono', SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono', [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 }); let nav = null;
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    nav = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome); const filas = FILAS[e.sufixo ? '_amb' : ''], D = pg.tabela('devolucoes' + e.sufixo); let id = 100;
      for (const f of Object.keys(FORMATOS)) for (const [tipo, status] of filas) {
        D.push(linha(++id, FORMATOS[f], { tipo, status }));                                                                                   // sem a NF de devolucao: o botao Gerar NF
        D.push(linha(++id, FORMATOS[f], { tipo, status, nf_devolucao_numero: FORMATOS[f]('nfdev'), nf_devolucao_id_bling: FORMATOS[f]('idnfdev') }));
      }
      // B) o dia a dia: apostrofo no titulo, no SKU e na nota
      const REAL = { produto_titulo: "Caixa d'água 5\\8 \"premium\" & <nova>", produto_sku: "CX-D'AGUA", nf_numero: '6158', nf_id_bling: '987654' };
      filas.forEach(([tipo, status], i) => D.push(linha(900 + i, (c) => c, Object.assign({ tipo, status, buyer_nome: "Maria D'Ávila", order_id: '20000' + i, nf_link_danfe: 'https://exemplo.invalid/danfe?a=1&b=2', nf_itens: [{ sku: "NOTA-D'AGUA", titulo: 'Da nota', quantidade: 1 }] }, REAL))));
      pg.tabela('tags' + e.sufixo).push({ id: 5, nome: FORMATOS.js('tag'), cor: '#fff' }, { id: 6, nome: FORMATOS.html('tag2'), cor: '#fff' });
      pg.tabela('sku_depara' + e.sufixo).push({ sku_antigo: FORMATOS.js('antigo'), sku_atual: FORMATOS.html('novo') });

      const ctx = await nav.newContext({ viewport: { width: 1300, height: 1000 } });
      await ctx.route((u) => !/^http:\/\/127\.0\.0\.1/.test(u.href), (r) => r.abort());
      await ctx.addInitScript(() => { window.__rodou = []; window.__x = (q) => { window.__rodou.push('SOZINHO: ' + q); }; });
      let formato = 'html'; const base = 'http://127.0.0.1:' + s.porta + e.rota;
      await ctx.route('**/api/admin/espreita*', (r) => r.fulfill({ json: espreita(FORMATOS[formato]) }));
      await ctx.route('**/api/devolucao/identificar/**', (r) => r.fulfill({ json: bipe(FORMATOS[formato]) }));
      const p = await ctx.newPage(), erros = []; p.on('pageerror', (x) => erros.push(String(x))); p.on('dialog', (d) => d.dismiss().catch(() => {}));
      await p.goto(base + '/', { waitUntil: 'load' }); await p.fill('#loginUser', 'dono'); await p.fill('#loginPass', 's2');
      await Promise.all([p.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), p.click('#btnLogin')]);
      const limpo = async (onde) => { await p.waitForTimeout(250); const a = await p.evaluate(varrer); ok(a.length === 0, '⚠️ ' + e.nome + ' › ' + onde + ': nenhum texto de fora virou codigo' + (a.length ? ' — ' + a.slice(0, 6).join(' ; ') : '')); };

      for (formato of Object.keys(FORMATOS)) {
        await p.evaluate(async () => { document.getElementById('codigo').value = '123456'; await buscar(); });
        ok(await p.evaluate(() => /codigo|oid/.test(document.getElementById('resultado').textContent)), '  ' + e.nome + ' › triagem (' + formato + '): o resultado apareceu');
        await limpo('triagem, o resultado do bipe (' + formato + ')');
      }
      await p.goto(base + e.painel, { waitUntil: 'load' });
      await p.waitForFunction(() => document.getElementById('card-902') && document.querySelectorAll('[id^="espArea-"]').length >= 6, null, { timeout: 20000 });
      ok(await p.evaluate(() => document.querySelectorAll('button[onclick^="abrirModalGerarDevolucao"]').length) >= 9, '  ' + e.nome + ' › painel: os cards e os botoes Gerar NF estao na tela');
      await limpo('painel (filas e espreita)');
      // B) os botoes entregam o texto original
      for (let i = 0; i < 3; i++) {
        const a = await p.evaluate((n) => { let v = null; const o = window.abrirModalGerarDevolucao; window.abrirModalGerarDevolucao = function () { v = [].slice.call(arguments); }; const b = document.querySelector('#card-' + n + ' button[onclick^="abrirModalGerarDevolucao"]'); if (b) b.click(); window.abrirModalGerarDevolucao = o; return v; }, 900 + i);
        ok(a && a[1] === REAL.nf_id_bling && a[2] === REAL.nf_numero && a[3] === REAL.produto_titulo && a[5] === "Maria D'Ávila" && a[6] === (filas[i].includes('divergente') ? "NOTA-D'AGUA" : REAL.produto_sku) /* 31/12: no divergente, o produto que sai na nota */, '⚠️ ' + e.nome + ' › ' + filas[i].join('/') + ': o Gerar NF abre com o titulo com apostrofo, inteiro' + (a ? '' : ' — o botao nao rodou') + (a && a[3] !== REAL.produto_titulo ? ' — veio ' + a[3] : ''));
      }
      ok(await p.evaluate(() => (document.querySelector('#card-900 a[href^="https://exemplo.invalid"]') || {}).href) === 'https://exemplo.invalid/danfe?a=1&b=2', '  ' + e.nome + ': o link normal da DANFE continua, inteiro');
      for (formato of Object.keys(FORMATOS)) {
        await p.evaluate(() => carregarEspreita()); await limpo('espreita (' + formato + ')');
        const abriu = await p.evaluate(() => { const b = [...document.querySelectorAll('button[onclick^="espreitaAbrir"]')].filter((x) => /comentar/.test(x.getAttribute('onclick'))); let n = 0; for (const x of b) { x.click(); const a = x.closest('div').parentElement.querySelector('[id^="espArea-"]'); if (a && a.querySelector('textarea')) n++; } return [n, b.length]; });
        ok(abriu[1] >= 6 && abriu[0] === abriu[1], '⚠️ ' + e.nome + ' › espreita (' + formato + '): o 💬 de cada card abre no proprio card (' + abriu.join(' de ') + ')');
        await p.evaluate(() => document.querySelectorAll('button[id^="btnAlerta-"]').forEach((b) => b.click())); await limpo('espreita com as caixas abertas (' + formato + ')');
      }
      await p.evaluate(() => (typeof carregarDepara === 'function' ? carregarDepara() : null)).catch(() => {});
      await p.goto(base + '/admin/relatorios.html', { waitUntil: 'load' }); await p.waitForTimeout(1200);
      await p.evaluate(() => { const b = [...document.querySelectorAll('button')].filter((x) => /filtrar|buscar|tags/i.test(x.textContent)); b.forEach((x) => { try { x.click(); } catch (er) { /* so a tela */ } }); if (typeof renderizarListaTags === 'function') renderizarListaTags(); });
      await p.waitForTimeout(800); await limpo('relatorios');
      ok(!erros.some((x) => /SyntaxError|missing \)/.test(x)), '⚠️ ' + e.nome + ': nenhum botao com o codigo quebrado' + (erros.length ? ' (' + erros.slice(0, 2).join(' ; ') + ')' : ''));
      await ctx.close();
    }
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  if (nav) await nav.close(); s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
