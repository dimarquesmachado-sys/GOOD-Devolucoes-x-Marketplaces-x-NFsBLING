'use strict';
/* lib/conferir-chaves.js — 18/12/2026

   "ESSA CHAVE AINDA BATE COM A DO OUTRO SERVICO?" O dono trocou a ADMIN_KEY que tinha vazado e, com ela, as chaves que um
   servico guarda do outro — quatro servicos no Render, cada um chamando a mesma chave por um nome diferente:
     "bom eu acho q troquei tudo, não faço ideia, tem como se juntar e reorganizar?" … "checar" … "se alguma env var tem q mudar"

   A mesma peca do Mover-Pedidos (la: /diagnostico/chaves), com as chaves que ESTE servico guarda: pergunta ao destino se a
   chave e aceita la e responde pelo NOME da variavel — ok / recusada / nao configurada / nao consegui conferir. Nunca
   devolve chave, nem pedaco, nem tamanho.

   Cada pergunta e a mais barata que o destino tem, e nenhuma grava nada la:
     • Mover-Pedidos       GET <url>/diagnostico/fluxos, chave no header x-admin-key:  200 = aceita · 404 = recusada
     • servico da Shopee   GET <url>/interno/ping?k=…   diz se a chave bate com a INTERNAL_KEY ou a ADMIN_KEY de la
   Qualquer outra resposta (500, pagina do Render durante um deploy, demora, rede) e "nao consegui conferir": NAO SEI nao
   vira "recusada".

   As variaveis saem do ambiente pelo NOME (vale pra empresa nova): MOVER_PEDIDOS_KEY (com a MOVER_PEDIDOS_URL — quem usa nao
   tem endereco padrao, entao aqui tambem nao) e toda *SHOPEE_PROXY_KEY (SHOPEE_PROXY_KEY e as com prefixo de empresa), no
   PAR que a producao usa: quem usa escolhe endereco e chave SEPARADOS (lib/config-da-empresa.js), cada um do prefixo da
   empresa, senao o de todas — uma empresa pode ter o endereco dela e herdar a chave de todas (Codex, PR irmao do Mover).

   Valor com espaco nas pontas e "tem_espaco", sem perguntar: parte do codigo manda a variavel como esta.

   criar({ env?, fetch?, prazoMs?, regrasShopee? }) → { conferir() → Promise<{ ok, agora, tudo_certo, resumo, itens, daqui_nao_da_pra_ver }> } */

const SERVICO = 'good-devolucoes-x-marketplaces-x-nfsbling';

/* so https (ou http na propria maquina, pros testes), sem usuario/senha embutidos: a chave nao vai pra endereco torto */
function origemValida(u) {
  try {
    const x = new URL(String(u || '').trim());
    const local = x.hostname === '127.0.0.1' || x.hostname === 'localhost';
    if (x.username || x.password || !x.hostname) return null;
    if (x.protocol !== 'https:' && !(x.protocol === 'http:' && local)) return null;
    return x.origin + x.pathname.replace(/\/+$/, '');
  } catch (e) { return null; }
}
const nomeDoServico = (u) => { try { return new URL(u).hostname.replace(/\.onrender\.com$/, ''); } catch (e) { return '?'; } };

