'use strict';
// 22/12/2026 — auditoria do Codex A294 e A295, o "Achar devolucao no Bling" do FULL (a mesma rota do botao e da varredura
// automatica; a fabrica — AMB/Girassol — e a GOOD montam a mesma peca).
//   A294 "O FULL pode vincular automaticamente uma NF cujo XML indica outra venda": mesmo SKU e mesmo preco davam 5
//        pontos; o XML citando OUTRA venda nao tirava a nota da disputa, e em empate vencia a primeira da fila.
//   A295 "Busca FULL incompleta ainda aceita candidata fraca ou declara ausencia": HTTP 200 sem a lista virava fim normal,
//        XML com HTTP de erro nao marcava falha, e a candidata cortada pelo limite de 15 nao entrava na conta.
// Roda a rota DE PRODUCAO com Bling, XML e banco falsos. Marcador estavel: [FULL-PROVA]. node test/full-prova-fiscal.test.js
const path = require('path');
const ARQ = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
const { chavesReferenciadas } = require('../lib/nf-referencias-xml');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const chave = (serie, n) => '3526082754845600014755' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
const CH_VENDA = chave(2, 49286);
const CH_OUTRA = chave(2, 60000);
const xmlRef = (...chs) => '<nfeProc><NFe><infNFe><ide><NFref>' + chs.map((c) => '<refNFe>' + c + '</refNFe>').join('</NFref><NFref>') + '</NFref></ide></infNFe></NFe></nfeProc>';

// xmls: { url: texto | { status } | 'cai' }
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
// uma nota de entrada da serie 2, com o mesmo SKU e o mesmo valor do card (as duas "semelhancas" da ficha)
const nota = (id, n, extra) => Object.assign({ id, numero: String(n), serie: '2', chaveAcesso: chave(2, n), dataEmissao: '2026-08-25', contato: { nome: 'Outro Cliente' }, valorNota: 897.9, itens: [{ codigo: 'PM1' }], xml: 'http://xml/' + id }, extra || {});
const naLista = (d) => ({ id: d.id, numero: d.numero, dataEmissao: d.dataEmissao, contato: d.contato, valorNota: d.valorNota, chaveAcesso: d.chaveAcesso });
const montar = (notas, xmls, extra) => cenario(Object.assign({ lista: notas.map(naLista), detalhes: Object.fromEntries(notas.map((d) => [d.id, d])), xmls }, extra || {}));

