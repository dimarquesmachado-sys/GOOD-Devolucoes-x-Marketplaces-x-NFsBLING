'use strict';
/* 27/12/2026 — A SENHA DE CADA PESSOA NUM LUGAR SÓ (variável EQUIPE_SENHAS = "Diego:senha,Lucas:senha").
   O dono, trocando as senhas que tinham vazado num repositório antigo: "tem vários lugares q usam a mm senha, pq o WMS, o devoluções, o
   checkout, tudo usa uma senha…" … "não tem como já melhorar". Eram umas 18 listas nome:senha pra acertar à mão; esquecida uma, a senha
   vazada continuava abrindo aquela porta.
   Quando o serviço sobe, ANTES de qualquer tela ler a lista dela, a senha que está aqui entra no lugar da que está escrita em cada lista
   (…OPERADORES, …USUARIOS, …USERS). A antiga deixa de valer em todas.

   ⚠️ SÓ TROCA SENHA — NUNCA DÁ ACESSO. O dono: "muito cuidado com as permissões, essa é a parte mais importante, pra não dar permissões
   erradas pros funcionários. Admin acessa tudo, funcionários são limitados". Então:
     · quem não está numa lista continua fora dela (o nome daqui não entra em lista nenhuma);
     · quem está sem senha numa lista (não entra ali) continua sem;
     · o perfil (":admin", ":func") e a ORDEM da lista ficam como estão — em algumas telas o primeiro da lista é o admin;
     · dois nomes que só mudam na maiúscula ("Lucas" e "lucas") na mesma lista podem ser duas pessoas, com acessos diferentes: a troca não
       mexe em nenhuma das duas ali, e o log avisa em qual lista (Codex, Devoluções #746);
     · aqui não se escreve perfil: a entrada com mais de um dois-pontos é recusada inteira, e a senha de antes fica.
   A entrada que não dá pra entender (sem senha, nome repetido, dois-pontos ou ponto-e-vírgula na senha) não muda nada, e o log diz de quem é
   — só o nome, nunca a senha. Sem a variável, tudo segue como sempre.
   O mesmo arquivo mora no Mover, no Devoluções e na Expedição (três serviços, três repositórios): mudou num, muda nos três. */
const NOME_ENV = 'EQUIPE_SENHAS';
const RE_LISTA = /(?:^|_)(?:USERS|USUARIOS|OPERADORES)(?:_[A-Z0-9]+)?$/;
const PERFIS = ['admin', 'func', 'funcionario'];
const chave = (nome) => String(nome || '').trim().toLowerCase();

/* o texto da variável → { senhas: Map(nome em minúsculas → senha), recusados: [nomes em minúsculas; '' = pedaço sem nome] } */
function lerEquipe(texto) {
  const senhas = new Map(), recusados = [], vistos = new Set();
  let anterior = null;
  for (const par of String(texto == null ? '' : texto).split(',')) {
    if (!par.trim()) continue;
    const partes = par.split(':'), nome = partes[0].trim(), k = chave(nome), senha = (partes[1] || '').trim();
    /* o pedaço sem dois-pontos é, quase sempre, o resto de uma senha com vírgula: a pessoa de antes ficaria com meia senha — recusada também */
    if (!k || partes.length < 2) { if (anterior) { senhas.delete(anterior); recusados.push(anterior); } recusados.push(''); continue; }
    anterior = k;
    if (vistos.has(k)) { senhas.delete(k); recusados.push(k); continue; }
    vistos.add(k);
    if (partes.length !== 2 || !senha || senha.includes(';')) { recusados.push(k); continue; }
    senhas.set(k, senha);
  }
  return { senhas, recusados };
}

