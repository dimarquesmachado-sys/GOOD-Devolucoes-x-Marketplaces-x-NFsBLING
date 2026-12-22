'use strict';
// 22/12/2026 — auditoria do Codex A291: "O CONSERTO PODE TERMINAR SEM REGISTRAR DE ONDE VEIO A PECA".
// A retirada do doador era gravada DEPOIS do pedido/conserto, com o resultado ignorado: o banco recusava a linha, a
// resposta dizia "ok" e a ficha do doador seguia oferecendo a peca que ja tinha saido.
//
// O teste da ficha: recusar a insercao do SEGUNDO doador, com o primeiro aceito; reabrir e repetir a operacao.
//   A. o PEDIDO (lib/defeitos-ciclo.js, as 3 fichas, pelo protocolo real — supabase-js → postgrest falso):
//      o 2o doador recusado aparece em `retiradas_pendentes` (o pedido fica); o REENVIO grava so o que faltou — a 1a
//      retirada nao duplica, nem o comentario; e a DECISAO do admin nao anda enquanto houver retirada por anotar
//      (503, pedido segue pendente, nada no Bling) — com o banco de volta, anota e decide;
//   B. o CONSERTO na triagem (server.js de verdade, GOOD e fabrica): a retirada vem ANTES e e conferida — recusada,
//      o conserto NAO e gravado (503); repetindo, um conserto e UMA retirada; e se o conserto falhar depois da
//      retirada gravada, a repeticao nao duplica a retirada.
// Marcador estavel: [RETIRADA-A291]. Roda com: node test/retirada-do-doador.test.js
const http = require('http');
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { subir } = require('./_boot-real');
const { obterEmpresa } = require('../lib/empresas');
const registrar = require('../lib/defeitos-ciclo');
let falhas = 0;
const { anotarRetirada } = require('../lib/retirada-do-doador');
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

// Codex (PR #694): A CORRIDA — duas gravacoes simultaneas da mesma retirada (o pedido e a decisao do admin, dois reenvios):
// as duas leem "nao tem" e gravam. Fica UMA linha; uma das chamadas responde `ja` (e quem recebe `ja` nao comenta de novo).
const corrida = (async () => {
  const pgC = await subirPostgrest();
  const dbc = createClient(pgC.url, 'k', { auth: { persistSession: false } });
  const o = { defeitoId: 5, peca: 'cupula', usadaEm: 'pedido #9 (SKU-S)', quem: 't' };
  const [a, b] = await Promise.all([anotarRetirada(dbc, 'pecas_retiradas', o), anotarRetirada(dbc, 'pecas_retiradas', o)]);
  const linhas = pgC.tabela('pecas_retiradas').length;
  ok(a.ok && b.ok && linhas === 1 && [a.ja, b.ja].filter((x) => x === true).length === 1,
    '[RETIRADA-A291] corrida: duas gravacoes simultaneas da mesma retirada deixam UMA linha, e uma responde "ja" (' + linhas + ' linha(s), ja=' + a.ja + '/' + b.ja + ')');
  const c = await anotarRetirada(dbc, 'pecas_retiradas', Object.assign({}, o, { usadaEm: 'pedido #10 (SKU-S)' }));
  ok(c.ok && c.ja === false && pgC.tabela('pecas_retiradas').length === 2, '  outro destino e outra retirada (2 linhas)');
  const d = await Promise.all([anotarRetirada(dbc, 'pecas_retiradas', Object.assign({}, o, { usadaEm: '' })), anotarRetirada(dbc, 'pecas_retiradas', Object.assign({}, o, { usadaEm: '' }))]);
  ok(d.every((x) => x.ok && x.ja === false) && pgC.tabela('pecas_retiradas').length === 4, '  sem destino nao ha identidade: cada chamada grava a sua (como sempre foi)');
  await pgC.parar();
})();
function pedir(porta, caminho, corpo, papel) {
  return new Promise((resolve, reject) => {
    const dados = JSON.stringify(corpo || {});
    const req = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: 'POST', headers: { 'x-papel': papel || 'admin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) } }, (res) => {
      let c = ''; res.on('data', (x) => { c += x; }); res.on('end', () => { let j = null; try { j = JSON.parse(c); } catch (e) { j = null; } resolve({ status: res.statusCode, json: j || {} }); });
    });
    req.on('error', reject); req.write(dados); req.end();
  });
}

