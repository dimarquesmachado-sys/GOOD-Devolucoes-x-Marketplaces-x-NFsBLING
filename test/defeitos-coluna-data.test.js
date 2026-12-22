// Roda com: node test/defeitos-coluna-data.test.js
//
// Guarda o bug de 27/08: a busca do Estoque de Defeitos da GOOD morria com
// "column devolucoes.criado_em does not exist" e a tela dizia so
// "nada encontrado" — parecia produto inexistente, era coluna errada.
//
// A tabela `devolucoes` (GOOD) usa created_at; a `devolucoes_amb` usa
// criado_em. O modulo veio portado da AMB e trouxe o nome de la.

const fs = require('fs');
const path = require('path');

const GOOD = fs.readFileSync(path.join(__dirname, '..', 'lib', 'defeitos-ciclo.js'), 'utf8');
const MODELO_GOOD = require('../lib/empresas').obterEmpresa('good').defeitos;
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

// ── 1. a consulta na tabela devolucoes usa created_at ────────────────
// ATENCAO: usar lastIndexOf pro fim — a expressao ".limit(300)" tambem
// aparece num COMENTARIO antes do codigo, e o indexOf pegava o comentario,
// deixando o trecho vazio e os dois casos abaixo falhando a toa.
const iniL = GOOD.indexOf("let sel = dbc.from(T_DEV)");
const trechoLista = GOOD.slice(iniL, GOOD.indexOf(".limit(limiteDaConsulta", iniL) + 22);
ok(trechoLista.includes('COLUNA_DATA') && MODELO_GOOD.colunaData === 'created_at', 'o select da lista pede a coluna created_at da ficha');
ok(!/\.select\([^)]*\bcriado_em\b/.test(trechoLista),
   'o select da lista NAO pede criado_em (era o que quebrava)');
ok(trechoLista.includes('.order(COLUNA_DATA'), 'o order da lista usa a mesma coluna da ficha');

// ── 2. as OUTRAS tabelas seguem com criado_em (nao foram tocadas) ────
// defeito_comentarios, pecas_retiradas e defeito_pedidos sao tabelas
// PROPRIAS do modulo e nasceram com criado_em nas duas empresas.
[['T_COM', 'defeito_comentarios'], ['T_PEC', 'pecas_retiradas'], ['T_PED', 'defeito_pedidos']].forEach(([c, nome]) => {
  const re = new RegExp("from\\(" + c + "\\)[^\\n]*order\\('criado_em'");
  ok(re.test(GOOD), '  ' + nome + ' continua ordenando por criado_em');
});

// ── 3. o CONTRATO com o painel nao mudou ─────────────────────────────
// O front le `.criado_em` (10 usos em public/js). A resposta tem que
// continuar chamando assim, so mudando de onde o valor vem.
ok(/criado_em:\s*x\[COLUNA_DATA\]/.test(GOOD), 'a lista devolve criado_em a partir da coluna da empresa');
ok(/criado_em:\s*item\[COLUNA_DATA\]/.test(GOOD),
   'a ficha devolve criado_em a partir da mesma coluna da empresa');
const js = fs.readdirSync(path.join(__dirname, '..', 'public', 'js'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8')).join('\n');
ok(js.includes('.criado_em'), 'o painel realmente le .criado_em (por isso o nome de saida ficou)');

// ── 4. servidor unico conserva a coluna real da AMB e Girassol ──────
// O arquivo da AMB deixou de existir: a diferenca vive na ficha que
// chega ao mesmo SELECT/ORDER da GOOD, não em outra implementação.
for (const chave of ['ambtotal', 'girassol']) {
  const modelo = require('../lib/empresas').obterEmpresa(chave).defeitos;
  ok(modelo.colunaData === 'criado_em', chave + ' segue com criado_em na ficha (a tabela dela e assim)');
}



// ── 5. seg4: "problema" na GOOD e TIPO, nao STATUS ───────────────────
// Depois de consertar a coluna de data, a busca rodava mas voltava
// SEMPRE vazia — inclusive com 9 problemas reportados na tela. Motivo:
// o filtro (tambem portado da AMB) procurava status='problema', mas a
// GOOD grava tipo:'problema' com status:'pendente' (server.js:2403-04).
const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const AMB_COMPAT = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'compat-AMB.js'), 'utf8');

ok(/tipo:\s*'problema'/.test(SERVER), 'a GOOD grava tipo:"problema" (server.js)');
ok(/status:\s*'problema'/.test(AMB_COMPAT), 'a AMB grava status:"problema" (compat-AMB.js) — esquemas diferentes');

