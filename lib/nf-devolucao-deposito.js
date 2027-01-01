'use strict';
// lib/nf-devolucao-deposito.js — EM QUE DEPOSITO A NF DE DEVOLUCAO ENTROU (31/12/2026)
//
// O dono, 31/12: "as devoluções q a gte coloca pro depósito DEFEITOS, não tão refletindo no A GUARDAR … manda guardar em
// qqer lugar do galpão" · "Depósito DEFEITO é um, Depósito GERAL é o resto bom pra envio" · "é bom o A GUARDAR ler pra
// qual depósito q é".
//
// O deposito e escolhido no painel, na hora do "Gerar NF", e ia direto pra extensao (que lanca o estoque no Bling): o
// servidor nunca ficava sabendo. O WMS (Mover) so conhecia o caminho da triagem — um card APROVADO emitido no deposito
// DEFEITOS era tratado como peca boa, e o guardar aceitava posicao de venda.
//
// Aqui: o painel manda o NOME do deposito junto do registro da NF, e ele fica gravado no card (coluna nova
// `nf_devolucao_deposito` — sql/2026-12-31-nf-devolucao-deposito.sql). A triagem que responde ao WMS
// (lib/triagem-da-devolucao.js) le e trata como DEFEITO toda peca do card que entrou num deposito de defeito.
//
//   nomeLimpo(v)   → o nome como o Bling escreve (ate 60 letras) | null
//   classe(nome)   → 'defeito' (o nome fala em defeito) | 'bom' (qualquer outro deposito) | null (nao se sabe)
//   doCard(d)      → o nome do deposito da nota que o card tem HOJE | null (nao gravado, ou gravado pra outra nota)
//   colunaFalta(e) → o erro do banco e "a coluna ainda nao existe" (o SQL nao rodou)
//   gravar(dbc, tabela, idCard, idBling, nome, opcoes) → { gravado: true } | { gravado: false, motivo, ... }
//   antesDeLancar(dbc, tabela, idCard, idBling, nome) → a decisao gravada ANTES do POST que lanca o estoque (GPT GW01)
//   desfazer(dbc, tabela, idCard, idBling, decisao, marca) → devolve o que estava, quando o Bling recusou o lancamento
//
// O DEPOSITO E DA NOTA, NAO DO CARD (Codex #763). O que fica gravado e "<id da nota no Bling>:<nome do deposito>". O card
// troca de nota em mais de um lugar (reconferir o vinculo, ligar a uma nota que ja existe, lancar a nota a mao…): com o
// id junto, o deposito da nota ANTIGA simplesmente deixa de valer no dia em que o card aponta pra outra — sem depender de
// cada um desses lugares lembrar de limpar a coluna.
//
// Regras do gravar:
//   · grava so no card que aponta pra ESTA nota (o id do Bling) e que nao tem deposito DESTA nota: nunca troca o que ja esta;
//   · o que esta gravado e de OUTRA nota (o card trocou de nota): e trocado pelo desta;
//   · o card que ja tem OUTRO deposito gravado pra esta mesma nota: nada muda, e a resposta diz qual (`ja_tem`) — quem lanca
//     o estoque e a extensao, uma vez; uma segunda escolha diferente e engano de tela, nao a verdade do Bling;
//   · sem a coluna (o SQL nao rodou): `coluna_falta` — o registro da NF, que vem antes, NAO e desfeito;
//   · sem nome: nada a gravar (o registro tardio da extensao nao sabe o deposito).
//
// O LANCAMENTO MANUAL DO ESTOQUE (GPT GW01, 01/01/2027). A devolucao do FULL nao gera NF pelo painel (a do marketplace ja
// existe): o admin liga a nota e lanca o estoque nela, escolhendo o deposito. Essa escolha ia so pra `estoque_deposito`, que e
// do CARD e nao diz de qual nota — a triagem nao sabia, e o WMS aceitava guardar em posicao de venda a peca que entrou em
// DEFEITOS. (`estoque_deposito` NAO serve de prova: quatro caminhos trocam ou soltam a nota do card e nenhum o limpa.)
//   · a decisao e gravada ANTES do POST. Em DEFEITOS, sem ela gravada o estoque NAO e lancado: nunca existe "entrou em
//     DEFEITOS e ninguem sabe". Em outro deposito, a falta dela nao muda o destino (vale o caminho da triagem): segue, com aviso;
//   · o lancamento confirma a nota inteira, entao ele pode APERTAR (a nota dizia Geral e agora entrou em DEFEITOS: troca).
//     Afrouxar, nunca: a nota que ja diz DEFEITOS continua defeito pro WMS, e a resposta avisa;
//   · o Bling recusou com certeza: a decisao volta ao que era — mas so pra quem AINDA e dono da reserva do lancamento (Codex
//     #764): outro pedido pode ter visto a decisao ja gravada, lancado com ela, e o recuo deste apagaria a decisao do que deu
//     certo. Por isso o recuo solta a reserva e a decisao na MESMA gravacao, e o lancamento tem UMA porta so;
//   · resposta incerta do Bling: a decisao fica (ele pode ter lancado).
//
// A ESCOLHA ANTES DA NOTA (GPT GW02, 01/01/2027). A extensao registra a NF no card ANTES do painel, e nao sabe o deposito: o painel
// fechado (ou o Bling passando dos 110 s), ou a gravacao do deposito falhando, deixava a nota NOVA igual a uma nota antiga sem
// deposito — e o WMS guardava como boa a peca que entrou em DEFEITOS. Agora o painel grava a escolha no card ANTES de pedir a NF
// (`escolher` → "escolhido:<nome>"), e quem vincular a nota primeiro leva a escolha junto, na MESMA gravacao
// (lib/registro-nf-devolucao.js). Card ligado a uma nota por outro caminho, ainda so com a escolha: se ela e DEFEITOS, a triagem
// trata como defeito (na duvida, separa); outro deposito nao promove nada — vale o caminho.
const COLUNA = 'nf_devolucao_deposito';
const ESCOLHIDO = 'escolhido';
const so = (v) => (v == null ? '' : String(v).trim());

