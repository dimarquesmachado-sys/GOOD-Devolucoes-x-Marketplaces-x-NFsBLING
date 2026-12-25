'use strict';
// 25/12/2026 — AS FOTOS DAS DEVOLUCOES SO COM LOGIN (preparo pra fechar o deposito, que era publico). Codigo de PRODUCAO:
//   1. o e-mail do problema leva as fotos DENTRO dele, sem endereco do Supabase; a que falha e dita; o e-mail tem teto;
//   2. a ficha do estoquista e o painel pedem a foto ao nosso servidor, na empresa certa, inclusive a de nome antigo (espaco, acento);
//   3. nenhuma tela poe o endereco publico da foto num src/href, e a camera mostra a miniatura dela mesma.
// A rota (/api/foto: 401 sem login, 404 de outra empresa) esta no http-papeis-empresa-estados.test.js, com o servidor de verdade.
process.env.SUPABASE_URL = 'https://sldnteste.supabase.co';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { montar, caminhoDaFoto } = require('../lib/email-fotos');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const ler = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const BASE = 'https://sldnteste.supabase.co/storage/v1/object/public/fotos-problema/', JPG = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]);
const recorte = (src, ini, fim) => { const i = src.indexOf(ini), j = src.indexOf(fim, i); if (i < 0 || j <= i) throw new Error('marcador sumiu: ' + ini); return src.slice(i, j); };

(async () => {
  const _e = console.error; console.error = () => {};
  const pedidas = [], baixar = async (c) => { pedidas.push(c); if (/quebra/.test(c)) throw new Error('fora'); return /texto/.test(c) ? Buffer.from('<html>') : JPG(/grande/.test(c) ? 9 * 1048576 : 50); };
  let r = await montar([BASE + 'ana/1.jpg', BASE + 'jos%C3%A9%20a/2.jpg'], baixar);
  ok(r.anexos.length === 2 && JSON.stringify(pedidas) === '["ana/1.jpg","josé a/2.jpg"]', '⚠️ 1. as fotos vao anexadas, pelo caminho certo: ' + JSON.stringify(pedidas));
  ok(!/supabase|https?:/.test(r.html) && r.anexos.every((a) => r.html.includes('cid:' + a.cid) && a.contentType === 'image/jpeg' && /\.jpg$/.test(a.filename)), '⚠️ e aparecem no corpo, sem endereco publico');
  r = await montar([BASE + 'quebra.jpg', BASE + 'texto.jpg', 'https://outro.com/x.jpg', BASE + 'ana/1.jpg'], baixar);
  ok(r.anexos.length === 1 && /3 foto\(s\)/.test(r.html) && !/outro\.com/.test(r.html), '⚠️ a que nao abre, a que nao e imagem e a de fora sao ditas; a boa vai');
  r = await montar([BASE + 'grande1.jpg', BASE + 'grande2.jpg', BASE + 'ana/1.jpg'], baixar);
  ok(r.anexos.length === 2 && /1 foto\(s\)/.test(r.html), '  teto do e-mail: a que nao cabe e dita');
  ok(caminhoDaFoto('https://sldnteste.supabase.co/storage/v1/object/public/outro/x.jpg') === null && caminhoDaFoto(BASE.replace('sldnteste', 'outroprojeto') + 'ana/1.jpg') === null && (await montar([], baixar)).html === '', '  outro deposito: nada; sem foto: nada');
  console.error = _e;

  const SRV = ler('server.js'), mail = recorte(SRV, 'async function enviarEmailProblema', '// FASE 3: AREA ADMIN');
  ok(/attachments: anexos,/.test(mail) && !/href="\$\{url\}"|src="\$\{url\}"/.test(mail), '⚠️ o e-mail de producao usa os anexos');

  const FICHA = ler('amb-devolucoes/public-AMB/js-AMB/defeitos-ficha.js'), PAINEL = ler('amb-devolucoes/public-AMB/painel-AMB.html');
  const ctx = { window: { APP_BASE: '/girassol' } }; vm.createContext(ctx);
  vm.runInContext(recorte(FICHA, '  function srcSeguro(url)', '  function esc(s)'), ctx);
  ok(ctx.srcSeguro(BASE + 'ana/1.jpg') === '/girassol/api/foto/ana/1.jpg', '⚠️ 2. a ficha pede a foto ao servidor, na empresa: ' + ctx.srcSeguro(BASE + 'ana/1.jpg'));
  ok(ctx.srcSeguro(BASE + 'jos%C3%A9%20a/2.jpg') === '/girassol/api/foto/jos%C3%A9%20a/2.jpg', '  nome antigo: codificado uma vez so');
  const zoom = []; vm.runInContext(recorte(FICHA, '  window.verFotoDefeito = function', '  // b706 (P1-01, auditoria do Codex) - A FOTO E DADO'), ctx);
  ctx.window.abrirZoomProduto = (u) => zoom.push(u); ctx.window.verFotoDefeito(BASE + 'ana/1.jpg'); delete ctx.window.abrirZoomProduto;
  ctx.window.open = (u) => zoom.push(u); ctx.window.verFotoDefeito(BASE + 'ana/1.jpg'); ctx.window.verFotoDefeito('javascript:alert(1)');
  ok(JSON.stringify(zoom) === '["/girassol/api/foto/ana/1.jpg","/girassol/api/foto/ana/1.jpg"]', '⚠️ o zoom tambem, e javascript: nao abre: ' + JSON.stringify(zoom));
  const p = { window: { APP_BASE: '/amb' } }; vm.createContext(p); vm.runInContext(recorte(PAINEL, '    function srcFoto(url) {', '    // b706 (P1-01, auditoria do Codex 15/11) - AS FOTOS SAO DADO'), p);
  ok(p.srcFoto(BASE + 'jos%C3%A9%20a/2.jpg') === '/amb/api/admin/foto/jos%C3%A9%20a/2.jpg', '  painel: idem');

  const CAM = ler('public/js/camera.js');
  ok(!/<img src="\$\{f\.url\}"/.test(CAM) && /f\.miniatura/.test(CAM), '⚠️ 3. a camera nao usa o endereco publico');
  const desenho = {}, c = { document: { createElement: () => ({ getContext: () => ({ drawImage: (o, x, y, w, h) => { desenho.t = [w, h]; } }), toDataURL: () => 'data:image/jpeg;base64,x' }) }, Math }; vm.createContext(c);
  vm.runInContext(recorte(CAM, 'function miniaturaDe(origem)', '// b716 (P1-07) - identidade das fotos'), c);
  ok(c.miniaturaDe({ width: 1920, height: 1080 }) === 'data:image/jpeg;base64,x' && JSON.stringify(desenho.t) === '[160,90]', '  miniatura pequena, sem deformar: ' + JSON.stringify(desenho.t));
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
