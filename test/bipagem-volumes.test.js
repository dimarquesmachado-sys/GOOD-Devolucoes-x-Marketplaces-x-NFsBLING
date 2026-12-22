'use strict';
// 21/12/2026 — O PRODUTO EM MAIS DE UM VOLUME NA TRIAGEM (docs/PRODUTO-VOLUMES.md). O GH1T vem em 2 caixas com o mesmo EAN: o
// volume 1 e o EAN (ou o SKU), do 2o em diante `SKU-parteN`. A unidade so conta com TODAS as caixas bipadas.
//
// Com o public/js/bipagem.js de PRODUCAO (o mesmo das 3 empresas) num documento de mentira, e a lib/produto-volumes-ponte de
// producao (a rota e a pergunta ao Mover-Pedidos, com a ponte de mentira):
//   - a 1a caixa nao conta a unidade ("caixa 1 de 2"); a 2a (`SKU-parte2`) conta; a mesma caixa duas vezes nao vale;
//   - a ordem nao importa (parte2 antes do EAN); a unidade seguinte comeca do zero;
//   - o bipe enquanto a pergunta esta no ar espera por ela (a 1a caixa nunca conta a unidade inteira);
//   - "nao sei" (a ponte fora): segue como sempre e AVISA; produto de 1 volume: como sempre; `-parte3` de produto de 2: erro;
//   - a rota: 400 sem skus, 502 nao_sei com a ponte fora, os volumes validos; a pergunta: so numeros de 1 a 9.
// Roda com: node test/bipagem-volumes.test.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');
const folga = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

function montar() {
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, style: {}, value: '', textContent: '', innerHTML: '', disabled: false, focus() {}, querySelectorAll() { return []; },
    remove() { delete els[id]; }, parentNode: { insertBefore(n) { if (n.id) els[n.id] = n; } } });
  const sons = [], pedidos = [];
  const cx = {
    document: { getElementById: (id) => (id === 'bipagemVolumes' || id === 'bipagemQual' ? els[id] || null : el(id)), createElement: () => ({ style: {}, textContent: '', remove() {} }) },
    window: { APP_BASE: '/amb' }, console: { log() {}, warn() {} }, setTimeout: () => 0,
    beepOk: () => sons.push(true), beepErro: () => sons.push(false), confirmarAprovar() {}, alert() {},
    escapeHtml: (t) => String(t == null ? '' : t),
    responde: () => null,
    fetch: async (u) => { pedidos.push(u); const r = await cx.responde(u); if (r instanceof Error) throw r; return { json: async () => r }; },
  };
  vm.createContext(cx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'bipagem.js'), 'utf8'), cx);
  const abrir = (...itens) => {
    vm.runInContext('bipagemEstado = ' + JSON.stringify({ itensEsperados: itens.map((it) => Object.assign({ titulo: 'x', quantidade: 1, bipados: 0 }, it)),
      totalEsperado: itens.reduce((s, it) => s + (it.quantidade || 1), 0), totalBipado: 0, tentativasErro: 0 }), cx);
    cx.ativarBipagem();
    return () => vm.runInContext('bipagemEstado', cx);
  };
  const bipa = async (c) => { const p = cx.processarBipagem(c); await folga(); return p; };
  return { cx, el, els, sons, pedidos, abrir, bipa };
}

