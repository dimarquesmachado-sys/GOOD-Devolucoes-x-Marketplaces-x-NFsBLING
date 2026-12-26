'use strict';
require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
// ⚠️ A SONDA CONFERE SE FUNCIONA, NÃO SE ESTÁ ESCRITO.
//
// O `conferirEmpresa` confere o que está escrito: as envs existem, os campos
// fiscais têm valor. Não confere se aquilo FUNCIONA — se o dono do token
// responde, se as tabelas existem no banco.
//
// 📌 A diferença importa no único momento que conta: `pronta: true` e a tela
// quebrando mesmo assim. Já aconteceu 2×: a rotina de tabelas era a antiga (de
// 5), e a pasta do checkout tinha outro nome.

const fs = require('fs');
const path = require('path');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
// b677 r2 - blocos async "soltos" corriam contra o process.exit do fim: parte das asserções nunca
// rodava (vi 'ok' so da 1a linha do bloco da Shopee). Todo bloco async se registra aqui e o fim
// do teste ESPERA todos antes do veredito.
// r3: e rodam UM DE CADA VEZ, depois da cadeia principal — eles mexem em process.env e em
// global.fetch; soltos em paralelo corriam entre si e contra o `sondar('girassol')` de baixo
// (passava na minha maquina, falhou no CI: ordem de execucao diferente).
const PENDENTES = [];
const pendente = (bloco) => { PENDENTES.push(bloco); };
async function rodarPendentes() {
  for (const bloco of PENDENTES) {
    try { await bloco(); }
    catch (e) { falhas++; console.log('FALHA (bloco async estourou): ' + ((e && e.stack) || e)); }
  }
}

const { sondar, CHECAGENS } = require('../scripts/sonda-empresa');

// ── a sonda cobre o que importa ─────────────────────────────────────
{
  const nomes = CHECAGENS.map((c) => c.nome).join(' | ');
  // 30/09: a 5a checagem virou "estado no contrato" (informativa) - antes era
  // "ainda desativada (esperado)", que reprovava a empresa ja ativa.
  for (const esperado of ['ficha', 'token', 'dono', 'Supabase', 'estado no contrato']) {
    ok(new RegExp(esperado, 'i').test(nomes), `  confere: ${esperado}`);
  }
}

// ── ⚠️ e é SÓ LEITURA ───────────────────────────────────────────────
//
// Uma sonda que emite, grava ou renova deixa de ser sonda. O refresh é de uso
// único: uma renovação "só pra testar" queimaria o token do dono.
{
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'sonda-empresa.js'), 'utf8');
  const semCom = src.split('\n')
    .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');

  ok(!/renovarToken|\/oauth\/token/.test(semCom),
     '⚠️ NAO renova token (queimaria o refresh de uso unico)');
  ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(semCom),
     '⚠️ NAO faz escrita em lugar nenhum');
  ok(/limit=0/.test(semCom),
     '⚠️ e pergunta pelas tabelas com `limit=0` (nao le dado de cliente)');
}

// ── ⚠️ as 7 tabelas, não as 5 da ficha ──────────────────────────────
//
// A ficha declara 5 — as que o app usa por nome. O ciclo de defeitos precisa
// de mais 2, que o SQL cria e a ficha não cita. Montar a lista pela ficha
// confere 5 de 7 e diz que está tudo certo.
{
  const { TABELAS_ESPERADAS } = require('../lib/provisionar-empresa');
  // b700: eram 7. O b651 criou as 2 do relatorio (etiquetas) no SQL e na ficha e esqueceu desta lista —
  // o mesmo erro do b426, ao contrario. `test/tabelas-canonicas` amarra as tres fontes.
  ok(TABELAS_ESPERADAS.length === 9, '⚠️ a lista canonica tem 9 tabelas');
  for (const t of ['defeito_comentarios', 'defeito_pedidos']) {
    ok(TABELAS_ESPERADAS.includes(t), `  inclusive \`${t}\` (fora da ficha)`);
  }
  for (const t of ['tags', 'devolucao_tags']) {
    ok(TABELAS_ESPERADAS.includes(t), `  e \`${t}\` (as do relatorio, b651)`);
  }

  const src2 = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'sonda-empresa.js'), 'utf8');
  const semC = src2.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  ok(/TABELAS_ESPERADAS/.test(semC),
     '⚠️ e a sonda usa a lista canonica, nao `e.tabelas`');
  ok(!/Object\.values\(\(e && e\.tabelas\)/.test(semC),
     '  (a fonte com 5 saiu)');

  // ⚠️ e distingue "não existe" de "não consegui olhar"
  ok(/naoOlhei/.test(semC),
     '⚠️ separa tabela AUSENTE de falha de acesso (401/403/5xx)');
  ok(/sufixoDaFicha/.test(semC),
     '⚠️ (Codex, 2a rodada) o sufixo vem da FICHA, nao de `chaveDados`');
  ok(/AbortSignal\.timeout/.test(semC),
     '⚠️ (Codex, 2a rodada) cada sonda de tabela tem timeout');
  ok(/papelDaChaveSupabase/.test(semC),
     '⚠️ (Codex, 2a rodada) confere o `role` da chave (RLS sem policy deixa `anon` passar)');
}

