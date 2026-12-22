'use strict';
// A310 (auditoria do Codex, 14/12/2026) — A PENDENCIA ANTIGA NAO SOME DA FILA FISCAL.
//
// A GOOD lia os 1.000 registros mais recentes (concluidos junto) e so depois separava as filas; a fabrica lia 80 por fila
// e dizia que o total era o tamanho da pagina. A pendencia antiga ficava de fora, sem aviso.
//
// Parte 1: a leitura em paginas (lib/fila-inteira.js) — pagina curta do servidor, falha no meio, linha repetida, teto.
// Parte 2: as 3 empresas DE VERDADE (server.js → PostgREST real → PostgreSQL 16 com o schema de producao): pendencias
//          antigas atras de 1.005 concluidos novos e 1.100 pendentes da mesma hora (o desempate) — a lista do admin
//          (/api/admin/devolucoes) traz todas, uma vez cada, com o total certo.
// Roda com: node test/fila-inteira.test.js
const { lerFilaInteira, depoisDe } = require('../lib/fila-inteira');
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

// uma "tabela" que responde como o supabase-js, paginada por CURSOR: ordena por (created_at, id) DESC, o cursor chega pelo
// .or() montado por depoisDe(); `teto` = o maximo que o servidor entrega por pagina
function fonte(linhas, { teto = Infinity, falhaNaChamada = 0, estoura = 0, mexe = null } = {}) {
  const st = { chamadas: 0, cursores: [] };
  const montar = (cursor) => { st.cursores.push(cursor);
    let corte = null;
    const q = { or: (expr) => { corte = expr; return q; },
      limit: async (n) => {
        st.chamadas++;
        if (st.chamadas === estoura) throw new Error('rede caiu');
        if (st.chamadas === falhaNaChamada) return { data: null, error: { message: 'timeout do banco' } };
        if (mexe) mexe(st.chamadas, linhas);
        let l = linhas.slice().sort((x, y) => y.created_at - x.created_at || y.id - x.id);
        if (corte) { const m = /created_at\.lt\."(\d+)",and\(created_at\.eq\."\d+",id\.lt\.(\d+)\)/.exec(corte); const d = +m[1], i = +m[2];
          l = l.filter((x) => x.created_at < d || (x.created_at === d && x.id < i)); }
        return { data: l.slice(0, Math.min(n, teto)), error: null };
      } };
    return depoisDe(q, cursor, 'created_at'); };
  return { montar, st };
}
const N = (n, de = 1) => Array.from({ length: n }, (_, i) => ({ id: de + i, created_at: 5000 - Math.floor(i / 2) }));