function nomeLimpo(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = so(v).replace(/\s+/g, ' ').slice(0, 60);
  return s || null;
}
function classe(nome) {
  const s = nomeLimpo(nome);
  if (!s) return null;
  return /defeito/i.test(s) ? 'defeito' : 'bom';
}
/* o que fica gravado: "<id da nota>:<nome>" — e a leitura de volta, que so vale pra nota que o card tem hoje */
const montar = (nota, nome) => so(nota) + ':' + nome;
function ler(valor) {
  const s = so(valor), i = s.indexOf(':');
  if (i < 1) return null;
  const nome = nomeLimpo(s.slice(i + 1));
  return nome && /^\d{1,20}$/.test(s.slice(0, i)) ? { nota: s.slice(0, i), nome } : null;
}
function doCard(d) {
  const g = ler(d && d[COLUNA]);
  return g && g.nota === so(d && d.nf_devolucao_id_bling) ? g.nome : null;
}
/* a escolha feita antes da nota existir (ou que nenhuma nota confirmou ainda) */
function escolhidoNoCard(d) {
  const s = so(d && d[COLUNA]);
  return s.startsWith(ESCOLHIDO + ':') ? nomeLimpo(s.slice(ESCOLHIDO.length + 1)) : null;
}
/* as pecas da nota deste card entraram (ou foram mandadas) pra um deposito de defeito? */
const ehDefeito = (d) => classe(doCard(d) || escolhidoNoCard(d)) === 'defeito';
function colunaFalta(erro) {
  const m = String((erro && (erro.message || erro.details || erro.hint)) || erro || '');
  return m.indexOf(COLUNA) !== -1 && /does not exist|schema cache|could not find|nao existe/i.test(m);
}

async function gravar(dbc, tabela, idCard, idBling, nome, opcoes) {
  const apertar = !!(opcoes && opcoes.apertar), dizerAntes = (o) => (opcoes ? o : {});
  const dep = nomeLimpo(nome), id = so(idCard), nota = so(idBling);
  if (!dep) return { gravado: false, motivo: 'sem_nome' };
  if (!dbc || !id || !/^\d{1,20}$/.test(nota)) return { gravado: false, motivo: 'erro', erro: 'sem o banco, o card ou a nota' };
  const falhou = (e) => (colunaFalta(e) ? { gravado: false, motivo: 'coluna_falta' } : { gravado: false, motivo: 'erro', erro: String((e && e.message) || e).slice(0, 200) });
  try {
    // 1a tentativa: o card desta nota, sem nada gravado. Depois (uma vez): troca o que esta la SE for de outra nota — sempre
    // condicionado ao valor lido (se mudou no meio, le de novo e decide pelo que esta la agora)
    let trocar;   // undefined = a coluna vazia; texto = o valor velho (de outra nota) a substituir
    for (let volta = 0; volta < 3; volta++) {
      let q = dbc.from(tabela).update({ [COLUNA]: montar(nota, dep) }).eq('id', id).eq('nf_devolucao_id_bling', nota);
      q = trocar === undefined ? q.is(COLUNA, null) : q.eq(COLUNA, trocar);
      const u = await q.select('id');
      if (u.error) return falhou(u.error);
      if ((u.data || []).length) return Object.assign({ gravado: true, deposito: dep }, dizerAntes({ antes: trocar === undefined ? null : trocar }));
      // zero linhas: o card ja tem deposito, aponta pra outra nota, ou sumiu — le e diz qual
      const r = await dbc.from(tabela).select('id, nf_devolucao_id_bling, ' + COLUNA).eq('id', id).limit(1);
      if (r.error) return falhou(r.error);
      const c = (r.data || [])[0];
      if (!c) return { gravado: false, motivo: 'erro', erro: 'o card nao existe mais' };
      if (so(c.nf_devolucao_id_bling) !== nota) return { gravado: false, motivo: 'erro', erro: 'o card aponta pra outra nota' };
      const tem = doCard(c);
      const aperta = apertar && classe(tem) === 'bom' && classe(dep) === 'defeito';   // (GW01) o lancamento confirmado em DEFEITOS vale mais que o Geral de antes
      if (tem && !aperta) return tem.toLowerCase() === dep.toLowerCase() ? { gravado: true, repetido: true, deposito: tem } : { gravado: false, motivo: 'ja_tem', ja_tem: tem };
      // nada desta nota: a coluna esta vazia (mudou no meio) ou tem o deposito de outra nota (ou um valor que nao se le) — troca
      trocar = so(c[COLUNA]) ? c[COLUNA] : undefined;
    }
    return { gravado: false, motivo: 'erro', erro: 'o card mudou enquanto eu gravava o deposito — tente de novo' };
  } catch (e) {
    return falhou(e);
  }
}

