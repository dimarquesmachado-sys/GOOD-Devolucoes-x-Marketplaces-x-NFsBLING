'use strict';

/**
 * lib/token-leitor.js — lê o token vigente do dono (Mover-Pedidos).
 * ---------------------------------------------------------------------
 * PASSO 2 do plano multi-empresa. O Mover-Pedidos é o dono eleito da
 * renovação de Bling e ML (contrato-empresas.json, `passo_2_eleicao`), e
 * este módulo é o outro lado: aqui a gente LÊ em vez de renovar.
 *
 * ---------------------------------------------------------------------
 * ⚠️ POR QUE ISTO EXISTE, e não é organização
 *
 * O refresh token do ML é de USO ÚNICO. Enquanto os dois serviços renovam
 * as mesmas contas, um consome o refresh do outro — e o segundo só descobre
 * quando o access dele expira. Não é risco futuro: é corrida ativa hoje,
 * nas três empresas.
 *
 * ⚠️ b697 (14/11/2026) — A FRASE ACIMA ERA SUPOSIÇÃO, E A MEDIÇÃO A DESMENTIU. Conferidos os finais dos
 * client_id no Render dos dois serviços: nas três empresas, no ML e no Bling, cada serviço tem o SEU app. A
 * conta é a mesma, o app não — e refresh de apps diferentes não briga. Não há corrida hoje (contrato v16,
 * `risco_ativo.afeta` e `apps_por_servico`). O mecanismo continua verdadeiro e volta a valer no dia em que os
 * dois serviços usarem o MESMO client_id; a leitura do dono fica como está (`sombra`), e o corte pra `remoto`
 * deixou de ser obrigação: é simplificação, decisão do dono.
 *
 * Este módulo é o primeiro passo para matá-la. Ele NÃO desliga a renovação
 * local: ela continua como rede até confirmarmos um período de operação
 * normal. O corte vem depois, ML primeiro.
 *
 * ---------------------------------------------------------------------
 * O CONTRATO DE LEITURA (fechado com o dono em 08/09)
 *
 *   GET {MOVER}/interno/token/:empresa/:integracao
 *   Header: x-token-leitura: <ADMIN_TOKEN_LEITURA_KEY>
 *   → 200 { access, expira_em: null, versao }
 *
 *   404  a empresa não tem essa integração (GOOD/tiktok)
 *   501  integração ainda sem leitor (magalu, tiktok)
 *   502  falha de aquisição — re-pedir em instantes
 *   400  se mandar `?k=` (a querystring foi banida: credencial em URL fica
 *        em log de proxy e em URL copiada)
 *
 * ⚠️ `expira_em` vem `null` HONESTO: os managers do dono renovam por 401 e
 * não expõem o instante. Por isso o 401 é o sinal, não o relógio.
 *
 * ⚠️ CONCORRÊNCIA é problema do DONO: leituras simultâneas da mesma
 * (empresa, integração) compartilham uma aquisição lá dentro. Podemos
 * martelar a rota — o refresh de uso único continua único.
 */

const axios = require('axios');

const MOVER_URL = process.env.MOVER_PEDIDOS_URL
  || 'https://mover-pedidos-aguardando-x-atendido.onrender.com';
const CHAVE = process.env.ADMIN_TOKEN_LEITURA_KEY || '';

// ⚠️ CACHE: memória, por (empresa, integração). NUNCA em disco — token vivo
// não vai pra arquivo, e reinício tem que limpar.
const cache = new Map();

// ⚠️ TTL de 5 min E invalidação no 401 — OS DOIS. O TTL não substitui o
// 401: cachear 5 min e ignorar o 401 faria um token revogado sobreviver a
// janela inteira.
const TTL_MS = 5 * 60 * 1000;

const chaveCache = (empresa, integracao) => empresa + '/' + integracao;

// b696 - O DONO FORA DO AR NAO DERRUBA QUEM JA TEM O TOKEN DELE.
//
// ⚠️ O furo, achado antes do primeiro corte: passado o TTL, o leitor re-pede o token; se o Mover-Pedidos nao
// responde (deploy, reinicio, rede, timeout), a resposta era `indisponivel` — mesmo com o ultimo token dele
// ainda na memoria e ainda valido (o access vale horas; o TTL de 5 min e so a cadencia de re-pedir). Em
// `sombra` isso virava queda no token local; em `remoto` — onde nao existe rede local — virava CHAMADA
// FALHADA: cada deploy do Mover-Pedidos derrubaria o bipe do Devolucoes por alguns instantes.
//
// ✅ A regra: se o dono NAO RESPONDEU e eu ainda tenho o ultimo token que ele me deu, sigo com ele.
//   - so vale pra falha PASSAGEIRA: rede/timeout, 502, ou resposta que nem e do dono (pagina do proxy).
//     Resposta DO DONO dizendo que esta errado (config, chave, integracao inexistente) continua valendo — erro
//     de configuracao nao pode ficar escondido atras de um token velho;
//   - token RECUSADO pelo marketplace nao volta: o 401/403 apaga a entrada (`invalidar`), e ai nao ha velho;
//   - quem decide ate quando o token velho serve e o marketplace (401), nao um relogio — e o mesmo principio
//     do contrato ("o 401 e o sinal");
//   - enquanto o dono esta fora nao bato nele a cada chamada (o timeout e de 8 s, e quem espera e o
//     estoquista no bipe): depois de uma falha, sirvo o velho direto por alguns segundos antes de tentar de novo.
// Continua tudo em memoria: reinicio limpa, nada vai pra disco.
const ESPERA_DONO_FORA_MS = 30 * 1000;
const naoPerguntarAte = new Map();
const tokenVelhoServe = (guardado) => !!(guardado && !guardado.definitivo && guardado.access);

/**
 * b257 - O QUE FAZER, dada a política do eixo e o motivo do leitor.
 *
 * Substitui o `lerToken` cru: em vez de "veio null, use o local", cada
 * combinação tem uma decisão explícita.
 *
 * @returns {{usar: 'remoto'|'local'|'falhar', access, motivo, estado}}
 */
