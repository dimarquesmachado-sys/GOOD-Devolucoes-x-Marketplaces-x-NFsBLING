'use strict';
/* ============================================================
 * scripts/nova-empresa.js
 * ------------------------------------------------------------
 * GERA a ficha de uma empresa nova — em vez de escrever à mão.
 *
 * ⚠️ POR QUE ISTO EXISTE
 *
 * Uma auditoria perguntou se "amanhã dá para plugar um CNPJ novo só
 * preenchendo credenciais". A resposta é NÃO: a lista de empresas é código.
 * Para entrar, um CNPJ precisa de ficha em `lib/empresas.js`, entrada no
 * `contrato-empresas.json`, tabelas no Supabase e as envs.
 *
 * Isso é uma ESCOLHA, não esquecimento: ficha em código passa pelos testes de
 * paridade e pela revisão. Mas escrever tudo à mão convida ao erro que já nos
 * custou caro — prefixo divergindo entre o contrato e o registro, e ninguém
 * vendo até o dia de ligar.
 *
 * 📌 Então o script gera as TRÊS peças a partir de 3 respostas, todas no
 * mesmo formato das empresas que já rodam. Você revisa, cola e abre o PR.
 *
 * COMO USAR
 *
 *   node scripts/nova-empresa.js <chave> "<Nome da Empresa>" [sufixoDados]
 *
 *   node scripts/nova-empresa.js aurora "Aurora Comercio"
 *   node scripts/nova-empresa.js aurora "Aurora Comercio" aur
 *
 * O `sufixoDados` é opcional: é o que vai na coluna `empresa` do banco e no
 * fim do nome das tabelas. Sem ele, usa a própria chave.
 *
 * ⚠️ O QUE ELE NÃO FAZ, DE PROPÓSITO
 *
 * Não escreve nos arquivos. Não inventa id fiscal (número fiscal errado é
 * pior que ausente — ver `docs/ESTADO-MULTILOJA.md`). Não ativa a empresa.
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { ENVS_OBRIGATORIAS } = require('../lib/empresas.js');

const VALIDA_CHAVE = /^[a-z][a-z0-9]{2,14}$/;

// ⚠️ a trava do banco (sql/provisionar-empresa.sql) recusa estes dois sufixos
// mesmo fora do contrato — a GOOD usa sufixo VAZIO, entao `_good` nunca
// aparece numa ficha, mas a funcao do banco recusa do mesmo jeito.
const SUFIXOS_RESERVADOS_SQL = ['_amb', '_good'];

function gerar(chave, nome, sufixoDados) {
  const erros = [];
  if (!VALIDA_CHAVE.test(String(chave || ''))) {
    erros.push(`chave "${chave}" fora do formato: minúsculas, começa por letra, 3 a 15 caracteres`);
  }
  if (!String(nome || '').trim()) erros.push('falta o nome da empresa');

  const suf = String(sufixoDados || chave || '').trim().toLowerCase();
  if (suf && !/^[a-z0-9]{2,12}$/.test(suf)) {
    erros.push(`sufixo de dados "${suf}" fora do formato: minúsculas/dígitos, 2 a 12`);
  }

  const sufixoTabelas = suf ? `_${suf}` : '';

  // b529 - AUDITORIA (Codex, b520): o gerador aceitava uma chave que JA EXISTE se viesse com outro sufixo
  // (gerar('girassol', ..., 'sufteste') saia ok) — a ficha nova sobrescreveria a identidade da empresa de verdade
  // (rota, sessao, tokens). Chave existente no contrato OU no registro de empresas = recusa.
  if (VALIDA_CHAVE.test(String(chave || ''))) {
    let jaExiste = false;
    // 18/12/2026 (auditoria do Codex, A329) — conferia so a CHAVE das empresas: `amb`, `gimpo` e `gira` (apelidos da AMB,
    // da GOOD e da Girassol) passavam como empresa nova, com ficha e SQL prontos — e o Mover-Pedidos, que le o MESMO
    // contrato espelhado, recusa o arquivo inteiro no boot ("o alias aponta pra duas empresas"). Agora todo nome que o
    // contrato ja usa fica reservado: id, apelidos e a rota (`slug_http` sem a barra), em minusculas.
    try {
      const contrato = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contrato-empresas.json'), 'utf8'));
      const reservados = new Set();
      for (const [k, e] of Object.entries((contrato && contrato.empresas) || {})) {
        reservados.add(String(k).toLowerCase().trim());
        if (e && e.id_canonico) reservados.add(String(e.id_canonico).toLowerCase().trim());
        for (const a of (e && Array.isArray(e.aliases) ? e.aliases : [])) reservados.add(String(a).toLowerCase().trim());
        if (e && e.slug_http) reservados.add(String(e.slug_http).toLowerCase().trim().replace(/^\/+/, ''));
      }
      if (reservados.has(String(chave).toLowerCase().trim())) jaExiste = true;
    } catch (e) { /* sem o contrato, confere o registro abaixo */ }
    try {
      const reg = require('../lib/empresas');
      if (typeof reg.obterEmpresa === 'function' && reg.obterEmpresa(chave)) jaExiste = true;
    } catch (e) { /* registro indisponivel: o contrato ja decidiu acima */ }
    if (jaExiste) erros.push(`a chave "${chave}" JA EXISTE (contrato/registro de empresas) — empresa nova precisa de chave nova`);
  }

  // ⚠️ (Codex, P1) — um sufixo que ja pertence a outra empresa nao dispara
  // erro nenhum na hora de provisionar (a rotina e idempotente: so avisa que
  // a tabela "ja existe"), e `conferirEmpresa` nao confere colisao. Ativar
  // essa ficha leria/gravaria dado da empresa dona de verdade.
  if (suf && /^[a-z0-9]{2,12}$/.test(suf)) {
    let contratoAtual = { empresas: {} };
    try {
      contratoAtual = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'contrato-empresas.json'), 'utf8')
      );
    } catch (err) { /* sem o contrato pra ler, so a trava do SQL protege */ }

    const usados = new Set(SUFIXOS_RESERVADOS_SQL);
    for (const e of Object.values(contratoAtual.empresas || {})) {
      if (e && e.sufixo_tabelas) usados.add(e.sufixo_tabelas);
    }
    if (usados.has(sufixoTabelas)) {
      erros.push(`sufixo de dados "${suf}" ja pertence a outra empresa (tabelas ${sufixoTabelas}*) — escolha outro`);
    }
  }

  if (erros.length) return { ok: false, erros };

  const PREF = chave.toUpperCase() + '_';
  // ⚠️ (Codex, P2) — nome com aspa ou quebra de linha quebraria a sintaxe se
  // fosse interpolado dentro de aspas simples (`nome: 'D'Ávila'`). Serializado
  // como literal JS, qualquer nome cola sem erro.
  const nomeLiteral = JSON.stringify(nome);

  const ficha = `    ${chave}: {
      chave: '${chave}',
      // ⚠️ o valor da coluna \`empresa\` no banco e o sufixo das tabelas.
      chaveDados: '${suf}',
      nome: ${nomeLiteral},
      prefixoEnv: '${PREF}',
      prefixoFiscal: '${PREF}',
      prefixoRota: '/${chave}',
      tabelas: {
        devolucoes: 'devolucoes_${suf}',
        espreitaNotas: 'espreita_notas_${suf}',
        recados: 'recados_${suf}',
        pecasRetiradas: 'pecas_retiradas_${suf}',
        skuDepara: 'sku_depara_${suf}',
        tags: 'tags_${suf}',
        devolucaoTags: 'devolucao_tags_${suf}',
      },
      // O provisionador cria o schema da fabrica (AMB/Girassol).
      // O servidor comum exige este modelo explicito, sem herdar o da GOOD.
      defeitos: {
        colunaData: 'criado_em',
        ativos: 'tipo.eq.defeito_estoque,status.eq.problema',
        exclusao: 'tipo',
        tipoRestauradoPadrao: 'defeito_estoque',
        statusDecisaoFallback: null,
      },
      fiscal: {
        // ⚠️ TODOS sem padrão: esta empresa declara os SEUS nas envs
        // \`${PREF}*\`, ou não tem. Inventar um id aqui emitiria NF com número
        // errado — e número errado é pior que número ausente.
        idEmpresaControl:      () => fis(EMPRESAS.${chave}, 'ID_EMPRESA_CONTROL', ''),
        depositoGeral:         () => fis(EMPRESAS.${chave}, 'DEPOSITO_GERAL', ''),
        naturezaDevolucao:     () => fis(EMPRESAS.${chave}, 'ID_NATUREZA_DEVOLUCAO_ENTRADA', ''),
        naturezasDevolucaoIds: () => fis(EMPRESAS.${chave}, 'NATUREZAS_DEVOLUCAO_IDS', ''),
        nfEntradaTipo:         () => fis(EMPRESAS.${chave}, 'NF_ENTRADA_TIPO', '0'),
      },
      // ⚠️ AS CORES DA EMPRESA (topo, botoes, cards). Sem \`tema\`, a triagem e o painel saem com as cores da AMB.
      // Troque pelos tons da marca (mesmo formato da Girassol: texto sobre a marca com contraste de leitura).
      tema: {
        marca: '#2f6fb3', marcaClaro: '#5a92cc', sobreMarca: '#ffffff', marcaTexto: '#1f4f82', marcaTexto2: '#2f6fb3',
        escuro: '#14243a', fundo: '#f4f8fc', borda: '#d6e3f1', texto: '#14243a', apagado: '#6b7c90', themeColor: '#14243a',
      },
      // ⚠️ LOGO E ICONE (triagem, aba do navegador, atalho do celular). Suba os arquivos em
      // amb-devolucoes/public-AMB/marcas/${chave}/ — sem eles a tela mostra o logo da AMB.
      marca: {
        logo: 'marcas/${chave}/icone-192.png',
        icone: 'marcas/${chave}/icone-192.png',
        iconeToque: 'marcas/${chave}/apple-touch-icon.png',
      },
    },`;

  // ⚠️ (Codex, P1) — o teste de contrato (`test/contrato-empresas.test.js`)
  // itera `e.aliases` e `e.dono_hoje` de TODA empresa do arquivo, e confere
  // `sufixo_tabelas` (nao `chave_dados`). Uma ficha sem esses campos derrubava
  // `node verifica.js` pra qualquer empresa gerada — nao era so incompleta,
  // quebrava o teste com TypeError.
  //
  // `capacidades`/`conta_marketplace`/`dono_alvo` abaixo saem com a linha de
  // base COMUM as 3 empresas que ja rodam (fiscal/checkout/ml/ml-full/shopee/
  // magalu, contas propria/propria/propria/compartilhada) — confira contra o
  // Bling desta empresa antes de ativar; tiktok/madeira-madeira/expedicao
  // variam por empresa e ficam de fora ate confirmar.
  const contratoEmpresa = {
    id_canonico: chave,
    nome,
    aliases: [chave],
    slug_http: `/${chave}`,
    prefixo_env: PREF,
    prefixo_env_historico: { devolucoes: PREF, 'mover-pedidos': PREF },
    prefixo_fiscal: PREF,
    sufixo_tabelas: sufixoTabelas,
    conta_marketplace: {
      bling: 'propria', ml: 'propria', shopee: 'propria',
      magalu: 'compartilhada', tiktok: 'nao_se_aplica',
    },
    dono_hoje: {
      _nota: 'so bling/ml: e o que este repo MEDE (lib/bling.js e lib/ml.js renovam qualquer empresa configurada aqui). magalu/bling_nfe/tiktok so tem dono quando o Mover-Pedidos plugar esta empresa.',
      bling: ['devolucoes'],
      ml: ['devolucoes'],
    },
    dono_alvo: {
      bling: 'mover-pedidos', ml: 'mover-pedidos',
      magalu: 'mover-pedidos', bling_nfe: 'mover-pedidos',
    },
    capacidades: ['fiscal', 'checkout', 'ml', 'ml-full', 'shopee', 'magalu'],
    // 18/12/2026 (auditoria do Codex, A328, P1) — desligada nos DOIS servicos. O contrato e espelhado byte a byte no
    // Mover-Pedidos, e la, sem a lista EMPRESAS no Render, a selecao padrao pegava toda empresa do contrato: a ficha nova,
    // ainda sem o canal do ML no Bling (<PREFIXO>ME_LOJA_IDS), fazia a montagem fiscal lancar erro e o Mover nao subia —
    // cadastrar um CNPJ parava as tres empresas. Com o `false` do Mover, ele sobe sem ela (e diz no log); ligar la e o
    // passo do embarque de la (docs/embarque-empresa-nova.md do Mover), depois do canal.
    ativa_em: { devolucoes: false, 'mover-pedidos': false },
  };
  const contrato = JSON.stringify({ [chave]: contratoEmpresa }, null, 2);

  // ⚠️ (Codex, P2) — a lista vinha duplicada aqui e em `lib/empresas.js`
  // (`ENVS_OBRIGATORIAS`); foi assim que o `ADMIN_USER` saiu de uma sem sair
  // da outra. Lendo do registro, as duas nunca mais divergem.
  const envs = ENVS_OBRIGATORIAS.map((e) => PREF + e);

  // b801 (V-17, ensaio de CNPJ novo, 22/11) — OS CANAIS. A lista acima e o minimo pra empresa montar (Bling + ML + gente).
  // No ensaio, o que faltava pra cada canal so aparecia DEPOIS, um por vez, na tela de conectar e na sonda. Aqui vai
  // tudo de uma vez — com os nomes que o servidor le de verdade (test/empresa-nova-de-ponta-a-ponta confere no /config).
  const canais = [
    { nome: 'Magalu',
      envs: [PREF + 'MAGALU_CLIENT_ID', PREF + 'MAGALU_CLIENT_SECRET', PREF + 'MAGALU_TENANT_ID'],
      nota: 'client PROPRIO desta empresa (cria-se pela CLI `idm`, logado na conta Magalu DELA) — nunca o de outra. '
        + 'O tenant so da pra pegar depois de conectar: a tela de "Magalu conectado" ensina onde.' },
    { nome: 'Shopee',
      envs: [PREF + 'SHOPEE_LOJA_KEY'],
      nota: `so se a loja no servico da Shopee tiver outro nome que nao "${suf}" (o padrao e a chave de dados). `
        + 'SHOPEE_PROXY_URL e SHOPEE_PROXY_KEY ja existem, sem prefixo, e valem pra todas; a loja tem que estar autorizada la.' },
    { nome: 'E-mail',
      envs: [PREF + 'EMAIL_HOST', PREF + 'EMAIL_PORT', PREF + 'EMAIL_USER', PREF + 'EMAIL_PASS', PREF + 'EMAIL_PARA'],
      nota: 'aviso de problema por e-mail. Sem elas a triagem funciona igual, so nao avisa (PORT e PARA sao opcionais). '
        + 'O servidor nunca usa a conta de e-mail de outra empresa.' },
  ];

  return { ok: true, chave, nome, suf, PREF, ficha, contrato, envs, canais };
}

