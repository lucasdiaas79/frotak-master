import type {
  ActivationIssue,
  ActivationOutcome,
  ActivationReport,
  MonitorAttempt,
  MonitorSnapshot,
  MonitorStats,
  PendingLegacyFreight,
  SmartflowAlert,
  TraceDocument,
  TraceFreight,
  TraceResult,
} from "@/modules/smartflow-fiscal/domain/operations";

// Formato das funções smartflow_admin_* da Onda 8, igual no banco único e pelo agente.

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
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

function count(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toIssue(raw: unknown): ActivationIssue | null {
  const row = object(raw);
  const code = textOrNull(row.code);
  return code ? { code, message: text(row.message) } : null;
}

function issues(value: unknown) {
  return list(value)
    .map(toIssue)
    .filter((item): item is ActivationIssue => item !== null);
}

function toPending(raw: unknown): PendingLegacyFreight | null {
  const row = object(raw);
  const freightId = textOrNull(row.freightId);
  return freightId
    ? { freightId, plate: textOrNull(row.plate), stage: textOrNull(row.stage) }
    : null;
}

export function toActivationReport(raw: unknown): ActivationReport {
  const row = object(raw);
  return {
    moduleEnabled: row.moduleEnabled === true,
    ready: row.ready === true,
    problems: issues(row.problems),
    warnings: issues(row.warnings),
    alertRecipients: count(row.alertRecipients),
    legacyFreights: count(row.legacyFreights),
    pendingLegacy: list(row.pendingLegacy)
      .map(toPending)
      .filter((item): item is PendingLegacyFreight => item !== null),
  };
}

export function toActivationOutcome(raw: unknown): ActivationOutcome {
  const row = object(raw);
  const outcome: ActivationOutcome = toActivationReport(raw);
  if (typeof row.activated === "boolean") outcome.activated = row.activated;
  if (typeof row.deactivated === "boolean") outcome.deactivated = row.deactivated;
  if (row.legacyMarked !== undefined) outcome.legacyMarked = count(row.legacyMarked);
  if (row.freightsNotified !== undefined) outcome.freightsNotified = count(row.freightsNotified);
  return outcome;
}

function toStats(raw: unknown): MonitorStats | null {
  const row = object(raw);
  const provider = textOrNull(row.provider);
  if (!provider) return null;
  return {
    provider,
    docType: textOrNull(row.docType),
    operation: textOrNull(row.operation),
    total: count(row.total),
    success: count(row.success),
    pending: count(row.pending),
    business: count(row.business),
    technical: count(row.technical),
    p50: numberOrNull(row.p50),
    p95: numberOrNull(row.p95),
    max: numberOrNull(row.max),
    lastAt: textOrNull(row.lastAt),
  };
}

function toAlert(raw: unknown): SmartflowAlert | null {
  const row = object(raw);
  const id = textOrNull(row.id);
  if (!id) return null;
  const resolution =
    row.resolution === "automatico" || row.resolution === "manual" ? row.resolution : null;
  return {
    id,
    code: text(row.code),
    severity: row.severity === "critico" ? "critico" : "aviso",
    provider: textOrNull(row.provider),
    message: text(row.message),
    occurrences: count(row.occurrences),
    notified: count(row.notified),
    openedAt: text(row.openedAt),
    lastSeenAt: text(row.lastSeenAt),
    resolvedAt: textOrNull(row.resolvedAt),
    resolvedBy: textOrNull(row.resolvedBy),
    resolution,
    plate: textOrNull(row.plate),
  };
}

export function toMonitorAttempt(raw: unknown): MonitorAttempt | null {
  const row = object(raw);
  const id = textOrNull(row.id);
  if (!id) return null;
  return {
    id,
    startedAt: text(row.startedAt),
    provider: text(row.provider),
    operation: text(row.operation),
    environment: textOrNull(row.environment),
    outcome: text(row.outcome),
    httpStatus: numberOrNull(row.httpStatus),
    method: textOrNull(row.method),
    endpoint: textOrNull(row.endpoint),
    errorCode: textOrNull(row.errorCode),
    errorMessage: textOrNull(row.errorMessage),
    latencyMs: numberOrNull(row.latencyMs),
    correlationId: textOrNull(row.correlationId),
    freightId: textOrNull(row.freightId),
    documentId: textOrNull(row.documentId),
    plate: textOrNull(row.plate),
    docType: textOrNull(row.docType),
    reference: textOrNull(row.reference),
  };
}

function attempts(value: unknown) {
  return list(value)
    .map(toMonitorAttempt)
    .filter((item): item is MonitorAttempt => item !== null);
}

function stats(value: unknown) {
  return list(value)
    .map(toStats)
    .filter((item): item is MonitorStats => item !== null);
}

export function toMonitorSnapshot(raw: unknown): MonitorSnapshot {
  const row = object(raw);
  return {
    hours: count(row.hours) || 24,
    since: text(row.since),
    generatedAt: text(row.generatedAt),
    moduleEnabled: row.moduleEnabled === true,
    providers: stats(row.providers),
    operations: stats(row.operations),
    alerts: list(row.alerts)
      .map(toAlert)
      .filter((item): item is SmartflowAlert => item !== null),
    failures: attempts(row.failures),
  };
}

function toTraceDocument(raw: unknown): TraceDocument | null {
  const row = object(raw);
  const id = textOrNull(row.id);
  if (!id) return null;
  return {
    id,
    docType: text(row.docType),
    status: text(row.status),
    number: textOrNull(row.number),
    accessKey: textOrNull(row.accessKey),
    ciotCode: textOrNull(row.ciotCode),
    reference: textOrNull(row.reference),
  };
}

function toTraceFreight(raw: unknown): TraceFreight | null {
  const row = object(raw);
  const freightId = textOrNull(row.freightId);
  if (!freightId) return null;
  return {
    freightId,
    plate: textOrNull(row.plate),
    lifecycle: textOrNull(row.lifecycle),
    createdAt: textOrNull(row.createdAt),
    documents: list(row.documents)
      .map(toTraceDocument)
      .filter((item): item is TraceDocument => item !== null),
  };
}

export function toTraceResult(raw: unknown): TraceResult {
  const row = object(raw);
  return {
    query: text(row.query),
    freights: list(row.freights)
      .map(toTraceFreight)
      .filter((item): item is TraceFreight => item !== null),
    attempts: attempts(row.attempts),
  };
}
