'use strict';
/* A FICHA QUE SAI DO CONTRATO (24/12/2026 — auditoria do Codex, A322).

   Empresa nova exigia DUAS colagens com os mesmos dados: a ficha em `lib/empresas.js` (codigo) e a entrada em
   `contrato-empresas.json`. Aqui a declaracao e uma so — a do contrato, com o bloco `ficha_devolucoes`:

     "ficha_devolucoes": {
       "tema":  { "marca": "#...", ... },                 as cores (COR_OBRIGATORIA)
       "marca": { "logo": "marcas/<chave>/...", ... },    logo e icones
       "pasta_checkout": "<chave>-checkout-offline"       opcional: a pasta dela no Mover-Pedidos
     }

   O resto da ficha (prefixos, rota, tabelas) sai dos campos que o contrato ja tem, e a regra dos defeitos e a da
   fabrica. O gerador copiava essa regra a mao e ficou com a de ANTES do A303: numa empresa nova, o problema concluido
   sumiria do estoque de defeitos.

   A declaracao e conferida ANTES de virar ficha. Com problema, a empresa NAO entra, o motivo e dito (no log do boot e
   em quem perguntar por ela), e as que ja rodam seguem: cadastrar um CNPJ nao pode parar os outros.

   O que continua fora daqui, de proposito: ids fiscais (env, sem padrao — numero errado e pior que ausente), as
   credenciais, o provisionamento do banco e o `ativa_em` (ligar e o ultimo passo). */

/* a regra do estoque de defeitos no schema da fabrica (o que sql/provisionar-empresa.sql cria) */
const DEFEITOS_DA_FABRICA = Object.freeze({
  colunaData: 'criado_em',
  ativos: 'tipo.eq.defeito_estoque,status.eq.problema,and(tipo.eq.problema,status.eq.concluido)',   // A303: o concluido continua defeito
  exclusao: 'tipo',
  tipoRestauradoPadrao: 'defeito_estoque',
  statusDecisaoFallback: null,
});

const COR_OBRIGATORIA = ['marca', 'marcaClaro', 'sobreMarca', 'marcaTexto', 'escuro', 'fundo', 'borda', 'texto', 'apagado', 'themeColor'];
const COR_OPCIONAL = ['marcaTexto2'];
const ARQUIVO_OBRIGATORIO = ['logo', 'icone'];
const ARQUIVO_OPCIONAL = ['iconeToque', 'icone512'];

/* enderecos que a raiz do servidor (a GOOD) ja responde: uma empresa com esse nome ficaria por cima deles */
const ROTAS_DA_RAIZ = ['passe', 'admin', 'api', 'bling', 'callback', 'health', 'js', 'magalu', 'ml'];

const objeto = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const texto = (x) => (typeof x === 'string' ? x : '');

/* todo nome pelo qual a empresa atende: a chave, o id, os apelidos e a rota sem a barra */
const nomesDe = (chave, e) => [...new Set([chave, e.id_canonico, ...(Array.isArray(e.aliases) ? e.aliases : []), texto(e.slug_http).replace(/^\/+/, '')]
  .map((n) => String(n == null ? '' : n).trim().toLowerCase()).filter(Boolean))];

