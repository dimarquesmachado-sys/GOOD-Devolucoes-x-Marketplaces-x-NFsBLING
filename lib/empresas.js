'use strict';

/**
 * REGISTRO DE EMPRESAS — a "ficha" de cada CNPJ que roda no Devoluções.
 * ---------------------------------------------------------------------
 * Hoje plugar empresa nova = COPIAR pasta (app-AMB tem 2.066 linhas com
 * 148 mencoes literais a "AMB"; o painel tem 3.569). A copia diverge e a
 * mesma correcao passa a ser feita duas vezes — aconteceu 2x nesta
 * semana. Com a Girassol entrando e mais uma em ~3 meses, copiar de novo
 * nao soma custo: multiplica.
 *
 * Este arquivo NAO muda comportamento. Junta num lugar so o que esta
 * espalhado e serve de CONTRATO: "isto e tudo o que uma empresa tem".
 *
 * ---------------------------------------------------------------------
 * DOIS PREFIXOS, NAO UM (apontamento P1 do Codex no PR #86)
 *
 * Eu tinha escrito que "a GOOD nao tem prefixo". Errado, e perigoso: ela
 * nao tem prefixo nas CREDENCIAIS (`BLING_CLIENT_ID`) mas TEM nos campos
 * FISCAIS (`GOOD_DEPOSITO_GERAL`, `GOOD_ID_EMPRESA_CONTROL`...).
 *
 * Com um prefixo so, migrar a producao pra este registro leria
 * `DEPOSITO_GERAL` (que ninguem configurou), jogaria fora o valor
 * configurado e cairia no padrao — mirando em deposito, natureza ou
 * empresa ERRADA, sem avisar.
 *
 * ---------------------------------------------------------------------
 * A FICHA SE DESCOBRE SOZINHA — nao e pra preencher na unha
 *
 * Regra dele (18/08): "deposito, situacao e loja sao diferentes em cada
 * empresa. precisa sempre pegar isso. se tem alguma forma de API pegar,
 * otimo." E em 26/08: "ao adicionar CNPJ novo deveria ta sempre buscando".
 *
 * O que a API do Bling v3 resolve (medido pela sonda de 18/08 no Bling
 * da AMB, nao suposto): `/naturezas-operacoes` (200, 22 itens, acha por
 * NOME), `/depositos`, `/situacoes` (mudam por empresa: AGUARDANDO e
 * 353459 na GOOD, 7259 na Girassol, 745122 na AMB) e `/lojas`.
 *
 * O que NAO resolve: `GET /empresas` da 404. O idEmpresaControl e o
 * unico campo que precisa de env.
 */

/**
 * Le env respeitando o prefixo certo.
 *   tipo 'credencial' (padrao) -> prefixoEnv    | GOOD ''      AMB 'AMB_'
 *   tipo 'fiscal'              -> prefixoFiscal | GOOD 'GOOD_'  AMB 'AMB_'
 *
 * Empresa invalida LANCA (apontamento P1): sem isso, um nome de empresa
 * digitado errado cairia no prefixo vazio e leria a credencial da GOOD —
 * exatamente a mistura entre empresas que este registro existe pra evitar.
 */
function envDaEmpresa(empresa, nome, padrao, tipo) {
  if (!empresa || typeof empresa !== 'object' || !empresa.chave) {
    throw new Error('envDaEmpresa: empresa invalida — resolva por obterEmpresa(chave) antes');
  }
  const prefixo = (tipo === 'fiscal')
    ? (empresa.prefixoFiscal != null ? empresa.prefixoFiscal : empresa.prefixoEnv)
    : empresa.prefixoEnv;
    const valor = process.env[(prefixo || '') + nome];

  // b250 - MIGRACAO PRO PADRAO, sem derrubar producao.
  //
  // [stated 05/09] "tinha q arrumar a casa toda logo, não? meu medo é lá na
  // frente essa regra ser esquecida, falhar, quebrar alguma coisa."
  //
  // Ele esta certo: regra com excecao e regra que alguem esquece. O alvo e
  // TODA empresa usar `<EMPRESA>_ALGO`, sem tabela de excecao.
  //
  // Mas renomear env var em producao derruba a integracao no ato. Entao a
  // troca e em 3 tempos, e este e o 1o: o codigo aceita OS DOIS nomes.
  //   1. (este PR) le o nome NOVO; se nao achar, cai no historico
  //   2. ele cria as vars novas no Render, sem pressa — as antigas ficam
  //   3. quando confirmar, apaga as antigas e este fallback sai
  //
  // ⚠️ `nomeHistorico` so existe nas empresas que nasceram antes da regra.
  // Empresa nova nao passa por aqui: cai direto no padrao.
  if ((valor == null || valor === '') && empresa.nomeHistorico) {
    const antigo = empresa.nomeHistorico(nome, tipo);
    if (antigo) {
      const v2 = process.env[antigo];
      if (v2 != null && v2 !== '') return v2;
    }
  }

  // ⚠️ este return sumiu na minha primeira edicao e a funcao devolvia
  // `undefined` em TODO caminho que nao fosse o fallback — inclusive pra
  // AMB, que nem tem historico. O teste em processo limpo pegou; se eu
  // tivesse testado so o caso do fallback, subia quebrado.
  return (valor == null || valor === '') ? padrao : valor;
}

const fis = (empresa, nome, padrao) => envDaEmpresa(empresa, nome, padrao, 'fiscal');

