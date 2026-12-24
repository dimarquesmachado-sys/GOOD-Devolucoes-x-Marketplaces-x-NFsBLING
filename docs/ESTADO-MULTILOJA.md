# Estado do multiloja — o que está fechado e o que falta

**Conferido em 22/09/2026**, por varredura no código, não de memória.

> ⚠️ Um documento anterior (`RETOMADA-MULTILOJA.md`, proposto em 17/09) nunca
> entrou na main — a análise ficou só no chat, e cinco dias depois alguém a
> leu como se fosse o estado atual. Os três bloqueadores que ela listava já
> estavam fechados.
>
> **Por isso este arquivo diz COMO MEDIR, não só o que é verdade hoje.**
> Documento que não acompanha o código vira armadilha: quem lê, age.

> **Pendências abertas (15/11/2026):** estão todas em `docs/ROTEIRO-LIQUIDACAO-2026-11.md` — a auditoria do
> Codex e o que já estava em processo (inclusive a última cópia, o cliente do Bling). Este arquivo registra o
> que FECHOU e como medir; o roteiro registra o que FALTA.
>
> **Fusão GOOD → Girassol em 01/01/2027:** o plano de migrar o hospedeiro (o que morre com a conta da
> GOOD, o que fazer antes, no dia e depois) está em `docs/FUSAO-GOOD-GIRASSOL.md`.

## Como medir, em vez de confiar nesta página

```
node verifica.js                                   # a bateria inteira (~250 testes) + boot real
node test/duas-empresas-juntas.test.js             # o isolamento, e o que falta
node test/empresa-nova-de-ponta-a-ponta.test.js    # um CNPJ novo, do gerador ate a triagem no banco (b800)
node -e "console.log(require('./lib/empresas').conferirEmpresa('girassol'))"
```

O `duas-empresas-juntas` monta **duas empresas diferentes** no mesmo processo e
prova que sessão, cache, tabela e fila não se cruzam. Ele também **lista** o que
ainda estiver cravado na AMB, em cada forma conhecida.

Testes que travam a **paridade GOOD × fábrica** (a tela de bipe e o painel admin
são únicos pras três; cada um destes nasceu de uma regressão real — rodam todos
no `verifica.js`):

| teste | o que acusa |
|---|---|
| `tela-unica-contrato-api` | rota que o bipe ou o painel chama e só um lado (raiz ou fábrica) tem — inclusive `/:id/sufixo`, e só conta peça que é de fato montada |
| `front-chama-a-empresa-certa` | chamada de API sem a base da empresa (no `public-AMB` e nos JS compartilhados) |
| `fabrica-nao-rouba-rota` | rota da fábrica sombreando a da raiz |
| `fabrica-nunca-cai-na-amb` | fallback de identidade (`'ambtotal'`) ou de prefixo de env (`'AMB_'`) numa peça criada sem a empresa |
| `freio-da-hospedeira` | a GOOD ignorando `DEVOLUCOES_DESATIVAR_GOOD` (rotinas, tokens, raiz) |
| `estacao-impressao-nas-instancias` | fila/estação de impressão com contrato diferente da GOOD, ou fila vazando entre empresas |
| `divergente-nao-escolhe-primeiro` / `divergente-ean-pela-ponte` | código de barras do divergente virando "o primeiro da lista" do Bling; ponte EAN com o Mover-Pedidos respondendo errado |
| `rotulo-pedido-pelo-canal` | rótulo/campos do pedido assumindo Mercado Livre em pedido de outro canal |
| `teto-de-linhas` | arquivo de código acima de 3.000 linhas, ou módulo da modularização acima de 1.000 (isento, com o motivo: `server.js`) |
| `painel-modulos-carregam` | o painel único **inteiro** (módulos `js-AMB/painel-*.js` + script principal) não carregando num contexto só — nome repetido entre scripts, dependência de carga |
| `painel-fonte-unica` / `fabrica-fonte-unica` | bloco que saiu do painel ou da fábrica sem a marca no lugar; na fábrica, chamada que não passa as `DEPS` do módulo, ou nome da closure usado sem estar nelas (`docs/MODULARIZACAO.md`) |

Regra prática: **rota, contrato ou comportamento novo no bipe/painel entra nos dois
lados ou não entra** — e um desses testes deve acusar o lado que faltou.

## O que está fechado no código

As **sete formas de vazamento** que apareceram ao longo do trabalho, todas com
varredura em zero e teste que acusa a volta:

