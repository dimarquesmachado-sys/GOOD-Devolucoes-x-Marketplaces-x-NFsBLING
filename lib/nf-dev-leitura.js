'use strict';
// A LEITURA DAS NOTAS DE DEVOLUCAO NO BLING — a lista (por fatias de data) e o detalhe de cada nota, GUARDADO.
//
// 31/12/2026 — o dono, sobre o indice que casa a devolucao pelo NUMERO DO PEDIDO (`/api/admin/indice-nf-devolucao`):
// "se quiser, ok, mas cria aquele esqueminha de se entrar deploy cair etc, refaz... senao vai cair e ficar parado. pra
// refazer ate acabar entao".
//
// O que havia: a cada montagem (15 em 15 min, quando o painel pede) o indice listava as notas de entrada SEM data — o
// Bling so devolve o ultimo mes — e abria o DETALHE de cada uma de novo, do zero (o numero do pedido so vem no detalhe).
// Estender pra 180 dias desse jeito multiplicaria as chamadas, e um deploy no meio jogava tudo fora.
//
// O que esta peca faz, igual pras tres empresas (cada uma com o SEU Bling e a SUA gaveta):
//   1. LISTA em fatias de data ate o corte (lib/nfe-fatias-de-data.js), tirando a nota repetida entre fatias vizinhas;
//   2. DETALHE guardado: nota ja lida nao e lida de novo. A nota e a mesma enquanto a SITUACAO dela na lista for a
//      mesma (autorizada → cancelada muda a situacao e ela e relida). Isto corta a cota do Bling mesmo no uso de hoje;
//   3. GUARDA no armazem privado dos indices (lib/armazem-indices.js) a cada N detalhes novos e no fim. Caiu, entrou
//      deploy, reiniciou: a montagem seguinte carrega o que estava guardado e le so o que falta;
//   4. RETOMA SOZINHA ate acabar: montagem que ficou pela metade (no boot, ou porque o Bling/armazem falhou) e refeita
//      por um relogio so, com limite de tentativas. (Codex #758) O relogio e o da DRENAGEM (lib/drenagem.js): o processo
//      que esta saindo num deploy nao comeca montagem nova; o armazem fora do ar no boot e tentado de novo; e gravacao
//      que falhou e refeita por conta propria (sem depender de a montagem rodar outra vez).
//
// "Nao sei" nao e "nao existe": detalhe que falhou NAO e guardado (tenta de novo na proxima); lista que falhou no meio
// devolve `falhou: true` e nao apaga do guardado as notas que ela nao chegou a ver.
const { fatiasDeData } = require('./nfe-fatias-de-data');
const drenagem = require('./drenagem');

const VERSAO = 1;
const NOME = 'nf-dev-detalhes';

// do detalhe do Bling, so o que o indice usa (o guardado nao leva nome nem endereco de cliente)
function enxugar(d) {
  const nat = d && d.naturezaOperacao;
  return {
    situacao: d && d.situacao != null ? d.situacao : null,
    numeroPedidoLoja: d && d.numeroPedidoLoja != null ? d.numeroPedidoLoja : null,
    serie: d && d.serie != null ? d.serie : null,
    chaveAcesso: (d && d.chaveAcesso) || null,
    naturezaOperacao: typeof nat === 'string' ? nat : (nat ? { id: nat.id != null ? nat.id : null, descricao: nat.descricao || null } : null),
    itens: (d && Array.isArray(d.itens) ? d.itens : []).map((i) => ({ codigo: (i && i.codigo) || null })),
  };
}