// ── (Codex, 2a rodada) so 42P01/PGRST205 prova ausencia — nao o status HTTP,
// so `chaveDados` como sufixo, sem timeout e sem checar o `role` da chave ──
//
// A 1a correcao (P1) trocou "toda resposta != 2xx" por "so 404/400" — mas um
// 400 de request malformada ou um 404 de gateway ainda nao provam "tabela
// ausente". E usar `chaveDados` como sufixo confunde o valor gravado na
// coluna `empresa` do banco (GOOD: 'good') com o sufixo FISICO da tabela
// (GOOD: nenhum) — `sondar('good')` sondaria `devolucoes_good`, que nao
// existe, e sugeriria o sufixo RESERVADO `_good`.
function fakeJwt(role) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url');
  return `${header}.${payload}.assinatura-fake`;
}

async function testeTabelasSegundaRodada() {
  const chk = CHECAGENS.find((c) => /Supabase/i.test(c.nome));
  const urlAntes = process.env.GIRASSOL_SUPABASE_URL;
  const keyAntes = process.env.GIRASSOL_SUPABASE_KEY;
  const fetchReal = global.fetch;
  process.env.GIRASSOL_SUPABASE_URL = 'https://fake.supabase.co';

  // ⚠️ chave `anon` reprova SEM nem chamar a rede: as tabelas nascem com RLS
  // ligado e sem policy, entao uma chave anon responde 200 vazio no
  // `limit=0` mesmo sem conseguir ler ou gravar nada de verdade.
  process.env.GIRASSOL_SUPABASE_KEY = fakeJwt('anon');
  global.fetch = async () => { throw new Error('nao deveria chamar a rede com chave anon'); };
  const rAnon = await chk.fn('girassol');
  ok(rAnon.ok === false && /service_role/.test(rAnon.detalhe || ''),
     '⚠️ reprova chave `anon` (RLS sem policy deixaria passar 200 vazio, sem provar nada)');

  process.env.GIRASSOL_SUPABASE_KEY = fakeJwt('service_role');

  const existentes = new Set(['devolucoes_girassol', 'espreita_notas_girassol',
    'recados_girassol', 'pecas_retiradas_girassol', 'sku_depara_girassol']);
  global.fetch = async (url) => {
    const nome = String(url).split('/rest/v1/')[1].split('?')[0];
    if (existentes.has(nome)) return { ok: true, json: async () => ({}) };
    return { ok: false, status: 404,
      json: async () => ({ code: 'PGRST205', message: 'Could not find the table in the schema cache' }) };
  };
  const r1 = await chk.fn('girassol');
  // b700: eram "faltam 2" (so as de defeito). A rotina antiga de 5 tabelas tambem nao cria as 2 do relatorio
  // (b651) — e a sonda nao olhava por elas. Com a lista em 9, as quatro aparecem.
  ok(r1.ok === false && /faltam 4 de 9/.test(r1.detalhe || ''),
     '⚠️ com service_role, acusa as 4 tabelas que a rotina antiga (de 5) nao cria');
  ok(/defeito_comentarios_girassol/.test(r1.detalhe) && /defeito_pedidos_girassol/.test(r1.detalhe),
     '  nomeando exatamente as que faltam: as 2 de defeito, que a ficha nem declara');
  ok(/tags_girassol/.test(r1.detalhe) && /devolucao_tags_girassol/.test(r1.detalhe),
     '  e as 2 do relatorio (etiquetas)');

  // ⚠️ 401 com corpo que NAO fala de relacao ausente nao pode virar "faltam"
  global.fetch = async () => ({ ok: false, status: 401,
    json: async () => ({ code: '42501', message: 'invalid api key' }) });
  const r2 = await chk.fn('girassol');
  ok(r2.ok === false && !/faltam/.test(r2.detalhe || ''),
     '⚠️ 401 (chave invalida) nao vira "tabela faltando"');

  // ⚠️ e nem um 400/404 cujo CODIGO nao e o de relacao ausente
  global.fetch = async () => ({ ok: false, status: 400,
    json: async () => ({ code: 'PGRST100', message: 'invalid filter syntax' }) });
  const r2b = await chk.fn('girassol');
  ok(r2b.ok === false && !/faltam/.test(r2b.detalhe || ''),
     '⚠️ 400/404 sem o codigo de relacao ausente (42P01/PGRST205) tambem nao vira "faltam"');

  global.fetch = async () => ({ ok: true, json: async () => ({}) });
  const r3 = await chk.fn('girassol');
  ok(r3.ok === true && /as 9 respondem/.test(r3.detalhe || ''),
     'com as 9 tabelas presentes (e service_role), aprova');

  global.fetch = fetchReal;
  if (urlAntes === undefined) delete process.env.GIRASSOL_SUPABASE_URL;
  else process.env.GIRASSOL_SUPABASE_URL = urlAntes;
  if (keyAntes === undefined) delete process.env.GIRASSOL_SUPABASE_KEY;
  else process.env.GIRASSOL_SUPABASE_KEY = keyAntes;
}

