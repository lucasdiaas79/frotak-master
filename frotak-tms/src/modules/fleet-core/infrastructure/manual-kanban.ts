import { supabase } from "@/lib/supabase";
import { vehicleFromRow } from "@/modules/fleet-core/infrastructure/mappers";
import {
  legacyManualMoveStatus,
  manualMoveErrorMessage,
} from "@/modules/fleet-core/domain/freightKanban";
import type { Vehicle } from "@/lib/types";
import {
  WorkflowConflictError,
  type ManualFreightMoveInput,
} from "@/modules/fleet-core/domain/fleetOperations";

// Banco sem a migration 202611300001 (ex.: banco único antes da atualização): mantém o avanço
// antigo por set_vehicle_status, com o motivo no evento. As exigências de documento continuam
// valendo no modal; versão, auditoria completa e toneladas só existem com a função nova.
async function legacyManualMove(input: ManualFreightMoveInput): Promise<Vehicle> {
  const legacy = legacyManualMoveStatus(input);
  console.warn("[manual-kanban] manual_move_freight_card ausente; usando set_vehicle_status");
  const { data, error } = await supabase.rpc("set_vehicle_status", {
    p_vehicle_id: input.vehicle.id,
    p_status: legacy.status,
    p_source: "Operador",
    p_description: legacy.description,
    p_freight_stage: legacy.freightStage,
  });
  if (error) throw new Error(error.message);
  return vehicleFromRow(Array.isArray(data) ? data[0] : data);
}

export async function manualMoveFreightCard(input: ManualFreightMoveInput): Promise<Vehicle> {
  const { data, error } = await supabase.rpc("manual_move_freight_card", {
    p_vehicle_id: input.vehicle.id,
    p_target_code: input.targetCode,
    p_expected_version: input.vehicle.workflowVersion,
    p_reason: input.reason.trim(),
    p_information_source: input.informationSource,
    p_occurred_at: input.occurredAt,
    p_observation: input.observation?.trim() || null,
    p_metadata: {
      requestedFrom: "fleet-kanban",
      clientWorkflowVersion: input.vehicle.workflowVersion,
    },
    p_unloaded_tons: input.unloadedTons ?? null,
  });

  if (error) {
    if (error.code === "40001" || error.message.includes("MANUAL_MOVE_CONFLICT")) {
      throw new WorkflowConflictError();
    }
    if (error.code === "PGRST202") return legacyManualMove(input);
    throw new Error(manualMoveErrorMessage(error.message));
  }

  return vehicleFromRow(Array.isArray(data) ? data[0] : data);
}