| forma | como se resolve hoje |
|---|---|
| env `AMB_*` | prefixo da ficha (`PREFIXO_ENV`) |
| tabela `*_amb` | sufixo derivado de `tabelas.devolucoes` |
| `config-AMB` fixo | removido dos módulos |
| instância padrão (`require` sem `.criar()`) | só a fábrica; sem cliente, **derruba** |
| rótulo de log `[AMB/...]` | `TAG_EMP`/`_TAG` da ficha |
| link externo (`/amb-checkout-offline`, `/magalu/ir/amb`) | chave da ficha; no front, o link vem do backend |
| **7ª (b800, 22/11): o NOME de outra empresa no texto da tela** ("falta a conta Magalu da AMB", "saia da conta da GOOD", título "AMBTotal" na página de defeitos) e o logo que ainda não foi subido | nome da ficha (`NOME_EMPRESA`), ou "desta empresa"; arquivo da marca que não existe cai no padrão (`lib/marca-empresa.js`). Varredura: `test/fabrica-texto-sem-outra-empresa` |

⚠️ **Cada uma delas foi descoberta depois de alguém declarar "está limpo".**
A quinta e a sexta não apareciam em busca pelas quatro primeiras. A sétima só
apareceu **ensaiando uma empresa nova de ponta a ponta** (22/11) — nenhuma busca
por `AMB_`, `_amb` ou `/amb` acha uma frase. Se for declarar pronto de novo,
varra as sete — e procure uma oitava.

Além disso:

- `app-AMB.js` é fábrica: `criar(empresa)` devolve instância própria
- o bootstrap monta **todas** as empresas ativas do contrato
- o **servidor** entrega ao front a rota e a chave de dados da ficha (b513); sem lista fechada de empresas e
  sem cair na raiz da GOOD — a URL so e reserva se o marcador nao for trocado
- a PWA tem `id` e nome por empresa (senão as duas se instalam como um app só)
- o segredo do cookie é por empresa, e **sem ele o boot cai** — de propósito
- a Girassol esta **ATIVA e operando desde 30/09/2026** (64 NFs lancadas e 64 devolucoes emitidas; apps
  proprios em Bling, ML e Shopee; Magalu com client PROPRIO da Girassol desde 30/09 — a AMB ganhou o dela em
  04/10; so a GOOD usa o client sem prefixo, que e dela mesma. Contrato v15: `apps_por_servico`)

## Fechar uma empresa (inclusive a GOOD) — sem deploy (b659)

Uma empresa que encerra some do serviço trocando **uma env** no Render do
`good-devolucoes-x-marketplaces-x-nfsbling`, aba Environment:

| empresa | env | efeito |
|---|---|---|
| Girassol | `DEVOLUCOES_DESATIVAR_GIRASSOL=1` | não monta; `/girassol/...` responde 503 explicando; nenhuma rotina dela roda |
| AMBTotal | `DEVOLUCOES_DESATIVAR_AMBTOTAL=1` | idem em `/amb/...` |
| GOOD (a hospedeira, na raiz) | `DEVOLUCOES_DESATIVAR_GOOD=1` | nenhuma rotina dela é agendada (índices, espreita, captura, Shopee) e a renovação preventiva dos tokens dela (Bling/ML/Magalu) não liga nem renova; a tela e a API da raiz respondem 503; `/health` mostra `good: desativada_por_env` |

Com a GOOD fora, `DEVOLUCOES_RAIZ=/girassol` (opcional) faz a raiz `/`
redirecionar pra empresa que ficou; sem ela, a raiz mostra uma página com os
links das empresas ativas. Os caminhos do SERVIÇO continuam vivos com qualquer
empresa desligada: `/health`, `/api/keepalive`, a ponte do checkout
(`/api/interno/...`), a sonda (`/api/admin/sonda-empresa/...`) e as páginas
públicas que os apps dos marketplaces apontam (política de privacidade e
termos). As credenciais da empresa fechada podem ser apagadas depois, com
calma — nada mais as lê. Teste: `test/freio-da-hospedeira.test.js` sobe o
servidor com a env ligada e prova cada ponto.

## O que falta, e não é código

### ⚠️ Um CNPJ NOVO não entra só por configuração

A pergunta "amanhã eu ligo outra empresa?" tem duas respostas diferentes.

**A Girassol já foi ligada** (30/09/2026) — a seção "Para ligar a Girassol"
abaixo é o **histórico** desse embarque, não pendência. Use-a como roteiro
para a próxima empresa, com as correções de `docs/EMBARCAR-GIRASSOL.md`.

**Qualquer outro CNPJ, não** — mas há um gerador que faz a parte chata, e desde
o b800 um **ensaio** que percorre o caminho inteiro com uma empresa de mentira
(`test/empresa-nova-de-ponta-a-ponta.test.js`: declaração gerada → tabelas num
Postgres de verdade → `server.js` → tela, login, triagem). O que ele acha e o
que ele não prova estão no roteiro, item V-17.