// ── ⚠️ `bloqueado` reprova ──────────────────────────────────────────
//
// Ele não é `remoto`, então caía no ramo "nenhum remoto" e passava como OK —
// quando significa que NENHUMA chamada sai. E `politicaDe` normaliza valor
// inválido para `bloqueado`: um erro de digitação viraria aprovação.
{
  const src3 = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'sonda-empresa.js'), 'utf8');
  const semC3 = src3.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  ok(/=== 'bloqueado'/.test(semC3), '⚠️ a sonda olha `bloqueado`');
  ok(/bloqueados\.length/.test(semC3), '  e REPROVA quando encontra');
}

// ── ⚠️ (Codex, 3a rodada) `d.access` nao vazio NAO prova que o marketplace
// aceita, e eixo `local` era EXCLUIDO da checagem inteira ──────────────────
//
// Antes: um token revogado passava calado (so olhava se veio string), e um
// eixo em `local` nem entrava no loop (so `remoto`/`sombra` eram varridos).
// Em producao, `local` TAMBEM faz chamada — so nao consulta o dono antes.
async function testeTokenAceitoDeVerdade() {
  const chk = CHECAGENS.find((c) => /dono entrega/i.test(c.nome));
  const fetchReal = global.fetch;
  const limpar = () => {
    for (const k of ['TOKEN_POLITICA_GIRASSOL_BLING', 'TOKEN_POLITICA_GIRASSOL_ML',
      'GIRASSOL_BLING_ACCESS_TOKEN', 'GIRASSOL_ML_ACCESS_TOKEN']) delete process.env[k];
  };
  limpar();

  // 1) eixo `local` — ANTES nem entrava nesta checagem. Agora entra, e uma
  // chamada real que o marketplace ACEITA aprova.
  process.env.TOKEN_POLITICA_GIRASSOL_BLING = 'local';
  process.env.TOKEN_POLITICA_GIRASSOL_ML = 'bloqueado';   // fora do escopo deste caso
  process.env.GIRASSOL_BLING_ACCESS_TOKEN = 'token-local-fake';
  let urlChamada = null;
  let chamouComBearer = false;
  global.fetch = async (url, opts) => {
    urlChamada = String(url);
    chamouComBearer = /token-local-fake/.test((opts && opts.headers && opts.headers.Authorization) || '');
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const rLocalOk = await chk.fn('girassol');
  ok(chamouComBearer && /situacoes/.test(urlChamada || ''),
     '⚠️ eixo `local` agora É testado com o token local de verdade (antes nem entrava aqui)');
  ok(rLocalOk.ok === true && /bling \(local\): aceitou/.test(rLocalOk.detalhe || ''),
     '  e aprova quando o marketplace aceita');

  // 2) mesmo eixo `local`, mas o marketplace RECUSA (401) — `d.access` era
  // nao vazio (a falha antiga), e ainda assim tinha que reprovar.
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  const rLocalRuim = await chk.fn('girassol');
  // b675: fora do servidor a sonda nao pode renovar (refresh de uso unico) — um 401 com o access da
  // sombra (vence em 6 h) NAO prova credencial ruim: e "nao confirmou", e manda confirmar pela rota
  ok(rLocalRuim.ok === false && /n[aã]o consegui confirmar/.test(rLocalRuim.detalhe || '') && /401/.test(rLocalRuim.detalhe) && /sonda-empresa\/girassol/.test(rLocalRuim.detalhe),
     '⚠️ 401 na prova crua (linha de comando): reprova como NAO CONFIRMADO (nao "recusado") e aponta a rota');
  // b675: DENTRO do servidor a prova e pelo cliente vivo da empresa (ctx.provaBling)
  const rVivoOk = await chk.fn('girassol', { provaBling: (emp) => (emp === 'girassol' ? async () => ({ ok: true, status: 200, data: {} }) : null) });
  ok(rVivoOk.ok === true && /bling \(local\): aceitou numa chamada real pelo cliente vivo/.test(rVivoOk.detalhe || ''),
     '⚠️ com o cliente vivo da empresa respondendo ok: aceito (sem tocar no access da sombra)');
  const rVivo401 = await chk.fn('girassol', { provaBling: () => async () => ({ ok: false, status: 401, error: 'invalid_token' }) });
  ok(rVivo401.ok === false && /RECUSOU/.test(rVivo401.detalhe || '') && /cliente vivo/.test(rVivo401.detalhe),
     '  cliente vivo tomando 401 (depois da renovacao da propria cadeia): RECUSADO de verdade');
  const rVivoErro = await chk.fn('girassol', { provaBling: () => async () => { throw new Error('ECONNRESET'); } });
  ok(rVivoErro.ok === false && /n[aã]o consegui confirmar/.test(rVivoErro.detalhe || '') && /ECONNRESET/.test(rVivoErro.detalhe),
     '  cliente vivo estourando: nao confirmou, com o motivo');

  // 3) `sombra` (o padrão) caindo no LOCAL por o dono nao estar configurado —
  // o caminho mais comum em producao — tambem é exercitado com o token real.
  limpar();
  process.env.GIRASSOL_BLING_ACCESS_TOKEN = 'token-sombra-fake';
  process.env.TOKEN_POLITICA_GIRASSOL_ML = 'bloqueado';
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const rSombra = await chk.fn('girassol');
  ok(rSombra.ok === true && /bling \(sombra\): aceitou/.test(rSombra.detalhe || ''),
     '⚠️ e o caminho `sombra` (o PADRAO), caindo no local, tambem é exercitado com o token real');

  global.fetch = fetchReal;
  limpar();
}

// ── ⚠️ já ativa REPROVA ─────────────────────────────────────────────
{
  const src4 = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'sonda-empresa.js'), 'utf8');
  const semC4 = src4.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  // ⚠️ 30/09: virou o contrario. A sonda nasceu pra PRE-ativacao e "ja ativa"
  // REPROVAVA (b427). A Girassol esta no ar e a sonda e conferencia de saude:
  // reprovar por "estar ativa" deixava a rota sempre vermelha e a frase final
  // dizendo "NAO ative ainda" pra quem ja tinha ativado (achado do Codex).
  // Agora a checagem e INFORMATIVA e a frase final depende do estado.
  ok(!/ok: !ativa/.test(semC4),
     '⚠️ estar ativa NAO reprova mais (a sonda serve depois da ativacao)');
  ok(/registrar\('estado no contrato'/.test(semC4),
     '  a checagem virou "estado no contrato", informativa');
  ok(/A empresa está ativa e saudável/.test(src4) && /NÃO ative ainda/.test(src4),
     '  e a frase final tem as 2 versoes: ativa-saudavel e nao-ative-ainda');

  // 30/09 r2 (Codex, P2): "ativa no contrato" nao e "no ar". Freada por env ou
  // falhou no boot = ativa no contrato E fora do ar. A sonda cruza com o
  // diagnostico() da montagem quando roda dentro do servidor.
  ok(/montagem-empresas'\)\.diagnostico\(\)/.test(semC4),
     '⚠️ a checagem cruza o contrato com o estado MONTADO (diagnostico da montagem)');
  ok(/desativada_por_env/.test(semC4) && /FREADA por env/.test(semC4),
     '  e reprova quando a empresa esta freada por env (ativa no contrato, fora do ar)');
  ok(/FALHOU no boot/.test(semC4),
     '  e reprova quando a montagem falhou');
  ok(/sem servidor pra conferir se montou/.test(semC4),
     '  e por linha de comando (sem montagem) diz que so olhou o contrato');
}

