'use strict';
// 31/12/2026 — o dono, sobre estender o indice de NF de devolucao (o que casa pelo numero do pedido) pra 180 dias:
// "se quiser, ok, mas cria aquele esqueminha de se entrar deploy cair etc, refaz... senao vai cair e ficar parado. pra
// refazer ate acabar entao".
// A peca `lib/nf-dev-leitura.js` (das tres empresas): lista por fatias de data, detalhe GUARDADO (nao rele), guarda a cada
// N e no fim, e diz se a montagem ficou pendente. Aqui ela roda de verdade, com um Bling de mentira (sem data = so 30
// dias, como o de verdade) e um armazem de mentira que guarda o que foi salvo — e "reinicia" o servidor no meio.
// No fim, a ligacao nas duas rotas (server.js da GOOD e a fabrica da AMB/Girassol).
// Roda com: node test/nf-dev-leitura.test.js
require('./_fonte-fabrica');   // docs/MODULARIZACAO.md: le a fabrica (app-AMB.js) com os blocos de lib-AMB de volta no lugar
const fs = require('fs');
const path = require('path');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const DIA = 864e5;
const { criar } = require('../lib/nf-dev-leitura');

function mundo(notas) {
  const pedidos = { lista: 0, detalhe: [], semData: 0 };
  let falharDetalhe = new Set(), falharLista = false;
  const chamar = async (c, o) => {
    if (/^\/nfe\?/.test(c)) {
      pedidos.lista++;
      if (falharLista) return { ok: false, status: 429 };
      const pg = Number((/pagina=(\d+)/.exec(c) || [])[1]);
      const ini = (/dataEmissaoInicial=([\d-]+)/.exec(c) || [])[1], fim = (/dataEmissaoFinal=([\d-]+)/.exec(c) || [])[1];
      if (!ini) pedidos.semData++;
      const hora = Date.now() % DIA;
      const de = ini ? Date.parse(ini + 'T00:00:00Z') + hora : Date.now() - 30 * DIA, ate = fim ? Date.parse(fim + 'T00:00:00Z') + hora : Date.now() + DIA;
      const cabem = notas.filter((n) => { const t = Date.parse(n.dataEmissao.replace(' ', 'T') + 'Z'); return t >= de && t <= ate; });
      return { ok: true, status: 200, data: { data: cabem.slice((pg - 1) * 100, pg * 100) } };
    }
    const m = /^\/nfe\/(\w+)$/.exec(c);
    if (m) {
      pedidos.detalhe.push(m[1]);
      if (falharDetalhe.has(m[1])) return { ok: false, status: 429 };
      const n = notas.find((x) => String(x.id) === m[1]);
      return { ok: true, status: 200, data: { data: { id: n.id, situacao: n.situacao, numeroPedidoLoja: 'PED-' + n.id, serie: 1, chaveAcesso: 'CH' + n.id,
        naturezaOperacao: { id: 777, descricao: 'Devolucao' }, itens: [{ codigo: 'SKU-' + n.id, descricao: 'nao vai pro guardado' }], contato: { nome: 'Nome Que Nao Vai Pro Guardado', numeroDocumento: '000' } } } };
    }
    return { ok: false, status: 404 };
  };
  return { chamar, pedidos, falharDetalhe, falharLista: (v) => { falharLista = v; } };
}
function armazemDeMentira() {
  const disco = {}; let gravacoes = 0, leituraFalha = false, gravacaoFalha = false;
  return { disco, gravacoes: () => gravacoes, quebrarLeitura: (v) => { leituraFalha = v; }, quebrarGravacao: (v) => { gravacaoFalha = v; },
    salvar: async (nome, obj) => { if (gravacaoFalha) return { ok: false, erro: 'fora do ar' }; gravacoes++; disco[nome] = JSON.parse(JSON.stringify(obj)); return { ok: true }; },
    carregarComEstado: async (nome) => (leituraFalha ? { ok: false, erro: 'fora do ar' } : { ok: true, obj: disco[nome] ? JSON.parse(JSON.stringify(disco[nome])) : null }) };
}
const agora = Date.now();
const quando = (dias) => new Date(agora - dias * DIA - 3600e3).toISOString().replace('T', ' ').slice(0, 19);
// 1 nota de entrada a cada 2 dias, de hoje ate 170 dias atras = 86 notas (so ~15 cabem nos ultimos 30 dias)
const NOTAS = []; for (let d = 0; d <= 170; d += 2) NOTAS.push({ id: 1000 + d, numero: String(5000 + d), serie: 1, dataEmissao: quando(d), situacao: 5, contato: { nome: 'Cliente ' + d } });
NOTAS.sort((a, b) => (a.dataEmissao < b.dataEmissao ? 1 : -1));
const novaPeca = (m, arm, extra) => criar(Object.assign({ armazem: arm, chamar: m.chamar, tipo: () => '0', dias: () => 180, pausaMs: 0, salvarACada: 10, agendar: () => {} }, extra || {}));
// um relogio de mentira: guarda o que foi agendado e roda quando o teste manda
function relogio() { const fila = []; return { agendar: (fn, ms) => { fila.push({ fn, ms }); }, fila, rodar: async () => { const a = fila.splice(0); for (const x of a) await x.fn(); await new Promise((r) => setImmediate(r)); return a.length; } }; }
async function montar(peca) { const L = await peca.listar(); let lidas = 0, falhou = 0; for (const it of L.ids) { const r = await peca.detalhe(it); if (r.ok) lidas++; else falhou++; } return { L, lidas, falhou }; }

