'use strict';
// O DIVERGENTE GERA E EMITE A NF DE DEVOLUCAO, COM O PRODUTO DA VENDA E NO GERAL (31/12/2026).
// Painel de verdade no Chromium, com o server.js, nas 3 empresas (o painel e um so). Abre a pagina que o servidor entrega.
//
// O dono, com o print do modal (GOOD, NF 81895: vendeu 2x GLOBO12-BRANCO e voltaram 2x G12-B-G9): "pra produto divergente,
// define depósito devolução GERAL. e pq não tem a opção de gerar NF, só rascunho? Tem q ter. Arruma pra todas empresas". E, logo
// depois: "se eu gerar a NF devolução com outro produto, fica errado a saída da NF de venda … quebra estoque de 2 produtos. O
// ideal, era eu conseguir gerar a devolução da NF com o mesmo produto X da NF de venda, mas no WMS, no A GUARDAR, refletisse os
// produtos que de fato vieram divergentes".
//
// Aqui, com a lista de cards e a de depositos simuladas no formato que o servidor manda, e a extensao de mentira no lugar da Toolbox:
//   1. o caso do dono: abre no GERAL, com "Criar rascunho" e "Gerar + Emitir" liberados; o modal diz o que sai na nota (o da
//      venda) e o que voltou, e manda NAO trocar o produto; emitir pede a extensao emitir=true no GERAL, uma vez, da NF da venda;
//      a busca de "ja tem nota" vai com o SKU da nota e com a data da venda;
//   2. voltaram MENOS pecas do que a nota tem: so rascunho, dizendo o que tirar (nota de uma linha; de varias, com a linha que o
//      estoquista apontou; de varias sem saber qual: manda conferir);
//      nota com MAIS DE UM produto nunca sai direto, nem com a quantidade batendo: do outro produto o card nao diz nada (Codex #760);
//   3. sem a lista da nota no card (ou com linha sem quantidade): o emitir espera a confirmacao; o rascunho fica liberado;
//   4. card marcado "so rascunho" segue so rascunho; problema segue no DEFEITOS; aprovado segue sem o aviso do divergente;
//   5. no celular o modal cabe na tela.
// Roda com: node test/divergente-gera-e-emite-navegador.test.js     (CAPTURA_MODAL=<pasta> salva as capturas)
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('FALHA Playwright nao instalado: ' + e.message); process.exit(1); }

