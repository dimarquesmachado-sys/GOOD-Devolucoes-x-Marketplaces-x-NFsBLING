'use strict';
// 26/12/2026 — O QUE A TELA CONFERE VALE NO SERVIDOR, E O QUE A RESPOSTA DIZ FOI GRAVADO (auditoria do Devolucoes pedida pelo dono).
// Provado antes do conserto, com o server.js de verdade e login de ESTOQUISTA: na AMB e na Girassol, /api/triagem/divergente com o corpo
// vazio criava um card sem pedido, sem produto e sem foto (a GOOD exige os tres); a rota antiga /api/triagem/registrar gravava um
// "aprovado" sem foto nenhuma; a nota da Espreita (que tira a devolucao da lista de quem espera) aceitava estoquista (na GOOD e so admin).
// Nas tres: a peca retirada respondia que o destino foi gravado mesmo com o banco recusando, e apagar anotacao podia perder o rastro.
const { subir } = require('./_boot-real');
const { subirPostgrest } = require('./_postgrest-falso');
let falhas = 0; const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const EMPRESAS = [{ nome: 'GOOD', rota: '', suf: '' }, { nome: 'AMB', rota: '/amb', suf: '_amb', prefixo: 'AMB_' }, { nome: 'Girassol', rota: '/girassol', suf: '_girassol', prefixo: 'GIRASSOL_' }];
const FOTOS = (n) => Array.from({ length: n }, (_, i) => 'https://127.0.0.1/storage/v1/object/public/fotos-problema/teste/f' + i + '.jpg');