```
node scripts/nova-empresa.js <chave> "<Nome da Empresa>"
```

Ele escreve **uma** declaração pro `contrato-empresas.json`, o comando do Supabase
e a lista de envs. Você revisa, cola e abre o PR. Desde 24/12/2026 (Codex A322) não
há mais bloco de código pra colar: a ficha do Devoluções sai do contrato, do bloco
`ficha_devolucoes` (cores, logo e pasta do checkout), conferida por
`lib/empresa-declarada.js`. Declaração com erro (prefixo, rota ou tabela de outra
empresa, cor torta, campo digitado errado) deixa **só ela** de fora, com o motivo no
log do boot; as que já rodam sobem normalmente.

⚠️ **Ele não escreve nos arquivos, não inventa id fiscal e não ativa nada.**
Um teste prova que a declaração gerada é aceita pelo registro de verdade — gerar
texto bonito que o registro recusa não serviria.

A lista de empresas continua entrando por **PR**, não por uma tela: a entrada no
`contrato-empresas.json`, com chave, rota, prefixos, sufixo das tabelas,
capacidades, cores e logo. (A GOOD, a AMB e a Girassol seguem com a ficha escrita em
`lib/empresas.js`, porque têm histórico que o contrato não conta.)

📌 Isso é uma **escolha**, não um esquecimento: a declaração passa pelos
testes de paridade e pela revisão. Mas quem promete "plugar amanhã" precisa
saber que o dia inclui um PR.

### 📌 E há um assistente para a parte manual

```
node scripts/plugar-empresa.js girassol
```

Ele separa o que a máquina resolve do que só você tem:

| quem resolve | o quê |
|---|---|
| **descobre no Bling** | depósito geral, natureza de devolução |
| **gera** | o segredo da sessão (32 bytes) |
| **monta** | o comando do Supabase, com o sufixo certo |
| ⚠️ **só você** | as 6 credenciais, os usuários, e o `ID_EMPRESA_CONTROL` |

⚠️ **O `ID_EMPRESA_CONTROL` não vem por API** — o `GET /empresas` do Bling dá
404. Ele aparece na URL quando você abre a empresa no painel. Está marcado
como `manual` no `lib/empresas.js` para ninguém prometer que descobre.

### Para ligar a Girassol (HISTÓRICO — já feito em 30/09/2026)

> ⚠️ Não execute de novo: `ativa_em.devolucoes` já é `true`. Para uma empresa
> nova, a ficha nasce `false` e só vira `true` depois da sonda verde.

⚠️ **O PR pontual primeiro:** virar `ativa_em.devolucoes` de `false` para
`true` na ficha da Girassol em `contrato-empresas.json`. Sem isso
`empresasAtivasNoDevolucoes()` não devolve a Girassol e `/girassol` não monta
— os itens abaixo podem estar todos prontos e a empresa continua fora do ar
até esse PR entrar e implantar.

**9 envs** `GIRASSOL_*`: as seis de Bling e ML, `GIRASSOL_USERS`,
`GIRASSOL_SESSION_SECRET` e `GIRASSOL_ADMIN_USER`. ⚠️ Sem o `ADMIN_USER`,
todo mundo listado em `GIRASSOL_USERS` vira `estoquista` — e ações que
exigem admin (lançar estoque, gravar a NF de devolução, concluir triagem)
ficam sem ninguém que possa fazer.

⚠️ **O Supabase NÃO precisa de par próprio.** O `conferirEmpresa` aceita o
`SUPABASE_URL`/`SUPABASE_KEY` globais — e é assim que a AMB roda hoje. A
lista que ele imprime mostra `GIRASSOL_SUPABASE_URL (ou SUPABASE_URL)`: o
"ou" importa. Criar um par próprio à toa é trabalho e mais um segredo para
girar.

**3 campos fiscais.** `depositoGeral` e `naturezasDevolucaoIds` vêm do Bling
dela (via `descobrirFicha`). ⚠️ `idEmpresaControl` **não vem por API** —
`GET /empresas` dá 404 nesta conta — é **manual**: defina
`GIRASSOL_ID_EMPRESA_CONTROL` com o valor que a própria Girassol informa. Sem
padrão inventado, de propósito — NF com número errado é pior que NF ausente.

**As 9 tabelas** no Supabase (eram 7 até o b700: as 2 de etiquetas do relatório
entraram na conta). ⚠️ A rotina `provisionar_empresa` instalada lá
pode ser **antiga, de 5 ou de 7 tabelas**: cole `sql/provisionar-empresa.sql` no SQL
Editor antes — isso só cria/atualiza a FUNÇÃO, não roda nada sozinho. Depois
**execute a função**: `select * from public.provisionar_empresa('_girassol');`
no mesmo SQL Editor. O `lib/provisionar-empresa.js` confere e avisa se
faltarem, em vez de dizer "ok" e a tela de defeitos quebrar depois.

