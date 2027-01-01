'use strict';
// 01/01/2027 — auditoria do GPT, GW01: "FULL MANUAL PODE MANDAR DEFEITO PARA POSICAO DE VENDA".
// A devolucao do FULL ja tem a NF do marketplace: o admin liga a nota ao card e lanca o estoque nela, escolhendo o deposito. A
// escolha ia so pra `estoque_deposito`; a triagem que responde ao WMS le `nf_devolucao_deposito`. Card aprovado + DEFEITOS = o
// WMS recebia "1 boa" e guardava a peca com defeito em posicao de venda.
// As rotas DE PRODUCAO, nas tres tabelas: o supabase-js de verdade contra o PostgREST falso e o Bling de mentira contando os POSTs.
// Marcador estavel: [DEPOSITO-GW01]. Roda com: node test/nf-devolucao-deposito-full.test.js
require('./_fonte-fabrica');
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const D = require('../lib/nf-devolucao-deposito');
const { compor } = require('../lib/triagem-da-devolucao');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
const C = D.COLUNA;
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const card = (id, nota, extra) => Object.assign({ id, tipo: 'aprovado', status: 'aprovado', produto_sku: 'PECA-1', produto_qtd: 1, nf_serie: '2', nf_devolucao_id_bling: nota, nf_devolucao_numero: '9' + nota,
  estoque_lancado_em: null, estoque_deposito: null, [C]: null }, extra || {});
const DEPS = [{ id: '8100', descricao: 'GERAL', padrao: true }, { id: '8200', descricao: 'DEFEITOS' }];

async function montar(tabela, cards) {
  const pg = await subirPostgrest({ tabelas: { [tabela]: cards } });
  const cx = { pg, posts: [], resposta: () => ({ ok: true, status: 200, data: {} }) };
  const aoLancar = async (url) => { cx.posts.push({ url, gravado: cx.doCard ? cx.card(cx.doCard)[C] : undefined }); const r = cx.resposta(); if (r instanceof Error) throw r; return r; };
  cx.card = (id) => pg.tabela(tabela).find((x) => x.id === id);
  cx.wms = (nota) => { const t = compor(pg.tabela(tabela))[nota]; return t.itens.reduce((s, i) => ({ boas: s.boas + i.boas, defeito: s.defeito + i.defeito }), { boas: 0, defeito: 0 }); };
  cx.dbc = createClient(pg.url, 'k', { auth: { persistSession: false } });
  const handlers = {};
  const app = { get() {}, post: (p, ...f) => { handlers[p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, { supabase: cx.dbc, requerAdmin() {}, adminOk: () => true, sleep: async () => {}, chamarBling: async (u, op) => (op && op.method === 'POST' ? aoLancar(u) : { ok: true, data: { data: [] } }),
    chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null, buscarNFePorId: async () => ({ ok: false }), buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [],
    tabelaDevolucoes: tabela, listarDepositos: async () => ({ ok: true, depositos: DEPS }) });
  const chamar = (fn, id, corpo) => new Promise((resolve, reject) => {
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { resolve({ status: this._s, corpo: o }); } };
    Promise.resolve(fn({ params: { id: String(id) }, body: corpo }, res)).catch(reject);
  });
  cx.full = (id, dep, extra) => { cx.doCard = id; return chamar(handlers['/api/admin/full-lancar-estoque/:id'], id, Object.assign({ idDeposito: dep }, extra || {})); };

  // a outra rota (da fabrica): o trecho de PRODUCAO, entre os marcadores dele, com o banco e o Bling daqui
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'app-AMB.js'), 'utf8');
  const ini = fonte.indexOf("router.post('/api/triagem/:id/lancar-estoque'"), fim = fonte.indexOf('/** NF de devolucao gerada no Bling', ini);
  if (!(ini >= 0 && fim > ini)) throw new Error('marcadores da rota /api/triagem/:id/lancar-estoque nao encontrados');
  let daFabrica = null;
  new Function('router', 'auth', 'db', 'bling', 'require', fonte.slice(ini, fim))({ post: (p, a, f) => { daFabrica = f; } }, {}, {
    obterTriagem: async (id) => ({ ok: true, registro: Object.assign({}, cx.card(Number(id))) }), cliente: () => cx.dbc, tabelas: { devolucoes: tabela },
    atualizarTriagem: async (id, campos) => { const r = await cx.dbc.from(tabela).update(campos).eq('id', id); return { ok: !r.error }; },
  }, { listarDepositos: async () => ({ ok: true, depositos: DEPS }), lancarEstoqueNf: async (n, d) => { const r = await aoLancar('/nfe/' + n + '/lancar-estoque/' + d); return r.ok ? { ok: true } : { ok: false, status: r.status, erro: 'recusou' }; } },
  (m) => require(path.join(__dirname, '..', 'amb-devolucoes', m)));
  cx.fabrica = (id, dep) => { cx.doCard = id; return chamar(daFabrica, id, { deposito_id: dep }); };
  return cx;
}
// falha so a gravacao do deposito da NF (ela filtra pela propria coluna; o resto do banco responde)
const falharDeposito = (cx, mensagem) => { cx.pg.ganchos.interceptar = (p) => (p.metodo === 'PATCH' && p.params.has(C) ? { status: 400, corpo: { message: mensagem } } : null); };

