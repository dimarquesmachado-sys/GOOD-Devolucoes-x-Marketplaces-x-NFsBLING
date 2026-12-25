'use strict';
/* 25/12/2026 — A COPIA DAS TABELAS SAI DO SUPABASE. O backup diario (lib/backup-rotina.js) mora no MESMO projeto que ele protege: perdido o
   projeto, vao os dois. O dono trouxe o risco em 25/12. Aqui a rodada COMPLETA mais nova do bucket e entregue ao Mover-Pedidos, que a
   confere e a leva, cifrada, pro GitHub privado (la: lib/backup-devolucoes.js). Nenhuma chave nova: e a ADMIN_TOKEN_LEITURA_KEY que este
   servico ja usa pra ler token de la, so no header.

   Sai do BUCKET, nao da pasta temporaria da rodada: assim a entrega que falhou, ou que o deploy cortou, e retomada sozinha.
   Junto vai o TAMANHO do deposito das fotos e se ele e publico (numeros).

   AS FOTOS (`passoFotos`): nao tinham copia nenhuma, e sao a prova contra o marketplace. Foto nao muda depois de enviada: cada uma vai UMA
   vez, em levas de ate 60 MB, e o Mover guarda a leva num pacote cifrado no GitHub (la: lib/backup-fotos.js). Quem diz o que ja esta
   guardado e o Mover, e so depois de baixar o pacote de volta e abrir: leva que se perdeu no meio vai de novo sozinha.

   criarFora({ obterSupabase, bucket, completas(sb) -> [carimbos], ultimaNoBucket() -> ms | null, url, chave, ... }) -> { passo, passoFotos, situacao, diagnostico } */
const crypto = require('crypto');
const axios = require('axios');

const ROTA = '/interno/backup-devolucoes', BUCKET_FOTOS = 'fotos-problema';
const LIMITE_H = 50, FALHAS_AVISO = 3, ESPERAS_MIN = [5, 15, 60], PAGINA = 1000, MAX_FOTOS = 200000;
const LEVA_BYTES = 60 * 1024 * 1024, LEVA_FOTOS = 300, FOLGA_FOTOS_MS = 60 * 60000;