/* os motivos pelos quais a entrada `chave` do contrato nao pode virar ficha ([] = pode) */
function problemasDaDeclaracao(chave, empresas) {
  const e = empresas[chave];
  if (!objeto(e)) return ['a entrada nao e um objeto'];
  const p = [];
  if (!/^[a-z][a-z0-9]{2,14}$/.test(chave)) p.push('a chave tem que ser minuscula, comecar por letra e ter de 3 a 15 caracteres');
  if (e.id_canonico !== chave) p.push('`id_canonico` diferente da chave');
  if (!texto(e.nome).trim()) p.push('falta `nome`');
  /* Codex, #728: rota e prefixos SAO a chave. Escolhidos a parte, caiam em cima de uma pagina do servidor
     (/termos-de-uso) ou de uma env de outro (`ADMIN_` + `SESSION_SECRET`). So as escritas tem nome historico diferente. */
  for (const [campo, certo] of [['slug_http', '/' + chave], ['prefixo_env', chave.toUpperCase() + '_'], ['prefixo_fiscal', chave.toUpperCase() + '_']]) {
    if (e[campo] !== certo) p.push('`' + campo + '` tem que ser ' + certo);
  }
  if (ROTAS_DA_RAIZ.includes(chave)) p.push('/' + chave + ' ja e um endereco do servidor');
  if (!/^_[a-z0-9]{2,12}$/.test(texto(e.sufixo_tabelas))) p.push('`sufixo_tabelas` tem que ser _ e de 2 a 12 letras minusculas ou numeros');
  else if (e.sufixo_tabelas === '_good') p.push('`sufixo_tabelas` _good e reservado: `good` e o valor da GOOD na coluna `empresa`');

  // nome repetido = perguntar pela empresa nova e receber a outra (a loja do TikTok casa por apelido); sufixo repetido =
  // gravar na tabela da outra
  if (!Array.isArray(e.aliases) || e.aliases.some((a) => !texto(a).trim())) p.push('`aliases` tem que ser uma lista de nomes');
  const meus = nomesDe(chave, e);
  for (const [outra, o] of Object.entries(empresas)) {
    if (outra === chave || !objeto(o)) continue;
    const repetidos = nomesDe(outra, o).filter((n) => meus.includes(n));
    if (repetidos.length) p.push('o nome ' + repetidos.join(', ') + ' ja e de ' + outra);
    if (texto(e.sufixo_tabelas) && o.sufixo_tabelas === e.sufixo_tabelas) p.push('`sufixo_tabelas` ' + e.sufixo_tabelas + ' ja e de ' + outra);
  }

  const f = e.ficha_devolucoes;
  const sobra = (o, conhecidos, onde) => Object.keys(o).filter((k) => !k.startsWith('_') && !conhecidos.includes(k)).forEach((k) => p.push('`' + onde + k + '` nao existe (erro de digitacao?)'));
  sobra(f, ['tema', 'marca', 'pasta_checkout'], 'ficha_devolucoes.');
  if (!objeto(f.tema)) p.push('falta `ficha_devolucoes.tema` (as cores)');
  else {
    sobra(f.tema, [...COR_OBRIGATORIA, ...COR_OPCIONAL], 'ficha_devolucoes.tema.');
    for (const k of [...COR_OBRIGATORIA, ...COR_OPCIONAL]) {
      if (f.tema[k] === undefined && COR_OPCIONAL.includes(k)) continue;
      if (!/^#[0-9a-f]{6}$/i.test(texto(f.tema[k]))) p.push('`ficha_devolucoes.tema.' + k + '` tem que ser uma cor #rrggbb');
    }
  }
  if (!objeto(f.marca)) p.push('falta `ficha_devolucoes.marca` (logo e icone)');
  else {
    sobra(f.marca, [...ARQUIVO_OBRIGATORIO, ...ARQUIVO_OPCIONAL], 'ficha_devolucoes.marca.');
    for (const k of [...ARQUIVO_OBRIGATORIO, ...ARQUIVO_OPCIONAL]) {
      if (f.marca[k] === undefined && ARQUIVO_OPCIONAL.includes(k)) continue;
      if (!/^marcas\/[a-z0-9-]+\/[a-z0-9-]+\.(png|svg|jpg|webp)$/.test(texto(f.marca[k]))) p.push('`ficha_devolucoes.marca.' + k + '` tem que ser marcas/<pasta>/<arquivo>.png');
    }
  }
  if (f.pasta_checkout !== undefined && !/^[a-z0-9-]+$/.test(texto(f.pasta_checkout))) p.push('`ficha_devolucoes.pasta_checkout` tem que ser o nome da pasta, sem barra');
  return p;
}

/* a ficha, no formato das escritas em lib/empresas.js. `ler(empresa, nome, padrao)` le a env fiscal */
function fichaDaDeclaracao(chave, e, ler) {
  const suf = e.sufixo_tabelas;
  const ficha = {
    chave,
    chaveDados: suf.slice(1),     // o valor da coluna `empresa` no banco
    nome: e.nome.trim(),
    prefixoEnv: e.prefixo_env,
    prefixoFiscal: e.prefixo_fiscal,
    prefixoRota: e.slug_http,
    tabelas: {
      devolucoes: 'devolucoes' + suf, espreitaNotas: 'espreita_notas' + suf, recados: 'recados' + suf,
      pecasRetiradas: 'pecas_retiradas' + suf, skuDepara: 'sku_depara' + suf, tags: 'tags' + suf, devolucaoTags: 'devolucao_tags' + suf,
    },
    defeitos: { ...DEFEITOS_DA_FABRICA },
    tema: { ...e.ficha_devolucoes.tema },
    marca: { ...e.ficha_devolucoes.marca },
  };
  if (e.ficha_devolucoes.pasta_checkout) ficha.pastaCheckout = e.ficha_devolucoes.pasta_checkout;
  // sem padrao: a empresa declara os SEUS nas envs, ou o conferirEmpresa acusa
  ficha.fiscal = {
    idEmpresaControl: () => ler(ficha, 'ID_EMPRESA_CONTROL', ''),
    depositoGeral: () => ler(ficha, 'DEPOSITO_GERAL', ''),
    naturezaDevolucao: () => ler(ficha, 'ID_NATUREZA_DEVOLUCAO_ENTRADA', ''),
    naturezasDevolucaoIds: () => ler(ficha, 'NATUREZAS_DEVOLUCAO_IDS', ''),
    nfEntradaTipo: () => ler(ficha, 'NF_ENTRADA_TIPO', '0'),
  };
  return ficha;
}

/* acrescenta em `registro` as empresas que o contrato declara e que nao tem ficha escrita. A escrita SEMPRE vale
   (a GOOD, a AMB e a Girassol tem historico que o contrato nao conta). Devolve { chave: [motivos] } das recusadas. */
function acrescentarDeclaradas(registro, contrato, ler) {
  const empresas = (contrato && contrato.empresas) || {};
  const recusadas = {};
  for (const [chave, e] of Object.entries(empresas)) {
    if (Object.hasOwn(registro, chave)) continue;
    if (!objeto(e) || e.ficha_devolucoes === undefined) {
      // so no Mover-Pedidos: nada a fazer. Ligada AQUI sem ficha: alguem espera ve-la no ar
      if (objeto(e) && objeto(e.ativa_em) && e.ativa_em.devolucoes === true) recusadas[chave] = ['ligada no contrato (`ativa_em.devolucoes`), mas sem `ficha_devolucoes`'];
      continue;
    }
    const problemas = objeto(e.ficha_devolucoes) ? problemasDaDeclaracao(chave, empresas) : ['`ficha_devolucoes` nao e um objeto'];
    if (problemas.length) recusadas[chave] = problemas;
    else registro[chave] = fichaDaDeclaracao(chave, e, ler);
  }
  return recusadas;
}

module.exports = { DEFEITOS_DA_FABRICA, COR_OBRIGATORIA, ROTAS_DA_RAIZ, problemasDaDeclaracao, acrescentarDeclaradas };
