'use strict';
// 31/12/2026 — a geral do dono ("pra nao ter erro e parar estoque igual parou hoje por conta de errinhos"). O indice das
// notas de devolucao da GOOD, pedido com 15 paginas, voltou com a nota mais antiga de 30 dias atras: a lista de notas do
// Bling pedida SEM data so devolve o ultimo mes — tambem pras notas de ENTRADA. O indice que diz "esta devolucao ja tem
// nota" (nf-entrada-AMB, janela de 180 dias, das tres empresas) so enxergava 30: a devolucao cuja nota saiu ha mais de um
// mes aparecia como "sem nota". Agora ele pede em fatias de data (lib/nfe-fatias-de-data.js).
//
// A peca e a fabrica de PRODUCAO, com um Bling de mentira que se comporta como o de verdade: sem data, so 30 dias; com
// data, o intervalo pedido com a HORA DE AGORA colada nas duas pontas, da mais nova pra mais velha.
// Roda com: node test/nf-entrada-fatias-de-data.test.js
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const DIA = 864e5;
const { fatiasDeData } = require('../lib/nfe-fatias-de-data');

// ── 1) a peca das fatias, sozinha
{
  const agora = Date.parse('2026-12-31T15:00:00Z');
  const f = fatiasDeData({ dias: 180, agora });
  const pedidos = [];
  let voltas = 0;
  do { pedidos.push(f.filtro() + '|' + f.pagina()); voltas++; } while (f.avancar(0) && voltas < 50);
  const ini = (s) => Date.parse(/Inicial=([\d-]+)/.exec(s)[1]), fim = (s) => Date.parse(/Final=([\d-]+)/.exec(s)[1]);
  ok(fim(pedidos[0]) === Date.parse('2027-01-01'), '⚠️ a 1a fatia termina AMANHA (o Bling cola a hora de agora na data)');
  ok(pedidos.every((p) => (fim(p) - ini(p)) / DIA === 21), '  cada fatia tem 21 dias (20 + 1 repetido com a vizinha)');
  ok(pedidos.slice(1).every((p, i) => fim(p) === ini(pedidos[i]) + DIA), '⚠️ fatias vizinhas se encostam com um dia repetido: nenhum dia fica de fora');
  ok(ini(pedidos[pedidos.length - 1]) <= agora - 180 * DIA && ini(pedidos[pedidos.length - 2]) > agora - 180 * DIA, '⚠️ para na fatia que alcanca o corte de 180 dias (' + pedidos.length + ' fatias)');
  const g = fatiasDeData({ dias: 180, agora });
  const fatia1 = g.filtro();
  ok(g.avancar(100) === true && g.pagina() === 2 && g.filtro() === fatia1, '  pagina cheia: mesma fatia, pagina seguinte');
  ok(g.avancar(37) === true && g.pagina() === 1 && g.filtro() !== fatia1, '  pagina curta: fatia anterior, pagina 1');
  let erro = null; try { fatiasDeData({ dias: 0 }); } catch (e) { erro = e; }
  ok(!!erro, '  sem `dias`: reclama (nao vira janela vazia)');
}

