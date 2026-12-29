import {
  fleetTypeOfComposition,
  fleetTypeOfSegment,
  type FleetComposition,
  type FleetSegment,
  type FleetType,
} from "@/modules/smartflow-docs/domain/fleetType";
import { docStatusInfo } from "@/modules/smartflow-docs/domain/microstatus";
import type { FreightSmartflowState } from "@/modules/smartflow-docs/domain/types";

// Leitura do Kanban com o SmartFlow ligado: em que segmento cada item cai e o texto que a busca
// enxerga. Frete ativo usa a classificacao gravada no banco; veiculo sem frete, a composicao.

export function resolveFleetType(
  state: Pick<FreightSmartflowState, "fleetType"> | null | undefined,
  composition: FleetComposition,
): FleetType {
  return state?.fleetType ?? fleetTypeOfComposition(composition);
}

export function belongsToSegment(fleetType: FleetType, segment: FleetSegment) {
  return fleetType === fleetTypeOfSegment(segment);
}

/** O microstatus que o card mostra, para a busca achar "CT-e rejeitado" ou "NF-e reprovada". */
export function smartflowSearchText(state: FreightSmartflowState | null | undefined): string {
  return state ? (docStatusInfo(state.docStatus)?.label ?? "") : "";
}

export function countBySegment<T>(
  items: readonly T[],
  fleetTypeOf: (item: T) => FleetType,
): Record<FleetSegment, number> {
  const counts: Record<FleetSegment, number> = { propria: 0, terceiros: 0 };
  for (const item of items) counts[fleetTypeOf(item) === "terceiro" ? "terceiros" : "propria"] += 1;
  return counts;
}
