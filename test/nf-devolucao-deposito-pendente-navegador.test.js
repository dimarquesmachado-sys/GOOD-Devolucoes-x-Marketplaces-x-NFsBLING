'use strict';
// 01/01/2027 — GPT GW02, a tela: a escolha do deposito e gravada ANTES de pedir a NF, e o "vinculada, deposito pendente" aparece.
// O painel de verdade no Chromium, com o server.js, nas 3 empresas; a extensao e as respostas do servidor sao simuladas.
//   1. a ordem: escolha gravada → extensao → registro (no botao de um card e na esteira);
//   2. a escolha nao gravou: NENHUMA NF e pedida, e a tela diz; 3. o nome do deposito desconhecido: idem;
//   4. o deposito pendente: repete o registro, sem outra NF; continuando, a tela avisa e a esteira NAO conclui o card —
//      mesmo com a extensao dizendo que registrou; 5. no celular o aviso cabe.
// Roda com: node test/nf-devolucao-deposito-pendente-navegador.test.js     (CAPTURA_MODAL=<pasta> salva as capturas)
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
const card = (id) => ({ id, tipo: 'problema', status: 'problema', created_at: '2026-12-30T22:39:00Z', usuario: 'Diego', produto_titulo: 'Luminaria De Teste', produto_sku: 'LUM-A', produto_qtd: 1, bipagem_ok: true,
  problema_descricao: 'riscado', marketplace: 'ml', order_id: '2000033333' + id, nf_numero: '000' + id, nf_id_bling: '9' + id, nf_serie: '1', nf_chave: '3526082754845600014755001' + String(id).padStart(9, '0') + '1158076413',
  nf_data_emissao: '2026-12-14', buyer_nome: 'Cliente De Teste', problema_fotos: [], nf_itens: [{ sku: 'LUM-A', quantidade: 1 }] });

