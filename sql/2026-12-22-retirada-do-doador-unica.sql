-- A291 (Codex, PR #694): a retirada do doador e unica por (doador, peca, destino) — o banco barra a 2a gravacao simultanea.
-- O codigo (lib/retirada-do-doador.js) trata o erro 23505 como "ja gravada". Sem este SQL tudo funciona como antes, so sem a trava.
--
-- ORDEM: 1) rode a CONSULTA abaixo; se vier linha, ha duplicata antiga — resolva (apague a sobra) ANTES de criar o indice.
--        2) crie os indices. Pode rodar antes ou depois do deploy do codigo.
--
-- select defeito_id, peca, usada_em, count(*) from public.pecas_retiradas where usada_em is not null
--   group by 1,2,3 having count(*) > 1;           -- repita para pecas_retiradas_amb e pecas_retiradas_girassol

create unique index if not exists pecas_retiradas_unica_idx
  on public.pecas_retiradas (defeito_id, peca, usada_em) where usada_em is not null;
create unique index if not exists pecas_retiradas_amb_unica_idx
  on public.pecas_retiradas_amb (defeito_id, peca, usada_em) where usada_em is not null;
create unique index if not exists pecas_retiradas_girassol_unica_idx
  on public.pecas_retiradas_girassol (defeito_id, peca, usada_em) where usada_em is not null;
