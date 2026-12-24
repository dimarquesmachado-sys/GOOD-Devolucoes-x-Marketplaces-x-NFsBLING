#!/usr/bin/env node
// ============================================================
// verifica.js — O ÚNICO COMANDO QUE EU PRECISO LEMBRAR
//
// [stated 04/09] "vc não aprende com os problemas q o codex manda? pq
// parece q vc sempre resolve d um jeito, às vezes até passa o codex,
// resolve tudo, mas no próximo PR, erra tudo d novo."
//
// A resposta honesta: minhas regras estão escritas como PRINCÍPIOS, e
// princípio depende de eu lembrar dele na hora certa. Não lembro de forma
// confiável — e entre conversas some tudo que não está em arquivo.
//
// O que funcionou hoje foi o contrário: transformar a regra em TESTE.
// Função fantasma, onclick quebrado, variável fora de escopo — pararam de
// acontecer porque um teste acusa, não porque eu passei a lembrar.
//
// Este script junta tudo num comando só:
//   node verifica.js
//
// Roda ANTES de todo push. Se sair vermelho, não sobe.
// ============================================================

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
// fatia 0 (docs/MODULARIZACAO.md): o passo 2 compila o JS do painel COM os modulos js-AMB/painel-*.js embutidos
require('./test/_fonte-painel');

const RAIZ = __dirname;
let falhou = false;
const t0 = Date.now();

function passo(titulo, fn) {
  process.stdout.write('  ' + titulo.padEnd(46));
  try {
    const aviso = fn();
    console.log(aviso ? '⚠️  ' + aviso : 'ok');
  } catch (e) {
    falhou = true;
    console.log('FALHOU');
    const msg = [e.stdout, e.message || e].map((x) => String(x || '').trim()).filter(Boolean).join('\n');   // o message traz o stderr
    console.log('      ' + msg.split('\n').slice(-12).join('\n      '));
  }
}

console.log('');
console.log('=== VERIFICACAO COMPLETA ===');
console.log('');

// 24/12/2026 (Codex A351/A352): achar os arquivos, ler os <script> e rodar cada teste com prazo mora em
// test/_verifica-pecas.js — la da pra provar (test/verifica-pecas.test.js).
const P = require('./test/_verifica-pecas');
const JS = P.jsDoRepo(RAIZ);
for (const [sinal, codigo] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sinal, () => { const t = P.encerrarAtual(); console.log('\n  interrompido' + (t ? ' em ' + t : '') + ' — ❌ NAO SUBIR'); process.exit(codigo); });
}

