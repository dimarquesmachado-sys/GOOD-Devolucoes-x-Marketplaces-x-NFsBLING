'use strict';
// 16/12/2026 — auditoria do Codex A286, A287, A288 (item V2 da conferencia): a ENTRADA DE ESTOQUE da peca recuperada, pelo
// protocolo real (supabase-js falando com test/_postgrest-falso.js, as rotas num express de verdade) e um Bling falso que
// responde por URL e conta os POSTs em /estoques. Nas 3 fichas (good, ambtotal, girassol):
//   A286 — a quantidade que o admin CONFIRMOU (5 → 2 e 2 → 5) vale sozinha, sem SKU corrigido: o pedido, o historico e o
//          unico POST levam ela; e o relancamento depois de uma recusa tambem;
//   A287 — so a recusa por cota (429) e repetida: 503 "Falha na requisicao", 408 e queda de rede = UM POST, incerto;
//   A288 — erro de busca nao e "nao achei": a busca exata que falha, a lista cheia demais, o candidato do EAN com outro EAN
//          no cadastro, o cadastro que nao responde — nenhum POST; o EAN conferido no cadastro passa.
// Roda com: node test/defeitos-recuperacao-v2.test.js
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { obterEmpresa } = require('../lib/empresas');
const registrar = require('../lib/defeitos-ciclo');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const CHAVES = ['good', 'ambtotal', 'girassol'];

function pedir(porta, caminho, corpo) {
  return new Promise((resolve, reject) => {
    const dados = JSON.stringify(corpo || {});
    const req = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: 'POST', headers: { 'x-papel': 'admin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) } }, (res) => {
      let c = ''; res.on('data', (x) => { c += x; }); res.on('end', () => { let j = null; try { j = JSON.parse(c); } catch (e) { j = null; } resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', reject); req.write(dados); req.end();
  });
}

// o Bling falso: `estado.get(url)` responde as leituras; `estado.post()` a entrada (cada POST anotado com o corpo)
function blingFalso() {
  const estado = { posts: [], get: null, post: null };
  const chamar = async (url, opcoes = {}) => {
    if ((opcoes.method || 'GET') === 'GET') return estado.get(url);
    estado.posts.push(opcoes.data);
    return estado.post(estado.posts.length);
  };
  return { estado, chamar };
}
const lista = (itens) => ({ ok: true, status: 200, data: { data: itens } });
const PADRAO_GET = (url) => (/produtos\?codigo=/.test(url) ? lista([{ id: 777, codigo: 'SKU-V2' }]) : /produtos\/\d+$/.test(url) ? { ok: true, data: { data: { id: 777, codigo: 'SKU-V2' } } } : lista([]));
const CONFIRMA = () => ({ ok: true, status: 201, data: { data: { id: 9001 } } });

async function montar(chave, pg) {
  const ficha = obterEmpresa(chave);
  const app = express(); app.use(express.json());
  const requerLogin = (req, res, next) => { req.usuario = 'teste-' + chave; req.tipoUsuario = req.headers['x-papel'] || 'estoquista'; next(); };
  const bling = blingFalso();
  registrar(app, {
    supabase: createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false } }),
    requerLogin, adminOk: () => false, chamarBling: bling.chamar,
    DEPOSITO_GERAL: '8100', modelo: { ...ficha.defeitos, tabelas: ficha.tabelas }, rotulo: ficha.nome,
  });
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const T_PED = 'defeito_pedidos' + ficha.tabelas.devolucoes.slice('devolucoes'.length);
  return { porta: srv.address().port, bling, T_PED, T_DEV: ficha.tabelas.devolucoes, T_COM: 'defeito_comentarios' + ficha.tabelas.devolucoes.slice('devolucoes'.length), fechar: () => new Promise((r) => srv.close(() => r())) };
}