const EMPRESAS = {
  good: {
    chave: 'good',
    // ⚠️ b366 - o valor da coluna `empresa` no banco, como a AMB tem.
    //
    // Sem isto, montar a GOOD pela fabrica derruba o boot com "a ficha de
    // good nao declara chaveDados" — e foi o que aconteceu quando o teste
    // passou a usar 2 empresas DIFERENTES (antes usava 'ambtotal' duas
    // vezes, e por isso nunca tocou neste caminho).
    //
    // 📌 Conferido contra o codigo: a GOOD grava `'good'` (server.js e
    // lib/bling.js). Mesmo valor, sem orfanar nada.
    chaveDados: 'good',
    nome: 'GOOD Import (GIMPO)',
    prefixoEnv: 'GOOD_',   // b250: ALVO. O historico (vazio) fica no fallback abaixo
    // b250 - MIGRACAO: a GOOD nasceu SEM prefixo nas credenciais (era a
    // unica empresa). Agora o alvo e `GOOD_BLING_CLIENT_ID`, como toda
    // empresa nova. Enquanto as vars novas nao existem no Render, isto
    // diz onde procurar o valor antigo.
    //
    // ⚠️ QUANDO ELE CONFIRMAR que criou as 9 no Render, APAGAR esta funcao
    // — ela e andaime, nao arquitetura. Enquanto existir, a bagunca existe.
    nomeHistorico: (nome, tipo) => {
      if (tipo === 'fiscal') return null;         // fiscal ja era GOOD_
      // b250.1 (Codex, P2): `USERS` tambem nasceu sem prefixo. Sem ele
      // aqui, o `conferirEmpresa('good')` diria "GOOD_USERS faltando" e
      // `pronta: false` — um alarme falso, com tudo configurado.
      // b250.4 (Codex, P2) - LISTA INVERTIDA. Eu listava o que ACEITA
      // (`BLING|ML|USERS|ADMIN`) e isso rejeitava `MAGALU_*` e
      // `SHOPEE_LOJA_KEY`, que a GOOD tambem tem sem prefixo: o
      // `configDaEmpresa('good')` passaria a devolver Magalu VAZIO e a
      // loja Shopee no padrao errado.
      //
      // Lista fechada erra pra menos toda vez que aparece um servico novo.
      // Agora listo o que NAO e da empresa — e o resto herda o historico.
      const DO_SERVICO = /^(EMAIL_|QZ_|RENDER|SUPABASE_|ADMIN_KEY|SESSION_|PORT|NODE_)/;
      return DO_SERVICO.test(nome) ? null : nome;
    },
    prefixoFiscal: 'GOOD_',
    prefixoRota: '',
    // ⚠️ b405: a pasta no Mover-Pedidos. A GOOD segue o padrao.
    pastaCheckout: 'good-checkout-offline',
    // Uma empresa precisa de MAIS que a tabela de devolucoes pra ficar
    // isolada (apontamento do Codex): defeitos, espreita, recados e
    // de-para tambem tem tabela propria por empresa.
    tabelas: {
      devolucoes: 'devolucoes', espreitaNotas: 'espreita_notas',
      recados: 'recados', pecasRetiradas: 'pecas_retiradas', skuDepara: 'sku_depara',
      tags: 'tags', devolucaoTags: 'devolucao_tags',   // b651 - relatorio de devolucoes
    },
    defeitos: {
      colunaData: 'created_at',
      ativos: 'and(tipo.eq.problema,status.eq.concluido),tipo.eq.defeito_estoque',
      exclusao: 'marca',
      tipoRestauradoPadrao: 'problema',
      statusDecisaoFallback: 'delivered',
    },
    fiscal: {
      // Cada padrao e IDENTICO ao que roda hoje:
      //   lib/bling.js:684     GOOD_ID_EMPRESA_CONTROL || '4956030980'
      //   server.js:4850       GOOD_DEPOSITO_GERAL || '4956031259'
      //   server.js:3939-3940  GOOD_NF_ENTRADA_TIPO || '0'
      //                        GOOD_NATUREZAS_DEVOLUCAO_IDS || '5776118802,15110882187'
      idEmpresaControl:      () => fis(EMPRESAS.good, 'ID_EMPRESA_CONTROL', '4956030980'),
      depositoGeral:         () => fis(EMPRESAS.good, 'DEPOSITO_GERAL', '4956031259'),
      naturezaDevolucao:     () => fis(EMPRESAS.good, 'ID_NATUREZA_DEVOLUCAO_ENTRADA'),
      naturezasDevolucaoIds: () => fis(EMPRESAS.good, 'NATUREZAS_DEVOLUCAO_IDS', '5776118802,15110882187'),
      nfEntradaTipo:         () => fis(EMPRESAS.good, 'NF_ENTRADA_TIPO', '0'),
    },
  },

  ambtotal: {
    chave: 'ambtotal',
    nome: 'AMBTotal',
    // 14/10 - a AMB declara a marca dela (os arquivos de sempre); o padrao da peca so vale pra quem esqueceu
    // (icone512 = o mesmo arquivo, como o manifesto da AMB sempre declarou — fica igual ao de antes)
    marca: { logo: 'logo-AMB.png', icone: 'icone-AMB.png', icone512: 'icone-AMB.png' },
    prefixoEnv: 'AMB_',
    prefixoFiscal: 'AMB_',
    prefixoRota: '/amb',
    // ⚠️ b405 - A PASTA NO MOVER-PEDIDOS, que NAO segue a chave.
    //
    // Eu montava `/<chave>-checkout-offline` e achei que valia pra todas.
    // Vale pra AMB e GOOD — mas a Girassol la e `girassol-BACKUP-offline`,
    // nome historico. O link dela apontava pra uma pasta que nao existe, e
    // eu escrevi no PR e no doc que "a pasta nao existe, dara 404".
    //
    // 📌 Existe: com outro nome. Derivar da chave era o erro.
    pastaCheckout: 'amb-checkout-offline',
    // ⚠️ b447 - O TEMA VEM DA FICHA. O painel e compartilhado entre as
    // empresas, e ate aqui era roxo pra todas — o dono abriu a Girassol e
    // estava "tudo roxo". Cada empresa declara a sua paleta; o servidor injeta
    // no <head>. Os valores da AMB sao EXATAMENTE os que estavam cravados no
    // CSS, entao ela nao muda um pixel.
    //
    // 📌 SAO 3 CORES E NAO 1, por causa de contraste: o roxo serve como fundo
    // (texto branco por cima) E como texto (sobre branco) — 10,3:1 nos dois.
    // Um amarelo NAO serve nos dois: branco sobre amarelo da 1,9:1, ilegivel.
    // Entao a ficha declara a marca, o texto SOBRE a marca, e a marca COMO
    // texto — cada uma medida.
    tema: {
      marca: '#561A9E',          // fundo de botao, cabecalho
      marcaClaro: '#7B3FC4',     // o gradiente do cabecalho
      sobreMarca: '#ffffff',     // texto em cima da marca
      marcaTexto: '#561A9E',     // a marca usada como texto sobre claro
      marcaTexto2: '#6a1b9a',    // o tom secundario (badge do EAN) — preservado
      escuro: '#4a148c',         // realces escuros
      fundo: '#f5f2fb',
      borda: '#e4dcf1',
      texto: '#241a35',
      apagado: '#71659a',
      themeColor: '#1a0b2e',     // a barra do celular (PWA)
    },
    // ⚠️ b359 - O VALOR GRAVADO NA COLUNA `empresa` DO BANCO.
    //
    // O app usava o literal `'amb'` em 28 lugares (consulta, cache de
    // vinculo, aprendizado de serie). NAO e a `chave` ('ambtotal') nem o
    // `prefixoRota` ('/amb') — e um TERCEIRO identificador, que so existia
    // como string solta no codigo.
    //
    // ⚠️ TROCAR POR `chave` MUDARIA O QUE VAI PRO BANCO e orfanaria TODOS os
    // dados existentes da AMB. O valor tem que continuar exatamente 'amb'.
    //
    // 📌 Empresa nova declara o SEU aqui, e nao ha literal no codigo.
    chaveDados: 'amb',
    tabelas: {
      devolucoes: 'devolucoes_amb', espreitaNotas: 'espreita_notas_amb',
      recados: 'recados_amb', pecasRetiradas: 'pecas_retiradas_amb', skuDepara: 'sku_depara_amb',
      tags: 'tags_amb', devolucaoTags: 'devolucao_tags_amb',   // b651 - relatorio de devolucoes
    },
    defeitos: {
      colunaData: 'criado_em',
      ativos: 'tipo.eq.defeito_estoque,status.eq.problema,and(tipo.eq.problema,status.eq.concluido)',   // 19/12 (A303): o problema CONCLUIDO continua defeito (a conclusao guarda a fila no `tipo`), igual a GOOD
      exclusao: 'tipo',
      tipoRestauradoPadrao: 'defeito_estoque',
      statusDecisaoFallback: null,
    },
    fiscal: {
      //   bling-AMB.js:331      AMB_ID_EMPRESA_CONTROL || '14901993834'
      //   app-AMB.js:1482,1906  AMB_NATUREZAS_DEVOLUCAO_IDS || AMB_NATUREZA_DEVOLUCAO || '15110882041'
      //
      // ⚠️ O padrao das naturezas e SO '15110882041'. Eu tinha posto
      // '15110882041,15110128838' e o Codex pegou: a segunda passaria a
      // classificar como devolucao de cliente notas que hoje NAO sao —
      // mudanca de comportamento escondida num PR que promete nao mudar
      // nada. Se ela tiver que entrar, entra em PR proprio e testada
      // (sao 66 notas na AMB, medidas em 21/08).
      idEmpresaControl:      () => fis(EMPRESAS.ambtotal, 'ID_EMPRESA_CONTROL', '14901993834'),
      depositoGeral:         () => fis(EMPRESAS.ambtotal, 'DEPOSITO_GERAL', '14888917703'),
      naturezaDevolucao:     () => fis(EMPRESAS.ambtotal, 'ID_NATUREZA_DEVOLUCAO_ENTRADA'),
      naturezasDevolucaoIds: () => fis(EMPRESAS.ambtotal, 'NATUREZAS_DEVOLUCAO_IDS',
                                   process.env.AMB_NATUREZA_DEVOLUCAO || '15110882041'),
      nfEntradaTipo:         () => fis(EMPRESAS.ambtotal, 'NF_ENTRADA_TIPO', '0'),
    },
  },

  // ── GIRASSOL: ficha ABERTA, ainda NAO plugada ───────────────────────
  //
  // ⚠️ b328 (P1 DA AUDITORIA) - O PREFIXO AQUI DIVERGIA DO CONTRATO.
  //
  // Este bloco dizia `GIRA_`; o `contrato-empresas.json` diz `GIRASSOL_`.
  // Sao DUAS FONTES DE VERDADE pro mesmo dado — e como este bloco esta
  // COMENTADO, ninguem percebeu.
  //
  // O estrago apareceria no pior momento: ao descomentar pra plugar a
  // Girassol, o codigo procuraria `GIRA_BLING_CLIENT_ID` enquanto o Render
  // teria `GIRASSOL_BLING_CLIENT_ID`. A empresa simplesmente nao acharia
  // credencial nenhuma, e o erro ("token ausente") nao diria que o problema
  // e o NOME da variavel.
  //
  // 📌 Alinhei pro `GIRASSOL_`, que e o que o CONTRATO manda — o contrato e
  // a fonte, este registro e quem o consome.
  //
  // ⚠️ E ha um teste (`prefixo-bate-com-contrato`) que compara os dois a
  // partir de agora, inclusive no bloco comentado: divergencia em codigo
  // morto vira bug vivo no dia que alguem descomenta.
  // Nao e pra cacar id no DevTools: descobrirFicha('girassol', ...)
  // levanta deposito, natureza, situacoes e lojas pelo Bling dela.
  // So o idEmpresaControl precisa de env (GET /empresas da 404).
  //
  // ── GIRASSOL: ficha ESCRITA, empresa INATIVA ────────────────────────
  //
  // ⚠️ ESTAR AQUI NAO LIGA A EMPRESA. Quem decide e o `ativa_em.devolucoes`
  // do `contrato-empresas.json`, hoje `false` — e o bootstrap so monta as
  // ativas.
  //
  // 📌 Por que escrever antes de ligar: enquanto estava COMENTADA, o prefixo
  // aqui divergia do contrato (`GIRA_` x `GIRASSOL_`) e ninguem via, porque
  // comentario nao e testado. Escrita, ela entra nos testes de paridade — e
  // qualquer divergencia aparece HOJE, nao no dia de plugar.
  //
  // ⚠️ SEM PADRAO CRAVADO NO FISCAL, de proposito. Os ids da AMB tem padrao
  // porque sao os que rodam hoje; inventar um pra Girassol emitiria NF com
  // numero errado — e numero errado e pior que numero ausente.
  girassol: {
    chave: 'girassol',
    // ⚠️ o valor da coluna `empresa` no banco. A AMB usa 'amb' (nao
    // 'ambtotal'), entao aqui uso a chave mesmo: nao ha historico a preservar.
    chaveDados: 'girassol',
    nome: 'Magazine Girassol',
    prefixoEnv: 'GIRASSOL_',
    prefixoFiscal: 'GIRASSOL_',
    prefixoRota: '/girassol',
    // ⚠️ b405: NAO e `girassol-checkout-offline`. La a pasta e
    // `girassol-backup-offline` — conferido no repo Mover-Pedidos.
    pastaCheckout: 'girassol-backup-offline',
    // 14/10 (dono: 'o logo da girassol... ta pegando o logo da AMBTotal', na triagem e no icone da aba) - a MARCA da
    // empresa (logo e icone) vem da ficha, como o tema. Os arquivos sao os mesmos das telas de Respostas Rapidas e de
    // Estoque da Girassol no Mover-Pedidos (public/respostas-rapidas/girassol). Sem `marca` na ficha, a tela usa o
    // logo-AMB.png/icone-AMB.png (a AMB). Caminhos relativos a public-AMB (servidos sob o prefixo da empresa).
    marca: {
      logo: 'marcas/girassol/icone-192.png',
      icone: 'marcas/girassol/icone-192.png',
      iconeToque: 'marcas/girassol/apple-touch-icon.png',
    },
    // b447 - a cor da Girassol e a que ela ja usa na tela de contagem
    // (`--girassol:#f2b33d`, "a cor da empresa"). Medido:
    //   escuro #1e1a10 sobre #f2b33d  = 9,3:1  (texto sobre a marca)
    //   dourado #7a5c10 sobre branco  = 6,2:1  (a marca como texto)
    // O amarelo puro como texto daria 1,9:1 — por isso o dourado.
    tema: {
      marca: '#f2b33d',
      marcaClaro: '#f7c96a',
      sobreMarca: '#1e1a10',
      marcaTexto: '#7a5c10',
      marcaTexto2: '#8a6a15',    // o tom secundario, um pouco mais claro
      escuro: '#141b2e',         // a "carta" da contagem dela
      fundo: '#fdf8ec',
      borda: '#f0e2b8',
      texto: '#1e1a10',
      apagado: '#8a7a4a',
      themeColor: '#141b2e',
    },
    tabelas: {
      devolucoes: 'devolucoes_girassol',
      espreitaNotas: 'espreita_notas_girassol',
      recados: 'recados_girassol',
      pecasRetiradas: 'pecas_retiradas_girassol',
      skuDepara: 'sku_depara_girassol',
      tags: 'tags_girassol',             // b651 - relatorio de devolucoes
      devolucaoTags: 'devolucao_tags_girassol',
    },
    defeitos: {
      colunaData: 'criado_em',
      ativos: 'tipo.eq.defeito_estoque,status.eq.problema,and(tipo.eq.problema,status.eq.concluido)',   // 19/12 (A303): o problema CONCLUIDO continua defeito (a conclusao guarda a fila no `tipo`), igual a GOOD
      exclusao: 'tipo',
      tipoRestauradoPadrao: 'defeito_estoque',
      statusDecisaoFallback: null,
    },
    fiscal: {
      // ⚠️ TODOS sem padrao: a Girassol declara os SEUS nas envs
      // `GIRASSOL_*`, ou nao tem. O `conferirEmpresa` acusa o que falta
      // antes de alguem ativar.
      idEmpresaControl:      () => fis(EMPRESAS.girassol, 'ID_EMPRESA_CONTROL', ''),
      depositoGeral:         () => fis(EMPRESAS.girassol, 'DEPOSITO_GERAL', ''),
      naturezaDevolucao:     () => fis(EMPRESAS.girassol, 'ID_NATUREZA_DEVOLUCAO_ENTRADA', ''),
      naturezasDevolucaoIds: () => fis(EMPRESAS.girassol, 'NATUREZAS_DEVOLUCAO_IDS', ''),
      nfEntradaTipo:         () => fis(EMPRESAS.girassol, 'NF_ENTRADA_TIPO', '0'),
    },
  },
};

