'use strict';
// 01/01/2027 — auditoria do GPT, GW02: "CONFIRMACAO DE VINCULO DA NOTA PODE OCULTAR FALHA NA GRAVACAO DO DEPOSITO".
// A NF ficava vinculada, o deposito nao, e a resposta era ok:true. E nem precisava de falha: a extensao registra a nota ANTES do
// painel e sem dizer o deposito — painel fechado no meio = nota nova igual a uma antiga sem deposito, e o WMS guardava como boa.
// O server.js de verdade (GOOD, AMB e Girassol) com o PostgREST falso; o que o WMS recebe sai da rota de servico dele.
// Marcador estavel: [DEPOSITO-GW02]. Roda com: node test/nf-devolucao-deposito-intencao.test.js
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { subir } = require('./_boot-real');
const { registrarNFDevolucao } = require('../lib/registro-nf-devolucao');
const D = require('../lib/nf-devolucao-deposito');
const C = D.COLUNA, CHAVE = 'chave-de-servico-so-pra-teste-0123456789';
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
// a rota de servico do WMS: a chave vai no cabecalho (o `pedir` do _boot-real nao leva cabecalho extra)
const doWms = (porta, corpo) => new Promise((res, rej) => {
  const rq = require('http').request({ host: '127.0.0.1', port: porta, path: '/api/interno/triagem-da-devolucao', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-key': CHAVE } },
    (r) => { let c = ''; r.on('data', (x) => { c += x; }); r.on('end', () => res({ status: r.statusCode, corpo: c })); });
  rq.on('error', rej); rq.end(JSON.stringify(corpo));
});
const cards = (col) => Array.from({ length: 12 }, (_, i) => ({ id: i + 1, tipo: 'aprovado', status: 'aprovado', produto_sku: 'PECA-1', produto_qtd: 1, nf_numero: String(100 + i), nf_devolucao_id_bling: null, nf_devolucao_numero: null, [C]: null, [col]: '2026-12-01T10:00:00Z' }));

(async () => {
  const pg = await subirPostgrest({ tabelas: { devolucoes: cards('created_at'), devolucoes_amb: cards('criado_em'), devolucoes_girassol: cards('criado_em') } });
  const env = {
    SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good', ADMIN_KEY: CHAVE,
    AMB_SUPABASE_URL: pg.url, AMB_SUPABASE_KEY: 'k-amb', GIRASSOL_SUPABASE_URL: pg.url, GIRASSOL_SUPABASE_KEY: 'k-gira',
    USERS: 'esto:s1,dono:s2', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1,dono:s2', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    AMB_USERS: 'esto:s1,dono:s2', AMB_ADMIN_USER: 'dono', AMB_SESSION_SECRET: 'segredo-da-amb-so-pra-teste-0123456789',
    GIRASSOL_USERS: 'esto:s1,dono:s2', GIRASSOL_ADMIN_USER: 'dono', GIRASSOL_SESSION_SECRET: 'segredo-da-girassol-so-pra-teste-0123456789',
  };
  const s = await subir({ env, tetoMs: 45000 });
  try {
    ok(s.subiu, 'o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    for (const emp of [{ nome: 'GOOD', id: 'good', rota: '', tab: 'devolucoes' }, { nome: 'AMB', id: 'ambtotal', rota: '/amb', tab: 'devolucoes_amb' }, { nome: 'Girassol', id: 'girassol', rota: '/girassol', tab: 'devolucoes_girassol' }]) {
      console.log('\n── ' + emp.nome);
      const entrar = async (u, senha) => ((await s.pedir(emp.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: u, senha } })).headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
      const cookie = await entrar('dono', 's2'), doEstoque = await entrar('esto', 's1');
      const card = (id) => pg.tabela(emp.tab).find((x) => x.id === id);
      const put = async (caminho, corpo, ck) => { const r = await s.pedir(emp.rota + '/api/admin/' + caminho, { metodo: 'PUT', cookie: ck === undefined ? cookie : ck, corpo }); let j = {}; try { j = JSON.parse(r.corpo); } catch (e) { /* vazio */ } return { status: r.status, j }; };
      const escolher = (id, nome, ck) => put('deposito-da-nf/' + id, { deposito_nome: nome }, ck);
      const registrar = (id, nota, deposito) => put('registrar-devolucao-gerada/' + id, Object.assign({ nf_devolucao_id_bling: nota, nf_devolucao_numero: '9' + nota }, deposito ? { deposito_nome: deposito } : {}));
      const wms = async (nota) => { const r = await doWms(s.porta, { empresa: emp.id, ids: [nota] }); const t = (JSON.parse(r.corpo).triagens || {})[nota]; return t ? t.itens.map((i) => i.boas + ' boa/' + i.defeito + ' defeito').join() : 'sem triagem'; };
      // falha so a gravacao que leva o deposito (o filtro/corpo dele nao chega ao gancho: falha o PATCH da vez)
      const falharPatch = (quando) => { let n = 0; pg.ganchos.interceptar = (p) => (p.metodo === 'PATCH' && p.tabela === emp.tab && quando(p, ++n) ? { status: 500, corpo: { message: 'falha simulada' } } : null); };
      const normal = () => { pg.ganchos.interceptar = null; };

      // 1. o caminho de todo dia: o painel escolhe, a EXTENSAO registra primeiro (sem deposito) e o painel nunca mais volta
      let r = await escolher(1, 'DEFEITOS');
      ok(r.status === 200 && r.j.ok === true && card(1)[C] === 'escolhido:DEFEITOS', 'a escolha fica no card antes de a NF existir');
      r = await registrar(1, '701');
      ok(r.status === 200 && card(1).nf_devolucao_id_bling === '701' && card(1)[C] === '701:DEFEITOS', '[DEPOSITO-GW02] a extensao registra a nota SEM dizer o deposito: a escolha vai junto, na mesma gravacao (' + card(1)[C] + ')');
      ok(await wms('701') === '0 boa/1 defeito', '[DEPOSITO-GW02]   e o WMS recebe DEFEITO mesmo com o painel fechado: ' + await wms('701'));
      r = await registrar(1, '701', 'DEFEITOS');
      ok(r.status === 200 && r.j.ok === true && r.j.repetido === true && card(1)[C] === '701:DEFEITOS', '  o painel volta e confirma: repeticao, nada muda');

      // 2. a falha da ficha: a gravacao que levaria o deposito falha → nada vinculado, nada de "ok"
      falharPatch(() => true);
      r = await registrar(2, '702', 'DEFEITOS'); normal();
      ok(r.status === 503 && r.j.ok === false && card(2).nf_devolucao_id_bling === null, '[DEPOSITO-GW02] a gravacao falhou: 503 ok:false e a nota NAO fica vinculada sem deposito (era 200 ok:true)');
      r = await registrar(2, '702', 'DEFEITOS');
      ok(r.status === 200 && card(2)[C] === '702:DEFEITOS' && await wms('702') === '0 boa/1 defeito', '  a nova tentativa grava os dois');

      // 3. a nota ja estava vinculada sem escolha nenhuma (painel antigo aberto) e a gravacao do deposito falha
      await registrar(3, '703');
      falharPatch(() => true);
      r = await registrar(3, '703', 'DEFEITOS'); normal();
      ok(r.status === 503 && r.j.ok === false && r.j.vinculada === true && r.j.deposito_pendente === true && /VINCULADA/.test(r.j.erro) && /NAO gere outra NF/.test(r.j.erro), '[DEPOSITO-GW02] nota vinculada e deposito que nao grava: 503 "deposito pendente", nunca ok:true');
      r = await registrar(3, '703', 'DEFEITOS');
      ok(r.status === 200 && r.j.deposito.gravado === true && await wms('703') === '0 boa/1 defeito', '  repetir o pedido resolve, sem outra NF');

      // 4. a resposta se perdeu (o banco gravou): repetir nao estraga
      r = await registrar(3, '703', 'defeitos');
      ok(r.status === 200 && r.j.ok === true && card(3)[C] === '703:DEFEITOS', '  a resposta que se perdeu: repetir e valido');

      // 5. decisao conflitante: aperta, nunca afrouxa
      r = await registrar(3, '703', 'GERAL');
      ok(r.status === 200 && card(3)[C] === '703:DEFEITOS' && /ja estava registrada no deposito DEFEITOS/.test(r.j.aviso || ''), '[DEPOSITO-GW02] a nota dizia DEFEITOS e chega GERAL: fica DEFEITOS, com aviso');
      await registrar(4, '704', 'GERAL');
      ok(await wms('704') === '1 boa/0 defeito', '  no GERAL a peca aprovada segue boa');
      r = await registrar(4, '704', 'DEFEITOS');
      ok(r.status === 200 && card(4)[C] === '704:DEFEITOS' && await wms('704') === '0 boa/1 defeito', '  a nota dizia GERAL e chega DEFEITOS: vira defeito');

      // 6. a escolha troca enquanto nao ha nota; com nota, a escolha nao encosta na decisao dela
      await escolher(5, 'DEFEITOS'); await escolher(5, 'Geral');
      ok(card(5)[C] === 'escolhido:Geral', '  trocou de ideia antes de gerar: vale a ultima escolha');
      r = await escolher(4, 'Geral');
      ok(r.status === 200 && r.j.ja_tem_nota === true && card(4)[C] === '704:DEFEITOS', '[DEPOSITO-GW02] card que ja tem nota: a escolha nova NAO troca o deposito dela');
      // 7. a nota ligada por OUTRO caminho (achar no Bling, colar o link), so com a escolha no card
      await escolher(6, 'DEFEITOS'); Object.assign(card(6), { nf_devolucao_id_bling: '706', nf_devolucao_numero: '9706' });
      await escolher(7, 'Geral'); Object.assign(card(7), { nf_devolucao_id_bling: '707', nf_devolucao_numero: '9707', tipo: 'problema', status: 'problema' });
      ok(await wms('706') === '0 boa/1 defeito' && await wms('707') === '0 boa/1 defeito', '[DEPOSITO-GW02] escolha DEFEITOS sem confirmacao separa; escolha Geral NAO promove o card com problema');
      // 8. completar o id numa nota que so tinha o numero
      Object.assign(card(8), { nf_devolucao_numero: '9708' }); card(8)[C] = 'escolhido:DEFEITOS';
      await registrar(8, '708');
      ok(card(8).nf_devolucao_id_bling === '708' && card(8)[C] === '708:DEFEITOS', '  o registro que so completa o id leva a escolha junto');

      // 8b. o vinculo feito A MAO (a fabrica: so o numero e o id da nota): a escolha DEFEITOS continua separando a peca
      if (emp.rota) {
        await escolher(10, 'DEFEITOS');
        await s.pedir(emp.rota + '/api/triagem/10/nf-devolucao', { metodo: 'PUT', cookie, corpo: { numero: '9710', id_bling: '710' } });
        ok(card(10).nf_devolucao_id_bling === '710' && await wms('710') === '0 boa/1 defeito', '[DEPOSITO-GW02] nota ligada a mao depois da escolha DEFEITOS: o WMS recebe defeito');
      }

      // 9. a escolha que nao grava: a resposta diz, e o painel nao gera
      falharPatch(() => true); r = await escolher(9, 'DEFEITOS'); normal();
      ok(r.status === 503 && r.j.ok === false && /falha simulada/.test(r.j.erro), '[DEPOSITO-GW02] a escolha nao gravou: 503 ok:false');
      r = await escolher(999, 'DEFEITOS'); ok(r.status === 404, '  card que nao existe: 404');
      r = await escolher(9, ''); ok(r.status === 400, '  sem o nome do deposito: 400');
      r = await escolher(9, 'DEFEITOS', doEstoque); ok(r.status === 401 || r.status === 403, '  so admin (' + r.status + ')');
      ok(card(9)[C] === null, '  e nada disso encostou no card');
    }
  } catch (e) { ok(false, 'excecao: ' + (e && e.stack)); }
  await s.matar();

  // 10. o banco SEM a coluna (empresa nova, o SQL nao rodou): a nota e registrada como sempre, e o deposito aparece como pendente
  {
    const dbc = createClient(pg.url, 'k', { auth: { persistSession: false } });
    const falta = { status: 400, corpo: { message: "column devolucoes." + C + " does not exist" } };
    let recusou = 0;
    pg.ganchos.interceptar = (p) => (String(p.query || '').includes(C) ? (recusou++, falta) : null);
    pg.tabela('devolucoes').push({ id: 52, nf_devolucao_id_bling: null, nf_devolucao_numero: null }, { id: 50, nf_devolucao_id_bling: null, nf_devolucao_numero: null }, { id: 51, nf_devolucao_id_bling: null, nf_devolucao_numero: null });
    const semNome = await registrarNFDevolucao(dbc, 'devolucoes', 50, { idBling: '750', numero: '1' });
    const comNome = await registrarNFDevolucao(dbc, 'devolucoes', 51, { idBling: '751', numero: '2', deposito: 'DEFEITOS' });
    const noGeral = await registrarNFDevolucao(dbc, 'devolucoes', 52, { idBling: '752', numero: '3', deposito: 'Geral' });
    pg.ganchos.interceptar = null;
    const c = (id) => pg.tabela('devolucoes').find((x) => x.id === id);
    ok(recusou > 0 && semNome.status === 200 && c(50).nf_devolucao_id_bling === '750', 'sem a coluna: a nota e registrada como sempre');
    ok(comNome.status === 503 && comNome.corpo.deposito_pendente === true && /2026-12-31-nf-devolucao-deposito\.sql/.test(comNome.corpo.erro) && c(51).nf_devolucao_id_bling === '751', '[DEPOSITO-GW02] sem a coluna e com deposito: vinculada, PENDENTE, e diz qual SQL falta');
    ok(noGeral.status === 200 && noGeral.corpo.ok === true && noGeral.corpo.deposito.motivo === 'coluna_falta', '  sem a coluna e no GERAL: nao trava o card, e a resposta diz que o deposito nao ficou');
    const erroCol = { from: () => ({ update: () => ({ eq: () => ({ is: () => ({ select: async () => ({ error: { message: "Could not find the '" + C + "' column of 'x' in the schema cache" } }) }) }) }) }) };
    const g = await D.escolher(erroCol, 'x', 1, 'Geral'), d = await D.escolher(erroCol, 'x', 1, 'DEFEITOS');
    ok(g.ok === true && g.gravado === false && d.ok === false && d.status === 503, '  a escolha sem a coluna: GERAL segue (o destino e o mesmo); DEFEITOS nao');
  }
  await pg.parar();
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
