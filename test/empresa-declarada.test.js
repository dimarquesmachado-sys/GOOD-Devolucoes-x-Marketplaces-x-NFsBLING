'use strict';
/* A ficha que sai do contrato (24/12/2026 — auditoria do Codex, A322): uma declaracao por empresa, conferida antes de
   virar ficha; a errada fica de fora, com o motivo, e nao derruba as que ja rodam. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const D = require('../lib/empresa-declarada');
const reg = require('../lib/empresas');
const { gerar } = require('../scripts/nova-empresa');

let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok ' : '  FALHA ') + m); if (!c) falhas++; };
const CONTRATO = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contrato-empresas.json'), 'utf8'));
const copia = (x) => JSON.parse(JSON.stringify(x));
const nova = (chave = 'serrana', suf) => JSON.parse(gerar(chave, 'Comercial Serrana', suf).contrato)[chave];
const com = (mudar, chave = 'serrana') => { const c = copia(CONTRATO); c.empresas[chave] = nova(); if (mudar) mudar(c.empresas[chave], c); return c; };
const ler = (e, nome, padrao) => e.prefixoFiscal + nome + '=' + padrao;

console.log('=== a ficha ===');
const r = { girassol: 'ja escrita' };
ok(Object.keys(D.acrescentarDeclaradas(r, com((e) => { e.ficha_devolucoes.pasta_checkout = 'serrana-checkout-offline'; e.sufixo_tabelas = '_ser'; }), ler)).length === 0 && r.serrana, 'a empresa declarada entra');
const f = r.serrana;
ok(f.chave === 'serrana' && f.chaveDados === 'ser' && f.nome === 'Comercial Serrana' && f.prefixoEnv === 'SERRANA_' && f.prefixoFiscal === 'SERRANA_' && f.prefixoRota === '/serrana' && f.pastaCheckout === 'serrana-checkout-offline', 'nome, prefixos, rota, coluna `empresa` e pasta do checkout');
const gi = reg.obterEmpresa('girassol');
const forma = (o) => Object.keys(o).sort().join();
ok(forma(f) === forma(gi) && forma(f.fiscal) === forma(gi.fiscal) && forma(f.tabelas) === forma(gi.tabelas), 'tem os mesmos campos da ficha da Girassol');
ok(Object.entries(f.tabelas).every(([k, v]) => v === gi.tabelas[k].replace('_girassol', '_ser')), 'cada tabela e a mesma da Girassol, com o sufixo dela');
for (const c of ['girassol', 'ambtotal']) ok(JSON.stringify(f.defeitos) === JSON.stringify(reg.obterEmpresa(c).defeitos), 'a regra dos defeitos e a MESMA de ' + c + ' (o problema concluido continua defeito — A303)');
ok(f.marca && f.marca.logo === 'marcas/serrana/icone-192.png' && f.tema && f.tema.fundo === '#f4f8fc', 'o logo e as cores dela');
ok(f.fiscal.depositoGeral() === 'SERRANA_DEPOSITO_GERAL=' && f.fiscal.idEmpresaControl() === 'SERRANA_ID_EMPRESA_CONTROL=' && f.fiscal.naturezasDevolucaoIds() === 'SERRANA_NATUREZAS_DEVOLUCAO_IDS='
  && f.fiscal.naturezaDevolucao() === 'SERRANA_ID_NATUREZA_DEVOLUCAO_ENTRADA=' && f.fiscal.nfEntradaTipo() === 'SERRANA_NF_ENTRADA_TIPO=0', 'os ids fiscais vem da env DELA, sem padrao');

console.log('=== quem ja tem ficha escrita ===');
const escrita = { girassol: 'a escrita' };
const c2 = copia(CONTRATO); c2.empresas.girassol.ficha_devolucoes = nova().ficha_devolucoes;
ok(Object.keys(D.acrescentarDeclaradas(escrita, c2, ler)).length === 0 && escrita.girassol === 'a escrita', 'a ficha escrita sempre vale');
ok(Object.keys(reg.EMPRESAS).join() === 'good,ambtotal,girassol', 'no repositorio, as tres de sempre, na ordem de sempre');

console.log('=== a declaracao errada fica de fora, com o motivo ===');
const recusa = (nome, re, mudar) => {
  const alvo = {}; const m = D.acrescentarDeclaradas(alvo, com(mudar), ler).serrana || [];
  ok(!alvo.serrana && m.length === 1 && re.test(m[0]), nome + ' → ' + (m.join(' | ') || '(passou)'));
};
recusa('id diferente da chave', /id_canonico/, (e) => { e.id_canonico = 'outra'; });
recusa('sem nome', /nome/, (e) => { e.nome = ' '; });
recusa('prefixo minusculo', /prefixo_env` tem/, (e) => { e.prefixo_env = 'serrana_'; });
recusa('prefixo sem _ no fim', /prefixo_fiscal` tem/, (e) => { e.prefixo_fiscal = 'SERRANA'; });
recusa('prefixo de outra empresa', /prefixo_env` AMB_ ja e de ambtotal/, (e) => { e.prefixo_env = 'AMB_'; });
recusa('prefixo fiscal de outra', /prefixo_fiscal` GOOD_ ja e de good/, (e) => { e.prefixo_fiscal = 'GOOD_'; });
recusa('rota de outra', /slug_http` \/amb ja e de ambtotal/, (e) => { e.slug_http = '/amb'; });
recusa('rota da raiz', /ja e um endereco do servidor/, (e) => { e.slug_http = '/api'; });
recusa('rota vazia (e a da GOOD)', /slug_http` tem/, (e) => { e.slug_http = ''; });
recusa('tabelas de outra', /sufixo_tabelas` _girassol ja e de girassol/, (e) => { e.sufixo_tabelas = '_girassol'; });
recusa('tabelas da GOOD (sem sufixo)', /sufixo_tabelas` tem/, (e) => { e.sufixo_tabelas = ''; });
recusa('o sufixo reservado da GOOD', /_good e reservado/, (e) => { e.sufixo_tabelas = '_good'; });
recusa('sem cores', /tema` \(as cores\)/, (e) => { delete e.ficha_devolucoes.tema; });
recusa('cor faltando', /tema\.fundo/, (e) => { delete e.ficha_devolucoes.tema.fundo; });
recusa('cor que nao e cor (vai pro CSS)', /tema\.marca` tem/, (e) => { e.ficha_devolucoes.tema.marca = 'red;}</style>'; });
recusa('cor opcional torta', /marcaTexto2/, (e) => { e.ficha_devolucoes.tema.marcaTexto2 = ''; });
recusa('cor com nome errado', /tema\.fumdo` nao existe/, (e) => { e.ficha_devolucoes.tema.fumdo = '#000000'; });
recusa('sem logo', /marca\.logo/, (e) => { delete e.ficha_devolucoes.marca.logo; });
recusa('logo fora da pasta das marcas', /marca\.icone`/, (e) => { e.ficha_devolucoes.marca.icone = '../../server.js'; });
recusa('sem marca', /marca` \(logo/, (e) => { e.ficha_devolucoes.marca = null; });
recusa('arquivo com nome errado', /marca\.loog/, (e) => { e.ficha_devolucoes.marca.loog = 'marcas/a/b.png'; });
recusa('pasta do checkout com barra', /pasta_checkout/, (e) => { e.ficha_devolucoes.pasta_checkout = '/x'; });
recusa('campo com nome errado', /ficha_devolucoes\.temaa/, (e) => { e.ficha_devolucoes.temaa = {}; });
recusa('ficha que nao e objeto', /nao e um objeto/, (e) => { e.ficha_devolucoes = null; });
recusa('ligada sem ficha', /ligada no contrato/, (e) => { delete e.ficha_devolucoes; e.ativa_em.devolucoes = true; });
const curta = copia(CONTRATO); curta.empresas.ab = Object.assign(nova(), { id_canonico: 'ab' });
ok(/a chave tem/.test((D.acrescentarDeclaradas({}, curta, ler).ab || []).join()), 'chave fora do formato');
const opc = {}; D.acrescentarDeclaradas(opc, com((e) => { delete e.ficha_devolucoes.tema.marcaTexto2; delete e.ficha_devolucoes.marca.iconeToque; e.ficha_devolucoes._nota = 'x'; }), ler);
ok(!!opc.serrana && !('pastaCheckout' in opc.serrana), 'o opcional pode faltar, e `_nota` nao e erro');
ok(Object.keys(D.acrescentarDeclaradas({ girassol: 1 }, com((e) => { delete e.ficha_devolucoes; }), ler)).join() === '', 'empresa so do Mover-Pedidos (desligada aqui, sem ficha) nao e problema');

console.log('=== no servidor ===');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decl-'));
try {
  fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.symlinkSync(path.join(__dirname, '..', 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  const ruim = com((e, c) => { e.slug_http = '/amb'; e.ativa_em.devolucoes = true; c.empresas.aurora = nova('aurora'); c.empresas.aurora.ativa_em.devolucoes = true; });
  fs.writeFileSync(path.join(dir, 'contrato-empresas.json'), JSON.stringify(ruim));
  const saida = execFileSync(process.execPath, ['-e', "const r=require('./lib/empresas');let m='';try{r.obterEmpresa('serrana')}catch(e){m=e.message}"
    + "let n='';try{r.obterEmpresa('zzz')}catch(e){n=e.message}console.log(JSON.stringify({lista:r.listarEmpresas().map(e=>e.chave),ativas:r.empresasAtivasNoDevolucoes(),m,n}))"], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const s = JSON.parse(saida);
  ok(s.lista.join() === 'good,ambtotal,girassol,aurora', '⚠️ a errada nao entra, a certa entra, e as tres seguem: ' + s.lista);
  ok(s.ativas.map((a) => a.chave + a.rota).join() === 'ambtotal/amb,girassol/girassol,aurora/aurora', 'a rota /amb continua sendo so da AMB');
  ok(/empresa desconhecida: serrana.*\/amb ja e de ambtotal/.test(s.m) && s.n === 'empresa desconhecida: zzz', 'quem pergunta por ela recebe o motivo: ' + s.m);
  const { spawnSync } = require('child_process');
  ok(/"serrana" esta no contrato-empresas\.json e NAO entrou: .*\/amb/.test(spawnSync(process.execPath, ['-e', "require('./lib/empresas')"], { cwd: dir, encoding: 'utf8' }).stderr), 'e o log do boot diz');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

const rotas = [...fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').matchAll(/app\.(?:get|post|put|patch|delete|use|all)\(\s*['"]\/([a-z][a-z0-9-]*)/g)].map((m) => m[1]);
const semReserva = [...new Set(rotas)].filter((x) => /^[a-z][a-z0-9]{2,14}$/.test(x) && x !== 'amb' && !D.ROTAS_DA_RAIZ.includes(x));
ok(rotas.length > 50 && semReserva.length === 0, 'todo endereco da raiz que uma chave poderia ter esta reservado ' + semReserva);

console.log(falhas ? '\n' + falhas + ' FALHA(S)' : '\nTUDO OK');
process.exit(falhas ? 1 : 0);
