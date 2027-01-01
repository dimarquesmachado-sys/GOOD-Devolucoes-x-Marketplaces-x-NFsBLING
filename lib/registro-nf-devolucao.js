'use strict';
// lib/registro-nf-devolucao.js — REGISTRAR NO CARD A NF DE DEVOLUCAO GERADA, sem passar por cima de nada.
//
// 22/12/2026, auditoria do Codex A298 ("Registro tardio pode apagar um vinculo mais recente ou confirmar um cartao
// ausente"). A gravacao usava so o id do card: um retorno atrasado (a extensao guarda o registro que nao conseguiu gravar
// e entrega depois) trocava a NF que o card ja tinha por outra; e na GOOD, atualizar ZERO linhas sem erro (card apagado)
// respondia ok:true — a extensao tirava a pendencia e a NF emitida ficava sem card nenhum. Na fabrica a mesma falha
// voltava HTTP 200 com ok:false, outro formato.
//
// Uma regra so, pras tres empresas:
//   · card sem NF de devolucao        → grava (so se AINDA estiver sem: a gravacao e condicional);
//   · card ja com a MESMA NF          → repeticao valida: ok, nada muda (so completa o numero, se o card nao tinha);
//   · card com OUTRA NF               → 409 conflito: nada muda, a resposta diz as duas pra conciliar;
//   · card que nao existe             → 404: nada confirmado, a pendencia fica;
//   · o banco nao respondeu           → 503: nada confirmado.
//
//   registrarNFDevolucao(dbc, tabela, idCard, { idBling, numero, extras, deposito }) → { status, corpo }
//
// 01/01/2027, GPT GW02 — O DEPOSITO VAI JUNTO COM O VINCULO. O deposito em que a nota entrou (o `deposito` que o painel manda, ou a
// escolha que ele gravou no card antes de gerar: lib/nf-devolucao-deposito.js) entra na MESMA gravacao que liga a nota ao card:
// ou os dois, ou nenhum. Antes era uma 2a gravacao, e a falha dela voltava com ok:true — a nota nova ficava igual a uma antiga sem
// deposito, e o WMS guardava defeito em posicao de venda.
//   · a nota JA estava ligada (a extensao chegou antes) e o painel diz o deposito: grava a parte; nao gravou = 503, ok:false,
//     `deposito_pendente` (a nota esta vinculada; so o deposito falta — repetir o pedido resolve, sem gerar outra NF);
//   · a nota ja dizia OUTRO deposito: nunca afrouxa (DEFEITOS fica), e a resposta traz `aviso`.
const nfDeposito = require('./nf-devolucao-deposito');
const so = (v) => (v == null ? '' : String(v).trim());
const numLimpo = (v) => so(v).replace(/^0+/, '');
const ehNumeroDeNF = (v) => /^\d+$/.test(so(v));

