'use strict';
/* b775 — BACKUP LOGICO DIARIO, PELO SISTEMA (V-04 do roteiro de liquidacao; dono, 20/11: "segue").

   Ate aqui o backup logico (scripts/backup-tabelas.js) so rodava na mao, pelo Shell do Render — e ficava no /tmp do
   Render, que some no deploy seguinte. Esta rotina:
     · roda o MESMO script (rodar() exportado — uma implementacao so), uma vez por dia, na hora configurada
       (BACKUP_HORA, hora de Brasilia, padrao 03:30 — fora do horario do galpao e longe das rotinas pesadas);
     · manda cada tabela (.jsonl.gz) e o manifesto.json pro Supabase Storage, bucket PRIVADO proprio
       (BACKUP_BUCKET, padrao 'backups-privados'), pasta <carimbo>/<empresa>/ — o mesmo desenho do armazem dos indices
       (lib/armazem-indices.js): o bucket nasce na 1a gravacao, 409 = ja existe;
     · guarda os ultimos BACKUP_RETER dias (padrao 14) e apaga os mais velhos;
     · pode ser disparada pelo admin (GET /api/admin/backup?rodar=1) e mostra o estado em /api/admin/backup e no /health.

   O que isto cobre: DDL errado, delete errado, tabela derrubada — volta pelo scripts/restaurar-tabelas.js a partir
   do dia anterior (RPO 1 dia, como o runbook). Perder o projeto do Supabase inteiro (o bucket mora nele): a copia
   que o lib/backup-fora.js entrega ao Mover-Pedidos (25/12) e a camada 1 (backup diario do proprio Supabase). docs/BACKUP-E-RESTORE.md.

   Regras: uma rodada por vez (a segunda e recusada, nao enfileirada); erro em qualquer tabela = a rodada fica
   registrada como FALHA (o manifesto diz qual), nunca "ok" parcial; nada aqui converte falha em sucesso vazio. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { criarFora } = require('./backup-fora');   // 25/12: a copia que sai do Supabase

const CARIMBO = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d+)?$/;

/* b802 — V-18 (achado no ensaio de CNPJ novo, 22/11): O DIARIO QUE FALHA ESPERA ANTES DE TENTAR DE NOVO.
   O relogio so marca o dia quando a rodada da certo; com uma falha que nao passa sozinha (tabela que sumiu, Storage
   cheio, empresa nova sem tabela) ele disparava a rodada de novo A CADA MINUTO ate a meia-noite — medido: 1.230 rodadas
   em 24 h, cada uma lendo todas as tabelas de todas as empresas, e nenhum backup guardado.
   A escada: a 1a falha do dia tenta de novo no proximo minuto (falha passageira — Storage fora na checagem — se resolve
   ai, como o Codex pediu no #628); a 2a espera 5 min, a 3a 15 min, e da 4a em diante 60 min. Da certo = zera. O dia
   seguinte comeca a escada de novo. Disparo manual (`?rodar=1`) nao espera nada. */
const ESPERAS_MIN = [0, 5, 15, 60];

/* 25/12 — O BACKUP QUE PARA TEM QUE AVISAR. O do Mover-Pedidos ficou 40 dias parado sem ninguem saber; este tem retomada, mas
   tambem so contava o que houve pra quem abrisse o estado. `situacao()` diz se e pra avisar:
     'falhou' — 3 falhas seguidas hoje (a passageira se resolve antes, na escada acima);
     'parado' — mais de 50 h sem rodada completa no Storage (perdeu duas noites), mesmo sem erro nenhum;
     'fora'   — a rodada sai, mas a copia dela nao esta chegando fora do Supabase (lib/backup-fora.js).
   A data da ultima boa vem do STORAGE (sobrevive ao deploy); enquanto ele nao respondeu, conta desde que o processo subiu. */
const LIMITE_H = 50, FALHAS_AVISO = 3;

