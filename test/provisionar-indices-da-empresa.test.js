'use strict';
// Codex A322 (23/12/2026) — a 4a empresa e a MIGRACAO QUE VEM DEPOIS DELA.
//
// As migracoes do sql/ enumeram as tabelas das tres empresas de hoje (`devolucoes`, `devolucoes_amb`,
// `devolucoes_girassol`). A empresa embarcada ANTES de uma migracao fica de fora dela. O provisionador ja devolvia as
// COLUNAS que faltam (b664: rodar `provisionar_empresa` de novo nivela com o molde), mas nao os INDICES: a tabela da
// empresa ganhava `grupo_triagem` e ficava sem o indice unico das boas por divisao (sql/2026-12-22) — o banco deixava
// de decidir o toque dobrado so nela, calado.
//
// Este teste prova, num PostgreSQL 16 com o schema de producao:
//   1. empresa nova nasce com os mesmos indices do molde (o LIKE ja fazia);
//   2. tabela que JA EXISTIA e ficou pra tras: rodar o provisionador de novo devolve a coluna E os indices, e diz quais;
//   3. o indice devolvido VALE: a 2a "boas" da mesma divisao e recusada pelo banco;
//   4. rodar de novo nao cria nada (idempotente);
//   5. dado que impede o indice unico (duplicata ja gravada): o provisionador NAO aborta, NAO apaga nada, diz qual
//      indice ficou de fora e por que — e as outras tabelas seguem;
//   6. as empresas de hoje: a Girassol do schema de producao nao perde nada e fica com os indices do molde.
// Roda com: node test/provisionar-indices-da-empresa.test.js
const fs = require('fs');
const path = require('path');
const { subirPostgres } = require('./_postgres-descartavel');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const FUNCAO = fs.readFileSync(path.join(__dirname, '..', 'sql', 'provisionar-empresa.sql'), 'utf8');
const TABELAS = ['devolucoes', 'espreita_notas', 'recados', 'pecas_retiradas', 'sku_depara', 'defeito_comentarios', 'defeito_pedidos', 'tags', 'devolucao_tags'];

