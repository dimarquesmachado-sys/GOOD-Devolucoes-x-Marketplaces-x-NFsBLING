'use strict';
// 22/12/2026 — auditoria do Codex A298: "REGISTRO TARDIO PODE APAGAR UM VINCULO MAIS RECENTE OU CONFIRMAR UM CARTAO AUSENTE".
// O teste da ficha, no server.js de verdade (GOOD, AMB e Girassol) com o PostgREST falso:
//   · trocar uma NF ja vinculada por outra era ACEITO nas tres — agora 409, o card fica com a que tinha;
//   · com o card apagado, a GOOD respondia HTTP 200 ok:true (a extensao tirava a pendencia) e a fabrica 200 ok:false —
//     agora as tres respondem 404 ok:false, o mesmo formato;
//   · o mesmo documento de novo e repeticao valida (200 ok:true, nada muda).
// Marcador estavel: [REGISTRO-A298]. Roda com: node test/registro-nf-devolucao-condicional.test.js
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { subir } = require('./_boot-real');
const { registrarNFDevolucao } = require('../lib/registro-nf-devolucao');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const cards = (col) => [
  { id: 1, tipo: 'devolucao', status: 'aprovado', nf_numero: '100', nf_devolucao_id_bling: null, nf_devolucao_numero: null, [col]: '2026-12-01T10:00:00Z' },
  { id: 2, tipo: 'devolucao', status: 'aprovado', nf_numero: '200', nf_devolucao_id_bling: '9001', nf_devolucao_numero: '501', [col]: '2026-12-01T10:00:00Z' },
  { id: 3, tipo: 'devolucao', status: 'aprovado', nf_numero: '300', nf_devolucao_id_bling: null, nf_devolucao_numero: '(ver Bling)', [col]: '2026-12-01T10:00:00Z' },
  { id: 4, tipo: 'devolucao', status: 'aprovado', nf_numero: '400', nf_devolucao_id_bling: null, nf_devolucao_numero: '777', [col]: '2026-12-01T10:00:00Z' },
  { id: 5, tipo: 'devolucao', status: 'aprovado', nf_numero: '500', nf_devolucao_id_bling: '9100', nf_devolucao_numero: '', [col]: '2026-12-01T10:00:00Z' },
];