⚠️ **Manifest: nada a fazer.** Uma versão anterior deste documento pedia um
manifest próprio — está obsoleto. A rota `/manifest-AMB.json` já deriva `id`,
nome e escopo da ficha, antes do estático. As duas PWAs já são apps
diferentes.

### ⚠️ A pasta do checkout NÃO segue a chave da empresa

Uma versão anterior deste documento dizia que a pasta da Girassol **não
existia** no Mover-Pedidos e que o link dela daria 404. **Estava errado.**

Ela existe — com outro nome:

| empresa | pasta lá |
|---|---|
| AMB | `amb-checkout-offline` |
| GOOD | `good-checkout-offline` |
| **Girassol** | **`girassol-backup-offline`** ← foge do padrão |

📌 O erro era montar `/<chave>-checkout-offline` e supor que valia para
todas. Agora a pasta vem da ficha (`pastaCheckout`), e quem foge do padrão
declara.

⚠️ **E eu quase mandei alguém criar uma pasta que já existia.** Supor o
padrão e escrever "não existe" no documento é pior que não ter documento:
gera trabalho errado com aparência de diagnóstico.

📌 Para um CNPJ novo, conferir **lá** qual é a pasta antes de declarar — e o
mesmo para a chave do proxy da Shopee e a rota `/magalu/ir/<empresa>`, que
são **outros dois identificadores** no mesmo serviço.


### Três provas que ninguém pode dar por código

1. ~~A Girassol nunca rodou.~~ **PROVADO em 30/09/2026:** a Girassol opera com credencial, tabela e dado
   reais (64 NFs lancadas pelo "Lancar por NF" e 64 NFs de devolucao emitidas em massa; Bling, ML e Shopee
   com apps PROPRIOS; Magalu com client PROPRIO desde 30/09 — ver `apps_por_servico` no contrato v15).
2. ~~O provisionamento nunca rodou no Supabase real.~~ **PROVADO:** as tabelas `*_girassol` existem em
   producao e ja receberam alteracoes (ex.: `itens_devolvidos`, colunas de estoque do Full, 02/10).
3. ~~O rollback nunca foi testado.~~ **PROVADO em 12/11/2026 (b688), em producao, com a AMB:** o dono criou
   `DEVOLUCOES_DESATIVAR_AMBTOTAL=1` no Render -> `/health` mostrou `ambtotal: desativada_por_env` com
   `girassol` e `good` `montada`; `/amb/status` e `/amb/conectar` responderam 503 "empresa desativada
   operacionalmente"; a Girassol subiu com Bling e ML conectados. Apagou a env -> a AMB voltou com Bling,
   ML, Magalu e Shopee conectados e os indices carregados do armazem (5.776 NFs). E o mesmo gesto que o dia 1
   da fusao pede pra GOOD (`DEVOLUCOES_DESATIVAR_GOOD=1`). Custo: dois reinicios do servico (fora do horario
   do galpao).

**b513 (03/10):** o navegador nao tem mais lista fechada de empresas (`base-amb.js`): a base e o 1o segmento
da URL, entao uma 4a empresa NAO cai na raiz da GOOD. A ficha de defeitos (`defeitos-ficha.js`) so reconhecia
`/amb` e na Girassol chamava a GOOD -- consertado. Teste: `front-empresa-sem-lista` (roda o codigo de producao
com /loja4).
## Trilha separada: o dono dos tokens

**Não confundir com o multiloja.** O contrato elegeu o Mover-Pedidos como dono
alvo, `lib/token-leitor.js` já implementa as políticas, mas o padrão segue
`sombra` e a AMB ainda renova localmente. O corte é mudança operacional própria,
com sobreposição curta — ML primeiro, Bling por último.

Em `sombra`, as **três** empresas (GOOD, AMB e Girassol) já **usam o access que o dono entrega** e só caem no
token local se ele falhar — a renovação local é que continua ligada até o corte. O `/health` mostra isso por
eixo em `coordenacao.leitura_de_token.eixos`, derivado do que está montado e da política efetiva (b689: antes
era uma tabela de setembro que dizia "AMB renova LOCAL" e "Girassol não ativa neste serviço").

