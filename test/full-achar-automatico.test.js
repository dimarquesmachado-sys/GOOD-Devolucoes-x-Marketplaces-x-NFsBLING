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
  // Codex A318 (auditoria de 14/12/2026 — "O vigia de FULL no navegador nao reconhece os botoes que procura"): o vigia do
  // painel procurava `fullVincular\((\d+)` e as filas escrevem o id ENTRE ASPAS — zero consultas. O agendamento fica so no
  // servidor (uma fila por empresa, nao importa quantas abas) e o painel mostra a ultima volta.
  {
    const arq = path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'rotas-admin-AMB.js');
    const montar = (cards, opc) => {
      const chamados = []; const st = { leituras: 0 };
      const stack = [];
      const reg = (m) => (p, ...f) => { const route = { path: p, methods: { [m]: true }, stack: f.map((h) => ({ handle: h })) }; stack.push({ route }); };
      const app = { stack, get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete'), patch: reg('patch'), use() {} };
      const q = { select() { return q; }, is() { return q; }, in() { return q; }, gte() { return q; }, order() { return q; }, or(f) { q._fim = /\.lt\./.test(String(f)); return q; },
        limit: async () => { st.leituras++; if (opc && opc.bancoFora) return { data: null, error: { message: 'timeout' } }; return { data: q._fim ? [] : cards.map((c) => Object.assign({ criado_em: '2026-12-01T10:00:00Z' }, c)), error: null }; }, eq() { return q; }, single: async () => ({ data: null }) };
      const deps = { supabase: { from: () => q, storage: { from: () => ({}) } }, requerAdmin: (a, b, n) => n && n(), adminOk: () => true, sleep: async () => {}, chamarBling: async () => ({ ok: false }), chamarML: async () => ({ ok: false }), buscarNFnoML: async () => null, buscarNFePorId: async () => null, buscarNFBlindada: async () => null, resolverIdNFPorChave: async () => null, mapItensNF: () => [], tabelaDevolucoes: 'devolucoes_girassol', listarDepositos: async () => ({ ok: true, depositos: [] }) };
      delete require.cache[require.resolve(arq)];
      require(arq)(app, deps);
      const camada = stack.find((l) => l.route.path === '/api/admin/full-vincular/:id');
      camada.route.stack[camada.route.stack.length - 1].handle = async (req, res) => { chamados.push(req.params.id); await new Promise((r) => setTimeout(r, 5)); const achou = opc && opc.acha === req.params.id; res.status(achou ? 200 : 404).json(achou ? { ok: true, nf_devolucao_numero: '77' } : { ok: false, erro: 'nao achei' }); };
      const rotaEstado = stack.find((l) => l.route.path === '/api/admin/full-auto/estado' && l.route.methods.get);
      const estado = () => new Promise((resolve) => { const h = rotaEstado.route.stack[rotaEstado.route.stack.length - 1].handle; h({ query: {}, params: {} }, { json: resolve, status() { return this; } }); });
      return { deps, chamados, estado, temRota: !!rotaEstado, st };
    };
    const CARDS = [{ id: 1, nf_serie: '2', status: 'aprovado' }, { id: 2, nf_serie: '2', status: 'aprovado' }, { id: 3, nf_serie: '2', status: 'problema' }, { id: 4, nf_serie: '2', status: 'aprovado' }, { id: 5, nf_serie: '1', status: 'aprovado' }];
    const a = montar(CARDS, { acha: '2' });
    ok(a.temRota, '⚠️ A318: existe a rota do estado da busca automatica (/api/admin/full-auto/estado)');
    let e = await a.estado();
    ok(e.ok === true && e.ativo === true && e.a_cada_min === 5 && e.por_volta === 3 && e.ultima_volta_em === null && e.voltas === 0, '  antes da 1a volta: ativo, a cada 5 min, 3 por volta, sem ultima volta — ' + JSON.stringify(e));
    // DUAS chamadas ao mesmo tempo (duas abas, dois relogios, o que for): UMA volta, 3 buscas — nunca 6
    await Promise.all([a.deps.varrerFullSemNF(), a.deps.varrerFullSemNF()]);
    ok(a.chamados.join() === '1,2,3', '⚠️ A318: duas voltas disparadas JUNTAS fazem as 3 buscas de UMA volta (nao dobram a cota do Bling): ' + a.chamados.join());
    e = await a.estado();
    ok(e.voltas === 1 && e.elegiveis === 4 && e.tentados === 3 && e.ligados === 1 && e.erro === null && /^\d{4}-\d\d-\d\dT/.test(String(e.ultima_volta_em)) && e.rodando === false,
      '⚠️ A318: o estado diz o que a ultima volta fez — 4 elegiveis (a serie 1 nao conta), 3 procuradas, 1 ligada: ' + JSON.stringify(e));
    ok(Object.keys(e).sort().join() === 'a_cada_min,ativo,elegiveis,erro,ligados,ok,por_volta,rodando,tentados,ultima_volta_em,voltas', '  o estado so leva numeros e a hora (nenhum dado de pedido, nenhum segredo): ' + Object.keys(e).sort().join());
    // a fila nao foi lida: a volta conta, com o erro dito — e sem numero inventado
    const opcB = { bancoFora: true };
    const b = montar(CARDS, opcB);
    await b.deps.varrerFullSemNF();
    e = await b.estado();
    ok(e.voltas === 1 && e.erro === 'nao li a fila' && e.elegiveis === null && e.tentados === 0 && b.chamados.length === 0, '⚠️ A318: banco fora — o estado diz que nao leu a fila (elegiveis sem numero, nao zero): ' + JSON.stringify({ erro: e.erro, elegiveis: e.elegiveis }));

    // a volta seguinte nao herda nada da anterior: o banco voltou → sem erro; caiu de novo → sem os numeros da volta boa
    opcB.bancoFora = false; await b.deps.varrerFullSemNF(); e = await b.estado();
    ok(e.voltas === 2 && e.erro === null && e.elegiveis === 4 && e.tentados === 3, '  o banco voltou: a volta seguinte limpa o erro e traz os numeros dela (' + JSON.stringify({ erro: e.erro, elegiveis: e.elegiveis, tentados: e.tentados }) + ')');
    opcB.bancoFora = true; await b.deps.varrerFullSemNF(); e = await b.estado();
    ok(e.voltas === 3 && e.erro === 'nao li a fila' && e.elegiveis === null && e.tentados === 0, '⚠️ o banco caiu de novo: a volta que nao leu a fila NAO repete os numeros da anterior (' + JSON.stringify({ erro: e.erro, elegiveis: e.elegiveis, tentados: e.tentados }) + ')');

    // o painel: o vigia saiu, o botao manual ficou, e a dica mostra a ultima volta
    const vm = require('vm');
    const { entreMarcadores } = require('./_recorte');
    const html = require('./_fonte-painel').fonteCrua ? require('./_fonte-painel').fonteCrua() : fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'public-AMB', 'painel-AMB.html'), 'utf8');
    const usos = html.match(/fullVincular\([^)]*\)/g) || [];
    ok(usos.length === 4 && usos.filter((u) => u === "fullVincular('${d.id}', this)").length === 3 && usos.filter((u) => u === 'fullVincular(id, btn, silencioso)').length === 1,
      '⚠️ A318: o painel so chama o Achar pelo CLIQUE (3 filas, id entre aspas) — nenhum caminho automatico no navegador: ' + usos.join(' | '));
    ok(!/vigiaFull/.test(html) && !/setInterval\(ciclo/.test(html) && !/document\.hasFocus\(\)/.test(html), '⚠️ A318: o vigia do navegador saiu (nem relogio, nem "aba em foco")');
    const trecho = entreMarcadores(html, '    window._fullAuto = null;', '    carregarEstadoFullAuto();\n');
    const roda = (estado, base) => {
      const pedidos = [];
      const botoes = ['Procura no Bling a NF de ENTRADA série 2 desta devolução (emissor: Mercado Livre) e vincula ao card', 'Procura no Bling a NF de ENTRADA série 2 desta devolução (emissor: Mercado Livre) e vincula ao card — o sistema também procura sozinho a cada 5 min; última volta 01/01 00:00: 9 procurada(s), 9 ligada(s)']
        .map((t) => ({ title: t, getAttribute() { return this.title; }, setAttribute(k, v) { this.title = v; } }));
      const ctx = { String, botoes, document: { querySelectorAll: (sel) => (sel === 'button[onclick*="fullVincular"]' ? botoes : []) }, window: { APP_BASE: base, _fullAuto: 'lixo' }, Date, fetch: (u, o) => { pedidos.push(u); return Promise.resolve({ ok: true, json: async () => estado }); } };
      vm.createContext(ctx); vm.runInContext(trecho + '\nthis.textoFullAuto = textoFullAuto; this.carregarEstadoFullAuto = carregarEstadoFullAuto;', ctx);
      return { ctx, pedidos };
    };
    const t1 = roda({ ok: true, ativo: true, a_cada_min: 5, ultima_volta_em: '2026-12-23T22:05:00.000Z', tentados: 3, ligados: 1, erro: null }, '/girassol');
    ok(t1.ctx.textoFullAuto() === '', '  sem o estado carregado: a dica nao inventa nada');
    t1.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(t1.pedidos.join() === '/girassol/api/admin/full-auto/estado' && /a cada 5 min; última volta 23\/12,? 19:05: 3 procurada\(s\), 1 ligada\(s\)/.test(t1.ctx.textoFullAuto()),
      '⚠️ A318: a dica do botao 🔗 diz a ultima volta do servidor, na hora de Sao Paulo, na area da empresa — "' + t1.ctx.textoFullAuto() + '"');
    ok(t1.ctx.botoes.every((x) => x.title === 'Procura no Bling a NF de ENTRADA série 2 desta devolução (emissor: Mercado Livre) e vincula ao card' + t1.ctx.textoFullAuto()),
      '⚠️ Codex #720: quando o estado chega DEPOIS de a lista ser desenhada, as dicas dos botoes ja na tela sao refeitas (a sem dica ganha; a da volta anterior e trocada)');
    const t2 = roda({ ok: true, ativo: false, a_cada_min: 5, ultima_volta_em: null }, ''); t2.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(/DESLIGADA/.test(t2.ctx.textoFullAuto()), '  busca automatica desligada no servidor: a dica diz');
    const t3 = roda({ ok: true, ativo: true, a_cada_min: 5, ultima_volta_em: null }, ''); t3.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(/ainda não rodou/.test(t3.ctx.textoFullAuto()), '  servidor que acabou de subir: "ainda nao rodou"');
    const t4 = roda({ ok: true, ativo: true, a_cada_min: 5, ultima_volta_em: '2026-12-23T22:05:00.000Z', tentados: 0, ligados: 0, erro: 'nao li a fila' }, ''); t4.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(/não conseguiu ler a fila/.test(t4.ctx.textoFullAuto()) && !/0 procurada/.test(t4.ctx.textoFullAuto()), '⚠️ volta que nao leu a fila: a dica diz isso, sem "0 procuradas"');
    const t5 = roda({ ok: false, erro: 'nao autorizado' }, ''); t5.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(t5.ctx.textoFullAuto() === '' && t5.ctx.botoes.every((x) => x.title === 'Procura no Bling a NF de ENTRADA série 2 desta devolução (emissor: Mercado Livre) e vincula ao card'), '⚠️ rota respondeu erro: sem dica (nada inventado) — e a dica velha da tela e retirada');
    const t6 = roda({}, ''); t6.ctx.fetch = () => Promise.reject(new Error('rede')); t6.ctx.carregarEstadoFullAuto(); await new Promise((r) => setTimeout(r, 5));
    ok(t6.ctx.botoes.every((x) => !/última volta/.test(x.title)), '  rede caiu: a dica velha tambem sai (nao fica dizendo uma volta antiga)');
    ok(/e vincula ao card' \+ escapeHtml\(textoFullAuto\(\)\)/.test(html) && /carregarEstadoFullAuto\(\);   \/\/ A318/.test(html), '  a dica do botao usa o texto e o painel o recarrega junto da lista');
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