const EMPRESAS = [
  { nome: 'GOOD', rota: '', painel: '/painel-devolucoes.html', id: 'good', defeitos: 'DEFEITOS API' },
  { nome: 'AMB', rota: '/amb', painel: '/amb/painel', prefixo: 'AMB_', id: 'amb', defeitos: 'DEFEITOS' },
  { nome: 'Girassol', rota: '/girassol', painel: '/girassol/painel', prefixo: 'GIRASSOL_', id: 'girassol', defeitos: 'Defeito' },
];
const CAPTURA = process.env.CAPTURA_MODAL || '';
const chave = (n) => '3526082754845600014755001' + String(n).padStart(9, '0') + '1158076413';
const texto = (x, y, nome) => '[DIVERGENTE por Diego] NF tinha SKU ' + x + ', mas voltou SKU ' + y + ' (' + nome + ')';
// o formato da GOOD: a data do card e `created_at`, e a da venda e `nf_data_emissao` (nao existe `criado_em` nem `nf_data`)
const card = (id, extra) => Object.assign({
  id, tipo: 'divergente', status: 'pendente', created_at: '2026-12-30T22:39:00Z', usuario: 'Diego',
  produto_titulo: 'Globo Vidro 12cm Esfera Bola Soquete G9 Rosca Bocal Jabuticaba Gimpo G12-B-G9', produto_sku: 'G12-B-G9', produto_qtd: 2, produto_valor_unit: 78.99,
  problema_descricao: texto('GLOBO12-BRANCO-2X', 'G12-B-G9', 'Globo Vidro 12cm Esfera Bola Soquete G9 Rosca Bocal Jabuticaba Gimpo G12-B-G9'),
  marketplace: 'ml', order_id: '20000333333' + id, nf_numero: '000' + id, nf_id_bling: '9' + id, nf_serie: '1', nf_chave: chave(id), nf_data_emissao: '2026-12-14',
  buyer_nome: 'Cliente De Teste', shipment_id: 'BR' + id, problema_fotos: [],
}, extra);
const GLOBO = (q) => [{ sku: 'GLOBO12-BRANCO', titulo: 'Globo Vidro 12cm Esfera Bola Jabuticaba Branco Fosco Leitoso Gimpo GLOBO12-BRANCO', quantidade: q }];
const VARIAS = [{ sku: 'LUM-A', quantidade: 3 }, { sku: 'CABO-B', quantidade: 1 }];
const LISTA = {
  ok: true,
  aprovadas: [card(809, { tipo: 'aprovado', status: 'aprovado', problema_descricao: '', produto_qtd: 1, bipagem_ok: true, nf_itens: [{ sku: 'G12-B-G9', quantidade: 1 }] })],
  problemas: [card(808, { tipo: 'problema', status: 'problema', produto_qtd: 1, problema_descricao: '[Reportado por Lucas] riscado', nf_itens: [{ sku: 'G12-B-G9', quantidade: 1 }] })],
  divergentes: [
    card(801, { nf_itens: GLOBO(2) }),                                                                    // o caso do dono
    card(802, { nf_itens: GLOBO(3) }),                                                                    // vieram 2 de 3
    card(803, { nf_itens: VARIAS, problema_descricao: texto('lum-a', 'G12-B-G9', 'Globo') }),              // 2 no lugar do LUM-A: falta 1 LUM-A e o cabo
    card(804, { nf_itens: VARIAS, problema_descricao: texto('KIT-LUM', 'G12-B-G9', 'Globo') }),            // nao da pra saber qual linha
    card(805),                                                                                            // sem a lista da nota
    card(806, { nf_itens: [{ sku: 'GLOBO12-BRANCO' }] }),                                                  // linha sem quantidade
    card(816, { nf_itens: [{ sku: 'LUM-A', quantidade: 1 }, { sku: 'CABO-B' }], produto_qtd: 1, problema_descricao: texto('LUM-A', 'G12-B-G9', 'Globo') }),                         // dois produtos, um sem quantidade
    card(807, { nf_itens: GLOBO(2), so_rascunho: true }),
    card(810, { nf_itens: GLOBO(1), produto_qtd: null }),                                                 // card sem a quantidade: 1 peca
    card(811, { nf_itens: VARIAS, produto_qtd: 3, problema_descricao: texto('CABO-B', 'G12-B-G9', 'Globo') }),   // mais pecas do que a linha apontada: nao da pra dizer quais
    card(813, { nf_itens: VARIAS, produto_qtd: 4, problema_descricao: texto('CABO-B', 'G12-B-G9', 'Globo') }),   // a quantidade bate com a da nota, mas o LUM-A ninguem contou
    card(814, { nf_itens: [{ sku: 'GLOBO12-BRANCO', quantidade: 1 }, { sku: 'globo12-branco', quantidade: 1 }] }),   // o mesmo produto em duas linhas
    card(815, { nf_itens: GLOBO(2), nf_data_emissao: null }),                                            // sem a data da venda
    card(812, { tipo: 'devolucao', status: 'divergente', nf_itens: GLOBO(3) }),                            // o formato da fabrica (a fila mora no status)
  ],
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
      const DEPOSITOS = [{ id: 'G1', descricao: 'Geral', padrao: true }, { id: 'D1', descricao: e.defeitos }, { id: 'F1', descricao: 'Shopee Full' }];
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: CAPTURA ? 2 : 1 });
      const page = await ctx.newPage();
      const errosJs = []; page.on('pageerror', (err) => errosJs.push(String((err && err.message) || err)));
      const buscas = [], registros = [];
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      await page.route('**/api/admin/devolucoes', (route) => json(route, 200, LISTA));
      await page.route('**/api/depositos*', (route) => json(route, 200, { ok: true, depositos: DEPOSITOS }));
      await page.route('**/api/ids-fiscais*', (route) => json(route, 200, { ok: true, idNaturezaOperacao: '1001', idEmpresaControl: '2002' }));
      await page.route('**/api/admin/nf-devolucao?*', (route) => { buscas.push(new URL(route.request().url()).searchParams); return json(route, 200, { ok: true, achou: false }); });
      await page.route('**/api/admin/resolver-id-nf?*', (route) => json(route, 200, { ok: true, empresa: e.rota.slice(1) || 'good', idBling: '9801', idLoja: '55' }));
      await page.route('**/api/admin/deposito-da-nf/*', (route) => json(route, 200, { ok: true, gravado: true }));   // 01/01/2027 (GW02): a escolha, antes da NF
      await page.route('**/api/admin/registrar-devolucao-gerada/*', (route) => { registros.push(JSON.parse(route.request().postData())); return json(route, 200, { ok: true }); });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-801', { timeout: 10000 });
      // a Toolbox de mentira: responde como a ponte e guarda o que a tela pediu
      await page.evaluate(() => {
        window.__pedidos = [];
        window.addEventListener('message', (ev) => {
          const d = ev.data || {};
          if (/PING/.test(String(d.tipo || ''))) window.postMessage({ tipo: 'GOOD_BRIDGE_PONG' }, '*');
          if (d.tipo !== 'GOOD_BRIDGE_CRIAR_DEVOLUCAO') return;
          window.__pedidos.push(d.payload);
          window.postMessage({ tipo: 'GOOD_BRIDGE_RESPOSTA', requisicaoId: d.requisicaoId, ok: true, resultado: { idNotaDevolucao: '777001', numero: '083001', emitida: !!d.payload.emitir } }, '*');
        });
        window.verificarBridgeInstalada = async () => true;
      });

      const ler = () => page.evaluate(() => {
        const b = (id) => { const x = document.getElementById(id); return x ? !x.disabled : null; };
        const t = (id) => { const x = document.getElementById(id); return x ? x.innerText.replace(/\s+/g, ' ').trim() : ''; };
        const sel = document.getElementById('depModal');
        return { emitir: b('btnGerarEmitir'), rascunho: b('btnGerarRascunho'), pergunta: t('avisoComposicao'), parcial: t('avisoParcial'), divergente: t('avisoDivergente'),
          texto: t('modalGerarConteudo'), deposito: sel ? sel.options[sel.selectedIndex].textContent.replace('📦', '').trim() : '' };
      });
      const abrir = async (id) => {
        await page.click('#card-' + id + ' button[onclick^="abrirModalGerarDevolucao("]');
        await page.waitForFunction((nf) => { const m = document.getElementById('modalGerarConteudo'); return !!m && m.innerText.includes('NF original: ' + nf); }, '000' + id, { timeout: 8000 });
        await page.waitForFunction(() => { const x = document.getElementById('depModal'); return !!x && x.options.length > 0 && !/carregando/.test(x.options[0].textContent); }, null, { timeout: 8000 });
        await page.evaluate(() => new Promise((r) => setTimeout(r, 150)));   // o aviso entra 60 ms depois de abrir
        return ler();
      };
      const fechar = () => page.evaluate(() => fecharModalGerarDevolucao());
      const foto = (nome) => (CAPTURA ? page.screenshot({ path: require('path').join(CAPTURA, 'div-' + e.id + '-' + nome + '.png') }) : null);

      // 1) o caso do dono
      const m = await abrir(801);
      ok(m.deposito === 'Geral', '⚠️ divergente: o deposito abre no GERAL (' + m.deposito + ')');
      ok(m.emitir === true && m.rascunho === true, '⚠️ divergente: "Gerar + Emitir" e "Criar rascunho" liberados');
      ok(/Sai na nota: 2× GLOBO12-BRANCO\b/.test(m.texto) && /Voltou de fato: 2× G12-B-G9\b/.test(m.texto), '⚠️ o modal diz o que sai na nota (o da venda) e o que voltou');
      ok(/Não troque o produto na nota/.test(m.divergente) && /A guardar do WMS mostra o que voltou/.test(m.divergente) && /cliente que trocou, use o depósito de DEFEITOS/.test(m.divergente) && !/Só rascunho/.test(m.texto), '⚠️ e manda NAO trocar o produto (antes mandava trocar, e so dava o rascunho)');
      ok(!m.pergunta && !m.parcial, '  sem pergunta e sem aviso de parcial: vieram as 2 da nota');
      const b = buscas[buscas.length - 1];
      ok(!!b && b.get('sku') === 'GLOBO12-BRANCO', '⚠️ a busca de "ja tem nota" vai com o produto que sai na nota (' + (b && b.get('sku')) + ')');
      ok(!!b && b.get('desde') === '2026-12-14', '⚠️ e com a data da venda (na GOOD ia vazia: "sem data da venda pra abrir a janela"): ' + (b && b.get('desde')));
      await foto('notebook');
      await page.click('#btnGerarEmitir');
      await page.waitForFunction(() => /NF de devolução emitida/.test(document.getElementById('modalGerarConteudo').innerText), null, { timeout: 8000 }).catch(() => {});
      const pedidos = await page.evaluate(() => window.__pedidos);
      ok(pedidos.length === 1 && pedidos[0].emitir === true && pedidos[0].idDeposito === 'G1' && pedidos[0].idNFOriginal === '9801' && pedidos[0].devolucaoId === '801', '⚠️ emitir pede a extensao UMA nota, emitida, no GERAL, da NF da venda: ' + JSON.stringify(pedidos));
      ok(pedidos.length === 1 && pedidos[0].empresa === await page.evaluate(() => window.APP_EMPRESA), '  com a empresa desta tela (' + (pedidos[0] && pedidos[0].empresa) + ')');
      ok(registros.length === 1 && registros[0].nf_devolucao_id_bling === '777001', '  e a nota fica registrada no card');
      await fechar();
      await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
      await page.waitForSelector('#card-801', { timeout: 10000 });

      // 2) voltaram menos pecas do que a nota tem
      for (const [id, tirar, qual] of [
        [802, /remova: 1× GLOBO12-BRANCO —/, 'vieram 2 de 3'],
        [803, /remova: 1× LUM-A · 1× CABO-B —/, 'vieram 2 no lugar do LUM-A (de 3), numa nota com o cabo'],
        [804, /mais de um produto, 4 peças, e o card diz que voltaram 2/, 'nota de varias linhas, sem saber qual foi trocada'],
        [811, /mais de um produto, 4 peças, e o card diz que voltaram 3/, 'vieram mais pecas do que a linha apontada'],
        [816, /a nota tem mais de um produto, e o card diz que voltaram 1/, 'nota de dois produtos, um sem a quantidade'],
        [813, /mais de um produto, 4 peças, e o card diz que voltaram 4/, 'vieram 4 no lugar do cabo e a nota tem 4 (3 sao do LUM-A)'],
        [812, /remova: 1× GLOBO12-BRANCO —/, 'o card no formato da fabrica (a fila no status)']]) {
        const p = await abrir(id);
        ok(p.emitir === false && p.rascunho === true && tirar.test(p.parcial), '⚠️ ' + qual + ': so rascunho, dizendo o que tirar: "' + p.parcial + '"');
        await fechar();
      }

      // 3) sem a lista da nota: quem emite confirma
      for (const [id, qual] of [[805, 'sem a lista da nota no card'], [806, 'nota com linha sem quantidade']]) {
        const p = await abrir(id);
        ok(p.emitir === false && p.rascunho === true && /Não sei quantas peças a nota de venda tem/.test(p.pergunta) && !/-1/.test(p.pergunta) && !p.parcial, '⚠️ ' + qual + ': o emitir espera a confirmacao: "' + p.pergunta + '"');
        await page.evaluate(async (i) => { await confirmarGerarDevolucao(String(i), '9' + i, '000' + i, true, ''); }, id);
        ok((await page.evaluate(() => (window.__pedidos || []).length)) === 0 && (await ler()).emitir === false, '⚠️ ' + qual + ': o emitir chamado sem confirmar nao sai');
        await page.click('#chkComposicao');
        ok((await ler()).emitir === true, '  ' + qual + ': confirmou, libera');
        await fechar();
      }
      const duas = await abrir(814);
      ok(duas.emitir === true && !duas.parcial && /Sai na nota: 2× GLOBO12-BRANCO\b/.test(duas.texto), '⚠️ o mesmo produto em duas linhas da nota: vieram as 2, o emitir libera');
      await fechar();
      await abrir(815);
      ok(buscas[buscas.length - 1].get('desde') === null, '⚠️ sem a data da venda, a busca vai sem data (o servidor avisa que nao sabe) — nunca com a data da triagem, que esconderia a nota emitida antes dela');
      await fechar();
      const semLista = await abrir(805);
      ok(/Sai na nota: GLOBO12-BRANCO-2X/.test(semLista.texto), '  sem a lista, diz o SKU que a triagem anotou');
      await fechar();
      const umaSo = await abrir(810);
      ok(umaSo.emitir === true && /Voltou de fato: 1× G12-B-G9/.test(umaSo.texto), '  card sem a quantidade: 1 peca (igual ao que o WMS recebe)');
      await fechar();

      // 4) o que nao muda
      const so = await abrir(807);
      ok(so.emitir === null && so.rascunho === true && /Só rascunho para este caso/.test(so.texto) && so.deposito === 'Geral', '⚠️ card marcado "so rascunho" segue sem o emitir');
      await fechar();
      const prob = await abrir(808);
      ok(prob.deposito === e.defeitos && !prob.divergente && prob.emitir === true && /Produto: Globo/.test(prob.texto), '⚠️ problema segue no ' + e.defeitos + ', sem o aviso do divergente');
      await fechar();
      const apr = await abrir(809);
      ok(apr.deposito === 'Geral' && !apr.divergente && apr.emitir === true && /Produto: Globo/.test(apr.texto), '  aprovado segue como era');
      await fechar();

      // 5) celular
      for (const larg of [320, 360, 412]) {
        await page.setViewportSize({ width: larg, height: 760 });
        await abrir(801);
        const med = await page.evaluate(() => {
          const L = document.documentElement.clientWidth, c = document.getElementById('modalGerarConteudo');
          const b = document.getElementById('btnGerarEmitir'); b.scrollIntoView({ block: 'nearest' }); const rb = b.getBoundingClientRect();
          const alcanca = rb.top >= 0 && rb.bottom <= innerHeight && document.elementFromPoint(rb.left + rb.width / 2, rb.top + rb.height / 2) === b;
          const fora = [...c.querySelectorAll('*')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.right > L + 1 || r.left < -1); }).map((x) => x.id || x.tagName);
          return { L, fora, alcanca, rola: document.documentElement.scrollWidth };
        });
        ok(!med.fora.length && med.rola <= med.L, '  celular ' + larg + 'px: o modal cabe (' + (med.fora.join(', ') || 'nada fora') + ')');
        ok(med.alcanca, '⚠️ celular ' + larg + 'px: da pra chegar no "Gerar + Emitir"');
        await foto('cel' + larg);
        await fechar();
      }
      ok(errosJs.length === 0, '  nenhum erro de JS na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) {
    ok(false, 'o teste estourou: ' + ((err && err.stack) || err));
  } finally {
    if (navegador) await navegador.close().catch(() => {});
    await s.matar();
  }
  console.log(falhas === 0 ? '\n✅ o divergente gera e emite a nota com o produto da venda, no GERAL' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
