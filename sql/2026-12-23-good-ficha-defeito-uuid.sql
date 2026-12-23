-- 23/12/2026 — Codex A320 (auditoria de 14/12): "A ficha da GOOD usa identificadores incompativeis com as tabelas de apoio".
--
-- O card da GOOD (public.devolucoes.id) e UUID; as tres tabelas de apoio da ficha de defeito guardavam a referencia como
-- NUMERO (bigint). Comentar na ficha, anotar a peca retirada e pedir recuperacao/descarte davam erro na GOOD — o banco
-- recusa um uuid numa coluna de numero. Conferido em producao pelo dono em 22/12: devolucoes.id = uuid, as quatro
-- colunas = bigint, e as tres tabelas com ZERO linhas (nunca gravaram).
--
-- Isto troca o TIPO dessas quatro colunas pra uuid, SO nas tabelas da GOOD. AMB e Girassol nao mudam (la o card e numero
-- e as tabelas `_amb`/`_girassol` ja combinam).
--
-- Seguro de rodar mais de uma vez: so mexe em coluna que ainda e bigint, e so se o card da GOOD for uuid.
-- NAO apaga nada: se alguma das tabelas tiver linha com referencia preenchida, PARA com erro e nao muda nada (um numero
-- antigo nao vira uuid — ai me chama, pra decidir o que fazer com a linha).
-- Ordem: pode rodar antes ou depois do deploy (antes do SQL a ficha da GOOD segue falhando como hoje, nada piora).
do $$
declare
  r record;
  n bigint;
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'devolucoes' and column_name = 'id') is distinct from 'uuid' then
    raise notice 'devolucoes.id nao e uuid: nada a fazer';
    return;
  end if;
  for r in
    select * from (values
      ('defeito_comentarios', 'defeito_id'),
      ('defeito_pedidos',     'defeito_id'),
      ('pecas_retiradas',     'defeito_id'),
      ('pecas_retiradas',     'destino_defeito_id')
    ) as v(tabela, coluna)
  loop
    if (select data_type from information_schema.columns
         where table_schema = 'public' and table_name = r.tabela and column_name = r.coluna) = 'bigint' then
      execute format('select count(*) from public.%I where %I is not null', r.tabela, r.coluna) into n;
      if n > 0 then
        raise exception 'public.%.% tem % linha(s) com numero: nao troquei o tipo (nada foi alterado)', r.tabela, r.coluna, n;
      end if;
      execute format('alter table public.%I alter column %I type uuid using null', r.tabela, r.coluna);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- conferencia: as quatro linhas tem que dizer "uuid"
select table_name || '.' || column_name as o_que, data_type as valor
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name in ('defeito_comentarios', 'defeito_pedidos', 'pecas_retiradas') and column_name = 'defeito_id')
     or (table_name = 'pecas_retiradas' and column_name = 'destino_defeito_id'))
 order by 1;
