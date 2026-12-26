'use strict';
// ═══════════════════════════════════════════════════════════════════
//  lib/banco-com-prazo.js — O BANCO PARADO TEM PRAZO (26/12/2026)
//
//  O Supabase que CAI responde erro na hora, e isso as telas ja tratam. O que FICA PARADO (aceita a chamada e nao responde) nao tinha
//  limite nenhum: a tela do galpao ficava em "Salvando..." e as rotinas de fundo presas ate o Node desistir, em 5 minutos por chamada.
//  Provado com o server.js de verdade: 60 s depois, aprovar, estoque de defeitos e conferencia de triagem seguiam esperando.
//
//  E o `fetch` que os dois clientes do banco usam (createClient(..., { global: { fetch } })), nas tres empresas:
//   · ler: 20 s · gravar: 30 s · foto/arquivo (Storage): 60 s — folga grande: o normal e menos de 1 s;
//   · vencido, a resposta e a de sempre do supabase-js ({ error }), com a frase que a pessoa entende. Na GRAVACAO a frase diz que NAO SE
//     SABE se gravou: o banco pode ter recebido (nao sei != nao gravou);
//   · `code: 'ABORT_ERR'`: o supabase-js nao repete a leitura vencida 3 vezes por conta propria (viraria mais de um minuto).
// ═══════════════════════════════════════════════════════════════════
const PRAZOS = { ler: 20 * 1000, gravar: 30 * 1000, arquivo: 60 * 1000 };

function criar(o) {
  const prazos = Object.assign({}, PRAZOS, o && o.prazos);
  const buscar = (o && o.fetch) || ((u, op) => globalThis.fetch(u, op));
  return function fetchDoBanco(url, opcoes) {
    const op = opcoes || {}, metodo = String(op.method || 'GET').toUpperCase();
    const leitura = metodo === 'GET' || metodo === 'HEAD';
    const ms = /\/storage\/v1\//.test(String((url && url.url) || url)) ? prazos.arquivo : (leitura ? prazos.ler : prazos.gravar);
    const c = new AbortController();
    if (op.signal) { if (op.signal.aborted) c.abort(op.signal.reason); else op.signal.addEventListener('abort', () => c.abort(op.signal.reason), { once: true }); }
    // o relogio continua valendo enquanto o corpo e lido (o cabecalho pode chegar e o resto nao)
    const relogio = setTimeout(() => {
      const e = new Error('não respondeu em ' + Math.round(ms / 1000) + ' s — ' + (leitura ? 'tente de novo em instantes' : 'NÃO SEI se gravou: confira antes de repetir'));
      e.name = 'O banco de dados'; e.code = 'ABORT_ERR';   // o supabase-js monta "nome: mensagem"
      c.abort(e);
    }, ms);
    if (relogio.unref) relogio.unref();
    return buscar(url, Object.assign({}, op, { signal: c.signal }));
  };
}

module.exports = { criar, fetchDoBanco: criar(), PRAZOS };