function criar({ armazem, chamar, tipo, dias, pausaMs = 120, salvarACada = 25, tetoChamadasLista = 40, rotulo = 'NF-DEV',
  agendar = drenagem.daquiA, tentativasMax = 15, esperaMs = 2 * 60 * 1000, esperaArmazemMs = 60 * 1000 } = {}) {
  if (typeof chamar !== 'function') throw new Error('nf-dev-leitura: falta `chamar` (a chamada ao Bling da empresa)');
  const notas = new Map();   // id -> { s: situacao na lista, d: detalhe enxuto }
  let carregado = false, completo = null, guardadoEm = 0, novosSemGuardar = 0;
  // o que esta no armazem, e se ha diferenca pra gravar. (Codex #758) Cada mudanca nas notas sobe `versao`; uma gravacao
  // so da por guardado o que estava na FOTO dela (`versaoGuardada`) — a nota que entrou enquanto o arquivo subia segue
  // contando como "falta gravar". E as gravacoes sao uma de cada vez (`filaDeGravacao`).
  let completoGuardado = null, versao = 0, versaoGuardada = 0, filaDeGravacao = Promise.resolve();
  let lidosAgora = 0, doGuardado = 0, total = 0;
  const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

  // carrega o guardado UMA vez. Falha de leitura nao e "nao tem nada": fica sem carregar e tenta de novo na proxima.
  let tentouCarregarEm = 0;
  async function carregar(forcar) {
    if (carregado || !armazem) { if (!armazem) carregado = true; return carregado; }
    // armazem fora do ar: tenta de novo no maximo de minuto em minuto (nao pendura cada abertura do painel nessa leitura)
    if (!forcar && tentouCarregarEm && Date.now() - tentouCarregarEm < 60 * 1000) return false;
    tentouCarregarEm = Date.now();
    let r = null;
    try { r = armazem.carregarComEstado ? await armazem.carregarComEstado(NOME) : { ok: true, obj: await armazem.carregar(NOME) }; } catch (e) { r = { ok: false }; }
    if (!r || !r.ok) return false;
    const o = r.obj;
    if (o && o.v === VERSAO && o.notas && typeof o.notas === 'object') {
      // o guardado pode chegar DEPOIS de uma montagem (armazem que estava fora no boot): o que ja foi lido agora e mais
      // novo e fica; do arquivo entra so o que a memoria nao tem. E ha diferenca pra gravar.
      if (notas.size) versao++;
      for (const [id, reg] of Object.entries(o.notas)) if (reg && reg.d && !notas.has(String(id))) notas.set(String(id), reg);
      completoGuardado = o.completo === true;
      if (completo === null) completo = completoGuardado;
      guardadoEm = Number(o.em) || 0;
    } else if (notas.size) versao++;
    carregado = true;
    return true;
  }

  function guardar(estaCompleto) {
    if (estaCompleto !== undefined) completo = !!estaCompleto;   // o estado vale desde ja; a gravacao entra na fila
    const p = filaDeGravacao.then(() => guardarAgora());
    filaDeGravacao = p.catch(() => {});
    return p;
  }
  async function guardarAgora() {
    novosSemGuardar = 0;
    // nada de novo e o mesmo estado que ja esta no armazem: nao regrava o arquivo inteiro a cada montagem
    if (carregado && versao === versaoGuardada && completoGuardado === (completo === true)) return { ok: true, sem_mudanca: true };
    if (!armazem || !carregado) return { ok: false, erro: !armazem ? 'sem armazem' : 'guardado ainda nao lido' };   // nunca grava por cima do que nao conseguiu ler
    const versaoDaFoto = versao;
    const obj = { v: VERSAO, completo: completo === true, em: Date.now(), notas: Object.fromEntries(notas) };
    let r = null;
    try { r = await armazem.salvar(NOME, obj); } catch (e) { r = { ok: false, erro: e.message }; }
    if (r && r.ok) { guardadoEm = obj.em; completoGuardado = obj.completo; versaoGuardada = versaoDaFoto; }
    else console.warn(`[${rotulo}] nao guardou os detalhes das notas:`, (r && r.erro) || 'erro');
    return r || { ok: false };
  }

  // ── os relogios (Codex #758): um pra refazer a montagem, um pra regravar o que nao foi guardado, um pro boot ──────
  let montar = null, montagemAgendada = false, tentativas = 0;
  let regravarAgendado = false, tentativasRegravar = 0, tentativasBoot = 0;
  // gravacao que falhou (armazem fora na leitura ou na gravacao): tenta de novo sozinha. Nao depende de a montagem rodar
  // outra vez — o indice em memoria pode estar bom por 15 minutos, e o que foi lido nao pode se perder num reinicio.
  function agendarRegravacao() {
    if (!armazem || regravarAgendado || tentativasRegravar >= tentativasMax) return false;
    regravarAgendado = true; tentativasRegravar++;
    agendar(async () => {
      regravarAgendado = false;
      await carregar(true);
      const r = await guardar();
      if (r && r.ok) tentativasRegravar = 0; else agendarRegravacao();
    }, esperaArmazemMs);
    return true;
  }
  async function guardarOuAgendar(estaCompleto) {
    const r = await guardar(estaCompleto);
    if (!(r && r.ok)) agendarRegravacao();
    return r;
  }
  // refaz a montagem daqui a pouco. Um agendamento por vez, e no maximo `tentativasMax` seguidas (nao vira laco no Bling)
  function retomar(emMs) {
    if (typeof montar !== 'function' || montagemAgendada || tentativas >= tentativasMax) return false;
    montagemAgendada = true; tentativas++;
    agendar(() => { montagemAgendada = false; Promise.resolve().then(() => montar()).catch(() => {}); }, emMs || esperaMs);
    return true;
  }
  // no boot: havia montagem pela metade? continua. Armazem fora do ar agora: pergunta de novo daqui a pouco.
  function noBoot() {
    return carregar(true).then((leu) => {
      if (!leu) { if (tentativasBoot++ < tentativasMax) agendar(() => { noBoot(); }, esperaArmazemMs); return false; }
      return pendente() ? retomar(1000) : false;
    }).catch(() => false);
  }
  // (Codex #758) basta o estado: uma montagem que comecou e nao leu NENHUM detalhe (o Bling recusou todos) tambem ficou
  // pela metade. `completo` so e `null` quando nunca houve montagem (nem arquivo no armazem).
  const pendente = () => carregado && completo === false;

  // a lista das notas de entrada da janela, da mais nova pra mais velha
  // (Codex #758) A lista que PAROU antes do fim — no teto de chamadas, ou porque o Bling recusou uma pagina — deixa um
  // ponto de CONTINUACAO: a tentativa seguinte segue dali (mesma janela, o que ja foi listado fica), em vez de recomecar
  // da pagina 1 e parar no mesmo lugar pra sempre. Empresa com mais de ~4.000 notas de entrada em 180 dias fecha a lista
  // em duas ou tres tentativas. A continuacao vale 1 hora; depois disso a lista recomeca do zero.
  let continuacao = null;
  const VALIDADE_CONTINUACAO_MS = 60 * 60 * 1000;
  async function listar(opcoes) {
    const fundo = !(opcoes && opcoes.fundo === false);
    await carregar();
    const janela = Number(typeof dias === 'function' ? dias() : dias) || 180;
    const t = String((typeof tipo === 'function' ? tipo() : tipo) || '0');
    const segue = continuacao && continuacao.janela === janela && continuacao.tipo === t && (Date.now() - continuacao.agora) < VALIDADE_CONTINUACAO_MS ? continuacao : null;
    continuacao = null;
    const agora = segue ? segue.agora : Date.now();
    const fatias = fatiasDeData({ dias: janela, agora, de: segue ? segue.ponto : null });
    const vistas = segue ? segue.vistas : new Set(), ids = segue ? segue.ids : [];
    let falhou = false, truncada = false, chamadas = 0;
    for (;;) {
      if (chamadas >= tetoChamadasLista) { truncada = true; break; }
      const filtro = fatias.filtro(), pagina = fatias.pagina();
      if (chamadas > 0) await pausa(pausaMs);
      chamadas++;
      let r = null;
      try { r = await chamar(`/nfe?tipo=${t}&pagina=${pagina}&limite=100${filtro}`, { fundo }); } catch (e) { r = { ok: false }; }
      if (!r || !r.ok) { falhou = true; break; }
      const lista = (r.data && r.data.data) || [];
      let passouDoCorte = false;
      for (const n of lista) {
        const quando = Date.parse(String(n.dataEmissao || '').replace(' ', 'T'));
        if (quando && quando < fatias.corte) { passouDoCorte = true; break; }
        if (n.id == null || vistas.has(String(n.id))) continue;
        vistas.add(String(n.id));
        ids.push({ id: n.id, numero: n.numero, serie: n.serie != null ? n.serie : null, dataEmissao: n.dataEmissao,
          contato: (n.contato && n.contato.nome) || null, situacao: n.situacao, natureza: n.naturezaOperacao || null });
      }
      if (passouDoCorte || !fatias.avancar(lista.length)) break;
    }
    // so uma lista INTEIRA autoriza esquecer o que saiu da janela
    if (!falhou && !truncada) { for (const id of [...notas.keys()]) if (!vistas.has(id)) { notas.delete(id); versao++; } }
    else continuacao = { agora, janela, tipo: t, ponto: fatias.ponto(), vistas, ids };   // parou no meio: a proxima segue daqui
    lidosAgora = 0; doGuardado = 0; total = ids.length;
    completo = false;   // comecou uma montagem: enquanto nao fechar, esta pendente
    // (Codex #758) lista que nao fechou: o "ficou pela metade" vai pro armazem JA — quem chamou pode sair sem fechar (nao
    // ha nota pra detalhar), e um deploy antes da nova tentativa nao pode apagar essa pendencia
    if (falhou || truncada) await guardarOuAgendar();
    return { ids: ids.slice(), falhou, truncada, chamadas, dias: janela, continuou: !!segue };
  }

  // o detalhe de uma nota da lista: do guardado, ou do Bling (e ai guarda). Mesmo formato do Bling: { ok, data: { data } }
  async function detalhe(it, opcoes) {
    const fundo = !(opcoes && opcoes.fundo === false);
    const id = String(it && it.id);
    const sit = it && it.situacao != null ? String(it.situacao) : '';
    const tem = notas.get(id);
    if (tem && String(tem.s) === sit) { doGuardado++; return { ok: true, data: { data: tem.d }, do_guardado: true }; }
    let r = null;
    try { r = await chamar(`/nfe/${id}`, { fundo }); } catch (e) { r = { ok: false }; }
    await pausa(pausaMs);
    const d = r && r.ok && r.data && r.data.data;
    if (!d) return { ok: false, status: r && r.status };
    const enxuto = enxugar(d);
    notas.set(id, { s: sit, d: enxuto }); versao++;
    lidosAgora++; novosSemGuardar++;
    // a 1a nota lida ja guarda (marca no armazem que ha montagem em andamento: se cair agora, o boot retoma); depois, a cada N
    if (lidosAgora === 1 || novosSemGuardar >= salvarACada) await guardarOuAgendar();
    return { ok: true, data: { data: enxuto } };
  }

  return {
    carregar, listar, detalhe,
    fechar: (estaCompleto) => guardarOuAgendar(!!estaCompleto),
    pendente,   // comecou e nao terminou (caiu, deploy, Bling fora)
    ligar: (fnMontar) => { montar = fnMontar; },
    retomar, noBoot,
    // a montagem fechou inteira, ou o admin pediu pelo painel: as tentativas automaticas voltam a valer
    zerarTentativas: () => { tentativas = 0; },
    estado: () => ({ carregado, completo, notas_guardadas: notas.size, total_na_lista: total, lidas_do_bling_agora: lidosAgora, vindas_do_guardado: doGuardado, guardado_em: guardadoEm || null,
      tentativas_automaticas: tentativas, montagem_agendada: montagemAgendada, gravacao_pendente: regravarAgendado }),
  };
}

module.exports = { criar, enxugar, NOME };
