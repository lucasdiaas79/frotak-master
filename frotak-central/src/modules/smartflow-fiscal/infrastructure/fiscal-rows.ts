import { DomainError } from "@/core/domain/domain-error";
import {
  fiscalErrorMessage,
  isFiscalEnvironment,
  isFiscalProvider,
  type CertificateMeta,
  type Emitter,
  type FiscalEnvironment,
  type FiscalIntegration,
  type FiscalIntegrationStatus,
  type FiscalOverview,
  type IntegrationTest,
} from "@/modules/smartflow-fiscal/domain/fiscal";

// Formato de public.smartflow_admin_fiscal, igual no banco unico e pelo agente.

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function text(value: unknown) {
  return typeof value === "string"
    ? value
    : value === null || value === undefined
      ? ""
      : String(value);
}

function textOrNull(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

function toEmitter(raw: unknown): Emitter | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = object(raw);
  return {
    cnpj: text(row.cnpj),
    legalName: text(row.legalName),
    tradeName: text(row.tradeName),
    stateRegistration: text(row.stateRegistration),
    taxRegime: text(row.taxRegime),
    rntrc: text(row.rntrc),
    addressStreet: text(row.addressStreet),
    addressNumber: text(row.addressNumber),
    addressComplement: text(row.addressComplement),
    addressDistrict: text(row.addressDistrict),
    postalCode: text(row.postalCode),
    ibgeCityCode: text(row.ibgeCityCode),
    phone: text(row.phone),
    email: text(row.email),
    cityName: text(row.cityName),
    uf: text(row.uf),
    updatedBy: textOrNull(row.updatedBy),
    updatedAt: textOrNull(row.updatedAt),
  };
}

function toTest(raw: unknown): IntegrationTest | null {
  const row = object(raw);
  if (typeof row.ok !== "boolean") return null;
  return { ...(row as IntegrationTest), ok: row.ok, message: text(row.message) };
}

function toCertificate(raw: unknown): CertificateMeta | null {
  const row = object(raw);
  if (!row.notAfter) return null;
  return {
    notAfter: text(row.notAfter),
    notBefore: text(row.notBefore),
    sha256: text(row.sha256),
    cnpj: text(row.cnpj),
    subject: text(row.subject),
    issuer: text(row.issuer),
    setAt: textOrNull(row.setAt) ?? undefined,
    setBy: textOrNull(row.setBy) ?? undefined,
  };
}

function toIntegration(raw: unknown): FiscalIntegration | null {
  const row = object(raw);
  if (!isFiscalProvider(row.provider)) return null;
  const config = object(row.config);
  const tests: Partial<Record<FiscalEnvironment, IntegrationTest>> = {};
  for (const [environment, value] of Object.entries(object(config.tests))) {
    const test = toTest(value);
    if (isFiscalEnvironment(environment) && test) tests[environment] = test;
  }
  const baseUrls: Partial<Record<FiscalEnvironment, string | null>> = {};
  for (const [environment, value] of Object.entries(object(config.baseUrls))) {
    if (isFiscalEnvironment(environment)) baseUrls[environment] = textOrNull(value);
  }
  const status = ["active", "inactive", "error"].includes(text(row.status))
    ? (text(row.status) as FiscalIntegrationStatus)
    : "inactive";
  return {
    provider: row.provider,
    status,
    environment: isFiscalEnvironment(config.environment) ? config.environment : "homologacao",
    tests,
    baseUrls,
    certificate: toCertificate(config.certificate),
    lastError: textOrNull(row.lastError),
    updatedAt: textOrNull(row.updatedAt),
    secretKeys: Array.isArray(row.secretKeys) ? row.secretKeys.map(text) : [],
    credentialsUpdatedAt: textOrNull(row.credentialsUpdatedAt),
    credentialsUpdatedBy: textOrNull(row.credentialsUpdatedBy),
    ready: row.ready === true,
  };
}

export function toFiscalOverview(raw: unknown): FiscalOverview {
  const row = object(raw);
  const tenant = object(row.tenant);
  return {
    tenant: {
      legalName: text(tenant.legalName),
      tradeName: textOrNull(tenant.tradeName),
      cnpj: textOrNull(tenant.cnpj),
    },
    workspaceId: textOrNull(row.workspaceId),
    moduleEnabled: row.moduleEnabled === true,
    emitter: toEmitter(row.emitter),
    integrations: (Array.isArray(row.integrations) ? row.integrations : [])
      .map(toIntegration)
      .filter((item): item is FiscalIntegration => item !== null),
    ownPlates: Array.isArray(row.ownPlates) ? row.ownPlates.map(text) : [],
  };
}

/** Erro SMARTFLOW_* do banco (direto ou pelo agente) vira mensagem para o operador. */
export function fiscalDomainError(message: string): DomainError | null {
  const known = fiscalErrorMessage(message);
  if (!known) return null;
  if (/SMARTFLOW_(TENANT|ALERT)_NOT_FOUND/.test(message))
    return new DomainError("NOT_FOUND", known.message);
  if (/SMARTFLOW_ACTIVATION_BLOCKED/.test(message)) {
    return new DomainError("RULE_VIOLATION", known.message);
  }
  return new DomainError("INVALID_INPUT", known.message);
}