async function resolverToken(empresa, integracao) {
  const politica = politicaDe(empresa, integracao);

  // ⚠️ `bloqueado` nao chama nada: configuracao invalida nao pode disparar
  // chamada destrutiva enquanto ninguem olha.
  if (politica === 'bloqueado') {
    return { usar: 'falhar', access: null, politica, estado: 'bloqueado',
             motivo: 'eixo BLOQUEADO por configuracao — nenhuma chamada sai' };
  }

  if (politica === 'local') {
    anotar(empresa, integracao, 'fonte', 'local');
    return { usar: 'local', access: null, politica, estado: 'local',
             motivo: 'politica local: nem consulto o dono' };
  }

  const r = await lerTokenDetalhado(empresa, integracao);

  if (r.estado === 'ok') {
    // ⚠️ separo `remoto` de `cache`: os dois "funcionaram", mas so o
    // primeiro prova que a rota do dono respondeu AGORA.
    // b696: e um terceiro caso — o dono NAO respondeu e o ultimo token dele serviu (`velho`). Conta a parte:
    // nao e queda no local (a chamada saiu com token do dono), mas tambem nao prova que o dono esta no ar.
    anotar(empresa, integracao, 'fonte', r.velho ? 'velho' : (r.do_cache ? 'cache' : 'remoto'));
    return { usar: 'remoto', access: r.access, politica, estado: 'ok',
             versao: r.versao, do_cache: !!r.do_cache, velho: !!r.velho };
  }

  // ⚠️ EM `remoto` NAO EXISTE REDE. Cair no token local aqui seria
  // ressuscitar em silencio o renovador que a gente acabou de desligar — e
  // reabrir a corrida do refresh de uso unico sem ninguem perceber.
  if (politica === 'remoto') {
    anotar(empresa, integracao, 'fonte', 'falhou');
    return { usar: 'falhar', access: null, politica, estado: r.estado,
             motivo: `sem token do dono (${r.estado}) e a politica e REMOTO: `
               + 'falho explicito em vez de renovar escondido' };
  }

  // ⚠️ sombra caindo no local E O SINAL QUE DECIDE O CORTE. Se este
  // contador nao zerar, cortar transformaria cada uma dessas em falha.
  anotar(empresa, integracao, 'fonte', 'local');
  return { usar: 'local', access: null, politica, estado: r.estado,
           motivo: `sombra: dono devolveu ${r.estado}, uso a rede local` };
}

/** Compatível com quem já usa: devolve só o access, ou null. */
async function lerToken(empresa, integracao) {
  const r = await resolverToken(empresa, integracao);
  return r.usar === 'remoto' ? r.access : null;
}

/** Esquece o token guardado — chamar no primeiro 401 do marketplace. */
function invalidar(empresa, integracao) {
  cache.delete(chaveCache(empresa, integracao));
}

/**
 * Devolve o access token vigente, ou null se não der para ler.
 *
 * ⚠️ NUNCA LANÇA. Quem chama tem a renovação local como rede: se este
 * módulo falhar, o sistema continua com o token de sempre. Derrubar a
 * bipagem porque o outro serviço está fora seria trocar um problema
 * invisível por um visível.
 */
// b257 - ⚠️ O RETORNO E TIPADO. `null` misturava 6 situacoes que pedem
// coisas diferentes depois do corte:
//   ok               tem token
//   ausente          404: a empresa nao tem essa integracao
//   nao_implementado 501: o dono ainda nao tem leitor pra ela
//   indisponivel     502/timeout/DNS: passageiro, re-pedir
//   nao_configurado  falta chave aqui
//   config_invalida  503/404/400: erro de configuracao, retry nao ajuda
//
// Quem chama decide pela POLITICA + o motivo, nao por "veio null".
const R = (estado, access, extra) => ({ estado, access: access || null, ...(extra || {}) });

async function lerTokenDetalhado(empresa, integracao) {
  // b259.4 (Codex, P2) - ⚠️ A ANOTACAO ACONTECE NO PONTO UNICO DE SAIDA.
  //
  // Eu vinha anotando saida por saida e ESQUECI TRES (`nao_configurado`,
  // e os `ausente`/`nao_implementado` vindos do cache). O Codex apontou
  // duas vezes a mesma classe — e ia continuar apontando, porque cada
  // saida nova que eu escrevesse nasceria sem anotacao.
  //
  // Envolvo a funcao: ela devolve o resultado, e o embrulho anota. Saida
  // nova entra coberta por construcao, sem eu precisar lembrar.
  const t0 = Date.now();
  const r = await lerTokenBruto(empresa, integracao);
  const m = eixoMetrica(empresa, integracao);
  const doCache = r.estado === 'ok' && r.do_cache;
  const velho = doCache && r.velho;   // b696: o dono nao respondeu e o ultimo token dele serviu

  anotar(empresa, integracao, 'estado', velho ? 'ok_velho' : (doCache ? 'ok_cache' : r.estado));

  // ⚠️ b259.5 (Codex, P2): SO O SUCESSO REMOTO carimba `ultimo_sucesso`.
  //
  // O cache carimbava tambem — entao, com o dono FORA e o cache quente, o
  // /health mostraria "sucesso ha 3 segundos" enquanto ninguem falava com
  // ele ha 5 minutos. Isso destruiria a separacao remoto/cache que eu
  // acabei de criar: o campo mais confiavel do painel viraria o mais
  // enganoso.
  if (r.estado === 'ok' && !doCache) {
    m.ultimo_sucesso = new Date().toISOString();
    anotar(empresa, integracao, 'latencia', Date.now() - t0);
  } else if (velho) {
    // b696: nem `ultimo_sucesso` (o dono NAO respondeu) nem `ultimo_do_cache` (nao e cache fresco). E quando a
    // falha aconteceu NESTA chamada, ela fica carimbada como falha do dono — servir o velho nao a apaga.
    m.ultimo_velho = new Date().toISOString();
    if (r.dono_falhou_agora) { m.ultima_falha = m.ultimo_velho; anotar(empresa, integracao, 'latencia', Date.now() - t0); }
  } else if (doCache) {
    m.ultimo_do_cache = new Date().toISOString();   // separado, e honesto
  }

  // ⚠️ E `ausente`/`nao_implementado` NAO SAO FALHA — achei auditando a
  // funcao inteira, nao veio de apontamento.
  //
  // 404 = a empresa nao tem essa integracao (GOOD/tiktok e o caso real);
  // 501 = o dono ainda nao tem leitor. Os dois sao resposta CORRETA e
  // definitiva. Carimbar como falha deixaria o painel parecendo degradado
  // pra sempre num eixo que nunca vai existir — e ai ninguem olha mais.
  const ehFalhaDeVerdade = !['ok', 'ausente', 'nao_implementado'].includes(r.estado);
  if (ehFalhaDeVerdade) {
    m.ultima_falha = new Date().toISOString();
    // a latencia da falha importa MAIS que a do sucesso: dono lento e o
    // sintoma que antecede o timeout
    anotar(empresa, integracao, 'latencia', Date.now() - t0);
  }
  return r;
}