**b690 — a fábrica ficou pronta pro `remoto`.** A GOOD já repetia a chamada com o token relido do dono quando
um eixo em `remoto` tomava 401 (b258, setembro); os clientes da fábrica (`lib-AMB/ml-AMB.js`, `bling-AMB.js`)
não — em `remoto` a chamada morria com "token invalido e refresh falhou - reautorize pelo /conectar". Ninguém
via porque todo eixo está em `sombra`; apareceria no dia do corte, e é a fábrica que sobra depois da fusão.
Agora: 401 em `remoto` repete com o token do dono; 403 em `remoto` tenta uma vez e, se for permissão, a rota
entra na janela de 10 min (sem a rajada de releituras que a GOOD faz); o resultado de todo retry é anotado; e
`pode_cortar` dá veredito pra todo eixo montado. Teste com as funções de produção: `test/fabrica-token-remoto`.
O corte em si continua sendo decisão operacional — eixo por eixo, com o `/health` na mão.

**b693 — em `sombra`, token do dono recusado → a repetição vem do dono.** Antes o cliente renovava o token
*local* e repetia, mas a repetição relê o token do dono: a renovação local não ajudava e gastava refresh. Com
isso, `sombra` com o dono no ar se comporta **igual** a `remoto` quando o marketplace recusa o token — a única
diferença que sobra entre as duas políticas é o dono fora do ar (em `sombra` cai no local; em `remoto` falha).

**b694 — como ler o `pode_cortar` quando há recusa.** Recusa (401/403) só reprova o eixo enquanto está **em
aberto**: fica explicada quando uma chamada *enviada depois dela* é aceita (2xx) com o token do dono — ou a
recusa era da rota (regra/permissão: `/returns` negado ao vendedor, 403 de política), ou o token foi trocado e
o novo funciona. Sem aceite depois (dono entregando token morto: tudo recusado), o eixo fica "não pronto"; e um
eixo já em `remoto` nessa situação deixa de dizer "cortado e funcionando". A recusa explicada não some: aparece
no `por_que` como nota, com os números (`retry falhou Nx (status …)`). A conta é por **tentativa** feita com o
token do dono (a primeira, o retry, a repetição do 429) e fica em `telemetria.por_eixo[eixo].recusas`
(`aceites`, `sem_aceite_depois`, `explicadas`). Teste com as funções de produção:
`test/veredito-recusa-explicada`.
⚠️ Os contadores são de memória: **todo deploy zera a janela**. Pra ter 24–48h de evidência antes de um corte,
é preciso ficar esse tempo sem deploy no serviço.

**b695 — o app do DONO precisa das permissões do leitor (medido na GOOD em 14/11).** O ML negava toda busca de
reclamações da GOOD (`PA_UNAUTHORIZED_RESULT_FROM_POLICIES`): o app de ML do Mover-Pedidos estava sem
"Comunicações pré e pós-vendas". Ligada a permissão e reautorizada a conta, voltou na hora. Consequência pra
trilha: antes de cortar um eixo de ML, o app do dono tem que poder tudo o que o Devoluções faz — a lista e o
passo a passo estão em `docs/PLUGAR-EMPRESA-NOVA.md`. O veredito não pega isso sozinho (com outra rota aceita, a
recusa fica "explicada"): quem mostra é o `erro` do índice e o `ml_403.por_rota` do `/health`.
(A dúvida que ficou aqui — se a GOOD tinha um app de ML por serviço — foi medida no mesmo dia: ver o b697.)

**b696 — o dono fora do ar não derruba quem já tem o token dele.** Passado o TTL de 5 min o leitor re-pede o
token; se o Mover-Pedidos não respondia (deploy, reinício, rede, timeout), a leitura saía `indisponivel` mesmo
com o último token dele na memória e ainda válido. Em `sombra` virava queda no local (e o veredito reprovava o
eixo até o próximo reinício); em `remoto` viraria **chamada falhada** — cada reinício do Mover-Pedidos
derrubaria o bipe por instantes. Agora, em falha **passageira** (rede/timeout, 502, 5xx, página do proxy), o
leitor segue com o último token que o dono entregou, e por 30 s nem bate nele de novo (o timeout é de 8 s e
quem espera é o estoquista). O que **não** muda: resposta do próprio dono dizendo que está errado (config,
chave de leitura, integração inexistente) aparece como antes; token recusado pelo marketplace não volta (o
401/403 apaga a entrada); tudo em memória. No `/health`: `fonte.velho`, estado `ok_velho`, `ultimo_velho`, e
`ultima_falha` carimbada quando o dono falha. No `pode_cortar` isso **não bloqueia** (a chamada saiu com token
do dono) mas fica dito: "o dono não respondeu em N leitura(s)". `caiu no local` continua bloqueando — agora
significa "dono fora **e** nenhum token dele na memória". Teste: `test/token-leitor-dono-fora`.
Registrado no contrato v16, em `cache_no_leitor.dono_fora_do_ar`.

**b697 — MEDIDO: não existe disputa de refresh em nenhuma empresa (contrato v16).** A trilha inteira partia
de uma frase do parecer de 07/09: "dois serviços renovando a mesma conta". Em 14/11 o dono conferiu, no Render
dos dois serviços, o final do `client_id` de cada app:

