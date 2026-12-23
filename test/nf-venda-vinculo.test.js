'use strict';
// Codex A300 (auditoria de 14/12/2026) — A BUSCA DE REPARO DA GOOD DESCARTAVA A NOTA QUE O CLIENTE DO BLING ACHOU.
// A inclusao pela espreita e o reparo liam `rB.nf || rB.data`; a busca devolve `match` e `candidatas`. A nota era
// achada e jogada fora: o card ficava sem `nf_id_bling` e o reparo dizia "nao achados".
// Aqui roda o codigo de PRODUCAO: lib/nf-venda-vinculo.js em cima do lib/bling-buscas.js de verdade (o cliente do
// Bling real, so o transporte e de mentira) e o reparo gravando no PostgREST de teste.
// Roda com: node test/nf-venda-vinculo.test.js

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { subirPostgrest } = require('./_postgrest-falso');
const { entreMarcadores } = require('./_recorte');
const { criarResolvedorNFdaVenda, repararVinculoNF } = require('../lib/nf-venda-vinculo');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const chaveDe = (serie, numero) => '352612' + '12345678000199' + '55' + String(serie).padStart(3, '0') + String(numero).padStart(9, '0') + '1' + '12345678' + '9';

// o Bling de mentira: so o TRANSPORTE. notas = o que a conta tem; modo decide como ele responde
function bling(notas, modo = {}) {
  const pedidos = [];
  const chamarBling = async (url) => {
    pedidos.push(url);
    const u = new URL(url); const q = u.searchParams;
    if (/\/nfe\/\d+$/.test(u.pathname)) { const n = notas.find((x) => String(x.id) === u.pathname.split('/').pop()); return n ? { ok: true, status: 200, data: { data: n } } : { ok: false, status: 404, error: 'nao achei' }; }
    if (q.get('chaveAcesso')) {
      if (modo.chave === 'fora') return { ok: false, status: 429, error: 'limite de requisicoes' };
      if (modo.chave === 'ausente') return { ok: true, status: 200, data: { data: [] } };
      const l = notas.filter((x) => x.chaveAcesso === q.get('chaveAcesso'));
      return { ok: true, status: 200, data: { data: l.map((x) => (modo.listaSemChave ? Object.assign({}, x, { chaveAcesso: undefined }) : x)) } };
    }
    if (q.get('numero') && modo.paginas) return { ok: true, status: 200, data: { data: [] } };   // o filtro direto nao acha: vai pra varredura
    if (q.get('numero')) {
      if (modo.numero === 'fora') return { ok: false, status: 500, error: 'bling fora' };
      const alvo = q.get('numero').replace(/^0+/, '');
      const l = notas.filter((x) => String(x.numero).replace(/^0+/, '') === alvo && (!q.get('serie') || String(x.serie) === q.get('serie')));
      return { ok: true, status: 200, data: { data: l.map((x) => (modo.listaSemChave ? Object.assign({}, x, { chaveAcesso: undefined }) : x)) } };
    }
    if (modo.numero === 'fora') return { ok: false, status: 500, error: 'bling fora' };
    if (modo.paginas) {   // a varredura: 100 notas por pagina, sem fim; as de `notas` aparecem na pagina que `modo.paginas` disser
      const pg = Number(q.get('pagina'));
      const enchimento = Array.from({ length: 100 }, (_, i) => ({ id: 900000 + pg * 100 + i, numero: String(800000 + pg * 100 + i), serie: '1', situacao: 5, dataEmissao: '2026-11-01 10:00:00' }));
      return { ok: true, status: 200, data: { data: enchimento.concat(notas.filter((x) => modo.paginas[x.id] === pg)).slice(-100) } };
    }
    return { ok: true, status: 200, data: { data: [] } };   // a varredura por pagina: nada alem do filtro
  };
  const buscas = require('../lib/bling-buscas')({ chamarBling, buscarNFePorId: (id) => chamarBling('https://api.bling.com.br/Api/v3/nfe/' + id), buscarPedidoPorId: async () => ({ ok: false }), sleep: async () => {}, rotulo: 'teste' });
  return { pedidos, resolver: criarResolvedorNFdaVenda({ buscarNFPelaChave: buscas.buscarNFPelaChave, buscarNFnoBlingPorNumero: buscas.buscarNFnoBlingPorNumero }) };
}
const nota = (id, numero, serie, extra) => Object.assign({ id, numero: String(numero).padStart(6, '0'), serie: String(serie), situacao: 5, chaveAcesso: chaveDe(serie, numero), dataEmissao: '2026-12-01 10:00:00', linkDanfe: 'https://danfe/' + id }, extra || {});

