'use strict';
// 22/12/2026 — auditoria do Codex A304: "A RESPOSTA PERDIDA PODE DUPLICAR A DIVISAO OU CONFIRMAR UMA DIVISAO DIFERENTE".
// O teste da ficha, em cada empresa, com o app de verdade no banco de verdade (DOIS processos do server.js → supabase-js →
// PostgREST real → PostgreSQL 16, com 500 ms de atraso no insert):
//   · dois envios simultaneos da mesma chave, um em cada processo: recebiam 200 e gravavam QUATRO linhas → agora 2, e os
//     dois recebem os mesmos ids;
//   · o reenvio com as quantidades alteradas recebia a confirmacao do par antigo → agora 409, nada muda;
//   · depois de excluir uma parte o retorno seguia positivo → agora 409 (grupo incompleto);
//   · na AMB e na Girassol, so concluir o par ja fazia o reenvio devolver os dois ids vazios → agora devolve os MESMOS ids
//     (a parte e reconhecida pelo conteudo dela, nao pelo status).
// Marcador estavel: [DIVISAO-A304]. Precisa do PostgreSQL 16. Roda com: node test/divisao-reenvio-conferido.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
const DIV = require('../lib/triagem-dividida');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao', concluido: "status = 'concluido'" },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb', concluido: "tipo = status, status = 'concluido'" },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', concluido: "tipo = status, status = 'concluido'" },
];

