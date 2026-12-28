'use strict';
// lib/shopee-indisponivel.js — 23/12/2026, auditoria do Codex de 14/12, ficha A267:
// "Consulta recusada vira pedido inexistente ou retorno ainda em trânsito" (o lado do Devoluções).
//
// No bipe, depois da lista das devoluções, o código ainda é procurado no índice do rastreio (a etiqueta de insucesso) e
// no pedido cancelado. Quando uma dessas consultas FALHAVA (o serviço da Shopee respondeu erro, `ok: false`, corpo que
// não dá pra ler, a conexão caiu), a falha era engolida ("fallback silencioso") e o bipe terminava em "não é Shopee".
// O estoquista não tinha como saber que valia bipar de novo.
//
// Aqui fica a regra única das duas cópias (GOOD: lib/shopee-proxy.js; fábrica: lib-AMB/shopee-AMB.js): a consulta que
// falhou é anotada com a ETAPA; se o bipe termina sem achar e alguma etapa falhou, o resultado sai `degradado` (o
// contrato que a tela já entende desde o b743) e `indisponivel`, com o motivo que o serviço deu. Achou por outra via?
// Nada disso aparece.

/* null = a consulta respondeu (achou ou conferiu que não tem); texto = por que ela não vale como resposta */
function falhaDaConsulta(resp, corpo) {
  if (corpo && corpo.ok === true) return null;
  const st = resp && resp.status;
  if (corpo && corpo.erro) return String(corpo.erro).slice(0, 220);
  if (corpo && corpo.ok === false) return 'o servico da Shopee respondeu sem sucesso' + (st ? ' (HTTP ' + st + ')' : '');
  return 'resposta que nao da pra ler' + (st ? ' (HTTP ' + st + ')' : '');
}

/* 28/12/2026 (Codex A271, o outro lado do Shopee #63): a lista das devoluções que o serviço não leu inteira vem com `incompleto: [motivos]`. Achou
   nela? Vale. Não achou? O código pode estar no pedaço que faltou: não é "não é Shopee". null = veio inteira (ou o serviço ainda não diz). */
function faltouNaLista(corpo) {
  const m = corpo && Array.isArray(corpo.incompleto) ? corpo.incompleto.filter(Boolean).map(String) : [];
  return m.length ? ('a lista de devolucoes nao veio inteira: ' + m.join(' | ')).slice(0, 220) : null;
}

/* o anotador de um bipe: `falhou(etapa, motivo)` a cada consulta que não valeu; `aplicar(resultado, decorridoMs)` no fim */
function criarAnotador() {
  const falhas = [];
  return {
    falhas,
    falhou(etapa, motivo) { falhas.push({ etapa: String(etapa), motivo: String(motivo || 'falhou').slice(0, 220) }); },
    aplicar(resultado, decorridoMs) {
      if (!resultado || resultado.hit || !falhas.length) return resultado;
      return Object.assign(resultado, {
        degradado: true, indisponivel: true, etapa: falhas.map((f) => f.etapa).join(' + '),
        motivo: 'Shopee indisponivel (' + falhas.map((f) => f.etapa + ': ' + f.motivo).join(' | ') + ')',
        decorridoMs: Number(decorridoMs) || 0,
      });
    },
  };
}

/* o aviso da tela pro resultado degradado: o texto de sempre no estouro do prazo; o motivo quando foi indisponibilidade */
function avisoDegradado(info) {
  if (info && info.indisponivel) return `⚠️ ${info.motivo} - o codigo pode SER da Shopee: bipe de novo em instantes`;
  return `⏱️ Shopee nao respondeu a tempo (${Math.round(((info && info.decorridoMs) || 0) / 1000)}s, etapa ${info && info.etapa}) - bipe de novo em instantes`;
}

module.exports = { falhaDaConsulta, faltouNaLista, criarAnotador, avisoDegradado };
