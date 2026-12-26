'use strict';
/* A BATERIA NO CI (26/12/2026): so os testes, com o nome, o tempo e a causa de cada um. A maquina e a mesma do verifica.js
   (test/_verifica-pecas.js › rodarBateria), que na mao roda isto e o resto. VERIFICA_PARALELO diz quantos de cada vez.
   Sai com 1 se algum ficar vermelho ou se a bateria nao executar tudo o que achou. Quem prova: test/bateria-paralela.test.js. */
const path = require('path');
const P = require('./_verifica-pecas');
for (const [sinal, codigo] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sinal, () => { console.log('interrompido em ' + (P.encerrarAtual() || 'nada')); process.exit(codigo); });
(async () => {
  const pasta = process.env.BATERIA_PASTA || __dirname;   // BATERIA_PASTA: so pro teste dela
  console.log(P.quantosPorVez() + ' teste(s) de cada vez');
  const b = await P.rodarBateria(pasta, {
    cwd: path.join(pasta, '..'),
    aoTerminar: (nome, r) => console.log('  ' + nome.padEnd(50) + (r.ok ? 'ok' : 'FALHOU') + ' ' + (r.ms / 1000).toFixed(1) + ' s' + (r.ok ? '' : '\n      ' + r.causa.split('\n').join('\n      '))),
  });
  console.log('\nexecutados: ' + b.executados + ' de ' + b.achados + ' testes' + (b.lento.nome ? ' · mais lento: ' + b.lento.nome + ' (' + Math.round(b.lento.ms / 1000) + ' s)' : ''));
  if (b.vermelhos.length) console.log('=== quebraram: ' + b.vermelhos.join(' '));
  process.exit(!b.achados || b.vermelhos.length || b.executados !== b.achados ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
