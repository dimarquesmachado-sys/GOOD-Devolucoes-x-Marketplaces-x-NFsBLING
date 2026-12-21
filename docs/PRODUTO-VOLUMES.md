# Produto em mais de um volume (21/12/2026 — regra nova, ainda não feita aqui)

O GH1T (guincho, Girassol) vem em **2 caixas com o mesmo EAN**. O Bling não dá código pro 2º volume. O dono decidiu:

- Continua **1 SKU no Bling** (um custo, um estoque em unidades). Nada de kit.
- O **volume 1 é o código de sempre** (o EAN). **Do 2º em diante, o código é `SKU-parteN`** (`GH1T-parte2`, `GH1T-parte3`…),
  impresso numa etiqueta pelo painel do checkout — ou já vindo do fornecedor na caixa.
- Quantos volumes cada produto tem fica no **Mover-Pedidos** (`lib/produto-volumes.js`): o campo **Volumes** do cadastro do Bling
  entra sozinho; o admin marca por cima. A regra inteira e o estado de cada app:
  https://github.com/dimarquesmachado-sys/Mover-Pedidos-Aguardando-x-Atendido/blob/main/docs/PRODUTO-VOLUMES.md

## O que as Devoluções vão ter que fazer (quando for a vez delas)

- O produto devolvido de N volumes espera os **N bipes** (o EAN e cada `SKU-parteN`). Chegou só uma caixa → **"1 de N"**, sem
  fechar a triagem (como a devolução em vários pacotes).
- O bipe de `SKU-parteN` é o **mesmo produto**: não conta unidade a mais, não vira "produto errado" nem item a mais na NF.
- Ler os volumes pela busca do Mover-Pedidos (`/buscar-produto`, que já é usada no "produto errado": `volumes`, e `parte` quando o
  código é `SKU-parteN`) — nunca copiar a regra pra cá. `volumes: null` = não se sabe: não conferir como se fosse 1.
- Vale pra GOOD e pra AMB (cada uma com o seu cadastro).
