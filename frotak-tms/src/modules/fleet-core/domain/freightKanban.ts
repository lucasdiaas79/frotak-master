import type { FreightDocument, Vehicle, VehicleFreightStage, VehicleStatus } from "@/lib/types";
import type {
  FreightBoardProfile,
  FreightMacroStageId,
} from "@/modules/fleet-core/domain/freightWorkflow";

export type PendingFreightDocument = "nota_fiscal" | "cte_mdfe" | "comprovante_descarga";

export type ManualTargetCode =
  | "WAITING_DRIVER"
  | "LOADING_ROUTE"
  | "LOADING_AT_ORIGIN"
  | "WAITING_INVOICE"
  | "INVOICE_REVIEW"
  | "INVOICE_APPROVED"
  | "CTE_WAIT_DRIVER"
  | "DELIVERY_ROUTE"
  | "AT_DESTINATION"
  | "DELIVERY_COMPLETED"
  | "RETURNING_YARD";

export interface ManualTargetOption {
  code: ManualTargetCode;
  macroStage: Exclude<FreightMacroStageId, "DISPONIVEIS">;
  label: string;
  description: string;
  freightStage: VehicleFreightStage;
  status: VehicleStatus;
  rank: number;
  requiredDocuments: PendingFreightDocument[];
}

// Espelha private.manual_freight_targets no banco (migration 202611300001).
export const MANUAL_TARGET_OPTIONS: ManualTargetOption[] = [
  {
    code: "WAITING_DRIVER",
    macroStage: "INDO_CARREGAR",
    label: "Aguardando aceite do motorista",
    description: "Frete criado e aguardando o motorista aceitar a demanda.",
    freightStage: "DISPONIVEL",
    status: "aguardando-motorista",
    rank: 0,
    requiredDocuments: [],
  },
  {
    code: "LOADING_ROUTE",
    macroStage: "INDO_CARREGAR",
    label: "Em rota para carregar",
    description: "O motorista iniciou o deslocamento para o remetente.",
    freightStage: "EM_ROTA_CARREGAR",
    status: "rota-carregar",
    rank: 1,
    requiredDocuments: [],
  },
  {
    code: "LOADING_AT_ORIGIN",
    macroStage: "INDO_CARREGAR",
    label: "Chegou ao remetente",
    description: "O caminhão está no local de carregamento.",
    freightStage: "EM_ROTA_CARREGAR",
    status: "parado-aguardando-carga",
    rank: 2,
    requiredDocuments: [],
  },
  {
    code: "WAITING_INVOICE",
    macroStage: "INDO_CARREGAR",
    label: "Carregado, aguardando nota",
    description: "O carregamento foi confirmado e a nota ainda não foi anexada.",
    freightStage: "AGUARDANDO_NOTA",
    status: "parado-aguardando-carga",
    rank: 3,
    requiredDocuments: [],
  },
  {
    code: "INVOICE_REVIEW",
    macroStage: "AGUARDANDO_CTE",
    label: "Nota em conferência",
    description: "A nota fiscal foi recebida e aguarda conferência da expedição.",
    freightStage: "NOTA_EM_CONFERENCIA",
    status: "aguardando-cte",
    rank: 4,
    requiredDocuments: ["nota_fiscal"],
  },
  {
    code: "INVOICE_APPROVED",
    macroStage: "AGUARDANDO_CTE",
    label: "Nota aprovada, aguardando CT-e",
    description: "A nota foi validada e o CT-e/MDF-e está pendente.",
    freightStage: "NOTA_APROVADA_AG_CTE",
    status: "aguardando-cte",
    rank: 5,
    requiredDocuments: ["nota_fiscal"],
  },
  {
    code: "CTE_WAIT_DRIVER",
    macroStage: "AGUARDANDO_CTE",
    label: "CT-e enviado, aguardando motorista",
    description: "O CT-e/MDF-e foi disponibilizado e aguarda confirmação do motorista.",
    freightStage: "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA",
    status: "aguardando-confirmacao",
    rank: 6,
    requiredDocuments: ["nota_fiscal", "cte_mdfe"],
  },
  {
    code: "DELIVERY_ROUTE",
    macroStage: "EM_ROTA_ENTREGA",
    label: "Em rota para entrega",
    description: "O caminhão iniciou o deslocamento para o destinatário.",
    freightStage: "EM_ROTA_ENTREGA",
    status: "rota-descarregar",
    rank: 7,
    requiredDocuments: ["nota_fiscal", "cte_mdfe"],
  },
  {
    code: "AT_DESTINATION",
    macroStage: "EM_ROTA_ENTREGA",
    label: "Chegou ao destinatário",
    description: "O caminhão está no destino aguardando ou realizando a descarga.",
    freightStage: "ENTREGUE_AG_FINALIZACAO",
    status: "parado-descarregando",
    rank: 8,
    requiredDocuments: ["nota_fiscal", "cte_mdfe"],
  },
  {
    code: "DELIVERY_COMPLETED",
    macroStage: "ROTA_FINALIZADA",
    label: "Descarga concluída, aguardando comando",
    description: "A entrega terminou e aguarda a decisão da expedição.",
    freightStage: "ENTREGA_FINALIZADA",
    status: "parado-aguardando-comando",
    rank: 9,
    requiredDocuments: ["nota_fiscal", "cte_mdfe"],
  },
  {
    code: "RETURNING_YARD",
    macroStage: "ROTA_FINALIZADA",
    label: "Retornando ao pátio",
    description: "A expedição determinou o retorno do caminhão ao pátio.",
    freightStage: "ENTREGA_FINALIZADA",
    status: "rota-retornando",
    rank: 10,
    requiredDocuments: ["nota_fiscal", "cte_mdfe"],
  },
];

