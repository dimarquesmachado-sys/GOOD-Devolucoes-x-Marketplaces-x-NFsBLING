'use strict';
// A VENDA PELA NOTA, quando o marketplace achou o envio mas nao entregou o pedido.
//
// 30/12/2026 — o dono (GOOD): o funcionario bipou o Ref. ID de uma etiqueta do Mercado Livre e nao conseguiu seguir. A
// busca achou o envio e a nota fiscal dele (o ML entrega a chave da nota pelo envio), mas nao conseguiu o pedido: a tela
// mostrou so o aviso "Nao foi possivel obter detalhes da venda no ML" — sem produto, sem triagem. Digitando o numero da
// nota que aparecia ali, a venda veio inteira. "pq acha a nota fiscal do ref id, e ja nao pesquisa automaticamente e
// mostra ja a venda?"
//
// Com a chave da nota em maos, o caminho e o mesmo de quem bipa a chave da DANFE: a nota no Bling tem os itens, o
// numero do pedido na loja e o nome do cliente. Esta peca faz esse passo e devolve a nota e o pedido no MESMO formato
// que a busca pela chave/numero ja devolve (a tela e a triagem nao mudam).
//
// "Nao sei" nao e "nao existe": se o Bling nao respondeu, ou a nota nao foi achada, devolve null — quem chamou mantem
// o que ja tinha (a nota do ML e o aviso), sem inventar pedido.
//
// Vale pras tres empresas: recebe por parametro as duas funcoes do Bling de quem chama.

async function vendaPelaNota(nfData, dep) {
  const chave = String((nfData && nfData.chaveAcesso) || '').replace(/\D/g, '');
  if (chave.length !== 44) return null;
  const numero = String(parseInt(chave.substr(25, 9), 10));
  let idNF = (nfData && nfData.idBling) || null;
  if (!idNF) {
    try { idNF = await dep.resolverIdNFPorChave(numero, chave); } catch (e) { idNF = null; }
  }
  if (!idNF) return null;
  let r = null;
  try { r = await dep.buscarNFePorId(idNF); } catch (e) { r = null; }
  const nf = (r && r.ok && r.data && r.data.data) ? r.data.data : null;
  if (!nf) return null;
  // a nota que voltou tem que ser a da chave: id errado nao vira venda de outro cliente. (Codex #753) Nota SEM chave tambem
  // nao serve: quem achou o id procurou por numero e serie numa janela de datas, e so a chave igual PROVA que e esta nota.
  const chaveBling = String(nf.chaveAcesso || '').replace(/\D/g, '');
  if (chaveBling !== chave) return null;

  const itens = Array.isArray(nf.itens) ? nf.itens.map((it) => ({
    titulo: it.descricao || null,
    sku: it.codigo || null,
    ean: it.gtin || null,
    quantidade: it.quantidade || null,
    valor: it.valor || null,
    unidade: it.unidade || null,
    produto_id: (it.produto && (it.produto.id || it.produto.produtoId)) || it.produtoId || null,
  })) : [];
  const nome = (nf.contato && nf.contato.nome) ? nf.contato.nome : null;
  const primeiro = itens.length ? itens[0] : null;
  return {
    nf: {
      fonte: 'bling',
      numero: nf.numero,
      serie: nf.serie,
      chaveAcesso: chave,
      valor: nf.valorNota,
      dataEmissao: nf.dataEmissao,
      linkDanfe: nf.linkDanfe,
      linkPdf: nf.linkPDF,
      linkXml: nf.xml,
      idBling: nf.id,
      numeroPedidoLoja: nf.numeroPedidoLoja,
      situacao: nf.situacao,
      itens,
    },
    // sem numero do pedido na nota nao ha pedido pra mostrar (a triagem precisa dele)
    // `so_da_nota` (Codex #753): este pedido NAO veio do marketplace — nao tem reclamacao, cancelamento nem etiquetas dele.
    // Quem classifica o motivo da devolucao por esses campos tem que pular: campo ausente aqui e "nao sei", nao "nao houve".
    order: nf.numeroPedidoLoja ? {
      so_da_nota: true,
      id: nf.numeroPedidoLoja,
      pack_id: null,
      buyer: { id: null, first_name: nome, last_name: '', nickname: null },
      order_items: primeiro
        ? [{ unit_price: Number(primeiro.valor) || null, quantity: null, item: { id: null, title: null, seller_sku: null } }]
        : [],
    } : null,
  };
}

module.exports = { vendaPelaNota };