| Empresa | ML — Devoluções × Mover-Pedidos | Bling — Devoluções × Mover-Pedidos |
|---|---|---|
| GOOD | `ML_CLIENT_ID` …8241 × `GOOD_ML_CLIENT_ID` …9854 | `BLING_CLIENT_ID` …c67f × `GOOD_BLING_CLIENT_ID` …0148 |
| AMB | `AMB_ML_CLIENT_ID` …1448 × `AMB_ML_CLIENT_ID` …3744 | `AMB_BLING_CLIENT_ID` …dd40 × `AMB_BLING_CLIENT_ID` …dc8a |
| Girassol | `GIRASSOL_ML_CLIENT_ID` …3664 × `ML_CLIENT_ID` …1220 | `GIRASSOL_BLING_CLIENT_ID` …417b × `BLING_CLIENT_ID` …acd5 |

Nenhum par é igual: a **conta** é a mesma, o **app** não, e refresh de apps diferentes não briga. Consequências:

- o corte da renovação local (`remoto`) **deixou de ser obrigação**. Vira simplificação — um app por empresa em
  vez de dois —, que dá para colher numa empresa nova (ela pode nascer lendo só do dono). Decisão do dono;
- o estado de hoje (`sombra` nas três, Bling e ML) pode ficar: o Devoluções usa o token do Mover-Pedidos e
  mantém o do app próprio de reserva. O que isso exige está acima: o app **do dono** com as permissões do
  leitor (b695) e o leitor aguentando o dono fora do ar (b696);
- o aviso "voltar pra `local` exige um refresh sabidamente vigente — pode já ter sido consumido pelo dono"
  (no `/health`) só vale com app compartilhado. Com apps separados o dono não consome o refresh local;
- ⚠️ os nomes das variáveis enganam (foi assim que um final saiu trocado na primeira leitura): `ML_CLIENT_ID` e
  `BLING_CLIENT_ID` **sem prefixo** são da GOOD no Devoluções e da Girassol no Mover-Pedidos.

O teste `test/contrato-empresas` passou a amarrar as duas fontes: dois donos em `dono_hoje` só com o app de
cada serviço declarado em `apps_por_servico`, e o `risco_ativo.afeta` tem que concordar com esse mapa.

**b698 — a sonda da empresa confere as permissões do aplicativo do ML.** O b695 fez o erro do índice dizer qual
permissão faltava; continuava sendo preciso o índice quebrar pra alguém ler. E conferir as outras duas empresas
custou outra rodada de links (as reclamações da AMB e da Girassol estavam liberadas — `claims_bloqueadas: 0` nas
duas em 15/11; a de anúncios nem dava pra conferir sem montar a consulta à mão). Agora
`/api/admin/sonda-empresa/<chave>` tem a checagem "permissões do aplicativo do ML": uma leitura por permissão
que o serviço usa, com o token que a produção usaria — logo, em `sombra`, o do Mover-Pedidos. Reprova com o
**nome** da permissão e o **aplicativo** a corrigir; "não sei" (401, 429, 5xx, rede, 403 de outra regra) não
vira "falta permissão". A lista do que o serviço usa é uma só (`lib/ml-permissoes.js`) e só tem o que foi
**medido** dos dois lados; a dica do índice (b695) passou a usar a mesma definição de bloqueio. Vale pras três
e pra próxima: é a mesma sonda que diz `pode_ativar`. Teste: `test/sonda-permissoes-ml`.

**b699 — a sonda para de reprovar a hospedeira pelo que está certo, e diz o nome do que falta.** Rodada em
produção em 15/11, a sonda aprovou AMB e Girassol inteiras (permissões do ML liberadas nas três, com o token do
Mover-Pedidos) e reprovou a GOOD em 4 linhas, com ela operando. Lidas uma a uma no código:

- *tabelas* — "usa as tabelas SEM sufixo — nada a criar" é a resposta certa pro **provisionador** e a sonda a
  tratava como reprovação, sem olhar tabela nenhuma. Agora confere as 7 sem sufixo; se faltar uma, diz qual e
  **não** manda rodar o provisionador (ele só cria tabela com sufixo);
- *Magalu* — "falta `GOOD_MAGALU_TENANT_ID`": a raiz usa um tenant **padrão do código** quando a env não existe
  (`lib/magalu-espreita.js`, agora com nome: `TENANT_PADRAO_DA_RAIZ`). Só a raiz tem padrão; a fábrica segue
  exigindo a env da empresa;
