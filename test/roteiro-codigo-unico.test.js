'use strict';
/* Codex A354 (R31), 24/12/2026: o roteiro tinha dois H-10 — a fila do Norte de 13/12 e a exclusao da extensao-bridge/.
   Um codigo aponta pra UMA entrega: quem le "H-10" num PR ou num teste tem que chegar num lugar so. */
const fs = require('fs');
const path = require('path');
let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok ' : '  FALHA ') + m); if (!c) falhas++; };

const codigos = (md) => [...md.matchAll(/^\|\s*\**([A-Z]+\d*-\d+[a-z]?)\**\s*\|/gm)].map((m) => m[1]);
const repetidos = (md) => { const c = codigos(md); return [...new Set(c.filter((x, i) => c.indexOf(x) !== i))]; };

ok(repetidos('| H-10 | a |\n| **H-10** | b |\n| H-11 | c |').join() === 'H-10', 'o codigo repetido e achado (com negrito tambem)');
const roteiro = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROTEIRO-LIQUIDACAO-2026-11.md'), 'utf8');
ok(codigos(roteiro).length >= 60, 'as linhas do roteiro foram lidas (' + codigos(roteiro).length + ')');
ok(repetidos(roteiro).length === 0, 'nenhum codigo do roteiro aponta pra duas entregas ' + repetidos(roteiro));
ok(/^\| H-10 \|.*extensao-bridge/m.test(roteiro), 'o H-10 e o da extensao-bridge/ (o que o painel-registro-pendente-da-bridge cita)');
process.exit(falhas ? 1 : 0);