// 24/12 (Codex A322) - EMPRESA NOVA NAO SE ESCREVE AQUI: a ficha dela sai do contrato (`ficha_devolucoes`), conferida
// antes. As tres de cima ficam escritas porque tem historico. Ver lib/empresa-declarada.js.
const RECUSADAS = require('./empresa-declarada').acrescentarDeclaradas(EMPRESAS, require('../contrato-empresas.json'), fis);
for (const [chave, motivos] of Object.entries(RECUSADAS)) {
  console.error('⚠️ [empresas] "' + chave + '" esta no contrato-empresas.json e NAO entrou: ' + motivos.join('; '));
}

const ENVS_OBRIGATORIAS = [
  'BLING_CLIENT_ID', 'BLING_CLIENT_SECRET', 'BLING_REFRESH_TOKEN',
  'ML_CLIENT_ID', 'ML_CLIENT_SECRET', 'ML_REFRESH_TOKEN',
  'USERS',
  // ⚠️ b381 - O SEGREDO DA SESSAO ENTRA NA LISTA.
  //
  // [stated 18/09] o deploy da AMB FALHOU 3 VEZES por falta de
  // `AMB_SESSION_SECRET`: o auth passou a exigi-lo em producao (pra fechar um
  // segredo publico que estava no codigo), e ninguem criou a env.
  //
  // O servico ficou 7 versoes atrasado e o dono so descobriu porque a tela
  // mostrava uma versao velha. O `conferirEmpresa` nao pedia esta env — entao
  // dizia "so faltam credenciais" enquanto o boot morria.
  //
  // 📌 Agora ela aparece na lista do que falta, ANTES de alguem tentar ligar.
  'SESSION_SECRET',
  // ⚠️ (Codex, PR #342, P1) - SEM ADMIN_USER, `pronta:true` MENTIA.
  //
  // `USERS` entrava na lista, mas `ADMIN_USER` nao — entao uma empresa com
  // `<PREFIXO>USERS` preenchido e `<PREFIXO>ADMIN_USER` vazio passava aqui
  // como pronta. Na pratica TODO MUNDO listado em USERS vira 'estoquista'
  // (auth-AMB.js), e rotas que exigem admin (lancar estoque, gravar a NF de
  // devolucao, concluir triagem) ficam sem ninguem que possa usa-las.
  'ADMIN_USER',
];

