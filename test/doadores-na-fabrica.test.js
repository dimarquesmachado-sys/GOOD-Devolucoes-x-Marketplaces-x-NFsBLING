'use strict';
// 22/12/2026 — Codex A292: "A CONSULTA DE DOADORES NUNCA PREENCHE O BLOCO DE CONSERTO NA AMB E NA GIRASSOL".
//
// A tela de triagem (public/js/triagem.js › consultarDefeitosMesmoSku — a mesma nas tres empresas) le `itens` com
// `local`, `qtd`, `defeito`, `origem` e `pecas_retiradas`. A fabrica (AMB/Girassol) respondia `unidades` com as colunas
// cruas: a tela nao achava `itens` e escondia o bloco "ja tenho este SKU em defeito", mesmo com doador guardado. E o
// filtro dela incluia a triagem PENDENTE — so trocar o nome ofereceria doador antes da NF de devolucao.
//
// O teste da ficha: um doador disponivel, um pendente e um ja recuperado; abrir Problema nas tres empresas.
//   A. o server.js de verdade, nas tres: so o disponivel volta, no formato da tela, com local e as retiradas de antes;
//      o pendente, o recuperado por PEDIDO, o recuperado pelo tipo e o excluido ficam fora; outro SKU nao entra;
//   B. sem conseguir ler os pedidos, a rota NAO devolve lista (peca ja recuperada nao vira doadora por falha do banco);
//   C. a funcao DE PRODUCAO da tela, rodando sobre a resposta de cada empresa, MOSTRA o bloco e monta a opcao do doador.
// Marcador estavel: [DOADORES-A292]. Roda com: node test/doadores-na-fabrica.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

// o MESMO cenario em cada empresa, no vocabulario do banco dela
function cenario(data, fabrica) {
  const base = (id, extra) => Object.assign({ id, produto_sku: 'LIXA-80', produto_titulo: 'Lixadeira 80', localizacao: 'DEF-0' + id, defeito_qtd: 1,
    problema_descricao: '[Reportado por esto] motor queimado ' + id, estado_atual: null, shipment_id: 'S' + id, [data]: '2026-12-0' + id + 'T10:00:00Z' }, extra);
  return [
    base(1, { tipo: 'problema', status: 'concluido', defeito_qtd: 2 }),                                  // DISPONIVEL (com 2 retiradas)
    base(2, fabrica ? { tipo: 'devolucao', status: 'problema' } : { tipo: 'problema', status: 'delivered' }),   // PENDENTE: triagem sem a NF
    base(3, { tipo: 'problema', status: 'concluido' }),                                                  // ja RECUPERADO por pedido autorizado
    base(4, { tipo: 'recuperado', status: 'concluido' }),                                                // recuperado pelo tipo da linha
    base(5, { tipo: 'problema', status: 'concluido', estado_atual: 'REGISTRO EXCLUIDO por dono' }),      // excluido (a marca)
    base(6, { tipo: 'problema', status: 'concluido', produto_sku: 'OUTRO-SKU' }),                        // outro produto
    base(7, { tipo: 'problema', status: 'concluido' }),                                                  // descartado por pedido concluido
    base(8, fabrica ? { tipo: 'defeito_estoque', status: null } : { tipo: 'problema', status: 'concluido', shipment_id: 'DEF-8' }),   // DISPONIVEL: lancado direto no estoque de defeitos
  ];
}
const pedidosDe = () => [{ id: 1, defeito_id: 3, tipo: 'recuperado', status: 'autorizado' }, { id: 2, defeito_id: 7, tipo: 'descarte', status: 'concluido' },
  { id: 3, defeito_id: 1, tipo: 'recuperado', status: 'pendente' }];   // pedido ainda PENDENTE nao tira o doador
const pecasDe = () => [{ id: 1, defeito_id: 1, peca: 'carcaca', quem: 'esto', criado_em: '2026-12-10T10:00:00Z', usada_em: 'X1' },
  { id: 2, defeito_id: 1, peca: 'cabo', quem: 'esto', criado_em: '2026-12-11T10:00:00Z', usada_em: 'X2' }];

// a funcao DE PRODUCAO da tela, com um documento minimo
async function telaMostra(resposta) {
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'triagem.js'), 'utf8');
  const ini = fonte.indexOf('async function consultarDefeitosMesmoSku()');
  const fim = fonte.indexOf('function toggleConserto()', ini);
  if (!(ini >= 0 && fim > ini)) throw new Error('marcadores da funcao da tela nao encontrados');
  // (22/12, depois do A293 — PR #693) a tela so aceita a resposta com o modal do Problema ABERTO: o documento minimo tem o modal aberto
  const el = {}; const pega = (id) => (el[id] = el[id] || { innerHTML: '', style: { display: 'none' }, classList: { contains: () => true } });
  const caixa = { window: { APP_BASE: '' }, document: { getElementById: pega }, encodeURIComponent,
    montarPayloadTriagem: () => ({ produto_sku: 'LIXA-80' }), fetch: async () => ({ json: async () => resposta }) };
  vm.createContext(caixa);
  vm.runInContext(fonte.slice(ini, fim) + '\nthis.rodar = consultarDefeitosMesmoSku;', caixa);
  await caixa.rodar();
  return { visivel: pega('jaTenhoDefeito').style.display === '', lista: pega('jaTenhoLista').innerHTML, opcoes: pega('conDoador').innerHTML };
}