- *ficha* — "1 env(s) faltando" sem dizer qual, com um comando de terminal de dica. A linha agora traz o
  **nome** de cada env e campo fiscal que falta (nunca o valor). E o conferidor pedia `GOOD_SESSION_SECRET`,
  que nenhum código lê: o segredo de sessão da raiz é `ADMIN_SESSION_SECRET` (ou o antigo `SESSION_SECRET`),
  e é esse que ele confere agora na hospedeira. A fábrica segue com `<PREFIXO>SESSION_SECRET`;
- *ML* — "conta NAO VERIFICADA — falta `GOOD_ML_USER_ID`": essa é de verdade (a env não existe no Render). A
  conta da GOOD é a que o próprio `/users/me` respondeu na linha das permissões.

A Shopee da GOOD não respondeu em 8 s naquela rodada — uma medição só, sem conclusão.

Teste: `test/sonda-hospedeira`.

**b700 — a lista de tabelas conferidas passa de 7 para 9.** O b651 pôs as 2 do relatório (`tags`,
`devolucao_tags`) no SQL de provisionamento e na ficha, e a lista canônica (`TABELAS_ESPERADAS`) ficou nas 7:
nem a sonda nem a conferência depois do provisionamento olhavam por elas — o erro do b426 ao contrário. Uma
empresa criada com a rotina antiga do banco passaria "ok" e o relatório quebraria na primeira etiqueta. Agora
a sonda responde "as 9 respondem" (ou diz qual falta), nas três empresas, e `test/tabelas-canonicas` amarra as
três fontes — a lista, os moldes do SQL e a ficha de cada empresa: quem crescer uma sem as outras fica vermelho.
De carona, a dica da linha: pra AMB (o molde — a rotina recusa `_amb` como "sufixo reservado") a sonda mandava
rodar o provisionador; agora aponta o SQL das etiquetas (`sql/2026-11-01-tags-relatorio-amb-girassol.sql`).

**b701 — o aviso da "política de token" na sonda lê o contrato.** Com as três empresas inteiras verdes (15/11,
GOOD inclusive, depois da env `GOOD_ML_USER_ID`), a linha ainda avisava "se o Mover-Pedidos também renova a
mesma conta, os dois brigam" — frase anterior à medição do v16. Agora a sonda lê `dono_hoje` e
`apps_por_servico`: app próprio nos dois serviços → "sem disputa de refresh", sem aviso; `compartilhado` → avisa
o eixo e manda pôr em `remoto` ou separar o app; sem declaração → avisa "não sei" e pede a declaração. Mesma regra
do `donosEmConflito` do Mover-Pedidos. Teste: `test/sonda-politica-apps`.

**b702 — o cliente do Mercado Livre é peça única nas três.** `lib/ml.js` (556 linhas, a cópia da GOOD) virou um
adaptador de 46 linhas sobre `ml-AMB.criar(configDaEmpresa('good'))` — o mesmo caminho das reclamações (b510) e do
índice de nomes (b563). A decisão de 06/10 ("o ML da GOOD fica como está") caiu com o v16: o motivo era o dono do
token, e os dois lados já leem o mesmo leitor. Nivelado por cima: a fábrica ganhou `diagnostico403` (o `ml_403.por_rota`
do `/health`, agora por empresa), `definirTokens` (o `/ml/setup`), `buscarNFnoML`, `credenciais`, a preventiva que não
tenta em `remoto`/`bloqueado` (b258) e a gravação do token também no nome histórico sem prefixo enquanto ele existir no
Render (b250 — e o carimbo da preventiva segue em `ML_RENOVADO_EM` até `GOOD_ML_RENOVADO_EM` existir, senão o primeiro
boot gastaria um refresh). A GOOD ganhou o retry de 429 e a regra do 403 em rota já conhecida sem derrubar o cache
(b690). Os testes da GOOD que liam o fonte da cópia passaram a exercitar a peça única (`ml-403-permanente` virou
comportamento; `migracao-prefixo` prova a gravação nos dois nomes num processo limpo).

**b703 — as buscas de NF e pedido no Bling são peça única (`lib/bling-buscas.js`).** A medição mostrou três cópias
no Bling, não duas: o cliente (GOOD × fábrica) e, separado, ~1.000 linhas de busca (`buscarNFBlindada`, `PelaChave`,
`PorNumero`, `PorOrderId`, pedido por `numeroLoja`) em `lib/bling.js` **e** em `admin-helpers-AMB.js`, divergindo nos
dois sentidos. Nivelado por cima: a fábrica ganhou `opcoes.fundo` descendo pra fila do Bling, a busca por order_id em
fatias (b197) e o pedido por numeroLoja; a GOOD ganhou o `parar()` da blindada (quem desiste não gasta cota, b203.4) e
a **NF viva mais recente** no filtro direto (b172 — a GOOD devolvia `lista[0]`, que podia ser a cancelada). A fase 2 da
blindada recebe o detalhe do pedido por injeção (a fábrica chamava o Bling direto porque a função não existia lá). Os
testes que liam as duas cópias apontam para a peça; `test/bling-buscas-peca-unica` exercita o nivelamento com Bling
simulado. Falta a última cópia: o cliente do Bling (`lib/bling.js` × `bling-AMB.js`), pelo caminho do ML (b702).

