# Coluna `itens_devolvidos` — o que REALMENTE voltou

## O problema

Até a v4.77, a triagem gravava sempre `nf.itens[0].sku` e a quantidade
**somada** de todos os itens da nota. Numa nota com vários produtos, isso
descreve o **pedido**, não a devolução.

**Caso real** (GOOD, NF 076466, cliente Antônio): dois SKUs na mesma nota —
`KJDDE-693-8` e `KJDDE-693-6`, 2 unidades cada. Ficava gravado
`KJDDE-693-8, qtd 4`, seja qual for o item que o estoquista triou.

Isso contamina qualquer consumidor do dado: o card de estornadas não
consegue casar por item, e qualquer conta de devolução por produto sai
errada.

## O conserto

O estoquista **já bipa cada item**, e `bipagemEstado.itensEsperados[].bipados`
guarda o que ele conferiu de cada um. A partir da v4.77:

- `produto_sku` passa a ser o SKU do **primeiro item bipado**, não o primeiro
  da nota
- `produto_qtd` soma só o que foi **bipado**, não a nota inteira
- `itens_devolvidos` (novo) traz a lista completa: `[{ sku, titulo, qtd }]`

Quando a bipagem é pulada ou forçada, nada disso existe — aí cai no
comportamento antigo, que é o que dá para afirmar sem o dado.

**A bipagem vale só pro pacote em que foi feita (13/12).** Ela só era zerada
ao abrir o ✅ de outro pacote: quem aprovava um pacote e ia direto no ⚠️ do
seguinte gravava a lista (e o SKU) do anterior. Agora a bipagem guarda de qual
busca é (`bipagemEstado.busca`) e a lista só sai quando é do pacote na tela.

## A condição de cada item — `bom` | `defeito` (13/12, Norte do Codex · passo 06)

Voltam 3 peças e 1 tem defeito: o modal do ⚠️ Problema pergunta, por produto,
quantas das que voltaram estão **boas** (nada vem marcado). Com alguma boa,
a rota `/api/triagem/dividida` grava **dois** registros ligados pela coluna
`grupo_triagem` (`sql/2026-12-13-grupo-triagem.sql`):

- o "problema": só as peças com defeito — `[{ sku, titulo, qtd, valor_unit, condicao: 'defeito' }]`,
  com `defeito_qtd`, as fotos e o local;
- o "aprovado": só as boas — `[{ ..., condicao: 'bom' }]`, sem fotos.

Os dois num insert só (os dois ou nenhum). A regra está em
`lib/triagem-dividida.js` (igual pras 3 empresas). Cada registro já diz
empresa, SKU, quantidade e condição — é o registro de guarda que o 📥 Guardar
do Mover vai usar (passo 07). Com 0 boas é o Problema de sempre, sem `condicao`.

## SQL

A coluna é opcional: sem ela, o resto continua gravando normalmente
(o Supabase ignora campo desconhecido? **não** — ele rejeita a linha).
Então rode antes de subir:

```sql
ALTER TABLE devolucoes      ADD COLUMN IF NOT EXISTS itens_devolvidos jsonb;
ALTER TABLE devolucoes_amb  ADD COLUMN IF NOT EXISTS itens_devolvidos jsonb;
```

## O que NÃO muda

Triagens antigas continuam com o dado do jeito que foi gravado. Não dá para
reconstruir o que voltou naquelas — a informação nunca existiu.