(async () => {
  const pg = await subirPostgrest({ tabelas: {
    devolucoes: cenario('created_at', false), defeito_pedidos: pedidosDe(), pecas_retiradas: pecasDe(),
    devolucoes_amb: cenario('criado_em', true), defeito_pedidos_amb: pedidosDe(), pecas_retiradas_amb: pecasDe(),
    devolucoes_girassol: cenario('criado_em', true), defeito_pedidos_girassol: pedidosDe(), pecas_retiradas_girassol: pecasDe(),
  } });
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
    for (const emp of [{ nome: 'GOOD', rota: '', pedidos: 'defeito_pedidos' }, { nome: 'AMB', rota: '/amb', pedidos: 'defeito_pedidos_amb' }, { nome: 'Girassol', rota: '/girassol', pedidos: 'defeito_pedidos_girassol' }]) {
      const login = await s.pedir(emp.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: 'esto', senha: 's1' } });
      const cookie = ((login.headers['set-cookie'] || []).find((x) => /^sessao/.test(x)) || '').split(';')[0];
      ok(login.status === 200 && cookie, emp.nome + ': o estoquista entra');

      // A. so o disponivel, no formato da tela
      const r = await s.pedir(emp.rota + '/api/defeitos/por-sku?sku=LIXA-80', { cookie });
      let j = {}; try { j = JSON.parse(r.corpo); } catch (e) { /* fica vazio */ }
      ok(r.status === 200 && j.ok === true && Array.isArray(j.itens), '[DOADORES-A292] ' + emp.nome + ': a rota responde `itens` (a lista que a tela le): ' + r.corpo.slice(0, 110));
      const ids = (j.itens || []).map((x) => x.id);
      ok(JSON.stringify(ids) === '[8,1]', '[DOADORES-A292] ' + emp.nome + ': so os doadores DISPONIVEIS (8, lancado no estoque de defeitos, e 1) — o pendente (2), o recuperado por pedido (3) e pelo tipo (4), o excluido (5), o outro SKU (6) e o descartado (7) ficam fora: ' + JSON.stringify(ids));
      const d = (j.itens || []).find((x) => x.id === 1) || {};
      const e8 = (j.itens || []).find((x) => x.id === 8) || {};
      ok(e8.origem === 'estoque' && e8.local === 'DEF-08' && Array.isArray(e8.pecas_retiradas) && e8.pecas_retiradas.length === 0, '  o lancado direto no estoque de defeitos vem como origem "estoque", sem retiradas: ' + JSON.stringify({ origem: e8.origem, local: e8.local }));
      ok(d.local === 'DEF-01' && d.qtd === 2 && d.sku === 'LIXA-80' && d.produto === 'Lixadeira 80' && d.defeito === 'motor queimado 1' && d.origem === 'devolucao',
        '  com o local, a quantidade e o defeito sem o carimbo de quem reportou: ' + JSON.stringify({ local: d.local, qtd: d.qtd, defeito: d.defeito, origem: d.origem }));
      ok(JSON.stringify((d.pecas_retiradas || []).map((p) => p.peca).sort()) === '["cabo","carcaca"]' && (d.pecas_retiradas || []).every((p) => p.quem === 'esto' && p.quando),
        '  e as pecas que ja sairam dele: ' + JSON.stringify(d.pecas_retiradas));
      ok(j.unidades === undefined, '  sem a lista antiga `unidades` (ninguem a lia)');

      // C. a tela, de verdade
      const t = await telaMostra(j);
      ok(t.visivel, '[DOADORES-A292] ' + emp.nome + ': a tela MOSTRA o bloco "ja tenho este SKU em defeito" (era o que nunca aparecia na fabrica)');
      ok(/DEF-01/.test(t.lista) && /motor queimado 1/.test(t.lista) && /já saiu daqui: /.test(t.lista) && /carcaca/.test(t.lista), '  com o local, o defeito e o que ja saiu: ' + t.lista.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120));
      ok(/<option value="1">DEF-01 — motor queimado 1<\/option>/.test(t.opcoes) && /<option value="8">/.test(t.opcoes) && !/value="[2-7]"/.test(t.opcoes), '  e as opcoes de doador pro conserto sao so as dos disponiveis: ' + t.opcoes);

      const semSku = await s.pedir(emp.rota + '/api/defeitos/por-sku?sku=NAO-TENHO', { cookie });
      ok(/"itens":\[\]/.test(semSku.corpo) && !(await telaMostra(JSON.parse(semSku.corpo))).visivel, '  SKU sem nada guardado: lista vazia e o bloco fica escondido');

      // B. sem os pedidos, nao ha lista
      pg.ganchos.interceptar = (p) => (p.metodo === 'GET' && p.tabela === emp.pedidos ? { status: 500, corpo: { message: 'statement timeout' } } : null);
      const f = await s.pedir(emp.rota + '/api/defeitos/por-sku?sku=LIXA-80', { cookie });
      pg.ganchos.interceptar = null;
      let jf = {}; try { jf = JSON.parse(f.corpo); } catch (e) { /* fica vazio */ }
      ok(jf.ok === false && !(jf.itens && jf.itens.length), '[DOADORES-A292] ' + emp.nome + ': sem conseguir ler os pedidos, NAO devolve doador (o ja recuperado nao volta por falha do banco): ' + f.status + ' ' + f.corpo.slice(0, 90));
      ok(!(await telaMostra(jf)).visivel, '  e a tela segue sem o bloco');
    }
    const semLogin = await s.pedir('/amb/api/defeitos/por-sku?sku=LIXA-80');
    ok(semLogin.status === 401 || semLogin.status === 403, 'sem login a rota continua fechada (' + semLogin.status + ')');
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
