import { DomainError } from "@/core/domain/domain-error";
import { assertCanOperate, type PlatformActor } from "@/core/domain/platform-actor";
import {
  CLIENT_FACING_ACTOR,
  isMonitorWindow,
  normalizeTraceQuery,
  type ActivationOutcome,
} from "@/modules/smartflow-fiscal/domain/operations";
import type { OperationsDeps } from "@/modules/smartflow-fiscal/application/ports";

// Ativação conferida (D82, D83) e monitoramento (D81) do SmartFlow pela aba Fiscal do Central.
// O banco do cliente confere e grava; o Central guarda o catálogo e a auditoria.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadActivation(deps: OperationsDeps, tenantId: string) {
  return deps.repository.activation(tenantId);
}

async function requireTms(deps: OperationsDeps, tenantId: string) {
  const current = await deps.catalog.modules(tenantId);
  if (!current) throw new DomainError("NOT_FOUND", "Cliente não encontrado.");
  if (!current.products.includes("tms")) {
    throw new DomainError("RULE_VIOLATION", "Libere o TMS antes de ligar o SmartFlow.");
  }
}

/**
 * Liga o SmartFlow só com tudo conferido. O banco do cliente recusa com pendência; os fretes em
 * andamento terminam no fluxo antigo. A ficha do cliente passa a mostrar o módulo ligado.
 */
export async function activateSmartflow(
  deps: OperationsDeps,
  actor: PlatformActor,
  tenantId: string,
): Promise<ActivationOutcome> {
  assertCanOperate(actor);
  await requireTms(deps, tenantId);
  const before = await deps.repository.activation(tenantId);
  if (!before.moduleEnabled && before.problems.length > 0) {
    throw new DomainError(
      "RULE_VIOLATION",
      `O SmartFlow não foi ligado. Falta: ${before.problems.map((item) => item.message).join(" ")}`,
    );
  }
  // A auditoria vem antes: sem registro, nada muda.
  if (!before.moduleEnabled) {
    await deps.audit.record(actor, tenantId, "smartflow_activated", {
      legacy_pending: before.pendingLegacy.length,
      warnings: before.warnings.map((item) => item.code),
    });
  }
  const outcome = await deps.repository.activate(tenantId, CLIENT_FACING_ACTOR);
  await deps.catalog.setSmartflow(tenantId, true, actor.userId);
  return outcome;
}

/** Desligar é o caminho de volta (D2): nada é apagado. */
export async function deactivateSmartflow(
  deps: OperationsDeps,
  actor: PlatformActor,
  tenantId: string,
): Promise<ActivationOutcome> {
  assertCanOperate(actor);
  const before = await deps.repository.activation(tenantId);
  if (before.moduleEnabled) {
    await deps.audit.record(actor, tenantId, "smartflow_deactivated", {
      legacy_freights: before.legacyFreights,
    });
  }
  const outcome = await deps.repository.deactivate(tenantId, CLIENT_FACING_ACTOR);
  await deps.catalog.setSmartflow(tenantId, false, actor.userId);
  return outcome;
}

export async function loadMonitor(deps: OperationsDeps, tenantId: string, hours: number) {
  if (!isMonitorWindow(hours)) {
    throw new DomainError("INVALID_INPUT", "Escolha 24 horas ou 7 dias.");
  }
  return deps.repository.monitor(tenantId, hours);
}

/** Busca do suporte por correlação, chave, CIOT, referência ou placa. */
export async function traceSmartflow(deps: OperationsDeps, tenantId: string, query: string) {
  const normalized = normalizeTraceQuery(query);
  if (!normalized) throw new DomainError("INVALID_INPUT", "Busque com 3 a 120 caracteres.");
  return deps.repository.trace(tenantId, normalized);
}

/** Encerra um alerta à mão; se o problema continuar, o próximo exame abre outro. */
export async function resolveSmartflowAlert(
  deps: OperationsDeps,
  actor: PlatformActor,
  tenantId: string,
  alertId: string,
) {
  assertCanOperate(actor);
  if (!UUID.test(alertId)) throw new DomainError("INVALID_INPUT", "Alerta inválido.");
  await deps.audit.record(actor, tenantId, "smartflow_alert_resolved", { alert_id: alertId });
  await deps.repository.resolveAlert(tenantId, alertId, actor.email);
  return { ok: true as const };
}
