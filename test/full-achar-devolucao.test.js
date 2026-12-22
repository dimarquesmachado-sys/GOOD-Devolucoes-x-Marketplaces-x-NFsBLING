'use strict';
// b485 — o "Achar devolucao no Bling" do FULL (AMB/Girassol e GOOD) RODANDO com Bling e banco
// falsos. Caso real (02/10, Marcos Vieira Lima / PM1): a NF 49304 (devolucao do ML, serie 2)
// ESTAVA no Bling e o Achar disse "nenhuma serie 2" — pagina que falhava encerrava em silencio e
// so as 6 candidatas mais recentes eram conferidas (nome comum empurrava a certa pra fora).
const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const CH_VENDA = '35260727548456000147550020000492861144343275';
const chave = (serie, n) => '3526082754845600014755' + String(serie).padStart(3, '0') + String(n).padStart(9, '0') + '1158076413';
function cenario(arq, { paginas, detalhes, falharPagina, falharDetalhe, regExtra, outrosCards }) {
  const handlers = {};
  const app = { get: (p, ...f) => { handlers['GET ' + p] = f[f.length - 1]; }, post: (p, ...f) => { handlers['POST ' + p] = f[f.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
  const reg = { id: 7, nf_chave: CH_VENDA, nf_serie: '2', nf_data_emissao: '2026-07-27T19:52:40-03:00', buyer_nome: 'Marcos Vieira Lima', produto_valor_unit: 897.9, produto_qtd: 1, produto_sku: 'PM1' };
  Object.assign(reg, regExtra || {});
  const gravado = {};
  const sb = { from: () => {
    const q = { _upd: null,
      select() { return q; }, eq() { return q; }, is() { return q; }, neq() { return q; }, limit: async () => ({ data: outrosCards || [], error: null }),   // (A297) a consulta dos outros cards da mesma NF

      single: async () => ({ data: reg, error: null }),
      update(o) { q._upd = o; Object.assign(gravado, o); return { eq: async () => ({ error: null }), then: undefined }; } };
    return q; }, storage: { from: () => ({}) } };
  const chamarBling = async (url) => {
    const m = /pagina=(\d+)/.exec(url); const pg = m ? Number(m[1]) : 1;
    if (falharPagina && pg === falharPagina) return { ok: false, status: 429 };
    return { ok: true, data: { data: paginas[pg - 1] || [] } };
  };
  const buscarNFePorId = async (id) => (falharDetalhe ? { ok: false, status: 503 } : (detalhes[id] ? { ok: true, data: { data: detalhes[id] } } : { ok: false, status: 404 }));
  const deps = { supabase: sb, requerAdmin: (q, r, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling, chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null,
    buscarNFePorId, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_girassol',
    listarDepositos: async () => ({ ok: true, depositos: [] }) };
  delete require.cache[require.resolve(arq)];
  require(arq)(app, deps);
  return async () => new Promise((resolve) => {
    const res = { _s: 200, status(s) { this._s = s; return this; }, json(o) { resolve({ status: this._s, corpo: o, gravado }); } };
    handlers['POST /api/admin/full-vincular/:id']({ params: { id: '7' }, body: {} }, res);
  });
}
const lista = (n, o = {}) => Object.assign({ id: 'L' + n, numero: String(n), dataEmissao: '2026-09-' + String(10 + (n % 15)).padStart(2, '0'), contato: { nome: 'Fulano Lima' }, valorNota: 120 }, o);
const certa = { id: 'C49304', numero: '49304', serie: '2', chaveAcesso: chave(2, 49304), dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9, itens: [{ codigo: 'PM1' }] };
(async () => {
  for (const arq of [path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js')]) {
    console.log('— ' + path.basename(arq));
    // 1) a certa e a 10a por data, atras de 9 "Lima" mais recentes de SERIE 1 (a chave da lista revela) — tem que achar
    const mais9 = Array.from({ length: 9 }, (_, i) => lista(i + 1, { chaveAcesso: chave(1, 100 + i) }));
    const detalhes = { C49304: certa };
    mais9.forEach((x) => { detalhes[x.id] = Object.assign({}, x, { serie: '1' }); });
    let r = await cenario(arq, { paginas: [mais9.concat([{ id: 'C49304', numero: '49304', dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9, chaveAcesso: chave(2, 49304) }])], detalhes })();
    ok(r.status === 200 && r.corpo.ok && r.corpo.nf_devolucao_numero === '49304', '⚠️ o caso do Marcos: a 49304 e achada mesmo com 9 "Lima" mais recentes na frente (status ' + r.status + ')');
    // 2) sem chave na lista: 8 so-nome mais recentes + a certa com VALOR — a forca do sinal poe a certa na frente
    const so8 = Array.from({ length: 8 }, (_, i) => lista(i + 20));
    const det2 = { C49304: certa }; so8.forEach((x) => { det2[x.id] = Object.assign({}, x, { serie: '1', chaveAcesso: chave(1, 200 + x.numero) }); });
    r = await cenario(arq, { paginas: [so8.concat([{ id: 'C49304', numero: '49304', dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9 }])], detalhes: det2 })();
    ok(r.status === 200 && r.corpo.nf_devolucao_numero === '49304', '⚠️ sem a chave na lista: valor + nome completo passam na frente dos "so Lima" e a certa e conferida');
    // 3) pagina 2 falha (429 sempre) e a certa estaria nela — NAO pode dizer "nao existe"
    const cheia = Array.from({ length: 100 }, (_, i) => lista(i + 300, { contato: { nome: 'Outro Nome' }, valorNota: 10, chaveAcesso: chave(1, 300 + i) }));
    r = await cenario(arq, { paginas: [cheia, [certa]], detalhes: { C49304: certa }, falharPagina: 2 })();
    ok(r.status === 503 && r.corpo.incompleto === true && /INCOMPLETA/.test(r.corpo.erro) && /NAO quer dizer que a NF nao existe/.test(r.corpo.erro), '⚠️ pagina que o Bling nao responde: "busca INCOMPLETA — tente de novo", nunca "nenhuma serie 2"');
    // 4) o detalhe das candidatas nao vem: nao verificada = incompleta
    r = await cenario(arq, { paginas: [[{ id: 'C49304', numero: '49304', dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9 }]], detalhes: {}, falharDetalhe: true })();
    ok(r.status === 503 && r.corpo.incompleto === true, '  detalhe que nao veio: incompleta (503), nao "nao existe"');
    // 6) Codex #406 (P1): MESMO SKU + pedaco de nome, valor diferente e sem XML = NAO e prova da transacao
    const alheia = { id: 'X1', numero: '50999', serie: '2', chaveAcesso: chave(2, 50999), dataEmissao: '2026-09-02', contato: { nome: 'Maria Lima' }, valorNota: 450, itens: [{ codigo: 'PM1' }] };
    r = await cenario(arq, { paginas: [[{ id: 'X1', numero: '50999', dataEmissao: '2026-09-02', contato: { nome: 'Maria Lima' }, valorNota: 450, chaveAcesso: chave(2, 50999) }]], detalhes: { X1: alheia } })();
    ok(r.status === 404 && !r.gravado.nf_devolucao_id_bling, '⚠️ Codex #406 (P1): mesmo SKU + "Lima", valor diferente e sem XML: NAO vincula nota de outro cliente');
    // 7) Codex #406 (P2): a certa SEM chave na lista nao some atras de 16 com chave da mesma serie
    const comChave = Array.from({ length: 16 }, (_, i) => lista(i + 500, { contato: { nome: 'Joana Lima' }, valorNota: 77, chaveAcesso: chave(2, 900 + i) }));
    const det7 = { C49304: certa }; comChave.forEach((x) => { det7[x.id] = Object.assign({}, x, { serie: '2', itens: [] }); });
    // 22/12/2026 (A295): com 17 candidatas, 2 ficam fora das 15 conferidas — a 1a volta NAO vincula por semelhanca (valor +
    // nome, sem XML) com nota ainda por ler: 503 incompleta. A 2a volta retoma de onde parou (as descartadas nao gastam mais
    // conferencia), termina a busca e vincula a certa.
    const achar7 = await cenario(arq, { paginas: [comChave.concat([{ id: 'C49304', numero: '49304', dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9 }])], detalhes: det7 });
    r = await achar7();
    ok(r.status === 503 && r.corpo.incompleto === true && !r.gravado.nf_devolucao_id_bling, '⚠️ A295: 17 candidatas — a 1a volta nao vincula por semelhanca com 2 ainda por ler (503 incompleta)');
    r = await achar7();
    ok(r.status === 200 && r.corpo.nf_devolucao_numero === '49304', '⚠️ Codex #406 (P2) + A295: a 2a volta retoma, termina a busca e a certa (sem chave na lista, 16 da mesma serie na frente) e vinculada');
    // 8) Codex #406 (P2): 16 candidatas so-nome sem chave na lista, nenhuma serve — o corte de 15 nao vira 404
    const sem16 = Array.from({ length: 16 }, (_, i) => lista(i + 600));
    r = await cenario(arq, { paginas: [sem16], detalhes: Object.fromEntries(sem16.map((x) => [x.id, Object.assign({}, x, { serie: '1' })])) })();
    ok(r.status === 503 && r.corpo.incompleto === true && /limite de 15/.test(r.corpo.erro), '⚠️ Codex #406 (P2): 16 candidatas, 15 conferidas e nada achado: 503 incompleta, nunca 404');
    // 9) Codex #406 (P1): pagina 2 falhou e a unica candidata tem so valor (sem XML) — nao grava, 503
    const pg1 = cheia.slice(0, 99).concat([{ id: 'C49304', numero: '49304', dataEmissao: '2026-08-25', contato: { nome: 'Marcos Vieira Lima' }, valorNota: 897.9, chaveAcesso: chave(2, 49304) }]);
    r = await cenario(arq, { paginas: [pg1, [certa]], detalhes: { C49304: certa }, falharPagina: 2 })();
    ok(r.status === 503 && !r.gravado.nf_devolucao_id_bling, '⚠️ Codex #406 (P1): busca incompleta + so valor/nome, sem XML: nao grava a NF, devolve 503');
    // 10) Codex #406 (P2): nome curto ("Ana Li") nao tem pedaco de 4 letras — o nome exato admite a NF (valor diferente) e o XML prova
    const fetchOrig = global.fetch;
    global.fetch = async () => ({ ok: true, text: async () => '<refNFe>' + CH_VENDA + '</refNFe>' });
    const curta = { id: 'S1', numero: '51000', serie: '2', chaveAcesso: chave(2, 51000), dataEmissao: '2026-09-02', contato: { nome: 'Ana Li' }, valorNota: 1, itens: [], xml: 'http://xml.exemplo/s1' };
    r = await cenario(arq, { paginas: [[{ id: 'S1', numero: '51000', dataEmissao: '2026-09-02', contato: { nome: 'Ana Li' }, valorNota: 1, chaveAcesso: chave(2, 51000) }]], detalhes: { S1: curta }, regExtra: { buyer_nome: 'Ana Li' } })();
    global.fetch = fetchOrig;
    ok(r.status === 200 && r.corpo.nf_devolucao_numero === '51000', '⚠️ Codex #406 (P2): comprador "Ana Li" (sem pedaco de 4 letras) ainda admite a NF pelo nome exato e vincula com o XML');
    // 11) Codex #406 (P2): UM prazo pra varredura — XMLs lentos nao somam 8s x 15; estourou, o resto e "nao conferido" (503)
    const dateOrig = Date.now; let salto = 0; let chamadasXml = 0;
    Date.now = () => dateOrig() + salto;
    global.fetch = async () => { chamadasXml++; salto += 10000; throw new Error('timeout'); };
    const lentas = Array.from({ length: 6 }, (_, i) => lista(i + 700, { valorNota: 897.9, contato: { nome: 'Outro Nome' } }));
    const detLentas = Object.fromEntries(lentas.map((x) => [x.id, Object.assign({}, x, { serie: '2', chaveAcesso: chave(2, 700 + x.numero % 100), itens: [{ codigo: 'PM1' }], xml: 'http://xml.exemplo/' + x.id })]));
    r = await cenario(arq, { paginas: [lentas], detalhes: detLentas })();
    Date.now = dateOrig; global.fetch = fetchOrig;
    ok(chamadasXml <= 3 && r.status === 503 && r.corpo.incompleto === true && !r.gravado.nf_devolucao_id_bling, '⚠️ Codex #406 (P2): prazo unico — com XMLs que estouram, para de buscar (' + chamadasXml + ' XML) e devolve 503 sem gravar');
    // 5) varreu tudo e de fato nao tem serie 2: ai sim 404
    r = await cenario(arq, { paginas: [mais9], detalhes: Object.fromEntries(mais9.map((x) => [x.id, Object.assign({}, x, { serie: '1' })])) })();
    ok(r.status === 404 && /Nenhuma NF de entrada serie 2/.test(r.corpo.erro), '  varredura completa sem serie 2: 404 de verdade');

    // ── b809 (V-24) — a resposta fala da serie DO CARD e do que a busca fez de fato.
    // Caso (dono, 27/11, AMB): venda do Full da Shopee (serie 5). O card dizia "FULL · SERIE 5" e o Achar respondia
    // "Nenhuma NF de entrada serie 2 ... (1 candidata(s), 0 conferida(s))", com a dica "nenhuma bateu por nome nem por
    // valor". A BUSCA procurou a serie 5 (a certa); o TEXTO e que estava cravado na serie do Full do ML — e a dica negava
    // a candidata que a propria resposta contava.
    const cardS5 = { nf_chave: chave(5, 108), nf_serie: '5', nf_data_emissao: '2026-08-04T10:00:00-03:00', buyer_nome: 'Carla Souza Prado', produto_valor_unit: 99.9, produto_qtd: 1, produto_sku: 'LUM1' };
    const parecida = (id, n, extra) => Object.assign({ id, numero: String(n), dataEmissao: '2026-09-01', contato: { nome: 'Carla Souza Prado' }, valorNota: 50 }, extra || {});
    // 12) a unica parecida e de OUTRA serie, e a chave da lista ja revela: sai antes do detalhe
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('S2', 60001, { chaveAcesso: chave(2, 60001) })]], detalhes: {} })();
    ok(r.status === 404 && /Nenhuma NF de entrada serie 5 /.test(r.corpo.erro) && !/serie 2/.test(r.corpo.erro), '⚠️ V-24: card do Full serie 5 — a resposta diz "serie 5", a serie que a busca procurou (era "serie 2" cravado): ' + String(r.corpo.erro).slice(0, 60));
    ok(r.corpo.diag && r.corpo.diag.candidatas === 1 && /outra serie/.test(r.corpo.diag.dica) && /serie 5/.test(r.corpo.diag.dica) && !/nenhuma bateu/.test(r.corpo.diag.dica), '⚠️ V-24: 1 parecida de outra serie — a dica diz isso (dizia "nenhuma bateu por nome nem por valor", com 1 candidata contada): ' + (r.corpo.diag && r.corpo.diag.dica));
    // 13) a parecida vem SEM chave na lista; e o detalhe que revela a outra serie
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('S3', 60002)]], detalhes: { S3: parecida('S3', 60002, { serie: '2', chaveAcesso: chave(2, 60002), itens: [] }) } })();
    ok(r.status === 404 && /outra serie/.test(r.corpo.diag.dica) && !/serie 2/.test(r.corpo.erro + r.corpo.diag.dica), '  V-24: outra serie descoberta so no detalhe — mesma dica, e nenhum "serie 2" no texto');
    // 14) parecida da serie CERTA, so o nome bate (valor diferente, sem XML): nao e "outra serie", e falta de prova
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('S5', 700, { chaveAcesso: chave(5, 700) })]], detalhes: { S5: parecida('S5', 700, { serie: '5', chaveAcesso: chave(5, 700), itens: [] }) } })();
    ok(r.status === 404 && !r.gravado.nf_devolucao_id_bling && /prova/.test(r.corpo.diag.dica) && /serie 5/.test(r.corpo.diag.dica) && !/outra serie/.test(r.corpo.diag.dica), '⚠️ V-24: nota da serie certa sem prova da venda — a dica diz que faltou prova (dizia "nenhuma era serie 2"): ' + r.corpo.diag.dica);
    // 15) uma de outra serie + uma da serie certa sem prova: nao da pra dizer que "todas eram de outra serie"
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('S2', 60001, { chaveAcesso: chave(2, 60001) }), parecida('S5', 700, { chaveAcesso: chave(5, 700) })]], detalhes: { S5: parecida('S5', 700, { serie: '5', chaveAcesso: chave(5, 700), itens: [] }) } })();
    ok(r.status === 404 && r.corpo.diag.candidatas === 2 && /prova/.test(r.corpo.diag.dica) && !/outra serie/.test(r.corpo.diag.dica), '  V-24: uma de outra serie + uma da certa sem prova — a dica e a da prova');
    // 15b) parecida SEM serie nenhuma (rascunho, sem chave): nao e "outra serie" — e so mais uma sem prova
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('R1', 0)]], detalhes: { R1: parecida('R1', 0, { itens: [] }) } })();
    ok(r.status === 404 && /prova/.test(r.corpo.diag.dica) && !/outra serie/.test(r.corpo.diag.dica), '  V-24: parecida sem serie nenhuma (rascunho) — a dica nao afirma "outra serie": ' + r.corpo.diag.dica);
    // 16) ninguem parecido: a dica de sempre continua
    r = await cenario(arq, { regExtra: cardS5, paginas: [[lista(1)]], detalhes: {} })();
    ok(r.status === 404 && r.corpo.diag.candidatas === 0 && /nenhuma bateu por nome nem por valor/.test(r.corpo.diag.dica), '  V-24: nenhuma parecida — "nenhuma bateu por nome nem por valor", como era');
    // 17) e a busca em si acha a nota da serie 5 quando ela esta no Bling (nome + valor)
    const notaS5 = parecida('SH1', 777, { serie: '5', chaveAcesso: chave(5, 777), valorNota: 99.9, itens: [{ codigo: 'LUM1' }] });
    r = await cenario(arq, { regExtra: cardS5, paginas: [[parecida('SH1', 777, { valorNota: 99.9, chaveAcesso: chave(5, 777) }), parecida('S2', 60001, { valorNota: 99.9, chaveAcesso: chave(2, 60001) })]], detalhes: { SH1: notaS5 } })();
    ok(r.status === 200 && r.corpo.ok && r.corpo.nf_devolucao_numero === '777' && r.gravado.nf_devolucao_id_bling === 'SH1', '⚠️ V-24: com a NF de entrada serie 5 no Bling, o Achar vincula ela — e nao a de mesmo nome e valor da serie 2 (status ' + r.status + ')');
  }
  const fs = require('fs');
  for (const arq of ['amb-devolucoes/lib-AMB/rotas-admin-AMB.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    const ini = src.indexOf("app.post('/api/admin/full-vincular/:id'"), fim = src.indexOf('app.post(', ini + 20);
    const rota = src.slice(ini, fim);
    ok(/fetch\(nf\.xml, \{ signal: [^}]*AbortSignal\.timeout\(Math\.min\(8000, restante\)\)/.test(rota) && /LIMITE_VARREDURA/.test(rota), '  Codex #406 (P2): o XML da candidata tem PRAZO (' + path.basename(arq) + ')');
    ok(!/for \(let t = 1; !r\.ok && t <= 2; t\+\+\)/.test(rota), '  Codex #406 (P2): sem retentativa na rota por cima da do cliente (' + path.basename(arq) + ')');
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
