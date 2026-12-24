-- ============================================================
-- provisionar-empresa.sql — COLE UMA VEZ no SQL Editor do Supabase
-- ------------------------------------------------------------
-- [stated 05/09] "não tem como criar automático essas tabelas supabase,
-- a partir do momento q for embarcar a empresa nova?"
--
-- Tem. Mas a chave que o sistema usa (service_role) lê e grava LINHAS —
-- ela não cria tabela, porque o PostgREST não expõe DDL. Esta função é a
-- ponte: você cola aqui uma vez, e a partir daí o sistema chama.
--
-- ============================================================
-- POR QUE COPIAR A ESTRUTURA EM VEZ DE ESCREVER À MÃO
--
-- As tabelas da AMB já existem e estão certas. `CREATE TABLE ... (LIKE x
-- INCLUDING ALL)` copia colunas, tipos, defaults, índices e constraints —
-- então a empresa nova nasce IDÊNTICA, sem risco de eu esquecer uma coluna
-- que só aparece meses depois, quando um card vier vazio.
--
-- ============================================================
-- ⚠️ A TRAVA DE SEGURANÇA — leia antes de mudar
--
-- Esta função executa DDL. Se ela aceitasse qualquer nome, um erro no meu
-- código (ou um parâmetro vindo de fora) poderia criar ou apagar coisa que
-- ninguém pediu.
--
-- b664: tabela que já existe NÃO é recriada nem alterada no que tem — só
-- ganha as colunas que faltam em relação ao molde (sem NOT NULL, sem
-- sequência da AMB). Rodar de novo é seguro e idempotente.
--
-- b777: SEQUÊNCIA PRÓPRIA. `LIKE ... INCLUDING ALL` copia o default
-- `nextval('devolucoes_amb_id_seq')` — a empresa nova nascia contando no
-- numerador da AMB, e a sequência PERTENCE à tabela da AMB: apagar
-- `devolucoes_amb` leva junto o default do `id` da outra empresa, e dali em
-- diante toda gravação dela falha ("null value in column id"). Achado no
-- export do schema de produção (20/11): as 6 tabelas da Girassol estavam
-- assim. Agora toda tabela da empresa termina com sequência PRÓPRIA (dona =
-- a coluna dela), começando depois do maior id que já existe — vale pra
-- empresa nova e conserta a que já existe. Tabela travada durante a troca
-- (nenhuma gravação no meio). Rodar de novo não muda nada.
--
-- Por isso ela SÓ aceita sufixo no formato `_[a-z0-9]{2,12}` e SÓ cria as
-- cinco tabelas conhecidas, copiando de moldes fixos escritos aqui dentro.
-- Não recebe nome de tabela, não recebe SQL, e não apaga nada.
-- ============================================================

create or replace function public.provisionar_empresa(sufixo text)
returns table (tabela text, resultado text)
language plpgsql
security definer
set search_path = public
as $$
declare
  moldes constant text[][] := array[
    ['devolucoes',      'devolucoes_amb'],
    ['espreita_notas',  'espreita_notas_amb'],
    ['recados',         'recados_amb'],
    ['pecas_retiradas', 'pecas_retiradas_amb'],
    ['sku_depara',      'sku_depara_amb'],
    -- ⚠️ b374 (Codex, P2) - AS 2 DO CICLO DE DEFEITOS FALTAVAM.
    --
    -- O app grava nelas, mas o provisionador nao as criava: a empresa nova
    -- seria montada e a tela de defeitos quebraria na primeira gravacao —
    -- "relation does not exist", so quando alguem usasse.
    --
    -- 📌 Mesmo molde das outras 5: copia da tabela da AMB.
    ['defeito_comentarios', 'defeito_comentarios_amb'],
    ['defeito_pedidos',     'defeito_pedidos_amb'],
    -- b651 - as 2 do RELATORIO de devolucoes (tags). Mesma licao do b374:
    -- o relatorio le e grava nelas; sem as duas, a empresa nova abriria o
    -- relatorio e quebraria na primeira tag, so quando alguem usasse.
    ['tags',           'tags_amb'],
    ['devolucao_tags', 'devolucao_tags_amb']
  ];
  i int;
  base text;
  molde text;
  nova text;
