-- 16/12/2026 — auditoria do Codex A289 ("Duas solicitacoes para a mesma recuperacao podem gerar duas entradas"), item V2.
--
-- RODAR ANTES DO MERGE do PR (o codigo novo recusa criar pedido sem a coluna — 503 com este SQL).
-- Supabase do Devolucoes (projeto sldnshulmhpmyjqrkstq) > SQL Editor. Pode rodar mais de uma vez.
--
-- 1. `solicitacao`: a identidade do pedido que a tela manda (uma por envio do formulario). O reenvio (duplo clique, rede
--    que caiu e tentou de novo) traz a MESMA solicitacao: o indice unico impede o 2o pedido e a rota devolve o mesmo.
-- 2. Uma DECISAO por peca de cada vez: a autorizacao marca `estoque_operacao` ('LANCANDO …' na recuperada, 'DECIDINDO …'
--    no descarte) e o indice unico parcial deixa so UMA marca dessas por defeito_id. E dentro dessa janela exclusiva que a
--    rota confere o saldo da ficha (a soma das autorizacoes nao passa das unidades da peca) — duas autorizacoes ao mesmo
--    tempo (recuperacao + recuperacao, ou recuperacao + descarte) nao passam juntas.
--    (A recuperada INCERTA — 'LANCANDO' sem resposta do Bling — segura a peca ate alguem conferir: e de proposito.)
--
-- Empresa nova: o provisionar-empresa.sql copia defeito_pedidos_amb com INCLUDING ALL (colunas e indices).
alter table if exists public.defeito_pedidos          add column if not exists solicitacao text;
alter table if exists public.defeito_pedidos_amb      add column if not exists solicitacao text;
alter table if exists public.defeito_pedidos_girassol add column if not exists solicitacao text;

create unique index if not exists defeito_pedidos_solicitacao_uk          on public.defeito_pedidos          (solicitacao) where solicitacao is not null;
create unique index if not exists defeito_pedidos_amb_solicitacao_uk      on public.defeito_pedidos_amb      (solicitacao) where solicitacao is not null;
create unique index if not exists defeito_pedidos_girassol_solicitacao_uk on public.defeito_pedidos_girassol (solicitacao) where solicitacao is not null;

-- (se o indice abaixo der erro de "duplicate key", ha uma peca com duas operacoes em aberto — esta consulta mostra quais;
--  confira no Bling e acerte o estoque_operacao delas antes de rodar de novo)
-- select 'defeito_pedidos' t, defeito_id, count(*) from public.defeito_pedidos where estoque_operacao like 'LANCANDO %' group by 2 having count(*) > 1;
create unique index if not exists defeito_pedidos_decisao_uk          on public.defeito_pedidos          (defeito_id) where estoque_operacao like 'LANCANDO %' or estoque_operacao like 'DECIDINDO %';
create unique index if not exists defeito_pedidos_amb_decisao_uk      on public.defeito_pedidos_amb      (defeito_id) where estoque_operacao like 'LANCANDO %' or estoque_operacao like 'DECIDINDO %';
create unique index if not exists defeito_pedidos_girassol_decisao_uk on public.defeito_pedidos_girassol (defeito_id) where estoque_operacao like 'LANCANDO %' or estoque_operacao like 'DECIDINDO %';

notify pgrst, 'reload schema';

-- conferencia: as 3 tabelas com a coluna e os 2 indices
select t.relname as tabela, i.relname as indice
  from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class t on t.oid = x.indrelid
 where t.relname like 'defeito_pedidos%' and (i.relname like '%solicitacao_uk' or i.relname like '%decisao_uk')
 order by 1, 2;
