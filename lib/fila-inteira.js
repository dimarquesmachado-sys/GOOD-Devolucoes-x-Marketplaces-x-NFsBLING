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
//   montar()  → devolve uma consulta NOVA do supabase-js, ja com os filtros e a ordem (com o desempate). E chamada uma
//               vez por pagina; esta peca aplica o `.range()`.
//   → { ok: true, registros, paginas } | { ok: false, erro }
//
// · Para na pagina VAZIA (nao na pagina "menor que o pedido") e avanca pelo que VEIO: o servidor pode ter um teto de
//   linhas menor que a pagina pedida — parar na primeira pagina curta, ou pular de pagina em pagina, cortaria a fila
//   em silencio.
// · Linha repetida entre paginas (alguem triou no meio da leitura e empurrou as demais) sai uma vez so.
// · Falha em QUALQUER pagina = a leitura falhou. Meia fila nao e fila: "sem dado" nunca vira lista menor.
// · O teto de paginas e uma trava contra laco sem fim; estourar e erro dito, nao corte calado.
const PAGINA = 1000;
const TETO_PAGINAS = 50;

async function lerFilaInteira(montar, { pagina = PAGINA, tetoPaginas = TETO_PAGINAS } = {}) {
  const registros = []; const vistos = new Set();
  try {
    let lidas = 0;   // avanca pelo que VEIO, nao pelo que foi pedido: com o servidor entregando menos por pagina, pular de
                     // `pagina` em `pagina` deixaria um buraco entre uma e outra
    for (let p = 0; p < tetoPaginas; p++) {
      const r = await montar().range(lidas, lidas + pagina - 1);
      if (!r || r.error) return { ok: false, erro: String((r && r.error && r.error.message) || 'a leitura da fila nao respondeu') };
      const linhas = Array.isArray(r.data) ? r.data : [];
      if (linhas.length === 0) return { ok: true, registros, paginas: p };
      lidas += linhas.length;
      for (const l of linhas) {
        const k = l && l.id != null ? String(l.id) : null;
        if (k !== null) { if (vistos.has(k)) continue; vistos.add(k); }
        registros.push(l);
      }
    }
    return { ok: false, erro: 'a fila passou de ' + (tetoPaginas * pagina) + ' registros — leitura interrompida (nao mostro fila cortada)' };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
}

module.exports = { lerFilaInteira, PAGINA, TETO_PAGINAS };