(async () => {
  const pg = await subirPostgrest({ tabelas: { devolucoes: cards('created_at'), devolucoes_amb: cards('criado_em'), devolucoes_girassol: cards('criado_em') } });
  const env = {
    SUPABASE_URL: pg.url, SUPABASE_KEY: 'k-good', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k-good',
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
    for (const emp of [{ nome: 'GOOD', rota: '', tab: 'devolucoes' }, { nome: 'AMB', rota: '/amb', tab: 'devolucoes_amb' }, { nome: 'Girassol', rota: '/girassol', tab: 'devolucoes_girassol' }]) {
      const login = await s.pedir(emp.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'dono', senha: 's2' } });
      const cookie = (login.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
      const card = (id) => pg.tabela(emp.tab).find((x) => x.id === id);
      const reg = async (id, corpo) => { const r = await s.pedir(emp.rota + '/api/admin/registrar-devolucao-gerada/' + id, { metodo: 'PUT', cookie, corpo }); let j = {}; try { j = JSON.parse(r.corpo); } catch (e) { /* vazio */ } return { status: r.status, j }; };
      console.log('\n── ' + emp.nome);

      let r = await reg(1, { nf_devolucao_id_bling: '8001', nf_devolucao_numero: '450' });
      ok(r.status === 200 && r.j.ok === true && card(1).nf_devolucao_id_bling === '8001' && card(1).nf_devolucao_numero === '450', emp.nome + ': card sem NF de devolucao — registra (' + r.status + ')');
      r = await reg(1, { nf_devolucao_id_bling: '8001', nf_devolucao_numero: '450' });
      ok(r.status === 200 && r.j.ok === true && r.j.repetido === true && card(1).nf_devolucao_id_bling === '8001', '[REGISTRO-A298] ' + emp.nome + ': o MESMO documento de novo e repeticao valida (200 ok, nada muda)');

      // o teste da ficha: trocar a NF ja vinculada por outra
      r = await reg(2, { nf_devolucao_id_bling: '9999', nf_devolucao_numero: '888' });
      ok(r.status === 409 && r.j.ok === false && r.j.conflito === true && card(2).nf_devolucao_id_bling === '9001' && card(2).nf_devolucao_numero === '501',
        '[REGISTRO-A298] ' + emp.nome + ': registro atrasado com OUTRA NF nao troca a do card (era aceito): ' + r.status + ', o card segue com a ' + card(2).nf_devolucao_numero);
      ok(/501/.test(r.j.erro || '') && /888/.test(r.j.erro || '') && /confira/i.test(r.j.erro || ''), '  e a resposta diz as duas notas e manda conferir: ' + String(r.j.erro || '').slice(0, 110));

      // o card com o "(ver Bling)" (numero que nao e nota) recebe a NF; o com numero de verdade diferente e conflito
      r = await reg(3, { nf_devolucao_id_bling: '8003', nf_devolucao_numero: '452' });
      ok(r.status === 200 && card(3).nf_devolucao_id_bling === '8003' && card(3).nf_devolucao_numero === '452', emp.nome + ': card com "(ver Bling)" no numero recebe a NF gerada (' + r.status + ')');
      r = await reg(4, { nf_devolucao_id_bling: '8004', nf_devolucao_numero: '999' });
      ok(r.status === 409 && card(4).nf_devolucao_numero === '777' && !card(4).nf_devolucao_id_bling, emp.nome + ': card com OUTRO numero informado a mao: conflito, nada muda (' + r.status + ')');
      r = await reg(4, { nf_devolucao_id_bling: '8004', nf_devolucao_numero: '777' });
      ok(r.status === 200 && r.j.ok === true && card(4).nf_devolucao_id_bling === '8004', '[REGISTRO-A298] ' + emp.nome + ': o mesmo numero ja informado, sem id — repeticao valida E completa o id do Bling (' + r.status + ', id ' + card(4).nf_devolucao_id_bling + ')');

      // o rascunho (sem numero) que foi emitido: a mesma nota, agora com numero — completa o card
      r = await reg(5, { nf_devolucao_id_bling: '9100', nf_devolucao_numero: '455' });
      ok(r.status === 200 && r.j.ok === true && card(5).nf_devolucao_id_bling === '9100' && card(5).nf_devolucao_numero === '455', emp.nome + ': o rascunho registrado sem numero ganha o numero quando a MESMA nota e emitida (' + card(5).nf_devolucao_numero + ')');
      r = await reg(5, { nf_devolucao_id_bling: '9100', nf_devolucao_numero: '' });
      ok(r.status === 200 && card(5).nf_devolucao_numero === '455', '  e um registro atrasado sem numero nao apaga o numero que o card ja tem');

      // o card apagado
      const t = pg.tabela(emp.tab); t.splice(t.findIndex((x) => x.id === 1), 1);
      r = await reg(1, { nf_devolucao_id_bling: '8001', nf_devolucao_numero: '450' });
      ok(r.status === 404 && r.j.ok === false && r.j.ausente === true && /SEM card/.test(r.j.erro || ''),
        '[REGISTRO-A298] ' + emp.nome + ': card que nao existe mais — 404 ok:false (a GOOD dizia 200 ok:true; a fabrica, 200 ok:false): ' + r.status + ' ' + JSON.stringify(r.j.ok));

      // o banco fora do ar
      pg.ganchos.interceptar = (p) => (p.tabela === emp.tab ? { status: 500, corpo: { message: 'statement timeout' } } : null);
      r = await reg(3, { nf_devolucao_id_bling: '8003', nf_devolucao_numero: '452' });
      pg.ganchos.interceptar = null;
      ok(r.status === 503 && r.j.ok === false, emp.nome + ': banco sem responder — 503 ok:false, nada confirmado (' + r.status + ')');
      r = await reg(3, {});
      ok(r.status === 400, '  sem os dados da NF: 400');
    }
  } catch (e) { ok(false, 'excecao: ' + (e && e.stack)); }
  await s.matar();

  // a corrida: o card ganha OUTRA NF entre a leitura e a gravacao (so o id; e so o numero, informado a mao)
  {
    const dbc = createClient(pg.url, 'k', { auth: { persistSession: false } });
    for (const [id, entra, rotulo] of [[50, { nf_devolucao_id_bling: '7000' }, 'o id de outra NF'], [51, { nf_devolucao_numero: '600' }, 'o numero de outra NF']]) {
      pg.tabela('devolucoes').push({ id, nf_devolucao_id_bling: null, nf_devolucao_numero: null });
      let feito = false;
      pg.ganchos.interceptar = (p) => { if (p.metodo === 'PATCH' && p.tabela === 'devolucoes' && !feito) { feito = true; Object.assign(pg.tabela('devolucoes').find((x) => x.id === id), entra); } return null; };
      const r = await registrarNFDevolucao(dbc, 'devolucoes', id, { idBling: '7001', numero: '601' });
      pg.ganchos.interceptar = null;
      const c = pg.tabela('devolucoes').find((x) => x.id === id);
      ok(r.status === 409 && c.nf_devolucao_id_bling !== '7001' && c.nf_devolucao_numero !== '601', '[REGISTRO-A298] corrida: ' + rotulo + ' entra no card entre a leitura e a gravacao — a gravacao condicional nao passa por cima (' + r.status + ')');
    }
  }
  // o card some entre a leitura e a gravacao que completa o numero/id: nao confirma (le de novo -> 404)
  {
    const dbc = createClient(pg.url, 'k', { auth: { persistSession: false } });
    for (const [id, linha, rotulo] of [[60, { nf_devolucao_id_bling: '7100', nf_devolucao_numero: null }, 'completar o numero'], [61, { nf_devolucao_id_bling: null, nf_devolucao_numero: '620' }, 'completar o id']]) {
      pg.tabela('devolucoes').push(Object.assign({ id }, linha));
      let feito = false;
      pg.ganchos.interceptar = (p) => { if (p.metodo === 'PATCH' && p.tabela === 'devolucoes' && !feito) { feito = true; const t = pg.tabela('devolucoes'); t.splice(t.findIndex((x) => x.id === id), 1); } return null; };
      const r = await registrarNFDevolucao(dbc, 'devolucoes', id, { idBling: linha.nf_devolucao_id_bling || '7101', numero: linha.nf_devolucao_numero || '621' });
      pg.ganchos.interceptar = null;
      ok(r.status === 404 && r.corpo.ok === false, '[REGISTRO-A298] card apagado entre a leitura e a gravacao de ' + rotulo + ' — 404, nao confirma (' + r.status + ')');
    }
  }
  await pg.parar();
  console.log(falhas ? '\n=== ' + falhas + ' FALHA(S) ===' : '\n=== TODOS OS CASOS PASSARAM ===');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