(async () => {
  const env = { USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) { env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono'; env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789'; }
  const s = await subir({ env, tetoMs: 45000 });
  let navegador = null;
  try {
    ok(s.subiu, 'o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    navegador = await chromium.launch();
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errosJs = [], avisos = []; page.on('pageerror', (x) => errosJs.push(String((x && x.message) || x)));
      page.on('dialog', async (d) => { avisos.push(d.message()); await d.accept(); });
      const json = (route, status, corpo) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      let ordem = [], escolha = () => [200, { ok: true, gravado: true }], registro = () => [200, { ok: true }], conclusoes = [];
      await page.exposeFunction('__anotar', (x) => { ordem.push(x); });
      await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
      await page.route('**/api/admin/devolucoes', (route) => json(route, 200, { ok: true, aprovadas: [], problemas: [card(901)], divergentes: [] }));
      await page.route('**/api/depositos*', (route) => json(route, 200, { ok: true, depositos: [{ id: 'G1', descricao: 'Geral', padrao: true }, { id: 'D1', descricao: e.defeitos }] }));
      await page.route('**/api/ids-fiscais*', (route) => json(route, 200, { ok: true, idNaturezaOperacao: '1001', idEmpresaControl: '2002' }));
      await page.route('**/api/admin/nf-devolucao?*', (route) => json(route, 200, { ok: true, achou: false }));
      await page.route('**/api/admin/resolver-id-nf?*', (route) => json(route, 200, { ok: true, empresa: e.rota.slice(1) || 'good', idBling: '9801', idLoja: '55' }));
      await page.route('**/api/admin/concluir/*', (route) => { conclusoes.push(route.request().url()); return json(route, 200, { ok: true }); });
      await page.route('**/api/admin/deposito-da-nf/*', (route) => { const d = JSON.parse(route.request().postData()).deposito_nome; ordem.push('escolha:' + d); return json(route, ...escolha()); });
      await page.route('**/api/admin/registrar-devolucao-gerada/*', (route) => { ordem.push('registro:' + JSON.parse(route.request().postData()).deposito_nome); return json(route, ...registro()); });

      await page.goto('http://127.0.0.1:' + s.porta + e.rota + '/', { waitUntil: 'load' });
      await page.fill('#loginUser', 'dono'); await page.fill('#loginPass', 's2');
      await Promise.all([page.waitForResponse((r) => /\/api\/auth\/login/.test(r.url())), page.click('#btnLogin')]);
      await page.waitForSelector('#codigo', { timeout: 8000 });
      const recarregar = async () => {
        ordem = []; avisos.length = 0; conclusoes = [];
        await page.goto('http://127.0.0.1:' + s.porta + e.painel, { waitUntil: 'networkidle' });
        await page.waitForSelector('#card-901', { timeout: 10000 });
        await page.evaluate(() => {
          window.addEventListener('message', async (ev) => {
            const d = ev.data || {};
            if (/PING/.test(String(d.tipo || ''))) window.postMessage({ tipo: 'GOOD_BRIDGE_PONG' }, '*');
            if (d.tipo !== 'GOOD_BRIDGE_CRIAR_DEVOLUCAO') return;
            await window.__anotar('NF:' + d.payload.idDeposito);
            window.postMessage({ tipo: 'GOOD_BRIDGE_RESPOSTA', requisicaoId: d.requisicaoId, ok: true, resultado: { idNotaDevolucao: '777001', numero: '083001', emitida: true, auto_registro: { ok: true } } }, '*');
          });
          window.verificarBridgeInstalada = async () => true;
        });
      };
      const emitir = async () => {
        await page.click('#card-901 button[onclick^="abrirModalGerarDevolucao("]');
        await page.waitForFunction(() => { const x = document.getElementById('depModal'); return !!x && x.options.length > 0 && !/carregando/.test(x.options[0].textContent); }, null, { timeout: 8000 });
        await page.click('#btnGerarEmitir');
        await page.waitForFunction(() => !/Gerando \+ emitindo/.test(document.getElementById('modalGerarConteudo').innerText), null, { timeout: 15000 });
        return page.evaluate(() => document.getElementById('modalGerarConteudo').innerText.replace(/\s+/g, ' '));
      };
      const PENDENTE = () => [503, { ok: false, vinculada: true, deposito_pendente: true, erro: 'a NF 083001 esta VINCULADA ao card, mas o deposito NAO ficou registrado (falha simulada)' }];

      // 1) a ordem
      await recarregar();
      let t = await emitir();
      ok(ordem.join(' > ') === 'escolha:' + e.defeitos + ' > NF:D1 > registro:' + e.defeitos, '[DEPOSITO-GW02] a escolha e gravada ANTES de pedir a NF: ' + ordem.join(' > '));
      ok(/NF de devolução emitida/.test(t) && !/PENDENTE/.test(t) && !avisos.length, '  tudo certo: nenhum aviso');
      // 2) a escolha nao grava
      escolha = () => [503, { ok: false, erro: 'falha simulada' }];
      await recarregar(); t = await emitir();
      ok(!ordem.some((x) => x.startsWith('NF:')) && ordem.length === 3 && /A NF NÃO foi gerada/.test(t), '[DEPOSITO-GW02] a escolha nao gravou (3 tentativas): nenhuma NF pedida, e a tela diz');
      escolha = () => [404, { ok: false, erro: 'o card nao existe mais' }];
      await recarregar(); t = await emitir();
      ok(ordem.length === 1 && /A NF NÃO foi gerada/.test(t), '  recusa do servidor (404): uma tentativa so, sem NF');
      escolha = () => [200, { ok: true, gravado: true }];
      // 3) o id do deposito sem nome na lista da tela
      await recarregar();
      const semNome = await page.evaluate(async () => { try { await gravarDepositoEscolhido('901', 'X9'); return 'passou'; } catch (x) { return x.message; } });
      ok(/A NF NÃO foi gerada/.test(semNome) && !ordem.length, '[DEPOSITO-GW02] deposito que a tela nao conhece: nao gera no escuro');
      // 4) o deposito pendente
      let n = 0; registro = () => (++n < 2 ? PENDENTE() : [200, { ok: true, repetido: true }]);
      await recarregar(); t = await emitir();
      ok(ordem.filter((x) => x.startsWith('NF:')).length === 1 && n === 2 && !/PENDENTE/.test(t) && !avisos.length, '[DEPOSITO-GW02] pendente na 1a, gravou na 2a: o registro se repete, a NF nao');
      registro = PENDENTE;
      await recarregar(); t = await emitir();
      ok(ordem.filter((x) => x.startsWith('NF:')).length === 1 && /VINCULADA, DEPÓSITO PENDENTE/.test(t) && /NÃO gere outra NF/.test(t) && avisos.some((x) => /DEPÓSITO PENDENTE/.test(x)), '[DEPOSITO-GW02] continua pendente: a tela diz, mesmo com a extensao dizendo que registrou');
      for (const larg of [320, 360, 412]) {
        await page.setViewportSize({ width: larg, height: 760 });
        const fora = await page.evaluate(() => { const r = document.getElementById('avisoDepositoPendente').getBoundingClientRect(); return r.right > document.documentElement.clientWidth + 1 || r.left < 0; });
        ok(!fora, '  celular ' + larg + 'px: o aviso cabe');
        if (CAPTURA) await page.screenshot({ path: require('path').join(CAPTURA, 'pendente-' + e.id + '-' + larg + '.png') });
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      // 5) a esteira
      for (const [nome, reg, conclui] of [['pendente', PENDENTE, false], ['registrado', () => [200, { ok: true }], true]]) {
        registro = reg;
        await recarregar();
        const r = await page.evaluate(async () => { try { return await gerarDevolucaoSilenciosa('901', '9901', '000901', 'D1', ''); } catch (x) { return { erro: x.message }; } });
        ok(r.emitida === true && r.registro_falhou === !conclui && (conclui || /DEPÓSITO PENDENTE/.test(r.erro_registro)) && ordem[0] === 'escolha:' + e.defeitos && ordem[1] === 'NF:D1',
          '[DEPOSITO-GW02] esteira, ' + nome + ': a nota sai uma vez e o card ' + (conclui ? 'pode ser concluido' : 'fica ABERTO, com o motivo') + ' ' + JSON.stringify(r).slice(0, 120));
      }
      ok(!errosJs.length, '  nenhum erro de JS na pagina' + (errosJs.length ? ': ' + errosJs.join(' | ') : ''));
      await ctx.close();
    }
  } catch (err) { ok(false, 'o teste estourou: ' + ((err && err.stack) || err)); }
  finally { if (navegador) await navegador.close().catch(() => {}); await s.matar(); }
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})();
