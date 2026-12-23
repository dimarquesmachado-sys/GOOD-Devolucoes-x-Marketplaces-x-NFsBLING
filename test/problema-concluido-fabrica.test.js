'use strict';
// Roda com: node test/problema-concluido-fabrica.test.js
//
// 19/12 — auditoria do Codex, A303 (P1): "Concluir na AMB e Girassol faz o defeito desaparecer da consulta e do indicador".
// Na fabrica (AMB, Girassol e as proximas) a fila do card — aprovado / problema / divergente — mora no `status`, com `tipo`
// generico ('devolucao'). Concluir trocava o `status`: o problema concluido saia da lista de Defeitos e o relatorio deixava
// de conta-lo como problema (o teste da ficha: "concluir o par levou o relatorio de 100% a 0% de problemas"). Na GOOD nada
// disso acontece (a fila mora no `tipo`).
// O dono decidiu (19/12): daqui pra frente "Igual à GOOD" (a peca continua em Defeitos ate alguem dar destino e o relatorio
// conta como problema); o que ja estava concluido, "Só no relatório" (pela prova gravada, sem regravar o banco).
//
// Com as pecas de PRODUCAO, contra um PostgREST de mentira na porta (o supabase-js de verdade fala com ele):
//   A. concluir (amb-devolucoes/lib-AMB/rotas-admin-AMB.js, modelo da fabrica) guarda a fila no `tipo` na mesma gravacao —
//      so do card que ainda esta na fila lida; nao toca em quem ja tem tipo proprio; no modelo da GOOD nao le nem mexe no tipo;
//   B. Defeitos: o filtro de "ativos" da AMB e da Girassol (lib/empresas.js) e a busca do mesmo SKU em defeito (a
//      canibalizacao) enxergam o problema concluido — e NAO o concluido de antes, sem a marca;
//   C. reabrir (vinculo errado): volta pra fila de origem e o `tipo` volta ao generico;
//   D. o relatorio (lib/rotas-relatorios.js): o concluido novo conta pela fila guardada; o de antes, so com PROVA
//      (defeito_qtd, localizacao ou item com condicao 'defeito'); o par dividido concluido continua 100% problema; o
//      filtro "problema" traz os concluidos de antes e filtra depois de traduzir; a GOOD nao muda.
const path = require('path');
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const registrarAdmin = require('../amb-devolucoes/lib-AMB/rotas-admin-AMB');
const registrarRelatorios = require('../lib/rotas-relatorios');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const pedir = (porta, metodo, caminho) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: metodo }, (res) => {
    let c = ''; res.on('data', (d) => { c += d; }); res.on('end', () => { let j = null; try { j = JSON.parse(c); } catch (e) { j = c; } resolve({ st: res.statusCode, j }); });
  });
  r.on('error', reject); r.end();
});
const sobe = async (montar) => { const app = express(); app.use(express.json()); montar(app); const srv = app.listen(0); await new Promise((r) => srv.once('listening', r)); return { srv, porta: srv.address().port }; };

