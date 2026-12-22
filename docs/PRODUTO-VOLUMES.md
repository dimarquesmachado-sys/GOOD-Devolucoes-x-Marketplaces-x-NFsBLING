# Produto em mais de um volume (21/12/2026)

O GH1T (guincho, Girassol) vem em **2 caixas com o mesmo EAN**. O Bling não dá código pro 2º volume. O dono decidiu:

- Continua **1 SKU no Bling** (um custo, um estoque em unidades). Nada de kit.
- O **volume 1 é o código de sempre** (o EAN). **Do 2º em diante, o código é `SKU-parteN`** (`GH1T-parte2`, `GH1T-parte3`…),
  impresso numa etiqueta pelo painel do checkout — ou já vindo do fornecedor na caixa.
- Quantos volumes cada produto tem fica no **Mover-Pedidos** (`lib/produto-volumes.js`): o campo **Volumes** do cadastro do Bling
  entra sozinho; o admin marca por cima. A regra inteira e o estado de cada app:
  https://github.com/dimarquesmachado-sys/Mover-Pedidos-Aguardando-x-Atendido/blob/main/docs/PRODUTO-VOLUMES.md

## O que já está feito aqui: a bipagem da triagem (21/12/2026)

- Ao abrir a bipagem do ✅ Aprovar, `public/js/bipagem.js` (o mesmo das 3 empresas) pergunta `GET /api/produto/volumes?skus=…` —
  a rota de `lib/produto-volumes-ponte.js`, montada na GOOD (`server.js`) e nas instâncias (`compat-AMB.js`, com a empresa delas),
  que pergunta ao Mover-Pedidos pela ponte de sempre (`GET /<pasta-do-checkout>/produto-volumes`, só do registro de lá, sem Bling).
- O produto de N caixas: a unidade só conta com **as N** (o EAN ou o SKU = caixa 1; `SKU-parteN` = caixa N, em qualquer ordem).
  A 1ª caixa mostra "📦 caixa 1 de 2 — falta GH1T-parte2"; a mesma caixa duas vezes não vale; `-parte3` de um produto de 2 = bipe
  errado. A unidade incompleta não conta. **Só uma caixa voltou:** a triagem não fecha (a regra do dono) e a tela manda Cancelar e
  guardar a caixa separada até a outra chegar. O Parcial com 0 unidade inteira não serve: gravaria `produto_qtd` 0, que o relatório
  lê como 1 (o legado `produto_qtd || 1`). A câmera do modal aceita a etiqueta `SKU-parteN` e mostra o aviso da caixa.
- O bipe que chega antes da resposta espera por ela. **"Não sei"** (a ponte fora, 502): a bipagem segue como sempre (uma leitura
  por unidade) e **avisa** na tela — nunca conta como se soubesse que é 1 volume.
- Teste: `test/bipagem-volumes.test.js`.

- **O "produto errado" (divergente)** entende a etiqueta da caixa (`public/js/triagem.js` › `buscarProdutoDivergente`): o código inteiro
  não existe no Bling → procura o SKU de antes do `-parteN` e registra com **ele** ("📦 caixa 2 de 2 — é o mesmo produto"), nunca
  como "(produto não cadastrado)". A caixa maior que os volumes do produto não vale; sem saber os volumes, a caixa vale (sem o
  "de N"); o SKU que termina em `-parteN` de verdade continua sendo ele; a caixa do MESMO produto da NF pergunta antes.
  Teste: `test/divergente-volumes-navegador.test.js`.

## A regra (como foi pedida)

- O produto devolvido de N volumes espera os **N bipes** (o EAN e cada `SKU-parteN`). Chegou só uma caixa → **"1 de N"**, sem
  fechar a triagem (como a devolução em vários pacotes).
- O bipe de `SKU-parteN` é o **mesmo produto**: não conta unidade a mais, não vira "produto errado" nem item a mais na NF.
- Ler os volumes pela busca do Mover-Pedidos (`/buscar-produto`, que já é usada no "produto errado": `volumes`, e `parte` quando o
  código é `SKU-parteN`) — nunca copiar a regra pra cá. `volumes: null` = não se sabe: não conferir como se fosse 1.
- Vale pra GOOD e pra AMB (cada uma com o seu cadastro).