(async () => {
  // ═══ a leitura estruturada ═══
  ok(JSON.stringify(chavesReferenciadas(xmlRef(CH_VENDA, CH_OUTRA, CH_VENDA))) === JSON.stringify([CH_VENDA, CH_OUTRA]), 'as chaves referenciadas saem das tags <refNFe>, sem repetir');
  ok(chavesReferenciadas('<ns2:refNFe>' + CH_OUTRA + '</ns2:refNFe>').length === 1 && chavesReferenciadas('<chNFe>' + CH_OUTRA + '</chNFe><infCpl>ref ' + CH_VENDA + '</infCpl>').length === 0 && chavesReferenciadas(null).length === 0,
    '  com prefixo de namespace vale; a chave da PROPRIA nota (<chNFe>) e o texto livre nao sao referencia');

  // ═══ A294 ═══
  // o teste da ficha: duas candidatas da serie certa, mesmo preco e produto, as duas com o XML citando OUTRA venda
  for (const ordem of ['A,B', 'B,A']) {
    const A = nota('A', 50001), B = nota('B', 50002, { dataEmissao: '2026-08-26' });
    const c = montar(ordem === 'A,B' ? [A, B] : [B, A], { 'http://xml/A': xmlRef(CH_OUTRA), 'http://xml/B': xmlRef(chave(2, 60001)) });
    const r = await c.achar();
    ok(r.status === 404 && !r.gravado.nf_devolucao_id_bling && /OUTRA venda/.test(r.corpo.diag.dica),
      '[FULL-PROVA] A294 (' + ordem + '): duas notas de mesmo SKU e valor cujo XML cita OUTRA venda — nenhuma e vinculada (era a primeira da fila): ' + r.status);
  }
  // a nota certa (o XML cita a venda do card) ganha da alheia, em qualquer ordem
  for (const ordem of ['certa,alheia', 'alheia,certa']) {
    const C = nota('C', 50010, { contato: { nome: 'Zed' } }), X = nota('X', 50011, { contato: { nome: 'Marcos Vieira Lima' }, dataEmissao: '2026-08-27' });
    const c = montar(ordem === 'certa,alheia' ? [C, X] : [X, C], { 'http://xml/C': xmlRef(CH_VENDA), 'http://xml/X': xmlRef(CH_OUTRA) });
    const r = await c.achar();
    ok(r.status === 200 && r.gravado.nf_devolucao_id_bling === 'C' && r.corpo.casou_por.includes('XML referencia a NF de venda'),
      '[FULL-PROVA] A294 (' + ordem + '): vincula a que cita a venda do card — nao a de nome igual que cita outra: ' + r.status + ' ' + r.gravado.nf_devolucao_id_bling);
  }
  // empate sem prova: duas parecidas (mesmo SKU e valor, XML sem referencia) — fica pra conferencia, nas duas ordens
  for (const ordem of ['A,B', 'B,A']) {
    const A = nota('A', 50020), B = nota('B', 50021, { dataEmissao: '2026-08-26' });
    const c = montar(ordem === 'A,B' ? [A, B] : [B, A], { 'http://xml/A': '<NFe><infNFe></infNFe></NFe>', 'http://xml/B': '<NFe><infNFe></infNFe></NFe>' });
    const r = await c.achar();
    ok(r.status === 409 && r.corpo.conferir === true && !r.gravado.nf_devolucao_id_bling && r.corpo.parecidas.map((x) => x.numero).sort().join() === '50020,50021' && /NAO vinculei/.test(r.corpo.erro) && /50020/.test(r.corpo.erro),
      '[FULL-PROVA] A294 (' + ordem + '): duas parecidas sem prova — decisao EM ABERTO (409 conferir, com os numeros), nada gravado: ' + r.status);
  }
  // duas notas citando a MESMA venda: tambem nao escolhe sozinho
  {
    const A = nota('A', 50030), B = nota('B', 50031);   // (com SKU e valor: 11 pontos cada — o atalho antigo parava na 1a)
    const r = await montar([A, B], { 'http://xml/A': xmlRef(CH_VENDA), 'http://xml/B': xmlRef(CH_VENDA) }).achar();
    ok(r.status === 409 && r.corpo.conferir === true && !r.gravado.nf_devolucao_id_bling && /todas citam a NF de venda/.test(r.corpo.erro), '[FULL-PROVA] A294: duas notas citando a mesma venda — conferencia, nao a primeira: ' + r.status);
  }
  // uma so parecida, busca completa, XML lido e sem referencia: vincula, como era
  {
    const A = nota('A', 50040);
    const r = await montar([A], { 'http://xml/A': '<NFe><infNFe></infNFe></NFe>' }).achar();
    ok(r.status === 200 && r.gravado.nf_devolucao_id_bling === 'A', 'uma so parecida (SKU + valor), busca completa: vincula, como era (' + r.status + ')');
  }
  // sem a tag estruturada, a chave no texto continua sendo prova
  {
    const A = nota('A', 50045, { valorNota: 1, itens: [] , contato: { nome: 'Marcos Vieira Lima' } });
    const r = await montar([A], { 'http://xml/A': '<infCpl>Devolucao ref. NF ' + CH_VENDA + '</infCpl>' }).achar();
    ok(r.status === 200 && r.gravado.nf_devolucao_id_bling === 'A', '  XML sem <refNFe> mas com a chave da venda no texto: prova, como era (' + r.status + ')');
  }

  // ═══ A295 ═══
  {
    const A = nota('A', 50050);
    const r = await montar([A], { 'http://xml/A': '<NFe><infNFe></infNFe></NFe>' }, { paginaSemLista: 1 }).achar();
    ok(r.status === 503 && r.corpo.incompleto === true && /sem a lista/.test(r.corpo.erro) && !r.gravado.nf_devolucao_id_bling, '[FULL-PROVA] A295: HTTP 200 sem a lista de notas = busca INCOMPLETA (era "nao existe"): ' + r.status);
  }
  {
    const A = nota('A', 50060);
    const r = await montar([A], { 'http://xml/A': { status: 503 } }).achar();
    ok(r.status === 503 && r.corpo.incompleto === true && !r.gravado.nf_devolucao_id_bling, '[FULL-PROVA] A295: XML respondendo 503 = nao conferida — nao vincula pela semelhanca (vinculava): ' + r.status);
  }
  // a 16a candidata e a que traz a referencia certa; as 15 da frente so tem a semelhanca
  {
    const frente = Array.from({ length: 15 }, (_, i) => nota('F' + i, 51000 + i, { dataEmissao: '2026-09-' + String(10 + i).padStart(2, '0') }));
    const certa = nota('Z', 52000, { dataEmissao: '2026-08-01' });
    const xmls = { 'http://xml/Z': xmlRef(CH_VENDA) }; frente.forEach((f) => { xmls['http://xml/' + f.id] = '<NFe><infNFe></infNFe></NFe>'; });
    const c = montar(frente.concat([certa]), xmls);
    const r1 = await c.achar();
    ok(r1.status === 503 && r1.corpo.incompleto === true && !r1.gravado.nf_devolucao_id_bling && !c.lidos.includes('Z'),
      '[FULL-PROVA] A295: 16 candidatas, a 16a com a prova — a 1a volta NAO vincula por aproximacao (503 incompleta): ' + r1.status);
    const r2 = await c.achar();
    ok(r2.status === 200 && r2.gravado.nf_devolucao_id_bling === 'Z' && c.lidos.indexOf('Z') === 15,
      '[FULL-PROVA] A295: a 2a volta RETOMA pela que faltou ler e vincula a da prova: ' + r2.status + ' ' + r2.gravado.nf_devolucao_id_bling + ' (lida na posicao ' + c.lidos.indexOf('Z') + ')');
  }
  // Codex #696 (P2): a 16a falha ao ser lida na 2a volta — na 3a ela tem que ser relida (nao ficar atras das 15 ja lidas)
  {
    const frente = Array.from({ length: 15 }, (_, i) => nota('F' + i, 51000 + i, { dataEmissao: '2026-09-' + String(10 + i).padStart(2, '0') }));
    const certa = nota('Z', 52000, { dataEmissao: '2026-08-01' });
    const xmls = { 'http://xml/Z': { status: 503 } }; frente.forEach((f) => { xmls['http://xml/' + f.id] = '<NFe><infNFe></infNFe></NFe>'; });
    const c = montar(frente.concat([certa]), xmls);
    await c.achar();
    const r2 = await c.achar();
    xmls['http://xml/Z'] = xmlRef(CH_VENDA);
    const r3 = await c.achar();
    ok(r2.status === 503 && r3.status === 200 && r3.gravado.nf_devolucao_id_bling === 'Z' && c.lidos.filter((x) => x === 'Z').length === 2,
      '[FULL-PROVA] #696: XML da 16a que falhou e RELIDO antes das ja conferidas — e vincula quando volta: ' + r2.status + ', ' + r3.status);
  }
  // Codex #696 (P2): a mesma nota repetida em duas paginas da lista nao e "duas concorrendo"
  {
    const A = nota('A', 50070);
    const c = cenario({ lista: [naLista(A), naLista(A)], detalhes: { A }, xmls: { 'http://xml/A': xmlRef(CH_VENDA) } });
    const r = await c.achar();
    ok(r.status === 200 && r.gravado.nf_devolucao_id_bling === 'A', '[FULL-PROVA] #696: a mesma nota repetida na lista conta uma vez so — vincula (nao 409): ' + r.status);
  }
  // 17 parecidas sem prova nenhuma: a busca termina em duas voltas e a resposta e "confira" — nao fica incompleta pra sempre
  {
    const todas = Array.from({ length: 17 }, (_, i) => nota('P' + i, 53000 + i, { dataEmissao: '2026-09-' + String(10 + i).padStart(2, '0') }));
    const xmls = {}; todas.forEach((f) => { xmls['http://xml/' + f.id] = '<NFe><infNFe></infNFe></NFe>'; });
    const c = montar(todas, xmls);
    const r1 = await c.achar(); const r2 = await c.achar();
    ok(r1.status === 503 && r2.status === 409 && r2.corpo.parecidas.length === 17 && !r2.gravado.nf_devolucao_id_bling,
      '[FULL-PROVA] A295: 17 parecidas sem prova — 1a volta incompleta, 2a termina e manda conferir (as 17), nada gravado: ' + r1.status + ', ' + r2.status);
  }
  // as descartadas com certeza nao gastam conferencia de novo
  {
    const alheias = Array.from({ length: 3 }, (_, i) => nota('O' + i, 54000 + i));
    const xmls = {}; alheias.forEach((f) => { xmls['http://xml/' + f.id] = xmlRef(CH_OUTRA); });
    const c = montar(alheias, xmls);
    await c.achar(); const antes = c.lidos.length; const r = await c.achar();
    ok(antes === 3 && c.lidos.length === 3 && r.status === 404 && /OUTRA venda/.test(r.corpo.diag.dica), '  nota ja descartada (de outra venda) nao e lida de novo na volta seguinte, e a dica continua dizendo por que: ' + c.lidos.length + ' leitura(s)');
  }

  // 22/12/2026 (A297): a nota provada ja esta ligada a um card de OUTRA venda — nao e divisao, e engano: recusa
  {
    const A = nota('A', 58000);
    let r = await montar([A], { 'http://xml/A': xmlRef(CH_VENDA) }, { outrosCards: [{ id: 91, nf_chave: CH_OUTRA, nf_numero: '60000' }] }).achar();
    ok(r.status === 409 && r.corpo.em_outro_card === '91' && !r.gravado.nf_devolucao_id_bling && /OUTRA venda/.test(r.corpo.erro), '[FULL-PROVA] A297: a NF ja esta num card de OUTRA venda — nao vincula (409, diz o card): ' + r.status);
    A.itens = [{ codigo: 'PM1', quantidade: 2 }];   // 02/01/2027: a nota e da venda inteira, cobre os dois
    r = await montar([A], { 'http://xml/A': xmlRef(CH_VENDA) }, { outrosCards: [{ id: 92, nf_chave: CH_VENDA, nf_numero: '49286', nf_itens: [{ sku: 'PM1', quantidade: 2 }] }] }).achar();
    ok(r.status === 200 && r.gravado.nf_devolucao_id_bling === 'A', '[FULL-PROVA] A297: a NF num card irmao da MESMA venda (a devolucao dividida) — vincula, e a mesma nota dos dois: ' + r.status);
  }

  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