// ── 2) o indice de producao
const CNPJ = '27548456000147';
const chave = (serie, numero) => '3526' + '09' + CNPJ + '55' + String(serie).padStart(3, '0') + String(numero).padStart(9, '0') + '1' + '93656845' + '6';
const xml = (ref) => '<nfeProc><NFe><infNFe Id="NFe1"><ide><NFref><refNFe>' + ref + '</refNFe></NFref></ide><emit><CNPJ>' + CNPJ + '</CNPJ></emit></infNFe></NFe></nfeProc>';
const agora = Date.now();
const quando = (dias) => new Date(agora - dias * DIA - 3600e3).toISOString().replace('T', ' ').slice(0, 19);
// 3 notas de entrada por dia nos ultimos 170 dias (compra, natureza 999), e duas DEVOLUCOES (777): uma de 10 dias e uma de 95
const NOTAS = [];
let seq = 1;
for (let d = 0; d <= 170; d++) for (let i = 0; i < 3; i++) NOTAS.push({ id: 'C' + (seq++), numero: String(1000 + seq), dataEmissao: quando(d), situacao: 5, naturezaOperacao: { id: 999 }, contato: { nome: 'Fornecedor De Teste' } });
NOTAS.push({ id: 'NOVA', numero: '9001', dataEmissao: quando(10), situacao: 5, naturezaOperacao: { id: 777 }, contato: { nome: 'Cliente Recente' } });
NOTAS.push({ id: 'ANTIGA', numero: '9002', dataEmissao: quando(95), situacao: 5, naturezaOperacao: { id: 777 }, contato: { nome: 'Cliente Antigo' }, numeroLoja: 'PEDIDO-ANTIGO' });
NOTAS.sort((a, b) => (a.dataEmissao < b.dataEmissao ? 1 : -1));
const XMLS = { 'http://xml/NOVA': xml(chave(1, 5001)), 'http://xml/ANTIGA': xml(chave(1, 5002)) };
const pedidos = [];
const clienteBling = { chamarBling: async (p) => {
  if (/^\/nfe\?/.test(p)) {
    const pg = Number((/pagina=(\d+)/.exec(p) || [])[1]);
    const ini = (/dataEmissaoInicial=([\d-]+)/.exec(p) || [])[1], fim = (/dataEmissaoFinal=([\d-]+)/.exec(p) || [])[1];
    pedidos.push({ pg, ini, fim });
    const hora = Date.now() % DIA;
    const de = ini ? Date.parse(ini + 'T00:00:00Z') + hora : Date.now() - 30 * DIA, ate = fim ? Date.parse(fim + 'T00:00:00Z') + hora : Date.now() + DIA;
    const cabem = NOTAS.filter((n) => { const t = Date.parse(n.dataEmissao.replace(' ', 'T') + 'Z'); return t >= de && t <= ate; });
    return { ok: true, status: 200, data: { data: cabem.slice((pg - 1) * 100, pg * 100) } };
  }
  const m = /^\/nfe\/(\w+)$/.exec(p);
  if (m) return { ok: true, status: 200, data: { data: { id: m[1], xml: 'http://xml/' + m[1], naturezaOperacao: { id: 777 } } } };
  return { ok: false, status: 404 };
} };
const fetchOrig = global.fetch;
global.fetch = async (u) => (XMLS[u] ? { ok: true, status: 200, text: async () => XMLS[u] } : { ok: false, status: 503, text: async () => '' });

(async () => {
  const nfe = require('../amb-devolucoes/lib-AMB/nf-entrada-AMB').criar({ PREFIXO_ENV: 'FATENT_', clienteBling, fiscal: { naturezasDevolucaoIds: () => '777' } });
  await nfe.construirIndice();
  for (let i = 0; i < 60 && nfe.statusIndice().devolucoes.provando; i++) await new Promise((r) => setTimeout(r, 100));
  const st = nfe.statusIndice();
  ok(st.total === NOTAS.length, '⚠️ o indice le a janela INTEIRA: ' + st.total + ' de ' + NOTAS.length + ' notas de entrada (sem data seriam so as dos ultimos 30 dias), sem contar nota em dobro');
  ok(pedidos.length > 0 && pedidos.every((p) => p.ini && p.fim), '⚠️ todo pedido de lista ao Bling leva data');
  ok(pedidos.length <= 40, '  dentro do teto de 40 chamadas (' + pedidos.length + ')');
  const antiga = nfe.jaEmitida({ nfVenda: '5002', serieVenda: '1' });
  ok(antiga.emitida === true && antiga.via === 'xml' && antiga.nf.numero === '9002', '⚠️ a devolucao cuja nota saiu ha 95 dias e reconhecida pela NF de venda que ela cita no XML');
  ok(nfe.jaEmitida({ pedido: 'PEDIDO-ANTIGO' }).emitida === true, '⚠️ e pelo numero do pedido tambem');
  ok(nfe.jaEmitida({ nfVenda: '5001', serieVenda: '1' }).emitida === true, '  a de 10 dias continua reconhecida');
  ok(nfe.jaEmitida({ nfVenda: '7777', serieVenda: '1' }).emitida === false, '  venda sem nota de devolucao: continua "nao emitida"');
  global.fetch = fetchOrig;
  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
