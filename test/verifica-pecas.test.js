'use strict';
/* As peças do verifica.js (24/12/2026 — Codex A351 e A352): acha todas as telas e scripts, e teste que trava ou que só
   escreve no stderr não esconde nada. Roda o código de verdade, com um repositório de mentira numa pasta temporária. */
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./_fonte-fabrica');
const P = require('./_verifica-pecas');

let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok ' : '  FALHA ') + m); if (!c) falhas++; };
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-'));
const grava = (rel, txt) => { const f = path.join(base, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };
const vivo = (pid) => { try { process.kill(pid, 0); return !/^State:\s+Z/m.test(fs.existsSync('/proc/' + pid) ? fs.readFileSync('/proc/' + pid + '/status', 'utf8') : ''); } catch (e) { return false; } };
const ate = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 50)); } return f(); };

(async () => {
  console.log('=== A351: os arquivos sao achados, nao listados ===');
  grava('server.js', 'var a=1;'); grava('lib/x.js', ''); grava('lib/fundo/y.js', ''); grava('public/admin/novo.js', 'function (');
  grava('amb-devolucoes/public-AMB/js-AMB/z.js', ''); grava('public/node_modules/n.js', ''); grava('public/a.html', ''); grava('public/admin/b.html', '');
  const js = P.jsDoRepo(base);
  ok(js.join() === 'server.js,lib/fundo/y.js,lib/x.js,amb-devolucoes/public-AMB/js-AMB/z.js,public/admin/novo.js', 'todo .js do servidor e das pastas servidas, sem node_modules: ' + js);
  const pg = P.paginasDoRepo(base, ['public/a.html', 'public/sumiu.html']);
  ok(pg.paginas.join() === 'public/a.html,public/admin/b.html', 'a pagina nova entra sozinha');
  ok(pg.faltando.join() === 'public/sumiu.html', 'a obrigatoria que sumiu e dita');
  const real = path.join(__dirname, '..');
  ok(P.paginasDoRepo(real).faltando.length === 0, 'no repositorio, as obrigatorias existem');
  ok(P.OBRIGATORIAS.length === P.paginasDoRepo(real).paginas.length, 'e toda tela do repositorio esta na lista das obrigatorias (tela nova: acrescentar)');
  ok(P.erroDeSintaxe(base, 'server.js') === null, 'arquivo bom compila');
  const e1 = P.erroDeSintaxe(base, 'public/admin/novo.js');
  ok(/^public\/admin\/novo\.js\n/.test(e1) && /novo\.js:1/.test(e1) && /SyntaxError/.test(e1), 'o avulso do admin quebrado diz o caminho, a linha e o erro');

  console.log('=== A351: qualquer forma de <script> ===');
  grava('public/js/app.js', ''); grava('public/js/so-good.js', '');
  const erros = (h, pagina = 'public/t.html') => P.errosDaPagina(h, pagina, { raiz: base, comp: ['app.js'] });
  for (const abre of ['<script>', '<script defer>', '<SCRIPT TYPE="text/javascript">', "<script data-x='a>b' id=z>", '<script\n async>']) {
    ok(erros(abre + 'var a=1;</script>').length === 0, JSON.stringify(abre) + ' bom passa');
    ok(erros(abre + 'function (</script>').length === 1, '  e quebrado e pego');
  }
  ok(/^public\/t\.html:4 SyntaxError/.test(erros('<p>\n<script>\nvar a=1;\nvar b=;\n</script>')[0]), 'a linha e a da pagina: ' + erros('<p>\n<script>\nvar a=1;\nvar b=;\n</script>')[0]);
  ok(erros('<script type="module">import a from "x"; export const b=a;</script>').length === 0 && erros('<script type="module">import (</script>').length === 1, 'modulo');
  ok(erros('<script type="application/json">{"a":1}</script>').length === 0 && erros('<script type="application/json">{a}</script>').length === 1, 'JSON');
  ok(/tipo de <script>/.test(erros('<script type="text/babel">x</script>')[0]), 'tipo desconhecido nao passa calado');
  ok(/nao conhece: onload/.test(erros('<script onload="x()">var a;</script>')[0]), 'atributo desconhecido nao passa calado');
  ok(erros('<script src="js/app.js?v=auto"></script><script src="https://cdn.x/y.js" integrity="k" crossorigin></script><script src="//cdn.x/y.js"></script>').length === 0, 'src nosso que existe e o de fora passam');
  ok(/pede js\/sumiu\.js/.test(erros('<script src="js/sumiu.js?v=auto"></script>')[0]), 'src nosso que nao existe e dito');
  ok(erros('<script src=""></script>').length === 1, 'src vazio tambem');
  const pede = (src, pagina) => erros('<script src="' + src + '"></script>', pagina).length === 0;
  ok(!pede('/nao-existe/app.js') && !pede('app.js') && !pede('js/app.js', 'public/admin/x.html') && pede('../js/app.js', 'public/admin/x.html') && pede('novo.js', 'public/admin/x.html'), 'vale o endereco inteiro, a partir da pagina — nao so o nome (Codex, #726)');
  ok(!pede('js') && !pede('%E0%A4%A.js'), 'pasta e endereco torto nao sao arquivo');
  const AMBP = 'amb-devolucoes/public-AMB/x.html'; grava('public/js/lancar-defeito.js', ''); grava('amb-devolucoes/public-AMB/js-AMB/defeitos-ficha.js', ''); grava('amb-devolucoes/public-AMB/js-AMB/base-amb.js', '');
  ok(pede('js-AMB/z.js', AMBP) && pede('js-AMB/app.js', AMBP) && pede('js-AMB/lancar-defeito.js', AMBP) && pede('/admin/relatorios.js', AMBP) === false, 'na fabrica: o dela, o compartilhado e o lancar-defeito');
  grava('public/admin/relatorios.js', ''); ok(pede('/admin/relatorios.js', AMBP), '  e o relatorios do admin');
  ok(!pede('js-AMB/so-good.js', AMBP) && !pede('js/app.js', AMBP), '  e nao o da GOOD que a lista dela nao tem');
  ok(pede('js/defeitos-ficha.js') && pede('/js-AMB/base-amb.js') && !pede('/js-AMB/z.js'), 'na GOOD: so os da fabrica que tem rota la');
  const comp = P.compartilhados(real);
  ok(comp.includes('busca.js') && comp.includes('senha-olho.js') && comp.every((n) => /^[a-z-]+\.js$/.test(n)), 'a lista dos compartilhados vem do app-AMB.js: ' + comp.length);
  ok(erros('<!-- <script>function (</script> --><script>var a;</script>').length === 0, 'o comentado nao conta');
  ok(erros('<!-- x --><script>function (</script>').length === 1, 'e o que vem depois do comentario conta');
  ok(/sem <\/script>/.test(erros('<script>var a;')[0]), 'script sem fim');
  ok(P.scriptsDaPagina('<scripts>a</scripts><script>1</script>').length === 1, 'so <script>, nao <scripts>');

  ok(P.paginasDoRepo(real).paginas.every((p) => P.errosDaPagina(fs.readFileSync(path.join(real, p)).toString('utf8'), p, { raiz: real, comp }).length === 0), 'as telas do repositorio passam');

  console.log('=== A352: prazo, causa e filhos ===');
  const pids = path.join(base, 'pids');
  const trava = grava('t/trava.js', `
    const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os');
    const neto = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'inherit' });
    const solto = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { detached: true, stdio: 'ignore', cwd: fs.mkdtempSync(os.tmpdir() + '/s-') });
    fs.writeFileSync(${JSON.stringify(pids)}, [process.pid, neto.pid, solto.pid, os.tmpdir()].join('\\n'));
    console.log('comecei'); setInterval(() => {}, 1000);`);
  const avisos = [];
  const r1 = await P.rodarTeste(trava, { cwd: base, prazoMs: 1500, avisarACadaMs: 400, avisar: (ms, p) => avisos.push(p) });
  ok(r1.ok === false && r1.ms < 9000, 'o que nao termina e encerrado (' + r1.ms + ' ms)');
  ok(/nao terminou em 2 s/.test(r1.causa) && /comecei/.test(r1.causa), 'e a causa diz isso, com o que ele escreveu: ' + r1.causa.replace(/\n/g, ' | '));
  ok(avisos.length >= 2 && avisos[0] === 1500, 'enquanto roda, avisa');
  const [p1, p2, p3, tmp] = fs.readFileSync(pids, 'utf8').split('\n');
  ok(await ate(() => !vivo(+p1) && !vivo(+p2)), 'o teste e o filho dele acabaram');
  if (fs.existsSync('/proc/self/cwd')) ok(await ate(() => !vivo(+p3)), 'e o que saiu do grupo, mas roda na pasta dele, tambem');
  ok(tmp.startsWith(os.tmpdir()) && tmp !== os.tmpdir() && !fs.existsSync(tmp), 'a pasta temporaria era so dele e foi apagada');

  const r2 = await P.rodarTeste(grava('t/stderr.js', 'console.log("  ok uma coisa"); null.x;'), { cwd: base });
  ok(!r2.ok && /TypeError/.test(r2.causa) && /stderr\.js:1/.test(r2.causa), 'erro so no stderr aparece, com o lugar');
  const r3 = await P.rodarTeste(grava('t/bom.js', 'console.error("Error: so um aviso")'), { cwd: base });
  ok(r3.ok === true && r3.causa === null, 'o terceiro roda depois dos dois, e aviso no stderr nao e falha');
  const r4 = await P.rodarTeste(grava('t/calado.js', 'process.exit(3)'), { cwd: base });
  ok(!r4.ok && /codigo 3 sem escrever nada/.test(r4.causa), 'saiu calado: diz o codigo');
  const r5 = await P.rodarTeste(grava('t/falha.js', 'for (let i=0;i<9;i++) console.log("  FALHA n"+i); console.log("resto"); process.exit(1)'), { cwd: base });
  ok(r5.causa.split('\n').join() === '  FALHA n0,  FALHA n1,  FALHA n2,  FALHA n3', 'as FALHA do teste, ate quatro');
  const r6 = await P.rodarTeste(grava('t/orfao.js', `
    const n = require('child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'inherit' }); n.unref();
    require('fs').writeFileSync(${JSON.stringify(pids)}, String(n.pid)); process.exit(0)`), { cwd: base });
  const orfao = +fs.readFileSync(pids, 'utf8');
  ok(r6.ok && r6.ms < 5000 && await ate(() => !vivo(orfao)), 'teste verde que deixa filho rodando nao segura a bateria, e o filho acaba');
  ok(!(await P.rodarTeste(path.join(base, 't/bom.js'), { cwd: path.join(base, 'nao-existe') })).ok, 'nao conseguiu rodar: falha, nao verde');

  const r7 = await P.rodarTeste(grava('t/cache.js', 'console.log("FALHA " + process.env.VERIFICA_TMP_COMUM + " " + require("os").tmpdir()); process.exit(1)'), { cwd: base });
  const [comum, dele] = r7.causa.replace('FALHA ', '').split(' ');
  ok(comum === (process.env.VERIFICA_TMP_COMUM || os.tmpdir()) && dele !== comum, 'o que se baixa uma vez (o PostgREST) tem pasta comum, fora da do teste (Codex, #726)');
  ok(/VERIFICA_TMP_COMUM/.test(fs.readFileSync(path.join(__dirname, '_postgrest-real.js'), 'utf8')), '  e o _postgrest-real usa ela');

  const andando = P.rodarTeste(trava, { cwd: base, prazoMs: 60000 });
  fs.rmSync(pids, { force: true });
  await ate(() => fs.existsSync(pids) && fs.readFileSync(pids, 'utf8').split('\n').length === 4);
  ok(P.encerrarAtual() === 'trava.js' && (await andando).ms < 20000 && P.encerrarAtual() === null, 'interromper o verificador encerra o teste que estava rodando');

  ok(P.PRAZOS.pesado > P.PRAZOS.comum && P.PRAZOS.comum >= 5 * 60000, 'o de banco e navegador tem prazo maior, e nenhum e curto');
  ok(P.classeDoTeste(path.join(__dirname, 'provisionar-postgres-real.test.js')) === 'pesado' && P.classeDoTeste(path.join(__dirname, 'navegador-real.test.js')) === 'pesado'
    && P.classeDoTeste(path.join(__dirname, 'imports-existem.test.js')) === 'comum', 'cada teste na sua classe');

  fs.rmSync(base, { recursive: true, force: true });
  console.log(falhas ? '\n' + falhas + ' FALHA(S)' : '\nTUDO OK');
  process.exit(falhas ? 1 : 0);
})();
