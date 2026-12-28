// ============================================================
// amb-devolucoes/lib-AMB/auth-AMB.js           (AMB Devol. b130)
// ------------------------------------------------------------
// Login do galpao da AMBTotal.
//
// ⚠️ ARMADILHA QUE ISTO EVITA: a GOOD roda NO MESMO DOMINIO e usa
// um cookie chamado "sessao". Se a AMB usasse o mesmo nome, um
// login derrubaria o outro — o estoquista entrando na AMB
// deslogaria quem estivesse trabalhando na GOOD, e vice-versa.
// Por isso aqui o cookie e "sessao_amb" e vive so no caminho
// /amb. Os dois sistemas convivem sem se enxergar.
//
// Usuarios vem da env var AMB_USERS, no formato:
//     usuario:senha,outro:senha2
//
// AMB_ADMIN_USER aceita UM nome ou VARIOS separados por virgula:
//     AMB_ADMIN_USER = Diego,Angelica
// (b7 — antes so aceitava um; com dois nomes o codigo procurava
// um usuario chamado literalmente "Diego,Angelica", nao achava, e
// NINGUEM ficava admin. Pego pela rota /amb/auth/diag.)
//
// O nome de usuario e comparado SEM diferenciar maiuscula de
// minuscula. Motivo pratico: o teclado do celular capitaliza a
// primeira letra sozinho, entao o estoquista digita "Lucas" onde
// esta cadastrado "lucas" e levaria "usuario ou senha invalidos"
// sem entender por que. A SENHA continua exata — ali a diferenca
// e proposital.
//
// Dois niveis apenas, igual a GOOD:
//   admin      -> configuracao, indices, gestao
//   estoquista -> bipar, triar, reportar problema
//
// b130 — AS SESSOES SOBREVIVEM AO DEPLOY.
// Antes elas ficavam so em memoria: cada arquivo subido no GitHub
// reinicia o servico no Render e deslogava todo mundo. Como o Diego
// sobe arquivo dezenas de vezes por dia, isso virou um estorvo real
// (e assustava: "sessao invalida" parecia bug do sistema).
//
// Agora o TOKEN CARREGA quem e o usuario, o tipo e a validade, com
// uma assinatura HMAC que so o servidor sabe conferir. Nao ha lista
// pra se perder no restart, e nao precisa de banco.
//
//   formato:  <payload em base64url>.<assinatura>
//   payload:  {"u":"diego","t":"admin","e":<expira em ms>}
//
// O segredo vem de <PREFIXO>SESSION_SECRET (ex: AMB_SESSION_SECRET),
// proprio de cada empresa (b373). Trocar o segredo invalida os tokens —
// que e o comportamento desejado. Sem ele configurado, em producao o
// boot desta empresa FALHA (Codex, PR #323, P1, 2a rodada): o ADMIN_KEY
// SAIU dos fallbacks — ele tambem e forjavel (ja vazou em logs, mesmo
// motivo do server.js:_segredoSessao nunca ter reaproveitado).
//
// COMPATIBILIDADE: os tokens ANTIGOS (aleatorios, guardados no Map)
// continuam sendo aceitos enquanto o processo viver. Assim ninguem
// e derrubado no momento exato do deploy desta mudanca.
// ============================================================

'use strict';
const { PREFIXO_SEM_EMPRESA } = require('../../lib/empresas');   // b662 - nunca ler as envs da AMB por fallback
const sessaoMeiaNoite = require('../../lib/sessao-meia-noite');   // 31/10 - o login acaba na meia-noite (SP)
const sessoesRevogadas = require('../../lib/sessoes-revogadas');   // b734 (P2-09) - o logout revoga o token assinado

const crypto = require('crypto');