begin
  -- ⚠️ TRAVA 1: o sufixo tem forma fixa. Sem isto, `sufixo` viraria
  -- injeção de SQL no `execute` abaixo.
  if sufixo !~ '^_[a-z0-9]{2,12}$' then
    raise exception 'sufixo invalido: use _ seguido de 2 a 12 letras/numeros minusculos (ex: _gira)';
  end if;

  -- ⚠️ TRAVA 2: não sobrescrever a AMB nem a GOOD por acidente
  if sufixo in ('_amb', '_good') then
    raise exception 'sufixo reservado: % ja pertence a uma empresa existente', sufixo;
  end if;

  for i in 1 .. array_length(moldes, 1) loop
    base  := moldes[i][1];
    molde := moldes[i][2];
    nova  := base || sufixo;

    -- o molde precisa existir; se alguem renomear a tabela da AMB, aviso
    -- em vez de criar uma tabela vazia sem estrutura
    if to_regclass('public.' || molde) is null then
      tabela := nova;
      resultado := 'ERRO: molde public.' || molde || ' nao existe';
      return next;
      continue;
    end if;

    if to_regclass('public.' || nova) is not null then
      -- b664 - TABELA QUE JA EXISTE GANHA AS COLUNAS QUE LHE FALTAM.
      -- Antes: "ja existia (nao mexi)". Quando o molde da AMB ganhava uma
      -- coluna (como `marketplace`, `localizacao`, `conserto_info`...), a
      -- empresa embarcada antes ficava para tras ate alguem lembrar de um
      -- ALTER a mao — e o buraco aparecia so quando um card vinha vazio.
      -- Regra: SO ACRESCENTA. Nunca apaga coluna, nunca muda tipo, nunca
      -- poe NOT NULL (linha antiga nao tem o valor). O default do molde vem
      -- junto, EXCETO quando e sequencia/identidade (seria a sequencia da
      -- AMB: a empresa nova contaria no numerador da outra). Coluna que so
      -- a empresa tem (e o molde nao) fica como esta, e e listada.
      declare
        col record;
        n_add int := 0;
      begin
        for col in
          select a.attname as nome,
                 format_type(a.atttypid, a.atttypmod) as tipo,
                 pg_get_expr(d.adbin, d.adrelid) as padrao,
                 (a.attidentity <> '') as identidade
            from pg_attribute a
            join pg_class c on c.oid = a.attrelid
            join pg_namespace ns on ns.oid = c.relnamespace
            left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
           where ns.nspname = 'public' and c.relname = molde
             and a.attnum > 0 and not a.attisdropped
             and not exists (
               select 1
                 from pg_attribute b
                 join pg_class c2 on c2.oid = b.attrelid
                 join pg_namespace ns2 on ns2.oid = c2.relnamespace
                where ns2.nspname = 'public' and c2.relname = nova
                  and b.attname = a.attname and b.attnum > 0 and not b.attisdropped)
           order by a.attnum
        loop
          if col.identidade or (col.padrao is not null and col.padrao like '%nextval(%') then
            execute format('alter table public.%I add column %I %s', nova, col.nome, col.tipo);
            tabela := nova;
            resultado := 'coluna ' || col.nome || ' (' || col.tipo || ') acrescentada SEM default: o molde usa sequencia/identidade propria';
          elsif col.padrao is not null then
            execute format('alter table public.%I add column %I %s default %s', nova, col.nome, col.tipo, col.padrao);
            tabela := nova;
            resultado := 'coluna ' || col.nome || ' (' || col.tipo || ', default ' || col.padrao || ') acrescentada';
          else
            execute format('alter table public.%I add column %I %s', nova, col.nome, col.tipo);
            tabela := nova;
            resultado := 'coluna ' || col.nome || ' (' || col.tipo || ') acrescentada';
          end if;
          return next;
          n_add := n_add + 1;
        end loop;

        -- colunas que so a empresa tem: informa, nao toca
        for col in
          select b.attname as nome
            from pg_attribute b
            join pg_class c2 on c2.oid = b.attrelid
            join pg_namespace ns2 on ns2.oid = c2.relnamespace
           where ns2.nspname = 'public' and c2.relname = nova
             and b.attnum > 0 and not b.attisdropped
             and not exists (
               select 1
                 from pg_attribute a
                 join pg_class c on c.oid = a.attrelid
                 join pg_namespace ns on ns.oid = c.relnamespace
                where ns.nspname = 'public' and c.relname = molde
                  and a.attname = b.attname and a.attnum > 0 and not a.attisdropped)
           order by b.attnum
        loop
          tabela := nova;
          resultado := 'coluna ' || col.nome || ' existe so nesta empresa (o molde nao tem) — mantida';
          return next;
        end loop;

        -- Codex A322 (23/12/2026) - E OS INDICES QUE LHE FALTAM.
        -- As migracoes do sql/ enumeram as tabelas das empresas de hoje: a empresa embarcada ANTES de uma migracao
        -- fica de fora dela. As colunas ja voltavam (b664, acima); os indices nao — a tabela ganhava `grupo_triagem`
        -- e ficava sem o indice unico das boas por divisao (sql/2026-12-22): so nela o banco deixava de decidir o
        -- toque dobrado, calado. Agora cada indice do molde que a tabela nao tem (comparado pela DEFINICAO, sem o
        -- nome) e criado nela, e cada um aparece no resultado.
        -- Regra: SO ACRESCENTA. Nunca apaga nem troca indice que a empresa tem. A chave primaria fica de fora (a
        -- tabela ja tem a dela). Indice unico que os dados gravados nao deixam criar (duplicata) NAO derruba a
        -- rodada e NAO apaga linha: sai "ERRO: indice ... NAO criado", com o motivo (o servidor le o "ERRO" e nao
        -- diz que provisionou — lib/provisionar-empresa.js), e a rodada seguinte tenta de novo.
        declare
          idx record;
          def_sem_nome text;
          nome_novo text;
          miolo text;
        begin
          for idx in
            select ci.relname as nome, pg_get_indexdef(i.indexrelid) as def
              from pg_index i
              join pg_class ci on ci.oid = i.indexrelid
             where i.indrelid = ('public.' || quote_ident(molde))::regclass
               and not i.indisprimary and i.indisvalid
             order by ci.relname
          loop
            -- "CREATE [UNIQUE] INDEX <nome> ON public.<molde> <miolo>": o miolo e o que vale comparar
            miolo := regexp_replace(idx.def, '^CREATE (UNIQUE )?INDEX \S+ ON public\.\S+ ', '');
            def_sem_nome := (case when idx.def like 'CREATE UNIQUE INDEX %' then 'U ' else 'N ' end) || miolo;
            if miolo = idx.def then
              tabela := nova;
              resultado := 'ERRO: indice ' || idx.nome || ' do molde NAO criado: definicao em formato que nao reconheci (' || left(idx.def, 120) || ')';
              return next;
              continue;
            end if;
            if exists (
              select 1 from pg_index j
               where j.indrelid = ('public.' || quote_ident(nova))::regclass
                 and (case when j.indisunique then 'U ' else 'N ' end)
                     || regexp_replace(pg_get_indexdef(j.indexrelid), '^CREATE (UNIQUE )?INDEX \S+ ON public\.\S+ ', '') = def_sem_nome
            ) then
              continue;
            end if;
            nome_novo := left(case when position(molde in idx.nome) > 0 then replace(idx.nome, molde, nova)
                                   else nova || '_' || idx.nome end, 63);
            if to_regclass('public.' || quote_ident(nome_novo)) is not null then
              nome_novo := left(nova, 45) || '_i' || substr(md5(def_sem_nome), 1, 12);
            end if;
            begin
              execute format('create %sindex %I on public.%I %s',
                             case when def_sem_nome like 'U %' then 'unique ' else '' end, nome_novo, nova, miolo);
              tabela := nova;
              resultado := 'indice ' || nome_novo || ' criado (faltava em relacao ao molde: ' || left(miolo, 160) || ')';
              return next;
            exception when others then
              tabela := nova;
              resultado := 'ERRO: indice ' || nome_novo || ' NAO criado: ' || sqlerrm || ' — nada foi apagado; resolva o dado e rode de novo (' || left(miolo, 160) || ')';
              return next;
            end;
          end loop;
        end;

        tabela := nova;
        resultado := case when n_add = 0 then 'ja existia (colunas em dia)'
                          else 'ja existia — ' || n_add || ' coluna(s) acrescentada(s), linhas preservadas' end;
        return next;
      end;
    else
      -- INCLUDING ALL: colunas, tipos, defaults, indices, constraints,
      -- comentarios e identidade. A empresa nova nasce igual a AMB.
      execute format('create table public.%I (like public.%I including all)', nova, molde);

      -- RLS ligado e SEM politica, igual as outras: a service_role passa por
      -- cima, e ninguem mais entra — nem com a chave anon publica.
      execute format('alter table public.%I enable row level security', nova);

      tabela := nova;
      resultado := 'criada (copia de ' || molde || ')';
      return next;
    end if;

    -- b777 - SEQUENCIA PROPRIA (nas duas pontas: tabela criada agora pelo
    -- LIKE, que trouxe o nextval da AMB, e tabela que ja existia assim).
    -- Coluna com default nextval(...) cuja sequencia NAO pertence a ela
    -- (pg_get_serial_sequence nulo) ganha `<tabela>_<coluna>_seq`, dona = a
    -- coluna, comecando em max(coluna)+1. A tabela fica travada contra
    -- gravacao ate o fim da transacao: nenhum id do numerador antigo entra
    -- entre ler o maximo e trocar o default.
    declare
      sc record;
      propria text;
      proximo bigint;
    begin
      for sc in
        select a.attname as nome, pg_get_expr(d.adbin, d.adrelid) as padrao
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace ns on ns.oid = c.relnamespace
          join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
         where ns.nspname = 'public' and c.relname = nova
           and a.attnum > 0 and not a.attisdropped
           and pg_get_expr(d.adbin, d.adrelid) like 'nextval(%'
           and pg_get_serial_sequence(format('public.%I', nova), a.attname) is null
         order by a.attnum
      loop
        execute format('lock table public.%I in share row exclusive mode', nova);
        propria := nova || '_' || sc.nome || '_seq';
        execute format('create sequence if not exists public.%I', propria);
        execute format('alter sequence public.%I owned by public.%I.%I', propria, nova, sc.nome);
        execute format('select coalesce(max(%I), 0) + 1 from public.%I', sc.nome, nova) into proximo;
        perform setval(format('public.%I', propria)::regclass, proximo, false);
        execute format('alter table public.%I alter column %I set default nextval(%L::regclass)', nova, sc.nome, 'public.' || propria);
        tabela := nova;
        resultado := 'coluna ' || sc.nome || ': sequencia propria ' || propria || ' (antes ' || sc.padrao || '), proximo ' || proximo;
        return next;
      end loop;
    end;
  end loop;

  -- b651 - FOREIGN KEYS das tabelas de tags. `LIKE ... INCLUDING ALL` copia
  -- colunas, defaults, indices e constraints LOCAIS, mas NAO copia foreign
  -- key — e o relatorio depende delas: o PostgREST so faz o embed
  -- devolucao_tags -> tags (e -> devolucoes) enxergando a FK no catalogo.
  -- Idempotente: so cria a constraint que ainda nao existe.
  if to_regclass('public.devolucao_tags' || sufixo) is not null then
    if not exists (select 1 from pg_constraint
                   where conname = 'devolucao_tags' || sufixo || '_tag_id_fkey') then
      execute format('alter table public.%I add constraint %I foreign key (tag_id) references public.%I (id) on delete cascade',
        'devolucao_tags' || sufixo, 'devolucao_tags' || sufixo || '_tag_id_fkey', 'tags' || sufixo);
      tabela := 'devolucao_tags' || sufixo; resultado := 'FK tag_id -> tags criada'; return next;
    end if;
    if not exists (select 1 from pg_constraint
                   where conname = 'devolucao_tags' || sufixo || '_devolucao_id_fkey') then
      execute format('alter table public.%I add constraint %I foreign key (devolucao_id) references public.%I (id) on delete cascade',
        'devolucao_tags' || sufixo, 'devolucao_tags' || sufixo || '_devolucao_id_fkey', 'devolucoes' || sufixo);
      tabela := 'devolucao_tags' || sufixo; resultado := 'FK devolucao_id -> devolucoes criada'; return next;
    end if;
  end if;

  -- b655 - RECARREGAR O CACHE DO PostgREST. O embed do relatorio depende
  -- dele ENXERGAR as tabelas e FKs novas, e DDL feito aqui dentro nao
  -- dispara o reload automatico (visto em producao em 03/11: tabela e FK
  -- criadas e o embed ainda falhando com "in the schema cache"). Sem isto,
  -- a empresa nova so funcionaria depois de um reload manual.
  perform pg_notify('pgrst', 'reload schema');
  tabela := '(cache)'; resultado := 'PostgREST avisado pra reler o schema'; return next;
