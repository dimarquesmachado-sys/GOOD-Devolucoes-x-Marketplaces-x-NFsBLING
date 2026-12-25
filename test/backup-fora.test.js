'use strict';
// 25/12/2026 — A COPIA DAS TABELAS SAI DO SUPABASE (lib/backup-fora.js, ligada na lib/backup-rotina.js). O codigo de PRODUCAO contra um
// Storage de mentira e um "Mover" HTTP de verdade (o contrato de lib/backup-devolucoes.js de la). Prova:
//   1. a rodada completa MAIS NOVA chega inteira, manifesto por ultimo, chave so no header; a incompleta nunca vai; das fotos, so numeros;
//   2. o Mover ja tem: nao manda de novo; e sabendo disso nem lista o bucket;
//   3. falhou: espera 5, 15, 60 min; a 3a acende o aviso; deu certo, apaga; o erro nao leva a chave;
//   4. sem a chave, foto que nao deu pra medir (null, nunca zero) e copia velha (> 50 h) tambem dizem a verdade;
//   6. as FOTOS: cada uma vai uma vez, em levas; so conta quando o Mover diz que tem; leva perdida vai de novo e avisa; a foto que nao vai nao
//      segura as outras; e voltam pro caminho delas (scripts/restaurar-fotos.js);
//   5. na rotina: a situacao vira `fora`, mas `falhou`/`parado` continuam na frente; rodada em curso nao e entregue.
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const { criarFora } = require('../lib/backup-fora');
const { criarRotina } = require('../lib/backup-rotina');
let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
const CHAVE = 'chave-de-leitura-do-teste-0123456789', H = 3600000;

function storage() {
  const obj = new Map(), st = { obj, listas: 0, publico: true, fotosFora: false };
  st.api = { storage: {
    async getBucket(n) { return n === 'fotos-problema' && st.publico !== null ? { data: { public: st.publico }, error: null } : { data: null, error: { message: 'x' } }; },
    from: (b) => ({
      async download(c) { const v = obj.get(b + '/' + c); return v ? { data: new Blob([v]), error: null } : { data: null, error: { message: 'Object not found' } }; },
      async list(p, o = {}) {
        st.listas++; if (b === 'fotos-problema' && st.fotosFora) return { data: null, error: { message: 'fora' } };
        const pre = b + '/' + (p ? p + '/' : ''), v = new Map();
        for (const [k, x] of obj) if (k.startsWith(pre)) { const r = k.slice(pre.length), n = r.split('/')[0]; v.set(n, r.includes('/') ? { name: n, id: null } : { name: n, id: 'i', metadata: { size: x.length } }); }
        const l = [...v.values()].sort((a, c) => (a.name < c.name ? -1 : 1)), i = o.offset || 0;
        return { data: l.slice(i, i + (o.limit || 100)), error: null };
      },
    }) } };
  return st;
}
const TAB = { 'good/devolucoes': '{"id":1}\n{"id":2}\n', 'girassol/recados_girassol': '' };
function rodada(st, c, manifesto = true) {
  const m = { erros: [], empresas: {} };
  for (const k of Object.keys(TAB)) { const [e, t] = k.split('/'); st.obj.set('bk/' + c + '/' + k + '.jsonl.gz', zlib.gzipSync(TAB[k])); (m.empresas[e] = m.empresas[e] || {})[t] = { linhas: TAB[k].split('\n').length - 1 }; }
  if (manifesto) st.obj.set('bk/' + c + '/manifesto.json', Buffer.from(JSON.stringify(m)));
}