function criarFora({ obterSupabase, bucket, completas, ultimaNoBucket = () => null, url, chave, agora = () => Date.now(), log = console.log, http = axios } = {}) {
  const URL_MOVER = String(url || process.env.MOVER_PEDIDOS_URL || 'https://mover-pedidos-aguardando-x-atendido.onrender.com').replace(/\/+$/, '');
  const CHAVE = chave === undefined ? (process.env.ADMIN_TOKEN_LEITURA_KEY || '') : chave;
  const e = { rodando: false, desde: agora(), la: undefined, copiaDe: null, falhas: 0, proxima: 0, erro: null, em: null, fotos: null };   // la: undefined = nao sei; null = la nao tem nenhuma

  const f = { rodando: false, falhas: 0, proxima: 0, erro: null, faltam: null, guardadas: null, tinha: null };   // tinha: quantas o Mover tinha quando a leva saiu (null = nenhuma leva esperando)

  async function pedir(method, caminho, data, tipo, cabecalhos) {
    let r;
    try {
      r = await http.request({ method, url: URL_MOVER + ROTA + caminho, data, timeout: 120000, maxBodyLength: Infinity, validateStatus: () => true, maxRedirects: 0,
        headers: Object.assign({ 'x-token-leitura': CHAVE }, cabecalhos, data === undefined ? {} : { 'Content-Type': tipo }) });
    } catch (x) { throw new Error('o Mover nao respondeu (' + (x.code || 'rede') + ')'); }   // nunca a mensagem do axios: ela pode trazer o pedido
    if (r.status !== 200 || !r.data || r.data.ok !== true) throw new Error('o Mover respondeu ' + r.status + (r.data && typeof r.data.erro === 'string' ? ': ' + r.data.erro.slice(0, 160) : ''));
    return r.data;
  }

  async function baixar(sb, caminho, de = bucket) {
    const { data, error } = await sb.storage.from(de).download(caminho);
    if (error || !data) throw new Error('ler ' + caminho + ' do Storage: ' + ((error && error.message) || 'vazio'));
    return Buffer.from(await data.arrayBuffer());
  }

  /* todas as fotos do deposito, com o tamanho. Qualquer pasta que nao abre = erro: lista pela metade passaria por "ja mandei tudo" */
  async function listarFotos(sb) {
    const pastas = [''], l = [];
    while (pastas.length) {
      const p = pastas.pop();
      for (let i = 0; ; i += PAGINA) {
        const { data, error } = await sb.storage.from(BUCKET_FOTOS).list(p, { limit: PAGINA, offset: i, sortBy: { column: 'name', order: 'asc' } });
        if (error || !data) throw new Error('listar as fotos: ' + ((error && error.message) || 'sem resposta'));
        for (const x of data) {
          const caminho = p ? p + '/' + x.name : x.name;
          if (!x.id) { pastas.push(caminho); continue; }
          if (x.metadata && x.metadata.size === 0) continue;   // arquivo de zero byte (o marcador de pasta do painel) nao e foto
          l.push({ caminho, bytes: Number((x.metadata && x.metadata.size) || 0) });
        }
        if (l.length > MAX_FOTOS) throw new Error('fotos demais pra contar');
        if (data.length < PAGINA) break;
      }
    }
    return l;
  }

  /* quantas fotos, quanto ocupam, e se o deposito e publico. Nao deu pra ler = null (nunca zero) */
  async function medirFotos(sb) {
    let publico = null;
    try { const { data } = await sb.storage.getBucket(BUCKET_FOTOS); if (data && typeof data.public === 'boolean') publico = data.public; } catch (x) { /* fica null */ }
    try {
      const l = await listarFotos(sb), arquivos = l.length, bytes = l.reduce((n, x) => n + x.bytes, 0);
      return { arquivos, mb: +(bytes / 1048576).toFixed(1), publico };
    } catch (x) { log('[backup-fora] nao medi as fotos: ' + x.message); return { arquivos: null, mb: null, publico }; }
  }

  async function entregar(sb, carimbo) {
    const manifesto = JSON.parse((await baixar(sb, carimbo + '/manifesto.json')).toString('utf8')), arquivos = {};
    for (const emp of Object.keys(manifesto.empresas || {})) for (const tabela of Object.keys(manifesto.empresas[emp])) {
      const rel = emp + '/' + tabela + '.jsonl.gz', buf = await baixar(sb, carimbo + '/' + rel);
      arquivos[rel] = { bytes: buf.length, sha: crypto.createHash('sha256').update(buf).digest('hex') };
      await pedir('POST', '/' + carimbo + '/' + rel, buf, 'application/gzip');
    }
    e.fotos = await medirFotos(sb);
    const r = await pedir('POST', '/' + carimbo + '/manifesto.json', JSON.stringify({ manifesto, arquivos, fotos: e.fotos }), 'application/json');
    if (r.guardada !== carimbo && !r.ja_tenho) throw new Error('o Mover nao confirmou a copia');
    log('[backup-fora] ' + carimbo + ' guardada no Mover: ' + Object.keys(arquivos).length + ' tabela(s)');
  }

  const ms = (c) => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(c || ''); return m ? Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':' + m[4] + 'Z') : null; };
  const saber = (c) => { e.la = c || null; e.copiaDe = ms(c); };

  /* chamado de tempos em tempos: ha rodada completa que o Mover ainda nao tem? entrega. Uma por vez; falhou, espera 5, 15, 60 min */
  async function passo() {
    if (e.rodando || agora() < e.proxima) return false;
    const boa = ultimaNoBucket();
    if (e.copiaDe != null && boa != null && boa <= e.copiaDe) return false;   // la ja tem a ultima: nao lista o bucket a toa
    e.rodando = true;
    try {
      const sb = obterSupabase && obterSupabase();
      if (!sb || !sb.storage) return false;
      const nova = (await completas(sb)).sort().pop();
      if (!nova || (e.la && nova <= e.la)) { e.falhas = 0; e.erro = null; return false; }
      if (!CHAVE) throw new Error('falta ADMIN_TOKEN_LEITURA_KEY neste servico');
      saber((await pedir('GET', '')).ultima);
      if (!e.la || nova > e.la) { await entregar(sb, nova); saber(nova); }
      e.falhas = 0; e.erro = null; e.proxima = 0; e.em = new Date(agora()).toISOString();
      return true;
    } catch (x) {
      e.falhas++; e.erro = String((x && x.message) || x).slice(0, 300);
      e.proxima = agora() + ESPERAS_MIN[Math.min(e.falhas, ESPERAS_MIN.length) - 1] * 60000;
      log('[backup-fora] ' + e.falhas + 'a falha: ' + e.erro);
      return false;
    } finally { e.rodando = false; }
  }

  /* uma leva de fotos por vez. Tudo guardado: so olha de novo em 1 h; falta alguma: segue no proximo passo */
  async function passoFotos() {
    if (f.rodando || agora() < f.proxima) return false;
    f.rodando = true;
    try {
      const sb = obterSupabase && obterSupabase();
      if (!sb || !sb.storage) return false;
      if (!CHAVE) throw new Error('falta ADMIN_TOKEN_LEITURA_KEY neste servico');
      const la = await pedir('GET', '/fotos');
      if (la.guardando) return false;   // a leva anterior ainda esta sendo guardada
      const tem = la.tenho || {}, nTem = Object.keys(tem).length;
      if (f.tinha != null) {   // havia uma leva: ela foi guardada mesmo?
        const antes = f.tinha; f.tinha = null;
        if (nTem <= antes) throw new Error('o Mover nao guardou a leva: ' + String(la.erro || 'ela se perdeu no caminho').slice(0, 160));
        f.falhas = 0; f.erro = null;
      }
      const todas = await listarFotos(sb);
      const faltam = todas.filter((x) => !Object.prototype.hasOwnProperty.call(tem, x.caminho) || (x.bytes && tem[x.caminho] !== x.bytes));
      f.faltam = faltam.length; f.guardadas = todas.length - faltam.length;
      if (!faltam.length) { f.falhas = 0; f.erro = null; f.proxima = agora() + FOLGA_FOTOS_MS; return false; }
      /* a foto que nao vai (vazia, grande demais) nao segura as outras: fica dita. Tres seguidas = o problema e a conexao, nao a foto */
      let bytes = 0, n = 0, seguidas = 0, ruins = 0, motivo = null;
      for (const x of faltam) {
        if (n && (n >= LEVA_FOTOS || bytes + x.bytes > LEVA_BYTES)) break;
        try {
          const buf = await baixar(sb, x.caminho, BUCKET_FOTOS);
          const r = await pedir('POST', '/fotos', buf, 'application/octet-stream', { 'x-foto': Buffer.from(x.caminho, 'utf8').toString('base64url') });
          if (r.sha !== crypto.createHash('sha256').update(buf).digest('hex')) throw new Error('uma foto chegou diferente no Mover');
          bytes += buf.length; n++; seguidas = 0;
        } catch (e2) { ruins++; motivo = e2.message; if (++seguidas >= 3) break; }
      }
      if (n) { await pedir('POST', '/fotos/fechar'); f.tinha = nTem; }
      if (ruins) throw new Error(ruins + ' foto(s) nao foram: ' + motivo);
      log('[backup-fora] fotos: leva de ' + n + ' entregue, faltavam ' + faltam.length);
      return true;
    } catch (x) {
      f.falhas++; f.erro = String((x && x.message) || x).slice(0, 300);
      f.proxima = agora() + ESPERAS_MIN[Math.min(f.falhas, ESPERAS_MIN.length) - 1] * 60000;
      log('[backup-fora] fotos, ' + f.falhas + 'a falha: ' + f.erro);
      return false;
    } finally { f.rodando = false; }
  }

  /* avisa com 3 falhas seguidas, ou com a ultima copia de fora com mais de 50 h (sem saber de nenhuma, conta desde que subiu) */
  function situacao() {
    const dias = e.copiaDe == null ? null : Math.max(0, Math.floor((agora() - e.copiaDe) / 86400000));
    return { alerta: e.falhas >= FALHAS_AVISO || f.falhas >= FALHAS_AVISO || agora() - (e.copiaDe == null ? e.desde : e.copiaDe) > LIMITE_H * 3600000, dias };
  }
  function diagnostico() {
    return { ultima_fora: e.la || null, entregue_em: e.em, falhas_seguidas: e.falhas, erro: e.erro, proxima_tentativa: e.proxima > agora() ? new Date(e.proxima).toISOString() : null, ...situacao(),
      fotos: { guardadas: f.guardadas, faltam: f.faltam, falhas_seguidas: f.falhas, erro: f.erro } };
  }
  return { passo, passoFotos, situacao, diagnostico };
}

module.exports = { criarFora, ROTA, BUCKET_FOTOS };
