'use strict';
// b728 — V-01 do ROTEIRO-LIQUIDACAO-2026-11 (auditoria do Codex, 15/11): LER TUDO DO POSTGREST, PAGINA A PAGINA.
//
// O Supabase/PostgREST corta toda consulta em `max-rows` (1000 por padrao) SEM avisar: `select` sem range devolve as
// 1000 primeiras linhas e `error: null`. Relatorio e mapa de pedidos do ciclo liam assim — acima de 1000 linhas o
// relatorio somava menos do que existe e o mapa classificava peca recuperada como "com defeito".
//
// Uso: lerTudo(() => sb.from(T).select('...').eq(...).order('id'), { tamanho: 1000, maximo: 50000 })
//   - `montar` devolve uma consulta NOVA a cada chamada (o builder e mutavel); a ORDEM tem que ser estavel
//     (inclua uma coluna unica, ex.: id), senao paginas por offset podem repetir ou pular linhas;
//   - `tamanho` e o tamanho da pagina (1000 = o teto padrao; os testes usam pequeno pra provar a 2a pagina);
//   - `maximo` e o teto de seguranca (estoura em vez de ler sem fim);
//   - erro em QUALQUER pagina e lancado: parcial silencioso e pior que nada.
async function lerTudo(montar, { tamanho = 1000, maximo = 50000 } = {}) {
  if (typeof montar !== 'function') throw new TypeError('lerTudo: montar precisa ser uma funcao que devolve a consulta');
  const linhas = [];
  for (let de = 0; de < maximo; de += tamanho) {
    const r = await montar().range(de, de + tamanho - 1);
    if (r && r.error) throw Object.assign(new Error(r.error.message || 'erro na leitura'), { causa: r.error, pagina: de / tamanho });
    const pagina = (r && r.data) || [];
    linhas.push(...pagina);
    if (pagina.length < tamanho) return linhas;
  }
  throw new Error('lerTudo: passou de ' + maximo + ' linhas — a consulta precisa de filtro');
}

// Codex A314 (auditoria de 14/12/2026 — "Um novo registro entre paginas repete quantidade e valor"): LER TUDO PELO CURSOR.
//
// O `lerTudo` acima anda por POSICAO (range). Com a lista ordenada da mais nova pra mais velha, uma devolucao triada
// ENTRE duas paginas entra no topo e empurra todo mundo uma casa: a ultima linha da pagina 1 volta como a primeira da
// pagina 2 e e somada duas vezes (pecas e valor do relatorio em dobro). Apagar uma linha no meio faz o contrario: pula uma.
// Aqui a pagina seguinte comeca DEPOIS da ultima linha lida (a data e o id dela), entao o que entra ou sai no meio da
// leitura nao desloca o que falta ler. O que nasce depois de a leitura comecar fica de fora — e a foto de quando comecou.
//
//   montar(cursor) → consulta NOVA, ja com os filtros e a ordem estavel; `cursor` e null na 1a pagina e, nas seguintes,
//                    { data, id } da ultima linha lida (so { id } quando `campoData` e null). Quem monta aplica o corte:
//                    `depoisDe(consulta, cursor, coluna)` pra ordem (data DESC, id DESC), ou `.gt('id', cursor.id)` pra id ASC.
//   - para na pagina VAZIA (nao na pagina curta: o servidor pode ter um teto menor que a pagina pedida);
//   - ultima linha sem data/id: numa pagina CHEIA e erro (nao ha de onde continuar); numa pagina curta, acabou;
//   - linha repetida sai uma vez so; pagina CHEIA sem nenhuma linha nova = o corte nao foi aplicado → erro (nao leio em laco
//     nem devolvo lista cortada); pagina curta sem linha nova = o banco ja entregou tudo, acabou;
//   - erro em qualquer pagina e lancado (o erro do banco vai inteiro em `causa`, e a mensagem e a dele).
async function lerTudoPorCursor(montar, { tamanho = 1000, maximo = 50000, campoData = 'created_at' } = {}) {
  if (typeof montar !== 'function') throw new TypeError('lerTudoPorCursor: montar precisa ser uma funcao que devolve a consulta');
  const linhas = []; const vistos = new Set();
  let cursor = null;
  for (let pagina = 0; linhas.length < maximo; pagina++) {
    const r = await montar(cursor).limit(tamanho);
    if (r && r.error) throw Object.assign(new Error(r.error.message || 'erro na leitura'), { causa: r.error, pagina });
    const lote = (r && Array.isArray(r.data)) ? r.data : [];
    if (lote.length === 0) return linhas;
    const ultima = lote[lote.length - 1];
    const semCursor = !ultima || ultima.id == null || (campoData && ultima[campoData] == null);
    // pagina CHEIA cuja ultima linha nao tem data/id: preciso da proxima e nao tenho de onde continuar → erro
    if (semCursor && lote.length >= tamanho) {
      throw new Error('lerTudoPorCursor: linha sem ' + (campoData ? campoData + '/' : '') + 'id — nao da pra paginar sem repetir ou pular');
    }
    let novas = 0;
    for (const l of lote) {
      const k = (l && l.id != null) ? String(l.id) : null;
      if (k !== null) { if (vistos.has(k)) continue; vistos.add(k); }
      linhas.push(l); novas++;
    }
    if (semCursor) return linhas;   // pagina curta sem cursor: coube tudo numa pagina so
    if (novas === 0) {
      if (lote.length < tamanho) return linhas;
      throw new Error('lerTudoPorCursor: o banco repetiu a pagina inteira — o corte da pagina seguinte nao foi aplicado');
    }
    cursor = campoData ? { data: ultima[campoData], id: ultima.id } : { id: ultima.id };
  }
  throw new Error('lerTudoPorCursor: passou de ' + maximo + ' linhas — a consulta precisa de filtro');
}

module.exports = { lerTudo, lerTudoPorCursor };
