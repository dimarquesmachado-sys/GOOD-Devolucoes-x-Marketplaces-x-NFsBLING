'use strict';
/* AS PEÇAS DO verifica.js (24/12/2026 — auditoria do Codex, A351 e A352).

   A351: o verificador tinha quatro telas escritas à mão, só lia `<script>` sem atributo e pulava calado a tela que
   sumisse; o JavaScript servido em public/ e js-AMB/ não passava pela sintaxe. Aqui as telas e os .js são ACHADOS no
   disco, e a lista de telas é só a das que TÊM que existir.
   A352: um teste que nunca terminava parava a verificação inteira, e o erro escrito só no stderr sumia. Aqui cada teste
   tem prazo (o do banco e do navegador é maior), o que ele deixou rodando é encerrado, e a falha mostra a causa.

   Quem prova isto: test/verifica-pecas.test.js. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
require('./_fonte-painel');   // quem le o painel em utf8 recebe os modulos embutidos (test/painel-fonte-unica.test.js)
const { spawn, spawnSync } = require('child_process');

// ── os arquivos ─────────────────────────────────────────────
const OBRIGATORIAS = [
  'public/index.html', 'public/defeitos.html', 'public/admin/defeitos.html', 'public/admin/relatorios.html',
  'amb-devolucoes/public-AMB/index-AMB.html', 'amb-devolucoes/public-AMB/painel-AMB.html', 'amb-devolucoes/public-AMB/defeitos-AMB.html',
];
const PASTAS_JS = ['lib', 'amb-devolucoes', 'public', 'scripts', 'tools'];
const PASTAS_SERVIDAS = ['public', 'amb-devolucoes/public-AMB'];

function andar(raiz, pasta, ext) {
  const dir = path.join(raiz, pasta);
  if (!fs.existsSync(dir)) return [];
  const achados = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name === 'node_modules' || d.name.startsWith('.')) continue;
    const rel = pasta + '/' + d.name;
    if (d.isDirectory()) achados.push(...andar(raiz, rel, ext));
    else if (d.name.endsWith(ext)) achados.push(rel);
  }
  return achados.sort();
}
const jsDoRepo = (raiz) => [
  ...fs.readdirSync(raiz).filter((f) => f.endsWith('.js')).sort(),
  ...PASTAS_JS.flatMap((p) => andar(raiz, p, '.js')),
];
/* { paginas, faltando }: as obrigatórias que sumiram são ditas; a página nova entra sozinha */
function paginasDoRepo(raiz, obrigatorias = OBRIGATORIAS) {
  return {
    paginas: PASTAS_SERVIDAS.flatMap((p) => andar(raiz, p, '.html')),
    faltando: obrigatorias.filter((h) => !fs.existsSync(path.join(raiz, h))),
  };
}

// ── a sintaxe ───────────────────────────────────────────────
/* null = compila; senão o texto do erro, com o arquivo e a linha */
function erroDeSintaxe(raiz, arquivo) {
  const r = spawnSync(process.execPath, ['--check', arquivo], { cwd: raiz, encoding: 'utf8' });
  if (r.status === 0) return null;
  return arquivo + '\n' + causaDaFalha({ stderr: r.stderr, erro: r.error && r.error.message, codigo: r.status, sinal: r.signal });
}

const ATRIBUTOS = new Set(['src', 'type', 'defer', 'async', 'integrity', 'crossorigin', 'nonce', 'id', 'charset', 'nomodule', 'referrerpolicy']);
const CLASSICO = new Set(['', 'text/javascript', 'application/javascript']);