(async () => {
  console.log('── parte 1: a leitura em paginas');
  {
    let f = fonte(N(2500));
    let r = await lerFilaInteira(f.montar);
    ok(r.ok && r.registros.length === 2500 && new Set(r.registros.map((x) => x.id)).size === 2500, '⚠️ A310 2.500 linhas: vem as 2.500 (parava em 1.000)');
    ok(f.st.cursores[0] === null && f.st.cursores[1] && f.st.cursores[1].id != null, '  pede de 1.000 em 1.000, a partir do cursor da ultima linha lida');
    f = fonte(N(700), { teto: 300 });
    r = await lerFilaInteira(f.montar);
    ok(r.ok && r.registros.length === 700 && new Set(r.registros.map((x) => x.id)).size === 700, '⚠️ A310 o servidor entrega 300 por vez (menos que o pedido): vem as 700, sem buraco entre as paginas (veio ' + (r.registros || []).length + ')');
    f = fonte([]);
    r = await lerFilaInteira(f.montar);
    ok(r.ok && r.registros.length === 0 && f.st.chamadas === 1, '  fila vazia de verdade: ok, zero linhas, uma consulta');
    f = fonte(N(2500), { falhaNaChamada: 2 });
    r = await lerFilaInteira(f.montar);
    ok(r.ok === false && /timeout do banco/.test(r.erro) && !r.registros, '⚠️ A310 a 2a pagina falhou: a leitura FALHA (nao devolve as 1.000 primeiras como se fosse a fila)');
    f = fonte(N(2500), { estoura: 3 });
    r = await lerFilaInteira(f.montar);
    ok(r.ok === false && /rede caiu/.test(r.erro), '  excecao no meio da leitura: falha dita, sem estourar em quem chamou');
    // alguem triou no meio: uma linha nova entra no topo e empurra as outras — a ultima da pagina 1 reaparece na 2
    f = fonte(N(1500), { mexe: (n, l) => { if (n === 2) l.push({ id: 9999, created_at: 9000 }); } });
    r = await lerFilaInteira(f.montar);
    ok(r.ok && r.registros.length === 1500 && new Set(r.registros.map((x) => x.id)).size === 1500, '⚠️ A310 linha que reaparece na pagina seguinte (triagem no meio da leitura) sai uma vez so (' + (r.registros || []).length + ')');
    // Codex #703: um card da pagina JA LIDA e concluido antes da proxima consulta — a fila encolhe e as demais sobem; por
    // posicao pularia a pendencia 1.001. Pelo cursor, vem todas as que restaram.
    f = fonte(N(1500), { mexe: (n, l) => { if (n === 2) l.splice(l.findIndex((x) => x.id === 1), 1); } });
    r = await lerFilaInteira(f.montar);
    const ids = new Set(r.registros.map((x) => x.id));
    ok(r.ok && ids.size === 1500 && ids.has(1001) && ids.has(1500), '⚠️ A310 card concluido entre duas paginas NAO faz pular a pendencia seguinte (vieram ' + ids.size + ', tem a 1001: ' + ids.has(1001) + ')');
    f = fonte(N(50));
    r = await lerFilaInteira(f.montar, { pagina: 10, tetoPaginas: 3 });
    ok(r.ok === false && /passou de 30/.test(r.erro), '⚠️ A310 passou do teto de paginas: erro dito, nunca fila cortada calada');
    r = await lerFilaInteira(fonte(N(30)).montar, { pagina: 10, tetoPaginas: 4 });
    ok(r.ok && r.registros.length === 30, '  fila do tamanho exato do teto (a pagina vazia fecha a leitura): ok');
  }

  console.log('\n── parte 2: o painel das 3 empresas com o banco de verdade');
  const EMPRESAS = [
    { nome: 'GOOD', rota: '', tabela: 'devolucoes', data: 'created_at', cookie: 'sessao', aberto: (t) => "'pendente'" },
    { nome: 'AMB', rota: '/amb', tabela: 'devolucoes_amb', data: 'criado_em', prefixo: 'AMB_', cookie: 'sessao_amb', aberto: (t) => "'" + t + "'" },
    { nome: 'Girassol', rota: '/girassol', tabela: 'devolucoes_girassol', data: 'criado_em', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', aberto: (t) => "'" + t + "'" },
  ];
  const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };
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
    for (const [i, e] of EMPRESAS.entries()) {
      console.log('\n── ' + e.nome);
      const rl = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const dono = ((rl.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0];
      const ins = (tipo, status, quando, serie, ped) => pg.sql('insert into public.' + e.tabela + ' (tipo, status, shipment_id, order_id, produto_sku, ' + e.data + ') '
        + "select '" + tipo + "', " + status + ", '" + ped + "' || g, 'P" + i + ped + "' || g, 'SKU1', " + quando + ' from generate_series(1, ' + serie + ') g');
      // as pendencias ANTIGAS (janeiro): uma de cada fila
      ins('aprovado', e.aberto('aprovado'), "'2026-01-05T10:00:00Z'", 1, 'VELHA-A');
      ins('problema', e.aberto('problema'), "'2026-01-06T10:00:00Z'", 1, 'VELHA-P');
      ins('divergente', e.aberto('divergente'), "'2026-01-07T10:00:00Z'", 1, 'VELHA-D');
      // na frente delas: 1.005 concluidos novos e 1.100 problemas pendentes TODOS da mesma hora (so o desempate separa)
      ins('aprovado', "'concluido'", "now() - (g || ' seconds')::interval", 1005, 'CONC-');
      ins('problema', e.aberto('problema'), "'2026-12-20T12:00:00Z'", 1100, 'NOVA-P');

      const antes = rest.pedidos.length;
      const r = await s.pedir(e.rota + '/api/admin/devolucoes', { cookie: dono });
      const j = json(r) || {};
      // o desempate: toda leitura em paginas desta tabela ordena pela data E pelo id (sem o id, linhas da mesma hora podem
      // trocar de pagina entre uma consulta e outra — o banco nao promete a ordem delas)
      const paginadas = rest.pedidos.slice(antes).map((p) => decodeURIComponent(String(p.caminho || ''))).filter((c) => c.includes('/' + e.tabela + '?') && /offset=|limit=1000/.test(c));
      ok(paginadas.length >= 2 && paginadas.every((c) => new RegExp('order=' + e.data + '\\.desc,id\\.desc').test(c)),
        '⚠️ A310 ' + e.nome + ': as ' + paginadas.length + ' leituras em paginas ordenam pela data e pelo id (o desempate)' + (paginadas.length ? '' : ' — nenhuma leitura paginada vista'));
      const abertas = (l) => (l || []).filter((d) => d.status !== 'concluido');
      const tem = (l, sh) => (l || []).some((d) => d.shipment_id === sh);
      ok(r.status === 200 && j.ok === true, '  a lista do admin respondeu (' + r.status + ' ' + String(r.corpo).slice(0, 120).replace(/\s+/g, ' ') + ')');
      ok(tem(j.aprovadas, 'VELHA-A1'), '⚠️ A310 ' + e.nome + ': a aprovada de janeiro esta na fila (ficava atras dos registros mais novos)');
      ok(tem(j.problemas, 'VELHA-P1'), '⚠️ A310 ' + e.nome + ': o problema de janeiro esta na fila');
      ok(tem(j.divergentes, 'VELHA-D1'), '⚠️ A310 ' + e.nome + ': a divergente de janeiro esta na fila');
      const probs = abertas(j.problemas);
      ok(probs.length === 1101 && new Set(probs.map((d) => String(d.id))).size === 1101, '⚠️ A310 ' + e.nome + ': os 1.101 problemas pendentes vem todos, uma vez cada (vieram ' + probs.length + ')');
      const aprovAbertas = abertas(j.aprovadas).length;
      if (e.nome === 'GOOD') {
        ok(aprovAbertas === 1, '  GOOD: uma aprovada pendente (a de janeiro): ' + aprovAbertas);
        const conc = (j.aprovadas || []).filter((d) => d.status === 'concluido').length;
        ok(conc === 1000, '  GOOD: os concluidos seguem sendo os 1.000 mais recentes (historico da tela): ' + conc);
        ok(j.total === 1103 + 1000, '  GOOD: o total soma o que veio (' + j.total + ')');
      } else {
        ok(aprovAbertas === 1 && (j.aprovadas || []).length === 1, '  ' + e.nome + ': os concluidos nao entram na fila da fabrica (como antes)');
        ok(j.total === 1103 && Array.isArray(j.filas_incompletas) && j.filas_incompletas.length === 0, '⚠️ A310 ' + e.nome + ': o total e o da fila inteira — 1.103, nao o tamanho da pagina (' + j.total + ')');
      }
    }
    const errosBanco = rest.pedidos.filter((p) => p.status >= 400);
    ok(errosBanco.length === 0, '  nenhuma consulta recusada pelo PostgREST de verdade' + (errosBanco.length ? ': ' + errosBanco.slice(0, 3).map((p) => p.status + ' ' + p.caminho + ' ' + String(p.erro || '').slice(0, 100)).join(' | ') : ''));
  } catch (err) {
    falhas++; console.log('FALHA ' + ((err && err.stack) || err));
    if (s && s.fimDoLog) console.log(s.fimDoLog());
  } finally {
    if (s) await s.matar();
    if (rest) rest.parar();
    if (pg) pg.parar();
  }
  console.log(falhas === 0 ? '\n✅ a fila fiscal vem inteira: a pendencia antiga nao some' : '\n❌ ' + falhas + ' falha(s)');
  process.exit(falhas === 0 ? 0 : 1);
})();
