// ============================================================
// GOOD Devolucoes - Marketplaces - NFs
// Fase 3.6: Triagem (estoquista), area admin, email, fotos
// ============================================================

// 17/12/2026 - NENHUM SEGREDO SAI (lib/saida-sem-segredo.js): a rede da saida entra ANTES de qualquer modulo carregar, pra
// valer tambem pro que cada um escreve no log ao subir. O dono, depois de ver a ADMIN_KEY dele dentro do JSON de uma rota
// de outro servico: "Jamais pode entregar a admin key ou outras senhas." Corpo e cabecalho de toda resposta e o log trocam
// por asteriscos o valor das variaveis com nome de segredo (as chaves, os client secret e os tokens das tres empresas, que
// aqui moram no ambiente); o log, tambem a senha de cada usuario das listas *_USERS. Emergencia: SEGREDOS_SAIDA=desligado.
// 27/12/2026 - a senha da equipe num lugar so (EQUIPE_SENHAS): antes de qualquer login ler a lista dele, e da rede da saida.
require('./lib/senhas-da-equipe').aplicar();
const saidaSemSegredo = require('./lib/saida-sem-segredo');
saidaSemSegredo.instalar();
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');

const app = express();
// b794 (V-14) - HANDLER `async` QUE ESTOURA NAO DERRUBA MAIS O PROCESSO: a rejeicao vira `next(err)` (aqui) e o tratador
// final (la embaixo, logo antes do `app.listen`) responde 500. Medido em 21/11: `?campo[toString]=x` derrubava o processo
// em 46 rotas, duas delas sem sessao. Vale pras 3 empresas (o servico e um so). Ver lib/rota-segura.js.
const rotaSegura = require('./lib/rota-segura');
rotaSegura.instalar();
// seg1.2 - no Render a aplicacao roda atras do proxy da plataforma. Sem
// isto, req.ip seria o IP do proxy (todo mundo igual) e o freio do login
// nao distinguiria clientes; com 1 salto confiavel, req.ip e o endereco
// carimbado pelo proxy - nao o X-Forwarded-For cru enviado pelo cliente.
app.set('trust proxy', 1);
app.disable('x-powered-by');   // 21/12/2026 (check de seguranca): a resposta nao anuncia o que roda por tras (vale pras 3 empresas: o app e um so)
app.use((req, res, next) => { saidaSemSegredo.protegerResposta(res, req); next(); });   // 17/12: toda resposta (das tres empresas) passa pela rede dos segredos
const PORT = process.env.PORT || 3000;

// === ML / Bling / Render (Fase 1+2) ===
// Movidos para modulos em lib/ na v3.15.3
const blingClient = require('./lib/bling');
const mlClient = require('./lib/ml');

// v3.16.0 - Dashboard de relatorios
const registrarRotasRelatorios = require('./lib/rotas-relatorios');
const { exigirFotosValidas, nomeDePastaSeguro } = require('./lib/fotos-referencia');   // b706 (P1-01) - so grava foto que veio do upload deste servidor
const { escaparHtml } = require('./lib/html-texto');   // b707 (P1-02) - callbacks/setups: o que vem do provedor e texto
// b650 - a peca virou multiempresa: a busca textual que ela usava por dentro
// agora e injetada por quem registra (aqui, a da GOOD).
const produtosClient = require('./lib/produtos-client');

// Re-exports pra manter mesma sintaxe nas chamadas existentes
const chamarBling = blingClient.chamarBling;
const renovarTokenBling = blingClient.renovarTokenBling;
const buscarPedidoBlingPorNumeroLoja = blingClient.buscarPedidoBlingPorNumeroLoja;
const buscarPedidoBlingPorId = blingClient.buscarPedidoBlingPorId;
const buscarNFePorId = blingClient.buscarNFePorId;
const { vendaPelaNota } = require('./lib/venda-pela-nota');
const buscarNFnoBlingPorNumero = blingClient.buscarNFnoBlingPorNumero;
// b221.1 (Codex): QUARTA funcao fantasma deste repo. A GOOD reexporta uma a
// uma, e eu chamei `buscarNFPelaChave` sem esta linha — ReferenceError
// engolido pelo catch, e a fase zero nao fazia UMA chamada ao Bling. O
// teste de imports nao pegou porque ele procura `require`, nao este padrao
// de reexportacao. Ampliado abaixo.
const buscarNFPelaChave = blingClient.buscarNFPelaChave;
const buscarNFnoBlingPorOrderId = blingClient.buscarNFnoBlingPorOrderId;
const buscarNFBlindada = blingClient.buscarNFBlindada;

// v3.30 - itens da NF no formato salvo em devolucoes.nf_itens (jsonb)
// v3.43 - helpers NF/pessoa/municipio movidos p/ lib/nf-pessoa.js
// (instanciados abaixo, apos chamarBling e sleep existirem)
const buscarProdutoBlingPorSku = blingClient.buscarProdutoBlingPorSku;
const trocarCodePorTokenBling = blingClient.trocarCodePorTokenBling;
const chamarML = mlClient.chamarML;
const renovarTokenML = mlClient.renovarTokenML;
const buscarNFnoML = mlClient.buscarNFnoML;

// b250.2 (Codex, P1+P2) - EU COBRI OS MODULOS E ESQUECI O SERVER.
//
// O passo anterior fez `lib/bling.js` e `lib/ml.js` aceitarem os dois
// nomes, mas o `server.js` continuava lendo `USERS` e `ML_USER_ID` direto.
// Quando ele apagasse as antigas: sem `USERS` NINGUEM LOGA, e sem
// `ML_USER_ID` os envios ficam sem destinatario. Silencioso nos dois.
//
// ⚠️ VARRI TODAS as envs sem prefixo daqui (13), em vez de so as 2
// citadas, e separei: 3 sao DA EMPRESA e migram; as outras 10 (EMAIL_*,
// QZ_*, RENDER) sao do SERVICO, nao do CNPJ — nao migram.
const envGood = (nome) => {
  const novo = process.env['GOOD_' + nome];
  if (novo != null && novo !== '') return novo;
  return process.env[nome];   // historico: a GOOD nasceu sem prefixo
};

const ML_USER_ID = envGood('ML_USER_ID');

// === FASE 3: Supabase + Email + Auth ===
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const supabase = (SUPABASE_URL && SUPABASE_KEY)
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false }, global: { fetch: require('./lib/banco-com-prazo').fetchDoBanco } })
  : null;

// ============================================================
// v3.41 - SHOPEE extraida para lib/shopee-proxy.js (enxugamento)
const shopee = require('./lib/shopee-proxy');

// v3.52 - MAGALU: devolucao la e um TICKET de pos-venda com "remessa reversa".
// OAuth 2.0 via ID Magalu; tokens persistidos nas env vars do Render.
const { atualizarTokensNoRender: _attRender } = require('./lib/render-tokens');
// b569 - UNIFICACAO DO MAGALU: a GOOD usa a copia UNICA (amb-devolucoes/lib-AMB/magalu-AMB.js, a fabrica da AMB/Girassol),
// que ganhou no #460 o que so a GOOD tinha (mensagens do ticket, remessa mais recente, codigo so-digitos). PREFIXO ''
// = as MESMAS variaveis da GOOD (MAGALU_ACCESS_TOKEN...), gravadas pelo mesmo lib/render-tokens; CHAVE_REGISTRO 'good'
// (senao o registro de tokens marcaria 'ambtotal'). A copia antiga (lib/magalu.js) foi apagada no b570.
const magalu = require('./amb-devolucoes/lib-AMB/magalu-AMB').criar({ PREFIXO_ENV: '', CHAVE_REGISTRO: 'good' });

// v3.65 - CORREIOS REVERSO: devolucoes ML "por agencia" chegam com etiqueta
// dos Correios (AD/AP...BR). O indice claims->returns mapeia esse rastreio
// de volta pra venda. ~95% das devolucoes Correios do GOOD sao ML.
/* b510 - UNIFICACAO MULTIEMPRESA, passo 1 (pedido do dono, 02/10: "pra uma 4a empresa ja ser tudo melhor
   separado"). A espreita do ML tinha DUAS copias: lib/ml-returns.js (GOOD, 443 linhas) e a fabrica da
   AMB/Girassol (lib-AMB/ml-returns-AMB.js, 735 linhas — superconjunto: tudo da GOOD + enriquecimento do
   pedido, data de entrega real, diagnostico do tracking). A GOOD passa a usar a MESMA fabrica, com o cliente
   do ML dela (o da fabrica fala em caminho relativo; o da GOOD, em URL inteira). Um conserto na espreita
   agora vale pras tres empresas e pras proximas. b511 (passo 2): a copia antiga foi APAGADA. */
const mlReturns = require('./amb-devolucoes/lib-AMB/ml-returns-AMB').criar({
  PREFIXO_ENV: 'GOOD_',
  ml: { janelaDias: 120 },
  // 15/10: a fabrica pergunta QUEM e o vendedor pra listar as devolucoes — sem userId o indice do ML da GOOD nao
  // montava desde 04/10 ('ml.userId is not a function'). A GOOD ja tem o numero dela em ML_USER_ID; sem ele, a
  // fabrica pergunta ao ML (/users/me) pelo token da GOOD.
  clienteMl: {
    chamarML: (p) => chamarML(/^https?:\/\//i.test(String(p)) ? String(p) : 'https://api.mercadolibre.com' + String(p)),
    userId: () => (ML_USER_ID ? String(ML_USER_ID) : null),
  },
});

// v3.71 - busca de NF pelo NOME do remetente (etiquetas Correios da Amazon
// etc). O nome vem COLADO na etiqueta (RENATONEVES) - o indice colapsa os
// nomes do Bling tambem e compara colapsado com colapsado.
// b563 - UNIFICACAO DO INDICE DE NOMES: a GOOD usa a copia UNICA (amb-devolucoes/lib-AMB/nf-nomes-AMB.js, a fabrica da
// AMB/Girassol) — que ganhou, nos PRs #455-#457, as protecoes que so a copia da GOOD tinha (teto de construcao,
// 'montando', vendas antigas, parcial pelo teto), com os testes antigos da GOOD rodando sobre ela. Bling DA GOOD
// (caminho relativo vira endereco inteiro) e o nome minimo de 5 letras. A copia antiga (lib/nf-nomes.js) nao carrega.
const nfNomes = require('./amb-devolucoes/lib-AMB/nf-nomes-AMB').criar({
  PREFIXO_ENV: 'GOOD_',
  bling: { pausaMs: 700 },
  nomeMinimo: 5,
  // b580 - indice salvo no armazem PRIVADO (deploy carrega em vez de remontar pelo Bling)
  armazemNfNomes: require('./lib/armazem-indices').criarArmazem({ obterSupabase: () => supabase, chave: 'good' }),
  semVendas: true,   // b564: a GOOD nao usa os mapas de venda — pula o passe de /pedidos/vendas
  clienteBling: { chamarBling: (u, ...resto) => chamarBling(/^https?:/i.test(String(u)) ? u : 'https://api.bling.com.br/Api/v3' + u, ...resto) },
});
const ritmoBling = require('./lib/ritmo-bling');
// b244 - FASE 1 (fim): a GOOD tambem le os campos FISCAIS do registro.
// Sao os mesmos 4 valores que ja estavam la com padrao IDENTICO
// (docs/PLUGAR-EMPRESA-NOVA.md, Fase 1). Com isto o `process.env.GOOD_*`
// e o `AMB_*` somem do codigo: empresa nova = entrada no registro.
const { obterEmpresa } = require('./lib/empresas');
// b262 - ⚠️ DRENAGEM: o processo que vai morrer para de trabalhar.
//
// Num deploy o Render sobe o novo e o VELHO fica vivo por segundos ate
// minutos — os dois com 8 rotinas de fundo, os dois podendo renovar token.
// E o refresh do ML e de USO UNICO: um consome o do outro. E a corrida que
// estamos matando entre servicos, acontecendo dentro do mesmo servico.
const drenagem = require('./lib/drenagem');
drenagem.ligar();
// b659 - FREIO DA HOSPEDEIRA. A GOOD e a empresa que hospeda as outras (ela nao
// passa por montarEmpresas), entao DEVOLUCOES_DESATIVAR_GOOD=1 nao valia pra ela:
// as rotinas dela subiam e a raiz servia a tela dela mesmo encerrada. Agora o
// mesmo freio das outras vale aqui — nenhuma rotina dela e agendada (ver
// `agendaGood`, mais abaixo), e o espaco dela na raiz responde 503 (ver o
// bloco de montagem). Uma empresa que fecha some trocando UMA env, sem deploy.
const { freada: _freadaEmpresa } = require('./lib/montagem-empresas');
const GOOD_DESLIGADA = _freadaEmpresa('good');
if (GOOD_DESLIGADA) console.warn('[devolucoes] good DESATIVADA por DEVOLUCOES_DESATIVAR_GOOD — nenhuma rotina dela sobe; a raiz responde 503');

const FICHA_GOOD = obterEmpresa('good');
// 29/10 (nivela a GOOD pelo #505) — NF de devolucao feita A MAO no Bling reconhecida pela NF de venda que ela
// referencia no XML. A MESMA peca da fabrica (nf-entrada-AMB), com o Bling e a ficha fiscal da GOOD.
const nfEntradaGood = require('./amb-devolucoes/lib-AMB/nf-entrada-AMB').criar({
  PREFIXO_ENV: 'GOOD_',
  fiscal: FICHA_GOOD.fiscal,
  clienteBling: { chamarBling: (u, ...resto) => chamarBling(/^https?:/i.test(String(u)) ? u : 'https://api.bling.com.br/Api/v3' + u, ...resto) },
});
const { marcarNfDevolucaoXml } = require('./lib/espreita-nf-dev-xml');

// v3.76 - devolucoes ESPERADAS do portal Magalu Entregas (indice 'a espreita')
const espreita = require('./lib/magalu-espreita')({ chamarMagalu: magalu.chamarMagalu });
const devCapturadas = require('./lib/devolucoes-capturadas');   // v4.63
const tiktokPonte = require('./lib/tiktok-ponte');              // v4.66
const tiktokDev = require('./lib/tiktok-devolucoes');           // v4.66
const erroCodigo = require('./lib/erro-de-codigo');   // b205 - bug meu nao e falha do marketplace
const confrontar = require('./lib/confrontar-nf');   // b208 - escada de desempate da NF
const { criarResolvedorNFdaVenda, repararVinculoNF } = require('./lib/nf-venda-vinculo');   // A300 - a nota de venda do card, pela chave
const resolverNFdaVenda = criarResolvedorNFdaVenda({ buscarNFPelaChave, buscarNFnoBlingPorNumero });
const vinculoCache = require('./lib/vinculo-nf-cache');   // b204 - vinculo NF ja achado
const sessaoMeiaNoite = require('./lib/sessao-meia-noite');   // 31/10 - o login acaba na meia-noite (SP)
const sessoesRevogadasGOOD = require('./lib/sessoes-revogadas').criar();   // b734 (P2-09) - o logout revoga o token assinado
const marcadores = require('./lib/marcadores-estornada');   // b200 - peca unica dos marcadores
// b201 - `magaluCancelados` NUNCA foi importado nesta empresa.
//
// A rota chamava a variavel desde o #123, e o try/catch em volta
// transformava o ReferenceError em `magalu_erro` — que a tela mostrava
// como "falha do Magalu". Ou seja: o Magalu nunca apareceu no card da GOOD,
// e o erro parecia da ponte deles.
//
// O dono viu porque a mensagem finalmente chegou na tela:
//   "magalu_erro": "magaluCancelados is not defined"
//
// PIOR: o mesmo catch derrubava a busca da NF logo abaixo, entao o botao
// "Gerar NF de devolucao" sumia junto — foi o sintoma que ele relatou.
const magaluCancelados = require('./lib/magalu-cancelados');
const devParcial = require('./lib/devolucao-parcial');          // v4.67
const tiktokRevelia = require('./lib/tiktok-revelia');          // v4.68

// ── Chave p/ rotas de diagnóstico/admin/setup (acessadas com ?k=CHAVE na URL) ──
// Sem a env ADMIN_KEY configurada no Render, essas rotas ficam DESLIGADAS (404).
const ADMIN_KEY = process.env.ADMIN_KEY || '';
// b256 (P0 nº3 da auditoria de 26/08, e o parecer de 09/09 pos em 1º) -
// A CHAVE PASSA A ACEITAR HEADER.
//
// ⚠️ Credencial em querystring fica em: log de acesso do Render, log do
// proxy, histórico do navegador, e em toda URL que ele copia pra mim ou
// manda pro galpão. O Mover-Pedidos baniu isso na rota de token deles, e
// tem razão.
//
// ⚠️ MAS NÃO POSSO SIMPLESMENTE BANIR AQUI. Ele opera por links salvos e
// URLs que eu mesmo mandei ao longo de meses — cortar a querystring hoje
// quebraria o acesso dele às rotinas, sem aviso.
//
// Então: o header passa a valer, a querystring CONTINUA valendo, e cada
// uso dela é CONTADO. Quando o contador zerar por um período, a
// querystria sai — e aí a chave é rotacionada, porque a antiga vazou nos
// logs de meses.
let usosPorQuerystring = 0;
let ultimoUsoQuerystring = null;

// b763 (V-03, 2a metade): A QUERYSTRING NAO VALE MAIS. O uso humano migrou pra sessao de admin (adminOk/requerAdmin
// na GOOD; admin() na fabrica desde o b756) e o unico servico que chamava com `?k=` (Mover-Pedidos, cruzar-cancelados)
// passou a mandar o header (b43 de la, #945). Um `?k=` ainda e CONTADO — mas como tentativa rejeitada, pra aparecer no
// /health quem ficou com link velho. A ADMIN_KEY foi rotacionada pelo dono em 20/11 (a antiga passou meses em URL).
function chaveDaRequisicao(req) {
  const doHeader = req.get('x-admin-key');
  if (doHeader) return { valor: doHeader, via: 'header' };
  if (req.query.k) {
    usosPorQuerystring++;
    ultimoUsoQuerystring = new Date().toISOString();
  }
  return { valor: null, via: 'nenhuma' };
}

// b325 - ⚠️ P2 DA AUDITORIA: A SESSAO DE ADMIN VALE TANTO QUANTO A CHAVE.
//
// O `adminOk` so aceitava a ADMIN_KEY — e como nao da pra mandar header
// pelo navegador, a unica forma humana de abrir uma rota admin era pôr a
// chave na URL (`?k=...`). Ela vaza em log, historico, referer e link
// compartilhado; o proprio /health avisa isso ha meses.
//
// ⚠️ MAS BANIR A QUERYSTRING AGORA QUEBRARIA O USO REAL: e assim que o dono
// abre essas rotas. Entao primeiro dou a ALTERNATIVA — quem ja esta logado
// como admin no painel nao precisa de chave nenhuma.
//
// 📌 O `requerAdmin` (26 rotas) ja funcionava assim. Estas ~20 tinham ficado
// pra tras, so com a chave.
function adminOk(req) {
  // sessao de admin ja autenticada: o caminho preferido
  try {
    if (req.cookies && req.cookies.sessao && validarSessao(req.cookies.sessao, 'admin')) {
      return true;
    }
  } catch (e) { /* sem cookie-parser ou sessao invalida: cai na chave */ }

  const { valor } = chaveDaRequisicao(req);
  return !!ADMIN_KEY && valor === ADMIN_KEY;
}

/** Pro /health: quanto a querystring ainda é usada (sem expor a chave). */
function diagnosticoAdminKey() {
  return {
    aceita_header: 'x-admin-key',
    querystring_ainda_aceita: false,
    usos_por_querystring: usosPorQuerystring,
    ultimo_uso_querystring: ultimoUsoQuerystring,
    _nota: 'b763: a querystring NAO vale mais; `usos_por_querystring` conta tentativas REJEITADAS '
      + '(quem ainda usa link velho). ADMIN_KEY rotacionada pelo dono em 20/11 (b783: V-03 fechado)',
  };
}

if (!GOOD_DESLIGADA) shopee.iniciarPreAquecimento();   // b659: Shopee da GOOD (SHOPEE_PROXY_* sem prefixo) so com ela ligada

const EMAIL_HOST = process.env.EMAIL_HOST;
const EMAIL_PORT = parseInt(process.env.EMAIL_PORT || '465', 10);
const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;
const EMAIL_TO = process.env.EMAIL_TO;
const mailer = (EMAIL_HOST && EMAIL_USER && EMAIL_PASS) ? nodemailer.createTransport({
  host: EMAIL_HOST,
  port: EMAIL_PORT,
  secure: EMAIL_PORT === 465,
  auth: { user: EMAIL_USER, pass: EMAIL_PASS },
}) : null;

// USERS=Diego:senha,Lucas:senha,Ygor:senha,Adriano:senha
function parseUsers(envStr) {
  if (!envStr) return {};
  const out = {};
  envStr.split(',').forEach(p => {
    const [u, s] = p.split(':');
    if (u && s) out[u.trim()] = s.trim();
  });
  return out;
}
const USERS = parseUsers(envGood('USERS') || '');
const ADMIN_USER = envGood('ADMIN_USER') || null; // nome do usuario admin (deve estar no USERS tb)

// Sessoes em memoria (token -> {usuario, criado, tipo})
const sessoes = new Map();
function novaSessao(usuario, tipo = 'estoquista') {
  // v4.50 - token ASSINADO: nao depende da memoria, entao o deploy nao
  // desloga mais ninguem. O Map segue alimentado como ponte pros antigos.
  const token = novaSessaoAssinada(usuario, tipo, 12 * 60 * 60 * 1000);
  sessoes.set(token, { usuario, tipo, criado: Date.now() });
  return token;
}
function validarSessao(token, tipoEsperado = null) {
  if (!token) return null;
  // 1) token assinado - vale mesmo depois do restart
  const assinada = validarSessaoAssinada(token);
  if (assinada) {
    if (tipoEsperado && assinada.tipo !== tipoEsperado) return null;
    return assinada;
  }
  // 2) token antigo, ainda na memoria deste processo
  const s = sessoes.get(token);
  if (!s) return null;
  // Sessao expira em 12h — ou na meia-noite (SP), o que vier primeiro (31/10)
  if (sessaoMeiaNoite.venceu(s.criado, 12 * 60 * 60 * 1000)) {
    sessoes.delete(token);
    return null;
  }
  if (tipoEsperado && s.tipo !== tipoEsperado) return null;
  return s;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// v3.43 - modulo nf-pessoa (deps ja existem acima)
const nfp = require('./lib/nf-pessoa')({ chamarBling, sleep });
const {
  mapItensNF,
  resolverIdNFPorChave,
  buscarNFsPorNumero,
  formatarCpfCnpj,
  detectarTipoPessoa,
  buscarIdMunicipioIBGE,
  buscarIdMunicipioPorCep,
} = nfp;

// Multer pra receber uploads de fotos (em memoria). b711 (P1-10, auditoria do Codex): a configuracao, o limite, o tratador
// de erro e a conferencia do conteudo vivem em lib/upload-foto.js — a mesma peca da fabrica (era 6 MB aqui e 12 MB la).
const uploadFoto = require('./lib/upload-foto');
const upload = uploadFoto.criarUploadDeFoto(multer);

app.use(require('./lib/corpo-limitado').criar(express));   // 26/12/2026: era express.json de 12 MB, lido antes do login
// b708 (V-05, auditoria do Codex) - cabecalhos de seguranca pras 3 empresas (o servico e um so): o que nao quebra
// nada ja em vigor; a CSP completa em MODO RELATO, medida em /health → `csp`, antes de apertar. Ver a peca.
const seguranca = require('./lib/cabecalhos-seguranca').criar();
app.use(seguranca.middleware);
app.post(seguranca.ROTA_RELATO, express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '20kb' }), seguranca.rotaRelato);
// ⚠️ b358 - MONTA PELA FABRICA, e por EMPRESA ATIVA do registro.
//
// Era `app.use('/amb', require(...))` — um router pronto, cravado em /amb.
//
// 📌 Agora percorre as empresas que o registro diz ATIVAS neste servico.
// Hoje so a AMB esta ativa, entao monta exatamente `/amb` como antes. Quando
// a Girassol for ativada, ela entra SEM ninguem editar codigo.
//
// ⚠️ NAO ATIVO A GIRASSOL AQUI: ativar e decisao do dono, e o app-AMB ainda
// tem literais 'amb' em consulta ao banco (o 3o achado do Codex). Este PR
// entrega o MECANISMO; a ativacao vem depois, com esses literais tratados.
{
  const criarAppAMB = require('./amb-devolucoes/app-AMB').criar;
  const { empresasAtivasNoDevolucoes } = require('./lib/empresas');
  const { montarEmpresas } = require('./lib/montagem-empresas');

  const ativas = (typeof empresasAtivasNoDevolucoes === 'function')
    ? empresasAtivasNoDevolucoes()
    : [{ chave: 'ambtotal', rota: '/amb' }];
  // ⚠️ b379 - O FREIO SAI. Desta vez com as 4 formas VARRIDAS antes.
  //
  // Eu tirei 3 vezes cedo demais hoje, e cada uma me ensinou uma forma de
  // vazamento que eu nao estava procurando:
  //
  //   1a  conferi so os arquivos que EU tinha mexido
  //   2a  varri o repo procurando `/amb/` em STRING — e o que faltava eram
  //       ENVS, que nao tem essa forma
  //   3a  varri env e tabela, mas a `defeito_pedidos_amb` morava no
  //       `supabase-AMB` (eu olhava so o modulo de defeitos), e havia uma
  //       4a forma: a INSTANCIA PADRAO do modulo
  //       (`require('./bling-AMB')` sem `.criar()`), que nao aparece em
  //       busca nenhuma das anteriores
  //
  // 📌 AS 4 FORMAS, todas fechadas e conferidas por varredura independente
  // do teste, no backend, nos 13 modulos e no front:
  //   env `AMB_*`            -> vem do prefixo da ficha
  //   tabela `*_amb`         -> sufixo da ficha
  //   `config-AMB` fixo      -> removido (era codigo morto no fim)
  //   instancia padrao       -> so a fabrica; sem cliente, DERRUBA
  //
  // ⚠️ E OS FALLBACKS SAIRAM JUNTO (5 deles). Cair no valor da AMB quando a
  // empresa nova nao declara nao e compatibilidade — e vazamento com cara de
  // seguranca, e foi o erro que mais repeti hoje.
  //
  // 📌 O QUE PROTEGE AGORA e `test/duas-empresas-juntas.test.js`: monta 2
  // empresas DIFERENTES e prova que sessao, cache, tabela e fila nao se
  // cruzam. Ele tambem LISTA o que falta nas 4 formas — se alguem reintroduzir
  // qualquer uma, ele acusa e nomeia.
  //
  // ⚠️ A GIRASSOL CONTINUA INATIVA NO CONTRATO. Ativar e decisao do dono, e
  // ainda falta: a ficha executavel dela (comentada em lib/empresas.js), as
  // credenciais `GIRASSOL_*`, as 7 tabelas no Supabase e o manifest proprio
  // da PWA.

  // ⚠️ b421 - UMA EMPRESA QUE FALHA NAO DERRUBA AS OUTRAS.
  //
  // Antes, `criarAppAMB` lancando derrubava o BOOT INTEIRO: a GOOD e a AMB —
  // que estao no ar e atendendo — ficavam fora por causa de uma env faltando
  // na empresa NOVA. Ja aconteceu em 18/09 (3 deploys falhados, 7 versoes
  // atrasado sem ninguem notar).
  //
  // 📌 A logica vive em `lib/montagem-empresas.js`, que junta as 2 versoes
  // desta peca: a estrutura do Codex (modulo, freio por env, /health) e os 2
  // cuidados que ela perdia (503 que EXPLICA, e derrubar quando NENHUMA sobe).
  montarEmpresas({ app, empresas: ativas, criarApp: criarAppAMB });

  // b659 - a hospedeira (GOOD) entra no mesmo diagnostico do /health, e com o
  // freio ligado o espaco dela na raiz fecha ANTES do cookieParser/static/rotas
  // dela — so passam as empresas montadas e os caminhos do SERVICO (que nao
  // sao de empresa nenhuma: /health, a ponte do checkout, a sonda, as paginas
  // publicas que os apps dos marketplaces apontam). DEVOLUCOES_RAIZ (opcional,
  // ex. /girassol) diz pra onde a raiz redireciona quando a GOOD esta fora.
  const { registrarHospedeira, freioDaHospedeira } = require('./lib/montagem-empresas');
  registrarHospedeira({ chave: 'good', rota: '/', estado: GOOD_DESLIGADA ? 'desativada_por_env' : 'montada' });
  if (GOOD_DESLIGADA) {
    app.use(freioDaHospedeira({
      chave: 'good',
      rotasAtivas: ativas.map((e) => e.rota),
      caminhosDoServico: ['/health', '/api/keepalive', '/api/interno', '/api/admin/eventos-checkout',
        '/api/admin/sonda-empresa', '/api/admin/backup', '/api/backup-alerta', '/politica-de-privacidade', '/termos-de-uso'],
      raiz: String(process.env.DEVOLUCOES_RAIZ || '').trim(),
    }));
  }
}
app.use(cookieParser());
// ── seg2 - O HTML DO PAINEL PRECISA PASSAR PELO LOGIN ────────────────
// Achado da auditoria de 26/08, conferido no codigo: as rotas protegidas
// existem (app.get('/painel-devolucoes.html', requerAdmin, ...) e
// app.get('/admin/relatorios.html', requerAdmin, ...)), mas o
// express.static abaixo vem MUITO antes delas e entrega o arquivo direto
// de public/, encerrando a requisicao. Ou seja: as rotas com requerAdmin
// nunca eram alcancadas para o HTML.
//
// As APIs seguiam fechadas, entao nao havia dado de cliente exposto — o
// que vazava era a tela: nomes de campos, endpoints chamados e a logica
// do painel, que e mapa pronto pra quem quiser tentar o resto.
//
// Este freio vem ANTES do static de proposito. Nao cobre /admin.html
// (que e so um redirect de compatibilidade) nem /defeitos.html, publico
// por decisao da v3.91 — quem protege ali e a API.
// seg2.1 (apontamento do Codex no PR #85): comparar req.path CRU deixava
// passar /%70ainel-devolucoes.html — o static decodifica, o req.path nao.
// A comparacao agora decodifica antes, na lib compartilhada com a AMB.
const { ehCaminhoProtegido } = require('./lib/caminho-pedido');
function exigirAdminNoHtmlAdministrativo(req, res, next) {
  const ehPaginaAdmin = ehCaminhoProtegido(req.path, {
    exatos: ['/painel-devolucoes.html'],
    prefixos: ['/admin/'],
  });
  if (ehPaginaAdmin) return requerAdmin(req, res, next);
  return next();
}
app.use(exigirAdminNoHtmlAdministrativo);

// 11/12 - VERSAO AUTOMATICA DO FRONT (lib/versao-html): o HTML do repositorio leva `?v=auto` e cada <script>/<link> sai
// com a MARCA do proprio arquivo — muda quando aquele arquivo muda, e so ele (ninguem sobe numero em PR). As paginas com
// ?v= saem por estas rotas, ANTES do static (que as entregaria cruas), com o mesmo no-cache do HTML; o freio de admin
// acima continua valendo pra /admin/. Arquivo que a pagina pede e nao existe: o boot cai (melhor que ?v= de nada).
// `arquivoDaUrlGood`: o arquivo que a GOOD entrega em cada endereco — a mesma ordem das rotas: primeiro o static de
// public/, depois as rotas que servem da pasta da fabrica (/js/defeitos-ficha.js, /js-AMB/base-amb.js e
// /js-AMB/painel-*.js, mais abaixo). O teste versao-automatica-servida confere, pagina por pagina, que o ?v= e a marca
// do arquivo que o endereco realmente entrega.
const VERSAO_HTML = require('./lib/versao-html');
function arquivoDaUrlGood(u) {
  if (require('fs').existsSync(path.join(__dirname, 'public', u))) return 'public' + u;
  if (u === '/js/defeitos-ficha.js' || u === '/js-AMB/base-amb.js' || /^\/js-AMB\/painel-[a-z0-9-]+\.js$/.test(u)) {
    return 'amb-devolucoes/public-AMB/js-AMB/' + path.basename(u);
  }
  return null;
}
function carimbarPaginaGood(html, pagina, url) {
  return VERSAO_HTML.carimbar(html, { raiz: __dirname, pagina, arquivoDe: (ref) => arquivoDaUrlGood(VERSAO_HTML.caminhoNaUrl(ref, url)) });
}
const INDEX_GOOD_HTML = carimbarPaginaGood(require('fs').readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8'), 'public/index.html', '/');
const RELATORIOS_GOOD_HTML = carimbarPaginaGood(require('fs').readFileSync(path.join(__dirname, 'public', 'admin', 'relatorios.html'), 'utf8'), 'public/admin/relatorios.html', '/admin/relatorios.html');
app.get(['/', '/index.html'], (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_GOOD_HTML);
});
app.get('/admin/relatorios.html', (req, res) => {   // o freio de admin (exigirAdminNoHtmlAdministrativo) ja passou
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(RELATORIOS_GOOD_HTML);
});

app.use(express.static(path.join(__dirname, 'public'), {
  // v3.64 - HTML sempre revalida (celular segurava js velho em cache; agora
  // o HTML fresco traz os ?v= novos e os scripts recarregam sozinhos).
  setHeaders: (res, caminho) => {
    if (caminho.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// Middleware de log basico
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/admin')) {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  }
  next();
});

// ============================================================
// HELPERS ML claims/orders
// ============================================================
// v3.42 - helpers de busca ML extraidos para lib/ml-buscas.js
const mlBuscas = require('./lib/ml-buscas')(chamarML);
const {
  extrairClaimsDaResposta,
  buscarClaimsPorShipment,
  buscarOrderViaShipmentReturn,
  buscarClaimDetalhada,
  buscarReturnPorClaim,
  buscarOrdersPorComprador,
} = mlBuscas;
const { classificarMotivoDevolucao } = require('./lib/motivo-devolucao');   // Codex A350: uma so pras tres empresas

// ============================================================
// ROTAS
// ============================================================
// b231 - O /health PROVA qual codigo esta rodando. A `version` e so uma
// string: em 04/09 ela dizia 6.3.6 e a rota se comportava como codigo
// antigo (sem `_detalhe`, que 6.3.6 tem). Localmente o mesmo codigo
// funcionava. Agora vai o hash do proprio server.js e o instante do boot —
// se o hash nao bater com o da main, o deploy nao pegou.
const BOOT_EM = new Date().toISOString();
const HASH_SERVER = (() => {
  // b231.1 (Codex): `fs` nao estava importado — o catch engolia o
  // ReferenceError e o hash saia 'n/d' sempre. O grep de `fs` tinha vindo
  // vazio e eu segui. Quinta funcao fantasma do repo, e o proprio /health.
  try { return crypto.createHash('sha1').update(require('fs').readFileSync(__filename)).digest('hex').slice(0, 12); }
  catch (e) { return 'n/d'; }
})();
// 11/12 - VERSAO AUTOMATICA (lib/versao-automatica, o padrao do Mover-Pedidos): nenhum PR sobe numero. A `version` do
// /health e a hora do arquivo mais novo do servidor (server.js + lib/*.js) em Brasilia — no Render, a do deploy.
// Calculada uma vez, no boot.
const VERSAO_GOOD = require('./lib/versao-automatica').criar({ raiz: __dirname, pastas: [['lib', /\.js$/]], arquivos: ['server.js'] });
// b254 - diagnostico das pecas de coordenacao, sem quebrar o /health se
// um modulo faltar (o health tem que responder mesmo com peca fora).
function tokenLeitorDiag() {
  try { return require('./lib/token-leitor').diagnostico(); }
  catch (e) { return { erro: e.message }; }
}
function ritmoPorteiroDiag() {
  try { return require('./lib/ritmo-porteiro').diagnostico(); }
  catch (e) { return { erro: e.message }; }
}

// b278.2 (Codex) - fonte UNICA do cruzamento da espreita (o /health, a rota casa-nf e a busca por nome). Mora no lib/
// desde o Codex A349 (24/12): o teste roda a MESMA funcao que o servidor usa, nao uma copia dela.
const { montarCruzamentoEspreita } = require('./lib/espreita-cruzamento');

// 09/10 (dono: 'descobre' quem consome a cota) - o estado do PORTEIRO central na conta da GOOD: quem pediu vez hoje (por
// servico), 429 com o porteiro folgado (consumo FORA dele) e os ultimos 429. So leitura; requerAdmin e declarado mais
// abaixo (function, sobe pro topo).
app.get('/api/debug/porteiro', (req, res, next) => requerAdmin(req, res, next), async (req, res) => {
  try { res.json({ ok: true, empresa: 'good', porteiro: await require('./lib/ritmo-porteiro').estadoDaConta() }); }
  catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'good-devolucoes-marketplaces-nfsbling',
      // ⚠️ a resolucao do conflito JUNTA as duas mudancas, nao escolhe uma:
      // a 7.2.1 (403 do #208) ja esta na main, e esta branch acrescenta a
      // busca por nome. Escolher um lado apagaria a descricao do outro.
      // ⚠️ a resolucao JUNTA as duas: a 7.5.0 (passe curto + tetos) ja esta
      // na main, e este PR acrescenta o build frio que falha vazio.
      // ⚠️ a resolucao JUNTA as duas de novo: o provisionamento passa a
      // CONFERIR as tabelas em vez de confiar no silencio da RPC, e o
      // auth-AMB tira o fallback pro ADMIN_KEY -- consertos independentes,
      // do mesmo PR #323.
      // b378 (Codex, PR #323, 3a rodada) - Render conta como producao pro
      // segredo de sessao, a instancia PADRAO do auth-AMB deixa de validar
      // AMB_SESSION_SECRET so por ser `require`ida, e a sonda pos-RPC do
      // provisionamento derruba a chamada em erro que nao seja "tabela
      // ausente" (antes passava batido).
      // b428 (Codex, PR #367, 2a rodada) - a correcao do b427 ainda tinha 3
      // furos: o sufixo das 7 tabelas vinha de `chaveDados` (confunde com o
      // valor da coluna `empresa`; a GOOD tem `chaveDados` mas tabela SEM
      // sufixo, entao sondaria `devolucoes_good` a toa), so 404/400 contava
      // como "tabela ausente" (um 400 de request malformada nao prova
      // ausencia), e uma chave Supabase `anon` passava no `limit=0` mesmo
      // sem poder ler/gravar de verdade (RLS ligado sem policy responde 200
      // vazio pra qualquer chave). Cada sonda de tabela tambem ganhou timeout.
      // b429 (Codex, PR #367, 3a rodada) - a checagem "o dono entrega o
      // token" so olhava se `d.access` era uma string nao vazia: um token
      // revogado/expirado passava calado, e o eixo `local` nem entrava na
      // checagem (so `remoto`/`sombra` eram varridos, mas em producao
      // `local` TAMBEM faz chamada). Agora todo eixo NAO bloqueado leva uma
      // chamada real de leitura (Bling `/situacoes`, ML `/users/me`) com o
      // MESMO token que a producao usaria — 401/403 reprova de verdade.
      // b431 (Codex, PR #372) - a rota `/api/ids-fiscais-auto` (so na AMB)
      // tinha 5 apontamentos: o `require` do helper saia do repo
      // (`../../lib` em vez de `../lib`, MODULE_NOT_FOUND em toda chamada),
      // a natureza aceitava um registro de SAIDA so por citar "mercadoria"
      // (emitiria com a natureza errada), depositos/naturezas so liam a 1a
      // pagina de 100, uma leitura que falhasse (401/429/rede) virava cache
      // de "nao existe" por 30 min, e a natureza descoberta rotulava a env
      // de BUSCAR em vez da de EMITIR. So o lado AMB muda de comportamento
      // (lib/ids-fiscais-auto.js e amb-devolucoes/app-AMB.js) — este arquivo
      // so acompanha o numero do build.
      // b441 (Codex, PR #377) - o aviso "cheira a escopo faltando" nascia so
      // de `naturezas === 0`, sem checar se a leitura tinha REALMENTE
      // falhado: uma empresa nova sem nenhuma natureza cadastrada tambem le
      // 0, sem erro nenhum, e caia no mesmo aviso — mandando mexer num
      // escopo que ja estava certo. Agora `erros` vem ROTULADO por lista
      // (`{ lista: 'naturezas', erro }`) e o aviso so dispara quando ha um
      // erro de verdade rotulado pra naturezas.
      // b444 - o b443 consertou 2 das 3 chamadas do laco de indice de nomes
      // que deveriam passar `fundo` (as duas de `/nfe`); a de
      // `/pedidos/vendas`, que o apontamento original tambem citava, ficou
      // de fora. Mesmo arquivo, mesma causa — so faltou a 3a chamada.
      // b445 (Codex, revisao do #379) - so na AMB/Girassol (bling-AMB.js,
      // nf-nomes-AMB.js, identificar-AMB.js): um 429 sem `semRetentativa`
      // avisava o ritmo 2x (o mesmo erro dobrava o backoff de 1s pra 2s); o
      // pre-aquecimento do boot nao se declarava `fundo` (competia com o
      // estoquista, e ignorava `IDX.viroufundo` depois que uma busca fria
      // virava fundo); e o cancelamento por timeout (5s) no identificar so
      // era checado ANTES de entrar na fila da empresa, nao antes de sair —
      // um candidato "desistido" ainda batia no Bling depois de esperar
      // numa pausa de 429. Este arquivo so acompanha o numero do build.
      version: 'versão ' + VERSAO_GOOD.texto,   // 11/12: automatica (VERSAO_GOOD, acima) — a historia e do git, nao desta linha
    server_js_sha1: HASH_SERVER,
    boot_em: BOOT_EM,
    uptime_min: Math.round(process.uptime() / 60),
    // b303 - ⚠️ O ESTADO DO INDICE DE PRODUTOS.
    //
    // [stated 11/09] "Buscando no Bling... demorando mto" — mesmo depois
    // de a busca passar a consultar o indice local primeiro.
    //
    // Se o indice nao montou, TUDO cai no Bling e a lentidao volta
    // inteira. Eu nao tinha como saber qual dos dois era, entao supunha —
    // e supor foi o que me custou rodadas hoje.
    //
    // ⚠️ So contagens e estados: o /health e publico, nada de SKU ou nome.
    // b317 - ⚠️ QUANTAS FOTOS O INDICE JA TEM.
    //
    // [stated 13/09] "as imagens defeitos agora, sumiram (...) estamos o
    // dia inteiro nisso e não sai do lugar"
    //
    // Li o fluxo inteiro antes de mexer: front → rota → indice → Bling. O
    // CODIGO esta certo em todos os pontos — a rota so cacheia quando ha
    // foto, o front so troca quando vem imagem.
    //
    // ⚠️ O PROBLEMA E DADO, NAO CODIGO: a listagem do Bling nao traz
    // imagem, e o passo que busca o detalhe leva ~6 min pros 1091
    // produtos. Se o Render reinicia antes, o indice fica com produtos mas
    // SEM fotos — e a rota cai no Bling, que esta em pausa.
    //
    // Sem este numero eu nao distingo "o passo nao rodou" de "rodou e nao
    // achou". E foi supondo isso que eu queimei o dia dele.
    fotos_do_indice: {
      com_foto: (typeof IDX_PROD !== 'undefined' && Array.isArray(IDX_PROD.itens))
        ? IDX_PROD.itens.filter((x) => x && x.imagem).length : 0,
      detalhes_feitos: (typeof EAN_PROGRESSO !== 'undefined') ? EAN_PROGRESSO.feitos : 0,
      detalhes_total: (typeof EAN_PROGRESSO !== 'undefined') ? EAN_PROGRESSO.total : 0,
      passo_concluido: (typeof EAN_PROGRESSO !== 'undefined') ? !!EAN_PROGRESSO.concluido : false,
      fila_prioritaria: (typeof FOTOS_PEDIDAS !== 'undefined') ? FOTOS_PEDIDAS.length : 0,
    },
    indice_produtos: {
      // revisao Codex #265 (P1, mesmo criterio da busca): `ts` fica
      // preenchido MESMO quando a construcao falha. "montado" so pode ser
      // true sem erro — senao o /health mente exatamente no campo que
      // existe pra nao deixar a gente supondo (b303).
      montado: !!(typeof IDX_PROD !== "undefined" && IDX_PROD.ts && !IDX_PROD.erro),
      construindo: !!(typeof IDX_PROD !== "undefined" && IDX_PROD.construindo),
      qtd: (typeof IDX_PROD !== "undefined" && Array.isArray(IDX_PROD.itens))
        ? IDX_PROD.itens.length : 0,
      idade_min: (typeof IDX_PROD !== "undefined" && IDX_PROD.ts)
        ? Math.round((Date.now() - IDX_PROD.ts) / 60000) : null,
      erro: (typeof IDX_PROD !== "undefined" && IDX_PROD.erro)
        ? String(IDX_PROD.erro).slice(0, 120) : null,
    },
    node: process.version,

    // b254 - ⚠️ EU CONSTRUI AS DUAS PECAS E NAO DEI COMO CONFERIR.
    //
    // O combinado com o Mover-Pedidos e "ligar e confirmar um periodo de
    // operacao normal" antes do corte. Sem visibilidade, confirmar vira
    // torcer — e as duas pecas falham em SILENCIO por desenho (caem no
    // caminho local, que e o certo, mas nao avisa ninguem).
    //
    // Aqui da pra ver de fora, sem expor token nem chave.
    coordenacao: {
      // b421: qual empresa montou, qual falhou e qual foi desativada por env.
      // ⚠️ sem valor de credencial nenhum — so o estado.
      montagem_empresas: require('./lib/montagem-empresas').diagnostico(),
      leitura_de_token: tokenLeitorDiag(),
      ritmo_compartilhado: ritmoPorteiroDiag(),
      backup: backupRotina.diagnostico(),
      admin_key: diagnosticoAdminKey(),
      // b268 - ⚠️ O ESTADO DO INDICE DE NOMES nao estava exposto em lugar
      // nenhum, e e ele que decide se a busca do estoquista responde na
      // hora ou leva minutos. Sem isto, "a busca esta lenta" nao tinha como
      // ser diagnosticado sem ler codigo.
      // b270 - ⚠️ O CACHE DA ESPREITA decide se a ESTRELA aparece na busca
      // por nome. Sem ele preenchido, o cruzamento nao acha nada e os cards
      // saem sem a marca — que foi o que o dono viu ("cade a estrela?").
      //
      // Nao estava exposto em lugar nenhum: pra saber se o cruzamento tinha
      // materia-prima, so lendo codigo.
      espreita: (() => {
        try {
          const c = ESP_CACHE || {};
          const cont = (k) => (Array.isArray(c[k]) ? c[k].length : 0);
          const qtdUnica = montarCruzamentoEspreita(c).porNF.size;
          return {
            tem_cache: !!ESP_CACHE,
            idade_min: ESP_CACHE_TS ? Math.round((Date.now() - ESP_CACHE_TS) / 60000) : null,
            em_transito: cont('em_transito'),
            nunca_bipadas: cont('nunca_bipadas'),
            // ⚠️ b274: entregues ha MENOS de 5 dias. Nao sao alerta, mas sao
            // a caixa que esta chegando agora — e e por elas que a busca por
            // nome casa a ESTRELA.
            entregues_recentes: cont('entregues_recentes'),
            // b278.1 (Codex, P1) - ⚠️ NUMERO DE NF NAO VAI PRO /health.
            //
            // Minha 1a versao listava ate 60 pares numero/serie aqui. Eu
            // julguei inofensivo — "numero de NF sozinho nao identifica
            // ninguem" — e ESTAVA ERRADO: o /health e publico de proposito,
            // e numero+serie de NF viva permite consultar a nota em outros
            // lugares. Nao e dado meu pra publicar.
            //
            // 📌 O QUE EU PRECISAVA ERA RESPONDER UMA PERGUNTA, nao ver a
            // lista: "a NF do card esta no cruzamento?". Entao a resposta
            // vai por rota AUTENTICADA (`/api/espreita/casa-nf/:nf`), e
            // aqui fica so a contagem — que ja diz se ha materia-prima.
            //
            // b278.2 (Codex, P2): a mesma NF pode aparecer em mais de uma
            // lista (ex: `nunca_bipadas` e `em_transito`) — contar cada
            // ocorrencia inflava o numero acima do que o cruzamento real
            // (que deduplica por `porNF`) de fato usa. Uso o mesmo Map
            // de `montarCruzamentoEspreita` pra contar NF UNICA, e os dois
            // nomes (o novo e o `com_nf` que ja existia antes do P1) saem
            // iguais de proposito: sao a mesma pergunta.
            nfs_no_cruzamento_qtd: qtdUnica,
            // ⚠️ o cruzamento so casa quem tem NF: devolucao sem NF no
            // cache nunca ganha estrela, por mais que esteja a caminho
            com_nf: qtdUnica,
          };
        } catch (e) { return { erro: e.message }; }
      })(),
      indice_nomes: (() => {
        // 26/12/2026: sem a amostra (id da venda + numero da NF) — o /health e publico (a regra do b278.1, logo acima)
        try { const st = Object.assign({}, nfNomes.statusIndice()); delete st.nf_por_venda_amostra; return st; }
        catch (e) { return { erro: e.message }; }
      })(),
      // b262 - a drenagem: se `drenando` for true, este processo esta
      // saindo e ja parou as rotinas de fundo. Num deploy, ver isto no
      // velho enquanto o novo sobe e o comportamento CERTO.
      drenagem: drenagem.diagnostico(),
      // b260 - ⚠️ SO CONTAGEM. O /health e publico, e os caminhos do ML
      // carregam id de pedido, envio e reclamacao — expor a lista seria
      // vazar dado de cliente pra quem alcancar o servico.
      csp: seguranca.diagnostico(),   // b708 (V-05): o que a CSP em modo relato BLOQUEARIA, por diretiva e host
      ml_403: (() => {
        try { return require('./lib/ml').diagnostico403(); }
        catch (e) { return { erro: e.message }; }
      })(),
    },
    integrations: {
      ml: mlClient.hasToken(),
      bling: blingClient.hasToken(),
      render_persist: !!((process.env.RENDER_API_KEY || process.env.RENDER_API_KEY_v2) && (process.env.RENDER_SERVICE_ID || process.env.RENDER_SERVICE_ID_v2)),
      supabase: !!supabase,
      email: !!mailer,
      auth: Object.keys(USERS).length > 0,
      admin: !!(ADMIN_USER && USERS[ADMIN_USER]),
    },
    // seg1.2 - o /health e PUBLICO e devolvia a lista de logins, que e
    // meio caminho andado pra um ataque de senha. Agora so a contagem.
    usuarios_cadastrados: Object.keys(USERS).length,
    timestamp: new Date().toISOString(),
  });
});

// ============================================================
// v3.18.1 - KEEPALIVE: rota publica que toca no Supabase
// Pra evitar que o projeto free-tier pause apos 7 dias de inatividade.
// Configurar cron-job.org pra bater nessa URL a cada 3-5 dias.
// Faz um SELECT minimo (count) na tabela devolucoes - rapido e barato.
// ============================================================
// 26/12/2026: a rota e publica e cada chamada contava a tabela no banco — em rajada, quem sofre e o banco das tres. Uma ida por minuto basta
// pro banco nao dormir: no intervalo vale a resposta guardada (so a boa), e quem chega com uma ida em curso ESPERA A MESMA (Codex #739).
let KEEPALIVE_GUARDADO = null, KEEPALIVE_EM_CURSO = null;
async function contarPraNaoDormir() {
  const inicio = Date.now();
  try {
    // Query minima que toca no banco (count nao baixa dados, so contagem)
    const { count, error } = await supabase
      .from('devolucoes')
      .select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    const tempoMs = Date.now() - inicio;
    console.log(`[KEEPALIVE] OK - ${count} devolucoes no banco - ${tempoMs}ms`);
    const corpo = { ok: true, total_devolucoes: count, tempo_ms: tempoMs, timestamp: new Date().toISOString() };
    KEEPALIVE_GUARDADO = { em: Date.now(), corpo };
    return { status: 200, corpo };
  } catch (err) {
    console.error('[KEEPALIVE] erro:', err.message);
    return { status: 500, corpo: { ok: false, erro: err.message } };
  }
}
app.get('/api/keepalive', async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  if (KEEPALIVE_GUARDADO && Date.now() - KEEPALIVE_GUARDADO.em < 60 * 1000) return res.json(KEEPALIVE_GUARDADO.corpo);
  if (!KEEPALIVE_EM_CURSO) KEEPALIVE_EM_CURSO = contarPraNaoDormir().finally(() => { KEEPALIVE_EM_CURSO = null; });
  const r = await KEEPALIVE_EM_CURSO;
  return res.status(r.status).json(r.corpo);
});

// ============================================================
// ROTA PRINCIPAL - SO ML (rapido!)
// ============================================================
// v3.83 - RECADOS DO DIEGO PRO ESTOQUISTA: aviso preso a uma venda/NF que
// aparece no momento do bipe (ex: "cliente disse que veio com vidro trincado
// - NAO reenviar"). Este middleware intercepta a resposta da identificacao e
// anexa os recados que casem com QUALQUER identificador do resultado - assim
// funciona em todos os caminhos (ML, Shopee, Magalu, Correios, NF, nome).
// v3.84 - TRAVA NO SERVIDOR: nao aceita triagem enquanto houver recado sem
// ciencia (o front ja bloqueia, mas celular com cache antigo burlaria).
// v4.45 - o recado deve SUMIR da triagem quando a devolucao ja foi resolvida
// (triada com status concluido, ou NF emitida). Mas continua no banco pro
// historico - agarrado ao pedido, pra consulta futura. Cruza os ids do recado
// com a tabela devolucoes.
async function devolucaoJaResolvida(ids) {
  try {
    if (!ids || !ids.length) return false;
    const ors = [];
    for (const idv of ids) {
      const seguro = String(idv).replace(/[",()]/g, '');
      if (!seguro) continue;
      ors.push(`shipment_id.eq.${seguro}`);
      ors.push(`order_id.eq.${seguro}`);
      if (/^\d{44}$/.test(seguro)) ors.push(`nf_chave.eq.${seguro}`);
    }
    if (!ors.length) return false;
    const { data } = await supabase
      .from('devolucoes')
      .select('status, nf_numero')
      .or(ors.join(','))
      .limit(20);
    if (!data || !data.length) return false;
    // resolvida = alguma triagem concluida OU com NF emitida
    return data.some(d => d.status === 'concluido' || (d.nf_numero != null && String(d.nf_numero).trim() !== ''));
  } catch (e) { return false; }
}

/** 26/12/2026: quais recados ja cumpriram o papel, em 3 idas ao banco pra lista INTEIRA — era uma por recado, a cada abertura do painel (e
 *  o painel pede a lista mais de uma vez). O criterio e o do devolucaoJaResolvida. Banco recusou = nenhum "resolvido" (o recado segue). */
async function chavesDeDevolucaoResolvida(chaves) {
  const ids = [...new Set((chaves || []).flatMap((c) => variantesId(c)))], achadas = new Set();
  if (!supabase || !ids.length) return achadas;
  const lotes = []; for (let i = 0; i < ids.length; i += 150) lotes.push(ids.slice(i, i + 150));
  await Promise.all(['shipment_id', 'order_id', 'nf_chave'].flatMap((coluna) => lotes.map(async (lote) => {
    const procurar = coluna === 'nf_chave' ? lote.filter((x) => /^\d{44}$/.test(x)) : lote;
    if (!procurar.length) return;
    try {
      const { data, error } = await supabase.from('devolucoes').select(coluna + ', status, nf_numero').in(coluna, procurar);
      if (error) throw new Error(error.message);
      for (const d of (data || [])) if (d.status === 'concluido' || (d.nf_numero != null && String(d.nf_numero).trim() !== '')) achadas.add(String(d[coluna]));
    } catch (e) { console.warn('[RECADOS] nao conferi as devolucoes por ' + coluna + ':', e.message); }
  })));
  return achadas;
}

async function recadoPendente(dados) {
  try {
    const ids = new Set();
    for (const v of [dados?.shipment_id, dados?.order_id, dados?.pack_id, dados?.nf_chave, dados?.nf_numero, dados?.magalu_protocolo]) {
      for (const x of variantesId(v)) ids.add(x);
    }
    if (ids.size === 0) return null;
    // b224: TODOS os recados do pedido, nao so um. [stated] "eu Diego fiz um.
    // A Angelica fez outro." — com `limit(1)` o estoquista via o primeiro,
    // dava ciente, e o segundo ficava pendente sem ele saber. Agora vem a
    // lista, e o texto na tela junta os dois com autor e hora.
    const { data } = await supabase.from('recados')
      .select('id, texto, criado_por, criado_em')
      .eq('ativo', true).is('ciente_em', null).in('chave', [...ids])
      .order('criado_em', { ascending: true }).limit(10);
    if (!data || !data[0]) return null;
    // v4.45 - se a devolucao ja foi triada/tem NF, o recado ja cumpriu o papel
    if (await devolucaoJaResolvida([...ids])) return null;
    if (data.length === 1) return Object.assign({ lista: data }, data[0]);   // 26/12: a tela mostra o cartao de cada um (busca.js, recadoNaRecusa)
    // varios: a TRAVA mostra os textos juntos, com autor. A tela do bipe
    // renderiza cada um separado (ja traz todos por outra rota), entao aqui
    // so o que a mensagem de bloqueio precisa.
    return {
      id: data[0].id,
      ids: data.map((rc) => rc.id),
      texto: data.map((rc) => rc.texto + (rc.criado_por ? ' (' + rc.criado_por + ')' : '')).join(' | '),
      varios: data.length, lista: data,
    };
  } catch (e) { return null; }
}
// 26/12/2026: a regra mora no lib/ (a fabrica usa a mesma). `function` (e nao const) pra valer tambem nas rotas de cima
function normId(v) { return require('./lib/identificador-recado').normId(v); }
function variantesId(v) { return require('./lib/identificador-recado').variantesId(v); }
function idsDoResultado(b) {
  const brutos = [
    b.order?.id, b.order_id, b.pack?.id, b.pack_id,
    b.shipment?.id, b.shipment_id,
    b.nf?.numero, b.nf?.chaveAcesso, b.nf?.chave,
    b.magalu?.protocolo, b.magalu?.pedido, b.magalu?.reverse_code,
    b.shopee?.order_sn, b.shopee?.tracking_number,
    b.ml_return?.tracking, b.codigo, b.codigo_original,
  ];
  const set = new Set();
  for (const x of brutos) for (const v of variantesId(x)) set.add(v);
  return [...set];
}
async function buscarRecados(body) {
  const ids = idsDoResultado(body);
  if (ids.length === 0) return [];
  const { data } = await supabase
    .from('recados')
    .select('id, chave, texto, criado_por, criado_em, ciente_por, ciente_em')
    .eq('ativo', true)
    .in('chave', ids)
    .order('criado_em', { ascending: false });
  return data || [];
}
// ev2 - o bipe consulta o registro do CHECKOUT OFFLINE (eventos_checkout):
// se o codigo bipado casar com um pedido/NF que passou pelo checkout, o
// card mostra — inclusive (e principalmente) quando NADA mais achou.
async function buscarEventosCheckout(empresa, codigo) {
  try {
    if (!supabase) return [];
    let q = String(codigo || '').trim();
    // v5.3 (Codex): o QR da Magalu chega como JSON — o proprio bipe pela
    // camera ja fazia isso. Com pontuacao e mais de 60 caracteres ele nao
    // passava no formato aceito abaixo, e o card nunca recebia os eventos do
    // checkout, mesmo havendo um gravado sob aquele pedido. Aqui a gente tira
    // o pedido de dentro, do mesmo jeito que a busca principal faz (~424).
    if (q.charAt(0) === '{' && /external_grouper_code/i.test(q)) {
      try {
        const j = JSON.parse(q);
        q = String(j.external_grouper_code || '').trim();
      } catch (e) { /* JSON quebrado: cai no teste abaixo e sai */ }
    }
    if (!/^[A-Za-z0-9_-]{5,60}$/.test(q)) return [];
    const { data } = await supabase.from('eventos_checkout')
      .select('tipo, codigo, quem, criado_em, extra')
      .eq('empresa', empresa)
      .or('codigo.eq.' + q + ',codigo.ilike.%' + q + '%')
      .order('criado_em', { ascending: false })
      .limit(3);
    return data || [];
  } catch (e) { return []; }
}

app.use('/api/devolucao/identificar', (req, res, next) => {
  // b232 - NUNCA CACHEAR ESTA ROTA. O dono viu a mesma URL devolver
  // resposta VELHA (sem os itens) e, com `?x=1`, a resposta nova completa.
  // Era cache intermediario. Numa rota de bipe isso e grave: o estoquista
  // ve o resultado de OUTRO pacote, ou de antes da triagem.
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  const enviar = res.json.bind(res);
  const codigoBipado = decodeURIComponent(String(req.path.split('/').pop() || '')).trim();
  res.json = (body) => {
    if (!body) return enviar(body);
    const tarefas = [];
    if (body.encontrado) {
      tarefas.push(buscarRecados(body).then(recados => { if (recados.length) body.recados = recados; }).catch(() => {}));
    }
    // ev2 - eventos do checkout entram SEMPRE (achado ou nao)
    tarefas.push(buscarEventosCheckout('good', codigoBipado).then(evs => { if (evs.length) body.eventos_checkout = evs; }).catch(() => {}));
    Promise.all(tarefas).then(() => enviar(body)).catch(() => enviar(body));
    return res;
  };
  next();
});

// b523 - AUDITORIA (Codex, 04/10): antes de QUALQUER "nao encontrado" o bipe consulta a CAPTURA PERSISTENTE (o que
// a espreita guardou) so DESTA empresa, ate 3 s. Reembolso puro do TikTok fica de fora (ver a lib).
async function anexarCapturadas(resultado, ids) {
  const lista = await devCapturadas.sugestoesParaBipe(supabase, 'good', ids, 3000);
  if (lista.length) resultado.capturadas = lista;
  return resultado;
}
app.get('/api/devolucao/identificar/:codigo', requerLogin, async (req, res) => {
  const codigoOriginal = String(req.params.codigo || '').trim();
  // b669 - O CANAL DO PEDIDO VAI NA RESPOSTA, pelo detector da casa. A tela
  // rotulava "Order ID (ML)" em pedido Amazon (702-2868620-1873028, NF 080932,
  // 07/11): o front nao tem o detector, e a resposta nao dizia o canal. Toda
  // saida desta rota passa por `enviar`, que anexa `canal_pedido` a partir do
  // numero do pedido (ml/amazon/shopee/magalu/tiktok, so com confianca alta ou
  // media; senao null). E so rotulo — a triagem continua gravando o canal pela
  // regra dela (ultimaBusca.marketplace / metodo).
  const enviar = (r) => res.json(require('./lib/marketplace-exibido').anexarCanalPedido(r));   // r2 (Codex #539): helper unico, a fabrica usa o mesmo
  // ⚠️ b475 - NOME PURO NAO E RASTREIO. Um texto SEM NENHUM DIGITO nunca e
  // etiqueta de ML, Correios (AD/AP...BR), Shopee (BR...Z), Magalu, TikTok
  // (18 digitos) nem chave/numero de NF. Mas o bipe por nome passava por
  // TODAS essas etapas antes do indice de nomes — e a Shopee, quando nao
  // acha, consulta DE NOVO forcando a API (?refresh=1, sem timeout); depois a
  // ponte do TikTok no Mover-Pedidos. Medido pelo dono (01/10, Girassol): mais
  // de 1 minuto pra achar pelo nome, com o indice quente. Nome puro vai direto
  // ao indice. Nome com digito ("Jose 2") segue o caminho antigo.
  const ehNomePuro = !/\d/.test(codigoOriginal) && codigoOriginal.replace(/[^A-Za-z\u00C0-\u017F]/g, '').length >= 5;

  if (!codigoOriginal) {
    return res.status(400).json({ ok: false, erro: 'Codigo nao informado' });
  }

  console.log(`\n========== NOVA BUSCA: ${codigoOriginal} ==========`);

  // v3.62 - QR da etiqueta MAGALU: um JSON com external_grouper_code (= o
  // PROTOCOLO do ticket, que o indice Magalu ja resolve na hora), alem de
  // external_code e tag_code (o codigo de barras 196634440-01). Formato
  // decodificado de etiqueta real. Detecta e extrai o protocolo ANTES de
  // qualquer outra coisa - o bipe do QR vira busca instantanea.
  let origemQrMagalu = false;
  let codigoLimpo = codigoOriginal.replace(/[^0-9]/g, '');
  if (/external_grouper_code|tag_code|logistical_flow/i.test(codigoOriginal)) {
    let proto = null;
    try {
      const j = JSON.parse(codigoOriginal);
      proto = String(j.external_grouper_code || '').replace(/\D/g, '');
    } catch (e) {
      // leitor USB pode mutilar o JSON (layout de teclado): o protocolo e o
      // unico numerao de 16 digitos comecando com o ano (20...)
      const m = codigoOriginal.match(/20\d{14}/);
      if (m) proto = m[0];
    }
    if (proto) {
      codigoLimpo = proto;
      origemQrMagalu = true;
      console.log(`[BUSCA] QR MAGALU detectado → protocolo ${proto}`);
    }
  }

  // v3.39 - QR das etiquetas ML vem como {"id":"47416667668","t":"lm"}
  // (leitor USB cospe o JSON cru no campo). Extrai o id e ja sabemos
  // que e ML - se o shipment nao existir, falha RAPIDO com orientacao
  // (padrao de devolucao FULL) em vez de vagar pela cascata.
  let origemQrML = false;
  let mQrML = origemQrMagalu ? null : codigoOriginal.match(/["']?[ïi]d["']?\s*[:=]\s*["']?(\d{8,20})/i);
  if (!origemQrMagalu && !mQrML && /^\{|"?t"?\s*[:=]\s*"?lm/i.test(codigoOriginal)) {
    // leitor mutilou o "id" (layout de teclado): pesca o unico numerao
    const runs = codigoOriginal.match(/\d{8,20}/g) || [];
    if (runs.length === 1) mQrML = [null, runs[0]];
  }
  if (mQrML) {
    codigoLimpo = mQrML[1];
    origemQrML = true;
    console.log(`[BUSCA] QR do ML detectado → shipment ${codigoLimpo}`);
  }

  const resultado = {
    codigo_buscado: codigoOriginal,
    codigo_limpo: codigoLimpo,
    tentativas: [],
    encontrado: false,
    avisos: [],
  };
  // b475 - registra o atalho do nome puro (auditavel nas tentativas); AQUI, depois de `resultado` existir (TDZ)
  if (ehNomePuro) resultado.tentativas.push({ tipo: 'nome_puro', codigo: codigoOriginal, ok: true, status: 200, obs: 'sem digito: pulei Magalu, Shopee e TikTok (nao e rastreio) e fui direto ao indice de nomes' });

  let shipment = null;
  let order = null;
  let pack = null;
  let claim = null;
  let returnData = null;
  let metodoUsado = null;

  // v3.47.2 - PISTA SPX (nao atalho destrutivo!): codigo BR + 12+ digitos +
  // 1 letra final e o padrao da etiqueta Shopee SPX. Correios tb comeca com
  // BR mas TERMINA em "BR" (2 letras) - e ML usa Correios. Entao aqui a
  // regra e CONSERVADORA: se parece SPX, a Shopee e tentada PRIMEIRO (mais
  // abaixo). Mas o ML NUNCA e eliminado - se a Shopee nao achar, a cascata
  // ML roda igual. Nenhum caminho e perdido (insucesso ML existe!).
  const pistaSPX = /^BR\d{11,}[A-Z]$/i.test(codigoOriginal.trim());
  // 29/10: PEDIDO DA SHOPEE (AAMMDD + 8 letras/numeros) vai pra Shopee primeiro — a mesma regra da peca da
  // Girassol/AMB (identificar-AMB.js)
  const pistaPedidoShopee = /^\d{6}(?=[A-Z0-9]{8}$)[A-Z0-9]*[A-Z][A-Z0-9]*$/i.test(codigoOriginal.trim());

  // v3.47.2 - Quando o codigo tem PISTA de SPX (BR+12dig+1letra), tenta a
  // Shopee JA AQUI (antes da cascata ML), pra o bipe de insucesso Shopee
  // responder rapido sem os 404 de shipment/pack. MAS se a Shopee nao achar,
  // NAO retorna - deixa a cascata ML rodar normal logo abaixo (insucesso ML
  // usa etiqueta Correios, que tb comeca com BR). Nenhum caminho e perdido.
  if ((pistaSPX || pistaPedidoShopee) && shopee.cfg.ativo) {
    try {
      const infoSPX = await shopee.acharDevolucao(codigoOriginal);
      if (infoSPX && infoSPX.hit) {
        resultado.tentativas.push({ tipo: 'shopee_return', v: 'spx-first', codigo: codigoOriginal, ok: true, status: 200, lista_qtd: infoSPX.qtd });
        const dev = infoSPX.hit;
        // reaproveita o MESMO tratamento shopee da cascata (montagem + NF)
        returnData = dev;
        metodoUsado = 'shopee_return';
        resultado._shopeeDev = dev; // sinaliza pro bloco shopee abaixo pular a re-busca
      } else {
        // b743 (V-07): prazo total estourado = 504 degradado (a cascata segue, mas a tela sabe que a Shopee nao respondeu)
        if (infoSPX && infoSPX.degradado) { resultado.avisos.push({ tipo: 'shopee_degradada', mensagem: require('./lib/shopee-indisponivel').avisoDegradado(infoSPX) }); }
        resultado.tentativas.push({ tipo: 'shopee_return', v: 'spx-first', codigo: codigoOriginal, ok: false, status: (infoSPX && infoSPX.degradado) ? 504 : 404, lista_qtd: infoSPX ? infoSPX.qtd : null, degradado: (infoSPX && infoSPX.degradado) ? true : undefined, indisponivel: (infoSPX && infoSPX.indisponivel) ? true : undefined, erro: (infoSPX && infoSPX.degradado) ? infoSPX.motivo : undefined, nota: 'nao achou na Shopee - seguindo cascata ML (pode ser insucesso ML/Correios)' });
      }
    } catch (e) {
      resultado.tentativas.push({ tipo: 'shopee_return', v: 'spx-first', codigo: codigoOriginal, ok: false, status: 500, erro: e.message || String(e) });
    }
  }

  // MAGALU-FIRST (v3.63): QR da etiqueta ou protocolo digitado (16 digitos
  // comecando com o ano) vao DIRETO pro Magalu - sem gastar tempo na
  // cascata ML (16 digitos caia como "pack ML" e esperava 404s a toa).
  const pistaMagalu = origemQrMagalu || /^20\d{14}$/.test(codigoLimpo);
  if (pistaMagalu) {
    if (!ehNomePuro && await tentarDevolucaoMagalu()) return;   // b475: nome puro pula
  }

  // CORREIOS REVERSO (v3.65): AD/AP...BR = devolucao por agencia. O codigo
  // e o rastreio da VOLTA (nao e shipment ML). O indice claims->returns
  // resolve tracking -> order -> preenche o shipment de IDA e o fluxo ML
  // existente faz o resto (buyer, NF, triagem, duplicata por shipment).
  const mCorreios = String(codigoOriginal || '').toUpperCase().replace(/\s+/g, '').match(/^([A-Z]{2}\d{9}BR)$/);
  if (!shipment && !pack && mCorreios) {
    const trk = mCorreios[1];
    let devML = null;
    try { devML = await mlReturns.acharPorTracking(trk); } catch (e) { devML = null; }
    resultado.tentativas.push({ tipo: 'correios_reverso_ml', codigo: trk, ok: !!(devML && devML.order_id), status: devML ? 200 : 404 });

    if (devML && devML.order_id) {
      console.log(`[BUSCA] CORREIOS ${trk} -> claim ${devML.claim_id} -> order ${devML.order_id}`);
      const rO = await chamarML(`https://api.mercadolibre.com/orders/${devML.order_id}`);
      const shipIdIda = rO.ok ? rO.data?.shipping?.id : null;
      // v3.70 - o order do claim JA veio completo (comprador, itens): entrega
      // ao fluxo em vez de deixar o downstream refazer a busca (e falhar).
      if (rO.ok && rO.data?.id) order = rO.data;
      if (shipIdIda) {
        const rS = await chamarML(`https://api.mercadolibre.com/shipments/${shipIdIda}`, { 'x-format-new': 'true' });
        if (rS.ok && rS.data?.id) { shipment = rS.data; metodoUsado = 'correios_reverso_ml'; }
      }
      resultado.ml_return = {
        tracking: trk, claim_id: devML.claim_id,
        shipment_devolucao: devML.shipment_devolucao, status_devolucao: devML.status_devolucao,
      };
      resultado.eh_devolucao = true;
      resultado.avisos.push({ tipo: 'correios_ml', mensagem: `Devolucao ML via CORREIOS (${trk}) - claim ${devML.claim_id}${devML.status_devolucao ? ' (' + devML.status_devolucao + ')' : ''}` });
      if (!shipment) {
        resultado.erro = `Rastreio ${trk} achou a devolucao ML (claim ${devML.claim_id}, pedido ${devML.order_id}) mas falhou ao carregar o pedido. Tente digitar o pedido, ou identifique pela NF.`;
        return res.status(404).json(resultado);
      }
    } else {
      // Sem match: orientacao clara (nao vaga pela cascata - 9 digitos
      // limpos cairiam na bissecao de NF e perderiam tempo a toa).
      resultado.erro = `Rastreio CORREIOS ${trk} nao encontrado nas devolucoes ML recentes${devML && devML.claim_id ? ` (claim ${devML.claim_id} sem pedido vinculado)` : ''}. Pode ser devolucao de OUTRO marketplace orientada pelos Correios (Shopee, TikTok...) - confira o REMETENTE na etiqueta, ou bipe a chave da DANFE se a nota vier na caixa.`;
      return res.status(404).json(await anexarCapturadas(resultado, [req.params.codigo, trk]));
    }
  }

  // ML T1: shipment_id
  if (!returnData && codigoLimpo.length >= 10 && codigoLimpo.length <= 13) {
    const r = await chamarML(
      `https://api.mercadolibre.com/shipments/${codigoLimpo}`,
      { 'x-format-new': 'true' }
    );
    resultado.tentativas.push({
      tipo: 'shipment_id', codigo: codigoLimpo,
      ok: r.ok, status: r.status, erro: r.ok ? null : r.error,
    });
    if (r.ok && r.data?.id) {
      shipment = r.data;
      metodoUsado = 'shipment_id';
    }
  }

  // ML T2: pack_id
  if (!returnData && !shipment) {
    const possiveis = [];
    if (codigoLimpo.length >= 15) possiveis.push(codigoLimpo);
    if (codigoLimpo.length === 11) possiveis.push('20000' + codigoLimpo);

    for (const packId of possiveis) {
      const r = await chamarML(`https://api.mercadolibre.com/packs/${packId}`);
      resultado.tentativas.push({
        tipo: 'pack_id', codigo: packId,
        ok: r.ok, status: r.status, erro: r.ok ? null : r.error,
      });
      if (r.ok && r.data?.id) {
        pack = r.data;
        metodoUsado = 'pack_id';
        if (pack.shipment?.id) {
          const rShip = await chamarML(
            `https://api.mercadolibre.com/shipments/${pack.shipment.id}`,
            { 'x-format-new': 'true' }
          );
          if (rShip.ok) shipment = rShip.data;
        }
        break;
      }
    }
  }

  // ML T2b (v4.14): ORDER ID. Faltava esta porta - o numero da venda que
  // aparece no painel do ML (2000...) e o que o Diego tem na mao quando
  // esta olhando o pedido. Antes so tentavamos pack_id, que devolve 400
  // porque o formato e parecido mas o recurso e outro.
  if (!returnData && !shipment && !pack && codigoLimpo.length >= 15 && /^\d+$/.test(codigoLimpo)) {
    const rOrd = await chamarML(`https://api.mercadolibre.com/orders/${codigoLimpo}`);
    resultado.tentativas.push({
      tipo: 'order_id', codigo: codigoLimpo,
      ok: rOrd.ok, status: rOrd.status, erro: rOrd.ok ? null : rOrd.error,
    });
    if (rOrd.ok && rOrd.data?.id) {
      order = rOrd.data;
      metodoUsado = 'order_id';
      // do pedido chegamos no envio (e dali segue o fluxo normal)
      const shipDoPedido = rOrd.data.shipping?.id;
      if (shipDoPedido) {
        const rShip = await chamarML(
          `https://api.mercadolibre.com/shipments/${shipDoPedido}`,
          { 'x-format-new': 'true' }
        );
        if (rShip.ok) shipment = rShip.data;
      }
      // e no pack, quando a venda faz parte de um
      if (!pack && rOrd.data.pack_id) {
        const rPk = await chamarML(`https://api.mercadolibre.com/packs/${rOrd.data.pack_id}`);
        if (rPk.ok && rPk.data?.id) pack = rPk.data;
      }
    }
  }

  // ===== QR-ML sem shipment (v3.39): falha RAPIDA com orientacao =====
  // Etiqueta era do ML (QR) mas a API nao achou o envio por esse id.
  // Nao adianta vagar por chave/Shopee: responde em segundos com os
  // caminhos certos (a etiqueta fisica tem barras E Pack ID impressos).
  if (!shipment && !pack && origemQrML) {
    const stShip = (resultado.tentativas.find(t => t.tipo === 'shipment_id') || {}).status;
    if (stShip === 403) {
      resultado.erro = `QR do ML lido (shipment ${codigoLimpo}) mas a API RECUSOU o acesso (403). Duas causas possíveis: token do ML expirado (teste com um shipment antigo — se também der 403, avise o Diego) OU devolução recém-criada que o ML ainda não liberou (tente de novo em algumas horas). Enquanto isso: digite o Pack ID impresso na etiqueta (2000...).`;
    } else {
      // b789: a etiqueta de volta SEM cliente ("pacote MELI", venda nao entregue) cai aqui — e nela o codigo de barras e o MESMO
      // envio do QR (nao acha) e nao ha Pack ID. O que acha e o Ref. ID impresso; a tela oferece o campo dele (busca.js).
      resultado.erro = `QR do ML lido (shipment ${codigoLimpo}) mas a API não achou esse envio. Etiqueta SEM nome de cliente (remetente MELI)? O código de barras dela também não acha: use o Ref. ID impresso no alto da etiqueta. Nas outras, na MESMA etiqueta: (1) bipe o CÓDIGO DE BARRAS grande, ou (2) digite o Pack ID impresso (2000...). Se for devolução FULL (endereçada ao CD do ML), use a chave da DANFE ou ➕ Lançar por NF.`;
    }
    resultado.qr_ml_sem_shipment = true;
    return res.status(404).json(await anexarCapturadas(resultado, [req.params.codigo, codigoLimpo]));
  }

  // ===== CHAVE NF-e (v3.34): bipou a chave de 44 digitos da DANFE =====
  // Cobre devolucao com a embalagem original (qualquer marketplace) e o
  // caso Shopee "recusa/insucesso" que volta com a etiqueta de IDA.
  // v3.50 - NF por CHAVE (44 digitos) OU por NUMERO (4-9 digitos, ex: 75053).
  // O numero da NF cai num vao livre da cascata: ML shipment usa 10-13,
  // pack usa 15+, chave usa 44. Aceita tambem "75053/2" ou "75053-2" pra
  // escolher a serie (default: serie 1, o padrao da casa).
  const ehChaveNFe = codigoLimpo.length === 44;
  const mNumSerie = String(codigoOriginal || '').trim().match(/^(\d{4,9})\s*[\/\-]\s*(\d{1,3})$/);

  // seg5 - O "Pedido" DA ETIQUETA SHOPEE NAO E NUMERO DE NF.
  //
  // `codigoLimpo` nasce de codigoOriginal.replace(/[^0-9]/g,'') la em cima,
  // ou seja, SEM as letras. O order_sn da Shopee tem a forma
  // AAMMDD + alfanumerico (ex: 250807PBTHEWQG, impresso como "Pedido" na
  // etiqueta SPX Devolucao): ele perdia as letras, virava "250807" — seis
  // digitos — e casava com a regra de numero de NF (4-9 digitos).
  //
  // Consequencia medida em 27/08 com etiqueta real: a busca respondia
  // "NF 250807 nao localizada no Bling" e RETORNAVA ali, sem nunca chegar
  // no bloco da Shopee. Pior: e exatamente o codigo que a nossa propria
  // mensagem de erro manda o estoquista digitar quando a etiqueta SPX nao
  // casa pelo rastreio — o caminho de saida estava fechado.
  //
  // Numero de NF nao tem letra. Se o que foi digitado/bipado tem letra, a
  // cascata segue para os marketplaces em vez de morrer aqui.
  // seg5.1 (Codex): "tem letra => nao e NF" era grosseiro demais. Quem
  // digita costuma escrever "NF 75053", "NF: 002605", "NFe 75053" — e a
  // normalizacao antiga reduzia isso aos digitos de proposito. Com a regra
  // crua, esses passariam a vagar pela cascata e voltar "codigo nao
  // encontrado", tornando NF valida impossivel de buscar.
  //
  // Entao: tira um prefixo textual de NF, se houver, e SO depois checa se
  // sobrou letra. "NF 75053" -> "75053" (sem letra) = NF.
  // "250807PBTHEWQG" -> nao tem prefixo, sobra letra = nao e NF.
  // seg5.2 (Codex): so tirar PREFIXO nao bastava. Aparecem tambem
  // "75053 NFe" (rotulo no fim), "N 75053" e "Nota Fiscal n 75053" — o
  // marcador de numero. Todos normalizavam pros digitos antes e
  // funcionavam; com a regra anterior virariam NF impossivel de buscar.
  //
  // Agora os ROTULOS caem em qualquer posicao (com \b, entao "nf" no meio
  // de um codigo tipo 250807PBNFEWQG NAO e tocado) e a checagem de letra e
  // no que sobrou.
  const semRotulosNF = String(codigoOriginal || '').trim()
    .replace(/\b([A-Za-z])\s*\.\s*(?=[A-Za-z]\b)/g, '$1')             // "N.F." -> "NF" (abreviacao pontuada)
    .replace(/[\u00ba\u00b0]/g, ' ')                                   // º e ° viram espaco
    .replace(/\b(?:nf-?e?|nota|fiscal|n[uu\u00fa]mero|num|n)\b/gi, ' ')  // rotulos, em qualquer posicao
    .replace(/[\s:.#\-]+/g, '');                                        // pontuacao de separacao
  const temLetraNoOriginal = /[A-Za-z]/.test(semRotulosNF);
  const ehNumeroNF = !ehChaveNFe && (mNumSerie || (/^\d{4,9}$/.test(codigoLimpo) && !temLetraNoOriginal));

  if (!shipment && !pack && (ehChaveNFe || ehNumeroNF)) {
    let numeroDaChave, serieDaChave, idNF = null, tipoTentativa;
    /* ⚠️ HOTFIX b479 — `blingIndisponivel` era declarada DENTRO do else (caminho do numero) e lida
       DEPOIS dele, no codigo comum aos dois caminhos: ReferenceError em TODA busca por CHAVE da DANFE
       e por NUMERO de NF (inclusive o clique no candidato por nome) desde o b472 (#397, 01/10). A
       rota e async sem captura: o erro virava rejeicao nao tratada, o pedido ficava SEM RESPOSTA ate
       o Render cortar — e a tela mostrava "Unexpected token '<'" (a pagina de erro do Render).
       Achado ao conferir a leitura de DANFE da Girassol a pedido do dono (02/10). */
    let blingIndisponivel = false;   // b472: "nao sei" != "nao existe" — escopo do bloco inteiro

    if (ehChaveNFe) {
      const modelo = codigoLimpo.substr(20, 2);
      if (modelo !== '55') {
        // DACE/DC-e do transporte (modelo 99) e afins: nao e a NF do produto
        resultado.erro = `Isso e uma chave de documento de TRANSPORTE (modelo ${modelo}), nao a NF do produto. Bipe a chave da DANFE do produto ou o codigo de rastreio.`;
        resultado.tentativas.push({ tipo: 'chave_danfe', codigo: codigoLimpo, ok: false, status: 422 });
        return res.status(404).json(resultado);
      }
      numeroDaChave = String(parseInt(codigoLimpo.substr(25, 9), 10));
      serieDaChave = String(parseInt(codigoLimpo.substr(22, 3), 10));
      tipoTentativa = 'chave_danfe';
      console.log(`[BUSCA] CHAVE DANFE: serie=${serieDaChave} numero=${numeroDaChave}`);
      try { idNF = await resolverIdNFPorChave(numeroDaChave, codigoLimpo); } catch (e) { idNF = null; }
    } else {
      // Numero da NF digitado. MULTI-SERIE: a casa emite em varias series
      // (1=normal, 2=ML FULL, outras p/ Magalu/Amazon FULL) e o MESMO numero
      // pode existir em mais de uma. Nunca escolhemos sozinhos: se der
      // ambiguidade, devolvemos as opcoes pro estoquista decidir.
      numeroDaChave = mNumSerie ? mNumSerie[1] : codigoLimpo;
      serieDaChave = mNumSerie ? String(parseInt(mNumSerie[2], 10)) : null;
      tipoTentativa = 'numero_nf';
      console.log(`[BUSCA] NUMERO NF: numero=${numeroDaChave} serie=${serieDaChave || '(todas)'}`);
      let achadas = [];
      // b473 - o indice de nomes ja tem o id dessa nota: UMA chamada em vez da
      // varredura dia a dia (dezenas). So cai na varredura se o indice nao tem
      // (nota antiga) ou ha ambiguidade entre series. Ver a nota na AMB.
      let viaIndice = null;
      try {
        const reg = (typeof nfNomes.acharPorNumero === 'function') ? nfNomes.acharPorNumero(numeroDaChave) : null;
        // ⚠️ b474 (Codex, P1): SEM serie no input, o indice NAO prova que o
        // numero e unico — ele e parcial durante a montagem, cobre 120 dias (a
        // varredura cobre 18 meses) e omite notas cujo nome colapsa em menos de
        // 5 letras. Uma serie 2 fora do indice e eu pegaria a serie 1 achando
        // que era a unica. Entao o atalho EXIGE serie (o clique no candidato
        // manda numero/serie desde o b473); so numero digitado vai pela
        // varredura, que trata a ambiguidade. E a serie do indice tem que bater.
        if (reg && reg.id && !reg._series_colidem
            && serieDaChave && String(reg.serie || '') === String(serieDaChave)) {
          viaIndice = { id: String(reg.id), serie: reg.serie || null, numero: reg.numero || null };
        }
      } catch (e) { viaIndice = null; }
      if (viaIndice) {
        achadas = [viaIndice];
        resultado.avisos.push({ tipo: 'nf_via_indice_numero', mensagem: `NF ${numeroDaChave} achada pelo indice de notas (sem varrer o Bling)` });
        console.log(`[BUSCA] NUMERO NF: ${numeroDaChave} veio do INDICE (id ${viaIndice.id}) — sem varredura`);
      } else {
        try {
          achadas = await buscarNFsPorNumero(numeroDaChave, serieDaChave);
          if (achadas === null) { blingIndisponivel = true; achadas = []; }
        } catch (e) { achadas = []; }
      }

      if (achadas.length > 1) {
        // AMBIGUIDADE: mesma numeracao em series diferentes. Carrega o basico
        // de cada uma (data, valor, produto) pro estoquista bater com a caixa.
        const opcoes = [];
        for (const a of achadas) {
          const rr = await buscarNFePorId(a.id);
          const n = (rr.ok && rr.data?.data) ? rr.data.data : null;
          if (!n) continue;
          const it0 = Array.isArray(n.itens) && n.itens.length ? n.itens[0] : null;
          opcoes.push({
            idBling: String(n.id),
            numero: n.numero,
            serie: n.serie,
            chave: n.chaveAcesso || null,
            dataEmissao: n.dataEmissao,
            valor: n.valorNota,
            cliente: (n.contato && n.contato.nome) ? n.contato.nome : null,
            produto: it0 ? (it0.descricao || null) : null,
            sku: it0 ? (it0.codigo || null) : null,
            numeroPedidoLoja: n.numeroPedidoLoja || null,
          });
        }
        resultado.tentativas.push({ tipo: 'numero_nf', codigo: String(codigoOriginal || '').trim(), ok: false, status: 300, erro: 'ambiguo (varias series)' });
        resultado.ambiguidade_nf = { numero: numeroDaChave, opcoes };
        resultado.erro = `Existem ${opcoes.length} NFs com o numero ${numeroDaChave}, em series diferentes. Escolha a que bate com o pacote (ou bipe a chave da DANFE).`;
        console.log(`[BUSCA] NUMERO NF ${numeroDaChave}: AMBIGUO em ${opcoes.length} series`);
        return res.status(409).json(resultado);
      }
      idNF = achadas.length === 1 ? achadas[0].id : null;
      if (achadas.length === 1) serieDaChave = achadas[0].serie;
    }

    resultado.tentativas.push({
      tipo: tipoTentativa,
      codigo: ehChaveNFe ? codigoLimpo : String(codigoOriginal || '').trim(),
      ok: !!idNF, status: idNF ? 200 : (blingIndisponivel ? 503 : 404),
    });
    // ⚠️ b472 - "NAO SEI" != "NAO EXISTE": se o Bling nao respondeu (429 em
    // cascata), a mensagem certa e "tente de novo", nao "confira o numero" — a
    // nota pode existir (a 126421 existia) e o operador desistia dela.
    if (!idNF && blingIndisponivel) {
      resultado.erro = `⚠️ O Bling NAO RESPONDEU ao procurar a NF ${numeroDaChave} (cota/429). ISSO NAO QUER DIZER QUE A NOTA NAO EXISTE — espere 1 minuto e bipe de novo.`;
      resultado.bling_indisponivel = true;
      return res.status(503).json(resultado);
    }
    if (!idNF) {
      resultado.erro = ehChaveNFe
        ? `Chave lida, mas a NF ${numeroDaChave} (serie ${serieDaChave}) nao foi localizada no Bling.`
        : `NF ${numeroDaChave} nao localizada no Bling (procurei em todas as series, ultimos 18 meses). Confira o numero, ou bipe a chave da DANFE.`;
      return res.status(404).json(await anexarCapturadas(resultado, [req.params.codigo, codigoLimpo, numeroDaChave]));
    }
    const rFullNF = await buscarNFePorId(idNF);
    const nfCh = (rFullNF.ok && rFullNF.data?.data) ? rFullNF.data.data : null;
    if (!nfCh) {
      resultado.erro = `NF ${numeroDaChave} achada (id ${idNF}) mas falhou ao carregar do Bling.`;
      return res.status(404).json(resultado);
    }
    const itensCh = Array.isArray(nfCh.itens) ? nfCh.itens.map(it => ({
      titulo: it.descricao || null,
      sku: it.codigo || null,
      ean: it.gtin || null,
      quantidade: it.quantidade || null,
      valor: it.valor || null,
      unidade: it.unidade || null,
    })) : [];
    resultado.nf = {
      fonte: 'bling',
      numero: nfCh.numero,
      serie: nfCh.serie,
      chaveAcesso: nfCh.chaveAcesso || (ehChaveNFe ? codigoLimpo : null),
      valor: nfCh.valorNota,
      dataEmissao: nfCh.dataEmissao,
      linkDanfe: nfCh.linkDanfe,
      linkPdf: nfCh.linkPDF,
      linkXml: nfCh.xml,
      idBling: nfCh.id,
      numeroPedidoLoja: nfCh.numeroPedidoLoja,
      situacao: nfCh.situacao,
      itens: itensCh,
    };
    const nomeClienteCh = (nfCh.contato && nfCh.contato.nome) ? nfCh.contato.nome : null;
    const primeiroCh = itensCh.length ? itensCh[0] : null;
    resultado.order = {
      id: nfCh.numeroPedidoLoja || null,
      pack_id: null,
      buyer: { id: null, first_name: nomeClienteCh, last_name: '', nickname: null },
      order_items: primeiroCh
        ? [{ unit_price: Number(primeiroCh.valor) || null, quantity: null, item: { id: null, title: null, seller_sku: null } }]
        : [],
    };
    resultado.shipment = { id: null };
    resultado.encontrado = true;
    resultado.metodo = ehChaveNFe ? 'chave_danfe' : 'numero_nf';
    resultado.eh_devolucao = true;
    resultado.avisos.push({
      tipo: ehChaveNFe ? 'nf_via_chave' : 'nf_via_numero',
      mensagem: ehChaveNFe
        ? `NF ${nfCh.numero} localizada pela chave da DANFE (bissecao)`
        : `NF ${nfCh.numero} (serie ${nfCh.serie}) localizada pelo numero digitado`,
    });
    console.log(`[BUSCA] OK (${ehChaveNFe ? 'CHAVE' : 'NUMERO'}) | NF=${nfCh.numero} pedido=${nfCh.numeroPedidoLoja || '-'}`);
    return enviar(resultado);
  }

  // ===== MAGALU: protocolo da etiqueta, reverse_code ou pedido =====
  // A etiqueta Magalu imprime "Protocolo: 2026062600477033" - e ele bate
  // exatamente com o ticket.protocol da API (confirmado com dado real).
  // Do ticket sai o PEDIDO, e do pedido sai a NF no Bling (numeroLoja).
  // v3.63 - extraido em funcao pra rodar em DOIS pontos: magalu-first
  // (antes do ML, quando o codigo tem cara de protocolo/QR Magalu) e
  // fallback tardio (depois do ML, pra reverse_code/pedido).
  async function tentarDevolucaoMagalu() {
    if (!magalu.cfg.ativo || !magalu.cfg.autorizado) return false;
    let devMag = null;
    // Codex #460: o codigo completo (letras+digitos) desempata codigos com os mesmos digitos; se um QR trocou o codigo, vale o do QR
    try { devMag = await magalu.acharDevolucao(codigoOriginal.replace(/[^0-9]/g, '') === codigoLimpo ? codigoOriginal : codigoLimpo); } catch (e) { devMag = null; }
    resultado.tentativas.push({
      tipo: 'magalu_devolucao', codigo: codigoLimpo,
      ok: !!devMag, status: devMag ? 200 : 404,
    });

    if (devMag) {
      console.log(`[BUSCA] MAGALU: protocolo=${devMag.protocolo} pedido=${devMag.pedido} status=${devMag.status}`);
      // v3.63.1 - A NF vinha VAZIA (e o CONFIRMAR barrava sem nf_chave):
      // a janela usava a data do TICKET, que abre semanas DEPOIS da venda -
      // a NF, emitida NA venda, ficava fora da janela (pra tras).
      // Cura definitiva: a propria API Magalu entrega a CHAVE da NF no
      // pedido (invoices[].key - confirmado em JSON real). Pegamos a chave
      // la e resolvemos no Bling pela chave (caminho ja provado). Fallbacks:
      // janela pela data da COMPRA (purchased_at) e, no pior caso, a chave
      // da Magalu sozinha ja destrava a triagem (nf_chave no payload).
      let nfMag = null;
      let chaveMagalu = null;
      let compradoEm = null;
      if (devMag.pedido) {
        try {
          const rPed = await magalu.chamarMagalu(`/seller/v1/orders/${encodeURIComponent(devMag.pedido)}`);
          if (rPed.ok && rPed.data) {
            // v3.64 - CONFIRMADO em JSON real: no /orders/{code} os invoices
            // vem DENTRO de deliveries[] (nao na raiz). Varre raiz + entregas.
            const colecoesInv = [rPed.data.invoices, ...((rPed.data.deliveries || []).map(d => d && d.invoices))];
            for (const arr of colecoesInv) {
              const k = (arr || []).map(i => i && i.key).find(kk => /^\d{44}$/.test(String(kk || '')));
              if (k) { chaveMagalu = String(k); break; }
            }
            compradoEm = rPed.data.purchased_at || null;
          }
        } catch (e) { /* segue pros fallbacks */ }
        if (chaveMagalu) {
          try {
            const numeroDaChaveMag = String(parseInt(chaveMagalu.substr(25, 9), 10));
            const idNFMag = await resolverIdNFPorChave(numeroDaChaveMag, chaveMagalu);
            if (idNFMag) {
              const rFullMag = await buscarNFePorId(idNFMag);
              nfMag = (rFullMag.ok && rFullMag.data?.data) ? rFullMag.data.data : null;
            }
          } catch (e) { nfMag = null; }
        }
        if (!nfMag) {
          try {
            const rB = await buscarNFBlindada({ orderId: devMag.pedido, dataReferencia: compradoEm || null, janelaDias: 45 });
            if (rB.ok && rB.nf) nfMag = rB.nf;
          } catch (e) { /* segue sem NF do Bling */ }
        }
      }

      const itensMag = (devMag.itens || []).map(it => ({
        titulo: it.titulo, sku: it.sku, ean: null,
        quantidade: it.quantidade, valor: null, unidade: null,
      }));

      if (nfMag) {
        resultado.nf = {
          fonte: 'bling',
          numero: nfMag.numero,
          serie: nfMag.serie,
          chaveAcesso: nfMag.chaveAcesso || chaveMagalu || null,
          valor: nfMag.valorNota,
          dataEmissao: nfMag.dataEmissao,
          linkDanfe: nfMag.linkDanfe,
          linkPdf: nfMag.linkPDF,
          linkXml: nfMag.xml,
          idBling: nfMag.id,
          numeroPedidoLoja: nfMag.numeroPedidoLoja,
          situacao: nfMag.situacao,
          itens: mapItensNF(nfMag),
        };
      } else if (chaveMagalu) {
        // Bling nao achou, mas a Magalu deu a chave: NF minima ja permite
        // triar (nf_chave vai no payload) e o card mostra numero/serie.
        resultado.nf = {
          fonte: 'magalu',
          numero: String(parseInt(chaveMagalu.substr(25, 9), 10)),
          serie: String(parseInt(chaveMagalu.substr(22, 3), 10)),
          chaveAcesso: chaveMagalu,
          valor: null, dataEmissao: compradoEm || null,
          linkDanfe: null, linkPdf: null, linkXml: null,
          idBling: null, numeroPedidoLoja: devMag.pedido || null,
          situacao: null, itens: [],
        };
      }

      const prim = itensMag.length ? itensMag[0] : null;
      resultado.order = {
        id: devMag.pedido || null,
        pack_id: null,
        buyer: {
          id: null,
          first_name: (nfMag && nfMag.contato && nfMag.contato.nome) ? nfMag.contato.nome : null,
          last_name: '', nickname: null,
        },
        order_items: prim
          ? [{ unit_price: null, quantity: prim.quantidade, item: { id: null, title: prim.titulo, seller_sku: prim.sku } }]
          : [],
      };
      resultado.shipment = { id: null };
      resultado.itens_devolucao = itensMag;
      resultado.encontrado = true;
      resultado.metodo = 'magalu_devolucao';
      resultado.eh_devolucao = true;
      const esp = espreita.porPedido(devolucao.pedido_id || devolucao.order_id);
      if (esp) {
        resultado.avisos.push({ tipo: 'espreita', mensagem: `📮 Devolucao REGISTRADA no portal Magalu Entregas (${esp.categoria}${esp.status ? ' - ' + esp.status : ''}${esp.entregue_em ? ' - entregue ' + String(esp.entregue_em).slice(0, 10) : ''})` });
      }
      resultado.magalu = {
        protocolo: devMag.protocolo,
        reverse_code: devMag.reverse_code,
        tipo: devMag.tipo,
        motivo: devMag.motivo,
        status: devMag.status,
        fechado: devMag.fechado,
      };
      resultado.avisos.push({
        tipo: 'magalu',
        mensagem: `Devolucao MAGALU - protocolo ${devMag.protocolo}${devMag.status ? ' (' + devMag.status + ')' : ''}${nfMag ? ' - NF ' + nfMag.numero : ' - NF nao localizada no Bling'}`,
      });
      console.log(`[BUSCA] OK (MAGALU) | protocolo=${devMag.protocolo} pedido=${devMag.pedido} NF=${nfMag ? nfMag.numero : '-'}`);
      enviar(resultado);
      return true;
    }
    return false;
  }

  // MAGALU fallback tardio: reverse_code (10 dig) ou pedido (16 dig sem cara
  // de protocolo) - so tenta se nada acima resolveu e nao tentou ainda.
  // 29/10 (dono: o pedido Shopee 2609069UWS4UFX abriu certo, mas a lista de tentativas ainda mostrava
  // 'magalu_devolucao: 26090694 -> 404'): a Shopee ja ACHOU a devolucao (_shopeeDev) — consultar a Magalu com os
  // digitos do codigo era chamada a toa em todo bipe da Shopee. O comentario acima ja dizia 'so se nada resolveu'.
  if (!shipment && !pack && !pistaMagalu && !resultado._shopeeDev) {
    if (!ehNomePuro && await tentarDevolucaoMagalu()) return;   // b475: nome puro pula
  }

  // ===== SHOPEE (v3.33): tenta casar como etiqueta de devolucao Shopee =====
  if (!shipment && !pack) {
    let devShopee = resultado._shopeeDev || null; // v3.47.2: reusa o spx-first
    delete resultado._shopeeDev; // campo interno - nao vaza no JSON
    let infoShopee = null;
    if (!ehNomePuro && !devShopee && shopee.cfg.ativo) {   // b475: nome puro pula
      try {
        infoShopee = await shopee.acharDevolucao(codigoOriginal);
        devShopee = infoShopee.hit;
        resultado.tentativas.push({
          tipo: 'shopee_return', v: '3.34.3', codigo: codigoOriginal,
          // b743 (V-07): prazo total estourado = 504 DEGRADADO, nao 404 "nao e Shopee"
          ok: !!devShopee, status: devShopee ? 200 : (infoShopee.degradado ? 504 : 404),
          lista_qtd: infoShopee.qtd, exemplo_tracking: infoShopee.exemplo,
          erro: infoShopee.degradado ? infoShopee.motivo : undefined, degradado: infoShopee.degradado ? true : undefined, indisponivel: infoShopee.indisponivel ? true : undefined,
        });
        if (infoShopee.degradado) resultado.avisos.push({ tipo: 'shopee_degradada', mensagem: require('./lib/shopee-indisponivel').avisoDegradado(infoShopee) });
      } catch (e) {
        resultado.tentativas.push({ tipo: 'shopee_return', v: '3.34.3', codigo: codigoOriginal, ok: false, status: 500, erro: e.message || String(e) });
        console.error('[BUSCA][shopee] proxy falhou:', e.message || e);
      }
    } else if (!shopee.cfg.ativo) {   // b475 (Codex, P2): so quando DESLIGADA — nome puro com Shopee ativa nao e "desligada"
      // v3.34.3: mesmo desligada, a tentativa aparece e se explica
      resultado.tentativas.push({ tipo: 'shopee_return', v: '3.34.3', codigo: codigoOriginal, ok: false, status: 0, erro: 'SHOPEE_PROXY_URL/SHOPEE_PROXY_KEY ausentes no Render deste servico' });
    }
    // ===== TIKTOK (v4.66): depois da Shopee, antes da busca por nome =====
    //
    // Fica aqui porque o TikTok e o marketplace com MENOS etiquetas
    // bipaveis: das 99 devolucoes da Girassol, so 30 tem rastreio (o resto
    // e reembolso puro, que nunca vira pacote). Tentar antes dos outros
    // gastaria uma chamada de rede na maioria dos bipes pra nada.
    if (!devShopee) {
      if (!ehNomePuro) try {   // b475: nome puro pula SO o TikTok (o bloco segue pra busca por nome)
        const rTk = await tiktokDev.procurar(tiktokPonte, 'good', codigoOriginal, { limite: 200 });
        resultado.tentativas.push({
          tipo: 'tiktok_devolucao', codigo: codigoOriginal,
          ok: !!(rTk && rTk.achado), status: (rTk && rTk.achado) ? 200 : (rTk && rTk.ok ? 404 : 502),
          erro: rTk && rTk.erro ? String(rTk.erro).slice(0, 160) : undefined,
          // se a coleta la esta rodando ou falhou, "nao achei" NAO quer
          // dizer "nao existe" — e o que a ponte aprendeu a distinguir
          coleta_pendente: rTk && rTk.coleta_pendente ? true : undefined,
        });

        if (rTk && rTk.achado) {
          const d = rTk.achado;
          resultado.encontrado = true;
          resultado.metodo = 'tiktok_devolucao';
          resultado.eh_devolucao = true;
          resultado.marketplace = 'tiktok';
          resultado.tiktok = d;
          resultado.order = { id: d.pedido || null };
          resultado.shipment = { id: d.rastreio || null };

          // O AVISO QUE O DONO PEDIU: dizer se o pacote vem ou nao.
          //
          // Metade das "devolucoes" do TikTok e reembolso puro: o cliente
          // reclama, o TikTok aceita e compensa a loja, e nunca existe
          // retorno fisico. Sem este aviso, o estoquista ficaria esperando
          // um pacote que nao vai chegar.
          if (d.vai_chegar === false) {
            resultado.avisos.push({
              tipo: 'tiktok_sem_retorno',
              mensagem: 'TikTok: e REEMBOLSO, sem devolucao fisica ('
                + (d.motivo_texto || d.motivo || 'motivo nao informado')
                + '). Nenhum pacote vai chegar por esta solicitacao.',
            });
          } else if (d.vai_chegar === null) {
            resultado.avisos.push({
              tipo: 'tiktok_indefinido',
              mensagem: 'TikTok: solicitacao ainda EM ABERTO — pode virar devolucao com retorno ou so reembolso.',
            });
          }

          console.log(`[BUSCA] TIKTOK: id=${d.id} pedido=${d.pedido} vai_chegar=${d.vai_chegar}`);
          return enviar(resultado);
        }
      } catch (e) {
        resultado.tentativas.push({ tipo: 'tiktok_devolucao', codigo: codigoOriginal, ok: false, status: 500, erro: String(e.message || e).slice(0, 160) });
      }
    }

    if (!devShopee) {
      // v3.71 - ULTIMO RECURSO: o texto tem cara de NOME? (>=5 letras apos
      // colapsar). Casos: remetente da etiqueta Correios digitado/colado
      // ("RENATONEVES", "Renato Neves"). Devolve CANDIDATOS - o estoquista
      // confere com a caixa e escolhe (nada de casamento automatico).
      const alvoNome = nfNomes.colapsar(codigoOriginal);
      if (alvoNome.length >= 5 && !/^\d+$/.test(String(codigoOriginal).trim())) {
        try {
          const rN = await nfNomes.buscarPorNome(codigoOriginal);
          // b275: guarda se o indice esta VAZIO (nao so parcial) — a
          // mensagem la embaixo usa pra dizer a espera certa
          resultado.indice_nomes_vazio = !!rN.montando && !rN.indiceParcial;
          resultado.tentativas.push({ tipo: 'nf_por_nome', codigo: alvoNome, ok: rN.candidatos.length > 0, status: rN.candidatos.length ? 200 : 404, qtd: rN.candidatos.length, indice_incompleto: !!(rN.montando || rN.indiceParcial) });
          if (rN.candidatos.length > 0) {
            // b226 - AJUDAR O ESTOQUISTA A ESCOLHER. [stated] "quando ele
            // pesquisar assim por nome, e vir mais de 1 resultado, meio q
            // dizer qual está pendente de recebimento? Alguma estrelinha...
            // e mostrar além do nome e nota fiscal, o produto e quantidade"
            //
            // A ESPREITA ja sabe quais devolucoes estao a caminho, com NF,
            // produto e itens. Cruzo os candidatos com ela: quem esta la
            // ganha a estrela e o produto — sem chamada extra ao Bling.
            // Quem nao esta, ganha so o que o indice tem (nome, NF, data).
            // b229 (Codex): LI O PRODUTOR desta vez. `montarEspreita()` devolve
            // `em_transito` e `nunca_bipadas` — nao `itens`. Eu tinha chutado o
            // campo e o cruzamento NUNCA rodava na GOOD; so o teste simulado
            // passava. Regra 4.12, violada no mesmo dia em que a reforcei.
            //
            // E mais tres coisas que o produtor exige:
            //   - `nunca_bipadas` = ENTREGUE sem bipe; `em_transito` = a caminho.
            //     Sao estados diferentes, e o card tem que dizer qual
            //   - `baixado` = alguem ja marcou como processado. Sai.
            //   - a chave e numero+SERIE, porque numero se repete entre series
            //     (a NF 637 de ontem, em duas series)
            // b274 - ⚠️ AS ENTREGUES RECENTES ENTRAM NO CRUZAMENTO.
            //
            // O `nunca_bipadas` ja e a lista de entregues, mas com PISO DE 5
            // DIAS — e o piso existe por bom motivo: recem-entregue pode estar so
            // na fila de recebimento, e alertar seria falso alarme.
            //
            // ⚠️ SO QUE O PISO SERVE AO ALERTA, NAO A BUSCA. A devolucao do
            // Charles Alexandre foi entregue ONTEM: nao e alerta nenhum, mas e
            // EXATAMENTE a caixa que o estoquista tem na mao. Sem esta lista o
            // cruzamento nao acha e o card sai sem estrela.
            //
            // b278.2 - a construcao da lista, a normalizacao de numero+serie
            // e a deduplicacao por NF vivem em `montarCruzamentoEspreita`
            // (compartilhada com `/health` e `/api/espreita/casa-nf/:nf`).
            const { porNF, chaveNF } = montarCruzamentoEspreita(ESP_CACHE);
            // b227 - PRODUTO EM TODOS, nao so nos da espreita. [stated] "não
            // mostra o produto ainda". A listagem do /nfe nao traz itens; so
            // o detalhe. Busco o detalhe de cada candidato — ate 8 chamadas,
            // ~3s, numa acao manual do estoquista. Vale: e o que deixa ele
            // descartar a "bola de basquete" sem abrir nada.
            const detalhes = new Map();
            const diagnosticos = new Map();
            {
              // b232 - EM PARALELO. O `_detalhe` que o dono trouxe mostrou o
              // problema: as chamadas levam 300ms OU 1900ms (alternando), e
              // em serie os 6s acabavam no 5o candidato — 3 voltavam "nao deu
              // tempo". Em paralelo, 8 chamadas custam o tempo da MAIS LENTA.
              //
              // O Bling aguenta: sao 8 GETs de detalhe, uma vez, numa acao
              // manual. E o teto por chamada sobe pra 5s, porque 2,5s cortava
              // as de 1,9s que estavam quase la.
              const INICIO_DET = Date.now();
              // b232.1 (Codex): 3 POR VEZ, nao 8 de uma vez. O Bling limita a
              // ~3 req/s — disparar 8 no mesmo tick leva 429 em todas, e o
              // retry do `chamarBling` as reagenda juntas, repetindo o
              // estouro. Troquei um problema por outro.
              //
              // Com 3 por vez e 8 candidatos: 3 ondas, ~2s cada no pior caso.
              // Ainda muito melhor que a serie (8s) e sem brigar com a cota.
              // b235.1 (Codex): TODOS os candidatos devolvidos, nao os 8
              // primeiros. As "mais antigas" que este PR trouxe vem DEPOIS
              // das 8 recentes — com `slice(0,8)` elas apareciam sem produto,
              // que e exatamente o que o PR veio resolver.
              const fila = rN.candidatos.filter((c) => c.id);
              const SIMULTANEAS = 3;
              const trabalhar = async (c) => {
                const t0 = Date.now();
                try {
                  // b232.3 (Codex): ritmo GLOBAL do processo — a cota e da
                  // CONTA, nao da requisicao. Duas buscas ao mesmo tempo, ou
                  // uma busca junto do indice reconstruindo, estouravam igual.
                  //
                  // E `desistiu` avisa quem ficou pra tras: sem isso, a chamada
                  // seguia ate 30s em segundo plano (timeout do Axios) e ainda
                  // retentava, competindo com as ondas seguintes.
                  // b232.4 (Codex): o ritmo agora e do `chamarBling` (todos
                  // passam). Aqui so a desistencia: se o timeout ganhar, quem
                  // ainda estiver na fila NAO chega a sair — `desistiu` e
                  // checado antes de partir, entao a chamada nem acontece.
                  const desistiu = { agora: false };
                  const det = await Promise.race([
                    (async () => {
                      const fichaVez = await ritmoBling.aguardarVez();
                      if (desistiu.agora) return { _tarde: true };   // nem sai
                      return buscarNFePorId(c.id, { semRitmo: true, ficha: fichaVez });   // 14/10 (Codex): a ficha segue pros avisos
                    })().then((r) => (desistiu.agora ? { _tarde: true } : r)),
                    new Promise((ok) => setTimeout(() => { desistiu.agora = true; ok({ _timeout: true }); }, 5000)),
                  ]);
                  if (det && det._tarde) return;   // ja registrei timeout
                  const ms = Date.now() - t0;
                  if (!det || det._timeout) { diagnosticos.set(String(c.id), { motivo: 'timeout', ms }); return; }
                  if (!det.ok) { diagnosticos.set(String(c.id), { motivo: 'http', status: det.status || null, ms }); return; }
                  const nfd = det.data && typeof det.data.data === 'object' ? det.data.data : null;
                  if (!nfd) { diagnosticos.set(String(c.id), { motivo: 'sem data.data', ms }); return; }
                  if (!Array.isArray(nfd.itens)) {
                    diagnosticos.set(String(c.id), { motivo: 'itens nao e array', ms, tipo: typeof nfd.itens });
                    return;
                  }
                  detalhes.set(String(c.id), nfd.itens.map((it) => ({
                    qtd: Number(it.quantidade) || 1,
                    descricao: it.descricao || '',
                    sku: it.codigo || '',
                  })));
                  diagnosticos.set(String(c.id), { motivo: 'ok', ms, itens: nfd.itens.length });
                } catch (e) {
                  diagnosticos.set(String(c.id), { motivo: 'excecao', erro: String(e.message || e).slice(0, 100), ms: Date.now() - t0 });
                }
              };
              // b232.2 (Codex): a pausa conta da LARGADA da onda, nao do fim.
              //
              // Com 400ms fixos apos ondas rapidas (300ms), a onda seguinte
              // partia ~700ms depois da primeira — 6 chamadas na MESMA janela
              // de 1s. O limite do Bling e por segundo, entao o que importa e
              // o intervalo entre INICIOS: 1s entre largadas garante <=3/s.
              const TETO_GLOBAL = 12000;
              for (let k = 0; k < fila.length; k += SIMULTANEAS) {
                const restante = TETO_GLOBAL - (Date.now() - INICIO_DET);
                if (restante <= 0) {
                  for (const c of fila.slice(k)) {
                    diagnosticos.set(String(c.id), { motivo: 'nao deu tempo', teto_ms: TETO_GLOBAL, decorrido_ms: Date.now() - INICIO_DET });
                  }
                  break;
                }
                const largada = Date.now();
                // o teto vale DURANTE a onda tambem: uma onda travada nao pode
                // levar a rota a 15s so porque a checagem ficou antes dela
                await Promise.race([
                  Promise.all(fila.slice(k, k + SIMULTANEAS).map(trabalhar)),
                  new Promise((ok) => setTimeout(ok, restante)),
                ]);
                if (k + SIMULTANEAS < fila.length) {
                  const jaGastou = Date.now() - largada;
                  if (jaGastou < 1000) await new Promise((ok) => setTimeout(ok, 1000 - jaGastou));
                }
              }
              // quem ficou sem resposta (onda cortada pelo teto) se declara
              for (const c of fila) {
                if (!detalhes.has(String(c.id)) && !diagnosticos.has(String(c.id))) {
                  diagnosticos.set(String(c.id), { motivo: 'nao deu tempo', teto_ms: TETO_GLOBAL, decorrido_ms: Date.now() - INICIO_DET });
                }
              }
            }
            // b282 - ⚠️ MARCA O QUE JA FOI TRIADO.
            //
            // CASO REAL (11/09): o dono buscou "charles", viu a NF 78425 na lista
            // como qualquer outra — e ela JA TINHA SIDO TRIADA pelo Lucas no dia
            // anterior, 16:21. Nada na tela dizia isso.
            //
            // ⚠️ O RISCO E TRIAR DE NOVO: o estoquista escolhe o card, refaz o
            // trabalho, e pode gerar segunda entrada de estoque ou segunda NF de
            // devolucao pro mesmo retorno.
            //
            // E explica a ausencia da ESTRELA sem parecer bug: triada sai da
            // espreita de proposito.
            const jaTriadas = new Map();
            try {
              const nums = rN.candidatos.map((c) => String(c.numero || '')).filter(Boolean);
              if (nums.length) {
                const { data } = await supabase.from('devolucoes')
                  // ⚠️ os campos REAIS da tabela: `created_at` e `funcionario` (li o
      // select da rota de listagem, ~L2808). Eu tinha escrito `triado_em` e
      // `triado_por` de cabeca — Regra 4.12, ler o produtor antes.
      .select('nf_numero, nf_serie, nf_chave, created_at, funcionario, status').in('nf_numero', nums);
                // b516 (paridade com o #425): numero+SERIE — o numero se repete entre series
                // b517: triagem antiga so tem a serie dentro da nf_chave (44 digitos)
                for (const r of (data || [])) jaTriadas.set(chaveNF(r.nf_numero, r.nf_serie || confrontar.serieDaChave(r.nf_chave)), r);
              }
            } catch (e) { /* sem a tabela, a lista sai sem a marca */ }

            resultado.candidatos_nome = rN.candidatos.map((c) => {
              const e = porNF.get(chaveNF(c.numero, c.serie));
              const itensDet = detalhes.get(String(c.id)) || null;
              const diag = diagnosticos.get(String(c.id)) || null;
              // sempre uma COPIA: o `c` e do indice compartilhado
              // b282: a marca de triada vale pro card com ou sem espreita
              const tri = jaTriadas.get(chaveNF(c.numero, c.serie));
              const marcaTriada = tri ? {
                ja_triada: true,
                triada_em: tri.created_at || null,
                triada_por: tri.funcionario || null,
                triada_status: tri.status || null,
              } : {};
              const base = { ...c, ...(itensDet ? { itens: itensDet } : {}), ...(diag ? { _detalhe: diag } : {}) };
              if (!e) return { ...base, ...marcaTriada };
              return {
                ...base,
                ...marcaTriada,
                na_espreita: true,
                espreita_estado: e._estado,
                espreita_dias: e._estado === 'entregue' ? e.dias : e.dias_em_transito,
                tracking: e.tracking || null,
                produto: e.produto || null,
                // os itens do detalhe sao mais completos que os da espreita
                itens: itensDet || (Array.isArray(e.itens) ? e.itens.map((it) => ({
                  qtd: it.qtd || it.quantidade || 1,
                  descricao: it.descricao || it.titulo || it.produto || '',
                  sku: it.sku || it.codigo || '',
                })) : []),
              };
            });
            // a estrelada vem primeiro
            resultado.candidatos_nome.sort((a, b) => (b.na_espreita ? 1 : 0) - (a.na_espreita ? 1 : 0));
            const estrelados = resultado.candidatos_nome.filter((c) => c.na_espreita).length;
            // b233 - [stated] "só tá puxando agosto e setembro. cade os 4
            // meses q ia puxar?" — a resposta agora DIZ a cobertura, pra
            // separar "o indice nao cobre" de "nao ha NF desse nome antes".
            try {
              // b233: e , nao  — conferi o produtor (item 12).
              const est = typeof nfNomes.statusIndice === 'function' ? nfNomes.statusIndice() : null;
              if (est) {
                resultado.indice_nomes = {
                  total_nfs: est.total_nfs,
                  janela_dias: est.janela_dias,
                  nf_mais_antiga: est.nf_mais_antiga || null,
                  erro: est.erro || null,
                  idade_min: est.idade_min,
                  parcial_ate_pagina: est.parcial_ate_pagina || null,
                  completo: est.completo,
                };
              }
            } catch (e) { /* diagnostico nao pode derrubar a busca */ }
            // b235.1 (Codex): NAO afirmar 120 dias quando o indice esta
            // incompleto. Se a construcao parou num 429, ele fica utilizavel
            // mas parcial — dizer "nos ultimos 120 dias" viraria mentira, e
            // o estoquista concluiria que a NF nao existe.
            const idx = resultado.indice_nomes || {};
            const cobertura = idx.erro
              ? `(⚠️ indice INCOMPLETO — parou em: ${idx.erro}. Pode faltar NF antiga)`
              : idx.completo === false
                ? `(⚠️ indice ainda construindo — cobre so as NFs mais recentes por enquanto${idx.parcial_ate_pagina ? `, ate a pagina ${idx.parcial_ate_pagina}` : ``}. Pode faltar NF antiga)`
              : (idx.nf_mais_antiga
                ? `desde ${String(idx.nf_mais_antiga).slice(0, 10).split('-').reverse().join('/')}`
                : 'nos ultimos 120 dias');
            resultado.erro = `Achei ${rN.total_encontrados || rN.candidatos.length} NF(s) com esse nome ${cobertura}`
              + (rN.total_encontrados > rN.candidatos.length ? ` (mostrando ${rN.candidatos.length}, das mais recentes as mais antigas)` : '') + '.'
              + (estrelados ? ` ⭐ ${estrelados} está(ão) na ESPREITA — devolução a caminho.` : '')
              + ' Confere com a CAIXA e escolhe abaixo:'
              // b280 - ⚠️ O AVISO DE INDICE PARCIAL TAMBEM QUANDO ACHA.
              //
              // Ele so existia no caminho de 404. Mas o dono buscou
              // "charles" com o indice a meio caminho, recebeu 2 NFs — e
              // existem 5. Sem aviso, a lista PARECE completa.
              //
              // ⚠️ E ISSO E PIOR QUE O CASO ANTERIOR: "nao achei nada" ao
              // menos faz duvidar; "achei 2" faz o estoquista escolher
              // entre os 2, ou concluir que a devolucao da caixa nao esta
              // no sistema. A resposta parcial se disfarca de completa.
              + ((rN.montando || rN.indiceParcial)
                ? ' ⚠️ O indice ainda esta construindo — pode haver MAIS NFs'
                  + ' com esse nome. Se a da caixa nao esta aqui, tente de'
                  + ' novo em alguns minutos.'
                : '');
            return res.status(300).json(resultado); // 300 Multiple Choices
          }
        } catch (e) { resultado.tentativas.push({ tipo: 'nf_por_nome', codigo: alvoNome, ok: false, status: 500, erro: e.message }); }
      }
      const pareceSPX = /^BR[A-Z0-9]{8,}$/i.test(String(codigoOriginal).trim());
      const houve403 = resultado.tentativas.some(t => t.status === 403);
      const diag = infoShopee
        ? ` [diag: lista com ${infoShopee.qtd} devolucoes; exemplo de tracking: ${infoShopee.exemplo || '-'}]`
        : (shopee.cfg.ativo ? '' : ' [diag: integracao Shopee SEM as variaveis no Render!]');
      const nota403 = houve403 ? ' ⚠️ O ML respondeu 403 (acesso recusado): token expirado ou devolução recém-criada ainda embargada — tente o Pack ID impresso ou aguarde algumas horas.' : '';
      // b301 (auditoria da b268.1, P1) - a 1a versao do Codex #209 deixou
      // o indice parcial visivel so DENTRO do modulo (statusIndice/
      // buscarPorNome); quem de fato consome esta rota nunca lia. Um nome
      // cuja NF esta numa pagina ainda nao lida virava 404 comum, igual a
      // um nome que nao existe — exatamente o que o P1 queria evitar.
      const tentativaNome = resultado.tentativas.find((t) => t.tipo === 'nf_por_nome');
      // b275 - ⚠️ A MENSAGEM DISTINGUE VAZIO DE PARCIAL, porque a espera e
      // diferente: parcial ja acha os nomes recentes (tenta de novo em
      // instantes); VAZIO nao acha NENHUM (a 1a montagem leva minutos apos
      // um deploy).
      //
      // Antes o vazio nao mostrava aviso NENHUM — a tela dizia "Codigo nao
      // encontrado" seco, indistinguivel de "esse nome nao existe". O pior
      // caso recebia menos informacao que o caso ameno.
      const tParcial = tentativaNome && tentativaNome.indice_incompleto;
      const notaIndiceParcial = !tParcial ? '' : (
        resultado.indice_nomes_vazio
          ? ' ⚠️ O indice de busca por nome esta sendo MONTADO agora (o servico'
            + ' subiu ha pouco). Nenhum nome vai aparecer ate terminar —'
            + ' aguarde uns minutos e tente de novo.'
          : ' ⚠️ O indice de busca por nome ainda esta construindo (cobre so as'
            + ' NFs mais recentes por enquanto) -- tente de novo em alguns'
            + ' minutos se o nome nao apareceu.');
      resultado.erro = (pareceSPX
        ? 'Etiqueta Shopee (SPX) nao casou com as devolucoes. Se ela diz "SPX INSUCESSO": o QR/barras so contem o rastreio (a Shopee nao indexa esse codigo) — DIGITE o "Pedido" impresso na etiqueta (ex: 260623TX31XFMT) que o sistema busca o pedido cancelado. Devolucao normal: tente o "Pedido" ou a chave da DANFE.'
        : 'Codigo nao encontrado em shipments/packs do ML nem nas devolucoes Shopee.') + diag + nota403 + notaIndiceParcial;
      return res.status(404).json(await anexarCapturadas(resultado, [req.params.codigo, codigoLimpo]));
    }

    console.log(`[BUSCA] SHOPEE: return_sn=${devShopee.return_sn} order_sn=${devShopee.order_sn} tracking=${devShopee.tracking_number}`);

    // NF pela blindada: order_sn da Shopee = numeroLoja da NF serie 1 (Fase 0 direto)
    let nfData = null;
    let nomeCliente = null;
    const rBlind = await buscarNFBlindada({
      orderIds: [devShopee.order_sn],
      dataReferencia: devShopee.create_time
        ? new Date(devShopee.create_time * 1000).toISOString().slice(0, 10)
        : null,
      janelaDias: 60,
    });
    if (rBlind.ok && rBlind.nf) {
      const nf = rBlind.nf;
      const itensBling = Array.isArray(nf.itens) ? nf.itens.map(it => ({
        titulo: it.descricao || null,
        sku: it.codigo || null,
        ean: it.gtin || null,
        quantidade: it.quantidade || null,
        valor: it.valor || null,
        unidade: it.unidade || null,
      })) : [];
      nfData = {
        fonte: 'bling',
        numero: nf.numero,
        serie: nf.serie,
        chaveAcesso: nf.chaveAcesso,
        valor: nf.valorNota,
        dataEmissao: nf.dataEmissao,
        linkDanfe: nf.linkDanfe,
        linkPdf: nf.linkPDF,
        linkXml: nf.xml,
        idBling: nf.id,
        numeroPedidoLoja: nf.numeroPedidoLoja,
        situacao: nf.situacao,
        itens: itensBling,
      };
      nomeCliente = (nf.contato && nf.contato.nome) ? nf.contato.nome : null;
      resultado.avisos.push({
        tipo: 'nf_via_blindada',
        mensagem: `NF ${nf.numero} achada via busca blindada (${rBlind.via})`,
      });
      console.log(`[BUSCA][shopee] BLINDADA SUCESSO: NF=${nf.numero} via=${rBlind.via}`);
    } else {
      resultado.avisos.push({
        tipo: 'sem_nf',
        mensagem: `Devolucao Shopee ${devShopee.return_sn} localizada, mas a NF do pedido ${devShopee.order_sn} nao foi achada no Bling`,
      });
    }

    // order/shipment "minimos" no formato que o frontend ja entende
    // (NF-first cobre titulo/SKU/EAN/qtd; aqui vai cliente + valor + ids)
    const primeiroItem = nfData && nfData.itens.length ? nfData.itens[0] : null;
    resultado.order = {
      id: devShopee.order_sn,
      pack_id: null,
      buyer: { id: null, first_name: nomeCliente, last_name: '', nickname: 'SHOPEE' },
      order_items: primeiroItem
        ? [{ unit_price: Number(primeiroItem.valor) || null, quantity: null, item: { id: null, title: null, seller_sku: null } }]
        : [],
    };
    resultado.shipment = { id: devShopee.tracking_number || devShopee.return_sn || null };
    resultado.encontrado = true;
    resultado.metodo = 'shopee_return';
    resultado.marketplace = 'shopee';
    resultado.eh_devolucao = true;
    resultado.shopee = devShopee;
    resultado.nf = nfData;
    console.log(`[BUSCA] OK (SHOPEE) | NF=${nfData ? nfData.numero : 'nao'}`);
    return enviar(resultado);
  }

  // ML: ORDER (3 caminhos)
  let orderId = shipment?.order_id || pack?.orders?.[0]?.id;
  if (orderId) {
    const r = await chamarML(`https://api.mercadolibre.com/orders/${orderId}`);
    resultado.tentativas.push({
      tipo: 'order_direto', codigo: orderId,
      ok: r.ok, status: r.status, erro: r.ok ? null : r.error,
    });
    if (r.ok) order = r.data;
  }

  const ehDevolucao = shipment?.type === 'return' || shipment?.tags?.includes('claims_return');

  // NOVO v3.13: pra shipment de devolucao SEM order_id direto
  // Tenta buscar order via /shipments/{id}/orders ou /items
  if (!order && ehDevolucao && shipment?.id) {
    const rRetOrder = await buscarOrderViaShipmentReturn(shipment.id);
    resultado.tentativas.push({
      tipo: 'shipment_orders_return',
      codigo: shipment.id,
      ok: rRetOrder.ok, status: rRetOrder.ok ? 200 : 404,
      url_que_funcionou: rRetOrder.url || null,
    });
    if (rRetOrder.ok && rRetOrder.orderId) {
      const rOrder = await chamarML(`https://api.mercadolibre.com/orders/${rRetOrder.orderId}`);
      if (rOrder.ok) {
        order = rOrder.data;
        resultado.avisos.push({
          tipo: 'order_via_shipment_return',
          mensagem: `Order ${rRetOrder.orderId} achada via shipment de devolucao`,
        });
      }
    }
  }

  if (!order && ehDevolucao && shipment?.id) {
    const rClaims = await buscarClaimsPorShipment(shipment.id);
    resultado.tentativas.push({
      tipo: 'claims_search', codigo: shipment.id,
      ok: rClaims.ok, status: rClaims.ok ? 200 : 404,
      claims_encontradas: rClaims.claims?.length || 0,
    });

    if (rClaims.ok && rClaims.claims.length > 0) {
      const claimResumo = rClaims.claims[0];
      const rDetalhada = await buscarClaimDetalhada(claimResumo.id);
      claim = rDetalhada.ok ? rDetalhada.data : claimResumo;

      const rRet = await buscarReturnPorClaim(claimResumo.id);
      if (rRet.ok) returnData = rRet.data;

      const possibleOrderId = claim.resource_id || claimResumo.resource_id;
      if (possibleOrderId) {
        const rOrder = await chamarML(`https://api.mercadolibre.com/orders/${possibleOrderId}`);
        if (rOrder.ok) order = rOrder.data;
      }
    }
  }

  if (!order && shipment) {
    const buyerId = shipment.origin?.sender_id || shipment.sender_id;
    const sellerId = shipment.destination?.receiver_id || shipment.receiver_id || ML_USER_ID;

    if (buyerId && sellerId) {
      const rSearch = await buscarOrdersPorComprador(buyerId, sellerId);
      resultado.tentativas.push({
        tipo: 'orders_por_comprador',
        codigo: `buyer=${buyerId}, seller=${sellerId}`,
        ok: rSearch.ok, status: rSearch.status, erro: rSearch.ok ? null : rSearch.error,
        encontradas: rSearch.data?.results?.length || 0,
      });

      if (rSearch.ok && rSearch.data?.results?.length > 0) {
        const orders = rSearch.data.results;
        let bestMatch = null;

        // 1) Match exato por shipment.id (se a venda tem o mesmo shipment ASSOCIADO)
        if (shipment?.id) {
          bestMatch = orders.find(o => String(o.shipping?.id) === String(shipment.id));
        }

        // 2) NOVO v3.13: Match por valor declarado E que tenha mediação/devolução em curso
        // (devoluções aparecem com mediations não vazio)
        if (!bestMatch && shipment?.declared_value) {
          bestMatch = orders.find(o =>
            Math.abs((o.total_amount || 0) - shipment.declared_value) < 0.01 &&
            (o.mediations?.length > 0 || o.tags?.includes('claims_with_resolution'))
          );
        }

        // 3) Match por valor declarado simples
        if (!bestMatch && shipment?.declared_value) {
          bestMatch = orders.find(o => Math.abs((o.total_amount || 0) - shipment.declared_value) < 0.01);
        }

        // 4) Order com mediação/cancelamento (sinal de devolução)
        if (!bestMatch) {
          bestMatch = orders.find(o => o.status === 'cancelled' || o.tags?.includes('not_paid') || o.mediations?.length > 0);
        }

        // 5) Ultima opção - primeira venda do array (mais recente)
        if (!bestMatch) bestMatch = orders[0];

        if (bestMatch?.id) {
          const rFull = await chamarML(`https://api.mercadolibre.com/orders/${bestMatch.id}`);
          if (rFull.ok) {
            order = rFull.data;
            resultado.avisos.push({
              tipo: 'order_via_fallback',
              mensagem: `Order encontrada via busca por comprador (${orders.length} candidatos, valor=${shipment?.declared_value || '?'})`,
            });
          }
        }
      }
    }
  }

  if (!pack && order?.pack_id) {
    const r = await chamarML(`https://api.mercadolibre.com/packs/${order.pack_id}`);
    if (r.ok) pack = r.data;
  }

  // ============================================================
  // NF: APENAS via ML (rapido, ~1seg)
  // Se falhar, frontend mostra botao "Buscar links Bling" sob demanda
  // ============================================================
  let nfData = null;
  let mlInvoice = null; // v3.19: guarda numero/serie do ML mesmo sem fiscal_key

  const shipmentOriginalId = order?.shipping?.id || (!ehDevolucao ? shipment?.id : null);

  if (shipmentOriginalId) {
    const rNFML = await buscarNFnoML(shipmentOriginalId);
    if (rNFML.ok && rNFML.data) mlInvoice = rNFML.data;
    resultado.tentativas.push({
      tipo: 'ml_invoice_data',
      codigo: shipmentOriginalId,
      ok: rNFML.ok,
      status: rNFML.status,
      erro: rNFML.ok ? null : rNFML.error,
      tem_fiscal_key: !!rNFML.data?.fiscal_key,
    });

    if (rNFML.ok && rNFML.data?.fiscal_key) {
      nfData = {
        fonte: 'ml',
        numero: rNFML.data.invoice_number,
        serie: rNFML.data.invoice_serie,
        chaveAcesso: rNFML.data.fiscal_key,
        valor: rNFML.data.invoice_amount,
        dataEmissao: rNFML.data.invoice_date,
        peso: rNFML.data.weight,
        linkConsulta: `https://meudanfe.com.br/consulta/${rNFML.data.fiscal_key}`,
        idMLInvoice: rNFML.data.id,
      };

      // v3.14.8: enriquecer com itens do Bling (titulo limpo + EAN) quando ML achou NF
      // Adiciona ~1s a busca mas evita clique manual em "Buscar links Bling" e da EAN no card
      if (order?.id && rNFML.data.invoice_number) {
        try {
          const rEnriq = await buscarNFnoBlingPorNumero(rNFML.data.invoice_number, order.date_created, { maxPaginas: 30 });
          if (rEnriq.ok && rEnriq.match?.id) {
            await sleep(400);
            const rCompleta = await buscarNFePorId(rEnriq.match.id);
            if (rCompleta.ok && rCompleta.data?.data) {
              const nfBling = rCompleta.data.data;
              const itensBling = Array.isArray(nfBling.itens) ? nfBling.itens.map(it => ({
                titulo: it.descricao || null,
                sku: it.codigo || null,
                ean: it.gtin || null,
                quantidade: it.quantidade || null,
                valor: it.valor || null,
                unidade: it.unidade || null,
              })) : [];
              nfData.itens = itensBling;
              nfData.idBling = nfBling.id;
              nfData.linkDanfe = nfBling.linkDanfe || nfData.linkConsulta;
              nfData.linkPdf = nfBling.linkPDF;
              nfData.linkXml = nfBling.xml;
              resultado.avisos.push({
                tipo: 'enriquecido_bling',
                mensagem: `Itens e links Bling carregados automaticamente`,
              });
            }
          }
        } catch (e) {
          console.warn('[ENRIQ] Erro ao enriquecer NF ML com itens Bling:', e.message);
        }
      }
    }
  }

  if (!nfData) {
    // v3.19 BLINDADA: busca por JANELA DE DATAS da venda (rapida e a prova
    // de serie 1/2). Substitui a varredura antiga de 50 paginas sem filtro.
    if (order?.id) {
      console.log(`[BUSCA] ML sem NF, acionando busca BLINDADA pra order=${order.id}`);
      const rBlind = await buscarNFBlindada({
        orderIds: [order.id, order.pack_id || pack?.id || null],
        numeroNF: mlInvoice?.invoice_number || null,
        serieNF: mlInvoice?.invoice_serie || null,
        dataReferencia: order.date_created || null,
      });

      resultado.tentativas.push({
        tipo: 'bling_blindada',
        codigo: order.id,
        ok: rBlind.ok,
        via: rBlind.via || null,
        tentado: rBlind.tentado || null,
      });

      if (rBlind.ok && rBlind.nf) {
        const nf = rBlind.nf;
        const itensBling = Array.isArray(nf.itens) ? nf.itens.map(it => ({
          titulo: it.descricao || null,
          sku: it.codigo || null,
          ean: it.gtin || null,
          quantidade: it.quantidade || null,
          valor: it.valor || null,
          unidade: it.unidade || null,
        })) : [];

        nfData = {
          fonte: 'bling',
          numero: nf.numero,
          serie: nf.serie,
          chaveAcesso: nf.chaveAcesso,
          valor: nf.valorNota,
          dataEmissao: nf.dataEmissao,
          linkDanfe: nf.linkDanfe,
          linkPdf: nf.linkPDF,
          linkXml: nf.xml,
          idBling: nf.id,
          numeroPedidoLoja: nf.numeroPedidoLoja,
          situacao: nf.situacao,
          itens: itensBling,
        };

        resultado.avisos.push({
          tipo: 'nf_via_blindada',
          mensagem: `NF ${nf.numero} achada via busca blindada (${rBlind.via})`,
        });
        console.log(`[BUSCA] BLINDADA SUCESSO: NF=${nf.numero} via=${rBlind.via}`);
      } else {
        resultado.avisos.push({
          tipo: 'sem_nf',
          mensagem: `NF-e nao localizada nem pela busca blindada (${(rBlind.tentado || []).join(' | ')})`,
        });
      }
    } else {
      resultado.avisos.push({
        tipo: 'sem_nf_ml',
        mensagem: 'NF-e nao localizada via ML. Use o botao "Buscar links Bling" pra tentar via Bling.',
      });
    }
  }

  // 30/12/2026 - o envio veio e a nota veio, mas o pedido nao (o dono: "pq acha a nota fiscal do ref id, e ja nao pesquisa
  // automaticamente e mostra ja a venda?"): segue pela CHAVE da nota, como quem bipa a DANFE (lib/venda-pela-nota.js).
  if (!order && nfData && nfData.chaveAcesso) {
    const pelaNota = await vendaPelaNota(nfData, { resolverIdNFPorChave, buscarNFePorId });
    resultado.tentativas.push({ tipo: 'venda_pela_nota', codigo: String(nfData.numero || ''), ok: !!(pelaNota && pelaNota.order), status: pelaNota ? 200 : 404 });
    if (pelaNota) {
      nfData = Object.assign({}, nfData, pelaNota.nf);
      if (pelaNota.order) {
        order = pelaNota.order;
        resultado.avisos.push({ tipo: 'nf_via_envio', mensagem: `Venda localizada pela NF ${pelaNota.nf.numero} (serie ${pelaNota.nf.serie}) deste envio` });
      }
    }
  }

  if (!order) {
    resultado.avisos.push({
      tipo: 'sem_order',
      mensagem: 'Nao foi possivel obter detalhes da venda no ML',
    });
  }

  resultado.encontrado = true;
  resultado.metodo = metodoUsado;
  resultado.eh_devolucao = ehDevolucao;
  resultado.shipment = shipment;
  resultado.order = order;
  // v4.13 - POR QUE voltou + o resumo do caso (o ML explica em portugues)
  try {
    // (Codex #753) pedido montado so pela nota nao tem os campos de reclamacao do marketplace: sem classificar (nao sei != nao houve)
    let mot = null;
    if (!(order && order.so_da_nota)) mot = classificarMotivoDevolucao(order, shipment);
    if (mot) {
      if (mot.reclamacao_id) {
        const ctx = await contextoDaReclamacao(mot.reclamacao_id);
        if (ctx) {
          mot.contexto = ctx;
          const rot = { arrependimento: 'Cliente se ARREPENDEU da compra', defeito: 'Cliente relatou DEFEITO no produto', item_errado: 'Cliente diz que veio o produto ERRADO', incompleto: 'Cliente diz que veio INCOMPLETO', devolvido: 'Produto devolvido' };
          if (ctx.motivo && rot[ctx.motivo]) mot.titulo = '⚠️ ' + rot[ctx.motivo];
          if (ctx.motivo === 'arrependimento') mot.detalhe = 'Não é defeito: o cliente só desistiu. O produto tende a estar em bom estado — confira e, se estiver ok, inclua no estoque.';
          else if (ctx.motivo === 'defeito') mot.detalhe = 'O cliente relatou defeito. Abra e procure o problema com atenção.';
        }
      }
      resultado.motivo_devolucao = mot;
    }
  } catch (e) { /* opcional: nunca atrapalha o bipe */ }
  resultado.pack = pack;
  resultado.claim = claim;
  resultado.return = returnData;
  resultado.nf = nfData;

  console.log(`[BUSCA] OK | Order=${!!order} | NF=${nfData ? 'sim' : 'nao'}`);
  return enviar(resultado);
});

// ============================================================
// NOVO v3.5: Buscar links Bling sob demanda - PAGINANDO NFs
// Estrategia rapida: usa invoice_number do ML (que vem rapido) e busca por NUMERO da NF.
// Fallback: se nao tem numero, busca por numeroPedidoLoja (mais lento).
// Funciona pra TUDO (canceladas, ativas, etc) - NFs nunca somem do Bling.
// ============================================================
app.get('/api/nf/buscar-links-bling/:orderId', requerLogin, async (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  const dataRef = req.query.data || null;
  const numeroNF = req.query.numeroNF || null;

  if (!orderId && !numeroNF) {
    return res.status(400).json({ ok: false, erro: 'orderId ou numeroNF necessario' });
  }

  console.log(`[BLING-DEMANDA v3.5] orderId=${orderId} numeroNF=${numeroNF} dataRef=${dataRef}`);

  let rBusca;
  let estrategia;

  // Se passou o numero da NF (do ML), busca rapida por numero
  if (numeroNF) {
    estrategia = 'por_numero_nf';
    rBusca = await buscarNFnoBlingPorNumero(numeroNF, dataRef, { maxPaginas: 50 });
  } else {
    // Fallback: busca por numeroPedidoLoja (cada NF precisa GET individual, lento)
    estrategia = 'por_numero_pedido_loja';
    rBusca = await buscarNFnoBlingPorOrderId(orderId, dataRef, { maxPaginas: 50 });
  }

  if (!rBusca.ok) {
    return res.json({
      ok: false,
      estrategia,
      erro: 'Erro ao buscar NF no Bling',
      detalhes: rBusca,
    });
  }

  if (!rBusca.match) {
    return res.json({
      ok: false,
      estrategia,
      erro: `NF nao encontrada em ${rBusca.totalScanned} NFs verificadas (de ${rBusca.primeiraDataVista || '?'} a ${rBusca.ultimaDataVista || '?'})`,
      detalhes: rBusca,
    });
  }

  // Buscar NF completa pra ter linkDanfe e ITENS
  await sleep(400);
  const rCompleta = await buscarNFePorId(rBusca.match.id);
  const nf = (rCompleta.ok && rCompleta.data?.data) ? rCompleta.data.data : rBusca.match;

  // Extrai itens (com titulo, SKU, EAN do Bling)
  const itensBling = Array.isArray(nf.itens) ? nf.itens.map(it => ({
    titulo: it.descricao || null,
    sku: it.codigo || null,
    ean: it.gtin || null,
    quantidade: it.quantidade || null,
    valor: it.valor || null,
    unidade: it.unidade || null,
  })) : [];

  return res.json({
    ok: true,
    estrategia,
    paginas_verificadas: rBusca.pagina,
    total_scanned: rBusca.totalScanned,
    nf: {
      fonte: 'bling',
      numero: nf.numero,
      serie: nf.serie,
      chaveAcesso: nf.chaveAcesso,
      valor: nf.valorNota,
      dataEmissao: nf.dataEmissao,
      linkDanfe: nf.linkDanfe,
      linkPdf: nf.linkPDF,
      linkXml: nf.xml,
      idBling: nf.id,
      numeroPedidoLoja: nf.numeroPedidoLoja,
      itens: itensBling,
    },
  });
});

// ============================================================
// ADMIN
// ============================================================
app.post('/api/admin/renovar-token-ml', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const ok = await renovarTokenML();
  res.json({ ok, timestamp: new Date().toISOString() });
});

app.post('/api/admin/renovar-token-bling', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const ok = await renovarTokenBling();
  res.json({ ok, timestamp: new Date().toISOString() });
});

// ═══════════════════════════════════════════════════════════════════
// b338 - SONDAS DE LEITURA das notas de ENTRADA (GOOD). Fatia 1 de 2.
//
// Na AMB (b335) descobrimos que o indice do aviso "ja tem NF de devolucao"
// usava `tipo=1` CRAVADO — e a sonda provou, naquela conta, que tipo=1 lista
// VENDAS e tipo=0 lista ENTRADAS. Ou seja: o indice indexava venda achando
// que era devolucao e o aviso nunca casava nada.
//
// O `montarIndiceNFDevolucao` daqui tem o MESMO tipo=1 cravado, mas a GOOD e
// outro CNPJ e outra conta no Bling: o numero do tipo pode nao ser igual.
// Estas duas rotas so LEEM, pra medir antes de mexer — nenhuma altera o
// indice, o painel ou emissao. O conserto vem na fatia 2, depois de ver o
// resultado real.
// ═══════════════════════════════════════════════════════════════════

// Quais tipos existem e o que cada um lista (amostra pequena, resposta rapida).
// b278.1 - ⚠️ A PERGUNTA, NAO A LISTA.
//
// Quando a ESTRELA nao sai num card da busca por nome, a duvida e sempre a
// mesma: "a NF deste card esta no cruzamento?". Eu tinha posto a lista no
// /health e o Codex apontou (P1, com razao): aquele endereco e publico, e
// numero+serie de NF viva permite consultar a nota em outros lugares.
//
// Aqui e AUTENTICADO e responde UMA NF por vez: casa ou nao casa, e por
// que. Sem despejar a lista.
/* b504 - pedido do dono (02/10): o bipe da ETIQUETA DE RETIRADA do Full nao acha nada (o codigo dela nao
   existe na API do ML — provado com os dados do caso Marcos). Esta rota leve, pra tela do galpao (login de
   funcionario), lista SO as pecas que a espreita marcou "vem pelo RETIRO" (#414): o bipe mostra essas pra
   escolher quando o codigo nao e encontrado. */
const { itemDoRetiro } = require('./lib/retiro-bipe');   // b780 - a linha da lista do retiro e a MESMA nas 3 empresas
app.get('/api/espreita/retiro', requerLogin, (req, res) => {
  try {
    const base = mlReturns.resumoEspreita() || {};
    const itens = (base.em_transito || []).filter((x) => x && x.vem_pelo_retiro)
      .map((x) => itemDoRetiro(x, req.query.codigo));   // b780: + produto/SKU, cliente, NF, datas; e marca a que casa com o codigo bipado
    return res.json({ ok: true, itens });
  } catch (e) { return res.json({ ok: false, itens: [], erro: String((e && e.message) || e) }); }
});

/* b796 (V-13) - a lista das vendas do ML que NAO FORAM ENTREGUES, pro cartao "pacote MELI" da triagem: o estoquista
   toca na venda em vez de digitar o Ref. ID, e o numero lido da foto e conferido contra ela. A peca
   (lib/pacote-meli-nao-entregues.js) e a mesma que a fabrica registra pra AMB/Girassol. A tabela da GOOD so tem
   `shipment_id` como coluna de envio (nao tem `tracking`). */
app.get('/api/pacote-meli/nao-entregues', requerLogin, require('./lib/pacote-meli-nao-entregues').criarRotaNaoEntregues({
  obterMl: () => (mlClient && mlClient.instancia) || null,
  obterBanco: () => ({ sb: supabase, tabela: 'devolucoes', colunasDoEnvio: ['shipment_id'] }),
}));

app.get('/api/espreita/casa-nf/:nf', requerLogin, async (req, res) => {
  const nfAlvo = String(req.params.nf || '').replace(/^0+/, '');
  const serieAlvo = String(req.query.serie || '').replace(/^0+/, '') || '1';
  if (!nfAlvo) return res.status(400).json({ ok: false, erro: 'informe o numero da NF' });

  // b278.2 (Codex, P2): sem cache montado (90s apos boot, ou build que
  // falhou), a resposta virava "ok:true, casou:false" — indistinguivel de
  // "essa NF nao esta la", quando na verdade NENHUMA lista foi consultada.
  // `cache.tem:false` ficava enterrado num campo secundario que quem chama
  // podia ignorar. Aqui o topo do JSON ja diz que e inconclusivo.
  if (!ESP_CACHE) {
    return res.status(503).json({
      ok: false,
      erro: 'a espreita ainda nao tem cache montado — resultado inconclusivo, tente novamente em instantes',
      cache: { tem: false, idade_min: null },
    });
  }

  // b278.2 - mesma fonte do cruzamento real e do /health: `_estado` vem
  // marcado por quem monta a lista, nao lido de um campo que so existe
  // nas copias temporarias do cruzamento (por isso `onde` sempre saia "?"
  // pra quem vinha de `nunca_bipadas`/`em_transito`).
  const { porNF, chaveNF } = montarCruzamentoEspreita(ESP_CACHE);
  const alvo = chaveNF(nfAlvo, serieAlvo);
  const casou = porNF.get(alvo);

  // ⚠️ e se nao casou, digo se ao menos o NUMERO aparece — distingue
  // "essa devolucao nao esta na espreita" de "esta, mas a serie divergiu"
  // b281 - ⚠️ "NAO ESTA" TEM TRES MOTIVOS, E SO DOIS SAO BUG.
  //
  //   (a) ja foi BIPADA/baixada    -> saiu de proposito, esta CERTO
  //   (b) a serie divergiu         -> bug de casamento
  //   (c) nunca entrou na espreita -> bug de coleta, ou venda antiga
  //
  // (a) e o sistema funcionando. Sem distinguir, eu ia "consertar" um
  // comportamento correto — risco real depois de um dia inteiro cacando
  // esta estrela.
  //
  // b281.1 (Codex, P1) - ⚠️ O CACHE NUNCA TEM BAIXADA PRA ACHAR.
  //
  // O plano original era olhar o `ESP_CACHE` "antes do .filter(!baixado)" —
  // mas esse filtro roda DENTRO do `montarEspreita()`, antes do cache ser
  // gravado: manual baixa em server.js:5717, o alerta em 5836-5839/5957-5960,
  // as recentes em 6037-6042. O que sobra em `entregues_recentes` /
  // `nunca_bipadas` / `em_transito` ja saiu de la sem NENHUM baixado —
  // reler essas 3 listas so repete o mesmo `montarCruzamentoEspreita` e
  // NUNCA acha a baixa (o proprio cenario do Charles, apos o proximo
  // refresh do cache, voltaria a dizer "nao esta").
  //
  // Fonte direta: a tabela `devolucoes` grava nf_numero/nf_serie no
  // momento da BIPAGEM — aprovado (server.js:2981), problema (3170),
  // divergente (3302), conserto (3716) — com o numero da NF que o
  // estoquista escaneou. Bate o alvo contra quem foi bipado de verdade,
  // sem depender do cache (e sobrevive a um cache frio ou vencido).
  //
  // ⚠️ LIMITE CONHECIDO: baixa MANUAL (checkbox do dono, tabela
  // `espreita_notas`) nao tem coluna de NF — so `chave` (tracking/pedido).
  // Sem uma NF pra buscar por ela, esse caminho continua sem cobertura
  // aqui; o `motivo` cai em "nao esta em nenhuma das 3 listas" pra ele.
  //
  // ⚠️ LIMITE CONHECIDO #2 (Codex, P2, ainda aberto): uma triagem pode ser
  // gravada com `nf_numero` E `nf_chave` nulos — a identificacao achou o
  // pedido/envio mas nao a nota (server.js:3040-3042; o painel resgata a
  // NF depois em `/api/admin/buscar-nf/:id`, e so ENTAO a linha ganha
  // `nf_numero`). Ate la, `montarEspreita` ja tira essa devolucao do
  // cruzamento casando por `order_id`/`shipment_id` (server.js:5878-5884)
  // — mas esta rota so recebe numero+serie, sem order_id/shipment_id, e
  // nao ha NF gravada em lugar nenhum pra bater aqui. Nao da pra
  // correlacionar sem esses identificadores; o `motivo` cai em "nao esta
  // em nenhuma das 3 listas" pra este caso ate o resgate rodar.
  //
  // b281.2 (Codex, P2) - mais 3 conserto nesta mesma consulta:
  //   1. o numero sem zero a esquerda so batia com a variante EXATA que a
  //      tabela guardou — uma NF gravada "078425" nunca casava com a busca
  //      por "78425". Entra a variante com padding (mesmo padrao de
  //      `variantesId`, server.js:613).
  //   2. `nf_serie` pode ficar vazio numa triagem antiga (so sobrevive
  //      dentro da `nf_chave`, 44 digitos) — sem isso, `chaveNF` caia pra
  //      serie 1 e `?serie=3` nunca batia. Mesmo fallback que
  //      `confrontar.serieDaChave` ja faz em server.js:7352.
  //   3. a bipagem nao invalida o `ESP_CACHE` (TTL de ate 3min) — nesse
  //      intervalo `casou` ainda dava true pra uma NF que ACABOU de ser
  //      baixada, e a consulta so rodava quando `!casou`, entao nunca
  //      chegava a olhar a tabela. Agora ela roda sempre que ha
  //      `supabase`, e o resultado da tabela (mais novo que o cache) tem
  //      PRIORIDADE sobre um `casou` que pode estar defasado.
  let noCru = null;
  if (supabase) {
    try {
      const candidatos = [...new Set([nfAlvo, String(req.params.nf || ''), nfAlvo.padStart(6, '0')])].filter(Boolean);
      const { data } = await supabase
        .from('devolucoes')
        .select('nf_numero, nf_serie, nf_chave')
        .in('nf_numero', candidatos);
      noCru = (data || []).find((d) => {
        const serie = d.nf_serie || confrontar.serieDaChave(d.nf_chave);
        return chaveNF(d.nf_numero, serie) === alvo;
      }) || null;
    } catch (e) { /* sem isto, cai no motivo generico — nao trava a consulta */ }
  }

  const soNumero = !casou && !noCru && [...porNF.keys()].some((k) => k.split('/')[0] === nfAlvo);

  return res.json({
    ok: true,
    nf: alvo,
    casou: !!casou && !noCru,
    // b281: e `ja_baixada` separa o caso em que esta TUDO CERTO — tem
    // prioridade mesmo quando o cache (defasado) ainda mostra `casou`.
    ja_baixada: !!noCru,
    motivo: noCru ? '✅ esta na espreita mas JA FOI BIPADA/baixada — por isso nao '
        + 'ganha estrela. Comportamento CORRETO, nao e bug.'
      : casou ? 'esta no cruzamento — a estrela deve sair'
      : soNumero ? '⚠️ o NUMERO esta na espreita, mas a SERIE divergiu'
      : 'esta NF nao esta em nenhuma das 3 listas do cruzamento',
    onde: (casou && !noCru) ? casou._estado : null,
    cache: {
      tem: true,
      idade_min: ESP_CACHE_TS ? Math.round((Date.now() - ESP_CACHE_TS) / 60000) : null,
      com_nf: porNF.size,
    },
  });
});

// ⚠️ b428 - A SONDA DE EMPRESA POR ROTA, porque o dono nao usa terminal.
//
// `scripts/sonda-empresa.js` so roda por linha de comando — e quem precisa
// dela e justamente quem esta configurando pelo painel do Render. Rodar no
// meu sandbox nao serve: as envs dele nao estao la, e a sonda reprova por
// falta de coisa que ESTA configurada.
//
// 📌 Ela precisa rodar ONDE as envs vivem. Por isso a rota.
//
// b430 (Codex, PR #368, P1) - o exemplo original mandava a ADMIN_KEY pela
// URL (?k=...) — e esta mesma secao documenta que credencial em querystring
// fica em log de acesso do Render, do proxy, e em historico/link copiado.
// A excecao de compatibilidade e pra link ANTIGO ja salvo, nao pra rota
// nova. O `adminOk` ja aceita a sessao de admin logada (painel-devolucoes),
// entao o uso recomendado e no MESMO navegador, sem chave nenhuma:
//
//   https://<host>/api/admin/sonda-empresa/girassol
//
// Fora do navegador (curl/script), use o header `x-admin-key` — nunca a
// querystring.
//
// ⚠️ Protegida pela chave admin, como as outras sondas. E continua SO
// LEITURA: nao emite, nao grava, nao renova, nao ativa.
// b775 (V-04): BACKUP LOGICO DIARIO pelo sistema — lib/backup-rotina.js roda o scripts/backup-tabelas.js (as 3 empresas)
// todo dia na BACKUP_HORA (Brasilia, padrao 03:30) e guarda no Storage privado (BACKUP_BUCKET, 'backups-privados'),
// retendo BACKUP_RETER dias (14). E global (as 3 empresas), por isso fora da agenda da GOOD: roda mesmo com a GOOD
// desligada (H-08). Disparo manual: GET /api/admin/backup?rodar=1 (sessao de admin ou header); estado sem ?rodar.
const backupRotina = require('./lib/backup-rotina').criarRotina({
  rodarBackup: (o) => require('./scripts/backup-tabelas').rodar(o),
  obterSupabase: () => {   // credencial como o backup resolve (<PREFIXO>SUPABASE_* por empresa, ou as globais), nao so as globais (Codex #628)
    const bk = require('./scripts/backup-tabelas');
    for (const ficha of require('./lib/empresas').listarEmpresas()) { const c = bk.clienteDaEmpresa(ficha); if (c) return c; }
    return supabase;
  },
  log: console.log,
});
backupRotina.ligar(drenagem);
/* 25/12: a barra dos paineis (nav.js, no Mover-Pedidos) pergunta aqui se o backup falhou ou parou. Publica e com CORS, como as outras
   da barra: so a situacao e os dias; o motivo inteiro fica no /api/admin/backup */
app.get('/api/backup-alerta', (req, res) => { res.set('Access-Control-Allow-Origin', '*'); res.json(backupRotina.situacao()); });
app.get('/api/admin/backup', (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found');
  if (String(req.query.rodar || '') === '1') {
    const d = backupRotina.diagnostico();
    if (d.rodando) return res.json({ ok: false, erro: 'ja esta rodando desde ' + d.inicio, ...d });
    backupRotina.executar({ motivo: 'manual (' + ((req.cookies && req.cookies.sessao) ? 'sessao' : 'chave') + ')' })
      .catch((e) => console.error('[backup] manual:', e.message));
    return res.json({ ok: true, iniciado: true, dica: 'recarregue sem ?rodar=1 pra ver o resultado', ...backupRotina.diagnostico() });
  }
  res.json({ ok: true, ...backupRotina.diagnostico() });
});

app.get('/api/admin/sonda-empresa/:chave', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found');
  try {
    const { sondar } = require('./scripts/sonda-empresa');
    const chave = String(req.params.chave || '').trim().toLowerCase();
    // b526 (Codex #433): o batimento da captura vive na memoria deste servidor (so a GOOD roda aqui)
    // b674 - antes so a GOOD tinha batimento aqui; agora qualquer empresa registrada (lib/batimento-captura)
    const linhas = await sondar(chave, {
      capturaEstado: (emp) => require('./lib/batimento-captura').lerBatimento(emp),
      provaBling: (emp) => require('./lib/batimento-captura').provaBling(emp),   // b675: pelo cliente vivo, nao pela sombra do boot
      provaShopee: (emp) => require('./lib/batimento-captura').provaShopee(emp), // b676: a Shopee deixa de ser NAO VERIFICADO
      uptimeMin: process.uptime() / 60,                                        // b675: "ainda nao rodou neste boot" so reprova depois de horas
    });
    const reprovadas = linhas.filter((l) => !l.ok).length;
    return res.json({
      ok: reprovadas === 0,
      empresa: chave,
      reprovadas,
      pode_ativar: reprovadas === 0,
      checagens: linhas,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, erro: String((e && e.message) || e).slice(0, 300) });
  }
});

app.get('/api/nf/entrada/sonda', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  try {
    const tipos = {};
    const erros = {};
    let falhouAlgum = false;
    for (const t of [0, 1, 2, 3]) {
      const r = await chamarBling(`https://api.bling.com.br/Api/v3/nfe?tipo=${t}&pagina=1&limite=6`);
      const lista = (r.ok && r.data?.data) || [];
      // b338 r2 (Codex #81): {ok:false} (429 esgotado, auth, timeout, rede)
      // virava "amostra vazia" e o operador podia concluir que aquele tipo nao
      // existe — escolhendo o tipo errado pro conserto do indice. Falha em
      // QUALQUER tipo marca a sonda inteira como incompleta.
      if (!r.ok) { falhouAlgum = true; erros['tipo_' + t] = r.erro || ('status ' + (r.status || 'sem resposta')); }
      tipos['tipo_' + t] = {
        http: r.status || null,
        leitura_ok: !!r.ok,
        qtd_na_pagina: lista.length,
        amostra: lista.slice(0, 5).map((n) => ({
          numero: n.numero,
          natureza: n.naturezaOperacao || null,
          contato: n.contato?.nome || null,
          data: n.dataEmissao || null,
        })),
      };
    }
    return res.json({ ok: true, empresa: 'GOOD',
      procure: 'o tipo cujas amostras tenham CLIENTE devolvendo (entradas); o outro sera o de VENDAS',
      atencao: 'o indice do aviso hoje usa tipo=1 cravado — se aqui tipo=1 for VENDA, o aviso nunca casou nada nesta conta',
      leitura_incompleta: falhouAlgum,
      erros_por_tipo: falhouAlgum ? erros : null,
      o_que_fazer: falhouAlgum
        ? 'UM OU MAIS TIPOS NAO FORAM LIDOS (ver erros_por_tipo) — tipo sem amostra aqui pode ser falha, nao ausencia; rode de novo antes de concluir qual e o de entrada'
        : 'compare as amostras e mande o resultado pro Claude',
      tipos });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// Inventario das naturezas das notas de entrada, com NOME vindo do catalogo.
// (Na AMB o Bling nao manda `naturezaOperacao.descricao` nem na listagem nem
//  no detalhe; o nome so existe em /naturezas-operacoes — b337.)
const NF_NAT_CACHE_GOOD = new Map();   // idDaNota -> { id, descricao, em }
const NF_NAT_CACHE_GOOD_MAX = 3000;
const NF_NAT_CACHE_GOOD_TTL = 6 * 60 * 60 * 1000;   // rascunho ainda pode trocar de natureza
function guardarNaturezaGood(idNota, natId, natDesc) {
  if (!natId) return;                                 // nao resolvida: nao vira cache
  NF_NAT_CACHE_GOOD.set(String(idNota), { id: natId, descricao: natDesc, em: Date.now() });
  while (NF_NAT_CACHE_GOOD.size > NF_NAT_CACHE_GOOD_MAX) {
    NF_NAT_CACHE_GOOD.delete(NF_NAT_CACHE_GOOD.keys().next().value);
  }
}
// b338 r2 (Codex #81): nota que o Bling devolveu SEM natureza nao entra no
// cache (o valor nao esta resolvido), mas gastava uma vaga do orcamento a cada
// rodada — 40 rascunhos assim travavam pra sempre as notas seguintes, apesar de
// a resposta prometer que "cada rodada avanca". O marcador diz "esta ja foi
// tentada agora ha pouco": ela nao gasta vaga de novo, e volta a ser tentada
// quando o marcador vence.
const NF_NAT_TENTADA_GOOD = new Map();   // idDaNota -> ts
const NF_NAT_TENTADA_TTL = 30 * 60 * 1000;
function tentadaRecenteGood(idNota) {
  const ts = NF_NAT_TENTADA_GOOD.get(String(idNota));
  if (!ts) return false;
  if ((Date.now() - ts) > NF_NAT_TENTADA_TTL) { NF_NAT_TENTADA_GOOD.delete(String(idNota)); return false; }
  return true;
}
function marcarTentadaGood(idNota) {
  NF_NAT_TENTADA_GOOD.set(String(idNota), Date.now());
  while (NF_NAT_TENTADA_GOOD.size > NF_NAT_CACHE_GOOD_MAX) {
    NF_NAT_TENTADA_GOOD.delete(NF_NAT_TENTADA_GOOD.keys().next().value);
  }
}

function naturezaDoCacheGood(idNota) {
  const at = NF_NAT_CACHE_GOOD.get(String(idNota));
  if (!at) return null;
  if ((Date.now() - at.em) > NF_NAT_CACHE_GOOD_TTL) { NF_NAT_CACHE_GOOD.delete(String(idNota)); return null; }
  return at;
}

app.get('/api/nf/entrada/naturezas', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  try {
    const tipo = String(req.query.tipo != null ? req.query.tipo : '0');
    // b338 r2 (Codex #81): ?paginas=0, negativo ou texto virava laco que nao
    // roda nenhuma vez, e a rota devolvia inventario VAZIO com cara de completo
    // — e e desse inventario que sai a calibragem de producao.
    const paginasBrutas = Math.floor(Number(req.query.paginas));
    const paginas = Math.min(Number.isFinite(paginasBrutas) && paginasBrutas >= 1 ? paginasBrutas : 6, 15);
    const DESCARTAVEL = new Set([2, 9]);                // cancelada e denegada nao contam
    const porNatureza = new Map();
    let falhaLista = false, falhaDetalhe = 0, lidas = 0, descartadas = 0;
    const semNatureza = [];

    for (let p = 1; p <= paginas; p++) {
      const r = await chamarBling(`https://api.bling.com.br/Api/v3/nfe?tipo=${tipo}&pagina=${p}&limite=100`);
      if (!r.ok) { falhaLista = true; break; }         // chamarBling devolve {ok:false}, nao lanca
      const lista = r.data?.data || [];
      if (!lista.length) break;
      for (const n of lista) {
        if (DESCARTAVEL.has(Number(n.situacao))) { descartadas++; continue; }
        lidas++;
        const nat = n.naturezaOperacao || null;
        const id = nat && nat.id != null ? String(nat.id) : null;
        if (!id) { semNatureza.push({ id: n.id, numero: n.numero, contato: n.contato?.nome || null }); continue; }
        const at = porNatureza.get(id) || { qtd: 0, exemplo_nf: n.numero, exemplo_contato: n.contato?.nome || null, descricao_nota: (nat && nat.descricao) || null };
        at.qtd++;
        if (!at.descricao_nota && nat && nat.descricao) at.descricao_nota = nat.descricao;
        porNatureza.set(id, at);
      }
      if (lista.length < 100) break;
    }

    // notas cuja natureza so aparece no detalhe: orcamento por rodada, e o que
    // ja foi resolvido fica guardado — rodadas seguintes SOMAM (licao da b336).
    const TETO = 40;
    let orcamento = TETO, naoLidas = 0, doCache = 0, semClassificacao = 0;
    for (const nota of semNatureza) {
      let natId = null, natDesc = null;
      const emCache = naturezaDoCacheGood(nota.id);
      if (emCache) { natId = emCache.id; natDesc = emCache.descricao; doCache++; }
      else if (tentadaRecenteGood(nota.id)) {
        // ja tentada ha pouco e voltou sem natureza: nao gasta vaga (r2)
      } else if (orcamento > 0) {
        orcamento--;
        const rD = await chamarBling(`https://api.bling.com.br/Api/v3/nfe/${nota.id}`);
        if (rD.ok) {
          const nat = rD.data?.data?.naturezaOperacao || null;
          natId = nat && nat.id != null ? String(nat.id) : null;
          natDesc = (nat && nat.descricao) || null;
          if (natId) guardarNaturezaGood(nota.id, natId, natDesc);
          else marcarTentadaGood(nota.id);   // lida, mas segue sem classificacao
        } else falhaDetalhe++;
        await new Promise((r) => setTimeout(r, 120));
      } else { naoLidas++; continue; }
      if (!natId) semClassificacao++;
      const chave = natId || 'sem_natureza';
      const at = porNatureza.get(chave) || { qtd: 0, exemplo_nf: nota.numero, exemplo_contato: nota.contato, descricao_nota: natDesc };
      at.qtd++;
      if (!at.descricao_nota && natDesc) at.descricao_nota = natDesc;
      porNatureza.set(chave, at);
    }

    // nome de exibicao: catalogo do Bling
    let catalogoOk = false, catalogoErro = null, semNome = 0;
    try {
      const rCat = await blingClient.listarNaturezas(false);
      if (rCat.ok) {
        catalogoOk = true;
        const porId = new Map((rCat.naturezas || []).map((n) => [String(n.id), n.descricao]));
        for (const [id, at] of porNatureza) {
          if (id === 'sem_natureza') continue;
          const bruto = porId.get(String(id));
          // a lib troca descricao vazia pelo rotulo sintetico "natureza <id>",
          // que nao identifica nada — trata-se como ausencia (b337 r4)
          const nome = (bruto && bruto !== ('natureza ' + id)) ? bruto : null;
          if (nome) { at.descricao = nome; at.descricao_via = 'catalogo'; }
          else if (at.descricao_nota) { at.descricao = at.descricao_nota; at.descricao_via = 'nota'; }
          else { at.descricao_indisponivel = true; semNome++; }
        }
      } else catalogoErro = rCat.erro || ('status ' + rCat.status);
    } catch (e) { catalogoErro = String(e.message || e); }
    if (!catalogoOk) {
      for (const [id, at] of porNatureza) {
        if (id === 'sem_natureza') continue;
        if (!at.descricao && at.descricao_nota) { at.descricao = at.descricao_nota; at.descricao_via = 'nota'; }
        if (!at.descricao) at.descricao_indisponivel = true;
      }
    }

    const naturezas = [...porNatureza.entries()].map(([id, at]) => ({
      id,
      descricao: at.descricao || null,
      descricao_via: at.descricao_via || null,
      descricao_da_nota: at.descricao_nota || null,
      descricao_indisponivel: !!at.descricao_indisponivel,
      qtd: at.qtd,
      exemplo_nf: at.exemplo_nf,
      exemplo_contato: at.exemplo_contato,
      parece_devolucao_pelo_nome: /devolu/i.test(String(at.descricao || '')),
    })).sort((a, b) => b.qtd - a.qtd);

    // b338 r2 (Codex #81): nota lida com sucesso mas que segue SEM natureza cai
    // no grupo `sem_natureza`, que o passe do catalogo pula — falhaDetalhe,
    // naoLidas e semNome ficavam zerados e o resultado se declarava completo
    // com notas nao identificadas dentro.
    const grupoSemNatureza = porNatureza.get('sem_natureza');
    const naoClassificadas = grupoSemNatureza ? grupoSemNatureza.qtd : 0;
    const incompleto = falhaLista || falhaDetalhe > 0 || naoLidas > 0 || !catalogoOk || semNome > 0 || naoClassificadas > 0;
    return res.json({ ok: true, empresa: 'GOOD', tipo_lido: tipo, paginas_pedidas: paginas,
      leitura_incompleta: incompleto,
      falha_na_listagem: falhaLista, descricoes_que_falharam: falhaDetalhe,
      catalogo_de_naturezas_ok: catalogoOk, catalogo_erro: catalogoErro,
      naturezas_sem_nome_no_catalogo: semNome,
      notas_sem_natureza_nenhuma: naoClassificadas, tentadas_sem_sucesso: semClassificacao,
      sem_natureza_total: semNatureza.length, sem_natureza_ja_resolvidas: doCache, sem_natureza_nao_lidas: naoLidas,
      notas_lidas: lidas, canceladas_ou_denegadas: descartadas,
      naturezas,
      o_que_fazer: !catalogoOk
        ? 'SEM O CATALOGO (o Bling nao respondeu /naturezas-operacoes) — as naturezas ficam sem nome; rode de novo daqui a pouco'
        : (falhaLista || falhaDetalhe > 0)
        ? 'LEITURA INCOMPLETA — o Bling falhou em parte das consultas; rode de novo daqui a pouco'
        : naoLidas > 0
        ? `FALTA LER ${naoLidas} nota(s) (nao e erro do Bling): abra ESTA MESMA URL de novo — cada rodada avanca e SOMA com as anteriores.`
          + (naoClassificadas > 0 ? ` E ATENCAO: ${naoClassificadas} nota(s) ja lidas seguem SEM natureza nenhuma — NAO calibre com este resultado.` : '')
        : semNome > 0
        ? `${semNome} natureza(s) em uso NAO tem nome (nem no catalogo, nem na nota) — NAO calibre com este resultado: nao da pra saber o que elas representam`
        : naoClassificadas > 0
        ? `${naoClassificadas} nota(s) foram lidas mas continuam SEM natureza nenhuma — NAO calibre ainda; me mande o resultado assim mesmo que eu analiso`
        : 'ESTA ROTA SO MEDE. Mande o resultado pro Claude: com o tipo certo e a lista de naturezas em maos, a fatia 2 conserta o indice do aviso e cria a env de calibragem da GOOD' });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// ============================================================
// DEBUG
// ============================================================
// b299 - as rotas de diagnostico deste ponto foram pra lib/rotas-debug.js (fatia 2)

// 21/12/2026 - quantos volumes (caixas) cada produto tem, pro bipe da triagem (lib/produto-volumes-ponte; docs/PRODUTO-VOLUMES.md)
const { registrarRotaVolumes } = require('./lib/produto-volumes-ponte');
registrarRotaVolumes(app, { requerLogin, chaveEmpresa: 'good' });

// NOVO v3.14.4: rota pra buscar EAN do produto pelo SKU
// Usado quando a NF nao foi achada automaticamente e o frontend precisa do EAN pra bipagem
app.get('/api/produto/ean-por-sku/:sku', requerLogin, async (req, res) => {
  const sku = String(req.params.sku || '').trim();
  if (!sku) return res.status(400).json({ ok: false, erro: 'sku obrigatorio' });

  // b666 - O CODIGO BIPADO NO DIVERGENTE E QUASE SEMPRE UM EAN (o estoquista
  // le o codigo de barras da caixa que chegou). O Bling nao filtra por EAN
  // (`?gtin=` e ignorado; `?codigo=<EAN>` devolve parecidos de outro produto),
  // entao: EAN de 8-14 digitos -> o INDICE de produtos (que a bipagem ja usa),
  // pelos EANs de cada produto. UM produto: e ele. VARIOS com o mesmo EAN:
  // recusa e lista (ambiguidade nao escolhe — regra do dono, 18/08). Nenhum:
  // segue pelo SKU, e o Bling so com match EXATO (sem "primeiro da lista").
  // r2 (Codex #536, P2): a resolucao por EAN so vale quando o CHAMADOR diz que o
  // codigo e um codigo de barras (`?ean=1`, o modal do divergente). A bipagem
  // chama esta mesma rota com o SKU do item da NF pra descobrir o EAN dele — e
  // SKU numerico existe (3933398010054); sem o flag, SKU e SKU, nunca EAN de
  // outro produto.
  const modoEan = String(req.query.ean || '') === '1';
  const soDigitos = sku.replace(/\D/g, '');
  const pareceEan = soDigitos.length >= 8 && soDigitos.length <= 14 && soDigitos === sku;
  let indiceIncompleto = null;
  if (modoEan && pareceEan) {
    // r2 (Codex #536, P1): UM produto com o EAN so prova unicidade com o indice
    // COMPLETO — paginacao sem erro e os EANs de TODOS os produtos ja carregados.
    // No aquecimento (ou apos falha de pagina) o 2o produto com o mesmo EAN ainda
    // nao esta la, e "um so" seria o produto errado com cara de certo. Indice
    // incompleto = "nao sei" (bipe/digite o SKU), nunca "e ele".
    const itens = Array.isArray(IDX_PROD.itens) ? IDX_PROD.itens : [];
    const completo = !!(IDX_PROD.ts && !IDX_PROD.erro && IDX_PROD.paginacaoCompleta === true && itens.length && itens.every((it) => !it.id || it.eansCarregados));
    if (completo) {
      const porEan = itens.filter((it) => it && ((Array.isArray(it.eans) && it.eans.includes(soDigitos)) || String(it.ean || '').replace(/\D/g, '') === soDigitos));
      if (porEan.length === 1) {
        const it = porEan[0];
        return res.json({ ok: true, encontrado: true, sku, via: 'indice_ean',
          produto: { id: it.id || null, nome: it.nome || '', codigo: it.sku || '', gtin: soDigitos } });
      }
      if (porEan.length > 1) {
        return res.json({ ok: true, encontrado: false, sku, ambiguo: true, via: 'indice_ean',
          motivo: `EAN ${soDigitos} esta em ${porEan.length} produtos no Bling: ` + porEan.slice(0, 5).map((it) => it.sku).join(', ') + ' — bipe/digite o SKU',
          candidatos: porEan.slice(0, 10).map((it) => ({ sku: it.sku, nome: it.nome })) });
      }
    } else {
      const feitos = itens.filter((it) => it && it.eansCarregados).length;
      indiceIncompleto = IDX_PROD.erro ? `o indice de produtos falhou (${IDX_PROD.erro})`
        : (IDX_PROD.ts && IDX_PROD.paginacaoCompleta !== true) ? `o indice de produtos esta TRUNCADO (teto de 40 paginas; ${itens.length} produtos lidos)`
          : `o indice de codigos de barras ainda esta carregando (${feitos} de ${itens.length} produtos)`;
      // b671 - indice sem condicao de responder: pergunta ao Mover-Pedidos (indice
      // EAN->produto da GOOD em disco, la) antes de dizer "nao sei" — a mesma ponte
      // que as instancias usam (lib/produto-por-ean-ponte).
      const rp = await require('./lib/produto-por-ean-ponte').produtoPorEanNoMoverPedidos('good', soDigitos);
      if (rp.ok) return res.json({ ok: true, encontrado: true, sku, via: rp.via, produto: rp.produto });
      indiceIncompleto += `; e o Mover-Pedidos: ${rp.motivo}`;
    }
  }
  // SKU: so match EXATO (o `?codigo=` do Bling e busca de parecidos; sem exato nao ha produto)
  const r = await buscarProdutoBlingPorSku(sku);
  if (!r.ok) return res.status(500).json(r);
  if (!r.produto) {
    const motivo = indiceIncompleto ? `${indiceIncompleto} — por enquanto bipe/digite o SKU`
      : (modoEan && pareceEan) ? `nenhum produto tem o EAN ${soDigitos} no indice e o Bling nao acha SKU igual a ele`
        : `o Bling nao tem produto com o codigo exato ${sku}` + (r.candidatos ? ` (${r.candidatos} parecido(s) ignorados)` : '');
    return res.json({ ok: true, encontrado: false, sku, motivo });
  }

  // EAN pode estar em VARIOS campos no Bling - licao do projeto Localizacao Estoque
  const p = r.produto;
  const ean = p.gtin
           || p.gtinEmbalagem
           || p.gtinTributario
           || p.gtinEan
           || p.ean
           || p.codigoBarras
           || p.tributacao?.gtin
           || p.tributacao?.ean
           || null;

  return res.json({
    ok: true,
    encontrado: true,
    sku,
    produto: {
      id: p.id,
      nome: p.nome,
      codigo: p.codigo,
      gtin: ean, // campo unificado
      // Debug - todos os campos possiveis
      _debug: {
        gtin: p.gtin,
        gtinEmbalagem: p.gtinEmbalagem,
        gtinTributario: p.gtinTributario,
        gtinEan: p.gtinEan,
        ean: p.ean,
        codigoBarras: p.codigoBarras,
        tributacao_gtin: p.tributacao?.gtin,
        tributacao_ean: p.tributacao?.ean,
      },
    },
  });
});

// b299 - idem (fatia 2)
app.get('/callback', (req, res) => {
  res.send(`<h2>Callback ML recebido</h2><p>code: ${escaparHtml(req.query.code || '(nenhum)')}</p>`);   // b707 (P1-02): texto, nao HTML
});

app.get('/bling/callback', (req, res) => {
  res.send(`<h2>Callback Bling recebido</h2><p>code: ${escaparHtml(req.query.code || '(nenhum)')}</p>`);   // b707 (P1-02): texto, nao HTML
});

// v3.19 - Reconexao do app Bling (troca o code por token com os escopos novos)
// Uso: /bling/setup?code=SEU_CODE  (o code expira em 1 minuto!)
app.get('/bling/setup', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const code = String(req.query.code || '').trim();
  if (!code) {
    return res.send('<h2>Falta o code</h2><p>Abra assim: <code>/bling/setup?code=SEU_CODE</code></p>');
  }
  try {
    const data = await trocarCodePorTokenBling(code);
    res.send(`
      <h2 style="color:#2e7d32;">✅ Bling reconectado com sucesso!</h2>
      <p><strong>Escopos ativos agora:</strong></p>
      <pre style="background:#f5f5f5;padding:12px;border-radius:8px;white-space:pre-wrap;">${escaparHtml(data.scope || '(nao informado)')}</pre>
      <p>Token salvo. Pode fechar esta aba.</p>
    `);
  } catch (e) {
    const detalhe = e.response?.data ? JSON.stringify(e.response.data, null, 2) : (e.message || String(e));
    res.send(`
      <h2 style="color:#c62828;">❌ Erro ao reconectar</h2>
      <pre style="background:#fff0f0;padding:12px;border-radius:8px;white-space:pre-wrap;">${escaparHtml(detalhe)}</pre>
      <p><strong>Dica:</strong> o code expira em <strong>1 minuto</strong>. Se demorou, gere um novo (cole o link de convite de novo) e refaça rapidinho.</p>
    `);
  }
});

// ============================================================
// v3.40 - EXAME DE SANGUE do token ML: chama /users/me (dispara o
// auto-refresh se preciso) e conta a verdade em 1 clique.
// b302 - /api/debug/ml-token foi pra lib/rotas-debug.js (fatia 4)

// v3.40 - Reconexao do app ML (espelho do /bling/setup)
// Uso: /ml/setup?code=SEU_CODE  (o code expira em ~1 minuto!)
app.get('/ml/setup', async (req, res) => {
  if (!adminOk(req)) return res.status(404).send('Not found'); // protegido: exige ?k=ADMIN_KEY
  const code = String(req.query.code || '').trim();
  if (!code) {
    return res.send('<h2>Falta o code</h2><p>Abra assim: <code>/ml/setup?code=SEU_CODE</code></p>');
  }
  try {
    const { clientId, clientSecret } = mlClient.getClientML();
    const r = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: 'https://good-devolucoes-x-marketplaces-x-nfsbling.onrender.com/callback',
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.access_token) {
      throw new Error(JSON.stringify(data, null, 2) || ('HTTP ' + r.status));
    }
    const persist = await mlClient.definirTokensML(data.access_token, data.refresh_token);
    res.send(`
      <h2 style="color:#2e7d32;">✅ Mercado Livre reconectado!</h2>
      <p><strong>User ID:</strong> ${escaparHtml(data.user_id || '?')} · <strong>Escopo:</strong> ${escaparHtml(data.scope || '?')}</p>
      <p><strong>Cofre (Render):</strong> ${persist.persistiu
        ? 'tokens salvos ✅ (sobrevivem a redeploy)'
        : '⚠️ NÃO persistiu (' + (persist.erro || 'RENDER_API_KEY/RENDER_SERVICE_ID ausentes?') + ') — tokens ativos só na memória: funcionam AGORA, mas o próximo deploy apaga. Reponha as 2 vars e refaça o setup.'}</p>
      <p>Teste bipando uma etiqueta ML.</p>
    `);
  } catch (e) {
    const detalhe = e.message || String(e);
    res.send(`
      <h2 style="color:#c62828;">❌ Erro ao reconectar o ML</h2>
      <pre style="background:#fff0f0;padding:12px;border-radius:8px;white-space:pre-wrap;">${escaparHtml(detalhe)}</pre>
      <p><strong>Dica:</strong> o code expira em ~1 minuto. Gere um novo (link de autorização) e refaça rapidinho.</p>
    `);
  }
});

// ============================================================
// FASE 3: AUTH (LOGIN ESTOQUISTA)
// ============================================================

// Login unificado (estoquista + admin)
// Se usuario == ADMIN_USER, recebe sessao com tipo='admin'

// ── O LIMITE DE SENHAS ERRADAS (26/12/2026): a peca e unica pras tres empresas — lib/login-freio.js (as contas, e de quem e a tentativa)
const loginFreio = require('./lib/login-freio');
const FREIO_LOGIN = loginFreio.criar();

// seg1.3 (P2 da 3a rodada) - loginNome e a identidade COMPLETA (sem corte):
// e ela que resolve a conta e decide privilegio.
function loginNome(usuario) {
  return String(usuario || '').trim().toLowerCase();
}
// seg1.4 (P1 da 4a rodada) - nome maior que isto nem e olhado: normalizar
// uma string de megabytes uma vez POR CONTA cadastrada travava o event loop
// de graca, e nenhum login real tem 100 caracteres.
const LOGIN_NOME_MAX = 100;
// seg1.4 (P1 da 4a rodada) - o de-para normalizado sai UMA vez, no boot,
// em vez de percorrer USERS a cada tentativa. Nomes que colidem depois de
// normalizar (ex.: "Diego" e "diego" cadastrados juntos) ficam de FORA:
// nesse caso so a digitacao exata resolve, e nenhuma conta herda a
// identidade - nem o privilegio - da outra.
const USERS_NORM = (() => {
  const mapa = new Map();
  const ambiguos = new Set();
  for (const u of Object.keys(USERS)) {
    const n = loginNome(u);
    if (mapa.has(n)) { ambiguos.add(n); continue; }
    mapa.set(n, u);
  }
  for (const n of ambiguos) {
    mapa.delete(n);
    console.warn(`[LOGIN] atencao: contas que so diferem por maiusculas ("${n}") — sera exigida a digitacao exata`);
  }
  return mapa;
})();

// o cookie da sessao: o mesmo no login e no passe do login unico
const opcoesDoCookieDaSessao = () => ({
  httpOnly: true,
  sameSite: 'lax',
  // v4.25 - em producao (Render, HTTPS) o cookie so trafega criptografado.
  // Em localhost fica desligado pra nao atrapalhar teste local.
  secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER,
  maxAge: sessaoMeiaNoite.maxAgeCookie(12 * 60 * 60 * 1000), // 31/10: ate a meia-noite (SP) ou 12h, o que vier primeiro
});

app.post('/api/auth/login', (req, res) => {
  const { usuario, senha } = req.body || {};
  if (!usuario || !senha) {
    return res.status(400).json({ ok: false, erro: 'Usuario ou senha faltando' });
  }
  // seg1.2 (P2 da review) - o USERS da GOOD e sensivel a maiusculas, mas a
  // chave do freio normaliza. Resolvendo a conta REAL antes, as duas coisas
  // passam a falar da mesma identidade (e "diego" entra na conta "Diego",
  // igual a AMB ja fazia) - e o nome gravado na sessao sai na grafia
  // CADASTRADA, nao como foi digitado.
  if (String(usuario).length > LOGIN_NOME_MAX) {
    return res.status(401).json({ ok: false, erro: 'Usuario ou senha invalidos' });
  }
  // exata primeiro; senao o de-para normalizado (sem ambiguas)
  const contaReal = Object.prototype.hasOwnProperty.call(USERS, usuario)
    ? usuario
    : (USERS_NORM.get(loginNome(usuario)) || null);
  const ip = loginFreio.ipDoCliente(req);
  const esperar = FREIO_LOGIN.espera(ip, contaReal);
  if (esperar) {
    return res.status(429).json({ ok: false, erro: `Muitas tentativas. Tente de novo em ${Math.ceil(esperar / 60)} min.` });
  }
  const senhaCorreta = contaReal ? USERS[contaReal] : null;
  if (!senhaCorreta || senhaCorreta !== senha) {
    FREIO_LOGIN.errou(ip, contaReal);
    return res.status(401).json({ ok: false, erro: 'Usuario ou senha invalidos' });
  }
  FREIO_LOGIN.acertou(ip, contaReal);

  // Define o tipo: admin se a conta == ADMIN_USER, senao estoquista
  // seg1.4 (P1 da 4a rodada) - privilegio exige igualdade EXATA com a conta
  // configurada como admin. Comparar normalizado permitiria que a conta
  // "Diego" recebesse admin quando o ADMIN_USER e "diego" (ou vice-versa).
  const tipo = (ADMIN_USER && contaReal === ADMIN_USER) ? 'admin' : 'estoquista';

  const token = novaSessao(contaReal, tipo);
  res.cookie('sessao', token, opcoesDoCookieDaSessao());
  console.log(`[LOGIN] ${contaReal} (${tipo})`);
  return res.json({ ok: true, usuario: contaReal, tipo });
});

// Logout
// b734 (P2-09): alem do Map e do cookie, o token assinado entra na lista de revogados — antes um token capturado
// (print, log, extensao) continuava entrando ate a meia-noite
app.post('/api/auth/logout', (req, res) => {
  const t = req.cookies?.sessao;
  if (t) sessoes.delete(t);
  // Codex #600: so revoga token com assinatura valida (cookie forjado so e limpo, nao ocupa memoria)
  if (t && validarSessaoAssinada(t)) sessoesRevogadasGOOD.revogarToken(t, dadosDaSessaoAssinada(t)?.e);
  res.clearCookie('sessao');
  return res.json({ ok: true });
});

// 27/12/2026 - O LOGIN UNICO DO ADMIN (lib/passe-admin.js): /entrar-em da o passe a quem e admin AQUI; /passe recebe o de outro sistema e so
// abre a sessao se a pessoa for o admin da lista DESTA empresa (USERS + ADMIN_USER). O funcionario segue no login de sempre.
const passeAdmin = require('./lib/passe-admin');
const PASSES_ADMIN = passeAdmin.criar();
const adminDaGood = (nome) => {
  const conta = passeAdmin.nomeNaLista(Object.keys(USERS), nome);
  return conta && USERS[conta] && ADMIN_USER && conta === ADMIN_USER ? conta : null;
};
app.get('/entrar-em', (req, res) => {
  const s = validarSessao(req.cookies?.sessao, 'admin');
  PASSES_ADMIN.ida(res, { de: 'devolucoes-good', para: req.query.para, admin: s ? adminDaGood(s.usuario) : null });
});
app.post('/passe', async (req, res) => {
  const r = PASSES_ADMIN.conferir(await passeAdmin.passeDoCorpo(req), 'devolucoes-good'), conta = r.ok ? adminDaGood(r.nome) : null;
  if (!conta) {
    console.warn('[PASSE] devolucoes-good: recusado - ' + (r.ok ? 'nao e admin aqui' : r.motivo));
    return PASSES_ADMIN.chegou(res, r.ok ? r.ir : '/');
  }
  res.cookie('sessao', novaSessao(conta, 'admin'), opcoesDoCookieDaSessao());
  console.log('[PASSE] ' + conta + ' entrou em devolucoes-good vindo de ' + r.de);
  return PASSES_ADMIN.chegou(res, r.ir);
});

// Quem sou eu (frontend usa pra validar sessao + saber se admin)
app.get('/api/auth/me', (req, res) => {
  const t = req.cookies?.sessao;
  const s = validarSessao(t);
  if (s) return res.json({ ok: true, usuario: s.usuario, tipo: s.tipo });
  return res.json({ ok: false });
});

// Middleware: requer sessao (qualquer tipo)
// v4.50 - SESSAO ASSINADA: sobrevive ao restart do servico.
// Antes as sessoes viviam so em memoria e cada deploy deslogava todo mundo.
// Agora o token carrega usuario/tipo/validade com uma assinatura HMAC.
// Os tokens antigos continuam aceitos enquanto o processo viver.
// b324 - ⚠️ P0 DA AUDITORIA: O SEGREDO NAO PODE TER PADRAO PUBLICO.
//
// O fallback era `'good-sem-segredo'` — uma string FIXA, que esta neste
// arquivo e no historico do git. Quem a le pode forjar um cookie e entrar
// como ADMIN, porque o payload assinado carrega o tipo do usuario.
//
// ⚠️ E o 2o fallback (`ADMIN_KEY`) tambem e ruim: amarra duas coisas que
// deveriam ser rotacionadas em momentos diferentes, e a ADMIN_KEY ja vazou
// em logs (o proprio /health avisa isso).
//
// Agora: sem `SESSION_SECRET`, o processo NAO SOBE em producao. Falhar no
// boot e barulhento; cair num padrao e silencioso — e o silencioso e o que
// deixa a porta aberta por meses.
//
// 📌 Em teste/dev, gero um segredo ALEATORIO por processo: nao trava o
// desenvolvimento e, por ser aleatorio, nao vira uma chave conhecida.
let _SEGREDO_MEM = null;
function _segredoSessao() {
  // b327 - ⚠️ O NOME DA VARIAVEL E `ADMIN_SESSION_SECRET`.
  //
  // [stated 13/09] "vou fazer uma palavra chamada ADMIN_SESSION_SECRET"
  //
  // Aceito os DOIS nomes, com o dele primeiro. Motivo: se o codigo ler um
  // nome e o Render tiver outro, o deploy cai — e o erro ("segredo ausente")
  // nao diz que o problema e o NOME, so que falta. Aceitar ambos elimina
  // essa classe de engano.
  const doAmbiente = String(
    process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET || '').trim();
  if (doAmbiente.length >= 16) return doAmbiente;

  if (process.env.NODE_ENV === 'production') {
    // ⚠️ nao ha fallback seguro em producao: derrubo com mensagem clara
    console.error('[BOOT] FATAL: ADMIN_SESSION_SECRET ausente ou curto (min 16 chars).');
    console.error('[BOOT] Defina ADMIN_SESSION_SECRET no Render (Generate gera um bom valor).');
    console.error('[BOOT] ⚠️ NAO reaproveite a ADMIN_KEY: ela ja vazou em logs.');
    process.exit(1);
  }

  if (!_SEGREDO_MEM) {
    _SEGREDO_MEM = crypto.randomBytes(32).toString('hex');
    console.warn('[BOOT] ADMIN_SESSION_SECRET ausente — usando segredo ALEATORIO desta '
      + 'execucao (so fora de producao). As sessoes caem a cada reinicio.');
  }
  return _SEGREDO_MEM;
}
function _assinar(p) {
  return crypto.createHmac('sha256', _segredoSessao()).update(p).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function novaSessaoAssinada(usuario, tipo, validadeMs) {
  // 31/10: acaba na MEIA-NOITE de Sao Paulo ou nas 12 h, o que vier primeiro; `c` guarda a hora do login
  const criado = Date.now();
  const payload = JSON.stringify({ u: usuario, t: tipo, e: sessaoMeiaNoite.expiraEm(criado, validadeMs || 12 * 60 * 60 * 1000), c: criado });
  const p = Buffer.from(payload).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return p + '.' + _assinar(p);
}
function validarSessaoAssinada(token) {
  if (!token || !token.includes('.')) return null;
  const partes = token.split('.');
  if (partes.length !== 2) return null;   // Codex #600: `.algo` a mais nao pode escapar do hash da revogacao
  const [p, assin] = partes;
  if (!p || !assin) return null;
  let esperada;
  try { esperada = _assinar(p); } catch (e) { return null; }
  if (esperada.length !== assin.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(assin))) return null;
    const d = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    if (!d || !d.u) return null;
    if (d.e && Date.now() > d.e) return null;
    // 31/10: passou da meia-noite desde o login -> acabou. Token de antes deste deploy nao traz `c`: a hora do login
    // e a expiracao antiga menos as 12 h de entao.
    const criadoTok = d.c || (d.e ? d.e - 12 * 60 * 60 * 1000 : 0);
    if (criadoTok && sessaoMeiaNoite.venceu(criadoTok, 12 * 60 * 60 * 1000)) return null;
    if (sessoesRevogadasGOOD.revogado(token, { usuario: d.u, criado: criadoTok })) return null;   // b734 (P2-09)
    // 26/12/2026: quem saiu da lista (USERS) perde o acesso na hora, e quem deixou de ser o admin perde o de admin - antes
    // a sessao assinada valia ate a meia-noite
    // (a lista vazia - a variavel sumiu - nao derruba quem esta trabalhando: a sessao dela cai na meia-noite)
    if (Object.keys(USERS).length > 0) {
      if (!Object.prototype.hasOwnProperty.call(USERS, d.u)) return null;
      if (d.t === 'admin' && d.u !== ADMIN_USER) return null;   // (Codex #737) tambem quando ficou sem admin nenhum
    }
    return { usuario: d.u, tipo: d.t };
  } catch (e) { return null; }
}
function dadosDaSessaoAssinada(token) {   // b734: so o payload (sem validar) — pra saber ate quando guardar a revogacao
  try { return JSON.parse(Buffer.from(String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); } catch (e) { return null; }
}

function requerLogin(req, res, next) {
  const token = req.cookies?.sessao;
  const sessao = validarSessao(token);
  if (!sessao) {
    return res.status(401).json({ ok: false, erro: 'Sessao invalida ou expirada' });
  }
  req.usuario = sessao.usuario;
  req.tipoUsuario = sessao.tipo;
  next();
}

// Middleware: requer sessao admin
function requerAdmin(req, res, next) {
  const token = req.cookies?.sessao;
  const sessao = validarSessao(token, 'admin');
  if (!sessao) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ ok: false, erro: 'Acesso restrito a admin' });
    }
    // Redireciona pro login (tela principal)
    return res.redirect('/');
  }
  req.usuario = sessao.usuario;
  next();
}

// Alias antigo pra compatibilidade
const requerEstoquista = requerLogin;

// ============================================================
// FASE 3: TRIAGEM - INCLUIR ESTOQUE / REPORTAR PROBLEMA
// ============================================================

// Verificar se shipment_id ja foi triado
app.get('/api/triagem/status/:shipmentId', requerEstoquista, async (req, res) => {
  if (!supabase) {
    return res.json({ ok: false, erro: 'Supabase nao configurado' });
  }
  const ident = String(req.params.shipmentId || '').trim();
  if (!ident) {
    return res.status(400).json({ ok: false, erro: 'identificador obrigatorio' });
  }
  // v3.49 - vendas de outros marketplaces (Magalu, Amazon...) chegam pela
  // chave da DANFE e NAO tem shipment_id. Se o identificador for uma chave
  // de 44 digitos, procura por nf_chave; senao, por shipment_id (ML/Shopee).
  // v3.64 - a MESMA devolucao pode ter sido gravada por identificadores
  // diferentes (chave da NF num bipe, protocolo Magalu noutro). A checagem
  // aceita um segundo id via ?tambem= e busca por OR nas duas colunas.
  // b166.1 - aceita VARIOS ?tambem= (o front agora manda todas as portas:
  // shipment, pedido, chave, numero da NF, rastreio). Express entrega
  // repetidos como array; um valor so vem como string.
  const brutos = req.query.tambem;
  const lista = Array.isArray(brutos) ? brutos : (brutos ? [brutos] : []);
  const ids = [ident];
  for (const t of lista) {
    const v = String(t || '').trim();
    if (v && !ids.includes(v)) ids.push(v);
  }
  const ors = [];
  for (const idv of ids) {
    const seguro = idv.replace(/[",()]/g, '');
    ors.push(`shipment_id.eq.${seguro}`);
    // b166.1 - as mesmas portas da AMB. O front manda todas agora, e um
    // registro gravado so pelo pedido, pelo numero da NF ou pelo rastreio
    // dos Correios passava batido — dava pra triar de novo sem aviso.
    ors.push(`order_id.eq.${seguro}`);
    // b167 - o PACK amarra IDA e VOLTA da mesma venda (ver comentario da AMB)
    ors.push(`pack_id.eq.${seguro}`);
    ors.push(`nf_numero.eq.${seguro}`);
    if (/^\d{44}$/.test(seguro)) ors.push(`nf_chave.eq.${seguro}`);
  }
  try {
    const { data, error } = await supabase
      .from('devolucoes')
      // b166.2 - funcionario entra no select: a tela usa esse campo pra dizer
      // QUEM triou. Sem ele, mostrava 'Por ?' mesmo com o nome no banco.
      .select('id, created_at, tipo, status, problema_descricao, problema_fotos, data_concluido, nf_numero, produto_qtd, funcionario')
      .or(ors.join(','))
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ ok: false, erro: error.message });
    }
    return res.json({ ok: true, registros: data || [], ids_buscados: ids });
  } catch (err) {
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

// Caminho APROVAR (INCLUIR ESTOQUE)
// v4.59 - ENRIQUECIMENTO EM SEGUNDO PLANO
//
// Faz, DEPOIS de responder ao estoquista, o que antes travava o salvamento:
// descobre o numero do pedido no Bling e os itens da NF, e completa o
// registro. Se falhar, o registro continua valido -- os dois campos sao de
// conveniencia, nao de operacao (o proprio codigo antigo ja salvava sem eles
// quando estourava o tempo).
//
// Roda uma vez por registro, sem fila e sem retry: se nao vier agora, vem na
// proxima vez que alguem abrir o card ou pelo botao de gerar NF, que resolvem
// pelo mesmo caminho.
// Dispara o enriquecimento SEM segurar a resposta. O catch existe pra que
// uma falha aqui nunca vire promessa sem dono e derrube o processo.
function agendarEnriquecimento(registroId, dados) {
  setImmediate(() => {
    enriquecerTriagem(registroId, dados).catch((e) =>
      console.warn('[TRIAGEM] enriquecimento em background falhou:', e.message || e));
  });
}

// b462 (achado do Codex, 01/10): a busca identifica o marketplace e o
// payload agora o manda — mas a GOOD nunca gravou essa coluna, e eu NAO
// SEI se a tabela raiz `devolucoes` a tem (as _amb/_girassol tem). Por
// isso vai num update SEPARADO, com erro proprio: se a coluna nao existir,
// so ESTE falha, com aviso claro — o insert e o patch principal (pedido,
// NF, itens) nunca dependem dele. Por no insert, sem saber, quebraria toda
// triagem da GOOD. Roda ANTES das buscas lentas no Bling (o dado ja e
// conhecido) e tambem na rota do consertado, que nao enriquece.
// 31/10: o canal pelo FORMATO do numero do pedido (detector da casa). So responde com confianca alta ou media;
// senao null — marketplace errado e pior que vazio. b649: as duas funcoes moraram aqui ate o b648; foram para
// lib/marketplace-exibido.js (logica identica) para a lista e o RELATORIO usarem a mesma regra.
const { marketplacePeloPedido, corrigirMarketplaceExibido } = require('./lib/marketplace-exibido');
async function gravarMarketplaceTriagem(registroId, dados) {
  if (!supabase || !registroId || !dados) return;
  // 31/10: bipe pela CHAVE DA NF nao traz o marketplace — o registro ficava no padrao 'mercadolivre' (pedido Amazon
  // 702-..., Magalu 15..., TikTok 58... contados como ML no relatorio e com link pro ML no card). O numero do pedido
  // diz o canal: usa o detector da casa (marketplace-AMB) quando a confianca e alta ou media.
  const mktTriagem = dados.marketplace || marketplacePeloPedido(dados.order_id);
  if (!mktTriagem) return;
  try {
    const { error } = await supabase.from('devolucoes').update({ marketplace: String(mktTriagem) }).eq('id', registroId);
    if (error) console.warn(`[TRIAGEM] marketplace nao gravou (a tabela devolucoes tem a coluna? rode: alter table devolucoes add column if not exists marketplace text): ${error.message}`);
  } catch (e) { console.warn('[TRIAGEM] marketplace falhou:', e.message || e); }
}

async function enriquecerTriagem(registroId, dados) {
  if (!supabase || !registroId) return;
  await gravarMarketplaceTriagem(registroId, dados);
  const patch = {};

  try {
    if (dados.order_id) {
      const r = await Promise.race([
        buscarPedidoBlingPorNumeroLoja(String(dados.order_id), dados.nf_data_emissao || null, { maxPaginas: 12 }),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, timeout: true }), 25000)),
      ]);
      if (r?.ok && r.match?.numero) patch.pedido_bling_numero = String(r.match.numero);
    }
  } catch (e) { /* cosmetico: segue */ }

  try {
    let idBling = dados.nf_id_bling || null;
    if (!idBling && dados.nf_chave && dados.nf_numero) {
      try { idBling = await resolverIdNFPorChave(dados.nf_numero, dados.nf_chave); } catch (e) { idBling = null; }
    }
    if (idBling) {
      patch.nf_id_bling = String(idBling);
      const rIt = await buscarNFePorId(String(idBling));
      const itens = (rIt.ok && rIt.data?.data) ? mapItensNF(rIt.data.data) : null;
      if (itens) patch.nf_itens = itens;
    }
  } catch (e) { /* idem */ }

  if (!Object.keys(patch).length) return;
  try {
    const { error } = await supabase.from('devolucoes').update(patch).eq('id', registroId);
    if (error) console.warn('[TRIAGEM] enriquecimento nao gravou:', error.message);
    else console.log(`[TRIAGEM] enriquecido ${registroId}: ${Object.keys(patch).join(', ')}`);
  } catch (e) {
    console.warn('[TRIAGEM] enriquecimento falhou:', e.message || e);
  }
}

app.post('/api/triagem/aprovar', requerEstoquista, exigirFotosValidas, async (req, res) => {
  {
    const pend = await recadoPendente(req.body?.dados || req.body);
    if (pend) return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.lista, erro: (pend.varios > 1 ? pend.varios + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': leia e clique em "OK, ciente" em cada um antes de triar. ("' + String(pend.texto).slice(0, 160) + '")' });
  }
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  const dados = req.body || {};
  // b459 - sem origem (pedido/rastreio/NF) nao aprova — ver lib/triagem-tem-origem
  {
    const origem = require('./lib/triagem-tem-origem').conferirOrigem(dados.dados || dados);
    if (!origem.ok) return res.status(origem.status).json({ ok: false, erro: origem.erro, sem_origem: true });
  }

  // v3.62.1 - vendas sem shipment (Magalu, chave DANFE, numero da NF) sao
  // identificadas pela nf_chave. A validacao aceita qualquer um dos dois -
  // era so o insert que aceitava (v3.49), a validacao ficou pra tras e
  // barrava o CONFIRMAR com "shipment_id obrigatorio".
  if (!dados.shipment_id && !dados.nf_chave && !dados.magalu_protocolo) {
    return res.status(400).json({ ok: false, erro: 'shipment_id, nf_chave ou magalu_protocolo obrigatorio' });
  }

  // v3.17.0 - Validacoes especificas pra devolucao parcial
  const ehParcial = !!dados.eh_parcial;
  const fotosParcial = Array.isArray(dados.fotos_parcial) ? dados.fotos_parcial : [];
  if (ehParcial) {
    if (fotosParcial.length < 6) {
      return res.status(400).json({
        ok: false,
        erro: `Devolucao parcial requer no minimo 6 fotos (recebido: ${fotosParcial.length})`,
      });
    }
  }

  // b512 - o de-para pode consultar o banco: resolve ANTES da checagem de duplicata (sem await entre ela e o insert)
  const skuGravar = await skuAtualGOOD(dados.produto_sku);

  // Bloqueia duplicata - exceto se cliente passar forcar=true (re-triagem proposital)
  if (!dados.forcar) {
    const { data: existentes, error: errBusca } = await supabase
      .from('devolucoes')
      .select('id, created_at, tipo, status, problema_descricao')
      .eq('shipment_id', String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || '')) // v3.64: mesmo identificador que o insert grava
      .limit(1);
    if (errBusca) {
      console.error('[TRIAGEM] Erro busca duplicata:', errBusca);
    } else if (existentes && existentes.length > 0) {
      return res.status(409).json({
        ok: false,
        erro: 'duplicata',
        mensagem: 'Esta devolucao ja foi triada antes',
        registro_existente: existentes[0],
      });
    }
  }

  try {
    // v4.59 - GRAVA PRIMEIRO, ENRIQUECE DEPOIS.
    //
    // Ate aqui a rota fazia DUAS consultas ao Bling ANTES de gravar: o
    // numero do pedido (varrendo ate 12 paginas, teto de 20s) e os itens da
    // NF. O estoquista ficava olhando "Salvando..." o tempo todo -- e o
    // proprio codigo ja admitia que o numero do pedido e cosmetico, porque
    // no timeout salvava sem ele.
    //
    // Pior que a espera: ela abria uma janela de CORRIDA. A checagem de
    // duplicata roda ANTES, e a gravacao SO DEPOIS das consultas; nesses
    // segundos, uma segunda requisicao (recarregar a pagina, rede do celular
    // reenviando) passava pela checagem tambem, porque a primeira ainda nao
    // tinha gravado. Foi o que gerou a triagem em dobro de 29/08 -- dois
    // registros com o MESMO shipment, com 2 minutos de diferenca.
    //
    // Agora o insert acontece de imediato e o resto chega depois, em
    // segundo plano. Nenhuma triagem depende mais de o Bling estar rapido
    // (ou no ar) pra ser salva.
    const idBlingAprovar = dados.nf_id_bling || null;
    const pedidoBlingNumero = null;   // preenchido pelo enriquecimento
    const nfItens = null;             // idem

    // v3.17.0 - monta descricao do registro
    let descricaoRegistro;
    if (ehParcial) {
      const obs = (dados.observacao_parcial || '').trim();
      descricaoRegistro = `[DEVOLUCAO PARCIAL por ${req.usuario}] Recebido: ${dados.produto_qtd} de ${dados.produto_qtd_original || '?'} unidades.${obs ? ' OBS: ' + obs : ''}`;
    } else if (dados.bipagem_forcada) {
      descricaoRegistro = `Aprovado por ${req.usuario} [BIPAGEM FORCADA] OBS: ${dados.bipagem_observacao}`;
    } else {
      descricaoRegistro = `Aprovado por ${req.usuario} [bipagem OK]`;
    }

    const { data, error } = await supabase
      .from('devolucoes')
      .insert([{
        shipment_id: String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || ''), // v3.64: identificador em cascata (shipment > chave NF > protocolo Magalu)
        order_id: dados.order_id ? String(dados.order_id) : null,
        pack_id: dados.pack_id ? String(dados.pack_id) : null,
        buyer_id: dados.buyer_id ? String(dados.buyer_id) : null,
        buyer_nome: dados.buyer_nome || null,
        buyer_nickname: dados.buyer_nickname || null,
        pedido_bling_numero: pedidoBlingNumero,
        produto_titulo: dados.produto_titulo || null,
        produto_mlb: dados.produto_mlb || null,
        produto_sku: skuGravar || null,   // b512: de-para (produto renomeado no Bling)
        produto_qtd: dados.produto_qtd || null,
        // v4.77 - a lista do que REALMENTE voltou, quando a bipagem
        // registrou. O produto_sku sozinho descreve a NOTA em caso
        // multi-item, nao a devolucao.
        itens_devolvidos: dados.itens_devolvidos || null,
        produto_valor_unit: dados.produto_valor_unit || null,
        nf_numero: dados.nf_numero || null,
        nf_serie: dados.nf_serie || null,
        nf_chave: dados.nf_chave || null,
        nf_valor: dados.nf_valor || null,
        nf_data_emissao: dados.nf_data_emissao || null,
        nf_id_bling: idBlingAprovar || null,
        nf_link_danfe: dados.nf_link_danfe || null,
        nf_itens: nfItens,
        tipo: 'aprovado',
        status: 'pendente',
        funcionario: req.usuario,
        problema_descricao: (dados.forcar ? '[RE-BIPE] ' : '') + descricaoRegistro,
        // v3.17.0 - se for parcial, salva as fotos no mesmo campo das fotos de problema
        problema_fotos: ehParcial ? fotosParcial : null,
      }])
      .select()
      .single();

    if (error) {
      // v4.59 - 23505 = violacao de unicidade. Com o indice unico em
      // shipment_id (docs/INDICE-UNICO-TRIAGEM.md), a corrida que escapa da
      // checagem la em cima morre AQUI -- no banco, o unico lugar onde duas
      // requisicoes simultaneas nao conseguem se enganar. O estoquista ve a
      // mensagem de sempre, nao um erro cru.
      if (error.code === '23505') {
        console.warn(`[TRIAGEM] duplicata barrada pelo banco: shipment=${dados.shipment_id}`);
        return res.status(409).json({ ok: false, erro: 'duplicata', mensagem: 'Esta devolucao ja foi triada antes' });
      }
      console.error('[TRIAGEM] Erro Supabase:', error);
      return res.status(500).json({ ok: false, erro: error.message });
    }

    // v3.17.0 - Aplica tag automatica "Devolucao Parcial"
    if (ehParcial) {
      try {
        // Busca tag (cria se nao existir)
        let tagId = null;
        const { data: tagsExistentes } = await supabase
          .from('tags')
          .select('id, nome')
          .eq('nome', 'Devolucao Parcial')
          .limit(1);
        if (tagsExistentes && tagsExistentes.length > 0) {
          tagId = tagsExistentes[0].id;
        } else {
          const { data: novaTag } = await supabase
            .from('tags')
            .insert([{ nome: 'Devolucao Parcial', cor: '#f57c00' }])
            .select()
            .single();
          tagId = novaTag?.id;
        }
        // Vincula a tag a essa devolucao
        if (tagId) {
          await supabase
            .from('devolucao_tags')
            .insert([{ devolucao_id: data.id, tag_id: tagId }]);
        }
      } catch (e) {
        console.warn('[TRIAGEM] Erro ao aplicar tag Parcial (nao critico):', e.message);
      }
    }

    const flagLog = ehParcial ? '[PARCIAL]' : (dados.bipagem_forcada ? '[FORCADO]' : '');
    console.log(`[TRIAGEM] APROVADO por ${req.usuario}: shipment=${dados.shipment_id} NF=${dados.nf_numero} ${flagLog}`);
    agendarEnriquecimento(data.id, dados);
    // v3.17.0 - NAO dispara email pra parcial (Diego pediu)
    return res.json({ ok: true, id: data.id, registro: data, eh_parcial: ehParcial });
  } catch (err) {
    console.error('[TRIAGEM] Erro:', err);
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

// Upload de uma foto pro Supabase Storage
// Retorna URL publica pra frontend acumular ate ter as 6+ fotos
app.post('/api/triagem/upload-foto', requerEstoquista, upload.single('foto'), uploadFoto.tratarErroDeUpload, async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  if (!req.file) {
    return res.status(400).json({ ok: false, erro: 'Foto nao enviada' });
  }

  // b711 (P1-10) - o conteudo manda: tipo pelos primeiros bytes (nao pelo mimetype/nome que o cliente declarou)
  const tipoReal = uploadFoto.tipoDaImagem(req.file.buffer);
  if (!tipoReal) return res.status(400).json({ ok: false, erro: 'o arquivo nao e uma imagem (JPEG, PNG, WebP ou GIF)' });
  const ext = uploadFoto.EXTENSAO[tipoReal];
  const ts = Date.now();
  const random = crypto.randomBytes(4).toString('hex');
  const filename = `${nomeDePastaSeguro(req.usuario)}/${ts}-${random}.${ext}`;   // b706 (Codex #577): pasta so com caracteres de URL

  try {
    const { error } = await supabase.storage
      .from('fotos-problema')
      .upload(filename, req.file.buffer, {
        contentType: tipoReal,   // b711: o tipo conferido, nao o declarado
        upsert: false,
      });

    if (error) {
      console.error('[UPLOAD] Erro:', error);
      return res.status(500).json({ ok: false, erro: error.message });
    }

    const { data: pub } = supabase.storage
      .from('fotos-problema')
      .getPublicUrl(filename);

    console.log(`[UPLOAD] ${req.usuario}: ${filename} (${(req.file.size / 1024).toFixed(0)}KB)`);
    return res.json({ ok: true, url: pub.publicUrl, filename });
  } catch (err) {
    console.error('[UPLOAD] Erro:', err);
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

// Caminho PROBLEMA - registra com fotos ja uploadadas + manda email
app.post('/api/triagem/problema', requerEstoquista, exigirFotosValidas, async (req, res) => {
  {
    // v4.09 - localizacao obrigatoria (o produto vai ficar guardado em algum
    // lugar; sem isso ninguem acha depois). Nao se aplica ao fluxo de conserto,
    // que tem rota propria e manda o item pro estoque.
    const dloc = String((req.body && (req.body.localizacao || (req.body.dados && req.body.dados.localizacao))) || '').trim();
    if (!dloc) return res.status(400).json({ ok: false, erro: 'Informe ONDE VAI GUARDAR o produto com defeito' });
  }
  {
    const pend = await recadoPendente(req.body?.dados || req.body);
    if (pend) return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.lista, erro: (pend.varios > 1 ? pend.varios + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': leia e clique em "OK, ciente" em cada um antes de triar. ("' + String(pend.texto).slice(0, 160) + '")' });
  }
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  const dados = req.body || {};

  // v3.62.1 - vendas sem shipment (Magalu, chave DANFE, numero da NF) sao
  // identificadas pela nf_chave. A validacao aceita qualquer um dos dois -
  // era so o insert que aceitava (v3.49), a validacao ficou pra tras e
  // barrava o CONFIRMAR com "shipment_id obrigatorio".
  if (!dados.shipment_id && !dados.nf_chave && !dados.magalu_protocolo) {
    return res.status(400).json({ ok: false, erro: 'shipment_id, nf_chave ou magalu_protocolo obrigatorio' });
  }
  const fotos = Array.isArray(dados.fotos) ? dados.fotos : [];
  if (fotos.length < 6) {
    // b778 (pedido do dono 21/11): o ADMIN pode reportar problema SEM as 6 fotos, marcando "Sem fotos" na tela.
    // So com a sessao de admin — o estoquista que mandar sem_fotos leva 403 (a regra dele continua 6 fotos).
    const pedeSemFotos = dados.sem_fotos === true;
    if (pedeSemFotos && !adminOk(req)) return res.status(403).json({ ok: false, erro: 'reportar problema sem fotos e so pro admin' });
    if (!pedeSemFotos) return res.status(400).json({ ok: false, erro: `Minimo 6 fotos obrigatorias (recebido: ${fotos.length})` });
  }

  // b512 - de-para resolvido ANTES da checagem de duplicata (sem await entre ela e o insert)
  const skuGravar = await skuAtualGOOD(dados.produto_sku);

  // Bloqueia duplicata
  if (!dados.forcar) {
    const { data: existentes, error: errBusca } = await supabase
      .from('devolucoes')
      .select('id, created_at, tipo, status, problema_descricao')
      .eq('shipment_id', String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || '')) // v3.64: mesmo identificador que o insert grava
      .limit(1);
    if (errBusca) {
      console.error('[TRIAGEM] Erro busca duplicata:', errBusca);
    } else if (existentes && existentes.length > 0) {
      return res.status(409).json({
        ok: false,
        erro: 'duplicata',
        mensagem: 'Esta devolucao ja foi triada antes',
        registro_existente: existentes[0],
      });
    }
  }

  try {
    // v4.59 - grava primeiro, enriquece depois (igual ao /aprovar). Aqui era
    // ainda pior: 50 paginas e SEM teto de tempo, entao o "Salvando..." podia
    // ficar preso indefinidamente. E essa espera era tambem a janela em que
    // uma segunda requisicao passava pela checagem de duplicata.
    const pedidoBlingNumero = null;   // preenchido pelo enriquecimento

    const { data, error } = await supabase
      .from('devolucoes')
      .insert([{
        shipment_id: String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || ''), // v3.64: identificador em cascata (shipment > chave NF > protocolo Magalu)
        order_id: dados.order_id ? String(dados.order_id) : null,
        pack_id: dados.pack_id ? String(dados.pack_id) : null,
        buyer_id: dados.buyer_id ? String(dados.buyer_id) : null,
        buyer_nome: dados.buyer_nome || null,
        buyer_nickname: dados.buyer_nickname || null,
        pedido_bling_numero: pedidoBlingNumero,
        produto_titulo: dados.produto_titulo || null,
        produto_mlb: dados.produto_mlb || null,
        produto_sku: skuGravar || null,   // b512: de-para (produto renomeado no Bling)
        produto_qtd: dados.produto_qtd || null,
        // v4.77 - a lista do que REALMENTE voltou, quando a bipagem
        // registrou. O produto_sku sozinho descreve a NOTA em caso
        // multi-item, nao a devolucao.
        itens_devolvidos: dados.itens_devolvidos || null,
        produto_valor_unit: dados.produto_valor_unit || null,
        nf_numero: dados.nf_numero || null,
        nf_serie: dados.nf_serie || null,
        nf_chave: dados.nf_chave || null,
        nf_valor: dados.nf_valor || null,
        nf_data_emissao: dados.nf_data_emissao || null,
        nf_id_bling: dados.nf_id_bling || null,
        nf_link_danfe: dados.nf_link_danfe || null,
        tipo: 'problema',
        status: 'pendente',
        funcionario: req.usuario,
        problema_descricao: ((dados.forcar ? '[RE-BIPE] ' : '') + `[Reportado por ${req.usuario}] ${dados.descricao || ''}`).trim(),
        problema_fotos: fotos,
        localizacao: dados.localizacao || null,
        defeito_qtd: dados.defeito_qtd || null,
      }])
      .select()
      .single();

    if (error) {
      // v4.59 - 23505 = violacao de unicidade. Com o indice unico em
      // shipment_id (docs/INDICE-UNICO-TRIAGEM.md), a corrida que escapa da
      // checagem la em cima morre AQUI -- no banco, o unico lugar onde duas
      // requisicoes simultaneas nao conseguem se enganar. O estoquista ve a
      // mensagem de sempre, nao um erro cru.
      if (error.code === '23505') {
        console.warn(`[TRIAGEM] duplicata barrada pelo banco: shipment=${dados.shipment_id}`);
        return res.status(409).json({ ok: false, erro: 'duplicata', mensagem: 'Esta devolucao ja foi triada antes' });
      }
      console.error('[TRIAGEM] Erro Supabase:', error);
      return res.status(500).json({ ok: false, erro: error.message });
    }

    console.log(`[TRIAGEM] PROBLEMA por ${req.usuario}: shipment=${dados.shipment_id} fotos=${fotos.length}`);

    // Enviar email (nao bloqueia a resposta)
    if (mailer && EMAIL_TO) {
      enviarEmailProblema(data, fotos, req.usuario)
        .then(() => console.log(`[EMAIL] enviado pra ${EMAIL_TO}`))
        .catch(err => console.error('[EMAIL] Erro:', err.message));
    } else {
      console.warn('[EMAIL] Mailer nao configurado, pulando envio');
    }

    agendarEnriquecimento(data.id, dados);   // v4.59 - depois de responder
    return res.json({ ok: true, id: data.id, registro: data });
  } catch (err) {
    console.error('[TRIAGEM] Erro:', err);
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

// ============================================================
// 13/12 (Norte do Codex · passo 06) - PECAS BOAS E COM DEFEITO NA MESMA TRIAGEM (lib/triagem-dividida.js)
// Voltam 3, 1 com defeito: o modal do Problema pergunta quantas estao BOAS e esta rota grava os DOIS registros numa
// chamada so — o "problema" (so o defeito, com fotos e local) e o "aprovado" (so as boas) —, ligados por
// `grupo_triagem`. Os dois num INSERT so (os dois ou nenhum); a mesma chave no reenvio devolve o que ja gravou (antes
// da checagem de duplicata: o irmao do mesmo grupo nao e "triagem duplicada"). Sem a coluna (o SQL
// sql/2026-12-13-grupo-triagem.sql nao rodou): 503 e nada gravado — a tela nem oferece (ve o /disponivel).
// As mesmas portas do /problema (local, recado, 6 fotos ou admin sem fotos) e do /aprovar (origem), porque grava os dois.
// ============================================================
const TRIAGEM_DIVIDIDA = require('./lib/triagem-dividida');
const umaVezPorGrupoGood = TRIAGEM_DIVIDIDA.umaVezPorChave();
const divisaoDisponivelGood = TRIAGEM_DIVIDIDA.sondaDaColuna(() => supabase.from('devolucoes').select('id, grupo_triagem').limit(1));
app.get('/api/triagem/dividida/disponivel', requerEstoquista, async (req, res) => {
  if (!supabase) return res.json({ ok: true, disponivel: false, motivo: 'Supabase nao configurado' });
  return res.json(Object.assign({ ok: true }, await divisaoDisponivelGood()));
});
// 22/12/2026 (auditoria do Codex A304) - o reenvio da mesma chave: identico e completo → os mesmos ids; faltando parte ou
// com outras quantidades → 409, nada gravado (lib/triagem-dividida.js › conferirGravado)
function respostaDoGrupoGravadoGood(linhas, div, chave) {
  const conf = TRIAGEM_DIVIDIDA.conferirGravado(linhas, div, require('./lib/defeito-excluido').marcadoExcluido);
  if (conf.situacao !== 'identico') return { status: 409, corpo: Object.assign({ grupo_triagem: chave }, TRIAGEM_DIVIDIDA.recusaDoReenvio(conf, linhas)) };
  const p = conf.problemas[0] || {}, a = conf.aprovado || {};
  return { status: 200, corpo: { ok: true, ja_gravado: true, grupo_triagem: chave, id: p.id || null, problema: { id: p.id || null }, problemas: conf.problemas.map((x) => ({ id: x.id })), aprovado: { id: a.id || null } } };
}
app.post('/api/triagem/dividida', requerEstoquista, exigirFotosValidas, async (req, res) => {
  const dados = req.body || {};
  if (!String(dados.localizacao || '').trim()) return res.status(400).json({ ok: false, erro: 'Informe ONDE VAI GUARDAR o produto com defeito' });
  {
    const pend = await recadoPendente(dados);
    if (pend) return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.lista, erro: (pend.varios > 1 ? pend.varios + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': leia e clique em "OK, ciente" em cada um antes de triar. ("' + String(pend.texto).slice(0, 160) + '")' });
  }
  if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  {
    const origem = require('./lib/triagem-tem-origem').conferirOrigem(dados);   // as boas sao um "aprovado" (b459)
    if (!origem.ok) return res.status(origem.status).json({ ok: false, erro: origem.erro, sem_origem: true });
  }
  if (!dados.shipment_id && !dados.nf_chave && !dados.magalu_protocolo) {
    return res.status(400).json({ ok: false, erro: 'shipment_id, nf_chave ou magalu_protocolo obrigatorio' });
  }
  const fotos = Array.isArray(dados.fotos) ? dados.fotos : [];
  if (fotos.length < 6) {
    if (dados.sem_fotos === true && !adminOk(req)) return res.status(403).json({ ok: false, erro: 'reportar problema sem fotos e so pro admin' });
    if (dados.sem_fotos !== true) return res.status(400).json({ ok: false, erro: `Minimo 6 fotos obrigatorias (recebido: ${fotos.length})` });
  }
  const chave = TRIAGEM_DIVIDIDA.chaveDoGrupo(dados.grupo_triagem);
  if (!chave) return res.status(400).json({ ok: false, erro: 'grupo_triagem ausente ou invalido' });
  const div = TRIAGEM_DIVIDIDA.dividirItens(dados.itens_devolvidos);
  if (!div.ok) return res.status(div.status).json({ ok: false, erro: div.erro });
  // 17/12/2026 (auditoria do Codex A302; o dono: "Uma ficha por produto"): UM registro de problema por produto com defeito
  const grupo = TRIAGEM_DIVIDIDA.montarGrupo(dados, div);
  const par = { problema: grupo.problemas[0].dados, aprovado: grupo.aprovado };
  const shipment = String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || '');   // v3.64: o mesmo das outras rotas

  const r = await umaVezPorGrupoGood(chave, async () => {
   try {
    // 1. a mesma chave: a resposta do 1o envio se perdeu — devolve o que ja esta gravado (nao grava de novo)
    const ja = await supabase.from('devolucoes').select('id, tipo, status, estado_atual, itens_devolvidos, created_at').eq('grupo_triagem', chave);
    if (ja.error) {
      if (TRIAGEM_DIVIDIDA.colunaDoGrupoFalta(ja.error)) return { status: 503, corpo: { ok: false, sem_coluna: true, erro: 'a divisao boas/defeito ainda nao esta ligada (falta o SQL do grupo_triagem) — nada foi gravado' } };
      return { status: 500, corpo: { ok: false, erro: ja.error.message } };
    }
    if ((ja.data || []).length) return respostaDoGrupoGravadoGood(ja.data, div, chave);   // 22/12 (A304): so e "o mesmo" com o conteudo igual e o grupo inteiro
    // 2. a mesma checagem de duplicata do /problema e do /aprovar (outra triagem deste pacote, nao o irmao)
    if (!dados.forcar) {
      const { data: existentes, error: errBusca } = await supabase.from('devolucoes')
        .select('id, created_at, tipo, status, problema_descricao').eq('shipment_id', shipment).limit(1);
      if (errBusca) console.error('[TRIAGEM] Erro busca duplicata:', errBusca);
      else if (existentes && existentes.length > 0) return { status: 409, corpo: { ok: false, erro: 'duplicata', mensagem: 'Esta devolucao ja foi triada antes', registro_existente: existentes[0] } };
    }
    // 3. os dois, num insert so (b512: o SKU de cada linha passa pelo de-para)
    const comum = (d) => ({
      shipment_id: shipment,
      order_id: d.order_id ? String(d.order_id) : null,
      pack_id: d.pack_id ? String(d.pack_id) : null,
      buyer_id: d.buyer_id ? String(d.buyer_id) : null,
      buyer_nome: d.buyer_nome || null,
      buyer_nickname: d.buyer_nickname || null,
      pedido_bling_numero: null,   // preenchido pelo enriquecimento (v4.59)
      produto_titulo: d.produto_titulo || null,
      produto_mlb: d.produto_mlb || null,
      produto_qtd: d.produto_qtd || null,
      itens_devolvidos: d.itens_devolvidos || null,
      produto_valor_unit: d.produto_valor_unit || null,
      nf_numero: d.nf_numero || null,
      nf_serie: d.nf_serie || null,
      nf_chave: d.nf_chave || null,
      nf_valor: d.nf_valor || null,
      nf_data_emissao: d.nf_data_emissao || null,
      nf_id_bling: d.nf_id_bling || null,
      nf_link_danfe: d.nf_link_danfe || null,
      status: 'pendente',
      funcionario: req.usuario,
      grupo_triagem: chave,
    });
    const linhasProblema = [];
    for (const pr of grupo.problemas) {
      linhasProblema.push(Object.assign(comum(pr.dados), {
        produto_sku: (await skuAtualGOOD(pr.dados.produto_sku)) || null,
        tipo: 'problema',
        problema_descricao: TRIAGEM_DIVIDIDA.descricaoDoDefeito((dados.forcar ? '[RE-BIPE] ' : '') + `[Reportado por ${req.usuario}] ${dados.descricao || ''}`, pr.div),
        problema_fotos: fotos,
        localizacao: dados.localizacao || null,
        defeito_qtd: pr.div.qtdDefeito,
      }));
    }
    const linhaAprovado = Object.assign(comum(par.aprovado), {
      produto_sku: (await skuAtualGOOD(par.aprovado.produto_sku)) || null,
      tipo: 'aprovado',
      problema_descricao: TRIAGEM_DIVIDIDA.descricaoDasBoas(req.usuario, div, !!dados.forcar),
      problema_fotos: null,
      nf_itens: null,
    });
    const { data, error } = await supabase.from('devolucoes').insert(linhasProblema.concat([linhaAprovado])).select();
    if (error) {
      if (TRIAGEM_DIVIDIDA.colunaDoGrupoFalta(error)) return { status: 503, corpo: { ok: false, sem_coluna: true, erro: 'a divisao boas/defeito ainda nao esta ligada (falta o SQL do grupo_triagem) — nada foi gravado' } };
      if (TRIAGEM_DIVIDIDA.grupoJaGravadoPorOutro(error)) {   // PR #700: o banco arbitrou — outro envio gravou este grupo antes
        const outro = await supabase.from('devolucoes').select('id, tipo, status, estado_atual, itens_devolvidos, created_at').eq('grupo_triagem', chave);
        if (!outro.error && (outro.data || []).length) return respostaDoGrupoGravadoGood(outro.data, div, chave);
      }
      if (error.code === '23505') return { status: 409, corpo: { ok: false, erro: 'duplicata', mensagem: 'Esta devolucao ja foi triada antes' } };
      console.error('[TRIAGEM] Erro Supabase (dividida):', error);
      return { status: 500, corpo: { ok: false, erro: error.message } };
    }
    // 22/12/2026 (A304) - DOIS PROCESSOS com a mesma chave: os dois consultaram "ja tem?" antes de qualquer um gravar (a porta
    // umaVezPorGrupo so vale dentro de um processo) e os dois inseriram — eram 4 linhas. Gravei; confiro: se ha outro
    // conjunto com a chave e ele e o "primeiro", apago o MEU e respondo com o dele (o outro processo faz a mesma conta).
    {
      const todas = await supabase.from('devolucoes').select('id, tipo, status, estado_atual, itens_devolvidos, created_at').eq('grupo_triagem', chave);
      const q = todas.error ? { perdi: false } : TRIAGEM_DIVIDIDA.quemGravouPrimeiro(data || [], todas.data || []);
      if (q.perdi) {
        const del = await supabase.from('devolucoes').delete().in('id', (data || []).map((x) => x.id));
        if (del.error) console.error('[TRIAGEM] DIVIDIDA em dobro (grupo ' + chave + ') e nao consegui apagar a minha copia:', del.error.message);
        else console.log('[TRIAGEM] DIVIDIDA: outro processo gravou o grupo ' + chave + ' antes — apaguei a minha copia (' + (data || []).length + ' linha(s))');
        return respostaDoGrupoGravadoGood(q.deles, div, chave);
      }
    }
    const ps = (data || []).filter((x) => x.tipo === 'problema'), p = ps[0], a = (data || []).find((x) => x.tipo === 'aprovado');
    console.log(`[TRIAGEM] DIVIDIDA por ${req.usuario}: shipment=${shipment} defeito=${div.qtdDefeito} (${ps.length} ficha(s)) boas=${div.qtdBoas} grupo=${chave}`);
    if (mailer && EMAIL_TO && p) {
      enviarEmailProblema(p, fotos, req.usuario).catch((err) => console.error('[EMAIL] Erro:', err.message));
    }
    // cada ficha com a busca DELA (o SKU do produto dela) — na ordem em que foram montadas
    const livres = grupo.problemas.slice();   // cada ficha serve a UM registro (2 linhas com o mesmo SKU e dados diferentes)
    ps.forEach((x) => { const i = livres.findIndex((g) => String(g.dados.produto_sku || '') === String(x.produto_sku || '')); const pr = livres.splice(i >= 0 ? i : 0, 1)[0] || grupo.problemas[0]; agendarEnriquecimento(x.id, pr.dados); });
    if (a) agendarEnriquecimento(a.id, par.aprovado);
    return { status: 200, corpo: { ok: true, grupo_triagem: chave, id: p ? p.id : null, registro: p || null, problema: { id: p ? p.id : null }, problemas: ps.map((x) => ({ id: x.id, sku: x.produto_sku || null, qtd: x.defeito_qtd || null })), aprovado: { id: a ? a.id : null } } };
   } catch (err) {
    console.error('[TRIAGEM] Erro (dividida):', err);
    return { status: 500, corpo: { ok: false, erro: err.message } };
   }
  });
  return res.status(r.status).json(r.corpo);
});

// ============================================================
// v3.18.0 - PRODUTO DIVERGENTE (envio errado do estoque)
// Quando estoquista bipa devolucao mas o produto que voltou
// nao e o que estava na NF (ex: cliente comprou A, voltou B).
// Diferenca pro PROBLEMA: nao tem defeito, foi erro do estoque.
// Diferenca pro APROVADO: SKU eh diferente, precisa de bipagem
// do EAN do produto que voltou (B), nao do esperado (A).
// ============================================================
// b823 (V-35, Codex 08/12): ANEXAR DE NOVO as fotos que nao ficaram ligadas a devolucao. Na AMB/Girassol o servidor grava a
// linha e depois liga as fotos, e a tela (unica das 3) oferece "📎 Anexar as fotos" quando essa segunda parte falha. A GOOD
// grava as fotos no proprio insert (nao produz esse meio-termo); a rota existe aqui pelo contrato da tela unica (toda chamada
// do front existe nos dois lados — test/tela-unica-contrato-api) e faz o mesmo que a da fabrica: junta, sem repetir.
const UUID_TRIAGEM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
app.post('/api/triagem/:id/fotos', requerEstoquista, exigirFotosValidas, async (req, res) => {
  const b = (req.body && req.body.dados) || req.body || {};
  const novas = (Array.isArray(b.fotos) ? b.fotos : []).filter((f) => typeof f === 'string' && f);
  if (!novas.length) return res.status(400).json({ ok: false, erro: 'nenhuma foto pra anexar' });
  if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  const id = String(req.params.id || '');
  if (!UUID_TRIAGEM.test(id)) return res.status(404).json({ ok: false, erro: 'triagem nao encontrada' });   // id da GOOD e uuid
  try {
    const { data, error } = await supabase.from('devolucoes').select('id, problema_fotos').eq('id', id).limit(1);
    if (error) return res.status(502).json({ ok: false, erro: error.message });
    if (!data || !data.length) return res.status(404).json({ ok: false, erro: 'triagem nao encontrada' });
    const ja = Array.isArray(data[0].problema_fotos) ? data[0].problema_fotos : [];
    const todas = Array.from(new Set(ja.concat(novas)));
    const u = await supabase.from('devolucoes').update({ problema_fotos: todas }).eq('id', id).select('id');
    if (u.error) return res.status(502).json({ ok: false, erro: u.error.message });
    return res.json({ ok: true, fotos: todas.length });
  } catch (e) {
    return res.status(502).json({ ok: false, erro: e.message });
  }
});

app.post('/api/triagem/divergente', requerEstoquista, exigirFotosValidas, async (req, res) => {
  {
    const pend = await recadoPendente(req.body?.dados || req.body);
    if (pend) return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.lista, erro: (pend.varios > 1 ? pend.varios + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': leia e clique em "OK, ciente" em cada um antes de triar.' });
  }
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  const dados = req.body || {};

  // v3.62.1 - vendas sem shipment (Magalu, chave DANFE, numero da NF) sao
  // identificadas pela nf_chave. A validacao aceita qualquer um dos dois -
  // era so o insert que aceitava (v3.49), a validacao ficou pra tras e
  // barrava o CONFIRMAR com "shipment_id obrigatorio".
  if (!dados.shipment_id && !dados.nf_chave && !dados.magalu_protocolo) {
    return res.status(400).json({ ok: false, erro: 'shipment_id, nf_chave ou magalu_protocolo obrigatorio' });
  }
  // Validacoes especificas: produto correto bipado + minimo 3 fotos
  if (!String(dados.produto_correto_sku || '').trim()) {
    return res.status(400).json({ ok: false, erro: 'produto_correto_sku obrigatorio (SKU do que voltou)' });
  }
  const fotos = Array.isArray(dados.fotos) ? dados.fotos : [];
  if (fotos.length < 3) {
    return res.status(400).json({ ok: false, erro: `Minimo 3 fotos obrigatorias (recebido: ${fotos.length})` });
  }

  // b512 - de-para resolvido ANTES da checagem de duplicata (sem await entre ela e o insert)
  const skuVoltouGravar = await skuAtualGOOD(dados.produto_correto_sku);

  // Bloqueia duplicata
  if (!dados.forcar) {
    const { data: existentes, error: errBusca } = await supabase
      .from('devolucoes')
      .select('id, created_at, tipo, status, problema_descricao')
      .eq('shipment_id', String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || '')) // v3.64: mesmo identificador que o insert grava
      .limit(1);
    if (errBusca) {
      console.error('[TRIAGEM] Erro busca duplicata:', errBusca);
    } else if (existentes && existentes.length > 0) {
      return res.status(409).json({
        ok: false,
        erro: 'duplicata',
        mensagem: 'Esta devolucao ja foi triada antes',
        registro_existente: existentes[0],
      });
    }
  }

  try {
    // v4.59 - grava primeiro, enriquece depois (igual as outras duas rotas
    // de triagem): 50 paginas sem teto travavam o "Salvando..." e abriam a
    // janela de duplicata.
    const pedidoBlingNumero = null;   // preenchido pelo enriquecimento

    const obs = (dados.observacao || '').trim();
    const skuEsperado = dados.produto_sku_esperado || '?';
    const skuVoltou = dados.produto_correto_sku;
    const descricao = `[DIVERGENTE por ${req.usuario}] NF tinha SKU ${skuEsperado}, mas voltou SKU ${skuVoltou} (${dados.produto_correto_titulo || '?'})${obs ? '. OBS: ' + obs : ''}`;

    const { data, error } = await supabase
      .from('devolucoes')
      .insert([{
        shipment_id: String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || ''), // v3.64: identificador em cascata (shipment > chave NF > protocolo Magalu)
        order_id: dados.order_id ? String(dados.order_id) : null,
        pack_id: dados.pack_id ? String(dados.pack_id) : null,
        buyer_id: dados.buyer_id ? String(dados.buyer_id) : null,
        buyer_nome: dados.buyer_nome || null,
        buyer_nickname: dados.buyer_nickname || null,
        pedido_bling_numero: pedidoBlingNumero,
        // SKU e titulo agora sao do produto que VOLTOU (nao do que estava na NF)
        produto_titulo: dados.produto_correto_titulo || null,
        produto_mlb: dados.produto_mlb || null,
        produto_sku: skuVoltouGravar || skuVoltou,   // b512: de-para tambem no que voltou de fato
        produto_qtd: dados.produto_qtd || 1,
        produto_valor_unit: dados.produto_valor_unit || null,
        // NF original mantida pra rastrear o pedido que originou
        nf_numero: dados.nf_numero || null,
        nf_serie: dados.nf_serie || null,
        nf_chave: dados.nf_chave || null,
        nf_valor: dados.nf_valor || null,
        nf_data_emissao: dados.nf_data_emissao || null,
        nf_id_bling: dados.nf_id_bling || null,
        nf_link_danfe: dados.nf_link_danfe || null,
        tipo: 'divergente',
        status: 'pendente',
        funcionario: req.usuario,
        problema_descricao: (dados.forcar ? '[RE-BIPE] ' : '') + descricao,
        problema_fotos: fotos,
      }])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {   // v4.59 - idem: duplicata barrada pelo banco
        console.warn(`[TRIAGEM] duplicata barrada pelo banco: shipment=${dados.shipment_id}`);
        return res.status(409).json({ ok: false, erro: 'duplicata', mensagem: 'Esta devolucao ja foi triada antes' });
      }
      console.error('[TRIAGEM] Erro Supabase divergente:', error);
      return res.status(500).json({ ok: false, erro: error.message });
    }

    console.log(`[TRIAGEM] DIVERGENTE por ${req.usuario}: shipment=${dados.shipment_id} esperado=${skuEsperado} voltou=${skuVoltou} fotos=${fotos.length}`);
    // v3.18.0 - NAO dispara email (Diego pediu)
    agendarEnriquecimento(data.id, dados);   // v4.59 - depois de responder
    return res.json({ ok: true, id: data.id, registro: data });
  } catch (err) {
    console.error('[TRIAGEM] Erro divergente:', err);
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

async function enviarEmailProblema(devolucao, fotos, usuario) {
  if (!mailer) return;

  const baseUrl = (process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  const linkAdmin = baseUrl ? `${baseUrl}/painel-devolucoes.html` : '/painel-devolucoes.html';

  // 25/12: as fotos vao DENTRO do e-mail (lib/email-fotos.js), nao pelo endereco publico
  const { html: fotosHtml, anexos } = await require('./lib/email-fotos').montar(fotos, async (caminho) => {
    const { data, error } = await supabase.storage.from('fotos-problema').download(caminho);
    if (error || !data) throw new Error((error && error.message) || 'vazia');
    return Buffer.from(await data.arrayBuffer());
  });

  const html = `
    <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:680px;margin:auto;padding:20px;">
      <h2 style="color:#b00020;">⚠️ Devolucao com PROBLEMA reportada</h2>
      <p><strong>Reportado por:</strong> ${usuario}<br>
         <strong>Quando:</strong> ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">Produto</h3>
      <p><strong>${devolucao.produto_titulo || '-'}</strong><br>
         SKU: ${devolucao.produto_sku || '-'} | MLB: ${devolucao.produto_mlb || '-'}<br>
         Quantidade: ${devolucao.produto_qtd || '-'} un | Valor: R$ ${(devolucao.produto_valor_unit || 0).toFixed(2)}</p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">Comprador</h3>
      <p>${devolucao.buyer_nome || '-'} | ID: ${devolucao.buyer_id || '-'}</p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">Origem da Venda</h3>
      <p>
        <strong>Pedido ML:</strong> ${devolucao.order_id ? `#${devolucao.order_id}` : '—'}${devolucao.pack_id ? ` (pack #${devolucao.pack_id})` : ''}<br>
        <strong>Apelido ML:</strong> ${devolucao.buyer_nickname || '—'}<br>
        <strong>Pedido Bling:</strong> ${devolucao.pedido_bling_numero ? `#${devolucao.pedido_bling_numero}` : '—'}
      </p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">NF-e</h3>
      <p>Numero: <strong>${devolucao.nf_numero || '-'}</strong> | Valor: R$ ${(devolucao.nf_valor || 0).toFixed(2)}<br>
         ${devolucao.nf_link_danfe ? `<a href="${devolucao.nf_link_danfe}">Abrir DANFE</a>` : ''}</p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">Descricao do problema</h3>
      <p style="background:#fff8e1;padding:12px;border-radius:8px;border-left:4px solid #f57c00;">
        ${(devolucao.problema_descricao || '').replace(/\n/g, '<br>')}
      </p>
      <p style="font-size:14px;">
        <strong>🔧 Qtd com defeito:</strong> ${devolucao.defeito_qtd || '-'} &nbsp;|&nbsp;
        <strong>📍 Guardado em:</strong> ${devolucao.localizacao || '-'}
      </p>

      <h3 style="border-bottom:1px solid #eee;padding-bottom:5px;">Fotos (${fotos.length})</h3>
      ${fotosHtml}

      <p style="margin-top:30px;text-align:center;">
        <a href="${linkAdmin}" style="background:#007AFF;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">
          🔗 Abrir area admin
        </a>
      </p>

      <p style="margin-top:20px;font-size:11px;color:#888;text-align:center;">
        ID interno: ${devolucao.id}<br>
        Sistema GOOD Devolucoes v3.18.0
      </p>
    </div>
  `;

  await mailer.sendMail({
    from: `"GOOD Estoque" <${EMAIL_USER}>`,
    to: EMAIL_TO,
    subject: `⚠️ PROBLEMA na devolucao - NF ${devolucao.nf_numero || '?'} - ${devolucao.produto_titulo?.substring(0, 50) || '?'}`,
    html,
    attachments: anexos,
  });
}

// ============================================================
// FASE 3: AREA ADMIN
// ============================================================

// Pagina admin (requer auth)
// v3.94 - arquivo renomeado para painel-devolucoes.html (admin.html se
// confundia com index.html na hora de subir). O /admin.html antigo continua
// funcionando como redirect, entao links e favoritos nao quebram.
app.get('/admin.html', (req, res) => res.redirect('/painel-devolucoes.html'));
// b537 - UNIFICACAO DO PAINEL, item 3 (passo de teste): a GOOD serve o PAINEL UNICO (o da AMB/Girassol, que ja tem
// tudo o que o da GOOD tinha — #440 — e chama so rotas que a GOOD atende — #441) num endereco NOVO, pro dono testar
// lado a lado com o atual. Quando ele aprovar, /painel-devolucoes.html passa a entregar este e a copia antiga sai.
// O que muda da AMB pra GOOD: o nome no titulo, as cores (paleta roxa da GOOD) e o arquivo que diz qual e a
// empresa (base-amb.js com a raiz, a chave 'good' e a pasta do checkout da GOOD).
const { montarPainelUnicoGood } = require('./lib/painel-unico');   // b537: a montagem e testavel
// b538 - o server.js NAO tem `fs` no topo: o painel unico nao montava ('fs is not defined') e o /painel-novo.html
// respondia 'indisponivel'. require('fs') aqui; e o teste agora SOBE o servidor e confere o log.
const PAINEL_UNICO_GOOD = (() => {
  let montado;
  try { montado = montarPainelUnicoGood(require('fs').readFileSync(path.join(__dirname, 'amb-devolucoes', 'public-AMB', 'painel-AMB.html'), 'utf8')); }
  catch (e) { console.warn('[PAINEL-UNICO] nao montou:', e.message); return null; }
  // 11/12 - versao automatica: o ?v= de cada arquivo (fora do try: arquivo que falta derruba o boot, nao vira "indisponivel")
  return carimbarPaginaGood(montado, 'painel-AMB.html (painel unico da GOOD)', '/painel-devolucoes.html');
})();
// o arquivo que diz qual e a empresa, preenchido com a GOOD (na AMB/Girassol quem preenche e o modulo delas)
const BASE_AMB_JS_GOOD = (() => {
  try {
    return require('fs').readFileSync(path.join(__dirname, 'amb-devolucoes', 'public-AMB', 'js-AMB', 'base-amb.js'), 'utf8')
      .replace('"%%APP_BASE%%"', JSON.stringify(''))
      .replace('"%%APP_EMPRESA%%"', JSON.stringify('good'))
      .replace('"%%PASTA_CHECKOUT%%"', JSON.stringify('good-checkout-offline'));
  } catch (e) { return null; }
})();
// 14/10 - a GOOD usa a FICHA DE DEFEITOS UNICA (a mesma da Girassol/AMB e das proximas): o arquivo dela
// (public/js/defeitos-ficha.js) saiu; este endereco entrega a unica. A pagina diz qual estrategia de foto usar
// (window.FOTO_SEM_BLING = true na GOOD, que tem o modo sem-Bling e o worker de fotos).
const FICHA_DEFEITOS_UNICA = path.join(__dirname, 'amb-devolucoes', 'public-AMB', 'js-AMB', 'defeitos-ficha.js');
app.get('/js/defeitos-ficha.js', (req, res) => {
  res.set('Cache-Control', 'no-cache, must-revalidate');
  res.type('application/javascript').sendFile(FICHA_DEFEITOS_UNICA);
});
// b678 - FATIA 0 da modularizacao (docs/MODULARIZACAO.md): os modulos do painel unico
// (`public-AMB/js-AMB/painel-<tema>.js`) chegam tambem na raiz. Nas instancias o estatico
// da fabrica ja serve a pasta; aqui a GOOD nao serve `public-AMB` — entao uma rota FECHADA:
// so nomes `painel-<letras-numeros-hifen>.js`, sem caminho livre, sem cache. Ainda nao ha
// modulo nenhum (404 pra todos): a rota existe pra a 1a fatia nao depender de deploy em dois tempos.
app.get(/^\/js-AMB\/(painel-[a-z0-9-]+\.js)$/, (req, res) => {
  const arq = path.join(__dirname, 'amb-devolucoes', 'public-AMB', 'js-AMB', req.params[0]);
  if (!require('fs').existsSync(arq)) return res.status(404).type('text/plain').send('modulo do painel nao existe: ' + req.params[0]);
  res.set('Cache-Control', 'no-cache, must-revalidate');
  res.type('application/javascript').sendFile(arq);
});
app.get('/js-AMB/base-amb.js', (req, res) => {
  if (!BASE_AMB_JS_GOOD) return res.status(500).type('text/plain').send('base-amb indisponivel');
  res.set('Cache-Control', 'no-cache, must-revalidate');
  res.type('application/javascript').send(BASE_AMB_JS_GOOD);
});
app.get('/painel-novo.html', requerAdmin, (req, res) => {
  if (!PAINEL_UNICO_GOOD) return res.status(500).type('text/plain').send('painel unico indisponivel — reinicie o servico (veja o log do boot)');
  res.set('Cache-Control', 'no-cache, must-revalidate');
  res.type('html').send(PAINEL_UNICO_GOOD);
});

// b539 - UNIFICACAO DO PAINEL: o endereco OFICIAL da GOOD passa a entregar o PAINEL UNICO (o mesmo da AMB/Girassol,
// com nome, cores e empresa da GOOD). O painel antigo fica em /painel-antigo.html como RESERVA por alguns dias — e
// e o que este endereco entrega se o unico nao montar. A copia antiga so e apagada num PR seguinte.
// b612 - o painel antigo (public/painel-devolucoes.html) foi APAGADO. Codex #486: como o express.static(public) vem
// ANTES desta rota, enquanto o arquivo existia a GOOD continuava recebendo o ANTIGO neste endereco — o unico so aparecia
// em /painel-novo.html. Sem o arquivo, o static nao acha nada e esta rota entrega o unico (montado com a ficha de
// defeitos e o Lancar defeito da GOOD — lib/painel-unico). O que so o antigo fazia ja entrou (#484, #485).
app.get('/painel-antigo.html', requerAdmin, (req, res) => res.redirect('/painel-devolucoes.html'));   // favorito antigo
app.get('/painel-devolucoes.html', requerAdmin, (req, res) => {
  if (!PAINEL_UNICO_GOOD) return res.status(500).type('text/plain').send('painel unico indisponivel — reinicie o servico (veja o log do boot)');
  res.set('Cache-Control', 'no-cache, must-revalidate');
  return res.type('html').send(PAINEL_UNICO_GOOD);
});

// v3.16.0: Pagina de relatorios (requer auth)
// v3.91 - /defeitos.html e servido pelo express.static (public/). A API
// /api/defeitos e quem exige sessao de estoquista. (rota dedicada removida:
// era inalcancavel pois o static resolve primeiro, e causava confusao.)
app.get('/admin/relatorios.html', requerAdmin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin', 'relatorios.html'));
});

// b298 (revisao Codex #252) - o defeito de estoque lancado manualmente
// grava `tipo: 'problema'` (o unico valor que a tabela `devolucoes`
// aceita - server.js:5240), entao `tipo` sozinho nao distingue mais defeito
// de estoque de devolucao de venda de verdade. O sinal que sobra e o
// `shipment_id` sintetico (`DEF-<timestamp>-<aleatorio>`, server.js:5221):
// nenhuma devolucao de venda tem esse prefixo. Usado em todo consumidor
// que precisa separar os dois (fila fiscal, relatorio, origem na tela).
function ehDefeitoDeEstoqueManual(d) {
  return /^DEF-/.test(String((d && d.shipment_id) || ''));
}

const { lerFilaInteira, depoisDe } = require('./lib/fila-inteira');   // (A310) a fila fiscal inteira, em paginas
// API: lista devolucoes pendentes (aprovadas + problemas)
app.get('/api/admin/devolucoes', requerAdmin, async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  }
  try {
    // 22/12/2026 (auditoria do Codex A310: "Pendencias antigas desaparecem da fila fiscal"): esta rota lia os 1.000
    // registros mais recentes — concluidos junto — e SO DEPOIS separava as filas. Com mil linhas mais novas na frente, a
    // pendencia antiga (a que mais precisa de NF) sumia do painel sem aviso. Agora o que esta PENDENTE vem inteiro, em
    // paginas e com desempate (lib/fila-inteira.js); os concluidos seguem sendo os mais recentes (so historico da tela).
    // Falhou uma pagina = erro: meia fila nao e fila.
    const TIPOS_DA_FILA = ['aprovado', 'problema', 'divergente'];
    const [pend, conc] = await Promise.all([
      lerFilaInteira((cursor) => depoisDe(supabase.from('devolucoes').select('*').in('tipo', TIPOS_DA_FILA)
        .neq('status', 'concluido')   // a coluna e NOT NULL com padrao 'pendente': nao ha "sem status" pra perder aqui
        .order('created_at', { ascending: false }).order('id', { ascending: false }), cursor, 'created_at'), { campoData: 'created_at' }),
      supabase.from('devolucoes').select('*').in('tipo', TIPOS_DA_FILA).eq('status', 'concluido')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000),
    ]);
    if (!pend.ok) return res.status(500).json({ ok: false, erro: pend.erro });
    if (conc.error) return res.status(500).json({ ok: false, erro: conc.error.message });
    const idsPend = new Set(pend.registros.map((d) => d.id));   // concluido no meio da leitura: vale uma vez so
    const data = pend.registros.concat((conc.data || []).filter((d) => !idsPend.has(d.id)))
      .sort((a, b) => (String(a.created_at || '') < String(b.created_at || '') ? 1 : (String(a.created_at || '') > String(b.created_at || '') ? -1 : 0)));

    // v4.67 - ENTREGA PARCIAL: o mesmo pedido pode voltar em VARIAS caixas
    //
    // O TikTok abre uma solicitacao de devolucao por ITEM da nota, cada uma
    // com seu rastreio. Sem este cruzamento, o admin ve a 1a triagem e emite
    // a NF achando que acabou — e a 2a caixa chega depois, sem lugar.
    //
    // Pedido do dono: "deixa o card tipo 1o Devolucao triada / AGUARDADO 2a
    // devolucao" e "as 2 sendo devolvidas e triadas, mudar a condicao do
    // card, e saberei q posso emitir a NF".
    //
    // Falha aqui NAO pode derrubar a listagem: sem o cruzamento a tela
    // volta a ser a de antes, que ja funcionava.
    let comParcial = data;
    try {
      const pedidos = [...new Set(data.map(d => d.order_id).filter(Boolean))];
      if (pedidos.length && supabase) {
        const CHAVE_DADOS_DA_GOOD = String((obterEmpresa('good') || {}).chaveDados || '').trim();   // o valor da coluna `empresa` (lib/empresas.js)
        if (!CHAVE_DADOS_DA_GOOD) throw new Error('a ficha da GOOD nao declara chaveDados');   // sem saber de quem e, nao cruzo
        // (Codex #703) em LOTES de 200: a fila agora vem inteira, e cortar nos 300 primeiros pedidos tirava o selo de
        // entrega parcial de card que continua na tela
        const cap = [];
        for (let i = 0; i < pedidos.length; i += 200) {
          const { data: lote, error: errCap } = await supabase
            .from('devolucoes_capturadas')
            .select('pedido, marketplace, tipo_tiktok, status, shipment, rastreio, visto_por_ultimo, claim_id:cru->>claim_id, return_sn:cru->>return_sn, no_cd_ml:cru->>no_cd_ml, produto_qtd')   // 14/10: etiqueta trocada na mesma claim; b812: unidades da venda (ML)
            // Codex A311 (23/12/2026): SO as capturas DESTA empresa. A tabela e uma so pras tres; sem este filtro, a
            // captura de outra loja com o mesmo numero de pedido somava uma caixa e o card da GOOD dizia "CAIXA 1/2 —
            // aguardando" por um pacote que nao e dela. A fabrica (AMB/Girassol) ja filtrava (compat-AMB.js).
            .eq('empresa', CHAVE_DADOS_DA_GOOD).in('pedido', pedidos.slice(i, i + 200));
          if (errCap) throw new Error(errCap.message || String(errCap));
          cap.push(...(lote || []));
        }
        comParcial = devParcial.anotar(data, devParcial.esperadoDeCapturadas(cap || []));
      }
    } catch (e) {
      console.warn('[ADMIN] cruzamento de entrega parcial falhou:', e.message || e);
    }

    // este painel e a FILA FISCAL do Diego (emitir NF de devolucao) - o
    // defeito de estoque lancado manualmente nao tem venda nem cliente por
    // tras e nao deve entrar aqui (ehDefeitoDeEstoqueManual, acima).
    const semDefeitoManual = comParcial.filter(d => !ehDefeitoDeEstoqueManual(d));

    // Separa por tipo
    const aprovadas = semDefeitoManual.filter(d => d.tipo === 'aprovado');
    const problemas = semDefeitoManual.filter(d => d.tipo === 'problema');
    const divergentes = semDefeitoManual.filter(d => d.tipo === 'divergente'); // v3.18.0

    // b200 - DECODIFICAR os marcadores no servidor.
    //
    // Os paineis liam a `problema_descricao` com regex, cada um por conta
    // propria — e eu esqueci de um leitor TRES vezes seguidas. Agora a peca
    // unica decodifica aqui, e a tela le campos normais.
    res.json({
      ok: true,
      aprovadas: marcadores.enriquecer(aprovadas.map(corrigirMarketplaceExibido)),   // 31/10: canal pelo pedido
      problemas: marcadores.enriquecer(problemas.map(corrigirMarketplaceExibido)),
      divergentes: divergentes.map(corrigirMarketplaceExibido), // v3.18.0
      total: semDefeitoManual.length,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, erro: err.message });
  }
});

// ============================================================
// v3.15.0 (Fase 3B) - Helpers pra montar payload de devolucao
// ============================================================

// Formata CPF/CNPJ no padrao Bling (com pontos e hifen)
// v3.43 - formatarCpfCnpj/detectarTipoPessoa/municipios -> lib/nf-pessoa.js

// ============================================================
// v3.19 (Fase 3B) - Resolve o ID interno do Bling pelo numero da NF
// ============================================================
// v3.33 - DEBUG: lista as devolucoes Shopee que o proxy enxerga
// (v3.34.1: passthrough FIEL do proxy - inclui debug_amostra_crua
//  quando a lista vier vazia, pra diagnostico em 1 clique)
// v3.45.2 - PONTES de debug pro shopee-sync: usam o login admin (cookie)
// e repassam a chave por HEADER (o caminho que comprovadamente funciona).
// Zero chave na URL - fim do 401 por caractere quebrado.
// Uso (logado como admin):
//   /api/debug/shopee-procurar?q=260623TX31XFMT&dias=180
//   /api/debug/shopee-pedido?q=260623TX31XFMT
// ============================================================
// MAGALU (v3.52) - OAuth + exploracao da API de devolucoes
// ------------------------------------------------------------
// PAGINAS PUBLICAS: a Magalu EXIGE URLs de Termos de Uso e Politica de
// Privacidade na criacao do client (parametros --terms-of-use e
// --privacy-term do IDM CLI). Servimos aqui pra nao depender de site externo.
// ============================================================
const _paginaLegal = (titulo, corpo) => `<!DOCTYPE html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titulo} - GOOD Import</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#222}
h1{font-size:24px;border-bottom:2px solid #eee;padding-bottom:10px}h2{font-size:17px;margin-top:26px}
p,li{font-size:15px}footer{margin-top:40px;padding-top:16px;border-top:1px solid #eee;color:#888;font-size:13px}</style>
</head><body><h1>${titulo}</h1>${corpo}
<footer>GOOD Import — sistema interno de gestao de devolucoes.<br>Contato: pelo Portal do Seller Magalu.</footer></body></html>`;

app.get('/termos-de-uso', (req, res) => {
  res.type('html').send(_paginaLegal('Termos de Uso', `
    <p>Esta aplicacao e de uso <b>interno e exclusivo</b> da GOOD Import, destinada a
    organizar o recebimento e a triagem de produtos devolvidos pelos marketplaces
    em que a empresa vende.</p>
    <h2>1. Finalidade</h2>
    <p>O sistema identifica a venda de origem de um pacote devolvido, localiza a nota
    fiscal correspondente e registra a conferencia feita pela equipe do galpao.</p>
    <h2>2. Uso das integracoes</h2>
    <p>A aplicacao se conecta a APIs de marketplaces (incluindo o Grupo Magalu) apenas
    para <b>leitura</b> das informacoes das proprias vendas e devolucoes da GOOD Import,
    com autorizacao expressa do titular da conta de vendedor.</p>
    <h2>3. Acesso</h2>
    <p>O acesso e restrito a colaboradores autorizados, mediante login. Nao ha cadastro
    publico nem oferta do servico a terceiros.</p>
    <h2>4. Responsabilidade</h2>
    <p>A aplicacao e fornecida para uso operacional proprio, sem garantias comerciais,
    e pode ser alterada ou descontinuada a qualquer momento pela GOOD Import.</p>
  `));
});

app.get('/politica-de-privacidade', (req, res) => {
  res.type('html').send(_paginaLegal('Politica de Privacidade', `
    <p>Esta aplicacao e um sistema interno da GOOD Import. Nao coletamos dados de
    visitantes nem comercializamos qualquer informacao.</p>
    <h2>1. Dados acessados</h2>
    <p>Com a autorizacao do titular da conta de vendedor, acessamos, <b>somente para
    leitura</b>, dados das proprias vendas e devolucoes da GOOD Import nos marketplaces:
    identificadores de pedido, itens, notas fiscais e dados de remessa reversa.</p>
    <h2>2. Finalidade do tratamento</h2>
    <p>Os dados sao usados exclusivamente para identificar a qual venda pertence um
    pacote devolvido e registrar a conferencia interna do produto.</p>
    <h2>3. Compartilhamento</h2>
    <p>Nao compartilhamos dados com terceiros. As informacoes ficam restritas ao
    ambiente da propria empresa e aos colaboradores autorizados.</p>
    <h2>4. Armazenamento e seguranca</h2>
    <p>Os registros ficam em banco de dados de acesso restrito. As credenciais de
    integracao sao guardadas de forma segura no ambiente do servidor e usadas apenas
    para as chamadas autorizadas pelos escopos consentidos.</p>
    <h2>5. Revogacao</h2>
    <p>O titular da conta de vendedor pode revogar a autorizacao a qualquer momento
    pelo ID Magalu, encerrando imediatamente o acesso desta aplicacao.</p>
    <h2>6. Titular</h2>
    <p>Encarregado/contato: responsavel pela conta de vendedor da GOOD Import,
    acessivel pelo Portal do Seller Magalu.</p>
  `));
});

// b709 (P1-11, auditoria do Codex 15/11) - STATE DE USO UNICO, como na fabrica. Ate o b708 o passo 1 mandava
// `state='good'` fixo e o passo 2 nem olhava: qualquer code que chegasse no callback era trocado e GRAVADO no
// Render — bastava um code valido do app pra trocar a conta conectada. Agora: state aleatorio, 10 min, consumido
// uma vez, guardado so neste processo (um state da AMB/Girassol nao existe aqui); sem ele nada e trocado nem gravado.
const oauthGood = require('./lib/oauth-state').criar();

// Passo 1 do OAuth: manda o Diego (seller) pra tela de consentimento
app.get('/magalu/autorizar', requerAdmin, (req, res) => {
  if (!magalu.cfg.ativo) {
    return res.status(400).type('html').send(_paginaLegal('Magalu - falta configurar', `
      <p>Defina no Render as envs <b>MAGALU_CLIENT_ID</b>, <b>MAGALU_CLIENT_SECRET</b>
      e <b>MAGALU_REDIRECT_URI</b> antes de autorizar.</p>`));
  }
  return res.redirect(magalu.urlConsentimento(oauthGood.novoState('magalu', { empresa: 'good' })));
});

// Passo 2 do OAuth: a Magalu devolve o ?code= aqui. Trocamos por tokens.
// ATENCAO: esta rota e PUBLICA de proposito (o ID Magalu redireciona pra ca
// sem cookie da nossa sessao). Ela so aceita um code valido de 10 min e de
// uso unico - sem code valido, nao faz nada.
app.get('/magalu/callback', async (req, res) => {
  // b709 - o state vem ANTES de tudo (inclusive do code): sem state valido, nenhuma troca e nenhuma gravacao
  const reg = oauthGood.consumirState(String(req.query.state || ''));
  if (!reg || reg.servico !== 'magalu' || reg.empresa !== 'good') {
    return res.status(400).type('html').send(_paginaLegal('Magalu - link invalido', `
      <p><b>Link invalido ou expirado.</b> Este endereco so vale por 10 minutos depois de clicar em autorizar,
      e uma vez so. Volte ao sistema e clique em autorizar de novo.</p>`));
  }
  const code = String(req.query.code || '').trim();
  if (!code) {
    return res.status(400).type('html').send(_paginaLegal('Magalu', '<p>Callback sem <b>code</b>. Refaca a autorizacao.</p>'));
  }
  try {
    const r = await magalu.trocarCodePorTokens(code);
    return res.type('html').send(_paginaLegal('Magalu conectada ✅', `
      <p><b>Autorizacao concluida.</b> Os tokens foram salvos.</p>
      <p>Escopos concedidos:<br><code>${(r.scope || '-').replace(/</g, '&lt;')}</code></p>
      <p>Pode fechar esta aba e voltar ao sistema.</p>`));
  } catch (e) {
    const det = e.response?.data ? JSON.stringify(e.response.data) : (e.message || String(e));
    return res.status(500).type('html').send(_paginaLegal('Magalu - erro', `
      <p>Falha ao trocar o code por tokens:</p><pre>${det.replace(/</g, '&lt;')}</pre>
      <p>O code vale 10 minutos e e de uso unico - tente autorizar de novo.</p>`));
  }
});

// Diagnostico: estado da conexao
// b301 - rotas de diagnostico do Magalu/ML foram pra lib/rotas-debug.js (fatia 3)

// v3.80 - baixa manual + comentario por item da espreita (tabela espreita_notas)
app.post('/api/admin/espreita/nota', requerAdmin, async (req, res) => {
  const chave = String(req.body?.chave || '').trim();
  if (!chave) return res.status(400).json({ ok: false, erro: 'chave obrigatoria' });
  const registro = { chave, atualizado_em: new Date().toISOString(), usuario: req.usuario || null };
  if (typeof req.body.baixado === 'boolean') registro.baixado = req.body.baixado;
  if (typeof req.body.comentario === 'string') registro.comentario = req.body.comentario.slice(0, 2000);
  if (typeof req.body.ticket === 'string') registro.ticket = req.body.ticket.slice(0, 60); // v4.31
  try {
    const { error } = await supabase.from('espreita_notas').upsert(registro, { onConflict: 'chave' });
    if (error) {
      const msg = String(error.message || '');
      if (/espreita_notas/.test(msg) && /not exist|find the table|schema cache/i.test(msg)) {
        return res.status(500).json({ ok: false, erro: 'Tabela espreita_notas ainda nao existe no Supabase - rode o SQL que o Claude passou.' });
      }
      return res.status(500).json({ ok: false, erro: msg });
    }
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v3.99 - "JA TENHO ESTE SKU EM DEFEITO?": mostrado pro estoquista no momento
// de reportar o problema. Se existe unidade do mesmo SKU guardada, ele pode
// canibalizar uma peca e salvar o produto que acabou de voltar.
app.get('/api/defeitos/por-sku', requerEstoquista, async (req, res) => {
  const sku = String(req.query.sku || '').trim();
  if (!sku) return res.json({ ok: true, itens: [] });
  try {
    const { data, error } = await supabase
      .from('devolucoes')
      .select('id, created_at, tipo, status, estado_atual, produto_titulo, produto_sku, localizacao, defeito_qtd, problema_descricao, shipment_id')
      .in('tipo', ['problema', 'defeito_estoque'])
      .ilike('produto_sku', sku)
      // b312 (revisao Codex #269, P2) - o filtro da marca (b311, abaixo)
      // rodava em JS DEPOIS do .limit(50): um SKU com muitas linhas
      // excluidas entre as 50 mais recentes ocupava a janela toda, e peca
      // ativa mais antiga do mesmo SKU nem chegava a ser buscada - o
      // endpoint respondia "nada disponivel" com estoque de verdade
      // guardado. Filtrar no banco, ANTES do .limit, resolve na raiz (mesmo
      // OR com is.null do filtro de lista, lib/defeitos-ciclo.js ~570).
      .or('estado_atual.is.null,estado_atual.not.ilike.%REGISTRO EXCLUIDO%')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    // so o que ja esta guardado de fato (regra: devolucao so conta apos a NF), com as pecas ja retiradas de cada um.
    // 22/12/2026 (Codex A292): a regra e o formato moram em lib/defeitos-doadores.js, a MESMA peca da fabrica — e o
    // doador que ja saiu por PEDIDO autorizado (historico de antes de o tipo da linha ser marcado) deixa de ser oferecido.
    // b298 (revisao Codex #252) - `tipo === 'defeito_estoque'` nunca mais acontece na GOOD (a tabela so aceita
    // 'problema'); o defeito de estoque manual se reconhece pelo shipment_id sintetico.
    const itens = await require('./lib/defeitos-doadores').doadoresDisponiveis({
      dbc: supabase, linhas: data || [], tabelaPedidos: 'defeito_pedidos', tabelaPecas: 'pecas_retiradas', ehDeEstoque: ehDefeitoDeEstoqueManual,
    });
    return res.json({ ok: true, itens });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v3.99 - CONSERTADO: o estoquista salvou o produto (eventualmente com peca
// tirada de outra unidade em defeito). O item vai pra fila de APROVADAS - o
// Diego emite a NF incluindo em estoque e ainda contesta o marketplace. O
// item doador CONTINUA contando como defeito, so ganha a nota do que saiu.
app.post('/api/triagem/consertado', requerEstoquista, exigirFotosValidas, async (req, res) => {
  {
    const pend = await recadoPendente(req.body?.dados || req.body);
    if (pend) return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.lista, erro: (pend.varios > 1 ? pend.varios + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': leia e clique em "OK, ciente" em cada um antes de triar.' });
  }
  if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
  const dados = req.body || {};
  if (!dados.shipment_id && !dados.nf_chave && !dados.magalu_protocolo) {
    return res.status(400).json({ ok: false, erro: 'shipment_id, nf_chave ou magalu_protocolo obrigatorio' });
  }
  const problema = String(dados.descricao || '').trim();
  const peca = String(dados.peca || '').trim();
  // 23/12/2026 (Codex A320) - o doador e o CARD da GOOD, cujo id e uuid: `Number(uuid)` dava NaN, a retirada era pulada
  // e o conserto dizia "ok" sem anotar de onde saiu a peca. O id segue como TEXTO, do jeito que a tela mandou.
  const doadorId = String(dados.doador_id == null ? '' : dados.doador_id).trim() || null;
  if (!problema) return res.status(400).json({ ok: false, erro: 'descreva o que estava com defeito' });

  const skuGravar = await skuAtualGOOD(dados.produto_sku);   // b512: de-para (rota sem checagem de duplicata)

  const infoConserto = 'CONSERTADO por ' + req.usuario + ': ' + problema
    + (peca ? (' | peca usada: ' + peca) : '')
    + (doadorId ? (' | retirada do defeito #' + doadorId) : '');

  // 22/12/2026 (auditoria do Codex A291: "O conserto pode terminar sem registrar de onde veio a peca") — a retirada do
  // doador era gravada DEPOIS do conserto, com o resultado ignorado: o conserto dizia "ok" e a ficha do doador seguia
  // oferecendo a peca que ja saiu. Agora ela vem ANTES e e conferida; sem gravar, o conserto nao e criado (tente de
  // novo). Repetir nao duplica: a identidade e (doador, peca, destino) — lib/retirada-do-doador.js. O doador CONTINUA
  // em defeito: isto e a nota permanente do que saiu dele.
  if (doadorId && peca) {
    // Codex (PR #694): o numero da NF nao distingue dois consertos (serie/emitente repetem, 2 unidades na mesma NF). A identidade
    // e o `operacao_id` que a tela gera por conserto (o mesmo no reenvio); sem ele nao ha como reconhecer repeticao — grava direto.
    const opId = String(dados.operacao_id || '').trim().slice(0, 64);
    // O destino (o texto que a ficha do doador mostra) e gravado SEMPRE, com ou sem a identidade.
    const envio = dados.shipment_id || dados.nf_chave || dados.magalu_protocolo;
    const destino = dados.nf_numero ? ('NF ' + dados.nf_numero) : (dados.order_id ? ('pedido ' + dados.order_id) : (envio ? ('envio ' + envio) : ''));
    const usadaEm = destino + (opId ? ' [' + opId + ']' : '');
    const ret = await require('./lib/retirada-do-doador').anotarRetirada(supabase, 'pecas_retiradas', { defeitoId: doadorId, peca, usadaEm, quem: req.usuario, semIdentidade: !opId });
    if (!ret.ok) {
      console.warn('[CONSERTO] nao gravou a peca retirada:', ret.erro);
      return res.status(503).json({ ok: false, erro: 'nao consegui anotar de qual peca com defeito saiu a parte (#' + doadorId + ') — o conserto NAO foi gravado, tente de novo' });
    }
  }

  try {
    const { data, error } = await supabase
      .from('devolucoes')
      .insert([{
        shipment_id: String(dados.shipment_id || dados.nf_chave || dados.magalu_protocolo || ''),
        order_id: dados.order_id ? String(dados.order_id) : null,
        pack_id: dados.pack_id ? String(dados.pack_id) : null,
        buyer_id: dados.buyer_id ? String(dados.buyer_id) : null,
        buyer_nome: dados.buyer_nome || null,
        buyer_nickname: dados.buyer_nickname || null,
        produto_titulo: dados.produto_titulo || null,
        produto_mlb: dados.produto_mlb || null,
        produto_sku: skuGravar || null,   // b512: de-para (produto renomeado no Bling)
        produto_qtd: dados.produto_qtd || null,
        // v4.77 - a lista do que REALMENTE voltou, quando a bipagem
        // registrou. O produto_sku sozinho descreve a NOTA em caso
        // multi-item, nao a devolucao.
        itens_devolvidos: dados.itens_devolvidos || null,
        produto_valor_unit: dados.produto_valor_unit || null,
        nf_numero: dados.nf_numero || null,
        nf_serie: dados.nf_serie || null,
        nf_chave: dados.nf_chave || null,
        nf_valor: dados.nf_valor || null,
        nf_data_emissao: dados.nf_data_emissao || null,
        nf_id_bling: dados.nf_id_bling || null,
        nf_link_danfe: dados.nf_link_danfe || null,
        tipo: 'aprovado',
        status: 'pendente',
        funcionario: req.usuario,
        problema_descricao: '[CONSERTADO] ' + problema + (peca ? (' (peca: ' + peca + ')') : ''),
        problema_fotos: Array.isArray(dados.fotos) ? dados.fotos : null,
        conserto_info: infoConserto,
      }])
      .select()
      .single();
    if (error) {
      const m = String(error.message || '');
      if (/conserto_info/.test(m)) return res.status(500).json({ ok: false, erro: 'Coluna conserto_info ainda nao existe - rode o SQL.' });
      return res.status(500).json({ ok: false, erro: m });
    }

    // (a nota no item que doou a peca ja foi gravada acima, ANTES do conserto — A291)
    try { await enviarEmailProblema({ ...data, problema_descricao: infoConserto }, [], req.usuario); } catch (e) { /* email e best-effort */ }
    await gravarMarketplaceTriagem(data.id, dados);
    return res.json({ ok: true, id: data.id, conserto: infoConserto });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v4.00 - BUSCA DE PRODUTO com INDICE LOCAL.
// Por que: o filtro textual do Bling ignorou o termo e devolveu a listagem
// padrao (buscar "930b" trouxe produtos aleatorios comecando com L). Entao
// paramos de confiar no filtro deles: montamos um indice do catalogo uma vez
// e filtramos AQUI por substring de verdade - acha "930b" dentro de
// "930bPRETO-1xLed-1xGarra", em qualquer posicao, no nome ou no codigo.
const IDX_PROD = { ts: 0, itens: [], construindo: false, erro: null };
// v4.07 - os EANs lidos ficam num cache por SKU. Antes viviam so dentro dos
// objetos do indice: qualquer rebuild (ou o pre-aquecimento apos um deploy)
// recriava os objetos e os EANs sumiam - enquanto a leitura antiga seguia
// preenchendo objetos orfaos. Agora o rebuild reaproveita o que ja foi lido.
const EAN_POR_SKU = new Map();
// v4.08 - imagem do produto: o Bling nao tem campo padrao (pode vir em
// imagemURL, linkImagem, imagens[], midia.imagens.internas[], anexos[]...).
// Varremos o objeto atras da primeira URL que pareca imagem.
const IMG_POR_SKU = new Map();
/**
 * v4.54 - IMAGEM DO PRODUTO sem exigir extensao na URL.
 * O extrairImagem abaixo so aceita link terminado em .jpg/.png/etc - e as
 * fotos do catalogo vem do Google Drive (lh3.googleusercontent.com/d/ID),
 * que NAO tem extensao. Resultado: a foto existia e era descartada.
 * Esta funcao le os lugares certos do Bling, na ordem, sem esse filtro -
 * e a mesma logica que ja funciona no checkout offline.
 */
function imagemDoProduto(prod) {
  if (!prod) return null;
  if (prod.imagemURL) return prod.imagemURL;
  const im = prod.midia && prod.midia.imagens;
  if (im) {
    if (im.externas && im.externas[0] && im.externas[0].link) return im.externas[0].link;
    if (im.imagensURL && im.imagensURL[0]) return im.imagensURL[0].link || im.imagensURL[0];
    if (im.internas && im.internas[0] && im.internas[0].link) return im.internas[0].link;
  }
  return extrairImagem(prod);   // ultimo recurso: a varredura antiga
}

function extrairImagem(obj, prof = 0) {
  if (!obj || prof > 6) return null;
  if (typeof obj === 'string') {
    const u = obj.trim();
    return /^https?:\/\//i.test(u) && /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(u) ? u : null;
  }
  if (Array.isArray(obj)) {
    for (const it of obj) { const r = extrairImagem(it, prof + 1); if (r) return r; }
    return null;
  }
  if (typeof obj === 'object') {
    // campos mais provaveis primeiro
    for (const k of ['link', 'linkMiniatura', 'imagemURL', 'imagemUrl', 'urlImagem', 'linkImagem', 'url', 'src']) {
      const r = extrairImagem(obj[k], prof + 1);
      if (r) return r;
    }
    for (const k of Object.keys(obj)) {
      const r = extrairImagem(obj[k], prof + 1);
      if (r) return r;
    }
  }
  return null;
}
const PROD_TTL_MS = 30 * 60 * 1000;

// v4.02 - O EAN no Bling aparece com MUITOS nomes diferentes (o produto do
// Diego guarda em "GTIN/EAN tributario"). Esta funcao varre todos os campos
// conhecidos - licao aprendida no projeto Localizacao x Estoque GOOD.
function possiveisGtins(p) {
  if (!p) return [];
  const t = p.tributacao || {};
  const cands = [
    p.gtin, p.ean, p.codigoBarras, p.gtinEan, p.gtinTributario, p.gtinEmbalagem,
    t.gtin, t.ean, t.gtinTributario, t.codigoBarras,
  ];
  const out = [];
  for (const c of cands) {
    const v = String(c == null ? '' : c).replace(/\D/g, '');
    if (v.length >= 8 && !out.includes(v)) out.push(v);
  }
  return out;
}

function normProd(t) {
  return String(t == null ? '' : t)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().trim();
}

// b304 - ⚠️ O INDICE MORRIA CALADO, E NINGUEM REAGENDAVA.
//
// O /health de 13/09 entregou o diagnostico que eu vinha SUPONDO:
//   indice_produtos: montado=false, construindo=false, qtd=0, erro=null
//   uptime_min: 2          (o indice e agendado pra 20s apos o boot)
//   ritmo_compartilhado: pausa_ativa=true
//
// NEM MONTADO NEM CONSTRUINDO com 2 min de vida = ele TENTOU e FALHOU. E o
// porque estava no mesmo /health: a conta em PAUSA. O indice tenta montar,
// o porteiro segura, a construcao falha — e os tres `.catch(() => {})`
// ENGOLEM o erro.
//
// ⚠️ RESULTADO: o indice fica morto pra sempre, TODA busca cai no Bling, e
// o dono ve "Buscando no Bling..." por minutos. Foi o que ele relatou
// varias vezes hoje.
//
// Esta funcao registra a falha e REAGENDA com espera crescente — porque a
// pausa do porteiro passa, e quando passar vale tentar de novo.
// b305 - ⚠️ Codex (#262): o reagendamento acima NUNCA disparava.
//
// `construirIndiceProdutos()` nao rejeita quando o Bling recusa a pagina
// (o `if (!r || !r.ok) break` so sai do loop) — ela SEMPRE resolve, e as
// linhas de baixo gravam `IDX_PROD.ts` de qualquer jeito, erro ou nao. Duas
// consequencias, as duas silenciosas:
//   1. o `.then()` via `if (IDX_PROD.ts)` batia com erro E ts preenchidos,
//      logava "montado" e zerava as tentativas — a falha real nunca
//      reagendava nada.
//   2. pior: com `IDX_PROD.ts` preenchido, o guard no topo desta funcao
//      (`if (IDX_PROD.ts || ...) return`) passa a barrar QUALQUER futura
//      chamada — inclusive a que o proprio setTimeout ia fazer. O indice
//      ficava morto pra sempre no primeiro erro, exatamente como antes do
//      b304, so que agora com o erro anotado e ainda assim sem reagendar.
//
// O guard e o `.then()` agora conferem `IDX_PROD.erro` alem do `ts`: so
// conta como "montado" quando NAO ha erro. Com erro, os dois caminhos
// (`.then()` e `.catch()`) caem no mesmo `reagendarIndice()`.
let _tentativasIndice = 0;
function tentarConstruirIndice(motivo) {
  if ((IDX_PROD.ts && !IDX_PROD.erro) || IDX_PROD.construindo) return;
  construirIndiceProdutos()
    .then(() => {
      if (IDX_PROD.ts && !IDX_PROD.erro) {
        _tentativasIndice = 0;
        console.log(`[IDX_PROD] montado (${(IDX_PROD.itens || []).length} produtos) — ${motivo}`);
        return;
      }
      reagendarIndice();
    })
    .catch((e) => {
      // ⚠️ o erro vai pro IDX_PROD.erro: e o que o /health mostra, e foi a
      // falta dele que me deixou supondo
      IDX_PROD.erro = String((e && e.message) || e).slice(0, 200);
      reagendarIndice();
    });
}

function reagendarIndice() {
  _tentativasIndice += 1;
  // espera crescente, teto de 5 min: a pausa do porteiro dura pouco,
  // mas se a conta estiver castigada nao adianta martelar
  const esperaS = Math.min(30 * Math.pow(2, _tentativasIndice - 1), 300);
  console.log(`[IDX_PROD] falhou (${IDX_PROD.erro}) — tento de novo em ${esperaS}s`);
  setTimeout(() => tentarConstruirIndice('nova tentativa'), esperaS * 1000);
}

async function construirIndiceProdutos() {
  if (IDX_PROD.construindo) return IDX_PROD;
  IDX_PROD.construindo = true;
  const t0 = Date.now();
  const itens = [];
  const falhas = [];
  let paginasLidas = 0;
  IDX_PROD.erro = null;
  try {
    // v4.03 - antes eu parava na PRIMEIRA recusa do Bling (ele derruba
    // requisicao muito seguida) e ainda apagava a mensagem de erro no fim -
    // o indice ficava com 1 pagina e dizia "erro: null". Agora insiste e
    // guarda o motivo real de cada falha.
    // r3 (Codex #536, P2): registrar se a paginacao CHEGOU AO FIM (ultima pagina
    // com menos de 100) ou bateu no teto de 40 paginas — catalogo maior que 4.000
    // ficaria truncado sem erro, e "um so produto com o EAN" nao provaria nada.
    let chegouAoFim = false;
    for (let pagina = 1; pagina <= 40; pagina++) {
      let r = null;
      for (let tent = 1; tent <= 3; tent++) {
        // revisao Codex #276 (P1): sem `fundo`, esta varredura de boot
        // entrava na fila INTERATIVA do ritmo-bling — na mesma prioridade
        // da busca do estoquista e do indice de nomes. `fundo: true` (o
        // mesmo que `nfNomes.preAquecer` usa) cede pro que e urgente.
        r = await chamarBling(`https://api.bling.com.br/Api/v3/produtos?pagina=${pagina}&limite=100`, { fundo: true });
        if (r && r.ok) break;
        falhas.push(`pagina ${pagina} tentativa ${tent}: ${(r && (r.status || r.error)) || 'falhou'}`);
        await new Promise(r2 => setTimeout(r2, 1200 * tent));
      }
      if (!r || !r.ok) { IDX_PROD.erro = `parou na pagina ${pagina} apos 3 tentativas`; break; }
      paginasLidas++;
      const lista = (r.data && r.data.data) || [];
      for (const p of lista) {
        const skuItem = String(p.codigo || '').trim();
        const eansCache = EAN_POR_SKU.get(skuItem.toUpperCase()) || null;
        // ⚠️ b315.2 (Codex, P2) - `imagemDoProduto` TAMBEM, nao so
        // `extrairImagem`.
        //
        // `extrairImagem` exige extensao no fim da URL (.jpg/.png/...). Mas o
        // Bling usa tambem o formato SEM extensao (`lh3.googleusercontent.com/
        // d/...`), e esses produtos ficavam com `imagem: null` no indice —
        // entao a foto deles caia no Bling, que esta em pausa. Era justamente
        // o caso que este PR veio resolver.
        //
        // `imagemDoProduto` le os campos do Bling direto e aceita os dois.
        const imgCache = IMG_POR_SKU.get(skuItem.toUpperCase())
          || imagemDoProduto(p) || extrairImagem(p) || null;
        itens.push({
          id: p.id || null,
          sku: skuItem,
          nome: p.nome || p.descricao || '',
          ean: (eansCache && eansCache[0]) || p.gtin || '',
          eans: eansCache || undefined,
          eansCarregados: !!eansCache,
          imagem: imgCache,
          // revisao Codex #271 (rodada 3, P2): o PAI da variacao, quando o
          // Bling manda (a listagem ja traz `produtoPai` as vezes). A foto
          // da variacao costuma estar so no pai — mesmo caso ja tratado no
          // fallback via Bling (rota /api/produto/imagem, passo
          // "pai_da_variacao" / test/imagem-da-variacao.test.js).
          pai: (p.produtoPai && p.produtoPai.id) || null,
          busca: normProd(skuItem + ' ' + (p.nome || '') + ' ' + ((eansCache || []).join(' ') || p.gtin || '')),
        });
      }
      if (lista.length < 100) { chegouAoFim = true; break; }
      await new Promise(r2 => setTimeout(r2, 700));
    }
    IDX_PROD.itens = itens;
    IDX_PROD.ts = Date.now();
    IDX_PROD.paginas = paginasLidas;
    IDX_PROD.paginacaoCompleta = chegouAoFim;   // r3 (Codex #536): false = truncado no teto de 40 paginas (ou parou por erro)
    IDX_PROD.falhas = falhas.slice(0, 8);
    if (itens.length === 0 && !IDX_PROD.erro) IDX_PROD.erro = 'catalogo vazio';
    console.log(`[PRODUTOS] indice: ${itens.length} produtos, ${paginasLidas} pagina(s), ${falhas.length} falha(s), em ${Math.round((Date.now() - t0) / 1000)}s`);
    enriquecerEansEmBackground();
  } catch (e) {
    IDX_PROD.erro = e.message;
    console.error('[PRODUTOS] indice falhou:', e.message);
  } finally {
    IDX_PROD.construindo = false;
  }
  return IDX_PROD;
}

// v4.05 - RESTAURADO: este bloco foi apagado por engano na v4.03 (ao
// reescrever a funcao do indice por fatia de texto, levei junto o que vinha
// logo depois). O arquivo chamava enriquecerEansEmBackground() em 3 lugares
// sem a funcao existir: o servidor subia e caia ~70s depois, em loop.
//
// Busca o DETALHE de cada produto pra descobrir o EAN - e a unica fonte
// confiavel (a listagem do Bling nao traz GTIN). Roda em background, um por
// vez, pra nao tomar bloqueio.
let EAN_RODANDO = false;
const EAN_PROGRESSO = { feitos: 0, total: 0, comEan: 0, concluido: false };
function enriquecerEansEmBackground() {
  if (EAN_RODANDO) return;
  const fila = IDX_PROD.itens.filter(p => p.id && !p.eansCarregados);
  if (fila.length === 0) { EAN_PROGRESSO.concluido = true; return; }
  EAN_RODANDO = true;
  EAN_PROGRESSO.total = fila.length;
  EAN_PROGRESSO.feitos = 0;
  EAN_PROGRESSO.concluido = false;
  // b316 - ⚠️ QUEM A TELA PEDIU VAI NA FRENTE — MESMO QUEM PEDIU DEPOIS DO
  // COMECO DA VARREDURA.
  //
  // A varredura na ordem do catalogo leva 6,4 min pra 1091 produtos, e
  // o Render reinicia antes de terminar — entao os ultimos NUNCA ganham
  // foto. Com a conta em pausa, pior: as poucas chamadas que passam sao
  // gastas em produtos que ninguem esta olhando.
  //
  // revisao Codex #272 (P1): a 1a versao so ordenava UMA VEZ, no snapshot
  // de antes do loop comecar — um SKU pedido depois que a varredura ja
  // estava em andamento ficava com a posicao original no catalogo (podia
  // ser o ultimo dos 1091) e o `EAN_RODANDO` impedia reconstruir a fila.
  // Exatamente o cenario que este passo existe pra resolver (Render
  // reiniciando antes do fim) continuava sem prioridade. Agora cada item
  // e escolhido NA HORA de processar, olhando `FOTOS_PEDIDAS` de novo —
  // um pedido que chega no meio da varredura fura a fila no proximo item.
  const pedido = (p) => {
    if (!FOTOS_PEDIDAS.length) return false;
    const sku = String(p.sku || p.codigo || '').toUpperCase();
    const id = String(p.id || '');
    return FOTOS_PEDIDAS.some((c) => String(c).toUpperCase() === sku
      || String(c) === id);
  };
  const proximoDaFila = () => {
    if (FOTOS_PEDIDAS.length) {
      const idx = fila.findIndex(pedido);
      if (idx !== -1) return fila.splice(idx, 1)[0];
    }
    return fila.shift();
  };
  // apontamento do Codex #279 (P2): `proximoDaFila` ja RETIRA o item da
  // `fila` local antes da chamada ao Bling. Se essa chamada falhar
  // (transitorio), o item some desta varredura e so volta quando ELA
  // TERMINAR POR INTEIRO (o "retoma o que ficou" abaixo) — minutos depois,
  // bem apos as ~12 rodadas de 700ms que a tela de defeitos faz (b321).
  // Recoloco na `fila` ATUAL pra tentar de novo em seguida, com um teto de
  // 3 tentativas: sem o teto, um pedido que nunca responde ficaria SEMPRE
  // em 1o lugar (e' o unico "pedido" na fila) e travaria o resto da
  // varredura, que so avanca quando `proximoDaFila` nao acha pedido.
  const MAX_RETENTATIVAS_PEDIDO = 3;
  const recolocarPedidoNaFila = (p) => {
    p._retentativasFoto = (p._retentativasFoto || 0) + 1;
    if (p._retentativasFoto <= MAX_RETENTATIVAS_PEDIDO) fila.push(p);
  };
  (async () => {
    console.log(`[PRODUTOS] buscando EAN de ${EAN_PROGRESSO.total} produtos (background)...`);
    let p;
    while ((p = proximoDaFila())) {
      // revisao Codex #271 (rodada 3, P2): so marca `eansCarregados` em
      // SUCESSO. Antes, uma falha TRANSITORIA (Bling em pausa, timeout)
      // marcava do mesmo jeito — e como o indice so monta UMA VEZ por vida
      // do processo (`tentarConstruirIndice` nao reconstroi com ts
      // preenchido), o produto ficava sem EAN/imagem pro resto do deploy,
      // mesmo depois do Bling voltar. Falha agora deixa o item na fila; o
      // loop de baixo (`retoma o que ficou`) tenta de novo.
      try {
        await esperarVezDetalhe();                        // v4.67 - ritmo global
        // revisao Codex #276 (P1): idem — detalhe de produto tambem e
        // varredura de fundo, nao pode furar fila igual a busca do estoquista.
        const r = await chamarBling(`https://api.bling.com.br/Api/v3/produtos/${p.id}`, { fundo: true });
        if (r && r.ok) {
          const det = (r.data && r.data.data) || r.data || null;
          const eans = possiveisGtins(det);
          p.eans = eans;
          p.eansCarregados = true;
          if (eans.length) {
            p.ean = eans[0];
            p.busca = normProd(p.sku + ' ' + p.nome + ' ' + eans.join(' '));
            EAN_POR_SKU.set(String(p.sku || '').toUpperCase(), eans); // v4.07: sobrevive ao rebuild
            EAN_PROGRESSO.comEan++;
          }
          // v4.08 - mesma leitura ja traz a imagem (sem chamada extra)
          // ⚠️ b315.2: idem no DETALHE — o mesmo produto sem extensao na URL
          // ficava sem imagem pelos dois caminhos de popular o indice.
          const img = imagemDoProduto(det) || extrairImagem(det);
          if (img) { p.imagem = img; IMG_POR_SKU.set(String(p.sku || '').toUpperCase(), img); }
          // revisao Codex #271 (rodada 3, P2): o pai as vezes so vem no
          // DETALHE, nao na listagem — guarda se a listagem ainda nao tinha.
          if (!p.pai && det && det.produtoPai && det.produtoPai.id) p.pai = det.produtoPai.id;
        } else if (pedido(p)) {
          recolocarPedidoNaFila(p);
        }
      } catch (e) {
        // falha transitoria: fica no INDICE pra retomada depois de a
        // varredura inteira acabar (linha ~4244) — mas isso pode levar
        // minutos, e um pedido explicito da tela so tem ~8s de rodadas
        // (b321). apontamento do Codex #279 (P2): recoloca so quem foi
        // PEDIDO, com um teto de tentativas pra nao travar o resto da
        // fila num item que nunca vai responder.
        if (pedido(p)) recolocarPedidoNaFila(p);
      }
      EAN_PROGRESSO.feitos++;
      await new Promise(r2 => setTimeout(r2, 340));
    }
    EAN_PROGRESSO.concluido = true;
    console.log(`[PRODUTOS] EANs prontos: ${EAN_PROGRESSO.comEan} de ${EAN_PROGRESSO.total} (cache: ${EAN_POR_SKU.size} SKUs)`);
    // v4.07 - se o indice foi reconstruido no meio do caminho, retoma o que ficou
    // revisao Codex #271 (rodada 3, P2): agora tambem pega quem falhou por
    // transitorio (Bling em pausa) — esses ficam com `eansCarregados` falso
    // de proposito
    if (IDX_PROD.itens.some(x => x.id && !x.eansCarregados)) {
      EAN_RODANDO = false;
      setTimeout(() => enriquecerEansEmBackground(), 1500);
    }
  })().catch(e => console.error('[PRODUTOS] enriquecimento EAN falhou:', e.message))
    .finally(() => { EAN_RODANDO = false; });
}

// v4.53 - cache do FORMATO de cada produto. A listagem do Bling nem sempre
// diz se e kit; o detalhe diz. Como o mesmo produto reaparece em varias
// buscas, guardamos o resultado (o formato de um produto quase nunca muda).
// v4.66 (porte da AMB b180-b182) - COMPONENTES DO KIT.
// O Bling entrega a estrutura do kit com o produto SO PELO ID (sem
// `codigo`), entao o mapeamento que exigia c.produto.codigo saia VAZIO:
// a mensagem nao citava a composicao e a tela nao tinha o que oferecer.
const SKU_POR_ID = new Map();          // idProduto -> { sku, nome, ts }
const COMPS_POR_KIT = new Map();       // idKit -> { itens, faltando, ts }
const KIT_TTL_MS = 6 * 60 * 60 * 1000;
const COMPONENTES_MAX = 12;
const COMPONENTES_PRAZO_MS = 8000;
function skuCacheGet(id) {
  const reg = id ? SKU_POR_ID.get(id) : null;
  if (!reg) return null;
  if (Date.now() - reg.ts > KIT_TTL_MS) { SKU_POR_ID.delete(id); return null; }
  return reg;
}
function skuCacheSet(id, sku, nome, imagem) {
  if (id && sku) SKU_POR_ID.set(id, { sku, nome: nome || '', imagem: imagem || null, ts: Date.now() });
}
function compsCacheGet(id) {
  const reg = id ? COMPS_POR_KIT.get(id) : null;
  if (!reg) return null;
  if (Date.now() - reg.ts > KIT_TTL_MS) { COMPS_POR_KIT.delete(id); return null; }
  return reg;
}
function extrairComponentes(det) {
  if (!det) return [];
  const lugares = [
    det.estrutura && det.estrutura.componentes,
    det.componentes,
    det.estrutura && det.estrutura.itens,
  ];
  for (const l of lugares) if (Array.isArray(l) && l.length) return l;
  return [];
}
// Devolve TAMBEM o que nao resolveu: entregar so as pecas resolvidas como
// se fossem a composicao inteira faria o estoquista lancar em metade do
// kit sem saber (falha do Bling, kit grande, ou o prazo estourando).
async function resolverComponentesKit(comps, limiteExterno) {
  const brutos = Array.isArray(comps) ? comps : [];
  const lista = brutos.filter(Boolean);
  // v4.68 (review do Codex) - entrada NULA na estrutura tambem e uma peca
  // que o operador nao vai ver: some do array mas entra em `faltando`,
  // senao a composicao seria dada como completa (e cacheada por 6h).
  const nulos = brutos.length - lista.length;
  // v4.69 (review do Codex) - quando o chamador ja abriu um prazo (a busca
  // da estrutura do kit), ele e REAPROVEITADO: antes a estrutura gastava 8s
  // e a resolucao das pecas abria outros 8s, entao um unico kit podia
  // segurar a busca por ~16s (e a busca visita ate 3 kits).
  const limite = limiteExterno || (Date.now() + COMPONENTES_PRAZO_MS);
  const alvos = lista.slice(0, COMPONENTES_MAX);
  const truncados = Math.max(0, lista.length - alvos.length);
  const out = [];
  let naoResolvidos = nulos;
  // v4.79 - MOTIVO de cada peca que nao entrou (prazo? erro? sem codigo?):
  // sem isso o aviso "nao consegui listar N peca(s)" nao da pra consertar
  const motivos = { nulos: nulos, prazo: 0, fila: 0, erro: 0, sem_sku: 0, truncados: 0, tentou_de_novo: 0 };
  for (const c of alvos) {
    const p = (c && c.produto) || {};
    const id = p.id || c.idProduto || c.produtoId || null;
    let sku = String(p.codigo || p.sku || '').trim();
    let falhouComponente = false;
let imagem = null;   // v4.84   // b196/v4.80 - motivo DESTE componente
    let nome = String(p.nome || p.descricao || '').trim();
    if (!sku && id) {
      const emCache = skuCacheGet(id);
      if (emCache) { sku = emCache.sku; nome = nome || emCache.nome; imagem = emCache.imagem || null; }
      else if (Date.now() >= limite) { naoResolvidos++; motivos.prazo++; falhouComponente = true; continue; }
      else {
        try {
          // v4.71 - a vaga na fila ja nasce dentro do prazo do kit
          if (!(await esperarVezDetalhe(limite - Date.now()))) { naoResolvidos++; motivos.fila++; falhouComponente = true; continue; }
          const restante = limite - Date.now();
          if (restante <= 0) { naoResolvidos++; motivos.prazo++; falhouComponente = true; continue; }
          // v4.79 - UMA SEGUNDA CHANCE dentro do prazo: o `semRetentativa`
          // (que evita requisicao orfa) fazia qualquer tropeco do Bling — um
          // 429 no meio da rajada da propria busca — virar "peca faltando"
          // na tela, mesmo com prazo de sobra. Foi o caso do kit que veio
          // com uma peca listada e a outra nao.
          let d = null;
          let falhouNoBling = false;
          for (let tentativa = 0; tentativa < 2; tentativa++) {
            // v4.80 (review do Codex) - CADA tentativa reserva sua vaga na
            // fila global (a 2a ia direto ao Bling depois do sleep fixo)
            if (tentativa > 0 && !(await esperarVezDetalhe(limite - Date.now()))) { motivos.fila++; break; }
            const sobra = limite - Date.now();
            if (sobra <= 300) { motivos.prazo++; break; }
            const rr = await comPrazo(
              chamarBling(`https://api.bling.com.br/Api/v3/produtos/${id}`, { timeout: sobra, semRetentativa: true }),
              sobra);
          d = (rr && rr.ok && rr.data && rr.data.data) || null;
          if (d) { falhouNoBling = false; break; }
          falhouNoBling = true;   // resposta !ok NAO lanca excecao
          // v4.81 (review do Codex) - so re-tenta o que PODE dar certo sem
          // mudar nada: 429/5xx/rede. Em 401 o semRetentativa impede a
          // renovacao do token (a 2a tentativa usaria o mesmo token morto) e
          // 404 e deterministico — re-tentar so gastava prazo do kit.
          const st = (rr && rr.status) || 0;
          if (st === 401 || st === 403 || st === 404) break;

            motivos.tentou_de_novo++;
            if (limite - Date.now() <= 900) break;
            // v4.82 (review do Codex) - so espera se AINDA VAI tentar: depois
            // da ultima tentativa os 600ms eram prazo do kit jogado fora.
            if (tentativa === 0) await new Promise(r2 => setTimeout(r2, 600));
          }
          if (falhouNoBling) { motivos.erro++; falhouComponente = true; }   // v4.80 - erro do Bling, nao "sem codigo"
          if (d) {
            sku = String(d.codigo || d.sku || '').trim();
            nome = nome || String(d.nome || d.descricao || '').trim();
            // v4.84 (pedido do Diego) - a PECA leva a propria foto: sem ela
            // o front caia na imagem do KIT e parecia que ele tinha
            // selecionado o kit inteiro em vez da lampada.
            imagem = imagemDoProduto(d) || null;
            skuCacheSet(id, sku, nome, imagem);
          }
        } catch (e) {
          // b197/v4.81 (review do Codex) - a falha LANCADA (prazo do comPrazo)
          // tambem marca ESTE componente: sem a flag ele era contado duas
          // vezes (erro + sem_sku) e o diagnostico ficava mentiroso.
          motivos.erro++;
          falhouComponente = true;
        }
      }
    }
    const q = Number(c && (c.quantidade || c.qtd)) || 1;
    if (sku) out.push({ sku, quantidade: q, nome, imagem: imagem || null });
    else {
        naoResolvidos++;
        // b196/v4.80 (review do Codex) - a classificacao e DESTE componente:
        // antes eu olhava contadores agregados, entao o erro de um componente
        // anterior impedia o proximo de ser contado como "sem codigo".
        if (!falhouComponente) motivos.sem_sku++;
      }
  }
  motivos.truncados = truncados;
  const faltando = naoResolvidos + truncados;
  if (faltando) console.log('[KIT] composicao incompleta: ' + faltando + ' peca(s) fora — ' + JSON.stringify(motivos));
  return { itens: out, faltando, motivos };
}

// v4.67 (review do Codex) - CADENCIA COMPARTILHADA pelo processo. A pausa
// fixa dentro de cada laco so espacava as chamadas DAQUELE laco: duas
// buscas simultaneas (ou a busca + o enriquecimento por EAN) somavam o
// dobro do ritmo na API do Bling. Agora o intervalo e global, como na AMB.
// b316 - ⚠️ O PASSO DAS FOTOS PRIORIZA QUEM ESTA NA TELA.
//
// [stated 13/09] "uns 70% sem imagem."
//
// A CAUSA, medida: a LISTAGEM do Bling nao devolve imagem — so o DETALHE de
// cada produto traz. Sao 1091 produtos a 350ms = 6,4 MINUTOS de trabalho
// continuo, e o Render REINICIA quando fica ocioso. O cache vive em
// memoria, entao cada reinicio joga tudo fora e o passo recomeca do zero.
//
// ⚠️ Com a conta em pausa (que e o estado atual), cada chamada ainda falha —
// e o passo varre na ordem do catalogo, gastando as poucas chamadas que
// passam em produtos que ninguem esta olhando.
//
// Enquanto nao ha tabela de cache no banco (migracao, que nao faco sozinho),
// o que da pra melhorar e a ORDEM: os SKUs que a tela pediu vao PRA FRENTE
// da fila. Assim as ~46 pecas do Estoque de Defeitos ganham foto em
// segundos, em vez de esperar a varredura chegar nelas.
const FOTOS_PEDIDAS = [];     // SKUs que alguma tela pediu e nao tinham foto
const DETALHE_INTERVALO_MS = 350;
let DETALHE_PROXIMO = 0;
// v4.71 (review do Codex) - a ESPERA NA FILA tambem conta no prazo: com
// concorrencia, a vaga podia sair depois do prazo do kit e cada peca
// gastava a espera inteira antes de desistir. Passando `prazoMs`, a vaga
// nem e reservada quando ja nasceria tarde (e a fila nao anda a toa).
async function esperarVezDetalhe(prazoMs) {
  const agora = Date.now();
  const alvo = Math.max(agora, DETALHE_PROXIMO);
  const espera = alvo - agora;
  if (prazoMs !== undefined && espera > Math.max(0, prazoMs)) return false;
  DETALHE_PROXIMO = alvo + DETALHE_INTERVALO_MS;
  if (espera > 0) await new Promise(r => setTimeout(r, espera));
  return true;
}
// v4.67 (review do Codex) - o prazo tambem vale pra requisicao JA EM VOO:
// o chamarBling nao tem timeout proprio, entao uma consulta travada
// seguraria o POST inteiro muito alem dos 8s prometidos.
async function comPrazo(promessa, ms) {
  let t;
  try {
    return await Promise.race([
      promessa,
      new Promise((_, rej) => { t = setTimeout(() => rej(new Error('prazo da consulta esgotado')), Math.max(500, ms)); }),
    ]);
  } finally { clearTimeout(t); }
}

// v4.72 (review do Codex) - o veredito de formato da GOOD nunca expirava:
// um 'E' antigo deixava o produto marcado como kit PARA SEMPRE e, com o
// card do kit nao-clicavel, o item ficava impossivel de escolher mesmo
// depois de virar simples no Bling. TTL igual ao da AMB.
const FORMATO_CACHE = new Map();          // id -> { fmt, ts }
const FORMATO_TTL_MS = 6 * 60 * 60 * 1000;
function formatoCacheGet(id) {
  const reg = id ? FORMATO_CACHE.get(id) : null;
  if (!reg) return undefined;
  if (Date.now() - reg.ts > FORMATO_TTL_MS) { FORMATO_CACHE.delete(id); return undefined; }
  return reg.fmt;
}
function formatoCacheSet(id, fmt) {
  if (id && fmt) FORMATO_CACHE.set(id, { fmt, ts: Date.now() });
}

/**
 * Tira da lista o que o estoquista nao pode lancar: KIT e COMPOSICAO.
 * Variacao passa. So consulta o detalhe de quem ainda nao esta no cache,
 * e no maximo dos primeiros 12 - o resto passa (melhor mostrar um kit
 * raro do que fazer 30 chamadas e a busca demorar).
 */
async function tirarKits(lista, diag) {
  const saida = [];
  let consultados = 0;
  for (const item of lista) {
    const id = item.id;
    if (!id) { saida.push(item); continue; }

    // v4.55 - a LISTAGEM as vezes ja denuncia o kit; se denunciar, nem
    // precisa consultar o detalhe
    let fmt = formatoCacheGet(id);
    if (fmt === undefined) {
      const fmtLista = String(item.formato || '').toUpperCase();
      const compLista = (item.estrutura && Array.isArray(item.estrutura.componentes))
        ? item.estrutura.componentes.length : 0;
      if (fmtLista === 'E' || compLista > 0) { fmt = 'E'; formatoCacheSet(id, 'E'); }
    }

    let det = null;
    if (fmt === undefined && consultados < 12) {
      consultados++;
      // ═══════════════════════════════════════════════════════════════
      // v4.55 - O CALCULO FICA SOZINHO NO SEU PROPRIO try.
      // Na versao anterior o codigo da FOTO morava dentro deste mesmo
      // bloco, e o catch fazia `fmt = 'S'`. Bastava qualquer erro depois
      // do calculo pra o 'E' ja apurado virar 'S' - e o kit voltava pra
      // lista. Agora nada que venha depois consegue mexer no veredito.
      // ═══════════════════════════════════════════════════════════════
      try {
        await esperarVezDetalhe();                      // v4.67 - ritmo global
        const rD = await chamarBling(`https://api.bling.com.br/Api/v3/produtos/${id}`);
        det = (rD.ok && rD.data && rD.data.data) || null;
        if (det) {
          const comp = (det.estrutura && Array.isArray(det.estrutura.componentes))
            ? det.estrutura.componentes.length : 0;
          fmt = comp > 0 ? 'E' : String(det.formato || 'S').toUpperCase();
          formatoCacheSet(id, fmt);      // so cacheia o que foi APURADO
        }
        if (diag) {
          diag.push({
            sku: item.sku, id,
            bling_ok: !!det,
            formato: det ? (det.formato || null) : null,
            componentes: det && det.estrutura && Array.isArray(det.estrutura.componentes)
              ? det.estrutura.componentes.length : null,
            veredito: fmt || 'indefinido',
          });
        }
      } catch (e) {
        if (diag) diag.push({ sku: item.sku, id, erro: String(e.message || e) });
      }
    }

    // a foto vem do mesmo detalhe, mas em bloco separado: se falhar aqui,
    // o veredito de kit continua de pe
    try {
      if (det && !item.imagem) {
        const img = imagemDoProduto(det);
        if (img) {
          item.imagem = img;
          if (item.sku) IMG_POR_SKU.set(String(item.sku).toUpperCase(), img);
        }
      }
    } catch (e) { /* sem foto nao muda o veredito */ }

    // v4.62 - o kit apurado no detalhe tambem fica NA LISTA, marcado
    // (antes era descartado; agora a explosao da gravacao precisa dele)
    // v4.71 (review do Codex) - veredito SIMPLES limpa marca de kit antiga:
    // o item pode chegar marcado (metadado da listagem, cache de outra
    // rodada) e sem isso seguiria com o rotulo 📦 e o card travado.
    if (fmt && fmt !== 'E' && item.ehKit) {
      item.ehKit = false;
      item.componentes = undefined;
      item.componentes_faltando = undefined;
      item.nome = String(item.nome || '').replace('📦 KIT · ', '');
    }
    if (fmt === 'E') {
      item.ehKit = true;
      if (String(item.nome || '').indexOf('📦 KIT · ') !== 0) item.nome = '📦 KIT · ' + (item.nome || '');
      // v4.66 - guarda a estrutura crua deste detalhe (se veio), pra a
      // composicao ser resolvida sem pedir o produto de novo
      if (det) item._compsCru = extrairComponentes(det);
    }
    saida.push(item);
  }
  // v4.66 (pedido do Diego, portado da AMB) - os kits que vao pra tela
  // levam a COMPOSICAO junto: o estoquista escolhe a peca no proprio card,
  // sem popup e sem precisar preencher e salvar antes.
  let kitsResolvidos = 0;
  // v4.69 - teto de tempo do laco INTEIRO, alem do prazo de cada kit: no
  // pior caso a busca nao fica presa somando os prazos dos 3 kits.
  const prazoLaco = Date.now() + COMPONENTES_PRAZO_MS * 2;
  for (const item of saida) {
    if (!item.ehKit || !item.id) continue;
    if (kitsResolvidos >= 3) break;      // kit e excecao numa busca de estoquista
    if (Date.now() >= prazoLaco) break;  // v4.69 - tempo do laco esgotado
    const doCache = compsCacheGet(item.id);
    if (doCache) {
      item.componentes = doCache.itens;
      item.componentes_faltando = doCache.faltando;
      kitsResolvidos++;
      continue;
    }
    // v4.69 - UM prazo unico para este kit: estrutura + resolucao das pecas
    const prazoKit = Math.min(Date.now() + COMPONENTES_PRAZO_MS, prazoLaco);
    let estruturaFalhou = false;   // v4.80
    let cru = item._compsCru;
    if (!cru || !cru.length) {
      try {
        // v4.72 - a vaga na fila NEM E RESERVADA se nascer depois do prazo
        if (!(await esperarVezDetalhe(prazoKit - Date.now()))) throw new Error('fila alem do prazo do kit');
        // v4.70 (review do Codex) - a ESPERA NA FILA conta no prazo: com
        // buscas concorrentes, o agendador podia segurar mais que o prazo
        // do kit e o `Math.max(500, ...)` do comPrazo ressuscitava meio
        // segundo extra. Passado o prazo, a consulta nem comeca.
        const restanteKit = prazoKit - Date.now();
        if (restanteKit <= 0) throw new Error('prazo do kit esgotado na fila');
        // v4.68 - o prazo vale TAMBEM pra esta consulta: ela e pre-requisito
        // da composicao e travava a busca inteira.
        // v4.71 - timeout REAL no axios (o race so ignorava a resposta)
        const rK = await comPrazo(
          chamarBling(`https://api.bling.com.br/Api/v3/produtos/${item.id}`, { timeout: restanteKit, semRetentativa: true }),
          restanteKit);
        // v4.81 (review do Codex) - resposta {ok:false} (429, rede, timeout)
        // NAO lanca: sem isto o log dizia "Bling devolveu sem componentes"
        // quando na verdade a CONSULTA falhou — diagnostico errado.
        if (!rK || !rK.ok) estruturaFalhou = true;
        const dK = (rK && rK.ok && rK.data && rK.data.data) || null;
        cru = extrairComponentes(dK);
      } catch (e) { cru = null; estruturaFalhou = true; }   // v4.80
    }
    if (!cru || !cru.length) {
      // v4.80 (review do Codex) - a falha ao buscar a ESTRUTURA do kit
      // ficava MUDA: sem componentes, sem motivo, sem log — justamente uma
      // das causas plausiveis do kit que apareceu sem peca. Agora ela se
      // declara igual as outras, e a tela mostra o aviso.
      item.componentes = [];
      item.componentes_faltando = 1;
      item.componentes_motivo = { estrutura_falhou: estruturaFalhou ? 1 : 0, estrutura_vazia: estruturaFalhou ? 0 : 1 };
      console.log('[KIT] nao consegui a estrutura do kit ' + item.id + ' — '
        + (estruturaFalhou ? 'consulta falhou/prazo' : 'Bling devolveu sem componentes'));
      kitsResolvidos++;
      continue;
    }
    if (cru && cru.length) {
      const rC = await resolverComponentesKit(cru, prazoKit);
      item.componentes = rC.itens;
      item.componentes_faltando = rC.faltando;
      item.componentes_motivo = rC.motivos;   // v4.79 - diagnostico na resposta
      // v4.67 (review do Codex) - SO A COMPOSICAO COMPLETA vira cache de 6h.
      // Guardar a parcial fazia a proxima busca cair no cache e nunca mais
      // tentar as pecas que faltaram — o "tente de novo em instantes" da
      // tela viraria mentira por 6 horas.
      if (rC.faltando === 0) COMPS_POR_KIT.set(item.id, { itens: rC.itens, faltando: 0, ts: Date.now() });
    }
    kitsResolvidos++;
  }
  for (const item of saida) delete item._compsCru;
  return saida;
}

app.get('/api/produtos/buscar', requerEstoquista, async (req, res) => {
  // v4.55 - ?debugkit=1 mostra o que o Bling respondeu sobre cada produto
  // (formato, quantos componentes, veredito). Serve pra descobrir POR QUE
  // um kit passou, em vez de ficar no chute.
  const _diagKit = req.query.debugkit ? [] : null;
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ ok: true, produtos: [] });
  const alvo = normProd(q);
  const out = [];
  const vistos = new Set();
  const push = (p) => {
    const sku = String(p.sku || p.codigo || '').trim();
    if (!sku || vistos.has(sku)) return;
    // v4.53 - SEM KIT E SEM COMPOSICAO. Variacao PODE.
    // Regra do Diego: no estoque e na nota fiscal quem figura e sempre o
    // produto simples. Um kit (ex: LPR40x2 = 2x LPR40) nao existe como
    // peca na prateleira - se o estoquista lancar defeito nele, a baixa
    // sai errada. Ja variacao (cor/tamanho) e produto de verdade e vale.
    // ATENCAO: a LISTAGEM do Bling nem sempre traz o campo `formato` -
    // por isso o kit LPR40x2 passava batido. Quando o campo nao vem, o
    // produto e conferido no DETALHE (com cache) mais abaixo.
    if (String(p.tipo || 'P').toUpperCase() === 'S') return;      // servico
    const fmt = String(p.formato || '').toUpperCase();
    // v4.62 - o KIT agora APARECE marcado (a gravacao oferece a explosao
    // em N unidades do produto simples); esconder deixava a explosao sem
    // caminho. Pai de variacao e servico seguem fora.
    const ehKitLista = fmt === 'E'
      || !!(p.estrutura && Array.isArray(p.estrutura.componentes) && p.estrutura.componentes.length);
    vistos.add(sku);
    out.push({ sku, ehKit: ehKitLista, nome: (ehKitLista ? '📦 KIT · ' : '') + (p.nome || p.descricao || ''), ean: p.ean || p.gtin || '', id: p.id || null, imagem: p.imagem || IMG_POR_SKU.get(sku.toUpperCase()) || imagemDoProduto(p) || null });
  };
  try {
    // v4.01 - EAN: a LISTAGEM do Bling nao devolve o gtin (so o detalhe de cada
    // produto traz), entao o indice local nunca acha por EAN. Quando o termo
    // parece um codigo de barras, perguntamos direto ao Bling pelos filtros
    // dedicados - e se um deles responder, ja resolve.
    // b295 - ⚠️ O INDICE LOCAL VEM PRIMEIRO. ANTES, SO DEPOIS DO BLING.
    //
    // [stated 11/09] "demorou 1 minuto +- pra buscar 1 produto (...) No
    // checkout offline (...) aparece rapidao o resultado da busca"
    //
    // A rota JA TINHA o indice local (`IDX_PROD`, milhares de produtos em
    // memoria) — mas so consultava DEPOIS de tentar 3 chamadas ao Bling.
    // Cada uma passa pela fila do porteiro e paga a latencia da API. Por
    // isso o checkout, que consulta o indice direto, e "rapidao".
    //
    // ⚠️ O BLING CONTINUA COMO RESERVA: se o indice nao tem o produto, ou
    // ainda esta montando, o fluxo antigo roda igual. So deixou de ser o
    // PRIMEIRO a ser tentado.
    // b303 - ⚠️ AVISA ANTES DE IR NO BLING, nao depois.
    //
    // [stated 11/09] "Buscando no Bling... demorando mto"
    //
    // O aviso de "montando o catalogo" existia — mas SO DEPOIS de tentar
    // o Bling, que e justamente a parte lenta. Enquanto o indice monta
    // (~1-2 min apos o boot, e o Render reinicia quando fica ocioso),
    // cada busca ia pra fila e o dono ficava olhando "Buscando...".
    //
    // ⚠️ Agora ele sabe NA HORA por que esta lento, e pode esperar sem
    // achar que travou.
    // b306 - ⚠️ COBRE A JANELA INTEIRA, nao so o "construindo".
    //
    // [stated 13/09] "agora ta demorando mto pra achar o produto (...)
    // pq isso? que inferno."
    //
    // Meu aviso anterior so pegava `construindo: true`. Mas ENTRE o boot
    // e os 20s do agendamento, `ts` e null e `construindo` e FALSE —
    // entao a busca passava direto e ia no Bling, que e lento.
    //
    // ⚠️ E ISSO ACONTECE DEPOIS DE CADA DEPLOY. Fizemos dezenas hoje, e
    // o dono caiu nessa janela varias vezes sem entender por que.
    //
    // Agora: sem indice montado, DISPARO a construcao na hora (nao
    // espero o agendamento) e aviso. Fica rapida em 1-2 min, e ele sabe
    // por que esperar em vez de achar que travou.
    //
    // revisao Codex #265 (P1): `IDX_PROD.ts` fica preenchido MESMO quando a
    // construcao falha (construirIndiceProdutos grava ts e erro juntos —
    // ver b305 acima). O gate `!IDX_PROD.ts` sozinho tratava essa falha
    // como indice pronto, entao a busca caia direto no Bling de novo — o
    // MESMO sintoma que este bloco existe pra evitar. O criterio de
    // "montado" e o mesmo que `tentarConstruirIndice` usa: ts SEM erro.
    if (!IDX_PROD.ts || IDX_PROD.erro) {
      tentarConstruirIndice('busca chegou antes do indice');
      return res.json({
        ok: true,
        produtos: [],
        indexando: true,
        dica: 'Estou montando o catálogo de produtos agora (leva 1-2 min '
          + 'depois que o serviço acorda). Tenta de novo em instantes — '
          + 'aí a busca fica instantânea.',
      });
    }

    if (IDX_PROD.ts && Array.isArray(IDX_PROD.itens) && IDX_PROD.itens.length) {
      const achados = [];
      for (const it of IDX_PROD.itens) {
        const skuIt = String(it.sku || it.codigo || '');
        if (normProd(skuIt) === alvo
          || (it.eans || []).includes(q)
          || normProd(it.ean) === alvo
          || normProd(it.nome || '').includes(alvo)) {
          achados.push(it);
          if (achados.length >= 12) break;
        }
      }
      if (achados.length) {
        for (const it of achados) push(it);
        if (out.length) {
          console.log(`[PRODUTOS] "${q}" resolvido pelo INDICE (${out.length}) — sem ir no Bling`);
          return res.json({ ok: true, produtos: (await tirarKits(out, _diagKit)).slice(0, 10) });
        }
      }
    }
    
    const pareceEan = /^\d{8,14}$/.test(q);
    if (pareceEan) {
      for (const filtro of ['gtin', 'codigo']) {
        const rE = await chamarBling(`https://api.bling.com.br/Api/v3/produtos?${filtro}=${encodeURIComponent(q)}&limite=10`);
        if (rE.ok) {
          for (const p of (rE.data?.data || [])) {
            // so aceita se o produto realmente casar com o termo (o Bling as
            // vezes ignora o filtro e devolve a listagem padrao)
            if (normProd(p.gtin).includes(alvo) || normProd(p.codigo).includes(alvo)) push(p);
          }
        }
        if (out.length > 0) break;
        await new Promise(r2 => setTimeout(r2, 200));
      }
      // ultimo recurso: confere o detalhe dos candidatos por codigo
      if (out.length === 0) {
        const rC = await chamarBling(`https://api.bling.com.br/Api/v3/produtos?codigo=${encodeURIComponent(q)}&limite=5`);
        for (const p of ((rC.ok && rC.data?.data) || [])) {
          if (!p.id) continue;
          const rD = await chamarBling(`https://api.bling.com.br/Api/v3/produtos/${p.id}`);
          const det = rD.ok ? (rD.data?.data || {}) : {};
          if (normProd(det.gtin).includes(alvo) || normProd(det.gtinEmbalagem).includes(alvo)) push({ ...p, gtin: det.gtin });
        }
      }
      if (out.length > 0) {
        return res.json({ ok: true, produtos: (await tirarKits(out, _diagKit)).slice(0, 30), diag_kit: _diagKit || undefined, via: 'ean_bling' });
      }

      // v4.02 - o filtro de EAN do Bling nao e confiavel (documentado no
      // projeto Localizacao x Estoque). A fonte boa e o indice enriquecido
      // com o detalhe de cada produto.
      // v4.04 - NAO espera o indice construir (isso derrubava a requisicao)
      if (!IDX_PROD.ts && !IDX_PROD.construindo) { tentarConstruirIndice('busca pediu'); }
      for (const p of IDX_PROD.itens) {
        if ((p.eans || []).includes(q) || normProd(p.ean) === alvo) push(p);
        if (out.length >= 10) break;
      }
      if (out.length > 0) {
        return res.json({ ok: true, produtos: (await tirarKits(out, _diagKit)).slice(0, 30), diag_kit: _diagKit || undefined, via: 'ean_indice' });
      }
      // ainda montando o catalogo? avisa em vez de dizer que nao existe
      if (IDX_PROD.construindo || !IDX_PROD.ts) {
        return res.json({ ok: true, produtos: [], indexando: true, dica: 'Estou montando o catálogo agora. Tenta de novo em 1 minuto, ou busca pelo SKU/nome.' });
      }
      // ainda indexando? avisa em vez de dizer que nao existe
      if (!EAN_PROGRESSO.concluido && EAN_PROGRESSO.total > 0) {
        const pct = Math.round((EAN_PROGRESSO.feitos / EAN_PROGRESSO.total) * 100);
        return res.json({
          ok: true,
          produtos: [],
          indexando: true,
          dica: `Ainda estou lendo os códigos de barras do catálogo (${pct}% — ${EAN_PROGRESSO.feitos} de ${EAN_PROGRESSO.total}). Tenta daqui a pouco, ou busca pelo SKU/nome que já funciona.`,
        });
      }
      enriquecerEansEmBackground();
    }

    // 1) match exato pelo codigo - o caminho mais rapido (bipou ou digitou o SKU)
    const rSku = await chamarBling(`https://api.bling.com.br/Api/v3/produtos?codigo=${encodeURIComponent(q)}&limite=20`);
    if (rSku.ok) {
      for (const p of (rSku.data?.data || [])) {
        if (normProd(p.codigo).includes(alvo) || normProd(p.nome).includes(alvo)) push(p);
      }
    }
    // 2) indice local: TODAS as palavras do termo tem que aparecer (em
    // qualquer ordem/posicao). Assim "arandela 60" acha "Luminaria Arandela
    // 60cm Parede", e "930b" acha "930bPRETO-1xLed-1xGarra".
    // v4.04 - NAO espera o indice construir (isso derrubava a requisicao)
    if (!IDX_PROD.ts && !IDX_PROD.construindo) { tentarConstruirIndice('busca pediu'); }
    const palavras = alvo.split(/\s+/).filter(Boolean);
    for (const p of IDX_PROD.itens) {
      if (out.length >= 30) break;
      if (palavras.every(w => p.busca.includes(w))) push(p);
    }
    return res.json({
      ok: true,
      produtos: (await tirarKits(out, _diagKit)).slice(0, 30),
      diag_kit: _diagKit || undefined,
      dica: (out.length === 0 && /^\d{8,14}$/.test(q))
        ? 'O Bling nao devolveu esse EAN na busca. Tenta pelo SKU ou por parte do nome do produto.'
        : null,
      indice: { total: IDX_PROD.itens.length, idade_min: IDX_PROD.ts ? Math.round((Date.now() - IDX_PROD.ts) / 60000) : null, erro: IDX_PROD.erro },
    });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v4.13 - limpa o HTML das mensagens do ML e resume o caso em portugues.
function limparHtmlML(t) {
  return String(t || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// Cache do contexto da reclamacao (o caso nao muda depois de fechado)
const CLAIM_CTX = new Map();
async function contextoDaReclamacao(claimId) {
  const k = String(claimId || '');
  if (!k) return null;
  if (CLAIM_CTX.has(k)) return CLAIM_CTX.get(k);
  const ctx = { claim_id: k, motivo: null, pontos: [], pacote_consolidado: false, sem_custo_pra_voce: false, resolucao: null };
  try {
    const rc = await chamarML(`https://api.mercadolibre.com/post-purchase/v1/claims/${k}`);
    if (rc.ok && rc.data) {
      ctx.resolucao = rc.data.resolution?.reason || null;
      ctx.reason_id = rc.data.reason_id || null;
      ctx.status_claim = rc.data.status || null;
    }
    const rm = await chamarML(`https://api.mercadolibre.com/post-purchase/v1/claims/${k}/messages`);
    const msgs = (rm.ok && Array.isArray(rm.data)) ? rm.data : [];
    const textoTudo = msgs.map(m => String(m.message || '')).join(' ');
    // os <li> da mensagem do mediador sao o resumo do caso
    const lis = [...textoTudo.matchAll(/<li>([\s\S]*?)<\/li>/gi)].map(m => limparHtmlML(m[1])).filter(Boolean);
    ctx.pontos = lis.slice(0, 4);
    ctx.pacote_consolidado = /consolidad|um .{0,3}nico pacote|mesmo pacote/i.test(textoTudo);
    ctx.sem_custo_pra_voce = /n.{0,3}o precisa pagar nada|cobre todos os custos/i.test(textoTudo);
    // motivo em linguagem do galpao
    const t = limparHtmlML(textoTudo).toLowerCase();
    if (/arrepend|desist|n.{0,3}o quer mais/.test(t)) ctx.motivo = 'arrependimento';
    else if (/defeito|avaria|quebrad|trincad|n.{0,3}o funciona|n.{0,3}o liga|n.{0,3}o acende/.test(t)) ctx.motivo = 'defeito';
    else if (/diferente|errado|n.{0,3}o .{0,3}o que/.test(t)) ctx.motivo = 'item_errado';
    else if (/incomplet|falta/.test(t)) ctx.motivo = 'incompleto';
    if (!ctx.motivo && ctx.resolucao === 'item_returned') ctx.motivo = 'devolvido';
  } catch (e) { /* melhor sem contexto do que quebrar o bipe */ }
  CLAIM_CTX.set(k, ctx);
  return ctx;
}

// v4.12/4.13 - MOTIVO DA DEVOLUCAO com dados confirmados no ML: `classificarMotivoDevolucao` mora em lib/motivo-devolucao.js
// (Codex A350, 24/12), a mesma funcao da AMB e da Girassol.

// v4.15 - DIAGNOSTICO DO ALERTA: por que a contagem de dias ainda erra.
// Mostra, item a item, de onde saiu a data usada - e testa o /history do
// shipment de devolucao pra ver se ele responde a data certa.
// b302 - /api/debug/alerta-datas foi pra lib/rotas-debug.js (fatia 4)

// v4.22 - MANDAR PRA FILA DE NF direto do alerta. Cria o registro como se
// tivesse sido triado, com TODOS os itens da venda - e ele cai na fila
// "Aprovadas - aguardando NF", onde o Diego ja escolhe o deposito e emite.
// Regra dele: venda sem NF nao passa - se nao achou, e problema do app.
/* b509 - DE-PARA DE SKU na GOOD (auditoria multiempresa de 02/10: so a AMB/Girassol tinha). Mesma tela e mesmas
   rotas da AMB, com a biblioteca unica lib/sku-depara.js (empresa como parametro). Tabela sku_depara criada
   pelo dono em 02/10 (like sku_depara_amb). */
const skuDeparaGOOD = require('./lib/sku-depara').criarSkuDepara({ obterDb: () => supabase, tabelaDepara: 'sku_depara', tabelaDevolucoes: 'devolucoes', colunaData: 'created_at' });
// b512 - de-para, parte 2 (auditoria multiempresa): a GOOD APLICA a ligacao ao gravar a triagem — o SKU antigo
// (produto renomeado no Bling) grava como o ATUAL, que e o que comanda a NF de devolucao e o estoque. Igual a
// AMB/Girassol (b258). De-para e ajuda: falha nele NUNCA trava o registro (grava o SKU como veio).
async function skuAtualGOOD(sku) {
  if (!sku) return sku;
  try { const r = await skuDeparaGOOD.resolverSku(sku); return (r && r.trocado && r.sku) ? r.sku : sku; } catch (e) { return sku; }
}
app.get('/api/admin/sku-depara', requerAdmin, async (req, res) => { res.json(await skuDeparaGOOD.listarDepara()); });
app.post('/api/admin/sku-depara', requerAdmin, async (req, res) => {
  const b = req.body || {};
  const r = await skuDeparaGOOD.salvarDepara({ sku_antigo: b.sku_antigo || b.antigo, sku_atual: b.sku_atual || b.atual, produto_id: b.produto_id || null, quem: req.usuario || null });
  res.status(r.ok ? 200 : 400).json(r);
});
app.get('/api/admin/sku-depara/retroativo', requerAdmin, async (req, res) => { res.json(await skuDeparaGOOD.corrigirSkusAntigos({ aplicar: false })); });
app.post('/api/admin/sku-depara/retroativo', requerAdmin, async (req, res) => { res.json(await skuDeparaGOOD.corrigirSkusAntigos({ aplicar: true })); });
app.delete('/api/admin/sku-depara/:sku', requerAdmin, async (req, res) => { res.json(await skuDeparaGOOD.apagarDepara(req.params.sku)); });

app.post('/api/admin/espreita/lancar-nf', requerAdmin, async (req, res) => {
  const pedidos = Array.isArray(req.body?.pedidos) ? req.body.pedidos : [];
  if (pedidos.length === 0) return res.status(400).json({ ok: false, erro: 'nenhum pedido selecionado' });
  const criados = [], semNf = [], jaExistiam = [], falhas = [];

  for (const orderId of pedidos.slice(0, 40)) {
    try {
      const oid = String(orderId).trim();
      // ja foi triado antes?
      const { data: existe } = await supabase.from('devolucoes').select('id').eq('order_id', oid).limit(1);
      if (existe && existe.length) { jaExistiam.push(oid); continue; }

      const rO = await chamarML(`https://api.mercadolibre.com/orders/${oid}`);
      if (!rO.ok || !rO.data) { falhas.push({ pedido: oid, erro: 'nao achei a venda no ML' }); continue; }
      const od = rO.data;

      // NF da venda - obrigatoria
      let nf = null;
      const shipIda = od.shipping?.id;
      if (shipIda) {
        const rN = await buscarNFnoML(shipIda);
        if (rN.ok && rN.data?.fiscal_key) {
          const ch = String(rN.data.fiscal_key);
          nf = { chave: ch, numero: ch.slice(25, 34).replace(/^0+/, ''), serie: ch.slice(22, 25).replace(/^0+/, '') || '1' };
        }
      }
      if (!nf) { semNf.push(oid); continue; }

      // v4.24 - BUSCA O ID DA NF NO BLING. Sem ele o gerador de devolucao
      // trabalha as cegas e a nota sai SEM VINCULO com a venda original (foi
      // o que aconteceu: as devolucoes saíram "Nao vinculado" no Bling).
      // Codex A300 (23/12/2026): a busca devolve `match`/`candidatas` e aqui se lia `nf`/`data` — a nota achada era
      // jogada fora (e a série ia no lugar da data). Agora é o resolvedor único (lib/nf-venda-vinculo.js): pela CHAVE.
      let vinculoNF = null;
      try {
        vinculoNF = await resolverNFdaVenda({ chave: nf.chave, numero: nf.numero, serie: nf.serie });
        const nfB = vinculoNF.estado === 'achada' ? vinculoNF.nf : null;
        if (nfB && nfB.id) {
          nf.id_bling = String(nfB.id);
          nf.link_danfe = nfB.linkDanfe || nfB.link_danfe || null;
          nf.valor = nfB.valorNota || nfB.valor || null;
          nf.data_emissao = nfB.dataEmissao || nfB.data_emissao || null;
        }
      } catch (e) { vinculoNF = { estado: 'indisponivel', motivo: e.message }; /* segue sem o id; o gerador ainda tenta pela chave */ }

      const b = od.buyer || {};
      const itens = od.order_items || [];
      const qtdTotal = itens.reduce((a, x) => a + (x.quantity || 0), 0);
      const primeiro = itens[0] || {};
      const resumoItens = itens.map(x => `${x.quantity || 1}x ${x.item?.seller_sku || x.item?.seller_custom_field || '?'} - ${x.item?.title || ''}`).join(' | ');

      const { data: novo, error } = await supabase.from('devolucoes').insert([{
        shipment_id: String(shipIda || oid),
        order_id: oid,
        pack_id: od.pack_id ? String(od.pack_id) : null,
        buyer_id: b.id ? String(b.id) : null,
        buyer_nome: [b.first_name, b.last_name].filter(Boolean).join(' ') || b.nickname || null,
        buyer_nickname: b.nickname || null,
        produto_titulo: primeiro.item?.title || null,
        produto_mlb: primeiro.item?.id || null,
        produto_sku: primeiro.item?.seller_sku || primeiro.item?.seller_custom_field || null,
        produto_qtd: qtdTotal || 1,
        produto_valor_unit: primeiro.unit_price || null,
        nf_numero: nf.numero,
        nf_serie: nf.serie,
        nf_chave: nf.chave,
        nf_id_bling: nf.id_bling || null,     // v4.24: sem isso a devolucao sai sem vinculo
        nf_link_danfe: nf.link_danfe || null,
        nf_valor: nf.valor || null,
        nf_data_emissao: nf.data_emissao || null,
        tipo: 'aprovado',
        status: 'pendente',
        funcionario: req.usuario || 'admin',
        problema_descricao: `[LANCADO DO PAINEL A ESPREITA por ${req.usuario || 'admin'}] itens da venda: ${resumoItens}`,
      }]).select().single();

      if (error) { falhas.push({ pedido: oid, erro: error.message }); continue; }
      criados.push(Object.assign({ pedido: oid, id: novo.id, nf: nf.numero, id_bling: nf.id_bling || null, itens: itens.length, qtd: qtdTotal },
        nf.id_bling ? {} : { vinculo_nf: (vinculoNF && vinculoNF.estado) || 'indisponivel', vinculo_motivo: (vinculoNF && vinculoNF.motivo) || null }));
      await new Promise(r => setTimeout(r, 250));
    } catch (e) { falhas.push({ pedido: String(orderId), erro: e.message }); }
  }

  return res.json({
    ok: true,
    criados: criados.length, detalhe_criados: criados,
    sem_nf: semNf, ja_existiam: jaExistiam, falhas,
    aviso: semNf.length ? 'Estas vendas nao tem NF identificada no app - confira no Bling antes de emitir' : null,
  });
});

// v4.24 - REPARO dos cards que ja foram criados sem o id da NF no Bling.
// Sao os 14 que ficaram na fila: sem esse id o gerador emitiu a devolucao
// sem vinculo com a nota de venda.
app.post('/api/admin/reparar-nf-bling', requerAdmin, async (req, res) => {
  // Codex A300 (23/12/2026): o corpo foi pra lib/nf-venda-vinculo.js — o mesmo resolvedor da espreita, a gravação
  // conferida e "não consegui ler" separado de "não está no Bling".
  try {
    const r = await repararVinculoNF({ supabase, tabela: 'devolucoes', resolver: resolverNFdaVenda, limite: req.query.n || 10 });
    return res.status(r.ok ? 200 : (r.status || 500)).json(r.ok ? r : { ok: false, erro: r.erro });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v4.26 - DIAGNOSTICO SHOPEE: 39 devolucoes aparecem "em transito ha 80-118
// dias", mas pelo menos uma (260323UXCCNA3X) foi devolvida em 11/04. O status
// ACCEPTED que eu uso nao e o final. Esta rota mostra o objeto CRU que a
// Shopee devolve, pra achar o campo que diz que acabou - e o id interno da
// solicitacao, pro link da reclamacao que o Diego pediu.
// b302 - /api/debug/shopee-return foi pra lib/rotas-debug.js (fatia 4)

// v4.28 - SONDAGEM: como o Bling lista as NFs de DEVOLUCAO (entrada)?
// Objetivo: cruzar o "a espreita" com as notas de devolucao ja emitidas -
// se a NF de devolucao existe no Bling, o produto ja chegou, mesmo que o
// marketplace ainda nao tenha atualizado. Testa os filtros reais antes de
// construir, pra nao chutar.
// v4.50 - INDICE de pedidos que ja tem NF de devolucao emitida. O detalhe de
// cada nota de entrada traz numeroPedidoLoja (= o pedido do marketplace, ex
// 2000017611449926). Cruzando com o a espreita, sabemos quais devolucoes ja
// foram resolvidas - inclusive as antigas, de antes do app de triagem.
const NF_DEV_INDICE = new Map();     // pedido -> { nf, data, contato, sku }

// v4.51 - CACHE do resultado final do a espreita (o painel montado, pronto).
// Montar o a espreita e caro (junta 3 marketplaces, enriquece cliente/NF).
// Guardamos a ultima resposta boa e servimos ela instantaneo enquanto uma nova
// e montada em background. Assim o painel abre rapido mesmo com muitos itens.
let ESP_CACHE = null;            // ultima resposta boa (objeto json)
let ESP_CACHE_TS = 0;           // quando foi montada
let ESP_MONTANDO = null;        // promessa em voo (evita montar 2x ao mesmo tempo)
// v4.51.1 - so aceita cachear um resultado se as 3 fontes principais estao
// quentes. Sem isso, um pre-aquecimento que rodou antes da Magalu esquentar
// cacheava a Magalu VAZIA e servia por 3 min (bug: os Magalu sumiam).
function contarPorMarketplace(r) {
  const c = { magalu: 0, ml: 0, shopee: 0 };
  // b306 (Codex, P2): SEM `entregues_recentes` aqui, um marketplace com
  // estrela mas ZERO em_transito nao tinha protecao nenhuma contra o
  // "desabou" — uma busca vazia PASSAGEIRA (fonte fria) apagava a lista de
  // recentes inteira, e a estrela sumia sem a fonte ter caido de verdade.
  const arr = [
    ...((r && r.em_transito) || []),
    ...((r && r.entregues_recentes) || []),
  ];
  for (const d of arr) { if (c[d.marketplace] != null) c[d.marketplace]++; }
  return c;
}
function guardarCacheEspreita(r) {
  if (!r || !r.ok) return false;
  // primeira vez: aceita
  if (!ESP_CACHE) { ESP_CACHE = r; ESP_CACHE_TS = Date.now(); return true; }
  // se o cache ja esta velho, qualquer resultado novo e melhor - aceita
  if ((Date.now() - ESP_CACHE_TS) > ESP_CACHE_TTL) { ESP_CACHE = r; ESP_CACHE_TS = Date.now(); return true; }
  // cache recente: protege contra a fonte DESABAR a zero (o bug dos Magalu
  // sumindo). So bloqueia quedas bruscas: o cache tinha varios (>=2) e o novo
  // veio ZERO - sinal de fonte que ainda nao aqueceu. Variacao de 1 e normal.
  const novo = contarPorMarketplace(r);
  const velho = contarPorMarketplace(ESP_CACHE);
  const desabou = (velho.magalu >= 2 && novo.magalu === 0) ||
                  (velho.ml >= 2 && novo.ml === 0) ||
                  (velho.shopee >= 2 && novo.shopee === 0);
  if (desabou) return false;   // mantem o cache anterior (a fonte deve estar fria)
  ESP_CACHE = r; ESP_CACHE_TS = Date.now();
  return true;
}
// b816 (V-31, 02/12): 3 -> 15 min, junto com o relogio do preAquecerEspreita (la embaixo). Medido no Supabase (log
// de 24 h, dado do dono): 98% do LOG do projeto do Devolucoes eram as consultas da espreita — ~11.700/dia, cada uma
// com a lista inteira de pedidos na URL —, remontada a cada 3 min nas 3 empresas, de madrugada inclusive. O log
// estava em ~2 GB/mes contra 1 GB do plano gratis (a cota de log passa a valer no comeco de 2027). As fontes (ML,
// Shopee, Magalu) so se atualizam a cada 25-30 min, entao remontar mais vezes que isso nao traz nada novo. O painel
// continua abrindo na hora (serve o cache) e cada abertura dispara a remontagem por tras, como antes.
const ESP_CACHE_TTL = 15 * 60 * 1000;   // 15 min: abaixo disso, serve o cache na hora (mesmo relogio do pre-aquecimento)
let NF_DEV_INDICE_TS = 0;
let NF_DEV_CARREGANDO = null;
const NF_DEV_TTL = 15 * 60 * 1000;
// b339 - estados novos do indice (ver comentario do montarIndiceNFDevolucao)
let NF_DEV_SEM_PEDIDO = [];      // notas de devolucao SEM numero de pedido
let NF_DEV_IGNORADAS = {};       // natureza -> quantas ficaram de fora
let NF_DEV_CACHE_OK = false;     // o build terminou (vazio de verdade tambem vale)

/** b339 - INDICE DAS NOTAS DE DEVOLUCAO (GOOD). Fatia 2a de 2 (backend).
 *
 *  Ate a b338 este indice lia `tipo=1` CRAVADO. A sonda da b338 mediu nesta
 *  conta e o resultado foi o mesmo da AMB: **tipo=1 e "Venda de mercadorias -
 *  Saida"** (200 de 200 notas) e **tipo=0 sao as ENTRADAS** — "Devolucao de
 *  Mercadoria - Entrada" (173), "Compra de Mercadorias - Entrada" (22, Amazon)
 *  e "Devolucao de mercadorias" (5). Ou seja: o indice vinha comparando NOTA DE
 *  VENDA com pedido de devolucao e nunca casou nada — o aviso "ja tem NF" nunca
 *  funcionou na GOOD, e 178 notas de devolucao ficavam invisiveis.
 *
 *  Duas envs (as duas com padrao medido, entao o comportamento nao depende de
 *  configurar nada):
 *   - GOOD_NF_ENTRADA_TIPO         (padrao '0')
 *   - GOOD_NATUREZAS_DEVOLUCAO_IDS (padrao '5776118802,15110882187')
 *  Tipo=0 traz TAMBEM compra de fornecedor: sem o filtro de natureza, uma
 *  entrada da Amazon com numero de pedido diria "ja tem NF de devolucao" pra
 *  uma venda que ainda precisa da nota. O que fica de fora e contado em
 *  `naturezas_ignoradas`, que a rota expoe — e por ali que se descobre uma
 *  natureza legitima faltando na env.
 */
// 31/12/2026 - A LEITURA GUARDADA das notas de devolucao (lista por fatias de data + detalhe que nao e relido) e a
// RETOMADA: montagem que ficou parcial (Bling fora, deploy, queda) e refeita sozinha, de 2 em 2 minutos, ate fechar.
const leituraNfDevGood = require('./lib/nf-dev-leitura').criar({
  armazem: require('./lib/armazem-indices').criarArmazem({ obterSupabase: () => supabase, chave: 'good' }),
  chamar: (caminho, opcoes) => chamarBling('https://api.bling.com.br/Api/v3' + caminho, opcoes),
  tipo: () => String(FICHA_GOOD.fiscal.nfEntradaTipo() || '0'),
  dias: () => 180,
  rotulo: 'GOOD/NF-DEV',
});
let NF_DEV_RETOMADA = null, NF_DEV_RETOMADAS_SEGUIDAS = 0;
const NF_DEV_RETOMADAS_MAX = 15;   // ~30 min tentando sozinho; passou disso, espera o painel pedir de novo (nao fica em laco eterno no Bling)
function retomarIndiceNFDevolucao(emMs) {
  if (NF_DEV_RETOMADA || NF_DEV_RETOMADAS_SEGUIDAS >= NF_DEV_RETOMADAS_MAX) return;
  NF_DEV_RETOMADAS_SEGUIDAS++;
  NF_DEV_RETOMADA = setTimeout(() => { NF_DEV_RETOMADA = null; montarIndiceNFDevolucao().catch(() => {}); }, emMs || 2 * 60 * 1000);
  if (NF_DEV_RETOMADA.unref) NF_DEV_RETOMADA.unref();
}
// no boot: se a ultima montagem ficou pela metade (deploy ou queda no meio), continua de onde parou
async function retomarIndiceNFDevolucaoNoBoot() {
  if (await leituraNfDevGood.carregar() && leituraNfDevGood.pendente()) retomarIndiceNFDevolucao(1000);
}

async function montarIndiceNFDevolucao(maxPaginas) {
  // b339 - o guard usava NF_DEV_INDICE.size: se as notas recentes fossem todas
  // sem pedido, o mapa ficava vazio e CADA request remontava tudo, ignorando o
  // TTL. A flag diz "o build terminou", independente do formato do resultado.
  if ((Date.now() - NF_DEV_INDICE_TS) < NF_DEV_TTL && NF_DEV_CACHE_OK) return;
  if (NF_DEV_CARREGANDO) return NF_DEV_CARREGANDO;
  NF_DEV_CARREGANDO = (async () => {
    const novo = new Map();
    const semPedido = [];
    const ignoradas = {};
    try {
      // b339 r2 (Codex #82): fracao <1 ou negativo sobrevivia ao `|| 5` (sao
      // truthy), o laco nao rodava nenhuma vez e o resultado VAZIO substituia o
      // indice bom — com a flag nova, cacheado por 15 min: o painel passaria a
      // dizer que nenhuma devolucao tem nota.
      const pedidas = Math.floor(Number(maxPaginas));
      const paginas = Math.min(Number.isFinite(pedidas) && pedidas >= 1 ? pedidas : 5, 15);
      const tipoEntrada = String(FICHA_GOOD.fiscal.nfEntradaTipo() || '0');
      const idsDevolucao = String(FICHA_GOOD.fiscal.naturezasDevolucaoIds() || '5776118802,15110882187')
        .split(',').map((x) => x.trim()).filter(Boolean);
      const DESCARTAVEL = new Set([2, 9]);   // cancelada e denegada nao valem como "ja tem nota"
      let falhaLista = false, falhasDetalhe = 0;

      // 1) lista as notas de entrada (so id + numero, rapido)
      // 31/12/2026 - a lista SEM data so trazia o ultimo mes. Agora vem por fatias de data ate 180 dias, e o detalhe de
      // cada nota fica GUARDADO (lib/nf-dev-leitura.js): nota ja lida nao e lida de novo, e o que foi lido sobrevive a
      // deploy e queda (o dono: "se entrar deploy cair etc, refaz ... pra refazer ate acabar"). `paginas` segue aceito
      // na rota, mas quem limita agora e a janela de dias.
      void paginas; void tipoEntrada;
      const L = await leituraNfDevGood.listar();
      // queda do Bling na lista (ou lista cortada no teto) nao vira "lista vazia": a montagem fica PARCIAL e e refeita
      if (L.falhou || L.truncada) falhaLista = true;
      const ids = L.ids.filter((n) => !DESCARTAVEL.has(Number(n.situacao)));
      // queda logo na listagem: mantem o indice anterior e nao marca cache bom,
      // pra proxima chamada tentar de novo em vez de servir vazio por 15 min.
      // (Codex #758) e TAMBEM agenda a nova tentativa: quem chamou pode ter sido a retomada automatica, e sem isto uma
      // unica falha passageira da lista parava a recuperacao ate alguem abrir o painel
      if (falhaLista && !ids.length) { retomarIndiceNFDevolucao(); return; }

      // 2) detalha cada nota pra pegar o numeroPedidoLoja (em lotes, com pausa)
      for (const it of ids) {
        try {
          const rD = await leituraNfDevGood.detalhe(it);   // do guardado, ou do Bling (a pausa entre chamadas e da peca)
          if (!rD.ok) { falhasDetalhe++; continue; }
          const d = rD.data?.data || {};
          if (DESCARTAVEL.has(Number(d.situacao != null ? d.situacao : it.situacao))) continue;
          // b339 r2 (Codex #82): o Bling as vezes manda naturezaOperacao como
          // TEXTO em vez de objeto — a rota /api/admin/nfs-devolucao logo abaixo
          // ja trata esse formato. Sem normalizar, id e descricao vinham
          // undefined e ate "Devolucao de Mercadoria - Entrada" era ignorada.
          const natBruta = d.naturezaOperacao || it.natureza || null;
          const nat = (typeof natBruta === 'string')
            ? { id: null, descricao: natBruta }
            : natBruta;
          const natId = String((nat && nat.id) || '');
          const ehDevolucao = (natId && idsDevolucao.indexOf(natId) >= 0)
            || /devolu/i.test(String((nat && nat.descricao) || ''));
          const pedido = String(d.numeroPedidoLoja || '').replace(/\s/g, '');
          if (!ehDevolucao) {
            ignoradas[natId || 'sem_natureza'] = (ignoradas[natId || 'sem_natureza'] || 0) + 1;
          } else {
            const base = {
              nf: it.numero, id: String(it.id),
              serie: it.serie != null ? it.serie : (d.serie != null ? d.serie : null),
              data: (it.dataEmissao || '').slice(0, 10),
              contato: it.contato,
              sku: (Array.isArray(d.itens) && d.itens[0]) ? d.itens[0].codigo : null,
              skus: (Array.isArray(d.itens) ? d.itens : []).map(i => String((i && i.codigo) || '').trim()).filter(Boolean),
              chave: d.chaveAcesso || null,
              natureza: nat ? { id: nat.id != null ? nat.id : null, descricao: nat.descricao || null } : null,
            };
            // forma antiga preservada (nf, data, contato, sku, chave) + campos novos
            if (pedido) novo.set(pedido, base);
            else semPedido.push(base);   // fica pronto pro casamento da fatia 2b
          }
        } catch (e) { falhasDetalhe++; }
      }
      NF_DEV_INDICE.clear();
      for (const [k, v] of novo) NF_DEV_INDICE.set(k, v);
      NF_DEV_SEM_PEDIDO = semPedido;
      NF_DEV_IGNORADAS = ignoradas;
      NF_DEV_CACHE_OK = true;
      // build incompleto vale, mas com validade curta: nem serve resultado
      // furado por 15 min, nem remonta centenas de notas a cada request.
      const parcial = falhaLista || falhasDetalhe > 0;
      NF_DEV_INDICE_TS = parcial ? (Date.now() - NF_DEV_TTL + 2 * 60 * 1000) : Date.now();
      // 31/12/2026 - guarda o que foi lido e, se ficou parcial, REFAZ SOZINHO ate acabar (so le o que faltou)
      await leituraNfDevGood.fechar(!parcial);
      if (parcial) retomarIndiceNFDevolucao(); else NF_DEV_RETOMADAS_SEGUIDAS = 0;
    } catch (e) { retomarIndiceNFDevolucao(); /* mantem o indice anterior, e tenta de novo (com o limite de tentativas) */ }
    finally { NF_DEV_CARREGANDO = null; }
  })();
  return NF_DEV_CARREGANDO;
}

// rota: dispara/consulta o indice. O front chama e depois cruza com o a espreita.
// b250.3 - MIGRAR AS ENV VARS SOZINHO. [stated] "eu crio só a key, e vc faz
// algum sisteminha que pega e já preenche o value lá dentro do render não?"
//
// Melhor: ele nao precisa nem criar a chave. O `atualizarTokensNoRender` faz
// GET de todas e PUT do conjunto — var que nao existe e ACRESCENTADA. Entao
// a rota le o valor que ja esta no processo sob o nome antigo e grava sob o
// novo. Zero digitacao, e nenhum segredo passa por mim ou pelo chat.
//
// ⚠️ COMECE PELA SIMULACAO (`?simular=1`): mostra o plano sem gravar nada.
// E ⚠️ o Render REINICIA o servico ao mudar env var — rodar fora do horario
// do galpao (a regra da cota vale aqui tambem).
// b326 - ⚠️ O POST e o caminho pra GRAVAR de verdade.
//
// Mesma logica do GET, mas so roda com POST explicito: prefetch, crawler e
// preview de link nao disparam POST.
app.post('/api/admin/migrar-envs', requerAdmin, async (req, res) => {
  const { migrarEnvsDaGood } = require('./lib/migrar-envs');
  const gravar = !!(req.body && (req.body.gravar === true || req.body.gravar === '1'));
  if (!gravar) {
    return res.status(400).json({
      ok: false,
      erro: 'mande {"gravar":true} no corpo pra confirmar — este endpoint '
        + 'altera env vars e REINICIA o servico',
    });
  }
  try {
    const r = await migrarEnvsDaGood({ gravar: true });
    console.log('[MIGRAR-ENVS] gravado por POST');
    return res.json(r);
  } catch (e) {
    return res.status(500).json({ ok: false, erro: String(e.message || e) });
  }
});

app.get('/api/admin/migrar-envs', requerAdmin, async (req, res) => {
  const { migrarEnvsDaGood } = require('./lib/migrar-envs');
  // b250.4 (Codex, P2): GET nao muta sem pedido EXPLICITO. Com cookie
  // `SameSite=Lax`, uma navegacao de outro site pra esta URL levaria o
  // cookie junto — e gravaria credencial e reiniciaria o servico sem ele
  // pedir. Agora o padrao e simular; gravar exige `?gravar=1`.
  // b326 - ⚠️ P2 DA AUDITORIA: GET NAO GRAVA MAIS.
  //
  // Esta rota alterava variaveis do Render e REINICIAVA o servico com um
  // `?gravar=1` na URL. GET tem que ser seguro: navegador faz prefetch,
  // crawler visita, link compartilhado abre, e o historico guarda.
  //
  // ⚠️ Bastava alguem colar o link num chat que renderiza preview pra
  // derrubar o servico no meio do expediente.
  //
  // Agora o GET so SIMULA. Pra gravar de verdade, POST — que nao e
  // disparado por prefetch nem por abrir link.
  const gravar = false;   // ⚠️ GET nunca grava; use o POST abaixo
  if (req.query.gravar === '1' || req.query.gravar === 'true') {
    return res.status(405).json({
      ok: false,
      erro: 'gravar por GET nao e mais aceito (o navegador pode disparar '
        + 'sozinho, e o link fica no historico). Use POST nesta mesma rota.',
      como: 'POST /api/admin/migrar-envs com {"gravar":true}',
      simulacao: 'GET sem ?gravar mostra o que SERIA feito',
    });
  }
  try {
    const r = await migrarEnvsDaGood(_attRender, { simular: !gravar });
    if (!gravar) r.como_gravar = 'confira o plano acima e repita a URL com &gravar=1';
    return res.json(r);
  } catch (e) {
    return res.status(500).json({ ok: false, erro: e.message });
  }
});

app.get('/api/admin/indice-nf-devolucao', requerAdmin, async (req, res) => {
  try {
    // 31/12/2026 - a 1a montagem dos 180 dias le centenas de notas e passa de um minuto: a rota espera ate 25 s e
    // responde com o que ha, dizendo que ainda esta montando (a montagem segue sozinha por tras)
    NF_DEV_RETOMADAS_SEGUIDAS = 0;   // o admin pediu: as tentativas automaticas voltam a valer
    await Promise.race([montarIndiceNFDevolucao(Number(req.query.paginas || 5)), new Promise((r) => setTimeout(r, 25000))]);
    const mapa = {};
    for (const [ped, info] of NF_DEV_INDICE) mapa[ped] = info;
    return res.json({ ok: true, total: NF_DEV_INDICE.size, atualizado_em: NF_DEV_INDICE_TS,
      montando: !!NF_DEV_CARREGANDO, leitura: leituraNfDevGood.estado(),
      tipo_usado: String(FICHA_GOOD.fiscal.nfEntradaTipo() || '0'),   // b339
      pedidos: mapa,
      sem_pedido: NF_DEV_SEM_PEDIDO,                 // b339 - o painel usa na fatia 2b
      naturezas_ignoradas: NF_DEV_IGNORADAS,         // b339 - calibragem da env
      cache_ok: NF_DEV_CACHE_OK,
      idade_ms: Math.max(0, Date.now() - NF_DEV_INDICE_TS) });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v4.48 - lista as NFs de DEVOLUCAO (entrada) do Bling pra cruzar com o a
// espreita. Cada nota de entrada referencia a NF de venda original; com isso
// sabemos quais devolucoes ja foram resolvidas (nota emitida) mesmo as antigas.
app.get('/api/admin/nfs-devolucao', requerAdmin, async (req, res) => {
  try {
    const paginas = Math.min(Number(req.query.paginas || 3), 10);
    const todas = [];
    for (let p = 1; p <= paginas; p++) {
      const r = await chamarBling(`https://api.bling.com.br/Api/v3/nfe?tipo=1&pagina=${p}&limite=100`);
      const lista = (r.ok && r.data?.data) || [];
      if (!lista.length) break;
      for (const n of lista) {
        todas.push({
          id: n.id, numero: n.numero, serie: n.serie,
          situacao: n.situacao, dataEmissao: n.dataEmissao,
          natureza: n.naturezaOperacao?.descricao || (typeof n.naturezaOperacao === 'string' ? n.naturezaOperacao : null),
          chave: n.chaveAcesso || null,
          contato: n.contato?.nome || null,
          numeroPedidoLoja: n.numeroLoja || n.numeroPedidoLoja || null,
          valor: n.valorNota || n.valor || null,
        });
      }
      if (lista.length < 100) break;
    }
    // detalhar ATE 3 notas pra ver o padrao (numeroPedidoLoja, chave referenciada, itens)
    let detalheExemplo = null;
    let detalhes3 = [];
    if (todas.length && req.query.detalhe === '1') {
      for (let k = 0; k < Math.min(3, todas.length); k++) {
        const rDx = await chamarBling(`https://api.bling.com.br/Api/v3/nfe/${todas[k].id}`);
        const dx = rDx.ok ? (rDx.data?.data || {}) : {};
        var ch44 = [];
        (function procura(o, path) {
          if (!o || typeof o !== 'object') return;
          for (var kk in o) { var vv = o[kk];
            if (typeof vv === 'string' && /^\d{44}$/.test(vv)) ch44.push({ campo: (path ? path + '.' : '') + kk, chave: vv });
            else if (typeof vv === 'object') procura(vv, (path ? path + '.' : '') + kk); }
        })(dx, '');
        detalhes3.push({
          numero: dx.numero,
          numeroPedidoLoja: dx.numeroPedidoLoja || null,
          contato: dx.contato?.nome || null,
          chaveAcesso_propria: dx.chaveAcesso || null,
          chaves_44_no_detalhe: ch44,
          qtd_itens: Array.isArray(dx.itens) ? dx.itens.length : 0,
          primeiro_item: (Array.isArray(dx.itens) && dx.itens[0]) ? { descricao: dx.itens[0].descricao, codigo: dx.itens[0].codigo } : null,
          observacoes: (dx.observacoes || '').slice(0, 200),
        });
        await new Promise(r => setTimeout(r, 200));
      }
    }
    if (false) {
      const rD = await chamarBling(`https://api.bling.com.br/Api/v3/nfe/${todas[0].id}`);
      const d = rD.ok ? (rD.data?.data || {}) : {};
      // varre atras de QUALQUER chave de NFe (44 digitos) e do pedido no detalhe
      var chaves44 = [];
      var procura = function (o, path) {
        if (!o || typeof o !== 'object') return;
        for (var k in o) {
          var v = o[k];
          if (typeof v === 'string' && /^\d{44}$/.test(v)) chaves44.push({ campo: (path ? path + '.' : '') + k, chave: v });
          else if (typeof v === 'object') procura(v, (path ? path + '.' : '') + k);
        }
      };
      procura(d, '');
      detalheExemplo = {
        id: d.id, numero: d.numero,
        numeroPedidoLoja: d.numeroPedidoLoja || null,
        contato: d.contato?.nome || null,
        chaveAcesso_propria: d.chaveAcesso || null,
        chaves_44_no_detalhe: chaves44,          // pode ter a chave da NF de venda referenciada
        tem_itens: Array.isArray(d.itens) ? d.itens.length : 0,
        primeiro_item: (Array.isArray(d.itens) && d.itens[0]) ? { descricao: d.itens[0].descricao, codigo: d.itens[0].codigo, valor: d.itens[0].valor } : null,
        observacoes: (d.observacoes || '').slice(0, 300),
      };
    }
    return res.json({
      ok: true,
      total: todas.length,
      dica: 'adicione &detalhe=1 pra ver os campos do detalhe de uma nota (achar a referencia ao pedido)',
      notas: todas,
      detalhes3,
      detalhe_exemplo: detalheExemplo,
    });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// b302 - /api/debug/bling-nf-devolucao foi pra lib/rotas-debug.js (fatia 4)

// v4.10 - DIAGNOSTICO: o que da pra saber sobre o MOTIVO da devolucao antes
// do estoquista abrir o pacote. Testa cada fonte e diz o que veio e o que foi
// negado - sem chutar. Uso: /api/debug/motivo-devolucao?order=2000017466406326
//                       ou /api/debug/motivo-devolucao?claim=5546944136
// b302 - /api/debug/motivo-devolucao foi pra lib/rotas-debug.js (fatia 4)

// v4.01 - diagnostico do EAN: mostra QUAIS campos a listagem do Bling devolve
// e testa os filtros dedicados, pra parar de adivinhar.
// b302 - /api/debug/bling-ean foi pra lib/rotas-debug.js (fatia 4)

// diagnostico do indice de produtos
// b302 - /api/debug/produtos-indice foi pra lib/rotas-debug.js (fatia 4)

// v3.96 - LANCAR DEFEITO manualmente (produto que ja esta no galpao, sem
// passar por devolucao). So aceita SKU que existe no Bling - assim a relacao
// nunca fica com codigo inventado.
app.post('/api/defeitos/adicionar', requerEstoquista, exigirFotosValidas, async (req, res) => {
  const sku = String(req.body?.sku || '').trim();
  const defeito = String(req.body?.defeito || '').trim();
  const localizacao = String(req.body?.localizacao || '').trim();
  const qtd = Math.max(1, parseInt(req.body?.qtd, 10) || 1);
  if (!sku || !defeito) return res.status(400).json({ ok: false, erro: 'informe o produto e o defeito' });
  // v4.09 - localizacao OBRIGATORIA: sem ela o item nao entra na consulta de
  // localizacao e a peca some do mapa. Validado tambem aqui porque celular
  // com tela em cache burlaria a checagem do navegador.
  if (!localizacao) return res.status(400).json({ ok: false, erro: 'informe ONDE VAI GUARDAR o produto' });
  try {
    // valida o SKU no Bling (nunca grava codigo que nao existe)
    // b298 - ⚠️ O INDICE LOCAL RESOLVE O SKU, SEM IR NO BLING.
    //
    // [stated 11/09] "pra gravar q ta o problema so, ta demorado d+ pra
    // gravar"
    //
    // A gravacao fazia TRES esperas na fila do porteiro:
    //   1. `buscarProdutoBlingPorSku` -> 2 chamadas (lista + detalhe)
    //   2. o detalhe pra saber se e KIT -> 1 chamada
    // Com a conta apertada, cada uma custa segundos ou minutos.
    //
    // ⚠️ E O PRODUTO JA FOI ESCOLHIDO NA BUSCA: o front manda o SKU de um
    // item que a lista devolveu, e o indice local tem o `id` dele. Nao ha
    // por que perguntar ao Bling quem e o produto.
    //
    // O Bling continua como RESERVA: SKU que o indice nao tem (produto
    // novo, indice ainda montando) cai no caminho antigo.
    //
    // revisao Codex #253 (P2): o match NAO PODE IGNORAR ACENTO. `normProd`
    // usa NFD pra tolerar CAIXA, mas junto com isso funde SKUs que so
    // diferem no acento (ex: "ABCA" e "ABCÁ") - o `.find()` pegaria o
    // primeiro da lista, um produto ERRADO. `buscarProdutoBlingPorSku` (o
    // caminho antigo, lib/bling.js) nunca fez isso: so tenta exato e
    // depois so-caixa. Replico o mesmo criterio aqui.
    let rP = null;
    let prodViaIndice = false;
    if (IDX_PROD.ts && Array.isArray(IDX_PROD.itens)) {
      const skuClean = sku.trim();
      const skuUpper = skuClean.toUpperCase();
      const doIndice = IDX_PROD.itens.find(
        (it) => String(it.sku || it.codigo || '').trim() === skuClean)
        || IDX_PROD.itens.find(
        (it) => String(it.sku || it.codigo || '').trim().toUpperCase() === skuUpper);
      if (doIndice && doIndice.id) {
        rP = { ok: true, produto: {
          id: doIndice.id,
          codigo: doIndice.sku,
          nome: doIndice.nome,
          gtin: doIndice.ean || null,
        } };
        prodViaIndice = true;
        console.log(`[DEFEITOS] SKU ${sku} resolvido pelo INDICE (sem ir no Bling)`);
      }
    }
    if (!rP) rP = await buscarProdutoBlingPorSku(sku);
    const prod = rP.ok ? rP.produto : null;
    if (!prod) return res.status(400).json({ ok: false, erro: `SKU "${sku}" nao encontrado no Bling` });

    // ═══════════════════════════════════════════════════════════════════
    // v4.53 - TRAVA DE KIT NA GRAVACAO.
    // O filtro da busca ja tira os kits da lista, mas isso e conveniencia:
    // se um escapar (o Bling nem sempre manda o `formato` na listagem), o
    // estoquista olha a foto, nao repara, e lanca o kit. Aqui e o ponto
    // que nao depende de ele reparar - e a peca de verdade e sempre o
    // produto SIMPLES, que e o que figura no estoque e na nota.
    // ═══════════════════════════════════════════════════════════════════
    try {
      // b295 - ⚠️ CACHE DO DETALHE: a composicao de um produto quase nao muda.
      //
      // [stated 11/09] "pra gravar tambem ta super demorado. ja passaram 2
      // minutos e nao grava"
      //
      // Esta chamada descobre se o produto e KIT (pra oferecer o lançamento
      // por componente) — necessaria. Mas ela espera na FILA do porteiro do
      // Bling, e com a conta apertada isso custa minutos.
      //
      // Guardo o detalhe por 6h: o mesmo SKU lançado de novo (que e o caso
      // comum — varias pecas do mesmo produto) nao paga a espera.
      if (!global._DET_PROD_CACHE) global._DET_PROD_CACHE = new Map();
      const _cacheKey = 'det:' + prod.id;
      const _emCache = global._DET_PROD_CACHE.get(_cacheKey);
      let rDet;
      if (_emCache && (Date.now() - _emCache.ts) < 6 * 3600 * 1000) {
        rDet = _emCache.r;
        console.log('[DEFEITOS] detalhe do produto veio do cache (sem ir no Bling)');
      } else {
        rDet = await chamarBling(`https://api.bling.com.br/Api/v3/produtos/${prod.id}`);
        // ⚠️ so guardo resposta BOA: erro em cache viraria erro permanente
        if (rDet && rDet.ok) global._DET_PROD_CACHE.set(_cacheKey, { ts: Date.now(), r: rDet });
      }
      // revisao Codex #253 (P2): o indice e populado so no BOOT (ou rebuild
      // manual de debug) - se o produto foi excluido/renomeado no Bling
      // depois disso, o indice segue "achando" ele valido, e esta chamada
      // de detalhe e o UNICO ponto que ainda fala com o Bling de verdade
      // pra esse SKU. Um 404 aqui, resolvido pelo indice, e DETERMINISTICO
      // (mesmo criterio usado em resolverComponentesKit: 404 nao se
      // resolve tentando de novo): produto sumiu. Sem isto, o catch
      // generico ali embaixo engolia o erro e o defeito era gravado pra um
      // SKU que nao existe mais - a validacao que a rota promete.
      if (prodViaIndice && rDet && rDet.ok === false && rDet.status === 404) {
        return res.status(400).json({
          ok: false,
          erro: `SKU "${sku}" nao encontrado no Bling (indice local desatualizado - tente novamente)`,
        });
      }
      const det = (rDet.ok && rDet.data && rDet.data.data) || null;
      const comps = extrairComponentes(det);   // v4.66 - tolerante ao formato
      const ehKit = comps.length > 0 || String((det && det.formato) || '').toUpperCase() === 'E';
      if (ehKit) {
        // se der, ja diz QUAL produto simples ele deve usar no lugar
        // v4.66 - componentes resolvendo id -> SKU (o Bling manda so o id)
        const resolucao = await resolverComponentesKit(comps);
        const componentesDet = resolucao.itens;
        const sugestoes = componentesDet.map(c => `${c.quantidade}x ${c.sku}`);
        return res.status(400).json({
          ok: false,
          erro: `"${prod.codigo || sku}" e um KIT, nao um produto simples.`
            + (sugestoes.length ? ` Ele e composto por ${sugestoes.join(' + ')}.` : '')
            + ' Lance o defeito no produto simples - e ele que existe na prateleira,'
            + ' no estoque e na nota fiscal.',
          kit: true,
          componentes: sugestoes,
          kit_sku: prod.codigo || sku,
          componentes_det: componentesDet,
          // v4.66 - a tela precisa saber que a composicao veio INCOMPLETA
          composicao_completa: resolucao.faltando === 0,
          componentes_faltando: resolucao.faltando,
        });
      }
    } catch (e) { /* se o Bling nao responder, segue - nao trava o galpao */ }
    // v4.50 - as FOTOS do defeito e o retorno com o numero da peca (a
    // etiqueta imprime "PECA #N" e o card mostra as fotos)
    const fotos = Array.isArray(req.body?.fotos) ? req.body.fotos.filter(Boolean) : [];
    const { data: criado, error } = await supabase.from('devolucoes').insert([{
      // v3.97 - tipo PROPRIO: defeito de estoque NAO entra na fila de
      // "Problemas reportados" (aquela e a fila fiscal do Diego, de produto
      // que voltou de venda e precisa de NF de devolucao). Este aqui nao tem
      // NF de venda nem cliente - e controle interno de estoque.
      // b294 - ⚠️ `shipment_id` E OBRIGATORIO NA TABELA, E DEFEITO DE
      // ESTOQUE NAO TEM ENVIO.
      //
      // O erro que o dono viu, agora legivel gracas a b293:
      //   null value in column "shipment_id" violates not-null constraint
      //
      // A tabela `devolucoes` nasceu pra retorno de VENDA — todo registro
      // vinha com envio. O defeito de estoque e controle INTERNO: nao tem
      // venda, nem cliente, nem envio. A coluna continua exigindo valor.
      //
      // ⚠️ NAO USO NULO NEM STRING VAZIA: gero um id proprio e RECONHECIVEL
      // (`DEF-<timestamp>-<aleatorio>`). Assim:
      //   - a restricao do banco e respeitada sem migracao
      //   - quem olhar a tabela SABE que aquilo nao e um envio de verdade
      //   - nao colide com shipment do ML (que e so digito)
      //
      // 📌 O certo a longo prazo e a coluna aceitar nulo pra este `tipo`,
      // mas isso e migracao no banco de producao — anotado, nao feito de
      // madrugada.
      shipment_id: 'DEF-' + Date.now() + '-'
        + Math.random().toString(36).slice(2, 8).toUpperCase(),
      // b297 - ⚠️ 'defeito_estoque' NAO PASSA NO CHECK DE `tipo`.
      //
      // Terceiro erro de banco seguido (e a mensagem legivel entregou de
      // novo): violates check constraint "devolucoes_tipo_check".
      //
      // ⚠️ O CODIGO LE `defeito_estoque` em varios lugares, mas a TABELA
      // nunca aceitou gravar esse valor. Os 45 defeitos que existem hoje
      // vieram da TRIAGEM, com `tipo: 'problema'` — e e assim que a caixa
      // de Estoque de Defeitos os acha:
      //   ATIVOS = 'and(tipo.eq.problema,status.eq.concluido),...'
      //
      // Entao gravo o par que a caixa JA procura e que a tabela JA aceita:
      // `tipo: 'problema'` + `status: 'concluido'`. Conferi que 'problema'
      // e gravado noutro ponto do server (logo passa no check).
      //
      // 📌 O certo a longo prazo e a tabela aceitar `defeito_estoque` —
      // migracao em producao, anotada.
      tipo: 'problema',
      // b296 - ⚠️ 'registrado' NAO PASSA NO CHECK DA TABELA.
      //
      // O erro que o dono viu (legivel gracas a b293):
      //   new row violates check constraint "devolucoes_status_check"
      //
      // A coluna `status` tem lista fechada de valores. Varri o que o
      // codigo LE: pendente, concluido, cancelled, delivered,
      // waiting_seller. 'registrado' era o UNICO uso no repo inteiro — foi
      // escrito sem conferir a lista.
      //
      // ⚠️ E NAO MUDA COMPORTAMENTO: o defeito de estoque e filtrado pelo
      // TIPO (`tipo === 'defeito_estoque'`), nunca pelo status — conferi os
      // 2 lugares que o leem (server.js:3738 e 5309). `pendente` e o que os
      // outros 6 inserts usam.
      // ⚠️ b297: 'concluido' PORQUE a caixa procura o PAR
      // (tipo=problema E status=concluido). Com 'pendente', o defeito
      // gravaria mas NAO APARECERIA na lista — pior que falhar.
      status: 'concluido',
      funcionario: req.usuario,
      produto_sku: String(prod.codigo || sku),
      produto_titulo: prod.nome || null,
      // b292 - ⚠️ `produto_ean` NAO EXISTE NA TABELA, e derrubava o
      // lançamento inteiro:
      //   "Could not find the 'produto_ean' column of 'devolucoes'"
      //
      // Escrita e NUNCA LIDA — varri o repo e nenhum lugar consulta essa
      // coluna. Foi acrescentada no insert sem a migracao correspondente,
      // e o erro so aparece na hora de GRAVAR: o dono preenche tudo,
      // clica em lançar, e leva a mensagem do Postgres na cara.
      //
      // ⚠️ O EAN NAO SE PERDE: ele ja vai na RESPOSTA (`ean:` abaixo), que
      // e o que a tela usa pra montar a etiqueta. Removo do insert em vez
      // de criar coluna que ninguem le.
      problema_descricao: `[LANCADO MANUAL por ${req.usuario}] ${defeito}`,
      localizacao: localizacao || null,
      defeito_qtd: qtd,
      problema_fotos: fotos.length ? fotos : null,
    }]).select().limit(1);
    if (error) {
      // b294 - ⚠️ SE FALTAR OUTRA COLUNA OBRIGATORIA, DIGA QUAL E O QUE E.
      //
      // A tabela `devolucoes` nasceu pra retorno de VENDA, e o defeito de
      // estoque nao preenche 14 das colunas que a triagem preenche
      // (buyer_*, nf_*, order_id, pack_id...). Se outra delas tambem for
      // NOT NULL, o erro vem UMA DE CADA VEZ — e o dono descobre no tapa,
      // perdendo o preenchimento a cada tentativa.
      //
      // Nao da pra saber daqui QUAIS sao obrigatorias (so o banco sabe, e
      // e o de producao). Entao entrego a mensagem util: o Postgres diz a
      // coluna, e eu explico por que ela falta.
      const falta = /null value in column "(\w+)"/.exec(error.message || "");
      // b296 - ⚠️ CHECK constraint tambem, nao so NOT NULL.
      //
      // O dono levou DOIS erros de banco seguidos: primeiro coluna
      // obrigatoria, depois valor fora da lista aceita. Eu so tratava o
      // primeiro — o segundo saiu cru na tela.
      const checkRuim = /violates check constraint "(\w+)"/.exec(error.message || "");
      return res.status(500).json({
        ok: false,
        erro: checkRuim
          ? 'o banco recusou um valor pela regra "' + checkRuim[1]
            + '" — e limitacao da tabela, nao do que voce digitou. '
            + 'Me manda esta mensagem.'
          : falta
          ? 'a coluna "' + falta[1] + '" e obrigatoria na tabela, e o '
            + 'lançamento de defeito nao tem esse dado (defeito de estoque '
            + 'nao vem de venda). Me manda esta mensagem.'
          : error.message,
        coluna_faltando: falta ? falta[1] : null,
        regra_violada: checkRuim ? checkRuim[1] : null,
      });
    }
    const linha = (criado || [])[0] || null;
    return res.json({
      ok: true,
      sku: prod.codigo || sku, nome: prod.nome || null,
      ean: prod.gtin || prod.ean || null, qtd,
      peca_id: linha ? linha.id : null,
      registro: linha,
      gravado: linha ? {
        defeito: linha.problema_descricao || null,
        quantidade: linha.defeito_qtd,
        fotos: Array.isArray(linha.problema_fotos) ? linha.problema_fotos.length : 0,
      } : null,
    });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v3.89 - LOCALIZACAO DEFEITOS: consulta do estoque de defeitos (so itens
// que tem localizacao preenchida), agrupavel por SKU ou por local.
app.get('/api/defeitos', requerEstoquista, async (req, res) => { // v3.90: estoquista consulta (so tem acesso a triagem)
  try {
    const { data, error } = await supabase
      .from('devolucoes')
      .select('id, created_at, tipo, produto_titulo, produto_sku, nf_numero, localizacao, defeito_qtd, problema_descricao, status, estado_atual, shipment_id')
      .in('tipo', ['problema', 'defeito_estoque']) // v3.97: devolucao com defeito + defeito lancado do estoque
      .not('localizacao', 'is', null)
      .neq('localizacao', '')
      // b312 (revisao Codex #269, P2) - idem ao /api/defeitos/por-sku: o
      // filtro da marca de exclusao (b311, abaixo) rodava em JS DEPOIS do
      // .limit(1000) - com 1000+ linhas excluidas na frente da ordenacao,
      // a janela inteira podia ser so exclusao e peca ativa mais antiga
      // nem chegava a esta resposta. Filtrar no banco, antes do .limit.
      .or('estado_atual.is.null,estado_atual.not.ilike.%REGISTRO EXCLUIDO%')
      .order('localizacao', { ascending: true })
      .limit(1000);
    if (error) {
      const m = String(error.message || '');
      if (/localizacao|defeito_qtd/.test(m) && /column|does not exist|schema cache/i.test(m)) {
        return res.status(500).json({ ok: false, erro: 'Colunas localizacao/defeito_qtd ainda nao existem - rode o SQL.' });
      }
      return res.status(500).json({ ok: false, erro: m });
    }
    // v3.98 - REGRA DE NEGOCIO: defeito vindo de DEVOLUCAO so existe de verdade
    // na tabela de defeitos depois que o Diego emite a NF e conclui - e ai que o
    // item foi liquidado e foi pro deposito DEFEITO (e nao pro GERAL, que volta
    // pra venda). Defeito lancado do ESTOQUE entra na hora (nao depende de NF).
    // b312 (revisao Codex #269, P2) - `todos` ja vem sem quem tem a marca de
    // exclusao (filtro de banco acima): alem de sanar o problema do
    // .limit(), isso tira a peca excluida do `aguardandoNF` tambem - ela
    // nao esta mais "aguardando" nada, foi decidida (exclusao), igual
    // 'cancelled'/'delivered' abaixo ja tratavam pro fallback por status.
    const todos = data || [];
    // b305 (revisao Codex #264) - 'cancelled' e 'delivered' sao sentinelas
    // do lib/defeitos-ciclo.js (excluido/decidido via status, quando o tipo
    // nao passa no check da tabela): ja foram decididos, nao estao
    // esperando NF nenhuma. Sem esta excecao, toda peca excluida ou
    // recuperada/descartada por esse fallback inflava este contador.
    const aguardandoNF = todos.filter(x => x.tipo === 'problema'
      && x.status !== 'concluido' && x.status !== 'cancelled' && x.status !== 'delivered').length;
    const liberados = todos
      .filter(x => x.tipo === 'defeito_estoque' || x.status === 'concluido');

    const q = String(req.query.q || '').trim().toUpperCase();
    let itens = liberados.map(d => ({
      id: d.id,
      quando: d.created_at,
      produto: d.produto_titulo || null,
      sku: d.produto_sku || null,
      nf: d.nf_numero || null,
      local: d.localizacao || null,
      qtd: d.defeito_qtd || null,
      defeito: (d.problema_descricao || '').replace(/^\[RE-BIPE\]\s*/, '').replace(/^\[Reportado por [^\]]+\]\s*/, '').replace(/^\[LANCADO MANUAL por [^\]]+\]\s*/, ''),
      // b298 (revisao Codex #252) - idem ao /api/defeitos/por-sku acima:
      // `tipo` nao distingue mais, o shipment_id sintetico sim.
      origem: ehDefeitoDeEstoqueManual(d) ? 'estoque' : 'devolucao', // v3.97
      status: d.status,
    }));
    if (q) itens = itens.filter(x => [x.sku, x.local, x.produto, x.nf].some(v => String(v || '').toUpperCase().includes(q)));
    // v3.99 - anexa o historico de pecas retiradas (o item continua contando
    // como defeito; a nota mostra o que ja saiu dele)
    try {
      const ids = itens.map(x => x.id).filter(Boolean);
      if (ids.length > 0) {
        const { data: pcs } = await supabase.from('pecas_retiradas').select('defeito_id, peca, quem, criado_em, usada_em').in('defeito_id', ids);
        const porItem = {};
        for (const p of (pcs || [])) (porItem[p.defeito_id] = porItem[p.defeito_id] || []).push(p);
        for (const it of itens) {
          it.pecas_retiradas = (porItem[it.id] || []).map(p => ({ peca: p.peca, quem: p.quem, quando: p.criado_em, usada_em: p.usada_em }));
        }
      }
    } catch (e) { /* tabela pode nao existir ainda */ }

    const totalDefeitos = itens.reduce((a, x) => a + (Number(x.qtd) || 1), 0);
    return res.json({ ok: true, total_registros: itens.length, total_pecas: totalDefeitos, aguardando_nf: aguardandoNF, itens });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

// v3.76 - painel 'a espreita': devolucoes esperadas (em transito/atrasadas)
// v3.81 - ENRIQUECIMENTO da espreita (cliente + NF) com cache permanente:
// dados imutaveis, busca 1x em background e anexa pra sempre.
const ESP_ENRIQ = new Map();
// v3.95 - DATA REAL DA ENTREGA (bug: eu usava rr.last_updated do return, que
// e a ultima modificacao do registro - quando o ML mexe no return depois da
// entrega, a data "anda" e a conta de dias encolhe). A data certa esta no
// shipment: status_history.date_delivered. Busca em background, com cache
// permanente (a data nunca muda).
const ESP_ENTREGA = new Map();
let ESP_ENTREGA_RODANDO = false;
// v4.27 - versao que ESPERA (usada pelo alerta, onde a precisao importa mais
// que a velocidade). Busca so o que ainda nao esta no cache, em paralelo
// controlado, e nao mexe na trava do disparo em background.
async function garantirDatasEntrega(itens) {
  const faltam = [...new Set(
    (itens || [])
      .map(d => d.shipment_devolucao ? String(d.shipment_devolucao) : null)
      .filter(sid => sid && !ESP_ENTREGA.has(sid))
  )].slice(0, 40);
  if (faltam.length === 0) return;
  for (const sid of faltam) {
    try {
      const rh = await chamarML(`https://api.mercadolibre.com/shipments/${sid}/history`);
      const dt = (rh.ok && rh.data?.date_history?.date_delivered) || null;
      ESP_ENTREGA.set(sid, dt);
    } catch (e) { /* deixa sem data; melhor cair no fallback do que travar */ }
    await new Promise(r => setTimeout(r, 200));
  }
}

function dispararDatasEntrega(itens) {
  if (ESP_ENTREGA_RODANDO) return;
  const fila = itens.filter(d => d.shipment_devolucao && !ESP_ENTREGA.has(String(d.shipment_devolucao))).slice(0, 60);
  if (fila.length === 0) return;
  ESP_ENTREGA_RODANDO = true;
  (async () => {
    console.log(`[ESPREITA] buscando data real de entrega de ${fila.length} shipment(s)...`);
    for (const d of fila) {
      const sid = String(d.shipment_devolucao);
      try {
        const r = await chamarML(`https://api.mercadolibre.com/shipments/${sid}`, { 'x-format-new': 'true' });
        // v4.13 - a data REAL de entrega vem de /shipments/{id}/history, no
        // campo date_history.date_delivered. A v3.95 procurava em
        // status_history.date_delivered, que NAO existe nessa resposta -
        // por isso a contagem de dias do alerta seguia errada.
        let dt = r.ok ? (r.data?.status_history?.date_delivered || null) : null;
        if (!dt) {
          const rh = await chamarML(`https://api.mercadolibre.com/shipments/${sid}/history`);
          dt = (rh.ok && rh.data?.date_history?.date_delivered) || null;
        }
        ESP_ENTREGA.set(sid, dt);
      } catch (e) { ESP_ENTREGA.set(sid, null); }
      await new Promise(r => setTimeout(r, 300));
    }
    console.log('[ESPREITA] datas de entrega atualizadas');
  })().catch(() => {}).finally(() => { ESP_ENTREGA_RODANDO = false; });
}
// v3.85 - logistic_type do ML -> rotulo curto (FULL/FLEX/Coletas/Correios)
function mapLogistica(lt) {
  const m = { fulfillment: 'FULL', self_service: 'FLEX', cross_docking: 'Coletas', xd_drop_off: 'Agência', drop_off: 'Correios', default: null };
  return m[String(lt || '')] || (lt || null);
}
let ESP_ENRIQ_RODANDO = false;
const nfDaChave = (k) => { const m = String(k || '').match(/^\d{44}$/) ? String(k).slice(25, 34).replace(/^0+/, '') : null; return m || null; };
// v4.38 - protocolos/tickets do SAC Magalu por pedido. A API oficial
// (/seller/v0/tickets?order_id=) devolve id (link), protocolo, motivo, status
// e prazo. Cache curto porque o status muda (waiting_seller -> respondido).
const MG_TICKETS = new Map();          // pedido(code) -> lista de tickets
let MG_TICKETS_TS = 0;                  // quando o indice global foi montado
let MG_TICKETS_CARREGANDO = null;       // promessa em voo (evita corrida)
const MG_TICKETS_TTL = 10 * 60 * 1000;
const MG_REASON = {
  defective_product: 'produto com defeito', product_not_received: 'não recebido',
  wrong_product: 'produto errado', give_up: 'desistência', regret: 'arrependimento',
  delivery_delay: 'atraso na entrega', missing_parts: 'faltando peças',
  different_product: 'produto diferente', damaged_product: 'produto danificado',
};
const MG_TYPE = { cancellation: 'cancelamento', general: 'dúvida/geral', return: 'devolução', exchange: 'troca' };
// v4.40 - a API de tickets IGNORA o filtro por pedido (order_id, orderNumber,
// tudo testado = trazia a loja inteira). Entao buscamos a lista completa UMA
// vez (paginando), montamos um indice por order.code, e cada pedido pega a sua
// fatia. Cache global de 10 min; uma so busca serve todos os cards.
async function montarIndiceTickets() {
  if ((Date.now() - MG_TICKETS_TS) < MG_TICKETS_TTL && MG_TICKETS.size) return;
  if (MG_TICKETS_CARREGANDO) return MG_TICKETS_CARREGANDO;
  MG_TICKETS_CARREGANDO = (async () => {
    const novo = new Map();
    try {
      for (let off = 0; off < 500; off += 50) {  // ate 500 tickets (10 paginas)
        const r = await magalu.chamarMagalu(`https://api.magalu.com/seller/v0/tickets?_limit=50&_offset=${off}`);
        const arr = (r.ok && (r.data?.results || r.data?.data || (Array.isArray(r.data) ? r.data : []))) || [];
        if (!arr.length) break;
        for (const t of arr) {
          const code = String(t.order?.code || t.order?.order_id || '').replace(/\D/g, '');
          if (!code) continue;
          if (!novo.has(code)) novo.set(code, []);
          novo.get(code).push({
            id: t.id || null,
            protocolo: t.protocol || null,
            tipo: MG_TYPE[t.type] || t.type || null,
            motivo: MG_REASON[t.reason] || t.reason || null,
            status: t.status || null,
            aguarda_voce: t.status === 'waiting_seller',
            prazo: t.due_date || null,
            fechado: !!t.closed,
            criado: t.created_at || null,
          });
        }
        if (arr.length < 50) break;
      }
      MG_TICKETS.clear();
      for (const [k, v] of novo) MG_TICKETS.set(k, v);
      MG_TICKETS_TS = Date.now();
    } catch (e) { /* mantem o indice anterior */ }
    finally { MG_TICKETS_CARREGANDO = null; }
  })();
  return MG_TICKETS_CARREGANDO;
}
async function magaluTicketsDoPedido(pedido) {
  const p = String(pedido || '').replace(/\D/g, '');
  if (!p) return [];
  await montarIndiceTickets();
  return MG_TICKETS.get(p) || [];
}

/**
 * b237.1 - So a IDENTIDADE (pedido/pack), sem cliente/produto/NF.
 *
 * Serve pra reconsulta da triagem saber o que perguntar. E barata: usa o
 * indice que ja esta em memoria, e so chama `/packs` quando o claim e de
 * pack. O enriquecimento caro continua limitado.
 */
async function resolverIdentidadeEspreita(itens, limite) {
  // b307 (Codex, P2): SEM TETO, uma janela de 5 dias movimentada com varios
  // packs ML sem `order_id` bloqueava `montarEspreita()` inteiro — 1-2
  // chamadas de rede por item, em serie. O mesmo problema que o teto do
  // enriquecimento (b237) ja resolveu, agora pra esta chamada tambem.
  // `limite` e OPCIONAL: o alerta (poucos candidatos, 5-90 dias) continua
  // sem teto; quem passa volume maior (as recentes, 5 dias) limita.
  const alvo = Number.isFinite(limite) ? (itens || []).slice(0, limite) : (itens || []);
  for (const d of alvo) {
    if (d.pedido || d.marketplace !== 'ml' || !d.tracking) continue;
    // b237.2 (Codex): o cache do enriquecimento pode ja ter a identidade —
    // usar antes de chamar `/packs` de novo. Sem isto o pack ambiguo pagava
    // a mesma chamada em toda carga do painel (a cada 4 min).
    const jaTem = d.chave_nota ? ESP_ENRIQ.get(d.chave_nota) : null;
    if (jaTem && (jaTem.pedido_descoberto || jaTem.pack_id || jaTem.pack_varios_pedidos)) {
      if (jaTem.pedido_descoberto) d.pedido = String(jaTem.pedido_descoberto);
      if (jaTem.pack_id) d.pack_id = String(jaTem.pack_id);
      if (jaTem.pack_varios_pedidos) d.pack_varios_pedidos = jaTem.pack_varios_pedidos;
      if (jaTem.pedidos_do_pack) d.pedidos_do_pack = jaTem.pedidos_do_pack;
      continue;
    }
    if (!mlReturns || typeof mlReturns.acharPorTracking !== 'function') continue;
    try {
      const achado = await mlReturns.acharPorTracking(d.tracking);
      if (!achado) continue;
      if (achado.order_id) {
        d.pedido = String(achado.order_id);
        // b237.6 (Codex): TERCEIRA vez que este bug aparece num caminho
        // diferente. Marco a origem pra QUALQUER pedido resolvido aqui,
        // nao so o vindo do pack — o enriquecimento pula a descoberta
        // (ja ha `d.pedido`) e o cache guardava `pack_id` sem
        // `pedido_descoberto`. Na carga seguinte o atalho de cache
        // devolvia o pack sem o pedido, e o card ficava sem link.
        d.pedido_resolvido_pela_identidade = String(achado.order_id);
        continue;
      }
      if (achado.resource === 'pack' && achado.resource_id) {
        d.pack_id = String(achado.resource_id);
        const rPk = await chamarML(`https://api.mercadolibre.com/packs/${achado.resource_id}`);
        const ordens = (rPk.ok && Array.isArray(rPk.data?.orders)) ? rPk.data.orders : [];
        if (ordens.length === 1) {
          d.pedido = String(ordens[0].id);
          // b237.3 (Codex): guardar o pedido FILHO no item. O enriquecimento
          // seguinte pula a descoberta (ja ha `d.pedido`), entao o cache
          // ficava com `pack_id` e SEM `pedido_descoberto` — e na carga
          // seguinte meu atalho de cache devolvia o pack sem o pedido, e o
          // card voltava a ficar sem link e sem produto.
          d.pedido_do_pack_resolvido = String(ordens[0].id);
          // b237.4 (Codex): guardar tambem o SHIPMENT do pack. A resposta do
          // /packs ja traz, e com `d.pedido` setado o enriquecimento pula o
          // bloco que buscaria isso — resultado: venda de carrinho sem NF,
          // que e justamente o caso do b30 da AMB (MALHEIROSAUDREY).
          d.ship_do_pack = (rPk.data.shipment && rPk.data.shipment.id)
            || (Array.isArray(rPk.data.shipments) && rPk.data.shipments[0] && rPk.data.shipments[0].id)
            || null;
        }
        else if (ordens.length > 1) {
          d.pack_varios_pedidos = ordens.length;
          d.pedidos_do_pack = ordens.map((o) => String(o.id)).slice(0, 10);
        }
      }
    } catch (e) { /* sem identidade: o card segue como estava */ }
  }
}

async function enriquecerItemEspreita(d, ctx = {}) {
  // b237: NAO marco `fundo` aqui — o `chamarML` recebe HEADERS no 2o
  // parametro (lib/ml.js:60), entao `{fundo:true}` viraria um header HTTP
  // invalido. E o portao de ritmo e do BLING, nao do ML: marcar nao teria
  // efeito nenhum. Li o produtor antes de propagar (item 12).
  const out = { cliente: null, nf: null, produto: null, sku: null, qtd: null, valor_nf: null, logistica: null, pack_id: null, itens: [], magalu_delivery_uuid: null, magalu_returns: [], magalu_tickets: [] }; // v4.22 / v4.32 / v4.36 / v4.38

  // b236 - SEM PEDIDO, DESCOBRIR PELO RASTREIO.
  //
  // [stated] "agora sobre os à espreita. sem nome, sem link do marketplace,
  // sem informação do produto. o q pode ser?"
  //
  // Os cards vazios da tela dele (Y7R2LDW..., AP218727528BR, AN979183041BR)
  // tem RASTREIO no lugar do pedido — e todo o enriquecimento exigia
  // `d.pedido`. Sem ele, nada era buscado e o card ficava so com o codigo.
  //
  // O indice de devolucoes do ML ja mapeia tracking -> order_id
  // (`acharPorTracking`). Uso ele pra preencher o pedido que falta.
  // b237.3: se a identidade ja resolveu o pedido do pack, o cache precisa
  // saber — senao a proxima carga le um cache "completo" que nao tem pedido
  // b237.3: TUDO que a identidade resolveu vai pro cache. A matriz dos
  // caminhos mostrou que o pack AMBIGUO tambem nao era gravado — cada carga
  // (4 em 4 min) reconsultava `/packs` pra chegar na mesma conclusao, e o
  // aviso do card dependia de a consulta dar certo de novo.
  // b237.6: um so ponto pra qualquer pedido que a identidade resolveu —
  // do pack (1 pedido) ou direto do tracking. Antes eu tinha tratado so o
  // primeiro caso, e o Codex achou o segundo.
  const resolvidoAntes = d.pedido_do_pack_resolvido || d.pedido_resolvido_pela_identidade;
  if (resolvidoAntes) out.pedido_descoberto = String(resolvidoAntes);
  if (d.ship_do_pack) out.ship_do_pack = String(d.ship_do_pack);
  if (d.pack_id) out.pack_id = String(d.pack_id);
  if (d.pack_varios_pedidos) out.pack_varios_pedidos = d.pack_varios_pedidos;
  if (d.pedidos_do_pack) out.pedidos_do_pack = d.pedidos_do_pack;
  if (d.marketplace === 'ml' && !d.pedido && d.tracking && mlReturns
      && typeof mlReturns.acharPorTracking === 'function') {
    try {
      const achado = await mlReturns.acharPorTracking(d.tracking);
      // b236.1 (Codex): `acharPorTracking` le o MESMO indice que preencheu o
      // card — se o pedido falta la, falta aqui tambem. Consultar de novo nao
      // acrescenta nada.
      //
      // A causa real: o indice so guarda `order_id` quando o claim e sobre
      // ORDER. Quando e sobre PACK (venda com varios itens), `order_id` fica
      // null — e e por isso que esses cards estao vazios. Mas o `resource_id`
      // guarda o pack, e o ML resolve pack -> orders.
      let pedido = achado && achado.order_id ? String(achado.order_id) : null;
      if (!pedido && achado && achado.resource === 'pack' && achado.resource_id) {
        out.pack_id = String(achado.resource_id);
        const rPk = await chamarML(`https://api.mercadolibre.com/packs/${achado.resource_id}`);
        const ordens = (rPk.ok && Array.isArray(rPk.data?.orders)) ? rPk.data.orders : [];
        // b236.5 (Codex): o envio da venda de CARRINHO mora no pack, nao no
        // pedido. A AMB ja trata isso (ml-returns-AMB, b30 — caso real da
        // MALHEIROSAUDREY). Sem o shipId nao ha invoice_data, e o card fica
        // sem NF mesmo com o pedido descoberto.
        if (rPk.ok && rPk.data) {
          out.ship_do_pack = (rPk.data.shipment && rPk.data.shipment.id)
            || (Array.isArray(rPk.data.shipments) && rPk.data.shipments[0] && rPk.data.shipments[0].id)
            || null;
        }
        if (ordens.length === 1) {
          // b236.3 (Codex): so quando o pack tem UM pedido. Com varios,
          // `orders[0]` e chute — o pacote devolvido pode ser de outro, e o
          // card mostraria NF e produto ERRADOS pro estoquista. Numero errado
          // e pior que numero ausente.
          pedido = String(ordens[0].id);
        } else if (ordens.length > 1) {
          out.pack_varios_pedidos = ordens.length;
          out.pedidos_do_pack = ordens.map((o) => String(o.id)).slice(0, 10);
        } else if (!rPk.ok && (Number(rPk.status) === 429 || Number(rPk.status) === 408
                   || Number(rPk.status) >= 500 || !rPk.status)) {
          // b236.3 (Codex): falha PASSAGEIRA nao pode virar cache definitivo.
          // `chamarML` so retenta erro de auth; um 429/500 aqui gravaria um
          // enriquecimento sem pedido que nunca mais seria refeito.
          out._incompleto = true;
          out._motivo = 'pack HTTP ' + (rPk.status || '?');
        }
      }
      if (pedido) {
        d = { ...d, pedido };
        out.pedido_descoberto = pedido;   // pro card saber
      }
    } catch (e) { /* segue sem: o card fica como estava */ }
  }

  try {
    if (d.marketplace === 'ml' && d.pedido) {
      const rO = await chamarML(`https://api.mercadolibre.com/orders/${d.pedido}`);
      // b236.4 (Codex): se o /orders falha por erro passageiro, o resultado
      // fica com `pedido_descoberto` mas SEM cliente/produto — e seria
      // cacheado como se estivesse pronto. O card ganharia o link e nada
      // mais, pra sempre. Marca incompleto pra tentar de novo.
      if (!rO.ok) {
        // b236.5: mesmo criterio — 4xx e resposta (pedido inexistente/sem
        // acesso), 5xx/429/rede e passageiro
        const st = Number(rO.status) || 0;
        if (st === 429 || st === 408 || st >= 500 || st === 0) {
          out._incompleto = true;
          out._motivo = 'orders HTTP ' + (st || 'rede');
        }
      }
      if (rO.ok && rO.data) {
        const b = rO.data.buyer || {};
        out.cliente = [b.first_name, b.last_name].filter(Boolean).join(' ') || b.nickname || null;
        const it = (rO.data.order_items || [])[0];
        if (it) { out.produto = it.item?.title || null; out.qtd = (rO.data.order_items || []).reduce((a, x) => a + (x.quantity || 0), 0); }
        // v4.22 - TODOS os itens da venda (o alerta mostra e a fila de NF usa)
        out.itens = (rO.data.order_items || []).map(x => ({
          titulo: x.item?.title || null,
          sku: x.item?.seller_sku || x.item?.seller_custom_field || null,
          mlb: x.item?.id || null,
          qtd: x.quantity || 1,
          valor_unit: x.unit_price || null,
        }));
        // v4.32 - SKU do 1o item e valor total da venda pro card
        if (out.itens[0]) out.sku = out.itens[0].sku || null;
        out.valor_nf = out.itens.reduce((a, x) => a + ((x.valor_unit || 0) * (x.qtd || 1)), 0) || null;
        out.pack_id = rO.data.pack_id ? String(rO.data.pack_id) : null; // v3.86: pack_id vem na etiqueta de devolucao ML
        const shipIda = rO.data.shipping?.id || out.ship_do_pack || d.ship_do_pack || null;
        if (shipIda) {
          const rS = await chamarML(`https://api.mercadolibre.com/shipments/${shipIda}`, { 'x-format-new': 'true' });
          if (rS.ok && rS.data) out.logistica = mapLogistica(rS.data.logistic_type);
          // b236.4: a logistica e enfeite (nao marca incompleto), mas a NF
          // NAO — sem ela o card perde o numero da nota. Varri as TRES
          // chamadas do enriquecedor: packs, orders e esta.
          const rN = await buscarNFnoML(shipIda);
          if (rN.ok && rN.data?.fiscal_key) out.nf = nfDaChave(rN.data.fiscal_key);
          else if (!rN.ok) {
            // b236.5 (Codex): 404/4xx aqui e RESPOSTA — a venda nao tem nota
            // no ML, e isso e comum. Marcar incompleto faria o item nunca
            // cachear e perder ate o pedido que acabei de descobrir.
            // So erro passageiro (5xx, 429, rede) pede nova tentativa.
            const st = Number(rN.status) || 0;
            if (st === 429 || st === 408 || st >= 500 || st === 0) {
              out._incompleto = true;
              out._motivo = 'nf ML HTTP ' + (st || 'rede');
            }
          }
        }
      }
    } else if (d.marketplace === 'magalu' && d.pedido) {
      const rP = await magalu.chamarMagalu(`https://api.magalu.com/seller/v1/orders/${d.pedido}`);
      if (rP.ok && rP.data) {
        out.cliente = rP.data.customer?.name || null;
        // v4.36 - UUID da entrega = o que monta o link do pedido no seller.magalu.com
        // (descoberto no HAR do Diego: deliveries[0].id). E as devolucoes associadas.
        const dlv = (rP.data.deliveries || [])[0];
        if (dlv?.id) out.magalu_delivery_uuid = dlv.id;
        out.magalu_returns = (dlv?.returns || rP.data.deliveries?.flatMap(x => x.returns || []) || [])
          .map(r => r.external_id).filter(Boolean);
        // v4.42 - nao busca mais tickets da API aqui: o card usa a pagina oficial
        // (seller.magalu.com/tickets/?orderNumber=) que e confiavel. A API de
        // tickets ficou so nas rotas de debug, se precisar investigar.
        // v4.43 - estrutura real: deliveries[].items[].info.{name,sku} + unit_price.value
        // (com normalizer 100 = centavos). O codigo antigo procurava items[].product,
        // que nao existe nesse formato - por isso vinha vazio.
        const items = (rP.data.deliveries || []).flatMap(x => x.items || []);
        const norm = (rP.data.amounts?.normalizer) || 100;
        if (items[0]) {
          const inf = items[0].info || {};
          out.produto = inf.name || inf.description || null;
          out.sku = inf.sku || (items[0].external_sku) || null;
          out.qtd = items.reduce((a, x) => a + (x.quantity || 0), 0);
        }
        // valor: soma dos unit_price.value * quantidade, convertendo o normalizer
        out.valor_nf = items.reduce((a, x) => {
          const v = (x.unit_price?.value != null) ? x.unit_price.value : (x.amounts?.total || 0);
          return a + (v * (x.quantity || 1));
        }, 0) / norm || null;
        // se preferir o total do pedido: rP.data.amounts.total / normalizer
        if (!out.valor_nf && rP.data.amounts?.total) out.valor_nf = rP.data.amounts.total / norm;
        out.logistica = 'Magalu';
        const cols = [rP.data.invoices, ...((rP.data.deliveries || []).map(x => x && x.invoices))];
        for (const arr of cols) {
          const k = (arr || []).map(i => i && i.key).find(kk => /^\d{44}$/.test(String(kk || '')));
          if (k) { out.nf = nfDaChave(k); break; }
        }
      }
    } else if (d.marketplace === 'shopee' && d.pedido) {
      // b237.2 (Codex): a Shopee tambem passa pelo Bling — sem `fundo`, o
      // enriquecimento agendado disputava a fila de igual pra igual com o
      // estoquista. Meu raciocinio da rodada anterior so cobriu o ramo do ML.
      const rB = await buscarNFBlindada({ orderId: d.pedido, fundo: !!ctx.fundo });
      if (rB && rB.ok && rB.nf) {
        out.nf = rB.nf.numero ? String(rB.nf.numero).replace(/^0+/, '') : null;
        out.cliente = rB.nf.contato?.nome || null;
        if (Array.isArray(rB.nf.itens) && rB.nf.itens[0]) { out.produto = rB.nf.itens[0].descricao || null; out.sku = rB.nf.itens[0].codigo || null; out.qtd = rB.nf.itens.reduce((a, x) => a + (Number(x.quantidade) || 0), 0); out.valor_nf = rB.nf.itens.reduce((a, x) => a + ((Number(x.valor) || 0) * (Number(x.quantidade) || 1)), 0) || null; }
        out.logistica = 'Shopee';
      }
    }
  } catch (e) { /* item fica sem enriquecer nesta rodada */ }
  return out;
}
// v4.33 - versao que ESPERA (usada pelo alerta: sao poucos itens e a gente
// quer os detalhes ja na primeira carga, nao daqui a um minuto).
async function garantirEnriquecimentoEspreita(itens, limite = 30) {
  // b236.5 (Codex): o teto de 30 deixava o resto SEM pedido descoberto — e
  // ai a reconsulta da triagem nao tinha o que consultar, e o card aparecia
  // como "ninguem bipou" mesmo ja triado. Quem chama pro ALERTA passa um
  // limite maior; a carga geral continua em 30.
  const faltam = (itens || []).filter(d => d.chave_nota && !ESP_ENRIQ.has(d.chave_nota)).slice(0, limite);
  for (const d of faltam) {
    try {
      const en = await enriquecerItemEspreita(d);
      // b236.3 (Codex): nao cacheia o que falhou por erro passageiro — senao
      // o card fica vazio pra sempre por causa de um 429 de um segundo
      if (!en._incompleto) ESP_ENRIQ.set(d.chave_nota, en);
    } catch (e) { /* segue sem enriquecer este */ }
    await new Promise(r => setTimeout(r, 200));
  }
}

// b237.2 (Codex): FILA, nao descarte. Antes, se o worker ja estava rodando
// (disparado pelos EM TRANSITO), a chamada dos candidatos do ALERTA voltava
// na hora — e eles nunca eram enriquecidos, porque aquele worker so tinha o
// retrato dos em transito. Do 9o em diante o card ficava vazio pra sempre.
const ESP_ENRIQ_PENDENTES = [];

function dispararEnriquecimentoEspreita(itens) {
  for (const d of (itens || [])) {
    if (d.chave_nota && !ESP_ENRIQ.has(d.chave_nota)
        && !ESP_ENRIQ_PENDENTES.some(x => x.chave_nota === d.chave_nota)) {
      ESP_ENRIQ_PENDENTES.push(d);
    }
  }
  if (ESP_ENRIQ_RODANDO || ESP_ENRIQ_PENDENTES.length === 0) return;
  ESP_ENRIQ_RODANDO = true;
  (async () => {
    console.log(`[ESPREITA] enriquecendo ${ESP_ENRIQ_PENDENTES.length} item(ns) em background...`);
    let feitos = 0;
    // consome a fila; o que chegar durante a rodada entra tambem
    while (ESP_ENRIQ_PENDENTES.length && feitos < 200) {
      const d = ESP_ENRIQ_PENDENTES.shift();
      if (!d || ESP_ENRIQ.has(d.chave_nota)) continue;
      feitos++;
      const en = await enriquecerItemEspreita(d, { fundo: true });   // b237.2
      if (!en._incompleto) ESP_ENRIQ.set(d.chave_nota, en);   // b236.3
      await new Promise(r => setTimeout(r, 350));
    }
    console.log(`[ESPREITA] enriquecimento concluido (${feitos})`);
  })().catch(() => {}).finally(() => { ESP_ENRIQ_RODANDO = false; });
}

// v3.83 - CRUD dos recados
app.post('/api/admin/recado', requerAdmin, async (req, res) => {
  const chave = normId(req.body?.chave);
  const texto = String(req.body?.texto || '').trim();
  if (!chave || !texto) return res.status(400).json({ ok: false, erro: 'informe o identificador (pedido/NF/rastreio) e o texto' });
  try {
    const { error } = await supabase.from('recados').insert([{ chave, texto: texto.slice(0, 2000), criado_por: req.usuario || null, ativo: true }]);
    if (error) {
      const m = String(error.message || '');
      if (/recados/.test(m) && /not exist|find the table|schema cache/i.test(m)) {
        return res.status(500).json({ ok: false, erro: 'Tabela recados ainda nao existe no Supabase - rode o SQL.' });
      }
      return res.status(500).json({ ok: false, erro: m });
    }
    return res.json({ ok: true, chave });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});
app.get('/api/admin/recados', requerAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.from('recados').select('*').eq('ativo', true).order('criado_em', { ascending: false }).limit(100);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    // v4.45 - anexa se a devolucao daquele recado ja foi resolvida (triada/NF).
    // O recado continua na lista (historico agarrado ao pedido), mas sinalizado.
    const recados = data || [];
    const resolvidas = await chavesDeDevolucaoResolvida(recados.map((rc) => rc.chave));
    for (const rc of recados) rc.resolvido = variantesId(rc.chave).some((v) => resolvidas.has(v));
    return res.json({ ok: true, recados });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});
// b225 - EDITAR recado. A AMB tinha desde o b219 (compat-AMB.js); a GOOD
// nao tinha a rota, e o botao "Editar" que eu pus no painel chamava uma
// funcao que nao existia — morria em silencio. Quinta funcao fantasma,
// agora no front. Portada a cadeia inteira: rota, funcao, salvamento.
app.put('/api/admin/recado/:id', requerAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const campos = {};
    // b225.1 (Codex): NORMALIZAR como a criacao faz. A busca do bipe compara
    // por `normId` (maiusculo, so alfanumerico); gravar "ab-123" cru fazia o
    // recado sumir da tela do estoquista — ficava so na lista do admin.
    if (b.identificador || b.chave) {
      const n = normId(b.identificador || b.chave);
      if (!n) return res.status(400).json({ ok: false, erro: 'identificador invalido' });
      campos.chave = n;
    }
    if (b.texto) campos.texto = String(b.texto).slice(0, 2000);
    if (!Object.keys(campos).length) return res.status(400).json({ ok: false, erro: 'nada pra editar' });
    // b225.2 (Codex): so zera o ciente se algo MUDOU de verdade. A tela
    // manda os dois campos sempre; "Salvar" sem tocar em nada nao pode
    // botar o recado de volta na frente do estoquista.
    const { data: atual } = await supabase.from('recados').select('chave, texto').eq('id', req.params.id).limit(1);
    const antes = (atual || [])[0] || {};
    const mudou = (campos.chave !== undefined && campos.chave !== antes.chave)
      || (campos.texto !== undefined && campos.texto !== antes.texto);
    if (!mudou) return res.json({ ok: true, recado: antes, sem_mudanca: true });
    // b225.1 (Codex): EDITOU = precisa ser lido de novo — o estoquista leu
    // OUTRA instrucao.
    campos.ciente_em = null;
    campos.ciente_por = null;
    const { data, error } = await supabase.from('recados').update(campos).eq('id', req.params.id).select();   // b782 (T-02): sem .limit — PostgREST 12 recusa UPDATE com limit sem order (PGRST109); o filtro por id ja e unico
    if (error) return res.status(400).json({ ok: false, erro: error.message });
    return res.json({ ok: true, recado: (data || [])[0] || null });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

app.post('/api/admin/recado/:id/remover', requerAdmin, async (req, res) => {
  try {
    const { error } = await supabase.from('recados').update({ ativo: false }).eq('id', req.params.id);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});
// ciencia do estoquista (fica registrado quem leu e quando)
app.post('/api/recado/:id/ciente', requerLogin, async (req, res) => {
  try {
    // b224: recado FUNDIDO manda `ids` — o ciente marca todos de uma vez.
    // Sem isto o estoquista lia os dois, dava ciente, e um ficava pendente.
    const ids = Array.isArray(req.body && req.body.ids) && req.body.ids.length
      ? req.body.ids.map(Number).filter(Number.isFinite)
      : [Number(req.params.id)];
    const { error } = await supabase.from('recados')
      .update({ ciente_por: req.usuario || null, ciente_em: new Date().toISOString() })
      .in('id', ids);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    return res.json({ ok: true, usuario: req.usuario });
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
});

const NF_DEV_XML_DEPS = { jaEmitida: (o) => nfEntradaGood.jaEmitida(o), acharPorPedido: (p) => nfNomes.acharPorPedido(p) };
async function montarEspreita() {
  // v3.77 - agregador: Magalu (BFF) + ML (indice claims->returns) + Shopee (proxy)
  const magaluR = espreita.resumo();
  const mlR = mlReturns.resumoEspreita();
  let shopeeR = { quente: false, em_transito: [] };
  try { shopeeR = await shopee.resumoEspreita(); } catch (e) { shopeeR = { quente: false, erro: e.message, em_transito: [] }; }
  // b521 (auditoria): o que passou do corte da TELA vai so pra captura persistente
  const shopeeExtras = Array.isArray(shopeeR.em_transito_todas) ? shopeeR.em_transito_todas.slice((shopeeR.em_transito || []).length) : [];
  let unificada = [
    ...magaluR.em_transito.map(d => ({ marketplace: 'magalu', pedido: d.pedido, tracking: null, status: (d.categoria || '') + (d.status ? ' / ' + d.status : ''), dias_em_transito: d.dias_em_transito, valor: d.valor, uuid: d.chave || null, tipo: d.tipo || null, categoria: d.categoria || null })),
    ...(mlR.em_transito || []).filter(d => (d.dias_em_transito == null) || d.dias_em_transito <= 120), // v4.18: corte de sanidade
    ...shopeeR.em_transito,
  ].sort((x, y) => (y.dias_em_transito || 0) - (x.dias_em_transito || 0));

  // v3.79 - BAIXA AUTOMATICA por triagem: devolucao Shopee ja BIPADA no
  // galpao sai do "em transito" (o status ACCEPTED congela na origem; a
  // triagem fisica e a verdade). Cruzamento pelo tracking == shipment_id.
  let recebidasShopee = 0;
  try {
    const trks = unificada.filter(d => d.marketplace === 'shopee' && d.tracking).map(d => String(d.tracking));
    if (trks.length > 0) {
      const { data: tri } = await supabase.from('devolucoes').select('shipment_id').in('shipment_id', trks);
      const bipados = new Set((tri || []).map(t => String(t.shipment_id)));
      if (bipados.size > 0) {
        recebidasShopee = unificada.filter(d => d.marketplace === 'shopee' && bipados.has(String(d.tracking))).length;
        unificada = unificada.filter(d => !(d.marketplace === 'shopee' && bipados.has(String(d.tracking))));
      }
    }
  } catch (e) { /* baixa e opcional: falha nao derruba o painel */ }

  // legado congelado: Shopee ACCEPTED ha 60+ dias = origem parou de atualizar
  for (const d of unificada) {
    if (d.marketplace === 'shopee' && (d.dias_em_transito || 0) > 60) d.congelada = true;
  }

  // v3.80 - notas manuais: "ja processado" some da lista; comentarios anexam
  const chaveEspreita = (d) => String(d.tracking || (d.marketplace + ':' + d.pedido));
  let baixadasManuais = 0;
  try {
    const chaves = unificada.map(chaveEspreita);
    if (chaves.length > 0) {
      const { data: notas } = await supabase.from('espreita_notas').select('chave, baixado, comentario, ticket').in('chave', chaves);
      const porChave = {};
      for (const n of (notas || [])) porChave[n.chave] = n;
      baixadasManuais = unificada.filter(d => porChave[chaveEspreita(d)]?.baixado).length;
      unificada = unificada.filter(d => !porChave[chaveEspreita(d)]?.baixado);
      for (const d of unificada) {
        const n = porChave[chaveEspreita(d)];
        if (n && n.comentario) d.comentario = n.comentario;
        if (n && n.ticket) d.ticket = n.ticket; // v4.31
        d.chave_nota = chaveEspreita(d);
      }
    }
  } catch (e) { for (const d of unificada) d.chave_nota = chaveEspreita(d); }
  // v4.50 - marca itens que ja tem NF de devolucao emitida (indice do Bling)
  for (const d of unificada) {
    const ped = String(d.pedido || '').replace(/\s/g, '');
    if (ped && NF_DEV_INDICE.has(ped)) d.nf_devolucao = NF_DEV_INDICE.get(ped);
  }

  // v3.81 - anexa cliente/NF do cache; dinheiro: ML tem status_money nativo
  // v4.34 - espera o enriquecimento dos itens ATRASADOS (+30 dias, os que a
  // gente de fato vai cobrar) antes de responder; o resto enriquece em
  // background pra nao deixar a carga lenta com dezenas de itens.
  const prioritarios = unificada.filter(d => (d.dias_em_transito || 0) > 30).slice(0, 25);
  await garantirEnriquecimentoEspreita(prioritarios);
  for (const d of unificada) {
    const en = ESP_ENRIQ.get(d.chave_nota);
    // b236.1 (Codex): o pedido descoberto tambem vale pros EM TRANSITO —
    // antes so subia nos `nunca_bipadas`, e o front monta o link do ML a
    // partir do `pedido`, entao esses cards seguiam sem link.
    if (en && !d.pedido && en.pedido_descoberto) {
      d.pedido = en.pedido_descoberto;
      // b236.2 (Codex): reconferir o indice de NF DEPOIS de ter o pedido. O
      // laco do NF_DEV_INDICE roda antes daqui, entao um item que so tinha
      // rastreio nunca ganhava o selo verde "TEM NF DE DEVOLUCAO" — mesmo
      // com a nota ja emitida. O painel so olha esse campo.
      const pedLimpo = String(d.pedido).replace(/\s/g, '');
      if (NF_DEV_INDICE.has(pedLimpo)) d.nf_devolucao = NF_DEV_INDICE.get(pedLimpo);
    }
    // b236.8 (Codex): o pack ambiguo tambem aqui — o teste de paridade que
    // eu escrevi olhava a lista de campos, nao os VALORES, entao passou.
    if (en && en.pack_varios_pedidos) d.pack_varios_pedidos = en.pack_varios_pedidos;
    if (en) { d.cliente = en.cliente; d.nf = en.nf; d.produto = en.produto; d.sku = en.sku; d.qtd = en.qtd; d.valor_nf = en.valor_nf; d.pack_id = en.pack_id; d.itens = en.itens || d.itens; d.magalu_delivery_uuid = en.magalu_delivery_uuid; d.magalu_returns = en.magalu_returns; d.magalu_tickets = en.magalu_tickets; if (en.logistica) d.logistica = en.logistica; }
    if (d.marketplace === 'ml') d.dinheiro = d.status_money === 'refunded' ? 'estornado_cliente' : (d.status_money === 'retained' ? 'retido_com_voce' : null);
  }
  dispararEnriquecimentoEspreita(unificada);

  // v3.82 - ALERTA "DEVERIA TER CHEGADO": a origem afirma que ENTREGOU no
  // seller, mas NINGUEM bipou aqui. Cruza por order_id (pedido) e por
  // shipment_id (tracking/chave) na tabela de triagens. Corte de 90 dias
  // pra nao inundar com o legado anterior ao sistema.
  let nuncaBipadas = [];
// b274 - ⚠️ DECLARADA AQUI FORA, junto com a `nuncaBipadas`, porque o
// `baseAlerta` vive dentro do `try` e nao alcanca o retorno la embaixo.
// (Achei porque o teste `campo-tem-produtor` acusou o campo inexistente —
// e a Regra 4.12: ler o produtor antes de escrever o consumidor.)
let entreguesRecentes = [];
  try {
    // v3.87 - PISO de 5 dias: recem-entregue pode estar so na fila de
    // recebimento do galpao (caso real: entregue hoje 14h, alerta as 15h e
    // falso alarme). Alerta so entre 5 e 90 dias - tempo de sumico real.
    // v3.95 - usa a data REAL de entrega quando ja estiver no cache; o corte de
    // 5-90 dias e aplicado DEPOIS da correcao (antes, o last_updated do return
    // encolhia a conta e o item aparecia com menos dias do que os reais).
  // 29/10: a Shopee entra no bloco de entregues (a espreita dela descartava a devolucao ENTREGUE como 'encerrada')
  const brutos = [...(mlR.entregues || []), ...(magaluR.entregues || []), ...((shopeeR && shopeeR.entregues) || [])];
    // v4.27 - a data REAL de entrega e o que decide os dias. Buscar em
    // background NAO chega a tempo na primeira carga (o alerta responde antes),
    // e o painel acaba mostrando o last_updated do return, que e sempre MAIOR
    // que a entrega real (a devolucao "fecha" dias depois de chegar). Como os
    // candidatos do alerta sao poucos, ESPERAMOS a data deles aqui.
    await garantirDatasEntrega(brutos);
    for (const d of brutos) {
      const real = d.shipment_devolucao ? ESP_ENTREGA.get(String(d.shipment_devolucao)) : null;
      if (real) {
        d.entregue_em = real;
        d.dias_desde = Math.floor((Date.now() - Date.parse(real)) / 864e5);
      }
    }
    // b274.2 (Codex) - ⚠️ AS RECENTES SEGUEM O MESMO CAMINHO DO ALERTA.
    //
    // Historico deste bloco, porque errei duas vezes seguidas:
    //   1a: derivava do `baseAlerta`, que ja vem filtrado por `>= 5` dias —
    //       filtrar de novo por `< 5` nunca devolvia nada (lista vazia)
    //   2a: passei a sair de `brutos` (certo), mas so com `_recem_entregue`.
    //       ⚠️ `brutos` NAO TEM `chave_nota`, e o enriquecimento filtra
    //       justamente por ele: `garantirEnriquecimentoEspreita` rejeitava
    //       TODAS, e a lista saia sem NF — sem NF nao ha cruzamento, e a
    //       estrela continuaria sem aparecer.
    //
    // Agora monta a chave IGUAL ao `baseAlerta` (mesma expressao), e o
    // filtro de `baixado` entra logo abaixo, quando as notas ja foram lidas.
    entreguesRecentes = brutos
      .filter((d) => d.dias_desde != null && d.dias_desde < 5)
      .map((d) => ({
        ...d,
        _recem_entregue: true,
        chave_nota: String(d.tracking || (d.marketplace + ':' + d.pedido)),
      }));

    const candidatos = brutos
      .filter(d => (d.dias_desde != null) && d.dias_desde >= 5 && d.dias_desde <= 90 && (d.pedido || d.tracking));
    if (candidatos.length > 0) {
      const pedidos = [...new Set(candidatos.map(d => String(d.pedido || '')).filter(Boolean))];
      const trks = [...new Set(candidatos.map(d => String(d.tracking || '')).filter(Boolean))];
      const achados = new Set();
      if (pedidos.length) {
        const { data } = await supabase.from('devolucoes').select('order_id').in('order_id', pedidos);
        for (const r of (data || [])) achados.add(String(r.order_id));
      }
      if (trks.length) {
        const { data } = await supabase.from('devolucoes').select('shipment_id').in('shipment_id', trks);
        for (const r of (data || [])) achados.add(String(r.shipment_id));
      }
      const chavesN = candidatos.map(d => String(d.tracking || (d.marketplace + ':' + d.pedido)));
      const notasN = {};
      try {
        const { data } = await supabase.from('espreita_notas').select('chave, baixado, comentario').in('chave', chavesN);
        for (const n of (data || [])) notasN[n.chave] = n;
      } catch (e) { /* segue sem notas */ }
      // b236.1 (Codex): reconferir DEPOIS de descobrir o pedido. Um item que
      // so tinha rastreio podia ja ter triagem registrada pelo PEDIDO — e o
      // filtro, rodando antes da descoberta, nao via. Resultado: card de
      // "ninguem bipou" para pacote ja triado.
      const baseAlerta = candidatos
        .filter(d => !achados.has(String(d.pedido || '')) && !achados.has(String(d.tracking || '')))
        .map(d => ({ ...d, chave_nota: String(d.tracking || (d.marketplace + ':' + d.pedido)) }))
        .filter(d => !notasN[d.chave_nota]?.baixado);
      // v4.33 - espera os detalhes ANTES de responder (na primeira carga vinham
      // vazios porque o enriquecimento era so disparado em background)
      // b236.5: o alerta enriquece TODOS os candidatos (nao 30), senao a
      // reconsulta da triagem fica cega pro resto
      // b236.6 (Codex): teto REAL. `baseAlerta.length` sem limite fazia a
      // requisicao enriquecer todos em serie — cada um espera as chamadas do
      // marketplace mais 200ms. Com 60 candidatos sao minutos, e o painel
      // atualiza a cada 4 min: as requisicoes se empilham.
      //
      // 60 cobre com folga o que ele tem (9 no alerta hoje) sem virar
      // travamento; o que passar disso e enriquecido em background e entra
      // na proxima carga.
      // b237 - O TETO DE 60 TRAVOU A BUSCA. [stated] "já tá uns 2 minutos
      // procurando, pq isso?"
      //
      // 60 candidatos x 3 chamadas (orders + shipments + NF) = 180 chamadas
      // no portao de 3/s = ~60s de fila, mais 12s de pausa. E o portao e
      // GLOBAL: a busca do estoquista entra na MESMA fila e espera tudo.
      //
      // Erro meu: o Codex apontou que meu teto anterior era falso e eu
      // troquei por um numero alto sem medir contra o portao que eu mesmo
      // tinha criado uma rodada antes.
      //
      // Agora 8 sincronos (~8s no pior caso) e o resto em BACKGROUND — que
      // ja existe e alimenta a proxima carga. O painel recarrega a cada 4
      // min; em duas passadas cobre 16, mais que os 9 que ele tem hoje.
      // b237.1 (Codex): o teto de 8 cegava a reconsulta da triagem — do 9o em
      // diante ninguem tinha `pedido_descoberto`, e um pacote JA TRIADO
      // (registrado pelo pedido ou pelo pack) voltava a aparecer como
      // "ninguem bipou". Cortar custo nao pode custar acuracia.
      //
      // Saida: descobrir a IDENTIDADE de todos (1 chamada barata cada, so o
      // `acharPorTracking` + `/packs` quando precisa), e limitar so o
      // enriquecimento CARO (cliente/produto/NF, 3 chamadas por item).
      await resolverIdentidadeEspreita(baseAlerta);

      // b274.1 (Codex, P1) - ⚠️ AS RECENTES TAMBEM PASSAM PELA IDENTIDADE.
      //
      // Ela descobre o PEDIDO a partir do rastreio (e o pack, quando ha).
      // Sem isso, a entregue de ontem chega ao cruzamento sem os campos que
      // o casamento usa — e a estrela continuaria sem aparecer, agora por
      // falta de dado em vez de falta de lista.
      //
      // Rodo DEPOIS do baseAlerta de proposito: o cache `ESP_ENRIQ` que ela
      // preenche fica quente, entao as recentes reaproveitam o que ja foi
      // descoberto em vez de sondar de novo.

      await garantirEnriquecimentoEspreita(baseAlerta, 8);
      dispararEnriquecimentoEspreita(baseAlerta);
      nuncaBipadas = baseAlerta.map(d => {
        const en = ESP_ENRIQ.get(d.chave_nota);
        return { ...d, comentario: notasN[d.chave_nota]?.comentario || null, ticket: notasN[d.chave_nota]?.ticket || null, pedido: d.pedido || en?.pedido_descoberto || null,
          // b237.2 (Codex): o que `resolverIdentidadeEspreita` ja pos em `d`
          // vem PRIMEIRO. Eu lia so do cache — e pro 9o em diante (sem
          // enriquecimento) o cache nao existe, entao sobrescrevia com null
          // a identidade que eu tinha acabado de descobrir. O aviso do pack
          // ambiguo sumia justamente nos casos que ele veio explicar.
          pedidos_do_pack: d.pedidos_do_pack || en?.pedidos_do_pack || null,
          ship_do_pack: en?.ship_do_pack || null,   // b236.6: o envio do carrinho, pra fila de NF nao ter que descobrir de novo
          // b236.6 (Codex): o selo "TEM NF DE DEVOLUCAO" tambem aqui. Eu ja
          // tinha feito isso pros EM TRANSITO e esqueci deste ramo — e e o
          // ramo que tem checkbox pra mandar pra fila de NF. Sem o selo, o
          // dono manda pra fila uma nota que ja existe.
          nf_devolucao: (() => {
            const ped = String(d.pedido || en?.pedido_descoberto || '').replace(/\s/g, '');
            return ped && NF_DEV_INDICE.has(ped) ? NF_DEV_INDICE.get(ped) : (d.nf_devolucao || null);
          })(),
          // b236.7 - AUDITEI OS DOIS RAMOS campo a campo, em vez de esperar
          // o proximo apontamento. `dinheiro` existia so nos EM TRANSITO.
          // Ele diz se o cliente JA FOI ESTORNADO — o front usa em 7 lugares,
          // inclusive pro aviso "ficou com o produto E com o dinheiro". Sem
          // ele, o card do alerta escondia isso justamente de quem vai
          // decidir emitir a NF.
          // b236.7: a matriz de saidas mostrou que `pack_varios_pedidos` nao
          // era consumido por ninguem. E o caso em que me RECUSEI a chutar o
          // pedido (pack com varios) — sem expor isso, o card fica vazio e o
          // dono nao sabe se e bug ou decisao. Agora o card diz.
          pack_varios_pedidos: d.pack_varios_pedidos || en?.pack_varios_pedidos || null,
          dinheiro: d.marketplace === 'ml'
            ? (d.status_money === 'refunded' ? 'estornado_cliente'
              : (d.status_money === 'retained' ? 'retido_com_voce' : null))
            : (d.dinheiro || null), cliente: en?.cliente || null, nf: en?.nf || null, produto: en?.produto || null, sku: en?.sku || null, qtd: en?.qtd || null, valor_nf: en?.valor_nf || null, logistica: en?.logistica || null, pack_id: d.pack_id || en?.pack_id || null, itens: en?.itens || [], magalu_delivery_uuid: en?.magalu_delivery_uuid || null, magalu_returns: en?.magalu_returns || [], magalu_tickets: en?.magalu_tickets || [] };
      });
      // b236.2 (Codex): CONSULTAR o banco com os pedidos descobertos.
      //
      // Meu filtro anterior era inutil: `achados` foi montado com os pedidos
      // que os candidatos JA tinham — o descoberto nao estava la, entao
      // `achados.has()` sempre dava falso. Consultar antes e filtrar depois
      // nao adianta; tem que RECONSULTAR.
      // b236.3 (Codex): o PACK tambem identifica a triagem. Quando a venda e
      // um pack, o registro pode ter sido gravado com o pack no `order_id` ou
      // no `shipment_id` — a busca normal do repo (linha ~350) procura nos
      // dois campos. Entao reconsulto com pedidos E packs descobertos.
      // b236.5 (Codex): num pack com VARIOS pedidos, a triagem pode estar
      // registrada por qualquer um deles — nao so pelo que eu escolhi (ou
      // pelo pack). Junto todos os que o enriquecimento descobriu.
      const novosIds = [...new Set([
        ...nuncaBipadas.map(d => String(d.pedido || '')),
        ...nuncaBipadas.map(d => String(d.pack_id || '')),
        ...nuncaBipadas.flatMap(d => (d.pedidos_do_pack || []).map(String)),
      ].filter(v => v && !pedidos.includes(v) && !trks.includes(v)))];
      if (novosIds.length) {
        try {
          // b236.4 (Codex): a coluna `pack_id` EXISTE e a triagem grava nela
          // (server.js:2641); a busca de status ja consulta por ela
          // (linha 2473). Eu tinha lido so a busca da linha ~350 e assumido
          // que eram dois campos. Item 12 do checklist, de novo.
          const { data } = await supabase.from('devolucoes')
            .select('order_id, shipment_id, pack_id')
            .or(novosIds.map(v => `order_id.eq.${v},shipment_id.eq.${v},pack_id.eq.${v}`).join(','));
          for (const r of (data || [])) {
            if (r.order_id) achados.add(String(r.order_id));
            if (r.shipment_id) achados.add(String(r.shipment_id));
            if (r.pack_id) achados.add(String(r.pack_id));
          }
        } catch (e) { /* sem isto o card so continua aparecendo, nao piora */ }
      }
      nuncaBipadas = nuncaBipadas.filter(d =>
        !(d.pedido && achados.has(String(d.pedido)))
        && !(d.pack_id && achados.has(String(d.pack_id)))
        && !((d.pedidos_do_pack || []).some(p => achados.has(String(p)))));
    }

      // b274.2 (Codex, P2) - ⚠️ AS RECENTES FORA DO `if` DO ALERTA.
      //
      // Este bloco estava DENTRO do `if (candidatos.length > 0)`. Quando ha
      // entregas dos ultimos 5 dias mas NENHUMA na janela de alerta (5-90
      // dias), o `if` inteiro e pulado — e as recentes saiam CRUAS, sem
      // pedido descoberto e sem NF. Ou seja: justamente no dia tranquilo,
      // sem alertas, a estrela nao apareceria.
      {
        // b308 (Codex, P2) - IDENTIDADE ANTES DA TRIAGEM.
        //
        // Ordem antiga: consultava `devolucoes`/`espreita_notas` com o
        // `pedido`/`tracking` CRU, e SO DEPOIS descobria a identidade. Uma
        // devolucao ML que so tinha rastreio (o pedido nasce aqui) podia
        // estar registrada em `devolucoes` pelo PEDIDO — e a consulta,
        // feita ANTES de descobrir, nunca via isso: a devolucao ja triada
        // continuava na lista e ganhava estrela como se ninguem tivesse
        // mexido. O alerta ja faz essa reconsulta pos-identidade
        // (`novosIds`, acima); esta faltava aqui.
        //
        // TETO junto (b307): sem ele, a mesma identidade que este conserto
        // precisa travava `montarEspreita()` inteiro numa janela cheia.
        const TETO_IDENT_RECENTES = 12;
        await resolverIdentidadeEspreita(entreguesRecentes, TETO_IDENT_RECENTES);

        // ⚠️ o filtro de `baixado` (Codex, P2): devolucao ja triada nos
        // ultimos 5 dias vinha como se ninguem tivesse mexido. O
        // `.filter(!baixado)` do cruzamento nao pegava porque `brutos` nao
        // traz esse campo — quem traz e a tabela `espreita_notas`.
        try {
          // ⚠️ b274.3 (Codex, P2) - DUAS FONTES, e eu so olhava uma.
          //
          // `espreita_notas.baixado` e a baixa MANUAL. Quem foi BIPADO
          // normalmente esta na tabela `devolucoes` — e o alerta ja checa
          // isso (o `achados`, no bloco acima). Sem esta parte, devolucao
          // triada ontem seguia na lista, ganhava NF no enriquecimento, e
          // aparecia com ESTRELA como se ninguem tivesse mexido.
          //
          // b308.1 (Codex, P2): os campos lidos AQUI ja sao os RESOLVIDOS
          // (identidade rodou acima) — pedido descoberto pelo rastreio
          // entra na consulta como se sempre tivesse existido.
          const pedidosR = [...new Set(entreguesRecentes
            .map((d) => String(d.pedido || '')).filter(Boolean))];
          const trksR = [...new Set(entreguesRecentes
            .map((d) => String(d.tracking || '')).filter(Boolean))];
          // b308.2 (Codex, P2): o PACK tambem identifica a triagem — mesmo
          // motivo do alerta (b236.3/b236.4): a venda de carrinho pode
          // estar gravada pelo pack, nao so pelo pedido descoberto dele.
          const packsR = [...new Set(entreguesRecentes
            .map((d) => String(d.pack_id || '')).filter(Boolean))];
          const triadas = new Set();
          if (pedidosR.length) {
            const { data } = await supabase.from('devolucoes')
              .select('order_id').in('order_id', pedidosR);
            for (const r of (data || [])) triadas.add(String(r.order_id));
          }
          if (trksR.length) {
            const { data } = await supabase.from('devolucoes')
              .select('shipment_id').in('shipment_id', trksR);
            for (const r of (data || [])) triadas.add(String(r.shipment_id));
          }
          if (packsR.length) {
            const { data } = await supabase.from('devolucoes')
              .select('pack_id').in('pack_id', packsR);
            for (const r of (data || [])) triadas.add(String(r.pack_id));
          }

          const chavesR = entreguesRecentes.map((d) => d.chave_nota).filter(Boolean);
          const porChaveR = {};
          if (chavesR.length) {
            const { data } = await supabase.from('espreita_notas')
              .select('chave, baixado').in('chave', chavesR);
            for (const n of (data || [])) porChaveR[n.chave] = n;
          }

          entreguesRecentes = entreguesRecentes
            .map((d) => ({ ...d, baixado: !!porChaveR[d.chave_nota]?.baixado }))
            .filter((d) => !d.baixado)
            .filter((d) => !triadas.has(String(d.pedido || ''))
                        && !triadas.has(String(d.tracking || ''))
                        && !triadas.has(String(d.pack_id || '')));
        } catch (e) { /* sem as tabelas, segue sem filtrar */ }

        // ⚠️ SEM TETO ARTIFICIAL (Codex, P2): eu tinha posto 15, e acima de
        // 15 entregas em 5 dias o resto ficava sem NF — e sem NF nao ha
        // cruzamento. A janela e curta por natureza; o `ESP_ENRIQ` ja esta
        // quente do alerta acima, entao a maioria nem sonda.
        // ⚠️ b274.3 (Codex, P2) - O TETO VOLTA, E AGORA COM MOTIVO ESCRITO.
        //
        // Na rodada anterior eu TIREI o teto de 15 porque acima disso o
        // resto ficava sem NF. Mas criou pior: com cache FRIO e 5 dias
        // movimentados, o `montarEspreita` espera TODOS serialmente — e ele
        // esta no caminho da TELA. Troquei "alguns sem estrela" por "a tela
        // inteira lenta", que e o problema que passei o dia consertando na
        // busca por nome.
        //
        // 📌 O DESENHO CERTO E O DO ALERTA: espera um punhado (pra primeira
        // carga nao vir vazia) e joga o RESTO no enriquecimento de fundo. O
        // que nao veio agora vem no proximo refresh, e ninguem espera.
        const TETO_ENRIQ_RECENTES = 12;
        await garantirEnriquecimentoEspreita(entreguesRecentes, TETO_ENRIQ_RECENTES);
        // e o que sobrar vai pro enriquecimento de fundo, como o alerta faz
        dispararEnriquecimentoEspreita(entreguesRecentes);

        for (const d of entreguesRecentes) {
          const en = d.chave_nota ? ESP_ENRIQ.get(d.chave_nota) : null;
          if (!en) continue;
          d.cliente = en.cliente; d.nf = en.nf; d.produto = en.produto;
          d.sku = en.sku; d.qtd = en.qtd; d.valor_nf = en.valor_nf;
          d.pack_id = en.pack_id; d.itens = en.itens || d.itens;
          // ⚠️ A SERIE — LIMITE CONHECIDO, NAO RESOLVIDO AQUI (Codex, P2).
          //
          // O cruzamento casa por numero+SERIE, e o `chaveNF` assume '1'
          // quando a serie vem vazia. O ML Full usa SERIE 2, entao devolucao
          // do Full nao casa e nao ganha estrela.
          //
          // ⚠️ MAS O ENRIQUECIMENTO NAO PRODUZ SERIE NENHUMA — conferi os
          // campos que ele devolve: cliente, nf, produto, sku, qtd,
          // valor_nf, pack_id, itens, logistica, magalu_*. Nao ha `serie`
          // nem a chave de acesso (de onde ela sairia).
          //
          // Copiar um campo inexistente seria fingir que resolvi. O
          // conserto de verdade e o enriquecimento passar a expor a serie —
          // trabalho proprio, e afeta o alerta tambem.
          //
          // 📌 Efeito hoje: a estrela funciona pras devolucoes de serie 1
          // (matriz), que sao a maioria; as do Full ficam de fora ate isso
          // ser feito.
        }
      }

  } catch (e) { nuncaBipadas = []; }
  const resultadoEsp = ({
    ok: true,
    quente: magaluR.quente || mlR.quente || shopeeR.quente,
    // 29/10: marca nf_devolucao_xml (NF de devolucao provada pelo XML — vale a feita a mao no Bling)
    em_transito: marcarNfDevolucaoXml(unificada, NF_DEV_XML_DEPS),
    atrasadas_30d: unificada.filter(d => (d.dias_em_transito || 0) > 30),
    ml_aguardando_postagem: mlR.aguardando_postagem || 0,
    magalu_chegadas_30d: magaluR.chegadas_30d || 0,
    shopee_recebidas_baixadas: recebidasShopee,
    baixadas_manuais: baixadasManuais,
    nunca_bipadas: marcarNfDevolucaoXml(nuncaBipadas, NF_DEV_XML_DEPS),

    // b274 - ⚠️ AS ENTREGUES RECENTES, PRA BUSCA CASAR A ESTRELA.
    //
    // O `nunca_bipadas` acima ja e a lista de entregues — mas com PISO DE 5
    // DIAS, e o piso existe por um bom motivo: recem-entregue pode estar so
    // na fila de recebimento do galpao, e alertar seria falso alarme.
    //
    // ⚠️ SO QUE O PISO SERVE AO ALERTA, NAO A BUSCA. A devolucao do Charles
    // Alexandre foi entregue em 05/09 (ontem): ela nao e alerta nenhum, mas
    // E EXATAMENTE a caixa que o estoquista tem na mao agora. Sem esta
    // lista, o cruzamento nao acha e o card sai sem estrela.
    //
    // Entao: lista separada, mesma origem, SEM o piso. O alerta continua
    // igual — nao mexo em `nuncaBipadas`.
    entregues_recentes: marcarNfDevolucaoXml(entreguesRecentes, NF_DEV_XML_DEPS),
    fontes: { magalu: magaluR.quente, ml: mlR.quente, shopee: shopeeR.quente, nf_entrada: nfEntradaGood.statusIndice() },
    erro: magaluR.erro || shopeeR.erro || null,
  });
  // b521: os extras viajam NO resultado (nao em global: duas montagens simultaneas se misturariam).
  // Nao enumeravel: nao vai pro JSON da tela nem pro spread do cache.
  Object.defineProperty(resultadoEsp, 'shopee_extras_captura', { value: shopeeExtras, enumerable: false });
  return resultadoEsp;
}

// v4.51 - a rota: serve o cache instantaneo se recente; senao monta e cacheia.
// b295 (review do Codex) - IDS FISCAIS **DESTA** EMPRESA.
//
// A primeira versao aceitava `?empresa=amb` e roteava pro modulo da AMB aqui
// da raiz. Isso NAO funciona: a AMB autentica com o cookie `sessao_amb`, que
// vive em `Path=/amb` — o navegador simplesmente nao manda esse cookie pra
// uma rota na raiz, e `credentials: 'include'` nao muda restricao de path.
// Quem estivesse logado so na AMB levava 401 sempre. E a AMB **ja tem** a
// propria rota (`/amb/api/ids-fiscais`, b283), com a sessao certa.
//
// Entao: cada empresa responde na PROPRIA area, com a PROPRIA sessao. O
// Bridge escolhe o endereco conforme a empresa da devolucao — continua sendo
// escolha explicita, que era o ponto.
//
// E `empresa` e OBRIGATORIA: sem ela, 400. Assumir "good" por omissao
// transformaria um parametro faltando em **emissao na empresa errada**.
app.get('/api/ids-fiscais', requerLogin, async (req, res) => {
  const alvo = String(req.query.empresa || '').trim().toLowerCase();
  if (!alvo) {
    return res.status(400).json({
      ok: false,
      erro: 'informe a empresa: /api/ids-fiscais?empresa=good',
      aceitas_aqui: ['good'],
      // ⚠️ b370 - a lista sai do REGISTRO, nao cravada.
      //
      // Era `{ ambtotal: '/amb/api/ids-fiscais' }` — correto hoje, mas com a
      // Girassol montada a mensagem citaria so a AMB, e quem procurasse os
      // ids da Girassol nao acharia o caminho.
      outras_empresas: Object.fromEntries(
        require('./lib/empresas').empresasAtivasNoDevolucoes()
          .map((e) => [e.chave, (e.rota || '') + '/api/ids-fiscais'])),
    });
  }
  if (alvo === 'good') {
    return res.json({ ok: true, empresa: 'good', ...(await blingClient.idsFiscais()) });
  }
  if (alvo === 'amb' || alvo === 'ambtotal') {
    // nao atendemos a AMB daqui: a sessao dela nao chega nesta rota
    return res.status(400).json({
      ok: false,
      erro: 'a AMB responde na propria area, com a sessao dela',
      use: '/amb/api/ids-fiscais',
    });
  }
  return res.status(400).json({ ok: false, erro: 'empresa desconhecida: ' + alvo, aceitas_aqui: ['good'] });
});

// ============================================================
// v4.69 - VENDAS ESTORNADAS SEM RETORNO
// ------------------------------------------------------------
// Lista as vendas que o marketplace reembolsou SEM devolucao fisica —
// o produto nunca volta, mas a NF de venda continua emitida, gerando
// imposto sobre uma receita que nao existiu.
//
// Ideia do dono (29/08):
//
//   "se a venda foi cancelada, a gente pode cancelar a nota fiscal e
//    isentar ao menos o imposto da venda. se não der pra cancelar, a
//    gente gera a nota fiscal de devolução q dá na mesma"
//
// TAMANHO DO PROBLEMA: no TikTok da Girassol, o filtro "Apenas
// reembolso" mostrava 62 casos contra 103 com devolucao. Metade das
// solicitacoes nunca vira pacote.
//
// O PRAZO decide o que fazer (medido na madrugada de 25-28/08):
//   ate 20 dias  -> da pra CANCELAR a NF (cStat 135 ate 24h, 155 depois)
//   passou disso -> so NF de devolucao (501 intempestivo, sem contorno)
//
// O DEPOSITO E O DE DEFEITO, nao o geral — pedido dele: "não integrarão
// o estoque normal, pois nunca recebemos d volta". O objetivo aqui e
// so fiscal.
//
// ⚠️ NAO EMITE NADA. So lista e ordena; quem decide e emite e ele, no
// fluxo de sempre.
// ============================================================
// ============================================================
// v4.81 - REGISTRAR UM CASO DO CARD PRA PODER EMITIR A NF
// ------------------------------------------------------------
// [stated] "se tá ali, pode até criar gerar automático esse registro.
// pq no fim, o q vai interessar mm é a emissão da NF e pra qual
// depósito eu vou direcionar"
//
// POR QUE PRECISA DISTO: quem emite a NF de devolucao e a extensao
// Bridge, e ela grava o resultado usando o id de uma TRIAGEM. Os casos
// do card de estornadas nao tem triagem — ninguem bipou nada, o produto
// nem sempre voltou.
//
// Entao, quando o dono manda emitir, crio o registro na hora. Faz
// sentido: o caso VIRA uma devolucao de verdade no momento em que ele
// decide emitir a nota. E dai em diante e o fluxo de sempre — lote,
// deposito, esteira, concluido.
//
// ⚠️ SOBRE O ESTOQUE, e vale registrar porque eu estava errado:
// pensei que dar entrada num caso `nf_sem_saida` (produto que nunca
// saiu do CD) duplicaria o inventario. Nao duplica. A NF DE VENDA JA
// DEU BAIXA no estoque quando foi emitida — o sistema acha que o
// produto saiu, mas ele esta la. A devolucao com entrada CORRIGE essa
// diferenca. [stated] Correcao dele: "nos casos q o produto nunca foi
// postado, é só gerar devolução normal, e depósito Geral. Simples."
// ============================================================
app.post('/api/admin/sem-retorno/registrar', requerAdmin, async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ ok: false, erro: 'Supabase nao configurado' });

    const d = req.body || {};
    const pedido = String(d.pedido || '').trim();
    if (!pedido) return res.status(400).json({ ok: false, erro: 'sem pedido, nao da pra registrar' });

    // JA EXISTE? devolvo o id em vez de criar outro. Sem isto, clicar
    // duas vezes criaria dois registros da mesma devolucao — e duas
    // portas pra emitir a mesma nota.
    // v4.81.1 (Codex): a chave e a SOLICITACAO, nao o pedido.
    //
    // O TikTok abre uma solicitacao por ITEM, e o Magalu pode ter varias
    // notas por pedido. Procurando so por `order_id`, a segunda solicitacao
    // do mesmo pedido reaproveitaria o registro da primeira — e se aquela
    // ja tem NF, esta seria BLOQUEADA com "ja emitida", quando na verdade
    // e outro caso, ainda pendente.
    //
    // O marcador `[caso:X]` na descricao identifica a solicitacao. Casos
    // antigos (sem marcador) continuam casando por pedido, que e o que da
    // pra fazer com o dado que existe.
    const chaveCaso = String(d.chave_caso || '').trim();
    const { data: doPedido, error: erroBusca } = await supabase
      .from('devolucoes')
      .select('id, nf_devolucao_id_bling, problema_descricao')
      .eq('order_id', pedido);
    if (erroBusca) return res.status(500).json({ ok: false, erro: erroBusca.message });

    // b194.1: procura o id atual E o legado, pelo mesmo motivo do filtro
    const legados = [d.chave_caso_legado, d.chave_caso_legado2]
      .map((x) => String(x || '').trim()).filter(Boolean);
    const existente = chaveCaso
      ? (doPedido || []).find((r) => {
        const desc = String(r.problema_descricao || '');
        return desc.includes('[caso:' + chaveCaso + ']')
          || legados.some((l) => desc.includes('[caso:' + l + ']'));
      })
      : (doPedido || [])[0];

    if (existente) {
      return res.json({
        ok: true,
        id: existente.id,
        ja_existia: true,
        nf_ja_emitida: !!existente.nf_devolucao_id_bling,
      });
    }

    const { data, error } = await supabase
      .from('devolucoes')
      .insert({
        // b193.1 (Codex): entra na fila normal, MAS marcado.
        //
        // Na fila, o card ganha o botao "rascunho ou emitir" e o checkbox da
        // esteira — e a esteira manda `emitir: true` SEMPRE. Isso contorna a
        // protecao de so-rascunho que este PR criou, e transmitiria pra
        // SEFAZ a devolucao da nota INTEIRA.
        //
        // O marcador `[SO RASCUNHO]` na descricao e lido pela esteira e pelo
        // card (abaixo), que passam a oferecer so o rascunho.
        tipo: 'aprovado',           // entra na fila normal de "aguardando NF"
        status: 'pendente',
        order_id: pedido,
        // 22/12/2026 (auditoria do Codex A321: "O registro de estorno sem retorno da GOOD omite um campo obrigatorio"):
        // na tabela da GOOD o `shipment_id` e OBRIGATORIO (o mesmo que o defeito de estoque manual ja tinha batido — b294,
        // acima: "null value in column shipment_id violates not-null constraint") e este insert nao mandava: o banco
        // recusava e o registro voltava 500. O estorno sem retorno NAO TEM rastreio fisico — ninguem bipou caixa nenhuma.
        // Vai um identificador SINTETICO e explicito, da SOLICITACAO (o caso; sem ele, o pedido): nao e rastreio de
        // transportadora nenhuma, nao casa com caixa que chega, e diz na cara o que e. Sem mexer no banco.
        shipment_id: marcadores.rastreioSintetico(chaveCaso || pedido),
        produto_titulo: d.produto || null,
        produto_sku: d.sku || null,
        produto_qtd: d.qtd || null,
        nf_numero: d.nf_numero || null,
        nf_chave: d.nf_chave || null,
        nf_id_bling: d.nf_id_bling || null,
        funcionario: 'Sistema (card estornadas)',
        // b199.6 (Codex): GRAVAR o que a fila vai precisar depois.
        //
        // O lote manda o caso pra "Aprovadas", e o rascunho e gerado LA —
        // por um card que so tem o que esta no banco. Sem estes campos:
        //   - a trava de NF duplicada nao roda (precisa de cliente e data)
        //   - o deposito cai em GERAL (o marcador de defeito se perde)
        // Consertei o caminho direto e esqueci que o lote passa pela fila.
        // b199.7 (Codex): SO colunas que a tabela de triagens tem.
        //
        // Eu tinha posto `cliente_nome` e `nf_emitida_em`, que so existem em
        // `devolucoes_capturadas` — o PostgREST rejeitaria a LINHA INTEIRA,
        // e o registro falharia todo, nao so em parte.
        //
        // `buyer_nome` existe (o insert da triagem usa). A DATA nao tem
        // coluna aqui, entao vai na descricao, de onde o card pode ler.
        buyer_nome: d.cliente || null,
        // b210.6 (Codex): a serie escolhida entra no vinculo da NF, pra o
        // card da fila saber que a nota e do Full
        nf_id_bling: d.nf_id_bling || null,
        // ⚠️ o RASTRO de onde veio: quem olhar este registro depois precisa
        // saber que NAO houve bipagem — o produto pode nem ter voltado.
        // `[DEFEITO]` na descricao: as filas leem `d.status || d.tipo` pra
        // decidir o deposito, e a palavra "defeito" ali faz `ehProblema`
        // casar. E o unico canal que atravessa sem coluna nova.
        problema_descricao: marcadores.montarDescricao({ ...d, chave_caso: chaveCaso }),
      })
      .select('id')
      .single();

    if (error) return res.status(500).json({ ok: false, erro: error.message });

    // b199.4 (Codex): o cliente aqui chama-se `supabase`, nao `sb`.
    // Copiei o bloco da AMB sem trocar o nome — dava ReferenceError, que o
    // catch abaixo ENGOLIA. A limpeza nunca rodava e ninguem saberia.
    //
    // CORRIDA entre duas abas. Nao ha indice unico pro
    // marcador, entao dois cliques simultaneos passam os dois pelo select
    // acima e criam DOIS registros da mesma devolucao — duas portas pra
    // emitir a mesma nota.
    //
    // Releio depois de inserir: se apareceu outro com o mesmo `[caso:X]` e
    // ele e mais antigo, apago o meu e devolvo o dele.
    if (chaveCaso) {
      try {
        const { data: dobrados } = await supabase
          .from('devolucoes')
          .select('id, problema_descricao')
          .eq('order_id', pedido);
        const mesmos = (dobrados || [])
          .filter((r) => String(r.problema_descricao || '').includes('[caso:' + chaveCaso + ']'))
          .sort((a, b) => Number(a.id) - Number(b.id));
        if (mesmos.length > 1 && String(mesmos[0].id) !== String(data.id)) {
          await supabase.from('devolucoes').delete().eq('id', data.id);
          return res.json({ ok: true, id: mesmos[0].id, ja_existia: true, corrida_resolvida: true });
        }
      } catch (e) { /* na duvida fica o que inseri; o front nao duplica sozinho */ }
    }

    return res.json({ ok: true, id: data.id, ja_existia: false });
  } catch (e) {
    return res.status(500).json({ ok: false, erro: String(e.message || e).slice(0, 200) });
  }
});

app.get('/api/admin/sem-retorno', requerAdmin, async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ ok: false, erro: 'Supabase nao configurado' });

    // b188 - a janela vai ate 365 dias, e o padrao subiu pra 365 tambem:
    // o dono perguntou "puxa desde o comeco do ano?". Puxa — e faz sentido,
    // porque NF de devolucao nao tem prazo (so o CANCELAMENTO tem 20 dias).
    // Caso antigo continua rendendo imposto de volta.
    const dias = Math.min(730, Math.max(1, parseInt(req.query.dias, 10) || 365));
    // b195.3 (Codex): `?de=` vale pros DOIS marketplaces. So o Magalu
    // respeitava, entao pedir uma fatia trazia TikTok do periodo inteiro.
    // b195.4 (Codex): validar a data ANTES de usar. `?de=ontem` viraria
    // "Invalid Date" e `.toISOString()` LANCA — a rota inteira responderia
    // 500 por causa de um parametro mal digitado.
    //
    // E a janela ancora no `?ate=` quando ele vem: senao, pedir uma fatia
    // antiga sem `?de=` abriria HOJE menos `dias`, e as pontas podiam nem
    // se cruzar. Mesma correcao que ja fiz no Magalu.
    const dePedidoRaw = String(req.query.de || '').trim();
    const atePedidoRaw = String(req.query.ate || '').trim();
    const dataOuNull = (txt) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(txt)) return null;
      const t = new Date(txt + 'T00:00:00Z');
      if (!Number.isFinite(t.getTime())) return null;
      // b195.5 (Codex): `2026-02-31` NAO e invalido pro Date — ele normaliza
      // pra 03/03 em silencio, e a janela vira outra sem ninguem saber.
      // Confiro que a data VOLTA igual ao que foi pedido.
      return t.toISOString().slice(0, 10) === txt ? t : null;
    };
    const deValido = dataOuNull(dePedidoRaw);
    const ateValido = dataOuNull(atePedidoRaw);
    const fimBase = ateValido ? ateValido.getTime() : Date.now();
    const desde = deValido
      ? deValido.toISOString()
      : new Date(fimBase - dias * 864e5).toISOString();

    // b188.3 (Codex): ?ate=AAAA-MM-DD alcanca o que ficou fora do corte.
    //
    // A ordem e do mais recente pro mais antigo, entao o corte come a cauda.
    // Com `ate`, o dono empurra a janela pra tras e ve os anteriores — sem
    // eu precisar paginar, que complicaria a rota por pouco ganho.
    const ateParam = String(req.query.ate || '').trim();
    const ate = /^\d{4}-\d{2}-\d{2}$/.test(ateParam)
      ? new Date(ateParam + 'T23:59:59Z').toISOString()
      : null;

    // b184 (Codex): FILTRAR NO BANCO, nao depois.
    //
    //   1. `empresa` — a tabela e COMPARTILHADA (uma linha por empresa,
    //      foi decisao de desenho). Sem este filtro, o painel da GOOD
    //      mostraria devolucoes da AMB e da Girassol.
    //   2. `tipo_tiktok` e `status` — eu filtrava em JS DEPOIS do limite
    //      de 500. Numa janela com mais de 500 capturadas, os reembolsos
    //      podiam ficar todos de fora e a lista vinha vazia sem motivo.
    //
    // O limite agora se aplica ao que interessa, nao ao bolo inteiro.
    // b184.1 (Codex): a empresa e FIXA, nao vem da querystring.
    //
    // Eu aceitava ?empresa=amb e o admin da GOOD via os dados da AMB so
    // trocando a URL — vazamento entre empresas, e o oposto do isolamento
    // que o resto do projeto mantem (server separado, tabela separada,
    // login separado). Este servidor E o da GOOD; a AMB tem o dela.
    const empresa = 'good';
    const LIMITE = 500;

    let consulta = supabase
      .from('devolucoes_capturadas')
      .select('*')
      .eq('empresa', empresa)
      .eq('tipo_tiktok', 'REFUND')
      // b184.1 (Codex): a JANELA e do REEMBOLSO, nao da captura. `capturado_em`
      // e quando NOS gravamos — a captura roda de hora em hora e regrava tudo,
      // entao ?dias=7 trazia 6 meses de historico. Filtro por criado_no_mkt,
      // que e quando a devolucao nasceu no marketplace.
      .gte('criado_no_mkt', desde)
      // b195.6 (Codex): o `?ate=` tambem CORTA em cima. Sem isto, pedir uma
      // fatia antiga trazia o TikTok ate hoje — a janela do Magalu terminava
      // na data pedida e a do TikTok nao, e as duas listas nao batiam.
      .lt('criado_no_mkt', ateValido
        ? new Date(ateValido.getTime() + 864e5).toISOString()
        : new Date(Date.now() + 864e5).toISOString())
      // b184.1: e o STATUS tambem no banco. Filtrar "concluida" em JS depois
      // do limite tinha o mesmo defeito de antes: numa janela cheia de
      // pendentes, as concluidas ficavam de fora.
      .in('status', ['RETURN_OR_REFUND_REQUEST_COMPLETE', 'REFUND_SUCCESS', 'COMPLETE', 'SUCCESS'])
      .order('criado_no_mkt', { ascending: false })
      .limit(LIMITE);

    if (ate) consulta = consulta.lte('criado_no_mkt', ate);

    const { data, error } = await consulta;

    if (error) return res.status(500).json({ ok: false, erro: error.message });

    // b188.2 (Codex): AVISAR quando a janela encheu.
    //
    // Com 365 dias o volume cresce, e um corte silencioso em 500 esconderia
    // os casos mais antigos — justamente os que ja passaram do prazo de
    // cancelamento e so tem a NF de devolucao como saida. Paginar de
    // verdade complicaria a rota; dizer que cortou resolve: o dono estreita
    // a janela com ?dias= e ve o resto.
    const cortou = (data || []).length >= LIMITE;

    // rede de seguranca: o `in` acima ja filtrou, mas se o marketplace
    // criar um status novo com CANCEL no nome, ele nao passa aqui.
    // Solicitacao PENDENTE pode virar devolucao com retorno ou ser recusada
    // — emitir NF nela seria devolver o que talvez nem tenha sido reembolsado.
    const semRetorno = (data || []).filter((d) => {
      const st = String(d.status || '').toUpperCase();
      return st.indexOf('CANCEL') === -1;
    });

    // ja tem NF de devolucao? entao ja foi resolvida
    const pedidos = [...new Set(semRetorno.map((d) => d.pedido).filter(Boolean))];
    // b184 (Codex): esta consulta NAO pode falhar em silencio, nem ficar
    // pela metade. Se ela falhar e eu seguir, o painel mostra casos JA
    // RESOLVIDOS e o dono emite NF em duplicidade — pior que nao mostrar
    // nada. E o teto de 300 deixava de fora os pedidos seguintes, que
    // apareceriam como pendentes sem ser.
    // b184.5: so o conjunto FINO sobrevive — o descarte por pedido saiu,
    // porque escondia caso novo por causa de NF de solicitacao antiga.
    const resolvidosFinos = new Set();
    for (let i = 0; i < pedidos.length; i += 200) {
      const fatia = pedidos.slice(i, i + 200);
      const { data: tri, error: erroTri } = await supabase
        .from('devolucoes')
        // b187: a tabela da GOOD nao tem `tracking` — quem tem e a
        // `devolucoes_amb`. Eu adicionei o campo pensando na AMB e derrubei
        // a consulta aqui: "column devolucoes.tracking does not exist".
        //
        // O aviso do painel funcionou como devia (disse o motivo em vez de
        // mostrar lista errada), mas o certo e nao quebrar.
        .select('order_id, shipment_id, nf_devolucao_id_bling')
        .in('order_id', fatia)
        .not('nf_devolucao_id_bling', 'is', null);
      if (erroTri) {
        return res.status(500).json({
          ok: false,
          erro: 'nao consegui conferir quais ja tem NF de devolucao: ' + erroTri.message
            + ' — listar sem essa checagem mostraria casos ja resolvidos',
        });
      }
      // b184.1 (Codex): guardo os identificadores mais finos, porque
      // um PEDIDO pode ter varias solicitacoes (o TikTok abre uma por item).
      // Resolver a do item A nao resolve a do item B — descartar pelo pedido
      // esconderia a segunda, que continua devendo NF.
      // b184.5: a chave da captura pode ser o id da solicitacao OU o
      // rastreio. Aqui so tenho `shipment_id` — na GOOD e onde o rastreio
      // acaba caindo, porque a coluna `tracking` so existe na tabela da AMB.
      for (const t of (tri || [])) {
        if (t.shipment_id) resolvidosFinos.add(String(t.shipment_id));
      }
    }

    const AGORA = Date.now();
    // b184.5 (Codex): o descarte e SEMPRE pela solicitacao, nunca pelo pedido.
    //
    // Eu contava as irmas DEPOIS dos filtros (data, tipo, status, limite de
    // 500). Se uma solicitacao antiga do mesmo pedido ja foi resolvida e a
    // nova nao, sobra UMA na contagem — e a heuristica "pedido com uma so"
    // a descartava por causa da NF da outra. O caso fiscal novo sumia.
    //
    // A contagem sempre seria enganosa, porque so enxerga o que passou pelo
    // filtro. Entao abandonei a heuristica: comparo a chave DAQUELA
    // solicitacao com as ja resolvidas, e pronto.
    // b189 - o MAGALU entra DEPOIS do descarte por solicitacao resolvida.
    //
    // Aquele descarte compara com as triagens da tabela `devolucoes`, que e
    // do fluxo de bipe — os cancelados do Magalu nao passam por ali, entao
    // filtrar por aquele conjunto so os removeria por engano.
    // b189.1 - O MAGALU TAMBEM PRECISA DO DESCARTE, so que por PEDIDO.
    //
    // Caso real que o dono trouxe: o pedido 1554870118013124 (Antonio, NF
    // 076466) voltou fisicamente, o Lucas triou esta semana, e ele ja
    // aparece em "Aprovadas aguardando NF" com o botao de gerar. Se
    // aparecesse aqui tambem, seriam DUAS portas pra mesma nota — e duas
    // devolucoes emitidas sem ninguem perceber.
    //
    // O descarte fino acima compara chaves do TikTok (id da solicitacao ou
    // rastreio) e nao serve pro Magalu. Mas o PEDIDO serve: se ha triagem
    // daquele pedido, ele ja esta no fluxo normal.

    // b195 - A BUSCA DO MAGALU TINHA SUMIDO.
    //
    // O painel da GOOD respondia "magaluItens is not defined": em alguma
    // edicao anterior o bloco que POPULA a lista foi perdido e sobraram so
    // os comentarios. A rota inteira quebrava, e o dono via o card vermelho.
    //
    // Falha aqui nao pode derrubar a lista: o TikTok continua aparecendo,
    // com o aviso do que faltou.
    let magaluItens = [];
    let magaluErro = null;
    try {
      // b195.1 (Codex): respeitar ?de= e ?ate= quando vierem. O TikTok ja
      // respeitava; o Magalu ignorava e sempre terminava hoje — entao pedir
      // uma fatia antiga trazia o Magalu do periodo errado.
      // b195.4: reaproveita as datas ja VALIDADAS acima
      const atePedido = ateValido ? atePedidoRaw : '';
      const dePedido = deValido ? dePedidoRaw : '';
      // b195.2 (Codex): com `?ate=` antigo e sem `?de=`, a janela abria HOJE
      // menos `dias` e fechava numa data passada — podia nem se cruzar.
      // Ancoro o inicio no PROPRIO corte pedido.
      const fimJanela = atePedido || new Date().toISOString().slice(0, 10);
      const inicioJanela = dePedido
        || new Date(new Date(fimJanela + 'T12:00:00Z').getTime() - dias * 864e5)
          .toISOString().slice(0, 10);
      const rm = await magaluCancelados.buscar(empresa, { de: inicioJanela, ate: fimJanela });
      if (rm.ok) magaluItens = rm.itens;
      else magaluErro = rm.erro;
    } catch (e) {
      // b205 - o erro na tela DIZ se e bug nosso.
      //
      // Foi assim que o Magalu ficou 3 dias sem aparecer na GOOD: um
      // ReferenceError virava "magalu_erro" e parecia falha da ponte deles.
      erroCodigo.registrar(e, 'magalu-cancelados');
      magaluErro = erroCodigo.paraTela(e, 'magalu');
    }

    const pedidosMagalu = magaluItens.map((m) => m.pedido).filter(Boolean);
    const triadosSemMarcador = new Set();   // triagem de BIPE: derruba o pedido
    const casosRegistrados = new Set();     // registro do CARD: derruba so o caso
    if (pedidosMagalu.length) {
      for (let i = 0; i < pedidosMagalu.length; i += 200) {
        const { data: tri, error: erroTri } = await supabase
          .from('devolucoes')
          // b193.1 (Codex): `problema_descricao` E LIDO logo abaixo pra achar
          // o marcador `[caso:X]`. Sem ele no select, o campo vinha undefined
          // e TODO registro parecia triagem de bipe — o conserto dos irmaos
          // nao funcionava, e voltavam a sumir todos.
          .select('order_id, problema_descricao')
          .in('order_id', pedidosMagalu.slice(i, i + 200));
        if (erroTri) {
          // mesma regra do descarte do TikTok: falhar e melhor que listar
          // caso ja resolvido, que faria emitir NF duplicada
          return res.status(500).json({
            ok: false,
            erro: 'nao consegui conferir quais pedidos do Magalu ja foram triados: '
              + erroTri.message + ' — listar sem essa checagem mostraria casos ja no fluxo normal',
          });
        }
        // b190.2 (Codex): VOLTEI PRO DESCARTE POR PEDIDO — e o SKU nao serve.
        //
        // Eu tinha passado a casar PEDIDO+SKU pra nao derrubar o outro item
        // de uma nota com varios produtos. A revisao mostrou que o dado nao
        // suporta isso: `public/js/triagem.js` grava SEMPRE `nf.itens[0].sku`
        // e a quantidade SOMADA de todos os itens.
        //
        // Ou seja, na nota do Antonio (076466, dois SKUs) a triagem gravou
        // KJDDE-693-8 com qtd 4, independentemente do que o Lucas triou. Meu
        // casamento por SKU compararia com um valor que nao descreve o item
        // devolvido — e deixaria na lista um item JA resolvido, ou tiraria o
        // errado.
        //
        // Com dado errado, o descarte mais LARGO e o mais seguro: se ha
        // qualquer triagem daquele pedido, ele ja esta no fluxo normal e o
        // dono resolve tudo por la. Perde-se granularidade; nao se perde a
        // garantia de nao emitir NF duplicada, que e o que importa aqui.
        //
        // ⏳ DIVIDA REGISTRADA: a triagem deveria gravar o item que
        // realmente voltou. Enquanto nao gravar, nenhum consumidor desse
        // dado pode confiar no SKU de nota multi-item.
        // b193: separo o que veio do CARD (tem `[caso:X]`) do que veio do
      // BIPE. O primeiro derruba so aquele caso; o segundo, o pedido todo.
      for (const t of (tri || [])) {
        const desc = String(t.problema_descricao || '');
        const m = desc.match(/\[caso:([^\]]+)\]/);
        if (m) casosRegistrados.add(m[1]);
        else triadosSemMarcador.add(String(t.order_id));
      }
      }
    }

    // b193 (Codex): registrar UM caso do Magalu nao pode sumir com os IRMAOS.
    //
    // O descarte era por pedido. Assim que o dono clicasse em gerar num
    // pedido com varias notas, TODAS sumiam da lista — inclusive as que
    // ainda nao tem NF de devolucao. Ele nao teria como voltar nelas.
    //
    // Agora o registro criado pelo card carrega `[caso:X]`, entao dou
    // preferencia a essa chave. Triagem SEM marcador (a de bipe normal)
    // continua derrubando o pedido todo: ali o produto voltou de verdade e
    // o caso ja esta no fluxo.
    const itens = semRetorno
      .filter((d) => {
        const chaveDela = String(d.chave_marketplace || d.id || '');
        // b199.7 (Codex): o registro do CARD tambem tira o caso da lista.
        //
        // `resolvidosFinos` so pega quem JA tem NF de devolucao emitida —
        // um caso do TikTok registrado pelo lote continuava aparecendo, e o
        // dono registraria de novo achando que nao funcionou.
        if (casosRegistrados.has(chaveDela)) return false;
        if (casosRegistrados.has(String(d.pedido || ''))) return false;
        return !resolvidosFinos.has(chaveDela);
      })
      .concat(magaluItens.filter((m) => {
        // b194.1 (Codex): reconhecer TAMBEM o id antigo. Registros feitos
        // antes de o numero ser corrigido tem o id velho em `[caso:X]`; sem
        // isto eles ficariam orfaos e o caso voltaria como pendente, com
        // risco de o dono emitir uma segunda NF.
        if (casosRegistrados.has(String(m.id))) return false;
        if (m.id_legado && casosRegistrados.has(String(m.id_legado))) return false;
        // b194.2 (Codex): havia DOIS formatos antigos de id, e cobrir so um
        // deixaria o outro orfao — que e o problema que este campo veio
        // resolver.
        if (m.id_legado2 && casosRegistrados.has(String(m.id_legado2))) return false;
        return !triadosSemMarcador.has(String(m.pedido));       // triagem de bipe
      }))
      .map((d) => {
        // b184 (Codex): O RELOGIO CONTA DA EMISSAO DA NOTA, nao da devolucao.
        //
        // A devolucao nasce dias (as vezes semanas) depois da venda. Contar
        // dali dava MAIS prazo do que existe: um caso com nota de 25 dias
        // atras e devolucao de 3 apareceria como "cancelavel", e o
        // cancelamento seria recusado com 501 na cara do dono.
        //
        // A CHAVE DA NF-e carrega a competencia nas posicoes 2-5 (AAMM), e
        // a captura ja guarda a chave. Uso o mes da chave como base, com a
        // devolucao de reserva quando nao ha chave.
        //
        // Ainda e aproximacao — a chave da o MES, nao o dia. Assumo o dia 1,
        // que e a leitura mais CONSERVADORA: mostra menos prazo do que pode
        // haver, nunca mais.
        let base = null;
        let baseOrigem = null;

        // b189 - o MAGALU traz a DATA EXATA de emissao (`nf_emitida_em`), e
        // ela e melhor que a chave: a chave so da o mes, e eu assumo dia 1
        // pra errar pro lado seguro. Com a data real, o prazo e o real.
        if (d.nf_emitida_em) {
          const t = new Date(d.nf_emitida_em).getTime();
          if (Number.isFinite(t)) { base = t; baseOrigem = 'data_emissao'; }
        }

        const chave = String(d.nf_chave || '').replace(/\D/g, '');
        if (base == null && chave.length === 44) {
          const aa = parseInt(chave.slice(2, 4), 10);
          const mm = parseInt(chave.slice(4, 6), 10);
          if (aa >= 0 && mm >= 1 && mm <= 12) {
            // b184.1 (Codex): a chave da o MES, nao o dia. Uma nota emitida
            // dia 28 apareceria com 27 dias a mais de idade do que tem.
            //
            // Buscar a data exata no Bling seria uma chamada por item — o
            // painel ficaria lento pra ganhar precisao num campo que ele
            // confere antes de agir de qualquer forma.
            //
            // Entao: uso o dia 1 (a nota tem NO MAXIMO essa idade), mas so
            // ofereco CANCELAR quando ate o ULTIMO dia do mes ainda estaria
            // no prazo. Assim nunca sugiro cancelar algo ja intempestivo;
            // no maximo deixo de sugerir num caso que ainda daria — e ai o
            // dono decide olhando o Bling.
            base = Date.UTC(2000 + aa, mm - 1, 1);
            baseOrigem = 'chave_nfe';
          }
        }
        // b195.5 (Codex): o Magalu traz `cancelado_em`, que e MUITO mais
        // perto da emissao que a data da captura. Sem isto, um caso do
        // Magalu sem chave caia em `criado_no_mkt` — que pode ser de hoje,
        // dando prazo de cancelamento que nao existe.
        if (base == null && d.cancelado_em) {
          const t = new Date(d.cancelado_em).getTime();
          if (Number.isFinite(t)) { base = t; baseOrigem = 'evento_magalu'; }
        }
        if (base == null && d.criado_no_mkt) {
          base = new Date(d.criado_no_mkt).getTime();
          baseOrigem = 'devolucao';   // aproximacao: da MAIS prazo que o real
        }

        const diasDesde = base ? Math.floor((AGORA - base) / 864e5) : null;

        // b184.1: quando a base e o mes da chave, o dia real pode ser ate 30
        // dias depois. Pra NUNCA sugerir cancelamento intempestivo, exijo que
        // o pior caso (dia 1) ainda esteja no prazo.
        //
        // b190.3 (Codex): E QUEM JA VOLTOU NAO CANCELA.
        //
        // Se o produto retornou (classe `estornado_apos_envio` do Magalu, ou
        // devolucao registrada), cancelar a nota de venda seria errado: houve
        // circulacao de mercadoria, ida e volta. O caminho ali e a NF de
        // DEVOLUCAO, que documenta a entrada. Cancelar apagaria uma operacao
        // que existiu de verdade.
        const jaVoltou = !!d.tem_devolucao_registrada;

        // b190.6 (Codex): CANCELAMENTO EXIGE PROVA DE QUE NAO SAIU.
        //
        // Eu escrevi no proprio modulo que "sem returns[] nao prova que o
        // produto nao saiu" — e depois sugeri cancelar mesmo assim. Se a
        // mercadoria circulou e o cliente ficou com ela, cancelar a nota de
        // venda e erro fiscal: apaga uma saida que existiu.
        //
        // Do lado do Magalu eu NAO tenho essa prova: a API de pedidos nao
        // diz se despachamos. Quem diz e a etiqueta do checkout, que mora no
        // outro servidor (a conversa do Checkout esta ligando essa ponta).
        //
        // Entao, ate ter a prova, o Magalu nunca ganha "cancelar NF" — vai
        // como NF de devolucao, que e valida nos dois casos. Errar pra
        // devolucao custa um passo a mais; errar pra cancelamento custa uma
        // nota cancelada indevidamente.
        //
        // O TikTok continua podendo: ali o reembolso PURO (tipo REFUND) e a
        // propria prova de que nao houve retorno fisico.
        // b195.3 (Codex): o `nf_sem_saida` E a prova de que nao saiu.
        //
        // Eu bloqueava TODO Magalu de cancelar por falta de prova de envio.
        // Mas essa classe existe justamente porque a Magalu diz que o pedido
        // NUNCA foi despachado (sem `shipped_at`) — e a propria lib a marca
        // como `pode_cancelar`. Bloquear ali contradiz a classificacao e faz
        // o dono perder o prazo de 20 dias num caso onde cancelar e o certo.
        //
        // As outras classes do Magalu continuam sem cancelar: nelas o
        // produto saiu, houve circulacao, e a nota nao pode ser apagada.
        const semProvaDeEnvio = d.marketplace === 'magalu'
          && d.classe !== 'nf_sem_saida';
        // b195.6 (Codex): CANCELAR exige data CONFIAVEL da nota.
        //
        // `cancelado_em` e `criado_no_mkt` sao datas do EVENTO, nao da
        // emissao. Uma venda de maio cancelada ontem daria "3 dias" e eu
        // ofereceria cancelar uma nota vencida ha meses — o dono tentaria e
        // levaria 501 intempestivo.
        //
        // So a data de emissao (Magalu) e o mes da chave (NF-e) dizem quando
        // a nota saiu. Sem uma das duas, o caminho e a devolucao, que vale
        // em qualquer prazo.
        const dataConfiavel = baseOrigem === 'data_emissao' || baseOrigem === 'chave_nfe';
        const podeCancelar = dataConfiavel && !jaVoltou && !semProvaDeEnvio
          && diasDesde != null && diasDesde <= 20;

        return {
          id: d.id,
          marketplace: d.marketplace,
          // b188 - o card precisa disto pra abrir o modal de gerar NF, o
          // mesmo do bloco "Aprovadas". Sem o id do Bling o modal nao sabe
          // de qual nota gerar a devolucao.
          nf_id_bling: d.nf_id_bling || null,
          pedido: d.pedido,
          nf_numero: d.nf_numero,
          nf_chave: d.nf_chave,
          cliente: d.cliente_nome,
          produto: d.produto_titulo,
          sku: d.produto_sku,
          qtd: d.produto_qtd,
          // b195.1 (Codex): o TikTok manda `valor_refund`, o Magalu manda
          // `valor`. Lendo so o primeiro, TODO card do Magalu vinha com
          // valor nulo — foi o que o dono viu no JSON da AMB ("valor: null"
          // nos 10) e o `valor_total` ficava zero, inutil pra priorizar.
          valor: d.valor_refund != null ? d.valor_refund : d.valor,
          motivo: d.motivo_texto || d.motivo,
          criado_em: d.criado_no_mkt,
          dias_desde: diasDesde,
          // o que fazer: cancelar (se no prazo) ou NF de devolucao
          acao: podeCancelar ? 'cancelar_nf' : 'nf_devolucao',
          prazo_cancelamento: podeCancelar ? Math.max(0, 20 - diasDesde) : 0,
          // de onde veio a data usada no relogio — a tela avisa quando e
          // aproximacao, pra ele conferir antes de tentar cancelar
          prazo_base: baseOrigem,
          // b199.5 (Codex): as datas de ORIGEM vao no item — o payload do
          // card as leva pro modal, e sem elas a trava de NF duplicada nao
          // consegue procurar a nota.
          nf_emitida_em: d.nf_emitida_em || undefined,
          criado_no_mkt: d.criado_no_mkt || undefined,
          // b189 - o Magalu tem uma classe (`estornado_apos_envio`) em que a
          // devolucao EXISTE: o produto voltou. Nao e "sem retorno", e o
          // card precisa dizer isso — senao ele emitiria NF de devolucao
          // pra mercadoria que ja voltou pelo fluxo normal.
          classe: d.classe || undefined,
          tem_devolucao_registrada: d.tem_devolucao_registrada || undefined,
          // b193.2 (Codex): `entrada_estoque` e `prejuizo_integral` sao LIDOS
          // no card (a dica de deposito e a tarja vermelha) mas eu nunca os
          // repassava — chegavam undefined, entao o aviso de "escolha
          // DEFEITO" nunca aparecia justamente onde importa: a mercadoria
          // que ficou com o cliente.
          entrada_estoque: d.entrada_estoque,
          id_legado: d.id_legado || undefined,     // b194.1 - casar registro antigo
          id_legado2: d.id_legado2 || undefined,   // b194.2 - o outro formato antigo
          prejuizo_integral: d.prejuizo_integral || undefined,
          // b190.5 (Codex): o marcador de rateio tem que CHEGAR na tela.
          // Eu calculava em magalu-cancelados.js e nao repassava — o dono
          // veria R$ 250 achando que e o valor daquela nota, quando e o do
          // pedido dividido pelas notas.
          valor_rateado: d.valor_rateado || undefined,
          valor_pedido: d.valor_pedido || undefined,
        };
      });

    // b188 - COMPLETAR O ID DA NF NO BLING.
    //
    // A captura guarda o numero e a chave, mas o modal de gerar devolucao
    // precisa do id interno do Bling. Sem ele, o botao abriria sem saber de
    // qual nota gerar — e o dono teria que caçar a nota a mao, que e
    // exatamente o trabalho que este painel veio evitar.
    //
    // Busco so pros que tem numero, em serie e com teto: sao poucos itens
    // (a GOOD tinha 1) e uma falha aqui nao pode derrubar a lista — o card
    // aparece sem o botao, com o numero da NF pra ele achar no Bling.
    // b188.1 (Codex): CASAR PELA CHAVE quando ela existe.
    //
    // O numero da NF se repete entre SERIES (a serie 1 e a serie 2 podem ter
    // uma nota 002070 cada). Casar so pelo numero pode trazer a nota errada
    // — e mandar o dono pra nota de outra venda.
    //
    // Tambem limitei a 15 e adicionei teto de tempo: com a janela de 365
    // dias a fila pode crescer, e 30 buscas em serie no Bling seguram a
    // resposta do painel. Quem ficar sem o id aparece com o numero da NF.
    const INICIO_BUSCA = Date.now();
    // b192 - teto de 25: com o Magalu junto a fila cresceu (10 casos so
    // dele na GOOD). O teto de TEMPO abaixo continua sendo a trava real —
    // ele para quando o painel comeca a demorar, seja qual for a contagem.
    // b192.2 (Codex): RESERVAR VAGA PRO MAGALU.
    //
    // A lista vem ordenada por acao e valor, e o TikTok tende a ficar na
    // frente. Cortando os 25 primeiros, numa fila cheia de TikTok o Magalu
    // nao entraria — e sao os casos de maior valor (R$ 12.704 contra R$ 1
    // caso do TikTok na GOOD). Divido a cota entre os dois.
    // b202: a busca por CHAVE roda DEPOIS da direta, e so pra quem sobrou.
    // Ela pagina, entao e o plano B — nao a porta de entrada.
    // b204.2 (Codex): o cache roda antes de TODAS as filas.
    //
    // Eu tinha movido pra antes de `comNumero`, mas `semVinculo`, `doMagalu`
    // e `dosOutros` sao montadas ANTES disso — entao os casos ja resolvidos
    // seguiam nelas, consumiam as vagas e eram re-buscados a cada refresh.
    //
    // Conferi a ordem inteira desta vez, nao so a fila que o apontamento
    // citou: as tres filas nascem aqui, entao o cache vem antes delas.
    vinculoCache.aplicar(itens, empresa);

    // ── b221: FASE ZERO — a busca EXATA pela chave ──────────────────────
    //
    // [stated] "existiria alguma forma de eu relacionar o número da chave
    // danfe, que fica dentro da NF?"
    //
    // Testado: `?chaveAcesso=` devolve exatamente a nota, em 1 chamada. Pra
    // todo caso que TEM chave, isso resolve sem ambiguidade de serie, sem
    // candidatas, sem escada. As fases seguintes viram reserva pros que nao
    // tem chave (TikTok capturado sem detalhe).
    {
      let feitasChave = 0;
      for (const item of vinculoCache.fila(itens, empresa, 25,
          (x) => String(x.nf_chave || '').replace(/\D/g, '').length === 44, 'chave')) {
        if (Date.now() - INICIO_BUSCA > 6000) break;
        if (feitasChave > 0) await new Promise((ok) => setTimeout(ok, 350));
        feitasChave++;
        const idCache = vinculoCache.chaveDe(item, empresa);
        try {
          // b221.1 (Codex): o prazo CANCELA, nao so abandona. Sem isto a
          // chamada seguia por ate 30s em segundo plano, ainda fazia o
          // detalhe, e disputava o limite do Bling com o proximo item.
          const cancelar = {};
          const r = await Promise.race([
            buscarNFPelaChave(item.nf_chave, { cancelar }),
            new Promise((ok) => setTimeout(() => { cancelar.agora = true; ok(null); }, 4000)),
          ]);
          if (r && r.match && r.match.id) {
            item.nf_id_bling = String(r.match.id);
            // b221.1 (Codex): a chave e a AUTORIDADE. O numero capturado
            // pode estar errado (ja vimos o Magalu mandar numero proprio); o
            // da nota achada pela chave e o certo, e e ele que vai pro
            // registro e pra tela.
            if (r.match.numero) item.nf_numero = String(r.match.numero);
            item.nf_achada_por = 'chave';
            vinculoCache.guardar(item, item.nf_id_bling, 'chave',
              { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);
          } else if (r && r.ok !== false && r.via === 'chave-nao-achou') {
            // b221.4 (Codex): respondeu VAZIO — a chave nao esta nesta conta.
            // So este caso esfria 20 min e recebe o motivo. Na rodada
            // anterior o motivo ficou num `if` INALCANCAVEL, dentro do ramo
            // de falha transitoria — o Codex pegou.
            vinculoCache.marcarFalha(item, empresa, 'chave');
            item.nf_motivo_sem_vinculo = 'nao ha NF com esta chave nesta conta do Bling '
              + '— confira se e da empresa certa, ou se foi cancelada';
          } else if (r && r.ok !== false && r.via === 'chave-nota-morta') {
            // a nota existe mas esta cancelada/denegada: definitivo tambem
            vinculoCache.marcarMorta(item, empresa, r.situacao);   // 30/10: permanente — e o card sai da lista (resolvido)
            item.nf_cancelada = true;
            item.nf_motivo_sem_vinculo = 'a NF desta chave esta cancelada ou denegada no Bling '
              + '(situacao ' + r.situacao + ')';
          } else {
            // b221.4 (Codex): `chave-ignorada` (a API devolveu notas quaisquer)
            // e falha transitoria (timeout, 429, erro) caem AQUI: nao sei nada
            // sobre a minha nota, entao nao esfrio 20 min — adio 2 e deixo as
            // fases seguintes tentarem.
            vinculoCache.adiarPouco(item, empresa, 'chave');
          }
        } catch (e) { /* as fases seguintes tentam pelo numero */ }
      }
    }
    // 29/10: o que a abertura nao alcancou pela chave continua em SEGUNDO PLANO (vinculo-nf-cache) — a proxima
    // abertura ja vem vinculada, e o card desta diz 'procurando' em vez de 'nao localizada'
    vinculoCache.completarChaveEmFundo(itens, empresa, buscarNFPelaChave);


    const semVinculo = itens.filter((x) => x.nf_numero && !x.nf_id_bling && !x.nf_cancelada);   // 30/10: nota morta nao se procura
    const doMagalu = semVinculo.filter((x) => x.marketplace === 'magalu').slice(0, 15);
    const dosOutros = semVinculo.filter((x) => x.marketplace !== 'magalu').slice(0, 10);
    // b196 - BUSCAR PELO PEDIDO quando nao ha numero nem chave.
    //
    // Caso real que o dono trouxe: o pedido 583529996785714778 (TikTok,
    // R$ 189,10) aparecia como "sem NF vinculada", mas a nota EXISTE no
    // Bling — ele abriu e mostrou. A captura veio sem numero e sem chave
    // porque a API do TikTok nao mandou (`return_line_items` vazio, sem
    // buyer, sem sku — devolucao de abril, o TikTok ja nao guarda detalhe).
    //
    // Mas o PEDIDO eu tenho, e `buscarNFnoBlingPorOrderId` acha por ele.
    // Sem isto, o card mostra um caso acionavel que ninguem consegue
    // acionar.
    // b202 - O FILTRO DIRETO PRIMEIRO, pra QUEM TIVER PEDIDO.
    //
    // O dono mandou o JSON: 25 casos do Magalu, todos com chave e todos com
    // `nf_id_bling: null`. A conta explica — eles caiam na busca por CHAVE,
    // que PAGINA no Bling, e o teto de 8s nao dava pros 15 da cota.
    //
    // Mas o filtro direto por `numeroLoja` resolve em UMA chamada, e esses
    // casos tem pedido. Eu so nao usava porque a fila exigia "sem numero E
    // sem chave" — uma condicao que fazia sentido antes de o filtro direto
    // existir, e que ficou pra tras quando ele chegou.
    //
    // Agora TODO caso sem vinculo tenta o direto primeiro. A busca por
    // chave (lenta) fica pra quem o direto nao achar.
    // b203 - PELA NOTA primeiro; o pedido e reserva.
    //
    // [stated] "pq vc fica indo atrás de pedido. pode ser q algum pedido
    // esteja com erro, não tenha, por ter sido importado XML do full. vc
    // tinha q tá pegando nota fiscal. nf sim sempre terá."
    //
    // Ele esta certo, e isso explica por que o TikTok funcionou e o Magalu
    // nao: o TikTok veio SEM numero (fui pelo pedido, e havia pedido), e os
    // 25 do Magalu tem numero e chave — a ponta firme, que eu ignorava.
    //
    // Ordem agora:
    //   1. filtro direto por NUMERO (uma chamada; a nota sempre existe)
    //   2. filtro direto por PEDIDO (pros que vieram sem numero, tipo o TikTok)
    //   3. busca por chave, paginando (plano B)


    const comNumero = vinculoCache.fila(itens, empresa, 25, (x) => x.nf_numero, 'numero');


    let buscadas = 0;
    for (const item of comNumero) {
      // b204.1: a identidade de ANTES do enriquecimento — o refresh
      // seguinte le a linha crua e procura por ela.
      const idCache = vinculoCache.chaveDe(item, empresa);
      // b204 - a fase do NUMERO para aos 6s, nao aos 10.
      //
      // Com 24 itens, so as pausas somavam 8s e a fase da CHAVE — que e a
      // EXATA — nunca chegava a rodar. Reservo os ultimos segundos pra ela:
      // e ela quem resolve quando o numero devolve nota de outra serie.
      //
      // O que nao couber vincula no proximo refresh, pelo cache.
      if (Date.now() - INICIO_BUSCA > 6000) break;
      // b203.1 (Codex): RITMO. O Bling limita a 3 req/s, e sao ate 25 itens
      // seguidos aqui. Sem pausa, os primeiros levam 429 e o retry de 1,5s
      // de cada um come o orcamento inteiro — os ultimos nem sao tentados.
      if (buscadas > 0) await new Promise((ok) => setTimeout(ok, 350));
      buscadas++;
      try {
        const r = await Promise.race([
          buscarNFnoBlingPorNumero(item.nf_numero, item.nf_emitida_em || item.criado_em || null,
            { maxPaginas: 2, chave: item.nf_chave }),   // o filtro direto resolve; paginar e so a reserva
          new Promise((ok) => setTimeout(() => ok(null), 4000)),
        ]);
        const achada = (r && r.match) || null;
        // b203.1 (Codex): CONFERIR A CHAVE quando eu tenho as duas.
        //
        // Numero de NF se repete entre SERIES. A busca devolve a mais
        // recente, e sem comparar a chave eu aceitaria a nota de outra serie
        // — e o dono geraria a devolucao contra a venda errada.
        //
        // So aceito de olhos fechados quando nao ha chave pra comparar.
        // b203.2 (Codex): chave AUSENTE nao e chave que bate.
        //
        // A listagem do /nfe pode voltar SEM `chaveAcesso` — esta
        // documentado no proprio repo (b166.4, public/js/busca.js). Minha
        // condicao tratava isso como "conferiu", e eu aceitava a nota mais
        // recente com aquele numero, que pode ser de OUTRA SERIE.
        //
        // Agora: se eu TENHO a chave do item, ela precisa BATER de verdade.
        // Sem chave na resposta, o vinculo nao e confirmado — o caso fica
        // pra fase da chave, que e exata.
        // b208 - ESCADA de desempate, no lugar da comparacao solta.
        //
        // [stated] "tipo uma 2a verificação o nome do cliente? ... ou checar
        // ainda, de qual marketplace tá vindo a venda"
        //
        // chave > serie > marketplace > cliente. Se nada decide e sobra mais
        // de uma viavel, guardo as candidatas pro card mostrar — chutar aqui
        // e gerar devolucao contra a venda errada.
        // b210.5 (Codex): lista INCOMPLETA nao decide sozinha.
        //
        // Quando a varredura erra no meio, ela agora devolve o que juntou —
        // mas com `ok:false`. Escolher a partir dessa lista aceitaria uma
        // candidata unica que so e unica porque a busca parou: a outra podia
        // estar na pagina que falhou. Fica pro proximo refresh.
        // b210.6 (Codex): completa = respondeu E varreu tudo.
        // O teto de paginas devolve `ok:true` (pro legado nao quebrar) mas
        // com `listaCompleta:false` — a lista pode nao ter todas as notas.
        const buscaCompleta = !!(r && r.ok !== false && r.listaCompleta !== false);
        // e o prazo estourado (r nulo) e falha TRANSITORIA: nao adio 20min
        const respondeu = !!r;
        const veredito = confrontar.escolher(item,
          (r && r.candidatas) || (achada ? [achada] : []));
        // b216 (Codex): busca truncada so aceita escolha pela CHAVE.
        //
        // Antes eu deixava passar qualquer `escolhida` que nao fosse
        // `fraca` — mas dois sinais fracos (marketplace + cliente) decidem
        // sem a chave, e numa lista truncada a nota certa pode ser a que
        // ficou na pagina nao lida. So a chave e prova suficiente aqui.
        const decidiuPelaChave = !!(veredito.por && veredito.por.includes('chave'));
        if (!buscaCompleta && !decidiuPelaChave) {
          // b210.6 (Codex): so esfrio quando o Bling RESPONDEU. Prazo
          // estourado ou erro sao transitorios — adiar 20min por causa
          // deles contraria a propria regra que escrevi no b204.6.
          if (respondeu && r.ok !== false) vinculoCache.marcarFalha(item, empresa, 'numero');
          continue;
        }
        if (veredito.candidatas && veredito.candidatas.length > 1) {
          item.nf_candidatas = veredito.candidatas;
          vinculoCache.marcarFalha(item, empresa, 'numero');
          continue;   // o dono escolhe; nao chuto
        }
        const escolhida = veredito.escolhida || null;
        const chaveBate = !!escolhida;
        if (escolhida && escolhida.id) {
          item.nf_id_bling = String(escolhida.id);
          if (!item.nf_chave && escolhida.chaveAcesso) item.nf_chave = escolhida.chaveAcesso;
          if (veredito.fraca) item.nf_vinculo_fraco = true;   // b208: unica viavel, sem 2 sinais
          // b209: a SERIE diz se a nota e nossa ou do fulfillment. Nota do
          // Full foi emitida pelo MARKETPLACE — a devolucao contra ela nao e
          // a mesma coisa, e o dono precisa ver isso antes de gerar.
          // b210: cada nota que passa ENSINA o mapa serie->marketplace.
          // [stated] "cada marketplace com operação fullfilment vai ter 1
          // série específica" — entao o sistema aprende os numeros sozinho,
          // em vez de eu ficar pedindo.
          // b210.2 (Codex): a listagem pode vir SEM chave, e ai a serie
          // vinha null e o mapa nunca aprendia. A candidata costuma trazer
          // `serie` direto — uso ela como reserva.
          confrontar.aprender(empresa,
            confrontar.serieDaChave(escolhida.chaveAcesso)
              || (escolhida.serie != null ? String(escolhida.serie) : null),
            escolhida);
          // b210.4 (Codex): a serie vem da CANDIDATA quando nao ha chave —
          // o mesmo fallback que o `aprender` acima ja usa. Sem isso, o
          // aviso de Full sumia justamente nas notas em que o Bling omite
          // `chaveAcesso`, que sao comuns.
          const serieDela = confrontar.serieDaChave(item.nf_chave)
            || (escolhida && escolhida.serie != null ? String(escolhida.serie) : null);
          if (serieDela) {
            item.nf_serie = serieDela;
            item.nf_canal = confrontar.canalDaSerie(serieDela, empresa);
            item.nf_do_full = confrontar.ehDoFull(serieDela, empresa);
          }
          item.nf_achada_por = (r && r.via === 'filtro_direto_numero') ? 'numero' : 'numero_varredura';
          vinculoCache.guardar(item, item.nf_id_bling, 'numero', { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);
        } else if (r && r.ok !== false && item.nf_chave) {
          // b207 - DIZER por que nao achou. A busca ja filtra pela serie da
          // chave, entao "nao achou" aqui significa: nao ha nota viva com
          // esse numero NESTA serie. Pode ter sido cancelada, ou nunca ter
          // sido emitida no Bling.
          const ch = String(item.nf_chave).replace(/\D/g, '');
          // b210.1 (Codex): a busca NAO e exaustiva (o filtro direto pode
          // falhar em silencio e a varredura le poucas paginas), entao nao
          // afirmo que a nota nao existe — digo que nao achei.
          item.nf_motivo_sem_vinculo = 'nao achei NF viva com o numero '
            + String(item.nf_numero) + ' na serie ' + ch.slice(22, 25)
            + ' — pode estar cancelada, fora do alcance da busca, ou nao existir '
            + 'no Bling. Confira por la antes de concluir';
        }
        // b204.6 (Codex): so adio quando o Bling RESPONDEU e nao achou.
            // Erro (429/500) ou prazo estourado devolvem `r` nulo — isso e
            // ausencia de resposta, nao "nao existe". Adiar por 20 min uma
            // instabilidade de segundos deixaria o dono sem o botao a toa.
            if (!item.nf_id_bling && r && r.ok !== false) {
              vinculoCache.marcarFalha(item, empresa, 'numero');
            }
      } catch (e) { /* cai nos caminhos abaixo */ }
    }

    const PARA_BUSCAR = doMagalu.concat(dosOutros);
    // b202 - O RAPIDO PRIMEIRO.
    //
    // O dono mandou o JSON: 25 casos do Magalu, todos com chave e todos com
    // `nf_id_bling: null`. A ordem explicava — o laco LENTO (que pagina o
    // Bling procurando pela chave) rodava antes e gastava os 8s do
    // orcamento, entao o filtro direto nem chegava a ser tentado.
    //
    // Invertido: o filtro direto por `numeroLoja` resolve em UMA chamada e
    // roda primeiro, pra TODOS que tem pedido. O que ele nao achar cai na
    // busca por chave, que agora e o plano B de verdade.
    // b204.7 (Codex): a fila do PEDIDO e montada AGORA, depois da fase do
    // numero — antes ela era uma foto tirada cedo demais, e os casos que o
    // numero acabara de resolver eram buscados de novo, gastando o
    // orcamento que a fase da chave ia precisar.
    const semNota = vinculoCache.fila(itens, empresa, 25, (x) => x.pedido, 'pedido');

for (const item of semNota) {
      // b204.1: a identidade de ANTES do enriquecimento — o refresh
      // seguinte le a linha crua e procura por ela.
      const idCache = vinculoCache.chaveDe(item, empresa);
      // b204.5 (Codex): corte em 8s, nao 12. Esta fase ficava entre a do
      // NUMERO e a da CHAVE e podia comer 14s — depois disso a da chave,
      // com corte em 8s, saia na hora sem tentar nada.
      if (Date.now() - INICIO_BUSCA > 8000) break;
      try {
        const r = await Promise.race([
          // b197.2: a data da EMISSAO, quando existe, e melhor que a do
          // evento — a janela fica centrada na nota, nao na devolucao.
          buscarNFnoBlingPorOrderId(
            item.pedido,
            item.nf_emitida_em || item.criado_em || null,
            { maxPaginas: 12, paginasPorFatia: 2, delayMs: 450 }),
          // b197.4: o alcance tem que caber no PRAZO.
          //   12 paginas x 450ms + latencia = ~9,8s, dentro dos 14s
          //   2 paginas por fatia = 6 fatias de 20 dias = 120 dias
          // Com os 6 anteriores chegava a 40 dias — nao alcancava a venda
          // antiga. Fatia de 20 dias tem ~880 notas na densidade da GOOD, e
          // 2 paginas leem 200: pego as mais recentes de cada fatia, que e
          // onde a nota costuma estar.
          // b197.1 (Codex): 6 paginas cabem no prazo. Com 700ms entre
          // paginas, 12 nao caberiam em 6s — as ultimas nunca chegariam a
          // responder, e eu esperaria a toa.
          // b197.6 (Codex): o prazo e o que SOBRA do orcamento da rota, nao 14s
          // fixos. Se as buscas por chave/numero ja gastaram quase tudo, um
          // item lento aqui estouraria o teto e a resposta demoraria.
          new Promise((ok) => setTimeout(() => ok(null),
            Math.max(2000, Math.min(14000, 26000 - (Date.now() - INICIO_BUSCA))))),
        ]);
        // b204.8 (Codex): a fase do PEDIDO tambem confere a CHAVE.
        //
        // Agora que ela recebe itens COM chave (viraram reserva de quem o
        // numero nao resolveu), aceitar a "mais recente do pedido" sem
        // comparar aceitaria outra nota do mesmo pedido — e o vinculo
        // errado ainda iria pro cache, ficando 12h.
        const achada = (r && r.match) || (r && r.ok && r.nf) || null;
        {
          const ci = String(item.nf_chave || '').replace(/\D/g, '');
          const ca = String(achada && achada.chaveAcesso || '').replace(/\D/g, '');
          if (ci && ca !== ci) {
            vinculoCache.marcarFalha(item, empresa, 'pedido');
            continue;   // chave nao bate: a fase da CHAVE resolve, ela e exata
          }
        }
        if (achada && achada.id) {
          item.nf_id_bling = String(achada.id);
          if (!item.nf_numero && achada.numero) item.nf_numero = String(achada.numero);
          if (!item.nf_chave && achada.chaveAcesso) item.nf_chave = achada.chaveAcesso;
          // b204.3 (Codex): guardar tambem nesta fase
          vinculoCache.guardar(item, item.nf_id_bling, 'pedido',
            { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);
          item.nf_achada_por = 'pedido';
          vinculoCache.guardar(item, item.nf_id_bling, 'pedido', { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);   // pra tela dizer de onde veio
        }
        // b204.6 (Codex): so adio quando o Bling RESPONDEU e nao achou.
            // Erro (429/500) ou prazo estourado devolvem `r` nulo — isso e
            // ausencia de resposta, nao "nao existe". Adiar por 20 min uma
            // instabilidade de segundos deixaria o dono sem o botao a toa.
            if (!item.nf_id_bling && r && r.ok !== false) {
              vinculoCache.marcarFalha(item, empresa, 'pedido');
            }
      } catch (e) { /* segue sem a nota; o card continua so informativo */ }
    }

    // a busca por CHAVE, pro que o filtro direto nao resolveu
    for (const item of PARA_BUSCAR) {
      // b204.4 (Codex): PULAR quem ja foi resolvido. A lista foi montada
      // ANTES da fase do numero, entao pode conter itens que ela ja
      // vinculou — e `resolverIdNFPorChave` PAGINA, gastando o orcamento
      // dos que realmente precisam.
      if (item.nf_id_bling) continue;
      // b204.1: a identidade de ANTES do enriquecimento — o refresh
      // seguinte le a linha crua e procura por ela.
      const idCache = vinculoCache.chaveDe(item, empresa);
      if (Date.now() - INICIO_BUSCA > 8000) break;   // o painel nao pode travar
      try {
        // b192 - PELA CHAVE primeiro, quando ela existe.
        //
        // `resolverIdNFPorChave` usa a competencia e a serie que moram na
        // propria chave — mais preciso que o numero, que se repete entre
        // series. E e o que o Magalu me da: ele entrega a CHAVE, nem sempre
        // o numero (por isso todos os cards dele apareciam "sem NF").
        if (item.nf_chave) {
          try {
            // b192.1 (Codex): a busca por chave PAGINA no Bling e pode
            // passar dos 8s sozinha — o teto do laco so e conferido ENTRE
            // itens, entao uma unica busca lenta travaria o painel.
            // Corrida com um prazo proprio: perder o vinculo de um card e
            // melhor que segurar a tela toda.
            // b192.2 (Codex): o prazo e o QUE SOBRA do orcamento total, nao
            // 5s fixos. Com 5s fixos, a busca por chave podia consumir quase
            // tudo e a busca por numero logo abaixo comecaria ja no
            // estouro — duas buscas somando 10s num teto de 8.
            const sobra = Math.max(500, 8000 - (Date.now() - INICIO_BUSCA));
            const idPorChave = await Promise.race([
              resolverIdNFPorChave(item.nf_numero, item.nf_chave),
              new Promise((ok) => setTimeout(() => ok(null), Math.min(5000, sobra))),
            ]);
            if (idPorChave) {
              item.nf_id_bling = String(idPorChave);
              item.nf_achada_por = 'chave';
              vinculoCache.guardar(item, item.nf_id_bling, 'chave', { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);
              continue;
            }
          } catch (e) { /* cai na busca por numero abaixo */ }
        }

        // b188.3 (Codex): a funcao devolve { ok, match }, NAO a nota direto.
        //
        // Eu lia `nf.id` de um objeto que nunca tem `id` — o link do card
        // nunca apareceria. Conferido em lib/bling.js: os tres retornos sao
        // { ok, match, ... }.
        //
        // E o teto de tempo vai DENTRO da chamada: ela pagina ate 50 paginas
        // com 400ms entre elas, entao UMA busca pode passar dos 8s sozinha —
        // conferir o relogio so no comeco do laco nao segura nada.
        const nf = await Promise.race([
          buscarNFnoBlingPorNumero(item.nf_numero, null, { maxPaginas: 8 }),
          new Promise((ok) => setTimeout(() => ok({ ok: false, timeout: true }), 6000)),
        ]);
        const achada = (nf && nf.ok && nf.match) ? nf.match : null;
        if (!achada || !achada.id) continue;

        // se eu tenho a chave, ela MANDA: numero repete entre series, chave nao
        const chaveEsperada = String(item.nf_chave || '').replace(/\D/g, '');
        const chaveAchada = String(achada.chaveAcesso || '').replace(/\D/g, '');
        if (chaveEsperada && chaveAchada && chaveEsperada !== chaveAchada) continue;

item.nf_id_bling = String(achada.id);
        if (!item.nf_chave && achada.chaveAcesso) item.nf_chave = achada.chaveAcesso;
        // b204.3 (Codex): a varredura de RESERVA e a mais cara de todas (8
        // paginas) e era refeita a cada refresh. Agora guarda.
        vinculoCache.guardar(item, item.nf_id_bling, 'numero_varredura',
          { chave: item.nf_chave, numero: item.nf_numero, serie: item.nf_serie }, empresa, idCache);
      } catch (e) { /* segue sem o link; o numero da NF esta no card */ }
    }

    // b210.1 (Codex): a SERIE e marcada pra TODOS que ganharam vinculo,
    // nao so pelos que a fase do numero resolveu. Item vinculado pelo
    // pedido ou pela chave tambem precisa do aviso de Full — ele muda o
    // tratamento fiscal.
    for (const item of itens) {
      // b216.1 (Codex): recalcular quando a SERIE veio do cache sem o resto.
      //
      // `aplicar()` restaura `nf_serie`, mas nao `nf_canal` nem `nf_do_full`
      // — e o `continue` pulava justamente esses, porque a serie ja estava
      // preenchida. Resultado: o aviso de Full sumia no refresh seguinte,
      // que e quando o cache passa a valer.
      if (!item.nf_id_bling) continue;
      if (item.nf_serie && item.nf_do_full !== undefined) continue;
      const serie = item.nf_serie || confrontar.serieDaChave(item.nf_chave);
      if (!serie) continue;
      item.nf_serie = serie;
      item.nf_canal = confrontar.canalDaSerie(serie, empresa);
      item.nf_do_full = confrontar.ehDoFull(serie, empresa);
    }

    // b188.1 (Codex): RECALCULAR a acao depois de enriquecer.
    //
    // O prazo e calculado da chave da NF-e. Se a chave so apareceu agora
    // (veio do Bling na busca acima), o item foi classificado com a data da
    // devolucao — que da MAIS prazo do que existe. Sem recalcular, um caso
    // ja intempestivo ficaria marcado como "CANCELAR NF".
    for (const item of itens) {
      const chave = String(item.nf_chave || '').replace(/\D/g, '');
      // data exata manda sobre a chave (que so da o mes)
      if (chave.length !== 44 || item.prazo_base === 'chave_nfe'
          || item.prazo_base === 'data_emissao') continue;
      const aa = parseInt(chave.slice(2, 4), 10);
      const mm = parseInt(chave.slice(4, 6), 10);
      if (!(aa >= 0 && mm >= 1 && mm <= 12)) continue;
      const dias = Math.floor((AGORA - Date.UTC(2000 + aa, mm - 1, 1)) / 864e5);
      item.dias_desde = dias;
      item.prazo_base = 'chave_nfe';
      // b190.3: o recalculo respeita a mesma regra — quem voltou nao cancela
      const podeAqui = !item.tem_devolucao_registrada
        // b195.3: Magalu so cancela em `nf_sem_saida`, onde ha prova de
        // que o pedido nunca foi despachado
        && (item.marketplace !== 'magalu' || item.classe === 'nf_sem_saida')
        && dias <= 20;
      item.acao = podeAqui ? 'cancelar_nf' : 'nf_devolucao';
      item.prazo_cancelamento = podeAqui ? Math.max(0, 20 - dias) : 0;
    }

    // quem ainda da pra cancelar vem primeiro, e dentro disso o mais
    // urgente — e a unica parte com prazo correndo
    itens.sort((a, b) => {
      if (a.acao !== b.acao) return a.acao === 'cancelar_nf' ? -1 : 1;
      if (a.acao === 'cancelar_nf') return a.prazo_cancelamento - b.prazo_cancelamento;
      return (b.valor || 0) - (a.valor || 0);   // nos outros, o maior valor primeiro
    });

    // 30/10: NF de venda CANCELADA/denegada = caso RESOLVIDO (por cancelamento) — sai da lista, como sai quem ganhou
    // NF de devolucao. Antes: 'casos resolvidos por cancelamento reaparecem aqui', com o botao de gerar devolucao
    // contra nota morta (a SEFAZ rejeita).
    let canceladasOcultas = 0;
    for (let i = itens.length - 1; i >= 0; i--) if (itens[i] && itens[i].nf_cancelada) { itens.splice(i, 1); canceladasOcultas++; }
    return res.json({
      ok: true,
      empresa,
      total: itens.length,
      canceladas_ocultas: canceladasOcultas,
      valor_total: Number(itens.reduce((t, x) => t + (Number(x.valor) || 0), 0).toFixed(2)),
      podem_cancelar: itens.filter((x) => x.acao === 'cancelar_nf').length,
      // b189 - se o Magalu nao veio, o dono TEM que saber: a lista parece
      // completa e nao esta. Silencio aqui esconde R$ 12 mil em casos.
      magalu_erro: magaluErro || undefined,
      // b195.3 (Codex): quando o Magalu falha, a lista que sobra e PARCIAL
      // e nao ha como saber disso olhando os itens. O aviso e o unico sinal.
      parcial: magaluErro ? true : undefined,
      por_marketplace: itens.reduce((acc, x) => {
        const m = x.marketplace || 'outro';
        acc[m] = (acc[m] || 0) + 1;
        return acc;
      }, {}),
      itens,
      // b188.2: a lista pode estar cortada — dizer, em vez de calar
      cortou_em: cortou ? LIMITE : undefined,
      aviso_corte: cortou
        ? 'A janela de ' + dias + ' dias trouxe o maximo de ' + LIMITE + ' registros: pode haver '
          + 'casos mais antigos fora desta lista. Use ?ate=AAAA-MM-DD pra ver os anteriores '
          + '(ou ?dias= menor pra estreitar).'
        : undefined,
      // b184 (Codex): quem CANCELA a nota nao gera NF de devolucao, entao a
      // checagem por nf_devolucao_id_bling nunca o tira da lista — ele
      // reapareceria pra sempre. Falta um jeito de marcar "resolvido por
      // cancelamento"; ate la, o aviso deixa isso explicito na resposta em
      // vez de o dono descobrir sozinho vendo o caso voltar.
      aviso_cancelados: 'Casos resolvidos por CANCELAMENTO da NF de venda saem da lista quando o Bling confirma a nota '
        + 'cancelada (a situacao dos canceláveis e reconferida em segundo plano, ate 1x por hora). '
        + 'Acabou de cancelar? Pode levar ate 1h pra sumir daqui.',
      leia: 'Vendas reembolsadas SEM devolucao fisica: o produto nao volta, mas a NF de venda '
        + 'continua gerando imposto. Ate 20 dias da pra CANCELAR a nota; depois, NF de devolucao. '
        + 'O deposito e o de DEFEITO — nao entra no estoque vendavel, porque a mercadoria nunca chegou.',
    });
  } catch (e) {
    // b205: se o erro for BUG nosso, a resposta DIZ isso — nao adianta o
    // dono esperar nem recarregar.
    erroCodigo.registrar(e, 'sem-retorno');
    return res.status(500).json({ ok: false, erro: erroCodigo.paraTela(e, 'sem-retorno') });
  }
});

// b465 - CARD ORFAO x "A ESPREITA" (a mesma lib das 3 empresas — ver
// lib/orfaos-sugerir-origem e a rota gemea na fabrica AMB/Girassol).
app.get('/api/admin/orfaos', requerAdmin, async (req, res) => {
  try {
    if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
    const { sugerirOrigem } = require('./lib/orfaos-sugerir-origem');
    const { data, error } = await supabase.from('devolucoes').select('*')
      .order('created_at', { ascending: false }).limit(400);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    const todos = data || [];
    if (!ESP_CACHE) {
      return res.json({ ok: false, erro: 'o "a espreita" ainda nao foi montado nesta subida: abra o painel (ou /api/admin/espreita) e tente de novo em 1 min' });
    }
    const c = ESP_CACHE;
    const aCaminho = [...(c.em_transito || []), ...(c.entregues_recentes || []), ...(c.nunca_bipadas || [])];
    const pedidos = new Set(todos.map((x) => String(x.order_id || '')).filter(Boolean));
    const rastreios = new Set(todos.map((x) => String(x.tracking || x.shipment_id || '')).filter(Boolean));
    const jaTriado = (it) => (it.pedido && pedidos.has(String(it.pedido))) || (it.tracking && rastreios.has(String(it.tracking)));
    const aprovados = todos.filter((x) => x.tipo === 'aprovado' || x.status === 'aprovado');
    const r = sugerirOrigem(aprovados, aCaminho, { jaTriado });
    res.json({ ok: true, empresa: 'good', a_caminho: aCaminho.length, ...r });
  } catch (e) { res.status(500).json({ ok: false, erro: String(e.message || e) }); }
});

app.get('/api/admin/espreita', requerAdmin, async (req, res) => {
  const agora = Date.now();
  const forcar = req.query.fresh === '1';
  // cache quente e recente -> responde na hora, e atualiza em background
  if (!forcar && ESP_CACHE && (agora - ESP_CACHE_TS) < ESP_CACHE_TTL) {
    // dispara atualizacao em background (sem travar a resposta)
    if (!ESP_MONTANDO) {
      ESP_MONTANDO = montarEspreita()
        .then(r => { guardarCacheEspreita(r); })
        .catch(() => {})
        .finally(() => { ESP_MONTANDO = null; });
    }
    return res.json({ ...ESP_CACHE, _cache: true, _idade_seg: Math.round((agora - ESP_CACHE_TS) / 1000) });
  }
  // sem cache ou expirado -> monta agora (reaproveita a montagem em voo se houver)
  try {
    if (!ESP_MONTANDO) {
      ESP_MONTANDO = montarEspreita()
        .then(r => { guardarCacheEspreita(r); return r; })
        .finally(() => { ESP_MONTANDO = null; });
    }
    const r = await ESP_MONTANDO;
    return res.json({ ...(r || ESP_CACHE || { ok: false, erro: 'sem dados' }), _cache: false });
  } catch (e) {
    if (ESP_CACHE) return res.json({ ...ESP_CACHE, _cache: true, _stale: true });
    return res.status(500).json({ ok: false, erro: e.message });
  }
});
;// b298 - as rotas de DIAGNOSTICO deste trecho sairam pra lib/rotas-debug.js.
// Primeira fatia da quebra do server.js (5.369 linhas): comecei pelas de
// debug porque nao participam de nenhuma operacao — se eu errar aqui, nada
// que o galpao usa para de funcionar. As outras rotas de debug estao
// espalhadas pelo arquivo e vao em fatias seguintes, uma por vez.
const registrarRotasDebug = require('./lib/rotas-debug');
registrarRotasDebug(app, {
  requerAdmin, espreita, shopee, magalu, mlReturns,
  chamarBling, chamarML, sleep,
  // b299 (fatia 2)
  adminOk, buscarNFnoML, buscarPedidoBlingPorNumeroLoja,
  buscarPedidoBlingPorId, buscarNFePorId,
  buscarNFnoBlingPorOrderId, buscarNFnoBlingPorNumero,   // b300
  buscarNFsPorNumero,   // b300 - faltava desde a fatia 1
  supabase,   // b301 (fatia 3)
  construirIndiceProdutos, enriquecerEansEmBackground, normProd,   // b302 (fatia 4)
  requerEstoquista,   // b302 - middleware
  mlClient, nfNomes,   // b302
  ESP_ENTREGA, IDX_PROD, EAN_POR_SKU, EAN_PROGRESSO,   // b302 - estado compartilhado
  devCapturadas,                                       // v4.63 - captura
  capturaEstado: () => CAPTURA_ESTADO,                 //   e o estado do ultimo ciclo
  tiktokRevelia,                                       // v4.68 - janela de revelia
  // v4.70 - a rota de diagnostico precisa MONTAR o espreita antes de
  // capturar: o cache do painel nao serve, porque a captura recebe o
  // resultado da montagem, nao a lista que a tela mostra.
  forcarCaptura: async (limiteTikTok) => {
    // b185 (Codex): dizer NA CARA quando nao rodou, e por que.
    //
    // A funcao sai calada em tres casos (sem Supabase, ja rodando,
    // intervalo) — devolver undefined faria a rota responder "ok" sem ter
    // capturado nada, que e o oposto do motivo dela existir.
    if (!supabase) return { rodou: false, motivo: 'Supabase nao configurado' };
    if (CAPTURA_RODANDO) return { rodou: false, motivo: 'ja ha uma captura em andamento' };

    // b185.2 (Codex, 2a rodada no mesmo ponto): DESISTI de reaproveitar a
    // montagem em voo.
    //
    // A ideia era economizar uma varredura dos marketplaces. Mas quem
    // iniciou aquela montagem tambem chama a captura com o resultado, entao
    // eu precisava esperar o ciclo DELE terminar pra saber o que gravou — e
    // toda tentativa de sincronizar isso (esperar a trava, com teto) tinha
    // um furo: a trava pode nem ter sido pega ainda quando eu olho, ou o
    // teto estoura e eu respondo com estado de outro ciclo.
    //
    // Duas rodadas de revisao no mesmo ponto sao sinal claro: a otimizacao
    // nao vale a complexidade. Uma varredura a mais custa alguns segundos
    // numa rota de diagnostico que o dono chama de vez em quando; responder
    // resultado errado custa ele nao saber se funcionou, que e justamente o
    // problema que esta rota veio resolver.
    //
    // Se as duas correrem juntas, a minha cai na trava e volta com o motivo
    // — que e uma resposta honesta, nao um numero inventado.
    const r = await montarEspreita();

    // b185.3 (Codex): reconferir a trava DEPOIS da montagem.
    //
    // Montar leva segundos. Se o ciclo automatico (ou outro forcar) pegou a
    // trava nesse meio-tempo, capturarDevolucoes sai calada e eu devolveria
    // `gravacao: null` como se tivesse rodado. Melhor dizer que nao rodou,
    // com o motivo — o dono chama de novo em seguida.
    if (CAPTURA_RODANDO) {
      return { rodou: false, motivo: 'outra captura comecou enquanto eu montava o espreita' };
    }

    const gravou = await capturarDevolucoes(r, true, limiteTikTok);
    if (!gravou) {
      return { rodou: false, motivo: 'a captura nao chegou a gravar (trava ou intervalo)' };
    }
    return { rodou: true, gravacao: gravou };
  },
  get ESP_ENTREGA_RODANDO() { return ESP_ENTREGA_RODANDO; },   // b302 - flag viva, por getter
  get EAN_RODANDO() { return EAN_RODANDO; },
});

// v3.45 - rotas de impressao (QZ + fila) movidas p/ lib/rotas-impressao.js

// ============================================================
// v3.35 - FOTOS via servidor: baixa do bucket com a chave do
// servico (funciona com bucket publico OU privado) e entrega
// protegida pelo login do admin. Cura o "foto" quebrado quando
// o bucket deixa de ser publico no Supabase.
// ============================================================
// v3.35.1 - FOTOS via servidor, agora INDESTRUTIVEL:
//   1) tenta o download autenticado (cobre bucket PRIVADO)
//   2) se a chave/politica negar, busca a URL PUBLICA por dentro
//      do servidor e repassa (cobre bucket publico)
// Funciona em qualquer combinacao de bucket/chave. Erro vira
// texto explicativo (abrir a imagem numa aba mostra o motivo).
// v3.44 - rotas admin-NF movidas p/ lib/rotas-admin-nf.js
// (registradas junto do rotas-relatorios, apos as deps existirem)

// ============================================================
// v3.16.0: REGISTRA ROTAS DO DASHBOARD DE RELATORIOS
// (deve vir DEPOIS das declaracoes de supabase, requerAdmin, etc)
// ============================================================
registrarRotasRelatorios(app, {
  supabase, requerAdmin,
  // b650 - os nomes das tabelas DA GOOD, que antes eram cravados na peca.
  // Mesmos nomes de sempre: comportamento identico, provado em
  // test/relatorio-peca-multiempresa.test.js.
  tabelas: { devolucoes: 'devolucoes', tags: 'tags', devolucaoTags: 'devolucao_tags' },
  buscarProdutos: produtosClient.buscarTextual,
  resolverSku: (sku) => skuDeparaGOOD.resolverSku(sku),   // b721 (Codex #591): itens_devolvidos guardam o SKU da venda
});

// v3.44 - rotas admin-NF (mesmo ponto: todas as deps ja declaradas acima)
// b545/b547: a copia das rotas de admin da GOOD (lib/rotas-admin-nf.js) foi apagada — ver DEPS_ADMIN_NF abaixo
// Codex #441 (P1): a busca de NF de devolucao do lib/nf-pessoa chama caminhos RELATIVOS (/nfe...), que a AMB prefixa
// no proprio client; o chamarBling da GOOD passa a URL direto ao axios (ERR_INVALID_URL). Adaptador so pra esta rota.
const nfpDevolucaoRota = require('./lib/nf-pessoa')({
  chamarBling: (u, o) => chamarBling(String(u).startsWith('/') ? 'https://api.bling.com.br/Api/v3' + u : u, o),
  sleep,
});
// b545 - UNIFICACAO DAS ROTAS DE ADMIN, passo 2: a GOOD usa a copia UNICA das rotas de admin das NFs (a mesma da
// AMB/Girassol: amb-devolucoes/lib-AMB/rotas-admin-AMB.js), com a tabela, a coluna de data, a natureza e o Bling DELA.
// As 2 rotas so da GOOD (imagem do produto pelo indice e a lista de depositos) ficam em lib/rotas-admin-good-extra.js.
const DEPS_ADMIN_NF = {
  // b534 - a rota de NF de devolucao ja emitida (painel unico): busca da lib UNICA nf-pessoa, natureza da FICHA da GOOD
  buscarNfDevolucaoBling: nfpDevolucaoRota.acharNfDevolucaoBling,
  nomesBatemNf: nfpDevolucaoRota.nomesBatem,
  naturezaDevolucaoDaEmpresa: (() => { try { const e = require('./lib/empresas').obterEmpresa('good'); return (e && e.fiscal && typeof e.fiscal.naturezasDevolucaoIds === 'function') ? e.fiscal.naturezasDevolucaoIds() : null; } catch (err) { return null; } })(),
  supabase, requerAdmin, adminOk, sleep,
  // 21/12/2026: a rota da foto do produto (lib/rotas-admin-good-extra.js) confere a sessao por aqui — a MESMA conferencia do
  // requerLogin (assinatura, validade, revogacao). Antes ela so olhava se o cookie existia.
  sessaoValida: (req) => { const t = req && req.cookies && req.cookies.sessao; return typeof t === 'string' && !!validarSessao(t); },
  chamarBling, chamarML, buscarNFnoML,
  buscarNFePorId, buscarNFBlindada,
  resolverIdNFPorChave, mapItensNF,
  // b315 - ⚠️ O INDICE LOCAL, pra rota da foto nao ir no Bling.
  //
  // [stated 13/09] "a foto dos produtos na tela com defeitos não tá
  // aparecendo"
  //
  // A rota `/api/produto/imagem` busca no Bling SEMPRE — e o /health mostra
  // a conta com `pausa_ativa: true`. Com a pausa, toda chamada de foto
  // falha, e sao ate 12 por abertura da lista.
  //
  // O indice ja tem as imagens (1091 produtos, cada um com `imagem`). Passo
  // a funcao de consulta em vez do objeto: assim a rota le o estado ATUAL,
  // nao uma foto do momento em que o servidor subiu.
  // ⚠️ b315.1 (Codex, P2) - ACEITA SKU **E** ID.
  //
  // As duas telas chamam a mesma rota com chaves DIFERENTES:
  //   lancar-defeito.js -> `p.id`        (o id do Bling)
  //   defeitos-ficha.js -> `dataset.sku` (o codigo)
  //
  // Minha versao so procurava por SKU, entao o modal de lançar defeito —
  // que e de onde veio a reclamacao — continuaria indo no Bling e falhando
  // com a conta em pausa. Meio conserto.
  //
  // revisao Codex #271 (P2): normProd() tira acento pra ACHAR por NOME
  // (busca livre) — usado aqui pra comparar SKU, "ABCA" e "ABCÁ" viravam o
  // MESMO alvo e a rota podia devolver (e CACHEAR) a foto do produto
  // errado. Troco pelo criterio exato (so maiuscula) que o resolvedor de
  // defeito ja usa pro codigo do Bling; a comparacao por id continua igual.
  //
  // revisao Codex #271 (rodada 3, P2): DUAS lacunas a mais.
  //
  // 1) SE O INDICE AINDA NAO MONTOU (`IDX_PROD.ts` zero — primeira tela
  //    aberta apos um deploy), eu so devolvia null e a chamada ia direto
  //    pro Bling, sem disparar a construcao. A busca por nome ja faz isso
  //    (`tentarConstruirIndice('busca pediu')`, linha ~4670) — replico
  //    aqui, senao a tela de defeitos nunca e quem acorda o indice.
  //
  // 2) O PAI DA VARIACAO: no Bling a foto da variacao costuma estar SO no
  //    pai (mesmo caso do fallback via Bling, passo "pai_da_variacao" /
  //    test/imagem-da-variacao.test.js). O indice agora guarda `pai` (o
  //    `produtoPai.id` que a listagem ou o detalhe trazem) — se o proprio
  //    item nao tem foto, busco a do pai TAMBEM NO INDICE (sem chamada
  //    extra ao Bling).
  // revisao Codex #271 (rodada 4, P2): SKU antes de ID. Uma chave numerica
  // podia bater com o SKU de um produto E com o id (Bling) de OUTRO — o
  // .find() com OR devolvia o que viesse primeiro no catalogo, as vezes o
  // produto errado (e cacheava a foto errada). `/api/produto/imagem` no
  // Bling ja busca por `codigo` antes de tratar a chave como id; replico a
  // ordem aqui: so cai pro id se nao achou por SKU/codigo.
  // b316: a tela avisa quais SKUs precisa — eles furam a fila
  // revisao Codex #272 (P1): so anotar nao adiantava se o passo estava
  // PARADO entre uma rodada e outra — o retry so acorda sozinho depois de
  // 1500ms (linha ~4222). Acorda na hora: se o passo nao esta rodando,
  // dispara agora (a funcao ja checa `EAN_RODANDO` e sai se ja estiver).
  anotarFotoPedida: (chave) => {
    const c = String(chave || '').trim();
    if (!c) return;
    if (FOTOS_PEDIDAS.indexOf(c) === -1) {
      FOTOS_PEDIDAS.push(c);
      // ⚠️ teto: sem ele, uma tela com muitos itens encheria a lista e o
      // "prioritario" perderia o sentido
      if (FOTOS_PEDIDAS.length > 200) FOTOS_PEDIDAS.shift();
    }
    if (!EAN_RODANDO) enriquecerEansEmBackground();
  },
  // b321.2: a tela precisa saber se o indice JA TEM o produto (e so falta
  // a foto) ou se nem conhece o SKU. No 1o caso, insistir nas rodadas nao
  // adianta: o worker ja buscou o detalhe e ele nao tinha imagem propria.
  indiceTemProduto: (chave) => {
    if (!IDX_PROD.ts || !Array.isArray(IDX_PROD.itens)) return false;
    const bruto = String(chave || '').trim();
    if (!bruto) return false;
    const alvo = bruto.toUpperCase();
    // ⚠️ b321.3 (Codex, P2) - MESMA PRECEDENCIA DO `fotoDoIndice`: SKU
    // primeiro, id depois. Num `find` unico, um id que coincide com o SKU
    // de outro produto pode casar ANTES — e as duas funcoes olhariam
    // produtos DIFERENTES pra mesma chave.
    const it = IDX_PROD.itens.find(
      (x) => String(x.sku || x.codigo || '').toUpperCase() === alvo)
      || IDX_PROD.itens.find((x) => String(x.id || '') === bruto);
    if (!it || !it.eansCarregados || it.imagem) return false;

    // ⚠️ b321.3 (Codex, P2) - ESPERA O PAI ANTES DE DESISTIR.
    //
    // A variacao pode ter o detalhe carregado e ainda assim ganhar foto
    // DEPOIS — pelo PAI, que talvez nao tenha sido enriquecido ainda.
    // Marcar "definitivo" agora faria a tela desistir de um card que ia
    // receber a imagem, que e o mesmo erro que este PR veio consertar.
    if (it.pai) {
      const pai = IDX_PROD.itens.find((x) => String(x.id || '') === String(it.pai));
      // se o pai nem esta no indice, ou ainda nao foi enriquecido, ESPERA
      if (!pai || !pai.eansCarregados) return false;
      if (pai.imagem) return false;   // vai vir pelo pai
    }
    return true;
  },
  fotoDoIndice: (chave) => {
    if (!IDX_PROD.ts && !IDX_PROD.construindo) tentarConstruirIndice('foto pediu');
    if (!IDX_PROD.ts || !Array.isArray(IDX_PROD.itens)) return null;
    const bruto = String(chave || '').trim();
    if (!bruto) return null;
    const alvo = bruto.toUpperCase();
    const it = IDX_PROD.itens.find((x) => String(x.sku || x.codigo || '').toUpperCase() === alvo)
      || IDX_PROD.itens.find((x) => String(x.id || '') === bruto);
    if (!it) return null;
    if (it.imagem) return it.imagem;
    if (it.pai) {
      const pai = IDX_PROD.itens.find((x) => String(x.id || '') === String(it.pai));
      if (pai && pai.imagem) return pai.imagem;
    }
    return null;
  },
};
const ROTAS_GOOD_EXTRA = require('./lib/rotas-admin-good-extra')(app, DEPS_ADMIN_NF);
require('./amb-devolucoes/lib-AMB/rotas-admin-AMB.js')(app, Object.assign({}, DEPS_ADMIN_NF, {
  chamarMagalu: magalu.chamarMagalu,   // b595 - anuncio do pedido do Magalu (card de varios produtos)
  shopeeProxy: { url: shopee.cfg.url, loja: shopee.cfg.loja, key: shopee.cfg.key || process.env.SHOPEE_PROXY_KEY || '' },   // b597 - anuncio da Shopee
  tiktokPonte, tiktokLoja: tiktokPonte.lojaDaEmpresa('good'),   // b598 - anuncio do TikTok
  // a copia unica chama o Bling com caminho relativo ('/nfe/...'); o cliente da GOOD quer o endereco inteiro
  chamarBling: (u, ...resto) => chamarBling(/^https?:/i.test(String(u)) ? u : 'https://api.bling.com.br/Api/v3' + u, ...resto),
  tabelaDevolucoes: 'devolucoes',
  colunaCriadoEm: 'created_at',
  requerLogin,   // 25/12: a foto pro estoquista logado (/api/foto)
  supabaseUrl: SUPABASE_URL,   // b710 (P1-09/P2-12): o proxy de fotos confere a dona e monta a URL publica com ISTO
  triagemNoTipo: true,   // b546 (Codex #449): na GOOD o resultado da triagem fica em `tipo` e o card aberto e status 'pendente'
  // b546: a copia unica chama o ML com caminho relativo ('/users/me'); o cliente da GOOD exige o endereco inteiro
  chamarML: (u, ...resto) => chamarML(/^https?:/i.test(String(u)) ? u : 'https://api.mercadolibre.com' + u, ...resto),
  // b546: a sonda de ids fiscais mostra os ids DA GOOD (nao os cravados da AMB)
  idsFiscaisHoje: { idEmpresaControl: FICHA_GOOD.fiscal.idEmpresaControl(), idNaturezaOperacao: FICHA_GOOD.fiscal.naturezasDevolucaoIds() },
  buscarNFsPorNumero: nfpDevolucaoRota.buscarNFsPorNumero,
  buscarNFnoBlingPorNumero,
  listarDepositos: ROTAS_GOOD_EXTRA.listarDepositos,
}));

// v4.50 - CICLO DO ESTOQUE DE DEFEITOS (ficha, comentarios, pecas,
// pedidos do galpao, lancamento de estoque no Bling). Mesmo conjunto que
// roda na AMBTotal, adaptado pra forma da GOOD: recebe o app e o supabase
// cru, e a checagem de admin usa req.tipoUsuario ou a chave ?k=.
const registrarCicloDefeitos = require('./lib/defeitos-ciclo');
registrarCicloDefeitos(app, {
  supabase, requerLogin, chamarBling, adminOk,
  resolverSku: (sku) => skuDeparaGOOD.resolverSku(sku),   // b714 (P1-05): de-para no ciclo tambem na GOOD (a fabrica ja injetava)
  DEPOSITO_GERAL: FICHA_GOOD.fiscal.depositoGeral(),
  modelo: { ...FICHA_GOOD.defeitos, tabelas: FICHA_GOOD.tabelas },
  rotulo: FICHA_GOOD.nome,
});

// v3.45 - rotas de impressao (QZ assinado + fila remota)
const registrarRotasImpressao = require('./lib/rotas-impressao');
registrarRotasImpressao(app, { requerEstoquista, crypto, sleep });

// ============================================================
// FASE 3: LIMPEZA AUTOMATICA - DESABILITADA (Diego pediu)
// Registros sao mantidos para sempre. Quando atingir limite do plano free
// Supabase, migrar pro Pro ($25/mes) com 100GB Storage.
// ============================================================
// (codigo de limpeza removido em v3.10)

// ============================================================
// INICIAR
// ============================================================
// v3.56 - MAGALU: indice pre-aquecido (o pacote chega e o sistema JA sabe).
// 20s apos o boot e a cada 25 min. Silencioso e a prova de falha.
// b271 - ⚠️ O BOOT ERA UMA AVALANCHE, E ELA CAUSAVA O 429.
//
// MEDIDO no /health com 3 MINUTOS de vida: `ritmo_compartilhado.pausa_ativa
// = true` — a conta `good` ja estava em pausa por 429. E `espreita.tem_cache
// = false` e `indice_nomes.quente = false`: os dois pre-aquecimentos que a
// tela precisa NAO montaram.
//
// A causa, contando os disparos: CINCO varreduras pesadas nos primeiros 70
// SEGUNDOS — magalu (20s), mlReturns (30s), nfNomes (40s), espreita (50s) e
// o indice de produtos (70s). Cada uma varre dezenas de paginas.
//
// ⚠️ E A COTA DO BLING E DA CONTA, dividida com o Mover-Pedidos. Cinco
// varreduras simultaneas nossas + o que eles estiverem fazendo = 429
// garantido. O porteiro entao poe todo mundo em pausa — inclusive a
// BIPAGEM do estoquista, que nao tem nada a ver com isso.
//
// Espaco pra 2 minutos entre cada uma. O boot fica mais lento pra ficar
// pronto DE VERDADE: hoje ele dispara tudo junto e nao termina nada.
//
// 📌 Os intervalos de 25 min continuam iguais — o problema e a largada.
// ⚠️ b272 - A ORDEM SEGUE O QUE A TELA USA, nao o que existe.
//
// Na b271 eu espacei a largada (certo) mas mantive a ordem antiga, e o
// `nfNomes` — que TODA busca por nome usa — ficou em 4o, so comecando aos
// 260s. Como ele leva 66-150s pra montar, davam ~7 MINUTOS ate a busca
// funcionar. O dono buscou logo apos o deploy e o indice cobria so as NFs
// recentes; as do Charles (03/09 a 28/07) ainda nao tinham entrado.
//
// Ordem agora, por quem a tela precisa primeiro:
//   1. magalu     (rapido, e destrava o resto)
//   2. espreita   a ESTRELA da busca por nome
//   3. nfNomes    a BUSCA por nome em si
//   4. mlReturns  devolucoes do ML
//   5. produtos   o mais pesado, e o menos urgente
//
// 📌 O CONSERTO DE VERDADE seria PERSISTIR o indice (ha Supabase aqui), pra
// ele nao morrer a cada deploy. Fica anotado — e trabalho proprio, nao
// cabe neste PR.
const ESPACO = Number(process.env.BOOT_ESPACO_MS || 120000);   // 2 min
// b659 - com a GOOD desligada por env, NENHUMA rotina dela e agendada (indices,
// espreita, captura, datas de entrega, armazem de vinculos). Todo agendamento
// de boot da GOOD passa por aqui; `drenagem` direto fica so pro `ligar()` do
// servico (o teste freio-da-hospedeira acusa qualquer kick fora disto).
const agendaGood = GOOD_DESLIGADA ? { daquiA() {}, intervalo() {} } : drenagem;
agendaGood.daquiA(() => magalu.preAquecer(), 20 * 1000);
agendaGood.daquiA(() => retomarIndiceNFDevolucaoNoBoot().catch(() => {}), 90 * 1000);   // 31/12/2026 - montagem do indice de NF de devolucao que ficou pela metade
// ⚠️ RESOLUCAO DO CONFLITO (b273) — os dois lados estavam certos sobre
// coisas DIFERENTES, entao junto em vez de escolher:
//
//   DELE (Claude do GitHub): o snapshot da espreita rodava aos 90s e 180s,
//   ANTES do indice do ML ficar pronto (~260s) — os dois primeiros saiam
//   vazios e a proxima chance era so aos 360s. Passar
//   `preAquecerEspreita` como `aoSucesso` faz o snapshot rodar NA HORA em
//   que o indice termina. Isso resolve a ESTRELA de verdade.
//
//   MEU: o `nfNomes` (a BUSCA por nome) tem que vir antes do `mlReturns`,
//   porque toda busca passa por ele. E o passe curto de 3 paginas aos 45s.
//
// Ordem final: magalu -> espreita -> nfNomes -> mlReturns(+aoSucesso).
// O `aoSucesso` cobre o atraso do mlReturns ter ficado em 4o.
agendaGood.daquiA(() => nfNomes.preAquecer(0), 20 * 1000 + ESPACO);
agendaGood.daquiA(() => mlReturns.preAquecer(1, preAquecerEspreita), 20 * 1000 + ESPACO * 2);
// 29/10: vinculo da NF pela chave e PERMANENTE e mora no armazem privado — deploy nao apaga mais (1 leitura do
// Storage, nao toca o Bling)
agendaGood.daquiA(() => vinculoCache.ligarArmazem('good', require('./lib/armazem-indices').criarArmazem({ obterSupabase: () => supabase, chave: 'good' }))
  .then((r) => console.log('[VINCULO-NF] good: vinculos pela chave carregados do armazem:', r && r.carregados))
  .catch((e) => console.error('[VINCULO-NF] good: armazem', e.message)), 8000);
// 29/10: notas de entrada (NF de devolucao feita a mao, prova do XML) — por ultimo, no ritmo de FUNDO do Bling
agendaGood.daquiA(() => nfEntradaGood.preAquecer(0), 20 * 1000 + ESPACO * 4);

// b272 - ⚠️ DOIS PASSES: um CURTO logo, e o completo depois.
//
// O indice cobre 120 dias (~1.900 NFs, ~19 paginas). Mas as devolucoes que
// chegam HOJE sao de vendas recentes — e 3 paginas ja cobrem uns 15 dias.
//
// Entao aos 45s faco um passe de 3 paginas: rapido, barato, e ja deixa a
// busca util pro caso comum. O completo vem depois, no seu lugar da fila.
//
// 📌 Isto so funciona porque o indice PUBLICA O PARCIAL (b268): sem
// aquilo, um passe curto nao serviria pra nada.
agendaGood.daquiA(() => {
  // b277 - ⚠️ ERA 3 PAGINAS, E EU ERREI A CONTA POR 3,5x.
  //
  // Escrevi "3 paginas cobrem ~15 dias" estimando ~1.900 NFs em 120 dias.
  // O /health MEDIU: 6.844 NFs em 120 dias = ~57/dia. Entao 300 NFs cobrem
  // 5 DIAS, nao 15.
  //
  // Efeito real: o dono buscou "charles" e nao achou, mesmo com o parcial
  // publicado. As NFs dele sao de 03/09, 30/08, 18/08 — e o passe curto
  // cobria so de ~05/09 pra ca. Todas de fora.
  //
  // 10 paginas = ~1.000 NFs = ~17 dias, com o numero MEDIDO. E ainda e
  // barato: 10 x (400ms + latencia) ≈ 8s.
  //
  // 📌 Se o volume mudar, o numero envelhece. O certo seria calcular pela
  // data, mas o `construirIndice` para por PAGINA — fica anotado.
  const PAGINAS_PASSE_CURTO = Number(process.env.NF_NOMES_PASSE_CURTO || 10);
  nfNomes.preAquecer({ maxPaginas: PAGINAS_PASSE_CURTO });
  console.log(`[BOOT] passe curto do indice de nomes (${PAGINAS_PASSE_CURTO} paginas, ~17 dias)`);
}, 45 * 1000);

agendaGood.daquiA(() => nfNomes.preAquecer(0), 20 * 1000 + ESPACO);
// v4.04 - catalogo de produtos pre-aquecido (a busca do estoquista nunca espera)
// b306 - ⚠️ revisao Codex #265 (P2): a conta "agenda em 5s" estava ERRADA.
//
// Com o ESPACO padrao (120000ms), este disparo roda em 5s + ESPACO*3 =
// 6min05s — nao em 5s. O `produtos` continua de proposito na ULTIMA
// posicao do espacamento (b272: "o mais pesado, e o menos urgente"), pra
// nao entrar na avalanche que castigava a conta com 429 (b213). Trocar
// 20s por 5s so tira 15s de um total de 6 minutos — nao resolve a janela
// pos-deploy sozinho.
//
// O CONSERTO DE VERDADE pra janela e o de cima: a busca agora dispara
// `tentarConstruirIndice` na hora que chega sem indice pronto, sem
// esperar este agendamento. Este disparo do boot so cobre o caso de
// ninguem ter buscado nada nesses 6 minutos.
// b319 - ⚠️ O INDICE ERA O ULTIMO DA FILA DO BOOT: 6 MINUTOS.
//
// [stated 13/09] o /health aos 2 min de vida mostrou o indice
// `montado:false, construindo:false, erro:null` — ou seja, NUNCA TENTOU.
//
// ⚠️ E A CONTA E SIMPLES, eu e que nao fiz: `5*1000 + ESPACO*3` com
// ESPACO=120000 da 6,1 MINUTOS. Eu tinha reduzido 20s -> 5s achando que
// resolvia; os 20s nunca foram o problema.
//
// O espacamento existe pra nao dar avalanche no boot (b213) — mas o indice
// de produtos e o que deixa a busca INSTANTANEA e alimenta as fotos. Ele
// estava em ULTIMO na fila, atras de 5 pre-aquecimentos.
//
// 📌 Passa pra 15s: ainda depois do pre-aquecimento imediato (0,3 min), mas
// ANTES dos que levam minutos. A busca de produto e a tela de defeitos sao
// das primeiras que o galpao abre.
agendaGood.daquiA(() => { tentarConstruirIndice('boot'); }, 15 * 1000);
// v4.20 - a busca da data REAL de entrega roda sozinha, em ciclo proprio.
// Antes so era disparada quando alguem abria o painel - e como o indice do ML
// zera a cada deploy e leva ~2 min pra montar, o cache nunca enchia e o alerta
// seguia contando pela data errada (8 dias no lugar de 11).
function cicloDatasEntrega() {
  try {
    const r = mlReturns.resumoEspreita();
    if (!r || !r.quente) return;
    const pendentes = (r.entregues || []).filter(d => d.shipment_devolucao && !ESP_ENTREGA.has(String(d.shipment_devolucao)));
    if (pendentes.length) {
      console.log(`[ALERTA] buscando data de entrega de ${pendentes.length} devolucao(oes)...`);
      dispararDatasEntrega(pendentes);
    }
  } catch (e) { /* tenta de novo no proximo ciclo */ }
}
agendaGood.daquiA(cicloDatasEntrega, 3 * 60 * 1000);
agendaGood.intervalo(cicloDatasEntrega, 5 * 60 * 1000);
// ⚠️ a espreita e a que a TELA precisa (a estrela da busca por nome), entao
// ela vem CEDO — logo depois do magalu, nao no fim da fila.
agendaGood.daquiA(() => { if (magalu.cfg.autorizado) espreita.preAquecer(); }, 20 * 1000 + Math.round(ESPACO / 2));
// b569 - a copia unica do Magalu tem o PROPRIO relogio de 30 min (criado uma vez no preAquecer do boot); chamar de
// novo a cada 25 min so duplicaria as montagens. O boot (acima) basta.
agendaGood.intervalo(() => mlReturns.preAquecer(), 25 * 60 * 1000);
agendaGood.intervalo(() => nfNomes.preAquecer(0), 25 * 60 * 1000);
agendaGood.intervalo(() => { if (magalu.cfg.autorizado) espreita.preAquecer(); }, 25 * 60 * 1000);

// v4.51 - pre-aquece o RESULTADO FINAL do a espreita (o painel montado), pra
// abrir instantaneo. 90s apos o boot (depois dos componentes) e a cada 3 min.
function preAquecerEspreita() {
  if (ESP_MONTANDO) return;
  ESP_MONTANDO = montarEspreita()
    .then(r => {
      guardarCacheEspreita(r);
      capturarDevolucoes(r);   // v4.63 - de quebra, GUARDA (ver abaixo)
    })
    .catch(() => {})
    .finally(() => { ESP_MONTANDO = null; });
}
agendaGood.daquiA(preAquecerEspreita, 90 * 1000);
agendaGood.intervalo(preAquecerEspreita, ESP_CACHE_TTL);   // b816 (V-31): era 3 min — o log do Supabase (ver ESP_CACHE_TTL)

// ============================================================
// v4.63 - CAPTURA DAS DEVOLUCOES  (ideia do dono, 29/08)
//
//   "tinha q ter um cron a meia noite pra pegar esses dados
//    previamente, ate pq a devolucao sempre demora mais q 1 dia
//    pra chegar ate nos"
//
// Nao criei cron novo: o "a espreita" JA varre ML, Shopee e Magalu a
// cada 3 minutos. O que faltava nao era buscar, era GUARDAR — ele
// remontava tudo do zero e vivia so em memoria, entao reiniciou,
// perdeu. Aqui a gente pega a lista que ele acabou de montar e grava.
//
// Gravar de 3 em 3 minutos seria desperdicio (o upsert repetiria as
// mesmas linhas), entao a captura tem seu proprio ritmo: uma vez a cada
// CAPTURA_INTERVALO_MS, e uma logo no primeiro ciclo depois do boot —
// assim uma reinicializacao no meio da madrugada nao pula o dia.
// ============================================================
const CAPTURA_INTERVALO_MS = 60 * 60 * 1000;   // de hora em hora
let CAPTURA_ULTIMA = 0;
let CAPTURA_FALHOU = false;   // b518: falha de gravacao = nova tentativa em 5 min
let CAPTURA_RODANDO = false;
let CAPTURA_ESTADO = { ultima: null, gravadas: 0, erro: null };
// b674 - a sonda le o batimento de QUALQUER empresa por aqui (a fabrica registra o dela)
require('./lib/batimento-captura').registrarBatimento('good', () => CAPTURA_ESTADO);
// b675 - prova viva do Bling da GOOD: uma leitura pelo cliente vivo (renova pela cadeia certa se precisar)
require('./lib/batimento-captura').registrarProvaBling('good', () => chamarBling('https://api.bling.com.br/Api/v3/situacoes/modulos', { method: 'GET' }));
// b676 - prova viva da Shopee da GOOD: a lista do proxy (cache 5 min) com a loja e a chave que a producao usa
require('./lib/batimento-captura').registrarProvaShopee('good', () => shopee.buscarDevolucoesProxy(false));

// b186 - quantas devolucoes do TikTok puxar por ciclo. 200 cobre o
// corrente com folga; o forcar pode pedir mais pra carga historica.
const LIMITE_TIKTOK_PADRAO = 200;

function capturarDevolucoes(resultadoEspreita, forcar, limiteTikTok) {
  const LIMITE_TIKTOK = Math.min(1000, Math.max(1, parseInt(limiteTikTok, 10) || LIMITE_TIKTOK_PADRAO));
  // v4.70 - `forcar` pula o intervalo de 1h, pra rota de diagnostico e pra
  // primeira carga. A trava de concorrencia NAO e pulada: duas capturas
  // juntas duplicariam o trabalho e brigariam pelo mesmo upsert.
  if (!supabase) { CAPTURA_ESTADO = { ...CAPTURA_ESTADO, erro: 'Supabase nao configurado' }; return; }
  if (CAPTURA_RODANDO) return;
  // b518 - AUDITORIA (Codex, 04/10): a janela de 1 h contava a TENTATIVA — banco falhou, ninguem tentava de novo
  // por 1 h. Agora: 1 h desde a ultima GRAVACAO BEM-SUCEDIDA; depois de falha, nova tentativa em 5 min.
  if (!forcar && Date.now() - CAPTURA_ULTIMA < (CAPTURA_FALHOU ? 5 * 60 * 1000 : CAPTURA_INTERVALO_MS)) return;

  // b184.2 (Codex): o campo e `em_transito`, nao `itens`.
  //
  // montarEspreita() devolve { em_transito, atrasadas_30d, nunca_bipadas, ... }
  // e eu lia `.itens`, que nao existe — entao a captura gravava ZERO desde
  // que subiu, calada. E o painel de estornadas consultaria uma tabela vazia.
  // b521 - AUDITORIA (Codex, 04/10): + as devolucoes Shopee que passaram do corte de 40 da tela
  const lista = ((resultadoEspreita && (resultadoEspreita.em_transito || resultadoEspreita.itens)) || []).concat((resultadoEspreita && resultadoEspreita.shopee_extras_captura) || []);

  // b184.3 (Codex): NAO sair quando os outros 3 vierem vazios.
  //
  // O TikTok nao passa pelo espreita — vem pela ponte. Se Magalu, ML e
  // Shopee nao tiverem nada em transito (um dia calmo, ou uma falha la),
  // eu saia aqui e o TikTok nunca era capturado. E justamente o TikTok que
  // alimenta o painel de estornadas sem retorno.

  CAPTURA_RODANDO = true;
  CAPTURA_ULTIMA = Date.now();

  const linhas = lista
    .map((d) => devCapturadas.traduzir(d, 'good'))
    .filter(Boolean);

  // b184.2 (Codex): o espreita cobre Magalu, ML e Shopee — o TikTok NAO
  // passa por ele (vem pela ponte com o Mover-Pedidos). Sem isto, a tabela
  // nunca teria devolucao do TikTok, e o painel de estornadas sem retorno
  // — que existe justamente pros reembolsos puros do TikTok — ficaria
  // eternamente vazio.
  // b184.3 (Codex): falha da ponte NAO pode virar "zero devolucoes do
  // TikTok" em silencio — e o mesmo erro que custou uma noite com a
  // Shopee. Ela nao derruba a captura dos outros 3, mas fica registrada
  // no estado, que a rota de acompanhamento mostra.
  let erroTikTok = null;
  // b186: 200 por ciclo cobre o corrente com folga (a Girassol tem 99 em 6
  // meses). Pra carga historica, o `limite` sobe pela rota de forcar — mas
  // sem paginacao de verdade: a rota do outro servico devolve o que tem
  // guardado, entao um limite alto ja traz tudo numa chamada.
  const comTikTok = tiktokPonte.sondaDevolucoes('good', { limite: LIMITE_TIKTOK })
    .then((r) => {
      if (!r || !r.ok) {
        erroTikTok = (r && r.erro) || 'ponte indisponivel';
        return [];
      }
      if (!r.cru || !Array.isArray(r.cru.devolucoes)) {
        erroTikTok = 'a ponte respondeu sem a lista de devolucoes';
        return [];
      }
      return r.cru.devolucoes
        .map((d) => devCapturadas.traduzir(tiktokDev.normalizar(d, 'good'), 'good'))
        .filter(Boolean);
    })
    .catch((e) => { erroTikTok = e.message || String(e); return []; });

  // b185 (Codex): a cadeia inteira e devolvida, pra quem forcou poder
  // ESPERAR o fim e ver o que foi gravado. Antes eu devolvia a promessa mas
  // ela resolvia depois do .finally, entao a rota respondia com null.
  return comTikTok.then((extras) => devCapturadas.guardar(supabase, linhas.concat(extras)))
    .then((r) => {
      CAPTURA_ESTADO = {
        ultima: new Date().toISOString(),
        gravadas: r.gravadas || 0,
        // sem chave nao ha upsert possivel; conto pra saber se estou
        // perdendo devolucao por falta de identificador
        sem_chave: lista.length - linhas.length,
        tiktok_erro: erroTikTok || undefined,
        erro: r.ok ? null : (r.erros || ['falha desconhecida']).join(' | '),
      };
      CAPTURA_FALHOU = !r.ok || !!(erroTikTok && !/mapead|configur|deslig|sem token|nao tem/i.test(String(erroTikTok)));   // b518/b528: TikTok com falha passageira tambem tenta em 5 min
      if (r.ok) console.log(`[CAPTURA] ${r.gravadas} devolucoes guardadas`);
      else console.warn('[CAPTURA] falhou:', CAPTURA_ESTADO.erro);
      return CAPTURA_ESTADO;   // b185 - quem forcou espera este resultado
    })
    .catch((e) => {
      CAPTURA_FALHOU = true;   // b518
      CAPTURA_ESTADO = { ultima: new Date().toISOString(), gravadas: 0, erro: e.message || String(e) };
      console.warn('[CAPTURA] erro:', CAPTURA_ESTADO.erro);
      return CAPTURA_ESTADO;
    })
    .finally(() => { CAPTURA_RODANDO = false; });
}

// ============================================================
// ev1 - EVENTOS DO CHECKOUT (o Mover-Pedidos avisa; fica pesquisavel).
// O checkout offline registra aqui etiquetas anexadas (e depois NFs),
// pra busca posterior. Tabela: eventos_checkout (SQL a parte).
// Ingestao autenticada pela ADMIN_KEY no corpo (quem chama e o servico).
app.post('/api/interno/evento-checkout', express.json({ limit: '1mb' }), async (req, res) => {
  try {
    const b = req.body || {};
    if (!ADMIN_KEY || String(b.k || '') !== ADMIN_KEY) return res.status(403).json({ ok: false });
    const reg = {
      empresa: String(b.empresa || '').slice(0, 20),
      tipo: String(b.tipo || '').slice(0, 40),
      codigo: String(b.codigo || '').trim().slice(0, 80),
      quem: String((b.extra && b.extra.quem) || '').slice(0, 60),
      extra: (b.extra && typeof b.extra === 'object') ? b.extra : {},
    };
    // ev1 - a entrada valida ANTES do banco (licao repetida da casa)
    if (!reg.codigo || !reg.tipo) return res.status(400).json({ ok: false, erro: 'codigo e tipo obrigatorios' });
    if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
    const { error } = await supabase.from('eventos_checkout').insert([reg]);
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message || 'erro' });
  }
});

// 21/12 - DE ONDE VEIO A NF DE DEVOLUCAO (o WMS do Mover pergunta, pro estoquista ver o canal, o pedido,
// a NF de venda e o cliente no A guardar). A peca e a explicacao: lib/origem-da-devolucao.js.
app.post('/api/interno/origem-da-devolucao', express.json({ limit: '50kb' }), require('./lib/origem-da-devolucao').criarRota({
  supabase: () => supabase, adminKey: () => ADMIN_KEY, obterEmpresa: (chave) => require('./lib/empresas').obterEmpresa(chave),
}));

// 22/12 (A308) - O QUE A TRIAGEM DECIDIU DA NF DE DEVOLUCAO (o WMS do Mover pergunta antes de deixar guardar: quantas
// pecas BOAS e quantas com DEFEITO de cada produto — pra peca com defeito nao entrar em posicao boa). A peca e a
// explicacao: lib/triagem-da-devolucao.js.
app.post('/api/interno/triagem-da-devolucao', express.json({ limit: '50kb' }), require('./lib/triagem-da-devolucao').criarRota({
  supabase: () => supabase, adminKey: () => ADMIN_KEY, obterEmpresa: (chave) => require('./lib/empresas').obterEmpresa(chave),
}));

// 25/12 - ESTE PEDIDO PASSOU NA TRIAGEM? (o DRE do Mover pergunta das vendas que o marketplace cancelou). A peca e a
// explicacao: lib/triagem-do-pedido.js.
app.post('/api/interno/triagem-do-pedido', express.json({ limit: '50kb' }), require('./lib/triagem-do-pedido').criarRota({
  supabase: () => supabase, adminKey: () => ADMIN_KEY, obterEmpresa: (chave) => require('./lib/empresas').obterEmpresa(chave),
}));

// ev1 - consulta pro Diego: /api/admin/eventos-checkout?k=ADMIN_KEY&q=CODIGO
// (sem q = os 40 mais recentes; q casa por pedaco do codigo/pedido)
app.get('/api/admin/eventos-checkout', async (req, res) => {
  try {
    if (!adminOk(req)) return res.status(403).json({ ok: false });
    if (!supabase) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
    const q = String(req.query.q || '').trim();
    let cons = supabase.from('eventos_checkout').select('*').order('criado_em', { ascending: false }).limit(40);
    if (q) cons = cons.ilike('codigo', '%' + q + '%');
    const { data, error } = await cons;
    if (error) return res.status(500).json({ ok: false, erro: error.message });
    res.json({ ok: true, total: (data || []).length, eventos: data || [] });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message || 'erro' });
  }
});

// b324 - ⚠️ A CHECAGEM DO SEGREDO ACONTECE NO BOOT, nao no 1o login.

//

// `_segredoSessao()` so roda quando alguem entra — entao o processo

// subia sem SESSION_SECRET e so quebraria no primeiro login, com o

// galpao ja tentando trabalhar.

//

// Chamo aqui pra falhar ANTES de abrir a porta: se faltar em producao,

// o deploy nao completa e o Render mantem a versao anterior no ar.

_segredoSessao();


// b794 (V-14) - o ULTIMO middleware: o erro que nenhuma rota tratou vira resposta curta em JSON (sem pilha). Tem que
// ficar DEPOIS de todas as rotas e das empresas montadas — por isso aqui, colado no `app.listen`.
app.use(rotaSegura.erroFinal());

app.listen(PORT, () => {
  console.log('============================================');
  console.log('GOOD Devolucoes v3.56 - MAGALU integrada');
  console.log(`Porta: ${PORT}`);
  console.log(`ML: ${mlClient.hasToken() ? 'OK' : 'FALTA'}`);
  console.log(`Bling: ${blingClient.hasToken() ? 'OK' : 'FALTA'}`);
  console.log(`Render persist: ${((process.env.RENDER_API_KEY || process.env.RENDER_API_KEY_v2) && (process.env.RENDER_SERVICE_ID || process.env.RENDER_SERVICE_ID_v2)) ? 'OK' : 'FALTA'}`);
  console.log(`Supabase: ${supabase ? 'OK' : 'FALTA'}`);
  console.log(`GOOD (hospedeira): ${GOOD_DESLIGADA ? 'DESATIVADA por env — raiz em 503, rotinas dela paradas' : 'ligada'}`);
  console.log(`Shopee proxy: ${shopee.cfg.ativo ? 'OK (loja ' + shopee.cfg.loja + ' via ' + shopee.cfg.url + ')' : 'AUSENTE - configure SHOPEE_PROXY_URL e SHOPEE_PROXY_KEY'}`);
  console.log(`QZ assinatura: ${((process.env.GOODBKP_QZ_CERT || process.env.QZ_CERT) && (process.env.GOODBKP_QZ_PRIVKEY || process.env.QZ_PRIVKEY)) ? 'OK (impressao sem popup)' : 'sem certificado (modo Allow) - configure GOODBKP_QZ_CERT e GOODBKP_QZ_PRIVKEY'}`);
  console.log(`Email: ${mailer ? 'OK (' + EMAIL_USER + ' -> ' + EMAIL_TO + ')' : 'FALTA'}`);
  console.log(`Usuarios: ${Object.keys(USERS).length > 0 ? Object.keys(USERS).join(', ') : 'FALTA'}`);
  console.log(`Admin: ${(ADMIN_USER && USERS[ADMIN_USER]) ? `OK (${ADMIN_USER})` : 'FALTA - defina ADMIN_USER e inclua no USERS'}`);
  console.log('============================================');
});
