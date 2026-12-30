# MDF-e · regras de validação da SEFAZ (pesquisa de 2026-12-30)

Fonte: MOC Online do MDF-e mantido pela SEFAZ-PR (`http://moc.sped.fazenda.pr.gov.br/MDFe/`,
páginas `VisaoGeral`, `RegrasDeValidacao`, `RecepcaoEventoCancelamento` e `EventosEspecificos`),
indicado pelo portal nacional (`https://dfe-portal.svrs.rs.gov.br/Mdfe/Documentos`). O espelho se
diz material de apoio; os PDFs das notas técnicas (NT 2020.001 v1.04, NT 2024.001 v1.02,
NT 2025.001 v1.03, NT 2026.001) e o Anexo I do MOC 3.00b não abriram pelo portal (links "#").
Os números das regras abaixo são os do MOC. Itens marcados **(conferir)** precisam da NT oficial
ou da homologação real antes de valerem como regra do FrotaK.

Para o FrotaK, o emitente é a transportadora: `tpEmit` 1 (prestador de serviço de transporte),
modal rodoviário.

## Documentos

- F14/638: com `tpEmit` 1, o grupo de NF-e não pode ir. O MDF-e da transportadora lista só CT-e.
  O MDF-e de carga própria (`tpEmit` 2) lista NF-e e não pode listar CT-e (F15/639).
- F30/601 chave válida; F30a/518 CT-e de até 6 meses; F31/671 CT-e existente na SEFAZ; F33/673 CT-e
  não cancelado; F28/668 sem CT-e repetido.
- "Carga lotação" nas regras = MDF-e com um só documento em `infDoc`.

## Pagamento do frete, produto predominante e lotação

- F55b/302: modal rodoviário, `tpEmit` 1, com um só documento: `infPag` obrigatório ("As
  informações de pagamento devem ser informadas para carga lotação").
- F113a/303: RNTRC de TAC ou equiparado: dados bancários e de pagamento obrigatórios.
- Conferências do `infPag`: soma dos componentes = valor do contrato (F58/746), parcelas com três
  dígitos e em sequência (F59/735), sem vencimento antes da emissão (F60/736), datas crescentes
  (F61/737), parcelas + adiantamento = contrato (F62/738), sem adiantamento à vista (F63/739); a
  prazo pede parcelas (F52/724) e à vista não aceita (F53/729).
- F54/725: produto predominante (`prodPred`) informado no rodoviário com `tpEmit` 1.
- F55a/301: com um só documento, o NCM do produto predominante é obrigatório.
- F55/726: com um só documento, `infLotacao` (CEP ou coordenadas de carregamento e
  descarregamento) informado.

## CIOT, contratante e vale-pedágio

- F113/684: rodoviário com `tpEmit` 1: grupo `infCIOT` informado ("CIOT deverá ser informado").
  A NT 2026.001 (29/05/2026, Ajuste SINIEF 03/2026) obriga o CIOT no transporte por conta de
  terceiros mediante remuneração. **(conferir o texto e a vigência da NT 2026.001)**
- F113b/304: RNTRC de TAC ou equiparado: `infCIOT` obrigatório.
- F94/578: sem responsável pelo CIOT nem pagador do vale-pedágio, ao menos um contratante.
- F65/741: com proprietário do veículo informado, um contratante igual ao emitente.
- Proprietário: CPF pede `tpTransp` TAC (F18/743); CNPJ pede ETC ou CTC (F19/744); sem
  proprietário, `tpTransp` não vai (F20/745); proprietário diferente do emitente (F64/740).
- F95/731: com vale-pedágio, a categoria de combinação veicular é obrigatória.
- F91/698: `tpEmit` 1 exige o seguro da carga.

## MDF-e aberto

- F85/611: rejeita se há MDF-e não encerrado do mesmo emitente, mesma placa, mesmo `tpEmit` e mesma
  UF de descarregamento. A FAQ fala em mesmo par de UF de carregamento e descarregamento.
  **(conferir)**
- F86/686: rejeita se o emitente tem MDF-e não encerrado há mais de 30 dias. Não há encerramento
  automático nas regras lidas.
- F87/462 e F88/662: MDF-e da placa aberto há mais de 5 dias, ou no sentido contrário.
- O emitente deve encerrar o MDF-e no fim do percurso (FAQ).

## Encerramento (evento 110112)

- Autor: o emitente (ou o proprietário do veículo, com `indEncPorTerceiro`).
- Data, UF e município do encerramento; município do IBGE e da UF (K02/714, K03/614); data não
  anterior à autorização (K07/615); já encerrado: 609. Sucesso: 132.
- Se o município precisa ser o de descarregamento: não consta nas regras lidas **(conferir)**.

## Cancelamento (evento 110111)

- Até 24 horas depois da autorização (K04/220), salvo liberação do fisco.
- Não cancela MDF-e encerrado (K06/609) nem com circulação registrada (K07/219). Já cancelado: 218.
  Sucesso: 101.
- Em regra, cancela antes do início do transporte (FAQ).