(async () => {
  for (const [i, chave] of CHAVES.entries()) {
    const pg = await subirPostgrest();
    const e = await montar(chave, pg);
    console.log('\n── ' + chave);
    let proximo = 1;
    const novoPedido = (qtd, sku) => {
      const id = proximo++;
      pg.tabela(e.T_DEV).push({ id: 100 + id, tipo: 'problema', status: 'problema', produto_sku: sku || 'SKU-V2', defeito_qtd: 10, estado_atual: null });   /* (A289: as unidades da peca) */
      pg.tabela(e.T_PED).push({ id, defeito_id: 100 + id, tipo: 'recuperado', status: 'pendente', sku: sku || 'SKU-V2', quantidade: qtd || 1, estoque_operacao: null });
      return id;
    };
    const decidir = (id, corpo) => pedir(e.porta, `/api/defeitos/pedido/${id}/decidir`, Object.assign({ acao: 'autorizar' }, corpo || {}));
    const relancar = (id, corpo) => pedir(e.porta, `/api/defeitos/pedido/${id}/lancar-estoque`, corpo);
    const linha = (id) => pg.tabela(e.T_PED).find((p) => p.id === id);
    const st = e.bling.estado;
    const zera = (get, post) => { st.posts.length = 0; st.get = get || PADRAO_GET; st.post = post || CONFIRMA; };
    try {
      /* ═══ A286 ═══ */
      zera();
      let id = novoPedido(5);
      let r = await decidir(id, { quantidade: '2' });
      ok(r.status === 200 && st.posts.length === 1 && st.posts[0].quantidade === 2, 'A286: pedido de 5, admin confirmou 2 (sem SKU): o POST leva 2 (' + (st.posts[0] && st.posts[0].quantidade) + ')');
      ok(linha(id).estoque_qtd === 2 && linha(id).quantidade === 2, 'A286: o pedido fica com 2 (estoque_qtd e quantidade)');
      ok(pg.tabela(e.T_COM).some((c) => c.defeito_id === 100 + id && /lancado 2 no estoque/.test(c.texto)), 'A286: o historico diz 2');
      zera(); id = novoPedido(2);
      r = await decidir(id, { quantidade: 5 });
      ok(st.posts.length === 1 && st.posts[0].quantidade === 5, 'A286: de 2 pra 5 tambem');
      zera(PADRAO_GET, () => ({ ok: false, status: 422, data: { error: { message: 'deposito invalido' } } })); id = novoPedido(5);
      r = await decidir(id, { quantidade: 2 });
      zera();
      r = await relancar(id);
      ok(r.status === 200 && st.posts.length === 1 && st.posts[0].quantidade === 2, 'A286: o relancamento depois da recusa leva os 2 confirmados (' + (st.posts[0] && st.posts[0].quantidade) + ')');
      zera(); id = novoPedido(4);
      r = await decidir(id);
      ok(st.posts.length === 1 && st.posts[0].quantidade === 4 && linha(id).quantidade === 4, 'sem quantidade na decisao: a do pedido (4)');

      /* ═══ A287 ═══ */
      for (const [rot, resposta] of [['503 "Falha na requisicao"', { ok: false, status: 503, error: { error: { message: 'Falha na requisição' } } }], ['408', { ok: false, status: 408, error: {} }], ['sem status', { ok: false, error: { message: 'requisicao abortada' } }]]) {
        zera(PADRAO_GET, () => resposta); id = novoPedido(1);
        r = await decidir(id);
        const est = (r.json && r.json.pedido && r.json.pedido.estoque_bling) || {};
        ok(st.posts.length === 1 && est.incerto === true && /^LANCANDO /.test(linha(id).estoque_operacao), 'A287: ' + rot + ': UM POST, incerto, a reserva fica (' + st.posts.length + ')');
      }
      zera(PADRAO_GET, () => ({ ok: false, status: 400, error: { error: { message: 'limite de requisicoes por dia' } } })); id = novoPedido(1);
      r = await decidir(id);
      ok(st.posts.length === 1, 'A287: 400 com texto de "limite" nao e 429: UM POST');
      if (i === 0) {
        zera(PADRAO_GET, (n) => (n === 1 ? { ok: false, status: 429, error: {} } : CONFIRMA())); id = novoPedido(1);
        r = await decidir(id);
        ok(st.posts.length === 2 && linha(id).status === 'concluido', 'A287: o 429 (recusa comprovada por cota) segue repetindo: 2 POSTs, concluido');
      }

      /* ═══ A288 ═══ */
      const EAN = '7891234567890';
      const B = { id: 555, codigo: 'OUTRO-B' };
      const casos = [
        ['a busca exata falhou (503) e o EAN acharia outro', (u) => (/codigo=/.test(u) ? { ok: false, status: 503 } : /gtin=/.test(u) ? lista([B]) : { ok: true, data: { data: Object.assign({ gtin: EAN }, B) } })],
        ['o candidato do EAN tem outro EAN no cadastro', (u) => (/codigo=/.test(u) ? lista([]) : /gtin=/.test(u) ? lista([B]) : { ok: true, data: { data: Object.assign({ gtin: '7890000000001' }, B) } })],
        ['o cadastro do candidato nao respondeu', (u) => (/codigo=/.test(u) ? lista([]) : /gtin=/.test(u) ? lista([B]) : { ok: false, status: 503 })],
        ['a busca pelo EAN falhou', (u) => (/codigo=/.test(u) ? lista([]) : { ok: false, status: 500 })],
        ['a lista exata veio cheia (100) sem o codigo', (u) => (/codigo=/.test(u) ? lista(Array.from({ length: 100 }, (_, k) => ({ id: k + 1, codigo: EAN + '-' + k }))) : /gtin=/.test(u) ? lista([B]) : { ok: true, data: { data: Object.assign({ gtin: EAN }, B) } })],
        ['dois produtos pro mesmo EAN', (u) => (/codigo=/.test(u) ? lista([]) : /gtin=/.test(u) ? lista([B, { id: 556, codigo: 'OUTRO-C' }]) : { ok: true, data: { data: B } })],
      ];
      const INCONCLUSIVOS = { 'a busca exata falhou (503) e o EAN acharia outro': 1, 'o cadastro do candidato nao respondeu': 1, 'a busca pelo EAN falhou': 1, 'a lista exata veio cheia (100) sem o codigo': 1 };
      for (const [rot, get] of casos) {
        zera(get); id = novoPedido(1, EAN);
        r = await decidir(id);
        const estI = (r.json && r.json.pedido && r.json.pedido.estoque_bling) || {};
        if (INCONCLUSIVOS[rot]) ok(estI.inconclusivo === true && estI.naoAplicou === true, 'A288: ' + rot + ': a resposta diz inconclusivo (' + JSON.stringify(estI.erro || '').slice(0, 60) + ')');
        ok(st.posts.length === 0 && linha(id).estoque_operacao == null && linha(id).status === 'autorizado', 'A288: ' + rot + ': nenhum POST, nada reservado, a pendencia fica (' + st.posts.length + ', ' + linha(id).status + ')');
      }
      zera((u) => (/codigo=/.test(u) ? lista([]) : /gtin=/.test(u) ? lista([B]) : { ok: true, data: { data: Object.assign({ gtin: '0' + EAN }, B) } })); id = novoPedido(1, EAN);
      r = await decidir(id);
      ok(st.posts.length === 1 && st.posts[0].produto.id === 555, 'A288: o EAN conferido no cadastro (zeros a esquerda iguais) passa: o POST vai pro produto do EAN');
    } finally {
      await e.fechar(); await pg.parar();
    }
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (o teste estourou): ' + (e && e.stack || e)); process.exit(1); });