async function lerTokenBruto(empresa, integracao) {
  if (!CHAVE) return R('nao_configurado');

  const k = chaveCache(empresa, integracao);
  const guardado = cache.get(k);
  if (guardado && (Date.now() - guardado.em) < TTL_MS) {
    if (guardado.definitivo) {
      return R(guardado.estado || 'ausente');
    }
    return R('ok', guardado.access, { do_cache: true, versao: guardado.versao });
  }

  // b696: o dono falhou ha instantes e o ultimo token dele ainda esta aqui -> sirvo sem bater nele de novo
  if (tokenVelhoServe(guardado) && Date.now() < (naoPerguntarAte.get(k) || 0)) {
    return R('ok', guardado.access, { do_cache: true, velho: true, versao: guardado.versao });
  }
  // b696: a saida de toda falha PASSAGEIRA do dono — o ultimo token dele, se houver; senao, o `indisponivel` de sempre
  // ⚠️ le o cache DE NOVO, na hora da falha: enquanto eu esperava o dono (ate 8 s), outra chamada pode ter
  // levado 401 com este mesmo token e apagado a entrada — e token recusado nao volta.
  const donoNaoRespondeu = (extra) => {
    const atual = cache.get(k);
    if (!tokenVelhoServe(atual)) return R('indisponivel', null, extra);
    naoPerguntarAte.set(k, Date.now() + ESPERA_DONO_FORA_MS);
    return R('ok', atual.access, { do_cache: true, velho: true, dono_falhou_agora: true, versao: atual.versao, falha: extra });
  };

  const t0 = Date.now();
  try {
    const r = await axios.get(
      `${MOVER_URL}/interno/token/${encodeURIComponent(empresa)}/${encodeURIComponent(integracao)}`,
      {
        headers: { 'x-token-leitura': CHAVE },
        timeout: 8000,
        validateStatus: () => true,
      },
    );

    if (r.status === 200 && r.data && r.data.access) {
      cache.set(k, { access: r.data.access, em: Date.now(), versao: r.data.versao });
      // 17/12/2026: o token LIDO do dono (o Mover) nunca passa pelo ambiente — entra aqui na rede da saida
      // (lib/saida-sem-segredo), pra nao sair em resposta nem em log deste servico
      try { require('./saida-sem-segredo').registrar(r.data.access, 'token lido do dono (' + k + ')'); } catch (e) { /* a rede nao impede a leitura */ }
      naoPerguntarAte.delete(k);
      anotar(empresa, integracao, 'latencia', Date.now() - t0);
      return R('ok', r.data.access, { versao: r.data.versao });
    }

    // b696 - ⚠️ RESPOSTA QUE NEM E DO DONO. A rota do Mover-Pedidos sempre responde JSON (`{ ok:false, erro }`).
    // Corpo em TEXTO (a pagina de 502/503 do proxy enquanto o servico reinicia) e "o dono nao respondeu" —
    // e nao pode cair nos ramos abaixo, que leem o status como se fosse palavra dele: um 503 do proxy virava
    // `config_invalida` ("o dono esta sem chave") e um 404 do proxy virava "integracao inexistente" POR 5 MIN.
    if (typeof r.data === 'string') {
      console.warn(`[token-leitor] ${k}: HTTP ${r.status} sem corpo do dono (proxy/reinicio)`);
      return donoNaoRespondeu({ status: r.status, passageiro: true });
    }

    // 404 = a empresa não tem a integração; 501 = ainda sem leitor lá.
    // Os dois são resposta CORRETA, não erro — e não vale re-pedir.
    // b257 - ⚠️ ERRO DE CONFIGURACAO. 503 = o dono sem chave configurada;
    // 400 = conta invalida ou credencial na URL. Retry nao ajuda em nenhum
    // — e o pior e que, misturados com `indisponivel`, uma configuracao
    // quebrada parece "o dono esta fora hoje" e ninguem investiga.
    // ⚠️ este modulo NAO tem circuito (aquilo e do `ritmo-porteiro`). Eu
    // copiei a linha de la e ela lancou `CIRCUITO_MS is not defined` — o
    // erro caia no catch generico e virava `indisponivel`, escondendo
    // justamente o caso que este bloco veio distinguir. So o teste pegou.
    if (r.status === 503 || r.status === 400) {
      console.warn(`[token-leitor] ${k}: HTTP ${r.status} — CONFIGURACAO, nao indisponibilidade`);
      return R('config_invalida', null, { status: r.status });
    }

    if (r.status === 404 || r.status === 501) {
      // ⚠️ 404/501 sao cacheados como definitivos — mas guardo QUAL, senao
      // "empresa nao tem essa integracao" e "o dono ainda nao implementou"
      // viram a mesma coisa, e config errada parece operacao normal.
      const estado = r.status === 404 ? 'ausente' : 'nao_implementado';
      cache.set(k, { access: null, em: Date.now(), definitivo: true, estado });
      return R(estado, null, { status: r.status });
    }

    // 502 = falha de aquisição no dono. A renovação segue em background lá,
    // então re-pedir em instantes funciona. NÃO cacheio o vazio: cachear
    // uma falha passageira por 5 min é transformar um soluço em apagão.
    if (r.status === 502) {
      console.warn(`[token-leitor] ${k}: dono nao conseguiu adquirir agora (502)`);
      return donoNaoRespondeu({ status: 502, passageiro: true });
    }

    // b259.3 (Codex, P2): resposta FORA do conjunto tratado tambem conta.
    // Com `validateStatus: () => true`, um 418/302/qualquer coisa vinha
    // parar aqui e saia sem anotar nada — o dono podendo responder lixo
    // sem aparecer em `estados`.
    console.warn(`[token-leitor] ${k}: resposta inesperada ${r.status}`);
    // b696: erro INTERNO do dono (5xx em JSON) e passageiro como o 502 — o ultimo token cobre. 4xx nao: e o dono
    // dizendo que o pedido esta errado (chave de leitura invalida = 401), e isso tem que aparecer.
    if (r.status >= 500) return donoNaoRespondeu({ status: r.status, passageiro: true });
    return R('indisponivel', null, { status: r.status });
  } catch (e) {
    // rede fora, timeout, DNS... a rede local cobre
    // b259.2 (Codex, P2): timeout/DNS/conexao TAMBEM contam. Sem isto, o
    // dono fora do ar por rede nao aparecia em `estados` — so como
    // `fonte.local`, sem dizer por que.
    console.warn(`[token-leitor] ${k}: ${e.message}`);
    return donoNaoRespondeu({ erro: e.message, passageiro: true });
  }
}

/** Estado do cache, sem expor token. Para o /health. */
// b255 (Codex, P0) - ⚠️ QUEM REALMENTE LE DO DONO, HOJE.
//
// O parecer pegou uma coisa que o /health verde escondia: o leitor so esta
// no caminho da GOOD (`lib/bling.js` e `lib/ml.js`). A AMB usa
// `lib-AMB/bling-AMB.js` e `ml-AMB.js`, que continuam renovando LOCALMENTE
// — e a Girassol nem esta ativa aqui.
//
// Ou seja: o corte NAO e uma chave unica do servico. E por (empresa,
// integracao), e o /health precisa dizer isso, senao alguem le "ligado:
// true" e corta a AMB achando que ela le do dono.
// b257 (Codex, P0) - A POLITICA POR EIXO, e o que cada estado permite.
//
// "Desligar a renovacao" nao pode ser apagar env var nem torcer pra ninguem
// chamar uma rota: ha renovacao por 401, batimento preventivo e rota
// administrativa de renovacao forcada. Sem estado explicito, o corte e
// invisivel e irreversivel na hora errada.
//
//   local      comportamento antigo: nem chama o dono
//   sombra     LE o dono e mede, mas pode recuperar no local  <- hoje
//   remoto     nunca usa nem agenda refresh local
//   bloqueado  configuracao invalida: nao faz chamada destrutiva
//
// ⚠️ A politica vem de env var, entao o corte e REVERSIVEL sem deploy —
// que e o que ele precisa, porque nao usa terminal.
//
// ⚠️ E ROLLBACK PRA `local` NAO E REDE CONFIAVEL: o refresh que esta no
// ambiente pode ja ter sido consumido pelo dono. Voltar exige um refresh
// sabidamente vigente, nao o valor velho que sobrou la.
const POLITICA_PADRAO = 'sombra';