// Banco entra na conta (apontamento do Codex): sem Supabase o servidor
// nao cria cliente e a triagem responde "Supabase nao configurado" —
// dizer pronta:true nesse estado seria mentira. Vale a env da empresa OU
// a compartilhada, que e como funciona hoje.
const ENVS_BANCO = ['SUPABASE_URL', 'SUPABASE_KEY'];

// b661 - NUNCA CAIR NA AMB. As pecas da fabrica recebem a empresa pela
// config (`CHAVE_REGISTRO`, `EMPRESA`, `CHAVE_DADOS`); quando alguem as
// cria SEM a empresa, o fallback antigo era `'ambtotal'`/`'amb'` — token,
// renovacao preventiva, loja da Shopee e pasta do checkout iam parar na
// AMB em silencio ("vazamento com cara de seguranca", b379). Agora o
// fallback e este marcador: nao existe no registro, entao o leitor de
// token diz "empresa desconhecida", a Shopee responde loja invalida, o
// checkout vira link quebrado e a fabrica recusa montar — tudo VISIVEL,
// nada da AMB e tocado.
const SEM_EMPRESA = 'sem-empresa';
// b662 - o par do SEM_EMPRESA pro PREFIXO DE ENV. `PREFIXO_ENV || 'AMB_'`
// fazia uma peca criada sem prefixo ler `AMB_BLING_*`, `AMB_ML_*`,
// `AMB_SHOPEE_LOJA`... — as CREDENCIAIS da AMB, em silencio. Com este
// prefixo ela le `SEMEMPRESA_*`, que nao existe: "sem token", "sem loja",
// "sem e-mail", todos visiveis. (A GOOD passa '' de proposito em algumas
// pecas, e '' e respeitado onde a peca testa `!= null`.)
const PREFIXO_SEM_EMPRESA = 'SEMEMPRESA_';

