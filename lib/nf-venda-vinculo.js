'use strict';
// lib/nf-venda-vinculo.js — ACHAR NO BLING A NOTA DE VENDA DE UM CARD, PELA CHAVE (e gravar o vínculo).
//
// Codex A300 (auditoria de 14/12/2026). Dois pontos da GOOD — a inclusão pela espreita (/api/admin/espreita/lancar-nf)
// e o reparo (/api/admin/reparar-nf-bling) — chamavam `buscarNFnoBlingPorNumero(numero, serie)` e liam `rB.nf || rB.data`.
// A busca devolve `match` e `candidatas`: a nota era ACHADA e jogada fora. O card ficava sem `nf_id_bling` (a devolução
// sai sem vínculo com a venda) e o reparo dizia "não achados". A série ainda ia no lugar da data de referência.
//
// Aqui fica UM resolvedor pros dois pontos, igual ao que a fábrica (AMB/Girassol) já usa na espreita dela:
//   1. pela CHAVE (exata — a série mora nela);
//   2. pelo número, aceitando só a candidata cuja chave bate;
//   3. card sem chave: pelo número + série, e só quando sobra UMA nota viva daquela série.
// E três respostas que não se confundem: `achada`, `ausente` (o Bling respondeu e a nota não está lá) e
// `indisponivel` (não consegui ler, ou não dá pra decidir sozinho) — "não sei" nunca vira "não existe".

const soDigitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const semZeros = (v) => String(v == null ? '' : v).trim().replace(/^0+/, '');
// (Codex #715) a série: "sem série" (nulo/vazio) é uma coisa, série ZERO é outra — `000` e `0` são a série 0, `001` a 1.
const serieNormal = (v) => {
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  return /^\d+$/.test(t) ? String(parseInt(t, 10)) : t;
};

function criarResolvedorNFdaVenda({ buscarNFPelaChave, buscarNFnoBlingPorNumero }) {
  return async function resolverNFdaVenda({ chave, numero, serie } = {}) {
    const ch = soDigitos(chave);
    const temChave = ch.length === 44;
    const mesmaChave = (x) => !!x && soDigitos(x.chaveAcesso) === ch;
    const falhas = [];

    if (temChave) {
      let rC = null;
      try { rC = await buscarNFPelaChave(ch); } catch (e) { rC = { ok: false, error: e.message }; }
      if (rC && rC.ok && rC.match && rC.match.id && mesmaChave(rC.match)) return { estado: 'achada', nf: rC.match, via: 'chave' };
      if (rC && rC.ok && rC.via === 'chave-nota-morta') return { estado: 'ausente', motivo: 'a nota desta chave está cancelada ou denegada no Bling' };
      if (!rC || !rC.ok) falhas.push('busca pela chave: ' + ((rC && (rC.error || rC.motivo || ('HTTP ' + rC.status))) || 'sem resposta'));
      else if (rC.via !== 'chave-nao-achou') falhas.push('busca pela chave: o Bling não respeitou o filtro');
    }

    if (!semZeros(numero)) {
      return falhas.length ? { estado: 'indisponivel', motivo: falhas.join(' · ') } : { estado: 'ausente', motivo: 'a nota desta chave não está nesta conta do Bling' };
    }
    let rB = null;
    try { rB = await buscarNFnoBlingPorNumero(numero, null, temChave ? { maxPaginas: 30, chave: ch } : { maxPaginas: 30 }); }
    catch (e) { rB = { ok: false, error: e.message }; }
    const candidatas = (rB && Array.isArray(rB.candidatas) && rB.candidatas.length) ? rB.candidatas : ((rB && rB.match) ? [rB.match] : []);
    // (Codex #715) a varredura por páginas pode parar no teto (`listaCompleta: false`): o que ela viu vale como
    // "esta nota existe", mas NÃO prova que é a única nem que a procurada não existe.
    const incompleta = !!rB && rB.ok && rB.listaCompleta === false;

    if (temChave) {
      // a candidata com a MESMA chave vale mesmo quando a varredura parou no meio: ela foi lida
      const m = candidatas.find((x) => x.id && mesmaChave(x));
      if (m) return { estado: 'achada', nf: m, via: 'numero+chave' };
      if (!rB || !rB.ok) falhas.push('busca pelo número: ' + ((rB && (rB.error || ('HTTP ' + rB.status))) || 'sem resposta'));
      // a listagem do Bling pode omitir a chave: nota com este número e sem chave não confirma nem nega
      else if (incompleta) falhas.push('busca pelo número: parou antes do fim da lista de notas — não dá pra afirmar que a nota não existe');
      else if (candidatas.some((x) => !soDigitos(x.chaveAcesso))) falhas.push('busca pelo número: o Bling listou a nota sem a chave — não dá pra confirmar');
      if (falhas.length) return { estado: 'indisponivel', motivo: falhas.join(' · ') };
      return { estado: 'ausente', motivo: 'nenhuma nota com esta chave no Bling' };
    }

    // card sem chave: número + série
    if (!rB || !rB.ok) return { estado: 'indisponivel', motivo: 'busca pelo número: ' + ((rB && (rB.error || ('HTTP ' + rB.status))) || 'sem resposta') };
    if (incompleta) return { estado: 'indisponivel', motivo: 'busca pelo número: parou antes do fim da lista de notas — pode haver outra nota com este número' };
    const s = serieNormal(serie);
    if (s == null) return { estado: 'indisponivel', motivo: 'o card não tem chave nem série — não dá pra escolher a nota sozinho' };
    if (candidatas.some((x) => serieNormal(x.serie) == null)) return { estado: 'indisponivel', motivo: 'o Bling listou nota sem a série — não dá pra confirmar' };
    const daSerie = candidatas.filter((x) => x.id && serieNormal(x.serie) === s);
    if (daSerie.length === 1) return { estado: 'achada', nf: daSerie[0], via: 'numero+serie' };
    if (daSerie.length > 1) return { estado: 'indisponivel', motivo: daSerie.length + ' notas vivas com este número e série — escolha pelo card' };
    return { estado: 'ausente', motivo: 'nenhuma nota com este número e série no Bling' };
  };
}

