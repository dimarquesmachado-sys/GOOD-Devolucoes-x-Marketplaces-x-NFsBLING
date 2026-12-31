'use strict';
// 31/12/2026 — EM QUE DEPÓSITO A NF DE DEVOLUÇÃO ENTROU (lib/nf-devolucao-deposito.js + lib/triagem-da-devolucao.js).
// O dono: "as devoluções q a gte coloca pro depósito DEFEITOS, não tão refletindo no A GUARDAR … manda guardar em qqer
// lugar do galpão" · "Depósito DEFEITO é um, Depósito GERAL é o resto bom pra envio".
// O depósito escolhido no "Gerar NF" não era gravado; o WMS só conhecia o caminho da triagem, e o card APROVADO emitido no
// depósito DEFEITOS era guardado em posição de venda.
//
// Roda o código DE PRODUÇÃO: a peça que grava (com um banco de mentira que obedece os filtros), a composição que o WMS
// recebe e a rota de serviço — inclusive com o banco SEM a coluna (o SQL ainda não rodou).
require('./_fonte-fabrica');
const fs = require('fs');
const path = require('path');
const D = require('../lib/nf-devolucao-deposito');
const TD = require('../lib/triagem-da-devolucao');
const { obterEmpresa } = require('../lib/empresas');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const igual = (a, b, o) => ok(JSON.stringify(a) === JSON.stringify(b), o + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' — veio ' + JSON.stringify(a)));

// um banco de mentira que OBEDECE os filtros (eq/is) do update e do select — sem a coluna, devolve o erro do PostgREST
function banco(linhas, { semColuna = false, erro = null } = {}) {
  const cx = { linhas, updates: 0 };
  const falta = { message: "Could not find the 'nf_devolucao_deposito' column of 'devolucoes' in the schema cache" };
  const casa = (l, filtros) => filtros.every(([tipo, col, v]) => (tipo === 'eq' ? String(l[col]) === String(v) : l[col] == null));
  cx.cliente = { from() { return {
    update(campos) { const f = []; const q = { eq(c, v) { f.push(['eq', c, v]); return q; }, is(c) { f.push(['is', c]); return q; },
      select: async () => { if (erro) return { data: null, error: erro }; if (semColuna) return { data: null, error: falta };
        const alvo = cx.linhas.filter((l) => casa(l, f)); alvo.forEach((l) => Object.assign(l, campos)); cx.updates += alvo.length; return { data: alvo.map((l) => ({ id: l.id })), error: null }; } };
      return q; },
    select() { const f = []; const q = { eq(c, v) { f.push(['eq', c, v]); return q; }, limit: async () => ({ data: cx.linhas.filter((l) => casa(l, f)), error: null }) }; return q; },
  }; } };
  return cx;
}

