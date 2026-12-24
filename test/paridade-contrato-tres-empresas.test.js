'use strict';
// Codex A323 (auditoria de 14/12/2026) — OS TESTES DE PARIDADE ACEITAVAM CONTRATOS INCOMPATIVEIS ENTRE A GOOD E A FABRICA.
// O teste da tela unica (tela-unica-contrato-api) prova que a ROTA existe dos dois lados — e passava com a GOOD
// respondendo a lista como `itens` e a fabrica como `unidades` (A292). O do par dividido conferia a gravacao, sem
// atravessar a conclusao e a recuperacao.
// Aqui o MESMO cenario roda nas tres instancias de verdade (server.js → PostgREST real → PostgreSQL com o schema de
// producao), na ordem dos passos ate a peca virar doadora e ter a recuperacao pedida e decidida:
//   triagem dividida com DOIS produtos com defeito → fila do admin → conclusao → doadores por SKU → lista de defeitos →
//   pedido de recuperacao com doador → pedidos → decisao do admin → ficha → doadores de novo.
// Em cada passo a RESPOSTA e comparada entre as tres: mesmo status e a mesma FORMA (os mesmos campos, com o mesmo tipo de
// valor). O id e comparado como "id": na GOOD e uuid, na fabrica e numero — e os dois tem que atravessar todos os passos.
// O que a tela (public/js/triagem.js, a mesma das tres) le de cada resposta tambem e conferido campo a campo.
// Precisa do PostgreSQL 16 e baixa o PostgREST fixado. Roda com: node test/paridade-contrato-tres-empresas.test.js
const { subirPostgres } = require('./_postgres-descartavel');
const { subirPostgrestReal } = require('./_postgrest-real');
const { subir } = require('./_boot-real');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const json = (r) => { try { return JSON.parse(r.corpo); } catch (e) { return null; } };

const EMPRESAS = [
  { nome: 'GOOD', rota: '', sufixo: '', cookie: 'sessao', uuid: true },
  { nome: 'AMB', rota: '/amb', sufixo: '_amb', prefixo: 'AMB_', cookie: 'sessao_amb', uuid: false },
  { nome: 'Girassol', rota: '/girassol', sufixo: '_girassol', prefixo: 'GIRASSOL_', cookie: 'sessao_girassol', uuid: false },
];
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A FORMA de uma resposta: os campos e o TIPO de cada valor (nunca o valor). Lista = a forma dos elementos, unidas.
// Campo de id (`id`, `…_id`) vira "id" seja uuid ou numero. `fora` tira campos que sao a LINHA CRUA do banco de cada
// empresa (as tabelas tem colunas diferentes de proposito) — o contrato e o que vem ao lado dela.
function forma(v, chave, fora) {
  if (v === null || v === undefined) return 'nulo';
  if (Array.isArray(v)) { const fs = [...new Set(v.map((x) => JSON.stringify(forma(x, chave, fora))))].sort(); return { lista: fs.map((x) => JSON.parse(x)) }; }
  if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) { if (fora && fora.includes(k)) continue; o[k] = forma(v[k], k, fora); } return o; }
  if (chave && /(^|_)id$/.test(chave) && (typeof v === 'number' || (typeof v === 'string' && (RE_UUID.test(v) || /^\d+$/.test(v))))) return 'id';
  return typeof v === 'string' ? 'texto' : typeof v;   // number | boolean
}
// DIFERENCA CONHECIDA, escrita aqui pra nao ficar escondida: campo que so um lado devolve e que a tela NAO le. Cada linha
// tem que continuar verdadeira (o teste confere que a tela nao le o campo) — no dia em que a tela passar a ler, a GOOD
// tem que devolver tambem, e a linha sai daqui.
const SO_DE_UM_LADO = {
  'triagem dividida': ['canibalizacao'],   // so a fabrica (compat-AMB.js): "outras unidades com defeito do mesmo SKU"; a tela usa /api/defeitos/por-sku pra isso
};
const tem = (o, campos) => campos.filter((c) => !(o && Object.prototype.hasOwnProperty.call(o, c)));

