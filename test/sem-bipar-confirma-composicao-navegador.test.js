'use strict';
// A306 (auditoria do Codex, 14/12/2026) — TRIADO SEM BIPAR NAO LIBERA A NOTA INTEIRA SEM ALGUEM CONFIRMAR.
// Painel de verdade no Chromium, com o server.js, nas 3 empresas (o painel e um so). Abre a pagina que o servidor entrega.
//
// O caso: nota de 3 pecas, 1 chegou e o operador foi direto no Problema. A quantidade do card vem da VENDA e a lista do
// que voltou fica vazia; sem outro sinal de parcial o painel respondia "nenhuma falta" e a nota saia INTEIRA — no botao
// "Gerar + Emitir" e no lote "Emitir selecionadas". Uma peca com defeito declarada nao prova que as outras duas vieram.
//
// Aqui, com a lista de cards simulada no formato que o servidor manda:
//   1. sem bipar + nota com mais de uma peca (aprovado com a lista da nota; problema so com a quantidade da venda; duas
//      linhas de 1): o modal pede a confirmacao, o "Gerar + Emitir" nasce travado e o rascunho fica liberado;
//   2. marcar a confirmacao libera o emitir; desmarcar trava de novo; chamar o emitir por fora, sem marcar, nao emite;
//   3. no Problema a confirmacao nao passa por cima do deposito: marcada com a lista ainda carregando, o emitir espera;
//   4. quem bipou tudo, e a nota de uma peca so, seguem como antes (sem pergunta, emitir liberado);
//   5. parcial conhecida segue so rascunho, com o aviso dela (nao as duas caixas);
//   6. o lote pula os cards sem conferencia, diz quantos e por que, e leva os outros.
// Roda com: node test/sem-bipar-confirma-composicao-navegador.test.js     (CAPTURA_MODAL=<pasta> salva as capturas)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [
  { nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html' },
  { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_' },
  { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_' },
];
const CAPTURA = process.env.CAPTURA_MODAL || '';
const chave = (n) => '3526082754845600014755001' + String(n).padStart(9, '0') + '1158076413';
const card = (id, extra) => Object.assign({
  id, tipo: 'aprovado', status: 'aprovado', criado_em: '2026-12-20T13:41:00Z', usuario: 'Fulana', bipagem_ok: true,
  produto_titulo: 'Banqueta de teste ' + id, produto_sku: 'BQ1', produto_qtd: 1, produto_valor_unit: 99.9,
  marketplace: 'ml', order_id: '20000222222' + id, nf_numero: '000' + id, nf_id_bling: '9' + id, nf_serie: '1', nf_chave: chave(id),
  buyer_nome: 'Cliente De Teste', shipment_id: 'BR' + id, fotos: [],
}, extra);
const TRES = [{ sku: 'BQ1', titulo: 'Banqueta', quantidade: 3 }];
const LISTA = {
  ok: true,
  aprovadas: [
    card(701, { produto_qtd: 3, nf_itens: TRES }),                                                        // sem bipar, nota de 3
    card(702, { produto_qtd: 3, nf_itens: TRES, itens_devolvidos: [{ sku: 'BQ1', qtd: 3 }] }),            // bipou as 3
    card(704),                                                                                            // sem bipar, nota de 1
    card(705, { produto_qtd: 2, nf_itens: [{ sku: 'BQ1', quantidade: 1 }, { sku: 'BQ2', quantidade: 1 }] }),   // sem bipar, 2 linhas de 1
    card(706, { produto_qtd: 1, nf_itens: TRES, itens_devolvidos: [{ sku: 'BQ1', qtd: 1 }] }),            // parcial conhecida
    card(707, { produto_qtd: 1, produto_qtd_original: 3 }),                                               // parcial conhecida so pela quantidade (sem lista)
    card(708, { produto_qtd: 1, nf_itens: [{ sku: 'BQ1', quantidade: 1 }, { sku: 'BQ2' }] }),             // sem bipar, 2 linhas, uma sem quantidade
  ],
  problemas: [card(703, { tipo: 'problema', status: 'problema', produto_qtd: 3, problema_descricao: '[Reportado por Fulana] riscado' })],   // o caso da auditoria
  divergentes: [],
};

(async () => {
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
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const dep = { trava: null };
      const DEPOSITOS = [{ id: 'G1', descricao: 'Geral', padrao: true }, { id: 'D1', descricao: 'DEFEITOS' }];
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: CAPTURA ? 2 : 1 });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/admin/devolucoes', (route) => json(route, 200, LISTA));
      await page.route('**/api/depositos*', async (route) => { if (dep.trava) await dep.trava; return json(route, 200, { ok: true, depositos: DEPOSITOS }); });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-701', { timeout: 10000 });

      const ler = () => page.evaluate(() => {
        const b = (id) => { const x = document.getElementById(id); return x ? !x.disabled : null; };
        const av = document.getElementById('avisoComposicao');
        return {
          aviso: av ? av.innerText.replace(/\s+/g, ' ').trim() : '', parcial: !!document.getElementById('avisoParcial'),
          emitir: b('btnGerarEmitir'), rascunho: b('btnGerarRascunho'),
          pergunta: !!document.getElementById('chkComposicao'),
        };
      });
      const clicarGerar = async (id) => {
        await page.click('#card-' + id + ' button[onclick^="abrirModalGerarDevolucao("]');
        await page.waitForFunction((nf) => { const m = document.getElementById('modalGerarConteudo'); return !!m && m.innerText.includes('NF original: ' + nf); }, '000' + id, { timeout: 8000 });
        await page.evaluate(() => new Promise((r) => setTimeout(r, 150)));   // o aviso entra 60 ms depois de abrir
      };
      const abrir = async (id) => {
        await clicarGerar(id);
        await page.waitForFunction(() => { const x = document.getElementById('depModal'); return !!x && x.options.length > 0 && !/carregando/.test(x.options[0].textContent); }, null, { timeout: 8000 });
        await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
        return ler();
      };
      const marcar = (v) => page.evaluate((vv) => { const c = document.getElementById('chkComposicao'); if (c.checked !== vv) c.click(); }, v);
      const fechar = () => page.evaluate(() => fecharModalGerarDevolucao());

      // 1 e 2) sem bipar, nota com mais de uma peca
      for (const [id, n, qual] of [[701, 3, 'aprovado sem bipar, nota de 3'], [705, 2, 'aprovado sem bipar, duas linhas de 1'], [708, 2, 'aprovado sem bipar, duas linhas e uma sem quantidade']]) {
        const m = await abrir(id);
        ok(/sem bipar/i.test(m.aviso) && m.aviso.includes(n + ' peças') && !m.parcial, '⚠️ A306 ' + qual + ': o modal pede a confirmacao das ' + n + ' pecas: "' + m.aviso + '"');
        ok(m.emitir === false, '⚠️ A306 ' + qual + ': o "Gerar + Emitir" nasce travado (saia a nota inteira sem ninguem ter contado)');
        ok(m.rascunho === true, '⚠️ A306 ' + qual + ': o rascunho fica liberado (a duvida confere no Bling)');
        if (CAPTURA && id === 701) await page.screenshot({ path: require('path').join(CAPTURA, 'a306-' + e.nome.toLowerCase() + '-notebook.png') });
        // por fora, sem marcar: nao emite
        const aviso = await page.evaluate(async (i) => { const t = document.getElementById('toast'); t.textContent = ''; await confirmarGerarDevolucao(String(i), '9' + i, '000' + i, true, ''); return t.textContent; }, id);
        const fora = await ler();
        ok(/sem bipar/i.test(aviso) && fora.pergunta && fora.emitir === false, '⚠️ A306 ' + qual + ': o emitir chamado sem a confirmacao nao emite (o modal segue na pergunta)');
        await marcar(true);
        ok((await ler()).emitir === true, '⚠️ A306 ' + qual + ': marcar "conferi, voltaram as ' + n + '" libera o emitir');
        await marcar(false);
        ok((await ler()).emitir === false, '⚠️ A306 ' + qual + ': desmarcar trava de novo');
        await fechar();
      }

      // 3) o caso da auditoria: direto no Problema, so a quantidade da venda. E a confirmacao nao atropela o deposito
      let soltar; dep.trava = new Promise((r) => { soltar = r; });
      await clicarGerar(703);
      const carregando = await ler();
      ok(/sem bipar/i.test(carregando.aviso) && carregando.aviso.includes('3 peças') && carregando.emitir === false, '⚠️ A306 problema sem bipar (3 da venda, sem lista): pede a confirmacao e o emitir esta travado: "' + carregando.aviso + '"');
      await marcar(true);
      ok((await ler()).emitir === false, '⚠️ A306 problema: confirmar com os depositos ainda carregando NAO libera o emitir (iria pro deposito errado)');
      soltar(); dep.trava = null;
      await page.waitForFunction(() => !/carregando/.test(document.getElementById('depModal').options[0].textContent), null, { timeout: 8000 });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
      ok((await ler()).emitir === true, '  problema: deposito carregado e confirmacao marcada — o emitir libera');
      await fechar();
      // a lista de depositos chegando DEPOIS da pergunta montada nao libera o emitir sozinha
      let soltar2; dep.trava = new Promise((r) => { soltar2 = r; });
      await clicarGerar(703);
      soltar2(); dep.trava = null;
      await page.waitForFunction(() => !/carregando/.test(document.getElementById('depModal').options[0].textContent), null, { timeout: 8000 });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
      const semMarcar = await ler();
      ok(semMarcar.emitir === false && semMarcar.rascunho === true, '⚠️ A306 problema: o deposito carregar (depois da pergunta) libera o rascunho, NAO o emitir sem confirmar');
      await fechar();
      const p703 = await abrir(703);
      ok(p703.emitir === false && p703.rascunho === true, '⚠️ A306 problema, deposito carregado e SEM confirmar: emitir travado, rascunho liberado (abrir de novo pergunta de novo)');
      await fechar();

      // 4) quem bipou tudo e a nota de uma peca: como antes
      for (const [id, qual] of [[702, 'bipou as 3 de 3'], [704, 'sem bipar, nota de uma peca']]) {
        const m = await abrir(id);
        ok(!m.aviso && !m.parcial && m.emitir === true && m.rascunho === true, '⚠️ ' + qual + ': sem pergunta, emitir e rascunho liberados (como antes)');
        await fechar();
      }

      // 5) parcial conhecida: so rascunho, com o aviso dela
      const par = await abrir(706);
      ok(par.parcial && !par.aviso && par.emitir === false && par.rascunho === true, '⚠️ parcial conhecida (1 de 3 bipada): segue so rascunho, com o aviso de PARCIAL (sem a caixa de confirmar)');
      await fechar();
      const par2 = await abrir(707);
      ok(par2.parcial && !par2.aviso && par2.emitir === false && par2.rascunho === true, '⚠️ parcial conhecida so pela quantidade (1 de 3, sem lista): so rascunho, com o aviso de PARCIAL (sem a caixa de confirmar)');
      await fechar();

      // celular: a pergunta cabe e nao vaza
      for (const larg of [320, 360, 412]) {
        await page.setViewportSize({ width: larg, height: 760 });
        await abrir(701);
        const med = await page.evaluate(() => { const a = document.getElementById('avisoComposicao').getBoundingClientRect(); return { dir: Math.round(a.right), esq: Math.round(a.left), larg: document.documentElement.clientWidth, rola: document.documentElement.scrollWidth }; });
        ok(med.esq >= 0 && med.dir <= med.larg && med.rola <= med.larg, '  celular ' + larg + 'px: a pergunta cabe na tela (' + med.esq + '–' + med.dir + ' de ' + med.larg + ')');
        if (CAPTURA && e.nome === 'AMB') await page.screenshot({ path: require('path').join(CAPTURA, 'a306-celular-' + larg + '.png') });
        await fechar();
      }
      await page.setViewportSize({ width: 1280, height: 900 });

      // 6) o lote: pula os sem conferencia, diz quantos, leva os outros
      await page.evaluate(() => { window.verificarBridgeInstalada = async () => true; window.confirmarPainel = async (t, msg) => { window.__lote = String(msg); return false; }; });
      const lote = async (secao, ids) => page.evaluate(async ([sec, lista]) => {
        window.__lote = null;
        document.querySelectorAll('.chk-esteira').forEach((c) => { c.checked = lista.includes(Number(c.dataset.id)); });
        const t = document.getElementById('toast'); t.textContent = '';
        await rodarEsteira(sec);
        return { msg: window.__lote, toast: t.textContent };
      }, [secao, ids]);
      const todas = await lote('aprovadas', [701, 702, 704, 705, 706, 707, 708]);
      ok(!!todas.msg && /NF de devolução de 2 card\(s\)/.test(todas.msg), '⚠️ A306 lote das aprovadas: so entram os 2 conferidos (bipou tudo e nota de uma peca) — iam 5: "' + String(todas.msg || todas.toast).split('\n')[0] + '"');
      ok(!!todas.msg && /3 card\(s\) triados SEM BIPAR/.test(todas.msg) && /2 card\(s\) com devolução PARCIAL/.test(todas.msg), '⚠️ A306 lote: diz quantos pulou por estarem sem conferencia (3) e as parciais seguem com o motivo delas (2)');
      const soSem = await lote('aprovadas', [701, 705]);
      ok(!soSem.msg && /Nenhum card pode ir no lote/.test(soSem.toast) && /2 card\(s\) triados SEM BIPAR/.test(soSem.toast), '⚠️ A306 lote so com cards sem conferencia: nao roda e diz por que: "' + soSem.toast + '"');
      const prob = await lote('problemas', [703]);
      ok(!prob.msg && /1 card\(s\) triados SEM BIPAR/.test(prob.toast), '⚠️ A306 lote dos problemas: o card da auditoria nao vai no lote: "' + prob.toast + '"');

      ok(errosJs.length === 0, '  nenhum erro de JS na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    ok(false, 'o teste estourou: ' + ((err && err.stack) || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar();
  }
  console.log(falhas === 0 ? '\n✅ triado sem bipar: a nota inteira so sai com a confirmacao de quem emite' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
