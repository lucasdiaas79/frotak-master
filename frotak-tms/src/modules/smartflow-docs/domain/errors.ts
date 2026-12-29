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
];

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
  const match = SMARTFLOW_ERRORS.find(([code]) => message.includes(code));
  return match ? match[1] : message;
}

export function isSmartflowUnavailable(message: string) {
  return /PGRST202|could not find the function|does not exist|MODULE_DISABLED/i.test(message);
}
