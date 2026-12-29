// Tipo de frota do frete (demanda 01, decisao D3). Frota propria so com cavalo, motorista e todos
// os implementos proprios; qualquer item de terceiro torna o frete terceiro. Item sem cadastro nao
// torna o frete terceiro. Mesma regra de private.smartflow_fleet_type_of no banco: o banco
// classifica o frete ativo, e a tela usa esta copia so para quem ainda nao tem frete (Disponiveis).

export type FleetType = "propria" | "terceiro";
export type FleetTypeSource = "auto" | "manual";

/** Segmentos do Kanban: sem visao misturada (a demanda pede fluxos separados). */
export type FleetSegment = "propria" | "terceiros";

export interface FleetSegmentOption {
  id: FleetSegment;
  label: string;
  fleetType: FleetType;
}

export const FLEET_SEGMENTS: readonly FleetSegmentOption[] = [
  { id: "propria", label: "Frota própria", fleetType: "propria" },
  { id: "terceiros", label: "Terceiros", fleetType: "terceiro" },
];

export const DEFAULT_FLEET_SEGMENT: FleetSegment = "propria";

export const FLEET_TYPE_LABEL: Record<FleetType, string> = {
  propria: "Frota própria",
  terceiro: "Terceiros",
};

export function isFleetType(value: unknown): value is FleetType {
  return value === "propria" || value === "terceiro";
}

export function parseFleetSegment(value: unknown): FleetSegment | null {
  if (value === "propria" || value === "terceiros") return value;
  return null;
}

export function segmentOfFleetType(type: FleetType): FleetSegment {
  return type === "terceiro" ? "terceiros" : "propria";
}

export function fleetTypeOfSegment(segment: FleetSegment): FleetType {
  return segment === "terceiros" ? "terceiro" : "propria";
}

type Ownership = string | null | undefined;

export interface FleetComposition {
  vehicle?: Ownership;
  driver?: Ownership;
  trailers?: readonly Ownership[];
}

export function fleetTypeOfComposition(composition: FleetComposition): FleetType {
  const parts = [composition.vehicle, composition.driver, ...(composition.trailers ?? [])];
  return parts.some((ownership) => ownership === "terceiro") ? "terceiro" : "propria";
}

/**
 * Por que a classificacao automatica travou (D3): o banco trava no primeiro envio de CT-e, CIOT ou
 * MDF-e e no encerramento do frete; dai em diante a mudanca de cadastro nao recalcula o frete.
 */
export const FLEET_TYPE_LOCK_HINT =
  "Não acompanha mais os cadastros: o frete já enviou CT-e, CIOT ou MDF-e ou foi encerrado.";

/** Quem decidiu a classificacao, para o detalhe do frete. */
export function fleetTypeSourceLabel(source: FleetTypeSource, locked: boolean): string {
  if (source === "manual")
    return locked ? "Definida pela expedição · travada" : "Definida pela expedição";
  return locked ? "Automática · travada" : "Automática pelos cadastros";
}
