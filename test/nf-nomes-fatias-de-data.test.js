'use strict';
// 30/12/2026 — o dono: "tem q resolver, tem q achar as NFs, os clientes". A busca por NOME nao achava venda de novembro.
// O raio-x do indice de nomes mostrou: montagem "completa", parou por "fim", e a nota mais antiga tinha 30 dias (a janela
// e de 120). A lista de notas do Bling pedida SEM data so devolve o ultimo mes; pedida COM data, entrega as antigas.
// A montagem passa a pedir em FATIAS de data, ate o corte.
//
// Exercita a funcao de PRODUCAO (o indice das tres empresas) com um Bling de mentira que se comporta como o de verdade:
//  - sem data: so os ultimos 30 dias;
//  - com data: o intervalo pedido, com a HORA DE AGORA colada nas duas pontas (v3.55), da mais nova pra mais velha.
const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const DIA = 864e5;

function nota(id, t, nome) {
  return { id, numero: String(50000 + id), serie: '1', dataEmissao: new Date(t).toISOString().replace('T', ' ').slice(0, 19),
    chaveAcesso: '3526090000000000000055001' + String(id).padStart(19, '0'), contato: { nome: nome || ('Cliente Numero ' + id + ' Silva') } };
}
// `porDia` notas em cada dia de 0 a 117 dias atras, menos nos dias de `buraco`; e um cliente de nome proprio ha 80 dias
function acervo(porDia, buraco) {
  const agora = Date.now(), todas = [];
  let id = 1;
  for (let d = 0; d <= 117; d++) {
    if (buraco && d >= buraco[0] && d <= buraco[1]) continue;
    for (let i = 0; i < porDia; i++) todas.push(nota(id++, agora - d * DIA - (i + 1) * 60000));
  }
  todas.push(nota(id++, agora - 80 * DIA - 3600e3, 'Zuleica Antiga Dos Testes'));
  return todas.sort((a, b) => (a.dataEmissao < b.dataEmissao ? 1 : -1));   // da mais nova pra mais velha
}
function blingDeMentira(todas) {
  const pedidos = [];
  const chamarBling = async (u) => {
    if (!/^\/nfe/.test(u)) return { ok: true, status: 200, data: { data: [] } };
    const pg = Number((/pagina=(\d+)/.exec(u) || [])[1]);
    const ini = (/dataEmissaoInicial=([\d-]+)/.exec(u) || [])[1], fim = (/dataEmissaoFinal=([\d-]+)/.exec(u) || [])[1];
    pedidos.push({ pg, ini, fim });
    const agora = Date.now(), hora = agora % DIA;
    const de = ini ? Date.parse(ini + 'T00:00:00Z') + hora : agora - 30 * DIA;
    const ate = fim ? Date.parse(fim + 'T00:00:00Z') + hora : agora + DIA;
    const cabem = todas.filter((n) => { const t = Date.parse(n.dataEmissao.replace(' ', 'T') + 'Z'); return t >= de && t <= ate; });
    return { ok: true, status: 200, data: { data: cabem.slice((pg - 1) * 100, pg * 100) } };
  };
  return { chamarBling, pedidos };
}
const armazem = () => ({ salvar: async () => ({ ok: true, bytes: 1 }), carregar: async () => null });