function obterEmpresa(chave) {
  const id = String(chave || '').toLowerCase();
  const e = EMPRESAS[id];
  if (!e) throw new Error('empresa desconhecida: ' + chave + (RECUSADAS[id] ? ' (declarada no contrato, com problema: ' + RECUSADAS[id].join('; ') + ')' : ''));
  return e;
}

function listarEmpresas() { return Object.keys(EMPRESAS).map((k) => EMPRESAS[k]); }

// b391 (P2 Codex #326): mesmo minimo que auth-AMB.js:137 e server.js:2955
// exigem em producao. Sem isso, `conferirEmpresa` dizia `pronta:true` com um
// SESSION_SECRET curto — e o boot morria na primeira sessao de admin.
const SESSION_SECRET_MIN = 16;

function conferirEmpresa(chave) {
  const e = obterEmpresa(chave);
  const faltando = [];
  // ⚠️ b425 - EM `remoto`, O REFRESH LOCAL NAO E SO DISPENSAVEL: E ERRADO TER.
  //
  // O refresh do Bling e do ML e de USO UNICO. O desenho eleito e UM dono (o
  // Mover-Pedidos) renovando e os outros LENDO o access vigente. Copiar o
  // refresh pra ca criaria um segundo escritor — a corrida que ja deu `403 ...
  // o do ML e de uso unico` no log do dono.
  //
  // 📌 Entao o conferidor para de EXIGIR o refresh do eixo que estiver em
  // `remoto`. Sem isto ele reprovaria a Girassol pra sempre, ou — pior —
  // alguem copiaria o refresh so pra ele ficar verde, que e exatamente o que
  // nao pode acontecer.
  //
  // ⚠️ Vale SO em `remoto`. Em `sombra`/`local` a empresa renova ela mesma e
  // o refresh continua obrigatorio, como e pra AMB hoje.
  const tokenLeitor = require('./token-leitor');
  const eixoRemoto = (envSufixo) => {
    const integracao = /^BLING_/.test(envSufixo) ? 'bling'
      : (/^ML_/.test(envSufixo) ? 'ml' : null);
    if (!integracao) return false;
    return tokenLeitor.politicaDe(e.chave, integracao) === 'remoto';
  };

  // b699 - O SEGREDO DE SESSAO DA HOSPEDEIRA TEM OUTRO NOME.
  //
  // A raiz (prefixoRota '') nao usa o auth da fabrica: o segredo dela e `ADMIN_SESSION_SECRET` (ou o antigo
  // `SESSION_SECRET`) — server.js, `_segredoSessao`. Aqui eu pedia `GOOD_SESSION_SECRET`, que NENHUM codigo
  // le: a GOOD saia com "1 env faltando" pra sempre (sonda de producao, 15/11), e a unica forma de ficar
  // verde seria criar uma env que nao serve pra nada. Confiro a que a raiz le de verdade, pelo nome dela.
  const hospedeira = e.prefixoRota === '';
  ENVS_OBRIGATORIAS.forEach((n) => {
    const segredoDaRaiz = hospedeira && n === 'SESSION_SECRET';
    const valor = segredoDaRaiz
      ? (process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET)
      : envDaEmpresa(e, n);
    const nomeDaEnv = segredoDaRaiz ? 'ADMIN_SESSION_SECRET' : e.prefixoEnv + n;
    if (!valor) {
      // o refresh do eixo em `remoto` vem do dono, nao daqui
      if (/_REFRESH_TOKEN$/.test(n) && eixoRemoto(n)) return;
      faltando.push(nomeDaEnv);
      return;
    }
    if (n === 'SESSION_SECRET' && String(valor).trim().length < SESSION_SECRET_MIN) {
      faltando.push(nomeDaEnv + ' (curto, min ' + SESSION_SECRET_MIN + ' chars)');
    }
  });
  // ⚠️ b425 - EM `remoto`, A CHAVE DE LEITURA VIRA OBRIGATORIA.
  //
  // Sem ela o leitor nao consegue pedir o token ao dono, e — como `remoto`
  // proibe cair no local — TODA chamada ao Bling/ML daquela empresa falha.
  //
  // 📌 Dispensar o refresh sem exigir a chave seria trocar um pedido por um
  // buraco: o conferidor diria `pronta: true` e a empresa nao faria uma
  // chamada sequer. O alivio de um lado paga o rigor do outro.
  const algumEixoRemoto = ['bling', 'ml']
    .some((i) => tokenLeitor.politicaDe(e.chave, i) === 'remoto');
  if (algumEixoRemoto && !process.env.ADMIN_TOKEN_LEITURA_KEY) {
    faltando.push('ADMIN_TOKEN_LEITURA_KEY (sem prefixo — o eixo esta em `remoto`'
      + ' e sem ela nenhuma chamada sai)');
  }

  ENVS_BANCO.forEach((n) => {
    if (!envDaEmpresa(e, n) && !process.env[n]) faltando.push(e.prefixoEnv + n + ' (ou ' + n + ')');
  });
  const fiscalVazio = [];
  Object.keys(e.fiscal).forEach((campo) => {
    const v = e.fiscal[campo];
    const valor = (typeof v === 'function') ? v() : v;
    const vazio = Array.isArray(valor) ? valor.length === 0 : !valor;
    // naturezaDevolucao pode vir da API por NOME — vazia aqui nao reprova
    if (vazio && campo !== 'naturezaDevolucao') fiscalVazio.push(campo);
  });
  // 14/10 - AVISOS (nao reprovam): sem tema/marca a empresa funciona, mas a tela sai com as cores e o logo da AMB —
  // foi o que a Girassol mostrou ate o b616. So vale pra quem usa as telas da fabrica (tem prefixoRota).
  const avisos = [];
  if (e.prefixoRota) {
    if (!e.tema) avisos.push('sem `tema` na ficha: a triagem e o painel saem com as cores da AMB');
    else {
      // tema parcial (`tema: {}`) injeta `undefined` no CSS — cada cor que a tela usa tem de existir (marcaTexto2 e opcional)
      for (const k of ['marca', 'marcaClaro', 'sobreMarca', 'marcaTexto', 'escuro', 'fundo', 'borda', 'texto', 'apagado', 'themeColor']) {
        if (!e.tema[k]) avisos.push('`tema.' + k + '` ausente na ficha: a tela injeta a cor como undefined');
      }
    }
    if (!e.marca) avisos.push('sem `marca` na ficha: a triagem, a aba e o atalho mostram o logo da AMB');
    else {
      // marca parcial cai em silencio nos arquivos da AMB (criarMarca) — logo e icone sao obrigatorios (iconeToque cai no icone)
      for (const k of ['logo', 'icone']) {
        if (!e.marca[k]) avisos.push('`marca.' + k + '` ausente na ficha: essa parte sai com o arquivo da AMB');
      }
      const pub = require('path').join(__dirname, '..', 'amb-devolucoes', 'public-AMB');
      for (const k of ['logo', 'icone', 'iconeToque']) {
        if (e.marca[k] && !require('fs').existsSync(require('path').join(pub, e.marca[k]))) avisos.push('arquivo da marca nao existe: public-AMB/' + e.marca[k]);
      }
    }
  }
  return {
    chave: e.chave, nome: e.nome,
    pronta: faltando.length === 0 && fiscalVazio.length === 0,
    envsFaltando: faltando, fiscalSemValor: fiscalVazio, avisos,
  };
}