(async () => {
  const mv = { ultima: null, pedidos: [], corpos: {}, status: 200 };
  const srv = http.createServer(async (req, res) => {
    const p = []; for await (const c of req) p.push(c); const corpo = Buffer.concat(p), cam = req.url.replace('/interno/backup-devolucoes', '');
    mv.pedidos.push(req.method + ' ' + cam); const r = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers['x-token-leitura'] !== CHAVE || /k=/.test(req.url)) return r(401, { ok: false, erro: 'chave de leitura invalida' });
    if (mv.status !== 200) return r(mv.status, { ok: false, erro: 'sem espaco no disco' });
    if (req.method === 'GET') return r(200, { ok: true, ultima: mv.ultima });
    mv.corpos[cam] = corpo; const m = /^\/([^/]+)\/manifesto\.json$/.exec(cam);
    if (m) { mv.ultima = m[1]; return r(200, { ok: true, guardada: m[1] }); }
    r(200, { ok: true });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port, linhas = [];
  let t = Date.parse('2026-12-25T18:00:00Z');
  try {
    const st = storage(), completas = async (sb) => { const { data } = await sb.storage.from('bk').list(''); return data.map((x) => x.name).filter((n) => st.obj.has('bk/' + n + '/manifesto.json')); };
    const nova = (x) => criarFora(Object.assign({ obterSupabase: () => st.api, bucket: 'bk', completas, url, chave: CHAVE, agora: () => t, log: (l) => linhas.push(l) }, x));
    rodada(st, '2026-12-24T06-30-00'); rodada(st, '2026-12-25T06-30-00'); rodada(st, '2026-12-25T17-59-00', false);
    for (let i = 0; i < 1003; i++) st.obj.set('fotos-problema/good/ana/' + String(i).padStart(4, '0') + '.jpg', Buffer.alloc(1048));
    st.obj.set('fotos-problema/amb/x.jpg', Buffer.alloc(1048576));

    let f = nova(); ok(await f.passo() === true, '⚠️ 1. entregou');
    ok(JSON.stringify(mv.pedidos) === JSON.stringify(['GET ', 'POST /2026-12-25T06-30-00/good/devolucoes.jsonl.gz', 'POST /2026-12-25T06-30-00/girassol/recados_girassol.jsonl.gz', 'POST /2026-12-25T06-30-00/manifesto.json']), '  a mais nova COMPLETA, manifesto por ultimo: ' + JSON.stringify(mv.pedidos));
    const c = mv.corpos['/2026-12-25T06-30-00/good/devolucoes.jsonl.gz'], m = JSON.parse(mv.corpos['/2026-12-25T06-30-00/manifesto.json']);
    ok(zlib.gunzipSync(c).toString() === TAB['good/devolucoes'], '⚠️ o arquivo chega igual');
    ok(m.arquivos['good/devolucoes.jsonl.gz'].sha === crypto.createHash('sha256').update(c).digest('hex') && m.arquivos['good/devolucoes.jsonl.gz'].bytes === c.length && m.manifesto.empresas.good.devolucoes.linhas === 2, '  com a impressao digital, o tamanho e as linhas');
    ok(JSON.stringify(m.fotos) === '{"arquivos":1004,"mb":2,"publico":true}', '⚠️ fotos: passa da 1a pagina de 1000, so numeros: ' + JSON.stringify(m.fotos));
    ok(f.situacao().alerta === false && f.situacao().dias === 0 && f.diagnostico().ultima_fora === '2026-12-25T06-30-00', '  estado: em dia');

    mv.pedidos = []; st.publico = null; st.fotosFora = true;
    await f.passo(); f = nova(); await f.passo();
    ok(JSON.stringify(mv.pedidos) === '["GET "]' && f.diagnostico().ultima_fora === '2026-12-25T06-30-00', '⚠️ 2. o Mover ja tem (e depois do deploy ele responde): nada reenviado ' + JSON.stringify(mv.pedidos));
    f = nova({ ultimaNoBucket: () => Date.parse('2026-12-25T06:30:00Z') }); await f.passo(); st.listas = 0; await f.passo(); ok(st.listas === 0, '  sabendo que ele tem a ultima, nem lista o bucket');

    rodada(st, '2026-12-26T06-30-00'); t = Date.parse('2026-12-26T07:00:00Z'); mv.status = 507; const quando = [];
    f = nova(); for (let i = 0; i < 100; i++) { const n = mv.pedidos.length; await f.passo(); if (mv.pedidos.length > n) quando.push(i + ':' + f.situacao().alerta); t += 60000; }
    ok(JSON.stringify(quando) === '["0:false","5:false","20:true","80:true"]', '⚠️ 3. espera 5, 15, 60 min; a 3a falha avisa: ' + JSON.stringify(quando));
    ok(/507: sem espaco/.test(f.diagnostico().erro) && f.diagnostico().falhas_seguidas === 4, '  e o estado diz por que');
    mv.status = 200; t += H; ok(await f.passo() === true && f.situacao().alerta === false && f.diagnostico().erro === null && mv.ultima === '2026-12-26T06-30-00', '⚠️ deu certo: o aviso sai');
    ok(JSON.stringify(JSON.parse(mv.corpos['/2026-12-26T06-30-00/manifesto.json']).fotos) === '{"arquivos":null,"mb":null,"publico":null}', '⚠️ 4. nao mediu as fotos: null, nunca zero');
    t += 51 * H; ok(f.situacao().alerta === true && f.situacao().dias === 2, '  copia de fora com mais de 50 h: avisa');
    mv.ultima = null; f = nova({ url: 'http://127.0.0.1:1' }); await f.passo(); const semChave = nova({ chave: '' }), n = mv.pedidos.length; await semChave.passo();
    ok(/nao respondeu/.test(f.diagnostico().erro) && /ADMIN_TOKEN_LEITURA_KEY/.test(semChave.diagnostico().erro) && mv.pedidos.length === n, '  Mover fora do ar e chave que falta: ditos');
    ok(!linhas.concat(JSON.stringify(f.diagnostico())).join('\n').includes(CHAVE), '⚠️ a chave nao aparece em log nem no estado');

    // 6. as fotos
    {
      const s6 = storage(), M = { tenho: {}, mesa: {}, guardando: false, erro: null, guarda: true, posts: 0, recusa: null, fechar: 0 };
      const srv6 = http.createServer(async (req, res) => {
        const p = []; for await (const c of req) p.push(c); const corpo = Buffer.concat(p), r = (st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.headers['x-token-leitura'] !== CHAVE) return r(401, { ok: false });
        if (req.method === 'GET') return r(200, { ok: true, tenho: M.tenho, guardando: M.guardando, erro: M.erro });
        if (/fechar$/.test(req.url)) { M.fechar++; if (M.guarda) Object.assign(M.tenho, M.mesa); M.mesa = {}; return r(200, { ok: true, guardando: true }); }
        const c = Buffer.from(req.headers['x-foto'], 'base64url').toString(); M.posts++; if (M.recusa && M.recusa(c)) return r(400, { ok: false, erro: 'foto vazia' });
        M.mesa[c] = corpo.length; r(200, { ok: true, sha: M.troca ? 'x' : crypto.createHash('sha256').update(corpo).digest('hex') });
      });
      await new Promise((r) => srv6.listen(0, '127.0.0.1', r));
      const nova6 = () => criarFora({ obterSupabase: () => s6.api, bucket: 'bk', completas: async () => [], url: 'http://127.0.0.1:' + srv6.address().port, chave: CHAVE, agora: () => t, log: (l) => linhas.push(l) });
      const poe = (c, n) => s6.obj.set('fotos-problema/' + c, crypto.randomBytes(n)), H6 = 3600000;
      for (let i = 0; i < 310; i++) poe('good/ana/' + i + '.jpg', 50); poe('jos\u00e9 antigo/a b+1.jpg', 70); s6.obj.set('fotos-problema/amb/.emptyFolderPlaceholder', Buffer.alloc(0)); s6.obj.set('fotos-problema/amb/vazia.jpg', Buffer.alloc(0));
      let g = nova6(); ok(await g.passoFotos() === true && M.posts === 300 && Object.keys(M.tenho).length === 300, '⚠️ 6. fotos: a 1a leva para em 300');
      M.guardando = true; M.posts = 0; await g.passoFotos(); ok(M.posts === 0, '  enquanto o Mover guarda, nao manda outra'); M.guardando = false;
      await g.passoFotos(); await g.passoFotos(); ok(Object.keys(M.tenho).length === 311 && M.tenho['jos\u00e9 antigo/a b+1.jpg'] === 70 && M.posts === 11, '⚠️ a 2a leva so as que faltam, com o nome antigo intacto (' + M.posts + ')');
      ok(JSON.stringify(g.diagnostico().fotos) === '{"guardadas":311,"faltam":0,"falhas_seguidas":0,"erro":null}', '  estado: ' + JSON.stringify(g.diagnostico().fotos));
      poe('good/ana/nova.jpg', 60); s6.listas = 0; await g.passoFotos(); ok(s6.listas === 0, '  tudo guardado: nao fica listando o deposito'); t += H6; await g.passoFotos(); ok(M.tenho['good/ana/nova.jpg'] === 60, '  a foto nova vai na hora seguinte');
      poe('grande/1.jpg', 40 * 1048576); poe('grande/2.jpg', 40 * 1048576); M.fechar = 0; g = nova6(); await g.passoFotos(); await g.passoFotos(); ok(M.fechar === 2 && M.tenho['grande/2.jpg'], '  leva tem teto de tamanho: as duas grandes vao em levas separadas');
      // leva que nao foi guardada (com e sem motivo dito): falha, avisa na 3a, e vai de novo ate dar certo
      poe('good/z.jpg', 80); M.guarda = false; M.erro = 'GitHub respondeu 403'; g = nova6(); const passos = [];
      for (let i = 0; i < 6; i++) { await g.passoFotos(); passos.push(g.situacao().alerta); t += H6; }
      ok(JSON.stringify(passos) === '[false,false,false,false,false,true]' && /nao guardou a leva: GitHub respondeu 403/.test(g.diagnostico().fotos.erro), '⚠️ leva que o Mover nao guardou: 3 vezes, avisa ' + JSON.stringify(passos) + ' ' + g.diagnostico().fotos.erro);
      M.erro = null; await g.passoFotos(); await g.passoFotos(); ok(/se perdeu/.test(g.diagnostico().fotos.erro), '  Mover reiniciou no meio: dito'); M.guarda = true; t += H6;
      await g.passoFotos(); t += H6; await g.passoFotos(); ok(M.tenho['good/z.jpg'] === 80 && g.situacao().alerta === false && g.diagnostico().fotos.erro === null, '⚠️ deu certo: o aviso sai');
      // uma foto que nao vai nao segura as outras; a conexao ruim para logo
      poe('a/ruim.jpg', 10); poe('z/boa.jpg', 10); M.recusa = (c) => c === 'a/ruim.jpg'; g = nova6(); await g.passoFotos(); ok(M.tenho['z/boa.jpg'] === 10 && /1 foto\(s\) nao foram: .*foto vazia/.test(g.diagnostico().fotos.erro), '⚠️ a foto ruim e dita e as outras vao');
      for (let i = 0; i < 9; i++) poe('q/' + i + '.jpg', 10); M.recusa = () => true; M.posts = 0; g = nova6(); await g.passoFotos(); ok(M.posts === 3, '  tres seguidas: para (' + M.posts + ')');
      M.recusa = null; M.troca = true; M.fechar = 0; g = nova6(); await g.passoFotos(); ok(M.fechar === 0 && /diferente/.test(g.diagnostico().fotos.erro), '  chegou diferente: nao fecha a leva'); M.troca = false; M.mesa = {};
      // deposito que nao abre inteiro nunca vira "nao falta nada"
      s6.fotosFora = true; g = nova6(); await g.passoFotos(); ok(g.diagnostico().fotos.faltam === null && /listar/.test(g.diagnostico().fotos.erro), '⚠️ deposito fora do ar: nao diz que esta tudo guardado');
      srv6.close();
      // e volta: do pacote aberto pro mesmo caminho, sem tocar no que ja esta la
      const fs = require('fs'), path = require('path'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'volta-')), { restaurar } = require('../scripts/restaurar-fotos');
      const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(20)]), dig = (b) => crypto.createHash('sha256').update(b).digest('hex'), idx = { fotos: { 'jos\u00e9/a b.jpg': { arquivo: '1', sha: dig(jpg) }, 'good/tem.jpg': { arquivo: '2', sha: dig(jpg) } } };
      fs.writeFileSync(path.join(dir, '1'), jpg); fs.writeFileSync(path.join(dir, '2'), jpg); fs.writeFileSync(path.join(dir, 'fotos.json'), JSON.stringify(idx));
      const subiu = {}, sb = { storage: { from: (b) => ({ upload: async (c, v, o) => { if (o.upsert !== false) return { error: { message: 'trocaria' } }; if (c === 'good/tem.jpg') return { error: { statusCode: '409', message: 'The resource already exists' } }; subiu[b + '/' + c] = [v.length, o.contentType]; return { error: null }; } }) } };
      let r = await restaurar({ pasta: dir, ensaio: true, supabase: sb, log() {} }); ok(r.total === 2 && !Object.keys(subiu).length, '  ensaio: so conta');
      r = await restaurar({ pasta: dir, supabase: sb, log() {} }); ok(r.voltaram === 1 && r.ja_estavam === 1 && !r.erros.length && JSON.stringify(subiu) === JSON.stringify({ 'fotos-problema/jos\u00e9/a b.jpg': [24, 'image/jpeg'] }), '⚠️ a foto volta pro caminho dela: ' + JSON.stringify(subiu));
      fs.writeFileSync(path.join(dir, '2'), 'x'); delete subiu['fotos-problema/jos\u00e9/a b.jpg']; r = await restaurar({ pasta: dir, supabase: sb, log() {} }); ok(r.erros.length === 1 && !Object.keys(subiu).length, '  pacote estragado: nada e enviado');
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // 5. ligada na rotina de verdade
    rodada(st, '2026-12-26T19-30-00', false);   // a que morreu no meio e a mais nova do bucket: nao e copia
    let liberar; const rot = criarRotina({ rodarBackup: () => new Promise((_, no) => { liberar = () => no(new Error('simulado')); }), obterSupabase: () => Object.assign(st.api, { storage: Object.assign(st.api.storage, { createBucket: async () => ({ error: null }) }) }), bucket: 'bk', hora: '03:30', agora: () => new Date(t), log: () => {}, fora: { url, chave: CHAVE } });
    t = Date.parse('2026-12-26T20:00:00Z'); mv.status = 500;
    const r2 = criarRotina({ rodarBackup: async () => ({}), obterSupabase: () => st.api, bucket: 'bk', agora: () => new Date(t), log: () => {}, fora: { url, chave: CHAVE } });
    await r2.conferirUltima(); for (let i = 0; i < 3; i++) { await r2.levarPraFora(); t += 20 * 60000; }
    ok(JSON.stringify(r2.situacao()) === '{"alerta":true,"motivo":"fora","dias":null}' && r2.diagnostico().fora_do_supabase.falhas_seguidas === 3, '⚠️ 5. a rotina diz `fora`: ' + JSON.stringify(r2.situacao()));
    t += 60 * H; ok(r2.situacao().motivo === 'parado', '  mas o backup parado vem na frente');
    mv.status = 200; mv.pedidos = []; const rodando = rot.executar({ motivo: 'manual' }); await rot.levarPraFora();
    ok(mv.pedidos.length === 0, '  rodada em curso: nada e entregue pela metade'); liberar(); await rodando;
    await rot.levarPraFora(); ok(mv.ultima === '2026-12-26T06-30-00', '  terminou: entrega a ultima completa');
    const relogios = []; rot.ligar({ intervalo: (fn) => relogios.push(fn) }); mv.pedidos = []; await relogios[1](); ok(mv.pedidos.includes('GET /fotos'), '  o relogio de 5 min leva as fotos tambem: ' + JSON.stringify(mv.pedidos));
  } catch (err) { falhas++; console.log('FALHA ' + (err && err.stack || err)); }
  srv.close();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
