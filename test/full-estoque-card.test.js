'use strict';
require('./_fonte-painel');   // fatia 0 (docs/MODULARIZACAO.md): le o painel com os modulos js-AMB/painel-*.js embutidos
// b482 — devolucao do FULL no painel da AMB/Girassol: o card DIZ que a NF de devolucao e do
// Mercado Livre (serie 2, nao se gera outra) e oferece LANCAR NO ESTOQUE com o deposito na mao
// do dono (aprovada abre no GERAL, problema no DEFEITOS); a rota recusa lancar 2x e marca o card.
const fs = require('fs'); const path = require('path'); const vm = require('vm');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const PAINEIS = ['amb-devolucoes/public-AMB/painel-AMB.html', 'amb-devolucoes/public-AMB/painel-AMB.html'];   // b484: + GOOD
for (const nomePainel of PAINEIS) {
const html = fs.readFileSync(path.join(__dirname, '..', nomePainel), 'utf8');
console.log('— ' + nomePainel);
function fonteDaFuncao(nome) {
  const i = html.search(new RegExp('(async\\s+)?function ' + nome + '\\s*\\('));
  if (i < 0) return null;
  let j = html.indexOf('{', i), prof = 0, k = j;
  for (; k < html.length; k++) { if (html[k] === '{') prof++; else if (html[k] === '}') { prof--; if (prof === 0) break; } }
  return html.slice(i, k + 1);
}
const ctx = {};
vm.createContext(ctx);
for (const f of ['escapeHtml', 'nomeMarketplaceFull', 'serieFull', 'ehSerie2', 'fullSemNfDoMarketplace', 'fullComNfDoMarketplace', 'avisoFullHtml', 'botaoFullEstoque']) {   // b810: o aviso passou a perguntar quem emite
  const src = fonteDaFuncao(f);
  ok(!!src, '  funcao ' + f + ' existe no painel');
  if (src) vm.runInContext(src, ctx);
}
const base = { id: 77, nf_serie: '2', nf_devolucao_numero: '52011', marketplace: 'ml' };
const a1 = ctx.avisoFullHtml(Object.assign({}, base, { nf_devolucao_id_bling: '999' }));
ok(/NF DE DEVOLUÇÃO JÁ EMITIDA PELO MERCADO LIVRE/.test(a1) && /52011/.test(a1) && /Não gere NF/.test(a1) && /lançar no estoque/.test(a1), '⚠️ Full com a NF do ML vinculada: "SÉRIE 2 — NF DE DEVOLUÇÃO JÁ EMITIDA PELO ML (nº) · não gere NF · só lançar no estoque"');
const a2 = ctx.avisoFullHtml(Object.assign({}, base));
ok(/ainda não está no Bling/.test(a2) && /não gere NF/.test(a2) && /Toolbox importa sozinha/.test(a2), '⚠️ Full sem a NF do ML no Bling: diz que e do ML, que ainda nao chegou e que a Toolbox traz sozinha');
// b810 (V-25): a Shopee deixou de servir de exemplo aqui — medido em 27/11, ela NAO emite a devolucao do Full
// (casos logo abaixo). O que o Codex #404 pediu continua valendo e continua testado, com um canal que emite.
const as = ctx.avisoFullHtml(Object.assign({}, base, { marketplace: 'amazon', nf_devolucao_id_bling: '9' }));
ok(/EMITIDA PELO AMAZON/.test(as) && !/MERCADO LIVRE/.test(as), '⚠️ Codex #404: Full de outro canal diz o canal DELE (o emissor sai do card, nunca "Mercado Livre" fixo)');
// b810 (V-25): no Full da SHOPEE a nota de devolucao e da empresa — o aviso nao manda "nao gerar" nem diz que a Shopee emitiu
const sh = Object.assign({}, base, { nf_serie: '5', marketplace: 'shopee', nf_devolucao_numero: null });
const sh1 = ctx.avisoFullHtml(sh);
ok(/FULL · SÉRIE 5/.test(sh1) && /a Shopee não emite/.test(sh1) && /Gerar NF/.test(sh1) && !/não gere NF|importe o XML|EMITIDA PELO|MERCADO LIVRE/i.test(sh1), '⚠️ V-25: Full da Shopee SEM a NF — "a NF de devolucao e SUA: a Shopee nao emite. Gere..." (dizia "nao gere NF ... importe o XML")');
const sh2 = ctx.avisoFullHtml(Object.assign({}, sh, { nf_devolucao_id_bling: '9', nf_devolucao_numero: '888' }));
ok(/nº 888 já ligada/.test(sh2) && /a Shopee não emite/.test(sh2) && !/EMITIDA PELO SHOPEE|Não gere NF|lançar no estoque/i.test(sh2), '⚠️ V-25: Full da Shopee COM a NF — diz a nota e nao pede "lancar no estoque" (o estoque entrou pela nota)');
ok(ctx.fullSemNfDoMarketplace(sh) === true && ctx.fullComNfDoMarketplace(sh) === false, '⚠️ V-25: Full da Shopee = a nota e da empresa');
ok(ctx.fullSemNfDoMarketplace(Object.assign({}, sh, { nf_serie: '1' })) === false && ctx.fullComNfDoMarketplace(Object.assign({}, sh, { nf_serie: '1' })) === false, '  V-25: Shopee serie 1 (matriz) nao e Full de jeito nenhum');
for (const [canal, extra] of [['ml', {}], ['magalu', {}], ['amazon', {}], ['', {}], ['', { order_id: '2000012345678901' }]]) {
  const c = Object.assign({}, base, { nf_serie: '3', marketplace: canal }, extra);
  ok(ctx.fullComNfDoMarketplace(c) === true && ctx.fullSemNfDoMarketplace(c) === false, '  V-25: canal "' + (canal || (extra.order_id ? 'ML pelo numero do pedido' : 'desconhecido')) + '" segue como estava — a nota e do marketplace');
}
const ax = ctx.avisoFullHtml(Object.assign({}, base, { marketplace: '' }));
ok(/do próprio marketplace/.test(ax) && !/Mercado Livre/i.test(ax), '  marketplace desconhecido: "do proprio marketplace" (sem afirmar emissor)');
const as3 = ctx.avisoFullHtml(Object.assign({}, base, { nf_serie: '3', marketplace: 'magalu', nf_devolucao_id_bling: '9' }));
ok(/FULL · SÉRIE 3/.test(as3) && !/SÉRIE 2/.test(as3), '⚠️ Codex #405: a serie do aviso e a do card (serie 3 nao vira "SERIE 2")');
const a3 = ctx.avisoFullHtml(Object.assign({}, base, { nf_devolucao_id_bling: '999', estoque_lancado_em: '2026-10-02T17:00:00Z', estoque_deposito: 'GERAL' }));
ok(/Estoque já lançado/.test(a3) && /GERAL/.test(a3), '  ja lancado: o aviso diz onde');
const b1 = ctx.botaoFullEstoque(Object.assign({}, base, { nf_devolucao_id_bling: '999' }), false);
ok(/abrirModalFullEstoque\('77', false, '52011', this\)/.test(b1) && /Lançar no estoque/.test(b1), '⚠️ aprovada: botao "📦 Lançar no estoque" abre o modal (padrao GERAL)');
const b2 = ctx.botaoFullEstoque(Object.assign({}, base, { nf_devolucao_id_bling: '999' }), true);
ok(/abrirModalFullEstoque\('77', true,/.test(b2), '⚠️ problema: o mesmo botao, abrindo no DEFEITOS');
const bInj = ctx.botaoFullEstoque(Object.assign({}, base, { id: "7');alert(1);//", nf_devolucao_id_bling: '9' }), false);
ok(!/alert\(1\)/.test(bInj), '  id malicioso no onclick e saneado');
const bAnd = ctx.botaoFullEstoque(Object.assign({}, base, { nf_devolucao_id_bling: '9', estoque_lancado_em: '2026-10-02T17:00:00Z', estoque_deposito: 'LANCANDO abc' }), false);
ok(/onclick/.test(bAnd), '  reserva "em andamento" nao conta como lancado no botao (o servidor e quem barra)');
const b3 = ctx.botaoFullEstoque(Object.assign({}, base, { nf_devolucao_id_bling: '999', estoque_lancado_em: '2026-10-02T17:00:00Z', estoque_deposito: 'DEFEITOS' }), true);
ok(!/onclick/.test(b3) && /Estoque lançado \(DEFEITOS\)/.test(b3), '⚠️ ja lancado: SEM botao (lancar 2x dobraria o estoque)');
// modal: deposito padrao por secao e nunca um FULL
const modal = fonteDaFuncao('abrirModalFullEstoque') || '';
ok(/ehProblema \? \(idDef \|\| ''\) : \(idGer \|\| ''\)/.test(modal) && /— escolha o depósito —/.test(modal), '⚠️ Codex #404: problema SEM deposito DEFEITOS nao cai no GERAL — nada marcado, escolha consciente');
ok(/filter\(function \(d\) \{ return !\/full\/i\.test/.test(modal), '  modal: depositos de FULL do marketplace ficam fora da lista');
ok(/<select id="depFullEstoque"/.test(modal), '  modal: o dono escolhe o deposito (select)');
ok(modal.indexOf('/^geral$/i') > -1 && modal.indexOf('/^geral$/i') < modal.indexOf('return d.padrao;'), '⚠️ Codex #405: GERAL pelo NOME antes do "padrao" da conta');
ok(/d\.persistiu === false \|\| d\.aviso/.test(modal) && /não registrado no card/.test(modal), '⚠️ Codex #405: lancou mas o card nao registrou = o painel AVISA (nao finge sucesso)');
ok(/d\.em_andamento/.test(modal) && /corpo\.forcar = true/.test(modal) && /Você CONFERIU no Bling/.test(modal), '⚠️ Codex #405: lancamento incerto = "lancar mesmo assim" so depois de conferir no Bling (forcar)');
// o card usa os helpers nas duas secoes
const ih = fonteDaFuncao('itemHtmlAprovado') || '', ip = fonteDaFuncao('itemHtmlProblema') || '';
ok(/botaoFullEstoque\(d, false\)/.test(ih) && /avisoFullHtml\(d\)/.test(ih), '  card aprovado: aviso + botao');
ok(/botaoFullEstoque\(d, true\)/.test(ip) && /avisoFullHtml\(d\)/.test(ip), '⚠️ card de PROBLEMA tambem lanca (antes: "nao faca nada")');
}
// rota: trava de lancamento duplo e registro no card
for (const arqRota of ['amb-devolucoes/lib-AMB/rotas-admin-AMB.js']) {
console.log('— rota ' + arqRota);
const rota = fs.readFileSync(path.join(__dirname, '..', arqRota), 'utf8');
const r0 = rota.indexOf("app.post('/api/admin/full-lancar-estoque/:id'");
const r1 = rota.indexOf('app.post(', r0 + 10);
const corpoRota = rota.slice(r0, r1);
ok(/\.select\('\*'\)/.test(corpoRota), '  rota: select(*) — coluna nova inexistente nao derruba a rota');
ok(/reg\.estoque_lancado_em && !forcar/.test(corpoRota) && /status\(409\)/.test(corpoRota), '  rota: ja lancado = 409 (so com forcar:true)');
ok(/\.is\('estoque_lancado_em', null\)/.test(corpoRota) && /select\('id'\)/.test(corpoRota) && corpoRota.indexOf(".is('estoque_lancado_em', null)") < corpoRota.indexOf('/lancar-estoque/'), '⚠️ Codex #404 (P1): RESERVA atomica no banco ANTES de chamar o Bling (so 1 requisicao passa)');
ok(/falta_coluna: true/.test(corpoRota) && /add column if not exists estoque_lancado_em timestamptz/.test(corpoRota), '⚠️ Codex #404 (P1): sem as colunas de rastro NAO lanca — e devolve o SQL pra criar');
ok(/const \{ error: eL \} = await supabase\.from\(TAB\)\.update\(\{ estoque_lancado_em: null, estoque_deposito: null \}\)\.eq\('id', req\.params\.id\)\.eq\('estoque_deposito', marca\)/.test(corpoRota), '  Bling recusou: a reserva e devolvida (so se ainda for a minha)');
ok(/try \{ r = await chamarBling\(url, \{ method: 'POST', data: \{\} \}\); \}\s*catch \(eB\)/.test(corpoRota) && /filaEstourou: !!\(eB && eB\.filaEstourou\)/.test(corpoRota), '⚠️ Codex #405 (P1): a fila do Bling que LANCA antes de enviar nao prende a reserva');
ok(/const \{ error: eL \}/.test(corpoRota) && /reserva_presa: !liberou/.test(corpoRota), '⚠️ Codex #405 (P2): liberar a reserva confere o { error } do supabase');
ok(!/if \(!forcar\) qRes/.test(corpoRota) && /\.eq\('estoque_lancado_em', reg\.estoque_lancado_em\)/.test(corpoRota) && /\.eq\('estoque_deposito', reg\.estoque_deposito\)/.test(corpoRota), '⚠️ Codex #405 (P1, 3a): o forcar:true tambem reserva por compare-and-swap (so 1 retry forcado passa)');
ok(/em_andamento: emAndamento/.test(corpoRota), '  409 diz se e lancamento em andamento (o painel oferece o forcar)');
ok(/update\(\{ estoque_lancado_em: new Date\(\)\.toISOString\(\), estoque_deposito: depNome \}\)/.test(corpoRota), '⚠️ rota: depois do Bling aceitar, marca o card (quando e onde)');
ok(/naoAplicou/.test(corpoRota) && /st !== 408/.test(corpoRota) && /incerto: true/.test(corpoRota) && corpoRota.indexOf('incerto: true') < corpoRota.indexOf('liberou = !eL') /* 22/12 (A297): ancorado na devolucao DA RECUSA DO BLING — ha outra devolucao de reserva antes, a do card irmao */, '⚠️ Codex #404 (P1, 2a): timeout/sem resposta/5xx MANTEM a reserva LANCANDO (so 4xx ou fila estourada devolve)');
}
const good = fs.readFileSync(path.join(__dirname, '..', 'lib', 'rotas-admin-good-extra.js'), 'utf8');   // b547: a rota de depositos da GOOD mudou pra ca (sem mudanca)
ok(/app\.get\('\/api\/depositos'/.test(good) && !/DEPOSITOS_VALIDOS\.has\(/.test(good), '⚠️ GOOD: lista VIVA de depositos (GET /api/depositos) no lugar da lista fixa de ids');
const blingAmb = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'bling-AMB.js'), 'utf8');
ok(/depositos\?limite=100&pagina=' \+ pg/.test(good) && /depositos\?limite=100&pagina=' \+ pg/.test(blingAmb), '⚠️ Codex #405 (P2): depositos PAGINADOS na GOOD e na AMB (mais de 100 nao corta)');
ok(fs.existsSync(path.join(__dirname, '..', 'sql', '2026-10-02-estoque-lancado.sql')), '  SQL das colunas de rastro versionado (aplicado em producao em 02/10)');
console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
