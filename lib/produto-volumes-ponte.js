'use strict';
// lib/produto-volumes-ponte.js
//
// 21/12/2026 - O PRODUTO EM MAIS DE UM VOLUME (docs/PRODUTO-VOLUMES.md). O GH1T vem em 2 caixas com o mesmo EAN: o volume 1
// e o codigo de sempre (EAN/SKU), do 2o em diante o codigo e `SKU-parteN`. Quantos volumes cada produto tem fica no
// Mover-Pedidos (o campo Volumes do Bling entra sozinho; o admin marca por cima) — aqui so se PERGUNTA, pela ponte de sempre
// (MOVER_PEDIDOS_URL/KEY, a mesma do produto-por-ean-ponte): `GET /<pasta-do-checkout>/produto-volumes?skus=A,B`, que responde
// do registro de la, sem chamar o Bling. A triagem (public/js/bipagem.js, o mesmo das 3 empresas) usa pra esperar o EAN e cada
// `SKU-parteN` de uma unidade antes de conta-la.
//
// Saidas de volumesNoMoverPedidos (matriz):
//   { ok: true, volumes: { SKU: n } }          — n de 1 a 9; SKU sem numero valido na resposta fica FORA (nao vira 1)
//   { ok: false, motivo, ponte_fora: true }   — ponte nao configurada, servico fora, HTTP de erro, sem JSON, o "nao sei" de la
//   { ok: false, motivo }                      — skus invalidos / empresa fora do registro
// NUNCA lanca. Quem chama trata qualquer ok:false como "nao sei" — nunca como "1 volume".

const { chamarMoverPedidos } = require('./tiktok-ponte');
const { pastaDoCheckout } = require('./produto-por-ean-ponte');

const MAX_SKUS = 50;
const MAX_VOLUMES = 9;

function listaDeSkus(entrada) {
  const vistos = new Set(), lista = [];
  for (const s of String(entrada || '').split(',')) {
    const x = s.trim();
    if (!x || x === '-' || x.length > 60 || vistos.has(x.toUpperCase())) continue;
    vistos.add(x.toUpperCase()); lista.push(x);
  }
  return lista;
}

async function volumesNoMoverPedidos(chaveEmpresa, skus, opts) {
  const lista = Array.isArray(skus) ? listaDeSkus(skus.join(',')) : listaDeSkus(skus);
  if (!lista.length || lista.length > MAX_SKUS) return { ok: false, motivo: 'skus: de 1 a ' + MAX_SKUS };
  let pasta;
  try { pasta = pastaDoCheckout(chaveEmpresa); } catch (e) {
    return { ok: false, motivo: 'empresa fora do registro: ' + String(chaveEmpresa) };
  }
  const r = await chamarMoverPedidos('/' + pasta + '/produto-volumes', { skus: lista.join(',') }, { timeoutMs: (opts && opts.timeoutMs) || 8000 });
  if (!r.ok) {
    if (r.http === 0 && /ponte nao configurada/.test(String(r.erro || ''))) {
      return { ok: false, motivo: 'ponte com o Mover-Pedidos nao configurada (MOVER_PEDIDOS_URL/KEY)', ponte_fora: true };
    }
    const detalhe = (r.corpo && r.corpo.ok === false && r.corpo.erro) ? ': ' + String(r.corpo.erro).slice(0, 120) : (r.erro ? ': ' + String(r.erro).slice(0, 120) : '');
    return { ok: false, motivo: 'Mover-Pedidos nao respondeu (' + (r.http || 'sem conexao') + ')' + detalhe, ponte_fora: true };
  }
  const corpo = (r.corpo && typeof r.corpo === 'object') ? r.corpo : null;
  if (!corpo || corpo.ok !== true || !corpo.volumes || typeof corpo.volumes !== 'object') {
    return { ok: false, motivo: 'Mover-Pedidos respondeu sem os volumes', ponte_fora: true };
  }
  const volumes = {};
  for (const sku of lista) {
    const n = corpo.volumes[sku];
    if (Number.isInteger(n) && n >= 1 && n <= MAX_VOLUMES) volumes[sku] = n;
  }
  return { ok: true, volumes };
}

// GET /api/produto/volumes?skus=A,B → 200 { ok:true, volumes } | 400 | 502 { ok:false, nao_sei:true, motivo }
// `chaveEmpresa`: a chave do registro (lib/empresas) desta montagem.
function registrarRotaVolumes(router, deps) {
  const { requerLogin, chaveEmpresa } = deps || {};
  // sem o login a rota nao sobe (seria aberta); sem a empresa ela sobe e responde "nao sei" (derrubar a montagem da empresa inteira
  // por isto seria pior — a pergunta ao Mover-Pedidos recusa a empresa fora do registro, e a bipagem segue avisando)
  if (typeof requerLogin !== 'function') throw new Error('lib/produto-volumes-ponte: falta requerLogin');
  const perguntar = (deps && deps.volumesNoMoverPedidos) || volumesNoMoverPedidos;
  router.get('/api/produto/volumes', requerLogin, async (req, res) => {
    const lista = listaDeSkus(req.query && req.query.skus);
    if (!lista.length || lista.length > MAX_SKUS) return res.status(400).json({ ok: false, erro: 'skus: de 1 a ' + MAX_SKUS + ', separados por virgula' });
    let r;
    try { r = await perguntar(chaveEmpresa, lista); } catch (e) { r = { ok: false, motivo: String((e && e.message) || e).slice(0, 120) }; }
    if (!r || r.ok !== true) return res.status(502).json({ ok: false, nao_sei: true, motivo: (r && r.motivo) || 'sem resposta' });
    return res.json({ ok: true, volumes: r.volumes });
  });
}

module.exports = { volumesNoMoverPedidos, registrarRotaVolumes, listaDeSkus, MAX_SKUS };