function criarRotina({ rodarBackup, obterSupabase, bucket, hora, reter, agora = () => new Date(), log = console.log, fusoMin = -180, fora: opcoesFora } = {}) {
  if (typeof rodarBackup !== 'function') throw new Error('backup-rotina: rodarBackup e obrigatorio');
  const BUCKET = bucket || process.env.BACKUP_BUCKET || 'backups-privados';
  const HORA = String(hora || process.env.BACKUP_HORA || '03:30');
  const RETER = Math.max(1, Number(reter || process.env.BACKUP_RETER || 14));
  const estado = { rodando: false, inicio: null, ultimo: null, ultimoDia: null, bucket: BUCKET, hora: HORA, reter: RETER, falhasSeguidas: 0, diaDasFalhas: null, proximaTentativa: null, desde: agora().getTime(), ultimaBoa: null };
  let garantido = false;

  async function garantirBucket(sb) {
    if (garantido) return;
    const r = await sb.storage.createBucket(BUCKET, { public: false });
    const er = r && r.error;
    if (er && !(String(er.statusCode || er.status) === '409' || /already exists|duplicate/i.test(String(er.message || '')))) throw new Error('bucket: ' + (er.message || er));
    garantido = true;
  }

  /* hora local (Brasilia) a partir do relogio, sem depender do TZ do servidor */
  function local(d) {
    const t = new Date(d.getTime() + fusoMin * 60000);
    const p = (n) => String(n).padStart(2, '0');
    return { dia: t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate()), hm: p(t.getUTCHours()) + ':' + p(t.getUTCMinutes()) };
  }

  async function enviarPasta(sb, pasta, carimbo) {
    let enviados = 0, bytes = 0;
    const empresas = fs.readdirSync(pasta, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const emp of empresas) {
      for (const arq of fs.readdirSync(path.join(pasta, emp))) {
        if (!/\.jsonl$/.test(arq)) continue;
        const buf = zlib.gzipSync(fs.readFileSync(path.join(pasta, emp, arq)));
        const { error } = await sb.storage.from(BUCKET).upload(carimbo + '/' + emp + '/' + arq + '.gz', buf, { upsert: true, contentType: 'application/gzip' });
        if (error) throw new Error('upload ' + emp + '/' + arq + ': ' + (error.message || error));
        enviados++; bytes += buf.length;
      }
    }
    const manifesto = fs.readFileSync(path.join(pasta, 'manifesto.json'));
    const { error } = await sb.storage.from(BUCKET).upload(carimbo + '/manifesto.json', manifesto, { upsert: true, contentType: 'application/json' });
    if (error) throw new Error('upload manifesto: ' + (error.message || error));
    return { enviados: enviados + 1, bytes: bytes + manifesto.length };
  }

  async function caminhosDaPasta(sb, p) {
    const caminhos = [];
    const { data: nivel1 } = await sb.storage.from(BUCKET).list(p, { limit: 1000 });
    for (const x of (nivel1 || [])) {
      if (x.id) { caminhos.push(p + '/' + x.name); continue; }   // arquivo direto (manifesto.json)
      const { data: nivel2 } = await sb.storage.from(BUCKET).list(p + '/' + x.name, { limit: 1000 });
      for (const y of (nivel2 || [])) caminhos.push(p + '/' + x.name + '/' + y.name);
    }
    return caminhos;
  }

  /* carimbo ('2026-11-21T06-30-00', UTC) -> dia local (Brasilia) */
  function diaDoCarimbo(c) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(c);
    return m ? local(new Date(m[1] + 'T' + m[2] + ':' + m[3] + ':' + m[4] + 'Z')).dia : null;
  }

  function msDoCarimbo(c) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(c);
    return m ? Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':' + m[4] + 'Z') : null;
  }

  /* pastas do bucket com carimbo, ordenadas; "completa" = tem o manifesto.json (e o ULTIMO arquivo enviado) */
  async function pastasDoBucket(sb) {
    const { data, error } = await sb.storage.from(BUCKET).list('', { limit: 1000 });
    if (error) throw new Error('listar: ' + (error.message || error));
    const nomes = (data || []).map((x) => x.name).filter((n) => CARIMBO.test(n)).sort();
    const pastas = [];
    for (const n of nomes) {
      const { data: d1, error: e1 } = await sb.storage.from(BUCKET).list(n, { limit: 1000 });
      if (e1) throw new Error('listar ' + n + ': ' + (e1.message || e1));
      pastas.push({ nome: n, completa: (d1 || []).some((x) => x.name === 'manifesto.json') });
    }
    for (const p of pastas) if (p.completa) estado.ultimaBoa = Math.max(estado.ultimaBoa || 0, msDoCarimbo(p.nome) || 0) || null;
    return pastas;
  }

  /* depois de um deploy: pergunta ao Storage qual foi a ultima boa, ate saber (dai em diante cada rodada atualiza) */
  async function conferirUltima() {
    if (estado.ultimaBoa != null || estado.rodando) return;
    const sb = obterSupabase && obterSupabase();
    if (sb && sb.storage) await pastasDoBucket(sb);
  }

  const fora = criarFora(Object.assign({ obterSupabase, bucket: BUCKET, agora: () => agora().getTime(), log,
    ultimaNoBucket: () => estado.ultimaBoa,
    /* rodada em curso = o bucket esta mudando: fica pro proximo passo */
    completas: async (sb) => (estado.rodando ? [] : (await pastasDoBucket(sb)).filter((p) => p.completa).map((p) => p.nome)) }, opcoesFora));

  function situacao() {
    const t = agora().getTime(), dias = estado.ultimaBoa == null ? null : Math.max(0, Math.floor((t - estado.ultimaBoa) / 86400000));
    if (estado.falhasSeguidas >= FALHAS_AVISO) return { alerta: true, motivo: 'falhou', dias };
    if (t - (estado.ultimaBoa == null ? estado.desde : estado.ultimaBoa) > LIMITE_H * 3600000) return { alerta: true, motivo: 'parado', dias };
    const f = fora.situacao();
    if (f.alerta) return { alerta: true, motivo: 'fora', dias: f.dias };
    return { alerta: false, motivo: null, dias };
  }

  /* o marcador "ja fiz hoje" some quando o processo reinicia; o Storage e a memoria duravel (Codex #628) */
  async function jaTemBackupDeHoje(sb, hoje) {
    return (await pastasDoBucket(sb)).some((p) => p.completa && diaDoCarimbo(p.nome) === hoje);
  }

  /* Retencao conta SO rodadas completas; pasta sem manifesto e lixo de upload que falhou — apagada, nunca conta (Codex #628) */
  async function apagarVelhos(sb) {
    const pastas = await pastasDoBucket(sb);
    const completas = pastas.filter((p) => p.completa).map((p) => p.nome);
    const velhas = completas.slice(0, Math.max(0, completas.length - RETER));
    const incompletas = pastas.filter((p) => !p.completa).map((p) => p.nome);
    let apagados = 0;
    for (const p of velhas.concat(incompletas)) {
      const caminhos = await caminhosDaPasta(sb, p);
      if (caminhos.length) {
        const { error: er } = await sb.storage.from(BUCKET).remove(caminhos);
        if (er) throw new Error('apagar ' + p + ': ' + (er.message || er));
      }
      apagados++;
    }
    return { apagados, incompletas_apagadas: incompletas.length, mantidos: completas.length - velhas.length };
  }

  /* b802 (V-18): o que o relogio guarda de uma rodada DIARIA — a escada de espera depois de falha */
  function anotarDiario(deuCerto) {
    if (deuCerto) { estado.falhasSeguidas = 0; estado.proximaTentativa = null; return; }
    const { dia } = local(agora());
    if (estado.diaDasFalhas !== dia) { estado.diaDasFalhas = dia; estado.falhasSeguidas = 0; }
    estado.falhasSeguidas++;
    const esperaMin = ESPERAS_MIN[Math.min(estado.falhasSeguidas, ESPERAS_MIN.length) - 1];
    estado.proximaTentativa = agora().getTime() + esperaMin * 60000;
    log('[backup] diario: ' + estado.falhasSeguidas + 'a falha de hoje — ' + (esperaMin ? 'tento de novo em ' + esperaMin + ' min' : 'tento de novo no proximo minuto'));
  }

  async function executar({ motivo = 'manual' } = {}) {
    if (estado.rodando) return { ok: false, erro: 'ja esta rodando desde ' + estado.inicio };
    const sb = obterSupabase && obterSupabase();
    if (!sb || !sb.storage) return { ok: false, erro: 'sem Supabase' };
    estado.rodando = true; estado.inicio = agora().toISOString();
    let base = null;
    const resultado = { ok: false, motivo, inicio: estado.inicio, fim: null, carimbo: null, tabelas: 0, linhas: 0, erros: [], enviados: 0, bytes: 0, retencao: null, erro: null };
    try {
      if (motivo === 'diario') {
        // Storage fora do ar na checagem = NAO SEI, nao "nao fiz": rodar as cegas e exatamente o que o apontamento
        // evitava (duas rodadas no dia, uma vaga da retencao a menos). Falha registrada; o tick tenta de novo em 1 min.
        // b804 (V-19): marca o dia que CONFERIU — a resposta do Storage pode chegar depois da meia-noite
        const hoje = local(agora()).dia;
        const feito = await jaTemBackupDeHoje(sb, hoje);
        if (feito) { estado.ultimoDia = hoje; resultado.ok = true; resultado.pulado = 'ja existe backup completo de hoje no Storage'; log('[backup] diario: ' + resultado.pulado); return resultado; }
      }
      base = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-devolucoes-'));
      const r = await rodarBackup({ saida: base, agora, log: () => {} });   // { raiz, manifesto } do scripts/backup-tabelas.js
      resultado.carimbo = path.basename(r.raiz);
      resultado.erros = r.manifesto.erros || [];
      resultado.erros = resultado.erros.map((e) => ({ empresa: e.empresa, tabela: e.tabela || null, erro: e.erro }));
      // b801 (V-17): empresa nova ainda sem tabelas fica FORA do backup, e o estado diz — pra ninguem achar que ela esta guardada
      resultado.puladas = (r.manifesto.puladas || []).map((p) => ({ empresa: p.empresa, motivo: p.motivo }));
      for (const emp of Object.keys(r.manifesto.empresas || {})) for (const t of Object.values(r.manifesto.empresas[emp])) { resultado.tabelas++; resultado.linhas += Number(t.linhas || 0); }
      if (resultado.erros.length) throw new Error(resultado.erros.length + ' falha(s) no backup: ' + resultado.erros.map((e) => e.empresa + (e.tabela ? '/' + e.tabela : '')).join(', '));
      await garantirBucket(sb);
      Object.assign(resultado, await enviarPasta(sb, r.raiz, resultado.carimbo));
      resultado.retencao = await apagarVelhos(sb);
      resultado.ok = true;
      // b804 (V-19): o dia FEITO e o da pasta que foi pro Storage (o carimbo — o mesmo que o reinicio le), nao o da hora
      // em que a rodada acabou: a que atravessava a meia-noite marcava o dia seguinte e ele ficava sem backup (medido:
      // BACKUP_HORA=23:59, 3 backups em 6 dias). Nome fora do padrao (o script nao gera) = o dia do relogio, como era.
      estado.ultimoDia = diaDoCarimbo(resultado.carimbo) || local(agora()).dia;
      log('[backup] ' + motivo + ': ' + resultado.tabelas + ' tabela(s), ' + resultado.linhas + ' linha(s), ' + resultado.enviados + ' arquivo(s) em ' + BUCKET + '/' + resultado.carimbo + ' — ' + resultado.retencao.mantidos + ' rodada(s) mantida(s)');
    } catch (e) {
      resultado.erro = e.message;
      log('[backup] ' + motivo + ' FALHOU: ' + e.message);
    } finally {
      if (base) { try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { /* temporario */ } }
      resultado.fim = agora().toISOString();
      estado.rodando = false; estado.ultimo = resultado;
      // b802 (V-18): so a rodada do relogio sobe a escada; qualquer rodada que da certo (a manual tambem) zera
      if (motivo === 'diario') anotarDiario(resultado.ok); else if (resultado.ok) anotarDiario(true);
    }
    return resultado;
  }

  /* chamado a cada minuto pelo timer: dispara UMA vez por dia, na hora certa (ou depois dela, se o servidor estava fora) */
  function tick() {
    const { dia, hm } = local(agora());
    if (estado.rodando || estado.ultimoDia === dia) return false;
    if (hm < HORA) return false;
    // b802 (V-18): a escada e DO DIA — espera herdada de ontem (falha perto da meia-noite) nao adia o backup de hoje
    if (estado.diaDasFalhas !== dia) { estado.falhasSeguidas = 0; estado.proximaTentativa = null; }
    if (estado.proximaTentativa != null && agora().getTime() < estado.proximaTentativa) return false;   // esperando depois de falha
    executar({ motivo: 'diario' }).catch((e) => log('[backup] diario: ' + e.message));
    return true;
  }

  function ligar(drenagem) {
    drenagem.intervalo(() => { conferirUltima().catch((e) => log('[backup] nao li a data do ultimo: ' + e.message)); }, 5 * 60 * 1000);
    drenagem.intervalo(() => fora.passo().then(() => fora.passoFotos()), 5 * 60 * 1000);   // uma depois da outra: nunca as duas ao mesmo tempo
    return drenagem.intervalo(tick, 60 * 1000);
  }
  function diagnostico() {
    return { rodando: estado.rodando, inicio: estado.inicio, hora: HORA, reter: RETER, bucket: BUCKET, ultimo_dia: estado.ultimoDia, ultimo: estado.ultimo,
      // b802 (V-18): quantas vezes o diario falhou seguido hoje e quando ele tenta de novo (null = nao esta esperando)
      falhas_seguidas: estado.falhasSeguidas, proxima_tentativa: estado.proximaTentativa != null ? new Date(estado.proximaTentativa).toISOString() : null,
      ultima_completa: estado.ultimaBoa != null ? new Date(estado.ultimaBoa).toISOString() : null, situacao: situacao(), fora_do_supabase: fora.diagnostico() };
  }

  return { executar, tick, ligar, diagnostico, conferirUltima, situacao, levarPraFora: fora.passo };
}

module.exports = { criarRotina, CARIMBO, ESPERAS_MIN, LIMITE_H };