function atributosDe(texto) {
  const a = {};
  for (const m of texto.matchAll(/([^\s=\/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return a;
}
/* os scripts da página, na ordem, com qualquer atributo (o de dentro de comentário HTML não conta) */
function scriptsDaPagina(html) {
  const achados = [];
  const marca = /<!--|<script(?=[\s>\/])((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
  let m;
  while ((m = marca.exec(html))) {
    if (m[0] === '<!--') {
      const f = html.indexOf('-->', m.index + 4);
      if (f < 0) break;
      marca.lastIndex = f + 3;
      continue;
    }
    const comeco = marca.lastIndex;
    const fim = /<\/script\s*>/gi; fim.lastIndex = comeco;
    const f = fim.exec(html);
    const linha = html.slice(0, comeco).split('\n').length;
    if (!f) { achados.push({ atributos: atributosDe(m[1]), linha, semFim: true, corpo: '' }); break; }
    achados.push({ atributos: atributosDe(m[1]), linha, corpo: html.slice(comeco, f.index) });
    marca.lastIndex = fim.lastIndex;
  }
  return achados;
}
/* os arquivos do disco que o `src` pode ser: relativo à pasta da página (ou à raiz do site, se começa com /), com as
   mesmas exceções de quem serve — a AMB entrega js-AMB/<x>.js também a partir de public/js, e /admin/ vem de public/admin */
function arquivosDoSrc(src, pagina) {
  const caminho = src.split(/[?#]/)[0];
  const amb = pagina.startsWith('amb-devolucoes/public-AMB/');
  const raizSite = amb ? 'amb-devolucoes/public-AMB' : 'public';
  const pastaPagina = path.posix.dirname(pagina);
  const alvo = caminho.startsWith('/') ? path.posix.normalize(raizSite + caminho) : path.posix.normalize(pastaPagina + '/' + caminho);
  const candidatos = [alvo];
  if (!amb) {   // a GOOD entrega da pasta da fabrica (server.js, arquivoDaUrlGood)
    const url = alvo.slice('public'.length);
    if (url === '/js/defeitos-ficha.js' || url === '/js-AMB/base-amb.js' || /^\/js-AMB\/painel-[a-z0-9-]+\.js$/.test(url)) {
      candidatos.push('amb-devolucoes/public-AMB/js-AMB/' + path.posix.basename(url));
    }
  } else {
    const url = alvo.slice(raizSite.length);
    let m = /^\/js-AMB\/([^/]+)$/.exec(url);
    if (m) candidatos.push('public/js/' + m[1]);
    m = /^\/admin\/([^/]+)$/.exec(url);
    if (m) candidatos.push('public/admin/' + m[1]);
  }
  return candidatos;
}
/* os erros da página: script que não compila, atributo ou tipo que este verificador não conhece, src nosso que não existe */
function errosDaPagina(html, pagina, jsServidos) {
  const erros = [];
  const servidos = new Set(jsServidos);
  for (const s of scriptsDaPagina(html)) {
    const onde = pagina + ':' + s.linha + ' ';
    if (s.semFim) { erros.push(onde + '<script> sem </script>'); continue; }
    const estranho = Object.keys(s.atributos).filter((a) => !ATRIBUTOS.has(a) && !a.startsWith('data-'));
    if (estranho.length) erros.push(onde + 'atributo de <script> que o verificador nao conhece: ' + estranho.join(', '));
    if (s.atributos.src !== undefined) {
      const src = s.atributos.src.trim();
      if (/^(https?:)?\/\//i.test(src)) continue;                                   // de fora: nao e arquivo nosso
      if (!src.split(/[?#]/)[0] || !arquivosDoSrc(src, pagina.replace(/ \(com os modulos\)$/, '')).some((c) => servidos.has(c))) erros.push(onde + 'pede ' + (src || '(src vazio)') + ', que nao existe nas pastas servidas');
      continue;
    }
    const tipo = (s.atributos.type || '').trim().toLowerCase();
    try {
      if (CLASSICO.has(tipo)) new vm.Script(s.corpo, { filename: pagina, lineOffset: s.linha - 1 });
      else if (tipo === 'application/json' || tipo === 'application/ld+json') JSON.parse(s.corpo);
      else if (tipo === 'module') {
        const r = spawnSync(process.execPath, ['--check', '--input-type=module', '-'], { input: s.corpo, encoding: 'utf8' });
        if (r.status !== 0) erros.push(onde + '(modulo) ' + causaDaFalha({ stderr: r.stderr, codigo: r.status, sinal: r.signal }));
      } else erros.push(onde + 'tipo de <script> que o verificador nao conhece: ' + tipo);
    } catch (e) {
      const l = /^[^\n]*:(\d+)\n/.exec(String(e.stack || ''));
      erros.push(pagina + ':' + (l ? l[1] : s.linha) + ' ' + e.name + ': ' + e.message);
    }
  }
  return erros;
}

// ── os testes ───────────────────────────────────────────────
/* o prazo e folga pra quem termina, nao meta: so pega o que nao ia terminar nunca */
const PRAZOS = { comum: 5 * 60000, pesado: 15 * 60000 };
const PESADO = /_postgres-descartavel|_postgrest-real|_empresa-nova|_boot-real|playwright|chromium/;
function classeDoTeste(arquivo) { return PESADO.test(fs.readFileSync(arquivo, 'utf8')) ? 'pesado' : 'comum'; }

/* as linhas que dizem por que falhou: as "FALHA" do teste; sem elas, o erro (nos DOIS fluxos); sem ele, o fim do que saiu */
function causaDaFalha({ stdout = '', stderr = '', erro, codigo, sinal, prazoMs } = {}) {
  const limpas = (t) => String(t || '').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  const fora = limpas(stdout), er = limpas(stderr);
  const partes = [];
  if (prazoMs) partes.push('nao terminou em ' + Math.round(prazoMs / 1000) + ' s — encerrado');
  if (erro) partes.push(String(erro));
  const falhas = [...fora, ...er].filter((l) => /FALHA/.test(l)).slice(0, 4);
  partes.push(...falhas);
  const i = er.findIndex((l) => /^\s*(?:Uncaught )?[\w.]*(?:Error|Exception)\b.*/.test(l));
  if (i >= 0) partes.push(...er.slice(Math.max(0, i - 3), i + 4));
  else if (!falhas.length) partes.push(...(er.length ? er : fora).slice(-6));
  if (!partes.length) partes.push('saiu com ' + (sinal ? 'o sinal ' + sinal : 'o codigo ' + codigo) + ' sem escrever nada');
  return partes.map((l) => l.slice(0, 400)).join('\n');
}

/* encerra o que o teste deixou: o grupo dele e, no Linux, quem roda de dentro da pasta temporaria dele (o Postgres do
   pg_ctl sai do grupo, mas a pasta de trabalho dele e a dos dados) */
function encerrarFilhos(pid, tmp) {
  try { process.kill(-pid, 'SIGKILL'); } catch (e) { /* o grupo ja acabou */ }
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)); } catch (e) { return; }   // sem /proc (Mac): so o grupo
  for (const p of pids) {
    try {
      const cwd = fs.readlinkSync('/proc/' + p + '/cwd');
      if (cwd === tmp || cwd.startsWith(tmp + path.sep)) process.kill(Number(p), 'SIGKILL');
    } catch (e) { /* terminou no meio, ou e de outro usuario */ }
  }
}

let _atual = null;   // o teste rodando agora — quem interrompe o verificador encerra ele
function encerrarAtual() { if (!_atual) return null; const a = _atual; _atual = null; encerrarFilhos(a.pid, a.tmp); apagar(a.tmp); return a.nome; }
function apagar(tmp) { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* temporario */ } }

/* roda UM teste, num processo e numa pasta temporaria so dele → { ok, ms, causa } */
function rodarTeste(arquivo, { cwd, prazoMs, avisar, avisarACadaMs = 60000 } = {}) {
  const prazo = prazoMs || PRAZOS[classeDoTeste(arquivo)];
  return new Promise((pronto) => {
    const t0 = Date.now();
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verifica-')));
    fs.chmodSync(tmp, 0o755);   // o Postgres de teste roda como outro usuario quando somos root
    const filho = spawn(process.execPath, [arquivo], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { POSTGREST_CACHE_DIR: process.env.POSTGREST_CACHE_DIR || os.tmpdir(), TMPDIR: tmp, TMP: tmp, TEMP: tmp }) });
    if (filho.pid) _atual = { pid: filho.pid, tmp, nome: path.basename(arquivo) };
    const saiu = { stdout: '', stderr: '' };
    for (const k of ['stdout', 'stderr']) { filho[k].setEncoding('utf8'); filho[k].on('data', (b) => { saiu[k] = (saiu[k] + b).slice(-400000); }); }
    let estourou = false, fechou = false, fim = null;
    const relogio = setTimeout(() => { estourou = true; encerrarFilhos(filho.pid, tmp); }, prazo);
    const aviso = avisar ? setInterval(() => avisar(Date.now() - t0, prazo), avisarACadaMs) : null;
    const terminar = (codigo, sinal, erro) => {
      if (fechou) return;
      fechou = true;
      clearTimeout(relogio); clearTimeout(fim); clearInterval(aviso);
      _atual = null;
      apagar(tmp);
      const ok = codigo === 0 && !estourou && !erro;
      pronto({ ok, ms: Date.now() - t0, causa: ok ? null : causaDaFalha({ ...saiu, erro, codigo, sinal, prazoMs: estourou ? prazo : 0 }) });
    };
    filho.on('error', (e) => terminar(null, null, 'nao consegui rodar: ' + e.message));
    filho.on('exit', (codigo, sinal) => {
      encerrarFilhos(filho.pid, tmp);                                  // o que ficou rodando seguraria a saida aberta
      fim = setTimeout(() => terminar(codigo, sinal), 5000);
      filho.on('close', () => terminar(codigo, sinal));
    });
  });
}

module.exports = {
  OBRIGATORIAS, PRAZOS, jsDoRepo, paginasDoRepo, erroDeSintaxe, scriptsDaPagina, errosDaPagina,
  classeDoTeste, causaDaFalha, rodarTeste, encerrarAtual,
};
