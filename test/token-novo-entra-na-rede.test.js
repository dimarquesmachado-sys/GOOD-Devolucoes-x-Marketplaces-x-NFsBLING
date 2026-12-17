// Roda com: node test/token-novo-entra-na-rede.test.js
//
// 17/12/2026 - O TOKEN QUE NASCE DEPOIS DO BOOT TAMBEM NAO SAI. A rede da saida (lib/saida-sem-segredo.js) cobre o valor
// das variaveis com nome de segredo — mas aqui o token de Bling/ML/Magalu e RENOVADO em memoria (o ambiente fica com o
// valor do boot) ou LIDO do dono, o Mover (nunca passa pelo ambiente). Sem os dois avisos abaixo a rede so conheceria o
// token velho. O dono: "Jamais pode entregar a admin key ou outras senhas."
//   1. lib/render-tokens.js: todo token gravado no Render entra na rede (e o que nao e segredo, nao);
//   2. lib/token-leitor.js: todo token lido do dono entra na rede.
'use strict';

const http = require('http');

delete process.env.RENDER_API_KEY; delete process.env.RENDER_API_KEY_v2;
delete process.env.RENDER_SERVICE_ID; delete process.env.RENDER_SERVICE_ID_v2;

const rede = require('../lib/saida-sem-segredo');

let falhas = 0;
const ok = (c, o) => { if (!c) falhas++; console.log((c ? 'ok  ' : 'FALHA ') + o); };
// sai = aparece na RESPOSTA ou no LOG (os dois modos da rede); nao sai = coberto nos dois
const _texto = (valor) => '{"x":"' + valor + '"} e solto: ' + valor;
const sai = (valor) => rede.mascararTexto(_texto(valor), 'resposta').indexOf(valor) >= 0 || rede.mascararTexto(_texto(valor)).indexOf(valor) >= 0;
const saiNosDois = (valor) => rede.mascararTexto(_texto(valor), 'resposta').indexOf(valor) >= 0 && rede.mascararTexto(_texto(valor)).indexOf(valor) >= 0;

(async () => {
  // ── 1) o token renovado, gravado no Render ────────────────────────
  {
    const { atualizarTokensNoRender } = require('../lib/render-tokens');
    const ACESSO = 'APP_USR-renovado-agora-5521887', REFRESH = 'TG-renovado-agora-99127734', USUARIO = 'usuario-do-ml-123456789';
    ok(saiNosDois(ACESSO) && saiNosDois(REFRESH), 'antes de gravar, a rede nao conhece o token novo (controle)');
    const gravou = await atualizarTokensNoRender([
      { key: 'GOOD_ML_ACCESS_TOKEN', value: ACESSO },
      { key: 'GOOD_ML_REFRESH_TOKEN', value: REFRESH },
      { key: 'GOOD_ML_USER_ID', value: USUARIO },
    ]);
    ok(gravou === false, 'sem a chave do Render a gravacao nao acontece (devolve false, como sempre)');
    ok(!sai(ACESSO), '  e mesmo assim o access renovado ja nao sai');
    ok(!sai(REFRESH), '  nem o refresh renovado');
    ok(saiNosDois(USUARIO), '  o que nao e segredo (o id do usuario) continua saindo — a rede nao troca dado legitimo');

    // a lista que chega como FUNCAO (a migracao de envs) e lida na vez dela — e entra do mesmo jeito
    const OUTRO = 'bling-acesso-da-vez-77abc123';
    await atualizarTokensNoRender(() => [{ key: 'AMB_BLING_ACCESS_TOKEN', value: OUTRO }]);
    ok(!sai(OUTRO), 'a lista entregue como funcao tambem entra na rede');
  }

  // ── 2) o token lido do dono (o Mover) ─────────────────────────────
  {
    const LIDO = 'APP_USR-lido-do-dono-8472661';
    const servidor = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access: LIDO, expira_em: null, versao: 1 }));
    });
    await new Promise((r) => servidor.listen(0, r));
    process.env.MOVER_PEDIDOS_URL = 'http://127.0.0.1:' + servidor.address().port;
    process.env.ADMIN_TOKEN_LEITURA_KEY = 'chave-de-teste';
    const tl = require('../lib/token-leitor');
    ok(saiNosDois(LIDO), 'antes de ler, a rede nao conhece o token do dono (controle)');
    const t = await tl.lerToken('girassol', 'ml');
    ok(t === LIDO, 'o leitor devolve o token do dono, inteiro, pra quem vai usar');
    ok(!sai(LIDO), '  e ele ja nao sai em resposta nem em log');
    await new Promise((r) => servidor.close(r));
  }

  console.log('');
  console.log(falhas === 0 ? '=== TODOS OS CASOS PASSARAM' : '=== ' + falhas + ' FALHA(S)');
  process.exit(falhas ? 1 : 0);
})();
