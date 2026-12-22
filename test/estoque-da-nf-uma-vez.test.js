'use strict';
// 22/12/2026 — auditoria do Codex A297: "A MESMA NF PODE COMANDAR DOIS LANCAMENTOS DE ESTOQUE EM CARTOES IRMAOS".
// A devolucao dividida vira dois cards (o bom e o com problema) com a MESMA NF de devolucao. A trava do lancamento era por
// card, e o POST do Bling lanca a nota INTEIRA: cada card mandava o seu e o estoque entrava em dobro.
// O teste da ficha, nas tres tabelas (GOOD, AMB, Girassol): a rota DE PRODUCAO, o supabase-js de verdade contra o
// PostgREST falso e o Bling de mentira contando os POSTs.
// Marcador estavel: [ESTOQUE-A297]. Roda com: node test/estoque-da-nf-uma-vez.test.js
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const cardsDe = () => [
  { id: 1, nf_serie: '2', nf_devolucao_id_bling: '5000', nf_devolucao_numero: '52011', estoque_lancado_em: null, estoque_deposito: null },   // o bom
  { id: 2, nf_serie: '2', nf_devolucao_id_bling: '5000', nf_devolucao_numero: '52011', estoque_lancado_em: null, estoque_deposito: null },   // o com problema (irmao: a MESMA nota)
  { id: 3, nf_serie: '2', nf_devolucao_id_bling: '6000', nf_devolucao_numero: '52099', estoque_lancado_em: null, estoque_deposito: null },   // outra nota
];

