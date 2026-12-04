import type {
  LegacyAnalysis,
  LegacyImportJob,
  LegacyImportResult,
  LegacyImportStatus,
  LegacyTenant,
} from "@/modules/legacy-import/domain/legacy-import";

// Resposta do agente (Python) em tipos do Central. Campo ausente ou estranho vira um valor seguro.

type Raw = Record<string, unknown>;

const statuses: LegacyImportStatus[] = [
  "uploading",
  "analyzing",
  "analyzed",
  "applying",
  "done",
  "failed",
  "expired",
];

function object(value: unknown): Raw {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function count(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function counts(value: unknown): Record<string, number> {
  return Object.fromEntries(
    Object.entries(object(value)).map(([key, rows]) => [key, count(rows)] as const),
  );
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function tenant(value: unknown): LegacyTenant | null {
  const raw = object(value);
  const id = text(raw.id);
  if (!id) return null;
  return {
    id,
    slug: text(raw.slug),
    name: text(raw.name) ?? id,
    cnpj: text(raw.cnpj),
    status: text(raw.status),
    counts: counts(raw.counts),
    users: count(raw.users),
  };
}

function analysis(value: unknown): LegacyAnalysis | null {
  const raw = object(value);
  if (!Array.isArray(raw.tenants)) return null;
  return {
    format: text(raw.format) ?? "plain",
    tenants: raw.tenants.map(tenant).filter((item): item is LegacyTenant => item !== null),
    tables: count(raw.tables),
    rows: count(raw.rows),
    usersInFile: count(raw.usersInFile),
    warnings: strings(raw.warnings),
    seconds: raw.seconds === undefined ? null : count(raw.seconds),
  };
}

function result(value: unknown): LegacyImportResult | null {
  const raw = object(value);
  const legacyTenantId = text(raw.legacyTenantId);
  if (!legacyTenantId) return null;
  return {
    legacyTenantId,
    imported: counts(raw.imported),
    merged: counts(raw.merged),
    orphans: counts(raw.orphans),
    skippedTables: strings(raw.skippedTables),
    finishedAt: text(raw.finishedAt),
    seconds: raw.seconds === undefined ? null : count(raw.seconds),
  };
}

export function toLegacyImportJob(value: unknown): LegacyImportJob | null {
  const raw = object(value);
  const id = text(raw.id);
  if (!id) return null;
  const status = statuses.find((item) => item === raw.status) ?? "failed";
  return {
    id,
    status,
    stage: text(raw.stage),
    fileName: text(raw.fileName) ?? "dump.sql",
    size: count(raw.size),
    received: count(raw.received),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    actor: text(raw.actor),
    error: text(raw.error),
    analysis: analysis(raw.analysis),
    result: result(raw.result),
    legacyTenantId: text(raw.legacyTenantId),
    legacyTenantName: text(raw.legacyTenantName),
  };
}