// ── b663: a HOSPEDEIRA (GOOD, prefixoRota '') nao esta no contrato como ativa ──
// — ela e o servidor que monta as outras. A sonda dizia "ainda desativada -
// ative ativa_em.devolucoes" pra empresa que esta no ar desde sempre. Agora o
// estado dela vem da montagem (b659 registra a hospedeira no diagnostico).
// Exercita a checagem de PRODUCAO nos 3 estados, com a montagem de verdade.
{
  const { CHECAGENS } = require('../scripts/sonda-empresa.js');
  const c4 = CHECAGENS.find((x) => x.nome === 'estado no contrato');
  const me = require('../lib/montagem-empresas');
  const mudo = { log() {}, warn() {}, error() {} };
  const zera = () => me.montarEmpresas({ app: { use() {} }, empresas: [], criarApp: () => ({}), logger: mudo });
  pendente(async () => {
    zera();
    const cli = await c4.fn('good');
    ok(cli.ok === true && /hospedeira \(raiz\)/.test(cli.detalhe) && !/ainda desativada/.test(String(cli.aviso || '')),
       '⚠️ GOOD por linha de comando: hospedeira, ativa por construcao — nunca "ainda desativada"');
    zera(); me.registrarHospedeira({ chave: 'good', rota: '/', estado: 'montada' });
    const ar = await c4.fn('good');
    ok(ar.ok === true && /no ar/.test(ar.detalhe), '  GOOD montada no servidor: "hospedeira (raiz), no ar"');
    zera(); me.registrarHospedeira({ chave: 'good', rota: '/', estado: 'desativada_por_env' });
    const fr = await c4.fn('good');
    ok(fr.ok === false && /FREADA por env/.test(fr.detalhe) && /DEVOLUCOES_DESATIVAR_GOOD=1/.test(fr.erro),
       '  GOOD freada por env: reprova e diz a env (o freio da b659 aparece na sonda)');
    zera();
    const gi = await c4.fn('girassol');
    ok(gi.ok === true && /ativa \(no contrato/.test(gi.detalhe), '  e as instancias seguem pelo contrato (girassol)');
  });
}

// ── b673: a checagem da PONTE EAN com o Mover-Pedidos (divergente, b671) ──
// Pergunta de verdade (EAN inexistente): "nada encontrado" prova rota + chave; guard/fora/
// sem env viram AVISO (nao bloqueiam ativar). Mover-Pedidos simulado pelo adapter do axios.
{
  const { CHECAGENS } = require('../scripts/sonda-empresa.js');
  const cp = CHECAGENS.find((x) => x.nome === 'ponte EAN com o Mover-Pedidos');
  ok(!!cp, '⚠️ a sonda tem a checagem da ponte EAN');
  const axios = require('axios');
  const adapterOrig = axios.defaults.adapter;
  const envUrl = process.env.MOVER_PEDIDOS_URL, envKey = process.env.MOVER_PEDIDOS_KEY;
  process.env.MOVER_PEDIDOS_URL = 'https://mp-teste.local'; process.env.MOVER_PEDIDOS_KEY = 'k';
  let modo = 'nada'; const urls = [], chavesH = [];
  axios.defaults.adapter = async (c) => {
    urls.push(String(c.url));
    chavesH.push((c.headers && (c.headers['x-admin-key'] || c.headers['X-Admin-Key'])) || null);
    const resp = (d, st = 200) => ({ data: d, status: st, statusText: 'OK', headers: {}, config: c });
    if (modo === 'guard') return resp({ error: 'not found' }, 404);
    if (modo === 'fora') throw new Error('ECONNREFUSED');
    if (modo === '503') return resp({ ok: false, erro: 'servico indisponivel' }, 503);
    if (modo === 'html') return resp('<html>login</html>', 200);
    return resp({ ok: false, erro: 'busca vazia' });   // b674: o ping vai sem q
  };
  pendente(async () => {
    const r1 = await cp.fn('girassol');
    ok(r1.ok === true && /girassol-backup-offline\/buscar-produto: rota e chave conferidas/.test(r1.detalhe) && !r1.aviso, '  Mover-Pedidos responde "busca vazia" ao ping: ok, rota e chave provadas');
    ok(/girassol-backup-offline\/buscar-produto\?$/.test(urls[urls.length - 1]) && chavesH[chavesH.length - 1] === 'k' && !/[?&]k=/.test(urls[urls.length - 1]), '  b674: pingou na pasta da FICHA SEM q e com a chave no cabecalho — nenhuma busca, zero cota do Bling');
    modo = 'guard'; const r2 = await cp.fn('ambtotal');
    ok(r2.ok === true && /NAO respondeu/.test(r2.detalhe) && /404/.test(r2.aviso) && /nao resolve codigo de barras/.test(r2.aviso), '  404 do guard: AVISO com o efeito (nao bloqueia ativar)');
    modo = 'fora'; const r3 = await cp.fn('good');
    ok(r3.ok === true && /nao respondeu/i.test(r3.aviso), '  servico fora: AVISO');
    // r2 (Codex #544): erro de aplicacao e HTML nao aprovam a ponte
    modo = '503'; const r3b = await cp.fn('good');
    ok(r3b.ok === true && r3b.aviso && /503/.test(r3b.aviso), '  HTTP 503 com JSON de erro: AVISO (nao aprova)');
    modo = 'html'; const r3c = await cp.fn('good');
    ok(r3c.ok === true && r3c.aviso && /inesperada/.test(r3c.aviso), '  HTTP 200 com HTML: AVISO (resposta inesperada ao ping, nao aprova)');
    delete process.env.MOVER_PEDIDOS_URL; const r4 = await cp.fn('girassol');
    ok(r4.ok === true && /nao configurada/.test(r4.aviso), '  ponte sem env: AVISO');
    axios.defaults.adapter = adapterOrig;
    if (envUrl !== undefined) process.env.MOVER_PEDIDOS_URL = envUrl; else delete process.env.MOVER_PEDIDOS_URL;
    if (envKey !== undefined) process.env.MOVER_PEDIDOS_KEY = envKey; else delete process.env.MOVER_PEDIDOS_KEY;
  });
}

// ── b675: "ainda nao rodou neste boot" logo depois do deploy e AVISO, nao reprova ──
{
  const cc = CHECAGENS.find((c) => c.nome === 'captura recente');
  pendente(async () => {
    const semCiclo = { capturaEstado: () => ({ ultima: null, gravadas: 0, erro: null }) };
    const r1 = await cc.fn('girassol', Object.assign({ uptimeMin: 12 }, semCiclo));
    ok(r1.ok === true && /subiu ha 12 min/.test(r1.detalhe) && /1x\/hora/.test(r1.aviso || ''), '⚠️ servidor de pe ha 12 min sem ciclo: AVISO (nao sei != nao funciona)');
    const r2 = await cc.fn('girassol', Object.assign({ uptimeMin: 300 }, semCiclo));
    ok(r2.ok === false && /300 min/.test(r2.detalhe), '  de pe ha 5 h sem ciclo: ai e FALHA');
    const r3 = await cc.fn('girassol', { capturaEstado: () => ({ ultima: new Date().toISOString(), gravadas: 1, erro: null }), uptimeMin: 5 });
    ok(r3.ok === true && /CONFIRMADO/.test(r3.detalhe), '  com ciclo: confirmado como antes');
    const srv2 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    ok(/provaBling: \(emp\) => require\('\.\/lib\/batimento-captura'\)\.provaBling\(emp\)/.test(srv2) && /uptimeMin: process\.uptime\(\) \/ 60/.test(srv2),
       '  a rota passa a prova viva e o uptime');
    const app2 = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'app-AMB.js'), 'utf8');
    ok(/registrarProvaBling\(CHAVE_DADOS, \(\) => bling\.chamarBling\('\/situacoes\/modulos'\)\)/.test(app2) && /registrarProvaBling\('good', \(\) => chamarBling\('https:\/\/api\.bling\.com\.br\/Api\/v3\/situacoes\/modulos'/.test(srv2),
       '  GOOD e cada instancia registram a prova pelo cliente VIVO (nunca um cliente novo — refresh de uso unico)');
  });
}

// ── b676: a Shopee e PROVADA pelo cliente vivo da empresa (nao fica mais NAO VERIFICADO) ──
{
  const cc = CHECAGENS.find((c) => c.nome.startsWith('canais'));
  const envUrl = process.env.SHOPEE_PROXY_URL, envKey = process.env.SHOPEE_PROXY_KEY;
  process.env.SHOPEE_PROXY_URL = 'https://proxy.local'; process.env.SHOPEE_PROXY_KEY = 'k';
  pendente(async () => {
    const a = await cc.fn('girassol', { provaShopee: (emp) => (emp === 'girassol' ? async () => [{}, {}, {}] : null) });
    ok(/Shopee: proxy respondeu pelo cliente vivo da empresa \(3 devolucao\(oes\) na lista\)/.test(a.detalhe), '⚠️ com o cliente vivo respondendo, a Shopee e PROVADA (lista do proxy, loja da ficha)');
    const b = await cc.fn('girassol', { provaShopee: () => async () => { throw new Error('proxy shopee (loja girassol): loja desconhecida'); } });
    ok(b.ok === false && /Shopee: FALHOU \(proxy shopee \(loja girassol\): loja desconhecida\)/.test(b.detalhe), '  proxy recusando a loja: FALHOU com o motivo (reprova)');
    for (const ruim of [{}, null, undefined, 'x']) {
      const m = await cc.fn('girassol', { provaShopee: () => async () => ruim });
      ok(m.ok === false && /Shopee: FALHOU \(proxy respondeu sem lista/.test(m.detalhe), '  resposta que nao e array (' + JSON.stringify(ruim) + '): FALHOU, nao confirma (Codex #548 r4)');
    }
    const t0 = Date.now();
    const h = await cc.fn('girassol', { prazoShopeeMs: 50, provaShopee: () => () => new Promise(() => {}) });
    ok(h.ok === false && /Shopee: FALHOU \(proxy nao respondeu/.test(h.detalhe) && Date.now() - t0 < 2000, '  proxy parado (promessa que nunca resolve): FALHOU dentro do prazo, a sonda nao trava (Codex #548)');
    // r2: o MESMO prazo vale pra prova viva do Bling (sonda em sequencia: um Bling parado travaria igual)
    const chkTok = CHECAGENS.find((c) => c.nome === 'o dono entrega o token');
    const t1 = Date.now();
    const fetchAntes = global.fetch;
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ id: 1 }) });
    const envTok = { a: process.env.GIRASSOL_BLING_ACCESS_TOKEN, p: process.env.TOKEN_POLITICA_GIRASSOL_ML };
    process.env.GIRASSOL_BLING_ACCESS_TOKEN = 'token-pra-prova-viva'; process.env.TOKEN_POLITICA_GIRASSOL_ML = 'bloqueado';
    const g = await chkTok.fn('girassol', { prazoProvaMs: 50, provaBling: () => () => new Promise(() => {}) });
    global.fetch = fetchAntes;
    if (envTok.a !== undefined) process.env.GIRASSOL_BLING_ACCESS_TOKEN = envTok.a; else delete process.env.GIRASSOL_BLING_ACCESS_TOKEN;
    if (envTok.p !== undefined) process.env.TOKEN_POLITICA_GIRASSOL_ML = envTok.p; else delete process.env.TOKEN_POLITICA_GIRASSOL_ML;
    ok(g.ok === false && /n[aã]o consegui confirmar/.test(g.detalhe || '') && /nao respondeu em 0 s/.test(g.detalhe) && Date.now() - t1 < 2000,
       '  cliente Bling parado: nao confirmou dentro do prazo, a sonda nao trava (r2)');
    const { comPrazo } = require('../scripts/sonda-empresa.js');
    ok(await comPrazo(async () => 42, 'x', 500) === 42, '  prova que responde a tempo passa o valor');
    const d = await cc.fn('girassol', {});
    ok(/Shopee: NAO VERIFICADO \(proxy configurado/.test(d.detalhe), '  sem cliente vivo (linha de comando): segue "nao verificado", nunca aprova no escuro');
    const reg = require('../lib/batimento-captura');
    reg.registrarProvaShopee('teste-shp', async () => []);
    ok(typeof reg.provaShopee('TESTE-SHP') === 'function' && reg.provaShopee('nao-ha') === null, '  registro da prova por chaveDados (sem caixa); empresa sem prova: null');
    const srv3 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const app3 = fs.readFileSync(path.join(__dirname, '..', 'amb-devolucoes', 'app-AMB.js'), 'utf8');
    ok(/registrarProvaShopee\('good', \(\) => shopee\.buscarDevolucoesProxy\(false\)\)/.test(srv3) && /registrarProvaShopee\(CHAVE_DADOS, \(\) => shopee\.buscarDevolucoesProxy\(false\)\)/.test(app3),
       '  GOOD e cada instancia registram a prova pelo cliente VIVO (lista do proxy, cache de 5 min)');
    ok(/provaShopee: \(emp\) => require\('\.\/lib\/batimento-captura'\)\.provaShopee\(emp\)/.test(srv3), '  a rota passa a prova da Shopee');
    if (envUrl !== undefined) process.env.SHOPEE_PROXY_URL = envUrl; else delete process.env.SHOPEE_PROXY_URL;
    if (envKey !== undefined) process.env.SHOPEE_PROXY_KEY = envKey; else delete process.env.SHOPEE_PROXY_KEY;
  });
}

