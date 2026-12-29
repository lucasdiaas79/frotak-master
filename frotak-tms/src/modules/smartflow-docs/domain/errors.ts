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
];

export function smartflowErrorMessage(message: string): string {
  const match = SMARTFLOW_ERRORS.find(([code]) => message.includes(code));
  return match ? match[1] : message;
}

export function isSmartflowUnavailable(message: string) {
  return /PGRST202|could not find the function|does not exist|MODULE_DISABLED/i.test(message);
}
