'use strict';
require('./_fonte-painel');   // fatia 0 (docs/MODULARIZACAO.md): le o painel com os modulos js-AMB/painel-*.js embutidos
// b490 — pedido do dono (02/10, card divergente da Girassol): o card de DIVERGENTE (envio errado)
// tambem gera a NF de devolucao — nos 3 paineis (multiempresa). 31/12/2026, o dono: "pra produto divergente, define depósito
// devolução GERAL. e pq não tem a opção de gerar NF, só rascunho? Tem q ter" — o que o modal faz esta em
// test/divergente-gera-e-emite-navegador.test.js (na tela); aqui ficam os cuidados do card.
const fs = require('fs'); const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
function fonte(html, nome) {
  const i = html.search(new RegExp('function ' + nome + '\\s*\\(')); if (i < 0) return '';
  let j = html.indexOf('{', i), prof = 0, k = j;
  for (; k < html.length; k++) { if (html[k] === '{') prof++; else if (html[k] === '}') { prof--; if (prof === 0) break; } }
  return html.slice(i, k + 1);
}
for (const arq of ['amb-devolucoes/public-AMB/painel-AMB.html']) {   // o painel e um so pras 3
  const html = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
  const div = fonte(html, 'itemHtmlDivergente');
  ok(/abrirModalGerarDevolucao\(/.test(div) && /Gerar NF/.test(div), '⚠️ ' + arq + ': o card DIVERGENTE tem o botao "Gerar NF"');
  ok(/fullVincular\(/.test(div) && /botaoFullEstoque\(d, false\)/.test(div), '  ' + arq + ': divergente do FULL segue o fluxo do Full (achar a NF do marketplace + estoque no GERAL)');
  // b492 (Codex #407): aviso do marketplace do FULL, e apostrofo no titulo nao mata o botao
  ok(/avisoFullHtml\(d\)/.test(div), '⚠️ ' + arq + ': divergente FULL mostra o aviso do marketplace (avisoFullHtml)');
  ok(/abrirModalGerarDevolucao\([^\n]*jsArg\(d\.produto_titulo/.test(div), '⚠️ ' + arq + ': titulo vai com jsArg (D\'Avila) no onclick');
  const modal = fonte(html, 'abrirModalGerarDevolucao');
  ok(/jsArg\(produtoDaNotaDoDivergente\(d\)\.sku \|\| d\.produto_sku/.test(div), '⚠️ ' + arq + ': a busca de "ja tem nota" procura pelo produto que sai NA NOTA (o da venda), com jsArg');
  ok(/function jsArg\(/.test(html), '  ' + arq + ': jsArg existe na tela');
  ok(/id="btnGerarRascunho"\$\{ehProblema \? ' disabled'/.test(modal) && /id="btnGerarEmitir"\$\{ehProblema \? ' disabled'/.test(modal), '⚠️ ' + arq + ': no Problema os botoes nascem travados ate o DEFEITOS carregar');
  ok(/'divergente', '\$\{jsArg\(serieDoRegistro\(d\)\)\}', \$\{!!d\.so_rascunho\}\)" title=/.test(div), '  ' + arq + ': o modal recebe "divergente" como status');
}
console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
