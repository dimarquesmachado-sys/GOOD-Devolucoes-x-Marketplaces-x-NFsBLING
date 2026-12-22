-- Codex A304 (PR #700) — dois processos gravando a MESMA divisao ao mesmo tempo.
--
-- Conferir "ja tem?" depois de gravar nao arbitra a corrida (cada processo pode ver so a propria copia e responder com ids
-- diferentes). O banco passa a decidir: dentro de um grupo_triagem cada PARTE — a condicao ('defeito' | 'bom') e o SKU —
-- so existe uma vez. O segundo insert do mesmo grupo falha inteiro (23505, nada fica pela metade) e a rota responde com o
-- que o primeiro gravou. Nova triagem de proposito usa OUTRA chave, entao continua permitida.
--
-- Rodar UMA vez no SQL Editor do projeto do Devolucoes, ANTES do deploy (sem o indice a rota segue funcionando pela
-- conferencia depois de gravar, que nao e atomica). Rodar de novo nao estraga nada.
-- Se o create falhar com "could not create unique index", ha um grupo gravado em dobro (o bug que isto fecha): rode a
-- consulta de baixo, apague a copia de maior id de cada grupo e rode de novo.
create unique index if not exists uq_devolucoes_grupo_parte on public.devolucoes
  (grupo_triagem, (itens_devolvidos->0->>'condicao'), (coalesce(itens_devolvidos->0->>'sku', produto_sku, ''))) where grupo_triagem is not null;
create unique index if not exists uq_devolucoes_amb_grupo_parte on public.devolucoes_amb
  (grupo_triagem, (itens_devolvidos->0->>'condicao'), (coalesce(itens_devolvidos->0->>'sku', produto_sku, ''))) where grupo_triagem is not null;
create unique index if not exists uq_devolucoes_girassol_grupo_parte on public.devolucoes_girassol
  (grupo_triagem, (itens_devolvidos->0->>'condicao'), (coalesce(itens_devolvidos->0->>'sku', produto_sku, ''))) where grupo_triagem is not null;

-- grupos gravados em dobro hoje (tem que voltar vazio):
select 'devolucoes' as tabela, grupo_triagem, count(*) from public.devolucoes where grupo_triagem is not null
  group by grupo_triagem, itens_devolvidos->0->>'condicao', coalesce(itens_devolvidos->0->>'sku', produto_sku, '') having count(*) > 1;