const POLITICAS_VALIDAS = ['local', 'sombra', 'remoto', 'bloqueado'];

function politicaDe(empresa, integracao) {
  const chaveEnv = 'TOKEN_POLITICA_' + String(empresa).toUpperCase() + '_' + String(integracao).toUpperCase();
  const cru = process.env[chaveEnv] || process.env.TOKEN_POLITICA_PADRAO;

  // nada configurado: o padrao da casa
  if (cru == null || String(cru).trim() === '') return POLITICA_PADRAO;

  const bruta = String(cru).trim().toLowerCase();
  if (POLITICAS_VALIDAS.includes(bruta)) return bruta;

  // b258 (Codex, P1) - ⚠️ VALOR INVALIDO FALHA FECHADO, nao em `sombra`.
  //
  // Eu caia em `sombra` achando que era o "padrao seguro". Nao e: `sombra`
  // permite fallback local E renovacao local. Entao um eixo que estava em
  // `remoto` e ganhou um typo (`remotto`, espaco a mais) voltaria a
  // renovar localmente EM SILENCIO — reabrindo a corrida do refresh de uso
  // unico exatamente onde a gente acabou de fecha-la.
  //
  // `bloqueado` para as chamadas e aparece na hora. Barulhento e o certo:
  // um typo tem que doer, nao passar despercebido.
  console.error(`[token-leitor] ⚠️ ${chaveEnv}="${cru}" NAO e politica valida `
    + `(${POLITICAS_VALIDAS.join('|')}) — assumindo BLOQUEADO por seguranca`);
  return 'bloqueado';
}

// b689 - OS EIXOS SAEM DO QUE ESTA MONTADO, nao de uma tabela escrita a mao.
//
// ⚠️ O /health MENTIA (dono, 12/11, ensaio do freio da AMB): dizia
//   'ambtotal/*': 'renova LOCAL (nao ligado ao dono)'  e  'girassol/*': 'empresa nao ativa neste servico'
// enquanto a telemetria, no MESMO json, mostrava `girassol/ml` lendo do dono 280 vezes. A tabela era de
// setembro (b257): a Girassol entrou em 30/09 e, desde a b424, os modulos da fabrica (lib-AMB/ml-AMB.js e
// lib-AMB/bling-AMB.js) consultam este leitor e honram a politica POR EMPRESA. Quem mexeu na fiacao nao
// mexeu no inventario — "duas fontes da mesma verdade, uma delas envelhece", como este arquivo ja dizia.
//
// ✅ Agora o inventario e DERIVADO: as empresas vem do que o boot montou (lib/montagem-empresas — a mesma
// lista do `montagem_empresas` do /health), e o texto de cada eixo vem da politica EFETIVA. Empresa
// desativada por env aparece como desativada, nao com a politica de quando rodava.
// `test/health-eixos-de-verdade` prova a fiacao que o texto afirma: se alguem tirar o leitor de um modulo
// da fabrica, o teste cai e o texto tem que mudar junto.
const INTEGRACOES_DO_LEITOR = ['bling', 'ml'];
const TEXTO_DA_POLITICA = {
  local: 'renova LOCAL (politica local: nem consulta o dono)',
  sombra: 'le do dono; se o dono falhar, usa a rede local (sombra)',
  remoto: 'le do dono, SEM rede local (remoto)',
  bloqueado: 'BLOQUEADO por configuracao — nenhuma chamada sai',
};

/** As empresas deste servico: [{chave, estado}] — `estado` null quando a lib roda fora do servidor. */
function empresasDoServico() {
  // 1o: o que o boot montou DE VERDADE (inclui a hospedeira e quem foi desativada por env)
  try {
    const montadas = require('./montagem-empresas').diagnostico();
    if (Array.isArray(montadas) && montadas.length) return montadas.map(({ chave, estado }) => ({ chave, estado }));
  } catch (e) { /* cai no registro */ }
  // 2o: fora do servidor (teste, script) nao ha montagem — vale o registro, sem estado
  try {
    return Object.keys(require('./empresas').EMPRESAS || {}).map((chave) => ({ chave, estado: null }));
  } catch (e) { return null; }
}

/** `eixos` do /health: por empresa montada x integracao, o que o codigo FAZ com o token. */
function eixosDeVerdade() {
  const empresas = empresasDoServico();
  if (!empresas || !empresas.length) return { _erro: 'nao consegui listar as empresas deste servico' };
  const saida = {};
  for (const { chave, estado } of empresas) {
    for (const integ of INTEGRACOES_DO_LEITOR) {
      saida[chave + '/' + integ] = (estado && estado !== 'montada')
        ? `empresa ${estado} neste servico — nenhuma chamada sai dela`
        : TEXTO_DA_POLITICA[politicaDe(chave, integ)];
    }
  }
  return saida;
}

/** `politica` do /health: a politica efetiva de CADA eixo (todas as empresas honram — ver acima). */
function politicasDeVerdade() {
  const saida = {};
  for (const { chave } of (empresasDoServico() || [])) {
    for (const integ of INTEGRACOES_DO_LEITOR) saida[chave + '/' + integ] = politicaDe(chave, integ);
  }
  return saida;
}

// b259 - TELEMETRIA POR EIXO.
//
// ⚠️ O parecer foi direto: "o /health atual e inventario instantaneo, nao
// evidencia operacional". Ele diz o que ESTA configurado; nao diz se
// funcionou nas ultimas horas.
//
// E o criterio de saida da sombra depende disso: "nenhum uso inesperado de
// fallback local" nao da pra afirmar olhando um retrato. Precisa de contagem.
//
// ⚠️ MEMORIA SO, e o reinicio zera — de proposito. Persistir numero de
// operacao nao vale o risco de escrever em disco no caminho quente, e o
// contador de horas ja responde a pergunta ("esta caindo no local?").
// O `desde` diz de quando e a conta, pra ninguem ler 0 como "tudo bem"
// logo apos um deploy.
const metricas = {};
const DESDE = new Date().toISOString();

