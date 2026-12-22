'use strict';
// b496 — o servidor acha sozinho a NF de devolucao do FULL depois da triagem (sem clicar em Achar).
// Roda o varredor DE PRODUCAO das duas rotas com um roteador e um banco falsos.
const path = require('path');
process.env.NODE_TEST_SEM_TIMERS = '1';
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
(async () => {
  for (const arq of [path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js')]) {
    const chamados = [];
    let respostaAchar = { s: 404, o: { ok: false, erro: 'nao achei' } };
    const stack = [];
    const reg = (m) => (p, ...f) => { const route = { path: p, methods: { [m]: true }, stack: f.map((h) => ({ handle: h })) }; stack.push({ route }); };
    const app = { stack, get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete'), patch: reg('patch'), use() {} };
    const cards = [{ id: 1, nf_serie: '2', status: 'aprovado' }, { id: 2, nf_serie: '1', status: 'problema' }, { id: 3, nf_chave: '35260727548456000147550020000492861144343275', status: 'divergente' }];
    const q = { select() { return q; }, is() { return q; }, in() { return q; }, gte() { return q; }, order() { return q; }, or(f) { if (/\.lt\./.test(String(f))) q._fim = true; else q._fim = false; return q; }, limit: async () => ({ data: q._fim ? [] : cards.map((c) => Object.assign({ criado_em: '2026-12-01T10:00:00Z' }, c)), error: null }), eq() { return q; }, single: async () => ({ data: null }) };
    const deps = { supabase: { from: () => q, storage: { from: () => ({}) } }, requerAdmin: (a, b, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: async () => ({ ok: false }), chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null, buscarNFePorId: async () => null, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_girassol', listarDepositos: async () => ({ ok: true, depositos: [] }) };
    delete require.cache[require.resolve(arq)];
    require(arq)(app, deps);
    // troca o handler do Achar por um espiao (a rota real e coberta pelo teste do Achar)
    const camada = stack.find((l) => l.route.path === '/api/admin/full-vincular/:id');
    camada.route.stack[camada.route.stack.length - 1].handle = async (req, res) => { chamados.push(req.params.id); res.status(respostaAchar.s).json(respostaAchar.o); };
    await deps.varrerFullSemNF();
    ok(chamados.join() === '1,3', '⚠️ ' + path.basename(arq) + ': acha sozinho a NF dos cards do FULL (serie 2 pelo campo OU pela chave) e pula a serie 1 (' + chamados.join() + ')');
    chamados.length = 0;
    await deps.varrerFullSemNF();
    ok(chamados.length === 0, '  ' + path.basename(arq) + ': quem nao achou espera (nao martela o Bling a cada volta)');
  }
  // b813 (V-28): o Full da SHOPEE fica fora da varredura. Medido em 27/11 (V-25): a Shopee NAO emite a NF de devolucao
  // do Full — quem emite e a empresa, pelo Gerar NF do card. Procurar no Bling uma nota que nao existe gastava ate 8 buscas
  // por card da cota da conta, e ainda tomava as 3 vagas da volta dos cards do ML.
  {
    const arq = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
    const chave5 = '3526082754845600014755' + '005' + '000000108' + '1' + '12345678' + '9';   // serie 5 na chave (posicoes 23-25)
    const montar = (cards) => {
      const chamados = [];
      const stack = [];
      const reg = (m) => (p, ...f) => { const route = { path: p, methods: { [m]: true }, stack: f.map((h) => ({ handle: h })) }; stack.push({ route }); };
      const app = { stack, get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete'), patch: reg('patch'), use() {} };
      const q = { select() { return q; }, is() { return q; }, in() { return q; }, gte() { return q; }, order() { return q; }, or(f) { if (/\.lt\./.test(String(f))) q._fim = true; else q._fim = false; return q; }, limit: async () => ({ data: q._fim ? [] : cards.map((c) => Object.assign({ criado_em: '2026-12-01T10:00:00Z' }, c)), error: null }), eq() { return q; }, single: async () => ({ data: null }) };
      const deps = { supabase: { from: () => q, storage: { from: () => ({}) } }, requerAdmin: (a, b, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: async () => ({ ok: false }), chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null, buscarNFePorId: async () => null, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_amb', listarDepositos: async () => ({ ok: true, depositos: [] }) };
      delete require.cache[require.resolve(arq)];
      require(arq)(app, deps);
      const camada = stack.find((l) => l.route.path === '/api/admin/full-vincular/:id');
      camada.route.stack[camada.route.stack.length - 1].handle = async (req, res) => { chamados.push(req.params.id); res.status(404).json({ ok: false, erro: 'nao achei' }); };
      return { deps, chamados };
    };
    const cards = [
      { id: 11, nf_serie: '5', status: 'aprovado', marketplace: 'shopee', order_id: '2608050AAAAAAA' },        // o card do dono (27/11)
      { id: 12, nf_serie: '5', status: 'aprovado', marketplace: 'mercadolivre', order_id: '2608050BBBBBBB' },  // rotulo antigo, pedido da Shopee
      { id: 13, nf_chave: chave5, tipo: 'problema', marketplace: 'Shopee' },                                    // serie pela chave, rotulo em maiuscula
      { id: 14, nf_serie: '2', status: 'aprovado', marketplace: 'ml', order_id: '2000099900000014' },          // Full do ML: a nota e do ML
      { id: 15, nf_serie: '5', status: 'divergente', marketplace: 'magalu', order_id: '1500000000015' },       // outro canal: nao foi medido, segue
      { id: 16, nf_serie: '5', status: 'aprovado' },                                                           // sem canal: segue (nao afirma)
    ];
    const a = montar(cards);
    await a.deps.varrerFullSemNF();
    ok(a.chamados.join() === '14,15,16', '⚠️ V-28 a varredura pula o Full da SHOPEE (pelo campo, pelo pedido com rotulo antigo e pela chave) e procura o resto (' + a.chamados.join() + ')');
    const b = montar(cards.slice(0, 3));
    for (let i = 0; i < 3; i++) await b.deps.varrerFullSemNF();
    ok(b.chamados.length === 0, '⚠️ V-28 so cards do Full da Shopee: nenhuma busca no Bling, em nenhuma volta (' + b.chamados.join() + ')');
  }
  const fs = require('fs');
  // A310 (auditoria do Codex, 14/12/2026): o corte de 500 vinha ANTES de eliminar serie 1 e os demais inelegiveis — o card
  // elegivel do FULL atras de 500 linhas mais novas ficava de fora em TODAS as voltas. O banco falso aqui responde em
  // paginas de verdade (range) e entrega no maximo 200 por vez, como um servidor com teto.
  {
    const arq = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
    const montar = (cards, opc) => {
      const chamados = []; const st = { leituras: 0, filtros: [], ordens: [] };
      const stack = [];
      const reg = (m) => (p, ...f) => { const route = { path: p, methods: { [m]: true }, stack: f.map((h) => ({ handle: h })) }; stack.push({ route }); };
      const app = { stack, get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete'), patch: reg('patch'), use() {} };
      const q = { select() { return q; }, is() { return q; }, in() { return q; }, gte() { return q; }, eq() { return q; }, single: async () => ({ data: null }),
        // o banco falso pagina pelo CURSOR de verdade: o filtro `id.lt.N` da pagina seguinte comeca depois do card N
        or(f) { st.filtros.push(f); const m = /id\.lt\.(\d+)/.exec(String(f)); if (m) q._depois = Number(m[1]); return q; }, order(c) { st.ordens.push(c); return q; },
        limit: async () => {
          st.leituras++; const depois = q._depois; q._depois = null;
          if (opc && opc.falhaNa === st.leituras) return { data: null, error: { message: 'timeout' } };
          const i = depois == null ? 0 : linhas.findIndex((c) => c.id === depois) + 1;
          return { data: linhas.slice(i, i + 200), error: null };
        } };
      const linhas = cards.map((c) => Object.assign({ criado_em: '2026-12-01T10:00:00Z' }, c));
      const deps = { supabase: { from: () => q, storage: { from: () => ({}) } }, requerAdmin: (a, b, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: async () => ({ ok: false }), chamarML: async () => ({ ok: false }) };
      delete require.cache[require.resolve(arq)];
      require(arq)(app, deps);
      const camada = stack.find((l) => l.route.path === '/api/admin/full-vincular/:id');
      camada.route.stack[camada.route.stack.length - 1].handle = async (req, res) => { chamados.push(req.params.id); res.status(404).json({ ok: false, erro: 'nao achei' }); };
      return { deps, chamados, st };
    };
    // 650 cards de serie 1 (nunca elegiveis) mais novos, e o do FULL la no fim
    const serie1 = Array.from({ length: 650 }, (_, i) => ({ id: 1000 + i, nf_serie: '1', status: 'aprovado' }));
    const a = montar(serie1.concat([{ id: 77, nf_serie: '2', status: 'aprovado', marketplace: 'ml', order_id: '2000099900000077' }]));
    await a.deps.varrerFullSemNF();
    ok(a.chamados.join() === '77', '⚠️ A310 o card do FULL atras de 650 inelegiveis mais novos e procurado (ficava de fora em todas as voltas): ' + (a.chamados.join() || 'nenhum'));
    ok(a.st.filtros.some((f) => /status\.neq\.concluido/.test(f)) && a.st.ordens.includes('id'), '⚠️ A310 o concluido sai na consulta e a ordem tem o desempate pelo id');
    // 10 elegiveis: 3 por volta, e as voltas seguintes ANDAM a fila ate o mais antigo (o orcamento nao muda)
    const dez = Array.from({ length: 10 }, (_, i) => ({ id: 200 + i, nf_serie: '2', status: 'aprovado', marketplace: 'ml', order_id: '20000999000002' + i }));
    const b = montar(serie1.slice(0, 300).concat(dez));
    await b.deps.varrerFullSemNF();
    ok(b.chamados.length === 3 && b.chamados.join() === '200,201,202', '⚠️ A310 o orcamento segue 3 buscas por volta (' + b.chamados.join() + ')');
    for (let i = 0; i < 3; i++) await b.deps.varrerFullSemNF();
    ok(b.chamados.length === 10 && b.chamados[9] === '209', '⚠️ A310 as voltas seguintes andam a fila ate o ultimo (' + b.chamados.length + ' procurados em 4 voltas)');
    // a 2a pagina falha: a volta e perdida inteira — nao procura com meia lista
    const c = montar(dez.concat(serie1.slice(0, 300)), { falhaNa: 2 });
    await c.deps.varrerFullSemNF();
    ok(c.chamados.length === 0, '⚠️ A310 leitura que falha no meio: a volta nao roda com meia lista (' + c.chamados.length + ' buscas)');
    await c.deps.varrerFullSemNF();
    ok(c.chamados.length === 3, '  e a volta seguinte, com a leitura boa, procura normalmente');
  }
  for (const [arq, col] of [['amb-devolucoes/lib-AMB/rotas-admin-AMB.js', 'criado_em']]) {
    const s = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    // b544: na copia da AMB/Girassol a coluna virou parametro (COL_CRIADO, padrao criado_em) — a unificacao das rotas
    ok(s.indexOf(".gte('" + col + "', desde).order('" + col + "'") > -1 || (col === 'criado_em' && s.indexOf(".gte(COL_CRIADO, desde).order(COL_CRIADO") > -1 && s.indexOf("deps.colunaCriadoEm || 'criado_em'") > -1), '⚠️ Codex #410: ' + arq + ' usa a coluna de data certa (' + col + ')');
    ok(/RESULTADOS\.indexOf\(String\(d\.tipo/.test(s), '⚠️ Codex #410: ' + arq + ' le o resultado da triagem em tipo OU status');
    ok(/_fundo: true/.test(s) && /req\._fundo \? \{ fundo: true \}/.test(s), '⚠️ Codex #410: ' + arq + ' a varredura automatica vai como trafego de FUNDO');
    ok(/desistiu: f >= 8/.test(s), '⚠️ pergunta do dono: ' + arq + ' desiste do card depois de 8 tentativas (nao fica retestando pra sempre)');
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