/* uma lista com as senhas trocadas; `trocou(nome)` é avisado de cada uma, e `emDuvida(nome)` das que ficaram como estavam por serem dois nomes. O que não é de quem está em `senhas` sai igual, letra por letra */
function trocarNaLista(nomeEnv, texto, senhas, trocou, emDuvida) {
  const separa = /^FRAGIL_/.test(nomeEnv) ? /([,;])/ : /(,)/;   /* (só o Frágil aceita ; entre uma pessoa e outra) */
  const pares = String(texto).split(separa), escritos = new Map();   /* nome em minúsculas → as grafias dele nesta lista */
  pares.forEach((par, i) => { const c = par.indexOf(':'); if (i % 2 || c < 0) return; const n = par.slice(0, c).trim(), k = chave(n); escritos.set(k, (escritos.get(k) || new Set()).add(n)); });
  return pares.map((par, i) => {
    if (i % 2) return par;   /* o separador */
    const corte = par.indexOf(':');
    if (corte < 0) return par;
    const k = chave(par.slice(0, corte)), nova = senhas.get(k), resto = par.slice(corte + 1);
    if (nova === undefined) return par;
    if (escritos.get(k).size > 1) { if (emDuvida) emDuvida(k); return par; }
    /* a senha de hoje, lida como o LOGIN daquela lista lê: no checkout (…OPERADORES) e no Frágil é tudo depois do nome; nas outras
       (…_USUARIOS e …USERS) é só até o próximo dois-pontos — "Ana::admin" não entra lá, e tem que continuar não entrando (Codex, Expedição #89).
       O Devoluções da AMB e o da Girassol leriam ali a senha ":admin": na dúvida entre as duas leituras, não troca — nunca abre porta nova.
       O perfil depois da senha só existe nas …_USUARIOS */
    const senhaInteira = /(?:^|_)OPERADORES/.test(nomeEnv) || /^FRAGIL_/.test(nomeEnv), comPerfil = !senhaInteira && /_USUARIOS$/.test(nomeEnv);
    const partes = resto.split(':'), atual = (senhaInteira ? resto : partes[0]).trim();
    if (!atual) return par;   /* sem senha = não entra aqui: continua não entrando */
    const perfil = comPerfil && PERFIS.includes((partes[1] || '').trim().toLowerCase()) ? ':' + partes[1].trim() : '';
    if (trocou) trocou(k);
    return par.slice(0, corte) + ':' + nova + perfil;
  }).join('');
}

/* troca nas variáveis do processo. Chamar UMA vez, no começo do arquivo que sobe o serviço */
function aplicar(env, log) {
  const E = env || process.env, diz = log || console;
  const { senhas, recusados } = lerEquipe(E[NOME_ENV]);
  const listas = {}, duvidas = new Set(), achados = new Set(), conhecidos = new Set();
  if (senhas.size || recusados.length) {
    for (const nome of Object.keys(E)) {
      if (!RE_LISTA.test(nome) || !E[nome]) continue;
      for (const par of String(E[nome]).split(/[,;]/)) if (par.includes(':')) conhecidos.add(chave(par.split(':')[0]));
      let n = 0;
      const novo = trocarNaLista(nome, E[nome], senhas, (k) => { n++; achados.add(k); }, (k) => { achados.add(k); duvidas.add(k + ' em ' + nome); });
      if (n) { E[nome] = novo; listas[nome] = n; }
    }
  }
  const semLista = [...senhas.keys()].filter((k) => !achados.has(k));
  /* no log só vai nome que JÁ é de alguém de uma lista: o "nome" que ninguém conhece pode ser um pedaço de senha digitada errado */
  const dizer = (ks) => [...new Set(ks.map((k) => (conhecidos.has(k) ? k : '(um nome que não está em lista nenhuma)')))].join(', ');
  if (senhas.size) diz.log('[senhas] ' + NOME_ENV + ': ' + senhas.size + ' pessoa(s), valendo em ' + Object.keys(listas).length + ' lista(s): ' + Object.keys(listas).join(', '));
  if (semLista.length) diz.warn('[senhas] ' + NOME_ENV + ': não está(ão) em nenhuma lista deste serviço, então não entra(m) aqui: ' + dizer(semLista));
  if (duvidas.size) diz.warn('[senhas] ⚠️ ' + NOME_ENV + ': o mesmo nome aparece escrito de dois jeitos (maiúscula e minúscula), pode ser duas pessoas — a senha de antes continua valendo: ' + [...duvidas].join(', '));
  if (recusados.length) diz.warn('[senhas] ⚠️ ' + NOME_ENV + ': não entendi, e a senha de antes continua valendo — ' + dizer(recusados) + ' (o formato é Nome:senha, sem vírgula, dois-pontos nem ponto-e-vírgula na senha, e cada nome uma vez só)');
  return { listas, semLista, recusados, duvidas: [...duvidas] };
}

module.exports = { aplicar, lerEquipe, trocarNaLista, NOME_ENV, RE_LISTA };
