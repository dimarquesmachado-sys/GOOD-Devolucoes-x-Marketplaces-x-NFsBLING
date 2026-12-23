'use strict';
// A320 (auditoria do Codex, 14/12/2026) — A FICHA DE DEFEITO DA GOOD GRAVA (o card dela e uuid, as tabelas de apoio eram numero).
//
// O card da GOOD (devolucoes.id) e UUID; `defeito_comentarios`, `defeito_pedidos` e `pecas_retiradas` guardavam a
// referencia como bigint: comentar, anotar a peca retirada e pedir recuperacao davam 500 na GOOD (e a ficha lia vazio).
// No conserto da triagem, o servidor fazia `Number(doador)` → NaN → pulava a retirada. Na AMB/Girassol (id numerico)
// tudo funcionava. O conserto: `sql/2026-12-23-good-ficha-defeito-uuid.sql` (o dono roda) + o id como TEXTO no servidor.
//
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao + o SQL novo):
//   1. comentar, anotar retirada (com destino) e pedir recuperacao com doador: 200 nas 3, e a linha gravada aponta o card;
//   2. a ficha le de volta o comentario, a retirada, o pedido — e, no card de destino, a peca recebida;
//   3. o conserto da triagem com doador anota a retirada no card doador (GOOD: uuid; AMB: numero);
//   4. o SQL: rodar de novo nao muda nada nem perde linha; com linha numerica antiga ele PARA e nao troca o tipo;
//      AMB e Girassol seguem bigint.
// Roda com: node test/ficha-good-id-uuid.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
const fs = require('fs'); const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
const ARQ_SQL = path.join(__dirname, '..', 'sql', '2026-12-23-good-ficha-defeito-uuid.sql');

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao', data: 'created_at', linha: { tipo: 'problema', status: 'concluido' }, uuid: true },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb', data: 'criado_em', linha: { tipo: 'devolucao', status: 'problema' } },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', data: 'criado_em', linha: { tipo: 'devolucao', status: 'problema' } },
];
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