module.exports = { gerar, VALIDA_CHAVE };

/* ── linha de comando ──────────────────────────────────────── */
if (require.main === module) {
  const [chave, nome, suf] = process.argv.slice(2);
  if (!chave || !nome) {
    console.log('uso: node scripts/nova-empresa.js <chave> "<Nome>" [sufixoDados]');
    process.exit(1);
  }
  const r = gerar(chave, nome, suf);
  if (!r.ok) {
    console.log('❌ não dá para gerar:');
    for (const e of r.erros) console.log('   ' + e);
    process.exit(1);
  }

  console.log('');
  console.log('════ 1. a ficha — cole em `lib/empresas.js`, dentro de EMPRESAS ════');
  console.log('');
  console.log(r.ficha);
  console.log('');
  console.log('════ 2. o contrato — acrescente em `contrato-empresas.json` ════');
  console.log('');
  console.log(r.contrato);
  console.log('');
  console.log('════ 3. as tabelas no Supabase ════');
  console.log('');
  console.log('   ⚠️ A rotina instalada no seu banco pode ser ANTIGA (de 5 ou de 7 tabelas).');
  console.log('   Cole `sql/provisionar-empresa.sql` no SQL Editor ANTES de provisionar —');
  console.log('   hoje sao 9: o ciclo de defeitos precisa de 2 e o relatorio (etiquetas) de mais 2.');
  console.log('');
  console.log(`   select provisionar_empresa('_${r.suf}');`);
  console.log('');
  console.log('════ 3b. logo e cores ════');
  console.log('');
  console.log('   Suba o logo/icone da empresa em amb-devolucoes/public-AMB/marcas/' + chave + '/');
  console.log('   (icone-192.png 192x192 e apple-touch-icon.png 180x180) e ajuste as cores do `tema` na ficha.');
  console.log('   Sem isso a triagem e o painel saem com o logo e as cores da AMB.');
  console.log('');
  console.log('════ 4. as envs no Render ════');
  console.log('');
  for (const e of r.envs) console.log('   ' + e);
  console.log('');
  console.log('   ⚠️ O `' + r.PREF + 'SESSION_SECRET` DERRUBA O BOOT se faltar — é de');
  console.log('   propósito. Sem ele a sessão cairia no ADMIN_KEY, compartilhado.');
  console.log('   Mínimo de 16 caracteres.');
  console.log('');
  console.log('   📌 Supabase: NÃO precisa de par próprio — o `SUPABASE_URL`/`KEY`');
  console.log('   globais servem, e é assim que a AMB roda.');
  console.log('');
  console.log('════ 5. os 3 ids fiscais, do Bling DESTA empresa ════');
  console.log('');
  console.log(`   ${r.PREF}ID_EMPRESA_CONTROL`);
  console.log(`   ${r.PREF}DEPOSITO_GERAL`);
  console.log(`   ${r.PREF}NATUREZAS_DEVOLUCAO_IDS`);
  console.log('');
  console.log('   ⚠️ Sem padrão de propósito. Emitir com o id de outra empresa é');
  console.log('   NF errada no CNPJ errado.');
  console.log('');
  console.log('════ 6. os canais — cada um liga quando a credencial dele chega ════');
  console.log('');
  for (const c of r.canais) {
    console.log('   ' + c.nome + ':');
    for (const e of c.envs) console.log('      ' + e);
    console.log('      (' + c.nota + ')');
    console.log('');
  }
  console.log('   📌 Token NÃO se digita — nem os dois `*_REFRESH_TOKEN` da lista 4. Os tokens do Bling, do ML e');
  console.log(`   do Magalu nascem em /${r.chave}/conectar (com a ADMIN_KEY): clique e autorize logado na conta`);
  console.log('   DESTA empresa. A tela de volta diz "Token gravado no Render: sim" — se disser NAO, o token');
  console.log('   vale só até o próximo reinício.');
  console.log('');
  console.log('════ 7. o que é do OUTRO serviço (Mover-Pedidos) ════');
  console.log('');
  console.log('   - o `contrato-empresas.json` é espelhado byte a byte lá: PR gêmeo, e o DAQUI entra primeiro;');
  console.log('   - a ficha chega lá DESLIGADA (`ativa_em["mover-pedidos"]: false`): o Mover sobe sem ela. Ligar lá é virar');
  console.log(`     pra true DEPOIS de \`${r.PREF}ME_LOJA_IDS\` (o canal do ML no Bling dela) — sem o canal, a montagem recusa;`);
  console.log(`   - o painel do checkout dela (\`${r.chave}-checkout-offline\`, ou o nome que tiver — declare em`);
  console.log('     `pastaCheckout` na ficha): o código de barras do "produto errado" pergunta lá;');
  console.log('   - a loja no TikTok (`TIKTOK_LOJAS` + `/tiktok/painel` de lá), se a empresa vender no TikTok;');
  console.log('   - a extensão (Toolbox): uma entrada em `toolbox-extensao/tb-empresas.js`.');
  console.log('');
  console.log('════ e por último ════');
  console.log('');
  console.log(`   node -e "console.log(require('./lib/empresas').conferirEmpresa('${r.chave}'))"`);
  console.log('');
  console.log('   Quando disser `pronta: true`, aí sim vire `ativa_em.devolucoes`');
  console.log('   para true. A ativação é o ÚLTIMO passo — nunca o primeiro.');
  console.log('');
  console.log(`   Depois de ativar e conectar: a sonda (/api/admin/sonda-empresa/${r.chave}, sessão de admin ou`);
  console.log('   ADMIN_KEY) diz o que ainda falta, sem gravar nada. O checklist com a PROVA de cada linha,');
  console.log('   até o primeiro pacote de verdade, é o de docs/PLUGAR-EMPRESA-NOVA.md.');
  console.log('');
}