const TARGET_BY_CODE = new Map(
  MANUAL_TARGET_OPTIONS.map((target) => [target.code, target] as const),
);

/** Coluna da microetapa no quadro: com o SmartFlow, "carregado, aguardando nota" é Documentação. */
export function manualTargetMacroStage(
  target: ManualTargetOption,
  profile: FreightBoardProfile = "classic",
): ManualTargetOption["macroStage"] {
  return profile === "documentation" && target.code === "WAITING_INVOICE"
    ? "AGUARDANDO_CTE"
    : target.macroStage;
}

export function manualTargetsForMacroStage(
  stage: FreightMacroStageId,
  profile: FreightBoardProfile = "classic",
) {
  if (stage === "DISPONIVEIS") return [];
  return MANUAL_TARGET_OPTIONS.filter(
    (target) => manualTargetMacroStage(target, profile) === stage,
  );
}

export function manualTargetByCode(code: ManualTargetCode) {
  const target = TARGET_BY_CODE.get(code);
  if (!target) throw new Error(`Destino operacional não configurado: ${code}`);
  return target;
}

// Espelha private.freight_workflow_rank no banco.
export function currentWorkflowRank(vehicle: Pick<Vehicle, "freightStage" | "status">): number {
  if (!vehicle.freightStage || vehicle.freightStage === "DISPONIVEL") return 0;
  if (vehicle.freightStage === "EM_ROTA_CARREGAR") {
    return vehicle.status === "rota-carregar" ? 1 : 2;
  }
  if (vehicle.freightStage === "AGUARDANDO_NOTA") return 3;
  if (vehicle.freightStage === "NOTA_EM_CONFERENCIA") return 4;
  if (vehicle.freightStage === "NOTA_APROVADA_AG_CTE") return 5;
  if (vehicle.freightStage === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA") return 6;
  if (vehicle.freightStage === "EM_ROTA_ENTREGA") return 7;
  if (vehicle.freightStage === "ENTREGUE_AG_FINALIZACAO") return 8;
  if (vehicle.status === "rota-retornando") return 10;
  return 9;
}

const INACTIVE_DOCUMENT_STATUSES = ["rejeitado", "rejected", "deleted", "excluido"];
const RECEIPT_KINDS = ["comprovante_entrega", "comprovante_descarga", "canhoto", "recibo"];
const INVOICE_APPROVAL_RANK = 5;
const COMPLETION_RANK = 9;

export interface ManualMoveRequirements {
  /** Documentos que faltam no frete atual para avançar até a microetapa. */
  missingDocuments: PendingFreightDocument[];
  /** A nota existe, mas precisa ser aprovada no detalhe do frete antes de passar da conferência. */
  invoiceApprovalRequired: boolean;
  /** Concluir a descarga pede as toneladas descarregadas. */
  unloadedTonsRequired: boolean;
  backward: boolean;
}

/**
 * Exigências para mover o card manualmente (sem o app do motorista). Espelha
 * public.manual_move_freight_card: avançar continua sujeito aos documentos da etapa; voltar,
 * por ser correção, não exige documento.
 */
export function manualMoveRequirements(
  vehicle: Pick<Vehicle, "currentFreightId" | "freightStage" | "status">,
  target: ManualTargetOption,
  documents: FreightDocument[],
  /** SmartFlow ligado (Onda 7): o CT-e que vale e o emitido (ou dispensado), nao um anexo. */
  options: { smartflowCteReady?: boolean } = {},
): ManualMoveRequirements {
  const currentRank = currentWorkflowRank(vehicle);
  const backward = target.rank < currentRank;
  if (target.rank <= currentRank) {
    return {
      missingDocuments: [],
      invoiceApprovalRequired: false,
      unloadedTonsRequired: false,
      backward,
    };
  }

  const currentDocuments = documents.filter(
    (document) =>
      document.freightId === vehicle.currentFreightId &&
      !INACTIVE_DOCUMENT_STATUSES.includes(String(document.status ?? "").toLowerCase()),
  );
  const invoices = currentDocuments.filter((document) => document.kind === "nota_fiscal");
  const hasCte =
    options.smartflowCteReady === true ||
    currentDocuments.some((document) => document.kind === "cte" || document.kind === "cte_mdfe");
  const hasReceipt = currentDocuments.some((document) => RECEIPT_KINDS.includes(document.kind));
  const completing = target.rank >= COMPLETION_RANK && currentRank < COMPLETION_RANK;

  const missingDocuments: PendingFreightDocument[] = [];
  if (target.requiredDocuments.includes("nota_fiscal") && invoices.length === 0) {
    missingDocuments.push("nota_fiscal");
  }
  if (target.requiredDocuments.includes("cte_mdfe") && !hasCte) {
    missingDocuments.push("cte_mdfe");
  }
  if (completing && !hasReceipt) missingDocuments.push("comprovante_descarga");

  return {
    missingDocuments,
    invoiceApprovalRequired:
      invoices.length > 0 &&
      target.rank >= INVOICE_APPROVAL_RANK &&
      currentRank < INVOICE_APPROVAL_RANK &&
      !invoices.some((document) => document.status === "aprovado"),
    unloadedTonsRequired: completing,
    backward,
  };
}

/** Resumo documental do SmartFlow: o CT-e do frete esta autorizado, encerrado ou dispensado? */
export function smartflowCteReady(summary: { cte?: string } | null | undefined): boolean {
  return !!summary?.cte && ["autorizado", "encerrado", "dispensado"].includes(summary.cte);
}

export function missingDocumentsForTarget(
  vehicle: Pick<Vehicle, "currentFreightId" | "freightStage" | "status">,
  target: ManualTargetOption,
  documents: FreightDocument[],
): PendingFreightDocument[] {
  return manualMoveRequirements(vehicle, target, documents).missingDocuments;
}

// Passos que o motorista confirma no app ou no link. Sem o app, a Central registra cada um pela
// movimentação auditada. Nota, aprovação e CT-e são ações da própria Central e têm botão próprio.
const DRIVER_STEP_CODES: ManualTargetCode[] = [
  "LOADING_ROUTE",
  "LOADING_AT_ORIGIN",
  "WAITING_INVOICE",
  "DELIVERY_ROUTE",
  "AT_DESTINATION",
  "DELIVERY_COMPLETED",
];

export function nextDriverStepTarget(
  vehicle: Pick<Vehicle, "currentFreightId" | "freightStage" | "status">,
): ManualTargetOption | null {
  if (!vehicle.currentFreightId) return null;
  const nextRank = currentWorkflowRank(vehicle) + 1;
  const target = MANUAL_TARGET_OPTIONS.find((candidate) => candidate.rank === nextRank);
  return target && DRIVER_STEP_CODES.includes(target.code) ? target : null;
}

const MANUAL_MOVE_ERRORS: Record<string, string> = {
  MANUAL_MOVE_REASON_REQUIRED: "Informe um motivo com pelo menos 8 caracteres.",
  MANUAL_MOVE_SOURCE_REQUIRED: "Selecione a fonte da informação.",
  MANUAL_MOVE_OCCURRED_AT_INVALID: "Informe uma data e hora válidas, que não estejam no futuro.",
  MANUAL_MOVE_TARGET_INVALID: "Microetapa de destino inválida.",
  MANUAL_MOVE_FREIGHT_NOT_ACTIVE: "Este veículo não tem frete ativo para mover.",
  MANUAL_MOVE_SAME_STAGE: "O frete já está nesta microetapa.",
  MANUAL_MOVE_INVOICE_REQUIRED: "Anexe a nota fiscal deste frete antes de avançar.",
  MANUAL_MOVE_INVOICE_APPROVAL_REQUIRED:
    "Aprove a nota fiscal no detalhe do frete antes de liberar o CT-e/MDF-e.",
  MANUAL_MOVE_CTE_REQUIRED: "Anexe o CT-e/MDF-e deste frete antes de avançar.",
  MANUAL_MOVE_RECEIPT_REQUIRED: "Anexe o canhoto ou comprovante de descarga antes de concluir.",
  MANUAL_MOVE_UNLOADED_TONS_REQUIRED:
    "Informe as toneladas descarregadas para concluir a descarga.",
  FREIGHT_TON_PRICE_REQUIRED: "O frete por tonelada está sem o valor da tonelada.",
};

const RELEASE_BLOCKED = "SMARTFLOW_RELEASE_BLOCKED";

/**
 * Regra de liberacao do SmartFlow (Onda 7, demanda 39): com o modulo ligado, o banco segura a ida
 * para a Descarga e devolve os motivos em portugues depois do codigo. Null se nao e esse erro.
 */
export function releaseBlockedMessage(message: string): string | null {
  const at = message.indexOf(RELEASE_BLOCKED);
  if (at < 0) return null;
  const reasons = message
    .slice(at + RELEASE_BLOCKED.length)
    .replace(/^[:\s]+/, "")
    .trim();
  return reasons
    ? `Viagem não liberada pelo SmartFlow. ${reasons}`
    : "Viagem não liberada pelo SmartFlow: há pendências documentais no frete.";
}

export function manualMoveErrorMessage(message: string) {
  const blocked = releaseBlockedMessage(message);
  if (blocked) return blocked;
  const code = Object.keys(MANUAL_MOVE_ERRORS).find((key) => message.includes(key));
  return code ? MANUAL_MOVE_ERRORS[code] : message;
}

/** Avanço pelo caminho antigo (set_vehicle_status) quando o banco não tem a função nova. */
export function legacyManualMoveStatus(input: {
  targetCode: ManualTargetCode;
  reason: string;
  informationSource: string;
  unloadedTons?: number;
}) {
  const target = manualTargetByCode(input.targetCode);
  const tons = input.unloadedTons ? ` Toneladas informadas: ${input.unloadedTons}.` : "";
  return {
    status: target.status,
    freightStage: target.freightStage,
    description: `Etapa ajustada pela expedição: ${target.label}. Motivo: ${input.reason.trim()} (fonte: ${input.informationSource}).${tons}`,
  };
}

export function skippedTargetLabels(
  vehicle: Pick<Vehicle, "freightStage" | "status">,
  target: ManualTargetOption,
) {
  const currentRank = currentWorkflowRank(vehicle);
  if (target.rank <= currentRank + 1) return [];
  return MANUAL_TARGET_OPTIONS.filter(
    (candidate) => candidate.rank > currentRank && candidate.rank < target.rank,
  ).map((candidate) => candidate.label);
}

export function pendingDocumentLabel(kind: PendingFreightDocument) {
  if (kind === "nota_fiscal") return "Nota fiscal";
  if (kind === "cte_mdfe") return "CT-e/MDF-e";
  return "Canhoto/comprovante de descarga";
}