async function registrarNFDevolucao(dbc, tabela, idCard, dados) {
  const idBling = so(dados && dados.idBling), numero = so(dados && dados.numero);
  if (!dbc) return { status: 503, corpo: { ok: false, erro: 'banco nao configurado — a NF de devolucao NAO foi registrada no card' } };
  if (!so(idCard) || (!idBling && !numero)) return { status: 400, corpo: { ok: false, erro: 'sem o card ou sem os dados da NF gerada' } };
  const nova = 'NF ' + (numero || '?') + (idBling ? ' (id ' + idBling + ')' : '');
  let comColuna = true;   // a coluna do deposito existe? (sem ela, o SQL nao rodou: registra a nota como antes)
  const ler = async () => {
    const pedir = (cols) => dbc.from(tabela).select(cols).eq('id', idCard).limit(1);
    if (!comColuna) return pedir('id, nf_devolucao_id_bling, nf_devolucao_numero');
    const r = await pedir('id, nf_devolucao_id_bling, nf_devolucao_numero, ' + nfDeposito.COLUNA);
    if (!r.error || !nfDeposito.colunaFalta(r.error)) return r;
    comColuna = false;
    return pedir('id, nf_devolucao_id_bling, nf_devolucao_numero');
  };
  // o deposito que entra junto com o id da nota (so quando ha id: o deposito e amarrado a ele)
  const depositoJunto = (c) => {
    const nome = comColuna && idBling ? (nfDeposito.nomeLimpo(dados && dados.deposito) || nfDeposito.escolhidoNoCard(c)) : null;
    return nome ? { [nfDeposito.COLUNA]: nfDeposito.montar(idBling, nome) } : {};
  };
  const pediuDeposito = !!nfDeposito.nomeLimpo(dados && dados.deposito);
  // a nota esta ligada: o deposito que o painel disse ficou gravado?
  const fechar = async (corpo) => {
    if (!pediuDeposito || !idBling) return { status: 200, corpo };
    const d = await nfDeposito.gravar(dbc, tabela, idCard, idBling, dados.deposito, { apertar: true });
    if (d.gravado) return { status: 200, corpo: Object.assign({}, corpo, { deposito: { gravado: true, deposito: d.deposito } }) };
    if (d.motivo === 'ja_tem') return { status: 200, corpo: Object.assign({}, corpo, { deposito: d, aviso: 'esta nota ja estava registrada no deposito ' + d.ja_tem + ' — nao troquei por ' + nfDeposito.nomeLimpo(dados.deposito) }) };
    // sem a coluna (empresa nova, o SQL nao rodou) e fora de DEFEITOS: o destino das pecas e o mesmo — nao trava o card
    if (d.motivo === 'coluna_falta' && nfDeposito.classe(dados.deposito) !== 'defeito') return { status: 200, corpo: Object.assign({}, corpo, { deposito: d }) };
    return { status: 503, corpo: { ok: false, vinculada: true, deposito_pendente: true, deposito: d,
      erro: 'a ' + nova + ' esta VINCULADA ao card, mas o deposito ' + nfDeposito.nomeLimpo(dados.deposito) + ' NAO ficou registrado ('
        + (d.motivo === 'coluna_falta' ? 'falta a coluna — rode sql/2026-12-31-nf-devolucao-deposito.sql no Supabase' : (d.erro || d.motivo)) + '). NAO gere outra NF: so o registro do deposito falta' } };
  };
  // a mesma nota? (pelo id do Bling quando os dois tem; senao pelo numero)
  const mesma = (c) => (so(c.nf_devolucao_id_bling) && idBling ? so(c.nf_devolucao_id_bling) === idBling
    : (ehNumeroDeNF(c.nf_devolucao_numero) && ehNumeroDeNF(numero) && numLimpo(c.nf_devolucao_numero) === numLimpo(numero)));
  // o card ja aponta pra uma nota? (o id do Bling, ou um numero de verdade — o "(ver Bling)" nao e uma nota)
  const temNota = (c) => !!so(c.nf_devolucao_id_bling) || ehNumeroDeNF(c.nf_devolucao_numero);
  const conflito = (c) => ({ status: 409, corpo: { ok: false, conflito: true,
    ja_tem: { nf_devolucao_id_bling: so(c.nf_devolucao_id_bling) || null, nf_devolucao_numero: so(c.nf_devolucao_numero) || null },
    erro: 'o card ja esta ligado a NF de devolucao ' + (so(c.nf_devolucao_numero) || '?') + (so(c.nf_devolucao_id_bling) ? ' (id ' + so(c.nf_devolucao_id_bling) + ')' : '')
      + ' — NAO troquei pela ' + nova + '. As duas existem no Bling: confira qual e a deste card (a outra precisa ser cancelada ou ligada ao card certo).' } });
  const ausente = () => ({ status: 404, corpo: { ok: false, ausente: true,
    erro: 'o card ' + idCard + ' nao existe mais — a ' + nova + ' esta no Bling SEM card. Nada foi registrado: confira a nota no Bling.' } });
  try {
    for (let volta = 0; volta < 2; volta++) {
      const r = await ler();
      if (r.error) return { status: 503, corpo: { ok: false, erro: 'nao consegui ler o card pra registrar a ' + nova + ' (' + r.error.message + ') — nada foi registrado, tente de novo' } };
      const c = (r.data || [])[0];
      if (!c) return ausente();
      if (mesma(c)) {
        // a mesma nota, agora com o que faltava: o rascunho nasce sem numero e ganha um ao ser emitido; e o card criado
        // por /nf-devolucao pode ter o numero e nao o id — completa so o campo vazio, e so se o card ainda esta como lido
        let comp = null;
        if (idBling && so(c.nf_devolucao_id_bling) === idBling && ehNumeroDeNF(numero) && !ehNumeroDeNF(c.nf_devolucao_numero)) {
          comp = dbc.from(tabela).update({ nf_devolucao_numero: numero }).eq('id', idCard).eq('nf_devolucao_id_bling', idBling);
          comp = c.nf_devolucao_numero == null ? comp.is('nf_devolucao_numero', null) : comp.eq('nf_devolucao_numero', c.nf_devolucao_numero);
        } else if (idBling && !so(c.nf_devolucao_id_bling)) {
          comp = dbc.from(tabela).update(Object.assign({ nf_devolucao_id_bling: idBling }, depositoJunto(c))).eq('id', idCard).is('nf_devolucao_id_bling', null).eq('nf_devolucao_numero', c.nf_devolucao_numero);
        }
        if (comp) {
          const n = await comp.select('id');
          if (n.error) return { status: 503, corpo: { ok: false, erro: 'nao consegui completar a ' + nova + ' no card (' + n.error.message + ') — tente de novo' } };
          // zero linhas: o card mudou (ou sumiu) entre a leitura e a gravacao — le de novo e decide pelo que esta la agora
          if (!(n.data || []).length) continue;
        }
        return fechar({ ok: true, repetido: true });
      }
      if (temNota(c)) return conflito(c);
      // grava so se o card AINDA esta como foi lido (sem o id; e com o mesmo numero de antes)
      const campos = Object.assign({}, (dados && dados.extras) || {}, { nf_devolucao_id_bling: idBling || null, nf_devolucao_numero: numero || (so(c.nf_devolucao_numero) || null) }, depositoJunto(c));
      let q = dbc.from(tabela).update(campos).eq('id', idCard).is('nf_devolucao_id_bling', null);
      q = c.nf_devolucao_numero == null ? q.is('nf_devolucao_numero', null) : q.eq('nf_devolucao_numero', c.nf_devolucao_numero);
      const u = await q.select('id');
      if (u.error) return { status: 503, corpo: { ok: false, erro: 'nao consegui gravar a ' + nova + ' no card (' + u.error.message + ') — nada foi registrado, tente de novo' } };
      if ((u.data || []).length) return fechar({ ok: true });
      // zero linhas: o card mudou (ou sumiu) entre a leitura e a gravacao — le de novo e decide pelo que esta la agora
    }
    return { status: 503, corpo: { ok: false, erro: 'o card mudou enquanto eu registrava a ' + nova + ' — nada foi registrado, tente de novo' } };
  } catch (e) {
    return { status: 503, corpo: { ok: false, erro: 'falha ao registrar a ' + nova + ': ' + String((e && e.message) || e) } };
  }
}

module.exports = { registrarNFDevolucao };