(async () => {
  // a peca de comparar: prova que ela PEGA o que a ficha descreve, antes de confiar nela
  {
    const a = forma({ ok: true, itens: [{ id: 'd9837a55-6da0-4fca-8705-955b69a4ace8', local: 'A', qtd: 1 }] });
    const b = forma({ ok: true, itens: [{ id: 7, local: 'B', qtd: 3 }] });
    const c = forma({ ok: true, unidades: [{ id: 7, local: 'B', qtd: 3 }] });
    const d = forma({ ok: true, itens: [{ id: 7, local: 'B', qtd: '3' }] });
    ok(JSON.stringify(a) === JSON.stringify(b), '  a forma nao olha o valor, e id uuid = id numero');
    ok(JSON.stringify(a) !== JSON.stringify(c) && JSON.stringify(a) !== JSON.stringify(d), '⚠️ A323: trocar o NOME da lista (itens → unidades) ou o TIPO de um campo muda a forma');
  }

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

    const roteiro = {};   // empresa → [{ passo, status, forma }]
    for (const [i, e] of EMPRESAS.entries()) {
      console.log('\n── ' + e.nome);
      const passos = roteiro[e.nome] = [];
      const login = async (u, p) => { const r = await s.pedir(e.rota + '/api/auth/login', { metodo: 'POST', corpo: { usuario: u, senha: p } }); return ((r.headers['set-cookie'] || []).find((x) => x.startsWith(e.cookie + '=')) || '').split(';')[0]; };
      const esto = await login('esto', 's1'), dono = await login('dono', 's2');
      const pedir = async (passo, caminho, opc, fora) => {
        const r = await s.pedir(e.rota + caminho, opc);
        const j = json(r);
        passos.push({ passo, status: r.status, forma: forma(j, null, (fora || []).concat(SO_DE_UM_LADO[passo] || [])) });
        return { st: r.status, j: j || {} };
      };
      const foto = (k) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/paridade-' + i + '-' + k + '.jpg';
      const corpo = { marketplace: 'mercadolivre', order_id: '3000099' + i + '00000001', shipment_id: '59' + i + '000000001', tracking: 'TRKP' + i, buyer_nome: 'Cliente de teste',
        produto_sku: 'PAR-A', produto_titulo: 'Luminaria', produto_qtd: 3, produto_valor_unit: 30, nf_numero: '88001', nf_serie: '1',
        descricao: 'globo trincado', localizacao: 'DEF-B2', fotos: [1, 2, 3, 4, 5, 6].map(foto), grupo_triagem: 'grp-paridade-' + i + '-a1b2c3d4',
        itens_devolvidos: [{ sku: 'PAR-A', titulo: 'Luminaria', qtd: 2, valor_unit: 30, boas: 1 }, { sku: 'PAR-B', titulo: 'Abajur', qtd: 1, valor_unit: 80, boas: 0 }] };

      // 1. a triagem: dois produtos com defeito no mesmo pacote = duas fichas + as boas
      const t = await pedir('triagem dividida', '/api/triagem/dividida', { metodo: 'POST', cookie: esto, corpo }, ['registro', 'registros']);
      const fichas = t.j.problemas || [];
      const A = fichas[0] && fichas[0].id, B = fichas[1] && fichas[1].id;
      ok(t.st === 200 && t.j.ok === true && fichas.length === 2 && A != null && B != null && t.j.aprovado && t.j.aprovado.id != null, '  a triagem gravou 2 fichas de defeito + as boas (' + t.st + ')');
      ok(e.uuid ? (RE_UUID.test(String(A)) && RE_UUID.test(String(B))) : (Number.isInteger(A) && Number.isInteger(B)), '⚠️ A323 ' + e.nome + ': o id e ' + (e.uuid ? 'uuid' : 'numero') + ' e atravessa todos os passos abaixo (' + String(A).slice(0, 13) + ')');

      // 2. antes da conclusao a peca ainda nao e doadora
      const antes = await pedir('doadores antes de concluir', '/api/defeitos/por-sku?sku=PAR-A', { cookie: esto });
      ok(antes.st === 200 && Array.isArray(antes.j.itens) && antes.j.itens.length === 0, '  antes de concluir: nenhuma peca oferecida como doadora');

      // 3. a fila do admin e a conclusao das duas fichas
      const fila = await pedir('fila do admin', '/api/admin/devolucoes', { cookie: dono }, ['aprovadas', 'problemas', 'divergentes', 'filas_incompletas']);
      const naFila = (id) => (fila.j.problemas || []).some((x) => String(x.id) === String(id));
      ok(fila.st === 200 && naFila(A) && naFila(B), '  as duas fichas estao na fila de problemas do admin');
      for (const [n, id] of [['A', A], ['B', B]]) {
        const c = await pedir('concluir a ficha ' + n, '/api/admin/concluir/' + id, { metodo: 'PUT', cookie: dono });
        ok(c.st === 200 && c.j.ok === true, '  ficha ' + n + ' concluida (' + c.st + ')');
      }
      const sumiu = await pedir('concluir um card que nao existe', '/api/admin/concluir/' + (e.uuid ? '00000000-0000-4000-8000-000000000000' : '99999999'), { metodo: 'PUT', cookie: dono });
      ok(sumiu.st === 404 && sumiu.j.ok === false, '  card que nao existe: 404 nas tres (' + sumiu.st + ')');

      // 4. depois de concluida, a peca e doadora — e a tela le estes campos
      const dep = await pedir('doadores depois de concluir', '/api/defeitos/por-sku?sku=PAR-A', { cookie: esto });
      const it = (dep.j.itens || [])[0];
      const falta = tem(it, ['id', 'local', 'qtd', 'origem', 'defeito', 'pecas_retiradas']);
      ok(dep.st === 200 && (dep.j.itens || []).length === 1 && String(it.id) === String(A) && falta.length === 0 && it.local === 'DEF-B2' && it.qtd === 1 && it.origem === 'devolucao' && Array.isArray(it.pecas_retiradas),
        '⚠️ A323 ' + e.nome + ': a consulta de doadores responde `itens` com o que a tela le (id, local, qtd, origem, defeito, pecas_retiradas)' + (falta.length ? ' — faltam: ' + falta.join(', ') : ''));

      // 5. a lista de defeitos: as duas fichas, uma por produto
      const lista = await pedir('lista de defeitos', '/api/defeitos/lista', { cookie: esto });
      const daLista = (id) => (lista.j.itens || []).find((x) => String(x.id) === String(id));
      ok(lista.st === 200 && daLista(A) && daLista(B) && daLista(A).sku === 'PAR-A' && daLista(B).sku === 'PAR-B' && daLista(A).quantidade === 1 && daLista(A).situacao === 'defeito' && lista.j.contagem.defeito === 2,
        '⚠️ A323 ' + e.nome + ': as duas fichas (PAR-A e PAR-B, 1 peca cada) na lista de defeitos depois da conclusao');

      // 6. o pedido de recuperacao da A, tirando uma parte da B
      const ped = await pedir('pedir a recuperacao', '/api/defeitos/pedido', { metodo: 'POST', cookie: esto, corpo: { tipo: 'recuperado', defeito_id: A, sku: 'PAR-A', titulo: 'Luminaria', quantidade: 1, solicitacao: 'envio-paridade-' + i + '-0001', doadores: [{ defeito_id: B, peca: 'cupula' }] } });
      const idPedido = ped.j.pedido && ped.j.pedido.id;
      ok(ped.st === 200 && ped.j.ok === true && idPedido != null && String(ped.j.pedido.defeito_id) === String(A) && String(ped.j.pedido.doadores[0].defeito_id) === String(B), '  pedido de recuperacao gravado, com a ficha e o doador certos');
      const peds = await pedir('pedidos do admin', '/api/defeitos/pedidos', { cookie: dono });
      ok(peds.st === 200 && (peds.j.pedidos || []).some((x) => String(x.id) === String(idPedido) && x.status === 'pendente') && Number.isInteger(peds.j.pendentes) && peds.j.pendentes >= 1, '  o pedido aparece pendente pro admin');

      // 7. a retirada ficou anotada no doador, e a tela mostra "ja saiu daqui"
      const doB = await pedir('doadores do outro produto', '/api/defeitos/por-sku?sku=PAR-B', { cookie: esto });
      const itB = (doB.j.itens || [])[0];
      ok(doB.st === 200 && itB && String(itB.id) === String(B) && (itB.pecas_retiradas || []).length === 1 && itB.pecas_retiradas[0].peca === 'cupula', '⚠️ A323 ' + e.nome + ': a peca que saiu do doador aparece nele (pecas_retiradas[].peca)');

      // 8. o estoquista nao decide; o admin recusa (a autorizacao lanca estoque no Bling, que este teste nao alcanca)
      const semPoder = await pedir('estoquista tenta decidir', '/api/defeitos/pedido/' + idPedido + '/decidir', { metodo: 'POST', cookie: esto, corpo: { acao: 'recusar' } });
      ok(semPoder.st === 403, '  o estoquista nao decide o pedido (403)');
      const dec = await pedir('admin decide o pedido', '/api/defeitos/pedido/' + idPedido + '/decidir', { metodo: 'POST', cookie: dono, corpo: { acao: 'recusar', obs: 'peca sem conserto' } });
      ok(dec.st === 200 && dec.j.ok === true, '  o admin decide (' + dec.st + ' ' + JSON.stringify(dec.j).slice(0, 120) + ')');
      const dec2 = await pedir('admin decide de novo', '/api/defeitos/pedido/' + idPedido + '/decidir', { metodo: 'POST', cookie: dono, corpo: { acao: 'recusar' } });
      ok(dec2.st !== 200 || dec2.j.ok === false, '  decidir de novo o mesmo pedido nao passa (' + dec2.st + ')');

      // 9. a ficha le tudo de volta
      const f = await pedir('ficha da peca', '/api/defeitos/ficha/' + A, { cookie: esto });
      ok(f.st === 200 && f.j.ok === true && String(f.j.item.id) === String(A) && (f.j.fotos || []).length === 6 && (f.j.pedidos || []).length === 1 && f.j.item.status === 'concluido',
        '⚠️ A323 ' + e.nome + ': a ficha mostra a peca, as 6 fotos e o pedido decidido — ' + JSON.stringify({ fotos: (f.j.fotos || []).length, pedidos: (f.j.pedidos || []).length, status: f.j.item && f.j.item.status }));
      const fB = await pedir('ficha do doador', '/api/defeitos/ficha/' + B, { cookie: esto });
      ok(fB.st === 200 && (fB.j.pecas_retiradas || []).some((x) => x.peca === 'cupula'), '  a ficha do doador mostra a parte que saiu dele');
    }

    // as diferencas declaradas continuam sendo campos que a tela compartilhada nao le
    {
      const fs = require('fs'); const path = require('path');
      const telas = ['triagem.js', 'busca.js', 'bipagem.js'].map((n) => path.join(__dirname, '..', 'public', 'js', n)).filter((x) => fs.existsSync(x)).map((x) => fs.readFileSync(x, 'utf8')).join('\n');
      for (const campo of [].concat(...Object.values(SO_DE_UM_LADO))) {
        ok(telas.length > 1000 && !new RegExp('\\.' + campo + '\\b').test(telas), '  a diferenca declarada "' + campo + '" continua sendo um campo que a tela das tres NAO le');
      }
    }

    // ── o contrato: o mesmo passo responde igual nas tres ──
    console.log('\n── a mesma resposta nas tres empresas');
    const ref = roteiro.GOOD;
    ok(ref.length >= 16, '  ' + ref.length + ' passos comparados');
    for (const e of EMPRESAS.slice(1)) {
      const outra = roteiro[e.nome] || [];
      ok(outra.length === ref.length && outra.every((p, k) => p.passo === ref[k].passo), '  ' + e.nome + ': os mesmos ' + ref.length + ' passos, na mesma ordem');
      for (let k = 0; k < ref.length; k++) {
        const g = ref[k], o = outra[k] || {};
        const igual = g.status === o.status && JSON.stringify(g.forma) === JSON.stringify(o.forma);
        let onde = '';
        if (!igual) {
          const a = JSON.stringify(g.forma), b = JSON.stringify(o.forma); let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
          onde = ' — GOOD ' + g.status + ' …' + a.slice(Math.max(0, p - 40), p + 60) + ' × ' + e.nome + ' ' + o.status + ' …' + b.slice(Math.max(0, p - 40), p + 60);
        }
        ok(igual, '⚠️ A323 "' + g.passo + '": GOOD e ' + e.nome + ' respondem com o mesmo status e a mesma forma' + onde);
      }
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