/**
 * DESCOBRE a ficha perguntando pro Bling DAQUELA empresa.
 *
 * Assinatura do cliente segue a do repo — `chamarBling(caminho, opcoes)`,
 * metodo dentro de `opcoes` (lib/bling.js:106, bling-AMB.js:145). Eu
 * tinha escrito `chamarBling('GET', caminho)`: assim a GOOD pediria a URL
 * relativa "GET" e a AMB pediria "/GET", e a descoberta nao acharia nada,
 * em silencio. O Codex pegou.
 *
 * ⚠️ Os clientes NAO LANCAM em erro de HTTP/rede: RESOLVEM com
 * `{ ok:false }`. So try/catch nao ve, e a falha viraria "lista vazia com
 * sucesso" — com 4 chamadas falhando ainda daria pronta:true. Por isso o
 * `ok` e checado explicitamente.
 *
 * AMBIGUIDADE NAO ESCOLHE: um candidato serve; mais de um recusa, mostra
 * os candidatos e diz qual env resolve. E o override configurado e lido
 * ANTES — senao a saida mandaria definir uma env que ninguem leria.
 */
async function descobrirFicha(chave, chamarBling) {
  const e = obterEmpresa(chave);
  const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
  const problemas = [];

  // Le um catalogo INTEIRO, pagina por pagina.
  //
  // Dois detalhes que o Codex pegou e que fariam a descoberta mentir:
  //
  // 1) URL ABSOLUTA. O cliente da AMB prepende a base da API sozinho
  //    (bling-AMB.js:146), o da GOOD NAO (lib/bling.js:106 manda a url
  //    crua pro axios). Passar caminho relativo faria as 4 chamadas da
  //    GOOD voltarem ok:false por URL invalida — descoberta impossivel
  //    justamente na empresa mais antiga. Aqui a URL ja sai absoluta,
  //    que e o formato que os dois clientes aceitam.
  //
  // 2) PAGINACAO. Catalogo com mais de uma pagina viria cortado: um
  //    deposito "Geral" na pagina 2 seria reportado como INEXISTENTE, e
  //    as listas "vivas" sairiam truncadas sem ninguem perceber. A
  //    producao ja pagina assim (lib/bling.js:220, 279, 357).
  const BASE_BLING = 'https://api.bling.com.br/Api/v3';
  const LIMITE = 100;
  const MAX_PAGINAS = 20;   // 2.000 itens: catalogo fiscal nao chega perto

  async function lista(caminho, rotulo) {
    const tudo = [];
    for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
      const url = BASE_BLING + caminho + '?limite=' + LIMITE + '&pagina=' + pagina;
      let r;
      try { r = await chamarBling(url, { method: 'GET' }); }
      catch (err) {
        problemas.push(rotulo + ': ' + String((err && err.message) || err));
        return tudo;
      }
      // os clientes deste repo RESOLVEM { ok:false } em vez de lancar
      if (r && r.ok === false) {
        problemas.push(rotulo + ': ' + String(r.erro || r.error || r.status || 'falhou'));
        return tudo;
      }
      const dados = (r && r.data && r.data.data) || (r && r.data) || [];
      const pagAtual = Array.isArray(dados) ? dados : [];
      tudo.push(...pagAtual);
      if (pagAtual.length < LIMITE) break;   // ultima pagina
    }
    return tudo;
  }

  const depositos = (await lista('/depositos', 'depositos'))
    .map((d) => ({ id: String(d.id), nome: d.descricao || d.nome || '' }));
  let depositoGeral = null;
  const depForcado = fis(e, 'DEPOSITO_GERAL');
  if (depForcado) {
    const achado = depositos.find((d) => d.id === String(depForcado));
    depositoGeral = achado || { id: String(depForcado), nome: '(definido por env)' };
    if (depositos.length && !achado) {
      problemas.push('o deposito de ' + e.prefixoFiscal + 'DEPOSITO_GERAL (' + depForcado + ') nao existe nesta empresa');
    }
  } else {
    const gerais = depositos.filter((d) => norm(d.nome) === 'geral');
    if (gerais.length === 1) depositoGeral = gerais[0];
    else if (gerais.length > 1) problemas.push('mais de um deposito "Geral" — defina ' + e.prefixoFiscal + 'DEPOSITO_GERAL');
    // Catalogo VAZIO com sucesso tambem reprova (apontamento do Codex):
    // antes, /depositos respondendo [] deixava depositoGeral null SEM
    // registrar problema — e a ficha se declarava pronta sem ter deposito.
    else problemas.push(depositos.length
      ? 'nenhum deposito "Geral" — defina ' + e.prefixoFiscal + 'DEPOSITO_GERAL'
      : 'o Bling desta empresa nao devolveu NENHUM deposito');
  }

  const naturezas = (await lista('/naturezas-operacoes', 'naturezas'))
    .map((n) => ({ id: String(n.id), nome: n.descricao || '' }));
  let naturezaDevolucao = null;
  const natForcada = fis(e, 'ID_NATUREZA_DEVOLUCAO_ENTRADA');
  if (natForcada) {
    const achada = naturezas.find((n) => n.id === String(natForcada));
    naturezaDevolucao = achada || { id: String(natForcada), nome: '(definida por env)' };
    if (naturezas.length && !achada) {
      problemas.push('a natureza de ' + e.prefixoFiscal + 'ID_NATUREZA_DEVOLUCAO_ENTRADA (' + natForcada + ') nao existe nesta empresa');
    }
  } else {
    const exatas = naturezas.filter((n) => norm(n.nome) === 'devolucao de mercadoria - entrada');
    // "Devolucao de COMPRA" fica na lista logo ANTES da certa e nao serve:
    // pegar a errada joga a NF de devolucao na natureza errada.
    const perto = naturezas.filter((n) => /devolu/.test(norm(n.nome)) && /entrada/.test(norm(n.nome)) && !/compra/.test(norm(n.nome)));
    if (exatas.length === 1) naturezaDevolucao = exatas[0];
    else if (exatas.length > 1) problemas.push('mais de uma natureza com o nome exato — defina ' + e.prefixoFiscal + 'ID_NATUREZA_DEVOLUCAO_ENTRADA');
    else if (perto.length === 1) naturezaDevolucao = perto[0];
    else if (perto.length > 1) problemas.push('mais de uma natureza de "devolucao ... entrada" — defina ' + e.prefixoFiscal + 'ID_NATUREZA_DEVOLUCAO_ENTRADA');
    else problemas.push(naturezas.length
      ? 'nenhuma natureza de "devolucao ... entrada" nesta empresa'
      : 'o Bling desta empresa nao devolveu NENHUMA natureza de operacao');
  }

  const situacoes = (await lista('/situacoes', 'situacoes'))
    .map((x) => ({ id: String(x.id), nome: x.nome || x.descricao || '' }));
  const lojas = (await lista('/lojas', 'lojas'))
    .map((x) => ({ id: String(x.id), nome: x.descricao || x.nome || '' }));

  const idEmpresaControl = e.fiscal.idEmpresaControl ? e.fiscal.idEmpresaControl() : null;
  if (!idEmpresaControl) {
    problemas.push('idEmpresaControl NAO vem por API (GET /empresas da 404) — defina ' + e.prefixoFiscal + 'ID_EMPRESA_CONTROL');
  }

  return {
    empresa: e.chave, nome: e.nome,
    pronta: problemas.length === 0,
    descoberto: {
      depositoGeral, naturezaDevolucao,
      totalDepositos: depositos.length, totalNaturezas: naturezas.length,
      totalSituacoes: situacoes.length, totalLojas: lojas.length,
    },
    manual: { idEmpresaControl },
    // Listas VIVAS, de proposito nao viram snapshot: a AMB valida
    // deposito contra bling.listarDepositos() na hora do pedido
    // (app-AMB.js:1052). Congelar faria o sistema recusar deposito novo
    // — ou aceitar um que ja foi removido do Bling.
    listas: { depositos, naturezas, situacoes, lojas },
    problemas,
  };
}