⚠️ Voltar para `local` com refresh antigo pode falhar: o dono já pode tê-lo
consumido.

## ⚠️ Regra: UMA instância por serviço (V-06, b754)

**O Devoluções hoje é um processo só, e precisa continuar assim até que o estado abaixo saia do processo.**
Não ligar réplica/autoscaling no Render, nem rodar duas cópias do `server.js` no mesmo banco. O
que aguenta uma segunda instância sem conflito é só o que vive no banco (Supabase) — o resto está
na memória do processo, e duas instâncias deixam de combinar entre si sem nenhum erro aparecer.

O que é **local ao processo** hoje (medido no código em 18/11/2026, não na página):

| peça | onde | o que acontece com 2 instâncias |
|---|---|---|
| filas e ritmo do Bling (`fila`, `filaInterativa`, `filaDeFundo`, pausa de 429, degraus) | `lib/ritmo-bling.js`, `lib/ritmo-por-empresa.js`, `lib/ritmo-porteiro.js` | cada instância acha que está sozinha dentro do limite do Bling: o dobro de chamadas, 429 em cascata, e a pausa de uma não vale pra outra |
| renovação preventiva de tokens (`REGISTRO`) | `lib/token-preventiva.js` | duas renovam o mesmo refresh de uso único — a segunda queima o token (o parecer de 09/09 já apontava isto no deploy sobreposto; `lib/drenagem.js` cobre só a janela do deploy) |
| sessões revogadas (`tokens`, `usuarios`) | `lib/sessoes-revogadas.js` (P2-09) | logout numa instância não derruba o cookie na outra; e já não sobrevive ao reinício — a saída é tabela no banco (DDL, decisão do dono) |
| freio de login (tentativas por usuário/IP) | `app-AMB.js` e `server.js` (`loginBloqueado`, um por app) | o atacante ganha N× mais tentativas |
| caches de marketplace (`SHP.cache` da Shopee, `TIDX` do Magalu, índices do ML) | `lib-AMB/shopee-AMB.js`, `lib-AMB/magalu-AMB.js`, `server.js` | cada instância refaz o pré-aquecimento inteiro (30–40 s de refresh da Shopee por instância) e as duas disputam o mesmo limite do marketplace |
| timers de fundo (preventiva, retrofit, varredura Full) | `lib/drenagem.js` registra; cada módulo arma o seu | rodam em dobro; o que era idempotente só pelo banco (reserva `estoque_operacao`, P1-03) continua certo, o resto não |
| reserva de estoque do ciclo (`estoque_operacao`) | **banco** (P1-03) | ✅ é a única coordenação já durável: update condicional no PostgREST, provada com concorrência (T-03) |

**Antes de qualquer segunda instância, uma destas duas coisas, por peça:**

1. **Executor único** — a rotina roda só em quem detém um *lease* durável (linha no banco com dono e
   vencimento, renovada por quem a tem; as outras instâncias só servem HTTP). Vale pra timers, preventiva
   de tokens e pré-aquecimento.
2. **Coordenação durável** — o estado sai do `Map` e vai pro banco com escrita condicional, como a
   reserva de estoque: ritmo/pausa do Bling por empresa numa linha (`ultimo_429_em`, `pausa_ate`),
   sessões revogadas numa tabela, freio de login numa tabela com janela.

Até lá, a réplica não é "mais capacidade": é duas verdades sobre o mesmo limite externo. **Quem for
mexer em escala lê esta seção primeiro e marca aqui o que já saiu do processo.**

## O que aprendemos e custou caro

**Fallback para o valor de outra empresa não é compatibilidade — é vazamento
com cara de segurança.** Cinco foram removidos: cada um fazia a empresa nova
cair silenciosamente no dado da AMB quando não declarava o seu.

**Conserto no backend que a tela ignora não conserta nada.** O link do
marketplace foi corrigido no backend e o painel continuava recalculando por
conta própria.

**Varredura que não cobre um arquivo é pior que não varrer** — dá a impressão
de que ele está limpo. Aconteceu com `app-AMB.js` e depois com `/lib` inteiro,
onde havia a natureza fiscal da AMB cravada.

**`node --check` não pega o que mais quebra aqui:** escopo, TDZ, função que
sumiu, parâmetro no lugar errado. Só o boot real pegou esses.
