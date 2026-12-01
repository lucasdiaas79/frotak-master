import { supabase } from "@/lib/supabase";
import { vehicleFromRow } from "@/modules/fleet-core/infrastructure/mappers";
import { manualMoveErrorMessage } from "@/modules/fleet-core/domain/freightKanban";
import type { Vehicle } from "@/lib/types";
import {
  WorkflowConflictError,
  type ManualFreightMoveInput,
} from "@/modules/fleet-core/domain/fleetOperations";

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
    if (error.code === "PGRST202") {
      throw new Error(
        "A movimentação manual ainda não está disponível neste banco. Aplique a migration 202611300001.",
      );
    }
    throw new Error(manualMoveErrorMessage(error.message));
  }

  return vehicleFromRow(Array.isArray(data) ? data[0] : data);
}
