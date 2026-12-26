'use strict';
// ═══════════════════════════════════════════════════════════════════
//  lib/corpo-limitado.js — NINGUEM DERRUBA O SERVICO MANDANDO CORPO GIGANTE (26/12/2026)
//
//  O servico e um so pras tres empresas e lia o corpo JSON (ate 12 MB) ANTES de saber quem pedia. Provado com o server.js de verdade,
//  sem login nenhum: 40 envios de 11 MB ao mesmo tempo levaram a memoria de 181 pra 922 MB (no Render, o processo cai e as tres ficam
//  fora) e um JSON com milhoes de niveis prendeu o servidor 1,6 s. Nenhuma tela manda JSON grande: a foto vai por outro caminho
//  (multipart, lib/upload-foto), que so le o arquivo depois de conferir o login.
//
//   · cada corpo: ate 2 MB (antes 12); maior = 413 na hora, pelo tamanho anunciado;
//   · os corpos GRANDES (mais de 64 KB) em leitura ao mesmo tempo: ate 16 MB somados; passou = 503 pro grande que chegou. O corpo
//     normal das telas (poucos KB) nunca entra nessa conta — sob ataque o galpao continua trabalhando;
//   · corpo sem tamanho anunciado conta como o maior possivel; corpo comprimido e recusado (415): poucos KB podem virar MB na leitura, e
//     nenhum dos nossos apps comprime.
//
//  criar(express, { limite?, grande?, teto? }) → middleware (no lugar do express.json global). `middleware.emLeitura()`: pro teste.
// ═══════════════════════════════════════════════════════════════════
const KB = 1024, MB = 1024 * 1024;

function criar(express, o) {
  const op = o || {};
  const limite = op.limite || 2 * MB, grande = op.grande || 64 * KB, teto = op.teto || 16 * MB;
  const ler = express.json({ limit: limite, inflate: false });
  let somados = 0;

  function corpoLimitado(req, res, next) {
    const anunciado = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
    const temCorpo = req.headers['transfer-encoding'] !== undefined || (anunciado !== null && anunciado > 0);
    const peso = anunciado === null || !Number.isFinite(anunciado) ? limite : anunciado;
    // sem corpo, ou que nao e JSON (a foto): o express.json nem le. Maior que o limite: ele recusa pelo tamanho, sem ler
    if (!temCorpo || !req.is('json') || peso <= grande || peso > limite) return ler(req, res, next);
    if (somados + peso > teto) {
      res.set('Connection', 'close');
      return res.status(503).json({ ok: false, erro: 'servidor ocupado com envios grandes — tente de novo em instantes' });
    }
    somados += peso;
    let solto = false;
    const soltar = () => { if (!solto) { solto = true; somados -= peso; } };
    res.on('close', soltar);   // quem pediu foi embora no meio
    return ler(req, res, (err) => { soltar(); next(err); });
  }
  corpoLimitado.emLeitura = () => somados;
  return corpoLimitado;
}

module.exports = { criar };
