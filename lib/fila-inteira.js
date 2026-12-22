'use strict';
// lib/fila-inteira.js — LER UMA FILA DO BANCO INTEIRA, EM PAGINAS, SEM CORTAR PENDENCIA ANTIGA.
//
// 22/12/2026, auditoria do Codex A310 ("Pendencias antigas desaparecem da fila fiscal"). As filas do painel cortavam
// ANTES de separar o que esta pendente: a GOOD lia os 1.000 registros mais recentes (concluidos junto) e so depois
// separava as filas; a fabrica lia 80 por fila e apresentava o tamanho da pagina como total. A pendencia mais antiga —
// justamente a que mais precisa de NF — ficava de fora, e nenhuma tela dizia que faltava.
//
// O conserto: filtrar a pendencia NA CONSULTA e ler todas as paginas, com desempate na ordem (a data e depois o id —
// sem ele duas linhas da mesma hora podem trocar de pagina e uma sumir). Esta peca so faz a leitura em paginas.
//
//   montar(cursor) → devolve uma consulta NOVA do supabase-js, ja com os filtros e a ordem (data DESC e id DESC, o
//               desempate). E chamada uma vez por pagina; `cursor` e null na primeira e { data, id } da ultima linha lida
//               nas seguintes — quem monta aplica `depoisDe(consulta, cursor, campoData)`. Esta peca aplica o `.limit()`.
//   → { ok: true, registros, paginas } | { ok: false, erro }
//
// · PAGINA POR CURSOR (keyset), nao por posicao (Codex #703): com `.range(lidas, ...)` um card concluido/movido ENTRE
//   duas paginas sai do filtro e empurra os demais pra tras — avancar por `lidas` pulava uma pendencia, com ok:true. Pelo
//   cursor (data, id) da ultima linha lida, o que sai da fila nao desloca o que falta ler.
// · Para na pagina VAZIA (nao na pagina "menor que o pedido"): o servidor pode ter um teto de linhas menor que a pagina
//   pedida — parar na primeira pagina curta cortaria a fila em silencio. O cursor avanca pelo que VEIO.
// · Linha repetida entre paginas sai uma vez so.
// · Falha em QUALQUER pagina = a leitura falhou. Meia fila nao e fila: "sem dado" nunca vira lista menor.
// · O teto de paginas e uma trava contra laco sem fim; estourar e erro dito, nao corte calado.
const PAGINA = 1000;
const TETO_PAGINAS = 50;

// pagina seguinte de uma consulta ordenada por (campoData DESC, id DESC): data menor, OU a mesma data com id menor
function depoisDe(consulta, cursor, campoData) {
  if (!cursor) return consulta;
  const d = '"' + String(cursor.data).replace(/(["\\])/g, '\\$1') + '"';
  return consulta.or(campoData + '.lt.' + d + ',and(' + campoData + '.eq.' + d + ',id.lt.' + String(cursor.id) + ')');
}

async function lerFilaInteira(montar, { pagina = PAGINA, tetoPaginas = TETO_PAGINAS, campoData = 'created_at' } = {}) {
  const registros = []; const vistos = new Set();
  try {
    let cursor = null;
    for (let p = 0; p < tetoPaginas; p++) {
      const r = await montar(cursor).limit(pagina);
      if (!r || r.error) return { ok: false, erro: String((r && r.error && r.error.message) || 'a leitura da fila nao respondeu') };
      const linhas = Array.isArray(r.data) ? r.data : [];
      if (linhas.length === 0) return { ok: true, registros, paginas: p };
      const ultima = linhas[linhas.length - 1];
      if (!ultima || ultima.id == null || ultima[campoData] == null) return { ok: false, erro: 'linha da fila sem ' + campoData + '/id — nao da pra paginar sem perder pendencia' };
      cursor = { data: ultima[campoData], id: ultima.id };
      for (const l of linhas) {
        const k = l && l.id != null ? String(l.id) : null;
        if (k !== null) { if (vistos.has(k)) continue; vistos.add(k); }
        registros.push(l);
      }
    }
    return { ok: false, erro: 'a fila passou de ' + (tetoPaginas * pagina) + ' registros — leitura interrompida (nao mostro fila cortada)' };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
}

module.exports = { lerFilaInteira, depoisDe, PAGINA, TETO_PAGINAS };