(async () => {
  // ── 1) a janela inteira, por fatias, e o detalhe guardado
  const arm = armazemDeMentira();
  {
    const m = mundo(NOTAS); const p = novaPeca(m, arm);
    const r = await montar(p);
    ok(r.L.ids.length === NOTAS.length && !r.L.falhou && !r.L.truncada, '⚠️ a lista cobre os 180 dias: ' + r.L.ids.length + ' de ' + NOTAS.length + ' notas (sem data seriam so as do ultimo mes), sem repetir');
    ok(m.pedidos.semData === 0, '⚠️ nenhuma lista e pedida ao Bling sem data');
    ok(m.pedidos.detalhe.length === NOTAS.length && r.lidas === NOTAS.length, '  1a montagem: le o detalhe de cada nota (' + m.pedidos.detalhe.length + ')');
    ok(p.pendente() === true, '⚠️ enquanto a montagem nao e fechada, ela esta PENDENTE');
    await p.fechar(true);
    ok(p.pendente() === false && arm.disco['nf-dev-detalhes'].completo === true && Object.keys(arm.disco['nf-dev-detalhes'].notas).length === NOTAS.length, '⚠️ fechada: guardada inteira no armazem, e nao esta mais pendente');
    const txt = JSON.stringify(arm.disco['nf-dev-detalhes']);
    ok(!/Nome Que Nao Vai|numeroDocumento|nao vai pro guardado/.test(txt) && /PED-1000/.test(txt) && /SKU-1000/.test(txt), '⚠️ o guardado leva so o que o indice usa (pedido, SKU, chave, natureza) — nada de nome ou documento do cliente');
    // 2a montagem, no MESMO processo: nenhuma nota e relida
    const antes = m.pedidos.detalhe.length;
    const r2 = await montar(p);
    ok(m.pedidos.detalhe.length === antes && r2.lidas === NOTAS.length && p.estado().vindas_do_guardado === NOTAS.length, '⚠️ 2a montagem: NENHUM detalhe e pedido de novo ao Bling (todos vem do guardado)');
    const gravou = arm.gravacoes(); await p.fechar(true);
    ok(arm.gravacoes() === gravou, '  montagem sem nada de novo: o arquivo do armazem NAO e regravado');
    ok((await p.detalhe(r2.L.ids[0])).data.data.numeroPedidoLoja === 'PED-' + r2.L.ids[0].id, '  o detalhe guardado tem o mesmo formato do Bling ({ ok, data: { data } })');
  }
  // ── 2) "reiniciou o servidor": peca nova, mesmo armazem → le so a nota nova e a que mudou de situacao
  {
    const notas2 = NOTAS.map((n) => Object.assign({}, n));
    notas2.find((n) => n.id === 1040).situacao = 2;   // foi cancelada depois
    notas2.unshift({ id: 9999, numero: '9999', serie: 1, dataEmissao: quando(0.2), situacao: 5, contato: { nome: 'Nova' } });
    const m = mundo(notas2); const p = novaPeca(m, arm);
    const r = await montar(p);
    ok(m.pedidos.detalhe.slice().sort().join(',') === '1040,9999' && r.lidas === notas2.length, '⚠️ depois de reiniciar: so a nota NOVA e a que MUDOU de situacao sao lidas no Bling (' + m.pedidos.detalhe.join(',') + ')');
    await p.fechar(true);
  }
  // ── 3) CAIU NO MEIO (deploy/queda): o que ja foi lido esta guardado, o boot sabe que ficou pendente e a retomada le so o resto
  {
    const arm3 = armazemDeMentira();
    const m = mundo(NOTAS); const p = novaPeca(m, arm3);
    // a montagem para no meio, sem fechar: e o que um deploy ou uma queda fazem com o processo
    const Lq = await p.listar();
    for (const it of Lq.ids.slice(0, 37)) await p.detalhe(it);
    const caiu = m.pedidos.detalhe.length === 37;
    const guardadas = Object.keys((arm3.disco['nf-dev-detalhes'] || { notas: {} }).notas).length;
    ok(caiu && guardadas >= 30 && guardadas <= 37 && arm3.disco['nf-dev-detalhes'].completo === false, '⚠️ caiu depois de 37 notas: ' + guardadas + ' ja estavam guardadas, marcadas como montagem em andamento');
    // o servidor sobe de novo
    const m2 = mundo(NOTAS); const p2 = novaPeca(m2, arm3);
    ok((await p2.carregar()) === true && p2.pendente() === true, '⚠️ no boot: a peca carrega o guardado e diz que ha montagem PENDENTE (e o que faz o sistema retomar sozinho)');
    const r = await montar(p2);
    ok(m2.pedidos.detalhe.length === NOTAS.length - guardadas && r.lidas === NOTAS.length, '⚠️ a retomada le so o que faltava: ' + m2.pedidos.detalhe.length + ' de ' + NOTAS.length + ' (as outras ' + guardadas + ' vieram do guardado)');
    await p2.fechar(true);
    const p3 = novaPeca(mundo(NOTAS), arm3);
    ok((await p3.carregar()) === true && p3.pendente() === false, '  terminou: no boot seguinte nao ha nada pendente');
  }
  // ── 4) "nao sei" nao e "nao existe"
  {
    const arm4 = armazemDeMentira();
    const m = mundo(NOTAS); const p = novaPeca(m, arm4);
    m.falharDetalhe.add('1002'); m.falharDetalhe.add('1004');
    const r = await montar(p);
    ok(r.falhou === 2 && r.lidas === NOTAS.length - 2, '⚠️ detalhe que o Bling recusou volta { ok:false } (quem usa conta a montagem como parcial)');
    await p.fechar(false);
    ok(arm4.disco['nf-dev-detalhes'].completo === false && !arm4.disco['nf-dev-detalhes'].notas['1002'], '⚠️ e NAO e guardado: a nota que falhou sera lida de novo');
    m.falharDetalhe.clear();
    const antes = m.pedidos.detalhe.length;
    await montar(p);
    ok(m.pedidos.detalhe.slice(antes).sort().join(',') === '1002,1004', '⚠️ a montagem seguinte le so as duas que tinham falhado');
    // a LISTA falhou: nada do guardado e esquecido
    m.falharLista(true);
    const L = await p.listar();
    ok(L.falhou === true && L.ids.length === 0 && p.estado().notas_guardadas === NOTAS.length, '⚠️ lista que o Bling recusou: avisa `falhou` e NAO esquece as notas guardadas');
    m.falharLista(false);
    // o armazem fora do ar na leitura: nao grava por cima do que nao conseguiu ler
    const arm5 = armazemDeMentira(); arm5.disco['nf-dev-detalhes'] = JSON.parse(JSON.stringify(arm4.disco['nf-dev-detalhes'])); arm5.quebrarLeitura(true);
    const tinha = Object.keys(arm5.disco['nf-dev-detalhes'].notas).length;
    const p5 = novaPeca(mundo(NOTAS.slice(0, 3)), arm5);
    await montar(p5); const g = await p5.fechar(true);
    ok(g.ok === false && tinha > 80 && Object.keys(arm5.disco['nf-dev-detalhes'].notas).length === tinha && arm5.gravacoes() === 0, '⚠️ armazem que nao deixou LER: a peca nao grava por cima (nao apaga o que estava guardado)');
    // (Codex #758) o teto de chamadas de lista: avisa que cortou, nao esquece nada, e a tentativa seguinte CONTINUA de onde
    // parou (recomecar da pagina 1 pararia sempre no mesmo lugar e as notas antigas nunca entrariam)
    const arm6 = armazemDeMentira(); const m6 = mundo(NOTAS); const p6 = novaPeca(m6, arm6, { tetoChamadasLista: 3 });
    const L6 = await p6.listar();
    ok(L6.truncada === true && L6.chamadas === 3 && L6.ids.length < NOTAS.length && L6.continuou === false, '  teto de chamadas de lista: avisa `truncada` (a montagem fica parcial)');
    ok(arm6.disco['nf-dev-detalhes'] && arm6.disco['nf-dev-detalhes'].completo === false, '⚠️ lista que nao fechou: o "ficou pela metade" ja vai pro armazem (um deploy agora nao apaga a pendencia)');
    const vistos = [L6.ids.length]; let Lf = L6, voltas = 1;
    while (Lf.truncada && voltas < 10) { Lf = await p6.listar(); vistos.push(Lf.ids.length); voltas++; }
    ok(!Lf.truncada && !Lf.falhou && Lf.continuou === true && Lf.ids.length === NOTAS.length && new Set(Lf.ids.map((x) => x.id)).size === NOTAS.length && vistos.every((n, i) => i === 0 || n > vistos[i - 1]),
      '⚠️ cada tentativa AVANCA a lista (' + vistos.join(' → ') + ' notas) ate fechar os 180 dias, sem repetir nota');
    ok(m6.pedidos.lista <= 3 * voltas && m6.pedidos.lista >= 9, '  sem pedir de novo as paginas ja lidas (' + m6.pedidos.lista + ' chamadas de lista no total)');
    const L7 = await p6.listar();
    ok(L7.continuou === false && L7.truncada === true && L7.ids.length === L6.ids.length, '  depois de fechada, a lista seguinte comeca do zero');
    // a lista que FALHA numa pagina tambem continua dali
    const m8 = mundo(NOTAS); const p8 = novaPeca(m8, armazemDeMentira());
    const origChamar = m8.chamar; let n = 0;
    const p9 = novaPeca({ chamar: async (c, o) => { if (/^\/nfe\?/.test(c) && ++n === 4) return { ok: false, status: 429 }; return origChamar(c, o); } }, armazemDeMentira());
    void p8;
    const La = await p9.listar(); const Lb = await p9.listar();
    ok(La.falhou === true && La.ids.length > 0 && Lb.falhou === false && Lb.continuou === true && Lb.ids.length === NOTAS.length, '⚠️ lista que o Bling recusou na 4a pagina: a seguinte continua dali e fecha (' + La.ids.length + ' → ' + Lb.ids.length + ')');
    // lista que falha LOGO DE CARA: a pendencia fica gravada, e um servidor novo retoma no boot
    const arm10 = armazemDeMentira(); const m10 = mundo(NOTAS); m10.falharLista(true);
    const p10 = novaPeca(m10, arm10); const L10 = await p10.listar();
    const rel10 = relogio(); let retomou10 = 0;
    const p11 = novaPeca(mundo(NOTAS), arm10, { agendar: rel10.agendar }); p11.ligar(async () => { retomou10++; });
    const b11 = await p11.noBoot(); await rel10.rodar();
    ok(L10.falhou && L10.ids.length === 0 && arm10.disco['nf-dev-detalhes'] && arm10.disco['nf-dev-detalhes'].completo === false && b11 === true && retomou10 === 1,
      '⚠️ (Codex #758) lista que falhou logo de cara, sem nota nenhuma: a pendencia ja esta no armazem e o boot de um servidor novo retoma');
  }

  // ── 4b) (Codex #758) OS RELOGIOS: refazer a montagem, o boot com o armazem fora do ar, e a gravacao que falhou
  {
    // refazer a montagem: um agendamento por vez, com limite; zerar devolve as tentativas
    const rel = relogio(); let montagens = 0;
    const p = novaPeca(mundo(NOTAS), armazemDeMentira(), { agendar: rel.agendar, tentativasMax: 3 });
    ok(p.retomar() === false, '  sem montagem ligada, retomar nao agenda nada');
    p.ligar(async () => { montagens++; });
    ok(p.retomar() === true && p.retomar() === false && rel.fila.length === 1 && rel.fila[0].ms === 2 * 60 * 1000, '⚠️ retomar: UM agendamento por vez, pra daqui a 2 minutos');
    await rel.rodar(); p.retomar(); await rel.rodar(); p.retomar(); await rel.rodar();
    ok(montagens === 3 && p.retomar() === false && rel.fila.length === 0, '⚠️ no maximo 3 tentativas seguidas (o limite): a 4a nao e agendada — nao vira laco no Bling');
    p.zerarTentativas();
    ok(p.retomar() === true, '  zeradas (a montagem fechou, ou o admin pediu): volta a agendar');

    // o boot com o armazem FORA DO AR: pergunta de novo, e quando ele volta a montagem pendente e retomada
    const arm = armazemDeMentira();
    const m1 = mundo(NOTAS); const antes = novaPeca(m1, arm);
    const L = await antes.listar(); for (const it of L.ids.slice(0, 12)) await antes.detalhe(it);   // ficou pela metade e "caiu"
    arm.quebrarLeitura(true);
    const rel2 = relogio(); let retomou = 0;
    const p2 = novaPeca(mundo(NOTAS), arm, { agendar: rel2.agendar });
    p2.ligar(async () => { retomou++; });
    const r1 = await p2.noBoot();
    ok(r1 === false && rel2.fila.length === 1 && retomou === 0, '⚠️ boot com o armazem fora do ar: nao desiste — agenda perguntar de novo');
    arm.quebrarLeitura(false);
    await rel2.rodar();          // pergunta de novo: agora leu, viu a montagem pendente e agendou a retomada
    await rel2.rodar();          // a retomada
    ok(retomou === 1, '⚠️ o armazem voltou: a montagem que tinha ficado pela metade e retomada sozinha');

    // a GRAVACAO falhou no fim da montagem: e refeita sozinha, sem depender de outra montagem
    const arm3 = armazemDeMentira(); const rel3 = relogio();
    const m3 = mundo(NOTAS.slice(0, 8)); const p3 = novaPeca(m3, arm3, { agendar: rel3.agendar });
    await p3.carregar();
    arm3.quebrarGravacao(true);
    await montar(p3); const g = await p3.fechar(true);
    ok(g.ok === false && !arm3.disco['nf-dev-detalhes'] && rel3.fila.length === 1 && p3.estado().gravacao_pendente === true, '⚠️ a gravacao falhou: nada no armazem ainda, e a regravacao fica agendada');
    await rel3.rodar();
    ok(!arm3.disco['nf-dev-detalhes'] && rel3.fila.length === 1, '  armazem ainda fora: tenta de novo depois');
    arm3.quebrarGravacao(false);
    await rel3.rodar();
    ok(arm3.disco['nf-dev-detalhes'] && Object.keys(arm3.disco['nf-dev-detalhes'].notas).length === 8 && arm3.disco['nf-dev-detalhes'].completo === true && rel3.fila.length === 0 && m3.pedidos.detalhe.length === 8,
      '⚠️ o armazem voltou: as 8 notas lidas sao gravadas SEM ler o Bling de novo (e sem esperar outra montagem)');

    // o guardado que chega DEPOIS de uma montagem (armazem fora no comeco) nao passa por cima do que acabou de ser lido
    const arm4 = armazemDeMentira();
    arm4.disco['nf-dev-detalhes'] = { v: 1, completo: true, em: 1, notas: { '1000': { s: '5', d: { situacao: 5, numeroPedidoLoja: 'VELHO', itens: [] } }, '7777': { s: '5', d: { situacao: 5, numeroPedidoLoja: 'SO-NO-ARQUIVO', itens: [] } } } };
    arm4.quebrarLeitura(true);
    const rel4 = relogio(); const m4 = mundo(NOTAS.slice(0, 5)); const p4 = novaPeca(m4, arm4, { agendar: rel4.agendar });
    await montar(p4); await p4.fechar(true);
    arm4.quebrarLeitura(false);
    await rel4.rodar();
    const d4 = arm4.disco['nf-dev-detalhes'].notas;
    ok(d4['1000'] && d4['1000'].d.numeroPedidoLoja === 'PED-1000' && d4['7777'] && d4['7777'].d.numeroPedidoLoja === 'SO-NO-ARQUIVO', '⚠️ guardado lido depois da montagem: a nota lida agora vale (nao volta a velha) e a que so estava no arquivo nao se perde');

    // (Codex #758) a nota que entra ENQUANTO um arquivo esta subindo nao pode ser dada por guardada. O caso: a 1a gravacao
    // falha, a regravacao agendada sobe a foto com 1 nota, e a montagem le a 2a nota com esse arquivo ainda no ar.
    {
      const disco = {}; let falhar = true; const noAr = [];
      const armLento = { carregarComEstado: async () => ({ ok: true, obj: null }),
        salvar: (nome, obj) => { if (falhar) return Promise.resolve({ ok: false, erro: 'fora do ar' });
          const foto = JSON.parse(JSON.stringify(obj)); return new Promise((r) => { noAr.push(() => { disco[nome] = foto; r({ ok: true }); }); }); } };
      const rel = relogio(); const m = mundo(NOTAS.slice(0, 2));
      const p = novaPeca(m, armLento, { salvarACada: 99, agendar: rel.agendar });
      const L = await p.listar();
      await p.detalhe(L.ids[0]);                              // le a 1a nota; a gravacao falha e a regravacao fica agendada
      falhar = false;
      const regravando = rel.rodar();                         // a regravacao comeca: a foto (1 nota) fica subindo
      for (let i = 0; i < 50 && !noAr.length; i++) await new Promise((r) => setImmediate(r));
      const fotoNoAr = noAr.length === 1;
      await p.detalhe(L.ids[1]);                              // a 2a nota entra na memoria com o arquivo ainda no ar
      noAr.shift()(); await regravando;                       // o arquivo termina de subir: tem so a 1a
      const soUma = Object.keys(disco['nf-dev-detalhes'].notas).length === 1;
      const f = p.fechar(false);
      for (let i = 0; i < 50 && !noAr.length; i++) await new Promise((r) => setImmediate(r));
      const gravouDeNovo = noAr.length === 1; if (gravouDeNovo) noAr.shift()();
      const rf = await f;
      ok(fotoNoAr && soUma && gravouDeNovo && rf.ok === true && !rf.sem_mudanca && Object.keys(disco['nf-dev-detalhes'].notas).length === 2,
        '⚠️ nota que entrou com um arquivo SUBINDO: o fechamento grava de novo (nao responde "sem mudanca") e as 2 ficam no armazem');
      // uma gravacao pedida com outra ainda no ar: espera a vez (nunca duas subindo juntas), e vale o ultimo estado
      const g1 = p.fechar(true);
      for (let i = 0; i < 50 && !noAr.length; i++) await new Promise((r) => setImmediate(r));
      const g2 = p.fechar(false);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      const soUmaNoAr = noAr.length === 1;
      noAr.shift()(); await g1;
      for (let i = 0; i < 50 && !noAr.length; i++) await new Promise((r) => setImmediate(r));
      const veioASegunda = noAr.length === 1; if (veioASegunda) noAr.shift()();
      await g2;
      ok(soUmaNoAr && veioASegunda && disco['nf-dev-detalhes'].completo === false, '  gravacao pedida com outra no ar: espera a vez (nunca duas subindo juntas) e vale o ultimo estado');
    }
    // (Codex #758) montagem que nao conseguiu ler NENHUM detalhe ficou pela metade do mesmo jeito: o boot retoma
    {
      const arm = armazemDeMentira(); const m = mundo(NOTAS.slice(0, 4));
      for (const n of NOTAS.slice(0, 4)) m.falharDetalhe.add(String(n.id));
      const p = novaPeca(m, arm); await montar(p); await p.fechar(false);
      ok(arm.disco['nf-dev-detalhes'] && arm.disco['nf-dev-detalhes'].completo === false && Object.keys(arm.disco['nf-dev-detalhes'].notas).length === 0, '  o Bling recusou todos os detalhes: fica guardado "montagem pela metade", sem nota nenhuma');
      const rel = relogio(); let retomou = 0;
      const p2 = novaPeca(mundo(NOTAS.slice(0, 4)), arm, { agendar: rel.agendar }); p2.ligar(async () => { retomou++; });
      const r = await p2.noBoot(); await rel.rodar();
      ok(r === true && retomou === 1, '⚠️ no boot, essa montagem (sem nenhuma nota guardada) TAMBEM e retomada');
      const p3 = novaPeca(mundo(NOTAS), armazemDeMentira(), { agendar: rel.agendar }); p3.ligar(async () => { retomou++; });
      ok((await p3.noBoot()) === false && rel.fila.length === 0, '  empresa que nunca montou (sem arquivo): o boot nao dispara nada');
    }

    // o relogio de verdade e o da DRENAGEM: quem esta saindo num deploy nao comeca montagem
    const fonte = fs.readFileSync(path.join(__dirname, '..', 'lib', 'nf-dev-leitura.js'), 'utf8');
    ok(/agendar = drenagem\.daquiA/.test(fonte) && !/setTimeout\(\s*(async\s*)?\(\)\s*=>\s*\{\s*(regravarAgendado|montagemAgendada)/.test(fonte), '⚠️ o relogio padrao e o da drenagem (drenagem.daquiA): para no SIGTERM do deploy');
    const dren = require('../lib/drenagem');
    let rodouDepois = false; const p5 = criar({ armazem: null, chamar: async () => ({ ok: false }), esperaMs: 30 });
    p5.ligar(async () => { rodouDepois = true; });
    p5.retomar();
    // simula o SIGTERM: a drenagem cancela os relogios registrados
    const antesDren = dren.estaDrenando();
    if (!antesDren) { dren.ligar(); process.emit('SIGTERM'); }
    await new Promise((r) => setTimeout(r, 120));
    ok(rodouDepois === false && dren.estaDrenando() === true, '⚠️ com o processo em drenagem (SIGTERM), a montagem agendada NAO comeca');
  }

  // ── 5) a ligacao nas duas rotas
  for (const [nome, arq, peca, montarNome] of [['GOOD (server.js)', 'server.js', 'leituraNfDevGood', 'montarIndiceNFDevolucao'], ['AMB/Girassol (app-AMB.js)', path.join('amb-devolucoes', 'app-AMB.js'), 'leituraNfDev', 'montarIndiceNFDevolucaoAMB']]) {
    const src = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    const i = src.indexOf('async function ' + montarNome + '('), j = src.indexOf("/api/admin/indice-nf-devolucao'", i);
    const fn = i >= 0 && j > i ? src.slice(i, j) : '';
    ok(fn.length > 500, nome + ': achei a montagem do indice');
    ok(new RegExp('await ' + peca + '\\.listar\\(\\)').test(fn) && new RegExp('await ' + peca + '\\.detalhe\\(it\\)').test(fn) && !/chamarBling\(/.test(fn), '⚠️ ' + nome + ': a lista e o detalhe passam pela leitura guardada (nenhuma chamada direta ao Bling na montagem)');
    ok(/if \(L\.falhou \|\| L\.truncada\) falhaLista = true;/.test(fn), '⚠️ ' + nome + ': lista que falhou ou foi cortada deixa a montagem PARCIAL');
    ok(new RegExp('await ' + peca + '\\.fechar\\(!parcial\\);\\s*\\n\\s*if \\(parcial\\) retomar').test(fn), '⚠️ ' + nome + ': no fim guarda, e se ficou parcial REFAZ sozinho');
    ok(/if \(falhaLista && !ids\.length\) \{ retomar\w+\(\); return; \}/.test(fn) && /\} catch \(e\) \{ retomar\w+\(\);/.test(fn) && !/if \(falhaLista && !ids\.length\) return;/.test(fn), '⚠️ (Codex #758) ' + nome + ': a lista que falhou logo de cara (e a montagem que estourou) TAMBEM agendam a nova tentativa');
    ok(new RegExp(peca + '\\.ligar\\(\\(\\) => ' + montarNome + '\\(\\)\\)').test(src) && new RegExp(peca + '\\.noBoot\\(\\)').test(src) && new RegExp(peca + '\\.zerarTentativas\\(\\)').test(fn),
      '⚠️ (Codex #758) ' + nome + ': os relogios sao os da peca (ligar, noBoot, zerarTentativas)');
    ok(!/setTimeout\([^)]*montarIndiceNFDevolucao/.test(src) && !/RETOMADAS/.test(src), '  ' + nome + ': nenhum relogio solto de retomada na rota (so o da drenagem, pela peca)');
    const rota = src.slice(j, j + 1500);
    ok(/Promise\.race\(\[montarIndiceNFDevolucao/.test(rota) && /montando: !!/.test(rota) && new RegExp('leitura: ' + peca + '\\.estado\\(\\)').test(rota), '⚠️ ' + nome + ': a rota nao fica presa na 1a montagem e diz que ainda esta montando');
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHA (excecao):', e && e.stack); process.exit(1); });