// O REPARO: cards abertos com número de nota e sem o id dela no Bling. Grava o vínculo e CONFERE a gravação.
async function repararVinculoNF({ supabase, tabela = 'devolucoes', resolver, limite = 10, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const n = Math.max(1, Math.min(Number(limite) || 10, 200));
  const { data: cards, error: errLer } = await supabase
    .from(tabela)
    .select('id, nf_numero, nf_serie, nf_chave, nf_id_bling, produto_titulo')
    .is('nf_id_bling', null)
    .not('nf_numero', 'is', null)
    .neq('status', 'concluido')
    .limit(n);
  if (errLer || !Array.isArray(cards)) return { ok: false, status: 500, erro: 'não consegui ler os cards: ' + ((errLer && errLer.message) || 'resposta sem lista') };

  const corrigidos = [], naoAchados = [], indisponiveis = [], falhasGravacao = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    let r;
    try { r = await resolver({ chave: c.nf_chave, numero: c.nf_numero, serie: c.nf_serie }); }
    catch (e) { r = { estado: 'indisponivel', motivo: e.message }; }
    if (r.estado === 'achada') {
      const { data: gravados, error } = await supabase.from(tabela).update({
        nf_id_bling: String(r.nf.id),
        nf_link_danfe: r.nf.linkDanfe || r.nf.link_danfe || null,
      }).eq('id', c.id).is('nf_id_bling', null).select('id');
      if (error || !(Array.isArray(gravados) && gravados.length === 1)) {
        falhasGravacao.push({ card: c.id, nf: c.nf_numero, id_bling: String(r.nf.id), erro: (error && error.message) || 'nenhuma linha gravada (o card mudou ou sumiu)' });
      } else corrigidos.push({ card: c.id, nf: c.nf_numero, id_bling: String(r.nf.id), via: r.via });
    } else if (r.estado === 'ausente') naoAchados.push({ card: c.id, nf: c.nf_numero, motivo: r.motivo });
    else indisponiveis.push({ card: c.id, nf: c.nf_numero, motivo: r.motivo });
    if (i < cards.length - 1) await sleep(350);
  }
  return {
    ok: true,
    analisados: cards.length,
    corrigidos: corrigidos.length, detalhe: corrigidos,
    nao_achados: naoAchados,
    indisponiveis,
    falhas_gravacao: falhasGravacao,
    dica: cards.length >= n ? 'ainda pode haver mais - rode de novo' : 'todos os pendentes foram analisados',
  };
}

module.exports = { criarResolvedorNFdaVenda, repararVinculoNF };
