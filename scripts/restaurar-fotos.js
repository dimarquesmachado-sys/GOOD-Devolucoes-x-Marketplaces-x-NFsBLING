#!/usr/bin/env node
'use strict';
// 25/12/2026 — DEVOLVE AS FOTOS DAS DEVOLUCOES PRO DEPOSITO, a partir de um pacote do backup ja aberto (docs/BACKUP-E-RESTORE.md).
// Uso:  node scripts/restaurar-fotos.js --pasta=<pacote aberto> [--ensaio=1]
// Cada foto volta pro MESMO caminho (a URL gravada na triagem resolve de novo). Confere a impressao digital de TODAS antes de mandar a 1a, e
// nunca troca foto que ja esta la. Envs: SUPABASE_URL / SUPABASE_KEY, como o servidor.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { BUCKET_FOTOS } = require('../lib/backup-fora');
const { tipoDaImagem } = require('../lib/upload-foto');

async function restaurar({ pasta, ensaio = false, supabase, log = console.log }) {
  const { fotos } = JSON.parse(fs.readFileSync(path.join(pasta, 'fotos.json'), 'utf8')), caminhos = Object.keys(fotos), r = { total: caminhos.length, voltaram: 0, ja_estavam: 0, erros: [] };
  const lerFoto = (c) => { const n = String(fotos[c].arquivo); if (!/^\d+$/.test(n)) throw new Error('nome invalido no pacote'); return fs.readFileSync(path.join(pasta, n)); };
  for (const c of caminhos) {
    let ok = false; try { ok = crypto.createHash('sha256').update(lerFoto(c)).digest('hex') === fotos[c].sha; } catch (e) { ok = false; }
    if (!ok) r.erros.push(c + ': nao esta inteira no pacote');
  }
  if (r.erros.length || ensaio) { log(`[fotos] ${r.total} no pacote, ${r.erros.length} erro(s) — nada foi enviado`); return r; }
  for (const c of caminhos) {
    const buf = lerFoto(c), { error } = await supabase.storage.from(BUCKET_FOTOS).upload(c, buf, { upsert: false, contentType: tipoDaImagem(buf) || 'application/octet-stream' });
    if (!error) r.voltaram++;
    else if (String(error.statusCode || error.status) === '409' || /already exists|duplicate/i.test(String(error.message))) r.ja_estavam++;
    else r.erros.push(c + ': ' + (error.message || error));
  }
  log(`[fotos] ${r.voltaram} voltaram, ${r.ja_estavam} ja estavam, ${r.erros.length} erro(s)`);
  return r;
}
module.exports = { restaurar };

if (require.main === module) {
  const arg = (n) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : ''; };
  const ensaio = arg('ensaio') === '1', { SUPABASE_URL: u, SUPABASE_KEY: k } = process.env;
  if (!arg('pasta') || (!ensaio && !(u && k))) { console.error('uso: --pasta=<pacote aberto> [--ensaio=1] (com SUPABASE_URL e SUPABASE_KEY no ambiente)'); process.exit(1); }
  restaurar({ pasta: arg('pasta'), ensaio, supabase: ensaio ? null : createClient(u, k, { auth: { persistSession: false } }) })
    .then((r) => { r.erros.slice(0, 20).forEach((e) => console.error('  ' + e)); process.exit(r.erros.length ? 1 : 0); }).catch((e) => { console.error('[fotos] ' + e.message); process.exit(1); });
}