function eixoMetrica(empresa, integracao) {
  const k = empresa + '/' + integracao;
  if (!metricas[k]) {
    metricas[k] = {
      // ⚠️ A FONTE E O NUMERO QUE IMPORTA. Em `sombra`, `local > 0` diz
      // que o dono nao entregou — e e o que decide se pode cortar.
      // b696: `velho` = o dono nao respondeu e o ultimo token dele serviu (nao e queda no local).
      fonte: { remoto: 0, cache: 0, velho: 0, local: 0, falhou: 0 },
      estados: {},              // ok, ausente, indisponivel, config_invalida...
      invalidacoes: { por_401: 0, por_403: 0, outras: 0 },
      // b329 (Codex, P2) - ⚠️ O RETRY E GUARDADO POR STATUS DE ORIGEM.
      //
      // Um total agregado (`{ ok, falhou }`) nao diz QUAL invalidacao aquele
      // retry resolveu. Com 401 e 403 acumulando no mesmo eixo ao longo do
      // tempo, um 401 respondido nao "quita" um 403 pendente nem vice-versa
      // — mas o total agregado deixava os dois se cobrirem, e o saldo por
      // status (usado pra distinguir token vencido de permissao) ficava
      // errado sempre que os dois status coexistissem na mesma janela.
      retry_apos_invalidar: {
        por_401: { ok: 0, falhou: 0 },
        por_403: { ok: 0, falhou: 0 },
        outras: { ok: 0, falhou: 0 },
      },
      // b694 - a recusa do marketplace e o aceite que a explica (ver `anotarAceite`)
      recusas: { aceites: 0, sem_aceite_depois: 0, explicadas: 0, ultima_recusa: null, ultima_explicacao: null },
      latencia_ms: { ultima: null, pior: 0 },
      ultimo_sucesso: null,
      ultima_falha: null,
    };
  }
  return metricas[k];
}

function anotar(empresa, integracao, campo, valor) {
  const m = eixoMetrica(empresa, integracao);
  if (campo === 'fonte') m.fonte[valor] = (m.fonte[valor] || 0) + 1;
  else if (campo === 'estado') m.estados[valor] = (m.estados[valor] || 0) + 1;
  else if (campo === 'latencia') {
    m.latencia_ms.ultima = valor;
    if (valor > m.latencia_ms.pior) m.latencia_ms.pior = valor;
  }
}

// b694 - RECUSA EXPLICADA x RECUSA EM ABERTO.
//
// ⚠️ O dado (/health de 14/11): `girassol/ml: pronto=false — retry falhou 4x (401: 3, 429: 1)`. Sao reclamacoes
// cujo `/returns` o ML nega ao vendedor POR REGRA (ml-returns-AMB, licao 4): acontece a cada montagem do indice,
// pra sempre. E `good/ml` ficava "nao pronto" por 403 de politica numa rota so. O veredito reprovava o eixo por
// QUALQUER recusa desde o boot — entao esses dois eixos nunca ficariam prontos, por um motivo que nao e token.
//
// O que separa as duas coisas e o que o marketplace responde DEPOIS da recusa:
//   - uma chamada ENVIADA DEPOIS da recusa foi ACEITA (2xx) com o token do dono  -> a recusa esta EXPLICADA:
//     ou era da rota (regra/permissao: o mesmo token serve noutra chamada), ou o token tinha vencido e a
//     releitura do dono trouxe um que funciona. Nos dois casos o caminho do dono esta saudavel;
//   - nenhum aceite depois                                                        -> EM ABERTO: nao sei. E o
//     que um token morto do dono produz (tudo recusado, nada aceito). Bloqueia o veredito.
// E o criterio do proprio contrato (`_excecao_rota_restrita`): "token vencido daria erro em TODAS as rotas".
//
// ⚠️ "Depois" e por ORDEM, nao por relogio: `marcarEnvio()` da um numero crescente na hora em que a chamada sai
// (logo antes do axios, com o token ja resolvido), a recusa guarda o dela, e so explica o aceite cujo envio veio
// depois da ULTIMA recusa do eixo. Uma resposta 2xx que ja estava a caminho quando a recusa chegou nao prova
// nada sobre o que veio depois dela.
//
// ⚠️ QUEM AVISA E O `fazer()` DE CADA CLIENTE, EM TODA TENTATIVA — a primeira, o retry, a repeticao do 429
// (Codex, #566). A primeira versao contava a recusa no `anotarInvalidacao`, que so roda na PRIMEIRA tentativa: um
// retry recusado depois de um aceite alheio deixava o eixo "pronto" com a ultima resposta sendo uma recusa.
// Contando onde a chamada sai, nao existe tentativa que escape.
//
// Premissa: uma chamada 2xx foi AUTENTICADA. Vale pras rotas que este servico chama: orders, packs, shipments,
// claims/returns, users/me, items e stock/fulfillment no ML (em 14/11 o ML negou `/items` a um token VIVO sem a
// permissao do app — ou seja, confere o token tambem ali), e no Bling v3 nao ha rota sem token.
//
// ⚠️ So entra na conta tentativa feita com o token DO DONO — recusa e aceite. Token LOCAL recusado (dono fora
// do ar em `sombra`, ou politica `local`) e assunto da renovacao local, e aceite com token local nao explica
// nada: o que se quer provar e que o token QUE O DONO ENTREGA funciona.
let ordemDosEnvios = 0;
const ordemDaUltimaRecusa = {};
function marcarEnvio() { return ++ordemDosEnvios; }

/** Chamada pelos clientes quando o marketplace recusa o token. */
function anotarInvalidacao(empresa, integracao, status) {
  const m = eixoMetrica(empresa, integracao);
  if (status === 401) m.invalidacoes.por_401++;
  else if (status === 403) m.invalidacoes.por_403++;
  else m.invalidacoes.outras++;
}

/**
 * b694 - Chamada pelo `fazer()` dos clientes quando uma tentativa feita com o token DO DONO volta com erro.
 * So 401 e 403 sao recusa do token; 404, 429, 5xx e falha de rede nao dizem nada sobre ele e sao ignorados.
 */
function anotarRecusa(empresa, integracao, status) {
  if (status !== 401 && status !== 403) return;
  const r = eixoMetrica(empresa, integracao).recusas;
  r.sem_aceite_depois++;
  r.ultima_recusa = new Date().toISOString();
  ordemDaUltimaRecusa[empresa + '/' + integracao] = ++ordemDosEnvios;
}

/**
 * b694 - Chamada pelo `fazer()` dos clientes quando o marketplace ACEITA (2xx) uma tentativa feita com o token
 * DO DONO. `envio` e o numero que `marcarEnvio()` deu logo antes da chamada sair. Sem ele (ou com lixo) nada e
 * explicado.
 */
function anotarAceite(empresa, integracao, envio) {
  const r = eixoMetrica(empresa, integracao).recusas;
  r.aceites++;
  if (r.sem_aceite_depois === 0) return;
  if (!Number.isInteger(envio) || envio <= (ordemDaUltimaRecusa[empresa + '/' + integracao] || 0)) return;
  r.explicadas += r.sem_aceite_depois;
  r.sem_aceite_depois = 0;
  r.ultima_explicacao = new Date().toISOString();
}

