# Norte do Devoluções — a auditoria do GPT de 02/01/2027

O dono, 02/01/2027: "E fale pra cada um montar um documento Norte, pra ir tratando assunto por assunto, tudo, todos apontamentos do CODEX, vendo se faz sentido
pra gente aqui, a fim de não esquecer nada de fora."

Aqui estão **todos** os pontos do parecer que são do Devoluções, cada um com a resposta. O parecer inteiro e as provas: `DMM-Arquivos-Compartilhados` (repositório
privado) › `auditorias/gpt-2027-01-02/`. As fichas levam um **G** na frente do código do parecer (`X3` é `GX3`). A divisão entre as conversas está no Norte do
galpão, no Mover-Pedidos (`docs/NORTE-GPT-WMS.md`).

Conferido lendo o código da main `7c3cf28c` (#765) e a extensão do Mover. Reproduzir num teste **não quer dizer que já aconteceu** com nota de verdade.

Regras: uma ficha por PR, com o código no título; o teste nasce falhando com o caso do GPT; a linha daqui é atualizada no mesmo PR; vale pras três empresas e pras
que vierem. Girassol e GOOD são dois CNPJs separados: nenhuma conta soma as duas. Nada de XML, valor, cliente, senha ou chave aqui dentro.

⬜ não começou · 🚧 em andamento (ver o quadro) · ✅ entrou ou já existia · ⏸ espera resposta de fora · ➖ não procede (com o porquê)

## As fichas

| Ordem | Ficha | O problema | Faz sentido pra gente? O que fazer | Aceite | Estado |
|---|---|---|---|---|---|
| 1 | **GX3** (P1) | Se o painel não souber a empresa, ele pede a NF de devolução como AMBTotal | **Sim.** São dois lugares: `painel-bridge.js` e o lote em `painel-gerar-nf.js`. Sem empresa certa, nada sai. E o servidor passa a dizer de qual empresa é a sessão, antes de qualquer nota: a tela confere com a dela. **Já existia e fica:** a extensão recusa empresa desconhecida, nota que não é a pedida e Bling logado em outra conta | Ficha ausente, rota antiga, abas de duas empresas e sessão trocada não geram mensagem; as três empresas seguem com os próprios ids | ✅ #769 |
| 2 | **GX1** (P2) | Três leitores da nota de venda original, e dois não acham a referência com prefixo ou com `xmlns` na tag. "Não achei" vira "não é" | **Sim, e vale mais do que o parecer diz:** a mesma função decide o *reconferir vínculo*, que pode **desfazer** um vínculo certo. Um leitor só (`lib/nf-referencias-xml.js`), que separa: cita a nossa, cita outra, não cita nenhuma e não deu pra ler. Na prática a SEFAZ não aceita nota com prefixo, então é prevenção barata | As três formas dão o mesmo vínculo; nota cortada não descarta a candidata nem desfaz vínculo | ✅ #767 |
| 3 | **GQ1**, o nosso lado (P2) | `test/corpo-limitado.test.js` reprova por tempo quando a máquina está lenta | **Sim.** O teste passa a cobrar o que protege (o serviço recusa e continua de pé), com folga de tempo; a demora é medida à parte e não reprova PR sozinha | 20 rodadas, com e sem carga; tirar o limite reprova sempre | ✅ #768 |
| — | **GK2**, o nosso lado (P1) | O WMS só pergunta a triagem quando a nota tem CFOP de devolução | **Nada a fazer aqui por enquanto.** `lib/triagem-da-devolucao.js` já responde pelo id da nota e não olha CFOP. Nota que ninguém triou não vem na resposta, e o WMS sabe disso. Se a conversa do WMS precisar perguntar pela chave ou pelo número, ela registra no quadro e a gente abre a consulta | O conserto e o aceite são do Mover | ✅ já responde |

## O que não é ficha, mas não pode ficar de fora

| Ponto do parecer | O problema | A resposta pra gente | Aceite | Estado |
|---|---|---|---|---|
| **GW01 e GW02** | Falta ver em campo a mesma NF nos dois cadastros (o do Devoluções e o do WMS) | **Sim.** É o dono quem vê: gerar uma devolução em DEFEITOS e conferir no 🚚 A guardar que ela sai como defeito. Vale uma pra GOOD e uma pra Girassol | O 🚚 A guardar só oferece posição de Defeitos pra essa nota | ⏸ com o dono, quando houver a próxima devolução com defeito |
| **5.1** Resposta perdida na geração da NF | Emitir de novo sem procurar a que já saiu | **Já existe:** a extensão pergunta ao Bling se a venda já tem devolução e recusa a segunda; guarda o registro que falhou; e o painel procura e vincula só com prova no XML. O parecer lembra, com razão, que o XML que a extensão manda é um pedido: a prova é a nota autorizada no Bling e na SEFAZ | Derrubar a resposta depois de criar a nota: o card acha a mesma nota, sem segunda emissão | ✅ já existe |
| **5.2, item 2** Venda de 2026 devolvida em 2027 | A nota sai com a natureza de hoje, seja qual for a data da venda | **Sim, e é o mais importante da lista.** Hoje há **uma** natureza por empresa. GOOD e Girassol mudaram de regime em 01/01/2027: a devolução de venda feita até 31/12/2026 tem de usar a que o contador disser, e não vira crédito normal sozinha. A escolha vai ser pela **data da venda**, no Devoluções, no checkout e na extensão (que hoje prefere a natureza que o Bling sugere). A AMBTotal não muda | Venda de 31/12 e de 01/01, nas três empresas: cada uma com a natureza dela; sem a data da venda, não emite e diz por quê | ⏸ espera o contador |
| **5.2, item 3** Vendeu 5, já voltou 1, chegam 3 (2 boas e 1 com defeito), sobra 1 | A conta do que ainda pode voltar | **Sim, e havia um furo pior:** na segunda devolução a extensão recusa (o Bling diz que já existe uma), o painel procurava "a nota que existe", achava a da **primeira**, ligava e concluía. As peças que chegaram ficavam sem nota. Agora a nota só serve se cobre as peças do card (`lib/nf-devolucao-cabe.js`, também no Full); senão o card fica aberto, e a janela diz quanto voltou e quanto ainda pode voltar. Feita no Bling a nota que falta, o app pula a antiga e liga a certa. **Falta** gerar a segunda nota pelo app: é na extensão, e precisa ver como o Bling responde numa segunda devolução de verdade | O caso do parecer inteiro: 2 em posição de venda, 1 em defeito, sobra 1; repetir o pedido não soma de novo | 🚧 a ligação errada, neste PR; gerar a 2ª nota pelo app, com a conversa da Toolbox |
| **5.2, item 4** Troca, garantia e conserto | Mercadoria do cliente não pode entrar no estoque de venda | **Precisa do dono.** O app só conhece devolução. Antes de desenhar, saber quantos casos existem e como a peça chega. Até lá: produto de cliente em conserto fica separado e não passa pela triagem como "aprovado" | A definir com o dono | ⏸ com o dono |
| **5.2, item 6** Desistência depois de embalado | Cancelar a nota, recusa e devolução são coisas diferentes | **Sim.** O Devoluções já separa a estornada sem retorno (não vira peça pra guardar) da devolução que chegou. A venda cancelada que ainda está no galpão é do checkout e do WMS (Mover #2817 e #2853) | Um pacote nunca entra duas vezes: pelo retorno e pela nota de devolução | ✅ o nosso lado |
| **Seção 6** Triagem repetida | Não criar trava por pacote | **Concordo:** continua permitida, com aviso (`docs/TRIAGEM-DUPLICADA.md`). Único tem de ser o comando repetido, o efeito por item e a quantidade que ainda pode voltar | O mesmo do item 3 | ⬜ junto com o item 3 |
| **Seção 6** Um card bom e um com defeito | Se um falhar, o outro não pode ser desfeito | **Já é assim:** cada card tem a própria nota e o próprio depósito, e depósito que não gravou deixa o card pendente, sem outra nota (#765) | Falhar um: o outro fica como está, e o que falhou continua pendente | ✅ #765 |
| **Seção 6** Um leitor de chave e de XML pra todos | Devoluções, DRE e Shopee leem cada um do seu jeito | **Sim, em duas etapas.** Aqui dentro, na GX1. Entre os repositórios, combinar com as conversas do DRE e da Shopee antes de criar outro; eles não dividem código, então o que se divide são os **casos de teste** | Os mesmos exemplos dão a mesma resposta nos três | ⬜ depois da GX1 |

## O texto pro contador (pergunta 4 do parecer)

Pra juntar com as perguntas do DRE, num texto só. Vale separado pra Magazine Girassol e pra GOOD Import (Simples até 31/12/2026, Lucro Presumido desde 01/01/2027):

1. Venda feita até 31/12/2026 e devolvida em 2027: qual natureza de operação usar na nota de devolução? É a mesma nas duas empresas?
2. Nessa devolução, quais impostos vão destacados, e algum deles dá crédito?
3. Se parte da venda já voltou em dezembro e o resto volta em 2027, muda alguma coisa na segunda nota?
4. Muda se o cliente é empresa com inscrição estadual, se recusou o pacote na entrega, ou se a venda foi do Full (em que o marketplace emite a devolução)?
5. Troca do produto: devolução e venda nova, ou outro par de notas?
6. Peça do cliente que volta pra conserto em garantia: que nota de entrada e de saída, e como ela fica fora do estoque?