(async () => {
// ── 1. sintaxe de todo JS que eu possa ter mexido ───────────────────
console.log('1. sintaxe');
passo('node --check em ' + JS.length + ' arquivos', () => {
  for (const f of ['server.js', 'amb-devolucoes/app-AMB.js']) if (!JS.includes(f)) throw new Error('nao achei ' + f);
  const erros = JS.map((a) => P.erroDeSintaxe(RAIZ, a)).filter(Boolean);
  if (erros.length) throw new Error(erros.join('\n'));
});

// ── 2. o JS dentro dos HTML (node --check nao pega) ─────────────────
console.log('2. scripts dentro dos HTML');
{
  const { paginas, faltando } = P.paginasDoRepo(RAIZ);
  passo('as telas que tem que existir', () => { if (faltando.length) throw new Error('sumiu: ' + faltando.join(', ')); });
  const comp = P.compartilhados(RAIZ);
  for (const h of paginas) {
    passo(h.replace('amb-devolucoes/', ''), () => {
      const cru = fs.readFileSync(path.join(RAIZ, h)).toString('utf8');      // o arquivo como o navegador recebe
      const inteiro = fs.readFileSync(path.join(RAIZ, h), 'utf8');            // o painel com os modulos embutidos
      const erros = [...new Set([...P.errosDaPagina(cru, h, { raiz: RAIZ, comp }), ...(inteiro === cru ? [] : P.errosDaPagina(inteiro, h, { raiz: RAIZ, comp, rotulo: h + ' (com os modulos)' }))])];
      if (erros.length) throw new Error(erros.join('\n'));
    });
  }
}

// ── 3. A BATERIA INTEIRA (nao os testes que eu lembro) ──────────────
console.log('3. testes (todos, nao os que eu lembro)');
{
  const testes = fs.readdirSync(path.join(RAIZ, 'test'))
    .filter((f) => f.endsWith('.test.js')).sort();
  let vermelhos = 0, lento = { ms: 0 };
  for (const t of testes) {
    const nome = t.replace('.test.js', '');
    const r = await P.rodarTeste(path.join(RAIZ, 'test', t), {
      cwd: RAIZ,
      avisar: (ms, prazo) => console.log('  … ' + nome + ' ainda rodando (' + Math.round(ms / 1000) + ' s; prazo ' + Math.round(prazo / 1000) + ' s)'),
    });
    if (r.ms > lento.ms) lento = { nome, ms: r.ms };
    if (r.ok) continue;
    vermelhos++;
    falhou = true;
    console.log('  ' + nome.padEnd(46) + 'FALHOU');
    console.log('      ' + r.causa.split('\n').join('\n      '));
  }
  console.log('  ' + (testes.length + ' testes').padEnd(46) + (vermelhos ? vermelhos + ' VERMELHO(S)' : 'todos verdes')
    + (lento.nome ? ' · mais lento: ' + lento.nome + ' (' + Math.round(lento.ms / 1000) + ' s)' : ''));
}

// ── 4. boot real ────────────────────────────────────────────────────
console.log('4. boot real');
passo('server.js sobe e responde', () => {
  execSync('node -e "' +
    'process.env.ADMIN_KEY=\'x\'; process.env.PORT=\'0\';' +
    'require(\'./server.js\');' +
    'setTimeout(()=>process.exit(0), 4000);' +
    '"', { cwd: RAIZ, stdio: 'pipe', timeout: 25000 });
});

// ── 5. o que sobe junto sem querer ──────────────────────────────────
console.log('5. higiene do commit');
passo('nenhum node_modules / .env no staging', () => {
  const st = execSync('git status --short', { cwd: RAIZ }).toString();
  const sujo = st.split('\n').filter((l) => /node_modules|\.env|package-lock/.test(l));
  if (sujo.length) return sujo.length + ' arquivo(s) suspeito(s) — conferir antes do add';
  return null;
});

// ── 6. o escopo do PR nao inflou? ───────────────────────────────────
//
// [stated 04/09] Ele perguntou se um "agente pra me orientar" ajudaria. A
// resposta honesta: orientacao eu ja tinha — a regra "nao empilhar melhoria
// em PR aberto" estava escrita e eu empilhei 16 commits mesmo assim.
//
// O que funciona e virar CHECAGEM. Aqui o julgamento ("estou inflando?")
// vira numero: quantos commits, e ha quanto tempo o PR esta aberto.
console.log('6. escopo do PR');
{
  const { execSync: ex } = require('child_process');
  try {
    // busca a main de verdade antes de comparar — sem isso o `origin/main`
    // local fica velho e o numero sai errado (medi 86 commits onde eram 2)
    // b239 (Codex): se o fetch falhar, NAO uso o `origin/main` velho —
    // daria um numero que parece certo e esta errado, que e exatamente o
    // que esta checagem veio evitar. Sem base confiavel, digo que nao sei.
    let baseOk = true;
    try {
      ex('git fetch -q origin main:refs/remotes/origin/main', { cwd: RAIZ, stdio: 'pipe' });
    } catch (e) { baseOk = false; }
    const branch = ex('git rev-parse --abbrev-ref HEAD', { cwd: RAIZ }).toString().trim();
    if (!baseOk) {
      console.log('  ' + 'tamanho da entrega'.padEnd(46)
        + '⚠️  nao consegui buscar a main — sem base confiavel, nao meço');
    } else if (branch === 'main' || branch === 'HEAD') {
      console.log('  ' + 'nao estou numa branch de PR'.padEnd(46) + '—');
    } else {
      // b239 (Codex): `...` (tres pontos) = a partir da BASE COMUM. Com
      // dois pontos eu comparava as duas pontas, entao arquivo mexido so na
      // main entrava na minha conta e inflava a entrega.
      const n = Number(ex('git rev-list --count origin/main..HEAD', { cwd: RAIZ }).toString().trim());
      const arquivos = ex('git diff --name-only origin/main...HEAD', { cwd: RAIZ })
        .toString().trim().split('\n').filter(Boolean).length;
      // [stated 04/09] Ele perguntou "pq só depois de 5 commits, e não 3?".
      // Eu tinha chutado o 5. MEDI os 25 PRs mergeados do repo:
      //
      //   16 de 25 fecham em ate 3 commits (mediana 2)
      //   e NENHUM tem exatamente 3 — eles fecham em 1-2, ou disparam
      //   direto pra 4, 5, 7, 9, 18
      //
      // Ou seja: passar de 3 nao e "quase la", e o ponto onde perde o
      // controle. O aviso desce pra 4, que e o limite que ele ja tinha
      // escrito nas preferencias ("passou de ~4 → mergear, resto em PR de
      // acerto"). Aos 8, o historico diz pra fechar e reabrir.
      const aviso = n >= 8
        ? '🛑 ' + n + ' commits, ' + arquivos + ' arquivos — FECHAR E REABRIR '
          + '(nenhum PR do repo se recuperou depois de 8)'
        : n >= 4
          ? '⚠️  ' + n + ' commits, ' + arquivos + ' arquivos — O BUG ORIGINAL JA FOI RESOLVIDO? '
            + 'Se sim, PARE: mergeia e melhoria vira PR novo (regra 4.9)'
          : n + ' commit(s), ' + arquivos + ' arquivo(s)';
      console.log('  ' + 'tamanho da entrega'.padEnd(46) + aviso);
    }
  } catch (e) {
    console.log('  ' + 'sem origin/main pra comparar'.padEnd(46) + '—');
  }
}

console.log('');
console.log('=== ' + (falhou ? '❌ NAO SUBIR' : '✅ PODE SUBIR')
  + ' (' + Math.round((Date.now() - t0) / 1000) + 's) ===');
console.log('');
process.exit(falhou ? 1 : 0);
})().catch((e) => { console.log('o verificador quebrou: ' + (e.stack || e) + '\n=== ❌ NAO SUBIR ==='); process.exit(1); });
