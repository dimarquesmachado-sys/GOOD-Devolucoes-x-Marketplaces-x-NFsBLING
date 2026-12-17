'use strict';
// 16/12/2026 — auditoria do Codex A289 ("Duas solicitacoes para a mesma recuperacao podem gerar duas entradas"), item V2.
// Pelo protocolo real (supabase-js → test/_postgrest-falso.js com os INDICES UNICOS do sql/2026-12-16-defeito-pedidos-
// solicitacao.sql), as rotas num express de verdade e um Bling falso que conta as entradas. Nas 3 fichas:
//   · o mesmo envio (a mesma `solicitacao`) duas vezes — em sequencia e AO MESMO TEMPO — e UM pedido; sem a identificacao, 400;
//   · o saldo da peca: na criacao, os pedidos nao passam das unidades; duas recuperacoes legitimas de unidades diferentes passam;
//   · na decisao, a soma das AUTORIZACOES nao passa das unidades (o 2o volta pra pendente, sem Bling), e recuperacao + descarte
//     da mesma peca autorizados AO MESMO TEMPO: um so passa; a janela do descarte e largada no fim;
//   · sem a coluna no banco: 503 com o SQL.
// Roda com: node test/defeitos-solicitacao-saldo.test.js
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { obterEmpresa } = require('../lib/empresas');
const registrar = require('../lib/defeitos-ciclo');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