end;
$$;

-- Quem pode chamar: apenas a service_role (a chave do servidor).
-- A chave anon, que é pública, não alcança.
revoke all on function public.provisionar_empresa(text) from public, anon, authenticated;
grant execute on function public.provisionar_empresa(text) to service_role;

-- ============================================================
-- COMO TESTAR AGORA, sem criar empresa nenhuma:
--
--   select * from public.provisionar_empresa('_zz9');
--   -- devolve 5 linhas "criada (copia de ...)"
--
--   select * from public.provisionar_empresa('_zz9');
--   -- devolve "ja existia (colunas em dia)" por tabela  ← é idempotente
--
-- b777 — CONSERTAR A GIRASSOL (sequências emprestadas da AMB):
--   select * from public.provisionar_empresa('_girassol');
--   -- 6 linhas "coluna id: sequencia propria ..._girassol_id_seq (antes
--   -- nextval('..._amb_id_seq'...)), proximo N" + "ja existia (colunas em dia)".
--   -- Rodar de novo: só "colunas em dia". Ensaio no schema real:
--   -- test/provisionar-postgres-real.test.js
--
-- E para limpar o teste (só o teste; a função não apaga nada):
--   ⚠️ b374: as 2 de defeito entraram na lista — sem elas o rollback
--   deixaria tabelas orfas, e o proximo provisionamento da mesma empresa
--   acharia que ja existiam.
--   drop table public.devolucoes_zz9, public.espreita_notas_zz9,
--              public.recados_zz9, public.pecas_retiradas_zz9,
--              public.sku_depara_zz9, public.defeito_comentarios_zz9,
--              public.defeito_pedidos_zz9, public.devolucao_tags_zz9,
--              public.tags_zz9;   -- b651: as 2 do relatorio (devolucao_tags antes, pela FK)
-- ============================================================