// ── b674: o BATIMENTO da captura das 3 num registro so, lido pela rota da sonda ──
{
  const bat = require('../lib/batimento-captura');
  let estado = { ultima: null, gravadas: 0, erro: null };
  bat.registrarBatimento('teste-bat', () => estado);
  ok(bat.lerBatimento('teste-bat') && bat.lerBatimento('TESTE-BAT').ultima === null, '⚠️ registrarBatimento/lerBatimento: getter por chaveDados (sem caixa)');
  estado = { ultima: new Date().toISOString(), gravadas: 3, erro: null };
  ok(bat.lerBatimento('teste-bat').gravadas === 3, '  e um getter: a troca inteira do estado (como a captura faz) aparece na leitura');
  ok(bat.lerBatimento('nao-registrada') === null, '  empresa sem batimento: null (a checagem cai no caminho do banco)');
  const _R = path.join(__dirname, '..');
  const srv = fs.readFileSync(path.join(_R, 'server.js'), 'utf8');
  const app = fs.readFileSync(path.join(_R, 'amb-devolucoes', 'app-AMB.js'), 'utf8');
  ok(/registrarBatimento\('good', \(\) => CAPTURA_ESTADO\)/.test(srv), '  a GOOD registra o dela');
  ok(/registrarBatimento\(CHAVE_DADOS, \(\) => CAPTURA\.estado\)/.test(app), '  cada instancia da fabrica registra o seu (chaveDados)');
  ok(/capturaEstado: \(emp\) => require\('\.\/lib\/batimento-captura'\)\.lerBatimento\(emp\)/.test(srv), '  a rota /api/admin/sonda-empresa le qualquer empresa pelo registro (antes: so a GOOD)');
  const sonda = fs.readFileSync(path.join(_R, 'scripts', 'sonda-empresa.js'), 'utf8');
  ok(/\/situacoes\/modulos`/.test(sonda) && !/\/situacoes\?limite=1/.test(sonda), '⚠️ a prova do token do Bling usa /situacoes/modulos (o /situacoes dava 404 e reprovava empresa boa)');
}

// ── ⚠️ e há ROTA, porque o dono não usa terminal ────────────────────
//
// A sonda por linha de comando não serve para quem está configurando pelo
// painel do Render: rodar no sandbox reprova por falta de env que ESTÁ
// configurada lá. Ela precisa rodar ONDE as envs vivem.
{
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const semComSrv = srv.split('\n')
    .filter((l) => !l.trim().startsWith('//')).join('\n');

  ok(/\/api\/admin\/sonda-empresa\/:chave/.test(semComSrv),
     '⚠️ existe rota pra sonda (o dono nao roda comando)');
  ok(/if \(!adminOk\(req\)\) return res\.status\(404\)[\s\S]{0,400}?sondar/.test(semComSrv)
     || /sonda-empresa\/:chave[\s\S]{0,200}adminOk/.test(semComSrv),
     '⚠️ e ela exige a chave admin (404 sem ela)');
  ok(/pode_ativar/.test(semComSrv),
     '  e responde `pode_ativar`, nao so a lista');
}

// ── roda de ponta a ponta sem quebrar ───────────────────────────────
{
  return sondar('girassol').then((linhas) => {
    ok(Array.isArray(linhas) && linhas.length === CHECAGENS.length,
       'roda todas as checagens');
    ok(linhas.every((l) => typeof l.ok === 'boolean'),
       '  e cada uma responde ok true/false');

    // ⚠️ hoje a Girassol NÃO está configurada — a sonda tem que REPROVAR.
    // Uma sonda que aprova o que não está pronto é pior que não ter sonda.
    ok(linhas.some((l) => !l.ok),
       '⚠️ e REPROVA a Girassol de hoje (que nao esta configurada)');

    const ficha = linhas.find((l) => /ficha/i.test(l.nome));
    ok(ficha && !ficha.ok && /faltando/.test(ficha.detalhe || ''),
       '  dizendo o que falta, nao so "nao"');
    ok(ficha && /plugar-empresa/.test(ficha.dica || ''),
       '  e apontando o comando que resolve');

    // ⚠️ uma checagem que quebra não pode derrubar as outras
    const quebrada = { nome: 'quebra', fn: () => { throw new Error('boom'); } };
    CHECAGENS.push(quebrada);
    return sondar('girassol').then((l2) => {
      const q = l2.find((x) => x.nome === 'quebra');
      ok(q && q.ok === false && /quebrou/.test(q.detalhe),
         '⚠️ uma checagem que lanca vira REPROVADA, nao derruba a sonda');
      ok(l2.length === CHECAGENS.length, '  e as outras rodaram mesmo assim');
      CHECAGENS.pop();

      return testeTabelasSegundaRodada().then(() => testeTokenAceitoDeVerdade()).then(() => rodarPendentes()).then(() => {
        console.log('');
        console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
        process.exit(falhas ? 1 : 0);
      });
    });
  });
}