/**
 * Chamada depois do retry que se seguiu a uma invalidacao.
 * `status` e o status QUE GEROU a invalidacao (401/403/outro) — precisa ser
 * o mesmo que foi passado a `anotarInvalidacao` na mesma chamada, senao o
 * saldo por status em `vereditoDeCorte` atribui o retry ao status errado.
 */
// b691 - O RETRY QUE FALHOU DIZ COM QUE STATUS FALHOU.
//
// ⚠️ O /health de 14/11 dizia `girassol/ml: retry falhou 2x` — e nao dava pra saber o que isso queria
// dizer. "Falhou" juntava duas coisas opostas:
//   - o marketplace recusou o token DE NOVO (401/403)  -> a releitura nao resolveu: e problema de token;
//   - o token foi ACEITO e a chamada falhou por outro motivo (404 de pedido que nao existe, 5xx, rede)
//     -> a releitura funcionou; nao ha nada de errado com o eixo.
// O veredito de corte reprovava o eixo nos dois casos, sem dizer qual. Agora o status do retry fica
// guardado (`falhou_com`) e aparece no motivo. `statusDoRetry` e o status HTTP da SEGUNDA chamada;
// sem resposta (rede, prazo, dono fora) vira `sem_resposta`; chamador antigo que nao informa vira
// `nao_informado`. A contagem `ok`/`falhou` nao muda — so ganha o detalhe.
function anotarRetry(empresa, integracao, deuCerto, status, statusDoRetry) {
  const m = eixoMetrica(empresa, integracao);
  const grupo = status === 401 ? m.retry_apos_invalidar.por_401
    : status === 403 ? m.retry_apos_invalidar.por_403
    : m.retry_apos_invalidar.outras;
  if (deuCerto) { grupo.ok++; return; }
  grupo.falhou++;
  const chave = arguments.length < 5 ? 'nao_informado'
    : (Number.isInteger(statusDoRetry) && statusDoRetry > 0) ? String(statusDoRetry) : 'sem_resposta';
  grupo.falhou_com = grupo.falhou_com || {};
  grupo.falhou_com[chave] = (grupo.falhou_com[chave] || 0) + 1;
}

/** "401: 2, 404: 1" — com que status os retries falharam (junta os tres grupos). */
function detalheDosRetriesFalhos(m) {
  const soma = {};
  for (const g of [m.retry_apos_invalidar.por_401, m.retry_apos_invalidar.por_403, m.retry_apos_invalidar.outras]) {
    for (const [k, n] of Object.entries(g.falhou_com || {})) soma[k] = (soma[k] || 0) + n;
  }
  return Object.entries(soma).map(([k, n]) => `${k}: ${n}`).join(', ');
}

// b258 - os modulos registram aqui quantas renovacoes locais recusaram.
const recusasPorEixo = {};
function registrarRecusa(empresa, integracao) {
  const k = empresa + '/' + integracao;
  recusasPorEixo[k] = (recusasPorEixo[k] || 0) + 1;
}
function contadorRecusas() { return { ...recusasPorEixo }; }

/**
 * b259 - ⚠️ O VEREDITO, calculado dos numeros.
 *
 * O parecer avisou: "'cache tem dois itens' nao satisfaz nenhum criterio".
 * Entao em vez de deixar o dono (ou eu, daqui a um mes) interpretar
 * contadores, digo direto se o eixo esta pronto — e POR QUE nao, quando
 * nao esta.
 */
// b690 - O VEREDITO E DE TODO EIXO MONTADO, nao so da GOOD.
//
// A lista era fixa (`good/bling`, `good/ml`) do tempo em que so a GOOD consultava este leitor. Desde a b424
// a fabrica consulta, e desde a b690 anota o resultado do retry — a evidencia existe, faltava o veredito.
// E e justamente a fabrica que fica depois da fusao GOOD->Girassol. Empresa desativada por env nao entra:
// nao ha o que cortar em quem nao roda.
function eixosDoVeredito() {
  const empresas = empresasDoServico();
  if (!empresas || !empresas.length) return ['good/bling', 'good/ml'];
  const eixos = [];
  for (const { chave, estado } of empresas) {
    if (estado && estado !== 'montada') continue;
    for (const integ of INTEGRACOES_DO_LEITOR) eixos.push(chave + '/' + integ);
  }
  return eixos;
}

/**
 * b694 - As duas linhas que o veredito sempre deu sobre recusas: "retry falhou Nx (status ...)" e
 * "N invalidacao(oes) sem retry conhecido ...". Sairam do corpo do veredito porque agora servem aos dois
 * ramos (`sombra` e `remoto`) e a dois usos: motivo do bloqueio (recusa em aberto) e nota (ja explicada).
 * O texto e as contas sao os mesmos de antes.
 */
function historiaDasRecusas(m) {
  const linhas = [];
  const retryPor401 = m.retry_apos_invalidar.por_401;
  const retryPor403 = m.retry_apos_invalidar.por_403;
  const retryOutras = m.retry_apos_invalidar.outras;
  const retryFalhouTotal = retryPor401.falhou + retryPor403.falhou + retryOutras.falhou;
  if (retryFalhouTotal > 0) {
    const com = detalheDosRetriesFalhos(m);
    // b691: o status diz se foi o token (401/403 de novo) ou a chamada (404, 5xx, rede)
    linhas.push(`retry falhou ${retryFalhouTotal}x` + (com ? ` (status do retry — ${com})` : ''));
  }

  // ⚠️ b259.3 (Codex, P1): INVALIDACAO SEM RETRY CONHECIDO TAMBEM BLOQUEIA.
  //
  // As chamadas `semRetentativa` (detalhe de produto, em volume) tomam
  // 401, invalidam o cache e SAEM — sem retry, entao sem resultado
  // registrado. Eu ignorava `invalidacoes` no veredito, e o eixo aparecia
  // pronto mesmo levando 401 o dia todo por esse caminho.
  // (b694: bloqueia enquanto a recusa esta EM ABERTO — sem aceite depois dela; com aceite, vira nota.)
  const invTotal = m.invalidacoes.por_401 + m.invalidacoes.por_403 + m.invalidacoes.outras;
  const retryPor401Total = retryPor401.ok + retryPor401.falhou;
  const retryPor403Total = retryPor403.ok + retryPor403.falhou;
  const retryOutrasTotal = retryOutras.ok + retryOutras.falhou;
  const retryTotal = retryPor401Total + retryPor403Total + retryOutrasTotal;
  if (invTotal > retryTotal) {
    // ⚠️ b329 - DIZ SE O SALDO E POR 401 OU POR 403: a conduta muda.
    //
    // O contrato v7 diz que o ML responde 403 com TOKEN VENCIDO; a v10
    // refinou: 403 de ROTA RESTRITA AO DONO DO RECURSO nao indica token,
    // e renovar nao cura (o /health ja expoe `ml_403` com essa nota).
    //
    // 📌 Os dois chegam aqui como "invalidacao sem retry" e o dono nao
    // distingue — mas so UM tem conserto pelo token. Sem isso, um eixo
    // pode ficar bloqueado pra sempre por 403 de permissao.
    //
    // ⚠️ NAO afrouxo o veredito: o bloqueio continua. So digo QUAL e o
    // saldo, pra decisao ser informada em vez de adivinhada.
    // (b694: o "bloqueado pra sempre" acima ganhou saida com PROVA — o aceite depois da recusa, `anotarAceite`.)
    //
    // b329.1 (Codex, P2) - ⚠️ O SALDO E POR STATUS, NAO O TOTAL BRUTO.
    //
    // Comparar `por_403 > 0 && por_401 === 0` usava os contadores CRUS,
    // acumulados desde `DESDE`. Um 401 respondido com sucesso ainda
    // deixava `por_401` > 0 pro resto da janela — entao um 403 pendente
    // de verdade nunca era classificado como "so 403" se algum 401
    // qualquer, ja resolvido, tivesse acontecido antes. E o inverso
    // tambem: retries de 403 cobriam `invTotal - retryTotal` sem provar
    // que o 401 pendente estava coberto. O saldo certo e por status: o
    // que sobrou DEPOIS de tirar o retry daquele mesmo status.
    const saldo401 = m.invalidacoes.por_401 - retryPor401Total;
    const saldo403 = m.invalidacoes.por_403 - retryPor403Total;
    const saldoOutras = m.invalidacoes.outras - retryOutrasTotal;
    const so403 = saldo403 > 0 && saldo401 === 0 && saldoOutras === 0;
    linhas.push(`${invTotal - retryTotal} invalidacao(oes) sem retry conhecido `
      + '(o caminho semRetentativa sai sem repetir)'
      + (so403
        ? ' — ⚠️ TODAS por 403: pode ser rota restrita ao dono do recurso, '
          + 'que renovacao NAO cura (ver `ml_403` no /health)'
        : ` — por_401=${saldo401}, por_403=${saldo403}, outras=${saldoOutras}`));
  }
  return linhas;
}

