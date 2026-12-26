// ════════════════════════════════════════════════════════════════════════
//  amb-devolucoes · lib/compat  (AMB Devol. b133)
//  LEVA 1a do porte GOOD → AMB.
//
//  A tela de bipe da GOOD (index.html + 10 modulos JS) chama 18 endpoints.
//  A maioria a AMB JA TEM, so com outro nome — esses eu aponto no proprio
//  front quando portar os JS (leva 2), pra nao duplicar logica de backend.
//
//  Aqui ficam SO as rotas que a AMB nao tem de jeito nenhum:
//    GET  /api/produtos/buscar?q=          busca produto p/ o modal de defeito
//    GET  /api/produto/ean-por-sku/:sku    EAN unificado (vem em 6 campos no Bling)
//    POST /api/triagem/upload-foto         fotos de evidencia -> Supabase Storage
//    GET  /api/triagem/status/:id          ja foi triado? (por order/tracking/NF)
//  b56 — e os NOMES DE ROTA da GOOD, pra os 10 modulos JS dela entrarem
//  SEM EDICAO (o front so ganha um prefixo /amb):
//    POST /api/triagem/aprovar | problema | divergente | consertado
//    GET  /api/defeitos/por-sku      POST /api/defeitos/adicionar
//    GET  /api/devolucao/identificar/:codigo      GET /health
//    POST /api/recado/:id/ciente
//  Deu certo porque o registrarTriagem da AMB aceita os MESMOS nomes de
//  campo que a GOOD manda (shipment_id, nf_chave, buyer_nome, pack_id...).
//
//  NAO entra aqui a fila de impressao (/api/etiqueta/fila): a AMB nao tem
//  essa rota de verdade — so o nome na lista. E uma frente propria
//  (etiqueta.js + qz-tray), fica pra leva 3.
//
//  Montado pelo app-AMB.js com montar(router, deps).
// ════════════════════════════════════════════════════════════════════════
// ⚠️ b364 - VIRA FABRICA: caches de imagem, SKU, formato e kit — FOTO TROCADA.
//
// Era instancia unica do processo. Mesma tecnica dos anteriores: envolvo
// SEM REINDENTAR, pra o diff ficar legivel.
//
// ⚠️ As envs com prefixo passam a vir da empresa, com `AMB_` de padrao —
// a AMB le exatamente as mesmas de hoje.
function criar(cfgEmpresa) {
  const { PREFIXO_SEM_EMPRESA } = require('../../lib/empresas');   // b662 - nunca ler as envs da AMB por fallback
  const { exigirFotosValidas, nomeDePastaSeguro } = require('../../lib/fotos-referencia');   // b706 (P1-01) - so grava foto que veio do upload deste servidor
  const { SEM_EMPRESA } = require('../../lib/empresas');   // b710 - pasta das fotos sem chave de empresa
  // ⚠️ b400 - a etiqueta do log diz QUAL EMPRESA.
  //
  // Era `[AMB/...]` fixo: o Render junta o log das duas no MESMO lugar,
  // e um erro da Girassol apareceria como AMB.
  //
  // 📌 CONST dentro da fábrica, nunca `let` no módulo — foi o erro que
  // cometi no b396: a 2ª empresa sobrescrevia a etiqueta da 1ª.
  const _TAG = String((cfgEmpresa && cfgEmpresa.PREFIXO_ENV) || PREFIXO_SEM_EMPRESA)
    .replace(/_$/, '');
const _PREFIXO = String((cfgEmpresa && cfgEmpresa.PREFIXO_ENV) || PREFIXO_SEM_EMPRESA);
// b710 (P1-09, Codex) - a pasta da foto nova no bucket e a CHAVE DA EMPRESA (`ambtotal/`, `girassol/`), nao mais `amb/` pras
// duas. As fotos antigas em `amb/` continuam sendo servidas: quem autoriza e o vinculo na tabela da empresa, nao o prefixo.
// Sem chave nao cai na AMB (licao do b661): vai pra pasta `sem-empresa/`, que denuncia a ficha incompleta em vez de misturar.
const PASTA_FOTOS = String((cfgEmpresa && cfgEmpresa.CHAVE_REGISTRO) || SEM_EMPRESA);
'use strict';

const crypto = require('crypto');
// ⚠️ b377 - O CLIENTE VEM DA EMPRESA, nao a instancia padrao.
//
// Era `require('./email-AMB')` sem `.criar()` — a instancia feita com o
// `config-AMB` fixo. A Girassol usaria o email DA AMBTOTAL.
//

// ⚠️ b377 - o cliente DESTA empresa, quando a config traz um.
//
// Fica no escopo do modulo (logo apos o require) de proposito: minha 1a
// versao punha dentro da fabrica, ANTES da declaracao do `emailAMBPadrao` —
// TDZ, que o `node --check` nao pega.
// ⚠️ b377 - SEM O CLIENTE DA EMPRESA, DERRUBA.
//
// Antes caia na instancia PADRAO do `email-AMB` (feita com o `config-AMB`
// fixo) — a empresa nova usaria o cliente DA AMBTOTAL sem nada avisar.
//
// 📌 Fallback pro valor de outra empresa nao e compatibilidade, e vazamento
// com cara de seguranca. Ja tirei 3 iguais hoje.
function emailAMBDa(cfg) {
  const c = cfg && cfg.clienteEmail;
  if (!c) {
    throw new Error('[compat-AMB.js] `clienteEmail` nao veio na config da empresa — '
      + 'sem ele eu usaria o cliente da AMBTotal.');
  }
  return c;
}

/**
 * b76 - FOTO DO PRODUTO no "Lançar produto com defeito".
 * A LISTAGEM do Bling nao traz imagem nenhuma — so o DETALHE traz, e em
 * lugares que variam (midia.imagens.externas[].link, internas[], anexos...).
 * Por isso: busca profunda no objeto do detalhe e cache por id, pra a
 * segunda busca do mesmo produto ser instantanea.
 */
// ⚠️ b347 - GAVETA DOS CACHES DE CATALOGO.
//
// Seis caches de produto: imagem, formato, SKU por id, componentes do kit.
// Compartilhados, a Girassol veria a FOTO e o SKU dos produtos da AMB — e
// foto trocada e o que o dono ja chamou de pior que foto ausente.
//
// 📌 O `detalheProximo` e o relogio do ritmo: compartilhado, uma empresa
// gastaria a vez da outra na fila do Bling.
// ⚠️ b355 - PASSO 3: fabrica do estado deste modulo.
//
// caches de imagem, SKU, formato e kit — foto trocada entre empresas.
//
// Mesma tecnica das fatias 1 e 2: a gaveta continua existindo com o
// mesmo nome, mas NASCE de uma funcao — entao o passo 3 cria uma por
// empresa em vez de uma por processo. Comportamento identico hoje.
function criarEstadoCatalogo() {
  return {
    cat: {
  imgCache: new Map(),
  imgSemFoto: new Map(),
  formato: new Map(),
  skuPorId: new Map(),
  compsPorKit: new Map(),
  detalheProximo: 0,
},
  };
}

// ⚠️ a instancia de hoje VEM da fabrica — sem duas fontes do mesmo estado
const _EST = criarEstadoCatalogo();
const CAT = _EST.cat;
// (CAT.imgCache -> CAT.imgCache — b347)
// (CAT.imgSemFoto -> CAT.imgSemFoto — b347)
// b174 - veredito de FORMATO por produto: 'S' simples · 'E' kit/composicao
// · 'V' pai de variacao. So guarda o que foi APURADO (listagem conclusiva
// ou detalhe), nunca um palpite — assim um erro do Bling nao vira verdade.
// (CAT.formato -> CAT.formato — b347)
// b175 (P2 do Codex) - o veredito EXPIRA. Sem isso, produto que virou kit
// depois continuaria passando como simples ate o servico reiniciar.
const FORMATO_TTL_MS = 6 * 60 * 60 * 1000;   // 6h
function FORMATO_CACHE_set(id, fmt) {
  if (id && fmt) CAT.formato.set(id, { fmt, ts: Date.now() });
}
function FORMATO_CACHE_get(id) {
  const reg = id ? CAT.formato.get(id) : null;
  if (!reg) return undefined;
  if (Date.now() - reg.ts > FORMATO_TTL_MS) { CAT.formato.delete(id); return undefined; }
  return reg.fmt;
}
// b175 (P2 do Codex) - ESPACAMENTO GLOBAL das consultas de detalhe. O
// cliente do Bling tem cota de ~3 req/s; com o intervalo preso dentro de
// cada busca, duas buscas simultaneas somavam o dobro do ritmo. Agora o
// intervalo e compartilhado pelo processo inteiro.
// b180 - COMPONENTES DO KIT: o Bling devolve a estrutura com o produto
// SO PELO ID (sem `codigo`), entao o mapeamento antigo — que exigia
// c.produto.codigo — saia VAZIO: a mensagem nao citava a composicao e a
// tela nao tinha o que oferecer pra explodir. Agora: extrator tolerante a
// onde a estrutura vem + resolucao do id -> SKU (com cache por id).
// b181 (review do Codex) - o cache de SKU EXPIRA (6h), igual ao de formato:
// SKU trocado no Bling nao pode ficar sendo oferecido pra sempre.
// (CAT.skuPorId -> CAT.skuPorId — b347)
const SKU_TTL_MS = 6 * 60 * 60 * 1000;
function skuCacheGet(id) {
  const reg = id ? CAT.skuPorId.get(id) : null;
  if (!reg) return null;
  if (Date.now() - reg.ts > SKU_TTL_MS) { CAT.skuPorId.delete(id); return null; }
  return reg;
}
function skuCacheSet(id, sku, nome, imagem) {
  if (id && sku) CAT.skuPorId.set(id, { sku, nome: nome || '', imagem: imagem || null, ts: Date.now() });
}
// b181 - teto de componentes e PRAZO total da resolucao. Sem prazo, um kit
// de 12 pecas com o Bling lento (30s por chamada) segurava o POST por
// minutos antes de o operador ver qualquer opcao.
// b182 - composicao JA RESOLVIDA por kit (evita refazer as consultas a
// cada busca). Mesmo TTL dos outros vereditos.
// (CAT.compsPorKit -> CAT.compsPorKit — b347)
function compsCacheGet(id) {
  const reg = id ? CAT.compsPorKit.get(id) : null;
  if (!reg) return null;
  if (Date.now() - reg.ts > SKU_TTL_MS) { CAT.compsPorKit.delete(id); return null; }
  return reg;
}
const COMPONENTES_MAX = 12;
const COMPONENTES_PRAZO_MS = 8000;      // no POST (o operador espera)
const PRAZO_KIT_BUSCA_MS = 14000;       // b195 - na busca da tela, mais folga
function extrairComponentes(det) {
  if (!det) return [];
  const lugares = [
    det.estrutura && det.estrutura.componentes,
    det.componentes,
    det.estrutura && det.estrutura.itens,
  ];
  for (const l of lugares) if (Array.isArray(l) && l.length) return l;
  return [];
}
// b183 (review do Codex) - prazo que vale pra requisicao JA EM VOO: o
// chamarBling nao tem timeout proprio, entao uma consulta travada seguraria
// a busca/o POST muito alem do prazo prometido.
async function comPrazo(promessa, ms) {
  let t;
  try {
    return await Promise.race([
      promessa,
      new Promise((_, rej) => { t = setTimeout(() => rej(new Error('prazo da consulta esgotado')), Math.max(500, ms)); }),
    ]);
  } finally { clearTimeout(t); }
}
const DETALHE_INTERVALO_MS = 350;
// (CAT.detalheProximo -> CAT.detalheProximo — b347)
// b186 (review do Codex no PR da GOOD) - a espera na FILA conta no prazo
async function esperarVezDetalhe(prazoMs) {
  const agora = Date.now();
  const alvo = Math.max(agora, CAT.detalheProximo);
  const espera = alvo - agora;
  if (prazoMs !== undefined && espera > Math.max(0, prazoMs)) return false;
  CAT.detalheProximo = alvo + DETALHE_INTERVALO_MS;
  if (espera > 0) await new Promise(r => setTimeout(r, espera));
  return true;
}

/**
 * b79 - COPIADO DO CHECKOUT OFFLINE (amb-checkout-offline/produtos.js,
 * funcao primeiraImagem), que ja busca imagem do Bling ha meses.
 * Por que o meu extrator anterior falhava: eu exigia que a URL
 * terminasse em .jpg/.png/etc — e as URLs do Bling nem sempre tem
 * extensao. Alem disso eu nao olhava midia.imagens.imagensURL[].
 */
function primeiraImagem(prod) {
  if (!prod) return null;
  if (prod.imagemURL) return prod.imagemURL;
  const ext = prod.midia && prod.midia.imagens && prod.midia.imagens.externas;
  if (ext && ext[0] && ext[0].link) return ext[0].link;
  const url = prod.midia && prod.midia.imagens && prod.midia.imagens.imagensURL;
  if (url && url[0] && (url[0].link || url[0])) return url[0].link || url[0];
  const int = prod.midia && prod.midia.imagens && prod.midia.imagens.internas;
  if (int && int[0] && int[0].link) return int[0].link;
  return null;
}

/** normaliza pra comparar codigo/EAN sem ruido */
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * b109 - texto sem acento e sem pontuacao, PRESERVANDO os espacos, pra
 * comparar "luminária" com "Luminaria Chao 177cm". O norm() acima cola
 * tudo e serve pra codigo/EAN; este serve pra NOME.
 */
const normTexto = (s) => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * O EAN no Bling mora em ate 6 campos diferentes dependendo de como o
 * produto foi cadastrado (licao do projeto Localizacao de Estoque).
 * Le todos e devolve o primeiro que existir.
 */
function eanDoProduto(p) {
  if (!p) return null;
  return p.gtin || p.gtinEmbalagem || p.gtinTributario || p.gtinEan || p.ean ||
         p.codigoBarras || (p.tributacao && (p.tributacao.gtin || p.tributacao.ean)) || null;
}

function montar(router, deps) {
  const _marcadoresEstornada = (l) => { try { return require('../../lib/marcadores-estornada').enriquecer(l); } catch (e) { console.warn('[ADMIN] marcadores das estornadas falharam:', e.message || e); return l; } };   // b607
  const { auth, db, bling, cfg, multer } = deps;
  const _ultimaFilaBoa = new Map();   // (A309) a ultima leitura BOA de cada fila do painel, com a hora — por empresa (deps.chaveDados)

  // upload em memoria: a foto vai direto pro Supabase, nao encosta no disco
  // (o servico nao tem disco persistente — ver licao do indice frio).
  // b711 (P1-10, auditoria do Codex): configuracao, limite, tratador de erro e conferencia do conteudo em
  // lib/upload-foto.js — a mesma peca da GOOD.
  const uploadFoto = require('../../lib/upload-foto');
  const upload = uploadFoto.criarUploadDeFoto(multer);

  // b180 - transforma a estrutura crua do Bling em [{sku, quantidade, nome}],
  // consultando o produto do componente quando so veio o id. Teto de 12,
  // cache por id e o mesmo espacamento global das outras consultas.
  // b181 (review do Codex) - devolve TAMBEM o que NAO resolveu. Entregar
  // so as pecas resolvidas como se fossem a composicao inteira faria o
  // estoquista lancar em metade do kit sem saber (falha do Bling num
  // componente, kit com mais de 12 pecas, ou o prazo estourando).
  async function resolverComponentes(comps, limiteExterno) {
    const brutos = Array.isArray(comps) ? comps : [];
    const lista = brutos.filter(Boolean);   // b181 - entrada nula nao derruba a trava
    // b183 (review do Codex no PR da GOOD) - ...mas CONTA como peca que
    // faltou, senao a composicao passaria por completa
    const nulos = brutos.length - lista.length;
    // b184 (review do Codex no PR da GOOD) - prazo REAPROVEITADO quando o
    // chamador ja abriu um (estrutura + pecas somavam ~16s por kit)
    const limite = limiteExterno || (Date.now() + COMPONENTES_PRAZO_MS);
    const alvos = lista.slice(0, COMPONENTES_MAX);
    const truncados = Math.max(0, lista.length - alvos.length);
    const out = [];
    let naoResolvidos = nulos;
    // b195 - guardar o MOTIVO de cada peca que nao entrou: sem isso, o
    // aviso "nao consegui listar N peca(s)" nao diz se foi prazo, erro do
    // Bling ou componente sem codigo — e nao da pra consertar o que se ve.
    const motivos = { nulos: nulos, prazo: 0, fila: 0, erro: 0, sem_sku: 0, truncados: 0, tentou_de_novo: 0 };
    for (const c of alvos) {
      const p = (c && c.produto) || {};
      const id = p.id || c.idProduto || c.produtoId || null;
      let sku = String(p.codigo || p.sku || '').trim();
      let falhouComponente = false;
let imagem = null;   // b200   // b196/v4.80 - motivo DESTE componente
      let nome = String(p.nome || p.descricao || '').trim();
      if (!sku && id) {
        const emCache = skuCacheGet(id);
        if (emCache) { sku = emCache.sku; nome = nome || emCache.nome; imagem = emCache.imagem || null; }
        else if (Date.now() >= limite) { naoResolvidos++; motivos.prazo++; falhouComponente = true; continue; }   // b181/b195
        else {
          try {
            if (!(await esperarVezDetalhe(limite - Date.now()))) { naoResolvidos++; motivos.fila++; falhouComponente = true; continue; }
            const restante = limite - Date.now();
            if (restante <= 0) { naoResolvidos++; motivos.prazo++; falhouComponente = true; continue; }
            // b186 - timeout REAL no axios, nao so o race
            // b195 - UMA SEGUNDA CHANCE dentro do prazo. O `semRetentativa`
            // (que existe pra o POST nao deixar requisicao orfa) fazia
            // QUALQUER tropeco do Bling — um 429 no meio da rajada da
            // propria busca, um timeout curto — virar "peca faltando" na
            // tela, mesmo com prazo de sobra. Foi o caso do kit que veio com
            // 1 peca listada e a outra nao. Agora: pausa curta e tenta mais
            // uma vez, se ainda couber no prazo.
            let d = null;
            let falhouNoBling = false;
            for (let tentativa = 0; tentativa < 2; tentativa++) {
              // b196 (review do Codex) - CADA tentativa reserva sua vaga na
              // fila global: a 2a ia direto ao Bling depois do sleep fixo e
              // podia recriar a rajada de 429 que ela deveria remediar.
              if (tentativa > 0 && !(await esperarVezDetalhe(limite - Date.now()))) { motivos.fila++; break; }
              const sobra = limite - Date.now();
              if (sobra <= 300) { motivos.prazo++; break; }
              const rr = await comPrazo(bling.chamarBling('/produtos/' + id, { timeout: sobra, semRetentativa: true }), sobra);
              d = (rr && rr.ok && rr.data && rr.data.data) || null;
              if (d) { falhouNoBling = false; break; }
              falhouNoBling = true;   // resposta !ok NAO lanca excecao
              // b197 (review do Codex) - so re-tenta o que PODE dar certo sem
              // mudar nada: 429/5xx/rede. Em 401 o semRetentativa impede a
              // renovacao do token (a 2a tentativa usaria o mesmo token morto) e
              // 404 e deterministico — re-tentar so gastava prazo do kit.
              const st = (rr && rr.status) || 0;
              if (st === 401 || st === 403 || st === 404) break;
              motivos.tentou_de_novo++;
              if (limite - Date.now() <= 900) break;
              await new Promise(r2 => setTimeout(r2, 600));
            }
            if (falhouNoBling) { motivos.erro++; falhouComponente = true; }   // b196 - erro do Bling, nao "sem codigo"
            if (d) {
              sku = String(d.codigo || d.sku || '').trim();
              nome = nome || String(d.nome || d.descricao || '').trim();
              // b200 (pedido do Diego) - a PECA leva a propria foto: sem ela
              // o front caia na imagem do KIT e parecia que ele tinha
              // selecionado o kit inteiro em vez da lampada.
              imagem = primeiraImagem(d) || null;
              skuCacheSet(id, sku, nome, imagem);
            }
          } catch (e) {
            // b197/v4.81 (review do Codex) - a falha LANCADA (prazo do comPrazo)
            // tambem marca ESTE componente: sem a flag ele era contado duas
            // vezes (erro + sem_sku) e o diagnostico ficava mentiroso.
            motivos.erro++;
            falhouComponente = true;
          }
        }
      }
      const q = Number(c && (c.quantidade || c.qtd)) || 1;
      if (sku) out.push({ sku, quantidade: q, nome, imagem: imagem || null });
      else {
        naoResolvidos++;
        // b196/v4.80 (review do Codex) - a classificacao e DESTE componente:
        // antes eu olhava contadores agregados, entao o erro de um componente
        // anterior impedia o proximo de ser contado como "sem codigo".
        if (!falhouComponente) motivos.sem_sku++;
      }
    }
    motivos.truncados = truncados;
    const faltando = naoResolvidos + truncados;
    if (faltando) {
      console.log('[KIT] composicao incompleta: ' + faltando + ' peca(s) fora — ' + JSON.stringify(motivos));
    }
    return { itens: out, faltando, motivos };
  }

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/produtos/buscar?q=  — usado pelo modal "Lançar produto com
  // defeito": o estoquista digita nome, SKU ou EAN e escolhe na lista.
  // ─────────────────────────────────────────────────────────────────────
  router.get('/api/produtos/buscar', auth.requerLogin, async (req, res) => {
    let q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ ok: true, produtos: [] });
    // b246 (pedido do Diego: "aceitar na bipagem o SKU do de-para tambem") -
    // o estoquista bipa/digita o codigo que esta na ETIQUETA, que pode ser o
    // SKU aposentado do anuncio Full. Sem isto, a busca do Lancar Defeito
    // nao acha nada e ele acha que o produto sumiu do cadastro.
    let deparaDe = null;
    if (db && typeof db.resolverSku === 'function') {
      try {
        const dp = await db.resolverSku(q);
        if (dp && dp.trocado && dp.sku) { deparaDe = q; q = dp.sku; }
      } catch (e) { /* de-para e ajuda, nunca trava a busca */ }
    }

    const alvo = norm(q);
    const vistos = new Set();
    const out = [];
    const push = (p) => {
      const sku = String(p.codigo || p.sku || '').trim();
      if (!sku || vistos.has(sku)) return;
      // ═══════════════════════════════════════════════════════════════
      // b133 - SO PRODUTO SIMPLES pro estoquista. Kit, composicao,
      // variacao e servico nao existem na prateleira: ele nao consegue
      // por um "kit" numa caixa de defeito, e lancar defeito num pai de
      // variacao bagunca o estoque. No Bling: formato 'S' = simples,
      // 'V' = com variacoes, 'E' = com composicao; tipo 'S' = servico.
      // ═══════════════════════════════════════════════════════════════
      // b174 - a LISTAGEM do Bling nem sempre traz o campo `formato`
      // (quando falta, o codigo antigo assumia 'S' e o KIT passava batido,
      // sem o marcador - foi o caso do 9W3KE27-5W3kE14). Agora: se a
      // listagem nao for conclusiva, o veredito fica PENDENTE e sai do
      // detalhe la embaixo, na mesma chamada que ja busca a foto.
      const fmtBruto = String(p.formato || '').toUpperCase();
      const compLista = (p.estrutura && Array.isArray(p.estrutura.componentes))
        ? p.estrutura.componentes.length : 0;
      const idP = p.id || null;
      // b176 (P2 da 2a review do Codex) - TTL NAO DESLIZA. Antes, ler o
      // cache reescrevia o carimbo de hora: produto buscado ao menos uma
      // vez a cada 6h nunca expirava, e um que virasse kit depois ficaria
      // eternamente como simples. Agora so EVIDENCIA NOVA (o campo da
      // listagem ou a estrutura) renova o prazo; leitura de cache nao.
      const fmtFresco = (compLista > 0) ? 'E' : fmtBruto;
      let fmt = fmtFresco || FORMATO_CACHE_get(idP) || '';
      if (fmtFresco) FORMATO_CACHE_set(idP, fmtFresco);  // so evidencia nova renova
      const ehKitBusca = (fmt === 'E');
      if (fmt && fmt !== 'S' && !ehKitBusca) return;     // 'V' e cia continuam fora
      // b167 - o KIT aparece na busca MARCADO, porque a gravacao oferece a
      // EXPLOSAO em N unidades do produto simples (b166); escondido, a
      // explosao ficava sem caminho. Servico e filho de variacao, fora.
      if (String(p.tipo || 'P').toUpperCase() === 'S') return;   // servico
      if (p.produtoPai && p.produtoPai.id) return;               // filho de variacao
      vistos.add(sku);
      out.push({
        sku,
        ehKit: ehKitBusca,
        _fmt: fmt || null,          // b174 - null = ainda a apurar no detalhe
        nomeBase: p.nome || p.descricao || '',
        nome: (ehKitBusca ? '📦 KIT · ' : '') + (p.nome || p.descricao || ''),
        ean: eanDoProduto(p) || '',
        id: p.id || null,
        imagem: (p.imagemURL || (p.midia && p.midia.imagens && p.midia.imagens[0] &&
                 p.midia.imagens[0].link)) || null,
      });
    };

    try {
      // Se parece codigo de barras, pergunta ao Bling pelos filtros dedicados.
      // A LISTAGEM do Bling nao devolve gtin, entao busca por EAN so funciona
      // com filtro no proprio Bling (ou olhando o detalhe de cada candidato).
      const pareceEan = /^\d{8,14}$/.test(q);
      if (pareceEan) {
        for (const filtro of ['gtin', 'codigo']) {
          const r = await bling.chamarBling(`/produtos?${filtro}=${encodeURIComponent(q)}&limite=10`);
          if (r.ok) {
            for (const p of ((r.data && r.data.data) || [])) {
              // o Bling as vezes IGNORA o filtro e devolve a listagem padrao —
              // so aceita quem realmente casa com o termo
              if (norm(eanDoProduto(p)).includes(alvo) || norm(p.codigo).includes(alvo)) push(p);
            }
          }
          if (out.length) break;
          await new Promise(r2 => setTimeout(r2, 200));
        }
        // ultimo recurso: confere o DETALHE dos candidatos por codigo
        if (!out.length) {
          const rC = await bling.chamarBling(`/produtos?codigo=${encodeURIComponent(q)}&limite=5`);
          for (const p of ((rC.ok && rC.data && rC.data.data) || [])) {
            if (!p.id) continue;
            await esperarVezDetalhe();
            const rD = await bling.chamarBling(`/produtos/${p.id}`);
            const det = (rD.ok && rD.data && rD.data.data) || {};
            // b175 (P2 do Codex) - este detalhe ja esta na mao: semeia os
            // caches aqui pra o loop la embaixo nao pedir a MESMA coisa de
            // novo (era uma chamada a toa e um lugar do teto de 12).
            if (det && det.id) {
              const compE = (det.estrutura && Array.isArray(det.estrutura.componentes))
                ? det.estrutura.componentes.length : 0;
              FORMATO_CACHE_set(det.id, compE > 0 ? 'E' : (String(det.formato || 'S').toUpperCase()));
              const urlE = primeiraImagem(det);
              if (urlE) CAT.imgCache.set(det.id, urlE);
            }
            if (norm(eanDoProduto(det)).includes(alvo)) push({ ...p, gtin: eanDoProduto(det) });
            await new Promise(r2 => setTimeout(r2, 150));
          }
        }
      }

      // ═══════════════════════════════════════════════════════════════
      // b98 - O CODIGO VEM PRIMEIRO, SEMPRE.
      // Antes ia direto no ?pesquisa= do Bling, que casa pelo NOME. Ao
      // procurar FL-1011-BRANCO-2LAMPS ele trazia os ACESSORIOS (Kit 2
      // Roscas, Bracadeira "da Luminaria FL-1011") e NAO o produto certo,
      // porque o nome dele nao contem "BRANCO-2LAMPS". Pior: a busca por
      // ?codigo= so rodava se o nome nao achasse nada — e como achava,
      // nunca rodava.
      // Agora: procura pelo CODIGO primeiro (o exato lidera a lista) e
      // depois COMPLEMENTA pelo nome, sem descartar nada.
      // ═══════════════════════════════════════════════════════════════
      if (!out.length) {
        const rS = await bling.chamarBling(`/produtos?codigo=${encodeURIComponent(q)}&limite=10`);
        for (const p of ((rS.ok && rS.data && rS.data.data) || [])) {
          // o Bling as vezes ignora o filtro e devolve a listagem padrao
          if (norm(p.codigo).includes(alvo)) push(p);
        }
      }
      // b99 - ACHOU O CODIGO EXATO? ENTAO ACABOU.
      // Antes eu complementava pelo nome tambem quando vinham poucos
      // resultados (`|| out.length < 5`). Como a busca por codigo devolve
      // UM item — o certo —, essa condicao disparava sempre e colava na
      // lista todos os acessorios que tem "FL-1011" no NOME. Se o SKU
      // exato foi encontrado, ele e a resposta; nao ha o que completar.
      const achouExato = out.some(p => norm(p.sku) === alvo);
      if (!achouExato) {
        // ═══════════════════════════════════════════════════════════════
        // b109 - O BLING AS VEZES IGNORA O FILTRO e devolve o catalogo
        // geral. Foi o que aconteceu ao buscar "luminaria": voltaram
        // carrinho de ferramentas, cavalete, macaco... nada a ver.
        // Antes eu aceitava tudo que viesse. Agora CONFIRMO aqui: so
        // entra quem tem o termo no NOME ou no CODIGO, ignorando acento.
        // Com varias palavras, TODAS precisam aparecer ("luminaria mesa"
        // nao traz toda luminaria da loja).
        // ═══════════════════════════════════════════════════════════════
        const palavras = normTexto(q).split(' ').filter(w => w.length >= 2);
        const casa = (p) => {
          if (!palavras.length) return true;
          const nome = normTexto(p.nome || p.descricao || '');
          const cod = norm(p.codigo || p.sku || '');
          return palavras.every(w => nome.includes(w) || cod.includes(norm(w)));
        };
        const rN = await bling.chamarBling(`/produtos?pesquisa=${encodeURIComponent(q)}&limite=50`);
        let entraram = 0;
        for (const p of ((rN.ok && rN.data && rN.data.data) || [])) {
          if (!casa(p)) continue;
          push(p);
          // b177 - coleta ate 30: o corte final em 20 acontece DEPOIS de
          // tirar os pais de variacao, entao a folga aqui garante a lista
          // cheia de produtos simples mesmo quando varios 'V' sao descartados
          if (++entraram >= 30) break;
        }
      }
      // quem casa EXATO com o que foi digitado sobe pro topo
      out.sort((a, b) => {
        const ea = norm(a.sku) === alvo ? 0 : (norm(a.sku).includes(alvo) ? 1 : 2);
        const eb = norm(b.sku) === alvo ? 0 : (norm(b.sku).includes(alvo) ? 1 : 2);
        return ea - eb;
      });

      // b76/b174 - completa com a FOTO e, de quebra, APURA O FORMATO: o
      // detalhe ja e baixado aqui, e e ele que diz com certeza se o
      // produto e kit. Teto de 12 consultas (era 6 so pra foto), uma de
      // cada vez, com cache por id — quem ja tem veredito nao consulta.
      // b177 (P2 da 3a review) - O CORTE EM 20 VEM DEPOIS DO FILTRO.
      // Antes eu cortava primeiro e so entao descartava pai de variacao:
      // com muitos candidatos, os 'V' ocupavam vagas e produtos simples
      // validos, que ja estavam em `out`, nunca chegavam na tela.
      const candidatos = out;   // b178 - todos os coletados concorrem; o corte em 20 e no fim
      let buscados = 0;
      // b177 (P2 da 3a review) - ids cujo DETALHE ja veio nesta requisicao.
      // Produto sem foto nao alimenta o CAT.imgCache (de proposito: falha nao
      // vira cache), e a passada da foto pedia o MESMO produto de novo,
      // gastando duas chamadas e duas vagas do limitador por item.
      const jaBaixado = new Set();
      // b175 (P1 do Codex) - O FORMATO VEM PRIMEIRO, a foto e opcional.
      // Antes, a mesma fila servia aos dois e uma busca com muitos
      // resultados gastava o teto em fotos, deixando itens SEM veredito
      // (um pai de variacao podia ser escolhido sem ninguem barrar).
      const buscarDetalhe = async (item) => {
        await esperarVezDetalhe();
        const rD = await bling.chamarBling(`/produtos/${item.id}`);
        jaBaixado.add(item.id);                 // b177 - nao pedir de novo
        const det = (rD.ok && rD.data && rD.data.data) || null;
        if (det) {
          const comp = (det.estrutura && Array.isArray(det.estrutura.componentes))
            ? det.estrutura.componentes.length : 0;
          const fmtDet = comp > 0 ? 'E' : String(det.formato || 'S').toUpperCase();
          item._fmt = fmtDet;
          if (fmtDet === 'E') item._compsCru = extrairComponentes(det);   // b182
          FORMATO_CACHE_set(item.id, fmtDet);     // so o APURADO vira cache
        }
        const url = primeiraImagem(det);
        if (url) CAT.imgCache.set(item.id, url);     // so sucesso
        if (!item.imagem) item.imagem = url;
      };
      // 1a passada: veredito de formato (o que protege o estoque)
      for (const item of candidatos) {
        if (!item.id) continue;
        if (!item._fmt) {
          const doCache = FORMATO_CACHE_get(item.id);
          if (doCache) { item._fmt = doCache; }
        }
        if (item._fmt || buscados >= 12) continue;
        try { await buscarDetalhe(item); } catch (e) { /* falha nao vira veredito */ }
        buscados++;
      }
      // b174/b177 - com o veredito na mao: pai de variacao sai, kit ganha o
      // marcador, e SO ENTAO o corte em 20 acontece (assim um 'V' nao rouba
      // a vaga de um produto simples valido que estava logo atras na fila).
      const filtrados = [];
      for (const item of candidatos) {
        if (item._fmt === 'V') continue;
        if (item._fmt === 'E') {
          item.ehKit = true;
          if (String(item.nome || '').indexOf('📦 KIT · ') !== 0) {
            item.nome = '📦 KIT · ' + (item.nomeBase || item.nome || '');
          }
        }
        filtrados.push(item);
      }
      const finais = filtrados.slice(0, 20);
      // b196 (review do Codex) - a resolucao de composicao virou FUNCAO
      // porque agora ela roda DUAS vezes: antes das fotos (caso comum) e
      // DEPOIS delas, para o kit que so se revelou 'E' durante a passada de
      // fotos (cache de formato dizia 'S' porque o produto virou kit agora).
      // Sem a segunda passagem, esse kit chegava na tela como card travado,
      // sem peca nenhuma pra clicar.
      // b197 (review do Codex) - o teto de 3 kits e o prazo do laco sao do
      // PEDIDO, nao de cada passagem: com contador novo na 2a chamada uma
      // busca podia resolver 6 kits e gastar dois orcamentos inteiros.
      let kitsResolvidosPedido = 0;
      const prazoLacoPedido = Date.now() + PRAZO_KIT_BUSCA_MS * 2;
      const resolverComposicaoDosKits = async (itens) => {
        // b195 (bug real do Diego: kit veio com 1 peca listada e a outra
        // faltando) - a COMPOSICAO passou pra ANTES DAS FOTOS. A fila global
        // de 350ms por consulta ja chegava congestionada na fase do kit: o
        // prazo se gastava ESPERANDO VAGA e a 2a peca ficava sem resolver.
        // Foto e enfeite; a composicao e o que ele precisa pra clicar.
        // b182 (pedido do Diego: "no proprio card ja destrinchar") - os kits
        // que vao pra tela levam a COMPOSICAO junto, pra o estoquista escolher
        // a peca ali mesmo: sem popup e sem precisar preencher e salvar antes.
        // b197 - compartilhados entre as duas passagens (ver acima)
        // b195 - na BUSCA o prazo e mais folgado que no POST: aqui ninguem
        // esta esperando pra gravar, e cortar cedo demais foi o que deixou o
        // kit com peca faltando. No POST /adicionar segue COMPONENTES_PRAZO_MS.
        const prazoLaco = prazoLacoPedido;
        for (const item of itens) {
          if (item._fmt !== 'E' || !item.id) continue;
          if (kitsResolvidosPedido >= 3) break;          // kit e excecao na busca; teto barato
          if (Date.now() >= prazoLaco) break;      // b184 - tempo do laco esgotado
          const doCache = compsCacheGet(item.id);
          if (doCache) {
            item.componentes = doCache.itens;
            item.componentes_faltando = doCache.faltando;
            kitsResolvidosPedido++;
            continue;
          }
          const prazoKit = Math.min(Date.now() + PRAZO_KIT_BUSCA_MS, prazoLaco);   // b184/b195
          let estruturaFalhou = false;   // b196
          let cru = item._compsCru;
          if (!cru) {
            try {
              // b187 - a vaga NEM E RESERVADA se nascer depois do prazo
              if (!(await esperarVezDetalhe(prazoKit - Date.now()))) throw new Error('fila alem do prazo do kit');
              // b185 (review do Codex) - a espera na FILA tambem conta no prazo
              const restanteKit = prazoKit - Date.now();
              if (restanteKit <= 0) throw new Error('prazo do kit esgotado na fila');
              // b187 - timeout real + sem retentativa orfa (o 429/401 do
              // chamarBling dormia 1,5s e disparava outra requisicao depois
              // que este laco ja tinha desistido)
              const rK = await comPrazo(
                bling.chamarBling('/produtos/' + item.id, { timeout: restanteKit, semRetentativa: true }),
                restanteKit);
              // b197 (review do Codex) - este detalhe ja veio: aproveita a IMAGEM e
              // marca o id como baixado, senao a passada de fotos pedia o MESMO
              // produto de novo (uma requisicao a toa por kit, justo na hora em
              // que a gente esta tentando aliviar a fila).
              try {
                const detK = (rK && rK.ok && rK.data && rK.data.data) || null;
                if (detK) {
                  jaBaixado.add(item.id);
                  const urlK = primeiraImagem(detK);
                  if (urlK) { CAT.imgCache.set(item.id, urlK); if (!item.imagem) item.imagem = urlK; }
                }
              } catch (e) { /* imagem e opcional */ }
              // b197 (review do Codex) - resposta {ok:false} (429, rede, timeout)
              // NAO lanca: sem isto o log dizia "Bling devolveu sem componentes"
              // quando na verdade a CONSULTA falhou — diagnostico errado.
              if (!rK || !rK.ok) estruturaFalhou = true;
              const dK = (rK && rK.ok && rK.data && rK.data.data) || null;
              cru = extrairComponentes(dK);
            } catch (e) { cru = null; estruturaFalhou = true; }   // b196
          }
          if (!cru || !cru.length) {
        // b196 (review do Codex) - a falha ao buscar a ESTRUTURA do kit
        // ficava MUDA: sem componentes, sem motivo, sem log — justamente uma
        // das causas plausiveis do kit que apareceu sem peca. Agora ela se
        // declara igual as outras, e a tela mostra o aviso.
        item.componentes = [];
        item.componentes_faltando = 1;
        item.componentes_motivo = { estrutura_falhou: estruturaFalhou ? 1 : 0, estrutura_vazia: estruturaFalhou ? 0 : 1 };
        console.log('[KIT] nao consegui a estrutura do kit ' + item.id + ' — '
          + (estruturaFalhou ? 'consulta falhou/prazo' : 'Bling devolveu sem componentes'));
        kitsResolvidosPedido++;
        continue;
      }
      if (cru && cru.length) {
            const rC = await resolverComponentes(cru, prazoKit);
            item.componentes = rC.itens;
            item.componentes_faltando = rC.faltando;
            item.componentes_motivo = rC.motivos;   // b195 - diagnostico na resposta
            // b183 - so a composicao COMPLETA vira cache de 6h (parcial presa
            // no cache faria o "tente de novo em instantes" virar mentira)
            if (rC.faltando === 0) CAT.compsPorKit.set(item.id, { itens: rC.itens, faltando: 0, ts: Date.now() });
          }
          kitsResolvidosPedido++;
        }

      };
      await resolverComposicaoDosKits(finais);
      // 2a passada: foto — so nos que VAO PRA TELA, e pulando quem ja teve
      // o detalhe baixado agora ha pouco (b177: ja sabemos que nao tem foto)
      for (const item of finais) {
        if (!item.id || item.imagem || jaBaixado.has(item.id)) continue;
        if (CAT.imgCache.has(item.id)) { item.imagem = CAT.imgCache.get(item.id); continue; }
        if (buscados >= 12) break;
        try { await buscarDetalhe(item); } catch (e) { /* sem foto e ok */ }
        buscados++;
      }
      // b196 - kits que so se revelaram na passada de fotos entram agora
      // b198 (review do Codex) - `!i.componentes` nao pegava quem ficou com
      // lista VAZIA (estrutura que falhou na 1a passagem): esse kit perdia a
      // segunda chance e ia pra tela como card travado.
      await resolverComposicaoDosKits(finais.filter(i => i._fmt === 'E' && !(i.componentes && i.componentes.length)));
      // b178 (review do Codex) - a passada da foto tambem APURA formato: um
      // item que entrou sem veredito pode se revelar 'V' (ou kit) ali. Sem
      // este segundo filtro, o pai de variacao recem-descoberto seguiria na
      // lista — o filtro de cima ja tinha passado por ele.
      const entregues = [];
      for (const item of finais) {
        if (item._fmt === 'V') continue;
        if (item._fmt === 'E') {
          item.ehKit = true;
          if (String(item.nome || '').indexOf('📦 KIT · ') !== 0) {
            item.nome = '📦 KIT · ' + (item.nomeBase || item.nome || '');
          }
        } else if (item._fmt === 'S' && item.ehKit) {
          // b179 (review do Codex) - deixou de ser kit no Bling: tira o
          // rotulo, senao o produto seguiria marcado 📦 (e a gravacao
          // ofereceria uma explosao que nao existe mais)
          item.ehKit = false;
          item.nome = item.nomeBase || String(item.nome || '').replace('📦 KIT · ', '');
        }
        delete item._fmt; delete item.nomeBase; delete item._compsCru;
        entregues.push(item);
      }
      res.json({ ok: true, produtos: entregues, termo: q , depara_de: deparaDe });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/produto/imagem/:chave   (b78)
  // A tela pede a foto pelo SKU (que e o que ela tem do item da NF) ou
  // pelo id do produto. Resolve o id quando vier SKU, busca o detalhe e
  // extrai a imagem. Cache por chave: bipar o mesmo produto de novo nao
  // consulta o Bling.
  // ─────────────────────────────────────────────────────────────────────
  // ═══════════════════════════════════════════════════════════════════
  // FOTO DO PRODUTO — leia antes de mexer (anotado em 13/08/2026)
  //
  // 1) O SKU da VENDA pode nao existir mais no cadastro. Caso real: a venda
  //    de 11/08 traz `FL-1011-PRETO`; o produto foi renomeado e hoje se
  //    chama `3933398010054`. Buscar pelo SKU da venda devolve vazio, e
  //    isso NAO e bug — e defasagem entre a venda e o cadastro de hoje.
  // 2) O `produto.id` do ITEM DA NF nao muda com rename: e o vinculo que o
  //    Bling gravou na emissao. Por isso `?produtoId=` vem PRIMEIRO aqui.
  // 3) EAN NAO identifica produto neste catalogo: pecas de reposicao de
  //    manuseio interno herdam o EAN do produto-pai (o EAN desta luminaria
  //    esta tambem em Kit2Roscas, TravaCentralBranca e TravaCentralPreta).
  //    O caminho por EAN foi REMOVIDO de proposito — nao reintroduzir.
  // 4) Filtro do Bling nao e confiavel: `?codigo=` ora volta vazio, ora
  //    ignora o filtro e devolve a pagina padrao; `?pesquisa=` devolve
  //    itens sem relacao com o termo. Todo resultado e CANDIDATO: confira
  //    o `codigo` antes de usar. Foto errada no galpao = conferencia errada.
  //
  // Detalhes e medicoes: README.md, "REGRAS DO CATALOGO (Bling x marketplaces)".
  // ═══════════════════════════════════════════════════════════════════
  router.get('/api/produto/imagem/:chave', auth.requerLogin, async (req, res) => {
    // b244 (achado no Network do Diego: `304` + `If-None-Match`, 104 bytes)
    // - o Express poe ETag em toda resposta JSON, e o navegador guardava o
    // `{"imagem":null}` de ontem. Depois de cada correcao no servidor, a tela
    // seguia mostrando o 📦 antigo REVALIDADO do cache do proprio browser —
    // eu conferindo o servidor certo e ele vendo a resposta velha. Aqui a
    // resposta e um estado que muda (cadastro, foto nova, id resolvido):
    // nao pode ser cacheada pelo navegador.
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    let chave = String(req.params.chave || '').trim();
    // b245 - DE-PARA: o SKU da venda pode ter sido aposentado (anuncio Full
    // do ML nao deixa trocar o codigo depois de ter vendas, e o produto foi
    // renomeado no Bling). Se houver ligacao cadastrada, ela vale a partir
    // daqui — a busca inteira passa a ser pelo SKU ATUAL.
    let deparaDe = null;
    if (db && typeof db.resolverSku === 'function') {
      try {
        const dp = await db.resolverSku(chave);
        if (dp && dp.trocado && dp.sku) { deparaDe = chave; chave = dp.sku; }
      } catch (e) { /* de-para e ajuda, nunca trava a foto */ }
    }
    if (!chave) return res.status(400).json({ ok: false, erro: 'informe o sku ou o id' });
    // b235 (review do Codex) - com o id da NF, o CACHE tambem e por id.
    // Indexar so pelo SKU fazia a segunda devolucao com o mesmo codigo
    // devolver a foto do PRIMEIRO produto sem sequer olhar o id — anulando
    // a garantia de nao mostrar produto errado.
    const idNota = String(req.query.produtoId || '').replace(/\D/g, '');
    const chaveCache = idNota ? ('id:' + idNota) : chave;
    // b239 (o estoquista relatou a tela mais lenta) - so o SUCESSO era
    // lembrado. Item cujo SKU nao existe mais no cadastro (renomeado)
    // repetia AS DUAS consultas ao Bling — a segunda com limite=100 — em
    // TODA busca, e o galpao bipa o mesmo pedido varias vezes. Agora o
    // "nao achei" tambem e lembrado, por 10 min: erra por pouco tempo se o
    // cadastro for corrigido, e economiza a rodada inteira no resto.
    const agora = Date.now();
    const semFoto = CAT.imgSemFoto.get(chaveCache);
    if (semFoto && (agora - semFoto) >= 10 * 60 * 1000) CAT.imgSemFoto.delete(chaveCache);   // b240
    if (semFoto && (agora - semFoto) < 10 * 60 * 1000) {
      return res.json({ ok: true, chave, imagem: null, cache: true, motivo: 'sem foto (lembrado por 10 min)' });
    }
    if (CAT.imgCache.has(chaveCache)) {
      return res.json({ ok: true, chave, imagem: CAT.imgCache.get(chaveCache), cache: true });
    }
    try {
      // mesmo caminho do checkout offline: lista por codigo (que ja pode
      // trazer imagemURL) e, se precisar, abre o detalhe do produto
      // ═══════════════════════════════════════════════════════════════
      // b111 - NUMERO NAO E ID. Eu assumia que chave so de digitos era o
      // id do produto no Bling — mas tem SKU numerico (ex: o
      // 3933398010054 da luminaria preta). Resultado: pedia
      // /produtos/3933398010054, nao achava, e a foto vinha vazia.
      // Agora tenta sempre pelo CODIGO primeiro (serve pros dois casos),
      // depois pelo EAN, e so por ultimo trata como id.
      // ═══════════════════════════════════════════════════════════════
      let id = null;
      let url = null;
      // b233 - ID do produto vindo do ITEM DA NF: e o vinculo que o proprio
      // Bling gravou ao emitir a nota. Nao depende de SKU nem de EAN, entao
      // vem PRIMEIRO. Resolve o caso em que o codigo do anuncio nao existe
      // no cadastro.
      const idDaNota = idNota;
      if (idDaNota) { id = idDaNota; }   // b233
      let via = null;   // b227 - por onde a foto veio (ou por que nao veio)
      let blingRespondeu = false;   // b240 - alguma consulta voltou ok?
      let algumaFalhou = false;     // b241 - alguma consulta NAO voltou ok?
      // b229/b231 (review do Codex) - a comparacao tolera SO hifen, espaco e
      // caixa. A versao anterior apagava qualquer caractere nao alfanumerico
      // (`/`, `.`, `_`, acentos), entao `AB/CD` casaria com `ABCD`: dois SKUs
      // legitimamente distintos virariam o mesmo produto — e a foto errada
      // ficaria fixa no cache sob a chave pedida.
      const soFormato = (x) => String(x || '').trim().toUpperCase().replace(/[-\s]+/g, '');
      const alvoExato = String(chave).trim().toUpperCase();
      const alvoFormatado = soFormato(chave);
      // exato primeiro; a forma sem hifen so vale quando ha UM unico
      // candidato — empate normalizado e ambiguidade, e ambiguidade nao
      // escolhe foto.
      // b232 (review do Codex) - o casamento por FORMATACAO fica pro FIM.
      // Na primeira consulta, se o Bling ignora o ?codigo= e a pagina padrao
      // traz um equivalente ("FL1011PRETO" quando se pediu "FL-1011-PRETO"),
      // aceita-lo ali travava `id` e impedia a busca ampla de achar o SKU
      // REALMENTE exato. Exato primeiro em todo lugar; formatado so na
      // ultima via, e so quando ha um unico candidato.
      const acharSku = (lista, aceitarFormatado) => {
        const arr = Array.isArray(lista) ? lista : [];
        const exato = arr.find(p => String(p.codigo || '').trim().toUpperCase() === alvoExato);
        if (exato) return exato;
        if (!aceitarFormatado) return null;
        const equivalentes = arr.filter(p => soFormato(p.codigo) === alvoFormatado);
        return equivalentes.length === 1 ? equivalentes[0] : null;
      };
      let nomeCandidatos = null;  // b228 - o que a busca por nome trouxe

      // b235 (review do Codex) - o id da NF vem primeiro, mas NAO pode ser
      // beco sem saida: id apagado/errado, ou /produtos/:id falhando, deixava
      // `id` preenchido e pulava as duas vias por SKU — ficaria sem foto ate
      // quem funciona hoje. Entao: tenta o id ANTES e, se nao render foto,
      // zera e segue o caminho normal.
      if (idDaNota) {
        const rId = await bling.chamarBling(`/produtos/${idDaNota}`);
        const prodDoId = (rId.ok && rId.data && rId.data.data) || null;
        if (rId.ok) blingRespondeu = true; else algumaFalhou = true;   // b241
        url = primeiraImagem(prodDoId);
        if (url) via = 'id_do_item_da_nf';
        // b241 (review do Codex) - produto VALIDO que so nao tem foto NAO e a
        // mesma coisa que id que nao resolveu. Zerar `id` nos dois casos fazia
        // a busca por SKU procurar o codigo HISTORICO da venda e, se esse
        // codigo hoje pertencer a outro produto, mostrar a foto errada —
        // justamente tendo o vinculo estavel da NF em maos.
        else if (prodDoId) { via = 'id_do_item_da_nf_sem_foto'; }
        else { id = null; }   // nao resolveu mesmo: volta pro SKU
      }
      const encerrouNoId = via === 'id_do_item_da_nf_sem_foto';   // b241
      const rL = (url || encerrouNoId) ? { ok: false } : await bling.chamarBling(`/produtos?codigo=${encodeURIComponent(chave)}&limite=3`);
      // b242 (review do Codex) - `rL` vem forjado `{ok:false}` quando a
      // consulta e PULADA (ja achei a foto, ou encerrei no id). Pulada nao e
      // falha: contar como falha impedia o cache de ausencia em caminhos que
      // foram, sim, conclusivos.
      if (rL.ok) blingRespondeu = true;
      else if (!url && !encerrouNoId) algumaFalhou = true;
      // b227 (review do Codex — e a causa mais provavel da foto errada que o
      // Diego viu): o `|| lista[0]` era um FALLBACK CEGO. Quando o Bling
      // ignora o filtro ?codigo= e devolve a pagina padrao, esse primeiro
      // item — um produto qualquer — virava o "achado", com id e foto, e
      // ainda ia pro CAT.imgCache sob o SKU pedido. Mesmo padrao que ja mordeu
      // na b98 (busca) e na b160 (entrada de estoque): fallback frouxo
      // devolve com confianca o produto errado.
      const porCodigo = acharSku((rL.ok && rL.data && rL.data.data) || [], false);   // b232 - so exato aqui
      if (porCodigo) { url = primeiraImagem(porCodigo); id = porCodigo.id || null; via = 'lista_codigo'; }

      if (!id && /^\d{12,14}$/.test(chave)) {
        // b227 - aqui a CHAVE PEDIDA e o proprio EAN, entao o produto que o
        // gtin devolve E o produto pedido: nao ha o que validar contra.
        // (Diferente do ?ean= da tela, que e um dado auxiliar.)
        const rE = await bling.chamarBling(`/produtos?gtin=${encodeURIComponent(chave)}&limite=1`);
        const porEan = (rE.ok && rE.data && rE.data.data && rE.data.data[0]) || null;
        if (porEan) { url = url || primeiraImagem(porEan); id = porEan.id || null; via = 'gtin_da_chave'; }
      }

      if (!id && /^\d{6,}$/.test(chave)) id = chave;   // ai sim: e um id

      // b225 (o Diego mediu: FL-1011-PRETO devolvia imagem null, e "todo
      // produto anunciado tem foto no Bling") - o erro era meu: quando o
      // ?codigo= volta VAZIO (o Bling as vezes ignora o filtro — mesmo
      // padrao da b98), `id` ficava null, SKU com letras nunca vira id, e a
      // rota desistia SEM NUNCA ABRIR O DETALHE, que e onde a imagem mora.
      // Agora ha mais dois caminhos antes de desistir: o EAN que a propria
      // tela ja conhece, e a busca por nome.

      // b230 (regra dele: "pega exatamente pelo SKU q nao vai ter erro
      // nunca. nao existem 2 SKUs iguais") - o caminho pelo EAN SAIU. O EAN
      // desta luminaria esta cadastrado tambem nos ACESSORIOS dela (roscas,
      // travas), entao ele nao identifica produto — o SKU sim. Menos
      // caminho, menos chance de mostrar a peca errada pro estoquista.
      // b239 - com o id da NF em maos, a busca ampla nao tem o que fazer:
      // ela existe pra achar o produto pelo SKU. Pular economiza a consulta
      // mais cara da rota (limite=100) em todo item que ja tem vinculo.
      // b240 (review do Codex) - condicao pelo `id` ATUAL, nao pelo
      // `idDaNota` original: quando o id nao resolve, o bloco acima o zera
      // justamente pra cair no SKU — checar o original reintroduzia o beco
      // sem saida que o fallback existe pra evitar.
      if (!id && !encerrouNoId) {
        // b229 (caso real do Diego): com limite=5 a busca por nome trouxe SO
        // acessorios — Kit2Roscas, TravaCentralBranca, TravaCentralPreta,
        // CUPULA-MENOR, 9W3KE27... — porque todos citam "Luminária FL-1011"
        // no titulo e vieram na frente. O produto principal ficava de fora
        // da lista e a foto nunca era achada. Com 100, ele cabe.
        const rP = await bling.chamarBling(`/produtos?pesquisa=${encodeURIComponent(chave)}&limite=100`);
        if (rP.ok) blingRespondeu = true; else algumaFalhou = true;   // b241
        const lista = (rP.ok && rP.data && rP.data.data) || [];
        const alvo = acharSku(lista, true);   // b232 - ultima via: exato, e formatado se for unico
        if (alvo) { url = url || primeiraImagem(alvo); id = alvo.id || null; via = 'busca_ampla_sku_exato'; }
        // b228 - se a busca por nome trouxe produtos mas nenhum com este
        // codigo, mostrar os codigos que vieram: e assim que se descobre que
        // o SKU do anuncio nao e o codigo do Bling (ex: FL-1011-PRETO x FL1011P)
        else if (lista.length) nomeCandidatos = lista.slice(0, 8).map(p => p.codigo || p.nome || null);
      }
      if (!url && id) {
        const rD = await bling.chamarBling(`/produtos/${id}`);
        // b242 - o detalhe e a consulta que DECIDE se ha foto: se ele falhar,
        // a busca nao foi conclusiva e a ausencia nao pode ser lembrada.
        if (rD.ok) blingRespondeu = true; else algumaFalhou = true;
        url = primeiraImagem((rD.ok && rD.data && rD.data.data) || null);
        if (url) via = (via || '') + '+detalhe';
      }
      // so cacheia SUCESSO — nunca fixa uma falha (licao do produtoDetalhe
      // do checkout: um 429 passageiro deixaria o produto sem foto pra sempre)
      // b236 (review do Codex) - guardar sob a chave do ID so quando a foto
      // VEIO do ID. Se o id nao resolveu e a imagem veio pelo SKU, cachear
      // em `id:<rejeitado>` faria uma NF posterior com esse id legitimo
      // receber, direto do cache, a foto de outro produto — exatamente o
      // caso que o fallback existe pra evitar.
      if (url) CAT.imgCache.set(via === 'id_do_item_da_nf' ? chaveCache : chave, url);
      // b240 (review do Codex) - so lembrar ausencia quando o Bling
      // RESPONDEU. Se tudo falhou (429/timeout/rede), `url` tambem e null,
      // e gravar aqui esconderia a foto por 10 min mesmo com o Bling
      // recuperado no segundo seguinte — a mesma confusao "nao achei" x
      // "nao consegui olhar" que ja custou caro na busca de NF.
      // b241 (review do Codex) - so lembrar ausencia quando a busca foi
      // CONCLUSIVA: se o ?codigo= respondeu vazio (o Bling ignora o filtro as
      // vezes) e a busca ampla tomou 429, a resposta e "nao sei", nao "nao
      // tem" — esconder a foto 10 min ai e afirmar o que nao se apurou.
      else if (blingRespondeu && !algumaFalhou) {
        if (CAT.imgSemFoto.size > 500) {   // b240 - nao crescer sem fim
          const corte = Date.now() - 10 * 60 * 1000;
          for (const [k, t] of CAT.imgSemFoto) if (t < corte) CAT.imgSemFoto.delete(k);
        }
        CAT.imgSemFoto.set(chaveCache, Date.now());
      }
      // b225 - dizer POR ONDE achou (ou por que nao achou), como a GOOD ja
      // fazia: "imagem: null" sozinho nao distinguia produto sem foto de
      // SKU nao encontrado.
      res.json({
        ok: true, chave, imagem: url, via,
        depara_de: deparaDe,   // b245 - avisa que o SKU pedido foi trocado
        codigos_parecidos: nomeCandidatos,  // b228
        motivo: url ? null
          : (id ? 'produto encontrado, mas sem foto no cadastro'
            : 'nao achei nenhum produto com o codigo ' + chave + ' no Bling'),
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // 21/12/2026 - quantos volumes (caixas) cada produto tem, pro bipe da triagem — a MESMA peca da GOOD (lib/produto-volumes-ponte)
  const { registrarRotaVolumes } = require('../../lib/produto-volumes-ponte');
  registrarRotaVolumes(router, { requerLogin: auth.requerLogin, chaveEmpresa: cfgEmpresa.CHAVE_REGISTRO });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/produto/ean-por-sku/:sku
  // A listagem do Bling NAO traz o gtin — so o detalhe do produto traz.
  // Por isso: acha pelo codigo, depois abre o detalhe pra pegar o EAN.
  // ─────────────────────────────────────────────────────────────────────
  router.get('/api/produto/ean-por-sku/:sku', auth.requerLogin, async (req, res) => {
    const sku = String(req.params.sku || '').trim();
    if (!sku) return res.status(400).json({ ok: false, erro: 'sku obrigatorio' });
    try {
      // b671 - PARIDADE COM A GOOD (b666): no divergente (`?ean=1`) o codigo e um
      // codigo de barras. A GOOD resolve pelo indice dela; as instancias nao tem
      // (nem devem ter) indice — perguntam ao Mover-Pedidos, que mantem o indice
      // EAN->produto desta empresa em disco (lib/produto-por-ean-ponte). Sem o
      // flag, SKU e SKU (a bipagem chama assim). Ponte fora/nada la: segue pro
      // SKU exato e o motivo vai na resposta.
      const modoEan = String(req.query.ean || '') === '1';
      const soDigitos = sku.replace(/\D/g, '');
      const pareceEan = soDigitos.length >= 8 && soDigitos.length <= 14 && soDigitos === sku;
      let motivoPonte = null;
      if (modoEan && pareceEan) {
        const { produtoPorEanNoMoverPedidos } = require('../../lib/produto-por-ean-ponte');
        const rp = await produtoPorEanNoMoverPedidos(cfgEmpresa.CHAVE_REGISTRO, soDigitos);
        if (rp.ok) return res.json({ ok: true, encontrado: true, sku, via: rp.via, produto: rp.produto });
        motivoPonte = rp.motivo || null;
      }
      const r = await bling.buscarProdutoPorSku(sku);
      if (!r.ok) return res.status(200).json({ ok: false, erro: r.erro || 'falha no Bling' });
      const exato = r.exato;
      if (!exato) {
        return res.json({ ok: true, encontrado: false, sku,
          motivo: motivoPonte ? `${motivoPonte} — e o Bling nao tem produto com o codigo exato ${sku}`
            : `o Bling nao tem produto com o codigo exato ${sku}` });
      }

      let ean = eanDoProduto(exato);
      let det = null;
      if (!ean && exato.id) {
        const rD = await bling.chamarBling(`/produtos/${exato.id}`);
        det = (rD.ok && rD.data && rD.data.data) || null;
        ean = eanDoProduto(det);
      }
      res.json({
        ok: true, encontrado: true, sku,
        produto: {
          id: exato.id, nome: exato.nome || (det && det.nome) || null,
          codigo: exato.codigo, gtin: ean || null,
        },
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/triagem/upload-foto  (multipart, campo "foto")
  // As fotos sao a PROVA pra contestar com o marketplace — vao pro Storage
  // do Supabase, nao pro disco (o servico nao tem disco persistente).
  // Bucket: env AMB_FOTOS_BUCKET (padrao "fotos-problema").
  // ─────────────────────────────────────────────────────────────────────
  router.post('/api/triagem/upload-foto', auth.requerLogin, upload.single('foto'), uploadFoto.tratarErroDeUpload, async (req, res) => {
    const cliente = db.conectar();
    if (!cliente) return res.status(500).json({ ok: false, erro: 'Supabase nao configurado' });
    if (!req.file) return res.status(400).json({ ok: false, erro: 'Foto nao enviada' });

    // b711 (P1-10) - o conteudo manda: tipo pelos primeiros bytes (nao pelo mimetype/nome que o cliente declarou)
    const tipoReal = uploadFoto.tipoDaImagem(req.file.buffer);
    if (!tipoReal) return res.status(400).json({ ok: false, erro: 'o arquivo nao e uma imagem (JPEG, PNG, WebP ou GIF)' });
    const bucket = process.env[_PREFIXO + 'FOTOS_BUCKET'] || 'fotos-problema';
    const ext = uploadFoto.EXTENSAO[tipoReal];   // b711: extensao pelo CONTEUDO, nao pelo nome
    const nome = `${PASTA_FOTOS}/${nomeDePastaSeguro(req.usuario)}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;   // b706 (Codex #577): pasta so com caracteres de URL; b710: pasta DA EMPRESA

    try {
      const { error } = await cliente.storage.from(bucket).upload(nome, req.file.buffer, {
        contentType: tipoReal,   // b711: o tipo conferido, nao o declarado
        upsert: false,
      });
      if (error) {
        console.error(`[${_TAG}/FOTO] erro:`, error.message);
        return res.status(500).json({ ok: false, erro: error.message, bucket });
      }
      const { data: pub } = cliente.storage.from(bucket).getPublicUrl(nome);
      console.log(`[${_TAG}/FOTO] ${req.usuario}: ${nome} (${(req.file.size / 1024).toFixed(0)}KB)`);
      res.json({ ok: true, url: pub.publicUrl, filename: nome });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/triagem/status/:id  — esse pacote ja foi triado?
  // O mesmo pacote pode ter sido gravado por identificadores diferentes
  // (order_id num bipe, tracking noutro, numero da NF noutro), entao
  // procura pelos tres de uma vez. ?tambem= aceita um 2o identificador.
  //
  // b151 - AVISO DE "JA TRIADO" CONSERTADO. A tela (busca.js da GOOD)
  // le d.registros[] com tipo / status / created_at / problema_descricao
  // — e esta rota devolvia {triado, registro} (singular, nomes da AMB).
  // registros vinha sempre vazio e o aviso de duplicata NUNCA aparecia:
  // bipar um pacote ja triado abria a triagem de novo como se fosse
  // novo. Agora: acha via jaTriado, carrega o registro COMPLETO via
  // obterTriagem e traduz pro formato da GOOD — na AMB o "tipo" mora no
  // campo status (aprovado/problema/divergente; concluido ao concluir),
  // a data e criado_em e quem triou esta na coluna funcionario (a GOOD
  // extrai da descricao por regex, entao anexamos "[Reportado por X]"
  // NA RESPOSTA quando a descricao nao traz o padrao — o banco nao muda).
  // ─────────────────────────────────────────────────────────────────────
  const TIPOS_TRIAGEM = ['aprovado', 'problema', 'divergente'];
  function registroParaGood(reg) {
    if (!reg) return null;
    const tipo = reg.tipo || (TIPOS_TRIAGEM.includes(reg.status) ? reg.status : '');
    let desc = String(reg.problema_descricao || '');
    const temPadrao = /Aprovado por\s+\w+|\[Reportado por\s+\w+\]|\[DIVERGENTE por\s+\w+\]/i.test(desc);
    if (!temPadrao && reg.funcionario) desc = (desc + ' [Reportado por ' + reg.funcionario + ']').trim();
    return Object.assign({}, reg, {
      tipo,
      created_at: reg.created_at || reg.criado_em || null,
      problema_descricao: desc,
    });
  }

  router.get('/api/triagem/status/:id', auth.requerLogin, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ ok: false, erro: 'identificador obrigatorio', registros: [] });
    const tambem = String(req.query.tambem || '').trim();

    try {
      let r = await db.jaTriado({ orderId: id, tracking: id, nfNumero: id });
      if ((!r.ok || !r.triado) && tambem && tambem !== id) {
        const r2 = await db.jaTriado({ orderId: tambem, tracking: tambem, nfNumero: tambem });
        if (r2.ok && r2.triado) r = r2;
      }
      if (!r.ok) return res.json({ ok: false, erro: r.erro || '', registros: [] });

      let reg = r.registro || null;
      if (reg && reg.id) {
        const full = await db.obterTriagem(reg.id);   // select * — traz tipo/descricao
        if (full.ok && full.registro) reg = full.registro;
      }
      res.json({
        ok: true,
        triado: !!reg,                       // formato antigo preservado
        registro: reg,
        registros: reg ? [registroParaGood(reg)] : [],   // o que a tela le
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e), registros: [] });
    }
  });

  // ═══════════════════════════════════════════════════════════════════
  // b56 - NOMES DE ROTA DA GOOD
  // Os modulos JS da GOOD chamam estes caminhos. Como o payload dela usa
  // os mesmos campos que o registrarTriagem da AMB aceita, aqui e so
  // encaminhar com o status certo — nada de traduzir campo a campo.
  // ═══════════════════════════════════════════════════════════════════
  const corpo = (req) => (req.body && req.body.dados) || req.body || {};
  /* b494 - caso real (02/10, Girassol, "Cabo Lateral", NF 127261): o estoquista escreveu o problema
     e o card do painel veio SEM a mensagem — e o e-mail sairia com "(sem descricao)". A tela manda
     o texto em `descricao`; o registrarTriagem da AMB/Girassol so grava `problema_descricao` (a GOOD
     faz essa troca na propria rota; o porte perdeu, como ja tinha perdido as fotos no b113). */
  const comDescricao = (d) => {
    const txt = String((d && (d.problema_descricao || d.descricao)) || '').trim();
    return txt ? Object.assign({}, d, { problema_descricao: txt }) : d;
  };
  /* b495 (Codex #409, P1) - o divergente NAO manda texto: a tela manda observacao + SKUs. A GOOD monta a
     mensagem na rota ("[DIVERGENTE por X] NF tinha SKU..."); aqui a mesma, senao o card segue em branco. */
  const descricaoDivergente = (d, usuario) => {
    const dd = d || {};
    const obs = String(dd.observacao || '').trim();
    const txt = `[DIVERGENTE por ${usuario}] NF tinha SKU ${dd.produto_sku_esperado || '?'}, mas voltou SKU ${dd.produto_correto_sku || '?'} (${dd.produto_correto_titulo || '?'})${obs ? '. OBS: ' + obs : ''}`;
    return Object.assign({}, dd, { problema_descricao: (dd.forcar ? '[RE-BIPE] ' : '') + txt });
  };

  /**
   * b66 - A tela manda MAIS campos do que o registrarTriagem da AMB
   * grava (produto_valor_unit, nf_link_danfe, buyer_id, buyer_nickname,
   * produto_mlb, magalu_protocolo, marketplace, tracking). Sem eles o
   * card do painel fica sem valor, sem link da DANFE e sem o link do
   * pedido no marketplace.
   * Aqui completamos o registro DEPOIS do insert. Se alguma coluna nao
   * existir na tabela, o update inteiro falha — entao neste caso tenta
   * campo a campo e salva o que der. Nunca derruba a triagem: o
   * registro principal ja foi gravado.
   */
  // b113 - problema_fotos entra aqui: o registrarTriagem da AMB NAO aceita
  // essa coluna, entao as 6 fotos da triagem eram enviadas, subiam pro
  // Storage e sumiam na hora de gravar a linha. Era por isso que a ficha
  // dizia "FOTOS DA TRIAGEM (0)".
  /* b497 - itens_devolvidos: a lista do que voltou (varios produtos na mesma NF). A tela ja mandava;
     a AMB/Girassol descartava e o card virava '1o item x qtd somada' (caso Cabo Lateral, 02/10). */
  const EXTRAS = ['produto_valor_unit', 'nf_link_danfe', 'buyer_id', 'buyer_nickname',
                  'produto_mlb', 'magalu_protocolo', 'marketplace', 'tracking',
                  'problema_fotos', 'itens_devolvidos'];
  // b520: o que ficou sem salvar, em portugues (fotos e itens sao os que importam pra decisao da NF)
  function avisoPendentes(pend) {
    const nomes = { problema_fotos: 'fotos', itens_devolvidos: 'lista de itens que voltaram', marketplace: 'marketplace', tracking: 'rastreio' };
    return 'Registro salvo, mas NAO gravou: ' + pend.map((k) => nomes[k] || k).join(', ') + ' — confira no painel.';
  }
  async function completarRegistro(r, d) {
    // a tela manda as fotos com nomes diferentes conforme o fluxo
    if (!d.problema_fotos) {
      const alt = d.fotos || d.fotos_parcial || d.problemaFotos;
      if (Array.isArray(alt) && alt.length) d = Object.assign({}, d, { problema_fotos: alt });
    }
    const id = r && r.registro && r.registro.id;
    if (!id) return r;
    const campos = {};
    for (const k of EXTRAS) if (d[k] != null && d[k] !== '') campos[k] = d[k];
    if (!Object.keys(campos).length) return r;
    try {
      const u = await db.atualizarTriagem(id, campos);
      if (u.ok) return { ...r, registro: u.registro };
      // alguma coluna nao existe: salva uma a uma o que a tabela aceitar
      // b520 - AUDITORIA (Codex, 04/10): a aprovacao dizia 'sucesso' mesmo quando fotos/itens nao gravavam.
      // Agora a resposta diz exatamente o que ficou PENDENTE (o registro principal ja esta salvo).
      let ultimo = r; const pendentes = [];
      for (const [k, v] of Object.entries(campos)) {
        try {
          const u2 = await db.atualizarTriagem(id, { [k]: v });
          if (u2.ok) ultimo = { ...ultimo, registro: u2.registro }; else pendentes.push(k);
        } catch (e) { pendentes.push(k); }
      }
      return pendentes.length ? { ...ultimo, pendentes, aviso: avisoPendentes(pendentes) } : ultimo;
    } catch (e) { const pend = Object.keys(campos); return { ...r, pendentes: pend, aviso: avisoPendentes(pend) }; }
  }


  // 26/12/2026 - O RECADO TRAVA NO SERVIDOR, como na GOOD. A tela ja segura os botoes, mas so com o que veio no BIPE: o recado feito pelo
  // admin com o pacote ja aberto na mesa passava. Le os recados dos numeros desta triagem e recusa enquanto houver um sem o "OK, ciente".
  // Sem conseguir ler, nao trava (a mesma escolha da GOOD: recado e ajuda, o galpao nao para por ele).
  async function recadoAntesDeTriar(req, res, next) {
    try {
      const d = corpo(req);
      const r = typeof db.recadoDeQualquer === 'function'
        ? await db.recadoDeQualquer([d.shipment_id, d.order_id, d.pack_id, d.tracking, d.nf_chave, d.nf_numero, d.magalu_protocolo]) : null;
      const pend = ((r && r.ok && r.recados) || []).filter((rc) => !rc.ciente_em);
      if (pend.length) {
        return res.status(409).json({ ok: false, recado_pendente: true, recados: pend.map((rc) => ({ id: rc.id, texto: rc.texto, criado_por: rc.criado_por || null, criado_em: rc.criado_em || null })),
          erro: (pend.length > 1 ? pend.length + ' RECADOS PENDENTES' : 'RECADO PENDENTE') + ': bipe de novo, leia e clique em "OK, ciente" antes de triar — '
            + pend.map((rc) => '"' + String(rc.texto || '').slice(0, 200) + '"').join(' | ') });
      }
    } catch (e) { console.warn('[TRIAGEM] nao conferi os recados:', e.message); }
    return next();
  }

  /** Triagem OK: o que voltou confere com a NF. */
  router.post('/api/triagem/aprovar', auth.requerLogin, exigirFotosValidas, recadoAntesDeTriar, async (req, res) => {
    const d = corpo(req);
    // ⚠️ b459 - SEM ORIGEM NAO APROVA. O estoquista da Girassol bipou o codigo
    // de barras do PRODUTO em vez do rastreio: 3 cards nasceram so com SKU e
    // quantidade, sem NF nem pedido — impossivel emitir a devolucao. A trava
    // e aqui, no backend, pra valer em todo front; a mensagem ensina.
    const origem = require('../../lib/triagem-tem-origem').conferirOrigem(d);
    if (!origem.ok) return res.status(origem.status).json({ ok: false, erro: origem.erro, sem_origem: true });
    // ⚠️ b460 - PARIDADE COM A GOOD: ela grava "Aprovado por X [bipagem OK]"
    // em problema_descricao ao aprovar; a AMB gravava so `funcionario`, e o
    // painel (portado da GOOD) le problema_descricao — "por" saia VAZIO em
    // todo card aprovado da AMB e da Girassol, mesmo com o nome gravado.
    const marcaBipagem = d.bipagem_forcada
      ? `[BIPAGEM FORCADA] OBS: ${d.bipagem_observacao || ''}` : '[bipagem OK]';
    // b520 - AUDITORIA (Codex, 04/10): a DEVOLUCAO PARCIAL perdia a caracterizacao na AMB/Girassol — a tela manda
    // eh_parcial, produto_qtd_original e observacao_parcial, e aqui so se lia problema_descricao (vazio na parcial):
    // o registro virava 'Aprovado por X' e o painel (que reconhece a parcial pelo texto) perdia o selo, as fotos e a
    // trava. Paridade com a GOOD (v3.17.0): mesmo texto, mesma exigencia de 6 fotos.
    const ehParcial = !!d.eh_parcial;
    const fotosParcial = Array.isArray(d.fotos_parcial) ? d.fotos_parcial : [];
    if (ehParcial && fotosParcial.length < 6) {
      return res.status(400).json({ ok: false, erro: 'Devolucao parcial requer no minimo 6 fotos (recebido: ' + fotosParcial.length + ')' });
    }
    const obsParcial = String(d.observacao_parcial || '').trim();
    const descricao = ehParcial
      ? `[DEVOLUCAO PARCIAL por ${req.usuario}] Recebido: ${d.produto_qtd} de ${d.produto_qtd_original || '?'} unidades.${obsParcial ? ' OBS: ' + obsParcial : ''}`
      : (d.problema_descricao || `Aprovado por ${req.usuario} ${marcaBipagem}`);
    const r = await db.registrarTriagem({ ...d, problema_descricao: descricao, status: 'aprovado', funcionario: req.usuario });
    res.json(r.ok ? await completarRegistro(r, d) : r);
  });

  /** Produto com problema: avisa por e-mail e responde se ha outras
   *  unidades do mesmo SKU em defeito (a tela usa pro alerta de
   *  canibalizacao) — mesmo comportamento do /api/triagem/registrar. */
  // b778 (pedido do dono 21/11): MINIMO DE 6 FOTOS no servidor, como a GOOD — so o ADMIN pode mandar sem, marcando
  // "Sem fotos" na tela (sem_fotos:true). Antes a fabrica so conferia na tela: com o "Sem fotos" existindo, a regra
  // "so admin" precisa valer aqui tambem, senao qualquer sessao mandaria sem foto.
  function minimoDeFotosNoProblema(req, res, next) {
    const b = corpo(req);
    const fotos = Array.isArray(b.fotos) ? b.fotos : (Array.isArray(b.problema_fotos) ? b.problema_fotos : []);
    if (fotos.length >= 6) return next();
    const pedeSemFotos = b.sem_fotos === true;
    if (pedeSemFotos && !auth.validarSessao(auth.tokenDaRequisicao(req), 'admin')) return res.status(403).json({ ok: false, erro: 'reportar problema sem fotos e so pro admin' });
    if (!pedeSemFotos) return res.status(400).json({ ok: false, erro: 'Minimo 6 fotos obrigatorias (recebido: ' + fotos.length + ')' });
    return next();
  }
  router.post('/api/triagem/problema', auth.requerLogin, exigirFotosValidas, minimoDeFotosNoProblema, recadoAntesDeTriar, async (req, res) => {
    const d = comDescricao(corpo(req));
    let r = await db.registrarTriagem({ ...d, status: 'problema', funcionario: req.usuario });
    if (!r.ok) return res.json(r);
    r = await completarRegistro(r, d);
    try { emailAMB.avisarProblema({ ...d, funcionario: req.usuario }); } catch (e) {}
    let canibalizacao = null;
    if (d.produto_sku) {
      const outras = await db.defeitosDoSku(d.produto_sku);
      // 22/12 (A292): `itens` ja exclui a triagem pendente, entao todos sao "outras" unidades
      if (outras.ok && Array.isArray(outras.itens) && outras.itens.length > 0) {
        canibalizacao = { outras_unidades: outras.itens.length, unidades: outras.itens };
      }
    }
    res.json({ ...r, canibalizacao });
  });

  /* 13/12 (Norte do Codex · passo 06) - PECAS BOAS E COM DEFEITO NA MESMA TRIAGEM (lib/triagem-dividida.js; a GOOD tem a
     mesma rota no server.js). Voltam 3, 1 com defeito: o modal do Problema pergunta quantas estao BOAS e esta rota grava
     os DOIS registros — o "problema" (so o defeito, com fotos e local) e o "aprovado" (so as boas) — num insert so
     (db.registrarGrupoTriagem: os dois ou nenhum), ligados por `grupo_triagem`. A mesma chave no reenvio devolve o que ja
     gravou. Sem a coluna (o SQL sql/2026-12-13-grupo-triagem.sql nao rodou): 503 e nada gravado — a tela nem oferece
     (pergunta o /disponivel antes). As portas do /problema (fotos, admin sem fotos) e do /aprovar (origem): grava os dois. */
  const TRIAGEM_DIVIDIDA = require('../../lib/triagem-dividida');
  const umaVezPorGrupo = TRIAGEM_DIVIDIDA.umaVezPorChave();
  const divisaoDisponivel = TRIAGEM_DIVIDIDA.sondaDaColuna(() => (typeof db.sondarColunaDoGrupo === 'function'
    ? db.sondarColunaDoGrupo() : { error: { message: 'esta empresa nao tem a gravacao do par' } }));
  const SEM_COLUNA = { ok: false, sem_coluna: true, erro: 'a divisao boas/defeito ainda nao esta ligada (falta o SQL do grupo_triagem) — nada foi gravado' };
  router.get('/api/triagem/dividida/disponivel', auth.requerLogin, async (req, res) => {
    res.json(Object.assign({ ok: true }, await divisaoDisponivel()));
  });
  // 22/12/2026 (auditoria do Codex A304) - o reenvio da mesma chave: identico e completo → os mesmos ids; faltando parte ou
  // com outras quantidades → 409, nada gravado. As partes sao reconhecidas pelo CONTEUDO (itens_devolvidos), nao pelo
  // `status`: na fabrica, concluir os cards troca o status e o reenvio devolvia os dois ids vazios com ok:true.
  function respostaDoGrupoGravado(linhas, div, chave) {
    const conf = TRIAGEM_DIVIDIDA.conferirGravado(linhas, div, require('../../lib/defeito-excluido').marcadoExcluido);
    if (conf.situacao !== 'identico') return { status: 409, corpo: Object.assign({ grupo_triagem: chave }, TRIAGEM_DIVIDIDA.recusaDoReenvio(conf, linhas)) };
    const p = conf.problemas[0] || {}, a = conf.aprovado || {};
    return { status: 200, corpo: { ok: true, ja_gravado: true, grupo_triagem: chave, id: p.id || null, problema: { id: p.id || null }, problemas: conf.problemas.map((x) => ({ id: x.id })), aprovado: { id: a.id || null } } };
  }
  router.post('/api/triagem/dividida', auth.requerLogin, exigirFotosValidas, minimoDeFotosNoProblema, recadoAntesDeTriar, async (req, res) => {
    const d = comDescricao(corpo(req));
    if (!String(d.localizacao || '').trim()) return res.status(400).json({ ok: false, erro: 'Informe ONDE VAI GUARDAR o produto com defeito' });
    const origem = require('../../lib/triagem-tem-origem').conferirOrigem(d);   // as boas sao um "aprovado" (b459)
    if (!origem.ok) return res.status(origem.status).json({ ok: false, erro: origem.erro, sem_origem: true });
    const chave = TRIAGEM_DIVIDIDA.chaveDoGrupo(d.grupo_triagem);
    if (!chave) return res.status(400).json({ ok: false, erro: 'grupo_triagem ausente ou invalido' });
    const div = TRIAGEM_DIVIDIDA.dividirItens(d.itens_devolvidos);
    if (!div.ok) return res.status(div.status).json({ ok: false, erro: div.erro });
    if (typeof db.registrarGrupoTriagem !== 'function') return res.status(503).json(SEM_COLUNA);
    // 17/12/2026 (auditoria do Codex A302; o dono: "Uma ficha por produto"): UM registro de problema por produto com defeito
    const grupo = TRIAGEM_DIVIDIDA.montarGrupo(d, div);
    const par = { problema: grupo.problemas[0].dados, aprovado: grupo.aprovado };
    const fotos = Array.isArray(d.fotos) ? d.fotos : (Array.isArray(d.problema_fotos) ? d.problema_fotos : []);
    const r = await umaVezPorGrupo(chave, async () => {
      try {
        // 1. a mesma chave: a resposta do 1o envio se perdeu — devolve o que ja esta gravado (nao grava de novo)
        const ja = await db.triagensDoGrupo(chave);
        if (!ja.ok) return TRIAGEM_DIVIDIDA.colunaDoGrupoFalta(ja.erro) ? { status: 503, corpo: SEM_COLUNA } : { status: 502, corpo: { ok: false, erro: ja.erro } };
        if (ja.registros.length) return respostaDoGrupoGravado(ja.registros, div, chave);   // 22/12 (A304)
        // 2. todos (uma ficha por produto com defeito + as boas), num insert so
        const g = await db.registrarGrupoTriagem(grupo.problemas.map((pr) =>
          Object.assign({}, pr.dados, { problema_descricao: TRIAGEM_DIVIDIDA.descricaoDoDefeito(pr.dados.problema_descricao, pr.div), problema_fotos: fotos, status: 'problema', funcionario: req.usuario })
        ).concat([
          Object.assign({}, par.aprovado, { problema_descricao: TRIAGEM_DIVIDIDA.descricaoDasBoas(req.usuario, div, !!d.forcar), status: 'aprovado', funcionario: req.usuario }),
        ]), chave);
        if (!g.ok && TRIAGEM_DIVIDIDA.grupoJaGravadoPorOutro({ code: g.codigo, message: g.erro })) {   // PR #700: o banco arbitrou — outro envio gravou antes
          const outro = await db.triagensDoGrupo(chave);
          if (outro.ok && outro.registros.length) return respostaDoGrupoGravado(outro.registros, div, chave);
        }
        if (!g.ok) return TRIAGEM_DIVIDIDA.colunaDoGrupoFalta(g.erro) ? { status: 503, corpo: SEM_COLUNA } : { status: 502, corpo: { ok: false, erro: g.erro } };
        // 22/12/2026 (A304) - dois processos com a mesma chave: gravei; se ha outro conjunto e ele e o "primeiro", apago o meu
        // e respondo com o dele (a mesma conta nos dois lados — lib/triagem-dividida.js › quemGravouPrimeiro)
        {
          const todas = await db.triagensDoGrupo(chave);
          const q = todas.ok ? TRIAGEM_DIVIDIDA.quemGravouPrimeiro(g.registros, todas.registros) : { perdi: false };
          if (q.perdi) {
            let erroDel = null;
            try { const del = await db.cliente().from(db.tabelas.devolucoes).delete().in('id', g.registros.map((x) => x.id)); erroDel = del.error ? del.error.message : null; } catch (eD) { erroDel = eD.message; }
            if (erroDel) console.error('[TRIAGEM] DIVIDIDA em dobro (grupo ' + chave + ') e nao consegui apagar a minha copia:', erroDel);
            return respostaDoGrupoGravado(q.deles, div, chave);
          }
        }
        const psGravados = g.registros.filter((x) => x.status === 'problema');
        let a = g.registros.find((x) => x.status === 'aprovado');
        // 3. o resto (valor, link da DANFE, marketplace...), como nas outras rotas — as fotos e a lista ja foram no insert.
        //    Cada ficha com os dados DELA (o SKU do produto dela)
        const semOQueJaFoi = (x) => Object.assign({}, x, { fotos: null, fotos_parcial: null, problema_fotos: null, itens_devolvidos: null });
        const ps = [], cps = [];
        const livres = grupo.problemas.slice();   // cada ficha serve a UM registro (2 linhas com o mesmo SKU e valores diferentes)
        for (const x of psGravados) {
          const i = livres.findIndex((gp) => String(gp.dados.produto_sku || '') === String(x.produto_sku || ''));
          const pr = livres.splice(i >= 0 ? i : 0, 1)[0] || grupo.problemas[0];
          const c = await completarRegistro({ ok: true, registro: x }, semOQueJaFoi(pr.dados));
          cps.push(c);
          ps.push((c && c.registro) || x);
        }
        const p = ps[0];
        const cp = cps.find((c) => c && c.aviso) || cps[0] || null;
        const ca = a ? await completarRegistro({ ok: true, registro: a }, semOQueJaFoi(par.aprovado)) : null;
        if (ca && ca.registro) a = ca.registro;
        const pendentes = [].concat(...cps.map((c) => (c && c.pendentes) || []), (ca && ca.pendentes) || []);
        try { emailAMB.avisarProblema({ ...par.problema, funcionario: req.usuario }); } catch (e) {}
        let canibalizacao = null;
        if (par.problema.produto_sku) {
          const outras = await db.defeitosDoSku(par.problema.produto_sku);
          if (outras.ok && Array.isArray(outras.itens) && outras.itens.length > 0) canibalizacao = { outras_unidades: outras.itens.length, unidades: outras.itens };
        }
        const corpoOk = { ok: true, grupo_triagem: chave, id: p ? p.id : null, registro: p || null, problema: { id: p ? p.id : null }, problemas: ps.map((x) => ({ id: x.id, sku: x.produto_sku || null, qtd: x.defeito_qtd || null })), aprovado: { id: a ? a.id : null }, canibalizacao };
        if (pendentes.length) { corpoOk.pendentes = Array.from(new Set(pendentes)); corpoOk.aviso = (cp && cp.aviso) || (ca && ca.aviso); }
        return { status: 200, corpo: corpoOk };
      } catch (e) {
        return { status: 500, corpo: { ok: false, erro: e.message } };
      }
    });
    res.status(r.status).json(r.corpo);
  });

  /** Veio produto DIFERENTE do que a NF diz. */
  router.post('/api/triagem/divergente', auth.requerLogin, exigirFotosValidas, recadoAntesDeTriar, async (req, res) => {
    const d = descricaoDivergente(corpo(req), req.usuario);
    // 26/12/2026: as conferencias que a tela faz valem no servidor, como na GOOD — sem elas um envio vazio virava um card sem pedido, sem
    // produto e sem foto (provado: corpo {} respondia ok e gravava)
    const bruto = corpo(req), origemD = require('../../lib/triagem-tem-origem').conferirOrigem(bruto);
    if (!origemD.ok) return res.status(origemD.status).json({ ok: false, sem_origem: true,
      erro: 'Esta triagem nao tem pedido, rastreio nem NF. Bipe o RASTREIO da etiqueta de devolucao (o codigo grande da etiqueta do marketplace).' });
    if (!String(bruto.produto_correto_sku || '').trim()) return res.status(400).json({ ok: false, erro: 'produto_correto_sku obrigatorio (SKU do que voltou)' });
    const fotosD = Array.isArray(bruto.fotos) ? bruto.fotos : (Array.isArray(bruto.problema_fotos) ? bruto.problema_fotos : []);
    if (fotosD.length < 3) return res.status(400).json({ ok: false, erro: 'Minimo 3 fotos obrigatorias (recebido: ' + fotosD.length + ')' });
    // b497 (Codex #411): a tela monta itens_devolvidos com os itens ESPERADOS da NF que foram bipados;
    // no divergente o que voltou e o produto_correto_*, entao a lista nao pode ser gravada (a GOOD tambem nao grava).
    delete d.itens_devolvidos;
    /* b822 (V-34, Codex 08/12): o produto da linha e o que VOLTOU (produto_correto_*), como a GOOD grava (server.js,
       /api/triagem/divergente). A tela manda produto_sku/produto_titulo = os da NOTA, e aqui eles iam direto pro banco:
       o card e a NF de devolucao saiam com a peca da nota, e so a descricao citava a que voltou. De-para tambem no que
       voltou (b258/b512: o SKU atual e o que comanda). */
    if (d.produto_correto_sku) {
      let skuVoltou = String(d.produto_correto_sku);
      if (db && typeof db.resolverSku === 'function') {
        try {
          const dp = await db.resolverSku(skuVoltou);
          if (dp && dp.trocado && dp.sku) skuVoltou = dp.sku;
        } catch (e) { /* de-para e ajuda, nunca trava o registro */ }
      }
      d.produto_sku = skuVoltou;
      d.produto_titulo = d.produto_correto_titulo || null;
    }
    const r = await db.registrarTriagem({ ...d, status: 'divergente', funcionario: req.usuario });
    res.json(r.ok ? await completarRegistro(r, d) : r);
  });

  /* b823 (V-35, Codex 08/12): FOTOS QUE FICARAM PENDENTES. O completarRegistro grava a linha e DEPOIS liga as fotos;
     quando essa segunda parte falha, a resposta diz `pendentes: ['problema_fotos']` — e a tela anunciava "+ 3 fotos" e
     limpava a selecao. As fotos ja estao no Storage (as URLs vieram do upload deste servidor); aqui a tela liga de novo
     as mesmas fotos ao registro ja criado. Junta com as que ja estiverem la, sem repetir. Mesma porta de fotos das outras
     rotas (exigirFotosValidas). A GOOD grava as fotos no proprio insert (nao tem esse meio-termo). */
  router.post('/api/triagem/:id/fotos', auth.requerLogin, exigirFotosValidas, async (req, res) => {
    const b = corpo(req);
    const novas = (Array.isArray(b.fotos) ? b.fotos : []).filter((f) => typeof f === 'string' && f);
    if (!novas.length) return res.status(400).json({ ok: false, erro: 'nenhuma foto pra anexar' });
    const atual = await db.obterTriagem(req.params.id);
    if (!atual.ok) return res.status(atual.erro === 'triagem nao encontrada' ? 404 : 502).json({ ok: false, erro: atual.erro });
    const ja = Array.isArray(atual.registro.problema_fotos) ? atual.registro.problema_fotos : [];
    const todas = Array.from(new Set(ja.concat(novas)));
    const u = await db.atualizarTriagem(req.params.id, { problema_fotos: todas });
    if (!u.ok) return res.status(502).json({ ok: false, erro: u.erro });
    res.json({ ok: true, fotos: todas.length });
  });

  /** Chegou com defeito mas o estoquista CONSERTOU: entra como aprovado,
   *  com o registro do conserto na descricao. Se usou peca de outra
   *  unidade em defeito, marca a retirada (canibalizacao). */
  router.post('/api/triagem/consertado', auth.requerLogin, exigirFotosValidas, recadoAntesDeTriar, async (req, res) => {
    const d = corpo(req);
    // b461 (Codex, P2): o "Consertei" grava aprovado pelo mesmo caminho — mesma trava
    const origemC = require('../../lib/triagem-tem-origem').conferirOrigem(d);
    if (!origemC.ok) return res.status(origemC.status).json({ ok: false, erro: origemC.erro, sem_origem: true });
    const problema = String(d.descricao || d.problema_descricao || '').trim();
    if (!problema) return res.status(400).json({ ok: false, erro: 'descreva o que estava com defeito' });
    const peca = String(d.peca || '').trim();
    const doador = d.doador_id ? Number(d.doador_id) : null;
    const texto = `CONSERTADO por ${req.usuario}: ${problema}` +
      (peca ? ` | peca usada: ${peca}` : '') +
      (doador ? ` | retirada do defeito #${doador}` : '');

    // 22/12/2026 (auditoria do Codex A291: "O conserto pode terminar sem registrar de onde veio a peca") — a retirada do
    // doador era gravada DEPOIS do conserto e o resultado, ignorado (o helper nao lanca: devolve { ok: false }). Agora
    // vem ANTES e e conferida; sem gravar, o conserto nao e criado. Repetir nao duplica (lib/retirada-do-doador.js).
    if (doador) {
      const opConserto = String(d.operacao_id || '').trim().slice(0, 64);
      const ret = await require('../../lib/retirada-do-doador').anotarRetirada(db.cliente(), db.tabelas.pecasRetiradas, {
        defeitoId: doador, peca: peca || problema, quem: req.usuario,
        // o destino (o texto que a ficha do doador mostra) e gravado SEMPRE; a identidade do conserto (a `operacao_id` da
        // tela, a mesma no reenvio) entra nele quando vem — sem ela nao ha como reconhecer repeticao: grava a sua, como antes
        usadaEm: String(d.shipment_id || d.nf_chave || d.order_id || d.nf_numero || d.magalu_protocolo || '') + (opConserto ? ' [' + opConserto + ']' : ''),
        semIdentidade: !opConserto });
      if (!ret.ok) {
        return res.status(503).json({ ok: false, erro: 'nao consegui anotar de qual peca com defeito saiu a parte (#' + doador + ') — o conserto NAO foi gravado, tente de novo' });
      }
    }
    const r = await db.registrarTriagem({
      ...d, status: 'aprovado', funcionario: req.usuario, problema_descricao: texto,
    });
    if (!r.ok) return res.json(r);
    // b497 (Codex #411): este fluxo tambem recebe itens_devolvidos da tela
    res.json({ ...(await completarRegistro(r, d)), consertado: true });
  });

  /** Ha outras unidades do mesmo SKU guardadas em defeito? */
  router.get('/api/defeitos/por-sku', auth.requerLogin, async (req, res) => {
    res.json(await db.defeitosDoSku(req.query.sku));
  });

  /** Lancar produto com defeito no estoque (o "+ Lançar produto com
   *  defeito" da tela). Valida o SKU no Bling antes de gravar. */
  router.post('/api/defeitos/adicionar', auth.requerLogin, exigirFotosValidas, async (req, res) => {
    // ═══════════════════════════════════════════════════════════════════
    // b110 - A TELA MANDA OUTROS NOMES. Ela envia {defeito, qtd} e eu lia
    // {descricao, quantidade}: a descricao do defeito virava NULL e a
    // quantidade voltava pra 1, sempre. Por isso o card do estoque de
    // defeitos aparecia sem o problema escrito. Aceito os dois nomes.
    // ═══════════════════════════════════════════════════════════════════
    const b = corpo(req);
    const sku = b.sku;
    const localizacao = b.localizacao;
    const descricao = b.descricao || b.defeito || null;
    const quantidade = Math.max(1, parseInt(b.quantidade || b.qtd, 10) || 1);   // 26/12: numero inteiro, no minimo 1 (como na GOOD)
    if (!sku || !localizacao) {
      return res.status(400).json({ ok: false, erro: 'informe ao menos sku e localizacao' });
    }
    // b258 (regra dele: "é esse o SKU que vai comandar") - o de-para vale
    // TAMBEM ao GRAVAR: sem isto a peca entra no estoque de defeitos com o
    // codigo aposentado do anuncio Full, o alerta de canibalizacao nao casa
    // com as unidades do codigo atual e a NF de devolucao sai com um SKU que
    // nao existe mais no cadastro.
    let skuUsar = String(sku);
    if (db && typeof db.resolverSku === 'function') {
      try {
        const dp = await db.resolverSku(skuUsar);
        if (dp && dp.trocado && dp.sku) skuUsar = dp.sku;
      } catch (e) { /* de-para e ajuda, nunca trava o registro */ }
    }
    const prod = await bling.buscarProdutoPorSku(skuUsar);
    const exato = prod.ok ? prod.exato : null;

    // b137 - MESMA TRAVA DE KIT DA GOOD. O filtro da busca e conveniencia;
    // aqui e o ponto que nao depende do estoquista reparar na tela.
    if (exato && exato.id) {
      try {
        const rDet = await bling.chamarBling('/produtos/' + exato.id);
        const det = (rDet.ok && rDet.data && rDet.data.data) || null;
        const comps = extrairComponentes(det);   // b180 - tolerante ao formato
        const fmtDet = String((det && det.formato) || '').toUpperCase();
        if (det && det.id) FORMATO_CACHE_set(det.id, comps.length > 0 ? 'E' : (fmtDet || 'S'));
        // b175 (P1 da review do Codex no PR #2) - a busca resolve o formato
        // de ate 12 candidatos; o que passar disso chega aqui SEM veredito.
        // Entao a trava — que ja baixa o detalhe e nao depende do
        // estoquista reparar na tela — passa a barrar tambem o PAI DE
        // VARIACAO ('V'), que antes so era filtrado na busca: lancar
        // defeito nele bagunca o estoque de todos os filhos.
        if (fmtDet === 'V') {
          return res.status(400).json({
            ok: false,
            erro: '"' + (exato.codigo || sku) + '" e um produto PAI de variacoes, nao uma peca.'
              + ' Escolha a variacao exata (cor/tamanho) que esta com defeito — e ela que'
              + ' existe na prateleira e no estoque.',
            variacao_pai: true,
          });
        }
        const ehKit = comps.length > 0 || fmtDet === 'E';
        if (ehKit) {
          // b166/b180 - componentes ESTRUTURADOS (resolvendo id -> SKU),
          // pra tela oferecer a explosao em N unidades do produto simples
          const resolucao = await resolverComponentes(comps);
          const componentesDet = resolucao.itens;
          const sugestoes = componentesDet.map(c => c.quantidade + 'x ' + c.sku);
          return res.status(400).json({
            ok: false,
            erro: '"' + (exato.codigo || sku) + '" e um KIT, nao um produto simples.'
              + (sugestoes.length ? ' Ele e composto por ' + sugestoes.join(' + ') + '.' : '')
              + ' Lance o defeito no produto simples - e ele que existe na prateleira,'
              + ' no estoque e na nota fiscal.',
            kit: true, componentes: sugestoes,
            kit_sku: exato.codigo || sku,
            componentes_det: componentesDet,
            // b181 - a tela precisa saber que a composicao veio INCOMPLETA
            composicao_completa: resolucao.faltando === 0,
            componentes_faltando: resolucao.faltando,
          });
        }
      } catch (e) { /* Bling fora do ar nao pode travar o galpao */ }
    }
    // b113 - FOTOS TAMBEM NO LANCAMENTO. Antes so a triagem do pacote
    // gerava foto, e a peca lancada a mao ficava sem prova nenhuma do
    // estado dela. Elas vao pra mesma coluna (problema_fotos), entao a
    // ficha mostra as duas origens no mesmo carrossel.
    const fotos = Array.isArray(b.fotos) ? b.fotos.filter(Boolean) : [];
    let r = await db.registrarTriagem({
      tipo: 'defeito_estoque', status: 'concluido',
      produto_sku: exato ? exato.codigo : skuUsar,   // b258 - SKU atual manda
      produto_titulo: exato ? exato.nome : null,
      problema_descricao: descricao || null,
      localizacao, defeito_qtd: Number(quantidade || 1),
      funcionario: req.usuario,
    });
    // as fotos vao num segundo passo, pelo mesmo caminho da triagem
    if (r.ok && fotos.length) r = await completarRegistro(r, { problema_fotos: fotos });
    // b114 - devolve o que FICOU GRAVADO. A tela mostra isso na hora, entao
    // se a descricao nao entrar da pra ver no ato, e nao dias depois ao
    // abrir a ficha.
    // b122 - devolve tambem o produto e o NUMERO da peca: e o que a
    // etiqueta 10x15 imprime. Sem isso ela saia com "SKU: -".
    if (r.ok && r.registro) {
      r.peca_id = r.registro.id;
      r.sku = r.registro.produto_sku;
      r.nome = r.registro.produto_titulo;
      r.ean = exato ? (exato.gtin || exato.ean || null) : null;
      r.gravado = {
        defeito: r.registro.problema_descricao || null,
        quantidade: r.registro.defeito_qtd,
        fotos: Array.isArray(r.registro.problema_fotos) ? r.registro.problema_fotos.length : 0,
      };
    }
    res.json({ ...r, sku_validado_no_bling: !!exato });
  });

  // b71 - o atalho 307 pra /api/triagem/identificar SAIU daqui.
  // A rota /api/devolucao/identificar agora e a da GOOD de verdade
  // (lib-AMB/identificar-AMB.js), que devolve o formato que a tela le:
  // data.order, data.nf, data.metodo, data.eh_devolucao.

  /** O estoquista leu o recado. */
  router.post('/api/recado/:id/ciente', auth.requerLogin, async (req, res) => {
    res.json(await db.marcarCiente(req.params.id, req.usuario));
  });

  /**
   * A tela chama /health no boot e mostra `server v{version}` no topo.
   * O meu devolvia so {ok, modulo} — sem o campo `version` a tela
   * escrevia "server v?". Agora responde o que ela le.
   * A versao vem por injecao quando o app passar (deps.versao); enquanto
   * nao passar, usa a constante abaixo — se voce ver um numero velho no
   * topo da tela, e esta linha que precisa subir junto.
   */
  const VERSAO_MODULO = (deps && deps.versao) || 'AMB b68';
  router.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'amb-devolucoes',
      version: VERSAO_MODULO,
      integrations: {
        bling: !!(bling.temToken && bling.temToken()),
        supabase: !!(db.ligado && db.ligado()),
      },
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  // b62 - ROTAS /api/admin/* QUE O PAINEL DA GOOD CHAMA
  // A b61 trouxe as 13 do modulo rotas-admin-nf. Estas outras moram no
  // server.js da GOOD e a AMB ja tem o equivalente com OUTRO NOME —
  // entao aqui e so traduzir nome e formato.
  // ═══════════════════════════════════════════════════════════════════

  /** As 3 filas de uma vez, no formato que o painel espera. */
  // ⚠️ b465 - CARD ORFAO x "A ESPREITA": de onde o pacote provavelmente veio.
  // O estoquista bipou o codigo de barras do PRODUTO em 3 pacotes (Girassol,
  // 30/09) e os cards nasceram so com SKU e quantidade. A trava (b459) impede
  // que se repita; esta rota ajuda com os que JA existem: casa o SKU do orfao
  // com as devolucoes que o sistema esperava e mostra o rastreio pra triar
  // de novo. E sugestao — quem decide e o dono. Ver lib/orfaos-sugerir-origem.
  router.get('/api/admin/orfaos', auth.requerAdmin, async (req, res) => {
    try {
      const { sugerirOrigem } = require('../../lib/orfaos-sugerir-origem');
      const [apr, prob, div, conc] = await Promise.all(
        ['aprovado', 'problema', 'divergente', 'concluido'].map((status) => db.listarFila({ status, limite: 300 })));
      const lista = (r) => (r && r.ok && Array.isArray(r.registros)) ? r.registros : [];
      const todos = [...lista(apr), ...lista(prob), ...lista(div), ...lista(conc)];
      const esp = (typeof deps.espreitaMontada === 'function' ? deps.espreitaMontada() : null);
      if (!esp) {
        return res.json({ ok: false, erro: 'o "a espreita" ainda nao foi montado nesta subida: abra o painel (ou /api/espreita) e tente de novo em 1 min' });
      }
      const aCaminho = [...(esp.em_transito || []), ...(esp.entregues || [])];
      // "ja triado" = existe card com o mesmo pedido ou rastreio (sem consulta extra)
      const pedidos = new Set(todos.map((c) => String(c.order_id || '')).filter(Boolean));
      const rastreios = new Set(todos.map((c) => String(c.tracking || c.shipment_id || '')).filter(Boolean));
      const jaTriado = (it) => (it.pedido && pedidos.has(String(it.pedido))) || (it.tracking && rastreios.has(String(it.tracking)));
      const r = sugerirOrigem(lista(apr), aCaminho, { jaTriado });
      res.json({ ok: true, empresa: deps.chaveDados || null, a_caminho: aCaminho.length, ...r });
    } catch (e) { res.status(500).json({ ok: false, erro: String(e.message || e) }); }
  });

  router.get('/api/admin/devolucoes', auth.requerAdmin, async (req, res) => {
    try {
      // b658 - nivelar por cima (GOOD 31/10): canal pelo NUMERO DO PEDIDO.
      // Registro antigo 'mercadolivre' (ou sem canal) com pedido de outro
      // formato ja aparecia CERTO na lista da GOOD e ficava errado/sem
      // origem aqui — mesma peca, mesmo ponto (depois do parcial, antes
      // dos marcadores), sem tocar o banco.
      const { corrigirMarketplaceExibido } = require('../../lib/marketplace-exibido');
      const [apr, prob, div] = await Promise.all([
        db.listarFila({ status: 'aprovado', inteira: true }),   // (A310) a fila INTEIRA: as 80 mais recentes escondiam a pendencia antiga
        db.listarFila({ status: 'problema', inteira: true }),
        db.listarFila({ status: 'divergente', inteira: true }),
      ]);
      // 17/12/2026 (auditoria do Codex A309: "O painel da fabrica mostra fila vazia quando o Supabase falha"): a fila que NAO
      // veio nao e fila vazia. Antes a falha de uma das 3 leituras virava lista vazia com sucesso e total menor — o admin via
      // "nada pra emitir". Agora: a fila que falhou fica identificada (`filas_incompletas`, com o erro), mostra a ULTIMA lista
      // boa dela com a hora (`desde`) — ou nenhuma, dita como "sem dados" — e o `total` consolidado e suspenso (null) ate as 3
      // voltarem. Todas falharam e nao ha lista guardada: erro (503), nunca "0".
      const filasIncompletas = [];
      const lista = (r, fila) => {
        const chave = String(deps.chaveDados || '') + '|' + fila;
        if (r && r.ok && Array.isArray(r.registros)) { _ultimaFilaBoa.set(chave, { registros: r.registros, em: new Date().toISOString() }); return r.registros; }
        const guardada = _ultimaFilaBoa.get(chave);
        filasIncompletas.push({ fila, erro: String((r && r.erro) || 'a leitura falhou'), desde: guardada ? guardada.em : null });
        return guardada ? guardada.registros : [];
      };
      let aprovadas = lista(apr, 'aprovado'), problemas = lista(prob, 'problema'), divergentes = lista(div, 'divergente');
      if (filasIncompletas.length === 3 && filasIncompletas.every((f) => !f.desde)) {
        return res.status(503).json({ ok: false, filas_incompletas: filasIncompletas, erro: 'nao consegui ler as filas do banco (' + filasIncompletas[0].erro + ') — tente de novo' });
      }
      // b606 - nivelar por cima (GOOD v4.67): devolucao que volta em VARIAS CAIXAS. Cruza os pedidos com a captura DESTA
      // empresa (devolucoes_capturadas, empresa = chaveDados) e anota `parcial` (CAIXA 1/2 + aviso no card). Falha aqui so
      // deixa sem o selo — a lista sai igual.
      try {
        const abertas = aprovadas.concat(problemas, divergentes);
        const pedidos = [...new Set(abertas.map((d) => d.order_id).filter(Boolean))];   // (Codex #703) sem corte: a fila vem inteira, o cruzamento vai em lotes
        const cliente = (typeof db.conectar === 'function') ? db.conectar() : null;
        if (pedidos.length && cliente && deps.chaveDados) {
          // shipment/rastreio sao os nomes GRAVADOS na captura: sem eles, 2 registros do mesmo pacote viram 2 caixas
          const lotes = []; for (let i = 0; i < pedidos.length; i += 200) lotes.push(pedidos.slice(i, i + 200));
          const cap = [];
          for (const lote of lotes) {
            const { data: c1, error: errCap } = await cliente.from('devolucoes_capturadas')
              .select('pedido, marketplace, tipo_tiktok, status, shipment, rastreio, visto_por_ultimo, claim_id:cru->>claim_id, return_sn:cru->>return_sn, no_cd_ml:cru->>no_cd_ml, produto_qtd')   // 14/10: etiqueta trocada na mesma claim; b812: unidades da venda (ML)
              .eq('empresa', deps.chaveDados).in('pedido', lote);
            if (errCap) throw new Error(errCap.message || String(errCap));
            cap.push(...(c1 || []));
          }
          // as irmas JA CONCLUIDAS contam como caixa recebida (senao emitir uma e recarregar devolve a outra pra
          // "aguardando"); entram so na conta, nao na resposta. b609 (Codex): buscadas PELOS PEDIDOS ativos — a janela
          // global de 200 (listarFila) perdia irma antiga e o card ficava "aguardando outra caixa" com todas ja aqui.
          const conc = [];
          for (const lote of lotes) {
            const { data: c2, error: errConc } = await cliente.from(db.tabelas.devolucoes)
              .select('*').eq('status', 'concluido').in('order_id', lote);
            if (errConc) throw new Error(errConc.message || String(errConc));
            conc.push(...(c2 || []));
          }
          // Codex #675: a triagem guardada (fila que falhou) pode ja ter sido concluida — o registro vivo vence, senao a
          // mesma caixa conta 2x em anotar() e "1 de 2" vira "todas chegaram".
          const idsConc = new Set((conc || []).map((d) => d.id));
          const todas = abertas.filter((d) => !idsConc.has(d.id)).concat(conc || []);
          const devParcial = require('../../lib/devolucao-parcial');
          const anotadas = new Map(devParcial.anotar(todas, devParcial.esperadoDeCapturadas(cap || [])).map((d) => [d.id, d]));
          const trocar = (l) => l.map((d) => anotadas.get(d.id) || d);
          aprovadas = trocar(aprovadas); problemas = trocar(problemas); divergentes = trocar(divergentes);
        }
      } catch (e) { console.warn('[ADMIN] cruzamento de entrega parcial falhou:', e.message || e); }
      res.json({
        // b607 - nivelar por cima (GOOD b200): decodifica os marcadores das ESTORNADAS (so_rascunho, dep_sugerido, data_origem)
        // — sem isso o caso de estornada sem retorno abria o Gerar NF liberando a emissao e no deposito GERAL.
        ok: true,
        aprovadas: _marcadoresEstornada(aprovadas.map(corrigirMarketplaceExibido)),   // b658 - canal pelo pedido
        problemas: _marcadoresEstornada(problemas.map(corrigirMarketplaceExibido)),
        divergentes: _marcadoresEstornada(divergentes.map(corrigirMarketplaceExibido)),
        total: filasIncompletas.length ? null : aprovadas.length + problemas.length + divergentes.length,   // (A309) incompleto: sem total
        filas_incompletas: filasIncompletas,
      });
    } catch (e) {
      res.status(500).json({ ok: false, erro: String(e.message || e) });
    }
  });

  /** Recados: mesma coisa, so o nome muda (singular na GOOD). */
  // ═══ b245 - DE-PARA DE SKU (so admin cadastra; qualquer login consulta) ═══
  router.get('/api/admin/sku-depara', auth.requerAdmin, async (req, res) => {
    res.json(await db.listarDepara());
  });

  router.post('/api/admin/sku-depara', auth.requerLogin, async (req, res) => {
    const s = auth.validarSessao(auth.tokenDaRequisicao(req), 'admin');
    if (!s) return res.status(403).json({ ok: false, erro: 'so o admin liga SKUs' });
    const b = corpo(req);
    const r = await db.salvarDepara({
      sku_antigo: b.sku_antigo || b.antigo,
      sku_atual: b.sku_atual || b.atual,
      produto_id: b.produto_id || null,
      quem: s.usuario || null,
    });
    res.status(r.ok ? 200 : 400).json(r);
  });

  // b259 - previa (GET) e aplicacao (POST) da correcao retroativa. So admin:
  // reescreve o SKU de registros ja gravados.
  router.get('/api/admin/sku-depara/retroativo', auth.requerLogin, async (req, res) => {
    const s = auth.validarSessao(auth.tokenDaRequisicao(req), 'admin');
    if (!s) return res.status(403).json({ ok: false, erro: 'so admin' });
    res.json(await db.corrigirSkusAntigos({ aplicar: false }));
  });

  router.post('/api/admin/sku-depara/retroativo', auth.requerLogin, async (req, res) => {
    const s = auth.validarSessao(auth.tokenDaRequisicao(req), 'admin');
    if (!s) return res.status(403).json({ ok: false, erro: 'so admin' });
    res.json(await db.corrigirSkusAntigos({ aplicar: true }));
  });

  router.delete('/api/admin/sku-depara/:sku', auth.requerLogin, async (req, res) => {
    const s = auth.validarSessao(auth.tokenDaRequisicao(req), 'admin');
    if (!s) return res.status(403).json({ ok: false, erro: 'so o admin remove' });
    res.json(await db.apagarDepara(req.params.sku));
  });

  // b773 (V-02, regra do dono 20/11): RECADO E COISA DE ADMIN — criar, listar, editar e remover. O estoquista so
  // marca "ciente" (rota /api/recado/:id/ciente). Antes, estes aliases do painel exigiam so login, e a GOOD
  // exigia admin: a mesma tela com permissoes diferentes por empresa. Agora as 3 iguais, pelo lado mais fechado.
  router.get('/api/admin/recados', auth.requerAdmin, async (req, res) => {
    res.json(await db.listarRecados({ resolvidos: req.query.resolvidos === '1' }));
  });

  // b219 - EDITAR um recado (texto e/ou identificador). Só admin: o aviso
  // trava a triagem, entao quem muda o texto muda a instrucao do galpao.
  router.put('/api/admin/recado/:id', auth.requerAdmin, async (req, res) => {
    const b = corpo(req);
    const r = await db.editarRecado(req.params.id, {
      identificador: b.identificador || b.chave || null,
      texto: b.texto || null,
    });
    res.status(r.ok ? 200 : 400).json(r);
  });

  router.post('/api/admin/recado', auth.requerAdmin, async (req, res) => {
    const b = corpo(req);
    const identificador = b.identificador || b.chave || b.pedido || b.tracking || null;
    const texto = b.texto || b.recado || null;
    if (!identificador || !texto) {
      return res.status(400).json({ ok: false, erro: 'informe identificador e texto' });
    }
    res.json(await db.criarRecado({ identificador, texto, criadoPor: req.usuario }));
  });

  router.post('/api/admin/recado/:id/remover', auth.requerAdmin, async (req, res) => {
    res.json(await db.resolverRecado(req.params.id));
  });

  /** A espreita e a mesma - o painel so a chama por outro caminho. */
  router.get('/api/admin/espreita', auth.requerAdmin, (req, res) => {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    // ⚠️ b370 - REDIRECT INTERNO CRAVADO NA AMB.
    //
    // O painel da Girassol chamaria `/girassol/api/admin/espreita` e seria
    // mandado pra `/amb/api/espreita` — a rota da AMB, com a sessao errada.
    // O usuario veria um 401 sem explicacao, ou pior: os dados da AMB.
    //
    // 📌 `req.baseUrl` e o prefixo onde ESTE router foi montado ('/amb' hoje,
    // '/girassol' quando ela subir). Vem do Express, nao de configuracao.
    res.redirect(307, (req.baseUrl || '') + '/api/espreita' + qs);
  });

  router.post('/api/admin/espreita/nota', auth.requerAdmin, (req, res) => {
    // ⚠️ b371 (Codex, P1) - O POST IRMAO, QUE EU PERDI.
    //
    // Corrigi o GET logo acima e parei nele. Este POST continuava mandando
    // pra `/amb/api/espreita/nota`: a Girassol gravaria a nota na rota da
    // AMB — e o cookie dela e do `/girassol`, entao ou daria 401 ou, com
    // sessao da AMB aberta no mesmo navegador, GRAVARIA NA EMPRESA ERRADA.
    //
    // 📌 Achar um caso e parar nele e o meu erro mais repetido hoje. A
    // funcao inteira devia ter sido varrida no primeiro apontamento.
    res.redirect(307, (req.baseUrl || '') + '/api/espreita/nota');
  });

  // ═══════════════════════════════════════════════════════════════
  // b332 - APELIDO DE NOME NAO SERVE AQUI, e a review provou os 3 casos.
  //
  // Na b331 eu criei apelidos achando que era o MESMO recurso com nome
  // diferente. Nao era: os nomes parecidos escondem CONTRATOS diferentes,
  // e o apelido faria o chamador da GOOD receber uma resposta que ele nao
  // sabe ler — pior que erro, porque parece sucesso:
  //
  //   produtos/buscar        GOOD devolve { resultados } · AMB { produtos }
  //                          -> toda busca pareceria VAZIA
  //   etiqueta/fila/proximo  GOOD e long-poll { job, restam } | { vazio }
  //                          AMB REMOVE o item e devolve { etiqueta, restam }
  //                          -> cada etiqueta seria CONSUMIDA sem imprimir
  //   nfs-devolucao          GOOD LISTA notas ({ total, notas })
  //                          AMB busca UMA por cliente+sku ({ achou, nf })
  //                          -> recursos diferentes com nome parecido
  //
  // O terceiro eu ja tinha estranhado no PR e escrito que "e o que menos me
  // convence" — mas subi mesmo assim. Devia ter conferido o contrato antes,
  // nao depois.
  //
  // Entao: NADA de apelido por redirect. Paridade de verdade nesses casos e
  // implementar o recurso que falta, com o contrato certo — o que entra nos
  // passos 2 e 3 do plano, um PR por recurso. O unico apelido que fica e o
  // da espreita, que ja existia e onde o contrato E o mesmo.
  // ═══════════════════════════════════════════════════════════════

  return router;
}


return { montar, eanDoProduto, norm };
}

// ⚠️ so a fabrica — sem instancia padrao, pra ninguem usar a velha sem notar
module.exports = { criar };