(async () => {
  // ═══ 1. o resolvedor, com o cliente do Bling de verdade ═══
  {
    const N = [nota(111, 637, 1), nota(333, 637, 3, { dataEmissao: '2026-12-20 10:00:00' })];
    let b = bling(N);
    let r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111' && r.via === 'chave', '⚠️ A300: a nota que o cliente do Bling acha pela chave e DEVOLVIDA (antes: lida de `nf`/`data`, que nao existem) — ' + JSON.stringify({ e: r.estado, id: r.nf && r.nf.id, via: r.via }));
    r = await b.resolver({ chave: chaveDe(3, 637), numero: '637', serie: '3' });
    ok(r.estado === 'achada' && String(r.nf.id) === '333', '⚠️ mesmo numero em series diferentes: vem a da CHAVE (serie 3 → 333), nao a mais recente nem a primeira');

    // a busca pela chave falha; a do numero acha a candidata exata
    b = bling(N, { chave: 'fora' });
    r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111' && r.via === 'numero+chave', '⚠️ A300: chave fora do ar — a candidata exata da busca por numero vale (via ' + r.via + ')');

    // nada funciona: NAO e ausencia
    b = bling(N, { chave: 'fora', numero: 'fora' });
    r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado === 'indisponivel' && /limite de requisicoes/.test(r.motivo) && /bling fora/.test(r.motivo), '⚠️ A300: Bling fora do ar = INDISPONIVEL, com o motivo de cada busca (nao "nao achado") — ' + r.motivo);
    b = bling(N, { numero: 'fora' });
    r = await b.resolver({ chave: chaveDe(1, 999), numero: '999', serie: '1' });
    ok(r.estado === 'indisponivel', '⚠️ a chave respondeu "nao tem" mas a busca por numero caiu: ainda nao e ausencia (' + r.estado + ')');

    // o Bling respondeu as duas e a nota nao esta: ausente
    b = bling(N);
    r = await b.resolver({ chave: chaveDe(1, 999), numero: '999', serie: '1' });
    ok(r.estado === 'ausente', '  o Bling respondeu as duas buscas e a nota nao esta la: AUSENTE — ' + r.motivo);
    r = await b.resolver({ chave: chaveDe(2, 637), numero: '637', serie: '2' });
    ok(r.estado === 'ausente', '⚠️ existe o numero em OUTRAS series, mas nao a nota desta chave: ausente (nao vincula a vizinha)');

    // nota cancelada
    b = bling([nota(555, 700, 1, { situacao: 2 })]);
    r = await b.resolver({ chave: chaveDe(1, 700), numero: '700', serie: '1' });
    ok(r.estado === 'ausente' && /cancelada/.test(r.motivo), '  nota cancelada: ausente, dizendo por que — ' + r.motivo);

    // card SEM chave: numero + serie
    b = bling(N);
    r = await b.resolver({ chave: null, numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111' && r.via === 'numero+serie', '⚠️ card sem chave: numero + serie escolhe a nota da serie do card (111)');
    r = await b.resolver({ chave: null, numero: '637', serie: '2' });
    ok(r.estado === 'ausente', '  card sem chave, serie que nao existe: ausente');
    r = await b.resolver({ chave: null, numero: '637', serie: null });
    ok(r.estado === 'indisponivel', '⚠️ card sem chave e sem serie, duas notas: nao escolhe sozinho');
    b = bling([nota(111, 637, 1), nota(112, 637, 1, { chaveAcesso: chaveDe(1, 637).slice(0, 43) + '0' })]);
    r = await b.resolver({ chave: null, numero: '637', serie: '1' });
    ok(r.estado === 'indisponivel' && /2 notas vivas/.test(r.motivo), '⚠️ card sem chave, duas notas vivas na MESMA serie: nao chuta — ' + r.motivo);
    b = bling(N, { numero: 'fora' });
    r = await b.resolver({ chave: null, numero: '637', serie: '1' });
    ok(r.estado === 'indisponivel', '  card sem chave, Bling fora: indisponivel');
    // (Codex #715) serie ZERO e serie de verdade, nao "sem serie"
    b = bling([nota(100, 637, 0), nota(111, 637, 1)]);
    r = await b.resolver({ chave: null, numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111', '⚠️ Codex #715: nota de serie 0 na lista nao trava a escolha da serie 1 (' + r.estado + ')');
    r = await b.resolver({ chave: null, numero: '637', serie: '000' });
    ok(r.estado === 'achada' && String(r.nf.id) === '100', '⚠️ Codex #715: card de serie 0 (ou 000) acha a nota da serie 0 (' + r.estado + ')');
    r = await b.resolver({ chave: null, numero: '637', serie: '' });
    ok(r.estado === 'indisponivel', '  serie vazia continua sendo "sem serie"');
    // (Codex #715) a varredura que para no teto de paginas NAO prova que a nota e unica, nem que nao existe
    b = bling([nota(111, 637, 1), nota(112, 637, 1, { chaveAcesso: chaveDe(1, 637).slice(0, 43) + '0' })], { paginas: { 111: 1, 112: 31 } });
    r = await b.resolver({ chave: null, numero: '637', serie: '1' });
    ok(r.estado === 'indisponivel' && /parou antes do fim/.test(r.motivo), '⚠️ Codex #715: card sem chave, a busca parou no teto de paginas — NAO vincula a unica que viu (ha outra na pagina 31) — ' + r.estado);
    b = bling([nota(111, 637, 1)], { paginas: { 111: 31 }, chave: 'ausente' });
    r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado !== 'ausente', '⚠️ Codex #715: com chave, a busca por numero que parou no teto nao vira "ausente" (' + r.estado + ')');
    b = bling([nota(111, 637, 1)], { paginas: { 111: 2 }, chave: 'fora' });
    r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111', '  com chave, a candidata da MESMA chave vista na varredura vale mesmo com a lista incompleta');
    // a listagem sem chave: a busca pela chave confere no detalhe e acha
    b = bling([nota(111, 637, 1)], { listaSemChave: true });
    r = await b.resolver({ chave: chaveDe(1, 637), numero: '637', serie: '1' });
    ok(r.estado === 'achada' && String(r.nf.id) === '111', '  listagem do Bling sem a chave: confere no detalhe e acha');
  }

  // ═══ 2. o reparo: grava o vinculo, confere a gravacao e separa "nao li" de "nao existe" ═══
  {
    const T = 'devolucoes';
    const linhas = () => [
      { id: 'a', nf_numero: '637', nf_serie: '1', nf_chave: chaveDe(1, 637), nf_id_bling: null, status: 'pendente', produto_titulo: 'x' },
      { id: 'b', nf_numero: '999', nf_serie: '1', nf_chave: chaveDe(1, 999), nf_id_bling: null, status: 'pendente', produto_titulo: 'x' },
      { id: 'c', nf_numero: '637', nf_serie: '3', nf_chave: null, nf_id_bling: null, status: 'pendente', produto_titulo: 'x' },
      { id: 'd', nf_numero: '637', nf_serie: '1', nf_chave: chaveDe(1, 637), nf_id_bling: null, status: 'concluido', produto_titulo: 'x' },
      { id: 'e', nf_numero: '637', nf_serie: '1', nf_chave: chaveDe(1, 637), nf_id_bling: '777', status: 'pendente', produto_titulo: 'x' },
    ];
    const N = [nota(111, 637, 1), nota(333, 637, 3)];
    const pg = await subirPostgrest({ tabelas: { [T]: linhas() } });
    const sb = createClient(pg.url, 'chave-de-teste', { auth: { persistSession: false } });
    const reg = (id) => pg.tabela(T).find((x) => x.id === id);
    try {
      let r = await repararVinculoNF({ supabase: sb, tabela: T, resolver: bling(N).resolver, limite: 10, sleep: async () => {} });
      ok(r.ok && r.analisados === 3 && r.corrigidos === 2 && reg('a').nf_id_bling === '111' && reg('a').nf_link_danfe === 'https://danfe/111' && reg('c').nf_id_bling === '333',
        '⚠️ A300: o reparo GRAVA o id da nota achada (a → 111 pela chave; c → 333 por numero+serie) — ' + JSON.stringify(r.detalhe));
      ok(r.nao_achados.length === 1 && r.nao_achados[0].card === 'b' && r.indisponiveis.length === 0 && r.falhas_gravacao.length === 0, '  a nota que nao esta no Bling vai em nao_achados, com o motivo');
      ok(reg('d').nf_id_bling === null && reg('e').nf_id_bling === '777', '  concluido e card ja vinculado nao sao tocados');

      // Bling fora: nada e "nao achado"
      pg.tabela(T).length = 0; pg.tabela(T).push(...linhas());
      r = await repararVinculoNF({ supabase: sb, tabela: T, resolver: bling(N, { chave: 'fora', numero: 'fora' }).resolver, limite: 10, sleep: async () => {} });
      ok(r.ok && r.corrigidos === 0 && r.nao_achados.length === 0 && r.indisponiveis.length === 3 && reg('a').nf_id_bling === null,
        '⚠️ A300: Bling fora do ar — os 3 vao em INDISPONIVEIS, nenhum em nao_achados (' + r.indisponiveis.map((x) => x.card).join() + ')');

      // a gravacao falha: nao conta como corrigido
      pg.ganchos.interceptar = async ({ metodo, tabela }) => ((metodo === 'PATCH' && tabela === T) ? { status: 500, corpo: { message: 'banco fora' } } : null);
      r = await repararVinculoNF({ supabase: sb, tabela: T, resolver: bling(N).resolver, limite: 10, sleep: async () => {} });
      ok(r.corrigidos === 0 && r.falhas_gravacao.length === 2 && /banco fora/.test(r.falhas_gravacao[0].erro) && r.falhas_gravacao[0].id_bling === '111', '⚠️ A300: a gravacao recusada NAO vira "corrigido" — vai em falhas_gravacao com o id achado e o erro');
      // o card ganhou vinculo no meio (outra tela): nenhuma linha gravada, nao sobrescreve
      pg.ganchos.interceptar = async ({ metodo, tabela }) => { if (metodo === 'PATCH' && tabela === T) { reg('a').nf_id_bling = '888'; reg('c').nf_id_bling = '889'; } return null; };
      r = await repararVinculoNF({ supabase: sb, tabela: T, resolver: bling(N).resolver, limite: 10, sleep: async () => {} });
      ok(r.corrigidos === 0 && r.falhas_gravacao.length === 2 && reg('a').nf_id_bling === '888', '⚠️ o card que ganhou vinculo no meio NAO e sobrescrito (e nao conta como corrigido)');
      // a leitura dos cards falha: erro, nao "todos analisados"
      pg.ganchos.interceptar = async ({ metodo, tabela }) => ((metodo === 'GET' && tabela === T) ? { status: 500, corpo: { message: 'banco fora' } } : null);
      r = await repararVinculoNF({ supabase: sb, tabela: T, resolver: bling(N).resolver, limite: 10, sleep: async () => {} });
      ok(r.ok === false && r.status === 500 && /banco fora/.test(r.erro), '⚠️ A300: nao conseguir LER os cards e erro (antes: "todos os pendentes foram analisados")');
      pg.ganchos.interceptar = null;
    } finally { await pg.parar(); }
  }

  // ═══ 3. os dois pontos da GOOD usam o resolvedor (e ninguem mais le `nf`/`data` da busca) ═══
  {
    const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const esp = entreMarcadores(SRV, "app.post('/api/admin/espreita/lancar-nf', requerAdmin", "app.post('/api/admin/reparar-nf-bling', requerAdmin");
    const rep = entreMarcadores(SRV, "app.post('/api/admin/reparar-nf-bling', requerAdmin", '// v4.26 - DIAGNOSTICO SHOPEE');
    ok(/await resolverNFdaVenda\(\{ chave: nf\.chave, numero: nf\.numero, serie: nf\.serie \}\)/.test(esp) && /vinculoNF\.estado === 'achada' \? vinculoNF\.nf : null/.test(esp), '⚠️ a inclusao pela espreita usa o resolvedor unico');
    ok(/repararVinculoNF\(\{ supabase, tabela: 'devolucoes', resolver: resolverNFdaVenda/.test(rep), '⚠️ o reparo usa o mesmo resolvedor');
    ok(!/rB\.nf \|\| rB\.data/.test(SRV), '⚠️ ninguem mais le `rB.nf || rB.data` (campos que a busca nao devolve)');
    ok(/criarResolvedorNFdaVenda\(\{ buscarNFPelaChave, buscarNFnoBlingPorNumero \}\)/.test(SRV), '  montado com o cliente do Bling da GOOD');
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHA excecao', e); process.exit(1); });