/** "ha 40s" / "ha 3 min" a partir de um ISO; sem data, "sem horario". */
function haQuanto(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return 'sem horario';
  const seg = Math.max(0, Math.round((Date.now() - t) / 1000));
  return seg < 90 ? `ha ${seg}s` : `ha ${Math.round(seg / 60)} min`;
}

function vereditoDeCorte() {
  const saida = {};
  for (const eixo of eixosDoVeredito()) {
    const m = metricas[eixo];
    const [emp, integ] = eixo.split('/');
    const pol = politicaDe(emp, integ);

    if (!m) { saida[eixo] = { pronto: false, por_que: 'sem trafego medido ainda' }; continue; }
    // b259.2 (Codex, P1) - ⚠️ `remoto` NAO E AUTOMATICAMENTE "PRONTO".
    //
    // Eu devolvia "ja cortado" e parava. Mas se o dono nao entrega, o eixo
    // acumula `fonte.falhou` — e o painel diria PRONTO enquanto as
    // chamadas morrem. Um eixo cortado que esta falhando e o pior caso, e
    // era o que menos aparecia.
    //
    // b694 - ⚠️ E `falhou` NAO E O UNICO JEITO DE UM EIXO CORTADO ESTAR MAL. Ele so conta "o dono nao entregou
    // token". Se o dono entrega um token que o marketplace RECUSA, `falhou` fica em zero e o painel dizia
    // "cortado e funcionando" com toda chamada voltando 401. Recusa em aberto (ver `anotarAceite`) tambem tira
    // o "funcionando" — e volta sozinha no primeiro aceite depois dela.
    const recusas = m.recusas || {};
    const emAberto = recusas.sem_aceite_depois || 0;
    const historia = historiaDasRecusas(m);
    const fraseEmAberto = emAberto > 0
      ? `${emAberto} recusa(s) do marketplace ainda sem aceite depois (a ultima ${haQuanto(recusas.ultima_recusa)}) — `
        + 'so sai daqui quando uma chamada enviada DEPOIS dela for aceita com o token do dono: ai a recusa era da '
        + 'rota (regra/permissao) ou de token ja trocado; se o aceite nao vier, e o token do dono'
      : '';
    // recusa que ja teve aceite depois NAO bloqueia, mas nao some: fica dita, com os numeros. E o historico
    // (retry falho, invalidacao sem retry) aparece mesmo sem recusa do token do dono na conta — e o caso do
    // token LOCAL recusado com o dono fora do ar.
    let notaExplicadas = '';
    if (!emAberto && recusas.explicadas > 0) {
      notaExplicadas = `; ${recusas.explicadas} recusa(s) do marketplace ja explicada(s) por aceite posterior — a rota `
        + 'nega por regra/permissao, ou o token foi trocado e o novo funciona' + (historia.length ? ` (${historia.join('; ')})` : '');
    } else if (!emAberto && historia.length) {
      notaExplicadas = `; sem recusa em aberto do token do dono (${historia.join('; ')})`;
    }

    // b696: dono fora do ar com o ultimo token servindo. NAO bloqueia — a chamada saiu com token do dono, e em
    // `remoto` sairia igual. Mas fica dito, com a conta: e a medida de quanto o dono some.
    const velho = m.fonte.velho || 0;
    const notaVelho = velho > 0
      ? `; o dono nao respondeu em ${velho} leitura(s) e o ultimo token dele serviu` + (pol === 'remoto' ? '' : ' (em `remoto` seria igual)')
      : '';

    if (pol === 'remoto') {
      const falhou = (m.fonte.falhou || 0);
      if (falhou > 0) {
        saida[eixo] = { pronto: false, cortado: true,
          por_que: `JA CORTADO mas falhando: ${falhou} chamada(s) sem token do dono`
            + (emAberto ? '; ' + [fraseEmAberto, ...historia].join('; ') : '') + notaVelho };
      } else if (emAberto > 0) {
        saida[eixo] = { pronto: false, cortado: true,
          por_que: 'JA CORTADO, com recusa em aberto: ' + [fraseEmAberto, ...historia].join('; ') + notaVelho };
      } else {
        saida[eixo] = { pronto: true, cortado: true, por_que: 'cortado e funcionando' + notaExplicadas + notaVelho };
      }
      continue;
    }

    const motivos = [];
    // ⚠️ o criterio central: em sombra, cair no local significa que o dono
    // nao entregou. Cortar assim transformaria cada uma dessas em falha.
    if (m.fonte.local > 0) motivos.push(`caiu no local ${m.fonte.local}x`);
    // ⚠️ exijo leitura REMOTA de verdade: so cache significa que a rota
    // pode nunca ter respondido nesta janela.
    // ⚠️ a frase muda conforme o caso: "so cache" so faz sentido SE houve
    // cache. Sem isso, quem le "nunca leu do dono (so cache)" com zero
    // cache acha que o painel esta quebrado — e para de confiar nele.
    if (m.fonte.remoto === 0) {
      motivos.push(m.fonte.cache > 0
        ? `nunca leu do dono nesta janela (${m.fonte.cache}x so do cache)`
        : 'nunca leu do dono');
    }
    // b694 - RECUSA SO BLOQUEIA ENQUANTO ESTA EM ABERTO (sem aceite depois dela — ver `anotarAceite`).
    // Antes, um retry falho ou uma invalidacao sem retry reprovava o eixo ate o proximo reinicio, fosse token
    // ou regra da rota. As duas linhas antigas continuam aparecendo: junto do bloqueio quando ha recusa em
    // aberto, e como nota (sem bloquear) quando toda recusa ja teve aceite depois.
    if (emAberto > 0) motivos.push(fraseEmAberto, ...historia);
    if ((m.estados.config_invalida || 0) > 0) motivos.push('houve config_invalida');

    // ⚠️ achei auditando: `nao_configurado` nao entrava no veredito. Se a
    // `ADMIN_TOKEN_LEITURA_KEY` sumir do Render, o eixo cai no local e o
    // veredito diria so "caiu no local N vezes" — sem apontar que a causa
    // e configuracao faltando, que e a unica com conserto de 1 minuto.
    if ((m.estados.nao_configurado || 0) > 0) {
      motivos.push('ADMIN_TOKEN_LEITURA_KEY ausente (nem chegou a chamar o dono)');
    }

    // ⚠️ e `ausente`/`nao_implementado` em VOLUME merece aviso: nao e
    // falha, mas se o eixo so devolve isso, ele nao existe de verdade — e
    // "cortar" um eixo inexistente e sem sentido.
    const so404 = (m.estados.ausente || 0) + (m.estados.nao_implementado || 0);
    if (so404 > 0 && m.fonte.remoto === 0) {
      motivos.push(`o dono nunca teve token pra este eixo (${so404}x ausente/nao_implementado)`);
    }

    saida[eixo] = motivos.length
      ? { pronto: false, por_que: motivos.join('; ') + notaExplicadas + notaVelho }
      // ⚠️ b259.2 (Codex, P2): `cache` NAO e leitura do dono. Eu somava os
      // dois e chamava tudo de "leituras do dono" — mas so `remoto` prova
      // que a rota respondeu. Um dono fora do ar por 4 min apareceria como
      // saudavel se o cache cobrisse a janela.
      : { pronto: true,
          por_que: `${m.fonte.remoto} leitura(s) do dono + ${m.fonte.cache} do cache, zero fallback local` + notaExplicadas + notaVelho };
  }
  return saida;
}