// Codex (PR #694, 2a rodada): a identidade do conserto e DO PACOTE — a funcao de producao da tela (public/js/triagem.js)
{
  const vm = require('vm');
  const { entreMarcadores } = require('./_recorte');
  const fonte = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'triagem.js'), 'utf8');
  const caixa = { window: {} }; vm.createContext(caixa);
  vm.runInContext(entreMarcadores(fonte, 'function operacaoDoConserto(pc) {', 'async function enviarProblema() {') + '\nthis.op = operacaoDoConserto;', caixa);
  const A = { shipment_id: 'E1', nf_numero: '4321', produto_sku: 'SKU-S' }, B = { shipment_id: 'E2', nf_numero: '4321', produto_sku: 'SKU-S' };
  const a1 = caixa.op(A), a2 = caixa.op(A);
  ok(/^[a-z0-9]{12,}$/.test(a1) && a1 === a2, '[RETIRADA-A291] tela: o reenvio do MESMO pacote leva a mesma identidade do conserto');
  const b1 = caixa.op(B);
  ok(b1 !== a1, '[RETIRADA-A291] tela: desistir e consertar OUTRO pacote (mesma NF, mesmo SKU) da identidade NOVA — a retirada dele nao e tomada por repeticao');
  ok(caixa.op(Object.assign({}, A, { produto_sku: 'SKU-T' })) !== caixa.op(A), '  outro item do mesmo envio tambem');
  const a3 = caixa.op(A); caixa.window._operacaoConserto = null;   // (o que a tela faz quando o conserto e gravado)
  ok(caixa.op(A) !== a3, '  e depois de gravado, o proximo conserto do mesmo pacote e outra operacao');
  ok(/pc\.operacao_id = operacaoDoConserto\(pc\);/.test(fonte) && /window\._operacaoConserto = null;/.test(fonte), '  o envio usa a funcao e zera ao gravar');
}

