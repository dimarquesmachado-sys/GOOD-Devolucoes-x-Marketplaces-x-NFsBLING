-- Norte do Codex 13/12 · passo 06 — a devolução com peças BOAS e com DEFEITO na MESMA triagem.
--
-- Voltam 3 peças e 1 tem defeito: a tela do Problema agora pergunta, por produto, quantas estão BOAS e grava DOIS registros
-- de uma vez — o "problema" (só as peças com defeito, com as fotos e o local) e o "aprovado" (só as boas). Os dois ficam
-- LIGADOS pela coluna nova `grupo_triagem` (a mesma chave nos dois). Cada um vira o seu card na fila do admin, com a NF dele.
--
-- Só ACRESCENTA uma coluna vazia nas tabelas das 3 empresas: nada que já existe muda. Sem a coluna, a tela não oferece a
-- divisão (cai no Problema de sempre) e avisa — nunca grava pela metade.
-- Rodar UMA vez no SQL Editor do projeto do Devoluções (sldnshulmhpmyjqrkstq), ANTES do deploy. Rodar de novo não estraga nada.
alter table public.devolucoes add column if not exists grupo_triagem text;
alter table public.devolucoes_amb add column if not exists grupo_triagem text;
alter table public.devolucoes_girassol add column if not exists grupo_triagem text;

-- conferência: tem que aparecer uma linha pra cada tabela (devolucoes, devolucoes_amb, devolucoes_girassol)
select table_name as tabela, column_name as coluna
  from information_schema.columns
 where table_schema = 'public' and column_name = 'grupo_triagem'
 order by table_name;
