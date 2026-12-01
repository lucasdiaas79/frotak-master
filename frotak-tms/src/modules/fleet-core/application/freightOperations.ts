import {
  freightStageById,
  nextFreightStage,
  type FreightStageId,
} from "@/modules/fleet-core/domain/freightWorkflow";
import type {
  Driver,
  FreightPaymentType,
  FreightPricingMode,
  VehicleFreightStage,
  VehicleStatus,
} from "@/lib/types";

type FinalCommand = "RETORNO_SOLICITADO" | "PRONTO_NOVO_FRETE";

interface FreightDocumentsState {
  note?: { id?: string };
  cte?: { id?: string };
}

interface FreightDemandLike {
  id: string;
  code: string;
  stage: { id: FreightStageId };
  status: VehicleStatus;
  city: string;
  state: string;
  currentFreightId?: string;
  driver?: Driver;
  trailerId?: string;
  trailerIds?: string[];
  documents: FreightDocumentsState;
}

export async function advanceFreightStage(input: {
  demand: FreightDemandLike;
  explicitNext?: FreightStageId;
  setVehicleStatus: (
    id: string,
    status: VehicleStatus,
    freightStage?: VehicleFreightStage,
  ) => Promise<void>;
  onResetFinalCommand?: (vehicleId: string) => void;
}) {
  const next = input.explicitNext ?? nextFreightStage(input.demand.stage.id);
  if (!next) return { ok: false as const, reason: "no-next-stage" as const };

  if (!input.explicitNext && next === "NOTA_EM_CONFERENCIA" && !input.demand.documents.note) {
    return { ok: false as const, reason: "missing-note" as const };
  }

  if (
    !input.explicitNext &&
    next === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA" &&
    !input.demand.documents.cte
  ) {
    return { ok: false as const, reason: "missing-cte" as const };
  }

  const nextStage = freightStageById(next);
  await input.setVehicleStatus(input.demand.id, nextStage.legacyStatus, next);

  if (next !== "ENTREGA_FINALIZADA") {
    input.onResetFinalCommand?.(input.demand.id);
  }

  return { ok: true as const, nextStage };
}

export async function applyFinalFreightCommand(input: {
  command: FinalCommand;
  demand: FreightDemandLike;
  setVehicleStatus: (
    id: string,
    status: VehicleStatus,
    freightStage?: VehicleFreightStage,
  ) => Promise<void>;
  archiveFreight: (vehicleId: string, reason?: string) => Promise<void>;
}) {
  if (input.command === "RETORNO_SOLICITADO") {
    await input.setVehicleStatus(input.demand.id, "rota-retornando", "ENTREGA_FINALIZADA");
    return { action: "return-to-yard" as const };
  }

  await input.archiveFreight(input.demand.id, "pronto_para_novo_frete");
  return {
    action: "create-next-freight" as const,
    seed: {
      vehicleId: input.demand.id,
      driverId: input.demand.driver?.id ?? "",
      trailerId: input.demand.trailerId ?? input.demand.trailerIds?.[0] ?? "",
    },
  };
}

export async function createFreightOperation(input: {
  vehicleId: string;
  driverId: string;
  trailerId?: string;
  trailerIds?: string[];
  senderId: string;
  recipientId: string;
  productId: string;
  freightValue?: number;
  freightPricingMode?: FreightPricingMode;
  freightTonPrice?: number;
  freightPaymentType: FreightPaymentType;
  paymentTermDays?: number | null;
  link: (
    vehicleId: string,
    driverId?: string,
    trailerId?: string,
    extras?: {
      senderId?: string;
      recipientId?: string;
      productId?: string;
      freightValue?: number;
      freightPricingMode?: FreightPricingMode;
      freightTonPrice?: number;
      trailerIds?: string[];
      freightPaymentType?: FreightPaymentType;
      paymentTermDays?: number | null;
    },
  ) => Promise<void>;
  setVehicleStatus: (
    id: string,
    status: VehicleStatus,
    freightStage?: VehicleFreightStage,
  ) => Promise<void>;
}) {
  try {
    await input.link(input.vehicleId, input.driverId, input.trailerId, {
      trailerIds: input.trailerIds,
      senderId: input.senderId,
      recipientId: input.recipientId,
      productId: input.productId,
      freightValue: input.freightValue,
      freightPricingMode: input.freightPricingMode ?? "fixed",
      freightTonPrice: input.freightTonPrice,
      freightPaymentType: input.freightPaymentType,
      paymentTermDays: input.paymentTermDays ?? null,
    });
  } catch (error) {
    const message = freightCreationErrorMessage(error);
    if (message) throw new Error(message);
    throw error;
  }
  // O banco atualizado já cria o frete aguardando aceite na mesma transação; a chamada abaixo
  // mantém o mesmo resultado em bancos que ainda não receberam a migration 202611300001.
  await input.setVehicleStatus(input.vehicleId, "aguardando-motorista", "DISPONIVEL");
}

const FREIGHT_CREATION_ERRORS: Record<string, string> = {
  FREIGHT_PAYMENT_TYPE_REQUIRED: "Selecione se o frete é CIF ou FOB.",
  FREIGHT_BILLING_PARTNER_NOT_MAPPED: "Não foi possível identificar o pagador deste frete.",
  FREIGHT_BILLING_PARTY_REQUIRED: "Não foi possível identificar o pagador deste frete.",
  FREIGHT_TON_PRICE_REQUIRED: "Informe o valor da tonelada para frete por tonelada.",
  FREIGHT_FIXED_VALUE_REQUIRED: "Informe o valor do frete.",
  FREIGHT_PRICING_MODE_INVALID: "Escolha se o frete é por valor fixo ou por tonelada.",
  FREIGHT_ORIGIN_AND_DESTINATION_REQUIRED: "Selecione o remetente e o destinatário do frete.",
  FREIGHT_PRODUCT_REQUIRED: "Selecione o produto do frete.",
  FREIGHT_DRIVER_REQUIRED: "Selecione o motorista do frete.",
  FREIGHT_DRIVER_INACTIVE: "O motorista selecionado está inativo.",
  FREIGHT_DRIVER_BUSY: "O motorista já está em outro frete em andamento.",
  FREIGHT_TRAILER_BUSY: "A caçamba já está em outro frete em andamento.",
  FREIGHT_VEHICLE_BUSY:
    "Este veículo já tem um frete ativo. Encerre-o ou use o tiro longo para adicionar fretes.",
  FREIGHT_VEHICLE_UNAVAILABLE: "O veículo está quebrado ou em manutenção.",
  FINANCIAL_INVALID_PAYMENT_TERM_DAYS: "O prazo de pagamento não pode ser negativo.",
};

/** Traduz o código devolvido pelo banco ao criar frete. Devolve null para erros desconhecidos. */
export function freightCreationErrorMessage(error: unknown): string | null {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  const code = Object.keys(FREIGHT_CREATION_ERRORS).find((key) => message.includes(key));
  return code ? FREIGHT_CREATION_ERRORS[code] : null;
}
