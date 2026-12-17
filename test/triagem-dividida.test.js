'use strict';
// 13/12 (Norte do Codex · passo 06) — PEÇAS BOAS E COM DEFEITO NA MESMA TRIAGEM, o app de verdade no banco de verdade.
//
// server.js (3 empresas, filho) → supabase-js → PostgREST REAL → PostgreSQL 16 com o schema de producao + as migracoes
// depois dele (inclui sql/2026-12-13-grupo-triagem.sql). Os casos do pedido do dono, nas 3 empresas:
//   - sem a coluna (o SQL nao rodou): a divisao fica indisponivel e o envio NAO grava nada (503);
//   - 3 voltaram, 2 boas → 1 "problema" (1 peca, com as fotos e o local) + 1 "aprovado" (2 pecas), ligados pelo grupo;
//   - a resposta se perde e a tela reenvia a MESMA chave → continuam 2 registros (nao 4), e nao e "duplicata";
//   - 2 produtos na NF (A: 2 boas; B: 1 com defeito) → cada registro so com o que e dele;
//   - 0 boas → nao e divisao (400): a tela manda o Problema de sempre;
//   - falha no MEIO (o banco recusa a 2a linha) → nenhum gravado;
//   - os dois chegam como 2 cards na fila do admin (problemas e aprovadas);
//   - o relatorio conta a devolucao UMA vez, e o ranking de problema so com as pecas com defeito;
//   - (17/12, A302) dois produtos com defeito = UMA ficha por produto, no mesmo grupo (o relatorio ainda conta uma devolucao).
// Precisa do PostgreSQL 16 e baixa o PostgREST fixado. Roda com: node test/triagem-dividida.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao', colunaDesfecho: 'tipo' },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb', colunaDesfecho: 'status' },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', colunaDesfecho: 'status' },
];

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
    ok(s.subiu, '⚠️ o server.js subiu falando com o PostgREST de verdade' + (!s.subiu ? ' — ' + s.motivo + '\n' + s.fimDoLog() : ''));
    if (!s.subiu) throw new Error('nao subiu');
    const login = async (e, u, p) => {
      const r = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: u, senha: p } });
      return ((r.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
    };
    const recarregarSchema = async () => { pg.sql("notify pgrst, 'reload schema'"); await dormir(1500); };

    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome + ' (devolucoes' + e.sufixo + ')');
      const T = 'devolucoes' + e.sufixo, D = e.colunaDesfecho;
      const esto = await login(e, 'esto', 's1'), dono = await login(e, 'dono', 's2');
      ok(esto && dono, '  login do estoquista e do admin');
      const n0 = e.nome.length;
      const base = (n) => ({
        marketplace: 'mercadolivre', order_id: '30000' + n0 + '0000000' + n, shipment_id: '5' + n0 + '00000000' + n, tracking: 'TRKD' + e.nome + n,
        buyer_nome: 'Cliente ' + e.nome, produto_sku: 'SKU-PAR-' + e.nome, produto_titulo: 'Abajur ' + e.nome, produto_qtd: 3, produto_valor_unit: 50,
        nf_numero: '7700' + n, nf_serie: '1',
      });
      const foto = (n, i) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/' + e.nome + '-par' + n + '-' + i + '.jpg';
      const seis = (n) => [1, 2, 3, 4, 5, 6].map((i) => foto(n, i));
      const chaveDe = (n) => 'grp-' + e.nome.toLowerCase() + '-' + n + '-' + 'a1b2c3d4';
      const corpoPar = (n, itens, k) => Object.assign(base(n), { descricao: 'globo trincado', localizacao: 'DEF-B2', fotos: seis(n), itens_devolvidos: itens, grupo_triagem: k || chaveDe(n) });
      const linhas = (where) => JSON.parse(pg.sql(`select coalesce(json_agg(t order by t.${D} desc), '[]'::json) from public.${T} t where ${where}`) || '[]');

      // 0. sem a coluna (o SQL nao rodou): indisponivel, e o envio nao grava NADA
      pg.sql(`alter table public.${T} drop column grupo_triagem`);
      await recarregarSchema();
      const disp0 = json(await s.pedir(e.rota + '/api/triagem/dividida/disponivel', { cookie: esto })) || {};
      ok(disp0.ok === true && disp0.disponivel === false && /grupo_triagem/.test(disp0.motivo || ''), '⚠️ sem a coluna: a tela fica sabendo que a divisao esta indisponivel (' + JSON.stringify(disp0) + ')');
      const r0 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoPar(9, [{ sku: 'SKU-PAR-' + e.nome, titulo: 'Abajur', qtd: 3, valor_unit: 50, boas: 2 }]) });
      ok(r0.status === 503 && (json(r0) || {}).sem_coluna === true && linhas(`shipment_id = '${base(9).shipment_id}'`).length === 0,
        '⚠️ e se a tela mandar mesmo assim: 503 e NENHUMA linha gravada — nunca pela metade (' + r0.status + ')');
      const rel0 = await s.pedir(e.rota + '/api/admin/relatorios/devolucoes', { cookie: dono });
      ok(rel0.status === 200 && (json(rel0) || {}).ok === true, '  e o relatorio continua abrindo sem a coluna (' + rel0.status + ')');
      pg.sql(`alter table public.${T} add column grupo_triagem text`);
      await recarregarSchema();

      // 1. 3 voltaram, 2 boas
      const itens1 = [{ sku: 'SKU-PAR-' + e.nome, titulo: 'Abajur ' + e.nome, qtd: 3, valor_unit: 50, boas: 2 }];
      const r1 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoPar(1, itens1) });
      const j1 = json(r1) || {};
      ok(r1.status === 200 && j1.ok === true && j1.problema && j1.aprovado && j1.problema.id && j1.aprovado.id, '⚠️ 3 voltaram, 2 boas: gravou o PAR numa chamada (' + r1.status + ' ' + String(r1.corpo).slice(0, 200) + ')');
      const l1 = linhas(`shipment_id = '${base(1).shipment_id}'`);
      const p1 = l1.find((x) => x[D] === 'problema'), a1 = l1.find((x) => x[D] === 'aprovado');
      ok(l1.length === 2 && p1 && a1 && p1.grupo_triagem === chaveDe(1) && a1.grupo_triagem === chaveDe(1), '⚠️ dois registros, LIGADOS pelo mesmo grupo_triagem');
      ok(p1 && Number(p1.defeito_qtd) === 1 && Number(p1.produto_qtd) === 1 && Array.isArray(p1.itens_devolvidos) && p1.itens_devolvidos.length === 1
        && p1.itens_devolvidos[0].qtd === 1 && p1.itens_devolvidos[0].condicao === 'defeito' && Array.isArray(p1.problema_fotos) && p1.problema_fotos.length === 6
        && p1.localizacao === 'DEF-B2' && /globo trincado/.test(p1.problema_descricao || ''),
        '⚠️ o PROBLEMA so com a peca com defeito (1), com as 6 fotos, o local e a descricao — ' + JSON.stringify(p1 && { defeito_qtd: p1.defeito_qtd, itens: p1.itens_devolvidos, fotos: (p1.problema_fotos || []).length, local: p1.localizacao }));
      ok(a1 && Number(a1.produto_qtd) === 2 && Array.isArray(a1.itens_devolvidos) && a1.itens_devolvidos.length === 1 && a1.itens_devolvidos[0].qtd === 2
        && a1.itens_devolvidos[0].condicao === 'bom' && !(a1.problema_fotos || []).length && !a1.localizacao && !a1.defeito_qtd && /DIVIDIDA/.test(a1.problema_descricao || ''),
        '⚠️ o APROVADO so com as 2 boas, sem fotos e sem local — ' + JSON.stringify(a1 && { qtd: a1.produto_qtd, itens: a1.itens_devolvidos, desc: a1.problema_descricao }));
      ok(p1 && a1 && p1.nf_numero === base(1).nf_numero && a1.nf_numero === base(1).nf_numero && p1.order_id === a1.order_id && p1.funcionario === 'esto' && a1.funcionario === 'esto',
        '  os dois com a busca ja feita: mesmo pedido, mesma NF de origem, mesmo estoquista');

      // 2. a resposta se perdeu: a tela reenvia a MESMA chave
      const r2 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoPar(1, itens1) });
      const j2 = json(r2) || {};
      ok(r2.status === 200 && j2.ja_gravado === true && j2.problema.id === j1.problema.id && j2.aprovado.id === j1.aprovado.id && linhas(`grupo_triagem = '${chaveDe(1)}'`).length === 2,
        '⚠️ reenvio com a mesma chave: devolve o que ja gravou — continuam 2 registros, nao 4, e o irmao NAO e "duplicata" (' + r2.status + ' ' + String(r2.corpo).slice(0, 160) + ')');
      // dois envios ao mesmo tempo, chave nova (duplo toque com a rede lenta)
      const corpoDup = corpoPar(4, itens1);
      const [ra, rb] = await Promise.all([1, 2].map(() => s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoDup })));
      ok(ra.status === 200 && rb.status === 200 && linhas(`grupo_triagem = '${chaveDe(4)}'`).length === 2, '⚠️ dois envios da mesma chave AO MESMO TEMPO: 2 registros, nao 4');

      // 3. dois produtos na NF: A 2 boas, B 1 com defeito
      const itens3 = [{ sku: 'SKU-A-' + e.nome, titulo: 'Produto A', qtd: 2, valor_unit: 10, boas: 2 }, { sku: 'SKU-B-' + e.nome, titulo: 'Produto B', qtd: 1, valor_unit: 99, boas: 0 }];
      const r3 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: Object.assign(corpoPar(3, itens3), { produto_sku: 'SKU-A-' + e.nome }) });
      const l3 = linhas(`shipment_id = '${base(3).shipment_id}'`);
      const p3 = l3.find((x) => x[D] === 'problema'), a3 = l3.find((x) => x[D] === 'aprovado');
      ok(r3.status === 200 && p3 && a3 && p3.produto_sku === 'SKU-B-' + e.nome && JSON.stringify(p3.itens_devolvidos.map((x) => x.sku + 'x' + x.qtd + ':' + x.condicao)) === JSON.stringify(['SKU-B-' + e.nome + 'x1:defeito'])
        && a3.produto_sku === 'SKU-A-' + e.nome && JSON.stringify(a3.itens_devolvidos.map((x) => x.sku + 'x' + x.qtd + ':' + x.condicao)) === JSON.stringify(['SKU-A-' + e.nome + 'x2:bom'])
        && Number(p3.produto_valor_unit) === 99 && Number(a3.produto_valor_unit) === 10,
        '⚠️ dois produtos: o problema so com o B (1, preco do B), o aprovado so com o A (2, preco do A) — ' + JSON.stringify({ p: p3 && p3.itens_devolvidos, a: a3 && a3.itens_devolvidos }));

      // 4. 0 boas: nao e divisao — a tela manda o Problema de sempre
      const r4 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoPar(5, [{ sku: 'X', qtd: 3, boas: 0 }]) });
      ok(r4.status === 400 && /Problema de sempre/.test((json(r4) || {}).erro || '') && linhas(`shipment_id = '${base(5).shipment_id}'`).length === 0, '  0 boas: recusado (400), nada gravado — e o Problema de sempre');

      // 5. falha no MEIO: o banco recusa a 2a linha do par → nenhuma gravada
      pg.sql(`create or replace function public.t_falha_par${e.sufixo}() returns trigger language plpgsql as $$
                begin if new.grupo_triagem like 'falha%' and new.${D} = 'aprovado' then raise exception 'falha simulada no meio do par'; end if; return new; end $$;
              create trigger t_falha_par before insert on public.${T} for each row execute function public.t_falha_par${e.sufixo}();`);
      const r5 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: corpoPar(6, itens1, 'falha-' + e.nome.toLowerCase() + '-0001') });
      ok(r5.status >= 500 && linhas(`shipment_id = '${base(6).shipment_id}'`).length === 0, '⚠️ falha no MEIO (o banco recusou a linha das boas): NENHUM registro gravado — nem o do problema (' + r5.status + ')');
      pg.sql(`drop trigger t_falha_par on public.${T}`);

      // 6. um problema comum (pra comparar no relatorio)
      const r6 = await s.pedir(e.rota + '/api/triagem/problema', { metodo: 'POST', cookie: dono, corpo: Object.assign(base(7), { produto_sku: 'SKU-SO-' + e.nome, descricao: 'quebrado', localizacao: 'DEF-1', defeito_qtd: 1, fotos: [], sem_fotos: true }) });
      ok(r6.status === 200, '  um Problema de sempre, pra comparar (' + r6.status + ')');

      // 7. a fila do admin: os dois cards de cada par
      const fila = json(await s.pedir(e.rota + '/api/admin/devolucoes', { cookie: dono })) || {};
      const em = (lista, n) => (lista || []).some((x) => String(x.shipment_id) === base(n).shipment_id);
      ok(em(fila.problemas, 1) && em(fila.aprovadas, 1) && em(fila.problemas, 3) && em(fila.aprovadas, 3), '⚠️ cada par vira 2 cards na fila do admin: um em problemas, um em aprovadas');

      // 8. o relatorio: a devolucao dividida conta UMA vez
      const rel = json(await s.pedir(e.rota + '/api/admin/relatorios/devolucoes', { cookie: dono })) || {};
      const c = rel.cards || {};
      const sku = (k) => ((rel.rankingSKUs || []).concat(rel.rankingProblemas || [])).find((x) => x.sku === k) || {};
      const probl = (k) => (rel.rankingProblemas || []).find((x) => x.sku === k);
      ok(rel.ok === true && c.total === 4 && c.totalProblema === 4 && c.totalAprovado === 0,
        '⚠️ relatorio: 3 pares + 1 problema = 4 devolucoes (nao 7 linhas); as divididas contam como devolucao com problema — ' + JSON.stringify({ total: c.total, problema: c.totalProblema, aprovado: c.totalAprovado }));
      ok(sku('SKU-PAR-' + e.nome).num_devolucoes === 2 && sku('SKU-PAR-' + e.nome).qtde_total === 6,
        '  o SKU do par: 2 devolucoes (uma por par, nao uma por registro), 6 pecas — ' + JSON.stringify({ n: sku('SKU-PAR-' + e.nome).num_devolucoes, q: sku('SKU-PAR-' + e.nome).qtde_total }));
      ok(probl('SKU-PAR-' + e.nome) && probl('SKU-PAR-' + e.nome).qtde_problema === 2 && probl('SKU-B-' + e.nome) && probl('SKU-B-' + e.nome).qtde_problema === 1 && !probl('SKU-A-' + e.nome),
        '⚠️ ranking de problema so com as pecas com defeito (o par: 1+1; o A, todo bom, fora)');
      const porF = (rel.porFuncionario || []).reduce((acc, x) => acc + x.total, 0), porM = (rel.porMarketplace || []).reduce((acc, x) => acc + x.total, 0);
      ok(porF === 4 && porM === 4, '  por funcionario e por marketplace: 4 devolucoes (' + porF + ', ' + porM + ')');

      // 9. (17/12, Codex A302; o dono: "Uma ficha por produto") DOIS produtos com defeito no mesmo pacote: A voltaram 2,
      //    1 boa; B voltou 1, com defeito → UMA ficha por produto (A×1 e B×1, cada uma com o SKU e a lista dela) + as boas (A×1)
      const itens9 = [{ sku: 'SKU-A9-' + e.nome, titulo: 'Luminaria', qtd: 2, valor_unit: 30, boas: 1 }, { sku: 'SKU-B9-' + e.nome, titulo: 'Abajur', qtd: 1, valor_unit: 80, boas: 0 }];
      const r9 = await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: Object.assign(corpoPar(8, itens9), { produto_sku: 'SKU-A9-' + e.nome }) });
      const j9 = json(r9) || {};
      const l9 = linhas(`shipment_id = '${base(8).shipment_id}'`);
      const p9 = l9.filter((x) => x[D] === 'problema').sort((x, y) => String(x.produto_sku).localeCompare(String(y.produto_sku))), a9 = l9.filter((x) => x[D] === 'aprovado');
      const resumo9 = (x) => x.produto_sku + ' q' + Number(x.produto_qtd) + ' d' + Number(x.defeito_qtd) + ' ' + JSON.stringify(x.itens_devolvidos.map((i) => i.sku + 'x' + i.qtd + ':' + i.condicao));
      ok(r9.status === 200 && p9.length === 2 && a9.length === 1 && l9.every((x) => x.grupo_triagem === chaveDe(8))
        && resumo9(p9[0]) === 'SKU-A9-' + e.nome + ' q1 d1 ' + JSON.stringify(['SKU-A9-' + e.nome + 'x1:defeito'])
        && resumo9(p9[1]) === 'SKU-B9-' + e.nome + ' q1 d1 ' + JSON.stringify(['SKU-B9-' + e.nome + 'x1:defeito'])
        && Number(p9[0].produto_valor_unit) === 30 && Number(p9[1].produto_valor_unit) === 80,
        '⚠️ dois produtos com defeito: DUAS fichas (A×1 e B×1, cada uma so com o que e dela, preco dela), no mesmo grupo — ' + JSON.stringify(p9.map(resumo9)));
      ok(p9.every((x) => (x.problema_fotos || []).length === 6 && x.localizacao === 'DEF-B2' && /globo trincado/.test(x.problema_descricao || '') && /mais 1 ficha/.test(x.problema_descricao || '')),
        '  cada ficha com as fotos, o local, a descricao — e diz que o pacote tem outra ficha');
      ok(a9[0] && resumo9(a9[0]).indexOf('SKU-A9-' + e.nome + ' q1 d0 ') === 0, '  as boas: so o A×1 (' + (a9[0] && resumo9(a9[0])) + ')');
      ok(Array.isArray(j9.problemas) && j9.problemas.length === 2 && j9.problema.id === j9.problemas[0].id, '  a resposta lista as duas fichas (' + JSON.stringify(j9.problemas) + ')');
      const r9b = json(await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: Object.assign(corpoPar(8, itens9), { produto_sku: 'SKU-A9-' + e.nome }) })) || {};
      ok(r9b.ja_gravado === true && (r9b.problemas || []).length === 2 && linhas(`grupo_triagem = '${chaveDe(8)}'`).length === 3, '⚠️ reenvio: devolve as duas fichas ja gravadas — continuam 3 registros, nao 6');
      const rel9 = json(await s.pedir(e.rota + '/api/admin/relatorios/devolucoes', { cookie: dono })) || {};
      ok((rel9.cards || {}).total === 5 && ((rel9.rankingProblemas || []).find((x) => x.sku === 'SKU-A9-' + e.nome) || {}).qtde_problema === 1
        && ((rel9.rankingProblemas || []).find((x) => x.sku === 'SKU-B9-' + e.nome) || {}).qtde_problema === 1,
        '⚠️ relatorio: o pacote com 2 fichas conta UMA devolucao (5, nao 7), e cada produto com a peca dele no ranking de problema — ' + JSON.stringify((rel9.cards || {}).total));

      // 10. (Codex #676) o MESMO SKU em duas linhas da NF com precos diferentes (30 e 80), as duas com defeito: cada ficha
      //     fica com o preco da linha DELA (nao o da primeira linha com aquele SKU nas duas)
      const itens10 = [{ sku: 'SKU-M10-' + e.nome, titulo: 'Luminaria', qtd: 2, valor_unit: 30, boas: 1 }, { sku: 'SKU-M10-' + e.nome, titulo: 'Luminaria', qtd: 1, valor_unit: 80, boas: 0 }];
      await s.pedir(e.rota + '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo: Object.assign(corpoPar(10, itens10), { produto_sku: 'SKU-M10-' + e.nome }) });
      const p10 = linhas(`shipment_id = '${base(10).shipment_id}'`).filter((x) => x[D] === 'problema').map((x) => Number(x.produto_valor_unit)).sort((x, y) => x - y);
      ok(JSON.stringify(p10) === JSON.stringify([30, 80]), '⚠️ mesmo SKU em duas linhas com precos diferentes: cada ficha com o preco da sua linha — ' + JSON.stringify(p10));
    }
  } catch (err) {
    falhas++; console.log('FALHA ' + (err && err.stack || err));
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