(async () => {
  // ═══ a conta pura ═══
  {
    const div = DIV.dividirItens([{ sku: 'A', qtd: 3, boas: 2 }, { sku: 'B', qtd: 1, boas: 0 }]);
    const L = (id, cond, itens, extra) => Object.assign({ id, itens_devolvidos: itens.map(([sku, qtd]) => ({ sku, qtd, condicao: cond })) }, extra || {});
    const inteiro = [L(1, 'defeito', [['A', 1]]), L(2, 'defeito', [['B', 1]]), L(3, 'bom', [['A', 2]])];
    let c = DIV.conferirGravado(inteiro, div);
    ok(c.situacao === 'identico' && c.problemas.map((x) => x.id).join() === '1,2' && c.aprovado.id === 3, 'grupo gravado igual ao pedido e inteiro: identico, com as partes reconhecidas pelos itens');
    ok(DIV.conferirGravado(inteiro.slice(0, 2), div).situacao === 'incompleto' && DIV.conferirGravado([], div).situacao === 'incompleto', '  faltando uma parte (ou todas): incompleto');
    ok(DIV.conferirGravado(inteiro, div, (l) => l.id === 3).situacao === 'incompleto', '  parte marcada como excluida nao conta: incompleto');
    ok(DIV.conferirGravado([L(1, 'defeito', [['A', 2]]), L(2, 'defeito', [['B', 1]]), L(3, 'bom', [['A', 1]])], div).situacao === 'divergente', '  outras quantidades: divergente');
    ok(DIV.conferirGravado([{ id: 9, itens_devolvidos: null }], div).situacao === 'divergente', '  linha sem a lista de itens nao e confirmada como a mesma');
    ok(DIV.conferirGravado([Object.assign({}, inteiro[0], { itens_devolvidos: JSON.stringify(inteiro[0].itens_devolvidos) }), inteiro[1], inteiro[2]], div).situacao === 'identico', '  a lista vinda como texto (json) vale igual');
    ok(DIV.quemGravouPrimeiro([{ id: 5 }, { id: 6 }], [{ id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }]).perdi === true && DIV.quemGravouPrimeiro([{ id: 3 }, { id: 4 }], [{ id: 3 }, { id: 4 }, { id: 5 }]).perdi === false
      && DIV.quemGravouPrimeiro([{ id: 3 }], [{ id: 3 }]).perdi === false, '  dois conjuntos com a chave: fica o de menor id (e sozinho ninguem perde)');
    // (PR #700) quem COMECOU a gravar depois recua, mesmo com o id "menor" (o uuid da GOOD e ao acaso)
    ok(DIV.quemGravouPrimeiro([{ id: 'a-uuid', created_at: '2026-12-22T10:00:00.900Z' }], [{ id: 'a-uuid', created_at: '2026-12-22T10:00:00.900Z' }, { id: 'z-uuid', created_at: '2026-12-22T10:00:00.100Z' }]).perdi === true
      && DIV.quemGravouPrimeiro([{ id: 'z-uuid', created_at: '2026-12-22T10:00:00.100Z' }], [{ id: 'a-uuid', created_at: '2026-12-22T10:00:00.900Z' }, { id: 'z-uuid', created_at: '2026-12-22T10:00:00.100Z' }]).perdi === false
      && DIV.quemGravouPrimeiro([{ id: 7, criado_em: '2026-12-22T10:00:00.900Z' }], [{ id: 7, criado_em: '2026-12-22T10:00:00.900Z' }, { id: 9, criado_em: '2026-12-22T10:00:00.100Z' }]).perdi === true,
      '  (PR #700) fica quem comecou a gravar ANTES (a data da linha), nao o menor id — o uuid do que gravou depois pode ser menor');
    ok(DIV.quemGravouPrimeiro([{ id: 'b-uuid' }], [{ id: 'a-uuid' }, { id: 'b-uuid' }]).perdi === true && DIV.quemGravouPrimeiro([{ id: 'a-uuid' }], [{ id: 'a-uuid' }, { id: 'b-uuid' }]).perdi === false, '  com id de texto (uuid da GOOD) os dois lados concordam em quem fica');
  }

  // PR #700 (P2): com tres envios, quem perdeu responde com UM lote (nao os dois lotes juntos)
  {
    const div = DIV.dividirItens([{ sku: 'A', qtd: 3, boas: 2 }]);
    const L = (id, cond, qtd) => ({ id, itens_devolvidos: [{ sku: 'A', qtd, condicao: cond }] });
    const lote = (a, b) => [L(a, 'defeito', 1), L(b, 'bom', 2)];
    const meus = lote('c1', 'c2'), deles = lote('a1', 'a2').concat(lote('b1', 'b2'));
    const q = DIV.quemGravouPrimeiro(meus, meus.concat(deles));
    ok(q.perdi === true && q.deles.length === 2 && DIV.conferirGravado(q.deles, div).situacao === 'identico', 'PR #700 P2: tres envios — o perdedor responde com UM lote completo (identico), nao com os dois somados');
    // (P2 2a rodada) duas fichas de defeito com o mesmo SKU e qtd no lote vencedor: o lote sai inteiro (3 linhas), nao 2
    const div2 = DIV.dividirItens([{ sku: 'A', qtd: 1, boas: 0 }, { sku: 'A', qtd: 1, boas: 0 }, { sku: 'B', qtd: 2, boas: 2 }]);
    const R = (id, t, sku, qtd, cond) => ({ id, created_at: t, itens_devolvidos: [{ sku, qtd, condicao: cond }] });
    const lote2 = (t, p) => [R(p + '1', t, 'A', 1, 'defeito'), R(p + '2', t, 'A', 1, 'defeito'), R(p + '3', t, 'B', 2, 'bom')];
    const meus2 = lote2('2026-01-01T00:00:03Z', 'c'), deles2 = lote2('2026-01-01T00:00:02Z', 'b').concat(lote2('2026-01-01T00:00:01Z', 'a'));
    const q2 = DIV.quemGravouPrimeiro(meus2, meus2.concat(deles2));
    ok(q2.perdi === true && q2.deles.length === 3 && q2.deles.every((l) => l.id[0] === 'a') && DIV.conferirGravado(q2.deles, div2).situacao === 'identico', 'PR #700 P2: o lote vencedor mantem as assinaturas repetidas (3 linhas, nao 2)');
    ok(DIV.grupoJaGravadoPorOutro({ code: '23505', message: 'duplicate key value violates unique constraint "uq_devolucoes_amb_grupo_boas"' }) && !DIV.grupoJaGravadoPorOutro({ code: '23505', message: 'devolucoes_pkey' }), 'PR #700 P1: so o indice do card das boas conta como "outro gravou antes"');
  }

  let pg = null, rest = null, s = null, s2 = null;
  try {
    pg = await subirPostgres();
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
    s2 = await subir({ env, tetoMs: 60000 });   // o 2o processo (o mesmo banco)
    ok(s.subiu && s2.subiu, 'os DOIS processos do server.js subiram no mesmo banco' + (!s.subiu ? ' — ' + s.motivo : '') + (!s2.subiu ? ' — ' + s2.motivo : ''));
    if (!s.subiu || !s2.subiu) throw new Error('nao subiu');
    const login = async (srv, e) => {
      const r = await srv.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
      return ((r.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
    };

    // PR #700 (P1): o banco arbitra — o indice unico do card das BOAS (sql/2026-12-22-grupo-triagem-boas-unica.sql; o banco
    // de teste ja sobe com ele). A corrida dos dois processos roda dos dois jeitos: SEM o indice (a conferencia depois de
    // gravar) e COM ele (o banco recusa o 2o insert inteiro).
    const SQL_INDICE = require('fs').readFileSync(require('path').join(__dirname, '..', 'sql', '2026-12-22-grupo-triagem-boas-unica.sql'), 'utf8');

    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome + ' (devolucoes' + e.sufixo + ')');
      const T = 'devolucoes' + e.sufixo;
      const c1 = await login(s, e), c2 = await login(s2, e);
      const n0 = e.nome.length;
      const corpo = (n, itens, k) => ({
        marketplace: 'mercadolivre', order_id: '31000' + n0 + '0000000' + n, shipment_id: '6' + n0 + '00000000' + n, tracking: 'TRKX' + e.nome + n,
        buyer_nome: 'Cliente ' + e.nome, produto_sku: 'SKU-X-' + e.nome, produto_titulo: 'Abajur ' + e.nome, produto_qtd: 3, produto_valor_unit: 50, nf_numero: '7800' + n, nf_serie: '1',
        descricao: 'globo trincado', localizacao: 'DEF-B2', itens_devolvidos: itens, grupo_triagem: k,
        fotos: [1, 2, 3, 4, 5, 6].map((i) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/' + e.nome + '-x' + n + '-' + i + '.jpg'),
      });
      const itens = (boas) => [{ sku: 'SKU-X-' + e.nome, titulo: 'Abajur ' + e.nome, qtd: 3, valor_unit: 50, boas }];
      const doGrupo = (k) => JSON.parse(pg.sql(`select coalesce(json_agg(t order by t.id), '[]'::json) from public.${T} t where grupo_triagem = '${k}'`) || '[]');
      const mandar = (srv, cookie, c) => srv.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie, corpo: c, timeoutMs: 20000 });

      // 1. DOIS PROCESSOS, a mesma chave ao mesmo tempo, com 500 ms de atraso no insert (os dois passam do "ja tem?")
      pg.sql(`create or replace function public.atraso_a304() returns trigger language plpgsql as $f$ begin perform pg_sleep(0.5); return new; end $f$`);
      let ja = {};
      const k1 = 'grp-a304-' + e.nome.toLowerCase() + '-0001';
      for (const modo of ['sem o indice', 'com o indice']) {
        if (modo === 'sem o indice') pg.sql(`drop index if exists public.uq_${T}_grupo_boas`); else pg.sql(SQL_INDICE);
        const temIndice = Number(pg.sql(`select count(*) from pg_indexes where schemaname = 'public' and indexname = 'uq_${T}_grupo_boas'`).trim()) === 1;
        ok(temIndice === (modo === 'com o indice'), '  (' + modo + ': o indice do card das boas ' + (temIndice ? 'existe' : 'nao existe') + ')');
        const k = modo === 'sem o indice' ? 'grp-a304-' + e.nome.toLowerCase() + '-0000' : k1;
        const n = modo === 'sem o indice' ? 2 : 1;
        pg.sql(`create trigger atraso_a304 before insert on public.${T} for each statement execute function public.atraso_a304()`);
        // sem o indice vale a conferencia depois de gravar: fica quem COMECOU antes — o 2o processo sai 150 ms depois (os
        // dois ainda passam do "ja tem?", o insert demora 500 ms), pra ordem ser sempre a mesma e o teste nao depender de
        // quem a maquina atendeu primeiro. Com o indice o banco arbitra: os dois saem juntos.
        const depois = (ms, fn) => new Promise((r) => setTimeout(r, ms)).then(fn);
        const [ra, rb] = await Promise.all([mandar(s, c1, corpo(n, itens(2), k)), depois(modo === 'sem o indice' ? 150 : 0, () => mandar(s2, c2, corpo(n, itens(2), k)))]);
        pg.sql(`drop trigger atraso_a304 on public.${T}`);
        ja = json(ra) || {}; const jb = json(rb) || {};
        const g1 = doGrupo(k);
        ok(ra.status === 200 && rb.status === 200 && g1.length === 2, '[DIVISAO-A304] ' + e.nome + ' (' + modo + '): dois processos, a mesma chave ao mesmo tempo — ficam 2 linhas no banco (eram 4): ' + g1.length + ' (' + ra.status + '/' + rb.status + ')');
        ok(ja.problema && jb.problema && ja.problema.id && String(ja.problema.id) === String(jb.problema.id) && String(ja.aprovado.id) === String(jb.aprovado.id) && g1.some((l) => String(l.id) === String(ja.problema.id)) && g1.some((l) => String(l.id) === String(ja.aprovado.id)),
          '[DIVISAO-A304] ' + e.nome + ' (' + modo + '): e os dois envios recebem os MESMOS ids, os que ficaram no banco');
      }
      // (PR #700) com o indice no banco, a divisao com o MESMO SKU em duas linhas da nota (duas fichas de defeito do mesmo
      // produto + as boas) continua cabendo — um indice por parte (condicao + SKU) a recusaria
      const k8 = 'grp-a304-' + e.nome.toLowerCase() + '-0008';
      const duasLinhas = [{ sku: 'SKU-X-' + e.nome, titulo: 'Abajur', qtd: 2, valor_unit: 30, boas: 1 }, { sku: 'SKU-X-' + e.nome, titulo: 'Abajur', qtd: 1, valor_unit: 80, boas: 0 }];
      const r8 = await mandar(s, c1, corpo(8, duasLinhas, k8)); const j8 = json(r8) || {};
      ok(r8.status === 200 && j8.ok === true && doGrupo(k8).length === 3 && (j8.problemas || []).length === 2, '[DIVISAO-A304] ' + e.nome + ': com o indice, o MESMO SKU em duas linhas (2 fichas de defeito + as boas) continua gravando: ' + r8.status + ', ' + doGrupo(k8).length + ' linha(s)');
      const r8b = await mandar(s, c1, corpo(8, duasLinhas, k8)); const j8b = json(r8b) || {};
      ok(r8b.status === 200 && j8b.ja_gravado === true && doGrupo(k8).length === 3, '  e o reenvio dele e reconhecido como o mesmo (3 linhas, nada novo)');

      // 2. a repeticao identica devolve os mesmos ids
      const r2 = await mandar(s, c1, corpo(1, itens(2), k1)); const j2 = json(r2) || {};
      ok(r2.status === 200 && j2.ja_gravado === true && String(j2.problema.id) === String(ja.problema.id) && String(j2.aprovado.id) === String(ja.aprovado.id) && doGrupo(k1).length === 2, e.nome + ': repeticao identica: os mesmos ids, nada novo gravado');

      // 3. a mesma chave com as quantidades ALTERADAS
      const r3 = await mandar(s, c1, corpo(1, itens(1), k1)); const j3 = json(r3) || {};
      const g3 = doGrupo(k1);
      ok(r3.status === 409 && j3.ok === false && j3.grupo_divergente === true && g3.length === 2 && JSON.stringify(g3.map((l) => l.produto_qtd).sort()) === '[1,2]',
        '[DIVISAO-A304] ' + e.nome + ': mesma chave com OUTRAS quantidades — 409, nada alterado (recebia a confirmacao do par antigo): ' + r3.status);
      ok(/OUTRAS quantidades/.test(j3.erro || '') && g3.every((l) => (j3.erro || '').indexOf('#' + l.id) >= 0), '  e a mensagem diz o que esta gravado e quais cards conferir');

      // 4. CONCLUIR o par (o que basta na fabrica pra trocar o status) — o reenvio identico devolve os MESMOS ids
      pg.sql(`update public.${T} set ${e.concluido} where grupo_triagem = '${k1}'`);
      const r4 = await mandar(s, c1, corpo(1, itens(2), k1)); const j4 = json(r4) || {};
      ok(r4.status === 200 && j4.ja_gravado === true && j4.problema && String(j4.problema.id) === String(ja.problema.id) && j4.aprovado && String(j4.aprovado.id) === String(ja.aprovado.id),
        '[DIVISAO-A304] ' + e.nome + ': com o par CONCLUIDO o reenvio devolve os mesmos ids (na fabrica vinham os dois vazios): ' + JSON.stringify({ p: j4.problema && j4.problema.id, a: j4.aprovado && j4.aprovado.id }));

      // 5. uma parte EXCLUIDA (apagada do banco) — o reenvio nao confirma
      pg.sql(`delete from public.${T} where id = '${ja.aprovado.id}'`);
      const r5 = await mandar(s, c1, corpo(1, itens(2), k1)); const j5 = json(r5) || {};
      ok(r5.status === 409 && j5.grupo_incompleto === true && doGrupo(k1).length === 1, '[DIVISAO-A304] ' + e.nome + ': com uma parte excluida o reenvio NAO confirma (seguia positivo): ' + r5.status + ' — e nada e gravado');
      // e marcada como excluida (sem apagar)
      const k6 = 'grp-a304-' + e.nome.toLowerCase() + '-0006';
      const r6 = await mandar(s, c1, corpo(6, itens(2), k6)); const j6 = json(r6) || {};
      pg.sql(`update public.${T} set estado_atual = 'REGISTRO EXCLUIDO por teste' where id = '${j6.problema.id}'`);
      const r6b = await mandar(s, c1, corpo(6, itens(2), k6)); const j6b = json(r6b) || {};
      ok(r6.status === 200 && r6b.status === 409 && j6b.grupo_incompleto === true && doGrupo(k6).length === 2, e.nome + ': parte marcada como excluida (sem apagar): tambem incompleto, 409');

      // 6. nova triagem deliberada continua permitida: OUTRA chave (o modal aberto de novo) com forcar
      const k7 = 'grp-a304-' + e.nome.toLowerCase() + '-0007';
      const r7 = await mandar(s, c1, Object.assign(corpo(1, itens(1), k7), { forcar: true })); const j7 = json(r7) || {};
      ok(r7.status === 200 && j7.ok === true && !j7.ja_gravado && doGrupo(k7).length === 2, e.nome + ': nova triagem de proposito (outra chave, forcar): continua permitida (' + r7.status + ')');
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (s) await s.matar();
    if (s2) await s2.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