(async () => {
  for (const tabela of ['devolucoes', 'devolucoes_amb', 'devolucoes_girassol']) {
    console.log('\n── ' + tabela);
    for (const rota of ['full', 'fabrica']) {
      const nome = rota === 'full' ? 'full-lancar-estoque' : 'triagem/lancar-estoque';
      let m = await montar(tabela, [card(1, '501'), card(2, '502'), card(3, '503'), card(4, '504'), card(5, '505')]);
      // 1. o caso da ficha
      let r = await m[rota](1, '8200');
      ok(r.status === 200 && r.corpo.ok === true && m.card(1)[C] === '501:DEFEITOS' && m.card(1).estoque_deposito === 'DEFEITOS', '[DEPOSITO-GW01] ' + nome + ' em DEFEITOS: a decisao fica gravada na NOTA (' + m.card(1)[C] + ')');
      ok(JSON.stringify(m.wms('501')) === '{"boas":0,"defeito":1}', '[DEPOSITO-GW01]   e o WMS recebe a peca como DEFEITO (era 1 boa): ' + JSON.stringify(m.wms('501')));
      ok(m.posts.length === 1 && m.posts[0].gravado === '501:DEFEITOS', '  a decisao ja estava gravada quando o Bling foi chamado');
      // 2. Geral: como sempre
      r = await m[rota](2, '8100');
      ok(r.status === 200 && !r.corpo.aviso && m.card(2)[C] === '502:GERAL' && JSON.stringify(m.wms('502')) === '{"boas":1,"defeito":0}', '  em GERAL: a peca aprovada continua boa, sem aviso');
      // 3. nao gravou a decisao de DEFEITOS: nao lanca
      for (const [motivo, msg, diz] of [['erro', 'falha simulada', /falha simulada/], ['coluna ausente', "Could not find the '" + C + "' column of '" + tabela + "' in the schema cache", /2026-12-31-nf-devolucao-deposito\.sql/]]) {
        const antes = m.posts.length;
        falharDeposito(m, msg);
        r = await m[rota](3, '8200');
        m.pg.ganchos.interceptar = null;
        ok(r.status === 503 && r.corpo.ok === false && r.corpo.deposito_nao_registrado === true && m.posts.length === antes && m.card(3).estoque_lancado_em === null && diz.test(r.corpo.erro) && /NADA foi lancado/.test(r.corpo.erro),
          '[DEPOSITO-GW01]   decisao de DEFEITOS nao gravou (' + motivo + '): 503, NENHUM POST, o card volta livre');
      }
      r = await m[rota](3, '8200');
      ok(r.status === 200 && JSON.stringify(m.wms('503')) === '{"boas":0,"defeito":1}', '  e tentando de novo com o banco bom, lanca e fica como defeito');
      // 4. Geral sem gravar: o destino nao muda, entao lanca — e avisa
      falharDeposito(m, 'falha simulada');
      r = await m[rota](4, '8100');
      m.pg.ganchos.interceptar = null;
      ok(r.status === 200 && r.corpo.ok === true && /nao ficou registrado/.test(r.corpo.aviso || '') && JSON.stringify(m.wms('504')) === '{"boas":1,"defeito":0}', '  GERAL sem conseguir gravar: lanca (o destino e o mesmo) e diz no aviso');
      // 5. o Bling recusou com certeza × nao confirmou
      m.resposta = () => ({ ok: false, status: 400, error: { error: { message: 'nao' } } });
      r = await m[rota](5, '8200');
      if (rota === 'full') ok(r.status === 502 && m.card(5)[C] === null && m.card(5).estoque_lancado_em === null && m.card(5).estoque_deposito === null, '[DEPOSITO-GW01]   o Bling RECUSOU (400): a decisao e a reserva voltam ao que eram (nada entrou em DEFEITOS)');
      else ok(r.status === 502 && m.card(5)[C] === '505:DEFEITOS', '[DEPOSITO-GW01]   Codex #764: recusado, a rota SEM reserva nao recua (outro pedido pode ter lancado com a mesma decisao)');
      m.resposta = () => ({ ok: false, status: 504, error: { error: { message: 'timeout' } } });
      r = await m[rota](5, '8200');
      ok(r.status === 502 && m.card(5)[C] === '505:DEFEITOS', '[DEPOSITO-GW01]   o Bling NAO CONFIRMOU (504): a decisao FICA (ele pode ter lancado) — defeito, nunca boa');
      await m.pg.parar();

      // 6. a decisao e da nota: o card compartilhado, a nota trocada, e quem ja dizia outra coisa
      m = await montar(tabela, [card(1, '600'), card(2, '600', { produto_sku: 'PECA-2' }), card(3, '603', { [C]: '599:DEFEITOS' }), card(4, '604', { [C]: '604:GERAL' }), card(5, '605', { [C]: '605:DEFEITOS' }), card(6, '606', { [C]: '601:GERAL' })]);
      r = await m[rota](1, '8200');
      ok(r.status === 200 && JSON.stringify(m.wms('600')) === '{"boas":0,"defeito":2}', '[DEPOSITO-GW01]   dois cards na mesma nota: um lanca em DEFEITOS e a nota INTEIRA e defeito');
      r = await m[rota](3, '8100');
      ok(r.status === 200 && m.card(3)[C] === '603:GERAL' && JSON.stringify(m.wms('603')) === '{"boas":1,"defeito":0}', '  o card que trocou de nota: o DEFEITOS da nota antiga nao vale, e o deposito desta e gravado');
      r = await m[rota](4, '8200');
      ok(r.status === 200 && m.card(4)[C] === '604:DEFEITOS' && JSON.stringify(m.wms('604')) === '{"boas":0,"defeito":1}', '[DEPOSITO-GW01]   a nota dizia GERAL e o estoque entrou em DEFEITOS: aperta (vira defeito)');
      r = await m[rota](5, '8100');
      ok(r.status === 200 && m.card(5)[C] === '605:DEFEITOS' && /continua tratando as pecas dela como defeito/.test(r.corpo.aviso || ''), '[DEPOSITO-GW01]   a nota dizia DEFEITOS e lancaram em GERAL: NAO afrouxa sozinho, e avisa');
      m.resposta = () => ({ ok: false, status: 422, error: {} });
      r = await m[rota](6, '8200');
      ok(r.status === 502 && m.card(6)[C] === (rota === 'full' ? '601:GERAL' : '606:DEFEITOS'), '  recusado pelo Bling: ' + (rota === 'full' ? 'devolve exatamente o valor de antes (nao apaga)' : 'fica'));
      await m.pg.parar();
    }
    // 7. so na rota do FULL: a fila do Bling estourou (nada saiu) e a excecao sem resposta
    const m = await montar(tabela, [card(1, '701'), card(2, '702'), card(3, '703'), card(4, '704')]);
    m.resposta = () => Object.assign(new Error('fila cheia'), { filaEstourou: true });
    let r = await m.full(1, '8200');
    ok(r.status === 503 && m.card(1)[C] === null && m.card(1).estoque_lancado_em === null, '  fila do Bling cheia (nada saiu): a decisao e a reserva voltam');
    m.resposta = () => new Error('socket hang up');
    r = await m.full(2, '8200');
    ok(r.status === 502 && r.corpo.incerto === true && m.card(2)[C] === '702:DEFEITOS' && /^LANCANDO/.test(m.card(2).estoque_deposito), '  conexao caiu no meio (incerto): as duas marcas ficam');
    // 8. Codex #764: o "lancar mesmo assim" passa por cima de um lancamento em andamento e da certo; o primeiro e recusado DEPOIS
    let soltarA = null, entrouA = null; const chegou = new Promise((s) => { entrouA = s; });
    let vez = 0;
    m.resposta = () => { vez += 1; if (vez > 1) return { ok: true, status: 200, data: {} }; entrouA(); return new Promise((s) => { soltarA = () => s({ ok: false, status: 400, error: {} }); }); };
    const pa = m.full(3, '8200'); await chegou;
    const rb = await m.full(3, '8200', { forcar: true });
    soltarA(); const ra = await pa;
    ok(rb.status === 200 && ra.status === 502 && m.card(3)[C] === '703:DEFEITOS' && m.card(3).estoque_deposito === 'DEFEITOS' && JSON.stringify(m.wms('703')) === '{"boas":0,"defeito":1}',
      '[DEPOSITO-GW01] Codex #764: o recuo do lancamento recusado NAO apaga a decisao do que deu certo');
    // 9. a nota do card foi trocada (e ja com o deposito dela) enquanto o Bling recusava: o recuo nao passa por cima, e a reserva sai
    m.resposta = () => { Object.assign(m.card(4), { nf_devolucao_id_bling: '799', [C]: '799:GERAL' }); return { ok: false, status: 400, error: {} }; };
    r = await m.full(4, '8200');
    ok(r.status === 502 && m.card(4)[C] === '799:GERAL' && m.card(4).estoque_lancado_em === null, '  a nota trocou no meio: a decisao da nota nova fica, a reserva e devolvida');
    await m.pg.parar();
  }
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