(async () => {
  let pg = null, rest = null, s = null;
  try {
    pg = await subirPostgres();
    const tipo = (t, c) => pg.sql(`select data_type from information_schema.columns where table_schema='public' and table_name='${t}' and column_name='${c}'`).trim();
    const QUATRO = [['defeito_comentarios', 'defeito_id'], ['defeito_pedidos', 'defeito_id'], ['pecas_retiradas', 'defeito_id'], ['pecas_retiradas', 'destino_defeito_id']];
    const tipos = () => QUATRO.map(([t, c]) => tipo(t, c)).join(',');

    // ── o SQL (ele ja entrou no banco de teste: e mais novo que o export do schema)
    console.log('── o SQL do dono');
    ok(tipo('devolucoes', 'id') === 'uuid', '  (o card da GOOD e uuid, como em producao)');
    ok(tipos() === 'uuid,uuid,uuid,uuid', '⚠️ A320: depois do SQL, as 4 referencias da GOOD sao uuid — ' + tipos());
    ok(['_amb', '_girassol'].every((x) => QUATRO.map(([t, c]) => tipo(t + x, c)).join(',') === 'bigint,bigint,bigint,bigint'), '⚠️ A320: AMB e Girassol NAO mudam (seguem bigint, como o card delas)');
    // com linha numerica antiga, o SQL para e nao troca nada
    pg.sql(`alter table public.pecas_retiradas alter column defeito_id type bigint using null; alter table public.defeito_comentarios alter column defeito_id type bigint using null;
            insert into public.pecas_retiradas (defeito_id, peca) values (77, 'cupula')`);
    let erro = '';
    try { pg.sql(fs.readFileSync(ARQ_SQL, 'utf8')); } catch (e) { erro = String(e.message || e); }
    ok(/pecas_retiradas\.defeito_id tem 1 linha/.test(erro) && tipo('pecas_retiradas', 'defeito_id') === 'bigint' && tipo('defeito_comentarios', 'defeito_id') === 'bigint' && pg.sql('select count(*) from public.pecas_retiradas').trim() === '1',
      '⚠️ A320: com linha numerica antiga o SQL PARA, nao troca tipo nenhum e nao apaga a linha — ' + erro.slice(0, 120));
    pg.sql('delete from public.pecas_retiradas');
    pg.sql(fs.readFileSync(ARQ_SQL, 'utf8'));
    ok(tipos() === 'uuid,uuid,uuid,uuid', '  sem a linha, o SQL troca as que faltavam: ' + tipos());

    rest = await subirPostgrestReal(pg);
    const chave = rest.chave('service_role');
    const env = {
      SUPABASE_URL: rest.url, SUPABASE_KEY: chave, GOOD_SUPABASE_URL: rest.url, GOOD_SUPABASE_KEY: chave,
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
      const T = 'devolucoes' + e.sufixo, COM = 'defeito_comentarios' + e.sufixo, PED = 'defeito_pedidos' + e.sufixo, PEC = 'pecas_retiradas' + e.sufixo;
      const card = (n) => pg.sql(`insert into public.${T} (tipo, status, shipment_id, order_id, produto_sku, produto_titulo, produto_qtd, defeito_qtd, problema_descricao, localizacao, marketplace, ${e.data}) values (`
        + [lit(e.linha.tipo), lit(e.linha.status), lit('64' + i + '000000' + n), lit('35000' + i + '00000' + n), lit('LUM-' + e.nome), lit('Luminaria de teste'), 2, 2, lit('cupula trincada'), lit('DEF-01'), lit('ml'), lit('2026-12-1' + n + 'T12:00:00Z')].join(', ') + ') returning id').trim().split('\n')[0];
      const linhas = (t, onde) => JSON.parse(pg.sql(`select coalesce(json_agg(x), '[]'::json) from public.${t} x where ${onde}`) || '[]');
      const A = card(1), B = card(2);   // A = a peca da ficha; B = a que recebe a parte / a doadora
      ok(e.uuid ? (RE_UUID.test(A) && RE_UUID.test(B)) : (/^\d+$/.test(A) && /^\d+$/.test(B)), '  (o id do card e ' + (e.uuid ? 'uuid' : 'numero') + ': ' + A + ')');
      const login = async (u, senha) => { const r = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: u, senha } }); return ((r.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0]; };
      const esto = await login('esto', 's1');
      const mandar = (caminho, corpo) => s.pedir(e.rota + caminho, { metodo: 'POST', cookie: esto, corpo });

      // 1. comentar
      const c = await mandar('/api/defeitos/' + A + '/comentario', { texto: 'cupula trincada na borda' }), cj = json(c) || {};
      ok(c.status === 200 && cj.ok === true && linhas(COM, `defeito_id = ${lit(A)}`).length === 1, '⚠️ A320 ' + e.nome + ': comentar na ficha grava (a GOOD respondia 500) — ' + c.status + ' ' + String(c.corpo).slice(0, 140));

      // 2. peca retirada, com o destino
      const p = await mandar('/api/defeitos/' + A + '/peca-retirada', { peca: 'reator', usada_em: 'montar a ' + B, destino_defeito_id: B }), pj = json(p) || {};
      const lp = linhas(PEC, `defeito_id = ${lit(A)}`);
      ok(p.status === 200 && pj.ok === true && lp.length === 1 && String(lp[0].destino_defeito_id) === String(B) && lp[0].peca === 'reator',
        '⚠️ A320 ' + e.nome + ': a peca retirada grava, com QUEM perdeu e QUEM recebeu — ' + p.status + ' ' + String(p.corpo).slice(0, 140));

      // 3. pedido de recuperacao, com doador
      const q = await mandar('/api/defeitos/pedido', { tipo: 'recuperado', defeito_id: A, sku: 'LUM-' + e.nome, titulo: 'Luminaria de teste', quantidade: 1, solicitacao: 'envio-a320-' + i + '-0001', doadores: [{ defeito_id: B, peca: 'cupula' }] }), qj = json(q) || {};
      const lq = linhas(PED, `defeito_id = ${lit(A)}`);
      ok(q.status === 200 && qj.ok === true && lq.length === 1 && !(qj.retiradas_pendentes || []).length, '⚠️ A320 ' + e.nome + ': pedir a recuperacao grava (a GOOD respondia 500) — ' + q.status + ' ' + String(q.corpo).slice(0, 160));
      ok(linhas(PEC, `defeito_id = ${lit(B)} and peca = 'cupula'`).length === 1, '⚠️ A320 ' + e.nome + ': e a retirada do DOADOR do pedido foi anotada no card dele');

      // 4. a ficha le tudo de volta
      const f = json(await s.pedir(e.rota + '/api/defeitos/ficha/' + A, { cookie: esto })) || {};
      ok(f.ok === true && String((f.item || {}).id) === String(A) && (f.comentarios || []).some((x) => x.texto === 'cupula trincada na borda') && (f.pecas_retiradas || []).length === 1 && (f.pedidos || []).length === 1,
        '⚠️ A320 ' + e.nome + ': a ficha mostra o comentario, a retirada e o pedido — ' + JSON.stringify({ com: (f.comentarios || []).length, pec: (f.pecas_retiradas || []).length, ped: (f.pedidos || []).length }));
      const fb = json(await s.pedir(e.rota + '/api/defeitos/ficha/' + B, { cookie: esto })) || {};
      ok(fb.ok === true && (fb.pecas_recebidas || []).some((x) => x.peca === 'reator' && String(x.defeito_id) === String(A)) && (fb.pecas_retiradas || []).some((x) => x.peca === 'cupula'),
        '⚠️ A320 ' + e.nome + ': a ficha do OUTRO card mostra a peca que recebeu (e a que cedeu)');

      // 5. o conserto da triagem com doador (a rota da GOOD convertia o doador pra numero: NaN, retirada pulada)
      if (e.nome !== 'Girassol') {
        const antes = linhas(PEC, `defeito_id = ${lit(B)}`).length;
        const k = await mandar('/api/triagem/consertado', { shipment_id: 'ENVIO-A320-' + e.nome, nf_numero: '4321', nf_chave: '3526' + '0'.repeat(39) + i, produto_sku: 'LUM-' + e.nome, produto_titulo: 'Luminaria de teste', descricao: 'troquei o soquete', peca: 'soquete', doador_id: B, operacao_id: 'op-a320-' + i });
        const dep = linhas(PEC, `defeito_id = ${lit(B)}`);
        ok(k.status === 200 && /"ok":true/.test(k.corpo) && dep.length === antes + 1 && dep.some((x) => x.peca === 'soquete' && !!x.usada_em),
          '⚠️ A320 ' + e.nome + ': o conserto da triagem anota a retirada no card DOADOR (' + k.status + ', ' + antes + ' → ' + dep.length + ') ' + String(k.corpo).slice(0, 120));
        const cons = linhas(T, `shipment_id = 'ENVIO-A320-${e.nome}'`);
        ok(cons.length === 1 && JSON.stringify(cons[0]).includes('#' + B), '  e o card consertado diz de qual peca saiu a parte (#' + String(B).slice(0, 8) + '…)');
      }
    }

    // rodar o SQL de novo, com dados: nada muda, nada se perde
    console.log('\n── o SQL de novo, com as tabelas ja em uso');
    const conta = () => ['defeito_comentarios', 'defeito_pedidos', 'pecas_retiradas'].map((t) => pg.sql('select count(*) from public.' + t).trim()).join(',');
    const antes = conta();
    let e2 = '';
    try { pg.sql(fs.readFileSync(ARQ_SQL, 'utf8')); } catch (x) { e2 = String(x.message || x); }
    ok(!e2 && conta() === antes && antes !== '0,0,0' && tipos() === 'uuid,uuid,uuid,uuid', '⚠️ A320: rodar o SQL de novo nao da erro, nao muda tipo e nao perde linha (' + antes + ' → ' + conta() + ') ' + e2.slice(0, 100));
  } catch (err) {
    ok(false, 'excecao: ' + (err && err.stack));
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }
  console.log('');
  console.log(falhas === 0 ? '✅ a ficha de defeito grava nas 3 empresas: comentario, retirada, pedido e conserto apontam o card certo' : '❌ ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