(async () => {
  await corrida;
  // ═══ A. o pedido, nas tres fichas ═══
  for (const chave of ['good', 'ambtotal', 'girassol']) {
    const pg = await subirPostgrest();
    const ficha = obterEmpresa(chave);
    const T_DEV = ficha.tabelas.devolucoes, suf = T_DEV.slice('devolucoes'.length);
    const T_PED = 'defeito_pedidos' + suf, T_PEC = ficha.tabelas.pecasRetiradas, T_COM = 'defeito_comentarios' + suf;
    pg.ganchos.unicos = { [T_PED]: [(l) => l.solicitacao || null, (l) => (/^(LANCANDO|DECIDINDO) /.test(l.estoque_operacao || '') ? 'peca' + l.defeito_id : null)] };
    let blingPosts = 0;
    const chamarBling = async (url, op) => { if ((op && op.method) === 'POST') { blingPosts++; return { ok: true, status: 201, data: { data: { id: 1 } } }; } return { ok: true, data: { data: [{ id: 777, codigo: 'SKU-S' }] } }; };
    const app = express(); app.use(express.json());
    registrar(app, { supabase: createClient(pg.url, 'k', { auth: { persistSession: false } }),
      requerLogin: (req, res, next) => { req.usuario = 't-' + chave; req.tipoUsuario = req.headers['x-papel']; next(); },
      adminOk: () => false, chamarBling, DEPOSITO_GERAL: '8100', modelo: { ...ficha.defeitos, tabelas: ficha.tabelas }, rotulo: ficha.nome });
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const porta = srv.address().port;
    console.log('\n── pedido · ' + chave);
    const ret = () => pg.tabela(T_PEC).map((r) => r.defeito_id + ':' + r.peca + ':' + r.usada_em).sort();
    const coms = () => pg.tabela(T_COM).filter((c) => /Peca retirada para montar/.test(c.texto || '')).length;
    // recusa a N-esima gravacao de retirada (0 = nenhuma; 'todas' = todas)
    let conta = 0, recusar = 0, lerFalha = false;
    pg.ganchos.interceptar = (p) => {
      if (lerFalha && p.metodo === 'GET' && p.tabela === T_PED) return { status: 500, corpo: { message: 'statement timeout' } };
      if (p.metodo !== 'POST' || p.tabela !== T_PEC) return null;
      conta++;
      return (recusar === 'todas' || conta === recusar) ? { status: 500, corpo: { message: 'statement timeout' } } : null;
    };
    const corpoPedido = (solicitacao, tipo) => ({ tipo, sku: 'SKU-S', quantidade: 1, solicitacao, doadores: [{ defeito_id: 11, peca: 'cupula' }, { defeito_id: 12, peca: 'base' }] });
    try {
      // o 2o doador e recusado, o 1o aceito
      conta = 0; recusar = 2;
      const a = await pedir(porta, '/api/defeitos/pedido', corpoPedido('envio-a291-0001', 'recuperado'), 'estoquista');
      const id = a.json.pedido && a.json.pedido.id;
      ok(a.status === 200 && a.json.ok === true && id, '[RETIRADA-A291] o pedido e criado mesmo com um doador recusado (' + a.status + ')');
      ok(Array.isArray(a.json.retiradas_pendentes) && a.json.retiradas_pendentes.length === 1 && String(a.json.retiradas_pendentes[0].defeito_id) === '12' && a.json.retiradas_pendentes[0].peca === 'base',
        '[RETIRADA-A291] e a resposta DIZ qual doador ficou sem anotar (era "ok" e silencio): ' + JSON.stringify(a.json.retiradas_pendentes));
      ok(JSON.stringify(ret()) === JSON.stringify(['11:cupula:pedido #' + id + ' (SKU-S)']) && coms() === 1, '  no banco: so a 1a retirada, com o comentario dela: ' + JSON.stringify(ret()));
      const guardado = pg.tabela(T_PED).find((p) => p.id === id);
      ok(guardado && Array.isArray(guardado.doadores) && guardado.doadores.length === 2, '  e o pedido guarda os dois doadores declarados (a pendencia e duravel)');

      // repetir a operacao: fecha o que faltou, sem duplicar a 1a
      recusar = 0;
      const b = await pedir(porta, '/api/defeitos/pedido', corpoPedido('envio-a291-0001', 'recuperado'), 'estoquista');
      ok(b.status === 200 && b.json.repetido === true && b.json.pedido.id === id && b.json.retiradas_pendentes === undefined, '[RETIRADA-A291] o reenvio devolve o MESMO pedido, sem pendencia (' + b.status + ')');
      ok(JSON.stringify(ret()) === JSON.stringify(['11:cupula:pedido #' + id + ' (SKU-S)', '12:base:pedido #' + id + ' (SKU-S)']) && coms() === 2,
        '[RETIRADA-A291] e grava SO a retirada que faltava — a 1a nao duplica, nem o comentario: ' + JSON.stringify(ret()) + ', ' + coms() + ' comentario(s)');
      await pedir(porta, '/api/defeitos/pedido', corpoPedido('envio-a291-0001', 'recuperado'), 'estoquista');
      ok(ret().length === 2 && coms() === 2 && pg.tabela(T_PED).length === 1, '  um 3o envio igual nao muda nada (2 retiradas, 2 comentarios, 1 pedido)');

      // a decisao nao anda com retirada por anotar
      recusar = 'todas';
      const c = await pedir(porta, '/api/defeitos/pedido', corpoPedido('envio-a291-0002', 'descarte'), 'estoquista');
      const id2 = c.json.pedido && c.json.pedido.id;
      ok(c.status === 200 && (c.json.retiradas_pendentes || []).length === 2 && ret().length === 2, 'outro pedido, com o banco recusando as duas retiradas: criado, as duas pendentes');
      for (const acao of ['autorizar', 'recusar']) {
        const d = await pedir(porta, '/api/defeitos/pedido/' + id2 + '/decidir', { acao });
        const p = pg.tabela(T_PED).find((x) => x.id === id2);
        ok(d.status === 503 && d.json.ok === false && (d.json.retiradas_pendentes || []).length === 2 && /nada foi decidido/.test(d.json.erro || '') && p.status === 'pendente' && !p.estoque_operacao,
          '[RETIRADA-A291] ' + acao + ' com a retirada por anotar: 503, o pedido segue PENDENTE e sem marca (' + d.status + ', ' + p.status + ')');
      }
      const soEstoq = await pedir(porta, '/api/defeitos/pedido/' + id2 + '/decidir', { acao: 'autorizar' }, 'estoquista');
      ok(soEstoq.status === 403, '  (o estoquista continua sem poder decidir: 403)');
      // Codex (PR #694): o pedido ilegivel NAO deixa a decisao andar sem conferir as retiradas
      recusar = 0; lerFalha = true;
      const lf = await pedir(porta, '/api/defeitos/pedido/' + id2 + '/decidir', { acao: 'recusar' });
      lerFalha = false;
      ok(lf.status === 503 && lf.json.ok === false && pg.tabela(T_PED).find((x) => x.id === id2).status === 'pendente', '[RETIRADA-A291] pedido ilegivel na decisao: 503, segue PENDENTE (' + lf.status + ')');
      const e = await pedir(porta, '/api/defeitos/pedido/' + id2 + '/decidir', { acao: 'autorizar' });
      ok(e.status === 200 && e.json.ok === true && pg.tabela(T_PED).find((x) => x.id === id2).status === 'autorizado', '[RETIRADA-A291] com o banco de volta, a decisao anota e anda (' + e.status + ')');
      ok(ret().length === 4 && ret().filter((x) => x.endsWith('pedido #' + id2 + ' (SKU-S)')).length === 2 && coms() === 4, '  e as duas retiradas daquele pedido estao gravadas, uma vez cada: ' + ret().length);
      ok(blingPosts === 0, '  (descarte: nada no Bling)');

      // o pedido "so conserto" nao declara doador: nada a anotar, nada a travar
      const f = await pedir(porta, '/api/defeitos/pedido', { tipo: 'recuperado', sku: 'SKU-S', quantidade: 1, so_conserto: true, solicitacao: 'envio-a291-0003' }, 'estoquista');
      ok(f.status === 200 && f.json.retiradas_pendentes === undefined && ret().length === 4, 'pedido "foi so conserto": sem doador, sem retirada, sem pendencia');
    } catch (err) { ok(false, 'excecao: ' + (err && err.stack)); }
    await new Promise((r) => srv.close(r)); await pg.parar();
  }

  // ═══ B. o conserto na triagem, no server.js de verdade ═══
  const pg = await subirPostgrest({ tabelas: {} });
  const env = {
    SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good', AMB_SUPABASE_URL: pg.url, AMB_SUPABASE_KEY: 'k-amb',
    USERS: 'esto:s1,dono:s2', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1,dono:s2', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    AMB_USERS: 'esto:s1,dono:s2', AMB_ADMIN_USER: 'dono', AMB_SESSION_SECRET: 'segredo-da-amb-so-pra-teste-0123456789',
  };
  const s = await subir({ env, tetoMs: 45000 });
  try {
    ok(s.subiu, 'o server.js subiu' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    for (const emp of [{ nome: 'GOOD', rota: '', dev: 'devolucoes', pec: 'pecas_retiradas' }, { nome: 'AMB', rota: '/amb', dev: 'devolucoes_amb', pec: 'pecas_retiradas_amb' }]) {
      console.log('\n── conserto · ' + emp.nome);
      const login = await s.pedir(emp.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
      const cookie = ((login.headers['set-cookie'] || []).find((x) => /^sessao/.test(x)) || '').split(';')[0];
      const corpo = { shipment_id: 'ENVIO-A291-' + emp.nome, nf_numero: '4321', nf_chave: '3526' + '0'.repeat(40), produto_sku: 'SKU-S', produto_titulo: 'Luminaria', descricao: 'cupula trincada', peca: 'cupula', doador_id: 77, operacao_id: 'op-1' };
      const consertos = () => pg.tabela(emp.dev).filter((d) => /CONSERTADO/.test(d.problema_descricao || '')).length;
      const rets = () => pg.tabela(emp.pec).filter((r) => String(r.defeito_id) === '77');
      const mandar = () => s.pedir(emp.rota + '/api/triagem/consertado', { metodo: 'POST', cookie, corpo });

      pg.ganchos.interceptar = (p) => (p.metodo === 'POST' && p.tabela === emp.pec ? { status: 500, corpo: { message: 'statement timeout' } } : null);
      const a = await mandar();
      ok(a.status === 503 && /"ok":false/.test(a.corpo) && /NAO foi gravado/.test(a.corpo), '[RETIRADA-A291] ' + emp.nome + ': a retirada recusada NAO deixa o conserto passar como "ok": ' + a.status + ' ' + a.corpo.slice(0, 110));
      ok(consertos() === 0 && rets().length === 0, '  nada gravado: nem o conserto, nem a retirada (' + consertos() + ', ' + rets().length + ')');

      // a retirada grava, mas o conserto falha: repetir nao duplica a retirada
      pg.ganchos.interceptar = (p) => (p.metodo === 'POST' && p.tabela === emp.dev ? { status: 500, corpo: { message: 'statement timeout' } } : null);
      const b = await mandar();
      ok(!/"ok":true/.test(b.corpo) && consertos() === 0 && rets().length === 1, '[RETIRADA-A291] ' + emp.nome + ': o conserto falhou DEPOIS da retirada gravada (' + b.status + '): 1 retirada, 0 conserto');
      pg.ganchos.interceptar = null;
      const c = await mandar();
      ok(c.status === 200 && /"ok":true/.test(c.corpo) && consertos() === 1 && rets().length === 1, '[RETIRADA-A291] ' + emp.nome + ': repetindo, UM conserto e UMA retirada — a de antes nao duplicou (' + c.status + ', ' + consertos() + ', ' + rets().length + ')');
      const r0 = rets()[0] || {};
      ok(r0.peca === 'cupula' && r0.quem === 'esto' && !!r0.usada_em, '  a retirada diz a peca, quem tirou e pra onde foi: ' + JSON.stringify({ peca: r0.peca, quem: r0.quem, usada_em: r0.usada_em }));

      // Codex (PR #694): outro conserto com a MESMA NF e outra operacao grava a sua retirada (nao e repeticao)
      const outro = await s.pedir(emp.rota + '/api/triagem/consertado', { metodo: 'POST', cookie, corpo: Object.assign({}, corpo, { forcar: true, operacao_id: 'op-2' }) });
      ok(outro.status === 200 && rets().length === 2, '[RETIRADA-A291] ' + emp.nome + ': 2o conserto do MESMO pacote (mesma NF, mesmo envio, mesmo doador), outra operacao: 2 retiradas (' + outro.status + ', ' + rets().length + ')');

      // sem doador, o conserto segue como sempre (nenhuma retirada)
      // a tela antiga (em cache) nao manda a operacao: o destino continua gravado (o texto da ficha do doador) e cada
      // conserto anota a sua retirada, como sempre foi — nada de "envio undefined", nada de destino vazio
      const antes = rets().length;
      const semOp = Object.assign({}, corpo, { forcar: true }); delete semOp.operacao_id;
      const v1 = await s.pedir(emp.rota + '/api/triagem/consertado', { metodo: 'POST', cookie, corpo: semOp });
      const v2 = await s.pedir(emp.rota + '/api/triagem/consertado', { metodo: 'POST', cookie, corpo: semOp });
      const novas = rets().slice(antes);
      ok(v1.status === 200 && v2.status === 200 && novas.length === 2 && novas.every((r) => r.usada_em && !/\[|undefined/.test(r.usada_em)),
        '[RETIRADA-A291] ' + emp.nome + ': sem a operacao da tela, o destino segue gravado e cada conserto anota a sua: ' + JSON.stringify(novas.map((r) => r.usada_em)));
      for (const r of novas) { const t = pg.tabela(emp.pec); t.splice(t.indexOf(r), 1); }
      for (let i = 0; i < 2; i++) { const t = pg.tabela(emp.dev); const u = t.filter((d) => /CONSERTADO/.test(d.problema_descricao || '')).pop(); t.splice(t.indexOf(u), 1); }

      const semDoador = await s.pedir(emp.rota + '/api/triagem/consertado', { metodo: 'POST', cookie, corpo: Object.assign({}, corpo, { shipment_id: 'ENVIO-SEM-DOADOR-' + emp.nome, doador_id: null, peca: '' }) });
      ok(semDoador.status === 200 && consertos() === 3 && rets().length === 2, emp.nome + ': conserto sem doador: gravado, sem retirada (' + semDoador.status + ')');
    }
  } catch (e) {
    ok(false, 'excecao: ' + (e && e.stack));
  } finally {
    s.matar();
    await pg.parar().catch(() => {});
  }
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