(async () => {
  /* o caso do dono: o GH1T em 2 caixas */
  { const t = montar();
    t.cx.responde = (u) => (/\/api\/produto\/volumes/.test(u) ? { ok: true, volumes: { GH1T: 2 } } : null);
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011', quantidade: 2 }, { sku: 'CABO', ean: '7890000000028' });
    await folga();
    ok(t.pedidos[0] === '/amb/api/produto/volumes?skus=' + encodeURIComponent('GH1T,CABO'), '  pergunta os volumes de cada SKU da nota, no endereco da empresa: ' + t.pedidos[0]);
    ok(est().itensEsperados[0].volumes === 2 && !est().itensEsperados[1].volumes, '  o GH1T vem em 2; o CABO, em 1 (sem marca)');
    ok(t.el('bipItem0').textContent === '0/2 · 📦 caixa 0/2', '  a linha do item mostra as caixas: ' + t.el('bipItem0').textContent);
    await t.bipa('7890000000011');
    ok(est().itensEsperados[0].bipados === 0 && est().totalBipado === 0 && /caixa 1 de 2 — falta GH1T-parte2/.test(t.els.bipagemVolumes.textContent), '  a 1a caixa (EAN) não conta a unidade: ' + t.els.bipagemVolumes.textContent);
    ok(/Se a outra caixa não veio: Cancelar e guardar esta caixa separada/.test(t.els.bipagemVolumes.textContent) && t.el('btnConfirmarAprovar').disabled !== false, '  Codex #687: só uma caixa — a unidade não fecha, e a tela diz o que fazer (Cancelar e guardar a caixa)');
    await t.bipa('7890000000011');
    ok(est().itensEsperados[0].bipados === 0 && t.sons[t.sons.length - 1] === false && /já foi bipada/.test(t.els.bipagemVolumes.textContent), '  a mesma caixa duas vezes não vale');
    await t.bipa('gh1t-parte2');
    ok(est().itensEsperados[0].bipados === 1 && est().totalBipado === 1 && t.el('bipItem0').textContent === '1/2 · 📦 caixa 0/2', '  a caixa 2 (GH1T-parte2) completa: 1 unidade contada');
    await t.bipa('GH1T-PARTE2');
    ok(est().itensEsperados[0].bipados === 1 && /caixa 1 de 2 — falta o EAN/.test(t.els.bipagemVolumes.textContent), '  a unidade seguinte começa do zero (e a ordem não importa: parte2 antes do EAN)');
    await t.bipa('7890000000011');
    ok(est().itensEsperados[0].bipados === 2 && est().totalBipado === 2, '  e com o EAN, a 2a unidade');
    await t.bipa('7890000000028');
    ok(est().totalBipado === 3 && t.el('btnConfirmarAprovar').disabled === false, '  o produto de 1 volume: um bipe, como sempre — e a triagem fecha');
    const t2 = montar(); t2.cx.responde = () => ({ ok: true, volumes: { GH1T: 2 } });
    const e2 = t2.abrir({ sku: 'GH1T', ean: '7890000000011' }); await folga();
    await t2.bipa('GH1T-parte3');
    ok(e2().itensEsperados[0].bipados === 0 && e2().tentativasErro === 1, '  GH1T-parte3 de um produto de 2 caixas: bipe errado');
    await t2.bipa('GH1T');
    ok(e2().itensEsperados[0].bipados === 0 && /caixa 1 de 2/.test(t2.els.bipagemVolumes.textContent), '  o SKU (etiqueta de produto) vale como a caixa 1'); }

  /* (Codex #687) a resposta ok, mas SEM o numero de um SKU: aquele e "nao sei" (avisa); o que veio vale */
  { const t = montar(); t.cx.responde = () => ({ ok: true, volumes: { GH1T: 2 } });
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011' }, { sku: 'CABO', ean: '7890000000028' }); await folga();
    ok(est().itensEsperados[0].volumes === 2 && est().volumesNaoSei === true && /Não consegui saber se CABO/.test(t.els.bipagemVolumes.textContent) && /GH1T vem em 2/.test(t.els.bipagemVolumes.textContent),
      '  Codex #687: o SKU sem número na resposta avisa (e o GH1T segue com 2): ' + t.els.bipagemVolumes.textContent);
    const t2 = montar(); t2.cx.responde = () => ({ ok: true, volumes: { GH1T: 1 } });
    const e2 = t2.abrir({ sku: 'GH1T', ean: '7890000000011' }); await folga();
    ok(!e2().volumesNaoSei && !t2.els.bipagemVolumes, '  1 volume confirmado: sem aviso'); }

  /* (Codex #687) a CAMERA do modal (o scanner.js de producao): a etiqueta da caixa 2 passa inteira, e a caixa aceita e acerto */
  { const t = montar(); t.cx.responde = () => ({ ok: true, volumes: { GH1T: 2 } });
    t.cx.scannerPaused = true;
    vm.runInContext(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'scanner.js'), 'utf8'), t.cx);
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011', quantidade: 2 }); await folga();
    await t.cx.processarLeituraBipagem('7890000000011');
    ok(est().itensEsperados[0].partes.length === 1 && t.el('scannerStatus').textContent === '✅ 📦 Caixa 1 de 2 — bipe a outra caixa', '  Codex #687: a 1a caixa pela câmera é acerto parcial (' + t.el('scannerStatus').textContent + ')');
    await t.cx.processarLeituraBipagem('7890000000011');
    ok(/^⚠️ Caixa 1 de 2 já bipada/.test(t.el('scannerStatus').textContent), '  a mesma caixa de novo: o aviso dela (' + t.el('scannerStatus').textContent + ')');
    await t.cx.processarLeituraBipagem('7899999999999');
    ok(t.el('scannerStatus').textContent === '⚠️ EAN nao confere com o esperado', '  depois de uma caixa, um EAN errado mostra o erro dele — não o aviso velho da caixa (' + t.el('scannerStatus').textContent + ')');
    await t.cx.processarLeituraBipagem('GH1T-parte2');
    ok(est().itensEsperados[0].bipados === 1 && t.el('scannerStatus').textContent === '✅ 1/2 - bipe o proximo', '  Codex #687: a etiqueta GH1T-parte2 pela câmera passa inteira e completa a unidade (' + t.el('scannerStatus').textContent + ')');
    const cods = [{ format: 'ean_13', rawValue: '7890000000011' }, { format: 'code_128', rawValue: 'GH1T-parte2' }];
    ok(t.cx.etiquetaDeVolume(cods).rawValue === 'GH1T-parte2' && !t.cx.etiquetaDeVolume([cods[0]]) && !t.cx.etiquetaDeVolume([{ format: 'qr_code', rawValue: 'X-parte2' }]),
      '  Codex #687: EAN e etiqueta GH1T-parte2 juntos no quadro — a etiqueta de volume vai na frente do EAN');
    ok(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'scanner.js'), 'utf8').includes('(etiquetaDeVolume(codes) || ean || naoQr)'), '  o scannerLoop usa essa preferência no modo bipagem');
    await t.cx.processarLeituraBipagem('ABC');
    ok(/EAN invalido/.test(t.el('scannerStatus').textContent), '  o que não é EAN nem etiqueta de caixa continua recusado'); }

  /* (Codex #687) a ESCOLHA do codigo na camera (scannerLoop de producao, com um detector de mentira): a caixa 2 mostra o EAN E a
     etiqueta GH1T-parte2 — a etiqueta vai pra bipagem; so o EAN no quadro: o EAN (como sempre) */
  { const t = montar();
    vm.runInContext(fs.readFileSync(path.join(RAIZ, 'public', 'js', 'scanner.js'), 'utf8'), t.cx);
    const lidos = [];
    t.cx.processarLeituraBipagem = (c) => { lidos.push(c); };
    t.cx.requestAnimationFrame = () => 0;
    t.el('scannerVideo').videoWidth = 640;
    const quadro = async (codes) => {
      vm.runInContext('scannerScanning = true; scannerPaused = false; scannerModo = "bipagem"; scannerLastCode = ""; scannerLastCodeAt = 0;', t.cx);
      t.cx.__codes = codes;
      vm.runInContext('scannerDetector = { detect: async () => __codes };', t.cx);
      t.cx.scannerLoop(); await folga();
    };
    await quadro([{ format: 'ean_13', rawValue: '7890000000011' }, { format: 'code_128', rawValue: 'GH1T-parte2' }]);
    ok(lidos[0] === 'GH1T-parte2', '  Codex #687: EAN + GH1T-parte2 no mesmo quadro — vai a etiqueta da caixa (' + lidos[0] + ')');
    await quadro([{ format: 'code_128', rawValue: 'ABC123' }, { format: 'ean_13', rawValue: '7890000000011' }]);
    ok(lidos[1] === '7890000000011', '  sem etiqueta de caixa no quadro: o EAN, como sempre (' + lidos[1] + ')'); }

  /* o bipe enquanto a pergunta esta no ar espera por ela */
  { const t = montar(); let solta;
    t.cx.responde = () => new Promise((r) => { solta = () => r({ ok: true, volumes: { GH1T: 2 } }); });
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011' });
    const p = t.cx.processarBipagem('7890000000011'); await folga();
    ok(est().itensEsperados[0].bipados === 0 && p && typeof p.then === 'function', '  o bipe antes da resposta ESPERA (não conta a unidade com uma caixa)');
    solta(); await p; await folga();
    ok(est().itensEsperados[0].bipados === 0 && est().itensEsperados[0].partes.length === 1, '  com a resposta, conta como a caixa 1 de 2'); }

  /* "nao sei": segue como sempre e AVISA */
  for (const [nome, resp] of [['ponte fora (502)', { ok: false, nao_sei: true }], ['sem rede', new Error('offline')], ['JSON sem volumes', { ok: true }]]) {
    const t = montar(); t.cx.responde = () => resp;
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011' }); await folga();
    await t.bipa('7890000000011');
    ok(est().itensEsperados[0].bipados === 1 && est().volumesNaoSei === true && /Não consegui saber/.test((t.els.bipagemVolumes || {}).textContent || ''), '  ' + nome + ': a bipagem segue (uma leitura por unidade) e avisa que não sabe');
  }

  /* outra triagem no meio: a resposta da anterior nao entra */
  { const t = montar(); let solta;
    t.cx.responde = () => new Promise((r) => { solta = () => r({ ok: true, volumes: { GH1T: 2 } }); });
    t.abrir({ sku: 'GH1T', ean: '7890000000011' });
    t.cx.responde = () => ({ ok: true, volumes: {} });
    const est = t.abrir({ sku: 'GH1T', ean: '7890000000011' }); await folga();
    solta(); await folga();
    ok(!est().itensEsperados[0].volumes && !/vem em 2/.test((t.els.bipagemVolumes || {}).textContent || ''), '  a resposta atrasada de outra triagem não marca esta nem põe o aviso dela na tela'); }

  /* ═══ a peça do servidor (lib/produto-volumes-ponte) ═══ */
  const respostas = [];
  const origLoad = Module._load;
  Module._load = function (req, parent) {
    if (/tiktok-ponte$/.test(req)) return { chamarMoverPedidos: async (cam, params) => { const r = respostas.shift(); r.visto = { cam, params }; return r; } };
    return origLoad.apply(this, arguments);
  };
  const P = require('../lib/produto-volumes-ponte');
  Module._load = origLoad;
  respostas.push({ ok: true, http: 200, corpo: { ok: true, volumes: { GH1T: 2, CABO: 1, X: 0, Y: '2', Z: 10 } } });
  let r = await P.volumesNoMoverPedidos('good', ['GH1T', 'CABO', 'X', 'Y', 'Z', 'gh1t', '-']);
  ok(r.ok === true && JSON.stringify(r.volumes) === JSON.stringify({ GH1T: 2, CABO: 1 }), '  só número de 1 a 9 entra (0, "2", 10 ficam fora — "não sei", nunca 1): ' + JSON.stringify(r.volumes));
  respostas.push({ ok: false, http: 409, corpo: { ok: false, erro: 'registro ilegivel', nao_sei: true } });
  r = await P.volumesNoMoverPedidos('good', 'GH1T');
  ok(r.ok === false && r.ponte_fora === true && /409/.test(r.motivo), '  o "não sei" do Mover-Pedidos (409) é ponte_fora');
  respostas.push({ ok: false, http: 0, erro: 'ponte nao configurada: falta MOVER_PEDIDOS_URL' });
  r = await P.volumesNoMoverPedidos('good', 'GH1T');
  ok(r.ok === false && r.ponte_fora === true && /nao configurada/.test(r.motivo), '  a ponte sem configuração: ponte_fora');
  respostas.push({ ok: true, http: 200, corpo: { ok: true } });
  r = await P.volumesNoMoverPedidos('good', 'GH1T');
  ok(r.ok === false && r.ponte_fora === true, '  200 sem os volumes: ponte_fora');
  r = await P.volumesNoMoverPedidos('empresa-que-nao-existe', 'GH1T');
  ok(r.ok === false && !r.ponte_fora && /fora do registro/.test(r.motivo), '  empresa fora do registro: recusa');
  ok((await P.volumesNoMoverPedidos('good', '')).ok === false && (await P.volumesNoMoverPedidos('good', Array.from({ length: 51 }, (_, i) => 'S' + i))).ok === false, '  sem SKU / mais de 50: recusa');

  /* a rota (com a pergunta de mentira) */
  const rotas = {}; const LOGIN = function requerLogin() {};
  P.registrarRotaVolumes({ get: (cam, mw, fn) => { rotas[cam] = { mw, fn }; } }, { requerLogin: LOGIN, chaveEmpresa: 'amb', volumesNoMoverPedidos: async (emp, lista) => (lista[0] === 'FORA' ? { ok: false, motivo: 'fora' } : { ok: true, volumes: { [lista[0]]: 2, emp } }) });
  const rota = rotas['/api/produto/volumes'];
  ok(rota && rota.mw === LOGIN, '  GET /api/produto/volumes, só com login');
  const chama = async (q) => { const res = { st: 200, status(s) { this.st = s; return this; }, json(o) { this.o = o; return this; } }; await rota.fn({ query: q }, res); return res; };
  let res = await chama({});
  ok(res.st === 400, '  sem skus: 400');
  res = await chama({ skus: 'FORA' });
  ok(res.st === 502 && res.o.nao_sei === true && res.o.ok === false, '  a ponte fora: 502 nao_sei');
  res = await chama({ skus: 'GH1T' });
  ok(res.st === 200 && res.o.volumes.GH1T === 2 && res.o.volumes.emp === 'amb', '  os volumes, perguntados com a empresa desta montagem');
  let lancou = null; try { P.registrarRotaVolumes({ get() {} }, { chaveEmpresa: 'amb' }); } catch (e) { lancou = e; }
  ok(lancou && /requerLogin/.test(lancou.message), '  sem o login a rota não sobe (seria aberta)');
  const r2 = {}; P.registrarRotaVolumes({ get: (cam, mw, fn) => { r2.fn = fn; } }, { requerLogin: LOGIN });
  const res2 = { st: 200, status(s) { this.st = s; return this; }, json(o) { this.o = o; return this; } }; await r2.fn({ query: { skus: 'GH1T' } }, res2);
  ok(res2.st === 502 && res2.o.nao_sei === true, '  sem a empresa a montagem não cai: a rota responde "não sei" (502)');

  /* montada nas duas entradas (a GOOD e as instâncias) */
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  const compat = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'lib-AMB', 'compat-AMB.js'), 'utf8');
  ok(srv.includes("registrarRotaVolumes(app, { requerLogin, chaveEmpresa: 'good' });"), '  a GOOD monta a rota');
  ok(compat.includes("registrarRotaVolumes(router, { requerLogin: auth.requerLogin, chaveEmpresa: cfgEmpresa.CHAVE_REGISTRO });"), '  as instâncias (AMB, Girassol) montam a mesma rota, com a empresa delas');

  if (falhas) { console.error('✗ ' + falhas + ' falha(s)'); process.exit(1); }
  console.log('✓ produto em mais de um volume na triagem');
})().catch((e) => { console.error(e); process.exit(1); });