(async () => {
  // ── A. o nome e a classe ──
  igual([D.classe('DEFEITOS'), D.classe('Defeito'), D.classe('  defeitos  '), D.classe('Geral'), D.classe('Matriz'), D.classe(''), D.classe(null), D.classe({})],
    ['defeito', 'defeito', 'defeito', 'bom', 'bom', null, null, null], 'A — o nome que fala em defeito é "defeito"; outro depósito é "bom"; sem nome não se sabe');
  ok(D.nomeLimpo('x'.repeat(200)).length === 60 && D.nomeLimpo('  Geral \n ') === 'Geral', '  o nome é guardado limpo, com no máximo 60 letras');

  // ── B. gravar ──
  let cx = banco([{ id: 7, nf_devolucao_id_bling: '900', nf_devolucao_deposito: null }]);
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', 'DEFEITOS'), { gravado: true, deposito: 'DEFEITOS' }, '⚠️ B — card com a nota e sem depósito: grava');
  ok(cx.linhas[0].nf_devolucao_deposito === '900:DEFEITOS' && D.doCard(cx.linhas[0]) === 'DEFEITOS', '  e o card fica com o depósito, amarrado ao id da nota');
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', 'defeitos'), { gravado: true, repetido: true, deposito: 'DEFEITOS' }, '  o mesmo depósito de novo: repetição, nada muda');
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', 'Geral'), { gravado: false, motivo: 'ja_tem', ja_tem: 'DEFEITOS' }, '⚠️ outro depósito depois: NÃO troca o que já está, e diz qual é');
  ok(D.doCard(cx.linhas[0]) === 'DEFEITOS', '  o card continua com o primeiro');
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '901', 'Geral'), { gravado: false, motivo: 'erro', erro: 'o card aponta pra outra nota' }, '⚠️ o card aponta pra OUTRA nota: nada é gravado');
  // Codex #763: o card TROCOU de nota (reconferir o vínculo, ligar a outra nota…) — o depósito da nota antiga não vale mais
  const cxTroca = banco([{ id: 20, nf_devolucao_id_bling: '950', nf_devolucao_deposito: '900:Geral' }]);
  ok(D.doCard(cxTroca.linhas[0]) === null, '⚠️ Codex — o depósito gravado pra nota ANTIGA não vale pra nota nova do card (sem ninguém limpar a coluna)');
  igual([await D.gravar(cxTroca.cliente, 'devolucoes', 20, '950', 'DEFEITOS'), cxTroca.linhas[0].nf_devolucao_deposito, D.doCard(cxTroca.linhas[0])], [{ gravado: true, deposito: 'DEFEITOS' }, '950:DEFEITOS', 'DEFEITOS'],
    '⚠️ Codex — e o depósito da nota NOVA é gravado por cima do da antiga');
  igual([D.doCard({ nf_devolucao_id_bling: '900', nf_devolucao_deposito: 'DEFEITOS' }), D.doCard({ nf_devolucao_id_bling: '900', nf_devolucao_deposito: ':x' }), D.doCard({ nf_devolucao_id_bling: null, nf_devolucao_deposito: '900:Geral' }), D.doCard(null)],
    [null, null, null, null], '  valor que não diz de qual nota é (ou card sem nota): não vale — nunca "bom" no chute');
  const cxOutra = banco([{ id: 9, nf_devolucao_id_bling: '900', nf_devolucao_deposito: null }]);
  igual([await D.gravar(cxOutra.cliente, 'devolucoes', 9, '901', 'DEFEITOS'), cxOutra.linhas[0].nf_devolucao_deposito], [{ gravado: false, motivo: 'erro', erro: 'o card aponta pra outra nota' }, null],
    '⚠️ card SEM depósito mas apontando pra outra nota: o depósito desta nota não é gravado nele');
  igual(await D.gravar(cx.cliente, 'devolucoes', 8, '900', 'Geral'), { gravado: false, motivo: 'erro', erro: 'o card nao existe mais' }, '  card que não existe: nada');
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', null), { gravado: false, motivo: 'sem_nome' }, '  sem nome (o registro tardio da extensão): nada a gravar');
  cx = banco([{ id: 7, nf_devolucao_id_bling: '900' }], { semColuna: true });
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', 'DEFEITOS'), { gravado: false, motivo: 'coluna_falta' }, '⚠️ banco SEM a coluna (o SQL não rodou): diz "coluna_falta", sem estourar');
  cx = banco([{ id: 7, nf_devolucao_id_bling: '900' }], { erro: { message: 'timeout' } });
  igual(await D.gravar(cx.cliente, 'devolucoes', 7, '900', 'DEFEITOS'), { gravado: false, motivo: 'erro', erro: 'timeout' }, '  outro erro do banco: dito como erro (não como falta de coluna)');
  ok(D.colunaFalta({ message: 'column devolucoes_amb.nf_devolucao_deposito does not exist' }) && !D.colunaFalta({ message: 'column devolucoes_amb.outra does not exist' }) && !D.colunaFalta({ message: 'timeout' }),
    '  "a coluna não existe" só vale pra ESTA coluna');

  // ── C. o que o WMS recebe ──
  const card = (id, nota, tipo, sku, qtd, deposito, extra) => Object.assign({ id, nf_devolucao_id_bling: nota, tipo, status: 'pendente', produto_sku: sku, produto_qtd: qtd, nf_devolucao_deposito: deposito ? nota + ':' + deposito : deposito }, extra || {});
  const it = (sku, boas, defeito) => ({ sku, boas, defeito, indefinido: 0, sem_chegada: 0 });
  let t = TD.compor([card(1, '100', 'aprovado', 'LUM-1', 1, 'DEFEITOS'), card(2, '101', 'aprovado', 'LUM-1', 2, 'Geral'), card(3, '102', 'problema', 'LUM-1', 1, 'Geral'),
    card(4, '103', 'aprovado', 'LUM-1', 1, null), card(5, '104', 'problema', 'LUM-1', 1, null), card(6, '105', 'aprovado', 'LUM-1', 1, undefined)]);
  igual(t['100'].itens, [it('LUM-1', 0, 1)], '⚠️ C — card APROVADO cuja nota entrou no depósito DEFEITOS: defeito pro WMS (era "boa": guardava em posição de venda)');
  igual(t['101'].itens, [it('LUM-1', 2, 0)], '  aprovado no Geral: boas, como sempre');
  igual(t['102'].itens, [it('LUM-1', 0, 1)], '⚠️ card PROBLEMA que entrou no Geral: continua defeito (a regra só aperta)');
  igual([t['103'].itens, t['104'].itens, t['105'].itens], [[it('LUM-1', 1, 0)], [it('LUM-1', 0, 1)], [it('LUM-1', 1, 0)]], '⚠️ sem o depósito gravado (nota antiga): vale o caminho da triagem, como antes');
  // a dividida: as boas no Geral, as com defeito em DEFEITOS — cada card com a sua nota e o seu depósito
  t = TD.compor([card(10, '200', 'aprovado', 'LAMP-9', 1, 'Geral', { itens_devolvidos: [{ sku: 'LAMP-9', qtd: 1, condicao: 'bom' }] }),
    card(11, '201', 'problema', 'LUM-1', 1, 'DEFEITOS', { itens_devolvidos: [{ sku: 'LUM-1', qtd: 1, condicao: 'defeito' }] })]);
  igual([t['200'].itens, t['201'].itens], [[it('LAMP-9', 1, 0)], [it('LUM-1', 0, 1)]], '  a dividida (lâmpada boa no Geral, luminária em DEFEITOS): cada nota com a sua');
  // o caso do dono: tudo num card só, a nota inteira em DEFEITOS — as duas peças são defeito pro WMS
  t = TD.compor([card(12, '300', 'aprovado', 'LUM-1', 2, 'DEFEITOS', { itens_devolvidos: [{ sku: 'LUM-1', qtd: 1 }, { sku: 'LAMP-9', qtd: 1 }] })]);
  igual(t['300'].itens, [it('LUM-1', 0, 1), it('LAMP-9', 0, 1)], '⚠️ o caso do dono: nota inteira em DEFEITOS — nenhuma peça dela é "boa" pro WMS');
  // Codex #763: dois cards na MESMA nota (a dividida que divide a nota) — basta um dizer DEFEITOS; e o depósito de outra nota não conta
  t = TD.compor([card(14, '500', 'problema', 'LUM-1', 1, 'DEFEITOS'), card(15, '500', 'aprovado', 'LAMP-9', 1, null)]);
  igual(t['500'].itens, [it('LUM-1', 0, 1), it('LAMP-9', 0, 1)], '⚠️ Codex — dois cards na mesma nota, só um com o depósito DEFEITOS gravado: a nota INTEIRA é defeito (o estoque foi lançado uma vez só)');
  t = TD.compor([Object.assign(card(16, '600', 'aprovado', 'LUM-1', 1, null), { nf_devolucao_deposito: '599:DEFEITOS' })]);
  igual(t['600'].itens, [it('LUM-1', 1, 0)], '⚠️ Codex — o card que trocou de nota não carrega o DEFEITOS da antiga: vale o caminho');
  // estornada sem retorno continua sem chegada; divergente em DEFEITOS é defeito e segue marcado como trocado
  t = TD.compor([card(13, '400', 'divergente', 'OUTRO-2', 1, 'DEFEITOS', { produto_titulo: 'Outro produto' })]);
  ok(t['400'].itens[0].defeito === 1 && t['400'].itens[0].boas === 0 && t['400'].itens[0].trocadas === 1, '  divergente que entrou em DEFEITOS: defeito, e continua dizendo que é o produto trocado');

  // ── D. a rota de serviço com o banco SEM a coluna ──
  const CHAVE = 'chave-do-servico-de-teste-0123456789';
  const chamar = async (rota) => { const res = { st: 200, o: null, status(c) { this.st = c; return this; }, json(o) { this.o = o; return this; } }; await rota({ headers: { 'x-admin-key': CHAVE }, body: { empresa: 'good', ids: ['100'] } }, res); return res; };
  const bancoDaRota = (modo) => { const pedidos = []; return { pedidos, cliente: { from() { return { select(colunas) { return { in() { const q = { order() { return q; }, range: async () => { pedidos.push(colunas);
    const pede = /nf_devolucao_deposito/.test(colunas);
    if (modo === 'sem_coluna' && pede) return { data: null, error: { message: 'column devolucoes.nf_devolucao_deposito does not exist' } };
    if (modo === 'caiu') return { data: null, error: { message: 'caiu' } };
    return { data: [Object.assign({ id: 1, nf_devolucao_id_bling: '100', tipo: 'aprovado', status: 'pendente', produto_sku: 'LUM-1', produto_qtd: 1 }, pede ? { nf_devolucao_deposito: '100:DEFEITOS' } : {})], error: null }; } }; return q; } }; } }; } } }; };
  let b = bancoDaRota('com');
  let r = await chamar(TD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa }));
  igual([r.st, r.o.triagens['100'].itens], [200, [it('LUM-1', 0, 1)]], '⚠️ D — a rota lê o depósito e responde defeito pro aprovado que entrou em DEFEITOS');
  b = bancoDaRota('sem_coluna');
  r = await chamar(TD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa }));
  igual([r.st, r.o && r.o.triagens['100'].itens, b.pedidos.length], [200, [it('LUM-1', 1, 0)], 2], '⚠️ banco SEM a coluna: a rota NÃO vira "não consegui ler" — lê de novo sem ela e responde pelo caminho (o WMS segue guardando)');
  b = bancoDaRota('caiu');
  r = await chamar(TD.criarRota({ supabase: () => b.cliente, adminKey: () => CHAVE, obterEmpresa }));
  igual([r.st, b.pedidos.length], [500, 1], '⚠️ outro erro do banco continua 500 (nunca "sem triagem"), sem segunda tentativa');

  // ── E. quem manda e quem grava o depósito (as duas rotas e os dois pontos do painel) ──
  const ler = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const painel = ler('amb-devolucoes/public-AMB/js-AMB/painel-gerar-nf.js');
  ok((painel.match(/deposito_nome: nomeDoDepositoEscolhido\(/g) || []).length === 2, '⚠️ E — o painel manda o nome do depósito nos DOIS registros (a esteira e o modal de um card)');
  for (const [arq, marca] of [['amb-devolucoes/lib-AMB/rotas-admin-AMB.js', "require('../../lib/nf-devolucao-deposito').gravar(supabase, TAB, id, nf_devolucao_id_bling, req.body.deposito_nome)"],
    ['amb-devolucoes/app-AMB.js', "require('../lib/nf-devolucao-deposito').gravar(db.cliente(), db.tabelas.devolucoes, req.params.id, nf_devolucao_id_bling, req.body.deposito_nome)"]]) {
    ok(ler(arq).includes(marca), '⚠️ a rota registrar-devolucao-gerada de ' + arq + ' grava o depósito (pela peça única)');
  }
  const sql = ler('sql/2026-12-31-nf-devolucao-deposito.sql');
  ok(['devolucoes', 'devolucoes_amb', 'devolucoes_girassol'].every((tb) => sql.includes('alter table public.' + tb + ' add column if not exists nf_devolucao_deposito text;')), '  o SQL acrescenta a coluna nas três tabelas (e pode rodar de novo)');

  console.log(falhas === 0 ? '\n=== TODOS OS CASOS PASSARAM' : '\n=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
