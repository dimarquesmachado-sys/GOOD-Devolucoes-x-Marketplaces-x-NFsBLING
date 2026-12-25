'use strict';
// 25/12/2026 — A COPIA DAS TABELAS SAI DO SUPABASE (lib/backup-fora.js, ligada na lib/backup-rotina.js). O codigo de PRODUCAO contra um
// Storage de mentira e um "Mover" HTTP de verdade (o contrato de lib/backup-devolucoes.js de la). Prova:
//   1. a rodada completa MAIS NOVA chega inteira, manifesto por ultimo, chave so no header; a incompleta nunca vai; das fotos, so numeros;
//   2. o Mover ja tem: nao manda de novo; e sabendo disso nem lista o bucket;
//   3. falhou: espera 5, 15, 60 min; a 3a acende o aviso; deu certo, apaga; o erro nao leva a chave;
//   4. sem a chave, foto que nao deu pra medir (null, nunca zero) e copia velha (> 50 h) tambem dizem a verdade;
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
  } catch (err) { falhas++; console.log('FALHA ' + (err && err.stack || err)); }
  srv.close();
  console.log(falhas ? '=== ' + falhas + ' FALHA(S)' : '=== todos passaram');
  process.exit(falhas ? 1 : 0);
})();
