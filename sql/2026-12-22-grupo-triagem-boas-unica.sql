-- Codex A304 (PR #700) — dois processos gravando a MESMA divisao (boas + defeito) ao mesmo tempo.
--
-- Conferir "ja tem?" depois de gravar nao arbitra a corrida sozinho (um processo pode responder antes de o outro terminar
-- de gravar). Com este indice o BANCO decide: cada divisao (grupo_triagem) tem UM card das BOAS — toda divisao tem
-- exatamente um. As linhas da divisao entram num insert so, entao o segundo insert da mesma chave falha INTEIRO (nada fica
-- pela metade) e a rota responde com o que o primeiro gravou.
--
-- O que NAO muda:
--   · triar de novo de proposito continua permitido — cada abertura do Problema usa OUTRA chave (docs/TRIAGEM-DUPLICADA.md:
--     nao ha, e nao volta a haver, trava por pacote);
--   · varias fichas de defeito na mesma divisao (inclusive do MESMO SKU, em duas linhas da nota) continuam cabendo: o
--     indice olha so o card das boas.
--
-- OPCIONAL, mas recomendado. Sem ele a rota segue funcionando pela conferencia depois de gravar (que cobre o reenvio e
-- quase toda corrida). Rodar UMA vez no SQL Editor do projeto do Devolucoes; pode ser antes ou depois do deploy; rodar de
-- novo nao estraga nada. Se algum `create` falhar ("could not create unique index"), NAO force nem apague nada: rode a
-- consulta do fim e mande o resultado — e uma divisao que ja ficou gravada em dobro.
create unique index if not exists uq_devolucoes_grupo_boas on public.devolucoes
  (grupo_triagem) where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom';
create unique index if not exists uq_devolucoes_amb_grupo_boas on public.devolucoes_amb
  (grupo_triagem) where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom';
create unique index if not exists uq_devolucoes_girassol_grupo_boas on public.devolucoes_girassol
  (grupo_triagem) where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom';

-- conferencia: divisoes com mais de um card das boas (tem que voltar vazio)
select 'devolucoes' as tabela, grupo_triagem, count(*) from public.devolucoes
 where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom' group by grupo_triagem having count(*) > 1
union all
select 'devolucoes_amb', grupo_triagem, count(*) from public.devolucoes_amb
 where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom' group by grupo_triagem having count(*) > 1
union all
select 'devolucoes_girassol', grupo_triagem, count(*) from public.devolucoes_girassol
 where grupo_triagem is not null and (itens_devolvidos->0->>'condicao') = 'bom' group by grupo_triagem having count(*) > 1;
