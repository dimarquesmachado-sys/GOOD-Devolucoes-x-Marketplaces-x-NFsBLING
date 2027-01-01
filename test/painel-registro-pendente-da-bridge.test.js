'use strict';
require('./_fonte-painel');   // fatia 0 (docs/MODULARIZACAO.md): le o painel com os modulos js-AMB/painel-*.js embutidos
// b719 — P1-06 do ROTEIRO-LIQUIDACAO-2026-11 (auditoria do Codex, 15/11), LADO DO PAINEL. A extensao viva e a Toolbox
// (Mover-Pedidos, PR #904, 2.1.19): o registro passa a ir pra area da empresa certa e o que NAO gravou fica numa fila
// que ela entrega a qualquer painel do Devolucoes que abrir (GOOD_BRIDGE_FALHAS_REGISTRO). Aqui o painel:
//   - regrava as pendencias DESTA empresa (a sessao admin daqui so vale aqui), manda limpar as que gravou, avisa o resto;
//   - ao gerar NF, se nem o painel nem a extensao registraram, AVISA que a NF existe no Bling (antes: catch mudo).
// A extensao-bridge/ deste repo (congelada desde 28/08) foi APAGADA no b753 (H-10): a extensao viva e a Toolbox do
// Mover-Pedidos (good-toolbox-extensao/). Este teste le o PAINEL, que e o lado deste repo.
// Roda com: node test/painel-registro-pendente-da-bridge.test.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const RAIZ = path.join(__dirname, '..');
const PB = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'js-AMB', 'painel-bridge.js'), 'utf8');

function fonte(src, nome) {
  const i = src.search(new RegExp('(?:async )?function ' + nome + '\\s*\\('));
  if (i < 0) return '';
  let j = src.indexOf('{', i), p = 0, k = j;
  for (; k < src.length; k++) { if (src[k] === '{') p++; else if (src[k] === '}') { p--; if (p === 0) break; } }
  return src.slice(i, k + 1);
}
function montar(empresa, respostas) {
  const log = { puts: [], alerts: [], posts: [], confirms: [] };
  const ctx = {
    window: { APP_EMPRESA: empresa, APP_BASE: empresa === 'good' ? '' : '/' + empresa, postMessage: (m) => log.posts.push(m) },
    alert: (t) => log.alerts.push(t), confirm: (t) => { log.confirms.push(t); return !!log.responderConfirm; }, console: { log() {} }, String, Object, Array, JSON, Promise, encodeURIComponent,
    // respostas[id]: true = 200 {ok:true}; false = 401; 'banco' = 200 {ok:false, erro} (a fabrica responde assim quando o banco falha);
    // 'ausente' = 404 e 'conflito' = 409, no formato de lib/registro-nf-devolucao.js; uma funcao decide pela NOTA do corpo
    fetch: async (url, opts) => { log.puts.push(String(url)); const id = String(url).split('/').pop(); let v = respostas[id];
      if (typeof v === 'function') v = v(JSON.parse(opts.body).nf_devolucao_id_bling);
      if (v === 'ausente') return { ok: false, status: 404, json: async () => ({ ok: false, ausente: true, erro: 'o card ' + id + ' nao existe mais — a NF esta no Bling SEM card.' }) };
      if (v === 'conflito') return { ok: false, status: 409, json: async () => ({ ok: false, conflito: true, erro: 'o card ja esta ligado a NF de devolucao 127000 — NAO troquei.' }) };
      return { ok: v !== false, status: v === false ? 401 : 200, json: async () => (v === 'banco' ? { ok: false, erro: 'Registro nao encontrado' } : { ok: true }) }; },
  };
  vm.createContext(ctx);
  vm.runInContext(fonte(PB, 'chaveDaEmpresaDoPainel') + '\n' + fonte(PB, 'tratarFalhasDeRegistroDaBridge'), ctx);
  return { ctx, log };
}
const FALHAS = [
  { empresa: 'girassol', devolucaoId: '42', idNotaDevolucao: '555', numero: '127999', erro: 'HTTP 401' },
  { empresa: 'girassol', devolucaoId: '43', idNotaDevolucao: '556', numero: '128000', erro: 'HTTP 500' },
  { empresa: 'ambtotal', devolucaoId: '9', idNotaDevolucao: '1', numero: '2', erro: 'HTTP 401' },
];

