'use strict';
// 29/12/2026 — O card da devolucao do TikTok (bipe UNICO das 3 empresas, public/js/busca.js) ganhou:
//   A) o link "Abrir pedido na TikTok" que cai DENTRO do pedido no Seller Center
//      (seller-br.tiktok.com/order/detail?order_no=<numero do pedido>), montado do proprio numero
//      do pedido que o TikTok manda na coleta (data.tiktok.pedido) e passando pelo linkSeguro do render;
//   B) o box "Recorrer a nota da loja (SPS)" com o link da Central de recursos — SO pro ADMIN
//      (window.__ehAdmin), com a data da devolucao (fuso de Sao Paulo) e SEM contagem de prazo.
// Porque: nao ha API de recurso de SPS no TikTok (conferido na doc oficial — a unica rota "appeal" e de
// mini-drama, outra coisa). O recurso e na mao, no Seller Center, e o TikTok nao deixa linkar o recurso
// DAQUELE pedido — por isso o botao abre a Central de recursos e a seta abre o pedido pra ver o caso.
// O render e uma IIFE do browser; o padrao do repo pra afirmar comportamento do busca.js e inspecionar a
// fonte com DOIS marcadores estaveis e exclusivos (ver busca-pedido-shopee.test.js).
const fs = require('fs'), path = require('path');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const tela = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'busca.js'), 'utf8');

// o bloco do card do TikTok, entre dois marcadores estaveis
const iTk = tela.indexOf('if (data.tiktok) {');
const iFimTk = tela.indexOf('// b75 - BOTAO PRA ABRIR O PEDIDO NO MARKETPLACE', iTk);
ok(iTk >= 0 && iFimTk > iTk, 'marcadores do bloco do card TikTok existem e estao na ordem');
const blocoTk = tela.slice(iTk, iFimTk < 0 ? undefined : iFimTk);

// A) o link "Abrir pedido" do TikTok cai DENTRO do pedido e passa pelo linkSeguro do render
const iBranch = tela.indexOf('if (!alvo && data.tiktok && data.tiktok.pedido) {');
const iRender = tela.indexOf('if (alvo && linkSeguro(alvo.url)) {', iBranch >= 0 ? iBranch : 0);
ok(iBranch >= 0, 'A) existe o ramo que monta o link do pedido TikTok a partir de data.tiktok.pedido');
ok(tela.includes("order/detail?order_no=' + encodeURIComponent(String(data.tiktok.pedido))"),
  '   o link cai no pedido (order_no vem do numero do pedido do TikTok, codificado)');
ok(iBranch >= 0 && iRender > iBranch,
  '   o ramo vem ANTES do render que usa linkSeguro (o link TikTok passa pela mesma protecao dos outros)');

// B) o box "Recorrer SPS" so pro admin, dentro do card do TikTok
const URL_RECURSO = 'https://seller-br.tiktok.com/health-center/experience-score/appeal-center';
ok(tela.split(URL_RECURSO).length - 1 === 1, 'B) o link da Central de recursos aparece exatamente uma vez');
ok(blocoTk.indexOf(URL_RECURSO) >= 0, '   e dentro do card do TikTok (so aparece em devolucao do TikTok)');
const iGate = blocoTk.indexOf('if (window.__ehAdmin) {');
const iRec = blocoTk.indexOf(URL_RECURSO);
ok(iGate >= 0 && iRec > iGate, '   e SO sob o gate de admin (window.__ehAdmin vem ANTES do link do recurso)');
ok(/toLocaleDateString\('pt-BR'[\s\S]*?timeZone: 'America\/Sao_Paulo'/.test(blocoTk),
  '   a data da devolucao sai no fuso de Sao Paulo (regra de 29/12)');
ok(!/setInterval|setTimeout/.test(blocoTk),
  '   NAO ha relogio/contagem de prazo no card (a janela varia e so o TikTok sabe se esta aberta)');

console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