(async () => {
  const T = 'devolucoes_amb';
  const linhas = () => [
    { id: 1, tipo: 'devolucao', status: 'problema', produto_sku: 'LIXA', defeito_qtd: 1, localizacao: 'D-01', criado_em: '2026-12-10T12:00:00Z' },
    { id: 2, tipo: 'devolucao', status: 'aprovado', produto_sku: 'LIXA', criado_em: '2026-12-10T12:01:00Z' },
    { id: 3, tipo: 'devolucao', status: 'divergente', produto_sku: 'COLA', criado_em: '2026-12-10T12:02:00Z' },
    { id: 4, tipo: 'defeito_estoque', status: 'concluido', produto_sku: 'LIXA', defeito_qtd: 2, localizacao: 'D-02', criado_em: '2026-12-01T12:00:00Z' },
    // o concluido de ANTES deste conserto: era problema (tem a prova), mas ficou sem a marca
    { id: 5, tipo: 'devolucao', status: 'concluido', produto_sku: 'LIXA', defeito_qtd: 1, localizacao: 'D-03', criado_em: '2026-11-01T12:00:00Z', data_concluido: '2026-11-02T12:00:00Z' },
    { id: 6, tipo: null, status: 'problema', produto_sku: 'BROCA', criado_em: '2026-12-10T12:03:00Z' },
    { id: 7, tipo: 'recuperado', status: 'problema', produto_sku: 'LIXA', criado_em: '2026-12-10T12:04:00Z' },
    { id: 8, tipo: 'devolucao', status: 'problema', produto_sku: 'LIXA', nf_devolucao_id_bling: null, criado_em: '2026-12-10T12:05:00Z' },
  ];
  const pg = await subirPostgrest({ tabelas: { [T]: linhas() } });
  const sb = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false } });
  const reg = (id) => pg.tabela(T).find((x) => x.id === id);
  const depsBase = { supabase: sb, requerAdmin: (q, s, n) => n(), adminOk: () => true, sleep: async () => {}, tabelaDevolucoes: T };

  // ═══ A — concluir, no modelo da FABRICA ═══
  const fab = await sobe((app) => registrarAdmin(app, Object.assign({}, depsBase, { triagemNoTipo: false })));
  try {
    let r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/1');
    ok(r.st === 200 && r.j.ok === true && reg(1).status === 'concluido' && reg(1).tipo === 'problema' && !!reg(1).data_concluido,
      '⚠️ A303: concluir um PROBLEMA guarda a fila no tipo — status concluido, tipo problema: ' + JSON.stringify([reg(1).tipo, reg(1).status]));
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/2');
    ok(r.st === 200 && reg(2).status === 'concluido' && reg(2).tipo === 'aprovado', '  o aprovado concluido fica tipo aprovado: ' + JSON.stringify([reg(2).tipo, reg(2).status]));
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/3');
    ok(r.st === 200 && reg(3).status === 'concluido' && reg(3).tipo === 'divergente', '  e o divergente, tipo divergente');
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/6');
    ok(r.st === 200 && reg(6).status === 'concluido' && reg(6).tipo === 'problema', '  tipo vazio (nulo) tambem e o generico: guarda a fila');
    // quem ja tem tipo PROPRIO nao e tocado: o lancado como defeito, o recuperado
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/7');
    ok(r.st === 200 && reg(7).status === 'concluido' && reg(7).tipo === 'recuperado', '⚠️ tipo proprio (recuperado) NAO vira "problema" ao concluir: ' + JSON.stringify([reg(7).tipo, reg(7).status]));
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/4');
    ok(r.st === 200 && reg(4).tipo === 'defeito_estoque' && reg(4).status === 'concluido', '  o defeito de estoque continua defeito de estoque');
    // ja concluido (o de antes): concluir de novo nao inventa fila
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/5');
    ok(r.st === 200 && reg(5).tipo === 'devolucao' && reg(5).status === 'concluido', '  o que ja estava concluido sem a marca continua sem (o banco nao e regravado pelo passado)');
    // id que nao existe: nada e gravado e a resposta DIZ (Codex A299, 23/12 — antes respondia ok:true sem gravar)
    r = await pedir(fab.porta, 'PUT', '/api/admin/concluir/999');
    ok(r.st === 404 && r.j.ok === false && pg.tabela(T).length === 8, '  id que nao existe: 404 ok:false e nada e criado');
    // a fila mudou entre a leitura e a gravacao: nada gravado, 409
    { const antes = pg.pedidos.length; let trocou = false;
      const sbCorrida = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false }, global: { fetch: async (url, opt) => {
        const resp = await fetch(url, opt);
        if (!trocou && String((opt && opt.method) || 'GET') === 'GET' && String(url).includes('/' + T)) { trocou = true; reg(8).status = 'aprovado'; }   // outro admin moveu o card logo depois da leitura
        return resp;
      } } });
      const cor = await sobe((app) => registrarAdmin(app, Object.assign({}, depsBase, { supabase: sbCorrida, triagemNoTipo: false })));
      try {
        r = await pedir(cor.porta, 'PUT', '/api/admin/concluir/8');
        ok(r.st === 409 && r.j.ok === false && /mudou enquanto eu concluia/.test(r.j.erro) && reg(8).status === 'aprovado' && reg(8).tipo === 'devolucao' && !reg(8).data_concluido,
          '⚠️ o card mudou de fila no meio: 409 e NADA gravado (nao conclui como "problema" o que virou aprovado): ' + JSON.stringify([r.st, reg(8).tipo, reg(8).status]));
        ok(pg.pedidos.length > antes, '  (a leitura e a gravacao foram ao banco)');
        r = await pedir(cor.porta, 'PUT', '/api/admin/concluir/8');
        ok(r.st === 200 && reg(8).status === 'concluido' && reg(8).tipo === 'aprovado', '  de novo, com a fila de agora: conclui como aprovado');
      } finally { cor.srv.close(); }
    }
    // (Codex #685) a PECA GANHOU DESTINO entre a leitura e a gravacao: o ciclo de defeitos troca o `tipo` (recuperado /
    // descartado) e deixa o `status` — a conclusao nao pode passar por cima. Com o tipo lido 'devolucao' e com o tipo vazio.
    for (const [idc, tipoAntes, destino] of [[9, 'devolucao', 'recuperado'], [10, null, 'descartado']]) {
      pg.tabela(T).push({ id: idc, tipo: tipoAntes, status: 'problema', produto_sku: 'LIXA', defeito_qtd: 1, criado_em: '2026-12-10T12:06:00Z' });
      let trocou = false;
      const sbCorrida = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false }, global: { fetch: async (url, opt) => {
        const resp = await fetch(url, opt);
        if (!trocou && String((opt && opt.method) || 'GET') === 'GET' && String(url).includes('/' + T)) { trocou = true; reg(idc).tipo = destino; }   // autorizaram o destino da peca logo depois da leitura
        return resp;
      } } });
      const cor = await sobe((app) => registrarAdmin(app, Object.assign({}, depsBase, { supabase: sbCorrida, triagemNoTipo: false })));
      try {
        r = await pedir(cor.porta, 'PUT', '/api/admin/concluir/' + idc);
        ok(r.st === 409 && r.j.ok === false && reg(idc).tipo === destino && reg(idc).status === 'problema' && !reg(idc).data_concluido,
          '⚠️ Codex #685: a peca virou "' + destino + '" no meio (tipo lido: ' + JSON.stringify(tipoAntes) + ') — 409, o destino dela NAO e desfeito: ' + JSON.stringify([r.st, reg(idc).tipo, reg(idc).status]));
        r = await pedir(cor.porta, 'PUT', '/api/admin/concluir/' + idc);
        ok(r.st === 200 && reg(idc).status === 'concluido' && reg(idc).tipo === destino, '  de novo: conclui e o tipo continua "' + destino + '"');
      } finally { cor.srv.close(); }
    }

    // Codex (PR 685, P2): o `tipo` mudou entre a leitura e a gravacao (recuperacao/descarte autorizado no meio, o `status`
    // intacto): a gravacao nao pode sobrescrever o desfecho fisico com "problema" — 409 e nada gravado. Vale p/ tipo nulo tambem.
    for (const tipoInicial of ['devolucao', null]) {
      const antesDoCard = JSON.stringify(reg(8));
      Object.assign(reg(8), { tipo: tipoInicial, status: 'problema', data_concluido: null });
      let trocou = false;
      const sbTipo = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false }, global: { fetch: async (url, opt) => {
        const resp = await fetch(url, opt);
        if (!trocou && String((opt && opt.method) || 'GET') === 'GET' && String(url).includes('/' + T)) { trocou = true; reg(8).tipo = 'recuperado'; }   // so o tipo muda; o status continua 'problema'
        return resp;
      } } });
      const ct = await sobe((app) => registrarAdmin(app, Object.assign({}, depsBase, { supabase: sbTipo, triagemNoTipo: false })));
      try {
        const rt = await pedir(ct.porta, 'PUT', '/api/admin/concluir/8');
        ok(rt.st === 409 && reg(8).tipo === 'recuperado' && reg(8).status === 'problema' && !reg(8).data_concluido,
          '⚠️ PR 685: o tipo (' + tipoInicial + ') virou recuperado no meio: 409 e o desfecho fisico NAO e desfeito: ' + JSON.stringify([rt.st, reg(8).tipo, reg(8).status]));
      } finally { ct.srv.close(); }
      Object.assign(reg(8), JSON.parse(antesDoCard));
    }

    // ═══ B — Defeitos enxergam o problema concluido (e nao o concluido de antes) ═══
    const { obterEmpresa } = require('../lib/empresas');
    for (const id of ['ambtotal', 'girassol']) {
      const cfg = obterEmpresa(id);
      const ativos = cfg && cfg.defeitos && cfg.defeitos.ativos;
      ok(/tipo\.eq\.defeito_estoque/.test(ativos) && /status\.eq\.problema/.test(ativos) && /and\(tipo\.eq\.problema,status\.eq\.concluido\)/.test(ativos),
        '⚠️ A303: os ativos da ' + id + ' incluem o problema CONCLUIDO (sem perder os dois de sempre): ' + ativos);
      const { data, error } = await sb.from(T).select('id').or(ativos).order('id', { ascending: true });
      ok(!error && JSON.stringify((data || []).map((x) => x.id)) === '[1,4,6]',
        '  no banco: o defeito de estoque (4) e os problemas concluidos (1, 6); o concluido de antes (5), o aprovado e o recuperado ficam fora: ' + JSON.stringify((data || []).map((x) => x.id)) + (error ? ' ' + error.message : ''));
    }
    const good = obterEmpresa('good');
    ok(good.defeitos.ativos === 'and(tipo.eq.problema,status.eq.concluido),tipo.eq.defeito_estoque', '  a GOOD continua como era');
    // a canibalizacao (o mesmo SKU guardado em defeito) — a peca de producao da fabrica
    { const fonte = require('fs').readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'supabase-AMB.js'), 'utf8');
      const { entreMarcadores } = require('./_recorte');
      const bloco = entreMarcadores(fonte, 'async function defeitosDoSku(', "require('../../lib/defeitos-doadores')");
      const m = /\.or\('([^']+)'\)/.exec(bloco);
      ok(!!m, '  defeitosDoSku tem o filtro dos guardados em defeito');
      const { data } = await sb.from(T).select('id').eq('produto_sku', 'LIXA').or(m ? m[1] : 'id.eq.0').order('id', { ascending: true });
      ok(JSON.stringify((data || []).map((x) => x.id)) === '[1,4]', '⚠️ A303: a busca do mesmo SKU em defeito acha o problema concluido (1) alem do defeito de estoque (4): ' + JSON.stringify((data || []).map((x) => x.id)));
    }

    // ═══ C — reabrir (vinculo errado): fila de origem, e o tipo volta ao generico — a rota de PRODUCAO ═══
    { const CH_VENDA = '35260927548456000147550010001274061820750644', CH_OUTRA = '35260927548456000147550010001299991820750600';
      const XML = '<nfeProc><NFe><infNFe Id="NFe1"><ide><NFref><refNFe>' + CH_OUTRA + '</refNFe></NFref></ide></infNFe></NFe></nfeProc>';
      const errado = (id, tipo) => ({ id, tipo, status: 'concluido', produto_sku: 'LIXA', nf_chave: CH_VENDA, nf_numero: '127406', nf_devolucao_id_bling: 'O1', nf_devolucao_numero: '129356', data_concluido: '2026-12-11T09:20:00Z', criado_em: '2026-12-10T13:00:00Z' });
      pg.tabela(T).push(errado(20, 'problema'), errado(21, 'devolucao'), errado(22, 'problema'), errado(23, 'recuperado'));
      const fetchDeAntes = global.fetch;
      global.fetch = async (u, o) => (String(u).indexOf('x://') === 0 ? { ok: true, text: async () => XML } : fetchDeAntes(u, o));   // o XML da devolucao (de OUTRA venda)
      let trocar22 = false, trocou22 = false;
      const sbR = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false }, global: { fetch: async (url, opt) => {
        const resp = await fetchDeAntes(url, opt);
        if (trocar22 && !trocou22 && String((opt && opt.method) || 'GET') === 'GET' && /id=eq\.22\b/.test(String(url))) { trocou22 = true; reg(22).tipo = 'recuperado'; }   // a peca ganhou destino logo depois da leitura
        return resp;
      } } });
      const depsR = Object.assign({}, depsBase, { supabase: sbR, triagemNoTipo: false,
        buscarNFePorId: async (id) => ({ ok: true, data: { data: { id, numero: '129356', contato: { nome: 'Outro Cliente Silva' }, xml: 'x://' + id } } }) });
      const rea = await sobe((app) => registrarAdmin(app, depsR));
      try {
        const ids = '20,21,22,23';
        let r = await pedir(rea.porta, 'GET', '/api/admin/reconferir-vinculo?ids=' + ids);
        ok(r.st === 200 && r.j.aplicado === false && r.j.resultados.length === 4 && r.j.resultados.every((x) => /VINCULO ERRADO/.test(x.resultado)) && reg(20).status === 'concluido',
          '  reabrir, sem confirmar: so mostra (nada muda): ' + JSON.stringify(r.j.resultados && r.j.resultados.map((x) => x.resultado.slice(0, 40))));
        ok(/reabre em problema$/.test(r.j.resultados[0].resultado) && /reabre em aprovado$/.test(r.j.resultados[1].resultado),
          '⚠️ A303: a fila de origem vem do tipo guardado — o problema concluido volta pra PROBLEMA; o concluido de antes, pra aprovado (como era)');
        const token = new URLSearchParams(String(r.j.confirmar_url || '').split('?')[1] || '').get('token');
        trocar22 = true;
        r = await pedir(rea.porta, 'GET', '/api/admin/reconferir-vinculo?ids=' + ids + '&confirmar=1&token=' + token);
        ok(r.st === 200 && r.j.aplicado === true && reg(20).status === 'problema' && reg(20).tipo === 'devolucao' && reg(20).nf_devolucao_id_bling === null && reg(20).data_concluido === null,
          '⚠️ A303: reaberto — a fila volta a morar no status (problema) e o tipo volta ao generico: ' + JSON.stringify([reg(20).tipo, reg(20).status, reg(20).nf_devolucao_id_bling]));
        ok(reg(21).status === 'aprovado' && reg(21).tipo === 'devolucao' && reg(21).nf_devolucao_id_bling === null, '  o concluido de antes: reaberto em aprovado, tipo generico como estava');
        ok(trocou22 && reg(22).tipo === 'recuperado' && reg(22).status === 'concluido' && reg(22).nf_devolucao_id_bling === 'O1' && /MUDOU enquanto eu conferia/.test(r.j.resultados[2].resultado),
          '⚠️ Codex #685: a peca ganhou destino no meio da reabertura — nada desfeito, o "recuperado" NAO vira generico: ' + JSON.stringify([reg(22).tipo, reg(22).status, r.j.resultados[2].resultado.slice(0, 50)]));
        ok(reg(23).status === 'aprovado' && reg(23).tipo === 'recuperado' && reg(23).nf_devolucao_id_bling === null, '  quem ja tinha tipo proprio (recuperado): reabre como sempre, sem trocar o tipo');
      } finally { rea.srv.close(); global.fetch = fetchDeAntes; }
    }
  } finally { fab.srv.close(); }

  // ═══ A' — concluir, no modelo da GOOD (a fila ja mora no tipo): nao le, nao mexe no tipo ═══
  { const TG = 'devolucoes';
    const pg2 = await subirPostgrest({ tabelas: { [TG]: [{ id: 1, tipo: 'problema', status: 'pendente' }, { id: 2, tipo: 'aprovado', status: 'pendente' }] } });
    const sb2 = createClient(pg2.url, 'chave-de-teste', { auth: { persistSession: false } });
    const g = await sobe((app) => registrarAdmin(app, Object.assign({}, depsBase, { supabase: sb2, tabelaDevolucoes: TG, triagemNoTipo: true })));
    try {
      const r = await pedir(g.porta, 'PUT', '/api/admin/concluir/1');
      const feitos = pg2.pedidos.filter((p) => p.tabela === TG);
      ok(r.st === 200 && pg2.tabela(TG)[0].tipo === 'problema' && pg2.tabela(TG)[0].status === 'concluido' && pg2.tabela(TG)[1].status === 'pendente',
        '  modelo da GOOD: conclui como sempre (tipo intacto, so o card pedido)');
      ok(feitos.length === 1 && feitos[0].metodo === 'PATCH', '  …numa gravacao so, sem leitura antes (' + feitos.map((p) => p.metodo).join(',') + ')');
    } finally { g.srv.close(); await pg2.parar(); }
  }
  await pg.parar();

  // ═══ D — o relatorio ═══
  const fake = (dados) => { const chamadas = []; const q = new Proxy({}, { get(_, prop) { if (prop === 'then') return (res) => res({ data: dados.map((x) => ({ ...x })), error: null }); return (...a) => { chamadas.push([prop, ...a]); return q; }; } }); return { sb: { from: () => q }, chamadas }; };
  const relatorio = async (extra, dados, qs) => {
    const { sb: sbf, chamadas } = fake(dados);
    const s = await sobe((app) => registrarRelatorios(app, Object.assign({ supabase: sbf, requerAdmin: (q, r, n) => n(), tabelas: { devolucoes: 'd', tags: 't', devolucaoTags: 'dt' }, buscarProdutos: null }, extra)));
    try { return { r: (await pedir(s.porta, 'GET', '/api/admin/relatorios/devolucoes?data_inicio=2026-10-01&data_fim=2026-12-31' + (qs || ''))).j, chamadas }; } finally { s.srv.close(); }
  };
  const d = registrarRelatorios.desfechoDoConcluido;
  ok(d({ status: 'concluido', defeito_qtd: 1 }) === 'problema' && d({ status: 'concluido', localizacao: ' D-01 ' }) === 'problema' && d({ status: 'concluido', itens_devolvidos: [{ sku: 'A', condicao: 'bom' }, { sku: 'B', condicao: 'defeito' }] }) === 'problema',
    '⚠️ A303: a prova do problema — quantidade com defeito, onde guardou, ou um item com defeito');
  ok(d({ status: 'concluido' }) === null && d({ status: 'concluido', defeito_qtd: 0, localizacao: '  ', itens_devolvidos: [{ condicao: 'bom' }] }) === null && d({ status: 'concluido', problema_descricao: '[DEVOLUCAO PARCIAL por ana] Recebido: 1 de 2 unidades.' }) === null,
    '  sem prova nao afirma nada (a descricao sozinha nao prova: a devolucao PARCIAL aprovada tambem escreve ali)');
  ok(d({ status: 'problema', defeito_qtd: 1 }) === null && d({ status: 'aprovado', localizacao: 'X' }) === null && d(null) === null, '  e so olha o que esta CONCLUIDO (a fila aberta continua valendo pelo status)');

  const fabrica = { colunaData: 'criado_em', tipoNoStatus: true };
  // o concluido NOVO (a fila guardada no tipo) e o de ANTES (so com prova)
  let x = await relatorio(fabrica, [
    { id: 1, tipo: 'problema', status: 'concluido', produto_sku: 'A', devolucao_tags: [] },
    { id: 2, tipo: 'aprovado', status: 'concluido', produto_sku: 'A', devolucao_tags: [] },
    { id: 3, tipo: 'devolucao', status: 'concluido', produto_sku: 'A', defeito_qtd: 1, localizacao: 'D-01', devolucao_tags: [] },
    { id: 4, tipo: 'devolucao', status: 'concluido', produto_sku: 'A', devolucao_tags: [] },
    { id: 5, tipo: 'devolucao', status: 'problema', produto_sku: 'A', devolucao_tags: [] },
    { id: 6, tipo: 'devolucao', status: 'aprovado', produto_sku: 'A', devolucao_tags: [] },
  ]);
  ok(x.r.cards.totalProblema === 3 && x.r.cards.totalAprovado === 2 && x.r.cards.total === 6,
    '⚠️ A303: problema = o aberto (5), o concluido novo (1) e o concluido de antes com prova (3); aprovado = 2 e 6; o de antes sem prova (4) nao e afirmado: ' + JSON.stringify([x.r.cards.totalProblema, x.r.cards.totalAprovado, x.r.cards.total]));
  ok(/localizacao/.test(x.chamadas.find((c) => c[0] === 'select')[1]) && /defeito_qtd/.test(x.chamadas.find((c) => c[0] === 'select')[1]), '  o relatorio le as colunas da prova');
  // O TESTE DA FICHA: o par da triagem dividida (boas + defeito), os dois concluidos — continua 100% problema
  const par = (tipoP, tipoA) => [
    { id: 1, tipo: tipoP, status: 'concluido', grupo_triagem: 'G', produto_sku: 'A', produto_qtd: 1, defeito_qtd: 1, localizacao: 'D-01', itens_devolvidos: [{ sku: 'A', qtd: 1, valor_unit: 20, condicao: 'defeito' }], devolucao_tags: [] },
    { id: 2, tipo: tipoA, status: 'concluido', grupo_triagem: 'G', produto_sku: 'A', produto_qtd: 2, itens_devolvidos: [{ sku: 'A', qtd: 2, valor_unit: 10, condicao: 'bom' }], devolucao_tags: [] },
  ];
  x = await relatorio(fabrica, par('devolucao', 'devolucao'));
  ok(x.r.cards.total === 1 && x.r.cards.totalProblema === 1 && x.r.cards.percentualProblema === 100,
    '⚠️ A303 (o teste da ficha): o par dividido concluido ANTES — 1 devolucao, 100% problema (era 0%): ' + JSON.stringify([x.r.cards.total, x.r.cards.totalProblema, x.r.cards.percentualProblema]));
  x = await relatorio(fabrica, par('problema', 'aprovado'));
  ok(x.r.cards.total === 1 && x.r.cards.totalProblema === 1 && x.r.cards.percentualProblema === 100, '  e o concluido de agora (a fila no tipo): igual');
  // o filtro "problema": a consulta traz os concluidos genericos junto, e o filtro vale depois de traduzir
  x = await relatorio(fabrica, [
    { id: 3, tipo: 'devolucao', status: 'concluido', produto_sku: 'A', localizacao: 'D-01', devolucao_tags: [] },
    { id: 4, tipo: 'devolucao', status: 'concluido', produto_sku: 'A', devolucao_tags: [] },
    { id: 5, tipo: 'devolucao', status: 'problema', produto_sku: 'A', devolucao_tags: [] },
  ], '&tipo=problema');
  const ou = x.chamadas.filter((c) => c[0] === 'or').map((c) => c[1]).find((s) => /status\.eq\.problema/.test(s));
  ok(ou === 'tipo.eq.problema,and(tipo.eq.devolucao,status.eq.problema),and(tipo.is.null,status.eq.problema),and(tipo.eq.devolucao,status.eq.concluido),and(tipo.is.null,status.eq.concluido)',
    '  filtro problema: a consulta inclui os concluidos genericos — tipo "devolucao" ou vazio, os dois que a traducao trata (' + ou + ')');
  ok(x.r.cards.total === 2 && x.r.cards.totalProblema === 2, '⚠️ …e o concluido SEM prova sai depois de traduzir: 2 problemas (3 e 5), nao 3: ' + JSON.stringify([x.r.cards.total, x.r.cards.totalProblema]));
  x = await relatorio(fabrica, [{ id: 6, tipo: 'devolucao', status: 'aprovado', produto_sku: 'A', devolucao_tags: [] }], '&tipo=aprovado');
  const ouA = x.chamadas.filter((c) => c[0] === 'or').map((c) => c[1]).find((s) => /status\.eq\.aprovado/.test(s));
  ok(ouA === 'tipo.eq.aprovado,and(tipo.eq.devolucao,status.eq.aprovado),and(tipo.is.null,status.eq.aprovado)' && x.r.cards.totalAprovado === 1, '  filtro aprovado: os abertos, sem os concluidos (' + ouA + ')');
  // o registro antigo SEM tipo: com filtro e sem filtro, a MESMA conta (o pre-corte do banco cobre o que a traducao trata)
  const semTipo = [
    { id: 7, tipo: null, status: 'concluido', produto_sku: 'A', defeito_qtd: 2, devolucao_tags: [] },
    { id: 8, tipo: null, status: 'problema', produto_sku: 'A', devolucao_tags: [] },
    { id: 9, tipo: null, status: 'concluido', produto_sku: 'A', devolucao_tags: [] },
  ];
  x = await relatorio(fabrica, semTipo);
  const y = await relatorio(fabrica, semTipo, '&tipo=problema');
  ok(x.r.cards.totalProblema === 2 && y.r.cards.totalProblema === 2 && y.r.cards.total === 2,
    '  registro antigo SEM tipo: 2 problemas sem filtro e 2 com o filtro "problema" (o concluido sem prova nao entra): ' + JSON.stringify([x.r.cards.totalProblema, y.r.cards.totalProblema, y.r.cards.total]));
  // a GOOD (a fila no tipo): nada muda — o concluido com "prova" e tipo aprovado continua aprovado
  x = await relatorio({}, [{ id: 1, tipo: 'aprovado', status: 'concluido', produto_sku: 'A', defeito_qtd: 1, localizacao: 'D-01', devolucao_tags: [] }, { id: 2, tipo: 'problema', status: 'concluido', produto_sku: 'A', devolucao_tags: [] }]);
  ok(x.r.cards.totalAprovado === 1 && x.r.cards.totalProblema === 1, '  GOOD: o relatorio continua lendo so o tipo');

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
