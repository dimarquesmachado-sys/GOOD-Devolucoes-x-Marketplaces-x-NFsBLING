'use strict';
// ⚠️ O GERADOR DE FICHA PRECISA GERAR ALGO QUE O REGISTRO ACEITA.
//
// Uma auditoria perguntou se um CNPJ novo entra só por configuração. Não
// entra: a lista de empresas é código. Isso é escolha (ficha em código passa
// pelos testes de paridade), mas escrever à mão convida ao erro que já custou
// caro aqui — prefixo divergindo entre contrato e registro, sem ninguém ver
// até o dia de ligar.
//
// 📌 Este teste prova que o que o gerador escreve é aceito de verdade, em vez
// de "parecer certo".

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };

const RAIZ = path.join(__dirname, '..');
const { gerar } = require('../scripts/nova-empresa');

// ── recusa o que não pode virar empresa ─────────────────────────────
{
  ok(!gerar('', 'X').ok, '  recusa chave vazia');
  ok(!gerar('Aurora', 'X').ok, '  recusa maiuscula');
  ok(!gerar('a', 'X').ok, '  recusa chave curta demais');
  ok(!gerar('aurora', '').ok, '  recusa sem nome');
  ok(!gerar('aurora', 'X', 'SUF-INVALIDO').ok, '  recusa sufixo fora do formato');

  // ⚠️ (Codex, PR #344, P1) — um sufixo que ja pertence a outra empresa nao
  // dava erro nenhum: a provisao e idempotente (so avisa "ja existe") e
  // `conferirEmpresa` nao confere colisao. A ficha gerada apontaria pras
  // MESMAS tabelas da empresa dona, e ativar leria/gravaria dado dela.
  const comSufixoDaAmb = gerar('novaempresa', 'Nova Empresa', 'amb');
  ok(!comSufixoDaAmb.ok, '  recusa sufixo que ja pertence a outra empresa (contrato: _amb)');
  const comSufixoReservadoNoSql = gerar('outraempresa', 'Outra Empresa', 'good');
  ok(!comSufixoReservadoNoSql.ok,
     '  recusa sufixo reservado pelo SQL mesmo sem estar em nenhum contrato (_good)');
}