(async () => {
  let pg;
  try {
    pg = await subirPostgres();
    pg.sql(FUNCAO);
    // a definicao de cada indice SEM o nome e SEM o nome da tabela: e o que da pra comparar entre empresas
    const indices = (t) => String(pg.sql(`select coalesce(string_agg(regexp_replace(pg_get_indexdef(i.indexrelid), '^CREATE (UNIQUE )?INDEX \\S+ ON public\\.\\S+ ', 'CREATE \\1INDEX ON T '), E'\\n' order by 1), '')
      from pg_index i where i.indrelid = 'public.${t}'::regclass and not i.indisprimary`)).split('\n').filter(Boolean);
    const faltam = (suf) => { const f = []; for (const b of TABELAS) { const tem = indices(b + suf); for (const d of indices(b + '_amb')) if (!tem.includes(d)) f.push(b + suf + ': ' + d); } return f; };
    const rodar = (suf) => String(pg.sql(`select tabela || ' | ' || resultado from provisionar_empresa('${suf}')`)).split('\n').filter(Boolean);

    const doMolde = indices('devolucoes_amb');
    ok(doMolde.some((d) => /UNIQUE/.test(d) && /grupo_triagem/.test(d)) && indices('defeito_pedidos_amb').some((d) => /UNIQUE/.test(d) && /solicitacao/.test(d)),
      '  o molde (AMB) tem os indices unicos que as migracoes de dezembro criaram (divisao e solicitacao)');

    // 1. empresa nova
    rodar('_serrana');
    ok(faltam('_serrana').length === 0, '  1. a empresa nova nasce com todos os indices do molde' + (faltam('_serrana').length ? ' — FALTAM: ' + faltam('_serrana').join(' | ') : ''));

    // 2. a tabela que ja existia e ficou pra tras de duas migracoes (a coluna da divisao + indice; o indice da solicitacao)
    pg.sql(`insert into devolucoes_serrana (marketplace, produto_sku) values ('mercadolivre', 'SKU-ANTIGO');
            alter table devolucoes_serrana drop column grupo_triagem;
            do $$ declare r record; begin
              for r in select c.relname from pg_index i join pg_class c on c.oid = i.indexrelid
                        where i.indrelid = 'public.defeito_pedidos_serrana'::regclass and not i.indisprimary and pg_get_indexdef(i.indexrelid) like '%solicitacao%'
              loop execute format('drop index public.%I', r.relname); end loop; end $$;`);
    const antes = faltam('_serrana');
    ok(antes.length >= 2 && antes.some((f) => /grupo_triagem/.test(f)) && antes.some((f) => /solicitacao/.test(f)), '  (montagem) a tabela ficou pra tras: faltam ' + antes.length + ' indices');
    const r2 = rodar('_serrana');
    const depois = faltam('_serrana');
    ok(Number(pg.sql("select count(*) from information_schema.columns where table_name = 'devolucoes_serrana' and column_name = 'grupo_triagem'")) === 1, '  2. a coluna da divisao volta (b664, ja fazia)');
    ok(depois.length === 0, '⚠️ 2. A322: e os INDICES que faltavam voltam junto' + (depois.length ? ' — CONTINUAM FALTANDO: ' + depois.join(' | ') : ''));
    const avisos = r2.filter((l) => /indice .* criado/.test(l));
    ok(avisos.length === antes.length && avisos.some((l) => /^devolucoes_serrana \| /.test(l)) && avisos.some((l) => /^defeito_pedidos_serrana \| /.test(l)),
      '⚠️ 2. e o provisionador DIZ cada indice que criou (' + avisos.length + ' de ' + antes.length + '): ' + avisos.slice(0, 2).join(' || ').slice(0, 260));
    ok(Number(pg.sql("select count(*) from devolucoes_serrana where produto_sku = 'SKU-ANTIGO'")) === 1, '  a linha que ja existia continua la');

    // 3. o indice devolvido vale
    const boa = `insert into devolucoes_serrana (marketplace, grupo_triagem, itens_devolvidos) values ('mercadolivre', 'grp-1', '[{"sku":"A","qtd":1,"condicao":"bom"}]'::jsonb)`;
    pg.sql(boa);
    let recusou = ''; try { pg.sql(boa); } catch (e) { recusou = String((e && e.message) || e); }
    ok(/duplicate key|unique/i.test(recusou) && Number(pg.sql("select count(*) from devolucoes_serrana where grupo_triagem = 'grp-1'")) === 1, '⚠️ 3. a 2a "boas" da mesma divisao e recusada pelo banco na tabela dela');

    // 4. idempotente
    const r4 = rodar('_serrana');
    ok(!r4.some((l) => /indice/.test(l) && /criado|NAO/.test(l)) && r4.filter((l) => /ja existia \(colunas em dia\)/.test(l)).length === TABELAS.length, '  4. rodar de novo nao cria nem acusa nada (' + r4.filter((l) => /indice/.test(l)).join(' || ').slice(0, 200) + ')');

    // 5. duplicata ja gravada impede o indice unico: avisa, nao aborta, nao apaga
    rodar('_duplic');
    pg.sql(`alter table devolucoes_duplic drop column grupo_triagem; alter table devolucoes_duplic add column grupo_triagem text;
            insert into devolucoes_duplic (marketplace, grupo_triagem, itens_devolvidos) select 'mercadolivre', 'grp-dup', '[{"sku":"A","qtd":1,"condicao":"bom"}]'::jsonb from generate_series(1,2);
            alter table recados_duplic drop column ciente_por;`);
    let r5 = [], erro5 = ''; try { r5 = rodar('_duplic'); } catch (e) { erro5 = String((e && e.message) || e); }
    // comeca com "ERRO": e o que lib/provisionar-empresa.js le pra NAO dizer que provisionou
    const naoCriado = r5.filter((l) => /^devolucoes_duplic \| ERRO: indice .*NAO criado/.test(l));
    ok(!erro5 && naoCriado.length === 1 && /grupo_triagem/.test(naoCriado[0]), '⚠️ 5. com duplicata gravada o provisionador nao aborta e DIZ qual indice ficou de fora (' + (erro5 || naoCriado.join(' || ')).slice(0, 260) + ')');
    ok(Number(pg.sql("select count(*) from devolucoes_duplic where grupo_triagem = 'grp-dup'")) === 2, '  as duas linhas continuam la (nada e apagado pra o indice caber)');
    ok(Number(pg.sql("select count(*) from information_schema.columns where table_name = 'recados_duplic' and column_name = 'ciente_por'")) === 1, '  e as tabelas seguintes foram niveladas mesmo assim (a coluna de recados voltou)');
    pg.sql("delete from devolucoes_duplic where id = (select max(id) from devolucoes_duplic where grupo_triagem = 'grp-dup')");
    const r5b = rodar('_duplic');
    ok(faltam('_duplic').length === 0 && r5b.some((l) => /^devolucoes_duplic \| .*indice .* criado/.test(l)), '  resolvida a duplicata, a rodada seguinte cria o indice');

    // 6. as de hoje
    const nGira = Number(pg.sql('select count(*) from pg_index where indrelid = \'public.devolucoes_girassol\'::regclass'));
    rodar('_girassol');
    ok(faltam('_girassol').length === 0 && Number(pg.sql('select count(*) from pg_index where indrelid = \'public.devolucoes_girassol\'::regclass')) >= nGira,
      '  6. a Girassol (schema de producao) nao perde indice e fica com os do molde' + (faltam('_girassol').length ? ' — FALTAM: ' + faltam('_girassol').join(' | ') : ''));
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
  } finally {
    if (pg) pg.parar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
