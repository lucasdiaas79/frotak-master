import type {
  ConfirmSource,
  DeliveryChannel,
  DriverPackage,
  OfficialDocument,
  PackageItem,
  PackageItemKind,
  ReconcileSource,
  ReconcileStep,
  Reconciliation,
  ReleaseIssue,
  ReleaseOverride,
  RequirementStream,
  TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";

// Retrato da liberacao da viagem (public.get_smartflow_trip) para os tipos da tela.

type Row = Record<string, unknown>;

const ITEM_KINDS: readonly PackageItemKind[] = ["dacte", "damdfe", "ciot", "nfe", "anexo"];
const CHANNELS: readonly DeliveryChannel[] = [
  "whatsapp",
  "email",
  "impresso",
  "presencial",
  "telefone",
  "outro",
];
const CONFIRM_SOURCES: readonly ConfirmSource[] = ["app", "expedicao", "conciliacao"];
const STEPS: readonly ReconcileStep[] = [
  "motorista_confirmou",
  "motorista_pendente",
  "exigencia",
  "consulta_documento",
];
const SOURCES: readonly ReconcileSource[] = [
  "telefone",
  "whatsapp",
  "email",
  "presencial",
  "portal_oficial",
  "sistema_externo",
  "outro",
];
const STREAMS: readonly RequirementStream[] = ["nfe", "cte", "ciot", "mdfe", "motorista"];
const OFFICIAL_TYPES = ["cte", "ciot", "mdfe"] as const;

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function bool(value: unknown): boolean {
  return value === true;
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function strings(value: unknown): string[] {
  return list(value).filter((item): item is string => typeof item === "string");
}

export function packageItemFromJson(raw: unknown): PackageItem | null {
  const row = record(raw);
  const key = str(row.key);
  const kind = oneOf(ITEM_KINDS, row.kind);
  if (!key || !kind) return null;
  return {
    key,
    kind,
    documentId: str(row.documentId),
    label: str(row.label) ?? key,
    detail: str(row.detail),
    notice: str(row.notice),
    storageBucket: str(row.storageBucket),
    storagePath: str(row.storagePath),
    fileName: str(row.fileName),
    mimeType: str(row.mimeType),
  };
}

function items(value: unknown): PackageItem[] {
  return list(value)
    .map(packageItemFromJson)
    .filter((item): item is PackageItem => item !== null);
}

function views(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, at] of Object.entries(record(value))) {
    if (typeof at === "string") out[key] = at;
  }
  return out;
}

export function driverPackageFromJson(raw: unknown): DriverPackage | null {
  const row = record(raw);
  const id = str(row.id);
  const sentAt = str(row.sentAt);
  if (!id || !sentAt) return null;
  return {
    id,
    version: typeof row.version === "number" ? row.version : 0,
    status: row.status === "substituido" ? "substituido" : "enviado",
    items: items(row.items),
    fingerprint: str(row.fingerprint) ?? "",
    channel: row.channel === "app" ? "app" : "expedicao",
    note: str(row.note),
    sentAt,
    sentByLabel: str(row.sentByLabel),
    viewedAt: str(row.viewedAt),
    views: views(row.views),
    confirmedAt: str(row.confirmedAt),
    confirmedSource: oneOf(CONFIRM_SOURCES, row.confirmedSource),
    confirmedByLabel: str(row.confirmedByLabel),
    confirmChannel: oneOf(CHANNELS, row.confirmChannel),
    confirmReason: str(row.confirmReason),
    supersededAt: str(row.supersededAt),
  };
}

function issues(value: unknown): ReleaseIssue[] {
  return list(value).flatMap((raw) => {
    const row = record(raw);
    const code = str(row.code);
    const message = str(row.message);
    return code && message ? [{ code, stream: str(row.stream) ?? "", message }] : [];
  });
}

function override(value: unknown): ReleaseOverride | null {
  const row = record(value);
  const at = str(row.at);
  const reason = str(row.reason);
  const expiresAt = str(row.expiresAt);
  if (!at || !reason || !expiresAt) return null;
  return {
    at,
    byLabel: str(row.byLabel),
    reason,
    codes: strings(row.codes),
    blockers: issues(row.blockers),
    expiresAt,
  };
}

function reconciliation(raw: unknown): Reconciliation | null {
  const row = record(raw);
  const id = str(row.id);
  const step = oneOf(STEPS, row.step);
  const source = oneOf(SOURCES, row.source);
  const occurredAt = str(row.occurredAt);
  if (!id || !step || !source || !occurredAt) return null;
  return {
    id,
    step,
    source,
    occurredAt,
    reason: str(row.reason) ?? "",
    attachmentPath: str(row.attachmentPath),
    attachmentName: str(row.attachmentName),
    before: record(row.before),
    after: record(row.after),
    createdByLabel: str(row.createdByLabel),
    createdAt: str(row.createdAt) ?? occurredAt,
  };
}

function requirements(value: unknown): Partial<Record<RequirementStream, boolean>> {
  const row = record(value);
  const out: Partial<Record<RequirementStream, boolean>> = {};
  for (const stream of STREAMS) {
    if (typeof row[stream] === "boolean") out[stream] = row[stream] as boolean;
  }
  return out;
}

function officialDocument(raw: unknown): OfficialDocument | null {
  const row = record(raw);
  const id = str(row.id);
  const docType = oneOf(OFFICIAL_TYPES, row.docType);
  if (!id || !docType) return null;
  return {
    id,
    docType,
    status: str(row.status) ?? "",
    number: str(row.number),
    ciotCode: str(row.ciotCode),
    reference: str(row.reference) ?? "",
  };
}

export function tripFromRpc(raw: unknown, freightId: string): TripSnapshot {
  const row = record(raw);
  const preview = record(row.preview);
  const release = record(row.release);
  const driver = record(row.driver);
  const can = record(row.can);
  return {
    freightId: str(row.freightId) ?? freightId,
    active: row.active !== false,
    preview: {
      items: items(preview.items),
      fingerprint: str(preview.fingerprint) ?? "",
      pendencias: issues(preview.pendencias),
    },
    packages: list(row.packages)
      .map(driverPackageFromJson)
      .filter((item): item is DriverPackage => item !== null),
    outdated: bool(row.outdated),
    driver: str(driver.name) ? { name: str(driver.name) as string, app: bool(driver.app) } : null,
    driverConfirmedAt: str(row.driverConfirmedAt),
    confirmationRequired: row.confirmationRequired !== false,
    requirements: requirements(row.requirements),
    release: {
      blockers: issues(release.blockers),
      warnings: issues(release.warnings),
      releasedAt: str(release.releasedAt),
      mode: release.mode === "excecao" ? "excecao" : release.mode === "regular" ? "regular" : null,
      override: override(release.override),
    },
    reconciliations: list(row.reconciliations)
      .map(reconciliation)
      .filter((item): item is Reconciliation => item !== null),
    officialDocuments: list(row.officialDocuments)
      .map(officialDocument)
      .filter((item): item is OfficialDocument => item !== null),
    can: { send: bool(can.send), override: bool(can.override), reconcile: bool(can.reconcile) },
  };
}
