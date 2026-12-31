-- 31/12/2026 — EM QUE DEPÓSITO A NF DE DEVOLUÇÃO ENTROU (GERAL ou DEFEITOS).
--
-- O dono: "as devoluções q a gte coloca pro depósito DEFEITOS, não tão refletindo no A GUARDAR … manda guardar em qqer lugar
-- do galpão" · "é bom o A GUARDAR ler pra qual depósito q é". O depósito é escolhido no painel ao gerar a NF e ia direto pra
-- extensão: o sistema nunca gravava. Com esta coluna, o painel grava o nome do depósito no card e o WMS passa a tratar como
-- DEFEITO toda peça de nota que entrou no depósito de defeitos (lib/nf-devolucao-deposito.js, lib/triagem-da-devolucao.js).
--
-- Só ACRESCENTA uma coluna vazia nas tabelas das 3 empresas: nada que já existe muda. Sem a coluna, tudo segue como hoje
-- (a NF é registrada do mesmo jeito; só o depósito não fica gravado) — pode rodar antes ou depois do deploy.
-- Rodar UMA vez no SQL Editor do projeto do Devoluções (sldnshulmhpmyjqrkstq). Rodar de novo não estraga nada.
alter table public.devolucoes add column if not exists nf_devolucao_deposito text;
alter table public.devolucoes_amb add column if not exists nf_devolucao_deposito text;
alter table public.devolucoes_girassol add column if not exists nf_devolucao_deposito text;

-- conferência: tem que aparecer uma linha pra cada tabela (devolucoes, devolucoes_amb, devolucoes_girassol)
select table_name as tabela, column_name as coluna
  from information_schema.columns
 where table_schema = 'public' and column_name = 'nf_devolucao_deposito'
 order by table_name;