(async () => {
  require(path.join(__dirname, '..', 'lib', 'drenagem.js')).pausar = async () => {};
  const fab = require(path.join(__dirname, '..', 'amb-devolucoes', 'lib-AMB', 'nf-nomes-AMB.js'));
  const criar = (bling) => fab.criar({ PREFIXO_ENV: 'FAT_', bling: { pausaMs: 0 }, clienteBling: bling, armazemNfNomes: armazem(), semVendas: true });

  // 1) a janela inteira entra no indice, e o cliente de 80 dias atras e achado pelo nome
  {
    const todas = acervo(12);
    const b = blingDeMentira(todas);
    const emp = criar(b);
    await emp.construirIndice({ fundo: true });
    const st = emp.statusIndice();
    ok(st.total_nfs === todas.length, '⚠️ o indice cobre a janela INTEIRA: ' + st.total_nfs + ' de ' + todas.length + ' notas (sem data seriam so as dos ultimos 30 dias)');
    ok(st.completo === true && !!st.ultima_completa && st.parou_por !== 'teto' && st.parou_por !== 'erro', '  e fica completo (parou por ' + st.parou_por + ')');
    const r = await emp.buscarPorNome('Zuleica Antiga');
    ok(r && r.candidatos && r.candidatos.some((c) => /Zuleica/.test(c.nome || '')), '⚠️ a busca por NOME acha o cliente de 80 dias atras');
    ok(b.pedidos.length > 0 && b.pedidos.every((p) => p.ini && p.fim), '⚠️ todo pedido de notas ao Bling leva data (nenhum sem data)');
    ok(b.pedidos.every((p) => (Date.parse(p.fim) - Date.parse(p.ini)) / DIA <= 25), '  e nenhuma fatia passa de 25 dias');
    const dias = new Set(b.pedidos.map((p) => p.ini));
    ok(dias.size >= 6, '  a janela de 120 dias sai em varias fatias (' + dias.size + ')');
  }

  // 2) a nota que cai em duas fatias vizinhas entra UMA vez (conferido tambem pelo total acima); aqui, com mais de uma
  //    pagina por fatia
  {
    const todas = acervo(60);   // 20 dias x 60 = 1.200 notas por fatia: 12+ paginas em cada
    const b = blingDeMentira(todas);
    const emp = criar(b);
    await emp.construirIndice({ fundo: true });
    const st = emp.statusIndice();
    ok(st.total_nfs === todas.length && st.completo === true, '⚠️ fatias de varias paginas: ' + st.total_nfs + ' de ' + todas.length + ', sem contar nota em dobro e sem pular pagina');
  }

  // 3) um periodo SEM nota nenhuma (uma fatia inteira vazia) nao e o fim da lista
  {
    const todas = acervo(12, [35, 70]);
    const b = blingDeMentira(todas);
    const emp = criar(b);
    await emp.construirIndice({ fundo: true });
    const st = emp.statusIndice();
    const r = await emp.buscarPorNome('Zuleica Antiga');
    ok(st.total_nfs === todas.length && r.candidatos.some((c) => /Zuleica/.test(c.nome || '')), '⚠️ fatia vazia no meio: a montagem segue pras fatias mais antigas (' + st.total_nfs + ' de ' + todas.length + ')');
  }

  // 4) o teto de paginas no meio das fatias: o indice NAO se diz completo
  {
    const todas = acervo(12);
    const b = blingDeMentira(todas);
    const emp = criar(b);
    await emp.construirIndice({ fundo: true, maxPaginas: 3 });
    const st = emp.statusIndice();
    ok(st.parou_por === 'teto' && st.completo === false && !st.ultima_completa, '⚠️ teto de paginas com fatia mais antiga por ler: parou por teto, nao completo (' + st.total_nfs + ' notas)');
  }

  // 5) o teto EXATO na ultima fatia, com a pagina seguinte vazia: completo
  {
    const agora = Date.now();
    const todas = Array.from({ length: 200 }, (_, i) => nota(i + 1, agora - 2 * DIA - i * 60000));
    const b = blingDeMentira(todas);
    process.env.FAT_NF_JANELA_DIAS = '20';   // janela de uma fatia so
    const emp = criar(b);
    await emp.construirIndice({ fundo: true, maxPaginas: 2 });
    delete process.env.FAT_NF_JANELA_DIAS;
    const st = emp.statusIndice();
    ok(st.total_nfs === 200 && st.parou_por !== 'teto', '  paginas cheias exatamente no teto, na ultima fatia, com a seguinte vazia: nao e teto (' + st.parou_por + ')');
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