// as condicoes agora vivem nas constantes lidas por condicoesDoEstado
ok(/const ATIVOS = modelo\.ativos/.test(GOOD), 'o filtro ativo vem do modelo da empresa');
const condsFonte = MODELO_GOOD.ativos + GOOD.slice(GOOD.indexOf('const TERMINAIS ='), GOOD.indexOf('const MAX_IDS_NA_URL'));
ok(condsFonte.includes('and(tipo.eq.problema,status.eq.concluido)'),
   'problema entra SO com status=concluido (a regra fiscal da v3.98)');
ok(!/(^|[,'])tipo\.eq\.problema(?!,status)/.test(condsFonte),
   '  nunca tipo.eq.problema solto — liberaria devolucao ainda pendente');
ok(!condsFonte.includes('status.eq.problema'),
   '  e NAO aceita status.eq.problema (molde da AMB driblaria a trava fiscal)');
ok(condsFonte.includes('tipo.eq.recuperado') && condsFonte.includes('tipo.eq.descartado'),
   'recuperado e descartado entram (ao autorizar, o modulo troca o tipo da linha)');
ok(condsFonte.includes('tipo.eq.defeito_estoque'), '  e segue pegando defeito_estoque');
ok(condsFonte.includes('tipo.eq.defeito_excluido'), '  e defeito_excluido (a aba Excluidos precisa)');

// a regra fiscal existe mesmo no server, nao foi invencao minha
ok(/x\.tipo === 'problema'[\s\S]{0,40}&&\s*x\.status !== 'concluido'/.test(SERVER),
   'o server conta problema+nao-concluido como aguardandoNF (a regra que o filtro respeita)');
ok(/x\.tipo === 'defeito_estoque' \|\| x\.status === 'concluido'/.test(SERVER),
   '  e libera so defeito_estoque ou concluido');
// revisao Codex #264 (P1) - sem esta excecao, uma peca excluida ou
// recuperada/descartada pelo fallback de status (b305, ja 'cancelled' ou
// 'delivered', nunca mais 'concluido') inflava o contador de "aguardando
// NF", que e pra contar so quem realmente esta esperando a NF.
ok(/x\.status !== 'concluido'[\s\S]{0,40}x\.status !== 'cancelled'[\s\S]{0,40}x\.status !== 'delivered'/.test(SERVER),
   '  e nao conta as sentinelas de status (cancelled/delivered) do fallback como aguardando NF');

// ── 6. restaurar excluido: revisao Codex #252 - 'defeito_estoque' NUNCA
// passou no check da tabela (o PR #252 provou isso e trocou a GRAVACAO do
// defeito manual pra 'problema'). 'problema' e hoje o UNICO tipo valido de
// volta tambem - o fallback sem tipo_anterior nao pode mais devolver
// 'defeito_estoque', senao a restauracao leva 500 e o item fica excluido
// pra sempre. ──────────────────────────────────────────────────────────
const restaura = GOOD.slice(GOOD.indexOf('const tipoVolta'), GOOD.indexOf('const camposR'));
ok(restaura.includes('modelo.tipoRestauradoPadrao') && MODELO_GOOD.tipoRestauradoPadrao === 'problema', '  sem tipo_anterior, usa o fallback problema da GOOD');
ok(!restaura.includes("'defeito_estoque'"),
   '  e NAO tem mais o fallback pra defeito_estoque (a tabela recusa)');

// o resto do server ja filtrava assim — o modulo e que estava fora do padrao
ok(/\.in\('tipo',\s*\['problema',\s*'defeito_estoque'\]\)/.test(SERVER),
   'o resto do server ja usava .in("tipo", ["problema","defeito_estoque"])');

// a classificacao em abas e por TIPO, entao os novos caem na aba certa
const clas = GOOD.slice(GOOD.indexOf('const naAba'), GOOD.indexOf('const estado ='));
// b312 (revisao Codex #269, rodada 2) - a checagem de exclusao (tipo,
// status ou so a marca no estado_atual) virou a fonte unica
// marcadoExcluido() (lib/defeito-excluido.js), usada aqui e em outros
// pontos do ciclo (ficha, /excluir, relatorios) - ver test/ciclo-defeito-
// tipos.test.js.
ok(clas.includes('marcadoExcluido(x)'), 'a aba Excluidos separa usando a fonte unica marcadoExcluido()');
// 22/12/2026 (A290) - a classificacao passou a ser POR UNIDADE (lib/defeitos-unidades.js › reparticao): o tipo terminal da
// linha, as saidas autorizadas dos pedidos e o resto, que segue com defeito. O comportamento esta em
// test/saida-parcial-por-unidade.test.js e test/defeitos-servidor-unico.test.js.
ok(clas.includes('repDe(x)[aba] > 0') && clas.includes('repDe(x).principal'), 'Recuperados/Descartados/Com Defeito pela reparticao das unidades da ficha');
{
  const { reparticao } = require('../lib/defeitos-unidades');
  ok(reparticao({ tipo: 'recuperado', defeito_qtd: 2 }).recuperado === 2 && reparticao({ tipo: 'descartado' }).principal === 'descartado', '  o tipo terminal da linha manda a ficha pra aba dele');
  ok(reparticao({ tipo: 'problema', defeito_qtd: 2 }).defeito === 2 && reparticao({ tipo: 'problema' }).principal === 'defeito', '  e o resto cai em "defeito" (a aba Com Defeito)');
}



// ── 7. seg4.2: a ABA entra na consulta, ANTES do limite de 300 ───────
// Antes, o .limit(300) cortava o conjunto COMBINADO (ativos + terminais +
// excluidos) e so entao a aba era aplicada em JS: com historico grande,
// defeito ativo antigo sumia da aba "Com Defeito".
const iniC = GOOD.indexOf('const ATIVOS =');
const fimC = GOOD.indexOf('async function buscar(');
const trechoCond = GOOD.slice(iniC, fimC);
const condicoesDoEstado = new Function('modelo', trechoCond + '; return condicoesDoEstado;')(MODELO_GOOD);
const idsForaDoEstado = new Function('modelo', trechoCond + '; return idsForaDoEstado;')(MODELO_GOOD);
{
  // (A290) o mapa guarda a reparticao das unidades de cada ficha, nao mais uma palavra
  const R = { defeito: 0, recuperado: 1, descartado: 0 }, D = { defeito: 0, recuperado: 0, descartado: 1 };
  const porPedido = { '10': R, '11': D, '12': R };
  const c = (e, pp = porPedido) => condicoesDoEstado(e, pp);
 




// revisao Codex #264 (P1) - a exclusao pode ter ficado marcada so pelo
// status (b305, quando o tipo nao passa no check): a aba precisa achar os
// dois formatos, senao a exclusao-por-status some da tela.
ok(c('excluido').includes('tipo.eq.defeito_excluido'), 'aba Excluidos pede defeito_excluido');
ok(c('excluido').includes('and(tipo.eq.problema,status.eq.cancelled)'),
   '  e tambem a exclusao-por-status (tipo=problema + status=cancelled)');
ok(!c('excluido').includes('defeito_estoque'), '  e nao arrasta os ativos (era o que estourava o limite)');

ok(c('defeito').includes('and(tipo.eq.problema,status.eq.concluido)'), 'aba Com Defeito: problema so concluido');
ok(c('defeito').includes('tipo.eq.defeito_estoque'), '  + defeito_estoque');
ok(!c('defeito').includes('tipo.eq.recuperado'), '  e NAO traz os terminais junto');

ok(c('recuperado').includes('tipo.eq.recuperado'), 'aba Recuperados: pelo tipo');
ok(c('recuperado').includes('id.in.(10,12)'), '  + os ids do historico antigo (classificados por PEDIDO)');
ok(!c('recuperado').includes('11'), '  e nao mistura o descartado');
ok(c('descartado').includes('id.in.(11)'), 'aba Descartados: so o id descartado');

ok(c('recuperado',{})==='tipo.eq.recuperado', 'sem historico antigo, so o tipo');

const muitos={}; for(let i=0;i<200;i++) muitos[i]=R;
ok(c('recuperado',muitos).includes('defeito_excluido'), 'com 200 ids, volta ao filtro amplo (URL gigante quebraria a busca)');

ok(c('todos').includes('defeito_excluido')&&c('todos').includes('recuperado'), 'todos = tudo');
}

// e a consulta usa mesmo a condicao (nao ficou hardcoded)
// seg4.3: os terminais por PEDIDO saem da consulta ANTES do limite
{
  const R = { defeito: 0, recuperado: 1, descartado: 0 };
  const pp = { '10': R, '11': { defeito: 0, recuperado: 0, descartado: 1 } };
  ok(idsForaDoEstado('defeito', pp).length === 2,
     'na aba Com Defeito, os ja resolvidos por pedido sao EXCLUIDOS da consulta');
  ok(idsForaDoEstado('recuperado', pp).length === 0,
     '  nas abas terminais nao se exclui nada (eles sao o alvo)');
  const muitos = {}; for (let i = 0; i < 200; i++) muitos[i] = R;
  ok(idsForaDoEstado('defeito', { '10': R, '13': { defeito: 2, recuperado: 1, descartado: 0 } }).join() === '10',
     '  (A290) a ficha que AINDA tem unidade com defeito nao e excluida da aba Com Defeito');
  ok(idsForaDoEstado('defeito', muitos).length === 0,
     '  com 200 ids, nao monta URL gigante (cai no pos-filtro JS)');
  ok(idsForaDoEstado('defeito', {}).length === 0, '  sem historico, nada a excluir');
}
ok(/if \(fora\.length\) sel = sel\.not\('id', 'in'/.test(GOOD),
   '  e a consulta aplica isso com .not(id,in) — AND com o .or()');
ok(GOOD.indexOf("if (fora.length)") < GOOD.indexOf('.limit(limiteDaConsulta'),
   '  ANTES do limite (era o ponto do apontamento)');

ok(/\.or\(cond\)/.test(GOOD), 'a consulta usa a condicao da aba');
ok(/buscar\(q, estado, porPedido\)/.test(GOOD), 'a busca recebe a aba e o historico por pedido');
// seg4.4: a contagem tambem nao pode passar pelo limite compartilhado
// ⚠️ b314: a lista de abas CRESCE (entrou `excluido`, porque o botao
// mostrava 0 mesmo com registros la). O que este teste guarda e que a
// contagem seja feita ABA POR ABA — nao QUAIS abas existem hoje.
//
// Fixar os nomes fazia o teste reprovar a cada aba nova, e o vermelho
// legitimo se perde no meio do falso.
ok(/for \(const aba of \[('[a-z]+',? ?)+\]\)/.test(GOOD),
   'a contagem consulta ABA POR ABA (com o total acima de 300, o numero da aba ficava MENOR que a lista exibida)');
ok(/contagem\[aba\] = await contarAba\(termoContagem, aba, porPedido\)/.test(GOOD),
   '  cada aba conta pela contarAba() dedicada');

// ⚠️ revisao Codex #270 (P2): mesmo ABA POR ABA, a contagem ainda vinha de
// buscar() — que aplica limiteDaConsulta (300, ou ate 1000) ANTES do
// .length. Passando de 300 excluidos, o botao voltava a mentir (agora pra
// baixo, nao mais pra zero). Sem termo de busca, `cond` (a mesma condicao
// que decide quem pertence a aba) ja é exata; contarAba() pede count exato
// ao banco nesse caminho, sem materializar nem limitar as linhas.
const trechoContarAba = GOOD.slice(
  GOOD.indexOf('async function contarAba'),
  GOOD.indexOf('const estado = String(req.query.estado'));
ok(/count:\s*'exact',\s*head:\s*true/.test(trechoContarAba),
   '⚠️ sem termo, contarAba() pede count exato ao banco (nao mais linhas cortadas por .limit)');
ok(!/\.limit\(/.test(trechoContarAba),
   '  e esse caminho nao usa limiteDaConsulta — o cap de 300/1000 da tela nao entra na contagem');

// Muitos pedidos nao podem voltar ao count de uma lista limitada, nem a
// um head-count de TUDO. A contagem sem termo usa lotes pequenos de ids,
// soma terminais explicitos sem duplicar e subtrai resolvidos dos ativos.
// Os casos funcionais com 400 pedidos estao em defeitos-servidor-unico.
ok(/if \(termo\)/.test(trechoContarAba) && !/alargouCondicaoDaAba/.test(trechoContarAba),
   '⚠️ muitos ids nao fazem a contagem sem termo voltar a buscar linhas limitadas');
ok(/i \+= MAX_IDS_NA_URL/.test(trechoContarAba) && /\.in\('id', lote\)/.test(trechoContarAba),
   '  os ids por pedido entram em lotes menores que o teto da URL');
ok(/total - resolvidos/.test(trechoContarAba) && /totalPorTipo \+ totalPorPedido/.test(trechoContarAba),
   '  ativos excluem resolvidos; terminais somam tipo e pedidos sem sobreposicao');
ok(/buscar\(termo, estado, porPedido, true\)/.test(trechoContarAba),
   '  com termo, a contagem mantem o orcamento maior do caminho legado');

// e quando os ids terminais nao cabem na URL, o limite compensa
// a fatia comeca no ATIVOS pra levar junto o MAX_IDS_NA_URL que a funcao usa
const limiteDaConsulta = new Function('modelo',
  GOOD.slice(GOOD.indexOf('const ATIVOS ='), GOOD.indexOf('async function buscar('))
  + '; return limiteDaConsulta;')(MODELO_GOOD);
{
  const poucos = {}; for (let i = 0; i < 10; i++) poucos[i] = 'recuperado';
  const muitos = {}; for (let i = 0; i < 500; i++) muitos[i] = 'recuperado';
  ok(limiteDaConsulta('defeito', poucos) === 300, 'com poucos ids o limite segue 300 (a exclusao entra na consulta)');
  ok(limiteDaConsulta('defeito', muitos) === 800,
     '  com 500 ids fora do alcance da URL, o limite CRESCE (300+500) pra sobrarem 300 uteis');
  const absurdo = {}; for (let i = 0; i < 5000; i++) absurdo[i] = 'recuperado';
  ok(limiteDaConsulta('defeito', absurdo) === 1000, '  com teto de 1000, pra nao pedir a tabela inteira');
  ok(limiteDaConsulta('recuperado', muitos) === 300, '  nas abas terminais o limite nao muda');
  ok(limiteDaConsulta('recuperado', muitos, true) === 800,
     '  mas a contagem textual terminal preserva o orcamento dos pedidos antigos');
}
ok(GOOD.indexOf('const porPedido') < GOOD.indexOf('let linhas = await buscar'),
   'porPedido e resolvido ANTES da busca (era depois; por isso nao dava pra filtrar no banco)');

// ── 8. origem: devolucao SEM NF existe e precisa ser reconhecida ─────
ok(/shipment_id: String\(dados\.shipment_id \|\| dados\.nf_chave \|\| dados\.magalu_protocolo/.test(SERVER),
   'o server grava shipment_id em cascata: shipment > chave NF > protocolo Magalu');
ok(/!dados\.shipment_id && !dados\.nf_chave && !dados\.magalu_protocolo/.test(SERVER),
   '  e exige um dos tres — por isso devolucao SEM NF existe e precisa ser reconhecida');

// ── 9. revisao Codex #252: o shipment_id SINTETICO (DEF-*) do defeito de
// estoque manual nao pode contar como devolucao de venda em NENHUM
// consumidor que separa os dois por tipo (tipo agora e sempre 'problema'
// pros dois) ────────────────────────────────────────────────────────────
ok(/DEF-' \+ Date\.now\(\)/.test(SERVER),
   'o server gera um shipment_id sintetico pro defeito de estoque manual');
ok(/function ehDefeitoDeEstoqueManual\(d\)/.test(SERVER),
   '  e ha um reconhecedor unico do shipment_id sintetico (evita 4 regex divergentes)');
ok(/return \/\^DEF-\/\.test\(String\(\(d && d\.shipment_id\) \|\| ''\)\)/.test(SERVER),
   '  que so olha o prefixo DEF- (tipo nao serve mais pra distinguir)');

// ── 10. ehDefeitoDeEstoqueManual so funciona se o SELECT trouxer
// shipment_id — sem isso `d.shipment_id` e sempre undefined e a origem
// mostrada na tela e SEMPRE 'devolucao', nunca 'estoque' (bug encontrado na
// propria revisao Codex #252: os selects de /api/defeitos e
// /api/defeitos/por-sku nao pediam shipment_id) ──────────────────────────
const iniPorSku = SERVER.indexOf("app.get('/api/defeitos/por-sku'");
const trechoPorSku = SERVER.slice(iniPorSku, SERVER.indexOf('origem:', iniPorSku));
ok(/\.select\([^)]*\bshipment_id\b/.test(trechoPorSku),
   '/api/defeitos/por-sku seleciona shipment_id (senao ehDefeitoDeEstoqueManual sempre da falso)');

const iniListaDefeitos = SERVER.indexOf("app.get('/api/defeitos',");
const trechoListaDefeitos = SERVER.slice(iniListaDefeitos, SERVER.indexOf('origem:', iniListaDefeitos));
ok(/\.select\([^)]*\bshipment_id\b/.test(trechoListaDefeitos),
   '/api/defeitos seleciona shipment_id (mesmo motivo)');

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
