'use strict';
/* 25/12/2026 — AS FOTOS DO E-MAIL VAO DENTRO DELE. O aviso de problema mostrava cada foto pelo endereco publico do Supabase: quem tivesse o
   e-mail (ou o endereco) abria a foto sem login, e com o deposito fechado elas apareceriam quebradas. Agora a foto vai anexada e aparece no
   corpo do mesmo jeito. A que nao deu pra anexar e DITA, com o caminho (abrir o painel) — nunca some calada.

   montar(fotos, baixar) -> { html, anexos }   ·  baixar(caminho) -> Buffer (lanca se nao der)  ·  caminhoDaFoto(url) -> o caminho no deposito, ou null */
const { ehReferenciaDeFoto } = require('./fotos-referencia');
const { tipoDaImagem, EXTENSAO } = require('./upload-foto');
const MARCA = '/storage/v1/object/public/fotos-problema/', MAX_BYTES = 15 * 1024 * 1024;   // teto do e-mail inteiro (o Gmail recusa acima de 25 MB, ja codificado)

function caminhoDaFoto(url) {
  if (!ehReferenciaDeFoto(url)) return null;
  const i = url.indexOf(MARCA); if (i < 0) return null;
  try { return decodeURIComponent(url.slice(i + MARCA.length)); } catch (e) { return null; }
}

async function montar(fotos, baixar) {
  const anexos = []; let html = '', fora = 0, bytes = 0;
  for (const [i, url] of (fotos || []).entries()) {
    let buf = null; const c = caminhoDaFoto(url);
    if (c) { try { buf = await baixar(c); } catch (e) { console.error('[EMAIL] foto ' + (i + 1) + ' nao anexada:', e.message); } }
    const tipo = buf && tipoDaImagem(buf);
    if (!tipo || bytes + buf.length > MAX_BYTES) { fora++; continue; }
    bytes += buf.length;
    const cid = 'foto' + (i + 1) + '@devolucoes';
    anexos.push({ filename: 'foto-' + (i + 1) + '.' + EXTENSAO[tipo], content: buf, contentType: tipo, cid });
    html += `<img src="cid:${cid}" alt="Foto ${i + 1}" style="max-width:200px;max-height:200px;border:2px solid #ddd;border-radius:8px;margin:4px;"/>`;
  }
  if (fora) html += `<p style="color:#b00020;">${fora} foto(s) nao couberam ou nao abriram agora: veja na area admin.</p>`;
  return { html, anexos };
}
module.exports = { montar, caminhoDaFoto };