(async () => {
  // painel da Girassol: regrava as 2 dela (uma falha de novo), nao toca na da AMB, limpa a que gravou, avisa o resto
  {
    const t = montar('girassol', { 42: true, 43: false });
    const recarregados = []; t.ctx.window.atualizarUmCard = async (id) => { recarregados.push(String(id)); };
    const r = await t.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(recarregados.join() === '42', '  Codex #590: o card regravado e recarregado (atualizarUmCard) — deixa de oferecer "gerar" e ganha o link da NF');
    ok(t.log.puts.length === 2 && t.log.puts.every((u) => /^\/girassol\/api\/admin\/registrar-devolucao-gerada\/4[23]$/.test(u)), '⚠️ regrava SO as da Girassol, na area da Girassol (' + t.log.puts.join(', ') + ')');
    ok(r.gravadas.length === 1 && r.gravadas[0].devolucaoId === '42', '  a 42 gravou');
    ok(t.log.posts.length === 1 && t.log.posts[0].tipo === 'GOOD_BRIDGE_FALHAS_LIMPAR' && t.log.posts[0].chaves.join() === 'girassol:42:555,girassol:42', '  manda limpar SO a que gravou — pela nota e, como o card nao tem outra pendente, pela chave antiga tambem: ' + t.log.posts[0].chaves.join());
    const texto = t.log.alerts.join('\n');
    ok(/1 NF\(s\).*gravadas agora/.test(texto) && /43 → NF 128000/.test(texto) && /1 registro\(s\) de OUTRA empresa/.test(texto), '  o aviso diz: 1 gravada, a 43 continua sem gravar (com a NF), 1 de outra empresa');
  }
  // Codex #590 (P1): 200 com { ok:false } (banco falhou na fabrica) NAO limpa a pendencia
  {
    const t = montar('girassol', { 42: 'banco', 43: true });
    const r = await t.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(r.gravadas.length === 1 && r.gravadas[0].devolucaoId === '43' && t.log.posts[0].chaves.join() === 'girassol:43:556,girassol:43', '⚠️ HTTP 200 com ok:false NAO conta como gravada: so a 43 vai no limpar');
    ok(/42 → NF 127999 \(servidor: Registro nao encontrado\)/.test(t.log.alerts.join('\n')), '  e o aviso diz o motivo que o servidor deu');
  }
  // painel da AMB chega como 'amb' (caminho da URL): resolve pra ambtotal
  {
    const t = montar('amb', { 9: true });
    const r = await t.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(t.log.puts.length === 1 && t.log.puts[0] === '/amb/api/admin/registrar-devolucao-gerada/9' && r.gravadas.length === 1, '  painel em /amb regrava a da ambtotal, e so ela');
  }
  // A325 (23/12): a Toolbox nao joga mais pendencia fora. O que o servidor recusa DE VEZ so sai pela mao do admin.
  for (const tipo of ['ausente', 'conflito']) {
    // o admin ainda nao conferiu: nada e limpo, o aviso continua
    const n = montar('girassol', { 42: tipo, 43: false });
    const rn = await n.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(n.log.confirms.length === 1 && /NF de devolução 127999/.test(n.log.confirms[0]) && /devolução 42/.test(n.log.confirms[0]) && /(nao existe mais|ja esta ligado)/.test(n.log.confirms[0]),
      '⚠️ A325 ' + tipo + ': o painel PERGUNTA ao admin, com a nota, o card e a instrucao do servidor (so a recusa de vez; a 401 nao pergunta)');
    ok(n.log.posts.length === 0 && rn.dispensadas.length === 0 && rn.sobraram.filter((f) => f.empresa === 'girassol').length === 2 && /42 → NF 127999/.test(n.log.alerts.join('\n')),
      '⚠️ A325 ' + tipo + ': "ainda nao" = nada e limpo e o aviso continua');
    // o admin conferiu no Bling: sai da lista (e so ela)
    const s = montar('girassol', { 42: tipo, 43: false }); s.log.responderConfirm = true;
    const rs = await s.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(s.log.posts.length === 1 && s.log.posts[0].chaves.join() === 'girassol:42:555,girassol:42' && rs.dispensadas.length === 1 && !/42 → NF 127999/.test(s.log.alerts.join('\n')) && /43 → NF 128000/.test(s.log.alerts.join('\n')),
      '⚠️ A325 ' + tipo + ': "ja resolvi" = a pendencia sai da lista; a 43 (falha passageira) segue avisando — ' + (s.log.posts[0] ? s.log.posts[0].chaves.join() : 'sem limpar'));
  }
  {
    // a recusa de vez de OUTRA empresa nao e perguntada aqui (o painel dela e que sabe)
    const o = montar('good', { 9: 'ausente' }); o.log.responderConfirm = true;
    await o.ctx.tratarFalhasDeRegistroDaBridge(FALHAS);
    ok(o.log.confirms.length === 0 && o.log.puts.length === 0 && o.log.posts.length === 0, '  pendencia de outra empresa: este painel nao grava, nao pergunta, nao limpa');
    // duas notas pendentes do MESMO card: gravar uma limpa SO ela (sem a chave antiga, que levaria as duas)
    const DUAS = [{ empresa: 'girassol', devolucaoId: '42', idNotaDevolucao: '555', numero: '127999' }, { empresa: 'girassol', devolucaoId: '42', idNotaDevolucao: '777', numero: '128500' }];
    const d = montar('girassol', { 42: (nota) => (nota === '555' ? true : 'conflito') });
    const rd = await d.ctx.tratarFalhasDeRegistroDaBridge(DUAS);
    ok(rd.gravadas.length === 1 && d.log.posts.length === 1 && d.log.posts[0].chaves.join() === 'girassol:42:555', '⚠️ A325: duas notas do mesmo card — limpa SO a que gravou (sem a chave do card inteiro): ' + (d.log.posts[0] ? d.log.posts[0].chaves.join() : ''));
    const d2 = montar('girassol', { 42: (nota) => (nota === '555' ? true : 'conflito') }); d2.log.responderConfirm = true;
    await d2.ctx.tratarFalhasDeRegistroDaBridge(DUAS);
    ok(d2.log.posts[0].chaves.join() === 'girassol:42:555,girassol:42:777,girassol:42', '  e quando as duas saem (uma gravou, a outra o admin dispensou), a chave do card vai junto: ' + d2.log.posts[0].chaves.join());
  }
  // sem falhas: silencio
  {
    const t = montar('good', {});
    await t.ctx.tratarFalhasDeRegistroDaBridge([]);
    ok(t.log.alerts.length === 0 && t.log.posts.length === 0, '  lista vazia: nenhum alerta, nenhum limpar');
  }
  // o painel escuta a mensagem da extensao e as 2 chamadas do gerar-NF avisam quando nem painel nem extensao registraram
  ok(/event\.data\.tipo !== 'GOOD_BRIDGE_FALHAS_REGISTRO'/.test(PB), 'painel-bridge escuta GOOD_BRIDGE_FALHAS_REGISTRO');
  const PG = fs.readFileSync(path.join(RAIZ, 'amb-devolucoes', 'public-AMB', 'js-AMB', 'painel-gerar-nf.js'), 'utf8');
  ok((PG.match(/FOI CRIADA no Bling, mas o sistema N[ÃA]O conseguiu registrar/g) || []).length === 2 && /result\.auto_registro && result\.auto_registro\.ok/.test(PG), '⚠️ painel-gerar-nf: as 2 chamadas avisam quando nem o painel nem a extensao (auto_registro) registraram');
  ok(!/\} catch \(e\) \{ \/\* extensao ja registrou sozinha \*\/ \}/.test(PG), '  o catch mudo "extensao ja registrou sozinha" sumiu');
  // Codex #590: o JSON decide (registroConfirmado) e a esteira preserva o resultado quando o registro falha
  {
    const vm2 = require('vm'); const c = {}; vm2.createContext(c); vm2.runInContext(fonte(PG, 'registroConfirmado'), c);
    const resp = (okHttp, j) => ({ ok: okHttp, json: async () => j });
    const [a, b, d, e] = await Promise.all([c.registroConfirmado(resp(true, { ok: true })), c.registroConfirmado(resp(true, { ok: false, erro: 'x' })), c.registroConfirmado(resp(false, { ok: true })), c.registroConfirmado({ ok: true, json: async () => { throw new Error('nao e json'); } })]);
    ok(a === true && b === false && d === false && e === false, '⚠️ registroConfirmado: so 200 + JSON ok:true conta (200 com ok:false, 4xx e nao-JSON = nao registrou)');
    ok((PG.match(/const reg = await registrarNFNoCard\(devolucaoId/g) || []).length === 2 && /if \(await registroConfirmado\(r\)\)/.test(PG), '  as 2 chamadas registram pela mesma funcao, que usa registroConfirmado (01/01/2027, GW02)');
    const gds = fonte(PG, 'gerarDevolucaoSilenciosa');
    ok(/registro_falhou: !!erroRegistro, erro_registro: erroRegistro/.test(gds) && !/throw new Error\('A NF de devolu/.test(gds), '  gerarDevolucaoSilenciosa devolve o resultado com registro_falhou em vez de lancar (o numero sobrevive pro lembrete)');
    const est = fonte(PG, 'rodarEsteira');
    ok(/if \(r\.registro_falhou\) \{\s*falhas\+\+;/.test(est) && /if \(manterAbertoProblemas \|\| r\.registro_falhou\)/.test(est) && /if \(manterAbertoProblemas\) lembretesEstoque\.push/.test(est),
       '  esteira: registro falhou = conta a falha, mantem o card ABERTO (nao conclui sem NF gravada) e o lembrete de estoque continua saindo');
  }
  const PAINEL = require('./_fonte-painel').fonteCrua();
  for (const m of ['painel-bridge', 'painel-gerar-nf']) {
    // 11/12: o ?v= e AUTOMATICO — no fonte e `auto`, e quem serve a pagina poe a marca do arquivo (test/versao-automatica-servida)
    const v = PAINEL.match(new RegExp(m + '\\.js\\?v=(\\w+)'));
    ok(v && v[1] === 'auto', `  ${m}.js com ?v= automatico (?v=${v ? v[1] : '?'})`);
  }
  // b753 (H-10): a copia congelada saiu do repo — se voltar, alguem vai auditar codigo morto de novo (foi o que o Codex fez em 15/11)
  ok(!fs.existsSync(path.join(RAIZ, 'extensao-bridge')), '⚠️ H-10: a extensao-bridge/ congelada NAO esta mais no repo (a extensao viva e a Toolbox do Mover-Pedidos)');
  ok(!fs.existsSync(path.join(RAIZ, 'test', 'extensao-empresa-em-todas-as-etapas.test.js')), '  nenhum teste da extensao mora aqui (a viva e a Toolbox)');

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (o teste estourou): ' + (e && e.stack || e)); process.exit(1); });