function diagnostico() {
  const itens = [];
  for (const [k, v] of cache.entries()) {
    itens.push({
      chave: k,
      tem_token: !!v.access,
      idade_s: Math.round((Date.now() - v.em) / 1000),
      definitivo: !!v.definitivo,
    });
  }
  return {
    configurado: !!CHAVE,
    // ⚠️ o corte e por EIXO, nao pelo servico inteiro
    eixos: eixosDeVerdade(),
    // b257 - a POLITICA EFETIVA de cada eixo. E o que diz, sem adivinhacao,
    // se o corte ja aconteceu e onde.
    politica: {
      // b689 - TODOS os eixos, porque todos HONRAM. Em setembro (b258, Codex P2) so a GOOD entrava aqui:
      // os modulos da AMB nao consultavam este arquivo, e listar `ambtotal/*` seria dizer "remoto" com a
      // AMB renovando local. Desde a b424 a fabrica consulta e honra, por empresa — a nota
      // "_ambtotal: NAO honra politica" tinha ficado, e passou a ser ela a mentira.
      ...politicasDeVerdade(),
      _quem_honra: 'a GOOD (lib/ml.js, lib/bling.js) e a fabrica (lib-AMB/ml-AMB.js, lib-AMB/bling-AMB.js) — cada empresa pelo seu eixo',
      _como_mudar: 'env TOKEN_POLITICA_<EMPRESA>_<INTEGRACAO> = local|sombra|remoto|bloqueado',
      // ⚠️ b258 (Codex, P2): EU PROMETI ROLLBACK SEM DEPLOY E ISSO NAO E
      // VERDADE. O processo Node le o proprio `process.env`, que so muda
      // quando o servico REINICIA — e no Render mudar env var dispara
      // restart. Entao "sem deploy" no sentido de "sem subir codigo": sim.
      // "Instantaneo, sem derrubar nada": NAO.
      //
      // Na pratica pro dono: ele muda a env no painel, o Render reinicia o
      // servico (segundos), e a politica nova vale. E aceitavel pro corte,
      // mas ele precisa SABER que reinicia — nao descobrir no meio de um
      // pico.
      _como_reverter: 'mudar a env no painel do Render; o servico REINICIA '
        + '(segundos de indisponibilidade) e a politica nova passa a valer',
      _nao_e_instantaneo: true,
      _atencao_rollback: 'voltar pra `local` exige um refresh SABIDAMENTE vigente — '
        + 'o valor no ambiente pode ja ter sido consumido pelo dono',
    },
    // ⚠️ b259.6 (Codex, P1) - `pronto_pra_cortar` SAIU. Ele afirmava
    // PRONTO olhando so a LIGACAO (o codigo chama o leitor?), enquanto o
    // `pode_cortar` logo abaixo dizia NAO com base na EVIDENCIA. Dois
    // campos vizinhos no mesmo JSON, com instrucoes opostas — quem lesse o
    // primeiro cortaria um eixo que o segundo recusa.
    //
    // Agora ha UMA fonte por pergunta:
    //   `eixos`       -> a LIGACAO existe? (o codigo consulta o dono?)
    //   `pode_cortar` -> a EVIDENCIA permite? (o veredito)
    //
    // O nome antigo tambem prometia demais: "pronto" era so fiacao.
    // ⚠️ b258 (Codex, P2): o contador de renovacoes recusadas vem dos
    // modulos. E o numero que PROVA o corte — sem ele exposto, "deu certo"
    // volta a ser opiniao.
    renovacoes_recusadas: contadorRecusas(),
    // b259 - a EVIDENCIA, nao so o inventario
    telemetria: { desde: DESDE, por_eixo: metricas },
    // ⚠️ e o VEREDITO pronto, pra ninguem precisar interpretar numero solto
    pode_cortar: vereditoDeCorte(),
    // `ainda_local` saiu junto: dizia o mesmo que `eixos`, com outro nome.
    // Campo duplicado num painel e a mesma armadilha do contrato — duas
    // fontes da mesma verdade, uma delas envelhece.
    dono: MOVER_URL,
    ttl_s: TTL_MS / 1000,
    em_cache: itens.length,
    itens,
  };
}

module.exports = { lerToken, lerTokenDetalhado, resolverToken, politicaDe, registrarRecusa, anotarInvalidacao, anotarRetry, marcarEnvio, anotarAceite, anotarRecusa, vereditoDeCorte, invalidar, diagnostico, TTL_MS };
