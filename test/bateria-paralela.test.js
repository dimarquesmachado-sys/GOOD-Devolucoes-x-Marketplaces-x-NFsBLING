'use strict';
/* 26/12/2026 — a bateria com varios testes de cada vez (etapa 10 da otimizacao do Actions) nao perde teste, nao esconde vermelho, nao
   passa do numero pedido e, interrompida, nao deixa nada rodando. Roda a maquina de verdade com testes de mentira. */
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
require('./_fonte-fabrica');
const P = require('./_verifica-pecas');
let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok ' : '  FALHA ') + m); if (!c) falhas++; };
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-')), diario = path.join(base, 'diario');
const pasta = (nome, testes) => { const d = path.join(base, nome, 'test'); fs.mkdirSync(d, { recursive: true }); for (const [t, corpo] of Object.entries(testes)) fs.writeFileSync(path.join(d, t), corpo); return d; };
const marca = (nome, ms, fim = '') => `const fs=require('fs');const d=(s)=>fs.appendFileSync(${JSON.stringify(diario)}, s+' ${nome} '+require('os').tmpdir()+'\\n');d('+');setTimeout(()=>{d('-');${fim}}, ${ms});`;
const ler = () => fs.readFileSync(diario, 'utf8').trim().split('\n').map((l) => l.split(' '));
const juntos = () => { let v = 0, max = 0; for (const [s] of ler()) { v += s === '+' ? 1 : -1; max = Math.max(max, v); } return max; };
const vivo = (pid) => { try { process.kill(pid, 0); return !/^State:\s+Z/m.test(fs.existsSync('/proc/' + pid) ? fs.readFileSync('/proc/' + pid + '/status', 'utf8') : ''); } catch (e) { return false; } };
const ate = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 50)); } return f(); };

