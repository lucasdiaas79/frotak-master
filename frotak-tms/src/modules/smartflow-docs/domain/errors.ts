// Mensagens para os codigos que o banco devolve nas funcoes do SmartFlow.

const SMARTFLOW_ERRORS: Array<[code: string, message: string]> = [
  ["MODULE_DISABLED", "O SmartFlow documental está desligado para esta empresa."],
  ["SMARTFLOW_ACCESS_DENIED", "Você não tem acesso ao SmartFlow desta empresa."],
  ["SMARTFLOW_PERMISSION_DENIED", "Seu perfil não tem permissão para esta ação no SmartFlow."],
  ["SMARTFLOW_FREIGHT_NOT_FOUND", "Frete não encontrado. Atualize a página e tente de novo."],
  [
    "SMARTFLOW_FREIGHT_NOT_ACTIVE",
    "Este frete já foi encerrado; a classificação fica como estava.",
  ],
  ["SMARTFLOW_FLEET_TYPE_INVALID", "Escolha Frota própria ou Terceiros."],
  [
    "SMARTFLOW_REASON_REQUIRED",
    "Informe o motivo da reclassificação, com pelo menos 8 caracteres.",
  ],
  ["SMARTFLOW_FLEET_TYPE_UNCHANGED", "O frete já está com essa classificação."],
  ["SMARTFLOW_HISTORY_IMMUTABLE", "O histórico documental não pode ser alterado."],
  ["SMARTFLOW_DOCUMENT_TENANT_MISMATCH", "O documento não pertence a um frete desta empresa."],
  [
    "SMARTFLOW_DOCUMENT_REPLACES_INVALID",
    "O documento substituído não é deste frete nem do mesmo tipo.",
  ],
  [
    "SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE",
    "Frete, tipo e referência de um documento emitido não podem mudar.",
  ],
  ["SMARTFLOW_CADASTRO_NOT_FOUND", "Cadastro não encontrado. Atualize a página e tente de novo."],
  ["SMARTFLOW_CADASTRO_KIND_INVALID", "Este cadastro não tem dados fiscais no SmartFlow."],
  // NF-e (Onda 3, demandas 08 e 09)
  [
    "SMARTFLOW_NFE_FREIGHT_CLOSED",
    "Este frete já foi encerrado; as notas fiscais ficam como estavam.",
  ],
  ["SMARTFLOW_NFE_NO_VEHICLE", "Vincule um veículo ao frete antes de anexar a NF-e."],
  [
    "SMARTFLOW_NFE_LOCKED",
    "O CT-e ou o MDF-e deste frete já foi enviado; as NF-e não podem mais mudar.",
  ],
  ["SMARTFLOW_NFE_FILE_INVALID", "O arquivo não foi aceito. Envie de novo pela tela do frete."],
  ["SMARTFLOW_NFE_FILE_MISSING", "O arquivo não chegou ao armazenamento. Envie de novo."],
  ["SMARTFLOW_NFE_FILE_IN_USE", "Este arquivo já está vinculado a outro documento."],
  ["SMARTFLOW_NFE_XML_TOO_LARGE", "O XML passa de 5 MB. Confira se é o XML da NF-e autorizada."],
  [
    "SMARTFLOW_NFE_KEY_INVALID",
    "A chave de acesso não confere: são 44 caracteres e o último é o dígito verificador.",
  ],
  [
    "SMARTFLOW_NFE_MODEL_INVALID",
    "Esta chave não é de NF-e (modelo 55). NFC-e e outros modelos não servem para o frete.",
  ],
  [
    "SMARTFLOW_NFE_KEY_MISMATCH",
    "A chave digitada é diferente da chave do XML. Deixe o campo vazio ou confira a nota.",
  ],
  ["SMARTFLOW_NFE_DENIED", "Esta NF-e foi denegada pela SEFAZ e não pode ser usada no frete."],
  ["SMARTFLOW_NFE_DUPLICATE", "Esta NF-e já está neste frete."],
  [
    "SMARTFLOW_NFE_REPLACE_INVALID",
    "A versão que você quer substituir mudou. Atualize a página e tente de novo.",
  ],
  ["SMARTFLOW_NFE_NOT_FOUND", "NF-e não encontrada. Atualize a página e tente de novo."],
  ["SMARTFLOW_NFE_DECISION_INVALID", "Escolha aprovar ou reprovar."],
  [
    "SMARTFLOW_NFE_STATUS_CHANGED",
    "Outra pessoa mexeu nesta NF-e agora há pouco. A tela foi atualizada; confira e tente de novo.",
  ],
  ["SMARTFLOW_NFE_REASON_TOO_LONG", "O texto passa de 500 caracteres."],
  [
    "SMARTFLOW_NFE_WARNINGS_UNCONFIRMED",
    "Esta NF-e tem avisos. Leia e confirme os avisos para aprovar.",
  ],
  [
    "SMARTFLOW_NFE_REASON_REQUIRED",
    "Informe o motivo com pelo menos 8 caracteres; ele vai para o histórico.",
  ],
  ["SMARTFLOW_NFE_KEY_FROM_XML", "A chave desta NF-e veio do XML e não se troca à mão."],
  // Os mesmos codigos sem o complemento (o detalhe, quando vem, tem mensagem propria).
  ["SMARTFLOW_NFE_XML_INVALID", "O XML da NF-e não foi aceito. Peça o XML original ao remetente."],
  ["SMARTFLOW_NFE_NOT_AUTHORIZED", "A SEFAZ não autorizou esta NF-e."],
  ["SMARTFLOW_NFE_IN_OTHER_FREIGHT", "Esta NF-e já está em outro frete em andamento."],
  [
    "SMARTFLOW_NFE_CHECK_FAILED",
    "A NF-e tem um erro que impede a aprovação. Confira os itens em vermelho.",
  ],
  // Rascunho dos documentos (demanda 10)
  [
    "SMARTFLOW_DRAFT_FREIGHT_CLOSED",
    "Este frete já foi encerrado; os dados dos documentos ficam como estavam.",
  ],
  ["SMARTFLOW_DRAFT_DOC_INVALID", "Documento desconhecido. Use CT-e, CIOT ou MDF-e."],
  ["SMARTFLOW_DRAFT_FIELD_INVALID", "Este campo não pode ser alterado aqui."],
  ["SMARTFLOW_DRAFT_VALUE_INVALID", "O valor não foi aceito. Confira o formato e tente de novo."],
  ["SMARTFLOW_DRAFT_LOCKED", "Este documento já foi enviado; os dados ficam como foram emitidos."],
  // CT-e (Onda 4, demandas 11 a 19)
  [
    "SMARTFLOW_CTE_FREIGHT_CLOSED",
    "Este frete já foi encerrado; o CT-e não pode mais ser emitido.",
  ],
  ["SMARTFLOW_CTE_NOT_REQUIRED", "O CT-e foi dispensado neste frete."],
  ["SMARTFLOW_CTE_NFE_PENDING", "O CT-e sai depois da NF-e aprovada na conferência."],
  [
    "SMARTFLOW_CTE_FOCUS_NOT_READY",
    "A Focus NF deste cliente não está pronta (token, teste ou ambiente). Peça ao administrador da FrotaK para conferir no Central.",
  ],
  [
    "SMARTFLOW_CTE_IN_PROGRESS",
    "O CT-e deste frete já está em processamento. Aguarde a resposta da SEFAZ.",
  ],
  ["SMARTFLOW_CTE_ALREADY_AUTHORIZED", "O CT-e deste frete já está autorizado."],
  [
    "SMARTFLOW_CTE_CHANGED",
    "Os dados do CT-e mudaram depois da conferência. A tela foi atualizada; confira de novo antes de emitir.",
  ],
  [
    "SMARTFLOW_CTE_NOT_READY",
    "O CT-e tem pendências. Resolva os itens da conferência antes de emitir.",
  ],
  [
    "SMARTFLOW_CTE_PAYLOAD_INVALID",
    "Os dados do CT-e não estão completos. Confira a conferência e tente de novo.",
  ],
  [
    "SMARTFLOW_CTE_CONSULT_TOO_SOON",
    "A situação acabou de ser consultada. Aguarde alguns segundos e tente de novo.",
  ],
  ["SMARTFLOW_CTE_NOT_AUTHORIZED", "Só um CT-e autorizado pode ser cancelado ou corrigido."],
  [
    "SMARTFLOW_CTE_CANCEL_REASON",
    "A justificativa do cancelamento precisa ter de 15 a 255 caracteres.",
  ],
  [
    "SMARTFLOW_CTE_CANCEL_IN_PROGRESS",
    "Já há um pedido de cancelamento em andamento para este CT-e. Aguarde a resposta.",
  ],
  [
    "SMARTFLOW_CTE_CANCEL_MDFE",
    "O MDF-e deste frete leva este CT-e: encerre ou cancele o MDF-e antes de cancelar o CT-e.",
  ],
  [
    "SMARTFLOW_CCE_FIELD_BLOCKED",
    "Este campo não pode ser corrigido por carta de correção: valores, impostos, partes, datas e percurso ficam como foram emitidos.",
  ],
  ["SMARTFLOW_CCE_VALUE_INVALID", "O novo valor não foi aceito. Confira o tamanho e o formato."],
  [
    "SMARTFLOW_CCE_IN_PROGRESS",
    "Há uma carta de correção em andamento para este CT-e. Aguarde a resposta.",
  ],
  ["SMARTFLOW_CCE_LIMIT", "Este CT-e já tem 20 cartas de correção, o limite da SEFAZ."],
  // CIOT (Onda 5, demandas 20 a 29)
  ["SMARTFLOW_CIOT_FREIGHT_CLOSED", "Este frete já foi encerrado; o CIOT fica como estava."],
  ["SMARTFLOW_CIOT_NOT_REQUIRED", "O CIOT não é exigido neste frete."],
  [
    "SMARTFLOW_CIOT_MANUAL_ONLY",
    "Neste frete o CIOT é registrado à mão (terceiro com pagamento por instituição habilitada).",
  ],
  ["SMARTFLOW_CIOT_NOT_DIRECT", "Este CIOT foi registrado à mão; a ação não vale para ele."],
  ["SMARTFLOW_CIOT_NOT_MANUAL", "Este CIOT foi declarado na ANTT; use as ações da ANTT."],
  [
    "SMARTFLOW_CIOT_ANTT_NOT_READY",
    "A integração com a ANTT deste cliente não está pronta (certificado, teste ou ambiente). Peça ao administrador da FrotaK para conferir no Central.",
  ],
  [
    "SMARTFLOW_CIOT_CERTIFICATE_EXPIRED",
    "O certificado digital usado na ANTT venceu. Peça ao administrador da FrotaK para trocar no Central.",
  ],
  [
    "SMARTFLOW_CIOT_ID_GENERATOR_MISSING",
    "O gerador oficial do identificador da operação (ANTT) não está instalado no servidor. Avise o suporte da FrotaK.",
  ],
  [
    "SMARTFLOW_CIOT_NOT_READY",
    "O CIOT tem pendências. Resolva os itens da conferência antes de declarar.",
  ],
  [
    "SMARTFLOW_CIOT_CHANGED",
    "Os dados do CIOT mudaram depois da conferência. A tela foi atualizada; confira de novo antes de declarar.",
  ],
  [
    "SMARTFLOW_CIOT_PISO_CONFIRMATION",
    "O piso mínimo do frete não pôde ser calculado. Confirme que conferiu o valor para declarar.",
  ],
  [
    "SMARTFLOW_CIOT_BELOW_PISO",
    "O valor do frete está abaixo do piso mínimo da ANTT. Ajuste o valor antes de declarar.",
  ],
  [
    "SMARTFLOW_CIOT_VALIDATION_BLOCKED",
    "A ANTT não liberou o transportador ou a frota. Veja os motivos na validação.",
  ],
  [
    "SMARTFLOW_CIOT_VALIDATION_REQUIRED",
    "Valide o transportador e a frota na ANTT antes de declarar.",
  ],
  [
    "SMARTFLOW_CIOT_IN_PROGRESS",
    "O CIOT deste frete já está em processamento. Aguarde a resposta da ANTT.",
  ],
  ["SMARTFLOW_CIOT_ALREADY_GENERATED", "Este frete já tem um CIOT gerado."],
  [
    "SMARTFLOW_CIOT_PAYLOAD_INVALID",
    "Os dados do CIOT não estão completos. Confira a conferência e tente de novo.",
  ],
  [
    "SMARTFLOW_CIOT_OPERATION_ID_MISMATCH",
    "O identificador da operação não confere. Atualize a página e tente de novo.",
  ],
  [
    "SMARTFLOW_CIOT_CONSULT_TOO_SOON",
    "A situação acabou de ser consultada. Aguarde alguns segundos e tente de novo.",
  ],
  [
    "SMARTFLOW_CIOT_CONTINGENCY_NOT_ALLOWED",
    "A contingência só vale quando a ANTT falhou nos últimos 30 minutos. Tente declarar de novo.",
  ],
  [
    "SMARTFLOW_CIOT_CONTINGENCY_REASON",
    "A justificativa da contingência precisa ter de 15 a 255 caracteres.",
  ],
  [
    "SMARTFLOW_CIOT_NOT_GENERATED",
    "Só um CIOT gerado pode ser cancelado, retificado ou encerrado.",
  ],
  ["SMARTFLOW_CIOT_CANCEL_REASON", "O motivo do cancelamento precisa ter de 15 a 255 caracteres."],
  [
    "SMARTFLOW_CIOT_CANCEL_DEADLINE",
    "O prazo de cancelamento passou: a ANTT só aceita até 24 horas depois do início da viagem.",
  ],
  [
    "SMARTFLOW_CIOT_CANCEL_IN_PROGRESS",
    "Já há um pedido de cancelamento em andamento para este CIOT. Aguarde a resposta.",
  ],
  [
    "SMARTFLOW_CIOT_CANCEL_MDFE",
    "O MDF-e deste frete leva este CIOT: encerre ou cancele o MDF-e antes de cancelar o CIOT.",
  ],
  ["SMARTFLOW_CIOT_CLOSE_TOO_EARLY", "O CIOT só pode ser encerrado depois que a viagem terminar."],
  [
    "SMARTFLOW_CIOT_CLOSE_IN_PROGRESS",
    "O encerramento deste CIOT já está em andamento. Aguarde a resposta.",
  ],
  ["SMARTFLOW_CIOT_RECTIFY_LOTACAO", "A ANTT não aceita retificação de CIOT de carga lotação."],
  [
    "SMARTFLOW_CIOT_RECTIFY_REASON",
    "Informe o motivo da retificação, com pelo menos 8 caracteres.",
  ],
  [
    "SMARTFLOW_CIOT_RECTIFY_UNCHANGED",
    "Nenhum valor mudou. Altere pelo menos um campo para retificar.",
  ],
  [
    "SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS",
    "Já há uma retificação em andamento para este CIOT. Aguarde a resposta.",
  ],
  [
    "SMARTFLOW_CIOT_RECTIFY_INVALID",
    "Um dos valores da retificação não foi aceito. Confira valor, peso, natureza e tipo da carga.",
  ],
  [
    "SMARTFLOW_CIOT_CODE_INVALID",
    "O código do CIOT tem 12 dígitos (mais 4 do verificador, se tiver). Confira e tente de novo.",
  ],
  ["SMARTFLOW_CIOT_CODE_IN_USE", "Este código de CIOT já está registrado em outro frete."],
  [
    "SMARTFLOW_CIOT_INSTITUTION_REQUIRED",
    "Informe a instituição de pagamento (IPEF) que gerou o CIOT.",
  ],
  ["SMARTFLOW_CIOT_RESPONSIBLE_INVALID", "O CNPJ ou CPF do responsável não confere."],
  ["SMARTFLOW_CIOT_NOTE_TOO_LONG", "A observação passa de 500 caracteres."],
  [
    "SMARTFLOW_CIOT_FILE_INVALID",
    "O comprovante não foi aceito. Envie um PDF ou imagem (JPG, PNG ou WebP) de até 20 MB.",
  ],
  ["SMARTFLOW_CIOT_FILE_MISSING", "O comprovante não chegou ao armazenamento. Envie de novo."],
  ["SMARTFLOW_CIOT_FILE_IN_USE", "Este comprovante já está vinculado a outro documento."],
  [
    "SMARTFLOW_CIOT_REPLACE_REQUIRED",
    "Para trocar o CIOT registrado, informe o motivo (15 a 255 caracteres); o anterior fica cancelado no histórico.",
  ],
  [
    "SMARTFLOW_ANTT_UNAVAILABLE",
    "Não foi possível falar com a ANTT agora. Tente de novo em instantes.",
  ],
  [
    "SMARTFLOW_CIOT_RESULT_INVALID",
    "A resposta da ANTT não pôde ser registrada. Consulte de novo.",
  ],
  [
    "SMARTFLOW_CIOT_SOURCE_INVALID",
    "A resposta da ANTT não pôde ser registrada. Consulte de novo.",
  ],
  // MDF-e (Onda 6) -------------------------------------------------------------------------------
  [
    "SMARTFLOW_MDFE_FREIGHT_CLOSED",
    "O frete já foi encerrado. O MDF-e só é emitido com o frete em andamento.",
  ],
  ["SMARTFLOW_MDFE_NOT_REQUIRED", "O MDF-e foi dispensado neste frete."],
  ["SMARTFLOW_MDFE_NFE_PENDING", "O MDF-e sai depois da NF-e aprovada na conferência."],
  ["SMARTFLOW_MDFE_CTE_PENDING", "O MDF-e sai depois do CT-e autorizado."],
  ["SMARTFLOW_MDFE_CIOT_PENDING", "O MDF-e leva o CIOT: ele sai depois do CIOT gerado."],
  [
    "SMARTFLOW_MDFE_FOCUS_NOT_READY",
    "A Focus NF deste cliente não está pronta para emitir. Peça ao administrador da FrotaK para conferir a integração no Central.",
  ],
  [
    "SMARTFLOW_MDFE_IN_PROGRESS",
    "Já há um envio deste MDF-e em andamento. Aguarde a resposta da SEFAZ.",
  ],
  ["SMARTFLOW_MDFE_ALREADY_AUTHORIZED", "O MDF-e deste frete já está autorizado."],
  [
    "SMARTFLOW_MDFE_ALREADY_CLOSED",
    "O MDF-e deste frete já foi encerrado. Não dá para cancelar nem emitir outro.",
  ],
  [
    "SMARTFLOW_MDFE_PLATE_OPEN",
    "Esta placa tem MDF-e aberto em outro frete para a mesma UF de fim. Encerre aquele MDF-e antes (a SEFAZ recusa, rejeição 611).",
  ],
  [
    "SMARTFLOW_MDFE_CHANGED",
    "Os dados do MDF-e mudaram desde a conferência. Confira de novo antes de emitir.",
  ],
  [
    "SMARTFLOW_MDFE_NOT_READY",
    "O MDF-e tem pendências. Resolva as pendências da conferência antes de emitir.",
  ],
  [
    "SMARTFLOW_MDFE_PAYLOAD_INVALID",
    "Os dados do MDF-e não foram aceitos. Confira de novo e emita.",
  ],
  [
    "SMARTFLOW_MDFE_CONSULT_TOO_SOON",
    "A situação acabou de ser consultada. Aguarde alguns segundos e tente de novo.",
  ],
  ["SMARTFLOW_MDFE_NOT_AUTHORIZED", "Só um MDF-e autorizado pode ser cancelado ou encerrado."],
  [
    "SMARTFLOW_MDFE_CANCEL_REASON",
    "A justificativa do cancelamento precisa ter de 15 a 255 caracteres.",
  ],
  [
    "SMARTFLOW_MDFE_CANCEL_DEADLINE",
    "O prazo de cancelamento passou: a SEFAZ só aceita até 24 horas depois da autorização. Encerre o MDF-e.",
  ],
  [
    "SMARTFLOW_MDFE_CANCEL_IN_PROGRESS",
    "Já há um pedido de cancelamento em andamento para este MDF-e. Aguarde a resposta.",
  ],
  [
    "SMARTFLOW_MDFE_CLOSE_IN_PROGRESS",
    "O encerramento deste MDF-e já está em andamento. Aguarde a resposta.",
  ],
  [
    "SMARTFLOW_MDFE_TRIP_NOT_FINISHED",
    "O MDF-e só é encerrado depois que a viagem terminar (Rota finalizada ou frete concluído).",
  ],
  [
    "SMARTFLOW_MDFE_CLOSE_PLACE",
    "Escolha o município do encerramento na lista do IBGE, com a UF certa.",
  ],
  ["SMARTFLOW_MDFE_CLOSE_DATE", "A data do encerramento vai da autorização do MDF-e até hoje."],
  [
    "SMARTFLOW_MDFE_RESULT_INVALID",
    "A resposta da Focus NF não pôde ser registrada. Consulte de novo.",
  ],
  [
    "SMARTFLOW_MDFE_SOURCE_INVALID",
    "A resposta da Focus NF não pôde ser registrada. Consulte de novo.",
  ],
  ["SMARTFLOW_MDFE_WEBHOOK_INVALID", "Aviso da Focus NF recusado: conteúdo inválido."],
  ["SMARTFLOW_DOCUMENT_NOT_FOUND", "Documento não encontrado. Atualize a página e tente de novo."],
  [
    "SMARTFLOW_FOCUS_UNAVAILABLE",
    "Não foi possível falar com a Focus NF agora. Tente de novo em instantes.",
  ],
  ["SMARTFLOW_SESSION_REQUIRED", "Sua sessão expirou. Entre de novo para continuar."],
  [
    "SMARTFLOW_SERVER_NOT_CONFIGURED",
    "O servidor do FrotaK não está pronto para emitir documentos. Avise o suporte da FrotaK.",
  ],
  ["SMARTFLOW_REQUEST_INVALID", "Pedido inválido. Atualize a página e tente de novo."],
  // Retorno da Focus que o servidor nao conseguiu aplicar (nao chega ao operador em uso normal).
  [
    "SMARTFLOW_CTE_RESULT_INVALID",
    "A resposta da Focus NF não pôde ser registrada. Consulte de novo.",
  ],
  [
    "SMARTFLOW_CTE_SOURCE_INVALID",
    "A resposta da Focus NF não pôde ser registrada. Consulte de novo.",
  ],
  ["SMARTFLOW_CTE_WEBHOOK_INVALID", "Aviso da Focus NF recusado: conteúdo inválido."],
  // Pacote documental, liberacao e conciliacao (Onda 7, demandas 37 a 40)
  [
    "SMARTFLOW_PACKAGE_NOT_READY",
    "O pacote sai quando o CT-e, o CIOT e o MDF-e obrigatórios estiverem prontos.",
  ],
  [
    "SMARTFLOW_PACKAGE_UNCHANGED",
    "O motorista já tem este pacote: nada mudou desde o último envio.",
  ],
  ["SMARTFLOW_PACKAGE_NOTE_TOO_LONG", "A observação do pacote passa de 500 caracteres."],
  ["SMARTFLOW_PACKAGE_CHANNEL_INVALID", "Escolha como o motorista recebeu o pacote."],
  [
    "SMARTFLOW_PACKAGE_REASON_REQUIRED",
    "Conte como o pacote chegou ao motorista, com pelo menos 10 caracteres.",
  ],
  ["SMARTFLOW_PACKAGE_NOT_SENT", "Envie o pacote documental antes de registrar a entrega."],
  ["SMARTFLOW_PACKAGE_ALREADY_CONFIRMED", "O motorista já confirmou o recebimento deste pacote."],
  [
    "SMARTFLOW_PACKAGE_DATE_INVALID",
    "A data da entrega não pode ser no futuro nem antes do envio.",
  ],
  ["SMARTFLOW_PACKAGE_NOT_FOUND", "Pacote não encontrado. Atualize a página e tente de novo."],
  ["SMARTFLOW_PACKAGE_SUPERSEDED", "Este pacote foi substituído por uma versão mais nova."],
  [
    "SMARTFLOW_PACKAGE_OUTDATED",
    "Os documentos mudaram depois do envio: reenvie o pacote para o motorista confirmar.",
  ],
  ["SMARTFLOW_PACKAGE_ITEM_NOT_FOUND", "Este documento não está no pacote."],
  // Onda 8 (D83): frete em andamento quando o SmartFlow foi ligado
  [
    "SMARTFLOW_LEGACY_FLOW",
    "Este frete segue o fluxo antigo: o CT-e, o CIOT e o MDF-e vão pelos anexos do frete, como antes do SmartFlow.",
  ],
  ["SMARTFLOW_RELEASE_NOT_BLOCKED", "A viagem não tem pendências: não precisa de exceção."],
  [
    "SMARTFLOW_RELEASE_REASON_REQUIRED",
    "Explique a exceção com pelo menos 15 caracteres: ela fica na auditoria.",
  ],
  [
    "SMARTFLOW_RECONCILE_OFFICIAL",
    "CT-e, CIOT e MDF-e não se conciliam à mão: o status vem da SEFAZ ou da ANTT. Use Consultar documento.",
  ],
  ["SMARTFLOW_RECONCILE_STEP_INVALID", "Escolha o que está sendo conciliado."],
  ["SMARTFLOW_RECONCILE_SOURCE_INVALID", "Escolha a fonte da informação."],
  [
    "SMARTFLOW_RECONCILE_DATE_INVALID",
    "Informe quando o fato aconteceu: a data não pode ser no futuro nem antes do frete.",
  ],
  [
    "SMARTFLOW_RECONCILE_REASON_REQUIRED",
    "Explique a conciliação com pelo menos 15 caracteres: ela fica na auditoria.",
  ],
  ["SMARTFLOW_RECONCILE_FILE_INVALID", "O comprovante não foi aceito. Anexe de novo."],
  ["SMARTFLOW_RECONCILE_FILE_MISSING", "O comprovante não chegou ao armazenamento. Anexe de novo."],
  ["SMARTFLOW_RECONCILE_UNCHANGED", "Nada muda com esta conciliação: o frete já está assim."],
  ["SMARTFLOW_RECONCILE_STREAM_INVALID", "Escolha uma exigência documental deste frete."],
  [
    "SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED",
    "Dispensar CT-e, CIOT ou MDF-e exige o comprovante anexado.",
  ],
  [
    "SMARTFLOW_RECONCILE_DOCUMENT_IN_FLIGHT",
    "Há um documento deste tipo em processamento. Aguarde a resposta antes de dispensar a exigência.",
  ],
  ["SMARTFLOW_RECONCILE_DOCUMENT_INVALID", "Escolha um CT-e, CIOT ou MDF-e deste frete."],
];