async function montar(tabela) {
  const pg = await subirPostgrest({ tabelas: { [tabela]: cardsDe() } });
  const posts = []; let blingDemora = 0;
  const handlers = {};
  const app = { get() {}, post: (p, ...f) => { handlers[p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
  const chamarBling = async (url, op) => { if (op && op.method === 'POST') { posts.push(url); if (blingDemora) await new Promise((r) => setTimeout(r, blingDemora)); return { ok: true, status: 200, data: {} }; } return { ok: true, data: { data: [] } }; };
  const deps = { supabase: createClient(pg.url, 'k', { auth: { persistSession: false } }), requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling,
    chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null, buscarNFePorId: async () => ({ ok: false }), buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [],
    tabelaDevolucoes: tabela, listarDepositos: async () => ({ ok: true, depositos: [{ id: '8100', descricao: 'GERAL', padrao: true }, { id: '8200', descricao: 'DEFEITOS' }] }) };
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, deps);
  const lancar = (id, corpo) => new Promise((resolve) => {
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { resolve({ status: this._s, corpo: o }); } };
    handlers['/api/admin/full-lancar-estoque/:id']({ params: { id: String(id) }, body: Object.assign({ idDeposito: '8100' }, corpo || {}) }, res);
  });
  return { pg, posts, lancar, card: (id) => pg.tabela(tabela).find((x) => x.id === id), demorar: (ms) => { blingDemora = ms; } };
}

(async () => {
  for (const tabela of ['devolucoes', 'devolucoes_amb', 'devolucoes_girassol']) {
    console.log('\n── ' + tabela);
    // 1. um depois do outro
    let m = await montar(tabela);
    const a = await m.lancar(1);
    ok(a.status === 200 && a.corpo.ok === true && m.posts.length === 1 && m.card(1).estoque_deposito === 'GERAL', 'o card 1 lanca o estoque da NF 52011 (1 POST)');
    const b = await m.lancar(2, { idDeposito: '8200' });
    ok(b.status === 409 && b.corpo.ja_lancado === true && b.corpo.por_outro_card === '1' && m.posts.length === 1,
      '[ESTOQUE-A297] o card irmao (a MESMA nota) NAO lanca de novo: 409, nenhum POST novo (eram 2 POSTs identicos): ' + b.status + ', ' + m.posts.length + ' POST');
    ok(/nota INTEIRA/.test(b.corpo.erro) && /card #1/.test(b.corpo.erro) && /GERAL/.test(b.corpo.erro) && /dobraria/.test(b.corpo.erro), '  e diz quem lancou, onde, e por que nao: ' + String(b.corpo.erro).slice(0, 120));
    ok(m.card(2).estoque_lancado_em === null && m.card(2).estoque_deposito === null && b.corpo.reserva_presa === false, '[ESTOQUE-A297] a reserva do card irmao e devolvida (nao fica "em andamento")');
    const c = await m.lancar(3);
    ok(c.status === 200 && m.posts.length === 2 && /\/nfe\/6000\//.test(m.posts[1]), 'card de OUTRA nota: lanca normalmente');
    const f = await m.lancar(2, { idDeposito: '8200', forcar: true });
    ok(f.status === 200 && m.posts.length === 3, '  forcar:true (a decisao consciente, depois de conferir no Bling) continua passando');
    await m.pg.parar();

    // 2. os dois ao mesmo tempo: nunca dois POSTs
    m = await montar(tabela); m.demorar(60);
    const [x, y] = await Promise.all([m.lancar(1), m.lancar(2)]);
    ok(m.posts.length <= 1 && [x, y].filter((r) => r.status === 200).length === m.posts.length,
      '[ESTOQUE-A297] os dois cards irmaos ao mesmo tempo: no maximo UM POST (' + m.posts.length + '; respostas ' + x.status + '/' + y.status + ')');
    // (Codex #699) quem recuou por causa da RESERVA do irmao nao diz "ja lancado" (o painel marcaria "Estoque ja lancado ✓"
    // sem estoque nenhum): diz "tente de novo"
    const recuaram = [x, y].filter((r) => r.status === 409);
    if (m.posts.length === 0) ok(recuaram.length === 2 && recuaram.every((r) => r.corpo.ja_lancado === undefined && r.corpo.em_andamento === undefined && r.corpo.tente_de_novo === true && /tente de novo/.test(r.corpo.erro) && /NADA foi lancado/.test(r.corpo.erro)),
      '[ESTOQUE-A297] Codex #699: os dois recuaram sem POST — a resposta e "tente de novo", NAO "ja lancado" (o painel deixa a janela aberta)');
    m.demorar(0);
    if (m.posts.length === 0) { const z = await m.lancar(1); ok(z.status === 200 && m.posts.length === 1 && !m.card(2).estoque_lancado_em, '  (os dois recuaram) tentando de novo, um lanca: 1 POST'); }
    else ok([m.card(1), m.card(2)].filter((k) => k.estoque_lancado_em).length === 1, '  e so um dos dois cards fica marcado como lancado');
    await m.pg.parar();

    // 2b. (Codex #699) o irmao com a reserva EM ANDAMENTO (parado no meio): este card nao lanca e nao e dado por lancado
    m = await montar(tabela);
    Object.assign(m.card(2), { estoque_lancado_em: '2026-12-22T10:00:00Z', estoque_deposito: 'LANCANDO abc1' });
    const w = await m.lancar(1);
    ok(w.status === 409 && w.corpo.ja_lancado === undefined && w.corpo.tente_de_novo === true && w.corpo.outro_card_lancando === '2' && m.posts.length === 0 && m.card(1).estoque_lancado_em === null && /card #2/.test(w.corpo.erro),
      '[ESTOQUE-A297] Codex #699: irmao com lancamento em andamento — este nao lanca, nao e "ja lancado" e a mensagem manda conferir pelo card #2');
    Object.assign(m.card(2), { estoque_deposito: 'DEFEITOS' });   // o irmao concluiu
    const w2 = await m.lancar(1);
    ok(w2.status === 409 && w2.corpo.ja_lancado === true && w2.corpo.por_outro_card === '2' && m.posts.length === 0, '  e com o irmao CONCLUIDO, ai sim "ja lancado" pelo card #2');
    await m.pg.parar();

    // 3. sem conseguir conferir os irmaos: nao lanca, e devolve a reserva
    m = await montar(tabela);
    m.pg.ganchos.interceptar = (p) => (p.metodo === 'GET' && p.tabela === tabela && /neq/.test(String(p.query || '')) ? { status: 500, corpo: { message: 'statement timeout' } } : null);
    const s = await m.lancar(1);
    m.pg.ganchos.interceptar = null;
    ok(s.status === 503 && m.posts.length === 0 && m.card(1).estoque_lancado_em === null && /NADA foi lancado/.test(s.corpo.erro), '[ESTOQUE-A297] sem conseguir conferir os outros cards da nota: 503, nenhum POST, reserva devolvida (' + s.status + ')');
    await m.pg.parar();
  }
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
