'use strict';
// A321 (auditoria do Codex, 14/12/2026) — O ESTORNO SEM RETORNO DA GOOD REGISTRA (a tabela dela exige o shipment_id).
//
// O registro de um caso novo (sem bipagem) nao mandava `shipment_id`; na tabela da GOOD a coluna e obrigatoria e sem
// padrao: o banco recusava e a rota voltava 500. AMB e Girassol aceitavam o mesmo cenario.
//
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao), pela rota do painel:
//   1. o caso novo registra (200) nas 3 — um card, so rascunho, na fila das aprovadas;
//   2. de novo (e dois cliques ao mesmo tempo): continua UM card (identidade pela solicitacao);
//   3. outra solicitacao do MESMO pedido: outro card;
//   4. na GOOD o card leva um identificador sintetico e explicito (nao e rastreio) — e o painel nao o mostra como
//      "Shipment"; nas outras, o campo segue vazio, como era;
//   5. zero caixas recebidas: sem selo de "caixa 1 de N", e o WMS fica sabendo que nao chegou peca (sem_chegada).
// Roda com: node test/sem-retorno-good-registra.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
const marcadores = require('../lib/marcadores-estornada');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };

const EMPRESAS = [
  { nome: 'GOOD', chave: 'good', rota: '', sufixo: '', cookie: 'sessao' },
  { nome: 'AMB', chave: 'ambtotal', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb' },
  { nome: 'Girassol', chave: 'girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol' },
];
const ADMIN = 'chave-admin-de-teste-0123456789abcdef';

(async () => {
  // a peca do identificador
  ok(marcadores.rastreioSintetico('caso 1/2') === 'SEM-RETORNO-caso_1_2' && marcadores.ehRastreioSintetico('SEM-RETORNO-x') && !marcadores.ehRastreioSintetico('BR123') && !marcadores.ehRastreioSintetico(null),
    '  o identificador sintetico: prefixo proprio, sem caractere estranho, e se reconhece');
  ok(marcadores.rastreioSintetico('') === 'SEM-RETORNO-sem-identificacao' && marcadores.rastreioSintetico('x'.repeat(200)).length <= 'SEM-RETORNO-'.length + 80, '  sem chave nao fica vazio; chave comprida e cortada');

  let pg = null, rest = null, s = null;
  try {
    pg = await subirPostgres();
    rest = await subirPostgrestReal(pg);
    const chave = rest.chave('service_role');
    const env = {
      SUPABASE_URL: rest.url, SUPABASE_KEY: chave, GOOD_SUPABASE_URL: rest.url, GOOD_SUPABASE_KEY: chave, ADMIN_KEY: ADMIN,
      USERS: 'esto:s1:Estoquista,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Estoquista,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
      SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    };
    for (const e of EMPRESAS.slice(1)) {
      env[e.prefixo + 'SUPABASE_URL'] = rest.url; env[e.prefixo + 'SUPABASE_KEY'] = chave;
      env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono';
      env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789';
    }
    s = await subir({ env, tetoMs: 60000 });
    ok(s.subiu, '⚠️ o server.js subiu falando com o PostgREST de verdade' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');

    for (const [i, e] of EMPRESAS.entries()) {
      console.log('\n── ' + e.nome);
      const T = 'devolucoes' + e.sufixo;
      const rl = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const dono = ((rl.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
      const pedido = '34000' + i + '0000001';
      const caso = (k) => ({ pedido, chave_caso: 'sol-' + i + '-' + k, marketplace: 'tiktok', produto: 'Luminaria de teste', sku: 'LUM-' + e.nome, qtd: 1, nf_numero: '99' + i + k, cliente: 'Cliente De Teste', entrada_estoque: false });
      const registrar = (c) => s.pedir(e.rota + '/api/admin/sem-retorno/registrar', { metodo: 'POST', cookie: dono, corpo: c });
      const linhas = () => JSON.parse(pg.sql(`select coalesce(json_agg(t), '[]'::json) from public.${T} t where order_id = '${pedido}'`) || '[]');

      const r1 = await registrar(caso('a')), j1 = json(r1) || {};
      ok(r1.status === 200 && j1.ok === true && j1.id && j1.ja_existia === false, '⚠️ A321 ' + e.nome + ': o estorno sem retorno NOVO registra (a GOOD respondia 500: faltava o campo obrigatorio) — ' + r1.status + ' ' + String(r1.corpo).slice(0, 200));
      let l = linhas();
      ok(l.length === 1 && marcadores.ler(l[0].problema_descricao).veio_do_card === true && marcadores.ler(l[0].problema_descricao).so_rascunho === true, '  um card, com o marcador da estornada (so rascunho)');
      if (e.nome === 'GOOD') ok(l[0] && l[0].shipment_id === 'SEM-RETORNO-sol-' + i + '-a' && marcadores.ehRastreioSintetico(l[0].shipment_id), '⚠️ A321 GOOD: o card leva o identificador sintetico da SOLICITACAO (nao um rastreio): ' + (l[0] && l[0].shipment_id));
      else ok(l[0] && l[0].shipment_id == null, '  ' + e.nome + ': o campo do rastreio segue vazio, como era (a tabela aceita): ' + JSON.stringify(l[0] && l[0].shipment_id));

      const r2 = await registrar(caso('a')), j2 = json(r2) || {};
      ok(r2.status === 200 && j2.ja_existia === true && String(j2.id) === String(j1.id) && linhas().length === 1, '⚠️ A321 ' + e.nome + ': registrar de novo devolve o MESMO card (um unico cartao de rascunho)');
      const [ra, rb] = await Promise.all([registrar(caso('b')), registrar(caso('b'))]);
      const ja = json(ra) || {}, jb = json(rb) || {};
      l = linhas();
      ok(ra.status === 200 && rb.status === 200 && l.filter((x) => String(x.problema_descricao).includes('[caso:sol-' + i + '-b]')).length === 1 && String(ja.id) === String(jb.id),
        '⚠️ A321 ' + e.nome + ': dois cliques ao mesmo tempo numa solicitacao nova: UM card, e os dois recebem o mesmo id (' + l.length + ' linhas no pedido)');
      ok(l.length === 2, '  outra solicitacao do mesmo pedido e OUTRO card (2 no pedido): ' + l.length);

      // a fila fiscal: o card la, so rascunho, sem "Shipment" de mentira e sem selo de caixa
      const fila = json(await s.pedir(e.rota + '/api/admin/devolucoes', { cookie: dono })) || {};
      const cards = (fila.aprovadas || []).filter((d) => String(d.order_id) === pedido);
      ok(cards.length === 2 && cards.every((d) => d.so_rascunho === true && !d.parcial), '⚠️ A321 ' + e.nome + ': na fila, os 2 cards so-rascunho, sem selo de "caixa 1 de N" (zero caixas recebidas)');

      // o WMS: nao chegou peca pra guardar
      const idNF = '77' + i + '001';
      pg.sql(`update public.${T} set nf_devolucao_id_bling = '${idNF}' where id = '${j1.id}'`);
      const tri = await new Promise((resolve) => {   // (a rota interna pede a chave do servico no cabecalho)
        const dados = JSON.stringify({ empresa: e.chave, ids: [idNF] });
        const rq = require('http').request({ host: '127.0.0.1', port: s.porta, path: '/api/interno/triagem-da-devolucao', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(dados), 'x-admin-key': ADMIN } },
          (rs) => { let c = ''; rs.on('data', (x) => { c += x; }); rs.on('end', () => { try { resolve(JSON.parse(c)); } catch (er) { resolve({}); } }); });
        rq.on('error', () => resolve({})); rq.end(dados);
      });
      const it = tri.triagens && tri.triagens[idNF] && tri.triagens[idNF].itens[0];
      ok(it && it.sem_chegada === 1 && it.boas === 0 && it.defeito === 0, '⚠️ A321 ' + e.nome + ': pro WMS, zero caixas recebidas (sem_chegada 1, boas 0) — ' + JSON.stringify(it || tri));
    }
    const errosBanco = rest.pedidos.filter((p) => p.status >= 400);
    ok(errosBanco.length === 0, '⚠️ nenhuma gravacao/consulta recusada pelo PostgREST de verdade' + (errosBanco.length ? ': ' + errosBanco.slice(0, 3).map((p) => p.status + ' ' + p.caminho + ' ' + String(p.erro || '').slice(0, 120)).join(' | ') : ''));
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
    if (s && s.fimDoLog) console.log(s.fimDoLog());
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }

  // o painel: o identificador sintetico nao aparece como "Shipment"
  {
    require('./_fonte-painel');
    const html = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'public-AMB', 'painel-AMB.html'), 'utf8');
    const i = html.indexOf('function rotuloShipment('), f = html.indexOf("return ' · <strong>Shipment:</strong>", i);
    ok(i >= 0 && f > i, '  achei rotuloShipment no painel');
    const ctx = { escapeHtml: (x) => String(x) }; vm.createContext(ctx);
    vm.runInContext(html.slice(i, html.indexOf('}', f) + 1), ctx);
    ok(ctx.rotuloShipment('SEM-RETORNO-sol-1') === '', '⚠️ A321 painel: o identificador sintetico NAO vira "Shipment: SEM-RETORNO-…" no card');
    ok(/Shipment/.test(ctx.rotuloShipment('44000111222')) && /Chave NF-e/.test(ctx.rotuloShipment('3'.repeat(44))) && ctx.rotuloShipment('') === '', '  o rastreio de verdade e a chave da NF seguem como eram');
  }
  console.log(falhas === 0 ? '\n✅ o estorno sem retorno registra nas 3 empresas: um card de rascunho, zero caixas recebidas' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