(async () => {
  const pg = await subirPostgrest({ tabelas: {} });
  const env = { SUPABASE_URL: pg.url, SUPABASE_KEY: 'k', GOOD_SUPABASE_URL: pg.url, GOOD_SUPABASE_KEY: 'k', USERS: 'esto:s1:Esto,dono:s2:Dono', ADMIN_USER: 'dono', GOOD_USERS: 'esto:s1:Esto,dono:s2:Dono', GOOD_ADMIN_USER: 'dono',
    SESSION_SECRET: 'segredo-da-good-so-pra-teste-0123456789', ADMIN_SESSION_SECRET: 'segredo-fixo-de-teste-com-40-caracteres!!' };
  for (const e of EMPRESAS.slice(1)) Object.assign(env, { [e.prefixo + 'SUPABASE_URL']: pg.url, [e.prefixo + 'SUPABASE_KEY']: 'k', [e.prefixo + 'USERS']: 'esto:s1,dono:s2', [e.prefixo + 'ADMIN_USER']: 'dono',
    [e.prefixo + 'SESSION_SECRET']: 'segredo-da-' + e.nome.toLowerCase() + '-so-pra-teste-0123456789' });
  const s = await subir({ env, tetoMs: 45000 });
  try {
    if (!s.subiu) throw new Error('o servidor nao subiu: ' + s.motivo + '\n' + s.fimDoLog());
    for (const e of EMPRESAS) {
      console.log('\n── ' + e.nome);
      const D = 'devolucoes' + e.suf, COM = 'defeito_comentarios' + e.suf, PEC = 'pecas_retiradas' + e.suf, ESP = 'espreita_notas' + e.suf;
      const entrar = async (rota, corpo) => { const l = await s.pedir(e.rota + rota, { metodo: 'POST', corpo }); return [].concat(l.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; '); };
      const esto = await entrar('/api/auth/login', { usuario: 'esto', senha: 's1' }), dono = [await entrar('/api/auth/login', { usuario: 'dono', senha: 's2' }), await entrar('/api/admin/auth/login', { usuario: 'dono', senha: 's2' })].filter(Boolean).join('; ');
      const chamar = async (cookie, metodo, rota, corpo) => { const r = await s.pedir(e.rota + rota, { metodo, cookie, corpo }); let j = {}; try { j = JSON.parse(r.corpo); } catch (x) { /* sem corpo */ } return { st: r.status, j }; };
      const n = () => pg.tabela(D).length;

      // ── o divergente ──
      const div = { shipment_id: '48210000001', order_id: '2000048210000001', nf_numero: '6158', produto_sku: 'KC6', produto_qtd: 1, produto_correto_sku: 'OUTRO', fotos: FOTOS(3) };
      for (const [o, corpo] of [['vazio', { produto_qtd: 1 }], ['sem pedido, rastreio nem NF', { ...div, shipment_id: null, order_id: null, nf_numero: '' }], ['sem dizer o produto que voltou', { ...div, produto_correto_sku: ' ' }], ['com 2 fotos', { ...div, fotos: FOTOS(2) }]]) {
        const antes = n(), r = await chamar(esto, 'POST', '/api/triagem/divergente', corpo);
        ok(r.st >= 400 && r.st < 500 && r.j.ok === false && !!r.j.erro && n() === antes, '⚠️ divergente ' + o + ': recusa, diz por que e nada grava (' + r.st + ' ' + String(r.j.erro).slice(0, 60) + ')');
      }
      { const antes = n(), r = await chamar(esto, 'POST', '/api/triagem/divergente', div); ok(r.j.ok === true && n() === antes + 1, '⚠️ o divergente completo segue gravando (' + r.st + ')'); }

      // ── rotas so do admin ──
      if (e.suf) {
        for (const [rota, corpo] of [['/api/triagem/registrar', { order_id: '9', status: 'aprovado', produto_sku: 'X' }], ['/api/defeitos/lancar', { sku: 'X', localizacao: 'A1' }], ['/api/defeitos/peca', { defeito_id: 1, peca: 'mola' }], ['/api/espreita/nota', { chave: 'K1', baixado: true }]]) {
          const antes = pg.pedidos.filter((p) => p.metodo !== 'GET' && p.metodo !== 'HEAD').length, a = await chamar(esto, 'POST', rota, corpo);
          ok((a.st === 401 || a.st === 403) && pg.pedidos.filter((p) => p.metodo !== 'GET' && p.metodo !== 'HEAD').length === antes, '⚠️ ' + rota + ' com login de estoquista: ' + a.st + ', nada gravado');
        }
        const a = await chamar(dono, 'POST', '/api/espreita/nota', { chave: 'K1', marketplace: 'ml', comentario: 'liguei', baixado: true });
        ok(a.j.ok === true && pg.tabela(ESP).some((x) => x.chave === 'K1'), '⚠️ a nota da Espreita segue gravando pro admin (' + a.st + ' ' + JSON.stringify(a.j).slice(0, 60) + ')');
        for (const [q, certo] of [['abc', 1], [-5, 1], ['3', 3], [2.7, 2]]) {
          const antes = n(), r = await chamar(esto, 'POST', '/api/defeitos/adicionar', { sku: 'KC6', localizacao: 'A1', defeito: 'x', qtd: q, fotos: [] }), g = pg.tabela(D)[n() - 1];
          ok(r.j.ok === true && n() === antes + 1 && g.defeito_qtd === certo, '⚠️ lançar defeito com a quantidade ' + JSON.stringify(q) + ' grava ' + certo + ' (' + (g && g.defeito_qtd) + ')');
        }
      }

      // ── a peca retirada: o destino vai junto, ou nada vai ──
      pg.tabela(D).push({ id: 901, tipo: 'defeito_estoque', status: 'concluido', produto_sku: 'KC6' }, { id: 902, tipo: 'defeito_estoque', status: 'concluido', produto_sku: 'KC6' });
      { const r = await chamar(esto, 'POST', '/api/defeitos/901/peca-retirada', { peca: 'mola', destino_defeito_id: 902 }), g = pg.tabela(PEC).filter((x) => x.peca === 'mola');
        ok(r.j.ok === true && g.length === 1 && String(g[0].destino_defeito_id) === '902' && String(g[0].defeito_id) === '901' && pg.tabela(COM).some((c) => String(c.defeito_id) === '902' && /Recebeu a peca/.test(c.texto)), '⚠️ a retirada grava a peça e o destino juntos, e quem recebeu fica sabendo (' + JSON.stringify(g[0] || r.j).slice(0, 120) + ')'); }
      { pg.ganchos.interceptar = (p) => (p.tabela === PEC && p.metodo === 'PATCH' ? { status: 500, corpo: { message: 'recusado' } } : null);
        const r = await chamar(esto, 'POST', '/api/defeitos/901/peca-retirada', { peca: 'roda', destino_defeito_id: 902 }), g = pg.tabela(PEC).find((x) => x.peca === 'roda') || {}; pg.ganchos.interceptar = null;
        ok(r.j.ok === true ? String(g.destino_defeito_id) === '902' : !g.id, '⚠️ o que a resposta diz é o que ficou gravado, com o banco recusando atualizar (' + JSON.stringify({ respondeu: r.j.ok, destino: g.destino_defeito_id }) + ')'); }
      { pg.ganchos.interceptar = (p) => (p.tabela === PEC && p.metodo === 'POST' ? { status: 500, corpo: { message: 'recusado' } } : null);
        const c0 = pg.tabela(COM).length, r = await chamar(esto, 'POST', '/api/defeitos/901/peca-retirada', { peca: 'eixo', destino_defeito_id: 902 }); pg.ganchos.interceptar = null;
        ok(r.st === 500 && r.j.ok === false && pg.tabela(COM).length === c0, '  banco fora: diz que falhou e não avisa a peça de destino'); }

      // ── apagar uma anotacao ──
      const T = () => pg.tabela(COM), por = (id) => T().find((c) => String(c.id) === String(id)), rastros = () => T().filter((c) => /^\(apagou uma anotacao/.test(c.texto)).length;
      T().push({ id: 701, defeito_id: 901, texto: 'falta o parafuso', quem: 'antigo' }, { id: 702, defeito_id: 901, texto: 'outra', quem: 'antigo' });
      const como = (id) => JSON.stringify(por(id)), escritas = () => pg.pedidos.filter((p) => p.tabela === COM && p.metodo !== 'GET').length;
      for (const [o, recusa] of [['ler', ['GET']], ['gravar', ['POST', 'PATCH', 'DELETE']]]) {
        const antes = como(701), total = T().length; pg.ganchos.interceptar = (p) => (p.tabela === COM && recusa.includes(p.metodo) ? { status: 500, corpo: { message: 'recusado' } } : null);
        const d = await chamar(esto, 'DELETE', '/api/defeitos/comentario/701'), ed = await chamar(esto, 'PUT', '/api/defeitos/comentario/701', { texto: 'mudei' }); pg.ganchos.interceptar = null;
        ok(d.j.ok === false && ed.j.ok === false && como(701) === antes && T().length === total, '⚠️ o banco recusa ' + o + ': apagar e editar dizem que falhou, a anotação fica como estava e nenhum rastro mentiroso aparece (' + d.st + '/' + ed.st + ')');
      }
      { const x = rastros(), w = escritas(), r = await chamar(esto, 'DELETE', '/api/defeitos/comentario/701');
        ok(r.j.ok === true && rastros() === x + 1 && /falta o parafuso/.test(por(701).texto) && /^\(apagou/.test(por(701).texto) && por(701).quem !== 'antigo' && !!por(701).criado_em && por(702).texto === 'outra' && escritas() === w + 1,
          '⚠️ apagou: a anotação vira o rastro de quem apagou, numa gravação só (' + por(701).texto + ' — ' + por(701).quem + ')'); }
      { const antes = como(701), a = await chamar(esto, 'DELETE', '/api/defeitos/comentario/701'), b = await chamar(esto, 'PUT', '/api/defeitos/comentario/701', { texto: 'sumiu' });
        ok(a.st === 400 && b.st === 400 && como(701) === antes, '⚠️ o rastro não se apaga nem se edita'); }
      { // os dois ao mesmo tempo: quem edita leu a anotacao antes de o outro apagar
        let k = 0; pg.ganchos.interceptar = (p) => (p.tabela === COM && p.metodo === 'PATCH' && k++ === 0 ? { atrasoMs: 400 } : null);
        const ed = chamar(esto, 'PUT', '/api/defeitos/comentario/702', { texto: 'por cima' }); await new Promise((r) => setTimeout(r, 150));
        const d = await chamar(esto, 'DELETE', '/api/defeitos/comentario/702'), e2 = await ed; pg.ganchos.interceptar = null;
        ok(d.j.ok === true && e2.j.ok === false && e2.st === 409 && /^\(apagou/.test(por(702).texto), '⚠️ um edita enquanto o outro apaga: o rastro fica, e a edição diz que a anotação foi apagada (' + e2.st + ')'); }
    }
  } catch (err) { falhas++; console.log('FALHA ' + ((err && err.stack) || err)); }
  s.matar(); await pg.parar();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram'); process.exit(falhas ? 1 : 0);
})();