/* (GW02) a escolha do deposito, ANTES de gerar a NF — so no card que ainda nao tem nota
   → { ok: true, gravado, ja_tem_nota? , aviso? } | { ok: false, status, erro } (nao gravou: a NF nao pode ser gerada) */
async function escolher(dbc, tabela, idCard, nome) {
  const dep = nomeLimpo(nome), id = so(idCard);
  if (!dep || !id) return { ok: false, status: 400, erro: 'sem o card ou sem o nome do deposito' };
  if (!dbc) return { ok: false, status: 503, erro: 'banco nao configurado' };
  const nao = (e) => {
    if (colunaFalta(e) && classe(dep) !== 'defeito') return { ok: true, gravado: false, aviso: 'falta a coluna ' + COLUNA + ' na tabela ' + tabela };   // o destino seria o mesmo
    return { ok: false, status: 503, erro: 'nao consegui gravar o deposito ' + dep + ' no card (' + (colunaFalta(e) ? 'falta a coluna ' + COLUNA + ' — rode sql/2026-12-31-nf-devolucao-deposito.sql no Supabase'
      : String((e && e.message) || e).slice(0, 200)) + ')' };
  };
  try {
    const u = await dbc.from(tabela).update({ [COLUNA]: ESCOLHIDO + ':' + dep }).eq('id', id).is('nf_devolucao_id_bling', null).select('id');
    if (u.error) return nao(u.error);
    if ((u.data || []).length) return { ok: true, gravado: true, deposito: dep };
    const r = await dbc.from(tabela).select('id').eq('id', id).limit(1);
    if (r.error) return nao(r.error);
    if (!(r.data || []).length) return { ok: false, status: 404, erro: 'o card ' + id + ' nao existe mais' };
    return { ok: true, gravado: false, ja_tem_nota: true };   // a nota que o card ja tem nao muda por aqui
  } catch (e) { return nao(e); }
}

/* (GW01) chamada com a reserva do lancamento feita e ANTES do POST do Bling
   → { pode: true, decisao, aviso|null } | { pode: false, decisao, erro } */
async function antesDeLancar(dbc, tabela, idCard, idBling, nome) {
  const decisao = await gravar(dbc, tabela, idCard, idBling, nome, { apertar: true });
  if (decisao.gravado) return { pode: true, decisao, aviso: null };
  if (decisao.motivo === 'ja_tem') {   // so sobra este caso: a nota ja diz outro deposito, e o novo nao aperta
    return { pode: true, decisao, aviso: classe(decisao.ja_tem) === 'defeito'
      ? 'esta nota ja estava registrada no deposito ' + decisao.ja_tem + ': o WMS continua tratando as pecas dela como defeito' : null };
  }
  const porque = decisao.motivo === 'coluna_falta' ? 'falta a coluna ' + COLUNA + ' na tabela ' + tabela + ' — rode sql/2026-12-31-nf-devolucao-deposito.sql no Supabase'
    : String(decisao.erro || decisao.motivo);
  if (classe(nome) === 'defeito') {
    return { pode: false, decisao, erro: 'nao consegui registrar que esta nota entra em ' + nomeLimpo(nome) + ' (' + porque + ') — NADA foi lancado: sem esse registro o WMS guardaria a peca com defeito em posicao de venda. Tente de novo' };
  }
  return { pode: true, decisao, aviso: 'o deposito nao ficou registrado na nota (' + porque + ')' };
}

/* (GW01) o Bling recusou: numa gravacao so, solta a reserva (`marca`, em estoque_deposito) e devolve o deposito de antes. So casa se
   a reserva ainda e a minha E a decisao ainda e a que EU gravei → true (devolvi) | false (nao era mais meu, ou falhou: a decisao fica) */
async function desfazer(dbc, tabela, idCard, idBling, decisao, marca) {
  if (!decisao || !decisao.gravado || decisao.repetido || !marca) return false;
  try {
    const r = await dbc.from(tabela).update({ estoque_lancado_em: null, estoque_deposito: null, [COLUNA]: decisao.antes == null ? null : decisao.antes })
      .eq('id', so(idCard)).eq('estoque_deposito', marca).eq(COLUNA, montar(idBling, decisao.deposito)).select('id');
    return !r.error && (r.data || []).length > 0;
  } catch (e) { return false; }
}

module.exports = { COLUNA, nomeLimpo, classe, doCard, escolhidoNoCard, ehDefeito, montar, colunaFalta, gravar, escolher, antesDeLancar, desfazer };