// ── o que gera bate com o formato das que já rodam ──────────────────
{
  const r = gerar('aurora', 'Aurora Comercio');
  ok(r.ok, 'gera a ficha');
  // 24/12 (Codex A322): uma colagem so — a ficha do Devolucoes sai do contrato, nao de um bloco de codigo a parte
  ok(r.ficha === undefined, '⚠️ o gerador nao escreve mais codigo pra colar em lib/empresas.js');
  const f = JSON.parse(r.contrato).aurora.ficha_devolucoes;
  ok(/^#/.test(f.tema.marca) && f.marca.logo === 'marcas/aurora/icone-192.png', '⚠️ a declaracao ja traz as cores e o logo da empresa');
  // ⚠️ o fiscal NUNCA pode nascer com padrão
  ok(!/\d{8,}/.test(r.contrato), '⚠️ nenhum id fiscal inventado na declaracao (numero errado e pior que ausente)');
  ok(!gerar('admin', 'X').ok && !gerar('health', 'X').ok, '  recusa chave que ja e endereco do servidor (/admin, /health)');

  // e o contrato nasce INATIVO
  ok(/"devolucoes": false/.test(r.contrato),
     '⚠️ o contrato nasce com a empresa INATIVA');
  // 18/12 (Codex A328, P1): desligada TAMBEM no Mover — la, sem EMPRESAS, a ficha sem canal derrubava o boot das tres
  ok(JSON.parse(r.contrato).aurora.ativa_em['mover-pedidos'] === false,
     '⚠️ e INATIVA no Mover-Pedidos tambem (o contrato e espelhado la: sem isso, a ficha nova sem canal parava o Mover)');

  // ⚠️ (Codex, PR #344, P1) — o contrato gerado nao tinha `aliases` nem
  // `dono_hoje`, e usava `chave_dados` em vez de `sufixo_tabelas`. O teste de
  // contrato itera esses campos em TODA empresa do arquivo: sem eles, colar a
  // ficha derrubava `node verifica.js` com TypeError, nao com aviso.
  const contratoObj = JSON.parse(r.contrato).aurora;
  ok(Array.isArray(contratoObj.aliases) && contratoObj.aliases.includes('aurora'),
     '  o contrato declara `aliases`');
  ok(!!contratoObj.dono_hoje && !!contratoObj.dono_alvo,
     '  e `dono_hoje`/`dono_alvo`');
  ok(contratoObj.sufixo_tabelas === '_aurora' && contratoObj.chave_dados === undefined,
     '  com `sufixo_tabelas` (nao `chave_dados`)');
  // a eleicao do passo 2 exige bling/bling_nfe em `dono_alvo` de QUALQUER
  // empresa, independente de capacidade declarada (teste em
  // fontes-de-verdade.test.js) — sem isso o contrato validaria sozinho mas
  // quebraria junto com a eleicao ja registrada.
  ok(contratoObj.dono_alvo.bling === 'mover-pedidos' && contratoObj.dono_alvo.bling_nfe === 'mover-pedidos',
     '  e `dono_alvo` cobre bling/bling_nfe, exigidos pela eleicao do passo 2');
}

// ── ⚠️ (Codex, PR #344, P2) — nome com aspa nao pode quebrar a declaracao ──
{
  const r = gerar('aurora', "D'Ávila \"Comércio\"");
  ok(r.ok && JSON.parse(r.contrato).aurora.nome === "D'Ávila \"Comércio\"", 'aceita nome com aspas, e ele chega intacto');
}

// ── ⚠️ (Codex, PR #344, P2) — a lista de envs tem que ter ADMIN_USER ──
{
  const r = gerar('aurora', 'Aurora Comercio');
  ok(r.envs.includes('AURORA_ADMIN_USER'),
     '⚠️ a lista de envs do Render inclui ADMIN_USER (sem ele, ninguem faz acao de admin)');
  // b801 (V-17): os canais vem junto, com o prefixo DESTA empresa (os nomes sao conferidos no servidor de verdade por
  // test/empresa-nova-de-ponta-a-ponta: o /config da empresa nova tem que enxergar cada um)
  const canais = r.canais || [];
  ok(canais.map((c) => c.nome).join() === 'Magalu,Shopee,E-mail' && canais.every((c) => c.envs.length && c.nota && c.envs.every((e) => e.indexOf('AURORA_') === 0)),
     '⚠️ o gerador lista tambem as envs de cada canal (Magalu, Shopee, e-mail), todas com o prefixo da empresa nova');
  ok(!canais.some((c) => c.envs.some((e) => r.envs.includes(e))), '  sem repetir o que ja esta na lista obrigatoria');
}

// ── ⚠️ e a prova mais forte: o teste de contrato inteiro aceita a ficha ──
//
// Reproduz exatamente o que o Codex apontou: colar a ficha gerada no
// contrato e rodar os testes que `node verifica.js` roda. Antes da correção
// isto quebrava com TypeError (aliases/dono_hoje ausentes).
{
  /* 26/12 (Codex, #734): numa COPIA do repositorio. Antes a ficha era colada no contrato DE VERDADE por alguns instantes, e o
     teste que rodasse junto lia quatro empresas. */
  const antesContrato = fs.readFileSync(path.join(RAIZ, 'contrato-empresas.json'), 'utf8');
  const copia = require('./_empresa-nova').copiaComEmpresaNova({ chave: 'aurora', nome: 'Aurora Comercio', ativa: false });
  const r = gerar('aurora', 'Aurora Comercio', 'aur');
  const contratoObj = JSON.parse(antesContrato);
  Object.assign(contratoObj.empresas, JSON.parse(r.contrato));

  const rodar = (arquivo) => {
    try {
      execFileSync(process.execPath, [path.join(copia.dir, 'test', arquivo)], { cwd: copia.dir, stdio: 'pipe' });
      return { ok: true };
    } catch (err) {
      return { ok: false, saida: String((err.stdout || '') + (err.stderr || '')) };
    }
  };

  try {
    fs.writeFileSync(path.join(copia.dir, 'contrato-empresas.json'), JSON.stringify(contratoObj, null, 2));
    const c1 = rodar('contrato-empresas.test.js');
    ok(c1.ok, '⚠️ com a empresa colada, `test/contrato-empresas.test.js` passa'
       + (c1.ok ? '' : ('\n' + c1.saida.split('\n').filter((l) => /FALHA/.test(l)).join('\n'))));
    const c2 = rodar('fontes-de-verdade.test.js');
    ok(c2.ok, '  e `test/fontes-de-verdade.test.js` tambem passa'
       + (c2.ok ? '' : ('\n' + c2.saida.split('\n').filter((l) => /FALHA/.test(l)).join('\n'))));
    ok(fs.readFileSync(path.join(RAIZ, 'contrato-empresas.json'), 'utf8') === antesContrato, '  e o contrato de verdade nao foi tocado');
  } finally {
    copia.apagar();
  }
}

// ── ⚠️ e a prova que importa: colada, o registro ACEITA ─────────────
//
// Numa COPIA do repositorio, com a entrada do gerador colada no contrato e nada mais.
{
  const copia = require('./_empresa-nova').copiaComEmpresaNova({ chave: 'aurora', nome: 'Aurora Comercio', ativa: false });
  try {
    const reg = require(path.join(copia.dir, 'lib', 'empresas'));
    const e = reg.obterEmpresa('aurora');
    ok(!!e, '⚠️ a empresa declarada SO no contrato e aceita pelo registro');
    ok(e.tabelas.devolucoes === 'devolucoes_aurora' && Object.keys(e.tabelas).join() === Object.keys(reg.obterEmpresa('girassol').tabelas).join(), '  com as mesmas tabelas da Girassol, no sufixo dela');

    // O registro aceitar a ficha nao basta: o servidor comum rejeita um
    // modelo incompleto ao montar. Exercite o registrar real, sem banco,
    // Bling ou servidor HTTP.
    const rotas = [];
    const router = Object.fromEntries(['get', 'post', 'put', 'delete'].map(verbo =>
      [verbo, (rota, ...handlers) => rotas.push({ verbo, rota, handlers })]));
    const requerLogin = (req, res, next) => next();
    let erroCiclo = null;
    try {
      require('../lib/defeitos-ciclo')(router, {
        supabase: null, requerLogin,
        DEPOSITO_GERAL: e.fiscal.depositoGeral(),
        modelo: { ...e.defeitos, tabelas: e.tabelas },
      });
    } catch (err) { erroCiclo = err; }
    ok(!erroCiclo && rotas.length === 16
      && rotas.every(r => r.rota.startsWith('/api/defeitos/') && r.handlers[0] === requerLogin),
    '⚠️ e monta as 16 rotas autenticadas do servidor unico'
      + (erroCiclo ? ': ' + erroCiclo.message : ''));

    const c = reg.conferirEmpresa('aurora');
    ok(c.pronta === false && c.fiscalSemValor.length === 3, '  `conferirEmpresa` a reconhece (pronta: false) e aponta os 3 campos fiscais que faltam');
    ok(c.avisos.length === 3 && c.avisos.every((a) => /arquivo da marca nao existe/.test(a)), '  e avisa so dos arquivos do logo, que faltam subir');
    ok(!reg.empresasAtivasNoDevolucoes().some((x) => x.chave === 'aurora'),
       '⚠️ e ela NAO monta — a declaracao sozinha nao liga empresa');
  } finally { copia.apagar(); }
}

console.log('');
console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
process.exit(falhas ? 1 : 0);
