'use strict';
/* 25/12/2026 — A COPIA DAS TABELAS SAI DO SUPABASE. O backup diario (lib/backup-rotina.js) mora no MESMO projeto que ele protege: perdido o
   projeto, vao os dois. O dono trouxe o risco em 25/12. Aqui a rodada COMPLETA mais nova do bucket e entregue ao Mover-Pedidos, que a
   confere e a leva, cifrada, pro GitHub privado (la: lib/backup-devolucoes.js). Nenhuma chave nova: e a ADMIN_TOKEN_LEITURA_KEY que este
   servico ja usa pra ler token de la, so no header.

   Sai do BUCKET, nao da pasta temporaria da rodada: assim a entrega que falhou, ou que o deploy cortou, e retomada sozinha.
   Junto vai o TAMANHO do deposito das fotos e se ele e publico (numeros; as fotos nao vao): sem isso nao da pra decidir onde copia-las.

   criarFora({ obterSupabase, bucket, completas(sb) -> [carimbos], ultimaNoBucket() -> ms | null, url, chave, ... }) -> { passo, situacao, diagnostico } */
const crypto = require('crypto');
const axios = require('axios');

const ROTA = '/interno/backup-devolucoes', BUCKET_FOTOS = 'fotos-problema';
const LIMITE_H = 50, FALHAS_AVISO = 3, ESPERAS_MIN = [5, 15, 60], PAGINA = 1000, MAX_FOTOS = 200000;

function criarFora({ obterSupabase, bucket, completas, ultimaNoBucket = () => null, url, chave, agora = () => Date.now(), log = console.log, http = axios } = {}) {
  const URL_MOVER = String(url || process.env.MOVER_PEDIDOS_URL || 'https://mover-pedidos-aguardando-x-atendido.onrender.com').replace(/\/+$/, '');
  const CHAVE = chave === undefined ? (process.env.ADMIN_TOKEN_LEITURA_KEY || '') : chave;
  const e = { rodando: false, desde: agora(), la: undefined, copiaDe: null, falhas: 0, proxima: 0, erro: null, em: null, fotos: null };   // la: undefined = nao sei; null = la nao tem nenhuma

  async function pedir(method, caminho, data, tipo) {
    let r;
    try {
      r = await http.request({ method, url: URL_MOVER + ROTA + caminho, data, timeout: 120000, maxBodyLength: Infinity, validateStatus: () => true, maxRedirects: 0,
        headers: Object.assign({ 'x-token-leitura': CHAVE }, data === undefined ? {} : { 'Content-Type': tipo }) });
    } catch (x) { throw new Error('o Mover nao respondeu (' + (x.code || 'rede') + ')'); }   // nunca a mensagem do axios: ela pode trazer o pedido
    if (r.status !== 200 || !r.data || r.data.ok !== true) throw new Error('o Mover respondeu ' + r.status + (r.data && typeof r.data.erro === 'string' ? ': ' + r.data.erro.slice(0, 160) : ''));
    return r.data;
  }

  async function baixar(sb, caminho) {
    const { data, error } = await sb.storage.from(bucket).download(caminho);
    if (error || !data) throw new Error('ler ' + caminho + ' do Storage: ' + ((error && error.message) || 'vazio'));
    return Buffer.from(await data.arrayBuffer());
  }

  /* quantas fotos, quanto ocupam, e se o deposito e publico. Nao deu pra ler = null (nunca zero) */
  async function medirFotos(sb) {
    let publico = null, arquivos = 0, bytes = 0;
    try { const { data } = await sb.storage.getBucket(BUCKET_FOTOS); if (data && typeof data.public === 'boolean') publico = data.public; } catch (x) { /* fica null */ }
    try {
      const pastas = [''];
      while (pastas.length) {
        const p = pastas.pop();
        for (let i = 0; ; i += PAGINA) {
          const { data, error } = await sb.storage.from(BUCKET_FOTOS).list(p, { limit: PAGINA, offset: i, sortBy: { column: 'name', order: 'asc' } });
          if (error) throw new Error(error.message || 'erro');
          for (const x of data || []) {
            if (x.id) { arquivos++; bytes += Number((x.metadata && x.metadata.size) || 0); } else pastas.push(p ? p + '/' + x.name : x.name);
          }
          if (arquivos > MAX_FOTOS) throw new Error('fotos demais pra contar');
          if (!data || data.length < PAGINA) break;
        }
      }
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

  /* avisa com 3 falhas seguidas, ou com a ultima copia de fora com mais de 50 h (sem saber de nenhuma, conta desde que subiu) */
  function situacao() {
    const dias = e.copiaDe == null ? null : Math.max(0, Math.floor((agora() - e.copiaDe) / 86400000));
    return { alerta: e.falhas >= FALHAS_AVISO || agora() - (e.copiaDe == null ? e.desde : e.copiaDe) > LIMITE_H * 3600000, dias };
  }
  function diagnostico() {
    return { ultima_fora: e.la || null, entregue_em: e.em, falhas_seguidas: e.falhas, erro: e.erro, proxima_tentativa: e.proxima > agora() ? new Date(e.proxima).toISOString() : null, ...situacao() };
  }
  return { passo, situacao, diagnostico };
}

module.exports = { criarFora, ROTA, BUCKET_FOTOS };