// ⚠️ revisao Codex no PR #308 (P1) - LIA `ficha.ativa_em`, QUE NAO EXISTE.
//
// `ativa_em` e campo do CONTRATO (`contrato-empresas.json`), nunca foi
// copiado pra `EMPRESAS` (a ficha deste arquivo). `declarada` saia sempre
// `null` pra qualquer empresa que nao fosse a AMB, e nenhuma outra jamais
// entrava — o campo era decoracao mesmo depois deste bloco existir.
//
// 📌 Agora le do CONTRATO de verdade, que e a fonte declarada no comentario
// abaixo.
const CONTRATO_EMPRESAS = require('../contrato-empresas.json');

// ⚠️ b358 - QUEM ESTA ATIVA NO DEVOLUCOES, pelo CONTRATO.
//
// O contrato ja declara `ativa_em: { "mover-pedidos": true, devolucoes: false }`
// por empresa — a revisao pediu isso justamente pra "zero deploy" ser
// verdade: a ficha existe implantada e e ATIVADA por configuracao.
//
// 📌 So faltava alguem LER. Sem isso, o bootstrap montava `/amb` cravado e o
// campo era decoracao.
//
// ⚠️ A AMB entra mesmo com `ativa_em` nulo: ela JA opera hoje, e um contrato
// incompleto nao pode derrubar producao. Quem exige declaracao explicita e
// empresa NOVA — que e onde o risco mora.
function empresasAtivasNoDevolucoes() {
  const fora = [];
  for (const [chave, ficha] of Object.entries(EMPRESAS || {})) {
    const contratoDaEmpresa = (CONTRATO_EMPRESAS.empresas || {})[chave];
    const ativa = contratoDaEmpresa && contratoDaEmpresa.ativa_em;
    const declarada = ativa && typeof ativa === 'object'
      ? ativa.devolucoes === true
      : null;

    // a AMB de hoje: opera, mesmo sem o campo preenchido
    const eAMB = chave === 'ambtotal';
    if (declarada === true || (eAMB && declarada !== false)) {
      fora.push({
        chave,
        rota: (ficha.prefixoRota || (eAMB ? '/amb' : '/' + chave)),
      });
    }
  }
  return fora;
}

/* b801 (V-17, ensaio de CNPJ novo) — a empresa cuja ficha entrou DESLIGADA no contrato (`ativa_em.devolucoes: false`,
   como o gerador escreve) e ainda nao foi ligada. So o `false` EXPLICITO conta: a GOOD e a AMB nao tem o campo e operam. */
function desligadaNoContrato(chave) {
  const doContrato = (CONTRATO_EMPRESAS.empresas || {})[chave];
  const ativa = doContrato && doContrato.ativa_em;
  return !!(ativa && typeof ativa === 'object' && ativa.devolucoes === false);
}

module.exports = {
  empresasAtivasNoDevolucoes, desligadaNoContrato,
  EMPRESAS, ENVS_OBRIGATORIAS, ENVS_BANCO, SEM_EMPRESA, PREFIXO_SEM_EMPRESA,
  envDaEmpresa, obterEmpresa, listarEmpresas, conferirEmpresa, descobrirFicha,
};