function pedir(porta, caminho, corpo, papel) {
  return new Promise((resolve, reject) => {
    const dados = JSON.stringify(corpo || {});
    const req = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: 'POST', headers: { 'x-papel': papel || 'admin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) } }, (res) => {
      let c = ''; res.on('data', (x) => { c += x; }); res.on('end', () => { let j = null; try { j = JSON.parse(c); } catch (e) { j = null; } resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', reject); req.write(dados); req.end();
  });
}

(async () => {
  for (const chave of ['good', 'ambtotal', 'girassol']) {
    const pg = await subirPostgrest();
    const ficha = obterEmpresa(chave);
    const T_DEV = ficha.tabelas.devolucoes, T_PED = 'defeito_pedidos' + T_DEV.slice('devolucoes'.length);
    pg.ganchos.unicos = { [T_PED]: [(l) => l.solicitacao || null, (l) => (/^(LANCANDO|DECIDINDO) /.test(l.estoque_operacao || '') ? 'peca' + l.defeito_id : null)] };
    let posts = 0;
    const chamarBling = async (url, op) => {
      if ((op && op.method) === 'POST') { posts++; await new Promise((r) => setTimeout(r, 30)); return { ok: true, status: 201, data: { data: { id: 1 } } }; }
      return /produtos\?codigo=/.test(url) ? { ok: true, data: { data: [{ id: 777, codigo: 'SKU-S' }] } } : { ok: true, data: { data: { id: 777 } } };
    };
    const app = express(); app.use(express.json());
    registrar(app, { supabase: createClient(pg.url, 'k', { auth: { persistSession: false } }),
      requerLogin: (req, res, next) => { req.usuario = 't-' + chave; req.tipoUsuario = req.headers['x-papel']; next(); },
      adminOk: () => false, chamarBling, DEPOSITO_GERAL: '8100', modelo: { ...ficha.defeitos, tabelas: ficha.tabelas }, rotulo: ficha.nome });
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const porta = srv.address().port;
    console.log('\n── ' + chave);
    const criar = (defeito, solicitacao, extra) => pedir(porta, '/api/defeitos/pedido', Object.assign({ tipo: 'recuperado', defeito_id: defeito, sku: 'SKU-S', quantidade: 1, so_conserto: true, solicitacao }, extra || {}), 'estoquista');
    const decidir = (id) => pedir(porta, '/api/defeitos/pedido/' + id + '/decidir', { acao: 'autorizar' });
    const peds = (defeito) => pg.tabela(T_PED).filter((p) => p.defeito_id === defeito);
    const pecas = (id, qtd) => pg.tabela(T_DEV).push({ id, tipo: 'problema', status: 'problema', produto_sku: 'SKU-S', defeito_qtd: qtd, estado_atual: null });
    try {
      pecas(201, 3);
      let a = await criar(201, 'solicitacao-aaaa1');
      let b = await criar(201, 'solicitacao-aaaa1');
      ok(a.status === 200 && b.status === 200 && b.json.repetido === true && b.json.pedido.id === a.json.pedido.id && peds(201).length === 1, 'A289: o mesmo envio duas vezes: UM pedido (o reenvio recebe o mesmo)');
      const [c1, c2] = await Promise.all([criar(201, 'solicitacao-bbbb2'), criar(201, 'solicitacao-bbbb2')]);
      ok(c1.status === 200 && c2.status === 200 && c1.json.pedido.id === c2.json.pedido.id && peds(201).length === 2, 'A289: o mesmo envio AO MESMO TEMPO: um pedido so (' + c1.status + ',' + c2.status + ', ' + peds(201).length + ')');
      const semId = await criar(201, undefined);
      ok(semId.status === 400 && peds(201).length === 2, 'A289: sem a identificacao do envio: 400');
      pecas(202, 1);
      a = await criar(202, 'solicitacao-cccc1');
      b = await criar(202, 'solicitacao-cccc2');
      ok(a.status === 200 && b.status === 409 && peds(202).length === 1, 'A289: peca de 1 unidade: o 2o pedido (outro envio) nao cabe — 409 (' + b.status + ')');
      pecas(203, 2);
      a = await criar(203, 'solicitacao-dddd1'); b = await criar(203, 'solicitacao-dddd2');
      const d1 = await decidir(a.json.pedido.id), d2 = await decidir(b.json.pedido.id);
      ok(d1.status === 200 && d2.status === 200 && posts === 2, 'A289: duas recuperacoes legitimas (peca de 2 unidades): as duas passam, 2 entradas (' + posts + ')');
      /* legado: dois pedidos pendentes da mesma peca de 1 unidade (criados antes) — so UMA autorizacao */
      pecas(204, 1); posts = 0;
      pg.tabela(T_PED).push({ id: 9001, defeito_id: 204, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.tabela(T_PED).push({ id: 9002, defeito_id: 204, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const e1 = await decidir(9001), e2 = await decidir(9002);
      const p2 = pg.tabela(T_PED).find((p) => p.id === 9002);
      ok(e1.status === 200 && e2.status === 409 && posts === 1 && p2.status === 'pendente' && p2.estoque_operacao == null, 'A289: a 2a autorizacao passaria do saldo: 409, sem Bling, e volta pendente sem marca (' + e2.status + ', posts ' + posts + ')');
      /* recuperacao + descarte da mesma peca AO MESMO TEMPO */
      pecas(205, 1); posts = 0;
      pg.tabela(T_PED).push({ id: 9011, defeito_id: 205, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.tabela(T_PED).push({ id: 9012, defeito_id: 205, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const [f1, f2] = await Promise.all([decidir(9011), decidir(9012)]);
      const autorizados = pg.tabela(T_PED).filter((p) => p.defeito_id === 205 && ['autorizado', 'concluido'].includes(p.status));
      ok([f1.status, f2.status].sort().join(',') === '200,409' && autorizados.length === 1 && posts <= 1, 'A289: recuperacao e descarte da peca de 1 unidade ao mesmo tempo: um so passa (' + f1.status + ',' + f2.status + ', autorizados ' + autorizados.length + ')');
      ok(!pg.tabela(T_PED).some((p) => /^DECIDINDO /.test(p.estoque_operacao || '')), 'A289: a janela do descarte e largada no fim da decisao');
      /* o reenvio do mesmo envio numa peca ja cheia: e o mesmo pedido (nao o 409 do saldo) */
      pecas(207, 1);
      a = await criar(207, 'solicitacao-ffff1'); b = await criar(207, 'solicitacao-ffff1');
      ok(b.status === 200 && b.json.repetido === true && b.json.pedido.id === a.json.pedido.id, 'A289: reenvio numa peca ja cheia: o mesmo pedido, nao 409');
      /* a recuperada INCERTA segura a peca: o descarte dela nao passa (a janela e por peca, descarte incluso) */
      pecas(208, 1);
      pg.tabela(T_PED).push({ id: 9021, defeito_id: 208, tipo: 'recuperado', status: 'autorizado', sku: 'SKU-S', quantidade: 1, estoque_operacao: 'LANCANDO incerta' });
      pg.tabela(T_PED).push({ id: 9022, defeito_id: 208, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const g = await decidir(9022);
      ok(g.status === 409 && pg.tabela(T_PED).find((p) => p.id === 9022).status === 'pendente', 'A289: com a recuperada da peca incerta, o descarte dela nao passa (' + g.status + ')');
      /* o descarte sozinho passa — e larga a janela */
      pecas(209, 1);
      pg.tabela(T_PED).push({ id: 9031, defeito_id: 209, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const h = await decidir(9031);
      const p9031 = pg.tabela(T_PED).find((p) => p.id === 9031);
      ok(h.status === 200 && p9031.status === 'autorizado' && p9031.estoque_operacao == null, 'A289: o descarte sozinho passa e larga a janela da peca (' + h.status + ', ' + p9031.estoque_operacao + ')');
      /* (PR #673, Codex) o mesmo envio ao mesmo tempo numa peca de 1 unidade, o 2o lendo o saldo DEPOIS do 1o gravar: o mesmo pedido */
      pecas(210, 1);
      let leituras = 0;
      pg.ganchos.interceptar = ({ metodo, tabela }) => (metodo === 'GET' && tabela === T_DEV && ++leituras === 2 ? { atrasoMs: 250 } : null);
      const [k1, k2] = await Promise.all([criar(210, 'solicitacao-gggg1'), criar(210, 'solicitacao-gggg1')]);
      pg.ganchos.interceptar = null;
      ok(k1.status === 200 && k2.status === 200 && k1.json.pedido.id === k2.json.pedido.id && peds(210).length === 1, '(PR #673) o mesmo envio que chega no saldo ja ocupado por ele mesmo: o mesmo pedido, nao 409 (' + k1.status + ',' + k2.status + ')');
      /* (PR #673, Codex) a decisao recusada pelo saldo NUNCA fica autorizada — nem quando soltar a marca falha */
      pecas(211, 1);
      pg.tabela(T_PED).push({ id: 9041, defeito_id: 211, tipo: 'descarte', status: 'autorizado', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.tabela(T_PED).push({ id: 9042, defeito_id: 211, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.ganchos.interceptar = ({ metodo, tabela, params }) => (metodo === 'PATCH' && tabela === T_PED && /^eq\.DECIDINDO /.test(params.get('estoque_operacao') || '') && !params.get('status') ? { status: 500, corpo: { message: 'timeout' } } : null);
      const m = await decidir(9042);
      pg.ganchos.interceptar = null;
      const p9042 = pg.tabela(T_PED).find((p) => p.id === 9042);
      ok(m.status === 503 && p9042.status === 'pendente', '(PR #673, Codex) saldo nao cabe e soltar a marca falhou: 503, e o pedido continua PENDENTE (nao autorizado) (' + m.status + ', ' + p9042.status + ')');
      const concluir = await pedir(porta, '/api/defeitos/pedido/9042/decidir', { acao: 'concluir' }, 'estoquista');
      ok(concluir.status === 409 && pg.tabela(T_PED).find((p) => p.id === 9042).status === 'pendente', '(PR #673) e nao da pra concluir esse pedido');
      /* (PR #673, Codex) a quantidade CORRIGIDA (estoque_qtd) e a que ocupa a peca */
      pecas(212, 5);
      pg.tabela(T_PED).push({ id: 9051, defeito_id: 212, tipo: 'recuperado', status: 'concluido', sku: 'SKU-S', quantidade: 5, estoque_qtd: 2, estoque_operacao: 'LANCADO x' });
      pg.tabela(T_PED).push({ id: 9052, defeito_id: 212, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 3, estoque_operacao: null });
      const q = await decidir(9052);
      ok(q.status === 200, '(PR #673, Codex) recuperacao corrigida de 5 pra 2 numa peca de 5: o descarte das 3 que sobram passa (' + q.status + ')');
      /* (PR #673, Codex) dois envios DIFERENTES ao mesmo tempo pela ultima unidade (os dois leem o saldo antes de gravar): sobra um */
      pecas(213, 1);
      pg.ganchos.interceptar = ({ metodo, tabela }) => (metodo === 'POST' && tabela === T_PED ? { atrasoMs: 150 } : null);
      const [n1, n2] = await Promise.all([criar(213, 'solicitacao-hhhh1'), criar(213, 'solicitacao-hhhh2')]);
      pg.ganchos.interceptar = null;
      ok([n1.status, n2.status].sort().join(',') === '200,409' && peds(213).length === 1, '(PR #673, Codex) dois envios pela ultima unidade ao mesmo tempo: um 200, um 409 e UM pedido (' + n1.status + ',' + n2.status + ', ' + peds(213).length + ')');
      /* (PR #673, Codex) outro admin RECUSA no meio da autorizacao: a marca da decisao sai — a peca nao fica travada */
      pecas(214, 1);
      pg.tabela(T_PED).push({ id: 9061, defeito_id: 214, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.tabela(T_PED).push({ id: 9062, defeito_id: 214, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      pg.ganchos.interceptar = ({ metodo, tabela }) => (metodo === 'GET' && tabela === T_DEV ? { atrasoMs: 250 } : null);
      const pAut = decidir(9061);
      await new Promise((r2) => setTimeout(r2, 80));
      const rec = await pedir(porta, '/api/defeitos/pedido/9061/decidir', { acao: 'recusar' });
      const aut = await pAut;
      pg.ganchos.interceptar = null;
      const p9061 = pg.tabela(T_PED).find((p) => p.id === 9061);
      ok(rec.status === 200 && aut.status === 409 && p9061.status === 'recusado' && p9061.estoque_operacao == null, '(PR #673, Codex) a recusa venceu: a autorizacao larga a marca (' + aut.status + ', ' + p9061.status + ', ' + p9061.estoque_operacao + ')');
      const outro = await decidir(9062);
      ok(outro.status === 200, '(PR #673) e a outra decisao da peca passa (' + outro.status + ')');
      /* (PR #673, Codex) a limpeza da criacao NUNCA apaga um pedido cuja decisao ja comecou: o admin autorizou o pedido novo no
         meio da conferencia pos-gravacao — ele fica (concluido), e a criacao responde com ele */
      pecas(215, 1);
      pg.tabela(T_PED).push({ id: 0, defeito_id: 215, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      let lDev = 0, lPed = 0;
      pg.ganchos.interceptar = ({ metodo, tabela, params }) => {
        if (metodo !== 'GET' || !params || params.get('defeito_id') !== 'eq.215' && !(tabela === T_DEV && params.get('id') === 'eq.215')) return null;
        if (tabela === T_PED && ++lPed === 1) return { status: 200, corpo: [] };   /* (a conferencia de antes nao ve o pedido 0) */
        if (tabela === T_DEV && ++lDev === 2) return { atrasoMs: 400 };         /* (a conferencia de depois demora) */
        return null;
      };
      const pCriar = criar(215, 'solicitacao-iiii1');
      for (let t = 0; t < 40 && peds(215).length < 2; t++) await new Promise((r2) => setTimeout(r2, 10));
      const novo = peds(215).find((p) => p.id !== 0);
      const autNovo = await decidir(novo.id);
      const cri = await pCriar;
      pg.ganchos.interceptar = null;
      const pNovo = pg.tabela(T_PED).find((p) => p.id === novo.id);
      ok(autNovo.status === 200 && pNovo && pNovo.status === 'concluido' && cri.status === 200 && cri.json.decisao_em_andamento === true, '(PR #673, Codex) a limpeza nao apaga o pedido que o admin ja autorizou (' + autNovo.status + ', ' + (pNovo && pNovo.status) + ', criacao ' + cri.status + ')');
      const velho = await decidir(0);
      ok(velho.status === 409, '(PR #673) e o pedido de antes, que agora passaria do saldo, nao autoriza (' + velho.status + ')');
      /* (PR #673 acerto, Codex) o REENVIO de um envio que passou do saldo e ainda vai ser apagado: 409, nunca "e o mesmo" */
      pecas(216, 1);
      pg.tabela(T_PED).push({ id: 1, defeito_id: 216, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null, solicitacao: 'solicitacao-jjjj0' });
      pg.tabela(T_PED).push({ id: 9081, defeito_id: 216, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null, solicitacao: 'solicitacao-jjjj1' });
      const rr = await criar(216, 'solicitacao-jjjj1');
      ok(rr.status === 409, '(PR #673 acerto, Codex) reenvio do pedido que passou do saldo (ainda intocado): 409, nao "ok, e o mesmo" (' + rr.status + ')');
      const rr0 = await criar(216, 'solicitacao-jjjj0');
      ok(rr0.status === 200 && rr0.json.repetido === true && rr0.json.pedido.id === 1, 'e o reenvio do que cabe segue "e o mesmo"');
      /* (PR #673 acerto, Codex) o pedido que um admin decidiu no meio da conferencia fica — COM os doadores anotados */
      pecas(217, 1);
      pg.tabela(T_PED).push({ id: 0, defeito_id: 217, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const T_PEC = ficha.tabelas.pecasRetiradas;
      let lDev2 = 0, lPed2 = 0;
      pg.ganchos.interceptar = ({ metodo, tabela, params }) => {
        if (metodo !== 'GET' || !params || params.get('defeito_id') !== 'eq.217' && !(tabela === T_DEV && params.get('id') === 'eq.217')) return null;
        if (tabela === T_PED && ++lPed2 === 1) return { status: 200, corpo: [] };
        if (tabela === T_DEV && ++lDev2 === 2) return { atrasoMs: 400 };
        return null;
      };
      const pCriar2 = pedir(porta, '/api/defeitos/pedido', { tipo: 'recuperado', defeito_id: 217, sku: 'SKU-S', quantidade: 1, solicitacao: 'solicitacao-kkkk1', doadores: [{ defeito_id: 299, peca: 'cupula' }] }, 'estoquista');
      for (let t = 0; t < 40 && peds(217).length < 2; t++) await new Promise((r2) => setTimeout(r2, 10));
      const novo2 = peds(217).find((p) => p.id !== 0);
      await decidir(novo2.id);
      const cri2 = await pCriar2;
      pg.ganchos.interceptar = null;
      ok(cri2.status === 200 && cri2.json.decisao_em_andamento === true && pg.tabela(T_PEC).some((x) => x.defeito_id === 299 && new RegExp('#' + novo2.id).test(String(x.usada_em))), '(PR #673 acerto, Codex) o pedido decidido no meio fica, e a retirada do doador e anotada (' + cri2.status + ')');
      /* (PR #673 acerto, Codex) a marca que ficou num pedido pendente (a soltura falhou) nao trava pra sempre */
      pecas(218, 1);
      const velha = 'DECIDINDO ' + (Date.now() - 3 * 60 * 1000).toString(36) + 'abcd';
      pg.tabela(T_PED).push({ id: 9091, defeito_id: 218, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: velha });
      const ret = await decidir(9091);
      ok(ret.status === 200 && pg.tabela(T_PED).find((p) => p.id === 9091).status === 'autorizado', '(PR #673 acerto, Codex) a marca velha (3 min) num pedido pendente e retomada: a decisao passa (' + ret.status + ')');
      pecas(219, 1);
      const nova = 'LANCANDO ' + Date.now().toString(36) + 'abcd';
      pg.tabela(T_PED).push({ id: 9092, defeito_id: 219, tipo: 'recuperado', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: nova });
      const jovem = await decidir(9092);
      ok(jovem.status === 409, 'a marca NOVA (decisao ainda rodando) segura: 409 (' + jovem.status + ')');
      const recu = await pedir(porta, '/api/defeitos/pedido/9092/decidir', { acao: 'recusar' });
      ok(recu.status === 200 && pg.tabela(T_PED).find((p) => p.id === 9092).estoque_operacao == null, '(PR #673 acerto, Codex) recusar o pendente solta a marca dele');
      pg.tabela(T_PED).push({ id: 9093, defeito_id: 219, tipo: 'descarte', status: 'pendente', sku: 'SKU-S', quantidade: 1, estoque_operacao: null });
      const depois = await decidir(9093);
      ok(depois.status === 200, '(PR #673 acerto) e o pedido seguinte da peca decide (' + depois.status + ')');
      /* sem a coluna: 503 com o SQL */
      pecas(206, 1);
      pg.ganchos.interceptar = ({ params }) => (params && params.get && params.get('solicitacao') != null ? { status: 400, corpo: { code: '42703', message: 'column ' + T_PED + '.solicitacao does not exist' } } : null);
      const sc = await criar(206, 'solicitacao-eeee1');
      pg.ganchos.interceptar = null;
      ok(sc.status === 503 && /2026-12-16-defeito-pedidos-solicitacao\.sql/.test(sc.json.erro) && peds(206).length === 0, 'sem a coluna no banco: 503 com o SQL, nenhum pedido');
    } finally { await new Promise((r) => srv.close(() => r())); await pg.parar(); }
  }
  console.log(falhas === 0 ? '\n=== TODOS OS CASOS PASSARAM' : '\n=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (o teste estourou): ' + (e && e.stack || e)); process.exit(1); });
