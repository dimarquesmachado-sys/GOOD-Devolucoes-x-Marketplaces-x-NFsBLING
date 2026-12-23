'use strict';
// Codex A311 (auditoria de 14/12/2026) — A GOOD CONTAVA CAIXA CAPTURADA POR OUTRA EMPRESA.
// A tabela `devolucoes_capturadas` e UMA pras tres empresas. A fabrica (AMB/Girassol) cruzava so as capturas dela; a
// GOOD cruzava pelo numero do pedido, sem a empresa: a captura de outra loja com o mesmo pedido e outro rastreio somava
// uma caixa e o card dizia "CAIXA 1/2 — aguardando outra caixa" por um pacote que nao e dela.
// As 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL com o schema de producao), pela rota do painel:
//   1. o MESMO numero de pedido nas tres, cada uma com a sua captura (rastreios distintos): nenhum card vira "parcial";
//   2. controle: duas capturas da PROPRIA empresa continuam valendo "1 de 2";
//   3. o cruzamento vai em lotes completos: o card depois do 300º pedido da fila continua com o selo.
// Roda com: node test/capturas-so-da-empresa.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
const lit = (v) => (v == null ? 'null' : "'" + String(v).replace(/'/g, "''") + "'");

const EMPRESAS = [
  { nome: 'GOOD', rota: '', tabela: 'devolucoes', data: 'created_at', cookie: 'sessao', dados: 'good', aberto: () => "'pendente'" },
  { nome: 'AMB', rota: '/amb', tabela: 'devolucoes_amb', data: 'criado_em', prefixo: 'AMB_', cookie: 'sessao_amb', dados: 'amb', aberto: (t) => "'" + t + "'" },
  { nome: 'Girassol', rota: '/girassol', tabela: 'devolucoes_girassol', data: 'criado_em', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', dados: 'girassol', aberto: (t) => "'" + t + "'" },
];
const MESMO = '2000099900000011';   // o mesmo numero de pedido nas tres empresas
const DUAS = '2000099900000022';    // controle: duas caixas da propria empresa
const LONGE = '2000099900000033';   // o card depois do 300º pedido da fila

(async () => {
  let pg = null, rest = null, s = null;
  try {
    pg = await subirPostgres();
    rest = await subirPostgrestReal(pg);
    const chave = rest.chave('service_role');
    const env = {
      SUPABASE_URL: rest.url, SUPABASE_KEY: chave, GOOD_SUPABASE_URL: rest.url, GOOD_SUPABASE_KEY: chave,
      USERS: 'esto:s1:Estoquista,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Estoquista,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
      SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!',
    };
    for (const e of EMPRESAS.slice(1)) {
      env[e.prefixo + 'SUPABASE_URL'] = rest.url; env[e.prefixo + 'SUPABASE_KEY'] = chave;
      env[e.prefixo + 'USERS'] = 'esto:s1,dono:s2'; env[e.prefixo + 'ADMIN_USER'] = 'dono';
      env[e.prefixo + 'SESSION_SECRET'] = 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789';
    }
    s = await subir({ env, tetoMs: 60000 });
    ok(s.subiu, '  o server.js subiu falando com o PostgREST de verdade' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');

    const capturar = (dados, pedido, rastreio) => pg.sql('insert into public.devolucoes_capturadas (empresa, marketplace, chave_marketplace, pedido, rastreio, produto_sku, produto_qtd, status, cru, visto_por_ultimo) values ('
      + [lit(dados), lit('ml'), lit(rastreio), lit(pedido), lit(rastreio), lit('PM1'), 2, lit('shipped'),
        lit(JSON.stringify({ claim_id: 5600 + rastreio.length, no_cd_ml: false, itens: [{ qtd: 2, sku: 'PM1' }] })) + '::jsonb', lit('2026-11-11T14:00:00Z')].join(', ') + ')');
    const card = (e, pedido, rastreio, quando) => pg.sql('insert into public.' + e.tabela + ' (tipo, status, shipment_id, order_id, produto_sku, produto_qtd, ' + e.data + ') values ('
      + ["'aprovado'", e.aberto('aprovado'), lit(rastreio), lit(pedido), "'PM1'", 1, quando].join(', ') + ')');

    // o banco inteiro ANTES de qualquer leitura: as capturas das tres convivem na mesma tabela
    for (const [i, e] of EMPRESAS.entries()) {
      capturar(e.dados, MESMO, 'MESMO-' + e.dados);                       // uma caixa de cada empresa, no MESMO pedido
      capturar(e.dados, DUAS, 'DUASA-' + e.dados); capturar(e.dados, DUAS, 'DUASB-' + e.dados);
      capturar(e.dados, LONGE, 'LONGEA-' + e.dados); capturar(e.dados, LONGE, 'LONGEB-' + e.dados);
      card(e, MESMO, 'MESMO-' + e.dados, "'2026-12-20T10:00:00Z'");
      card(e, DUAS, 'DUASA-' + e.dados, "'2026-12-20T09:00:00Z'");
      // 320 pedidos mais novos na frente, e o LONGE la atras (janeiro)
      pg.sql('insert into public.' + e.tabela + ' (tipo, status, shipment_id, order_id, produto_sku, ' + e.data + ") select 'aprovado', " + e.aberto('aprovado')
        + ", 'ENCHE" + i + "-' || g, 'PENCHE" + i + "-' || g, 'SKU1', '2026-12-21T10:00:00Z'::timestamptz + (g || ' seconds')::interval from generate_series(1, 320) g");
      card(e, LONGE, 'LONGEA-' + e.dados, "'2026-01-05T10:00:00Z'");
    }

    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const rl = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const dono = ((rl.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
      const antes = rest.pedidos.length;
      const r = await s.pedir(e.rota + '/api/admin/devolucoes', { cookie: dono, timeoutMs: 30000 });
      const lista = (json(r) || {}).aprovadas || [];
      const de = (ped) => lista.find((d) => String(d.order_id) === ped);
      const c1 = de(MESMO), c2 = de(DUAS), c3 = de(LONGE);
      ok(r.status === 200 && c1 && c2 && c3 && lista.length >= 323, '  a lista do admin trouxe os cards (' + r.status + ', ' + lista.length + ')');
      const leu = rest.pedidos.slice(antes).map((p) => ({ st: p.status, c: decodeURIComponent(String(p.caminho || '')) })).filter((p) => /devolucoes_capturadas/.test(p.c));
      ok(leu.length >= 2 && leu.every((p) => p.st < 400 && new RegExp('empresa=eq\\.' + e.dados + '(&|$)').test(p.c)),
        '⚠️ A311 ' + e.nome + ': toda consulta da captura leva empresa=' + e.dados + ' e vai em lotes (' + leu.length + ' consultas)');
      ok(c1 && !c1.parcial, '⚠️ A311 ' + e.nome + ': a captura de OUTRA loja com o mesmo pedido NAO vira "CAIXA 1/2 — aguardando"' + (c1 && c1.parcial ? ' (veio: ' + JSON.stringify({ esperadas: c1.parcial.esperadas, rotulo: c1.parcial.rotulo }) + ')' : ''));
      ok(c2 && c2.parcial && c2.parcial.esperadas === 2 && c2.parcial.completo === false, '  controle: duas caixas da PROPRIA empresa seguem "1 de 2 — aguardando" (' + JSON.stringify(c2 && c2.parcial && { esperadas: c2.parcial.esperadas }) + ')');
      ok(c3 && c3.parcial && c3.parcial.esperadas === 2, '⚠️ A311 ' + e.nome + ': o card depois do 300º pedido da fila continua com o selo (lotes completos) — ' + JSON.stringify(c3 && c3.parcial && { esperadas: c3.parcial.esperadas }));
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
    if (s && s.fimDoLog) console.log(s.fimDoLog());
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S)' : '\n=== TODOS OS CASOS PASSARAM');
  process.exit(falhas ? 1 : 0);
})();