const RELEASE_BLOCKED = "SMARTFLOW_RELEASE_BLOCKED";

/**
 * Bloqueio da liberacao (Onda 7, demanda 39): o banco devolve SMARTFLOW_RELEASE_BLOCKED: seguido
 * dos motivos ja em portugues. Devolve os motivos, "" sem motivo, ou null se nao e esse erro.
 */
export function releaseBlockedReasons(message: string): string | null {
  const at = message.indexOf(RELEASE_BLOCKED);
  if (at < 0) return null;
  return message
    .slice(at + RELEASE_BLOCKED.length)
    .replace(/^[:\s]+/, "")
    .trim();
}

const NFE_XML_INVALID: Record<string, string> = {
  vazio: "O XML está vazio.",
  dtd: "O XML tem declarações DTD ou ENTITY e foi recusado por segurança.",
  malformado: "O arquivo não é um XML válido. Baixe de novo o XML da NF-e.",
  sem_nfe: "O XML não é de uma NF-e (falta o grupo infNFe).",
  chave_divergente:
    "O XML não confere com a própria chave (UF, série, número ou CNPJ do emitente diferentes).",
  protocolo_de_outra_nota: "O protocolo de autorização do XML é de outra NF-e.",
};

/** Codigos com complemento: SMARTFLOW_NFE_XML_INVALID:<motivo>, NOT_AUTHORIZED:<cStat>... */
function nfeDetailMessage(message: string): string | null {
  const xml = /SMARTFLOW_NFE_XML_INVALID:([a-z_]+)/.exec(message)?.[1];
  if (xml) return NFE_XML_INVALID[xml] ?? "O XML da NF-e não foi aceito.";
  const status = /SMARTFLOW_NFE_NOT_AUTHORIZED:([0-9A-Za-z_-]+)/.exec(message)?.[1];
  if (status) {
    return status === "sem_protocolo"
      ? "O XML não traz a autorização da SEFAZ."
      : `A SEFAZ não autorizou esta NF-e (código ${status}). Peça ao emitente a nota autorizada.`;
  }
  const plate = /SMARTFLOW_NFE_IN_OTHER_FREIGHT:([^\s"']*)/.exec(message);
  if (plate) {
    return plate[1] && plate[1] !== "-"
      ? `Esta NF-e já está em outro frete em andamento (veículo ${plate[1]}).`
      : "Esta NF-e já está em outro frete em andamento.";
  }
  const check = /SMARTFLOW_NFE_CHECK_FAILED:([a-z_]+)/.exec(message)?.[1];
  if (check) {
    return check === "sem_chave"
      ? "Informe a chave de acesso da NF-e antes de aprovar."
      : "A NF-e tem um erro que impede a aprovação. Confira os itens em vermelho.";
  }
  return null;
}

// Campo recusado por SMARTFLOW_FISCAL_INVALID:<campo> (correcao de cadastro, Onda 2).
const FISCAL_FIELD_LABEL: Record<string, string> = {
  taxId: "CNPJ ou CPF",
  cpf: "CPF",
  stateRegistration: "inscrição estadual",
  street: "logradouro",
  number: "número",
  complement: "complemento",
  district: "bairro",
  postalCode: "CEP",
  ibgeCityCode: "município",
  phone: "telefone",
  renavam: "RENAVAM",
  tareKg: "tara",
  capacityKg: "capacidade em kg",
  capacityM3: "capacidade em m³",
  wheelType: "tipo de rodado",
  bodyType: "tipo de carroceria",
  licenseUf: "UF de licenciamento",
  axles: "eixos",
  ownerId: "proprietário",
  name: "nome",
  rntrc: "RNTRC",
  uf: "UF",
  ownerKind: "tipo de proprietário",
  owner: "proprietário (CPF/CNPJ e nome)",
  patch: "dados enviados",
};

/** Campo apontado pelo banco em SMARTFLOW_FISCAL_INVALID:<campo>, ou null. */
export function fiscalInvalidField(message: string): string | null {
  return /SMARTFLOW_FISCAL_INVALID:([A-Za-z]+)/.exec(message)?.[1] ?? null;
}

export function smartflowErrorMessage(message: string): string {
  const field = fiscalInvalidField(message);
  if (field) return `Confira ${FISCAL_FIELD_LABEL[field] ?? field}: o valor não foi aceito.`;
  const nfe = nfeDetailMessage(message);
  if (nfe) return nfe;
  const blocked = releaseBlockedReasons(message);
  if (blocked !== null) {
    return blocked
      ? `Viagem não liberada: ${blocked}`
      : "Viagem não liberada: há pendências documentais.";
  }
  const match = SMARTFLOW_ERRORS.find(([code]) => message.includes(code));
  return match ? match[1] : message;
}

export function isSmartflowUnavailable(message: string) {
  return /PGRST202|could not find the function|does not exist|MODULE_DISABLED/i.test(message);
}