// ⚠️ b344 - ESTE MODULO ERA TODO CRAVADO NA AMB.
//
// [stated 15/09] "uma gaveta pra cada (...) a longo prazo o ganho e maior"
//
// Nao era so o `sessoes` compartilhado. O NOME DO COOKIE, o CAMINHO e as
// ENVS estavam fixos na AMB:
//   COOKIE        'sessao_amb'
//   CAMINHO       '/amb'
//   usuarios      AMB_USERS / AMB_ADMIN_USER
//
// ⚠️ COM DUAS EMPRESAS ISSO SERIA GRAVE: mesmo nome de cookie no mesmo
// dominio = o navegador manda um so. Quem entrasse na Girassol derrubaria
// a sessao da AMB — ou pior, entraria com a sessao dela.
//
// 📌 Os PADROES sao os valores atuais: sem passar nada, o comportamento e
// IDENTICO ao de hoje. E o login e a coisa mais sensivel que existe aqui —
// se quebrar, o galpao nao entra.
const PADRAO = {
  cookie: 'sessao_amb',
  caminhoCookie: '/amb',
  validadeMs: 12 * 60 * 60 * 1000,   // 12 horas
  envUsers: 'AMB_USERS',
  envAdmins: 'AMB_ADMIN_USER',
};

function parseUsers(txt) {
  const out = {};
  String(txt || '').split(',').forEach(par => {
    const i = par.indexOf(':');
    if (i < 1) return;
    const u = par.slice(0, i).trim();
    const s = par.slice(i + 1).trim();
    if (u && s) out[u.toLowerCase()] = { nome: u, senha: s };
  });
  return out;
}

/** Aceita "Diego" ou "Diego,Angelica" (com ou sem espaco). */
function parseAdmins(txt) {
  return String(txt || '')
    .split(',')
    .map(x => x.trim().toLowerCase())
    .filter(Boolean);
}

// ⚠️ b344 - o modulo passa a ter UMA INSTANCIA PADRAO (a AMB de hoje) e a
// poder criar outras. `criar(cfg)` la embaixo devolve tudo isto por empresa.


// ⚠️ (Codex, PR #323, P1, 2a rodada) - cache do segredo ALEATORIO por
// prefixo, fora de producao. Mesmo padrao do `_SEGREDO_MEM` do server.js
// (b324): so existe pra nao travar dev/teste sem `<PREFIXO>SESSION_SECRET`
// configurado — em producao a funcao abaixo FALHA em vez de usar isto.
const _segredosMemPorPrefixo = {};

/** Segredo da assinatura. Estavel entre deploys — e esse o ponto. */
// ⚠️ b373: recebe o PREFIXO da empresa. A funcao e global (fora da fabrica),
// entao `c` nao existe aqui — minha 1a versao usava e teria quebrado em
// runtime, com `node --check` passando.
function segredo(prefixo) {
  // ⚠️ b373 - O SEGREDO VEM DO PREFIXO DA EMPRESA.
  //
  // Era `AMB_SESSION_SECRET` cravado. Duas empresas com o MESMO segredo
  // assinariam cookies que valem uma na outra — e o escopo por empresa que
  // fechamos hoje dependia justamente disso nao acontecer.
  //
  // 📌 `c.envUsers` e tipo 'AMB_USERS'; tiro o prefixo dele, que ja vem da
  // ficha.
  // ⚠️ b374 (Codex, P1) - SEM SEGREDO, NAO ASSINA COM VALOR PREVISIVEL.
  //
  // Havia um literal `'amb-sem-segredo-configurado'` como ultimo recurso —
  // uma frase PUBLICA, no codigo, assinando sessao de ADMIN. Qualquer um que
  // leia o repo forja um cookie de administrador.
  const _pref = String(prefixo || PREFIXO_SEM_EMPRESA);
  const doAmbiente = String(process.env[_pref + 'SESSION_SECRET'] || '').trim();
  if (doAmbiente.length >= 16) return doAmbiente;

  // ⚠️ (Codex, PR #323, P1, 2a rodada) - O `ADMIN_KEY` TAMBEM SAIU.
  //
  // A 1a correcao do b374 trocou so o literal PUBLICO pelo `ADMIN_KEY` como
  // ultimo recurso — mas o proprio apontamento do Codex citava os DOIS como
  // fracos: o `ADMIN_KEY` ja vazou em logs (mesmo motivo pelo qual o
  // server.js:_segredoSessao nunca o reaproveitou pro segredo de sessao da
  // GOOD). E nenhuma checagem de boot (`lib/empresas.js:ENVS_OBRIGATORIAS`)
  // exige `<PREFIXO>SESSION_SECRET`, entao a empresa passaria "pronta" com
  // o cookie de admin ainda forjavel por quem tivesse o ADMIN_KEY.
  //
  // 📌 Mesmo padrao do server.js: falha alta em producao, e so gera um
  // segredo ALEATORIO (por prefixo, aqui) fora dela — assim dev/teste sem
  // a env configurada nao trava.
  // ⚠️ (Codex, PR #323, P2) - RENDER TAMBEM E PRODUCAO.
  //
  // So `NODE_ENV === 'production'` deixava passar um deploy no Render sem
  // essa env setada e sem NODE_ENV=production: a funcao cairia no segredo
  // ALEATORIO por processo, e um restart (o Diego faz varios por dia)
  // derrubaria as sessoes de admin. `opcoesCookie()` mais abaixo ja trata
  // Render como producao pro cookie `secure` — mesmo criterio aqui.
  if (process.env.NODE_ENV === 'production' || !!process.env.RENDER) {
    throw new Error(`[auth-AMB] ${_pref}SESSION_SECRET ausente ou curto (min `
      + '16 chars) em producao — sem um segredo proprio desta empresa, a '
      + 'sessao cairia no ADMIN_KEY (ja vazado em logs) ou num literal '
      + 'PUBLICO no codigo, e ficaria forjavel. Defina '
      + `${_pref}SESSION_SECRET no Render.`);
  }

  if (!_segredosMemPorPrefixo[_pref]) {
    _segredosMemPorPrefixo[_pref] = crypto.randomBytes(32).toString('hex');
    console.warn(`[BOOT] ${_pref}SESSION_SECRET ausente — usando segredo `
      + 'ALEATORIO desta execucao (so fora de producao). As sessoes desta '
      + 'empresa caem a cada reinicio.');
  }
  return _segredosMemPorPrefixo[_pref];
}

