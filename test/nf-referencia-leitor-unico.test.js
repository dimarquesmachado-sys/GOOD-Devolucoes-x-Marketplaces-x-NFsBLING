'use strict';
// 02/01/2027 — auditoria do GPT, GX1: "DOIS LEITORES DA REFERÊNCIA À VENDA ORIGINAL DIVERGEM". Eram tres: o do FULL achava a <refNFe> com prefixo
// ou com xmlns na tag; o do vincular-com-prova e o do indice das notas de entrada nao, e "nao achei" virava "nao e" — com essa resposta o
// reconferir-vinculo DESFAZ um vinculo certo. Agora ha um leitor (lib/nf-referencias-xml.js) e quatro respostas.
// O leitor e as tres rotas DE PRODUCAO, com Bling, XML e banco falsos. As montagens sao as mesmas dos testes vincular-devolucao-com-prova e full-prova-fiscal.
const path = require('path');
process.env.ADMIN_KEY = process.env.ADMIN_KEY || 'chave-de-teste';
const { lerReferencias, conferirVenda, chavesReferenciadas } = require('../lib/nf-referencias-xml');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const CNPJ = '27548456000147', chave = (serie, n) => '352609' + CNPJ + '55' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
const CH_VENDA = chave(2, 49286), CH_OUTRA = chave(2, 60000), NAT = '15103';
const NS = 'http://www.portalfiscal.inf.br/nfe';
const FORMAS = { simples: (c) => '<refNFe>' + c + '</refNFe>', prefixo: (c) => '<nf:refNFe>' + c + '</nf:refNFe>', 'xmlns na tag': (c) => '<refNFe xmlns="' + NS + '">' + c + '</refNFe>' };
const nota = (refs) => '<nfeProc><NFe xmlns="' + NS + '" xmlns:nf="' + NS + '"><infNFe Id="NFe1"><ide><NFref>' + refs + '</NFref></ide><emit><CNPJ>' + CNPJ + '</CNPJ></emit></infNFe></NFe></nfeProc>';
const TODA_PREFIXADA = (c) => '<nf:NFe xmlns:nf="' + NS + '"><nf:infNFe Id="NFe1"><nf:ide><nf:NFref><nf:refNFe>' + c + '</nf:refNFe></nf:NFref></nf:ide><nf:emit><nf:CNPJ>' + CNPJ + '</nf:CNPJ></nf:emit></nf:infNFe></nf:NFe>';
const SEM = nota(''), CORTADA = nota(FORMAS.simples(CH_VENDA)).slice(0, 200), MEIO = nota('<refNFe>' + CH_OUTRA.slice(0, 20) + '</refNFe>');
function montar({ reg, paginas, detalhes, xmls, falharXml, depsExtra, falharPagina, erroLer, outrosCards }) {
  const handlers = {};
  const app = { get: (p, ...f) => { handlers['GET ' + p] = f[f.length - 1]; }, post: (p, ...f) => { handlers['POST ' + p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
  const gravado = {};
  const sb = { from: () => {
    const q = { select() { return q; }, eq() { return q; }, is() { return q; },
      neq() { return q; }, limit: async () => ({ data: outrosCards || [], error: null }),   // (A297) a consulta dos outros cards da mesma NF
      single: async () => (erroLer ? { data: null, error: { message: 'connection reset' } } : { data: reg, error: null }),
      update(o) {
        const cond = {}; const u = {
          eq(k, v) { cond[k] = v; return u; },
          select: async () => { if (cond.nf_devolucao_id_bling !== undefined && String(reg.nf_devolucao_id_bling) !== String(cond.nf_devolucao_id_bling)) return { data: [], error: null };
            Object.assign(gravado, o); return { data: [{ id: reg.id }], error: null }; },
          then(res) { Object.assign(gravado, o); return Promise.resolve({ error: null }).then(res); } };
        return u; } };
    return q; }, storage: { from: () => ({}) } };
  const chamarBling = async (url) => { const m = /pagina=(\d+)/.exec(url); const pg = m ? Number(m[1]) : 1; if (falharPagina === pg) return { ok: false, status: 429 }; return { ok: true, data: { data: paginas[pg - 1] || [] } }; };
  const buscarNFePorId = async (id) => (detalhes[id] ? { ok: true, data: { data: detalhes[id] } } : { ok: false, status: 404 });
  const deps = { supabase: sb, requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling, chamarML: async () => ({ ok: false }),
    buscarNFnoML: async () => null, buscarNFePorId, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [],
    tabelaDevolucoes: 'devolucoes_girassol', naturezaDevolucaoDaEmpresa: NAT, listarDepositos: async () => ({ ok: true, depositos: [] }), ...(depsExtra || {}) };
  const arq = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
  delete require.cache[require.resolve(arq)];
  require(arq)(app, deps);
  const fetchOrig = global.fetch;
  global.fetch = async (u) => { if (falharXml) throw new Error('timeout'); return { ok: true, text: async () => xmls[u] || '' }; };
  const chamar = (rota, req) => new Promise((resolve) => {
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { resolve({ status: this._s, corpo: o, gravado }); } };
    handlers[rota](req, res);
  });
  return { chamar, restaurar: () => { global.fetch = fetchOrig; }, gravado };
}
function cenario({ lista, detalhes, xmls, paginaSemLista, outrosCards }) {
  const handlers = {};
  const app = { get: (p, ...f) => { handlers['GET ' + p] = f[f.length - 1]; }, post: (p, ...f) => { handlers['POST ' + p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
  const reg = { id: 7, nf_chave: CH_VENDA, nf_serie: '2', nf_data_emissao: '2026-07-27T19:52:40-03:00', buyer_nome: 'Marcos Vieira Lima', produto_valor_unit: 897.9, produto_qtd: 1, produto_sku: 'PM1' };
  const gravado = {}; const lidos = [];
  const sb = { from: () => {
    const q = { select() { return q; }, eq() { return q; }, is() { return q; }, neq() { return q; }, limit: async () => ({ data: outrosCards || [], error: null }),   // (A297) a consulta dos outros cards da mesma NF
       single: async () => ({ data: reg, error: null }),
      update(o) { Object.assign(gravado, o); return { eq: async () => ({ error: null }) }; } };
    return q; }, storage: { from: () => ({}) } };
  const chamarBling = async (url) => {
    const pg = Number((/pagina=(\d+)/.exec(url) || [0, 1])[1]);
    if (paginaSemLista === pg) return { ok: true, status: 200, data: { aviso: 'sem a lista' } };
    return { ok: true, data: { data: pg === 1 ? lista : [] } };
  };
  const buscarNFePorId = async (id) => { lidos.push(String(id)); return detalhes[id] ? { ok: true, data: { data: detalhes[id] } } : { ok: false, status: 404 }; };
  const deps = { supabase: sb, requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling, chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null,
    buscarNFePorId, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_girassol',
    listarDepositos: async () => ({ ok: true, depositos: [] }) };
  delete require.cache[require.resolve(ARQ)];
  require(ARQ)(app, deps);
  const achar = () => new Promise((resolve) => {
    const fetchOrig = global.fetch;
    global.fetch = async (url) => {
      const x = (xmls || {})[url];
      if (x === 'cai' || x === undefined) throw new Error('rede');
      if (typeof x === 'object') return { ok: false, status: x.status, text: async () => '' };
      return { ok: true, status: 200, text: async () => x };
    };
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { global.fetch = fetchOrig; resolve({ status: this._s, corpo: o, gravado: Object.assign({}, gravado) }); } };
    handlers['POST /api/admin/full-vincular/:id']({ params: { id: '7' }, body: {} }, res);
  });
  return { achar, lidos };
}

const nfDev = (id) => ({ id, numero: '129100', naturezaOperacao: { id: NAT }, contato: { nome: 'Cliente Teste' }, valorNota: 29.9, dataEmissao: '2026-10-15 09:00', xml: 'x://1' });
const reg = { id: 132, nf_chave: CH_VENDA, nf_numero: '49286', buyer_nome: 'Cliente Teste', produto_valor_unit: 29.9, produto_qtd: 1, created_at: '2026-10-08T10:00:00Z', status: 'aprovado' };
async function vincular(xml) { const m = montar({ reg: { ...reg }, paginas: [[nfDev('D1')]], detalhes: { D1: nfDev('D1') }, xmls: { 'x://1': xml } }); const r = await m.chamar('POST /api/admin/vincular-devolucao-existente/:id', { params: { id: '132' }, body: {} }); m.restaurar(); return r; }
async function reconferir(xml) { const m = montar({ reg: { ...reg, status: 'concluido', nf_devolucao_id_bling: 'D1', nf_devolucao_numero: '129100' }, paginas: [[]], detalhes: { D1: nfDev('D1') }, xmls: { 'x://1': xml } }); const r = await m.chamar('GET /api/admin/reconferir-vinculo', { query: { ids: '132' } }); m.restaurar(); return { t: r.corpo.resultados[0].resultado, desfaz: !!r.corpo.confirmar_url }; }
async function noIndice(xml) {
  const de = (p) => (/^\/nfe\?/.test(p) ? { ok: true, status: 200, data: { data: /pagina=1&/.test(p) ? [{ id: 'A1', numero: '9001', dataEmissao: new Date().toISOString().slice(0, 10) + ' 10:00:00', situacao: 5, naturezaOperacao: { id: 777 }, contato: { nome: 'X' } }] : [] } } : { ok: true, status: 200, data: { data: { id: 'A1', xml: 'x://1', naturezaOperacao: { id: 777 } } } });
  const antes = global.fetch; global.fetch = async () => ({ ok: true, status: 200, text: async () => xml });
  const n = require('../amb-devolucoes/lib-AMB/nf-entrada-AMB').criar({ PREFIXO_ENV: 'TESTE_', clienteBling: { chamarBling: async (p) => de(p) }, fiscal: { naturezasDevolucaoIds: () => '777' } });
  await n.construirIndice(); for (let i = 0; i < 40 && n.statusIndice().devolucoes.provando; i++) await new Promise((r) => setTimeout(r, 50));
  global.fetch = antes; const st = n.statusIndice().devolucoes; return { emitida: n.jaEmitida({ nfVenda: '49286', serieVenda: '2' }).emitida, provadas: st.provadas };
}
const doFull = (xml) => { const d = { id: 'A', numero: '700', serie: '2', chaveAcesso: chave(2, 700), dataEmissao: '2026-08-25', contato: { nome: 'Outro' }, valorNota: 897.9, itens: [{ codigo: 'PM1' }], xml: 'http://xml/A' }; return cenario({ lista: [d], detalhes: { A: d }, xmls: { 'http://xml/A': xml } }).achar(); };

(async () => {
  // ── o leitor ──
  for (const [n, f] of Object.entries(FORMAS)) {
    ok(conferirVenda(nota(f(CH_VENDA)), CH_VENDA).resposta === 'cita', '[GX1] tag ' + n + ': cita a venda');
    ok(conferirVenda(nota(f(CH_OUTRA)), CH_VENDA).resposta === 'outra', '[GX1] tag ' + n + ': cita OUTRA venda');
  }
  ok(conferirVenda(TODA_PREFIXADA(CH_VENDA), CH_VENDA).resposta === 'cita' && lerReferencias(TODA_PREFIXADA(CH_VENDA)).emitente === CNPJ, '[GX1] a nota inteira com prefixo: cita, e o emitente sai');
  ok(conferirVenda(nota(FORMAS.simples(CH_OUTRA) + FORMAS.prefixo(CH_VENDA)), CH_VENDA).resposta === 'cita', '  duas referencias em formas diferentes: acha a certa');
  ok(conferirVenda(SEM, CH_VENDA).resposta === 'sem_referencia', '⚠️ [GX1] nota inteira sem referencia: nao e "outra"');
  for (const [n, x] of [['cortada', CORTADA], ['referencia pela metade', MEIO], ['pagina de erro', '<html>502</html>'], ['so o fim da nota', nota(FORMAS.simples(CH_OUTRA)).replace('<infNFe Id="NFe1">', '')], ['vazia', ''], ['nula', null], ['so a chave mascarada', nota('<refNFeSig>' + CH_OUTRA + '</refNFeSig>')], ['uma lida e outra pela metade', nota(FORMAS.simples(CH_OUTRA) + '<refNFe>35</refNFe>')]])
    ok(conferirVenda(x, CH_VENDA).resposta === 'ilegivel', '⚠️ [GX1] ' + n + ': ilegivel, nunca "nao e"');
  ok(conferirVenda(nota(FORMAS.simples(CH_VENDA)), '').resposta === 'ilegivel', '  sem a chave da venda nao ha o que responder');
  ok(conferirVenda(nota(FORMAS.simples(CH_OUTRA) + '<!-- ' + FORMAS.simples(CH_VENDA) + ' -->'), CH_VENDA).resposta === 'outra', '  referencia dentro de comentario nao conta');
  ok(conferirVenda(nota(FORMAS.simples('35261212ABC34501DE3555001000000007100000001' + '9')), CH_VENDA).resposta === 'outra', '  chave de CNPJ com letras: lida, e de outra venda');
  ok(JSON.stringify(chavesReferenciadas(nota(FORMAS.simples(CH_OUTRA) + FORMAS.prefixo(CH_OUTRA)))) === JSON.stringify([CH_OUTRA]), '  sem repetir');

  // ── as rotas de producao ──
  for (const [n, f] of Object.entries(FORMAS)) {
    const x = nota(f(CH_VENDA)), v = await vincular(x), r = await reconferir(x), i = await noIndice(x), c = await doFull(x);
    ok(v.corpo.ok && v.gravado.nf_devolucao_numero === '129100', '⚠️ [GX1] ' + n + ': o vincular-com-prova liga');
    ok(/VINCULO CERTO/.test(r.t) && !r.desfaz, '⚠️ [GX1] ' + n + ': o reconferir diz CERTO (com prefixo ou xmlns oferecia DESFAZER um vinculo certo)');
    ok(i.emitida === true, '⚠️ [GX1] ' + n + ': o indice reconhece a venda ja devolvida');
    ok(c.status === 200 && c.gravado.nf_devolucao_id_bling === 'A', '  ' + n + ': o Achar do FULL, como ja era');
    const o = await reconferir(nota(f(CH_OUTRA))); ok(/VINCULO ERRADO/.test(o.t) && o.desfaz, '  ' + n + ', de outra venda: continua oferecendo desfazer');
  }
  let r = await reconferir(SEM); ok(!r.desfaz && /NAO cita nota de venda nenhuma/.test(r.t), '⚠️ [GX1] devolucao sem referencia: nao oferece desfazer, e diz por que');
  for (const [n, x] of [['cortada', CORTADA], ['referencia pela metade', MEIO]]) {
    r = await reconferir(x); ok(!r.desfaz && /nao deu pra conferir/.test(r.t), '⚠️ [GX1] ' + n + ': o reconferir nao mexe');
    const v = await vincular(x); ok(v.status === 503 && !('nf_devolucao_numero' in v.gravado), '⚠️ [GX1] ' + n + ': a candidata nao e descartada (503, tente de novo)');
    const i = await noIndice(x); ok(!i.emitida && i.provadas === 0, '⚠️ [GX1] ' + n + ': o indice tenta de novo depois');
  }
  // no FULL a referencia lida inteira ja prova que e a nossa, mesmo com o resto cortado; o que nao prova nada nao liga pelos sinais fracos (SKU + valor)
  let c = await doFull(CORTADA); ok(CORTADA.includes(CH_VENDA) && c.status === 200, '  FULL, cortada depois da nossa referencia: prova, como era');
  for (const [n, x] of [['pela metade', MEIO], ['cortada depois de citar outra venda', nota(FORMAS.simples(CH_OUTRA)).slice(0, 200)]]) { c = await doFull(x); ok(c.status === 503 && !('nf_devolucao_id_bling' in c.gravado), '⚠️ [GX1] FULL, ' + n + ': nao liga nem descarta, pede pra tentar de novo (' + c.status + ')'); }
  const v = await vincular(SEM); ok(v.status === 404 && !('nf_devolucao_numero' in v.gravado), '  sem referencia: nao liga, e a busca termina (404, nao fica em "tente de novo")');
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ==='); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
