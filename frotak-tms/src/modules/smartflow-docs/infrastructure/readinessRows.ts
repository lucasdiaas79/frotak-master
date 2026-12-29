import { isFleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type { DocType } from "@/modules/smartflow-docs/domain/microstatus";
import type {
  EmitterSnapshot,
  IntegrationSnapshot,
  IntegrationTestResult,
  MunicipalitySnapshot,
  OwnerSnapshot,
  PartySnapshot,
  ReadinessSnapshot,
  UnitSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";
import type { DocRequirements } from "@/modules/smartflow-docs/domain/types";

// Retrato de public.get_smartflow_readiness (migration 202612290002) para os tipos da regra de
// prontidao. Sem dependencia do cliente Supabase, para os testes rodarem no Node.

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function str(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

export function municipalityFromJson(value: unknown): MunicipalitySnapshot | null {
  const raw = record(value);
  const code = str(raw?.code);
  if (!raw || !code) return null;
  return {
    code,
    name: str(raw.name) ?? code,
    uf: str(raw.uf) ?? "",
    by: raw.by === "code" || raw.by === "name" ? raw.by : null,
  };
}

export function partyFromJson(value: unknown): PartySnapshot | null {
  const raw = record(value);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  return {
    kind: raw.kind === "recipient" ? "recipient" : "sender",
    id,
    name: str(raw.name),
    taxId: str(raw.taxId),
    stateRegistration: str(raw.stateRegistration),
    street: str(raw.street),
    number: str(raw.number),
    complement: str(raw.complement),
    district: str(raw.district),
    postalCode: str(raw.postalCode),
    city: str(raw.city),
    state: str(raw.state),
    phone: str(raw.phone),
    municipality: municipalityFromJson(raw.municipality),
  };
}

export function ownerFromJson(value: unknown): OwnerSnapshot | null {
  const raw = record(value);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  return {
    id,
    taxId: str(raw.taxId),
    name: str(raw.name),
    rntrc: str(raw.rntrc),
    stateRegistration: str(raw.stateRegistration),
    uf: str(raw.uf),
    ownerKind: str(raw.ownerKind),
  };
}

export function unitFromJson(value: unknown): UnitSnapshot | null {
  const raw = record(value);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  const unit: UnitSnapshot = {
    id,
    plate: str(raw.plate),
    renavam: str(raw.renavam),
    tareKg: num(raw.tareKg),
    capacityKg: num(raw.capacityKg),
    capacityM3: num(raw.capacityM3),
    bodyType: str(raw.bodyType),
    licenseUf: str(raw.licenseUf),
    axles: num(raw.axles),
    ownership: str(raw.ownership),
    owner: ownerFromJson(raw.owner),
  };
  if ("wheelType" in raw) unit.wheelType = str(raw.wheelType);
  return unit;
}

function testFromJson(value: unknown): IntegrationTestResult | null {
  const raw = record(value);
  if (!raw || typeof raw.ok !== "boolean") return null;
  return {
    ok: raw.ok,
    at: str(raw.at),
    by: str(raw.by),
    message: str(raw.message),
    eligible: typeof raw.eligible === "boolean" ? raw.eligible : null,
    reasons: Array.isArray(raw.reasons)
      ? raw.reasons.filter((reason): reason is string => typeof reason === "string")
      : null,
  };
}

export function integrationFromJson(value: unknown): IntegrationSnapshot | null {
  const raw = record(value);
  if (!raw) return null;
  const certificate = record(raw.certificate);
  return {
    status: str(raw.status) ?? "inactive",
    environment: str(raw.environment),
    credentialSet: raw.credentialSet === true,
    test: testFromJson(raw.test),
    ready: raw.ready === true,
    certificate: certificate
      ? { notAfter: str(certificate.notAfter), cnpj: str(certificate.cnpj) }
      : null,
  };
}

function emitterFromJson(value: unknown): EmitterSnapshot | null {
  const raw = record(value);
  const cnpj = str(raw?.cnpj);
  if (!raw || !cnpj) return null;
  return {
    cnpj,
    legalName: str(raw.legalName) ?? cnpj,
    stateRegistration: str(raw.stateRegistration),
    taxRegime: str(raw.taxRegime),
    rntrc: str(raw.rntrc),
    street: str(raw.street),
    number: str(raw.number),
    district: str(raw.district),
    postalCode: str(raw.postalCode),
    municipality: municipalityFromJson(raw.municipality),
  };
}

const DOC_TYPES: readonly DocType[] = ["nfe", "cte", "ciot", "mdfe"];
const REQUIREMENT_KEYS: readonly (keyof DocRequirements)[] = [
  "nfe",
  "cte",
  "ciot",
  "mdfe",
  "motorista",
];

export function readinessFromRpc(value: unknown): ReadinessSnapshot {
  const raw = record(value) ?? {};
  const freight = record(raw.freight) ?? {};
  const requirementsRaw = record(freight.requirements) ?? {};
  const requirements: Partial<DocRequirements> = {};
  for (const key of REQUIREMENT_KEYS) {
    if (typeof requirementsRaw[key] === "boolean") requirements[key] = requirementsRaw[key];
  }
  const streamsRaw = record(freight.streams) ?? {};
  const streams: Partial<Record<DocType, string>> = {};
  for (const type of DOC_TYPES) {
    const status = str(streamsRaw[type]);
    if (status) streams[type] = status;
  }
  const integrations = record(raw.integrations) ?? {};
  const driver = record(raw.driver);
  const billing = record(raw.billingPartner);
  return {
    freight: {
      id: str(freight.id) ?? "",
      fleetType: isFleetType(freight.fleetType) ? freight.fleetType : null,
      lifecycleStatus: str(freight.lifecycleStatus),
      paymentType: str(freight.paymentType),
      freightValue: num(freight.freightValue),
      productName: str(freight.productName),
      requirements,
      streams,
    },
    emitter: emitterFromJson(raw.emitter),
    integrations: {
      focus: integrationFromJson(integrations.focus),
      antt: integrationFromJson(integrations.antt),
    },
    sender: partyFromJson(raw.sender),
    recipient: partyFromJson(raw.recipient),
    billingPartner:
      billing && str(billing.id)
        ? { id: str(billing.id)!, name: str(billing.name), taxId: str(billing.taxId) }
        : null,
    driver:
      driver && str(driver.id)
        ? {
            id: str(driver.id)!,
            name: str(driver.name),
            cpf: str(driver.cpf),
            cnh: str(driver.cnh),
            ownership: str(driver.ownership),
          }
        : null,
    vehicle: unitFromJson(raw.vehicle),
    trailers: Array.isArray(raw.trailers)
      ? raw.trailers.map(unitFromJson).filter((unit): unit is UnitSnapshot => unit !== null)
      : [],
  };
}

// Linhas das tabelas de cadastro, para a correcao fora do frete (telas de cadastro).

export const PARTY_FISCAL_COLUMNS =
  "id, name, cnpj, state_registration, address, address_number, address_complement, " +
  "address_district, postal_code, city, state, ibge_city_code, phone";

export const UNIT_FISCAL_COLUMNS =
  "id, renavam, tare_kg, capacity_kg, capacity_m3, body_type, license_uf, axles, ownership, owner_id";

export const OWNER_COLUMNS = "id, tax_id, name, rntrc, state_registration, uf, owner_kind, active";

export function partyFromRow(
  kind: "sender" | "recipient",
  row: Row,
  municipality: MunicipalitySnapshot | null,
): PartySnapshot {
  return {
    kind,
    id: String(row.id),
    name: str(row.name),
    taxId: str(row.cnpj),
    stateRegistration: str(row.state_registration),
    street: str(row.address),
    number: str(row.address_number),
    complement: str(row.address_complement),
    district: str(row.address_district),
    postalCode: str(row.postal_code),
    city: str(row.city),
    state: str(row.state),
    phone: str(row.phone),
    municipality,
  };
}

export function ownerFromRow(row: Row): OwnerSnapshot {
  return {
    id: String(row.id),
    taxId: str(row.tax_id),
    name: str(row.name),
    rntrc: str(row.rntrc),
    stateRegistration: str(row.state_registration),
    uf: str(row.uf),
    ownerKind: str(row.owner_kind),
  };
}

export function unitFromRow(
  row: Row,
  plate: string | null,
  owner: OwnerSnapshot | null,
  withWheel: boolean,
): UnitSnapshot {
  const unit: UnitSnapshot = {
    id: String(row.id),
    plate,
    renavam: str(row.renavam),
    tareKg: num(row.tare_kg),
    capacityKg: num(row.capacity_kg),
    capacityM3: num(row.capacity_m3),
    bodyType: str(row.body_type),
    licenseUf: str(row.license_uf),
    axles: num(row.axles),
    ownership: str(row.ownership),
    owner,
  };
  if (withWheel) unit.wheelType = str(row.wheel_type);
  return unit;
}