const b64url = (buf) => Buffer.from(buf).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ⚠️ b346 - A ASSINATURA TEM QUE INCLUIR A EMPRESA.
//
// O conserto do #297 devolveu a sessao assinada (que sobrevive ao restart —
// certo, e importante: sem isso o galpao cai a cada deploy). Mas assinar so
// com o segredo do SERVIDOR faz o token da AMB valer na Girassol: o segredo
// e o mesmo, e nada no token diz de quem ele e.
//
// ⚠️ Eu PROVEI o vazamento antes de mexer: `gira.validarSessao(tokenDaAmb)`
// devolvia a sessao. O #295 tinha fechado isso e o #297 reabriu — cada um
// resolvendo metade.
//
// 📌 Agora o `escopo` (o nome do cookie, unico por empresa) entra na chave
// do HMAC. Token de uma empresa NAO valida na outra, e continua
// sobrevivendo ao restart.
function assinarCom(escopo, payloadB64) {
  // ⚠️ b373: o prefixo sai do proprio escopo (o nome do cookie: sessao_amb,
  // sessao_girassol), entao cada empresa assina com o SEU segredo.
  const pref = String(escopo || '').replace(/^sessao_/, '').toUpperCase() + '_';
  return crypto.createHmac('sha256', segredo(pref) + '|' + String(escopo || ''))
    .update(payloadB64).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function assinar(payloadB64) {
  return crypto.createHmac('sha256', segredo()).update(payloadB64).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}



/**
 * Confere usuario e senha.
 * Devolve { nome, tipo } com o nome na grafia cadastrada, ou null.
 */



/** Middleware: exige qualquer usuario logado. */

/** Middleware: exige admin. */


// ⚠️ b344 - A FABRICA. Cada empresa recebe a SUA instancia: cookie proprio,
// caminho proprio, usuarios proprios e — o que mais importa — o seu proprio
// mapa de `sessoes`.
//
// 📌 Sem argumento, devolve o comportamento de hoje: os testes existentes e
// o app-AMB continuam usando o modulo do mesmo jeito.
function criar(cfg) {
  // ⚠️ P1 (Codex, #295) - cfg no formato do config-da-empresa padrao
  // (PREFIXO_ENV/PREFIXO, sem cookie/caminhoCookie/envUsers/envAdmins)
  // cairia direto nos 4 padroes da AMB, em silencio: outra empresa
  // autenticaria contra AMB_USERS e receberia o cookie 'sessao_amb' em
  // '/amb'. Falha explicita aqui, na hora de integrar (passo 3), em vez
  // de um bug de producao descoberto pelo galpao errado.
  if (cfg && !('cookie' in cfg) && !('caminhoCookie' in cfg)
      && !('envUsers' in cfg) && !('envAdmins' in cfg)) {
    throw new Error(
      "auth-AMB.criar: cfg nao tem cookie/caminhoCookie/envUsers/envAdmins "
      + '— este cfg nao e o formato esperado (talvez seja o config-da-empresa '
      + 'padrao, que nao tem campos de auth). Passe os 4 campos ou omita cfg '
      + 'para usar os padroes da AMB.'
    );
  }
  const c = Object.assign({}, PADRAO, cfg || {});

  // ⚠️ (Codex, PR #323, P1, 2a rodada) - VALIDA O SEGREDO NA ATIVACAO, nao
  // so no 1o login. `segredo()` ja falha em producao sem
  // `<PREFIXO>SESSION_SECRET` valido — chamar aqui garante que o BOOT desta
  // empresa (nao a 1a requisicao) e quem acusa a falta.
  segredo(String(c.cookie || '').replace(/^sessao_/, '').toUpperCase() + '_');

  const users = parseUsers(process.env[c.envUsers] || '');
  const admins = parseAdmins(process.env[c.envAdmins] || '');
  const minhasSessoes = new Map();   // ⚠️ o mapa e DESTA empresa
  const revogadas = sessoesRevogadas.criar();   // b734 (P2-09): lista de revogados DESTA empresa
  const dadosDoToken = (token) => {
    try { return JSON.parse(Buffer.from(String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); } catch (e) { return null; }
  };

  // b130, restaurado (Codex P1, #295) - a fabrica tinha perdido a
  // assinatura HMAC e ficado so com o Map: um restart do processo (deploy
  // no Render) deslogava todo mundo de novo. Mesmo esquema de antes,
  // agora por instancia.
  const meuValidar = (token, tipoExigido) => {
    if (!token) return null;

    // 1) token assinado (o formato novo) - nao depende de memoria nenhuma
    if (token.includes('.')) {
      const partesTok = token.split('.');
      const [p, assinatura] = partesTok;
      if (partesTok.length === 2 && p && assinatura) {   // Codex #600: exatamente 2 segmentos (senao escapa do hash da revogacao)
        let esperada;
        // ⚠️ b346: valida com a chave DESTA empresa
        try { esperada = assinarCom(c.cookie, p); } catch (e) { esperada = null; }
        // comparacao de tempo constante, pra nao vazar o segredo pelo relogio
        const iguais = esperada && esperada.length === assinatura.length
          && crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(assinatura));
        if (iguais) {
          try {
            const dados = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
            if (!dados || !dados.u) return null;
            if (dados.e && Date.now() > dados.e) return null;          // venceu
            // 31/10: passou da meia-noite (SP) desde o login -> acabou. Token de antes deste deploy nao traz `c`.
            const criadoTok = dados.c || ((dados.e || 0) - c.validadeMs);
            if (criadoTok > 0 && sessaoMeiaNoite.venceu(criadoTok, c.validadeMs)) return null;
            // b734 (P2-09): a assinatura so prova que o token e nosso; se ele foi REVOGADO (logout, saida de todos
            // os aparelhos do usuario), nao vale — antes um token capturado entrava ate a meia-noite
            if (revogadas.revogado(token, { usuario: dados.u, criado: criadoTok })) return null;
            // 26/12/2026: quem saiu da lista (<PREFIXO>USERS) perde o acesso na hora, e quem deixou de ser admin perde o de admin
            const quem = String(dados.u).trim().toLowerCase();
            // (a lista vazia - a variavel sumiu - nao derruba quem esta trabalhando: a sessao dela cai na meia-noite)
            if (Object.keys(users).length > 0) {
              if (!Object.prototype.hasOwnProperty.call(users, quem)) return null;
              if (dados.t === 'admin' && !admins.includes(quem)) return null;   // (Codex #737) tambem quando ficou sem admin nenhum
            }
            if (tipoExigido && dados.t !== tipoExigido) return null;
            return { usuario: dados.u, tipo: dados.t, criado: criadoTok };
          } catch (e) { return null; }
        }
      }
    }

    // 2) token antigo, ainda na memoria deste processo
    const s = minhasSessoes.get(token);
    if (!s) return null;
    if (sessaoMeiaNoite.venceu(s.criado, c.validadeMs)) { minhasSessoes.delete(token); return null; }   // 31/10: ou a meia-noite
    if (tipoExigido && s.tipo !== tipoExigido) return null;
    return s;
  };

  return {
    COOKIE: c.cookie,
    CAMINHO_COOKIE: c.caminhoCookie,
    // ⚠️ COPIA EXATA do `autenticar` original — presumi duas coisas erradas
    // na 1a versao e o teste real pegou:
    //   - `parseAdmins` devolve ARRAY, nao Set (`.includes`, nao `.has`)
    //   - o tipo nao-admin e 'estoquista', nao 'user'
    // O 2o teria sido pior: login funcionando e permissao errada, sem erro.
    autenticar: (usuario, senha) => {
      const chave = String(usuario || '').trim().toLowerCase();
      const reg = users[chave];
      if (!reg || reg.senha !== String(senha)) return null;
      return {
        nome: reg.nome,
        tipo: admins.includes(chave) ? 'admin' : 'estoquista',
      };
    },
    // 27/12/2026 - o login unico (lib/passe-admin.js): o nome cadastrado, se e usuario COM senha e admin DESTA empresa; senao null
    adminCadastrado: (nome) => {
      const chave = String(nome || '').trim().toLowerCase();
      return Object.prototype.hasOwnProperty.call(users, chave) && admins.includes(chave) ? users[chave].nome : null;
    },
    novaSessao: (usuario, tipo) => {
      // 31/10: acaba na MEIA-NOITE de Sao Paulo ou nas 12 h, o que vier primeiro; `c` guarda a hora do login
      const agoraLogin = Date.now();
      const payload = JSON.stringify({ u: usuario, t: tipo, e: sessaoMeiaNoite.expiraEm(agoraLogin, c.validadeMs), c: agoraLogin });
      const p = b64url(payload);
      const token = p + '.' + assinarCom(c.cookie, p);   // b346
      // o Map continua alimentado: serve de ponte pros tokens antigos e
      // nao atrapalha em nada
      minhasSessoes.set(token, { usuario, tipo, criado: Date.now() });
      for (const [t, s] of minhasSessoes) {
        if (sessaoMeiaNoite.venceu(s.criado, c.validadeMs)) minhasSessoes.delete(t);
      }
      return token;
    },
    validarSessao: meuValidar,
    // b734 (P2-09): sair REVOGA o token assinado (nao so o Map); sairDeTodos encerra todas as sessoes do usuario
    sair: (token) => {
      minhasSessoes.delete(token);
      if (!token) return false;
      // Codex #600: so revoga token com assinatura valida (cookie forjado nao ocupa memoria nem escolhe a validade)
      if (!meuValidar(token)) return false;
      const d = dadosDoToken(token);
      return revogadas.revogarToken(token, d && d.e);
    },
    sairDeTodos: (usuario) => {
      for (const [t, s] of minhasSessoes) if (String(s.usuario).toLowerCase() === String(usuario || '').toLowerCase()) minhasSessoes.delete(t);
      return revogadas.revogarUsuario(usuario);
    },
    revogadas: () => revogadas.tamanho(),
    temUsuarios: () => Object.keys(users).length > 0,

    // ⚠️ as 5 abaixo sao COPIA do original, com o estado trocado pelo desta
    // instancia. Nao reescrevi nenhuma: o login e o que nao pode mudar de
    // comportamento, e diferenca aqui so apareceria com o galpao parado na
    // porta.
    opcoesCookie: () => ({
      httpOnly: true,
      sameSite: 'lax',
      path: c.caminhoCookie,
      secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER,
      maxAge: sessaoMeiaNoite.maxAgeCookie(c.validadeMs),   // 31/10: ate a meia-noite (SP) ou 12h
    }),
    tokenDaRequisicao: (req) => (req.cookies && req.cookies[c.cookie]) || null,
    requerLogin: (req, res, next) => {
      const tk = (req.cookies && req.cookies[c.cookie]) || null;
      const ses = meuValidar(tk);
      if (!ses) return res.status(401).json({ ok: false, erro: 'sessao invalida ou expirada' });
      req.usuario = ses.usuario;
      req.tipoUsuario = ses.tipo;
      next();
    },
    requerAdmin: (req, res, next) => {
      const tk = (req.cookies && req.cookies[c.cookie]) || null;
      const ses = meuValidar(tk, 'admin');
      if (!ses) return res.status(401).json({ ok: false, erro: 'acesso restrito ao admin' });
      req.usuario = ses.usuario;
      req.tipoUsuario = ses.tipo;
      next();
    },
    diagnostico: () => {
      const nomes = Object.values(users).map((u) => u.nome);
      const adminsOk = admins.filter((a) => users[a]).map((a) => users[a].nome);
      const adminsFora = admins.filter((a) => !users[a]);
      return {
        usuarios_configurados: nomes.length,
        nomes,                                   // nomes apenas, nunca senha
        admins: adminsOk,
        admins_nao_cadastrados: adminsFora,      // se vier cheio, ha erro de digitacao
        tudo_certo: nomes.length > 0 && adminsOk.length > 0 && adminsFora.length === 0,
        estoquistas: nomes.filter((n) => !adminsOk.includes(n)),
        sessoes_ativas: minhasSessoes.size,
        cookie: c.cookie,
      };
    },
  };
}

// ⚠️ b344 - A INSTANCIA PADRAO VEM DA PROPRIA FABRICA.
//
// Sem isto, o modulo manteria `sessoes`/`USERS` soltos no escopo E uma
// fabrica ao lado — duas fontes do mesmo estado, que e pior que o problema
// original: a AMB usaria uma e quem chamasse `criar()` usaria outra, sem
// nada avisando.
//
// 📌 O export abaixo reexporta desta instancia, entao `auth.requerLogin`,
// `auth.autenticar` etc. seguem funcionando IGUAL pro app-AMB.
//
// ⚠️ (Codex, PR #323, P2) - PREGUICOSA DE PROPOSITO.
//
// `criar()` (sem argumento) VALIDA o `AMB_SESSION_SECRET` na hora — e essa
// checagem e o comportamento certo pra quem realmente monta a AMB. Mas
// `require('./lib-AMB/auth-AMB')` roda esta linha na hora do PRIMEIRO
// require, nao importa QUAL empresa provocou o require: `app-AMB.js` chama
// este modulo pra QUALQUER empresa ativa (via `criarAppEmpresa(chave)`, ver
// server.js). Uma producao so com a Girassol ativa (sem AMB) derrubaria o
// boot exigindo `AMB_SESSION_SECRET` — de uma instancia que ninguem usa.
//
// 📌 Nenhum codigo de producao le estes campos direto (todos passam por
// `.criar(CFG_EMPRESA.AUTH)`); sao getters so pra nao quebrar quem ainda
// importar assim. Adiando a criacao pro 1o acesso, o require deixa de
// validar um segredo que a empresa ativada pode nem usar.
let _padraoInst = null;
function padraoInst() {
  if (!_padraoInst) _padraoInst = criar();
  return _padraoInst;
}

// ⚠️ TUDO REEXPORTADO DA INSTANCIA PADRAO. O app-AMB nao muda uma linha.
module.exports = {
  criar,
  get COOKIE() { return padraoInst().COOKIE; },
  get CAMINHO_COOKIE() { return padraoInst().CAMINHO_COOKIE; },
  get autenticar() { return padraoInst().autenticar; },
  get novaSessao() { return padraoInst().novaSessao; },
  get validarSessao() { return padraoInst().validarSessao; },
  get opcoesCookie() { return padraoInst().opcoesCookie; },
  get tokenDaRequisicao() { return padraoInst().tokenDaRequisicao; },
  get requerLogin() { return padraoInst().requerLogin; },
  get requerAdmin() { return padraoInst().requerAdmin; },
  get diagnostico() { return padraoInst().diagnostico; },
  get temUsuarios() { return padraoInst().temUsuarios; },
  get sair() { return padraoInst().sair; },
};