function criar(o) {
  const op = o || {};
  const env = op.env || process.env;
  const buscar = op.fetch || globalThis.fetch;
  const PRAZO = Number(op.prazoMs) > 0 ? Number(op.prazoMs) : 12000;

  /* devolve { status, json } ou { falha: 'motivo curto' } — nunca rejeita, e o motivo nunca leva a URL (que pode ter a chave) */
  async function pedir(url, opcoes) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), PRAZO);
    try {
      const r = await buscar(url, Object.assign({ redirect: 'manual', signal: ctl.signal }, opcoes || {}));
      let j = null;
      try { j = JSON.parse(await r.text()); } catch (e) { j = null; }
      return { status: Number(r.status) || 0, json: j };
    } catch (e) {
      return { falha: (e && e.name === 'AbortError') ? 'demorou mais de ' + Math.round(PRAZO / 1000) + ' s' : 'sem resposta (rede)' };
    } finally { clearTimeout(t); }
  }

  const naoSei = (item, r) => Object.assign(item, { estado: 'nao_consegui_conferir',
    o_que_fazer: 'O servico ' + item.destino + ' nao respondeu como esperado (' + (r.falha || 'HTTP ' + r.status) + '). Nao troque nada por causa disto: abra esta pagina de novo em um minuto.' });

  const temEspaco = (item, nome) => (String(env[nome]) === String(env[nome]).trim() ? null : Object.assign(item, { estado: 'tem_espaco',
    o_que_fazer: 'O valor de ' + nome + ' tem espaco (ou quebra de linha) no comeco ou no fim: parte das chamadas manda assim mesmo e o destino recusa. Cole de novo em ' + nome + ' neste servico (' + SERVICO + '), sem espaco nas pontas.' }));

  async function mover() {
    const url = origemValida(env.MOVER_PEDIDOS_URL);
    const item = { variavel: 'MOVER_PEDIDOS_KEY', servico: SERVICO, destino: url ? nomeDoServico(url) : '?', variavel_la: 'ADMIN_KEY' };
    if (!url || !env.MOVER_PEDIDOS_KEY) return Object.assign(item, { estado: 'nao_configurada',
      o_que_fazer: 'Falta MOVER_PEDIDOS_KEY e/ou MOVER_PEDIDOS_URL (um https valido) neste servico: a ponte com o Mover-Pedidos esta desligada. A chave e o valor da ADMIN_KEY de la.' });
    const esp = temEspaco(item, 'MOVER_PEDIDOS_KEY'); if (esp) return esp;
    const r = await pedir(url + '/diagnostico/fluxos', { headers: { 'x-admin-key': String(env.MOVER_PEDIDOS_KEY) } });
    if (r.status === 200 && r.json && r.json.ok === true) return Object.assign(item, { estado: 'ok', o_que_fazer: 'Nada: e igual a ADMIN_KEY de la.' });
    if (r.status === 404) return Object.assign(item, { estado: 'recusada',
      o_que_fazer: 'Copie o valor da ADMIN_KEY do servico ' + item.destino + ' (Render → Environment) e cole em MOVER_PEDIDOS_KEY neste servico (' + SERVICO + ').' });
    return naoSei(item, r);
  }

  /* o PAR QUE A PRODUCAO USA — e quem sabe qual e, e quem usa (Codex, tres rodadas no PR irmao #1394 do Mover-Pedidos). As
     regras saem do PRODUTOR: lib/shopee-proxy.js e shopee-AMB.js leem as duas sem prefixo; lib/config-da-empresa.js le, pra
     cada empresa de lib/empresas.js, a do prefixo dela, senao o nome historico, senao a sem prefixo (envDaEmpresa). A escolha
     e a mesma de la: a PRIMEIRA variavel preenchida — so com espaco tambem conta, e ai e "tem_espaco", nao cai na seguinte.
     Uma chave nunca e perguntada a um endereco pra onde a producao nao a manda. Aqui nao ha endereco padrao. */
  function regrasShopee() {
    if (op.regrasShopee) return op.regrasShopee;
    const regras = [{ chave: ['SHOPEE_PROXY_KEY'], url: ['SHOPEE_PROXY_URL'] }];
    for (const ficha of Object.values(require('./empresas').EMPRESAS)) {
      const nomes = (n) => [(ficha.prefixoEnv || '') + n, ficha.nomeHistorico ? ficha.nomeHistorico(n) : null, n].filter(Boolean);
      regras.push({ chave: nomes('SHOPEE_PROXY_KEY'), url: nomes('SHOPEE_PROXY_URL') });
    }
    return regras;
  }
  function paresShopee() {
    const primeira = (nomes) => (nomes || []).find((n) => env[n]) || null;
    const pares = []; const ruins = []; const semChave = []; let semEndereco = false;
    for (const regra of regrasShopee()) {
      const chave = primeira(regra.chave);
      /* quem nao acha chave nenhuma esta DESLIGADO — fica dito, mesmo havendo outra chave da Shopee batendo (lib/shopee-proxy.js
         so le a SHOPEE_PROXY_KEY) — Codex, 4a rodada do PR irmao #1394 */
      if (!chave) { const falta = (regra.chave || []).slice(-1)[0]; if (falta && !semChave.includes(falta)) semChave.push(falta); continue; }
      const urlVar = primeira(regra.url);
      if (!urlVar) { semEndereco = true; continue; }
      const url = origemValida(env[urlVar]);
      if (!url) { if (!ruins.includes(urlVar)) ruins.push(urlVar); continue; }
      if (!pares.some((q) => q.chave === chave && q.url === url)) pares.push({ chave, url });
    }
    pares.sort((a, b) => (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0));
    return { pares, ruins, semChave, semEndereco };
  }

  async function shopee(nome, url) {
    const item = { variavel: nome, servico: SERVICO, destino: nomeDoServico(url), variavel_la: 'INTERNAL_KEY' };
    const esp = temEspaco(item, nome); if (esp) return esp;
    const r = await pedir(url + '/interno/ping?k=' + encodeURIComponent(String(env[nome])));
    if (r.falha || r.status !== 200 || !r.json || typeof r.json.bate_internal !== 'boolean') return naoSei(item, r);
    if (r.json.bate_internal) return Object.assign(item, { estado: 'ok', o_que_fazer: 'Nada: e igual a INTERNAL_KEY de la.' });
    /* aqui a chave vai no header x-internal-key, e as rotas de devolucao do servico da Shopee so aceitam a INTERNAL_KEY:
       igual a ADMIN_KEY de la NAO serve */
    return Object.assign(item, { estado: 'recusada',
      o_que_fazer: (r.json.bate_admin === true ? 'Esta igual a ADMIN_KEY de la, mas as rotas de devolucao so aceitam a INTERNAL_KEY. ' : '')
        + 'Copie o valor da INTERNAL_KEY do servico ' + item.destino + ' (Render → Environment) e cole em ' + nome + ' neste servico (' + SERVICO + ').' });
  }

  async function conferir() {
    const ends = paresShopee();
    const tarefas = [mover()].concat(ends.pares.map((q) => shopee(q.chave, q.url)));
    const itens = await Promise.all(tarefas);
    for (const ruim of ends.ruins) itens.push({ variavel: ruim, servico: SERVICO, destino: '?', variavel_la: '', estado: 'nao_configurada',
      o_que_fazer: 'O endereco em ' + ruim + ' nao e um https valido: quem usa esse endereco nao fala com o servico da Shopee.' });
    if (ends.semEndereco) itens.push({ variavel: 'SHOPEE_PROXY_URL', servico: SERVICO, destino: '?', variavel_la: '', estado: 'nao_configurada',
      o_que_fazer: 'Ha SHOPEE_PROXY_KEY mas falta SHOPEE_PROXY_URL (https) neste servico: a devolucao da Shopee esta desligada.' });
    for (const falta of ends.semChave) itens.push({ variavel: falta, servico: SERVICO, destino: '?', variavel_la: 'INTERNAL_KEY', estado: 'nao_configurada',
      o_que_fazer: 'Ha peca que so acha a chave da Shopee em ' + falta + ' (depois da do prefixo da empresa) e nao achou: a devolucao da Shopee nao e encontrada pelo bipe. Crie ' + falta + ' com o valor da INTERNAL_KEY do servico da Shopee.' });
    const doEstado = (...es) => [...new Set(itens.filter((i) => es.includes(i.estado)).map((i) => i.variavel))];
    const pendentes = doEstado('recusada', 'tem_espaco');
    const semResposta = itens.filter((i) => i.estado === 'nao_consegui_conferir').length;
    /* Codex #679: "nao configurada" nao foi conferida — nao pode sair como "tudo batendo" */
    const semConfig = doEstado('nao_configurada');
    const partes = [];
    if (pendentes.length) partes.push('TROCAR: ' + pendentes.join(', ') + ' — veja "o_que_fazer" de cada uma.');
    if (semResposta) partes.push((pendentes.length ? '' : 'Nenhuma chave recusada, mas ') + semResposta + ' nao deu pra conferir agora: abra de novo em um minuto.');
    if (semConfig.length) partes.push('Nao configurada (nao conferida): ' + semConfig.join(', ') + '.');
    return {
      ok: true, agora: new Date().toISOString(),
      tudo_certo: pendentes.length === 0 && semResposta === 0 && semConfig.length === 0,
      resumo: partes.length ? partes.join(' ') : 'Todas as chaves que este servico guarda dos outros estao batendo.',
      itens,
      /* o que mora no ambiente dos OUTROS servicos este aqui nao enxerga: fica dito, pra ninguem achar que foi conferido */
      daqui_nao_da_pra_ver: [
        'As chaves que o Mover-Pedidos guarda (DEVOLUCOES_KEY, *SHOPEE_SYNC_KEY, EXPEDICAO_KEY_*): abra /diagnostico/chaves la.',
        'As chaves guardadas na Toolbox (em cada navegador).',
      ],
    };
  }

  return { conferir };
}

module.exports = { criar, origemValida };