(async () => {
  const sete = {}; for (const n of 'abcdefg') sete[n + '.test.js'] = marca(n, 400);
  const d1 = pasta('sete', { ...sete, '_apoio.js': 'process.exit(1)', 'z-pesado.test.js': '// playwright\n' + marca('z-pesado', 400) });
  let b = await P.rodarBateria(d1, { cwd: base, n: 3 });
  ok(b.achados === 8 && b.executados === 8 && b.vermelhos.length === 0, 'executa tudo o que achou, e so os .test.js: ' + b.executados + ' de ' + b.achados);
  ok(juntos() === 3, 'tres de cada vez, nunca mais: ' + juntos());
  ok(ler()[0][1] === 'z-pesado' || ler().slice(0, 3).some((l) => l[1] === 'z-pesado'), 'o de banco ou navegador sai na frente');
  ok(new Set(ler().map((l) => l[2])).size === 8, 'cada um na pasta temporaria dele');
  fs.rmSync(diario); b = await P.rodarBateria(d1, { cwd: base });
  ok(juntos() === 1 || !!process.env.VERIFICA_PARALELO, 'sem dizer nada, um por vez');
  const q = (v) => { const a = process.env.VERIFICA_PARALELO; if (v === undefined) delete process.env.VERIFICA_PARALELO; else process.env.VERIFICA_PARALELO = v; const r = P.quantosPorVez(); if (a === undefined) delete process.env.VERIFICA_PARALELO; else process.env.VERIFICA_PARALELO = a; return r; };
  ok([q(undefined), q('6'), q('0'), q('x'), q('99'), q('-2')].join() === '1,6,1,1,8,1', 'VERIFICA_PARALELO: 6 e 6; vazio ou torto e 1; o teto e 8');

  console.log('=== o vermelho aparece ===');
  const vistos = [], d2 = pasta('ruim', { 'a.test.js': marca('a', 50), 'b.test.js': 'console.log("  FALHA o caso tal"); process.exit(1)', 'c.test.js': marca('c', 50), 'd.test.js': 'setInterval(()=>{},1e3)' });
  b = await P.rodarBateria(d2, { cwd: base, n: 4, prazoMs: 1500, aoTerminar: (nome, r) => vistos.push([nome, r.ok, r.causa]) });
  ok(b.vermelhos.join() === 'b,d' && b.executados === 4, 'os dois vermelhos sao ditos e os outros seguem: ' + b.vermelhos);
  ok(vistos.length === 4 && /FALHA o caso tal/.test(vistos.find((v) => v[0] === 'b')[2]) && /nao terminou em 2 s/.test(vistos.find((v) => v[0] === 'd')[2]), 'com a causa de cada um');

  console.log('=== o repositorio e so leitura ===');
  const R = path.join(__dirname, '..'), alvo = path.join(R, 'contrato-empresas.json'), novoArq = path.join(R, '_escrita-de-teste.tmp'), antes = fs.readFileSync(alvo, 'utf8');
  const j = JSON.stringify, tenta = { 'escreve': `fs.writeFileSync(${j(alvo)}, 'x')`, 'cria': `fs.appendFileSync(${j(novoArq)}, 'x')`, 'abre': `fs.openSync(${j(novoArq)}, 'w')`, 'copia-pra-dentro': `fs.copyFileSync(__filename, ${j(novoArq)})`, 'move-de-dentro': `fs.renameSync(${j(alvo)}, require('os').tmpdir() + '/x')`,
    'promessa': `fs.promises.writeFile(${j(novoArq)}, 'x').catch((e) => { console.error(e); process.exit(1); })`, 'neto': `process.exit(require('child_process').spawnSync(process.execPath, ['-e', ${j(`require('fs').writeFileSync(${j(novoArq)}, 'x')`)}], { stdio: 'inherit' }).status)` };
  const d3 = pasta('escrevem', Object.fromEntries([...Object.entries(tenta).map(([n, c]) => [n + '.test.js', 'const fs=require("fs");' + c]), ['livre.test.js', `const fs=require('fs'),t=require('os').tmpdir();fs.copyFileSync(${j(alvo)}, t+'/c');fs.writeFileSync(t+'/d','x');fs.closeSync(fs.openSync(${j(alvo)},'r'));`]]));
  const causas = {}; b = await P.rodarBateria(d3, { cwd: base, n: 4, aoTerminar: (nome, r) => { causas[nome] = r.causa; } });
  ok(b.vermelhos.join() === Object.keys(tenta).sort().join(), 'escrever no repositorio reprova, de qualquer jeito e em qualquer processo; ler e escrever na temporaria, nao: ' + b.vermelhos);
  ok(Object.keys(tenta).every((n) => /escreve no repositorio \(\w+ (contrato-empresas\.json|_escrita-de-teste\.tmp)\)/.test(causas[n])), 'e a causa diz o arquivo');
  ok(fs.readFileSync(alvo, 'utf8') === antes && !fs.existsSync(novoArq), 'nada foi escrito');

  console.log('=== o comando do CI ===');
  const rodar = (d) => spawnSync(process.execPath, [path.join(__dirname, '_bateria.js')], { encoding: 'utf8', env: Object.assign({}, process.env, { BATERIA_PASTA: d, VERIFICA_PARALELO: '4' }) });
  const bom = rodar(d1), vazio = rodar(pasta('vazio', {})), ruim = rodar(pasta('ruim2', { 'a.test.js': '', 'b.test.js': 'process.exit(1)' }));
  ok(bom.status === 0 && /executados: 8 de 8 testes/.test(bom.stdout) && /^4 teste/.test(bom.stdout), 'verde: sai com 0 e diz quantos executou');
  ok(ruim.status === 1 && /quebraram: b\n/.test(ruim.stdout), 'vermelho: sai com 1 e diz qual');
  ok(vazio.status === 1, 'nenhum teste achado nao e verde');

  console.log('=== interrompida ===');
  const pids = path.join(base, 'pids'); const preso = `require('fs').appendFileSync(${JSON.stringify(pids)}, process.pid+'\\n'); setInterval(()=>{},1e3);`;
  const f = spawn(process.execPath, [path.join(__dirname, '_bateria.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { BATERIA_PASTA: pasta('presos', { 'a.test.js': preso, 'b.test.js': preso, 'c.test.js': preso }), VERIFICA_PARALELO: '3' }) });
  const saiu = new Promise((r) => f.on('exit', (c) => r(c)));
  ok(await ate(() => fs.existsSync(pids) && fs.readFileSync(pids, 'utf8').trim().split('\n').length === 3), 'tres rodando');
  f.kill('SIGTERM');
  ok(await saiu === 143 && await ate(() => fs.readFileSync(pids, 'utf8').trim().split('\n').every((p) => !vivo(+p))), 'os tres sao encerrados, nao so o ultimo');

  console.log('=== quem usa ===');
  const raiz = path.join(__dirname, '..'), wf = fs.readFileSync(path.join(raiz, '.github', 'workflows', 'ai-pr-checks.yml'), 'utf8').replace(/^\s*#.*$/gm, ''), v = fs.readFileSync(path.join(raiz, 'verifica.js'), 'utf8');
  ok(/\n {10}VERIFICA_PARALELO: '6'\n {8}run: node test\/_bateria\.js\n/.test(wf) && !/continue-on-error|\|\| true/.test(wf), 'o CI roda a bateria inteira, seis de cada vez, sem engolir falha');
  ok(/P\.rodarBateria\(path\.join\(RAIZ, 'test'\)/.test(v) && /if \(b\.vermelhos\.length\) falhou = true;/.test(v) && /b\.executados !== b\.achados\) \{ falhou = true;/.test(v), 'o verifica.js usa a mesma, e reprova vermelho ou teste que faltou');
  for (const passo of ['npm ci --no-audit --no-fund', 'npx playwright install --with-deps chromium', 'node --check "$f" || exit 1', 'node test/smoke-rotas-empresas.test.js']) ok(wf.includes(passo), 'o CI continua com: ' + passo);

  fs.rmSync(base, { recursive: true, force: true });
  console.log(falhas ? '\n' + falhas + ' FALHA(S)' : '\nTUDO OK');
  process.exit(falhas ? 1 : 0);
})();
